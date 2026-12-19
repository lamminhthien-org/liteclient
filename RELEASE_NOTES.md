# Postman Lightweight v1.0.5 Release Notes

Release **v1.0.5** of **Postman Lightweight** — a fast, native desktop API client built with **Tauri v2 + Rust** and powered directly by **Postman CLI** (`postman`).

## What's New in v1.0.5

- **Multiple Authorization Types & Collection Auth Inheritance**:
  - Added full **Authorization** tab support for requests and collections, including **Inherit auth from parent**, **No Auth**, **API Key**, **Basic Auth**, **Bearer Token**, **Digest Auth**, **Hawk Authentication**, **JWT Bearer**, **OAuth 1.0**, **OAuth 2.0**, **Akamai EdgeGrid**, **ASAP (Atlassian)**, **AWS Signature**, and **NTLM Authentication**.
  - Supports variable interpolation (`{{variable}}`), automatic authorization header/query parameter generation on send, and per-request auth overrides with one-click reset to parent inheritance.
- **API Documentation Tab (Markdown Viewer & Editor)**:
  - Added a **Docs** tab for both requests and collections with **Preview**, **Edit**, and **Split** modes plus one-click **Copy Markdown**.
  - Parses Postman V2.1/V3 descriptions and renders Markdown safely with headings, code blocks, tables, lists, links, and inline formatting.
- **Inline `{{variable}}` Highlighting & Hover Inspect Popover (Body, Params & URL)**:
  - Extended resolved/unresolved `{{variable}}` highlighting to raw request bodies (JSON, Text, JavaScript, HTML, XML), GraphQL variables, `form-data`, `x-www-form-urlencoded`, and Query Params.
  - Hovering or clicking any `{{variable}}` token in the URL bar, Body, or Params now opens an anchored popover to inspect or edit its value in place with live highlight updates.
- **Editable Query Params with Two-Way URL Sync**:
  - Upgraded the **Params** tab with enable/disable checkboxes, **+ Add param** and remove (`×`) buttons, and live two-way synchronization with the request URL while preserving `{{variable}}` placeholders and disabled parameters.
- **Reliable Sign Out Without Interactive CLI Prompt**:
  - Fixed sign out to clear `~/.postman/postmanrc` login credentials directly instead of hanging on an interactive `postman logout` CLI prompt.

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
