import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const CollectionRunner = require("./runner-engine.js");

test("DEFAULT_OPTIONS matches expected defaults", () => {
  assert.deepEqual(CollectionRunner.DEFAULT_OPTIONS, {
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
  assert.equal(Object.isFrozen(CollectionRunner.DEFAULT_OPTIONS), true);
});

test("parseIterationData parses JSON array of objects and collects columns", () => {
  const raw = JSON.stringify([
    { user: "alice", role: "admin" },
    { user: "bob", active: true },
  ]);
  const res = CollectionRunner.parseIterationData(raw, "auto");
  assert.equal(res.ok, true);
  assert.equal(res.format, "json");
  assert.deepEqual(res.columns, ["user", "role", "active"]);
  assert.deepEqual(res.rows, [
    { user: "alice", role: "admin" },
    { user: "bob", active: true },
  ]);
});

test("parseIterationData handles empty JSON array", () => {
  const res = CollectionRunner.parseIterationData("[]", "json");
  assert.equal(res.ok, true);
  assert.equal(res.format, "json");
  assert.deepEqual(res.rows, []);
  assert.deepEqual(res.columns, []);
});

test("parseIterationData rejects invalid JSON shapes and syntax", () => {
  const badSyntax = CollectionRunner.parseIterationData("{bad json", "json");
  assert.equal(badSyntax.ok, false);
  assert.deepEqual(badSyntax.rows, []);
  assert.deepEqual(badSyntax.columns, []);

  const notArray = CollectionRunner.parseIterationData('{"a":1}', "auto");
  assert.equal(notArray.ok, false);

  const nonObjectItem = CollectionRunner.parseIterationData('[{"a":1}, "str"]', "json");
  assert.equal(nonObjectItem.ok, false);

  const nullItem = CollectionRunner.parseIterationData("[null]", "json");
  assert.equal(nullItem.ok, false);

  const nestedArray = CollectionRunner.parseIterationData("[[1,2]]", "json");
  assert.equal(nestedArray.ok, false);
});

test("parseIterationData parses CSV with quoted fields, commas, escaped quotes, CRLF and LF", () => {
  const csv = [
    '\uFEFFid,name,note',
    '1,"Doe, Jane","Said ""hello"""',
    '2,Bob,"line1',
    'line2"',
    '3,Carol',
    '',
  ].join("\r\n");

  const res = CollectionRunner.parseIterationData(csv, "auto");
  assert.equal(res.ok, true);
  assert.equal(res.format, "csv");
  assert.deepEqual(res.columns, ["id", "name", "note"]);
  assert.deepEqual(res.rows, [
    { id: "1", name: "Doe, Jane", note: 'Said "hello"' },
    { id: "2", name: "Bob", note: "line1\r\nline2" },
    { id: "3", name: "Carol", note: "" },
  ]);
});

test("parseIterationData handles CSV errors and empty/unsupported inputs", () => {
  const unclosed = CollectionRunner.parseIterationData('a,b\n1,"oops', "csv");
  assert.equal(unclosed.ok, false);
  assert.match(unclosed.error, /unclosed/i);

  const empty = CollectionRunner.parseIterationData("   \n  ", "auto");
  assert.equal(empty.ok, false);

  const nonString = CollectionRunner.parseIterationData(null, "auto");
  assert.equal(nonString.ok, false);

  const badFmt = CollectionRunner.parseIterationData("a,b\n1,2", "xml");
  assert.equal(badFmt.ok, false);
  assert.match(badFmt.error, /unsupported/i);
});

test("computePerformanceMetrics returns zeros for empty input", () => {
  assert.deepEqual(CollectionRunner.computePerformanceMetrics([]), {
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
  });
});

test("computePerformanceMetrics calculates percentiles, errorRate, and throughput", () => {
  const results = [
    { ok: true, durationMs: 10 },
    { ok: true, durationMs: 20 },
    { ok: true, durationMs: 30 },
    { ok: true, durationMs: 40 },
    { ok: true, durationMs: 50 },
    { ok: true, durationMs: 60 },
    { ok: true, durationMs: 70 },
    { ok: true, durationMs: 80 },
    { ok: false, durationMs: 90 },
    { ok: true, error: "timeout", durationMs: 100 },
  ];

  const metrics = CollectionRunner.computePerformanceMetrics(results);
  assert.equal(metrics.totalRequests, 10);
  assert.equal(metrics.successfulRequests, 8);
  assert.equal(metrics.failedRequests, 2);
  assert.equal(metrics.errorRate, 0.2);
  assert.equal(metrics.minMs, 10);
  assert.equal(metrics.maxMs, 100);
  assert.equal(metrics.avgMs, 55);
  assert.equal(metrics.p50Ms, 50);
  assert.equal(metrics.p90Ms, 90);
  assert.equal(metrics.p95Ms, 100);
  assert.equal(metrics.totalDurationMs, 550);
  assert.equal(metrics.throughputRps, Math.round((10 / 550) * 1000 * 100) / 100);
});

test("buildRunPlan filters, orders, keeps unmentioned requests, and clamps options", () => {
  const requests = [
    { id: "r1", name: "First", method: "GET", url: "/1" },
    { id: "r2", name: "Second", method: "POST", url: "/2" },
    { id: "r3", name: "Third", method: "DELETE", url: "/3" },
    { id: "r4", name: "Fourth", method: "PUT", url: "/4" },
  ];

  const plan = CollectionRunner.buildRunPlan(requests, {
    selectedIds: ["r1", "r3", "r4"],
    orderIds: ["r4", "nonexistent", "r1"],
    options: { iterations: -2, delayMs: -50, turnOffLogs: true },
    iterationRows: [{ env: "dev" }],
  });

  assert.deepEqual(
    plan.requests.map((r) => r.id),
    ["r4", "r1", "r3"]
  );
  assert.equal(plan.options.iterations, 1);
  assert.equal(plan.options.delayMs, 0);
  assert.equal(plan.options.turnOffLogs, true);
  assert.equal(plan.options.persistResponses, true);
  assert.equal(plan.totalSteps, 3);
  assert.deepEqual(plan.iterationRows, [{ env: "dev" }]);

  // Verify original array was not mutated
  assert.deepEqual(
    requests.map((r) => r.id),
    ["r1", "r2", "r3", "r4"]
  );

  // Also works with Set for selectedIds and clamps float/NaN
  const plan2 = CollectionRunner.buildRunPlan(requests, {
    selectedIds: new Set(["r2", "r3"]),
    options: { iterations: 2.9, delayMs: NaN },
  });
  assert.deepEqual(plan2.requests.map((r) => r.id), ["r2", "r3"]);
  assert.equal(plan2.options.iterations, 2);
  assert.equal(plan2.options.delayMs, 0);
  assert.equal(plan2.totalSteps, 4);
});

test("executeRun runs multiple iterations with iterationData and progress callbacks", async () => {
  const requests = [
    { id: "r1", name: "Get User", method: "GET", url: "/users/{{id}}" },
    { id: "r2", name: "Get Posts", method: "GET", url: "/posts" },
  ];
  const iterationRows = [{ id: "101" }, { id: "202" }];
  const plan = CollectionRunner.buildRunPlan(requests, {
    options: { iterations: 2, persistResponses: true, turnOffLogs: false },
    iterationRows,
  });

  const seen = [];
  const progressEvents = [];

  const run = await CollectionRunner.executeRun(
    plan,
    async ({ request, index, iteration, iterationData }) => {
      seen.push({ id: request.id, index, iteration, data: iterationData });
      return {
        status: 200,
        statusText: "OK",
        ok: true,
        durationMs: 25,
        sizeBytes: 128,
        headers: { "content-type": "application/json" },
        body: `{"user":"${iterationData.id}"}`,
        tests: [{ name: "status is 200", passed: true, error: null }],
        logs: ["step ran"],
        error: null,
      };
    },
    {
      onStepComplete(result, progress) {
        progressEvents.push({ reqId: result.requestId, ...progress });
      },
    }
  );

  assert.equal(run.ok, true);
  assert.equal(run.aborted, false);
  assert.equal(run.results.length, 4);
  assert.deepEqual(seen, [
    { id: "r1", index: 0, iteration: 0, data: { id: "101" } },
    { id: "r2", index: 1, iteration: 0, data: { id: "101" } },
    { id: "r1", index: 0, iteration: 1, data: { id: "202" } },
    { id: "r2", index: 1, iteration: 1, data: { id: "202" } },
  ]);
  assert.deepEqual(progressEvents.map((e) => e.percent), [25, 50, 75, 100]);
  assert.deepEqual(run.summary, {
    totalSteps: 4,
    completedSteps: 4,
    passedRequests: 4,
    failedRequests: 0,
    totalTests: 4,
    passedTests: 4,
    failedTests: 0,
  });
  assert.equal(run.results[0].body, '{"user":"101"}');
  assert.deepEqual(run.results[0].headers, { "content-type": "application/json" });
  assert.deepEqual(run.results[0].logs, ["step ran"]);
});

test("executeRun strips body/headers when persistResponses is false and logs when turnOffLogs is true", async () => {
  const plan = CollectionRunner.buildRunPlan(
    [{ id: "r1", name: "Ping", method: "GET", url: "/ping" }],
    { options: { persistResponses: false, turnOffLogs: true } }
  );

  const run = await CollectionRunner.executeRun(plan, async () => ({
    status: 200,
    statusText: "OK",
    ok: true,
    durationMs: 12,
    sizeBytes: 50,
    headers: { "x-secret": "1" },
    body: "secret body",
    tests: [],
    logs: ["debug log"],
    error: null,
  }));

  assert.equal(run.results[0].headers, null);
  assert.equal(run.results[0].body, null);
  assert.deepEqual(run.results[0].logs, []);
});

test("executeRun stopOnError stops on failed test, HTTP failure, or thrown error", async () => {
  const requests = [
    { id: "r1", name: "A", method: "GET", url: "/a" },
    { id: "r2", name: "B", method: "GET", url: "/b" },
    { id: "r3", name: "C", method: "GET", url: "/c" },
  ];

  // Case 1: failed test stops early when stopOnError is true
  const planTestFail = CollectionRunner.buildRunPlan(requests, {
    options: { stopOnError: true },
  });
  const runTestFail = await CollectionRunner.executeRun(planTestFail, async ({ index }) => ({
    status: 200,
    statusText: "OK",
    ok: true,
    durationMs: 10,
    tests: [{ name: "check", passed: index !== 1, error: index === 1 ? "mismatch" : null }],
    logs: [],
  }));
  assert.equal(runTestFail.ok, false);
  assert.equal(runTestFail.aborted, false);
  assert.equal(runTestFail.summary.completedSteps, 2);
  assert.equal(runTestFail.summary.totalSteps, 3);
  assert.equal(runTestFail.summary.failedTests, 1);

  // Case 2: thrown error captured when stopOnError is false continues run
  const planContinue = CollectionRunner.buildRunPlan(requests, {
    options: { stopOnError: false },
  });
  const runContinue = await CollectionRunner.executeRun(planContinue, async ({ index }) => {
    if (index === 0) throw new Error("network down");
    return { status: 200, statusText: "OK", ok: true, durationMs: 5, tests: [], logs: [] };
  });
  assert.equal(runContinue.ok, false);
  assert.equal(runContinue.summary.completedSteps, 3);
  assert.equal(runContinue.summary.passedRequests, 2);
  assert.equal(runContinue.summary.failedRequests, 1);
  assert.equal(runContinue.results[0].error, "network down");
});

test("executeRun respects AbortSignal before step and during delay", async () => {
  const requests = [
    { id: "r1", name: "A", method: "GET", url: "/a" },
    { id: "r2", name: "B", method: "GET", url: "/b" },
    { id: "r3", name: "C", method: "GET", url: "/c" },
  ];

  // Abort during delayMs should resolve quickly without running step 2
  const controller = new AbortController();
  const plan = CollectionRunner.buildRunPlan(requests, {
    options: { delayMs: 5000, stopOnError: false },
  });

  const start = Date.now();
  const run = await CollectionRunner.executeRun(
    plan,
    async () => {
      setTimeout(() => controller.abort(), 15);
      return { status: 200, statusText: "OK", ok: true, durationMs: 5, tests: [], logs: [] };
    },
    { signal: controller.signal }
  );
  const elapsed = Date.now() - start;

  assert.equal(run.aborted, true);
  assert.equal(run.ok, false);
  assert.equal(run.results.length, 1);
  assert.ok(elapsed < 1000, `expected quick abort, took ${elapsed}ms`);

  // Pre-aborted signal runs 0 steps
  const preAborted = new AbortController();
  preAborted.abort();
  const runZero = await CollectionRunner.executeRun(
    plan,
    async () => {
      throw new Error("should not run");
    },
    { signal: preAborted.signal }
  );
  assert.equal(runZero.aborted, true);
  assert.equal(runZero.ok, false);
  assert.equal(runZero.results.length, 0);
});

test("formatRunSummaryText produces concise summaries for passed, failed, aborted, and empty", () => {
  const passedText = CollectionRunner.formatRunSummaryText({
    ok: true,
    aborted: false,
    durationMs: 120,
    summary: {
      totalSteps: 3,
      completedSteps: 3,
      passedRequests: 3,
      failedRequests: 0,
      totalTests: 4,
      passedTests: 4,
      failedTests: 0,
    },
    performance: { avgMs: 40, p95Ms: 60 },
  });
  assert.match(passedText, /Passed: 3\/3 requests passed/);
  assert.match(passedText, /4\/4 tests passed/);
  assert.match(passedText, /120ms/);
  assert.match(passedText, /avg 40ms, p95 60ms/);

  const abortedText = CollectionRunner.formatRunSummaryText({
    ok: false,
    aborted: true,
    durationMs: 30,
    summary: {
      totalSteps: 4,
      completedSteps: 1,
      passedRequests: 1,
      failedRequests: 0,
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
    },
    performance: { avgMs: 30, p95Ms: 30 },
  });
  assert.match(abortedText, /Aborted: 1\/1 requests passed/);
  assert.match(abortedText, /\(1\/4 executed\)/);

  const emptyText = CollectionRunner.formatRunSummaryText(null);
  assert.equal(emptyText, "No run results available.");

  const failedText = CollectionRunner.formatRunSummaryText({
    ok: false,
    aborted: false,
    durationMs: 55,
    summary: {
      totalSteps: 2,
      completedSteps: 2,
      passedRequests: 1,
      failedRequests: 1,
      totalTests: 2,
      passedTests: 1,
      failedTests: 1,
    },
    performance: { avgMs: 25, p95Ms: "not-a-number" },
  });
  assert.match(failedText, /Failed: 1\/2 requests passed/);
  assert.match(failedText, /avg 25ms, p95 25ms/);

  const minimalText = CollectionRunner.formatRunSummaryText({ ok: true });
  assert.match(minimalText, /Passed: 0\/0 requests passed in 0ms/);
});

test("parseIterationData covers empty CSV rows, LF line endings, and blank header columns", () => {
  const onlyCommas = CollectionRunner.parseIterationData(",", "csv");
  assert.equal(onlyCommas.ok, false);
  assert.match(onlyCommas.error, /no rows/i);

  const blankCol = CollectionRunner.parseIterationData("a,,b\n1,ignored,2\n3,ignored,4", "csv");
  assert.equal(blankCol.ok, true);
  assert.deepEqual(blankCol.columns, ["a", "b"]);
  assert.deepEqual(blankCol.rows, [
    { a: "1", b: "2" },
    { a: "3", b: "4" },
  ]);

  const defaultFormat = CollectionRunner.parseIterationData("x\r1");
  assert.equal(defaultFormat.ok, true);
  assert.deepEqual(defaultFormat.rows, [{ x: "1" }]);
});

test("computePerformanceMetrics handles non-array input, invalid durations, and zero total duration", () => {
  assert.equal(CollectionRunner.computePerformanceMetrics(null).totalRequests, 0);

  const zeroDur = CollectionRunner.computePerformanceMetrics([
    null,
    { ok: true, durationMs: NaN },
    { ok: true, durationMs: -5 },
  ]);
  assert.equal(zeroDur.totalRequests, 3);
  assert.equal(zeroDur.successfulRequests, 2);
  assert.equal(zeroDur.failedRequests, 1);
  assert.equal(zeroDur.totalDurationMs, 0);
  assert.equal(zeroDur.throughputRps, 0);
});

test("buildRunPlan handles non-array inputs, default config, and duplicate/missing IDs", () => {
  const emptyPlan = CollectionRunner.buildRunPlan(null);
  assert.deepEqual(emptyPlan.requests, []);
  assert.equal(emptyPlan.totalSteps, 0);

  const plan = CollectionRunner.buildRunPlan(
    [{ id: "a" }, { name: "no-id" }, { id: "b" }],
    {
      orderIds: ["b", "b", "a"],
      options: null,
      iterationRows: "not-an-array",
    }
  );
  assert.deepEqual(plan.requests.map((r) => r.id ?? r.name), ["b", "a", "no-id"]);
  assert.deepEqual(plan.iterationRows, []);
});

test("executeRun covers normal delay completion, synchronous abort before delay, and edge outputs", async () => {
  const controller = new AbortController();
  const plan = CollectionRunner.buildRunPlan(
    [{ id: "r1" }, { id: "r2" }],
    { options: { delayMs: 5, stopOnError: false } }
  );

  // Normal delay completion with an active (non-aborted) signal
  const runNormal = await CollectionRunner.executeRun(
    plan,
    async ({ index }) => {
      if (index === 0) return null; // non-object stepOutput
      throw "string-error"; // non-Error throw
    },
    { signal: controller.signal }
  );
  assert.equal(runNormal.ok, false);
  assert.equal(runNormal.aborted, false);
  assert.equal(runNormal.results.length, 2);
  assert.equal(runNormal.results[0].requestName, "Untitled Request");
  assert.equal(runNormal.results[0].method, "GET");
  assert.equal(runNormal.results[1].error, "string-error");

  // Delay completion without signal
  const runNoSignal = await CollectionRunner.executeRun(plan, async () => ({
    ok: true,
    status: "bad",
    durationMs: "bad",
    sizeBytes: "bad",
    logs: "not-array",
    tests: [null, { name: "t", passed: true }],
  }));
  assert.equal(runNoSignal.results.length, 2);
  assert.equal(runNoSignal.summary.failedTests, 2);

  // Abort synchronously during step 0 so waitWithAbort sees signal.aborted immediately
  const syncAbortController = new AbortController();
  const runSyncAbort = await CollectionRunner.executeRun(
    plan,
    async () => {
      syncAbortController.abort();
      return { ok: true, status: 200, durationMs: 1 };
    },
    { signal: syncAbortController.signal }
  );
  assert.equal(runSyncAbort.aborted, true);
  assert.equal(runSyncAbort.results.length, 1);

  // Non-object plan and iterationRows shorter than iterations
  const emptyRun = await CollectionRunner.executeRun(null, async () => ({ ok: true }));
  assert.equal(emptyRun.ok, true);
  assert.equal(emptyRun.results.length, 0);

  const shortRowsPlan = CollectionRunner.buildRunPlan([{ id: "r1" }], {
    options: { iterations: 2 },
    iterationRows: [{ k: 1 }],
  });
  const shortRun = await CollectionRunner.executeRun(shortRowsPlan, async () => ({ ok: true }));
  assert.deepEqual(shortRun.results[0].iterationData, { k: 1 });
  assert.equal(shortRun.results[1].iterationData, null);
});

test("exposes window.CollectionRunner when loaded in a browser-like global without module", () => {
  const filePath = path.join(__dirname, "runner-engine.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
  assert.equal(typeof sandbox.CollectionRunner.buildRunPlan, "function");
  assert.equal(sandbox.CollectionRunner.DEFAULT_OPTIONS.iterations, 1);
});
