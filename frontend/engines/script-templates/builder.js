import { jsStr, buildJsonPathAccessor, parseTypedLiteral } from "./templates.js";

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

  // After response actions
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
          `});`,
        ].join("\n");
      }
      if (op === "not_equals") {
        return [
          `pm.test("Status code is not ${safeCode}", () => {`,
          `  pm.expect(pm.response.code).to.not.equal(${safeCode});`,
          `});`,
        ].join("\n");
      }
      return [
        `pm.test("Status code is ${safeCode}", () => {`,
        `  pm.expect(pm.response.code).to.equal(${safeCode});`,
        `});`,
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
          `});`,
        ].join("\n");
      }
      if (op === "equals") {
        return [
          `pm.test(${jsStr(`JSON ${labelPath} equals ${step.expected ?? ""}`)}, () => {`,
          `  const data = pm.response.json();`,
          `  pm.expect(${accessor}).to.equal(${parseTypedLiteral(step.expected)});`,
          `});`,
        ].join("\n");
      }
      if (op === "not_equals") {
        return [
          `pm.test(${jsStr(`JSON ${labelPath} does not equal ${step.expected ?? ""}`)}, () => {`,
          `  const data = pm.response.json();`,
          `  pm.expect(${accessor}).to.not.equal(${parseTypedLiteral(step.expected)});`,
          `});`,
        ].join("\n");
      }
      if (op === "includes") {
        return [
          `pm.test(${jsStr(`JSON ${labelPath} includes ${step.expected ?? ""}`)}, () => {`,
          `  const data = pm.response.json();`,
          `  pm.expect(${accessor}).to.include(${jsStr(step.expected ?? "")});`,
          `});`,
        ].join("\n");
      }
      if (op === "is_array") {
        return [
          `pm.test(${jsStr(`JSON ${labelPath} is an array`)}, () => {`,
          `  const data = pm.response.json();`,
          `  pm.expect(${accessor}).to.be.an("array");`,
          `});`,
        ].join("\n");
      }
      if (op === "not_empty") {
        return [
          `pm.test(${jsStr(`JSON ${labelPath} is not empty`)}, () => {`,
          `  const data = pm.response.json();`,
          `  const val = ${accessor};`,
          `  pm.expect(val).to.be.ok;`,
          `  if (Array.isArray(val) || typeof val === "string") pm.expect(val.length).to.be.above(0);`,
          `});`,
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
        `})();`,
      ].join("\n");
    }
    case "assert_body_contains": {
      const text = String(step.text ?? "");
      return [
        `pm.test(${jsStr(`Body contains "${text}"`)}, () => {`,
        `  pm.expect(pm.response.text()).to.include(${jsStr(text)});`,
        `});`,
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
          `});`,
        ].join("\n");
      }
      if (op === "includes") {
        return [
          `pm.test(${jsStr(`Header ${headerName} includes ${step.expected ?? ""}`)}, () => {`,
          `  pm.expect(pm.response.headers.get(${jsStr(headerName)}) || "").to.include(${jsStr(step.expected ?? "")});`,
          `});`,
        ].join("\n");
      }
      return [
        `pm.test(${jsStr(`Header ${headerName} exists`)}, () => {`,
        `  pm.expect(pm.response.headers.get(${jsStr(headerName)})).to.not.be.undefined;`,
        `});`,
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
        `})();`,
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
  const blocks = steps
    .map((step) => generateStepCode(phase, step))
    .filter((code) => Boolean(code && code.trim()));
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
  const fields = Array.isArray(contract.schema?.responseFields)
    ? contract.schema.responseFields
    : [];
  return fields.map((f) => f.path).filter(Boolean);
}

export { generateStepCode, generateScriptFromSteps, serializeScriptsForStorage, extractContractFieldPaths };
