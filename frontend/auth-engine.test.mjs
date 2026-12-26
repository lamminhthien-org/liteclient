import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import authEngine from "./auth-engine.js";
import scriptsEngine from "./scripts-engine.js";

test("parsePostmanAuth parses V2.1 array format and V3 object format", () => {
  const v21 = authEngine.parsePostmanAuth({
    type: "bearer",
    bearer: [{ key: "token", value: "{{myToken}}", type: "string" }],
  });
  assert.equal(v21.type, "bearer");
  assert.equal(v21.config.token, "{{myToken}}");

  const v3 = authEngine.parsePostmanAuth({
    type: "apikey",
    credentials: { key: "X-API-Key", value: "secret-123", in: "header" },
  });
  assert.equal(v3.type, "apikey");
  assert.equal(v3.config.key, "X-API-Key");
  assert.equal(v3.config.value, "secret-123");
  assert.equal(v3.config.in, "header");

  const emptyReq = authEngine.parsePostmanAuth(null, "inherit");
  assert.equal(emptyReq.type, "inherit");

  const emptyCol = authEngine.parsePostmanAuth(null, "noauth");
  assert.equal(emptyCol.type, "noauth");
});

test("resolveEffectiveAuth inherits collection auth when request auth is inherit", () => {
  const colAuth = { type: "bearer", config: { token: "col-token" } };
  const reqInherit = { type: "inherit", config: {} };

  const resolved = authEngine.resolveEffectiveAuth(reqInherit, colAuth);
  assert.equal(resolved.type, "bearer");
  assert.equal(resolved.config.token, "col-token");
  assert.equal(resolved.inherited, true);
  assert.equal(authEngine.hasActiveAuth(reqInherit, colAuth), true);

  const reqNoAuth = { type: "noauth", config: {} };
  const resolvedOverride = authEngine.resolveEffectiveAuth(reqNoAuth, colAuth);
  assert.equal(resolvedOverride.type, "noauth");
  assert.equal(resolvedOverride.inherited, false);
  assert.equal(authEngine.hasActiveAuth(reqNoAuth, colAuth), false);
});

test("applyAuthToRequest applies Bearer, Basic, API Key (header & query), OAuth 2.0, and JWT", async () => {
  const vars = { tok: "abc123", user: "ada", pass: "secret", keyVal: "k-999", jwtSec: "my-secret" };
  const interp = scriptsEngine.interpolateVariables;

  // Bearer (inherited from collection)
  const bearerRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items",
    headers: {},
    auth: { type: "inherit", config: {} },
    collectionAuth: { type: "bearer", config: { token: "{{tok}}" } },
    vars,
    interpolate: interp,
  });
  assert.equal(bearerRes.headers.Authorization, "Bearer abc123");
  assert.equal(bearerRes.inherited, true);

  // Explicit Authorization header is not overwritten
  const explicitRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items",
    headers: { authorization: "Custom override" },
    auth: { type: "bearer", config: { token: "{{tok}}" } },
    vars,
    interpolate: interp,
  });
  assert.equal(explicitRes.headers.authorization, "Custom override");
  assert.equal(explicitRes.headers.Authorization, undefined);

  // Basic Auth
  const basicRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items",
    headers: {},
    auth: { type: "basic", config: { username: "{{user}}", password: "{{pass}}" } },
    vars,
    interpolate: interp,
  });
  assert.equal(basicRes.headers.Authorization, `Basic ${Buffer.from("ada:secret").toString("base64")}`);

  // API Key in query params
  const apiKeyQueryRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items?page=1",
    headers: {},
    auth: { type: "apikey", config: { key: "api_key", value: "{{keyVal}}", in: "query" } },
    vars,
    interpolate: interp,
  });
  assert.equal(apiKeyQueryRes.url, "https://api.example.com/v1/items?page=1&api_key=k-999");

  // OAuth 2.0 in header with custom prefix
  const oauth2Res = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items",
    headers: {},
    auth: { type: "oauth2", config: { accessToken: "{{tok}}", headerPrefix: "Token", addTokenTo: "header" } },
    vars,
    interpolate: interp,
  });
  assert.equal(oauth2Res.headers.Authorization, "Token abc123");

  // JWT Bearer (HS256)
  const jwtRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1/items",
    headers: {},
    auth: {
      type: "jwt",
      config: {
        algorithm: "HS256",
        secret: "{{jwtSec}}",
        payload: '{"sub":"42"}',
        headerPrefix: "Bearer",
        addTokenTo: "header",
      },
    },
    vars,
    interpolate: interp,
  });
  assert.match(jwtRes.headers.Authorization, /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
});

