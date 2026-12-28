use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use super::types::CliLogEntry;

const MAX_CLI_LOGS: usize = 200;
const MAX_LOG_OUTPUT_BYTES: usize = 64 * 1024;

static CLI_LOGS: OnceLock<Mutex<VecDeque<CliLogEntry>>> = OnceLock::new();
static NEXT_LOG_ID: AtomicU64 = AtomicU64::new(1);

fn cli_logs_store() -> &'static Mutex<VecDeque<CliLogEntry>> {
    CLI_LOGS.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_CLI_LOGS)))
}

fn truncate_log_output(s: &str) -> String {
    if s.len() <= MAX_LOG_OUTPUT_BYTES {
        return s.to_string();
    }
    let mut end = MAX_LOG_OUTPUT_BYTES;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}...\n[truncated {} bytes]", &s[..end], s.len() - end)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn record_cli_log(
    args: &[&str],
    cwd: Option<&Path>,
    exit_code: Option<i32>,
    success: bool,
    duration_ms: u64,
    stdout: &str,
    stderr: &str,
    error: Option<String>,
) {
    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let id = NEXT_LOG_ID.fetch_add(1, Ordering::Relaxed);
    let arg_strings: Vec<String> = args.iter().map(|a| (*a).to_string()).collect();
    let command = if arg_strings.is_empty() {
        "postman".to_string()
    } else {
        format!("postman {}", arg_strings.join(" "))
    };
    let entry = CliLogEntry {
        id,
        timestamp_ms,
        command,
        args: arg_strings,
        cwd: cwd.map(|p| p.display().to_string()),
        exit_code,
        success,
        duration_ms,
        stdout: truncate_log_output(stdout),
        stderr: truncate_log_output(stderr),
        error,
    };
    if let Ok(mut guard) = cli_logs_store().lock() {
        if guard.len() >= MAX_CLI_LOGS {
            guard.pop_front();
        }
        guard.push_back(entry);
    }
}

pub fn get_cli_logs() -> Vec<CliLogEntry> {
    cli_logs_store()
        .lock()
        .map(|guard| guard.iter().rev().cloned().collect())
        .unwrap_or_default()
}

pub fn clear_cli_logs() {
    if let Ok(mut guard) = cli_logs_store().lock() {
        guard.clear();
    }
}
