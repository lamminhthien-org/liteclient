use std::path::PathBuf;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use tokio::process::Command;

#[derive(Debug, Error)]
pub enum CliError {
    #[error("Postman CLI binary not found. Install it or set POSTMAN_CLI_PATH.")]
    BinaryNotFound,
    #[error("Failed to execute postman CLI: {0}")]
    SpawnFailed(String),
    #[error("Postman CLI exited with status {status}: {stderr}")]
    CommandFailed { status: i32, stderr: String },
    #[error("Failed to parse Postman CLI JSON output: {0}")]
    ParseFailed(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub username: Option<String>,
    pub auth_status: Option<String>,
    pub auth_error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WhoamiJson {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    username: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub visibility_status: Option<String>,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WorkspaceListEnvelope {
    #[serde(default)]
    workspaces: Vec<WorkspaceSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionSummary {
    pub id: String,
    pub name: String,
    #[serde(rename = "type", default)]
    pub collection_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "$kind", default)]
    pub kind: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub description: Option<Value>,
    #[serde(default)]
    pub headers: Option<Value>,
    #[serde(default)]
    pub query_params: Option<Value>,
    #[serde(default)]
    pub body: Option<Value>,
    #[serde(default)]
    pub auth: Option<Value>,
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionDetail {
    pub id: String,
    pub name: String,
    #[serde(rename = "$kind", default)]
    pub kind: String,
    #[serde(default)]
    pub description: Option<Value>,
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

/// Resolves the `postman` CLI executable path.
pub fn find_postman_binary() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("POSTMAN_CLI_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    // Check common install paths first so GUI launches (which may have a minimal PATH) still work.
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("/opt/homebrew/bin/postman"),
        PathBuf::from("/usr/local/bin/postman"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(&home).join(".local/bin/postman"));
        candidates.push(PathBuf::from(&home).join(".postman-cli/postman"));
    }

    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }

    // Fall back to PATH lookup via `which` semantics.
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("postman");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

async fn run_postman(args: &[&str]) -> Result<String, CliError> {
    let bin = find_postman_binary().ok_or(CliError::BinaryNotFound)?;
    tracing::debug!(bin = %bin.display(), ?args, "Executing postman CLI");

    let output = Command::new(&bin)
        .args(args)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|err| CliError::SpawnFailed(err.to_string()))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let code = output.status.code().unwrap_or(-1);
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(CliError::CommandFailed {
            status: code,
            stderr: msg,
        });
    }

    Ok(stdout)
}

pub fn parse_whoami_json(raw: &str) -> (bool, Option<String>, Option<String>) {
    if let Ok(parsed) = serde_json::from_str::<WhoamiJson>(raw) {
        let status = parsed.status.clone();
        let logged_in = matches!(
            status.as_deref().map(|s| s.to_ascii_lowercase()).as_deref(),
            Some("authenticated")
        );
        return (logged_in, parsed.username, status);
    }

    let first_line = raw.lines().next().unwrap_or("").trim().to_string();
    let lower = first_line.to_ascii_lowercase();
    let logged_in = lower.contains("logged in");
    (
        logged_in,
        if first_line.is_empty() {
            None
        } else {
            Some(first_line)
        },
        if logged_in {
            Some("authenticated".to_string())
        } else {
            Some("unauthenticated".to_string())
        },
    )
}

pub async fn get_cli_status() -> CliStatus {
    let Some(bin) = find_postman_binary() else {
        return CliStatus {
            installed: false,
            binary_path: None,
            version: None,
            logged_in: false,
            username: None,
            auth_status: None,
            auth_error: None,
        };
    };

    let version = run_postman(&["--version"]).await.ok();
    match run_postman(&["whoami", "--json"]).await {
        Ok(stdout) => {
            let (logged_in, username, auth_status) = parse_whoami_json(&stdout);
            CliStatus {
                installed: true,
                binary_path: Some(bin.display().to_string()),
                version,
                logged_in,
                username,
                auth_status,
                auth_error: None,
            }
        }
        Err(err) => CliStatus {
            installed: true,
            binary_path: Some(bin.display().to_string()),
            version,
            logged_in: false,
            username: None,
            auth_status: Some("unauthenticated".to_string()),
            auth_error: Some(err.to_string()),
        },
    }
}

pub fn parse_workspaces_json(raw: &str) -> Result<Vec<WorkspaceSummary>, CliError> {
    let envelope: WorkspaceListEnvelope =
        serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))?;
    Ok(envelope.workspaces)
}

pub fn parse_collections_json(raw: &str) -> Result<Vec<CollectionSummary>, CliError> {
    serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))
}

pub fn parse_collection_detail_json(raw: &str) -> Result<CollectionDetail, CliError> {
    serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))
}

pub async fn list_workspaces() -> Result<Vec<WorkspaceSummary>, CliError> {
    let stdout = run_postman(&["workspace", "list", "--json"]).await?;
    parse_workspaces_json(&stdout)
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
