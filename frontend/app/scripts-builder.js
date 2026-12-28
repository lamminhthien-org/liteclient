import { els } from "./dom.js";
import { scriptTemplates, state } from "./state.js";
import { getActiveScriptEditor, getDefaultExampleForPhase, insertCodeIntoActiveScript, renderScriptBuilderActionOptions, renderScriptBuilderContractOptions, renderScriptQuickSnippets, renderScriptTemplatesDrawer, setScriptMode, updateScriptBuilderPreview, updateScriptExampleBar, updateScriptHighlight } from "./scripts-helpers.js";
import { copyTextWithFeedback, escapeHtml } from "./utils.js";
import { hideScriptAutocomplete } from "./scripts-editor.js";
import { closeSaveContractModal, getAvailableContracts, openSaveContractModal, renderContractsTab, saveContractFromModal } from "./contracts-ui.js";
import { renderHistory } from "./tabs.js";

export function renderScriptBuilder() {
  if (!els.scriptBuilderSteps || !scriptTemplates) return;
  renderScriptBuilderActionOptions();
  renderScriptBuilderContractOptions();
  const phase = state.activeScriptSubtab;
  const steps = state.scriptBuilderSteps[phase] || [];
  const actions = scriptTemplates.getBuilderActionsForPhase(phase);
  const labelByType = new Map(actions.map((a) => [a.type, a.label]));

  els.scriptBuilderSteps.innerHTML = "";
  if (!steps.length) {
    els.scriptBuilderSteps.innerHTML = `<div class="script-builder-empty">No steps yet. Choose an action above and click <strong>+ Add Step</strong> to build a script without writing code.</div>`;
    updateScriptBuilderPreview();
    return;
  }

  steps.forEach((step, idx) => {
    const card = document.createElement("div");
    card.className = "script-builder-step";

    const head = document.createElement("div");
    head.className = "script-builder-step-head";
    head.innerHTML = `<span class="script-builder-step-title">${idx + 1}. ${escapeHtml(labelByType.get(step.type) || step.type)}</span>`;
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "snippet-btn";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", () => {
      steps.splice(idx, 1);
      renderScriptBuilder();
    });
    head.appendChild(removeBtn);
    card.appendChild(head);

    const fields = document.createElement("div");
    fields.className = "script-builder-fields";

    const addInput = (label, fieldKey, placeholder = "") => {
      const wrap = document.createElement("div");
      wrap.className = "script-builder-field";
      const lbl = document.createElement("label");
      lbl.textContent = label;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = step[fieldKey] ?? "";
      inp.placeholder = placeholder;
      inp.addEventListener("input", () => {
        step[fieldKey] = inp.value;
        updateScriptBuilderPreview();
      });
      wrap.appendChild(lbl);
      wrap.appendChild(inp);
      fields.appendChild(wrap);
    };

    const addSelect = (label, fieldKey, options, onChangeRender = false) => {
      const wrap = document.createElement("div");
      wrap.className = "script-builder-field";
      const lbl = document.createElement("label");
      lbl.textContent = label;
      const sel = document.createElement("select");
      for (const [val, text] of options) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = text;
        if (step[fieldKey] === val) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        step[fieldKey] = sel.value;
        if (onChangeRender) renderScriptBuilder();
        else updateScriptBuilderPreview();
      });
      wrap.appendChild(lbl);
      wrap.appendChild(sel);
      fields.appendChild(wrap);
    };

    if (step.type === "set_env") {
      addInput("Variable Name", "key", "authToken");
      addSelect(
        "Value Source",
        "valueType",
        [
          ["string", "Fixed Text"],
          ["timestamp", "Current Timestamp"],
          ["random_email", "Random Email"],
          ["random_id", "Random ID"],
        ],
        true
      );
      if (!step.valueType || step.valueType === "string") {
        addInput("Value", "value", "myValue");
      }
    } else if (step.type === "set_col_var" || step.type === "set_header") {
      addInput(step.type === "set_header" ? "Header Name" : "Variable Name", "key");
      addInput("Value", "value");
    } else if (step.type === "remove_header") {
      addInput("Header Name", "key", "X-Custom-Header");
    } else if (step.type === "log_message") {
      addInput("Message", "message", "Sending request...");
    } else if (step.type === "assert_status") {
      addSelect(
        "Condition",
        "operator",
        [
          ["equals", "Equals"],
          ["is_2xx", "Is 2xx Success"],
          ["not_equals", "Not Equals"],
        ],
        true
      );
      if (step.operator !== "is_2xx") {
        addInput("Status Code", "expected", "200");
      }
    } else if (step.type === "assert_json_field") {
      addInput("JSON Path", "path", "data.id or 0.email");
      addSelect(
        "Condition",
        "operator",
        [
          ["exists", "Exists"],
          ["equals", "Equals"],
          ["not_equals", "Not Equals"],
          ["includes", "Includes"],
          ["is_array", "Is Array"],
          ["not_empty", "Not Empty"],
        ],
        true
      );
      if (step.operator === "equals" || step.operator === "not_equals" || step.operator === "includes") {
        addInput("Expected Value", "expected", "ok");
      }
    } else if (step.type === "extract_json_to_env") {
      addInput("JSON Path", "path", "token or data.access_token");
      addInput("Save As Variable", "varName", "authToken");
      addSelect("Scope", "scope", [
        ["environment", "Environment"],
        ["collection", "Collection"],
      ]);
    } else if (step.type === "assert_body_contains") {
      addInput("Expected Text", "text", "success");
    } else if (step.type === "assert_header") {
      addInput("Header Name", "headerName", "content-type");
      addSelect(
        "Condition",
        "operator",
        [
          ["exists", "Exists"],
          ["equals", "Equals"],
          ["includes", "Includes"],
        ],
        true
      );
      if (step.operator === "equals" || step.operator === "includes") {
        addInput("Expected Value", "expected", "application/json");
      }
    } else if (step.type === "extract_header_to_env") {
      addInput("Header Name", "headerName", "x-request-id");
      addInput("Save As Variable", "varName", "lastRequestId");
      addSelect("Scope", "scope", [
        ["environment", "Environment"],
        ["collection", "Collection"],
      ]);
    } else if (step.type === "log_response") {
      addInput("JSON Path (optional)", "path", "leave empty for full response");
    }

    card.appendChild(fields);
    els.scriptBuilderSteps.appendChild(card);
  });

  updateScriptBuilderPreview();
}

