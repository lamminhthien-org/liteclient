import { authEngine, docsEngine, state } from "./state.js";
import { closeAuthDropdowns, getCollectionAuth, getCollectionDocs, getRequestAuth, getRequestDocs, renderAuthEditor, setCollectionAuth, setCollectionDocs, setRequestAuth, setRequestDocs, updateRequestAuthIndicator } from "./auth-docs.js";
import { els } from "./dom.js";
import { ensureTabParams } from "./params-editor.js";
import { ensureTabBody, escapeHtml, getActiveTab, normalizeKeyValueList } from "./utils.js";
import { renderCollectionAuthTab, renderCollectionDocsPreview } from "./collection-config.js";
import { getCollectionVars } from "./env-vars.js";

export function renderRequestAuthTab(tab) {
  if (!tab || !authEngine) return;
  const authState = getRequestAuth(tab);
  updateRequestAuthIndicator(tab);
  renderAuthEditor({
    typeBtn: els.reqAuthTypeBtn,
    typeIcon: els.reqAuthTypeIcon,
    typeLabel: els.reqAuthTypeLabel,
    typeMenu: els.reqAuthTypeMenu,
    fieldsContainer: els.reqAuthFields,
    authState,
    includeInherit: true,
    parentCollectionId: tab.collectionId || null,
    onChange: (nextAuth, rerender) => {
      setRequestAuth(tab, nextAuth);
      if (rerender) {
        renderRequestAuthTab(tab);
      }
    },
  });
}

export function getAuthSummaryText(authState, collectionAuth = null) {
  if (!authEngine) return "No Auth";
  const resolved = authEngine.resolveEffectiveAuth(authState, collectionAuth);
  const meta = authEngine.getAuthTypeMeta(resolved.type);
  return resolved.inherited ? `${meta.label} (inherited from collection)` : meta.label;
}

export function renderRequestDocsPreview(tab) {
  if (!els.reqDocsPreview || !docsEngine || !tab) return;
  const md = getRequestDocs(tab);
  const method = (els.reqMethod.value || tab.method || "GET").toUpperCase();
  const url = els.reqUrl.value || tab.url || "";
  const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
  const authSummary = getAuthSummaryText(getRequestAuth(tab), colAuth);
  const params = ensureTabParams(tab).filter((p) => p.enabled !== false && (p.key || p.value));
  const headers = normalizeKeyValueList(tab.headers ?? tab.item?.headers);
  const body = ensureTabBody(tab);

  let specHtml = `<div class="docs-spec-section">
    <div class="docs-spec-heading">Request Summary</div>
    <div class="docs-spec-endpoint-bar">
      <span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>
      <span>${escapeHtml(url || "(No URL set)")}</span>
    </div>
    <div class="docs-spec-meta-row"><strong>Authorization:</strong> ${escapeHtml(authSummary)}</div>`;

  if (params.length) {
    specHtml += `<div class="docs-spec-meta-row"><strong>Query Parameters (${params.length}):</strong> ${params.map((p) => `<code>${escapeHtml(p.key)}</code>`).join(", ")}</div>`;
  }
  if (headers.length) {
    specHtml += `<div class="docs-spec-meta-row"><strong>Headers (${headers.length}):</strong> ${headers.map((h) => `<code>${escapeHtml(h.key)}</code>`).join(", ")}</div>`;
  }
  if (body && body.mode && body.mode !== "none") {
    specHtml += `<div class="docs-spec-meta-row"><strong>Body:</strong> <code>${escapeHtml(body.mode)}</code>${body.mode === "raw" ? ` (${escapeHtml(body.rawFormat || "json")})` : ""}</div>`;
  }
  specHtml += `</div>`;

  els.reqDocsPreview.innerHTML = `<div class="docs-md">${docsEngine.renderMarkdownHtml(md)}</div>${specHtml}`;
}

export function renderRequestDocsTab(tab) {
  if (!tab || !els.reqDocsEditor) return;
  const md = getRequestDocs(tab);
  els.reqDocsEditor.value = md;
  if (els.docsDot) {
    els.docsDot.classList.toggle("hidden", !md.trim());
  }
  renderRequestDocsPreview(tab);
}

function setDocsViewMode(target, mode) {
  if (target === "req") {
    state.reqDocsMode = mode;
    if (els.reqDocsBody) {
      els.reqDocsBody.classList.remove("mode-preview", "mode-edit", "mode-split");
      els.reqDocsBody.classList.add(`mode-${mode}`);
    }
    if (mode !== "edit") {
      const tab = getActiveTab();
      if (tab && tab.kind !== "collection") renderRequestDocsPreview(tab);
    }
  } else if (target === "col") {
    state.colDocsMode = mode;
    if (els.colDocsBody) {
      els.colDocsBody.classList.remove("mode-preview", "mode-edit", "mode-split");
      els.colDocsBody.classList.add(`mode-${mode}`);
    }
    if (mode !== "edit") {
      const tab = getActiveTab();
      if (tab && tab.kind === "collection") renderCollectionDocsPreview(tab.collectionId);
    }
  }
  document.querySelectorAll(`.docs-mode-group[data-docs-target="${target}"] .docs-mode-btn`).forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.docsMode === mode);
  });
}


