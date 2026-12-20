/**
 * Theme manager for Postman Lightweight.
 *
 * Manages the active color theme, validation, persistence in localStorage,
 * and immediate application to document.documentElement via data-theme.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PostmanTheme = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEY = "postman-lightweight.theme";
  const DEFAULT_THEME = "dark";

  const THEMES = Object.freeze([
    Object.freeze({
      id: "dark",
      label: "Dark",
      description: "Default deep charcoal theme",
      colorScheme: "dark",
      swatch: Object.freeze(["#111318", "#1b1f28", "#ff6c37"]),
    }),
    Object.freeze({
      id: "light",
      label: "Light",
      description: "Crisp daylight theme",
      colorScheme: "light",
      swatch: Object.freeze(["#f6f7f9", "#ffffff", "#e5531f"]),
    }),
    Object.freeze({
      id: "nord",
      label: "Nord",
      description: "Arctic slate-blue palette",
      colorScheme: "dark",
      swatch: Object.freeze(["#242933", "#333a47", "#88c0d0"]),
    }),
    Object.freeze({
      id: "solarized",
      label: "Solarized",
      description: "Classic Solarized dark palette",
      colorScheme: "dark",
      swatch: Object.freeze(["#002b36", "#073642", "#cb4b16"]),
    }),
  ]);

  const THEME_MAP = Object.freeze(
    THEMES.reduce((acc, theme) => {
      acc[theme.id] = theme;
      return acc;
    }, {})
  );

  function getDefaultStorage() {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  }

  function getDefaultDocument() {
    try {
      return typeof document !== "undefined" ? document : null;
    } catch {
      return null;
    }
  }

  function isValidTheme(themeId) {
    return typeof themeId === "string" && Object.prototype.hasOwnProperty.call(THEME_MAP, themeId);
  }

  function normalizeTheme(themeId) {
    if (typeof themeId !== "string") return DEFAULT_THEME;
    const cleaned = themeId.trim().toLowerCase();
    return isValidTheme(cleaned) ? cleaned : DEFAULT_THEME;
  }

  function getThemeMeta(themeId) {
    return THEME_MAP[normalizeTheme(themeId)];
  }

  function loadTheme(storage = getDefaultStorage()) {
    if (!storage || typeof storage.getItem !== "function") {
      return DEFAULT_THEME;
    }
    try {
      return normalizeTheme(storage.getItem(STORAGE_KEY));
    } catch {
      return DEFAULT_THEME;
    }
  }

  function saveTheme(themeId, storage = getDefaultStorage()) {
    const normalized = normalizeTheme(themeId);
    if (storage && typeof storage.setItem === "function") {
      try {
        storage.setItem(STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota or access errors gracefully.
      }
    }
    return normalized;
  }

  function applyTheme(themeId, doc = getDefaultDocument()) {
    const meta = getThemeMeta(themeId);
    const rootEl = doc && doc.documentElement;
    if (rootEl) {
      if (typeof rootEl.setAttribute === "function") {
        rootEl.setAttribute("data-theme", meta.id);
      }
      if (rootEl.style) {
        rootEl.style.colorScheme = meta.colorScheme;
      }
    }
    return meta.id;
  }

  function initTheme(options = {}) {
    const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    const doc = options.doc !== undefined ? options.doc : getDefaultDocument();
    const themeId = loadTheme(storage);
    return applyTheme(themeId, doc);
  }

  function setTheme(themeId, options = {}) {
    const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    const doc = options.doc !== undefined ? options.doc : getDefaultDocument();
    const normalized = saveTheme(themeId, storage);
    applyTheme(normalized, doc);
    if (typeof options.onChange === "function") {
      options.onChange(getThemeMeta(normalized));
    }
    return normalized;
  }

  function getCurrentTheme(doc = getDefaultDocument()) {
    const rootEl = doc && doc.documentElement;
    if (rootEl && typeof rootEl.getAttribute === "function") {
      return normalizeTheme(rootEl.getAttribute("data-theme"));
    }
    return DEFAULT_THEME;
  }

  function getNextTheme(currentThemeId) {
    const current = normalizeTheme(currentThemeId);
    const idx = THEMES.findIndex((t) => t.id === current);
    const nextIdx = (idx + 1) % THEMES.length;
    return THEMES[nextIdx].id;
  }

  return {
    STORAGE_KEY,
    DEFAULT_THEME,
    THEMES,
    isValidTheme,
    normalizeTheme,
    getThemeMeta,
    loadTheme,
    saveTheme,
    applyTheme,
    initTheme,
    setTheme,
    getCurrentTheme,
    getNextTheme,
  };
});
