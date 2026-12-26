//! Native HTTP/HTTPS request executor backed by `reqwest`.
//!
//! Maintains four pooled `reqwest::Client` instances covering the 2×2 matrix of
//! TLS verification (strict vs. self-signed localhost allowed) and HTTP redirect
//! policy (follow up to 10 hops vs. no redirects). Tracks cumulative request
//! counts and timing via [`ProxyStats`].

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Method};
use tokio::sync::Semaphore;
use url::Url;

use crate::proxy::matcher::{
    host_matches_pattern, is_local_or_private_host, is_postman_or_auth_host,
};
use crate::proxy::types::{
    ProxyConfig, ProxyError, ProxyMode, ProxyRequest, ProxyResponse, ProxyStats,
};

const MAX_REDIRECTS: usize = 10;
const MAX_CONCURRENT_REQUESTS: usize = 64;
const BASE64_OFFLOAD_THRESHOLD: usize = 256 * 1024;

struct AtomicProxyStats {
    total_requests: AtomicU64,
    succeeded_requests: AtomicU64,
    failed_requests: AtomicU64,
    /// Sentinel `u64::MAX` indicates no request has completed yet.
    last_duration_ms: AtomicU64,
    last_url: Mutex<Option<String>>,
}

impl AtomicProxyStats {
    fn new() -> Self {
        Self {
            total_requests: AtomicU64::new(0),
            succeeded_requests: AtomicU64::new(0),
            failed_requests: AtomicU64::new(0),
            last_duration_ms: AtomicU64::new(u64::MAX),
            last_url: Mutex::new(None),
        }
    }
}

/// Native HTTP proxy engine backed by pooled `reqwest::Client` instances.
pub struct ProxyEngine {
    config: RwLock<Arc<ProxyConfig>>,
    stats: AtomicProxyStats,
    concurrency_limit: Arc<Semaphore>,
    client_secure_redirect: Client,
    client_secure_no_redirect: Client,
    client_insecure_redirect: Client,
    client_insecure_no_redirect: Client,
}

impl Default for ProxyEngine {
    fn default() -> Self {
        Self::new(ProxyConfig::default())
    }
}

impl ProxyEngine {
    /// Creates a new [`ProxyEngine`] initialized with `config` and pre-built pooled HTTP clients.
    pub fn new(config: ProxyConfig) -> Self {
        Self {
            config: RwLock::new(Arc::new(config)),
            stats: AtomicProxyStats::new(),
            concurrency_limit: Arc::new(Semaphore::new(MAX_CONCURRENT_REQUESTS)),
            client_secure_redirect: build_http_client(false, true),
            client_secure_no_redirect: build_http_client(false, false),
            client_insecure_redirect: build_http_client(true, true),
            client_insecure_no_redirect: build_http_client(true, false),
        }
    }

    /// Returns a cheap `Arc` handle to the active [`ProxyConfig`].
    pub fn get_config_arc(&self) -> Arc<ProxyConfig> {
        Arc::clone(
            &self
                .config
                .read()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
        )
    }

    /// Returns a cloned snapshot of the active [`ProxyConfig`].
    pub async fn get_config(&self) -> ProxyConfig {
        (*self.get_config_arc()).clone()
    }

    /// Replaces the active [`ProxyConfig`] and returns the newly stored configuration.
    pub async fn update_config(&self, config: ProxyConfig) -> ProxyConfig {
        let mut guard = self
            .config
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Arc::new(config.clone());
        config
    }

    /// Returns a cloned snapshot of cumulative [`ProxyStats`].
    pub async fn get_stats(&self) -> ProxyStats {
        let raw_duration = self.stats.last_duration_ms.load(Ordering::Relaxed);
        let last_duration_ms = if raw_duration == u64::MAX {
            None
        } else {
            Some(raw_duration)
        };
        let last_url = self
            .stats
            .last_url
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();

        ProxyStats {
            total_requests: self.stats.total_requests.load(Ordering::Relaxed),
            succeeded_requests: self.stats.succeeded_requests.load(Ordering::Relaxed),
            failed_requests: self.stats.failed_requests.load(Ordering::Relaxed),
            last_url,
            last_duration_ms,
        }
    }

