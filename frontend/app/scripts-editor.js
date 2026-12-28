import { scriptAcState } from "./scripts-builder.js";
import { els } from "./dom.js";
import { escapeHtml } from "./utils.js";
import { scriptEditorEngine, state } from "./state.js";
import { getEffectiveVariables } from "./env-vars.js";
import { refreshTabDirtyState } from "./tabs.js";
import { updateScriptHighlight, updateScriptIndicators } from "./scripts-helpers.js";

export function hideScriptAutocomplete() {
  scriptAcState.open = false;
  scriptAcState.items = [];
  scriptAcState.ctx = null;
  if (els.scriptAutocompletePopup) {
    els.scriptAutocompletePopup.classList.add("hidden");
    els.scriptAutocompletePopup.innerHTML = "";
  }
}

function getCaretCoordinatesInScriptsView(textarea) {
  const container = textarea.closest(".scripts-code-view");
  if (!container) return { top: 40, left: 16 };
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordBreak = "break-word";
  mirror.style.overflow = "hidden";
  mirror.style.boxSizing = "border-box";
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.style.padding = style.padding;
  mirror.style.fontFamily = style.fontFamily;
  mirror.style.fontSize = style.fontSize;
  mirror.style.lineHeight = style.lineHeight;
  mirror.style.tabSize = style.tabSize;

  const pos = textarea.selectionStart || 0;
  mirror.textContent = textarea.value.slice(0, pos);
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);

  const taRect = textarea.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const lineHeight = parseFloat(style.lineHeight) || 18;
  const rawTop = taRect.top - containerRect.top + marker.offsetTop - textarea.scrollTop + lineHeight + 4;
  const rawLeft = taRect.left - containerRect.left + marker.offsetLeft - textarea.scrollLeft;

  document.body.removeChild(mirror);

  const maxLeft = Math.max(8, container.clientWidth - 260);
  return {
    top: Math.max(8, rawTop),
    left: Math.max(8, Math.min(rawLeft, maxLeft)),
  };
}

function renderScriptAutocomplete() {
  const popup = els.scriptAutocompletePopup;
  if (!popup || !scriptAcState.open || !scriptAcState.items.length) {
    hideScriptAutocomplete();
    return;
  }

  popup.innerHTML = scriptAcState.items
    .map((item, idx) => {
      const activeCls = idx === scriptAcState.activeIndex ? " active" : "";
      const kindCls = `script-ac-kind script-ac-kind-${escapeHtml(item.kind || "prop")}`;
      return `<div class="script-ac-item${activeCls}" role="option" data-ac-idx="${idx}" aria-selected="${idx === scriptAcState.activeIndex}"><span class="${kindCls}">${escapeHtml(item.kind || "")}</span><span class="script-ac-label">${escapeHtml(item.label)}</span><span class="script-ac-detail">${escapeHtml(item.detail || "")}</span></div>`;
    })
    .join("");

  const coords = getCaretCoordinatesInScriptsView(scriptAcState.textarea);
  popup.style.top = `${coords.top}px`;
  popup.style.left = `${coords.left}px`;
  popup.classList.remove("hidden");

  const activeEl = popup.querySelector(".script-ac-item.active");
  if (activeEl && typeof activeEl.scrollIntoView === "function") {
    activeEl.scrollIntoView({ block: "nearest" });
  }
}

function acceptScriptCompletion(index) {
  if (!scriptAcState.open || !scriptAcState.textarea || !scriptEditorEngine) return;
  const item = scriptAcState.items[index ?? scriptAcState.activeIndex];
  if (!item) return;
  const ta = scriptAcState.textarea;
  const applied = scriptEditorEngine.applyCompletion(ta.value, scriptAcState.ctx, item);
  ta.value = applied.value;
  ta.setSelectionRange(applied.cursorPos, applied.cursorPos);
  hideScriptAutocomplete();
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  // If the inserted text ends with '.', immediately open member completions
  if (applied.value.slice(0, applied.cursorPos).endsWith(".")) {
    triggerScriptAutocomplete(ta, scriptAcState.phase, false);
  }
}

function triggerScriptAutocomplete(textarea, phase, force = false) {
  if (!scriptEditorEngine || !els.scriptAutocompletePopup) return;
  const { merged } = getEffectiveVariables();
  const variables = Object.keys(merged || {});
  const ctx = scriptEditorEngine.getScriptCompletions(textarea.value, textarea.selectionStart, {
    phase,
    variables,
    force,
  });
  if (!ctx.items.length) {
    hideScriptAutocomplete();
    return;
  }
  scriptAcState.open = true;
  scriptAcState.textarea = textarea;
  scriptAcState.phase = phase;
  scriptAcState.ctx = ctx;
  scriptAcState.items = ctx.items.slice(0, 14);
  scriptAcState.activeIndex = 0;
  renderScriptAutocomplete();
}

if (els.scriptAutocompletePopup) {
  els.scriptAutocompletePopup.addEventListener("mousedown", (e) => {
    const row = e.target.closest(".script-ac-item");
    if (!row) return;
    e.preventDefault();
    acceptScriptCompletion(Number(row.dataset.acIdx));
  });
}

function bindScriptEditor(textarea, phase) {
  if (!textarea) return;
  textarea.addEventListener("input", () => {
    const active = state.openTabs.find((t) => t.id === state.activeTabId);
    if (active) {
      active.scripts = active.scripts || { beforeRequest: "", afterResponse: "" };
      if (phase === "after") active.scripts.afterResponse = textarea.value;
      else active.scripts.beforeRequest = textarea.value;
      refreshTabDirtyState(active);
    }
    updateScriptHighlight(phase);
    updateScriptIndicators();
    triggerScriptAutocomplete(textarea, phase, false);
  });

  textarea.addEventListener("scroll", () => {
    const backdrop = phase === "after" ? els.reqScriptAfterBackdrop : els.reqScriptBeforeBackdrop;
    if (backdrop) {
      backdrop.scrollTop = textarea.scrollTop;
      backdrop.scrollLeft = textarea.scrollLeft;
    }
    if (scriptAcState.open && scriptAcState.textarea === textarea) {
      renderScriptAutocomplete();
    }
  });

  textarea.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
      e.preventDefault();
      triggerScriptAutocomplete(textarea, phase, true);
      return;
    }

    if (scriptAcState.open && scriptAcState.textarea === textarea) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        scriptAcState.activeIndex = (scriptAcState.activeIndex + 1) % scriptAcState.items.length;
        renderScriptAutocomplete();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        scriptAcState.activeIndex =
          (scriptAcState.activeIndex - 1 + scriptAcState.items.length) % scriptAcState.items.length;
        renderScriptAutocomplete();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        acceptScriptCompletion(scriptAcState.activeIndex);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hideScriptAutocomplete();
        return;
      }
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      textarea.value = textarea.value.slice(0, start) + "  " + textarea.value.slice(end);
      textarea.setSelectionRange(start + 2, start + 2);
      textarea.dispatchEvent(new Event("input"));
    }
  });

  textarea.addEventListener("blur", () => {
    setTimeout(() => {
      if (scriptAcState.textarea === textarea) hideScriptAutocomplete();
    }, 120);
  });

  textarea.addEventListener("click", () => {
    hideScriptAutocomplete();
  });
}

bindScriptEditor(els.reqScriptBefore, "before");
bindScriptEditor(els.reqScriptAfter, "after");
updateScriptHighlight("before");
updateScriptHighlight("after");

// Body mode & editor listeners
