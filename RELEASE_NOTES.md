# LiteClient v1.7.3 Release Notes

Release **v1.7.3** of **LiteClient** — a fast, native desktop **wrapper UI for Postman CLI (`postman`)** built with **Tauri v2 + Rust** to interact with Postman collections, environments, and workspaces and sync seamlessly with Postman Cloud.

## What's New in v1.7.3

- **Distinctive LiteClient Brand Identity & Indigo UI Palette (`frontend/styles.css`, `frontend/theme.js`, `journey-studio/src/`, `docs/assets/docs.css`)**:
  - Replaced the default orange accent palette with LiteClient's own **Indigo** palette (`#6366f1` in Dark theme, `#4f46e5` in Light theme) across the workbench, Visual Flows Studio, API Journey canvas, and documentation portal.
  - Updated theme switcher swatches and rebuilt the Flows/Journey Studio bundles.
- **New LiteClient App Icons (`src-tauri/icons/`)**:
  - Designed a fresh Indigo squircle app icon with a geometric lightning mark and regenerated all desktop & mobile icon assets (`.icns`, `.ico`, PNGs, Windows Store tiles, iOS, and Android).
- **UI Labels, Comments & Screenshots Refresh (`frontend/index.html`, `frontend/app.js`, `journey-studio/src/`, `docs/screenshots/`)**:
  - Updated accessibility labels (e.g., `Visual Flows Studio`), sample URLs, and source comments to reflect LiteClient's independent branding.
  - Refreshed key README screenshots (`app-demo.png`, `theme-switcher.png`, `resources-public-private.png`, `api-journey-canvas.png`) with the new LiteClient Indigo UI.
- **Verification**:
  - Verified with **257/257** JS tests, **39/39** Rust unit tests, and **4/4** backend performance benchmarks passing.

## Previous Release (v1.7.2)

- **Backend Performance & Memory Safety for Older/Modest Hardware (`src-tauri/src/proxy/`, `cli.rs`, `git_ops.rs`)**:
  - **Streaming Response Size Cap & OOM Protection (`proxy/types.rs`, `proxy/client.rs`)**: Added `max_response_bytes` (default `50 MB`, `0` = unlimited) and `ProxyError::ResponseTooLarge`, switching from unbounded `response.bytes().await` to chunked streaming (`response.chunk().await`) to prevent OOM and gzip/brotli decompression bombs on 8 GB RAM laptops.
  - **Non-Blocking Tokio 2-Worker Runtime (`proxy/client.rs`, `cli.rs`, `git_ops.rs`)**: Offloaded heavy Base64 encode/decode (`> 256 KB`), V3 YAML staging/cleanup, large collection JSON parsing (`> 256 KB`), and Git bulk export/import to `tokio::task::spawn_blocking`.
  - **Lock-Free Stats & Bounded Concurrency (`proxy/client.rs`)**: Replaced `RwLock<ProxyStats>` with `AtomicU64` counters, stored config in `Arc<ProxyConfig>`, added a `Semaphore(64)` concurrency cap, tuned `reqwest` connection pool (`connect_timeout: 15s`, `pool_max_idle_per_host: 8`, `pool_idle_timeout: 60s`), and removed per-header string allocations.
  - **Faster CLI & Git Operations (`cli.rs`, `git_ops.rs`)**: Cached `find_postman_binary()` and `git --version`, parallelized `get_cli_status()` and `git_status()` via `tokio::join!`, added RAII `TempDirGuard` cleanup, `MAX_FOLDER_DEPTH = 32`, `BufWriter` compact JSON staging, and `60s` timeout + `Stdio::null()` on `run_git`.
- **Frontend WebView Large-Response Safeguards (`frontend/app.js`)**:
  - Guarded auto JSON pretty-printing (`<= 1 MB`), JSON syntax highlighting (`<= 256 KB`), full DOM rendering (truncating preview at `1 MB` when `> 2 MB`), and in-DOM search highlighting (`<= 512 KB`) with `150 ms` search input debouncing to prevent WebView freezes on multi-MB payloads.
