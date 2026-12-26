import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import tabDirty from "./tab-dirty.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

test("computeTabSnapshot normalizes params, urlencoded, formdata, graphql, and missing body/auth", () => {
  assert.equal(tabDirty.computeTabSnapshot(null), "");
  assert.equal(tabDirty.computeTabSnapshot({ kind: "collection" }), "");

  const tab = {
    id: "req-3",
    kind: "request",
    method: "post",
    url: "https://api.example.com/upload",
    item: { id: "req-3" },
    params: [
      null,
      { key: "", value: "", description: "" },
      { key: "q", value: "test", description: "search", enabled: true },
      { key: "debug", value: "1", enabled: false },
    ],
    body: {
      mode: "formdata",
      urlencoded: [null, { key: "", value: "" }, { key: "a", value: "1", enabled: false }],
      formdata: [
        null,
        { key: "", value: "" },
        { key: "file", value: "a.txt", type: "file", enabled: true },
        { key: "note", value: "hi", enabled: false },
      ],
      graphql: { query: "{ me { id } }", variables: "{}" },
    },
    auth: {
      type: "apikey",
      config: { b: null, a: "secret" },
    },
  };

  const snap1 = tabDirty.computeTabSnapshot(tab);
  // Same auth config in different key order produces identical snapshot
  const tabReordered = {
    ...tab,
    auth: { type: "apikey", config: { a: "secret", b: undefined } },
  };
  assert.equal(tabDirty.computeTabSnapshot(tabReordered), snap1);

  // Missing body and auth fall back to normalized defaults
  const minimalSnap = tabDirty.computeTabSnapshot({
    kind: "request",
    body: null,
    auth: null,
  });
  assert.ok(minimalSnap.includes('"mode":"none"'));
  assert.ok(minimalSnap.includes('"type":"noauth"'));

  // Auth with non-object config
  const nonObjAuthSnap = tabDirty.computeTabSnapshot({
    kind: "request",
    auth: { type: "basic", config: "invalid" },
  });
  assert.ok(nonObjAuthSnap.includes('"config":{}'));

  // Saved request tab without string savedSnapshot is not dirty
  assert.equal(tabDirty.isTabDirty({ kind: "request", item: { id: "1" }, savedSnapshot: null }), false);
});

test("loadAlwaysDiscardPref and saveAlwaysDiscardPref tolerate missing and throwing storage", () => {
  // No storage argument (and no global localStorage in Node)
  assert.equal(tabDirty.loadAlwaysDiscardPref(), false);
  assert.equal(tabDirty.saveAlwaysDiscardPref(true), undefined);

  const throwingStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
    removeItem() {
      throw new Error("denied");
    },
  };
  assert.equal(tabDirty.loadAlwaysDiscardPref(throwingStorage), false);
  assert.equal(tabDirty.saveAlwaysDiscardPref(true, throwingStorage), undefined);
  assert.equal(tabDirty.saveAlwaysDiscardPref(false, throwingStorage), undefined);
});

test("exposes window.PostmanTabDirty when loaded in a browser-like global without module", () => {
  const filePath = path.join(__dirname, "tab-dirty.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
  assert.equal(typeof sandbox.PostmanTabDirty.isTabDirty, "function");
});
