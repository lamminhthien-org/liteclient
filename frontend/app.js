(() => {
  const invoke =
    window.__TAURI__?.core?.invoke ||
    window.__TAURI_INTERNALS__?.invoke;

  const engine = window.ScriptsEngine;
  const bodyEngine = window.BodyEngine;
  const authEngine = window.AuthEngine;
  const docsEngine = window.DocsEngine;
  const localStore = window.LocalStore;
  const cloudCacheMod = window.CloudCache;
  const exportCollection = window.ExportCollection;
  const importCollection = window.ImportCollection;
  const collectionOps = window.CollectionOps;
  const collectionRunner = window.CollectionRunner;
  const tabDirty = window.PostmanTabDirty;
  const tabHistory = window.PostmanTabHistory;
  const curlParser = window.CurlParser;
  const LOCAL_WORKSPACE_ID = localStore ? localStore.LOCAL_WORKSPACE_ID : "__local__";
  const persistedLocal = localStore ? localStore.loadLocalData() : { collections: [], environments: null, preferOffline: false };
  const cloudCache = cloudCacheMod
    ? cloudCacheMod.loadCache()
    : {
        workspaces: null,
        collectionsByWorkspace: {},
        collectionDetails: {},
        envsByWorkspace: {},
        envDetails: {},
      };
  const inFlight = cloudCacheMod
    ? cloudCacheMod.createInFlightDeduper()
    : { run: (_k, fn) => Promise.resolve().then(fn), isInFlight: () => false };
  const prefetchQueue = cloudCacheMod
    ? cloudCacheMod.createPrefetchQueue({ concurrency: 2 })
    : { enqueue: () => false, clear: () => {} };

  function persistCloudCache() {
    if (cloudCacheMod) {
      cloudCacheMod.saveCache(cloudCache);
    }
  }

  const SNIPPETS = {
    "set-env": `pm.environment.set("variable_key", "variable_value");`,
    "save-token": `const data = pm.response.json();\nif (data.token) {\n  pm.environment.set("authToken", data.token);\n  console.log("Saved authToken");\n}`,
    "gen-payload": `const ts = Date.now();\npm.environment.set("lastEmail", \`user.\${ts}@example.com\`);\npm.request.body = JSON.stringify({\n  name: "Test User",\n  email: pm.environment.get("lastEmail")\n}, null, 2);`,
    "status-200": `pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`,
  };

  const scriptTemplates = window.ScriptTemplates || null;
  const scriptEditorEngine = window.ScriptEditorEngine || null;
  const responseHistoryMod = window.ResponseHistory || null;

  const state = {
    isLoggedIn: false,
    isOfflineMode: Boolean(persistedLocal.preferOffline),
    localData: persistedLocal,
    workspaces: [],
    selectedWorkspaceId: null,
    collections: [],
    collectionsByWorkspace: new Map(), // workspaceId -> CollectionSummary[]
    collectionDetails: new Map(), // collectionId -> CollectionDetail
    cloudEnvironments: [], // EnvironmentSummary[] for active workspace
    cloudEnvsByWorkspace: new Map(), // workspaceId -> EnvironmentSummary[]
    cloudEnvDetails: new Map(), // envId -> { id, name, vars, isCloud: true }
    collectionVarOverrides: (() => {
      try {
        return JSON.parse(localStorage.getItem("postman_lightweight_col_vars_v1") || "{}");
      } catch {
        return {};
      }
    })(),
    collectionAuthOverrides: (() => {
      try {
        return JSON.parse(localStorage.getItem("postman_lightweight_col_auth_v1") || "{}");
      } catch {
        return {};
      }
    })(),
    requestAuthOverrides: (() => {
      try {
        return JSON.parse(localStorage.getItem("postman_lightweight_req_auth_v1") || "{}");
      } catch {
        return {};
      }
    })(),
    collectionDocsOverrides: (() => {
      try {
        return JSON.parse(localStorage.getItem("postman_lightweight_col_docs_v1") || "{}");
      } catch {
        return {};
      }
    })(),
    requestDocsOverrides: (() => {
      try {
        return JSON.parse(localStorage.getItem("postman_lightweight_req_docs_v1") || "{}");
      } catch {
        return {};
      }
    })(),
    reqDocsMode: "preview",
    colDocsMode: "preview",
    activeColVarsId: null,
    varInspect: { varName: null, scope: null, collectionId: null },
    varAutocomplete: { open: false, items: [], selectedIndex: 0, startIndex: -1, endIndex: -1 },
    expandedIds: new Set(),
    revalidatingIds: new Set(),
    selectedRequestId: null,
    activeRequest: null,
    openTabs: [], // { id, name, method, url, path, item, scripts: { beforeRequest, afterResponse } }
    recentlyClosedTabs: tabHistory ? tabHistory.loadRecentlyClosed() : [],
    activeTabId: null,
    activeScriptSubtab: "before", // "before" | "after"
    activeScriptMode: "code", // "code" | "builder"
    scriptBuilderSteps: { before: [], after: [] },
    environments: persistedLocal.environments || {
      default: { name: "Default Env", vars: {} },
      local: { name: "Local Dev", vars: { baseUrl: "http://127.0.0.1:4321" } },
      staging: { name: "Staging", vars: { baseUrl: "https://staging.example.com" } },
    },
    activeEnvKey: "default",
    history: responseHistoryMod ? responseHistoryMod.loadHistory() : [], // persisted response history
    localContracts: responseHistoryMod ? responseHistoryMod.loadLocalContracts() : [],
    lastExecution: null,
    pendingContractSource: null,
    filterText: "",
  };

  const els = {
    welcomeScreen: document.getElementById("welcome-screen"),
    appShell: document.getElementById("app"),
    checkCliIcon: document.getElementById("check-cli-icon"),
    checkCliDetail: document.getElementById("check-cli-detail"),
    checkCliHelp: document.getElementById("check-cli-help"),
    installCliBtn: document.getElementById("install-cli-btn"),
    installCliStatus: document.getElementById("install-cli-status"),
    updateCliBtn: document.getElementById("update-cli-btn"),
    updateCliStatus: document.getElementById("update-cli-status"),
    checkAuthIcon: document.getElementById("check-auth-icon"),
    checkAuthDetail: document.getElementById("check-auth-detail"),
    checkAuthHelp: document.getElementById("check-auth-help"),
    loginCliBtn: document.getElementById("login-cli-btn"),
    loginCliStatus: document.getElementById("login-cli-status"),
    logoutCliBtn: document.getElementById("logout-cli-btn"),
    logoutCliStatus: document.getElementById("logout-cli-status"),
    topbarLogoutBtn: document.getElementById("topbar-logout-btn"),
    recheckBtn: document.getElementById("recheck-btn"),
    continueOfflineBtn: document.getElementById("continue-offline-btn"),
    continueBtn: document.getElementById("continue-btn"),
    workspaceSelect: document.getElementById("workspace-select"),
    workspaceSwitcherBtn: document.getElementById("workspace-switcher-btn"),
    workspaceCurrentName: document.getElementById("workspace-current-name"),
    workspaceCurrentIcon: document.getElementById("workspace-current-icon"),
    workspaceSyncDot: document.getElementById("workspace-sync-dot"),
    workspacePopover: document.getElementById("workspace-popover"),
    workspaceSearchInput: document.getElementById("workspace-search-input"),
    workspaceList: document.getElementById("workspace-list"),
    workspacePopoverFooter: document.getElementById("workspace-popover-footer"),
    refreshBtn: document.getElementById("refresh-btn"),
    syncLocalBtn: document.getElementById("sync-local-btn"),
    newLocalColBtn: document.getElementById("new-local-col-btn"),
    saveLocalBtn: document.getElementById("save-local-btn"),
    syncModal: document.getElementById("sync-modal"),
    syncModalClose: document.getElementById("sync-modal-close"),
    syncWsName: document.getElementById("sync-ws-name"),
    syncWsVisibility: document.getElementById("sync-ws-visibility"),
    syncCollectionsList: document.getElementById("sync-collections-list"),
    syncEnvsList: document.getElementById("sync-envs-list"),
    syncStatusMsg: document.getElementById("sync-status-msg"),
    syncCancelBtn: document.getElementById("sync-cancel-btn"),
    syncConfirmBtn: document.getElementById("sync-confirm-btn"),
    exportModal: document.getElementById("export-modal"),
    exportModalTitle: document.getElementById("export-modal-title"),
    exportModalMeta: document.getElementById("export-modal-meta"),
    exportModalClose: document.getElementById("export-modal-close"),
    exportFilenameLabel: document.getElementById("export-filename-label"),
    exportJsonPreview: document.getElementById("export-json-preview"),
    exportStatusMsg: document.getElementById("export-status-msg"),
    exportCancelBtn: document.getElementById("export-cancel-btn"),
    exportCopyBtn: document.getElementById("export-copy-btn"),
    exportDownloadBtn: document.getElementById("export-download-btn"),
    colConfigExportBtn: document.getElementById("col-config-export-btn"),
    envSelect: document.getElementById("env-select"),
    envVarsBtn: document.getElementById("env-vars-btn"),
    envVarsCount: document.getElementById("env-vars-count"),
    envPopover: document.getElementById("env-popover"),
    envPopoverName: document.getElementById("env-popover-name"),
    envPopoverClose: document.getElementById("env-popover-close"),
    envVarsList: document.getElementById("env-vars-list"),
    envAddKey: document.getElementById("env-add-key"),
    envAddVal: document.getElementById("env-add-val"),
    envAddBtn: document.getElementById("env-add-btn"),
    colVarsPopover: document.getElementById("col-vars-popover"),
    colVarsPopoverName: document.getElementById("col-vars-popover-name"),
    colVarsPopoverClose: document.getElementById("col-vars-popover-close"),
    colVarsList: document.getElementById("col-vars-list"),
    colVarsAddKey: document.getElementById("col-vars-add-key"),
    colVarsAddVal: document.getElementById("col-vars-add-val"),
    colVarsAddBtn: document.getElementById("col-vars-add-btn"),
    cliStatus: document.getElementById("cli-status"),
    themeSwitcher: document.getElementById("theme-switcher"),
    themeSwitcherBtn: document.getElementById("theme-switcher-btn"),
    themeCurrentSwatch: document.getElementById("theme-current-swatch"),
    themeCurrentLabel: document.getElementById("theme-current-label"),
    themeMenu: document.getElementById("theme-menu"),
    collectionCount: document.getElementById("collection-count"),
    sidebarHeading: document.getElementById("sidebar-heading"),
    treeFilter: document.getElementById("tree-filter"),
    collectionTree: document.getElementById("collection-tree"),
    historyList: document.getElementById("history-list"),
    resourcesPanel: document.getElementById("resources-panel"),
    openTabs: document.getElementById("open-tabs"),
    newTabBtn: document.getElementById("new-tab-btn"),
    tabsOverflowBtn: document.getElementById("tabs-overflow-btn"),
    tabsSwitcherPopover: document.getElementById("tabs-switcher-popover"),
    tabsSwitcherSearch: document.getElementById("tabs-switcher-search"),
    tabsSwitcherShortcut: document.getElementById("tabs-switcher-shortcut"),
    tabsSwitcherOpenList: document.getElementById("tabs-switcher-open-list"),
    tabsSwitcherClosedSection: document.getElementById("tabs-switcher-closed-section"),
    tabsSwitcherClosedToggle: document.getElementById("tabs-switcher-closed-toggle"),
    tabsSwitcherClosedList: document.getElementById("tabs-switcher-closed-list"),
    tabsSwitcherEmpty: document.getElementById("tabs-switcher-empty"),
    statusPrecheckBtn: document.getElementById("status-precheck-btn"),
    reqMethod: document.getElementById("req-method"),
    reqUrl: document.getElementById("req-url"),
    urlInputWrap: document.getElementById("url-input-wrap"),
    reqUrlBackdrop: document.getElementById("req-url-backdrop"),
    reqUrlHighlight: document.getElementById("req-url-highlight"),
    varInspectPopover: document.getElementById("var-inspect-popover"),
    varInspectInput: document.getElementById("var-inspect-input"),
    varInspectScope: document.getElementById("var-inspect-scope"),
    varInspectOpenBtn: document.getElementById("var-inspect-open-btn"),
    varAutocomplete: document.getElementById("var-autocomplete"),
    sendBtn: document.getElementById("send-btn"),
    activeRequestName: document.getElementById("active-request-name"),
    activeRequestPath: document.getElementById("active-request-path"),
    activeRequestSync: document.getElementById("active-request-sync"),
    paramsCount: document.getElementById("params-count"),
    headersCount: document.getElementById("headers-count"),
    paramsTable: document.getElementById("params-table"),
    paramsAddBtn: document.getElementById("params-add-btn"),
    headersTable: document.getElementById("headers-table"),
    reqBody: document.getElementById("req-body"),
    reqBodyWrap: document.getElementById("req-body-wrap"),
    reqBodyBackdrop: document.getElementById("req-body-backdrop"),
    reqBodyHighlight: document.getElementById("req-body-highlight"),
    reqBodySearchBar: document.getElementById("req-body-search-bar"),
    reqBodySearchInput: document.getElementById("req-body-search-input"),
    reqBodySearchCount: document.getElementById("req-body-search-count"),
    reqBodySearchCase: document.getElementById("req-body-search-case"),
    reqBodySearchPrev: document.getElementById("req-body-search-prev"),
    reqBodySearchNext: document.getElementById("req-body-search-next"),
    reqBodySearchClose: document.getElementById("req-body-search-close"),
    bodyDot: document.getElementById("body-dot"),
    bodyRawControls: document.getElementById("body-raw-controls"),
    bodyRawFormat: document.getElementById("body-raw-format"),
    bodyBeautifyBtn: document.getElementById("body-beautify-btn"),
    bodyFormdataRows: document.getElementById("body-formdata-rows"),
    bodyFormdataAdd: document.getElementById("body-formdata-add"),
    bodyUrlencodedRows: document.getElementById("body-urlencoded-rows"),
    bodyUrlencodedAdd: document.getElementById("body-urlencoded-add"),
    bodyBinaryInput: document.getElementById("body-binary-input"),
    bodyBinarySelectBtn: document.getElementById("body-binary-select-btn"),
    bodyBinaryInfo: document.getElementById("body-binary-info"),
    bodyBinaryClearBtn: document.getElementById("body-binary-clear-btn"),
    bodyGqlQuery: document.getElementById("body-gql-query"),
    bodyGqlVars: document.getElementById("body-gql-vars"),
    bodyGqlVarsWrap: document.getElementById("body-gql-vars-wrap"),
    bodyGqlVarsBackdrop: document.getElementById("body-gql-vars-backdrop"),
    bodyGqlVarsHighlight: document.getElementById("body-gql-vars-highlight"),
    reqRawJson: document.getElementById("req-raw-json"),
    scriptsDot: document.getElementById("scripts-dot"),
    scriptBeforeDot: document.getElementById("script-before-dot"),
    scriptAfterDot: document.getElementById("script-after-dot"),
    reqScriptBefore: document.getElementById("req-script-before"),
    reqScriptBeforeWrap: document.getElementById("req-script-before-wrap"),
    reqScriptBeforeBackdrop: document.getElementById("req-script-before-backdrop"),
    reqScriptBeforeHighlight: document.getElementById("req-script-before-highlight"),
    reqScriptAfter: document.getElementById("req-script-after"),
    reqScriptAfterWrap: document.getElementById("req-script-after-wrap"),
    reqScriptAfterBackdrop: document.getElementById("req-script-after-backdrop"),
    reqScriptAfterHighlight: document.getElementById("req-script-after-highlight"),
    scriptAutocompletePopup: document.getElementById("script-autocomplete-popup"),
    scriptTemplatesToggle: document.getElementById("script-templates-toggle"),
    scriptTemplatesDrawer: document.getElementById("script-templates-drawer"),
    scriptCopyBtn: document.getElementById("script-copy-btn"),
    scriptsCodeView: document.getElementById("scripts-code-view"),
    scriptsBuilderView: document.getElementById("scripts-builder-view"),
    scriptQuickSnippets: document.getElementById("script-quick-snippets"),
    scriptExampleBar: document.getElementById("script-example-bar"),
    scriptExampleCode: document.getElementById("script-example-code"),
    scriptExampleCopyBtn: document.getElementById("script-example-copy-btn"),
    scriptExampleUseBtn: document.getElementById("script-example-use-btn"),
    scriptBuilderActionSelect: document.getElementById("script-builder-action-select"),
    scriptBuilderAddBtn: document.getElementById("script-builder-add-btn"),
    scriptBuilderSteps: document.getElementById("script-builder-steps"),
    scriptBuilderPreview: document.getElementById("script-builder-preview"),
    scriptBuilderCopyBtn: document.getElementById("script-builder-copy-btn"),
    scriptBuilderAppendBtn: document.getElementById("script-builder-append-btn"),
    scriptBuilderApplyBtn: document.getElementById("script-builder-apply-btn"),
    scriptBuilderContractSelect: document.getElementById("script-builder-contract-select"),
    scriptBuilderFromContractBtn: document.getElementById("script-builder-from-contract-btn"),
    responseStats: document.getElementById("response-stats"),
    saveContractBtn: document.getElementById("save-contract-btn"),
    resContractsCount: document.getElementById("res-contracts-count"),
    resContractsList: document.getElementById("res-contracts-list"),
    saveContractModal: document.getElementById("save-contract-modal"),
    saveContractModalClose: document.getElementById("save-contract-modal-close"),
    contractTargetInfo: document.getElementById("contract-target-info"),
    contractNameInput: document.getElementById("contract-name-input"),
    contractIncParams: document.getElementById("contract-inc-params"),
    contractIncPayload: document.getElementById("contract-inc-payload"),
    contractIncResponse: document.getElementById("contract-inc-response"),
    contractCancelBtn: document.getElementById("contract-cancel-btn"),
    contractConfirmBtn: document.getElementById("contract-confirm-btn"),
    resStatus: document.getElementById("res-status"),
    resTime: document.getElementById("res-time"),
    resSize: document.getElementById("res-size"),
    resBody: document.getElementById("res-body"),
    resBodySearchBar: document.getElementById("res-body-search-bar"),
    resBodySearchInput: document.getElementById("res-body-search-input"),
    resBodySearchCount: document.getElementById("res-body-search-count"),
    resBodySearchCase: document.getElementById("res-body-search-case"),
    resBodySearchPrev: document.getElementById("res-body-search-prev"),
    resBodySearchNext: document.getElementById("res-body-search-next"),
    resBodySearchClose: document.getElementById("res-body-search-close"),
    resCookiesCount: document.getElementById("res-cookies-count"),
    resCookiesTable: document.getElementById("res-cookies-table"),
    resHeadersCount: document.getElementById("res-headers-count"),
    resHeadersTable: document.getElementById("res-headers-table"),
    resTestsCount: document.getElementById("res-tests-count"),
    resTestsList: document.getElementById("res-tests-list"),
    resConsoleCount: document.getElementById("res-console-count"),
    resConsoleLog: document.getElementById("res-console-log"),
    requestWorkbench: document.getElementById("request-workbench"),
    collectionConfigView: document.getElementById("collection-config-view"),
    docsDot: document.getElementById("docs-dot"),
    authDot: document.getElementById("auth-dot"),
    reqDocsBody: document.getElementById("req-docs-body"),
    reqDocsEditor: document.getElementById("req-docs-editor"),
    reqDocsPreview: document.getElementById("req-docs-preview"),
    reqDocsCopyMd: document.getElementById("req-docs-copy-md"),
    reqAuthSelectWrap: document.getElementById("req-auth-select-wrap"),
    reqAuthTypeBtn: document.getElementById("req-auth-type-btn"),
    reqAuthTypeIcon: document.getElementById("req-auth-type-icon"),
    reqAuthTypeLabel: document.getElementById("req-auth-type-label"),
    reqAuthTypeMenu: document.getElementById("req-auth-type-menu"),
    reqAuthResetBtn: document.getElementById("req-auth-reset-btn"),
    reqAuthFields: document.getElementById("req-auth-fields"),
    colConfigName: document.getElementById("col-config-name"),
    colConfigSync: document.getElementById("col-config-sync"),
    colConfigEndpointCount: document.getElementById("col-config-endpoint-count"),
    colDocsDot: document.getElementById("col-docs-dot"),
    colAuthDot: document.getElementById("col-auth-dot"),
    colVarsTabCount: document.getElementById("col-vars-tab-count"),
    colDocsBody: document.getElementById("col-docs-body"),
    colDocsEditor: document.getElementById("col-docs-editor"),
    colDocsPreview: document.getElementById("col-docs-preview"),
    colDocsCopyMd: document.getElementById("col-docs-copy-md"),
    colAuthSelectWrap: document.getElementById("col-auth-select-wrap"),
    colAuthTypeBtn: document.getElementById("col-auth-type-btn"),
    colAuthTypeIcon: document.getElementById("col-auth-type-icon"),
    colAuthTypeLabel: document.getElementById("col-auth-type-label"),
    colAuthTypeMenu: document.getElementById("col-auth-type-menu"),
    colAuthResetBtn: document.getElementById("col-auth-reset-btn"),
    colAuthFields: document.getElementById("col-auth-fields"),
    colVarsTabList: document.getElementById("col-vars-tab-list"),
    colVarsTabAddKey: document.getElementById("col-vars-tab-add-key"),
    colVarsTabAddVal: document.getElementById("col-vars-tab-add-val"),
    colVarsTabAddBtn: document.getElementById("col-vars-tab-add-btn"),
  };

  function setCliStatus(kind, text) {
    els.cliStatus.innerHTML = `<span class="status-dot status-${kind}"></span><span class="status-text"></span>`;
    els.cliStatus.querySelector(".status-text").textContent = text;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeKeyValueList(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw
        .filter((entry) => entry && entry.disabled !== true)
        .map((entry) => ({
          key: entry.key ?? entry.name ?? "",
          value: entry.value ?? "",
        }))
        .filter((entry) => entry.key);
    }
    if (typeof raw === "object") {
      return Object.entries(raw).map(([key, value]) => ({
        key,
        value: typeof value === "string" ? value : JSON.stringify(value),
      }));
    }
    return [];
  }

  function getActiveTab() {
    return state.openTabs.find((t) => t.id === state.activeTabId) || null;
  }

  function ensureTabBody(tab) {
    if (!tab) return bodyEngine.createEmptyBodyState();
    if (!tab.body) {
      tab.body = bodyEngine.createEmptyBodyState();
    }
    return tab.body;
  }

  const bodySearchState = {
    req: { open: false, query: "", caseSensitive: false, activeIndex: 0, total: 0 },
    res: { open: false, query: "", caseSensitive: false, activeIndex: 0, total: 0, baseContent: "", isHtml: false, isEmpty: true },
  };

  function updateSearchCountBadge(countEl, query, activeIndex, total) {
    if (!countEl) return;
    if (!query) {
      countEl.textContent = "";
      countEl.classList.remove("no-results");
      return;
    }
    if (total === 0) {
      countEl.textContent = "0/0";
      countEl.classList.add("no-results");
    } else {
      countEl.textContent = `${activeIndex + 1}/${total}`;
      countEl.classList.remove("no-results");
    }
  }

  function scrollReqBodyToActiveMatch() {
    if (!els.reqBodyHighlight || !els.reqBody || !els.reqBodyBackdrop) return;
    const mark = els.reqBodyHighlight.querySelector("mark.search-match.is-active");
    if (!mark) return;
    const targetTop = Math.max(0, mark.offsetTop - els.reqBody.clientHeight / 2);
    els.reqBody.scrollTop = targetTop;
    els.reqBodyBackdrop.scrollTop = targetTop;
  }

  function scrollResBodyToActiveMatch() {
    if (!els.resBody) return;
    const mark = els.resBody.querySelector("mark.search-match.is-active");
    if (mark && typeof mark.scrollIntoView === "function") {
      mark.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }

  function renderResponseBodyWithSearch(shouldScroll = false) {
    const st = bodySearchState.res;
    const searchApi = window.PostmanBodySearch;
    if (!els.resBody) return;

    els.resBody.classList.toggle("empty-code", Boolean(st.isEmpty));

    if (st.open && st.query && searchApi && !st.isEmpty) {
      const res = st.isHtml
        ? searchApi.applySearchHighlightsToHtml(st.baseContent, st.query, {
            caseSensitive: st.caseSensitive,
            activeIndex: st.activeIndex,
          })
        : searchApi.highlightPlainText(st.baseContent, st.query, {
            caseSensitive: st.caseSensitive,
            activeIndex: st.activeIndex,
          });
      st.total = res.matches.length;
      st.activeIndex = res.activeIndex >= 0 ? res.activeIndex : 0;
      els.resBody.innerHTML = res.html;
      updateSearchCountBadge(els.resBodySearchCount, st.query, st.activeIndex, st.total);
      if (shouldScroll && st.total > 0) {
        scrollResBodyToActiveMatch();
      }
      return;
    }

    st.total = 0;
    st.activeIndex = 0;
    updateSearchCountBadge(els.resBodySearchCount, st.query, 0, 0);
    if (st.isHtml) {
      els.resBody.innerHTML = st.baseContent;
    } else {
      els.resBody.textContent = st.baseContent;
    }
  }

  function setResponseBodyContent(content, { isHtml = false, isEmpty = false } = {}) {
    bodySearchState.res.baseContent = content;
    bodySearchState.res.isHtml = isHtml;
    bodySearchState.res.isEmpty = isEmpty;
    bodySearchState.res.activeIndex = 0;
    renderResponseBodyWithSearch(false);
  }

  function updateRawHighlight(shouldScrollToMatch = false) {
    const tab = getActiveTab();
    const body = ensureTabBody(tab);
    const text = els.reqBody.value || "";
    const isJson = body.mode === "raw" && body.rawFormat === "json";
    const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
    const searchSt = bodySearchState.req;
    const searchActive = Boolean(searchSt.open && searchSt.query && window.PostmanBodySearch);

    els.reqBodyWrap.classList.toggle("is-json", isJson);
    els.reqBodyWrap.classList.toggle("has-highlight", isJson || hasVar || searchActive);
    els.bodyBeautifyBtn.classList.toggle("hidden", !isJson);
    const { details } = getEffectiveVariables();

    let baseHtml = "";
    let hasBaseHtml = false;
    if (isJson) {
      baseHtml = bodyEngine.highlightJsonHtml(text, details);
      hasBaseHtml = true;
    } else if (hasVar) {
      let html = bodyEngine.highlightVarsInText(text, details);
      if (text.endsWith("\n")) html += " ";
      baseHtml = html;
      hasBaseHtml = true;
    }

    if (searchActive) {
      const res = hasBaseHtml
        ? window.PostmanBodySearch.applySearchHighlightsToHtml(baseHtml, searchSt.query, {
            caseSensitive: searchSt.caseSensitive,
            activeIndex: searchSt.activeIndex,
          })
        : window.PostmanBodySearch.highlightPlainText(
            text.endsWith("\n") ? text + " " : text,
            searchSt.query,
            {
              caseSensitive: searchSt.caseSensitive,
              activeIndex: searchSt.activeIndex,
            }
          );
      searchSt.total = res.matches.length;
      searchSt.activeIndex = res.activeIndex >= 0 ? res.activeIndex : 0;
      els.reqBodyHighlight.innerHTML = res.html;
      els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
      els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
      updateSearchCountBadge(els.reqBodySearchCount, searchSt.query, searchSt.activeIndex, searchSt.total);
      if (shouldScrollToMatch && searchSt.total > 0) {
        scrollReqBodyToActiveMatch();
      }
      return;
    }

    searchSt.total = 0;
    searchSt.activeIndex = 0;
    updateSearchCountBadge(els.reqBodySearchCount, searchSt.query, 0, 0);

    if (hasBaseHtml) {
      els.reqBodyHighlight.innerHTML = baseHtml;
      els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
      els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
    } else {
      els.reqBodyHighlight.textContent = "";
    }
  }

  function updateGqlVarsHighlight() {
    const { details } = getEffectiveVariables();
    els.bodyGqlVarsHighlight.innerHTML = bodyEngine.highlightJsonHtml(els.bodyGqlVars.value, details);
    els.bodyGqlVarsBackdrop.scrollTop = els.bodyGqlVars.scrollTop;
    els.bodyGqlVarsBackdrop.scrollLeft = els.bodyGqlVars.scrollLeft;
  }

  function updateVarInputHighlight(inputEl, contentEl) {
    if (!inputEl || !contentEl) return;
    const text = inputEl.value || "";
    const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
    inputEl.classList.toggle("has-var-highlight", hasVar);
    if (!hasVar) {
      contentEl.innerHTML = "";
      return;
    }
    const { details } = getEffectiveVariables();
    contentEl.innerHTML = bodyEngine.highlightVarsInText(text, details);
    contentEl.style.transform = `translateX(${-inputEl.scrollLeft}px)`;
  }

  function createVarHighlightInput({ placeholder = "", value = "", onInput }) {
    const wrap = document.createElement("div");
    wrap.className = "var-input-wrap";

    const backdrop = document.createElement("div");
    backdrop.className = "var-input-backdrop";
    backdrop.setAttribute("aria-hidden", "true");

    const content = document.createElement("span");
    content.className = "var-input-content";
    backdrop.appendChild(content);

    const input = document.createElement("input");
    input.type = "text";
    input.className = "var-input-field";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = placeholder;
    input.value = value || "";

    const refresh = () => updateVarInputHighlight(input, content);
    input._refreshVarHighlight = refresh;

    input.addEventListener("input", () => {
      refresh();
      if (onInput) onInput(input.value);
    });
    input.addEventListener("scroll", () => {
      content.style.transform = `translateX(${-input.scrollLeft}px)`;
    });

    attachVarTokenHoverAndClick(input, backdrop);

    wrap.appendChild(backdrop);
    wrap.appendChild(input);
    refresh();
    return { wrap, input, backdrop, content, refresh };
  }

  function ensureTabParams(tab) {
    if (!tab) return [];
    if (!Array.isArray(tab.params)) {
      const fromItem = normalizeKeyValueList(tab.item?.queryParams);
      if (fromItem.length) {
        tab.params = fromItem.map((r) => ({
          enabled: r.disabled ? false : r.enabled !== false,
          key: String(r.key ?? ""),
          value: String(r.value ?? ""),
        }));
      } else {
        tab.params = bodyEngine.parseQueryParamsFromUrl(tab.url || "");
      }
    }
    return tab.params;
  }

  function updateParamsCount(tab) {
    if (!els.paramsCount) return;
    const params = ensureTabParams(tab);
    const activeCount = params.filter(
      (p) => p.enabled !== false && (String(p.key || "").trim() || String(p.value || "").trim())
    ).length;
    els.paramsCount.textContent = activeCount ? `(${activeCount})` : "";
  }

  let isSyncingParams = false;

  function syncUrlFromParams(tab) {
    if (!tab || isSyncingParams) return;
    isSyncingParams = true;
    try {
      const params = ensureTabParams(tab);
      const nextUrl = bodyEngine.buildUrlWithQueryParams(els.reqUrl.value || tab.url || "", params);
      els.reqUrl.value = nextUrl;
      tab.url = nextUrl;
      updateUrlHighlight();
      updateParamsCount(tab);
    } finally {
      isSyncingParams = false;
    }
  }

  function syncParamsFromUrl(tab) {
    if (!tab || isSyncingParams) return;
    isSyncingParams = true;
    try {
      const parsed = bodyEngine.parseQueryParamsFromUrl(els.reqUrl.value || "");
      const existing = ensureTabParams(tab);
      const disabledRows = existing.filter((p) => p.enabled === false);
      const emptyRows = existing.filter(
        (p) => p.enabled !== false && !String(p.key || "").length && !String(p.value || "").length
      );
      tab.params = [...parsed, ...disabledRows, ...(parsed.length || disabledRows.length ? [] : emptyRows)];
      renderParamsRows(tab);
    } finally {
      isSyncingParams = false;
    }
  }

  function renderParamsRows(tab) {
    if (!els.paramsTable) return;
    const params = ensureTabParams(tab);
    els.paramsTable.innerHTML = "";
    if (!params.length) {
      params.push({ enabled: true, key: "", value: "" });
    }
    params.forEach((row, idx) => {
      const el = document.createElement("div");
      el.className = "body-kv-row";

      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "body-kv-check";
      check.checked = row.enabled !== false;
      check.addEventListener("change", () => {
        row.enabled = check.checked;
        syncUrlFromParams(tab);
      });

      const keyField = createVarHighlightInput({
        placeholder: "Key",
        value: row.key || "",
        onInput: (val) => {
          row.key = val;
          syncUrlFromParams(tab);
        },
      });

      const valField = createVarHighlightInput({
        placeholder: "Value",
        value: row.value || "",
        onInput: (val) => {
          row.value = val;
          syncUrlFromParams(tab);
        },
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-ghost btn-xs";
      delBtn.title = "Remove param";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        params.splice(idx, 1);
        renderParamsRows(tab);
        syncUrlFromParams(tab);
      });

      el.appendChild(check);
      el.appendChild(keyField.wrap);
      el.appendChild(valField.wrap);
      el.appendChild(delBtn);
      els.paramsTable.appendChild(el);
    });
    updateParamsCount(tab);
  }

  function formatBytes(n) {
    if (!Number.isFinite(n)) return "0 B";
    return n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
  }

  function renderFormDataRows(body) {
    els.bodyFormdataRows.innerHTML = "";
    if (!body.formData.length) {
      body.formData.push({ enabled: true, key: "", type: "text", value: "", file: null });
    }
    body.formData.forEach((row, idx) => {
      const el = document.createElement("div");
      el.className = "body-kv-row";

      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "body-kv-check";
      check.checked = row.enabled !== false;
      check.addEventListener("change", () => {
        row.enabled = check.checked;
      });

      const keyField = createVarHighlightInput({
        placeholder: "Key",
        value: row.key || "",
        onInput: (val) => {
          row.key = val;
        },
      });

      const typeSelect = document.createElement("select");
      typeSelect.className = "select-input body-kv-type";
      typeSelect.innerHTML = `<option value="text">Text</option><option value="file">File</option>`;
      typeSelect.value = row.type === "file" ? "file" : "text";
      typeSelect.addEventListener("change", () => {
        row.type = typeSelect.value;
        renderFormDataRows(body);
      });

      el.appendChild(check);
      el.appendChild(keyField.wrap);
      el.appendChild(typeSelect);

      if (row.type === "file") {
        const fileWrap = document.createElement("div");
        fileWrap.className = "body-kv-file-wrap";

        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.className = "hidden";

        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "btn btn-ghost btn-xs";
        pickBtn.textContent = row.file ? "Change" : "Select File";
        pickBtn.addEventListener("click", () => fileInput.click());

        const fileLabel = document.createElement("span");
        fileLabel.className = "body-kv-file-name";
        fileLabel.textContent = row.file
          ? `${row.file.name} (${formatBytes(row.file.size)})`
          : "No file selected";

        fileInput.addEventListener("change", async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          const buf = await file.arrayBuffer();
          row.file = {
            name: file.name,
            type: file.type || "application/octet-stream",
            size: file.size,
            bytes: new Uint8Array(buf),
          };
          renderFormDataRows(body);
        });

        fileWrap.appendChild(fileInput);
        fileWrap.appendChild(pickBtn);
        fileWrap.appendChild(fileLabel);
        el.appendChild(fileWrap);
      } else {
        const valField = createVarHighlightInput({
          placeholder: "Value",
          value: row.value || "",
          onInput: (val) => {
            row.value = val;
          },
        });
        el.appendChild(valField.wrap);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-ghost btn-xs";
      delBtn.title = "Remove row";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        body.formData.splice(idx, 1);
        renderFormDataRows(body);
      });
      el.appendChild(delBtn);

      els.bodyFormdataRows.appendChild(el);
    });
  }

  function renderUrlencodedRows(body) {
    els.bodyUrlencodedRows.innerHTML = "";
    if (!body.urlencoded.length) {
      body.urlencoded.push({ enabled: true, key: "", value: "" });
    }
    body.urlencoded.forEach((row, idx) => {
      const el = document.createElement("div");
      el.className = "body-kv-row";

      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "body-kv-check";
      check.checked = row.enabled !== false;
      check.addEventListener("change", () => {
        row.enabled = check.checked;
      });

      const keyField = createVarHighlightInput({
        placeholder: "Key",
        value: row.key || "",
        onInput: (val) => {
          row.key = val;
        },
      });

      const valField = createVarHighlightInput({
        placeholder: "Value",
        value: row.value || "",
        onInput: (val) => {
          row.value = val;
        },
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-ghost btn-xs";
      delBtn.title = "Remove row";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        body.urlencoded.splice(idx, 1);
        renderUrlencodedRows(body);
      });

      el.appendChild(check);
      el.appendChild(keyField.wrap);
      el.appendChild(valField.wrap);
      el.appendChild(delBtn);
      els.bodyUrlencodedRows.appendChild(el);
    });
  }

  function renderBinaryInfo(body) {
    if (body.binary) {
      els.bodyBinaryInfo.textContent = `${body.binary.name} (${formatBytes(body.binary.size)}, ${body.binary.type})`;
      els.bodyBinaryClearBtn.classList.remove("hidden");
    } else {
      els.bodyBinaryInfo.textContent = "No file selected";
      els.bodyBinaryClearBtn.classList.add("hidden");
    }
  }

  function renderBodyEditor(body) {
    const mode = body.mode || "none";
    document.querySelectorAll('input[name="body-mode"]').forEach((radio) => {
      radio.checked = radio.value === mode;
    });

    for (const m of bodyEngine.BODY_MODES) {
      const pane = document.getElementById(`body-pane-${m}`);
      if (pane) pane.classList.toggle("hidden", m !== mode);
    }

    els.bodyRawControls.classList.toggle("hidden", mode !== "raw");
    els.bodyDot.classList.toggle("hidden", mode === "none");

    els.bodyRawFormat.value = body.rawFormat || "json";
    els.reqBody.value = body.raw || "";
    updateRawHighlight();

    renderFormDataRows(body);
    renderUrlencodedRows(body);
    renderBinaryInfo(body);

    els.bodyGqlQuery.value = body.graphql?.query || "";
    els.bodyGqlVars.value = body.graphql?.variables || "";
    updateGqlVarsHighlight();
  }

  function renderKeyValueTable(container, rows, emptyMessage) {
    if (!rows.length) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
      return;
    }
    container.innerHTML = rows
      .map(
        (r) =>
          `<div class="kv-row"><div class="kv-key">${escapeHtml(r.key)}</div><div class="kv-val">${escapeHtml(r.value)}</div></div>`
      )
      .join("");
  }

  function renderResponseCookies(cookies) {
    els.resCookiesCount.textContent = cookies.length ? `(${cookies.length})` : "";
    if (!cookies.length) {
      els.resCookiesTable.innerHTML = `<div class="empty-state">No cookies received in this response.</div>`;
      return;
    }
    const rowsHtml = cookies
      .map(
        (c) => `
          <tr>
            <td class="cookie-name">${escapeHtml(c.name)}</td>
            <td class="cookie-value">${escapeHtml(c.value)}</td>
            <td>${escapeHtml(c.domain)}</td>
            <td>${escapeHtml(c.path)}</td>
            <td>${escapeHtml(c.expires)}</td>
            <td class="cookie-flag">${c.httpOnly ? "true" : "false"}</td>
            <td class="cookie-flag">${c.secure ? "true" : "false"}</td>
          </tr>
        `
      )
      .join("");

    els.resCookiesTable.innerHTML = `
      <table class="cookies-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Value</th>
            <th>Domain</th>
            <th>Path</th>
            <th>Expires</th>
            <th>HttpOnly</th>
            <th>Secure</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  function setCheckState(iconEl, detailEl, helpEl, stateKind, symbol, message, showHelp) {
    iconEl.className = `check-icon status-${stateKind}`;
    iconEl.textContent = symbol;
    detailEl.textContent = message;
    helpEl.classList.toggle("hidden", !showHelp);
  }

  function showWelcomeScreen() {
    els.welcomeScreen.classList.remove("hidden");
    els.appShell.classList.add("hidden");
  }

  function persistLocalState() {
    if (!localStore) return;
    state.localData.environments = state.environments;
    state.localData.preferOffline = state.isOfflineMode;
    localStore.saveLocalData(state.localData);
    updateSyncButtonVisibility();
  }

  function updateSyncButtonVisibility() {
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

  function updateLocalWorkspaceUi() {
    const isLocalWs = state.selectedWorkspaceId === LOCAL_WORKSPACE_ID;
    if (els.newLocalColBtn) {
      els.newLocalColBtn.classList.toggle("hidden", !isLocalWs);
    }
  }

  function enterOfflineMode() {
    state.isOfflineMode = true;
    persistLocalState();
    updateAuthActionButtons();
    showAppScreen();
    if (!state.isLoggedIn) {
      setCliStatus("ok", "Local Mode (Offline)");
    }
    loadLocalWorkspace();
  }

  function loadLocalWorkspace() {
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

  function updateAuthActionButtons() {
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

  function clearCloudAccountState() {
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

  function showAppScreen() {
    els.welcomeScreen.classList.add("hidden");
    els.appShell.classList.remove("hidden");
  }

  function showWelcomeScreen() {
    els.appShell.classList.add("hidden");
    els.welcomeScreen.classList.remove("hidden");
  }

  async function runPrecheck({ autoEnter = false } = {}) {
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

  function getWorkspaceIconSvg(type) {
    if (type === "team" || type === "public") {
      return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="6" cy="5.5" r="2.2" stroke="currentColor" stroke-width="1.3"/><path d="M2 13c.4-2.1 2-3.2 4-3.2s3.6 1.1 4 3.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="11.2" cy="6.2" r="1.7" stroke="currentColor" stroke-width="1.2"/><path d="M11.5 9.8c1.3.2 2.3 1 2.6 2.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
    }
    if (type === "local") {
      return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2" y="3" width="12" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 14h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
    }
    return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  }

  function syncWorkspaceSwitcherLabel() {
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

  function renderWorkspacePopoverList(filterText = "") {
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

  function closeWorkspacePopover() {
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

  async function loadWorkspaces({ forceRefresh = false } = {}) {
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

  function scheduleCollectionPrefetch(collections) {
    if (!Array.isArray(collections) || !collections.length) return;
    // Gently prefetch the first 3 uncached cloud collections so expanding them feels instant.
    const candidates = collections.filter((c) => c && c.id && !c.isLocal).slice(0, 3);
    for (const col of candidates) {
      const cached = cloudCache.collectionDetails[col.id];
      if (cached && cloudCacheMod && cloudCacheMod.isFresh(cached)) continue;
      prefetchQueue.enqueue(`col:${col.id}`, () =>
        ensureCollectionLoaded(col.id, { background: true })
      );
    }
  }

  function hydrateCollectionDetailsFromCache(collections) {
    for (const col of collections || []) {
      if (!col || !col.id || col.isLocal) continue;
      if (!state.collectionDetails.has(col.id)) {
        const cached = cloudCache.collectionDetails[col.id];
        if (cached && cached.data) {
          state.collectionDetails.set(col.id, cached.data);
        }
      }
    }
  }

  async function loadCollections(workspaceId, { forceRefresh = false } = {}) {
    loadCloudEnvironments(workspaceId, { forceRefresh });

    if (workspaceId === LOCAL_WORKSPACE_ID) {
      const localCols = state.localData.collections || [];
      state.collections = localCols;
      for (const col of localCols) {
        state.collectionDetails.set(col.id, col);
      }
      els.collectionCount.textContent = String(localCols.length);
      if (!localCols.length) {
        els.collectionTree.innerHTML = `<div class="empty-state">No local collections yet. Click <strong>+ New</strong> or <strong>Save Local</strong> to save requests offline.</div>`;
        return;
      }
      renderTree();
      return;
    }

    const cacheEntry = cloudCache.collectionsByWorkspace[workspaceId];
    const cachedList =
      state.collectionsByWorkspace.get(workspaceId) ||
      (cacheEntry && Array.isArray(cacheEntry.data) ? cacheEntry.data : null);

    if (cachedList) {
      // Always render cached collections immediately (no blank flash even on Refresh!)
      state.collectionsByWorkspace.set(workspaceId, cachedList);
      hydrateCollectionDetailsFromCache(cachedList);
      state.collections = cachedList;
      els.collectionCount.textContent = String(cachedList.length);
      renderTree();

      if (!forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
        scheduleCollectionPrefetch(cachedList);
        return;
      }
    } else {
      state.collections = [];
      els.collectionCount.textContent = "…";
      els.collectionTree.innerHTML = `<div class="empty-state sync-loading-state">${CLOUD_SYNCING_SVG}<span>Syncing collections from Postman Cloud...</span></div>`;
    }

    if (els.refreshBtn) els.refreshBtn.classList.add("is-syncing");

    try {
      const collections = await inFlight.run(`collections:${workspaceId}`, () =>
        invoke("list_collections", { workspaceId })
      );
      state.collectionsByWorkspace.set(workspaceId, collections);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, workspaceId, collections, 25);
        persistCloudCache();
      }
      hydrateCollectionDetailsFromCache(collections);

      if (state.selectedWorkspaceId !== workspaceId) return;

      state.collections = collections;
      els.collectionCount.textContent = String(collections.length);

      if (!collections.length) {
        els.collectionTree.innerHTML = `<div class="empty-state">No collections in this workspace.</div>`;
        return;
      }

      renderTree();
      scheduleCollectionPrefetch(collections);

      // If user clicked Refresh, also revalidate any currently expanded collections in the background
      if (forceRefresh) {
        for (const col of collections) {
          if (state.expandedIds.has(col.id)) {
            prefetchQueue.enqueue(
              `col:${col.id}:refresh`,
              () => ensureCollectionLoaded(col.id, { forceRefresh: true, background: true }),
              { highPriority: true }
            );
          }
        }
      }
    } catch (err) {
      if (!cachedList && state.selectedWorkspaceId === workspaceId) {
        els.collectionCount.textContent = "0";
        els.collectionTree.innerHTML = `<div class="empty-state">Error loading collections: ${escapeHtml(err)}</div>`;
      }
    } finally {
      if (els.refreshBtn) els.refreshBtn.classList.remove("is-syncing");
    }
  }

  async function ensureCollectionLoaded(collectionId, { forceRefresh = false, background = false } = {}) {
    if (!collectionId) return;

    // Local collections are already in memory
    const inMem = state.collectionDetails.get(collectionId);
    if (inMem && inMem.isLocal) return;

    const cacheEntry = cloudCache.collectionDetails[collectionId];
    let existing = inMem;
    if (!existing && cacheEntry && cacheEntry.data) {
      existing = cacheEntry.data;
      state.collectionDetails.set(collectionId, existing);
      if (!background) {
        renderTree();
      }
    }

    const hasValidData = Boolean(existing && !existing.loading && !existing.error);

    if (hasValidData && !forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
      return;
    }

    if (hasValidData) {
      // Stale-While-Revalidate: keep existing requests visible & clickable while refreshing!
      state.revalidatingIds.add(collectionId);
      if (!background) renderTree();
    } else if (!background) {
      state.collectionDetails.set(collectionId, { loading: true });
      renderTree();
    }

    try {
      const detail = await inFlight.run(`collection:${collectionId}`, () =>
        invoke("get_collection", { collectionId })
      );
      state.collectionDetails.set(collectionId, detail);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.collectionDetails, collectionId, detail);
        persistCloudCache();
      }
      state.revalidatingIds.delete(collectionId);
      renderTree();
      refreshAllVarHighlights();
      const activeTab = getActiveTab();
      if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
        renderCollectionConfigView(collectionId);
      } else if (activeTab && activeTab.collectionId === collectionId) {
        updateRequestAuthIndicator(activeTab);
        renderRequestAuthTab(activeTab);
      }
    } catch (err) {
      state.revalidatingIds.delete(collectionId);
      if (!hasValidData && !background) {
        state.collectionDetails.set(collectionId, { error: String(err) });
      }
      renderTree();
    }
  }

  function renderEnvSelect() {
    if (!els.envSelect) return;
    const prev = state.activeEnvKey;
    els.envSelect.innerHTML = "";

    if (state.cloudEnvironments.length > 0) {
      const cloudGroup = document.createElement("optgroup");
      cloudGroup.label = "Cloud Environments";
      for (const env of state.cloudEnvironments) {
        const opt = document.createElement("option");
        opt.value = `cloud:${env.id}`;
        opt.textContent = `☁ ${env.name}`;
        cloudGroup.appendChild(opt);
      }
      els.envSelect.appendChild(cloudGroup);
    }

    const localGroup = document.createElement("optgroup");
    localGroup.label = "Local Environments";
    for (const [key, env] of Object.entries(state.environments)) {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = env.name;
      localGroup.appendChild(opt);
    }
    els.envSelect.appendChild(localGroup);

    const hasPrev = Array.from(els.envSelect.options).some((o) => o.value === prev);
    state.activeEnvKey = hasPrev ? prev : "default";
    els.envSelect.value = state.activeEnvKey;
  }

  async function loadCloudEnvironments(workspaceId, { forceRefresh = false } = {}) {
    if (!invoke || !workspaceId || workspaceId === LOCAL_WORKSPACE_ID) {
      state.cloudEnvironments = [];
      renderEnvSelect();
      renderEnvVars();
      return;
    }

    const cacheEntry = cloudCache.envsByWorkspace[workspaceId];
    const cachedEnvs =
      state.cloudEnvsByWorkspace.get(workspaceId) ||
      (cacheEntry && Array.isArray(cacheEntry.data) ? cacheEntry.data : null);

    if (cachedEnvs) {
      state.cloudEnvsByWorkspace.set(workspaceId, cachedEnvs);
      if (state.selectedWorkspaceId === workspaceId) {
        state.cloudEnvironments = cachedEnvs;
        renderEnvSelect();
        renderEnvVars();
      }
      if (!forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
        return;
      }
    }

    try {
      const envs = await inFlight.run(`envs:${workspaceId}`, () =>
        invoke("list_environments", { workspaceId })
      );
      const list = Array.isArray(envs) ? envs : [];
      state.cloudEnvsByWorkspace.set(workspaceId, list);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.envsByWorkspace, workspaceId, list, 25);
        persistCloudCache();
      }
      if (state.selectedWorkspaceId === workspaceId) {
        state.cloudEnvironments = list;
        renderEnvSelect();
        if (state.activeEnvKey.startsWith("cloud:")) {
          await ensureCloudEnvLoaded(state.activeEnvKey.slice(6), { forceRefresh });
        } else {
          renderEnvVars();
        }
      }
    } catch {
      if (!cachedEnvs && state.selectedWorkspaceId === workspaceId) {
        state.cloudEnvironments = [];
        renderEnvSelect();
      }
    }
  }

  async function ensureCloudEnvLoaded(envId, { forceRefresh = false } = {}) {
    if (!invoke || !envId) return;
    const cacheEntry = cloudCache.envDetails[envId];
    if (!state.cloudEnvDetails.has(envId) && cacheEntry && cacheEntry.data) {
      state.cloudEnvDetails.set(envId, cacheEntry.data);
      renderEnvVars();
    }
    if (!forceRefresh && state.cloudEnvDetails.has(envId) && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
      renderEnvVars();
      return;
    }
    if (cloudEnvSyncTimers.has(envId) || cloudEnvSyncInFlight.has(envId)) {
      renderEnvVars();
      return;
    }
    const summary = state.cloudEnvironments.find((e) => e.id === envId);
    try {
      const detail = await inFlight.run(`env:${envId}`, () =>
        invoke("get_environment", { environmentId: envId })
      );
      const vars =
        engine && engine.normalizeVariablesMap
          ? engine.normalizeVariablesMap(detail?.values ?? detail?.variables)
          : {};
      const entry = {
        id: envId,
        name: detail?.name || summary?.name || "Cloud Environment",
        vars,
        isCloud: true,
      };
      state.cloudEnvDetails.set(envId, entry);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.envDetails, envId, entry);
        persistCloudCache();
      }
    } catch {
      if (!state.cloudEnvDetails.has(envId)) {
        state.cloudEnvDetails.set(envId, {
          id: envId,
          name: summary?.name || "Cloud Environment",
          vars: {},
          isCloud: true,
        });
      }
    }
    renderEnvVars();
  }

  const CLOUD_SYNCED_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9"/><path d="m9 15 2 2 4-4"/></svg>`;
  const CLOUD_SYNCING_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

  function renderCloudSyncedIcon(title = "Synced to Postman Cloud") {
    return `<span class="cloud-synced-icon" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${CLOUD_SYNCED_SVG}</span>`;
  }

  function renderCloudSyncingIcon(title = "Syncing with Postman Cloud...") {
    return `<span class="cloud-syncing-icon" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${CLOUD_SYNCING_SVG}</span>`;
  }

  function itemMatchesFilter(item, query) {
    if (!query) return true;
    if ((item.name || "").toLowerCase().includes(query)) return true;
    if ((item.url || "").toLowerCase().includes(query)) return true;
    if (Array.isArray(item.items)) {
      return item.items.some((child) => itemMatchesFilter(child, query));
    }
    return false;
  }

  function renderItems(items, pathParts, query, collectionId = null) {
    const frag = document.createDocumentFragment();
    for (const item of items || []) {
      if (!itemMatchesFilter(item, query)) continue;

      const isFolder = item.$kind === "folder" || (Array.isArray(item.items) && item.items.length > 0 && !item.method);
      const node = document.createElement("div");
      node.className = "tree-node";

      if (isFolder) {
        const expanded = state.expandedIds.has(item.id) || Boolean(query);
        const row = document.createElement("div");
        row.className = "tree-row";
        row.innerHTML = `<span class="tree-caret">${expanded ? "▾" : "▸"}</span><span class="tree-label">${escapeHtml(item.name || "Folder")}</span>`;
        row.addEventListener("click", () => {
          if (state.expandedIds.has(item.id)) {
            state.expandedIds.delete(item.id);
          } else {
            state.expandedIds.add(item.id);
          }
          renderTree();
        });
        node.appendChild(row);

        if (expanded) {
          const children = document.createElement("div");
          children.className = "tree-children";
          children.appendChild(renderItems(item.items, [...pathParts, item.name], query, collectionId));
          node.appendChild(children);
        }
      } else {
        const method = (item.method || "GET").toUpperCase();
        const row = document.createElement("div");
        row.className = `tree-row${state.selectedRequestId === item.id ? " selected" : ""}`;
        const syncIcon = item.isLocal
          ? `<span class="local-badge" title="Stored locally">Local</span>`
          : item.id
            ? renderCloudSyncedIcon("API synced to Postman Cloud")
            : "";
        const reqMoreBtnHtml = `<button type="button" class="tree-vars-btn tree-more-btn" title="More request actions (⋯)" aria-haspopup="menu">⋯</button>`;
        const reqLabel = item.name || "Untitled Request";
        row.innerHTML = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span><span class="tree-label" title="${escapeHtml(reqLabel)}">${escapeHtml(reqLabel)}</span>${reqMoreBtnHtml}${syncIcon}`;
        const reqMoreBtn = row.querySelector(".tree-more-btn");
        if (reqMoreBtn) {
          reqMoreBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const rect = reqMoreBtn.getBoundingClientRect();
            openRequestContextMenu(collectionId, item.id, reqLabel, pathParts, rect.right, rect.bottom + 4);
          });
        }
        row.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openRequestContextMenu(collectionId, item.id, reqLabel, pathParts, e.clientX, e.clientY);
        });
        row.addEventListener("click", () => {
          selectRequest(item, pathParts, collectionId);
        });
        node.appendChild(row);
      }

      frag.appendChild(node);
    }
    return frag;
  }

  function renderTree() {
    const query = state.filterText.trim().toLowerCase();
    els.collectionTree.innerHTML = "";

    if (!state.collections.length) {
      els.collectionTree.innerHTML = `<div class="empty-state">No collections in this workspace.</div>`;
      return;
    }

    for (const col of state.collections) {
      const detail = state.collectionDetails.get(col.id);
      const childMatch = Boolean(
        query && detail && Array.isArray(detail.items) && detail.items.some((i) => itemMatchesFilter(i, query))
      );
      if (query) {
        const nameMatch = col.name.toLowerCase().includes(query);
        if (!nameMatch && !childMatch) continue;
      }

      const expanded = state.expandedIds.has(col.id) || childMatch;
      const node = document.createElement("div");
      node.className = "tree-node";

      const row = document.createElement("div");
      const isSelectedCol = state.activeTabId === `col-config:${col.id}`;
      row.className = `tree-row${isSelectedCol ? " selected" : ""}`;
      const isSyncing = Boolean((detail && detail.loading) || state.revalidatingIds.has(col.id));
      const isSynced = Boolean(col.id) && !col.isLocal && !isSyncing && !(detail && detail.error);
      const syncIcon = col.isLocal
        ? `<span class="local-badge" title="Stored locally">Local</span>`
        : isSyncing
          ? renderCloudSyncingIcon("Syncing collection from Postman Cloud...")
          : isSynced
            ? renderCloudSyncedIcon("Collection synced to Postman Cloud")
            : "";
      const moreBtnHtml = `<button type="button" class="tree-vars-btn tree-more-btn" title="More collection actions (⋯)" aria-haspopup="menu">⋯</button>`;
      row.innerHTML = `<span class="tree-caret" title="${expanded ? "Collapse" : "Expand"}">${expanded ? "▾" : "▸"}</span><span class="tree-label" title="${escapeHtml(col.name)}"><strong>${escapeHtml(col.name)}</strong></span>${moreBtnHtml}${syncIcon}`;
      const caretEl = row.querySelector(".tree-caret");
      if (caretEl) {
        caretEl.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (state.expandedIds.has(col.id)) {
            state.expandedIds.delete(col.id);
            renderTree();
          } else {
            state.expandedIds.add(col.id);
            renderTree();
            await ensureCollectionLoaded(col.id);
          }
        });
      }
      const moreBtn = row.querySelector(".tree-more-btn");
      if (moreBtn) {
        moreBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const rect = moreBtn.getBoundingClientRect();
          openCollectionContextMenu(col.id, rect.right, rect.bottom + 4);
        });
      }
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openCollectionContextMenu(col.id, e.clientX, e.clientY);
      });
      if (!col.isLocal && col.id) {
        row.addEventListener("mouseenter", () => {
          const cached = cloudCache.collectionDetails[col.id];
          if (cached && cloudCacheMod && cloudCacheMod.isFresh(cached)) return;
          prefetchQueue.enqueue(
            `col:${col.id}`,
            () => ensureCollectionLoaded(col.id, { background: true }),
            { highPriority: true }
          );
        });
      }
      row.addEventListener("click", async () => {
        if (!state.expandedIds.has(col.id)) {
          state.expandedIds.add(col.id);
        }
        await openCollectionConfigTab(col.id);
      });
      node.appendChild(row);

      if (expanded) {
        const children = document.createElement("div");
        children.className = "tree-children";
        if (!detail || detail.loading) {
          children.innerHTML = `<div class="empty-state sync-loading-state">${CLOUD_SYNCING_SVG}<span>Syncing collection...</span></div>`;
        } else if (detail.error) {
          children.innerHTML = `<div class="empty-state">Error: ${escapeHtml(detail.error)}</div>`;
        } else if (!detail.items || !detail.items.length) {
          children.innerHTML = `<div class="empty-state">Empty collection</div>`;
        } else {
          children.appendChild(renderItems(detail.items, [col.name], query, col.id));
        }
        node.appendChild(children);
      }

      els.collectionTree.appendChild(node);
    }
  }

  function renderOpenTabs() {
    els.openTabs.innerHTML = "";
    for (const tab of state.openTabs) {
      const el = document.createElement("div");
      const dirty = tabDirty ? tabDirty.isTabDirty(tab) : false;
      el.className = `req-tab${tab.id === state.activeTabId ? " active" : ""}${dirty ? " is-dirty" : ""}`;
      el.dataset.tabId = tab.id;
      if (tab.kind === "collection") {
        el.innerHTML = `<span class="req-tab-col-icon" title="Collection Config">C</span><span class="req-tab-name">${escapeHtml(tab.name)}</span><button class="req-tab-close" title="Close tab">×</button>`;
      } else if (tab.kind === "runner") {
        el.innerHTML = `<span class="req-tab-runner-icon" title="Collection Runner">▷</span><span class="req-tab-name">${escapeHtml(tab.name || "Runner")}</span><button class="req-tab-close" title="Close tab">×</button>`;
      } else {
        const syncIcon = tab.item ? renderCloudSyncedIcon("Synced to Postman Cloud") : "";
        el.innerHTML = `<span class="method-badge method-${escapeHtml(tab.method)}">${escapeHtml(tab.method)}</span><span class="req-tab-name">${escapeHtml(tab.name)}</span>${syncIcon}<button class="req-tab-close" title="${dirty ? "Unsaved changes — click to close" : "Close tab"}"><span class="req-tab-dirty-dot" aria-hidden="true"></span><span class="req-tab-close-x">×</span></button>`;
      }
      el.addEventListener("click", (e) => {
        if (e.target.closest(".req-tab-close")) {
          closeTab(tab.id);
          return;
        }
        activateTab(tab.id);
      });
      els.openTabs.appendChild(el);
    }
    const activeEl = els.openTabs.querySelector(".req-tab.active");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    updateSaveButtonDirtyState();
    updateTabsOverflowButton();
    if (els.tabsSwitcherPopover && !els.tabsSwitcherPopover.classList.contains("hidden")) {
      renderTabsSwitcher();
    }
  }

  let tabsSwitcherClosedCollapsed = false;
  let tabsSwitcherSelectedIdx = -1;

  function updateTabsOverflowButton() {
    if (!els.tabsOverflowBtn || !els.openTabs) return;
    const isOverflowing = els.openTabs.scrollWidth > els.openTabs.clientWidth + 1;
    const hasClosed = Array.isArray(state.recentlyClosedTabs) && state.recentlyClosedTabs.length > 0;
    const isOpen = els.tabsSwitcherPopover && !els.tabsSwitcherPopover.classList.contains("hidden");
    const shouldShow = isOverflowing || hasClosed || isOpen;
    els.tabsOverflowBtn.classList.toggle("hidden", !shouldShow);
  }

  function positionTabsSwitcher() {
    if (!els.tabsSwitcherPopover) return;
    const anchor =
      els.tabsOverflowBtn && !els.tabsOverflowBtn.classList.contains("hidden")
        ? els.tabsOverflowBtn
        : els.newTabBtn;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popWidth = 340;
    const margin = 12;
    const left = Math.max(margin, Math.min(rect.right - popWidth, window.innerWidth - popWidth - margin));
    const top = Math.min(rect.bottom + 6, window.innerHeight - 120);
    els.tabsSwitcherPopover.style.left = `${left}px`;
    els.tabsSwitcherPopover.style.top = `${top}px`;
  }

  function reopenClosedTab(closedEntry) {
    if (!closedEntry || !closedEntry.id) return;
    if (tabHistory) {
      state.recentlyClosedTabs = tabHistory.removeClosedTab(state.recentlyClosedTabs, closedEntry.id);
      tabHistory.saveRecentlyClosed(state.recentlyClosedTabs);
    } else {
      state.recentlyClosedTabs = state.recentlyClosedTabs.filter((t) => t.id !== closedEntry.id);
    }

    const existing = state.openTabs.find((t) => t.id === closedEntry.id);
    if (existing) {
      activateTab(existing.id);
      return;
    }

    const kind = closedEntry.kind || "request";
    if (kind === "collection" || kind === "runner") {
      state.openTabs.push({
        id: closedEntry.id,
        kind,
        name: closedEntry.name || (kind === "runner" ? "Runner" : "Collection"),
        collectionId: closedEntry.collectionId || null,
      });
      activateTab(closedEntry.id);
      return;
    }

    const restoredTab = {
      id: closedEntry.id,
      kind: "request",
      name: closedEntry.name || "Untitled Request",
      method: (closedEntry.method || "GET").toUpperCase(),
      url: closedEntry.url || "",
      path: closedEntry.path || "",
      collectionId: closedEntry.collectionId || null,
      item: closedEntry.item || null,
      params: Array.isArray(closedEntry.params) ? closedEntry.params : undefined,
      body: closedEntry.body || bodyEngine.createEmptyBodyState(),
      auth:
        closedEntry.auth ||
        (authEngine ? authEngine.createEmptyAuthState("noauth") : { type: "noauth", config: {} }),
      description: closedEntry.description || "",
      scripts: closedEntry.scripts || { beforeRequest: "", afterResponse: "" },
      savedSnapshot: typeof closedEntry.savedSnapshot === "string" ? closedEntry.savedSnapshot : null,
    };
    ensureTabParams(restoredTab);
    state.openTabs.push(restoredTab);
    activateTab(restoredTab.id);
  }

  function renderTabsSwitcherItem(tab, isClosed) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isActive = !isClosed && tab.id === state.activeTabId;
    const dirty = !isClosed && tabDirty ? tabDirty.isTabDirty(tab) : false;
    btn.className = `tabs-switcher-item${isActive ? " is-active" : ""}`;
    btn.dataset.tabId = tab.id;
    btn.dataset.isClosed = isClosed ? "1" : "0";

    let leadingHtml = "";
    if (tab.kind === "collection") {
      leadingHtml = `<span class="tabs-switcher-item-icon" title="Collection">C</span>`;
    } else if (tab.kind === "runner") {
      leadingHtml = `<span class="tabs-switcher-item-icon" title="Runner">▷</span>`;
    } else {
      const method = (tab.method || "GET").toUpperCase();
      leadingHtml = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>`;
    }

    const dirtyDotHtml = dirty ? `<span class="tabs-switcher-dirty-dot" title="Unsaved changes" aria-hidden="true"></span>` : "";
    btn.innerHTML = `${leadingHtml}<span class="tabs-switcher-item-name">${escapeHtml(tab.name || "Untitled Request")}</span>${dirtyDotHtml}`;

    btn.addEventListener("click", () => {
      closeTabsSwitcher();
      if (isClosed) {
        reopenClosedTab(tab);
      } else {
        activateTab(tab.id);
      }
    });
    return btn;
  }

  function renderTabsSwitcher() {
    if (!els.tabsSwitcherPopover || !els.tabsSwitcherOpenList) return;
    const query = els.tabsSwitcherSearch ? els.tabsSwitcherSearch.value : "";
    const filteredOpen = tabHistory ? tabHistory.filterTabs(state.openTabs, query) : state.openTabs;
    const filteredClosed = tabHistory
      ? tabHistory.filterTabs(state.recentlyClosedTabs, query)
      : state.recentlyClosedTabs;

    els.tabsSwitcherOpenList.innerHTML = "";
    for (const tab of filteredOpen) {
      els.tabsSwitcherOpenList.appendChild(renderTabsSwitcherItem(tab, false));
    }

    if (els.tabsSwitcherClosedSection && els.tabsSwitcherClosedList && els.tabsSwitcherClosedToggle) {
      if (filteredClosed.length > 0) {
        els.tabsSwitcherClosedSection.classList.remove("hidden");
        const collapsed = tabsSwitcherClosedCollapsed && !query.trim();
        els.tabsSwitcherClosedToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
        els.tabsSwitcherClosedList.classList.toggle("collapsed", collapsed);
        els.tabsSwitcherClosedList.innerHTML = "";
        for (const tab of filteredClosed) {
          els.tabsSwitcherClosedList.appendChild(renderTabsSwitcherItem(tab, true));
        }
      } else {
        els.tabsSwitcherClosedSection.classList.add("hidden");
        els.tabsSwitcherClosedList.innerHTML = "";
      }
    }

    if (els.tabsSwitcherEmpty) {
      const isEmpty = filteredOpen.length === 0 && filteredClosed.length === 0;
      els.tabsSwitcherEmpty.classList.toggle("hidden", !isEmpty);
    }

    tabsSwitcherSelectedIdx = -1;
  }

  function openTabsSwitcher() {
    if (!els.tabsSwitcherPopover) return;
    if (els.tabsSwitcherSearch) els.tabsSwitcherSearch.value = "";
    els.tabsSwitcherPopover.classList.remove("hidden");
    if (els.tabsOverflowBtn) {
      els.tabsOverflowBtn.classList.remove("hidden");
      els.tabsOverflowBtn.classList.add("active");
      els.tabsOverflowBtn.setAttribute("aria-expanded", "true");
    }
    positionTabsSwitcher();
    renderTabsSwitcher();
    if (els.tabsSwitcherSearch) {
      els.tabsSwitcherSearch.focus();
    }
  }

  function closeTabsSwitcher() {
    if (!els.tabsSwitcherPopover || els.tabsSwitcherPopover.classList.contains("hidden")) return;
    els.tabsSwitcherPopover.classList.add("hidden");
    if (els.tabsOverflowBtn) {
      els.tabsOverflowBtn.classList.remove("active");
      els.tabsOverflowBtn.setAttribute("aria-expanded", "false");
    }
    updateTabsOverflowButton();
  }

  function toggleTabsSwitcher() {
    if (!els.tabsSwitcherPopover) return;
    if (els.tabsSwitcherPopover.classList.contains("hidden")) {
      openTabsSwitcher();
    } else {
      closeTabsSwitcher();
    }
  }

  (function bindTabsSwitcher() {
    if (!els.tabsSwitcherPopover) return;
    const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
    if (els.tabsSwitcherShortcut) {
      els.tabsSwitcherShortcut.textContent = isMac ? "⇧⌘A" : "Ctrl+Shift+A";
    }
    if (els.tabsOverflowBtn) {
      els.tabsOverflowBtn.title = isMac
        ? "Search tabs & recently closed (⇧⌘A)"
        : "Search tabs & recently closed (Ctrl+Shift+A)";
      els.tabsOverflowBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleTabsSwitcher();
      });
    }
    if (els.tabsSwitcherSearch) {
      els.tabsSwitcherSearch.addEventListener("input", () => {
        renderTabsSwitcher();
      });
      els.tabsSwitcherSearch.addEventListener("keydown", (e) => {
        const items = Array.from(
          els.tabsSwitcherPopover.querySelectorAll(
            ".tabs-switcher-open-list .tabs-switcher-item, #tabs-switcher-open-list .tabs-switcher-item, #tabs-switcher-closed-list:not(.collapsed) .tabs-switcher-item"
          )
        );
        if (e.key === "Escape") {
          e.preventDefault();
          closeTabsSwitcher();
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (!items.length) return;
          tabsSwitcherSelectedIdx = (tabsSwitcherSelectedIdx + 1) % items.length;
          items.forEach((el, i) => el.classList.toggle("is-selected", i === tabsSwitcherSelectedIdx));
          items[tabsSwitcherSelectedIdx].scrollIntoView({ block: "nearest" });
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          if (!items.length) return;
          tabsSwitcherSelectedIdx = tabsSwitcherSelectedIdx <= 0 ? items.length - 1 : tabsSwitcherSelectedIdx - 1;
          items.forEach((el, i) => el.classList.toggle("is-selected", i === tabsSwitcherSelectedIdx));
          items[tabsSwitcherSelectedIdx].scrollIntoView({ block: "nearest" });
          return;
        }
        if (e.key === "Enter") {
          const target = items[tabsSwitcherSelectedIdx] || items[0];
          if (target) {
            e.preventDefault();
            target.click();
          }
        }
      });
    }
    if (els.tabsSwitcherClosedToggle) {
      els.tabsSwitcherClosedToggle.addEventListener("click", () => {
        tabsSwitcherClosedCollapsed = !tabsSwitcherClosedCollapsed;
        renderTabsSwitcher();
      });
    }
    document.addEventListener("mousedown", (e) => {
      if (els.tabsSwitcherPopover.classList.contains("hidden")) return;
      if (els.tabsSwitcherPopover.contains(e.target)) return;
      if (els.tabsOverflowBtn && els.tabsOverflowBtn.contains(e.target)) return;
      closeTabsSwitcher();
    });
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        toggleTabsSwitcher();
      } else if (e.key === "Escape" && !els.tabsSwitcherPopover.classList.contains("hidden")) {
        closeTabsSwitcher();
      }
    });
    window.addEventListener("resize", () => {
      updateTabsOverflowButton();
      if (!els.tabsSwitcherPopover.classList.contains("hidden")) {
        positionTabsSwitcher();
      }
    });
    if (typeof ResizeObserver !== "undefined" && els.openTabs) {
      const ro = new ResizeObserver(() => updateTabsOverflowButton());
      ro.observe(els.openTabs);
    }
  })();

  function updateSaveButtonDirtyState() {
    if (!els.saveLocalBtn) return;
    const active = getActiveTab();
    const dirty = active && tabDirty ? tabDirty.isTabDirty(active) : false;
    els.saveLocalBtn.classList.toggle("is-dirty", dirty);
  }

  function refreshTabDirtyState(tab) {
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

  function closeTab(tabId, options = {}) {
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

  function activateTab(tabId) {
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

  function openNewScratchTab() {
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

  function renderHistory() {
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

  function selectRequest(item, pathParts, collectionId = null) {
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

  function getActiveEnv() {
    if (state.activeEnvKey && state.activeEnvKey.startsWith("cloud:")) {
      const id = state.activeEnvKey.slice(6);
      const loaded = state.cloudEnvDetails.get(id);
      if (loaded) return loaded;
      const summary = state.cloudEnvironments.find((e) => e.id === id);
      return { id, name: summary?.name || "Cloud Environment", vars: {}, isCloud: true };
    }
    return state.environments[state.activeEnvKey] || state.environments.default;
  }

  const cloudEnvSyncTimers = new Map();
  const cloudEnvSyncInFlight = new Set();
  const cloudEnvSyncPending = new Map();
  const cloudColVarsSyncTimers = new Map();

  async function flushCloudEnvironmentSync(envId, workspaceId) {
    if (cloudEnvSyncInFlight.has(envId)) {
      cloudEnvSyncPending.set(envId, workspaceId);
      return;
    }
    cloudEnvSyncInFlight.add(envId);
    try {
      const latest = state.cloudEnvDetails.get(envId);
      if (!latest || !latest.isCloud) return;
      await invoke("update_environment", {
        payload: {
          workspaceId,
          environmentId: envId,
          environment: {
            name: latest.name || "Cloud Environment",
            vars: latest.vars || {},
          },
        },
      });
    } catch (err) {
      console.error("Failed to sync environment variables to Postman Cloud:", err);
      const envName = state.cloudEnvDetails.get(envId)?.name || "Cloud Environment";
      window.alert(`Failed to sync environment "${envName}" to Postman Cloud:\n${err}`);
    } finally {
      cloudEnvSyncInFlight.delete(envId);
      if (cloudEnvSyncPending.has(envId)) {
        const nextWs = cloudEnvSyncPending.get(envId);
        cloudEnvSyncPending.delete(envId);
        flushCloudEnvironmentSync(envId, nextWs);
      }
    }
  }

  function scheduleCloudEnvironmentSync(env) {
    if (!env || !env.isCloud || !env.id || !isCloudWorkspaceActive() || !invoke) return;
    const workspaceId = state.selectedWorkspaceId;
    const envId = env.id;
    state.cloudEnvDetails.set(envId, env);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.envDetails, envId, env);
      persistCloudCache();
    }
    const existing = cloudEnvSyncTimers.get(envId);
    if (existing) clearTimeout(existing);
    cloudEnvSyncTimers.set(
      envId,
      setTimeout(() => {
        cloudEnvSyncTimers.delete(envId);
        flushCloudEnvironmentSync(envId, workspaceId);
      }, 600)
    );
  }

  function scheduleCloudCollectionVarsSync(collectionId) {
    if (!collectionId || !isCloudWorkspaceActive() || !invoke) return;
    const detail = state.collectionDetails.get(collectionId);
    if (!detail || detail.isLocal) return;
    detail.variables = getCollectionVars(collectionId);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.collectionDetails, collectionId, detail);
      persistCloudCache();
    }
    const existing = cloudColVarsSyncTimers.get(collectionId);
    if (existing) clearTimeout(existing);
    cloudColVarsSyncTimers.set(
      collectionId,
      setTimeout(async () => {
        cloudColVarsSyncTimers.delete(collectionId);
        const latest = state.collectionDetails.get(collectionId);
        if (!latest || latest.isLocal) return;
        latest.variables = getCollectionVars(collectionId);
        await syncCloudCollectionUpdate(latest);
      }, 600)
    );
  }

  function renderEnvVars() {
    const env = getActiveEnv();
    const entries = Object.entries(env.vars);
    els.envVarsCount.textContent = String(entries.length);
    els.envPopoverName.textContent = env.name;

    if (!entries.length) {
      els.envVarsList.innerHTML = `<div class="empty-state">No variables set. Add one below or use <code>pm.environment.set(k, v)</code> in Scripts.</div>`;
      return;
    }

    els.envVarsList.innerHTML = "";
    for (const [k, v] of entries) {
      const row = document.createElement("div");
      row.className = "env-var-row";
      row.innerHTML = `<span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(String(v))}</span><button class="btn btn-ghost btn-xs" title="Delete variable">×</button>`;
      row.querySelector("button").addEventListener("click", () => {
        delete env.vars[k];
        persistLocalState();
        scheduleCloudEnvironmentSync(env);
        renderEnvVars();
        refreshAllVarHighlights();
      });
      els.envVarsList.appendChild(row);
    }
    refreshAllVarHighlights();
  }

  function persistCollectionVarOverrides() {
    try {
      localStorage.setItem("postman_lightweight_col_vars_v1", JSON.stringify(state.collectionVarOverrides));
    } catch {
      // ignore storage quota errors
    }
  }

  function getCollectionVars(collectionId) {
    if (!collectionId) return {};
    const detail = state.collectionDetails.get(collectionId);
    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    const rawVars = detail?.variables ?? detail?.variable ?? localCol?.variables ?? localCol?.variable;
    const base = engine && engine.normalizeVariablesMap ? engine.normalizeVariablesMap(rawVars) : {};
    const overrides = state.collectionVarOverrides[collectionId];
    if (!overrides || typeof overrides !== "object") return base;
    const merged = { ...base };
    for (const [k, v] of Object.entries(overrides)) {
      if (v === null) {
        delete merged[k];
      } else {
        merged[k] = String(v);
      }
    }
    return merged;
  }

  function setCollectionVar(collectionId, key, value) {
    if (!collectionId || !key) return;
    const k = String(key).trim();
    if (!k) return;
    if (!state.collectionVarOverrides[collectionId]) {
      state.collectionVarOverrides[collectionId] = {};
    }
    state.collectionVarOverrides[collectionId][k] = String(value ?? "");
    persistCollectionVarOverrides();

    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    if (localCol) {
      localCol.variables = getCollectionVars(collectionId);
      persistLocalState();
    } else {
      scheduleCloudCollectionVarsSync(collectionId);
    }
    if (state.activeColVarsId === collectionId) {
      renderCollectionVarsPopover(collectionId);
    }
    const activeTab = getActiveTab();
    if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
      renderCollectionVarsTab(collectionId);
      renderCollectionDocsPreview(collectionId);
    }
    renderTree();
    refreshAllVarHighlights();
  }

  function deleteCollectionVar(collectionId, key) {
    if (!collectionId || !key) return;
    if (!state.collectionVarOverrides[collectionId]) {
      state.collectionVarOverrides[collectionId] = {};
    }
    state.collectionVarOverrides[collectionId][key] = null;
    persistCollectionVarOverrides();

    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    if (localCol) {
      localCol.variables = getCollectionVars(collectionId);
      persistLocalState();
    } else {
      scheduleCloudCollectionVarsSync(collectionId);
    }
    if (state.activeColVarsId === collectionId) {
      renderCollectionVarsPopover(collectionId);
    }
    const activeTab = getActiveTab();
    if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
      renderCollectionVarsTab(collectionId);
      renderCollectionDocsPreview(collectionId);
    }
    renderTree();
    refreshAllVarHighlights();
  }

  function getActiveTabCollectionId() {
    const tab = getActiveTab();
    return tab?.collectionId || null;
  }

  function getEffectiveVariables(collectionId = getActiveTabCollectionId()) {
    const colVars = getCollectionVars(collectionId);
    const envVars = getActiveEnv().vars || {};
    if (engine && engine.resolveVariableScopes) {
      return engine.resolveVariableScopes(colVars, envVars);
    }
    const merged = { ...colVars, ...envVars };
    const details = {};
    for (const [k, v] of Object.entries(colVars)) {
      details[k] = { value: String(v), scope: "collection" };
    }
    for (const [k, v] of Object.entries(envVars)) {
      details[k] = { value: String(v), scope: "environment" };
    }
    return { merged, details };
  }

  function renderCollectionVarsPopover(collectionId) {
    if (!els.colVarsPopover || !collectionId) return;
    const colSummary = state.collections.find((c) => c.id === collectionId);
    const detail = state.collectionDetails.get(collectionId);
    els.colVarsPopoverName.textContent = detail?.name || colSummary?.name || "Collection";

    const vars = getCollectionVars(collectionId);
    const entries = Object.entries(vars);
    if (!entries.length) {
      els.colVarsList.innerHTML = `<div class="empty-state">No collection variables yet. Add one below (e.g. <code>HOST</code>).</div>`;
      return;
    }

    els.colVarsList.innerHTML = "";
    for (const [k, v] of entries) {
      const row = document.createElement("div");
      row.className = "env-var-row";
      row.innerHTML = `<span class="kv-key">${escapeHtml(k)}</span><input type="text" class="col-var-val-input" value="${escapeHtml(String(v))}" /><button class="btn btn-ghost btn-xs" title="Delete variable">×</button>`;
      const valInput = row.querySelector(".col-var-val-input");
      valInput.addEventListener("change", () => {
        setCollectionVar(collectionId, k, valInput.value);
      });
      row.querySelector("button").addEventListener("click", () => {
        deleteCollectionVar(collectionId, k);
      });
      els.colVarsList.appendChild(row);
    }
  }

  async function openCollectionVarsPopover(collectionId) {
    if (!collectionId || !els.colVarsPopover) return;
    state.activeColVarsId = collectionId;
    els.envPopover.classList.add("hidden");
    els.colVarsPopover.classList.remove("hidden");
    renderCollectionVarsPopover(collectionId);
    if (!state.collectionDetails.has(collectionId)) {
      await ensureCollectionLoaded(collectionId);
      if (state.activeColVarsId === collectionId) {
        renderCollectionVarsPopover(collectionId);
      }
    }
  }

  // ==========================================================================
  // Authorization & Docs State Helpers + Collection Config View
  // ==========================================================================
  function persistAuthAndDocsOverrides() {
    try {
      localStorage.setItem("postman_lightweight_col_auth_v1", JSON.stringify(state.collectionAuthOverrides));
      localStorage.setItem("postman_lightweight_req_auth_v1", JSON.stringify(state.requestAuthOverrides));
      localStorage.setItem("postman_lightweight_col_docs_v1", JSON.stringify(state.collectionDocsOverrides));
      localStorage.setItem("postman_lightweight_req_docs_v1", JSON.stringify(state.requestDocsOverrides));
    } catch {
      // Ignore storage quota errors
    }
  }

  function getAuthIconSvg(iconName) {
    switch (iconName) {
      case "inherit":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 5V3.5A1.5 1.5 0 0 1 5.5 2h5A1.5 1.5 0 0 1 12 3.5V5"/><path d="M8 5v8"/><path d="M5.5 10.5L8 13l2.5-2.5"/></svg>`;
      case "key":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="5.5" cy="10.5" r="3"/><path d="M7.8 8.2L13.5 2.5"/><path d="M11 5l2 2"/></svg>`;
      case "basic":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="4" width="12" height="8" rx="1.5"/><circle cx="5.5" cy="8" r="1" fill="currentColor"/><circle cx="8" cy="8" r="1" fill="currentColor"/><circle cx="10.5" cy="8" r="1" fill="currentColor"/></svg>`;
      case "bearer":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><text x="8" y="11" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">B</text></svg>`;
      case "lock":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>`;
      case "hawk":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><text x="8" y="11" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">H</text></svg>`;
      case "jwt":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2.1 2.1M10.1 10.1l2.1 2.1M12.2 3.8l-2.1 2.1M5.9 10.1l-2.1 2.1"/></svg>`;
      case "oauth1":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="5.5"/><text x="8" y="10.8" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">A1</text></svg>`;
      case "oauth2":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="5.5"/><text x="8" y="10.8" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">A2</text></svg>`;
      case "edgegrid":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="#38bdf8" stroke-width="1.5"><path d="M11.5 5.2A4.5 4.5 0 1 0 11.5 11"/><path d="M10 6.8a2.5 2.5 0 1 0 0 2.8"/></svg>`;
      case "asap":
        return `<svg viewBox="0 0 16 16" fill="#2684ff"><path d="M8 2.5L2.5 13h3.2L8 8.3 10.3 13h3.2L8 2.5z"/></svg>`;
      case "aws":
        return `<svg viewBox="0 0 16 16" fill="none" stroke="#f59e0b" stroke-width="1.4"><path d="M3 10.5c2.8 2 7.2 2 10 0"/><path d="M11.5 9.5l1.8 1-1.2 1.7"/><text x="8" y="8" text-anchor="middle" font-size="6.5" font-weight="700" fill="#e6eaf2" stroke="none">AWS</text></svg>`;
      case "ntlm":
        return `<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="5" height="5" fill="#f25022"/><rect x="8.5" y="2.5" width="5" height="5" fill="#7fba00"/><rect x="2.5" y="8.5" width="5" height="5" fill="#00a4ef"/><rect x="8.5" y="8.5" width="5" height="5" fill="#ffb900"/></svg>`;
      case "noauth":
      default:
        return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="5.5" cy="10.5" r="2.5"/><path d="M7.5 8.5L13 3"/><path d="M3 3l10 10"/></svg>`;
    }
  }

  function getCollectionAuth(collectionId) {
    if (!authEngine) return { type: "noauth", config: {} };
    if (!collectionId) return authEngine.createEmptyAuthState("noauth");
    const override = state.collectionAuthOverrides[collectionId];
    if (override && override.type) {
      return { type: override.type, config: { ...(override.config || {}) } };
    }
    const detail = state.collectionDetails.get(collectionId);
    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    const rawAuth = detail?.auth ?? localCol?.auth ?? null;
    return authEngine.parsePostmanAuth(rawAuth, "noauth");
  }

  function setCollectionAuth(collectionId, authState) {
    if (!collectionId || !authEngine) return;
    const normalized = {
      type: authState?.type || "noauth",
      config: { ...(authState?.config || {}) },
    };
    state.collectionAuthOverrides[collectionId] = normalized;
    persistAuthAndDocsOverrides();

    const serialized = authEngine.serializePostmanAuth(normalized);
    const detail = state.collectionDetails.get(collectionId);
    if (detail) {
      detail.auth = serialized;
    }
    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    if (localCol) {
      localCol.auth = serialized;
      persistLocalState();
    }
    updateCollectionAuthIndicator(collectionId);
    renderTree();
  }

  function getCollectionDocs(collectionId) {
    if (!collectionId) return "";
    if (state.collectionDocsOverrides[collectionId] !== undefined) {
      return state.collectionDocsOverrides[collectionId];
    }
    const detail = state.collectionDetails.get(collectionId);
    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    const rawDesc = detail?.description ?? localCol?.description ?? "";
    return docsEngine ? docsEngine.extractDescription(rawDesc) : String(rawDesc || "");
  }

  function setCollectionDocs(collectionId, markdown) {
    if (!collectionId) return;
    const text = String(markdown ?? "");
    state.collectionDocsOverrides[collectionId] = text;
    persistAuthAndDocsOverrides();

    const detail = state.collectionDetails.get(collectionId);
    if (detail) detail.description = text;
    const localCol = state.localData.collections.find((c) => c.id === collectionId);
    if (localCol) {
      localCol.description = text;
      persistLocalState();
    }
    if (els.colDocsDot) {
      els.colDocsDot.classList.toggle("hidden", !text.trim());
    }
  }

  function getRequestAuth(tab) {
    if (!authEngine) return { type: "noauth", config: {} };
    if (!tab) return authEngine.createEmptyAuthState("noauth");
    if (!tab.auth) {
      tab.auth = authEngine.parsePostmanAuth(tab.item?.auth, tab.collectionId ? "inherit" : "noauth");
    }
    return tab.auth;
  }

  function setRequestAuth(tab, authState) {
    if (!tab || !authEngine) return;
    const normalized = {
      type: authState?.type || (tab.collectionId ? "inherit" : "noauth"),
      config: { ...(authState?.config || {}) },
    };
    tab.auth = normalized;
    if (tab.item?.id) {
      state.requestAuthOverrides[tab.item.id] = normalized;
      persistAuthAndDocsOverrides();
      if (tab.item.isLocal) {
        tab.item.auth = authEngine.serializePostmanAuth(normalized);
        persistLocalState();
      }
    }
    updateRequestAuthIndicator(tab);
    renderRequestDocsPreview(tab);
  }

  function getRequestDocs(tab) {
    if (!tab) return "";
    if (typeof tab.description === "string") return tab.description;
    const raw = tab.item?.description ?? "";
    return docsEngine ? docsEngine.extractDescription(raw) : String(raw || "");
  }

  function setRequestDocs(tab, markdown) {
    if (!tab) return;
    const text = String(markdown ?? "");
    tab.description = text;
    if (tab.item?.id) {
      state.requestDocsOverrides[tab.item.id] = text;
      persistAuthAndDocsOverrides();
      if (tab.item.isLocal) {
        tab.item.description = text;
        persistLocalState();
      }
    }
    if (els.docsDot) {
      els.docsDot.classList.toggle("hidden", !text.trim());
    }
  }

  function updateRequestAuthIndicator(tab) {
    if (!els.authDot || !authEngine || !tab) return;
    const reqAuth = getRequestAuth(tab);
    const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
    const active = authEngine.hasActiveAuth(reqAuth, colAuth);
    els.authDot.classList.toggle("hidden", !active);
  }

  function updateCollectionAuthIndicator(collectionId) {
    if (!els.colAuthDot || !authEngine) return;
    const colAuth = getCollectionAuth(collectionId);
    const active = authEngine.hasActiveAuth(colAuth, null);
    els.colAuthDot.classList.toggle("hidden", !active);
  }

  function closeAuthDropdowns() {
    if (els.reqAuthTypeMenu) {
      els.reqAuthTypeMenu.classList.add("hidden");
      els.reqAuthTypeBtn?.setAttribute("aria-expanded", "false");
    }
    if (els.colAuthTypeMenu) {
      els.colAuthTypeMenu.classList.add("hidden");
      els.colAuthTypeBtn?.setAttribute("aria-expanded", "false");
    }
  }

  function renderAuthEditor({
    typeBtn,
    typeIcon,
    typeLabel,
    typeMenu,
    fieldsContainer,
    authState,
    includeInherit = false,
    parentCollectionId = null,
    onChange,
  }) {
    if (!authEngine || !typeBtn || !typeMenu || !fieldsContainer) return;

    const currentType = authState?.type || (includeInherit ? "inherit" : "noauth");
    const meta = authEngine.getAuthTypeMeta(currentType);

    typeIcon.innerHTML = getAuthIconSvg(meta.icon);
    typeLabel.textContent = meta.label;

    // Build custom grouped dropdown menu
    typeMenu.innerHTML = "";
    const availableTypes = authEngine.AUTH_TYPES.filter((t) => includeInherit || !t.requestOnly);
    let lastGroup = null;
    for (const t of availableTypes) {
      if (lastGroup !== null && t.group !== lastGroup) {
        const div = document.createElement("div");
        div.className = "auth-dropdown-divider";
        typeMenu.appendChild(div);
      }
      lastGroup = t.group;

      const itemBtn = document.createElement("button");
      itemBtn.type = "button";
      itemBtn.className = `auth-dropdown-item${t.id === currentType ? " selected" : ""}`;
      itemBtn.setAttribute("role", "option");
      itemBtn.setAttribute("aria-selected", t.id === currentType ? "true" : "false");
      itemBtn.innerHTML = `<span class="auth-dropdown-check">${t.id === currentType ? "✓" : ""}</span><span class="auth-type-icon">${getAuthIconSvg(t.icon)}</span><span>${escapeHtml(t.label)}</span>`;
      itemBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const nextConfig = {};
        for (const f of t.fields) {
          if (authState?.config?.[f.key] !== undefined) {
            nextConfig[f.key] = authState.config[f.key];
          } else if (f.defaultValue !== undefined) {
            nextConfig[f.key] = f.defaultValue;
          }
        }
        closeAuthDropdowns();
        onChange({ type: t.id, config: nextConfig }, true);
      });
      typeMenu.appendChild(itemBtn);
    }

    // Build right-side fields pane
    fieldsContainer.innerHTML = "";
    const titleEl = document.createElement("h3");
    titleEl.className = "auth-config-title";
    titleEl.textContent = meta.label;
    fieldsContainer.appendChild(titleEl);

    const descEl = document.createElement("p");
    descEl.className = "auth-config-desc";
    descEl.textContent = meta.description;
    fieldsContainer.appendChild(descEl);

    if (currentType === "inherit") {
      const banner = document.createElement("div");
      banner.className = "auth-inherited-banner";
      if (parentCollectionId) {
        const colSummary = state.collections.find((c) => c.id === parentCollectionId);
        const colDetail = state.collectionDetails.get(parentCollectionId);
        const colName = colDetail?.name || colSummary?.name || "Parent Collection";
        const colAuth = getCollectionAuth(parentCollectionId);
        const colMeta = authEngine.getAuthTypeMeta(colAuth.type);
        banner.innerHTML = `<div class="auth-inherited-summary">Inheriting <strong>${escapeHtml(colMeta.label)}</strong> from collection <strong>${escapeHtml(colName)}</strong>.</div>`;
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "auth-inherited-link";
        openBtn.textContent = "Configure collection authorization →";
        openBtn.addEventListener("click", () => {
          openCollectionConfigTab(parentCollectionId, "col-auth");
        });
        banner.appendChild(openBtn);
      } else {
        banner.innerHTML = `<div class="auth-inherited-summary">This scratch request does not belong to a collection. Choose an Auth type on the left or save it into a collection.</div>`;
      }
      fieldsContainer.appendChild(banner);
      return;
    }

    if (!meta.fields.length) {
      return;
    }

    const form = document.createElement("div");
    form.className = "auth-fields-form";

    for (const field of meta.fields) {
      const row = document.createElement("div");
      row.className = `auth-field-row${field.type === "textarea" ? " align-top" : ""}`;

      const label = document.createElement("label");
      label.className = "auth-field-label";
      label.textContent = field.label;
      row.appendChild(label);

      const currentVal = authState?.config?.[field.key] ?? field.defaultValue ?? "";

      if (field.type === "select") {
        const wrap = document.createElement("div");
        wrap.className = "auth-field-input-wrap";
        const sel = document.createElement("select");
        sel.className = "select-input";
        for (const opt of field.options || []) {
          const o = document.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label;
          sel.appendChild(o);
        }
        sel.value = currentVal;
        sel.addEventListener("change", () => {
          const next = {
            type: currentType,
            config: { ...(authState?.config || {}), [field.key]: sel.value },
          };
          authState.config = next.config;
          onChange(next, false);
        });
        wrap.appendChild(sel);
        row.appendChild(wrap);
      } else if (field.type === "textarea") {
        const ta = document.createElement("textarea");
        ta.className = "auth-field-textarea";
        ta.placeholder = field.placeholder || "";
        ta.value = currentVal;
        ta.spellcheck = false;
        ta.addEventListener("input", () => {
          const next = {
            type: currentType,
            config: { ...(authState?.config || {}), [field.key]: ta.value },
          };
          authState.config = next.config;
          onChange(next, false);
        });
        row.appendChild(ta);
      } else {
        const wrap = document.createElement("div");
        wrap.className = "auth-field-input-wrap";
        const input = document.createElement("input");
        input.type = field.type === "password" ? "password" : "text";
        input.className = "text-input";
        input.placeholder = field.placeholder || "";
        input.value = currentVal;
        input.autocomplete = "off";
        input.spellcheck = false;
        input.addEventListener("input", () => {
          const next = {
            type: currentType,
            config: { ...(authState?.config || {}), [field.key]: input.value },
          };
          authState.config = next.config;
          onChange(next, false);
        });
        wrap.appendChild(input);

        if (field.type === "password") {
          const toggleBtn = document.createElement("button");
          toggleBtn.type = "button";
          toggleBtn.className = "btn btn-ghost btn-xs";
          toggleBtn.textContent = "Show";
          toggleBtn.addEventListener("click", () => {
            const isHidden = input.type === "password";
            input.type = isHidden ? "text" : "password";
            toggleBtn.textContent = isHidden ? "Hide" : "Show";
          });
          wrap.appendChild(toggleBtn);
        }

        row.appendChild(wrap);
      }

      form.appendChild(row);
    }

    fieldsContainer.appendChild(form);
  }

  function renderRequestAuthTab(tab) {
    if (!tab || !authEngine) return;
    const authState = getRequestAuth(tab);
    updateRequestAuthIndicator(tab);
    renderAuthEditor({
      typeBtn: els.reqAuthTypeBtn,
      typeIcon: els.reqAuthTypeIcon,
      typeLabel: els.reqAuthTypeLabel,
      typeMenu: els.reqAuthTypeMenu,
      fieldsContainer: els.reqAuthFields,
      authState,
      includeInherit: true,
      parentCollectionId: tab.collectionId || null,
      onChange: (nextAuth, rerender) => {
        setRequestAuth(tab, nextAuth);
        if (rerender) {
          renderRequestAuthTab(tab);
        }
      },
    });
  }

  function getAuthSummaryText(authState, collectionAuth = null) {
    if (!authEngine) return "No Auth";
    const resolved = authEngine.resolveEffectiveAuth(authState, collectionAuth);
    const meta = authEngine.getAuthTypeMeta(resolved.type);
    return resolved.inherited ? `${meta.label} (inherited from collection)` : meta.label;
  }

  function renderRequestDocsPreview(tab) {
    if (!els.reqDocsPreview || !docsEngine || !tab) return;
    const md = getRequestDocs(tab);
    const method = (els.reqMethod.value || tab.method || "GET").toUpperCase();
    const url = els.reqUrl.value || tab.url || "";
    const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
    const authSummary = getAuthSummaryText(getRequestAuth(tab), colAuth);
    const params = ensureTabParams(tab).filter((p) => p.enabled !== false && (p.key || p.value));
    const headers = normalizeKeyValueList(tab.headers ?? tab.item?.headers);
    const body = ensureTabBody(tab);

    let specHtml = `<div class="docs-spec-section">
      <div class="docs-spec-heading">Request Summary</div>
      <div class="docs-spec-endpoint-bar">
        <span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>
        <span>${escapeHtml(url || "(No URL set)")}</span>
      </div>
      <div class="docs-spec-meta-row"><strong>Authorization:</strong> ${escapeHtml(authSummary)}</div>`;

    if (params.length) {
      specHtml += `<div class="docs-spec-meta-row"><strong>Query Parameters (${params.length}):</strong> ${params.map((p) => `<code>${escapeHtml(p.key)}</code>`).join(", ")}</div>`;
    }
    if (headers.length) {
      specHtml += `<div class="docs-spec-meta-row"><strong>Headers (${headers.length}):</strong> ${headers.map((h) => `<code>${escapeHtml(h.key)}</code>`).join(", ")}</div>`;
    }
    if (body && body.mode && body.mode !== "none") {
      specHtml += `<div class="docs-spec-meta-row"><strong>Body:</strong> <code>${escapeHtml(body.mode)}</code>${body.mode === "raw" ? ` (${escapeHtml(body.rawFormat || "json")})` : ""}</div>`;
    }
    specHtml += `</div>`;

    els.reqDocsPreview.innerHTML = `<div class="docs-md">${docsEngine.renderMarkdownHtml(md)}</div>${specHtml}`;
  }

  function renderRequestDocsTab(tab) {
    if (!tab || !els.reqDocsEditor) return;
    const md = getRequestDocs(tab);
    els.reqDocsEditor.value = md;
    if (els.docsDot) {
      els.docsDot.classList.toggle("hidden", !md.trim());
    }
    renderRequestDocsPreview(tab);
  }

  function setDocsViewMode(target, mode) {
    if (target === "req") {
      state.reqDocsMode = mode;
      if (els.reqDocsBody) {
        els.reqDocsBody.classList.remove("mode-preview", "mode-edit", "mode-split");
        els.reqDocsBody.classList.add(`mode-${mode}`);
      }
      if (mode !== "edit") {
        const tab = getActiveTab();
        if (tab && tab.kind !== "collection") renderRequestDocsPreview(tab);
      }
    } else if (target === "col") {
      state.colDocsMode = mode;
      if (els.colDocsBody) {
        els.colDocsBody.classList.remove("mode-preview", "mode-edit", "mode-split");
        els.colDocsBody.classList.add(`mode-${mode}`);
      }
      if (mode !== "edit") {
        const tab = getActiveTab();
        if (tab && tab.kind === "collection") renderCollectionDocsPreview(tab.collectionId);
      }
    }
    document.querySelectorAll(`.docs-mode-group[data-docs-target="${target}"] .docs-mode-btn`).forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.docsMode === mode);
    });
  }

  function renderCollectionAuthTab(collectionId) {
    if (!collectionId || !authEngine) return;
    const authState = getCollectionAuth(collectionId);
    updateCollectionAuthIndicator(collectionId);
    renderAuthEditor({
      typeBtn: els.colAuthTypeBtn,
      typeIcon: els.colAuthTypeIcon,
      typeLabel: els.colAuthTypeLabel,
      typeMenu: els.colAuthTypeMenu,
      fieldsContainer: els.colAuthFields,
      authState,
      includeInherit: false,
      parentCollectionId: null,
      onChange: (nextAuth, rerender) => {
        setCollectionAuth(collectionId, nextAuth);
        if (rerender) {
          renderCollectionAuthTab(collectionId);
        }
        renderCollectionDocsPreview(collectionId);
      },
    });
  }

  function renderCollectionDocsPreview(collectionId) {
    if (!els.colDocsPreview || !docsEngine || !collectionId) return;
    const md = getCollectionDocs(collectionId);
    const detail = state.collectionDetails.get(collectionId);
    const colSummary = state.collections.find((c) => c.id === collectionId);
    const colName = detail?.name || colSummary?.name || "Collection";
    const items = detail?.items || [];
    const flat = docsEngine.flattenCollectionRequests(items);
    const authSummary = getAuthSummaryText(getCollectionAuth(collectionId), null);

    const wrapper = document.createElement("div");
    wrapper.innerHTML = `<div class="docs-md">${docsEngine.renderMarkdownHtml(md)}</div>`;

    const spec = document.createElement("div");
    spec.className = "docs-spec-section";
    spec.innerHTML = `<div class="docs-spec-heading">Collection Overview</div>
      <div class="docs-spec-meta-row"><strong>Authorization:</strong> ${escapeHtml(authSummary)}</div>
      <div class="docs-spec-meta-row"><strong>Endpoints (${flat.length}):</strong></div>`;

    if (flat.length) {
      const list = document.createElement("div");
      list.className = "docs-endpoints-list";
      for (const { item, folderPath } of flat) {
        const method = (item.method || "GET").toUpperCase();
        const card = document.createElement("button");
        card.type = "button";
        card.className = "docs-endpoint-card";
        const reqDesc =
          (item.id && state.requestDocsOverrides[item.id] !== undefined
            ? state.requestDocsOverrides[item.id]
            : docsEngine.extractDescription(item.description)) || "";
        const firstLine = reqDesc.split("\n").find((l) => l.trim()) || "";
        const fullName = folderPath.length ? `${folderPath.join(" / ")} / ${item.name || "Untitled"}` : (item.name || "Untitled");
        card.innerHTML = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>
          <div class="docs-endpoint-info">
            <div class="docs-endpoint-name">${escapeHtml(fullName)}</div>
            <div class="docs-endpoint-url">${escapeHtml(item.url || "(No URL)")}</div>
            ${firstLine ? `<div class="docs-endpoint-desc">${escapeHtml(firstLine)}</div>` : ""}
          </div>`;
        card.addEventListener("click", () => {
          selectRequest(item, [colName, ...folderPath], collectionId);
        });
        list.appendChild(card);
      }
      spec.appendChild(list);
    } else {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = detail && detail.loading ? "Loading collection endpoints..." : "No endpoints in this collection yet.";
      spec.appendChild(empty);
    }

    wrapper.appendChild(spec);
    els.colDocsPreview.innerHTML = "";
    els.colDocsPreview.appendChild(wrapper);
  }

  function renderCollectionVarsTab(collectionId) {
    if (!els.colVarsTabList || !collectionId) return;
    const vars = getCollectionVars(collectionId);
    const entries = Object.entries(vars);
    if (els.colVarsTabCount) {
      els.colVarsTabCount.textContent = entries.length ? `(${entries.length})` : "";
    }
    if (!entries.length) {
      els.colVarsTabList.innerHTML = `<div class="empty-state">No collection variables yet. Add one below (e.g. <code>HOST</code>).</div>`;
      return;
    }
    els.colVarsTabList.innerHTML = "";
    for (const [k, v] of entries) {
      const row = document.createElement("div");
      row.className = "env-var-row";
      row.innerHTML = `<span class="kv-key">${escapeHtml(k)}</span><input type="text" class="col-var-val-input" value="${escapeHtml(String(v))}" /><button class="btn btn-ghost btn-xs" title="Delete variable">×</button>`;
      const valInput = row.querySelector(".col-var-val-input");
      valInput.addEventListener("change", () => {
        setCollectionVar(collectionId, k, valInput.value);
      });
      row.querySelector("button").addEventListener("click", () => {
        deleteCollectionVar(collectionId, k);
      });
      els.colVarsTabList.appendChild(row);
    }
  }

  function renderCollectionConfigView(collectionId) {
    if (!collectionId) return;
    const colSummary = state.collections.find((c) => c.id === collectionId);
    const detail = state.collectionDetails.get(collectionId);
    const colName = detail?.name || colSummary?.name || "Collection";
    els.colConfigName.textContent = colName;

    if (els.colConfigSync) {
      if (colSummary?.isLocal) {
        els.colConfigSync.innerHTML = `<span>Local</span>`;
        els.colConfigSync.classList.remove("hidden");
      } else {
        els.colConfigSync.innerHTML = `${CLOUD_SYNCED_SVG}<span>Synced</span>`;
        els.colConfigSync.classList.remove("hidden");
      }
    }

    const flatCount = docsEngine && detail?.items ? docsEngine.flattenCollectionRequests(detail.items).length : 0;
    if (els.colConfigEndpointCount) {
      els.colConfigEndpointCount.textContent = `${flatCount} endpoint${flatCount === 1 ? "" : "s"}`;
    }

    const md = getCollectionDocs(collectionId);
    if (els.colDocsEditor) els.colDocsEditor.value = md;
    if (els.colDocsDot) els.colDocsDot.classList.toggle("hidden", !md.trim());

    renderCollectionDocsPreview(collectionId);
    renderCollectionAuthTab(collectionId);
    renderCollectionVarsTab(collectionId);
  }

  function switchCollectionSubTab(tabName) {
    const colPanel = els.collectionConfigView?.querySelector(".col-config-panel");
    if (!colPanel) return;
    colPanel.querySelectorAll('.tabs[data-tab-group="collection"] .tab').forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    colPanel.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tabName}`);
    });
  }

  async function openCollectionConfigTab(collectionId, initialSubTab = null) {
    if (!collectionId) return;
    const tabId = `col-config:${collectionId}`;
    const colSummary = state.collections.find((c) => c.id === collectionId);
    const detail = state.collectionDetails.get(collectionId);
    const name = detail?.name || colSummary?.name || "Collection";

    let existing = state.openTabs.find((t) => t.id === tabId);
    if (!existing) {
      existing = {
        id: tabId,
        kind: "collection",
        collectionId,
        name,
      };
      state.openTabs.push(existing);
    } else {
      existing.name = name;
    }

    activateTab(tabId);
    if (initialSubTab) {
      switchCollectionSubTab(initialSubTab);
    }

    if (!state.collectionDetails.has(collectionId)) {
      await ensureCollectionLoaded(collectionId);
      if (state.activeTabId === tabId) {
        renderCollectionConfigView(collectionId);
      }
    }
  }

  function syncUrlHighlightScroll() {
    if (!els.reqUrlHighlight || !els.reqUrl) return;
    els.reqUrlHighlight.style.transform = `translateX(${-els.reqUrl.scrollLeft}px)`;
  }

  function updateUrlHighlight() {
    if (!els.reqUrl || !els.reqUrlHighlight) return;
    const text = els.reqUrl.value || "";
    const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
    els.reqUrl.classList.toggle("has-var-highlight", hasVar);
    if (!hasVar) {
      els.reqUrlHighlight.innerHTML = "";
      return;
    }
    const { details } = getEffectiveVariables();
    let html = "";
    let lastIndex = 0;
    const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match.index > lastIndex) {
        html += escapeHtml(text.slice(lastIndex, match.index));
      }
      const key = match[1];
      const info = details[key];
      const cls = info ? "resolved" : "unresolved";
      html += `<span class="url-var-token ${cls}" data-var="${escapeHtml(key)}">${escapeHtml(match[0])}</span>`;
      lastIndex = re.lastIndex;
    }
    if (lastIndex < text.length) {
      html += escapeHtml(text.slice(lastIndex));
    }
    els.reqUrlHighlight.innerHTML = html;
    syncUrlHighlightScroll();
  }

  function findVarTokenAtIndex(text, idx) {
    if (typeof text !== "string" || idx < 0) return null;
    const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      const start = match.index;
      const end = re.lastIndex;
      if (idx >= start && idx <= end) {
        return { name: match[1], start, end };
      }
    }
    return null;
  }

  let varInspectHideTimer = null;
  let varInspectHovered = false;
  let lastVarInspectAnchor = null;

  function cancelVarInspectHide() {
    if (varInspectHideTimer) {
      clearTimeout(varInspectHideTimer);
      varInspectHideTimer = null;
    }
  }

  function scheduleVarInspectHide(delayMs = 200) {
    cancelVarInspectHide();
    varInspectHideTimer = setTimeout(() => {
      if (varInspectHovered) return;
      if (els.varInspectInput && document.activeElement === els.varInspectInput) return;
      hideVarInspectPopover();
    }, delayMs);
  }

  function hideVarInspectPopover() {
    cancelVarInspectHide();
    if (!els.varInspectPopover) return;
    els.varInspectPopover.classList.add("hidden");
    state.varInspect = { varName: null, scope: null, collectionId: null };
    lastVarInspectAnchor = null;
  }

  function positionVarInspectPopover(anchorRect) {
    if (!els.varInspectPopover || !anchorRect) return;
    const popW = Math.min(340, window.innerWidth - 16);
    const popH = els.varInspectPopover.offsetHeight || 92;
    let left = anchorRect.left;
    if (left + popW > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - popW - 8);
    }
    if (left < 8) left = 8;

    let top = anchorRect.bottom + 6;
    if (top + popH > window.innerHeight - 8 && anchorRect.top - popH - 6 > 8) {
      top = anchorRect.top - popH - 6;
    }
    els.varInspectPopover.style.left = `${Math.round(left)}px`;
    els.varInspectPopover.style.top = `${Math.round(top)}px`;
  }

  function showVarInspectPopover(varName, anchorRect = null) {
    if (!els.varInspectPopover || !varName) return;
    cancelVarInspectHide();
    const collectionId = getActiveTabCollectionId();
    const { details } = getEffectiveVariables(collectionId);
    const info = details[varName];

    const isSameVar =
      state.varInspect.varName === varName &&
      !els.varInspectPopover.classList.contains("hidden");

    state.varInspect = {
      varName,
      scope: info ? info.scope : collectionId ? "collection" : "environment",
      collectionId,
    };

    if (!isSameVar || document.activeElement !== els.varInspectInput) {
      els.varInspectInput.value = info ? info.value : "";
    }
    els.varInspectInput.placeholder = info ? "" : `Unresolved: set value for ${varName}`;

    if (info && info.scope === "collection") {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-collection">C</span><span>Collection · ${escapeHtml(varName)}</span>`;
    } else if (info && info.scope === "environment") {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-environment">E</span><span>Environment · ${escapeHtml(varName)}</span>`;
    } else {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-unresolved">?</span><span>Unresolved · ${escapeHtml(varName)}</span>`;
    }

    const rect =
      anchorRect ||
      lastVarInspectAnchor ||
      (els.reqUrl ? els.reqUrl.getBoundingClientRect() : { left: 16, top: 80, bottom: 112 });
    lastVarInspectAnchor = rect;

    els.varInspectPopover.classList.remove("hidden");
    positionVarInspectPopover(rect);
  }

  function findHoveredVarToken(backdropEl, clientX, clientY) {
    if (!backdropEl) return null;
    const tokens = backdropEl.querySelectorAll(".url-var-token[data-var]");
    const pad = 2;
    for (const tok of tokens) {
      const rect = tok.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (
        clientX >= rect.left - pad &&
        clientX <= rect.right + pad &&
        clientY >= rect.top - pad &&
        clientY <= rect.bottom + pad
      ) {
        return { name: tok.dataset.var, rect };
      }
    }
    return null;
  }

  function findVarTokenRectAtCursor(backdropEl, text, cursorPos) {
    const tok = findVarTokenAtIndex(text, cursorPos);
    if (!tok) return null;
    if (backdropEl) {
      // Count which occurrence of {{...}} this is so duplicate variable names anchor accurately
      const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
      let match;
      let occurrenceIdx = 0;
      while ((match = re.exec(text)) !== null) {
        if (match.index === tok.start) break;
        occurrenceIdx++;
      }
      const spans = backdropEl.querySelectorAll(".url-var-token[data-var]");
      const span = spans[occurrenceIdx];
      if (span) {
        const rect = span.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          return { name: tok.name, rect };
        }
      }
    }
    return { name: tok.name, rect: null };
  }

  function attachVarTokenHoverAndClick(inputEl, backdropEl) {
    if (!inputEl || !backdropEl) return;

    inputEl.addEventListener("mousemove", (e) => {
      const hit = findHoveredVarToken(backdropEl, e.clientX, e.clientY);
      if (hit) {
        cancelVarInspectHide();
        showVarInspectPopover(hit.name, hit.rect);
      } else if (!els.varInspectPopover.classList.contains("hidden")) {
        scheduleVarInspectHide(200);
      }
    });

    inputEl.addEventListener("mouseleave", () => {
      if (!els.varInspectPopover.classList.contains("hidden")) {
        scheduleVarInspectHide(220);
      }
    });

    inputEl.addEventListener("click", () => {
      const pos = inputEl.selectionStart ?? -1;
      const hit = findVarTokenRectAtCursor(backdropEl, inputEl.value || "", pos);
      if (hit) {
        hideVarAutocomplete();
        showVarInspectPopover(hit.name, hit.rect || inputEl.getBoundingClientRect());
      } else if (document.activeElement !== els.varInspectInput) {
        hideVarInspectPopover();
      }
    });

    inputEl.addEventListener("keyup", (e) => {
      if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
      if (inputEl === els.reqUrl && state.varAutocomplete.open) return;
      const pos = inputEl.selectionStart ?? -1;
      const hit = findVarTokenRectAtCursor(backdropEl, inputEl.value || "", pos);
      if (hit) {
        showVarInspectPopover(hit.name, hit.rect || inputEl.getBoundingClientRect());
      } else if (document.activeElement !== els.varInspectInput) {
        hideVarInspectPopover();
      }
    });
  }

  function refreshAllVarHighlights() {
    updateUrlHighlight();
    updateRawHighlight();
    updateGqlVarsHighlight();
    document.querySelectorAll(".var-input-field").forEach((el) => {
      if (typeof el._refreshVarHighlight === "function") {
        el._refreshVarHighlight();
      }
    });
  }

  function hideVarAutocomplete() {
    if (!els.varAutocomplete) return;
    els.varAutocomplete.classList.add("hidden");
    state.varAutocomplete = { open: false, items: [], selectedIndex: 0, startIndex: -1, endIndex: -1 };
  }

  function renderVarAutocomplete() {
    const ac = state.varAutocomplete;
    if (!ac.open || !ac.items.length || !els.varAutocomplete) {
      hideVarAutocomplete();
      return;
    }
    els.varAutocomplete.innerHTML = "";
    ac.items.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = `var-ac-item${idx === ac.selectedIndex ? " active" : ""}`;
      row.setAttribute("role", "option");
      const badgeCls = item.scope === "collection" ? "var-scope-collection" : "var-scope-environment";
      const badgeTxt = item.scope === "collection" ? "C" : "E";
      row.innerHTML = `<span class="var-scope-badge ${badgeCls}">${badgeTxt}</span><span class="var-ac-key">${escapeHtml(item.key)}</span><span class="var-ac-val">${escapeHtml(item.value)}</span>`;
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        applyVarAutocomplete(item.key);
      });
      els.varAutocomplete.appendChild(row);
    });
    const approxLeft = Math.max(8, Math.min(ac.startIndex * 7.8 - (els.reqUrl.scrollLeft || 0), 260));
    els.varAutocomplete.style.left = `${approxLeft}px`;
    els.varAutocomplete.classList.remove("hidden");
  }

  function applyVarAutocomplete(varKey) {
    const ac = state.varAutocomplete;
    if (!ac.open || !els.reqUrl) return;
    const val = els.reqUrl.value;
    const before = val.slice(0, ac.startIndex);
    const after = val.slice(ac.endIndex);
    const inserted = `{{${varKey}}}`;
    els.reqUrl.value = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;
    els.reqUrl.setSelectionRange(nextPos, nextPos);
    els.reqUrl.focus();
    const tab = getActiveTab();
    if (tab) tab.url = els.reqUrl.value;
    hideVarAutocomplete();
    updateUrlHighlight();
  }

  function updateVarAutocomplete() {
    if (!els.reqUrl) return;
    const text = els.reqUrl.value;
    const pos = els.reqUrl.selectionStart ?? text.length;
    const beforeCursor = text.slice(0, pos);
    const openIdx = beforeCursor.lastIndexOf("{{");
    if (openIdx === -1) {
      hideVarAutocomplete();
      return;
    }
    const between = beforeCursor.slice(openIdx + 2);
    if (between.includes("}}") || /\s/.test(between)) {
      hideVarAutocomplete();
      return;
    }

    const { details } = getEffectiveVariables();
    const query = between.toLowerCase();
    const items = Object.entries(details)
      .filter(([k]) => !query || k.toLowerCase().includes(query))
      .map(([key, info]) => ({ key, value: info.value, scope: info.scope }));

    if (!items.length) {
      hideVarAutocomplete();
      return;
    }

    let endIdx = pos;
    if (text.slice(pos, pos + 2) === "}}") {
      endIdx = pos + 2;
    }

    state.varAutocomplete = {
      open: true,
      items,
      selectedIndex: 0,
      startIndex: openIdx,
      endIndex: endIdx,
    };
    hideVarInspectPopover();
    renderVarAutocomplete();
  }

  function updateScriptIndicators() {
    const hasBefore = Boolean(els.reqScriptBefore.value.trim());
    const hasAfter = Boolean(els.reqScriptAfter.value.trim());
    els.scriptBeforeDot.classList.toggle("hidden", !hasBefore);
    els.scriptAfterDot.classList.toggle("hidden", !hasAfter);
    els.scriptsDot.classList.toggle("hidden", !(hasBefore || hasAfter));
    if (typeof updateScriptExampleBar === "function") {
      updateScriptExampleBar();
    }
  }

  function renderTestResults(tests, scriptErrors) {
    const allItems = [...tests];
    for (const err of scriptErrors) {
      allItems.push({ name: `Script Error (${err.phase})`, passed: false, error: err.message });
    }

    if (!allItems.length) {
      els.resTestsCount.textContent = "";
      els.resTestsList.innerHTML = `<div class="empty-state">No test results yet. Add assertions with <code>pm.test(...)</code> in Scripts → After response.</div>`;
      return;
    }

    const passedCount = allItems.filter((t) => t.passed).length;
    els.resTestsCount.textContent = `(${passedCount}/${allItems.length})`;

    els.resTestsList.innerHTML = allItems
      .map((t) => {
        const badgeClass = t.passed ? "test-pass" : "test-fail";
        const badgeText = t.passed ? "PASS" : "FAIL";
        const errHtml = t.error ? `<div class="test-error">${escapeHtml(t.error)}</div>` : "";
        return `<div class="test-row"><span class="test-badge ${badgeClass}">${badgeText}</span><div class="test-info"><div class="test-name">${escapeHtml(t.name)}</div>${errHtml}</div></div>`;
      })
      .join("");
  }

  function renderConsoleLogs(logs) {
    if (!logs.length) {
      els.resConsoleCount.textContent = "";
      els.resConsoleLog.textContent = "Console output from scripts will appear here.";
      els.resConsoleLog.classList.add("empty-code");
      return;
    }
    els.resConsoleCount.textContent = `(${logs.length})`;
    els.resConsoleLog.classList.remove("empty-code");
    if (scriptEditorEngine && typeof scriptEditorEngine.highlightConsoleHtml === "function") {
      els.resConsoleLog.innerHTML = scriptEditorEngine.highlightConsoleHtml(logs);
    } else {
      els.resConsoleLog.textContent = logs.join("\n");
    }
  }

  async function sendRequest() {
    const rawUrl = els.reqUrl.value.trim();
    const rawMethod = els.reqMethod.value;

    if (!rawUrl) {
      setResponseBodyContent("Please enter a request URL before sending.", { isEmpty: true });
      return;
    }

    els.sendBtn.disabled = true;
    els.sendBtn.textContent = "Sending...";
    setResponseBodyContent("Sending request...", { isEmpty: true });

    const env = getActiveEnv();
    const allTests = [];
    const allLogs = [];
    const scriptErrors = [];

    let reqUrl = rawUrl;
    let reqMethod = rawMethod;
    let reqHeadersObj = {};
    const activeTab = getActiveTab();
    for (const h of normalizeKeyValueList(activeTab?.headers ?? state.activeRequest?.headers)) {
      reqHeadersObj[h.key] = h.value;
    }
    const activeCollectionId = activeTab?.collectionId || null;
    let collectionVars = getCollectionVars(activeCollectionId);
    const bodyState = ensureTabBody(activeTab);
    let reqBodyText = bodyState.mode === "raw" ? bodyState.raw || "" : "";
    let scriptMutatedBody = false;

    // 1. Run Before request script
    const beforeCode = els.reqScriptBefore.value;
    if (engine && beforeCode.trim()) {
      const preRes = engine.runScript(beforeCode, {
        vars: env.vars,
        collectionVars,
        request: {
          url: reqUrl,
          method: reqMethod,
          headers: reqHeadersObj,
          body: reqBodyText,
        },
      });
      const prevEnvVarsJson = JSON.stringify(env.vars || {});
      env.vars = preRes.updatedVars;
      if (JSON.stringify(env.vars || {}) !== prevEnvVarsJson) {
        persistLocalState();
        scheduleCloudEnvironmentSync(env);
      }
      if (activeCollectionId && preRes.updatedCollectionVars) {
        collectionVars = preRes.updatedCollectionVars;
        for (const [k, v] of Object.entries(collectionVars)) {
          setCollectionVar(activeCollectionId, k, v);
        }
      }
      renderEnvVars();
      allTests.push(...preRes.tests);
      allLogs.push(...preRes.logs.map((l) => `[before] ${l}`));
      if (!preRes.ok && preRes.error) {
        scriptErrors.push({ phase: "Before request", message: preRes.error });
        allLogs.push(`[before][error] ${preRes.error}`);
      }
      if (preRes.mutatedRequest) {
        reqUrl = preRes.mutatedRequest.url ?? reqUrl;
        reqMethod = preRes.mutatedRequest.method ?? reqMethod;
        reqHeadersObj = preRes.mutatedRequest.headers ?? reqHeadersObj;
        const nextBody =
          typeof preRes.mutatedRequest.body === "string"
            ? preRes.mutatedRequest.body
            : JSON.stringify(preRes.mutatedRequest.body);
        if (nextBody !== reqBodyText) {
          reqBodyText = nextBody;
          scriptMutatedBody = true;
        }
      }
    }

    // 2. Interpolate {{varName}} placeholders across URL, headers, and body (Environment overrides Collection)
    const effectiveVars = getEffectiveVariables(activeCollectionId).merged;
    const interpolateFn = engine ? engine.interpolateVariables : null;
    if (interpolateFn) {
      reqUrl = interpolateFn(reqUrl, effectiveVars);
      const interpolatedHeaders = {};
      for (const [k, v] of Object.entries(reqHeadersObj)) {
        interpolatedHeaders[interpolateFn(k, effectiveVars)] = interpolateFn(String(v), effectiveVars);
      }
      reqHeadersObj = interpolatedHeaders;
    }

    // 2b. Apply Authorization (request auth or inherited collection auth)
    if (authEngine && activeTab) {
      const reqAuth = getRequestAuth(activeTab);
      const colAuth = activeCollectionId ? getCollectionAuth(activeCollectionId) : null;
      const authRes = await authEngine.applyAuthToRequest({
        url: reqUrl,
        headers: reqHeadersObj,
        auth: reqAuth,
        collectionAuth: colAuth,
        vars: effectiveVars,
        interpolate: interpolateFn,
      });
      reqUrl = authRes.url;
      reqHeadersObj = authRes.headers;
      if (authRes.notes && authRes.notes.length) {
        for (const note of authRes.notes) {
          allLogs.push(`[auth] ${note}`);
        }
      }
    }

    let payload;
    if (scriptMutatedBody) {
      const finalText = interpolateFn ? interpolateFn(reqBodyText, effectiveVars) : reqBodyText;
      payload = bodyEngine.buildRequestBodyPayload(
        { ...bodyState, mode: "raw", raw: finalText },
        effectiveVars,
        null
      );
    } else {
      payload = bodyEngine.buildRequestBodyPayload(bodyState, effectiveVars, interpolateFn);
    }

    const canSendBody = !["GET", "HEAD"].includes(reqMethod);
    const hasBody = canSendBody && payload.hasBody;

    // Auto-set Content-Type if not already provided by user
    if (hasBody && payload.defaultContentType) {
      const hasContentType = Object.keys(reqHeadersObj).some(
        (k) => k.toLowerCase() === "content-type"
      );
      if (!hasContentType) {
        reqHeadersObj["Content-Type"] = payload.defaultContentType;
      }
    }

    const headers = Object.entries(reqHeadersObj);

    try {
      let response;
      if (typeof invoke === "function") {
        response = await invoke("proxy_request", {
          request: {
            url: reqUrl,
            method: reqMethod,
            headers,
            bodyBase64: hasBody ? payload.bodyBase64 : null,
            timeoutMs: 30000,
            followRedirects: true,
          },
        });
      } else {
        const t0 = performance.now();
        const fetchOpts = {
          method: reqMethod,
          headers: Object.fromEntries(headers),
        };
        if (hasBody && payload.bodyBase64 && !["GET", "HEAD"].includes(reqMethod)) {
          fetchOpts.body = Uint8Array.from(atob(payload.bodyBase64), (c) => c.charCodeAt(0));
        }
        const res = await fetch(reqUrl, fetchOpts);
        const buf = new Uint8Array(await res.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) {
          bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        }
        response = {
          status: res.status,
          statusText: res.statusText || "",
          headers: Array.from(res.headers.entries()),
          bodyBase64: btoa(bin),
          durationMs: Math.round(performance.now() - t0),
          sizeBytes: buf.length,
        };
      }

      const rawBytes = response.bodyBase64 ? Uint8Array.from(atob(response.bodyBase64), (c) => c.charCodeAt(0)) : new Uint8Array();
      const decodedText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);

      let displayBody = decodedText;
      let isResponseJson = false;
      try {
        displayBody = JSON.stringify(JSON.parse(decodedText), null, 2);
        isResponseJson = true;
      } catch (_) {
        // Keep plain text if not JSON
      }

      const statusClass =
        response.status >= 200 && response.status < 300
          ? "status-2xx"
          : response.status >= 300 && response.status < 400
          ? "status-3xx"
          : response.status >= 400 && response.status < 500
          ? "status-4xx"
          : "status-5xx";

      els.responseStats.classList.remove("hidden");
      els.resStatus.className = `status-pill ${statusClass}`;
      els.resStatus.textContent = `${response.status} ${response.statusText || ""}`.trim();
      els.resTime.textContent = `${response.durationMs} ms`;
      els.resSize.textContent =
        rawBytes.length >= 1024 ? `${(rawBytes.length / 1024).toFixed(1)} KB` : `${rawBytes.length} B`;

      if (isResponseJson) {
        setResponseBodyContent(bodyEngine.highlightJsonHtml(displayBody), { isHtml: true, isEmpty: false });
      } else {
        setResponseBodyContent(displayBody || "(empty response body)", { isHtml: false, isEmpty: false });
      }

      const resHeaders = (response.headers || []).map(([key, value]) => ({ key, value }));
      els.resHeadersCount.textContent = resHeaders.length ? `(${resHeaders.length})` : "";
      renderKeyValueTable(els.resHeadersTable, resHeaders, "No response headers.");

      const resCookies = window.PostmanCookies
        ? window.PostmanCookies.parseResponseCookies(response.headers || [], reqUrl)
        : [];
      renderResponseCookies(resCookies);

      // 3. Run After response script
      const afterCode = els.reqScriptAfter.value;
      if (engine && afterCode.trim()) {
        const postRes = engine.runScript(afterCode, {
          vars: env.vars,
          collectionVars,
          request: {
            url: reqUrl,
            method: reqMethod,
            headers: reqHeadersObj,
            body: reqBodyText,
          },
          response: {
            code: response.status,
            status: response.statusText || "",
            headers: response.headers || [],
            body: decodedText,
          },
        });
        const prevPostEnvVarsJson = JSON.stringify(env.vars || {});
        env.vars = postRes.updatedVars;
        if (JSON.stringify(env.vars || {}) !== prevPostEnvVarsJson) {
          persistLocalState();
          scheduleCloudEnvironmentSync(env);
        }
        if (activeCollectionId && postRes.updatedCollectionVars) {
          collectionVars = postRes.updatedCollectionVars;
          for (const [k, v] of Object.entries(collectionVars)) {
            setCollectionVar(activeCollectionId, k, v);
          }
        }
        renderEnvVars();
        allTests.push(...postRes.tests);
        allLogs.push(...postRes.logs.map((l) => `[after] ${l}`));
        if (!postRes.ok && postRes.error) {
          scriptErrors.push({ phase: "After response", message: postRes.error });
          allLogs.push(`[after][error] ${postRes.error}`);
        }
      }

      renderTestResults(allTests, scriptErrors);
      renderConsoleLogs(allLogs);

      const activeReqTab = getActiveTab();
      const parsedQueryParams = bodyEngine && typeof bodyEngine.parseQueryParamsFromUrl === "function"
        ? bodyEngine.parseQueryParamsFromUrl(reqUrl)
        : [];
      const historyInput = {
        method: reqMethod,
        url: reqUrl,
        requestName: activeReqTab ? activeReqTab.name : "",
        collectionId: activeCollectionId || null,
        requestId: activeReqTab ? activeReqTab.id : null,
        queryParams: parsedQueryParams,
        requestHeaders: reqHeadersObj,
        requestBody: {
          mode: state.activeBody ? state.activeBody.mode : (reqBodyText ? "raw" : "none"),
          raw: reqBodyText || "",
          language: (state.activeBody && state.activeBody.language) || "json",
        },
        status: response.status,
        statusText: response.statusText || "",
        durationMs: response.durationMs,
        responseHeaders: resHeaders,
        responseBody: decodedText,
        time: new Date().toLocaleTimeString(),
      };
      if (responseHistoryMod) {
        const resRecord = responseHistoryMod.recordHistoryEntry(state.history, historyInput, {
          storage: localStorage,
        });
        state.history = resRecord.history;
        state.lastExecution = resRecord.entry;
      } else {
        state.history.unshift(historyInput);
        if (state.history.length > 50) state.history.pop();
        state.lastExecution = historyInput;
      }
      renderHistory();
      renderContractsTab();
    } catch (err) {
      els.responseStats.classList.add("hidden");
      setResponseBodyContent(`Request failed:\n${err}`, { isHtml: false, isEmpty: false });
      renderResponseCookies([]);
      renderTestResults(allTests, scriptErrors);
      renderConsoleLogs(allLogs);
    } finally {
      els.sendBtn.disabled = false;
      els.sendBtn.textContent = "Send";
    }
  }

  function wireTabs() {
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

  function setGuideStatus(el, text, kind = "") {
    if (!el) return;
    if (!text) {
      el.textContent = "";
      el.className = "guide-status hidden";
      return;
    }
    el.textContent = text;
    el.className = `guide-status${kind ? ` is-${kind}` : ""}`;
  }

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

  const sidebarEl = document.querySelector(".sidebar");
  const mainPaneEl = document.querySelector(".main-pane");
  const flowsStudioViewEl = document.getElementById("flows-studio-view");
  const cliLogsViewEl = document.getElementById("cli-logs-view");
  const cliLogsListEl = document.getElementById("cli-logs-list");
  const cliLogsDetailEl = document.getElementById("cli-logs-detail");
  const cliLogsCountEl = document.getElementById("cli-logs-count");
  const cliLogsFilterEl = document.getElementById("cli-logs-filter");
  const cliLogsRefreshBtn = document.getElementById("cli-logs-refresh-btn");
  const cliLogsClearBtn = document.getElementById("cli-logs-clear-btn");
  let flowsMounted = false;

  const cliLogsState = {
    entries: [],
    selectedId: null,
    statusFilter: "all",
    search: "",
  };

  function formatCliLogTime(tsMs) {
    if (!tsMs) return "--:--:--";
    const d = new Date(tsMs);
    const pad = (n, len = 2) => String(n).padStart(len, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  function getFilteredCliLogs() {
    const q = cliLogsState.search.trim().toLowerCase();
    return cliLogsState.entries.filter((entry) => {
      if (cliLogsState.statusFilter === "ok" && !entry.success) return false;
      if (cliLogsState.statusFilter === "err" && entry.success) return false;
      if (!q) return true;
      return (
        (entry.command || "").toLowerCase().includes(q) ||
        (entry.stdout || "").toLowerCase().includes(q) ||
        (entry.stderr || "").toLowerCase().includes(q) ||
        (entry.error || "").toLowerCase().includes(q)
      );
    });
  }

  function renderCliLogDetail() {
    if (!cliLogsDetailEl) return;
    const entry = cliLogsState.entries.find((e) => e.id === cliLogsState.selectedId);
    if (!entry) {
      cliLogsDetailEl.innerHTML =
        '<div class="empty-state">Select a CLI log entry to inspect stdout, stderr, and metadata.</div>';
      return;
    }

    const statusClass = entry.success ? "cli-log-badge-ok" : "cli-log-badge-err";
    const statusText = entry.success
      ? `OK (exit ${entry.exitCode ?? 0})`
      : `FAILED${entry.exitCode != null ? ` (exit ${entry.exitCode})` : ""}`;

    cliLogsDetailEl.innerHTML = `
      <div class="cli-log-detail-header">
        <div class="cli-log-detail-cmd-row">
          <span class="cli-log-badge ${statusClass}">${escapeHtml(statusText)}</span>
          <code class="cli-log-detail-cmd">${escapeHtml(entry.command || "")}</code>
          <button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-cmd">Copy</button>
        </div>
        <div class="cli-log-detail-meta">
          <span>Time: ${escapeHtml(new Date(entry.timestampMs || 0).toLocaleString())}</span>
          <span>Duration: ${escapeHtml(String(entry.durationMs ?? 0))} ms</span>
          ${entry.cwd ? `<span>CWD: <code>${escapeHtml(entry.cwd)}</code></span>` : ""}
        </div>
      </div>
      ${
        entry.error
          ? `<div class="cli-log-section">
              <div class="cli-log-section-title">Error</div>
              <pre class="cli-log-pre cli-log-pre-err">${escapeHtml(entry.error)}</pre>
            </div>`
          : ""
      }
      <div class="cli-log-section">
        <div class="cli-log-section-header">
          <span class="cli-log-section-title">stdout</span>
          ${entry.stdout ? '<button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-stdout">Copy</button>' : ""}
        </div>
        <pre class="cli-log-pre">${entry.stdout ? escapeHtml(entry.stdout) : "(empty)"}</pre>
      </div>
      ${
        entry.stderr
          ? `<div class="cli-log-section">
              <div class="cli-log-section-header">
                <span class="cli-log-section-title">stderr</span>
                <button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-stderr">Copy</button>
              </div>
              <pre class="cli-log-pre cli-log-pre-err">${escapeHtml(entry.stderr)}</pre>
            </div>`
          : ""
      }
    `;

    const copyCmdBtn = document.getElementById("cli-log-copy-cmd");
    if (copyCmdBtn) {
      copyCmdBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(entry.command || "");
      });
    }
    const copyStdoutBtn = document.getElementById("cli-log-copy-stdout");
    if (copyStdoutBtn) {
      copyStdoutBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(entry.stdout || "");
      });
    }
    const copyStderrBtn = document.getElementById("cli-log-copy-stderr");
    if (copyStderrBtn) {
      copyStderrBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(entry.stderr || "");
      });
    }
  }

  function renderCliLogsList() {
    if (!cliLogsListEl) return;
    const filtered = getFilteredCliLogs();
    if (cliLogsCountEl) {
      cliLogsCountEl.textContent = String(filtered.length);
    }

    if (!filtered.length) {
      cliLogsListEl.innerHTML = cliLogsState.entries.length
        ? '<div class="empty-state">No CLI logs match the current filter.</div>'
        : '<div class="empty-state">No Postman CLI commands recorded yet.</div>';
      renderCliLogDetail();
      return;
    }

    if (!filtered.some((e) => e.id === cliLogsState.selectedId)) {
      cliLogsState.selectedId = filtered[0].id;
    }

    cliLogsListEl.innerHTML = filtered
      .map((entry) => {
        const active = entry.id === cliLogsState.selectedId ? " active" : "";
        const statusClass = entry.success ? "cli-log-badge-ok" : "cli-log-badge-err";
        const statusLabel = entry.success ? "OK" : "ERR";
        return `
          <button type="button" class="cli-log-row${active}" data-cli-log-id="${entry.id}">
            <span class="cli-log-badge ${statusClass}">${statusLabel}</span>
            <span class="cli-log-time">${escapeHtml(formatCliLogTime(entry.timestampMs))}</span>
            <span class="cli-log-cmd">${escapeHtml(entry.command || "")}</span>
            <span class="cli-log-dur">${escapeHtml(String(entry.durationMs ?? 0))}ms</span>
          </button>
        `;
      })
      .join("");

    cliLogsListEl.querySelectorAll(".cli-log-row").forEach((row) => {
      row.addEventListener("click", () => {
        cliLogsState.selectedId = Number(row.dataset.cliLogId);
        renderCliLogsList();
      });
    });

    renderCliLogDetail();
  }

  async function loadCliLogs() {
    try {
      const logs = await invoke("get_cli_logs");
      cliLogsState.entries = Array.isArray(logs) ? logs : [];
      renderCliLogsList();
    } catch (err) {
      if (cliLogsListEl) {
        cliLogsListEl.innerHTML = `<div class="empty-state">Failed to load CLI logs: ${escapeHtml(String(err))}</div>`;
      }
    }
  }

  if (cliLogsFilterEl) {
    cliLogsFilterEl.addEventListener("input", () => {
      cliLogsState.search = cliLogsFilterEl.value || "";
      renderCliLogsList();
    });
  }

  document.querySelectorAll(".cli-log-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".cli-log-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      cliLogsState.statusFilter = pill.dataset.cliLogStatus || "all";
      renderCliLogsList();
    });
  });

  if (cliLogsRefreshBtn) {
    cliLogsRefreshBtn.addEventListener("click", () => {
      loadCliLogs();
    });
  }

  if (cliLogsClearBtn) {
    cliLogsClearBtn.addEventListener("click", async () => {
      try {
        await invoke("clear_cli_logs");
        cliLogsState.entries = [];
        cliLogsState.selectedId = null;
        renderCliLogsList();
      } catch (err) {
        console.error("Failed to clear CLI logs:", err);
      }
    });
  }

  function createFlowsHost() {
    return {
      getWorkspaceCollections() {
        const list = [];
        const seen = new Set();
        for (const col of state.localData?.collections || []) {
          if (col && !seen.has(col.id)) {
            seen.add(col.id);
            list.push(col);
          }
        }
        if (state.collectionDetails && typeof state.collectionDetails.values === "function") {
          for (const col of state.collectionDetails.values()) {
            if (col && !seen.has(col.id)) {
              seen.add(col.id);
              list.push(col);
            }
          }
        }
        return list;
      },
      getActiveEnvVars() {
        const env = getActiveEnv();
        return env && env.vars ? { ...env.vars } : {};
      },
      async sendRequest({ method, url, headers = {}, body = null }) {
        const start = performance.now();
        const tauriInvoke = window.__TAURI__?.core?.invoke;
        if (typeof tauriInvoke === "function") {
          let bodyBase64 = null;
          if (body !== null && body !== undefined && String(body).length > 0 && method !== "GET" && method !== "HEAD") {
            const bytes = new TextEncoder().encode(String(body));
            let binary = "";
            for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            bodyBase64 = btoa(binary);
          }
          const resp = await tauriInvoke("proxy_request", {
            request: {
              url,
              method,
              headers: Object.entries(headers || {}),
              bodyBase64,
              timeoutMs: 30000,
              followRedirects: true,
            },
          });
          const rawBytes = resp.bodyBase64
            ? Uint8Array.from(atob(resp.bodyBase64), (c) => c.charCodeAt(0))
            : new Uint8Array();
          const bodyText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
          return {
            status: resp.status,
            statusText: resp.statusText || "",
            headers: resp.headers || {},
            bodyText,
            durationMs: resp.durationMs ?? Math.round(performance.now() - start),
          };
        }

        const resp = await fetch(url, {
          method,
          headers,
          body: method === "GET" || method === "HEAD" || !body ? undefined : String(body),
        });
        const bodyText = await resp.text();
        const respHeaders = {};
        resp.headers.forEach((v, k) => {
          respHeaders[k] = v;
        });
        return {
          status: resp.status,
          statusText: resp.statusText || "",
          headers: respHeaders,
          bodyText,
          durationMs: Math.round(performance.now() - start),
        };
      },
      saveGeneratedCollection(generatedCol) {
        if (!generatedCol || !state.localData) return null;
        if (!Array.isArray(state.localData.collections)) {
          state.localData.collections = [];
        }
        const existingIdx = state.localData.collections.findIndex(
          (c) => c.name === generatedCol.name && c.isLocal
        );
        if (existingIdx >= 0) {
          generatedCol.id = state.localData.collections[existingIdx].id;
          state.localData.collections[existingIdx] = generatedCol;
        } else {
          state.localData.collections.push(generatedCol);
        }
        state.expandedIds.add(generatedCol.id);
        persistLocalState();
        if (state.activeWorkspaceId === LOCAL_WORKSPACE_ID) {
          loadCollections(LOCAL_WORKSPACE_ID);
        }
        return generatedCol;
      },
      saveAndSyncToPostman(generatedCol) {
        const saved = this.saveGeneratedCollection(generatedCol);
        openSyncModal();
        return saved;
      },
      async getDemoServerStatus() {
        const tauriInvoke = window.__TAURI__?.core?.invoke;
        if (typeof tauriInvoke === "function") {
          const st = await tauriInvoke("demo_server_status");
          return { ...st, embedded: true };
        }
        try {
          const resp = await fetch("http://127.0.0.1:4010/api/health");
          if (resp.ok) {
            return { running: true, url: "http://127.0.0.1:4010", port: 4010, embedded: false };
          }
        } catch (_) {}
        return { running: false, url: null, port: null, embedded: false };
      },
      async startDemoServer(port = 4010) {
        const tauriInvoke = window.__TAURI__?.core?.invoke;
        if (typeof tauriInvoke === "function") {
          const st = await tauriInvoke("start_demo_server", { port });
          return { ...st, embedded: true };
        }
        const st = await this.getDemoServerStatus();
        if (st.running) return st;
        throw new Error("Run `npm run demo:server` (or launch the Tauri desktop app to use the built-in Demo Backend toggle).");
      },
      async stopDemoServer() {
        const tauriInvoke = window.__TAURI__?.core?.invoke;
        if (typeof tauriInvoke === "function") {
          const st = await tauriInvoke("stop_demo_server");
          return { ...st, embedded: true };
        }
        return { running: false, url: null, port: null, embedded: false };
      },
    };
  }

  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const view = btn.dataset.rail;
      const isFlows = view === "flows" || view === "journey";
      const isCliLogs = view === "cli-logs";
      const isFullView = isFlows || isCliLogs;

      if (sidebarEl) sidebarEl.classList.toggle("hidden", isFullView);
      if (mainPaneEl) mainPaneEl.classList.toggle("hidden", isFullView);
      if (flowsStudioViewEl) flowsStudioViewEl.classList.toggle("hidden", !isFlows);
      if (cliLogsViewEl) cliLogsViewEl.classList.toggle("hidden", !isCliLogs);

      if (isFlows) {
        if (!flowsMounted && window.FlowsStudio && flowsStudioViewEl) {
          window.FlowsStudio.mount(flowsStudioViewEl, createFlowsHost());
          flowsMounted = true;
        }
        return;
      }

      if (isCliLogs) {
        loadCliLogs();
        return;
      }

      const isHistory = view === "history";
      const isResources = view === "resources";
      els.sidebarHeading.textContent = isResources ? "Resources" : isHistory ? "History" : "Collections";
      els.collectionTree.classList.toggle("hidden", isHistory || isResources);
      els.historyList.classList.toggle("hidden", !isHistory);
      if (els.resourcesPanel) els.resourcesPanel.classList.toggle("hidden", !isResources);
      const sidebarSearchEl = els.treeFilter?.closest(".sidebar-search");
      if (sidebarSearchEl) sidebarSearchEl.classList.toggle("hidden", isResources);
      if (isResources) {
        refreshResourcesPanel();
      }
    });
  });

  els.reqMethod.addEventListener("change", () => {
    const active = state.openTabs.find((t) => t.id === state.activeTabId);
    if (active) {
      active.method = els.reqMethod.value;
      renderOpenTabs();
    }
  });

  els.reqUrl.addEventListener("input", () => {
    const active = state.openTabs.find((t) => t.id === state.activeTabId);
    if (active) active.url = els.reqUrl.value;
  });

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

  function saveRequestTab(tab) {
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

  function openSyncModal() {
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

  async function openExportCollectionModal(collectionId) {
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

  els.treeFilter.addEventListener("input", (e) => {
    state.filterText = e.target.value;
    renderTree();
  });

  els.sendBtn.addEventListener("click", sendRequest);
  els.reqUrl.addEventListener("input", () => {
    const tab = getActiveTab();
    if (tab) {
      tab.url = els.reqUrl.value;
      syncParamsFromUrl(tab);
    }
    updateUrlHighlight();
    updateVarAutocomplete();
  });
  els.reqUrl.addEventListener("paste", (e) => {
    if (!curlParser) return;
    const pasted = e.clipboardData?.getData("text/plain") || "";
    if (!curlParser.isCurlCommand(pasted)) return;
    const parsed = curlParser.parseCurlCommand(pasted);
    if (!parsed.ok || !parsed.request) return;

    e.preventDefault();
    let tab = getActiveTab();
    if (!tab || tab.kind === "collection" || tab.kind === "runner") {
      openNewScratchTab();
      tab = getActiveTab();
    }
    if (!tab) return;

    const req = parsed.request;
    tab.method = req.method || "GET";
    tab.url = req.url || "";
    tab.headers = Array.isArray(req.headers) ? req.headers : [];
    if (tab.item) {
      tab.item.headers = tab.headers;
    }
    tab.body = req.body || bodyEngine.createEmptyBodyState();
    if (authEngine) {
      setRequestAuth(tab, req.auth || authEngine.createEmptyAuthState("noauth"));
    } else {
      tab.auth = req.auth || { type: "noauth", config: {} };
    }

    els.reqMethod.value = tab.method;
    els.reqUrl.value = tab.url;
    hideVarInspectPopover();
    hideVarAutocomplete();
    syncParamsFromUrl(tab);
    updateUrlHighlight();

    const headers = normalizeKeyValueList(tab.headers);
    els.headersCount.textContent = headers.length ? `(${headers.length})` : "";
    renderKeyValueTable(els.headersTable, headers, "No request headers.");
    renderBodyEditor(ensureTabBody(tab));
    renderRequestAuthTab(tab);
    renderRequestDocsTab(tab);
    renderOpenTabs();
    updateSaveButtonDirtyState();
  });
  els.reqUrl.addEventListener("scroll", syncUrlHighlightScroll);
  attachVarTokenHoverAndClick(els.reqUrl, els.reqUrlBackdrop);
  attachVarTokenHoverAndClick(els.reqBody, els.reqBodyBackdrop);
  attachVarTokenHoverAndClick(els.bodyGqlVars, els.bodyGqlVarsBackdrop);

  if (els.paramsAddBtn) {
    els.paramsAddBtn.addEventListener("click", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind === "collection") return;
      const params = ensureTabParams(tab);
      params.push({ enabled: true, key: "", value: "" });
      renderParamsRows(tab);
      const lastKeyInput = els.paramsTable?.querySelector(".body-kv-row:last-child .var-input-field");
      if (lastKeyInput) lastKeyInput.focus();
    });
  }
  els.reqUrl.addEventListener("keydown", (e) => {
    if (state.varAutocomplete.open) {
      const ac = state.varAutocomplete;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        ac.selectedIndex = (ac.selectedIndex + 1) % ac.items.length;
        renderVarAutocomplete();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        ac.selectedIndex = (ac.selectedIndex - 1 + ac.items.length) % ac.items.length;
        renderVarAutocomplete();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = ac.items[ac.selectedIndex];
        if (chosen) applyVarAutocomplete(chosen.key);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hideVarAutocomplete();
        return;
      }
    }
    if (e.key === "Escape") {
      hideVarInspectPopover();
      return;
    }
    if (e.key === "Enter") sendRequest();
  });

  if (els.varInspectPopover) {
    els.varInspectPopover.addEventListener("mouseenter", () => {
      varInspectHovered = true;
      cancelVarInspectHide();
    });
    els.varInspectPopover.addEventListener("mouseleave", () => {
      varInspectHovered = false;
      scheduleVarInspectHide(180);
    });
  }

  function saveVarInspectValue() {
    const { varName, scope, collectionId } = state.varInspect;
    if (!varName) return;
    const nextVal = els.varInspectInput.value;
    if (scope === "collection" && collectionId) {
      setCollectionVar(collectionId, varName, nextVal);
    } else {
      const activeEnv = getActiveEnv();
      activeEnv.vars[varName] = nextVal;
      persistLocalState();
      scheduleCloudEnvironmentSync(activeEnv);
      renderEnvVars();
    }
    refreshAllVarHighlights();
    showVarInspectPopover(varName, lastVarInspectAnchor);
  }

  if (els.varInspectInput) {
    els.varInspectInput.addEventListener("input", saveVarInspectValue);
    els.varInspectInput.addEventListener("change", saveVarInspectValue);
    els.varInspectInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        hideVarInspectPopover();
      }
    });
  }

  if (els.varInspectOpenBtn) {
    els.varInspectOpenBtn.addEventListener("click", async () => {
      const { scope, collectionId } = state.varInspect;
      hideVarInspectPopover();
      if (collectionId && scope !== "environment") {
        await openCollectionVarsPopover(collectionId);
      } else {
        els.colVarsPopover.classList.add("hidden");
        els.envPopover.classList.remove("hidden");
        renderEnvVars();
      }
    });
  }

  if (els.colVarsPopoverClose) {
    els.colVarsPopoverClose.addEventListener("click", () => {
      els.colVarsPopover.classList.add("hidden");
      state.activeColVarsId = null;
    });
  }

  if (els.colVarsAddBtn) {
    els.colVarsAddBtn.addEventListener("click", () => {
      const k = els.colVarsAddKey.value.trim();
      if (!k || !state.activeColVarsId) return;
      setCollectionVar(state.activeColVarsId, k, els.colVarsAddVal.value);
      els.colVarsAddKey.value = "";
      els.colVarsAddVal.value = "";
    });
  }

  document.addEventListener("mousedown", (e) => {
    if (els.urlInputWrap && !els.urlInputWrap.contains(e.target)) {
      hideVarAutocomplete();
    }
    if (
      els.varInspectPopover &&
      !els.varInspectPopover.classList.contains("hidden") &&
      !els.varInspectPopover.contains(e.target) &&
      !(els.urlInputWrap && els.urlInputWrap.contains(e.target)) &&
      !(els.reqBodyWrap && els.reqBodyWrap.contains(e.target)) &&
      !(els.bodyGqlVarsWrap && els.bodyGqlVarsWrap.contains(e.target)) &&
      !(e.target && e.target.closest && e.target.closest(".var-input-wrap"))
    ) {
      hideVarInspectPopover();
    }
    if (
      els.reqAuthSelectWrap &&
      !els.reqAuthSelectWrap.contains(e.target) &&
      els.reqAuthTypeMenu &&
      !els.reqAuthTypeMenu.classList.contains("hidden")
    ) {
      els.reqAuthTypeMenu.classList.add("hidden");
      els.reqAuthTypeBtn?.setAttribute("aria-expanded", "false");
    }
    if (
      els.colAuthSelectWrap &&
      !els.colAuthSelectWrap.contains(e.target) &&
      els.colAuthTypeMenu &&
      !els.colAuthTypeMenu.classList.contains("hidden")
    ) {
      els.colAuthTypeMenu.classList.add("hidden");
      els.colAuthTypeBtn?.setAttribute("aria-expanded", "false");
    }
  });

  // Authorization dropdown & reset listeners (Request & Collection)
  if (els.reqAuthTypeBtn && els.reqAuthTypeMenu) {
    els.reqAuthTypeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = els.reqAuthTypeMenu.classList.contains("hidden");
      closeAuthDropdowns();
      if (willOpen) {
        els.reqAuthTypeMenu.classList.remove("hidden");
        els.reqAuthTypeBtn.setAttribute("aria-expanded", "true");
      }
    });
  }

  if (els.reqAuthResetBtn) {
    els.reqAuthResetBtn.addEventListener("click", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind === "collection" || !authEngine) return;
      const defaultType = tab.collectionId ? "inherit" : "noauth";
      setRequestAuth(tab, authEngine.createEmptyAuthState(defaultType));
      renderRequestAuthTab(tab);
    });
  }

  if (els.colAuthTypeBtn && els.colAuthTypeMenu) {
    els.colAuthTypeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = els.colAuthTypeMenu.classList.contains("hidden");
      closeAuthDropdowns();
      if (willOpen) {
        els.colAuthTypeMenu.classList.remove("hidden");
        els.colAuthTypeBtn.setAttribute("aria-expanded", "true");
      }
    });
  }

  if (els.colAuthResetBtn) {
    els.colAuthResetBtn.addEventListener("click", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind !== "collection" || !authEngine) return;
      setCollectionAuth(tab.collectionId, authEngine.createEmptyAuthState("noauth"));
      renderCollectionAuthTab(tab.collectionId);
      renderCollectionDocsPreview(tab.collectionId);
    });
  }

  // Docs mode toggle, editors & Copy Markdown listeners
  document.querySelectorAll(".docs-mode-group").forEach((group) => {
    const target = group.dataset.docsTarget;
    group.querySelectorAll(".docs-mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setDocsViewMode(target, btn.dataset.docsMode);
      });
    });
  });

  if (els.reqDocsEditor) {
    els.reqDocsEditor.addEventListener("input", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind === "collection") return;
      setRequestDocs(tab, els.reqDocsEditor.value);
      if (state.reqDocsMode !== "edit") {
        renderRequestDocsPreview(tab);
      }
    });
  }

  if (els.colDocsEditor) {
    els.colDocsEditor.addEventListener("input", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind !== "collection") return;
      setCollectionDocs(tab.collectionId, els.colDocsEditor.value);
      if (state.colDocsMode !== "edit") {
        renderCollectionDocsPreview(tab.collectionId);
      }
    });
  }

  if (els.reqDocsCopyMd) {
    els.reqDocsCopyMd.addEventListener("click", async () => {
      const tab = getActiveTab();
      if (!tab || tab.kind === "collection" || !docsEngine) return;
      const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
      const md = docsEngine.generateRequestMarkdown({
        name: tab.name,
        method: els.reqMethod.value || tab.method,
        url: els.reqUrl.value || tab.url,
        description: getRequestDocs(tab),
        authSummary: getAuthSummaryText(getRequestAuth(tab), colAuth),
        queryParams: ensureTabParams(tab).filter((p) => p.enabled !== false && (p.key || p.value)),
        headers: tab.item?.headers,
        body: ensureTabBody(tab),
      });
      try {
        await navigator.clipboard.writeText(md);
        const orig = els.reqDocsCopyMd.textContent;
        els.reqDocsCopyMd.textContent = "Copied!";
        setTimeout(() => {
          els.reqDocsCopyMd.textContent = orig;
        }, 1500);
      } catch {
        // Clipboard unavailable
      }
    });
  }

  if (els.colDocsCopyMd) {
    els.colDocsCopyMd.addEventListener("click", async () => {
      const tab = getActiveTab();
      if (!tab || tab.kind !== "collection" || !docsEngine) return;
      const colId = tab.collectionId;
      const detail = state.collectionDetails.get(colId);
      const colSummary = state.collections.find((c) => c.id === colId);
      const md = docsEngine.generateCollectionMarkdown({
        name: detail?.name || colSummary?.name || "Collection",
        description: getCollectionDocs(colId),
        authSummary: getAuthSummaryText(getCollectionAuth(colId), null),
        variables: getCollectionVars(colId),
        items: detail?.items || [],
        getRequestDescription: (item) =>
          item.id && state.requestDocsOverrides[item.id] !== undefined
            ? state.requestDocsOverrides[item.id]
            : docsEngine.extractDescription(item.description),
      });
      try {
        await navigator.clipboard.writeText(md);
        const orig = els.colDocsCopyMd.textContent;
        els.colDocsCopyMd.textContent = "Copied!";
        setTimeout(() => {
          els.colDocsCopyMd.textContent = orig;
        }, 1500);
      } catch {
        // Clipboard unavailable
      }
    });
  }

  if (els.colVarsTabAddBtn) {
    els.colVarsTabAddBtn.addEventListener("click", () => {
      const tab = getActiveTab();
      if (!tab || tab.kind !== "collection") return;
      const k = els.colVarsTabAddKey.value.trim();
      if (!k) return;
      setCollectionVar(tab.collectionId, k, els.colVarsTabAddVal.value);
      els.colVarsTabAddKey.value = "";
      els.colVarsTabAddVal.value = "";
    });
  }

  // Environment selector & popover listeners
  els.envSelect.addEventListener("change", async (e) => {
    state.activeEnvKey = e.target.value;
    if (state.activeEnvKey.startsWith("cloud:")) {
      await ensureCloudEnvLoaded(state.activeEnvKey.slice(6));
    } else {
      renderEnvVars();
    }
  });

  els.envVarsBtn.addEventListener("click", () => {
    els.envPopover.classList.toggle("hidden");
    renderEnvVars();
  });

  els.envPopoverClose.addEventListener("click", () => {
    els.envPopover.classList.add("hidden");
  });

  els.envAddBtn.addEventListener("click", () => {
    const k = els.envAddKey.value.trim();
    if (!k) return;
    const activeEnv = getActiveEnv();
    activeEnv.vars[k] = els.envAddVal.value;
    els.envAddKey.value = "";
    els.envAddVal.value = "";
    persistLocalState();
    scheduleCloudEnvironmentSync(activeEnv);
    renderEnvVars();
  });

  // Scripts sub-tabs, templates, copy, & low-code visual builder
  async function copyTextWithFeedback(text, btn) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch (__) {
        // ignore
      }
      document.body.removeChild(ta);
    }
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => {
        btn.textContent = orig;
      }, 1200);
    }
  }

  function getActiveScriptEditor() {
    return state.activeScriptSubtab === "after" ? els.reqScriptAfter : els.reqScriptBefore;
  }

  function getDefaultExampleForPhase(phase) {
    if (phase === "after") {
      return `pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`;
    }
    return `pm.environment.set("timestamp", String(Date.now()));`;
  }

  function insertCodeIntoActiveScript(code, { replace = false } = {}) {
    if (!code) return;
    const editor = getActiveScriptEditor();
    if (replace || !editor.value.trim()) {
      editor.value = `${code.trimEnd()}\n`;
    } else {
      editor.value = `${editor.value.trimEnd()}\n\n${code.trimEnd()}\n`;
    }
    editor.dispatchEvent(new Event("input"));
    editor.focus();
  }

  function updateScriptHighlight(which) {
    const isAfter = which === "after";
    const textarea = isAfter ? els.reqScriptAfter : els.reqScriptBefore;
    const backdrop = isAfter ? els.reqScriptAfterBackdrop : els.reqScriptBeforeBackdrop;
    const codeEl = isAfter ? els.reqScriptAfterHighlight : els.reqScriptBeforeHighlight;
    if (!textarea || !backdrop || !codeEl) return;
    if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
      codeEl.innerHTML = scriptEditorEngine.highlightJsHtml(textarea.value);
    } else {
      codeEl.textContent = textarea.value;
    }
    backdrop.scrollTop = textarea.scrollTop;
    backdrop.scrollLeft = textarea.scrollLeft;
  }

  function updateScriptExampleBar() {
    if (!els.scriptExampleBar || !els.scriptExampleCode) return;
    const editor = getActiveScriptEditor();
    const isEmpty = !editor.value.trim();
    els.scriptExampleBar.classList.toggle("hidden", !isEmpty);
    const exampleCode = getDefaultExampleForPhase(state.activeScriptSubtab);
    if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
      els.scriptExampleCode.innerHTML = scriptEditorEngine.highlightJsHtml(exampleCode);
    } else {
      els.scriptExampleCode.textContent = exampleCode;
    }
  }

  function renderScriptQuickSnippets() {
    if (!els.scriptQuickSnippets || !scriptTemplates) return;
    const list = scriptTemplates.getTemplatesForPhase(state.activeScriptSubtab).slice(0, 4);
    els.scriptQuickSnippets.innerHTML = `<span class="snippets-label">Quick Insert:</span>`;
    for (const tpl of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "snippet-btn";
      btn.textContent = tpl.name;
      btn.title = tpl.description;
      btn.addEventListener("click", () => insertCodeIntoActiveScript(tpl.code));
      els.scriptQuickSnippets.appendChild(btn);
    }
  }

  function findRequestItemById(items, reqId) {
    if (!Array.isArray(items) || !reqId) return null;
    for (const item of items) {
      if (!item) continue;
      if (item.id === reqId) return item;
      if (Array.isArray(item.items)) {
        const found = findRequestItemById(item.items, reqId);
        if (found) return found;
      }
    }
    return null;
  }

  function getAvailableContracts() {
    const out = [];
    const seen = new Set();
    const activeTab = getActiveTab();
    if (activeTab && activeTab.collectionId && responseHistoryMod) {
      const col = getCollectionObject(activeTab.collectionId);
      const item = col ? findRequestItemById(col.items || [], activeTab.id) : null;
      const rawExamples = item && Array.isArray(item.examples) ? item.examples : [];
      for (const ex of rawExamples) {
        const c = responseHistoryMod.postmanExampleToContract(ex, {
          collectionId: activeTab.collectionId,
          requestId: activeTab.id,
        });
        if (c && !seen.has(c.id)) {
          seen.add(c.id);
          out.push(c);
        }
      }
    }
    for (const c of state.localContracts || []) {
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
    return out;
  }

  function applyContractToRequest(contract) {
    if (!contract || !contract.request) return;
    const req = contract.request;
    if (req.method) els.reqMethod.value = req.method;
    if (req.url) {
      let targetUrl = req.url;
      if (
        contract.includeQueryParams !== false &&
        Array.isArray(req.queryParams) &&
        req.queryParams.length > 0 &&
        bodyEngine &&
        typeof bodyEngine.buildUrlWithQueryParams === "function"
      ) {
        targetUrl = bodyEngine.buildUrlWithQueryParams(req.url, req.queryParams);
      }
      els.reqUrl.value = targetUrl;
      syncQueryParamsFromUrl();
    }
    if (contract.includePayload !== false && req.body && req.body.raw) {
      applyBodyToUi(req.body);
    }
  }

  async function deleteContract(contract) {
    if (!contract) return;
    if (contract.collectionId && contract.requestId) {
      const editable = await ensureEditableCollection(contract.collectionId);
      if (editable) {
        const item = findRequestItemById(editable.items || [], contract.requestId);
        if (item && Array.isArray(item.examples)) {
          item.examples = item.examples.filter((ex) => ex && ex.id !== contract.id);
          syncCollectionIntoViewState(editable);
        }
      }
    }
    state.localContracts = (state.localContracts || []).filter((c) => c.id !== contract.id);
    if (responseHistoryMod) responseHistoryMod.saveLocalContracts(state.localContracts);
    renderContractsTab();
    renderScriptTemplatesDrawer();
    renderScriptBuilderContractOptions();
  }

  function renderContractsTab() {
    if (!els.resContractsList) return;
    const contracts = getAvailableContracts();
    if (els.resContractsCount) {
      els.resContractsCount.textContent = contracts.length ? `(${contracts.length})` : "";
    }
    if (!contracts.length) {
      els.resContractsList.innerHTML = `<div class="empty-state">No API contracts saved yet. Send a request and click <strong>Save Contract</strong> to save response, query params, or payload.</div>`;
      return;
    }
    els.resContractsList.innerHTML = "";
    for (const c of contracts) {
      const card = document.createElement("div");
      card.className = "contract-card";
      const badges = [];
      if (c.collectionId) badges.push(isCloudWorkspaceActive() ? "Postman Cloud" : "Collection");
      else badges.push("Local");
      if (c.includeQueryParams && c.request?.queryParams?.length) {
        badges.push(`${c.request.queryParams.length} Query Param(s)`);
      }
      if (c.includePayload && c.request?.body?.raw) badges.push("Payload");
      if (c.includeResponse && c.response) {
        badges.push(`HTTP ${c.response.status}`);
        if (c.schema?.responseFields?.length) {
          badges.push(`${c.schema.responseFields.length} Field(s)`);
        }
      }
      card.innerHTML = `
        <div class="contract-card-head">
          <span class="contract-card-title">
            <span class="method-badge method-${escapeHtml(c.request?.method || "GET")}">${escapeHtml(c.request?.method || "GET")}</span>
            ${escapeHtml(c.name)}
          </span>
          <div class="contract-card-actions">
            <button type="button" class="btn btn-ghost btn-xs contract-load-btn">Load Request</button>
            <button type="button" class="btn btn-ghost btn-xs contract-snippet-btn">Use in Script Builder</button>
            <button type="button" class="btn btn-ghost btn-xs contract-del-btn">Delete</button>
          </div>
        </div>
        <div class="contract-card-badges">${badges.map((b) => `<span class="contract-badge">${escapeHtml(b)}</span>`).join("")}</div>
      `;
      card.querySelector(".contract-load-btn").addEventListener("click", () => applyContractToRequest(c));
      card.querySelector(".contract-snippet-btn").addEventListener("click", () => {
        if (!scriptTemplates) return;
        const phase = state.activeScriptSubtab;
        const genSteps = scriptTemplates.buildBuilderStepsFromContract(c, phase);
        if (genSteps.length > 0) {
          state.scriptBuilderSteps[phase] = [...(state.scriptBuilderSteps[phase] || []), ...genSteps];
        }
        setScriptMode("builder");
        const scriptsTabBtn = document.querySelector('.panel.request-panel .tab[data-tab="scripts"]');
        if (scriptsTabBtn) scriptsTabBtn.click();
      });
      card.querySelector(".contract-del-btn").addEventListener("click", () => deleteContract(c));
      els.resContractsList.appendChild(card);
    }
  }

  function openSaveContractModal(source = null) {
    if (!els.saveContractModal) return;
    const src = source || state.lastExecution;
    if (!src) {
      window.alert("Send a request first before saving an API contract.");
      return;
    }
    state.pendingContractSource = src;
    const activeTab = getActiveTab();
    const targetColId = src.collectionId || (activeTab ? activeTab.collectionId : null);
    const isCloud = Boolean(targetColId && isCloudWorkspaceActive());
    if (els.contractTargetInfo) {
      els.contractTargetInfo.textContent = isCloud
        ? "This contract will be attached to the request and synced directly to Postman Cloud."
        : targetColId
          ? "This contract will be saved to the request in your local collection."
          : "This scratch request is not in a collection yet — the contract will be saved locally and available in Script Builder.";
    }
    if (els.contractNameInput) {
      const pathPart = (() => {
        try {
          return new URL(src.url).pathname;
        } catch (_) {
          return src.url || "";
        }
      })();
      els.contractNameInput.value = `${src.status || 200} ${src.method || "GET"} ${pathPart}`.trim();
    }
    if (els.contractIncParams) els.contractIncParams.checked = true;
    if (els.contractIncPayload) els.contractIncPayload.checked = Boolean(src.requestBody && src.requestBody.raw);
    if (els.contractIncResponse) els.contractIncResponse.checked = true;
    els.saveContractModal.classList.remove("hidden");
  }

  function closeSaveContractModal() {
    if (els.saveContractModal) els.saveContractModal.classList.add("hidden");
    state.pendingContractSource = null;
  }

  async function saveContractFromModal() {
    if (!responseHistoryMod || !state.pendingContractSource) return;
    const src = state.pendingContractSource;
    const activeTab = getActiveTab();
    const targetColId = src.collectionId || (activeTab ? activeTab.collectionId : null);
    const targetReqId = src.requestId || (activeTab ? activeTab.id : null);

    const contract = responseHistoryMod.buildApiContract({
      name: els.contractNameInput ? els.contractNameInput.value.trim() : "",
      method: src.method,
      url: src.url,
      collectionId: targetColId,
      requestId: targetReqId,
      includeQueryParams: els.contractIncParams ? els.contractIncParams.checked : true,
      includePayload: els.contractIncPayload ? els.contractIncPayload.checked : true,
      includeResponse: els.contractIncResponse ? els.contractIncResponse.checked : true,
      queryParams: src.queryParams || [],
      requestHeaders: src.requestHeaders || [],
      requestBody: src.requestBody || null,
      responseStatus: src.status,
      responseStatusText: src.statusText,
      responseHeaders: src.responseHeaders || [],
      responseBody: src.responseBody || "",
    });

    if (targetColId && targetReqId) {
      const editable = await ensureEditableCollection(targetColId);
      if (editable) {
        const item = findRequestItemById(editable.items || [], targetReqId);
        if (item) {
          const example = responseHistoryMod.contractToPostmanExample(contract);
          item.examples = Array.isArray(item.examples) ? [...item.examples, example] : [example];
          syncCollectionIntoViewState(editable);
        }
      }
    } else {
      state.localContracts = [contract, ...(state.localContracts || [])];
      responseHistoryMod.saveLocalContracts(state.localContracts);
    }

    closeSaveContractModal();
    renderContractsTab();
    renderScriptTemplatesDrawer();
    renderScriptBuilderContractOptions();
  }

  function renderScriptBuilderContractOptions() {
    if (!els.scriptBuilderContractSelect) return;
    const contracts = getAvailableContracts();
    const prev = els.scriptBuilderContractSelect.value;
    els.scriptBuilderContractSelect.innerHTML =
      `<option value="">Use saved API Contract as snippet (${contracts.length})...</option>` +
      contracts
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join("");
    if (prev && contracts.some((c) => c.id === prev)) {
      els.scriptBuilderContractSelect.value = prev;
    }
    if (els.scriptBuilderFromContractBtn) {
      els.scriptBuilderFromContractBtn.disabled = !els.scriptBuilderContractSelect.value;
    }
  }

  function renderScriptTemplatesDrawer() {
    if (!els.scriptTemplatesDrawer || !scriptTemplates) return;
    const baseList = scriptTemplates.getTemplatesForPhase(state.activeScriptSubtab);
    const contractSnippets = [];
    if (typeof scriptTemplates.buildContractSnippets === "function") {
      for (const c of getAvailableContracts()) {
        contractSnippets.push(...scriptTemplates.buildContractSnippets(c, state.activeScriptSubtab));
      }
    }
    const list = [...contractSnippets, ...baseList];
    els.scriptTemplatesDrawer.innerHTML = "";
    for (const tpl of list) {
      const card = document.createElement("div");
      card.className = "script-template-card";
      card.innerHTML = `
        <div class="script-template-card-head">
          <span class="script-template-name">${escapeHtml(tpl.name)}</span>
          <span class="script-template-cat">${escapeHtml(tpl.category)}</span>
        </div>
        <div class="script-template-desc">${escapeHtml(tpl.description)}</div>
        <pre class="script-template-preview">${escapeHtml(tpl.code)}</pre>
        <div class="script-template-actions">
          <button type="button" class="snippet-btn tpl-copy-btn">Copy</button>
          <button type="button" class="snippet-btn snippet-btn-accent tpl-insert-btn">Insert</button>
        </div>
      `;
      const copyBtn = card.querySelector(".tpl-copy-btn");
      const insertBtn = card.querySelector(".tpl-insert-btn");
      copyBtn.addEventListener("click", () => copyTextWithFeedback(tpl.code, copyBtn));
      insertBtn.addEventListener("click", () => {
        setScriptMode("code");
        insertCodeIntoActiveScript(tpl.code);
      });
      els.scriptTemplatesDrawer.appendChild(card);
    }
  }

  function setScriptMode(mode) {
    state.activeScriptMode = mode === "builder" ? "builder" : "code";
    document.querySelectorAll(".scripts-mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.scriptMode === state.activeScriptMode);
    });
    if (els.scriptsCodeView) {
      els.scriptsCodeView.classList.toggle("hidden", state.activeScriptMode !== "code");
    }
    if (els.scriptsBuilderView) {
      els.scriptsBuilderView.classList.toggle("hidden", state.activeScriptMode !== "builder");
    }
    if (state.activeScriptMode === "builder") {
      renderScriptBuilder();
    }
  }

  function renderScriptBuilderActionOptions() {
    if (!els.scriptBuilderActionSelect || !scriptTemplates) return;
    const actions = scriptTemplates.getBuilderActionsForPhase(state.activeScriptSubtab);
    els.scriptBuilderActionSelect.innerHTML = actions
      .map((a) => `<option value="${escapeHtml(a.type)}">${escapeHtml(a.label)}</option>`)
      .join("");
  }

  function updateScriptBuilderPreview() {
    if (!els.scriptBuilderPreview || !scriptTemplates) return;
    const phase = state.activeScriptSubtab;
    const steps = state.scriptBuilderSteps[phase] || [];
    const code = scriptTemplates.generateScriptFromSteps(phase, steps);
    const displayCode = code || "// Add one or more steps above to generate a script";
    if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
      els.scriptBuilderPreview.innerHTML = scriptEditorEngine.highlightJsHtml(displayCode);
    } else {
      els.scriptBuilderPreview.textContent = displayCode;
    }
  }

  function renderScriptBuilder() {
    if (!els.scriptBuilderSteps || !scriptTemplates) return;
    renderScriptBuilderActionOptions();
    renderScriptBuilderContractOptions();
    const phase = state.activeScriptSubtab;
    const steps = state.scriptBuilderSteps[phase] || [];
    const actions = scriptTemplates.getBuilderActionsForPhase(phase);
    const labelByType = new Map(actions.map((a) => [a.type, a.label]));

    els.scriptBuilderSteps.innerHTML = "";
    if (!steps.length) {
      els.scriptBuilderSteps.innerHTML = `<div class="script-builder-empty">No steps yet. Choose an action above and click <strong>+ Add Step</strong> to build a script without writing code.</div>`;
      updateScriptBuilderPreview();
      return;
    }

    steps.forEach((step, idx) => {
      const card = document.createElement("div");
      card.className = "script-builder-step";

      const head = document.createElement("div");
      head.className = "script-builder-step-head";
      head.innerHTML = `<span class="script-builder-step-title">${idx + 1}. ${escapeHtml(labelByType.get(step.type) || step.type)}</span>`;
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "snippet-btn";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => {
        steps.splice(idx, 1);
        renderScriptBuilder();
      });
      head.appendChild(removeBtn);
      card.appendChild(head);

      const fields = document.createElement("div");
      fields.className = "script-builder-fields";

      const addInput = (label, fieldKey, placeholder = "") => {
        const wrap = document.createElement("div");
        wrap.className = "script-builder-field";
        const lbl = document.createElement("label");
        lbl.textContent = label;
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = step[fieldKey] ?? "";
        inp.placeholder = placeholder;
        inp.addEventListener("input", () => {
          step[fieldKey] = inp.value;
          updateScriptBuilderPreview();
        });
        wrap.appendChild(lbl);
        wrap.appendChild(inp);
        fields.appendChild(wrap);
      };

      const addSelect = (label, fieldKey, options, onChangeRender = false) => {
        const wrap = document.createElement("div");
        wrap.className = "script-builder-field";
        const lbl = document.createElement("label");
        lbl.textContent = label;
        const sel = document.createElement("select");
        for (const [val, text] of options) {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = text;
          if (step[fieldKey] === val) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener("change", () => {
          step[fieldKey] = sel.value;
          if (onChangeRender) renderScriptBuilder();
          else updateScriptBuilderPreview();
        });
        wrap.appendChild(lbl);
        wrap.appendChild(sel);
        fields.appendChild(wrap);
      };

      if (step.type === "set_env") {
        addInput("Variable Name", "key", "authToken");
        addSelect(
          "Value Source",
          "valueType",
          [
            ["string", "Fixed Text"],
            ["timestamp", "Current Timestamp"],
            ["random_email", "Random Email"],
            ["random_id", "Random ID"],
          ],
          true
        );
        if (!step.valueType || step.valueType === "string") {
          addInput("Value", "value", "myValue");
        }
      } else if (step.type === "set_col_var" || step.type === "set_header") {
        addInput(step.type === "set_header" ? "Header Name" : "Variable Name", "key");
        addInput("Value", "value");
      } else if (step.type === "remove_header") {
        addInput("Header Name", "key", "X-Custom-Header");
      } else if (step.type === "log_message") {
        addInput("Message", "message", "Sending request...");
      } else if (step.type === "assert_status") {
        addSelect(
          "Condition",
          "operator",
          [
            ["equals", "Equals"],
            ["is_2xx", "Is 2xx Success"],
            ["not_equals", "Not Equals"],
          ],
          true
        );
        if (step.operator !== "is_2xx") {
          addInput("Status Code", "expected", "200");
        }
      } else if (step.type === "assert_json_field") {
        addInput("JSON Path", "path", "data.id or 0.email");
        addSelect(
          "Condition",
          "operator",
          [
            ["exists", "Exists"],
            ["equals", "Equals"],
            ["not_equals", "Not Equals"],
            ["includes", "Includes"],
            ["is_array", "Is Array"],
            ["not_empty", "Not Empty"],
          ],
          true
        );
        if (step.operator === "equals" || step.operator === "not_equals" || step.operator === "includes") {
          addInput("Expected Value", "expected", "ok");
        }
      } else if (step.type === "extract_json_to_env") {
        addInput("JSON Path", "path", "token or data.access_token");
        addInput("Save As Variable", "varName", "authToken");
        addSelect("Scope", "scope", [
          ["environment", "Environment"],
          ["collection", "Collection"],
        ]);
      } else if (step.type === "assert_body_contains") {
        addInput("Expected Text", "text", "success");
      } else if (step.type === "assert_header") {
        addInput("Header Name", "headerName", "content-type");
        addSelect(
          "Condition",
          "operator",
          [
            ["exists", "Exists"],
            ["equals", "Equals"],
            ["includes", "Includes"],
          ],
          true
        );
        if (step.operator === "equals" || step.operator === "includes") {
          addInput("Expected Value", "expected", "application/json");
        }
      } else if (step.type === "extract_header_to_env") {
        addInput("Header Name", "headerName", "x-request-id");
        addInput("Save As Variable", "varName", "lastRequestId");
        addSelect("Scope", "scope", [
          ["environment", "Environment"],
          ["collection", "Collection"],
        ]);
      } else if (step.type === "log_response") {
        addInput("JSON Path (optional)", "path", "leave empty for full response");
      }

      card.appendChild(fields);
      els.scriptBuilderSteps.appendChild(card);
    });

    updateScriptBuilderPreview();
  }

  document.querySelectorAll(".script-subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".script-subtab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const which = btn.dataset.scriptTab;
      state.activeScriptSubtab = which;
      els.reqScriptBeforeWrap.classList.toggle("hidden", which !== "before");
      els.reqScriptAfterWrap.classList.toggle("hidden", which !== "after");
      hideScriptAutocomplete();
      updateScriptHighlight(which);
      renderScriptQuickSnippets();
      renderScriptTemplatesDrawer();
      updateScriptExampleBar();
      if (state.activeScriptMode === "builder") {
        renderScriptBuilder();
      }
    });
  });

  document.querySelectorAll(".scripts-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setScriptMode(btn.dataset.scriptMode));
  });

  if (els.scriptTemplatesToggle && els.scriptTemplatesDrawer) {
    els.scriptTemplatesToggle.addEventListener("click", () => {
      const opening = els.scriptTemplatesDrawer.classList.contains("hidden");
      els.scriptTemplatesDrawer.classList.toggle("hidden", !opening);
      els.scriptTemplatesToggle.textContent = opening ? "Templates ▴" : "Templates ▾";
      if (opening) renderScriptTemplatesDrawer();
    });
  }

  if (els.scriptCopyBtn) {
    els.scriptCopyBtn.addEventListener("click", () => {
      const editor = getActiveScriptEditor();
      const text = editor.value.trim() ? editor.value : getDefaultExampleForPhase(state.activeScriptSubtab);
      copyTextWithFeedback(text, els.scriptCopyBtn);
    });
  }

  if (els.scriptExampleCopyBtn) {
    els.scriptExampleCopyBtn.addEventListener("click", () => {
      copyTextWithFeedback(getDefaultExampleForPhase(state.activeScriptSubtab), els.scriptExampleCopyBtn);
    });
  }

  if (els.scriptExampleUseBtn) {
    els.scriptExampleUseBtn.addEventListener("click", () => {
      insertCodeIntoActiveScript(getDefaultExampleForPhase(state.activeScriptSubtab), { replace: true });
    });
  }

  if (els.scriptBuilderAddBtn) {
    els.scriptBuilderAddBtn.addEventListener("click", () => {
      if (!scriptTemplates || !els.scriptBuilderActionSelect) return;
      const phase = state.activeScriptSubtab;
      const type = els.scriptBuilderActionSelect.value;
      const actionDef = scriptTemplates.getBuilderActionsForPhase(phase).find((a) => a.type === type);
      if (!actionDef) return;
      state.scriptBuilderSteps[phase].push({ type, ...(actionDef.defaults || {}) });
      renderScriptBuilder();
    });
  }

  if (els.scriptBuilderContractSelect) {
    els.scriptBuilderContractSelect.addEventListener("change", () => {
      if (els.scriptBuilderFromContractBtn) {
        els.scriptBuilderFromContractBtn.disabled = !els.scriptBuilderContractSelect.value;
      }
    });
  }

  if (els.scriptBuilderFromContractBtn) {
    els.scriptBuilderFromContractBtn.addEventListener("click", () => {
      if (!scriptTemplates || !els.scriptBuilderContractSelect) return;
      const selectedId = els.scriptBuilderContractSelect.value;
      if (!selectedId) return;
      const contract = getAvailableContracts().find((c) => c.id === selectedId);
      if (!contract) return;
      const phase = state.activeScriptSubtab;
      const genSteps = scriptTemplates.buildBuilderStepsFromContract(contract, phase);
      if (genSteps.length > 0) {
        state.scriptBuilderSteps[phase] = [...(state.scriptBuilderSteps[phase] || []), ...genSteps];
        renderScriptBuilder();
      }
    });
  }

  if (els.saveContractBtn) {
    els.saveContractBtn.addEventListener("click", () => openSaveContractModal());
  }
  if (els.saveContractModalClose) {
    els.saveContractModalClose.addEventListener("click", closeSaveContractModal);
  }
  if (els.contractCancelBtn) {
    els.contractCancelBtn.addEventListener("click", closeSaveContractModal);
  }
  if (els.contractConfirmBtn) {
    els.contractConfirmBtn.addEventListener("click", () => saveContractFromModal());
  }

  renderHistory();
  renderContractsTab();

  if (els.scriptBuilderCopyBtn) {
    els.scriptBuilderCopyBtn.addEventListener("click", () => {
      if (!scriptTemplates) return;
      const phase = state.activeScriptSubtab;
      const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
      if (code) copyTextWithFeedback(code, els.scriptBuilderCopyBtn);
    });
  }

  if (els.scriptBuilderAppendBtn) {
    els.scriptBuilderAppendBtn.addEventListener("click", () => {
      if (!scriptTemplates) return;
      const phase = state.activeScriptSubtab;
      const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
      if (!code) return;
      setScriptMode("code");
      insertCodeIntoActiveScript(code, { replace: false });
    });
  }

  if (els.scriptBuilderApplyBtn) {
    els.scriptBuilderApplyBtn.addEventListener("click", () => {
      if (!scriptTemplates) return;
      const phase = state.activeScriptSubtab;
      const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
      if (!code) return;
      setScriptMode("code");
      insertCodeIntoActiveScript(code, { replace: true });
    });
  }

  renderScriptQuickSnippets();
  updateScriptExampleBar();

  // ── Script Autocomplete Controller ────────────────────────────────────
  const scriptAcState = {
    open: false,
    textarea: null,
    phase: "before",
    ctx: null,
    items: [],
    activeIndex: 0,
  };

  function hideScriptAutocomplete() {
    scriptAcState.open = false;
    scriptAcState.items = [];
    scriptAcState.ctx = null;
    if (els.scriptAutocompletePopup) {
      els.scriptAutocompletePopup.classList.add("hidden");
      els.scriptAutocompletePopup.innerHTML = "";
    }
  }

  function getCaretCoordinatesInScriptsView(textarea) {
    const container = textarea.closest(".scripts-code-view");
    if (!container) return { top: 40, left: 16 };
    const style = window.getComputedStyle(textarea);
    const mirror = document.createElement("div");
    mirror.style.position = "absolute";
    mirror.style.visibility = "hidden";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.wordBreak = "break-word";
    mirror.style.overflow = "hidden";
    mirror.style.boxSizing = "border-box";
    mirror.style.width = `${textarea.clientWidth}px`;
    mirror.style.padding = style.padding;
    mirror.style.fontFamily = style.fontFamily;
    mirror.style.fontSize = style.fontSize;
    mirror.style.lineHeight = style.lineHeight;
    mirror.style.tabSize = style.tabSize;

    const pos = textarea.selectionStart || 0;
    mirror.textContent = textarea.value.slice(0, pos);
    const marker = document.createElement("span");
    marker.textContent = "\u200b";
    mirror.appendChild(marker);
    document.body.appendChild(mirror);

    const taRect = textarea.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const lineHeight = parseFloat(style.lineHeight) || 18;
    const rawTop = taRect.top - containerRect.top + marker.offsetTop - textarea.scrollTop + lineHeight + 4;
    const rawLeft = taRect.left - containerRect.left + marker.offsetLeft - textarea.scrollLeft;

    document.body.removeChild(mirror);

    const maxLeft = Math.max(8, container.clientWidth - 260);
    return {
      top: Math.max(8, rawTop),
      left: Math.max(8, Math.min(rawLeft, maxLeft)),
    };
  }

  function renderScriptAutocomplete() {
    const popup = els.scriptAutocompletePopup;
    if (!popup || !scriptAcState.open || !scriptAcState.items.length) {
      hideScriptAutocomplete();
      return;
    }

    popup.innerHTML = scriptAcState.items
      .map((item, idx) => {
        const activeCls = idx === scriptAcState.activeIndex ? " active" : "";
        const kindCls = `script-ac-kind script-ac-kind-${escapeHtml(item.kind || "prop")}`;
        return `<div class="script-ac-item${activeCls}" role="option" data-ac-idx="${idx}" aria-selected="${idx === scriptAcState.activeIndex}"><span class="${kindCls}">${escapeHtml(item.kind || "")}</span><span class="script-ac-label">${escapeHtml(item.label)}</span><span class="script-ac-detail">${escapeHtml(item.detail || "")}</span></div>`;
      })
      .join("");

    const coords = getCaretCoordinatesInScriptsView(scriptAcState.textarea);
    popup.style.top = `${coords.top}px`;
    popup.style.left = `${coords.left}px`;
    popup.classList.remove("hidden");

    const activeEl = popup.querySelector(".script-ac-item.active");
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }

  function acceptScriptCompletion(index) {
    if (!scriptAcState.open || !scriptAcState.textarea || !scriptEditorEngine) return;
    const item = scriptAcState.items[index ?? scriptAcState.activeIndex];
    if (!item) return;
    const ta = scriptAcState.textarea;
    const applied = scriptEditorEngine.applyCompletion(ta.value, scriptAcState.ctx, item);
    ta.value = applied.value;
    ta.setSelectionRange(applied.cursorPos, applied.cursorPos);
    hideScriptAutocomplete();
    ta.dispatchEvent(new Event("input"));
    ta.focus();
    // If the inserted text ends with '.', immediately open member completions
    if (applied.value.slice(0, applied.cursorPos).endsWith(".")) {
      triggerScriptAutocomplete(ta, scriptAcState.phase, false);
    }
  }

  function triggerScriptAutocomplete(textarea, phase, force = false) {
    if (!scriptEditorEngine || !els.scriptAutocompletePopup) return;
    const { merged } = getEffectiveVariables();
    const variables = Object.keys(merged || {});
    const ctx = scriptEditorEngine.getScriptCompletions(textarea.value, textarea.selectionStart, {
      phase,
      variables,
      force,
    });
    if (!ctx.items.length) {
      hideScriptAutocomplete();
      return;
    }
    scriptAcState.open = true;
    scriptAcState.textarea = textarea;
    scriptAcState.phase = phase;
    scriptAcState.ctx = ctx;
    scriptAcState.items = ctx.items.slice(0, 14);
    scriptAcState.activeIndex = 0;
    renderScriptAutocomplete();
  }

  if (els.scriptAutocompletePopup) {
    els.scriptAutocompletePopup.addEventListener("mousedown", (e) => {
      const row = e.target.closest(".script-ac-item");
      if (!row) return;
      e.preventDefault();
      acceptScriptCompletion(Number(row.dataset.acIdx));
    });
  }

  function bindScriptEditor(textarea, phase) {
    if (!textarea) return;
    textarea.addEventListener("input", () => {
      const active = state.openTabs.find((t) => t.id === state.activeTabId);
      if (active) {
        active.scripts = active.scripts || { beforeRequest: "", afterResponse: "" };
        if (phase === "after") active.scripts.afterResponse = textarea.value;
        else active.scripts.beforeRequest = textarea.value;
        refreshTabDirtyState(active);
      }
      updateScriptHighlight(phase);
      updateScriptIndicators();
      triggerScriptAutocomplete(textarea, phase, false);
    });

    textarea.addEventListener("scroll", () => {
      const backdrop = phase === "after" ? els.reqScriptAfterBackdrop : els.reqScriptBeforeBackdrop;
      if (backdrop) {
        backdrop.scrollTop = textarea.scrollTop;
        backdrop.scrollLeft = textarea.scrollLeft;
      }
      if (scriptAcState.open && scriptAcState.textarea === textarea) {
        renderScriptAutocomplete();
      }
    });

    textarea.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
        e.preventDefault();
        triggerScriptAutocomplete(textarea, phase, true);
        return;
      }

      if (scriptAcState.open && scriptAcState.textarea === textarea) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          scriptAcState.activeIndex = (scriptAcState.activeIndex + 1) % scriptAcState.items.length;
          renderScriptAutocomplete();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          scriptAcState.activeIndex =
            (scriptAcState.activeIndex - 1 + scriptAcState.items.length) % scriptAcState.items.length;
          renderScriptAutocomplete();
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          acceptScriptCompletion(scriptAcState.activeIndex);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          hideScriptAutocomplete();
          return;
        }
      } else if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = textarea.value.slice(0, start) + "  " + textarea.value.slice(end);
        textarea.setSelectionRange(start + 2, start + 2);
        textarea.dispatchEvent(new Event("input"));
      }
    });

    textarea.addEventListener("blur", () => {
      setTimeout(() => {
        if (scriptAcState.textarea === textarea) hideScriptAutocomplete();
      }, 120);
    });

    textarea.addEventListener("click", () => {
      hideScriptAutocomplete();
    });
  }

  bindScriptEditor(els.reqScriptBefore, "before");
  bindScriptEditor(els.reqScriptAfter, "after");
  updateScriptHighlight("before");
  updateScriptHighlight("after");

  // Body mode & editor listeners
  document.querySelectorAll('input[name="body-mode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const body = ensureTabBody(getActiveTab());
      body.mode = radio.value;
      renderBodyEditor(body);
    });
  });

  els.bodyRawFormat.addEventListener("change", () => {
    const body = ensureTabBody(getActiveTab());
    body.rawFormat = els.bodyRawFormat.value;
    updateRawHighlight();
  });

  els.bodyBeautifyBtn.addEventListener("click", () => {
    const body = ensureTabBody(getActiveTab());
    try {
      const formatted = JSON.stringify(JSON.parse(els.reqBody.value), null, 2);
      els.reqBody.value = formatted;
      body.raw = formatted;
      updateRawHighlight();
    } catch (_) {
      // Invalid JSON — leave as-is
    }
  });

  els.reqBody.addEventListener("input", () => {
    const body = ensureTabBody(getActiveTab());
    body.raw = els.reqBody.value;
    updateRawHighlight();
  });

  els.reqBody.addEventListener("scroll", () => {
    els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
    els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
  });

  els.bodyFormdataAdd.addEventListener("click", () => {
    const body = ensureTabBody(getActiveTab());
    body.formData.push({ enabled: true, key: "", type: "text", value: "", file: null });
    renderFormDataRows(body);
  });

  els.bodyUrlencodedAdd.addEventListener("click", () => {
    const body = ensureTabBody(getActiveTab());
    body.urlencoded.push({ enabled: true, key: "", value: "" });
    renderUrlencodedRows(body);
  });

  els.bodyBinarySelectBtn.addEventListener("click", () => {
    els.bodyBinaryInput.click();
  });

  els.bodyBinaryInput.addEventListener("change", async () => {
    const file = els.bodyBinaryInput.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const body = ensureTabBody(getActiveTab());
    body.binary = {
      name: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
      bytes: new Uint8Array(buf),
    };
    els.bodyBinaryInput.value = "";
    renderBinaryInfo(body);
  });

  els.bodyBinaryClearBtn.addEventListener("click", () => {
    const body = ensureTabBody(getActiveTab());
    body.binary = null;
    renderBinaryInfo(body);
  });

  els.bodyGqlQuery.addEventListener("input", () => {
    const body = ensureTabBody(getActiveTab());
    body.graphql = body.graphql || { query: "", variables: "" };
    body.graphql.query = els.bodyGqlQuery.value;
  });

  els.bodyGqlVars.addEventListener("input", () => {
    const body = ensureTabBody(getActiveTab());
    body.graphql = body.graphql || { query: "", variables: "" };
    body.graphql.variables = els.bodyGqlVars.value;
    updateGqlVarsHighlight();
  });

  els.bodyGqlVars.addEventListener("scroll", () => {
    els.bodyGqlVarsBackdrop.scrollTop = els.bodyGqlVars.scrollTop;
    els.bodyGqlVarsBackdrop.scrollLeft = els.bodyGqlVars.scrollLeft;
  });

  function initThemeSwitcher() {
    const themeApi = window.PostmanTheme;
    if (!themeApi) return;

    const currentId = themeApi.initTheme();

    function updateTrigger(themeId) {
      const meta = themeApi.getThemeMeta(themeId);
      if (els.themeCurrentLabel) {
        els.themeCurrentLabel.textContent = meta.label;
      }
      if (els.themeCurrentSwatch && meta.swatch) {
        els.themeCurrentSwatch.style.background = `linear-gradient(135deg, ${meta.swatch[0]} 45%, ${meta.swatch[2]} 100%)`;
      }
    }

    function closeThemeMenu() {
      if (!els.themeMenu || !els.themeSwitcherBtn) return;
      els.themeMenu.classList.add("hidden");
      els.themeSwitcherBtn.setAttribute("aria-expanded", "false");
    }

    function renderThemeMenu(activeId) {
      if (!els.themeMenu) return;
      els.themeMenu.innerHTML = "";
      for (const theme of themeApi.THEMES) {
        const isActive = theme.id === activeId;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `theme-option${isActive ? " active" : ""}`;
        btn.setAttribute("role", "menuitemradio");
        btn.setAttribute("aria-checked", isActive ? "true" : "false");
        btn.dataset.themeId = theme.id;

        const swatches = document.createElement("span");
        swatches.className = "theme-swatches";
        for (const color of theme.swatch) {
          const chip = document.createElement("span");
          chip.className = "theme-swatch-chip";
          chip.style.background = color;
          swatches.appendChild(chip);
        }

        const metaWrap = document.createElement("span");
        metaWrap.className = "theme-option-meta";
        const label = document.createElement("span");
        label.className = "theme-option-label";
        label.textContent = theme.label;
        const desc = document.createElement("span");
        desc.className = "theme-option-desc";
        desc.textContent = theme.description;
        metaWrap.appendChild(label);
        metaWrap.appendChild(desc);

        const check = document.createElement("span");
        check.className = "theme-option-check";
        check.textContent = isActive ? "✓" : "";

        btn.appendChild(swatches);
        btn.appendChild(metaWrap);
        btn.appendChild(check);

        btn.addEventListener("click", () => {
          const next = themeApi.setTheme(theme.id);
          updateTrigger(next);
          renderThemeMenu(next);
          closeThemeMenu();
        });

        els.themeMenu.appendChild(btn);
      }
    }

    updateTrigger(currentId);
    renderThemeMenu(currentId);

    if (els.themeSwitcherBtn && els.themeMenu) {
      els.themeSwitcherBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = !els.themeMenu.classList.contains("hidden");
        if (isOpen) {
          closeThemeMenu();
        } else {
          renderThemeMenu(themeApi.getCurrentTheme());
          els.themeMenu.classList.remove("hidden");
          els.themeSwitcherBtn.setAttribute("aria-expanded", "true");
        }
      });

      document.addEventListener("click", (e) => {
        if (els.themeSwitcher && !els.themeSwitcher.contains(e.target)) {
          closeThemeMenu();
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          closeThemeMenu();
        }
      });
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Collection Context Menu, Modals & Collection Runner
  // ═══════════════════════════════════════════════════════════════════════

  const MOCKS_STORAGE_KEY = "postman-lightweight.mocks.v1";
  const MONITORS_STORAGE_KEY = "postman-lightweight.monitors.v1";

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJsonStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // Ignore quota errors
    }
  }

  const colUiState = {
    contextColId: null,
    contextReq: null,
    activeForkColId: null,
    activeMoveColId: null,
    selectedMoveWsId: null,
    activeRenameColId: null,
    activeRenameReq: null,
    activeMockColId: null,
    activeMockDraft: null,
    activeMonitorColId: null,
    activeGenTestsColId: null,
    activeGenTests: [],
    activeGenSpecColId: null,
    activeGenSpec: null,
    activeGenSpecFormat: "json",
    mocksByCol: loadJsonStorage(MOCKS_STORAGE_KEY, {}),
    monitors: loadJsonStorage(MONITORS_STORAGE_KEY, []),
    runner: {
      collectionId: null,
      requests: [],
      selectedIds: new Set(),
      orderIds: [],
      iterationRows: [],
      iterationFormat: "none",
      runType: "functional",
      runMethod: "local",
      results: [],
      running: false,
      abortController: null,
    },
  };

  function getCollectionObject(collectionId) {
    const summary = state.collections.find((c) => c.id === collectionId);
    const detail = state.collectionDetails.get(collectionId);
    if (detail && !detail.error) {
      return {
        ...summary,
        ...detail,
        id: collectionId,
        name: (summary && summary.name) || detail.name || "Collection",
        items: Array.isArray(detail.items) ? detail.items : [],
      };
    }
    return summary || null;
  }

  function persistLocalCollectionSnapshot(colObj) {
    if (!localStore || !colObj) return;
    if (!state.localData) state.localData = localStore.createDefaultData();
    const idx = state.localData.collections.findIndex((c) => c.id === colObj.id);
    if (idx >= 0) {
      state.localData.collections[idx] = colObj;
    } else {
      state.localData.collections.push(colObj);
    }
    localStore.saveLocalData(state.localData);
  }

  function isCloudWorkspaceActive() {
    return Boolean(
      invoke &&
      !state.isOfflineMode &&
      state.selectedWorkspaceId &&
      state.selectedWorkspaceId !== LOCAL_WORKSPACE_ID
    );
  }

  function serializeCollectionItemsForCloud(items) {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const isFolder =
        item.$kind === "folder" ||
        item.$kind === "collection" ||
        (Array.isArray(item.items) && item.items.length > 0 && !item.method && !item.url);
      if (isFolder) {
        return {
          id: item.id || "",
          name: item.name || "Untitled Folder",
          $kind: "folder",
          description: item.description ?? null,
          auth: item.auth ?? null,
          scripts: item.scripts ?? null,
          items: serializeCollectionItemsForCloud(item.items || []),
        };
      }
      return {
        id: item.id || "",
        name: item.name || "Untitled Request",
        $kind: "http-request",
        method: item.method || "GET",
        url: item.url || "",
        description: item.description ?? null,
        headers: item.headers ?? null,
        queryParams: item.queryParams ?? null,
        body: item.body ?? null,
        auth: item.auth ?? null,
        scripts: item.scripts ?? null,
        examples: item.examples ?? null,
        items: [],
      };
    });
  }

  async function syncCloudCollectionUpdate(colObj, { isNew = false } = {}) {
    if (!isCloudWorkspaceActive() || !colObj) return;
    const workspaceId = state.selectedWorkspaceId;
    const colId = colObj.id;
    state.revalidatingIds.add(colId);
    renderTree();
    try {
      const payload = {
        workspaceId,
        collectionId: isNew ? null : colId,
        collection: {
          name: colObj.name || "Untitled Collection",
          description: colObj.description ?? null,
          auth: colObj.auth ?? null,
          variables: colObj.id ? getCollectionVars(colObj.id) : (colObj.variables ?? null),
          items: serializeCollectionItemsForCloud(colObj.items || []),
        },
      };
      await invoke("update_collection", { payload });
      if (isNew) {
        await loadCollections(workspaceId, { forceRefresh: true });
      }
    } catch (err) {
      console.error("Failed to sync collection update to Postman Cloud:", err);
      window.alert(`Failed to sync collection "${colObj.name}" to Postman Cloud:\n${err}`);
    } finally {
      state.revalidatingIds.delete(colId);
      renderTree();
    }
  }

  function syncCollectionIntoViewState(
    colObj,
    { insertAfterId = null, syncCloud = true, isNew = false } = {}
  ) {
    const cloudMode = isCloudWorkspaceActive();
    const isLocalCol = !cloudMode;
    const workspaceId = cloudMode
      ? state.selectedWorkspaceId
      : colObj.workspaceId || LOCAL_WORKSPACE_ID;

    const summary = {
      id: colObj.id,
      name: colObj.name,
      $kind: "collection",
      isLocal: isLocalCol,
      workspaceId,
      forkedFrom: colObj.forkedFrom || null,
    };
    const detail = {
      ...colObj,
      isLocal: isLocalCol,
      workspaceId,
      loading: false,
      error: null,
      items: Array.isArray(colObj.items) ? colObj.items : [],
    };
    const existingIdx = state.collections.findIndex((c) => c.id === colObj.id);
    if (existingIdx >= 0) {
      state.collections[existingIdx] = summary;
    } else if (insertAfterId) {
      const afterIdx = state.collections.findIndex((c) => c.id === insertAfterId);
      if (afterIdx >= 0) {
        state.collections.splice(afterIdx + 1, 0, summary);
      } else {
        state.collections.push(summary);
      }
    } else {
      state.collections.push(summary);
    }
    state.collectionDetails.set(colObj.id, detail);

    if (cloudMode) {
      state.collectionsByWorkspace.set(workspaceId, [...state.collections]);
      if (cloudCacheMod) {
        cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, workspaceId, [...state.collections], 25);
        cloudCacheMod.setEntry(cloudCache.collectionDetails, colObj.id, detail);
        persistCloudCache();
      }
      renderTree();
      if (syncCloud) {
        syncCloudCollectionUpdate(detail, { isNew });
      }
    } else {
      persistLocalCollectionSnapshot(detail);
      renderTree();
    }
  }

  async function ensureEditableCollection(collectionId) {
    await ensureCollectionLoaded(collectionId);
    const colObj = getCollectionObject(collectionId);
    if (!colObj) return null;
    return {
      ...colObj,
      items: Array.isArray(colObj.items) ? JSON.parse(JSON.stringify(colObj.items)) : [],
    };
  }

  function getAvailableWorkspaces() {
    const list = [];
    const seen = new Set();
    const pushWs = (id, name, isLocal = false, isPrivate = true) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      list.push({ id, name: name || id, isLocal, isPrivate });
    };
    pushWs(LOCAL_WORKSPACE_ID, "Local Workspace", true, true);
    if (Array.isArray(state.workspaces)) {
      for (const ws of state.workspaces) {
        pushWs(ws.id, ws.name || ws.id, ws.id === LOCAL_WORKSPACE_ID, ws.visibility !== "public");
      }
    }
    if (Array.isArray(cloudCache?.workspaces)) {
      for (const ws of cloudCache.workspaces) {
        pushWs(ws.id, ws.name || ws.id, false, ws.visibility !== "public");
      }
    }
    return list;
  }

  function showModalStatus(el, text, isError = false) {
    if (!el) return;
    el.className = `sync-status-msg ${isError ? "is-error" : "is-success"}`;
    el.textContent = text;
    el.classList.remove("hidden");
  }

  function hideModalStatus(el) {
    if (!el) return;
    el.className = "sync-status-msg hidden";
    el.textContent = "";
  }

  // --- Context Menu ---
  const ctxMenu = document.getElementById("col-context-menu");
  const sortSubmenu = document.getElementById("col-sort-submenu");
  const moreSubmenu = document.getElementById("col-more-submenu");

  function closeCollectionContextMenu() {
    if (ctxMenu) ctxMenu.classList.add("hidden");
    if (sortSubmenu) sortSubmenu.classList.add("hidden");
    if (moreSubmenu) moreSubmenu.classList.add("hidden");
  }

  function openCollectionContextMenu(collectionId, clientX, clientY) {
    if (!ctxMenu) return;
    closeRequestContextMenu();
    colUiState.contextColId = collectionId;
    if (sortSubmenu) sortSubmenu.classList.add("hidden");
    if (moreSubmenu) moreSubmenu.classList.add("hidden");
    ctxMenu.classList.remove("hidden");

    const menuWidth = 225;
    const menuHeight = 360;
    const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - menuHeight - 8);
    ctxMenu.style.left = `${Math.min(Math.max(8, clientX), maxLeft)}px`;
    ctxMenu.style.top = `${Math.min(Math.max(8, clientY), maxTop)}px`;
  }

  if (ctxMenu) {
    ctxMenu.querySelectorAll(".ctx-submenu-wrap").forEach((wrap) => {
      const trigger = wrap.querySelector(".ctx-has-sub");
      const sub = wrap.querySelector(".ctx-submenu");
      if (!trigger || !sub) return;
      wrap.addEventListener("mouseenter", () => {
        if (sortSubmenu) sortSubmenu.classList.add("hidden");
        if (moreSubmenu) moreSubmenu.classList.add("hidden");
        sub.classList.remove("hidden");
      });
    });

    ctxMenu.addEventListener("click", async (e) => {
      const item = e.target.closest(".ctx-menu-item");
      if (!item || item.classList.contains("ctx-has-sub")) return;
      const action = item.dataset.action;
      const colId = colUiState.contextColId;
      closeCollectionContextMenu();
      if (!colId || !action) return;
      await handleCollectionAction(action, colId);
    });

    document.addEventListener("click", (e) => {
      if (!ctxMenu.classList.contains("hidden") && !ctxMenu.contains(e.target)) {
        closeCollectionContextMenu();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeCollectionContextMenu();
      const activeColId = colUiState.contextColId || state.collections[0]?.id;
      if (!activeColId) return;
      const target = e.target;
      const inInput =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (inInput) return;

      if (e.metaKey && e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        openForkModal(activeColId);
      } else if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        openRenameModal(activeColId);
      } else if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        handleCollectionAction("duplicate", activeColId);
      }
    });
  }

  // --- Request Context Menu ---
  const reqCtxMenu = document.getElementById("request-context-menu");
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

  function closeRequestContextMenu() {
    if (reqCtxMenu) reqCtxMenu.classList.add("hidden");
    if (reqCopyAsSubmenu) reqCopyAsSubmenu.classList.add("hidden");
    colUiState.contextReq = null;
  }

  function openRequestContextMenu(collectionId, requestId, requestName, pathParts, clientX, clientY) {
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

  async function handleCollectionAction(action, colId) {
    if (!collectionOps) return;

    if (action === "add-request") {
      const editable = await ensureEditableCollection(colId);
      if (!editable) return;
      const res = collectionOps.addRequestToItems(editable.items, {
        name: "New Request",
        method: "GET",
        url: "https://",
      });
      editable.items = res.items;
      editable.isLocal = true;
      state.expandedIds.add(colId);
      syncCollectionIntoViewState(editable);
      selectRequest(res.request, [editable.name], colId);
      return;
    }

    if (action === "add-folder") {
      const folderName = window.prompt("Folder name:", "New Folder");
      if (!folderName || !folderName.trim()) return;
      const editable = await ensureEditableCollection(colId);
      if (!editable) return;
      const res = collectionOps.addFolderToItems(editable.items, folderName.trim());
      editable.items = res.items;
      editable.isLocal = true;
      state.expandedIds.add(colId);
      state.expandedIds.add(res.folder.id);
      syncCollectionIntoViewState(editable);
      return;
    }

    if (action === "run") {
      await openCollectionRunnerTab(colId);
      return;
    }

    if (action === "move") {
      await openMoveModal(colId);
      return;
    }

    if (action === "fork") {
      await openForkModal(colId);
      return;
    }

    if (action === "rename") {
      openRenameModal(colId);
      return;
    }

    if (action === "duplicate") {
      const editable = await ensureEditableCollection(colId);
      if (!editable) return;
      const cloned = collectionOps.duplicateCollection(editable);
      if (!isCloudWorkspaceActive()) {
        cloned.isLocal = true;
      }
      syncCollectionIntoViewState(cloned, { insertAfterId: colId, isNew: true });
      state.expandedIds.add(cloned.id);
      renderTree();
      return;
    }

    if (action === "sort-name-asc" || action === "sort-name-desc" || action === "sort-method") {
      const mode = action.replace("sort-", "");
      const editable = await ensureEditableCollection(colId);
      if (!editable) return;
      editable.items = collectionOps.sortCollectionItems(editable.items, mode, true);
      if (!isCloudWorkspaceActive()) {
        editable.isLocal = true;
      }
      syncCollectionIntoViewState(editable);
      return;
    }

    if (action === "delete") {
      const colObj = getCollectionObject(colId);
      if (!colObj) return;
      const cloudMode = isCloudWorkspaceActive();
      const promptMsg = cloudMode
        ? `Delete collection "${colObj.name}" from Postman Cloud? This cannot be undone.`
        : `Delete collection "${colObj.name}"? This cannot be undone.`;
      if (!window.confirm(promptMsg)) return;

      if (cloudMode) {
        state.revalidatingIds.add(colId);
        renderTree();
        try {
          await invoke("delete_collection", { collectionId: colId });
        } catch (err) {
          state.revalidatingIds.delete(colId);
          renderTree();
          window.alert(`Failed to delete collection "${colObj.name}" from Postman Cloud:\n${err}`);
          return;
        }
        state.revalidatingIds.delete(colId);
      }

      state.collections = state.collections.filter((c) => c.id !== colId);
      state.collectionDetails.delete(colId);
      if (cloudMode) {
        const wsId = state.selectedWorkspaceId;
        state.collectionsByWorkspace.set(wsId, [...state.collections]);
        if (cloudCacheMod) {
          cloudCacheMod.setEntry(cloudCache.collectionsByWorkspace, wsId, [...state.collections], 25);
          if (cloudCache.collectionDetails && cloudCache.collectionDetails[colId]) {
            delete cloudCache.collectionDetails[colId];
          }
          persistCloudCache();
        }
        if (els.collectionCount) {
          els.collectionCount.textContent = String(state.collections.length);
        }
      } else if (state.localData && Array.isArray(state.localData.collections)) {
        state.localData.collections = state.localData.collections.filter((c) => c.id !== colId);
        if (localStore) localStore.saveLocalData(state.localData);
      }
      const tabsToClose = state.openTabs
        .filter((t) => t.collectionId === colId)
        .map((t) => t.id);
      for (const tid of tabsToClose) closeTab(tid, { force: true, skipHistory: true });
      renderTree();
      return;
    }

    if (action === "create-mock") {
      await openMockModal(colId);
      return;
    }

    if (action === "create-monitor") {
      openMonitorModal(colId);
      return;
    }

    if (action === "generate-tests") {
      await openGenTestsModal(colId);
      return;
    }

    if (action === "generate-spec") {
      await openGenSpecModal(colId);
      return;
    }

    if (action === "export") {
      await openExportCollectionModal(colId);
      return;
    }
  }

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

  async function openForkModal(colId) {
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

  async function openMoveModal(colId) {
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

  function openRenameModal(colId) {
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

  function openRenameRequestModal(colId, reqId, currentName) {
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

  // --- Mock Server Modal ---
  const mockModal = document.getElementById("mock-modal");
  const mockBaseUrl = document.getElementById("mock-base-url");
  const mockRoutesList = document.getElementById("mock-routes-list");
  const mockStatusMsg = document.getElementById("mock-status-msg");

  function renderMockRoutesList(draft, targetEl) {
    if (!targetEl || !draft) return;
    const routes = Array.isArray(draft.routes) ? draft.routes : [];
    if (!routes.length) {
      targetEl.innerHTML = `<div class="runner-hint">No requests in this collection to mock.</div>`;
      return;
    }
    targetEl.innerHTML = routes
      .map(
        (r, i) => `<div class="mock-route-row">
          <span class="method-badge method-${escapeHtml(r.method || "GET")}">${escapeHtml(r.method || "GET")}</span>
          <span class="mock-route-path" title="${escapeHtml(r.path || "/")}">${escapeHtml(r.path || "/")}</span>
          <input type="number" class="text-input mock-status-in" data-idx="${i}" value="${Number(r.status || 200)}" min="100" max="599" title="Status code" />
          <input type="number" class="text-input mock-delay-in" data-idx="${i}" value="${Number(r.delayMs || 0)}" min="0" max="30000" title="Delay ms" />
        </div>`
      )
      .join("");
    targetEl.querySelectorAll(".mock-status-in").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.idx);
        if (draft.routes[idx]) draft.routes[idx].status = Number(inp.value) || 200;
      });
    });
    targetEl.querySelectorAll(".mock-delay-in").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.idx);
        if (draft.routes[idx]) draft.routes[idx].delayMs = Math.max(0, Number(inp.value) || 0);
      });
    });
  }

  async function openMockModal(colId) {
    if (!mockModal || !collectionOps) return;
    await ensureCollectionLoaded(colId);
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    colUiState.activeMockColId = colId;
    const existing = colUiState.mocksByCol[colId];
    const draft = existing
      ? JSON.parse(JSON.stringify(existing))
      : collectionOps.createMockConfig(colObj);
    colUiState.activeMockDraft = draft;
    if (mockBaseUrl) mockBaseUrl.value = draft.baseUrl || "http://localhost:4010";
    document.getElementById("mock-modal-title").textContent = `Mock Server — ${colObj.name}`;
    hideModalStatus(mockStatusMsg);
    renderMockRoutesList(draft, mockRoutesList);
    mockModal.classList.remove("hidden");
  }

  function closeMockModal() {
    if (mockModal) mockModal.classList.add("hidden");
  }

  if (mockModal) {
    document.getElementById("mock-modal-close")?.addEventListener("click", closeMockModal);
    document.getElementById("mock-cancel-btn")?.addEventListener("click", closeMockModal);
    document.getElementById("mock-save-btn")?.addEventListener("click", () => {
      if (!colUiState.activeMockColId || !colUiState.activeMockDraft) return;
      colUiState.activeMockDraft.baseUrl = mockBaseUrl?.value?.trim() || "http://localhost:4010";
      colUiState.mocksByCol[colUiState.activeMockColId] = colUiState.activeMockDraft;
      saveJsonStorage(MOCKS_STORAGE_KEY, colUiState.mocksByCol);
      showModalStatus(mockStatusMsg, "Mock configuration saved locally.");
      renderRunnerMockPane(colUiState.activeMockColId);
    });
    document.getElementById("mock-export-btn")?.addEventListener("click", async () => {
      if (!colUiState.activeMockDraft) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(colUiState.activeMockDraft, null, 2));
        showModalStatus(mockStatusMsg, "Copied mock rules JSON to clipboard.");
      } catch (_) {
        showModalStatus(mockStatusMsg, "Clipboard unavailable.", true);
      }
    });
  }

  // --- Monitor Modal ---
  const monitorModal = document.getElementById("monitor-modal");
  const monitorNameInput = document.getElementById("monitor-name-input");
  const monitorIntervalSelect = document.getElementById("monitor-interval-select");
  const monitorExistingList = document.getElementById("monitor-existing-list");
  const monitorStatusMsg = document.getElementById("monitor-status-msg");

  function renderMonitorList(colId, targetEl) {
    if (!targetEl) return;
    const list = colUiState.monitors.filter((m) => m.collectionId === colId);
    if (!list.length) {
      targetEl.innerHTML = `<div class="runner-hint">No monitors configured for this collection.</div>`;
      return;
    }
    targetEl.innerHTML = list
      .map(
        (m) => `<div class="monitor-row">
          <div>
            <strong>${escapeHtml(m.name)}</strong>
            <div class="runner-hint">Every ${m.intervalMinutes} min</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="monitor-status-pill ${m.status === "paused" ? "paused" : "active"}">${escapeHtml(m.status || "active")}</span>
            <button type="button" class="btn btn-ghost btn-xs mon-toggle-btn" data-id="${escapeHtml(m.id)}">${m.status === "paused" ? "Resume" : "Pause"}</button>
            <button type="button" class="btn btn-ghost btn-xs mon-del-btn" data-id="${escapeHtml(m.id)}">✕</button>
          </div>
        </div>`
      )
      .join("");
    targetEl.querySelectorAll(".mon-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mon = colUiState.monitors.find((m) => m.id === btn.dataset.id);
        if (!mon) return;
        mon.status = mon.status === "paused" ? "active" : "paused";
        saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
        renderMonitorList(colId, monitorExistingList);
        renderMonitorList(colId, document.getElementById("runner-schedule-list"));
      });
    });
    targetEl.querySelectorAll(".mon-del-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        colUiState.monitors = colUiState.monitors.filter((m) => m.id !== btn.dataset.id);
        saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
        renderMonitorList(colId, monitorExistingList);
        renderMonitorList(colId, document.getElementById("runner-schedule-list"));
      });
    });
  }

  function openMonitorModal(colId) {
    if (!monitorModal) return;
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    colUiState.activeMonitorColId = colId;
    document.getElementById("monitor-modal-title").textContent = `Monitor — ${colObj.name}`;
    if (monitorNameInput) monitorNameInput.value = `${colObj.name} Monitor`;
    hideModalStatus(monitorStatusMsg);
    renderMonitorList(colId, monitorExistingList);
    monitorModal.classList.remove("hidden");
  }

  function closeMonitorModal() {
    if (monitorModal) monitorModal.classList.add("hidden");
  }

  if (monitorModal) {
    document.getElementById("monitor-modal-close")?.addEventListener("click", closeMonitorModal);
    document.getElementById("monitor-cancel-btn")?.addEventListener("click", closeMonitorModal);
    document.getElementById("monitor-create-btn")?.addEventListener("click", () => {
      const colId = colUiState.activeMonitorColId;
      const colObj = getCollectionObject(colId);
      if (!colObj || !collectionOps) return;
      const mon = collectionOps.createMonitorConfig(colObj, {
        name: monitorNameInput?.value?.trim() || `${colObj.name} Monitor`,
        intervalMinutes: Number(monitorIntervalSelect?.value) || 60,
        environmentKey: state.activeEnvKey || "",
        enabled: true,
      });
      mon.status = "active";
      colUiState.monitors.push(mon);
      saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
      renderMonitorList(colId, monitorExistingList);
      renderMonitorList(colId, document.getElementById("runner-schedule-list"));
      showModalStatus(monitorStatusMsg, `Created monitor "${mon.name}".`);
    });
  }

  // --- Generate Tests Modal ---
  const genTestsModal = document.getElementById("gen-tests-modal");
  const genTestsList = document.getElementById("gen-tests-list");
  const genTestsStatusMsg = document.getElementById("gen-tests-status-msg");

  async function openGenTestsModal(colId) {
    if (!genTestsModal || !collectionOps) return;
    await ensureCollectionLoaded(colId);
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    const generated = collectionOps.generateTestsForCollection(colObj);
    colUiState.activeGenTestsColId = colId;
    colUiState.activeGenTests = generated;
    document.getElementById("gen-tests-modal-title").textContent = `Generate Tests — ${colObj.name}`;
    document.getElementById("gen-tests-meta").textContent =
      `Generated ${generated.length} pm.test(...) script${generated.length === 1 ? "" : "s"} for requests in this collection.`;
    hideModalStatus(genTestsStatusMsg);
    if (genTestsList) {
      genTestsList.innerHTML = generated.length
        ? generated
            .map(
              (g) => `<div class="gen-test-card">
                <div class="gen-test-head">
                  <span class="method-badge method-${escapeHtml(g.method)}">${escapeHtml(g.method)}</span>
                  <span>${escapeHtml(g.name)}</span>
                </div>
                <pre class="gen-test-code">${escapeHtml(g.script)}</pre>
              </div>`
            )
            .join("")
        : `<div class="runner-hint">No requests in this collection.</div>`;
    }
    genTestsModal.classList.remove("hidden");
  }

  function closeGenTestsModal() {
    if (genTestsModal) genTestsModal.classList.add("hidden");
  }

  if (genTestsModal) {
    document.getElementById("gen-tests-modal-close")?.addEventListener("click", closeGenTestsModal);
    document.getElementById("gen-tests-cancel-btn")?.addEventListener("click", closeGenTestsModal);
    document.getElementById("gen-tests-copy-btn")?.addEventListener("click", async () => {
      const text = colUiState.activeGenTests.map((g) => `// ${g.method} ${g.name}\n${g.script}`).join("\n\n");
      try {
        await navigator.clipboard.writeText(text);
        showModalStatus(genTestsStatusMsg, "Copied all generated tests.");
      } catch (_) {
        showModalStatus(genTestsStatusMsg, "Clipboard unavailable.", true);
      }
    });
    document.getElementById("gen-tests-apply-btn")?.addEventListener("click", async () => {
      const colId = colUiState.activeGenTestsColId;
      if (!colId) return;
      const editable = await ensureEditableCollection(colId);
      if (!editable) return;
      const byId = new Map(colUiState.activeGenTests.map((g) => [g.requestId, g.script]));
      const applyRec = (items) => {
        for (const item of items || []) {
          if (Array.isArray(item.items) && item.items.length && !item.method) {
            applyRec(item.items);
          } else if (byId.has(item.id)) {
            item.scripts = { ...(item.scripts || {}), postResponse: byId.get(item.id) };
          }
        }
      };
      applyRec(editable.items);
      editable.isLocal = true;
      syncCollectionIntoViewState(editable);
      showModalStatus(genTestsStatusMsg, `Applied generated tests to ${byId.size} request(s).`);
    });
  }

  // --- Generate Specification Modal ---
  const genSpecModal = document.getElementById("gen-spec-modal");
  const genSpecPreview = document.getElementById("gen-spec-preview");
  const genSpecStatusMsg = document.getElementById("gen-spec-status-msg");
  const genSpecJsonBtn = document.getElementById("gen-spec-fmt-json");
  const genSpecYamlBtn = document.getElementById("gen-spec-fmt-yaml");

  function renderGenSpecPreview() {
    if (!genSpecPreview || !colUiState.activeGenSpec || !collectionOps) return;
    if (colUiState.activeGenSpecFormat === "yaml") {
      genSpecPreview.textContent = collectionOps.formatOpenApiYaml(colUiState.activeGenSpec);
    } else {
      genSpecPreview.textContent = JSON.stringify(colUiState.activeGenSpec, null, 2);
    }
    genSpecJsonBtn?.classList.toggle("active", colUiState.activeGenSpecFormat === "json");
    genSpecYamlBtn?.classList.toggle("active", colUiState.activeGenSpecFormat === "yaml");
  }

  async function openGenSpecModal(colId) {
    if (!genSpecModal || !collectionOps) return;
    await ensureCollectionLoaded(colId);
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    colUiState.activeGenSpecColId = colId;
    colUiState.activeGenSpec = collectionOps.generateOpenApiSpec(colObj);
    colUiState.activeGenSpecFormat = "json";
    document.getElementById("gen-spec-modal-title").textContent = `OpenAPI Spec — ${colObj.name}`;
    hideModalStatus(genSpecStatusMsg);
    renderGenSpecPreview();
    genSpecModal.classList.remove("hidden");
  }

  function closeGenSpecModal() {
    if (genSpecModal) genSpecModal.classList.add("hidden");
  }

  if (genSpecModal) {
    genSpecJsonBtn?.addEventListener("click", () => {
      colUiState.activeGenSpecFormat = "json";
      renderGenSpecPreview();
    });
    genSpecYamlBtn?.addEventListener("click", () => {
      colUiState.activeGenSpecFormat = "yaml";
      renderGenSpecPreview();
    });
    document.getElementById("gen-spec-modal-close")?.addEventListener("click", closeGenSpecModal);
    document.getElementById("gen-spec-cancel-btn")?.addEventListener("click", closeGenSpecModal);
    document.getElementById("gen-spec-copy-btn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(genSpecPreview?.textContent || "");
        showModalStatus(genSpecStatusMsg, "Copied OpenAPI specification to clipboard.");
      } catch (_) {
        showModalStatus(genSpecStatusMsg, "Clipboard unavailable.", true);
      }
    });
    document.getElementById("gen-spec-download-btn")?.addEventListener("click", () => {
      const colObj = getCollectionObject(colUiState.activeGenSpecColId);
      const ext = colUiState.activeGenSpecFormat === "yaml" ? "yaml" : "json";
      const base = (colObj?.name || "collection").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase();
      const blob = new Blob([genSpecPreview?.textContent || ""], {
        type: ext === "yaml" ? "application/yaml" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}.openapi.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  // --- Collection Runner View ---
  async function openCollectionRunnerTab(collectionId) {
    await ensureCollectionLoaded(collectionId);
    const colObj = getCollectionObject(collectionId);
    if (!colObj || !collectionOps) return;

    const tabId = `runner:${collectionId}`;
    let tab = state.openTabs.find((t) => t.id === tabId);
    if (!tab) {
      tab = {
        id: tabId,
        kind: "runner",
        collectionId,
        name: "Runner",
      };
      state.openTabs.push(tab);
    }

    const flat = collectionOps.flattenCollectionRequests(colObj.items || []);
    colUiState.runner.collectionId = collectionId;
    colUiState.runner.requests = flat;
    colUiState.runner.selectedIds = new Set(flat.map((r) => r.id));
    colUiState.runner.orderIds = flat.map((r) => r.id);
    colUiState.runner.results = [];
    activateTab(tabId);
  }

  function renderRunnerMockPane(colId) {
    const listEl = document.getElementById("runner-mock-list");
    if (!listEl || !collectionOps) return;
    const colObj = getCollectionObject(colId);
    if (!colObj) return;
    const draft = colUiState.mocksByCol[colId] || collectionOps.createMockConfig(colObj);
    renderMockRoutesList(draft, listEl);
  }

  function renderRunnerOrderList() {
    const r = colUiState.runner;
    const listEl = document.getElementById("runner-order-list");
    const countEl = document.getElementById("runner-selected-count");
    const selectAllEl = document.getElementById("runner-select-all");
    if (!listEl) return;

    const byId = new Map(r.requests.map((req) => [req.id, req]));
    const ordered = r.orderIds.map((id) => byId.get(id)).filter(Boolean);

    if (countEl) countEl.textContent = `${r.selectedIds.size} of ${ordered.length} selected`;
    if (selectAllEl) {
      selectAllEl.checked = ordered.length > 0 && r.selectedIds.size === ordered.length;
      selectAllEl.indeterminate = r.selectedIds.size > 0 && r.selectedIds.size < ordered.length;
    }

    if (!ordered.length) {
      listEl.innerHTML = `<div class="empty-state">No requests in this collection.</div>`;
      return;
    }

    listEl.innerHTML = ordered
      .map((req, idx) => {
        const checked = r.selectedIds.has(req.id) ? "checked" : "";
        return `<div class="runner-order-row" data-req-id="${escapeHtml(req.id)}">
          <label class="runner-cb-wrap"><input type="checkbox" class="runner-row-cb" data-id="${escapeHtml(req.id)}" ${checked} /></label>
          <span class="runner-col-idx">${idx + 1}</span>
          <span class="method-badge method-${escapeHtml(req.method || "GET")}">${escapeHtml(req.method || "GET")}</span>
          <span class="runner-order-name" title="${escapeHtml(req.url || "")}">${escapeHtml(req.name || "Untitled")}</span>
          <div class="runner-order-move">
            <button type="button" class="runner-move-btn" data-dir="up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""} title="Move up">↑</button>
            <button type="button" class="runner-move-btn" data-dir="down" data-idx="${idx}" ${idx === ordered.length - 1 ? "disabled" : ""} title="Move down">↓</button>
          </div>
        </div>`;
      })
      .join("");

    listEl.querySelectorAll(".runner-row-cb").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) r.selectedIds.add(cb.dataset.id);
        else r.selectedIds.delete(cb.dataset.id);
        renderRunnerOrderList();
      });
    });

    listEl.querySelectorAll(".runner-move-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.idx);
        const dir = btn.dataset.dir;
        const swapIdx = dir === "up" ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= r.orderIds.length) return;
        const tmp = r.orderIds[idx];
        r.orderIds[idx] = r.orderIds[swapIdx];
        r.orderIds[swapIdx] = tmp;
        renderRunnerOrderList();
      });
    });
  }

  function renderRunnerSnippets(colObj) {
    if (!collectionOps || !colObj) return;
    const cliEl = document.getElementById("runner-cli-preview");
    const ciEl = document.getElementById("runner-cicd-preview");
    const envName = getActiveEnv()?.name || "";
    const iterations = Math.max(1, Number(document.getElementById("runner-iterations-input")?.value) || 1);
    const delayEnabled = Boolean(document.getElementById("runner-opt-delay-enabled")?.checked);
    const delayMs = delayEnabled ? Math.max(0, Number(document.getElementById("runner-opt-delay-ms")?.value) || 0) : 0;
    const bail = Boolean(document.getElementById("runner-opt-stop-err")?.checked);

    if (cliEl) {
      cliEl.textContent = collectionOps.buildPostmanCliCommand(colObj, { environmentName: envName, iterations, delayMs, bail });
    }
    if (ciEl) {
      ciEl.textContent = collectionOps.buildCiCdYaml(colObj, { environmentName: envName, iterations, delayMs, bail });
    }
  }

  function renderCollectionRunnerView(collectionId) {
    const colObj = getCollectionObject(collectionId);
    if (!colObj || !collectionOps) return;

    if (colUiState.runner.collectionId !== collectionId) {
      const flat = collectionOps.flattenCollectionRequests(colObj.items || []);
      colUiState.runner.collectionId = collectionId;
      colUiState.runner.requests = flat;
      colUiState.runner.selectedIds = new Set(flat.map((r) => r.id));
      colUiState.runner.orderIds = flat.map((r) => r.id);
    }

    const nameEl = document.getElementById("runner-col-name");
    if (nameEl) nameEl.textContent = colObj.name;
    renderRunnerOrderList();
    renderRunnerMockPane(collectionId);
    renderMonitorList(collectionId, document.getElementById("runner-schedule-list"));
    renderRunnerSnippets(colObj);
  }

  function wireCollectionRunnerEvents() {
    const view = document.getElementById("collection-runner-view");
    if (!view) return;

    view.querySelectorAll(".runner-left-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        view.querySelectorAll(".runner-left-tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const pane = btn.dataset.runnerPane;
        document.getElementById("runner-pane-order")?.classList.toggle("hidden", pane !== "order");
        document.getElementById("runner-pane-mock")?.classList.toggle("hidden", pane !== "mock");
      });
    });

    view.querySelectorAll(".runner-method-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        view.querySelectorAll(".runner-method-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const method = btn.dataset.runMethod;
        colUiState.runner.runMethod = method;
        ["local", "schedule", "cli", "cicd"].forEach((m) => {
          document.getElementById(`runner-method-${m}`)?.classList.toggle("hidden", m !== method);
        });
        const colObj = getCollectionObject(colUiState.runner.collectionId);
        if (colObj) renderRunnerSnippets(colObj);
      });
    });

    document.getElementById("runner-select-all")?.addEventListener("change", (e) => {
      if (e.target.checked) {
        colUiState.runner.selectedIds = new Set(colUiState.runner.requests.map((r) => r.id));
      } else {
        colUiState.runner.selectedIds.clear();
      }
      renderRunnerOrderList();
    });

    document.getElementById("runner-reset-btn")?.addEventListener("click", () => {
      colUiState.runner.selectedIds = new Set(colUiState.runner.requests.map((r) => r.id));
      colUiState.runner.orderIds = colUiState.runner.requests.map((r) => r.id);
      renderRunnerOrderList();
    });

    const delayCb = document.getElementById("runner-opt-delay-enabled");
    const delayInput = document.getElementById("runner-opt-delay-ms");
    delayCb?.addEventListener("change", () => {
      if (delayInput) delayInput.disabled = !delayCb.checked;
    });

    const iterSelect = document.getElementById("runner-iter-data-select");
    const iterFile = document.getElementById("runner-iter-file-input");
    const iterStatus = document.getElementById("runner-iter-data-status");
    iterSelect?.addEventListener("change", () => {
      if (iterSelect.value === "upload") {
        iterFile?.click();
      } else {
        colUiState.runner.iterationRows = [];
        if (iterStatus) iterStatus.classList.add("hidden");
      }
    });
    iterFile?.addEventListener("change", async () => {
      const file = iterFile.files?.[0];
      if (!file || !collectionRunner) return;
      const text = await file.text();
      const parsed = collectionRunner.parseIterationData(text, "auto");
      if (parsed.ok) {
        colUiState.runner.iterationRows = parsed.rows;
        const iterInput = document.getElementById("runner-iterations-input");
        if (iterInput && parsed.rows.length > 0) iterInput.value = String(parsed.rows.length);
        if (iterStatus) {
          iterStatus.textContent = `Loaded ${parsed.rows.length} row(s) from ${file.name} (${parsed.format.toUpperCase()})`;
          iterStatus.classList.remove("hidden");
        }
      } else if (iterStatus) {
        iterStatus.textContent = `Error: ${parsed.error}`;
        iterStatus.classList.remove("hidden");
      }
    });

    document.getElementById("runner-open-mock-modal-btn")?.addEventListener("click", () => {
      if (colUiState.runner.collectionId) openMockModal(colUiState.runner.collectionId);
    });
    document.getElementById("runner-open-monitor-btn")?.addEventListener("click", () => {
      if (colUiState.runner.collectionId) openMonitorModal(colUiState.runner.collectionId);
    });
    document.getElementById("runner-copy-cli-btn")?.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(document.getElementById("runner-cli-preview")?.textContent || "");
    });
    document.getElementById("runner-copy-cicd-btn")?.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(document.getElementById("runner-cicd-preview")?.textContent || "");
    });
    document.getElementById("runner-clear-results-btn")?.addEventListener("click", () => {
      document.getElementById("runner-results-wrap")?.classList.add("hidden");
      document.getElementById("runner-results-list").innerHTML = "";
    });

    const startBtn = document.getElementById("runner-start-btn");
    const stopBtn = document.getElementById("runner-stop-btn");

    stopBtn?.addEventListener("click", () => {
      colUiState.runner.abortController?.abort();
    });

    startBtn?.addEventListener("click", async () => {
      if (!collectionRunner || colUiState.runner.running) return;
      const r = colUiState.runner;
      const options = {
        runType: view.querySelector("input[name='runner-run-type']:checked")?.value || "functional",
        runMethod: "local",
        iterations: Math.max(1, Number(document.getElementById("runner-iterations-input")?.value) || 1),
        delayMs: delayCb?.checked ? Math.max(0, Number(delayInput?.value) || 0) : 0,
        persistResponses: Boolean(document.getElementById("runner-opt-persist")?.checked),
        turnOffLogs: Boolean(document.getElementById("runner-opt-no-logs")?.checked),
        stopOnError: Boolean(document.getElementById("runner-opt-stop-err")?.checked),
        keepVariables: Boolean(document.getElementById("runner-opt-keep-vars")?.checked),
        ignoreCookies: Boolean(document.getElementById("runner-opt-ignore-cookies")?.checked),
        saveCookies: Boolean(document.getElementById("runner-opt-save-cookies")?.checked),
      };

      const plan = collectionRunner.buildRunPlan(r.requests, {
        selectedIds: r.selectedIds,
        orderIds: r.orderIds,
        options,
        iterationRows: r.iterationRows,
      });

      const resultsWrap = document.getElementById("runner-results-wrap");
      const resultsList = document.getElementById("runner-results-list");
      const summaryEl = document.getElementById("runner-results-summary");
      const perfStrip = document.getElementById("runner-perf-strip");
      if (resultsWrap) resultsWrap.classList.remove("hidden");
      if (resultsList) resultsList.innerHTML = "";
      if (summaryEl) summaryEl.textContent = "Running...";
      if (perfStrip) perfStrip.classList.add("hidden");

      r.running = true;
      r.abortController = new AbortController();
      if (startBtn) startBtn.disabled = true;
      if (stopBtn) stopBtn.classList.remove("hidden");

      const envVars = { ...(getActiveEnv().vars || {}) };
      const colVars = { ...getCollectionVars(r.collectionId) };

      const runResult = await collectionRunner.executeRun(
        plan,
        async ({ request, iterationData }) => {
          const item = request.item || request;
          const mergedVars = { ...colVars, ...envVars, ...(iterationData || {}) };
          const url = engine ? engine.interpolateVariables(request.url || "", mergedVars) : (request.url || "");
          const method = (request.method || "GET").toUpperCase();
          const t0 = performance.now();
          try {
            let status = 0;
            let statusText = "";
            let body = "";
            let headers = [];
            if (invoke) {
              const resp = await invoke("proxy_request", {
                request: { method, url, headers: [], body: null },
              });
              status = resp.status;
              statusText = resp.status_text || "";
              body = resp.body || "";
              headers = resp.headers || [];
            } else {
              const resp = await fetch(url, { method });
              status = resp.status;
              statusText = resp.statusText || "";
              body = await resp.text();
              headers = Array.from(resp.headers.entries());
            }
            const durationMs = Math.round(performance.now() - t0);
            const ok = status >= 200 && status < 400;
            return {
              status,
              statusText,
              ok,
              durationMs,
              sizeBytes: body.length,
              headers,
              body,
              tests: [],
              logs: [],
              error: null,
            };
          } catch (err) {
            return {
              status: 0,
              statusText: "Error",
              ok: false,
              durationMs: Math.round(performance.now() - t0),
              sizeBytes: 0,
              headers: [],
              body: "",
              tests: [],
              logs: [],
              error: String(err?.message || err),
            };
          }
        },
        {
          signal: r.abortController.signal,
          onStepComplete: (stepResult) => {
            if (!resultsList) return;
            const req = stepResult.request || {};
            const row = document.createElement("div");
            row.className = `runner-result-item${stepResult.ok ? "" : " is-fail"}`;
            row.innerHTML = `<span class="method-badge method-${escapeHtml(req.method || "GET")}">${escapeHtml(req.method || "GET")}</span>
              <span class="runner-order-name">${escapeHtml(req.name || "Request")}</span>
              <span class="runner-result-status ${stepResult.ok ? "ok" : "err"}">${stepResult.status || "ERR"}</span>
              <span>${stepResult.durationMs} ms</span>
              <span style="color:var(--text-muted);">${stepResult.sizeBytes} B</span>`;
            resultsList.appendChild(row);
          },
        }
      );

      r.running = false;
      r.abortController = null;
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.classList.add("hidden");
      if (summaryEl) summaryEl.textContent = collectionRunner.formatRunSummaryText(runResult);
      if (perfStrip && runResult.performance) {
        const p = runResult.performance;
        perfStrip.innerHTML = `<span>Avg: <strong>${p.avgMs}ms</strong></span><span>p50: <strong>${p.p50Ms}ms</strong></span><span>p95: <strong>${p.p95Ms}ms</strong></span><span>Max: <strong>${p.maxMs}ms</strong></span><span>Error rate: <strong>${p.errorRate}%</strong></span>`;
        perfStrip.classList.remove("hidden");
      }
    });
  }

  wireCollectionRunnerEvents();

  function initSidebarsAndCodeSnippet() {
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

  // =========================================================================
  // Resources Panel (Import Collection, Fork Collection, Git Sync)
  // =========================================================================
  const GIT_CONFIG_STORAGE_KEY = "postman-lightweight.git-config.v1";

  function loadGitConfig() {
    try {
      const raw = localStorage.getItem(GIT_CONFIG_STORAGE_KEY);
      if (!raw) return { repoPath: "", remoteUrl: "", branch: "main" };
      const parsed = JSON.parse(raw);
      return {
        repoPath: typeof parsed.repoPath === "string" ? parsed.repoPath : "",
        remoteUrl: typeof parsed.remoteUrl === "string" ? parsed.remoteUrl : "",
        branch: typeof parsed.branch === "string" && parsed.branch.trim() ? parsed.branch : "main",
      };
    } catch {
      return { repoPath: "", remoteUrl: "", branch: "main" };
    }
  }

  function saveGitConfig(cfg) {
    try {
      localStorage.setItem(GIT_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore storage quota errors
    }
  }

  function populateResourcesForkSelect() {
    const selectEl = document.getElementById("res-fork-select");
    const forkBtn = document.getElementById("res-fork-btn");
    if (!selectEl || !forkBtn) return;

    const seen = new Set();
    const items = [];
    for (const col of state.collections || []) {
      if (col && col.id && !seen.has(col.id)) {
        seen.add(col.id);
        items.push({ id: col.id, name: col.name || col.id });
      }
    }
    for (const col of state.localData?.collections || []) {
      if (col && col.id && !seen.has(col.id)) {
        seen.add(col.id);
        items.push({ id: col.id, name: `${col.name || col.id} (Local)` });
      }
    }

    const prev = selectEl.value;
    if (!items.length) {
      selectEl.innerHTML = `<option value="">No collections available</option>`;
      forkBtn.disabled = true;
      return;
    }

    selectEl.innerHTML = items
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join("");
    if (prev && items.some((c) => c.id === prev)) {
      selectEl.value = prev;
    }
    forkBtn.disabled = false;
  }

  function refreshResourcesPanel() {
    populateResourcesForkSelect();
    const cfg = loadGitConfig();
    const repoPathInput = document.getElementById("git-repo-path");
    const remoteUrlInput = document.getElementById("git-remote-url");
    const branchInput = document.getElementById("git-branch");
    if (repoPathInput && !repoPathInput.value) repoPathInput.value = cfg.repoPath;
    if (remoteUrlInput && !remoteUrlInput.value) remoteUrlInput.value = cfg.remoteUrl;
    if (branchInput && !branchInput.value) branchInput.value = cfg.branch;
  }

  const PUBLIC_RESOURCE_CATALOG = [
    {
      id: "pub-jsonplaceholder",
      name: "JSONPlaceholder REST API",
      category: "REST",
      description: "Free fake REST API for prototyping and testing CRUD requests.",
      variables: [{ key: "baseUrl", value: "https://jsonplaceholder.typicode.com", enabled: true }],
      items: [
        {
          id: "pub-jp-1",
          $kind: "request",
          name: "List Posts",
          method: "GET",
          url: "{{baseUrl}}/posts",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-jp-2",
          $kind: "request",
          name: "Get Post by ID",
          method: "GET",
          url: "{{baseUrl}}/posts/1",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-jp-3",
          $kind: "request",
          name: "Create Post",
          method: "POST",
          url: "{{baseUrl}}/posts",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          params: [],
          body: {
            mode: "raw",
            raw: JSON.stringify({ title: "Hello", body: "World", userId: 1 }, null, 2),
            rawLanguage: "json",
          },
        },
        {
          id: "pub-jp-4",
          $kind: "request",
          name: "List Users",
          method: "GET",
          url: "{{baseUrl}}/users",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
      ],
    },
    {
      id: "pub-github-rest",
      name: "GitHub Public REST API",
      category: "Developer",
      description: "Public endpoints for GitHub users, repositories, and search.",
      variables: [{ key: "baseUrl", value: "https://api.github.com", enabled: true }],
      items: [
        {
          id: "pub-gh-1",
          $kind: "request",
          name: "Get User Profile",
          method: "GET",
          url: "{{baseUrl}}/users/octocat",
          headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-gh-2",
          $kind: "request",
          name: "List User Repositories",
          method: "GET",
          url: "{{baseUrl}}/users/octocat/repos",
          headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
          params: [{ key: "per_page", value: "10", enabled: true }],
          body: { mode: "none" },
        },
        {
          id: "pub-gh-3",
          $kind: "request",
          name: "Get Repository",
          method: "GET",
          url: "{{baseUrl}}/repos/octocat/Hello-World",
          headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-gh-4",
          $kind: "request",
          name: "Search Repositories",
          method: "GET",
          url: "{{baseUrl}}/search/repositories?q=postman",
          headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
          params: [{ key: "q", value: "postman", enabled: true }],
          body: { mode: "none" },
        },
      ],
    },
    {
      id: "pub-swagger-petstore",
      name: "Swagger Petstore (OpenAPI)",
      category: "OpenAPI",
      description: "Classic OpenAPI 3.0 sample store API for pets and inventory.",
      variables: [{ key: "baseUrl", value: "https://petstore3.swagger.io/api/v3", enabled: true }],
      items: [
        {
          id: "pub-pet-1",
          $kind: "request",
          name: "Find Pets by Status",
          method: "GET",
          url: "{{baseUrl}}/pet/findByStatus?status=available",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [{ key: "status", value: "available", enabled: true }],
          body: { mode: "none" },
        },
        {
          id: "pub-pet-2",
          $kind: "request",
          name: "Get Pet by ID",
          method: "GET",
          url: "{{baseUrl}}/pet/1",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-pet-3",
          $kind: "request",
          name: "Add New Pet",
          method: "POST",
          url: "{{baseUrl}}/pet",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          params: [],
          body: {
            mode: "raw",
            raw: JSON.stringify({ id: 101, name: "doggie", status: "available" }, null, 2),
            rawLanguage: "json",
          },
        },
        {
          id: "pub-pet-4",
          $kind: "request",
          name: "Store Inventory",
          method: "GET",
          url: "{{baseUrl}}/store/inventory",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
      ],
    },
    {
      id: "pub-httpbin",
      name: "HTTPBin Echo & Testing",
      category: "Testing",
      description: "HTTP request & response echo service for inspecting headers, auth, and delays.",
      variables: [{ key: "baseUrl", value: "https://httpbin.org", enabled: true }],
      items: [
        {
          id: "pub-hb-1",
          $kind: "request",
          name: "GET Echo",
          method: "GET",
          url: "{{baseUrl}}/get?source=postman-lightweight",
          headers: [],
          params: [{ key: "source", value: "postman-lightweight", enabled: true }],
          body: { mode: "none" },
        },
        {
          id: "pub-hb-2",
          $kind: "request",
          name: "POST JSON Echo",
          method: "POST",
          url: "{{baseUrl}}/post",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          params: [],
          body: {
            mode: "raw",
            raw: JSON.stringify({ message: "ping", ok: true }, null, 2),
            rawLanguage: "json",
          },
        },
        {
          id: "pub-hb-3",
          $kind: "request",
          name: "Bearer Auth Check",
          method: "GET",
          url: "{{baseUrl}}/bearer",
          headers: [{ key: "Authorization", value: "Bearer demo-token", enabled: true }],
          params: [],
          body: { mode: "none" },
        },
        {
          id: "pub-hb-4",
          $kind: "request",
          name: "Delayed Response (1s)",
          method: "GET",
          url: "{{baseUrl}}/delay/1",
          headers: [],
          params: [],
          body: { mode: "none" },
        },
      ],
    },
  ];

  function initResourcesAndImport() {
    // --- Private / Public Resources Tab Switching ---
    const resTabBtns = Array.from(document.querySelectorAll(".resource-tab-btn[data-res-tab]"));
    const privatePane = document.getElementById("res-tab-private");
    const publicPane = document.getElementById("res-tab-public");

    function setResourcesSubTab(tabName) {
      const isPublic = tabName === "public";
      resTabBtns.forEach((btn) => {
        const active = btn.dataset.resTab === (isPublic ? "public" : "private");
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      privatePane?.classList.toggle("hidden", isPublic);
      publicPane?.classList.toggle("hidden", !isPublic);
    }

    resTabBtns.forEach((btn) => {
      btn.addEventListener("click", () => setResourcesSubTab(btn.dataset.resTab));
    });

    // --- Public Resources Catalog ---
    const publicSearchInput = document.getElementById("public-res-search");
    const publicListEl = document.getElementById("public-res-list");
    const publicStatusEl = document.getElementById("public-res-status");
    const publicUrlInput = document.getElementById("public-res-url-input");
    const publicUrlBtn = document.getElementById("public-res-url-btn");
    const publicUrlStatusEl = document.getElementById("public-res-url-status");

    function setPublicStatus(el, kind, msg) {
      if (!el) return;
      if (!msg) {
        el.className = "public-res-status hidden";
        el.textContent = "";
        return;
      }
      el.className = `public-res-status${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
      el.textContent = msg;
    }

    function clonePublicCatalogItem(entry, isFork) {
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const clonedItems = (entry.items || []).map((item, idx) => ({
        ...JSON.parse(JSON.stringify(item)),
        id: `local-req-${suffix}-${idx}`,
      }));
      const col = {
        id: `local-col-${suffix}`,
        $kind: "collection",
        name: isFork ? `${entry.name} (Fork)` : entry.name,
        description: entry.description || "",
        variables: JSON.parse(JSON.stringify(entry.variables || [])),
        items: clonedItems,
        isLocal: true,
      };
      if (isFork) {
        col.forkedFrom = {
          id: entry.id,
          name: entry.name,
          source: "public",
          forkedAt: new Date().toISOString(),
        };
      }
      return col;
    }

    async function addPublicEntryToLocal(entry, isFork) {
      if (!localStore) {
        setPublicStatus(publicStatusEl, "err", "Local storage engine is unavailable.");
        return;
      }
      const newCol = clonePublicCatalogItem(entry, isFork);
      if (!state.localData) state.localData = { collections: [], environments: [] };
      if (!Array.isArray(state.localData.collections)) state.localData.collections = [];
      state.localData.collections.push(newCol);
      localStore.saveLocalData(state.localData);
      if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
        await loadCollections(LOCAL_WORKSPACE_ID);
      }
      populateResourcesForkSelect();
      setPublicStatus(
        publicStatusEl,
        "ok",
        `${isFork ? "Forked" : "Imported"} "${newCol.name}" into your Private/Local collections.`
      );
    }

    function renderPublicCatalog() {
      if (!publicListEl) return;
      const query = (publicSearchInput?.value || "").trim().toLowerCase();
      const filtered = PUBLIC_RESOURCE_CATALOG.filter((item) => {
        if (!query) return true;
        return (
          item.name.toLowerCase().includes(query) ||
          (item.category || "").toLowerCase().includes(query) ||
          (item.description || "").toLowerCase().includes(query)
        );
      });

      if (!filtered.length) {
        publicListEl.innerHTML = `<div class="empty-state">No public collections match "${escapeHtml(query)}".</div>`;
        return;
      }

      publicListEl.innerHTML = filtered
        .map((item) => {
          const reqCount = (item.items || []).length;
          return `
            <div class="public-resource-item" data-pub-id="${escapeHtml(item.id)}">
              <div class="public-resource-header">
                <span class="public-resource-title">${escapeHtml(item.name)}</span>
                <span class="public-badge">Public</span>
              </div>
              <div class="public-resource-meta">${escapeHtml(item.category || "API")} · ${reqCount} request${reqCount === 1 ? "" : "s"}</div>
              <p class="public-resource-desc">${escapeHtml(item.description || "")}</p>
              <div class="public-resource-actions">
                <button type="button" class="btn btn-primary btn-xs" data-pub-action="fork" data-pub-id="${escapeHtml(item.id)}">Fork</button>
                <button type="button" class="btn btn-ghost btn-xs" data-pub-action="import" data-pub-id="${escapeHtml(item.id)}">Import</button>
              </div>
            </div>
          `;
        })
        .join("");
    }

    publicSearchInput?.addEventListener("input", renderPublicCatalog);
    publicListEl?.addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-pub-action]");
      if (!btn) return;
      const entry = PUBLIC_RESOURCE_CATALOG.find((c) => c.id === btn.dataset.pubId);
      if (!entry) return;
      await addPublicEntryToLocal(entry, btn.dataset.pubAction === "fork");
    });
    renderPublicCatalog();

    // --- Import from Public URL ---
    publicUrlBtn?.addEventListener("click", async () => {
      const url = (publicUrlInput?.value || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) {
        setPublicStatus(publicUrlStatusEl, "err", "Enter a valid http:// or https:// URL.");
        return;
      }
      if (!importCollection || !localStore) {
        setPublicStatus(publicUrlStatusEl, "err", "Import engine is not loaded.");
        return;
      }
      publicUrlBtn.disabled = true;
      setPublicStatus(publicUrlStatusEl, "", "Fetching specification...");
      try {
        let rawText = "";
        if (invoke) {
          const resp = await invoke("proxy_request", {
            request: {
              url,
              method: "GET",
              headers: [["Accept", "application/json, application/x-yaml, text/yaml, text/plain, */*"]],
              bodyBase64: null,
              timeoutMs: 20000,
              followRedirects: true,
            },
          });
          if (resp.status >= 400) {
            throw new Error(`HTTP ${resp.status} ${resp.statusText || ""}`.trim());
          }
          const bytes = resp.bodyBase64
            ? Uint8Array.from(atob(resp.bodyBase64), (c) => c.charCodeAt(0))
            : new Uint8Array();
          rawText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        } else {
          const resp = await fetch(url);
          if (!resp.ok) throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
          rawText = await resp.text();
        }

        const parsed = importCollection.parsePostmanCollection(rawText);
        if (!parsed.ok) {
          throw new Error(parsed.error || "Unsupported specification format.");
        }
        const merged = importCollection.mergeImportedCollection(state.localData, parsed.collection, "create");
        state.localData = merged.localData;
        localStore.saveLocalData(state.localData);
        if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
          await loadCollections(LOCAL_WORKSPACE_ID);
        }
        populateResourcesForkSelect();
        const fmtLabel = parsed.format ? `[${parsed.format}] ` : "";
        setPublicStatus(
          publicUrlStatusEl,
          "ok",
          `${fmtLabel}Imported "${merged.collection.name}" (${parsed.stats.requests} request(s)) into Private collections.`
        );
      } catch (err) {
        setPublicStatus(publicUrlStatusEl, "err", `Import failed: ${err?.message || String(err)}`);
      } finally {
        publicUrlBtn.disabled = false;
      }
    });

    // --- Fork Collection ---
    const resForkSelect = document.getElementById("res-fork-select");
    const resForkBtn = document.getElementById("res-fork-btn");
    if (resForkBtn) {
      resForkBtn.addEventListener("click", async () => {
        const colId = resForkSelect?.value;
        if (!colId) return;
        await openForkModal(colId);
      });
    }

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

    // --- Git Sync ---
    const repoPathInput = document.getElementById("git-repo-path");
    const remoteUrlInput = document.getElementById("git-remote-url");
    const branchInput = document.getElementById("git-branch");
    const commitMsgInput = document.getElementById("git-commit-msg");
    const statusBox = document.getElementById("git-status-box");

    const gitBtns = [
      document.getElementById("git-init-btn"),
      document.getElementById("git-status-btn"),
      document.getElementById("git-export-btn"),
      document.getElementById("git-import-btn"),
      document.getElementById("git-pull-btn"),
      document.getElementById("git-commit-btn"),
      document.getElementById("git-push-btn"),
    ].filter(Boolean);

    const initialCfg = loadGitConfig();
    if (repoPathInput) repoPathInput.value = initialCfg.repoPath;
    if (remoteUrlInput) remoteUrlInput.value = initialCfg.remoteUrl;
    if (branchInput) branchInput.value = initialCfg.branch;

    function getGitConfigFromInputs() {
      const cfg = {
        repoPath: (repoPathInput?.value || "").trim(),
        remoteUrl: (remoteUrlInput?.value || "").trim(),
        branch: (branchInput?.value || "").trim() || "main",
      };
      saveGitConfig(cfg);
      return cfg;
    }

    [repoPathInput, remoteUrlInput, branchInput].forEach((el) => {
      el?.addEventListener("change", getGitConfigFromInputs);
    });

    function setGitBusy(busy) {
      gitBtns.forEach((b) => {
        b.disabled = busy;
      });
    }

    function setGitStatusText(kind, text) {
      if (!statusBox) return;
      statusBox.className = `git-status-box${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
      statusBox.textContent = text;
    }

    function formatGitStatusInfo(info, header) {
      const lines = [];
      if (header) lines.push(header);
      if (!info) return lines.join("\n");
      if (info.gitAvailable === false) {
        lines.push("Git CLI is not available on PATH.");
        return lines.join("\n");
      }
      lines.push(`Repo: ${info.repoPath || "(none)"}`);
      lines.push(`Git Repo: ${info.isGitRepo ? "Yes" : "No"}`);
      if (info.branch) lines.push(`Branch: ${info.branch}`);
      if (info.remoteUrl) lines.push(`Remote: ${info.remoteUrl}`);
      const changed = Array.isArray(info.changedFiles) ? info.changedFiles : [];
      lines.push(`Changed files (${changed.length}):${changed.length ? "\n  " + changed.join("\n  ") : " clean"}`);
      const commits = Array.isArray(info.recentCommits) ? info.recentCommits : [];
      if (commits.length) {
        lines.push(`Recent commits:\n  ${commits.slice(0, 5).join("\n  ")}`);
      }
      return lines.join("\n");
    }

    async function runGitAction(actionName, fn) {
      if (!invoke) {
        setGitStatusText("err", "Git Sync requires the Tauri desktop app (IPC unavailable in browser mode).");
        return;
      }
      const cfg = getGitConfigFromInputs();
      if (!cfg.repoPath) {
        setGitStatusText("err", "Please enter a Repo Path first.");
        return;
      }
      setGitBusy(true);
      setGitStatusText("", `${actionName}...`);
      try {
        await fn(cfg);
      } catch (err) {
        setGitStatusText("err", `${actionName} failed:\n${err?.message || String(err)}`);
      } finally {
        setGitBusy(false);
      }
    }

    document.getElementById("git-init-btn")?.addEventListener("click", () => {
      runGitAction("Init / Clone", async (cfg) => {
        const info = await invoke("git_init_or_clone", {
          repoPath: cfg.repoPath,
          remoteUrl: cfg.remoteUrl || null,
          branch: cfg.branch || null,
        });
        setGitStatusText("ok", formatGitStatusInfo(info, "Repository ready."));
      });
    });

    document.getElementById("git-status-btn")?.addEventListener("click", () => {
      runGitAction("Checking status", async (cfg) => {
        const info = await invoke("git_status", { repoPath: cfg.repoPath });
        setGitStatusText(info?.isGitRepo ? "ok" : "", formatGitStatusInfo(info));
      });
    });

    document.getElementById("git-export-btn")?.addEventListener("click", () => {
      runGitAction("Saving collections to repo", async (cfg) => {
        if (!exportCollection) throw new Error("Export engine not loaded.");
        const localCols = state.localData?.collections || [];
        if (!localCols.length) {
          setGitStatusText("err", "No local collections to save.");
          return;
        }
        const collections = localCols.map((col) => {
          const v21 = exportCollection.convertCollectionToPostmanV21(col);
          return {
            filename: exportCollection.buildExportFilename(col.name || col.id || "collection"),
            content: JSON.stringify(v21, null, 2),
          };
        });
        const written = await invoke("git_export_collections", {
          repoPath: cfg.repoPath,
          collections,
        });
        setGitStatusText("ok", `Saved ${written.length} collection(s) to repo:\n  ${written.join("\n  ")}`);
      });
    });

    document.getElementById("git-import-btn")?.addEventListener("click", () => {
      runGitAction("Loading collections from repo", async (cfg) => {
        if (!importCollection || !localStore) throw new Error("Import engine not loaded.");
        const files = await invoke("git_import_collections", { repoPath: cfg.repoPath });
        if (!Array.isArray(files) || !files.length) {
          setGitStatusText("", "No collection JSON files found in repository.");
          return;
        }
        let importedCount = 0;
        const errors = [];
        for (const f of files) {
          const parsed = importCollection.parsePostmanCollection(f.content);
          if (!parsed.ok) {
            errors.push(`${f.filename}: ${parsed.error}`);
            continue;
          }
          const merged = importCollection.mergeImportedCollection(state.localData, parsed.collection, "overwrite");
          state.localData = merged.localData;
          importedCount++;
        }
        localStore.saveLocalData(state.localData);
        if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
          await loadCollections(LOCAL_WORKSPACE_ID);
        }
        populateResourcesForkSelect();
        const summary = `Loaded ${importedCount} of ${files.length} collection(s) into Local Workspace.`;
        setGitStatusText(
          errors.length ? "err" : "ok",
          errors.length ? `${summary}\nSkipped:\n  ${errors.join("\n  ")}` : summary
        );
      });
    });

    document.getElementById("git-pull-btn")?.addEventListener("click", () => {
      runGitAction("Pulling from remote", async (cfg) => {
        const output = await invoke("git_pull", {
          repoPath: cfg.repoPath,
          branch: cfg.branch || null,
        });
        setGitStatusText("ok", `Pull complete:\n${output || "Already up to date."}`);
      });
    });

    async function handleGitCommit(push) {
      const label = push ? "Commit & Push" : "Commit";
      await runGitAction(label, async (cfg) => {
        const message = (commitMsgInput?.value || "").trim() || "Update collections";
        const res = await invoke("git_commit_and_push", {
          repoPath: cfg.repoPath,
          message,
          push,
          branch: cfg.branch || null,
        });
        const lines = [
          `Committed: ${res.committed ? "Yes" : "No (nothing to commit)"}`,
          ...(push ? [`Pushed: ${res.pushed ? "Yes" : "No"}`] : []),
          res.output ? `\n${res.output}` : "",
        ].filter(Boolean);
        setGitStatusText("ok", lines.join("\n"));
      });
    }

    document.getElementById("git-commit-btn")?.addEventListener("click", () => handleGitCommit(false));
    document.getElementById("git-push-btn")?.addEventListener("click", () => handleGitCommit(true));
  }

  function initBodySearch() {
    function openSearch(target) {
      const isReq = target === "req";
      const st = bodySearchState[target];
      const bar = isReq ? els.reqBodySearchBar : els.resBodySearchBar;
      const input = isReq ? els.reqBodySearchInput : els.resBodySearchInput;
      if (!bar || !input) return;

      // Pre-fill with selected single-line text if any
      let selectedText = "";
      if (isReq && els.reqBody && document.activeElement === els.reqBody) {
        const start = els.reqBody.selectionStart;
        const end = els.reqBody.selectionEnd;
        if (typeof start === "number" && typeof end === "number" && end > start) {
          selectedText = els.reqBody.value.slice(start, end);
        }
      } else if (!isReq && window.getSelection) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && els.resBody && els.resBody.contains(sel.anchorNode)) {
          selectedText = sel.toString();
        }
      }
      if (selectedText && !selectedText.includes("\n") && selectedText.length <= 120) {
        input.value = selectedText;
        st.query = selectedText;
        st.activeIndex = 0;
      }

      st.open = true;
      bar.classList.remove("hidden");
      if (isReq) {
        updateRawHighlight(true);
      } else {
        renderResponseBodyWithSearch(true);
      }
      input.focus();
      input.select();
    }

    function closeSearch(target) {
      const isReq = target === "req";
      const st = bodySearchState[target];
      const bar = isReq ? els.reqBodySearchBar : els.resBodySearchBar;
      if (!st.open) return;

      st.open = false;
      st.activeIndex = 0;
      if (bar) bar.classList.add("hidden");
      if (isReq) {
        updateRawHighlight(false);
        els.reqBody?.focus();
      } else {
        renderResponseBodyWithSearch(false);
      }
    }

    function stepSearch(target, delta) {
      const isReq = target === "req";
      const st = bodySearchState[target];
      if (!st.query) return;
      st.activeIndex = st.total > 0 ? (st.activeIndex + delta + st.total) % st.total : 0;
      if (isReq) {
        updateRawHighlight(true);
      } else {
        renderResponseBodyWithSearch(true);
      }
    }

    function wireSearchBar(target, input, caseBtn, prevBtn, nextBtn, closeBtn) {
      const st = bodySearchState[target];
      const isReq = target === "req";

      input?.addEventListener("input", () => {
        st.query = input.value;
        st.activeIndex = 0;
        if (isReq) {
          updateRawHighlight(true);
        } else {
          renderResponseBodyWithSearch(true);
        }
      });

      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          stepSearch(target, e.shiftKey ? -1 : 1);
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeSearch(target);
        }
      });

      caseBtn?.addEventListener("click", () => {
        st.caseSensitive = !st.caseSensitive;
        st.activeIndex = 0;
        caseBtn.classList.toggle("active", st.caseSensitive);
        caseBtn.setAttribute("aria-pressed", String(st.caseSensitive));
        if (isReq) {
          updateRawHighlight(true);
        } else {
          renderResponseBodyWithSearch(true);
        }
        input?.focus();
      });

      prevBtn?.addEventListener("click", () => {
        stepSearch(target, -1);
        input?.focus();
      });

      nextBtn?.addEventListener("click", () => {
        stepSearch(target, 1);
        input?.focus();
      });

      closeBtn?.addEventListener("click", () => {
        closeSearch(target);
      });
    }

    wireSearchBar(
      "req",
      els.reqBodySearchInput,
      els.reqBodySearchCase,
      els.reqBodySearchPrev,
      els.reqBodySearchNext,
      els.reqBodySearchClose
    );
    wireSearchBar(
      "res",
      els.resBodySearchInput,
      els.resBodySearchCase,
      els.resBodySearchPrev,
      els.resBodySearchNext,
      els.resBodySearchClose
    );

    document.addEventListener("keydown", (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "f") return;

      // Do not intercept if workbench is hidden or a modal is open
      if (!els.requestWorkbench || els.requestWorkbench.classList.contains("hidden")) return;
      if (document.querySelector(".modal-overlay:not(.hidden), .modal-backdrop:not(.hidden)")) return;

      const activeEl = document.activeElement;
      const reqPanel = document.querySelector(".request-panel");
      const resPanel = document.querySelector(".response-panel");
      const reqBodyTab = document.getElementById("tab-req-body");
      const rawPane = document.getElementById("body-pane-raw");
      const resBodyTab = document.getElementById("tab-res-body");

      const canSearchReq = Boolean(
        reqBodyTab?.classList.contains("active") && rawPane && !rawPane.classList.contains("hidden")
      );
      const canSearchRes = Boolean(resBodyTab?.classList.contains("active"));

      let target = null;
      if (activeEl && (reqPanel?.contains(activeEl) || els.reqBodySearchBar?.contains(activeEl))) {
        if (canSearchReq) target = "req";
        else if (canSearchRes) target = "res";
      } else if (activeEl && (resPanel?.contains(activeEl) || els.resBodySearchBar?.contains(activeEl))) {
        if (canSearchRes) target = "res";
        else if (canSearchReq) target = "req";
      } else {
        if (canSearchRes && !bodySearchState.res.isEmpty) {
          target = "res";
        } else if (canSearchReq) {
          target = "req";
        } else if (canSearchRes) {
          target = "res";
        }
      }

      if (!target) return;
      e.preventDefault();
      openSearch(target);
    });
  }

  function wireResizers() {
    const sidebar = document.getElementById("left-sidebar");
    const sidebarResizer = document.getElementById("sidebar-resizer");
    const editorSplit = document.getElementById("editor-split");
    const requestPanel = document.getElementById("request-panel");
    const editorResizer = document.getElementById("editor-resizer");

    const SIDEBAR_KEY = "postman-lightweight.sidebarWidth";
    const SPLIT_KEY = "postman-lightweight.editorSplitRatio";
    const DEFAULT_SIDEBAR_WIDTH = 300;
    const MIN_SIDEBAR_WIDTH = 180;
    const DEFAULT_SPLIT_RATIO = 0.5;
    const MIN_PANEL_HEIGHT = 120;

    // Restore saved sidebar width
    if (sidebar) {
      try {
        const savedWidth = Number(localStorage.getItem(SIDEBAR_KEY));
        if (Number.isFinite(savedWidth) && savedWidth >= MIN_SIDEBAR_WIDTH) {
          sidebar.style.width = `${savedWidth}px`;
        }
      } catch {
        // Ignore storage errors
      }
    }

    // Restore saved editor split ratio
    if (requestPanel) {
      try {
        const savedRatio = Number(localStorage.getItem(SPLIT_KEY));
        if (Number.isFinite(savedRatio) && savedRatio > 0.1 && savedRatio < 0.9) {
          requestPanel.style.flexBasis = `${(savedRatio * 100).toFixed(2)}%`;
        }
      } catch {
        // Ignore storage errors
      }
    }

    // Sidebar horizontal drag-to-resize
    if (sidebar && sidebarResizer) {
      sidebarResizer.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const startWidth = sidebar.getBoundingClientRect().width;
        const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.6));

        sidebarResizer.classList.add("active");
        document.body.classList.add("is-resizing-col");
        try {
          sidebarResizer.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if pointer capture is unsupported
        }

        const onMove = (moveEvent) => {
          const nextWidth = Math.min(
            maxWidth,
            Math.max(MIN_SIDEBAR_WIDTH, Math.round(startWidth + (moveEvent.clientX - startX)))
          );
          sidebar.style.width = `${nextWidth}px`;
        };

        const onEnd = () => {
          sidebarResizer.classList.remove("active");
          document.body.classList.remove("is-resizing-col");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onEnd);
          window.removeEventListener("pointercancel", onEnd);
          const finalWidth = Math.round(sidebar.getBoundingClientRect().width);
          try {
            localStorage.setItem(SIDEBAR_KEY, String(finalWidth));
          } catch {
            // Ignore storage errors
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onEnd);
        window.addEventListener("pointercancel", onEnd);
      });

      sidebarResizer.addEventListener("dblclick", () => {
        sidebar.style.width = `${DEFAULT_SIDEBAR_WIDTH}px`;
        try {
          localStorage.setItem(SIDEBAR_KEY, String(DEFAULT_SIDEBAR_WIDTH));
        } catch {
          // Ignore storage errors
        }
      });
    }

    // Request / Response vertical drag-to-resize
    if (editorSplit && requestPanel && editorResizer) {
      editorResizer.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const splitRect = editorSplit.getBoundingClientRect();
        const resizerHeight = editorResizer.getBoundingClientRect().height;
        const availableHeight = splitRect.height - resizerHeight;
        if (availableHeight <= MIN_PANEL_HEIGHT * 2) return;

        editorResizer.classList.add("active");
        document.body.classList.add("is-resizing-row");
        try {
          editorResizer.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if pointer capture is unsupported
        }

        let currentRatio = DEFAULT_SPLIT_RATIO;

        const onMove = (moveEvent) => {
          const offsetY = moveEvent.clientY - splitRect.top - resizerHeight / 2;
          const clampedY = Math.min(
            availableHeight - MIN_PANEL_HEIGHT,
            Math.max(MIN_PANEL_HEIGHT, offsetY)
          );
          currentRatio = clampedY / availableHeight;
          requestPanel.style.flexBasis = `${(currentRatio * 100).toFixed(2)}%`;
        };

        const onEnd = () => {
          editorResizer.classList.remove("active");
          document.body.classList.remove("is-resizing-row");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onEnd);
          window.removeEventListener("pointercancel", onEnd);
          try {
            localStorage.setItem(SPLIT_KEY, currentRatio.toFixed(4));
          } catch {
            // Ignore storage errors
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onEnd);
        window.addEventListener("pointercancel", onEnd);
      });

      editorResizer.addEventListener("dblclick", () => {
        requestPanel.style.flexBasis = `${DEFAULT_SPLIT_RATIO * 100}%`;
        try {
          localStorage.setItem(SPLIT_KEY, String(DEFAULT_SPLIT_RATIO));
        } catch {
          // Ignore storage errors
        }
      });
    }
  }

  function wireGlobalContextMenu() {
    const editableSelector =
      'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), textarea, [contenteditable="true"], [contenteditable=""]';

    const shouldAllowNativeContextMenu = (target) => {
      if (!target || typeof target.closest !== "function") return false;
      const editable = target.closest(editableSelector);
      if (editable) {
        if (!editable.disabled && !editable.readOnly) return true;
        if (
          typeof editable.selectionStart === "number" &&
          typeof editable.selectionEnd === "number" &&
          editable.selectionStart !== editable.selectionEnd
        ) {
          return true;
        }
      }
      const selection = window.getSelection && window.getSelection();
      if (selection && !selection.isCollapsed && String(selection.toString() || "").trim().length > 0) {
        return true;
      }
      return false;
    };

    document.addEventListener("contextmenu", (e) => {
      if (e.defaultPrevented) return;
      if (ctxMenu && !ctxMenu.classList.contains("hidden") && !ctxMenu.contains(e.target)) {
        closeCollectionContextMenu();
      }
      if (reqCtxMenu && !reqCtxMenu.classList.contains("hidden") && !reqCtxMenu.contains(e.target)) {
        closeRequestContextMenu();
      }
      if (shouldAllowNativeContextMenu(e.target)) return;
      e.preventDefault();
    });
  }

  initThemeSwitcher();
  initBodySearch();
  wireTabs();
  wireResizers();
  wireGlobalContextMenu();
  renderEnvVars();
  openNewScratchTab();
  initSidebarsAndCodeSnippet();
  initResourcesAndImport();

  if (!invoke) {
    setCliStatus("err", "Tauri IPC unavailable");
    setCheckState(
      els.checkCliIcon,
      els.checkCliDetail,
      els.checkCliHelp,
      "err",
      "✕",
      "Run this app via Tauri (`npm run dev`) to check Postman CLI.",
      false
    );
    setCheckState(
      els.checkAuthIcon,
      els.checkAuthDetail,
      els.checkAuthHelp,
      "err",
      "✕",
      "Tauri IPC unavailable.",
      false
    );
    return;
  }

  runPrecheck({ autoEnter: true });
})();
