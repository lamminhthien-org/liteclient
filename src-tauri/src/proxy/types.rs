//! Serializable data types and errors for the native HTTP/HTTPS proxy.
//!
//! All structs and enums use `#[serde(rename_all = "camelCase")]` to match the
//! JavaScript/TypeScript payloads sent over Tauri IPC.

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Default per-request timeout in milliseconds (30 seconds).
pub const DEFAULT_TIMEOUT_MS: u64 = 30_000;

/// Default maximum response body size in bytes (50 MB). `0` means unlimited.
pub const DEFAULT_MAX_RESPONSE_BYTES: usize = 50 * 1024 * 1024;

fn default_max_response_bytes() -> usize {
    DEFAULT_MAX_RESPONSE_BYTES
}

/// Controls which outbound hosts are eligible to be routed through [`super::ProxyEngine`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProxyMode {
    /// Proxy only localhost, loopback, `.local`/`.localhost`, and RFC 1918 private hosts
    /// (plus any configured `extra_proxy_hosts`).
    #[default]
    Localhost,
    /// Proxy all non-bypassed HTTP/HTTPS hosts except protected Postman/auth domains.
    All,
    /// Reject all proxy requests with [`ProxyError::ProxyDisabled`].
    Disabled,
}

/// Runtime configuration controlling proxy routing, TLS behavior, and timeouts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProxyConfig {
    /// Active routing mode (`localhost`, `all`, or `disabled`).
    pub mode: ProxyMode,
    /// When `true`, accepts self-signed/invalid TLS certificates on local/private hosts.
    pub allow_insecure_localhost_tls: bool,
    /// Default request timeout in milliseconds when [`ProxyRequest::timeout_ms`] is unset.
    pub default_timeout_ms: u64,
    /// Additional hostnames or wildcard patterns (e.g. `*.dev.internal`) to proxy in
    /// [`ProxyMode::Localhost`].
    pub extra_proxy_hosts: Vec<String>,
    /// Hostnames or wildcard patterns that must never be proxied.
    pub bypass_hosts: Vec<String>,
    /// Maximum response body size in bytes (`0` means unlimited; defaults to 50 MB).
    #[serde(default = "default_max_response_bytes")]
    pub max_response_bytes: usize,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            mode: ProxyMode::Localhost,
            allow_insecure_localhost_tls: true,
            default_timeout_ms: DEFAULT_TIMEOUT_MS,
            extra_proxy_hosts: Vec::new(),
            bypass_hosts: Vec::new(),
            max_response_bytes: DEFAULT_MAX_RESPONSE_BYTES,
        }
    }
}

/// Outbound HTTP/HTTPS request payload received from the frontend over Tauri IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRequest {
    /// Target `http://` or `https://` URL.
    pub url: String,
    /// HTTP method (e.g. `GET`, `POST`, `PUT`, `DELETE`, `PATCH`).
    pub method: String,
    /// Ordered list of `(name, value)` request headers.
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    /// Optional Base64-encoded request body bytes.
    #[serde(default)]
    pub body_base64: Option<String>,
    /// Optional per-request timeout override in milliseconds.
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    /// Whether to follow HTTP `3xx` redirects (defaults to `true`).
    #[serde(default)]
    pub follow_redirects: Option<bool>,
}

/// HTTP/HTTPS response payload returned to the frontend over Tauri IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyResponse {
    /// HTTP status code (e.g. `200`, `404`).
    pub status: u16,
    /// Canonical reason phrase for `status` (e.g. `"OK"`).
    pub status_text: String,
    /// Final URL after any redirects.
    pub url: String,
    /// Response headers as `(name, value)` pairs.
    pub headers: Vec<(String, String)>,
    /// Base64-encoded response body bytes.
    pub body_base64: String,
    /// Total round-trip duration in milliseconds.
    pub duration_ms: u64,
}

/// Cumulative runtime telemetry tracked by [`super::ProxyEngine`].
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStats {
    /// Total number of requests executed since startup.
    pub total_requests: u64,
    /// Number of requests that received an HTTP response.
    pub succeeded_requests: u64,
    /// Number of requests that failed due to validation, network, or timeout errors.
    pub failed_requests: u64,
    /// Most recently executed request URL, if any.
    pub last_url: Option<String>,
    /// Duration in milliseconds of the most recently completed request, if any.
    pub last_duration_ms: Option<u64>,
}

