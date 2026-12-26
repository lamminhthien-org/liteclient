/**
 * @fileoverview Collection Runner engine for Postman Lightweight.
 *
 * Provides pure helpers to parse CSV/JSON iteration data files, build ordered
 * run plans, execute multi-iteration request runs with abort/delay/stopOnError
 * support, compute latency percentiles, and format human-readable run summaries.
 *
 * @example
 * const CollectionRunner = require("./runner-engine.js");
 * const plan = CollectionRunner.buildRunPlan(requests, {
 *   options: { iterations: 2, delayMs: 100 },
 * });
 * const run = await CollectionRunner.executeRun(plan, async ({ request }) => {
 *   return { status: 200, statusText: "OK", ok: true, durationMs: 42 };
 * });
 * console.log(CollectionRunner.formatRunSummaryText(run));
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CollectionRunner = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  /**
   * Immutable default configuration for collection runs.
   * @type {Readonly<{runType: string, runMethod: string, iterations: number, delayMs: number, persistResponses: boolean, turnOffLogs: boolean, stopOnError: boolean, keepVariables: boolean, ignoreCookies: boolean, saveCookies: boolean}>}
   */
  const DEFAULT_OPTIONS = Object.freeze({
    runType: "functional",
    runMethod: "local",
    iterations: 1,
    delayMs: 0,
    persistResponses: true,
    turnOffLogs: false,
    stopOnError: true,
    keepVariables: true,
    ignoreCookies: false,
    saveCookies: true,
  });

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function parseCsvRows(text) {
    const rows = [];
    let currentRow = [];
    let currentField = "";
    let inQuotes = false;
    let i = 0;

    while (i < text.length) {
      const ch = text[i];

      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            currentField += '"';
            i += 2;
            continue;
          }
          inQuotes = false;
          i += 1;
          continue;
        }
        currentField += ch;
        i += 1;
        continue;
      }

      if (ch === '"') {
        inQuotes = true;
        i += 1;
        continue;
      }

      if (ch === ",") {
        currentRow.push(currentField);
        currentField = "";
        i += 1;
        continue;
      }

      if (ch === "\r" || ch === "\n") {
        currentRow.push(currentField);
        currentField = "";
        rows.push(currentRow);
        currentRow = [];
        if (ch === "\r" && text[i + 1] === "\n") {
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }

      currentField += ch;
      i += 1;
    }

    if (inQuotes) {
      return { ok: false, error: "Unclosed quote in CSV data." };
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }

    const nonEmptyRows = rows.filter((row) =>
      row.some((cell) => String(cell).trim() !== "")
    );
    return { ok: true, rows: nonEmptyRows };
  }

  /**
   * Parse CSV or JSON iteration data into row objects and column names.
   *
   * @param {string} rawText - Raw CSV or JSON text (UTF-8 BOM is stripped automatically).
   * @param {"auto"|"json"|"csv"} [format="auto"] - Input format or `"auto"` to detect from content.
   * @returns {{ok: boolean, rows: Array<Record<string, any>>, columns: string[], format?: string, error?: string}}
   *   Parse result containing `rows` and `columns` on success, or `error` on failure.
   * @example
   * parseIterationData("id,name\n1,Alice\n2,Bob");
   * // => { ok: true, rows: [{ id: "1", name: "Alice" }, { id: "2", name: "Bob" }], columns: ["id", "name"], format: "csv" }
   */
  function parseIterationData(rawText, format = "auto") {
    if (typeof rawText !== "string") {
      return { ok: false, error: "Iteration data must be a string.", rows: [], columns: [] };
    }

    const cleaned = rawText.replace(/^\uFEFF/, "").trim();
    if (!cleaned) {
      return { ok: false, error: "Iteration data is empty.", rows: [], columns: [] };
    }

    let resolvedFormat = String(format || "auto").toLowerCase();
    if (resolvedFormat === "auto") {
      resolvedFormat = cleaned.startsWith("[") || cleaned.startsWith("{") ? "json" : "csv";
    }

    if (resolvedFormat === "json") {
      let parsed;
      try {
        parsed = JSON.parse(cleaned);
      } catch (err) {
        return {
          ok: false,
          error: `Invalid JSON: ${err && err.message ? err.message : String(err)}`,
          rows: [],
          columns: [],
        };
      }

      if (!Array.isArray(parsed)) {
        return {
          ok: false,
          error: "JSON iteration data must be an array of objects.",
          rows: [],
          columns: [],
        };
      }

      const columns = [];
      const colSet = new Set();
      const rows = [];

      for (let i = 0; i < parsed.length; i += 1) {
        const entry = parsed[i];
        if (!isPlainObject(entry)) {
          return {
            ok: false,
            error: `JSON item at index ${i} must be an object.`,
            rows: [],
            columns: [],
          };
        }
        for (const key of Object.keys(entry)) {
          if (!colSet.has(key)) {
            colSet.add(key);
            columns.push(key);
          }
        }
        rows.push({ ...entry });
      }

      return { ok: true, rows, columns, format: "json" };
    }

    if (resolvedFormat === "csv") {
      const parsedCsv = parseCsvRows(cleaned);
      if (!parsedCsv.ok) {
        return { ok: false, error: parsedCsv.error, rows: [], columns: [] };
      }

      if (parsedCsv.rows.length === 0) {
        return { ok: false, error: "CSV data contains no rows.", rows: [], columns: [] };
      }

      const headerRow = parsedCsv.rows[0].map((col) => String(col).trim());

      const rows = [];
      for (let r = 1; r < parsedCsv.rows.length; r += 1) {
        const rawRow = parsedCsv.rows[r];
        const rowObj = {};
        for (let c = 0; c < headerRow.length; c += 1) {
          const colName = headerRow[c];
          if (!colName) continue;
          rowObj[colName] = rawRow[c] !== undefined ? rawRow[c] : "";
        }
        rows.push(rowObj);
      }

      const columns = headerRow.filter(Boolean);
      return { ok: true, rows, columns, format: "csv" };
    }

    return {
      ok: false,
      error: `Unsupported iteration data format: ${resolvedFormat}`,
      rows: [],
      columns: [],
    };
  }

  function percentile(sortedValues, pct) {
    if (sortedValues.length === 0) return 0;
    const rank = Math.ceil((pct / 100) * sortedValues.length) - 1;
    const index = Math.min(sortedValues.length - 1, Math.max(0, rank));
    return sortedValues[index];
  }

  /**
   * Compute aggregate latency, error rate, and throughput metrics from step results.
   *
   * @param {Array<{ok?: boolean, error?: any, durationMs?: number}>} results - Step results.
   * @returns {{totalRequests: number, successfulRequests: number, failedRequests: number, errorRate: number, minMs: number, avgMs: number, p50Ms: number, p90Ms: number, p95Ms: number, maxMs: number, totalDurationMs: number, throughputRps: number}}
   *   Aggregated performance metrics (all zeros when `results` is empty).
   * @example
   * computePerformanceMetrics([{ ok: true, durationMs: 50 }, { ok: false, durationMs: 150 }]);
   */
  function computePerformanceMetrics(results) {
    const list = Array.isArray(results) ? results : [];
    const totalRequests = list.length;

    if (totalRequests === 0) {
      return {
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        errorRate: 0,
        minMs: 0,
        avgMs: 0,
        p50Ms: 0,
        p90Ms: 0,
        p95Ms: 0,
        maxMs: 0,
        totalDurationMs: 0,
        throughputRps: 0,
      };
    }

    let successfulRequests = 0;
    let totalDurationMs = 0;
    const durations = [];

    for (const item of list) {
      const ok = Boolean(item && item.ok && !item.error);
      if (ok) successfulRequests += 1;
      const ms = item && Number.isFinite(Number(item.durationMs))
        ? Math.max(0, Number(item.durationMs))
        : 0;
      durations.push(ms);
      totalDurationMs += ms;
    }

    durations.sort((a, b) => a - b);

    const failedRequests = totalRequests - successfulRequests;
    const errorRate = failedRequests / totalRequests;
    const minMs = durations[0];
    const maxMs = durations[durations.length - 1];
    const avgMs = Math.round((totalDurationMs / totalRequests) * 100) / 100;
    const p50Ms = percentile(durations, 50);
    const p90Ms = percentile(durations, 90);
    const p95Ms = percentile(durations, 95);
    const throughputRps = totalDurationMs > 0
      ? Math.round(((totalRequests / totalDurationMs) * 1000) * 100) / 100
      : 0;

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      errorRate,
      minMs,
      avgMs,
      p50Ms,
      p90Ms,
      p95Ms,
      maxMs,
      totalDurationMs,
      throughputRps,
    };
  }

  function normalizeOptions(rawOptions = {}) {
    const merged = { ...DEFAULT_OPTIONS, ...(isPlainObject(rawOptions) ? rawOptions : {}) };
    const rawIterations = Number(merged.iterations);
    const iterations = Number.isFinite(rawIterations) ? Math.max(1, Math.floor(rawIterations)) : 1;
    const rawDelay = Number(merged.delayMs);
    const delayMs = Number.isFinite(rawDelay) ? Math.max(0, Math.floor(rawDelay)) : 0;

    return {
      runType: String(merged.runType || DEFAULT_OPTIONS.runType),
      runMethod: String(merged.runMethod || DEFAULT_OPTIONS.runMethod),
      iterations,
      delayMs,
      persistResponses: Boolean(merged.persistResponses),
      turnOffLogs: Boolean(merged.turnOffLogs),
      stopOnError: Boolean(merged.stopOnError),
      keepVariables: Boolean(merged.keepVariables),
      ignoreCookies: Boolean(merged.ignoreCookies),
      saveCookies: Boolean(merged.saveCookies),
    };
  }

  /**
   * Build a normalized execution plan by filtering, reordering, and clamping run options.
   *
   * @param {Array<object>} requests - Candidate requests in the collection.
   * @param {object} [config] - Plan configuration.
   * @param {Set<string>|Array<string>|null} [config.selectedIds=null] - Subset of request IDs to include.
   * @param {Array<string>|null} [config.orderIds=null] - Preferred execution order of request IDs.
   * @param {object} [config.options={}] - Run options merged with `DEFAULT_OPTIONS`.
   * @param {Array<Record<string, any>>} [config.iterationRows=[]] - Per-iteration data rows.
   * @returns {{requests: Array<object>, options: object, iterationRows: Array<Record<string, any>>, totalSteps: number}}
   *   Normalized run plan ready for `executeRun`.
   * @example
   * const plan = buildRunPlan(requests, { selectedIds: ["r1", "r2"], options: { iterations: 3 } });
   */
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

  /**
   * Execute a run plan sequentially across iterations and requests.
   *
   * @param {{requests?: Array<object>, options?: object, iterationRows?: Array<object>}} plan - Run plan from `buildRunPlan`.
   * @param {(ctx: {request: object, index: number, iteration: number, iterationData: object|null, options: object}) => Promise<object>} executeStep
   *   Async callback that executes a single request step and returns its result.
   * @param {object} [callbacks] - Optional lifecycle hooks and abort control.
   * @param {AbortSignal} [callbacks.signal] - Signal to abort the run between steps or during delays.
   * @param {(result: object, progress: {completedSteps: number, totalSteps: number, iteration: number, index: number, percent: number}) => void} [callbacks.onStepComplete]
   *   Called after each step finishes.
   * @returns {Promise<{ok: boolean, aborted: boolean, startedAt: string, finishedAt: string, durationMs: number, results: Array<object>, summary: object, performance: object}>}
   *   Completed run report with per-step results, summary counts, and performance metrics.
   */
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

  /**
   * Format a completed run report into a concise single-line summary string.
   *
   * @param {object|null} runResult - Result object returned by `executeRun`.
   * @returns {string} Human-readable summary (e.g. `"Passed: 3/3 requests passed in 120ms (avg 40ms, p95 60ms)"`).
   * @example
   * formatRunSummaryText(runResult);
   */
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

  return {
    DEFAULT_OPTIONS,
    parseIterationData,
    computePerformanceMetrics,
    buildRunPlan,
    executeRun,
    formatRunSummaryText,
  };
});
