# LiteClient

**An unofficial, lightweight desktop GUI wrapper for Postman CLI (`postman`)** built with **Tauri v2 + Rust** — designed to help you interact with Postman collections, environments, and workspaces, run requests, and sync seamlessly with Postman Cloud (or Git/local storage) with no Electron and no heavy browser overhead.

> **Disclaimer:** LiteClient is an independent, unofficial open-source project and is **not affiliated with, endorsed by, or sponsored by Postman, Inc.** `Postman` and `Postman CLI` are trademarks or registered trademarks of Postman, Inc. LiteClient does not bundle or redistribute Postman software; it acts solely as a desktop GUI wrapper around the official `postman` CLI installed by the user.

![LiteClient Screenshot](docs/screenshots/app-demo.png)

## Features

- **Wrapper UI for Postman CLI**: A native Tauri v2 desktop interface around `postman` CLI — automatically verifies installation and authentication (`postman --version` & `postman whoami --json`), supports one-click CLI install/update and browser login, and lets you browse, edit, and sync your Postman Cloud workspaces, collections, folders, requests, and environments.
- **Postman Cloud Sync & Local Mode**:
  - Browse your Postman workspaces (`postman workspace list --json`), collections (`postman collection list --workspace <id> --json`), nested folders, and V3 HTTP requests (`postman collection get <id> --json`).
  - Changes made through Postman CLI (`postman collection ...`, `postman environment ...`) are synced directly with your authenticated Postman account, with fast stale-while-revalidate caching and offline **Local Workspace** support.
- **Native Rust HTTP Engine**: Send `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` requests directly from Rust (`reqwest`) without CORS or Mixed Content restrictions, with status badges, timing, size, pretty-printed JSON bodies, response headers, and a structured **Cookies** inspector.
- **Multi-Format Import & Export**:
  - **Import** Postman v2.1 / v2.0 JSON, **OpenAPI 3.x (YAML/JSON)**, **Swagger 2.0 (YAML/JSON)**, and **HAR (`.har`)** files or pasted content into your workspace.
  - **Export** any collection to Postman v2.1 JSON preserving recursive folders, auth, variables, query params, bodies, and scripts.
- **Private & Public Resources + Git Sync**:
  - **Private Resources**: Import collections, fork existing collections, and version-control collections as Postman v2.1 JSON files in any Git repository (`init/clone`, `status`, `save to repo`, `load from repo`, `pull`, `commit & push`).
  - **Public Resources**: Browse & search a curated catalog of public API collections or fetch and import directly from any public OpenAPI, Swagger, or Postman spec URL.
- **Collection Runner**: Run collections in configurable order with Functional & Performance modes, JSON/CSV iteration data, delays, variable/cookie persistence, and generated Postman CLI / CI-CD snippets.
- **Code Snippet Generator**: Generate ready-to-run request snippets in multiple languages and HTTP clients directly from the active request.
- **Multiple Themes & Full Workbench**: Switch between **Dark**, **Light**, **Nord**, and **Solarized** themes; edit Params, Auth (Bearer, Basic, API Key, OAuth 2.0, JWT), Headers, Body (`none`, `form-data`, `x-www-form-urlencoded`, `raw`, `binary`, `GraphQL`), and Pre-request / Post-response `pm` scripts with inline `{{variable}}` inspection.
- **Script Templates & No-Code Visual Script Builder**: Write `Before request` and `After response` `pm` scripts using one-click copy/insert templates, an interactive example bar, or a low-code/no-code **Visual Builder** (assertions, JSON/header extraction to variables, headers, and console logs) — stored and synced along with requests to Postman Cloud via Postman CLI.
- **Response History & API Contracts (Postman Cloud Sync + Script Snippets)**: Automatically persist executed request/response history (status, timing, headers, query params, payload, and body) across restarts; save any response, query params, or payload as an **API Contract** (synced to **Postman Cloud** as request examples) and reuse it directly as **Script Templates** or **Visual Script Builder** steps.
- **Bundled Demo Backend**: Includes an embedded Social Feed / JSON demo server inside the single Tauri binary (plus standalone `npm run demo:server`) so you can test requests and workflows locally with zero setup.

## API Journey Demo (Experimental)

End-to-end visual workflow (`Login → List Posts → Pick Random Post ID → Post Detail → Like → Comment → Share → Logout`) tested against the bundled example backend in [`examples/journey-demo-server/`](examples/journey-demo-server/):

![API Journey Walkthrough Demo](docs/screenshots/api-journey-demo.gif)

