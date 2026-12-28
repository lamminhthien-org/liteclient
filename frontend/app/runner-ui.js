import { ensureCollectionLoaded } from "./collections-loader.js";
import { colUiState, getCollectionObject } from "./collection-ops-core.js";
import { collectionOps, collectionRunner, engine, invoke, state } from "./state.js";
import { activateTab } from "./tabs.js";
import { openMockModal, openMonitorModal, renderMockRoutesList, renderMonitorList } from "./modals-col-tools.js";
import { escapeHtml } from "./utils.js";
import { getActiveEnv } from "./cloud-env.js";

// --- Collection Runner View ---
export async function openCollectionRunnerTab(collectionId) {
  await ensureCollectionLoaded(collectionId);
  const colObj = getCollectionObject(collectionId);
  if (!colObj || !collectionOps) return;

  const tabId = `runner:${collectionId}`;
  let tab = state.openTabs.find((t) => t.id === tabId);
  if (!tab) {
    tab = {
      id: tabId,
      kind: "runner",
      collectionId,
      name: "Runner",
    };
    state.openTabs.push(tab);
  }

  const flat = collectionOps.flattenCollectionRequests(colObj.items || []);
  colUiState.runner.collectionId = collectionId;
  colUiState.runner.requests = flat;
  colUiState.runner.selectedIds = new Set(flat.map((r) => r.id));
  colUiState.runner.orderIds = flat.map((r) => r.id);
  colUiState.runner.results = [];
  activateTab(tabId);
}

export function renderRunnerMockPane(colId) {
  const listEl = document.getElementById("runner-mock-list");
  if (!listEl || !collectionOps) return;
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  const draft = colUiState.mocksByCol[colId] || collectionOps.createMockConfig(colObj);
  renderMockRoutesList(draft, listEl);
}

function renderRunnerOrderList() {
  const r = colUiState.runner;
  const listEl = document.getElementById("runner-order-list");
  const countEl = document.getElementById("runner-selected-count");
  const selectAllEl = document.getElementById("runner-select-all");
  if (!listEl) return;

  const byId = new Map(r.requests.map((req) => [req.id, req]));
  const ordered = r.orderIds.map((id) => byId.get(id)).filter(Boolean);

  if (countEl) countEl.textContent = `${r.selectedIds.size} of ${ordered.length} selected`;
  if (selectAllEl) {
    selectAllEl.checked = ordered.length > 0 && r.selectedIds.size === ordered.length;
    selectAllEl.indeterminate = r.selectedIds.size > 0 && r.selectedIds.size < ordered.length;
  }

  if (!ordered.length) {
    listEl.innerHTML = `<div class="empty-state">No requests in this collection.</div>`;
    return;
  }

  listEl.innerHTML = ordered
    .map((req, idx) => {
      const checked = r.selectedIds.has(req.id) ? "checked" : "";
      return `<div class="runner-order-row" data-req-id="${escapeHtml(req.id)}">
        <label class="runner-cb-wrap"><input type="checkbox" class="runner-row-cb" data-id="${escapeHtml(req.id)}" ${checked} /></label>
        <span class="runner-col-idx">${idx + 1}</span>
        <span class="method-badge method-${escapeHtml(req.method || "GET")}">${escapeHtml(req.method || "GET")}</span>
        <span class="runner-order-name" title="${escapeHtml(req.url || "")}">${escapeHtml(req.name || "Untitled")}</span>
        <div class="runner-order-move">
          <button type="button" class="runner-move-btn" data-dir="up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""} title="Move up">↑</button>
          <button type="button" class="runner-move-btn" data-dir="down" data-idx="${idx}" ${idx === ordered.length - 1 ? "disabled" : ""} title="Move down">↓</button>
        </div>
      </div>`;
    })
    .join("");

  listEl.querySelectorAll(".runner-row-cb").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) r.selectedIds.add(cb.dataset.id);
      else r.selectedIds.delete(cb.dataset.id);
      renderRunnerOrderList();
    });
  });

  listEl.querySelectorAll(".runner-move-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      const dir = btn.dataset.dir;
      const swapIdx = dir === "up" ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= r.orderIds.length) return;
      const tmp = r.orderIds[idx];
      r.orderIds[idx] = r.orderIds[swapIdx];
      r.orderIds[swapIdx] = tmp;
      renderRunnerOrderList();
    });
  });
}

