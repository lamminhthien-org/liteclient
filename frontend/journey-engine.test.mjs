import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createDemoServer } from "../examples/journey-demo-server/server.mjs";

const require = createRequire(import.meta.url);
const JourneyEngine = require("./journey-engine.js");
const ScriptsEngine = require("./scripts-engine.js");
const LocalStore = require("./local-store.js");

test("extractValueByRule handles exact, random, first, last, index, and headers", () => {
  const response = {
    status: 200,
    headers: { "X-Request-Id": "req-999" },
    json: {
      token: "tok_abc",
      user: { id: "u-42", name: "Alice" },
      posts: [
        { id: "post-101", title: "First" },
        { id: "post-102", title: "Second" },
        { id: "post-103", title: "Third" },
      ],
    },
  };

  assert.equal(
    JourneyEngine.extractValueByRule(response, { variableName: "token", mode: "exact", path: "token" }).value,
    "tok_abc"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(response, { variableName: "uid", mode: "exact", path: "user.id" }).value,
    "u-42"
  );
  // Deterministic random pick: 0.5 * 3 = 1 -> post-102
  const randRes = JourneyEngine.extractValueByRule(
    response,
    { variableName: "postId", mode: "random", arrayPath: "posts", itemPath: "id" },
    () => 0.5
  );
  assert.equal(randRes.ok, true);
  assert.equal(randRes.value, "post-102");
  assert.equal(randRes.pickedIndex, 1);

  assert.equal(
    JourneyEngine.extractValueByRule(response, { variableName: "first", mode: "first", arrayPath: "posts", itemPath: "id" }).value,
    "post-101"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(response, { variableName: "last", mode: "last", arrayPath: "posts", itemPath: "id" }).value,
    "post-103"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(response, { variableName: "reqId", source: "header", path: "x-request-id" }).value,
    "req-999"
  );
});

test("discoverResponsePaths discovers exact fields and array item paths", () => {
  const sample = {
    ok: true,
    total: 2,
    posts: [
      { id: "post-101", title: "Hello", likes: 5 },
      { id: "post-102", title: "World", likes: 8 },
    ],
  };

  const discovered = JourneyEngine.discoverResponsePaths(sample);
  assert.ok(discovered.exact.some((e) => e.path === "ok"));
  assert.ok(discovered.exact.some((e) => e.path === "total"));
  assert.ok(discovered.arrayItems.some((a) => a.arrayPath === "posts" && a.itemPath === "id"));
  assert.ok(discovered.arrayItems.some((a) => a.arrayPath === "posts" && a.itemPath === "title"));
});

