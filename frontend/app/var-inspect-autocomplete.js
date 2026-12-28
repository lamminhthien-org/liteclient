import { els } from "./dom.js";
import { state } from "./state.js";
import { getActiveTabCollectionId, getEffectiveVariables, openCollectionVarsPopover, renderEnvVars, setCollectionVar } from "./env-vars.js";
import { escapeHtml, getActiveTab } from "./utils.js";
import { findVarTokenAtIndex, updateUrlHighlight } from "./url-highlight.js";
import { updateGqlVarsHighlight, updateRawHighlight } from "./body-highlight.js";
import { getActiveEnv, scheduleCloudEnvironmentSync } from "./cloud-env.js";
import { persistLocalState } from "./welcome-precheck.js";

let varInspectHideTimer = null;
let varInspectHovered = false;
let lastVarInspectAnchor = null;

function cancelVarInspectHide() {
  if (varInspectHideTimer) {
    clearTimeout(varInspectHideTimer);
    varInspectHideTimer = null;
  }
}

function scheduleVarInspectHide(delayMs = 200) {
  cancelVarInspectHide();
  varInspectHideTimer = setTimeout(() => {
    if (varInspectHovered) return;
    if (els.varInspectInput && document.activeElement === els.varInspectInput) return;
    hideVarInspectPopover();
  }, delayMs);
}

export function hideVarInspectPopover() {
  cancelVarInspectHide();
  if (!els.varInspectPopover) return;
  els.varInspectPopover.classList.add("hidden");
  state.varInspect = { varName: null, scope: null, collectionId: null };
  lastVarInspectAnchor = null;
}

function positionVarInspectPopover(anchorRect) {
  if (!els.varInspectPopover || !anchorRect) return;
  const popW = Math.min(340, window.innerWidth - 16);
  const popH = els.varInspectPopover.offsetHeight || 92;
  let left = anchorRect.left;
  if (left + popW > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - popW - 8);
  }
  if (left < 8) left = 8;

  let top = anchorRect.bottom + 6;
  if (top + popH > window.innerHeight - 8 && anchorRect.top - popH - 6 > 8) {
    top = anchorRect.top - popH - 6;
  }
  els.varInspectPopover.style.left = `${Math.round(left)}px`;
  els.varInspectPopover.style.top = `${Math.round(top)}px`;
}

function showVarInspectPopover(varName, anchorRect = null) {
  if (!els.varInspectPopover || !varName) return;
  cancelVarInspectHide();
  const collectionId = getActiveTabCollectionId();
  const { details } = getEffectiveVariables(collectionId);
  const info = details[varName];

  const isSameVar =
    state.varInspect.varName === varName &&
    !els.varInspectPopover.classList.contains("hidden");

  state.varInspect = {
    varName,
    scope: info ? info.scope : collectionId ? "collection" : "environment",
    collectionId,
  };

  if (!isSameVar || document.activeElement !== els.varInspectInput) {
    els.varInspectInput.value = info ? info.value : "";
  }
  els.varInspectInput.placeholder = info ? "" : `Unresolved: set value for ${varName}`;

  if (info && info.scope === "collection") {
    els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-collection">C</span><span>Collection · ${escapeHtml(varName)}</span>`;
  } else if (info && info.scope === "environment") {
    els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-environment">E</span><span>Environment · ${escapeHtml(varName)}</span>`;
  } else {
    els.varInspectScope.innerHTML = `<span class="var-scope-badge var-scope-unresolved">?</span><span>Unresolved · ${escapeHtml(varName)}</span>`;
  }

  const rect =
    anchorRect ||
    lastVarInspectAnchor ||
    (els.reqUrl ? els.reqUrl.getBoundingClientRect() : { left: 16, top: 80, bottom: 112 });
  lastVarInspectAnchor = rect;

  els.varInspectPopover.classList.remove("hidden");
  positionVarInspectPopover(rect);
}

function findHoveredVarToken(backdropEl, clientX, clientY) {
  if (!backdropEl) return null;
  const tokens = backdropEl.querySelectorAll(".url-var-token[data-var]");
  const pad = 2;
  for (const tok of tokens) {
    const rect = tok.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (
      clientX >= rect.left - pad &&
      clientX <= rect.right + pad &&
      clientY >= rect.top - pad &&
      clientY <= rect.bottom + pad
    ) {
      return { name: tok.dataset.var, rect };
    }
  }
  return null;
}

