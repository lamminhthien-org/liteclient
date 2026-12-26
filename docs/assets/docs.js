/**
 * Interactive documentation data & UI behavior for LiteClient GitHub Pages site.
 */
(function () {
  const JS_MODULES = [
    {
      file: 'bridge/postman-bridge.js',
      global: 'createPostmanBridge',
      domain: 'Bridge & IPC',
      lines: 100.0,
      branches: 95.1,
      funcs: 100.0,
      desc: 'Dual-mode HTTP/JSON proxy bridge & Tauri IPC fetch/XMLHttpRequest interceptor with Shadow-DOM diagnostic HUD.',
      exports: ['createPostmanBridge', 'shouldProxyUrl', 'isLocalOrPrivateHost', 'isPostmanOrAuthHost', 'normalizeHeaders', 'serializeBodyToBase64'],
      usage: `const bridge = createPostmanBridge({ invoke: tauriInvoke });\nbridge.setMode('all'); // 'localhost' | 'all' | 'disabled'`
    },
    {
      file: 'frontend/auth-engine.js',
      global: 'AuthEngine',
      domain: 'HTTP & Auth',
      lines: 100.0,
      branches: 89.4,
      funcs: 100.0,
      desc: 'Parses, serializes, inherits, and applies Bearer, Basic, API Key, OAuth 2.0, and HMAC-signed JWT authentication.',
      exports: ['parsePostmanAuth', 'serializePostmanAuth', 'resolveEffectiveAuth', 'signJwtHmac', 'applyAuthToRequest'],
      usage: `const auth = AuthEngine.resolveEffectiveAuth(req.auth, collection.auth);\nawait AuthEngine.applyAuthToRequest(req, auth, vars);`
    },
    {
      file: 'frontend/body-engine.js',
      global: 'BodyEngine',
      domain: 'HTTP & Auth',
      lines: 100.0,
      branches: 87.36,
      funcs: 100.0,
      desc: 'Handles request body modes (none, form-data, urlencoded, raw, binary, GraphQL), query param sync, and JSON/variable highlighting.',
      exports: ['parsePostmanBody', 'buildRequestBodyPayload', 'parseQueryParamsFromUrl', 'buildUrlWithQueryParams', 'highlightJsonHtml'],
      usage: `const payload = BodyEngine.buildRequestBodyPayload(bodyState, headers);\nconst url = BodyEngine.buildUrlWithQueryParams(baseUrl, params);`
    },
    {
      file: 'frontend/body-search.js',
      global: 'BodySearch',
      domain: 'HTTP & Auth',
      lines: 100.0,
      branches: 98.51,
      funcs: 100.0,
      desc: 'Fast case-insensitive / regex search with highlighted match spans inside formatted response and request bodies.',
      exports: ['findMatches', 'highlightMatchesHtml', 'nextMatchIndex'],
      usage: `const res = BodySearch.highlightMatchesHtml(jsonText, 'userId', { activeIndex: 0 });`
    },
    {
      file: 'frontend/cookies.js',
      global: 'PostmanCookies',
      domain: 'HTTP & Auth',
      lines: 100.0,
      branches: 98.08,
      funcs: 100.0,
      desc: 'Parses Set-Cookie response headers (attributes, expiry, SameSite, Secure, HttpOnly) for the structured Cookies inspector.',
      exports: ['parseSetCookieHeader', 'extractCookiesFromHeaders'],
      usage: `const cookies = PostmanCookies.extractCookiesFromHeaders(response.headers);`
    },
    {
      file: 'frontend/code-snippet-engine.js',
      global: 'CodeSnippetEngine',
      domain: 'HTTP & Auth',
      lines: 100.0,
      branches: 89.96,
      funcs: 100.0,
      desc: 'Generates ready-to-run HTTP client snippets across 25 languages and libraries (cURL, Fetch, Axios, Python, Go, Rust, etc.).',
      exports: ['getLanguages', 'getLanguageById', 'generateCodeSnippet', 'highlightSnippetHtml'],
      usage: `const code = CodeSnippetEngine.generateCodeSnippet('curl', request, { multiline: true });`
    },
    {
      file: 'frontend/scripts-engine.js',
      global: 'ScriptsEngine',
      domain: 'Scripts & Editor',
      lines: 100.0,
      branches: 94.9,
      funcs: 100.0,
      desc: 'Sandboxed pm.* pre-request & post-response runtime supporting pm.test, Chai pm.expect assertions, variable scopes, and {{var}} interpolation.',
      exports: ['runScript', 'interpolateVariables', 'extractScriptsFromItem', 'normalizeVariablesMap', 'resolveVariableScopes'],
      usage: `const out = ScriptsEngine.runScript(scriptCode, { phase: 'after', response, envVars });`
    },
    {
      file: 'frontend/script-templates.js',
      global: 'ScriptTemplates',
      domain: 'Scripts & Editor',
      lines: 100.0,
      branches: 90.64,
      funcs: 100.0,
      desc: 'One-click pm script templates, No-Code Visual Script Builder code generator, and API Contract assertion synthesis.',
      exports: ['getTemplatesForPhase', 'generateScriptFromSteps', 'serializeScriptsForStorage', 'buildContractSnippets', 'buildBuilderStepsFromContract'],
      usage: `const js = ScriptTemplates.generateScriptFromSteps('after', builderSteps);`
    },
    {
      file: 'frontend/script-editor-engine.js',
      global: 'ScriptEditorEngine',
      domain: 'Scripts & Editor',
      lines: 100.0,
      branches: 94.74,
      funcs: 100.0,
      desc: 'JavaScript & Console syntax highlighter plus phase-aware pm.* autocomplete with live environment variable suggestions.',
      exports: ['highlightJsHtml', 'highlightConsoleHtml', 'getScriptCompletions', 'applyCompletion'],
      usage: `const items = ScriptEditorEngine.getScriptCompletions(src, cursorPos, { phase: 'after', envVars });`
    },
    {
      file: 'frontend/collection-ops.js',
      global: 'CollectionOps',
      domain: 'Collections & I/O',
      lines: 100.0,
      branches: 75.92,
      funcs: 100.0,
      desc: 'Recursive collection tree CRUD, deep cloning, OpenAPI 3.0 YAML/JSON export, and local mock route matching.',
      exports: ['addFolderToCollection', 'addRequestToCollection', 'exportCollectionToOpenApi', 'matchMockRoute'],
      usage: `const openapi = CollectionOps.exportCollectionToOpenApi(collection, { format: 'yaml' });`
    },
    {
      file: 'frontend/import-collection.js',
      global: 'ImportCollection',
      domain: 'Collections & I/O',
      lines: 100.0,
      branches: 83.88,
      funcs: 98.68,
      desc: 'Multi-format collection importer for Postman v2.1/v2.0 JSON, OpenAPI 3.x YAML/JSON, Swagger 2.0, and HAR 1.2.',
      exports: ['parseImportCollection', 'parsePostmanCollection', 'parseYaml', 'mergeImportedCollection'],
      usage: `const parsed = ImportCollection.parseImportCollection(yamlOrJsonText);`
    },
    {
      file: 'frontend/export-collection.js',
      global: 'ExportCollection',
      domain: 'Collections & I/O',
      lines: 100.0,
      branches: 77.94,
      funcs: 100.0,
      desc: 'Converts internal LiteClient collections into standard Postman v2.1 JSON preserving recursive folders, auth, variables, and scripts.',
      exports: ['convertCollectionToPostmanV21', 'serializeCollectionToPostmanV21', 'countExportStats'],
      usage: `const v21 = ExportCollection.convertCollectionToPostmanV21(collection);`
    },
    {
      file: 'frontend/docs-engine.js',
      global: 'DocsEngine',
      domain: 'Collections & I/O',
      lines: 100.0,
      branches: 86.01,
      funcs: 100.0,
      desc: 'XSS-safe Markdown renderer and automatic request/collection Markdown documentation generator.',
      exports: ['extractDescription', 'renderMarkdownHtml', 'generateRequestMarkdown', 'generateCollectionMarkdown'],
      usage: `const md = DocsEngine.generateCollectionMarkdown(collection);\nconst html = DocsEngine.renderMarkdownHtml(md);`
    },
    {
      file: 'frontend/runner-engine.js',
      global: 'RunnerEngine',
      domain: 'Runner & Flows',
      lines: 100.0,
      branches: 96.23,
      funcs: 100.0,
      desc: 'Collection Runner engine supporting Functional & Performance modes, JSON/CSV iteration data, AbortSignal, and latency percentiles.',
      exports: ['parseIterationData', 'buildRunPlan', 'executeRun', 'computePerformanceMetrics', 'formatRunSummaryText'],
      usage: `const report = await RunnerEngine.executeRun(plan, sendFn, { iterations: 5, delayMs: 50 });`
    },
    {
      file: 'frontend/flows-engine.js',
      global: 'FlowsEngine',
      domain: 'Runner & Flows',
      lines: 100.0,
      branches: 93.96,
      funcs: 100.0,
      desc: 'Directed-graph visual Flow executor (HTTP Request, FQL/JS Evaluate, Condition, Variable, Delay, Log, Display) & Journey migrator.',
      exports: ['runFlow', 'executeEvaluateCode', 'extractValueByRule', 'discoverResponsePaths', 'migrateJourneyToFlow'],
      usage: `const result = await FlowsEngine.runFlow(flow, { sendRequest, onEvent });`
    },
    {
      file: 'frontend/journey-engine.js',
      global: 'JourneyEngine',
      domain: 'Runner & Flows',
      lines: 100.0,
      branches: 75.0,
      funcs: 100.0,
      desc: 'End-to-end API Journey executor with dynamic response extraction (exact/first/last/random/index/header) and Postman script export.',
      exports: ['orderJourneyNodes', 'runJourney', 'extractValueByRule', 'generatePostmanCollectionFromJourney'],
      usage: `const run = await JourneyEngine.runJourney(journey, { sendRequest, stepDelayMs: 100 });`
    },
    {
      file: 'frontend/local-store.js',
      global: 'LocalStore',
      domain: 'State & UX',
      lines: 100.0,
      branches: 86.05,
      funcs: 100.0,
      desc: 'Offline-first local workspace storage (collections, environments, preferOffline flag) and selective Postman Cloud sync builder.',
      exports: ['loadLocalWorkspace', 'saveLocalWorkspace', 'upsertLocalRequest', 'buildSelectiveSyncPayload'],
      usage: `const payload = LocalStore.buildSelectiveSyncPayload(workspace, selectedIds);`
    },
    {
      file: 'frontend/cloud-cache.js',
      global: 'CloudCache',
      domain: 'State & UX',
      lines: 100.0,
      branches: 92.77,
      funcs: 100.0,
      desc: 'Stale-while-revalidate localStorage cache for Postman Cloud workspaces, collections, and environments with quota-safe eviction.',
      exports: ['getCachedWorkspaces', 'setCachedWorkspaces', 'getCachedCollection', 'setCachedCollection', 'clearCloudCache'],
      usage: `const cached = CloudCache.getCachedCollection(collectionId);`
    },
    {
      file: 'frontend/response-history.js',
      global: 'ResponseHistory',
      domain: 'State & UX',
      lines: 100.0,
      branches: 82.96,
      funcs: 88.0,
      desc: 'Persists request/response execution history across restarts, infers JSON schemas, and converts API Contracts to Postman Examples.',
      exports: ['recordHistoryEntry', 'inferJsonFields', 'buildApiContract', 'contractToPostmanExample', 'postmanExampleToContract'],
      usage: `const contract = ResponseHistory.buildApiContract(historyEntry, { includeBody: true });`
    },
    {
      file: 'frontend/tab-dirty.js',
      global: 'TabDirty',
      domain: 'State & UX',
      lines: 100.0,
      branches: 87.95,
      funcs: 100.0,
      desc: 'Detects unsaved request tab modifications by comparing live state against saved snapshots and persists discard preferences.',
      exports: ['createTabSnapshot', 'isTabDirty', 'loadAlwaysDiscardPref', 'saveAlwaysDiscardPref'],
      usage: `if (TabDirty.isTabDirty(activeTab)) { promptSaveBeforeClose(); }`
    },
    {
      file: 'frontend/tab-history.js',
      global: 'PostmanTabHistory',
      domain: 'State & UX',
      lines: 100.0,
      branches: 96.2,
      funcs: 100.0,
      desc: 'Bounded stack of recently closed request tabs with deduplication, keyword filtering, and storage persistence.',
      exports: ['recordClosedTab', 'removeClosedTab', 'filterClosedTabs', 'loadTabHistory', 'saveTabHistory'],
      usage: `const matches = PostmanTabHistory.filterClosedTabs(history, 'POST /users');`
    },
    {
      file: 'frontend/theme.js',
      global: 'PostmanTheme',
      domain: 'State & UX',
      lines: 100.0,
      branches: 95.92,
      funcs: 100.0,
      desc: 'Manages 17 cohesive desktop color themes with safe fallback normalization, storage persistence, and DOM data-theme binding.',
      exports: ['THEMES', 'normalizeThemeId', 'applyTheme', 'initTheme', 'getNextTheme'],
      usage: `PostmanTheme.initTheme(document.documentElement, localStorage);\nPostmanTheme.applyTheme('nord');`
    }
  ];

  const RUST_MODULES = [
    { file: 'src-tauri/src/main.rs', role: 'Binary entry point delegating to liteclient_lib::run().' },
    { file: 'src-tauri/src/lib.rs', role: 'Tauri v2 window builder, tracing initialization, AppState setup, and 28 IPC command registrations.' },
    { file: 'src-tauri/src/commands.rs', role: 'All 28 #[tauri::command] IPC handlers bridging WebView calls to Proxy, CLI, Git, and Demo Server.' },
    { file: 'src-tauri/src/proxy/client.rs', role: 'Pooled reqwest HTTP executor bypassing CORS/Mixed Content, preserving duplicate headers and binary base64 bodies.' },
    { file: 'src-tauri/src/proxy/matcher.rs', role: 'URL routing rules, wildcard host patterns, private/loopback/CGNAT IP detection, and Postman/auth bypass.' },
    { file: 'src-tauri/src/proxy/types.rs', role: 'Serde camelCase IPC request/response/config/stats DTOs and structured ProxyError enum.' },
    { file: 'src-tauri/src/cli.rs', role: 'Cross-platform Postman CLI runner (whoami, workspaces, collections, V3 YAML staging & sync, install/login).' },
    { file: 'src-tauri/src/git_ops.rs', role: 'Git repository integration (init/clone, status, export/import Postman v2.1 JSON, pull, commit & push).' },
    { file: 'src-tauri/src/demo_server.rs', role: 'Embedded Tokio HTTP Social Feed demo API (127.0.0.1:4010) compiled directly into the single binary.' },
    { file: 'src-tauri/src/bridge.rs', role: 'Embeds bridge/postman-bridge.js into the Rust binary via include_str!().' },
    { file: 'src-tauri/src/agent.rs', role: 'WebView agent helper utilities and metadata.' }
  ];

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderModules() {
    const grid = document.getElementById('module-grid');
    if (!grid) return;
    grid.innerHTML = JS_MODULES.map((m) => `
      <article class="module-card" data-domain="${escapeHtml(m.domain)}" data-search="${escapeHtml((m.file + ' ' + m.global + ' ' + m.desc + ' ' + m.exports.join(' ')).toLowerCase())}">
        <div class="module-head">
          <div class="module-name">${escapeHtml(m.file)}</div>
          <span class="module-domain">${escapeHtml(m.domain)}</span>
        </div>
        <p class="module-desc">${escapeHtml(m.desc)}</p>
        <div class="module-exports">
          ${m.exports.map((e) => `<code>${escapeHtml(e)}</code>`).join('')}
        </div>
        <pre class="module-usage"><code>${escapeHtml(m.usage)}</code></pre>
        <div class="module-meta">
          <span>Global: <code>${escapeHtml(m.global)}</code></span>
          <span class="cov-pill">✓ ${m.lines.toFixed(0)}% lines</span>
        </div>
      </article>
    `).join('');
  }

  function renderCoverageTable() {
    const tbody = document.getElementById('coverage-tbody');
    if (!tbody) return;
    tbody.innerHTML = JS_MODULES.map((m) => `
      <tr>
        <td><code>${escapeHtml(m.file)}</code></td>
        <td>
          <span class="bar-track"><span class="bar-fill" style="width:${m.lines}%"></span></span>
          <strong>${m.lines.toFixed(2)}%</strong>
        </td>
        <td>${m.branches.toFixed(2)}%</td>
        <td>${m.funcs.toFixed(2)}%</td>
        <td><span class="cov-pill">0 uncovered</span></td>
      </tr>
    `).join('');
  }

  function renderRustTable() {
    const tbody = document.getElementById('rust-tbody');
    if (!tbody) return;
    tbody.innerHTML = RUST_MODULES.map((r) => `
      <tr>
        <td><code>${escapeHtml(r.file)}</code></td>
        <td>${escapeHtml(r.role)}</td>
      </tr>
    `).join('');
  }

  function setupFiltersAndSearch() {
    let activeDomain = 'All';
    const searchInput = document.getElementById('doc-search');
    const chips = document.querySelectorAll('.chip[data-filter]');

    function applyFilter() {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      document.querySelectorAll('.module-card').forEach((card) => {
        const domainOk = activeDomain === 'All' || card.dataset.domain === activeDomain;
        const searchOk = !q || (card.dataset.search || '').includes(q);
        card.classList.toggle('hidden', !(domainOk && searchOk));
      });
    }

    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        chips.forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        activeDomain = chip.dataset.filter;
        applyFilter();
      });
    });

    if (searchInput) {
      searchInput.addEventListener('input', applyFilter);
    }
  }

  function setupThemeToggle() {
    const saved = localStorage.getItem('liteclient-docs-theme') || 'dark';
    document.documentElement.setAttribute('data-theme', saved);

    const toggle = () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('liteclient-docs-theme', next);
      if (window.mermaid) {
        location.reload();
      }
    };

    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', toggle);
    });
  }

  function setupMobileMenu() {
    const btn = document.getElementById('mobile-menu-btn');
    const sidebar = document.getElementById('sidebar');
    if (!btn || !sidebar) return;
    btn.addEventListener('click', () => sidebar.classList.toggle('open'));
    sidebar.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', () => sidebar.classList.remove('open'));
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupThemeToggle();
    renderModules();
    renderCoverageTable();
    renderRustTable();
    setupFiltersAndSearch();
    setupMobileMenu();

    if (window.mermaid) {
      const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'default' : 'dark';
      window.mermaid.initialize({ startOnLoad: true, theme, securityLevel: 'loose' });
    }
  });
})();