test("Live E2E: Social Demo Journey runs end-to-end against example backend and revokes token on logout", async () => {
  const server = createDemoServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const journey = JourneyEngine.createSocialDemoJourney(baseUrl);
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

    // Use deterministic randomFn -> picks index 2 (post-103)
    const summary = await JourneyEngine.runJourney({
      journey,
      sendRequest,
      randomFn: () => 0.45,
    });

    assert.equal(summary.ok, true, `Expected journey to pass: ${JSON.stringify(summary.steps.filter((s) => !s.passed))}`);
    assert.equal(summary.totalSteps, 7);
    assert.equal(summary.passedSteps, 7);
    assert.ok(summary.finalVars.token.startsWith("tok_"));
    assert.equal(summary.finalVars.postId, "post-103");
    assert.ok(summary.finalVars.postTitle.includes("Postman"));
    assert.ok(summary.finalVars.commentId.startsWith("cmt_"));
    assert.ok(summary.finalVars.shareUrl.includes("/posts/post-103"));

    // Verify logout actually revoked the token!
    const afterLogout = await fetch(`${baseUrl}/api/posts`, {
      headers: { Authorization: `Bearer ${summary.finalVars.token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Generated Postman collection and scripts execute cleanly through ScriptsEngine and preserve scripts in LocalStore sync", async () => {
  const server = createDemoServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const journey = JourneyEngine.createSocialDemoJourney(baseUrl);
    const localCol = JourneyEngine.buildLocalCollectionFromJourney(journey);
    const v21 = JourneyEngine.buildPostmanV21CollectionFromJourney(journey);

    assert.equal(localCol.items.length, 7);
    assert.equal(v21.info.schema, "https://schema.getpostman.com/json/collection/v2.1.0/collection.json");
    assert.equal(v21.item.length, 7);
    assert.ok(v21.event[0].script.exec.join("\n").includes("Response time is under 5000ms"));

    // Replay the generated LocalStore collection using its generated Postman post-response scripts!
    const collectionVars = Object.fromEntries(localCol.variables.map((v) => [v.key, v.value]));
    const envVars = {};

    for (const item of localCol.items) {
      const url = ScriptsEngine.interpolateVariables(item.url, collectionVars);
      const headers = {};
      for (const h of item.headers || []) {
        if (h.enabled !== false) {
          headers[h.key] = ScriptsEngine.interpolateVariables(h.value, collectionVars);
        }
      }
      const body = item.body?.content ? ScriptsEngine.interpolateVariables(item.body.content, collectionVars) : null;

      const resp = await fetch(url, {
        method: item.method,
        headers,
        body: item.method === "GET" || !body ? undefined : body,
      });
      const bodyText = await resp.text();

      const extractedScripts = ScriptsEngine.extractScriptsFromItem(item);
      assert.ok(extractedScripts.afterResponse.length > 0, `Expected extracted afterResponse script on ${item.name}`);

      const scriptRes = ScriptsEngine.runScript(extractedScripts.afterResponse, {
        vars: envVars,
        collectionVars,
        request: { method: item.method, url, headers, body },
        response: { code: resp.status, status: resp.statusText, headers: {}, body: bodyText, responseTime: 12 },
      });

      assert.equal(scriptRes.ok, true, `Script failed on ${item.name}: ${scriptRes.error}`);
      assert.ok(scriptRes.tests.length > 0, `Expected pm.test assertions on ${item.name}`);
      for (const t of scriptRes.tests) {
        assert.equal(t.passed, true, `Assertion failed on ${item.name} (${t.name}): ${t.error}`);
      }
      Object.assign(collectionVars, scriptRes.updatedCollectionVars);
    }

    assert.ok(collectionVars.token.startsWith("tok_"));
    assert.ok(/^post-10[1-5]$/.test(collectionVars.postId));
    assert.ok(collectionVars.commentId.startsWith("cmt_"));

    // Verify LocalStore.buildSyncPayload preserves generated scripts for Postman Cloud sync
    const syncPayload = LocalStore.buildSyncPayload({
      workspaceName: "Journey Workspace",
      collections: [localCol],
      selectedCollectionIds: [localCol.id],
    });
    assert.equal(syncPayload.collections.length, 1);
    assert.equal(syncPayload.collections[0].items.length, 7);
    assert.ok(syncPayload.collections[0].items[0].scripts.afterResponse.includes("pm.collectionVariables.set(\"token\""));
    assert.ok(syncPayload.collections[0].items[1].scripts.afterResponse.includes("Math.random()"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("orderJourneyNodes skips unconnected scratch nodes when edges exist and runJourney honors stepDelayMs", async () => {
  const journey = {
    name: "Chain with scratch nodes",
    nodes: [
      { id: "n1", position: { x: 40, y: 100 }, data: { name: "Step 1", method: "GET", url: "http://mock/1" } },
      { id: "n2", position: { x: 350, y: 100 }, data: { name: "Step 2", method: "GET", url: "http://mock/2" } },
      { id: "scratch-404", position: { x: 60, y: 400 }, data: { name: "Unconnected 404", method: "GET", url: "http://mock/404" } },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2" }],
  };

  const ordered = JourneyEngine.orderJourneyNodes(journey.nodes, journey.edges);
  assert.deepEqual(
    ordered.map((n) => n.id),
    ["n1", "n2"]
  );

  const delayEvents = [];
  const start = Date.now();
  const summary = await JourneyEngine.runJourney({
    journey,
    stepDelayMs: 40,
    sendRequest: async ({ url }) => ({
      status: url.endsWith("/404") ? 404 : 200,
      headers: {},
      bodyText: '{"ok":true}',
    }),
    onEvent: (evt) => {
      if (evt.type === "step-delay") delayEvents.push(evt);
    },
  });
  const elapsed = Date.now() - start;

  assert.equal(summary.ok, true);
  assert.equal(summary.executedSteps, 2);
  assert.equal(delayEvents.length, 1);
  assert.equal(delayEvents[0].delayMs, 40);
  assert.ok(elapsed >= 35, `Expected delay >= 35ms, got ${elapsed}ms`);
});

test("createJsonPlaceholderDemoJourney executes all 8 REST steps and chains variables", async () => {
  const journey = JourneyEngine.createJsonPlaceholderDemoJourney("https://jsonplaceholder.typicode.com");
  assert.equal(journey.variables.baseUrl, "https://jsonplaceholder.typicode.com");
  assert.equal(journey.nodes.length, 8);
  assert.equal(journey.edges.length, 7);

  const summary = await JourneyEngine.runJourney({
    journey,
    randomFn: () => 0,
    sendRequest: async ({ method, url }) => {
      if (method === "GET" && url === "https://jsonplaceholder.typicode.com/posts") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify([{ userId: 1, id: 1, title: "Sample Post", body: "Hello" }]),
        };
      }
      if (method === "GET" && url === "https://jsonplaceholder.typicode.com/posts/1") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify({ userId: 1, id: 1, title: "Sample Post", body: "Hello" }),
        };
      }
      if (
        method === "GET" &&
        (url === "https://jsonplaceholder.typicode.com/posts/1/comments" ||
          url === "https://jsonplaceholder.typicode.com/comments?postId=1")
      ) {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify([{ postId: 1, id: 1, email: "alice@example.com", body: "Nice!" }]),
        };
      }
      if (method === "POST" && url === "https://jsonplaceholder.typicode.com/posts") {
        return {
          status: 201,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify({ id: 101, title: "Follow-up to Sample Post", userId: 1 }),
        };
      }
      if ((method === "PUT" || method === "PATCH") && url === "https://jsonplaceholder.typicode.com/posts/1") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify({ id: 1, title: "Updated Title", userId: 1 }),
        };
      }
      if (method === "DELETE" && url === "https://jsonplaceholder.typicode.com/posts/1") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: "{}",
        };
      }
      return { status: 404, headers: {}, bodyText: "{}" };
    },
  });

  assert.equal(summary.ok, true);
  assert.equal(summary.executedSteps, 8);
  assert.equal(summary.finalVars.postId, "1");
  assert.equal(summary.finalVars.postTitle, "Sample Post");
  assert.equal(summary.finalVars.userId, "1");
  assert.equal(summary.finalVars.commentEmail, "alice@example.com");
  assert.equal(summary.finalVars.createdPostId, "101");
});


test("UMD browser global export attaches JourneyEngine to root", () => {
  const filePath = fileURLToPath(new URL("./journey-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: filePath });
  assert.equal(typeof sandbox.JourneyEngine.runJourney, "function");
  const cjsSandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(code, cjsSandbox, { filename: filePath });
  assert.equal(typeof cjsSandbox.module.exports.runJourney, "function");
});

test("interpolateTemplate, splitPath, getByPath, extractValueByRule, and discoverResponsePaths cover edge cases", () => {
  assert.equal(JourneyEngine.interpolateTemplate(123, { a: 1 }), 123);
  assert.equal(JourneyEngine.interpolateTemplate("{{a}}", null), "{{a}}");
  assert.equal(JourneyEngine.interpolateTemplate("{{missing}}", { a: 1 }), "{{missing}}");

  assert.deepEqual(JourneyEngine.splitPath(""), []);
  assert.deepEqual(JourneyEngine.splitPath("$.items[0].name"), ["items", 0, "name"]);
  assert.deepEqual(JourneyEngine.splitPath("items[*].id"), ["items", "*", "id"]);
  assert.equal(JourneyEngine.getByPath(null, "a"), undefined);
  assert.deepEqual(JourneyEngine.getByPath({ a: 1 }, "$"), { a: 1 });
  assert.equal(JourneyEngine.getByPath({ a: null }, "a.b"), undefined);

  // Header extraction with tuple array, object array, missing header, non-object headers
  const tupleResp = {
    status: 201,
    headers: [
      ["X-Tuple", "t1"],
      { key: "X-Obj", value: "o1" },
    ],
    json: { list: [{ id: 10 }, { id: 20 }], empty: [] },
  };
  assert.equal(JourneyEngine.extractValueByRule(tupleResp, null).ok, false);
  assert.deepEqual(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "st", source: "status" }),
    { ok: true, value: "201" }
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "h1", source: "header", path: "x-tuple" }).value,
    "t1"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "h2", source: "header", path: "x-obj" }).value,
    "o1"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "h3", source: "header", path: "x-miss" }).ok,
    false
  );
  assert.equal(
    JourneyEngine.extractValueByRule({ status: 200, headers: "bad" }, { variableName: "h4", source: "header", path: "x" }).ok,
    false
  );
  assert.equal(
    JourneyEngine.extractValueByRule({ status: 200, headers: { "X-Other": "1" } }, { variableName: "h5", source: "header", path: "x-missing" }).ok,
    false
  );

  // Exact missing, empty array, index valid + out of bounds, itemPath missing
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "m", mode: "exact", path: "nope" }).ok,
    false
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "e", mode: "first", arrayPath: "empty" }).ok,
    false
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "idxOk", mode: "index", arrayPath: "list", itemPath: "id", index: 1 }).value,
    "20"
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "idxBad", mode: "index", arrayPath: "list", index: 5 }).ok,
    false
  );
  assert.equal(
    JourneyEngine.extractValueByRule(tupleResp, { variableName: "itemMiss", mode: "first", arrayPath: "list", itemPath: "missing" }).ok,
    false
  );

  // discoverResponsePaths with primitive array
  const disc = JourneyEngine.discoverResponsePaths({ tags: ["a", "b"], nil: null });
  assert.ok(disc.arrayItems.some((a) => a.label === "tags[*]" && a.sampleValue === "a"));
  assert.ok(disc.exact.some((e) => e.path === "nil" && e.valueType === "null"));
});

test("orderJourneyNodes handles y/id tie-breaking and cycles; evaluateAssertions covers failure modes", () => {
  const nodes = [
    { id: "b", position: { x: 10, y: 20 } },
    { id: "a", position: { x: 10, y: 20 } },
    { id: "c", position: { x: 10, y: 5 } },
  ];
  // Cycle: a -> b -> c -> a
  const edges = [
    { source: "a", target: "b" },
    { source: "b", target: "c" },
    { source: "c", target: "a" },
    { source: "a", target: "a" }, // self-loop ignored
    { source: "ghost", target: "a" }, // unknown node ignored
  ];
  const ordered = JourneyEngine.orderJourneyNodes(nodes, edges);
  assert.deepEqual(
    ordered.map((n) => n.id),
    ["c", "a", "b"]
  );

  // Default status-ok failing + explicit assertions failing
  const defaultFail = JourneyEngine.evaluateAssertions({ id: "s1", data: {} }, { status: 500 });
  assert.equal(defaultFail[0].passed, false);

  const explicitFails = JourneyEngine.evaluateAssertions(
    {
      id: "s2",
      data: {
        assertions: [
          { type: "status-equals", expected: 200 },
          { type: "status-ok" },
          { type: "json-path-exists", path: "missing" },
          { type: "json-path-equals", path: "state", expected: "done" },
        ],
      },
    },
    { status: 400, json: { state: "pending" } }
  );
  assert.equal(explicitFails.every((r) => !r.passed), true);
});

test("runJourney handles missing sendRequest, invalid JSON body, object headers, failed extractions, stopOnError, and thrown errors", async () => {
  await assert.rejects(
    () => JourneyEngine.runJourney({ journey: { nodes: [] }, sendRequest: null }),
    /requires a sendRequest function/
  );

  // Failed extraction + non-JSON response + object headers + stopOnError: true
  const events = [];
  const failExtractSummary = await JourneyEngine.runJourney({
    journey: {
      nodes: [
        {
          id: "n1",
          data: {
            name: "Plain Text Step",
            method: "GET",
            url: "http://mock/text",
            headers: { "X-Custom": "{{val}}" },
            extractions: [{ variableName: "missingVar", mode: "exact", path: "nope" }],
          },
        },
        {
          id: "n2",
          data: { name: "Should Not Run", method: "GET", url: "http://mock/2" },
        },
      ],
      edges: [{ source: "n1", target: "n2" }],
    },
    initialVars: { val: "hello" },
    stopOnError: true,
    sendRequest: async () => ({ status: 200, headers: {}, bodyText: "not valid json" }),
    onEvent: (e) => events.push(e.type),
  });
  assert.equal(failExtractSummary.ok, false);
  assert.equal(failExtractSummary.executedSteps, 1);
  assert.ok(events.includes("step-complete"));
  assert.ok(events.includes("journey-complete"));

  // Thrown transport error with stopOnError: true and false
  const errEvents = [];
  const errSummary = await JourneyEngine.runJourney({
    journey: {
      nodes: [
        { id: "e1", data: { name: "Throws", method: "GET", url: "http://mock/boom" } },
        { id: "e2", data: { name: "Skipped", method: "GET", url: "http://mock/next" } },
      ],
      edges: [{ source: "e1", target: "e2" }],
    },
    stopOnError: true,
    sendRequest: async () => {
      throw new Error("network down");
    },
    onEvent: (e) => errEvents.push(e.type),
  });
  assert.equal(errSummary.ok, false);
  assert.equal(errSummary.executedSteps, 1);
  assert.equal(errSummary.steps[0].error, "network down");
  assert.ok(errEvents.includes("step-error"));
});

test("generateStepPostResponseScript and buildPostmanV21CollectionFromJourney cover all assertion, extraction, and preRequestScript modes", () => {
  const node = {
    id: "step-all",
    data: {
      name: "Full Step",
      method: "POST",
      url: "{{baseUrl}}/items",
      preRequestScript: 'console.log("pre");',
      assertions: [
        { type: "status-ok" },
        { type: "json-path-exists", path: "items[0].x-code" },
      ],
      extractions: [
        { variableName: "reqId", source: "header", path: "X-Request-Id" },
        { variableName: "lastId", mode: "last", arrayPath: "items", itemPath: "id" },
        { variableName: "idxId", mode: "index", arrayPath: "items", itemPath: "id", index: 1 },
      ],
    },
  };

  const script = JourneyEngine.generateStepPostResponseScript(node, null);
  assert.ok(script.includes("to.be.at.least(200)"));
  assert.ok(script.includes('jsonData?.items?.[0]?.["x-code"]'));
  assert.ok(script.includes('pm.response.headers.get("X-Request-Id")'));
  assert.ok(script.includes("arr_lastId[arr_lastId.length - 1]"));
  assert.ok(script.includes("arr_idxId[1]"));

  const v21 = JourneyEngine.buildPostmanV21CollectionFromJourney({
    name: "PreScript Journey",
    nodes: [node],
    edges: [],
  });
  assert.equal(v21.item[0].event[0].listen, "prerequest");
  assert.deepEqual(v21.item[0].event[0].script.exec, ['console.log("pre");']);
});

test("loadJourneys and saveJourneys handle valid, empty, malformed, null, and throwing storage", () => {
  assert.deepEqual(JourneyEngine.loadJourneys(null), []);
  assert.equal(JourneyEngine.saveJourneys([], null), false);

  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };

  assert.deepEqual(JourneyEngine.loadJourneys(mockStorage), []);
  assert.equal(JourneyEngine.saveJourneys([{ id: "j1" }], mockStorage), true);
  assert.deepEqual(JourneyEngine.loadJourneys(mockStorage), [{ id: "j1" }]);

  // Non-array JSON and invalid JSON
  store.set(JourneyEngine.STORAGE_KEY, '{"not":"array"}');
  assert.deepEqual(JourneyEngine.loadJourneys(mockStorage), []);
  store.set(JourneyEngine.STORAGE_KEY, "{bad-json");
  assert.deepEqual(JourneyEngine.loadJourneys(mockStorage), []);

  // Throwing storage
  const badStorage = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.deepEqual(JourneyEngine.loadJourneys(badStorage), []);
  assert.equal(JourneyEngine.saveJourneys([{ id: "j1" }], badStorage), false);
});
