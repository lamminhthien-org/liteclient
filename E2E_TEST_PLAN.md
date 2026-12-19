# End-to-End Test Plan — Postman Lightweight

## 1. Scope & Architecture Under Test
`postman-lightweight` is a Tauri v2 + Rust desktop wrapper for Postman Web (`https://web.postman.co`) that injects `bridge/postman-bridge.js` into all WebView frames and proxies targeted `fetch` / `XMLHttpRequest` calls over Tauri IPC (`proxy_request`) to a native Rust `reqwest` backend (`src-tauri/src/proxy/`).

## 2. Test Strategy & Parallel Agent Breakdown
To keep context focused and avoid single-window context overflow, E2E testing is split across parallel subagents after the initial build and unit test gate:

| Agent / Phase | Area Covered | Key Artifacts |
| :--- | :--- | :--- |
| **Phase 1 (Main)** | Project build (`cargo build --release`) + automated unit tests (`npm test`: JS + Rust) | Build logs, test counts |
| **Agent 1 (Desktop & WebView)** | Launch compiled Tauri app against `https://web.postman.co`, verify WKWebView render, Floating HUD presence, process stability, and macOS window screenshot | Desktop app screenshot, stdout/stderr log |
| **Agent 2 (Bridge & Proxy E2E)** | Spin up local mock target API + E2E test harness page, exercise `fetch` & `XMLHttpRequest` via injected bridge + Rust proxy (JSON, custom headers, duplicate `Set-Cookie`, binary/base64, HTTP 4xx/5xx, redirects) | Harness screenshot, request/response & error logs |
| **Agent 3 (Modes, Config & Security)** | Verify proxy mode switching (`Localhost & LAN`, `All Non-Postman`, `Disabled`), HUD interactions, `get_proxy_config`/`update_proxy_config`, and security exclusions (Postman & OAuth domains never proxied) | HUD/config screenshot, security check log |

## 3. Detailed Test Cases

### 3.1 Build & Unit Test Gate
- [ ] `npm run test:js` — all JS bridge unit tests pass (`bridge/postman-bridge.test.mjs`).
- [ ] `npm run test:rust` — all Rust unit & local TCP integration tests pass (`src-tauri`).
- [ ] `npm run build:rust` — release binary builds cleanly at `src-tauri/target/release/postman-lightweight` with no errors.

### 3.2 Desktop App Launch & Postman Web Integration (Agent 1)
- [ ] Launch `src-tauri/target/release/postman-lightweight` with default `https://web.postman.co`.
- [ ] Verify process stays alive without panics or fatal WebView errors.
- [ ] Capture screenshot of the running application window.
- [ ] Collect and inspect stdout/stderr logs for any Rust panics, Tauri IPC errors, or capability denials.

### 3.3 Bridge & Proxy End-to-End Flows (Agent 2)
- [ ] Start local mock API server on `127.0.0.1` exposing:
  - `GET /json` (JSON response + custom headers)
  - `POST /echo` (echoes JSON body & request headers including `Cookie`, `User-Agent`, `X-Test`)
  - `GET /cookies` (multiple `Set-Cookie` headers)
  - `GET /binary` (binary bytes verified via `ArrayBuffer`/`Blob`)
  - `GET /status/418` and `GET /status/500` (error status propagation)
  - `GET /redirect` (302 redirect handling)
- [ ] Verify both `fetch()` and `XMLHttpRequest` requests route through `postman-bridge.js` -> `proxy_request` and return expected status, headers, and body.
- [ ] Capture screenshot of the E2E test harness results in browser/WebView.
- [ ] Check console & server logs for any uncaught exceptions or proxy errors.

### 3.4 Modes, HUD & Security Rules (Agent 3)
- [ ] Verify default mode is `Localhost & LAN` (`local_only`).
- [ ] Verify `All Non-Postman` (`all_non_postman`) and `Disabled` (`disabled`) modes work as expected.
- [ ] Verify Postman internal domains (`*.postman.co`, `*.postman.com`, `*.getpostman.com`) and OAuth domains (`accounts.google.com`, `github.com`, `login.microsoftonline.com`) are never proxied regardless of mode.
- [ ] Verify Floating HUD renders and responds to mode toggle / `Alt+Shift+P`.
- [ ] Capture screenshot of HUD / mode verification UI and inspect logs for errors.

## 4. Pass Criteria & Error Log Checks
- Zero build errors and 100% passing unit tests.
- All E2E scenarios pass with expected responses.
- Screenshots captured and visually verified for each test area.
- All stdout, stderr, and browser console logs reviewed; any warnings or errors documented in the final report.
