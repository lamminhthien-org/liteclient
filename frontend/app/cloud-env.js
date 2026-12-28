import { els } from "./dom.js";
import { LOCAL_WORKSPACE_ID, cloudCache, cloudCacheMod, engine, inFlight, invoke, persistCloudCache, state } from "./state.js";
import { getCollectionVars, renderEnvVars } from "./env-vars.js";
import { isCloudWorkspaceActive, syncCloudCollectionUpdate } from "./collection-ops-core.js";

function renderEnvSelect() {
  if (!els.envSelect) return;
  const prev = state.activeEnvKey;
  els.envSelect.innerHTML = "";

  if (state.cloudEnvironments.length > 0) {
    const cloudGroup = document.createElement("optgroup");
    cloudGroup.label = "Cloud Environments";
    for (const env of state.cloudEnvironments) {
      const opt = document.createElement("option");
      opt.value = `cloud:${env.id}`;
      opt.textContent = `☁ ${env.name}`;
      cloudGroup.appendChild(opt);
    }
    els.envSelect.appendChild(cloudGroup);
  }

  const localGroup = document.createElement("optgroup");
  localGroup.label = "Local Environments";
  for (const [key, env] of Object.entries(state.environments)) {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = env.name;
    localGroup.appendChild(opt);
  }
  els.envSelect.appendChild(localGroup);

  const hasPrev = Array.from(els.envSelect.options).some((o) => o.value === prev);
  state.activeEnvKey = hasPrev ? prev : "default";
  els.envSelect.value = state.activeEnvKey;
}

export async function loadCloudEnvironments(workspaceId, { forceRefresh = false } = {}) {
  if (!invoke || !workspaceId || workspaceId === LOCAL_WORKSPACE_ID) {
    state.cloudEnvironments = [];
    renderEnvSelect();
    renderEnvVars();
    return;
  }

  const cacheEntry = cloudCache.envsByWorkspace[workspaceId];
  const cachedEnvs =
    state.cloudEnvsByWorkspace.get(workspaceId) ||
    (cacheEntry && Array.isArray(cacheEntry.data) ? cacheEntry.data : null);

  if (cachedEnvs) {
    state.cloudEnvsByWorkspace.set(workspaceId, cachedEnvs);
    if (state.selectedWorkspaceId === workspaceId) {
      state.cloudEnvironments = cachedEnvs;
      renderEnvSelect();
      renderEnvVars();
    }
    if (!forceRefresh && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
      return;
    }
  }

  try {
    const envs = await inFlight.run(`envs:${workspaceId}`, () =>
      invoke("list_environments", { workspaceId })
    );
    const list = Array.isArray(envs) ? envs : [];
    state.cloudEnvsByWorkspace.set(workspaceId, list);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.envsByWorkspace, workspaceId, list, 25);
      persistCloudCache();
    }
    if (state.selectedWorkspaceId === workspaceId) {
      state.cloudEnvironments = list;
      renderEnvSelect();
      if (state.activeEnvKey.startsWith("cloud:")) {
        await ensureCloudEnvLoaded(state.activeEnvKey.slice(6), { forceRefresh });
      } else {
        renderEnvVars();
      }
    }
  } catch {
    if (!cachedEnvs && state.selectedWorkspaceId === workspaceId) {
      state.cloudEnvironments = [];
      renderEnvSelect();
    }
  }
}

export async function ensureCloudEnvLoaded(envId, { forceRefresh = false } = {}) {
  if (!invoke || !envId) return;
  const cacheEntry = cloudCache.envDetails[envId];
  if (!state.cloudEnvDetails.has(envId) && cacheEntry && cacheEntry.data) {
    state.cloudEnvDetails.set(envId, cacheEntry.data);
    renderEnvVars();
  }
  if (!forceRefresh && state.cloudEnvDetails.has(envId) && cloudCacheMod && cloudCacheMod.isFresh(cacheEntry)) {
    renderEnvVars();
    return;
  }
  if (cloudEnvSyncTimers.has(envId) || cloudEnvSyncInFlight.has(envId)) {
    renderEnvVars();
    return;
  }
  const summary = state.cloudEnvironments.find((e) => e.id === envId);
  try {
    const detail = await inFlight.run(`env:${envId}`, () =>
      invoke("get_environment", { environmentId: envId })
    );
    const vars =
      engine && engine.normalizeVariablesMap
        ? engine.normalizeVariablesMap(detail?.values ?? detail?.variables)
        : {};
    const entry = {
      id: envId,
      name: detail?.name || summary?.name || "Cloud Environment",
      vars,
      isCloud: true,
    };
    state.cloudEnvDetails.set(envId, entry);
    if (cloudCacheMod) {
      cloudCacheMod.setEntry(cloudCache.envDetails, envId, entry);
      persistCloudCache();
    }
  } catch {
    if (!state.cloudEnvDetails.has(envId)) {
      state.cloudEnvDetails.set(envId, {
        id: envId,
        name: summary?.name || "Cloud Environment",
        vars: {},
        isCloud: true,
      });
    }
  }
  renderEnvVars();
}


