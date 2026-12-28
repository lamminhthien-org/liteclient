use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::workspaces::check_workspace_push_output;
use super::*;

#[test]
fn selects_correct_installer_url_per_platform() {
    assert_eq!(
        installer_url_for("macos", "aarch64").unwrap(),
        "https://dl-cli.pstmn.io/install/osx_arm64.sh"
    );
    assert_eq!(
        installer_url_for("macos", "x86_64").unwrap(),
        "https://dl-cli.pstmn.io/install/osx_64.sh"
    );
    assert_eq!(
        installer_url_for("linux", "x86_64").unwrap(),
        "https://dl-cli.pstmn.io/install/linux64.sh"
    );
    assert_eq!(
        installer_url_for("windows", "x86_64").unwrap(),
        "https://dl-cli.pstmn.io/install/win64.ps1"
    );
    assert!(installer_url_for("freebsd", "x86_64").is_err());
}

#[test]
fn enriched_path_includes_standard_system_dirs() {
    let p = enriched_path();
    assert!(p.split(':').any(|e| e == "/usr/bin"));
    assert!(p.split(':').any(|e| e == "/usr/local/bin"));
}

#[test]
fn clears_login_section_from_postmanrc_and_preserves_other_keys() {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!("postmanrc-test-{nonce}.json"));
    fs::write(
        &path,
        r#"{"analytics":{"enabled":true},"updates":{"checked":1},"login":{"_profiles":{"default":{"apiKey":"secret"}}}}"#,
    )
    .unwrap();

    let removed = clear_postmanrc_login_at(&path).expect("clear login");
    assert!(removed);

    let after: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert!(after.get("login").is_none());
    assert_eq!(after["analytics"]["enabled"], true);
    assert_eq!(after["updates"]["checked"], 1);

    // Second call is idempotent
    assert!(!clear_postmanrc_login_at(&path).expect("idempotent clear"));

    let _ = fs::remove_file(&path);
}

#[test]
fn resolves_platform_specific_binary_candidates() {
    let unix = postman_binary_candidates(false, Some("/Users/dev"), None, None);
    assert!(unix.iter().any(|p| p.ends_with(".local/bin/postman")));
    assert!(unix
        .iter()
        .any(|p| p == Path::new("/opt/homebrew/bin/postman")));

    let win = postman_binary_candidates(
        true,
        None,
        Some("C:\\Users\\dev\\AppData\\Local"),
        Some("C:\\Users\\dev"),
    );
    assert!(win.iter().any(|p| {
        p.to_string_lossy().contains("Postman CLI")
            && p.to_string_lossy().ends_with("postman.exe")
    }));
    assert!(win.iter().any(|p| {
        p.to_string_lossy().contains("WindowsApps")
            && p.to_string_lossy().ends_with("postman.exe")
    }));
}

#[test]
fn parses_workspace_list_json() {
    let sample = r#"{
        "workspaces": [
            {
                "id": "035994b2-5c7c-4d2a-80d7-5ffa8fbca944",
                "name": "Demo workspace",
                "description": null,
                "visibilityStatus": "team",
                "isFavorite": false,
                "updatedAt": "2026-12-19T05:53:47.000Z"
            }
        ],
        "cursor": null
    }"#;

    let list = parse_workspaces_json(sample).expect("parse workspaces");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, "035994b2-5c7c-4d2a-80d7-5ffa8fbca944");
    assert_eq!(list[0].name, "Demo workspace");
    assert_eq!(list[0].visibility_status.as_deref(), Some("team"));
}

#[test]
fn parses_collection_list_json() {
    let sample = r#"[
        {
            "id": "18512833-36029738-bb16-4d08-8bfd-c0b04cffa6ef",
            "name": "New Collection",
            "type": "HTTP"
        }
    ]"#;

    let list = parse_collections_json(sample).expect("parse collections");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "New Collection");
    assert_eq!(list[0].collection_type.as_deref(), Some("HTTP"));
}