    /// Validates and executes a [`ProxyRequest`], recording timing and outcome statistics.
    ///
    /// # Errors
    ///
    /// Returns [`ProxyError`] if the URL, method, headers, or Base64 body are invalid,
    /// if the proxy is disabled or the host is blocked, or if the network call fails or times out.
    pub async fn execute(&self, req: ProxyRequest) -> Result<ProxyResponse, ProxyError> {
        let started = Instant::now();
        let req_url = req.url.clone();

        let result = self.execute_inner(req, started).await;
        let duration_ms = match &result {
            Ok(resp) => resp.duration_ms,
            Err(_) => started.elapsed().as_millis() as u64,
        };

        self.record_stats(&req_url, duration_ms, result.is_ok());
        result
    }

    async fn execute_inner(
        &self,
        req: ProxyRequest,
        started: Instant,
    ) -> Result<ProxyResponse, ProxyError> {
        let parsed_url =
            Url::parse(&req.url).map_err(|err| ProxyError::InvalidUrl(err.to_string()))?;

        match parsed_url.scheme() {
            "http" | "https" => {}
            scheme => return Err(ProxyError::UnsupportedScheme(scheme.to_string())),
        }

        let host = parsed_url
            .host_str()
            .filter(|h| !h.is_empty())
            .ok_or_else(|| ProxyError::InvalidUrl("URL is missing a host".to_string()))?
            .to_string();

        let config = self.get_config_arc();
        if config.mode == ProxyMode::Disabled {
            return Err(ProxyError::ProxyDisabled);
        }

        if is_postman_or_auth_host(&host)
            || config
                .bypass_hosts
                .iter()
                .any(|pattern| host_matches_pattern(&host, pattern))
        {
            return Err(ProxyError::BlockedHost(host));
        }

        if req.method.is_empty() {
            return Err(ProxyError::InvalidMethod(req.method));
        }
        let method = Method::from_bytes(req.method.to_ascii_uppercase().as_bytes())
            .map_err(|_| ProxyError::InvalidMethod(req.method.clone()))?;

        // Bound concurrent in-flight requests to prevent memory spikes under heavy load.
        let _permit = self
            .concurrency_limit
            .acquire()
            .await
            .map_err(|err| ProxyError::RequestFailed(format!("concurrency limiter closed: {err}")))?;

        let body_bytes = match req.body_base64 {
            Some(encoded) if encoded.len() > BASE64_OFFLOAD_THRESHOLD => {
                let decoded = tokio::task::spawn_blocking(move || {
                    BASE64_STANDARD.decode(encoded.as_bytes())
                })
                .await
                .map_err(|err| {
                    ProxyError::RequestFailed(format!("base64 decode task failed: {err}"))
                })?
                .map_err(|err| ProxyError::InvalidBodyBase64(err.to_string()))?;
                Some(decoded)
            }
            Some(encoded) => Some(
                BASE64_STANDARD
                    .decode(encoded.as_bytes())
                    .map_err(|err| ProxyError::InvalidBodyBase64(err.to_string()))?,
            ),
            None => None,
        };

        let mut header_map = HeaderMap::new();
        for (name, value) in req.headers {
            if is_skipped_request_header(&name) {
                continue;
            }
            let header_name = HeaderName::from_bytes(name.as_bytes()).map_err(|err| {
                ProxyError::InvalidHeader {
                    name: name.clone(),
                    value: value.clone(),
                    reason: err.to_string(),
                }
            })?;
            let header_value =
                HeaderValue::from_str(&value).map_err(|err| ProxyError::InvalidHeader {
                    name: name.clone(),
                    value: value.clone(),
                    reason: err.to_string(),
                })?;
            header_map.append(header_name, header_value);
        }

        // Only allow invalid TLS certificates for local/private hosts when explicitly enabled.
        let use_insecure_tls =
            config.allow_insecure_localhost_tls && is_local_or_private_host(&host);
        let follow_redirects = req.follow_redirects.unwrap_or(true);
        let client = self.select_client(use_insecure_tls, follow_redirects);

        let timeout_ms = req.timeout_ms.unwrap_or(config.default_timeout_ms);

        let mut builder = client
            .request(method, parsed_url)
            .headers(header_map)
            .timeout(Duration::from_millis(timeout_ms));

        if let Some(body) = body_bytes {
            builder = builder.body(body);
        }

        let response = builder
            .send()
            .await
            .map_err(|err| map_reqwest_error(err, timeout_ms))?;

        let status = response.status();
        let status_code = status.as_u16();
        let status_text = status.canonical_reason().unwrap_or("").to_string();
        let final_url = response.url().to_string();

        let mut headers = Vec::with_capacity(response.headers().len());
        for (name, value) in response.headers().iter() {
            let value_str = value
                .to_str()
                .map(|s| s.to_string())
                .unwrap_or_else(|_| String::from_utf8_lossy(value.as_bytes()).into_owned());
            headers.push((name.as_str().to_string(), value_str));
        }

        let max_bytes = config.max_response_bytes;
        let content_len = response.content_length();
        if max_bytes > 0 {
            if let Some(cl) = content_len {
                if cl > max_bytes as u64 {
                    return Err(ProxyError::ResponseTooLarge {
                        limit: max_bytes,
                        actual: usize::try_from(cl).unwrap_or(usize::MAX),
                    });
                }
            }
        }

        let initial_cap = content_len
            .and_then(|cl| usize::try_from(cl).ok())
            .map(|cl| if max_bytes > 0 { cl.min(max_bytes) } else { cl })
            .unwrap_or(0)
            .min(1024 * 1024);

        let mut resp_bytes = Vec::with_capacity(initial_cap);
        let mut response = response;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|err| map_reqwest_error(err, timeout_ms))?
        {
            if max_bytes > 0 && resp_bytes.len().saturating_add(chunk.len()) > max_bytes {
                return Err(ProxyError::ResponseTooLarge {
                    limit: max_bytes,
                    actual: resp_bytes.len().saturating_add(chunk.len()),
                });
            }
            resp_bytes.extend_from_slice(&chunk);
        }

