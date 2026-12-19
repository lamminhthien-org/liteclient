((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CloudCache = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const STORAGE_KEY = "postman-lightweight.cloud-cache.v1";
  const DEFAULT_MAX_COLLECTION_DETAILS = 40;
  const DEFAULT_MAX_ENV_DETAILS = 30;
  const DEFAULT_FRESH_TTL_MS = 60_000;

  function createEmptyCache() {
    return {
      workspaces: null,
      collectionsByWorkspace: {},
      collectionDetails: {},
      envsByWorkspace: {},
      envDetails: {},
    };
  }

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

  function clearCache(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (storage) {
      try {
        storage.removeItem(STORAGE_KEY);
      } catch (_) {}
    }
    return createEmptyCache();
  }

  function isFresh(entry, ttlMs = DEFAULT_FRESH_TTL_MS, now = Date.now()) {
    if (!entry || typeof entry.updatedAt !== "number") return false;
    return now - entry.updatedAt < ttlMs;
  }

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
   * Deduplicates concurrent async operations by key (singleflight).
   * If a fetch for `key` is already in progress, returns the same Promise.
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
   * Bounded-concurrency background prefetch queue so we never spawn
   * too many Postman CLI processes simultaneously.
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