test("serializePostmanAuth round-trips cleanly", () => {
  assert.equal(authEngine.serializePostmanAuth({ type: "inherit", config: {} }), null);
  assert.deepEqual(authEngine.serializePostmanAuth({ type: "noauth", config: {} }), { type: "noauth" });
  const serialized = authEngine.serializePostmanAuth({
    type: "bearer",
    config: { token: "xyz" },
  });
  assert.deepEqual(serialized, { type: "bearer", bearer: { token: "xyz" } });
  const parsedBack = authEngine.parsePostmanAuth(serialized);
  assert.equal(parsedBack.type, "bearer");
  assert.equal(parsedBack.config.token, "xyz");
});

test("parsePostmanAuth covers edge cases: empty type, unknown type, config/flat formats, defaults, and non-string values", () => {
  assert.equal(authEngine.createEmptyAuthState("unknown-type").type, "noauth");
  assert.equal(authEngine.getAuthTypeMeta("unknown-type").id, "noauth");

  // Empty type string falls back to defaultType
  assert.equal(authEngine.parsePostmanAuth({ type: "   " }, "noauth").type, "noauth");

  // Unknown auth type falls back to noauth
  assert.equal(authEngine.parsePostmanAuth({ type: "custom-unknown" }).type, "noauth");

  // Explicit noauth and inherit
  assert.deepEqual(authEngine.parsePostmanAuth({ type: "noauth" }), { type: "noauth", config: {} });
  assert.deepEqual(authEngine.parsePostmanAuth({ type: "inherit" }), { type: "inherit", config: {} });

  // rawAuth.config format + defaultValue application
  const fromConfig = authEngine.parsePostmanAuth({
    type: "apikey",
    config: { key: "X-Key", value: null, extra: { nested: 1 } },
  });
  assert.equal(fromConfig.config.key, "X-Key");
  assert.equal(fromConfig.config.value, "");
  assert.equal(fromConfig.config.extra, '{"nested":1}');
  assert.equal(fromConfig.config.in, "header");

  // Flat rawAuth format (no nested section)
  const flat = authEngine.parsePostmanAuth({
    type: "basic",
    username: "alice",
    password: "pw",
  });
  assert.equal(flat.config.username, "alice");
  assert.equal(flat.config.password, "pw");
  assert.equal(flat.config.type, undefined);

  // Array format with missing keys and null values
  const arrEdge = authEngine.parsePostmanAuth({
    type: "basic",
    basic: [null, { value: "no-key" }, { key: "username", value: null }, { key: "password", value: 1234 }],
  });
  assert.equal(arrEdge.config.username, "");
  assert.equal(arrEdge.config.password, "1234");

  // Null / primitive section in rawAuth[type]
  const nullSection = authEngine.parsePostmanAuth({ type: "bearer", bearer: null });
  assert.deepEqual(nullSection.config, {});
  const primSection = authEngine.parsePostmanAuth({ type: "bearer", bearer: 42 });
  assert.deepEqual(primSection.config, {});

  // serializePostmanAuth with null or empty fields
  assert.equal(authEngine.serializePostmanAuth(null), null);
  assert.deepEqual(authEngine.serializePostmanAuth({ type: "basic", config: { username: "u", password: "" } }), {
    type: "basic",
    basic: { username: "u" },
  });
});

