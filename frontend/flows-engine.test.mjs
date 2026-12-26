import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createDemoServer } from "../examples/journey-demo-server/server.mjs";

const require = createRequire(import.meta.url);
const FlowsEngine = require("./flows-engine.js");
const JourneyEngine = require("./journey-engine.js");

test("Echo Flow executes Start -> HTTP Request -> Evaluate (pm.test) -> Display with exact Postman test schema", async () => {
  const flow = FlowsEngine.createEchoDemoFlow();

  const summary = await FlowsEngine.runFlow({
    flow,
    sendRequest: async ({ method, url }) => {
      assert.equal(method, "POST");
      assert.equal(url, "https://postman-echo.com/post");
      return {
        status: 200,
        statusText: "OK",
        headers: { "content-type": "application/json" },
        bodyText: JSON.stringify({ echoed: true }),
        durationMs: 12,
      };
    },
  });

  assert.equal(summary.ok, true);
  assert.equal(summary.executedNodes, 4);
  assert.equal(summary.tests.total, 1);
  assert.equal(summary.tests.passed, 1);

  const dispRes = summary.nodeResults["disp-1"];
  assert.ok(dispRes);
  assert.deepEqual(dispRes.input, [
    {
      name: "Status code is 200",
      passed: true,
      error: null,
      index: 0,
      skipped: false,
    },
  ]);
});

test("HTTP Request routes to Fail port on 500 and Condition branches True/False", async () => {
  const flow = {
    id: "flow-branch",
    name: "Branching Flow",
    variables: {},
    nodes: [
      { id: "s", type: "start", position: { x: 0, y: 0 }, data: { inputs: [] } },
      {
        id: "req",
        type: "httpRequest",
        position: { x: 200, y: 0 },
        data: { method: "GET", url: "https://example.test/fail", parseResponse: "auto" },
      },
      {
        id: "cond",
        type: "condition",
        position: { x: 400, y: 0 },
        data: { mode: "expression", expression: "value?.http?.status === 500" },
      },
      { id: "disp-true", type: "display", position: { x: 600, y: -60 }, data: {} },
      { id: "disp-false", type: "display", position: { x: 600, y: 60 }, data: {} },
    ],
    edges: [
      { id: "e1", source: "s", sourceHandle: "out", target: "req", targetHandle: "send" },
      { id: "e2", source: "req", sourceHandle: "fail", target: "cond", targetHandle: "in" },
      { id: "e3", source: "cond", sourceHandle: "true", target: "disp-true", targetHandle: "in" },
      { id: "e4", source: "cond", sourceHandle: "false", target: "disp-false", targetHandle: "in" },
    ],
  };

  const summary = await FlowsEngine.runFlow({
    flow,
    sendRequest: async () => ({
      status: 500,
      statusText: "Internal Server Error",
      headers: {},
      bodyText: JSON.stringify({ error: "boom" }),
      durationMs: 5,
    }),
  });

  assert.equal(summary.nodeResults["req"].status, "failed");
  assert.equal(summary.nodeResults["cond"].branch, "true");
  assert.ok(summary.nodeResults["disp-true"]);
  assert.equal(summary.nodeResults["disp-false"], undefined);
});

test("migrateJourneyToFlow converts legacy API Journey into Start + HTTP Request Flow and auto-migrates storage", () => {
  const legacyJourney = JourneyEngine.createSocialDemoJourney("http://127.0.0.1:4010");
  const migrated = FlowsEngine.migrateJourneyToFlow(legacyJourney);

  assert.equal(migrated.nodes[0].type, "start");
  assert.equal(migrated.nodes.filter((n) => n.type === "httpRequest").length, legacyJourney.nodes.length);
  assert.ok(migrated.edges.some((e) => e.source === migrated.nodes[0].id && e.targetHandle === "send"));

  // Verify storage auto-migration
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  mockStorage.setItem(FlowsEngine.LEGACY_JOURNEY_STORAGE_KEY, JSON.stringify([legacyJourney]));

  const loaded = FlowsEngine.loadFlows(mockStorage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].nodes[0].type, "start");
  assert.ok(store.has(FlowsEngine.STORAGE_KEY));
});