### 1. Live Execution & Extracted Variables on React Flow Canvas
![API Journey Live Run](docs/screenshots/api-journey-run-passed.png)

### 2. Interactive Output Property & Random Array Element Picker
![API Journey Response Property Picker](docs/screenshots/api-journey-response-picker.png)

### 3. Auto-Generated Postman Test Scripts & Save to Postman
![API Journey Generate Scripts and Save to Postman](docs/screenshots/api-journey-generate-scripts.png)

> Try it right inside the desktop app with **zero terminal setup**: open **Journey (`EXP`)**, toggle **Demo Backend: ON** in the toolbar (embedded directly in the single Tauri/Rust binary), and click **▶ Run Journey**!
>
> Or run the standalone Node.js demo server in [`examples/journey-demo-server/`](examples/journey-demo-server/):
> ```bash
> npm run demo:server   # Starts Social Feed demo API on http://127.0.0.1:4010
> npm run dev           # Launch app → open Journey (EXP) → click ▶ Run Journey
> ```

## Screenshots

### Response History, API Contracts (Postman Cloud) & Contract Script Snippets (E2E with JSONPlaceholder)
End-to-end walkthrough tested against live **JSONPlaceholder** (`https://jsonplaceholder.typicode.com/posts?userId=1`):

1. **Send Request & Inspect Live Response**
![Step 1: GET JSONPlaceholder Posts](docs/screenshots/e2e-1-jsonplaceholder-get.png)

2. **Persisted Response History (Click to Restore Request & Response)**
![Step 2: Saved Response History](docs/screenshots/e2e-2-response-history.png)

3. **Save API Contract (Query Params, Payload, Response) & Sync to Postman Cloud**
![Step 3: Save API Contract Modal](docs/screenshots/e2e-3-save-contract-modal.png)

4. **Manage Saved Contracts (Load Request / Use in Script Builder)**
![Step 4: Contracts Tab](docs/screenshots/e2e-4-contracts-tab.png)

5. **Generate Visual Script Builder Steps from Saved Contract**
![Step 5: Script Builder Generated from Contract](docs/screenshots/e2e-5-script-builder-from-contract.png)

6. **Re-run Request & Verify Contract Assertions Pass**
![Step 6: Contract Assertions Passed](docs/screenshots/e2e-6-contract-tests-passed.png)

### Script Templates & No-Code Visual Builder (Before Request & After Response)
Build `pm` scripts with one-click templates or the no-code Visual Builder, run live assertions, inspect console logs, and automatically populate environment variables (synced with Postman Cloud via Postman CLI):

![Before Request Script Templates](docs/screenshots/scripts-templates.png)
![Before Request Visual Builder (No-Code)](docs/screenshots/scripts-builder-before.png)
![After Response Visual Builder (No-Code)](docs/screenshots/scripts-builder-after.png)
![Test Results Passing](docs/screenshots/scripts-test-results.png)
![Console Output (Before & After Logs)](docs/screenshots/scripts-console-output.png)
![Environment Variables Updated by Scripts](docs/screenshots/scripts-env-variables.png)

### Private & Public Resources (Import, Fork, Git Sync & Public Catalog)
![Private and Public Resources Panel](docs/screenshots/resources-public-private.png)

### Multi-Format Import (Postman v2.1, OpenAPI 3.x YAML/JSON, Swagger 2.0, HAR)
![Import OpenAPI 3.x YAML Modal](docs/screenshots/import-openapi-modal.png)

### Live Request & Code Snippet Generator
![Live Request Response and Code Snippets](docs/screenshots/code-snippets.png)

### Collection Runner
![Collection Runner Results](docs/screenshots/collection-runner.png)

### Multiple Themes (Dark, Light, Nord, Solarized)
![Theme Switcher Nord Theme](docs/screenshots/theme-switcher.png)

### Cloud Sync & Syncing Status
Shows synced collections/APIs (green cloud-check icon) and active syncing state (blue loading spinner):

![Cloud Sync and Syncing Status](docs/screenshots/cloud-sync-status.png)

### GET Request (Params Tab)
![GET Request with Params Tab](docs/screenshots/api-get-params.png)

### POST Request (Body Tab)
![POST Request with Body Tab](docs/screenshots/api-post-body.png)

### PUT Request (Body Tab)
![PUT Request with Body Tab](docs/screenshots/api-put-body.png)

### DELETE Request
![DELETE Request](docs/screenshots/api-delete.png)

## Architecture

