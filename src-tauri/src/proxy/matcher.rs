//! Host and URL classification rules for the native HTTP/HTTPS proxy.
//!
//! Determines which outbound URLs are eligible to pass through
//! [`super::ProxyEngine`] based on [`ProxyConfig`], loopback/RFC 1918/link-local
//! IP ranges, wildcard host patterns, and protected Postman/OAuth domains.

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
mod tests {
    use super::*;

    #[test]
    fn recognizes_localhost_and_local_hostnames() {
        assert!(is_local_or_private_host("localhost"));
        assert!(is_local_or_private_host("LOCALHOST."));
        assert!(is_local_or_private_host("foo.localhost"));
        assert!(is_local_or_private_host("sub.foo.localhost"));
        assert!(is_local_or_private_host("api.local"));
        assert!(is_local_or_private_host("service.internal"));
        assert!(is_local_or_private_host("host.docker.internal"));

        assert!(!is_local_or_private_host("notlocalhost.com"));
        assert!(!is_local_or_private_host("local"));
        assert!(!is_local_or_private_host("internal"));
        assert!(!is_local_or_private_host(""));
    }

    #[test]
    fn recognizes_loopback_private_link_local_and_cgnat_ips() {
        // Loopback & unspecified IPv4
        assert!(is_local_or_private_host("127.0.0.1"));
        assert!(is_local_or_private_host("127.0.1.5"));
        assert!(is_local_or_private_host("127.255.255.254"));
        assert!(is_local_or_private_host("0.0.0.0"));

        // RFC1918 private ranges
        assert!(is_local_or_private_host("10.0.0.1"));
        assert!(is_local_or_private_host("10.255.255.254"));
        assert!(is_local_or_private_host("172.16.0.1"));
        assert!(is_local_or_private_host("172.31.255.254"));
        assert!(is_local_or_private_host("192.168.0.1"));
        assert!(is_local_or_private_host("192.168.1.100"));

        // Non-private 172.x addresses
        assert!(!is_local_or_private_host("172.15.255.255"));
        assert!(!is_local_or_private_host("172.32.0.1"));

        // Link-local & CGNAT
        assert!(is_local_or_private_host("169.254.1.1"));
        assert!(is_local_or_private_host("100.64.0.1"));
        assert!(is_local_or_private_host("100.127.255.254"));
        assert!(!is_local_or_private_host("100.63.255.255"));
        assert!(!is_local_or_private_host("100.128.0.1"));

        // IPv6 loopback, unspecified, unique-local, link-local (bracketed & unbracketed)
        assert!(is_local_or_private_host("::1"));
        assert!(is_local_or_private_host("[::1]"));
        assert!(is_local_or_private_host("::"));
        assert!(is_local_or_private_host("[::]"));
        assert!(is_local_or_private_host("fc00::1"));
        assert!(is_local_or_private_host("[fd12:3456::1]"));
        assert!(is_local_or_private_host("fe80::1"));
        assert!(is_local_or_private_host("[fe80::1]"));
        assert!(is_local_or_private_host("[::ffff:127.0.0.1]"));

        // Public hosts & IPs
        assert!(!is_local_or_private_host("api.github.com"));
        assert!(!is_local_or_private_host("8.8.8.8"));
        assert!(!is_local_or_private_host("1.1.1.1"));
        assert!(!is_local_or_private_host("2606:4700:4700::1111"));
        assert!(!is_local_or_private_host("[2606:4700:4700::1111]"));
    }

    #[test]
    fn recognizes_postman_and_auth_hosts() {
        assert!(is_postman_or_auth_host("postman.co"));
        assert!(is_postman_or_auth_host("web.postman.co"));
        assert!(is_postman_or_auth_host("WEB.POSTMAN.CO."));
        assert!(is_postman_or_auth_host("bifrost.gw.postman.com"));
        assert!(is_postman_or_auth_host("identity.getpostman.com"));
        assert!(is_postman_or_auth_host("app.postman-beta.com"));
        assert!(is_postman_or_auth_host("metrics.postman.engineering"));
        assert!(is_postman_or_auth_host("echo.pstmn.io"));

        assert!(is_postman_or_auth_host("accounts.google.com"));
        assert!(is_postman_or_auth_host("github.com"));
        assert!(is_postman_or_auth_host("login.microsoftonline.com"));

        // Must NOT falsely match unrelated or API subdomains
        assert!(!is_postman_or_auth_host("api.github.com"));
        assert!(!is_postman_or_auth_host("evilpostman.com"));
        assert!(!is_postman_or_auth_host("my-postman.co"));
        assert!(!is_postman_or_auth_host("localhost"));
    }

