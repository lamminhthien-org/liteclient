# Postman Lightweight v0.1.0 Release Notes

Initial release of **Postman Lightweight** — a fast, native desktop API client built with **Tauri v2 + Rust** and powered directly by **Postman CLI** (`postman`).

## Highlights

- **Native Tauri v2 Desktop App**: Lightweight native WebView + Rust backend (`reqwest`) with a familiar Postman desktop layout (activity rail, collections explorer, request tabs, method/URL bar, split request/response workbench, and status bar).
- **Welcome & Postman CLI Pre-check**: Verifies `postman` CLI installation and authentication (`postman --version` & `postman whoami --json`) on startup, with copyable setup commands if anything is missing.
- **Postman Cloud Sync via Postman CLI**:
  - Browse Postman workspaces, collections, nested folders, and V3 HTTP requests.
  - Changes stay synced with your authenticated Postman account.
- **Native Rust HTTP Engine**: Send `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` requests directly from Rust without CORS or Mixed Content restrictions, with status badges, timing, size, pretty-printed JSON bodies, and response headers.
- **Cross-Platform Builds**: Automated CI/CD builds for macOS, Windows, and Linux on both `arm64` and `amd64`.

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

Make sure **Postman CLI** is installed and logged in before launching:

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
