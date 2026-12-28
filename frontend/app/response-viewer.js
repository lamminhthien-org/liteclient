import { els } from "./dom.js";
import { scriptEditorEngine, state } from "./state.js";
import { escapeHtml } from "./utils.js";

export function renderResponseCookies(cookies) {
  els.resCookiesCount.textContent = cookies.length ? `(${cookies.length})` : "";
  if (!cookies.length) {
    els.resCookiesTable.innerHTML = `<div class="empty-state">No cookies received in this response.</div>`;
    return;
  }
  const rowsHtml = cookies
    .map(
      (c) => `
        <tr>
          <td class="cookie-name">${escapeHtml(c.name)}</td>
          <td class="cookie-value">${escapeHtml(c.value)}</td>
          <td>${escapeHtml(c.domain)}</td>
          <td>${escapeHtml(c.path)}</td>
          <td>${escapeHtml(c.expires)}</td>
          <td class="cookie-flag">${c.httpOnly ? "true" : "false"}</td>
          <td class="cookie-flag">${c.secure ? "true" : "false"}</td>
        </tr>
      `
    )
    .join("");

  els.resCookiesTable.innerHTML = `
    <table class="cookies-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Value</th>
          <th>Domain</th>
          <th>Path</th>
          <th>Expires</th>
          <th>HttpOnly</th>
          <th>Secure</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}


export function renderTestResults(tests, scriptErrors) {
  const allItems = [...tests];
  for (const err of scriptErrors) {
    allItems.push({ name: `Script Error (${err.phase})`, passed: false, error: err.message });
  }

  if (!allItems.length) {
    els.resTestsCount.textContent = "";
    els.resTestsList.innerHTML = `<div class="empty-state">No test results yet. Add assertions with <code>pm.test(...)</code> in Scripts → After response.</div>`;
    return;
  }

  const passedCount = allItems.filter((t) => t.passed).length;
  els.resTestsCount.textContent = `(${passedCount}/${allItems.length})`;

  els.resTestsList.innerHTML = allItems
    .map((t) => {
      const badgeClass = t.passed ? "test-pass" : "test-fail";
      const badgeText = t.passed ? "PASS" : "FAIL";
      const errHtml = t.error ? `<div class="test-error">${escapeHtml(t.error)}</div>` : "";
      return `<div class="test-row"><span class="test-badge ${badgeClass}">${badgeText}</span><div class="test-info"><div class="test-name">${escapeHtml(t.name)}</div>${errHtml}</div></div>`;
    })
    .join("");
}

export function renderConsoleLogs(logs) {
  if (!logs.length) {
    els.resConsoleCount.textContent = "";
    els.resConsoleLog.textContent = "Console output from scripts will appear here.";
    els.resConsoleLog.classList.add("empty-code");
    return;
  }
  els.resConsoleCount.textContent = `(${logs.length})`;
  els.resConsoleLog.classList.remove("empty-code");
  if (scriptEditorEngine && typeof scriptEditorEngine.highlightConsoleHtml === "function") {
    els.resConsoleLog.innerHTML = scriptEditorEngine.highlightConsoleHtml(logs);
  } else {
    els.resConsoleLog.textContent = logs.join("\n");
  }
}