function findVarTokenRectAtCursor(backdropEl, text, cursorPos) {
  const tok = findVarTokenAtIndex(text, cursorPos);
  if (!tok) return null;
  if (backdropEl) {
    // Count which occurrence of {{...}} this is so duplicate variable names anchor accurately
    const re = /\{\{\s*([^{}\s]+)\s*\}\}/g;
    let match;
    let occurrenceIdx = 0;
    while ((match = re.exec(text)) !== null) {
      if (match.index === tok.start) break;
      occurrenceIdx++;
    }
    const spans = backdropEl.querySelectorAll(".url-var-token[data-var]");
    const span = spans[occurrenceIdx];
    if (span) {
      const rect = span.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        return { name: tok.name, rect };
      }
    }
  }
  return { name: tok.name, rect: null };
}

export function attachVarTokenHoverAndClick(inputEl, backdropEl) {
  if (!inputEl || !backdropEl) return;

  inputEl.addEventListener("mousemove", (e) => {
    const hit = findHoveredVarToken(backdropEl, e.clientX, e.clientY);
    if (hit) {
      cancelVarInspectHide();
      showVarInspectPopover(hit.name, hit.rect);
    } else if (!els.varInspectPopover.classList.contains("hidden")) {
      scheduleVarInspectHide(200);
    }
  });

  inputEl.addEventListener("mouseleave", () => {
    if (!els.varInspectPopover.classList.contains("hidden")) {
      scheduleVarInspectHide(220);
    }
  });

  inputEl.addEventListener("click", () => {
    const pos = inputEl.selectionStart ?? -1;
    const hit = findVarTokenRectAtCursor(backdropEl, inputEl.value || "", pos);
    if (hit) {
      hideVarAutocomplete();
      showVarInspectPopover(hit.name, hit.rect || inputEl.getBoundingClientRect());
    } else if (document.activeElement !== els.varInspectInput) {
      hideVarInspectPopover();
    }
  });

  inputEl.addEventListener("keyup", (e) => {
    if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
    if (inputEl === els.reqUrl && state.varAutocomplete.open) return;
    const pos = inputEl.selectionStart ?? -1;
    const hit = findVarTokenRectAtCursor(backdropEl, inputEl.value || "", pos);
    if (hit) {
      showVarInspectPopover(hit.name, hit.rect || inputEl.getBoundingClientRect());
    } else if (document.activeElement !== els.varInspectInput) {
      hideVarInspectPopover();
    }
  });
}

export function refreshAllVarHighlights() {
  updateUrlHighlight();
  updateRawHighlight();
  updateGqlVarsHighlight();
  document.querySelectorAll(".var-input-field").forEach((el) => {
    if (typeof el._refreshVarHighlight === "function") {
      el._refreshVarHighlight();
    }
  });
}

export function hideVarAutocomplete() {
  if (!els.varAutocomplete) return;
  els.varAutocomplete.classList.add("hidden");
  state.varAutocomplete = { open: false, items: [], selectedIndex: 0, startIndex: -1, endIndex: -1 };
}

export function renderVarAutocomplete() {
  const ac = state.varAutocomplete;
  if (!ac.open || !ac.items.length || !els.varAutocomplete) {
    hideVarAutocomplete();
    return;
  }
  els.varAutocomplete.innerHTML = "";
  ac.items.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = `var-ac-item${idx === ac.selectedIndex ? " active" : ""}`;
    row.setAttribute("role", "option");
    const badgeCls = item.scope === "collection" ? "var-scope-collection" : "var-scope-environment";
    const badgeTxt = item.scope === "collection" ? "C" : "E";
    row.innerHTML = `<span class="var-scope-badge ${badgeCls}">${badgeTxt}</span><span class="var-ac-key">${escapeHtml(item.key)}</span><span class="var-ac-val">${escapeHtml(item.value)}</span>`;
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      applyVarAutocomplete(item.key);
    });
    els.varAutocomplete.appendChild(row);
  });
  const approxLeft = Math.max(8, Math.min(ac.startIndex * 7.8 - (els.reqUrl.scrollLeft || 0), 260));
  els.varAutocomplete.style.left = `${approxLeft}px`;
  els.varAutocomplete.classList.remove("hidden");
}

export function applyVarAutocomplete(varKey) {
  const ac = state.varAutocomplete;
  if (!ac.open || !els.reqUrl) return;
  const val = els.reqUrl.value;
  const before = val.slice(0, ac.startIndex);
  const after = val.slice(ac.endIndex);
  const inserted = `{{${varKey}}}`;
  els.reqUrl.value = `${before}${inserted}${after}`;
  const nextPos = before.length + inserted.length;
  els.reqUrl.setSelectionRange(nextPos, nextPos);
  els.reqUrl.focus();
  const tab = getActiveTab();
  if (tab) tab.url = els.reqUrl.value;
  hideVarAutocomplete();
  updateUrlHighlight();
}

