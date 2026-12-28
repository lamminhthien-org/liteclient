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
