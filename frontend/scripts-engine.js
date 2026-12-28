/* Generated from frontend/engines/scripts-engine/ — run `npm run build:engines` to rebuild. */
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

  // frontend/engines/scripts-engine/index.js
  var index_exports = {};
  __export(index_exports, {
    extractScriptsFromItem: () => extractScriptsFromItem,
    interpolateVariables: () => interpolateVariables,
    normalizeVariablesMap: () => normalizeVariablesMap,
    resolveVariableScopes: () => resolveVariableScopes,
    runScript: () => runScript
  });

  // frontend/engines/scripts-engine/helpers.js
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
    if (val === void 0) return "undefined";
    if (val === null) return "null";
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }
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
        } else if (v !== void 0 && v !== null) {
          out[key] = String(v);
        }
      }
    }
    return out;
  }
  function resolveVariableScopes(collectionVars, envVars) {
    const col = collectionVars && typeof collectionVars === "object" ? collectionVars : {};
    const env = envVars && typeof envVars === "object" ? envVars : {};
    const merged = {};
    const details = {};
    for (const [k, v] of Object.entries(col)) {
      if (v !== void 0 && v !== null) {
        merged[k] = String(v);
        details[k] = { value: String(v), scope: "collection" };
      }
    }
    for (const [k, v] of Object.entries(env)) {
      if (v !== void 0 && v !== null) {
        merged[k] = String(v);
        details[k] = { value: String(v), scope: "environment" };
      }
    }
    return { merged, details };
  }
  function interpolateVariables(template, vars) {
    if (typeof template !== "string") return template;
    if (!vars || typeof vars !== "object") return template;
    return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== void 0 && vars[key] !== null) {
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
        }
      },
      upsert: {
        enumerable: false,
        value(header) {
          if (header && header.key) {
            obj[String(header.key)] = String(header.value ?? "");
          }
        }
      },
      get: {
        enumerable: false,
        value(name) {
          const target = String(name || "").toLowerCase();
          for (const [k, v] of Object.entries(obj)) {
            if (k.toLowerCase() === target) return v;
          }
          return void 0;
        }
      },
      remove: {
        enumerable: false,
        value(name) {
          const target = String(name || "").toLowerCase();
          for (const k of Object.keys(obj)) {
            if (k.toLowerCase() === target) delete obj[k];
          }
        }
      },
      toObject: {
        enumerable: false,
        value() {
          return { ...obj };
        }
      }
    });
    return obj;
  }

  // frontend/engines/scripts-engine/expect.js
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
          actual === void 0,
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
        const hasProp = actual !== null && actual !== void 0 && (typeof actual === "object" || typeof actual === "function") && prop in actual;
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
      }
    };
    return chain;
  }

  // frontend/engines/scripts-engine/runtime.js
  function runScript(code, context = {}) {
    const vars = { ...context.vars || context.environment || {} };
    const colVars = { ...context.collectionVars || {} };
    const tests = [];
    const logs = [];
    const reqInput = context.request || {};
    const mutatedRequest = {
      url: reqInput.url ?? "",
      method: reqInput.method ?? "GET",
      headers: createHeadersObject(reqInput.headers),
      body: reqInput.body ?? ""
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
          body: mutatedRequest.body
        }
      };
    }
    const capturedConsole = {
      log: (...args) => logs.push(args.map(formatValue).join(" ")),
      info: (...args) => logs.push(args.map(formatValue).join(" ")),
      warn: (...args) => logs.push(`[warn] ${args.map(formatValue).join(" ")}`),
      error: (...args) => logs.push(`[error] ${args.map(formatValue).join(" ")}`)
    };
    const envApi = {
      get: (k) => Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : void 0,
      set: (k, v) => {
        vars[String(k)] = v;
      },
      unset: (k) => {
        delete vars[String(k)];
      },
      has: (k) => Object.prototype.hasOwnProperty.call(vars, k),
      toObject: () => ({ ...vars })
    };
    const collectionVarsApi = {
      get: (k) => Object.prototype.hasOwnProperty.call(colVars, k) ? colVars[k] : void 0,
      set: (k, v) => {
        colVars[String(k)] = v;
      },
      unset: (k) => {
        delete colVars[String(k)];
      },
      has: (k) => Object.prototype.hasOwnProperty.call(colVars, k),
      toObject: () => ({ ...colVars })
    };
    const variablesApi = {
      get: (k) => Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : Object.prototype.hasOwnProperty.call(colVars, k) ? colVars[k] : void 0,
      set: envApi.set,
      unset: envApi.unset,
      has: (k) => Object.prototype.hasOwnProperty.call(vars, k) || Object.prototype.hasOwnProperty.call(colVars, k),
      replaceIn: (str) => interpolateVariables(str, { ...colVars, ...vars })
    };
    let responseApi = void 0;
    if (context.response) {
      const rawBody = typeof context.response.body === "string" ? context.response.body : context.response.body != null ? JSON.stringify(context.response.body) : "";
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
            }
          }
        }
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
            error: err && err.message ? err.message : String(err)
          });
        }
      },
      expect: createExpect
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
          body: mutatedRequest.body
        }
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
          body: mutatedRequest.body
        }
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
  function extractScriptsFromItem(item) {
    const result = { beforeRequest: "", afterResponse: "" };
    if (!item || typeof item !== "object") return result;
    if (item.scripts) {
      if (Array.isArray(item.scripts)) {
        for (const s of item.scripts) {
          const kind = (s.type || s.listen || "").toLowerCase();
          const code = extractScriptText(s);
          if (kind === "beforerequest" || kind === "before_request" || kind === "prerequest") {
            result.beforeRequest = code;
          } else if (kind === "afterresponse" || kind === "after_response" || kind === "postresponse" || kind === "post_response" || kind === "test") {
            result.afterResponse = code;
          }
        }
      } else if (typeof item.scripts === "object") {
        result.beforeRequest = extractScriptText(
          item.scripts.beforeRequest ?? item.scripts.preRequest ?? item.scripts.prerequest ?? item.scripts.before_request
        );
        result.afterResponse = extractScriptText(
          item.scripts.afterResponse ?? item.scripts.postResponse ?? item.scripts.test ?? item.scripts.after_response ?? item.scripts.post_response
        );
      }
    }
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
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.ScriptsEngine = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
