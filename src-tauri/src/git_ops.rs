//! Git repository operations for version-controlling Postman collections on disk.
//!
//! Shells out to the system `git` binary via `tokio::process::Command` to inspect
//! repository state, initialize or clone a repo, export/import collection JSON
//! files under `collections/`, commit/push changes, and pull from `origin`.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio::sync::OnceCell;

const GIT_COMMAND_TIMEOUT: Duration = Duration::from_secs(60);

static GIT_AVAILABLE: OnceCell<bool> = OnceCell::const_new();

/// Snapshot of a local directory's Git repository state and recent history.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusInfo {
    /// `true` if `repo_path` is inside a valid Git working tree.
    pub is_git_repo: bool,
    /// Trimmed filesystem path inspected.
    pub repo_path: String,
    /// Active branch name (or `"HEAD"` when detached; empty if not a repo).
    pub branch: String,
    /// Configured `origin` remote URL, if any.
    pub remote_url: Option<String>,
    /// Output lines from `git status --porcelain`.
    pub changed_files: Vec<String>,
    /// Up to 10 recent commits from `git log -n 10 --oneline`.
    pub recent_commits: Vec<String>,
    /// `true` if `git --version` succeeded on the host machine.
    pub git_available: bool,
}

/// A serialized Postman collection JSON file exchanged with a Git repository.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCollectionFile {
    /// File name (e.g. `"my-api.postman_collection.json"`).
    pub filename: String,
    /// Raw UTF-8 JSON content of the collection file.
    pub content: String,
}

/// Outcome of a [`git_commit_and_push`] invocation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitResult {
    /// `true` if a new commit was created (`false` when working tree was clean).
    pub committed: bool,
    /// `true` if the commit was pushed to the remote.
    pub pushed: bool,
    /// Combined stdout/stderr output from `git commit` (and `git push`, if requested).
    pub output: String,
}

async fn run_git(cwd: Option<&Path>, args: &[&str]) -> Result<Output, String> {
    let mut cmd = Command::new("git");
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    cmd.args(args);
    cmd.stdin(Stdio::null());
    cmd.kill_on_drop(true);
    match tokio::time::timeout(GIT_COMMAND_TIMEOUT, cmd.output()).await {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(err)) => Err(format!("Failed to execute git: {err}")),
        Err(_) => Err(format!(
            "git {} timed out after {}s",
            args.first().copied().unwrap_or("command"),
            GIT_COMMAND_TIMEOUT.as_secs()
        )),
    }
}

fn format_output(output: &Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => String::new(),
    }
}

async fn is_git_available() -> bool {
    *GIT_AVAILABLE
        .get_or_init(|| async {
            match run_git(None, &["--version"]).await {
                Ok(out) => out.status.success(),
                Err(_) => false,
            }
        })
        .await
}

async fn is_inside_git_work_tree(path: &Path) -> bool {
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

fn is_empty_dir(path: &Path) -> bool {
    if !path.is_dir() {
        return false;
    }
    match fs::read_dir(path) {
        Ok(mut entries) => entries.next().is_none(),
        Err(_) => false,
    }
}

fn sanitize_filename(raw: &str) -> Result<String, String> {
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

fn normalize_optional(value: Option<String>) -> Option<String> {
    value
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Inspects `repo_path` and returns its [`GitStatusInfo`] (branch, remote, dirty files, recent commits).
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

    let (branch, remote_url, changed_files, recent_commits) = tokio::join!(
        async {
            match run_git(Some(path), &["symbolic-ref", "--short", "HEAD"]).await {
                Ok(out) if out.status.success() => {
                    String::from_utf8_lossy(&out.stdout).trim().to_string()
                }
                _ => match run_git(Some(path), &["rev-parse", "--abbrev-ref", "HEAD"]).await {
                    Ok(out) if out.status.success() => {
                        String::from_utf8_lossy(&out.stdout).trim().to_string()
                    }
                    _ => String::new(),
                },
            }
        },
        async {
            match run_git(Some(path), &["remote", "get-url", "origin"]).await {
                Ok(out) if out.status.success() => {
                    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if url.is_empty() {
                        None
                    } else {
                        Some(url)
                    }
                }
                _ => None,
            }
        },
        async {
            match run_git(Some(path), &["status", "--porcelain"]).await {
                Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(|l| l.trim_end().to_string())
                    .filter(|l| !l.is_empty())
                    .collect(),
                _ => Vec::new(),
            }
        },
        async {
            match run_git(Some(path), &["log", "-n", "10", "--oneline"]).await {
                Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect(),
                _ => Vec::new(),
            }
        },
    );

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

/// Clones `remote_url` into `repo_path` (if missing or empty) or initializes a new Git repo
/// and configures `origin` if `remote_url` is provided.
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

/// Writes each [`GitCollectionFile`] under `<repo_path>/collections/` with sanitized `.json` filenames.
///
/// Returns the relative paths written (e.g. `collections/users.json`).
pub async fn git_export_collections(
    repo_path: String,
    collections: Vec<GitCollectionFile>,
) -> Result<Vec<String>, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let collections_dir = Path::new(&repo_path).join("collections");
        fs::create_dir_all(&collections_dir)
            .map_err(|err| format!("Failed to create collections directory: {err}"))?;

        let mut written = Vec::with_capacity(collections.len());
        for collection in collections {
            let safe_name = sanitize_filename(&collection.filename)?;
            let file_path = collections_dir.join(&safe_name);
            fs::write(&file_path, collection.content.as_bytes())
                .map_err(|err| format!("Failed to write {}: {err}", file_path.display()))?;
            written.push(format!("collections/{safe_name}"));
        }

        Ok(written)
    })
    .await
    .map_err(|err| format!("Export task failed: {err}"))?
}

