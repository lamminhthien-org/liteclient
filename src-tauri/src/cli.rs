//! Postman CLI wrapper for workspace, collection, environment, and auth operations.
//!
//! Locates and invokes the `postman` CLI binary across macOS, Linux, and Windows,
//! parses its JSON outputs into strongly typed IPC payloads, and stages temporary
//! Postman v3 workspace directories when pushing local collections or environments
//! to Postman Cloud.
//!
//! # Capabilities
//! - **Binary Discovery & Lifecycle**: [`find_postman_binary`], [`get_cli_status`],
//!   [`install_postman_cli`], [`update_postman_cli`], [`login_postman_cli`], and
//!   [`logout_postman_cli`].
//! - **Workspaces & Collections**: [`list_workspaces`], [`list_collections`],
//!   [`get_collection`], [`update_collection`], [`delete_collection`], and
//!   [`sync_local_to_new_workspace`].
//! - **Environments**: [`list_environments`], [`get_environment`], and
//!   [`update_environment`].

use std::fs;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// Errors returned when discovering, invoking, or parsing output from the `postman` CLI.
#[derive(Debug, Error)]
pub enum CliError {
    /// The `postman` binary could not be found in standard install paths or `PATH`.
    #[error("Postman CLI binary not found. Install it or set POSTMAN_CLI_PATH.")]
    BinaryNotFound,
    /// Spawning the CLI process or staging temporary files failed.
    #[error("Failed to execute postman CLI: {0}")]
    SpawnFailed(String),
    /// The CLI subprocess exceeded its timeout (in seconds).
    #[error("Postman CLI timed out after {0}s")]
    TimedOut(u64),
    /// The CLI exited with a non-zero status code.
    #[error("Postman CLI exited with status {status}: {stderr}")]
    CommandFailed {
        /// Process exit code (or `-1` if terminated by signal).
        status: i32,
        /// Captured stderr (or stdout fallback) describing the failure.
        stderr: String,
    },
    /// The CLI's stdout could not be deserialized as expected JSON.
    #[error("Failed to parse Postman CLI JSON output: {0}")]
    ParseFailed(String),
}

/// Snapshot of local Postman CLI installation and authentication status.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    /// `true` if a `postman` executable was located on disk.
    pub installed: bool,
    /// Resolved path to the `postman` binary, if installed.
    pub binary_path: Option<String>,
    /// Output of `postman --version`, if available.
    pub version: Option<String>,
    /// `true` if `postman whoami --json` reports an authenticated session.
    pub logged_in: bool,
    /// Authenticated Postman username, if logged in.
    pub username: Option<String>,
    /// Raw authentication status string (e.g. `"authenticated"` or `"unauthenticated"`).
    pub auth_status: Option<String>,
    /// Error message from `postman whoami` when authentication check failed.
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

/// Summary metadata for a Postman workspace returned by `postman workspace list --json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummary {
    /// Unique Postman workspace ID.
    pub id: String,
    /// Human-readable workspace name.
    pub name: String,
    /// Optional workspace description.
    #[serde(default)]
    pub description: Option<String>,
    /// Visibility tier (e.g. `"personal"`, `"team"`, `"public"`).
    #[serde(default)]
    pub visibility_status: Option<String>,
    /// Whether the workspace is starred by the current user.
    #[serde(default)]
    pub is_favorite: bool,
    /// ISO-8601 last-updated timestamp, if provided.
    #[serde(default)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WorkspaceListEnvelope {
    #[serde(default)]
    workspaces: Vec<WorkspaceSummary>,
}

/// Summary entry for a collection returned by `postman collection list --json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionSummary {
    /// Unique Postman collection ID.
    pub id: String,
    /// Collection display name.
    pub name: String,
    /// Optional collection type tag reported by the CLI.
    #[serde(rename = "type", default)]
    pub collection_type: Option<String>,
}

