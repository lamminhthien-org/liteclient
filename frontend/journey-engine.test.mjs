import test from "node:test";
import assert from "node:assert/strict";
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
