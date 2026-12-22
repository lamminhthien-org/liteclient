import test from "node:test";
import assert from "node:assert/strict";
import tabDirty from "./tab-dirty.js";

test("isTabDirty returns true for unsaved scratch request tabs", () => {
  const scratchTab = {
    id: "scratch-1",
    kind: "request",
    name: "Untitled Request",
    method: "GET",
    url: "",
    item: null,
  };
  assert.equal(tabDirty.isTabDirty(scratchTab), true);
});

test("isTabDirty returns false for non-request tabs (collection, runner)", () => {
  assert.equal(tabDirty.isTabDirty({ id: "col-1", kind: "collection", name: "Col" }), false);
  assert.equal(tabDirty.isTabDirty({ id: "run-1", kind: "runner", name: "Runner" }), false);
  assert.equal(tabDirty.isTabDirty(null), false);
});

test("isTabDirty tracks edits against savedSnapshot and clears when reverted", () => {
  const tab = {
    id: "req-1",
    kind: "request",
    name: "Get Users",
    method: "GET",
    url: "https://api.example.com/users",
    item: { id: "req-1", name: "Get Users" },
    body: { mode: "none", raw: "", rawLanguage: "json", urlencoded: [], formdata: [], graphql: { query: "", variables: "" } },
    auth: { type: "noauth", config: {} },
    description: "",
    scripts: { beforeRequest: "", afterResponse: "" },
  };
  tab.savedSnapshot = tabDirty.computeTabSnapshot(tab);
  assert.equal(tabDirty.isTabDirty(tab), false);

  // Edit URL -> dirty
  tab.url = "https://api.example.com/users?page=2";
  assert.equal(tabDirty.isTabDirty(tab), true);

  // Revert URL -> clean again
  tab.url = "https://api.example.com/users";
  assert.equal(tabDirty.isTabDirty(tab), false);

  // Edit method -> dirty
  tab.method = "POST";
  assert.equal(tabDirty.isTabDirty(tab), true);

  // Save -> update snapshot -> clean
  tab.savedSnapshot = tabDirty.computeTabSnapshot(tab);
  assert.equal(tabDirty.isTabDirty(tab), false);
});

test("isTabDirty detects changes in body, auth, scripts, and description", () => {
  const tab = {
    id: "req-2",
    kind: "request",
    method: "POST",
    url: "https://api.example.com/items",
    item: { id: "req-2" },
    body: { mode: "raw", raw: '{"a":1}', rawLanguage: "json" },
    auth: { type: "bearer", config: { token: "abc" } },
    description: "Initial docs",
    scripts: { beforeRequest: "", afterResponse: "" },
  };
  tab.savedSnapshot = tabDirty.computeTabSnapshot(tab);
  assert.equal(tabDirty.isTabDirty(tab), false);

  tab.body.raw = '{"a":2}';
  assert.equal(tabDirty.isTabDirty(tab), true);
  tab.body.raw = '{"a":1}';
  assert.equal(tabDirty.isTabDirty(tab), false);

  tab.auth.config.token = "xyz";
  assert.equal(tabDirty.isTabDirty(tab), true);
  tab.auth.config.token = "abc";
  assert.equal(tabDirty.isTabDirty(tab), false);

  tab.scripts.afterResponse = "pm.test('ok', () => {});";
  assert.equal(tabDirty.isTabDirty(tab), true);
  tab.scripts.afterResponse = "";
  assert.equal(tabDirty.isTabDirty(tab), false);

  tab.description = "Updated docs";
  assert.equal(tabDirty.isTabDirty(tab), true);
});

test("loadAlwaysDiscardPref and saveAlwaysDiscardPref persist via storage", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };

  assert.equal(tabDirty.loadAlwaysDiscardPref(mockStorage), false);
  tabDirty.saveAlwaysDiscardPref(true, mockStorage);
  assert.equal(tabDirty.loadAlwaysDiscardPref(mockStorage), true);
  tabDirty.saveAlwaysDiscardPref(false, mockStorage);
  assert.equal(tabDirty.loadAlwaysDiscardPref(mockStorage), false);
});
