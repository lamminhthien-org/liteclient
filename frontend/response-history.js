/**
 * @fileoverview Request/response execution history persistence and API contract
 * builder with Postman Example v2.1/V3 round-trip conversion and JSON schema inference.
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.ResponseHistory`).
 *
 * @example
 * const ResponseHistory = require("./response-history.js");
 * const { entry, history } = ResponseHistory.recordHistoryEntry([], {
 *   method: "GET",
 *   url: "https://api.example.com/users",
 *   status: 200,
 *   responseBody: '{"id":1}',
 * });
 */
/* global module, window */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.ResponseHistory = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /**
   * LocalStorage key used to persist response history entries.
   * @type {string}
   */
  const HISTORY_STORAGE_KEY = "postman_lightweight_response_history_v1";
  /**
   * LocalStorage key used to persist local API contracts.
   * @type {string}
   */
  const CONTRACTS_STORAGE_KEY = "postman_lightweight_api_contracts_v1";
  /**
   * Default maximum number of history entries retained.
   * @type {number}
   */
  const DEFAULT_MAX_HISTORY = 50;
  const MAX_BODY_CHARS = 50000;

  /**
   * Truncate a response or request body string to `maxChars`, appending a truncation notice.
   * Non-string objects are JSON-stringified first; null/undefined return `""`.
   *
   * @param {string|object|null|undefined} text - Body content to truncate.
   * @param {number} [maxChars=50000] - Maximum character length before truncation.
   * @returns {string} Original or truncated string.
   * @example
   * ResponseHistory.truncateBody("abcdef", 3); // "abc\n... [truncated 3 chars]"
   */
  function truncateBody(text, maxChars = MAX_BODY_CHARS) {
    if (text === null || text === undefined) return "";
    const str = typeof text === "string" ? text : JSON.stringify(text);
    if (str.length <= maxChars) return str;
    return `${str.slice(0, maxChars)}\n... [truncated ${str.length - maxChars} chars]`;
  }

  function safeParseJson(text) {
    if (typeof text !== "string" || !text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  function normalizeKeyValueList(input) {
    if (!input) return [];
    if (Array.isArray(input)) {
      return input
        .filter((item) => item && typeof item === "object" && String(item.key || "").trim())
        .map((item) => ({
          key: String(item.key).trim(),
          value: item.value === undefined || item.value === null ? "" : String(item.value),
          disabled: Boolean(item.disabled),
        }));
    }
    if (typeof input === "object") {
      return Object.entries(input)
        .filter(([k]) => String(k || "").trim())
        .map(([k, v]) => ({
          key: String(k).trim(),
          value: v === undefined || v === null ? "" : String(v),
          disabled: false,
        }));
    }
    return [];
  }

  /**
   * Construct a normalized response history entry from raw request/response execution data.
   *
   * @param {object} [input={}] - Execution details (`method`, `url`, `status`, `durationMs`, headers, body, etc.).
   * @returns {object} Normalized history entry with generated `id`, `timestamp`, and truncated bodies.
   * @example
   * const entry = ResponseHistory.createHistoryEntry({ method: "GET", url: "https://example.com", status: 200 });
   */
  function createHistoryEntry(input = {}) {
    const now = Date.now();
    const id = input.id || `hist-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const method = String(input.method || "GET").toUpperCase();
    const url = String(input.url || "");
    const status = Number.isFinite(Number(input.status)) ? Number(input.status) : 0;
    const durationMs = Number.isFinite(Number(input.durationMs)) ? Number(input.durationMs) : 0;

    return {
      id,
      timestamp: Number.isFinite(Number(input.timestamp)) ? Number(input.timestamp) : now,
      time: input.time || new Date(now).toLocaleTimeString(),
      method,
      url,
      requestName: String(input.requestName || ""),
      collectionId: input.collectionId || null,
      requestId: input.requestId || null,
      queryParams: normalizeKeyValueList(input.queryParams),
      requestHeaders: normalizeKeyValueList(input.requestHeaders),
      requestBody: input.requestBody
        ? {
            mode: String(input.requestBody.mode || "none"),
            raw: truncateBody(input.requestBody.raw ?? ""),
            language: String(input.requestBody.language || "json"),
          }
        : { mode: "none", raw: "", language: "json" },
      status,
      statusText: String(input.statusText || ""),
      durationMs,
      responseHeaders: normalizeKeyValueList(input.responseHeaders),
      responseBody: truncateBody(input.responseBody ?? ""),
    };
  }

  /**
   * Load persisted response history entries from a Web Storage-compatible object.
   *
   * @param {Storage|null} [storage] - Storage backend (defaults to `localStorage` when available).
   * @returns {Array<object>} Validated history entries, or `[]` on missing/corrupt data.
   */
  function loadHistory(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((e) => e && typeof e === "object" && e.url);
    } catch (_) {
      return [];
    }
  }

  /**
   * Persist response history entries to storage, trimming to `maxItems` and falling back
   * to the 15 most recent entries if storage quota is exceeded.
   *
   * @param {Array<object>} entries - History entries ordered newest-first.
   * @param {Storage|null} [storage] - Storage backend (defaults to `localStorage` when available).
   * @param {number} [maxItems=50] - Maximum number of entries to store.
   * @returns {void}
   */
  function saveHistory(entries, storage = typeof localStorage !== "undefined" ? localStorage : null, maxItems = DEFAULT_MAX_HISTORY) {
    if (!storage) return;
    const list = Array.isArray(entries) ? entries.slice(0, maxItems) : [];
    try {
      storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {
      // Fallback: keep fewer items if quota exceeded
      try {
        storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, Math.min(15, list.length))));
      } catch (_e) {
        // Ignore storage errors
      }
    }
  }

  /**
   * Create a new history entry, prepend it to `entries` (capped at `maxItems`), and optionally persist to `storage`.
   *
   * @param {Array<object>} entries - Existing history list.
   * @param {object} input - Execution details passed to {@link createHistoryEntry}.
   * @param {object} [options={}] - Options (`maxItems`, `storage`).
   * @param {number} [options.maxItems=50] - Maximum retained entries.
   * @param {Storage|null} [options.storage] - Optional storage backend to persist to.
   * @returns {{entry: object, history: Array<object>}} Newly created entry and updated history array.
   */
  function recordHistoryEntry(entries, input, { maxItems = DEFAULT_MAX_HISTORY, storage } = {}) {
    const entry = createHistoryEntry(input);
    const next = [entry, ...(Array.isArray(entries) ? entries : [])].slice(0, maxItems);
    if (storage !== undefined) {
      saveHistory(next, storage, maxItems);
    }
    return { entry, history: next };
  }

  /**
   * Recursively infer dot-delimited JSON field paths, types, and sample values from a parsed JSON value.
   *
   * @param {*} value - Parsed JSON object or array.
   * @param {string} [prefix=""] - Current dot-path prefix.
   * @param {number} [maxDepth=3] - Maximum recursion depth.
   * @param {number} [maxFields=25] - Maximum number of field descriptors to collect.
   * @param {Array<{path: string, type: string, sample: *}>} [out=[]] - Accumulator array.
   * @returns {Array<{path: string, type: string, sample: *}>} Inferred field descriptors.
   * @example
   * ResponseHistory.inferJsonFields({ id: 1, user: { name: "Ada" } });
   */
  function inferJsonFields(value, prefix = "", maxDepth = 3, maxFields = 25, out = []) {
    if (out.length >= maxFields || maxDepth < 0) return out;
    if (value === null || value === undefined) return out;

    if (Array.isArray(value)) {
      if (prefix) {
        out.push({ path: prefix, type: "array", sample: value.length });
      }
      if (value.length > 0 && typeof value[0] === "object" && value[0] !== null) {
        const nextPrefix = prefix ? `${prefix}.0` : "0";
        inferJsonFields(value[0], nextPrefix, maxDepth - 1, maxFields, out);
      }
      return out;
    }

    if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (out.length >= maxFields) break;
        const path = prefix ? `${prefix}.${k}` : k;
        if (v === null) {
          out.push({ path, type: "null", sample: null });
        } else if (Array.isArray(v)) {
          out.push({ path, type: "array", sample: v.length });
          if (v.length > 0 && typeof v[0] === "object" && v[0] !== null) {
            inferJsonFields(v[0], `${path}.0`, maxDepth - 1, maxFields, out);
          }
        } else if (typeof v === "object") {
          out.push({ path, type: "object", sample: "{...}" });
          inferJsonFields(v, path, maxDepth - 1, maxFields, out);
        } else {
          out.push({ path, type: typeof v, sample: v });
        }
      }
    }
    return out;
  }

  /**
   * Build an API contract snapshot from a request/response exchange, including inferred JSON schemas.
   *
   * @param {object} [options={}] - Contract options (`name`, `method`, `url`, `includeQueryParams`, `includePayload`, `includeResponse`, request/response headers & bodies).
   * @returns {object} Structured API contract object with `request`, `response`, and `schema`.
   * @example
   * const contract = ResponseHistory.buildApiContract({
   *   name: "Get User 200",
   *   method: "GET",
   *   url: "https://api.example.com/users/1",
   *   responseStatus: 200,
   *   responseBody: '{"id":1,"name":"Ada"}',
   * });
   */
  function buildApiContract({
    name,
    method = "GET",
    url = "",
    collectionId = null,
    requestId = null,
    includeQueryParams = true,
    includePayload = true,
    includeResponse = true,
    queryParams = [],
    requestHeaders = [],
    requestBody = null,
    responseStatus = 200,
    responseStatusText = "OK",
    responseHeaders = [],
    responseBody = "",
  } = {}) {
    const now = Date.now();
    const id = `contract-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const normalizedMethod = String(method || "GET").toUpperCase();
    const cleanName = String(name || "").trim() || `${responseStatus || 200} ${normalizedMethod} ${url}`.trim();

    const savedQueryParams = includeQueryParams ? normalizeKeyValueList(queryParams).filter((p) => !p.disabled) : [];
    const savedPayload = includePayload && requestBody && requestBody.mode !== "none"
      ? {
          mode: String(requestBody.mode || "raw"),
          raw: truncateBody(requestBody.raw ?? ""),
          language: String(requestBody.language || "json"),
        }
      : null;

    const savedResponseBody = includeResponse ? truncateBody(responseBody ?? "") : "";
    const parsedResponseJson = includeResponse ? safeParseJson(savedResponseBody) : null;
    const responseFields = parsedResponseJson ? inferJsonFields(parsedResponseJson) : [];
    const parsedPayloadJson = savedPayload ? safeParseJson(savedPayload.raw) : null;
    const payloadFields = parsedPayloadJson ? inferJsonFields(parsedPayloadJson) : [];

    return {
      id,
      name: cleanName,
      createdAt: new Date(now).toISOString(),
      collectionId: collectionId || null,
      requestId: requestId || null,
      includeQueryParams: Boolean(includeQueryParams),
      includePayload: Boolean(includePayload),
      includeResponse: Boolean(includeResponse),
      request: {
        method: normalizedMethod,
        url: String(url || ""),
        queryParams: savedQueryParams,
        headers: normalizeKeyValueList(requestHeaders).filter((h) => !h.disabled),
        body: savedPayload,
      },
      response: includeResponse
        ? {
            status: Number.isFinite(Number(responseStatus)) ? Number(responseStatus) : 200,
            statusText: String(responseStatusText || ""),
            headers: normalizeKeyValueList(responseHeaders),
            body: savedResponseBody,
          }
        : null,
      schema: {
        responseFields,
        payloadFields,
      },
    };
  }

  /**
   * Convert an API contract to Postman Example format (compatible with Postman V2.1 & V3 cloud sync).
   *
   * @param {object|null|undefined} contract - API contract created by {@link buildApiContract}.
   * @returns {object|null} Postman Example object, or `null` if `contract` is invalid.
   */
  function contractToPostmanExample(contract) {
    if (!contract || typeof contract !== "object") return null;
    const req = contract.request || {};
    const res = contract.response || null;
    return {
      id: contract.id,
      name: contract.name || "API Contract",
      originalRequest: {
        method: req.method || "GET",
        url: req.url || "",
        header: (req.headers || []).map((h) => ({ key: h.key, value: h.value })),
        queryParams: (req.queryParams || []).map((q) => ({ key: q.key, value: q.value })),
        body: req.body
          ? {
              mode: req.body.mode || "raw",
              raw: req.body.raw || "",
              options: { raw: { language: req.body.language || "json" } },
            }
          : undefined,
      },
      status: res ? res.statusText || String(res.status || 200) : "Contract",
      code: res ? res.status || 200 : 200,
      header: res ? (res.headers || []).map((h) => ({ key: h.key, value: h.value })) : [],
      body: res ? res.body || "" : "",
      _contract: {
        includeQueryParams: contract.includeQueryParams !== false,
        includePayload: contract.includePayload !== false,
        includeResponse: contract.includeResponse !== false,
        createdAt: contract.createdAt || new Date().toISOString(),
      },
    };
  }

  /**
   * Normalize a Postman Example (from cloud or local collection) back into our API contract format.
   *
   * @param {object|null|undefined} example - Raw Postman Example object.
   * @param {object} [options={}] - Optional `{ collectionId, requestId }` association metadata.
   * @returns {object|null} Normalized API contract, or `null` if `example` is invalid.
   */
  function postmanExampleToContract(example, { collectionId = null, requestId = null } = {}) {
    if (!example || typeof example !== "object") return null;
    const orig = example.originalRequest || example.request || {};
    const rawBody = typeof orig.body === "string"
      ? orig.body
      : orig.body && typeof orig.body === "object"
        ? orig.body.raw || orig.body.content || ""
        : "";
    const meta = example._contract || {};
    const resBody = typeof example.body === "string" ? example.body : "";
    const parsedRes = safeParseJson(resBody);
    const parsedPayload = safeParseJson(rawBody);
    const queryParams = normalizeKeyValueList(orig.queryParams || (orig.url && orig.url.query) || []);
    const urlStr = typeof orig.url === "string" ? orig.url : (orig.url && orig.url.raw) || "";

    return {
      id: example.id || `contract-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: example.name || "Saved Example",
      createdAt: meta.createdAt || new Date().toISOString(),
      collectionId,
      requestId,
      includeQueryParams: meta.includeQueryParams !== false,
      includePayload: meta.includePayload !== false,
      includeResponse: meta.includeResponse !== false,
      request: {
        method: String(orig.method || "GET").toUpperCase(),
        url: urlStr,
        queryParams,
        headers: normalizeKeyValueList(orig.header || orig.headers || []),
        body: rawBody ? { mode: (orig.body && orig.body.mode) || "raw", raw: rawBody, language: "json" } : null,
      },
      response: meta.includeResponse === false
        ? null
        : {
            status: Number.isFinite(Number(example.code)) ? Number(example.code) : 200,
            statusText: String(example.status || ""),
            headers: normalizeKeyValueList(example.header || example.headers || []),
            body: resBody,
          },
      schema: {
        responseFields: parsedRes ? inferJsonFields(parsedRes) : [],
        payloadFields: parsedPayload ? inferJsonFields(parsedPayload) : [],
      },
    };
  }

  /**
   * Load locally stored API contracts from Web Storage.
   *
   * @param {Storage|null} [storage] - Storage backend (defaults to `localStorage` when available).
   * @returns {Array<object>} Stored contracts array, or `[]` when unavailable/corrupt.
   */
  function loadLocalContracts(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(CONTRACTS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  /**
   * Save locally stored API contracts to Web Storage.
   *
   * @param {Array<object>} contracts - Contracts array to persist.
   * @param {Storage|null} [storage] - Storage backend (defaults to `localStorage` when available).
   * @returns {void}
   */
  function saveLocalContracts(contracts, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return;
    try {
      storage.setItem(CONTRACTS_STORAGE_KEY, JSON.stringify(Array.isArray(contracts) ? contracts : []));
    } catch (_) {
      // Ignore storage errors
    }
  }

  return {
    HISTORY_STORAGE_KEY,
    CONTRACTS_STORAGE_KEY,
    DEFAULT_MAX_HISTORY,
    truncateBody,
    createHistoryEntry,
    loadHistory,
    saveHistory,
    recordHistoryEntry,
    inferJsonFields,
    buildApiContract,
    contractToPostmanExample,
    postmanExampleToContract,
    loadLocalContracts,
    saveLocalContracts,
  };
});
