import { ensureCloudEnvLoaded, getActiveEnv, scheduleCloudCollectionVarsSync, scheduleCloudEnvironmentSync } from "./cloud-env.js";
import { els } from "./dom.js";
import { engine, state } from "./state.js";
import { escapeHtml, getActiveTab } from "./utils.js";
import { persistLocalState } from "./welcome-precheck.js";
import { refreshAllVarHighlights } from "./var-inspect-autocomplete.js";
import { renderCollectionDocsPreview, renderCollectionVarsTab } from "./collection-config.js";
import { renderTree } from "./sidebar-tree.js";
import { ensureCollectionLoaded } from "./collections-loader.js";

export function renderEnvVars() {
  const env = getActiveEnv();
  const entries = Object.entries(env.vars);
  els.envVarsCount.textContent = String(entries.length);
  els.envPopoverName.textContent = env.name;

  if (!entries.length) {
    els.envVarsList.innerHTML = `<div class="empty-state">No variables set. Add one below or use <code>pm.environment.set(k, v)</code> in Scripts.</div>`;
    return;
  }

  els.envVarsList.innerHTML = "";
  for (const [k, v] of entries) {
    const row = document.createElement("div");
    row.className = "env-var-row";
    row.innerHTML = `<span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(String(v))}</span><button class="btn btn-ghost btn-xs" title="Delete variable">×</button>`;
    row.querySelector("button").addEventListener("click", () => {
      delete env.vars[k];
      persistLocalState();
      scheduleCloudEnvironmentSync(env);
      renderEnvVars();
      refreshAllVarHighlights();
    });
    els.envVarsList.appendChild(row);
  }
  refreshAllVarHighlights();
}

function persistCollectionVarOverrides() {
  try {
    localStorage.setItem("postman_lightweight_col_vars_v1", JSON.stringify(state.collectionVarOverrides));
  } catch {
    // ignore storage quota errors
  }
}

export function getCollectionVars(collectionId) {
  if (!collectionId) return {};
  const detail = state.collectionDetails.get(collectionId);
  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  const rawVars = detail?.variables ?? detail?.variable ?? localCol?.variables ?? localCol?.variable;
  const base = engine && engine.normalizeVariablesMap ? engine.normalizeVariablesMap(rawVars) : {};
  const overrides = state.collectionVarOverrides[collectionId];
  if (!overrides || typeof overrides !== "object") return base;
  const merged = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) {
      delete merged[k];
    } else {
      merged[k] = String(v);
    }
  }
  return merged;
}

export function setCollectionVar(collectionId, key, value) {
  if (!collectionId || !key) return;
  const k = String(key).trim();
  if (!k) return;
  if (!state.collectionVarOverrides[collectionId]) {
    state.collectionVarOverrides[collectionId] = {};
  }
  state.collectionVarOverrides[collectionId][k] = String(value ?? "");
  persistCollectionVarOverrides();

  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  if (localCol) {
    localCol.variables = getCollectionVars(collectionId);
    persistLocalState();
  } else {
    scheduleCloudCollectionVarsSync(collectionId);
  }
  if (state.activeColVarsId === collectionId) {
    renderCollectionVarsPopover(collectionId);
  }
  const activeTab = getActiveTab();
  if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
    renderCollectionVarsTab(collectionId);
    renderCollectionDocsPreview(collectionId);
  }
  renderTree();
  refreshAllVarHighlights();
}

export function deleteCollectionVar(collectionId, key) {
  if (!collectionId || !key) return;
  if (!state.collectionVarOverrides[collectionId]) {
    state.collectionVarOverrides[collectionId] = {};
  }
  state.collectionVarOverrides[collectionId][key] = null;
  persistCollectionVarOverrides();

  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  if (localCol) {
    localCol.variables = getCollectionVars(collectionId);
    persistLocalState();
  } else {
    scheduleCloudCollectionVarsSync(collectionId);
  }
  if (state.activeColVarsId === collectionId) {
    renderCollectionVarsPopover(collectionId);
  }
  const activeTab = getActiveTab();
  if (activeTab && activeTab.kind === "collection" && activeTab.collectionId === collectionId) {
    renderCollectionVarsTab(collectionId);
    renderCollectionDocsPreview(collectionId);
  }
  renderTree();
  refreshAllVarHighlights();
}

