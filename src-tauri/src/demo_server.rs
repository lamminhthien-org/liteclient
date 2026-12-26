//! Embedded local HTTP mock server for offline API testing and Journey Studio demos.
//!
//! Spawns a lightweight `tokio::net::TcpListener` on `127.0.0.1` (default port
//! [`DEFAULT_DEMO_PORT`] = `4010`) serving an in-memory Social Feed REST API
//! with authentication (`/api/auth/login`, `/api/auth/logout`), posts CRUD,
//! likes, shares, comments, and health check endpoints.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

/// Default localhost port used when [`DemoServerManager::start`] is called with `None`.
pub const DEFAULT_DEMO_PORT: u16 = 4010;

/// Serializable status snapshot returned by [`DemoServerManager`] and Tauri commands.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DemoServerStatus {
    /// `true` while the embedded TCP listener task is active.
    pub running: bool,
    /// Base URL (e.g. `http://127.0.0.1:4010`) when running, or `None` when stopped.
    pub url: Option<String>,
    /// Bound TCP port when running, or `None` when stopped.
    pub port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DemoComment {
    id: String,
    post_id: String,
    author: String,
    text: String,
    created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DemoPost {
    id: String,
    title: String,
    author: String,
    excerpt: String,
    content: String,
    likes: u64,
    shares: u64,
    comments: Vec<DemoComment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DemoUser {
    id: String,
    email: String,
    name: String,
}

struct DemoData {
    sessions: HashMap<String, DemoUser>,
    posts: Vec<DemoPost>,
}

impl DemoData {
    fn new() -> Self {
        Self {
            sessions: HashMap::new(),
            posts: initial_posts(),
        }
    }
}

fn initial_posts() -> Vec<DemoPost> {
    vec![
        DemoPost {
            id: "post-101".into(),
            title: "Building Visual API Workflows with React Flow".into(),
            author: "Alice Chen".into(),
            excerpt: "How visual graphs make chaining auth tokens and dynamic IDs effortless.".into(),
            content: "Chaining API requests manually is error-prone. Visual workflows let you wire response fields directly into downstream requests.".into(),
            likes: 12,
            shares: 3,
            comments: vec![DemoComment {
                id: "cmt-1".into(),
                post_id: "post-101".into(),
                author: "Bob".into(),
                text: "Super helpful breakdown!".into(),
                created_at: "2026-12-18T10:00:00.000Z".into(),
            }],
        },
        DemoPost {
            id: "post-102".into(),
            title: "Zero-Overhead Local API Testing in Tauri".into(),
            author: "David Park".into(),
            excerpt: "Why native Rust HTTP proxies eliminate CORS headaches on localhost.".into(),
            content: "Routing localhost traffic through a native Rust reqwest engine avoids browser preflight blocks while staying lightweight.".into(),
            likes: 27,
            shares: 8,
            comments: vec![],
        },
        DemoPost {
            id: "post-103".into(),
            title: "Designing Resilient Postman Test Scripts".into(),
            author: "Maya Lin".into(),
            excerpt: "Automating assertions, random data selection, and collection variables.".into(),
            content: "Generating deterministic pm.test blocks from a visual journey keeps your QA collections in sync with real user flows.".into(),
            likes: 19,
            shares: 5,
            comments: vec![DemoComment {
                id: "cmt-2".into(),
                post_id: "post-103".into(),
                author: "Sam".into(),
                text: "Love the random ID trick!".into(),
                created_at: "2026-12-19T08:30:00.000Z".into(),
            }],
        },
        DemoPost {
            id: "post-104".into(),
            title: "Token Lifecycle & Session Security Checklist".into(),
            author: "Liam Nguyen".into(),
            excerpt: "Always verify that logout properly revokes bearer tokens.".into(),
            content: "End-to-end journeys should validate not only login and authenticated actions, but also token revocation on logout.".into(),
            likes: 34,
            shares: 11,
            comments: vec![],
        },
        DemoPost {
            id: "post-105".into(),
            title: "From Exploratory Requests to Automated Regression Suites".into(),
            author: "Sofia Patel".into(),
            excerpt: "Turn everyday API exploration into repeatable Postman collections.".into(),
            content: "Once your journey passes visually, exporting it directly into a Postman collection makes CI execution a one-liner.".into(),
            likes: 15,
            shares: 4,
            comments: vec![],
        },
    ]
}

static COUNTER: AtomicU64 = AtomicU64::new(1);

fn next_id(prefix: &str) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{:x}{:04x}", nanos & 0xffff_ffff, seq & 0xffff)
}

struct RunningHandle {
    port: u16,
    shutdown_tx: oneshot::Sender<()>,
}

/// Lifecycle manager for the embedded in-memory Social Feed demo HTTP server.
///
/// Only one server instance runs at a time; calling [`DemoServerManager::start`]
/// while already running returns the existing [`DemoServerStatus`].
pub struct DemoServerManager {
    running: Mutex<Option<RunningHandle>>,
}

impl Default for DemoServerManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DemoServerManager {
    /// Creates a new [`DemoServerManager`] in the stopped state.
    pub fn new() -> Self {
        Self {
            running: Mutex::new(None),
        }
    }

    /// Returns the current [`DemoServerStatus`] without altering server state.
    pub async fn status(&self) -> DemoServerStatus {
        let guard = self.running.lock().await;
        match &*guard {
            Some(handle) => DemoServerStatus {
                running: true,
                url: Some(format!("http://127.0.0.1:{}", handle.port)),
                port: Some(handle.port),
            },
            None => DemoServerStatus {
                running: false,
                url: None,
                port: None,
            },
        }
    }

    /// Starts the embedded demo server on `requested_port` (or [`DEFAULT_DEMO_PORT`] if `None`).
    ///
    /// Passing `Some(0)` lets the OS assign an ephemeral free port. If the server is
    /// already running, returns its active status immediately.
    pub async fn start(&self, requested_port: Option<u16>) -> Result<DemoServerStatus, String> {
        let mut guard = self.running.lock().await;
        if let Some(handle) = &*guard {
            return Ok(DemoServerStatus {
                running: true,
                url: Some(format!("http://127.0.0.1:{}", handle.port)),
                port: Some(handle.port),
            });
        }

        let port = requested_port.unwrap_or(DEFAULT_DEMO_PORT);
        let listener = TcpListener::bind(("127.0.0.1", port))
            .await
            .map_err(|e| format!("Failed to start embedded Demo Backend on 127.0.0.1:{port}: {e}"))?;
        let actual_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect demo server address: {e}"))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let data = Arc::new(Mutex::new(DemoData::new()));

        tokio::spawn(async move {
            tracing::info!(port = actual_port, "Embedded Social Feed Demo Backend started");
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        tracing::info!(port = actual_port, "Embedded Social Feed Demo Backend stopped");
                        break;
                    }
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _)) => {
                                let shared = Arc::clone(&data);
                                tokio::spawn(async move {
                                    let _ = handle_connection(stream, shared, actual_port).await;
                                });
                            }
                            Err(err) => {
                                tracing::warn!(error = %err, "Demo server accept error");
                            }
                        }
                    }
                }
            }
        });

        *guard = Some(RunningHandle {
            port: actual_port,
            shutdown_tx,
        });

        Ok(DemoServerStatus {
            running: true,
            url: Some(format!("http://127.0.0.1:{actual_port}")),
            port: Some(actual_port),
        })
    }

    /// Signals the running demo server task to shut down and returns a stopped status.
    pub async fn stop(&self) -> DemoServerStatus {
        let mut guard = self.running.lock().await;
        if let Some(handle) = guard.take() {
            let _ = handle.shutdown_tx.send(());
        }
        DemoServerStatus {
            running: false,
            url: None,
            port: None,
        }
    }
}