/// Recursive node representing either a folder or an HTTP request inside a Postman collection.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionItem {
    /// Unique item identifier (may be empty for newly created local items).
    #[serde(default)]
    pub id: String,
    /// Display name of the folder or request.
    #[serde(default)]
    pub name: String,
    /// Postman v3 `$kind` discriminator (e.g. `"http-request"`, `"folder"`, `"collection"`).
    #[serde(rename = "$kind", default)]
    pub kind: String,
    /// HTTP method for request items (e.g. `"GET"`, `"POST"`).
    #[serde(default)]
    pub method: Option<String>,
    /// Target URL template for request items.
    #[serde(default)]
    pub url: Option<String>,
    /// Optional Markdown/JSON description.
    #[serde(default)]
    pub description: Option<Value>,
    /// Request headers definition.
    #[serde(default)]
    pub headers: Option<Value>,
    /// Query parameters definition.
    #[serde(default)]
    pub query_params: Option<Value>,
    /// Request body definition.
    #[serde(default)]
    pub body: Option<Value>,
    /// Request or folder-level authentication configuration.
    #[serde(default)]
    pub auth: Option<Value>,
    /// Pre-request and post-response test scripts.
    #[serde(default)]
    pub scripts: Option<Value>,
    /// Saved example responses (aliased from `"response"` in v2 schemas).
    #[serde(default, alias = "response")]
    pub examples: Option<Value>,
    /// Nested child items when this node is a folder.
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

/// Full Postman collection definition returned by `postman collection get <id> --json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionDetail {
    /// Unique collection ID.
    pub id: String,
    /// Collection display name.
    pub name: String,
    /// Postman v3 `$kind` discriminator.
    #[serde(rename = "$kind", default)]
    pub kind: String,
    /// Optional collection description.
    #[serde(default)]
    pub description: Option<Value>,
    /// Collection-level authentication settings.
    #[serde(default)]
    pub auth: Option<Value>,
    /// Collection-level variables.
    #[serde(default, alias = "variable")]
    pub variables: Option<Value>,
    /// Top-level requests and folders in this collection.
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

/// Summary entry for an environment returned by `postman environment list --json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentSummary {
    /// Unique Postman environment ID.
    pub id: String,
    /// Environment display name.
    pub name: String,
}

/// Full environment definition returned by `postman environment get <id> --json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentDetail {
    /// Unique environment ID.
    #[serde(default)]
    pub id: String,
    /// Environment display name.
    #[serde(default)]
    pub name: String,
    /// Environment variable entries (aliased from `"variables"`).
    #[serde(default, alias = "variables")]
    pub values: Option<Value>,
}

/// Local collection payload prepared for syncing or updating in Postman Cloud.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncCollection {
    /// Collection name.
    pub name: String,
    /// Optional collection description.
    #[serde(default)]
    pub description: Option<Value>,
    /// Optional collection-level auth config.
    #[serde(default)]
    pub auth: Option<Value>,
    /// Optional collection-level variables.
    #[serde(default, alias = "variable")]
    pub variables: Option<Value>,
    /// Requests and folders belonging to the collection.
    #[serde(default)]
    pub items: Vec<CollectionItem>,
}

/// Local environment payload prepared for syncing or updating in Postman Cloud.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncEnvironment {
    /// Environment display name.
    pub name: String,
    /// Ordered key-value map of environment variables.
    #[serde(default)]
    pub vars: std::collections::BTreeMap<String, String>,
}

/// Request payload for [`sync_local_to_new_workspace`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncPayload {
    /// Name of the new Postman workspace to create.
    pub workspace_name: String,
    /// Workspace visibility (`"personal"`, `"private"`, `"team"`, `"public"`, or `"partner"`).
    #[serde(default = "default_visibility")]
    pub visibility: String,
    /// Local collections to push into the new workspace.
    #[serde(default)]
    pub collections: Vec<LocalSyncCollection>,
    /// Local environments to push into the new workspace.
    #[serde(default)]
    pub environments: Vec<LocalSyncEnvironment>,
}

fn default_visibility() -> String {
    "personal".to_string()
}