> **Full Architecture & API Documentation:** See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) or browse the interactive **[GitHub Pages Docs Portal](https://lamminhthien-org.github.io/liteclient/)**.

```text
┌────────────────────────────────────────────────────────────────────┐
│  Tauri v2 Native Desktop UI (frontend/index.html, styles.css, app.js) │
│   ├── Welcome / Pre-check (CLI installed + logged-in check)        │
│   ├── Postman Desktop Layout (Activity Rail, Collections, Tabs)    │
│   └── Request Editor & Response Viewer                             │
└───────────────────────────────┬────────────────────────────────────┘
                                ▼  Tauri IPC
┌────────────────────────────────────────────────────────────────────┐
│  Rust Backend (src-tauri/src/)                                     │
│   ├── cli.rs      (postman CLI runner: whoami, workspaces,         │
│   │                collections, V3 collection tree)                │
│   ├── commands.rs (Tauri IPC commands)                             │
│   └── proxy/      (reqwest pooled HTTP engine)                     │
└───────────────────────────────┬────────────────────────────────────┘
                                ▼
              Postman Cloud (via Postman CLI) & Local/Remote APIs
```

## Installation (Homebrew)

### macOS

```bash
brew tap lamminhthien-org/tap
brew install --cask liteclient
```

### Linux

```bash
brew tap lamminhthien-org/tap
brew install liteclient
```

## Prerequisites

- **Rust toolchain** (`rustc`, `cargo`)
- **Node.js >= 20** (for JS unit tests)
- **Postman CLI** installed and logged in:
  ```bash
  brew install --cask postman-cli
  postman login
  ```

## Quick Start

```bash
# Run in development mode
npm run dev

# Build installer/bundle for current platform
npm run build

# Auto-detect OS and build native installer/app bundle
# (macOS: .app/.dmg, Windows: .exe/.msi, Linux: .AppImage/.deb/.rpm)
npm run build:bundle

# Build optimized release binary only (src-tauri/target/release/liteclient)
npm run build:rust
```

## Platform Build Commands

```bash
# macOS
npm run build:macos:arm64      # Apple Silicon (aarch64-apple-darwin)
npm run build:macos:amd64      # Intel (x86_64-apple-darwin)
npm run build:macos:universal  # Universal binary

# Windows
npm run build:windows:amd64    # x64 (x86_64-pc-windows-msvc)
npm run build:windows:arm64    # ARM64 (aarch64-pc-windows-msvc)

# Linux
npm run build:linux:amd64      # x86_64 (x86_64-unknown-linux-gnu)
npm run build:linux:arm64      # ARM64 (aarch64-unknown-linux-gnu)
```

## Releases (GitHub Actions & GitHub CLI)

Push a version tag to build all 6 platform/architecture targets (`macos`, `windows`, `linux` × `arm64`, `amd64`) and publish a GitHub Release using `RELEASE_NOTES.md`:

```bash
git tag v0.1.0
git push origin v0.1.0
```

Or trigger the workflow manually via GitHub CLI (`gh`):

```bash
gh workflow run release.yml -f tag=v0.1.0 -f draft=true
```

## Testing

```bash
# Run all JS + Rust unit tests
npm test

# Run live Postman CLI integration test (requires logged-in Postman CLI)
cargo test --manifest-path src-tauri/Cargo.toml live_demo_workspace_roundtrip -- --ignored
```

## Project Structure

```text
liteclient/
├── frontend/
│   ├── index.html               # Native desktop UI + Welcome pre-check screen
│   ├── styles.css               # Postman-inspired dark desktop theme
│   └── app.js                   # Workspace/collection tree, tabs, history, HTTP runner
├── docs/
│   └── screenshots/
│       ├── app-demo.png         # Desktop app screenshot
│       ├── cloud-sync-status.png # Synced & syncing status icons
│       ├── api-get-params.png   # GET request with Params tab
│       ├── api-post-body.png    # POST request with Body tab
│       ├── api-put-body.png     # PUT request with Body tab
│       └── api-delete.png       # DELETE request response
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/
│       ├── main.rs              # Entry point
│       ├── lib.rs               # Tauri window setup & IPC registration
│       ├── cli.rs               # Postman CLI integration & JSON parsers
│       ├── commands.rs          # Tauri IPC commands
│       └── proxy/               # Native reqwest HTTP engine
└── package.json
```


## License

MIT — see [LICENSE](LICENSE) for details.

## Trademark Disclaimer

LiteClient is an independent, unofficial open-source desktop GUI wrapper for Postman CLI and is not affiliated with, endorsed by, or sponsored by Postman, Inc. `Postman` and `Postman CLI` are trademarks or registered trademarks of Postman, Inc.
