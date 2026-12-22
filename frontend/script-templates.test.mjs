import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ScriptTemplates = require("./script-templates.js");
const ScriptsEngine = require("./scripts-engine.js");

test("every before-request template executes cleanly in ScriptsEngine", () => {
  const beforeTemplates = ScriptTemplates.getTemplatesForPhase("before");
  assert.ok(beforeTemplates.length >= 5);

  for (const tpl of beforeTemplates) {
    const res = ScriptsEngine.runScript(tpl.code, {
      vars: { existing: "1" },
      request: { method: "POST", url: "https://example.com/api", headers: {}, body: "" },
    });
    assert.equal(res.ok, true, `Template "${tpl.id}" failed: ${res.error}`);
  }
});

test("every after-response template executes cleanly in ScriptsEngine", () => {
  const afterTemplates = ScriptTemplates.getTemplatesForPhase("after");
  assert.ok(afterTemplates.length >= 7);

  for (const tpl of afterTemplates) {
    const body =
      tpl.id === "array-not-empty"
        ? JSON.stringify([{ id: 1 }])
        : JSON.stringify({ id: 42, status: "ok", token: "abc-123", message: "success" });

    const res = ScriptsEngine.runScript(tpl.code, {
      vars: {},
      response: {
        code: 200,
        status: "OK",
        headers: { "content-type": "application/json" },
        body,
      },
    });
    assert.equal(res.ok, true, `Template "${tpl.id}" failed: ${res.error}`);
    for (const t of res.tests) {
      assert.equal(t.passed, true, `Template "${tpl.id}" test "${t.name}" failed: ${t.error}`);
    }
  }
});

test("visual builder generates valid before-request scripts that execute cleanly", () => {
  const code = ScriptTemplates.generateScriptFromSteps("before", [
    { type: "set_env", key: "apiKey", valueType: "string", value: "secret-1" },
    { type: "set_env", key: "ts", valueType: "timestamp" },
    { type: "set_col_var", key: "region", value: "us-east" },
    { type: "set_header", key: "X-Trace", value: "trace-99" },
    { type: "log_message", message: "Starting request" },
  ]);

  const res = ScriptsEngine.runScript(code, {
    vars: {},
    collectionVars: {},
    request: { method: "GET", url: "https://example.com", headers: {}, body: "" },
  });

  assert.equal(res.ok, true, res.error);
  assert.equal(res.updatedVars.apiKey, "secret-1");
  assert.ok(Number(res.updatedVars.ts) > 0);
  assert.equal(res.updatedCollectionVars.region, "us-east");
  assert.equal(res.mutatedRequest.headers["X-Trace"], "trace-99");
  assert.deepEqual(res.logs, ["Starting request"]);
});

test("visual builder generates valid after-response assertions & extractions", () => {
  const code = ScriptTemplates.generateScriptFromSteps("after", [
    { type: "assert_status", operator: "equals", expected: "200" },
    { type: "assert_json_field", path: "user.id", operator: "equals", expected: "7" },
    { type: "extract_json_to_env", path: "auth.token", varName: "jwt", scope: "environment" },
    { type: "assert_header", headerName: "content-type", operator: "includes", expected: "json" },
    { type: "extract_header_to_env", headerName: "x-req-id", varName: "reqId", scope: "collection" },
    { type: "assert_body_contains", text: "alice" },
  ]);

  const res = ScriptsEngine.runScript(code, {
    vars: {},
    collectionVars: {},
    response: {
      code: 200,
      status: "OK",
      headers: { "content-type": "application/json", "x-req-id": "req-42" },
      body: JSON.stringify({ user: { id: 7, name: "alice" }, auth: { token: "tok-xyz" } }),
    },
  });

  assert.equal(res.ok, true, res.error);
  assert.equal(res.tests.length, 4);
  assert.ok(res.tests.every((t) => t.passed));
  assert.equal(res.updatedVars.jwt, "tok-xyz");
  assert.equal(res.updatedCollectionVars.reqId, "req-42");
});

test("serializeScriptsForStorage and extractScriptsFromItem round-trip cleanly", () => {
  assert.equal(ScriptTemplates.serializeScriptsForStorage({ beforeRequest: "  ", afterResponse: "" }), null);

  const stored = ScriptTemplates.serializeScriptsForStorage({
    beforeRequest: "pm.environment.set('a', '1');",
    afterResponse: "pm.test('ok', () => pm.expect(pm.response.code).to.equal(200));",
  });
  assert.deepEqual(stored, {
    beforeRequest: "pm.environment.set('a', '1');",
    afterResponse: "pm.test('ok', () => pm.expect(pm.response.code).to.equal(200));",
  });

  const extracted = ScriptsEngine.extractScriptsFromItem({ scripts: stored });
  assert.deepEqual(extracted, stored);

  // Also handles Postman Cloud / CLI postResponse / preRequest keys
  const cloudExtracted = ScriptsEngine.extractScriptsFromItem({
    scripts: {
      preRequest: "console.log('pre');",
      postResponse: "console.log('post');",
    },
  });
  assert.deepEqual(cloudExtracted, {
    beforeRequest: "console.log('pre');",
    afterResponse: "console.log('post');",
  });
});
