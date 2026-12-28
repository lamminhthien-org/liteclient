/* Generated from frontend/engines/collection-ops/ — run `npm run build:engines` to rebuild. */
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

  // frontend/engines/collection-ops/index.js
  var index_exports = {};
  __export(index_exports, {
    addFolderToItems: () => addFolderToItems,
    addRequestToItems: () => addRequestToItems,
    buildCiCdYaml: () => buildCiCdYaml,
    buildPostmanCliCommand: () => buildPostmanCliCommand,
    createMockConfig: () => createMockConfig,
    createMonitorConfig: () => createMonitorConfig,
    deleteRequestFromItems: () => deleteRequestFromItems,
    duplicateCollection: () => duplicateCollection,
    duplicateRequestInItems: () => duplicateRequestInItems,
    flattenCollectionRequests: () => flattenCollectionRequests,
    forkCollection: () => forkCollection,
    formatOpenApiYaml: () => formatOpenApiYaml,
    generateId: () => generateId,
    generateOpenApiSpec: () => generateOpenApiSpec,
    generateTestsForCollection: () => generateTestsForCollection,
    matchMockRoute: () => matchMockRoute,
    moveCollection: () => moveCollection,
    renameRequestInItems: () => renameRequestInItems,
    sortCollectionItems: () => sortCollectionItems
  });

  // frontend/engines/collection-ops/helpers.js
  var METHOD_ORDER = [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS"
  ];
  var METHOD_RANK = new Map(METHOD_ORDER.map((m, i) => [m, i]));
  var idCounter = 0;
  function generateId(prefix = "local") {
    idCounter += 1;
    const safePrefix = String(prefix || "local").trim().replace(/[^a-zA-Z0-9_-]+/g, "-") || "local";
    const rand = Math.random().toString(36).slice(2, 6);
    return `${safePrefix}-${Date.now()}-${idCounter.toString(36)}-${rand}`;
  }
  function deepClone(value) {
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (value instanceof Date) {
      return new Date(value.getTime());
    }
    if (Array.isArray(value)) {
      return value.map((entry) => deepClone(entry));
    }
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = deepClone(value[key]);
    }
    return copy;
  }
  function slugify(text, fallback = "collection") {
    const cleaned = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return cleaned || fallback;
  }
  function extractUrlString(rawUrl) {
    if (typeof rawUrl === "string") return rawUrl;
    if (rawUrl && typeof rawUrl === "object") {
      if (typeof rawUrl.raw === "string") return rawUrl.raw;
      const protocol = rawUrl.protocol ? `${rawUrl.protocol}://` : "";
      const host = Array.isArray(rawUrl.host) ? rawUrl.host.join(".") : String(rawUrl.host || "");
      const port = rawUrl.port ? `:${rawUrl.port}` : "";
      const path = Array.isArray(rawUrl.path) ? rawUrl.path.join("/") : String(rawUrl.path || "");
      return `${protocol}${host}${port}${path ? `/${path.replace(/^\/+/, "")}` : ""}`;
    }
    return "";
  }
  function extractDescriptionText(desc) {
    if (!desc) return "";
    if (typeof desc === "string") return desc;
    if (typeof desc === "object" && typeof desc.content === "string") {
      return desc.content;
    }
    return "";
  }
  function getChildItems(item) {
    if (!item || typeof item !== "object") return [];
    if (Array.isArray(item.items)) return item.items;
    if (Array.isArray(item.item)) return item.item;
    return [];
  }
  function isFolderItem(item) {
    if (!item || typeof item !== "object") return false;
    if (item.$kind === "folder") return true;
    if (item.method || item.request) return false;
    return Array.isArray(item.items) || Array.isArray(item.item) || !item.method;
  }
  function getItemMethod(item) {
    if (!item || typeof item !== "object") return "";
    const raw = item.method ?? item.request?.method ?? "";
    return raw ? String(raw).toUpperCase() : "";
  }
  function flattenCollectionRequests(items, folderPath = []) {
    const result = [];
    const list = Array.isArray(items) ? items : [];
    const currentPath = Array.isArray(folderPath) ? folderPath : [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (isFolderItem(item)) {
        const nextPath = item.name ? [...currentPath, String(item.name)] : [...currentPath];
        const children = getChildItems(item);
        result.push(...flattenCollectionRequests(children, nextPath));
      } else {
        result.push({
          item,
          id: item.id != null ? String(item.id) : "",
          name: String(item.name || "Untitled Request"),
          method: getItemMethod(item) || "GET",
          url: extractUrlString(item.url ?? item.request?.url ?? ""),
          folderPath: [...currentPath]
        });
      }
    }
    return result;
  }
  function insertIntoFolder(items, parentFolderId, newEntry) {
    if (!parentFolderId) {
      items.push(newEntry);
      return true;
    }
    for (const entry of items) {
      if (!entry || typeof entry !== "object") continue;
      if (isFolderItem(entry)) {
        if (entry.id === parentFolderId) {
          if (!Array.isArray(entry.items)) {
            entry.items = Array.isArray(entry.item) ? entry.item : [];
          }
          entry.items.push(newEntry);
          return true;
        }
        const childList = Array.isArray(entry.items) ? entry.items : Array.isArray(entry.item) ? entry.item : null;
        if (childList && insertIntoFolder(childList, parentFolderId, newEntry)) {
          return true;
        }
      }
    }
    return false;
  }
  function addFolderToItems(items, name, parentFolderId = null) {
    const nextItems = deepClone(Array.isArray(items) ? items : []);
    const folder = {
      id: generateId("local-folder"),
      name: String(name || "New Folder").trim() || "New Folder",
      $kind: "folder",
      isLocal: true,
      items: []
    };
    const inserted = insertIntoFolder(nextItems, parentFolderId, folder);
    if (!inserted) {
      nextItems.push(folder);
    }
    return { items: nextItems, folder };
  }
  function addRequestToItems(items, reqInput = {}, parentFolderId = null) {
    const nextItems = deepClone(Array.isArray(items) ? items : []);
    const input = reqInput && typeof reqInput === "object" ? reqInput : {};
    const request = {
      id: input.id ? String(input.id) : generateId("local-req"),
      name: String(input.name || "Untitled Request").trim() || "Untitled Request",
      $kind: "http-request",
      isLocal: true,
      method: String(input.method || "GET").toUpperCase(),
      url: extractUrlString(input.url),
      headers: Array.isArray(input.headers) ? deepClone(input.headers) : [],
      queryParams: Array.isArray(input.queryParams) ? deepClone(input.queryParams) : [],
      body: input.body !== void 0 ? deepClone(input.body) : null,
      auth: input.auth !== void 0 ? deepClone(input.auth) : null,
      description: input.description !== void 0 ? input.description : null,
      scripts: input.scripts !== void 0 ? deepClone(input.scripts) : null
    };
    const inserted = insertIntoFolder(nextItems, parentFolderId, request);
    if (!inserted) {
      nextItems.push(request);
    }
    return { items: nextItems, request };
  }
  function regenerateItemIds(item) {
    const cloned = deepClone(item);
    if (!cloned || typeof cloned !== "object") return cloned;
    if (isFolderItem(cloned)) {
      cloned.id = generateId("local-folder");
      if (Array.isArray(cloned.items)) {
        cloned.items = cloned.items.map(regenerateItemIds);
      }
      if (Array.isArray(cloned.item)) {
        cloned.item = cloned.item.map(regenerateItemIds);
      }
    } else {
      cloned.id = generateId("local-req");
    }
    return cloned;
  }
  function renameRequestInItems(items, requestId, newName) {
    const nextItems = deepClone(Array.isArray(items) ? items : []);
    const trimmed = String(newName || "").trim();
    if (!requestId || !trimmed) return { items: nextItems, request: null };
    let updated = null;
    function walk(list) {
      if (!Array.isArray(list)) return false;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        if (!isFolderItem(item) && item.id === requestId) {
          item.name = trimmed;
          updated = item;
          return true;
        }
        const children = Array.isArray(item.items) ? item.items : Array.isArray(item.item) ? item.item : null;
        if (children && walk(children)) return true;
      }
      return false;
    }
    walk(nextItems);
    return { items: nextItems, request: updated };
  }
  function duplicateRequestInItems(items, requestId) {
    const nextItems = deepClone(Array.isArray(items) ? items : []);
    if (!requestId) return { items: nextItems, request: null };
    let clonedReq = null;
    function walk(list) {
      if (!Array.isArray(list)) return false;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item !== "object") continue;
        if (!isFolderItem(item) && item.id === requestId) {
          const copy = regenerateItemIds(item);
          const baseName = String(item.name || "Untitled Request").trim() || "Untitled Request";
          copy.name = `${baseName} Copy`;
          copy.isLocal = true;
          list.splice(i + 1, 0, copy);
          clonedReq = copy;
          return true;
        }
        const children = Array.isArray(item.items) ? item.items : Array.isArray(item.item) ? item.item : null;
        if (children && walk(children)) return true;
      }
      return false;
    }
    walk(nextItems);
    return { items: nextItems, request: clonedReq };
  }
  function deleteRequestFromItems(items, requestId) {
    const nextItems = deepClone(Array.isArray(items) ? items : []);
    if (!requestId) return { items: nextItems, deleted: null };
    let deleted = null;
    function walk(list) {
      if (!Array.isArray(list)) return false;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item !== "object") continue;
        if (!isFolderItem(item) && item.id === requestId) {
          deleted = list.splice(i, 1)[0];
          return true;
        }
        const children = Array.isArray(item.items) ? item.items : Array.isArray(item.item) ? item.item : null;
        if (children && walk(children)) return true;
      }
      return false;
    }
    walk(nextItems);
    return { items: nextItems, deleted };
  }
  function duplicateCollection(col, { name } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const cloned = deepClone(source);
    const defaultName = `${String(source.name || "Collection").trim() || "Collection"} Copy`;
    cloned.id = generateId("local-col");
    cloned.name = name !== void 0 && String(name).trim() ? String(name).trim() : defaultName;
    if (Array.isArray(cloned.items)) {
      cloned.items = cloned.items.map(regenerateItemIds);
    }
    if (Array.isArray(cloned.item)) {
      cloned.item = cloned.item.map(regenerateItemIds);
    }
    return cloned;
  }

  // frontend/engines/collection-ops/tree-ops.js
  function compareItemsByMode(a, b, mode) {
    const nameA = String(a && a.name || "").toLowerCase();
    const nameB = String(b && b.name || "").toLowerCase();
    if (mode === "name-desc") {
      return nameB.localeCompare(nameA);
    }
    if (mode === "method") {
      const rankA = isFolderItem(a) ? 99 : METHOD_RANK.has(getItemMethod(a)) ? METHOD_RANK.get(getItemMethod(a)) : 98;
      const rankB = isFolderItem(b) ? 99 : METHOD_RANK.has(getItemMethod(b)) ? METHOD_RANK.get(getItemMethod(b)) : 98;
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return nameA.localeCompare(nameB);
    }
    return nameA.localeCompare(nameB);
  }
  function sortCollectionItems(items, mode = "name-asc", recursive = true) {
    const list = deepClone(Array.isArray(items) ? items : []);
    list.sort((a, b) => compareItemsByMode(a, b, mode));
    if (recursive) {
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        if (isFolderItem(entry)) {
          if (Array.isArray(entry.items)) {
            entry.items = sortCollectionItems(entry.items, mode, true);
          }
          if (Array.isArray(entry.item)) {
            entry.item = sortCollectionItems(entry.item, mode, true);
          }
        }
      }
    }
    return list;
  }
  function forkCollection(col, {
    targetWorkspaceId = "__local__",
    targetWorkspaceName = "Local Workspace",
    label,
    envKeys = [],
    autoPull = false,
    watchSource = true,
    useAs = "fork"
  } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const sourceName = String(source.name || "Collection").trim() || "Collection";
    const forkName = label && String(label).trim() ? String(label).trim() : `${sourceName}'s Fork`;
    const forkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const normalizedEnvKeys = Array.isArray(envKeys) ? [...envKeys] : [];
    const normalizedUseAs = useAs === "dependency" ? "dependency" : "fork";
    const collection = duplicateCollection(source, { name: forkName });
    collection.workspaceId = targetWorkspaceId;
    collection.workspaceName = targetWorkspaceName;
    collection.isLocal = targetWorkspaceId === "__local__";
    collection.forkedFrom = {
      id: source.id || "",
      name: sourceName,
      useAs: normalizedUseAs,
      autoPull: Boolean(autoPull),
      watchSource: Boolean(watchSource),
      envKeys: normalizedEnvKeys,
      forkedAt
    };
    const forkMeta = {
      sourceCollectionId: source.id || "",
      sourceCollectionName: sourceName,
      forkedCollectionId: collection.id,
      label: forkName,
      targetWorkspaceId,
      targetWorkspaceName,
      useAs: normalizedUseAs,
      autoPull: Boolean(autoPull),
      watchSource: Boolean(watchSource),
      envKeys: normalizedEnvKeys,
      forkedAt
    };
    const dependencyDescriptor = normalizedUseAs === "dependency" ? {
      type: "local-dependency",
      name: forkName,
      sourceCollectionId: source.id || "",
      sourceCollectionName: sourceName,
      localCollectionId: collection.id,
      workspaceId: targetWorkspaceId,
      workspaceName: targetWorkspaceName,
      envKeys: normalizedEnvKeys,
      autoPull: Boolean(autoPull),
      watchSource: Boolean(watchSource),
      linkedAt: forkedAt
    } : null;
    return {
      collection,
      forkMeta,
      dependencyDescriptor
    };
  }
  function moveCollection(col, { targetWorkspaceId, targetWorkspaceName, monitors = [] } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const movedAt = (/* @__PURE__ */ new Date()).toISOString();
    const collection = deepClone(source);
    if (targetWorkspaceId !== void 0) {
      collection.workspaceId = targetWorkspaceId;
      collection.isLocal = targetWorkspaceId === "__local__";
    }
    if (targetWorkspaceName !== void 0) {
      collection.workspaceName = targetWorkspaceName;
    }
    collection.movedAt = movedAt;
    let pausedMonitorCount = 0;
    const updatedMonitors = (Array.isArray(monitors) ? monitors : []).map((m) => {
      const cloned = deepClone(m);
      if (cloned && source.id && cloned.collectionId === source.id) {
        cloned.status = "paused";
        cloned.enabled = false;
        cloned.pausedReason = "Collection moved to another workspace";
        cloned.updatedAt = movedAt;
        pausedMonitorCount += 1;
      }
      return cloned;
    });
    return {
      collection,
      updatedMonitors,
      pausedMonitorCount
    };
  }
  function generateTestsForCollection(col) {
    const source = col && typeof col === "object" ? col : {};
    const requests = flattenCollectionRequests(getChildItems(source));
    return requests.map((req) => {
      const method = String(req.method || "GET").toUpperCase();
      const lines = [];
      if (method === "POST") {
        lines.push('pm.test("Status code is 200 or 201 (2xx)", function () {');
        lines.push("  const code = pm.response.code;");
        lines.push(
          "  pm.expect(code === 200 || code === 201 || (code >= 200 && code < 300)).to.be.true;"
        );
        lines.push("});");
      } else {
        lines.push('pm.test("Status code is 200 or 204 (2xx)", function () {');
        lines.push("  const code = pm.response.code;");
        lines.push(
          "  pm.expect(code === 200 || code === 204 || (code >= 200 && code < 300)).to.be.true;"
        );
        lines.push("});");
      }
      lines.push("");
      lines.push('pm.test("Response time is less than 2000ms", function () {');
      lines.push("  pm.expect(pm.response.responseTime).to.be.below(2000);");
      lines.push("});");
      if (method !== "DELETE") {
        lines.push("");
        lines.push(
          'pm.test("Response has JSON content-type and valid JSON", function () {'
        );
        lines.push(
          '  const contentType = pm.response.headers.get("Content-Type") || "";'
        );
        lines.push(
          '  pm.expect(contentType.toLowerCase()).to.include("application/json");'
        );
        lines.push("  pm.expect(() => pm.response.json()).to.not.throw();");
        lines.push("});");
      }
      return {
        requestId: req.id,
        name: req.name,
        method,
        url: req.url,
        script: lines.join("\n")
      };
    });
  }
  function normalizePathForOpenApi(rawUrl) {
    const str = String(rawUrl || "").trim();
    if (!str) return "/";
    const noHash = str.split("#")[0];
    const noQuery = noHash.split("?")[0];
    let pathPart = noQuery;
    const schemeMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*(.*)$/.exec(noQuery);
    if (schemeMatch) {
      pathPart = schemeMatch[1] || "/";
    } else if (/^\{\{[^}]+\}\}/.test(noQuery)) {
      const rest = noQuery.replace(/^\{\{[^}]+\}\}/, "");
      if (rest.startsWith("/") || rest === "") {
        pathPart = rest || "/";
      } else {
        const slashIdx = rest.indexOf("/");
        pathPart = slashIdx >= 0 ? rest.slice(slashIdx) : "/";
      }
    } else if (!pathPart.startsWith("/")) {
      const slashIdx = pathPart.indexOf("/");
      if (slashIdx >= 0 && /[.:]/.test(pathPart.slice(0, slashIdx))) {
        pathPart = pathPart.slice(slashIdx);
      } else {
        pathPart = `/${pathPart}`;
      }
    }
    if (!pathPart.startsWith("/")) {
      pathPart = `/${pathPart}`;
    }
    pathPart = pathPart.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, "{$1}").replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, "{$1}");
    pathPart = pathPart.replace(/\/{2,}/g, "/");
    return pathPart || "/";
  }
  function extractQueryParamsFromRequest(item, urlStr) {
    const params = [];
    const seen = /* @__PURE__ */ new Set();
    const explicit = item.queryParams ?? item.request?.url?.query;
    if (Array.isArray(explicit)) {
      for (const p of explicit) {
        if (!p || !p.key && !p.name) continue;
        if (p.disabled === true || p.enabled === false) continue;
        const name = String(p.key ?? p.name);
        if (seen.has(name)) continue;
        seen.add(name);
        params.push({
          name,
          in: "query",
          required: false,
          schema: { type: "string" },
          ...p.value !== void 0 && p.value !== "" ? { example: String(p.value) } : {}
        });
      }
    }
    const noHash = String(urlStr || "").split("#")[0];
    const qIdx = noHash.indexOf("?");
    if (qIdx >= 0) {
      const qs = noHash.slice(qIdx + 1);
      for (const pair of qs.split("&")) {
        if (!pair) continue;
        const eqIdx = pair.indexOf("=");
        const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
        const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : "";
        const name = decodeURIComponent(rawKey.replace(/\+/g, " "));
        if (!name || seen.has(name)) continue;
        seen.add(name);
        params.push({
          name,
          in: "query",
          required: false,
          schema: { type: "string" },
          ...rawVal ? { example: decodeURIComponent(rawVal.replace(/\+/g, " ")) } : {}
        });
      }
    }
    return params;
  }

  // frontend/engines/collection-ops/mutate-ops.js
  function inferJsonSchema(value) {
    if (value === null || value === void 0) {
      return { type: "object", nullable: true };
    }
    if (Array.isArray(value)) {
      return {
        type: "array",
        items: value.length > 0 ? inferJsonSchema(value[0]) : { type: "string" }
      };
    }
    const t = typeof value;
    if (t === "boolean") return { type: "boolean" };
    if (t === "number") {
      return Number.isInteger(value) ? { type: "integer" } : { type: "number" };
    }
    if (t === "string") return { type: "string" };
    if (t === "object") {
      const properties = {};
      for (const key of Object.keys(value)) {
        properties[key] = inferJsonSchema(value[key]);
      }
      return {
        type: "object",
        properties
      };
    }
    return { type: "string" };
  }
  function extractRequestBodySpec(item) {
    const rawBody = item.body ?? item.request?.body;
    if (!rawBody) return null;
    if (typeof rawBody === "string") {
      const trimmed = rawBody.trim();
      if (!trimmed) return null;
      try {
        const parsed = JSON.parse(trimmed);
        return {
          required: true,
          content: {
            "application/json": {
              schema: inferJsonSchema(parsed),
              example: parsed
            }
          }
        };
      } catch (_) {
        return {
          required: true,
          content: {
            "text/plain": {
              schema: { type: "string" },
              example: trimmed
            }
          }
        };
      }
    }
    if (typeof rawBody !== "object") return null;
    const mode = String(rawBody.mode ?? rawBody.type ?? "").toLowerCase();
    if (mode === "none") return null;
    if (mode === "formdata" || mode === "form-data") {
      const rows = Array.isArray(rawBody.formdata) ? rawBody.formdata : Array.isArray(rawBody.content) ? rawBody.content : [];
      const properties = {};
      for (const r of rows) {
        if (!r || !r.key || r.disabled === true || r.enabled === false) continue;
        properties[String(r.key)] = r.type === "file" ? { type: "string", format: "binary" } : { type: "string" };
      }
      return {
        content: {
          "multipart/form-data": {
            schema: { type: "object", properties }
          }
        }
      };
    }
    if (mode === "urlencoded" || mode === "x-www-form-urlencoded") {
      const rows = Array.isArray(rawBody.urlencoded) ? rawBody.urlencoded : Array.isArray(rawBody.content) ? rawBody.content : [];
      const properties = {};
      for (const r of rows) {
        if (!r || !r.key || r.disabled === true || r.enabled === false) continue;
        properties[String(r.key)] = { type: "string" };
      }
      return {
        content: {
          "application/x-www-form-urlencoded": {
            schema: { type: "object", properties }
          }
        }
      };
    }
    const rawText = typeof rawBody.raw === "string" ? rawBody.raw : typeof rawBody.content === "string" ? rawBody.content : "";
    if (!rawText.trim()) return null;
    try {
      const parsed = JSON.parse(rawText);
      return {
        required: true,
        content: {
          "application/json": {
            schema: inferJsonSchema(parsed),
            example: parsed
          }
        }
      };
    } catch (_) {
      return {
        required: true,
        content: {
          "text/plain": {
            schema: { type: "string" },
            example: rawText
          }
        }
      };
    }
  }
  function extractCollectionServers(col, requests) {
    const servers = [];
    const seen = /* @__PURE__ */ new Set();
    const rawVars = col.variables ?? col.variable;
    const varEntries = Array.isArray(rawVars) ? rawVars : rawVars && typeof rawVars === "object" ? Object.entries(rawVars).map(([key, value]) => ({ key, value })) : [];
    for (const v of varEntries) {
      if (!v || !v.key) continue;
      const val = String(v.value ?? "").trim();
      if (!val) continue;
      if (/^https?:\/\//i.test(val) && !seen.has(val)) {
        seen.add(val);
        servers.push({
          url: val,
          description: `From collection variable "${v.key}"`
        });
      }
    }
    if (servers.length === 0) {
      for (const req of requests) {
        const match = /^(https?:\/\/[^/?#]+)/i.exec(req.url || "");
        if (match && !seen.has(match[1])) {
          seen.add(match[1]);
          servers.push({ url: match[1] });
          break;
        }
      }
    }
    return servers;
  }
  function generateOpenApiSpec(col) {
    const source = col && typeof col === "object" ? col : {};
    const requests = flattenCollectionRequests(getChildItems(source));
    const description = extractDescriptionText(source.description);
    const info = {
      title: String(source.name || "API Collection"),
      version: "1.0.0"
    };
    if (description) {
      info.description = description;
    }
    const spec = {
      openapi: "3.0.3",
      info
    };
    const servers = extractCollectionServers(source, requests);
    if (servers.length > 0) {
      spec.servers = servers;
    }
    const tagSet = /* @__PURE__ */ new Set();
    const paths = {};
    for (const req of requests) {
      const pathKey = normalizePathForOpenApi(req.url);
      const methodKey = String(req.method || "GET").toLowerCase();
      if (!paths[pathKey]) {
        paths[pathKey] = {};
      }
      const operation = {
        summary: req.name,
        operationId: slugify(`${methodKey}-${req.name}`, `${methodKey}-request`)
      };
      const opDesc = extractDescriptionText(
        req.item.description ?? req.item.request?.description
      );
      if (opDesc) {
        operation.description = opDesc;
      }
      if (req.folderPath.length > 0) {
        const tag = req.folderPath[req.folderPath.length - 1];
        tagSet.add(tag);
        operation.tags = [tag];
      }
      const parameters = [];
      const pathParamMatches = pathKey.matchAll(/\{([^}]+)\}/g);
      for (const m of pathParamMatches) {
        parameters.push({
          name: m[1],
          in: "path",
          required: true,
          schema: { type: "string" }
        });
      }
      parameters.push(...extractQueryParamsFromRequest(req.item, req.url));
      if (parameters.length > 0) {
        operation.parameters = parameters;
      }
      if (!["get", "head", "delete"].includes(methodKey)) {
        const requestBody = extractRequestBodySpec(req.item);
        if (requestBody) {
          operation.requestBody = requestBody;
        }
      }
      const defaultCode = methodKey === "post" ? "201" : methodKey === "delete" ? "204" : "200";
      operation.responses = {
        [defaultCode]: {
          description: defaultCode === "201" ? "Created" : defaultCode === "204" ? "No Content" : "OK"
        }
      };
      paths[pathKey][methodKey] = operation;
    }
    if (tagSet.size > 0) {
      spec.tags = [...tagSet].map((name) => ({ name }));
    }
    spec.paths = paths;
    return spec;
  }
  function needsYamlQuote(str) {
    if (str === "") return true;
    if (/^\s|\s$/.test(str)) return true;
    if (/^(true|false|null|~|yes|no|on|off)$/i.test(str)) return true;
    if (/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(str)) return true;
    if (/[:#{}[\],&*!|>'"%@`]/.test(str)) return true;
    if (/\n|\r/.test(str)) return true;
    return false;
  }
  function formatYamlScalar(value) {
    if (value === null || value === void 0) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
      return Number.isFinite(value) ? String(value) : "null";
    }
    const str = String(value);
    if (needsYamlQuote(str)) {
      return JSON.stringify(str);
    }
    return str;
  }
  function formatYamlKey(key) {
    const str = String(key);
    if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(str) && !/^(true|false|null|~|yes|no|on|off)$/i.test(str)) {
      return str;
    }
    return JSON.stringify(str);
  }

  // frontend/engines/collection-ops/bulk-ops.js
  function toYamlLines(value, indent = 0) {
    const pad = "  ".repeat(indent);
    if (value === null || value === void 0 || typeof value !== "object") {
      return [`${pad}${formatYamlScalar(value)}`];
    }
    if (Array.isArray(value)) {
      if (value.length === 0) return [`${pad}[]`];
      const lines2 = [];
      for (const item of value) {
        if (item === null || item === void 0 || typeof item !== "object") {
          lines2.push(`${pad}- ${formatYamlScalar(item)}`);
        } else if (Array.isArray(item)) {
          if (item.length === 0) {
            lines2.push(`${pad}- []`);
          } else {
            lines2.push(`${pad}-`);
            lines2.push(...toYamlLines(item, indent + 1));
          }
        } else {
          const keys2 = Object.keys(item);
          if (keys2.length === 0) {
            lines2.push(`${pad}- {}`);
          } else {
            const firstKey = keys2[0];
            const firstVal = item[firstKey];
            const formattedFirstKey = formatYamlKey(firstKey);
            if (firstVal === null || firstVal === void 0 || typeof firstVal !== "object" || Array.isArray(firstVal) && firstVal.length === 0 || !Array.isArray(firstVal) && Object.keys(firstVal).length === 0) {
              const scalarText = Array.isArray(firstVal) ? "[]" : firstVal && typeof firstVal === "object" ? "{}" : formatYamlScalar(firstVal);
              lines2.push(`${pad}- ${formattedFirstKey}: ${scalarText}`);
            } else {
              lines2.push(`${pad}- ${formattedFirstKey}:`);
              lines2.push(...toYamlLines(firstVal, indent + 2));
            }
            for (let i = 1; i < keys2.length; i += 1) {
              const k = keys2[i];
              const v = item[k];
              const fk = formatYamlKey(k);
              if (v === null || v === void 0 || typeof v !== "object" || Array.isArray(v) && v.length === 0 || !Array.isArray(v) && Object.keys(v).length === 0) {
                const scalarText = Array.isArray(v) ? "[]" : v && typeof v === "object" ? "{}" : formatYamlScalar(v);
                lines2.push(`${pad}  ${fk}: ${scalarText}`);
              } else {
                lines2.push(`${pad}  ${fk}:`);
                lines2.push(...toYamlLines(v, indent + 2));
              }
            }
          }
        }
      }
      return lines2;
    }
    const keys = Object.keys(value);
    if (keys.length === 0) return [`${pad}{}`];
    const lines = [];
    for (const key of keys) {
      const val = value[key];
      const fk = formatYamlKey(key);
      if (val === null || val === void 0 || typeof val !== "object") {
        lines.push(`${pad}${fk}: ${formatYamlScalar(val)}`);
      } else if (Array.isArray(val) && val.length === 0) {
        lines.push(`${pad}${fk}: []`);
      } else if (!Array.isArray(val) && Object.keys(val).length === 0) {
        lines.push(`${pad}${fk}: {}`);
      } else {
        lines.push(`${pad}${fk}:`);
        lines.push(...toYamlLines(val, indent + 1));
      }
    }
    return lines;
  }
  function formatOpenApiYaml(spec) {
    return `${toYamlLines(spec, 0).join("\n")}
`;
  }
  function createMockConfig(col, { baseUrl = "http://localhost:4010" } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const requests = flattenCollectionRequests(getChildItems(source));
    const routes = requests.map((req) => {
      const method = String(req.method || "GET").toUpperCase();
      const statusCode = method === "POST" ? 201 : method === "DELETE" ? 204 : 200;
      const body = method === "DELETE" ? null : {
        ok: true,
        mock: true,
        name: req.name,
        method,
        path: normalizePathForOpenApi(req.url)
      };
      return {
        id: generateId("mock-route"),
        requestId: req.id,
        name: req.name,
        method,
        path: normalizePathForOpenApi(req.url),
        statusCode,
        delayMs: 0,
        headers: {
          "Content-Type": "application/json"
        },
        body
      };
    });
    return {
      id: generateId("mock"),
      collectionId: source.id || "",
      name: `${String(source.name || "Collection").trim() || "Collection"} Mock`,
      baseUrl: String(baseUrl || "http://localhost:4010").replace(/\/+$/, ""),
      enabled: true,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      routes
    };
  }
  function splitPathSegments(pathname) {
    const normalized = normalizePathForOpenApi(pathname);
    return normalized.split("/").filter(Boolean);
  }
  function isDynamicSegment(seg) {
    return seg.startsWith("{") && seg.endsWith("}") || seg.startsWith(":");
  }
  function matchMockRoute(mockConfig, method, url) {
    if (!mockConfig || !Array.isArray(mockConfig.routes)) return null;
    const reqMethod = String(method || "GET").toUpperCase();
    const reqSegments = splitPathSegments(url);
    for (const route of mockConfig.routes) {
      if (!route || String(route.method || "").toUpperCase() !== reqMethod) {
        continue;
      }
      const routeSegments = splitPathSegments(route.path);
      if (routeSegments.length !== reqSegments.length) {
        continue;
      }
      let matched = true;
      for (let i = 0; i < routeSegments.length; i += 1) {
        const rs = routeSegments[i];
        const ts = reqSegments[i];
        if (!isDynamicSegment(rs) && rs !== ts) {
          matched = false;
          break;
        }
      }
      if (matched) return route;
    }
    return null;
  }
  function createMonitorConfig(col, { name, intervalMinutes = 60, environmentKey = "", enabled = true } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const requests = flattenCollectionRequests(getChildItems(source));
    const colName = String(source.name || "Collection").trim() || "Collection";
    const isEnabled = Boolean(enabled);
    return {
      id: generateId("monitor"),
      collectionId: source.id || "",
      name: name && String(name).trim() ? String(name).trim() : `${colName} Monitor`,
      intervalMinutes: Number(intervalMinutes) > 0 ? Number(intervalMinutes) : 60,
      environmentKey: String(environmentKey || ""),
      enabled: isEnabled,
      status: isEnabled ? "active" : "paused",
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      lastRunAt: null,
      requestCount: requests.length
    };
  }
  function buildPostmanCliCommand(col, { environmentName = "", iterations = 1, delayMs = 0, bail = false } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const filename = `${slugify(source.name, "collection")}.postman_collection.json`;
    const parts = ["postman collection run", `"./${filename}"`];
    const env = String(environmentName || "").trim();
    if (env) {
      parts.push(`-e "${env}"`);
    }
    const iter = Number(iterations);
    if (Number.isFinite(iter) && iter > 1) {
      parts.push(`-n ${Math.floor(iter)}`);
    }
    const delay = Number(delayMs);
    if (Number.isFinite(delay) && delay > 0) {
      parts.push(`--delay-request ${Math.floor(delay)}`);
    }
    if (bail) {
      parts.push("--bail");
    }
    return parts.join(" ");
  }
  function buildCiCdYaml(col, { environmentName = "", iterations = 1, delayMs = 0, bail = false } = {}) {
    const source = col && typeof col === "object" ? col : {};
    const colName = String(source.name || "Collection").trim() || "Collection";
    const cliCommand = buildPostmanCliCommand(source, {
      environmentName,
      iterations,
      delayMs,
      bail
    });
    return [
      `name: Run ${colName} API Tests`,
      "",
      "on:",
      "  push:",
      "    branches: [main]",
      "  pull_request:",
      "    branches: [main]",
      "  workflow_dispatch:",
      "",
      "jobs:",
      "  api-tests:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - name: Checkout repository",
      "        uses: actions/checkout@v4",
      "",
      "      - name: Install Postman CLI",
      "        run: curl -o- https://dl-cli.pstmn.io/install/linux64.sh | sh",
      "",
      `      - name: Run ${colName}`,
      `        run: ${cliCommand}`,
      ""
    ].join("\n");
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.CollectionOps = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
