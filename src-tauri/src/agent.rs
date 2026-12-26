//! Optional local Postman Desktop Agent lifecycle management.
//!
//! Detects whether a Postman Desktop Agent is already listening on
//! [`POSTMAN_AGENT_PORT`] (`10533`) and, if not, locates a local macOS
//! installation to spawn and stop cleanly with the LiteClient process.

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

/// Default localhost TCP port used by the Postman Desktop Agent (`10533`).
pub const POSTMAN_AGENT_PORT: u16 = 10533;

/// Manages an optional local Postman Desktop Agent process on macOS.
///
/// If an agent is already listening on `localhost:10533`, we reuse it without
/// spawning a duplicate or terminating it on exit. Otherwise, we locate a
/// bundled or installed `Postman Agent` binary, launch it, and stop it cleanly
/// when LiteClient exits.
pub struct PostmanAgentManager {
    child: Mutex<Option<Child>>,
}

impl Default for PostmanAgentManager {
    fn default() -> Self {
        Self::new()
    }
}

impl PostmanAgentManager {
    /// Creates a new [`PostmanAgentManager`] with no spawned child process.
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
        }
    }

    /// Returns true if something is already listening on `127.0.0.1:10533` or `[::1]:10533`.
    pub fn is_port_listening() -> bool {
        let timeout = Duration::from_millis(150);
        let addrs = [
            SocketAddr::from(([127, 0, 0, 1], POSTMAN_AGENT_PORT)),
            SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], POSTMAN_AGENT_PORT)),
        ];
        addrs
            .iter()
            .any(|addr| TcpStream::connect_timeout(addr, timeout).is_ok())
    }

    /// Resolves the Postman Agent executable path using:
    /// 1. `POSTMAN_AGENT_PATH` env var
    /// 2. Bundled `Postman Agent.app` inside the Tauri app's Resources directory
    /// 3. `/Applications/Postman Agent.app/Contents/MacOS/Postman Agent`
    /// 4. `$HOME/Applications/Postman Agent.app/Contents/MacOS/Postman Agent`
    pub fn find_agent_executable(resource_dir: Option<&std::path::Path>) -> Option<PathBuf> {
        if let Ok(env_path) = std::env::var("POSTMAN_AGENT_PATH") {
            let trimmed = env_path.trim();
            if !trimmed.is_empty() {
                let candidate = PathBuf::from(trimmed);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }

        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(res_dir) = resource_dir {
            candidates.push(
                res_dir
                    .join("Postman Agent.app")
                    .join("Contents")
                    .join("MacOS")
                    .join("Postman Agent"),
            );
        }
        candidates.push(PathBuf::from(
            "/Applications/Postman Agent.app/Contents/MacOS/Postman Agent",
        ));
        if let Ok(home) = std::env::var("HOME") {
            candidates.push(
                PathBuf::from(home)
                    .join("Applications")
                    .join("Postman Agent.app")
                    .join("Contents")
                    .join("MacOS")
                    .join("Postman Agent"),
            );
        }

        candidates.into_iter().find(|path| path.is_file())
    }

    /// Ensures the Postman Desktop Agent is running if available on this machine.
    pub fn ensure_started(&self, resource_dir: Option<&std::path::Path>) {
        if Self::is_port_listening() {
            tracing::info!(
                port = POSTMAN_AGENT_PORT,
                "Postman Desktop Agent is already running; reusing existing instance"
            );
            return;
        }

        let Some(exe) = Self::find_agent_executable(resource_dir) else {
            tracing::warn!(
                "Postman Desktop Agent executable not found (install via `brew install --cask postman-agent` or set POSTMAN_AGENT_PATH)"
            );
            return;
        };

        tracing::info!(path = %exe.display(), "Starting Postman Desktop Agent");
        match Command::new(&exe)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(child) => {
                tracing::info!(pid = child.id(), "Postman Desktop Agent started");
                if let Ok(mut guard) = self.child.lock() {
                    *guard = Some(child);
                }
            }
            Err(err) => {
                tracing::error!(
                    path = %exe.display(),
                    error = %err,
                    "Failed to start Postman Desktop Agent"
                );
            }
        }
    }

    /// Cleanly terminates the Postman Desktop Agent if we spawned it.
    pub fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let pid = child.id();
                tracing::info!(pid, "Stopping managed Postman Desktop Agent");
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl Drop for PostmanAgentManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_agent_executable_respects_missing_resource_dir() {
        let _ = PostmanAgentManager::find_agent_executable(None);
    }
}
