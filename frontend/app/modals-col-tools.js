import { escapeHtml, hideModalStatus, saveJsonStorage, showModalStatus } from "./utils.js";
import { collectionOps, state } from "./state.js";
import { ensureCollectionLoaded } from "./collections-loader.js";
import { MOCKS_STORAGE_KEY, MONITORS_STORAGE_KEY, colUiState, ensureEditableCollection, getCollectionObject, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { renderRunnerMockPane } from "./runner-ui.js";

// --- Mock Server Modal ---
const mockModal = document.getElementById("mock-modal");
const mockBaseUrl = document.getElementById("mock-base-url");
const mockRoutesList = document.getElementById("mock-routes-list");
const mockStatusMsg = document.getElementById("mock-status-msg");

export function renderMockRoutesList(draft, targetEl) {
  if (!targetEl || !draft) return;
  const routes = Array.isArray(draft.routes) ? draft.routes : [];
  if (!routes.length) {
    targetEl.innerHTML = `<div class="runner-hint">No requests in this collection to mock.</div>`;
    return;
  }
  targetEl.innerHTML = routes
    .map(
      (r, i) => `<div class="mock-route-row">
        <span class="method-badge method-${escapeHtml(r.method || "GET")}">${escapeHtml(r.method || "GET")}</span>
        <span class="mock-route-path" title="${escapeHtml(r.path || "/")}">${escapeHtml(r.path || "/")}</span>
        <input type="number" class="text-input mock-status-in" data-idx="${i}" value="${Number(r.status || 200)}" min="100" max="599" title="Status code" />
        <input type="number" class="text-input mock-delay-in" data-idx="${i}" value="${Number(r.delayMs || 0)}" min="0" max="30000" title="Delay ms" />
      </div>`
    )
    .join("");
  targetEl.querySelectorAll(".mock-status-in").forEach((inp) => {
    inp.addEventListener("change", () => {
      const idx = Number(inp.dataset.idx);
      if (draft.routes[idx]) draft.routes[idx].status = Number(inp.value) || 200;
    });
  });
  targetEl.querySelectorAll(".mock-delay-in").forEach((inp) => {
    inp.addEventListener("change", () => {
      const idx = Number(inp.dataset.idx);
      if (draft.routes[idx]) draft.routes[idx].delayMs = Math.max(0, Number(inp.value) || 0);
    });
  });
}

export async function openMockModal(colId) {
  if (!mockModal || !collectionOps) return;
  await ensureCollectionLoaded(colId);
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeMockColId = colId;
  const existing = colUiState.mocksByCol[colId];
  const draft = existing
    ? JSON.parse(JSON.stringify(existing))
    : collectionOps.createMockConfig(colObj);
  colUiState.activeMockDraft = draft;
  if (mockBaseUrl) mockBaseUrl.value = draft.baseUrl || "http://localhost:4010";
  document.getElementById("mock-modal-title").textContent = `Mock Server — ${colObj.name}`;
  hideModalStatus(mockStatusMsg);
  renderMockRoutesList(draft, mockRoutesList);
  mockModal.classList.remove("hidden");
}

function closeMockModal() {
  if (mockModal) mockModal.classList.add("hidden");
}

if (mockModal) {
  document.getElementById("mock-modal-close")?.addEventListener("click", closeMockModal);
  document.getElementById("mock-cancel-btn")?.addEventListener("click", closeMockModal);
  document.getElementById("mock-save-btn")?.addEventListener("click", () => {
    if (!colUiState.activeMockColId || !colUiState.activeMockDraft) return;
    colUiState.activeMockDraft.baseUrl = mockBaseUrl?.value?.trim() || "http://localhost:4010";
    colUiState.mocksByCol[colUiState.activeMockColId] = colUiState.activeMockDraft;
    saveJsonStorage(MOCKS_STORAGE_KEY, colUiState.mocksByCol);
    showModalStatus(mockStatusMsg, "Mock configuration saved locally.");
    renderRunnerMockPane(colUiState.activeMockColId);
  });
  document.getElementById("mock-export-btn")?.addEventListener("click", async () => {
    if (!colUiState.activeMockDraft) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(colUiState.activeMockDraft, null, 2));
      showModalStatus(mockStatusMsg, "Copied mock rules JSON to clipboard.");
    } catch (_) {
      showModalStatus(mockStatusMsg, "Clipboard unavailable.", true);
    }
  });
}

// --- Monitor Modal ---
const monitorModal = document.getElementById("monitor-modal");
const monitorNameInput = document.getElementById("monitor-name-input");
const monitorIntervalSelect = document.getElementById("monitor-interval-select");
const monitorExistingList = document.getElementById("monitor-existing-list");
const monitorStatusMsg = document.getElementById("monitor-status-msg");

