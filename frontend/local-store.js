((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LocalStore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const STORAGE_KEY = "postman-lightweight.local-data.v1";
  const LOCAL_WORKSPACE_ID = "__local__";

  function createDefaultData() {
    return {
      collections: [],
      environments: null,
      preferOffline: false,
    };
  }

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

  function saveLocalData(data, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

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
