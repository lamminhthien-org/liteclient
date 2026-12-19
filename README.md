# Postman Lightweight

Ứng dụng desktop nhẹ xây dựng bằng **Tauri v2 + Rust**, bọc trực tiếp **Postman Web (`https://web.postman.co`)** trong WebView native (không dùng Electron) và tự động inject một **JavaScript Bridge** để chuyển tiếp các request tới `localhost` / mạng nội bộ (hoặc mọi API ngoài Postman) qua **Rust HTTP Proxy Backend** — không cần cài thêm **Postman Desktop Agent**.

## Kiến trúc hoạt động

```text
┌────────────────────────────────────────────────────────────────────┐
│  Tauri v2 Native WebView (WKWebView / WebView2 / WebKitGTK)        │
│                                                                    │
│   Postman Web UI (https://web.postman.co)                          │
│         │                                                          │
│         ▼  (Browser Agent fires fetch / XMLHttpRequest)            │
│   Injected Bridge (bridge/postman-bridge.js)                       │
│     ├── Postman & OAuth domains ──▶ Native browser fetch / XHR     │
│     └── localhost / LAN / target ─▶ window.__TAURI_INTERNALS__     │
│                                            │  .invoke("proxy_request")
└────────────────────────────────────────────┼───────────────────────┘
                                             ▼  Tauri IPC (no CORS, no Mixed Content)
┌────────────────────────────────────────────────────────────────────┐
│  Rust Backend (src-tauri)                                          │
│   ├── commands.rs     (proxy_request, get/update_proxy_config, ...)│
│   ├── proxy/matcher.rs (localhost/RFC1918/IPv6/Postman domain rules)│
│   └── proxy/client.rs  (reqwest pooled clients, custom headers,    │
│                         binary base64, redirects, localhost TLS)   │
└────────────────────────────────────────────┬───────────────────────┘
                                             ▼  Native OS TCP/HTTP(S)
                                   http://localhost:3000 / LAN APIs
```

## Tính năng chính

- **Không dùng Electron**: Nhẹ, mở trực tiếp Postman Web chính chủ qua WebView của hệ điều hành.
- **Không cần Postman Desktop Agent**: Hook đồng thời `window.fetch` và `window.XMLHttpRequest` ở tất cả các frame (`initialization_script_for_all_frames`).
- **Vượt rào cản CORS & Mixed Content**: Request được chuyển qua Tauri IPC xuống Rust `reqwest`, hỗ trợ đầy đủ header trình duyệt thường chặn (`Cookie`, `User-Agent`, `Origin`, `Referer`, `Host`), duplicate headers (như nhiều `Set-Cookie`), body dạng text/JSON/FormData/URLSearchParams/Blob/ArrayBuffer và dữ liệu nhị phân (base64).
- **An toàn theo mặc định**:
  - Không bao giờ proxy các domain nội bộ của Postman (`*.postman.co`, `*.postman.com`, `*.getpostman.com`, ...) và trang đăng nhập OAuth (`accounts.google.com`, `github.com`, `login.microsoftonline.com`).
  - Cho phép self-signed TLS **chỉ riêng** cho `localhost`/mạng nội bộ (`allowInsecureLocalhostTls`), luôn verify TLS chặt cho domain public.
- **Floating HUD tối giản**: Nút trạng thái nhỏ góc dưới bên trái (phím tắt `Alt+Shift+P`) cho phép đổi nhanh chế độ:
  - `Localhost & LAN` (mặc định): chỉ proxy `localhost`, `127.0.0.0/8`, `[::1]`, `*.local`, `10.x`, `172.16-31.x`, `192.168.x`.
  - `All Non-Postman`: proxy mọi API ngoài Postman để bypass CORS toàn bộ.
  - `Disabled`: tắt bridge hoàn toàn.

## Cấu trúc thư mục

```text
postman-lightweight/
├── bridge/
│   ├── postman-bridge.js        # JS hook (fetch + XHR + HUD), inject vào WebView
│   └── postman-bridge.test.mjs  # 34 unit tests cho JS bridge (node --test)
├── dist/
│   └── index.html               # Fallback frontendDist cho Tauri v2
├── src-tauri/
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json          # Cấu hình Tauri v2
│   ├── capabilities/
│   │   └── default.json         # Whitelist remote URLs (*.postman.co, ...) cho IPC
│   ├── icons/
│   │   └── icon.png
│   └── src/
│       ├── main.rs              # Entry point
│       ├── lib.rs               # Khởi tạo Tauri window + inject bridge
│       ├── bridge.rs            # Nạp và seed initial config vào bridge script
│       ├── commands.rs          # Tauri IPC commands + unit tests
│       └── proxy/
│           ├── mod.rs
│           ├── types.rs         # IPC structs & ProxyError + unit tests
│           ├── matcher.rs       # URL/host routing rules + unit tests
│           └── client.rs        # reqwest ProxyEngine + local TCP integration tests
└── package.json
```

## Cách chạy & sử dụng

### Yêu cầu
- Rust toolchain (`rustc`, `cargo`)
- Node.js >= 20 (để chạy JS unit tests)

### Chạy ứng dụng (Dev)
```bash
npm run dev
# hoặc trực tiếp:
cargo run --manifest-path src-tauri/Cargo.toml
```

> **Lưu ý quan trọng khi dùng trên Postman Web:**
> Ở góc dưới bên phải của giao diện Postman Web, hãy chọn **Browser Agent** (thay vì *Cloud Agent*).
> Khi chọn *Browser Agent*, Postman Web sẽ bắn request qua `fetch`/`XMLHttpRequest`, và bridge của ứng dụng sẽ tự động bắt request đó rồi chuyển qua Rust proxy backend.

### Chạy toàn bộ Unit Tests (JS + Rust)
```bash
npm test
```

Hoặc chạy riêng từng phần:
```bash
# 34 JS bridge unit tests
npm run test:js

# 23 Rust proxy + commands + bridge unit/integration tests
npm run test:rust
```

### Tuỳ chỉnh URL mở mặc định (tuỳ chọn)
```bash
POSTMAN_WEB_URL="https://go.postman.co" npm run dev
```
