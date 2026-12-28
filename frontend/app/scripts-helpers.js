import { els } from "./dom.js";
import { scriptEditorEngine, scriptTemplates, state } from "./state.js";
import { getAvailableContracts } from "./contracts-ui.js";
import { copyTextWithFeedback, escapeHtml } from "./utils.js";
import { renderScriptBuilder } from "./scripts-builder.js";

export function updateScriptIndicators() {
  const hasBefore = Boolean(els.reqScriptBefore.value.trim());
  const hasAfter = Boolean(els.reqScriptAfter.value.trim());
  els.scriptBeforeDot.classList.toggle("hidden", !hasBefore);
  els.scriptAfterDot.classList.toggle("hidden", !hasAfter);
  els.scriptsDot.classList.toggle("hidden", !(hasBefore || hasAfter));
  if (typeof updateScriptExampleBar === "function") {
    updateScriptExampleBar();
  }
}


export function getActiveScriptEditor() {
  return state.activeScriptSubtab === "after" ? els.reqScriptAfter : els.reqScriptBefore;
}

export function getDefaultExampleForPhase(phase) {
  if (phase === "after") {
    return `pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`;
  }
  return `pm.environment.set("timestamp", String(Date.now()));`;
}

export function insertCodeIntoActiveScript(code, { replace = false } = {}) {
  if (!code) return;
  const editor = getActiveScriptEditor();
  if (replace || !editor.value.trim()) {
    editor.value = `${code.trimEnd()}\n`;
  } else {
    editor.value = `${editor.value.trimEnd()}\n\n${code.trimEnd()}\n`;
  }
  editor.dispatchEvent(new Event("input"));
  editor.focus();
}

export function updateScriptHighlight(which) {
  const isAfter = which === "after";
  const textarea = isAfter ? els.reqScriptAfter : els.reqScriptBefore;
  const backdrop = isAfter ? els.reqScriptAfterBackdrop : els.reqScriptBeforeBackdrop;
  const codeEl = isAfter ? els.reqScriptAfterHighlight : els.reqScriptBeforeHighlight;
  if (!textarea || !backdrop || !codeEl) return;
  if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
    codeEl.innerHTML = scriptEditorEngine.highlightJsHtml(textarea.value);
  } else {
    codeEl.textContent = textarea.value;
  }
  backdrop.scrollTop = textarea.scrollTop;
  backdrop.scrollLeft = textarea.scrollLeft;
}

export function updateScriptExampleBar() {
  if (!els.scriptExampleBar || !els.scriptExampleCode) return;
  const editor = getActiveScriptEditor();
  const isEmpty = !editor.value.trim();
  els.scriptExampleBar.classList.toggle("hidden", !isEmpty);
  const exampleCode = getDefaultExampleForPhase(state.activeScriptSubtab);
  if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
    els.scriptExampleCode.innerHTML = scriptEditorEngine.highlightJsHtml(exampleCode);
  } else {
    els.scriptExampleCode.textContent = exampleCode;
  }
}

export function renderScriptQuickSnippets() {
  if (!els.scriptQuickSnippets || !scriptTemplates) return;
  const list = scriptTemplates.getTemplatesForPhase(state.activeScriptSubtab).slice(0, 4);
  els.scriptQuickSnippets.innerHTML = `<span class="snippets-label">Quick Insert:</span>`;
  for (const tpl of list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "snippet-btn";
    btn.textContent = tpl.name;
    btn.title = tpl.description;
    btn.addEventListener("click", () => insertCodeIntoActiveScript(tpl.code));
    els.scriptQuickSnippets.appendChild(btn);
  }
}


export function renderScriptBuilderContractOptions() {
  if (!els.scriptBuilderContractSelect) return;
  const contracts = getAvailableContracts();
  const prev = els.scriptBuilderContractSelect.value;
  els.scriptBuilderContractSelect.innerHTML =
    `<option value="">Use saved API Contract as snippet (${contracts.length})...</option>` +
    contracts
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join("");
  if (prev && contracts.some((c) => c.id === prev)) {
    els.scriptBuilderContractSelect.value = prev;
  }
  if (els.scriptBuilderFromContractBtn) {
    els.scriptBuilderFromContractBtn.disabled = !els.scriptBuilderContractSelect.value;
  }
}

export function renderScriptTemplatesDrawer() {
  if (!els.scriptTemplatesDrawer || !scriptTemplates) return;
  const baseList = scriptTemplates.getTemplatesForPhase(state.activeScriptSubtab);
  const contractSnippets = [];
  if (typeof scriptTemplates.buildContractSnippets === "function") {
    for (const c of getAvailableContracts()) {
      contractSnippets.push(...scriptTemplates.buildContractSnippets(c, state.activeScriptSubtab));
    }
  }
  const list = [...contractSnippets, ...baseList];
  els.scriptTemplatesDrawer.innerHTML = "";
  for (const tpl of list) {
    const card = document.createElement("div");
    card.className = "script-template-card";
    card.innerHTML = `
      <div class="script-template-card-head">
        <span class="script-template-name">${escapeHtml(tpl.name)}</span>
        <span class="script-template-cat">${escapeHtml(tpl.category)}</span>
      </div>
      <div class="script-template-desc">${escapeHtml(tpl.description)}</div>
      <pre class="script-template-preview">${escapeHtml(tpl.code)}</pre>
      <div class="script-template-actions">
        <button type="button" class="snippet-btn tpl-copy-btn">Copy</button>
        <button type="button" class="snippet-btn snippet-btn-accent tpl-insert-btn">Insert</button>
      </div>
    `;
    const copyBtn = card.querySelector(".tpl-copy-btn");
    const insertBtn = card.querySelector(".tpl-insert-btn");
    copyBtn.addEventListener("click", () => copyTextWithFeedback(tpl.code, copyBtn));
    insertBtn.addEventListener("click", () => {
      setScriptMode("code");
      insertCodeIntoActiveScript(tpl.code);
    });
    els.scriptTemplatesDrawer.appendChild(card);
  }
}

export function setScriptMode(mode) {
  state.activeScriptMode = mode === "builder" ? "builder" : "code";
  document.querySelectorAll(".scripts-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.scriptMode === state.activeScriptMode);
  });
  if (els.scriptsCodeView) {
    els.scriptsCodeView.classList.toggle("hidden", state.activeScriptMode !== "code");
  }
  if (els.scriptsBuilderView) {
    els.scriptsBuilderView.classList.toggle("hidden", state.activeScriptMode !== "builder");
  }
  if (state.activeScriptMode === "builder") {
    renderScriptBuilder();
  }
}

export function renderScriptBuilderActionOptions() {
  if (!els.scriptBuilderActionSelect || !scriptTemplates) return;
  const actions = scriptTemplates.getBuilderActionsForPhase(state.activeScriptSubtab);
  els.scriptBuilderActionSelect.innerHTML = actions
    .map((a) => `<option value="${escapeHtml(a.type)}">${escapeHtml(a.label)}</option>`)
    .join("");
}

export function updateScriptBuilderPreview() {
  if (!els.scriptBuilderPreview || !scriptTemplates) return;
  const phase = state.activeScriptSubtab;
  const steps = state.scriptBuilderSteps[phase] || [];
  const code = scriptTemplates.generateScriptFromSteps(phase, steps);
  const displayCode = code || "// Add one or more steps above to generate a script";
  if (scriptEditorEngine && typeof scriptEditorEngine.highlightJsHtml === "function") {
    els.scriptBuilderPreview.innerHTML = scriptEditorEngine.highlightJsHtml(displayCode);
  } else {
    els.scriptBuilderPreview.textContent = displayCode;
  }
}

