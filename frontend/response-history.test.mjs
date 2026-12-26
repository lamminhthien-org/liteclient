import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("truncateBody, createHistoryEntry, loadHistory, saveHistory, and recordHistoryEntry cover all edge cases", () => {
  assert.equal(ResponseHistory.truncateBody(null), "");
  assert.equal(ResponseHistory.truncateBody(undefined), "");
  assert.equal(ResponseHistory.truncateBody({ a: 1 }), '{"a":1}');
  assert.equal(ResponseHistory.truncateBody("abcdef", 3), "abc\n... [truncated 3 chars]");

  // Default createHistoryEntry and primitive/null KV normalization
  const defaultEntry = ResponseHistory.createHistoryEntry();
  assert.equal(defaultEntry.method, "GET");
  assert.equal(defaultEntry.requestBody.mode, "none");
  assert.equal(defaultEntry.status, 0);

  const kvEdge = ResponseHistory.createHistoryEntry({
    queryParams: 42,
    requestHeaders: { valid: null, "": "skip" },
    responseHeaders: [null, { key: "", value: "x" }, { key: "X-A", value: null }],
    status: "not-a-number",
    durationMs: "bad",
  });
  assert.deepEqual(kvEdge.queryParams, []);
  assert.deepEqual(kvEdge.requestHeaders, [{ key: "valid", value: "", disabled: false }]);
  assert.deepEqual(kvEdge.responseHeaders, [{ key: "X-A", value: "", disabled: false }]);

  // loadHistory: null storage, empty storage, non-array JSON, corrupt JSON
  assert.deepEqual(ResponseHistory.loadHistory(null), []);
  const mem = createMemoryStorage();
  assert.deepEqual(ResponseHistory.loadHistory(mem), []);
  mem.setItem(ResponseHistory.HISTORY_STORAGE_KEY, '{"not":"array"}');
  assert.deepEqual(ResponseHistory.loadHistory(mem), []);
  mem.setItem(ResponseHistory.HISTORY_STORAGE_KEY, "{broken");
  assert.deepEqual(ResponseHistory.loadHistory(mem), []);

  // saveHistory: null storage, non-array, quota fallback, and double failure
  ResponseHistory.saveHistory([], null);
  ResponseHistory.saveHistory(null, mem);
  assert.deepEqual(ResponseHistory.loadHistory(mem), []);

  let calls = 0;
  const quotaStorage = {
    setItem(k, v) {
      calls++;
      if (calls === 1) throw new Error("QuotaExceededError");
      mem.setItem(k, v);
    },
  };
  ResponseHistory.saveHistory([{ url: "https://a.test" }], quotaStorage);
  assert.equal(calls, 2);

  const alwaysFailStorage = {
    setItem() {
      throw new Error("AlwaysFail");
    },
  };
  ResponseHistory.saveHistory([{ url: "https://a.test" }], alwaysFailStorage);

  // recordHistoryEntry without storage and with non-array entries
  const rec = ResponseHistory.recordHistoryEntry(null, { url: "https://b.test" });
  assert.equal(rec.history.length, 1);
});

test("inferJsonFields covers null, arrays, nested objects, maxDepth, and maxFields", () => {
  assert.deepEqual(ResponseHistory.inferJsonFields(null), []);
  assert.deepEqual(ResponseHistory.inferJsonFields({ a: 1 }, "", -1), []);

  // Top-level array of objects with and without prefix
  const arrFields = ResponseHistory.inferJsonFields([{ id: 1 }]);
  assert.ok(arrFields.some((f) => f.path === "0.id"));
  const prefixedArr = ResponseHistory.inferJsonFields([{ id: 1 }], "root");
  assert.ok(prefixedArr.some((f) => f.path === "root" && f.type === "array"));
  assert.ok(prefixedArr.some((f) => f.path === "root.0.id"));

  // Nested object, null value, and maxFields cap
  const complex = {
    empty: null,
    meta: { nested: "ok" },
    a: 1,
    b: 2,
    c: 3,
  };
  const capped = ResponseHistory.inferJsonFields(complex, "", 3, 4);
  assert.equal(capped.length, 4);
  assert.ok(capped.some((f) => f.path === "empty" && f.type === "null"));
  assert.ok(capped.some((f) => f.path === "meta" && f.type === "object"));
});

test("buildApiContract, Postman Example conversion, and local contracts storage cover all edge cases", () => {
  const minimal = ResponseHistory.buildApiContract({
    includeQueryParams: false,
    includePayload: false,
    includeResponse: false,
    responseBody: "{invalid",
  });
  assert.equal(minimal.response, null);
  assert.equal(minimal.request.body, null);
  assert.deepEqual(minimal.request.queryParams, []);

  assert.equal(ResponseHistory.contractToPostmanExample(null), null);
  const minimalExample = ResponseHistory.contractToPostmanExample(minimal);
  assert.equal(minimalExample.status, "Contract");
  assert.equal(minimalExample.originalRequest.body, undefined);

  assert.equal(ResponseHistory.postmanExampleToContract(null), null);
  const fromStrBody = ResponseHistory.postmanExampleToContract({
    request: {
      method: "POST",
      url: { raw: "https://example.com?x=1", query: [{ key: "x", value: "1" }] },
      body: '{"ok":true}',
    },
    _contract: { includeResponse: false },
  });
  assert.equal(fromStrBody.response, null);
  assert.equal(fromStrBody.request.url, "https://example.com?x=1");
  assert.equal(fromStrBody.request.body.raw, '{"ok":true}');

  const fromContentBody = ResponseHistory.postmanExampleToContract({
    originalRequest: { body: { content: "plain" } },
    code: "bad",
    body: "{not-json",
  });
  assert.equal(fromContentBody.request.body.raw, "plain");
  assert.equal(fromContentBody.response.status, 200);

  // loadLocalContracts & saveLocalContracts
  assert.deepEqual(ResponseHistory.loadLocalContracts(null), []);
  ResponseHistory.saveLocalContracts([], null);

  const mem = createMemoryStorage();
  assert.deepEqual(ResponseHistory.loadLocalContracts(mem), []);
  ResponseHistory.saveLocalContracts([minimal], mem);
  assert.equal(ResponseHistory.loadLocalContracts(mem).length, 1);

  ResponseHistory.saveLocalContracts("not-an-array", mem);
  assert.deepEqual(ResponseHistory.loadLocalContracts(mem), []);

  mem.setItem(ResponseHistory.CONTRACTS_STORAGE_KEY, '{"bad":true}');
  assert.deepEqual(ResponseHistory.loadLocalContracts(mem), []);
  mem.setItem(ResponseHistory.CONTRACTS_STORAGE_KEY, "{broken");
  assert.deepEqual(ResponseHistory.loadLocalContracts(mem), []);

  ResponseHistory.saveLocalContracts([minimal], {
    setItem() {
      throw new Error("Storage full");
    },
  });
});

test("browser global export attaches ResponseHistory to window", () => {
  const filePath = fileURLToPath(new URL("./response-history.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { Object, Array, String, Number, Boolean, Math, Date, JSON };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.ResponseHistory);
  assert.equal(sandbox.ResponseHistory.truncateBody("hi", 10), "hi");
});
