use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use tokio::sync::Mutex;

use super::state::{initial_posts, next_id, DemoComment, DemoData, DemoUser};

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

pub(super) async fn route_request(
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
        let email = body
            .get("email")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let password = body
            .get("password")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if email.is_empty() || password.is_empty() {
            return (
                400,
                "Bad Request",
                json!({ "error": "email and password are required" }),
            );
        }
        if password == "wrong" {
            return (
                401,
                "Unauthorized",
                json!({ "error": "Invalid credentials" }),
            );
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
            name: if name.trim().is_empty() {
                "Demo User".into()
            } else {
                name
            },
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
        return (
            401,
            "Unauthorized",
            json!({ "error": "Unauthorized: valid Bearer token required" }),
        );
    };

    // POST /api/auth/logout
    if method == "POST" && pathname == "/api/auth/logout" {
        let mut state = data.lock().await;
        let Some(user) = state.sessions.remove(&token) else {
            return (
                401,
                "Unauthorized",
                json!({ "error": "Unauthorized: valid Bearer token required" }),
            );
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
            return (
                401,
                "Unauthorized",
                json!({ "error": "Unauthorized: valid Bearer token required" }),
            );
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
            return (
                404,
                "Not Found",
                json!({ "error": format!("Route not found: {method} {pathname}") }),
            );
        }

        let mut state = data.lock().await;
        let Some(user) = state.sessions.get(&token).cloned() else {
            return (
                401,
                "Unauthorized",
                json!({ "error": "Unauthorized: valid Bearer token required" }),
            );
        };

        let Some(post) = state.posts.iter_mut().find(|p| p.id == post_id) else {
            return (
                404,
                "Not Found",
                json!({ "error": format!("Post '{post_id}' not found") }),
            );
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
                let text = body
                    .get("text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if text.is_empty() {
                    return (
                        400,
                        "Bad Request",
                        json!({ "error": "comment text is required" }),
                    );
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

    (
        404,
        "Not Found",
        json!({ "error": format!("Route not found: {method} {pathname}") }),
    )
}