- **Backend Performance Benchmark Suite (`src-tauri/tests/perf_benchmark.rs`)**:
  - Added release-mode benchmarks covering 2-worker Tokio large-payload proxy, 32-way concurrency/event-loop lag, 1,000-request V3 staging, and 50-collection Git bulk export/import/status.
- **Verification**:
  - Verified with **257/257** JS tests, **39/39** Rust unit tests, and **4/4** backend performance benchmarks passing.

## Previous Release (v1.7.1)

- **Disable Native WebView "Reload" Context Menu (`frontend/app.js`)**:
  - Suppressed the default browser/WebView right-click menu ("Reload") across the desktop UI while preserving custom collection/request context menus and native edit/copy menus on editable inputs, textareas, and selected text.
  - Right-clicking outside an open collection or request context menu now cleanly dismisses it.
- **Verification**:
  - Verified with **159/159** JS tests and **39/39** Rust tests passing.

## Previous Release (v1.7.0)

- **13 New Editor & UI Themes (`frontend/theme.js`, `frontend/styles.css`, `frontend/index.html`, `frontend/theme.test.mjs`)**:
  - Added **Ayu Dark**, **Ember**, **GitHub Dark**, **GitHub Light**, **Gruvbox**, **Night Owl**, **Rosé Pine Dawn**, **Tokyo Night**, **One Dark Pro**, **Dracula**, **Catppuccin Mocha**, **Monokai Pro**, and **Kanagawa** to the theme switcher.
- **Draggable Sidebar & Request/Response Resizers (`frontend/index.html`, `frontend/styles.css`, `frontend/app.js`)**:
  - Added a vertical column drag handle to resize the Explorer sidebar (with double-click to reset to default width) and a horizontal split drag handle between the Request and Response panels (with double-click to reset to 50/50).
  - Persisted sidebar width and editor split ratio in `localStorage`.
- **Auto-Detecting Native Bundle Script (`scripts/build-bundle.mjs`, `package.json`, `README.md`)**:
  - Added `npm run build:bundle` to detect the host OS and automatically build native installers/bundles (`.app`/`.dmg` on macOS, `.exe`/`.msi` on Windows, `.AppImage`/`.deb`/`.rpm` on Linux).
- **Homebrew Release Automation Fix (`.github/workflows/homebrew.yml`)**:
  - Triggered the Homebrew tap update workflow on release publish and matched release assets by glob.
- **Verification**:
  - Verified with **159/159** JS tests and **39/39** Rust tests passing.

## Previous Release (v1.6.3)

