import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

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
  it("defines 4 cohesive themes with unique ids and complete metadata", () => {
    assert.equal(THEMES.length, 4);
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

    assert.ok(ids.has("dark"));
    assert.ok(ids.has("light"));
    assert.ok(ids.has("nord"));
    assert.ok(ids.has("solarized"));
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
    assert.equal(doc.documentElement.style.colorScheme, "dark");
    assert.equal(getCurrentTheme(doc), "solarized");

    let changedTo = null;
    const updated = setTheme("light", {
      storage,
      doc,
      onChange: (meta) => {
        changedTo = meta.id;
      },
    });
    assert.equal(updated, "light");
    assert.equal(changedTo, "light");
    assert.equal(storage.getItem(STORAGE_KEY), "light");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "light");
    assert.equal(doc.documentElement.style.colorScheme, "light");
    assert.equal(getCurrentTheme(doc), "light");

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
});
