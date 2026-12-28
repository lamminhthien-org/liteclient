import { els } from "./dom.js";
import { ensureTabBody, getActiveTab } from "./utils.js";
import { getEffectiveVariables } from "./env-vars.js";
import { bodyEngine } from "./state.js";
import { attachVarTokenHoverAndClick } from "./var-inspect-autocomplete.js";

export const bodySearchState = {
  req: { open: false, query: "", caseSensitive: false, activeIndex: 0, total: 0 },
  res: { open: false, query: "", caseSensitive: false, activeIndex: 0, total: 0, baseContent: "", isHtml: false, isEmpty: true },
};

function updateSearchCountBadge(countEl, query, activeIndex, total) {
  if (!countEl) return;
  if (!query) {
    countEl.textContent = "";
    countEl.classList.remove("no-results");
    return;
  }
  if (total === 0) {
    countEl.textContent = "0/0";
    countEl.classList.add("no-results");
  } else {
    countEl.textContent = `${activeIndex + 1}/${total}`;
    countEl.classList.remove("no-results");
  }
}

function scrollReqBodyToActiveMatch() {
  if (!els.reqBodyHighlight || !els.reqBody || !els.reqBodyBackdrop) return;
  const mark = els.reqBodyHighlight.querySelector("mark.search-match.is-active");
  if (!mark) return;
  const targetTop = Math.max(0, mark.offsetTop - els.reqBody.clientHeight / 2);
  els.reqBody.scrollTop = targetTop;
  els.reqBodyBackdrop.scrollTop = targetTop;
}

