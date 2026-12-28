import { isPlainObject, computePerformanceMetrics, normalizeOptions } from "./csv-data.js";

function buildRunPlan(
  requests,
  { selectedIds = null, orderIds = null, options = {}, iterationRows = [] } = {}
) {
  const source = Array.isArray(requests) ? requests : [];

  let filtered = source.slice();
  if (selectedIds instanceof Set) {
    filtered = source.filter((req) => req && selectedIds.has(req.id));
  } else if (Array.isArray(selectedIds)) {
    const selectedSet = new Set(selectedIds);
    filtered = source.filter((req) => req && selectedSet.has(req.id));
  }

  let ordered = filtered;
  if (Array.isArray(orderIds) && orderIds.length > 0) {
    const byId = new Map();
    for (const req of filtered) {
      if (req && req.id !== undefined) {
        byId.set(req.id, req);
      }
    }

    const placed = new Set();
    ordered = [];
    for (const id of orderIds) {
      if (byId.has(id) && !placed.has(id)) {
        ordered.push(byId.get(id));
        placed.add(id);
      }
    }
    for (const req of filtered) {
      if (!req || !placed.has(req.id)) {
        ordered.push(req);
      }
    }
  }

  const normalizedOptions = normalizeOptions(options);
  const normalizedRows = Array.isArray(iterationRows) ? iterationRows.slice() : [];
  const totalSteps = ordered.length * normalizedOptions.iterations;

  return {
    requests: ordered,
    options: normalizedOptions,
    iterationRows: normalizedRows,
    totalSteps,
  };
}

function waitWithAbort(ms, signal) {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
      resolve();
    }, ms);
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function executeRun(plan, executeStep, callbacks = {}) {
  const safePlan = isPlainObject(plan) ? plan : {};
  const requests = Array.isArray(safePlan.requests) ? safePlan.requests : [];
  const options = normalizeOptions(safePlan.options);
  const iterationRows = Array.isArray(safePlan.iterationRows) ? safePlan.iterationRows : [];
  const totalSteps = requests.length * options.iterations;

  const signal = callbacks && callbacks.signal ? callbacks.signal : null;
  const onStepComplete = callbacks && typeof callbacks.onStepComplete === "function"
    ? callbacks.onStepComplete
    : null;

  const startTs = Date.now();
  const startedAt = new Date(startTs).toISOString();

  const results = [];
  let aborted = false;
  let stopEarly = false;
  let passedRequests = 0;
  let failedRequests = 0;
  let totalTests = 0;
  let passedTests = 0;
  let failedTests = 0;

  for (let iteration = 0; iteration < options.iterations; iteration += 1) {
    if (aborted || stopEarly) break;
    const iterationData = iterationRows.length > 0 ? (iterationRows[iteration] ?? null) : null;

    for (let index = 0; index < requests.length; index += 1) {
      if (signal && signal.aborted) {
        aborted = true;
        break;
      }

      const request = requests[index];
      let stepOutput;
      try {
        stepOutput = await executeStep({
          request,
          index,
          iteration,
          iterationData,
          options,
        });
      } catch (err) {
        stepOutput = {
          status: 0,
          statusText: "",
          ok: false,
          durationMs: 0,
          sizeBytes: 0,
          headers: null,
          body: null,
          tests: [],
          logs: [],
          error: err && err.message ? err.message : String(err),
        };
      }

      const rawOut = isPlainObject(stepOutput) ? stepOutput : {};
      const tests = Array.isArray(rawOut.tests) ? rawOut.tests : [];
      const hasFailedTest = tests.some((t) => !t || !t.passed);
      const error = rawOut.error ?? null;
      const ok = Boolean(rawOut.ok) && !error;

      const result = {
        requestId: request && request.id !== undefined ? request.id : null,
        requestName: request && request.name ? String(request.name) : "Untitled Request",
        method: request && request.method ? String(request.method).toUpperCase() : "GET",
        url: request && request.url ? String(request.url) : "",
        iteration,
        index,
        iterationData,
        status: Number.isFinite(Number(rawOut.status)) ? Number(rawOut.status) : 0,
        statusText: rawOut.statusText ? String(rawOut.statusText) : "",
        ok,
        durationMs: Number.isFinite(Number(rawOut.durationMs))
          ? Math.max(0, Number(rawOut.durationMs))
          : 0,
        sizeBytes: Number.isFinite(Number(rawOut.sizeBytes))
          ? Math.max(0, Number(rawOut.sizeBytes))
          : 0,
        headers: options.persistResponses ? (rawOut.headers ?? null) : null,
        body: options.persistResponses ? (rawOut.body ?? null) : null,
        tests,
        logs: options.turnOffLogs ? [] : (Array.isArray(rawOut.logs) ? rawOut.logs : []),
        error,
      };

      results.push(result);

      if (ok) {
        passedRequests += 1;
      } else {
        failedRequests += 1;
      }

      for (const t of tests) {
        totalTests += 1;
        if (t && t.passed) {
          passedTests += 1;
        } else {
          failedTests += 1;
        }
      }

      const completedSteps = results.length;
      const progress = {
        completedSteps,
        totalSteps,
        iteration,
        index,
        percent: totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 100,
      };

      if (onStepComplete) {
        onStepComplete(result, progress);
      }

      if (options.stopOnError && (!result.ok || Boolean(result.error) || hasFailedTest)) {
        stopEarly = true;
        break;
      }

      const isLastStep =
        iteration === options.iterations - 1 && index === requests.length - 1;
      if (!isLastStep && options.delayMs > 0) {
        await waitWithAbort(options.delayMs, signal);
        if (signal && signal.aborted) {
          aborted = true;
          break;
        }
      }
    }
  }

  const finishedTs = Date.now();
  const finishedAt = new Date(finishedTs).toISOString();
  const durationMs = Math.max(0, finishedTs - startTs);
  const performance = computePerformanceMetrics(results);
  const summary = {
    totalSteps,
    completedSteps: results.length,
    passedRequests,
    failedRequests,
    totalTests,
    passedTests,
    failedTests,
  };

  const runOk = !aborted && failedRequests === 0 && failedTests === 0;

  return {
    ok: runOk,
    aborted,
    startedAt,
    finishedAt,
    durationMs,
    results,
    summary,
    performance,
  };
}