test("Live E2E: Social App User Flow runs end-to-end against demo server and passes Evaluate tests", async () => {
  const server = createDemoServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const flow = FlowsEngine.createSocialDemoFlow(baseUrl);
    const sendRequest = async ({ method, url, headers, body }) => {
      const resp = await fetch(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" || !body ? undefined : body,
      });
      const bodyText = await resp.text();
      return {
        status: resp.status,
        statusText: resp.statusText,
        headers: Object.fromEntries(resp.headers.entries()),
        bodyText,
      };
    };

    const summary = await FlowsEngine.runFlow({
      flow,
      sendRequest,
      randomFn: () => 0.5,
    });

    assert.equal(summary.ok, true);
    assert.equal(summary.tests.total, 2);
    assert.equal(summary.tests.passed, 2);
    assert.ok(summary.finalVars.token);
    assert.ok(summary.finalVars.postId);
    assert.equal(summary.nodeResults["disp-social"].input.length, 2);
    assert.equal(summary.nodeResults["disp-social"].input[0].passed, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("interpolateTemplate, splitPath, and getByPath handle templates, paths, and edge cases", () => {
  assert.equal(FlowsEngine.interpolateTemplate(123, { a: 1 }), 123);
  assert.equal(FlowsEngine.interpolateTemplate("hi {{a}}", null), "hi {{a}}");
  assert.equal(
    FlowsEngine.interpolateTemplate("{{ a }}-{{b}}-{{c}}-{{missing}}", { a: "X", b: null, c: undefined }),
    "X-{{b}}-{{c}}-{{missing}}"
  );

  assert.deepEqual(FlowsEngine.splitPath(""), []);
  assert.deepEqual(FlowsEngine.splitPath(null), []);
  assert.deepEqual(FlowsEngine.splitPath("$"), []);
  assert.deepEqual(FlowsEngine.splitPath("$."), []);
  assert.deepEqual(FlowsEngine.splitPath("$.users[0].tags[*].name"), ["users", 0, "tags", "*", "name"]);

  const sample = { a: { b: [{ c: 42 }, null] } };
  assert.equal(FlowsEngine.getByPath(null, "a"), undefined);
  assert.equal(FlowsEngine.getByPath(undefined, "a"), undefined);
  assert.equal(FlowsEngine.getByPath(sample, ""), sample);
  assert.equal(FlowsEngine.getByPath(sample, "$"), sample);
  assert.equal(FlowsEngine.getByPath(sample, "."), sample);
  assert.equal(FlowsEngine.getByPath(sample, "a.b[0].c"), 42);
  assert.equal(FlowsEngine.getByPath(sample, "a.b[1].c"), undefined);
  assert.equal(FlowsEngine.getByPath(sample, "a.missing.c"), undefined);
});

test("extractValueByRule covers status, header formats, exact, and all array selection modes", () => {
  assert.equal(FlowsEngine.extractValueByRule({}, null).ok, false);
  assert.equal(FlowsEngine.extractValueByRule({}, {}).ok, false);

  // Status source
  assert.deepEqual(FlowsEngine.extractValueByRule({ status: 201 }, { variableName: "s", source: "status" }), {
    ok: true,
    value: "201",
    rawValue: 201,
  });
  assert.equal(FlowsEngine.extractValueByRule({}, { variableName: "s", source: "status" }).value, "");

  // Header source across object, tuple array, object array, and invalid/missing headers
  assert.equal(
    FlowsEngine.extractValueByRule({ headers: { "X-Token": "abc" } }, { variableName: "t", source: "header", path: "x-token" }).value,
    "abc"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(
      { headers: [["", "skip"], ["X-Tuple", "t1"]] },
      { variableName: "t", source: "header", path: "x-tuple" }
    ).value,
    "t1"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(
      { headers: [{ name: "X-Obj", value: "o1" }] },
      { variableName: "t", source: "header", path: "x-obj" }
    ).value,
    "o1"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(
      { headers: [{ key: "X-Key", value: "k1" }] },
      { variableName: "t", source: "header", path: "x-key" }
    ).value,
    "k1"
  );
  assert.equal(
    FlowsEngine.extractValueByRule({ headers: { "X-Other": "1" } }, { variableName: "t", source: "header", path: "missing" }).ok,
    false
  );
  assert.equal(
    FlowsEngine.extractValueByRule({ headers: [["X-A", "1"]] }, { variableName: "t", source: "header", path: "missing" }).ok,
    false
  );
  assert.equal(
    FlowsEngine.extractValueByRule({ headers: "invalid" }, { variableName: "t", source: "header", path: "x" }).ok,
    false
  );
  assert.equal(
    FlowsEngine.extractValueByRule({ headers: null }, { variableName: "t", source: "header", path: "x" }).ok,
    false
  );

  // Body exact mode (using response.body fallback and object stringification)
  const objResp = { body: { nested: { id: 7 }, items: [{ id: 10, meta: { k: "v" } }, { id: 20 }, { id: 30 }] } };
  const exactObj = FlowsEngine.extractValueByRule(objResp, { variableName: "n", path: "nested" });
  assert.equal(exactObj.ok, true);
  assert.equal(exactObj.value, JSON.stringify({ id: 7 }));
  assert.equal(FlowsEngine.extractValueByRule(objResp, { variableName: "m", path: "nope" }).ok, false);

  // Array modes: missing/empty, first, last, random, index (valid & invalid), root array, object item
  assert.equal(FlowsEngine.extractValueByRule({ json: { items: [] } }, { variableName: "x", mode: "first", path: "items" }).ok, false);
  assert.equal(FlowsEngine.extractValueByRule({ json: {} }, { variableName: "x", mode: "first" }).ok, false);

  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "first", arrayPath: "items", itemPath: "id" }).value,
    "10"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "last", arrayPath: "items", itemPath: "id" }).value,
    "30"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "random", arrayPath: "items", itemPath: "id" }, () => 0.4).value,
    "20"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "index", arrayPath: "items", index: 1, itemPath: "id" }).value,
    "20"
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "index", arrayPath: "items", itemPath: "meta" }).value,
    JSON.stringify({ k: "v" })
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "index", arrayPath: "items", index: 99, itemPath: "id" }).ok,
    false
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "index", arrayPath: "items", index: -1 }).ok,
    false
  );
  assert.equal(
    FlowsEngine.extractValueByRule(objResp, { variableName: "x", mode: "first", arrayPath: "items", itemPath: "missing" }).ok,
    false
  );
  // Root array without itemPath
  const rootArrRes = FlowsEngine.extractValueByRule({ json: [{ a: 1 }, { a: 2 }] }, { variableName: "r", mode: "last" });
  assert.equal(rootArrRes.ok, true);
  assert.equal(rootArrRes.value, JSON.stringify({ a: 2 }));
});

