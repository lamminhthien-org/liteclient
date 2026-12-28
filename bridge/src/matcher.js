import { POSTMAN_DOMAINS, AUTH_EXACT_HOSTS, DEFAULT_CONFIG } from "./constants.js";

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
 * Returns true if hostname refers to localhost, loopback, link-local,
 * RFC 1918 private LAN, CGNAT, or local/internal DNS suffixes.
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
 * Returns true if hostname belongs to Postman's own infrastructure or
 * SSO/auth providers that must never be proxied.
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
 * Resolve a string, URL, or Request-like input into an absolute URL string.
 * Returns null if resolution fails.
 */
function resolveRequestUrl(urlInput, baseHref) {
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
    var parsed = baseHref ? new URL(raw, baseHref) : new URL(raw);
    return parsed.href;
  } catch (_) {
    return null;
  }
}

/**
 * Decide whether a given URL should be routed through the Rust proxy.
 */
function shouldProxyUrl(urlString, config, baseHref) {
  var effectiveConfig = config || DEFAULT_CONFIG;
  if (effectiveConfig.mode === 'disabled') {
    return false;
  }

  var resolved = resolveRequestUrl(urlString, baseHref);
  if (!resolved) {
    return false;
  }

  var parsed;
  try {
    parsed = new URL(resolved);
  } catch (_) {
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

export {
  normalizeHostname,
  parseIpv4,
  isLocalOrPrivateIpv4Octets,
  parseIpv6Groups,
  isLocalOrPrivateHost,
  isPostmanOrAuthHost,
  matchesHostPattern,
  matchesHostList,
  resolveRequestUrl,
  shouldProxyUrl,
};
