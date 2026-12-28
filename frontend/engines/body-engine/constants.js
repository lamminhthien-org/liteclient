const BODY_MODES = [
  "none",
  "form-data",
  "x-www-form-urlencoded",
  "raw",
  "binary",
  "graphql",
];

const RAW_CONTENT_TYPES = {
  json: "application/json",
  text: "text/plain",
  javascript: "application/javascript",
  html: "text/html",
  xml: "application/xml",
};

function createEmptyBodyState() {
  return {
    mode: "none",
    rawFormat: "json",
    raw: "",
    formData: [{ enabled: true, key: "", type: "text", value: "", file: null }],
    urlencoded: [{ enabled: true, key: "", value: "" }],
    binary: null, // { name, type, size, bytes: Uint8Array }
    graphql: { query: "", variables: "" },
  };
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const VAR_TOKEN_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/**
 * Escape plain text and highlight {{variable}} tokens as interactive spans.
 */
function highlightVarsInText(text, varDetails = {}) {
  const src = String(text ?? "");
  if (!src) return "";
  const details = varDetails || {};
  let out = "";
  let lastIndex = 0;
  const re = new RegExp(VAR_TOKEN_RE.source, "g");
  let match;
  while ((match = re.exec(src)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(src.slice(lastIndex, match.index));
    }
    const key = match[1];
    const cls = details[key] ? "resolved" : "unresolved";
    out += `<span class="url-var-token ${cls}" data-var="${escapeHtml(key)}">${escapeHtml(match[0])}</span>`;
    lastIndex = re.lastIndex;
  }
  if (lastIndex < src.length) {
    out += escapeHtml(src.slice(lastIndex));
  }
  return out;
}

/**
 * Tokenize and syntax-highlight JSON text into safe HTML spans.
 * Works on both valid and partially-typed JSON.
 * When `varDetails` is provided, also highlights `{{variable}}` tokens inside
 * strings, keys, and unquoted positions.
 */
function highlightJsonHtml(text, varDetails = null) {
  const src = String(text ?? "");
  if (!src) return "";

  const renderText = (part) =>
    varDetails ? highlightVarsInText(part, varDetails) : escapeHtml(part);

  // Match {{var}} (when varDetails is active), JSON strings (optionally followed by ':' for keys),
  // booleans, null, numbers, and punctuation
  const tokenRe = varDetails
    ? /(\{\{\s*[^{}\s]+\s*\}\}|"(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\],:])/g
    : /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\],:])/g;

  let out = "";
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIndex) {
      out += renderText(src.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (varDetails && token.startsWith("{{") && token.endsWith("}}")) {
      out += highlightVarsInText(token, varDetails);
    } else if (token[0] === '"') {
      if (match[2]) {
        // Object key with trailing whitespace + colon
        const colonIdx = token.lastIndexOf(":");
        const keyPart = token.slice(0, colonIdx);
        const restPart = token.slice(colonIdx);
        out += `<span class="json-key">${renderText(keyPart)}</span><span class="json-punc">${escapeHtml(restPart)}</span>`;
      } else {
        out += `<span class="json-string">${renderText(token)}</span>`;
      }
    } else if (token === "true" || token === "false") {
      out += `<span class="json-bool">${token}</span>`;
    } else if (token === "null") {
      out += `<span class="json-null">null</span>`;
    } else if (/^[{}\[\],:]$/.test(token)) {
      out += `<span class="json-punc">${token}</span>`;
    } else {
      out += `<span class="json-number">${escapeHtml(token)}</span>`;
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < src.length) {
    out += renderText(src.slice(lastIndex));
  }

  // Ensure trailing newline renders properly in <pre> backdrop
  if (src.endsWith("\n")) {
    out += " ";
  }
  return out;
}

function safeDecodeQueryPart(str) {
  if (!str) return "";
  // Preserve {{var}} tokens and avoid throwing on malformed % sequences
  try {
    return decodeURIComponent(str.replace(/\+/g, " "));
  } catch (_) {
    return str;
  }
}

/**
 * Parse query parameters from a URL string without breaking {{variable}} placeholders.
 */
function parseQueryParamsFromUrl(url) {
  const raw = String(url ?? "");
  const hashIdx = raw.indexOf("#");
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = withoutHash.indexOf("?");
  if (qIdx === -1) return [];
  const queryStr = withoutHash.slice(qIdx + 1);
  if (!queryStr) return [];
  return queryStr
    .split("&")
    .filter((seg) => seg.length > 0)
    .map((seg) => {
      const eqIdx = seg.indexOf("=");
      if (eqIdx === -1) {
        return { enabled: true, key: safeDecodeQueryPart(seg), value: "" };
      }
      return {
        enabled: true,
        key: safeDecodeQueryPart(seg.slice(0, eqIdx)),
        value: safeDecodeQueryPart(seg.slice(eqIdx + 1)),
      };
    });
}

/**
 * Rebuild a URL's query string from an array of { enabled, key, value } params,
 * preserving base URL, hash fragment, and {{variable}} placeholders.
 */
function buildUrlWithQueryParams(url, params) {
  const raw = String(url ?? "");
  const hashIdx = raw.indexOf("#");
  const hash = hashIdx >= 0 ? raw.slice(hashIdx) : "";
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = withoutHash.indexOf("?");
  const base = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;

  const active = (Array.isArray(params) ? params : []).filter(
    (p) => p && p.enabled !== false && (String(p.key || "").length > 0 || String(p.value || "").length > 0)
  );
  if (!active.length) {
    return `${base}${hash}`;
  }

  const encodePart = (str) =>
    String(str ?? "").replace(/&/g, "%26").replace(/#/g, "%23").replace(/=/g, "%3D");

  const qs = active
    .map((p) => {
      const k = encodePart(p.key || "");
      const v = String(p.value ?? "").replace(/&/g, "%26").replace(/#/g, "%23");
      return v.length > 0 ? `${k}=${v}` : k;
    })
    .join("&");

  return `${base}?${qs}${hash}`;
}

function uint8ArrayToBase64(bytes) {
  if (!bytes || !bytes.length) return "";
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function stringToUtf8Bytes(str) {
  return new TextEncoder().encode(String(str ?? ""));
}

function concatUint8Arrays(arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function detectRawFormatFromHeaders(headers) {
  if (!headers) return null;
  const list = Array.isArray(headers)
    ? headers
    : Object.entries(headers).map(([key, value]) => ({ key, value }));
  for (const h of list) {
    if (!h || h.disabled === true) continue;
    const k = String(h.key ?? h.name ?? "").toLowerCase();
    if (k === "content-type") {
      const v = String(h.value ?? "").toLowerCase();
      if (v.includes("json")) return "json";
      if (v.includes("xml")) return "xml";
      if (v.includes("html")) return "html";
      if (v.includes("javascript")) return "javascript";
      if (v.includes("text/plain")) return "text";
    }
  }
  return null;
}

function looksLikeJson(str) {
  const trimmed = String(str ?? "").trim();
  if (!trimmed) return false;
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

function normalizeKvRows(items, includeType = false) {
  if (!Array.isArray(items) || !items.length) {
    return [
      includeType
        ? { enabled: true, key: "", type: "text", value: "", file: null }
        : { enabled: true, key: "", value: "" },
    ];
  }
  return items.map((entry) => {
    const base = {
      enabled: entry?.disabled !== true,
      key: String(entry?.key ?? entry?.name ?? ""),
      value: String(entry?.value ?? ""),
    };
    if (includeType) {
      base.type = entry?.type === "file" ? "file" : "text";
      base.file = null;
    }
    return base;
  });
}

export { BODY_MODES, RAW_CONTENT_TYPES, createEmptyBodyState, escapeHtml, VAR_TOKEN_RE, highlightVarsInText, highlightJsonHtml, safeDecodeQueryPart, parseQueryParamsFromUrl, buildUrlWithQueryParams, uint8ArrayToBase64, stringToUtf8Bytes, concatUint8Arrays, detectRawFormatFromHeaders, looksLikeJson, normalizeKvRows };
