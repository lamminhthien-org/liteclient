//! Backend performance benchmark suite for LiteClient.
//!
//! Run in release mode to measure realistic CPU/memory/I/O performance:
//! ```bash
//! cargo test --manifest-path src-tauri/Cargo.toml --release --test perf_benchmark -- --nocapture
//! ```

use std::sync::Arc;
use std::time::{Duration, Instant};

use liteclient_lib::cli::{
    parse_collection_detail_json, write_update_collection_workspace_files, LocalSyncCollection,
    UpdateCollectionPayload,
};
use liteclient_lib::git_ops::{
    git_export_collections, git_import_collections, git_init_or_clone, git_status,
    GitCollectionFile,
};
use liteclient_lib::proxy::{ProxyConfig, ProxyEngine, ProxyMode, ProxyRequest};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Spawn a lightweight local HTTP server that always responds with `body` bytes.
async fn spawn_payload_server(body: Arc<Vec<u8>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind local test server");
    let addr = listener.local_addr().unwrap();

    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let body = Arc::clone(&body);
            tokio::spawn(async move {
                let mut req_buf = [0u8; 4096];
                let _ = socket.read(&mut req_buf).await;
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(header.as_bytes()).await;
                let _ = socket.write_all(&body).await;
                let _ = socket.shutdown().await;
            });
        }
    });

    format!("http://{addr}/data")
}

/// Build a valid JSON payload of approximately `target_bytes`.
fn make_json_payload(target_bytes: usize) -> Vec<u8> {
    let mut s = String::with_capacity(target_bytes + 256);
    s.push_str("{\"items\":[");
    let mut i = 0usize;
    while s.len() + 120 < target_bytes {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&format!(
            "{{\"id\":{i},\"name\":\"record_{i:06}\",\"payload\":\"abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz\"}}"
        ));
        i += 1;
    }
    s.push_str("]}");
    s.into_bytes()
}

#[test]
fn bench_proxy_large_payloads_2core_rt() {
    // Simulate a 2-core Intel MacBook Air (2017/2018) Tokio worker pool.
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    rt.block_on(async {
        let engine = ProxyEngine::new(ProxyConfig {
            mode: ProxyMode::All,
            ..ProxyConfig::default()
        });

        println!("\n=== [1] ProxyEngine Large Response Benchmark (2-worker Tokio RT) ===");
        println!(
            "{:<10} | {:>10} | {:>10} | {:>12} | {:>12}",
            "Payload", "Proxy ms", "IPC Ser ms", "B64 Size MB", "IPC JSON MB"
        );
        println!("{}", "-".repeat(66));

        for size_mb in [1usize, 10, 50] {
            let payload = Arc::new(make_json_payload(size_mb * 1024 * 1024));
            let url = spawn_payload_server(payload).await;

            let req = ProxyRequest {
                url,
                method: "GET".to_string(),
                headers: vec![],
                body_base64: None,
                timeout_ms: Some(30_000),
                follow_redirects: Some(true),
            };

            let t0 = Instant::now();
            let resp = engine.execute(req).await.expect("proxy execute");
            let proxy_ms = t0.elapsed().as_secs_f64() * 1000.0;

            // Simulate Tauri IPC JSON serialization of ProxyResponse
            let t1 = Instant::now();
            let ipc_json = serde_json::to_string(&resp).expect("serialize ProxyResponse");
            let ipc_ms = t1.elapsed().as_secs_f64() * 1000.0;

            let b64_mb = resp.body_base64.len() as f64 / (1024.0 * 1024.0);
            let ipc_mb = ipc_json.len() as f64 / (1024.0 * 1024.0);

            println!(
                "{:<10} | {:>10.2} | {:>10.2} | {:>12.2} | {:>12.2}",
                format!("{size_mb} MB"),
                proxy_ms,
                ipc_ms,
                b64_mb,
                ipc_mb
            );
            drop(ipc_json);
            drop(resp);
        }
    });
}