- **Postman Cloud Variable Sync Fix (`src-tauri/src/cli.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `frontend/app.js`)**:
  - Added native Rust/Tauri command `update_environment` to stage `.postman/resources.yaml` and `postman/environments/<name>.environment.yaml` and push environment variable updates to Postman Cloud via `postman workspace push --yes --json`.
  - Wired debounced Postman Cloud sync for cloud environment variables on add, delete, inline variable inspector edits, and pre/post-request script updates (`pm.environment.set`).
  - Wired debounced Postman Cloud sync for cloud collection variables on `setCollectionVar` / `deleteCollectionVar`, and ensured `syncCloudCollectionUpdate` always merges active collection variable overrides.
- **Verification**:
  - Verified with **158/158** JS tests and **39/39** Rust tests passing.

## Previous Release (v1.6.2)

- **Code Snippet Variable Resolution Fix (`frontend/index.html`, `frontend/app.js`)**:
  - Enabled **Resolve `{{variables}}`** by default in the Code Snippet settings so collection and environment variables (e.g. `{{url}}`) resolve automatically in generated snippets.
  - Interpolated `{{variables}}` in `form-data` and `x-www-form-urlencoded` body fields for both the **Code Snippet** tab and the **Copy as ›** context submenu.

## Previous Release (v1.6.1)

- **Code Snippet Tab & Cleaner Workspace Layout (`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`)**:
  - Moved **Code Snippet** into the response tabs right beside **Contracts**, removing the right sidebar column and its statusbar toggle to maximize request/response workspace width.
- **Right-Click "Copy as ›" Code Snippet Submenu (`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`)**:
  - Added a **Copy as ›** submenu to the API request context menu listing all supported code snippet languages so any request in a collection can be copied directly to the clipboard with auth, headers, body, and snippet options applied.
- **Script Editor Syntax Highlighting & Autocomplete (`frontend/script-editor-engine.js`, `frontend/script-editor-engine.test.mjs`, `frontend/app.js`)**:
  - Added JavaScript syntax highlighting, console log highlighting, and `pm.*` / variable autocomplete for the script editor.
- **Local Store & CLI Sync Improvements (`frontend/local-store.js`, `frontend/local-store.test.mjs`, `src-tauri/src/cli.rs`)**:
  - Improved local store request persistence and Postman CLI workspace sync handling.
- **Verification**:
  - Verified with **158/158** JS tests and **38/38** Rust tests passing.

## Previous Release (v1.5.0)

- **Request & Response Body Search (`frontend/body-search.js`, `frontend/body-search.test.mjs`, `frontend/app.js`, `frontend/index.html`)**:
  - Added inline find bars (`⌘F` / `Ctrl+F`) for both the **Request Body** and **Response Body** editors.
  - Supports live match counting, **Match Case (`Aa`)**, next/previous navigation (`Enter` / `Shift+Enter`), `Esc` to close, and HTML-safe highlighting across syntax-highlighted JSON/code blocks.
- **Tab Switcher & Recently Closed Tabs (`frontend/tab-history.js`, `frontend/tab-history.test.mjs`, `frontend/app.js`)**:
  - Added a searchable **Tab Switcher** popover (`⇧⌘A`) with overflow indicator to quickly filter open tabs by name, method, URL, or path.
  - Tracks and persists **Recently Closed Tabs** so accidentally closed requests can be reopened in one click.
- **Unsaved Changes Tracking & Dirty Tab Protection (`frontend/tab-dirty.js`, `frontend/tab-dirty.test.mjs`, `frontend/app.js`)**:
  - Tracks tab dirty state against saved snapshots across method, URL, params, body, auth, scripts, and description, with quick save (`⌘S` / `Ctrl+S`).
  - Prompts before closing unsaved tabs, with an optional **"Always discard unsaved changes"** preference persisted in local storage.
- **Searchable Workspace Switcher & Tab Bar Environment Quick Look (`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`)**:
  - Replaced the basic workspace `<select>` with a searchable **Workspace Switcher** popover featuring a local-changes sync indicator and one-click refresh/sync actions.
  - Added an **Active Environment** selector and **Environment Quick Look** variable counter directly in the tab bar.
- **Request-Level Collection Operations (`frontend/collection-ops.js`, `frontend/collection-ops.test.mjs`)**:
  - Added `renameRequestInItems`, `duplicateRequestInItems`, and `deleteRequestFromItems` helpers and UI support for renaming, duplicating, and deleting individual requests inside collections and nested folders.
- **Verification**:
  - Verified with **144/144** JS tests and **38/38** Rust tests passing.

## Previous Release (v1.4.3)

- **Postman Cloud Sync for Collection Edit & Delete (`src-tauri/src/cli.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `frontend/app.js`)**:
  - Fixed a bug where editing (rename, add request/folder, sort, duplicate) or deleting a collection in a Postman Cloud workspace only updated local state and did not sync to Postman Cloud.
  - Added native Rust/Tauri commands `delete_collection` (`postman collection delete <id> --yes --json`) and `update_collection` (stages `.postman/resources.yaml` with `cloudResources` mapping + recursive folder/request YAML and runs `postman workspace push --yes --json`).
  - Wired frontend collection edit and delete actions to sync with Postman Cloud and keep `cloudCache` up to date.
