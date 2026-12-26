/**
 * @fileoverview Visual API Journey execution, extraction, assertion, and Postman export engine.
 *
 * Supports DAG topological ordering of journey steps, `{{variable}}` template interpolation,
 * response value extraction (exact, random, first, last, index, header, status), response path
 * discovery, step assertions, async multi-step execution, Postman post-response script
 * generation, LocalStore / Postman v2.1 collection export, built-in demo journeys, and
 * `localStorage` persistence.
 *
 * @example
 * // Node.js
 * const JourneyEngine = require("./journey-engine.js");
 * const journey = JourneyEngine.createSocialDemoJourney("http://127.0.0.1:4010");
 * const summary = await JourneyEngine.runJourney({ journey, sendRequest });
 *
 * @example
 * // Browser global
 * const journeys = window.JourneyEngine.loadJourneys();
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.JourneyEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const STORAGE_KEY = "postman-lightweight.api-journeys.v1";

  /**
   * Replace `{{varName}}` placeholders in a string using `vars`, leaving unknown keys intact.
   *
   * @param {*} text - Template string (non-strings are returned unchanged).
   * @param {Record<string, *>|null|undefined} vars - Variable lookup map.
   * @returns {*} Interpolated string or original non-string value.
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
   * Parse a dot/bracket JSON path string (e.g. `"$.posts[0].title"`) into property/index tokens.
   *
   * @param {string} path - JSON path expression.
   * @returns {Array<string|number>} Ordered path segments (numbers for array indices, `"*"` for wildcard).
   * @example
   * splitPath("$.posts[0].id"); // => ["posts", 0, "id"]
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
   * Safely read a nested value from an object/array using a dot/bracket path expression.
   *
   * @param {*} obj - Root value to traverse.
   * @param {string} path - Path expression (empty, `"$"`, or `"."` returns `obj`).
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
   * Extract a value from an API response using an extraction rule.
   *
   * @param {Object} response - Normalized response `{ status, headers, json?, body? }`.
   * @param {Object} rule - Extraction rule (`{ variableName, source?, mode?, path?, arrayPath?, itemPath?, index? }`).
   * @param {function(): number} [randomFn=Math.random] - RNG function for `mode: "random"`.
   * @returns {{ ok: boolean, value?: string, rawValue?: *, pickedIndex?: number, arrayLength?: number, error?: string }}
   *   Extraction outcome.
   */
  function extractValueByRule(response, rule, randomFn = Math.random) {
    if (!rule || !rule.variableName) {
      return { ok: false, error: "Extraction rule missing variableName" };
    }
    const source = rule.source || "body";
    if (source === "status") {
      return { ok: true, value: String(response.status ?? "") };
    }
    if (source === "header") {
      const val = getHeaderCaseInsensitive(response.headers, rule.path);
      if (val === undefined) {
        return { ok: false, error: `Header '${rule.path}' not found` };
      }
      return { ok: true, value: String(val) };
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
   * Discover inspectable JSON paths (both exact scalar paths and array-item paths)
   * so the UI can let users click any property to extract or randomly pick from an array.
   *
   * @param {*} data - Sample JSON response data.
   * @param {number} [maxDepth=4] - Maximum recursion depth.
   * @returns {{ exact: Array<Object>, arrayItems: Array<Object> }} Discovered scalar and array-item paths.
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
   * Topologically sort journey nodes according to directed edges.
   * When edges exist, only connected workflow nodes are included (isolated scratch nodes
   * sitting unwired on the canvas are skipped unless `options.includeIsolated` is true), and
   * connected chains are followed depth-first so a flow completes end-to-end without jumping prematurely.
   *
   * @param {Array<Object>} [nodes=[]] - Journey step nodes.
   * @param {Array<{ source: string, target: string }>} [edges=[]] - Directed edges between node IDs.
   * @param {Object} [options={}] - Ordering options.
   * @param {boolean} [options.includeIsolated=false] - Include unconnected nodes even when edges exist.
   * @returns {Array<Object>} Ordered journey nodes.
   */
  function orderJourneyNodes(nodes = [], edges = [], options = {}) {
    const includeIsolated = Boolean(options.includeIsolated);
    const nodeMap = new Map();
    const inDegree = new Map();
    const adj = new Map();
    const connectedIds = new Set();

    for (const node of nodes) {
      nodeMap.set(node.id, node);
      inDegree.set(node.id, 0);
      adj.set(node.id, []);
    }

    for (const edge of edges) {
      if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
      if (edge.source === edge.target) continue;
      connectedIds.add(edge.source);
      connectedIds.add(edge.target);
      adj.get(edge.source).push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
    }

    const activeNodes =
      connectedIds.size > 0 && !includeIsolated
        ? nodes.filter((n) => connectedIds.has(n.id))
        : nodes.slice();

    const sortByPos = (a, b) => {
      const ax = a.position?.x ?? 0;
      const bx = b.position?.x ?? 0;
      if (ax !== bx) return ax - bx;
      const ay = a.position?.y ?? 0;
      const by = b.position?.y ?? 0;
      if (ay !== by) return ay - by;
      return String(a.id).localeCompare(String(b.id));
    };

    const roots = activeNodes.filter((n) => (inDegree.get(n.id) || 0) === 0).sort(sortByPos);
    const ordered = [];
    const visited = new Set();

    // Stack-based topological traversal: unlocked downstream neighbors run next
    // so connected chains complete end-to-end before moving to another root.
    const stack = roots.slice().reverse();

    while (stack.length > 0) {
      const current = stack.pop();
      if (visited.has(current.id)) continue;
      visited.add(current.id);
      ordered.push(current);

      const neighbors = (adj.get(current.id) || [])
        .map((id) => nodeMap.get(id))
        .filter(Boolean)
        .sort(sortByPos);

      const ready = [];
      for (const next of neighbors) {
        const nextDeg = (inDegree.get(next.id) || 0) - 1;
        inDegree.set(next.id, nextDeg);
        if (nextDeg <= 0 && !visited.has(next.id)) {
          ready.push(next);
        }
      }
      for (let i = ready.length - 1; i >= 0; i--) {
        stack.push(ready[i]);
      }
    }

    // Fallback if cycle exists: append remaining active nodes deterministically
    if (ordered.length < activeNodes.length) {
      const remaining = activeNodes.filter((n) => !visited.has(n.id)).sort(sortByPos);
      ordered.push(...remaining);
    }

    return ordered;
  }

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
   * Evaluate a journey node's assertions against a normalized HTTP response.
   * Defaults to a `status-ok` (2xx) check when the node defines no explicit assertions.
   *
   * @param {Object} node - Journey node containing `data.assertions`.
   * @param {{ status: number, json?: * }} response - Normalized response object.
   * @returns {Array<{ label: string, passed: boolean, error: string|null }>} Per-assertion outcomes.
   */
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
   * Execute an entire API Journey step by step, interpolating variables, running assertions,
   * extracting variables into shared state, and emitting lifecycle events.
   *
   * @param {Object} params - Execution parameters.
   * @param {Object} params.journey - Journey definition `{ nodes, edges, variables? }`.
   * @param {Record<string, *>} [params.initialVars={}] - Initial variables overriding `journey.variables`.
   * @param {function({ method: string, url: string, headers: Object, body: string|null }): Promise<Object>} params.sendRequest
   *   Async transport function that executes a single HTTP request.
   * @param {function(Object): void} [params.onEvent] - Optional lifecycle event callback (`step-start`, `step-complete`, `step-delay`, `step-error`, `journey-complete`).
   * @param {function(): number} [params.randomFn=Math.random] - RNG function for random extractions.
   * @param {boolean} [params.stopOnError=true] - Halt execution on the first failed step or transport error.
   * @param {number} [params.stepDelayMs=0] - Delay in milliseconds between consecutive steps.
   * @returns {Promise<{
   *   ok: boolean,
   *   totalSteps: number,
   *   executedSteps: number,
   *   passedSteps: number,
   *   failedSteps: number,
   *   durationMs: number,
   *   finalVars: Record<string, *>,
   *   steps: Array<Object>
   * }>} Journey run summary.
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

  /**
   * Generate an idiomatic Postman post-response test script for a single journey step,
   * including `pm.test` assertions, variable extractions, and `postman.setNextRequest(...)`.
   *
   * @param {Object} node - Current journey step node.
   * @param {Object|null} [nextNode=null] - Next step node in execution order, or `null` for the final step.
   * @returns {string} Generated JavaScript post-response script.
   */
  function generateStepPostResponseScript(node, nextNode = null) {
    const data = node.data || {};
    const stepName = data.name || node.id;
    const lines = [
      `// Auto-generated by API Journey — Step: ${stepName}`,
      `let jsonData = null;`,
      `try {`,
      `  jsonData = pm.response.json();`,
      `} catch (e) {`,
      `  jsonData = null;`,
      `}`,
      ``,
    ];

    const assertions = Array.isArray(data.assertions) && data.assertions.length > 0
      ? data.assertions
      : [{ type: "status-ok", label: "Status code is 2xx" }];

    for (const assertion of assertions) {
      if (assertion.type === "status-equals") {
        const expected = Number(assertion.expected ?? 200);
        lines.push(
          `pm.test(${JSON.stringify(`${stepName}: ${assertion.label || `status is ${expected}`}`)}, function () {`,
          `  pm.expect(pm.response.code).to.eql(${expected});`,
          `});`,
          ``
        );
      } else if (assertion.type === "status-ok") {
        lines.push(
          `pm.test(${JSON.stringify(`${stepName}: ${assertion.label || "status is 2xx"}`)}, function () {`,
          `  pm.expect(pm.response.code).to.be.at.least(200);`,
          `  pm.expect(pm.response.code).to.be.below(300);`,
          `});`,
          ``
        );
      } else if (assertion.type === "json-path-exists") {
        const expr = jsAccessChain("jsonData", assertion.path);
        lines.push(
          `pm.test(${JSON.stringify(`${stepName}: ${assertion.label || `has ${assertion.path}`}`)}, function () {`,
          `  pm.expect(${expr}).to.not.be.undefined;`,
          `  pm.expect(${expr}).to.not.be.null;`,
          `});`,
          ``
        );
      } else if (assertion.type === "json-path-equals") {
        const expr = jsAccessChain("jsonData", assertion.path);
        lines.push(
          `pm.test(${JSON.stringify(`${stepName}: ${assertion.label || `${assertion.path} == ${assertion.expected}`}`)}, function () {`,
          `  pm.expect(String(${expr})).to.eql(${JSON.stringify(String(assertion.expected))});`,
          `});`,
          ``
        );
      }
    }

    const rules = Array.isArray(data.extractions) ? data.extractions : [];
    for (const rule of rules) {
      if (!rule || !rule.variableName) continue;
      const varName = rule.variableName;
      const source = rule.source || "body";
      const mode = rule.mode || "exact";

      if (source === "header") {
        lines.push(
          `// Extract header '${rule.path}' -> {{${varName}}}`,
          `const extracted_${sanitizeJsId(varName)} = pm.response.headers.get(${JSON.stringify(rule.path)});`,
          `pm.test(${JSON.stringify(`Extract header ${rule.path} -> ${varName}`)}, function () {`,
          `  pm.expect(extracted_${sanitizeJsId(varName)}).to.not.be.undefined;`,
          `});`,
          `if (extracted_${sanitizeJsId(varName)} !== undefined) {`,
          `  pm.collectionVariables.set(${JSON.stringify(varName)}, String(extracted_${sanitizeJsId(varName)}));`,
          `}`,
          ``
        );
      } else if (mode === "exact") {
        const expr = jsAccessChain("jsonData", rule.path);
        const id = sanitizeJsId(varName);
        lines.push(
          `// Extract '${rule.path}' -> {{${varName}}}`,
          `const extracted_${id} = ${expr};`,
          `pm.test(${JSON.stringify(`Extract ${rule.path} -> ${varName}`)}, function () {`,
          `  pm.expect(extracted_${id}).to.not.be.undefined;`,
          `});`,
          `if (extracted_${id} !== undefined && extracted_${id} !== null) {`,
          `  pm.collectionVariables.set(${JSON.stringify(varName)}, typeof extracted_${id} === "object" ? JSON.stringify(extracted_${id}) : String(extracted_${id}));`,
          `  console.log("[Journey] Set ${varName} =", extracted_${id});`,
          `}`,
          ``
        );
      } else {
        const arrPath = rule.arrayPath !== undefined ? rule.arrayPath : rule.path;
        const arrExpr = arrPath ? jsAccessChain("jsonData", arrPath) : "jsonData";
        const id = sanitizeJsId(varName);
        let pickExpr = `arr_${id}[0]`;
        if (mode === "random") {
          pickExpr = `arr_${id}[Math.floor(Math.random() * arr_${id}.length)]`;
        } else if (mode === "last") {
          pickExpr = `arr_${id}[arr_${id}.length - 1]`;
        } else if (mode === "index") {
          pickExpr = `arr_${id}[${Number(rule.index ?? 0)}]`;
        }
        const valueExpr = rule.itemPath ? jsAccessChain(`picked_${id}`, rule.itemPath) : `picked_${id}`;
        lines.push(
          `// Extract (${mode}) from '${arrPath || "$"}'${rule.itemPath ? `.${rule.itemPath}` : ""} -> {{${varName}}}`,
          `const arr_${id} = ${arrExpr};`,
          `pm.test(${JSON.stringify(`Array '${arrPath || "$"}' is non-empty for ${varName}`)}, function () {`,
          `  pm.expect(Array.isArray(arr_${id})).to.be.true;`,
          `  pm.expect(arr_${id}.length).to.be.above(0);`,
          `});`,
          `if (Array.isArray(arr_${id}) && arr_${id}.length > 0) {`,
          `  const picked_${id} = ${pickExpr};`,
          `  const extracted_${id} = ${valueExpr};`,
          `  pm.test(${JSON.stringify(`Extracted ${varName} (${mode}) is defined`)}, function () {`,
          `    pm.expect(extracted_${id}).to.not.be.undefined;`,
          `  });`,
          `  if (extracted_${id} !== undefined && extracted_${id} !== null) {`,
          `    pm.collectionVariables.set(${JSON.stringify(varName)}, typeof extracted_${id} === "object" ? JSON.stringify(extracted_${id}) : String(extracted_${id}));`,
          `    console.log("[Journey] Picked ${varName} (${mode}) =", extracted_${id});`,
          `  }`,
          `}`,
          ``
        );
      }
    }

    if (nextNode) {
      lines.push(
        `// Next journey step: ${nextNode.data?.name || nextNode.id}`,
        `if (typeof postman !== "undefined" && typeof postman.setNextRequest === "function") {`,
        `  postman.setNextRequest(${JSON.stringify(nextNode.data?.name || nextNode.id)});`,
        `}`
      );
    } else {
      lines.push(
        `// End of API Journey`,
        `if (typeof postman !== "undefined" && typeof postman.setNextRequest === "function") {`,
        `  postman.setNextRequest(null);`,
        `}`
      );
    }

    return lines.join("\n").trim() + "\n";
  }

  function sanitizeJsId(name) {
    return String(name || "var").replace(/[^a-zA-Z0-9_$]/g, "_");
  }

  /**
   * Generate a collection-level overview test script (for Postman Collection > Scripts > Post-response).
   *
   * @param {Object} journey - Journey definition.
   * @returns {string} Generated collection-level JavaScript test script.
   */
  function generateCollectionLevelScript(journey) {
    const ordered = orderJourneyNodes(journey.nodes || [], journey.edges || []);
    const stepList = ordered.map((n, i) => `${i + 1}. ${n.data?.method || "GET"} ${n.data?.name || n.id}`).join("\n//   ");
    return [
      `// =========================================================================`,
      `// Collection-Level Test Script — API Journey: ${journey.name || "Untitled Journey"}`,
      `// Steps (${ordered.length}):`,
      `//   ${stepList}`,
      `// =========================================================================`,
      ``,
      `pm.test("Response time is under 5000ms", function () {`,
      `  pm.expect(pm.response.responseTime).to.be.below(5000);`,
      `});`,
      ``,
      `pm.test("Response does not return 5xx server error", function () {`,
      `  pm.expect(pm.response.code).to.be.below(500);`,
      `});`,
      ``,
    ].join("\n");
  }

  /**
   * Build a postman-lightweight LocalStore collection from a Journey, including generated
   * post-response scripts and initial/extracted collection variables.
   *
   * @param {Object} journey - Journey definition.
   * @returns {Object} Native LocalStore collection object.
   */
  function buildLocalCollectionFromJourney(journey) {
    const ordered = orderJourneyNodes(journey.nodes || [], journey.edges || []);
    const colId = `local-col-journey-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const varsObj = journey.variables || {};
    const variables = Object.entries(varsObj).map(([key, value]) => ({
      key,
      value: String(value ?? ""),
      enabled: true,
    }));

    // Ensure every extracted variable also appears in collection variables list (initially empty)
    const existingKeys = new Set(variables.map((v) => v.key));
    for (const node of ordered) {
      for (const rule of node.data?.extractions || []) {
        if (rule?.variableName && !existingKeys.has(rule.variableName)) {
          existingKeys.add(rule.variableName);
          variables.push({ key: rule.variableName, value: "", enabled: true });
        }
      }
    }

    const items = ordered.map((node, idx) => {
      const nextNode = ordered[idx + 1] || null;
      const data = node.data || {};
      const headers = Array.isArray(data.headers)
        ? data.headers
            .filter((h) => h && h.key)
            .map((h) => ({ key: h.key, value: String(h.value ?? ""), enabled: h.enabled !== false }))
        : [];
      const body = data.body
        ? { type: "json", content: String(data.body) }
        : null;
      const postResponse = generateStepPostResponseScript(node, nextNode);

      return {
        id: `local-req-j-${idx + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: data.name || `Step ${idx + 1}`,
        $kind: "http-request",
        isLocal: true,
        method: String(data.method || "GET").toUpperCase(),
        url: String(data.url || ""),
        headers,
        queryParams: [],
        body,
        auth: null,
        description: data.description || `Step ${idx + 1} of API Journey "${journey.name || "Untitled Journey"}"`,
        scripts: {
          beforeRequest: data.preRequestScript || "",
          afterResponse: postResponse,
        },
      };
    });

    return {
      id: colId,
      name: journey.name || "API Journey Collection",
      $kind: "collection",
      isLocal: true,
      description: journey.description || `Generated from API Journey (${ordered.length} steps)`,
      variables,
      collectionScript: generateCollectionLevelScript(journey),
      items,
    };
  }

  /**
   * Build a standard Postman Collection v2.1.0 JSON object ready for import or Newman/Postman CLI.
   *
   * @param {Object} journey - Journey definition.
   * @returns {Object} Postman Collection v2.1.0 JSON object.
   */
  function buildPostmanV21CollectionFromJourney(journey) {
    const localCol = buildLocalCollectionFromJourney(journey);
    const collectionLevelScript = generateCollectionLevelScript(journey);

    return {
      info: {
        _postman_id: `journey-${Date.now()}`,
        name: localCol.name,
        description: localCol.description,
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      variable: localCol.variables.map((v) => ({
        key: v.key,
        value: v.value,
        type: "string",
      })),
      event: [
        {
          listen: "test",
          script: {
            type: "text/javascript",
            exec: collectionLevelScript.split("\n"),
          },
        },
      ],
      item: localCol.items.map((item) => {
        const events = [];
        if (item.scripts?.beforeRequest && item.scripts.beforeRequest.trim()) {
          events.push({
            listen: "prerequest",
            script: {
              type: "text/javascript",
              exec: item.scripts.beforeRequest.split("\n"),
            },
          });
        }
        if (item.scripts?.afterResponse && item.scripts.afterResponse.trim()) {
          events.push({
            listen: "test",
            script: {
              type: "text/javascript",
              exec: item.scripts.afterResponse.split("\n"),
            },
          });
        }

        const req = {
          method: item.method,
          header: (item.headers || []).map((h) => ({
            key: h.key,
            value: h.value,
            disabled: h.enabled === false,
          })),
          url: {
            raw: item.url,
          },
          description: item.description || "",
        };

        if (item.body && item.body.content) {
          req.body = {
            mode: "raw",
            raw: item.body.content,
            options: {
              raw: { language: "json" },
            },
          };
        }

        return {
          name: item.name,
          event: events,
          request: req,
          response: [],
        };
      }),
    };
  }

  /**
   * Create the built-in Social Feed demo journey:
   * Login -> List Posts -> Random Post Detail -> Like -> Comment -> Share -> Logout.
   *
   * @param {string} [baseUrl="http://127.0.0.1:4010"] - Demo server base URL.
   * @returns {Object} Demo journey definition.
   */
  function createSocialDemoJourney(baseUrl = "http://127.0.0.1:4010") {
    const id = `journey-social-demo-${Date.now()}`;
    return {
      id,
      name: "Social App User Journey (Demo)",
      description:
        "End-to-end flow: Login → List Posts → Pick Random Post ID → Post Detail → Like → Comment → Share → Logout",
      variables: {
        baseUrl,
        email: "demo@example.com",
        password: "secret123",
      },
      nodes: [
        {
          id: "step-login",
          type: "apiStep",
          position: { x: 40, y: 120 },
          data: {
            name: "1. Login",
            method: "POST",
            url: "{{baseUrl}}/api/auth/login",
            headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
            body: JSON.stringify({ email: "{{email}}", password: "{{password}}" }, null, 2),
            assertions: [
              { type: "status-equals", expected: 200, label: "Login succeeds (200)" },
              { type: "json-path-exists", path: "token", label: "Returns bearer token" },
            ],
            extractions: [
              { id: "ext-token", variableName: "token", source: "body", mode: "exact", path: "token" },
              { id: "ext-user", variableName: "userId", source: "body", mode: "exact", path: "user.id" },
            ],
          },
        },
        {
          id: "step-posts",
          type: "apiStep",
          position: { x: 350, y: 120 },
          data: {
            name: "2. List Posts",
            method: "GET",
            url: "{{baseUrl}}/api/posts",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Posts loaded (200)" },
              { type: "json-path-exists", path: "posts", label: "Contains posts array" },
            ],
            extractions: [
              {
                id: "ext-random-post",
                variableName: "postId",
                source: "body",
                mode: "random",
                arrayPath: "posts",
                itemPath: "id",
              },
            ],
          },
        },
        {
          id: "step-detail",
          type: "apiStep",
          position: { x: 660, y: 120 },
          data: {
            name: "3. Get Post Detail",
            method: "GET",
            url: "{{baseUrl}}/api/posts/{{postId}}",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Post detail found (200)" },
              { type: "json-path-exists", path: "post.title", label: "Has post title" },
            ],
            extractions: [
              { id: "ext-title", variableName: "postTitle", source: "body", mode: "exact", path: "post.title" },
            ],
          },
        },
        {
          id: "step-like",
          type: "apiStep",
          position: { x: 180, y: 360 },
          data: {
            name: "4. Like Post",
            method: "POST",
            url: "{{baseUrl}}/api/posts/{{postId}}/like",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Post liked (200)" },
              { type: "json-path-exists", path: "likes", label: "Returns updated likes count" },
            ],
            extractions: [],
          },
        },
        {
          id: "step-comment",
          type: "apiStep",
          position: { x: 480, y: 360 },
          data: {
            name: "5. Comment on Post",
            method: "POST",
            url: "{{baseUrl}}/api/posts/{{postId}}/comment",
            headers: [
              { key: "Authorization", value: "Bearer {{token}}", enabled: true },
              { key: "Content-Type", value: "application/json", enabled: true },
            ],
            body: JSON.stringify({ text: "Awesome read: {{postTitle}}!" }, null, 2),
            assertions: [
              { type: "status-equals", expected: 201, label: "Comment created (201)" },
              { type: "json-path-exists", path: "comment.id", label: "Returns comment id" },
            ],
            extractions: [
              { id: "ext-cmt", variableName: "commentId", source: "body", mode: "exact", path: "comment.id" },
            ],
          },
        },
        {
          id: "step-share",
          type: "apiStep",
          position: { x: 780, y: 360 },
          data: {
            name: "6. Share Post",
            method: "POST",
            url: "{{baseUrl}}/api/posts/{{postId}}/share",
            headers: [
              { key: "Authorization", value: "Bearer {{token}}", enabled: true },
              { key: "Content-Type", value: "application/json", enabled: true },
            ],
            body: JSON.stringify({ channel: "twitter" }, null, 2),
            assertions: [
              { type: "status-equals", expected: 200, label: "Post shared (200)" },
              { type: "json-path-exists", path: "shareUrl", label: "Returns share URL" },
            ],
            extractions: [
              { id: "ext-share", variableName: "shareUrl", source: "body", mode: "exact", path: "shareUrl" },
            ],
          },
        },
        {
          id: "step-logout",
          type: "apiStep",
          position: { x: 1080, y: 240 },
          data: {
            name: "7. Logout",
            method: "POST",
            url: "{{baseUrl}}/api/auth/logout",
            headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Logged out (200)" },
              { type: "json-path-equals", path: "loggedOut", expected: "true", label: "loggedOut is true" },
            ],
            extractions: [],
          },
        },
      ],
      edges: [
        { id: "e-1-2", source: "step-login", target: "step-posts", label: "{{token}}", animated: true },
        { id: "e-2-3", source: "step-posts", target: "step-detail", label: "🎲 {{postId}}", animated: true },
        { id: "e-3-4", source: "step-detail", target: "step-like", label: "{{postId}}", animated: true },
        { id: "e-4-5", source: "step-like", target: "step-comment", label: "{{postTitle}}", animated: true },
        { id: "e-5-6", source: "step-comment", target: "step-share", label: "{{postId}}", animated: true },
        { id: "e-6-7", source: "step-share", target: "step-logout", label: "{{token}}", animated: true },
      ],
    };
  }

  /**
   * Create the built-in JSONPlaceholder demo journey covering core REST operations:
   * List Posts -> Get Post -> Nested Comments -> Filter Comments -> Create -> Update (PUT) -> Patch -> Delete.
   *
   * @param {string} [baseUrl="https://jsonplaceholder.typicode.com"] - API base URL.
   * @returns {Object} Demo journey definition.
   */
  function createJsonPlaceholderDemoJourney(baseUrl = "https://jsonplaceholder.typicode.com") {
    const id = `journey-jsonplaceholder-demo-${Date.now()}`;
    return {
      id,
      name: "JSONPlaceholder API Journey (Demo)",
      description:
        "Live REST API flow using jsonplaceholder.typicode.com: List → Get → Nested Comments → Filter → Create → Update → Patch → Delete",
      variables: {
        baseUrl,
      },
      nodes: [
        {
          id: "step-list-posts",
          type: "apiStep",
          position: { x: 40, y: 120 },
          data: {
            name: "1. List Posts",
            method: "GET",
            url: "{{baseUrl}}/posts",
            headers: [{ key: "Accept", value: "application/json", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Posts loaded (200)" },
              { type: "json-path-exists", path: "0.id", label: "Returns posts array" },
            ],
            extractions: [
              {
                id: "ext-random-post-id",
                variableName: "postId",
                source: "body",
                mode: "random",
                arrayPath: "",
                itemPath: "id",
              },
            ],
          },
        },
        {
          id: "step-get-post",
          type: "apiStep",
          position: { x: 350, y: 120 },
          data: {
            name: "2. Get Post Detail",
            method: "GET",
            url: "{{baseUrl}}/posts/{{postId}}",
            headers: [{ key: "Accept", value: "application/json", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Post detail found (200)" },
              { type: "json-path-exists", path: "title", label: "Has post title" },
            ],
            extractions: [
              { id: "ext-post-title", variableName: "postTitle", source: "body", mode: "exact", path: "title" },
              { id: "ext-post-user", variableName: "userId", source: "body", mode: "exact", path: "userId" },
            ],
          },
        },
        {
          id: "step-nested-comments",
          type: "apiStep",
          position: { x: 660, y: 120 },
          data: {
            name: "3. Get Post Comments (Nested)",
            method: "GET",
            url: "{{baseUrl}}/posts/{{postId}}/comments",
            headers: [{ key: "Accept", value: "application/json", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Nested comments loaded (200)" },
              { type: "json-path-exists", path: "0.email", label: "Contains comment items" },
            ],
            extractions: [
              { id: "ext-comment-email", variableName: "commentEmail", source: "body", mode: "exact", path: "0.email" },
            ],
          },
        },
        {
          id: "step-filter-comments",
          type: "apiStep",
          position: { x: 970, y: 120 },
          data: {
            name: "4. Filter Comments by Post",
            method: "GET",
            url: "{{baseUrl}}/comments?postId={{postId}}",
            headers: [{ key: "Accept", value: "application/json", enabled: true }],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Filtered comments loaded (200)" },
              { type: "json-path-exists", path: "0.id", label: "Has filtered comments" },
            ],
            extractions: [],
          },
        },
        {
          id: "step-create-post",
          type: "apiStep",
          position: { x: 40, y: 360 },
          data: {
            name: "5. Create Post",
            method: "POST",
            url: "{{baseUrl}}/posts",
            headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
            body: JSON.stringify(
              {
                title: "Follow-up to {{postTitle}}",
                body: "Created during API Journey demo by user {{userId}}.",
                userId: 1,
              },
              null,
              2
            ),
            assertions: [
              { type: "status-equals", expected: 201, label: "Post created (201)" },
              { type: "json-path-exists", path: "id", label: "Returns created post id" },
            ],
            extractions: [
              { id: "ext-created-id", variableName: "createdPostId", source: "body", mode: "exact", path: "id" },
            ],
          },
        },
        {
          id: "step-update-post",
          type: "apiStep",
          position: { x: 350, y: 360 },
          data: {
            name: "6. Update Post (PUT)",
            method: "PUT",
            url: "{{baseUrl}}/posts/{{postId}}",
            headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
            body: JSON.stringify(
              {
                id: 1,
                title: "Updated: {{postTitle}}",
                body: "Full replacement payload via PUT.",
                userId: 1,
              },
              null,
              2
            ),
            assertions: [
              { type: "status-equals", expected: 200, label: "Post updated (200)" },
              { type: "json-path-exists", path: "title", label: "Returns updated title" },
            ],
            extractions: [],
          },
        },
        {
          id: "step-patch-post",
          type: "apiStep",
          position: { x: 660, y: 360 },
          data: {
            name: "7. Patch Post (PATCH)",
            method: "PATCH",
            url: "{{baseUrl}}/posts/{{postId}}",
            headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
            body: JSON.stringify(
              {
                title: "Patched Title for Post #{{postId}}",
              },
              null,
              2
            ),
            assertions: [
              { type: "status-equals", expected: 200, label: "Post patched (200)" },
              { type: "json-path-exists", path: "title", label: "Returns patched title" },
            ],
            extractions: [],
          },
        },
        {
          id: "step-delete-post",
          type: "apiStep",
          position: { x: 970, y: 360 },
          data: {
            name: "8. Delete Post",
            method: "DELETE",
            url: "{{baseUrl}}/posts/{{postId}}",
            headers: [],
            body: "",
            assertions: [
              { type: "status-equals", expected: 200, label: "Post deleted (200)" },
            ],
            extractions: [],
          },
        },
      ],
      edges: [
        { id: "e-1-2", source: "step-list-posts", target: "step-get-post", label: "🎲 {{postId}}", animated: true },
        { id: "e-2-3", source: "step-get-post", target: "step-nested-comments", label: "{{postId}}", animated: true },
        { id: "e-3-4", source: "step-nested-comments", target: "step-filter-comments", label: "{{postId}}", animated: true },
        { id: "e-4-5", source: "step-filter-comments", target: "step-create-post", label: "{{postTitle}}", animated: true },
        { id: "e-5-6", source: "step-create-post", target: "step-update-post", label: "{{postId}}", animated: true },
        { id: "e-6-7", source: "step-update-post", target: "step-patch-post", label: "{{postId}}", animated: true },
        { id: "e-7-8", source: "step-patch-post", target: "step-delete-post", label: "{{postId}}", animated: true },
      ],
    };
  }

  /**
   * Load persisted journeys from a Storage-compatible object (defaults to browser `localStorage`).
   *
   * @param {Storage|null} [storage] - Storage backend with `getItem(key)`.
   * @returns {Array<Object>} Parsed array of journeys, or `[]` on missing/corrupt data.
   */
  function loadJourneys(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  /**
   * Persist an array of journeys to a Storage-compatible object (defaults to browser `localStorage`).
   *
   * @param {Array<Object>} journeys - Journeys array to serialize.
   * @param {Storage|null} [storage] - Storage backend with `setItem(key, value)`.
   * @returns {boolean} `true` if saved successfully, `false` otherwise.
   */
  function saveJourneys(journeys, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(journeys) ? journeys : []));
      return true;
    } catch (_) {
      return false;
    }
  }

  return {
    STORAGE_KEY,
    interpolateTemplate,
    splitPath,
    getByPath,
    extractValueByRule,
    discoverResponsePaths,
    orderJourneyNodes,
    evaluateAssertions,
    runJourney,
    generateStepPostResponseScript,
    generateCollectionLevelScript,
    buildLocalCollectionFromJourney,
    buildPostmanV21CollectionFromJourney,
    createSocialDemoJourney,
    createJsonPlaceholderDemoJourney,
    loadJourneys,
    saveJourneys,
  };
});
