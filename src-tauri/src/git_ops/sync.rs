use std::collections::HashSet;
use std::fs;
use std::path::Path;

use super::{
    format_output, is_inside_git_work_tree, normalize_optional, run_git, sanitize_filename,
    GitCollectionFile, GitCommitResult,
};

pub async fn git_export_collections(
    repo_path: String,
    collections: Vec<GitCollectionFile>,
) -> Result<Vec<String>, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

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
}

pub async fn git_import_collections(repo_path: String) -> Result<Vec<GitCollectionFile>, String> {
    let repo_path = repo_path.trim().to_string();
    if repo_path.is_empty() {
        return Err("Repository path is required".to_string());
    }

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

    let root_entries =
        fs::read_dir(root).map_err(|err| format!("Failed to read repository directory: {err}"))?;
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
}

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