test("discoverResponsePaths discovers scalar, nested, root array, and primitive array paths", () => {
  assert.deepEqual(FlowsEngine.discoverResponsePaths(null), { exact: [], arrayItems: [] });
  assert.deepEqual(FlowsEngine.discoverResponsePaths("primitive"), { exact: [], arrayItems: [] });

  const nested = {
    id: 1,
    nullable: null,
    deep: { a: { b: { c: { d: { tooDeep: true } } } } },
    users: [{ id: 1, name: "Alice", nestedObj: { skip: true } }],
    tags: ["a", "b"],
    emptyArr: [],
  };
  const discovered = FlowsEngine.discoverResponsePaths(nested, 3);
  assert.ok(discovered.exact.some((e) => e.path === "id" && e.valueType === "number"));
  assert.ok(discovered.exact.some((e) => e.path === "nullable" && e.valueType === "null"));
  assert.ok(!discovered.exact.some((e) => e.path.includes("tooDeep")));
  assert.ok(discovered.arrayItems.some((a) => a.label === "users[*].name"));
  assert.ok(discovered.arrayItems.some((a) => a.label === "tags[*]"));

  const rootObjArr = FlowsEngine.discoverResponsePaths([{ k: "v" }]);
  assert.equal(rootObjArr.arrayItems[0].label, "[*].k");

  const rootPrimArr = FlowsEngine.discoverResponsePaths([1, 2, 3]);
  assert.equal(rootPrimArr.arrayItems[0].label, "[*]");
});

test("createExpect covers all Chai matchers, language chains, deepEqual, formatValue, and negation", () => {
  const expect = FlowsEngine.createExpect;

  // All language chain getters
  expect(5).to.be.been.is.that.which.and.has.have.with.at.of.same.equal(5);
  expect(5).equals(5);
  assert.throws(() => expect(5).to.equal(6), /Expected 5 to equal 6/);
  assert.throws(() => expect(5).to.not.equal(5), /not to equal 5/);

  // ok, true, false, null, undefined
  expect(1).to.be.ok;
  expect(0).to.not.be.ok;
  assert.throws(() => expect(0).to.be.ok);

  expect(true).to.be.true;
  expect(false).to.not.be.true;
  assert.throws(() => expect(false).to.be.true);

  expect(false).to.be.false;
  expect(true).to.not.be.false;
  assert.throws(() => expect(true).to.be.false);

  expect(null).to.be.null;
  expect(1).to.not.be.null;
  assert.throws(() => expect(1).to.be.null);

  expect(undefined).to.be.undefined;
  expect(null).to.not.be.undefined;
  assert.throws(() => expect(1).to.be.undefined);

  // empty
  expect(null).to.be.empty;
  expect(undefined).to.be.empty;
  expect("").to.be.empty;
  expect([]).to.be.empty;
  expect({}).to.be.empty;
  expect("x").to.not.be.empty;
  expect([1]).to.not.be.empty;
  expect({ a: 1 }).to.not.be.empty;
  assert.throws(() => expect(42).to.be.empty);

  // eql (deepEqual branches: primitives, NaN, null, arrays, objects)
  expect(NaN).to.eql(NaN);
  expect([1, { a: [2, 3] }]).to.eql([1, { a: [2, 3] }]);
  expect([1, 2]).to.not.eql({ 0: 1, 1: 2 });
  expect([1, 2]).to.not.eql([1]);
  expect([1, 2]).to.not.eql([1, 3]);
  expect({ a: 1 }).to.not.eql({ a: 1, b: 2 });
  expect({ a: 1 }).to.not.eql({ b: 1 });
  expect({ a: 1 }).to.not.eql({ a: 2 });
  expect(null).to.not.eql({});
  assert.throws(() => expect({ a: 1 }).to.eql({ a: 2 }));

  // Circular object triggers formatValue catch branch
  const circular = {};
  circular.self = circular;
  assert.throws(() => expect(circular).to.equal("nope"), /\[object Object\]/);

  // Numeric comparisons
  expect(10).to.be.above(5);
  assert.throws(() => expect(5).to.be.above(10));
  expect(5).to.be.below(10);
  assert.throws(() => expect(10).to.be.below(5));
  expect(5).to.be.at.least(5);
  assert.throws(() => expect(4).to.be.at.least(5));
  expect(5).to.be.at.most(5);
  assert.throws(() => expect(6).to.be.at.most(5));

  // include / includes
  expect("hello world").to.include("world");
  expect([1, 2, 3]).includes(2);
  expect({ a: 1 }).to.include("a");
  expect(123).to.not.include(1);
  assert.throws(() => expect("abc").to.include("z"));

  // property (1 arg and 2 args)
  expect({ a: 1, b: { c: 2 } }).to.have.property("a");
  expect({ a: 1, b: { c: 2 } }).to.have.property("b", { c: 2 });
  assert.throws(() => expect({ a: 1 }).to.have.property("z"));
  assert.throws(() => expect({ a: 1 }).to.have.property("a", 2));
  assert.throws(() => expect(null).to.have.property("a"));

  // lengthOf
  expect([1, 2]).to.have.lengthOf(2);
  assert.throws(() => expect(null).to.have.lengthOf(0));

  // a / an
  expect([1]).to.be.an("array");
  expect(null).to.be.a("null");
  expect("hi").to.be.a("string");
  assert.throws(() => expect(1).to.be.a("string"));

  // match
  expect("abc-123").to.match(/^abc-\d+$/);
  expect("abc-123").to.match("123");
  assert.throws(() => expect(null).to.match(/abc/));

  // oneOf
  expect(2).to.be.oneOf([1, 2, 3]);
  assert.throws(() => expect(9).to.be.oneOf([1, 2, 3]));
  assert.throws(() => expect(1).to.be.oneOf("not-array"));
});

