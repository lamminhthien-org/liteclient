import test from "node:test";
import assert from "node:assert/strict";
import ScriptsEngine from "./scripts-engine.js";

const { interpolateVariables, runScript, extractScriptsFromItem } = ScriptsEngine;

test("interpolateVariables resolves {{varName}} placeholders and preserves unknown keys", () => {
  const vars = {
    baseUrl: "http://127.0.0.1:4321",
    userId: 42,
    token: "abc-123",
  };

  assert.equal(
    interpolateVariables("{{baseUrl}}/users/{{ userId }}?keep={{missing}}", vars),
    "http://127.0.0.1:4321/users/42?keep={{missing}}"
  );
  assert.equal(interpolateVariables("Bearer {{token}}", vars), "Bearer abc-123");
  assert.equal(interpolateVariables(null, vars), null);
});

test("Auto-login workflow: After response extracts token and next request interpolates Authorization header", () => {
  const env = { baseUrl: "http://127.0.0.1:4321" };

  // Step 1: Login response triggers After response script
  const loginAfterScript = `
    const data = pm.response.json();
    pm.test("Login returns 200 and token", () => {
      pm.expect(pm.response.code).to.equal(200);
      pm.expect(data).to.have.property("token");
      pm.expect(data.token).to.be.a("string");
    });
    pm.environment.set("authToken", data.token);
    console.log("Saved auth token:", data.token);
  `;

  const loginResult = runScript(loginAfterScript, {
    vars: env,
    response: {
      code: 200,
      status: "OK",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "jwt-secret-xyz", user: { id: 1 } }),
    },
  });

  assert.equal(loginResult.ok, true);
  assert.equal(loginResult.error, null);
  assert.equal(loginResult.tests.length, 1);
  assert.equal(loginResult.tests[0].passed, true);
  assert.equal(loginResult.updatedVars.authToken, "jwt-secret-xyz");
  assert.deepEqual(loginResult.logs, ["Saved auth token: jwt-secret-xyz"]);

  // Step 2: Next request interpolates Authorization header using updated environment
  const nextAuthHeader = interpolateVariables("Bearer {{authToken}}", loginResult.updatedVars);
  const nextUrl = interpolateVariables("{{baseUrl}}/me", loginResult.updatedVars);
  assert.equal(nextAuthHeader, "Bearer jwt-secret-xyz");
  assert.equal(nextUrl, "http://127.0.0.1:4321/me");
});

