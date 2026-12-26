import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import tabHistory from "./tab-history.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe("PostmanTabHistory", () => {
  it("records closed request tabs newest-first and deduplicates by id", () => {
    let list = [];
    list = tabHistory.recordClosedTab(list, {
      id: "req-1",
      kind: "request",
      name: "Get Users",
      method: "get",
      url: "https://api.example.com/users",
    });
    list = tabHistory.recordClosedTab(list, {
      id: "req-2",
      kind: "request",
      name: "Create User",
      method: "POST",
      url: "https://api.example.com/users",
    });
    list = tabHistory.recordClosedTab(list, {
      id: "req-1",
      kind: "request",
      name: "Get Users (Updated)",
      method: "GET",
      url: "https://api.example.com/users?page=2",
    });

    assert.equal(list.length, 2);
    assert.equal(list[0].id, "req-1");
    assert.equal(list[0].name, "Get Users (Updated)");
    assert.equal(list[0].method, "GET");
    assert.equal(list[1].id, "req-2");
  });

  it("caps recently closed tabs to maxItems", () => {
    let list = [];
    for (let i = 1; i <= 5; i++) {
      list = tabHistory.recordClosedTab(
        list,
        { id: `req-${i}`, kind: "request", name: `Req ${i}`, method: "GET" },
        3
      );
    }
    assert.equal(list.length, 3);
    assert.deepEqual(
      list.map((t) => t.id),
      ["req-5", "req-4", "req-3"]
    );
  });

  it("removes a tab by id when reopened", () => {
    const list = [
      { id: "req-1", name: "A" },
      { id: "req-2", name: "B" },
    ];
    const next = tabHistory.removeClosedTab(list, "req-1");
    assert.deepEqual(
      next.map((t) => t.id),
      ["req-2"]
    );
  });

  it("filters tabs by name, method, url, or path", () => {
    const tabs = [
      { id: "1", name: "Local Stage - Get Breadcrumb", method: "POST", url: "http://localhost:3000/fc" },
      { id: "2", name: "Untitled Request", method: "GET", url: "" },
      { id: "3", name: "Reset Bodega App Config", method: "PATCH", url: "https://prod.example.com/config" },
    ];

    assert.equal(tabHistory.filterTabs(tabs, "").length, 3);
    assert.deepEqual(
      tabHistory.filterTabs(tabs, "breadcrumb").map((t) => t.id),
      ["1"]
    );
    assert.deepEqual(
      tabHistory.filterTabs(tabs, "patch").map((t) => t.id),
      ["3"]
    );
    assert.deepEqual(
      tabHistory.filterTabs(tabs, "localhost:3000").map((t) => t.id),
      ["1"]
    );
  });

  it("persists and loads recently closed tabs via storage", () => {
    const storage = createMemoryStorage();
    const list = tabHistory.recordClosedTab([], {
      id: "col-1",
      kind: "collection",
      name: "YC / YFC",
      collectionId: "col-1",
    });
    tabHistory.saveRecentlyClosed(list, storage);
    const loaded = tabHistory.loadRecentlyClosed(storage);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, "col-1");
    assert.equal(loaded[0].kind, "collection");
    assert.equal(loaded[0].name, "YC / YFC");
  });

  it("serializes runner, collection defaults, full request tabs, and handles circular refs", () => {
    assert.equal(tabHistory.serializeClosedTab(null), null);
    assert.equal(tabHistory.serializeClosedTab({ name: "no-id" }), null);

    const runner = tabHistory.serializeClosedTab({ id: "run-1", kind: "runner" });
    assert.equal(runner.kind, "runner");
    assert.equal(runner.name, "Runner");
    assert.equal(runner.collectionId, null);

    const col = tabHistory.serializeClosedTab({ id: "col-2", kind: "collection" });
    assert.equal(col.name, "Collection");

    const circular = {};
    circular.self = circular;

    const fullReq = tabHistory.serializeClosedTab({
      id: "req-full",
      item: { id: "req-full", name: "Full" },
      params: [{ key: "k", value: "v" }],
      body: circular, // triggers cloneSafe catch -> null
      auth: { type: "bearer", config: { token: "t" } },
      description: "desc",
      scripts: { beforeRequest: "a", afterResponse: "b" },
      savedSnapshot: "{}",
    });
    assert.equal(fullReq.kind, "request");
    assert.equal(fullReq.name, "Untitled Request");
    assert.equal(fullReq.method, "GET");
    assert.deepEqual(fullReq.item, { id: "req-full", name: "Full" });
    assert.deepEqual(fullReq.params, [{ key: "k", value: "v" }]);
    assert.equal(fullReq.body, null);
    assert.deepEqual(fullReq.auth, { type: "bearer", config: { token: "t" } });
    assert.deepEqual(fullReq.scripts, { beforeRequest: "a", afterResponse: "b" });
    assert.equal(fullReq.savedSnapshot, "{}");
  });

  it("handles non-array inputs for recordClosedTab, removeClosedTab, filterTabs, and storage errors", () => {
    assert.deepEqual(tabHistory.recordClosedTab([{ id: "a" }], null), [{ id: "a" }]);
    assert.deepEqual(tabHistory.recordClosedTab(null, null), []);
    assert.equal(tabHistory.recordClosedTab(null, { id: "x" }).length, 1);

    assert.deepEqual(tabHistory.removeClosedTab(null, "a"), []);
    assert.deepEqual(tabHistory.filterTabs(null, "a"), []);
    assert.deepEqual(
      tabHistory.filterTabs([null, { id: "p1", path: "Folder / Sub" }], "folder").map((t) => t.id),
      ["p1"]
    );

    // Missing/empty/malformed/throwing storage
    assert.deepEqual(tabHistory.loadRecentlyClosed(), []);
    assert.deepEqual(tabHistory.loadRecentlyClosed(createMemoryStorage()), []);
    const badStorage = createMemoryStorage();
    badStorage.setItem(tabHistory.STORAGE_KEY, '{"not":"array"}');
    assert.deepEqual(tabHistory.loadRecentlyClosed(badStorage), []);
    badStorage.setItem(tabHistory.STORAGE_KEY, "{bad-json");
    assert.deepEqual(tabHistory.loadRecentlyClosed(badStorage), []);

    tabHistory.saveRecentlyClosed("not-an-array", badStorage);
    assert.equal(badStorage.getItem(tabHistory.STORAGE_KEY), "[]");
    tabHistory.saveRecentlyClosed([]);

    const throwingStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
    };
    assert.deepEqual(tabHistory.loadRecentlyClosed(throwingStorage), []);
    assert.equal(tabHistory.saveRecentlyClosed([{ id: "1" }], throwingStorage), undefined);
  });

  it("exposes window.PostmanTabHistory when loaded in a browser-like global without module", () => {
    const filePath = path.join(__dirname, "tab-history.js");
    const code = fs.readFileSync(filePath, "utf8");
    const sandbox = {};
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
    assert.equal(typeof sandbox.PostmanTabHistory.recordClosedTab, "function");
  });
});
