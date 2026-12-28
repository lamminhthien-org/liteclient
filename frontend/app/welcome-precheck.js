import { LOCAL_WORKSPACE_ID, cloudCache, cloudCacheMod, invoke, localStore, prefetchQueue, state } from "./state.js";
import { els } from "./dom.js";
import { setCliStatus } from "./utils.js";
import { loadWorkspaces, renderWorkspacePopoverList, syncWorkspaceSwitcherLabel } from "./workspace-switcher.js";
import { loadCollections } from "./collections-loader.js";

export function setCheckState(iconEl, detailEl, helpEl, stateKind, symbol, message, showHelp) {
  iconEl.className = `check-icon status-${stateKind}`;
  iconEl.textContent = symbol;
  detailEl.textContent = message;
  helpEl.classList.toggle("hidden", !showHelp);
}



export function persistLocalState() {
  if (!localStore) return;
  state.localData.environments = state.environments;
  state.localData.preferOffline = state.isOfflineMode;
  localStore.saveLocalData(state.localData);
  updateSyncButtonVisibility();
}

export function updateSyncButtonVisibility() {
  if (!els.syncLocalBtn) return;
  const hasLocal = localStore
    ? localStore.hasSyncableLocalData(state.localData, state.environments)
    : false;
  const showSync = Boolean(state.isLoggedIn && hasLocal);
  els.syncLocalBtn.classList.toggle("hidden", !showSync);
  if (els.workspacePopoverFooter) {
    els.workspacePopoverFooter.classList.toggle("hidden", !showSync);
  }
  if (els.workspaceSyncDot) {
    els.workspaceSyncDot.classList.toggle("hidden", !showSync);
  }
}

export function updateLocalWorkspaceUi() {
  const isLocalWs = state.selectedWorkspaceId === LOCAL_WORKSPACE_ID;
  if (els.newLocalColBtn) {
    els.newLocalColBtn.classList.toggle("hidden", !isLocalWs);
  }
}

export function enterOfflineMode() {
  state.isOfflineMode = true;
  persistLocalState();
  updateAuthActionButtons();
  showAppScreen();
  if (!state.isLoggedIn) {
    setCliStatus("ok", "Local Mode (Offline)");
  }
  loadLocalWorkspace();
}

export function loadLocalWorkspace() {
  state.selectedWorkspaceId = LOCAL_WORKSPACE_ID;
  if (!state.isLoggedIn) {
    els.workspaceSelect.innerHTML = `<option value="${LOCAL_WORKSPACE_ID}">Local Workspace (Offline)</option>`;
  }
  els.workspaceSelect.value = LOCAL_WORKSPACE_ID;
  syncWorkspaceSwitcherLabel();
  renderWorkspacePopoverList(els.workspaceSearchInput ? els.workspaceSearchInput.value : "");
  updateLocalWorkspaceUi();
  loadCollections(LOCAL_WORKSPACE_ID);
}

export function updateAuthActionButtons() {
  if (els.logoutCliBtn) {
    els.logoutCliBtn.classList.toggle("hidden", !state.isLoggedIn);
  }
  if (els.topbarLogoutBtn) {
    els.topbarLogoutBtn.classList.toggle("hidden", !state.isLoggedIn);
  }
  updateCliLogsTabVisibility();
}

function updateCliLogsTabVisibility() {
  const railCliLogsBtn = document.getElementById("rail-cli-logs-btn");
  if (!railCliLogsBtn) return;
  const canShow = Boolean(state.isLoggedIn && !state.isOfflineMode);
  railCliLogsBtn.classList.toggle("hidden", !canShow);
  if (!canShow && railCliLogsBtn.classList.contains("active")) {
    const collectionsBtn = document.querySelector('.rail-btn[data-rail="collections"]');
    if (collectionsBtn) collectionsBtn.click();
  }
}

export function clearCloudAccountState() {
  if (cloudCacheMod) {
    const empty = cloudCacheMod.clearCache();
    cloudCache.workspaces = empty.workspaces;
    cloudCache.collectionsByWorkspace = empty.collectionsByWorkspace;
    cloudCache.collectionDetails = empty.collectionDetails;
    cloudCache.envsByWorkspace = empty.envsByWorkspace;
    cloudCache.envDetails = empty.envDetails;
  } else {
    cloudCache.workspaces = null;
    cloudCache.collectionsByWorkspace = {};
    cloudCache.collectionDetails = {};
    cloudCache.envsByWorkspace = {};
    cloudCache.envDetails = {};
  }
  prefetchQueue.clear();
  state.workspaces = [];
  state.selectedWorkspaceId = null;
  state.collections = [];
  state.collectionsByWorkspace.clear();
  state.collectionDetails.clear();
  state.cloudEnvironments = [];
  state.cloudEnvsByWorkspace.clear();
  state.cloudEnvDetails.clear();
  state.expandedIds.clear();
  state.revalidatingIds.clear();
  if (state.activeEnvKey.startsWith("cloud:")) {
    state.activeEnvKey = "default";
  }
}

