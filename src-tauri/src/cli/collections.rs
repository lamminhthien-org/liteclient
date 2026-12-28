use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::binary::{run_postman, run_postman_in_dir};
use super::sync::normalize_scripts_for_v3_yaml;
use super::types::{
    CliError, CollectionDetail, CollectionItem, CollectionSummary, UpdateCollectionPayload,
    UpdateCollectionResult,
};
use super::workspaces::{check_workspace_push_output, parse_json_lenient, sanitize_fs_name};

pub fn parse_collections_json(raw: &str) -> Result<Vec<CollectionSummary>, CliError> {
    parse_json_lenient(raw)
}

pub fn parse_collection_detail_json(raw: &str) -> Result<CollectionDetail, CliError> {
    parse_json_lenient(raw)
}

pub async fn list_collections(workspace_id: &str) -> Result<Vec<CollectionSummary>, CliError> {
    let trimmed = workspace_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "workspaceId must not be empty".to_string(),
        });
    }
    let stdout = run_postman(&["collection", "list", "--workspace", trimmed, "--json"]).await?;
    parse_collections_json(&stdout)
}

pub async fn get_collection(collection_id: &str) -> Result<CollectionDetail, CliError> {
    let trimmed = collection_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "collectionId must not be empty".to_string(),
        });
    }
    let stdout = run_postman(&["collection", "get", trimmed, "--json"]).await?;
    parse_collection_detail_json(&stdout)
}

fn write_collection_items_recursive(
    parent_dir: &Path,
    items: &[CollectionItem],
) -> Result<(), CliError> {
    for (idx, item) in items.iter().enumerate() {
        let is_folder = item.kind == "folder"
            || item.kind == "collection"
            || (!item.items.is_empty() && item.method.is_none() && item.url.is_none());

        if is_folder {
            let folder_base = sanitize_fs_name(&item.name);
            let folder_dir = parent_dir.join(format!("{folder_base}-{idx}"));
            let resources_dir = folder_dir.join(".resources");
            fs::create_dir_all(&resources_dir)
                .map_err(|e| CliError::SpawnFailed(format!("Failed to create folder dir: {e}")))?;

            let mut def_obj = serde_json::Map::new();
            def_obj.insert("$kind".to_string(), Value::String("collection".to_string()));
            def_obj.insert("name".to_string(), Value::String(item.name.clone()));
            def_obj.insert("order".to_string(), Value::Number(((idx + 1) * 1000).into()));
            if let Some(desc) = &item.description {
                if !desc.is_null() {
                    def_obj.insert("description".to_string(), desc.clone());
                }
            }
            if let Some(auth) = &item.auth {
                if !auth.is_null() {
                    def_obj.insert("auth".to_string(), auth.clone());
                }
            }
            if let Some(scripts) = &item.scripts {
                if let Some(norm) = normalize_scripts_for_v3_yaml(scripts) {
                    def_obj.insert("scripts".to_string(), norm);
                }
            }
            fs::write(
                resources_dir.join("definition.yaml"),
                serde_json::to_string_pretty(&Value::Object(def_obj)).unwrap_or_default(),
            )
            .map_err(|e| {
                CliError::SpawnFailed(format!("Failed to write folder definition.yaml: {e}"))
            })?;

            write_collection_items_recursive(&folder_dir, &item.items)?;
        } else {
            let req_base = sanitize_fs_name(&item.name);
            let req_filename = format!("{req_base}-{idx}.request.yaml");
            let mut req_obj = serde_json::Map::new();
            req_obj.insert(
                "$kind".to_string(),
                Value::String("http-request".to_string()),
            );
            req_obj.insert("name".to_string(), Value::String(item.name.clone()));
            req_obj.insert("order".to_string(), Value::Number(((idx + 1) * 1000).into()));
            req_obj.insert(
                "method".to_string(),
                Value::String(item.method.clone().unwrap_or_else(|| "GET".to_string())),
            );
            req_obj.insert(
                "url".to_string(),
                Value::String(item.url.clone().unwrap_or_default()),
            );
            if let Some(headers) = &item.headers {
                req_obj.insert("headers".to_string(), headers.clone());
            }
            if let Some(query_params) = &item.query_params {
                req_obj.insert("queryParams".to_string(), query_params.clone());
            }
            if let Some(body) = &item.body {
                req_obj.insert("body".to_string(), body.clone());
            }
            if let Some(description) = &item.description {
                if !description.is_null() {
                    req_obj.insert("description".to_string(), description.clone());
                }
            }
            if let Some(auth) = &item.auth {
                if !auth.is_null() {
                    req_obj.insert("auth".to_string(), auth.clone());
                }
            }
            if let Some(scripts) = &item.scripts {
                if let Some(norm) = normalize_scripts_for_v3_yaml(scripts) {
                    req_obj.insert("scripts".to_string(), norm);
                } else {
                    req_obj.insert("scripts".to_string(), Value::Array(Vec::new()));
                }
            } else {
                req_obj.insert("scripts".to_string(), Value::Array(Vec::new()));
            }
            if let Some(examples) = &item.examples {
                if !examples.is_null() {
                    req_obj.insert("examples".to_string(), examples.clone());
                }
            }

            fs::write(
                parent_dir.join(req_filename),
                serde_json::to_string_pretty(&Value::Object(req_obj)).unwrap_or_default(),
            )
            .map_err(|e| CliError::SpawnFailed(format!("Failed to write request file: {e}")))?;
        }
    }
    Ok(())
}

