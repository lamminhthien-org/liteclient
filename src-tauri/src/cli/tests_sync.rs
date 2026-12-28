use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::*;

#[test]
fn writes_local_sync_workspace_files_to_staging_dir() {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("postman-lw-test-{nonce}"));
    fs::create_dir_all(&dir).unwrap();

    let mut vars = std::collections::BTreeMap::new();
    vars.insert("baseUrl".to_string(), "http://localhost:3000".to_string());

    let payload = LocalSyncPayload {
        workspace_name: "Synced Workspace".to_string(),
        visibility: "personal".to_string(),
        collections: vec![LocalSyncCollection {
            name: "Local API".to_string(),
            description: None,
            auth: None,
            variables: None,
            items: vec![CollectionItem {
                id: "local-req-1".to_string(),
                name: "Get Health".to_string(),
                kind: "http-request".to_string(),
                method: Some("GET".to_string()),
                url: Some("http://localhost:3000/health".to_string()),
                description: None,
                headers: None,
                query_params: None,
                body: None,
                auth: None,
                scripts: Some(serde_json::json!({ "postResponse": "pm.test('ok', () => {});" })),
                examples: None,
                items: vec![],
            }],
        }],
        environments: vec![LocalSyncEnvironment {
            name: "Local Dev".to_string(),
            vars,
        }],
    };

    write_local_sync_workspace_files(&dir, &payload).expect("write staging files");
    assert!(dir
        .join("postman/collections/Local API/.resources/definition.yaml")
        .is_file());
    assert!(dir
        .join("postman/collections/Local API/Get Health-0.request.yaml")
        .is_file());
    assert!(dir
        .join("postman/environments/Local Dev-0.environment.yaml")
        .is_file());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn writes_collection_variables_to_definition_yaml() {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("postman-lw-vars-test-{nonce}"));
    fs::create_dir_all(&dir).unwrap();

    let payload = LocalSyncPayload {
        workspace_name: "Vars WS".to_string(),
        visibility: "personal".to_string(),
        collections: vec![LocalSyncCollection {
            name: "OIP Breadcrumb".to_string(),
            description: None,
            auth: None,
            variables: Some(serde_json::json!({
                "HOST": "http://localhost:3000"
            })),
            items: vec![],
        }],
        environments: vec![],
    };

    write_local_sync_workspace_files(&dir, &payload).expect("write staging files");
    let def_text = fs::read_to_string(
        dir.join("postman/collections/OIP Breadcrumb/.resources/definition.yaml"),
    )
    .expect("read definition.yaml");
    let parsed: Value = serde_json::from_str(&def_text).expect("valid json");
    assert_eq!(parsed["variables"][0]["key"], "HOST");
    assert_eq!(parsed["variables"][0]["value"], "http://localhost:3000");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn writes_update_environment_workspace_files_to_staging_dir() {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("postman-lw-env-update-test-{nonce}"));
    fs::create_dir_all(&dir).unwrap();

    let mut vars = std::collections::BTreeMap::new();
    vars.insert(
        "BASE_URL".to_string(),
        "https://api.example.com".to_string(),
    );
    vars.insert("TOKEN".to_string(), "secret-123".to_string());

    let payload = UpdateEnvironmentPayload {
        workspace_id: "ws-123".to_string(),
        environment_id: Some("env-456".to_string()),
        environment: LocalSyncEnvironment {
            name: "Staging".to_string(),
            vars,
        },
    };

    write_update_environment_workspace_files(&dir, &payload).expect("write env staging files");

    let resources =
        fs::read_to_string(dir.join(".postman/resources.yaml")).expect("read resources.yaml");
    assert!(resources.contains("id: ws-123"));
    assert!(resources.contains("environments:"));
    assert!(resources.contains("\"../postman/environments/Staging.environment.yaml\": env-456"));

    let env_text = fs::read_to_string(dir.join("postman/environments/Staging.environment.yaml"))
        .expect("read environment yaml");
    let parsed: Value = serde_json::from_str(&env_text).expect("valid json");
    assert!(
        parsed.get("$kind").is_none(),
        "environment yaml must not include unrecognized $kind"
    );
    assert_eq!(parsed["name"], "Staging");
    let values = parsed["values"].as_array().expect("values array");
    assert_eq!(values.len(), 2);
    assert_eq!(values[0]["key"], "BASE_URL");
    assert_eq!(values[0]["value"], "https://api.example.com");
    assert_eq!(values[0]["enabled"], true);
    assert_eq!(values[1]["key"], "TOKEN");
    assert_eq!(values[1]["value"], "secret-123");

    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
