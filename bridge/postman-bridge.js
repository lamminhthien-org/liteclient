/**
 * @fileoverview LiteClient HTTP/JSON Proxy Bridge & Tauri IPC Fetch/XHR Adapter.
 *
 * Intercepts `window.fetch` and `window.XMLHttpRequest` inside the Postman Web
 * WebView and routes matching local/LAN (or configured) HTTP/HTTPS requests
 * through the native Tauri IPC command `proxy_request`, bypassing browser CORS,
 * mixed-content, and forbidden-header restrictions while passing Postman's own
 * API and SSO/auth traffic directly to the browser's native network stack.
 *
 * Dual-mode vanilla JavaScript (zero dependencies, no build step):
 * - **WebView / Browser**: Auto-installs idempotently on `window` via Tauri v2
 *   `initialization_script_for_all_frames(...)`, exposing `window.__LITECLIENT_BRIDGE__`.
 * - **Node.js**: Exports `createPostmanBridge` and pure URL/header/encoding
 *   helpers via CommonJS `module.exports` for unit testing and tooling.
 *
 * @example
 * // Node.js / CommonJS usage
 * const { createPostmanBridge, shouldProxyUrl } = require('./bridge/postman-bridge.js');
 * const bridge = createPostmanBridge(globalThis, {
 *   invoke: (cmd, args) => tauriInvoke(cmd, args),
 *   initialConfig: { mode: 'localhost', defaultTimeoutMs: 30000 },
 *   enableHud: false,
 * });
 * await bridge.setMode('all');
 * const recent = bridge.getRecentRequests();
 * bridge.uninstall();
 *
 * @example
 * // Browser / WebView console usage (auto-installed on window)
 * await window.__LITECLIENT_BRIDGE__.setMode('localhost');
 * console.log(window.__LITECLIENT_BRIDGE__.getConfig());
 */
