import { loadJsonStorage } from "./utils.js";
import { LOCAL_WORKSPACE_ID, cloudCache, cloudCacheMod, invoke, localStore, persistCloudCache, state } from "./state.js";
import { renderTree } from "./sidebar-tree.js";
import { getCollectionVars } from "./env-vars.js";
import { ensureCollectionLoaded, loadCollections } from "./collections-loader.js";

export const MOCKS_STORAGE_KEY = "postman-lightweight.mocks.v1";
export const MONITORS_STORAGE_KEY = "postman-lightweight.monitors.v1";


export const colUiState = {
  contextColId: null,
  contextReq: null,
  activeForkColId: null,
  activeMoveColId: null,
  selectedMoveWsId: null,
  activeRenameColId: null,
  activeRenameReq: null,
  activeMockColId: null,
  activeMockDraft: null,
  activeMonitorColId: null,
  activeGenTestsColId: null,
  activeGenTests: [],
  activeGenSpecColId: null,
  activeGenSpec: null,
  activeGenSpecFormat: "json",
  mocksByCol: loadJsonStorage(MOCKS_STORAGE_KEY, {}),
  monitors: loadJsonStorage(MONITORS_STORAGE_KEY, []),
  runner: {
    collectionId: null,
    requests: [],
    selectedIds: new Set(),
    orderIds: [],
    iterationRows: [],
    iterationFormat: "none",
    runType: "functional",
    runMethod: "local",
    results: [],
    running: false,
    abortController: null,
  },
};

export function getCollectionObject(collectionId) {
  const summary = state.collections.find((c) => c.id === collectionId);
  const detail = state.collectionDetails.get(collectionId);
  if (detail && !detail.error) {
    return {
      ...summary,
      ...detail,
      id: collectionId,
      name: (summary && summary.name) || detail.name || "Collection",
      items: Array.isArray(detail.items) ? detail.items : [],
    };
  }
  return summary || null;
}

function persistLocalCollectionSnapshot(colObj) {
  if (!localStore || !colObj) return;
  if (!state.localData) state.localData = localStore.createDefaultData();
  const idx = state.localData.collections.findIndex((c) => c.id === colObj.id);
  if (idx >= 0) {
    state.localData.collections[idx] = colObj;
  } else {
    state.localData.collections.push(colObj);
  }
  localStore.saveLocalData(state.localData);
}

export function isCloudWorkspaceActive() {
  return Boolean(
    invoke &&
    !state.isOfflineMode &&
    state.selectedWorkspaceId &&
    state.selectedWorkspaceId !== LOCAL_WORKSPACE_ID
  );
}

function serializeCollectionItemsForCloud(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const isFolder =
      item.$kind === "folder" ||
      item.$kind === "collection" ||
      (Array.isArray(item.items) && item.items.length > 0 && !item.method && !item.url);
    if (isFolder) {
      return {
        id: item.id || "",
        name: item.name || "Untitled Folder",
        $kind: "folder",
        description: item.description ?? null,
        auth: item.auth ?? null,
        scripts: item.scripts ?? null,
        items: serializeCollectionItemsForCloud(item.items || []),
      };
    }
    return {
      id: item.id || "",
      name: item.name || "Untitled Request",
      $kind: "http-request",
      method: item.method || "GET",
      url: item.url || "",
      description: item.description ?? null,
      headers: item.headers ?? null,
      queryParams: item.queryParams ?? null,
      body: item.body ?? null,
      auth: item.auth ?? null,
      scripts: item.scripts ?? null,
      examples: item.examples ?? null,
      items: [],
    };
  });
}

export async function syncCloudCollectionUpdate(colObj, { isNew = false } = {}) {
  if (!isCloudWorkspaceActive() || !colObj) return;
  const workspaceId = state.selectedWorkspaceId;
  const colId = colObj.id;
  state.revalidatingIds.add(colId);
  renderTree();
  try {
    const payload = {
      workspaceId,
      collectionId: isNew ? null : colId,
      collection: {
        name: colObj.name || "Untitled Collection",
        description: colObj.description ?? null,
        auth: colObj.auth ?? null,
        variables: colObj.id ? getCollectionVars(colObj.id) : (colObj.variables ?? null),
        items: serializeCollectionItemsForCloud(colObj.items || []),
      },
    };
    await invoke("update_collection", { payload });
    if (isNew) {
      await loadCollections(workspaceId, { forceRefresh: true });
    }
  } catch (err) {
    console.error("Failed to sync collection update to Postman Cloud:", err);
    window.alert(`Failed to sync collection "${colObj.name}" to Postman Cloud:\n${err}`);
  } finally {
    state.revalidatingIds.delete(colId);
    renderTree();
  }
}

export function syncCollectionIntoViewState(
  colObj,
  { insertAfterId = null, syncCloud = true, isNew = false } = {}
) {
  const cloudMode = isCloudWorkspaceActive();
  const isLocalCol = !cloudMode;
  const workspaceId = cloudMode
    ? state.selectedWorkspaceId
    : colObj.workspaceId || LOCAL_WORKSPACE_ID;

  const summary = {
    id: colObj.id,
    name: colObj.name,
    $kind: "collection",
    isLocal: isLocalCol,
    workspaceId,
    forkedFrom: colObj.forkedFrom || null,
  };
  const detail = {
    ...colObj,
    isLocal: isLocalCol,
    workspaceId,
    loading: false,
    error: null,
    items: Array.isArray(colObj.items) ? colObj.items : [],
  };
  const existingIdx = state.collections.findIndex((c) => c.id === colObj.id);
  if (existingIdx >= 0) {
    state.collections[existingIdx] = summary;
  } else if (insertAfterId) {
    const afterIdx = state.collections.findIndex((c) => c.id === insertAfterId);
    if (afterIdx >= 0) {
      state.collections.splice(afterIdx + 1, 0, summary);
    } else {
      state.collections.push(summary);
    }
  } else {
    state.collections.push(summary);
  }
  state.collectionDetails.set(colObj.id, detail);

  if (cloudMode) {
    state.collectionsByWorkspace.set(workspaceId, [...state.collections]);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, workspaceId, [...state.collections], 25);
      cloudCacheMod.setEntry(cloudCache.collectionDetails, colObj.id, detail);
      persistCloudCache();
    }
    renderTree();
    if (syncCloud) {
      syncCloudCollectionUpdate(detail, { isNew });
    }
  } else {
    persistLocalCollectionSnapshot(detail);
    renderTree();
  }
}

export async function ensureEditableCollection(collectionId) {
  await ensureCollectionLoaded(collectionId);
  const colObj = getCollectionObject(collectionId);
  if (!colObj) return null;
  return {
    ...colObj,
    items: Array.isArray(colObj.items) ? JSON.parse(JSON.stringify(colObj.items)) : [],
  };
}

export function getAvailableWorkspaces() {
  const list = [];
  const seen = new Set();
  const pushWs = (id, name, isLocal = false, isPrivate = true) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    list.push({ id, name: name || id, isLocal, isPrivate });
  };
  pushWs(LOCAL_WORKSPACE_ID, "Local Workspace", true, true);
  if (Array.isArray(state.workspaces)) {
    for (const ws of state.workspaces) {
      pushWs(ws.id, ws.name || ws.id, ws.id === LOCAL_WORKSPACE_ID, ws.visibility !== "public");
    }
  }
  if (Array.isArray(cloudCache?.workspaces)) {
    for (const ws of cloudCache.workspaces) {
      pushWs(ws.id, ws.name || ws.id, false, ws.visibility !== "public");
    }
  }
  return list;
}