#[test]
fn parses_v3_collection_detail_with_folders_and_requests() {
    let sample = r#"{
        "id": "18512833-36029738-bb16-4d08-8bfd-c0b04cffa6ef",
        "name": "Demo API",
        "$kind": "collection",
        "items": [
            {
                "id": "folder-1",
                "name": "Users",
                "$kind": "folder",
                "items": [
                    {
                        "id": "req-1",
                        "name": "List Users",
                        "url": "https://jsonplaceholder.typicode.com/users",
                        "method": "GET",
                        "headers": [{"key": "Accept", "value": "application/json"}],
                        "$kind": "http-request"
                    }
                ]
            }
        ]
    }"#;

    let detail = parse_collection_detail_json(sample).expect("parse collection detail");
    assert_eq!(detail.name, "Demo API");
    assert_eq!(detail.items.len(), 1);
    assert_eq!(detail.items[0].kind, "folder");
    assert_eq!(detail.items[0].items.len(), 1);
    assert_eq!(detail.items[0].items[0].method.as_deref(), Some("GET"));
    assert_eq!(
        detail.items[0].items[0].url.as_deref(),
        Some("https://jsonplaceholder.typicode.com/users")
    );
}

#[test]
fn parses_whoami_json_authenticated_and_unauthenticated() {
    let auth_raw = r#"{
        "status": "authenticated",
        "username": "lamminhthien02012000@gmail.com",
        "userId": 18512833,
        "teamId": 8352937
    }"#;
    let (logged_in, username, status) = parse_whoami_json(auth_raw);
    assert!(logged_in);
    assert_eq!(username.as_deref(), Some("lamminhthien02012000@gmail.com"));
    assert_eq!(status.as_deref(), Some("authenticated"));

    let guest_raw = r#"{"status": "guest", "username": null}"#;
    let (guest_logged_in, guest_user, guest_status) = parse_whoami_json(guest_raw);
    assert!(!guest_logged_in);
    assert!(guest_user.is_none());
    assert_eq!(guest_status.as_deref(), Some("guest"));
}

#[test]
fn sanitizes_fs_names_and_parses_created_workspace() {
    assert_eq!(sanitize_fs_name("My / API: v1?"), "My - API- v1");
    assert_eq!(sanitize_fs_name("   ...  "), "untitled");

    let nested = r#"{"workspace":{"id":"ws-123","name":"Local Sync"}}"#;
    let (id, name) = parse_created_workspace_json(nested).expect("parse nested");
    assert_eq!(id, "ws-123");
    assert_eq!(name, "Local Sync");

    let flat = r#"{"id":"ws-456","name":"Flat WS"}"#;
    let (id2, name2) = parse_created_workspace_json(flat).expect("parse flat");
    assert_eq!(id2, "ws-456");
    assert_eq!(name2, "Flat WS");
}

#[test]
fn parses_cloud_environments_list_and_detail_json() {
    let list_raw = r#"[{"id":"env-1","name":"Staging"},{"id":"env-2","name":"Prod"}]"#;
    let envs = parse_environments_json(list_raw).expect("parse array");
    assert_eq!(envs.len(), 2);
    assert_eq!(envs[0].id, "env-1");
    assert_eq!(envs[0].name, "Staging");

    let wrapped_list = r#"{"environments":[{"id":"env-3","name":"Dev"}]}"#;
    let envs2 = parse_environments_json(wrapped_list).expect("parse wrapped");
    assert_eq!(envs2.len(), 1);
    assert_eq!(envs2[0].name, "Dev");

    let detail_raw = r#"{
        "id": "env-1",
        "name": "Staging",
        "values": [
            {"key": "HOST", "value": "https://stage.example.com", "enabled": true}
        ]
    }"#;
    let detail = parse_environment_detail_json(detail_raw).expect("parse detail");
    assert_eq!(detail.id, "env-1");
    assert_eq!(detail.name, "Staging");
    let vals = detail.values.expect("values present");
    assert_eq!(vals[0]["key"], "HOST");
    assert_eq!(vals[0]["value"], "https://stage.example.com");
}

#[test]
fn parses_json_with_trailing_cli_notice_and_detects_push_failures() {
    let with_notice = r#"[{"id":"c1","name":"Col 1"}]
Update available: 1.103.0"#;
    let cols =
        parse_collections_json(with_notice).expect("lenient parse should ignore trailing notice");
    assert_eq!(cols.len(), 1);
    assert_eq!(cols[0].id, "c1");

    let failed_push = r#"{"counts":{"updated":0,"failed":1,"blocked":0},"entities":[{"name":"Staging","result":"failed","error":"invalid schema"}]}"#;
    let err =
        check_workspace_push_output(failed_push).expect_err("should fail when counts.failed > 0");
    assert!(err.to_string().contains("Staging: invalid schema"));

    let ok_push = r#"{"counts":{"updated":1,"failed":0,"blocked":0},"entities":[{"name":"Staging","result":"updated"}]}"#;
    check_workspace_push_output(ok_push).expect("should succeed when counts.failed == 0");
}
