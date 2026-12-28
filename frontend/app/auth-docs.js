import { authEngine, docsEngine, state } from "./state.js";
import { persistLocalState } from "./welcome-precheck.js";
import { renderTree } from "./sidebar-tree.js";
import { els } from "./dom.js";
import { renderRequestDocsPreview } from "./request-auth-docs-ui.js";
import { escapeHtml } from "./utils.js";
import { openCollectionConfigTab } from "./collection-config.js";

// ==========================================================================
// Authorization & Docs State Helpers + Collection Config View
// ==========================================================================
function persistAuthAndDocsOverrides() {
  try {
    localStorage.setItem("postman_lightweight_col_auth_v1", JSON.stringify(state.collectionAuthOverrides));
    localStorage.setItem("postman_lightweight_req_auth_v1", JSON.stringify(state.requestAuthOverrides));
    localStorage.setItem("postman_lightweight_col_docs_v1", JSON.stringify(state.collectionDocsOverrides));
    localStorage.setItem("postman_lightweight_req_docs_v1", JSON.stringify(state.requestDocsOverrides));
  } catch {
    // Ignore storage quota errors
  }
}

function getAuthIconSvg(iconName) {
  switch (iconName) {
    case "inherit":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 5V3.5A1.5 1.5 0 0 1 5.5 2h5A1.5 1.5 0 0 1 12 3.5V5"/><path d="M8 5v8"/><path d="M5.5 10.5L8 13l2.5-2.5"/></svg>`;
    case "key":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="5.5" cy="10.5" r="3"/><path d="M7.8 8.2L13.5 2.5"/><path d="M11 5l2 2"/></svg>`;
    case "basic":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="4" width="12" height="8" rx="1.5"/><circle cx="5.5" cy="8" r="1" fill="currentColor"/><circle cx="8" cy="8" r="1" fill="currentColor"/><circle cx="10.5" cy="8" r="1" fill="currentColor"/></svg>`;
    case "bearer":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><text x="8" y="11" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">B</text></svg>`;
    case "lock":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>`;
    case "hawk":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><text x="8" y="11" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">H</text></svg>`;
    case "jwt":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2.1 2.1M10.1 10.1l2.1 2.1M12.2 3.8l-2.1 2.1M5.9 10.1l-2.1 2.1"/></svg>`;
    case "oauth1":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="5.5"/><text x="8" y="10.8" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">A1</text></svg>`;
    case "oauth2":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="5.5"/><text x="8" y="10.8" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">A2</text></svg>`;
    case "edgegrid":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="#38bdf8" stroke-width="1.5"><path d="M11.5 5.2A4.5 4.5 0 1 0 11.5 11"/><path d="M10 6.8a2.5 2.5 0 1 0 0 2.8"/></svg>`;
    case "asap":
      return `<svg viewBox="0 0 16 16" fill="#2684ff"><path d="M8 2.5L2.5 13h3.2L8 8.3 10.3 13h3.2L8 2.5z"/></svg>`;
    case "aws":
      return `<svg viewBox="0 0 16 16" fill="none" stroke="#f59e0b" stroke-width="1.4"><path d="M3 10.5c2.8 2 7.2 2 10 0"/><path d="M11.5 9.5l1.8 1-1.2 1.7"/><text x="8" y="8" text-anchor="middle" font-size="6.5" font-weight="700" fill="#e6eaf2" stroke="none">AWS</text></svg>`;
    case "ntlm":
      return `<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="5" height="5" fill="#f25022"/><rect x="8.5" y="2.5" width="5" height="5" fill="#7fba00"/><rect x="2.5" y="8.5" width="5" height="5" fill="#00a4ef"/><rect x="8.5" y="8.5" width="5" height="5" fill="#ffb900"/></svg>`;
    case "noauth":
    default:
      return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="5.5" cy="10.5" r="2.5"/><path d="M7.5 8.5L13 3"/><path d="M3 3l10 10"/></svg>`;
  }
}

export function getCollectionAuth(collectionId) {
  if (!authEngine) return { type: "noauth", config: {} };
  if (!collectionId) return authEngine.createEmptyAuthState("noauth");
  const override = state.collectionAuthOverrides[collectionId];
  if (override && override.type) {
    return { type: override.type, config: { ...(override.config || {}) } };
  }
  const detail = state.collectionDetails.get(collectionId);
  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  const rawAuth = detail?.auth ?? localCol?.auth ?? null;
  return authEngine.parsePostmanAuth(rawAuth, "noauth");
}

export function setCollectionAuth(collectionId, authState) {
  if (!collectionId || !authEngine) return;
  const normalized = {
    type: authState?.type || "noauth",
    config: { ...(authState?.config || {}) },
  };
  state.collectionAuthOverrides[collectionId] = normalized;
  persistAuthAndDocsOverrides();

  const serialized = authEngine.serializePostmanAuth(normalized);
  const detail = state.collectionDetails.get(collectionId);
  if (detail) {
    detail.auth = serialized;
  }
  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  if (localCol) {
    localCol.auth = serialized;
    persistLocalState();
  }
  updateCollectionAuthIndicator(collectionId);
  renderTree();
}

