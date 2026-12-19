import test from "node:test";
import assert from "node:assert/strict";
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
