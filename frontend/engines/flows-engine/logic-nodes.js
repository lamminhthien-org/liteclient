import { formatValue, interpolateTemplate, getByPath } from "./helpers.js";
import { executeEvaluateCode, evaluateConditionBlock } from "./runner.js";

async function executeLogicNode({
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
  allLogs,
  onEvent,
  dispatchFromPort,
  stopOnError,
  state,
}) {
  if (node.type === "evaluate") {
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

      state.totalTests += evalOut.tests.length;
      state.passedTests += evalOut.evals.passed;
      state.failedTests += evalOut.evals.failed;

      const passed = evalOut.ok && evalOut.evals.failed === 0;
      if (!passed) state.allPassed = false;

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
        state.allPassed = false;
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
  return "ok";
}

export { executeLogicNode };
