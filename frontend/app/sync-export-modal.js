import { els } from "./dom.js";
import { exportCollection, invoke, localStore, state } from "./state.js";
import { escapeHtml, getActiveTab } from "./utils.js";
import { getCollectionVars } from "./env-vars.js";
import { getCollectionAuth, getCollectionDocs } from "./auth-docs.js";
import { ensureCollectionLoaded } from "./collections-loader.js";
import { closeWorkspacePopover, loadWorkspaces } from "./workspace-switcher.js";

export function openSyncModal() {
  if (!els.syncModal) return;
  els.syncStatusMsg.classList.add("hidden");
  els.syncStatusMsg.className = "sync-status-msg hidden";
  els.syncStatusMsg.textContent = "";
  els.syncConfirmBtn.disabled = false;
  els.syncConfirmBtn.textContent = "Create Workspace & Sync";

  const cols = state.localData.collections || [];
  if (!cols.length) {
    els.syncCollectionsList.innerHTML = `<div class="empty-state">No local collections.</div>`;
  } else {
    els.syncCollectionsList.innerHTML = cols
      .map(
        (col) =>
          `<label class="sync-check-item"><input type="checkbox" class="sync-col-cb" value="${escapeHtml(col.id)}" checked /><span>${escapeHtml(col.name)}</span><span class="sync-check-meta">${(col.items || []).length} req(s)</span></label>`
      )
      .join("");
  }

  const envEntries = Object.entries(state.environments || {}).filter(
    ([, env]) => env && env.vars && Object.keys(env.vars).length > 0
  );
  if (!envEntries.length) {
    els.syncEnvsList.innerHTML = `<div class="empty-state">No environments with variables.</div>`;
  } else {
    els.syncEnvsList.innerHTML = envEntries
      .map(
        ([key, env]) =>
          `<label class="sync-check-item"><input type="checkbox" class="sync-env-cb" value="${escapeHtml(key)}" checked /><span>${escapeHtml(env.name)}</span><span class="sync-check-meta">${Object.keys(env.vars).length} var(s)</span></label>`
      )
      .join("");
  }

  els.syncModal.classList.remove("hidden");
}

function closeSyncModal() {
  if (els.syncModal) els.syncModal.classList.add("hidden");
}

let activeExportState = null;

function buildCollectionExportOverrides(collectionId) {
  const vars = getCollectionVars(collectionId);
  const docs = getCollectionDocs(collectionId);
  const auth = getCollectionAuth(collectionId);
  const requestOverrides = {};
  for (const [reqId, desc] of Object.entries(state.requestDocsOverrides || {})) {
    if (!requestOverrides[reqId]) requestOverrides[reqId] = {};
    requestOverrides[reqId].description = desc;
  }
  for (const [reqId, reqAuth] of Object.entries(state.requestAuthOverrides || {})) {
    if (!requestOverrides[reqId]) requestOverrides[reqId] = {};
    requestOverrides[reqId].auth = reqAuth;
  }
  return {
    description: docs || undefined,
    auth: auth || undefined,
    variables: vars,
    requestOverrides,
  };
}

export async function openExportCollectionModal(collectionId) {
  if (!exportCollection || !els.exportModal || !collectionId) return;
  await ensureCollectionLoaded(collectionId);
  const summary = state.collections.find((c) => c.id === collectionId);
  const detail = state.collectionDetails.get(collectionId);
  const colSource = detail && !detail.error ? detail : summary;
  if (!colSource) return;

  const overrides = buildCollectionExportOverrides(collectionId);
  const v21 = exportCollection.convertCollectionToPostmanV21(colSource, overrides);
  const jsonText = JSON.stringify(v21, null, 2);
  const filename = exportCollection.buildExportFilename(v21.info.name);
  const stats = exportCollection.countExportStats(v21.item);
  const varCount = Array.isArray(v21.variable) ? v21.variable.length : 0;

  activeExportState = { collectionId, filename, jsonText, name: v21.info.name };

  if (els.exportModalTitle) {
    els.exportModalTitle.textContent = `Export "${v21.info.name}"`;
  }
  if (els.exportModalMeta) {
    els.exportModalMeta.textContent =
      `Postman Collection v2.1.0 · ${stats.requests} request${stats.requests === 1 ? "" : "s"} · ` +
      `${stats.folders} folder${stats.folders === 1 ? "" : "s"} · ` +
      `${varCount} variable${varCount === 1 ? "" : "s"}`;
  }
  if (els.exportFilenameLabel) {
    els.exportFilenameLabel.textContent = filename;
  }
  if (els.exportJsonPreview) {
    els.exportJsonPreview.textContent = jsonText;
  }
  if (els.exportStatusMsg) {
    els.exportStatusMsg.className = "sync-status-msg hidden";
    els.exportStatusMsg.textContent = "";
  }
  if (els.exportCopyBtn) {
    els.exportCopyBtn.textContent = "Copy JSON";
  }
  els.exportModal.classList.remove("hidden");
}