document.querySelectorAll(".script-subtab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".script-subtab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const which = btn.dataset.scriptTab;
    state.activeScriptSubtab = which;
    els.reqScriptBeforeWrap.classList.toggle("hidden", which !== "before");
    els.reqScriptAfterWrap.classList.toggle("hidden", which !== "after");
    hideScriptAutocomplete();
    updateScriptHighlight(which);
    renderScriptQuickSnippets();
    renderScriptTemplatesDrawer();
    updateScriptExampleBar();
    if (state.activeScriptMode === "builder") {
      renderScriptBuilder();
    }
  });
});

document.querySelectorAll(".scripts-mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => setScriptMode(btn.dataset.scriptMode));
});

if (els.scriptTemplatesToggle && els.scriptTemplatesDrawer) {
  els.scriptTemplatesToggle.addEventListener("click", () => {
    const opening = els.scriptTemplatesDrawer.classList.contains("hidden");
    els.scriptTemplatesDrawer.classList.toggle("hidden", !opening);
    els.scriptTemplatesToggle.textContent = opening ? "Templates ▴" : "Templates ▾";
    if (opening) renderScriptTemplatesDrawer();
  });
}

if (els.scriptCopyBtn) {
  els.scriptCopyBtn.addEventListener("click", () => {
    const editor = getActiveScriptEditor();
    const text = editor.value.trim() ? editor.value : getDefaultExampleForPhase(state.activeScriptSubtab);
    copyTextWithFeedback(text, els.scriptCopyBtn);
  });
}

