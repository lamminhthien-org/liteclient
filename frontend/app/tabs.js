import { els } from "./dom.js";
import { ensureTabBody, escapeHtml, getActiveTab, normalizeKeyValueList, renderKeyValueTable } from "./utils.js";
import { authEngine, bodyEngine, docsEngine, engine, responseHistoryMod, state, tabDirty, tabHistory } from "./state.js";
import { saveRequestTab } from "./save-request.js";
import { renderOpenTabs } from "./tabs-switcher.js";
import { closeAuthDropdowns } from "./auth-docs.js";
import { CLOUD_SYNCED_SVG, renderTree } from "./sidebar-tree.js";
import { renderCollectionConfigView } from "./collection-config.js";
import { renderCollectionRunnerView } from "./runner-ui.js";
import { hideVarAutocomplete, hideVarInspectPopover } from "./var-inspect-autocomplete.js";
import { updateUrlHighlight } from "./url-highlight.js";
import { ensureTabParams, renderParamsRows } from "./params-editor.js";
import { renderBodyEditor } from "./body-editor.js";
import { renderRequestAuthTab, renderRequestDocsTab } from "./request-auth-docs-ui.js";
import { updateScriptHighlight, updateScriptIndicators } from "./scripts-helpers.js";
import { setResponseBodyContent } from "./body-highlight.js";
import { openSaveContractModal } from "./contracts-ui.js";

export function updateSaveButtonDirtyState() {
  if (!els.saveLocalBtn) return;
  const active = getActiveTab();
  const dirty = active && tabDirty ? tabDirty.isTabDirty(active) : false;
  els.saveLocalBtn.classList.toggle("is-dirty", dirty);
}

export function refreshTabDirtyState(tab) {
  if (!tab || !tabDirty) return;
  const dirty = tabDirty.isTabDirty(tab);
  const tabEl = els.openTabs.querySelector(`.req-tab[data-tab-id="${CSS.escape(tab.id)}"]`);
  if (tabEl) {
    tabEl.classList.toggle("is-dirty", dirty);
    const closeBtn = tabEl.querySelector(".req-tab-close");
    if (closeBtn) {
      closeBtn.title = dirty ? "Unsaved changes — click to close" : "Close tab";
    }
  }
  if (tab.id === state.activeTabId) {
    updateSaveButtonDirtyState();
  }
}

let pendingCloseTabId = null;

function openUnsavedChangesModal(tab) {
  const modal = document.getElementById("unsaved-changes-modal");
  if (!modal) {
    closeTab(tab.id, { force: true });
    return;
  }
  pendingCloseTabId = tab.id;
  const nameEl = document.getElementById("unsaved-modal-req-name");
  const cbEl = document.getElementById("unsaved-always-discard-cb");
  if (nameEl) nameEl.textContent = tab.name || "Untitled Request";
  if (cbEl) cbEl.checked = false;
  modal.classList.remove("hidden");
}

function closeUnsavedChangesModal() {
  const modal = document.getElementById("unsaved-changes-modal");
  if (modal) modal.classList.add("hidden");
  pendingCloseTabId = null;
}

(function bindUnsavedChangesModal() {
  const modal = document.getElementById("unsaved-changes-modal");
  if (!modal) return;
  const closeBtn = document.getElementById("unsaved-modal-close");
  const cancelBtn = document.getElementById("unsaved-cancel-btn");
  const dontSaveBtn = document.getElementById("unsaved-dont-save-btn");
  const saveBtn = document.getElementById("unsaved-save-btn");
  const cbEl = document.getElementById("unsaved-always-discard-cb");

  if (closeBtn) closeBtn.addEventListener("click", closeUnsavedChangesModal);
  if (cancelBtn) cancelBtn.addEventListener("click", closeUnsavedChangesModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeUnsavedChangesModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) {
      closeUnsavedChangesModal();
    }
  });

  if (dontSaveBtn) {
    dontSaveBtn.addEventListener("click", () => {
      const targetId = pendingCloseTabId;
      if (cbEl && cbEl.checked && tabDirty) {
        tabDirty.saveAlwaysDiscardPref(true);
      }
      closeUnsavedChangesModal();
      if (targetId) closeTab(targetId, { force: true });
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", () => {
      const targetId = pendingCloseTabId;
      const tab = state.openTabs.find((t) => t.id === targetId);
      if (!tab) {
        closeUnsavedChangesModal();
        return;
      }
      const saved = saveRequestTab(tab);
      if (saved) {
        closeUnsavedChangesModal();
        closeTab(targetId, { force: true });
      }
    });
  }
})();

export function closeTab(tabId, options = {}) {
  const idx = state.openTabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const tab = state.openTabs[idx];
  if (!options.force && tabDirty && tabDirty.isTabDirty(tab) && !tabDirty.loadAlwaysDiscardPref()) {
    openUnsavedChangesModal(tab);
    return;
  }
  state.openTabs.splice(idx, 1);
  if (!options.skipHistory && tabHistory) {
    state.recentlyClosedTabs = tabHistory.recordClosedTab(state.recentlyClosedTabs, tab);
    tabHistory.saveRecentlyClosed(state.recentlyClosedTabs);
  }
  if (state.activeTabId === tabId) {
    const next = state.openTabs[idx] || state.openTabs[idx - 1];
    if (next) {
      activateTab(next.id);
    } else {
      openNewScratchTab();
    }
  } else {
    renderOpenTabs();
  }
}

