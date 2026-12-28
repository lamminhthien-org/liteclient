import { invoke, state } from "./state.js";
import { escapeHtml } from "./utils.js";

export const cliLogsViewEl = document.getElementById("cli-logs-view");
const cliLogsListEl = document.getElementById("cli-logs-list");
const cliLogsDetailEl = document.getElementById("cli-logs-detail");
const cliLogsCountEl = document.getElementById("cli-logs-count");
const cliLogsFilterEl = document.getElementById("cli-logs-filter");
const cliLogsRefreshBtn = document.getElementById("cli-logs-refresh-btn");
const cliLogsClearBtn = document.getElementById("cli-logs-clear-btn");

const cliLogsState = {
  entries: [],
  selectedId: null,
  statusFilter: "all",
  search: "",
};

function formatCliLogTime(tsMs) {
  if (!tsMs) return "--:--:--";
  const d = new Date(tsMs);
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function getFilteredCliLogs() {
  const q = cliLogsState.search.trim().toLowerCase();
  return cliLogsState.entries.filter((entry) => {
    if (cliLogsState.statusFilter === "ok" && !entry.success) return false;
    if (cliLogsState.statusFilter === "err" && entry.success) return false;
    if (!q) return true;
    return (
      (entry.command || "").toLowerCase().includes(q) ||
      (entry.stdout || "").toLowerCase().includes(q) ||
      (entry.stderr || "").toLowerCase().includes(q) ||
      (entry.error || "").toLowerCase().includes(q)
    );
  });
}

function renderCliLogDetail() {
  if (!cliLogsDetailEl) return;
  const entry = cliLogsState.entries.find((e) => e.id === cliLogsState.selectedId);
  if (!entry) {
    cliLogsDetailEl.innerHTML =
      '<div class="empty-state">Select a CLI log entry to inspect stdout, stderr, and metadata.</div>';
    return;
  }

  const statusClass = entry.success ? "cli-log-badge-ok" : "cli-log-badge-err";
  const statusText = entry.success
    ? `OK (exit ${entry.exitCode ?? 0})`
    : `FAILED${entry.exitCode != null ? ` (exit ${entry.exitCode})` : ""}`;

  cliLogsDetailEl.innerHTML = `
    <div class="cli-log-detail-header">
      <div class="cli-log-detail-cmd-row">
        <span class="cli-log-badge ${statusClass}">${escapeHtml(statusText)}</span>
        <code class="cli-log-detail-cmd">${escapeHtml(entry.command || "")}</code>
        <button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-cmd">Copy</button>
      </div>
      <div class="cli-log-detail-meta">
        <span>Time: ${escapeHtml(new Date(entry.timestampMs || 0).toLocaleString())}</span>
        <span>Duration: ${escapeHtml(String(entry.durationMs ?? 0))} ms</span>
        ${entry.cwd ? `<span>CWD: <code>${escapeHtml(entry.cwd)}</code></span>` : ""}
      </div>
    </div>
    ${
      entry.error
        ? `<div class="cli-log-section">
            <div class="cli-log-section-title">Error</div>
            <pre class="cli-log-pre cli-log-pre-err">${escapeHtml(entry.error)}</pre>
          </div>`
        : ""
    }
    <div class="cli-log-section">
      <div class="cli-log-section-header">
        <span class="cli-log-section-title">stdout</span>
        ${entry.stdout ? '<button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-stdout">Copy</button>' : ""}
      </div>
      <pre class="cli-log-pre">${entry.stdout ? escapeHtml(entry.stdout) : "(empty)"}</pre>
    </div>
    ${
      entry.stderr
        ? `<div class="cli-log-section">
            <div class="cli-log-section-header">
              <span class="cli-log-section-title">stderr</span>
              <button type="button" class="btn btn-ghost btn-xs" id="cli-log-copy-stderr">Copy</button>
            </div>
            <pre class="cli-log-pre cli-log-pre-err">${escapeHtml(entry.stderr)}</pre>
          </div>`
        : ""
    }
  `;

  const copyCmdBtn = document.getElementById("cli-log-copy-cmd");
  if (copyCmdBtn) {
    copyCmdBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(entry.command || "");
    });
  }
  const copyStdoutBtn = document.getElementById("cli-log-copy-stdout");
  if (copyStdoutBtn) {
    copyStdoutBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(entry.stdout || "");
    });
  }
  const copyStderrBtn = document.getElementById("cli-log-copy-stderr");
  if (copyStderrBtn) {
    copyStderrBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(entry.stderr || "");
    });
  }
}

function renderCliLogsList() {
  if (!cliLogsListEl) return;
  const filtered = getFilteredCliLogs();
  if (cliLogsCountEl) {
    cliLogsCountEl.textContent = String(filtered.length);
  }

  if (!filtered.length) {
    cliLogsListEl.innerHTML = cliLogsState.entries.length
      ? '<div class="empty-state">No CLI logs match the current filter.</div>'
      : '<div class="empty-state">No Postman CLI commands recorded yet.</div>';
    renderCliLogDetail();
    return;
  }

  if (!filtered.some((e) => e.id === cliLogsState.selectedId)) {
    cliLogsState.selectedId = filtered[0].id;
  }

  cliLogsListEl.innerHTML = filtered
    .map((entry) => {
      const active = entry.id === cliLogsState.selectedId ? " active" : "";
      const statusClass = entry.success ? "cli-log-badge-ok" : "cli-log-badge-err";
      const statusLabel = entry.success ? "OK" : "ERR";
      return `
        <button type="button" class="cli-log-row${active}" data-cli-log-id="${entry.id}">
          <span class="cli-log-badge ${statusClass}">${statusLabel}</span>
          <span class="cli-log-time">${escapeHtml(formatCliLogTime(entry.timestampMs))}</span>
          <span class="cli-log-cmd">${escapeHtml(entry.command || "")}</span>
          <span class="cli-log-dur">${escapeHtml(String(entry.durationMs ?? 0))}ms</span>
        </button>
      `;
    })
    .join("");

  cliLogsListEl.querySelectorAll(".cli-log-row").forEach((row) => {
    row.addEventListener("click", () => {
      cliLogsState.selectedId = Number(row.dataset.cliLogId);
      renderCliLogsList();
    });
  });

  renderCliLogDetail();
}

export async function loadCliLogs() {
  try {
    const logs = await invoke("get_cli_logs");
    cliLogsState.entries = Array.isArray(logs) ? logs : [];
    renderCliLogsList();
  } catch (err) {
    if (cliLogsListEl) {
      cliLogsListEl.innerHTML = `<div class="empty-state">Failed to load CLI logs: ${escapeHtml(String(err))}</div>`;
    }
  }
}

if (cliLogsFilterEl) {
  cliLogsFilterEl.addEventListener("input", () => {
    cliLogsState.search = cliLogsFilterEl.value || "";
    renderCliLogsList();
  });
}

document.querySelectorAll(".cli-log-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll(".cli-log-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    cliLogsState.statusFilter = pill.dataset.cliLogStatus || "all";
    renderCliLogsList();
  });
});

if (cliLogsRefreshBtn) {
  cliLogsRefreshBtn.addEventListener("click", () => {
    loadCliLogs();
  });
}

if (cliLogsClearBtn) {
  cliLogsClearBtn.addEventListener("click", async () => {
    try {
      await invoke("clear_cli_logs");
      cliLogsState.entries = [];
      cliLogsState.selectedId = null;
      renderCliLogsList();
    } catch (err) {
      console.error("Failed to clear CLI logs:", err);
    }
  });
}

