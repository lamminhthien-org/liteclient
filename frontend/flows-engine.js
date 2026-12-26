/**
 * @fileoverview Portable Postman Flows execution engine (UMD: CommonJS & browser global `FlowsEngine`).
 *
 * Provides graph-based flow execution (`runFlow`), expression and `pm.test`/`pm.expect` evaluation
 * (`executeEvaluateCode`, `createExpect`), response path extraction and discovery
 * (`extractValueByRule`, `discoverResponsePaths`), legacy API Journey migration
 * (`migrateJourneyToFlow`), persistence helpers (`loadFlows`, `saveFlows`), and collection export
 * (`buildLocalCollectionFromFlow`, `buildPostmanV21CollectionFromFlow`).
 *
 * @example
 * const FlowsEngine = require("./flows-engine.js");
 * const flow = FlowsEngine.createEchoDemoFlow();
 * const summary = await FlowsEngine.runFlow({
 *   flow,
 *   sendRequest: async ({ method, url, headers, body }) => {
 *     const res = await fetch(url, { method, headers, body });
 *     return {
 *       status: res.status,
 *       statusText: res.statusText,
 *       headers: Object.fromEntries(res.headers.entries()),
 *       bodyText: await res.text(),
 *     };
 *   },
 * });
 * console.log(summary.ok, summary.tests);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FlowsEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  /** @type {string} LocalStorage key used to persist Flows definitions. */
  const STORAGE_KEY = "postman-lightweight.flows.v1";
  /** @type {string} Legacy LocalStorage key used for automatic API Journey migration. */
  const LEGACY_JOURNEY_STORAGE_KEY = "postman-lightweight.api-journeys.v1";

  /**
   * Perform a recursive structural equality check for primitives, arrays, and plain objects.
   * @param {*} a - First value to compare.
   * @param {*} b - Second value to compare.
   * @returns {boolean} True when `a` and `b` are deeply equal.
   */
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

  /**
   * Convert any value into a human-readable string for assertion messages and logs.
   * @param {*} val - Value to format.
   * @returns {string} String representation of `val`.
   */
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
   * Replace `{{variable}}` placeholders in a string with values from `vars`.
   * Unresolved placeholders are left intact. Non-string inputs are returned unchanged.
   * @param {*} text - Template string to interpolate.
   * @param {Record<string, *>} vars - Variable lookup map.
   * @returns {*} Interpolated string, or the original value if `text` is not a string.
   */
  function interpolateTemplate(text, vars) {
    if (typeof text !== "string") return text;
    if (!vars || typeof vars !== "object") return text;
    return text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
        return String(vars[key]);
      }
      return match;
    });
  }

  /**
   * Parse a dot/bracket property path (e.g. `"$.items[0].name"`, `"users[*].id"`) into path tokens.
   * @param {string} path - Property path expression.
   * @returns {Array<string|number>} Ordered list of property keys, numeric indices, or `"*"` wildcards.
   */
  function splitPath(path) {
    if (!path || typeof path !== "string") return [];
    const tokens = [];
    const cleaned = path.replace(/^\$\.?/, "").trim();
    if (!cleaned) return tokens;
    const regex = /([^.[\]]+)|\[(\d+|\*)\]/g;
    let m;
    while ((m = regex.exec(cleaned)) !== null) {
      if (m[1] !== undefined) tokens.push(m[1]);
      else if (m[2] !== undefined) tokens.push(m[2] === "*" ? "*" : Number(m[2]));
    }
    return tokens;
  }

  /**
   * Read a nested property from an object or array using a dot/bracket path expression.
   * @param {*} obj - Root object or array to traverse.
   * @param {string} path - Dot/bracket path (e.g. `"data.items[0].id"` or `"$"`).
   * @returns {*} Resolved value, or `undefined` if any segment is missing.
   */
  function getByPath(obj, path) {
    if (obj === null || obj === undefined) return undefined;
    if (!path || path === "$" || path === ".") return obj;
    const tokens = splitPath(path);
    let cur = obj;
    for (const token of tokens) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[token];
    }
    return cur;
  }

  /**
   * Look up an HTTP header value case-insensitively from an object map, tuple array, or `{ key, value }` array.
   * @param {Record<string, *>|Array} headers - Header map or array of header entries.
   * @param {string} name - Header name to search for.
   * @returns {*} Matching header value, or `undefined` if not found.
   */
  function getHeaderCaseInsensitive(headers, name) {
    if (!headers || !name) return undefined;
    const target = String(name).toLowerCase();
    if (Array.isArray(headers)) {
      for (const entry of headers) {
        if (Array.isArray(entry) && String(entry[0] || "").toLowerCase() === target) {
          return entry[1];
        }
        if (entry && typeof entry === "object" && String(entry.key || entry.name || "").toLowerCase() === target) {
          return entry.value;
        }
      }
      return undefined;
    }
    if (typeof headers === "object") {
      for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === target) return v;
      }
    }
    return undefined;
  }

  /**
   * Normalize raw header definitions (array of header rows or key-value map) into a flat header object
   * with `{{var}}` templates interpolated and disabled/empty entries omitted.
   * @param {Array<{key?: string, name?: string, value?: *, enabled?: boolean, disabled?: boolean}>|Record<string, *>} rawHeaders - Raw header configuration.
   * @param {Record<string, *>} vars - Variables used for template interpolation.
   * @returns {Record<string, string>} Normalized header map ready for request dispatch.
   */
  function normalizeHeadersForSend(rawHeaders, vars) {
    const out = {};
    if (Array.isArray(rawHeaders)) {
      for (const h of rawHeaders) {
        if (!h || h.enabled === false || h.disabled === true) continue;
        const key = String(h.key || h.name || "").trim();
        if (!key) continue;
        out[key] = interpolateTemplate(String(h.value ?? ""), vars);
      }
    } else if (rawHeaders && typeof rawHeaders === "object") {
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (!k) continue;
        out[k] = interpolateTemplate(String(v ?? ""), vars);
      }
    }
    return out;
  }

  /**
   * Extract a value from an HTTP response using a declarative extraction rule.
   * Supports `"status"`, `"header"`, and `"body"` sources, with `"exact"`, `"random"`,
   * `"first"`, `"last"`, and `"index"` array selection modes.
   * @param {{status?: number, headers?: Record<string, *>|Array, json?: *, body?: *}} response - Normalized HTTP response.
   * @param {{variableName: string, source?: string, mode?: string, path?: string, arrayPath?: string, itemPath?: string, index?: number}} rule - Extraction rule definition.
   * @param {() => number} [randomFn=Math.random] - Random number generator in `[0, 1)` used by `"random"` mode.
   * @returns {{ok: boolean, value?: string, rawValue?: *, pickedIndex?: number, arrayLength?: number, error?: string}} Extraction result.
   */
  function extractValueByRule(response, rule, randomFn = Math.random) {
    if (!rule || !rule.variableName) {
      return { ok: false, error: "Extraction rule missing variableName" };
    }
    const source = rule.source || "body";
    if (source === "status") {
      return { ok: true, value: String(response.status ?? ""), rawValue: response.status };
    }
    if (source === "header") {
      const val = getHeaderCaseInsensitive(response.headers, rule.path);
      if (val === undefined) {
        return { ok: false, error: `Header '${rule.path}' not found` };
      }
      return { ok: true, value: String(val), rawValue: val };
    }

    const body = response.json !== undefined ? response.json : response.body;
    const mode = rule.mode || "exact";

    if (mode === "exact") {
      const val = getByPath(body, rule.path);
      if (val === undefined) {
        return { ok: false, error: `Path '${rule.path}' not found in response body` };
      }
      return {
        ok: true,
        value: typeof val === "object" && val !== null ? JSON.stringify(val) : String(val),
        rawValue: val,
      };
    }

    const arrPath = rule.arrayPath !== undefined ? rule.arrayPath : rule.path;
    const arr = arrPath ? getByPath(body, arrPath) : body;
    if (!Array.isArray(arr) || arr.length === 0) {
      return {
        ok: false,
        error: `Array at '${arrPath || "$"}' is missing or empty`,
      };
    }

    let pickedIndex = 0;
    if (mode === "random") {
      const r = Number(randomFn());
      pickedIndex = Math.min(arr.length - 1, Math.max(0, Math.floor(r * arr.length)));
    } else if (mode === "first") {
      pickedIndex = 0;
    } else if (mode === "last") {
      pickedIndex = arr.length - 1;
    } else if (mode === "index") {
      const idx = Number(rule.index ?? 0);
      if (!Number.isInteger(idx) || idx < 0 || idx >= arr.length) {
        return { ok: false, error: `Index ${idx} out of bounds (length ${arr.length})` };
      }
      pickedIndex = idx;
    }

    const pickedItem = arr[pickedIndex];
    const finalVal = rule.itemPath ? getByPath(pickedItem, rule.itemPath) : pickedItem;
    if (finalVal === undefined) {
      return {
        ok: false,
        error: `Property '${rule.itemPath}' not found on array item [${pickedIndex}]`,
      };
    }

    return {
      ok: true,
      value: typeof finalVal === "object" && finalVal !== null ? JSON.stringify(finalVal) : String(finalVal),
      rawValue: finalVal,
      pickedIndex,
      arrayLength: arr.length,
    };
  }

  /**
   * Traverse a parsed response payload to discover candidate scalar and array-item extraction paths.
   * @param {*} data - Parsed JSON object or array to inspect.
   * @param {number} [maxDepth=4] - Maximum nesting depth to traverse.
   * @returns {{exact: Array<object>, arrayItems: Array<object>}} Discovered exact and array-item path descriptors.
   */
  function discoverResponsePaths(data, maxDepth = 4) {
    const exact = [];
    const arrayItems = [];
    const seenExact = new Set();
    const seenArray = new Set();

    function walk(node, prefix, depth) {
      if (depth > maxDepth || node === null || node === undefined) return;
      if (Array.isArray(node)) {
        const arrPath = prefix || "";
        if (node.length > 0) {
          const sample = node[0];
          if (sample !== null && typeof sample === "object" && !Array.isArray(sample)) {
            for (const [k, v] of Object.entries(sample)) {
              if (v === null || typeof v !== "object") {
                const key = `${arrPath}|${k}`;
                if (!seenArray.has(key)) {
                  seenArray.add(key);
                  arrayItems.push({
                    label: arrPath ? `${arrPath}[*].${k}` : `[*].${k}`,
                    arrayPath: arrPath,
                    itemPath: k,
                    sampleValue: v,
                    arrayLength: node.length,
                    valueType: typeof v,
                  });
                }
              }
            }
          } else {
            const key = `${arrPath}|`;
            if (!seenArray.has(key)) {
              seenArray.add(key);
              arrayItems.push({
                label: arrPath ? `${arrPath}[*]` : `[*]`,
                arrayPath: arrPath,
                itemPath: "",
                sampleValue: sample,
                arrayLength: node.length,
                valueType: typeof sample,
              });
            }
          }
        }
        return;
      }
      if (typeof node === "object") {
        for (const [k, v] of Object.entries(node)) {
          const nextPath = prefix ? `${prefix}.${k}` : k;
          if (v === null || typeof v !== "object") {
            if (!seenExact.has(nextPath)) {
              seenExact.add(nextPath);
              exact.push({
                label: nextPath,
                path: nextPath,
                sampleValue: v,
                valueType: v === null ? "null" : typeof v,
              });
            }
          } else {
            walk(v, nextPath, depth + 1);
          }
        }
      }
    }

    walk(data, "", 0);
    return { exact, arrayItems };
  }

  /**
   * Create a Chai-style assertion chain compatible with Postman's `pm.expect(actual)`.
   * Supports negation (`.not`), language chains (`.to`, `.be`, `.have`, etc.), and matchers
   * (`.equal`, `.eql`, `.above`, `.below`, `.least`, `.most`, `.include`, `.property`,
   * `.lengthOf`, `.a`/`.an`, `.match`, `.oneOf`, `.ok`, `.true`, `.false`, `.null`, `.undefined`, `.empty`).
   * @param {*} actual - Actual value under test.
   * @returns {object} Chainable assertion object that throws an `Error` on failed assertions.
   */
  function createExpect(actual) {
    let negated = false;
    function assert(condition, msg, negMsg) {
      const pass = negated ? !condition : Boolean(condition);
      if (!pass) {
        throw new Error(negated ? negMsg : msg);
      }
    }

    const chain = {
      get to() { return chain; },
      get be() { return chain; },
      get been() { return chain; },
      get is() { return chain; },
      get that() { return chain; },
      get which() { return chain; },
      get and() { return chain; },
      get has() { return chain; },
      get have() { return chain; },
      get with() { return chain; },
      get at() { return chain; },
      get of() { return chain; },
      get same() { return chain; },
      get not() {
        negated = !negated;
        return chain;
      },
      get ok() {
        assert(Boolean(actual), `Expected ${formatValue(actual)} to be truthy`, `Expected ${formatValue(actual)} not to be truthy`);
        return chain;
      },
      get true() {
        assert(actual === true, `Expected ${formatValue(actual)} to be true`, `Expected ${formatValue(actual)} not to be true`);
        return chain;
      },
      get false() {
        assert(actual === false, `Expected ${formatValue(actual)} to be false`, `Expected ${formatValue(actual)} not to be false`);
        return chain;
      },
      get null() {
        assert(actual === null, `Expected ${formatValue(actual)} to be null`, `Expected ${formatValue(actual)} not to be null`);
        return chain;
      },
      get undefined() {
        assert(actual === undefined, `Expected ${formatValue(actual)} to be undefined`, `Expected ${formatValue(actual)} not to be undefined`);
        return chain;
      },
      get empty() {
        const isEmpty =
          actual == null ||
          (typeof actual === "string" && actual.length === 0) ||
          (Array.isArray(actual) && actual.length === 0) ||
          (typeof actual === "object" && Object.keys(actual).length === 0);
        assert(isEmpty, `Expected ${formatValue(actual)} to be empty`, `Expected ${formatValue(actual)} not to be empty`);
        return chain;
      },
      equal(expected) {
        assert(actual === expected, `Expected ${formatValue(actual)} to equal ${formatValue(expected)}`, `Expected ${formatValue(actual)} not to equal ${formatValue(expected)}`);
        return chain;
      },
      equals(expected) {
        return chain.equal(expected);
      },
      eql(expected) {
        assert(deepEqual(actual, expected), `Expected ${formatValue(actual)} to deeply equal ${formatValue(expected)}`, `Expected ${formatValue(actual)} not to deeply equal ${formatValue(expected)}`);
        return chain;
      },
      above(n) {
        assert(Number(actual) > n, `Expected ${formatValue(actual)} to be above ${n}`, `Expected ${formatValue(actual)} not to be above ${n}`);
        return chain;
      },
      below(n) {
        assert(Number(actual) < n, `Expected ${formatValue(actual)} to be below ${n}`, `Expected ${formatValue(actual)} not to be below ${n}`);
        return chain;
      },
      least(n) {
        assert(Number(actual) >= n, `Expected ${formatValue(actual)} to be at least ${n}`, `Expected ${formatValue(actual)} not to be at least ${n}`);
        return chain;
      },
      most(n) {
        assert(Number(actual) <= n, `Expected ${formatValue(actual)} to be at most ${n}`, `Expected ${formatValue(actual)} not to be at most ${n}`);
        return chain;
      },
      include(val) {
        let found = false;
        if (typeof actual === "string") found = actual.includes(String(val));
        else if (Array.isArray(actual)) found = actual.includes(val);
        else if (actual && typeof actual === "object") found = Object.prototype.hasOwnProperty.call(actual, val);
        assert(found, `Expected ${formatValue(actual)} to include ${formatValue(val)}`, `Expected ${formatValue(actual)} not to include ${formatValue(val)}`);
        return chain;
      },
      includes(val) {
        return chain.include(val);
      },
      property(prop, expectedVal) {
        const hasProp = actual != null && typeof actual === "object" && Object.prototype.hasOwnProperty.call(actual, prop);
        if (arguments.length >= 2) {
          assert(hasProp && deepEqual(actual[prop], expectedVal), `Expected property '${prop}' to equal ${formatValue(expectedVal)}`, `Expected property '${prop}' not to equal ${formatValue(expectedVal)}`);
        } else {
          assert(hasProp, `Expected ${formatValue(actual)} to have property '${prop}'`, `Expected ${formatValue(actual)} not to have property '${prop}'`);
        }
        return chain;
      },
      lengthOf(n) {
        const len = actual?.length;
        assert(len === n, `Expected length ${len} to equal ${n}`, `Expected length ${len} not to equal ${n}`);
        return chain;
      },
      a(type) {
        const t = String(type).toLowerCase();
        const isMatch =
          t === "array" ? Array.isArray(actual)
          : t === "null" ? actual === null
          : typeof actual === t;
        assert(isMatch, `Expected ${formatValue(actual)} to be a ${type}`, `Expected ${formatValue(actual)} not to be a ${type}`);
        return chain;
      },
      an(type) {
        return chain.a(type);
      },
      match(re) {
        const regex = re instanceof RegExp ? re : new RegExp(String(re));
        assert(regex.test(String(actual ?? "")), `Expected ${formatValue(actual)} to match ${regex}`, `Expected ${formatValue(actual)} not to match ${regex}`);
        return chain;
      },
      oneOf(list) {
        const arr = Array.isArray(list) ? list : [];
        assert(arr.includes(actual), `Expected ${formatValue(actual)} to be one of ${formatValue(arr)}`, `Expected ${formatValue(actual)} not to be one of ${formatValue(arr)}`);
        return chain;
      },
    };
    return chain;
  }

  /**
   * Execute an Evaluate block's TS/JS script or FQL expression.
   * In TS/JS mode, exposes Postman-compatible `pm.test`, `pm.test.skip`, `pm.expect`,
   * `pm.variables`, `pm.environment`, `pm.collectionVariables`, `console`, `$inputs`, `$vars`, and `$random`.
   * In FQL mode, evaluates a single expression with `$random`, `$first`, `$last`, `$count`, `$get`, and `$vars`.
   * @param {object} options - Execution parameters.
   * @param {string} [options.code=""] - Source code or FQL expression to execute.
   * @param {string} [options.language="ts"] - Execution language (`"ts"`, `"js"`, or `"fql"`).
   * @param {Record<string, *>} [options.inputs={}] - Named input bindings exposed to the script.
   * @param {Record<string, *>} [options.flowVars={}] - Current flow variables.
   * @param {Record<string, *>} [options.envVars={}] - Current environment variables.
   * @param {() => number} [options.randomFn=Math.random] - Random number generator for `$random`.
   * @returns {{ok: boolean, result: *, tests: Array<{name: string, passed: boolean, error: string|null, index: number, skipped: boolean}>, evals: {passed: number, failed: number, total: number, vars: Record<string, *>}, logs: Array<object>, varUpdates: Record<string, *>, envUpdates: Record<string, *>, error: string|null}} Evaluation outcome.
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

  /**
   * Execute a `condition` (If) block against an incoming payload and flow variables.
   * Supports `"expression"` mode (JS expression with `value`, `vars`, `get`) and comparator mode
   * (`equals`, `not_equals`, `contains`, `gt`, `gte`, `lt`, `lte`, `exists`, `truthy`).
   * @param {object} data - Condition block configuration (`mode`, `expression`, `path`, `operator`, `expected`).
   * @param {*} incomingValue - Payload received on the block's input port.
   * @param {Record<string, *>} vars - Active flow variables.
   * @returns {{ok: boolean, result: boolean, actual?: *, expected?: string, error?: string}} Branch evaluation result.
   */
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

  /**
   * Execute a Postman Flow graph starting from `start` blocks (or root blocks with no incoming edges),
   * routing payloads across port-specific edges.
   *
   * Supported block executors: `start`, `httpRequest`, `evaluate`, `display`, `condition`,
   * `variable`, `delay`, and `log` (`annotation` nodes are ignored).
   *
   * @param {object} options - Flow runner configuration.
   * @param {{id?: string, name?: string, variables?: Record<string, *>, nodes?: Array<object>, edges?: Array<object>}} options.flow - Flow definition to execute.
   * @param {Record<string, *>} [options.initialVars={}] - Initial flow variable overrides (highest precedence).
   * @param {Record<string, *>} [options.envVars={}] - Environment variables seeded into the run.
   * @param {(req: {method: string, url: string, headers: Record<string, string>, body: string|null}) => Promise<object>} options.sendRequest - Async HTTP transport function.
   * @param {(event: object) => void} [options.onEvent] - Optional lifecycle callback receiving flow, node, edge, and log events.
   * @param {() => number} [options.randomFn=Math.random] - Deterministic or default RNG passed to extractors and evaluate helpers.
   * @param {boolean} [options.stopOnError=false] - When true, halts execution immediately after an HTTP block error.
   * @param {number} [options.stepDelayMs=0] - Optional delay in milliseconds inserted between queued steps.
   * @returns {Promise<{ok: boolean, durationMs: number, executedNodes: number, totalNodes: number, passedNodes: number, failedNodes: number, tests: {total: number, passed: number, failed: number}, finalVars: Record<string, *>, envUpdates: Record<string, *>, nodeResults: Record<string, object>, steps: Array<object>, logs: Array<object>}>} Run summary.
   */
  async function runFlow({
    flow,
    initialVars = {},
    envVars = {},
    sendRequest,
    onEvent,
    randomFn = Math.random,
    stopOnError = false,
    stepDelayMs = 0,
  }) {
    if (typeof sendRequest !== "function") {
      throw new Error("runFlow requires a sendRequest function");
    }

    const nodes = Array.isArray(flow?.nodes) ? flow.nodes : [];
    const edges = Array.isArray(flow?.edges) ? flow.edges : [];
    const executableNodes = nodes.filter((n) => n.type !== "annotation");
    const nodeMap = new Map(executableNodes.map((n) => [n.id, n]));

    // Build outgoing edges by sourceNodeId -> sourceHandle -> [edge]
    const outgoingByNode = new Map();
    const incomingCount = new Map();
    for (const n of executableNodes) {
      outgoingByNode.set(n.id, []);
      incomingCount.set(n.id, 0);
    }
    for (const e of edges) {
      if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
      if (e.source === e.target) continue;
      outgoingByNode.get(e.source).push(e);
      incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1);
    }

    // Seed flow variables
    const vars = {
      ...(flow?.variables || {}),
      ...envVars,
      ...initialVars,
    };
    const envUpdates = {};

    const startNodes = executableNodes.filter((n) => n.type === "start");
    const rootNodes =
      startNodes.length > 0
        ? startNodes
        : executableNodes.filter((n) => (incomingCount.get(n.id) || 0) === 0);

    const startedAt = Date.now();
    const nodeResults = {};
    const executionOrder = [];
    const allLogs = [];
    let allPassed = true;
    let totalTests = 0;
    let passedTests = 0;
    let failedTests = 0;

    if (onEvent) {
      onEvent({ type: "flow-start", flowId: flow?.id, totalNodes: executableNodes.length });
    }

    // Queue of executions: { nodeId, incomingByHandle: { [handleId]: value }, defaultInput }
    const queue = [];
    const pendingInputs = new Map(); // nodeId -> { handles: {}, defaultInput, receivedEdges: Set }
    const expectedIncomingCount = new Map();
    for (const n of executableNodes) {
      expectedIncomingCount.set(n.id, incomingCount.get(n.id) || 0);
    }

    for (const root of rootNodes) {
      queue.push({ nodeId: root.id, incomingByHandle: {}, defaultInput: undefined });
    }

    const executedCounts = new Map();
    const MAX_EXECUTIONS_PER_NODE = 20;
    const delayMs = Math.max(0, Number(stepDelayMs) || 0);

    function dispatchFromPort(sourceNodeId, portName, payload) {
      const outs = outgoingByNode.get(sourceNodeId) || [];
      for (const edge of outs) {
        const srcHandle = edge.sourceHandle || "out";
        // Match exact port, or fallback when legacy/default handles are omitted
        const matches =
          srcHandle === portName ||
          (!edge.sourceHandle && (portName === "out" || portName === "success" || portName === "result"));
        if (!matches) continue;

        if (onEvent) {
          onEvent({ type: "edge-active", edgeId: edge.id, source: edge.source, target: edge.target, port: portName });
        }

        const targetId = edge.target;
        const targetHandle = edge.targetHandle || "in";
        let bucket = pendingInputs.get(targetId);
        if (!bucket) {
          bucket = { handles: {}, defaultInput: payload, receivedEdges: new Set() };
          pendingInputs.set(targetId, bucket);
        }
        bucket.handles[targetHandle] = payload;
        bucket.defaultInput = payload;
        bucket.receivedEdges.add(edge.id);

        // If target is an Evaluate block with multiple connected inputs, wait until all incoming edges arrive
        // (unless we're in a branching graph where some edges may not fire — for single-edge or all-arrived, enqueue now).
        const targetNode = nodeMap.get(targetId);
        const totalIn = expectedIncomingCount.get(targetId) || 1;
        if (targetNode?.type === "evaluate" && totalIn > 1 && bucket.receivedEdges.size < totalIn) {
          // Wait for other connected inputs to arrive; if queue empties later we flush pending evaluate nodes.
          continue;
        }

        pendingInputs.delete(targetId);
        queue.push({
          nodeId: targetId,
          incomingByHandle: bucket.handles,
          defaultInput: bucket.defaultInput,
        });
      }
    }

    let stepCounter = 0;

    while (queue.length > 0 || pendingInputs.size > 0) {
      if (queue.length === 0 && pendingInputs.size > 0) {
        // Flush any multi-input nodes whose other branch did not fire
        for (const [nodeId, bucket] of pendingInputs.entries()) {
          pendingInputs.delete(nodeId);
          queue.push({
            nodeId,
            incomingByHandle: bucket.handles,
            defaultInput: bucket.defaultInput,
          });
          break;
        }
      }

      const item = queue.shift();
      if (!item) break;
      const node = nodeMap.get(item.nodeId);
      if (!node) continue;

      const execCount = (executedCounts.get(node.id) || 0) + 1;
      if (execCount > MAX_EXECUTIONS_PER_NODE) continue;
      executedCounts.set(node.id, execCount);

      const data = node.data || {};
      const nodeStart = Date.now();

      if (data.disabled) {
        const skippedRes = {
          nodeId: node.id,
          type: node.type,
          name: data.name || node.type,
          status: "skipped",
          input: item.defaultInput,
          output: item.defaultInput,
          durationMs: 0,
        };
        nodeResults[node.id] = skippedRes;
        if (onEvent) onEvent({ type: "node-complete", nodeId: node.id, result: skippedRes, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, "out", item.defaultInput);
        dispatchFromPort(node.id, "success", item.defaultInput);
        dispatchFromPort(node.id, "result", item.defaultInput);
        continue;
      }

      if (onEvent) {
        onEvent({
          type: "node-start",
          nodeId: node.id,
          nodeType: node.type,
          name: data.name || node.type,
          index: stepCounter,
          varsSnapshot: { ...vars },
        });
      }
      stepCounter += 1;

      if (node.type === "start") {
        const inputsPayload = {};
        const startInputs = Array.isArray(data.inputs) ? data.inputs : [];
        for (const inp of startInputs) {
          if (!inp || !inp.key) continue;
          const val = Object.prototype.hasOwnProperty.call(initialVars, inp.key)
            ? initialVars[inp.key]
            : inp.value ?? "";
          inputsPayload[inp.key] = val;
          vars[inp.key] = val;
        }
        const res = {
          nodeId: node.id,
          type: "start",
          name: data.name || "Start",
          status: "passed",
          input: inputsPayload,
          output: inputsPayload,
          outputsByPort: { out: inputsPayload },
          durationMs: Date.now() - nodeStart,
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: "node-complete", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, "out", inputsPayload);
      } else if (node.type === "httpRequest") {
        // Apply per-block variable overrides
        const blockVars = { ...vars };
        if (Array.isArray(data.variables)) {
          for (const v of data.variables) {
            if (v && v.key && v.enabled !== false) {
              blockVars[v.key] = interpolateTemplate(String(v.value ?? ""), vars);
            }
          }
        }
        const method = String(data.method || "GET").toUpperCase();
        const rawUrl = String(data.url || "").trim();
        const resolvedUrl = interpolateTemplate(rawUrl, blockVars);
        const resolvedHeaders = normalizeHeadersForSend(data.headers, blockVars);
        const rawBody = data.body ? interpolateTemplate(String(data.body), blockVars) : null;

        if (!resolvedUrl) {
          allPassed = false;
          const failPayload = { error: "No request URL configured", http: null };
          const res = {
            nodeId: node.id,
            type: "httpRequest",
            name: data.name || "HTTP Request",
            status: "failed",
            method,
            url: "",
            input: item.defaultInput,
            output: failPayload,
            outputsByPort: { fail: failPayload },
            error: "No request URL configured",
            durationMs: Date.now() - nodeStart,
          };
          nodeResults[node.id] = res;
          executionOrder.push(res);
          if (onEvent) onEvent({ type: "node-error", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
          dispatchFromPort(node.id, "fail", failPayload);
          if (stopOnError) break;
          continue;
        }

        try {
          const resp = await sendRequest({
            method,
            url: resolvedUrl,
            headers: resolvedHeaders,
            body: rawBody,
          });
          const durationMs = resp.durationMs ?? (Date.now() - nodeStart);
          const parseMode = String(data.parseResponse || "auto").toLowerCase();
          let parsedBody = resp.json;
          if (parseMode === "raw" || parseMode === "text") {
            parsedBody = resp.bodyText ?? "";
          } else if (parsedBody === undefined && typeof resp.bodyText === "string" && resp.bodyText.trim()) {
            try {
              parsedBody = JSON.parse(resp.bodyText);
            } catch (_) {
              parsedBody = parseMode === "json" ? null : resp.bodyText;
            }
          } else if (parsedBody === undefined) {
            parsedBody = resp.bodyText ?? "";
          }

          const normalizedResp = {
            status: resp.status,
            statusText: resp.statusText || "",
            headers: resp.headers || {},
            bodyText: resp.bodyText ?? (typeof parsedBody === "object" ? JSON.stringify(parsedBody, null, 2) : String(parsedBody ?? "")),
            json: typeof parsedBody === "object" ? parsedBody : undefined,
            body: parsedBody,
            durationMs,
          };

          // Run inline extractions if configured (for migrated journeys & convenience)
          const extractions = [];
          const extractedMap = {};
          let extractionFailed = false;
          for (const rule of Array.isArray(data.extractions) ? data.extractions : []) {
            if (!rule || !rule.variableName) continue;
            const extRes = extractValueByRule(normalizedResp, rule, randomFn);
            extractions.push({ rule, ...extRes });
            if (extRes.ok) {
              vars[rule.variableName] = extRes.value;
              extractedMap[rule.variableName] = extRes.value;
            } else {
              extractionFailed = true;
            }
          }

          // Run inline post-response script if present
          let scriptTests = [];
          if (data.postResponseScript && String(data.postResponseScript).trim()) {
            const evalOut = executeEvaluateCode({
              code: data.postResponseScript,
              language: "js",
              inputs: {
                response: normalizedResp,
                http: {
                  status: normalizedResp.status,
                  statusText: normalizedResp.statusText,
                  headers: normalizedResp.headers,
                  body: parsedBody,
                  responseTime: durationMs,
                },
              },
              flowVars: vars,
              envVars,
              randomFn,
            });
            scriptTests = evalOut.tests;
            Object.assign(vars, evalOut.varUpdates);
            if (data.allowEnvUpdates !== false) {
              Object.assign(envUpdates, evalOut.envUpdates);
              Object.assign(vars, evalOut.envUpdates);
            }
          }

          const httpOk = Number(resp.status) >= 200 && Number(resp.status) < 300;
          const testsOk = scriptTests.every((t) => t.passed || t.skipped);
          const ignoreTestFailures = data.ignoreTestFailures !== false;
          const routeSuccess = httpOk && !extractionFailed && (ignoreTestFailures || testsOk);

          const postmanPayload = {
            http: {
              status: normalizedResp.status,
              statusText: normalizedResp.statusText,
              headers: normalizedResp.headers,
              body: parsedBody,
              rawBody: normalizedResp.bodyText,
              responseTime: durationMs,
            },
            status: normalizedResp.status,
            headers: normalizedResp.headers,
            body: parsedBody,
            extracted: extractedMap,
          };

          if (!routeSuccess) allPassed = false;
          totalTests += scriptTests.length;
          passedTests += scriptTests.filter((t) => t.passed).length;
          failedTests += scriptTests.filter((t) => !t.passed && !t.skipped).length;

          const res = {
            nodeId: node.id,
            type: "httpRequest",
            name: data.name || "HTTP Request",
            status: routeSuccess ? "passed" : "failed",
            method,
            url: resolvedUrl,
            httpStatus: normalizedResp.status,
            durationMs,
            input: { method, url: resolvedUrl, headers: resolvedHeaders, body: rawBody },
            output: postmanPayload,
            outputsByPort: routeSuccess ? { success: postmanPayload } : { fail: postmanPayload },
            response: normalizedResp,
            extractions,
            extracted: extractedMap,
            tests: scriptTests,
            error: routeSuccess ? null : `HTTP ${normalizedResp.status} ${normalizedResp.statusText || ""}`.trim(),
          };
          nodeResults[node.id] = res;
          executionOrder.push(res);

          if (onEvent) {
            onEvent({
              type: routeSuccess ? "node-complete" : "node-error",
              nodeId: node.id,
              result: res,
              varsSnapshot: { ...vars },
            });
          }

          if (routeSuccess) {
            dispatchFromPort(node.id, "success", postmanPayload);
          } else {
            dispatchFromPort(node.id, "fail", postmanPayload);
            if (stopOnError) break;
          }
        } catch (err) {
          allPassed = false;
          const failPayload = { error: err.message || String(err), http: null };
          const res = {
            nodeId: node.id,
            type: "httpRequest",
            name: data.name || "HTTP Request",
            status: "failed",
            method,
            url: resolvedUrl,
            durationMs: Date.now() - nodeStart,
            input: { method, url: resolvedUrl, headers: resolvedHeaders, body: rawBody },
            output: failPayload,
            outputsByPort: { fail: failPayload },
            error: err.message || String(err),
          };
          nodeResults[node.id] = res;
          executionOrder.push(res);
          if (onEvent) onEvent({ type: "node-error", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
          dispatchFromPort(node.id, "fail", failPayload);
          if (stopOnError) break;
        }
      } else if (node.type === "evaluate") {
        // Build bound input variables from rows + incoming handle payloads
        const bindings = {};
        const inputRows = Array.isArray(data.inputs) ? data.inputs : [];
        for (const row of inputRows) {
          if (!row || !row.name) continue;
          const handleKey = `in-${row.id || row.name}`;
          const rawVal = Object.prototype.hasOwnProperty.call(item.incomingByHandle, handleKey)
            ? item.incomingByHandle[handleKey]
            : Object.prototype.hasOwnProperty.call(item.incomingByHandle, row.name)
            ? item.incomingByHandle[row.name]
            : item.defaultInput;
          bindings[row.name] = row.path ? getByPath(rawVal, row.path) : rawVal;
        }
        if (inputRows.length === 0 && item.defaultInput !== undefined) {
          bindings.input = item.defaultInput;
          bindings.request = item.defaultInput;
        }

        const evalOut = executeEvaluateCode({
          code: data.code || "",
          language: data.language || "ts",
          inputs: bindings,
          flowVars: vars,
          envVars,
          randomFn,
        });

        Object.assign(vars, evalOut.varUpdates);
        Object.assign(envUpdates, evalOut.envUpdates);
        for (const logItem of evalOut.logs) {
          allLogs.push({ nodeId: node.id, nodeName: data.name || "Evaluate", ...logItem });
          if (onEvent) onEvent({ type: "log", nodeId: node.id, nodeName: data.name || "Evaluate", ...logItem });
        }

        totalTests += evalOut.tests.length;
        passedTests += evalOut.evals.passed;
        failedTests += evalOut.evals.failed;

        const passed = evalOut.ok && evalOut.evals.failed === 0;
        if (!passed) allPassed = false;

        const res = {
          nodeId: node.id,
          type: "evaluate",
          name: data.name || "Evaluate",
          status: passed ? "passed" : "failed",
          durationMs: Date.now() - nodeStart,
          input: bindings,
          output: evalOut.result !== undefined ? evalOut.result : evalOut.tests,
          outputsByPort: {
            result: evalOut.result,
            tests: evalOut.tests,
            evals: evalOut.evals,
          },
          tests: evalOut.tests,
          evals: evalOut.evals,
          logs: evalOut.logs,
          error: evalOut.error,
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);

        if (onEvent) {
          onEvent({
            type: evalOut.ok ? "node-complete" : "node-error",
            nodeId: node.id,
            result: res,
            varsSnapshot: { ...vars },
          });
        }

        dispatchFromPort(node.id, "result", evalOut.result);
        dispatchFromPort(node.id, "tests", evalOut.tests);
        dispatchFromPort(node.id, "evals", evalOut.evals);
      } else if (node.type === "display") {
        const res = {
          nodeId: node.id,
          type: "display",
          name: data.name || "Display",
          status: "passed",
          durationMs: Date.now() - nodeStart,
          input: item.defaultInput,
          output: item.defaultInput,
          outputsByPort: { out: item.defaultInput },
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: "node-complete", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, "out", item.defaultInput);
      } else if (node.type === "condition") {
        const cond = evaluateConditionBlock(data, item.defaultInput, vars);
        const res = {
          nodeId: node.id,
          type: "condition",
          name: data.name || "If",
          status: cond.ok ? "passed" : "failed",
          durationMs: Date.now() - nodeStart,
          input: item.defaultInput,
          output: cond.result,
          branch: cond.result ? "true" : "false",
          outputsByPort: cond.result ? { true: item.defaultInput } : { false: item.defaultInput },
          error: cond.error || null,
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: cond.ok ? "node-complete" : "node-error", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, cond.result ? "true" : "false", item.defaultInput);
      } else if (node.type === "variable") {
        const varName = String(data.variableName || "var1").trim();
        let value = data.value;
        let ok = true;
        let error = null;

        if (data.sourceMode === "extract" && item.defaultInput !== undefined) {
          const fakeResp =
            item.defaultInput && typeof item.defaultInput === "object" && "body" in item.defaultInput
              ? { status: item.defaultInput.status, headers: item.defaultInput.headers, json: item.defaultInput.body, body: item.defaultInput.body }
              : { json: item.defaultInput, body: item.defaultInput };
          const ext = extractValueByRule(
            fakeResp,
            {
              variableName: varName,
              source: "body",
              mode: data.extractMode || "exact",
              path: data.path || "",
              arrayPath: data.arrayPath || data.path || "",
              itemPath: data.itemPath || "",
              index: data.index ?? 0,
            },
            randomFn
          );
          if (ext.ok) {
            value = ext.rawValue !== undefined ? ext.rawValue : ext.value;
          } else {
            ok = false;
            error = ext.error;
          }
        } else {
          value = interpolateTemplate(String(data.value ?? ""), vars);
        }

        if (ok && varName) {
          vars[varName] = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        } else if (!ok) {
          allPassed = false;
        }

        const res = {
          nodeId: node.id,
          type: "variable",
          name: data.name || "Create Variable",
          status: ok ? "passed" : "failed",
          durationMs: Date.now() - nodeStart,
          input: item.defaultInput,
          output: value,
          extracted: ok && varName ? { [varName]: vars[varName] } : {},
          outputsByPort: { out: value },
          error,
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: ok ? "node-complete" : "node-error", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        if (ok) dispatchFromPort(node.id, "out", value);
      } else if (node.type === "delay") {
        const ms = Math.max(0, Number(data.delayMs ?? 500));
        if (ms > 0) {
          await new Promise((resolve) => setTimeout(resolve, ms));
        }
        const res = {
          nodeId: node.id,
          type: "delay",
          name: data.name || "Delay",
          status: "passed",
          durationMs: Date.now() - nodeStart,
          input: item.defaultInput,
          output: item.defaultInput,
          outputsByPort: { out: item.defaultInput },
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: "node-complete", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, "out", item.defaultInput);
      } else if (node.type === "log") {
        const label = data.label || data.name || "Log";
        const msg = `${label}: ${formatValue(item.defaultInput)}`;
        const entry = { nodeId: node.id, nodeName: label, level: "info", message: msg, data: item.defaultInput, timestamp: Date.now() };
        allLogs.push(entry);
        if (onEvent) onEvent({ type: "log", ...entry });
        const res = {
          nodeId: node.id,
          type: "log",
          name: label,
          status: "passed",
          durationMs: Date.now() - nodeStart,
          input: item.defaultInput,
          output: item.defaultInput,
          outputsByPort: { out: item.defaultInput },
        };
        nodeResults[node.id] = res;
        executionOrder.push(res);
        if (onEvent) onEvent({ type: "node-complete", nodeId: node.id, result: res, varsSnapshot: { ...vars } });
        dispatchFromPort(node.id, "out", item.defaultInput);
      }

      if (delayMs > 0 && queue.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    const summary = {
      ok: allPassed,
      durationMs: Date.now() - startedAt,
      executedNodes: executionOrder.length,
      totalNodes: executableNodes.length,
      passedNodes: executionOrder.filter((r) => r.status === "passed").length,
      failedNodes: executionOrder.filter((r) => r.status === "failed").length,
      tests: { total: totalTests, passed: passedTests, failed: failedTests },
      finalVars: vars,
      envUpdates,
      nodeResults,
      steps: executionOrder,
      logs: allLogs,
    };

    if (onEvent) {
      onEvent({ type: "flow-complete", summary });
    }

    return summary;
  }

  /**
   * Create the built-in Echo demo flow:
   * `Start -> Send POST Request to Echo -> Evaluate (pm.test) -> Display`.
   * @returns {object} Ready-to-run Flow definition.
   */
  function createEchoDemoFlow() {
    return {
      id: `flow-echo-${Date.now()}`,
      name: "New flow",
      description: "Start → Send POST Request to Echo → Evaluate (pm.test) → Display",
      variables: {},
      nodes: [
        {
          id: "start-1",
          type: "start",
          position: { x: 40, y: 160 },
          data: {
            name: "Start",
            trigger: "manual",
            inputs: [],
          },
        },
        {
          id: "req-1",
          type: "httpRequest",
          position: { x: 320, y: 140 },
          data: {
            name: "Send POST Request to Echo",
            method: "POST",
            url: "https://postman-echo.com/post",
            headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
            body: JSON.stringify({ message: "Hello from Postman Flows!" }, null, 2),
            variables: [],
            environment: "Global (None)",
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: true,
            extractions: [],
          },
        },
        {
          id: "eval-1",
          type: "evaluate",
          position: { x: 670, y: 140 },
          data: {
            name: "Evaluate",
            language: "ts",
            inputs: [{ id: "in1", name: "request", path: "" }],
            code: `pm.test("Status code is 200", function () {\n  pm.expect(request.http.status).to.equal(200);\n});`,
          },
        },
        {
          id: "disp-1",
          type: "display",
          position: { x: 1030, y: 140 },
          data: {
            name: "Display",
            displayType: "auto",
            inspectorPinned: true,
          },
        },
      ],
      edges: [
        { id: "e-start-req", source: "start-1", sourceHandle: "out", target: "req-1", targetHandle: "send" },
        { id: "e-req-eval", source: "req-1", sourceHandle: "success", target: "eval-1", targetHandle: "in-in1" },
        { id: "e-eval-disp", source: "eval-1", sourceHandle: "tests", target: "disp-1", targetHandle: "in" },
      ],
    };
  }

  /**
   * Create the built-in Social App User Flow demo targeting the local demo server.
   * @param {string} [baseUrl="http://127.0.0.1:4010"] - Base URL of the demo server.
   * @returns {object} Multi-step Social App Flow definition.
   */
  function createSocialDemoFlow(baseUrl = "http://127.0.0.1:4010") {
    return {
      id: `flow-social-demo-${Date.now()}`,
      name: "Social App User Flow (Demo)",
      description: "Start → Login → List Posts → Pick Random Post → Post Detail → Like → Comment → Share → Logout → Evaluate → Display",
      variables: {
        baseUrl,
        email: "demo@example.com",
        password: "secret123",
      },
      nodes: [
        {
          id: "start-social",
          type: "start",
          position: { x: 40, y: 150 },
          data: {
            name: "Start",
            trigger: "manual",
            inputs: [
              { id: "i-base", key: "baseUrl", value: baseUrl },
              { id: "i-email", key: "email", value: "demo@example.com" },
              { id: "i-pass", key: "password", value: "secret123" },
            ],
          },
        },
        {
          id: "step-login",
          type: "httpRequest",
          position: { x: 320, y: 120 },
          data: {
            name: "1. Login",
            method: "POST",
            url: "{{baseUrl}}/api/auth/login",
            headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
            body: JSON.stringify({ email: "{{email}}", password: "{{password}}" }, null, 2),
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [
              { id: "ext-token", variableName: "token", source: "body", mode: "exact", path: "token" },
              { id: "ext-user", variableName: "userId", source: "body", mode: "exact", path: "user.id" },
            ],
          },
        },
        {
          id: "step-posts",
          type: "httpRequest",
          position: { x: 670, y: 120 },
          data: {
            name: "2. List Posts",
            method: "GET",
            url: "{{baseUrl}}/api/posts",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [
              { id: "ext-random-post", variableName: "postId", source: "body", mode: "random", arrayPath: "posts", itemPath: "id" },
            ],
          },
        },
        {
          id: "step-detail",
          type: "httpRequest",
          position: { x: 1020, y: 120 },
          data: {
            name: "3. Get Post Detail",
            method: "GET",
            url: "{{baseUrl}}/api/posts/{{postId}}",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [
              { id: "ext-title", variableName: "postTitle", source: "body", mode: "exact", path: "post.title" },
            ],
          },
        },
        {
          id: "step-like",
          type: "httpRequest",
          position: { x: 320, y: 420 },
          data: {
            name: "4. Like Post",
            method: "POST",
            url: "{{baseUrl}}/api/posts/{{postId}}/like",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [],
          },
        },
        {
          id: "step-comment",
          type: "httpRequest",
          position: { x: 670, y: 420 },
          data: {
            name: "5. Comment on Post",
            method: "POST",
            url: "{{baseUrl}}/api/posts/{{postId}}/comment",
            headers: [
              { key: "Authorization", value: "Bearer {{token}}", enabled: true },
              { key: "Content-Type", value: "application/json", enabled: true },
            ],
            body: JSON.stringify({ text: "Awesome read: {{postTitle}}!" }, null, 2),
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [
              { id: "ext-cmt", variableName: "commentId", source: "body", mode: "exact", path: "comment.id" },
            ],
          },
        },
        {
          id: "step-logout",
          type: "httpRequest",
          position: { x: 1020, y: 420 },
          data: {
            name: "6. Logout",
            method: "POST",
            url: "{{baseUrl}}/api/auth/logout",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            parseResponse: "auto",
            allowEnvUpdates: true,
            ignoreTestFailures: true,
            settingsOpen: false,
            extractions: [],
          },
        },
        {
          id: "eval-social",
          type: "evaluate",
          position: { x: 1380, y: 420 },
          data: {
            name: "Evaluate",
            language: "ts",
            inputs: [{ id: "in1", name: "logout", path: "" }],
            code: `pm.test("Logout succeeded (200)", function () {\n  pm.expect(logout.http.status).to.equal(200);\n});\npm.test("Session revoked", function () {\n  pm.expect(logout.body.loggedOut).to.be.true;\n});`,
          },
        },
        {
          id: "disp-social",
          type: "display",
          position: { x: 1740, y: 420 },
          data: {
            name: "Display",
            displayType: "auto",
            inspectorPinned: true,
          },
        },
      ],
      edges: [
        { id: "e-s-1", source: "start-social", sourceHandle: "out", target: "step-login", targetHandle: "send" },
        { id: "e-1-2", source: "step-login", sourceHandle: "success", target: "step-posts", targetHandle: "send" },
        { id: "e-2-3", source: "step-posts", sourceHandle: "success", target: "step-detail", targetHandle: "send" },
        { id: "e-3-4", source: "step-detail", sourceHandle: "success", target: "step-like", targetHandle: "send" },
        { id: "e-4-5", source: "step-like", sourceHandle: "success", target: "step-comment", targetHandle: "send" },
        { id: "e-5-6", source: "step-comment", sourceHandle: "success", target: "step-logout", targetHandle: "send" },
        { id: "e-6-eval", source: "step-logout", sourceHandle: "success", target: "eval-social", targetHandle: "in-in1" },
        { id: "e-eval-disp", source: "eval-social", sourceHandle: "tests", target: "disp-social", targetHandle: "in" },
      ],
    };
  }

  /**
   * Create an empty Flow initialized with a single `start` block.
   * @param {string} [name="New flow"] - Display name for the new flow.
   * @returns {object} Blank Flow definition.
   */
  function createBlankFlow(name = "New flow") {
    return {
      id: `flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      description: "",
      variables: {},
      nodes: [
        {
          id: `start-${Date.now()}`,
          type: "start",
          position: { x: 80, y: 200 },
          data: {
            name: "Start",
            trigger: "manual",
            inputs: [],
          },
        },
      ],
      edges: [],
    };
  }

  /**
   * Migrate a legacy API Journey (`apiStep` nodes) into a native Postman Flow with a `start` block
   * and `httpRequest` blocks. Returns already-migrated flows unchanged.
   * @param {object} journey - Legacy API Journey object.
   * @returns {object} Native Flow definition.
   */
  function migrateJourneyToFlow(journey) {
    if (!journey || typeof journey !== "object") return createBlankFlow("Migrated Flow");
    const rawNodes = Array.isArray(journey.nodes) ? journey.nodes : [];
    const rawEdges = Array.isArray(journey.edges) ? journey.edges : [];

    // Already a flow?
    if (rawNodes.some((n) => n.type === "start" || n.type === "httpRequest" || n.type === "evaluate")) {
      return journey;
    }

    const startInputs = Object.entries(journey.variables || {}).map(([key, value], idx) => ({
      id: `inp-${idx}-${key}`,
      key,
      value: String(value ?? ""),
    }));

    const startId = `start-${journey.id || Date.now()}`;
    const minX = rawNodes.reduce((acc, n) => Math.min(acc, n.position?.x ?? 40), 40);
    const firstY = rawNodes[0]?.position?.y ?? 140;

    const nodes = [
      {
        id: startId,
        type: "start",
        position: { x: minX - 280, y: firstY },
        data: {
          name: "Start",
          trigger: "manual",
          inputs: startInputs,
        },
      },
      ...rawNodes.map((n) => ({
        id: n.id,
        type: "httpRequest",
        position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
        data: {
          name: n.data?.name || "HTTP Request",
          method: String(n.data?.method || "GET").toUpperCase(),
          url: String(n.data?.url || ""),
          headers: Array.isArray(n.data?.headers) ? n.data.headers : [],
          body: n.data?.body || "",
          variables: [],
          environment: "Global (None)",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: Array.isArray(n.data?.extractions) ? n.data.extractions : [],
          assertions: Array.isArray(n.data?.assertions) ? n.data.assertions : [],
        },
      })),
    ];

    const incomingSet = new Set(rawEdges.map((e) => e.target));
    const rootSteps = rawNodes.filter((n) => !incomingSet.has(n.id));

    const edges = [
      ...rootSteps.map((root, idx) => ({
        id: `e-start-${root.id}-${idx}`,
        source: startId,
        sourceHandle: "out",
        target: root.id,
        targetHandle: "send",
      })),
      ...rawEdges.map((e) => ({
        id: e.id || `e-${e.source}-${e.target}`,
        source: e.source,
        sourceHandle: "success",
        target: e.target,
        targetHandle: "send",
      })),
    ];

    return {
      id: journey.id ? `flow-${journey.id}` : `flow-migrated-${Date.now()}`,
      name: journey.name || "Migrated Flow",
      description: journey.description || "Migrated from API Journey",
      variables: { ...(journey.variables || {}) },
      nodes,
      edges,
      migratedFromJourneyId: journey.id || null,
    };
  }

  /**
   * Load saved Flows from Web Storage, automatically migrating and persisting legacy API Journeys
   * when no native Flows are stored yet.
   * @param {Storage|null} [storage] - Storage backend implementing `getItem`/`setItem` (defaults to `localStorage` if available).
   * @returns {Array<object>} Loaded Flow definitions, or an empty array on absence or parse error.
   */
  function loadFlows(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
      // Auto-migrate legacy API Journeys if present
      const legacyRaw = storage.getItem(LEGACY_JOURNEY_STORAGE_KEY);
      if (legacyRaw) {
        const legacyList = JSON.parse(legacyRaw);
        if (Array.isArray(legacyList) && legacyList.length > 0) {
          const migrated = legacyList.map(migrateJourneyToFlow);
          saveFlows(migrated, storage);
          return migrated;
        }
      }
    } catch (_) {}
    return [];
  }

  /**
   * Persist an array of Flow definitions to Web Storage under `STORAGE_KEY`.
   * @param {Array<object>} flows - Flow definitions to serialize and store.
   * @param {Storage|null} [storage] - Storage backend implementing `setItem` (defaults to `localStorage` if available).
   * @returns {boolean} True when saved successfully, false when storage is unavailable or throws.
   */
  function saveFlows(flows, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(flows) ? flows : []));
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Export all `httpRequest` blocks from a Flow into a LocalStore collection object.
   * @param {object} flow - Source Flow definition.
   * @returns {object} LocalStore collection containing exported requests and variables.
   */
  function buildLocalCollectionFromFlow(flow) {
    const reqNodes = (flow?.nodes || []).filter((n) => n.type === "httpRequest");
    const varsObj = { ...(flow?.variables || {}) };
    const startNode = (flow?.nodes || []).find((n) => n.type === "start");
    if (startNode && Array.isArray(startNode.data?.inputs)) {
      for (const inp of startNode.data.inputs) {
        if (inp?.key) varsObj[inp.key] = String(inp.value ?? "");
      }
    }
    const variables = Object.entries(varsObj).map(([key, value]) => ({
      key,
      value: String(value ?? ""),
      enabled: true,
    }));

    const items = reqNodes.map((node, idx) => {
      const data = node.data || {};
      const headers = Array.isArray(data.headers)
        ? data.headers.filter((h) => h && h.key).map((h) => ({ key: h.key, value: String(h.value ?? ""), enabled: h.enabled !== false }))
        : [];
      const body = data.body ? { type: "json", content: String(data.body) } : null;
      return {
        id: `local-req-flow-${idx + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: data.name || `Request ${idx + 1}`,
        $kind: "http-request",
        isLocal: true,
        method: String(data.method || "GET").toUpperCase(),
        url: String(data.url || ""),
        headers,
        queryParams: [],
        body,
        auth: null,
        description: `Exported from Postman Flow "${flow?.name || "Untitled Flow"}"`,
        scripts: {
          beforeRequest: data.preRequestScript || "",
          afterResponse: data.postResponseScript || "",
        },
      };
    });

    return {
      id: `local-col-flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: flow?.name || "Flow Collection",
      $kind: "collection",
      isLocal: true,
      description: flow?.description || `Exported from Flow (${items.length} requests)`,
      variables,
      items,
    };
  }

  /**
   * Export all `httpRequest` blocks from a Flow into a Postman Collection v2.1 JSON object.
   * @param {object} flow - Source Flow definition.
   * @returns {object} Postman Collection v2.1 schema-compliant object.
   */
  function buildPostmanV21CollectionFromFlow(flow) {
    const localCol = buildLocalCollectionFromFlow(flow);
    return {
      info: {
        _postman_id: `flow-${Date.now()}`,
        name: localCol.name,
        description: localCol.description,
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      variable: localCol.variables.map((v) => ({ key: v.key, value: v.value, type: "string" })),
      item: localCol.items.map((item) => {
        const req = {
          method: item.method,
          header: (item.headers || []).map((h) => ({
            key: h.key,
            value: h.value,
            disabled: h.enabled === false,
          })),
          url: { raw: item.url },
          description: item.description || "",
        };
        if (item.body && item.body.content) {
          req.body = {
            mode: "raw",
            raw: item.body.content,
            options: { raw: { language: "json" } },
          };
        }
        const events = [];
        if (item.scripts?.afterResponse) {
          events.push({
            listen: "test",
            script: { type: "text/javascript", exec: item.scripts.afterResponse.split("\n") },
          });
        }
        return { name: item.name, event: events, request: req, response: [] };
      }),
    };
  }

  return {
    STORAGE_KEY,
    LEGACY_JOURNEY_STORAGE_KEY,
    interpolateTemplate,
    splitPath,
    getByPath,
    extractValueByRule,
    discoverResponsePaths,
    createExpect,
    executeEvaluateCode,
    runFlow,
    createEchoDemoFlow,
    createSocialDemoFlow,
    createBlankFlow,
    migrateJourneyToFlow,
    loadFlows,
    saveFlows,
    buildLocalCollectionFromFlow,
    buildPostmanV21CollectionFromFlow,
  };
});
