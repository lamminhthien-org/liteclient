/**
 * @fileoverview Theme manager for Postman Lightweight.
 *
 * Manages the catalog of 17 color themes, ID validation/normalization,
 * persistence in `localStorage`, and immediate application to
 * `document.documentElement` via `data-theme` and `data-color-scheme`.
 *
 * @example
 * const PostmanTheme = require("./theme.js");
 * PostmanTheme.initTheme(); // loads saved theme and applies it to document
 * PostmanTheme.setTheme("nord", { onChange: (meta) => console.log(meta.label) });
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PostmanTheme = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /** @type {string} Storage key used to persist the active theme ID. */
  const STORAGE_KEY = "postman-lightweight.theme";
  /** @type {string} Fallback theme ID when no valid preference is stored. */
  const DEFAULT_THEME = "dark";

  /**
   * Frozen list of all supported theme definitions.
   * @type {ReadonlyArray<Readonly<{id: string, label: string, description: string, colorScheme: "dark"|"light", swatch: ReadonlyArray<string>}>>}
   */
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

  /**
   * Check whether a theme ID exists in `THEMES`.
   *
   * @param {unknown} themeId - Candidate theme identifier.
   * @returns {boolean} `true` if `themeId` is a known theme ID.
   */
  function isValidTheme(themeId) {
    return typeof themeId === "string" && Object.prototype.hasOwnProperty.call(THEME_MAP, themeId);
  }

  /**
   * Trim, lowercase, and validate a theme ID, falling back to `DEFAULT_THEME`.
   *
   * @param {unknown} themeId - Raw theme identifier.
   * @returns {string} A valid theme ID.
   * @example
   * normalizeTheme("  NORD "); // => "nord"
   * normalizeTheme("unknown"); // => "dark"
   */
  function normalizeTheme(themeId) {
    if (typeof themeId !== "string") return DEFAULT_THEME;
    const cleaned = themeId.trim().toLowerCase();
    return isValidTheme(cleaned) ? cleaned : DEFAULT_THEME;
  }

  /**
   * Return the frozen metadata object for a theme ID (falling back to `DEFAULT_THEME`).
   *
   * @param {unknown} themeId - Theme identifier.
   * @returns {Readonly<{id: string, label: string, description: string, colorScheme: "dark"|"light", swatch: ReadonlyArray<string>}>}
   *   Theme metadata entry.
   */
  function getThemeMeta(themeId) {
    return THEME_MAP[normalizeTheme(themeId)];
  }

  /**
   * Load and normalize the saved theme ID from storage.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage`).
   * @returns {string} Saved valid theme ID, or `DEFAULT_THEME`.
   */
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

  /**
   * Normalize and persist a theme ID to storage, ignoring storage errors.
   *
   * @param {unknown} themeId - Theme identifier to save.
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage`).
   * @returns {string} The normalized theme ID that was saved.
   */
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

  /**
   * Apply a theme's attributes and `colorScheme` to `doc.documentElement`.
   *
   * @param {unknown} themeId - Theme identifier to apply.
   * @param {Document|null} [doc] - Document object (defaults to global `document`).
   * @returns {string} The normalized theme ID that was applied.
   */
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

  /**
   * Load the persisted theme from storage and immediately apply it to the document.
   *
   * @param {object} [options={}] - Optional overrides.
   * @param {Storage|null} [options.storage] - Custom storage implementation.
   * @param {Document|null} [options.doc] - Custom document object.
   * @returns {string} The initialized theme ID.
   */
  function initTheme(options = {}) {
    const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    const doc = options.doc !== undefined ? options.doc : getDefaultDocument();
    const themeId = loadTheme(storage);
    return applyTheme(themeId, doc);
  }

  /**
   * Save and apply a new theme, optionally invoking `options.onChange` with its metadata.
   *
   * @param {unknown} themeId - Theme identifier to activate.
   * @param {object} [options={}] - Optional overrides and callback.
   * @param {Storage|null} [options.storage] - Custom storage implementation.
   * @param {Document|null} [options.doc] - Custom document object.
   * @param {(meta: object) => void} [options.onChange] - Invoked with the new theme's metadata.
   * @returns {string} The normalized active theme ID.
   */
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

  /**
   * Read the currently applied theme ID from `doc.documentElement`'s `data-theme` attribute.
   *
   * @param {Document|null} [doc] - Document object (defaults to global `document`).
   * @returns {string} The active valid theme ID, or `DEFAULT_THEME`.
   */
  function getCurrentTheme(doc = getDefaultDocument()) {
    const rootEl = doc && doc.documentElement;
    if (rootEl && typeof rootEl.getAttribute === "function") {
      return normalizeTheme(rootEl.getAttribute("data-theme"));
    }
    return DEFAULT_THEME;
  }

  /**
   * Return the next theme ID in `THEMES` order (wrapping around to the first).
   *
   * @param {unknown} currentThemeId - Current theme identifier.
   * @returns {string} Next theme ID in the cycle.
   * @example
   * getNextTheme("dark"); // => "light"
   */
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
