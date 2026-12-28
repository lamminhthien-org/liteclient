use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use url::Url;

use crate::proxy::types::{ProxyConfig, ProxyError, ProxyMode};

const POSTMAN_DOMAINS: &[&str] = &[
    "postman.co",
    "postman.com",
    "getpostman.com",
    "postman-beta.com",
    "postman.engineering",
    "pstmn.io",
];

const OAUTH_IDENTITY_HOSTS: &[&str] = &[
    "accounts.google.com",
    "github.com",
    "login.microsoftonline.com",
];

fn normalize_host(raw: &str) -> String {
    let trimmed = raw.trim();
    let unbracketed = trimmed
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(trimmed);
    unbracketed.trim_end_matches('.').to_ascii_lowercase()
}

fn matches_domain_or_subdomain(normalized_host: &str, domain: &str) -> bool {
    if normalized_host == domain {
        return true;
    }
    normalized_host
        .strip_suffix(domain)
        .is_some_and(|prefix| prefix.ends_with('.') && prefix.len() > 1)
}

fn is_local_or_private_ipv4(ip: Ipv4Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() || ip.is_private() || ip.is_link_local() {
        return true;
    }

    // RFC 6598 Carrier-Grade NAT: 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
    let [a, b, _, _] = ip.octets();
    a == 100 && (64..=127).contains(&b)
}

fn is_local_or_private_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() {
        return true;
    }

    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_local_or_private_ipv4(v4);
    }

    let first_segment = ip.segments()[0];
    // Unique-local fc00::/7
    let is_unique_local = (first_segment & 0xfe00) == 0xfc00;
    // Link-local fe80::/10
    let is_link_local = (first_segment & 0xffc0) == 0xfe80;

    is_unique_local || is_link_local
}

/// Returns true for Postman internal/app/gateway domains and common OAuth/identity hosts
/// that must never be proxied.
pub fn is_postman_or_auth_host(host: &str) -> bool {
    let normalized = normalize_host(host);
    if normalized.is_empty() {
        return false;
    }

    if POSTMAN_DOMAINS
        .iter()
        .any(|domain| matches_domain_or_subdomain(&normalized, domain))
    {
        return true;
    }

    OAUTH_IDENTITY_HOSTS.contains(&normalized.as_str())
}

/// Returns true for localhost, local/internal DNS suffixes, and loopback/private/link-local/CGNAT IPs.
pub fn is_local_or_private_host(host: &str) -> bool {
    let normalized = normalize_host(host);
    if normalized.is_empty() {
        return false;
    }

    if normalized == "localhost"
        || normalized == "host.docker.internal"
        || matches_domain_or_subdomain(&normalized, "localhost")
        || (normalized.ends_with(".local") && normalized.len() > ".local".len())
        || (normalized.ends_with(".internal") && normalized.len() > ".internal".len())
    {
        return true;
    }

    // Handle optional IPv6 zone identifier (e.g. fe80::1%en0 or fe80::1%25en0)
    let ip_candidate = normalized.split('%').next().unwrap_or(&normalized);
    if let Ok(ip) = ip_candidate.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => is_local_or_private_ipv4(v4),
            IpAddr::V6(v6) => is_local_or_private_ipv6(v6),
        };
    }

    false
}

/// Matches a host against an exact pattern (`api.dev.local`) or a wildcard subdomain pattern
/// (`*.dev.local` matches `a.dev.local` and `a.b.dev.local`, not `dev.local` or `evildev.local`).
pub fn host_matches_pattern(host: &str, pattern: &str) -> bool {
    let normalized_host = normalize_host(host);
    let normalized_pattern = normalize_host(pattern);

    if normalized_host.is_empty() || normalized_pattern.is_empty() {
        return false;
    }

    if let Some(suffix) = normalized_pattern.strip_prefix("*.") {
        if suffix.is_empty() {
            return false;
        }
        normalized_host
            .strip_suffix(suffix)
            .is_some_and(|prefix| prefix.ends_with('.') && prefix.len() > 1)
    } else {
        normalized_host == normalized_pattern
    }
}

/// Determines whether a target URL should be routed through the native Rust proxy
/// based on the active `ProxyConfig`.
pub fn should_proxy_url(url_str: &str, config: &ProxyConfig) -> Result<bool, ProxyError> {
    let parsed = Url::parse(url_str).map_err(|err| ProxyError::InvalidUrl(err.to_string()))?;

    match parsed.scheme() {
        "http" | "https" => {}
        scheme => return Err(ProxyError::UnsupportedScheme(scheme.to_string())),
    }

    if config.mode == ProxyMode::Disabled {
        return Ok(false);
    }

    let host = parsed
        .host_str()
        .filter(|h| !h.is_empty())
        .ok_or_else(|| ProxyError::InvalidUrl("URL is missing a host".to_string()))?;

    if is_postman_or_auth_host(host)
        || (parsed.port() == Some(10533)
            && matches!(normalize_host(host).as_str(), "localhost" | "127.0.0.1" | "::1"))
        || config
            .bypass_hosts
            .iter()
            .any(|pattern| host_matches_pattern(host, pattern))
    {
        return Ok(false);
    }

    if config
        .extra_proxy_hosts
        .iter()
        .any(|pattern| host_matches_pattern(host, pattern))
    {
        return Ok(true);
    }

    match config.mode {
        ProxyMode::Localhost => Ok(is_local_or_private_host(host)),
        ProxyMode::All => Ok(true),
        ProxyMode::Disabled => Ok(false),
    }
}

#[cfg(test)]
mod tests;
