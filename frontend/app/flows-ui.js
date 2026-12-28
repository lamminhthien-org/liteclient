import { LOCAL_WORKSPACE_ID, state } from "./state.js";
import { getActiveEnv } from "./cloud-env.js";
import { sendRequest } from "./request-send.js";
import { persistLocalState } from "./welcome-precheck.js";
import { loadCollections } from "./collections-loader.js";
import { openSyncModal } from "./sync-export-modal.js";
import { cliLogsViewEl, loadCliLogs } from "./cli-logs.js";
import { els } from "./dom.js";
import { refreshResourcesPanel } from "./resources-catalog.js";

const sidebarEl = document.querySelector(".sidebar");
const mainPaneEl = document.querySelector(".main-pane");
const flowsStudioViewEl = document.getElementById("flows-studio-view");

let flowsMounted = false;


function createFlowsHost() {
  return {
    getWorkspaceCollections() {
      const list = [];
      const seen = new Set();
      for (const col of state.localData?.collections || []) {
        if (col && !seen.has(col.id)) {
          seen.add(col.id);
          list.push(col);
        }
      }
      if (state.collectionDetails && typeof state.collectionDetails.values === "function") {
        for (const col of state.collectionDetails.values()) {
          if (col && !seen.has(col.id)) {
            seen.add(col.id);
            list.push(col);
          }
        }
      }
      return list;
    },
    getActiveEnvVars() {
      const env = getActiveEnv();
      return env && env.vars ? { ...env.vars } : {};
    },
    async sendRequest({ method, url, headers = {}, body = null }) {
      const start = performance.now();
      const tauriInvoke = window.__TAURI__?.core?.invoke;
      if (typeof tauriInvoke === "function") {
        let bodyBase64 = null;
        if (body !== null && body !== undefined && String(body).length > 0 && method !== "GET" && method !== "HEAD") {
          const bytes = new TextEncoder().encode(String(body));
          let binary = "";
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          bodyBase64 = btoa(binary);
        }
        const resp = await tauriInvoke("proxy_request", {
          request: {
            url,
            method,
            headers: Object.entries(headers || {}),
            bodyBase64,
            timeoutMs: 30000,
            followRedirects: true,
          },
        });
        const rawBytes = resp.bodyBase64
          ? Uint8Array.from(atob(resp.bodyBase64), (c) => c.charCodeAt(0))
          : new Uint8Array();
        const bodyText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
        return {
          status: resp.status,
          statusText: resp.statusText || "",
          headers: resp.headers || {},
          bodyText,
          durationMs: resp.durationMs ?? Math.round(performance.now() - start),
        };
      }

      const resp = await fetch(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" || !body ? undefined : String(body),
      });
      const bodyText = await resp.text();
      const respHeaders = {};
      resp.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      return {
        status: resp.status,
        statusText: resp.statusText || "",
        headers: respHeaders,
        bodyText,
        durationMs: Math.round(performance.now() - start),
      };
    },
    saveGeneratedCollection(generatedCol) {
      if (!generatedCol || !state.localData) return null;
      if (!Array.isArray(state.localData.collections)) {
        state.localData.collections = [];
      }
      const existingIdx = state.localData.collections.findIndex(
        (c) => c.name === generatedCol.name && c.isLocal
      );
      if (existingIdx >= 0) {
        generatedCol.id = state.localData.collections[existingIdx].id;
        state.localData.collections[existingIdx] = generatedCol;
      } else {
        state.localData.collections.push(generatedCol);
      }
      state.expandedIds.add(generatedCol.id);
      persistLocalState();
      if (state.activeWorkspaceId === LOCAL_WORKSPACE_ID) {
        loadCollections(LOCAL_WORKSPACE_ID);
      }
      return generatedCol;
    },
    saveAndSyncToPostman(generatedCol) {
      const saved = this.saveGeneratedCollection(generatedCol);
      openSyncModal();
      return saved;
    },
    async getDemoServerStatus() {
      const tauriInvoke = window.__TAURI__?.core?.invoke;
      if (typeof tauriInvoke === "function") {
        const st = await tauriInvoke("demo_server_status");
        return { ...st, embedded: true };
      }
      try {
        const resp = await fetch("http://127.0.0.1:4010/api/health");
        if (resp.ok) {
          return { running: true, url: "http://127.0.0.1:4010", port: 4010, embedded: false };
        }
      } catch (_) {}
      return { running: false, url: null, port: null, embedded: false };
    },
    async startDemoServer(port = 4010) {
      const tauriInvoke = window.__TAURI__?.core?.invoke;
      if (typeof tauriInvoke === "function") {
        const st = await tauriInvoke("start_demo_server", { port });
        return { ...st, embedded: true };
      }
      const st = await this.getDemoServerStatus();
      if (st.running) return st;
      throw new Error("Run `npm run demo:server` (or launch the Tauri desktop app to use the built-in Demo Backend toggle).");
    },
    async stopDemoServer() {
      const tauriInvoke = window.__TAURI__?.core?.invoke;
      if (typeof tauriInvoke === "function") {
        const st = await tauriInvoke("stop_demo_server");
        return { ...st, embedded: true };
      }
      return { running: false, url: null, port: null, embedded: false };
    },
  };
}

document.querySelectorAll(".rail-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const view = btn.dataset.rail;
    const isFlows = view === "flows" || view === "journey";
    const isCliLogs = view === "cli-logs";
    const isFullView = isFlows || isCliLogs;

    if (sidebarEl) sidebarEl.classList.toggle("hidden", isFullView);
    if (mainPaneEl) mainPaneEl.classList.toggle("hidden", isFullView);
    if (flowsStudioViewEl) flowsStudioViewEl.classList.toggle("hidden", !isFlows);
    if (cliLogsViewEl) cliLogsViewEl.classList.toggle("hidden", !isCliLogs);

    if (isFlows) {
      if (!flowsMounted && window.FlowsStudio && flowsStudioViewEl) {
        window.FlowsStudio.mount(flowsStudioViewEl, createFlowsHost());
        flowsMounted = true;
      }
      return;
    }

    if (isCliLogs) {
      loadCliLogs();
      return;
    }

    const isHistory = view === "history";
    const isResources = view === "resources";
    els.sidebarHeading.textContent = isResources ? "Resources" : isHistory ? "History" : "Collections";
    els.collectionTree.classList.toggle("hidden", isHistory || isResources);
    els.historyList.classList.toggle("hidden", !isHistory);
    if (els.resourcesPanel) els.resourcesPanel.classList.toggle("hidden", !isResources);
    const sidebarSearchEl = els.treeFilter?.closest(".sidebar-search");
    if (sidebarSearchEl) sidebarSearchEl.classList.toggle("hidden", isResources);
    if (isResources) {
      refreshResourcesPanel();
    }
  });
});