export function showAppScreen() {
  els.welcomeScreen.classList.add("hidden");
  els.appShell.classList.remove("hidden");
}

export function showWelcomeScreen() {
  els.appShell.classList.add("hidden");
  els.welcomeScreen.classList.remove("hidden");
}

export async function runPrecheck({ autoEnter = false } = {}) {
  els.recheckBtn.disabled = true;
  els.continueBtn.disabled = true;

  setCheckState(els.checkCliIcon, els.checkCliDetail, els.checkCliHelp, "loading", "…", "Checking for postman binary...", false);
  setCheckState(els.checkAuthIcon, els.checkAuthDetail, els.checkAuthHelp, "loading", "…", "Waiting for CLI check...", false);

  try {
    const status = await invoke("cli_status");

    if (!status.installed) {
      state.isLoggedIn = false;
      updateAuthActionButtons();
      updateSyncButtonVisibility();
      if (els.loginCliBtn) els.loginCliBtn.disabled = true;
      if (els.updateCliBtn) els.updateCliBtn.classList.add("hidden");
      setCliStatus("err", "Postman CLI not found");
      setCheckState(
        els.checkCliIcon,
        els.checkCliDetail,
        els.checkCliHelp,
        "err",
        "✕",
        "Postman CLI is not installed yet.",
        true
      );
      setCheckState(
        els.checkAuthIcon,
        els.checkAuthDetail,
        els.checkAuthHelp,
        "err",
        "✕",
        "Install Postman CLI above first, then sign in via browser — or use Local Mode without login.",
        false
      );
      if (autoEnter && state.isOfflineMode) {
        enterOfflineMode();
      }
      return false;
    }

    if (els.loginCliBtn) els.loginCliBtn.disabled = false;
    if (els.updateCliBtn) els.updateCliBtn.classList.remove("hidden");

    const ver = status.version ? `v${status.version}` : "installed";
    const pathNote = status.binaryPath ? ` (${status.binaryPath})` : "";
    setCheckState(
      els.checkCliIcon,
      els.checkCliDetail,
      els.checkCliHelp,
      "ok",
      "✓",
      `Found postman ${ver}${pathNote}`,
      false
    );

    if (!status.loggedIn) {
      state.isLoggedIn = false;
      updateAuthActionButtons();
      updateSyncButtonVisibility();
      setCliStatus("err", `postman ${ver} · Not logged in`);
      const detail = status.authError
        ? `Not logged in (${status.authError})`
        : "Postman CLI is installed, but no active login session was found.";
      setCheckState(els.checkAuthIcon, els.checkAuthDetail, els.checkAuthHelp, "err", "✕", detail, true);
      if (autoEnter && state.isOfflineMode) {
        enterOfflineMode();
      }
      return false;
    }

    state.isLoggedIn = true;
    state.isOfflineMode = false;
    updateAuthActionButtons();
    persistLocalState();
    const userLabel = status.username || "Authenticated";
    setCliStatus("ok", `postman ${ver} · ${userLabel}`);
    setCheckState(
      els.checkAuthIcon,
      els.checkAuthDetail,
      els.checkAuthHelp,
      "ok",
      "✓",
      `Logged in as ${userLabel}`,
      false
    );
    els.continueBtn.disabled = false;

    if (autoEnter) {
      showAppScreen();
      await loadWorkspaces();
    }
    return true;
  } catch (err) {
    state.isLoggedIn = false;
    updateAuthActionButtons();
    updateSyncButtonVisibility();
    setCliStatus("err", `CLI error: ${err}`);
    setCheckState(els.checkCliIcon, els.checkCliDetail, els.checkCliHelp, "err", "✕", `Pre-check failed: ${err}`, true);
    setCheckState(els.checkAuthIcon, els.checkAuthDetail, els.checkAuthHelp, "err", "✕", "Unable to verify login status.", false);
    if (autoEnter && state.isOfflineMode) {
      enterOfflineMode();
    }
    return false;
  } finally {
    els.recheckBtn.disabled = false;
  }
}