function closeExportModal() {
  if (els.exportModal) els.exportModal.classList.add("hidden");
  activeExportState = null;
}

function showExportStatus(text, isError = false) {
  if (!els.exportStatusMsg) return;
  els.exportStatusMsg.className = `sync-status-msg ${isError ? "is-error" : "is-success"}`;
  els.exportStatusMsg.textContent = text;
}

if (els.colConfigExportBtn) {
  els.colConfigExportBtn.addEventListener("click", async () => {
    const tab = getActiveTab();
    if (tab && tab.kind === "collection" && tab.collectionId) {
      await openExportCollectionModal(tab.collectionId);
    }
  });
}
if (els.exportModalClose) {
  els.exportModalClose.addEventListener("click", closeExportModal);
}
if (els.exportCancelBtn) {
  els.exportCancelBtn.addEventListener("click", closeExportModal);
}
if (els.exportModal) {
  els.exportModal.addEventListener("click", (e) => {
    if (e.target === els.exportModal) closeExportModal();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && els.exportModal && !els.exportModal.classList.contains("hidden")) {
    closeExportModal();
  }
});
if (els.exportCopyBtn) {
  els.exportCopyBtn.addEventListener("click", async () => {
    if (!activeExportState) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(activeExportState.jsonText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = activeExportState.jsonText;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      els.exportCopyBtn.textContent = "✓ Copied";
      showExportStatus("Copied Postman Collection v2.1 JSON to clipboard.");
      setTimeout(() => {
        if (els.exportCopyBtn) els.exportCopyBtn.textContent = "Copy JSON";
      }, 1600);
    } catch (err) {
      showExportStatus(`Failed to copy JSON: ${err?.message || err}`, true);
    }
  });
}
if (els.exportDownloadBtn) {
  els.exportDownloadBtn.addEventListener("click", () => {
    if (!activeExportState) return;
    try {
      const blob = new Blob([activeExportState.jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = activeExportState.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showExportStatus(`Downloaded ${activeExportState.filename} (Postman v2.1).`);
    } catch (err) {
      showExportStatus(`Failed to download file: ${err?.message || err}`, true);
    }
  });
}

if (els.syncLocalBtn) {
  els.syncLocalBtn.addEventListener("click", () => {
    closeWorkspacePopover();
    openSyncModal();
  });
}
if (els.syncModalClose) {
  els.syncModalClose.addEventListener("click", closeSyncModal);
}
if (els.syncCancelBtn) {
  els.syncCancelBtn.addEventListener("click", closeSyncModal);
}
if (els.syncConfirmBtn) {
  els.syncConfirmBtn.addEventListener("click", async () => {
    if (!localStore || !invoke) return;
    const wsName = els.syncWsName.value.trim();
    if (!wsName) {
      els.syncStatusMsg.className = "sync-status-msg is-error";
      els.syncStatusMsg.textContent = "Please enter a name for the new workspace.";
      return;
    }

    const selectedCollectionIds = Array.from(
      els.syncCollectionsList.querySelectorAll(".sync-col-cb:checked")
    ).map((el) => el.value);
    const selectedEnvKeys = Array.from(
      els.syncEnvsList.querySelectorAll(".sync-env-cb:checked")
    ).map((el) => el.value);

    const payload = localStore.buildSyncPayload({
      workspaceName: wsName,
      visibility: els.syncWsVisibility.value,
      collections: state.localData.collections || [],
      selectedCollectionIds,
      environments: state.environments,
      selectedEnvKeys,
    });

    els.syncConfirmBtn.disabled = true;
    els.syncConfirmBtn.textContent = "Syncing...";
    els.syncStatusMsg.className = "sync-status-msg";
    els.syncStatusMsg.textContent = "Creating new Postman workspace and pushing selected local data...";

    try {
      const result = await invoke("sync_local_to_new_workspace", { payload });
      els.syncStatusMsg.className = "sync-status-msg is-success";
      els.syncStatusMsg.textContent = `Synced ${result.collectionsSynced} collection(s) and ${result.environmentsSynced} environment(s) to "${result.workspaceName}".`;
      state.selectedWorkspaceId = result.workspaceId;
      await loadWorkspaces({ forceRefresh: true });
      setTimeout(closeSyncModal, 1200);
    } catch (err) {
      els.syncStatusMsg.className = "sync-status-msg is-error";
      els.syncStatusMsg.textContent = `Sync failed: ${err}`;
      els.syncConfirmBtn.disabled = false;
      els.syncConfirmBtn.textContent = "Create Workspace & Sync";
    }
  });
}

