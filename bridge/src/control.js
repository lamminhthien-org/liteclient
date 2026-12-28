import { BRIDGE_GLOBAL_KEY, DEFAULT_CONFIG, VALID_MODES } from "./constants.js";
import { normalizeConfig } from "./config.js";

export function createControlApi(ctx) {
  var globalObj = ctx.globalObj;
  var state = ctx.state;
  var originalFetch = ctx.originalFetch;
  var OriginalXHR = ctx.OriginalXHR;
  var getInvoke = ctx.getInvoke;

  // -------------------------------------------------------------------------
  // Public Control API
  // -------------------------------------------------------------------------

  function getConfig() {
    return normalizeConfig(state.config, DEFAULT_CONFIG);
  }

  async function updateConfig(patch) {
    var nextConfig = normalizeConfig(patch, state.config);
    state.config = nextConfig;
    if (typeof state.hudUpdater === 'function') {
      try {
        state.hudUpdater();
      } catch (_) {
        // Ignore HUD errors
      }
    }

    var invoke = getInvoke();
    if (invoke) {
      var synced = await invoke('update_proxy_config', {
        config: nextConfig,
      });
      if (synced && typeof synced === 'object') {
        state.config = normalizeConfig(synced, nextConfig);
        if (typeof state.hudUpdater === 'function') {
          try {
            state.hudUpdater();
          } catch (_) {
            // Ignore
          }
        }
      }
    }

    return getConfig();
  }

  async function setMode(mode) {
    if (VALID_MODES.indexOf(mode) === -1) {
      throw new RangeError(
        'Invalid proxy mode "' +
          mode +
          '". Expected one of: ' +
          VALID_MODES.join(', ')
      );
    }
    return updateConfig({ mode: mode });
  }

  function getRecentRequests() {
    return state.recentRequests.map(function (item) {
      return {
        method: item.method,
        url: item.url,
        status: item.status,
        durationMs: item.durationMs,
        ok: item.ok,
        error: item.error,
        timestamp: item.timestamp,
      };
    });
  }

  function uninstall() {
    if (state.uninstalled) {
      return;
    }
    state.uninstalled = true;

    if (originalFetch !== undefined) {
      globalObj.fetch = originalFetch;
    } else {
      delete globalObj.fetch;
    }

    if (OriginalXHR !== undefined) {
      globalObj.XMLHttpRequest = OriginalXHR;
    } else {
      delete globalObj.XMLHttpRequest;
    }

    if (typeof state.hudDestroy === 'function') {
      try {
        state.hudDestroy();
      } catch (_) {
        // Ignore cleanup errors
      }
      state.hudDestroy = null;
      state.hudUpdater = null;
    }

    if (globalObj[BRIDGE_GLOBAL_KEY] === bridgeApi) {
      delete globalObj[BRIDGE_GLOBAL_KEY];
    }
  }

  var bridgeApi = {
    getConfig: getConfig,
    setMode: setMode,
    updateConfig: updateConfig,
    getRecentRequests: getRecentRequests,
    uninstall: uninstall,
  };

  return bridgeApi;
}
