import { ensureTabBody, escapeHtml, normalizeKeyValueList } from "./utils.js";
import { colUiState, ensureEditableCollection, getCollectionObject, isCloudWorkspaceActive, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { closeCollectionContextMenu } from "./collection-context-menu.js";
import { authEngine, bodyEngine, collectionOps, engine, state } from "./state.js";
import { findRequestItemById } from "./contracts-ui.js";
import { getEffectiveVariables } from "./env-vars.js";
import { els } from "./dom.js";
import { getCollectionAuth, getRequestAuth } from "./auth-docs.js";
import { openRenameRequestModal } from "./modals-col-ops.js";
import { closeTab, selectRequest } from "./tabs.js";
import { renderTree } from "./sidebar-tree.js";

// --- Request Context Menu ---
export const reqCtxMenu = document.getElementById("request-context-menu");
const reqCopyAsSubmenu = document.getElementById("req-copy-as-submenu");

function renderRequestCopyAsSubmenu() {
  if (!reqCopyAsSubmenu) return;
  const snippetEngine = window.PostmanCodeSnippetEngine || null;
  if (!snippetEngine) return;
  const langs = snippetEngine.getLanguages();
  reqCopyAsSubmenu.innerHTML = "";
  for (const lang of langs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-menu-item";
    btn.dataset.action = "copy-as";
    btn.dataset.lang = lang.id;
    btn.setAttribute("role", "menuitem");
    btn.innerHTML = `<span class="ctx-label">${escapeHtml(lang.label)}</span>`;
    reqCopyAsSubmenu.appendChild(btn);
  }
}

export function closeRequestContextMenu() {
  if (reqCtxMenu) reqCtxMenu.classList.add("hidden");
  if (reqCopyAsSubmenu) reqCopyAsSubmenu.classList.add("hidden");
  colUiState.contextReq = null;
}

export function openRequestContextMenu(collectionId, requestId, requestName, pathParts, clientX, clientY) {
  if (!reqCtxMenu || !collectionId || !requestId) return;
  closeCollectionContextMenu();
  if (reqCopyAsSubmenu) {
    if (!reqCopyAsSubmenu.childElementCount) renderRequestCopyAsSubmenu();
    reqCopyAsSubmenu.classList.add("hidden");
  }
  colUiState.contextReq = {
    collectionId,
    requestId,
    requestName: requestName || "Untitled Request",
    pathParts: Array.isArray(pathParts) ? [...pathParts] : [],
  };
  reqCtxMenu.classList.remove("hidden");

  const menuWidth = 215;
  const menuHeight = 165;
  const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
  const maxTop = Math.max(8, window.innerHeight - menuHeight - 8);
  reqCtxMenu.style.left = `${Math.min(Math.max(8, clientX), maxLeft)}px`;
  reqCtxMenu.style.top = `${Math.min(Math.max(8, clientY), maxTop)}px`;
}

async function copyRequestAsSnippet(collectionId, requestId, langId) {
  const snippetEngine = window.PostmanCodeSnippetEngine || null;
  if (!snippetEngine || !langId) return;

  const openTab = state.openTabs.find((t) => t.kind === "request" && t.id === requestId) || null;
  const isActiveTab = Boolean(openTab && openTab.id === state.activeTabId);
  const col = getCollectionObject(collectionId);
  const storedItem = col ? findRequestItemById(col.items || [], requestId) : null;
  const sourceReq = openTab?.request || storedItem;
  if (!sourceReq) return;

  const optResolveVars = document.getElementById("cs-opt-resolve-vars");
  const optFollowRedirects = document.getElementById("cs-opt-follow-redirects");
  const optMultiline = document.getElementById("cs-opt-multiline");
  const optTrimBody = document.getElementById("cs-opt-trim-body");

  const resolveVars = Boolean(optResolveVars?.checked);
  const effectiveVars = getEffectiveVariables(collectionId).merged;
  const interpolateFn = resolveVars && engine ? engine.interpolateVariables : null;

  let reqUrl = (isActiveTab ? els.reqUrl?.value : sourceReq.url || "").trim() || "https://example.com";
  const reqMethod = (isActiveTab ? els.reqMethod?.value : sourceReq.method || "GET") || "GET";
  let reqHeadersObj = {};
  for (const h of normalizeKeyValueList(sourceReq.headers)) {
    reqHeadersObj[h.key] = h.value;
  }

  if (interpolateFn) {
    reqUrl = interpolateFn(reqUrl, effectiveVars);
    const interpolatedHeaders = {};
    for (const [k, v] of Object.entries(reqHeadersObj)) {
      interpolatedHeaders[interpolateFn(k, effectiveVars)] = interpolateFn(String(v), effectiveVars);
    }
    reqHeadersObj = interpolatedHeaders;
  }

  if (authEngine) {
    try {
      const reqAuth = openTab ? getRequestAuth(openTab) : authEngine.parsePostmanAuth(sourceReq.auth);
      const colAuth = collectionId ? getCollectionAuth(collectionId) : null;
      const authRes = await authEngine.applyAuthToRequest({
        url: reqUrl,
        headers: reqHeadersObj,
        auth: reqAuth,
        collectionAuth: colAuth,
        vars: resolveVars ? effectiveVars : {},
        interpolate: interpolateFn,
      });
      reqUrl = authRes.url;
      reqHeadersObj = authRes.headers;
    } catch {
      // keep base headers/url if auth fails
    }
  }

  let bodyState = null;
  if (openTab) {
    bodyState = ensureTabBody(openTab);
  } else if (bodyEngine) {
    bodyState = bodyEngine.parsePostmanBody(sourceReq.body);
  }

  const payload = bodyEngine && bodyState
    ? bodyEngine.buildRequestBodyPayload(bodyState, resolveVars ? effectiveVars : {}, interpolateFn)
    : { hasBody: false, bodyText: "", defaultContentType: "" };

  const canSendBody = !["GET", "HEAD"].includes(reqMethod);
  const hasBody = canSendBody && payload.hasBody;
  if (hasBody && payload.defaultContentType) {
    const hasCt = Object.keys(reqHeadersObj).some((k) => k.toLowerCase() === "content-type");
    if (!hasCt) {
      reqHeadersObj["Content-Type"] = payload.defaultContentType;
    }
  }

  const resolveFields = (fields) =>
    (fields || []).map((f) =>
      interpolateFn
        ? {
            ...f,
            key: interpolateFn(String(f.key ?? ""), effectiveVars),
            value: interpolateFn(String(f.value ?? ""), effectiveVars),
          }
        : f
    );

  const snippetReq = {
    method: reqMethod,
    url: reqUrl,
    headers: reqHeadersObj,
    bodyMode: hasBody ? bodyState.mode || "raw" : "none",
    body: hasBody ? payload.bodyText || "" : "",
    formFields: hasBody && bodyState.mode === "formdata" ? resolveFields(bodyState.formdata) : [],
    urlencodedFields: hasBody && bodyState.mode === "urlencoded" ? resolveFields(bodyState.urlencoded) : [],
  };

  const options = {
    followRedirects: optFollowRedirects ? optFollowRedirects.checked : true,
    multiline: optMultiline ? optMultiline.checked : true,
    trimBody: optTrimBody ? optTrimBody.checked : false,
  };

  const code = snippetEngine.generateCodeSnippet(langId, snippetReq, options);
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    // ignore clipboard errors
  }
}