function scrollResBodyToActiveMatch() {
  if (!els.resBody) return;
  const mark = els.resBody.querySelector("mark.search-match.is-active");
  if (mark && typeof mark.scrollIntoView === "function") {
    mark.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

export function renderResponseBodyWithSearch(shouldScroll = false) {
  const st = bodySearchState.res;
  const searchApi = window.PostmanBodySearch;
  if (!els.resBody) return;

  els.resBody.classList.toggle("empty-code", Boolean(st.isEmpty));

  if (st.open && st.query && searchApi && !st.isEmpty) {
    const res = st.isHtml
      ? searchApi.applySearchHighlightsToHtml(st.baseContent, st.query, {
          caseSensitive: st.caseSensitive,
          activeIndex: st.activeIndex,
        })
      : searchApi.highlightPlainText(st.baseContent, st.query, {
          caseSensitive: st.caseSensitive,
          activeIndex: st.activeIndex,
        });
    st.total = res.matches.length;
    st.activeIndex = res.activeIndex >= 0 ? res.activeIndex : 0;
    els.resBody.innerHTML = res.html;
    updateSearchCountBadge(els.resBodySearchCount, st.query, st.activeIndex, st.total);
    if (shouldScroll && st.total > 0) {
      scrollResBodyToActiveMatch();
    }
    return;
  }

  st.total = 0;
  st.activeIndex = 0;
  updateSearchCountBadge(els.resBodySearchCount, st.query, 0, 0);
  if (st.isHtml) {
    els.resBody.innerHTML = st.baseContent;
  } else {
    els.resBody.textContent = st.baseContent;
  }
}

export function setResponseBodyContent(content, { isHtml = false, isEmpty = false } = {}) {
  bodySearchState.res.baseContent = content;
  bodySearchState.res.isHtml = isHtml;
  bodySearchState.res.isEmpty = isEmpty;
  bodySearchState.res.activeIndex = 0;
  renderResponseBodyWithSearch(false);
}

export function updateRawHighlight(shouldScrollToMatch = false) {
  const tab = getActiveTab();
  const body = ensureTabBody(tab);
  const text = els.reqBody.value || "";
  const isJson = body.mode === "raw" && body.rawFormat === "json";
  const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
  const searchSt = bodySearchState.req;
  const searchActive = Boolean(searchSt.open && searchSt.query && window.PostmanBodySearch);

  els.reqBodyWrap.classList.toggle("is-json", isJson);
  els.reqBodyWrap.classList.toggle("has-highlight", isJson || hasVar || searchActive);
  els.bodyBeautifyBtn.classList.toggle("hidden", !isJson);
  const { details } = getEffectiveVariables();

  let baseHtml = "";
  let hasBaseHtml = false;
  if (isJson) {
    baseHtml = bodyEngine.highlightJsonHtml(text, details);
    hasBaseHtml = true;
  } else if (hasVar) {
    let html = bodyEngine.highlightVarsInText(text, details);
    if (text.endsWith("\n")) html += " ";
    baseHtml = html;
    hasBaseHtml = true;
  }

  if (searchActive) {
    const res = hasBaseHtml
      ? window.PostmanBodySearch.applySearchHighlightsToHtml(baseHtml, searchSt.query, {
          caseSensitive: searchSt.caseSensitive,
          activeIndex: searchSt.activeIndex,
        })
      : window.PostmanBodySearch.highlightPlainText(
          text.endsWith("\n") ? text + " " : text,
          searchSt.query,
          {
            caseSensitive: searchSt.caseSensitive,
            activeIndex: searchSt.activeIndex,
          }
        );
    searchSt.total = res.matches.length;
    searchSt.activeIndex = res.activeIndex >= 0 ? res.activeIndex : 0;
    els.reqBodyHighlight.innerHTML = res.html;
    els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
    els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
    updateSearchCountBadge(els.reqBodySearchCount, searchSt.query, searchSt.activeIndex, searchSt.total);
    if (shouldScrollToMatch && searchSt.total > 0) {
      scrollReqBodyToActiveMatch();
    }
    return;
  }

  searchSt.total = 0;
  searchSt.activeIndex = 0;
  updateSearchCountBadge(els.reqBodySearchCount, searchSt.query, 0, 0);

  if (hasBaseHtml) {
    els.reqBodyHighlight.innerHTML = baseHtml;
    els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
    els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
  } else {
    els.reqBodyHighlight.textContent = "";
  }
}

export function updateGqlVarsHighlight() {
  const { details } = getEffectiveVariables();
  els.bodyGqlVarsHighlight.innerHTML = bodyEngine.highlightJsonHtml(els.bodyGqlVars.value, details);
  els.bodyGqlVarsBackdrop.scrollTop = els.bodyGqlVars.scrollTop;
  els.bodyGqlVarsBackdrop.scrollLeft = els.bodyGqlVars.scrollLeft;
}

function updateVarInputHighlight(inputEl, contentEl) {
  if (!inputEl || !contentEl) return;
  const text = inputEl.value || "";
  const hasVar = /\{\{\s*[^{}\s]+\s*\}\}/.test(text);
  inputEl.classList.toggle("has-var-highlight", hasVar);
  if (!hasVar) {
    contentEl.innerHTML = "";
    return;
  }
  const { details } = getEffectiveVariables();
  contentEl.innerHTML = bodyEngine.highlightVarsInText(text, details);
  contentEl.style.transform = `translateX(${-inputEl.scrollLeft}px)`;
}

export function createVarHighlightInput({ placeholder = "", value = "", onInput }) {
  const wrap = document.createElement("div");
  wrap.className = "var-input-wrap";

  const backdrop = document.createElement("div");
  backdrop.className = "var-input-backdrop";
  backdrop.setAttribute("aria-hidden", "true");

  const content = document.createElement("span");
  content.className = "var-input-content";
  backdrop.appendChild(content);

  const input = document.createElement("input");
  input.type = "text";
  input.className = "var-input-field";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = placeholder;
  input.value = value || "";

  const refresh = () => updateVarInputHighlight(input, content);
  input._refreshVarHighlight = refresh;

  input.addEventListener("input", () => {
    refresh();
    if (onInput) onInput(input.value);
  });
  input.addEventListener("scroll", () => {
    content.style.transform = `translateX(${-input.scrollLeft}px)`;
  });

  attachVarTokenHoverAndClick(input, backdrop);

  wrap.appendChild(backdrop);
  wrap.appendChild(input);
  refresh();
  return { wrap, input, backdrop, content, refresh };
}

