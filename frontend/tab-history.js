/**
 * @fileoverview Recently-closed tab history manager for Postman Lightweight.
 *
 * Serializes closed request, collection, and runner tabs, maintains a bounded
 * deduplicated MRU history list, supports search filtering, and persists history
 * to `localStorage`.
 *
 * @example
 * const tabHistory = require("./tab-history.js");
 * let list = tabHistory.loadRecentlyClosed(localStorage);
 * list = tabHistory.recordClosedTab(list, closedTab);
 * tabHistory.saveRecentlyClosed(list, localStorage);
 */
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

  /** @type {string} Storage key used to persist recently closed tabs. */
  const STORAGE_KEY = "postman-lightweight.recently-closed-tabs.v1";
  /** @type {number} Default maximum number of closed tabs retained in history. */
  const DEFAULT_MAX_ITEMS = 25;

  function cloneSafe(value) {
    if (value == null) return value;
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return null;
    }
  }

  /**
   * Serialize a closed tab (request, collection, or runner) into a JSON-safe snapshot.
   *
   * @param {object|null} tab - Tab object being closed.
   * @returns {object|null} Serialized tab snapshot with `closedAt` timestamp, or `null` if invalid.
   */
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

  /**
   * Prepend a closed tab to the history list, deduplicating by `id` and capping at `maxItems`.
   *
   * @param {Array<object>} list - Existing recently-closed tabs list (not mutated).
   * @param {object|null} tab - Closed tab to record.
   * @param {number} [maxItems=DEFAULT_MAX_ITEMS] - Maximum entries to keep (at least 1).
   * @returns {Array<object>} Updated history list, newest-first.
   * @example
   * const next = recordClosedTab(list, { id: "req-1", name: "Get Users", method: "GET" });
   */
  function recordClosedTab(list, tab, maxItems = DEFAULT_MAX_ITEMS) {
    const serialized = serializeClosedTab(tab);
    if (!serialized) return Array.isArray(list) ? list.slice() : [];
    const current = Array.isArray(list) ? list : [];
    const filtered = current.filter((entry) => entry && entry.id !== serialized.id);
    return [serialized, ...filtered].slice(0, Math.max(1, maxItems));
  }

  /**
   * Remove a tab entry from the recently-closed history list by ID.
   *
   * @param {Array<object>} list - Existing history list (not mutated).
   * @param {string} tabId - ID of the tab to remove.
   * @returns {Array<object>} New list excluding the matching tab.
   */
  function removeClosedTab(list, tabId) {
    if (!Array.isArray(list)) return [];
    return list.filter((entry) => entry && entry.id !== tabId);
  }

  /**
   * Filter a list of tabs case-insensitively across `name`, `method`, `url`, and `path`.
   *
   * @param {Array<object>} tabs - Tabs to search.
   * @param {string} [query=""] - Search string; empty query returns a shallow copy of `tabs`.
   * @returns {Array<object>} Matching tabs.
   */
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

  /**
   * Load the recently-closed tabs list from storage.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {Array<object>} Validated list of closed tab entries, or `[]` on error/absence.
   */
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

  /**
   * Persist up to `DEFAULT_MAX_ITEMS` recently-closed tabs to storage.
   *
   * @param {Array<object>} list - History list to persist.
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {void}
   */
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