async function handleRequestAction(action, ctx, extra) {
  if (!collectionOps || !ctx || !ctx.collectionId || !ctx.requestId) return;
  const { collectionId, requestId, requestName, pathParts } = ctx;

  if (action === "copy-as") {
    await copyRequestAsSnippet(collectionId, requestId, extra?.lang);
    return;
  }

  if (action === "rename") {
    openRenameRequestModal(collectionId, requestId, requestName);
    return;
  }

  if (action === "duplicate") {
    const editable = await ensureEditableCollection(collectionId);
    if (!editable) return;
    const res = collectionOps.duplicateRequestInItems(editable.items, requestId);
    if (!res.request) return;
    editable.items = res.items;
    if (!isCloudWorkspaceActive()) {
      editable.isLocal = true;
    }
    syncCollectionIntoViewState(editable);
    selectRequest(res.request, pathParts, collectionId);
    return;
  }

  if (action === "delete") {
    if (!window.confirm(`Delete request "${requestName}"? This cannot be undone.`)) return;
    const editable = await ensureEditableCollection(collectionId);
    if (!editable) return;
    const res = collectionOps.deleteRequestFromItems(editable.items, requestId);
    if (!res.deleted) return;
    editable.items = res.items;
    if (!isCloudWorkspaceActive()) {
      editable.isLocal = true;
    }
    syncCollectionIntoViewState(editable);
    const openTab = state.openTabs.find((t) => t.kind === "request" && t.id === requestId);
    if (openTab) {
      closeTab(openTab.id, { force: true, skipHistory: true });
    } else if (state.selectedRequestId === requestId) {
      state.selectedRequestId = null;
      renderTree();
    }
    return;
  }
}

if (reqCtxMenu) {
  renderRequestCopyAsSubmenu();

  reqCtxMenu.querySelectorAll(".ctx-submenu-wrap").forEach((wrap) => {
    const trigger = wrap.querySelector(".ctx-has-sub");
    const sub = wrap.querySelector(".ctx-submenu");
    if (!trigger || !sub) return;
    wrap.addEventListener("mouseenter", () => {
      sub.style.top = "-6px";
      sub.style.left = "calc(100% + 4px)";
      sub.classList.remove("hidden");
      const rect = sub.getBoundingClientRect();
      if (rect.right > window.innerWidth - 8) {
        sub.style.left = `-${rect.width + 4}px`;
      }
      if (rect.bottom > window.innerHeight - 8) {
        const overflow = rect.bottom - (window.innerHeight - 8);
        sub.style.top = `${-6 - overflow}px`;
      }
    });
    wrap.addEventListener("mouseleave", () => {
      sub.classList.add("hidden");
    });
  });

  reqCtxMenu.addEventListener("click", async (e) => {
    const item = e.target.closest(".ctx-menu-item");
    if (!item || item.classList.contains("ctx-has-sub")) return;
    const action = item.dataset.action;
    const lang = item.dataset.lang;
    const ctx = colUiState.contextReq;
    closeRequestContextMenu();
    if (!ctx || !action) return;
    await handleRequestAction(action, ctx, { lang });
  });

  document.addEventListener("click", (e) => {
    if (!reqCtxMenu.classList.contains("hidden") && !reqCtxMenu.contains(e.target)) {
      closeRequestContextMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeRequestContextMenu();
  });
}