(function (rootFactory) {
  'use strict';

  var api = rootFactory();

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else if (typeof window !== 'undefined') {
    api.createPostmanBridge(window, { syncInitialConfig: true });
  }
})(function () {
  'use strict';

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

  // ---------------------------------------------------------------------------
  // Pure Encoding / Decoding Helpers
  // ---------------------------------------------------------------------------

  function encodeUtf8(str) {
    if (utf8Encoder) {
      return utf8Encoder.encode(str);
    }
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var codePoint = str.charCodeAt(i);
      if (codePoint < 0x80) {
        bytes.push(codePoint);
      } else if (codePoint < 0x800) {
        bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
      } else if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(++i);
        var cp = 0x10000 + (((codePoint & 0x3ff) << 10) | (next & 0x3ff));
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        bytes.push(
          0xe0 | (codePoint >> 12),
          0x80 | ((codePoint >> 6) & 0x3f),
          0x80 | (codePoint & 0x3f)
        );
      }
    }
    return new Uint8Array(bytes);
  }

  function decodeUtf8(bytes) {
    if (!bytes || bytes.byteLength === 0) {
      return '';
    }
    var view =
      bytes instanceof Uint8Array
        ? bytes
        : new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength);
    if (utf8Decoder) {
      return utf8Decoder.decode(view);
    }
    var out = '';
    for (var i = 0; i < view.length; i++) {
      out += String.fromCharCode(view[i]);
    }
    return out;
  }

  /**
   * Encode a Uint8Array (or ArrayBuffer / ArrayBufferView / array-like) into a
   * Base64 string. Pure JS implementation that handles arbitrarily large binary
   * payloads without call-stack limits or runtime-specific globals.
   *
   * @param {Uint8Array|ArrayBuffer|ArrayBufferView|ArrayLike<number>|null|undefined} input
   * @returns {string} Base64-encoded string (empty string for null/empty input).
   */
  function uint8ArrayToBase64(input) {
    if (!input) {
      return '';
    }
    var bytes;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else {
      bytes = new Uint8Array(input);
    }

    var len = bytes.length;
    if (len === 0) {
      return '';
    }

    var chunks = [];
    var chunkSize = 12288; // multiple of 3 for clean chunk boundaries
    for (var offset = 0; offset < len; offset += chunkSize) {
      var end = Math.min(offset + chunkSize, len);
      var str = '';
      var i = offset;
      for (; i + 2 < end; i += 3) {
        var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        str +=
          BASE64_CHARS[(n >> 18) & 63] +
          BASE64_CHARS[(n >> 12) & 63] +
          BASE64_CHARS[(n >> 6) & 63] +
          BASE64_CHARS[n & 63];
      }
      var remaining = end - i;
      if (remaining === 1) {
        var n1 = bytes[i];
        str +=
          BASE64_CHARS[(n1 >> 2) & 63] +
          BASE64_CHARS[(n1 << 4) & 63] +
          '==';
      } else if (remaining === 2) {
        var n2 = (bytes[i] << 8) | bytes[i + 1];
        str +=
          BASE64_CHARS[(n2 >> 10) & 63] +
          BASE64_CHARS[(n2 >> 4) & 63] +
          BASE64_CHARS[(n2 << 2) & 63] +
          '=';
      }
      chunks.push(str);
    }
    return chunks.join('');
  }

  /**
   * Decode a Base64 string into a `Uint8Array`, ignoring whitespace and invalid
   * characters.
   *
   * @param {string|null|undefined} base64 - Base64-encoded input string.
   * @returns {Uint8Array} Decoded binary bytes.
   */
  function base64ToUint8Array(base64) {
    if (!base64 || typeof base64 !== 'string') {
      return new Uint8Array(0);
    }
    var cleaned = base64.replace(/[\r\n\s]/g, '');
    if (cleaned.length === 0) {
      return new Uint8Array(0);
    }

    // Remove trailing padding for length calculation
    var pad = 0;
    if (cleaned.endsWith('==')) {
      pad = 2;
    } else if (cleaned.endsWith('=')) {
      pad = 1;
    }

    var effectiveLen = cleaned.length - pad;
    var byteLen = Math.floor((effectiveLen * 3) / 4);
    var out = new Uint8Array(byteLen);

    var outIdx = 0;
    var buffer = 0;
    var bits = 0;
    for (var i = 0; i < effectiveLen; i++) {
      var code = cleaned.charCodeAt(i);
      var val = code < 256 ? BASE64_LOOKUP[code] : -1;
      if (val === -1) {
        continue;
      }
      buffer = (buffer << 6) | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        if (outIdx < byteLen) {
          out[outIdx++] = (buffer >> bits) & 0xff;
        }
      }
    }

    return outIdx === byteLen ? out : out.subarray(0, outIdx);
  }

  function concatUint8Arrays(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) {
      total += parts[i].byteLength;
    }
    var merged = new Uint8Array(total);
    var offset = 0;
    for (var j = 0; j < parts.length; j++) {
      merged.set(parts[j], offset);
      offset += parts[j].byteLength;
    }
    return merged;
  }

  // ---------------------------------------------------------------------------
  // Pure URL & Host Classification Helpers
  // ---------------------------------------------------------------------------

  function normalizeHostname(hostname) {
    if (!hostname || typeof hostname !== 'string') {
      return '';
    }
    var h = hostname.trim().toLowerCase();
    // Strip IPv6 brackets
    if (h.startsWith('[') && h.endsWith(']')) {
      h = h.slice(1, -1);
    }
    // Strip trailing dots (FQDN notation)
    while (h.endsWith('.')) {
      h = h.slice(0, -1);
    }
    // Strip IPv6 zone identifier if present (e.g. fe80::1%en0 or %25en0)
    var zoneIdx = h.indexOf('%');
    if (zoneIdx !== -1 && h.indexOf(':') !== -1) {
      h = h.slice(0, zoneIdx);
    }
    return h;
  }

  function parseIpv4(host) {
    var parts = host.split('.');
    if (parts.length !== 4) {
      return null;
    }
    var octets = new Array(4);
    for (var i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i])) {
        return null;
      }
      var num = Number(parts[i]);
      if (num < 0 || num > 255) {
        return null;
      }
      octets[i] = num;
    }
    return octets;
  }

  function isLocalOrPrivateIpv4Octets(octets) {
    var a = octets[0];
    var b = octets[1];
    var c = octets[2];
    var d = octets[3];
    // 0.0.0.0
    if (a === 0 && b === 0 && c === 0 && d === 0) return true;
    // 127.0.0.0/8 (loopback)
    if (a === 127) return true;
    // 10.0.0.0/8 (RFC 1918)
    if (a === 10) return true;
    // 172.16.0.0/12 (RFC 1918)
    if (a === 172 && b >= 16 && b <= 31) return true;
    // 192.168.0.0/16 (RFC 1918)
    if (a === 192 && b === 168) return true;
    // 169.254.0.0/16 (link-local)
    if (a === 169 && b === 254) return true;
    // 100.64.0.0/10 (CGNAT / Tailscale)
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  function parseIpv6Groups(host) {
    if (host.indexOf(':') === -1) {
      return null;
    }
    // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
    var working = host;
    var lastColon = working.lastIndexOf(':');
    var tail = working.slice(lastColon + 1);
    if (tail.indexOf('.') !== -1) {
      var ipv4 = parseIpv4(tail);
      if (!ipv4) {
        return null;
      }
      var hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
      var lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
      working = working.slice(0, lastColon + 1) + hi + ':' + lo;
    }

    var halves = working.split('::');
    if (halves.length > 2) {
      return null;
    }

    var left = halves[0] ? halves[0].split(':') : [];
    var right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

    var missing = 8 - (left.length + right.length);
    if (halves.length === 1 && missing !== 0) {
      return null;
    }
    if (halves.length === 2 && missing < 0) {
      return null;
    }

    var groups = [];
    for (var i = 0; i < left.length; i++) {
      if (!/^[0-9a-f]{1,4}$/.test(left[i])) return null;
      groups.push(parseInt(left[i], 16));
    }
    for (var m = 0; m < missing; m++) {
      groups.push(0);
    }
    for (var j = 0; j < right.length; j++) {
      if (!/^[0-9a-f]{1,4}$/.test(right[j])) return null;
      groups.push(parseInt(right[j], 16));
    }
    return groups.length === 8 ? groups : null;
  }

  /**
   * Returns `true` if `hostname` refers to localhost, loopback, link-local,
   * RFC 1918 private LAN, CGNAT, IPv6 ULA/link-local/loopback, or `.local` /
   * `.internal` / `.localhost` DNS suffixes.
   *
   * @param {string} hostname - Hostname or IP literal (with or without IPv6 brackets).
   * @returns {boolean}
   */
  function isLocalOrPrivateHost(hostname) {
    var h = normalizeHostname(hostname);
    if (!h) {
      return false;
    }

    if (
      h === 'localhost' ||
      h === 'host.docker.internal' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal')
    ) {
      return true;
    }

    var ipv4 = parseIpv4(h);
    if (ipv4) {
      return isLocalOrPrivateIpv4Octets(ipv4);
    }

    var ipv6 = parseIpv6Groups(h);
    if (ipv6) {
      // Unspecified :: (all zeros)
      var allZero =
        ipv6[0] === 0 &&
        ipv6[1] === 0 &&
        ipv6[2] === 0 &&
        ipv6[3] === 0 &&
        ipv6[4] === 0 &&
        ipv6[5] === 0 &&
        ipv6[6] === 0 &&
        ipv6[7] === 0;
      if (allZero) return true;

      // Loopback ::1
      var isLoopback =
        ipv6[0] === 0 &&
        ipv6[1] === 0 &&
        ipv6[2] === 0 &&
        ipv6[3] === 0 &&
        ipv6[4] === 0 &&
        ipv6[5] === 0 &&
        ipv6[6] === 0 &&
        ipv6[7] === 1;
      if (isLoopback) return true;

      // IPv4-mapped IPv6 ::ffff:a.b.c.d
      var isIpv4Mapped =
        ipv6[0] === 0 &&
        ipv6[1] === 0 &&
        ipv6[2] === 0 &&
        ipv6[3] === 0 &&
        ipv6[4] === 0 &&
        ipv6[5] === 0xffff;
      if (isIpv4Mapped) {
        return isLocalOrPrivateIpv4Octets([
          (ipv6[6] >> 8) & 0xff,
          ipv6[6] & 0xff,
          (ipv6[7] >> 8) & 0xff,
          ipv6[7] & 0xff,
        ]);
      }

      // Unique Local Address fc00::/7 (fc00..fdff)
      if ((ipv6[0] & 0xfe00) === 0xfc00) return true;

      // Link-local fe80::/10 (fe80..febf)
      if ((ipv6[0] & 0xffc0) === 0xfe80) return true;

      return false;
    }

    return false;
  }

  /**
   * Returns `true` if `hostname` belongs to Postman's own infrastructure or
   * SSO/auth providers that must never be intercepted by the proxy.
   *
   * @param {string} hostname - Hostname to classify.
   * @returns {boolean}
   */
  function isPostmanOrAuthHost(hostname) {
    var h = normalizeHostname(hostname);
    if (!h) {
      return false;
    }
    for (var i = 0; i < POSTMAN_DOMAINS.length; i++) {
      var domain = POSTMAN_DOMAINS[i];
      if (h === domain || h.endsWith('.' + domain)) {
        return true;
      }
    }
    for (var j = 0; j < AUTH_EXACT_HOSTS.length; j++) {
      if (h === AUTH_EXACT_HOSTS[j]) {
        return true;
      }
    }
    return false;
  }

  function matchesHostPattern(hostname, pattern) {
    var h = normalizeHostname(hostname);
    var p = normalizeHostname(pattern);
    if (!h || !p) {
      return false;
    }
    if (p.startsWith('*.')) {
      var suffix = p.slice(2);
      return Boolean(suffix) && h.endsWith('.' + suffix);
    }
    return h === p;
  }

  function matchesHostList(hostname, list) {
    if (!Array.isArray(list) || list.length === 0) {
      return false;
    }
    for (var i = 0; i < list.length; i++) {
      if (matchesHostPattern(hostname, list[i])) {
        return true;
      }
    }
    return false;
  }

  /**
   * Parse a string, `URL`, or `Request`-like input into a `URL` instance.
   *
   * @param {string|URL|{url: string}|null|undefined} urlInput
   * @param {string} [baseHref] - Optional base URL for resolving relative paths.
   * @returns {URL|null}
   */
  function parseRequestUrl(urlInput, baseHref) {
    if (urlInput == null) {
      return null;
    }
    var raw;
    if (typeof urlInput === 'string') {
      raw = urlInput;
    } else if (typeof URL !== 'undefined' && urlInput instanceof URL) {
      raw = urlInput.href;
    } else if (typeof urlInput === 'object' && typeof urlInput.url === 'string') {
      raw = urlInput.url;
    } else {
      raw = String(urlInput);
    }

    if (!raw) {
      return null;
    }

    try {
      return baseHref ? new URL(raw, baseHref) : new URL(raw);
    } catch (_) {
      return null;
    }
  }

  /**
   * Resolve a string, `URL`, or `Request`-like input into an absolute URL string.
   *
   * @param {string|URL|{url: string}|null|undefined} urlInput
   * @param {string} [baseHref] - Optional base URL for resolving relative paths.
   * @returns {string|null} Absolute URL string, or `null` if resolution fails.
   */
  function resolveRequestUrl(urlInput, baseHref) {
    var parsed = parseRequestUrl(urlInput, baseHref);
    return parsed ? parsed.href : null;
  }

  /**
   * Decide whether a given URL should be routed through the native Rust proxy
   * based on the active bridge configuration, scheme, Postman/auth exclusions,
   * Desktop Agent port exclusion (10533), and host allow/bypass lists.
   *
   * @param {string|URL|{url: string}} urlString - Target URL or Request-like input.
   * @param {object} [config] - Bridge proxy configuration (`mode`, `extraProxyHosts`, `bypassHosts`).
   * @param {string} [baseHref] - Base URL for resolving relative paths.
   * @returns {boolean} `true` if the request should be proxied via Tauri IPC.
   */
  function shouldProxyUrl(urlString, config, baseHref) {
    var effectiveConfig = config || DEFAULT_CONFIG;
    if (effectiveConfig.mode === 'disabled') {
      return false;
    }

    var parsed = parseRequestUrl(urlString, baseHref);
    if (!parsed) {
      return false;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    var host = normalizeHostname(parsed.hostname);
    if (!host) {
      return false;
    }

    if (isPostmanOrAuthHost(host)) {
      return false;
    }

    // Never intercept Postman Desktop Agent local loopback port (10533)
    // so Postman Web can communicate directly with the native Desktop Agent.
    if (
      parsed.port === '10533' &&
      (host === 'localhost' || host === '127.0.0.1' || host === '::1')
    ) {
      return false;
    }

    if (matchesHostList(host, effectiveConfig.bypassHosts)) {
      return false;
    }

    if (matchesHostList(host, effectiveConfig.extraProxyHosts)) {
      return true;
    }

    if (effectiveConfig.mode === 'all') {
      return true;
    }

    if (effectiveConfig.mode === 'localhost') {
      return isLocalOrPrivateHost(host);
    }

    return false;
  }

  // ---------------------------------------------------------------------------
  // Pure Header & Body Serialization Helpers
  // ---------------------------------------------------------------------------

  /**
   * Normalize a `Headers` instance, array of `[name, value]` tuples, or plain
   * object map into `[string, string][]`, preserving duplicate header entries.
   *
   * @param {Headers|Array<[string, string]>|Record<string, string|string[]>|null|undefined} headersInput
   * @returns {Array<[string, string]>}
   */
  function normalizeHeaders(headersInput) {
    var result = [];
    if (!headersInput) {
      return result;
    }

    if (Array.isArray(headersInput)) {
      for (var i = 0; i < headersInput.length; i++) {
        var entry = headersInput[i];
        if (Array.isArray(entry) && entry.length >= 2) {
          result.push([String(entry[0]), String(entry[1])]);
        }
      }
      return result;
    }

    // Fetch Headers instance or Headers-like iterable with entries()
    if (
      typeof headersInput.entries === 'function' &&
      typeof headersInput.get === 'function'
    ) {
      var iter = headersInput.entries();
      var step = iter.next();
      while (!step.done) {
        var pair = step.value;
        if (pair && pair.length >= 2) {
          result.push([String(pair[0]), String(pair[1])]);
        }
        step = iter.next();
      }
      return result;
    }

    // Plain object map
    if (typeof headersInput === 'object') {
      var keys = Object.keys(headersInput);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        var val = headersInput[key];
        if (val === undefined || val === null) {
          continue;
        }
        if (Array.isArray(val)) {
          for (var v = 0; v < val.length; v++) {
            result.push([String(key), String(val[v])]);
          }
        } else {
          result.push([String(key), String(val)]);
        }
      }
    }

    return result;
  }

  function hasHeader(headersList, targetName) {
    var lower = targetName.toLowerCase();
    for (var i = 0; i < headersList.length; i++) {
      if (headersList[i][0].toLowerCase() === lower) {
        return true;
      }
    }
    return false;
  }

  function combineHeaders(baseHeaders, overrideHeaders) {
    var base = normalizeHeaders(baseHeaders);
    if (overrideHeaders === undefined || overrideHeaders === null) {
      return base;
    }
    var override = normalizeHeaders(overrideHeaders);
    var overriddenNames = Object.create(null);
    for (var i = 0; i < override.length; i++) {
      overriddenNames[override[i][0].toLowerCase()] = true;
    }
    var combined = [];
    for (var j = 0; j < base.length; j++) {
      if (!overriddenNames[base[j][0].toLowerCase()]) {
        combined.push(base[j]);
      }
    }
    for (var k = 0; k < override.length; k++) {
      combined.push(override[k]);
    }
    return combined;
  }

  /**
   * Parse an HTTP raw headers string (CRLF or LF separated) into
   * `[name, value][]` tuples.
   *
   * @param {string|null|undefined} raw - Raw HTTP header block.
   * @returns {Array<[string, string]>}
   */
  function parseRawHeadersString(raw) {
    var result = [];
    if (!raw || typeof raw !== 'string') {
      return result;
    }
    var lines = raw.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) {
        continue;
      }
      var colonIdx = line.indexOf(':');
      if (colonIdx <= 0) {
        continue;
      }
      var name = line.slice(0, colonIdx).trim();
      var value = line.slice(colonIdx + 1).trim();
      if (name) {
        result.push([name, value]);
      }
    }
    return result;
  }

  function escapeMultipartParam(value) {
    return String(value)
      .replace(/\r/g, '%0D')
      .replace(/\n/g, '%0A')
      .replace(/"/g, '%22');
  }

  function generateMultipartBoundary() {
    var hex = '';
    for (var i = 0; i < 16; i++) {
      hex += Math.floor(Math.random() * 16).toString(16);
    }
    return '----PostmanLightweightBoundary' + hex;
  }

  function isFormDataLike(body) {
    if (!body || typeof body !== 'object') {
      return false;
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      return true;
    }
    return (
      Object.prototype.toString.call(body) === '[object FormData]' &&
      typeof body.entries === 'function'
    );
  }

  function isUrlSearchParamsLike(body) {
    if (!body || typeof body !== 'object') {
      return false;
    }
    if (
      typeof URLSearchParams !== 'undefined' &&
      body instanceof URLSearchParams
    ) {
      return true;
    }
    return Object.prototype.toString.call(body) === '[object URLSearchParams]';
  }

  function isBlobLike(body) {
    if (!body || typeof body !== 'object') {
      return false;
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return true;
    }
    return (
      typeof body.arrayBuffer === 'function' &&
      typeof body.size === 'number' &&
      typeof body.type === 'string'
    );
  }

  function isReadableStreamLike(body) {
    if (!body || typeof body !== 'object') {
      return false;
    }
    if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
      return true;
    }
    return typeof body.getReader === 'function';
  }

  /**
   * Serialize any Fetch/XHR request body (`string`, `URLSearchParams`,
   * `ArrayBuffer`, `ArrayBufferView`, `FormData`, `Blob`, `ReadableStream`, or
   * fallback stringifiable value) into Base64 along with an inferred
   * `Content-Type` header when applicable.
   *
   * @param {*} body - Request payload to serialize.
   * @returns {Promise<{ bodyBase64: string|null, contentType: string|null }>}
   */
  async function serializeBodyToBase64(body) {
    if (body === null || body === undefined) {
      return { bodyBase64: null, contentType: null };
    }

    if (typeof body === 'string') {
      return {
        bodyBase64: uint8ArrayToBase64(encodeUtf8(body)),
        contentType: null,
      };
    }

    if (isUrlSearchParamsLike(body)) {
      return {
        bodyBase64: uint8ArrayToBase64(encodeUtf8(body.toString())),
        contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
      };
    }

    if (
      body instanceof ArrayBuffer ||
      Object.prototype.toString.call(body) === '[object ArrayBuffer]'
    ) {
      return {
        bodyBase64: uint8ArrayToBase64(new Uint8Array(body)),
        contentType: null,
      };
    }

    if (ArrayBuffer.isView(body)) {
      return {
        bodyBase64: uint8ArrayToBase64(
          new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
        ),
        contentType: null,
      };
    }

    if (isFormDataLike(body)) {
      var boundary = generateMultipartBoundary();
      var chunks = [];
      var crlf = encodeUtf8('\r\n');
      var iter = body.entries();
      var step = iter.next();
      while (!step.done) {
        var fieldName = escapeMultipartParam(step.value[0]);
        var fieldVal = step.value[1];

        if (isBlobLike(fieldVal)) {
          var filename = escapeMultipartParam(
            typeof fieldVal.name === 'string' ? fieldVal.name : 'blob'
          );
          var partType = fieldVal.type || 'application/octet-stream';
          var fileHeader =
            '--' +
            boundary +
            '\r\n' +
            'Content-Disposition: form-data; name="' +
            fieldName +
            '"; filename="' +
            filename +
            '"\r\n' +
            'Content-Type: ' +
            partType +
            '\r\n\r\n';
          chunks.push(encodeUtf8(fileHeader));
          var fileBuf = await fieldVal.arrayBuffer();
          chunks.push(new Uint8Array(fileBuf));
          chunks.push(crlf);
        } else {
          var fieldHeader =
            '--' +
            boundary +
            '\r\n' +
            'Content-Disposition: form-data; name="' +
            fieldName +
            '"\r\n\r\n';
          chunks.push(encodeUtf8(fieldHeader));
          chunks.push(encodeUtf8(String(fieldVal)));
          chunks.push(crlf);
        }
        step = iter.next();
      }
      chunks.push(encodeUtf8('--' + boundary + '--\r\n'));

      return {
        bodyBase64: uint8ArrayToBase64(concatUint8Arrays(chunks)),
        contentType: 'multipart/form-data; boundary=' + boundary,
      };
    }

    if (isBlobLike(body)) {
      var blobBuf = await body.arrayBuffer();
      return {
        bodyBase64: uint8ArrayToBase64(new Uint8Array(blobBuf)),
        contentType: body.type || null,
      };
    }

    if (isReadableStreamLike(body)) {
      var reader = body.getReader();
      var streamChunks = [];
      try {
        while (true) {
          var readResult = await reader.read();
          if (readResult.done) break;
          var chunk = readResult.value;
          if (chunk instanceof Uint8Array) {
            streamChunks.push(chunk);
          } else if (ArrayBuffer.isView(chunk)) {
            streamChunks.push(
              new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
            );
          } else if (chunk instanceof ArrayBuffer) {
            streamChunks.push(new Uint8Array(chunk));
          } else if (typeof chunk === 'string') {
            streamChunks.push(encodeUtf8(chunk));
          }
        }
      } finally {
        if (typeof reader.releaseLock === 'function') {
          reader.releaseLock();
        }
      }
      return {
        bodyBase64: uint8ArrayToBase64(concatUint8Arrays(streamChunks)),
        contentType: null,
      };
    }

    return {
      bodyBase64: uint8ArrayToBase64(encodeUtf8(String(body))),
      contentType: null,
    };
  }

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

  // ---------------------------------------------------------------------------
  // Bridge Installer Factory
  // ---------------------------------------------------------------------------

  /**
   * Install the LiteClient `fetch` and `XMLHttpRequest` proxy bridge onto a
   * target global object (e.g. `window` or a test sandbox). Idempotent: calling
   * it more than once on the same `globalObj` returns the existing bridge API.
   *
   * @param {object} globalObj - Target global object providing `fetch` / `XMLHttpRequest`.
   * @param {object} [options] - Optional installation overrides.
   * @param {Function} [options.invoke] - Custom Tauri IPC invoke function `(cmd, args) => Promise<any>`.
   * @param {object} [options.initialConfig] - Initial proxy config overriding defaults/seeded config.
   * @param {boolean} [options.enableHud=true] - Set `false` to disable the floating top-frame status HUD.
   * @param {boolean} [options.syncInitialConfig=false] - Fetch latest config via `get_proxy_config` on install.
   * @param {object} [options.document] - Custom DOM `document` for HUD mounting.
   * @param {{ href?: string }} [options.location] - Custom location object for resolving relative URLs.
   * @returns {{
   *   getConfig: () => object,
   *   setMode: (mode: 'localhost'|'all'|'disabled') => Promise<object>,
   *   updateConfig: (patch: object) => Promise<object>,
   *   getRecentRequests: () => Array<object>,
   *   uninstall: () => void
   * }} Public bridge control API (also attached at `globalObj.__LITECLIENT_BRIDGE__`).
   */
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

    // -------------------------------------------------------------------------
    // Fetch Hook
    // -------------------------------------------------------------------------

    function buildFetchResponse(proxyRes, fallbackUrl) {
      var ResponseCtor =
        globalObj.Response ||
        (typeof Response !== 'undefined' ? Response : null);
      var HeadersCtor =
        globalObj.Headers || (typeof Headers !== 'undefined' ? Headers : null);

      var headersObj = HeadersCtor ? new HeadersCtor() : {};
      var rawHeaders = Array.isArray(proxyRes.headers) ? proxyRes.headers : [];
      var setCookieValues = [];
      for (var i = 0; i < rawHeaders.length; i++) {
        var pair = rawHeaders[i];
        if (!Array.isArray(pair) || pair.length < 2) continue;
        var hName = String(pair[0]);
        var hVal = String(pair[1]);
        if (hName.toLowerCase() === 'set-cookie') {
          setCookieValues.push(hVal);
        }
        if (HeadersCtor && typeof headersObj.append === 'function') {
          try {
            headersObj.append(hName, hVal);
          } catch (_) {
            // Skip invalid header names/values rejected by Fetch Headers
          }
        }
      }

      var status = typeof proxyRes.status === 'number' ? proxyRes.status : 200;
      var statusText =
        typeof proxyRes.statusText === 'string' ? proxyRes.statusText : '';
      var bodyBytes = base64ToUint8Array(proxyRes.bodyBase64 || '');
      var bodyInit = NULL_BODY_STATUSES[status] ? null : bodyBytes;

      var response = new ResponseCtor(bodyInit, {
        status: status,
        statusText: statusText,
        headers: headersObj,
      });

      // Browsers strip forbidden response headers like Set-Cookie from
      // Response.headers per WHATWG Fetch spec. Expose them if stripped.
      if (
        setCookieValues.length > 0 &&
        response.headers &&
        typeof response.headers.get === 'function' &&
        response.headers.get('set-cookie') === null
      ) {
        var baseHeaders = response.headers;
        var joinedSetCookie = setCookieValues.join(', ');
        var wrappedHeaders = Object.create(HeadersCtor ? HeadersCtor.prototype : Object.prototype);
        wrappedHeaders.get = function (name) {
          if (String(name || '').toLowerCase() === 'set-cookie') {
            return joinedSetCookie;
          }
          return baseHeaders.get(name);
        };
        wrappedHeaders.has = function (name) {
          if (String(name || '').toLowerCase() === 'set-cookie') {
            return true;
          }
          return baseHeaders.has(name);
        };
        wrappedHeaders.getSetCookie = function () {
          return setCookieValues.slice();
        };
        wrappedHeaders.forEach = function (cb, thisArg) {
          baseHeaders.forEach(cb, thisArg);
          for (var s = 0; s < setCookieValues.length; s++) {
            cb.call(thisArg, setCookieValues[s], 'set-cookie', wrappedHeaders);
          }
        };
        wrappedHeaders.entries = function () {
          var list = [];
          baseHeaders.forEach(function (v, k) {
            list.push([k, v]);
          });
          for (var s = 0; s < setCookieValues.length; s++) {
            list.push(['set-cookie', setCookieValues[s]]);
          }
          return list[Symbol.iterator]();
        };
        wrappedHeaders.keys = function () {
          var list = [];
          baseHeaders.forEach(function (_, k) {
            list.push(k);
          });
          for (var s = 0; s < setCookieValues.length; s++) {
            list.push('set-cookie');
          }
          return list[Symbol.iterator]();
        };
        wrappedHeaders.values = function () {
          var list = [];
          baseHeaders.forEach(function (v) {
            list.push(v);
          });
          for (var s = 0; s < setCookieValues.length; s++) {
            list.push(setCookieValues[s]);
          }
          return list[Symbol.iterator]();
        };
        if (typeof Symbol !== 'undefined' && Symbol.iterator) {
          wrappedHeaders[Symbol.iterator] = wrappedHeaders.entries;
        }
        try {
          Object.defineProperty(response, 'headers', {
            value: wrappedHeaders,
            configurable: true,
          });
        } catch (_) {
          // Ignore if runtime forbids redefining headers
        }
      }

      var finalUrl = proxyRes.url || fallbackUrl || '';
      try {
        Object.defineProperty(response, 'url', {
          value: finalUrl,
          configurable: true,
        });
      } catch (_) {
        // Ignore if runtime forbids redefining url
      }

      return response;
    }

    /**
     * Intercepted `window.fetch` handler. Routes matching URLs through the
     * native `proxy_request` IPC command and delegates all other requests to
     * the original `fetch` implementation.
     *
     * @param {string|URL|Request} input
     * @param {RequestInit} [init]
     * @returns {Promise<Response>}
     */
    function hookedFetch(input, init) {
      var invoke = getInvoke();
      var reqLike = isRequestLike(input);
      var rawUrl = reqLike
        ? input.url
        : typeof URL !== 'undefined' && input instanceof URL
          ? input.href
          : String(input);
      var baseHref = getLocationHref();
      var resolvedUrl = resolveRequestUrl(rawUrl, baseHref);

      if (
        !invoke ||
        !resolvedUrl ||
        !shouldProxyUrl(resolvedUrl, state.config, baseHref)
      ) {
        if (typeof originalFetch === 'function') {
          return originalFetch.call(globalObj, input, init);
        }
        return Promise.reject(
          new TypeError('Native fetch is not available in this environment')
        );
      }

      var signal = (init && init.signal) || (reqLike ? input.signal : null);
      if (signal && signal.aborted) {
        return Promise.reject(createAbortError());
      }

      return (async function () {
        var startedAt = Date.now();
        var method = String(
          (init && init.method) || (reqLike && input.method) || 'GET'
        ).toUpperCase();

        var baseHeaders = reqLike ? input.headers : null;
        var overrideHeaders =
          init && init.headers !== undefined ? init.headers : null;
        var headers = combineHeaders(baseHeaders, overrideHeaders);

        var bodyBase64 = null;
        var autoContentType = null;

        if (init && init.body !== undefined) {
          var serialized = await serializeBodyToBase64(init.body);
          bodyBase64 = serialized.bodyBase64;
          autoContentType = serialized.contentType;
        } else if (
          reqLike &&
          method !== 'GET' &&
          method !== 'HEAD' &&
          input.body !== null &&
          input.body !== undefined
        ) {
          var reqSource =
            typeof input.clone === 'function' ? input.clone() : input;
          if (typeof reqSource.arrayBuffer === 'function') {
            var reqBuf = await reqSource.arrayBuffer();
            if (reqBuf && reqBuf.byteLength > 0) {
              bodyBase64 = uint8ArrayToBase64(new Uint8Array(reqBuf));
            }
          }
        }

        if (autoContentType && !hasHeader(headers, 'content-type')) {
          headers.push(['Content-Type', autoContentType]);
        }

        if (signal && signal.aborted) {
          throw createAbortError();
        }

        var redirectMode =
          (init && init.redirect) || (reqLike && input.redirect) || 'follow';
        var followRedirects = redirectMode === 'manual' ? false : true;

        var requestPayload = {
          url: resolvedUrl,
          method: method,
          headers: headers,
          bodyBase64: bodyBase64,
          timeoutMs:
            typeof state.config.defaultTimeoutMs === 'number'
              ? state.config.defaultTimeoutMs
              : null,
          followRedirects: followRedirects,
        };

        var abortHandler = null;
        var ipcPromise = Promise.resolve().then(function () {
          return invoke('proxy_request', { request: requestPayload });
        });

        var proxyRes;
        try {
          if (signal && typeof signal.addEventListener === 'function') {
            var abortPromise = new Promise(function (_, reject) {
              abortHandler = function () {
                reject(createAbortError());
              };
              signal.addEventListener('abort', abortHandler, { once: true });
            });
            proxyRes = await Promise.race([ipcPromise, abortPromise]);
          } else {
            proxyRes = await ipcPromise;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            recordRequest({
              method: method,
              url: resolvedUrl,
              status: 0,
              durationMs: Date.now() - startedAt,
              ok: false,
              error: 'Aborted',
            });
            throw err;
          }
          var errMsg =
            typeof err === 'string'
              ? err
              : err && err.message
                ? err.message
                : String(err);
          recordRequest({
            method: method,
            url: resolvedUrl,
            status: 0,
            durationMs: Date.now() - startedAt,
            ok: false,
            error: errMsg,
          });
          throw new TypeError('Failed to fetch: ' + errMsg);
        } finally {
          if (
            signal &&
            abortHandler &&
            typeof signal.removeEventListener === 'function'
          ) {
            signal.removeEventListener('abort', abortHandler);
          }
        }

        recordRequest({
          method: method,
          url: proxyRes.url || resolvedUrl,
          status: proxyRes.status,
          durationMs:
            typeof proxyRes.durationMs === 'number'
              ? proxyRes.durationMs
              : Date.now() - startedAt,
          ok: proxyRes.status >= 200 && proxyRes.status < 400,
          error: null,
        });

        return buildFetchResponse(proxyRes, resolvedUrl);
      })();
    }

    // -------------------------------------------------------------------------
    // XMLHttpRequest Hook
    // -------------------------------------------------------------------------

    var XHR_EVENT_NAMES = [
      'readystatechange',
      'loadstart',
      'progress',
      'abort',
      'error',
      'load',
      'timeout',
      'loadend',
    ];

    function createStubUploadTarget() {
      var listeners = Object.create(null);
      return {
        addEventListener: function (type, fn) {
          if (!listeners[type]) listeners[type] = [];
          listeners[type].push(fn);
        },
        removeEventListener: function (type, fn) {
          if (!listeners[type]) return;
          listeners[type] = listeners[type].filter(function (f) {
            return f !== fn;
          });
        },
        dispatchEvent: function () {
          return true;
        },
      };
    }

    /**
     * Intercepted `window.XMLHttpRequest` constructor. Transparently delegates
     * non-proxied URLs to the native `XMLHttpRequest` while routing matching
     * URLs through the Tauri `proxy_request` IPC command with full XHR event,
     * header, timeout, abort, and `responseType` compatibility.
     *
     * @constructor
     */
    function BridgeXMLHttpRequest() {
      this._native =
        typeof OriginalXHR === 'function' ? new OriginalXHR() : null;
      this._proxied = false;
      this._method = '';
      this._url = '';
      this._async = true;
      this._readyState = 0;
      this._status = 0;
      this._statusText = '';
      this._responseURL = '';
      this._responseHeaders = [];
      this._responseBytes = new Uint8Array(0);
      this._requestHeaders = [];
      this._hasBasicAuthFromOpen = false;
      this._responseType = '';
      this._timeout = 0;
      this._withCredentials = false;
      this._overrideMimeType = null;
      this._inFlight = false;
      this._aborted = false;
      this._timedOut = false;
      this._timeoutHandle = null;
      this._listeners = [];
      this._handlers = Object.create(null);
      this._uploadStub = createStubUploadTarget();
    }

    BridgeXMLHttpRequest.UNSENT = 0;
    BridgeXMLHttpRequest.OPENED = 1;
    BridgeXMLHttpRequest.HEADERS_RECEIVED = 2;
    BridgeXMLHttpRequest.LOADING = 3;
    BridgeXMLHttpRequest.DONE = 4;

    BridgeXMLHttpRequest.prototype.UNSENT = 0;
    BridgeXMLHttpRequest.prototype.OPENED = 1;
    BridgeXMLHttpRequest.prototype.HEADERS_RECEIVED = 2;
    BridgeXMLHttpRequest.prototype.LOADING = 3;
    BridgeXMLHttpRequest.prototype.DONE = 4;

    BridgeXMLHttpRequest.prototype._createEvent = function (type) {
      var evt = {
        type: type,
        target: this,
        currentTarget: this,
        loaded: this._responseBytes ? this._responseBytes.byteLength : 0,
        total: this._responseBytes ? this._responseBytes.byteLength : 0,
        lengthComputable: true,
      };
      return evt;
    };

    BridgeXMLHttpRequest.prototype._dispatchProxiedEvent = function (type) {
      var evt = this._createEvent(type);
      var handler = this._handlers['on' + type];
      if (typeof handler === 'function') {
        try {
          handler.call(this, evt);
        } catch (_) {
          // Match browser behavior: do not prevent subsequent listeners
        }
      }

      var snapshot = this._listeners.slice();
      for (var i = 0; i < snapshot.length; i++) {
        var item = snapshot[i];
        if (item.type !== type) continue;
        if (item.once) {
          this.removeEventListener(item.type, item.listener, item.options);
        }
        try {
          if (typeof item.listener === 'function') {
            item.listener.call(this, evt);
          } else if (
            item.listener &&
            typeof item.listener.handleEvent === 'function'
          ) {
            item.listener.handleEvent(evt);
          }
        } catch (_) {
          // Continue dispatching remaining listeners
        }
      }
    };

    BridgeXMLHttpRequest.prototype._clearTimeout = function () {
      if (this._timeoutHandle !== null) {
        clearTimeout(this._timeoutHandle);
        this._timeoutHandle = null;
      }
    };

    BridgeXMLHttpRequest.prototype.addEventListener = function (
      type,
      listener,
      listenerOptions
    ) {
      if (!listener) return;
      var self = this;
      var once = Boolean(
        listenerOptions &&
          typeof listenerOptions === 'object' &&
          listenerOptions.once
      );
      var nativeWrapper = function (evt) {
        if (self._proxied) return;
        if (typeof listener === 'function') {
          listener.call(self, evt);
        } else if (typeof listener.handleEvent === 'function') {
          listener.handleEvent(evt);
        }
      };

      this._listeners.push({
        type: type,
        listener: listener,
        options: listenerOptions,
        once: once,
        nativeWrapper: nativeWrapper,
      });

      if (this._native && typeof this._native.addEventListener === 'function') {
        this._native.addEventListener(type, nativeWrapper, listenerOptions);
      }
    };

    BridgeXMLHttpRequest.prototype.removeEventListener = function (
      type,
      listener,
      listenerOptions
    ) {
      for (var i = 0; i < this._listeners.length; i++) {
        var item = this._listeners[i];
        if (item.type === type && item.listener === listener) {
          this._listeners.splice(i, 1);
          if (
            this._native &&
            typeof this._native.removeEventListener === 'function'
          ) {
            this._native.removeEventListener(
              type,
              item.nativeWrapper,
              listenerOptions
            );
          }
          break;
        }
      }
    };

    BridgeXMLHttpRequest.prototype.dispatchEvent = function (event) {
      if (!this._proxied && this._native && this._native.dispatchEvent) {
        return this._native.dispatchEvent(event);
      }
      if (event && event.type) {
        this._dispatchProxiedEvent(event.type);
      }
      return true;
    };

    // Define on* event handler properties
    XHR_EVENT_NAMES.forEach(function (evtName) {
      var prop = 'on' + evtName;
      Object.defineProperty(BridgeXMLHttpRequest.prototype, prop, {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._handlers[prop] || null;
        },
        set: function (fn) {
          var handler = typeof fn === 'function' ? fn : null;
          this._handlers[prop] = handler;
          if (this._native) {
            var self = this;
            this._native[prop] = handler
              ? function (evt) {
                  if (self._proxied) return;
                  handler.call(self, evt);
                }
              : null;
          }
        },
      });
    });

    Object.defineProperties(BridgeXMLHttpRequest.prototype, {
      readyState: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.readyState;
          }
          return this._readyState;
        },
      },
      status: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.status;
          }
          return this._status;
        },
      },
      statusText: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.statusText;
          }
          return this._statusText;
        },
      },
      responseURL: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.responseURL;
          }
          return this._responseURL;
        },
      },
      responseText: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.responseText;
          }
          if (this._responseType !== '' && this._responseType !== 'text') {
            throw createInvalidStateError(
              "Failed to read the 'responseText' property from 'XMLHttpRequest': The value is only accessible if the object's 'responseType' is '' or 'text'."
            );
          }
          if (this._readyState < 3) {
            return '';
          }
          return decodeUtf8(this._responseBytes);
        },
      },
      response: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.response;
          }
          var type = this._responseType;
          if (type === '' || type === 'text') {
            return this._readyState < 3 ? '' : decodeUtf8(this._responseBytes);
          }
          if (this._readyState !== 4) {
            return null;
          }
          if (type === 'arraybuffer') {
            return this._responseBytes.buffer.slice(
              this._responseBytes.byteOffset,
              this._responseBytes.byteOffset + this._responseBytes.byteLength
            );
          }
          if (type === 'json') {
            try {
              return JSON.parse(decodeUtf8(this._responseBytes));
            } catch (_) {
              return null;
            }
          }
          if (type === 'blob') {
            var BlobCtor =
              globalObj.Blob || (typeof Blob !== 'undefined' ? Blob : null);
            if (!BlobCtor) {
              return null;
            }
            var mime =
              this._overrideMimeType ||
              this.getResponseHeader('content-type') ||
              '';
            return new BlobCtor([this._responseBytes], { type: mime });
          }
          return null;
        },
      },
      responseType: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.responseType;
          }
          return this._responseType;
        },
        set: function (val) {
          this._responseType = String(val || '');
          if (this._native && !this._proxied) {
            try {
              this._native.responseType = this._responseType;
            } catch (_) {
              // Ignore if native XHR rejects setting responseType in current state
            }
          }
        },
      },
      timeout: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.timeout;
          }
          return this._timeout;
        },
        set: function (val) {
          var num = Number(val) || 0;
          this._timeout = num >= 0 ? num : 0;
          if (this._native && !this._proxied) {
            try {
              this._native.timeout = this._timeout;
            } catch (_) {
              // Ignore sync XHR timeout restriction in native XHR
            }
          }
        },
      },
      withCredentials: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native) {
            return this._native.withCredentials;
          }
          return this._withCredentials;
        },
        set: function (val) {
          this._withCredentials = Boolean(val);
          if (this._native && !this._proxied) {
            try {
              this._native.withCredentials = this._withCredentials;
            } catch (_) {
              // Ignore
            }
          }
        },
      },
      upload: {
        configurable: true,
        enumerable: true,
        get: function () {
          if (!this._proxied && this._native && this._native.upload) {
            return this._native.upload;
          }
          return this._uploadStub;
        },
      },
    });

    BridgeXMLHttpRequest.prototype.open = function (
      method,
      url,
      asyncFlag,
      user,
      password
    ) {
      this._clearTimeout();
      var baseHref = getLocationHref();
      var resolvedUrl = resolveRequestUrl(url, baseHref);
      var invoke = getInvoke();

      if (
        invoke &&
        resolvedUrl &&
        shouldProxyUrl(resolvedUrl, state.config, baseHref)
      ) {
        this._proxied = true;
        this._method = String(method || 'GET').toUpperCase();
        this._url = resolvedUrl;
        this._async = asyncFlag === undefined ? true : Boolean(asyncFlag);
        this._status = 0;
        this._statusText = '';
        this._responseURL = '';
        this._responseHeaders = [];
        this._responseBytes = new Uint8Array(0);
        this._requestHeaders = [];
        this._hasBasicAuthFromOpen = false;
        this._inFlight = false;
        this._aborted = false;
        this._timedOut = false;

        if (user !== undefined && user !== null && String(user) !== '') {
          var creds =
            String(user) +
            ':' +
            (password !== undefined && password !== null
              ? String(password)
              : '');
          this._requestHeaders.push([
            'Authorization',
            'Basic ' + uint8ArrayToBase64(encodeUtf8(creds)),
          ]);
          this._hasBasicAuthFromOpen = true;
        }

        this._readyState = 1; // OPENED
        this._dispatchProxiedEvent('readystatechange');
        return;
      }

      this._proxied = false;
      if (!this._native) {
        throw new Error('Native XMLHttpRequest is not available');
      }

      try {
        this._native.responseType = this._responseType;
        this._native.timeout = this._timeout;
        this._native.withCredentials = this._withCredentials;
      } catch (_) {
        // Ignore if native XHR disallows setting before open()
      }

      if (arguments.length <= 2) {
        this._native.open(method, url);
      } else if (arguments.length === 3) {
        this._native.open(method, url, asyncFlag);
      } else if (arguments.length === 4) {
        this._native.open(method, url, asyncFlag, user);
      } else {
        this._native.open(method, url, asyncFlag, user, password);
      }
    };

    BridgeXMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      if (!this._proxied) {
        if (!this._native) {
          throw new Error('Native XMLHttpRequest is not available');
        }
        return this._native.setRequestHeader(name, value);
      }

      if (this._readyState !== 1 || this._inFlight) {
        throw createInvalidStateError(
          "Failed to execute 'setRequestHeader' on 'XMLHttpRequest': The object's state must be OPENED."
        );
      }

      var headerName = String(name);
      var headerVal = String(value);

      // If open() synthesized a Basic Authorization header and caller now sets
      // an explicit Authorization header, replace the synthesized one.
      if (
        this._hasBasicAuthFromOpen &&
        headerName.toLowerCase() === 'authorization'
      ) {
        this._requestHeaders = this._requestHeaders.filter(function (pair) {
          return pair[0].toLowerCase() !== 'authorization';
        });
        this._hasBasicAuthFromOpen = false;
      }

      this._requestHeaders.push([headerName, headerVal]);
    };

    BridgeXMLHttpRequest.prototype.overrideMimeType = function (mime) {
      this._overrideMimeType = String(mime);
      if (!this._proxied && this._native && this._native.overrideMimeType) {
        this._native.overrideMimeType(mime);
      }
    };

    BridgeXMLHttpRequest.prototype.getResponseHeader = function (name) {
      if (!this._proxied && this._native) {
        return this._native.getResponseHeader(name);
      }
      if (this._readyState < 2 || !name) {
        return null;
      }
      var target = String(name).toLowerCase();
      var matches = [];
      for (var i = 0; i < this._responseHeaders.length; i++) {
        var pair = this._responseHeaders[i];
        if (pair[0].toLowerCase() === target) {
          matches.push(pair[1]);
        }
      }
      return matches.length > 0 ? matches.join(', ') : null;
    };

    BridgeXMLHttpRequest.prototype.getAllResponseHeaders = function () {
      if (!this._proxied && this._native) {
        return this._native.getAllResponseHeaders();
      }
      if (this._readyState < 2 || this._responseHeaders.length === 0) {
        return '';
      }
      var lines = [];
      for (var i = 0; i < this._responseHeaders.length; i++) {
        var pair = this._responseHeaders[i];
        lines.push(pair[0].toLowerCase() + ': ' + pair[1] + '\r\n');
      }
      return lines.join('');
    };

    BridgeXMLHttpRequest.prototype.abort = function () {
      if (!this._proxied) {
        if (this._native) {
          this._native.abort();
        }
        return;
      }

      this._clearTimeout();
      var wasInFlight = this._inFlight;
      this._aborted = true;
      this._inFlight = false;
      this._status = 0;
      this._statusText = '';
      this._responseHeaders = [];
      this._responseBytes = new Uint8Array(0);

      if (wasInFlight) {
        this._readyState = 4;
        this._dispatchProxiedEvent('readystatechange');
        this._dispatchProxiedEvent('abort');
        this._dispatchProxiedEvent('loadend');
      }
      this._readyState = 0;
    };

    BridgeXMLHttpRequest.prototype.send = function (body) {
      if (!this._proxied) {
        if (!this._native) {
          throw new Error('Native XMLHttpRequest is not available');
        }
        return this._native.send(body);
      }

      if (this._readyState !== 1 || this._inFlight) {
        throw createInvalidStateError(
          "Failed to execute 'send' on 'XMLHttpRequest': The object's state must be OPENED."
        );
      }

      var self = this;
      var invoke = getInvoke();
      var startedAt = Date.now();
      this._inFlight = true;
      this._aborted = false;
      this._timedOut = false;

      this._dispatchProxiedEvent('loadstart');

      if (this._timeout > 0) {
        this._timeoutHandle = setTimeout(function () {
          if (!self._inFlight || self._aborted) return;
          self._timedOut = true;
          self._inFlight = false;
          self._timeoutHandle = null;
          self._status = 0;
          self._statusText = '';
          self._readyState = 4;
          recordRequest({
            method: self._method,
            url: self._url,
            status: 0,
            durationMs: Date.now() - startedAt,
            ok: false,
            error: 'Timeout',
          });
          self._dispatchProxiedEvent('readystatechange');
          self._dispatchProxiedEvent('timeout');
          self._dispatchProxiedEvent('loadend');
        }, this._timeout);
      }

      var headersCopy = this._requestHeaders.map(function (pair) {
        return [pair[0], pair[1]];
      });
      var requestMethod = this._method;
      var requestUrl = this._url;
      var effectiveTimeoutMs =
        this._timeout > 0
          ? this._timeout
          : typeof state.config.defaultTimeoutMs === 'number'
            ? state.config.defaultTimeoutMs
            : null;

      serializeBodyToBase64(body)
        .then(function (serialized) {
          if (self._aborted || self._timedOut) {
            return null;
          }
          if (
            serialized.contentType &&
            !hasHeader(headersCopy, 'content-type')
          ) {
            headersCopy.push(['Content-Type', serialized.contentType]);
          }
          if (!invoke) {
            throw new Error('Tauri IPC invoke is unavailable');
          }
          return invoke('proxy_request', {
            request: {
              url: requestUrl,
              method: requestMethod,
              headers: headersCopy,
              bodyBase64: serialized.bodyBase64,
              timeoutMs: effectiveTimeoutMs,
              followRedirects: true,
            },
          });
        })
        .then(function (proxyRes) {
          self._clearTimeout();
          if (!proxyRes || self._aborted || self._timedOut) {
            return;
          }

          self._status =
            typeof proxyRes.status === 'number' ? proxyRes.status : 200;
          self._statusText =
            typeof proxyRes.statusText === 'string' ? proxyRes.statusText : '';
          self._responseURL = proxyRes.url || requestUrl;
          self._responseHeaders = Array.isArray(proxyRes.headers)
            ? proxyRes.headers.map(function (pair) {
                return [String(pair[0]), String(pair[1])];
              })
            : [];
          self._responseBytes = base64ToUint8Array(proxyRes.bodyBase64 || '');

          recordRequest({
            method: requestMethod,
            url: self._responseURL,
            status: self._status,
            durationMs:
              typeof proxyRes.durationMs === 'number'
                ? proxyRes.durationMs
                : Date.now() - startedAt,
            ok: self._status >= 200 && self._status < 400,
            error: null,
          });

          self._readyState = 2; // HEADERS_RECEIVED
          self._dispatchProxiedEvent('readystatechange');
          if (self._aborted || self._timedOut) return;

          self._readyState = 3; // LOADING
          self._dispatchProxiedEvent('readystatechange');
          self._dispatchProxiedEvent('progress');
          if (self._aborted || self._timedOut) return;

          self._inFlight = false;
          self._readyState = 4; // DONE
          self._dispatchProxiedEvent('readystatechange');
          self._dispatchProxiedEvent('load');
          self._dispatchProxiedEvent('loadend');
        })
        .catch(function (err) {
          self._clearTimeout();
          if (self._aborted || self._timedOut) {
            return;
          }
          var errMsg =
            typeof err === 'string'
              ? err
              : err && err.message
                ? err.message
                : String(err);

          recordRequest({
            method: requestMethod,
            url: requestUrl,
            status: 0,
            durationMs: Date.now() - startedAt,
            ok: false,
            error: errMsg,
          });

          self._inFlight = false;
          self._status = 0;
          self._statusText = '';
          self._readyState = 4; // DONE
          self._dispatchProxiedEvent('readystatechange');
          self._dispatchProxiedEvent('error');
          self._dispatchProxiedEvent('loadend');
        });
    };

    // -------------------------------------------------------------------------
    // Public Control API
    // -------------------------------------------------------------------------

    /**
     * Return a normalized shallow copy of the current bridge proxy config.
     *
     * @returns {object}
     */
    function getConfig() {
      return normalizeConfig(state.config, DEFAULT_CONFIG);
    }

    /**
     * Merge a partial configuration patch into the active bridge config and
     * synchronize it with the native backend via `update_proxy_config`.
     *
     * @param {object} patch - Partial config fields to update.
     * @returns {Promise<object>} Updated normalized configuration.
     */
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

    /**
     * Switch the proxy routing mode (`'localhost'`, `'all'`, or `'disabled'`)
     * and persist the change via `updateConfig`.
     *
     * @param {'localhost'|'all'|'disabled'} mode
     * @returns {Promise<object>} Updated normalized configuration.
     */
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

    /**
     * Return a copy of the most recent proxied request log entries (newest first).
     *
     * @returns {Array<{ method: string, url: string, status: number, durationMs: number, ok: boolean, error: string|null, timestamp: number }>}
     */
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

    /**
     * Restore the original `fetch` and `XMLHttpRequest` implementations,
     * tear down the floating HUD if mounted, and remove the global bridge key.
     */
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

    // -------------------------------------------------------------------------
    // Floating Status HUD (Top Frame Only)
    // -------------------------------------------------------------------------

    function isTopWindow() {
      try {
        return globalObj === globalObj.top;
      } catch (_) {
        return false;
      }
    }

    function mountHudIfEligible() {
      if (opts.enableHud === false) {
        return;
      }
      var doc = opts.document || globalObj.document;
      if (!doc || typeof doc.createElement !== 'function') {
        return;
      }
      if (!isTopWindow()) {
        return;
      }

      var hostEl = null;
      var popoverOpen = false;
      var collapsed = false;
      var hidden = false;
      var domContentLoadedHandler = null;
      var keydownHandler = null;

      function modeLabel(mode) {
        if (mode === 'all') return 'Rust Proxy: All';
        if (mode === 'disabled') return 'Rust Proxy: Off';
        return 'Rust Proxy: Localhost';
      }

      function modeColor(mode) {
        if (mode === 'all') return '#38bdf8';
        if (mode === 'disabled') return '#71717a';
        return '#22c55e';
      }

      function truncateUrl(url) {
        if (!url) return '';
        return url.length > 48 ? url.slice(0, 45) + '...' : url;
      }

      function createHudDom() {
        if (state.uninstalled || hostEl) {
          return;
        }
        var targetParent = doc.body || doc.documentElement;
        if (!targetParent) {
          return;
        }

        hostEl = doc.createElement('div');
        hostEl.id = 'liteclient-hud-host';
        hostEl.style.position = 'fixed';
        hostEl.style.left = '12px';
        hostEl.style.bottom = '12px';
        hostEl.style.zIndex = '2147483647';
        hostEl.style.fontFamily =
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

        var root =
          typeof hostEl.attachShadow === 'function'
            ? hostEl.attachShadow({ mode: 'open' })
            : hostEl;

        var style = doc.createElement('style');
        style.textContent = [
          ':host { all: initial; position: fixed; left: 12px; bottom: 12px; z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
          '.wrap { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }',
          '.pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 10px; border-radius: 999px; background: rgba(24, 24, 27, 0.92); color: #f4f4f5; border: 1px solid rgba(255, 255, 255, 0.14); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35); backdrop-filter: blur(8px); font-size: 12px; line-height: 1; cursor: pointer; user-select: none; }',
          '.pill:hover { border-color: rgba(255, 255, 255, 0.28); }',
          '.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }',
          '.badge { padding: 2px 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); font-size: 11px; font-variant-numeric: tabular-nums; color: #e4e4e7; }',
          '.collapse-btn { background: transparent; border: none; color: #a1a1aa; cursor: pointer; padding: 0 2px; font-size: 12px; line-height: 1; }',
          '.collapse-btn:hover { color: #ffffff; }',
          '.popover { width: 320px; padding: 12px; border-radius: 12px; background: rgba(24, 24, 27, 0.96); color: #f4f4f5; border: 1px solid rgba(255, 255, 255, 0.14); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45); backdrop-filter: blur(10px); font-size: 12px; }',
          '.pop-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-weight: 600; font-size: 12px; color: #fafafa; }',
          '.modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 10px; }',
          '.mode-btn { padding: 6px 6px; border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(255, 255, 255, 0.05); color: #d4d4d8; font-size: 11px; cursor: pointer; text-align: center; }',
          '.mode-btn:hover { background: rgba(255, 255, 255, 0.12); }',
          '.mode-btn.active { border-color: #22c55e; background: rgba(34, 197, 94, 0.18); color: #ffffff; font-weight: 600; }',
          '.section-title { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #a1a1aa; margin-bottom: 6px; }',
          '.req-list { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; max-height: 150px; overflow-y: auto; }',
          '.req-row { display: grid; grid-template-columns: 44px 36px 46px 1fr; gap: 6px; align-items: center; padding: 4px 6px; border-radius: 6px; background: rgba(255, 255, 255, 0.04); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }',
          '.req-empty { color: #71717a; font-size: 11px; padding: 4px 0; }',
          '.st-ok { color: #4ade80; }',
          '.st-err { color: #f87171; }',
          '.url-cell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #d4d4d8; }',
          '.tip { font-size: 11px; line-height: 1.4; color: #a1a1aa; border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 8px; }',
        ].join('\n');
        root.appendChild(style);

        var wrap = doc.createElement('div');
        wrap.className = 'wrap';
        root.appendChild(wrap);

        var popover = doc.createElement('div');
        popover.className = 'popover';
        popover.style.display = 'none';
        wrap.appendChild(popover);

        var popHeader = doc.createElement('div');
        popHeader.className = 'pop-header';
        var popTitle = doc.createElement('span');
        popTitle.textContent = 'LiteClient Proxy';
        var popHint = doc.createElement('span');
        popHint.style.color = '#71717a';
        popHint.style.fontWeight = '400';
        popHint.style.fontSize = '10px';
        popHint.textContent = 'Alt+Shift+P';
        popHeader.appendChild(popTitle);
        popHeader.appendChild(popHint);
        popover.appendChild(popHeader);

        var modesBar = doc.createElement('div');
        modesBar.className = 'modes';
        var modeDefs = [
          { id: 'localhost', label: 'Localhost & LAN' },
          { id: 'all', label: 'All Non-Postman' },
          { id: 'disabled', label: 'Disabled' },
        ];
        var modeButtons = {};
        modeDefs.forEach(function (def) {
          var btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'mode-btn';
          btn.textContent = def.label;
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            setMode(def.id).catch(function () {
              // Keep UI responsive even if IPC fails
            });
          });
          modesBar.appendChild(btn);
          modeButtons[def.id] = btn;
        });
        popover.appendChild(modesBar);

        var reqTitle = doc.createElement('div');
        reqTitle.className = 'section-title';
        reqTitle.textContent = 'Recent Proxied Requests';
        popover.appendChild(reqTitle);

        var reqList = doc.createElement('div');
        reqList.className = 'req-list';
        popover.appendChild(reqList);

        var tip = doc.createElement('div');
        tip.className = 'tip';
        tip.textContent =
          'Tip: Select Browser Agent in Postman Web bottom-right so requests route through this Rust proxy.';
        popover.appendChild(tip);

        var pill = doc.createElement('div');
        pill.className = 'pill';
        pill.setAttribute('role', 'button');
        pill.setAttribute('tabindex', '0');

        var dot = doc.createElement('span');
        dot.className = 'dot';
        var labelSpan = doc.createElement('span');
        var badgeSpan = doc.createElement('span');
        badgeSpan.className = 'badge';
        var collapseBtn = doc.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'collapse-btn';
        collapseBtn.title = 'Minimize / expand';

        collapseBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          collapsed = !collapsed;
          if (collapsed) {
            popoverOpen = false;
          }
          renderHud();
        });

        pill.addEventListener('click', function () {
          if (collapsed) {
            collapsed = false;
          } else {
            popoverOpen = !popoverOpen;
          }
          renderHud();
        });

        pill.appendChild(dot);
        pill.appendChild(labelSpan);
        pill.appendChild(badgeSpan);
        pill.appendChild(collapseBtn);
        wrap.appendChild(pill);

        function renderHud() {
          if (!hostEl) return;
          hostEl.style.display = hidden ? 'none' : 'block';
          var cfg = state.config;
          dot.style.background = modeColor(cfg.mode);
          labelSpan.textContent = modeLabel(cfg.mode);
          labelSpan.style.display = collapsed ? 'none' : 'inline';
          badgeSpan.textContent = String(state.totalCount);
          collapseBtn.textContent = collapsed ? '+' : '−';
          popover.style.display = popoverOpen && !collapsed ? 'block' : 'none';

          modeDefs.forEach(function (def) {
            var btn = modeButtons[def.id];
            if (cfg.mode === def.id) {
              btn.className = 'mode-btn active';
            } else {
              btn.className = 'mode-btn';
            }
          });

          while (reqList.firstChild) {
            reqList.removeChild(reqList.firstChild);
          }

          var recent = state.recentRequests.slice(0, HUD_RECENT_LIMIT);
          if (recent.length === 0) {
            var empty = doc.createElement('div');
            empty.className = 'req-empty';
            empty.textContent = 'No proxied requests yet.';
            reqList.appendChild(empty);
          } else {
            for (var i = 0; i < recent.length; i++) {
              var item = recent[i];
              var row = doc.createElement('div');
              row.className = 'req-row';

              var mCell = doc.createElement('span');
              mCell.textContent = item.method;

              var sCell = doc.createElement('span');
              sCell.className = item.ok ? 'st-ok' : 'st-err';
              sCell.textContent = item.status > 0 ? String(item.status) : 'ERR';

              var dCell = doc.createElement('span');
              dCell.style.color = '#a1a1aa';
              dCell.textContent = item.durationMs + 'ms';

              var uCell = doc.createElement('span');
              uCell.className = 'url-cell';
              uCell.title = item.url;
              uCell.textContent = truncateUrl(item.url);

              row.appendChild(mCell);
              row.appendChild(sCell);
              row.appendChild(dCell);
              row.appendChild(uCell);
              reqList.appendChild(row);
            }
          }
        }

        state.hudUpdater = renderHud;
        targetParent.appendChild(hostEl);
        renderHud();
      }

      keydownHandler = function (e) {
        if (e && e.altKey && e.shiftKey && String(e.key).toLowerCase() === 'p') {
          hidden = !hidden;
          if (typeof state.hudUpdater === 'function') {
            state.hudUpdater();
          }
        }
      };

      if (typeof globalObj.addEventListener === 'function') {
        globalObj.addEventListener('keydown', keydownHandler);
      }

      if (doc.body) {
        createHudDom();
      } else if (typeof doc.addEventListener === 'function') {
        domContentLoadedHandler = function () {
          createHudDom();
        };
        doc.addEventListener('DOMContentLoaded', domContentLoadedHandler, {
          once: true,
        });
      }

      state.hudDestroy = function () {
        if (
          keydownHandler &&
          typeof globalObj.removeEventListener === 'function'
        ) {
          globalObj.removeEventListener('keydown', keydownHandler);
        }
        if (
          domContentLoadedHandler &&
          typeof doc.removeEventListener === 'function'
        ) {
          doc.removeEventListener('DOMContentLoaded', domContentLoadedHandler);
        }
        if (hostEl && hostEl.parentNode) {
          hostEl.parentNode.removeChild(hostEl);
        }
        hostEl = null;
      };
    }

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

  return {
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
});
