import { LOCAL_WORKSPACE_ID, collectionOps, state } from "./state.js";
import { ensureCollectionLoaded } from "./collections-loader.js";
import { MONITORS_STORAGE_KEY, colUiState, ensureEditableCollection, getAvailableWorkspaces, getCollectionObject, isCloudWorkspaceActive, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { escapeHtml, hideModalStatus, saveJsonStorage, showModalStatus } from "./utils.js";
import { renderEnvVars } from "./env-vars.js";
import { renderTree } from "./sidebar-tree.js";
import { els } from "./dom.js";
import { renderOpenTabs } from "./tabs-switcher.js";

// --- Use / Fork Modal ---
const forkModal = document.getElementById("fork-modal");
const forkModalTitle = document.getElementById("fork-modal-title");
const forkWsSelect = document.getElementById("fork-workspace-select");
const forkLabelInput = document.getElementById("fork-label-input");
const forkEnvsList = document.getElementById("fork-envs-list");
const forkAutoPull = document.getElementById("fork-auto-pull");
const forkWatchSource = document.getElementById("fork-watch-source");
const forkStatusMsg = document.getElementById("fork-status-msg");
const forkConfirmBtn = document.getElementById("fork-confirm-btn");

export async function openForkModal(colId) {
  if (!forkModal || !collectionOps) return;
  await ensureCollectionLoaded(colId);
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeForkColId = colId;

  if (forkModalTitle) forkModalTitle.textContent = `Use "${colObj.name}"`;
  if (forkLabelInput) forkLabelInput.value = `${colObj.name}'s Fork`;
  if (forkAutoPull) forkAutoPull.checked = false;
  if (forkWatchSource) forkWatchSource.checked = true;
  hideModalStatus(forkStatusMsg);

  const workspaces = getAvailableWorkspaces();
  if (forkWsSelect) {
    forkWsSelect.innerHTML = workspaces
      .map((ws) => `<option value="${escapeHtml(ws.id)}">${escapeHtml(ws.name)}</option>`)
      .join("");
  }

  if (forkEnvsList) {
    const envEntries = Object.entries(state.environments || {});
    if (!envEntries.length) {
      forkEnvsList.innerHTML = `<div class="runner-hint">No environments available to fork.</div>`;
    } else {
      forkEnvsList.innerHTML = envEntries
        .map(
          ([key, env]) =>
            `<label class="runner-check-row"><input type="checkbox" class="fork-env-cb" value="${escapeHtml(key)}" /><span>${escapeHtml(env.name || key)}</span></label>`
        )
        .join("");
    }
  }

  forkModal.querySelectorAll(".fork-mode-card").forEach((card) => {
    const isFork = card.dataset.forkMode === "fork";
    card.classList.toggle("selected", isFork);
    const radio = card.querySelector("input[type='radio']");
    if (radio) radio.checked = isFork;
  });

  forkModal.classList.remove("hidden");
}

function closeForkModal() {
  if (forkModal) forkModal.classList.add("hidden");
  colUiState.activeForkColId = null;
}

if (forkModal) {
  forkModal.querySelectorAll(".fork-mode-card").forEach((card) => {
    card.addEventListener("click", () => {
      forkModal.querySelectorAll(".fork-mode-card").forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
      const radio = card.querySelector("input[type='radio']");
      if (radio) radio.checked = true;
    });
  });
  document.getElementById("fork-modal-close")?.addEventListener("click", closeForkModal);
  document.getElementById("fork-cancel-btn")?.addEventListener("click", closeForkModal);
  forkConfirmBtn?.addEventListener("click", async () => {
    const colId = colUiState.activeForkColId;
    if (!colId || !collectionOps) return;
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const useAs = forkModal.querySelector("input[name='fork-use-as']:checked")?.value || "fork";
    const targetWorkspaceId = forkWsSelect?.value || LOCAL_WORKSPACE_ID;
    const targetWs = getAvailableWorkspaces().find((w) => w.id === targetWorkspaceId);
    const label = forkLabelInput?.value?.trim() || `${editable.name}'s Fork`;
    const envKeys = Array.from(forkModal.querySelectorAll(".fork-env-cb:checked")).map((cb) => cb.value);

    const { collection, dependencyDescriptor } = collectionOps.forkCollection(editable, {
      targetWorkspaceId,
      targetWorkspaceName: targetWs ? targetWs.name : "Local Workspace",
      label,
      envKeys,
      autoPull: Boolean(forkAutoPull?.checked),
      watchSource: Boolean(forkWatchSource?.checked),
      useAs,
    });

    if (useAs === "dependency" && dependencyDescriptor) {
      const blob = new Blob([JSON.stringify(dependencyDescriptor, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${collection.name.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.dependency.json`;
      a.click();
      URL.revokeObjectURL(url);
    }

    collection.isLocal = true;
    syncCollectionIntoViewState(collection, { insertAfterId: colId });
    state.expandedIds.add(collection.id);

    if (envKeys.length && state.environments) {
      for (const key of envKeys) {
        const srcEnv = state.environments[key];
        if (srcEnv) {
          const newKey = `${key}_fork_${Date.now().toString(36)}`;
          state.environments[newKey] = {
            ...JSON.parse(JSON.stringify(srcEnv)),
            name: `${srcEnv.name || key} (Fork)`,
          };
        }
      }
      renderEnvVars();
    }

    renderTree();
    showModalStatus(
      forkStatusMsg,
      useAs === "dependency"
        ? `Linked "${collection.name}" and downloaded dependency descriptor.`
        : `Forked as "${collection.name}".`
    );
    setTimeout(closeForkModal, 600);
  });
}

// --- Move Collection Modal ---
const moveModal = document.getElementById("move-modal");
const moveModalTitle = document.getElementById("move-modal-title");
const moveWsSearch = document.getElementById("move-ws-search");
const moveWsList = document.getElementById("move-ws-list");
const moveStatusMsg = document.getElementById("move-status-msg");
const moveConfirmBtn = document.getElementById("move-confirm-btn");

function renderMoveWorkspaceList() {
  if (!moveWsList) return;
  const query = (moveWsSearch?.value || "").trim().toLowerCase();
  const workspaces = getAvailableWorkspaces().filter(
    (ws) => !query || ws.name.toLowerCase().includes(query)
  );
  if (!workspaces.length) {
    moveWsList.innerHTML = `<div class="runner-hint" style="padding:10px;">No matching workspaces.</div>`;
    return;
  }
  moveWsList.innerHTML = workspaces
    .map((ws) => {
      const selected = colUiState.selectedMoveWsId === ws.id;
      return `<button type="button" class="move-ws-item${selected ? " selected" : ""}" data-ws-id="${escapeHtml(ws.id)}">
        <span>${ws.isPrivate ? "🔒 " : ""}${escapeHtml(ws.name)}</span>
        <span class="move-ws-badge">${ws.isLocal ? "Local" : "Workspace"}</span>
      </button>`;
    })
    .join("");
  moveWsList.querySelectorAll(".move-ws-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      colUiState.selectedMoveWsId = btn.dataset.wsId;
      if (moveConfirmBtn) moveConfirmBtn.disabled = false;
      renderMoveWorkspaceList();
    });
  });
}

export async function openMoveModal(colId) {
  if (!moveModal) return;
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeMoveColId = colId;
  colUiState.selectedMoveWsId = null;
  if (moveModalTitle) moveModalTitle.textContent = `Move ${colObj.name}`;
  if (moveWsSearch) moveWsSearch.value = "";
  if (moveConfirmBtn) moveConfirmBtn.disabled = true;
  hideModalStatus(moveStatusMsg);
  renderMoveWorkspaceList();
  moveModal.classList.remove("hidden");
  moveWsSearch?.focus();
}

function closeMoveModal() {
  if (moveModal) moveModal.classList.add("hidden");
  colUiState.activeMoveColId = null;
  colUiState.selectedMoveWsId = null;
}

if (moveModal) {
  moveWsSearch?.addEventListener("input", renderMoveWorkspaceList);
  document.getElementById("move-modal-close")?.addEventListener("click", closeMoveModal);
  document.getElementById("move-cancel-btn")?.addEventListener("click", closeMoveModal);
  moveConfirmBtn?.addEventListener("click", async () => {
    const colId = colUiState.activeMoveColId;
    const targetWsId = colUiState.selectedMoveWsId;
    if (!colId || !targetWsId || !collectionOps) return;
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const targetWs = getAvailableWorkspaces().find((w) => w.id === targetWsId);
    const { collection, updatedMonitors, pausedMonitorCount } = collectionOps.moveCollection(editable, {
      targetWorkspaceId: targetWsId,
      targetWorkspaceName: targetWs ? targetWs.name : targetWsId,
      monitors: colUiState.monitors,
    });
    colUiState.monitors = updatedMonitors;
    saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
    collection.isLocal = true;
    syncCollectionIntoViewState(collection);
    showModalStatus(
      moveStatusMsg,
      `Moved to "${targetWs?.name || targetWsId}".${pausedMonitorCount ? ` Paused ${pausedMonitorCount} monitor(s).` : ""}`
    );
    setTimeout(closeMoveModal, 650);
  });
}

// --- Rename Modal ---
const renameModal = document.getElementById("rename-modal");
const renameModalTitle = document.getElementById("rename-modal-title");
const renameInput = document.getElementById("rename-col-input");

export function openRenameModal(colId) {
  if (!renameModal || !renameInput) return;
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeRenameReq = null;
  colUiState.activeRenameColId = colId;
  if (renameModalTitle) renameModalTitle.textContent = "Rename Collection";
  renameInput.placeholder = "Collection name";
  renameInput.value = colObj.name;
  renameModal.classList.remove("hidden");
  renameInput.focus();
  renameInput.select();
}

export function openRenameRequestModal(colId, reqId, currentName) {
  if (!renameModal || !renameInput) return;
  colUiState.activeRenameColId = null;
  colUiState.activeRenameReq = { collectionId: colId, requestId: reqId };
  if (renameModalTitle) renameModalTitle.textContent = "Rename Request";
  renameInput.placeholder = "Request name";
  renameInput.value = currentName || "";
  renameModal.classList.remove("hidden");
  renameInput.focus();
  renameInput.select();
}

function closeRenameModal() {
  if (renameModal) renameModal.classList.add("hidden");
  colUiState.activeRenameColId = null;
  colUiState.activeRenameReq = null;
}

async function confirmRename() {
  const nextName = (renameInput?.value || "").trim();
  if (!nextName) return;

  if (colUiState.activeRenameReq) {
    const { collectionId, requestId } = colUiState.activeRenameReq;
    const editable = await ensureEditableCollection(collectionId);
    if (!editable) return;
    const res = collectionOps.renameRequestInItems(editable.items, requestId, nextName);
    if (!res.request) {
      closeRenameModal();
      return;
    }
    editable.items = res.items;
    if (!isCloudWorkspaceActive()) {
      editable.isLocal = true;
    }
    syncCollectionIntoViewState(editable);
    for (const t of state.openTabs) {
      if (t.kind === "request" && t.id === requestId) {
        t.name = nextName;
        if (t.rawItem) t.rawItem.name = nextName;
      }
    }
    if (state.selectedRequestId === requestId && els.reqTitle) {
      els.reqTitle.textContent = nextName;
    }
    renderOpenTabs();
    closeRenameModal();
    return;
  }

  const colId = colUiState.activeRenameColId;
  if (!colId) return;
  const editable = await ensureEditableCollection(colId);
  if (!editable) return;
  editable.name = nextName;
  editable.isLocal = true;
  syncCollectionIntoViewState(editable);
  for (const t of state.openTabs) {
    if (t.kind === "collection" && t.collectionId === colId) t.name = nextName;
  }
  renderOpenTabs();
  closeRenameModal();
}

if (renameModal) {
  document.getElementById("rename-modal-close")?.addEventListener("click", closeRenameModal);
  document.getElementById("rename-cancel-btn")?.addEventListener("click", closeRenameModal);
  document.getElementById("rename-confirm-btn")?.addEventListener("click", confirmRename);
  renameInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") confirmRename();
  });
}