export function activateTab(tabId) {
  const tab = state.openTabs.find((t) => t.id === tabId);
  if (!tab) return;
  state.activeTabId = tab.id;
  closeAuthDropdowns();

  const runnerViewEl = document.getElementById("collection-runner-view");
  if (tab.kind === "collection") {
    state.selectedRequestId = null;
    state.activeRequest = null;
    els.requestWorkbench.classList.add("hidden");
    if (runnerViewEl) runnerViewEl.classList.add("hidden");
    els.collectionConfigView.classList.remove("hidden");
    renderOpenTabs();
    renderTree();
    renderCollectionConfigView(tab.collectionId);
    return;
  }

  if (tab.kind === "runner") {
    state.selectedRequestId = null;
    state.activeRequest = null;
    els.requestWorkbench.classList.add("hidden");
    els.collectionConfigView.classList.add("hidden");
    if (runnerViewEl) runnerViewEl.classList.remove("hidden");
    renderOpenTabs();
    renderTree();
    renderCollectionRunnerView(tab.collectionId);
    return;
  }

  if (runnerViewEl) runnerViewEl.classList.add("hidden");
  els.collectionConfigView.classList.add("hidden");
  els.requestWorkbench.classList.remove("hidden");
  state.selectedRequestId = tab.item?.id || null;
  state.activeRequest = tab.item || null;
  renderOpenTabs();
  renderTree();

  els.reqMethod.value = tab.method;
  els.reqUrl.value = tab.url;
  hideVarInspectPopover();
  hideVarAutocomplete();
  updateUrlHighlight();
  els.activeRequestName.textContent = tab.name;
  els.activeRequestPath.textContent = tab.path ? `${tab.path} / ` : "";
  if (els.activeRequestSync) {
    if (tab.item && tab.item.isLocal) {
      els.activeRequestSync.innerHTML = `<span>Local</span>`;
      els.activeRequestSync.classList.remove("hidden");
    } else if (tab.item) {
      els.activeRequestSync.innerHTML = `${CLOUD_SYNCED_SVG}<span>Synced</span>`;
      els.activeRequestSync.classList.remove("hidden");
    } else {
      els.activeRequestSync.innerHTML = "";
      els.activeRequestSync.classList.add("hidden");
    }
  }

  const headers = normalizeKeyValueList(tab.headers ?? tab.item?.headers);
  els.headersCount.textContent = headers.length ? `(${headers.length})` : "";
  renderParamsRows(tab);
  renderKeyValueTable(els.headersTable, headers, "No request headers.");
  renderBodyEditor(ensureTabBody(tab));
  renderRequestAuthTab(tab);
  renderRequestDocsTab(tab);
  if (tab.item) {
    els.reqRawJson.innerHTML = bodyEngine.highlightJsonHtml(JSON.stringify(tab.item, null, 2));
  } else {
    els.reqRawJson.textContent = "Scratch request (not linked to a Postman collection item).";
  }

  const scripts = tab.scripts || { beforeRequest: "", afterResponse: "" };
  els.reqScriptBefore.value = scripts.beforeRequest || "";
  els.reqScriptAfter.value = scripts.afterResponse || "";
  updateScriptHighlight("before");
  updateScriptHighlight("after");
  updateScriptIndicators();
}