/// Result returned by [`sync_local_to_new_workspace`] after creating and pushing a workspace.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    /// ID of the newly created Postman workspace.
    pub workspace_id: String,
    /// Confirmed name of the newly created workspace.
    pub workspace_name: String,
    /// Number of collections synced.
    pub collections_synced: usize,
    /// Number of environments synced.
    pub environments_synced: usize,
    /// Raw JSON output from `postman workspace push`, if any entities were pushed.
    pub push_output: Option<String>,
}

/// Request payload for [`update_collection`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCollectionPayload {
    /// Target Postman workspace ID.
    pub workspace_id: String,
    /// Existing cloud collection ID to update, or `None` to create a new collection.
    #[serde(default)]
    pub collection_id: Option<String>,
    /// Updated collection definition and items.
    pub collection: LocalSyncCollection,
}

/// Result returned by [`update_collection`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCollectionResult {
    /// Target Postman workspace ID.
    pub workspace_id: String,
    /// Updated cloud collection ID, if provided.
    pub collection_id: Option<String>,
    /// Raw output from `postman workspace push`.
    pub push_output: String,
}

/// Request payload for [`update_environment`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEnvironmentPayload {
    /// Target Postman workspace ID.
    pub workspace_id: String,
    /// Existing cloud environment ID to update, or `None` to create a new environment.
    #[serde(default)]
    pub environment_id: Option<String>,
    /// Updated environment name and variables.
    pub environment: LocalSyncEnvironment,
}

/// Result returned by [`update_environment`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEnvironmentResult {
    /// Target Postman workspace ID.
    pub workspace_id: String,
    /// Updated cloud environment ID, if provided.
    pub environment_id: Option<String>,
    /// Raw output from `postman workspace push`.
    pub push_output: String,
}

/// Result returned by CLI lifecycle actions (install, update, login, logout).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliActionResult {
    /// Refreshed [`CliStatus`] after the action completed.
    pub status: CliStatus,
    /// Optional stdout message captured from the action.
    pub output: Option<String>,
}

/// Returns standard install candidate paths for the `postman` CLI binary.
pub fn postman_binary_candidates(
    is_windows: bool,
    home: Option<&str>,
    local_app_data: Option<&str>,
    user_profile: Option<&str>,
) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if is_windows {
        if let Some(lad) = local_app_data.filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(lad).join("Postman CLI").join("postman.exe"));
            candidates.push(
                PathBuf::from(lad)
                    .join("Microsoft")
                    .join("WindowsApps")
                    .join("postman.exe"),
            );
        }
        let profile = user_profile.or(home);
        if let Some(prof) = profile.filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(prof).join(".postman-cli").join("postman.exe"));
            candidates.push(PathBuf::from(prof).join(".local").join("bin").join("postman.exe"));
            candidates.push(
                PathBuf::from(prof)
                    .join("AppData")
                    .join("Local")
                    .join("Postman CLI")
                    .join("postman.exe"),
            );
        }
    } else {
        candidates.push(PathBuf::from("/opt/homebrew/bin/postman"));
        candidates.push(PathBuf::from("/usr/local/bin/postman"));
        if let Some(h) = home.filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(h).join(".local/bin/postman"));
            candidates.push(PathBuf::from(h).join(".postman-cli/postman"));
        }
    }
    candidates
}

static POSTMAN_BINARY_CACHE: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();

fn binary_cache() -> &'static RwLock<Option<PathBuf>> {
    POSTMAN_BINARY_CACHE.get_or_init(|| RwLock::new(None))
}

fn invalidate_postman_binary_cache() {
    if let Ok(mut guard) = binary_cache().write() {
        *guard = None;
    }
}

/// Resolves the `postman` CLI executable path across macOS, Linux, and Windows.
pub fn find_postman_binary() -> Option<PathBuf> {
    if let Ok(guard) = binary_cache().read() {
        if let Some(cached) = guard.as_ref() {
            if cached.is_file() {
                return Some(cached.clone());
            }
        }
    }

    let found = discover_postman_binary();
    if let Some(ref path) = found {
        if let Ok(mut guard) = binary_cache().write() {
            *guard = Some(path.clone());
        }
    }
    found
}

