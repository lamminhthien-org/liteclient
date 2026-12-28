/* Generated from frontend/engines/script-templates/ — run `npm run build:engines` to rebuild. */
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

  // frontend/engines/script-templates/index.js
  var index_exports = {};
  __export(index_exports, {
    BUILDER_ACTIONS: () => BUILDER_ACTIONS,
    TEMPLATES: () => TEMPLATES,
    buildBuilderStepsFromContract: () => buildBuilderStepsFromContract,
    buildContractSnippets: () => buildContractSnippets,
    extractContractFieldPaths: () => extractContractFieldPaths,
    generateScriptFromSteps: () => generateScriptFromSteps,
    generateStepCode: () => generateStepCode,
    getBuilderActionsForPhase: () => getBuilderActionsForPhase,
    getTemplateById: () => getTemplateById,
    getTemplatesForPhase: () => getTemplatesForPhase,
    serializeScriptsForStorage: () => serializeScriptsForStorage
  });

  // frontend/engines/script-templates/templates.js
  var TEMPLATES = [
    // ─── Before request templates ───────────────────────────────
    {
      id: "set-env",
      phase: "before",
      category: "Variables",
      name: "Set Env Var",
      description: "Store a value in the active environment.",
      code: `pm.environment.set("variable_key", "variable_value");`
    },
    {
      id: "set-col-var",
      phase: "before",
      category: "Variables",
      name: "Set Collection Var",
      description: "Store a value in the current collection variables.",
      code: `pm.collectionVariables.set("variable_key", "variable_value");`
    },
    {
      id: "timestamp-nonce",
      phase: "before",
      category: "Variables",
      name: "Timestamp & Nonce",
      description: "Generate a current Unix timestamp and random nonce.",
      code: `const ts = Date.now();
const nonce = Math.random().toString(36).slice(2, 10);
pm.environment.set("timestamp", String(ts));
pm.environment.set("nonce", nonce);`
    },
    {
      id: "add-header",
      phase: "before",
      category: "Request",
      name: "Add Request Header",
      description: "Add or update a header before sending the request.",
      code: `pm.request.headers.upsert({ key: "X-Request-Id", value: String(Date.now()) });`
    },
    {
      id: "gen-payload",
      phase: "before",
      category: "Request",
      name: "Generate JSON Payload",
      description: "Build a dynamic JSON request body with a unique email.",
      code: `const ts = Date.now();
pm.environment.set("lastEmail", \`user.\${ts}@example.com\`);
pm.request.body = JSON.stringify({
  name: "Test User",
  email: pm.environment.get("lastEmail")
}, null, 2);`
    },
    {
      id: "log-request",
      phase: "before",
      category: "Logging",
      name: "Log Request Info",
      description: "Print the request method and URL to the Console tab.",
      code: `console.log("Sending:", pm.request.method, pm.request.url);`
    },
    // ─── After response templates ───────────────────────────────
    {
      id: "status-200",
      phase: "after",
      category: "Assertions",
      name: "Status 200 Test",
      description: "Verify the HTTP response status code is 200.",
      code: `pm.test("Status code is 200", () => {
  pm.expect(pm.response.code).to.equal(200);
});`
    },
    {
      id: "status-2xx",
      phase: "after",
      category: "Assertions",
      name: "Status is 2xx",
      description: "Verify the HTTP response status is any 2xx success code.",
      code: `pm.test("Status code is 2xx", () => {
  pm.expect(pm.response.code).to.be.above(199);
  pm.expect(pm.response.code).to.be.below(300);
});`
    },
    {
      id: "save-token",
      phase: "after",
      category: "Auth & Tokens",
      name: "Save Token from JSON",
      description: "Extract data.token from JSON response into authToken env var.",
      code: `const data = pm.response.json();
if (data && data.token) {
  pm.environment.set("authToken", data.token);
  console.log("Saved authToken");
}`
    },
    {
      id: "json-field-equals",
      phase: "after",
      category: "Assertions",
      name: "JSON Field Equals",
      description: "Assert a specific field in the JSON response matches a value.",
      code: `pm.test("Response JSON field matches", () => {
  const data = pm.response.json();
  pm.expect(data.status).to.equal("ok");
});`
    },
    {
      id: "json-has-property",
      phase: "after",
      category: "Assertions",
      name: "JSON Has Property",
      description: "Assert the JSON response object contains an expected key.",
      code: `pm.test("Response has expected property", () => {
  const data = pm.response.json();
  pm.expect(data).to.have.property("id");
});`
    },
    {
      id: "array-not-empty",
      phase: "after",
      category: "Assertions",
      name: "JSON Array Not Empty",
      description: "Verify the JSON response is a non-empty array.",
      code: `pm.test("Response is a non-empty array", () => {
  const data = pm.response.json();
  pm.expect(data).to.be.an("array");
  pm.expect(data.length).to.be.above(0);
});`
    },
    {
      id: "body-contains",
      phase: "after",
      category: "Assertions",
      name: "Body Contains Text",
      description: "Verify the raw response body includes a substring.",
      code: `pm.test("Body contains expected text", () => {
  pm.expect(pm.response.text()).to.include("success");
});`
    },
    {
      id: "header-check",
      phase: "after",
      category: "Assertions",
      name: "Content-Type is JSON",
      description: "Verify the Content-Type response header includes application/json.",
      code: `pm.test("Content-Type is JSON", () => {
  const ct = pm.response.headers.get("content-type") || "";
  pm.expect(ct).to.include("application/json");
});`
    },
    {
      id: "log-response",
      phase: "after",
      category: "Logging",
      name: "Log Status & Body",
      description: "Print the status code and parsed JSON response to Console.",
      code: `console.log("Status:", pm.response.code);
console.log("Body:", pm.response.json());`
    }
  ];
  var BUILDER_ACTIONS = {
    before: [
      {
        type: "set_env",
        label: "Set Environment Variable",
        defaults: { key: "myVar", valueType: "string", value: "myValue" }
      },
      {
        type: "set_col_var",
        label: "Set Collection Variable",
        defaults: { key: "myColVar", value: "myValue" }
      },
      {
        type: "set_header",
        label: "Set Request Header",
        defaults: { key: "X-Custom-Header", value: "value" }
      },
      {
        type: "remove_header",
        label: "Remove Request Header",
        defaults: { key: "X-Custom-Header" }
      },
      {
        type: "log_message",
        label: "Log to Console",
        defaults: { message: "Sending request..." }
      }
    ],
    after: [
      {
        type: "assert_status",
        label: "Check Status Code",
        defaults: { operator: "equals", expected: "200" }
      },
      {
        type: "assert_json_field",
        label: "Check JSON Field",
        defaults: { path: "id", operator: "exists", expected: "" }
      },
      {
        type: "extract_json_to_env",
        label: "Save JSON Field to Variable",
        defaults: { path: "token", varName: "authToken", scope: "environment" }
      },
      {
        type: "assert_body_contains",
        label: "Check Body Contains Text",
        defaults: { text: "ok" }
      },
      {
        type: "assert_header",
        label: "Check Response Header",
        defaults: { headerName: "content-type", operator: "includes", expected: "application/json" }
      },
      {
        type: "extract_header_to_env",
        label: "Save Header to Variable",
        defaults: { headerName: "x-request-id", varName: "lastRequestId", scope: "environment" }
      },
      {
        type: "log_response",
        label: "Log Response / Field",
        defaults: { path: "" }
      }
    ]
  };
  function getTemplatesForPhase(phase) {
    const normalized = phase === "after" ? "after" : "before";
    return TEMPLATES.filter((t) => t.phase === normalized);
  }
  function getTemplateById(id) {
    return TEMPLATES.find((t) => t.id === id) || null;
  }
  function getBuilderActionsForPhase(phase) {
    return phase === "after" ? BUILDER_ACTIONS.after : BUILDER_ACTIONS.before;
  }
  function jsStr(val) {
    return JSON.stringify(String(val ?? ""));
  }
  function buildJsonPathAccessor(rootVar, pathStr) {
    const clean = String(pathStr || "").trim();
    if (!clean) return rootVar;
    const segments = clean.split(".").filter(Boolean);
    let expr = rootVar;
    for (const seg of segments) {
      if (/^\d+$/.test(seg)) {
        expr = `${expr}?.[${seg}]`;
      } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg)) {
        expr = `${expr}?.${seg}`;
      } else {
        expr = `${expr}?.[${jsStr(seg)}]`;
      }
    }
    return expr;
  }
  function parseTypedLiteral(raw) {
    const trimmed = String(raw ?? "").trim();
    if (trimmed === "true") return "true";
    if (trimmed === "false") return "false";
    if (trimmed === "null") return "null";
    if (trimmed !== "" && !Number.isNaN(Number(trimmed)) && /^-?\d+(\.\d+)?$/.test(trimmed)) {
      return trimmed;
    }
    return jsStr(raw ?? "");
  }

  // frontend/engines/script-templates/builder.js
  function generateStepCode(phase, step) {
    if (!step || typeof step !== "object") return "";
    const type = step.type;
    if (phase === "before") {
      switch (type) {
        case "set_env": {
          const key = String(step.key || "").trim();
          if (!key) return "";
          if (step.valueType === "timestamp") {
            return `pm.environment.set(${jsStr(key)}, String(Date.now()));`;
          }
          if (step.valueType === "random_email") {
            return `pm.environment.set(${jsStr(key)}, \`user.\${Date.now()}@example.com\`);`;
          }
          if (step.valueType === "random_id") {
            return `pm.environment.set(${jsStr(key)}, Math.random().toString(36).slice(2, 10));`;
          }
          return `pm.environment.set(${jsStr(key)}, ${jsStr(step.value ?? "")});`;
        }
        case "set_col_var": {
          const key = String(step.key || "").trim();
          if (!key) return "";
          return `pm.collectionVariables.set(${jsStr(key)}, ${jsStr(step.value ?? "")});`;
        }
        case "set_header": {
          const key = String(step.key || "").trim();
          if (!key) return "";
          return `pm.request.headers.upsert({ key: ${jsStr(key)}, value: ${jsStr(step.value ?? "")} });`;
        }
        case "remove_header": {
          const key = String(step.key || "").trim();
          if (!key) return "";
          return `pm.request.headers.remove(${jsStr(key)});`;
        }
        case "log_message": {
          return `console.log(${jsStr(step.message ?? "")});`;
        }
        default:
          return "";
      }
    }
    switch (type) {
      case "assert_status": {
        const op = step.operator || "equals";
        const codeNum = Number.parseInt(String(step.expected ?? "200"), 10);
        const safeCode = Number.isFinite(codeNum) ? codeNum : 200;
        if (op === "is_2xx") {
          return [
            `pm.test("Status code is 2xx", () => {`,
            `  pm.expect(pm.response.code).to.be.above(199);`,
            `  pm.expect(pm.response.code).to.be.below(300);`,
            `});`
          ].join("\n");
        }
        if (op === "not_equals") {
          return [
            `pm.test("Status code is not ${safeCode}", () => {`,
            `  pm.expect(pm.response.code).to.not.equal(${safeCode});`,
            `});`
          ].join("\n");
        }
        return [
          `pm.test("Status code is ${safeCode}", () => {`,
          `  pm.expect(pm.response.code).to.equal(${safeCode});`,
          `});`
        ].join("\n");
      }
      case "assert_json_field": {
        const path = String(step.path || "").trim();
        const op = step.operator || "exists";
        const accessor = buildJsonPathAccessor("data", path);
        const labelPath = path || "response";
        if (op === "exists") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} exists`)}, () => {`,
            `  const data = pm.response.json();`,
            `  pm.expect(${accessor}).to.not.be.undefined;`,
            `});`
          ].join("\n");
        }
        if (op === "equals") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} equals ${step.expected ?? ""}`)}, () => {`,
            `  const data = pm.response.json();`,
            `  pm.expect(${accessor}).to.equal(${parseTypedLiteral(step.expected)});`,
            `});`
          ].join("\n");
        }
        if (op === "not_equals") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} does not equal ${step.expected ?? ""}`)}, () => {`,
            `  const data = pm.response.json();`,
            `  pm.expect(${accessor}).to.not.equal(${parseTypedLiteral(step.expected)});`,
            `});`
          ].join("\n");
        }
        if (op === "includes") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} includes ${step.expected ?? ""}`)}, () => {`,
            `  const data = pm.response.json();`,
            `  pm.expect(${accessor}).to.include(${jsStr(step.expected ?? "")});`,
            `});`
          ].join("\n");
        }
        if (op === "is_array") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} is an array`)}, () => {`,
            `  const data = pm.response.json();`,
            `  pm.expect(${accessor}).to.be.an("array");`,
            `});`
          ].join("\n");
        }
        if (op === "not_empty") {
          return [
            `pm.test(${jsStr(`JSON ${labelPath} is not empty`)}, () => {`,
            `  const data = pm.response.json();`,
            `  const val = ${accessor};`,
            `  pm.expect(val).to.be.ok;`,
            `  if (Array.isArray(val) || typeof val === "string") pm.expect(val.length).to.be.above(0);`,
            `});`
          ].join("\n");
        }
        return "";
      }
      case "extract_json_to_env": {
        const path = String(step.path || "").trim();
        const varName = String(step.varName || "").trim();
        if (!varName) return "";
        const target = step.scope === "collection" ? "pm.collectionVariables" : "pm.environment";
        const accessor = buildJsonPathAccessor("data", path);
        return [
          `(() => {`,
          `  const data = pm.response.json();`,
          `  const val = ${accessor};`,
          `  if (val !== undefined && val !== null) {`,
          `    ${target}.set(${jsStr(varName)}, typeof val === "object" ? JSON.stringify(val) : String(val));`,
          `  }`,
          `})();`
        ].join("\n");
      }
      case "assert_body_contains": {
        const text = String(step.text ?? "");
        return [
          `pm.test(${jsStr(`Body contains "${text}"`)}, () => {`,
          `  pm.expect(pm.response.text()).to.include(${jsStr(text)});`,
          `});`
        ].join("\n");
      }
      case "assert_header": {
        const headerName = String(step.headerName || "").trim();
        if (!headerName) return "";
        const op = step.operator || "exists";
        if (op === "equals") {
          return [
            `pm.test(${jsStr(`Header ${headerName} equals ${step.expected ?? ""}`)}, () => {`,
            `  pm.expect(pm.response.headers.get(${jsStr(headerName)})).to.equal(${jsStr(step.expected ?? "")});`,
            `});`
          ].join("\n");
        }
        if (op === "includes") {
          return [
            `pm.test(${jsStr(`Header ${headerName} includes ${step.expected ?? ""}`)}, () => {`,
            `  pm.expect(pm.response.headers.get(${jsStr(headerName)}) || "").to.include(${jsStr(step.expected ?? "")});`,
            `});`
          ].join("\n");
        }
        return [
          `pm.test(${jsStr(`Header ${headerName} exists`)}, () => {`,
          `  pm.expect(pm.response.headers.get(${jsStr(headerName)})).to.not.be.undefined;`,
          `});`
        ].join("\n");
      }
      case "extract_header_to_env": {
        const headerName = String(step.headerName || "").trim();
        const varName = String(step.varName || "").trim();
        if (!headerName || !varName) return "";
        const target = step.scope === "collection" ? "pm.collectionVariables" : "pm.environment";
        return [
          `(() => {`,
          `  const val = pm.response.headers.get(${jsStr(headerName)});`,
          `  if (val !== undefined) ${target}.set(${jsStr(varName)}, val);`,
          `})();`
        ].join("\n");
      }
      case "log_response": {
        const path = String(step.path || "").trim();
        if (!path) {
          return `console.log("Response:", pm.response.code, pm.response.text());`;
        }
        const accessor = buildJsonPathAccessor("pm.response.json()", path);
        return `console.log(${jsStr(path + ":")}, ${accessor});`;
      }
      default:
        return "";
    }
  }
  function generateScriptFromSteps(phase, steps) {
    if (!Array.isArray(steps) || steps.length === 0) return "";
    const blocks = steps.map((step) => generateStepCode(phase, step)).filter((code) => Boolean(code && code.trim()));
    return blocks.join("\n\n");
  }
  function serializeScriptsForStorage(scripts) {
    const before = String(scripts?.beforeRequest || "").trim();
    const after = String(scripts?.afterResponse || "").trim();
    if (!before && !after) return null;
    const out = {};
    if (before) out.beforeRequest = before;
    if (after) out.afterResponse = after;
    return out;
  }
  function extractContractFieldPaths(contract) {
    if (!contract || typeof contract !== "object") return [];
    const fields = Array.isArray(contract.schema?.responseFields) ? contract.schema.responseFields : [];
    return fields.map((f) => f.path).filter(Boolean);
  }

  // frontend/engines/script-templates/storage.js
  function buildContractSnippets(contract, phase = "after") {
    if (!contract || typeof contract !== "object") return [];
    const snippets = [];
    const name = contract.name || "API Contract";
    const req = contract.request || {};
    const res = contract.response || null;
    if (phase === "before") {
      if (req.body && req.body.raw && String(req.body.raw).trim()) {
        let formatted = req.body.raw;
        try {
          const parsed = JSON.parse(req.body.raw);
          formatted = JSON.stringify(parsed, null, 2);
          snippets.push({
            id: `contract-payload-${contract.id}`,
            phase: "before",
            category: "Contract",
            name: `Set Payload (${name})`,
            description: "Populate pm.request.body from the saved API contract payload.",
            code: `pm.request.body = JSON.stringify(${formatted}, null, 2);`
          });
        } catch (_) {
          snippets.push({
            id: `contract-payload-${contract.id}`,
            phase: "before",
            category: "Contract",
            name: `Set Payload (${name})`,
            description: "Populate pm.request.body from the saved API contract payload.",
            code: `pm.request.body = ${jsStr(req.body.raw)};`
          });
        }
      }
      const qParams = Array.isArray(req.queryParams) ? req.queryParams.filter((q) => q && q.key) : [];
      if (qParams.length > 0) {
        const lines = qParams.map(
          (q) => `pm.environment.set(${jsStr(q.key)}, ${jsStr(q.value ?? "")});`
        );
        snippets.push({
          id: `contract-params-${contract.id}`,
          phase: "before",
          category: "Contract",
          name: `Set Query Param Vars (${qParams.length})`,
          description: "Seed environment variables from the saved contract's query params.",
          code: lines.join("\n")
        });
      }
      return snippets;
    }
    if (res) {
      const expectedStatus = Number.isFinite(Number(res.status)) ? Number(res.status) : 200;
      const fields = Array.isArray(contract.schema?.responseFields) ? contract.schema.responseFields.slice(0, 8) : [];
      const assertLines = [
        `pm.test(${jsStr(`Contract: ${name} (HTTP ${expectedStatus})`)}, () => {`,
        `  pm.expect(pm.response.code).to.equal(${expectedStatus});`
      ];
      if (fields.length > 0) {
        assertLines.push(`  const data = pm.response.json();`);
        for (const f of fields) {
          const accessor = buildJsonPathAccessor("data", f.path);
          if (f.type === "array") {
            assertLines.push(`  pm.expect(${accessor}).to.be.an("array");`);
          } else {
            assertLines.push(`  pm.expect(${accessor}).to.not.equal(undefined);`);
          }
        }
      }
      assertLines.push(`});`);
      snippets.push({
        id: `contract-assert-${contract.id}`,
        phase: "after",
        category: "Contract",
        name: `Validate Contract (${name})`,
        description: `Assert HTTP ${expectedStatus} and ${fields.length} response schema field(s).`,
        code: assertLines.join("\n")
      });
      const extractable = fields.filter(
        (f) => /(^|\.)(id|token|access_token|accessToken|refreshToken|uuid|slug)$/i.test(f.path)
      );
      if (extractable.length > 0) {
        const extLines = [`const data = pm.response.json();`];
        for (const f of extractable.slice(0, 4)) {
          const accessor = buildJsonPathAccessor("data", f.path);
          const varName = f.path.replace(/[^A-Za-z0-9_]/g, "_");
          extLines.push(`if (${accessor} !== undefined) pm.environment.set(${jsStr(varName)}, String(${accessor}));`);
        }
        snippets.push({
          id: `contract-extract-${contract.id}`,
          phase: "after",
          category: "Contract",
          name: `Extract Contract Fields (${name})`,
          description: `Save ${extractable.slice(0, 4).map((f) => f.path).join(", ")} to environment.`,
          code: extLines.join("\n")
        });
      }
    }
    return snippets;
  }
  function buildBuilderStepsFromContract(contract, phase = "after") {
    if (!contract || typeof contract !== "object") return [];
    const steps = [];
    if (phase === "before") {
      const qParams = Array.isArray(contract.request?.queryParams) ? contract.request.queryParams.filter((q) => q && q.key) : [];
      for (const q of qParams.slice(0, 6)) {
        steps.push({
          type: "set_env",
          key: q.key,
          valueType: "string",
          value: q.value ?? ""
        });
      }
      return steps;
    }
    const res = contract.response;
    if (res) {
      steps.push({
        type: "assert_status",
        operator: "equals",
        expected: String(Number.isFinite(Number(res.status)) ? Number(res.status) : 200)
      });
      const fields = Array.isArray(contract.schema?.responseFields) ? contract.schema.responseFields.slice(0, 5) : [];
      for (const f of fields) {
        if (f.type === "array") {
          steps.push({
            type: "assert_json_field",
            path: f.path,
            operator: "is_array",
            expected: ""
          });
        } else {
          steps.push({
            type: "assert_json_field",
            path: f.path,
            operator: "exists",
            expected: ""
          });
        }
      }
    }
    return steps;
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.ScriptTemplates = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
