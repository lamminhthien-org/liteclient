/* global module, window */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.PostmanTabHistory = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const STORAGE_KEY = "postman-lightweight.recently-closed-tabs.v1";
  const DEFAULT_MAX_ITEMS = 25;

  function cloneSafe(value) {
    if (value == null) return value;
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return null;
    }
  }

  function serializeClosedTab(tab) {
    if (!tab || !tab.id) return null;
    const kind = tab.kind || "request";
    if (kind === "collection" || kind === "runner") {
      return {
        id: String(tab.id),
        kind,
        name: String(tab.name || (kind === "runner" ? "Runner" : "Collection")),
        collectionId: tab.collectionId || null,
        closedAt: Date.now(),
      };
    }
    return {
      id: String(tab.id),
      kind: "request",
      name: String(tab.name || "Untitled Request"),
      method: String(tab.method || "GET").toUpperCase(),
      url: String(tab.url || ""),
      path: String(tab.path || ""),
      collectionId: tab.collectionId || null,
      item: tab.item ? cloneSafe(tab.item) : null,
      params: Array.isArray(tab.params) ? cloneSafe(tab.params) : undefined,
      body: tab.body ? cloneSafe(tab.body) : null,
      auth: tab.auth ? cloneSafe(tab.auth) : null,
      description: String(tab.description || ""),
      scripts: tab.scripts ? cloneSafe(tab.scripts) : { beforeRequest: "", afterResponse: "" },
      savedSnapshot: typeof tab.savedSnapshot === "string" ? tab.savedSnapshot : null,
      closedAt: Date.now(),
    };
  }

  function recordClosedTab(list, tab, maxItems = DEFAULT_MAX_ITEMS) {
    const serialized = serializeClosedTab(tab);
    if (!serialized) return Array.isArray(list) ? list.slice() : [];
    const current = Array.isArray(list) ? list : [];
    const filtered = current.filter((entry) => entry && entry.id !== serialized.id);
    return [serialized, ...filtered].slice(0, Math.max(1, maxItems));
  }

  function removeClosedTab(list, tabId) {
    if (!Array.isArray(list)) return [];
    return list.filter((entry) => entry && entry.id !== tabId);
  }

  function filterTabs(tabs, query) {
    if (!Array.isArray(tabs)) return [];
    const q = String(query || "").trim().toLowerCase();
    if (!q) return tabs.slice();
    return tabs.filter((tab) => {
      if (!tab) return false;
      const name = String(tab.name || "").toLowerCase();
      const method = String(tab.method || "").toLowerCase();
      const url = String(tab.url || "").toLowerCase();
      const path = String(tab.path || "").toLowerCase();
      return name.includes(q) || method.includes(q) || url.includes(q) || path.includes(q);
    });
  }

  function loadRecentlyClosed(storage) {
    try {
      const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!store) return [];
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((entry) => entry && typeof entry.id === "string");
    } catch {
      return [];
    }
  }

  function saveRecentlyClosed(list, storage) {
    try {
      const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!store) return;
      const safeList = Array.isArray(list) ? list.slice(0, DEFAULT_MAX_ITEMS) : [];
      store.setItem(STORAGE_KEY, JSON.stringify(safeList));
    } catch {
      // ignore storage errors
    }
  }

  return {
    STORAGE_KEY,
    DEFAULT_MAX_ITEMS,
    serializeClosedTab,
    recordClosedTab,
    removeClosedTab,
    filterTabs,
    loadRecentlyClosed,
    saveRecentlyClosed,
  };
});