if (els.reqAuthTypeBtn && els.reqAuthTypeMenu) {
  els.reqAuthTypeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = els.reqAuthTypeMenu.classList.contains("hidden");
    closeAuthDropdowns();
    if (willOpen) {
      els.reqAuthTypeMenu.classList.remove("hidden");
      els.reqAuthTypeBtn.setAttribute("aria-expanded", "true");
    }
  });
}

if (els.reqAuthResetBtn) {
  els.reqAuthResetBtn.addEventListener("click", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind === "collection" || !authEngine) return;
    const defaultType = tab.collectionId ? "inherit" : "noauth";
    setRequestAuth(tab, authEngine.createEmptyAuthState(defaultType));
    renderRequestAuthTab(tab);
  });
}

if (els.colAuthTypeBtn && els.colAuthTypeMenu) {
  els.colAuthTypeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = els.colAuthTypeMenu.classList.contains("hidden");
    closeAuthDropdowns();
    if (willOpen) {
      els.colAuthTypeMenu.classList.remove("hidden");
      els.colAuthTypeBtn.setAttribute("aria-expanded", "true");
    }
  });
}

if (els.colAuthResetBtn) {
  els.colAuthResetBtn.addEventListener("click", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind !== "collection" || !authEngine) return;
    setCollectionAuth(tab.collectionId, authEngine.createEmptyAuthState("noauth"));
    renderCollectionAuthTab(tab.collectionId);
    renderCollectionDocsPreview(tab.collectionId);
  });
}

// Docs mode toggle, editors & Copy Markdown listeners
document.querySelectorAll(".docs-mode-group").forEach((group) => {
  const target = group.dataset.docsTarget;
  group.querySelectorAll(".docs-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setDocsViewMode(target, btn.dataset.docsMode);
    });
  });
});

if (els.reqDocsEditor) {
  els.reqDocsEditor.addEventListener("input", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind === "collection") return;
    setRequestDocs(tab, els.reqDocsEditor.value);
    if (state.reqDocsMode !== "edit") {
      renderRequestDocsPreview(tab);
    }
  });
}

if (els.colDocsEditor) {
  els.colDocsEditor.addEventListener("input", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind !== "collection") return;
    setCollectionDocs(tab.collectionId, els.colDocsEditor.value);
    if (state.colDocsMode !== "edit") {
      renderCollectionDocsPreview(tab.collectionId);
    }
  });
}

if (els.reqDocsCopyMd) {
  els.reqDocsCopyMd.addEventListener("click", async () => {
    const tab = getActiveTab();
    if (!tab || tab.kind === "collection" || !docsEngine) return;
    const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
    const md = docsEngine.generateRequestMarkdown({
      name: tab.name,
      method: els.reqMethod.value || tab.method,
      url: els.reqUrl.value || tab.url,
      description: getRequestDocs(tab),
      authSummary: getAuthSummaryText(getRequestAuth(tab), colAuth),
      queryParams: ensureTabParams(tab).filter((p) => p.enabled !== false && (p.key || p.value)),
      headers: tab.item?.headers,
      body: ensureTabBody(tab),
    });
    try {
      await navigator.clipboard.writeText(md);
      const orig = els.reqDocsCopyMd.textContent;
      els.reqDocsCopyMd.textContent = "Copied!";
      setTimeout(() => {
        els.reqDocsCopyMd.textContent = orig;
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  });
}

if (els.colDocsCopyMd) {
  els.colDocsCopyMd.addEventListener("click", async () => {
    const tab = getActiveTab();
    if (!tab || tab.kind !== "collection" || !docsEngine) return;
    const colId = tab.collectionId;
    const detail = state.collectionDetails.get(colId);
    const colSummary = state.collections.find((c) => c.id === colId);
    const md = docsEngine.generateCollectionMarkdown({
      name: detail?.name || colSummary?.name || "Collection",
      description: getCollectionDocs(colId),
      authSummary: getAuthSummaryText(getCollectionAuth(colId), null),
      variables: getCollectionVars(colId),
      items: detail?.items || [],
      getRequestDescription: (item) =>
        item.id && state.requestDocsOverrides[item.id] !== undefined
          ? state.requestDocsOverrides[item.id]
          : docsEngine.extractDescription(item.description),
    });
    try {
      await navigator.clipboard.writeText(md);
      const orig = els.colDocsCopyMd.textContent;
      els.colDocsCopyMd.textContent = "Copied!";
      setTimeout(() => {
        els.colDocsCopyMd.textContent = orig;
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  });
}

