/**
 * @fileoverview Client-side cloud metadata cache with LRU eviction, singleflight deduplication,
 * and bounded-concurrency background prefetching.
 *
 * Persists Postman workspaces, collections, and environments in `localStorage`
 * with quota-exceeded fallback pruning.
 *
 * @example
 * const CloudCache = require("./cloud-cache.js");
 * const cache = CloudCache.loadCache(localStorage);
 * CloudCache.setEntry(cache.collectionDetails, "col-1", { id: "col-1", items: [] });
 * CloudCache.saveCache(cache, localStorage);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CloudCache = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  /** @type {string} Storage key used in `localStorage`. */
  const STORAGE_KEY = "postman-lightweight.cloud-cache.v1";
  const DEFAULT_MAX_COLLECTION_DETAILS = 40;
  const DEFAULT_MAX_ENV_DETAILS = 30;
  /** @type {number} Default cache entry freshness TTL in milliseconds (60s). */
  const DEFAULT_FRESH_TTL_MS = 60_000;

  /**
   * Create a fresh empty cloud cache structure.
   *
   * @returns {{workspaces: object|null, collectionsByWorkspace: Record<string, object>, collectionDetails: Record<string, object>, envsByWorkspace: Record<string, object>, envDetails: Record<string, object>}}
   *   Empty cache object.
   */
  function createEmptyCache() {
    return {
      workspaces: null,
      collectionsByWorkspace: {},
      collectionDetails: {},
      envsByWorkspace: {},
      envDetails: {},
    };
  }

  /**
   * Load the cloud cache from storage, returning an empty cache if absent or invalid.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {{workspaces: object|null, collectionsByWorkspace: Record<string, object>, collectionDetails: Record<string, object>, envsByWorkspace: Record<string, object>, envDetails: Record<string, object>}}
   *   Normalized cache object.
   */
  function loadCache(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return createEmptyCache();
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyCache();
      const parsed = JSON.parse(raw);
      return {
        workspaces:
          parsed.workspaces && Array.isArray(parsed.workspaces.data)
            ? parsed.workspaces
            : null,
        collectionsByWorkspace:
          parsed.collectionsByWorkspace && typeof parsed.collectionsByWorkspace === "object"
            ? parsed.collectionsByWorkspace
            : {},
        collectionDetails:
          parsed.collectionDetails && typeof parsed.collectionDetails === "object"
            ? parsed.collectionDetails
            : {},
        envsByWorkspace:
          parsed.envsByWorkspace && typeof parsed.envsByWorkspace === "object"
            ? parsed.envsByWorkspace
            : {},
        envDetails:
          parsed.envDetails && typeof parsed.envDetails === "object"
            ? parsed.envDetails
            : {},
      };
    } catch (_) {
      return createEmptyCache();
    }
  }

  /**
   * Evict the oldest entries (by `updatedAt`) from a cache record until its size is `<= maxEntries`.
   *
   * @param {Record<string, {updatedAt?: number}>} record - Cache map mutated in place.
   * @param {number} maxEntries - Maximum number of entries to retain.
   * @returns {void}
   */
  function pruneOldestEntries(record, maxEntries) {
    if (!record || typeof record !== "object") return;
    const keys = Object.keys(record);
    if (keys.length <= maxEntries) return;
    keys.sort((a, b) => (record[a]?.updatedAt || 0) - (record[b]?.updatedAt || 0));
    const toRemove = keys.length - maxEntries;
    for (let i = 0; i < toRemove; i += 1) {
      delete record[keys[i]];
    }
  }

  /**
   * Prune and persist the cloud cache to storage, retrying once with aggressive
   * pruning if `storage.setItem` throws (e.g. quota exceeded).
   *
   * @param {object} cache - Cloud cache object to persist.
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {boolean} `true` if saved successfully, `false` otherwise.
   */
  function saveCache(cache, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage || !cache) return false;
    pruneOldestEntries(cache.collectionDetails, DEFAULT_MAX_COLLECTION_DETAILS);
    pruneOldestEntries(cache.envDetails, DEFAULT_MAX_ENV_DETAILS);
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(cache));
      return true;
    } catch (_) {
      // Quota exceeded fallback: trim collectionDetails aggressively and retry once.
      pruneOldestEntries(cache.collectionDetails, 10);
      pruneOldestEntries(cache.envDetails, 10);
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(cache));
        return true;
      } catch (_err) {
        return false;
      }
    }
  }

  /**
   * Remove the persisted cloud cache from storage and return a fresh empty cache.
   *
   * @param {Storage|null} [storage] - Storage implementation (defaults to `localStorage` if available).
   * @returns {{workspaces: null, collectionsByWorkspace: object, collectionDetails: object, envsByWorkspace: object, envDetails: object}}
   *   Fresh empty cache object.
   */
  function clearCache(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (storage) {
      try {
        storage.removeItem(STORAGE_KEY);
      } catch (_) {}
    }
    return createEmptyCache();
  }

  /**
   * Check whether a cached entry is still within its freshness TTL.
   *
   * @param {{updatedAt?: number}|null} entry - Cache entry to test.
   * @param {number} [ttlMs=DEFAULT_FRESH_TTL_MS] - Freshness window in milliseconds.
   * @param {number} [now=Date.now()] - Current epoch timestamp in milliseconds.
   * @returns {boolean} `true` if `now - entry.updatedAt < ttlMs`.
   */
  function isFresh(entry, ttlMs = DEFAULT_FRESH_TTL_MS, now = Date.now()) {
    if (!entry || typeof entry.updatedAt !== "number") return false;
    return now - entry.updatedAt < ttlMs;
  }

  /**
   * Store a timestamped entry in `record[key]` and prune oldest entries if over `maxEntries`.
   *
   * @param {Record<string, object>} record - Target cache map (mutated in place).
   * @param {string} key - Entry key.
   * @param {*} data - Payload to cache.
   * @param {number} [maxEntries=40] - Maximum entries to retain (`<= 0` disables pruning).
   * @param {number} [now=Date.now()] - Timestamp to record in `updatedAt`.
   * @returns {{data: *, updatedAt: number}|null} The created entry, or `null` if `record` or `key` is missing.
   */
  function setEntry(record, key, data, maxEntries = DEFAULT_MAX_COLLECTION_DETAILS, now = Date.now()) {
    if (!record || !key) return null;
    const entry = { data, updatedAt: now };
    record[key] = entry;
    if (maxEntries > 0) {
      pruneOldestEntries(record, maxEntries);
    }
    return entry;
  }

  /**
   * Create a singleflight deduper that collapses concurrent async calls by key.
   * If a fetch for `key` is already in progress, `run` returns the same Promise.
   *
   * @returns {{run: <T>(key: string, fn: () => Promise<T>) => Promise<T>, isInFlight: (key: string) => boolean, size: () => number}}
   *   Deduper instance.
   * @example
   * const deduper = createInFlightDeduper();
   * const [a, b] = await Promise.all([deduper.run("k", fetchData), deduper.run("k", fetchData)]);
   */
  function createInFlightDeduper() {
    const active = new Map();
    return {
      run(key, fn) {
        if (active.has(key)) {
          return active.get(key);
        }
        const promise = Promise.resolve()
          .then(fn)
          .finally(() => {
            active.delete(key);
          });
        active.set(key, promise);
        return promise;
      },
      isInFlight(key) {
        return active.has(key);
      },
      size() {
        return active.size;
      },
    };
  }

  /**
   * Create a bounded-concurrency background prefetch queue with key deduplication
   * so we never spawn too many Postman CLI processes simultaneously.
   *
   * @param {object} [options={}] - Queue configuration.
   * @param {number} [options.concurrency=2] - Maximum number of tasks running concurrently.
   * @returns {{enqueue: (key: string, task: () => Promise<any>, opts?: {highPriority?: boolean}) => boolean, clear: () => void, pendingCount: () => number}}
   *   Prefetch queue instance.
   */
  function createPrefetchQueue({ concurrency = 2 } = {}) {
    const queue = [];
    const queuedKeys = new Set();
    let running = 0;

    function pump() {
      while (running < concurrency && queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        running += 1;
        Promise.resolve()
          .then(() => next.task())
          .catch(() => {})
          .finally(() => {
            queuedKeys.delete(next.key);
            running -= 1;
            pump();
          });
      }
    }

    return {
      enqueue(key, task, { highPriority = false } = {}) {
        if (!key || queuedKeys.has(key)) return false;
        queuedKeys.add(key);
        if (highPriority) {
          queue.unshift({ key, task });
        } else {
          queue.push({ key, task });
        }
        pump();
        return true;
      },
      clear() {
        queue.length = 0;
        queuedKeys.clear();
      },
      pendingCount() {
        return queue.length + running;
      },
    };
  }

  return {
    STORAGE_KEY,
    DEFAULT_FRESH_TTL_MS,
    createEmptyCache,
    loadCache,
    saveCache,
    clearCache,
    isFresh,
    setEntry,
    pruneOldestEntries,
    createInFlightDeduper,
    createPrefetchQueue,
  };
});