test("executeEvaluateCode supports empty code, FQL mode, TS/JS pm APIs, console, and errors", () => {
  // Empty / default options
  const empty = FlowsEngine.executeEvaluateCode({});
  assert.equal(empty.ok, true);
  assert.equal(empty.result, undefined);

  // FQL mode with all helpers and invalid identifier filtering
  const fqlOk = FlowsEngine.executeEvaluateCode({
    language: "fql",
    code: `{
      rand: $random(items),
      randEmpty: $random([]),
      first: $first(items),
      firstBad: $first(null),
      last: $last(items),
      lastBad: $last(null),
      count: $count(items),
      countBad: $count(null),
      got: $get(meta, "a.b"),
      v: $vars.token
    }`,
    inputs: { items: [10, 20, 30], meta: { a: { b: 99 } }, "invalid-key": 1 },
    flowVars: { token: "tok" },
    randomFn: () => 0.5,
  });
  assert.equal(fqlOk.ok, true);
  assert.deepEqual(fqlOk.result, {
    rand: 20,
    randEmpty: undefined,
    first: 10,
    firstBad: undefined,
    last: 30,
    lastBad: undefined,
    count: 3,
    countBad: 0,
    got: 99,
    v: "tok",
  });

  // FQL error
  const fqlErr = FlowsEngine.executeEvaluateCode({ language: "fql", code: "(() => { throw 'fql boom'; })()" });
  assert.equal(fqlErr.ok, false);
  assert.equal(fqlErr.error, "fql boom");

  // TS/JS mode: pm.test, pm.test.skip, variables, environment, collectionVariables, console, $random
  const jsRes = FlowsEngine.executeEvaluateCode({
    language: "ts",
    inputs: { list: ["a", "b"], "bad-id": 1 },
    flowVars: { f1: "initF" },
    envVars: { e1: "initE" },
    randomFn: () => 0.9,
    code: `
      console.log("l", 1);
      console.info("i");
      console.warn("w");
      console.error("e");
      pm.variables.set("f2", "newF");
      pm.collectionVariables.set("c1", "newC");
      pm.environment.set("e2", "newE");
      pm.test("", function () {
        pm.expect(pm.variables.get("f1")).to.equal("initF");
        pm.expect(pm.variables.get("f2")).to.equal("newF");
        pm.expect(pm.variables.toObject()).to.eql({ f1: "initF", f2: "newF", c1: "newC" });
        pm.expect(pm.environment.get("e1")).to.equal("initE");
        pm.expect(pm.environment.get("e2")).to.equal("newE");
        pm.expect(pm.collectionVariables.get("f1")).to.equal("initF");
        pm.expect(pm.collectionVariables.get("c1")).to.equal("newC");
      });
      pm.test("no-fn");
      pm.test("failing-string-throw", function () { throw "str-err"; });
      pm.test.skip("skipped-named");
      pm.test.skip("");
      return { picked: $random(list), emptyPicked: $random(null) };
    `,
  });
  assert.equal(jsRes.ok, true);
  assert.deepEqual(jsRes.result, { picked: "b", emptyPicked: undefined });
  assert.equal(jsRes.logs.length, 4);
  assert.equal(jsRes.tests.length, 5);
  assert.equal(jsRes.evals.passed, 2);
  assert.equal(jsRes.evals.failed, 1);
  assert.equal(jsRes.tests[0].name, "Test 1");
  assert.equal(jsRes.tests[2].error, "str-err");
  assert.equal(jsRes.tests[3].skipped, true);
  assert.equal(jsRes.tests[4].name, "Test 5");
  assert.deepEqual(jsRes.varUpdates, { f2: "newF", c1: "newC" });
  assert.deepEqual(jsRes.envUpdates, { e2: "newE" });

  // TS/JS runtime error after tests
  const jsErr = FlowsEngine.executeEvaluateCode({
    language: "js",
    code: `
      pm.test("before crash", () => pm.expect(1).to.equal(1));
      pm.test("fail before crash", () => pm.expect(1).to.equal(2));
      throw "runtime-crash";
    `,
  });
  assert.equal(jsErr.ok, false);
  assert.equal(jsErr.error, "runtime-crash");
  assert.equal(jsErr.evals.passed, 1);
  assert.equal(jsErr.evals.failed, 1);
});

