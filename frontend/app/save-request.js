import { LOCAL_WORKSPACE_ID, authEngine, localStore, scriptTemplates, state, tabDirty } from "./state.js";
import { els } from "./dom.js";
import { ensureTabBody, getActiveTab, normalizeKeyValueList } from "./utils.js";
import { isCloudWorkspaceActive, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { ensureTabParams } from "./params-editor.js";
import { getRequestAuth, getRequestDocs } from "./auth-docs.js";
import { renderOpenTabs } from "./tabs-switcher.js";
import { activateTab, updateSaveButtonDirtyState } from "./tabs.js";
import { persistLocalState } from "./welcome-precheck.js";
import { loadCollections } from "./collections-loader.js";

export function saveRequestTab(tab) {
  if (!tab || tab.kind !== "request" || !localStore) return false;

  const isActive = tab.id === state.activeTabId;
  const method = isActive ? els.reqMethod.value : tab.method;
  const url = (isActive ? els.reqUrl.value : tab.url || "").trim();
  if (isActive) {
    tab.scripts = {
      beforeRequest: els.reqScriptBefore?.value || "",
      afterResponse: els.reqScriptAfter?.value || "",
    };
  }

  const bodyState = ensureTabBody(tab);
  let serializedBody = null;
  if (bodyState.mode === "raw" && bodyState.raw) {
    serializedBody = { type: "text", content: bodyState.raw };
  }
  const serializedScripts = scriptTemplates
    ? scriptTemplates.serializeScriptsForStorage(tab.scripts)
    : (() => {
        const b = String(tab.scripts?.beforeRequest || "").trim();
        const a = String(tab.scripts?.afterResponse || "").trim();
        if (!b && !a) return null;
        const out = {};
        if (b) out.beforeRequest = b;
        if (a) out.afterResponse = a;
        return out;
      })();

  // If this is a Postman Cloud request in an active cloud workspace, update the cloud collection & push via Postman CLI
  if (tab.item && !tab.item.isLocal && tab.collectionId && isCloudWorkspaceActive()) {
    const colObj = state.collectionDetails.get(tab.collectionId);
    if (colObj) {
      const editable = JSON.parse(JSON.stringify(colObj));
      const targetId = tab.item.id;
      let updatedItem = null;
      const patchInItems = (items) => {
        if (!Array.isArray(items)) return false;
        for (const it of items) {
          if (it && it.id === targetId) {
            it.method = method;
            it.url = url;
            it.headers = normalizeKeyValueList(tab.headers ?? tab.item?.headers);
            it.queryParams = ensureTabParams(tab).filter((p) => p.key || p.value);
            it.body = serializedBody;
            it.auth = authEngine ? authEngine.serializePostmanAuth(getRequestAuth(tab)) : it.auth ?? null;
            it.description = getRequestDocs(tab);
            it.scripts = serializedScripts;
            updatedItem = it;
            return true;
          }
          if (Array.isArray(it?.items) && patchInItems(it.items)) return true;
        }
        return false;
      };
      if (patchInItems(editable.items)) {
        tab.method = method;
        tab.url = url;
        tab.item = updatedItem;
        tab.savedSnapshot = tabDirty ? tabDirty.computeTabSnapshot(tab) : null;
        syncCollectionIntoViewState(editable);
        renderOpenTabs();
        updateSaveButtonDirtyState();
        return true;
      }
    }
  }

  let targetCol = null;
  let reqName = tab.name || "Untitled Request";

  const findItemRecursive = (items, itemId) => {
    if (!Array.isArray(items) || !itemId) return false;
    for (const it of items) {
      if (it && it.id === itemId) return true;
      if (Array.isArray(it?.items) && findItemRecursive(it.items, itemId)) return true;
    }
    return false;
  };

  const isExistingLocal =
    Boolean(tab.item?.isLocal) ||
    Boolean(tab.collectionId && state.localData.collections.some((c) => c.id === tab.collectionId));

  if (isExistingLocal) {
    targetCol =
      state.localData.collections.find((c) => c.id === tab.collectionId) ||
      state.localData.collections.find((c) => findItemRecursive(c.items, tab.item?.id)) ||
      state.localData.collections[0];
  }

  if (!targetCol) {
    const inTauri = typeof window !== "undefined" && Boolean(window.__TAURI__);
    targetCol = state.localData.collections[0];
    if (!targetCol) {
      targetCol = localStore.createLocalCollection(state.localData, "My Local Collection");
    } else if (!inTauri && state.localData.collections.length > 1) {
      const names = state.localData.collections.map((c, i) => `${i + 1}. ${c.name}`).join("\n");
      const choice = window.prompt(`Choose collection number to save into:\n${names}`, "1");
      const idx = Number.parseInt(choice || "", 10) - 1;
      if (Number.isInteger(idx) && state.localData.collections[idx]) {
        targetCol = state.localData.collections[idx];
      } else if (choice === null) {
        return false;
      }
    }

    const defaultName =
      tab.name && tab.name !== "Untitled Request"
        ? tab.name
        : url || "Untitled Request";
    if (inTauri) {
      reqName = defaultName;
    } else {
      const prompted = window.prompt("Request name:", defaultName);
      if (prompted === null) return false;
      reqName = prompted.trim() || "Untitled Request";
    }
  }

  const saved = localStore.saveRequestToLocalCollection(state.localData, targetCol.id, {
    id: isExistingLocal && tab.item?.id ? tab.item.id : undefined,
    name: reqName,
    method,
    url,
    headers: normalizeKeyValueList(tab.headers ?? tab.item?.headers),
    queryParams: ensureTabParams(tab).filter((p) => p.key || p.value),
    body: serializedBody,
    auth: authEngine ? authEngine.serializePostmanAuth(getRequestAuth(tab)) : null,
    description: getRequestDocs(tab),
    scripts: serializedScripts,
  });

  if (saved) {
    tab.name = saved.name;
    tab.method = method;
    tab.url = url;
    tab.item = saved;
    tab.collectionId = targetCol.id;
    tab.path = targetCol.name;
    tab.savedSnapshot = tabDirty ? tabDirty.computeTabSnapshot(tab) : null;
    state.expandedIds.add(targetCol.id);
    persistLocalState();
    if (isActive) {
      activateTab(tab.id);
    } else {
      renderOpenTabs();
    }
    updateSaveButtonDirtyState();
    if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
      loadCollections(LOCAL_WORKSPACE_ID);
    }
    return true;
  }
  return false;
}

if (els.saveLocalBtn) {
  els.saveLocalBtn.addEventListener("click", () => {
    saveRequestTab(getActiveTab());
  });
}

