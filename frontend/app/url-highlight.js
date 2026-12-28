import { els } from "./dom.js";
import { getEffectiveVariables } from "./env-vars.js";
import { ensureTabBody, escapeHtml, getActiveTab, normalizeKeyValueList, renderKeyValueTable } from "./utils.js";
import { authEngine, bodyEngine, curlParser, state } from "./state.js";
import { renderOpenTabs } from "./tabs-switcher.js";
import { sendRequest } from "./request-send.js";
import { ensureTabParams, renderParamsRows, syncParamsFromUrl } from "./params-editor.js";
import { applyVarAutocomplete, attachVarTokenHoverAndClick, hideVarAutocomplete, hideVarInspectPopover, renderVarAutocomplete, updateVarAutocomplete } from "./var-inspect-autocomplete.js";
import { openNewScratchTab, updateSaveButtonDirtyState } from "./tabs.js";
import { setRequestAuth } from "./auth-docs.js";
import { renderBodyEditor } from "./body-editor.js";
import { renderRequestAuthTab, renderRequestDocsTab } from "./request-auth-docs-ui.js";

function syncUrlHighlightScroll() {
  if (!els.reqUrlHighlight || !els.reqUrl) return;
  els.reqUrlHighlight.style.transform = `translateX(${-els.reqUrl.scrollLeft}px)`;
}

export function updateUrlHighlight() {
  if (!els.reqUrl || !els.reqUrlHighlight) return;
  const text = els.reqUrl.value || "";
  const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
  els.reqUrl.classList.toggle("has-var-highlight", hasVar);
  if (!hasVar) {
    els.reqUrlHighlight.innerHTML = "";
    return;
  }
  const { details } = getEffectiveVariables();
  let html = "";
  let lastIndex = 0;
  const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(text.slice(lastIndex, match.index));
    }
    const key = match[1];
    const info = details[key];
    const cls = info ? "resolved" : "unresolved";
    html += `<span class="url-var-token ${cls}" data-var="${escapeHtml(key)}">${escapeHtml(match[0])}</span>`;
    lastIndex = re.lastIndex;
  }
  if (lastIndex < text.length) {
    html += escapeHtml(text.slice(lastIndex));
  }
  els.reqUrlHighlight.innerHTML = html;
  syncUrlHighlightScroll();
}

export function findVarTokenAtIndex(text, idx) {
  if (typeof text !== "string" || idx < 0) return null;
  const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const end = re.lastIndex;
    if (idx >= start && idx <= end) {
      return { name: match[1], start, end };
    }
  }
  return null;
}


els.reqMethod.addEventListener("change", () => {
  const active = state.openTabs.find((t) => t.id === state.activeTabId);
  if (active) {
    active.method = els.reqMethod.value;
    renderOpenTabs();
  }
});

els.reqUrl.addEventListener("input", () => {
  const active = state.openTabs.find((t) => t.id === state.activeTabId);
  if (active) active.url = els.reqUrl.value;
});


els.sendBtn.addEventListener("click", sendRequest);
els.reqUrl.addEventListener("input", () => {
  const tab = getActiveTab();
  if (tab) {
    tab.url = els.reqUrl.value;
    syncParamsFromUrl(tab);
  }
  updateUrlHighlight();
  updateVarAutocomplete();
});
els.reqUrl.addEventListener("paste", (e) => {
  if (!curlParser) return;
  const pasted = e.clipboardData?.getData("text/plain") || "";
  if (!curlParser.isCurlCommand(pasted)) return;
  const parsed = curlParser.parseCurlCommand(pasted);
  if (!parsed.ok || !parsed.request) return;

  e.preventDefault();
  let tab = getActiveTab();
  if (!tab || tab.kind === "collection" || tab.kind === "runner") {
    openNewScratchTab();
    tab = getActiveTab();
  }
  if (!tab) return;

  const req = parsed.request;
  tab.method = req.method || "GET";
  tab.url = req.url || "";
  tab.headers = Array.isArray(req.headers) ? req.headers : [];
  if (tab.item) {
    tab.item.headers = tab.headers;
  }
  tab.body = req.body || bodyEngine.createEmptyBodyState();
  if (authEngine) {
    setRequestAuth(tab, req.auth || authEngine.createEmptyAuthState("noauth"));
  } else {
    tab.auth = req.auth || { type: "noauth", config: {} };
  }

  els.reqMethod.value = tab.method;
  els.reqUrl.value = tab.url;
  hideVarInspectPopover();
  hideVarAutocomplete();
  syncParamsFromUrl(tab);
  updateUrlHighlight();

  const headers = normalizeKeyValueList(tab.headers);
  els.headersCount.textContent = headers.length ? `(${headers.length})` : "";
  renderKeyValueTable(els.headersTable, headers, "No request headers.");
  renderBodyEditor(ensureTabBody(tab));
  renderRequestAuthTab(tab);
  renderRequestDocsTab(tab);
  renderOpenTabs();
  updateSaveButtonDirtyState();
});
els.reqUrl.addEventListener("scroll", syncUrlHighlightScroll);
attachVarTokenHoverAndClick(els.reqUrl, els.reqUrlBackdrop);
attachVarTokenHoverAndClick(els.reqBody, els.reqBodyBackdrop);
attachVarTokenHoverAndClick(els.bodyGqlVars, els.bodyGqlVarsBackdrop);

if (els.paramsAddBtn) {
  els.paramsAddBtn.addEventListener("click", () => {
    const tab = getActiveTab();
    if (!tab || tab.kind === "collection") return;
    const params = ensureTabParams(tab);
    params.push({ enabled: true, key: "", value: "" });
    renderParamsRows(tab);
    const lastKeyInput = els.paramsTable?.querySelector(".body-kv-row:last-child .var-input-field");
    if (lastKeyInput) lastKeyInput.focus();
  });
}
els.reqUrl.addEventListener("keydown", (e) => {
  if (state.varAutocomplete.open) {
    const ac = state.varAutocomplete;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      ac.selectedIndex = (ac.selectedIndex + 1) % ac.items.length;
      renderVarAutocomplete();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      ac.selectedIndex = (ac.selectedIndex - 1 + ac.items.length) % ac.items.length;
      renderVarAutocomplete();
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const chosen = ac.items[ac.selectedIndex];
      if (chosen) applyVarAutocomplete(chosen.key);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      hideVarAutocomplete();
      return;
    }
  }
  if (e.key === "Escape") {
    hideVarInspectPopover();
    return;
  }
  if (e.key === "Enter") sendRequest();
});

