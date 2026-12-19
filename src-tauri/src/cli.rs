use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use tokio::io::AsyncWriteExt;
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncCollection {
    pub name: String,
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncEnvironment {
    pub name: String,
    #[serde(default)]
    pub vars: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncPayload {
    pub workspace_name: String,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    #[serde(default)]
    pub collections: Vec<LocalSyncCollection>,
    #[serde(default)]
    pub environments: Vec<LocalSyncEnvironment>,
}

fn default_visibility() -> String {
    "personal".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub workspace_id: String,
    pub workspace_name: String,
    pub collections_synced: usize,
    pub environments_synced: usize,
    pub push_output: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliActionResult {
    pub status: CliStatus,
    pub output: Option<String>,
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
    run_postman_in_dir(args, None).await
}

async fn run_postman_in_dir(args: &[&str], dir: Option<&Path>) -> Result<String, CliError> {
    let bin = find_postman_binary().ok_or(CliError::BinaryNotFound)?;
    tracing::debug!(bin = %bin.display(), ?args, ?dir, "Executing postman CLI");

    let mut cmd = Command::new(&bin);
    cmd.args(args)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(cwd) = dir {
        cmd.current_dir(cwd);
    }

    let output = cmd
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

        let def_json = serde_json::json!({
            "$kind": "collection",
            "name": col.name,
        });
        fs::write(
            resources_dir.join("definition.yaml"),
            serde_json::to_string_pretty(&def_json).unwrap_or_default(),
        )
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write definition.yaml: {e}")))?;

        for (req_idx, item) in col.items.iter().enumerate() {
            let req_base = sanitize_fs_name(&item.name);
            let req_filename = format!("{req_base}-{req_idx}.request.yaml");
            let mut req_obj = serde_json::Map::new();
            req_obj.insert("$kind".to_string(), Value::String("http-request".to_string()));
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
                "$kind": "environment",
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
    let staging_dir = std::env::temp_dir().join(format!("postman-lightweight-sync-{nonce}"));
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

/// Returns an enriched PATH string so GUI-launched child processes can find system tools
/// (e.g. `/usr/bin/open`, `curl`, `tar`, `brew`) and user-local binaries (`~/.local/bin`).
pub fn enriched_path() -> String {
    let mut entries: Vec<String> = Vec::new();
    if let Ok(existing) = std::env::var("PATH") {
        for part in existing.split(':').filter(|s| !s.is_empty()) {
            entries.push(part.to_string());
        }
    }
    let mut extras = vec![
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
        "/usr/bin".to_string(),
        "/bin".to_string(),
        "/usr/sbin".to_string(),
        "/sbin".to_string(),
    ];
    if let Ok(home) = std::env::var("HOME") {
        extras.insert(0, format!("{home}/.local/bin"));
    }
    for extra in extras {
        if !entries.iter().any(|e| e == &extra) {
            entries.push(extra);
        }
    }
    entries.join(":")
}

/// Returns the official Postman CLI installer script URL for the given OS and CPU architecture.
pub fn installer_url_for(os: &str, arch: &str) -> Result<&'static str, CliError> {
    match (os, arch) {
        ("macos", "aarch64") => Ok("https://dl-cli.pstmn.io/install/osx_arm64.sh"),
        ("macos", "x86_64") => Ok("https://dl-cli.pstmn.io/install/osx_64.sh"),
        ("linux", "aarch64") => Ok("https://dl-cli.pstmn.io/install/linux_arm64.sh"),
        ("linux", "x86_64") => Ok("https://dl-cli.pstmn.io/install/linux64.sh"),
        ("windows", _) => Ok("https://dl-cli.pstmn.io/install/win64.ps1"),
        _ => Err(CliError::SpawnFailed(format!(
            "Automatic Postman CLI install is not supported on {os}/{arch}."
        ))),
    }
}

/// Downloads and runs the official Postman CLI installer non-interactively (no terminal needed).
/// On macOS/Linux, the official installer installs into `/usr/local/bin` if writable without sudo,
/// otherwise into `$HOME/.local/bin` automatically.
pub async fn install_postman_cli() -> Result<CliActionResult, CliError> {
    let url = installer_url_for(std::env::consts::OS, std::env::consts::ARCH)?;
    tracing::info!(url = %url, "Downloading official Postman CLI installer");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create HTTP client: {e}")))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to download installer: {e}")))?;

    if !resp.status().is_success() {
        return Err(CliError::SpawnFailed(format!(
            "Installer download failed with HTTP {}",
            resp.status()
        )));
    }

    let script = resp
        .text()
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to read installer script: {e}")))?;

    let output = if cfg!(target_os = "windows") {
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

        tokio::time::timeout(Duration::from_secs(180), cmd.output())
            .await
            .map_err(|_| {
                CliError::SpawnFailed("Postman CLI installation timed out after 3 minutes.".into())
            })?
            .map_err(|e| CliError::SpawnFailed(format!("Failed to run PowerShell installer: {e}")))?
    } else {
        let mut child = Command::new("/bin/sh")
            .arg("-s")
            .env("PATH", enriched_path())
            .env("POSTMAN_CLI_YES", "1")
            .env("POSTMAN_CLI_INSTALL_SOURCE", "postman_lightweight")
            .env("NO_COLOR", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| CliError::SpawnFailed(format!("Failed to start installer shell: {e}")))?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(script.as_bytes())
                .await
                .map_err(|e| CliError::SpawnFailed(format!("Failed to pipe installer script: {e}")))?;
            let _ = stdin.shutdown().await;
        }

        tokio::time::timeout(Duration::from_secs(180), child.wait_with_output())
            .await
            .map_err(|_| {
                CliError::SpawnFailed("Postman CLI installation timed out after 3 minutes.".into())
            })?
            .map_err(|e| CliError::SpawnFailed(format!("Failed to finish installer: {e}")))?
    };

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

    let status = get_cli_status().await;
    if !status.installed {
        return Err(CliError::SpawnFailed(
            "Installer finished, but the `postman` binary could not be located.".to_string(),
        ));
    }

    Ok(CliActionResult {
        status,
        output: if stdout.is_empty() { None } else { Some(stdout) },
    })
}

/// Triggers `postman login` which automatically opens the user's default browser
/// (Chrome, Safari, Firefox, Edge, etc.) to sign in to their Postman account.
pub async fn login_postman_cli() -> Result<CliActionResult, CliError> {
    let bin = find_postman_binary().ok_or(CliError::BinaryNotFound)?;
    tracing::info!(bin = %bin.display(), "Launching `postman login` browser sign-in flow");

    let mut cmd = Command::new(&bin);
    cmd.arg("login")
        .env("PATH", enriched_path())
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let child = cmd
        .spawn()
        .map_err(|err| CliError::SpawnFailed(err.to_string()))?;

    let output = tokio::time::timeout(Duration::from_secs(180), child.wait_with_output())
        .await
        .map_err(|_| {
            CliError::SpawnFailed(
                "Sign-in timed out after 3 minutes. Please complete login in your browser and try again."
                    .to_string(),
            )
        })?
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

    let status = get_cli_status().await;
    Ok(CliActionResult {
        status,
        output: if stdout.is_empty() { None } else { Some(stdout) },
    })
}

#[cfg(test)]
mod tests {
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
