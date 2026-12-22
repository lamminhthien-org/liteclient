import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ResponseHistory = require("./response-history.js");
const ScriptTemplates = require("./script-templates.js");
const ScriptsEngine = require("./scripts-engine.js");

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("recordHistoryEntry persists and reloads full response history", () => {
  const storage = createMemoryStorage();
  const { entry, history } = ResponseHistory.recordHistoryEntry(
    [],
    {
      method: "post",
      url: "https://api.example.com/users?role=admin",
      queryParams: [{ key: "role", value: "admin" }],
      requestHeaders: { "Content-Type": "application/json" },
      requestBody: { mode: "raw", raw: '{"name":"Alice"}', language: "json" },
      status: 201,
      statusText: "Created",
      durationMs: 42,
      responseHeaders: [{ key: "content-type", value: "application/json" }],
      responseBody: '{"id":101,"token":"abc-123","name":"Alice"}',
    },
    { storage }
  );

  assert.equal(entry.method, "POST");
  assert.equal(entry.status, 201);
  assert.equal(history.length, 1);

  const reloaded = ResponseHistory.loadHistory(storage);
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].responseBody, '{"id":101,"token":"abc-123","name":"Alice"}');
  assert.equal(reloaded[0].queryParams[0].key, "role");
});

test("buildApiContract respects include flags and round-trips through Postman Example format", () => {
  const contract = ResponseHistory.buildApiContract({
    name: "Create User 201",
    method: "POST",
    url: "https://api.example.com/users?role=admin",
    collectionId: "col-1",
    requestId: "req-1",
    includeQueryParams: true,
    includePayload: true,
    includeResponse: true,
    queryParams: [{ key: "role", value: "admin" }],
    requestBody: { mode: "raw", raw: '{"name":"Alice"}', language: "json" },
    responseStatus: 201,
    responseStatusText: "Created",
    responseBody: '{"id":101,"token":"xyz","items":[{"sku":"A1"}]}',
  });

  assert.equal(contract.name, "Create User 201");
  assert.equal(contract.request.queryParams.length, 1);
  assert.equal(contract.request.body.raw, '{"name":"Alice"}');
  assert.equal(contract.response.status, 201);
  assert.ok(contract.schema.responseFields.some((f) => f.path === "id" && f.type === "number"));
  assert.ok(contract.schema.responseFields.some((f) => f.path === "items" && f.type === "array"));

  const postmanExample = ResponseHistory.contractToPostmanExample(contract);
  assert.equal(postmanExample.name, "Create User 201");
  assert.equal(postmanExample.code, 201);
  assert.equal(postmanExample.originalRequest.method, "POST");

  const restored = ResponseHistory.postmanExampleToContract(postmanExample, {
    collectionId: "col-1",
    requestId: "req-1",
  });
  assert.equal(restored.name, "Create User 201");
  assert.equal(restored.response.status, 201);
  assert.equal(restored.request.queryParams[0].key, "role");
  assert.ok(restored.schema.responseFields.some((f) => f.path === "token"));
});

test("buildContractSnippets and buildBuilderStepsFromContract generate runnable scripts", () => {
  const contract = ResponseHistory.buildApiContract({
    name: "Login Contract",
    method: "POST",
    url: "https://api.example.com/login?tenant=acme",
    queryParams: [{ key: "tenant", value: "acme" }],
    requestBody: { mode: "raw", raw: '{"email":"a@b.com"}', language: "json" },
    responseStatus: 200,
    responseStatusText: "OK",
    responseBody: '{"id":7,"token":"tok_999","roles":["admin"]}',
  });

  const beforeSnippets = ScriptTemplates.buildContractSnippets(contract, "before");
  assert.equal(beforeSnippets.length, 2);
  const afterSnippets = ScriptTemplates.buildContractSnippets(contract, "after");
  assert.equal(afterSnippets.length, 2);

  // Execute generated after-response contract assertion in ScriptsEngine
  const assertRes = ScriptsEngine.runScript(afterSnippets[0].code, {
    vars: {},
    response: {
      code: 200,
      status: "OK",
      headers: [["content-type", "application/json"]],
      body: '{"id":7,"token":"tok_999","roles":["admin"]}',
    },
  });
  assert.equal(assertRes.ok, true);
  assert.equal(assertRes.tests.length, 1);
  assert.equal(assertRes.tests[0].passed, true);

  // Execute generated extract snippet
  const extractRes = ScriptsEngine.runScript(afterSnippets[1].code, {
    vars: {},
    response: {
      code: 200,
      status: "OK",
      headers: [],
      body: '{"id":7,"token":"tok_999","roles":["admin"]}',
    },
  });
  assert.equal(extractRes.ok, true);
  assert.equal(extractRes.updatedVars.token, "tok_999");

  // Execute generated Visual Builder steps
  const afterSteps = ScriptTemplates.buildBuilderStepsFromContract(contract, "after");
  assert.ok(afterSteps.length >= 2);
  const builderCode = ScriptTemplates.generateScriptFromSteps("after", afterSteps);
  const builderRes = ScriptsEngine.runScript(builderCode, {
    vars: {},
    response: {
      code: 200,
      status: "OK",
      headers: [],
      body: '{"id":7,"token":"tok_999","roles":["admin"]}',
    },
  });
  assert.equal(builderRes.ok, true);
  assert.ok(builderRes.tests.every((t) => t.passed));
});
