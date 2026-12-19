/**
 * Response Set-Cookie parser for Postman Lightweight.
 *
 * Parses HTTP `Set-Cookie` response headers into structured cookie objects
 * matching Postman's Response Cookies table (Name, Value, Domain, Path,
 * Expires, HttpOnly, Secure).
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PostmanCookies = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function extractDefaultDomain(requestUrl) {
    if (!requestUrl || typeof requestUrl !== "string") return "";
    try {
      return new URL(requestUrl).hostname || "";
    } catch {
      return "";
    }
  }

  /**
   * Parse a single `Set-Cookie` header value.
   *
   * @param {string} headerValue
   * @param {string} [requestUrl]
   * @param {number} [nowMs] - Optional timestamp for deterministic Max-Age tests
   * @returns {object|null}
   */
  function parseSetCookieHeader(headerValue, requestUrl = "", nowMs = Date.now()) {
    if (typeof headerValue !== "string") return null;
    const trimmed = headerValue.trim();
    if (!trimmed) return null;

    const parts = trimmed.split(";").map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return null;

    const firstPart = parts[0];
    const eqIdx = firstPart.indexOf("=");
    let name = "";
    let value = "";
    if (eqIdx === -1) {
      name = firstPart;
      value = "";
    } else {
      name = firstPart.slice(0, eqIdx).trim();
      value = firstPart.slice(eqIdx + 1).trim();
    }

    if (!name) return null;

    const cookie = {
      name,
      value,
      domain: extractDefaultDomain(requestUrl),
      path: "/",
      expires: "Session",
      httpOnly: false,
      secure: false,
      sameSite: "",
    };

    let hasExpires = false;
    let maxAgeSeconds = null;

    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const attrEq = attr.indexOf("=");
      const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
      const attrVal = attrEq === -1 ? "" : attr.slice(attrEq + 1).trim();

      switch (attrName) {
        case "domain":
          if (attrVal) cookie.domain = attrVal;
          break;
        case "path":
          if (attrVal) cookie.path = attrVal;
          break;
        case "expires":
          if (attrVal) {
            cookie.expires = attrVal;
            hasExpires = true;
          }
          break;
        case "max-age": {
          const parsed = Number(attrVal);
          if (Number.isFinite(parsed)) {
            maxAgeSeconds = parsed;
          }
          break;
        }
        case "httponly":
          cookie.httpOnly = true;
          break;
        case "secure":
          cookie.secure = true;
          break;
        case "samesite":
          cookie.sameSite = attrVal;
          break;
        default:
          break;
      }
    }

    // Per RFC 6265, Max-Age takes precedence over Expires if present
    if (maxAgeSeconds !== null) {
      cookie.expires = new Date(nowMs + maxAgeSeconds * 1000).toUTCString();
    } else if (!hasExpires) {
      cookie.expires = "Session";
    }

    return cookie;
  }

  /**
   * Extract and parse all `Set-Cookie` headers from a response headers array.
   *
   * @param {Array<[string, string]>} headers
   * @param {string} [requestUrl]
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function parseResponseCookies(headers, requestUrl = "", nowMs = Date.now()) {
    if (!Array.isArray(headers)) return [];
    const cookies = [];
    for (const entry of headers) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [key, val] = entry;
      if (String(key).toLowerCase() === "set-cookie") {
        const parsed = parseSetCookieHeader(String(val), requestUrl, nowMs);
        if (parsed) cookies.push(parsed);
      }
    }
    return cookies;
  }

  return {
    parseSetCookieHeader,
    parseResponseCookies,
  };
});
