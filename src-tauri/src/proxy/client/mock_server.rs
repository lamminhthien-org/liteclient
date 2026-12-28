use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::proxy::types::ProxyRequest;

struct ParsedHttpRequest {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

async fn read_http_request(stream: &mut tokio::net::TcpStream) -> Option<ParsedHttpRequest> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 1024];

    let header_end = loop {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut headers = Vec::new();
    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if key == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            headers.push((key, val));
        }
    }

    let body_start = header_end + 4;
    let mut body = buf[body_start..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(content_length);

    Some(ParsedHttpRequest {
        method,
        path,
        headers,
        body,
    })
}

pub(super) async fn spawn_mock_server() -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind local mock listener");
    let addr = listener.local_addr().expect("get mock local_addr");
    let base_url = format!("http://127.0.0.1:{}", addr.port());

    let handle = tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };

            tokio::spawn(async move {
                let Some(req) = read_http_request(&mut stream).await else {
                    return;
                };

                let response_bytes: Vec<u8> = match (req.method.as_str(), req.path.as_str()) {
                    ("GET", "/json") => {
                        let body = r#"{"ok":true,"message":"hello from mock"}"#;
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Mock-Header: rust-proxy\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                    ("POST", "/echo") => {
                        let find_header = |name: &str| -> Option<String> {
                            req.headers
                                .iter()
                                .find(|(k, _)| k == name)
                                .map(|(_, v)| v.clone())
                        };
                        let payload = serde_json::json!({
                            "method": req.method,
                            "xTest": find_header("x-test"),
                            "cookie": find_header("cookie"),
                            "userAgent": find_header("user-agent"),
                            "origin": find_header("origin"),
                            "body": String::from_utf8_lossy(&req.body),
                        })
                        .to_string();
                        format!(
                            "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            payload.len(),
                            payload
                        )
                        .into_bytes()
                    }
                    ("POST", "/binary") => {
                        let mut resp_body = req.body.clone();
                        resp_body.reverse();
                        let mut out = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            resp_body.len()
                        )
                        .into_bytes();
                        out.extend_from_slice(&resp_body);
                        out
                    }
                    ("GET", "/multi-cookie") => {
                        let body = "cookies";
                        format!(
                            "HTTP/1.1 200 OK\r\nSet-Cookie: session=abc123; Path=/\r\nSet-Cookie: theme=dark; HttpOnly\r\nX-Multi: first\r\nX-Multi: second\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                    ("GET", "/redirect") => {
                        let body = "moving";
                        format!(
                            "HTTP/1.1 302 Found\r\nLocation: /redirect-target\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                    ("GET", "/redirect-target") => {
                        let body = "arrived-at-target";
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                    ("GET", "/slow") => {
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        let body = "finally";
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                    _ => {
                        let body = "not found";
                        format!(
                            "HTTP/1.1 404 Not Found\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .into_bytes()
                    }
                };

                let _ = stream.write_all(&response_bytes).await;
                let _ = stream.shutdown().await;
            });
        }
    });

    (base_url, handle)
}

pub(super) fn simple_request(url: String, method: &str) -> ProxyRequest {
    ProxyRequest {
        url,
        method: method.to_string(),
        headers: Vec::new(),
        body_base64: None,
        timeout_ms: None,
        follow_redirects: None,
    }
}