export function renderMonitorList(colId, targetEl) {
  if (!targetEl) return;
  const list = colUiState.monitors.filter((m) => m.collectionId === colId);
  if (!list.length) {
    targetEl.innerHTML = `<div class="runner-hint">No monitors configured for this collection.</div>`;
    return;
  }
  targetEl.innerHTML = list
    .map(
      (m) => `<div class="monitor-row">
        <div>
          <strong>${escapeHtml(m.name)}</strong>
          <div class="runner-hint">Every ${m.intervalMinutes} min</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="monitor-status-pill ${m.status === "paused" ? "paused" : "active"}">${escapeHtml(m.status || "active")}</span>
          <button type="button" class="btn btn-ghost btn-xs mon-toggle-btn" data-id="${escapeHtml(m.id)}">${m.status === "paused" ? "Resume" : "Pause"}</button>
          <button type="button" class="btn btn-ghost btn-xs mon-del-btn" data-id="${escapeHtml(m.id)}">✕</button>
        </div>
      </div>`
    )
    .join("");
  targetEl.querySelectorAll(".mon-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mon = colUiState.monitors.find((m) => m.id === btn.dataset.id);
      if (!mon) return;
      mon.status = mon.status === "paused" ? "active" : "paused";
      saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
      renderMonitorList(colId, monitorExistingList);
      renderMonitorList(colId, document.getElementById("runner-schedule-list"));
    });
  });
  targetEl.querySelectorAll(".mon-del-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      colUiState.monitors = colUiState.monitors.filter((m) => m.id !== btn.dataset.id);
      saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
      renderMonitorList(colId, monitorExistingList);
      renderMonitorList(colId, document.getElementById("runner-schedule-list"));
    });
  });
}

export function openMonitorModal(colId) {
  if (!monitorModal) return;
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeMonitorColId = colId;
  document.getElementById("monitor-modal-title").textContent = `Monitor — ${colObj.name}`;
  if (monitorNameInput) monitorNameInput.value = `${colObj.name} Monitor`;
  hideModalStatus(monitorStatusMsg);
  renderMonitorList(colId, monitorExistingList);
  monitorModal.classList.remove("hidden");
}

function closeMonitorModal() {
  if (monitorModal) monitorModal.classList.add("hidden");
}

if (monitorModal) {
  document.getElementById("monitor-modal-close")?.addEventListener("click", closeMonitorModal);
  document.getElementById("monitor-cancel-btn")?.addEventListener("click", closeMonitorModal);
  document.getElementById("monitor-create-btn")?.addEventListener("click", () => {
    const colId = colUiState.activeMonitorColId;
    const colObj = getCollectionObject(colId);
    if (!colObj || !collectionOps) return;
    const mon = collectionOps.createMonitorConfig(colObj, {
      name: monitorNameInput?.value?.trim() || `${colObj.name} Monitor`,
      intervalMinutes: Number(monitorIntervalSelect?.value) || 60,
      environmentKey: state.activeEnvKey || "",
      enabled: true,
    });
    mon.status = "active";
    colUiState.monitors.push(mon);
    saveJsonStorage(MONITORS_STORAGE_KEY, colUiState.monitors);
    renderMonitorList(colId, monitorExistingList);
    renderMonitorList(colId, document.getElementById("runner-schedule-list"));
    showModalStatus(monitorStatusMsg, `Created monitor "${mon.name}".`);
  });
}

// --- Generate Tests Modal ---
const genTestsModal = document.getElementById("gen-tests-modal");
const genTestsList = document.getElementById("gen-tests-list");
const genTestsStatusMsg = document.getElementById("gen-tests-status-msg");

export async function openGenTestsModal(colId) {
  if (!genTestsModal || !collectionOps) return;
  await ensureCollectionLoaded(colId);
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  const generated = collectionOps.generateTestsForCollection(colObj);
  colUiState.activeGenTestsColId = colId;
  colUiState.activeGenTests = generated;
  document.getElementById("gen-tests-modal-title").textContent = `Generate Tests — ${colObj.name}`;
  document.getElementById("gen-tests-meta").textContent =
    `Generated ${generated.length} pm.test(...) script${generated.length === 1 ? "" : "s"} for requests in this collection.`;
  hideModalStatus(genTestsStatusMsg);
  if (genTestsList) {
    genTestsList.innerHTML = generated.length
      ? generated
          .map(
            (g) => `<div class="gen-test-card">
              <div class="gen-test-head">
                <span class="method-badge method-${escapeHtml(g.method)}">${escapeHtml(g.method)}</span>
                <span>${escapeHtml(g.name)}</span>
              </div>
              <pre class="gen-test-code">${escapeHtml(g.script)}</pre>
            </div>`
          )
          .join("")
      : `<div class="runner-hint">No requests in this collection.</div>`;
  }
  genTestsModal.classList.remove("hidden");
}

