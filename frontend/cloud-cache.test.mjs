import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import test from "node:test";
import CloudCache from "./cloud-cache.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

test("loadCache, saveCache, clearCache, setEntry, and pruneOldestEntries handle error and edge cases", () => {
  // Missing/null/empty storage
  assert.deepEqual(CloudCache.loadCache(), CloudCache.createEmptyCache());
  assert.deepEqual(CloudCache.loadCache(null), CloudCache.createEmptyCache());
  const emptyStorage = createMemoryStorage();
  assert.deepEqual(CloudCache.loadCache(emptyStorage), CloudCache.createEmptyCache());

  // Corrupt JSON and invalid field shapes
  emptyStorage.setItem(CloudCache.STORAGE_KEY, "{bad-json");
  assert.deepEqual(CloudCache.loadCache(emptyStorage), CloudCache.createEmptyCache());
  emptyStorage.setItem(
    CloudCache.STORAGE_KEY,
    JSON.stringify({
      workspaces: { data: "not-array" },
      collectionsByWorkspace: "bad",
      collectionDetails: null,
      envsByWorkspace: 42,
      envDetails: false,
    })
  );
  assert.deepEqual(CloudCache.loadCache(emptyStorage), CloudCache.createEmptyCache());

  // saveCache missing args
  assert.equal(CloudCache.saveCache(null, emptyStorage), false);
  assert.equal(CloudCache.saveCache(CloudCache.createEmptyCache(), null), false);

  // saveCache quota-exceeded fallback: succeeds on retry after trimming to 10
  const cache = CloudCache.createEmptyCache();
  for (let i = 0; i < 15; i += 1) {
    CloudCache.setEntry(cache.collectionDetails, `c${i}`, { id: i }, 0, i * 10);
  }
  let attempts = 0;
  const flakyStorage = {
    setItem(k, v) {
      attempts += 1;
      if (attempts === 1) throw new Error("QuotaExceededError");
      emptyStorage.setItem(k, v);
    },
  };
  assert.equal(CloudCache.saveCache(cache, flakyStorage), true);
  assert.equal(attempts, 2);
  assert.equal(Object.keys(cache.collectionDetails).length, 10);

  // saveCache fails when retry also throws
  const alwaysFailingStorage = {
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("Blocked");
    },
  };
  assert.equal(CloudCache.saveCache(cache, alwaysFailingStorage), false);

  // clearCache with throwing storage and null storage
  assert.deepEqual(CloudCache.clearCache(alwaysFailingStorage), CloudCache.createEmptyCache());
  assert.deepEqual(CloudCache.clearCache(null), CloudCache.createEmptyCache());

  // setEntry / pruneOldestEntries edge cases
  assert.equal(CloudCache.setEntry(null, "k", {}), null);
  assert.equal(CloudCache.setEntry({}, "", {}), null);
  assert.equal(CloudCache.pruneOldestEntries(null, 5), undefined);
  const noTs = { a: {}, b: { updatedAt: 5 }, c: {} };
  CloudCache.pruneOldestEntries(noTs, 1);
  assert.equal(Object.keys(noTs).length, 1);
});

test("in-flight deduper reports size and isInFlight while active", async () => {
  const deduper = CloudCache.createInFlightDeduper();
  let release;
  const gate = new Promise((r) => {
    release = r;
  });

  const p = deduper.run("k1", async () => {
    await gate;
    return "done";
  });
  assert.equal(deduper.isInFlight("k1"), true);
  assert.equal(deduper.size(), 1);
  release();
  assert.equal(await p, "done");
  assert.equal(deduper.size(), 0);
});

test("prefetch queue supports highPriority, clear, empty keys, and task rejection", async () => {
  const queue = CloudCache.createPrefetchQueue({ concurrency: 1 });
  assert.equal(queue.enqueue("", async () => {}), false);

  const order = [];
  let releaseFirst;
  const firstGate = new Promise((r) => {
    releaseFirst = r;
  });

  queue.enqueue("first", async () => {
    await firstGate;
    order.push("first");
  });
  queue.enqueue("low", async () => {
    order.push("low");
  });
  queue.enqueue(
    "high",
    async () => {
      order.push("high");
      throw new Error("ignored rejection");
    },
    { highPriority: true }
  );
  queue.enqueue("cleared", async () => {
    order.push("cleared");
  });

  // Verify highPriority runs before low, then test clear()
  releaseFirst();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(order, ["first", "high", "low", "cleared"]);

  // Test clear() drops queued items before they run
  const q2 = CloudCache.createPrefetchQueue();
  let releaseBlock;
  const blockGate = new Promise((r) => {
    releaseBlock = r;
  });
  q2.enqueue("a", async () => blockGate);
  q2.enqueue("b", async () => blockGate);
  q2.enqueue("c", async () => {
    order.push("should-not-run");
  });
  assert.equal(q2.pendingCount(), 3);
  q2.clear();
  releaseBlock();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(order.includes("should-not-run"), false);
});

test("exposes window.CloudCache when loaded in a browser-like global without module", () => {
  const filePath = path.join(__dirname, "cloud-cache.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
  assert.equal(typeof sandbox.CloudCache.loadCache, "function");
});