export function getActiveTabCollectionId() {
  const tab = getActiveTab();
  return tab?.collectionId || null;
}

export function getEffectiveVariables(collectionId = getActiveTabCollectionId()) {
  const colVars = getCollectionVars(collectionId);
  const envVars = getActiveEnv().vars || {};
  if (engine && engine.resolveVariableScopes) {
    return engine.resolveVariableScopes(colVars, envVars);
  }
  const merged = { ...colVars, ...envVars };
  const details = {};
  for (const [k, v] of Object.entries(colVars)) {
    details[k] = { value: String(v), scope: "collection" };
  }
  for (const [k, v] of Object.entries(envVars)) {
    details[k] = { value: String(v), scope: "environment" };
  }
  return { merged, details };
}

function renderCollectionVarsPopover(collectionId) {
  if (!els.colVarsPopover || !collectionId) return;
  const colSummary = state.collections.find((c) => c.id === collectionId);
  const detail = state.collectionDetails.get(collectionId);
  els.colVarsPopoverName.textContent = detail?.name || colSummary?.name || "Collection";

  const vars = getCollectionVars(collectionId);
  const entries = Object.entries(vars);
  if (!entries.length) {
    els.colVarsList.innerHTML = `<div class="empty-state">No collection variables yet. Add one below (e.g. <code>HOST</code>).</div>`;
    return;
  }

  els.colVarsList.innerHTML = "";
  for (const [k, v] of entries) {
    const row = document.createElement("div");
    row.className = "env-var-row";
    row.innerHTML = `<span class="kv-key">${escapeHtml(k)}</span><input type="text" class="col-var-val-input" value="${escapeHtml(String(v))}" /><button class="btn btn-ghost btn-xs" title="Delete variable">×</button>`;
    const valInput = row.querySelector(".col-var-val-input");
    valInput.addEventListener("change", () => {
      setCollectionVar(collectionId, k, valInput.value);
    });
    row.querySelector("button").addEventListener("click", () => {
      deleteCollectionVar(collectionId, k);
    });
    els.colVarsList.appendChild(row);
  }
}

export async function openCollectionVarsPopover(collectionId) {
  if (!collectionId || !els.colVarsPopover) return;
  state.activeColVarsId = collectionId;
  els.envPopover.classList.add("hidden");
  els.colVarsPopover.classList.remove("hidden");
  renderCollectionVarsPopover(collectionId);
  if (!state.collectionDetails.has(collectionId)) {
    await ensureCollectionLoaded(collectionId);
    if (state.activeColVarsId === collectionId) {
      renderCollectionVarsPopover(collectionId);
    }
  }
}


if (els.colVarsPopoverClose) {
  els.colVarsPopoverClose.addEventListener("click", () => {
    els.colVarsPopover.classList.add("hidden");
    state.activeColVarsId = null;
  });
}

if (els.colVarsAddBtn) {
  els.colVarsAddBtn.addEventListener("click", () => {
    const k = els.colVarsAddKey.value.trim();
    if (!k || !state.activeColVarsId) return;
    setCollectionVar(state.activeColVarsId, k, els.colVarsAddVal.value);
    els.colVarsAddKey.value = "";
    els.colVarsAddVal.value = "";
  });
}


els.envSelect.addEventListener("change", async (e) => {
  state.activeEnvKey = e.target.value;
  if (state.activeEnvKey.startsWith("cloud:")) {
    await ensureCloudEnvLoaded(state.activeEnvKey.slice(6));
  } else {
    renderEnvVars();
  }
});

els.envVarsBtn.addEventListener("click", () => {
  els.envPopover.classList.toggle("hidden");
  renderEnvVars();
});

els.envPopoverClose.addEventListener("click", () => {
  els.envPopover.classList.add("hidden");
});

els.envAddBtn.addEventListener("click", () => {
  const k = els.envAddKey.value.trim();
  if (!k) return;
  const activeEnv = getActiveEnv();
  activeEnv.vars[k] = els.envAddVal.value;
  els.envAddKey.value = "";
  els.envAddVal.value = "";
  persistLocalState();
  scheduleCloudEnvironmentSync(activeEnv);
  renderEnvVars();
});

// Scripts sub-tabs, templates, copy, & low-code visual builder
