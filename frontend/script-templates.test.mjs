import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("getTemplateById, getBuilderActionsForPhase, and generateStepCode cover all operators, paths, and edge cases", () => {
  assert.equal(ScriptTemplates.getTemplateById("status-200")?.id, "status-200");
  assert.equal(ScriptTemplates.getTemplateById("missing"), null);
  assert.ok(ScriptTemplates.getBuilderActionsForPhase("before").length >= 5);
  assert.ok(ScriptTemplates.getBuilderActionsForPhase("after").length >= 7);

  // Invalid/empty steps
  assert.equal(ScriptTemplates.generateStepCode("before", null), "");
  assert.equal(ScriptTemplates.generateStepCode("before", { type: "unknown" }), "");
  assert.equal(ScriptTemplates.generateStepCode("after", { type: "unknown" }), "");
  assert.equal(ScriptTemplates.generateScriptFromSteps("before", []), "");

  // Before-request step variants and empty-key guards
  assert.equal(ScriptTemplates.generateStepCode("before", { type: "set_env", key: "" }), "");
  assert.match(
    ScriptTemplates.generateStepCode("before", { type: "set_env", key: "email", valueType: "random_email" }),
    /user\.\$\{Date\.now\(\)\}@example\.com/
  );
  assert.match(
    ScriptTemplates.generateStepCode("before", { type: "set_env", key: "rid", valueType: "random_id" }),
    /Math\.random\(\)\.toString\(36\)/
  );
  assert.equal(ScriptTemplates.generateStepCode("before", { type: "set_col_var", key: "" }), "");
  assert.equal(ScriptTemplates.generateStepCode("before", { type: "set_header", key: "" }), "");
  assert.equal(ScriptTemplates.generateStepCode("before", { type: "remove_header", key: "" }), "");
  assert.match(
    ScriptTemplates.generateStepCode("before", { type: "remove_header", key: "X-Old" }),
    /pm\.request\.headers\.remove\("X-Old"\)/
  );

  // After-response status operators
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_status", operator: "is_2xx" }),
    /to\.be\.above\(199\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_status", operator: "not_equals", expected: "500" }),
    /to\.not\.equal\(500\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_status", operator: "equals", expected: "bad" }),
    /to\.equal\(200\)/
  );

  // After-response JSON field operators, path segments (empty, index, hyphenated), and typed literals
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "", operator: "exists" }),
    /pm\.expect\(data\)\.to\.not\.be\.undefined/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "items.0.first-name", operator: "equals", expected: "true" }),
    /data\?\.\items\?\.\[0\]\?\.\["first-name"\]|data\?\.items\?\.\[0\]\?\.\["first-name"\]/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "flag", operator: "not_equals", expected: "false" }),
    /to\.not\.equal\(false\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "empty", operator: "equals", expected: "null" }),
    /to\.equal\(null\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "msg", operator: "equals", expected: "ok" }),
    /to\.equal\("ok"\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "msg", operator: "includes", expected: "hi" }),
    /to\.include\("hi"\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "list", operator: "is_array" }),
    /to\.be\.an\("array"\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "list", operator: "not_empty" }),
    /to\.be\.above\(0\)/
  );
  assert.equal(
    ScriptTemplates.generateStepCode("after", { type: "assert_json_field", path: "x", operator: "unknown_op" }),
    ""
  );

  // Extraction & header & log_response edge cases
  assert.equal(ScriptTemplates.generateStepCode("after", { type: "extract_json_to_env", path: "id", varName: "" }), "");
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "extract_json_to_env", path: "id", varName: "uid", scope: "collection" }),
    /pm\.collectionVariables\.set\("uid"/
  );
  assert.equal(ScriptTemplates.generateStepCode("after", { type: "assert_header", headerName: "" }), "");
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_header", headerName: "x-a", operator: "equals", expected: "1" }),
    /to\.equal\("1"\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "assert_header", headerName: "x-a", operator: "exists" }),
    /to\.not\.be\.undefined/
  );
  assert.equal(ScriptTemplates.generateStepCode("after", { type: "extract_header_to_env", headerName: "", varName: "v" }), "");
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "extract_header_to_env", headerName: "x-a", varName: "v", scope: "environment" }),
    /pm\.environment\.set\("v"/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "log_response", path: "" }),
    /pm\.response\.text\(\)/
  );
  assert.match(
    ScriptTemplates.generateStepCode("after", { type: "log_response", path: "user.id" }),
    /pm\.response\.json\(\)\?\.user\?\.id/
  );
});

test("extractContractFieldPaths, buildContractSnippets, and buildBuilderStepsFromContract cover edge cases", () => {
  assert.deepEqual(ScriptTemplates.extractContractFieldPaths(null), []);
  assert.deepEqual(
    ScriptTemplates.extractContractFieldPaths({ schema: { responseFields: [{ path: "id" }, { path: "" }] } }),
    ["id"]
  );

  assert.deepEqual(ScriptTemplates.buildContractSnippets(null), []);
  assert.deepEqual(ScriptTemplates.buildBuilderStepsFromContract(null), []);

  // Before-request with non-JSON raw payload and query params
  const plainContract = {
    id: "c1",
    name: "Plain",
    request: {
      body: { raw: "raw-text-body" },
      queryParams: [{ key: "q", value: "1" }],
    },
    response: null,
  };
  const beforeSnips = ScriptTemplates.buildContractSnippets(plainContract, "before");
  assert.equal(beforeSnips.length, 2);
  assert.match(beforeSnips[0].code, /pm\.request\.body = "raw-text-body";/);
  assert.deepEqual(ScriptTemplates.buildContractSnippets(plainContract, "after"), []);

  const beforeSteps = ScriptTemplates.buildBuilderStepsFromContract(plainContract, "before");
  assert.equal(beforeSteps.length, 1);
  assert.equal(beforeSteps[0].key, "q");
  assert.deepEqual(ScriptTemplates.buildBuilderStepsFromContract(plainContract, "after"), []);

  // Full JSON contract covers before JSON payload formatting and after assertions/extractions/steps
  const fullContract = {
    id: "c2",
    name: "Create Session",
    request: {
      body: { raw: '{"email":"ada@example.com"}' },
      queryParams: [{ key: "tenant", value: "acme" }],
    },
    response: { status: 201 },
    schema: {
      responseFields: [
        { path: "id", type: "number" },
        { path: "token", type: "string" },
        { path: "roles", type: "array" },
      ],
    },
  };
  const jsonBefore = ScriptTemplates.buildContractSnippets(fullContract, "before");
  assert.equal(jsonBefore.length, 2);
  assert.match(jsonBefore[0].code, /JSON\.stringify\(/);

  const afterSnips = ScriptTemplates.buildContractSnippets(fullContract, "after");
  assert.equal(afterSnips.length, 2);
  assert.match(afterSnips[0].code, /pm\.expect\(pm\.response\.code\)\.to\.equal\(201\)/);
  assert.match(afterSnips[0].code, /to\.be\.an\("array"\)/);
  assert.match(afterSnips[1].code, /pm\.environment\.set\("token"/);

  const afterSteps = ScriptTemplates.buildBuilderStepsFromContract(fullContract, "after");
  assert.equal(afterSteps.length, 4);
  assert.equal(afterSteps[0].type, "assert_status");
  assert.equal(afterSteps[3].operator, "is_array");
});

test("browser global export attaches ScriptTemplates to window", () => {
  const filePath = fileURLToPath(new URL("./script-templates.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { Object, Array, String, Number, Boolean, JSON };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.ScriptTemplates);
  assert.ok(sandbox.ScriptTemplates.getTemplatesForPhase("before").length >= 5);
});