if (els.scriptExampleCopyBtn) {
  els.scriptExampleCopyBtn.addEventListener("click", () => {
    copyTextWithFeedback(getDefaultExampleForPhase(state.activeScriptSubtab), els.scriptExampleCopyBtn);
  });
}

if (els.scriptExampleUseBtn) {
  els.scriptExampleUseBtn.addEventListener("click", () => {
    insertCodeIntoActiveScript(getDefaultExampleForPhase(state.activeScriptSubtab), { replace: true });
  });
}

if (els.scriptBuilderAddBtn) {
  els.scriptBuilderAddBtn.addEventListener("click", () => {
    if (!scriptTemplates || !els.scriptBuilderActionSelect) return;
    const phase = state.activeScriptSubtab;
    const type = els.scriptBuilderActionSelect.value;
    const actionDef = scriptTemplates.getBuilderActionsForPhase(phase).find((a) => a.type === type);
    if (!actionDef) return;
    state.scriptBuilderSteps[phase].push({ type, ...(actionDef.defaults || {}) });
    renderScriptBuilder();
  });
}

if (els.scriptBuilderContractSelect) {
  els.scriptBuilderContractSelect.addEventListener("change", () => {
    if (els.scriptBuilderFromContractBtn) {
      els.scriptBuilderFromContractBtn.disabled = !els.scriptBuilderContractSelect.value;
    }
  });
}

if (els.scriptBuilderFromContractBtn) {
  els.scriptBuilderFromContractBtn.addEventListener("click", () => {
    if (!scriptTemplates || !els.scriptBuilderContractSelect) return;
    const selectedId = els.scriptBuilderContractSelect.value;
    if (!selectedId) return;
    const contract = getAvailableContracts().find((c) => c.id === selectedId);
    if (!contract) return;
    const phase = state.activeScriptSubtab;
    const genSteps = scriptTemplates.buildBuilderStepsFromContract(contract, phase);
    if (genSteps.length > 0) {
      state.scriptBuilderSteps[phase] = [...(state.scriptBuilderSteps[phase] || []), ...genSteps];
      renderScriptBuilder();
    }
  });
}

if (els.saveContractBtn) {
  els.saveContractBtn.addEventListener("click", () => openSaveContractModal());
}
if (els.saveContractModalClose) {
  els.saveContractModalClose.addEventListener("click", closeSaveContractModal);
}
if (els.contractCancelBtn) {
  els.contractCancelBtn.addEventListener("click", closeSaveContractModal);
}
if (els.contractConfirmBtn) {
  els.contractConfirmBtn.addEventListener("click", () => saveContractFromModal());
}

renderHistory();
renderContractsTab();

if (els.scriptBuilderCopyBtn) {
  els.scriptBuilderCopyBtn.addEventListener("click", () => {
    if (!scriptTemplates) return;
    const phase = state.activeScriptSubtab;
    const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
    if (code) copyTextWithFeedback(code, els.scriptBuilderCopyBtn);
  });
}

if (els.scriptBuilderAppendBtn) {
  els.scriptBuilderAppendBtn.addEventListener("click", () => {
    if (!scriptTemplates) return;
    const phase = state.activeScriptSubtab;
    const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
    if (!code) return;
    setScriptMode("code");
    insertCodeIntoActiveScript(code, { replace: false });
  });
}

if (els.scriptBuilderApplyBtn) {
  els.scriptBuilderApplyBtn.addEventListener("click", () => {
    if (!scriptTemplates) return;
    const phase = state.activeScriptSubtab;
    const code = scriptTemplates.generateScriptFromSteps(phase, state.scriptBuilderSteps[phase]);
    if (!code) return;
    setScriptMode("code");
    insertCodeIntoActiveScript(code, { replace: true });
  });
}

renderScriptQuickSnippets();
updateScriptExampleBar();

// ── Script Autocomplete Controller ────────────────────────────────────
export const scriptAcState = {
  open: false,
  textarea: null,
  phase: "before",
  ctx: null,
  items: [],
  activeIndex: 0,
};

