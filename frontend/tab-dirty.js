/**
 * @fileoverview Dirty-state tracking for open request tabs in Postman Lightweight.
 *
 * Computes canonical JSON snapshots of request tabs so edits can be compared
 * against the last saved state, and persists the "always discard unsaved changes"
 * user preference.
 *
 * @example
 * const tabDirty = require("./tab-dirty.js");
 * tab.savedSnapshot = tabDirty.computeTabSnapshot(tab);
 * tab.url = "https://api.example.com/v2";
 * tabDirty.isTabDirty(tab); // => true
 */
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

  /** @type {string} Storage key for the "always discard unsaved changes" preference. */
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

  /**
   * Compute a deterministic JSON snapshot of a request tab's editable fields
   * (`method`, `url`, `params`, `body`, `auth`, `description`, `scripts`).
   *
   * @param {object|null} tab - Tab state object.
   * @returns {string} Canonical JSON string, or `""` for null/non-request tabs.
   * @example
   * const snap = computeTabSnapshot({ kind: "request", method: "GET", url: "https://example.com" });
   */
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

  /**
   * Determine whether a request tab has unsaved changes.
   * Non-request tabs are never dirty; scratch tabs without a backing `item` are always dirty.
   *
   * @param {object|null} tab - Tab state object.
   * @returns {boolean} `true` if the tab has unsaved changes.
   */
  function isTabDirty(tab) {
    if (!tab || (tab.kind && tab.kind !== "request")) return false;
    // Unsaved scratch / newly created request is always dirty until saved
    if (!tab.item) return true;
    if (typeof tab.savedSnapshot !== "string") return false;
    return computeTabSnapshot(tab) !== tab.savedSnapshot;
  }

  /**
   * Load the user's "always discard unsaved changes" preference from storage.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {boolean} `true` if the preference is enabled, `false` otherwise.
   */
  function loadAlwaysDiscardPref(storage) {
    try {
      const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!store) return false;
      return store.getItem(ALWAYS_DISCARD_KEY) === "true";
    } catch {
      return false;
    }
  }

  /**
   * Persist or clear the user's "always discard unsaved changes" preference in storage.
   *
   * @param {boolean} value - Whether to enable auto-discard without prompting.
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {void}
   */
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