function closeGenTestsModal() {
  if (genTestsModal) genTestsModal.classList.add("hidden");
}

if (genTestsModal) {
  document.getElementById("gen-tests-modal-close")?.addEventListener("click", closeGenTestsModal);
  document.getElementById("gen-tests-cancel-btn")?.addEventListener("click", closeGenTestsModal);
  document.getElementById("gen-tests-copy-btn")?.addEventListener("click", async () => {
    const text = colUiState.activeGenTests.map((g) => `// ${g.method} ${g.name}\n${g.script}`).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      showModalStatus(genTestsStatusMsg, "Copied all generated tests.");
    } catch (_) {
      showModalStatus(genTestsStatusMsg, "Clipboard unavailable.", true);
    }
  });
  document.getElementById("gen-tests-apply-btn")?.addEventListener("click", async () => {
    const colId = colUiState.activeGenTestsColId;
    if (!colId) return;
    const editable = await ensureEditableCollection(colId);
    if (!editable) return;
    const byId = new Map(colUiState.activeGenTests.map((g) => [g.requestId, g.script]));
    const applyRec = (items) => {
      for (const item of items || []) {
        if (Array.isArray(item.items) && item.items.length && !item.method) {
          applyRec(item.items);
        } else if (byId.has(item.id)) {
          item.scripts = { ...(item.scripts || {}), postResponse: byId.get(item.id) };
        }
      }
    };
    applyRec(editable.items);
    editable.isLocal = true;
    syncCollectionIntoViewState(editable);
    showModalStatus(genTestsStatusMsg, `Applied generated tests to ${byId.size} request(s).`);
  });
}

// --- Generate Specification Modal ---
const genSpecModal = document.getElementById("gen-spec-modal");
const genSpecPreview = document.getElementById("gen-spec-preview");
const genSpecStatusMsg = document.getElementById("gen-spec-status-msg");
const genSpecJsonBtn = document.getElementById("gen-spec-fmt-json");
const genSpecYamlBtn = document.getElementById("gen-spec-fmt-yaml");

function renderGenSpecPreview() {
  if (!genSpecPreview || !colUiState.activeGenSpec || !collectionOps) return;
  if (colUiState.activeGenSpecFormat === "yaml") {
    genSpecPreview.textContent = collectionOps.formatOpenApiYaml(colUiState.activeGenSpec);
  } else {
    genSpecPreview.textContent = JSON.stringify(colUiState.activeGenSpec, null, 2);
  }
  genSpecJsonBtn?.classList.toggle("active", colUiState.activeGenSpecFormat === "json");
  genSpecYamlBtn?.classList.toggle("active", colUiState.activeGenSpecFormat === "yaml");
}

export async function openGenSpecModal(colId) {
  if (!genSpecModal || !collectionOps) return;
  await ensureCollectionLoaded(colId);
  const colObj = getCollectionObject(colId);
  if (!colObj) return;
  colUiState.activeGenSpecColId = colId;
  colUiState.activeGenSpec = collectionOps.generateOpenApiSpec(colObj);
  colUiState.activeGenSpecFormat = "json";
  document.getElementById("gen-spec-modal-title").textContent = `OpenAPI Spec — ${colObj.name}`;
  hideModalStatus(genSpecStatusMsg);
  renderGenSpecPreview();
  genSpecModal.classList.remove("hidden");
}

function closeGenSpecModal() {
  if (genSpecModal) genSpecModal.classList.add("hidden");
}

if (genSpecModal) {
  genSpecJsonBtn?.addEventListener("click", () => {
    colUiState.activeGenSpecFormat = "json";
    renderGenSpecPreview();
  });
  genSpecYamlBtn?.addEventListener("click", () => {
    colUiState.activeGenSpecFormat = "yaml";
    renderGenSpecPreview();
  });
  document.getElementById("gen-spec-modal-close")?.addEventListener("click", closeGenSpecModal);
  document.getElementById("gen-spec-cancel-btn")?.addEventListener("click", closeGenSpecModal);
  document.getElementById("gen-spec-copy-btn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(genSpecPreview?.textContent || "");
      showModalStatus(genSpecStatusMsg, "Copied OpenAPI specification to clipboard.");
    } catch (_) {
      showModalStatus(genSpecStatusMsg, "Clipboard unavailable.", true);
    }
  });
  document.getElementById("gen-spec-download-btn")?.addEventListener("click", () => {
    const colObj = getCollectionObject(colUiState.activeGenSpecColId);
    const ext = colUiState.activeGenSpecFormat === "yaml" ? "yaml" : "json";
    const base = (colObj?.name || "collection").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase();
    const blob = new Blob([genSpecPreview?.textContent || ""], {
      type: ext === "yaml" ? "application/yaml" : "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.openapi.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

