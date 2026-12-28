import { els } from "./dom.js";
import { LOCAL_WORKSPACE_ID, cloudCache, cloudCacheMod, inFlight, invoke, persistCloudCache, state } from "./state.js";
import { escapeHtml } from "./utils.js";
import { loadLocalWorkspace, runPrecheck, showWelcomeScreen, updateLocalWorkspaceUi } from "./welcome-precheck.js";
import { loadCollections } from "./collections-loader.js";

function getWorkspaceIconSvg(type) {
  if (type === "team" || type === "public") {
    return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="6" cy="5.5" r="2.2" stroke="currentColor" stroke-width="1.3"/><path d="M2 13c.4-2.1 2-3.2 4-3.2s3.6 1.1 4 3.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="11.2" cy="6.2" r="1.7" stroke="currentColor" stroke-width="1.2"/><path d="M11.5 9.8c1.3.2 2.3 1 2.6 2.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  }
  if (type === "local") {
    return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2" y="3" width="12" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 14h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
  }
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
}

export function syncWorkspaceSwitcherLabel() {
  if (!els.workspaceCurrentName) return;
  if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
    els.workspaceCurrentName.textContent = "Local Workspace";
    if (els.workspaceCurrentIcon) els.workspaceCurrentIcon.innerHTML = getWorkspaceIconSvg("local");
    return;
  }
  const ws = (state.workspaces || []).find((w) => w.id === state.selectedWorkspaceId);
  if (ws) {
    els.workspaceCurrentName.textContent = ws.name;
    if (els.workspaceCurrentIcon) {
      const iconType = ws.visibilityStatus === "team" || ws.visibilityStatus === "public" ? "team" : "personal";
      els.workspaceCurrentIcon.innerHTML = getWorkspaceIconSvg(iconType);
    }
    return;
  }
  const selectedOpt = els.workspaceSelect && els.workspaceSelect.selectedOptions && els.workspaceSelect.selectedOptions[0];
  els.workspaceCurrentName.textContent = selectedOpt ? selectedOpt.textContent : "Workspaces";
}

export function renderWorkspacePopoverList(filterText = "") {
  if (!els.workspaceList) return;
  const query = String(filterText || "").trim().toLowerCase();
  const items = [
    { id: LOCAL_WORKSPACE_ID, name: "Local Workspace", tag: "Offline", iconType: "local" },
    ...(state.workspaces || []).map((ws) => ({
      id: ws.id,
      name: ws.name,
      tag: ws.visibilityStatus || "",
      iconType: ws.visibilityStatus === "team" || ws.visibilityStatus === "public" ? "team" : "personal",
    })),
  ];

  const filtered = query
    ? items.filter((item) => item.name.toLowerCase().includes(query) || item.tag.toLowerCase().includes(query))
    : items;

  if (!filtered.length) {
    els.workspaceList.innerHTML = `<div class="workspace-list-empty">No matching workspaces</div>`;
    return;
  }

  els.workspaceList.innerHTML = filtered
    .map((item) => {
      const isActive = item.id === state.selectedWorkspaceId;
      const tagHtml = item.tag ? `<span class="workspace-item-tag">${escapeHtml(item.tag)}</span>` : "";
      const checkHtml = isActive ? `<span class="workspace-item-check" aria-hidden="true">✓</span>` : "";
      return `<button type="button" class="workspace-item${isActive ? " active" : ""}" role="option" aria-selected="${isActive ? "true" : "false"}" data-ws-id="${escapeHtml(item.id)}"><span class="workspace-item-icon" aria-hidden="true">${getWorkspaceIconSvg(item.iconType)}</span><span class="workspace-item-name">${escapeHtml(item.name)}</span>${tagHtml}${checkHtml}</button>`;
    })
    .join("");
}

export function closeWorkspacePopover() {
  if (!els.workspacePopover || !els.workspaceSwitcherBtn) return;
  els.workspacePopover.classList.add("hidden");
  els.workspaceSwitcherBtn.setAttribute("aria-expanded", "false");
}

function openWorkspacePopover() {
  if (!els.workspacePopover || !els.workspaceSwitcherBtn) return;
  if (els.workspaceSearchInput) els.workspaceSearchInput.value = "";
  renderWorkspacePopoverList("");
  els.workspacePopover.classList.remove("hidden");
  els.workspaceSwitcherBtn.setAttribute("aria-expanded", "true");
  if (els.workspaceSearchInput) {
    setTimeout(() => els.workspaceSearchInput.focus(), 0);
  }
}

function renderWorkspaceOptions(workspaces) {
  const localOption = `<option value="${LOCAL_WORKSPACE_ID}">Local Workspace (Offline)</option>`;
  const cloudOptions = (workspaces || [])
    .map((ws) => {
      const typeLabel = ws.visibilityStatus ? ` (${ws.visibilityStatus})` : "";
      return `<option value="${escapeHtml(ws.id)}">${escapeHtml(ws.name)}${escapeHtml(typeLabel)}</option>`;
    })
    .join("");
  els.workspaceSelect.innerHTML = localOption + cloudOptions;
  renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
  syncWorkspaceSwitcherLabel();
}

