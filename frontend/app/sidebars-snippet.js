import { ensureTabBody, escapeHtml, getActiveTab, normalizeKeyValueList } from "./utils.js";
import { getEffectiveVariables } from "./env-vars.js";
import { authEngine, bodyEngine, engine, state } from "./state.js";
import { els } from "./dom.js";
import { getCollectionAuth, getRequestAuth } from "./auth-docs.js";
import { saveRequestTab } from "./save-request.js";
import { refreshTabDirtyState } from "./tabs.js";

export function initSidebarsAndCodeSnippet() {
  const snippetEngine = window.PostmanCodeSnippetEngine || null;
  const leftSidebar = document.getElementById("left-sidebar");
  const toggleLeftBtn = document.getElementById("toggle-left-sidebar-btn");

  const langBtn = document.getElementById("code-snippet-lang-btn");
  const langLabel = document.getElementById("code-snippet-lang-label");
  const langMenu = document.getElementById("code-snippet-lang-menu");
  const settingsBtn = document.getElementById("code-snippet-settings-btn");
  const settingsPanel = document.getElementById("code-snippet-settings-panel");
  const copyBtn = document.getElementById("code-snippet-copy-btn");
  const codeEl = document.getElementById("code-snippet-code");

  const optResolveVars = document.getElementById("cs-opt-resolve-vars");
  const optFollowRedirects = document.getElementById("cs-opt-follow-redirects");
  const optMultiline = document.getElementById("cs-opt-multiline");
  const optTrimBody = document.getElementById("cs-opt-trim-body");

  const LS_LEFT = "postman-lightweight.left-sidebar-open";
  const LS_LANG = "postman-lightweight.code-snippet-lang";

  let leftOpen = true;
  let selectedLang = "curl";
  let lastGeneratedCode = "";

  try {
    const savedLeft = localStorage.getItem(LS_LEFT);
    if (savedLeft === "0") leftOpen = false;
    const savedLang = localStorage.getItem(LS_LANG);
    if (savedLang && snippetEngine && snippetEngine.getLanguageById(savedLang)) {
      selectedLang = savedLang;
    }
  } catch {
    // ignore storage errors
  }

  function applyLeftSidebar(open) {
    leftOpen = Boolean(open);
    if (leftSidebar) leftSidebar.classList.toggle("collapsed", !leftOpen);
    if (toggleLeftBtn) {
      toggleLeftBtn.classList.toggle("active", leftOpen);
      toggleLeftBtn.setAttribute("aria-pressed", String(leftOpen));
    }
    try {
      localStorage.setItem(LS_LEFT, leftOpen ? "1" : "0");
    } catch {
      // ignore
    }
  }

  function closeLangMenu() {
    if (langMenu) langMenu.classList.add("hidden");
    if (langBtn) langBtn.setAttribute("aria-expanded", "false");
  }

  function renderLangMenu() {
    if (!snippetEngine || !langMenu || !langLabel) return;
    const langs = snippetEngine.getLanguages();
    const current = snippetEngine.getLanguageById(selectedLang);
    langLabel.textContent = current ? current.label : "cURL";

    langMenu.innerHTML = "";
    for (const lang of langs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `code-snippet-lang-option${lang.id === selectedLang ? " selected" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(lang.id === selectedLang));
      btn.innerHTML = `<span class="code-snippet-lang-check">${lang.id === selectedLang ? "✓" : ""}</span><span>${escapeHtml(lang.label)}</span>`;
      btn.addEventListener("click", () => {
        selectedLang = lang.id;
        try {
          localStorage.setItem(LS_LANG, selectedLang);
        } catch {
          // ignore
        }
        renderLangMenu();
        closeLangMenu();
        refreshCodeSnippet();
      });
      langMenu.appendChild(btn);
    }
  }

  async function refreshCodeSnippet() {
    if (!snippetEngine || !codeEl) return;

    const activeTab = getActiveTab();
    const activeCollectionId = activeTab?.collectionId || null;
    const resolveVars = Boolean(optResolveVars?.checked);
    const effectiveVars = getEffectiveVariables(activeCollectionId).merged;
    const interpolateFn = resolveVars && engine ? engine.interpolateVariables : null;

    let reqUrl = (els.reqUrl?.value || "").trim() || "https://example.com";
    const reqMethod = els.reqMethod?.value || "GET";
    let reqHeadersObj = {};
    for (const h of normalizeKeyValueList(activeTab?.headers ?? state.activeRequest?.headers)) {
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

    if (authEngine && activeTab) {
      try {
        const reqAuth = getRequestAuth(activeTab);
        const colAuth = activeCollectionId ? getCollectionAuth(activeCollectionId) : null;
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

    const bodyState = ensureTabBody(activeTab);
    const payload = bodyEngine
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

    lastGeneratedCode = snippetEngine.generateCodeSnippet(selectedLang, snippetReq, options);
    codeEl.innerHTML = snippetEngine.highlightSnippetHtml(lastGeneratedCode, selectedLang);
  }

  let refreshTimer = null;
  function scheduleCodeSnippetRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refreshCodeSnippet();
    }, 60);
  }

  if (toggleLeftBtn) {
    toggleLeftBtn.addEventListener("click", () => applyLeftSidebar(!leftOpen));
  }

  if (langBtn && langMenu) {
    langBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = !langMenu.classList.contains("hidden");
      langMenu.classList.toggle("hidden", isOpen);
      langBtn.setAttribute("aria-expanded", String(!isOpen));
    });
    document.addEventListener("click", (e) => {
      if (!langMenu.classList.contains("hidden") && !e.target.closest("#code-snippet-dropdown")) {
        closeLangMenu();
      }
    });
  }

  if (settingsBtn && settingsPanel) {
    settingsBtn.addEventListener("click", () => {
      const willOpen = settingsPanel.classList.contains("hidden");
      settingsPanel.classList.toggle("hidden", !willOpen);
      settingsBtn.classList.toggle("active", willOpen);
      settingsBtn.setAttribute("aria-expanded", String(willOpen));
    });
  }

  for (const optEl of [optResolveVars, optFollowRedirects, optMultiline, optTrimBody]) {
    if (optEl) optEl.addEventListener("change", scheduleCodeSnippetRefresh);
  }

  if (copyBtn) {
    const origHtml = copyBtn.innerHTML;
    copyBtn.addEventListener("click", async () => {
      if (!lastGeneratedCode) return;
      try {
        await navigator.clipboard.writeText(lastGeneratedCode);
        copyBtn.textContent = "✓";
        copyBtn.classList.add("active");
        setTimeout(() => {
          copyBtn.innerHTML = origHtml;
          copyBtn.classList.remove("active");
        }, 1200);
      } catch {
        // ignore clipboard errors
      }
    });
  }

  // Keyboard shortcuts matching Postman: Cmd/Ctrl + \ (left sidebar), Cmd/Ctrl + S (save)
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === "\\") {
      e.preventDefault();
      applyLeftSidebar(!leftOpen);
    } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
      const active = getActiveTab();
      if (active && active.kind === "request") {
        e.preventDefault();
        saveRequestTab(active);
      }
    }
  });

  // Live-update snippet and dirty indicator when request editor or tabs change
  const scheduleDirtyRefresh = () => {
    setTimeout(() => refreshTabDirtyState(getActiveTab()), 0);
  };
  const workbench = document.getElementById("request-workbench");
  if (workbench) {
    workbench.addEventListener("input", scheduleCodeSnippetRefresh);
    workbench.addEventListener("change", scheduleCodeSnippetRefresh);
    workbench.addEventListener("click", scheduleCodeSnippetRefresh);
    workbench.addEventListener("input", scheduleDirtyRefresh);
    workbench.addEventListener("change", scheduleDirtyRefresh);
    workbench.addEventListener("click", scheduleDirtyRefresh);
  }
  for (const container of [els.openTabs, els.collectionTree, els.historyList, els.envSelect]) {
    if (container) {
      container.addEventListener("click", scheduleCodeSnippetRefresh);
      container.addEventListener("change", scheduleCodeSnippetRefresh);
    }
  }

  renderLangMenu();
  applyLeftSidebar(leftOpen);
  scheduleCodeSnippetRefresh();
}