#[test]
fn bench_proxy_concurrency_and_event_loop_starvation() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    rt.block_on(async {
        let engine = Arc::new(ProxyEngine::new(ProxyConfig {
            mode: ProxyMode::All,
            ..ProxyConfig::default()
        }));

        let payload = Arc::new(make_json_payload(2 * 1024 * 1024)); // 2 MB each
        let url = spawn_payload_server(payload).await;

        let concurrency = 32usize;
        println!(
            "\n=== [2] Concurrency & Tokio Starvation ({concurrency} x 2MB = 64MB in-flight, 2 workers) ==="
        );

        // Background heartbeat task to measure Tokio worker starvation / scheduling jitter
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop);
        let heartbeat = tokio::spawn(async move {
            let mut max_lag_ms = 0.0f64;
            let mut ticks = 0u32;
            while !stop_clone.load(std::sync::atomic::Ordering::Relaxed) {
                let t = Instant::now();
                tokio::time::sleep(Duration::from_millis(10)).await;
                let lag = (t.elapsed().as_secs_f64() * 1000.0 - 10.0).max(0.0);
                if lag > max_lag_ms {
                    max_lag_ms = lag;
                }
                ticks += 1;
            }
            (ticks, max_lag_ms)
        });

        let t0 = Instant::now();
        let mut handles = Vec::with_capacity(concurrency);
        for _ in 0..concurrency {
            let eng = Arc::clone(&engine);
            let u = url.clone();
            handles.push(tokio::spawn(async move {
                let resp = eng
                    .execute(ProxyRequest {
                        url: u,
                        method: "GET".to_string(),
                        headers: vec![],
                        body_base64: None,
                        timeout_ms: Some(30_000),
                        follow_redirects: Some(true),
                    })
                    .await
                    .expect("concurrent proxy request");
                resp.body_base64.len()
            }));
        }

        let mut total_b64_bytes = 0usize;
        for h in handles {
            total_b64_bytes += h.await.unwrap();
        }
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let (ticks, max_lag_ms) = heartbeat.await.unwrap();

        println!(
            "Completed {concurrency} x 2MB requests in {elapsed_ms:.2} ms ({:.2} MB/s raw)",
            (concurrency * 2) as f64 / (elapsed_ms / 1000.0)
        );
        println!(
            "Total Base64 allocated: {:.2} MB | Heartbeat ticks: {ticks} | Max Tokio timer lag: {max_lag_ms:.2} ms",
            total_b64_bytes as f64 / (1024.0 * 1024.0)
        );
    });
}