        let duration_ms = started.elapsed().as_millis() as u64;
        let body_base64 = if resp_bytes.len() > BASE64_OFFLOAD_THRESHOLD {
            tokio::task::spawn_blocking(move || BASE64_STANDARD.encode(&resp_bytes))
                .await
                .map_err(|err| {
                    ProxyError::RequestFailed(format!("base64 encode task failed: {err}"))
                })?
        } else {
            BASE64_STANDARD.encode(&resp_bytes)
        };

        Ok(ProxyResponse {
            status: status_code,
            status_text,
            url: final_url,
            headers,
            body_base64,
            duration_ms,
        })
    }

    fn select_client(&self, use_insecure_tls: bool, follow_redirects: bool) -> &Client {
        match (use_insecure_tls, follow_redirects) {
            (true, true) => &self.client_insecure_redirect,
            (true, false) => &self.client_insecure_no_redirect,
            (false, true) => &self.client_secure_redirect,
            (false, false) => &self.client_secure_no_redirect,
        }
    }

    fn record_stats(&self, url: &str, duration_ms: u64, succeeded: bool) {
        self.stats.total_requests.fetch_add(1, Ordering::Relaxed);
        if succeeded {
            self.stats
                .succeeded_requests
                .fetch_add(1, Ordering::Relaxed);
        } else {
            self.stats.failed_requests.fetch_add(1, Ordering::Relaxed);
        }
        self.stats
            .last_duration_ms
            .store(duration_ms, Ordering::Relaxed);
        *self
            .stats
            .last_url
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(url.to_string());
    }
}

fn build_http_client(insecure_tls: bool, follow_redirects: bool) -> Client {
    let redirect_policy = if follow_redirects {
        reqwest::redirect::Policy::limited(MAX_REDIRECTS)
    } else {
        reqwest::redirect::Policy::none()
    };

    Client::builder()
        .danger_accept_invalid_certs(insecure_tls)
        .redirect(redirect_policy)
        .connect_timeout(Duration::from_secs(15))
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .expect("failed to build reqwest HTTP client")
}

