import { LOCAL_WORKSPACE_ID, engine, exportCollection, importCollection, invoke, localStore, state } from "./state.js";
import { loadCollections } from "./collections-loader.js";
import { PUBLIC_RESOURCE_CATALOG, loadGitConfig, populateResourcesForkSelect, saveGitConfig } from "./resources-catalog.js";
import { escapeHtml, hideModalStatus, showModalStatus } from "./utils.js";
import { openForkModal } from "./modals-col-ops.js";


export function initResourcesPublic() {
  // --- Private / Public Resources Tab Switching ---
  const resTabBtns = Array.from(document.querySelectorAll(".resource-tab-btn[data-res-tab]"));
  const privatePane = document.getElementById("res-tab-private");
  const publicPane = document.getElementById("res-tab-public");

  function setResourcesSubTab(tabName) {
    const isPublic = tabName === "public";
    resTabBtns.forEach((btn) => {
      const active = btn.dataset.resTab === (isPublic ? "public" : "private");
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    privatePane?.classList.toggle("hidden", isPublic);
    publicPane?.classList.toggle("hidden", !isPublic);
  }

  resTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => setResourcesSubTab(btn.dataset.resTab));
  });

  // --- Public Resources Catalog ---
  const publicSearchInput = document.getElementById("public-res-search");
  const publicListEl = document.getElementById("public-res-list");
  const publicStatusEl = document.getElementById("public-res-status");
  const publicUrlInput = document.getElementById("public-res-url-input");
  const publicUrlBtn = document.getElementById("public-res-url-btn");
  const publicUrlStatusEl = document.getElementById("public-res-url-status");

  function setPublicStatus(el, kind, msg) {
    if (!el) return;
    if (!msg) {
      el.className = "public-res-status hidden";
      el.textContent = "";
      return;
    }
    el.className = `public-res-status${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
    el.textContent = msg;
  }

  function clonePublicCatalogItem(entry, isFork) {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const clonedItems = (entry.items || []).map((item, idx) => ({
      ...JSON.parse(JSON.stringify(item)),
      id: `local-req-${suffix}-${idx}`,
    }));
    const col = {
      id: `local-col-${suffix}`,
      $kind: "collection",
      name: isFork ? `${entry.name} (Fork)` : entry.name,
      description: entry.description || "",
      variables: JSON.parse(JSON.stringify(entry.variables || [])),
      items: clonedItems,
      isLocal: true,
    };
    if (isFork) {
      col.forkedFrom = {
        id: entry.id,
        name: entry.name,
        source: "public",
        forkedAt: new Date().toISOString(),
      };
    }
    return col;
  }

  async function addPublicEntryToLocal(entry, isFork) {
    if (!localStore) {
      setPublicStatus(publicStatusEl, "err", "Local storage engine is unavailable.");
      return;
    }
    const newCol = clonePublicCatalogItem(entry, isFork);
    if (!state.localData) state.localData = { collections: [], environments: [] };
    if (!Array.isArray(state.localData.collections)) state.localData.collections = [];
    state.localData.collections.push(newCol);
    localStore.saveLocalData(state.localData);
    if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
      await loadCollections(LOCAL_WORKSPACE_ID);
    }
    populateResourcesForkSelect();
    setPublicStatus(
      publicStatusEl,
      "ok",
      `${isFork ? "Forked" : "Imported"} "${newCol.name}" into your Private/Local collections.`
    );
  }

  function renderPublicCatalog() {
    if (!publicListEl) return;
    const query = (publicSearchInput?.value || "").trim().toLowerCase();
    const filtered = PUBLIC_RESOURCE_CATALOG.filter((item) => {
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) ||
        (item.category || "").toLowerCase().includes(query) ||
        (item.description || "").toLowerCase().includes(query)
      );
    });

    if (!filtered.length) {
      publicListEl.innerHTML = `<div class="empty-state">No public collections match "${escapeHtml(query)}".</div>`;
      return;
    }

    publicListEl.innerHTML = filtered
      .map((item) => {
        const reqCount = (item.items || []).length;
        return `
          <div class="public-resource-item" data-pub-id="${escapeHtml(item.id)}">
            <div class="public-resource-header">
              <span class="public-resource-title">${escapeHtml(item.name)}</span>
              <span class="public-badge">Public</span>
            </div>
            <div class="public-resource-meta">${escapeHtml(item.category || "API")} · ${reqCount} request${reqCount === 1 ? "" : "s"}</div>
            <p class="public-resource-desc">${escapeHtml(item.description || "")}</p>
            <div class="public-resource-actions">
              <button type="button" class="btn btn-primary btn-xs" data-pub-action="fork" data-pub-id="${escapeHtml(item.id)}">Fork</button>
              <button type="button" class="btn btn-ghost btn-xs" data-pub-action="import" data-pub-id="${escapeHtml(item.id)}">Import</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  publicSearchInput?.addEventListener("input", renderPublicCatalog);
  publicListEl?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-pub-action]");
    if (!btn) return;
    const entry = PUBLIC_RESOURCE_CATALOG.find((c) => c.id === btn.dataset.pubId);
    if (!entry) return;
    await addPublicEntryToLocal(entry, btn.dataset.pubAction === "fork");
  });
  renderPublicCatalog();

  // --- Import from Public URL ---
  publicUrlBtn?.addEventListener("click", async () => {
    const url = (publicUrlInput?.value || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      setPublicStatus(publicUrlStatusEl, "err", "Enter a valid http:// or https:// URL.");
      return;
    }
    if (!importCollection || !localStore) {
      setPublicStatus(publicUrlStatusEl, "err", "Import engine is not loaded.");
      return;
    }
    publicUrlBtn.disabled = true;
    setPublicStatus(publicUrlStatusEl, "", "Fetching specification...");
    try {
      let rawText = "";
      if (invoke) {
        const resp = await invoke("proxy_request", {
          request: {
            url,
            method: "GET",
            headers: [["Accept", "application/json, application/x-yaml, text/yaml, text/plain, */*"]],
            bodyBase64: null,
            timeoutMs: 20000,
            followRedirects: true,
          },
        });
        if (resp.status >= 400) {
          throw new Error(`HTTP ${resp.status} ${resp.statusText || ""}`.trim());
        }
        const bytes = resp.bodyBase64
          ? Uint8Array.from(atob(resp.bodyBase64), (c) => c.charCodeAt(0))
          : new Uint8Array();
        rawText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      } else {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
        rawText = await resp.text();
      }

      const parsed = importCollection.parsePostmanCollection(rawText);
      if (!parsed.ok) {
        throw new Error(parsed.error || "Unsupported specification format.");
      }
      const merged = importCollection.mergeImportedCollection(state.localData, parsed.collection, "create");
      state.localData = merged.localData;
      localStore.saveLocalData(state.localData);
      if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
        await loadCollections(LOCAL_WORKSPACE_ID);
      }
      populateResourcesForkSelect();
      const fmtLabel = parsed.format ? `[${parsed.format}] ` : "";
      setPublicStatus(
        publicUrlStatusEl,
        "ok",
        `${fmtLabel}Imported "${merged.collection.name}" (${parsed.stats.requests} request(s)) into Private collections.`
      );
    } catch (err) {
      setPublicStatus(publicUrlStatusEl, "err", `Import failed: ${err?.message || String(err)}`);
    } finally {
      publicUrlBtn.disabled = false;
    }
  });

  // --- Fork Collection ---
  const resForkSelect = document.getElementById("res-fork-select");
  const resForkBtn = document.getElementById("res-fork-btn");
  if (resForkBtn) {
    resForkBtn.addEventListener("click", async () => {
      const colId = resForkSelect?.value;
      if (!colId) return;
      await openForkModal(colId);
    });
  }

}
