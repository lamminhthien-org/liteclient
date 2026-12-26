//! Core library crate for **LiteClient**, a lightweight Tauri desktop client
//! and Postman CLI wrapper.
//!
//! # Architecture
//!
//! This crate wires together the native backend capabilities exposed to the
//! frontend webview via Tauri IPC commands:
//! - [`proxy`]: Native HTTP/HTTPS request proxy bypassing browser CORS and
//!   supporting self-signed localhost TLS certificates.
//! - [`cli`]: Postman CLI integration for workspaces, collections,
//!   environments, authentication, and installation/updates.
//! - [`demo_server`]: Built-in local HTTP/SSE mock server for testing flows
//!   and requests offline.
//! - [`git_ops`]: Git synchronization for exporting/importing Postman
//!   collections as version-controlled JSON files.
//! - [`commands`]: Tauri `#[tauri::command]` handlers and shared [`AppState`].
//! - [`agent`] & [`bridge`]: Optional Postman Desktop Agent process management
//!   and webview initialization bridge script helpers.
//!
//! # Usage
//!
//! Call [`run`] from the desktop binary (`main.rs`) or mobile entry point to
//! initialize structured logging, register all Tauri IPC handlers, and launch
//! the main application window.

/// Optional local Postman Desktop Agent process discovery and lifecycle management.
pub mod agent;
/// Webview initialization script builder that injects proxy config and the JS bridge.
pub mod bridge;
/// Postman CLI wrapper for workspaces, collections, environments, and auth.
pub mod cli;
/// Tauri IPC command handlers and shared application state.
pub mod commands;
/// Embedded local mock HTTP/SSE server for offline testing and demos.
pub mod demo_server;
/// Git repository operations for syncing collections to and from disk.
pub mod git_ops;
/// Native HTTP/HTTPS proxy engine, host matching rules, and request/response types.
pub mod proxy;

use tauri::{WebviewUrl, WebviewWindowBuilder};
use tracing_subscriber::EnvFilter;

use crate::commands::AppState;
use crate::proxy::{ProxyConfig, ProxyMode};

/// Initializes logging, configures Tauri state and IPC command handlers, and
/// launches the LiteClient desktop window.
///
/// # Panics
///
/// Panics if the Tauri application fails to build from the bundled context.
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
