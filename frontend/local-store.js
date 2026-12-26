/**
 * @fileoverview Offline-first local storage for collections and requests.
 *
 * Manages persistence of local collections, requests, and offline preferences
 * in `localStorage`, and builds selective payloads for syncing local items to
 * a Postman cloud workspace.
 *
 * @example
 * const LocalStore = require("./local-store.js");
 * const data = LocalStore.loadLocalData(localStorage);
 * const col = LocalStore.createLocalCollection(data, "My Local API");
 * LocalStore.saveRequestToLocalCollection(data, col.id, {
 *   name: "List Users",
 *   method: "GET",
 *   url: "http://localhost:3000/users",
 * });
 * LocalStore.saveLocalData(data, localStorage);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LocalStore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  /** @type {string} Storage key used in `localStorage`. */
  const STORAGE_KEY = "postman-lightweight.local-data.v1";
  /** @type {string} Sentinel workspace ID representing the offline local workspace. */
  const LOCAL_WORKSPACE_ID = "__local__";

  /**
   * Create an empty default local store state object.
   *
   * @returns {{collections: Array<object>, environments: Record<string, object>|null, preferOffline: boolean}}
   *   Fresh default local store payload.
   */
  function createDefaultData() {
    return {
      collections: [],
      environments: null,
      preferOffline: false,
    };
  }

  /**
   * Load local store data from storage, falling back to defaults if missing or corrupt.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {{collections: Array<object>, environments: Record<string, object>|null, preferOffline: boolean}}
   *   Normalized local store data.
   */
  function loadLocalData(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return createDefaultData();
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultData();
      const parsed = JSON.parse(raw);
      return {
        collections: Array.isArray(parsed.collections) ? parsed.collections : [],
        environments: parsed.environments && typeof parsed.environments === "object" ? parsed.environments : null,
        preferOffline: Boolean(parsed.preferOffline),
      };
    } catch (_) {
      return createDefaultData();
    }
  }

  /**
   * Persist local store data to storage.
   *
   * @param {object} data - Local store state to serialize.
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {boolean} `true` if persisted successfully, `false` otherwise.
   */
  function saveLocalData(data, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Create a new local collection and append it to `data.collections`.
   *
   * @param {{collections: Array<object>}} data - Local store state object (mutated in place).
   * @param {string} name - Display name for the new collection.
   * @returns {{id: string, name: string, $kind: string, isLocal: boolean, items: Array<object>}|null}
   *   The created collection, or `null` if `name` is blank.
   * @example
   * const col = createLocalCollection(data, "Auth API");
   */
  function createLocalCollection(data, name) {
    const trimmed = String(name || "").trim();
    if (!trimmed) return null;
    const id = `local-col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const col = {
      id,
      name: trimmed,
      $kind: "collection",
      isLocal: true,
      items: [],
    };
    data.collections.push(col);
    return col;
  }

  /**
   * Save (insert or update in-place by `id`) an HTTP request inside a local collection.
   * Searches nested folders recursively when replacing an existing request.
   *
   * @param {{collections: Array<object>}} data - Local store state object.
   * @param {string} collectionId - Target collection ID.
   * @param {object} reqInput - Request fields (`id`, `name`, `method`, `url`, `headers`, `queryParams`, `body`, `auth`, `description`, `scripts`).
   * @returns {object|null} The saved request item, or `null` if the collection is not found.
   */
  function saveRequestToLocalCollection(data, collectionId, reqInput) {
    const col = data.collections.find((c) => c.id === collectionId);
    if (!col) return null;

    const reqId = reqInput.id
      ? String(reqInput.id)
      : `local-req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const item = {
      id: reqId,
      name: String(reqInput.name || "Untitled Request").trim() || "Untitled Request",
      $kind: "http-request",
      isLocal: true,
      method: String(reqInput.method || "GET").toUpperCase(),
      url: String(reqInput.url || ""),
      headers: Array.isArray(reqInput.headers) ? reqInput.headers : [],
      queryParams: Array.isArray(reqInput.queryParams) ? reqInput.queryParams : [],
      body: reqInput.body || null,
      auth: reqInput.auth || null,
      description: reqInput.description ?? null,
      scripts: reqInput.scripts ?? null,
    };

    const replaceRecursive = (items) => {
      if (!Array.isArray(items)) return false;
      for (let i = 0; i < items.length; i += 1) {
        if (items[i] && items[i].id === reqId) {
          items[i] = item;
          return true;
        }
        if (Array.isArray(items[i]?.items) && replaceRecursive(items[i].items)) {
          return true;
        }
      }
      return false;
    };

    if (!Array.isArray(col.items)) col.items = [];
    if (!replaceRecursive(col.items)) {
      col.items.push(item);
    }
    return item;
  }

  /**
   * Check whether there is any local collection or non-empty environment ready to sync.
   *
   * @param {{collections?: Array<object>}|null} data - Local store data.
   * @param {Record<string, {vars?: Record<string, any>}>|null} environments - Map of local environments.
   * @returns {boolean} `true` if at least one collection or environment variable exists.
   */
  function hasSyncableLocalData(data, environments) {
    if (data && Array.isArray(data.collections) && data.collections.length > 0) {
      return true;
    }
    if (environments && typeof environments === "object") {
      return Object.values(environments).some(
        (env) => env && env.vars && Object.keys(env.vars).length > 0
      );
    }
    return false;
  }

  /**
   * Build a selective sync payload containing only the user-selected collections and environments.
   *
   * @param {object} params - Sync selection options.
   * @param {string} params.workspaceName - Target cloud workspace name.
   * @param {string} [params.visibility="personal"] - Cloud workspace visibility.
   * @param {Array<object>} [params.collections=[]] - Available local collections.
   * @param {Array<string>} [params.selectedCollectionIds=[]] - IDs of collections to include.
   * @param {Record<string, object>} [params.environments={}] - Available local environments keyed by ID.
   * @param {Array<string>} [params.selectedEnvKeys=[]] - Keys of environments to include.
   * @returns {{workspaceName: string, visibility: string, collections: Array<object>, environments: Array<object>}}
   *   Normalized payload ready to send to the sync API.
   */
  function buildSyncPayload({
    workspaceName,
    visibility = "personal",
    collections = [],
    selectedCollectionIds = [],
    environments = {},
    selectedEnvKeys = [],
  }) {
    const colSet = new Set(selectedCollectionIds);
    const envSet = new Set(selectedEnvKeys);

    const chosenCollections = collections
      .filter((col) => colSet.has(col.id))
      .map((col) => {
        let variables = null;
        const rawVars = col.variables ?? col.variable;
        if (Array.isArray(rawVars) && rawVars.length > 0) {
          variables = rawVars;
        } else if (rawVars && typeof rawVars === "object" && Object.keys(rawVars).length > 0) {
          variables = Object.entries(rawVars).map(([k, v]) => ({
            key: String(k),
            value: String(v ?? ""),
          }));
        }
        return {
          name: col.name,
          description: col.description ?? null,
          auth: col.auth ?? null,
          variables,
          items: (col.items || []).map((item) => ({
            id: item.id || "",
            name: item.name || "Untitled Request",
            $kind: "http-request",
            method: (item.method || "GET").toUpperCase(),
            url: item.url || "",
            headers: item.headers || null,
            queryParams: item.queryParams || null,
            body: item.body || null,
            auth: item.auth || null,
            description: item.description ?? null,
            scripts: item.scripts ?? null,
            items: [],
          })),
        };
      });

    const chosenEnvironments = Object.entries(environments || {})
      .filter(([key, env]) => envSet.has(key) && env && env.vars && Object.keys(env.vars).length > 0)
      .map(([, env]) => ({
        name: env.name || "Environment",
        vars: Object.fromEntries(
          Object.entries(env.vars).map(([k, v]) => [String(k), String(v ?? "")])
        ),
      }));

    return {
      workspaceName: String(workspaceName || "").trim(),
      visibility: String(visibility || "personal").trim(),
      collections: chosenCollections,
      environments: chosenEnvironments,
    };
  }

  return {
    STORAGE_KEY,
    LOCAL_WORKSPACE_ID,
    createDefaultData,
    loadLocalData,
    saveLocalData,
    createLocalCollection,
    saveRequestToLocalCollection,
    hasSyncableLocalData,
    buildSyncPayload,
  };
});