function renderRunnerSnippets(colObj) {
  if (!collectionOps || !colObj) return;
  const cliEl = document.getElementById("runner-cli-preview");
  const ciEl = document.getElementById("runner-cicd-preview");
  const envName = getActiveEnv()?.name || "";
  const iterations = Math.max(1, Number(document.getElementById("runner-iterations-input")?.value) || 1);
  const delayEnabled = Boolean(document.getElementById("runner-opt-delay-enabled")?.checked);
  const delayMs = delayEnabled ? Math.max(0, Number(document.getElementById("runner-opt-delay-ms")?.value) || 0) : 0;
  const bail = Boolean(document.getElementById("runner-opt-stop-err")?.checked);

  if (cliEl) {
    cliEl.textContent = collectionOps.buildPostmanCliCommand(colObj, { environmentName: envName, iterations, delayMs, bail });
  }
  if (ciEl) {
    ciEl.textContent = collectionOps.buildCiCdYaml(colObj, { environmentName: envName, iterations, delayMs, bail });
  }
}

export function renderCollectionRunnerView(collectionId) {
  const colObj = getCollectionObject(collectionId);
  if (!colObj || !collectionOps) return;

  if (colUiState.runner.collectionId !== collectionId) {
    const flat = collectionOps.flattenCollectionRequests(colObj.items || []);
    colUiState.runner.collectionId = collectionId;
    colUiState.runner.requests = flat;
    colUiState.runner.selectedIds = new Set(flat.map((r) => r.id));
    colUiState.runner.orderIds = flat.map((r) => r.id);
  }

  const nameEl = document.getElementById("runner-col-name");
  if (nameEl) nameEl.textContent = colObj.name;
  renderRunnerOrderList();
  renderRunnerMockPane(collectionId);
  renderMonitorList(collectionId, document.getElementById("runner-schedule-list"));
  renderRunnerSnippets(colObj);
}

