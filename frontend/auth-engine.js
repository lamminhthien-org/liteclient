/**
 * @fileoverview Authorization engine supporting Postman V2.1/V3 auth parsing,
 * inheritance resolution, serialization, and runtime request signing (Bearer,
 * Basic, API Key, OAuth 2.0, and HMAC-signed JWT).
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.AuthEngine`).
 *
 * @example
 * const AuthEngine = require("./auth-engine.js");
 * const auth = AuthEngine.parsePostmanAuth({
 *   type: "bearer",
 *   bearer: [{ key: "token", value: "{{authToken}}" }],
 * });
 * const result = await AuthEngine.applyAuthToRequest({
 *   url: "https://api.example.com/items",
 *   headers: {},
 *   auth,
 *   vars: { authToken: "secret-token" },
 *   interpolate: (s, v) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? ""),
 * });
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.AuthEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  /**
   * Registry of all supported authentication scheme definitions and their UI field schemas.
   * @type {Array<{id: string, label: string, group: string, requestOnly?: boolean, icon: string, description: string, fields: Array<object>}>}
   */
  const AUTH_TYPES = [
    {
      id: "inherit",
      label: "Inherit auth from parent",
      group: "inherit",
      requestOnly: true,
      icon: "inherit",
      description: "This request is using the authorization helper from its parent collection.",
      fields: [],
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
            { value: "query", label: "Query Params" },
          ],
        },
      ],
    },
    {
      id: "basic",
      label: "Basic Auth",
      group: "standard",
      icon: "basic",
      description: "Encode username and password in Base64 and send in the Authorization header.",
      fields: [
        { key: "username", label: "Username", type: "text", placeholder: "{{username}}" },
        { key: "password", label: "Password", type: "password", placeholder: "{{password}}" },
      ],
    },
    {
      id: "bearer",
      label: "Bearer Token",
      group: "standard",
      icon: "bearer",
      description: "Send a bearer token in the Authorization header as Bearer <token>.",
      fields: [
        { key: "token", label: "Token", type: "password", placeholder: "{{authToken}}" },
      ],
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
            { value: "SHA-256-sess", label: "SHA-256-sess" },
          ],
        },
        { key: "qop", label: "qop", type: "text", placeholder: "auth" },
        { key: "nc", label: "Nonce Count", type: "text", placeholder: "00000001" },
        { key: "cnonce", label: "Client Nonce", type: "text", placeholder: "Client Nonce" },
        { key: "opaque", label: "Opaque", type: "text", placeholder: "Opaque" },
      ],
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
            { value: "sha1", label: "sha1" },
          ],
        },
      ],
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
            { value: "query", label: "Query Param" },
          ],
        },
        {
          key: "algorithm",
          label: "Algorithm",
          type: "select",
          defaultValue: "HS256",
          options: [
            { value: "HS256", label: "HS256" },
            { value: "HS384", label: "HS384" },
            { value: "HS512", label: "HS512" },
          ],
        },
        { key: "secret", label: "Secret", type: "password", placeholder: "{{jwtSecret}}" },
        { key: "payload", label: "Payload (JSON)", type: "textarea", placeholder: '{"sub": "1234567890", "name": "John Doe"}' },
        { key: "headerPrefix", label: "Request Header Prefix", type: "text", defaultValue: "Bearer", placeholder: "Bearer" },
        { key: "queryParamKey", label: "Query Param Key", type: "text", defaultValue: "token", placeholder: "token" },
      ],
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
            { value: "PLAINTEXT", label: "PLAINTEXT" },
          ],
        },
      ],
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
            { value: "query", label: "Request URL" },
          ],
        },
      ],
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
        { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "Client Secret" },
      ],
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
        { key: "privateKey", label: "Private Key", type: "textarea", placeholder: "-----BEGIN PRIVATE KEY-----" },
      ],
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
        { key: "sessionToken", label: "Session Token", type: "password", placeholder: "Optional session token" },
      ],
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
        { key: "workstation", label: "Workstation", type: "text", placeholder: "Workstation" },
      ],
    },
    {
      id: "noauth",
      label: "No Auth",
      group: "none",
      icon: "noauth",
      description: "This request does not use any authorization.",
      fields: [],
    },
  ];

  const AUTH_TYPE_MAP = new Map(AUTH_TYPES.map((t) => [t.id, t]));

  /**
   * Look up metadata and field definitions for an authentication type ID.
   * Falls back to the `"noauth"` definition if `typeId` is unknown.
   *
   * @param {string} typeId - Auth type identifier (e.g. `"bearer"`, `"basic"`, `"jwt"`).
   * @returns {object} Auth type metadata descriptor from {@link AUTH_TYPES}.
   * @example
   * const meta = AuthEngine.getAuthTypeMeta("bearer");
   */
  function getAuthTypeMeta(typeId) {
    return AUTH_TYPE_MAP.get(typeId) || AUTH_TYPE_MAP.get("noauth");
  }

  /**
   * Create a blank normalized auth state object.
   *
   * @param {string} [defaultType="inherit"] - Initial auth type (`"inherit"` for requests, `"noauth"` for collections).
   * @returns {{type: string, config: Record<string, string>}} Normalized empty auth state.
   * @example
   * const reqAuth = AuthEngine.createEmptyAuthState("inherit");
   */
  function createEmptyAuthState(defaultType = "inherit") {
    return {
      type: AUTH_TYPE_MAP.has(defaultType) ? defaultType : "noauth",
      config: {},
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

  /**
   * Parse a Postman V2.1 or V3 auth object into a normalized `{ type, config }` state.
   * If `rawAuth` is null/undefined or has no type, returns an empty state with `defaultType`.
   *
   * @param {object|null|undefined} rawAuth - Raw Postman auth object.
   * @param {string} [defaultType="inherit"] - Fallback type when `rawAuth` is absent (`"inherit"` for requests, `"noauth"` for collections).
   * @returns {{type: string, config: Record<string, string>}} Normalized auth state with field defaults applied.
   * @example
   * const state = AuthEngine.parsePostmanAuth({
   *   type: "apikey",
   *   credentials: { key: "X-API-Key", value: "123" },
   * });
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
   * Serialize a normalized `{ type, config }` auth state back to a Postman-compatible auth object.
   * Returns `null` when `authState` is missing or set to `"inherit"`.
   *
   * @param {{type?: string, config?: Record<string, string>}|null|undefined} authState - Normalized auth state.
   * @returns {object|null} Postman-compatible auth object, or `null` for inherited auth.
   * @example
   * const raw = AuthEngine.serializePostmanAuth({ type: "bearer", config: { token: "abc" } });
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
   * Resolve the effective auth configuration for a request, following `"inherit"` to its parent collection auth.
   *
   * @param {{type?: string, config?: Record<string, string>}|null|undefined} requestAuth - Request-level auth state.
   * @param {{type?: string, config?: Record<string, string>}|null|undefined} collectionAuth - Parent collection-level auth state.
   * @returns {{type: string, config: Record<string, string>, inherited: boolean}} Resolved auth configuration.
   * @example
   * const effective = AuthEngine.resolveEffectiveAuth({ type: "inherit", config: {} }, colAuth);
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

  /**
   * Check whether a request has an active (non-`"noauth"` / non-`"inherit"`) auth scheme after inheritance resolution.
   *
   * @param {{type?: string, config?: Record<string, string>}|null|undefined} requestAuth - Request-level auth state.
   * @param {{type?: string, config?: Record<string, string>}|null|undefined} collectionAuth - Parent collection-level auth state.
   * @returns {boolean} `true` if an active authorization scheme will be applied.
   */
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

  /**
   * Sign a JSON Web Token (JWT) using Web Crypto HMAC (`HS256`, `HS384`, or `HS512`).
   * Non-JSON `payloadStr` values are wrapped as `{ data: payloadStr }`.
   *
   * @param {string} algorithm - HMAC algorithm (`"HS256"`, `"HS384"`, or `"HS512"`). Defaults to `"HS256"`.
   * @param {string} secret - Shared HMAC secret key.
   * @param {string} [payloadStr] - JSON string representing the JWT claims payload.
   * @returns {Promise<string>} Compact JWS string (`header.payload.signature`).
   * @throws {Error} If the Web Crypto API (`crypto.subtle`) is unavailable.
   * @example
   * const jwt = await AuthEngine.signJwtHmac("HS256", "my-secret", '{"sub":"42"}');
   */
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
   * Apply the resolved authorization scheme to a request's URL and headers.
   * Existing user-supplied headers (matched case-insensitively) are never overwritten.
   *
   * @param {object} options - Request and auth inputs.
   * @param {string} options.url - Target request URL.
   * @param {Record<string, string>} [options.headers={}] - Existing request headers map.
   * @param {{type?: string, config?: Record<string, string>}|null} [options.auth] - Request-level auth state.
   * @param {{type?: string, config?: Record<string, string>}|null} [options.collectionAuth=null] - Parent collection auth state.
   * @param {Record<string, string>} [options.vars={}] - Variables map passed to `interpolate`.
   * @param {((template: string, vars: Record<string, string>) => string)|null} [options.interpolate=null] - Optional variable interpolation function.
   * @returns {Promise<{url: string, headers: Record<string, string>, notes: string[], appliedType: string, inherited?: boolean}>} Updated request URL, headers, notes, and applied auth type.
   * @example
   * const res = await AuthEngine.applyAuthToRequest({
   *   url: "https://api.example.com/v1/users",
   *   headers: {},
   *   auth: { type: "bearer", config: { token: "my-token" } },
   * });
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

  return {
    AUTH_TYPES,
    getAuthTypeMeta,
    createEmptyAuthState,
    parsePostmanAuth,
    serializePostmanAuth,
    resolveEffectiveAuth,
    hasActiveAuth,
    applyAuthToRequest,
    signJwtHmac,
  };
});
