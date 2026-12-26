//! Native HTTP/HTTPS proxy subsystem for LiteClient.
//!
//! Executes API requests from the Rust backend using `reqwest`, bypassing
//! browser CORS restrictions and supporting self-signed TLS certificates on
//! local/private hosts.
//!
//! # Modules
//! - [`client`]: [`ProxyEngine`] execution, redirect handling, and request stats.
//! - [`matcher`]: URL/host classification rules (localhost, private IP, bypass,
//!   and Postman/auth host protection).
//! - [`types`]: Serializable IPC request, response, configuration, stats, and
//!   error types.

/// Asynchronous HTTP/HTTPS request executor and runtime state.
pub mod client;
/// Host and URL matching predicates governing proxy routing.
pub mod matcher;
/// Serializable data structures and error types for the proxy IPC boundary.
pub mod types;

pub use client::ProxyEngine;
pub use matcher::{
    host_matches_pattern, is_local_or_private_host, is_postman_or_auth_host, should_proxy_url,
};
pub use types::{ProxyConfig, ProxyError, ProxyMode, ProxyRequest, ProxyResponse, ProxyStats};