export function updateVarAutocomplete() {
  if (!els.reqUrl) return;
  const text = els.reqUrl.value;
  const pos = els.reqUrl.selectionStart ?? text.length;
  const beforeCursor = text.slice(0, pos);
  const openIdx = beforeCursor.lastIndexOf("{{");
  if (openIdx === -1) {
    hideVarAutocomplete();
    return;
  }
  const between = beforeCursor.slice(openIdx + 2);
  if (between.includes("}}") || /\s/.test(between)) {
    hideVarAutocomplete();
    return;
  }

  const { details } = getEffectiveVariables();
  const query = between.toLowerCase();
  const items = Object.entries(details)
    .filter(([k]) => !query || k.toLowerCase().includes(query))
    .map(([key, info]) => ({ key, value: info.value, scope: info.scope }));

  if (!items.length) {
    hideVarAutocomplete();
    return;
  }

  let endIdx = pos;
  if (text.slice(pos, pos + 2) === "}}") {
    endIdx = pos + 2;
  }

  state.varAutocomplete = {
    open: true,
    items,
    selectedIndex: 0,
    startIndex: openIdx,
    endIndex: endIdx,
  };
  hideVarInspectPopover();
  renderVarAutocomplete();
}


if (els.varInspectPopover) {
  els.varInspectPopover.addEventListener("mouseenter", () => {
    varInspectHovered = true;
    cancelVarInspectHide();
  });
  els.varInspectPopover.addEventListener("mouseleave", () => {
    varInspectHovered = false;
    scheduleVarInspectHide(180);
  });
}

function saveVarInspectValue() {
  const { varName, scope, collectionId } = state.varInspect;
  if (!varName) return;
  const nextVal = els.varInspectInput.value;
  if (scope === "collection" && collectionId) {
    setCollectionVar(collectionId, varName, nextVal);
  } else {
    const activeEnv = getActiveEnv();
    activeEnv.vars[varName] = nextVal;
    persistLocalState();
    scheduleCloudEnvironmentSync(activeEnv);
    renderEnvVars();
  }
  refreshAllVarHighlights();
  showVarInspectPopover(varName, lastVarInspectAnchor);
}

if (els.varInspectInput) {
  els.varInspectInput.addEventListener("input", saveVarInspectValue);
  els.varInspectInput.addEventListener("change", saveVarInspectValue);
  els.varInspectInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      hideVarInspectPopover();
    }
  });
}

if (els.varInspectOpenBtn) {
  els.varInspectOpenBtn.addEventListener("click", async () => {
    const { scope, collectionId } = state.varInspect;
    hideVarInspectPopover();
    if (collectionId && scope !== "environment") {
      await openCollectionVarsPopover(collectionId);
    } else {
      els.colVarsPopover.classList.add("hidden");
      els.envPopover.classList.remove("hidden");
      renderEnvVars();
    }
  });
}


document.addEventListener("mousedown", (e) => {
  if (els.urlInputWrap && !els.urlInputWrap.contains(e.target)) {
    hideVarAutocomplete();
  }
  if (
    els.varInspectPopover &&
    !els.varInspectPopover.classList.contains("hidden") &&
    !els.varInspectPopover.contains(e.target) &&
    !(els.urlInputWrap && els.urlInputWrap.contains(e.target)) &&
    !(els.reqBodyWrap && els.reqBodyWrap.contains(e.target)) &&
    !(els.bodyGqlVarsWrap && els.bodyGqlVarsWrap.contains(e.target)) &&
    !(e.target && e.target.closest && e.target.closest(".var-input-wrap"))
  ) {
    hideVarInspectPopover();
  }
  if (
    els.reqAuthSelectWrap &&
    !els.reqAuthSelectWrap.contains(e.target) &&
    els.reqAuthTypeMenu &&
    !els.reqAuthTypeMenu.classList.contains("hidden")
  ) {
    els.reqAuthTypeMenu.classList.add("hidden");
    els.reqAuthTypeBtn?.setAttribute("aria-expanded", "false");
  }
  if (
    els.colAuthSelectWrap &&
    !els.colAuthSelectWrap.contains(e.target) &&
    els.colAuthTypeMenu &&
    !els.colAuthTypeMenu.classList.contains("hidden")
  ) {
    els.colAuthTypeMenu.classList.add("hidden");
    els.colAuthTypeBtn?.setAttribute("aria-expanded", "false");
  }
});

// Authorization dropdown & reset listeners (Request & Collection)
