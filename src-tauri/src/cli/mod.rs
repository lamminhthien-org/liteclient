mod auth;
mod binary;
mod collections;
mod environments;
mod install;
mod logs;
mod sync;
mod types;
mod workspaces;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_sync;

pub use auth::{
    clear_postmanrc_login_at, get_cli_status, login_postman_cli, logout_postman_cli,
    parse_whoami_json, postmanrc_path,
};
pub use binary::{enriched_path, find_postman_binary, postman_binary_candidates};
pub use collections::{
    delete_collection, get_collection, list_collections, parse_collection_detail_json,
    parse_collections_json, update_collection, write_update_collection_workspace_files,
};
pub use environments::{
    get_environment, list_environments, parse_environment_detail_json, parse_environments_json,
    update_environment, write_update_environment_workspace_files,
};
pub use install::{install_postman_cli, installer_url_for, update_postman_cli};
pub use logs::{clear_cli_logs, get_cli_logs};
pub use sync::{sync_local_to_new_workspace, write_local_sync_workspace_files};
pub use types::{
    CliActionResult, CliError, CliLogEntry, CliStatus, CollectionDetail, CollectionItem,
    CollectionSummary, EnvironmentDetail, EnvironmentSummary, LocalSyncCollection,
    LocalSyncEnvironment, LocalSyncPayload, SyncResult, UpdateCollectionPayload,
    UpdateCollectionResult, UpdateEnvironmentPayload, UpdateEnvironmentResult, WorkspaceSummary,
};
pub use workspaces::{
    list_workspaces, parse_created_workspace_json, parse_workspaces_json, sanitize_fs_name,
};
