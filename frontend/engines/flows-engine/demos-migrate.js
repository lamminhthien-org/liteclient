import { executeHttpRequestNode } from "./http-node.js";
import { executeLogicNode } from "./logic-nodes.js";

/**
 * Execute a Postman Flow graph starting from Start blocks (or root blocks)
 * following port-specific edges.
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
  const state = { allPassed: true, totalTests: 0, passedTests: 0, failedTests: 0 };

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
      const flowAction = await executeHttpRequestNode({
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
      });
      if (flowAction === "break") break;
      if (flowAction === "continue") continue;
    } else {
      const flowAction = await executeLogicNode({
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
      });
      if (flowAction === "break") break;
    }

    if (delayMs > 0 && queue.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const summary = {
    ok: state.allPassed,
    durationMs: Date.now() - startedAt,
    executedNodes: executionOrder.length,
    totalNodes: executableNodes.length,
    passedNodes: executionOrder.filter((r) => r.status === "passed").length,
    failedNodes: executionOrder.filter((r) => r.status === "failed").length,
    tests: { total: state.totalTests, passed: state.passedTests, failed: state.failedTests },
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

export { runFlow };
