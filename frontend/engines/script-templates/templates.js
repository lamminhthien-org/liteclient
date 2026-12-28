const TEMPLATES = [
  // ─── Before request templates ───────────────────────────────
  {
    id: "set-env",
    phase: "before",
    category: "Variables",
    name: "Set Env Var",
    description: "Store a value in the active environment.",
    code: `pm.environment.set("variable_key", "variable_value");`,
  },
  {
    id: "set-col-var",
    phase: "before",
    category: "Variables",
    name: "Set Collection Var",
    description: "Store a value in the current collection variables.",
    code: `pm.collectionVariables.set("variable_key", "variable_value");`,
  },
  {
    id: "timestamp-nonce",
    phase: "before",
    category: "Variables",
    name: "Timestamp & Nonce",
    description: "Generate a current Unix timestamp and random nonce.",
    code: `const ts = Date.now();\nconst nonce = Math.random().toString(36).slice(2, 10);\npm.environment.set("timestamp", String(ts));\npm.environment.set("nonce", nonce);`,
  },
  {
    id: "add-header",
    phase: "before",
    category: "Request",
    name: "Add Request Header",
    description: "Add or update a header before sending the request.",
    code: `pm.request.headers.upsert({ key: "X-Request-Id", value: String(Date.now()) });`,
  },
  {
    id: "gen-payload",
    phase: "before",
    category: "Request",
    name: "Generate JSON Payload",
    description: "Build a dynamic JSON request body with a unique email.",
    code: `const ts = Date.now();\npm.environment.set("lastEmail", \`user.\${ts}@example.com\`);\npm.request.body = JSON.stringify({\n  name: "Test User",\n  email: pm.environment.get("lastEmail")\n}, null, 2);`,
  },
  {
    id: "log-request",
    phase: "before",
    category: "Logging",
    name: "Log Request Info",
    description: "Print the request method and URL to the Console tab.",
    code: `console.log("Sending:", pm.request.method, pm.request.url);`,
  },

  // ─── After response templates ───────────────────────────────
  {
    id: "status-200",
    phase: "after",
    category: "Assertions",
    name: "Status 200 Test",
    description: "Verify the HTTP response status code is 200.",
    code: `pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`,
  },
  {
    id: "status-2xx",
    phase: "after",
    category: "Assertions",
    name: "Status is 2xx",
    description: "Verify the HTTP response status is any 2xx success code.",
    code: `pm.test("Status code is 2xx", () => {\n  pm.expect(pm.response.code).to.be.above(199);\n  pm.expect(pm.response.code).to.be.below(300);\n});`,
  },
  {
    id: "save-token",
    phase: "after",
    category: "Auth & Tokens",
    name: "Save Token from JSON",
    description: "Extract data.token from JSON response into authToken env var.",
    code: `const data = pm.response.json();\nif (data && data.token) {\n  pm.environment.set("authToken", data.token);\n  console.log("Saved authToken");\n}`,
  },
  {
    id: "json-field-equals",
    phase: "after",
    category: "Assertions",
    name: "JSON Field Equals",
    description: "Assert a specific field in the JSON response matches a value.",
    code: `pm.test("Response JSON field matches", () => {\n  const data = pm.response.json();\n  pm.expect(data.status).to.equal("ok");\n});`,
  },
  {
    id: "json-has-property",
    phase: "after",
    category: "Assertions",
    name: "JSON Has Property",
    description: "Assert the JSON response object contains an expected key.",
    code: `pm.test("Response has expected property", () => {\n  const data = pm.response.json();\n  pm.expect(data).to.have.property("id");\n});`,
  },
  {
    id: "array-not-empty",
    phase: "after",
    category: "Assertions",
    name: "JSON Array Not Empty",
    description: "Verify the JSON response is a non-empty array.",
    code: `pm.test("Response is a non-empty array", () => {\n  const data = pm.response.json();\n  pm.expect(data).to.be.an("array");\n  pm.expect(data.length).to.be.above(0);\n});`,
  },
  {
    id: "body-contains",
    phase: "after",
    category: "Assertions",
    name: "Body Contains Text",
    description: "Verify the raw response body includes a substring.",
    code: `pm.test("Body contains expected text", () => {\n  pm.expect(pm.response.text()).to.include("success");\n});`,
  },
  {
    id: "header-check",
    phase: "after",
    category: "Assertions",
    name: "Content-Type is JSON",
    description: "Verify the Content-Type response header includes application/json.",
    code: `pm.test("Content-Type is JSON", () => {\n  const ct = pm.response.headers.get("content-type") || "";\n  pm.expect(ct).to.include("application/json");\n});`,
  },
  {
    id: "log-response",
    phase: "after",
    category: "Logging",
    name: "Log Status & Body",
    description: "Print the status code and parsed JSON response to Console.",
    code: `console.log("Status:", pm.response.code);\nconsole.log("Body:", pm.response.json());`,
  },
];

const BUILDER_ACTIONS = {
  before: [
    {
      type: "set_env",
      label: "Set Environment Variable",
      defaults: { key: "myVar", valueType: "string", value: "myValue" },
    },
    {
      type: "set_col_var",
      label: "Set Collection Variable",
      defaults: { key: "myColVar", value: "myValue" },
    },
    {
      type: "set_header",
      label: "Set Request Header",
      defaults: { key: "X-Custom-Header", value: "value" },
    },
    {
      type: "remove_header",
      label: "Remove Request Header",
      defaults: { key: "X-Custom-Header" },
    },
    {
      type: "log_message",
      label: "Log to Console",
      defaults: { message: "Sending request..." },
    },
  ],
  after: [
    {
      type: "assert_status",
      label: "Check Status Code",
      defaults: { operator: "equals", expected: "200" },
    },
    {
      type: "assert_json_field",
      label: "Check JSON Field",
      defaults: { path: "id", operator: "exists", expected: "" },
    },
    {
      type: "extract_json_to_env",
      label: "Save JSON Field to Variable",
      defaults: { path: "token", varName: "authToken", scope: "environment" },
    },
    {
      type: "assert_body_contains",
      label: "Check Body Contains Text",
      defaults: { text: "ok" },
    },
    {
      type: "assert_header",
      label: "Check Response Header",
      defaults: { headerName: "content-type", operator: "includes", expected: "application/json" },
    },
    {
      type: "extract_header_to_env",
      label: "Save Header to Variable",
      defaults: { headerName: "x-request-id", varName: "lastRequestId", scope: "environment" },
    },
    {
      type: "log_response",
      label: "Log Response / Field",
      defaults: { path: "" },
    },
  ],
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

export { TEMPLATES, BUILDER_ACTIONS, getTemplatesForPhase, getTemplateById, getBuilderActionsForPhase, jsStr, buildJsonPathAccessor, parseTypedLiteral };