fn discover_postman_binary() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("POSTMAN_CLI_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    let home = std::env::var("HOME").ok();
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let user_profile = std::env::var("USERPROFILE").ok();

    // Check common install paths first so GUI launches (which may have a minimal PATH) still work.
    let candidates = postman_binary_candidates(
        cfg!(target_os = "windows"),
        home.as_deref(),
        local_app_data.as_deref(),
        user_profile.as_deref(),
    );

    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }

    // Fall back to PATH lookup via `which` / `where` semantics.
    let bin_names: &[&str] = if cfg!(target_os = "windows") {
        &["postman.exe", "postman.cmd", "postman"]
    } else {
        &["postman"]
    };

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in bin_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

const CLI_COMMAND_TIMEOUT_SECS: u64 = 45;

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

    if !cfg!(target_os = "windows") {
        cmd.env("PATH", enriched_path());
    }

    if let Some(cwd) = dir {
        cmd.current_dir(cwd);
    }

    let output = tokio::time::timeout(
        Duration::from_secs(CLI_COMMAND_TIMEOUT_SECS),
        cmd.output(),
    )
    .await
    .map_err(|_| CliError::TimedOut(CLI_COMMAND_TIMEOUT_SECS))?
    .map_err(|err| CliError::SpawnFailed(err.to_string()))?;

    let stdout_raw = String::from_utf8(output.stdout)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    let stdout = if stdout_raw.len() == stdout_raw.trim().len() {
        stdout_raw
    } else {
        stdout_raw.trim().to_string()
    };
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

/// Parses stdout from `postman whoami --json` (or plain-text fallback) into
/// `(logged_in, username, auth_status)`.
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

/// Inspects local Postman CLI installation, version, and authentication state.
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

    let (version_res, whoami_res) = tokio::join!(
        run_postman(&["--version"]),
        run_postman(&["whoami", "--json"]),
    );
    let version = version_res.ok();
    match whoami_res {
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

/// Parses JSON output from `postman workspace list --json` into [`WorkspaceSummary`] items.
pub fn parse_workspaces_json(raw: &str) -> Result<Vec<WorkspaceSummary>, CliError> {
    let envelope: WorkspaceListEnvelope =
        serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))?;
    Ok(envelope.workspaces)
}

/// Parses JSON output from `postman collection list --json` into [`CollectionSummary`] items.
pub fn parse_collections_json(raw: &str) -> Result<Vec<CollectionSummary>, CliError> {
    serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))
}

/// Parses JSON output from `postman collection get --json` into a [`CollectionDetail`].
pub fn parse_collection_detail_json(raw: &str) -> Result<CollectionDetail, CliError> {
    serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))
}

/// Lists all Postman workspaces accessible via `postman workspace list --json`.
pub async fn list_workspaces() -> Result<Vec<WorkspaceSummary>, CliError> {
    let stdout = run_postman(&["workspace", "list", "--json"]).await?;
    parse_workspaces_json(&stdout)
}

/// Lists all collections in `workspace_id` via `postman collection list --workspace <id> --json`.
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

/// Fetches full collection metadata and request tree via `postman collection get <id> --json`.
pub async fn get_collection(collection_id: &str) -> Result<CollectionDetail, CliError> {
    let trimmed = collection_id.trim();
    if trimmed.is_empty() {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "collectionId must not be empty".to_string(),
        });
    }
    let stdout = run_postman(&["collection", "get", trimmed, "--json"]).await?;
    if stdout.len() > 256 * 1024 {
        tokio::task::spawn_blocking(move || parse_collection_detail_json(&stdout))
            .await
            .map_err(|e| CliError::SpawnFailed(format!("Failed to join collection parse task: {e}")))?
    } else {
        parse_collection_detail_json(&stdout)
    }
}

