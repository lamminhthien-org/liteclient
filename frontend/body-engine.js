/**
 * @fileoverview Request body parsing, encoding, query-parameter URL helpers, and
 * JSON / `{{variable}}` syntax highlighting for Postman Lightweight.
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.BodyEngine`).
 *
 * @example
 * const BodyEngine = require("./body-engine.js");
 * const state = BodyEngine.parsePostmanBody({ mode: "raw", raw: '{"ok":true}' });
 * const payload = BodyEngine.buildRequestBodyPayload(state, {});
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.BodyEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /**
   * Supported request body modes.
   * @type {string[]}
   */
  const BODY_MODES = [
    "none",
    "form-data",
    "x-www-form-urlencoded",
    "raw",
    "binary",
    "graphql",
  ];

  /**
   * Default `Content-Type` header values mapped by raw body format.
   * @type {Record<string, string>}
   */
  const RAW_CONTENT_TYPES = {
    json: "application/json",
    text: "text/plain",
    javascript: "application/javascript",
    html: "text/html",
    xml: "application/xml",
  };

  /**
   * Create a blank normalized body state object with default empty rows for each mode.
   *
   * @returns {{mode: string, rawFormat: string, raw: string, formData: Array<object>, urlencoded: Array<object>, binary: object|null, graphql: {query: string, variables: string}}} Empty body state.
   * @example
   * const body = BodyEngine.createEmptyBodyState();
   */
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
   * Escape plain text and highlight `{{variable}}` tokens as interactive HTML spans.
   *
   * @param {string} text - Input text that may contain `{{variable}}` placeholders.
   * @param {Record<string, object>} [varDetails={}] - Map of variable names to resolution metadata; present keys get class `resolved`, others `unresolved`.
   * @returns {string} HTML-escaped string with highlighted variable token spans.
   * @example
   * BodyEngine.highlightVarsInText("{{HOST}}/users", { HOST: { value: "https://api.example.com" } });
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
   * Works on both valid and partially-typed JSON. When `varDetails` is provided,
   * also highlights `{{variable}}` tokens inside strings, keys, and unquoted positions.
   *
   * @param {string} text - Raw JSON text.
   * @param {Record<string, object>|null} [varDetails=null] - Optional variable resolution map for highlighting `{{var}}` tokens.
   * @returns {string} Highlighted, HTML-escaped markup.
   * @example
   * const html = BodyEngine.highlightJsonHtml('{"active": true, "count": 3}');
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
   * Parse query parameters from a URL string without breaking `{{variable}}` placeholders.
   *
   * @param {string} url - URL string (may include query string, hash fragment, and `{{var}}` tokens).
   * @returns {Array<{enabled: boolean, key: string, value: string}>} Extracted query parameter rows.
   * @example
   * BodyEngine.parseQueryParamsFromUrl("https://api.example.com/items?page=2&sort=asc");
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
   * Rebuild a URL's query string from an array of `{ enabled, key, value }` rows,
   * preserving the base URL, hash fragment, and `{{variable}}` placeholders.
   *
   * @param {string} url - Original URL string.
   * @param {Array<{enabled?: boolean, key?: string, value?: string}>} params - Query parameter rows.
   * @returns {string} Reconstructed URL string.
   * @example
   * BodyEngine.buildUrlWithQueryParams("https://api.example.com/items#top", [
   *   { enabled: true, key: "page", value: "2" },
   * ]);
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

  /**
   * Encode a `Uint8Array` into a Base64 string (uses `Buffer` in Node.js and `btoa` in browsers).
   *
   * @param {Uint8Array|null|undefined} bytes - Byte buffer to encode.
   * @returns {string} Base64-encoded string, or `""` when empty.
   * @example
   * BodyEngine.uint8ArrayToBase64(new Uint8Array([72, 105])); // "SGk="
   */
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

  /**
   * Parse a Postman V3 or V2.1 request body object (or plain string) into a normalized body state.
   *
   * @param {object|string|null|undefined} body - Raw Postman body definition or string.
   * @param {Array<object>|Record<string, string>|null} [headers] - Optional request headers used to infer `rawFormat` from `Content-Type`.
   * @returns {object} Normalized body state compatible with {@link buildRequestBodyPayload}.
   * @example
   * const state = BodyEngine.parsePostmanBody({ mode: "raw", raw: '{"id":1}' });
   */
  function parsePostmanBody(body, headers) {
    const state = createEmptyBodyState();
    if (!body) return state;

    if (typeof body === "string") {
      if (!body.trim()) return state;
      state.mode = "raw";
      state.raw = body;
      state.rawFormat =
        detectRawFormatFromHeaders(headers) ||
        (looksLikeJson(body) ? "json" : "text");
      return state;
    }

    const rawMode = String(body.mode ?? body.type ?? "").toLowerCase();

    if (rawMode === "none" || rawMode === "") {
      // Check if it still has content/raw/formdata/urlencoded/graphql
      if (typeof body.raw === "string" && body.raw.length > 0) {
        state.mode = "raw";
        state.raw = body.raw;
        state.rawFormat =
          String(body.options?.raw?.language || "").toLowerCase() ||
          detectRawFormatFromHeaders(headers) ||
          (looksLikeJson(body.raw) ? "json" : "text");
        return state;
      }
      if (typeof body.content === "string" && body.content.length > 0) {
        state.mode = "raw";
        state.raw = body.content;
        state.rawFormat =
          detectRawFormatFromHeaders(headers) ||
          (looksLikeJson(body.content) ? "json" : "text");
        return state;
      }
      return state;
    }

    if (rawMode === "formdata" || rawMode === "form-data") {
      state.mode = "form-data";
      const rows = Array.isArray(body.formdata)
        ? body.formdata
        : Array.isArray(body.content)
        ? body.content
        : [];
      state.formData = normalizeKvRows(rows, true);
      return state;
    }

    if (rawMode === "urlencoded" || rawMode === "x-www-form-urlencoded") {
      state.mode = "x-www-form-urlencoded";
      const rows = Array.isArray(body.urlencoded)
        ? body.urlencoded
        : Array.isArray(body.content)
        ? body.content
        : [];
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
        variables:
          typeof gql.variables === "string"
            ? gql.variables
            : gql.variables
            ? JSON.stringify(gql.variables, null, 2)
            : "",
      };
      return state;
    }

    // Raw variants: "raw", "json", "text", "xml", "html", "javascript"
    state.mode = "raw";
    const text =
      typeof body.raw === "string"
        ? body.raw
        : typeof body.content === "string"
        ? body.content
        : JSON.stringify(body.content ?? body, null, 2);
    state.raw = text;

    if (RAW_CONTENT_TYPES[rawMode]) {
      state.rawFormat = rawMode;
    } else {
      const lang = String(body.options?.raw?.language || "").toLowerCase();
      state.rawFormat =
        (RAW_CONTENT_TYPES[lang] ? lang : null) ||
        detectRawFormatFromHeaders(headers) ||
        (looksLikeJson(text) ? "json" : "text");
    }
    return state;
  }

  /**
   * Encode a normalized body state into a Base64 HTTP payload, default `Content-Type`, and text preview.
   *
   * @param {object} bodyState - Normalized body state from {@link createEmptyBodyState} or {@link parsePostmanBody}.
   * @param {Record<string, string>} [envVars] - Variable map passed to `interpolateFn`.
   * @param {(template: string, vars: Record<string, string>) => string} [interpolateFn] - Optional variable interpolation function.
   * @returns {{hasBody: boolean, bodyBase64: string|null, defaultContentType: string|null, textPreview: string}} Encoded request body payload.
   * @example
   * const payload = BodyEngine.buildRequestBodyPayload(
   *   { mode: "raw", rawFormat: "json", raw: '{"ok":true}' },
   *   {}
   * );
   */
  function buildRequestBodyPayload(bodyState, envVars, interpolateFn) {
    const interp =
      typeof interpolateFn === "function"
        ? (s) => interpolateFn(String(s ?? ""), envVars || {})
        : (s) => String(s ?? "");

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
        textPreview: text,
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
        textPreview: encoded,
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
              `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"; filename="${safeFile}"\r\nContent-Type: ${mime}\r\n\r\n`
            )
          );
          parts.push(row.file.bytes);
          parts.push(stringToUtf8Bytes("\r\n"));
        } else {
          const val = interp(row.value || "");
          parts.push(
            stringToUtf8Bytes(
              `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n${val}\r\n`
            )
          );
        }
      }

      if (fieldCount === 0) {
        return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
      }

      parts.push(stringToUtf8Bytes(`--${boundary}--\r\n`));
      const fullBytes = concatUint8Arrays(parts);
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(fullBytes),
        defaultContentType: `multipart/form-data; boundary=${boundary}`,
        textPreview: `[multipart/form-data: ${fieldCount} field(s), ${fullBytes.length} bytes]`,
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
        textPreview: `[binary: ${bin.name || "file"}, ${bin.bytes.length} bytes]`,
      };
    }

    if (mode === "graphql") {
      const query = interp(bodyState.graphql?.query || "");
      const varsText = interp(bodyState.graphql?.variables || "").trim();
      let variables = undefined;
      if (varsText) {
        try {
          variables = JSON.parse(varsText);
        } catch (_) {
          // Send raw string if user has invalid JSON variables
          variables = varsText;
        }
      }
      const payload = JSON.stringify(
        variables !== undefined ? { query, variables } : { query }
      );
      return {
        hasBody: true,
        bodyBase64: uint8ArrayToBase64(stringToUtf8Bytes(payload)),
        defaultContentType: "application/json",
        textPreview: payload,
      };
    }

    return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
  }

  return {
    BODY_MODES,
    RAW_CONTENT_TYPES,
    createEmptyBodyState,
    highlightVarsInText,
    highlightJsonHtml,
    parseQueryParamsFromUrl,
    buildUrlWithQueryParams,
    parsePostmanBody,
    buildRequestBodyPayload,
    uint8ArrayToBase64,
  };
});