- **JSONPlaceholder API Journey Example (`examples/jsonplaceholder-journey.postman_collection.json`, `frontend/journey-engine.js`, `journey-studio/src/JourneyStudio.jsx`)**:
  - Added a ready-to-run JSONPlaceholder example collection for the API Journey / Flows Studio.
- **CRM CRUD API Example & E2E Verification (`examples/crm-crud-api/`)**:
  - Added a zero-dependency Node.js CRM CRUD API (`contacts` & `deals`) and ready-to-import Postman v2.1 collection (`crm-crud.postman_collection.json`).
  - Verified with **129/129** JS tests, **38/38** Rust tests, native release build, and live browser E2E testing against the CRM CRUD API.

## Previous Release (v1.4.2)

- **Restored Flows / API Journey Studio (`frontend/index.html`, `frontend/app.js`)**:
  - Re-enabled the **Flows / API Journey** visual workflow builder (inspired by Postman Flows and Postman `pm.test` scripting) in the navigation rail and workbench, removing the `FLOWS_ENABLED = false` gate.
  - Updated rail view switching so `#right-sidebar` cleanly hides when entering Flows Studio and restores when returning to Collections, History, or Resources.
  - Verified with all JS/Rust unit tests (128 JS + 38 Rust) and a live end-to-end browser test executing a multi-block flow against the embedded demo server.

## Previous Release (v1.4.1)

- **Collection Runner Fix (`frontend/app.js`)**:
  - Fixed a runtime `ReferenceError: getActiveEnvVars is not defined` crash when clicking **Start run** in the Collection Runner.
- **Browser Mode HTTP Fallback (`frontend/app.js`)**:
  - Added a native `fetch()` fallback in the request sender when running outside the Tauri runtime.
- **CI Release Pipeline Fix (`.github/workflows/release.yml`)**:
  - Ensured the GitHub Actions release job always applies `--notes-file RELEASE_NOTES.md` and the release title even when uploading artifacts to an existing release.
- **E2E Verification & Screenshots (`README.md`, `docs/screenshots/`)**:
  - Verified HAR, OpenAPI 3.x YAML/JSON, Public Catalog, and Public URL imports, live requests, Code Snippets, Collection Runner, and Themes end-to-end, and updated `README.md` with new screenshots.

## Previous Release (v1.4.0)

- **Multi-Format Spec & Collection Importer (`frontend/import-collection.js`)**:
  - Added built-in YAML parser and converters for **OpenAPI 3.x (JSON/YAML)**, **Swagger 2.0 (JSON/YAML)**, and **HAR (`.har`)** files alongside Postman v2.1 / v2.0 JSON.
  - Supports `$ref` resolution, schema example generation, tag-based folder grouping, and direct file upload or raw paste in the Import modal (covered by `frontend/import-collection.test.mjs`).
- **Private & Public Resources Panel (`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`)**:
  - Reorganized the Resources sidebar into **Private Resources** (Import Collection, Fork Collection, Git Sync) and **Public Resources** tabs.
  - Added a searchable **Public API Collections** catalog and **Import from Public URL** to fetch and import OpenAPI, Swagger, or Postman JSON/YAML specs directly into your workspace.
- **Documentation Updates**:
  - Updated `README.md` to highlight LiteClient as a desktop wrapper UI for Postman CLI for interacting with Postman collections and syncing with Postman Cloud.

## Previous Release (v1.3.0)

- **Git Operations & Collection Sync (`src-tauri/src/git_ops.rs`)**:
  - Added native Rust/Tauri commands for `git_status`, `git_init_or_clone`, `git_export_collections`, `git_import_collections`, `git_commit_and_push`, and `git_pull`.
- **Import Collection (`frontend/import-collection.js`)**:
  - Added support for importing Postman collections with automated test coverage (`frontend/import-collection.test.mjs`).