test("runFlow validates sendRequest and handles root nodes, annotations, self-loops, disabled nodes, delays, and cycles", async () => {
  await assert.rejects(() => FlowsEngine.runFlow({ flow: {} }), /requires a sendRequest function/);

  // Empty/non-array flow
  const emptySum = await FlowsEngine.runFlow({ flow: null, sendRequest: async () => ({ status: 200 }) });
  assert.equal(emptySum.executedNodes, 0);
  assert.equal(emptySum.ok, true);

  // Graph without start node, with annotation, self-loop, missing-node edge, disabled node, log, delay, display, legacy edge
  const events = [];
  const flow = {
    id: "flow-misc",
    nodes: [
      { id: "note", type: "annotation", data: { text: "ignored" } },
      { id: "dis", type: "display", data: { name: "Disabled", disabled: true } },
      { id: "log1", type: "log", data: { label: "MyLog" } },
      { id: "del1", type: "delay", data: { delayMs: 1 } },
      { id: "del0", type: "delay", data: { delayMs: 0 } },
      { id: "disp2", type: "display", data: {} },
    ],
    edges: [
      { id: "e-bad", source: "missing", target: "dis" },
      { id: "e-self", source: "dis", target: "dis" },
      { id: "e-1", source: "dis", target: "log1" }, // omitted sourceHandle fallback
      { id: "e-2", source: "log1", sourceHandle: "out", target: "del1", targetHandle: "in" },
      { id: "e-3", source: "del1", sourceHandle: "out", target: "del0", targetHandle: "in" },
      { id: "e-4", source: "del0", sourceHandle: "out", target: "disp2", targetHandle: "in" },
    ],
  };

  const sum = await FlowsEngine.runFlow({
    flow,
    sendRequest: async () => ({ status: 200 }),
    onEvent: (e) => events.push(e.type),
    stepDelayMs: 1,
  });
  assert.equal(sum.ok, true);
  assert.equal(sum.nodeResults["dis"].status, "skipped");
  assert.equal(sum.nodeResults["log1"].status, "passed");
  assert.equal(sum.nodeResults["del1"].status, "passed");
  assert.equal(sum.nodeResults["del0"].status, "passed");
  assert.equal(sum.nodeResults["disp2"].status, "passed");
  assert.ok(events.includes("flow-start"));
  assert.ok(events.includes("edge-active"));
  assert.ok(events.includes("log"));
  assert.ok(events.includes("flow-complete"));

  // Cycle capped by MAX_EXECUTIONS_PER_NODE (20)
  const cycleFlow = {
    id: "cycle",
    nodes: [
      { id: "a", type: "display", data: {} },
      { id: "b", type: "display", data: {} },
    ],
    edges: [
      { id: "e1", source: "a", sourceHandle: "out", target: "b", targetHandle: "in" },
      { id: "e2", source: "b", sourceHandle: "out", target: "a", targetHandle: "in" },
    ],
  };
  // Force root via start node into cycle
  cycleFlow.nodes.unshift({ id: "s", type: "start", data: { inputs: [{ key: "k", value: "v" }, null] } });
  cycleFlow.edges.unshift({ id: "e0", source: "s", sourceHandle: "out", target: "a", targetHandle: "in" });
  const cycleSum = await FlowsEngine.runFlow({
    flow: cycleFlow,
    initialVars: { k: "override" },
    sendRequest: async () => ({ status: 200 }),
  });
  assert.equal(cycleSum.finalVars.k, "override");
  assert.equal(cycleSum.executedNodes, 41); // 1 start + 20*a + 20*b
});

