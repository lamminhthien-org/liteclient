import { DEFAULT_CONFIG, VALID_MODES } from "./constants.js";

// ---------------------------------------------------------------------------
// Config Normalization
// ---------------------------------------------------------------------------

function normalizeConfig(input, fallback) {
  var base = fallback || DEFAULT_CONFIG;
  var src = input && typeof input === 'object' ? input : {};
  var mode =
    VALID_MODES.indexOf(src.mode) !== -1 ? src.mode : base.mode || 'localhost';
  var allowInsecure =
    typeof src.allowInsecureLocalhostTls === 'boolean'
      ? src.allowInsecureLocalhostTls
      : typeof base.allowInsecureLocalhostTls === 'boolean'
        ? base.allowInsecureLocalhostTls
        : true;
  var defaultTimeoutMs =
    typeof src.defaultTimeoutMs === 'number' && src.defaultTimeoutMs > 0
      ? src.defaultTimeoutMs
      : typeof base.defaultTimeoutMs === 'number'
        ? base.defaultTimeoutMs
        : 30000;
  var extraProxyHosts = Array.isArray(src.extraProxyHosts)
    ? src.extraProxyHosts.map(String)
    : Array.isArray(base.extraProxyHosts)
      ? base.extraProxyHosts.slice()
      : [];
  var bypassHosts = Array.isArray(src.bypassHosts)
    ? src.bypassHosts.map(String)
    : Array.isArray(base.bypassHosts)
      ? base.bypassHosts.slice()
      : [];

  return {
    mode: mode,
    allowInsecureLocalhostTls: allowInsecure,
    defaultTimeoutMs: defaultTimeoutMs,
    extraProxyHosts: extraProxyHosts,
    bypassHosts: bypassHosts,
  };
}

export { normalizeConfig };
