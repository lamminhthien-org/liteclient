/* Generated from frontend/engines/auth-engine/ — run `npm run build:engines` to rebuild. */
((root) => {
var __EngineExport = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // frontend/engines/auth-engine/index.js
  var index_exports = {};
  __export(index_exports, {
    AUTH_TYPES: () => AUTH_TYPES,
    applyAuthToRequest: () => applyAuthToRequest,
    createEmptyAuthState: () => createEmptyAuthState,
    getAuthTypeMeta: () => getAuthTypeMeta,
    hasActiveAuth: () => hasActiveAuth,
    parsePostmanAuth: () => parsePostmanAuth,
    resolveEffectiveAuth: () => resolveEffectiveAuth,
    serializePostmanAuth: () => serializePostmanAuth,
    signJwtHmac: () => signJwtHmac
  });

  // frontend/engines/auth-engine/constants.js
  var AUTH_TYPES = [
    {
      id: "inherit",
      label: "Inherit auth from parent",
      group: "inherit",
      requestOnly: true,
      icon: "inherit",
      description: "This request is using the authorization helper from its parent collection.",
      fields: []
    },
    {
      id: "apikey",
      label: "API Key",
      group: "standard",
      icon: "key",
      description: "Send an API key as a request header or query parameter.",
      fields: [
        { key: "key", label: "Key", type: "text", placeholder: "X-API-Key" },
        { key: "value", label: "Value", type: "password", placeholder: "{{apiKey}}" },
        {
          key: "in",
          label: "Add to",
          type: "select",
          defaultValue: "header",
          options: [
            { value: "header", label: "Header" },
            { value: "query", label: "Query Params" }
          ]
        }
      ]
    },
    {
      id: "basic",
      label: "Basic Auth",
      group: "standard",
      icon: "basic",
      description: "Encode username and password in Base64 and send in the Authorization header.",
      fields: [
        { key: "username", label: "Username", type: "text", placeholder: "{{username}}" },
        { key: "password", label: "Password", type: "password", placeholder: "{{password}}" }
      ]
    },
    {
      id: "bearer",
      label: "Bearer Token",
      group: "standard",
      icon: "bearer",
      description: "Send a bearer token in the Authorization header as Bearer <token>.",
      fields: [
        { key: "token", label: "Token", type: "password", placeholder: "{{authToken}}" }
      ]
    },
    {
      id: "digest",
      label: "Digest Auth",
      group: "standard",
      icon: "lock",
      description: "Digest access authentication parameters.",
      fields: [
        { key: "username", label: "Username", type: "text", placeholder: "Username" },
        { key: "password", label: "Password", type: "password", placeholder: "Password" },
        { key: "realm", label: "Realm", type: "text", placeholder: "Realm" },
        { key: "nonce", label: "Nonce", type: "text", placeholder: "Nonce" },
        {
          key: "algorithm",
          label: "Algorithm",
          type: "select",
          defaultValue: "MD5",
          options: [
            { value: "MD5", label: "MD5" },
            { value: "MD5-sess", label: "MD5-sess" },
            { value: "SHA-256", label: "SHA-256" },
            { value: "SHA-256-sess", label: "SHA-256-sess" }
          ]
        },
        { key: "qop", label: "qop", type: "text", placeholder: "auth" },
        { key: "nc", label: "Nonce Count", type: "text", placeholder: "00000001" },
        { key: "cnonce", label: "Client Nonce", type: "text", placeholder: "Client Nonce" },
        { key: "opaque", label: "Opaque", type: "text", placeholder: "Opaque" }
      ]
    },
    {
      id: "hawk",
      label: "Hawk Authentication",
      group: "standard",
      icon: "hawk",
      description: "Hawk HTTP authentication scheme parameters.",
      fields: [
        { key: "authId", label: "Hawk Auth ID", type: "text", placeholder: "Hawk Auth ID" },
        { key: "authKey", label: "Hawk Auth Key", type: "password", placeholder: "Hawk Auth Key" },
        {
          key: "algorithm",
          label: "Algorithm",
          type: "select",
          defaultValue: "sha256",
          options: [
            { value: "sha256", label: "sha256" },
            { value: "sha1", label: "sha1" }
          ]
        }
      ]
    },
    {
      id: "jwt",
      label: "JWT Bearer",
      group: "standard",
      icon: "jwt",
      description: "Generate and attach a signed JSON Web Token (HS256 / HS384 / HS512).",
      fields: [
        {
          key: "addTokenTo",
          label: "Add JWT token to",
          type: "select",
          defaultValue: "header",
          options: [
            { value: "header", label: "Request Header" },
            { value: "query", label: "Query Param" }
          ]
        },
        {
          key: "algorithm",
          label: "Algorithm",
          type: "select",
          defaultValue: "HS256",
          options: [
            { value: "HS256", label: "HS256" },
            { value: "HS384", label: "HS384" },
            { value: "HS512", label: "HS512" }
          ]
        },
        { key: "secret", label: "Secret", type: "password", placeholder: "{{jwtSecret}}" },
        { key: "payload", label: "Payload (JSON)", type: "textarea", placeholder: '{"sub": "1234567890", "name": "John Doe"}' },
        { key: "headerPrefix", label: "Request Header Prefix", type: "text", defaultValue: "Bearer", placeholder: "Bearer" },
        { key: "queryParamKey", label: "Query Param Key", type: "text", defaultValue: "token", placeholder: "token" }
      ]
    },
    {
      id: "oauth1",
      label: "OAuth 1.0",
      group: "standard",
      icon: "oauth1",
      description: "OAuth 1.0 credentials and signature settings.",
      fields: [
        { key: "consumerKey", label: "Consumer Key", type: "text", placeholder: "Consumer Key" },
        { key: "consumerSecret", label: "Consumer Secret", type: "password", placeholder: "Consumer Secret" },
        { key: "token", label: "Access Token", type: "password", placeholder: "Access Token" },
        { key: "tokenSecret", label: "Token Secret", type: "password", placeholder: "Token Secret" },
        {
          key: "signatureMethod",
          label: "Signature Method",
          type: "select",
          defaultValue: "HMAC-SHA1",
          options: [
            { value: "HMAC-SHA1", label: "HMAC-SHA1" },
            { value: "HMAC-SHA256", label: "HMAC-SHA256" },
            { value: "PLAINTEXT", label: "PLAINTEXT" }
          ]
        }
      ]
    },
    {
      id: "oauth2",
      label: "OAuth 2.0",
      group: "standard",
      icon: "oauth2",
      description: "Send an OAuth 2.0 access token in the request header or URL.",
      fields: [
        { key: "accessToken", label: "Token", type: "password", placeholder: "{{accessToken}}" },
        { key: "headerPrefix", label: "Header Prefix", type: "text", defaultValue: "Bearer", placeholder: "Bearer" },
        {
          key: "addTokenTo",
          label: "Add authorization data to",
          type: "select",
          defaultValue: "header",
          options: [
            { value: "header", label: "Request Headers" },
            { value: "query", label: "Request URL" }
          ]
        }
      ]
    },
    {
      id: "edgegrid",
      label: "Akamai EdgeGrid",
      group: "vendor",
      icon: "edgegrid",
      description: "Akamai EdgeGrid authentication credentials.",
      fields: [
        { key: "accessToken", label: "Access Token", type: "password", placeholder: "Access Token" },
        { key: "clientToken", label: "Client Token", type: "text", placeholder: "Client Token" },
        { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "Client Secret" }
      ]
    },
    {
      id: "asap",
      label: "ASAP (Atlassian)",
      group: "vendor",
      icon: "asap",
      description: "Atlassian Service-to-Service Authentication Protocol parameters.",
      fields: [
        { key: "iss", label: "Issuer (iss)", type: "text", placeholder: "Issuer" },
        { key: "kid", label: "Key ID (kid)", type: "text", placeholder: "Key ID" },
        { key: "aud", label: "Audience (aud)", type: "text", placeholder: "Audience" },
        { key: "privateKey", label: "Private Key", type: "textarea", placeholder: "-----BEGIN PRIVATE KEY-----" }
      ]
    },
    {
      id: "awsv4",
      label: "AWS Signature",
      group: "vendor",
      icon: "aws",
      description: "AWS Signature Version 4 credentials.",
      fields: [
        { key: "accessKey", label: "AccessKey", type: "text", placeholder: "{{awsAccessKey}}" },
        { key: "secretKey", label: "SecretKey", type: "password", placeholder: "{{awsSecretKey}}" },
        { key: "region", label: "AWS Region", type: "text", placeholder: "us-east-1" },
        { key: "service", label: "Service Name", type: "text", placeholder: "execute-api" },
        { key: "sessionToken", label: "Session Token", type: "password", placeholder: "Optional session token" }
      ]
    },
    {
      id: "ntlm",
      label: "NTLM Authentication",
      group: "vendor",
      icon: "ntlm",
      description: "Windows NTLM authentication credentials.",
      fields: [
        { key: "username", label: "Username", type: "text", placeholder: "Username" },
        { key: "password", label: "Password", type: "password", placeholder: "Password" },
        { key: "domain", label: "Domain", type: "text", placeholder: "Domain" },
        { key: "workstation", label: "Workstation", type: "text", placeholder: "Workstation" }
      ]
    },
    {
      id: "noauth",
      label: "No Auth",
      group: "none",
      icon: "noauth",
      description: "This request does not use any authorization.",
      fields: []
    }
  ];
  var AUTH_TYPE_MAP = new Map(AUTH_TYPES.map((t) => [t.id, t]));
  function getAuthTypeMeta(typeId) {
    return AUTH_TYPE_MAP.get(typeId) || AUTH_TYPE_MAP.get("noauth");
  }
  function createEmptyAuthState(defaultType = "inherit") {
    return {
      type: AUTH_TYPE_MAP.has(defaultType) ? defaultType : "noauth",
      config: {}
    };
  }
  function extractParamsFromRaw(rawSection) {
    const out = {};
    if (!rawSection) return out;
    if (Array.isArray(rawSection)) {
      for (const entry of rawSection) {
        if (!entry || !entry.key) continue;
        out[entry.key] = entry.value == null ? "" : String(entry.value);
      }
      return out;
    }
    if (typeof rawSection === "object") {
      for (const [k, v] of Object.entries(rawSection)) {
        if (k === "type") continue;
        out[k] = v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);
      }
    }
    return out;
  }

  // frontend/engines/auth-engine/parser.js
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
    let config = {};
    if (rawAuth[type] !== void 0) {
      config = extractParamsFromRaw(rawAuth[type]);
    } else if (rawAuth.credentials !== void 0) {
      config = extractParamsFromRaw(rawAuth.credentials);
    } else if (rawAuth.config !== void 0) {
      config = extractParamsFromRaw(rawAuth.config);
    } else {
      config = extractParamsFromRaw(rawAuth);
    }
    const meta = getAuthTypeMeta(type);
    for (const f of meta.fields) {
      if (config[f.key] === void 0 && f.defaultValue !== void 0) {
        config[f.key] = f.defaultValue;
      }
    }
    return { type, config };
  }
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
      if (val !== void 0 && val !== "") {
        entries[f.key] = val;
      }
    }
    return {
      type: authState.type,
      [authState.type]: entries
    };
  }
  function resolveEffectiveAuth(requestAuth, collectionAuth) {
    const req = requestAuth && requestAuth.type ? requestAuth : createEmptyAuthState("inherit");
    if (req.type === "inherit") {
      const col = collectionAuth && collectionAuth.type && collectionAuth.type !== "inherit" ? collectionAuth : createEmptyAuthState("noauth");
      return {
        type: col.type,
        config: { ...col.config || {} },
        inherited: true
      };
    }
    return {
      type: req.type,
      config: { ...req.config || {} },
      inherited: false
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
    const sep = base.includes("?") ? base.endsWith("?") || base.endsWith("&") ? "" : "&" : "?";
    return `${base}${sep}${encoded}${hash}`;
  }
  function hasHeaderCaseInsensitive(headersObj, headerName) {
    const target = headerName.toLowerCase();
    return Object.keys(headersObj || {}).some((k) => k.toLowerCase() === target);
  }
  async function applyAuthToRequest({
    url,
    headers = {},
    auth,
    collectionAuth = null,
    vars = {},
    interpolate = null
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
      inherited: resolved.inherited
    };
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.AuthEngine = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
