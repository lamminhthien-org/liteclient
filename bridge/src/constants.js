// ---------------------------------------------------------------------------
// Constants & Default Configuration
// ---------------------------------------------------------------------------

var BRIDGE_GLOBAL_KEY = '__LITECLIENT_BRIDGE__';
var INITIAL_CONFIG_KEY = '__LITECLIENT_INITIAL_CONFIG__';
var VALID_MODES = ['localhost', 'all', 'disabled'];
var MAX_RECENT_REQUESTS = 20;
var HUD_RECENT_LIMIT = 5;

var DEFAULT_CONFIG = Object.freeze({
  mode: 'localhost',
  allowInsecureLocalhostTls: true,
  defaultTimeoutMs: 30000,
  extraProxyHosts: [],
  bypassHosts: [],
});

// Postman domains (exact match + all subdomains)
var POSTMAN_DOMAINS = [
  'postman.co',
  'postman.com',
  'getpostman.com',
  'postman-beta.com',
  'postman.engineering',
  'pstmn.io',
];

// Auth / SSO domains (exact match)
var AUTH_EXACT_HOSTS = [
  'accounts.google.com',
  'github.com',
  'login.microsoftonline.com',
];

// Fetch Response statuses that MUST have a null body per WHATWG Fetch spec
var NULL_BODY_STATUSES = {
  101: true,
  204: true,
  205: true,
  304: true,
};

var BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

var BASE64_LOOKUP = (function () {
  var table = new Int16Array(256);
  table.fill(-1);
  for (var i = 0; i < BASE64_CHARS.length; i++) {
    table[BASE64_CHARS.charCodeAt(i)] = i;
  }
  return table;
})();

var utf8Encoder =
  typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
var utf8Decoder =
  typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

export {
  BRIDGE_GLOBAL_KEY,
  INITIAL_CONFIG_KEY,
  VALID_MODES,
  MAX_RECENT_REQUESTS,
  HUD_RECENT_LIMIT,
  DEFAULT_CONFIG,
  POSTMAN_DOMAINS,
  AUTH_EXACT_HOSTS,
  NULL_BODY_STATUSES,
  BASE64_CHARS,
  BASE64_LOOKUP,
  utf8Encoder,
  utf8Decoder,
};
