pub mod bridge;
pub mod commands;
pub mod proxy;

use tauri::{WebviewUrl, WebviewWindowBuilder};
use tracing_subscriber::EnvFilter;

use crate::commands::AppState;
use crate::proxy::ProxyConfig;

pub const DEFAULT_POSTMAN_WEB_URL: &str = "https://web.postman.co";

pub fn resolve_target_url() -> url::Url {
    let raw = std::env::var("POSTMAN_WEB_URL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_POSTMAN_WEB_URL.to_string());

    url::Url::parse(&raw)
        .unwrap_or_else(|_| url::Url::parse(DEFAULT_POSTMAN_WEB_URL).expect("valid default URL"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("postman_lightweight_lib=info")),
        )
        .try_init();

    let initial_config = ProxyConfig::default();
    let init_script = bridge::build_initialization_script(&initial_config);
    let target_url = resolve_target_url();

    tauri::Builder::default()
        .manage(AppState::new(initial_config))
        .invoke_handler(tauri::generate_handler![
            commands::proxy_request,
            commands::get_proxy_config,
            commands::update_proxy_config,
            commands::get_proxy_stats,
            commands::health_check,
        ])
        .setup(move |app| {
            tracing::info!(url = %target_url, "Opening Postman Web window with Rust proxy bridge");

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target_url.clone()))
                .title("Postman Lightweight")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 640.0)
                .initialization_script_for_all_frames(init_script.clone())
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Postman Lightweight Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_target_url_points_to_postman_web() {
        assert_eq!(DEFAULT_POSTMAN_WEB_URL, "https://web.postman.co");
        let parsed = url::Url::parse(DEFAULT_POSTMAN_WEB_URL).expect("valid URL");
        assert_eq!(parsed.scheme(), "https");
        assert_eq!(parsed.host_str(), Some("web.postman.co"));
    }
}
