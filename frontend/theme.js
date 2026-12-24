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
    Object.freeze({
      id: "ayu",
      label: "Ayu Dark",
      description: "Minimal obsidian with warm gold",
      colorScheme: "dark",
      swatch: Object.freeze(["#0b0e14", "#131721", "#e6b450"]),
    }),
    Object.freeze({
      id: "ember",
      label: "Ember",
      description: "Warm volcanic charcoal and amber",
      colorScheme: "dark",
      swatch: Object.freeze(["#161312", "#241e1b", "#f97316"]),
    }),
    Object.freeze({
      id: "github-dark",
      label: "GitHub Dark",
      description: "GitHub default dark theme",
      colorScheme: "dark",
      swatch: Object.freeze(["#0d1117", "#161b22", "#58a6ff"]),
    }),
    Object.freeze({
      id: "github-light",
      label: "GitHub Light",
      description: "GitHub clean daylight theme",
      colorScheme: "light",
      swatch: Object.freeze(["#ffffff", "#f6f8fa", "#0969da"]),
    }),
    Object.freeze({
      id: "gruvbox",
      label: "Gruvbox",
      description: "Retro earthy groove palette",
      colorScheme: "dark",
      swatch: Object.freeze(["#282828", "#3c3836", "#fe8019"]),
    }),
    Object.freeze({
      id: "night-owl",
      label: "Night Owl",
      description: "Deep navy built for night coding",
      colorScheme: "dark",
      swatch: Object.freeze(["#011627", "#0b2942", "#82aaff"]),
    }),
    Object.freeze({
      id: "rose-pine-dawn",
      label: "Rosé Pine Dawn",
      description: "Soft warm rose daylight palette",
      colorScheme: "light",
      swatch: Object.freeze(["#faf4ed", "#fffaf3", "#d7827e"]),
    }),
    Object.freeze({
      id: "tokyo-night",
      label: "Tokyo Night",
      description: "Neon twilight inspired by Tokyo",
      colorScheme: "dark",
      swatch: Object.freeze(["#1a1b26", "#24283b", "#7aa2f7"]),
    }),
    Object.freeze({
      id: "one-dark",
      label: "One Dark Pro",
      description: "Iconic Atom & VS Code dark theme",
      colorScheme: "dark",
      swatch: Object.freeze(["#282c34", "#21252b", "#61afef"]),
    }),
    Object.freeze({
      id: "dracula",
      label: "Dracula",
      description: "Vibrant violet and midnight slate",
      colorScheme: "dark",
      swatch: Object.freeze(["#282a36", "#343746", "#bd93f9"]),
    }),
    Object.freeze({
      id: "catppuccin-mocha",
      label: "Catppuccin Mocha",
      description: "Soothing pastel dark palette",
      colorScheme: "dark",
      swatch: Object.freeze(["#1e1e2e", "#313244", "#cba6f7"]),
    }),
    Object.freeze({
      id: "monokai",
      label: "Monokai Pro",
      description: "Classic high-contrast syntax palette",
      colorScheme: "dark",
      swatch: Object.freeze(["#2d2a2e", "#403e41", "#ffd866"]),
    }),
    Object.freeze({
      id: "kanagawa",
      label: "Kanagawa",
      description: "Muted ink inspired by Hokusai",
      colorScheme: "dark",
      swatch: Object.freeze(["#1f1f28", "#2a2a37", "#7e9cd8"]),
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
        rootEl.setAttribute("data-color-scheme", meta.colorScheme);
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
