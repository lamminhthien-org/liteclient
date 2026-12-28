import { escapeHtml } from "./utils.js";
import { cloudCache, cloudCacheMod, prefetchQueue, state } from "./state.js";
import { openRequestContextMenu } from "./request-context-menu.js";
import { selectRequest } from "./tabs.js";
import { els } from "./dom.js";
import { ensureCollectionLoaded } from "./collections-loader.js";
import { openCollectionContextMenu } from "./collection-context-menu.js";
import { openCollectionConfigTab } from "./collection-config.js";

export const CLOUD_SYNCED_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9"/><path d="m9 15 2 2 4-4"/></svg>`;
export const CLOUD_SYNCING_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

export function renderCloudSyncedIcon(title = "Synced to Postman Cloud") {
  return `<span class="cloud-synced-icon" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${CLOUD_SYNCED_SVG}</span>`;
}

function renderCloudSyncingIcon(title = "Syncing with Postman Cloud...") {
  return `<span class="cloud-syncing-icon" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${CLOUD_SYNCING_SVG}</span>`;
}

function itemMatchesFilter(item, query) {
  if (!query) return true;
  if ((item.name || "").toLowerCase().includes(query)) return true;
  if ((item.url || "").toLowerCase().includes(query)) return true;
  if (Array.isArray(item.items)) {
    return item.items.some((child) => itemMatchesFilter(child, query));
  }
  return false;
}

