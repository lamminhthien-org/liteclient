use serde::{Deserialize, Serialize};
use tauri::State;

use crate::cli::{
    self, CliActionResult, CliLogEntry, CliStatus, CollectionDetail, CollectionSummary,
    EnvironmentDetail, EnvironmentSummary, LocalSyncPayload, SyncResult, UpdateCollectionPayload,
    UpdateCollectionResult, UpdateEnvironmentPayload, UpdateEnvironmentResult, WorkspaceSummary,
};
use crate::demo_server::{DemoServerManager, DemoServerStatus};
use crate::git_ops::{self, GitCollectionFile, GitCommitResult, GitStatusInfo};
use crate::proxy::{ProxyConfig, ProxyEngine, ProxyRequest, ProxyResponse, ProxyStats};

pub struct AppState {
    pub engine: ProxyEngine,
    pub demo_server: DemoServerManager,
}

impl AppState {
    pub fn new(config: ProxyConfig) -> Self {
        Self {
            engine: ProxyEngine::new(config),
            demo_server: DemoServerManager::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheckResponse {
    pub ok: bool,
    pub version: String,
    pub mode: crate::proxy::ProxyMode,
}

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

#[tauri::command]
pub async fn get_proxy_config(state: State<'_, AppState>) -> Result<ProxyConfig, String> {
    Ok(state.engine.get_config().await)
}

#[tauri::command]
pub async fn update_proxy_config(
    state: State<'_, AppState>,
    config: ProxyConfig,
) -> Result<ProxyConfig, String> {
    tracing::info!(mode = ?config.mode, "Updating proxy config");
    Ok(state.engine.update_config(config).await)
}

#[tauri::command]
pub async fn get_proxy_stats(state: State<'_, AppState>) -> Result<ProxyStats, String> {
    Ok(state.engine.get_stats().await)
}

#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> Result<HealthCheckResponse, String> {
    let config = state.engine.get_config().await;
    Ok(HealthCheckResponse {
        ok: true,
        version: env!("CARGO_PKG_VERSION").to_string(),
        mode: config.mode,
    })
}

#[tauri::command]
pub async fn cli_status() -> Result<CliStatus, String> {
    Ok(cli::get_cli_status().await)
}

#[tauri::command]
pub async fn list_workspaces() -> Result<Vec<WorkspaceSummary>, String> {
    cli::list_workspaces().await.map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn list_collections(workspace_id: String) -> Result<Vec<CollectionSummary>, String> {
    cli::list_collections(&workspace_id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn get_collection(collection_id: String) -> Result<CollectionDetail, String> {
    cli::get_collection(&collection_id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn delete_collection(collection_id: String) -> Result<String, String> {
    cli::delete_collection(&collection_id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn update_collection(
    payload: UpdateCollectionPayload,
) -> Result<UpdateCollectionResult, String> {
    cli::update_collection(payload)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn list_environments(workspace_id: String) -> Result<Vec<EnvironmentSummary>, String> {
    cli::list_environments(&workspace_id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn get_environment(environment_id: String) -> Result<EnvironmentDetail, String> {
    cli::get_environment(&environment_id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn update_environment(
    payload: UpdateEnvironmentPayload,
) -> Result<UpdateEnvironmentResult, String> {
    cli::update_environment(payload)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn sync_local_to_new_workspace(payload: LocalSyncPayload) -> Result<SyncResult, String> {
    cli::sync_local_to_new_workspace(payload)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn install_postman_cli() -> Result<CliActionResult, String> {
    cli::install_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn update_postman_cli() -> Result<CliActionResult, String> {
    cli::update_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn login_postman_cli() -> Result<CliActionResult, String> {
    cli::login_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn logout_postman_cli() -> Result<CliActionResult, String> {
    cli::logout_postman_cli()
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn get_cli_logs() -> Vec<CliLogEntry> {
    cli::get_cli_logs()
}

#[tauri::command]
pub fn clear_cli_logs() {
    cli::clear_cli_logs();
}

#[tauri::command]
pub async fn demo_server_status(state: State<'_, AppState>) -> Result<DemoServerStatus, String> {
    Ok(state.demo_server.status().await)
}

#[tauri::command]
pub async fn start_demo_server(
    state: State<'_, AppState>,
    port: Option<u16>,
) -> Result<DemoServerStatus, String> {
    state.demo_server.start(port).await
}

#[tauri::command]
pub async fn stop_demo_server(state: State<'_, AppState>) -> Result<DemoServerStatus, String> {
    Ok(state.demo_server.stop().await)
}

#[tauri::command]
pub async fn git_status(repo_path: String) -> Result<GitStatusInfo, String> {
    git_ops::git_status(repo_path).await
}

#[tauri::command]
pub async fn git_init_or_clone(
    repo_path: String,
    remote_url: Option<String>,
    branch: Option<String>,
) -> Result<GitStatusInfo, String> {
    git_ops::git_init_or_clone(repo_path, remote_url, branch).await
}

#[tauri::command]
pub async fn git_export_collections(
    repo_path: String,
    collections: Vec<GitCollectionFile>,
) -> Result<Vec<String>, String> {
    git_ops::git_export_collections(repo_path, collections).await
}

#[tauri::command]
pub async fn git_import_collections(repo_path: String) -> Result<Vec<GitCollectionFile>, String> {
    git_ops::git_import_collections(repo_path).await
}

#[tauri::command]
pub async fn git_commit_and_push(
    repo_path: String,
    message: String,
    push: bool,
    branch: Option<String>,
) -> Result<GitCommitResult, String> {
    git_ops::git_commit_and_push(repo_path, message, push, branch).await
}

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
