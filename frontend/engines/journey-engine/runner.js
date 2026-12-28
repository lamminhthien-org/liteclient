import { interpolateTemplate, splitPath, getByPath, extractValueByRule, orderJourneyNodes } from "./extract.js";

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

function evaluateAssertions(node, response) {
  const assertions = Array.isArray(node.data?.assertions) && node.data.assertions.length > 0
    ? node.data.assertions
    : [{ type: "status-ok", label: "Status is 2xx" }];

  const results = [];
  for (const assertion of assertions) {
    if (assertion.type === "status-equals") {
      const expected = Number(assertion.expected ?? 200);
      const passed = Number(response.status) === expected;
      results.push({
        label: assertion.label || `Status equals ${expected}`,
        passed,
        error: passed ? null : `Expected status ${expected}, got ${response.status}`,
      });
    } else if (assertion.type === "status-ok") {
      const passed = Number(response.status) >= 200 && Number(response.status) < 300;
      results.push({
        label: assertion.label || "Status is 2xx",
        passed,
        error: passed ? null : `Expected 2xx status, got ${response.status}`,
      });
    } else if (assertion.type === "json-path-exists") {
      const val = getByPath(response.json, assertion.path);
      const passed = val !== undefined && val !== null;
      results.push({
        label: assertion.label || `Response has '${assertion.path}'`,
        passed,
        error: passed ? null : `Path '${assertion.path}' missing in JSON response`,
      });
    } else if (assertion.type === "json-path-equals") {
      const val = getByPath(response.json, assertion.path);
      const passed = String(val) === String(assertion.expected);
      results.push({
        label: assertion.label || `${assertion.path} == ${assertion.expected}`,
        passed,
        error: passed ? null : `Expected '${assertion.expected}', got '${val}'`,
      });
    }
  }
  return results;
}

/**
 * Execute an entire API Journey step by step.
 */
async function runJourney({
  journey,
  initialVars = {},
  sendRequest,
  onEvent,
  randomFn = Math.random,
  stopOnError = true,
  stepDelayMs = 0,
}) {
  if (typeof sendRequest !== "function") {
    throw new Error("runJourney requires a sendRequest function");
  }
  const orderedNodes = orderJourneyNodes(journey.nodes || [], journey.edges || []);
  const delayMs = Math.max(0, Number(stepDelayMs) || 0);
  const vars = {
    ...(journey.variables || {}),
    ...initialVars,
  };

  const stepResults = [];
  let allPassed = true;
  const startedAt = Date.now();

  for (let idx = 0; idx < orderedNodes.length; idx++) {
    const node = orderedNodes[idx];
    const stepData = node.data || {};
    const method = String(stepData.method || "GET").toUpperCase();
    const resolvedUrl = interpolateTemplate(String(stepData.url || ""), vars);
    const resolvedHeaders = normalizeHeadersForSend(stepData.headers, vars);
    const rawBody = stepData.body ? interpolateTemplate(String(stepData.body), vars) : null;

    if (onEvent) {
      onEvent({
        type: "step-start",
        nodeId: node.id,
        index: idx,
        total: orderedNodes.length,
        method,
        url: resolvedUrl,
        varsSnapshot: { ...vars },
      });
    }

    const stepStart = Date.now();
    try {
      const resp = await sendRequest({
        method,
        url: resolvedUrl,
        headers: resolvedHeaders,
        body: rawBody,
      });

      const durationMs = resp.durationMs ?? (Date.now() - stepStart);
      let parsedJson = resp.json;
      if (parsedJson === undefined && typeof resp.bodyText === "string" && resp.bodyText.trim()) {
        try {
          parsedJson = JSON.parse(resp.bodyText);
        } catch (_) {
          parsedJson = undefined;
        }
      }

      const normalizedResp = {
        status: resp.status,
        statusText: resp.statusText || "",
        headers: resp.headers || {},
        bodyText: resp.bodyText ?? (parsedJson !== undefined ? JSON.stringify(parsedJson, null, 2) : ""),
        json: parsedJson,
        durationMs,
      };

      const assertionResults = evaluateAssertions(node, normalizedResp);
      const extractions = [];
      const rules = Array.isArray(stepData.extractions) ? stepData.extractions : [];
      let extractionFailed = false;

      for (const rule of rules) {
        if (!rule || !rule.variableName) continue;
        const res = extractValueByRule(normalizedResp, rule, randomFn);
        extractions.push({
          rule,
          ...res,
        });
        if (res.ok) {
          vars[rule.variableName] = res.value;
        } else {
          extractionFailed = true;
        }
      }

      const assertionsPassed = assertionResults.every((a) => a.passed);
      const stepPassed = assertionsPassed && !extractionFailed;
      if (!stepPassed) allPassed = false;

      const record = {
        nodeId: node.id,
        name: stepData.name || node.id,
        method,
        url: resolvedUrl,
        headers: resolvedHeaders,
        requestBody: rawBody,
        response: normalizedResp,
        assertions: assertionResults,
        extractions,
        passed: stepPassed,
        durationMs,
      };
      stepResults.push(record);

      if (onEvent) {
        onEvent({
          type: "step-complete",
          nodeId: node.id,
          result: record,
          varsSnapshot: { ...vars },
        });
      }

      if (!stepPassed && stopOnError) {
        break;
      }

      if (delayMs > 0 && idx < orderedNodes.length - 1) {
        if (onEvent) {
          onEvent({
            type: "step-delay",
            delayMs,
            completedNodeId: node.id,
            nextNodeId: orderedNodes[idx + 1].id,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    } catch (err) {
      allPassed = false;
      const record = {
        nodeId: node.id,
        name: stepData.name || node.id,
        method,
        url: resolvedUrl,
        headers: resolvedHeaders,
        requestBody: rawBody,
        response: null,
        assertions: [],
        extractions: [],
        passed: false,
        error: err.message || String(err),
        durationMs: Date.now() - stepStart,
      };
      stepResults.push(record);

      if (onEvent) {
        onEvent({
          type: "step-error",
          nodeId: node.id,
          result: record,
          varsSnapshot: { ...vars },
        });
      }

      if (stopOnError) {
        break;
      }
    }
  }

  const summary = {
    ok: allPassed,
    totalSteps: orderedNodes.length,
    executedSteps: stepResults.length,
    passedSteps: stepResults.filter((s) => s.passed).length,
    failedSteps: stepResults.filter((s) => !s.passed).length,
    durationMs: Date.now() - startedAt,
    finalVars: vars,
    steps: stepResults,
  };

  if (onEvent) {
    onEvent({ type: "journey-complete", summary });
  }

  return summary;
}

function jsAccessChain(rootExpr, path) {
  const tokens = splitPath(path);
  let expr = rootExpr;
  for (const token of tokens) {
    if (typeof token === "number") {
      expr += `?.[${token}]`;
    } else if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(token)) {
      expr += `?.${token}`;
    } else {
      expr += `?.[${JSON.stringify(token)}]`;
    }
  }
  return expr;
}

export { normalizeHeadersForSend, evaluateAssertions, runJourney, jsAccessChain };
