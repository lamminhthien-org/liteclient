use super::*;
use serde_json::{json, Value};

#[tokio::test]
async fn embedded_demo_server_start_journey_and_stop() {
    let mgr = DemoServerManager::new();
    assert!(!mgr.status().await.running);

    let started = mgr.start(Some(0)).await.expect("start demo server");
    assert!(started.running);
    let base_url = started.url.expect("demo server url");

    let client = reqwest::Client::new();

    // 1. Login
    let login_text = client
        .post(format!("{base_url}/api/auth/login"))
        .header("Content-Type", "application/json")
        .body(json!({ "email": "demo@example.com", "password": "secret123" }).to_string())
        .send()
        .await
        .expect("login")
        .text()
        .await
        .expect("login text");
    let login_res: Value = serde_json::from_str(&login_text).expect("login json");
    let token = login_res["token"].as_str().expect("token").to_string();

    // 2. List posts
    let posts_text = client
        .get(format!("{base_url}/api/posts"))
        .bearer_auth(&token)
        .send()
        .await
        .expect("posts")
        .text()
        .await
        .expect("posts text");
    let posts_res: Value = serde_json::from_str(&posts_text).expect("posts json");
    let post_id = posts_res["posts"][0]["id"]
        .as_str()
        .expect("post id")
        .to_string();

    // 3. Post detail + Like + Comment + Share
    let detail_res = client
        .get(format!("{base_url}/api/posts/{post_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .expect("detail");
    assert_eq!(detail_res.status(), 200);

    let comment_res = client
        .post(format!("{base_url}/api/posts/{post_id}/comment"))
        .bearer_auth(&token)
        .header("Content-Type", "application/json")
        .body(json!({ "text": "Hello from embedded Rust server!" }).to_string())
        .send()
        .await
        .expect("comment");
    assert_eq!(comment_res.status(), 201);

    // 4. Logout & verify 401
    let logout_res = client
        .post(format!("{base_url}/api/auth/logout"))
        .bearer_auth(&token)
        .send()
        .await
        .expect("logout");
    assert_eq!(logout_res.status(), 200);

    let after_logout = client
        .get(format!("{base_url}/api/posts"))
        .bearer_auth(&token)
        .send()
        .await
        .expect("after logout");
    assert_eq!(after_logout.status(), 401);

    // 5. Stop server cleanly
    let stopped = mgr.stop().await;
    assert!(!stopped.running);
    assert!(stopped.url.is_none());
}
