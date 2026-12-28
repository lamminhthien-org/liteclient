import { formatValue, interpolateVariables, createHeadersObject } from "./helpers.js";
import { createExpect } from "./expect.js";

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

export { runScript, extractScriptText, extractScriptsFromItem };