test("resolveEffectiveAuth and applyAuthToRequest cover noauth, apikey header, oauth2 query, jwt algorithms/query, and unsupported schemes", async () => {
  // Null requestAuth and null/inherit collectionAuth
  const emptyResolved = authEngine.resolveEffectiveAuth(null, { type: "inherit" });
  assert.equal(emptyResolved.type, "noauth");
  assert.equal(emptyResolved.inherited, true);

  // applyAuthToRequest with noauth
  const noAuthRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com",
    auth: { type: "noauth" },
  });
  assert.equal(noAuthRes.appliedType, "noauth");
  assert.deepEqual(noAuthRes.headers, {});

  // API Key in header (and case-insensitive non-overwrite)
  const apiKeyHeaderRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com",
    headers: {},
    auth: { type: "apikey", config: { key: "X-Api-Key", value: "v1", in: "header" } },
  });
  assert.equal(apiKeyHeaderRes.headers["X-Api-Key"], "v1");

  const apiKeyNoOverwrite = await authEngine.applyAuthToRequest({
    url: "https://api.example.com",
    headers: { "x-api-key": "existing" },
    auth: { type: "apikey", config: { key: "X-Api-Key", value: "v1", in: "header" } },
  });
  assert.equal(apiKeyNoOverwrite.headers["x-api-key"], "existing");
  assert.equal(apiKeyNoOverwrite.headers["X-Api-Key"], undefined);

  // API Key in query with hash fragment and trailing ? / &
  const queryWithHash = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1#section",
    auth: { type: "apikey", config: { key: "k", value: "v", in: "query" } },
  });
  assert.equal(queryWithHash.url, "https://api.example.com/v1?k=v#section");

  const queryTrailingQ = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1?",
    auth: { type: "apikey", config: { key: "k", value: "v", in: "query" } },
  });
  assert.equal(queryTrailingQ.url, "https://api.example.com/v1?k=v");

  // OAuth 2.0 in query and with empty headerPrefix
  const oauthQuery = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1?a=1&",
    auth: { type: "oauth2", config: { accessToken: "tok", addTokenTo: "query" } },
  });
  assert.equal(oauthQuery.url, "https://api.example.com/v1?a=1&access_token=tok");

  const oauthNoPrefix = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1",
    auth: { type: "oauth2", config: { accessToken: "tok", headerPrefix: "   ", addTokenTo: "header" } },
  });
  assert.equal(oauthNoPrefix.headers.Authorization, "tok");

  // JWT HS384, HS512, invalid algorithm fallback, non-JSON payload, query placement
  const jwt384 = await authEngine.signJwtHmac("HS384", "sec", "not-json");
  assert.equal(jwt384.split(".").length, 3);
  const jwt512 = await authEngine.signJwtHmac("HS512", "sec", "");
  assert.equal(jwt512.split(".").length, 3);
  const jwtFallback = await authEngine.signJwtHmac("RS256", "sec", '{"a":1}');
  assert.equal(jwtFallback.split(".").length, 3);

  const jwtQueryRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1",
    auth: {
      type: "jwt",
      config: { algorithm: "HS256", secret: "sec", payload: '{"id":1}', addTokenTo: "query", queryParamKey: "jwt" },
    },
  });
  assert.match(jwtQueryRes.url, /^https:\/\/api\.example\.com\/v1\?jwt=/);

  const jwtNoPrefixRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1",
    auth: {
      type: "jwt",
      config: { algorithm: "HS256", secret: "sec", payload: "{}", headerPrefix: "", addTokenTo: "header" },
    },
  });
  assert.equal(jwtNoPrefixRes.headers.Authorization.split(".").length, 3);

  // Unsupported / vendor auth scheme adds informational note
  const awsRes = await authEngine.applyAuthToRequest({
    url: "https://api.example.com/v1",
    auth: { type: "awsv4", config: { accessKey: "AKIA", secretKey: "SEC" } },
  });
  assert.equal(awsRes.notes.length, 1);
  assert.match(awsRes.notes[0], /AWS Signature/);
});

test("browser global export, non-Buffer base64 fallback, and missing Web Crypto error path", async () => {
  const filePath = fileURLToPath(new URL("./auth-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {
    TextEncoder,
    btoa,
    Uint8Array,
    Map,
    Object,
    Array,
    String,
    JSON,
    Error,
    encodeURIComponent,
    crypto: undefined,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.AuthEngine, "attaches AuthEngine to globalThis when module is absent");

  // Basic auth exercises non-Buffer encodeBase64Utf8 fallback
  const basicRes = await sandbox.AuthEngine.applyAuthToRequest({
    url: "https://api.example.com",
    auth: { type: "basic", config: { username: "ada", password: "secret" } },
  });
  assert.equal(basicRes.headers.Authorization, `Basic ${Buffer.from("ada:secret").toString("base64")}`);

  // JWT signing without crypto.subtle triggers error and records note in applyAuthToRequest
  const jwtFail = await sandbox.AuthEngine.applyAuthToRequest({
    url: "https://api.example.com",
    auth: { type: "jwt", config: { secret: "sec", payload: '{"sub":"1"}' } },
  });
  assert.equal(jwtFail.notes.length, 1);
  assert.match(jwtFail.notes[0], /Web Crypto API not available/);
});

test("browser non-Buffer base64UrlEncodeBytes works with Web Crypto", async () => {
  const filePath = fileURLToPath(new URL("./auth-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {
    TextEncoder,
    btoa,
    Uint8Array,
    Map,
    Object,
    Array,
    String,
    JSON,
    Error,
    encodeURIComponent,
    crypto,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  const token = await sandbox.AuthEngine.signJwtHmac("HS256", "secret", '{"sub":"1"}');
  assert.equal(token.split(".").length, 3);
});