function wireCollectionRunnerEvents() {
  const view = document.getElementById("collection-runner-view");
  if (!view) return;

  view.querySelectorAll(".runner-left-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      view.querySelectorAll(".runner-left-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const pane = btn.dataset.runnerPane;
      document.getElementById("runner-pane-order")?.classList.toggle("hidden", pane !== "order");
      document.getElementById("runner-pane-mock")?.classList.toggle("hidden", pane !== "mock");
    });
  });

  view.querySelectorAll(".runner-method-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      view.querySelectorAll(".runner-method-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const method = btn.dataset.runMethod;
      colUiState.runner.runMethod = method;
      ["local", "schedule", "cli", "cicd"].forEach((m) => {
        document.getElementById(`runner-method-${m}`)?.classList.toggle("hidden", m !== method);
      });
      const colObj = getCollectionObject(colUiState.runner.collectionId);
      if (colObj) renderRunnerSnippets(colObj);
    });
  });

  document.getElementById("runner-select-all")?.addEventListener("change", (e) => {
    if (e.target.checked) {
      colUiState.runner.selectedIds = new Set(colUiState.runner.requests.map((r) => r.id));
    } else {
      colUiState.runner.selectedIds.clear();
    }
    renderRunnerOrderList();
  });

  document.getElementById("runner-reset-btn")?.addEventListener("click", () => {
    colUiState.runner.selectedIds = new Set(colUiState.runner.requests.map((r) => r.id));
    colUiState.runner.orderIds = colUiState.runner.requests.map((r) => r.id);
    renderRunnerOrderList();
  });

  const delayCb = document.getElementById("runner-opt-delay-enabled");
  const delayInput = document.getElementById("runner-opt-delay-ms");
  delayCb?.addEventListener("change", () => {
    if (delayInput) delayInput.disabled = !delayCb.checked;
  });

  const iterSelect = document.getElementById("runner-iter-data-select");
  const iterFile = document.getElementById("runner-iter-file-input");
  const iterStatus = document.getElementById("runner-iter-data-status");
  iterSelect?.addEventListener("change", () => {
    if (iterSelect.value === "upload") {
      iterFile?.click();
    } else {
      colUiState.runner.iterationRows = [];
      if (iterStatus) iterStatus.classList.add("hidden");
    }
  });
  iterFile?.addEventListener("change", async () => {
    const file = iterFile.files?.[0];
    if (!file || !collectionRunner) return;
    const text = await file.text();
    const parsed = collectionRunner.parseIterationData(text, "auto");
    if (parsed.ok) {
      colUiState.runner.iterationRows = parsed.rows;
      const iterInput = document.getElementById("runner-iterations-input");
      if (iterInput && parsed.rows.length > 0) iterInput.value = String(parsed.rows.length);
      if (iterStatus) {
        iterStatus.textContent = `Loaded ${parsed.rows.length} row(s) from ${file.name} (${parsed.format.toUpperCase()})`;
        iterStatus.classList.remove("hidden");
      }
    } else if (iterStatus) {
      iterStatus.textContent = `Error: ${parsed.error}`;
      iterStatus.classList.remove("hidden");
    }
  });

  document.getElementById("runner-open-mock-modal-btn")?.addEventListener("click", () => {
    if (colUiState.runner.collectionId) openMockModal(colUiState.runner.collectionId);
  });
  document.getElementById("runner-open-monitor-btn")?.addEventListener("click", () => {
    if (colUiState.runner.collectionId) openMonitorModal(colUiState.runner.collectionId);
  });
  document.getElementById("runner-copy-cli-btn")?.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(document.getElementById("runner-cli-preview")?.textContent || "");
  });
  document.getElementById("runner-copy-cicd-btn")?.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(document.getElementById("runner-cicd-preview")?.textContent || "");
  });
  document.getElementById("runner-clear-results-btn")?.addEventListener("click", () => {
    document.getElementById("runner-results-wrap")?.classList.add("hidden");
    document.getElementById("runner-results-list").innerHTML = "";
  });

  const startBtn = document.getElementById("runner-start-btn");
  const stopBtn = document.getElementById("runner-stop-btn");

  stopBtn?.addEventListener("click", () => {
    colUiState.runner.abortController?.abort();
  });

  startBtn?.addEventListener("click", async () => {
    if (!collectionRunner || colUiState.runner.running) return;
    const r = colUiState.runner;
    const options = {
      runType: view.querySelector("input[name='runner-run-type']:checked")?.value || "functional",
      runMethod: "local",
      iterations: Math.max(1, Number(document.getElementById("runner-iterations-input")?.value) || 1),
      delayMs: delayCb?.checked ? Math.max(0, Number(delayInput?.value) || 0) : 0,
      persistResponses: Boolean(document.getElementById("runner-opt-persist")?.checked),
      turnOffLogs: Boolean(document.getElementById("runner-opt-no-logs")?.checked),
      stopOnError: Boolean(document.getElementById("runner-opt-stop-err")?.checked),
      keepVariables: Boolean(document.getElementById("runner-opt-keep-vars")?.checked),
      ignoreCookies: Boolean(document.getElementById("runner-opt-ignore-cookies")?.checked),
      saveCookies: Boolean(document.getElementById("runner-opt-save-cookies")?.checked),
    };

    const plan = collectionRunner.buildRunPlan(r.requests, {
      selectedIds: r.selectedIds,
      orderIds: r.orderIds,
      options,
      iterationRows: r.iterationRows,
    });

    const resultsWrap = document.getElementById("runner-results-wrap");
    const resultsList = document.getElementById("runner-results-list");
    const summaryEl = document.getElementById("runner-results-summary");
    const perfStrip = document.getElementById("runner-perf-strip");
    if (resultsWrap) resultsWrap.classList.remove("hidden");
    if (resultsList) resultsList.innerHTML = "";
    if (summaryEl) summaryEl.textContent = "Running...";
    if (perfStrip) perfStrip.classList.add("hidden");

    r.running = true;
    r.abortController = new AbortController();
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.classList.remove("hidden");

    const envVars = { ...(getActiveEnv().vars || {}) };
    const colVars = { ...getCollectionVars(r.collectionId) };

    const runResult = await collectionRunner.executeRun(
      plan,
      async ({ request, iterationData }) => {
        const item = request.item || request;
        const mergedVars = { ...colVars, ...envVars, ...(iterationData || {}) };
        const url = engine ? engine.interpolateVariables(request.url || "", mergedVars) : (request.url || "");
        const method = (request.method || "GET").toUpperCase();
        const t0 = performance.now();
        try {
          let status = 0;
          let statusText = "";
          let body = "";
          let headers = [];
          if (invoke) {
            const resp = await invoke("proxy_request", {
              request: { method, url, headers: [], body: null },
            });
            status = resp.status;
            statusText = resp.status_text || "";
            body = resp.body || "";
            headers = resp.headers || [];
          } else {
            const resp = await fetch(url, { method });
            status = resp.status;
            statusText = resp.statusText || "";
            body = await resp.text();
            headers = Array.from(resp.headers.entries());
          }
          const durationMs = Math.round(performance.now() - t0);
          const ok = status >= 200 && status < 400;
          return {
            status,
            statusText,
            ok,
            durationMs,
            sizeBytes: body.length,
            headers,
            body,
            tests: [],
            logs: [],
            error: null,
          };
        } catch (err) {
          return {
            status: 0,
            statusText: "Error",
            ok: false,
            durationMs: Math.round(performance.now() - t0),
            sizeBytes: 0,
            headers: [],
            body: "",
            tests: [],
            logs: [],
            error: String(err?.message || err),
          };
        }
      },
      {
        signal: r.abortController.signal,
        onStepComplete: (stepResult) => {
          if (!resultsList) return;
          const req = stepResult.request || {};
          const row = document.createElement("div");
          row.className = `runner-result-item${stepResult.ok ? "" : " is-fail"}`;
          row.innerHTML = `<span class="method-badge method-${escapeHtml(req.method || "GET")}">${escapeHtml(req.method || "GET")}</span>
            <span class="runner-order-name">${escapeHtml(req.name || "Request")}</span>
            <span class="runner-result-status ${stepResult.ok ? "ok" : "err"}">${stepResult.status || "ERR"}</span>
            <span>${stepResult.durationMs} ms</span>
            <span style="color:var(--text-muted);">${stepResult.sizeBytes} B</span>`;
          resultsList.appendChild(row);
        },
      }
    );

    r.running = false;
    r.abortController = null;
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.classList.add("hidden");
    if (summaryEl) summaryEl.textContent = collectionRunner.formatRunSummaryText(runResult);
    if (perfStrip && runResult.performance) {
      const p = runResult.performance;
      perfStrip.innerHTML = `<span>Avg: <strong>${p.avgMs}ms</strong></span><span>p50: <strong>${p.p50Ms}ms</strong></span><span>p95: <strong>${p.p95Ms}ms</strong></span><span>Max: <strong>${p.maxMs}ms</strong></span><span>Error rate: <strong>${p.errorRate}%</strong></span>`;
      perfStrip.classList.remove("hidden");
    }
  });
}

wireCollectionRunnerEvents();