async fn handle_connection(
    mut stream: TcpStream,
    data: Arc<Mutex<DemoData>>,
    port: u16,
) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 2048];

    // Read until headers complete
    let header_end = loop {
        let n = stream.read(&mut temp).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = find_header_end(&buf) {
            break pos;
        }
        if buf.len() > 65_536 {
            return Ok(());
        }
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = header_text.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_ascii_uppercase();
    let raw_target = parts.next().unwrap_or("/");
    let pathname = raw_target
        .split('?')
        .next()
        .unwrap_or("/")
        .trim_end_matches('/');
    let pathname = if pathname.is_empty() { "/" } else { pathname };

    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);

    let body_start = header_end + 4;
    while buf.len() < body_start + content_length {
        let n = stream.read(&mut temp).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&temp[..n]);
        if buf.len() > 1_048_576 {
            break;
        }
    }

    let body_bytes = if body_start <= buf.len() {
        &buf[body_start..buf.len().min(body_start + content_length)]
    } else {
        &[]
    };

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\n\
            Access-Control-Allow-Origin: *\r\n\
            Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n\
            Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With\r\n\
            Content-Length: 0\r\n\
            Connection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (status, status_text, payload) = route_request(&method, pathname, &headers, body_bytes, &data, port).await;
    let body_json = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string());
    let response = format!(
        "HTTP/1.1 {status} {status_text}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{}",
        body_json.len(),
        body_json
    );
    stream.write_all(response.as_bytes()).await?;
    Ok(())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn parse_bearer_token(headers: &HashMap<String, String>) -> Option<String> {
    let raw = headers.get("authorization")?;
    let trimmed = raw.trim();
    if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
        Some(trimmed[7..].trim().to_string())
    } else {
        None
    }
}

