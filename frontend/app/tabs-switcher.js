import { els } from "./dom.js";
import { authEngine, bodyEngine, state, tabDirty, tabHistory } from "./state.js";
import { escapeHtml } from "./utils.js";
import { renderCloudSyncedIcon } from "./sidebar-tree.js";
import { activateTab, closeTab, updateSaveButtonDirtyState } from "./tabs.js";
import { ensureTabParams } from "./params-editor.js";

export function renderOpenTabs() {
  els.openTabs.innerHTML = "";
  for (const tab of state.openTabs) {
    const el = document.createElement("div");
    const dirty = tabDirty ? tabDirty.isTabDirty(tab) : false;
    el.className = `req-tab${tab.id === state.activeTabId ? " active" : ""}${dirty ? " is-dirty" : ""}`;
    el.dataset.tabId = tab.id;
    if (tab.kind === "collection") {
      el.innerHTML = `<span class="req-tab-col-icon" title="Collection Config">C</span><span class="req-tab-name">${escapeHtml(tab.name)}</span><button class="req-tab-close" title="Close tab">×</button>`;
    } else if (tab.kind === "runner") {
      el.innerHTML = `<span class="req-tab-runner-icon" title="Collection Runner">▷</span><span class="req-tab-name">${escapeHtml(tab.name || "Runner")}</span><button class="req-tab-close" title="Close tab">×</button>`;
    } else {
      const syncIcon = tab.item ? renderCloudSyncedIcon("Synced to Postman Cloud") : "";
      el.innerHTML = `<span class="method-badge method-${escapeHtml(tab.method)}">${escapeHtml(tab.method)}</span><span class="req-tab-name">${escapeHtml(tab.name)}</span>${syncIcon}<button class="req-tab-close" title="${dirty ? "Unsaved changes — click to close" : "Close tab"}"><span class="req-tab-dirty-dot" aria-hidden="true"></span><span class="req-tab-close-x">×</span></button>`;
    }
    el.addEventListener("click", (e) => {
      if (e.target.closest(".req-tab-close")) {
        closeTab(tab.id);
        return;
      }
      activateTab(tab.id);
    });
    els.openTabs.appendChild(el);
  }
  const activeEl = els.openTabs.querySelector(".req-tab.active");
  if (activeEl) {
    activeEl.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  updateSaveButtonDirtyState();
  updateTabsOverflowButton();
  if (els.tabsSwitcherPopover && !els.tabsSwitcherPopover.classList.contains("hidden")) {
    renderTabsSwitcher();
  }
}

let tabsSwitcherClosedCollapsed = false;
let tabsSwitcherSelectedIdx = -1;

function updateTabsOverflowButton() {
  if (!els.tabsOverflowBtn || !els.openTabs) return;
  const isOverflowing = els.openTabs.scrollWidth > els.openTabs.clientWidth + 1;
  const hasClosed = Array.isArray(state.recentlyClosedTabs) && state.recentlyClosedTabs.length > 0;
  const isOpen = els.tabsSwitcherPopover && !els.tabsSwitcherPopover.classList.contains("hidden");
  const shouldShow = isOverflowing || hasClosed || isOpen;
  els.tabsOverflowBtn.classList.toggle("hidden", !shouldShow);
}

function positionTabsSwitcher() {
  if (!els.tabsSwitcherPopover) return;
  const anchor =
    els.tabsOverflowBtn && !els.tabsOverflowBtn.classList.contains("hidden")
      ? els.tabsOverflowBtn
      : els.newTabBtn;
  if (!anchor) return;
  const rect = anchor.getBoundingClientRect();
  const popWidth = 340;
  const margin = 12;
  const left = Math.max(margin, Math.min(rect.right - popWidth, window.innerWidth - popWidth - margin));
  const top = Math.min(rect.bottom + 6, window.innerHeight - 120);
  els.tabsSwitcherPopover.style.left = `${left}px`;
  els.tabsSwitcherPopover.style.top = `${top}px`;
}

function reopenClosedTab(closedEntry) {
  if (!closedEntry || !closedEntry.id) return;
  if (tabHistory) {
    state.recentlyClosedTabs = tabHistory.removeClosedTab(state.recentlyClosedTabs, closedEntry.id);
    tabHistory.saveRecentlyClosed(state.recentlyClosedTabs);
  } else {
    state.recentlyClosedTabs = state.recentlyClosedTabs.filter((t) => t.id !== closedEntry.id);
  }

  const existing = state.openTabs.find((t) => t.id === closedEntry.id);
  if (existing) {
    activateTab(existing.id);
    return;
  }

  const kind = closedEntry.kind || "request";
  if (kind === "collection" || kind === "runner") {
    state.openTabs.push({
      id: closedEntry.id,
      kind,
      name: closedEntry.name || (kind === "runner" ? "Runner" : "Collection"),
      collectionId: closedEntry.collectionId || null,
    });
    activateTab(closedEntry.id);
    return;
  }

  const restoredTab = {
    id: closedEntry.id,
    kind: "request",
    name: closedEntry.name || "Untitled Request",
    method: (closedEntry.method || "GET").toUpperCase(),
    url: closedEntry.url || "",
    path: closedEntry.path || "",
    collectionId: closedEntry.collectionId || null,
    item: closedEntry.item || null,
    params: Array.isArray(closedEntry.params) ? closedEntry.params : undefined,
    body: closedEntry.body || bodyEngine.createEmptyBodyState(),
    auth:
      closedEntry.auth ||
      (authEngine ? authEngine.createEmptyAuthState("noauth") : { type: "noauth", config: {} }),
    description: closedEntry.description || "",
    scripts: closedEntry.scripts || { beforeRequest: "", afterResponse: "" },
    savedSnapshot: typeof closedEntry.savedSnapshot === "string" ? closedEntry.savedSnapshot : null,
  };
  ensureTabParams(restoredTab);
  state.openTabs.push(restoredTab);
  activateTab(restoredTab.id);
}

function renderTabsSwitcherItem(tab, isClosed) {
  const btn = document.createElement("button");
  btn.type = "button";
  const isActive = !isClosed && tab.id === state.activeTabId;
  const dirty = !isClosed && tabDirty ? tabDirty.isTabDirty(tab) : false;
  btn.className = `tabs-switcher-item${isActive ? " is-active" : ""}`;
  btn.dataset.tabId = tab.id;
  btn.dataset.isClosed = isClosed ? "1" : "0";

  let leadingHtml = "";
  if (tab.kind === "collection") {
    leadingHtml = `<span class="tabs-switcher-item-icon" title="Collection">C</span>`;
  } else if (tab.kind === "runner") {
    leadingHtml = `<span class="tabs-switcher-item-icon" title="Runner">▷</span>`;
  } else {
    const method = (tab.method || "GET").toUpperCase();
    leadingHtml = `<span class="method-badge method-${escapeHtml(method)}">${escapeHtml(method)}</span>`;
  }

  const dirtyDotHtml = dirty ? `<span class="tabs-switcher-dirty-dot" title="Unsaved changes" aria-hidden="true"></span>` : "";
  btn.innerHTML = `${leadingHtml}<span class="tabs-switcher-item-name">${escapeHtml(tab.name || "Untitled Request")}</span>${dirtyDotHtml}`;

  btn.addEventListener("click", () => {
    closeTabsSwitcher();
    if (isClosed) {
      reopenClosedTab(tab);
    } else {
      activateTab(tab.id);
    }
  });
  return btn;
}

function renderTabsSwitcher() {
  if (!els.tabsSwitcherPopover || !els.tabsSwitcherOpenList) return;
  const query = els.tabsSwitcherSearch ? els.tabsSwitcherSearch.value : "";
  const filteredOpen = tabHistory ? tabHistory.filterTabs(state.openTabs, query) : state.openTabs;
  const filteredClosed = tabHistory
    ? tabHistory.filterTabs(state.recentlyClosedTabs, query)
    : state.recentlyClosedTabs;

  els.tabsSwitcherOpenList.innerHTML = "";
  for (const tab of filteredOpen) {
    els.tabsSwitcherOpenList.appendChild(renderTabsSwitcherItem(tab, false));
  }

  if (els.tabsSwitcherClosedSection && els.tabsSwitcherClosedList && els.tabsSwitcherClosedToggle) {
    if (filteredClosed.length > 0) {
      els.tabsSwitcherClosedSection.classList.remove("hidden");
      const collapsed = tabsSwitcherClosedCollapsed && !query.trim();
      els.tabsSwitcherClosedToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      els.tabsSwitcherClosedList.classList.toggle("collapsed", collapsed);
      els.tabsSwitcherClosedList.innerHTML = "";
      for (const tab of filteredClosed) {
        els.tabsSwitcherClosedList.appendChild(renderTabsSwitcherItem(tab, true));
      }
    } else {
      els.tabsSwitcherClosedSection.classList.add("hidden");
      els.tabsSwitcherClosedList.innerHTML = "";
    }
  }

  if (els.tabsSwitcherEmpty) {
    const isEmpty = filteredOpen.length === 0 && filteredClosed.length === 0;
    els.tabsSwitcherEmpty.classList.toggle("hidden", !isEmpty);
  }

  tabsSwitcherSelectedIdx = -1;
}

function openTabsSwitcher() {
  if (!els.tabsSwitcherPopover) return;
  if (els.tabsSwitcherSearch) els.tabsSwitcherSearch.value = "";
  els.tabsSwitcherPopover.classList.remove("hidden");
  if (els.tabsOverflowBtn) {
    els.tabsOverflowBtn.classList.remove("hidden");
    els.tabsOverflowBtn.classList.add("active");
    els.tabsOverflowBtn.setAttribute("aria-expanded", "true");
  }
  positionTabsSwitcher();
  renderTabsSwitcher();
  if (els.tabsSwitcherSearch) {
    els.tabsSwitcherSearch.focus();
  }
}

function closeTabsSwitcher() {
  if (!els.tabsSwitcherPopover || els.tabsSwitcherPopover.classList.contains("hidden")) return;
  els.tabsSwitcherPopover.classList.add("hidden");
  if (els.tabsOverflowBtn) {
    els.tabsOverflowBtn.classList.remove("active");
    els.tabsOverflowBtn.setAttribute("aria-expanded", "false");
  }
  updateTabsOverflowButton();
}

function toggleTabsSwitcher() {
  if (!els.tabsSwitcherPopover) return;
  if (els.tabsSwitcherPopover.classList.contains("hidden")) {
    openTabsSwitcher();
  } else {
    closeTabsSwitcher();
  }
}

(function bindTabsSwitcher() {
  if (!els.tabsSwitcherPopover) return;
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  if (els.tabsSwitcherShortcut) {
    els.tabsSwitcherShortcut.textContent = isMac ? "⇧⌘A" : "Ctrl+Shift+A";
  }
  if (els.tabsOverflowBtn) {
    els.tabsOverflowBtn.title = isMac
      ? "Search tabs & recently closed (⇧⌘A)"
      : "Search tabs & recently closed (Ctrl+Shift+A)";
    els.tabsOverflowBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleTabsSwitcher();
    });
  }
  if (els.tabsSwitcherSearch) {
    els.tabsSwitcherSearch.addEventListener("input", () => {
      renderTabsSwitcher();
    });
    els.tabsSwitcherSearch.addEventListener("keydown", (e) => {
      const items = Array.from(
        els.tabsSwitcherPopover.querySelectorAll(
          ".tabs-switcher-open-list .tabs-switcher-item, #tabs-switcher-open-list .tabs-switcher-item, #tabs-switcher-closed-list:not(.collapsed) .tabs-switcher-item"
        )
      );
      if (e.key === "Escape") {
        e.preventDefault();
        closeTabsSwitcher();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!items.length) return;
        tabsSwitcherSelectedIdx = (tabsSwitcherSelectedIdx + 1) % items.length;
        items.forEach((el, i) => el.classList.toggle("is-selected", i === tabsSwitcherSelectedIdx));
        items[tabsSwitcherSelectedIdx].scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        tabsSwitcherSelectedIdx = tabsSwitcherSelectedIdx <= 0 ? items.length - 1 : tabsSwitcherSelectedIdx - 1;
        items.forEach((el, i) => el.classList.toggle("is-selected", i === tabsSwitcherSelectedIdx));
        items[tabsSwitcherSelectedIdx].scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === "Enter") {
        const target = items[tabsSwitcherSelectedIdx] || items[0];
        if (target) {
          e.preventDefault();
          target.click();
        }
      }
    });
  }
  if (els.tabsSwitcherClosedToggle) {
    els.tabsSwitcherClosedToggle.addEventListener("click", () => {
      tabsSwitcherClosedCollapsed = !tabsSwitcherClosedCollapsed;
      renderTabsSwitcher();
    });
  }
  document.addEventListener("mousedown", (e) => {
    if (els.tabsSwitcherPopover.classList.contains("hidden")) return;
    if (els.tabsSwitcherPopover.contains(e.target)) return;
    if (els.tabsOverflowBtn && els.tabsOverflowBtn.contains(e.target)) return;
    closeTabsSwitcher();
  });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      toggleTabsSwitcher();
    } else if (e.key === "Escape" && !els.tabsSwitcherPopover.classList.contains("hidden")) {
      closeTabsSwitcher();
    }
  });
  window.addEventListener("resize", () => {
    updateTabsOverflowButton();
    if (!els.tabsSwitcherPopover.classList.contains("hidden")) {
      positionTabsSwitcher();
    }
  });
  if (typeof ResizeObserver !== "undefined" && els.openTabs) {
    const ro = new ResizeObserver(() => updateTabsOverflowButton());
    ro.observe(els.openTabs);
  }
})();

