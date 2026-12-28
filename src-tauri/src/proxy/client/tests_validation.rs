use crate::proxy::types::ProxyMode;

use super::mock_server::{simple_request, spawn_mock_server};
use super::*;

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