fn parse_json_body(body_bytes: &[u8]) -> Result<Value, String> {
    let raw = String::from_utf8_lossy(body_bytes);
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(&raw).map_err(|_| "Invalid JSON body".to_string())
}

async fn route_request(
    method: &str,
    pathname: &str,
    headers: &HashMap<String, String>,
    body_bytes: &[u8],
    data: &Arc<Mutex<DemoData>>,
    port: u16,
) -> (u16, &'static str, Value) {
    // GET /api/health
    if method == "GET" && pathname == "/api/health" {
        let state = data.lock().await;
        return (
            200,
            "OK",
            json!({
                "ok": true,
                "service": "journey-demo-server-embedded",
                "postsCount": state.posts.len(),
                "activeSessions": state.sessions.len()
            }),
        );
    }

    // POST /api/reset
    if method == "POST" && pathname == "/api/reset" {
        let mut state = data.lock().await;
        state.sessions.clear();
        state.posts = initial_posts();
        return (200, "OK", json!({ "ok": true, "reset": true }));
    }

    // POST /api/auth/login
    if method == "POST" && pathname == "/api/auth/login" {
        let body = match parse_json_body(body_bytes) {
            Ok(v) => v,
            Err(e) => return (400, "Bad Request", json!({ "error": e })),
        };
        let email = body.get("email").and_then(|v| v.as_str()).unwrap_or("").trim();
        let password = body.get("password").and_then(|v| v.as_str()).unwrap_or("").trim();
        if email.is_empty() || password.is_empty() {
            return (400, "Bad Request", json!({ "error": "email and password are required" }));
        }
        if password == "wrong" {
            return (401, "Unauthorized", json!({ "error": "Invalid credentials" }));
        }
        let token = next_id("tok");
        let name = email
            .split('@')
            .next()
            .unwrap_or("Demo User")
            .replace(['.', '_', '-'], " ");
        let user = DemoUser {
            id: next_id("usr"),
            email: email.to_string(),
            name: if name.trim().is_empty() { "Demo User".into() } else { name },
        };
        let mut state = data.lock().await;
        state.sessions.insert(token.clone(), user.clone());
        return (
            200,
            "OK",
            json!({
                "ok": true,
                "token": token,
                "tokenType": "Bearer",
                "expiresIn": 3600,
                "user": user
            }),
        );
    }

    // Authenticated routes
    let Some(token) = parse_bearer_token(headers) else {
        return (401, "Unauthorized", json!({ "error": "Unauthorized: valid Bearer token required" }));
    };

    // POST /api/auth/logout
    if method == "POST" && pathname == "/api/auth/logout" {
        let mut state = data.lock().await;
        let Some(user) = state.sessions.remove(&token) else {
            return (401, "Unauthorized", json!({ "error": "Unauthorized: valid Bearer token required" }));
        };
        return (
            200,
            "OK",
            json!({
                "ok": true,
                "loggedOut": true,
                "userId": user.id
            }),
        );
    }

    // GET /api/posts
    if method == "GET" && pathname == "/api/posts" {
        let state = data.lock().await;
        if !state.sessions.contains_key(&token) {
            return (401, "Unauthorized", json!({ "error": "Unauthorized: valid Bearer token required" }));
        }
        let summary: Vec<Value> = state
            .posts
            .iter()
            .map(|p| {
                json!({
                    "id": p.id,
                    "title": p.title,
                    "author": p.author,
                    "excerpt": p.excerpt,
                    "likes": p.likes,
                    "shares": p.shares,
                    "commentCount": p.comments.len()
                })
            })
            .collect();
        return (
            200,
            "OK",
            json!({
                "ok": true,
                "total": summary.len(),
                "posts": summary
            }),
        );
    }

    // /api/posts/:id and /api/posts/:id/(like|comment|share)
    if let Some(rest) = pathname.strip_prefix("/api/posts/") {
        let mut segs = rest.split('/');
        let post_id = segs.next().unwrap_or("");
        let action = segs.next();
        if post_id.is_empty() || segs.next().is_some() {
            return (404, "Not Found", json!({ "error": format!("Route not found: {method} {pathname}") }));
        }

        let mut state = data.lock().await;
        let Some(user) = state.sessions.get(&token).cloned() else {
            return (401, "Unauthorized", json!({ "error": "Unauthorized: valid Bearer token required" }));
        };

        let Some(post) = state.posts.iter_mut().find(|p| p.id == post_id) else {
            return (404, "Not Found", json!({ "error": format!("Post '{post_id}' not found") }));
        };

        match (method, action) {
            ("GET", None) => {
                return (
                    200,
                    "OK",
                    json!({
                        "ok": true,
                        "post": {
                            "id": post.id,
                            "title": post.title,
                            "author": post.author,
                            "excerpt": post.excerpt,
                            "content": post.content,
                            "likes": post.likes,
                            "shares": post.shares,
                            "comments": post.comments,
                            "commentCount": post.comments.len()
                        }
                    }),
                );
            }
            ("POST", Some("like")) => {
                post.likes += 1;
                return (
                    200,
                    "OK",
                    json!({
                        "ok": true,
                        "postId": post.id,
                        "likes": post.likes,
                        "likedBy": user.email
                    }),
                );
            }
            ("POST", Some("comment")) => {
                let body = match parse_json_body(body_bytes) {
                    Ok(v) => v,
                    Err(e) => return (400, "Bad Request", json!({ "error": e })),
                };
                let text = body.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
                if text.is_empty() {
                    return (400, "Bad Request", json!({ "error": "comment text is required" }));
                }
                let comment = DemoComment {
                    id: next_id("cmt"),
                    post_id: post.id.clone(),
                    author: user.name.clone(),
                    text: text.to_string(),
                    created_at: "2026-12-19T00:00:00.000Z".to_string(),
                };
                post.comments.push(comment.clone());
                return (
                    201,
                    "Created",
                    json!({
                        "ok": true,
                        "comment": comment,
                        "commentCount": post.comments.len()
                    }),
                );
            }
            ("POST", Some("share")) => {
                let body = match parse_json_body(body_bytes) {
                    Ok(v) => v,
                    Err(e) => return (400, "Bad Request", json!({ "error": e })),
                };
                let channel = body
                    .get("channel")
                    .and_then(|v| v.as_str())
                    .unwrap_or("copy-link")
                    .trim();
                post.shares += 1;
                return (
                    200,
                    "OK",
                    json!({
                        "ok": true,
                        "postId": post.id,
                        "shares": post.shares,
                        "channel": channel,
                        "shareUrl": format!("http://127.0.0.1:{port}/posts/{}?ref={}", post.id, user.id)
                    }),
                );
            }
            _ => {}
        }
    }

    (404, "Not Found", json!({ "error": format!("Route not found: {method} {pathname}") }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn embedded_demo_server_start_journey_and_stop() {
        let mgr = DemoServerManager::new();
        assert!(!mgr.status().await.running);

        let started = mgr.start(Some(0)).await.expect("start demo server");
        assert!(started.running);
        let base_url = started.url.expect("demo server url");

        let client = reqwest::Client::new();

        // 1. Login
        let login_text = client
            .post(format!("{base_url}/api/auth/login"))
            .header("Content-Type", "application/json")
            .body(json!({ "email": "demo@example.com", "password": "secret123" }).to_string())
            .send()
            .await
            .expect("login")
            .text()
            .await
            .expect("login text");
        let login_res: Value = serde_json::from_str(&login_text).expect("login json");
        let token = login_res["token"].as_str().expect("token").to_string();

        // 2. List posts
        let posts_text = client
            .get(format!("{base_url}/api/posts"))
            .bearer_auth(&token)
            .send()
            .await
            .expect("posts")
            .text()
            .await
            .expect("posts text");
        let posts_res: Value = serde_json::from_str(&posts_text).expect("posts json");
        let post_id = posts_res["posts"][0]["id"].as_str().expect("post id").to_string();

        // 3. Post detail + Like + Comment + Share
        let detail_res = client
            .get(format!("{base_url}/api/posts/{post_id}"))
            .bearer_auth(&token)
            .send()
            .await
            .expect("detail");
        assert_eq!(detail_res.status(), 200);

        let comment_res = client
            .post(format!("{base_url}/api/posts/{post_id}/comment"))
            .bearer_auth(&token)
            .header("Content-Type", "application/json")
            .body(json!({ "text": "Hello from embedded Rust server!" }).to_string())
            .send()
            .await
            .expect("comment");
        assert_eq!(comment_res.status(), 201);

        // 4. Logout & verify 401
        let logout_res = client
            .post(format!("{base_url}/api/auth/logout"))
            .bearer_auth(&token)
            .send()
            .await
            .expect("logout");
        assert_eq!(logout_res.status(), 200);

        let after_logout = client
            .get(format!("{base_url}/api/posts"))
            .bearer_auth(&token)
            .send()
            .await
            .expect("after logout");
        assert_eq!(after_logout.status(), 401);

        // 5. Stop server cleanly
        let stopped = mgr.stop().await;
        assert!(!stopped.running);
        assert!(stopped.url.is_none());
    }
}