pub fn write_update_collection_workspace_files(
    dir: &Path,
    payload: &UpdateCollectionPayload,
) -> Result<(), CliError> {
    let col = &payload.collection;
    let col_dir_name = sanitize_fs_name(&col.name);
    let col_dir = dir.join("postman").join("collections").join(&col_dir_name);
    let resources_dir = col_dir.join(".resources");
    fs::create_dir_all(&resources_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create collection dir: {e}")))?;

    let postman_meta_dir = dir.join(".postman");
    fs::create_dir_all(&postman_meta_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create .postman dir: {e}")))?;

    let mut resources_yaml = format!("workspace:\n  id: {}\n", payload.workspace_id.trim());
    if let Some(col_id) = payload
        .collection_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        resources_yaml.push_str("\ncloudResources:\n  collections:\n");
        let escaped_key = format!("../postman/collections/{col_dir_name}").replace('"', "\\\"");
        resources_yaml.push_str(&format!("    \"{escaped_key}\": {col_id}\n"));
    }
    fs::write(postman_meta_dir.join("resources.yaml"), resources_yaml).map_err(|e| {
        CliError::SpawnFailed(format!("Failed to write .postman/resources.yaml: {e}"))
    })?;

    let mut def_obj = serde_json::Map::new();
    def_obj.insert("$kind".to_string(), Value::String("collection".to_string()));
    def_obj.insert("name".to_string(), Value::String(col.name.clone()));
    if let Some(desc) = &col.description {
        if !desc.is_null() {
            def_obj.insert("description".to_string(), desc.clone());
        }
    }
    if let Some(auth) = &col.auth {
        if !auth.is_null() {
            def_obj.insert("auth".to_string(), auth.clone());
        }
    }
    if let Some(vars) = &col.variables {
        if !vars.is_null() {
            let normalized_vars = match vars {
                Value::Array(arr) => Value::Array(arr.clone()),
                Value::Object(map) => {
                    let list: Vec<Value> = map
                        .iter()
                        .map(|(k, v)| {
                            serde_json::json!({
                                "key": k,
                                "value": v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()),
                            })
                        })
                        .collect();
                    Value::Array(list)
                }
                other => other.clone(),
            };
            if let Value::Array(arr) = &normalized_vars {
                if !arr.is_empty() {
                    def_obj.insert("variables".to_string(), normalized_vars);
                }
            }
        }
    }
    fs::write(
        resources_dir.join("definition.yaml"),
        serde_json::to_string_pretty(&Value::Object(def_obj)).unwrap_or_default(),
    )
    .map_err(|e| CliError::SpawnFailed(format!("Failed to write definition.yaml: {e}")))?;

    write_collection_items_recursive(&col_dir, &col.items)?;
    Ok(())
}

pub async fn delete_collection(collection_id: &str) -> Result<String, CliError> {
    let trimmed = collection_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "collectionId must not be empty".to_string(),
        });
    }
    run_postman(&["collection", "delete", trimmed, "--yes", "--json"]).await
}

pub async fn update_collection(
    payload: UpdateCollectionPayload,
) -> Result<UpdateCollectionResult, CliError> {
    let ws_id = payload.workspace_id.trim().to_string();
    if ws_id.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "workspaceId must not be empty".to_string(),
        });
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let staging_dir = std::env::temp_dir().join(format!("liteclient-update-{nonce}"));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;

    let result = async {
        write_update_collection_workspace_files(&staging_dir, &payload)?;
        let out = run_postman_in_dir(
            &["workspace", "push", "--yes", "--json"],
            Some(&staging_dir),
        )
        .await?;
        check_workspace_push_output(&out)?;

        Ok(UpdateCollectionResult {
            workspace_id: ws_id,
            collection_id: payload.collection_id.clone(),
            push_output: out,
        })
    }
    .await;

    let _ = fs::remove_dir_all(&staging_dir);
    result
}