test("runFlow httpRequest covers URL errors, parse modes, variables, headers, extractions, postResponseScript, and stopOnError", async () => {
  // 1. Missing URL + stopOnError
  const noUrlFlow = {
    id: "no-url",
    nodes: [
      { id: "s", type: "start", data: {} },
      { id: "r1", type: "httpRequest", data: { method: "POST", url: "" } },
      { id: "after", type: "display", data: {} },
    ],
    edges: [
      { id: "e1", source: "s", sourceHandle: "out", target: "r1", targetHandle: "send" },
      { id: "e2", source: "r1", sourceHandle: "fail", target: "after", targetHandle: "in" },
    ],
  };
  const noUrlStop = await FlowsEngine.runFlow({
    flow: noUrlFlow,
    stopOnError: true,
    onEvent: () => {},
    sendRequest: async () => ({ status: 200 }),
  });
  assert.equal(noUrlStop.ok, false);
  assert.equal(noUrlStop.nodeResults["r1"].error, "No request URL configured");
  assert.equal(noUrlStop.nodeResults["after"], undefined);

  const noUrlContinue = await FlowsEngine.runFlow({
    flow: noUrlFlow,
    stopOnError: false,
    sendRequest: async () => ({ status: 200 }),
  });
  assert.ok(noUrlContinue.nodeResults["after"]);

  // 2. Parse modes (raw, json invalid, auto invalid, empty body, pre-parsed json), headers object & array, variables, extractions, postResponseScript
  let seenReqs = [];
  const complexHttpFlow = {
    id: "http-complex",
    nodes: [
      { id: "s", type: "start", data: { inputs: [{ key: "host", value: "https://api.test" }] } },
      {
        id: "r-raw",
        type: "httpRequest",
        data: {
          method: "POST",
          url: "{{host}}/{{ep}}",
          variables: [
            { key: "ep", value: "raw", enabled: true },
            { key: "skip", value: "x", enabled: false },
          ],
          headers: { "X-Custom": "{{ep}}", "": "ignored", "X-Null": null },
          body: "hello {{ep}}",
          parseResponse: "raw",
          postResponseScript: `
            pm.variables.set("fromScript", "yes");
            pm.environment.set("envKey", "envVal");
            pm.test("raw check", () => pm.expect(http.status).to.equal(200));
          `,
          allowEnvUpdates: true,
        },
      },
      {
        id: "r-json-bad",
        type: "httpRequest",
        data: {
          method: "GET",
          url: "{{host}}/bad-json",
          headers: [
            null,
            { key: "Disabled", value: "1", enabled: false },
            { key: "Disabled2", value: "1", disabled: true },
            { key: "", value: "1" },
            { name: "X-Arr", value: "{{fromScript}}" },
          ],
          parseResponse: "json",
          extractions: [null, { variableName: "missingVar", source: "body", path: "nope" }],
          postResponseScript: `
            pm.environment.set("blockedEnv", "no");
            pm.test("will fail", () => pm.expect(1).to.equal(2));
          `,
          allowEnvUpdates: false,
          ignoreTestFailures: false,
        },
      },
      {
        id: "r-auto-text",
        type: "httpRequest",
        data: { method: "GET", url: "{{host}}/auto-text", parseResponse: "auto" },
      },
      {
        id: "r-empty",
        type: "httpRequest",
        data: { method: "GET", url: "{{host}}/empty", parseResponse: "auto" },
      },
      {
        id: "r-throw",
        type: "httpRequest",
        data: { method: "GET", url: "{{host}}/throw" },
      },
      { id: "after-throw", type: "display", data: {} },
    ],
    edges: [
      { id: "e1", source: "s", sourceHandle: "out", target: "r-raw", targetHandle: "send" },
      { id: "e2", source: "r-raw", sourceHandle: "success", target: "r-json-bad", targetHandle: "send" },
      { id: "e3", source: "r-json-bad", sourceHandle: "fail", target: "r-auto-text", targetHandle: "send" },
      { id: "e4", source: "r-auto-text", sourceHandle: "success", target: "r-empty", targetHandle: "send" },
      { id: "e5", source: "r-empty", sourceHandle: "success", target: "r-throw", targetHandle: "send" },
      { id: "e6", source: "r-throw", sourceHandle: "fail", target: "after-throw", targetHandle: "in" },
    ],
  };

  const sum = await FlowsEngine.runFlow({
    flow: complexHttpFlow,
    onEvent: () => {},
    sendRequest: async (req) => {
      seenReqs.push(req);
      if (req.url.endsWith("/raw")) {
        return { status: 200, bodyText: "plain-raw" };
      }
      if (req.url.endsWith("/bad-json")) {
        return { status: 200, bodyText: "not-json" };
      }
      if (req.url.endsWith("/auto-text")) {
        return { status: 200, bodyText: "just text" };
      }
      if (req.url.endsWith("/empty")) {
        return { status: 204 };
      }
      throw new Error("network down");
    },
  });

  assert.equal(seenReqs[0].headers["X-Custom"], "raw");
  assert.equal(seenReqs[1].headers["X-Arr"], "yes");
  assert.equal(sum.nodeResults["r-raw"].output.body, "plain-raw");
  assert.equal(sum.envUpdates.envKey, "envVal");
  assert.equal(sum.envUpdates.blockedEnv, undefined);
  assert.equal(sum.nodeResults["r-json-bad"].status, "failed");
  assert.equal(sum.nodeResults["r-json-bad"].output.body, null);
  assert.equal(sum.nodeResults["r-auto-text"].output.body, "just text");
  assert.equal(sum.nodeResults["r-empty"].output.body, "");
  assert.equal(sum.nodeResults["r-throw"].status, "failed");
  assert.equal(sum.nodeResults["r-throw"].error, "network down");
  assert.ok(sum.nodeResults["after-throw"]);

  // 3. stopOnError on HTTP 500 and on thrown exception
  const stopOn500 = await FlowsEngine.runFlow({
    flow: {
      id: "stop-500",
      nodes: [
        { id: "r", type: "httpRequest", data: { url: "https://a.test" } },
        { id: "d", type: "display", data: {} },
      ],
      edges: [{ id: "e", source: "r", sourceHandle: "fail", target: "d", targetHandle: "in" }],
    },
    stopOnError: true,
    sendRequest: async () => ({ status: 500, json: { err: true } }),
  });
  assert.equal(stopOn500.nodeResults["d"], undefined);

  const stopOnThrow = await FlowsEngine.runFlow({
    flow: {
      id: "stop-throw",
      nodes: [
        { id: "r", type: "httpRequest", data: { url: "https://a.test" } },
        { id: "d", type: "display", data: {} },
      ],
      edges: [{ id: "e", source: "r", sourceHandle: "fail", target: "d", targetHandle: "in" }],
    },
    stopOnError: true,
    onEvent: () => {},
    sendRequest: async () => {
      throw "string-network-error";
    },
  });
  assert.equal(stopOnThrow.nodeResults["r"].error, "string-network-error");
  assert.equal(stopOnThrow.nodeResults["d"], undefined);
});

