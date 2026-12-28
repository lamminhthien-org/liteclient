mod repo;
mod sync;

#[cfg(test)]
mod tests;

use std::fs;
use std::path::Path;
use std::process::Output;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

pub use repo::{git_init_or_clone, git_status};
pub use sync::{git_commit_and_push, git_export_collections, git_import_collections, git_pull};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusInfo {
    pub is_git_repo: bool,
    pub repo_path: String,
    pub branch: String,
    pub remote_url: Option<String>,
    pub changed_files: Vec<String>,
    pub recent_commits: Vec<String>,
    pub git_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCollectionFile {
    pub filename: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitResult {
    pub committed: bool,
    pub pushed: bool,
    pub output: String,
}

pub(crate) async fn run_git(cwd: Option<&Path>, args: &[&str]) -> Result<Output, String> {
    let mut cmd = Command::new("git");
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    cmd.args(args);
    cmd.output()
        .await
        .map_err(|err| format!("Failed to execute git: {err}"))
}

pub(crate) fn format_output(output: &Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => String::new(),
    }
}

pub(crate) async fn is_git_available() -> bool {
    match run_git(None, &["--version"]).await {
        Ok(out) => out.status.success(),
        Err(_) => false,
    }
}

pub(crate) async fn is_inside_git_work_tree(path: &Path) -> bool {
    if !path.is_dir() {
        return false;
    }
    match run_git(Some(path), &["rev-parse", "--is-inside-work-tree"]).await {
        Ok(out) if out.status.success() => {
            String::from_utf8_lossy(&out.stdout).trim() == "true"
        }
        _ => false,
    }
}

pub(crate) fn is_empty_dir(path: &Path) -> bool {
    if !path.is_dir() {
        return false;
    }
    match fs::read_dir(path) {
        Ok(mut entries) => entries.next().is_none(),
        Err(_) => false,
    }
}

pub(crate) fn sanitize_filename(raw: &str) -> Result<String, String> {
    let mut cleaned = raw
        .replace('\0', "")
        .replace("..", "")
        .replace('/', "")
        .replace('\\', "");
    cleaned = cleaned.trim().trim_start_matches('.').trim().to_string();

    if cleaned.is_empty() {
        return Err("Collection filename cannot be empty".to_string());
    }

    if !cleaned.to_ascii_lowercase().ends_with(".json") {
        cleaned.push_str(".json");
    }

    Ok(cleaned)
}

pub(crate) fn normalize_optional(value: Option<String>) -> Option<String> {
    value
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
