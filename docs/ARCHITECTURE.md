# LiteClient — Codebase Architecture & Engineering Guide

> **LiteClient** is an unofficial, lightweight desktop GUI wrapper for Postman CLI (`postman`), built with **Tauri v2**, **Rust**, **modular zero-dependency JavaScript engines**, and **React Flow** (for Flows & API Journey visual canvases).

---

## 1. High-Level Architecture

LiteClient separates **native OS & network capabilities** (Rust/Tauri v2) from **pure business logic** (21 frontend JS engines + 1 dual-mode HTTP/IPC bridge) and **presentation** (`frontend/app.js` + React Flow studio bundles). Every JS engine is written as a UMD module (`window.*` in the WebView, `module.exports` in Node.js) with **zero runtime npm dependencies**, enabling fast native execution and **100% unit test line coverage** via Node's built-in test runner.

```mermaid
flowchart TB
    subgraph UI["Desktop WebView UI (Tauri v2)"]
        INDEX["frontend/index.html + styles.css"]
        APP["frontend/app.js\n(Workbench Controller & State)"]
        STUDIO["journey-studio/src/*.jsx\n(React Flow Canvas — Flows & Journey)"]
        ENGINES["21 Modular JS Engines\n(frontend/*.js — 100% Unit Test Coverage)"]
        BRIDGE["bridge/postman-bridge.js\n(Dual-Mode fetch/XHR IPC Interceptor + HUD)"]
    end

    subgraph RUST["Rust Native Backend (src-tauri/src/)"]
        LIB["lib.rs\n(Tauri Builder, Window & Tracing)"]
        CMD["commands.rs\n(28 #[tauri::command] IPC Handlers)"]
        PROXY["proxy/\n(reqwest Pooled HTTP Engine + Matcher)"]
        CLI["cli.rs\n(Postman CLI Runner & V3 Tree Parser)"]
        GIT["git_ops.rs\n(Git Init/Clone/Export/Import/Push/Pull)"]
        DEMO["demo_server.rs\n(Embedded Social Feed HTTP Server)"]
        AGENT["agent.rs & bridge.rs\n(WebView Agent & Bridge Injector)"]
    end

    subgraph EXT["External Systems"]
        PMCLI["Postman CLI (postman)\n-> Postman Cloud"]
        APIS["Target REST / GraphQL APIs\n(Localhost, Private, Public)"]
        GITREPO["Git Repositories\n(GitHub, GitLab, Local)"]
    end

    INDEX --> APP
    APP --> ENGINES
    APP --> STUDIO
    STUDIO --> ENGINES
    APP -- "Tauri invoke()" --> CMD
    BRIDGE -- "Tauri invoke()" --> CMD
    LIB --> CMD
    CMD --> PROXY
    CMD --> CLI
    CMD --> GIT
    CMD --> DEMO
    LIB --> AGENT
    LIB --> BRIDGE
    PROXY --> APIS
    CLI --> PMCLI
    GIT --> GITREPO
    DEMO -. "http://127.0.0.1:4010" .-> PROXY
```

---

## 2. Layer-by-Layer Breakdown

### 2.1 Rust Native Backend (`src-tauri/src/`)

| Module | Responsibility | Key Exports / Entrypoints |
| --- | --- | --- |
| `src-tauri/src/main.rs` | Binary entry point | Delegates to `liteclient_lib::run()` |
| `src-tauri/src/lib.rs` | Tauri v2 app bootstrap, tracing setup, `AppState` registration, 28 IPC commands | `run()` |
| `src-tauri/src/commands.rs` | Tauri IPC boundary between WebView and Rust services | `AppState`, `HealthCheckResponse`, 28 `#[tauri::command]` handlers |
| `src-tauri/src/proxy/mod.rs` | HTTP proxy subsystem re-exports | `ProxyConfig`, `ProxyMode`, `ProxyRequest`, `ProxyResponse`, `ProxyStats`, `ProxyEngine` |
| `src-tauri/src/proxy/types.rs` | Serde camelCase IPC DTOs & error types | `ProxyMode`, `ProxyConfig`, `ProxyRequest`, `ProxyResponse`, `ProxyStats`, `ProxyError` |
| `src-tauri/src/proxy/matcher.rs` | URL routing, wildcard host matching, private/loopback IP detection, Postman/auth bypass | `should_proxy_url`, `is_localhost_host`, `is_local_or_private_host`, `is_postman_or_auth_host`, `host_matches_pattern` |
| `src-tauri/src/proxy/client.rs` | Pooled `reqwest` HTTP executor (bypasses CORS/Mixed Content, preserves duplicate headers & binary base64 payloads, tracks stats) | `ProxyEngine::new`, `execute`, `get_config`, `update_config`, `get_stats` |
| `src-tauri/src/cli.rs` | Cross-platform `postman` CLI wrapper (workspace/collection/environment CRUD, V3 YAML staging & sync, install/update/login/logout) | `get_cli_status`, `list_workspaces`, `list_collections`, `get_collection`, `update_collection`, `sync_local_to_new_workspace` |
| `src-tauri/src/git_ops.rs` | Version-control collections as Postman v2.1 JSON files in Git repositories | `git_status`, `git_init_or_clone`, `git_export_collections`, `git_import_collections`, `git_commit_and_push`, `git_pull` |
| `src-tauri/src/demo_server.rs` | Embedded in-binary Tokio HTTP Social Feed demo server for zero-setup Journey/Flows testing | `DemoServerManager::start`, `stop`, `status` |
| `src-tauri/src/agent.rs` | WebView agent helper utilities | Agent metadata & init helpers |
| `src-tauri/src/bridge.rs` | Embeds `bridge/postman-bridge.js` into the Rust binary via `include_str!` | `BRIDGE_SCRIPT` |

