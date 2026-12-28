use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use tokio::process::Command;

use super::logs::record_cli_log;
use super::types::CliError;

const CLI_COMMAND_TIMEOUT_SECS: u64 = 45;

/// Returns standard install candidate paths for the `postman` CLI binary.
pub fn postman_binary_candidates(
    is_windows: bool,
    home: Option<&str>,
    local_app_data: Option<&str>,
    user_profile: Option<&str>,
) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if is_windows {
        if let Some(lad) = local_app_data.filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(lad).join("Postman CLI").join("postman.exe"));
            candidates.push(
                PathBuf::from(lad)
                    .join("Microsoft")
                    .join("WindowsApps")
                    .join("postman.exe"),
            );
        }
        let profile = user_profile.or(home);
        if let Some(prof) = profile.filter(|s| !s.trim().is_empty()) {
            candidates.push(
                PathBuf::from(prof)
                    .join(".postman-cli")
                    .join("postman.exe"),
            );
            candidates.push(
                PathBuf::from(prof)
                    .join(".local")
                    .join("bin")
                    .join("postman.exe"),
            );
            candidates.push(
                PathBuf::from(prof)
                    .join("AppData")
                    .join("Local")
                    .join("Postman CLI")
                    .join("postman.exe"),
            );
        }
    } else {
        candidates.push(PathBuf::from("/opt/homebrew/bin/postman"));
        candidates.push(PathBuf::from("/usr/local/bin/postman"));
        if let Some(h) = home.filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(h).join(".local/bin/postman"));
            candidates.push(PathBuf::from(h).join(".postman-cli/postman"));
        }
    }
    candidates
}

/// Resolves the `postman` CLI executable path across macOS, Linux, and Windows.
pub fn find_postman_binary() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("POSTMAN_CLI_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    let home = std::env::var("HOME").ok();
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let user_profile = std::env::var("USERPROFILE").ok();

    // Check common install paths first so GUI launches (which may have a minimal PATH) still work.
    let candidates = postman_binary_candidates(
        cfg!(target_os = "windows"),
        home.as_deref(),
        local_app_data.as_deref(),
        user_profile.as_deref(),
    );

    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }

    // Fall back to PATH lookup via `which` / `where` semantics.
    let bin_names: &[&str] = if cfg!(target_os = "windows") {
        &["postman.exe", "postman.cmd", "postman"]
    } else {
        &["postman"]
    };

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in bin_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

/// Returns an enriched PATH string so GUI-launched child processes can find system tools
/// (e.g. `/usr/bin/open`, `curl`, `tar`, `brew`) and user-local binaries (`~/.local/bin`).
pub fn enriched_path() -> String {
    let mut entries: Vec<String> = Vec::new();
    if let Ok(existing) = std::env::var("PATH") {
        for part in existing.split(':').filter(|s| !s.is_empty()) {
            entries.push(part.to_string());
        }
    }
    let mut extras = vec![
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
        "/usr/bin".to_string(),
        "/bin".to_string(),
        "/usr/sbin".to_string(),
        "/sbin".to_string(),
    ];
    if let Ok(home) = std::env::var("HOME") {
        extras.insert(0, format!("{home}/.local/bin"));
    }
    for extra in extras {
        if !entries.iter().any(|e| e == &extra) {
            entries.push(extra);
        }
    }
    entries.join(":")
}

pub(super) async fn run_postman(args: &[&str]) -> Result<String, CliError> {
    run_postman_in_dir(args, None).await
}

pub(super) async fn run_postman_in_dir(
    args: &[&str],
    dir: Option<&Path>,
) -> Result<String, CliError> {
    let started = Instant::now();
    let bin = match find_postman_binary() {
        Some(b) => b,
        None => {
            record_cli_log(
                args,
                dir,
                None,
                false,
                started.elapsed().as_millis() as u64,
                "",
                "",
                Some(CliError::BinaryNotFound.to_string()),
            );
            return Err(CliError::BinaryNotFound);
        }
    };
    tracing::debug!(bin = %bin.display(), ?args, ?dir, "Executing postman CLI");

    let mut cmd = Command::new(&bin);
    cmd.args(args)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if !cfg!(target_os = "windows") {
        cmd.env("PATH", enriched_path());
    }

    if let Some(cwd) = dir {
        cmd.current_dir(cwd);
    }

    let output = match tokio::time::timeout(
        Duration::from_secs(CLI_COMMAND_TIMEOUT_SECS),
        cmd.output(),
    )
    .await
    {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            let msg = err.to_string();
            record_cli_log(
                args,
                dir,
                None,
                false,
                started.elapsed().as_millis() as u64,
                "",
                "",
                Some(format!("Spawn failed: {msg}")),
            );
            return Err(CliError::SpawnFailed(msg));
        }
        Err(_) => {
            record_cli_log(
                args,
                dir,
                None,
                false,
                started.elapsed().as_millis() as u64,
                "",
                "",
                Some(format!("Timed out after {CLI_COMMAND_TIMEOUT_SECS}s")),
            );
            return Err(CliError::TimedOut(CLI_COMMAND_TIMEOUT_SECS));
        }
    };

    let duration_ms = started.elapsed().as_millis() as u64;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let exit_code = output.status.code();

    if !output.status.success() {
        let code = exit_code.unwrap_or(-1);
        let msg = if !stderr.is_empty() {
            stderr.clone()
        } else {
            stdout.clone()
        };
        record_cli_log(
            args,
            dir,
            Some(code),
            false,
            duration_ms,
            &stdout,
            &stderr,
            Some(msg.clone()),
        );
        return Err(CliError::CommandFailed {
            status: code,
            stderr: msg,
        });
    }

    record_cli_log(
        args,
        dir,
        exit_code,
        true,
        duration_ms,
        &stdout,
        &stderr,
        None,
    );
    Ok(stdout)
}