test("runFlow covers multi-input evaluate flush, condition operators & errors, and variable block modes", async () => {
  // Multi-input evaluate where one branch does NOT fire -> pendingInputs flush
  const evalFlow = {
    id: "eval-multi",
    nodes: [
      { id: "s", type: "start", data: { inputs: [{ key: "v", value: "10" }] } },
      { id: "c", type: "condition", data: { mode: "expression", expression: "false" } },
      { id: "d-true", type: "display", data: {} },
      { id: "d-false", type: "display", data: {} },
      {
        id: "ev",
        type: "evaluate",
        data: {
          language: "js",
          inputs: [
            null,
            { id: "a", name: "branchA", path: "v" },
            { name: "branchB" },
          ],
          code: `
            console.log("in-eval", branchA);
            pm.test("fail-test", () => pm.expect(1).to.equal(2));
            return branchA;
          `,
        },
      },
      {
        id: "ev-empty-inputs",
        type: "evaluate",
        data: { language: "js", code: `return typeof input;` },
      },
      {
        id: "ev-crash",
        type: "evaluate",
        data: { language: "js", code: `throw new Error("eval boom");` },
      },
    ],
    edges: [
      { id: "e1", source: "s", sourceHandle: "out", target: "c", targetHandle: "in" },
      { id: "e2", source: "c", sourceHandle: "true", target: "d-true", targetHandle: "in" },
      { id: "e3", source: "c", sourceHandle: "false", target: "d-false", targetHandle: "in" },
      { id: "e4", source: "d-true", sourceHandle: "out", target: "ev", targetHandle: "in-a" },
      { id: "e5", source: "d-false", sourceHandle: "out", target: "ev", targetHandle: "branchB" },
      { id: "e6", source: "ev", sourceHandle: "result", target: "ev-empty-inputs", targetHandle: "in" },
      { id: "e7", source: "ev-empty-inputs", sourceHandle: "result", target: "ev-crash", targetHandle: "in" },
    ],
  };
  const evalSum = await FlowsEngine.runFlow({
    flow: evalFlow,
    onEvent: () => {},
    sendRequest: async () => ({ status: 200 }),
  });
  assert.equal(evalSum.ok, false);
  assert.equal(evalSum.nodeResults["ev"].status, "failed");
  assert.equal(evalSum.nodeResults["ev"].output, "10");
  assert.equal(evalSum.nodeResults["ev-empty-inputs"].output, "string");
  assert.equal(evalSum.nodeResults["ev-crash"].status, "failed");
  assert.equal(evalSum.nodeResults["ev-crash"].error, "eval boom");

  // Condition block: all comparator operators + expression error
  const operators = [
    { operator: "equals", path: "n", expected: "{{target}}", expectBranch: "true" },
    { operator: "not_equals", path: "n", expected: "99", expectBranch: "true" },
    { operator: "contains", path: "s", expected: "ell", expectBranch: "true" },
    { operator: "gt", path: "n", expected: "4", expectBranch: "true" },
    { operator: "gte", path: "n", expected: "5", expectBranch: "true" },
    { operator: "lt", path: "n", expected: "6", expectBranch: "true" },
    { operator: "lte", path: "n", expected: "5", expectBranch: "true" },
    { operator: "exists", path: "n", expected: "", expectBranch: "true" },
    { operator: "truthy", path: "", expected: "", expectBranch: "true" },
    { operator: "unknown_op", path: "n", expected: "5", expectBranch: "false" },
  ];

  for (const opCase of operators) {
    const condFlow = {
      id: `cond-${opCase.operator}`,
      variables: { target: "5" },
      nodes: [
        { id: "s", type: "start", data: { inputs: [{ key: "n", value: "5" }, { key: "s", value: "hello" }] } },
        { id: "c", type: "condition", data: { mode: "compare", ...opCase } },
      ],
      edges: [{ id: "e", source: "s", sourceHandle: "out", target: "c", targetHandle: "in" }],
    };
    const r = await FlowsEngine.runFlow({ flow: condFlow, sendRequest: async () => ({ status: 200 }) });
    assert.equal(r.nodeResults["c"].branch, opCase.expectBranch, `operator ${opCase.operator}`);
  }

  // Condition expression error
  const condErrSum = await FlowsEngine.runFlow({
    flow: {
      id: "cond-err",
      nodes: [
        { id: "s", type: "start", data: {} },
        { id: "c", type: "condition", data: { mode: "expression", expression: "(() => { throw new Error('bad cond'); })()" } },
      ],
      edges: [{ id: "e", source: "s", sourceHandle: "out", target: "c", targetHandle: "in" }],
    },
    onEvent: () => {},
    sendRequest: async () => ({ status: 200 }),
  });
  assert.equal(condErrSum.nodeResults["c"].status, "failed");
  assert.equal(condErrSum.nodeResults["c"].error, "bad cond");

  // Variable block: static template, extract from HTTP-like payload, extract from plain object, extract failure
  const varFlow = {
    id: "var-flow",
    nodes: [
      { id: "s", type: "start", data: { inputs: [{ key: "prefix", value: "hi" }] } },
      { id: "v-static", type: "variable", data: { variableName: "greeting", value: "{{prefix}}-world" } },
      { id: "req", type: "httpRequest", data: { url: "https://v.test" } },
      {
        id: "v-ext-http",
        type: "variable",
        data: { variableName: "extractedObj", sourceMode: "extract", path: "data" },
      },
      {
        id: "v-ext-plain",
        type: "variable",
        data: { variableName: "extractedScalar", sourceMode: "extract", path: "k" },
      },
      {
        id: "v-ext-fail",
        type: "variable",
        data: { variableName: "badVar", sourceMode: "extract", path: "does.not.exist" },
      },
    ],
    edges: [
      { id: "e1", source: "s", sourceHandle: "out", target: "v-static", targetHandle: "in" },
      { id: "e2", source: "v-static", sourceHandle: "out", target: "req", targetHandle: "send" },
      { id: "e3", source: "req", sourceHandle: "success", target: "v-ext-http", targetHandle: "in" },
      { id: "e4", source: "v-ext-http", sourceHandle: "out", target: "v-ext-plain", targetHandle: "in" },
      { id: "e5", source: "v-ext-plain", sourceHandle: "out", target: "v-ext-fail", targetHandle: "in" },
    ],
  };
  const varSum = await FlowsEngine.runFlow({
    flow: varFlow,
    onEvent: () => {},
    sendRequest: async () => ({ status: 200, bodyText: JSON.stringify({ data: { k: "val" } }) }),
  });
  assert.equal(varSum.finalVars.greeting, "hi-world");
  assert.equal(varSum.finalVars.extractedObj, JSON.stringify({ k: "val" }));
  assert.equal(varSum.finalVars.extractedScalar, "val");
  assert.equal(varSum.nodeResults["v-ext-fail"].status, "failed");
  assert.equal(varSum.ok, false);
});