export function openNewScratchTab() {
  const id = `scratch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  state.openTabs.push({
    id,
    kind: "request",
    name: "Untitled Request",
    method: "GET",
    url: "",
    path: "",
    item: null,
    body: bodyEngine.createEmptyBodyState(),
    auth: authEngine ? authEngine.createEmptyAuthState("noauth") : { type: "noauth", config: {} },
    description: "",
    scripts: { beforeRequest: "", afterResponse: "" },
    savedSnapshot: null,
  });
  activateTab(id);
}

function restoreHistoryEntry(entry) {
  if (!entry) return;
  els.reqMethod.value = entry.method || "GET";
  els.reqUrl.value = entry.url || "";
  if (Array.isArray(entry.queryParams)) {
    syncQueryParamsFromUrl();
  }
  if (Array.isArray(entry.requestHeaders) && entry.requestHeaders.length > 0) {
    renderEditableHeaders(entry.requestHeaders);
  }
  if (entry.requestBody && entry.requestBody.mode && entry.requestBody.mode !== "none") {
    applyBodyToUi(entry.requestBody);
  }
  // Restore saved response into Response panel
  state.lastExecution = entry;
  els.responseStats.classList.remove("hidden");
  const ok = entry.status >= 200 && entry.status < 300;
  els.resStatus.textContent = `${entry.status || 0} ${entry.statusText || ""}`.trim();
  els.resStatus.className = `status-pill ${ok ? "status-ok" : "status-err"}`;
  els.resTime.textContent = `${entry.durationMs || 0} ms`;
  const bodyStr = entry.responseBody || "";
  els.resSize.textContent = `${new Blob([bodyStr]).size} B`;
  let formatted = bodyStr;
  let isJson = false;
  try {
    const parsed = JSON.parse(bodyStr);
    formatted = JSON.stringify(parsed, null, 2);
    isJson = true;
  } catch (_) {
    // plain text
  }
  if (isJson && bodyEngine && typeof bodyEngine.highlightJsonHtml === "function") {
    setResponseBodyContent(bodyEngine.highlightJsonHtml(formatted), { isHtml: true, isEmpty: false });
  } else {
    setResponseBodyContent(formatted || "(empty response body)", { isHtml: false, isEmpty: !formatted });
  }
  const resHeaders = Array.isArray(entry.responseHeaders) ? entry.responseHeaders : [];
  els.resHeadersCount.textContent = resHeaders.length ? `(${resHeaders.length})` : "";
  renderKeyValueTable(els.resHeadersTable, resHeaders, "No response headers.");
}

export function renderHistory() {
  if (!state.history.length) {
    els.historyList.innerHTML = `<div class="empty-state">Requests you send will appear here.</div>`;
    return;
  }
  els.historyList.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "history-header-bar";
  bar.innerHTML = `<span>${state.history.length} saved response(s)</span><button type="button" class="btn btn-ghost btn-xs" id="clear-history-btn">Clear</button>`;
  bar.querySelector("#clear-history-btn").addEventListener("click", () => {
    state.history = [];
    if (responseHistoryMod) responseHistoryMod.saveHistory([]);
    renderHistory();
  });
  els.historyList.appendChild(bar);

  for (const entry of state.history) {
    const row = document.createElement("div");
    row.className = "tree-row history-row";
    const ok = entry.status >= 200 && entry.status < 300;
    row.innerHTML = `
      <span class="method-badge method-${escapeHtml(entry.method)}">${escapeHtml(entry.method)}</span>
      <span class="tree-label" title="${escapeHtml(entry.url)}">${escapeHtml(entry.url)}</span>
      <span class="history-meta">
        <span class="history-status ${ok ? "is-ok" : "is-err"}">${escapeHtml(String(entry.status || ""))}</span>
        <button type="button" class="btn btn-ghost btn-xs history-contract-btn" title="Save as API Contract">Contract</button>
      </span>
    `;
    row.addEventListener("click", (e) => {
      if (e.target.closest(".history-contract-btn")) return;
      restoreHistoryEntry(entry);
    });
    row.querySelector(".history-contract-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      openSaveContractModal(entry);
    });
    els.historyList.appendChild(row);
  }
}

export function selectRequest(item, pathParts, collectionId = null) {
  const existing = state.openTabs.find((t) => t.id === item.id);
  if (existing) {
    if (collectionId && !existing.collectionId) existing.collectionId = collectionId;
    activateTab(existing.id);
    return;
  }
  const scripts = engine ? engine.extractScriptsFromItem(item) : { beforeRequest: "", afterResponse: "" };
  const body = bodyEngine.parsePostmanBody(item.body, item.headers);
  const overrideAuth = item.id && state.requestAuthOverrides[item.id];
  const auth = overrideAuth
    ? { type: overrideAuth.type, config: { ...(overrideAuth.config || {}) } }
    : authEngine
      ? authEngine.parsePostmanAuth(item.auth, collectionId ? "inherit" : "noauth")
      : { type: "noauth", config: {} };
  const overrideDesc = item.id && state.requestDocsOverrides[item.id] !== undefined
    ? state.requestDocsOverrides[item.id]
    : null;
  const description = overrideDesc !== null
    ? overrideDesc
    : docsEngine
      ? docsEngine.extractDescription(item.description)
      : "";
  const newTab = {
    id: item.id,
    kind: "request",
    name: item.name || "Untitled Request",
    method: (item.method || "GET").toUpperCase(),
    url: item.url || "",
    path: pathParts.join(" / "),
    collectionId,
    item,
    body,
    auth,
    description,
    scripts,
    savedSnapshot: null,
  };
  ensureTabParams(newTab);
  newTab.savedSnapshot = tabDirty ? tabDirty.computeTabSnapshot(newTab) : null;
  state.openTabs.push(newTab);
  activateTab(item.id);
}


export function wireTabs() {
  document.querySelectorAll(".tabs").forEach((tabBar) => {
    tabBar.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const panel = tabBar.closest(".panel");
        tabBar.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
        btn.classList.add("active");

        const target = btn.dataset.tab;
        panel.querySelectorAll(".tab-panel").forEach((p) => {
          p.classList.toggle("active", p.id === `tab-req-${target}` || p.id === `tab-${target}`);
        });
      });
    });
  });
}

// Event listeners

els.newTabBtn.addEventListener("click", openNewScratchTab);
els.openTabs.addEventListener(
  "wheel",
  (e) => {
    if (els.openTabs.scrollWidth <= els.openTabs.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      els.openTabs.scrollLeft += e.deltaY;
    }
  },
  { passive: false }
);

