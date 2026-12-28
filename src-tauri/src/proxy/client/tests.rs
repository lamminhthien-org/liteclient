use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;

use super::mock_server::{simple_request, spawn_mock_server};
use super::*;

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
    let json: serde_json::Value = serde_json::from_slice(&decoded).expect("valid JSON response");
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
    let echoed: serde_json::Value = serde_json::from_slice(&decoded).expect("valid echoed JSON");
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
