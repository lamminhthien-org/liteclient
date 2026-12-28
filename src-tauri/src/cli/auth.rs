use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::process::Command;

use super::binary::{enriched_path, find_postman_binary, run_postman};
use super::types::{CliActionResult, CliError, CliStatus, WhoamiJson};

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

    let version = run_postman(&["--version"]).await.ok();
    match run_postman(&["whoami", "--json"]).await {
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

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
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
