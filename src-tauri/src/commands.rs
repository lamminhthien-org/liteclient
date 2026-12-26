//! Tauri IPC command handlers and shared application state.
//!
//! Every `#[tauri::command]` function in this module is registered in
//! [`crate::run`] and invoked from the frontend via
//! `window.__TAURI__.core.invoke(commandName, args)`.
//!
//! Commands are grouped into four domains:
//! - **HTTP Proxy**: [`proxy_request`], [`get_proxy_config`],
//!   [`update_proxy_config`], [`get_proxy_stats`], and [`health_check`].
//! - **Postman CLI**: workspace, collection, environment, sync, and CLI
//!   lifecycle commands delegating to [`crate::cli`].
//! - **Demo Server**: [`demo_server_status`], [`start_demo_server`], and
//!   [`stop_demo_server`] delegating to [`crate::demo_server`].
//! - **Git Sync**: [`git_status`], [`git_init_or_clone`],
//!   [`git_export_collections`], [`git_import_collections`],
//!   [`git_commit_and_push`], and [`git_pull`] delegating to [`crate::git_ops`].

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::cli::{
    self, CliActionResult, CliStatus, CollectionDetail, CollectionSummary, EnvironmentDetail,
    EnvironmentSummary, LocalSyncPayload, SyncResult, UpdateCollectionPayload,
    UpdateCollectionResult, UpdateEnvironmentPayload, UpdateEnvironmentResult, WorkspaceSummary,
};
use crate::demo_server::{DemoServerManager, DemoServerStatus};
use crate::git_ops::{self, GitCollectionFile, GitCommitResult, GitStatusInfo};
use crate::proxy::{ProxyConfig, ProxyEngine, ProxyRequest, ProxyResponse, ProxyStats};

/// Shared Tauri application state managed across all IPC command invocations.
pub struct AppState {
    /// Native HTTP/HTTPS proxy engine executing outbound API requests.
    pub engine: ProxyEngine,
    /// Lifecycle manager for the embedded local mock HTTP/SSE demo server.
    pub demo_server: DemoServerManager,
}

impl AppState {
    /// Creates a new [`AppState`] initialized with the given [`ProxyConfig`].
    pub fn new(config: ProxyConfig) -> Self {
        Self {
            engine: ProxyEngine::new(config),
            demo_server: DemoServerManager::new(),
        }
    }
}

/// Payload returned by [`health_check`] indicating backend readiness and proxy mode.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheckResponse {
    /// Always `true` when the Tauri backend is reachable.
    pub ok: bool,
    /// Crate version from `Cargo.toml` (`CARGO_PKG_VERSION`).
    pub version: String,
    /// Currently active [`crate::proxy::ProxyMode`].
    pub mode: crate::proxy::ProxyMode,
}

/// Executes an outbound HTTP/HTTPS request through the native [`ProxyEngine`].
#[tauri::command]
pub async fn proxy_request(
    state: State<'_, AppState>,
    request: ProxyRequest,
) -> Result<ProxyResponse, String> {
    tracing::debug!(method = %request.method, url = %request.url, "IPC proxy_request");
    state
        .engine
        .execute(request)
        .await
        .map_err(|err| err.to_string())
}

/// Returns the current [`ProxyConfig`] held by the proxy engine.
#[tauri::command]
pub async fn get_proxy_config(state: State<'_, AppState>) -> Result<ProxyConfig, String> {
    Ok(state.engine.get_config().await)
}

/// Replaces the active [`ProxyConfig`] and returns the updated configuration.
#[tauri::command]
pub async fn update_proxy_config(
    state: State<'_, AppState>,
    config: ProxyConfig,
) -> Result<ProxyConfig, String> {
    tracing::info!(mode = ?config.mode, "Updating proxy config");
    Ok(state.engine.update_config(config).await)
}

/// Returns cumulative request statistics tracked by the proxy engine.
#[tauri::command]
pub async fn get_proxy_stats(state: State<'_, AppState>) -> Result<ProxyStats, String> {
    Ok(state.engine.get_stats().await)
}

/// Returns backend liveness, crate version, and active proxy mode.
#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> Result<HealthCheckResponse, String> {
    let config = state.engine.get_config().await;
    Ok(HealthCheckResponse {
        ok: true,
        version: env!("CARGO_PKG_VERSION").to_string(),
        mode: config.mode,
    })
}

/// Checks whether the Postman CLI is installed, authenticated, and ready.
#[tauri::command]
pub async fn cli_status() -> Result<CliStatus, String> {
    Ok(cli::get_cli_status().await)
}

/// Lists all Postman workspaces accessible to the authenticated CLI user.
#[tauri::command]
pub async fn list_workspaces() -> Result<Vec<WorkspaceSummary>, String> {
    cli::list_workspaces().await.map_err(|err| err.to_string())
}

/// Lists all collections belonging to the specified Postman workspace.
#[tauri::command]
pub async fn list_collections(workspace_id: String) -> Result<Vec<CollectionSummary>, String> {
    cli::list_collections(&workspace_id)
        .await
        .map_err(|err| err.to_string())
}

/// Fetches full collection metadata and request tree for `collection_id`.
#[tauri::command]
pub async fn get_collection(collection_id: String) -> Result<CollectionDetail, String> {
    cli::get_collection(&collection_id)
        .await
        .map_err(|err| err.to_string())
}

/// Deletes the specified collection from Postman Cloud.
#[tauri::command]
pub async fn delete_collection(collection_id: String) -> Result<String, String> {
    cli::delete_collection(&collection_id)
        .await
        .map_err(|err| err.to_string())
}

