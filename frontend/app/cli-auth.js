import { els } from "./dom.js";
import { setGuideStatus } from "./utils.js";
import { LOCAL_WORKSPACE_ID, invoke, localStore, state } from "./state.js";
import { clearCloudAccountState, enterOfflineMode, persistLocalState, runPrecheck, showAppScreen, showWelcomeScreen, updateAuthActionButtons, updateSyncButtonVisibility } from "./welcome-precheck.js";
import { loadWorkspaces } from "./workspace-switcher.js";
import { loadCollections } from "./collections-loader.js";

if (els.installCliBtn) {
  els.installCliBtn.addEventListener("click", async () => {
    const origLabel = els.installCliBtn.textContent;
    els.installCliBtn.disabled = true;
    els.recheckBtn.disabled = true;
    els.installCliBtn.textContent = "Installing Postman CLI…";
    setGuideStatus(els.installCliStatus, "Downloading and installing official Postman CLI…");

    try {
      await invoke("install_postman_cli");
      setGuideStatus(els.installCliStatus, "Postman CLI installed! Checking status…", "ok");
      await runPrecheck({ autoEnter: false });
    } catch (err) {
      setGuideStatus(
        els.installCliStatus,
        `Auto-install failed: ${err}. You can retry or use the manual commands below.`,
        "error"
      );
    } finally {
      els.installCliBtn.disabled = false;
      els.installCliBtn.textContent = origLabel;
      els.recheckBtn.disabled = false;
    }
  });
}

if (els.updateCliBtn) {
  els.updateCliBtn.addEventListener("click", async () => {
    const origLabel = els.updateCliBtn.textContent;
    els.updateCliBtn.disabled = true;
    els.recheckBtn.disabled = true;
    els.updateCliBtn.textContent = "Updating…";
    setGuideStatus(els.updateCliStatus, "Updating Postman CLI to the latest version…");

    try {
      const res = await invoke("update_postman_cli");
      const ver = res?.status?.version ? `v${res.status.version}` : "latest";
      setGuideStatus(els.updateCliStatus, `Postman CLI updated (${ver})!`, "ok");
      await runPrecheck({ autoEnter: false });
    } catch (err) {
      setGuideStatus(els.updateCliStatus, `Update failed: ${err}`, "error");
    } finally {
      els.updateCliBtn.disabled = false;
      els.updateCliBtn.textContent = origLabel;
      els.recheckBtn.disabled = false;
    }
  });
}

async function handleSignOut(triggerBtn) {
  const origLabel = triggerBtn ? triggerBtn.textContent : "Sign Out";
  if (els.logoutCliBtn) els.logoutCliBtn.disabled = true;
  if (els.topbarLogoutBtn) els.topbarLogoutBtn.disabled = true;
  if (els.recheckBtn) els.recheckBtn.disabled = true;
  if (triggerBtn) triggerBtn.textContent = "Signing out…";
  setGuideStatus(els.logoutCliStatus, "Signing out of Postman account…");

  try {
    const res = await invoke("logout_postman_cli");
    if (res?.status?.loggedIn) {
      throw new Error("Session is still active. Please run `postman logout` in Terminal.");
    }
    clearCloudAccountState();
    state.isLoggedIn = false;
    updateAuthActionButtons();
    updateSyncButtonVisibility();
    showWelcomeScreen();
    setGuideStatus(
      els.logoutCliStatus,
      "Signed out. Click 'Sign in via Browser' below to switch accounts.",
      "ok"
    );
    await runPrecheck({ autoEnter: false });
  } catch (err) {
    showWelcomeScreen();
    setGuideStatus(els.logoutCliStatus, `Sign out failed: ${err}`, "error");
  } finally {
    if (els.logoutCliBtn) els.logoutCliBtn.disabled = false;
    if (els.topbarLogoutBtn) els.topbarLogoutBtn.disabled = false;
    if (els.recheckBtn) els.recheckBtn.disabled = false;
    if (triggerBtn) triggerBtn.textContent = origLabel;
  }
}

if (els.logoutCliBtn) {
  els.logoutCliBtn.addEventListener("click", () => handleSignOut(els.logoutCliBtn));
}

if (els.topbarLogoutBtn) {
  els.topbarLogoutBtn.addEventListener("click", () => handleSignOut(els.topbarLogoutBtn));
}

if (els.loginCliBtn) {
  els.loginCliBtn.addEventListener("click", async () => {
    const origLabel = els.loginCliBtn.textContent;
    els.loginCliBtn.disabled = true;
    els.recheckBtn.disabled = true;
    els.loginCliBtn.textContent = "Waiting for Browser Sign-in…";
    setGuideStatus(
      els.loginCliStatus,
      "Opening your default browser (Chrome, Safari, etc.) — complete sign-in there and return here."
    );

    try {
      const res = await invoke("login_postman_cli");
      if (res?.status?.loggedIn) {
        setGuideStatus(
          els.loginCliStatus,
          `Signed in as ${res.status.username || "Postman user"}!`,
          "ok"
        );
        await runPrecheck({ autoEnter: false });
      } else {
        setGuideStatus(
          els.loginCliStatus,
          "Browser sign-in finished, but no active session was detected. Click Re-check Setup.",
          "error"
        );
      }
    } catch (err) {
      setGuideStatus(els.loginCliStatus, `Sign-in failed: ${err}`, "error");
    } finally {
      els.loginCliBtn.disabled = false;
      els.loginCliBtn.textContent = origLabel;
      els.recheckBtn.disabled = false;
    }
  });
}


els.recheckBtn.addEventListener("click", () => {
  runPrecheck({ autoEnter: false });
});

els.continueBtn.addEventListener("click", async () => {
  state.isOfflineMode = false;
  persistLocalState();
  updateAuthActionButtons();
  showAppScreen();
  if (!state.workspaces.length) {
    await loadWorkspaces();
  }
});

if (els.continueOfflineBtn) {
  els.continueOfflineBtn.addEventListener("click", () => {
    enterOfflineMode();
  });
}

if (els.newLocalColBtn) {
  els.newLocalColBtn.addEventListener("click", () => {
    const name = window.prompt("New local collection name:", "My Local API");
    if (!name || !name.trim() || !localStore) return;
    const col = localStore.createLocalCollection(state.localData, name.trim());
    if (col) {
      state.expandedIds.add(col.id);
      persistLocalState();
      loadCollections(LOCAL_WORKSPACE_ID);
    }
  });
}


document.querySelectorAll(".copy-cmd").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const cmd = btn.dataset.cmd || "";
    try {
      await navigator.clipboard.writeText(cmd);
      const orig = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => {
        btn.textContent = orig;
      }, 1200);
    } catch (_) {
      // Clipboard unavailable
    }
  });
});