/// Error variants returned when validating or executing a [`ProxyRequest`].
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProxyError {
    /// The request URL could not be parsed.
    #[error("invalid URL: {0}")]
    InvalidUrl(String),
    /// The URL scheme is neither `http` nor `https`.
    #[error("unsupported URL scheme: {0}")]
    UnsupportedScheme(String),
    /// The HTTP method string is not a valid RFC 9110 method token.
    #[error("invalid HTTP method: {0}")]
    InvalidMethod(String),
    /// A request header name or value failed validation.
    #[error("invalid header '{name}' ({value}): {reason}")]
    InvalidHeader {
        /// Header name.
        name: String,
        /// Header value.
        value: String,
        /// Validation failure reason.
        reason: String,
    },
    /// `body_base64` could not be decoded as standard Base64.
    #[error("invalid base64 body: {0}")]
    InvalidBodyBase64(String),
    /// The proxy engine is currently in [`ProxyMode::Disabled`].
    #[error("proxy is disabled")]
    ProxyDisabled,
    /// The target host is blocked by proxy mode, bypass rules, or Postman/auth host protection.
    #[error("host is blocked from proxying: {0}")]
    BlockedHost(String),
    /// An underlying network, TLS, or I/O error occurred while sending the request.
    #[error("request failed: {0}")]
    RequestFailed(String),
    /// The request exceeded its configured timeout (in milliseconds).
    #[error("request timed out after {0} ms")]
    Timeout(u64),
    /// The response body exceeded the configured maximum byte size.
    #[error("response body too large ({actual} bytes exceeds limit of {limit} bytes)")]
    ResponseTooLarge {
        /// Configured maximum response size in bytes.
        limit: usize,
        /// Observed or declared response size in bytes.
        actual: usize,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_config_defaults_and_camel_case_roundtrip() {
        let cfg = ProxyConfig::default();
        assert_eq!(cfg.mode, ProxyMode::Localhost);
        assert!(cfg.allow_insecure_localhost_tls);
        assert_eq!(cfg.default_timeout_ms, 30_000);
        assert!(cfg.extra_proxy_hosts.is_empty());
        assert!(cfg.bypass_hosts.is_empty());
        assert_eq!(cfg.max_response_bytes, DEFAULT_MAX_RESPONSE_BYTES);

        let json = serde_json::to_value(&cfg).expect("serialize ProxyConfig");
        assert_eq!(json["mode"], "localhost");
        assert_eq!(json["allowInsecureLocalhostTls"], true);
        assert_eq!(json["defaultTimeoutMs"], 30_000);
        assert_eq!(json["extraProxyHosts"], serde_json::json!([]));
        assert_eq!(json["bypassHosts"], serde_json::json!([]));
        assert_eq!(json["maxResponseBytes"], DEFAULT_MAX_RESPONSE_BYTES);

        let partial: ProxyConfig =
            serde_json::from_str(r#"{"mode":"all"}"#).expect("deserialize partial ProxyConfig");
        assert_eq!(partial.mode, ProxyMode::All);
        assert!(partial.allow_insecure_localhost_tls);
        assert_eq!(partial.default_timeout_ms, 30_000);
        assert_eq!(partial.max_response_bytes, DEFAULT_MAX_RESPONSE_BYTES);
    }

    #[test]
    fn proxy_request_optional_fields_default() {
        let req: ProxyRequest = serde_json::from_str(
            r#"{"url":"http://localhost:3000/api","method":"GET"}"#,
        )
        .expect("deserialize ProxyRequest");

        assert_eq!(req.url, "http://localhost:3000/api");
        assert_eq!(req.method, "GET");
        assert!(req.headers.is_empty());
        assert!(req.body_base64.is_none());
        assert!(req.timeout_ms.is_none());
        assert!(req.follow_redirects.is_none());
    }

    #[test]
    fn proxy_response_and_stats_serialize_camel_case() {
        let resp = ProxyResponse {
            status: 200,
            status_text: "OK".to_string(),
            url: "http://localhost:3000/test".to_string(),
            headers: vec![("content-type".to_string(), "application/json".to_string())],
            body_base64: "e30=".to_string(),
            duration_ms: 12,
        };
        let resp_json = serde_json::to_value(&resp).expect("serialize ProxyResponse");
        assert_eq!(resp_json["statusText"], "OK");
        assert_eq!(resp_json["bodyBase64"], "e30=");
        assert_eq!(resp_json["durationMs"], 12);

        let stats = ProxyStats {
            total_requests: 3,
            succeeded_requests: 2,
            failed_requests: 1,
            last_url: Some("http://localhost:3000".to_string()),
            last_duration_ms: Some(15),
        };
        let stats_json = serde_json::to_value(&stats).expect("serialize ProxyStats");
        assert_eq!(stats_json["totalRequests"], 3);
        assert_eq!(stats_json["succeededRequests"], 2);
        assert_eq!(stats_json["failedRequests"], 1);
        assert_eq!(stats_json["lastUrl"], "http://localhost:3000");
        assert_eq!(stats_json["lastDurationMs"], 15);
    }
}
