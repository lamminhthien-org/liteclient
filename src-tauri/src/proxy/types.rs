use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const DEFAULT_TIMEOUT_MS: u64 = 30_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProxyMode {
    #[default]
    Localhost,
    All,
    Disabled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProxyConfig {
    pub mode: ProxyMode,
    pub allow_insecure_localhost_tls: bool,
    pub default_timeout_ms: u64,
    pub extra_proxy_hosts: Vec<String>,
    pub bypass_hosts: Vec<String>,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            mode: ProxyMode::Localhost,
            allow_insecure_localhost_tls: true,
            default_timeout_ms: DEFAULT_TIMEOUT_MS,
            extra_proxy_hosts: Vec::new(),
            bypass_hosts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    #[serde(default)]
    pub body_base64: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub follow_redirects: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyResponse {
    pub status: u16,
    pub status_text: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body_base64: String,
    pub duration_ms: u64,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStats {
    pub total_requests: u64,
    pub succeeded_requests: u64,
    pub failed_requests: u64,
    pub last_url: Option<String>,
    pub last_duration_ms: Option<u64>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProxyError {
    #[error("invalid URL: {0}")]
    InvalidUrl(String),
    #[error("unsupported URL scheme: {0}")]
    UnsupportedScheme(String),
    #[error("invalid HTTP method: {0}")]
    InvalidMethod(String),
    #[error("invalid header '{name}' ({value}): {reason}")]
    InvalidHeader {
        name: String,
        value: String,
        reason: String,
    },
    #[error("invalid base64 body: {0}")]
    InvalidBodyBase64(String),
    #[error("proxy is disabled")]
    ProxyDisabled,
    #[error("host is blocked from proxying: {0}")]
    BlockedHost(String),
    #[error("request failed: {0}")]
    RequestFailed(String),
    #[error("request timed out after {0} ms")]
    Timeout(u64),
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

        let json = serde_json::to_value(&cfg).expect("serialize ProxyConfig");
        assert_eq!(json["mode"], "localhost");
        assert_eq!(json["allowInsecureLocalhostTls"], true);
        assert_eq!(json["defaultTimeoutMs"], 30_000);
        assert_eq!(json["extraProxyHosts"], serde_json::json!([]));
        assert_eq!(json["bypassHosts"], serde_json::json!([]));

        let partial: ProxyConfig =
            serde_json::from_str(r#"{"mode":"all"}"#).expect("deserialize partial ProxyConfig");
        assert_eq!(partial.mode, ProxyMode::All);
        assert!(partial.allow_insecure_localhost_tls);
        assert_eq!(partial.default_timeout_ms, 30_000);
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
