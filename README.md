# Postman Lightweight

A fast, native desktop API client built with **Tauri v2 + Rust**, powered directly by **Postman CLI** (`postman`) — no Electron, no heavy browser overhead.

![Postman Lightweight Screenshot](docs/screenshots/app-demo.png)

## Features

- **Native Tauri v2 Desktop App**: Ultra-lightweight native WebView + Rust backend (`reqwest`) with a familiar Postman desktop layout (activity rail, collections explorer, open request tabs, joined method/URL bar, split request/response workbench, and status bar).
- **Welcome & CLI Pre-check**: Automatically verifies that `postman` CLI is installed and authenticated (`postman --version` & `postman whoami --json`) on startup, with copyable setup commands (`brew install --cask postman-cli`, `postman login`) if anything is missing.
- **Postman Cloud Sync via Postman CLI**:
  - Browse your Postman workspaces (`postman workspace list --json`), collections (`postman collection list --workspace <id> --json`), nested folders, and V3 HTTP requests (`postman collection get <id> --json`).
  - Changes made through Postman CLI (`postman collection ...`, `postman environment ...`) are stored directly in your authenticated Postman account.
- **Native Rust HTTP Engine**: Send `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` requests directly from Rust without CORS or Mixed Content restrictions, with status badges, timing, size, pretty-printed JSON bodies, and response headers.
- **API Journey / Workflow Builder (Experimental — React Flow)**: Visually drag-and-drop API requests onto a React Flow canvas, extract exact fields or random array element IDs (`posts[*].id`) to reuse across downstream requests, execute the entire journey live, and auto-generate Postman collection test scripts (`pm.test`) to save locally, sync to Postman Cloud, or export as Postman v2.1 JSON.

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
brew install --cask postman-lightweight
```

### Linux

```bash
brew tap lamminhthien-org/tap
brew install postman-lightweight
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

# Build optimized release binary only (src-tauri/target/release/postman-lightweight)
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
postman-lightweight/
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
