import { closeCollectionContextMenu, ctxMenu } from "./collection-context-menu.js";
import { closeRequestContextMenu, reqCtxMenu } from "./request-context-menu.js";

export function wireResizers() {
  const sidebar = document.getElementById("left-sidebar");
  const sidebarResizer = document.getElementById("sidebar-resizer");
  const editorSplit = document.getElementById("editor-split");
  const requestPanel = document.getElementById("request-panel");
  const editorResizer = document.getElementById("editor-resizer");

  const SIDEBAR_KEY = "postman-lightweight.sidebarWidth";
  const SPLIT_KEY = "postman-lightweight.editorSplitRatio";
  const DEFAULT_SIDEBAR_WIDTH = 300;
  const MIN_SIDEBAR_WIDTH = 180;
  const DEFAULT_SPLIT_RATIO = 0.5;
  const MIN_PANEL_HEIGHT = 120;

  // Restore saved sidebar width
  if (sidebar) {
    try {
      const savedWidth = Number(localStorage.getItem(SIDEBAR_KEY));
      if (Number.isFinite(savedWidth) && savedWidth >= MIN_SIDEBAR_WIDTH) {
        sidebar.style.width = `${savedWidth}px`;
      }
    } catch {
      // Ignore storage errors
    }
  }

  // Restore saved editor split ratio
  if (requestPanel) {
    try {
      const savedRatio = Number(localStorage.getItem(SPLIT_KEY));
      if (Number.isFinite(savedRatio) && savedRatio > 0.1 && savedRatio < 0.9) {
        requestPanel.style.flexBasis = `${(savedRatio * 100).toFixed(2)}%`;
      }
    } catch {
      // Ignore storage errors
    }
  }

  // Sidebar horizontal drag-to-resize
  if (sidebar && sidebarResizer) {
    sidebarResizer.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = sidebar.getBoundingClientRect().width;
      const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.6));

      sidebarResizer.classList.add("active");
      document.body.classList.add("is-resizing-col");
      try {
        sidebarResizer.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }

      const onMove = (moveEvent) => {
        const nextWidth = Math.min(
          maxWidth,
          Math.max(MIN_SIDEBAR_WIDTH, Math.round(startWidth + (moveEvent.clientX - startX)))
        );
        sidebar.style.width = `${nextWidth}px`;
      };

      const onEnd = () => {
        sidebarResizer.classList.remove("active");
        document.body.classList.remove("is-resizing-col");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        const finalWidth = Math.round(sidebar.getBoundingClientRect().width);
        try {
          localStorage.setItem(SIDEBAR_KEY, String(finalWidth));
        } catch {
          // Ignore storage errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });

    sidebarResizer.addEventListener("dblclick", () => {
      sidebar.style.width = `${DEFAULT_SIDEBAR_WIDTH}px`;
      try {
        localStorage.setItem(SIDEBAR_KEY, String(DEFAULT_SIDEBAR_WIDTH));
      } catch {
        // Ignore storage errors
      }
    });
  }

  // Request / Response vertical drag-to-resize
  if (editorSplit && requestPanel && editorResizer) {
    editorResizer.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const splitRect = editorSplit.getBoundingClientRect();
      const resizerHeight = editorResizer.getBoundingClientRect().height;
      const availableHeight = splitRect.height - resizerHeight;
      if (availableHeight <= MIN_PANEL_HEIGHT * 2) return;

      editorResizer.classList.add("active");
      document.body.classList.add("is-resizing-row");
      try {
        editorResizer.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }

      let currentRatio = DEFAULT_SPLIT_RATIO;

      const onMove = (moveEvent) => {
        const offsetY = moveEvent.clientY - splitRect.top - resizerHeight / 2;
        const clampedY = Math.min(
          availableHeight - MIN_PANEL_HEIGHT,
          Math.max(MIN_PANEL_HEIGHT, offsetY)
        );
        currentRatio = clampedY / availableHeight;
        requestPanel.style.flexBasis = `${(currentRatio * 100).toFixed(2)}%`;
      };

      const onEnd = () => {
        editorResizer.classList.remove("active");
        document.body.classList.remove("is-resizing-row");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        try {
          localStorage.setItem(SPLIT_KEY, currentRatio.toFixed(4));
        } catch {
          // Ignore storage errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });

    editorResizer.addEventListener("dblclick", () => {
      requestPanel.style.flexBasis = `${DEFAULT_SPLIT_RATIO * 100}%`;
      try {
        localStorage.setItem(SPLIT_KEY, String(DEFAULT_SPLIT_RATIO));
      } catch {
        // Ignore storage errors
      }
    });
  }
}

export function wireGlobalContextMenu() {
  const editableSelector =
    'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), textarea, [contenteditable="true"], [contenteditable=""]';

  const shouldAllowNativeContextMenu = (target) => {
    if (!target || typeof target.closest !== "function") return false;
    const editable = target.closest(editableSelector);
    if (editable) {
      if (!editable.disabled && !editable.readOnly) return true;
      if (
        typeof editable.selectionStart === "number" &&
        typeof editable.selectionEnd === "number" &&
        editable.selectionStart !== editable.selectionEnd
      ) {
        return true;
      }
    }
    const selection = window.getSelection && window.getSelection();
    if (selection && !selection.isCollapsed && String(selection.toString() || "").trim().length > 0) {
      return true;
    }
    return false;
  };

  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    if (ctxMenu && !ctxMenu.classList.contains("hidden") && !ctxMenu.contains(e.target)) {
      closeCollectionContextMenu();
    }
    if (reqCtxMenu && !reqCtxMenu.classList.contains("hidden") && !reqCtxMenu.contains(e.target)) {
      closeRequestContextMenu();
    }
    if (shouldAllowNativeContextMenu(e.target)) return;
    e.preventDefault();
  });
}