#### Tauri IPC Commands (28 Total)

- **HTTP Proxy & Health**: `proxy_request`, `get_proxy_config`, `update_proxy_config`, `get_proxy_stats`, `health_check`
- **Postman CLI & Cloud Sync**: `cli_status`, `list_workspaces`, `list_collections`, `get_collection`, `delete_collection`, `update_collection`, `list_environments`, `get_environment`, `update_environment`, `sync_local_to_new_workspace`, `install_postman_cli`, `update_postman_cli`, `login_postman_cli`, `logout_postman_cli`
- **Embedded Demo Server**: `demo_server_status`, `start_demo_server`, `stop_demo_server`
- **Git Version Control**: `git_status`, `git_init_or_clone`, `git_export_collections`, `git_import_collections`, `git_commit_and_push`, `git_pull`

---

### 2.2 Dual-Mode HTTP/IPC Bridge (`bridge/postman-bridge.js`)

Intercepts browser `fetch()` and `XMLHttpRequest` calls inside a WebView and routes matching URLs through Tauri IPC (`proxy_request`) to Rust's `ProxyEngine`. Includes:
- Host & mode routing (`localhost`, `all`, `disabled`, allowlist/denylist, automatic Postman/auth host bypass)
- Binary/text body serialization to base64 (with pure-JS UTF-8 fallbacks)
- Duplicate `Set-Cookie` header preservation
- Shadow-DOM floating diagnostic HUD (`Alt+Shift+P`) with live request ring buffer

---

### 2.3 Frontend Modular JS Engines (`frontend/*.js`)

All 21 modules are pure JavaScript UMD modules with **100.00% unit test line coverage**:

#### HTTP, Auth, Body & Code Generation
| Module | Global (`window.*`) | Purpose |
| --- | --- | --- |
| `frontend/auth-engine.js` | `AuthEngine` | Auth parsing, serialization, inheritance (`inherit`/`noauth`), HMAC-SHA256/384/512 JWT signing, and request header/query injection (`bearer`, `basic`, `apikey`, `oauth2`, `jwt`) |
| `frontend/body-engine.js` | `BodyEngine` | Request body modes (`none`, `formdata`, `urlencoded`, `raw`, `binary`, `graphql`), URL query parsing/building, JSON syntax highlighting, `{{var}}` inline highlighting |
| `frontend/body-search.js` | `BodySearch` | Highlighted text & regex search inside response/request bodies with match navigation |
| `frontend/cookies.js` | `PostmanCookies` | `Set-Cookie` parsing, response cookie extraction, and cookie table rendering helpers |
| `frontend/code-snippet-engine.js` | `CodeSnippetEngine` | Generates ready-to-run HTTP client snippets across **25 language/library targets** (cURL, Fetch, Axios, Python, Go, Rust, Java, C#, PHP, Ruby, Swift, etc.) + syntax highlighting |

#### Scripting, Templates & Editor Intelligence
| Module | Global (`window.*`) | Purpose |
| --- | --- | --- |
| `frontend/scripts-engine.js` | `ScriptsEngine` | Sandboxed `pm.*` pre-request & post-response runtime (`pm.test`, `pm.expect` Chai assertions, `pm.environment`, `pm.collectionVariables`, `pm.variables`, `pm.request`, `pm.response`, `{{var}}` interpolation) |
| `frontend/script-templates.js` | `ScriptTemplates` | One-click script templates, No-Code Visual Script Builder code generator, and API Contract snippet/step synthesis |
| `frontend/script-editor-engine.js` | `ScriptEditorEngine` | JS/Console syntax highlighter and phase-aware (`before`/`after`) `pm.*` autocomplete engine with live variable suggestions |

#### Collections, Docs, Import/Export & Runner
| Module | Global (`window.*`) | Purpose |
| --- | --- | --- |
| `frontend/collection-ops.js` | `CollectionOps` | Recursive collection tree CRUD (folders/requests), deep cloning, OpenAPI 3.0 YAML/JSON export, and local mock server route matching |
| `frontend/import-collection.js` | `ImportCollection` | Multi-format parser (Postman v2.1/v2.0 JSON, OpenAPI 3.x YAML/JSON, Swagger 2.0, HAR 1.2) + built-in YAML parser & collection merge |
| `frontend/export-collection.js` | `ExportCollection` | Exports internal LiteClient collections to standard Postman v2.1 JSON with recursive folders, auth, variables, bodies, and scripts |
| `frontend/docs-engine.js` | `DocsEngine` | Safe Markdown renderer (XSS-sanitized links) and automatic request/collection Markdown documentation generator |
| `frontend/runner-engine.js` | `RunnerEngine` | Collection Runner supporting Functional & Performance modes, JSON/CSV iteration data, delays, `stopOnError`, `AbortSignal`, percentile latency metrics (`p50`/`p90`/`p95`/`p99`), and throughput |

#### Visual Flows & API Journey Engines
| Module | Global (`window.*`) | Purpose |
| --- | --- | --- |
| `frontend/flows-engine.js` | `FlowsEngine` | Directed-graph visual Flow executor (`start`, `httpRequest`, `evaluate` with FQL/JS, `condition`, `variable`, `delay`, `log`, `display`), response path discovery, Journey migration, and Postman collection export |
| `frontend/journey-engine.js` | `JourneyEngine` | Linear/DAG API Journey runner (`Login -> List -> Pick Random -> Detail -> Logout`), variable extraction rules (`exact`, `first`, `last`, `random`, `index`, `header`), and Postman test script generation |

#### Persistence, Caching, Tabs & Themes
| Module | Global (`window.*`) | Purpose |
| --- | --- | --- |
| `frontend/local-store.js` | `LocalStore` | Offline-first local workspace persistence (`localStorage`), in-place request/script updates, and selective cloud sync payload builder |
| `frontend/cloud-cache.js` | `CloudCache` | Stale-while-revalidate cache for Postman Cloud workspaces, collections, and environments with quota-safe eviction |
| `frontend/response-history.js` | `ResponseHistory` | Persisted request/response execution history, JSON schema inference, and API Contract <-> Postman Example conversion |
| `frontend/tab-dirty.js` | `TabDirty` | Tracks unsaved request tab mutations against saved snapshots + discard preference persistence |
| `frontend/tab-history.js` | `PostmanTabHistory` | Recently closed tabs stack with deduplication, search filtering, and persistence |
| `frontend/theme.js` | `PostmanTheme` | Manages **17 built-in themes** (Dark, Light, Nord, Solarized, Dracula, Catppuccin, Tokyo Night, etc.) with storage persistence and `data-theme` DOM binding |

---

### 2.4 Desktop Controller & Visual Canvas (`frontend/app.js` & `journey-studio/`)

- **`frontend/app.js`**: Coordinates the Tauri desktop workbench (welcome CLI pre-check, workspace/collection sidebar tree, multi-tab request editor, response viewer, runner modal, Git sync panel, environment editor, and IPC calls).
- **`journey-studio/src/`**: React 19 + `@xyflow/react` visual canvas bundled by `esbuild` (`scripts/build-journey-studio.mjs`) into `frontend/flows-studio.bundle.js` and `frontend/journey-studio.bundle.js`:
  - `FlowsStudio.jsx` & `blocks/FlowBlocks.jsx` — Postman-Flows-style block canvas (`Start`, `HTTP Request`, `Evaluate`, `Condition`, `Variable`, `Delay`, `Log`, `Display`, `Annotation`)
  - `JourneyStudio.jsx`, `ApiStepNode.jsx`, `ScriptExportModal.jsx` — API Journey builder & Postman script exporter
  - `blocks/BlockFloatingToolbar.jsx`, `blocks/JsonTreeViewer.jsx` — Interactive block controls & JSON response property picker

---

## 3. Core Data Flows

### 3.1 HTTP Request Execution Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant App as frontend/app.js
    participant Scripts as ScriptsEngine
    participant AuthBody as AuthEngine & BodyEngine
    participant IPC as Tauri IPC (commands.rs)
    participant Proxy as Rust ProxyEngine (reqwest)
    participant API as Target API
    participant Store as ResponseHistory & Cookies

    User->>App: Click Send
    App->>Scripts: runScript(beforeRequest, pmContext)
    Scripts-->>App: Mutated vars, headers, body, console logs
    App->>Scripts: interpolateVariables(url, headers, body, scopes)
    App->>AuthBody: applyAuthToRequest() + buildRequestBodyPayload()
    App->>IPC: invoke("proxy_request", ProxyRequest)
    IPC->>Proxy: engine.execute(request)
    Proxy->>API: Native HTTP/HTTPS (no CORS restrictions)
    API-->>Proxy: Status, Headers (preserving duplicates), Body, Timing
    Proxy-->>IPC: ProxyResponse (base64/text + durationMs)
    IPC-->>App: Response payload
    App->>Scripts: runScript(afterResponse, pmContext + pm.response)
    Scripts-->>App: Test results (pass/fail), extracted env vars, logs
    App->>Store: recordHistoryEntry() + parseResponseCookies()
    App-->>User: Render Response, Tests, Console, Cookies & Updated Env
```

### 3.2 Workspace Sync (Cloud, Local & Git)

```mermaid
flowchart LR
    UI["LiteClient Workbench"]

    subgraph CLOUD["Postman Cloud Mode"]
        CACHE["CloudCache\n(Stale-While-Revalidate)"]
        CLI["Rust cli.rs\n(postman CLI)"]
        PM["Postman Cloud"]
    end

    subgraph LOCAL["Offline Local Mode"]
        LS["LocalStore\n(localStorage)"]
    end

    subgraph GIT["Git Sync Mode"]
        EXP["ExportCollection / ImportCollection\n(Postman v2.1 JSON)"]
        GOPS["Rust git_ops.rs\n(git status/pull/commit/push)"]
        REPO["Git Repository"]
    end

    UI <--> CACHE
    CACHE <--> CLI
    CLI <--> PM
    UI <--> LS
    LS -. "sync_local_to_new_workspace" .-> CLI
    UI <--> EXP
    EXP <--> GOPS
    GOPS <--> REPO
```

---

## 4. Testing & 100% Coverage Architecture

LiteClient enforces dual-runtime automated testing with zero external test frameworks:

- **JavaScript Unit Tests (`npm run test:js` / `npm run test:coverage`)**:
  - Uses Node.js built-in `node:test`, `node:assert/strict`, and `--experimental-test-coverage`.
  - **257 unit tests** across 22 `.test.mjs` suites covering **100.00% of lines** in all 21 `frontend/*.js` engines and `bridge/postman-bridge.js`.
- **Rust Unit & Integration Tests (`npm run test:rust`)**:
  - Uses Cargo + Tokio async tests (`39 passed`, plus `2 ignored` live Postman CLI E2E round-trip tests).
  - Covers `proxy::matcher`, `proxy::types`, `proxy::client` (against local loopback test servers), `cli` V3 staging & YAML generation, `commands::AppState`, `demo_server`, and `git_ops`.

### Running Tests Locally

```bash
# Run all JS + Rust tests
npm test

# Run JS unit tests with 100% coverage verification
npm run test:coverage

# Run Rust tests only
npm run test:rust
```

---

## 5. Build, Scripts & CI/CD

| Script / Workflow | Purpose |
| --- | --- |
| `scripts/build-journey-studio.mjs` | Bundles React Flow `FlowsStudio` & `JourneyStudio` with `esbuild` into `frontend/*.bundle.{js,css}` |
| `scripts/build-bundle.mjs` | Auto-detects host OS and builds native Tauri installer (`.dmg`, `.msi`/`.exe`, `.AppImage`/`.deb`/`.rpm`) |
| `scripts/bump-version.mjs` | Synchronizes semantic version across `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` |
| `scripts/generate-homebrew.mjs` | Generates Homebrew Cask (macOS) and Formula (Linux) manifests for `lamminhthien-org/homebrew-tap` |
| `.github/workflows/release.yml` | 6-target cross-platform build matrix (macOS/Windows/Linux × arm64/amd64) + GitHub Release + Homebrew Tap publish |
| `.github/workflows/pages.yml` | Automatically deploys `docs/` architecture & API documentation to GitHub Pages |