/// Updates an existing Postman collection in Postman Cloud.
#[tauri::command]
pub async fn update_collection(
    payload: UpdateCollectionPayload,
) -> Result<UpdateCollectionResult, String> {
    cli::update_collection(payload)
        .await
        .map_err(|err| err.to_string())
}

/// Lists all environments belonging to the specified Postman workspace.
#[tauri::command]
pub async fn list_environments(workspace_id: String) -> Result<Vec<EnvironmentSummary>, String> {
    cli::list_environments(&workspace_id)
        .await
        .map_err(|err| err.to_string())
}

/// Fetches full environment variables and metadata for `environment_id`.
#[tauri::command]
pub async fn get_environment(environment_id: String) -> Result<EnvironmentDetail, String> {
    cli::get_environment(&environment_id)
        .await
        .map_err(|err| err.to_string())
}

/// Updates an existing Postman environment in Postman Cloud.
#[tauri::command]
pub async fn update_environment(
    payload: UpdateEnvironmentPayload,
) -> Result<UpdateEnvironmentResult, String> {
    cli::update_environment(payload)
        .await
        .map_err(|err| err.to_string())
}

/// Creates a new Postman workspace and pushes local collections and environments to it.
#[tauri::command]
pub async fn sync_local_to_new_workspace(payload: LocalSyncPayload) -> Result<SyncResult, String> {
    cli::sync_local_to_new_workspace(payload)
        .await
        .map_err(|err| err.to_string())
}

/// Installs the Postman CLI using the platform's supported installer.
#[tauri::command]
pub async fn install_postman_cli() -> Result<CliActionResult, String> {
    cli::install_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

/// Updates an existing Postman CLI installation to the latest release.
#[tauri::command]
pub async fn update_postman_cli() -> Result<CliActionResult, String> {
    cli::update_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

/// Initiates interactive Postman CLI login (browser OAuth flow).
#[tauri::command]
pub async fn login_postman_cli() -> Result<CliActionResult, String> {
    cli::login_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

/// Logs out of the Postman CLI and clears stored credentials.
#[tauri::command]
pub async fn logout_postman_cli() -> Result<CliActionResult, String> {
    cli::logout_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

/// Returns the current running state and base URL of the embedded demo server.
#[tauri::command]
pub async fn demo_server_status(state: State<'_, AppState>) -> Result<DemoServerStatus, String> {
    Ok(state.demo_server.status().await)
}

/// Starts the embedded local mock HTTP/SSE demo server on the requested (or default) port.
#[tauri::command]
pub async fn start_demo_server(
    state: State<'_, AppState>,
    port: Option<u16>,
) -> Result<DemoServerStatus, String> {
    state.demo_server.start(port).await
}

/// Stops the embedded local mock HTTP/SSE demo server if it is running.
#[tauri::command]
pub async fn stop_demo_server(state: State<'_, AppState>) -> Result<DemoServerStatus, String> {
    Ok(state.demo_server.stop().await)
}

/// Inspects Git repository status, branch, remote, and tracked collection files at `repo_path`.
#[tauri::command]
pub async fn git_status(repo_path: String) -> Result<GitStatusInfo, String> {
    git_ops::git_status(repo_path).await
}

/// Initializes a new Git repository or clones an existing remote into `repo_path`.
#[tauri::command]
pub async fn git_init_or_clone(
    repo_path: String,
    remote_url: Option<String>,
    branch: Option<String>,
) -> Result<GitStatusInfo, String> {
    git_ops::git_init_or_clone(repo_path, remote_url, branch).await
}

/// Writes collection JSON files into the repository's `collections/` directory.
#[tauri::command]
pub async fn git_export_collections(
    repo_path: String,
    collections: Vec<GitCollectionFile>,
) -> Result<Vec<String>, String> {
    git_ops::git_export_collections(repo_path, collections).await
}

/// Reads all collection JSON files from the repository's `collections/` directory.
#[tauri::command]
pub async fn git_import_collections(repo_path: String) -> Result<Vec<GitCollectionFile>, String> {
    git_ops::git_import_collections(repo_path).await
}

/// Stages changes, creates a Git commit, and optionally pushes to `origin`.
#[tauri::command]
pub async fn git_commit_and_push(
    repo_path: String,
    message: String,
    push: bool,
    branch: Option<String>,
) -> Result<GitCommitResult, String> {
    git_ops::git_commit_and_push(repo_path, message, push, branch).await
}

/// Pulls latest changes from `origin` into `repo_path`.
#[tauri::command]
pub async fn git_pull(repo_path: String, branch: Option<String>) -> Result<String, String> {
    git_ops::git_pull(repo_path, branch).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proxy::ProxyMode;

    #[test]
    fn health_check_response_serializes_camel_case() {
        let resp = HealthCheckResponse {
            ok: true,
            version: "0.1.0".to_string(),
            mode: ProxyMode::Localhost,
        };
        let json = serde_json::to_value(&resp).expect("serialize health check");
        assert_eq!(json["ok"], true);
        assert_eq!(json["version"], "0.1.0");
        assert_eq!(json["mode"], "localhost");
    }

    #[tokio::test]
    async fn app_state_tracks_config_updates() {
        let state = AppState::new(ProxyConfig::default());
        assert_eq!(state.engine.get_config().await.mode, ProxyMode::Localhost);

        let updated = ProxyConfig {
            mode: ProxyMode::All,
            ..ProxyConfig::default()
        };
        let result = state.engine.update_config(updated).await;
        assert_eq!(result.mode, ProxyMode::All);
        assert_eq!(state.engine.get_config().await.mode, ProxyMode::All);
    }
}
