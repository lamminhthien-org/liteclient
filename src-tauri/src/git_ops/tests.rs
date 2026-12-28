use super::*;
use std::path::PathBuf;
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
    assert_eq!(sanitize_filename("my-api").unwrap(), "my-api.json");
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