- **Code Snippet Generator (`frontend/code-snippet-engine.js`)**:
  - Added code snippet generation engine with automated test coverage (`frontend/code-snippet-engine.test.mjs`).
- **Resources Panel & UI Enhancements**:
  - Updated workbench UI (`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`) to support importing, forking, and Git resources.
- **Flows Feature Disabled**:
  - Disabled the **Flows** navigation rail button, studio view container, and studio bundle loading in `frontend/index.html` and gated rail switching behind `FLOWS_ENABLED = false` in `frontend/app.js`.

## Previous Release (v1.2.0)

- **Flows Studio (Visual API Workflow Builder)**:
  - Upgraded the visual workflow builder into **Flows** in the left activity rail (`flows-studio.bundle.{js,css}`), powered by **React Flow** (`@xyflow/react`).
  - Added visual blocks (`Start`, `HTTP Request`, `Evaluate`, `Condition`, `Display`), floating block toolbar, and interactive JSON tree viewer.
  - Supports `pm.test` evaluation, status/condition branching (`True` / `False` / `Fail` ports), and automatic migration from legacy API Journeys storage (`window.JourneyStudio` alias preserved).
- **Collection Runner Workbench**:
  - Added a dedicated **Collection Runner** view with configurable **Run Order** (checkbox selection, count, reset) and **Mock** rules preview pane.
  - Supports **Functional** and **Performance** run types (percentiles, error rate, throughput), **JSON/CSV iteration data**, iterations, delay, cookie/variable persistence, stop-on-error, and abort controls.
  - Includes **Run method** tabs for **Local**, **Schedule**, **Postman CLI** command preview, and **CI/CD** YAML snippet generation.
- **Collection Operations & Context Menu Modals**:
  - Added collection actions and modals for **Use / Fork**, **Move**, **Rename**, **Mock Server**, **Create Monitor**, **Generate Tests**, and **Generate Specification**.
- **Multiple Themes (Dark, Light, Nord, Solarized)**:
  - Added a theme switcher UI with persistent selection and theme-variable support across the workbench and visual studio bundles.
- **Export Collection to Postman v2.1 JSON**:
  - Added full Postman v2.1 collection export preserving recursive folders, auth, variables, query params, bodies, and scripts.

## Previous Release (v1.1.0)

- **API Journey / Workflow Builder (Experimental — React Flow)**:
  - Added a new **Journey (`EXP`)** view in the left activity rail powered by **React Flow** (`@xyflow/react`) for visually designing end-to-end API flows.
  - **Drag-and-Drop Canvas**: Drag requests from your workspace collections (or blank HTTP steps) onto the canvas and connect them with animated data-flow edges.
  - **Visual Output Property Extraction & Random Array Picking**: Inspect live JSON responses from any step and bind exact fields (e.g. `token`, `user.id`) or **random / first / last / indexed array items** (e.g. `posts[random].id`) into reusable `{{variables}}` for downstream steps.
  - **Live Journey Runner**: Execute entire multi-step workflows directly on the canvas with real-time step status indicators, timing, assertions, and live extracted variable chips.
- **Postman Collection Test Script Generation & Cloud Storage**:
  - Automatically compiles visual journeys into ordered Postman collections with collection-level and per-step `pm.test(...)` assertions, data extraction scripts (including `Math.random()` array item selection), and `postman.setNextRequest(...)` chaining.
  - Supports **Save to Local Collection**, **Store in Postman Cloud** (with request `scripts` now preserved in LocalStore and Postman Cloud sync), and **Export Postman v2.1 JSON** (`.postman_collection.json`).