/// Parses JSON output from `postman environment list --json` (both array and envelope shapes).
pub fn parse_environments_json(raw: &str) -> Result<Vec<EnvironmentSummary>, CliError> {
    if let Ok(list) = serde_json::from_str::<Vec<EnvironmentSummary>>(raw) {
        return Ok(list);
    }
    let val: Value =
        serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))?;
    if let Some(arr) = val.get("environments") {
        return serde_json::from_value::<Vec<EnvironmentSummary>>(arr.clone())
            .map_err(|e| CliError::ParseFailed(e.to_string()));
    }
    Err(CliError::ParseFailed(
        "Unexpected environments JSON shape".to_string(),
    ))
}

/// Parses JSON output from `postman environment get --json` into an [`EnvironmentDetail`].
pub fn parse_environment_detail_json(raw: &str) -> Result<EnvironmentDetail, CliError> {
    let val: Value =
        serde_json::from_str(raw).map_err(|e| CliError::ParseFailed(e.to_string()))?;
    let target = val.get("environment").cloned().unwrap_or(val);
    serde_json::from_value::<EnvironmentDetail>(target)
        .map_err(|e| CliError::ParseFailed(e.to_string()))
}

/// Lists all environments in `workspace_id` via `postman environment list --workspace <id> --json`.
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

/// Fetches full environment variables via `postman environment get <id> --json`.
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

/// Sanitizes an arbitrary collection, folder, or request name into a safe filesystem segment.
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

/// Extracts `(workspace_id, workspace_name)` from `postman workspace create --json` output.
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

fn normalize_scripts_for_v3_yaml(scripts: &Value) -> Option<Value> {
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

const MAX_FOLDER_DEPTH: usize = 32;

struct TempDirGuard(Option<PathBuf>);

impl TempDirGuard {
    fn new(path: PathBuf) -> Self {
        Self(Some(path))
    }

    fn path(&self) -> &Path {
        self.0.as_deref().expect("TempDirGuard path already taken")
    }

    async fn cleanup(mut self) {
        if let Some(path) = self.0.take() {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = fs::remove_dir_all(&path);
            })
            .await;
        }
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

fn write_json_file(path: &Path, value: &Value, context: &str) -> Result<(), CliError> {
    let file = fs::File::create(path)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write {context}: {e}")))?;
    let mut writer = BufWriter::new(file);
    serde_json::to_writer(&mut writer, value)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write {context}: {e}")))?;
    writer
        .flush()
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write {context}: {e}")))?;
    Ok(())
}

/// Writes local collections and environments into a Postman v3 workspace directory tree
/// under `dir/postman/` ready for `postman workspace push`.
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
        write_json_file(
            &resources_dir.join("definition.yaml"),
            &def_json,
            "definition.yaml",
        )?;

        write_collection_items_recursive(&col_dir, &col.items, 0)?;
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
            write_json_file(
                &envs_root.join(env_filename),
                &env_json,
                "environment file",
            )?;
        }
    }

    Ok(())
}

/// Creates a new Postman Cloud workspace and pushes all collections and environments in `payload`.
pub async fn sync_local_to_new_workspace(
    payload: LocalSyncPayload,
) -> Result<SyncResult, CliError> {
    let ws_name = payload.workspace_name.trim().to_string();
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
    let create_dir = staging_dir.clone();
    tokio::task::spawn_blocking(move || fs::create_dir_all(&create_dir))
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to join staging dir task: {e}")))?
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;
    let staging_guard = TempDirGuard::new(staging_dir);

    let result = async {
        let staging_str = staging_guard.path().to_string_lossy().to_string();
        let create_out = run_postman(&[
            "workspace",
            "create",
            "--visibility",
            &visibility,
            "--name",
            &ws_name,
            "--path",
            &staging_str,
            "--json",
        ])
        .await?;

        let (workspace_id, created_name) = parse_created_workspace_json(&create_out)?;

        let collections_synced = payload.collections.len();
        let environments_synced = payload.environments.len();
        let has_entities = collections_synced > 0 || environments_synced > 0;
        let mut push_output = None;

        if has_entities {
            let write_dir = staging_guard.path().to_path_buf();
            tokio::task::spawn_blocking(move || {
                write_local_sync_workspace_files(&write_dir, &payload)
            })
            .await
            .map_err(|e| CliError::SpawnFailed(format!("Failed to join sync staging task: {e}")))??;
            let out = run_postman_in_dir(
                &["workspace", "push", "--yes", "--json"],
                Some(staging_guard.path()),
            )
            .await?;
            push_output = Some(out);
        }

        Ok(SyncResult {
            workspace_id,
            workspace_name: created_name,
            collections_synced,
            environments_synced,
            push_output,
        })
    }
    .await;

    staging_guard.cleanup().await;
    result
}

