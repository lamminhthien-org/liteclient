use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::Method;
use url::Url;

use crate::proxy::matcher::{host_matches_pattern, is_postman_or_auth_host};
use crate::proxy::types::{ProxyConfig, ProxyError, ProxyMode, ProxyRequest};

pub(super) struct ValidatedRequest {
    pub parsed_url: Url,
    pub host: String,
    pub method: Method,
    pub header_map: HeaderMap,
    pub body_bytes: Option<Vec<u8>>,
    pub follow_redirects: bool,
    pub timeout_ms: u64,
}

pub(super) fn validate_request(
    req: ProxyRequest,
    config: &ProxyConfig,
) -> Result<ValidatedRequest, ProxyError> {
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

    let body_bytes = match req.body_base64 {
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

    Ok(ValidatedRequest {
        parsed_url,
        host,
        method,
        header_map,
        body_bytes,
        follow_redirects: req.follow_redirects.unwrap_or(true),
        timeout_ms: req.timeout_ms.unwrap_or(config.default_timeout_ms),
    })
}

pub(super) fn is_skipped_request_header(name: &str) -> bool {
    matches!(
        name.trim().to_ascii_lowercase().as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "proxy-connection"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "content-length"
    )
}

pub(super) fn map_reqwest_error(err: reqwest::Error, timeout_ms: u64) -> ProxyError {
    if err.is_timeout() {
        ProxyError::Timeout(timeout_ms)
    } else {
        ProxyError::RequestFailed(err.to_string())
    }
}