function applyWorkspacesList(workspaces, { forceRefresh = false } = {}) {
  state.workspaces = workspaces;
  renderWorkspaceOptions(workspaces);

  if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
    els.workspaceSelect.value = LOCAL_WORKSPACE_ID;
    syncWorkspaceSwitcherLabel();
    renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
    updateLocalWorkspaceUi();
    return loadCollections(LOCAL_WORKSPACE_ID, { forceRefresh });
  }

  if (!workspaces.length) {
    state.selectedWorkspaceId = LOCAL_WORKSPACE_ID;
    els.workspaceSelect.value = LOCAL_WORKSPACE_ID;
    syncWorkspaceSwitcherLabel();
    renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
    updateLocalWorkspaceUi();
    return loadCollections(LOCAL_WORKSPACE_ID, { forceRefresh });
  }

  // Prefer previously selected workspace, else "Demo workspace", else first.
  const preferred =
    workspaces.find((w) => w.id === state.selectedWorkspaceId) ||
    workspaces.find((w) => w.name.toLowerCase().includes("demo")) ||
    workspaces[0];

  state.selectedWorkspaceId = preferred.id;
  els.workspaceSelect.value = preferred.id;
  syncWorkspaceSwitcherLabel();
  renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
  updateLocalWorkspaceUi();
  return loadCollections(preferred.id, { forceRefresh });
}

export async function loadWorkspaces({ forceRefresh = false } = {}) {
  if (!state.isLoggedIn) {
    loadLocalWorkspace();
    return;
  }

  const cachedWs = cloudCache.workspaces;
  const hasCached = Boolean(cachedWs && Array.isArray(cachedWs.data) && cachedWs.data.length);

  if (hasCached && !forceRefresh) {
    // Instant render from persistent cache (Stale-While-Revalidate)
    await applyWorkspacesList(cachedWs.data, { forceRefresh: false });
    if (cloudCacheMod && cloudCacheMod.isFresh(cachedWs)) {
      return;
    }
    // Revalidate workspaces silently in background
    inFlight
      .run("workspaces", () => invoke("list_workspaces"))
      .then((fresh) => {
        if (!Array.isArray(fresh)) return;
        cloudCache.workspaces = { data: fresh, updatedAt: Date.now() };
        persistCloudCache();
        state.workspaces = fresh;
        renderWorkspaceOptions(fresh);
        if (state.selectedWorkspaceId) {
          els.workspaceSelect.value = state.selectedWorkspaceId;
        }
      })
      .catch(() => {});
    return;
  }

  if (!hasCached) {
    els.workspaceSelect.innerHTML = `<option value="">Loading workspaces...</option>`;
  }
  if (els.refreshBtn) els.refreshBtn.classList.add("is-syncing");

  try {
    const workspaces = await inFlight.run("workspaces", () => invoke("list_workspaces"));
    cloudCache.workspaces = { data: workspaces, updatedAt: Date.now() };
    persistCloudCache();
    await applyWorkspacesList(workspaces, { forceRefresh });
  } catch (err) {
    if (!hasCached) {
      els.workspaceSelect.innerHTML = `<option value="${LOCAL_WORKSPACE_ID}">Local Workspace (Offline)</option>`;
      state.selectedWorkspaceId = LOCAL_WORKSPACE_ID;
      updateLocalWorkspaceUi();
      await loadCollections(LOCAL_WORKSPACE_ID);
    }
  } finally {
    if (els.refreshBtn) els.refreshBtn.classList.remove("is-syncing");
  }
}


els.workspaceSelect.addEventListener("change", (e) => {
  const id = e.target.value;
  if (!id) return;
  state.selectedWorkspaceId = id;
  syncWorkspaceSwitcherLabel();
  renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
  updateLocalWorkspaceUi();
  loadCollections(id);
});

if (els.workspaceSwitcherBtn && els.workspacePopover) {
  els.workspaceSwitcherBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !els.workspacePopover.classList.contains("hidden");
    if (isOpen) {
      closeWorkspacePopover();
    } else {
      openWorkspacePopover();
    }
  });

  if (els.workspaceSearchInput) {
    els.workspaceSearchInput.addEventListener("input", (e) => {
      renderWorkspacePopoverList(e.target.value);
    });
    els.workspaceSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeWorkspacePopover();
        els.workspaceSwitcherBtn.focus();
      }
    });
  }

  if (els.workspaceList) {
    els.workspaceList.addEventListener("click", (e) => {
      const btn = e.target.closest(".workspace-item[data-ws-id]");
      if (!btn) return;
      const id = btn.getAttribute("data-ws-id");
      if (!id) return;
      closeWorkspacePopover();
      if (id === state.selectedWorkspaceId) return;
      els.workspaceSelect.value = id;
      state.selectedWorkspaceId = id;
      syncWorkspaceSwitcherLabel();
      renderWorkspacePopoverList("");
      updateLocalWorkspaceUi();
      loadCollections(id);
    });
  }

  document.addEventListener("click", (e) => {
    if (els.workspacePopover.classList.contains("hidden")) return;
    if (els.workspacePopover.contains(e.target) || els.workspaceSwitcherBtn.contains(e.target)) return;
    closeWorkspacePopover();
  });
}

els.refreshBtn.addEventListener("click", () => {
  runPrecheck({ autoEnter: false });
  loadWorkspaces({ forceRefresh: true });
});

els.cliStatus.addEventListener("click", () => {
  showWelcomeScreen();
  runPrecheck({ autoEnter: false });
});

els.statusPrecheckBtn.addEventListener("click", () => {
  showWelcomeScreen();
  runPrecheck({ autoEnter: false });
});

