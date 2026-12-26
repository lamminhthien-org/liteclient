/**
 * @fileoverview Lightweight Postman-compatible pre-request and post-response script engine.
 *
 * Provides variable map normalization, scope resolution (collection vs. environment),
 * `{{variable}}` template interpolation, sandboxed script execution with `pm.*` APIs
 * (`pm.environment`, `pm.collectionVariables`, `pm.variables`, `pm.request`, `pm.response`,
 * `pm.test`, `pm.expect`), and script extraction from Postman v2.1 / v3 items.
 *
 * @example
 * // Node.js (CommonJS / ESM)
 * const ScriptsEngine = require("./scripts-engine.js");
 * const url = ScriptsEngine.interpolateVariables("{{host}}/users", { host: "https://api.example.com" });
 * const res = ScriptsEngine.runScript(
 *   'pm.test("200 OK", () => pm.response.to.have.status(200));',
 *   { response: { code: 200, status: "OK", body: "{}" } }
 * );
 *
 * @example
 * // Browser global
 * window.ScriptsEngine.interpolateVariables("Bearer {{token}}", { token: "abc" });
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ScriptsEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
      return Number.isNaN(a) && Number.isNaN(b);
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }

  function formatValue(val) {
    if (typeof val === "string") return val;
    if (val === undefined) return "undefined";
    if (val === null) return "null";
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }

  /**
   * Normalize a raw variables collection (array of `{ key, value, currentValue, disabled }`
   * entries or key-value object map) into a flat `{ [key]: string }` map, skipping disabled entries.
   *
   * @param {Array<Object>|Record<string, *>|null|undefined} raw - Raw variables list or map.
   * @returns {Record<string, string>} Normalized variable key-to-string-value map.
   * @example
   * normalizeVariablesMap([{ key: "HOST", value: "http://localhost:3000" }]);
   * // => { HOST: "http://localhost:3000" }
   */
  function normalizeVariablesMap(raw) {
    const out = {};
    if (!raw) return out;
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.disabled === true || entry.enabled === false) continue;
        const key = String(entry.key ?? entry.name ?? "").trim();
        if (!key) continue;
        const val = entry.currentValue ?? entry.value ?? "";
        out[key] = typeof val === "string" ? val : String(val ?? "");
      }
      return out;
    }
    if (typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        const key = String(k).trim();
        if (!key) continue;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          if (v.disabled === true || v.enabled === false) continue;
          const val = v.currentValue ?? v.value ?? "";
          out[key] = typeof val === "string" ? val : String(val ?? "");
        } else if (v !== undefined && v !== null) {
          out[key] = String(v);
        }
      }
    }
    return out;
  }

  /**
   * Merge collection-scoped and environment-scoped variables with environment variables
   * taking precedence over collection variables.
   *
   * @param {Record<string, *>|null|undefined} collectionVars - Collection-level variables.
   * @param {Record<string, *>|null|undefined} envVars - Environment-level variables (higher precedence).
   * @returns {{ merged: Record<string, string>, details: Record<string, { value: string, scope: "collection"|"environment" }> }}
   *   Merged values and per-key scope metadata.
   * @example
   * resolveVariableScopes({ HOST: "http://col", ID: "1" }, { ID: "2" });
   * // => { merged: { HOST: "http://col", ID: "2" }, details: { ... } }
   */
  function resolveVariableScopes(collectionVars, envVars) {
    const col = collectionVars && typeof collectionVars === "object" ? collectionVars : {};
    const env = envVars && typeof envVars === "object" ? envVars : {};
    const merged = {};
    const details = {};

    for (const [k, v] of Object.entries(col)) {
      if (v !== undefined && v !== null) {
        merged[k] = String(v);
        details[k] = { value: String(v), scope: "collection" };
      }
    }
    for (const [k, v] of Object.entries(env)) {
      if (v !== undefined && v !== null) {
        merged[k] = String(v);
        details[k] = { value: String(v), scope: "environment" };
      }
    }
    return { merged, details };
  }

  /**
   * Replace `{{varName}}` placeholders in a template string using the provided variable map.
   * Unknown or nullish keys are left untouched. Non-string inputs are returned as-is.
   *
   * @param {*} template - Input string containing `{{key}}` placeholders.
   * @param {Record<string, *>|null|undefined} vars - Variable lookup map.
   * @returns {*} Interpolated string, or the original value if `template` is not a string.
   * @example
   * interpolateVariables("{{baseUrl}}/users/{{id}}", { baseUrl: "https://api.test", id: 7 });
   * // => "https://api.test/users/7"
   */
  function interpolateVariables(template, vars) {
    if (typeof template !== "string") return template;
    if (!vars || typeof vars !== "object") return template;
    return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
        return String(vars[key]);
      }
      return match;
    });
  }

  function createHeadersObject(rawHeaders) {
    const obj = {};
    if (Array.isArray(rawHeaders)) {
      for (const entry of rawHeaders) {
        if (Array.isArray(entry) && entry[0]) {
          obj[String(entry[0])] = String(entry[1] ?? "");
        } else if (entry && typeof entry === "object" && (entry.key || entry.name)) {
          obj[String(entry.key ?? entry.name)] = String(entry.value ?? "");
        }
      }
    } else if (rawHeaders && typeof rawHeaders === "object") {
      for (const [k, v] of Object.entries(rawHeaders)) {
        obj[k] = String(v ?? "");
      }
    }

    Object.defineProperties(obj, {
      add: {
        enumerable: false,
        value(header) {
          if (header && header.key) {
            obj[String(header.key)] = String(header.value ?? "");
          }
        },
      },
      upsert: {
        enumerable: false,
        value(header) {
          if (header && header.key) {
            obj[String(header.key)] = String(header.value ?? "");
          }
        },
      },
      get: {
        enumerable: false,
        value(name) {
          const target = String(name || "").toLowerCase();
          for (const [k, v] of Object.entries(obj)) {
            if (k.toLowerCase() === target) return v;
          }
          return undefined;
        },
      },
      remove: {
        enumerable: false,
        value(name) {
          const target = String(name || "").toLowerCase();
          for (const k of Object.keys(obj)) {
            if (k.toLowerCase() === target) delete obj[k];
          }
        },
      },
      toObject: {
        enumerable: false,
        value() {
          return { ...obj };
        },
      },
    });

    return obj;
  }

  function createExpect(actual) {
    let negated = false;

    function assert(condition, msg, negMsg) {
      const pass = negated ? !condition : Boolean(condition);
      if (!pass) {
        throw new Error(negated ? negMsg : msg);
      }
    }

    const chain = {
      get to() {
        return chain;
      },
      get be() {
        return chain;
      },
      get have() {
        return chain;
      },
      get not() {
        negated = !negated;
        return chain;
      },
      get ok() {
        assert(
          Boolean(actual),
          `Expected ${formatValue(actual)} to be truthy`,
          `Expected ${formatValue(actual)} not to be truthy`
        );
        return chain;
      },
      get true() {
        assert(
          actual === true,
          `Expected ${formatValue(actual)} to be true`,
          `Expected ${formatValue(actual)} not to be true`
        );
        return chain;
      },
      get false() {
        assert(
          actual === false,
          `Expected ${formatValue(actual)} to be false`,
          `Expected ${formatValue(actual)} not to be false`
        );
        return chain;
      },
      get null() {
        assert(
          actual === null,
          `Expected ${formatValue(actual)} to be null`,
          `Expected ${formatValue(actual)} not to be null`
        );
        return chain;
      },
      get undefined() {
        assert(
          actual === undefined,
          `Expected ${formatValue(actual)} to be undefined`,
          `Expected ${formatValue(actual)} not to be undefined`
        );
        return chain;
      },
      equal(expected) {
        assert(
          actual === expected,
          `Expected ${formatValue(actual)} to equal ${formatValue(expected)}`,
          `Expected ${formatValue(actual)} not to equal ${formatValue(expected)}`
        );
        return chain;
      },
      eql(expected) {
        assert(
          deepEqual(actual, expected),
          `Expected ${formatValue(actual)} to deeply equal ${formatValue(expected)}`,
          `Expected ${formatValue(actual)} not to deeply equal ${formatValue(expected)}`
        );
        return chain;
      },
      property(prop, expectedVal) {
        const hasProp =
          actual !== null &&
          actual !== undefined &&
          (typeof actual === "object" || typeof actual === "function") &&
          prop in actual;
        if (arguments.length >= 2) {
          const matches = hasProp && deepEqual(actual[prop], expectedVal);
          assert(
            matches,
            `Expected ${formatValue(actual)} to have property "${prop}" with value ${formatValue(expectedVal)}`,
            `Expected ${formatValue(actual)} not to have property "${prop}" with value ${formatValue(expectedVal)}`
          );
        } else {
          assert(
            hasProp,
            `Expected ${formatValue(actual)} to have property "${prop}"`,
            `Expected ${formatValue(actual)} not to have property "${prop}"`
          );
        }
        return chain;
      },
      include(val) {
        let found = false;
        if (typeof actual === "string") {
          found = actual.includes(String(val));
        } else if (Array.isArray(actual)) {
          found = actual.some((item) => deepEqual(item, val));
        } else if (actual && typeof actual === "object" && val && typeof val === "object") {
          found = Object.keys(val).every((k) => deepEqual(actual[k], val[k]));
        }
        assert(
          found,
          `Expected ${formatValue(actual)} to include ${formatValue(val)}`,
          `Expected ${formatValue(actual)} not to include ${formatValue(val)}`
        );
        return chain;
      },
      a(typeName) {
        const expected = String(typeName).toLowerCase();
        let actualType;
        if (actual === null) actualType = "null";
        else if (Array.isArray(actual)) actualType = "array";
        else actualType = typeof actual;
        assert(
          actualType === expected,
          `Expected ${formatValue(actual)} to be a ${expected}, got ${actualType}`,
          `Expected ${formatValue(actual)} not to be a ${expected}`
        );
        return chain;
      },
      an(typeName) {
        return chain.a(typeName);
      },
      above(n) {
        assert(
          typeof actual === "number" && actual > n,
          `Expected ${formatValue(actual)} to be above ${n}`,
          `Expected ${formatValue(actual)} not to be above ${n}`
        );
        return chain;
      },
      below(n) {
        assert(
          typeof actual === "number" && actual < n,
          `Expected ${formatValue(actual)} to be below ${n}`,
          `Expected ${formatValue(actual)} not to be below ${n}`
        );
        return chain;
      },
    };

    return chain;
  }

  /**
   * Execute a Postman-compatible pre-request or post-response JavaScript snippet with a
   * `pm` API object and captured `console`.
   *
   * @param {string} code - JavaScript source code to execute.
   * @param {Object} [context={}] - Execution context.
   * @param {Record<string, *>} [context.vars] - Environment variables (alias: `context.environment`).
   * @param {Record<string, *>} [context.environment] - Alias for `context.vars`.
   * @param {Record<string, *>} [context.collectionVars] - Collection-level variables.
   * @param {Object} [context.request] - Request object `{ url, method, headers, body }` mutable by pre-request scripts.
   * @param {Object} [context.response] - Response object `{ code, status, headers, body }` for post-response scripts.
   * @returns {{
   *   ok: boolean,
   *   error: string|null,
   *   tests: Array<{ name: string, passed: boolean, error: string|null }>,
   *   logs: string[],
   *   updatedVars: Record<string, *>,
   *   updatedCollectionVars: Record<string, *>,
   *   mutatedRequest: { url: string, method: string, headers: Record<string, string>, body: * }
   * }} Script execution result including assertion outcomes, console output, and updated variables.
   * @example
   * const res = runScript('pm.environment.set("token", pm.response.json().token);', {
   *   vars: {},
   *   response: { code: 200, status: "OK", body: '{"token":"abc"}' },
   * });
   */
  function runScript(code, context = {}) {
    const vars = { ...(context.vars || context.environment || {}) };
    const colVars = { ...(context.collectionVars || {}) };
    const tests = [];
    const logs = [];

    const reqInput = context.request || {};
    const mutatedRequest = {
      url: reqInput.url ?? "",
      method: reqInput.method ?? "GET",
      headers: createHeadersObject(reqInput.headers),
      body: reqInput.body ?? "",
    };

    if (!code || !String(code).trim()) {
      return {
        ok: true,
        error: null,
        tests,
        logs,
        updatedVars: vars,
        updatedCollectionVars: colVars,
        mutatedRequest: {
          url: mutatedRequest.url,
          method: mutatedRequest.method,
          headers: mutatedRequest.headers.toObject(),
          body: mutatedRequest.body,
        },
      };
    }

    const capturedConsole = {
      log: (...args) => logs.push(args.map(formatValue).join(" ")),
      info: (...args) => logs.push(args.map(formatValue).join(" ")),
      warn: (...args) => logs.push(`[warn] ${args.map(formatValue).join(" ")}`),
      error: (...args) => logs.push(`[error] ${args.map(formatValue).join(" ")}`),
    };

    const envApi = {
      get: (k) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : undefined),
      set: (k, v) => {
        vars[String(k)] = v;
      },
      unset: (k) => {
        delete vars[String(k)];
      },
      has: (k) => Object.prototype.hasOwnProperty.call(vars, k),
      toObject: () => ({ ...vars }),
    };

    const collectionVarsApi = {
      get: (k) => (Object.prototype.hasOwnProperty.call(colVars, k) ? colVars[k] : undefined),
      set: (k, v) => {
        colVars[String(k)] = v;
      },
      unset: (k) => {
        delete colVars[String(k)];
      },
      has: (k) => Object.prototype.hasOwnProperty.call(colVars, k),
      toObject: () => ({ ...colVars }),
    };

    const variablesApi = {
      get: (k) =>
        Object.prototype.hasOwnProperty.call(vars, k)
          ? vars[k]
          : Object.prototype.hasOwnProperty.call(colVars, k)
          ? colVars[k]
          : undefined,
      set: envApi.set,
      unset: envApi.unset,
      has: (k) =>
        Object.prototype.hasOwnProperty.call(vars, k) ||
        Object.prototype.hasOwnProperty.call(colVars, k),
      replaceIn: (str) => interpolateVariables(str, { ...colVars, ...vars }),
    };

    let responseApi = undefined;
    if (context.response) {
      const rawBody =
        typeof context.response.body === "string"
          ? context.response.body
          : context.response.body != null
          ? JSON.stringify(context.response.body)
          : "";
      const resCode = context.response.code ?? context.response.statusCode ?? 0;
      const resStatus = context.response.status ?? context.response.statusText ?? "";
      responseApi = {
        code: resCode,
        status: resStatus,
        headers: createHeadersObject(context.response.headers),
        text: () => rawBody,
        json: () => JSON.parse(rawBody),
        to: {
          have: {
            status(expected) {
              if (typeof expected === "number") {
                createExpect(resCode).to.equal(expected);
              } else {
                createExpect(resStatus).to.equal(expected);
              }
            },
          },
        },
      };
    }

    const pm = {
      environment: envApi,
      collectionVariables: collectionVarsApi,
      variables: variablesApi,
      request: mutatedRequest,
      response: responseApi,
      test(name, fn) {
        try {
          fn();
          tests.push({ name: String(name), passed: true, error: null });
        } catch (err) {
          tests.push({
            name: String(name),
            passed: false,
            error: err && err.message ? err.message : String(err),
          });
        }
      },
      expect: createExpect,
    };

    try {
      const fn = new Function("pm", "console", String(code));
      fn(pm, capturedConsole);
      return {
        ok: true,
        error: null,
        tests,
        logs,
        updatedVars: vars,
        updatedCollectionVars: colVars,
        mutatedRequest: {
          url: mutatedRequest.url,
          method: mutatedRequest.method,
          headers: mutatedRequest.headers.toObject(),
          body: mutatedRequest.body,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : String(err),
        tests,
        logs,
        updatedVars: vars,
        updatedCollectionVars: colVars,
        mutatedRequest: {
          url: mutatedRequest.url,
          method: mutatedRequest.method,
          headers: mutatedRequest.headers.toObject(),
          body: mutatedRequest.body,
        },
      };
    }
  }

  function extractScriptText(entry) {
    if (!entry) return "";
    if (typeof entry === "string") return entry;
    if (Array.isArray(entry)) return entry.join("\n");
    if (typeof entry.code === "string") return entry.code;
    if (typeof entry.script === "string") return entry.script;
    if (Array.isArray(entry.exec)) return entry.exec.join("\n");
    if (typeof entry.exec === "string") return entry.exec;
    if (entry.script && Array.isArray(entry.script.exec)) return entry.script.exec.join("\n");
    if (entry.script && typeof entry.script.exec === "string") return entry.script.exec;
    return "";
  }

  /**
   * Extract `beforeRequest` (pre-request) and `afterResponse` (test) script strings
   * from a collection item in Postman v3 (`scripts` object/array) or v2.1 (`event` array) format.
   *
   * @param {Object|null|undefined} item - Collection request or folder item.
   * @returns {{ beforeRequest: string, afterResponse: string }} Extracted script source strings.
   * @example
   * extractScriptsFromItem({
   *   event: [{ listen: "test", script: { exec: ["pm.test('ok', () => {});"] } }]
   * });
   * // => { beforeRequest: "", afterResponse: "pm.test('ok', () => {});" }
   */
  function extractScriptsFromItem(item) {
    const result = { beforeRequest: "", afterResponse: "" };
    if (!item || typeof item !== "object") return result;

    // Postman V3 `scripts` object or array
    if (item.scripts) {
      if (Array.isArray(item.scripts)) {
        for (const s of item.scripts) {
          const kind = (s.type || s.listen || "").toLowerCase();
          const code = extractScriptText(s);
          if (kind === "beforerequest" || kind === "before_request" || kind === "prerequest") {
            result.beforeRequest = code;
          } else if (
            kind === "afterresponse" ||
            kind === "after_response" ||
            kind === "postresponse" ||
            kind === "post_response" ||
            kind === "test"
          ) {
            result.afterResponse = code;
          }
        }
      } else if (typeof item.scripts === "object") {
        result.beforeRequest = extractScriptText(
          item.scripts.beforeRequest ??
            item.scripts.preRequest ??
            item.scripts.prerequest ??
            item.scripts.before_request
        );
        result.afterResponse = extractScriptText(
          item.scripts.afterResponse ??
            item.scripts.postResponse ??
            item.scripts.test ??
            item.scripts.after_response ??
            item.scripts.post_response
        );
      }
    }

    // Postman V2.1 `event` array fallback
    if (Array.isArray(item.event)) {
      for (const ev of item.event) {
        const listen = (ev.listen || "").toLowerCase();
        const code = extractScriptText(ev.script || ev);
        if (listen === "prerequest" && !result.beforeRequest) {
          result.beforeRequest = code;
        } else if (listen === "test" && !result.afterResponse) {
          result.afterResponse = code;
        }
      }
    }

    return result;
  }

  return {
    normalizeVariablesMap,
    resolveVariableScopes,
    interpolateVariables,
    runScript,
    extractScriptsFromItem,
  };
});
