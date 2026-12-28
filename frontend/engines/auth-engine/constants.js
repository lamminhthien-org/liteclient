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

function getAuthTypeMeta(typeId) {
  return AUTH_TYPE_MAP.get(typeId) || AUTH_TYPE_MAP.get("noauth");
}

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

export { AUTH_TYPES, AUTH_TYPE_MAP, getAuthTypeMeta, createEmptyAuthState, extractParamsFromRaw };
