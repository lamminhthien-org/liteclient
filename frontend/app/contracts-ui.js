import { escapeHtml, getActiveTab } from "./utils.js";
import { bodyEngine, responseHistoryMod, scriptTemplates, state } from "./state.js";
import { ensureEditableCollection, getCollectionObject, isCloudWorkspaceActive, syncCollectionIntoViewState } from "./collection-ops-core.js";
import { els } from "./dom.js";
import { renderScriptBuilderContractOptions, renderScriptTemplatesDrawer, setScriptMode } from "./scripts-helpers.js";

export function findRequestItemById(items, reqId) {
  if (!Array.isArray(items) || !reqId) return null;
  for (const item of items) {
    if (!item) continue;
    if (item.id === reqId) return item;
    if (Array.isArray(item.items)) {
      const found = findRequestItemById(item.items, reqId);
      if (found) return found;
    }
  }
  return null;
}

export function getAvailableContracts() {
  const out = [];
  const seen = new Set();
  const activeTab = getActiveTab();
  if (activeTab && activeTab.collectionId && responseHistoryMod) {
    const col = getCollectionObject(activeTab.collectionId);
    const item = col ? findRequestItemById(col.items || [], activeTab.id) : null;
    const rawExamples = item && Array.isArray(item.examples) ? item.examples : [];
    for (const ex of rawExamples) {
      const c = responseHistoryMod.postmanExampleToContract(ex, {
        collectionId: activeTab.collectionId,
        requestId: activeTab.id,
      });
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
  }
  for (const c of state.localContracts || []) {
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

function applyContractToRequest(contract) {
  if (!contract || !contract.request) return;
  const req = contract.request;
  if (req.method) els.reqMethod.value = req.method;
  if (req.url) {
    let targetUrl = req.url;
    if (
      contract.includeQueryParams !== false &&
      Array.isArray(req.queryParams) &&
      req.queryParams.length > 0 &&
      bodyEngine &&
      typeof bodyEngine.buildUrlWithQueryParams === "function"
    ) {
      targetUrl = bodyEngine.buildUrlWithQueryParams(req.url, req.queryParams);
    }
    els.reqUrl.value = targetUrl;
    syncQueryParamsFromUrl();
  }
  if (contract.includePayload !== false && req.body && req.body.raw) {
    applyBodyToUi(req.body);
  }
}

async function deleteContract(contract) {
  if (!contract) return;
  if (contract.collectionId && contract.requestId) {
    const editable = await ensureEditableCollection(contract.collectionId);
    if (editable) {
      const item = findRequestItemById(editable.items || [], contract.requestId);
      if (item && Array.isArray(item.examples)) {
        item.examples = item.examples.filter((ex) => ex && ex.id !== contract.id);
        syncCollectionIntoViewState(editable);
      }
    }
  }
  state.localContracts = (state.localContracts || []).filter((c) => c.id !== contract.id);
  if (responseHistoryMod) responseHistoryMod.saveLocalContracts(state.localContracts);
  renderContractsTab();
  renderScriptTemplatesDrawer();
  renderScriptBuilderContractOptions();
}

export function renderContractsTab() {
  if (!els.resContractsList) return;
  const contracts = getAvailableContracts();
  if (els.resContractsCount) {
    els.resContractsCount.textContent = contracts.length ? `(${contracts.length})` : "";
  }
  if (!contracts.length) {
    els.resContractsList.innerHTML = `<div class="empty-state">No API contracts saved yet. Send a request and click <strong>Save Contract</strong> to save response, query params, or payload.</div>`;
    return;
  }
  els.resContractsList.innerHTML = "";
  for (const c of contracts) {
    const card = document.createElement("div");
    card.className = "contract-card";
    const badges = [];
    if (c.collectionId) badges.push(isCloudWorkspaceActive() ? "Postman Cloud" : "Collection");
    else badges.push("Local");
    if (c.includeQueryParams && c.request?.queryParams?.length) {
      badges.push(`${c.request.queryParams.length} Query Param(s)`);
    }
    if (c.includePayload && c.request?.body?.raw) badges.push("Payload");
    if (c.includeResponse && c.response) {
      badges.push(`HTTP ${c.response.status}`);
      if (c.schema?.responseFields?.length) {
        badges.push(`${c.schema.responseFields.length} Field(s)`);
      }
    }
    card.innerHTML = `
      <div class="contract-card-head">
        <span class="contract-card-title">
          <span class="method-badge method-${escapeHtml(c.request?.method || "GET")}">${escapeHtml(c.request?.method || "GET")}</span>
          ${escapeHtml(c.name)}
        </span>
        <div class="contract-card-actions">
          <button type="button" class="btn btn-ghost btn-xs contract-load-btn">Load Request</button>
          <button type="button" class="btn btn-ghost btn-xs contract-snippet-btn">Use in Script Builder</button>
          <button type="button" class="btn btn-ghost btn-xs contract-del-btn">Delete</button>
        </div>
      </div>
      <div class="contract-card-badges">${badges.map((b) => `<span class="contract-badge">${escapeHtml(b)}</span>`).join("")}</div>
    `;
    card.querySelector(".contract-load-btn").addEventListener("click", () => applyContractToRequest(c));
    card.querySelector(".contract-snippet-btn").addEventListener("click", () => {
      if (!scriptTemplates) return;
      const phase = state.activeScriptSubtab;
      const genSteps = scriptTemplates.buildBuilderStepsFromContract(c, phase);
      if (genSteps.length > 0) {
        state.scriptBuilderSteps[phase] = [...(state.scriptBuilderSteps[phase] || []), ...genSteps];
      }
      setScriptMode("builder");
      const scriptsTabBtn = document.querySelector('.panel.request-panel .tab[data-tab="scripts"]');
      if (scriptsTabBtn) scriptsTabBtn.click();
    });
    card.querySelector(".contract-del-btn").addEventListener("click", () => deleteContract(c));
    els.resContractsList.appendChild(card);
  }
}

export function openSaveContractModal(source = null) {
  if (!els.saveContractModal) return;
  const src = source || state.lastExecution;
  if (!src) {
    window.alert("Send a request first before saving an API contract.");
    return;
  }
  state.pendingContractSource = src;
  const activeTab = getActiveTab();
  const targetColId = src.collectionId || (activeTab ? activeTab.collectionId : null);
  const isCloud = Boolean(targetColId && isCloudWorkspaceActive());
  if (els.contractTargetInfo) {
    els.contractTargetInfo.textContent = isCloud
      ? "This contract will be attached to the request and synced directly to Postman Cloud."
      : targetColId
        ? "This contract will be saved to the request in your local collection."
        : "This scratch request is not in a collection yet — the contract will be saved locally and available in Script Builder.";
  }
  if (els.contractNameInput) {
    const pathPart = (() => {
      try {
        return new URL(src.url).pathname;
      } catch (_) {
        return src.url || "";
      }
    })();
    els.contractNameInput.value = `${src.status || 200} ${src.method || "GET"} ${pathPart}`.trim();
  }
  if (els.contractIncParams) els.contractIncParams.checked = true;
  if (els.contractIncPayload) els.contractIncPayload.checked = Boolean(src.requestBody && src.requestBody.raw);
  if (els.contractIncResponse) els.contractIncResponse.checked = true;
  els.saveContractModal.classList.remove("hidden");
}

export function closeSaveContractModal() {
  if (els.saveContractModal) els.saveContractModal.classList.add("hidden");
  state.pendingContractSource = null;
}

export async function saveContractFromModal() {
  if (!responseHistoryMod || !state.pendingContractSource) return;
  const src = state.pendingContractSource;
  const activeTab = getActiveTab();
  const targetColId = src.collectionId || (activeTab ? activeTab.collectionId : null);
  const targetReqId = src.requestId || (activeTab ? activeTab.id : null);

  const contract = responseHistoryMod.buildApiContract({
    name: els.contractNameInput ? els.contractNameInput.value.trim() : "",
    method: src.method,
    url: src.url,
    collectionId: targetColId,
    requestId: targetReqId,
    includeQueryParams: els.contractIncParams ? els.contractIncParams.checked : true,
    includePayload: els.contractIncPayload ? els.contractIncPayload.checked : true,
    includeResponse: els.contractIncResponse ? els.contractIncResponse.checked : true,
    queryParams: src.queryParams || [],
    requestHeaders: src.requestHeaders || [],
    requestBody: src.requestBody || null,
    responseStatus: src.status,
    responseStatusText: src.statusText,
    responseHeaders: src.responseHeaders || [],
    responseBody: src.responseBody || "",
  });

  if (targetColId && targetReqId) {
    const editable = await ensureEditableCollection(targetColId);
    if (editable) {
      const item = findRequestItemById(editable.items || [], targetReqId);
      if (item) {
        const example = responseHistoryMod.contractToPostmanExample(contract);
        item.examples = Array.isArray(item.examples) ? [...item.examples, example] : [example];
        syncCollectionIntoViewState(editable);
      }
    }
  } else {
    state.localContracts = [contract, ...(state.localContracts || [])];
    responseHistoryMod.saveLocalContracts(state.localContracts);
  }

  closeSaveContractModal();
  renderContractsTab();
  renderScriptTemplatesDrawer();
  renderScriptBuilderContractOptions();
}

