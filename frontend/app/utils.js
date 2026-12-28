import { els } from "./dom.js";
import { bodyEngine, state } from "./state.js";

export function setCliStatus(kind, text) {
  els.cliStatus.innerHTML = `<span class="status-dot status-${kind}"></span><span class="status-text"></span>`;
  els.cliStatus.querySelector(".status-text").textContent = text;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function normalizeKeyValueList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter((entry) => entry && entry.disabled !== true)
      .map((entry) => ({
        key: entry.key ?? entry.name ?? "",
        value: entry.value ?? "",
      }))
      .filter((entry) => entry.key);
  }
  if (typeof raw === "object") {
    return Object.entries(raw).map(([key, value]) => ({
      key,
      value: typeof value === "string" ? value : JSON.stringify(value),
    }));
  }
  return [];
}

export function getActiveTab() {
  return state.openTabs.find((t) => t.id === state.activeTabId) || null;
}

export function ensureTabBody(tab) {
  if (!tab) return bodyEngine.createEmptyBodyState();
  if (!tab.body) {
    tab.body = bodyEngine.createEmptyBodyState();
  }
  return tab.body;
}


export function formatBytes(n) {
  if (!Number.isFinite(n)) return "0 B";
  return n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
}


export function renderKeyValueTable(container, rows, emptyMessage) {
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
    return;
  }
  container.innerHTML = rows
    .map(
      (r) =>
        `<div class="kv-row"><div class="kv-key">${escapeHtml(r.key)}</div><div class="kv-val">${escapeHtml(r.value)}</div></div>`
    )
    .join("");
}


export function setGuideStatus(el, text, kind = "") {
  if (!el) return;
  if (!text) {
    el.textContent = "";
    el.className = "guide-status hidden";
    return;
  }
  el.textContent = text;
  el.className = `guide-status${kind ? ` is-${kind}` : ""}`;
}


export async function copyTextWithFeedback(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (__) {
      // ignore
    }
    document.body.removeChild(ta);
  }
  if (btn) {
    const orig = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => {
      btn.textContent = orig;
    }, 1200);
  }
}


export function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

export function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {
    // Ignore quota errors
  }
}


export function showModalStatus(el, text, isError = false) {
  if (!el) return;
  el.className = `sync-status-msg ${isError ? "is-error" : "is-success"}`;
  el.textContent = text;
  el.classList.remove("hidden");
}

export function hideModalStatus(el) {
  if (!el) return;
  el.className = "sync-status-msg hidden";
  el.textContent = "";
}

