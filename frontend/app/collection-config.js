import { authEngine, docsEngine, state } from "./state.js";
import { getCollectionAuth, getCollectionDocs, renderAuthEditor, setCollectionAuth, updateCollectionAuthIndicator } from "./auth-docs.js";
import { els } from "./dom.js";
import { getAuthSummaryText } from "./request-auth-docs-ui.js";
import { escapeHtml, getActiveTab } from "./utils.js";
import { activateTab, selectRequest } from "./tabs.js";
import { deleteCollectionVar, getCollectionVars, setCollectionVar } from "./env-vars.js";
import { CLOUD_SYNCED_SVG } from "./sidebar-tree.js";
import { ensureCollectionLoaded } from "./collections-loader.js";

export function renderCollectionAuthTab(collectionId) {
  if (!collectionId || !authEngine) return;
  const authState = getCollectionAuth(collectionId);
  updateCollectionAuthIndicator(collectionId);
  renderAuthEditor({
    typeBtn: els.colAuthTypeBtn,
    typeIcon: els.colAuthTypeIcon,
    typeLabel: els.colAuthTypeLabel,
    typeMenu: els.colAuthTypeMenu,
    fieldsContainer: els.colAuthFields,
    authState,
    includeInherit: false,
    parentCollectionId: null,
    onChange: (nextAuth, rerender) => {
      setCollectionAuth(collectionId, nextAuth);
      if (rerender) {
        renderCollectionAuthTab(collectionId);
      }
      renderCollectionDocsPreview(collectionId);
    },
  });
}