#[test]
fn bench_cli_large_collection_parse_and_staging() {
    println!("\n=== [3] CLI Large Collection Parse & V3 Disk Staging (1,000 requests) ===");

    // Build a 1,000-request nested collection JSON (~10-12 MB)
    let mut items_json = Vec::with_capacity(20);
    for folder_idx in 0..20 {
        let mut children = Vec::with_capacity(50);
        for req_idx in 0..50 {
            let id = folder_idx * 50 + req_idx;
            children.push(serde_json::json!({
                "id": format!("req-{id}"),
                "name": format!("Request {id} - Fetch Customer Orders"),
                "type": "request",
                "method": "POST",
                "url": format!("https://api.example.com/v1/folders/{folder_idx}/orders/{id}?limit=100&expand=items"),
                "headers": [
                    {"key": "Content-Type", "value": "application/json"},
                    {"key": "Authorization", "value": "Bearer {{token}}"},
                    {"key": "X-Request-Id", "value": format!("trace-{id}")}
                ],
                "body": {
                    "mode": "raw",
                    "raw": format!("{{\"orderId\":{id},\"notes\":\"{}\"}}", "x".repeat(2048))
                },
                "examples": [
                    {
                        "name": "200 OK",
                        "code": 200,
                        "body": format!("{{\"status\":\"ok\",\"data\":\"{}\"}}", "y".repeat(4096))
                    }
                ]
            }));
        }
        items_json.push(serde_json::json!({
            "id": format!("folder-{folder_idx}"),
            "name": format!("Module Folder {folder_idx}"),
            "type": "folder",
            "items": children
        }));
    }

    let raw_collection_json = serde_json::json!({
        "id": "col-bench-1000",
        "name": "Enterprise 1000-Request Collection",
        "description": "Benchmark collection with 20 folders x 50 requests",
        "items": items_json
    })
    .to_string();

    let raw_mb = raw_collection_json.len() as f64 / (1024.0 * 1024.0);

    // 3a. Parse CollectionDetail
    let t0 = Instant::now();
    let detail = parse_collection_detail_json(&raw_collection_json).expect("parse collection");
    let parse_ms = t0.elapsed().as_secs_f64() * 1000.0;

    // 3b. V3 YAML staging to temp dir
    let staging_dir = std::env::temp_dir().join(format!(
        "liteclient-bench-stage-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&staging_dir);
    std::fs::create_dir_all(&staging_dir).unwrap();

    let local_col = LocalSyncCollection {
        name: detail.name.clone(),
        description: detail.description.clone(),
        items: detail.items,
        auth: None,
        variables: None,
    };

    let payload = UpdateCollectionPayload {
        workspace_id: "ws-bench".to_string(),
        collection_id: Some("col-bench-1000".to_string()),
        collection: local_col,
    };

    let t1 = Instant::now();
    write_update_collection_workspace_files(&staging_dir, &payload).expect("stage V3 files");
    let stage_ms = t1.elapsed().as_secs_f64() * 1000.0;

    // 3c. Cleanup temp dir
    let t2 = Instant::now();
    std::fs::remove_dir_all(&staging_dir).unwrap();
    let cleanup_ms = t2.elapsed().as_secs_f64() * 1000.0;

    println!(
        "Raw JSON: {raw_mb:.2} MB | Parse: {parse_ms:.2} ms | V3 Stage (1,000+ files): {stage_ms:.2} ms | Cleanup: {cleanup_ms:.2} ms"
    );
}

#[test]
fn bench_git_ops_bulk_collections() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    rt.block_on(async {
        println!("\n=== [4] Git Ops Bulk Export / Import / Status (50 collections x 500KB = 25MB) ===");
        let repo_dir = std::env::temp_dir().join(format!(
            "liteclient-bench-git-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&repo_dir);
        std::fs::create_dir_all(&repo_dir).unwrap();
        let repo_str = repo_dir.to_string_lossy().to_string();

        // Init git repo
        let t_init = Instant::now();
        let _ = git_init_or_clone(repo_str.clone(), None, None)
            .await
            .expect("git init");
        let init_ms = t_init.elapsed().as_secs_f64() * 1000.0;

        // Prepare 50 collections x 500 KB (~25 MB)
        let sample_payload = String::from_utf8(make_json_payload(500 * 1024)).unwrap();
        let files: Vec<GitCollectionFile> = (0..50)
            .map(|i| GitCollectionFile {
                filename: format!("service-{i:02}.postman_collection.json"),
                content: sample_payload.clone(),
            })
            .collect();

        // Export 25 MB
        let t_exp = Instant::now();
        let exported = git_export_collections(repo_str.clone(), files)
            .await
            .expect("git export");
        let export_ms = t_exp.elapsed().as_secs_f64() * 1000.0;

        // Import 25 MB + simulate Tauri IPC JSON serialization
        let t_imp = Instant::now();
        let imported = git_import_collections(repo_str.clone())
            .await
            .expect("git import");
        let import_ms = t_imp.elapsed().as_secs_f64() * 1000.0;

        let t_ipc = Instant::now();
        let ipc_json = serde_json::to_string(&imported).unwrap();
        let ipc_ms = t_ipc.elapsed().as_secs_f64() * 1000.0;

        // git_status (6 sequential git spawns)
        let t_status = Instant::now();
        let status = git_status(repo_str.clone()).await.expect("git status");
        let status_ms = t_status.elapsed().as_secs_f64() * 1000.0;

        println!(
            "git_init: {init_ms:.2} ms | export ({} files): {export_ms:.2} ms | import ({} files): {import_ms:.2} ms | IPC ser ({:.2} MB): {ipc_ms:.2} ms | git_status ({} changed): {status_ms:.2} ms",
            exported.len(),
            imported.len(),
            ipc_json.len() as f64 / (1024.0 * 1024.0),
            status.changed_files.len()
        );

        let _ = std::fs::remove_dir_all(&repo_dir);
    });
}
