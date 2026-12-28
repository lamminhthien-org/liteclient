use std::fs;
use std::path::{Path, PathBuf};

use super::{
    format_output, is_empty_dir, is_git_available, is_inside_git_work_tree, normalize_optional,
    run_git, GitStatusInfo,
};

pub async fn git_status(repo_path: String) -> Result<GitStatusInfo, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    let git_available = is_git_available().await;
    if !git_available {
        return Ok(GitStatusInfo {
            is_git_repo: false,
            repo_path,
            branch: String::new(),
            remote_url: None,
            changed_files: Vec::new(),
            recent_commits: Vec::new(),
            git_available: false,
        });
    }

    let path = Path::new(&repo_path);
    if !is_inside_git_work_tree(path).await {
        return Ok(GitStatusInfo {
            is_git_repo: false,
            repo_path,
            branch: String::new(),
            remote_url: None,
            changed_files: Vec::new(),
            recent_commits: Vec::new(),
            git_available: true,
        });
    }

    let branch = match run_git(Some(path), &["symbolic-ref", "--short", "HEAD"]).await {
        Ok(out) if out.status.success() => {
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        _ => match run_git(Some(path), &["rev-parse", "--abbrev-ref", "HEAD"]).await {
            Ok(out) if out.status.success() => {
                String::from_utf8_lossy(&out.stdout).trim().to_string()
            }
            _ => String::new(),
        },
    };

    let remote_url = match run_git(Some(path), &["remote", "get-url", "origin"]).await {
        Ok(out) if out.status.success() => {
            let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if url.is_empty() {
                None
            } else {
                Some(url)
            }
        }
        _ => None,
    };

    let changed_files = match run_git(Some(path), &["status", "--porcelain"]).await {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim_end().to_string())
            .filter(|l| !l.is_empty())
            .collect(),
        _ => Vec::new(),
    };

    let recent_commits = match run_git(Some(path), &["log", "-n", "10", "--oneline"]).await {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect(),
        _ => Vec::new(),
    };

    Ok(GitStatusInfo {
        is_git_repo: true,
        repo_path,
        branch,
        remote_url,
        changed_files,
        recent_commits,
        git_available: true,
    })
}

pub async fn git_init_or_clone(
    repo_path: String,
    remote_url: Option<String>,
    branch: Option<String>,
) -> Result<GitStatusInfo, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    if !is_git_available().await {
        return Err("Git is not installed or not available in PATH".to_string());
    }

    let remote_url = normalize_optional(remote_url);
    let branch = normalize_optional(branch);
    let path = PathBuf::from(&repo_path);

    let should_clone = remote_url.is_some() && (!path.exists() || is_empty_dir(&path));

    if should_clone {
        let url = remote_url.as_deref().unwrap();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                fs::create_dir_all(parent)
                    .map_err(|err| format!("Failed to create parent directory: {err}"))?;
            }
        }

        let out = if let Some(ref b) = branch {
            run_git(None, &["clone", "-b", b.as_str(), url, &repo_path]).await?
        } else {
            run_git(None, &["clone", url, &repo_path]).await?
        };

        if !out.status.success() {
            return Err(format!("git clone failed: {}", format_output(&out)));
        }
    } else {
        if !path.exists() {
            fs::create_dir_all(&path)
                .map_err(|err| format!("Failed to create repository directory: {err}"))?;
        }

        if !is_inside_git_work_tree(&path).await {
            let init_out = if let Some(ref b) = branch {
                let res = run_git(Some(&path), &["init", "-b", b.as_str()]).await?;
                if res.status.success() {
                    res
                } else {
                    run_git(Some(&path), &["init"]).await?
                }
            } else {
                run_git(Some(&path), &["init"]).await?
            };

            if !init_out.status.success() {
                return Err(format!("git init failed: {}", format_output(&init_out)));
            }
        }

        if let Some(ref url) = remote_url {
            let has_origin = match run_git(Some(&path), &["remote", "get-url", "origin"]).await {
                Ok(out) => out.status.success(),
                Err(_) => false,
            };

            let remote_out = if has_origin {
                run_git(Some(&path), &["remote", "set-url", "origin", url.as_str()]).await?
            } else {
                run_git(Some(&path), &["remote", "add", "origin", url.as_str()]).await?
            };

            if !remote_out.status.success() {
                return Err(format!(
                    "Failed to configure origin remote: {}",
                    format_output(&remote_out)
                ));
            }
        }
    }

    git_status(repo_path).await
}
