import { formatValue, interpolateTemplate, getByPath } from "./helpers.js";
import { createExpect } from "./expect-eval.js";

/**
 * Execute an Evaluate block's TS/JS or FQL code.
 * Returns Postman Flows-compatible Result, Tests ([] of { name, passed, error, index, skipped }), and Evals.
 */
function executeEvaluateCode({
  code = "",
  language = "ts",
  inputs = {},
  flowVars = {},
  envVars = {},
  randomFn = Math.random,
}) {
  const tests = [];
  const logs = [];
  const varUpdates = {};
  const envUpdates = {};

  const trimmed = String(code || "").trim();
  if (!trimmed) {
    return {
      ok: true,
      result: undefined,
      tests,
      evals: { passed: 0, failed: 0, total: 0, vars: {} },
      logs,
      varUpdates,
      envUpdates,
      error: null,
    };
  }

  // FQL / expression mode: evaluate single expression with helper functions
  if (String(language).toLowerCase() === "fql") {
    try {
      const argNames = Object.keys(inputs).filter((k) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k));
      const argVals = argNames.map((k) => inputs[k]);
      const helpers = {
        $random: (arr) => (Array.isArray(arr) && arr.length ? arr[Math.min(arr.length - 1, Math.floor(randomFn() * arr.length))] : undefined),
        $first: (arr) => (Array.isArray(arr) ? arr[0] : undefined),
        $last: (arr) => (Array.isArray(arr) ? arr[arr.length - 1] : undefined),
        $count: (arr) => (Array.isArray(arr) ? arr.length : 0),
        $get: (obj, path) => getByPath(obj, path),
        $vars: { ...flowVars },
      };
      const helperNames = Object.keys(helpers);
      const helperVals = helperNames.map((k) => helpers[k]);
      const fn = new Function(...argNames, ...helperNames, `"use strict"; return (${trimmed});`);
      const result = fn(...argVals, ...helperVals);
      return {
        ok: true,
        result,
        tests,
        evals: { passed: 0, failed: 0, total: 0, vars: varUpdates },
        logs,
        varUpdates,
        envUpdates,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        result: undefined,
        tests,
        evals: { passed: 0, failed: 0, total: 0, vars: varUpdates },
        logs,
        varUpdates,
        envUpdates,
        error: err.message || String(err),
      };
    }
  }

  // TS / JS mode with full pm.test & pm.expect support
  const pm = {
    expect: createExpect,
    test(name, fn) {
      const index = tests.length;
      try {
        if (typeof fn === "function") fn();
        tests.push({
          name: String(name || `Test ${index + 1}`),
          passed: true,
          error: null,
          index,
          skipped: false,
        });
      } catch (err) {
        tests.push({
          name: String(name || `Test ${index + 1}`),
          passed: false,
          error: err?.message || String(err),
          index,
          skipped: false,
        });
      }
    },
    variables: {
      get(k) {
        return Object.prototype.hasOwnProperty.call(varUpdates, k) ? varUpdates[k] : flowVars[k];
      },
      set(k, v) {
        varUpdates[String(k)] = v;
      },
      toObject() {
        return { ...flowVars, ...varUpdates };
      },
    },
    environment: {
      get(k) {
        return Object.prototype.hasOwnProperty.call(envUpdates, k) ? envUpdates[k] : envVars[k];
      },
      set(k, v) {
        envUpdates[String(k)] = v;
      },
    },
    collectionVariables: {
      get(k) {
        return Object.prototype.hasOwnProperty.call(varUpdates, k) ? varUpdates[k] : flowVars[k];
      },
      set(k, v) {
        varUpdates[String(k)] = v;
      },
    },
  };

  pm.test.skip = function skipTest(name) {
    const index = tests.length;
    tests.push({
      name: String(name || `Test ${index + 1}`),
      passed: false,
      error: null,
      index,
      skipped: true,
    });
  };

  const customConsole = {
    log: (...args) => logs.push({ level: "log", message: args.map(formatValue).join(" "), timestamp: Date.now() }),
    info: (...args) => logs.push({ level: "info", message: args.map(formatValue).join(" "), timestamp: Date.now() }),
    warn: (...args) => logs.push({ level: "warn", message: args.map(formatValue).join(" "), timestamp: Date.now() }),
    error: (...args) => logs.push({ level: "error", message: args.map(formatValue).join(" "), timestamp: Date.now() }),
  };

  // Strip very lightweight TypeScript type annotations if user writes `const x: number = ...`
  const jsCode = trimmed;

  try {
    const validInputNames = Object.keys(inputs).filter((k) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k));
    const inputValues = validInputNames.map((k) => inputs[k]);
    const fn = new Function(
      "pm",
      "console",
      "$inputs",
      "$vars",
      "$random",
      ...validInputNames,
      `"use strict";\n${jsCode}`
    );
    const randomHelper = (arr) =>
      Array.isArray(arr) && arr.length ? arr[Math.min(arr.length - 1, Math.floor(randomFn() * arr.length))] : undefined;

    const result = fn(pm, customConsole, inputs, { ...flowVars }, randomHelper, ...inputValues);
    const passedCount = tests.filter((t) => t.passed).length;
    const failedCount = tests.filter((t) => !t.passed && !t.skipped).length;

    return {
      ok: true,
      result,
      tests,
      evals: {
        passed: passedCount,
        failed: failedCount,
        total: tests.length,
        vars: { ...varUpdates },
      },
      logs,
      varUpdates,
      envUpdates,
      error: null,
    };
  } catch (err) {
    const passedCount = tests.filter((t) => t.passed).length;
    const failedCount = tests.filter((t) => !t.passed && !t.skipped).length;
    return {
      ok: false,
      result: undefined,
      tests,
      evals: {
        passed: passedCount,
        failed: failedCount,
        total: tests.length,
        vars: { ...varUpdates },
      },
      logs,
      varUpdates,
      envUpdates,
      error: err.message || String(err),
    };
  }
}

function evaluateConditionBlock(data, incomingValue, vars) {
  const mode = data.mode || "expression";
  if (mode === "expression") {
    const expr = String(data.expression || "Boolean(value)").trim();
    try {
      const fn = new Function("value", "vars", "get", `"use strict"; return Boolean(${expr});`);
      return { ok: true, result: fn(incomingValue, vars, getByPath) };
    } catch (err) {
      return { ok: false, result: false, error: err.message || String(err) };
    }
  }

  const actual = data.path ? getByPath(incomingValue, data.path) : incomingValue;
  const expected = interpolateTemplate(String(data.expected ?? ""), vars);
  const op = data.operator || "equals";
  let result = false;
  if (op === "equals") result = String(actual) === expected;
  else if (op === "not_equals") result = String(actual) !== expected;
  else if (op === "contains") result = String(actual ?? "").includes(expected);
  else if (op === "gt") result = Number(actual) > Number(expected);
  else if (op === "gte") result = Number(actual) >= Number(expected);
  else if (op === "lt") result = Number(actual) < Number(expected);
  else if (op === "lte") result = Number(actual) <= Number(expected);
  else if (op === "exists") result = actual !== undefined && actual !== null && actual !== "";
  else if (op === "truthy") result = Boolean(actual);
  return { ok: true, result, actual, expected };
}

export { executeEvaluateCode, evaluateConditionBlock };
