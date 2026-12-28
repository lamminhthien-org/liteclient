import { LOCAL_WORKSPACE_ID, engine, exportCollection, importCollection, invoke, localStore, state } from "./state.js";
import { loadCollections } from "./collections-loader.js";
import { PUBLIC_RESOURCE_CATALOG, loadGitConfig, populateResourcesForkSelect, saveGitConfig } from "./resources-catalog.js";
import { escapeHtml, hideModalStatus, showModalStatus } from "./utils.js";
import { openForkModal } from "./modals-col-ops.js";


export function initImportModal() {
  // --- Import Collection Modal ---
  const openImportBtn = document.getElementById("res-open-import-btn");
  const importModal = document.getElementById("import-modal");
  const importCloseBtn = document.getElementById("import-modal-close");
  const importCancelBtn = document.getElementById("import-cancel-btn");
  const importFileInput = document.getElementById("import-file-input");
  const importJsonInput = document.getElementById("import-json-input");
  const importModeSelect = document.getElementById("import-mode-select");
  const importPreview = document.getElementById("import-preview");
  const importStatusMsg = document.getElementById("import-status-msg");
  const importConfirmBtn = document.getElementById("import-confirm-btn");

  let parsedImportResult = null;

  function updateImportPreview() {
    if (!importPreview || !importConfirmBtn) return;
    const raw = (importJsonInput?.value || "").trim();
    parsedImportResult = null;
    if (!raw) {
      importPreview.className = "import-preview hidden";
      importPreview.textContent = "";
      importConfirmBtn.disabled = true;
      return;
    }
    if (!importCollection) {
      importPreview.className = "import-preview is-error";
      importPreview.textContent = "Import engine is not loaded.";
      importConfirmBtn.disabled = true;
      return;
    }
    const res = importCollection.parsePostmanCollection(raw);
    if (res.ok) {
      parsedImportResult = res;
      importPreview.className = "import-preview is-valid";
      const formatBadge = res.format
        ? `<span class="import-format-badge">${escapeHtml(res.format)}</span>`
        : "";
      importPreview.innerHTML = `${formatBadge}Ready to import "${escapeHtml(res.collection.name)}" — ${res.stats.folders} folder(s), ${res.stats.requests} request(s).`;
      importConfirmBtn.disabled = false;
    } else {
      importPreview.className = "import-preview is-error";
      importPreview.textContent = `Invalid import content: ${res.error}`;
      importConfirmBtn.disabled = true;
    }
  }

  function openImportModal() {
    if (!importModal) return;
    if (importFileInput) importFileInput.value = "";
    if (importJsonInput) importJsonInput.value = "";
    if (importModeSelect) importModeSelect.value = "create";
    hideModalStatus(importStatusMsg);
    updateImportPreview();
    importModal.classList.remove("hidden");
  }

  function closeImportModal() {
    if (importModal) importModal.classList.add("hidden");
  }

  openImportBtn?.addEventListener("click", openImportModal);
  importCloseBtn?.addEventListener("click", closeImportModal);
  importCancelBtn?.addEventListener("click", closeImportModal);
  importModal?.addEventListener("click", (e) => {
    if (e.target === importModal) closeImportModal();
  });

  importFileInput?.addEventListener("change", () => {
    const file = importFileInput.files && importFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (importJsonInput) {
        importJsonInput.value = typeof reader.result === "string" ? reader.result : "";
      }
      hideModalStatus(importStatusMsg);
      updateImportPreview();
    };
    reader.onerror = () => {
      showModalStatus(importStatusMsg, "err", "Failed to read selected file.");
    };
    reader.readAsText(file);
  });

  importJsonInput?.addEventListener("input", () => {
    hideModalStatus(importStatusMsg);
    updateImportPreview();
  });

  importConfirmBtn?.addEventListener("click", async () => {
    if (!parsedImportResult || !parsedImportResult.ok || !importCollection || !localStore) return;
    const mode = importModeSelect?.value === "overwrite" ? "overwrite" : "create";
    try {
      const merged = importCollection.mergeImportedCollection(
        state.localData,
        parsedImportResult.collection,
        mode
      );
      state.localData = merged.localData;
      localStore.saveLocalData(state.localData);
      if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
        await loadCollections(LOCAL_WORKSPACE_ID);
      }
      populateResourcesForkSelect();
      showModalStatus(
        importStatusMsg,
        "ok",
        `${merged.action === "overwritten" ? "Updated" : "Imported"} "${merged.collection.name}" into Local Workspace.`
      );
      setTimeout(() => {
        closeImportModal();
      }, 650);
    } catch (err) {
      showModalStatus(importStatusMsg, "err", `Import failed: ${err?.message || err}`);
    }
  });

}
