import test from "node:test";
import assert from "node:assert/strict";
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
