use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::binary::{run_postman, run_postman_in_dir};
use super::types::{CliError, LocalSyncPayload, SyncResult};
use super::workspaces::{parse_created_workspace_json, sanitize_fs_name};

pub(super) fn normalize_scripts_for_v3_yaml(scripts: &Value) -> Option<Value> {
    if scripts.is_null() {
        return None;
    }
    let mut out: Vec<Value> = Vec::new();
    let push_script = |out: &mut Vec<Value>, kind: &str, code: &str, lang: Option<&str>| {
        let trimmed = code.trim();
        if trimmed.is_empty() {
            return;
        }
        let normalized_type = match kind {
            "beforeRequest" | "preRequest" | "prerequest" => "beforeRequest",
            "afterResponse" | "postResponse" | "test" => "afterResponse",
            other => other,
        };
        out.push(serde_json::json!({
            "type": normalized_type,
            "code": code,
            "language": lang.unwrap_or("text/javascript"),
        }));
    };

    if let Some(arr) = scripts.as_array() {
        for entry in arr {
            if let Some(obj) = entry.as_object() {
                let kind = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
                let code = obj.get("code").and_then(|v| v.as_str()).unwrap_or("");
                let lang = obj.get("language").and_then(|v| v.as_str());
                if !kind.is_empty() {
                    push_script(&mut out, kind, code, lang);
                }
            }
        }
    } else if let Some(obj) = scripts.as_object() {
        for (k, v) in obj {
            if let Some(code) = v.as_str() {
                push_script(&mut out, k, code, None);
            } else if let Some(sub) = v.as_object() {
                let code = sub.get("code").and_then(|c| c.as_str()).unwrap_or("");
                let lang = sub.get("language").and_then(|l| l.as_str());
                push_script(&mut out, k, code, lang);
            }
        }
    }

    if out.is_empty() {
        None
    } else {
        Some(Value::Array(out))
    }
}

pub fn write_local_sync_workspace_files(
    dir: &Path,
    payload: &LocalSyncPayload,
) -> Result<(), CliError> {
    let collections_root = dir.join("postman").join("collections");
    if !payload.collections.is_empty() {
        fs::create_dir_all(&collections_root)
            .map_err(|e| CliError::SpawnFailed(format!("Failed to create collections dir: {e}")))?;
    }

    for (col_idx, col) in payload.collections.iter().enumerate() {
        let base_name = sanitize_fs_name(&col.name);
        let col_dir = collections_root.join(if col_idx == 0 {
            base_name.clone()
        } else {
            format!("{base_name}-{col_idx}")
        });
        let resources_dir = col_dir.join(".resources");
        fs::create_dir_all(&resources_dir)
            .map_err(|e| CliError::SpawnFailed(format!("Failed to create collection dir: {e}")))?;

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
        let def_json = Value::Object(def_obj);
        fs::write(
            resources_dir.join("definition.yaml"),
            serde_json::to_string_pretty(&def_json).unwrap_or_default(),
        )
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write definition.yaml: {e}")))?;

        for (req_idx, item) in col.items.iter().enumerate() {
            let req_base = sanitize_fs_name(&item.name);
            let req_filename = format!("{req_base}-{req_idx}.request.yaml");
            let mut req_obj = serde_json::Map::new();
            req_obj.insert(
                "$kind".to_string(),
                Value::String("http-request".to_string()),
            );
            req_obj.insert("name".to_string(), Value::String(item.name.clone()));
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
                col_dir.join(req_filename),
                serde_json::to_string_pretty(&Value::Object(req_obj)).unwrap_or_default(),
            )
            .map_err(|e| CliError::SpawnFailed(format!("Failed to write request file: {e}")))?;
        }
    }

    if !payload.environments.is_empty() {
        let envs_root = dir.join("postman").join("environments");
        fs::create_dir_all(&envs_root)
            .map_err(|e| CliError::SpawnFailed(format!("Failed to create environments dir: {e}")))?;

        for (env_idx, env) in payload.environments.iter().enumerate() {
            let env_base = sanitize_fs_name(&env.name);
            let env_filename = format!("{env_base}-{env_idx}.environment.yaml");
            let values: Vec<Value> = env
                .vars
                .iter()
                .map(|(k, v)| {
                    serde_json::json!({
                        "key": k,
                        "value": v,
                        "enabled": true
                    })
                })
                .collect();
            let env_json = serde_json::json!({
                "name": env.name,
                "values": values
            });
            fs::write(
                envs_root.join(env_filename),
                serde_json::to_string_pretty(&env_json).unwrap_or_default(),
            )
            .map_err(|e| CliError::SpawnFailed(format!("Failed to write environment file: {e}")))?;
        }
    }

    Ok(())
}

pub async fn sync_local_to_new_workspace(
    payload: LocalSyncPayload,
) -> Result<SyncResult, CliError> {
    let ws_name = payload.workspace_name.trim();
    if ws_name.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "Workspace name must not be empty".to_string(),
        });
    }

    let visibility = match payload.visibility.trim().to_ascii_lowercase().as_str() {
        "personal" | "private" | "team" | "public" | "partner" => {
            payload.visibility.trim().to_ascii_lowercase()
        }
        _ => "personal".to_string(),
    };

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let staging_dir = std::env::temp_dir().join(format!("liteclient-sync-{nonce}"));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;

    let result = async {
        let staging_str = staging_dir.to_string_lossy().to_string();
        let create_out = run_postman(&[
            "workspace",
            "create",
            "--visibility",
            &visibility,
            "--name",
            ws_name,
            "--path",
            &staging_str,
            "--json",
        ])
        .await?;

        let (workspace_id, created_name) = parse_created_workspace_json(&create_out)?;

        let has_entities = !payload.collections.is_empty() || !payload.environments.is_empty();
        let mut push_output = None;

        if has_entities {
            write_local_sync_workspace_files(&staging_dir, &payload)?;
            let out = run_postman_in_dir(
                &["workspace", "push", "--yes", "--json"],
                Some(&staging_dir),
            )
            .await?;
            push_output = Some(out);
        }

        Ok(SyncResult {
            workspace_id,
            workspace_name: created_name,
            collections_synced: payload.collections.len(),
            environments_synced: payload.environments.len(),
            push_output,
        })
    }
    .await;

    let _ = fs::remove_dir_all(&staging_dir);
    result
}