export function getCollectionDocs(collectionId) {
  if (!collectionId) return "";
  if (state.collectionDocsOverrides[collectionId] !== undefined) {
    return state.collectionDocsOverrides[collectionId];
  }
  const detail = state.collectionDetails.get(collectionId);
  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  const rawDesc = detail?.description ?? localCol?.description ?? "";
  return docsEngine ? docsEngine.extractDescription(rawDesc) : String(rawDesc || "");
}

export function setCollectionDocs(collectionId, markdown) {
  if (!collectionId) return;
  const text = String(markdown ?? "");
  state.collectionDocsOverrides[collectionId] = text;
  persistAuthAndDocsOverrides();

  const detail = state.collectionDetails.get(collectionId);
  if (detail) detail.description = text;
  const localCol = state.localData.collections.find((c) => c.id === collectionId);
  if (localCol) {
    localCol.description = text;
    persistLocalState();
  }
  if (els.colDocsDot) {
    els.colDocsDot.classList.toggle("hidden", !text.trim());
  }
}

export function getRequestAuth(tab) {
  if (!authEngine) return { type: "noauth", config: {} };
  if (!tab) return authEngine.createEmptyAuthState("noauth");
  if (!tab.auth) {
    tab.auth = authEngine.parsePostmanAuth(tab.item?.auth, tab.collectionId ? "inherit" : "noauth");
  }
  return tab.auth;
}

export function setRequestAuth(tab, authState) {
  if (!tab || !authEngine) return;
  const normalized = {
    type: authState?.type || (tab.collectionId ? "inherit" : "noauth"),
    config: { ...(authState?.config || {}) },
  };
  tab.auth = normalized;
  if (tab.item?.id) {
    state.requestAuthOverrides[tab.item.id] = normalized;
    persistAuthAndDocsOverrides();
    if (tab.item.isLocal) {
      tab.item.auth = authEngine.serializePostmanAuth(normalized);
      persistLocalState();
    }
  }
  updateRequestAuthIndicator(tab);
  renderRequestDocsPreview(tab);
}

export function getRequestDocs(tab) {
  if (!tab) return "";
  if (typeof tab.description === "string") return tab.description;
  const raw = tab.item?.description ?? "";
  return docsEngine ? docsEngine.extractDescription(raw) : String(raw || "");
}

export function setRequestDocs(tab, markdown) {
  if (!tab) return;
  const text = String(markdown ?? "");
  tab.description = text;
  if (tab.item?.id) {
    state.requestDocsOverrides[tab.item.id] = text;
    persistAuthAndDocsOverrides();
    if (tab.item.isLocal) {
      tab.item.description = text;
      persistLocalState();
    }
  }
  if (els.docsDot) {
    els.docsDot.classList.toggle("hidden", !text.trim());
  }
}

export function updateRequestAuthIndicator(tab) {
  if (!els.authDot || !authEngine || !tab) return;
  const reqAuth = getRequestAuth(tab);
  const colAuth = tab.collectionId ? getCollectionAuth(tab.collectionId) : null;
  const active = authEngine.hasActiveAuth(reqAuth, colAuth);
  els.authDot.classList.toggle("hidden", !active);
}

export function updateCollectionAuthIndicator(collectionId) {
  if (!els.colAuthDot || !authEngine) return;
  const colAuth = getCollectionAuth(collectionId);
  const active = authEngine.hasActiveAuth(colAuth, null);
  els.colAuthDot.classList.toggle("hidden", !active);
}

export function closeAuthDropdowns() {
  if (els.reqAuthTypeMenu) {
    els.reqAuthTypeMenu.classList.add("hidden");
    els.reqAuthTypeBtn?.setAttribute("aria-expanded", "false");
  }
  if (els.colAuthTypeMenu) {
    els.colAuthTypeMenu.classList.add("hidden");
    els.colAuthTypeBtn?.setAttribute("aria-expanded", "false");
  }
}

