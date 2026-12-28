import { interpolateTemplate, normalizeHeadersForSend, extractValueByRule, discoverResponsePaths } from "./helpers.js";

async function executeHttpRequestNode({
  node,
  data,
  item,
  nodeStart,
  vars,
  envVars,
  randomFn,
  envUpdates,
  nodeResults,
  executionOrder,
  onEvent,
  dispatchFromPort,
  sendRequest,
  stopOnError,
  state,
}) {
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
        state.allPassed = false;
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
        if (stopOnError) return "break";
        return "continue";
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

        if (!routeSuccess) state.allPassed = false;
        state.totalTests += scriptTests.length;
        state.passedTests += scriptTests.filter((t) => t.passed).length;
        state.failedTests += scriptTests.filter((t) => !t.passed && !t.skipped).length;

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
          if (stopOnError) return "break";
        }
      } catch (err) {
        state.allPassed = false;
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
        if (stopOnError) return "break";
      }
  return "ok";
}

export { executeHttpRequestNode };
