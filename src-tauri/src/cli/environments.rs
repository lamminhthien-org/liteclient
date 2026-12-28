use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::binary::{run_postman, run_postman_in_dir};
use super::types::{
    CliError, EnvironmentDetail, EnvironmentSummary, UpdateEnvironmentPayload,
    UpdateEnvironmentResult,
};
use super::workspaces::{check_workspace_push_output, parse_json_lenient, sanitize_fs_name};

pub fn parse_environments_json(raw: &str) -> Result<Vec<EnvironmentSummary>, CliError> {
    if let Ok(list) = parse_json_lenient::<Vec<EnvironmentSummary>>(raw) {
        return Ok(list);
    }
    let val: Value = parse_json_lenient(raw)?;
    if let Some(arr) = val.get("environments") {
        return serde_json::from_value::<Vec<EnvironmentSummary>>(arr.clone())
            .map_err(|e| CliError::ParseFailed(e.to_string()));
    }
    Err(CliError::ParseFailed(
        "Unexpected environments JSON shape".to_string(),
    ))
}

pub fn parse_environment_detail_json(raw: &str) -> Result<EnvironmentDetail, CliError> {
    let val: Value = parse_json_lenient(raw)?;
    let target = val.get("environment").cloned().unwrap_or(val);
    serde_json::from_value::<EnvironmentDetail>(target)
        .map_err(|e| CliError::ParseFailed(e.to_string()))
}

pub async fn list_environments(workspace_id: &str) -> Result<Vec<EnvironmentSummary>, CliError> {
    let trimmed = workspace_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "workspaceId must not be empty".to_string(),
        });
    }
    let stdout = run_postman(&["environment", "list", "--workspace", trimmed, "--json"]).await?;
    parse_environments_json(&stdout)
}

pub async fn get_environment(environment_id: &str) -> Result<EnvironmentDetail, CliError> {
    let trimmed = environment_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "environmentId must not be empty".to_string(),
        });
    }
    let stdout = run_postman(&["environment", "get", trimmed, "--json"]).await?;
    parse_environment_detail_json(&stdout)
}

pub fn write_update_environment_workspace_files(
    dir: &Path,
    payload: &UpdateEnvironmentPayload,
) -> Result<(), CliError> {
    let env = &payload.environment;
    let envs_root = dir.join("postman").join("environments");
    fs::create_dir_all(&envs_root)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create environments dir: {e}")))?;

    let env_base = sanitize_fs_name(&env.name);
    let env_filename = format!("{env_base}.environment.yaml");

    let postman_meta_dir = dir.join(".postman");
    fs::create_dir_all(&postman_meta_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create .postman dir: {e}")))?;

    let mut resources_yaml = format!("workspace:\n  id: {}\n", payload.workspace_id.trim());
    if let Some(env_id) = payload
        .environment_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        resources_yaml.push_str("\ncloudResources:\n  environments:\n");
        let escaped_key = format!("../postman/environments/{env_filename}").replace('"', "\\\"");
        resources_yaml.push_str(&format!("    \"{escaped_key}\": {env_id}\n"));
    }
    fs::write(postman_meta_dir.join("resources.yaml"), resources_yaml).map_err(|e| {
        CliError::SpawnFailed(format!("Failed to write .postman/resources.yaml: {e}"))
    })?;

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
        envs_root.join(&env_filename),
        serde_json::to_string_pretty(&env_json).unwrap_or_default(),
    )
    .map_err(|e| CliError::SpawnFailed(format!("Failed to write environment file: {e}")))?;

    Ok(())
}

pub async fn update_environment(
    payload: UpdateEnvironmentPayload,
) -> Result<UpdateEnvironmentResult, CliError> {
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
    let staging_dir = std::env::temp_dir().join(format!("liteclient-env-update-{nonce}"));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;

    let result = async {
        write_update_environment_workspace_files(&staging_dir, &payload)?;
        let out = run_postman_in_dir(
            &["workspace", "push", "--yes", "--json"],
            Some(&staging_dir),
        )
        .await?;
        check_workspace_push_output(&out)?;

        Ok(UpdateEnvironmentResult {
            workspace_id: ws_id,
            environment_id: payload.environment_id.clone(),
            push_output: out,
        })
    }
    .await;

    let _ = fs::remove_dir_all(&staging_dir);
    result
}