export function renderCollectionDocsPreview(collectionId) {
  if (!els.colDocsPreview || !docsEngine || !collectionId) return;
  const md = getCollectionDocs(collectionId);
  const detail = state.collectionDetails.get(collectionId);
  const colSummary = state.collections.find((c) => c.id === collectionId);
  const colName = detail?.name || colSummary?.name || "Collection";
  const items = detail?.items || [];
  const flat = docsEngine.flattenCollectionRequests(items);
  const authSummary = getAuthSummaryText(getCollectionAuth(collectionId), null);

  const wrapper = document.createElement("div");
  wrapper.innerHTML = `<div class="docs-md">${docsEngine.renderMarkdownHtml(md)}</div>`;

  const spec = document.createElement("div");
  spec.className = "docs-spec-section";
  spec.innerHTML = `<div class="docs-spec-heading">Collection Overview</div>
    <div class="docs-spec-meta-row"><strong>Authorization:</strong> ${escapeHtml(authSummary)}</div>
    <div class="docs-spec-meta-row"><strong>Endpoints (${flat.length}):</strong></div>`;

  if (flat.length) {
    const list = document.createElement("div");
    list.className = "docs-endpoints-list";
    for (const { item, folderPath } of flat) {
      const method = (item.method || "GET").toUpperCase();
      const card = document.createElement("button");
      card.type = "button";
      card.className = "docs-endpoint-card";
      const reqDesc =
        (item.id && state.requestDocsOverrides[item.id] !== undefined
          ? state.requestDocsOverrides[item.id]
          : docsEngine.extractDescription(item.description)) || "";
      const firstLine = reqDesc.split("\n").find((l) => l.trim()) || "";
      const fullName = folderPath.length ? `${folderPath.join(" / ")} / ${item.name || "Untitled"}` : (item.name || "Untitled");
      card.innerHTML = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>
        <div class="docs-endpoint-info">
          <div class="docs-endpoint-name">${escapeHtml(fullName)}</div>
          <div class="docs-endpoint-url">${escapeHtml(item.url || "(No URL)")}</div>
          ${firstLine ? `<div class="docs-endpoint-desc">${escapeHtml(firstLine)}</div>` : ""}
        </div>`;
      card.addEventListener("click", () => {
        selectRequest(item, [colName, ...folderPath], collectionId);
      });
      list.appendChild(card);
    }
    spec.appendChild(list);
  } else {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = detail && detail.loading ? "Loading collection endpoints..." : "No endpoints in this collection yet.";
    spec.appendChild(empty);
  }

  wrapper.appendChild(spec);
  els.colDocsPreview.innerHTML = "";
  els.colDocsPreview.appendChild(wrapper);
}

export function renderCollectionVarsTab(collectionId) {
  if (!els.colVarsTabList || !collectionId) return;
  const vars = getCollectionVars(collectionId);
  const entries = Object.entries(vars);
  if (els.colVarsTabCount) {
    els.colVarsTabCount.textContent = entries.length ? `(${entries.length})` : "";
  }
  if (!entries.length) {
    els.colVarsTabList.innerHTML = `<div class="empty-state">No collection variables yet. Add one below (e.g. <code>HOST</code>).</div>`;
    return;
  }
  els.colVarsTabList.innerHTML = "";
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
    els.colVarsTabList.appendChild(row);
  }
}

export function renderCollectionConfigView(collectionId) {
  if (!collectionId) return;
  const colSummary = state.collections.find((c) => c.id === collectionId);
  const detail = state.collectionDetails.get(collectionId);
  const colName = detail?.name || colSummary?.name || "Collection";
  els.colConfigName.textContent = colName;

  if (els.colConfigSync) {
    if (colSummary?.isLocal) {
      els.colConfigSync.innerHTML = `<span>Local</span>`;
      els.colConfigSync.classList.remove("hidden");
    } else {
      els.colConfigSync.innerHTML = `${CLOUD_SYNCED_SVG}<span>Synced</span>`;
      els.colConfigSync.classList.remove("hidden");
    }
  }

  const flatCount = docsEngine && detail?.items ? docsEngine.flattenCollectionRequests(detail.items).length : 0;
  if (els.colConfigEndpointCount) {
    els.colConfigEndpointCount.textContent = `${flatCount} endpoint${flatCount === 1 ? "" : "s"}`;
  }

  const md = getCollectionDocs(collectionId);
  if (els.colDocsEditor) els.colDocsEditor.value = md;
  if (els.colDocsDot) els.colDocsDot.classList.toggle("hidden", !md.trim());

  renderCollectionDocsPreview(collectionId);
  renderCollectionAuthTab(collectionId);
  renderCollectionVarsTab(collectionId);
}

function switchCollectionSubTab(tabName) {
  const colPanel = els.collectionConfigView?.querySelector(".col-config-panel");
  if (!colPanel) return;
  colPanel.querySelectorAll('.tabs[data-tab-group="collection"] .tab').forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  colPanel.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
}

export async function openCollectionConfigTab(collectionId, initialSubTab = null) {
  if (!collectionId) return;
  const tabId = `col-config:${collectionId}`;
  const colSummary = state.collections.find((c) => c.id === collectionId);
  const detail = state.collectionDetails.get(collectionId);
  const name = detail?.name || colSummary?.name || "Collection";

  let existing = state.openTabs.find((t) => t.id === tabId);
  if (!existing) {
    existing = {
      id: tabId,
      kind: "collection",
      collectionId,
      name,
    };
    state.openTabs.push(existing);
  } else {
    existing.name = name;
  }

  activateTab(tabId);
  if (initialSubTab) {
    switchCollectionSubTab(initialSubTab);
  }

  if (!state.collectionDetails.has(collectionId)) {
    await ensureCollectionLoaded(collectionId);
    if (state.activeTabId === tabId) {
      renderCollectionConfigView(collectionId);
    }
  }
}


if (els.colVarsTabAddBtn) {
  els.colVarsTabAddBtn.addEventListener("click", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind !== "collection") return;
    const k = els.colVarsTabAddKey.value.trim();
    if (!k) return;
    setCollectionVar(tab.collectionId, k, els.colVarsTabAddVal.value);
    els.colVarsTabAddKey.value = "";
    els.colVarsTabAddVal.value = "";
  });
}

// Environment selector & popover listeners
