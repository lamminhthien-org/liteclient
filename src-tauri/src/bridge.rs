//! Webview initialization script builder for the LiteClient JS bridge.
//!
//! Embeds `bridge/postman-bridge.js` at compile time and prepends a serialized
//! [`ProxyConfig`] payload so the injected bridge starts with the active proxy
//! settings immediately on page load.

use crate::proxy::ProxyConfig;

/// Compile-time embedded source of `bridge/postman-bridge.js`.
pub const BRIDGE_SCRIPT_SOURCE: &str = include_str!("../../bridge/postman-bridge.js");

/// Builds the full initialization script injected into every frame of the Postman Web webview.
/// Seeds the initial proxy configuration before executing the bridge script.
pub fn build_initialization_script(initial_config: &ProxyConfig) -> String {
    let config_json =
        serde_json::to_string(initial_config).unwrap_or_else(|_| "{}".to_string());
    format!(
        "window.__LITECLIENT_INITIAL_CONFIG__ = {config_json};\n{BRIDGE_SCRIPT_SOURCE}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proxy::ProxyMode;

    #[test]
    fn initialization_script_embeds_config_and_bridge_source() {
        let config = ProxyConfig {
            mode: ProxyMode::Localhost,
            allow_insecure_localhost_tls: true,
            default_timeout_ms: 15_000,
            extra_proxy_hosts: vec!["api.dev.internal".to_string()],
            bypass_hosts: vec![],
            ..ProxyConfig::default()
        };

        let script = build_initialization_script(&config);
        assert!(script.contains("window.__LITECLIENT_INITIAL_CONFIG__ = "));
        assert!(script.contains("\"mode\":\"localhost\""));
        assert!(script.contains("\"defaultTimeoutMs\":15000"));
        assert!(script.contains("api.dev.internal"));
        assert!(script.contains("createPostmanBridge"));
    }
}