fn write_collection_items_recursive(
    parent_dir: &Path,
    items: &[CollectionItem],
    depth: usize,
) -> Result<(), CliError> {
    if depth > MAX_FOLDER_DEPTH {
        return Err(CliError::SpawnFailed(format!(
            "Collection folder nesting exceeds maximum depth of {MAX_FOLDER_DEPTH}"
        )));
    }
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
            write_json_file(
                &resources_dir.join("definition.yaml"),
                &Value::Object(def_obj),
                "folder definition.yaml",
            )?;

            write_collection_items_recursive(&folder_dir, &item.items, depth + 1)?;
        } else {
            let req_base = sanitize_fs_name(&item.name);
            let req_filename = format!("{req_base}-{idx}.request.yaml");
            let mut req_obj = serde_json::Map::new();
            req_obj.insert("$kind".to_string(), Value::String("http-request".to_string()));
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
                }
            }
            if let Some(examples) = &item.examples {
                if !examples.is_null() {
                    req_obj.insert("examples".to_string(), examples.clone());
                }
            }

            write_json_file(
                &parent_dir.join(req_filename),
                &Value::Object(req_obj),
                "request file",
            )?;
        }
    }
    Ok(())
}

/// Writes a single collection and `.postman/resources.yaml` mapping into `dir` for
/// `postman workspace push`.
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
    fs::write(postman_meta_dir.join("resources.yaml"), resources_yaml)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write .postman/resources.yaml: {e}")))?;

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
    write_json_file(
        &resources_dir.join("definition.yaml"),
        &Value::Object(def_obj),
        "definition.yaml",
    )?;

    write_collection_items_recursive(&col_dir, &col.items, 0)?;
    Ok(())
}

/// Permanently deletes a collection from Postman Cloud via `postman collection delete`.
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

/// Stages a temporary Postman v3 workspace and pushes an updated collection to Postman Cloud.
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
    let create_dir = staging_dir.clone();
    tokio::task::spawn_blocking(move || fs::create_dir_all(&create_dir))
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to join staging dir task: {e}")))?
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;
    let staging_guard = TempDirGuard::new(staging_dir);

    let collection_id = payload.collection_id.clone();
    let result = async {
        let write_dir = staging_guard.path().to_path_buf();
        tokio::task::spawn_blocking(move || {
            write_update_collection_workspace_files(&write_dir, &payload)
        })
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to join update staging task: {e}")))??;
        let out = run_postman_in_dir(
            &["workspace", "push", "--yes", "--json"],
            Some(staging_guard.path()),
        )
        .await?;

        Ok(UpdateCollectionResult {
            workspace_id: ws_id,
            collection_id,
            push_output: out,
        })
    }
    .await;

    staging_guard.cleanup().await;
    result
}

/// Writes a single environment and `.postman/resources.yaml` mapping into `dir` for
/// `postman workspace push`.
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
    fs::write(postman_meta_dir.join("resources.yaml"), resources_yaml)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to write .postman/resources.yaml: {e}")))?;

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
    write_json_file(
        &envs_root.join(&env_filename),
        &env_json,
        "environment file",
    )?;

    Ok(())
}

