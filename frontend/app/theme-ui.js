import { els } from "./dom.js";

export function initThemeSwitcher() {
  const themeApi = window.PostmanTheme;
  if (!themeApi) return;

  const currentId = themeApi.initTheme();

  function updateTrigger(themeId) {
    const meta = themeApi.getThemeMeta(themeId);
    if (els.themeCurrentLabel) {
      els.themeCurrentLabel.textContent = meta.label;
    }
    if (els.themeCurrentSwatch && meta.swatch) {
      els.themeCurrentSwatch.style.background = `linear-gradient(135deg, ${meta.swatch[0]} 45%, ${meta.swatch[2]} 100%)`;
    }
  }

  function closeThemeMenu() {
    if (!els.themeMenu || !els.themeSwitcherBtn) return;
    els.themeMenu.classList.add("hidden");
    els.themeSwitcherBtn.setAttribute("aria-expanded", "false");
  }

  function renderThemeMenu(activeId) {
    if (!els.themeMenu) return;
    els.themeMenu.innerHTML = "";
    for (const theme of themeApi.THEMES) {
      const isActive = theme.id === activeId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `theme-option${isActive ? " active" : ""}`;
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", isActive ? "true" : "false");
      btn.dataset.themeId = theme.id;

      const swatches = document.createElement("span");
      swatches.className = "theme-swatches";
      for (const color of theme.swatch) {
        const chip = document.createElement("span");
        chip.className = "theme-swatch-chip";
        chip.style.background = color;
        swatches.appendChild(chip);
      }

      const metaWrap = document.createElement("span");
      metaWrap.className = "theme-option-meta";
      const label = document.createElement("span");
      label.className = "theme-option-label";
      label.textContent = theme.label;
      const desc = document.createElement("span");
      desc.className = "theme-option-desc";
      desc.textContent = theme.description;
      metaWrap.appendChild(label);
      metaWrap.appendChild(desc);

      const check = document.createElement("span");
      check.className = "theme-option-check";
      check.textContent = isActive ? "✓" : "";

      btn.appendChild(swatches);
      btn.appendChild(metaWrap);
      btn.appendChild(check);

      btn.addEventListener("click", () => {
        const next = themeApi.setTheme(theme.id);
        updateTrigger(next);
        renderThemeMenu(next);
        closeThemeMenu();
      });

      els.themeMenu.appendChild(btn);
    }
  }

  updateTrigger(currentId);
  renderThemeMenu(currentId);

  if (els.themeSwitcherBtn && els.themeMenu) {
    els.themeSwitcherBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = !els.themeMenu.classList.contains("hidden");
      if (isOpen) {
        closeThemeMenu();
      } else {
        renderThemeMenu(themeApi.getCurrentTheme());
        els.themeMenu.classList.remove("hidden");
        els.themeSwitcherBtn.setAttribute("aria-expanded", "true");
      }
    });

    document.addEventListener("click", (e) => {
      if (els.themeSwitcher && !els.themeSwitcher.contains(e.target)) {
        closeThemeMenu();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeThemeMenu();
      }
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════
// Collection Context Menu, Modals & Collection Runner
// ═══════════════════════════════════════════════════════════════════════

