/* global module, window */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.PostmanTabDirty = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const ALWAYS_DISCARD_KEY = "postman-lightweight.always-discard-unsaved.v1";

  function normalizeParams(params) {
    if (!Array.isArray(params)) return [];
    return params
      .filter((p) => p && (p.key || p.value || p.description))
      .map((p) => ({
        key: String(p.key || ""),
        value: String(p.value || ""),
        description: String(p.description || ""),
        enabled: p.enabled !== false,
      }));
  }

  function normalizeBody(body) {
    if (!body || typeof body !== "object") {
      return { mode: "none", raw: "", rawLanguage: "json", urlencoded: [], formdata: [], graphql: { query: "", variables: "" } };
    }
    return {
      mode: String(body.mode || "none"),
      raw: String(body.raw || ""),
      rawLanguage: String(body.rawLanguage || "json"),
      urlencoded: Array.isArray(body.urlencoded)
        ? body.urlencoded
            .filter((r) => r && (r.key || r.value))
            .map((r) => ({ key: String(r.key || ""), value: String(r.value || ""), enabled: r.enabled !== false }))
        : [],
      formdata: Array.isArray(body.formdata)
        ? body.formdata
            .filter((r) => r && (r.key || r.value))
            .map((r) => ({
              key: String(r.key || ""),
              value: String(r.value || ""),
              type: String(r.type || "text"),
              enabled: r.enabled !== false,
            }))
        : [],
      graphql: {
        query: String(body.graphql?.query || ""),
        variables: String(body.graphql?.variables || ""),
      },
    };
  }

  function normalizeAuth(auth) {
    if (!auth || typeof auth !== "object") {
      return { type: "noauth", config: {} };
    }
    const config = auth.config && typeof auth.config === "object" ? auth.config : {};
    const sortedConfig = {};
    for (const k of Object.keys(config).sort()) {
      sortedConfig[k] = config[k] == null ? "" : String(config[k]);
    }
    return {
      type: String(auth.type || "noauth"),
      config: sortedConfig,
    };
  }

  function computeTabSnapshot(tab) {
    if (!tab || (tab.kind && tab.kind !== "request")) return "";
    const payload = {
      method: String(tab.method || "GET").toUpperCase(),
      url: String(tab.url || ""),
      params: normalizeParams(tab.params),
      body: normalizeBody(tab.body),
      auth: normalizeAuth(tab.auth),
      description: String(tab.description || ""),
      scripts: {
        beforeRequest: String(tab.scripts?.beforeRequest || ""),
        afterResponse: String(tab.scripts?.afterResponse || ""),
      },
    };
    return JSON.stringify(payload);
  }

  function isTabDirty(tab) {
    if (!tab || (tab.kind && tab.kind !== "request")) return false;
    // Unsaved scratch / newly created request is always dirty until saved
    if (!tab.item) return true;
    if (typeof tab.savedSnapshot !== "string") return false;
    return computeTabSnapshot(tab) !== tab.savedSnapshot;
  }

  function loadAlwaysDiscardPref(storage) {
    try {
      const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!store) return false;
      return store.getItem(ALWAYS_DISCARD_KEY) === "true";
    } catch {
      return false;
    }
  }

  function saveAlwaysDiscardPref(value, storage) {
    try {
      const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!store) return;
      if (value) {
        store.setItem(ALWAYS_DISCARD_KEY, "true");
      } else {
        store.removeItem(ALWAYS_DISCARD_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  return {
    ALWAYS_DISCARD_KEY,
    computeTabSnapshot,
    isTabDirty,
    loadAlwaysDiscardPref,
    saveAlwaysDiscardPref,
  };
});
