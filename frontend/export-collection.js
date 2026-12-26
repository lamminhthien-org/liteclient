/**
 * @fileoverview Postman Collection v2.1.0 exporter.
 *
 * Converts internal/native Postman Lightweight collections, folders, requests,
 * URLs, headers, bodies, auth configs, variables, and scripts into valid
 * Postman Collection v2.1.0 JSON objects and formatted JSON strings.
 *
 * @example
 * // Node.js
 * const ExportCollection = require("./export-collection.js");
 * const json = ExportCollection.formatCollectionJson(myCollection);
 * const filename = ExportCollection.buildExportFilename(myCollection.name);
 *
 * @example
 * // Browser global
 * const v21 = window.ExportCollection.convertCollectionToPostmanV21(myCollection);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ExportCollection = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const POSTMAN_V21_SCHEMA =
    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";

  /**
   * Sanitize a string into a lowercase, hyphen-separated filename stem.
   *
   * @param {string} name - Raw collection or file name.
   * @param {string} [fallback="collection"] - Fallback stem when `name` has no alphanumeric characters.
   * @returns {string} Sanitized filename stem.
   * @example
   * sanitizeFilename("Users API (v2.1)!"); // => "users-api-v2-1"
   */
  function sanitizeFilename(name, fallback = "collection") {
    const cleaned = String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return cleaned || fallback;
  }

  /**
   * Build a `.postman_collection.json` filename from a collection name.
   *
   * @param {string} name - Collection name.
   * @returns {string} Safe export filename ending in `.postman_collection.json`.
   * @example
   * buildExportFilename("Payments API"); // => "payments-api.postman_collection.json"
   */
  function buildExportFilename(name) {
    return `${sanitizeFilename(name)}.postman_collection.json`;
  }

  /**
   * Extract plain description text from either a string or a Postman `{ content: string }` object.
   *
   * @param {string|{ content?: string }|null|undefined} desc - Raw description field.
   * @returns {string} Description text, or empty string if absent.
   */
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

  /**
   * Convert a URL string or Postman URL object (plus optional explicit query parameters)
   * into a structured Postman v2.1 URL object while preserving `{{variable}}` tokens.
   *
   * @param {string|Object} rawUrl - URL string or partial URL object.
   * @param {Array<Object>|Record<string, *>|null} [explicitQueryParams=null] - Optional query params to attach/merge.
   * @returns {Object} Postman v2.1 URL object (`{ raw, protocol?, host?, port?, path?, query?, hash? }`).
   * @example
   * buildPostmanUrl("https://api.example.com/users", [{ key: "page", value: "2" }]);
   */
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

  /**
   * Normalize request headers from an array of header objects or a key-value map
   * into Postman v2.1 `header` array format.
   *
   * @param {Array<Object>|Record<string, *>|null|undefined} rawHeaders - Raw headers.
   * @returns {Array<{ key: string, value: string, type: string, disabled?: boolean, description?: string }>}
   *   Postman v2.1 header entries.
   */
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

  /**
   * Convert a request body (raw string, raw object, form-data, urlencoded, GraphQL, or binary)
   * into a Postman v2.1 `body` object.
   *
   * @param {string|Object|null|undefined} rawBody - Raw body value or structured body descriptor.
   * @param {Array<Object>} [headers] - Normalized headers used for Content-Type language inference.
   * @returns {Object|undefined} Postman v2.1 body object, or `undefined` when empty/none.
   */
  function buildPostmanBody(rawBody, headers) {
    if (!rawBody) return undefined;

    const rawLangs = new Set(["json", "text", "xml", "html", "javascript"]);

    if (typeof rawBody === "string") {
      if (!rawBody.trim()) return undefined;
      const language =
        detectLanguageFromHeaders(headers) || (looksLikeJson(rawBody) ? "json" : "text");
      return {
        mode: "raw",
        raw: rawBody,
        options: { raw: { language } },
      };
    }

    if (typeof rawBody !== "object") return undefined;

    const mode = String(rawBody.mode ?? rawBody.type ?? "").toLowerCase();

    if (mode === "none") return undefined;

    if (mode === "formdata" || mode === "form-data") {
      const rows = Array.isArray(rawBody.formdata)
        ? rawBody.formdata
        : Array.isArray(rawBody.formData)
          ? rawBody.formData
          : Array.isArray(rawBody.content)
            ? rawBody.content
            : [];
      const formdata = rows
        .filter((r) => r && (r.key || r.value || r.src))
        .map((r) => {
          const item = {
            key: String(r.key ?? ""),
            type: r.type === "file" ? "file" : "text",
          };
          if (item.type === "file") {
            item.src = r.src ?? r.file?.name ?? null;
          } else {
            item.value = String(r.value ?? "");
          }
          if (r.disabled === true || r.enabled === false) {
            item.disabled = true;
          }
          const desc = extractDescriptionText(r.description);
          if (desc) item.description = desc;
          return item;
        });
      return { mode: "formdata", formdata };
    }

    if (mode === "urlencoded" || mode === "x-www-form-urlencoded") {
      const rows = Array.isArray(rawBody.urlencoded)
        ? rawBody.urlencoded
        : Array.isArray(rawBody.content)
          ? rawBody.content
          : [];
      const urlencoded = rows
        .filter((r) => r && (r.key || r.value))
        .map((r) => {
          const item = {
            key: String(r.key ?? ""),
            value: String(r.value ?? ""),
            type: "text",
          };
          if (r.disabled === true || r.enabled === false) {
            item.disabled = true;
          }
          const desc = extractDescriptionText(r.description);
          if (desc) item.description = desc;
          return item;
        });
      return { mode: "urlencoded", urlencoded };
    }

    if (mode === "graphql") {
      const gql = rawBody.graphql || rawBody.content || {};
      const variables =
        typeof gql.variables === "string"
          ? gql.variables
          : gql.variables
            ? JSON.stringify(gql.variables, null, 2)
            : "";
      return {
        mode: "graphql",
        graphql: {
          query: String(gql.query ?? ""),
          variables,
        },
      };
    }

    if (mode === "file" || mode === "binary") {
      const src = rawBody.file?.src ?? rawBody.binary?.name ?? rawBody.src ?? null;
      return {
        mode: "file",
        file: { src },
      };
    }

    // Raw text variants or mode omitted with raw/content
    const rawText =
      typeof rawBody.raw === "string"
        ? rawBody.raw
        : typeof rawBody.content === "string"
          ? rawBody.content
          : "";

    if (!rawText) return undefined;

    const declaredLang = String(rawBody.options?.raw?.language || rawBody.rawFormat || "").toLowerCase();
    const language =
      (rawLangs.has(mode) ? mode : null) ||
      (rawLangs.has(declaredLang) ? declaredLang : null) ||
      detectLanguageFromHeaders(headers) ||
      (looksLikeJson(rawText) ? "json" : "text");

    return {
      mode: "raw",
      raw: rawText,
      options: { raw: { language } },
    };
  }

  /**
   * Convert an auth configuration (AuthEngine config object or Postman v2.1 array format)
   * into a Postman v2.1 `auth` object. Returns `undefined` for `inherit` or missing auth.
   *
   * @param {Object|null|undefined} rawAuth - Raw auth descriptor.
   * @returns {Object|undefined} Postman v2.1 auth object, or `undefined` if inherited/absent.
   */
  function buildPostmanAuth(rawAuth) {
    if (!rawAuth || typeof rawAuth !== "object") return undefined;
    const type = String(rawAuth.type || "").trim();
    if (!type || type === "inherit") return undefined;
    if (type === "noauth") {
      return { type: "noauth" };
    }

    const section = rawAuth[type] ?? rawAuth.config;
    if (Array.isArray(section)) {
      return {
        type,
        [type]: section
          .filter((entry) => entry && entry.key)
          .map((entry) => ({
            key: String(entry.key),
            value: entry.value ?? "",
            type: entry.type || "string",
          })),
      };
    }

    if (section && typeof section === "object") {
      const entries = Object.entries(section)
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .map(([key, value]) => ({
          key: String(key),
          value: String(value),
          type: "string",
        }));
      return {
        type,
        [type]: entries,
      };
    }

    return { type, [type]: [] };
  }

  function extractScriptText(entry) {
    if (!entry) return "";
    if (typeof entry === "string") return entry;
    if (Array.isArray(entry)) return entry.join("\n");
    if (typeof entry.code === "string") return entry.code;
    if (typeof entry.script === "string") return entry.script;
    if (Array.isArray(entry.exec)) return entry.exec.join("\n");
    if (typeof entry.exec === "string") return entry.exec;
    if (entry.script && Array.isArray(entry.script.exec)) return entry.script.exec.join("\n");
    if (entry.script && typeof entry.script.exec === "string") return entry.script.exec;
    return "";
  }

  /**
   * Convert `scripts` (v3 object/array) or `event` (v2.1 array) on a collection or item
   * into Postman v2.1 `event` entries (`prerequest` and `test`).
   *
   * @param {Object|null|undefined} item - Collection, folder, or request item.
   * @returns {Array<{ listen: "prerequest"|"test", script: { type: string, exec: string[] } }>}
   *   Postman v2.1 event array.
   */
  function buildPostmanEvents(item) {
    if (!item || typeof item !== "object") return [];
    let beforeRequest = "";
    let afterResponse = "";

    if (item.scripts) {
      if (Array.isArray(item.scripts)) {
        for (const s of item.scripts) {
          const kind = String(s.type || s.listen || "").toLowerCase();
          const code = extractScriptText(s);
          if (kind === "beforerequest" || kind === "before_request" || kind === "prerequest") {
            beforeRequest = code;
          } else if (kind === "afterresponse" || kind === "after_response" || kind === "test") {
            afterResponse = code;
          }
        }
      } else if (typeof item.scripts === "object") {
        beforeRequest = extractScriptText(
          item.scripts.beforeRequest ?? item.scripts.prerequest ?? item.scripts.before_request
        );
        afterResponse = extractScriptText(
          item.scripts.afterResponse ?? item.scripts.test ?? item.scripts.after_response
        );
      }
    }

    if (Array.isArray(item.event)) {
      for (const ev of item.event) {
        const listen = String(ev.listen || "").toLowerCase();
        const code = extractScriptText(ev.script || ev);
        if (listen === "prerequest" && !beforeRequest) {
          beforeRequest = code;
        } else if (listen === "test" && !afterResponse) {
          afterResponse = code;
        }
      }
    }

    const events = [];
    if (beforeRequest && beforeRequest.trim()) {
      events.push({
        listen: "prerequest",
        script: {
          type: "text/javascript",
          exec: beforeRequest.split("\n"),
        },
      });
    }
    if (afterResponse && afterResponse.trim()) {
      events.push({
        listen: "test",
        script: {
          type: "text/javascript",
          exec: afterResponse.split("\n"),
        },
      });
    }
    return events;
  }

  /**
   * Normalize collection variables from an array or key-value map into Postman v2.1 `variable` entries.
   *
   * @param {Array<Object>|Record<string, *>|null|undefined} rawVars - Raw variables.
   * @returns {Array<{ key: string, value: string, type: string, disabled?: boolean, description?: string }>}
   *   Postman v2.1 variable array.
   */
  function buildPostmanVariables(rawVars) {
    if (!rawVars) return [];
    if (Array.isArray(rawVars)) {
      return rawVars
        .filter((v) => v && v.key)
        .map((v) => {
          const entry = {
            key: String(v.key),
            value: String(v.value ?? ""),
            type: v.type || "string",
          };
          if (v.disabled === true || v.enabled === false) {
            entry.disabled = true;
          }
          const desc = extractDescriptionText(v.description);
          if (desc) entry.description = desc;
          return entry;
        });
    }
    if (typeof rawVars === "object") {
      return Object.entries(rawVars).map(([key, value]) => ({
        key: String(key),
        value: String(value ?? ""),
        type: "string",
      }));
    }
    return [];
  }

  /**
   * Recursively count the number of requests and folders in an exported Postman v2.1 `item` tree.
   *
   * @param {Array<Object>} items - Exported Postman v2.1 items array.
   * @returns {{ requests: number, folders: number }} Total request and folder counts.
   */
  function countExportStats(items) {
    let requests = 0;
    let folders = 0;
    for (const item of items || []) {
      if (Array.isArray(item.item)) {
        folders += 1;
        const sub = countExportStats(item.item);
        requests += sub.requests;
        folders += sub.folders;
      } else if (item.request) {
        requests += 1;
      }
    }
    return { requests, folders };
  }

  /**
   * Convert a single internal folder or HTTP request item into a Postman v2.1 item.
   *
   * @param {Object} item - Internal folder or request item.
   * @param {Object} [options={}] - Conversion options.
   * @param {Record<string, { auth?: Object, description?: string }>} [options.requestOverrides]
   *   Per-request overrides keyed by item `id`.
   * @returns {Object|null} Postman v2.1 folder/request item, or `null` for invalid input.
   */
  function convertItemToPostmanV21(item, options = {}) {
    if (!item || typeof item !== "object") return null;

    const reqOverrides = options.requestOverrides || {};
    const itemOverride = item.id ? reqOverrides[item.id] : null;
    const isFolder =
      item.$kind === "folder" ||
      (Array.isArray(item.items) && item.items.length > 0 && !item.method) ||
      (Array.isArray(item.item) && !item.request && !item.method);

    if (isFolder) {
      const childItems = Array.isArray(item.items) ? item.items : item.item || [];
      const folder = {
        name: String(item.name || "Folder"),
        item: childItems
          .map((child) => convertItemToPostmanV21(child, options))
          .filter(Boolean),
      };
      const desc = extractDescriptionText(item.description);
      if (desc) folder.description = desc;
      const auth = buildPostmanAuth(item.auth);
      if (auth) folder.auth = auth;
      const events = buildPostmanEvents(item);
      if (events.length > 0) folder.event = events;
      return folder;
    }

    const headers = buildPostmanHeaders(item.headers ?? item.request?.header);
    const method = String(item.method ?? item.request?.method ?? "GET").toUpperCase();
    const rawUrl = item.url ?? item.request?.url ?? "";
    const queryParams = item.queryParams ?? item.request?.url?.query ?? null;
    const body = buildPostmanBody(item.body ?? item.request?.body, headers);
    const authSource =
      itemOverride && itemOverride.auth !== undefined
        ? itemOverride.auth
        : item.auth ?? item.request?.auth;
    const auth = buildPostmanAuth(authSource);
    const descSource =
      itemOverride && itemOverride.description !== undefined
        ? itemOverride.description
        : item.description ?? item.request?.description;
    const description = extractDescriptionText(descSource);

    const request = {
      method,
      header: headers,
      url: buildPostmanUrl(rawUrl, queryParams),
    };
    if (body) request.body = body;
    if (auth) request.auth = auth;
    if (description) request.description = description;

    const exported = {
      name: String(item.name || "Untitled Request"),
      request,
      response: Array.isArray(item.examples)
        ? item.examples
        : Array.isArray(item.response)
          ? item.response
          : [],
    };
    const events = buildPostmanEvents(item);
    if (events.length > 0) {
      exported.event = events;
    }
    return exported;
  }

  /**
   * Convert a collection object into a complete Postman Collection v2.1.0 JSON structure.
   *
   * @param {Object} collection - Internal or Postman-shaped collection object.
   * @param {Object} [overrides={}] - Optional overrides for `name`, `description`, `auth`, `variables`, `events`, and `requestOverrides`.
   * @returns {Object} Postman Collection v2.1.0 object (`{ info, item, auth?, variable?, event? }`).
   * @example
   * const v21 = convertCollectionToPostmanV21(col, { name: "Exported API" });
   */
  function convertCollectionToPostmanV21(collection, overrides = {}) {
    const col = collection && typeof collection === "object" ? collection : {};
    const name = String(overrides.name ?? col.name ?? "Exported Collection").trim() || "Exported Collection";
    const description = extractDescriptionText(
      overrides.description !== undefined ? overrides.description : col.description
    );
    const rawItems = Array.isArray(col.items) ? col.items : Array.isArray(col.item) ? col.item : [];

    const info = {
      _postman_id: String(col.id || `export-${Date.now()}`),
      name,
      schema: POSTMAN_V21_SCHEMA,
    };
    if (description) {
      info.description = description;
    }

    const result = {
      info,
      item: rawItems
        .map((it) => convertItemToPostmanV21(it, overrides))
        .filter(Boolean),
    };

    const auth = buildPostmanAuth(overrides.auth !== undefined ? overrides.auth : col.auth);
    if (auth) {
      result.auth = auth;
    }

    const rawVars =
      overrides.variables !== undefined
        ? overrides.variables
        : col.variables ?? col.variable;
    const variables = buildPostmanVariables(rawVars);
    if (variables.length > 0) {
      result.variable = variables;
    }

    const events = buildPostmanEvents(
      overrides.events ? { event: overrides.events } : col
    );
    if (events.length > 0) {
      result.event = events;
    }

    return result;
  }

  /**
   * Convert a collection to Postman Collection v2.1.0 format and serialize it as pretty-printed JSON.
   *
   * @param {Object} collection - Collection object to export.
   * @param {Object} [overrides={}] - Optional overrides forwarded to {@link convertCollectionToPostmanV21}.
   * @returns {string} Pretty-printed JSON string (2-space indentation).
   */
  function formatCollectionJson(collection, overrides = {}) {
    return JSON.stringify(convertCollectionToPostmanV21(collection, overrides), null, 2);
  }

  return {
    POSTMAN_V21_SCHEMA,
    sanitizeFilename,
    buildExportFilename,
    extractDescriptionText,
    buildPostmanUrl,
    buildPostmanHeaders,
    buildPostmanBody,
    buildPostmanAuth,
    buildPostmanEvents,
    buildPostmanVariables,
    countExportStats,
    convertItemToPostmanV21,
    convertCollectionToPostmanV21,
    formatCollectionJson,
  };
});
