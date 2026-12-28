pub mod agent;
pub mod bridge;
pub mod cli;
pub mod commands;
pub mod demo_server;
pub mod git_ops;
pub mod proxy;

use tauri::{WebviewUrl, WebviewWindowBuilder};
use tracing_subscriber::EnvFilter;

use crate::commands::AppState;
use crate::proxy::{ProxyConfig, ProxyMode};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("liteclient_lib=info")),
        )
        .try_init();

    let initial_config = ProxyConfig {
        mode: ProxyMode::All,
        ..ProxyConfig::default()
    };

    let app = tauri::Builder::default()
        .manage(AppState::new(initial_config))
        .invoke_handler(tauri::generate_handler![
            commands::proxy_request,
            commands::get_proxy_config,
            commands::update_proxy_config,
            commands::get_proxy_stats,
            commands::health_check,
            commands::cli_status,
            commands::list_workspaces,
            commands::list_collections,
            commands::get_collection,
            commands::delete_collection,
            commands::update_collection,
            commands::list_environments,
            commands::get_environment,
            commands::update_environment,
            commands::sync_local_to_new_workspace,
            commands::install_postman_cli,
            commands::update_postman_cli,
            commands::login_postman_cli,
            commands::logout_postman_cli,
            commands::get_cli_logs,
            commands::clear_cli_logs,
            commands::demo_server_status,
            commands::start_demo_server,
            commands::stop_demo_server,
            commands::git_status,
            commands::git_init_or_clone,
            commands::git_export_collections,
            commands::git_import_collections,
            commands::git_commit_and_push,
            commands::git_pull,
        ])
        .setup(move |app| {
            tracing::info!("Opening LiteClient (Postman CLI Wrapper) native UI");

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("LiteClient — Postman CLI Wrapper")
                .inner_size(1360.0, 860.0)
                .min_inner_size(900.0, 600.0)
                .build()?;

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building LiteClient Tauri application");

    app.run(|_app_handle, _event| {});
}
