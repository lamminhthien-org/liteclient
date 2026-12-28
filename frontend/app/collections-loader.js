import { LOCAL_WORKSPACE_ID, cloudCache, cloudCacheMod, inFlight, invoke, persistCloudCache, prefetchQueue, state } from "./state.js";
import { loadCloudEnvironments } from "./cloud-env.js";
import { els } from "./dom.js";
import { CLOUD_SYNCING_SVG, renderTree } from "./sidebar-tree.js";
import { escapeHtml, getActiveTab } from "./utils.js";
import { refreshAllVarHighlights } from "./var-inspect-autocomplete.js";
import { renderCollectionConfigView } from "./collection-config.js";
import { updateRequestAuthIndicator } from "./auth-docs.js";
import { renderRequestAuthTab } from "./request-auth-docs-ui.js";

function scheduleCollectionPrefetch(collections) {
  if (!Array.isArray(collections) || !collections.length) return;
  // Gently prefetch the first 3 uncached cloud collections so expanding them feels instant.
  const candidates = collections.filter((c) => c && c.id && !c.isLocal).slice(0, 3);
  for (const col of candidates) {
    const cached = cloudCache.collectionDetails[col.id];
    if (cached && cloudCacheMod && cloudCacheMod.isFresh(cached)) continue;
    prefetchQueue.enqueue(`col:${col.id}`, () =>
      ensureCollectionLoaded(col.id, { background: true })
    );
  }
}

function hydrateCollectionDetailsFromCache(collections) {
  for (const col of collections || []) {
    if (!col || !col.id || col.isLocal) continue;
    if (!state.collectionDetails.has(col.id)) {
      const cached = cloudCache.collectionDetails[col.id];
      if (cached && cached.data) {
        state.collectionDetails.set(col.id, cached.data);
      }
    }
  }
}

export async function loadCollections(workspaceId, { forceRefresh = false } = {}) {
  loadCloudEnvironments(workspaceId, { forceRefresh });

  if (workspaceId === LOCAL_WORKSPACE_ID) {
    const localCols = state.localData.collections || [];
    state.collections = localCols;
    for (const col of localCols) {
      state.collectionDetails.set(col.id, col);
    }
    els.collectionCount.textContent = String(localCols.length);
    if (!localCols.length) {
      els.collectionTree.innerHTML = `<div class="empty-state">No local collections yet. Click <strong>+ New</strong> or <strong>Save Local</strong> to save requests offline.</div>`;
      return;
    }
    renderTree();
    return;
  }

  const cacheEntry = cloudCache.collectionsByWorkspace[workspaceId];
  const cachedList =
    state.collectionsByWorkspace.get(workspaceId) ||
    (cacheEntry && Array.isArray(cacheEntry.data) ? cacheEntry.data : null);

  if (cachedList) {
    // Always render cached collections immediately (no blank flash even on Refresh!)
    state.collectionsByWorkspace.set(workspaceId, cachedList);
    hydrateCollectionDetailsFromCache(cachedList);
    state.collections = cachedList;
    els.collectionCount.textContent = String(cachedList.length);
    renderTree();

    if (!forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
      scheduleCollectionPrefetch(cachedList);
      return;
    }
  } else {
    state.collections = [];
    els.collectionCount.textContent = "…";
    els.collectionTree.innerHTML = `<div class="empty-state sync-loading-state">${CLOUD_SYNCING_SVG}<span>Syncing collections from Postman Cloud...</span></div>`;
  }

  if (els.refreshBtn) els.refreshBtn.classList.add("is-syncing");

  try {
    const collections = await inFlight.run(`collections:${workspaceId}`, () =>
      invoke("list_collections", { workspaceId })
    );
    state.collectionsByWorkspace.set(workspaceId, collections);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, workspaceId, collections, 25);
      persistCloudCache();
    }
    hydrateCollectionDetailsFromCache(collections);

    if (state.selectedWorkspaceId !== workspaceId) return;

    state.collections = collections;
    els.collectionCount.textContent = String(collections.length);

    if (!collections.length) {
      els.collectionTree.innerHTML = `<div class="empty-state">No collections in this workspace.</div>`;
      return;
    }

    renderTree();
    scheduleCollectionPrefetch(collections);

    // If user clicked Refresh, also revalidate any currently expanded collections in the background
    if (forceRefresh) {
      for (const col of collections) {
        if (state.expandedIds.has(col.id)) {
          prefetchQueue.enqueue(
            `col:${col.id}:refresh`,
            () => ensureCollectionLoaded(col.id, { forceRefresh: true, background: true }),
            { highPriority: true }
          );
        }
      }
    }
  } catch (err) {
    if (!cachedList && state.selectedWorkspaceId === workspaceId) {
      els.collectionCount.textContent = "0";
      els.collectionTree.innerHTML = `<div class="empty-state">Error loading collections: ${escapeHtml(err)}</div>`;
    }
  } finally {
    if (els.refreshBtn) els.refreshBtn.classList.remove("is-syncing");
  }
}

export async function ensureCollectionLoaded(collectionId, { forceRefresh = false, background = false } = {}) {
  if (!collectionId) return;

  // Local collections are already in memory
  const inMem = state.collectionDetails.get(collectionId);
  if (inMem && inMem.isLocal) return;

  const cacheEntry = cloudCache.collectionDetails[collectionId];
  let existing = inMem;
  if (!existing && cacheEntry && cacheEntry.data) {
    existing = cacheEntry.data;
    state.collectionDetails.set(collectionId, existing);
    if (!background) {
      renderTree();
    }
  }

  const hasValidData = Boolean(existing && !existing.loading && !existing.error);

  if (hasValidData && !forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
    return;
  }

  if (hasValidData) {
    // Stale-While-Revalidate: keep existing requests visible & clickable while refreshing!
    state.revalidatingIds.add(collectionId);
    if (!background) renderTree();
  } else if (!background) {
    state.collectionDetails.set(collectionId, { loading: true });
    renderTree();
  }

  try {
    const detail = await inFlight.run(`collection:${collectionId}`, () =>
      invoke("get_collection", { collectionId })
    );
    state.collectionDetails.set(collectionId, detail);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.collectionDetails, collectionId, detail);
      persistCloudCache();
    }
    state.revalidatingIds.delete(collectionId);
    renderTree();
    refreshAllVarHighlights();
    const activeTab = getActiveTab();
    if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
      renderCollectionConfigView(collectionId);
    } else if (activeTab && activeTab.collectionId === collectionId) {
      updateRequestAuthIndicator(activeTab);
      renderRequestAuthTab(activeTab);
    }
  } catch (err) {
    state.revalidatingIds.delete(collectionId);
    if (!hasValidData && !background) {
      state.collectionDetails.set(collectionId, { error: String(err) });
    }
    renderTree();
  }
}

