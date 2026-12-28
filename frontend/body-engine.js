/* Generated from frontend/engines/body-engine/ — run `npm run build:engines` to rebuild. */
((root) => {
var __EngineExport = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // frontend/engines/body-engine/index.js
  var index_exports = {};
  __export(index_exports, {
    BODY_MODES: () => BODY_MODES,
    RAW_CONTENT_TYPES: () => RAW_CONTENT_TYPES,
    buildRequestBodyPayload: () => buildRequestBodyPayload,
    buildUrlWithQueryParams: () => buildUrlWithQueryParams,
    createEmptyBodyState: () => createEmptyBodyState,
    highlightJsonHtml: () => highlightJsonHtml,
    highlightVarsInText: () => highlightVarsInText,
    parsePostmanBody: () => parsePostmanBody,
    parseQueryParamsFromUrl: () => parseQueryParamsFromUrl,
    uint8ArrayToBase64: () => uint8ArrayToBase64
  });

  // frontend/engines/body-engine/constants.js
  var BODY_MODES = [
    "none",
    "form-data",
    "x-www-form-urlencoded",
    "raw",
    "binary",
    "graphql"
  ];
  var RAW_CONTENT_TYPES = {
    json: "application/json",
    text: "text/plain",
    javascript: "application/javascript",
    html: "text/html",
    xml: "application/xml"
  };
  function createEmptyBodyState() {
    return {
      mode: "none",
      rawFormat: "json",
      raw: "",
      formData: [{ enabled: true, key: "", type: "text", value: "", file: null }],
      urlencoded: [{ enabled: true, key: "", value: "" }],
      binary: null,
      // { name, type, size, bytes: Uint8Array }
      graphql: { query: "", variables: "" }
    };
  }
  function escapeHtml(str) {
    return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  var VAR_TOKEN_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;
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
  function highlightJsonHtml(text, varDetails = null) {
    const src = String(text ?? "");
    if (!src) return "";
    const renderText = (part) => varDetails ? highlightVarsInText(part, varDetails) : escapeHtml(part);
    const tokenRe = varDetails ? /(\{\{\s*[^{}\s]+\s*\}\}|"(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\],:])/g : /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\],:])/g;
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
    if (src.endsWith("\n")) {
      out += " ";
    }
    return out;
  }
  function safeDecodeQueryPart(str) {
    if (!str) return "";
    try {
      return decodeURIComponent(str.replace(/\+/g, " "));
    } catch (_) {
      return str;
    }
  }
  function parseQueryParamsFromUrl(url) {
    const raw = String(url ?? "");
    const hashIdx = raw.indexOf("#");
    const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    const qIdx = withoutHash.indexOf("?");
    if (qIdx === -1) return [];
    const queryStr = withoutHash.slice(qIdx + 1);
    if (!queryStr) return [];
    return queryStr.split("&").filter((seg) => seg.length > 0).map((seg) => {
      const eqIdx = seg.indexOf("=");
      if (eqIdx === -1) {
        return { enabled: true, key: safeDecodeQueryPart(seg), value: "" };
      }
      return {
        enabled: true,
        key: safeDecodeQueryPart(seg.slice(0, eqIdx)),
        value: safeDecodeQueryPart(seg.slice(eqIdx + 1))
      };
    });
  }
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
    const encodePart = (str) => String(str ?? "").replace(/&/g, "%26").replace(/#/g, "%23").replace(/=/g, "%3D");
    const qs = active.map((p) => {
      const k = encodePart(p.key || "");
      const v = String(p.value ?? "").replace(/&/g, "%26").replace(/#/g, "%23");
      return v.length > 0 ? `${k}=${v}` : k;
    }).join("&");
    return `${base}?${qs}${hash}`;
  }
  function uint8ArrayToBase64(bytes) {
    if (!bytes || !bytes.length) return "";
    if (typeof Buffer !== "undefined") {
      return Buffer.from(bytes).toString("base64");
    }
    let binary = "";
    const chunkSize = 32768;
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
    const list = Array.isArray(headers) ? headers : Object.entries(headers).map(([key, value]) => ({ key, value }));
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
    if (trimmed.startsWith("{") && trimmed.endsWith("}") || trimmed.startsWith("[") && trimmed.endsWith("]")) {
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
        includeType ? { enabled: true, key: "", type: "text", value: "", file: null } : { enabled: true, key: "", value: "" }
      ];
    }
    return items.map((entry) => {
      const base = {
        enabled: entry?.disabled !== true,
        key: String(entry?.key ?? entry?.name ?? ""),
        value: String(entry?.value ?? "")
      };
      if (includeType) {
        base.type = entry?.type === "file" ? "file" : "text";
        base.file = null;
      }
      return base;
    });
  }

  // frontend/engines/body-engine/highlight-query.js
  function parsePostmanBody(body, headers) {
    const state = createEmptyBodyState();
    if (!body) return state;
    if (typeof body === "string") {
      if (!body.trim()) return state;
      state.mode = "raw";
      state.raw = body;
      state.rawFormat = detectRawFormatFromHeaders(headers) || (looksLikeJson(body) ? "json" : "text");
      return state;
    }
    const rawMode = String(body.mode ?? body.type ?? "").toLowerCase();
    if (rawMode === "none" || rawMode === "") {
      if (typeof body.raw === "string" && body.raw.length > 0) {
        state.mode = "raw";
        state.raw = body.raw;
        state.rawFormat = String(body.options?.raw?.language || "").toLowerCase() || detectRawFormatFromHeaders(headers) || (looksLikeJson(body.raw) ? "json" : "text");
        return state;
      }
      if (typeof body.content === "string" && body.content.length > 0) {
        state.mode = "raw";
        state.raw = body.content;
        state.rawFormat = detectRawFormatFromHeaders(headers) || (looksLikeJson(body.content) ? "json" : "text");
        return state;
      }
      return state;
    }
    if (rawMode === "formdata" || rawMode === "form-data") {
      state.mode = "form-data";
      const rows = Array.isArray(body.formdata) ? body.formdata : Array.isArray(body.content) ? body.content : [];
      state.formData = normalizeKvRows(rows, true);
      return state;
    }
    if (rawMode === "urlencoded" || rawMode === "x-www-form-urlencoded") {
      state.mode = "x-www-form-urlencoded";
      const rows = Array.isArray(body.urlencoded) ? body.urlencoded : Array.isArray(body.content) ? body.content : [];
      state.urlencoded = normalizeKvRows(rows, false);
      return state;
    }
    if (rawMode === "file" || rawMode === "binary") {
      state.mode = "binary";
      return state;
    }
    if (rawMode === "graphql") {
      state.mode = "graphql";
      const gql = body.graphql || body.content || {};
      state.graphql = {
        query: String(gql.query ?? ""),
        variables: typeof gql.variables === "string" ? gql.variables : gql.variables ? JSON.stringify(gql.variables, null, 2) : ""
      };
      return state;
    }
    state.mode = "raw";
    const text = typeof body.raw === "string" ? body.raw : typeof body.content === "string" ? body.content : JSON.stringify(body.content ?? body, null, 2);
    state.raw = text;
    if (RAW_CONTENT_TYPES[rawMode]) {
      state.rawFormat = rawMode;
    } else {
      const lang = String(body.options?.raw?.language || "").toLowerCase();
      state.rawFormat = (RAW_CONTENT_TYPES[lang] ? lang : null) || detectRawFormatFromHeaders(headers) || (looksLikeJson(text) ? "json" : "text");
    }
    return state;
  }
  function buildRequestBodyPayload(bodyState, envVars, interpolateFn) {
    const interp = typeof interpolateFn === "function" ? (s) => interpolateFn(String(s ?? ""), envVars || {}) : (s) => String(s ?? "");
    const mode = bodyState?.mode || "none";
    if (mode === "none") {
      return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
    }
    if (mode === "raw") {
      const text = interp(bodyState.raw || "");
      const fmt = bodyState.rawFormat || "text";
      const ct = RAW_CONTENT_TYPES[fmt] || "text/plain";
      if (!text.length) {
        return { hasBody: false, bodyBase64: null, defaultContentType: ct, textPreview: "" };
      }
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(stringToUtf8Bytes(text)),
        defaultContentType: ct,
        textPreview: text
      };
    }
    if (mode === "x-www-form-urlencoded") {
      const params = new URLSearchParams();
      for (const row of bodyState.urlencoded || []) {
        if (!row || row.enabled === false) continue;
        const k = interp(row.key || "");
        if (!k) continue;
        params.append(k, interp(row.value || ""));
      }
      const encoded = params.toString();
      return {
        hasBody: encoded.length > 0,
        bodyBase64: encoded.length > 0 ? uint8ArrayToBase64(stringToUtf8Bytes(encoded)) : null,
        defaultContentType: "application/x-www-form-urlencoded",
        textPreview: encoded
      };
    }
    if (mode === "form-data") {
      const boundary = `----PostmanLightweightBoundary${Date.now().toString(16)}`;
      const parts = [];
      let fieldCount = 0;
      for (const row of bodyState.formData || []) {
        if (!row || row.enabled === false) continue;
        const k = interp(row.key || "");
        if (!k) continue;
        fieldCount++;
        const safeName = k.replace(/"/g, '\\"');
        if (row.type === "file" && row.file && row.file.bytes) {
          const safeFile = String(row.file.name || "file").replace(/"/g, '\\"');
          const mime = row.file.type || "application/octet-stream";
          parts.push(
            stringToUtf8Bytes(
              `--${boundary}\r
Content-Disposition: form-data; name="${safeName}"; filename="${safeFile}"\r
Content-Type: ${mime}\r
\r
`
            )
          );
          parts.push(row.file.bytes);
          parts.push(stringToUtf8Bytes("\r\n"));
        } else {
          const val = interp(row.value || "");
          parts.push(
            stringToUtf8Bytes(
              `--${boundary}\r
Content-Disposition: form-data; name="${safeName}"\r
\r
${val}\r
`
            )
          );
        }
      }
      if (fieldCount === 0) {
        return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
      }
      parts.push(stringToUtf8Bytes(`--${boundary}--\r
`));
      const fullBytes = concatUint8Arrays(parts);
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(fullBytes),
        defaultContentType: `multipart/form-data; boundary=${boundary}`,
        textPreview: `[multipart/form-data: ${fieldCount} field(s), ${fullBytes.length} bytes]`
      };
    }
    if (mode === "binary") {
      const bin = bodyState.binary;
      if (!bin || !bin.bytes || !bin.bytes.length) {
        return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
      }
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(bin.bytes),
        defaultContentType: bin.type || "application/octet-stream",
        textPreview: `[binary: ${bin.name || "file"}, ${bin.bytes.length} bytes]`
      };
    }
    if (mode === "graphql") {
      const query = interp(bodyState.graphql?.query || "");
      const varsText = interp(bodyState.graphql?.variables || "").trim();
      let variables = void 0;
      if (varsText) {
        try {
          variables = JSON.parse(varsText);
        } catch (_) {
          variables = varsText;
        }
      }
      const payload = JSON.stringify(
        variables !== void 0 ? { query, variables } : { query }
      );
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(stringToUtf8Bytes(payload)),
        defaultContentType: "application/json",
        textPreview: payload
      };
    }
    return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.BodyEngine = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
