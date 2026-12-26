import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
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
} = require("./theme.js");

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    _dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function createMockDoc(initialAttr = null) {
  const attrs = new Map();
  if (initialAttr !== null) attrs.set("data-theme", initialAttr);
  return {
    documentElement: {
      style: {},
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
    },
  };
}

describe("PostmanTheme", () => {
  it("defines 17 cohesive themes with unique ids and complete metadata", () => {
    assert.equal(THEMES.length, 17);
    assert.equal(DEFAULT_THEME, "dark");

    const ids = new Set();
    for (const theme of THEMES) {
      assert.equal(typeof theme.id, "string");
      assert.equal(typeof theme.label, "string");
      assert.equal(typeof theme.description, "string");
      assert.ok(theme.colorScheme === "dark" || theme.colorScheme === "light");
      assert.ok(Array.isArray(theme.swatch) && theme.swatch.length === 3);
      assert.ok(!ids.has(theme.id), `duplicate theme id: ${theme.id}`);
      ids.add(theme.id);
    }

    const expectedIds = [
      "dark",
      "light",
      "nord",
      "solarized",
      "ayu",
      "ember",
      "github-dark",
      "github-light",
      "gruvbox",
      "night-owl",
      "rose-pine-dawn",
      "tokyo-night",
      "one-dark",
      "dracula",
      "catppuccin-mocha",
      "monokai",
      "kanagawa",
    ];
    for (const id of expectedIds) {
      assert.ok(ids.has(id), `missing theme id: ${id}`);
    }
  });

  it("matches every theme in styles.css and index.html bootstrap", () => {
    const css = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
    const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");

    for (const theme of THEMES) {
      assert.ok(
        css.includes(`:root[data-theme="${theme.id}"]`),
        `missing CSS palette for theme: ${theme.id}`
      );
      assert.ok(
        html.includes(theme.id),
        `missing index.html bootstrap entry for theme: ${theme.id}`
      );
    }
  });

  it("validates and normalizes theme ids with safe fallback", () => {
    assert.equal(isValidTheme("dark"), true);
    assert.equal(isValidTheme("light"), true);
    assert.equal(isValidTheme("nord"), true);
    assert.equal(isValidTheme("solarized"), true);
    assert.equal(isValidTheme("unknown"), false);
    assert.equal(isValidTheme(""), false);
    assert.equal(isValidTheme(null), false);

    assert.equal(normalizeTheme("  NORD "), "nord");
    assert.equal(normalizeTheme("Light"), "light");
    assert.equal(normalizeTheme("invalid"), DEFAULT_THEME);
    assert.equal(normalizeTheme(undefined), DEFAULT_THEME);
    assert.equal(getThemeMeta("invalid").id, DEFAULT_THEME);
    assert.equal(getThemeMeta("light").colorScheme, "light");
  });

  it("loads and persists themes via storage and tolerates storage errors", () => {
    const storage = createMockStorage();
    assert.equal(loadTheme(storage), "dark");

    assert.equal(saveTheme("nord", storage), "nord");
    assert.equal(storage.getItem(STORAGE_KEY), "nord");
    assert.equal(loadTheme(storage), "nord");

    assert.equal(saveTheme("bogus", storage), "dark");
    assert.equal(storage.getItem(STORAGE_KEY), "dark");

    const throwingStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("quota exceeded");
      },
    };
    assert.equal(loadTheme(throwingStorage), "dark");
    assert.equal(saveTheme("solarized", throwingStorage), "solarized");
  });

  it("applies, initializes, and updates data-theme and colorScheme", () => {
    const storage = createMockStorage({ [STORAGE_KEY]: "solarized" });
    const doc = createMockDoc();

    const initial = initTheme({ storage, doc });
    assert.equal(initial, "solarized");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "solarized");
    assert.equal(doc.documentElement.getAttribute("data-color-scheme"), "dark");
    assert.equal(doc.documentElement.style.colorScheme, "dark");
    assert.equal(getCurrentTheme(doc), "solarized");

    let changedTo = null;
    const updated = setTheme("rose-pine-dawn", {
      storage,
      doc,
      onChange: (meta) => {
        changedTo = meta.id;
      },
    });
    assert.equal(updated, "rose-pine-dawn");
    assert.equal(changedTo, "rose-pine-dawn");
    assert.equal(storage.getItem(STORAGE_KEY), "rose-pine-dawn");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "rose-pine-dawn");
    assert.equal(doc.documentElement.getAttribute("data-color-scheme"), "light");
    assert.equal(doc.documentElement.style.colorScheme, "light");
    assert.equal(getCurrentTheme(doc), "rose-pine-dawn");

    assert.equal(applyTheme("unknown", doc), "dark");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "dark");
  });

  it("cycles cleanly through themes with getNextTheme", () => {
    let current = "dark";
    const visited = [current];
    for (let i = 0; i < THEMES.length; i++) {
      current = getNextTheme(current);
      visited.push(current);
    }
    assert.equal(visited[visited.length - 1], "dark");
    assert.equal(new Set(visited.slice(0, -1)).size, THEMES.length);
  });

  it("handles missing/null storage, missing/null document, and default globals safely", () => {
    // Calling without arguments exercises getDefaultStorage() and getDefaultDocument()
    assert.equal(loadTheme(), DEFAULT_THEME);
    assert.equal(loadTheme(null), DEFAULT_THEME);
    assert.equal(saveTheme("nord"), "nord");
    assert.equal(saveTheme("nord", null), "nord");
    assert.equal(applyTheme("nord"), "nord");
    assert.equal(applyTheme("nord", null), "nord");
    assert.equal(applyTheme("nord", { documentElement: {} }), "nord");
    assert.equal(initTheme(), DEFAULT_THEME);
    assert.equal(setTheme("dracula"), "dracula");
    assert.equal(getCurrentTheme(), DEFAULT_THEME);
    assert.equal(getCurrentTheme(null), DEFAULT_THEME);
    assert.equal(getCurrentTheme({ documentElement: {} }), DEFAULT_THEME);
  });

  it("catches getter errors on global localStorage/document and exposes browser global", () => {
    const origStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
    try {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw new Error("storage disabled");
        },
      });
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        get() {
          throw new Error("document unavailable");
        },
      });
      assert.equal(loadTheme(), DEFAULT_THEME);
      assert.equal(applyTheme("nord"), "nord");
      assert.equal(getCurrentTheme(), DEFAULT_THEME);
    } finally {
      if (origStorageDesc) {
        Object.defineProperty(globalThis, "localStorage", origStorageDesc);
      } else {
        delete globalThis.localStorage;
      }
      if (origDocDesc) {
        Object.defineProperty(globalThis, "document", origDocDesc);
      } else {
        delete globalThis.document;
      }
    }

    const filePath = path.join(__dirname, "theme.js");
    const code = fs.readFileSync(filePath, "utf8");
    const sandbox = {};
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
    assert.equal(sandbox.PostmanTheme.loadTheme(), "dark");
    assert.equal(sandbox.PostmanTheme.applyTheme("nord"), "nord");
  });
});