function renderItems(items, pathParts, query, collectionId = null) {
  const frag = document.createDocumentFragment();
  for (const item of items || []) {
    if (!itemMatchesFilter(item, query)) continue;

    const isFolder = item.$kind === "folder" || (Array.isArray(item.items) && item.items.length > 0 && !item.method);
    const node = document.createElement("div");
    node.className = "tree-node";

    if (isFolder) {
      const expanded = state.expandedIds.has(item.id) || Boolean(query);
      const row = document.createElement("div");
      row.className = "tree-row";
      row.innerHTML = `<span class="tree-caret">${expanded ? "▾" : "▸"}</span><span class="tree-label">${escapeHtml(item.name || "Folder")}</span>`;
      row.addEventListener("click", () => {
        if (state.expandedIds.has(item.id)) {
          state.expandedIds.delete(item.id);
        } else {
          state.expandedIds.add(item.id);
        }
        renderTree();
      });
      node.appendChild(row);

      if (expanded) {
        const children = document.createElement("div");
        children.className = "tree-children";
        children.appendChild(renderItems(item.items, [...pathParts, item.name], query, collectionId));
        node.appendChild(children);
      }
    } else {
      const method = (item.method || "GET").toUpperCase();
      const row = document.createElement("div");
      row.className = `tree-row${state.selectedRequestId === item.id ? " selected" : ""}`;
      const syncIcon = item.isLocal
        ? `<span class="local-badge" title="Stored locally">Local</span>`
        : item.id
          ? renderCloudSyncedIcon("API synced to Postman Cloud")
          : "";
      const reqMoreBtnHtml = `<button type="button" class="tree-vars-btn tree-more-btn" title="More request actions (⋯)" aria-haspopup="menu">⋯</button>`;
      const reqLabel = item.name || "Untitled Request";
      row.innerHTML = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span><span class="tree-label" title="${escapeHtml(reqLabel)}">${escapeHtml(reqLabel)}</span>${reqMoreBtnHtml}${syncIcon}`;
      const reqMoreBtn = row.querySelector(".tree-more-btn");
      if (reqMoreBtn) {
        reqMoreBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const rect = reqMoreBtn.getBoundingClientRect();
          openRequestContextMenu(collectionId, item.id, reqLabel, pathParts, rect.right, rect.bottom + 4);
        });
      }
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openRequestContextMenu(collectionId, item.id, reqLabel, pathParts, e.clientX, e.clientY);
      });
      row.addEventListener("click", () => {
        selectRequest(item, pathParts, collectionId);
      });
      node.appendChild(row);
    }

    frag.appendChild(node);
  }
  return frag;
}

export function renderTree() {
  const query = state.filterText.trim().toLowerCase();
  els.collectionTree.innerHTML = "";

  if (!state.collections.length) {
    els.collectionTree.innerHTML = `<div class="empty-state">No collections in this workspace.</div>`;
    return;
  }

  for (const col of state.collections) {
    const detail = state.collectionDetails.get(col.id);
    const childMatch = Boolean(
      query && detail && Array.isArray(detail.items) && detail.items.some((i) => itemMatchesFilter(i, query))
    );
    if (query) {
      const nameMatch = col.name.toLowerCase().includes(query);
      if (!nameMatch && !childMatch) continue;
    }

    const expanded = state.expandedIds.has(col.id) || childMatch;
    const node = document.createElement("div");
    node.className = "tree-node";

    const row = document.createElement("div");
    const isSelectedCol = state.activeTabId === `col-config:${col.id}`;
    row.className = `tree-row${isSelectedCol ? " selected" : ""}`;
    const isSyncing = Boolean((detail && detail.loading) || state.revalidatingIds.has(col.id));
    const isSynced = Boolean(col.id) && !col.isLocal && !isSyncing && !(detail && detail.error);
    const syncIcon = col.isLocal
      ? `<span class="local-badge" title="Stored locally">Local</span>`
      : isSyncing
        ? renderCloudSyncingIcon("Syncing collection from Postman Cloud...")
        : isSynced
          ? renderCloudSyncedIcon("Collection synced to Postman Cloud")
          : "";
    const moreBtnHtml = `<button type="button" class="tree-vars-btn tree-more-btn" title="More collection actions (⋯)" aria-haspopup="menu">⋯</button>`;
    row.innerHTML = `<span class="tree-caret" title="${expanded ? "Collapse" : "Expand"}">${expanded ? "▾" : "▸"}</span><span class="tree-label" title="${escapeHtml(col.name)}"><strong>${escapeHtml(col.name)}</strong></span>${moreBtnHtml}${syncIcon}`;
    const caretEl = row.querySelector(".tree-caret");
    if (caretEl) {
      caretEl.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (state.expandedIds.has(col.id)) {
          state.expandedIds.delete(col.id);
          renderTree();
        } else {
          state.expandedIds.add(col.id);
          renderTree();
          await ensureCollectionLoaded(col.id);
        }
      });
    }
    const moreBtn = row.querySelector(".tree-more-btn");
    if (moreBtn) {
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rect = moreBtn.getBoundingClientRect();
        openCollectionContextMenu(col.id, rect.right, rect.bottom + 4);
      });
    }
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCollectionContextMenu(col.id, e.clientX, e.clientY);
    });
    if (!col.isLocal && col.id) {
      row.addEventListener("mouseenter", () => {
        const cached = cloudCache.collectionDetails[col.id];
        if (cached && cloudCacheMod && cloudCacheMod.isFresh(cached)) return;
        prefetchQueue.enqueue(
          `col:${col.id}`,
          () => ensureCollectionLoaded(col.id, { background: true }),
          { highPriority: true }
        );
      });
    }
    row.addEventListener("click", async () => {
      if (!state.expandedIds.has(col.id)) {
        state.expandedIds.add(col.id);
      }
      await openCollectionConfigTab(col.id);
    });
    node.appendChild(row);

    if (expanded) {
      const children = document.createElement("div");
      children.className = "tree-children";
      if (!detail || detail.loading) {
        children.innerHTML = `<div class="empty-state sync-loading-state">${CLOUD_SYNCING_SVG}<span>Syncing collection...</span></div>`;
      } else if (detail.error) {
        children.innerHTML = `<div class="empty-state">Error: ${escapeHtml(detail.error)}</div>`;
      } else if (!detail.items || !detail.items.length) {
        children.innerHTML = `<div class="empty-state">Empty collection</div>`;
      } else {
        children.appendChild(renderItems(detail.items, [col.name], query, col.id));
      }
      node.appendChild(children);
    }

    els.collectionTree.appendChild(node);
  }
}


els.treeFilter.addEventListener("input", (e) => {
  state.filterText = e.target.value;
  renderTree();
});