test("Auto-generate payload workflow: Before request mutates pm.request.body, headers, and env vars", () => {
  const beforeScript = `
    const email = "ada." + pm.variables.get("runId") + "@example.com";
    pm.environment.set("lastEmail", email);
    pm.request.headers.add({ key: "X-Request-Source", value: "pre-script" });
    pm.request.headers["Content-Type"] = "application/json";
    pm.request.body = JSON.stringify({
      name: "Ada Lovelace",
      email,
      role: "Engineer"
    });
    console.log("Generated payload for", email);
  `;

  const res = runScript(beforeScript, {
    vars: { runId: "99" },
    request: {
      url: "http://127.0.0.1:4321/users",
      method: "POST",
      headers: {},
      body: "",
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.updatedVars.lastEmail, "ada.99@example.com");
  assert.equal(res.mutatedRequest.headers["X-Request-Source"], "pre-script");
  assert.equal(res.mutatedRequest.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(res.mutatedRequest.body), {
    name: "Ada Lovelace",
    email: "ada.99@example.com",
    role: "Engineer",
  });
  assert.deepEqual(res.logs, ["Generated payload for ada.99@example.com"]);
});

test("Chained response workflow: POST saves createdUserId and subsequent GET interpolates URL", () => {
  let env = { baseUrl: "http://127.0.0.1:4321" };

  const postAfterScript = `
    const body = pm.response.json();
    pm.test("Created user has numeric id", () => {
      pm.expect(pm.response.code).to.equal(201);
      pm.expect(body.id).to.be.a("number");
      pm.expect(body.id).to.be.above(0);
    });
    pm.environment.set("createdUserId", body.id);
  `;

  const postRes = runScript(postAfterScript, {
    vars: env,
    response: {
      code: 201,
      status: "Created",
      body: JSON.stringify({ id: 77, name: "Grace Hopper" }),
    },
  });

  assert.equal(postRes.ok, true);
  assert.equal(postRes.tests[0].passed, true);
  env = postRes.updatedVars;
  assert.equal(env.createdUserId, 77);

  const getUrl = interpolateVariables("{{baseUrl}}/users/{{createdUserId}}", env);
  assert.equal(getUrl, "http://127.0.0.1:4321/users/77");
});

test("pm.test and pm.expect assertions report pass/fail accurately and capture console.log", () => {
  const script = `
    console.log("Starting assertions", { count: 3 });

    pm.test("Deep equality and properties", () => {
      pm.expect({ a: 1, b: [2, 3] }).to.eql({ a: 1, b: [2, 3] });
      pm.expect({ role: "admin" }).to.have.property("role", "admin");
      pm.expect("hello world").to.include("world");
      pm.expect([1, 2, 3]).to.include(2);
      pm.expect(true).to.be.ok;
      pm.expect(10).to.be.above(5);
      pm.expect(10).to.be.below(20);
      pm.expect(5).to.not.equal(6);
    });

    pm.test("Intentional failure", () => {
      pm.expect(200).to.equal(404);
    });
  `;

  const result = runScript(script, { vars: {} });

  assert.equal(result.ok, true);
  assert.equal(result.tests.length, 2);
  assert.equal(result.tests[0].name, "Deep equality and properties");
  assert.equal(result.tests[0].passed, true);
  assert.equal(result.tests[0].error, null);

  assert.equal(result.tests[1].name, "Intentional failure");
  assert.equal(result.tests[1].passed, false);
  assert.match(result.tests[1].error, /Expected 200 to equal 404/);

  assert.deepEqual(result.logs, ['Starting assertions {"count":3}']);
});

test("pm.environment.unset removes variable and script syntax/runtime errors return ok: false", () => {
  const unsetRes = runScript(`pm.environment.unset("temp");`, {
    vars: { temp: "123", keep: "yes" },
  });
  assert.equal(unsetRes.ok, true);
  assert.equal("temp" in unsetRes.updatedVars, false);
  assert.equal(unsetRes.updatedVars.keep, "yes");

  const errRes = runScript(`throw new Error("boom");`, { vars: {} });
  assert.equal(errRes.ok, false);
  assert.match(errRes.error, /boom/);
});

test("extractScriptsFromItem supports Postman V3 object, V3 array, and V2.1 event formats", () => {
  assert.deepEqual(
    extractScriptsFromItem({
      scripts: {
        beforeRequest: "console.log('pre');",
        afterResponse: "console.log('post');",
      },
    }),
    { beforeRequest: "console.log('pre');", afterResponse: "console.log('post');" }
  );

  assert.deepEqual(
    extractScriptsFromItem({
      scripts: [
        { type: "prerequest", code: "pm.environment.set('a', 1);" },
        { type: "test", code: "pm.test('ok', () => {});" },
      ],
    }),
    { beforeRequest: "pm.environment.set('a', 1);", afterResponse: "pm.test('ok', () => {});" }
  );

  assert.deepEqual(
    extractScriptsFromItem({
      event: [
        { listen: "prerequest", script: { exec: ["const x = 1;", "console.log(x);"] } },
        { listen: "test", script: { exec: ["pm.test('v2', () => {});"] } },
      ],
    }),
    { beforeRequest: "const x = 1;\nconsole.log(x);", afterResponse: "pm.test('v2', () => {});" }
  );
});

test("normalizeVariablesMap and resolveVariableScopes handle collection + env variables", () => {
  const fromArray = ScriptsEngine.normalizeVariablesMap([
    { key: "HOST", value: "http://localhost:3000" },
    { key: "TENANT_ID_IN", currentValue: "tenant-1", value: "initial" },
    { key: "DISABLED_VAR", value: "skip", disabled: true },
  ]);
  assert.deepEqual(fromArray, {
    HOST: "http://localhost:3000",
    TENANT_ID_IN: "tenant-1",
  });

  const fromObj = ScriptsEngine.normalizeVariablesMap({
    HOST: { value: "http://col-host:3000" },
    CORRELATION_ID: "abc-123",
  });
  assert.deepEqual(fromObj, {
    HOST: "http://col-host:3000",
    CORRELATION_ID: "abc-123",
  });

  const { merged, details } = ScriptsEngine.resolveVariableScopes(
    { HOST: "http://localhost:3000", CORRELATION_ID: "col-id" },
    { CORRELATION_ID: "env-id" }
  );
  assert.equal(merged.HOST, "http://localhost:3000");
  assert.equal(merged.CORRELATION_ID, "env-id");
  assert.deepEqual(details.HOST, { value: "http://localhost:3000", scope: "collection" });
  assert.deepEqual(details.CORRELATION_ID, { value: "env-id", scope: "environment" });
});

test("pm.collectionVariables and pm.variables resolve collection-level variables", () => {
  const res = ScriptsEngine.runScript(
    `
      const host = pm.collectionVariables.get("HOST");
      pm.collectionVariables.set("TOKEN", "tok-999");
      pm.test("reads collection HOST via pm.variables", () => {
        pm.expect(pm.variables.get("HOST")).to.equal("http://localhost:3000");
        pm.expect(host).to.equal("http://localhost:3000");
      });
    `,
    {
      vars: {},
      collectionVars: { HOST: "http://localhost:3000" },
      request: { url: "{{HOST}}/api/v1/breadcrumb-trail", method: "POST" },
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.tests.length, 1);
  assert.equal(res.tests[0].passed, true);
  assert.equal(res.updatedCollectionVars.TOKEN, "tok-999");
});
