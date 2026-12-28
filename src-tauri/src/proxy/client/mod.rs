mod http;
mod validation;

#[cfg(test)]
mod mock_server;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_validation;

use std::sync::RwLock;
use std::time::Instant;

use reqwest::Client;

use crate::proxy::matcher::is_local_or_private_host;
use crate::proxy::types::{ProxyConfig, ProxyError, ProxyRequest, ProxyResponse, ProxyStats};

use http::execute_validated;
use validation::validate_request;

const MAX_REDIRECTS: usize = 10;

/// Native HTTP proxy engine backed by pooled `reqwest::Client` instances.
pub struct ProxyEngine {
    config: RwLock<ProxyConfig>,
    stats: RwLock<ProxyStats>,
    client_secure_redirect: Client,
    client_secure_no_redirect: Client,
    client_insecure_redirect: Client,
    client_insecure_no_redirect: Client,
}

impl Default for ProxyEngine {
    fn default() -> Self {
        Self::new(ProxyConfig::default())
    }
}

impl ProxyEngine {
    pub fn new(config: ProxyConfig) -> Self {
        Self {
            config: RwLock::new(config),
            stats: RwLock::new(ProxyStats::default()),
            client_secure_redirect: build_http_client(false, true),
            client_secure_no_redirect: build_http_client(false, false),
            client_insecure_redirect: build_http_client(true, true),
            client_insecure_no_redirect: build_http_client(true, false),
        }
    }

    pub async fn get_config(&self) -> ProxyConfig {
        self.config
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub async fn update_config(&self, config: ProxyConfig) -> ProxyConfig {
        let mut guard = self
            .config
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = config.clone();
        config
    }

    pub async fn get_stats(&self) -> ProxyStats {
        self.stats
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub async fn execute(&self, req: ProxyRequest) -> Result<ProxyResponse, ProxyError> {
        let started = Instant::now();
        let req_url = req.url.clone();

        let result = self.execute_inner(req, started).await;
        let duration_ms = match &result {
            Ok(resp) => resp.duration_ms,
            Err(_) => started.elapsed().as_millis() as u64,
        };

        self.record_stats(&req_url, duration_ms, result.is_ok());
        result
    }

    async fn execute_inner(
        &self,
        req: ProxyRequest,
        started: Instant,
    ) -> Result<ProxyResponse, ProxyError> {
        let config = self.get_config().await;
        let validated = validate_request(req, &config)?;

        // Only allow invalid TLS certificates for local/private hosts when explicitly enabled.
        let use_insecure_tls =
            config.allow_insecure_localhost_tls && is_local_or_private_host(&validated.host);
        let client = self.select_client(use_insecure_tls, validated.follow_redirects);

        execute_validated(client, validated, started).await
    }

    fn select_client(&self, use_insecure_tls: bool, follow_redirects: bool) -> &Client {
        match (use_insecure_tls, follow_redirects) {
            (true, true) => &self.client_insecure_redirect,
            (true, false) => &self.client_insecure_no_redirect,
            (false, true) => &self.client_secure_redirect,
            (false, false) => &self.client_secure_no_redirect,
        }
    }

    fn record_stats(&self, url: &str, duration_ms: u64, succeeded: bool) {
        let mut stats = self
            .stats
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        stats.total_requests += 1;
        if succeeded {
            stats.succeeded_requests += 1;
        } else {
            stats.failed_requests += 1;
        }
        stats.last_url = Some(url.to_string());
        stats.last_duration_ms = Some(duration_ms);
    }
}

fn build_http_client(insecure_tls: bool, follow_redirects: bool) -> Client {
    let redirect_policy = if follow_redirects {
        reqwest::redirect::Policy::limited(MAX_REDIRECTS)
    } else {
        reqwest::redirect::Policy::none()
    };

    Client::builder()
        .danger_accept_invalid_certs(insecure_tls)
        .redirect(redirect_policy)
        .build()
        .expect("failed to build reqwest HTTP client")
}