/// Reads all `.json` files from `<repo_path>/collections/` and any top-level
/// `*.postman_collection.json` files in `repo_path`, sorted by filename.
pub async fn git_import_collections(repo_path: String) -> Result<Vec<GitCollectionFile>, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let root = Path::new(&repo_path);
        if !root.is_dir() {
            return Err(format!("Repository path does not exist: {repo_path}"));
        }

        let mut results = Vec::new();
        let mut seen_filenames = HashSet::new();

        let collections_dir = root.join("collections");
        if collections_dir.is_dir() {
            let entries = fs::read_dir(&collections_dir)
                .map_err(|err| format!("Failed to read collections directory: {err}"))?;
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if name.to_ascii_lowercase().ends_with(".json") {
                            let content = fs::read_to_string(&path).map_err(|err| {
                                format!("Failed to read {}: {err}", path.display())
                            })?;
                            seen_filenames.insert(name.to_string());
                            results.push(GitCollectionFile {
                                filename: name.to_string(),
                                content,
                            });
                        }
                    }
                }
            }
        }

        let root_entries = fs::read_dir(root)
            .map_err(|err| format!("Failed to read repository directory: {err}"))?;
        for entry in root_entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.to_ascii_lowercase().ends_with(".postman_collection.json")
                        && !seen_filenames.contains(name)
                    {
                        let content = fs::read_to_string(&path)
                            .map_err(|err| format!("Failed to read {}: {err}", path.display()))?;
                        seen_filenames.insert(name.to_string());
                        results.push(GitCollectionFile {
                            filename: name.to_string(),
                            content,
                        });
                    }
                }
            }
        }

        results.sort_by(|a, b| a.filename.cmp(&b.filename));
        Ok(results)
    })
    .await
    .map_err(|err| format!("Import task failed: {err}"))?
}

/// Stages all changes (`git add -A`), commits with `message`, and optionally pushes to `origin`.
pub async fn git_commit_and_push(
    repo_path: String,
    message: String,
    push: bool,
    branch: Option<String>,
) -> Result<GitCommitResult, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("Commit message is required".to_string());
    }

    let path = Path::new(&repo_path);
    if !is_inside_git_work_tree(path).await {
        return Err(format!("Not a git repository: {repo_path}"));
    }

    let add_out = run_git(Some(path), &["add", "-A"]).await?;
    if !add_out.status.success() {
        return Err(format!("git add failed: {}", format_output(&add_out)));
    }

    let diff_out = run_git(Some(path), &["diff", "--cached", "--quiet"]).await?;
    if diff_out.status.success() {
        return Ok(GitCommitResult {
            committed: false,
            pushed: false,
            output: "No changes to commit".to_string(),
        });
    }

    let commit_out = run_git(Some(path), &["commit", "-m", &message]).await?;
    if !commit_out.status.success() {
        return Err(format!("git commit failed: {}", format_output(&commit_out)));
    }

    let mut combined_output = format_output(&commit_out);
    let mut pushed = false;

    if push {
        let branch = normalize_optional(branch);
        let push_out = if let Some(ref b) = branch {
            run_git(Some(path), &["push", "-u", "origin", b.as_str()]).await?
        } else {
            run_git(Some(path), &["push"]).await?
        };

        if !push_out.status.success() {
            return Err(format!("git push failed: {}", format_output(&push_out)));
        }

        let push_text = format_output(&push_out);
        if !push_text.is_empty() {
            if !combined_output.is_empty() {
                combined_output.push('\n');
            }
            combined_output.push_str(&push_text);
        }
        pushed = true;
    }

    Ok(GitCommitResult {
        committed: true,
        pushed,
        output: combined_output,
    })
}

