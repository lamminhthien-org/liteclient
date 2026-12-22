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

  const HISTORY_STORAGE_KEY = "postman_lightweight_response_history_v1";
  const CONTRACTS_STORAGE_KEY = "postman_lightweight_api_contracts_v1";
  const DEFAULT_MAX_HISTORY = 50;
  const MAX_BODY_CHARS = 50000;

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

  function recordHistoryEntry(entries, input, { maxItems = DEFAULT_MAX_HISTORY, storage } = {}) {
    const entry = createHistoryEntry(input);
    const next = [entry, ...(Array.isArray(entries) ? entries : [])].slice(0, maxItems);
    if (storage !== undefined) {
      saveHistory(next, storage, maxItems);
    }
    return { entry, history: next };
  }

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
   * Convert an API contract to Postman Example format (compatible with Postman v2.1 & V3 cloud sync).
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
