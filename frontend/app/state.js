export const invoke =
  window.__TAURI__?.core?.invoke ||
  window.__TAURI_INTERNALS__?.invoke;

export const engine = window.ScriptsEngine;
export const bodyEngine = window.BodyEngine;
export const authEngine = window.AuthEngine;
export const docsEngine = window.DocsEngine;
export const localStore = window.LocalStore;
export const cloudCacheMod = window.CloudCache;
export const exportCollection = window.ExportCollection;
export const importCollection = window.ImportCollection;
export const collectionOps = window.CollectionOps;
export const collectionRunner = window.CollectionRunner;
export const tabDirty = window.PostmanTabDirty;
export const tabHistory = window.PostmanTabHistory;
export const curlParser = window.CurlParser;
export const LOCAL_WORKSPACE_ID = localStore ? localStore.LOCAL_WORKSPACE_ID : "__local__";
const persistedLocal = localStore ? localStore.loadLocalData() : { collections: [], environments: null, preferOffline: false };
export const cloudCache = cloudCacheMod
  ? cloudCacheMod.loadCache()
  : {
      workspaces: null,
      collectionsByWorkspace: {},
      collectionDetails: {},
      envsByWorkspace: {},
      envDetails: {},
    };
export const inFlight = cloudCacheMod
  ? cloudCacheMod.createInFlightDeduper()
  : { run: (_k, fn) => Promise.resolve().then(fn), isInFlight: () => false };
export const prefetchQueue = cloudCacheMod
  ? cloudCacheMod.createPrefetchQueue({ concurrency: 2 })
  : { enqueue: () => false, clear: () => {} };

export function persistCloudCache() {
  if (cloudCacheMod) {
    cloudCacheMod.saveCache(cloudCache);
  }
}

const SNIPPETS = {
  "set-env": `pm.environment.set("variable_key", "variable_value");`,
  "save-token": `const data = pm.response.json();\nif (data.token) {\n  pm.environment.set("authToken", data.token);\n  console.log("Saved authToken");\n}`,
  "gen-payload": `const ts = Date.now();\npm.environment.set("lastEmail", \`user.\${ts}@example.com\`);\npm.request.body = JSON.stringify({\n  name: "Test User",\n  email: pm.environment.get("lastEmail")\n}, null, 2);`,
  "status-200": `pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`,
};

export const scriptTemplates = window.ScriptTemplates || null;
export const scriptEditorEngine = window.ScriptEditorEngine || null;
export const responseHistoryMod = window.ResponseHistory || null;

export const state = {
  isLoggedIn: false,
  isOfflineMode: Boolean(persistedLocal.preferOffline),
  localData: persistedLocal,
  workspaces: [],
  selectedWorkspaceId: null,
  collections: [],
  collectionsByWorkspace: new Map(), // workspaceId -> CollectionSummary[]
  collectionDetails: new Map(), // collectionId -> CollectionDetail
  cloudEnvironments: [], // EnvironmentSummary[] for active workspace
  cloudEnvsByWorkspace: new Map(), // workspaceId -> EnvironmentSummary[]
  cloudEnvDetails: new Map(), // envId -> { id, name, vars, isCloud: true }
  collectionVarOverrides: (() => {
    try {
      return JSON.parse(localStorage.getItem("postman_lightweight_col_vars_v1") || "{}");
    } catch {
      return {};
    }
  })(),
  collectionAuthOverrides: (() => {
    try {
      return JSON.parse(localStorage.getItem("postman_lightweight_col_auth_v1") || "{}");
    } catch {
      return {};
    }
  })(),
  requestAuthOverrides: (() => {
    try {
      return JSON.parse(localStorage.getItem("postman_lightweight_req_auth_v1") || "{}");
    } catch {
      return {};
    }
  })(),
  collectionDocsOverrides: (() => {
    try {
      return JSON.parse(localStorage.getItem("postman_lightweight_col_docs_v1") || "{}");
    } catch {
      return {};
    }
  })(),
  requestDocsOverrides: (() => {
    try {
      return JSON.parse(localStorage.getItem("postman_lightweight_req_docs_v1") || "{}");
    } catch {
      return {};
    }
  })(),
  reqDocsMode: "preview",
  colDocsMode: "preview",
  activeColVarsId: null,
  varInspect: { varName: null, scope: null, collectionId: null },
  varAutocomplete: { open: false, items: [], selectedIndex: 0, startIndex: -1, endIndex: -1 },
  expandedIds: new Set(),
  revalidatingIds: new Set(),
  selectedRequestId: null,
  activeRequest: null,
  openTabs: [], // { id, name, method, url, path, item, scripts: { beforeRequest, afterResponse } }
  recentlyClosedTabs: tabHistory ? tabHistory.loadRecentlyClosed() : [],
  activeTabId: null,
  activeScriptSubtab: "before", // "before" | "after"
  activeScriptMode: "code", // "code" | "builder"
  scriptBuilderSteps: { before: [], after: [] },
  environments: persistedLocal.environments || {
    default: { name: "Default Env", vars: {} },
    local: { name: "Local Dev", vars: { baseUrl: "http://127.0.0.1:4321" } },
    staging: { name: "Staging", vars: { baseUrl: "https://staging.example.com" } },
  },
  activeEnvKey: "default",
  history: responseHistoryMod ? responseHistoryMod.loadHistory() : [], // persisted response history
  localContracts: responseHistoryMod ? responseHistoryMod.loadLocalContracts() : [],
  lastExecution: null,
  pendingContractSource: null,
  filterText: "",
};

