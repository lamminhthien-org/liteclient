(() => {
  const invoke =
    window.__TAURI__?.core?.invoke ||
    window.__TAURI_INTERNALS__?.invoke;

  const engine = window.ScriptsEngine;
  const bodyEngine = window.BodyEngine;
  const localStore = window.LocalStore;
  const cloudCacheMod = window.CloudCache;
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
    activeColVarsId: null,
    varInspect: { varName: null, scope: null, collectionId: null },
    varAutocomplete: { open: false, items: [], selectedIndex: 0, startIndex: -1, endIndex: -1 },
    expandedIds: new Set(),
    revalidatingIds: new Set(),
    selectedRequestId: null,
    activeRequest: null,
    openTabs: [], // { id, name, method, url, path, item, scripts: { beforeRequest, afterResponse } }
    activeTabId: null,
    activeScriptSubtab: "before", // "before" | "after"
    environments: persistedLocal.environments || {
      default: { name: "Default Env", vars: {} },
      local: { name: "Local Dev", vars: { baseUrl: "http://127.0.0.1:4321" } },
      staging: { name: "Staging", vars: { baseUrl: "https://staging.example.com" } },
    },
    activeEnvKey: "default",
    history: [], // { method, url, status, durationMs, time }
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
    collectionCount: document.getElementById("collection-count"),
    sidebarHeading: document.getElementById("sidebar-heading"),
    treeFilter: document.getElementById("tree-filter"),
    collectionTree: document.getElementById("collection-tree"),
    historyList: document.getElementById("history-list"),
    openTabs: document.getElementById("open-tabs"),
    newTabBtn: document.getElementById("new-tab-btn"),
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
    headersTable: document.getElementById("headers-table"),
    reqBody: document.getElementById("req-body"),
    reqBodyWrap: document.getElementById("req-body-wrap"),
    reqBodyBackdrop: document.getElementById("req-body-backdrop"),
    reqBodyHighlight: document.getElementById("req-body-highlight"),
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
    reqScriptAfter: document.getElementById("req-script-after"),
    responseStats: document.getElementById("response-stats"),
    resStatus: document.getElementById("res-status"),
    resTime: document.getElementById("res-time"),
    resSize: document.getElementById("res-size"),
    resBody: document.getElementById("res-body"),
    resCookiesCount: document.getElementById("res-cookies-count"),
    resCookiesTable: document.getElementById("res-cookies-table"),
    resHeadersCount: document.getElementById("res-headers-count"),
    resHeadersTable: document.getElementById("res-headers-table"),
    resTestsCount: document.getElementById("res-tests-count"),
    resTestsList: document.getElementById("res-tests-list"),
    resConsoleCount: document.getElementById("res-console-count"),
    resConsoleLog: document.getElementById("res-console-log"),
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

  function updateRawHighlight() {
    const tab = getActiveTab();
    const body = ensureTabBody(tab);
    const isJson = body.mode === "raw" && body.rawFormat === "json";
    els.reqBodyWrap.classList.toggle("is-json", isJson);
    els.bodyBeautifyBtn.classList.toggle("hidden", !isJson);
    if (isJson) {
      els.reqBodyHighlight.innerHTML = bodyEngine.highlightJsonHtml(els.reqBody.value);
      els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
      els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
    } else {
      els.reqBodyHighlight.textContent = "";
    }
  }

  function updateGqlVarsHighlight() {
    els.bodyGqlVarsHighlight.innerHTML = bodyEngine.highlightJsonHtml(els.bodyGqlVars.value);
    els.bodyGqlVarsBackdrop.scrollTop = els.bodyGqlVars.scrollTop;
    els.bodyGqlVarsBackdrop.scrollLeft = els.bodyGqlVars.scrollLeft;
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

      const keyInput = document.createElement("input");
      keyInput.type = "text";
      keyInput.className = "text-input body-kv-input";
      keyInput.placeholder = "Key";
      keyInput.value = row.key || "";
      keyInput.addEventListener("input", () => {
        row.key = keyInput.value;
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
      el.appendChild(keyInput);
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
        const valInput = document.createElement("input");
        valInput.type = "text";
        valInput.className = "text-input body-kv-input";
        valInput.placeholder = "Value";
        valInput.value = row.value || "";
        valInput.addEventListener("input", () => {
          row.value = valInput.value;
        });
        el.appendChild(valInput);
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

      const keyInput = document.createElement("input");
      keyInput.type = "text";
      keyInput.className = "text-input body-kv-input";
      keyInput.placeholder = "Key";
      keyInput.value = row.key || "";
      keyInput.addEventListener("input", () => {
        row.key = keyInput.value;
      });

      const valInput = document.createElement("input");
      valInput.type = "text";
      valInput.className = "text-input body-kv-input";
      valInput.placeholder = "Value";
      valInput.value = row.value || "";
      valInput.addEventListener("input", () => {
        row.value = valInput.value;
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
      el.appendChild(keyInput);
      el.appendChild(valInput);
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
    els.syncLocalBtn.classList.toggle("hidden", !(state.isLoggedIn && hasLocal));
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

  function renderWorkspaceOptions(workspaces) {
    const localOption = `<option value="${LOCAL_WORKSPACE_ID}">Local Workspace (Offline)</option>`;
    const cloudOptions = (workspaces || [])
      .map((ws) => {
        const typeLabel = ws.visibilityStatus ? ` (${ws.visibilityStatus})` : "";
        return `<option value="${escapeHtml(ws.id)}">${escapeHtml(ws.name)}${escapeHtml(typeLabel)}</option>`;
      })
      .join("");
    els.workspaceSelect.innerHTML = localOption + cloudOptions;
  }

  function applyWorkspacesList(workspaces, { forceRefresh = false } = {}) {
    state.workspaces = workspaces;
    renderWorkspaceOptions(workspaces);

    if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
      els.workspaceSelect.value = LOCAL_WORKSPACE_ID;
      updateLocalWorkspaceUi();
      return loadCollections(LOCAL_WORKSPACE_ID, { forceRefresh });
    }

    if (!workspaces.length) {
      state.selectedWorkspaceId = LOCAL_WORKSPACE_ID;
      els.workspaceSelect.value = LOCAL_WORKSPACE_ID;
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
      updateUrlHighlight();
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
        row.innerHTML = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span><span class="tree-label">${escapeHtml(item.name || "Untitled Request")}</span>${syncIcon}`;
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
      row.className = "tree-row";
      const isSyncing = Boolean((detail && detail.loading) || state.revalidatingIds.has(col.id));
      const isSynced = Boolean(col.id) && !col.isLocal && !isSyncing && !(detail && detail.error);
      const syncIcon = col.isLocal
        ? `<span class="local-badge" title="Stored locally">Local</span>`
        : isSyncing
          ? renderCloudSyncingIcon("Syncing collection from Postman Cloud...")
          : isSynced
            ? renderCloudSyncedIcon("Collection synced to Postman Cloud")
            : "";
      const colVarCount = Object.keys(getCollectionVars(col.id)).length;
      const varsBtnHtml = `<button type="button" class="tree-vars-btn" title="Collection Variables (${colVarCount})">Vars${colVarCount ? `<span class="tree-vars-dot"></span>` : ""}</button>`;
      row.innerHTML = `<span class="tree-caret">${expanded ? "▾" : "▸"}</span><span class="tree-label"><strong>${escapeHtml(col.name)}</strong></span>${varsBtnHtml}${syncIcon}`;
      const varsBtn = row.querySelector(".tree-vars-btn");
      if (varsBtn) {
        varsBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await openCollectionVarsPopover(col.id);
        });
      }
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
        if (state.expandedIds.has(col.id)) {
          state.expandedIds.delete(col.id);
          renderTree();
        } else {
          state.expandedIds.add(col.id);
          renderTree();
          await ensureCollectionLoaded(col.id);
        }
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
      el.className = `req-tab${tab.id === state.activeTabId ? " active" : ""}`;
      const syncIcon = tab.item ? renderCloudSyncedIcon("Synced to Postman Cloud") : "";
      el.innerHTML = `<span class="method-badge method-${escapeHtml(tab.method)}">${escapeHtml(tab.method)}</span><span class="req-tab-name">${escapeHtml(tab.name)}</span>${syncIcon}<button class="req-tab-close" title="Close tab">×</button>`;
      el.addEventListener("click", (e) => {
        if (e.target.classList.contains("req-tab-close")) {
          closeTab(tab.id);
          return;
        }
        activateTab(tab.id);
      });
      els.openTabs.appendChild(el);
    }
  }

  function closeTab(tabId) {
    const idx = state.openTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    state.openTabs.splice(idx, 1);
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

    const params = normalizeKeyValueList(tab.item?.queryParams);
    const headers = normalizeKeyValueList(tab.item?.headers);
    els.paramsCount.textContent = params.length ? `(${params.length})` : "";
    els.headersCount.textContent = headers.length ? `(${headers.length})` : "";
    renderKeyValueTable(els.paramsTable, params, "No query parameters.");
    renderKeyValueTable(els.headersTable, headers, "No request headers.");
    renderBodyEditor(ensureTabBody(tab));
    if (tab.item) {
      els.reqRawJson.innerHTML = bodyEngine.highlightJsonHtml(JSON.stringify(tab.item, null, 2));
    } else {
      els.reqRawJson.textContent = "Scratch request (not linked to a Postman collection item).";
    }

    const scripts = tab.scripts || { beforeRequest: "", afterResponse: "" };
    els.reqScriptBefore.value = scripts.beforeRequest || "";
    els.reqScriptAfter.value = scripts.afterResponse || "";
    updateScriptIndicators();
  }

  function openNewScratchTab() {
    const id = `scratch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.openTabs.push({
      id,
      name: "Untitled Request",
      method: "GET",
      url: "",
      path: "",
      item: null,
      body: bodyEngine.createEmptyBodyState(),
      scripts: { beforeRequest: "", afterResponse: "" },
    });
    activateTab(id);
  }

  function renderHistory() {
    if (!state.history.length) {
      els.historyList.innerHTML = `<div class="empty-state">Requests you send will appear here.</div>`;
      return;
    }
    els.historyList.innerHTML = "";
    for (const entry of state.history) {
      const row = document.createElement("div");
      row.className = "tree-row";
      row.innerHTML = `<span class="method-badge method-${escapeHtml(entry.method)}">${escapeHtml(entry.method)}</span><span class="tree-label">${escapeHtml(entry.url)}</span>`;
      row.addEventListener("click", () => {
        els.reqMethod.value = entry.method;
        els.reqUrl.value = entry.url;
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
    state.openTabs.push({
      id: item.id,
      name: item.name || "Untitled Request",
      method: (item.method || "GET").toUpperCase(),
      url: item.url || "",
      path: pathParts.join(" / "),
      collectionId,
      item,
      body,
      scripts,
    });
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
        renderEnvVars();
        updateUrlHighlight();
      });
      els.envVarsList.appendChild(row);
    }
    updateUrlHighlight();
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
    }
    if (state.activeColVarsId === collectionId) {
      renderCollectionVarsPopover(collectionId);
    }
    renderTree();
    updateUrlHighlight();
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
    }
    if (state.activeColVarsId === collectionId) {
      renderCollectionVarsPopover(collectionId);
    }
    renderTree();
    updateUrlHighlight();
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

  function hideVarInspectPopover() {
    if (!els.varInspectPopover) return;
    els.varInspectPopover.classList.add("hidden");
    state.varInspect = { varName: null, scope: null, collectionId: null };
  }

  function showVarInspectPopover(varName, charIndex = 0) {
    if (!els.varInspectPopover || !varName) return;
    const collectionId = getActiveTabCollectionId();
    const { details } = getEffectiveVariables(collectionId);
    const info = details[varName];

    state.varInspect = {
      varName,
      scope: info ? info.scope : collectionId ? "collection" : "environment",
      collectionId,
    };

    els.varInspectInput.value = info ? info.value : "";
    els.varInspectInput.placeholder = info ? "" : `Unresolved: set value for ${varName}`;

    if (info && info.scope === "collection") {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-collection">C</span><span>Collection</span>`;
    } else if (info && info.scope === "environment") {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-environment">E</span><span>Environment</span>`;
    } else {
      els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-unresolved">?</span><span>Unresolved</span>`;
    }

    const approxLeft = Math.max(8, Math.min(charIndex * 7.8 - (els.reqUrl.scrollLeft || 0), 260));
    els.varInspectPopover.style.left = `${approxLeft}px`;
    els.varInspectPopover.classList.remove("hidden");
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
    els.resConsoleLog.textContent = logs.join("\n");
  }

  async function sendRequest() {
    const rawUrl = els.reqUrl.value.trim();
    const rawMethod = els.reqMethod.value;

    if (!rawUrl) {
      els.resBody.textContent = "Please enter a request URL before sending.";
      els.resBody.classList.add("empty-code");
      return;
    }

    els.sendBtn.disabled = true;
    els.sendBtn.textContent = "Sending...";
    els.resBody.textContent = "Sending request...";
    els.resBody.classList.add("empty-code");

    const env = getActiveEnv();
    const allTests = [];
    const allLogs = [];
    const scriptErrors = [];

    let reqUrl = rawUrl;
    let reqMethod = rawMethod;
    let reqHeadersObj = {};
    for (const h of normalizeKeyValueList(state.activeRequest?.headers)) {
      reqHeadersObj[h.key] = h.value;
    }
    const activeTab = getActiveTab();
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
      env.vars = preRes.updatedVars;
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
      const response = await invoke("proxy_request", {
        request: {
          url: reqUrl,
          method: reqMethod,
          headers,
          bodyBase64: hasBody ? payload.bodyBase64 : null,
          timeoutMs: 30000,
          followRedirects: true,
        },
      });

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

      els.resBody.classList.remove("empty-code");
      if (isResponseJson) {
        els.resBody.innerHTML = bodyEngine.highlightJsonHtml(displayBody);
      } else {
        els.resBody.textContent = displayBody || "(empty response body)";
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
        env.vars = postRes.updatedVars;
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

      state.history.unshift({
        method: reqMethod,
        url: reqUrl,
        status: response.status,
        durationMs: response.durationMs,
        time: new Date().toLocaleTimeString(),
      });
      if (state.history.length > 50) state.history.pop();
      renderHistory();
    } catch (err) {
      els.responseStats.classList.add("hidden");
      els.resBody.classList.remove("empty-code");
      els.resBody.textContent = `Request failed:\n${err}`;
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
    updateLocalWorkspaceUi();
    loadCollections(id);
  });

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

  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const view = btn.dataset.rail;
      const isHistory = view === "history";
      els.sidebarHeading.textContent = isHistory ? "History" : "Collections";
      els.collectionTree.classList.toggle("hidden", isHistory);
      els.historyList.classList.toggle("hidden", !isHistory);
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

  if (els.saveLocalBtn) {
    els.saveLocalBtn.addEventListener("click", () => {
      const tab = getActiveTab();
      if (!tab || !localStore) return;

      let targetCol = state.localData.collections[0];
      if (!targetCol) {
        targetCol = localStore.createLocalCollection(state.localData, "My Local Collection");
      } else if (state.localData.collections.length > 1) {
        const names = state.localData.collections.map((c, i) => `${i + 1}. ${c.name}`).join("\n");
        const choice = window.prompt(`Choose collection number to save into:\n${names}`, "1");
        const idx = Number.parseInt(choice || "", 10) - 1;
        if (Number.isInteger(idx) && state.localData.collections[idx]) {
          targetCol = state.localData.collections[idx];
        } else if (choice === null) {
          return;
        }
      }

      const defaultName = tab.name && tab.name !== "Untitled Request" ? tab.name : (els.reqUrl.value.trim() || "Untitled Request");
      const reqName = window.prompt("Request name:", defaultName);
      if (reqName === null) return;

      const bodyState = ensureTabBody(tab);
      let serializedBody = null;
      if (bodyState.mode === "raw" && bodyState.raw) {
        serializedBody = { type: "text", content: bodyState.raw };
      }

      const saved = localStore.saveRequestToLocalCollection(state.localData, targetCol.id, {
        id: tab.item?.isLocal ? tab.item.id : undefined,
        name: reqName.trim() || "Untitled Request",
        method: els.reqMethod.value,
        url: els.reqUrl.value.trim(),
        headers: normalizeKeyValueList(tab.item?.headers),
        queryParams: normalizeKeyValueList(tab.item?.queryParams),
        body: serializedBody,
      });

      if (saved) {
        tab.name = saved.name;
        tab.item = saved;
        tab.path = targetCol.name;
        state.expandedIds.add(targetCol.id);
        persistLocalState();
        activateTab(tab.id);
        if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
          loadCollections(LOCAL_WORKSPACE_ID);
        }
      }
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

  if (els.syncLocalBtn) {
    els.syncLocalBtn.addEventListener("click", openSyncModal);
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
    updateUrlHighlight();
    updateVarAutocomplete();
  });
  els.reqUrl.addEventListener("scroll", syncUrlHighlightScroll);
  els.reqUrl.addEventListener("click", () => {
    const pos = els.reqUrl.selectionStart ?? -1;
    const tok = findVarTokenAtIndex(els.reqUrl.value, pos);
    if (tok) {
      hideVarAutocomplete();
      showVarInspectPopover(tok.name, tok.start);
    } else {
      hideVarInspectPopover();
    }
  });
  els.reqUrl.addEventListener("keyup", (e) => {
    if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
    if (!state.varAutocomplete.open) {
      const pos = els.reqUrl.selectionStart ?? -1;
      const tok = findVarTokenAtIndex(els.reqUrl.value, pos);
      if (tok) {
        showVarInspectPopover(tok.name, tok.start);
      } else {
        hideVarInspectPopover();
      }
    }
  });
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

  if (els.varInspectInput) {
    els.varInspectInput.addEventListener("change", () => {
      const { varName, scope, collectionId } = state.varInspect;
      if (!varName) return;
      if (scope === "collection" && collectionId) {
        setCollectionVar(collectionId, varName, els.varInspectInput.value);
      } else {
        getActiveEnv().vars[varName] = els.varInspectInput.value;
        persistLocalState();
        renderEnvVars();
      }
      showVarInspectPopover(varName, 0);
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
    if (
      els.urlInputWrap &&
      !els.urlInputWrap.contains(e.target)
    ) {
      hideVarInspectPopover();
      hideVarAutocomplete();
    }
  });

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
    getActiveEnv().vars[k] = els.envAddVal.value;
    els.envAddKey.value = "";
    els.envAddVal.value = "";
    persistLocalState();
    renderEnvVars();
  });

  // Scripts sub-tabs & editors
  document.querySelectorAll(".script-subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".script-subtab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const which = btn.dataset.scriptTab;
      state.activeScriptSubtab = which;
      els.reqScriptBefore.classList.toggle("hidden", which !== "before");
      els.reqScriptAfter.classList.toggle("hidden", which !== "after");
    });
  });

  els.reqScriptBefore.addEventListener("input", () => {
    const active = state.openTabs.find((t) => t.id === state.activeTabId);
    if (active) {
      active.scripts = active.scripts || { beforeRequest: "", afterResponse: "" };
      active.scripts.beforeRequest = els.reqScriptBefore.value;
    }
    updateScriptIndicators();
  });

  els.reqScriptAfter.addEventListener("input", () => {
    const active = state.openTabs.find((t) => t.id === state.activeTabId);
    if (active) {
      active.scripts = active.scripts || { beforeRequest: "", afterResponse: "" };
      active.scripts.afterResponse = els.reqScriptAfter.value;
    }
    updateScriptIndicators();
  });

  document.querySelectorAll(".snippet-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = SNIPPETS[btn.dataset.snippet];
      if (!code) return;
      const editor = state.activeScriptSubtab === "after" ? els.reqScriptAfter : els.reqScriptBefore;
      editor.value = editor.value.trim() ? `${editor.value.trimEnd()}\n\n${code}\n` : `${code}\n`;
      editor.dispatchEvent(new Event("input"));
      editor.focus();
    });
  });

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

  wireTabs();
  renderEnvVars();
  openNewScratchTab();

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
