import { closeRequestContextMenu } from "./request-context-menu.js";
import { colUiState, ensureEditableCollection, getCollectionObject, isCloudWorkspaceActive, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { cloudCache, cloudCacheMod, collectionOps, invoke, localStore, persistCloudCache, state } from "./state.js";
import { openForkModal, openMoveModal, openRenameModal } from "./modals-col-ops.js";
import { closeTab, selectRequest } from "./tabs.js";
import { openCollectionRunnerTab } from "./runner-ui.js";
import { renderTree } from "./sidebar-tree.js";
import { els } from "./dom.js";
import { openGenSpecModal, openGenTestsModal, openMockModal, openMonitorModal } from "./modals-col-tools.js";
import { openExportCollectionModal } from "./sync-export-modal.js";

// --- Context Menu ---
export const ctxMenu = document.getElementById("col-context-menu");
const sortSubmenu = document.getElementById("col-sort-submenu");
const moreSubmenu = document.getElementById("col-more-submenu");

export function closeCollectionContextMenu() {
  if (ctxMenu) ctxMenu.classList.add("hidden");
  if (sortSubmenu) sortSubmenu.classList.add("hidden");
  if (moreSubmenu) moreSubmenu.classList.add("hidden");
}

export function openCollectionContextMenu(collectionId, clientX, clientY) {
  if (!ctxMenu) return;
  closeRequestContextMenu();
  colUiState.contextColId = collectionId;
  if (sortSubmenu) sortSubmenu.classList.add("hidden");
  if (moreSubmenu) moreSubmenu.classList.add("hidden");
  ctxMenu.classList.remove("hidden");

  const menuWidth = 225;
  const menuHeight = 360;
  const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
  const maxTop = Math.max(8, window.innerHeight - menuHeight - 8);
  ctxMenu.style.left = `${Math.min(Math.max(8, clientX), maxLeft)}px`;
  ctxMenu.style.top = `${Math.min(Math.max(8, clientY), maxTop)}px`;
}

if (ctxMenu) {
  ctxMenu.querySelectorAll(".ctx-submenu-wrap").forEach((wrap) => {
    const trigger = wrap.querySelector(".ctx-has-sub");
    const sub = wrap.querySelector(".ctx-submenu");
    if (!trigger || !sub) return;
    wrap.addEventListener("mouseenter", () => {
      if (sortSubmenu) sortSubmenu.classList.add("hidden");
      if (moreSubmenu) moreSubmenu.classList.add("hidden");
      sub.classList.remove("hidden");
    });
  });

  ctxMenu.addEventListener("click", async (e) => {
    const item = e.target.closest(".ctx-menu-item");
    if (!item || item.classList.contains("ctx-has-sub")) return;
    const action = item.dataset.action;
    const colId = colUiState.contextColId;
    closeCollectionContextMenu();
    if (!colId || !action) return;
    await handleCollectionAction(action, colId);
  });

  document.addEventListener("click", (e) => {
    if (!ctxMenu.classList.contains("hidden") && !ctxMenu.contains(e.target)) {
      closeCollectionContextMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCollectionContextMenu();
    const activeColId = colUiState.contextColId || state.collections[0]?.id;
    if (!activeColId) return;
    const target = e.target;
    const inInput =
      target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if (inInput) return;

    if (e.metaKey && e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openForkModal(activeColId);
    } else if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
      e.preventDefault();
      openRenameModal(activeColId);
    } else if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      handleCollectionAction("duplicate", activeColId);
    }
  });
}


async function handleCollectionAction(action, colId) {
  if (!collectionOps) return;

  if (action === "add-request") {
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const res = collectionOps.addRequestToItems(editable.items, {
      name: "New Request",
      method: "GET",
      url: "https://",
    });
    editable.items = res.items;
    editable.isLocal = true;
    state.expandedIds.add(colId);
    syncCollectionIntoViewState(editable);
    selectRequest(res.request, [editable.name], colId);
    return;
  }

  if (action === "add-folder") {
    const folderName = window.prompt("Folder name:", "New Folder");
    if (!folderName || !folderName.trim()) return;
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const res = collectionOps.addFolderToItems(editable.items, folderName.trim());
    editable.items = res.items;
    editable.isLocal = true;
    state.expandedIds.add(colId);
    state.expandedIds.add(res.folder.id);
    syncCollectionIntoViewState(editable);
    return;
  }

  if (action === "run") {
    await openCollectionRunnerTab(colId);
    return;
  }

  if (action === "move") {
    await openMoveModal(colId);
    return;
  }

  if (action === "fork") {
    await openForkModal(colId);
    return;
  }

  if (action === "rename") {
    openRenameModal(colId);
    return;
  }

  if (action === "duplicate") {
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const cloned = collectionOps.duplicateCollection(editable);
    if (!isCloudWorkspaceActive()) {
      cloned.isLocal = true;
    }
    syncCollectionIntoViewState(cloned, { insertAfterId: colId, isNew: true });
    state.expandedIds.add(cloned.id);
    renderTree();
    return;
  }

  if (action === "sort-name-asc" || action === "sort-name-desc" || action === "sort-method") {
    const mode = action.replace("sort-", "");
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    editable.items = collectionOps.sortCollectionItems(editable.items, mode, true);
    if (!isCloudWorkspaceActive()) {
      editable.isLocal = true;
    }
    syncCollectionIntoViewState(editable);
    return;
  }

  if (action === "delete") {
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    const cloudMode = isCloudWorkspaceActive();
    const promptMsg = cloudMode
      ? `Delete collection "${colObj.name}" from Postman Cloud? This cannot be undone.`
      : `Delete collection "${colObj.name}"? This cannot be undone.`;
    if (!window.confirm(promptMsg)) return;

    if (cloudMode) {
      state.revalidatingIds.add(colId);
      renderTree();
      try {
        await invoke("delete_collection", { collectionId: colId });
      } catch (err) {
        state.revalidatingIds.delete(colId);
        renderTree();
        window.alert(`Failed to delete collection "${colObj.name}" from Postman Cloud:\n${err}`);
        return;
      }
      state.revalidatingIds.delete(colId);
    }

    state.collections = state.collections.filter((c) => c.id !== colId);
    state.collectionDetails.delete(colId);
    if (cloudMode) {
      const wsId = state.selectedWorkspaceId;
      state.collectionsByWorkspace.set(wsId, [...state.collections]);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, wsId, [...state.collections], 25);
        if (cloudCache.collectionDetails && cloudCache.collectionDetails[colId]) {
          delete cloudCache.collectionDetails[colId];
        }
        persistCloudCache();
      }
      if (els.collectionCount) {
        els.collectionCount.textContent = String(state.collections.length);
      }
    } else if (state.localData && Array.isArray(state.localData.collections)) {
      state.localData.collections = state.localData.collections.filter((c) => c.id !== colId);
      if (localStore) localStore.saveLocalData(state.localData);
    }
    const tabsToClose = state.openTabs
      .filter((t) => t.collectionId === colId)
      .map((t) => t.id);
    for (const tid of tabsToClose) closeTab(tid, { force: true, skipHistory: true });
    renderTree();
    return;
  }

  if (action === "create-mock") {
    await openMockModal(colId);
    return;
  }

  if (action === "create-monitor") {
    openMonitorModal(colId);
    return;
  }

  if (action === "generate-tests") {
    await openGenTestsModal(colId);
    return;
  }

  if (action === "generate-spec") {
    await openGenSpecModal(colId);
    return;
  }

  if (action === "export") {
    await openExportCollectionModal(colId);
    return;
  }
}

