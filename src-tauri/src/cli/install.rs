use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use super::auth::get_cli_status;
use super::binary::{enriched_path, find_postman_binary};
use super::types::{CliActionResult, CliError};

/// Returns the official Postman CLI installer script URL for the given OS and CPU architecture.
pub fn installer_url_for(os: &str, arch: &str) -> Result<&'static str, CliError> {
    match (os, arch) {
        ("macos", "aarch64") => Ok("https://dl-cli.pstmn.io/install/osx_arm64.sh"),
        ("macos", "x86_64") => Ok("https://dl-cli.pstmn.io/install/osx_64.sh"),
        ("linux", "aarch64") => Ok("https://dl-cli.pstmn.io/install/linux_arm64.sh"),
        ("linux", "x86_64") => Ok("https://dl-cli.pstmn.io/install/linux64.sh"),
        ("windows", _) => Ok("https://dl-cli.pstmn.io/install/win64.ps1"),
        _ => Err(CliError::SpawnFailed(format!(
            "Automatic Postman CLI install is not supported on {os}/{arch}."
        ))),
    }
}

/// Downloads and runs the official Postman CLI installer non-interactively (no terminal needed).
/// On macOS/Linux, the official installer installs into `/usr/local/bin` if writable without sudo,
/// otherwise into `$HOME/.local/bin` automatically.
pub async fn install_postman_cli() -> Result<CliActionResult, CliError> {
    let url = installer_url_for(std::env::consts::OS, std::env::consts::ARCH)?;
    tracing::info!(url = %url, "Downloading official Postman CLI installer");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| CliError::SpawnFailed(format!("Failed to create HTTP client: {e}")))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to download installer: {e}")))?;

    if !resp.status().is_success() {
        return Err(CliError::SpawnFailed(format!(
            "Installer download failed with HTTP {}",
            resp.status()
        )));
    }

    let script = resp
        .text()
        .await
        .map_err(|e| CliError::SpawnFailed(format!("Failed to read installer script: {e}")))?;

    let output = if cfg!(target_os = "windows") {
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

        tokio::time::timeout(Duration::from_secs(180), cmd.output())
            .await
            .map_err(|_| {
                CliError::SpawnFailed("Postman CLI installation timed out after 3 minutes.".into())
            })?
            .map_err(|e| CliError::SpawnFailed(format!("Failed to run PowerShell installer: {e}")))?
    } else {
        let mut child = Command::new("/bin/sh")
            .arg("-s")
            .env("PATH", enriched_path())
            .env("POSTMAN_CLI_YES", "1")
            .env("POSTMAN_CLI_INSTALL_SOURCE", "liteclient")
            .env("NO_COLOR", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| CliError::SpawnFailed(format!("Failed to start installer shell: {e}")))?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(script.as_bytes())
                .await
                .map_err(|e| {
                    CliError::SpawnFailed(format!("Failed to pipe installer script: {e}"))
                })?;
            let _ = stdin.shutdown().await;
        }

        tokio::time::timeout(Duration::from_secs(180), child.wait_with_output())
            .await
            .map_err(|_| {
                CliError::SpawnFailed("Postman CLI installation timed out after 3 minutes.".into())
            })?
            .map_err(|e| CliError::SpawnFailed(format!("Failed to finish installer: {e}")))?
    };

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
    if !status.installed {
        return Err(CliError::SpawnFailed(
            "Installer finished, but the `postman` binary could not be located.".to_string(),
        ));
    }

    Ok(CliActionResult {
        status,
        output: if stdout.is_empty() { None } else { Some(stdout) },
    })
}

/// Updates an existing Postman CLI installation using `postman update`, falling back to
/// the official cross-platform installer if `postman update` fails or CLI is not yet installed.
pub async fn update_postman_cli() -> Result<CliActionResult, CliError> {
    let Some(bin) = find_postman_binary() else {
        tracing::info!("Postman CLI not found during update; running official installer");
        return install_postman_cli().await;
    };

    tracing::info!(bin = %bin.display(), "Updating Postman CLI via `postman update`");
    let mut cmd = Command::new(&bin);
    cmd.arg("update")
        .env("POSTMAN_CLI_YES", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if !cfg!(target_os = "windows") {
        cmd.env("PATH", enriched_path());
    }

    let update_attempt = tokio::time::timeout(Duration::from_secs(180), cmd.output()).await;

    if let Ok(Ok(output)) = update_attempt {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let status = get_cli_status().await;
            return Ok(CliActionResult {
                status,
                output: if stdout.is_empty() { None } else { Some(stdout) },
            });
        }
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        tracing::warn!(%stderr, "`postman update` failed; falling back to official installer");
    } else {
        tracing::warn!(
            "`postman update` timed out or failed to spawn; falling back to official installer"
        );
    }

    install_postman_cli().await
}
