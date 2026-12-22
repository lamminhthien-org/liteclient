import { describe, it } from "node:test";
import assert from "node:assert/strict";
import tabHistory from "./tab-history.js";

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
});