function formatRunSummaryText(runResult) {
  if (!isPlainObject(runResult)) {
    return "No run results available.";
  }
  const summary = isPlainObject(runResult.summary) ? runResult.summary : {};
  const perf = isPlainObject(runResult.performance) ? runResult.performance : {};
  const completed = Number(summary.completedSteps) || 0;
  const total = Number(summary.totalSteps) || 0;
  const passedReqs = Number(summary.passedRequests) || 0;
  const failedReqs = Number(summary.failedRequests) || 0;
  const totalTests = Number(summary.totalTests) || 0;
  const passedTests = Number(summary.passedTests) || 0;
  const failedTests = Number(summary.failedTests) || 0;
  const durationMs = Number(runResult.durationMs) || 0;

  let label = "Passed";
  if (runResult.aborted) {
    label = "Aborted";
  } else if (!runResult.ok || failedReqs > 0 || failedTests > 0) {
    label = "Failed";
  }

  const parts = [`${label}: ${passedReqs}/${completed || total} requests passed`];
  if (completed < total) {
    parts.push(`(${completed}/${total} executed)`);
  }
  if (totalTests > 0) {
    parts.push(`${passedTests}/${totalTests} tests passed`);
  }
  parts.push(`in ${durationMs}ms`);

  if (completed > 0 && Number.isFinite(Number(perf.avgMs))) {
    const avgMs = Number(perf.avgMs);
    const p95Ms = Number.isFinite(Number(perf.p95Ms)) ? Number(perf.p95Ms) : avgMs;
    parts.push(`(avg ${avgMs}ms, p95 ${p95Ms}ms)`);
  }

  return parts.join(" ");
}

export { buildRunPlan, waitWithAbort, executeRun, formatRunSummaryText };
