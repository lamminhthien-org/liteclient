import { bodySearchState, renderResponseBodyWithSearch, updateRawHighlight } from "./body-highlight.js";
import { els } from "./dom.js";

export function initBodySearch() {
  function openSearch(target) {
    const isReq = target === "req";
    const st = bodySearchState[target];
    const bar = isReq ? els.reqBodySearchBar : els.resBodySearchBar;
    const input = isReq ? els.reqBodySearchInput : els.resBodySearchInput;
    if (!bar || !input) return;

    // Pre-fill with selected single-line text if any
    let selectedText = "";
    if (isReq && els.reqBody && document.activeElement === els.reqBody) {
      const start = els.reqBody.selectionStart;
      const end = els.reqBody.selectionEnd;
      if (typeof start === "number" && typeof end === "number" && end > start) {
        selectedText = els.reqBody.value.slice(start, end);
      }
    } else if (!isReq && window.getSelection) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && els.resBody && els.resBody.contains(sel.anchorNode)) {
        selectedText = sel.toString();
      }
    }
    if (selectedText && !selectedText.includes("\n") && selectedText.length <= 120) {
      input.value = selectedText;
      st.query = selectedText;
      st.activeIndex = 0;
    }

    st.open = true;
    bar.classList.remove("hidden");
    if (isReq) {
      updateRawHighlight(true);
    } else {
      renderResponseBodyWithSearch(true);
    }
    input.focus();
    input.select();
  }

  function closeSearch(target) {
    const isReq = target === "req";
    const st = bodySearchState[target];
    const bar = isReq ? els.reqBodySearchBar : els.resBodySearchBar;
    if (!st.open) return;

    st.open = false;
    st.activeIndex = 0;
    if (bar) bar.classList.add("hidden");
    if (isReq) {
      updateRawHighlight(false);
      els.reqBody?.focus();
    } else {
      renderResponseBodyWithSearch(false);
    }
  }

  function stepSearch(target, delta) {
    const isReq = target === "req";
    const st = bodySearchState[target];
    if (!st.query) return;
    st.activeIndex = st.total > 0 ? (st.activeIndex + delta + st.total) % st.total : 0;
    if (isReq) {
      updateRawHighlight(true);
    } else {
      renderResponseBodyWithSearch(true);
    }
  }

  function wireSearchBar(target, input, caseBtn, prevBtn, nextBtn, closeBtn) {
    const st = bodySearchState[target];
    const isReq = target === "req";

    input?.addEventListener("input", () => {
      st.query = input.value;
      st.activeIndex = 0;
      if (isReq) {
        updateRawHighlight(true);
      } else {
        renderResponseBodyWithSearch(true);
      }
    });

    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        stepSearch(target, e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeSearch(target);
      }
    });

    caseBtn?.addEventListener("click", () => {
      st.caseSensitive = !st.caseSensitive;
      st.activeIndex = 0;
      caseBtn.classList.toggle("active", st.caseSensitive);
      caseBtn.setAttribute("aria-pressed", String(st.caseSensitive));
      if (isReq) {
        updateRawHighlight(true);
      } else {
        renderResponseBodyWithSearch(true);
      }
      input?.focus();
    });

    prevBtn?.addEventListener("click", () => {
      stepSearch(target, -1);
      input?.focus();
    });

    nextBtn?.addEventListener("click", () => {
      stepSearch(target, 1);
      input?.focus();
    });

    closeBtn?.addEventListener("click", () => {
      closeSearch(target);
    });
  }

  wireSearchBar(
    "req",
    els.reqBodySearchInput,
    els.reqBodySearchCase,
    els.reqBodySearchPrev,
    els.reqBodySearchNext,
    els.reqBodySearchClose
  );
  wireSearchBar(
    "res",
    els.resBodySearchInput,
    els.resBodySearchCase,
    els.resBodySearchPrev,
    els.resBodySearchNext,
    els.resBodySearchClose
  );

  document.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "f") return;

    // Do not intercept if workbench is hidden or a modal is open
    if (!els.requestWorkbench || els.requestWorkbench.classList.contains("hidden")) return;
    if (document.querySelector(".modal-overlay:not(.hidden), .modal-backdrop:not(.hidden)")) return;

    const activeEl = document.activeElement;
    const reqPanel = document.querySelector(".request-panel");
    const resPanel = document.querySelector(".response-panel");
    const reqBodyTab = document.getElementById("tab-req-body");
    const rawPane = document.getElementById("body-pane-raw");
    const resBodyTab = document.getElementById("tab-res-body");

    const canSearchReq = Boolean(
      reqBodyTab?.classList.contains("active") && rawPane && !rawPane.classList.contains("hidden")
    );
    const canSearchRes = Boolean(resBodyTab?.classList.contains("active"));

    let target = null;
    if (activeEl && (reqPanel?.contains(activeEl) || els.reqBodySearchBar?.contains(activeEl))) {
      if (canSearchReq) target = "req";
      else if (canSearchRes) target = "res";
    } else if (activeEl && (resPanel?.contains(activeEl) || els.resBodySearchBar?.contains(activeEl))) {
      if (canSearchRes) target = "res";
      else if (canSearchReq) target = "req";
    } else {
      if (canSearchRes && !bodySearchState.res.isEmpty) {
        target = "res";
      } else if (canSearchReq) {
        target = "req";
      } else if (canSearchRes) {
        target = "res";
      }
    }

    if (!target) return;
    e.preventDefault();
    openSearch(target);
  });
}

