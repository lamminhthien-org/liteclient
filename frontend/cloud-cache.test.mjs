import assert from "node:assert/strict";
import test from "node:test";
import CloudCache from "./cloud-cache.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("saves and reloads cloud cache with bounded LRU eviction", () => {
  const storage = createMemoryStorage();
  const cache = CloudCache.createEmptyCache();

  cache.workspaces = { data: [{ id: "ws-1", name: "Demo" }], updatedAt: 1000 };
  CloudCache.setEntry(cache.collectionsByWorkspace, "ws-1", [{ id: "c1", name: "Col 1" }], 20, 1000);
  CloudCache.setEntry(cache.collectionDetails, "c1", { id: "c1", items: [] }, 2, 100);
  CloudCache.setEntry(cache.collectionDetails, "c2", { id: "c2", items: [] }, 2, 200);
  CloudCache.setEntry(cache.collectionDetails, "c3", { id: "c3", items: [] }, 2, 300);

  assert.equal(Object.keys(cache.collectionDetails).length, 2);
  assert.equal(cache.collectionDetails.c1, undefined);
  assert.ok(cache.collectionDetails.c2);
  assert.ok(cache.collectionDetails.c3);

  assert.equal(CloudCache.saveCache(cache, storage), true);
  const loaded = CloudCache.loadCache(storage);
  assert.deepEqual(loaded.workspaces.data, [{ id: "ws-1", name: "Demo" }]);
  assert.deepEqual(loaded.collectionsByWorkspace["ws-1"].data, [{ id: "c1", name: "Col 1" }]);
  assert.ok(loaded.collectionDetails.c3);

  const cleared = CloudCache.clearCache(storage);
  assert.equal(cleared.workspaces, null);
  assert.equal(storage.getItem(CloudCache.STORAGE_KEY), null);
});

test("isFresh checks TTL accurately", () => {
  const entry = { data: [], updatedAt: 10_000 };
  assert.equal(CloudCache.isFresh(entry, 5_000, 14_999), true);
  assert.equal(CloudCache.isFresh(entry, 5_000, 15_000), false);
  assert.equal(CloudCache.isFresh(null, 5_000, 15_000), false);
});

test("in-flight deduper collapses concurrent calls for the same key", async () => {
  const deduper = CloudCache.createInFlightDeduper();
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return `result-${calls}`;
  };

  const [a, b] = await Promise.all([
    deduper.run("col:1", fetchFn),
    deduper.run("col:1", fetchFn),
  ]);
  assert.equal(calls, 1);
  assert.equal(a, "result-1");
  assert.equal(b, "result-1");
  assert.equal(deduper.isInFlight("col:1"), false);
});

test("prefetch queue enforces bounded concurrency and deduplicates keys", async () => {
  const queue = CloudCache.createPrefetchQueue({ concurrency: 2 });
  let active = 0;
  let maxActive = 0;
  const completed = [];

  const makeTask = (id) => async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 10));
    completed.push(id);
    active -= 1;
  };

  assert.equal(queue.enqueue("c1", makeTask("c1")), true);
  assert.equal(queue.enqueue("c1", makeTask("c1-dup")), false);
  assert.equal(queue.enqueue("c2", makeTask("c2")), true);
  assert.equal(queue.enqueue("c3", makeTask("c3")), true);
  assert.equal(queue.enqueue("c4", makeTask("c4")), true);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(maxActive, 2);
  assert.equal(completed.length, 4);
  assert.equal(queue.pendingCount(), 0);
});