- **Built-In Social Feed Demo Journey & Bundled Single-Binary Demo Backend**:
  - Embedded the Social Feed demo server natively in the Rust/Tauri binary (`src-tauri/src/demo_server.rs`) with a one-click **Demo Backend: ON / OFF** toggle directly in the API Journey toolbar (no Node.js or external terminal needed when running the packaged app).
  - Organized the API Palette into a dedicated **Demo Backend APIs (`DEMO`)** group (with usage note) separate from **Workspace APIs** grouped by collection, alongside the standalone Node.js demo project in `examples/journey-demo-server/` (`npm run demo:server`).

## Highlights

- **Native Tauri v2 Desktop App**: Lightweight native WebView + Rust backend (`reqwest`) with a familiar Postman desktop layout (activity rail, collections explorer, request tabs, method/URL bar, split request/response workbench, and status bar).
- **One-Click Postman CLI Setup, Update & Account Switching**: Automated cross-platform Postman CLI installation (macOS, Linux, Windows), browser sign-in (`postman login`), CLI update button, and clean account sign-out while preserving offline local collections.
- **Fast Stale-While-Revalidate (SWR) Cloud Caching & Local Mode**: Persistent `localStorage` caching (`CloudCache`), singleflight request deduplication, hover-prefetching, offline **Local Workspace** mode, and **Sync Local → Cloud** migration.
- **Collection & Cloud Environment Variables**: Supports Postman Cloud environments, collection-level variables (`pm.collectionVariables`), inline `{{variable}}` highlighting/inspection, and autocomplete in the URL bar.
- **Full Request Body Editor**:
  - Choose between `none`, `form-data` (text & file fields), `x-www-form-urlencoded`, `raw` (`JSON`, `Text`, `JavaScript`, `HTML`, `XML`), `binary` file upload, and `GraphQL` (query + variables).
  - Live JSON syntax highlighting and one-click **Beautify** for JSON bodies and GraphQL variables.
- **Response Viewer & Cookies Inspector**:
  - Native Rust HTTP engine supporting `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` without CORS or Mixed Content restrictions.
  - Displays status badges, timing, size, pretty-printed JSON bodies, and response headers.
  - Dedicated **Cookies** tab that parses `Set-Cookie` headers into a structured table (Name, Value, Domain, Path, Expires, HttpOnly, Secure) with a live count badge.
- **Scripting Support**: Built-in pre-request and post-response script execution (`pm` API) for environment variables, dynamic payloads, and response tests.
- **Cross-Platform Builds & App Icons**: Automated CI/CD builds for macOS, Windows, and Linux on both `arm64` and `amd64`, bundled with platform-native icons (`.icns`, `.ico`, and multi-resolution PNGs).

## Supported Platforms & Downloads

| Platform | Architecture | Artifacts |
| --- | --- | --- |
| **macOS** | Apple Silicon (`arm64`) | `.dmg` |
| **macOS** | Intel (`amd64`) | `.dmg` |
| **Windows** | `amd64` (x64) | `.msi`, `.exe` (NSIS) |
| **Windows** | `arm64` | `.msi`, `.exe` (NSIS) |
| **Linux** | `amd64` (x86_64) | `.deb`, `.rpm`, `.AppImage` |
| **Linux** | `arm64` (aarch64) | `.deb`, `.rpm`, `.AppImage` |

## Prerequisites

**No manual setup required** — LiteClient can automatically install **Postman CLI** (a standalone binary; no Node.js required) and sign in via your browser on macOS, Windows, and Linux directly from the welcome screen, or you can use **Local Mode** without logging in.

If you prefer manual Terminal setup:

```bash
# macOS (Homebrew)
brew install --cask postman-cli

# Login to your Postman account
postman login
```

## Installation Notes

- **macOS**: Open the `.dmg` and drag **LiteClient** into Applications. Since this release is unsigned, if macOS blocks opening it, right-click the app → **Open**, or run:
  ```bash
  xattr -cr "/Applications/LiteClient.app"
  ```
- **Windows**: Run the `.msi` or `.exe` installer.
- **Linux**: Install the `.deb` / `.rpm` package, or make the `.AppImage` executable (`chmod +x *.AppImage`) and run it.
