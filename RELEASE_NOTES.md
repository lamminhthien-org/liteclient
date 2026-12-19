# Postman Lightweight v1.0.4 Release Notes

Release **v1.0.4** of **Postman Lightweight** — a fast, native desktop API client built with **Tauri v2 + Rust** and powered directly by **Postman CLI** (`postman`).

## What's New in v1.0.4

- **One-Click Postman CLI Setup, Update & Account Switching**:
  - Added automated cross-platform Postman CLI installation (macOS, Linux, and Windows) and one-click browser sign-in (`postman login`) — no Terminal required.
  - Added an **Update CLI** button (`postman update` with official installer fallback) and full Windows `postman.exe` binary path detection.
  - Added **Sign Out** in the top bar and Setup Pre-check screen to switch Postman accounts cleanly while clearing previous account cloud cache and preserving offline local collections.
- **Fast Stale-While-Revalidate (SWR) Cloud Caching**:
  - Added persistent `localStorage` caching (`CloudCache`) for workspaces, collection lists, collection requests, and cloud environments so reopening or switching workspaces renders immediately.
  - Added singleflight in-flight request deduplication, bounded background prefetching, hover-prefetch on collections, and a 45s CLI execution timeout.
- **Local Mode & Cloud Sync Migration**:
  - Added **Use without Login** (Local Workspace) to create local collections and save requests offline.
  - Added **Sync Local → Cloud** modal to selectively push local collections and environments to a new Postman Cloud workspace once signed in.
- **Collection & Cloud Environment Variables**:
  - Added Postman Cloud environments support, collection-level variables (`pm.collectionVariables`), inline `{{variable}}` highlighting/inspection, and autocomplete in the URL bar.

## Highlights

- **Native Tauri v2 Desktop App**: Lightweight native WebView + Rust backend (`reqwest`) with a familiar Postman desktop layout (activity rail, collections explorer, request tabs, method/URL bar, split request/response workbench, and status bar).
- **Welcome & Postman CLI Pre-check**: Verifies `postman` CLI installation and authentication (`postman --version` & `postman whoami --json`) on startup, with copyable setup commands if anything is missing.
- **Postman Cloud Sync with Lazy Loading & Caching**:
  - Browse Postman workspaces, collections, nested folders, and V3 HTTP requests.
  - Lazy-loads collection trees on demand and caches them in memory for faster workspace startup and switching.
  - Changes stay synced with your authenticated Postman account.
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

**No manual setup required** — Postman Lightweight can automatically install **Postman CLI** (a standalone binary; no Node.js required) and sign in via your browser on macOS, Windows, and Linux directly from the welcome screen, or you can use **Local Mode** without logging in.

If you prefer manual Terminal setup:

```bash
# macOS (Homebrew)
brew install --cask postman-cli

# Login to your Postman account
postman login
```

## Installation Notes

- **macOS**: Open the `.dmg` and drag **Postman Lightweight** into Applications. Since this release is unsigned, if macOS blocks opening it, right-click the app → **Open**, or run:
  ```bash
  xattr -cr "/Applications/Postman Lightweight.app"
  ```
- **Windows**: Run the `.msi` or `.exe` installer.
- **Linux**: Install the `.deb` / `.rpm` package, or make the `.AppImage` executable (`chmod +x *.AppImage`) and run it.