/// Runs `git pull` (or `git pull origin <branch>`) in `repo_path` and returns command output.
pub async fn git_pull(repo_path: String, branch: Option<String>) -> Result<String, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

    let path = Path::new(&repo_path);
    if !is_inside_git_work_tree(path).await {
        return Err(format!("Not a git repository: {repo_path}"));
    }

    let branch = normalize_optional(branch);
    let pull_out = if let Some(ref b) = branch {
        run_git(Some(path), &["pull", "origin", b.as_str()]).await?
    } else {
        run_git(Some(path), &["pull"]).await?
    };

    if !pull_out.status.success() {
        return Err(format!("git pull failed: {}", format_output(&pull_out)));
    }

    let text = format_output(&pull_out);
    if text.is_empty() {
        Ok("Already up to date.".to_string())
    } else {
        Ok(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time went backwards")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "liteclient_git_ops_{label}_{}_{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn sanitize_filename_prevents_traversal_and_ensures_json_suffix() {
        assert_eq!(
            sanitize_filename("my-api").unwrap(),
            "my-api.json"
        );
        assert_eq!(
            sanitize_filename("my-api.postman_collection.json").unwrap(),
            "my-api.postman_collection.json"
        );
        assert_eq!(
            sanitize_filename("../../etc/passwd").unwrap(),
            "etcpasswd.json"
        );
        assert_eq!(
            sanitize_filename("..\\..\\secret\\col.json").unwrap(),
            "secretcol.json"
        );
        assert!(sanitize_filename("..///\\\\").is_err());
        assert!(sanitize_filename("   ").is_err());
    }

    #[tokio::test]
    async fn init_export_import_status_and_commit_flow() {
        let temp_dir = make_temp_dir("flow");
        let repo_str = temp_dir.to_string_lossy().to_string();

        // Init repo
        let status = git_init_or_clone(repo_str.clone(), None, Some("main".to_string()))
            .await
            .expect("git init");
        assert!(status.git_available);
        assert!(status.is_git_repo);
        assert_eq!(status.branch, "main");
        assert!(status.changed_files.is_empty());

        // Configure local git identity so commit succeeds in any environment
        run_git(Some(&temp_dir), &["config", "user.email", "test@example.com"])
            .await
            .expect("set email");
        run_git(Some(&temp_dir), &["config", "user.name", "Test User"])
            .await
            .expect("set name");

        // Export collections
        let written = git_export_collections(
            repo_str.clone(),
            vec![
                GitCollectionFile {
                    filename: "demo-api.postman_collection.json".to_string(),
                    content: r#"{"info":{"name":"Demo API"}}"#.to_string(),
                },
                GitCollectionFile {
                    filename: "../escape/users".to_string(),
                    content: r#"{"info":{"name":"Users"}}"#.to_string(),
                },
            ],
        )
        .await
        .expect("export collections");

        assert_eq!(
            written,
            vec![
                "collections/demo-api.postman_collection.json",
                "collections/escapeusers.json"
            ]
        );

        // Import collections (also test root *.postman_collection.json pickup)
        fs::write(
            temp_dir.join("root.postman_collection.json"),
            r#"{"info":{"name":"Root"}}"#,
        )
        .expect("write root collection");

        let imported = git_import_collections(repo_str.clone())
            .await
            .expect("import collections");
        assert_eq!(imported.len(), 3);
        assert_eq!(imported[0].filename, "demo-api.postman_collection.json");
        assert_eq!(imported[1].filename, "escapeusers.json");
        assert_eq!(imported[2].filename, "root.postman_collection.json");

        // Status should show changed files
        let status_dirty = git_status(repo_str.clone()).await.expect("status dirty");
        assert!(!status_dirty.changed_files.is_empty());

        // Commit changes (without push)
        let commit_res = git_commit_and_push(
            repo_str.clone(),
            "Add test collections".to_string(),
            false,
            None,
        )
        .await
        .expect("commit");
        assert!(commit_res.committed);
        assert!(!commit_res.pushed);

        // Second commit with no changes should return committed: false
        let noop_res = git_commit_and_push(
            repo_str.clone(),
            "No-op commit".to_string(),
            false,
            None,
        )
        .await
        .expect("noop commit");
        assert!(!noop_res.committed);
        assert!(!noop_res.pushed);

        // Status after commit should be clean and have 1 recent commit
        let status_clean = git_status(repo_str).await.expect("status clean");
        assert!(status_clean.changed_files.is_empty());
        assert_eq!(status_clean.recent_commits.len(), 1);
        assert!(status_clean.recent_commits[0].contains("Add test collections"));

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
