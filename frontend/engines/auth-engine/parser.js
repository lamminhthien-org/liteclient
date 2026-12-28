import { AUTH_TYPE_MAP, getAuthTypeMeta, createEmptyAuthState, extractParamsFromRaw } from "./constants.js";

/**
 * Parses Postman V2.1 or V3 auth objects into normalized { type, config }.
 * If rawAuth is null/undefined, returns defaultType ("inherit" for requests, "noauth" for collections).
 */
function parsePostmanAuth(rawAuth, defaultType = "inherit") {
  if (!rawAuth || typeof rawAuth !== "object") {
    return createEmptyAuthState(defaultType);
  }

  const rawType = String(rawAuth.type || "").trim().toLowerCase();
  if (!rawType) {
    return createEmptyAuthState(defaultType);
  }

  const type = AUTH_TYPE_MAP.has(rawType) ? rawType : "noauth";
  if (type === "noauth" || type === "inherit") {
    return { type, config: {} };
  }

  // Postman V2.1 stores fields under rawAuth[type] (array of {key, value} or object).
  // Postman V3 may store fields under rawAuth.credentials, rawAuth[type], or flat on rawAuth.
  let config = {};
  if (rawAuth[type] !== undefined) {
    config = extractParamsFromRaw(rawAuth[type]);
  } else if (rawAuth.credentials !== undefined) {
    config = extractParamsFromRaw(rawAuth.credentials);
  } else if (rawAuth.config !== undefined) {
    config = extractParamsFromRaw(rawAuth.config);
  } else {
    config = extractParamsFromRaw(rawAuth);
  }

  // Apply field defaults where missing
  const meta = getAuthTypeMeta(type);
  for (const f of meta.fields) {
    if (config[f.key] === undefined && f.defaultValue !== undefined) {
      config[f.key] = f.defaultValue;
    }
  }

  return { type, config };
}

/**
 * Serializes normalized { type, config } to Postman-compatible auth object (or null for inherit).
 */
function serializePostmanAuth(authState) {
  if (!authState || !authState.type || authState.type === "inherit") {
    return null;
  }
  if (authState.type === "noauth") {
    return { type: "noauth" };
  }
  const meta = getAuthTypeMeta(authState.type);
  const entries = {};
  for (const f of meta.fields) {
    const val = authState.config?.[f.key];
    if (val !== undefined && val !== "") {
      entries[f.key] = val;
    }
  }
  return {
    type: authState.type,
    [authState.type]: entries,
  };
}

/**
 * Resolves effective auth for a request, following "inherit" to parent collection auth.
 */
function resolveEffectiveAuth(requestAuth, collectionAuth) {
  const req = requestAuth && requestAuth.type ? requestAuth : createEmptyAuthState("inherit");
  if (req.type === "inherit") {
    const col = collectionAuth && collectionAuth.type && collectionAuth.type !== "inherit"
      ? collectionAuth
      : createEmptyAuthState("noauth");
    return {
      type: col.type,
      config: { ...(col.config || {}) },
      inherited: true,
    };
  }
  return {
    type: req.type,
    config: { ...(req.config || {}) },
    inherited: false,
  };
}

function hasActiveAuth(requestAuth, collectionAuth) {
  const resolved = resolveEffectiveAuth(requestAuth, collectionAuth);
  return resolved.type !== "noauth" && resolved.type !== "inherit";
}

