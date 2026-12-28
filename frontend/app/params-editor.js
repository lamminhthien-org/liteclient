import { normalizeKeyValueList } from "./utils.js";
import { bodyEngine } from "./state.js";
import { els } from "./dom.js";
import { updateUrlHighlight } from "./url-highlight.js";
import { createVarHighlightInput } from "./body-highlight.js";

export function ensureTabParams(tab) {
  if (!tab) return [];
  if (!Array.isArray(tab.params)) {
    const fromItem = normalizeKeyValueList(tab.item?.queryParams);
    if (fromItem.length) {
      tab.params = fromItem.map((r) => ({
        enabled: r.disabled ? false : r.enabled !== false,
        key: String(r.key ?? ""),
        value: String(r.value ?? ""),
      }));
    } else {
      tab.params = bodyEngine.parseQueryParamsFromUrl(tab.url || "");
    }
  }
  return tab.params;
}

function updateParamsCount(tab) {
  if (!els.paramsCount) return;
  const params = ensureTabParams(tab);
  const activeCount = params.filter(
    (p) => p.enabled !== false && (String(p.key || "").trim() || String(p.value || "").trim())
  ).length;
  els.paramsCount.textContent = activeCount ? `(${activeCount})` : "";
}

let isSyncingParams = false;

function syncUrlFromParams(tab) {
  if (!tab || isSyncingParams) return;
  isSyncingParams = true;
  try {
    const params = ensureTabParams(tab);
    const nextUrl = bodyEngine.buildUrlWithQueryParams(els.reqUrl.value || tab.url || "", params);
    els.reqUrl.value = nextUrl;
    tab.url = nextUrl;
    updateUrlHighlight();
    updateParamsCount(tab);
  } finally {
    isSyncingParams = false;
  }
}

export function syncParamsFromUrl(tab) {
  if (!tab || isSyncingParams) return;
  isSyncingParams = true;
  try {
    const parsed = bodyEngine.parseQueryParamsFromUrl(els.reqUrl.value || "");
    const existing = ensureTabParams(tab);
    const disabledRows = existing.filter((p) => p.enabled === false);
    const emptyRows = existing.filter(
      (p) => p.enabled !== false && !String(p.key || "").length && !String(p.value || "").length
    );
    tab.params = [...parsed, ...disabledRows, ...(parsed.length || disabledRows.length ? [] : emptyRows)];
    renderParamsRows(tab);
  } finally {
    isSyncingParams = false;
  }
}

export function renderParamsRows(tab) {
  if (!els.paramsTable) return;
  const params = ensureTabParams(tab);
  els.paramsTable.innerHTML = "";
  if (!params.length) {
    params.push({ enabled: true, key: "", value: "" });
  }
  params.forEach((row, idx) => {
    const el = document.createElement("div");
    el.className = "body-kv-row";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "body-kv-check";
    check.checked = row.enabled !== false;
    check.addEventListener("change", () => {
      row.enabled = check.checked;
      syncUrlFromParams(tab);
    });

    const keyField = createVarHighlightInput({
      placeholder: "Key",
      value: row.key || "",
      onInput: (val) => {
        row.key = val;
        syncUrlFromParams(tab);
      },
    });

    const valField = createVarHighlightInput({
      placeholder: "Value",
      value: row.value || "",
      onInput: (val) => {
        row.value = val;
        syncUrlFromParams(tab);
      },
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.title = "Remove param";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => {
      params.splice(idx, 1);
      renderParamsRows(tab);
      syncUrlFromParams(tab);
    });

    el.appendChild(check);
    el.appendChild(keyField.wrap);
    el.appendChild(valField.wrap);
    el.appendChild(delBtn);
    els.paramsTable.appendChild(el);
  });
  updateParamsCount(tab);
}