#[ignore = "requires logged-in postman CLI with Demo workspace"]
async fn live_demo_workspace_roundtrip() {
    let status = get_cli_status().await;
    assert!(status.installed, "postman CLI must be installed");
    assert!(status.logged_in, "postman CLI must be logged in");
    assert!(status.username.is_some(), "username should be populated");

    let workspaces = list_workspaces().await.expect("list_workspaces");
    let demo = workspaces
        .iter()
        .find(|w| w.id == "035994b2-5c7c-4d2a-80d7-5ffa8fbca944")
        .expect("Demo workspace should be present");
    assert_eq!(demo.name, "Demo workspace");

    let collections = list_collections(&demo.id)
        .await
        .expect("list_collections for Demo workspace");
    assert!(
        !collections.is_empty(),
        "Demo workspace should have at least one collection"
    );

    let detail = get_collection(&collections[0].id)
        .await
        .expect("get_collection for first collection in Demo workspace");
    assert_eq!(detail.id, collections[0].id);
    assert_eq!(detail.name, collections[0].name);
}

#[tokio::test]
#[ignore = "requires logged-in postman CLI with Demo workspace"]
async fn live_demo_workspace_save_api_and_scripts_roundtrip() {
    let workspace_id = "035994b2-5c7c-4d2a-80d7-5ffa8fbca944";
    let collections = list_collections(workspace_id)
        .await
        .expect("list_collections for Demo workspace");
    assert!(
        !collections.is_empty(),
        "Demo workspace should have at least one collection"
    );

    let col_id = &collections[0].id;
    let original = get_collection(col_id)
        .await
        .expect("get_collection original");

    fn patch_first_request(
        items: &mut [CollectionItem],
        marker_url: &str,
        scripts: Value,
    ) -> Option<String> {
        for item in items.iter_mut() {
            if item.kind == "http-request" || item.url.is_some() {
                item.url = Some(marker_url.to_string());
                item.scripts = Some(scripts);
                return Some(item.name.clone());
            }
            if !item.items.is_empty() {
                if let Some(name) =
                    patch_first_request(&mut item.items, marker_url, scripts.clone())
                {
                    return Some(name);
                }
            }
        }
        None
    }

    fn find_request_by_name<'a>(
        items: &'a [CollectionItem],
        name: &str,
    ) -> Option<&'a CollectionItem> {
        for item in items {
            if item.name == name && (item.kind == "http-request" || item.url.is_some()) {
                return Some(item);
            }
            if !item.items.is_empty() {
                if let Some(found) = find_request_by_name(&item.items, name) {
                    return Some(found);
                }
            }
        }
        None
    }

    let mut modified_items = original.items.clone();
    let marker_url = "https://httpbin.org/get?e2e_save_verify=1";
    let test_scripts = serde_json::json!({
        "beforeRequest": "console.log('e2e before');",
        "afterResponse": "pm.test('e2e after', () => { pm.response.to.have.status(200); });"
    });
    let target_name = patch_first_request(&mut modified_items, marker_url, test_scripts)
        .expect("Demo workspace collection should have at least one HTTP request");

    let update_res = update_collection(UpdateCollectionPayload {
        workspace_id: workspace_id.to_string(),
        collection_id: Some(col_id.clone()),
        collection: LocalSyncCollection {
            name: original.name.clone(),
            description: original.description.clone(),
            auth: original.auth.clone(),
            variables: original.variables.clone(),
            items: modified_items,
        },
    })
    .await;

    let verify_result = match update_res {
        Ok(_) => {
            let reloaded = get_collection(col_id)
                .await
                .expect("get_collection after update");
            let saved_req = find_request_by_name(&reloaded.items, &target_name)
                .expect("saved request should exist after reload");
            eprintln!(
                "E2E reloaded request: url={:?}, scripts={:?}",
                saved_req.url, saved_req.scripts
            );
            Ok((saved_req.url.clone(), saved_req.scripts.clone()))
        }
        Err(e) => Err(e),
    };

    // Always restore original collection
    let _ = update_collection(UpdateCollectionPayload {
        workspace_id: workspace_id.to_string(),
        collection_id: Some(col_id.clone()),
        collection: LocalSyncCollection {
            name: original.name.clone(),
            description: original.description.clone(),
            auth: original.auth.clone(),
            variables: original.variables.clone(),
            items: original.items.clone(),
        },
    })
    .await;

    let (saved_url, saved_scripts) = verify_result.expect("update_collection should succeed");
    assert_eq!(
        saved_url.as_deref(),
        Some(marker_url),
        "URL change must persist to Postman Cloud"
    );
    assert!(
        saved_scripts.is_some(),
        "Scripts must persist to Postman Cloud"
    );
}