export function renderAuthEditor({
  typeBtn,
  typeIcon,
  typeLabel,
  typeMenu,
  fieldsContainer,
  authState,
  includeInherit = false,
  parentCollectionId = null,
  onChange,
}) {
  if (!authEngine || !typeBtn || !typeMenu || !fieldsContainer) return;

  const currentType = authState?.type || (includeInherit ? "inherit" : "noauth");
  const meta = authEngine.getAuthTypeMeta(currentType);

  typeIcon.innerHTML = getAuthIconSvg(meta.icon);
  typeLabel.textContent = meta.label;

  // Build custom grouped dropdown menu
  typeMenu.innerHTML = "";
  const availableTypes = authEngine.AUTH_TYPES.filter((t) => includeInherit || !t.requestOnly);
  let lastGroup = null;
  for (const t of availableTypes) {
    if (lastGroup !== null && t.group !== lastGroup) {
      const div = document.createElement("div");
      div.className = "auth-dropdown-divider";
      typeMenu.appendChild(div);
    }
    lastGroup = t.group;

    const itemBtn = document.createElement("button");
    itemBtn.type = "button";
    itemBtn.className = `auth-dropdown-item${t.id === currentType ? " selected" : ""}`;
    itemBtn.setAttribute("role", "option");
    itemBtn.setAttribute("aria-selected", t.id === currentType ? "true" : "false");
    itemBtn.innerHTML = `<span class="auth-dropdown-check">${t.id === currentType ? "✓" : ""}</span><span class="auth-type-icon">${getAuthIconSvg(t.icon)}</span><span>${escapeHtml(t.label)}</span>`;
    itemBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextConfig = {};
      for (const f of t.fields) {
        if (authState?.config?.[f.key] !== undefined) {
          nextConfig[f.key] = authState.config[f.key];
        } else if (f.defaultValue !== undefined) {
          nextConfig[f.key] = f.defaultValue;
        }
      }
      closeAuthDropdowns();
      onChange({ type: t.id, config: nextConfig }, true);
    });
    typeMenu.appendChild(itemBtn);
  }

  // Build right-side fields pane
  fieldsContainer.innerHTML = "";
  const titleEl = document.createElement("h3");
  titleEl.className = "auth-config-title";
  titleEl.textContent = meta.label;
  fieldsContainer.appendChild(titleEl);

  const descEl = document.createElement("p");
  descEl.className = "auth-config-desc";
  descEl.textContent = meta.description;
  fieldsContainer.appendChild(descEl);

  if (currentType === "inherit") {
    const banner = document.createElement("div");
    banner.className = "auth-inherited-banner";
    if (parentCollectionId) {
      const colSummary = state.collections.find((c) => c.id === parentCollectionId);
      const colDetail = state.collectionDetails.get(parentCollectionId);
      const colName = colDetail?.name || colSummary?.name || "Parent Collection";
      const colAuth = getCollectionAuth(parentCollectionId);
      const colMeta = authEngine.getAuthTypeMeta(colAuth.type);
      banner.innerHTML = `<div class="auth-inherited-summary">Inheriting <strong>${escapeHtml(colMeta.label)}</strong> from collection <strong>${escapeHtml(colName)}</strong>.</div>`;
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "auth-inherited-link";
      openBtn.textContent = "Configure collection authorization →";
      openBtn.addEventListener("click", () => {
        openCollectionConfigTab(parentCollectionId, "col-auth");
      });
      banner.appendChild(openBtn);
    } else {
      banner.innerHTML = `<div class="auth-inherited-summary">This scratch request does not belong to a collection. Choose an Auth type on the left or save it into a collection.</div>`;
    }
    fieldsContainer.appendChild(banner);
    return;
  }

  if (!meta.fields.length) {
    return;
  }

  const form = document.createElement("div");
  form.className = "auth-fields-form";

  for (const field of meta.fields) {
    const row = document.createElement("div");
    row.className = `auth-field-row${field.type === "textarea" ? " align-top" : ""}`;

    const label = document.createElement("label");
    label.className = "auth-field-label";
    label.textContent = field.label;
    row.appendChild(label);

    const currentVal = authState?.config?.[field.key] ?? field.defaultValue ?? "";

    if (field.type === "select") {
      const wrap = document.createElement("div");
      wrap.className = "auth-field-input-wrap";
      const sel = document.createElement("select");
      sel.className = "select-input";
      for (const opt of field.options || []) {
        const o = document.createElement("option");
        o.value = opt.value;
        o.textContent = opt.label;
        sel.appendChild(o);
      }
      sel.value = currentVal;
      sel.addEventListener("change", () => {
        const next = {
          type: currentType,
          config: { ...(authState?.config || {}), [field.key]: sel.value },
        };
        authState.config = next.config;
        onChange(next, false);
      });
      wrap.appendChild(sel);
      row.appendChild(wrap);
    } else if (field.type === "textarea") {
      const ta = document.createElement("textarea");
      ta.className = "auth-field-textarea";
      ta.placeholder = field.placeholder || "";
      ta.value = currentVal;
      ta.spellcheck = false;
      ta.addEventListener("input", () => {
        const next = {
          type: currentType,
          config: { ...(authState?.config || {}), [field.key]: ta.value },
        };
        authState.config = next.config;
        onChange(next, false);
      });
      row.appendChild(ta);
    } else {
      const wrap = document.createElement("div");
      wrap.className = "auth-field-input-wrap";
      const input = document.createElement("input");
      input.type = field.type === "password" ? "password" : "text";
      input.className = "text-input";
      input.placeholder = field.placeholder || "";
      input.value = currentVal;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.addEventListener("input", () => {
        const next = {
          type: currentType,
          config: { ...(authState?.config || {}), [field.key]: input.value },
        };
        authState.config = next.config;
        onChange(next, false);
      });
      wrap.appendChild(input);

      if (field.type === "password") {
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "btn btn-ghost btn-xs";
        toggleBtn.textContent = "Show";
        toggleBtn.addEventListener("click", () => {
          const isHidden = input.type === "password";
          input.type = isHidden ? "text" : "password";
          toggleBtn.textContent = isHidden ? "Hide" : "Show";
        });
        wrap.appendChild(toggleBtn);
      }

      row.appendChild(wrap);
    }

    form.appendChild(row);
  }

  fieldsContainer.appendChild(form);
}

