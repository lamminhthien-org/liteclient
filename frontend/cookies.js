/**
 * @fileoverview Response `Set-Cookie` header parser for Postman Lightweight.
 *
 * Parses raw HTTP `Set-Cookie` headers into structured cookie objects matching
 * Postman's Response Cookies table (`name`, `value`, `domain`, `path`,
 * `expires`, `httpOnly`, `secure`, `sameSite`).
 *
 * @example
 * // Node / CommonJS
 * const { parseResponseCookies } = require("./cookies.js");
 * const cookies = parseResponseCookies(
 *   [["Set-Cookie", "sid=abc123; Path=/; HttpOnly; Secure"]],
 *   "https://api.example.com/login"
 * );
 *
 * // Browser global
 * const parsed = window.PostmanCookies.parseSetCookieHeader(
 *   "theme=dark; Max-Age=3600",
 *   "https://example.com"
 * );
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
   * Parse a single `Set-Cookie` header value into a structured cookie object.
   *
   * Per RFC 6265, `Max-Age` takes precedence over `Expires` when both are
   * present. Omitted `Domain`, `Path`, and `Expires` default to the request
   * URL's hostname, `"/"`, and `"Session"`, respectively.
   *
   * @param {string} headerValue - Raw value of a `Set-Cookie` header.
   * @param {string} [requestUrl=""] - Request URL used to derive the default domain.
   * @param {number} [nowMs=Date.now()] - Reference epoch timestamp in ms for `Max-Age`.
   * @returns {{name: string, value: string, domain: string, path: string, expires: string, httpOnly: boolean, secure: boolean, sameSite: string}|null}
   *   Parsed cookie object, or `null` if the header is empty or invalid.
   * @example
   * parseSetCookieHeader("sid=abc; HttpOnly; Secure", "https://api.example.com");
   * // => { name: "sid", value: "abc", domain: "api.example.com", path: "/", expires: "Session", httpOnly: true, secure: true, sameSite: "" }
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
   * Extract and parse all `Set-Cookie` headers from a response headers list.
   * Header names are matched case-insensitively and invalid entries are skipped.
   *
   * @param {Array<[string, string]>} headers - Response headers as `[name, value]` tuples.
   * @param {string} [requestUrl=""] - Request URL used to derive the default domain.
   * @param {number} [nowMs=Date.now()] - Reference epoch timestamp in ms for `Max-Age`.
   * @returns {Array<{name: string, value: string, domain: string, path: string, expires: string, httpOnly: boolean, secure: boolean, sameSite: string}>}
   *   Array of parsed cookie objects.
   * @example
   * parseResponseCookies([["Set-Cookie", "a=1; Path=/"]], "https://example.com");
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
