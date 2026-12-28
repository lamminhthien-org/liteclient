const POSTMAN_V21_SCHEMA =
  "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";

function sanitizeFilename(name, fallback = "collection") {
  const cleaned = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

function buildExportFilename(name) {
  return `${sanitizeFilename(name)}.postman_collection.json`;
}

function extractDescriptionText(desc) {
  if (!desc) return "";
  if (typeof desc === "string") return desc;
  if (typeof desc === "object" && typeof desc.content === "string") {
    return desc.content;
  }
  return "";
}

function safeDecodeQueryPart(str) {
  try {
    return decodeURIComponent(String(str || "").replace(/\+/g, " "));
  } catch (_) {
    return String(str || "");
  }
}

function parseQueryString(queryStr) {
  if (!queryStr) return [];
  return queryStr
    .split("&")
    .filter((pair) => pair.length > 0)
    .map((pair) => {
      const eqIdx = pair.indexOf("=");
      if (eqIdx === -1) {
        return { key: safeDecodeQueryPart(pair), value: "" };
      }
      return {
        key: safeDecodeQueryPart(pair.slice(0, eqIdx)),
        value: safeDecodeQueryPart(pair.slice(eqIdx + 1)),
      };
    });
}

function normalizeQueryParams(rawParams) {
  if (!rawParams) return [];
  if (Array.isArray(rawParams)) {
    return rawParams
      .filter((p) => p && (p.key !== undefined || p.name !== undefined))
      .map((p) => {
        const entry = {
          key: String(p.key ?? p.name ?? ""),
          value: String(p.value ?? ""),
        };
        if (p.disabled === true || p.enabled === false) {
          entry.disabled = true;
        }
        const desc = extractDescriptionText(p.description);
        if (desc) entry.description = desc;
        return entry;
      })
      .filter((p) => p.key !== "" || p.value !== "");
  }
  if (typeof rawParams === "object") {
    return Object.entries(rawParams).map(([key, value]) => ({
      key: String(key),
      value: String(value ?? ""),
    }));
  }
  return [];
}

function buildPostmanUrl(rawUrl, explicitQueryParams = null) {
  let raw = "";
  let existingQuery = [];

  if (typeof rawUrl === "string") {
    raw = rawUrl;
  } else if (rawUrl && typeof rawUrl === "object") {
    if (typeof rawUrl.raw === "string") {
      raw = rawUrl.raw;
    } else {
      const protocol = rawUrl.protocol ? `${rawUrl.protocol}://` : "";
      const host = Array.isArray(rawUrl.host)
        ? rawUrl.host.join(".")
        : String(rawUrl.host || "");
      const port = rawUrl.port ? `:${rawUrl.port}` : "";
      const path = Array.isArray(rawUrl.path)
        ? rawUrl.path.join("/")
        : String(rawUrl.path || "");
      raw = `${protocol}${host}${port}${path ? `/${path.replace(/^\/+/, "")}` : ""}`;
    }
    if (Array.isArray(rawUrl.query)) {
      existingQuery = normalizeQueryParams(rawUrl.query);
    }
  }

  const explicit = normalizeQueryParams(explicitQueryParams);
  const hashIdx = raw.indexOf("#");
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const hash = hashIdx >= 0 ? raw.slice(hashIdx + 1) : "";

  const qIdx = withoutHash.indexOf("?");
  const basePart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const queryStr = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : "";

  let query = [];
  if (explicit.length > 0) {
    query = explicit;
    if (!queryStr) {
      const enabledPairs = explicit
        .filter((p) => !p.disabled && p.key)
        .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`);
      if (enabledPairs.length > 0) {
        raw = `${basePart}?${enabledPairs.join("&")}${hash ? `#${hash}` : ""}`;
      }
    }
  } else if (existingQuery.length > 0) {
    query = existingQuery;
  } else if (queryStr) {
    query = parseQueryString(queryStr);
  }

  const urlObj = { raw };

  // Parse protocol, host, port, path safely (preserving {{variables}})
  let rest = basePart;
  const protoMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(rest);
  if (protoMatch) {
    urlObj.protocol = protoMatch[1].toLowerCase();
    rest = rest.slice(protoMatch[0].length);
  }

  if (rest) {
    const slashIdx = rest.indexOf("/");
    const authority = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    const pathPart = slashIdx >= 0 ? rest.slice(slashIdx + 1) : "";

    if (authority) {
      // Handle host:port without breaking IPv6 or {{var}}
      const portMatch = /^(.*):(\d+)$/.exec(authority);
      if (portMatch) {
        urlObj.host = portMatch[1].split(".").filter(Boolean);
        urlObj.port = portMatch[2];
      } else {
        urlObj.host = authority.split(".").filter(Boolean);
      }
    }

    if (pathPart) {
      urlObj.path = pathPart.split("/");
    }
  }

  if (query.length > 0) {
    urlObj.query = query;
  }

  if (hash) {
    urlObj.hash = hash;
  }

  return urlObj;
}

function buildPostmanHeaders(rawHeaders) {
  if (!rawHeaders) return [];
  if (Array.isArray(rawHeaders)) {
    return rawHeaders
      .filter((h) => h && (h.key !== undefined || h.name !== undefined))
      .map((h) => {
        const entry = {
          key: String(h.key ?? h.name ?? ""),
          value: String(h.value ?? ""),
          type: "text",
        };
        if (h.disabled === true || h.enabled === false) {
          entry.disabled = true;
        }
        const desc = extractDescriptionText(h.description);
        if (desc) entry.description = desc;
        return entry;
      })
      .filter((h) => h.key !== "");
  }
  if (typeof rawHeaders === "object") {
    return Object.entries(rawHeaders).map(([key, value]) => ({
      key: String(key),
      value: typeof value === "string" ? value : JSON.stringify(value ?? ""),
      type: "text",
    }));
  }
  return [];
}

function detectLanguageFromHeaders(headers) {
  if (!Array.isArray(headers)) return null;
  const ct = headers.find((h) => h.key && h.key.toLowerCase() === "content-type");
  if (!ct || !ct.value) return null;
  const val = String(ct.value).toLowerCase();
  if (val.includes("json")) return "json";
  if (val.includes("xml")) return "xml";
  if (val.includes("html")) return "html";
  if (val.includes("javascript")) return "javascript";
  return null;
}

function looksLikeJson(str) {
  const trimmed = String(str || "").trim();
  return (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  );
}

export { POSTMAN_V21_SCHEMA, sanitizeFilename, buildExportFilename, extractDescriptionText, safeDecodeQueryPart, parseQueryString, normalizeQueryParams, buildPostmanUrl, buildPostmanHeaders, detectLanguageFromHeaders, looksLikeJson };
