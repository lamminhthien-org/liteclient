import { initThemeSwitcher } from "./theme-ui.js";
import { initBodySearch } from "./body-search-ui.js";
import { openNewScratchTab, wireTabs } from "./tabs.js";
import { wireGlobalContextMenu, wireResizers } from "./resizers-context.js";
import { renderEnvVars } from "./env-vars.js";
import { initSidebarsAndCodeSnippet } from "./sidebars-snippet.js";
import { initResourcesPublic } from "./resources-public.js";
import { initImportModal } from "./import-modal.js";
import { initGitSync } from "./git-sync-ui.js";
import { invoke } from "./state.js";
import { setCliStatus } from "./utils.js";
import { runPrecheck, setCheckState } from "./welcome-precheck.js";
import { els } from "./dom.js";
import "./body-highlight.js";
import "./params-editor.js";
import "./body-editor.js";
import "./response-viewer.js";
import "./cli-auth.js";
import "./workspace-switcher.js";
import "./collections-loader.js";
import "./cloud-env.js";
import "./sidebar-tree.js";
import "./tabs-switcher.js";
import "./auth-docs.js";
import "./request-auth-docs-ui.js";
import "./collection-config.js";
import "./url-highlight.js";
import "./var-inspect-autocomplete.js";
import "./request-send.js";
import "./cli-logs.js";
import "./flows-ui.js";
import "./save-request.js";
import "./sync-export-modal.js";
import "./contracts-ui.js";
import "./scripts-helpers.js";
import "./scripts-builder.js";
import "./scripts-editor.js";
import "./collection-ops-core.js";
import "./collection-context-menu.js";
import "./request-context-menu.js";
import "./modals-col-ops.js";
import "./modals-col-tools.js";
import "./runner-ui.js";
import "./resources-catalog.js";

initThemeSwitcher();
initBodySearch();
wireTabs();
wireResizers();
wireGlobalContextMenu();
renderEnvVars();
openNewScratchTab();
initSidebarsAndCodeSnippet();
initResourcesPublic();
initImportModal();
initGitSync();

if (!invoke) {
  setCliStatus("err", "Tauri IPC unavailable");
  setCheckState(
    els.checkCliIcon,
    els.checkCliDetail,
    els.checkCliHelp,
    "err",
    "✕",
    "Run this app via Tauri (`npm run dev`) to check Postman CLI.",
    false
  );
  setCheckState(
    els.checkAuthIcon,
    els.checkAuthDetail,
    els.checkAuthHelp,
    "err",
    "✕",
    "Tauri IPC unavailable.",
    false
  );
} else {
  runPrecheck({ autoEnter: true });
}