/// Stages a temporary Postman v3 workspace and pushes an updated environment to Postman Cloud.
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
    let create_dir = staging_dir.clone();
    tokio::task::spawn_blocking(move || fs::create_dir_all(&create_dir))
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to join staging dir task: {e}")))?
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create temp staging dir: {e}")))?;
    let staging_guard = TempDirGuard::new(staging_dir);

    let environment_id = payload.environment_id.clone();
    let result = async {
        let write_dir = staging_guard.path().to_path_buf();
        tokio::task::spawn_blocking(move || {
            write_update_environment_workspace_files(&write_dir, &payload)
        })
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to join env staging task: {e}")))??;
        let out = run_postman_in_dir(
            &["workspace", "push", "--yes", "--json"],
            Some(staging_guard.path()),
        )
        .await?;

        Ok(UpdateEnvironmentResult {
            workspace_id: ws_id,
            environment_id,
            push_output: out,
        })
    }
    .await;

    staging_guard.cleanup().await;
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
            .env("POSTMAN_CLI_INSTALL_SOURCE", "liteclient")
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

    let stdout_raw = String::from_utf8(output.stdout)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    let stdout = if stdout_raw.len() == stdout_raw.trim().len() {
        stdout_raw
    } else {
        stdout_raw.trim().to_string()
    };
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let code = output.status.code().unwrap_or(-1);
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(CliError::CommandFailed {
            status: code,
            stderr: msg,
        });
    }

    invalidate_postman_binary_cache();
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

/// Updates an existing Postman CLI installation using `postman update`, falling back to
/// the official cross-platform installer if `postman update` fails or CLI is not yet installed.
pub async fn update_postman_cli() -> Result<CliActionResult, CliError> {
    let Some(bin) = find_postman_binary() else {
        tracing::info!("Postman CLI not found during update; running official installer");
        return install_postman_cli().await;
    };

    tracing::info!(bin = %bin.display(), "Updating Postman CLI via `postman update`");
    let mut cmd = Command::new(&bin);
    cmd.arg("update")
        .env("POSTMAN_CLI_YES", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if !cfg!(target_os = "windows") {
        cmd.env("PATH", enriched_path());
    }

    let update_attempt = tokio::time::timeout(Duration::from_secs(180), cmd.output()).await;

    if let Ok(Ok(output)) = update_attempt {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            invalidate_postman_binary_cache();
            let status = get_cli_status().await;
            return Ok(CliActionResult {
                status,
                output: if stdout.is_empty() { None } else { Some(stdout) },
            });
        }
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        tracing::warn!(%stderr, "`postman update` failed; falling back to official installer");
    } else {
        tracing::warn!("`postman update` timed out or failed to spawn; falling back to official installer");
    }

    install_postman_cli().await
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

    let stdout_raw = String::from_utf8(output.stdout)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    let stdout = if stdout_raw.len() == stdout_raw.trim().len() {
        stdout_raw
    } else {
        stdout_raw.trim().to_string()
    };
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

/// Resolves the path to Postman CLI's `postmanrc` config file (`~/.postman/postmanrc`).
pub fn postmanrc_path() -> Option<PathBuf> {
    let home = if cfg!(target_os = "windows") {
        std::env::var("USERPROFILE")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| std::env::var("HOME").ok().filter(|s| !s.trim().is_empty()))
    } else {
        std::env::var("HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                std::env::var("USERPROFILE")
                    .ok()
                    .filter(|s| !s.trim().is_empty())
            })
    }?;
    Some(PathBuf::from(home).join(".postman").join("postmanrc"))
}

/// Removes the `"login"` section from a Postman CLI `postmanrc` JSON file while preserving
/// other CLI settings (`analytics`, `updates`, etc.). Returns `Ok(true)` if a login entry was removed.
pub fn clear_postmanrc_login_at(path: &Path) -> Result<bool, CliError> {
    if !path.is_file() {
        return Ok(false);
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| CliError::SpawnFailed(format!("Failed to read {}: {e}", path.display())))?;
    let mut json: Value = serde_json::from_str(&raw)
        .map_err(|e| CliError::ParseFailed(format!("Invalid postmanrc JSON: {e}")))?;

    let removed = match json.as_object_mut() {
        Some(obj) => obj.remove("login").is_some(),
        None => false,
    };

    if removed {
        let updated = serde_json::to_string_pretty(&json)
            .map_err(|e| CliError::SpawnFailed(format!("Failed to serialize postmanrc: {e}")))?;
        fs::write(path, updated).map_err(|e| {
            CliError::SpawnFailed(format!("Failed to write {}: {e}", path.display()))
        })?;
    }

    Ok(removed)
}