test("createBlankFlow, migrateJourneyToFlow, loadFlows/saveFlows, and collection export cover all branches", () => {
  // createBlankFlow & createSocialDemoFlow default args
  const blank = FlowsEngine.createBlankFlow();
  assert.equal(blank.name, "New flow");
  assert.equal(blank.nodes[0].type, "start");
  const socialDefault = FlowsEngine.createSocialDemoFlow();
  assert.equal(socialDefault.variables.baseUrl, "http://127.0.0.1:4010");

  // migrateJourneyToFlow edge cases
  const fromNull = FlowsEngine.migrateJourneyToFlow(null);
  assert.equal(fromNull.name, "Migrated Flow");
  assert.equal(FlowsEngine.migrateJourneyToFlow(blank), blank);
  const minimalJourney = FlowsEngine.migrateJourneyToFlow({
    nodes: [{ id: "n1" }, { id: "n2", data: { name: "Step 2", method: "post", url: "/x", headers: [{ key: "A", value: "1" }], body: "{}" } }],
    edges: [{ source: "n1", target: "n2" }],
  });
  assert.equal(minimalJourney.nodes.length, 3);
  assert.equal(minimalJourney.edges.length, 2);

  // loadFlows / saveFlows edge cases
  assert.deepEqual(FlowsEngine.loadFlows(null), []);
  assert.equal(FlowsEngine.saveFlows([], null), false);

  const throwingStorage = {
    getItem: () => "{invalid-json",
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.deepEqual(FlowsEngine.loadFlows(throwingStorage), []);
  assert.equal(FlowsEngine.saveFlows([], throwingStorage), false);

  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  assert.deepEqual(FlowsEngine.loadFlows(mockStorage), []);
  assert.equal(FlowsEngine.saveFlows("not-an-array", mockStorage), true);
  assert.deepEqual(FlowsEngine.loadFlows(mockStorage), []);
  assert.equal(FlowsEngine.saveFlows([blank], mockStorage), true);
  assert.equal(FlowsEngine.loadFlows(mockStorage).length, 1);

  // buildLocalCollectionFromFlow & buildPostmanV21CollectionFromFlow
  const exportFlow = {
    name: "Export Flow",
    description: "Desc",
    variables: { a: "1" },
    nodes: [
      { id: "s", type: "start", data: { inputs: [{ key: "b", value: "2" }, null] } },
      {
        id: "r1",
        type: "httpRequest",
        data: {
          name: "Create",
          method: "post",
          url: "https://ex.test/items",
          headers: [
            { key: "Content-Type", value: "application/json", enabled: true },
            { key: "X-Off", value: "0", enabled: false },
            null,
          ],
          body: '{"x":1}',
          preRequestScript: "console.log('pre');",
          postResponseScript: "pm.test('ok', () => {});",
        },
      },
      { id: "r2", type: "httpRequest" },
    ],
  };

  const localCol = FlowsEngine.buildLocalCollectionFromFlow(exportFlow);
  assert.equal(localCol.name, "Export Flow");
  assert.equal(localCol.variables.length, 2);
  assert.equal(localCol.items.length, 2);
  assert.equal(localCol.items[0].method, "POST");
  assert.equal(localCol.items[1].name, "Request 2");

  const v21 = FlowsEngine.buildPostmanV21CollectionFromFlow(exportFlow);
  assert.equal(v21.info.name, "Export Flow");
  assert.equal(v21.item.length, 2);
  assert.equal(v21.item[0].request.body.mode, "raw");
  assert.equal(v21.item[0].event.length, 1);
  assert.equal(v21.item[0].event[0].listen, "test");
  assert.equal(v21.item[1].event.length, 0);

  const emptyV21 = FlowsEngine.buildPostmanV21CollectionFromFlow(null);
  assert.equal(emptyV21.info.name, "Flow Collection");
  assert.equal(emptyV21.item.length, 0);
});

test("UMD wrapper attaches FlowsEngine to global root in non-CommonJS browser environments", () => {
  const enginePath = fileURLToPath(new URL("./flows-engine.js", import.meta.url));
  const source = fs.readFileSync(enginePath, "utf8");

  // Browser-style global environment (no CommonJS module)
  const browserSandbox = {};
  browserSandbox.globalThis = browserSandbox;
  vm.runInNewContext(source, browserSandbox, { filename: enginePath });
  assert.equal(typeof browserSandbox.FlowsEngine, "object");
  assert.equal(typeof browserSandbox.FlowsEngine.runFlow, "function");
  assert.equal(browserSandbox.FlowsEngine.STORAGE_KEY, FlowsEngine.STORAGE_KEY);

  // CommonJS-style environment
  const cjsSandbox = { module: { exports: {} } };
  cjsSandbox.globalThis = cjsSandbox;
  vm.runInNewContext(source, cjsSandbox, { filename: enginePath });
  assert.equal(typeof cjsSandbox.module.exports.runFlow, "function");
});