function encodeBase64Utf8(str) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64UrlEncodeBytes(bytes) {
  let b64;
  if (typeof Buffer !== "undefined") {
    b64 = Buffer.from(bytes).toString("base64");
  } else {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    b64 = btoa(binary);
  }
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeStr(str) {
  return base64UrlEncodeBytes(new TextEncoder().encode(str));
}

async function signJwtHmac(algorithm, secret, payloadStr) {
  const alg = ["HS256", "HS384", "HS512"].includes(algorithm) ? algorithm : "HS256";
  const hashName = alg === "HS384" ? "SHA-384" : alg === "HS512" ? "SHA-512" : "SHA-256";
  let payloadObj = {};
  if (payloadStr && payloadStr.trim()) {
    try {
      payloadObj = JSON.parse(payloadStr);
    } catch {
      payloadObj = { data: payloadStr };
    }
  }
  const headerB64 = base64UrlEncodeStr(JSON.stringify({ alg, typ: "JWT" }));
  const payloadB64 = base64UrlEncodeStr(JSON.stringify(payloadObj));
  const signingInput = `${headerB64}.${payloadB64}`;

  const subtle = typeof crypto !== "undefined" && crypto.subtle ? crypto.subtle : null;
  if (!subtle) {
    throw new Error("Web Crypto API not available for JWT signing");
  }
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret || ""),
    { name: "HMAC", hash: { name: hashName } },
    false,
    ["sign"]
  );
  const sig = await subtle.sign("HMAC", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

function appendQueryParam(url, key, value) {
  if (!key) return url;
  const encoded = `${encodeURIComponent(key)}=${encodeURIComponent(value ?? "")}`;
  const hashIdx = url.indexOf("#");
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : "";
  const sep = base.includes("?") ? (base.endsWith("?") || base.endsWith("&") ? "" : "&") : "?";
  return `${base}${sep}${encoded}${hash}`;
}

function hasHeaderCaseInsensitive(headersObj, headerName) {
  const target = headerName.toLowerCase();
  return Object.keys(headersObj || {}).some((k) => k.toLowerCase() === target);
}

/**
 * Applies resolved auth to request URL and headers (does not overwrite explicit user headers).
 * Returns { url, headers, notes }.
 */
async function applyAuthToRequest({
  url,
  headers = {},
  auth,
  collectionAuth = null,
  vars = {},
  interpolate = null,
}) {
  const resolved = resolveEffectiveAuth(auth, collectionAuth);
  const nextHeaders = { ...headers };
  let nextUrl = String(url || "");
  const notes = [];

  if (resolved.type === "noauth" || resolved.type === "inherit") {
    return { url: nextUrl, headers: nextHeaders, notes, appliedType: "noauth" };
  }

  const interp = (val) => {
    const s = String(val ?? "");
    return interpolate ? interpolate(s, vars) : s;
  };

  const cfg = resolved.config || {};

  if (resolved.type === "bearer") {
    const token = interp(cfg.token || "").trim();
    if (token && !hasHeaderCaseInsensitive(nextHeaders, "authorization")) {
      nextHeaders["Authorization"] = `Bearer ${token}`;
    }
  } else if (resolved.type === "basic") {
    const user = interp(cfg.username || "");
    const pass = interp(cfg.password || "");
    if ((user || pass) && !hasHeaderCaseInsensitive(nextHeaders, "authorization")) {
      nextHeaders["Authorization"] = `Basic ${encodeBase64Utf8(`${user}:${pass}`)}`;
    }
  } else if (resolved.type === "apikey") {
    const key = interp(cfg.key || "").trim();
    const value = interp(cfg.value || "");
    const addTo = (cfg.in || "header").toLowerCase();
    if (key) {
      if (addTo === "query") {
        nextUrl = appendQueryParam(nextUrl, key, value);
      } else if (!hasHeaderCaseInsensitive(nextHeaders, key)) {
        nextHeaders[key] = value;
      }
    }
  } else if (resolved.type === "oauth2") {
    const token = interp(cfg.accessToken || "").trim();
    const prefix = interp(cfg.headerPrefix || "Bearer").trim();
    const addTo = (cfg.addTokenTo || "header").toLowerCase();
    if (token) {
      if (addTo === "query") {
        nextUrl = appendQueryParam(nextUrl, "access_token", token);
      } else if (!hasHeaderCaseInsensitive(nextHeaders, "authorization")) {
        nextHeaders["Authorization"] = prefix ? `${prefix} ${token}` : token;
      }
    }
  } else if (resolved.type === "jwt") {
    const alg = cfg.algorithm || "HS256";
    const secret = interp(cfg.secret || "");
    const payload = interp(cfg.payload || "{}");
    const addTo = (cfg.addTokenTo || "header").toLowerCase();
    const prefix = interp(cfg.headerPrefix || "Bearer").trim();
    const queryKey = interp(cfg.queryParamKey || "token").trim() || "token";
    try {
      const jwtToken = await signJwtHmac(alg, secret, payload);
      if (addTo === "query") {
        nextUrl = appendQueryParam(nextUrl, queryKey, jwtToken);
      } else if (!hasHeaderCaseInsensitive(nextHeaders, "authorization")) {
        nextHeaders["Authorization"] = prefix ? `${prefix} ${jwtToken}` : jwtToken;
      }
    } catch (err) {
      notes.push(`JWT signing failed: ${err.message}`);
    }
  } else {
    const meta = getAuthTypeMeta(resolved.type);
    notes.push(`${meta.label} credentials saved; automatic request signing for ${meta.label} is not yet implemented.`);
  }

  return {
    url: nextUrl,
    headers: nextHeaders,
    notes,
    appliedType: resolved.type,
    inherited: resolved.inherited,
  };
}

export { parsePostmanAuth, serializePostmanAuth, resolveEffectiveAuth, hasActiveAuth, encodeBase64Utf8, base64UrlEncodeBytes, base64UrlEncodeStr, signJwtHmac, appendQueryParam, hasHeaderCaseInsensitive, applyAuthToRequest };