    #[test]
    fn host_pattern_matching_exact_and_wildcard() {
        assert!(host_matches_pattern("api.dev.local", "api.dev.local"));
        assert!(host_matches_pattern("API.DEV.LOCAL.", "api.dev.local"));
        assert!(!host_matches_pattern("other.dev.local", "api.dev.local"));

        assert!(host_matches_pattern("a.dev.local", "*.dev.local"));
        assert!(host_matches_pattern("a.b.dev.local", "*.dev.local"));
        assert!(!host_matches_pattern("dev.local", "*.dev.local"));
        assert!(!host_matches_pattern("evildev.local", "*.dev.local"));
        assert!(!host_matches_pattern(".dev.local", "*.dev.local"));

        assert!(host_matches_pattern("[::1]", "::1"));
        assert!(host_matches_pattern("::1", "[::1]"));
    }

    #[test]
    fn should_proxy_url_respects_modes_and_overrides() {
        let localhost_cfg = ProxyConfig::default();
        assert_eq!(
            should_proxy_url("http://localhost:3000/v1/users", &localhost_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("http://127.0.0.1:8080/health", &localhost_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("http://[::1]:3000/items", &localhost_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("http://192.168.1.42:9000/api", &localhost_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("https://api.github.com/repos", &localhost_cfg),
            Ok(false)
        );
        assert_eq!(
            should_proxy_url("https://web.postman.co/api", &localhost_cfg),
            Ok(false)
        );

        // All mode proxies public hosts, still skips Postman & auth hosts
        let all_cfg = ProxyConfig {
            mode: ProxyMode::All,
            ..ProxyConfig::default()
        };
        assert_eq!(
            should_proxy_url("https://api.github.com/repos", &all_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("https://8.8.8.8/", &all_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("https://bifrost.gw.postman.com/ws", &all_cfg),
            Ok(false)
        );
        assert_eq!(
            should_proxy_url("https://accounts.google.com/o/oauth2", &all_cfg),
            Ok(false)
        );

        // Disabled mode proxies nothing
        let disabled_cfg = ProxyConfig {
            mode: ProxyMode::Disabled,
            ..ProxyConfig::default()
        };
        assert_eq!(
            should_proxy_url("http://localhost:3000/test", &disabled_cfg),
            Ok(false)
        );

        // extra_proxy_hosts & bypass_hosts (bypass takes precedence)
        let custom_cfg = ProxyConfig {
            mode: ProxyMode::Localhost,
            extra_proxy_hosts: vec!["*.staging.example.com".to_string(), "api.corp.io".to_string()],
            bypass_hosts: vec!["*.localhost".to_string(), "skip.staging.example.com".to_string()],
            ..ProxyConfig::default()
        };
        assert_eq!(
            should_proxy_url("https://svc.staging.example.com/v1", &custom_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("https://api.corp.io/ping", &custom_cfg),
            Ok(true)
        );
        assert_eq!(
            should_proxy_url("https://skip.staging.example.com/v1", &custom_cfg),
            Ok(false)
        );
        assert_eq!(
            should_proxy_url("http://foo.localhost:3000", &custom_cfg),
            Ok(false)
        );
        // Postman domains cannot be overridden by extra_proxy_hosts
        let postman_override_cfg = ProxyConfig {
            mode: ProxyMode::Localhost,
            extra_proxy_hosts: vec!["*.postman.co".to_string()],
            ..ProxyConfig::default()
        };
        assert_eq!(
            should_proxy_url("https://web.postman.co/", &postman_override_cfg),
            Ok(false)
        );
    }

    #[test]
    fn should_proxy_url_rejects_invalid_and_non_http_urls() {
        let cfg = ProxyConfig::default();

        assert!(matches!(
            should_proxy_url("not-a-url", &cfg),
            Err(ProxyError::InvalidUrl(_))
        ));
        assert_eq!(
            should_proxy_url("ftp://localhost/file.txt", &cfg),
            Err(ProxyError::UnsupportedScheme("ftp".to_string()))
        );
        assert_eq!(
            should_proxy_url("javascript:alert(1)", &cfg),
            Err(ProxyError::UnsupportedScheme("javascript".to_string()))
        );
        assert_eq!(
            should_proxy_url("ws://localhost:8080/socket", &cfg),
            Err(ProxyError::UnsupportedScheme("ws".to_string()))
        );
    }
}
