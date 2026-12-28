use serde_json::Value;

use super::binary::run_postman;
use super::types::{CliError, WorkspaceListEnvelope, WorkspaceSummary};

pub(super) fn parse_json_lenient<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, CliError> {
    let trimmed = raw.trim();
    if let Ok(parsed) = serde_json::from_str::<T>(trimmed) {
        return Ok(parsed);
    }
    let start = trimmed
        .find(|c| c == '{' || c == '[')
        .ok_or_else(|| CliError::ParseFailed("No JSON payload found in CLI output".to_string()))?;
    let mut de = serde_json::Deserializer::from_str(&trimmed[start..]);
    T::deserialize(&mut de).map_err(|e| CliError::ParseFailed(e.to_string()))
}

pub(super) fn check_workspace_push_output(raw: &str) -> Result<(), CliError> {
    let Ok(val) = parse_json_lenient::<Value>(raw) else {
        return Ok(());
    };
    let failed = val
        .get("counts")
        .and_then(|c| c.get("failed"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let blocked = val
        .get("counts")
        .and_then(|c| c.get("blocked"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    if failed > 0 || blocked > 0 {
        let mut details: Vec<String> = Vec::new();
        if let Some(entities) = val.get("entities").and_then(|e| e.as_array()) {
            for ent in entities {
                let res = ent.get("result").and_then(|r| r.as_str()).unwrap_or("");
                if res == "failed" || res == "blocked" {
                    let name = ent.get("name").and_then(|n| n.as_str()).unwrap_or("entity");
                    let reason = ent
                        .get("error")
                        .or_else(|| ent.get("message"))
                        .or_else(|| ent.get("reason"))
                        .and_then(|m| m.as_str())
                        .unwrap_or(res);
                    details.push(format!("{name}: {reason}"));
                }
            }
        }
        let msg = if details.is_empty() {
            format!("Postman CLI push reported failed={failed}, blocked={blocked}")
        } else {
            format!("Postman CLI push failed: {}", details.join("; "))
        };
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: msg,
        });
    }
    Ok(())
}

pub fn parse_workspaces_json(raw: &str) -> Result<Vec<WorkspaceSummary>, CliError> {
    let envelope: WorkspaceListEnvelope = parse_json_lenient(raw)?;
    Ok(envelope.workspaces)
}

pub async fn list_workspaces() -> Result<Vec<WorkspaceSummary>, CliError> {
    let stdout = run_postman(&["workspace", "list", "--json"]).await?;
    parse_workspaces_json(&stdout)
}

pub fn sanitize_fs_name(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ' || c == '-');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn parse_created_workspace_json(raw: &str) -> Result<(String, String), CliError> {
    let val: Value =
        serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))?;
    let ws = val.get("workspace").unwrap_or(&val);
    let id = ws
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| CliError::ParseFailed("Missing workspace id in CLI response".to_string()))?;
    let name = ws
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("New Workspace")
        .to_string();
    Ok((id, name))
}
