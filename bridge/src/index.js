import {
  BRIDGE_GLOBAL_KEY,
  INITIAL_CONFIG_KEY,
  DEFAULT_CONFIG,
  MAX_RECENT_REQUESTS,
} from "./constants.js";
import { base64ToUint8Array, uint8ArrayToBase64 } from "./encoding.js";
import {
  shouldProxyUrl,
  isLocalOrPrivateHost,
  isPostmanOrAuthHost,
  resolveRequestUrl,
} from "./matcher.js";
import { normalizeHeaders, parseRawHeadersString } from "./headers.js";
import { serializeBodyToBase64 } from "./body-serializer.js";
import { normalizeConfig } from "./config.js";
import { createFetchHook } from "./fetch-hook.js";
import { createXhrHook } from "./xhr-hook.js";
import { createControlApi } from "./control.js";
import { createHudMounter } from "./hud.js";

// ---------------------------------------------------------------------------
// Bridge Installer Factory
// ---------------------------------------------------------------------------

function createPostmanBridge(globalObj, options) {
  if (!globalObj || typeof globalObj !== 'object') {
    throw new TypeError('createPostmanBridge requires a target global object');
  }

  // Idempotent guard: never wrap fetch/XMLHttpRequest twice
  if (globalObj[BRIDGE_GLOBAL_KEY]) {
    return globalObj[BRIDGE_GLOBAL_KEY];
  }

  var opts = options && typeof options === 'object' ? options : {};

  var seededConfig = globalObj[INITIAL_CONFIG_KEY];
  var state = {
    config: normalizeConfig(
      opts.initialConfig,
      normalizeConfig(seededConfig, DEFAULT_CONFIG)
    ),
    recentRequests: [],
    totalCount: 0,
    uninstalled: false,
    hudUpdater: null,
    hudDestroy: null,
  };

  var originalFetch = globalObj.fetch;
  var OriginalXHR = globalObj.XMLHttpRequest;

  function getLocationHref() {
    var loc = opts.location || globalObj.location;
    return loc && typeof loc.href === 'string' ? loc.href : undefined;
  }

  function getInvoke() {
    if (typeof opts.invoke === 'function') {
      return opts.invoke;
    }
    if (
      globalObj.__TAURI_INTERNALS__ &&
      typeof globalObj.__TAURI_INTERNALS__.invoke === 'function'
    ) {
      return globalObj.__TAURI_INTERNALS__.invoke.bind(
        globalObj.__TAURI_INTERNALS__
      );
    }
    if (
      globalObj.__TAURI__ &&
      globalObj.__TAURI__.core &&
      typeof globalObj.__TAURI__.core.invoke === 'function'
    ) {
      return globalObj.__TAURI__.core.invoke.bind(globalObj.__TAURI__.core);
    }
    return null;
  }

  function createAbortError() {
    var DOMEx =
      globalObj.DOMException ||
      (typeof DOMException !== 'undefined' ? DOMException : null);
    if (DOMEx) {
      return new DOMEx('The operation was aborted.', 'AbortError');
    }
    var err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
  }

  function createInvalidStateError(message) {
    var DOMEx =
      globalObj.DOMException ||
      (typeof DOMException !== 'undefined' ? DOMException : null);
    if (DOMEx) {
      return new DOMEx(message, 'InvalidStateError');
    }
    var err = new Error(message);
    err.name = 'InvalidStateError';
    return err;
  }

  function recordRequest(entry) {
    state.totalCount += 1;
    state.recentRequests.unshift({
      method: entry.method,
      url: entry.url,
      status: entry.status,
      durationMs: entry.durationMs,
      ok: Boolean(entry.ok),
      error: entry.error || null,
      timestamp: Date.now(),
    });
    if (state.recentRequests.length > MAX_RECENT_REQUESTS) {
      state.recentRequests.length = MAX_RECENT_REQUESTS;
    }
    if (typeof state.hudUpdater === 'function') {
      try {
        state.hudUpdater();
      } catch (_) {
        // Never break request flow due to HUD rendering
      }
    }
  }

  function isRequestLike(input) {
    if (!input || typeof input !== 'object') {
      return false;
    }
    if (
      (typeof globalObj.Request === 'function' &&
        input instanceof globalObj.Request) ||
      (typeof Request === 'function' && input instanceof Request)
    ) {
      return true;
    }
    if (typeof URL !== 'undefined' && input instanceof URL) {
      return false;
    }
    return typeof input.url === 'string';
  }

  var ctx = {
    globalObj: globalObj,
    opts: opts,
    state: state,
    originalFetch: originalFetch,
    OriginalXHR: OriginalXHR,
    getLocationHref: getLocationHref,
    getInvoke: getInvoke,
    createAbortError: createAbortError,
    createInvalidStateError: createInvalidStateError,
    recordRequest: recordRequest,
    isRequestLike: isRequestLike,
  };

  var hookedFetch = createFetchHook(ctx);
  var BridgeXMLHttpRequest = createXhrHook(ctx);
  var bridgeApi = createControlApi(ctx);
  var mountHudIfEligible = createHudMounter(ctx, bridgeApi);

  // -------------------------------------------------------------------------
  // Install Hooks on Target Global
  // -------------------------------------------------------------------------

  globalObj.fetch = hookedFetch;
  globalObj.XMLHttpRequest = BridgeXMLHttpRequest;
  globalObj[BRIDGE_GLOBAL_KEY] = bridgeApi;

  mountHudIfEligible();

  // Optionally sync latest proxy config from Rust on WebView auto-install
  if (opts.syncInitialConfig === true) {
    var initInvoke = getInvoke();
    if (initInvoke) {
      Promise.resolve()
        .then(function () {
          return initInvoke('get_proxy_config');
        })
        .then(function (remoteConfig) {
          if (!state.uninstalled && remoteConfig && typeof remoteConfig === 'object') {
            state.config = normalizeConfig(remoteConfig, state.config);
            if (typeof state.hudUpdater === 'function') {
              try {
                state.hudUpdater();
              } catch (_) {
                // Ignore
              }
            }
          }
        })
        .catch(function () {
          // Silently keep initial config if IPC is not ready yet
        });
    }
  }

  return bridgeApi;
}

var api = {
  createPostmanBridge: createPostmanBridge,
  shouldProxyUrl: shouldProxyUrl,
  isLocalOrPrivateHost: isLocalOrPrivateHost,
  isPostmanOrAuthHost: isPostmanOrAuthHost,
  normalizeHeaders: normalizeHeaders,
  serializeBodyToBase64: serializeBodyToBase64,
  base64ToUint8Array: base64ToUint8Array,
  uint8ArrayToBase64: uint8ArrayToBase64,
  parseRawHeadersString: parseRawHeadersString,
  resolveRequestUrl: resolveRequestUrl,
};

export default api;