/// Logs out of the current Postman CLI session by clearing stored credentials from
/// `~/.postman/postmanrc` (since `postman logout` uses an interactive TTY confirmation prompt
/// that defaults to "No" when stdin is non-interactive), then verifies logout via `whoami`.
pub async fn logout_postman_cli() -> Result<CliActionResult, CliError> {
    let mut cleared = false;
    if let Some(rc_path) = postmanrc_path() {
        cleared = clear_postmanrc_login_at(&rc_path)?;
    }

    let status = get_cli_status().await;
    if status.logged_in {
        return Err(CliError::CommandFailed {
            status: 1,
            stderr: "Could not clear Postman CLI session. Run `postman logout` in Terminal or unset POSTMAN_API_KEY.".to_string(),
        });
    }

    Ok(CliActionResult {
        status,
        output: Some(if cleared {
            "Signed out of Postman CLI.".to_string()
        } else {
            "Already signed out.".to_string()
        }),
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
        assert!(unix.iter().any(|p| p == Path::new("/opt/homebrew/bin/postman")));

        let win = postman_binary_candidates(
            true,
            None,
            Some("C:\\Users\\dev\\AppData\\Local"),
            Some("C:\\Users\\dev"),
        );
        assert!(win
            .iter()
            .any(|p| p.to_string_lossy().contains("Postman CLI") && p.to_string_lossy().ends_with("postman.exe")));
        assert!(win
            .iter()
            .any(|p| p.to_string_lossy().contains("WindowsApps") && p.to_string_lossy().ends_with("postman.exe")));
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
    fn writes_collection_variables_to_definition_yaml() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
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
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("postman-lw-env-update-test-{nonce}"));
        fs::create_dir_all(&dir).unwrap();

        let mut vars = std::collections::BTreeMap::new();
        vars.insert("BASE_URL".to_string(), "https://api.example.com".to_string());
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

        let resources = fs::read_to_string(dir.join(".postman/resources.yaml"))
            .expect("read resources.yaml");
        assert!(resources.contains("id: ws-123"));
        assert!(resources.contains("environments:"));
        assert!(resources.contains("\"../postman/environments/Staging.environment.yaml\": env-456"));

        let env_text = fs::read_to_string(dir.join("postman/environments/Staging.environment.yaml"))
            .expect("read environment yaml");
        let parsed: Value = serde_json::from_str(&env_text).expect("valid json");
        assert_eq!(parsed["$kind"], "environment");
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
        assert!(!collections.is_empty(), "Demo workspace should have at least one collection");

        let col_id = &collections[0].id;
        let original = get_collection(col_id)
            .await
            .expect("get_collection original");

        fn patch_first_request(items: &mut [CollectionItem], marker_url: &str, scripts: Value) -> Option<String> {
            for item in items.iter_mut() {
                if item.kind == "http-request" || item.url.is_some() {
                    item.url = Some(marker_url.to_string());
                    item.scripts = Some(scripts);
                    return Some(item.name.clone());
                }
                if !item.items.is_empty() {
                    if let Some(name) = patch_first_request(&mut item.items, marker_url, scripts.clone()) {
                        return Some(name);
                    }
                }
            }
            None
        }

        fn find_request_by_name<'a>(items: &'a [CollectionItem], name: &str) -> Option<&'a CollectionItem> {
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
                let reloaded = get_collection(col_id).await.expect("get_collection after update");
                let saved_req = find_request_by_name(&reloaded.items, &target_name)
                    .expect("saved request should exist after reload");
                eprintln!("E2E reloaded request: url={:?}, scripts={:?}", saved_req.url, saved_req.scripts);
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
        assert_eq!(saved_url.as_deref(), Some(marker_url), "URL change must persist to Postman Cloud");
        assert!(saved_scripts.is_some(), "Scripts must persist to Postman Cloud");
    }
}