fn is_skipped_request_header(name: &str) -> bool {
    let trimmed = name.trim();
    trimmed.eq_ignore_ascii_case("connection")
        || trimmed.eq_ignore_ascii_case("keep-alive")
        || trimmed.eq_ignore_ascii_case("proxy-authenticate")
        || trimmed.eq_ignore_ascii_case("proxy-authorization")
        || trimmed.eq_ignore_ascii_case("proxy-connection")
        || trimmed.eq_ignore_ascii_case("te")
        || trimmed.eq_ignore_ascii_case("trailer")
        || trimmed.eq_ignore_ascii_case("transfer-encoding")
        || trimmed.eq_ignore_ascii_case("upgrade")
        || trimmed.eq_ignore_ascii_case("content-length")
}

fn map_reqwest_error(err: reqwest::Error, timeout_ms: u64) -> ProxyError {
    if err.is_timeout() {
        ProxyError::Timeout(timeout_ms)
    } else {
        ProxyError::RequestFailed(err.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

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

    async fn spawn_mock_server() -> (String, tokio::task::JoinHandle<()>) {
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

    fn simple_request(url: String, method: &str) -> ProxyRequest {
        ProxyRequest {
            url,
            method: method.to_string(),
            headers: Vec::new(),
            body_base64: None,
            timeout_ms: None,
            follow_redirects: None,
        }
    }

    #[tokio::test]
    async fn test_get_json_response_headers_timing_and_stats() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        let url = format!("{base_url}/json");
        let resp = engine
            .execute(simple_request(url.clone(), "GET"))
            .await
            .expect("GET /json succeeds");

        assert_eq!(resp.status, 200);
        assert_eq!(resp.status_text, "OK");
        assert_eq!(resp.url, url);
        assert!(resp
            .headers
            .iter()
            .any(|(k, v)| k == "x-mock-header" && v == "rust-proxy"));

        let decoded = BASE64_STANDARD
            .decode(&resp.body_base64)
            .expect("valid base64");
        let json: serde_json::Value =
            serde_json::from_slice(&decoded).expect("valid JSON response");
        assert_eq!(json["ok"], true);
        assert_eq!(json["message"], "hello from mock");

        let stats = engine.get_stats().await;
        assert_eq!(stats.total_requests, 1);
        assert_eq!(stats.succeeded_requests, 1);
        assert_eq!(stats.failed_requests, 0);
        assert_eq!(stats.last_url.as_deref(), Some(url.as_str()));
        assert!(stats.last_duration_ms.is_some());

        server.abort();
    }

    #[tokio::test]
    async fn test_post_json_with_custom_and_browser_forbidden_headers() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        let payload = r#"{"name":"liteclient"}"#;
        let req = ProxyRequest {
            url: format!("{base_url}/echo"),
            method: "POST".to_string(),
            headers: vec![
                ("Content-Type".to_string(), "application/json".to_string()),
                ("X-Test".to_string(), "custom-val".to_string()),
                ("Cookie".to_string(), "sid=xyz789".to_string()),
                ("User-Agent".to_string(), "PostmanLightweight/Test".to_string()),
                ("Origin".to_string(), "https://custom.origin.test".to_string()),
                // Hop-by-hop & content-length should be safely skipped without failing
                ("Connection".to_string(), "keep-alive".to_string()),
                ("Content-Length".to_string(), "99999".to_string()),
            ],
            body_base64: Some(BASE64_STANDARD.encode(payload.as_bytes())),
            timeout_ms: Some(5_000),
            follow_redirects: Some(true),
        };

        let resp = engine.execute(req).await.expect("POST /echo succeeds");
        assert_eq!(resp.status, 201);
        assert_eq!(resp.status_text, "Created");

        let decoded = BASE64_STANDARD
            .decode(&resp.body_base64)
            .expect("valid base64");
        let echoed: serde_json::Value =
            serde_json::from_slice(&decoded).expect("valid echoed JSON");
        assert_eq!(echoed["method"], "POST");
        assert_eq!(echoed["xTest"], "custom-val");
        assert_eq!(echoed["cookie"], "sid=xyz789");
        assert_eq!(echoed["userAgent"], "PostmanLightweight/Test");
        assert_eq!(echoed["origin"], "https://custom.origin.test");
        assert_eq!(echoed["body"], payload);

        server.abort();
    }

    #[tokio::test]
    async fn test_binary_request_and_response_roundtrip() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        let input_bytes: Vec<u8> = vec![
            0x00, 0xFF, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x7F, 0x80, 0x42,
        ];
        let mut expected_output = input_bytes.clone();
        expected_output.reverse();

        let req = ProxyRequest {
            url: format!("{base_url}/binary"),
            method: "POST".to_string(),
            headers: vec![(
                "Content-Type".to_string(),
                "application/octet-stream".to_string(),
            )],
            body_base64: Some(BASE64_STANDARD.encode(&input_bytes)),
            timeout_ms: Some(5_000),
            follow_redirects: None,
        };

        let resp = engine.execute(req).await.expect("POST /binary succeeds");
        assert_eq!(resp.status, 200);
        let decoded = BASE64_STANDARD
            .decode(&resp.body_base64)
            .expect("valid base64");
        assert_eq!(decoded, expected_output);

        server.abort();
    }

    #[tokio::test]
    async fn test_duplicate_response_headers_preserved() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        let resp = engine
            .execute(simple_request(format!("{base_url}/multi-cookie"), "GET"))
            .await
            .expect("GET /multi-cookie succeeds");

        let cookies: Vec<&str> = resp
            .headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case("set-cookie"))
            .map(|(_, v)| v.as_str())
            .collect();
        assert_eq!(
            cookies,
            vec!["session=abc123; Path=/", "theme=dark; HttpOnly"]
        );

        let multi: Vec<&str> = resp
            .headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case("x-multi"))
            .map(|(_, v)| v.as_str())
            .collect();
        assert_eq!(multi, vec!["first", "second"]);

        server.abort();
    }

    #[tokio::test]
    async fn test_redirect_handling_follow_and_no_follow() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        // Follow redirects (true)
        let follow_req = ProxyRequest {
            follow_redirects: Some(true),
            ..simple_request(format!("{base_url}/redirect"), "GET")
        };
        let followed = engine
            .execute(follow_req)
            .await
            .expect("follow redirect succeeds");
        assert_eq!(followed.status, 200);
        assert_eq!(followed.url, format!("{base_url}/redirect-target"));
        let body = BASE64_STANDARD
            .decode(&followed.body_base64)
            .expect("decode body");
        assert_eq!(body, b"arrived-at-target");

        // Do not follow redirects (false)
        let no_follow_req = ProxyRequest {
            follow_redirects: Some(false),
            ..simple_request(format!("{base_url}/redirect"), "GET")
        };
        let not_followed = engine
            .execute(no_follow_req)
            .await
            .expect("no-follow redirect returns 302");
        assert_eq!(not_followed.status, 302);
        assert_eq!(not_followed.status_text, "Found");
        assert!(not_followed
            .headers
            .iter()
            .any(|(k, v)| k.eq_ignore_ascii_case("location") && v == "/redirect-target"));

        server.abort();
    }

    #[tokio::test]
    async fn test_timeout_handling() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        let req = ProxyRequest {
            timeout_ms: Some(80),
            ..simple_request(format!("{base_url}/slow"), "GET")
        };
        let err = engine
            .execute(req)
            .await
            .expect_err("slow request should time out");
        assert_eq!(err, ProxyError::Timeout(80));

        let stats = engine.get_stats().await;
        assert_eq!(stats.total_requests, 1);
        assert_eq!(stats.succeeded_requests, 0);
        assert_eq!(stats.failed_requests, 1);

        server.abort();
    }

    #[tokio::test]
    async fn test_disabled_mode_returns_proxy_disabled() {
        let engine = ProxyEngine::new(ProxyConfig {
            mode: ProxyMode::Disabled,
            ..ProxyConfig::default()
        });

        let err = engine
            .execute(simple_request("http://127.0.0.1:9999/test".to_string(), "GET"))
            .await
            .expect_err("disabled mode must fail");
        assert_eq!(err, ProxyError::ProxyDisabled);
    }

    #[tokio::test]
    async fn test_blocked_postman_domain_returns_blocked_host() {
        let engine = ProxyEngine::new(ProxyConfig {
            mode: ProxyMode::All,
            ..ProxyConfig::default()
        });

        let err = engine
            .execute(simple_request("https://web.postman.co/api".to_string(), "GET"))
            .await
            .expect_err("Postman host must be blocked");
        assert_eq!(err, ProxyError::BlockedHost("web.postman.co".to_string()));

        let auth_err = engine
            .execute(simple_request(
                "https://accounts.google.com/o/oauth2/v2/auth".to_string(),
                "GET",
            ))
            .await
            .expect_err("OAuth host must be blocked");
        assert_eq!(
            auth_err,
            ProxyError::BlockedHost("accounts.google.com".to_string())
        );
    }

    #[tokio::test]
    async fn test_validation_errors_url_scheme_base64_method_and_header() {
        let engine = ProxyEngine::new(ProxyConfig::default());

        // Invalid URL
        let err = engine
            .execute(simple_request("not a valid url".to_string(), "GET"))
            .await
            .expect_err("invalid URL");
        assert!(matches!(err, ProxyError::InvalidUrl(_)));

        // Unsupported scheme
        let err = engine
            .execute(simple_request("ftp://localhost/file".to_string(), "GET"))
            .await
            .expect_err("unsupported scheme");
        assert_eq!(err, ProxyError::UnsupportedScheme("ftp".to_string()));

        // Invalid HTTP method
        let err = engine
            .execute(simple_request(
                "http://127.0.0.1:9999/".to_string(),
                "BAD METHOD",
            ))
            .await
            .expect_err("invalid method");
        assert_eq!(err, ProxyError::InvalidMethod("BAD METHOD".to_string()));

        // Invalid base64 body
        let err = engine
            .execute(ProxyRequest {
                body_base64: Some("!!!not-valid-base64!!!".to_string()),
                ..simple_request("http://127.0.0.1:9999/".to_string(), "POST")
            })
            .await
            .expect_err("invalid base64");
        assert!(matches!(err, ProxyError::InvalidBodyBase64(_)));

        // Invalid header name
        let err = engine
            .execute(ProxyRequest {
                headers: vec![("Bad Header".to_string(), "val".to_string())],
                ..simple_request("http://127.0.0.1:9999/".to_string(), "GET")
            })
            .await
            .expect_err("invalid header");
        assert!(matches!(err, ProxyError::InvalidHeader { .. }));
    }

    #[tokio::test]
    async fn test_update_config_and_get_stats_state_transitions() {
        let (base_url, server) = spawn_mock_server().await;
        let engine = ProxyEngine::new(ProxyConfig::default());

        assert_eq!(engine.get_config().await.mode, ProxyMode::Localhost);
        assert_eq!(engine.get_stats().await, ProxyStats::default());

        // First request succeeds
        engine
            .execute(simple_request(format!("{base_url}/json"), "GET"))
            .await
            .expect("first request succeeds");

        let stats = engine.get_stats().await;
        assert_eq!(stats.total_requests, 1);
        assert_eq!(stats.succeeded_requests, 1);
        assert_eq!(stats.failed_requests, 0);

        // Disable proxy via update_config
        let disabled = engine
            .update_config(ProxyConfig {
                mode: ProxyMode::Disabled,
                default_timeout_ms: 5_000,
                ..ProxyConfig::default()
            })
            .await;
        assert_eq!(disabled.mode, ProxyMode::Disabled);
        assert_eq!(engine.get_config().await.default_timeout_ms, 5_000);

        // Next request fails with ProxyDisabled
        let err = engine
            .execute(simple_request(format!("{base_url}/json"), "GET"))
            .await
            .expect_err("disabled should fail");
        assert_eq!(err, ProxyError::ProxyDisabled);

        let stats = engine.get_stats().await;
        assert_eq!(stats.total_requests, 2);
        assert_eq!(stats.succeeded_requests, 1);
        assert_eq!(stats.failed_requests, 1);

        // Re-enable in All mode and succeed again
        engine
            .update_config(ProxyConfig {
                mode: ProxyMode::All,
                ..ProxyConfig::default()
            })
            .await;
        engine
            .execute(simple_request(format!("{base_url}/json"), "GET"))
            .await
            .expect("re-enabled request succeeds");

        let stats = engine.get_stats().await;
        assert_eq!(stats.total_requests, 3);
        assert_eq!(stats.succeeded_requests, 2);
        assert_eq!(stats.failed_requests, 1);
        assert_eq!(
            stats.last_url.as_deref(),
            Some(format!("{base_url}/json").as_str())
        );

        server.abort();
    }
}