export function getActiveEnv() {
  if (state.activeEnvKey && state.activeEnvKey.startsWith("cloud:")) {
    const id = state.activeEnvKey.slice(6);
    const loaded = state.cloudEnvDetails.get(id);
    if (loaded) return loaded;
    const summary = state.cloudEnvironments.find((e) => e.id === id);
    return { id, name: summary?.name || "Cloud Environment", vars: {}, isCloud: true };
  }
  return state.environments[state.activeEnvKey] || state.environments.default;
}

const cloudEnvSyncTimers = new Map();
const cloudEnvSyncInFlight = new Set();
const cloudEnvSyncPending = new Map();
const cloudColVarsSyncTimers = new Map();

async function flushCloudEnvironmentSync(envId, workspaceId) {
  if (cloudEnvSyncInFlight.has(envId)) {
    cloudEnvSyncPending.set(envId, workspaceId);
    return;
  }
  cloudEnvSyncInFlight.add(envId);
  try {
    const latest = state.cloudEnvDetails.get(envId);
    if (!latest || !latest.isCloud) return;
    await invoke("update_environment", {
      payload: {
        workspaceId,
        environmentId: envId,
        environment: {
          name: latest.name || "Cloud Environment",
          vars: latest.vars || {},
        },
      },
    });
  } catch (err) {
    console.error("Failed to sync environment variables to Postman Cloud:", err);
    const envName = state.cloudEnvDetails.get(envId)?.name || "Cloud Environment";
    window.alert(`Failed to sync environment "${envName}" to Postman Cloud:\n${err}`);
  } finally {
    cloudEnvSyncInFlight.delete(envId);
    if (cloudEnvSyncPending.has(envId)) {
      const nextWs = cloudEnvSyncPending.get(envId);
      cloudEnvSyncPending.delete(envId);
      flushCloudEnvironmentSync(envId, nextWs);
    }
  }
}

export function scheduleCloudEnvironmentSync(env) {
  if (!env || !env.isCloud || !env.id || !isCloudWorkspaceActive() || !invoke) return;
  const workspaceId = state.selectedWorkspaceId;
  const envId = env.id;
  state.cloudEnvDetails.set(envId, env);
  if (cloudCacheMod) {
    cloudCacheMod.setEntry(cloudCache.envDetails, envId, env);
    persistCloudCache();
  }
  const existing = cloudEnvSyncTimers.get(envId);
  if (existing) clearTimeout(existing);
  cloudEnvSyncTimers.set(
    envId,
    setTimeout(() => {
      cloudEnvSyncTimers.delete(envId);
      flushCloudEnvironmentSync(envId, workspaceId);
    }, 600)
  );
}

export function scheduleCloudCollectionVarsSync(collectionId) {
  if (!collectionId || !isCloudWorkspaceActive() || !invoke) return;
  const detail = state.collectionDetails.get(collectionId);
  if (!detail || detail.isLocal) return;
  detail.variables = getCollectionVars(collectionId);
  if (cloudCacheMod) {
    cloudCacheMod.setEntry(cloudCache.collectionDetails, collectionId, detail);
    persistCloudCache();
  }
  const existing = cloudColVarsSyncTimers.get(collectionId);
  if (existing) clearTimeout(existing);
  cloudColVarsSyncTimers.set(
    collectionId,
    setTimeout(async () => {
      cloudColVarsSyncTimers.delete(collectionId);
      const latest = state.collectionDetails.get(collectionId);
      if (!latest || latest.isLocal) return;
      latest.variables = getCollectionVars(collectionId);
      await syncCloudCollectionUpdate(latest);
    }, 600)
  );
}

