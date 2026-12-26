import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CollectionOps = require("./collection-ops.js");

function sampleCollection() {
  return {
    id: "col-1",
    name: "Users API",
    description: "Manage user accounts",
    variables: [{ key: "baseUrl", value: "https://api.example.com" }],
    items: [
      {
        id: "folder-users",
        name: "Users",
        $kind: "folder",
        items: [
          {
            id: "req-delete-user",
            name: "Delete User",
            $kind: "http-request",
            method: "DELETE",
            url: "{{baseUrl}}/users/:id",
          },
          {
            id: "req-list-users",
            name: "List Users",
            $kind: "http-request",
            method: "GET",
            url: "{{baseUrl}}/users?page=1&limit=20",
          },
          {
            id: "req-create-user",
            name: "Create User",
            $kind: "http-request",
            method: "POST",
            url: "{{baseUrl}}/users",
            body: {
              mode: "raw",
              raw: JSON.stringify({
                name: "Alice",
                age: 30,
                active: true,
                roles: ["admin"],
              }),
            },
          },
        ],
      },
      {
        id: "req-health",
        name: "Health Check",
        $kind: "http-request",
        method: "GET",
        url: "{{baseUrl}}/health",
      },
    ],
  };
}

test("generateId returns unique prefixed ids", () => {
  const a = CollectionOps.generateId("req");
  const b = CollectionOps.generateId("req");
  const c = CollectionOps.generateId();
  assert.ok(a.startsWith("req-"));
  assert.ok(b.startsWith("req-"));
  assert.ok(c.startsWith("local-"));
  assert.notEqual(a, b);
});

test("flattenCollectionRequests recursively traverses nested folders and tracks folderPath", () => {
  const col = sampleCollection();
  col.items[0].items.push({
    id: "folder-admin",
    name: "Admin",
    items: [
      {
        id: "req-audit",
        name: "Audit Log",
        method: "GET",
        url: "https://api.example.com/admin/audit",
        items: [], // mimics LocalStore.buildSyncPayload output
      },
    ],
  });

  const flat = CollectionOps.flattenCollectionRequests(col.items);
  assert.equal(flat.length, 5);
  assert.deepEqual(
    flat.map((r) => r.id),
    ["req-delete-user", "req-list-users", "req-create-user", "req-audit", "req-health"]
  );
  assert.deepEqual(flat[0].folderPath, ["Users"]);
  assert.deepEqual(flat[3].folderPath, ["Users", "Admin"]);
  assert.deepEqual(flat[4].folderPath, []);
});

test("addFolderToItems inserts at root or inside a parent folder without mutating input", () => {
  const original = sampleCollection().items;
  const rootResult = CollectionOps.addFolderToItems(original, "Billing");
  assert.equal(original.length, 2);
  assert.equal(rootResult.items.length, 3);
  assert.equal(rootResult.folder.$kind, "folder");
  assert.equal(rootResult.folder.isLocal, true);
  assert.deepEqual(rootResult.folder.items, []);

  const nestedResult = CollectionOps.addFolderToItems(
    rootResult.items,
    "Profiles",
    "folder-users"
  );
  const usersFolder = nestedResult.items.find((i) => i.id === "folder-users");
  assert.equal(usersFolder.items.length, 4);
  assert.equal(usersFolder.items[3].name, "Profiles");
  assert.equal(rootResult.items[0].items.length, 3);
});

test("addRequestToItems inserts at root or inside target folder without mutating input", () => {
  const original = sampleCollection().items;
  const rootRes = CollectionOps.addRequestToItems(original, {
    name: "Status",
    method: "head",
    url: "https://api.example.com/status",
  });
  assert.equal(original.length, 2);
  assert.equal(rootRes.items.length, 3);
  assert.equal(rootRes.request.method, "HEAD");
  assert.equal(rootRes.request.$kind, "http-request");
  assert.equal(rootRes.request.isLocal, true);

  const nestedRes = CollectionOps.addRequestToItems(
    original,
    { name: "Update User", method: "patch", url: "{{baseUrl}}/users/:id" },
    "folder-users"
  );
  assert.equal(nestedRes.items[0].items.length, 4);
  assert.equal(nestedRes.items[0].items[3].method, "PATCH");
  assert.equal(original[0].items.length, 3);
});

test("duplicateCollection deep clones and regenerates IDs for collection, folders, and requests", () => {
  const col = sampleCollection();
  const copy = CollectionOps.duplicateCollection(col);
  assert.equal(copy.name, "Users API Copy");
  assert.notEqual(copy.id, col.id);
  assert.notEqual(copy.items[0].id, col.items[0].id);
  assert.notEqual(copy.items[0].items[0].id, col.items[0].items[0].id);
  assert.notEqual(copy.items[1].id, col.items[1].id);

  const customCopy = CollectionOps.duplicateCollection(col, { name: "V2 Users" });
  assert.equal(customCopy.name, "V2 Users");

  // Mutating copy must not affect original
  copy.items[0].items[0].name = "Changed";
  assert.equal(col.items[0].items[0].name, "Delete User");
});

test("sortCollectionItems supports name-asc, name-desc, and method modes", () => {
  const col = sampleCollection();
  const asc = CollectionOps.sortCollectionItems(col.items, "name-asc", true);
  assert.deepEqual(asc.map((i) => i.name), ["Health Check", "Users"]);
  assert.deepEqual(
    asc[1].items.map((i) => i.name),
    ["Create User", "Delete User", "List Users"]
  );

  const desc = CollectionOps.sortCollectionItems(col.items, "name-desc", true);
  assert.deepEqual(desc.map((i) => i.name), ["Users", "Health Check"]);
  assert.deepEqual(
    desc[0].items.map((i) => i.name),
    ["List Users", "Delete User", "Create User"]
  );

  const byMethod = CollectionOps.sortCollectionItems(col.items, "method", true);
  assert.equal(byMethod[0].name, "Health Check"); // GET before folder
  assert.equal(byMethod[1].name, "Users");
  assert.deepEqual(
    byMethod[1].items.map((i) => i.method),
    ["GET", "POST", "DELETE"]
  );

  // Non-recursive leaves children in original order
  const shallow = CollectionOps.sortCollectionItems(col.items, "name-asc", false);
  assert.deepEqual(
    shallow[1].items.map((i) => i.name),
    ["Delete User", "List Users", "Create User"]
  );
});

test("forkCollection returns cloned collection, forkMeta, and optional dependencyDescriptor", () => {
  const col = sampleCollection();
  const forkRes = CollectionOps.forkCollection(col, {
    targetWorkspaceId: "ws-2",
    targetWorkspaceName: "Team Workspace",
    envKeys: ["dev", "staging"],
    autoPull: true,
    watchSource: false,
    useAs: "fork",
  });

  assert.equal(forkRes.collection.name, "Users API's Fork");
  assert.notEqual(forkRes.collection.id, col.id);
  assert.equal(forkRes.collection.workspaceId, "ws-2");
  assert.equal(forkRes.collection.forkedFrom.id, col.id);
  assert.equal(forkRes.collection.forkedFrom.autoPull, true);
  assert.equal(forkRes.collection.forkedFrom.watchSource, false);
  assert.deepEqual(forkRes.collection.forkedFrom.envKeys, ["dev", "staging"]);
  assert.equal(forkRes.dependencyDescriptor, null);
  assert.equal(forkRes.forkMeta.sourceCollectionId, col.id);

  const depRes = CollectionOps.forkCollection(col, {
    label: "Shared Users Dependency",
    useAs: "dependency",
  });
  assert.equal(depRes.collection.name, "Shared Users Dependency");
  assert.equal(depRes.collection.workspaceId, "__local__");
  assert.ok(depRes.dependencyDescriptor);
  assert.equal(depRes.dependencyDescriptor.type, "local-dependency");
  assert.equal(depRes.dependencyDescriptor.sourceCollectionId, col.id);
  assert.equal(depRes.dependencyDescriptor.localCollectionId, depRes.collection.id);
});

test("moveCollection updates workspace metadata and pauses matching monitors", () => {
  const col = sampleCollection();
  const monitors = [
    { id: "m1", collectionId: "col-1", status: "active", enabled: true },
    { id: "m2", collectionId: "col-2", status: "active", enabled: true },
    { id: "m3", collectionId: "col-1", status: "active", enabled: true },
  ];

  const res = CollectionOps.moveCollection(col, {
    targetWorkspaceId: "ws-prod",
    targetWorkspaceName: "Production",
    monitors,
  });

  assert.equal(res.collection.workspaceId, "ws-prod");
  assert.equal(res.collection.workspaceName, "Production");
  assert.equal(res.collection.isLocal, false);
  assert.equal(res.pausedMonitorCount, 2);
  assert.equal(res.updatedMonitors[0].status, "paused");
  assert.equal(res.updatedMonitors[0].enabled, false);
  assert.equal(res.updatedMonitors[1].status, "active");
  assert.equal(res.updatedMonitors[2].status, "paused");
  // Original monitors array is untouched
  assert.equal(monitors[0].status, "active");
});

test("generateTestsForCollection builds method-appropriate pm.test scripts", () => {
  const col = sampleCollection();
  const tests = CollectionOps.generateTestsForCollection(col);
  assert.equal(tests.length, 4);

  const deleteTest = tests.find((t) => t.method === "DELETE");
  assert.ok(deleteTest.script.includes("200 or 204"));
  assert.ok(deleteTest.script.includes("2000"));
  assert.ok(!deleteTest.script.includes("application/json"));

  const postTest = tests.find((t) => t.method === "POST");
  assert.ok(postTest.script.includes("200 or 201"));
  assert.ok(postTest.script.includes("2000"));
  assert.ok(postTest.script.includes("application/json"));

  const getTest = tests.find((t) => t.requestId === "req-list-users");
  assert.ok(getTest.script.includes("200 or 204"));
  assert.ok(getTest.script.includes("application/json"));
});

test("generateOpenApiSpec and formatOpenApiYaml produce valid OpenAPI 3.0.3 output", () => {
  const col = sampleCollection();
  const spec = CollectionOps.generateOpenApiSpec(col);

  assert.equal(spec.openapi, "3.0.3");
  assert.equal(spec.info.title, "Users API");
  assert.equal(spec.servers[0].url, "https://api.example.com");
  assert.ok(spec.tags.some((t) => t.name === "Users"));

  assert.ok(spec.paths["/users/{id}"].delete);
  assert.equal(spec.paths["/users/{id}"].delete.parameters[0].name, "id");
  assert.equal(spec.paths["/users/{id}"].delete.parameters[0].in, "path");

  const getUsers = spec.paths["/users"].get;
  assert.ok(getUsers.parameters.some((p) => p.name === "page" && p.in === "query"));

  const postUsers = spec.paths["/users"].post;
  assert.equal(
    postUsers.requestBody.content["application/json"].schema.properties.age.type,
    "integer"
  );
  assert.equal(
    postUsers.requestBody.content["application/json"].schema.properties.active.type,
    "boolean"
  );
  assert.equal(
    postUsers.requestBody.content["application/json"].schema.properties.roles.type,
    "array"
  );

  const yaml = CollectionOps.formatOpenApiYaml(spec);
  assert.ok(yaml.includes('openapi: "3.0.3"') || yaml.includes("openapi: 3.0.3"));
  assert.ok(yaml.includes("paths:"));
  assert.ok(yaml.includes('"/users/{id}":'));
  assert.ok(yaml.includes("application/json"));
});

test("createMockConfig and matchMockRoute handle static and parameterized routes", () => {
  const col = sampleCollection();
  const mock = CollectionOps.createMockConfig(col, {
    baseUrl: "http://localhost:4010/",
  });

  assert.equal(mock.collectionId, col.id);
  assert.equal(mock.baseUrl, "http://localhost:4010");
  assert.equal(mock.enabled, true);
  assert.equal(mock.routes.length, 4);

  const postRoute = mock.routes.find((r) => r.method === "POST");
  assert.equal(postRoute.statusCode, 201);
  assert.equal(postRoute.headers["Content-Type"], "application/json");
  assert.ok(postRoute.body);

  const delMatch = CollectionOps.matchMockRoute(mock, "delete", "/users/abc-123");
  assert.ok(delMatch);
  assert.equal(delMatch.requestId, "req-delete-user");
  assert.equal(delMatch.statusCode, 204);

  const listMatch = CollectionOps.matchMockRoute(
    mock,
    "GET",
    "https://api.example.com/users?page=2"
  );
  assert.ok(listMatch);
  assert.equal(listMatch.requestId, "req-list-users");

  assert.equal(CollectionOps.matchMockRoute(mock, "PUT", "/users/123"), null);
  assert.equal(CollectionOps.matchMockRoute(mock, "GET", "/missing"), null);
});

test("createMonitorConfig returns expected monitor structure", () => {
  const col = sampleCollection();
  const monitor = CollectionOps.createMonitorConfig(col, {
    name: "Hourly Users Health",
    intervalMinutes: 30,
    environmentKey: "prod",
    enabled: true,
  });

  assert.ok(monitor.id.startsWith("monitor-"));
  assert.equal(monitor.collectionId, "col-1");
  assert.equal(monitor.name, "Hourly Users Health");
  assert.equal(monitor.intervalMinutes, 30);
  assert.equal(monitor.environmentKey, "prod");
  assert.equal(monitor.status, "active");
  assert.equal(monitor.requestCount, 4);
});

test("buildPostmanCliCommand and buildCiCdYaml format options correctly", () => {
  const col = sampleCollection();
  const cmd = CollectionOps.buildPostmanCliCommand(col, {
    environmentName: "Production",
    iterations: 3,
    delayMs: 250,
    bail: true,
  });

  assert.ok(cmd.includes('postman collection run "./users-api.postman_collection.json"'));
  assert.ok(cmd.includes('-e "Production"'));
  assert.ok(cmd.includes("-n 3"));
  assert.ok(cmd.includes("--delay-request 250"));
  assert.ok(cmd.includes("--bail"));

  const yaml = CollectionOps.buildCiCdYaml(col, {
    environmentName: "Staging",
    bail: true,
  });
  assert.ok(yaml.includes("name: Run Users API API Tests"));
  assert.ok(yaml.includes("actions/checkout@v4"));
  assert.ok(yaml.includes("postman collection run"));
  assert.ok(yaml.includes('-e "Staging"'));
  assert.ok(yaml.includes("--bail"));
});

test("renameRequestInItems, duplicateRequestInItems, and deleteRequestFromItems work on root and nested requests", () => {
  const col = sampleCollection();
  const nestedReqId = col.items[0].items[0].id;
  const origName = col.items[0].items[0].name;

  // Rename nested request
  const renamed = CollectionOps.renameRequestInItems(col.items, nestedReqId, "Renamed Nested Request");
  assert.ok(renamed.request);
  assert.equal(renamed.request.name, "Renamed Nested Request");
  assert.equal(renamed.items[0].items[0].name, "Renamed Nested Request");
  // Original items not mutated
  assert.equal(col.items[0].items[0].name, origName);

  // Duplicate nested request
  const duped = CollectionOps.duplicateRequestInItems(renamed.items, nestedReqId);
  assert.ok(duped.request);
  assert.notEqual(duped.request.id, nestedReqId);
  assert.equal(duped.request.name, "Renamed Nested Request Copy");
  assert.equal(duped.items[0].items.length, col.items[0].items.length + 1);
  assert.equal(duped.items[0].items[1].id, duped.request.id);

  // Delete duplicated request
  const deleted = CollectionOps.deleteRequestFromItems(duped.items, duped.request.id);
  assert.ok(deleted.deleted);
  assert.equal(deleted.deleted.id, duped.request.id);
  assert.equal(deleted.items[0].items.length, col.items[0].items.length);
});


test("UMD browser global export attaches CollectionOps to root", () => {
  const filePath = fileURLToPath(new URL("./collection-ops.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: filePath });
  assert.equal(typeof sandbox.CollectionOps.generateId, "function");
  const cjsSandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(code, cjsSandbox, { filename: filePath });
  assert.equal(typeof cjsSandbox.module.exports.generateId, "function");
});

test("tree operations cover Date cloning, v2.1 item arrays, deep insertion, fallbacks, and not-found cases", () => {
  const created = new Date("2025-01-01T00:00:00Z");
  const v21Col = {
    id: "col-v21",
    name: "V21",
    createdAt: created,
    description: { content: "Rich desc" },
    item: [
      {
        id: "f-outer",
        name: "Outer",
        $kind: "folder",
        item: [
          {
            id: "f-inner",
            name: "Inner",
            $kind: "folder",
          },
          {
            id: "r-inner",
            name: "Inner Req",
            request: {
              method: "CUSTOM",
              url: {
                protocol: "https",
                host: ["api", "test", "local"],
                port: "8443",
                path: ["v1", "items"],
              },
              description: { content: "Req desc" },
            },
          },
          {
            id: "r-raw-url",
            name: "Raw URL Req",
            request: {
              method: "GET",
              url: { raw: "https://raw.example.com/a" },
            },
          },
          {
            id: "r-no-url",
            name: "No URL Req",
            method: "GET",
            url: 12345,
          },
        ],
      },
    ],
  };

  const dup = CollectionOps.duplicateCollection(v21Col);
  assert.ok(dup.createdAt instanceof Date);
  assert.equal(dup.createdAt.getTime(), created.getTime());
  assert.notEqual(dup.createdAt, created);
  assert.equal(dup.item[0].name, "Outer");

  const flat = CollectionOps.flattenCollectionRequests(v21Col.item);
  assert.equal(flat.length, 3);
  assert.equal(flat[0].url, "https://api.test.local:8443/v1/items");
  assert.equal(flat[1].url, "https://raw.example.com/a");
  assert.equal(flat[2].url, "");

  // Insert into deeply nested folder that has neither items nor item yet
  const addedFolder = CollectionOps.addFolderToItems(v21Col.item, "Sub", "f-inner");
  assert.equal(addedFolder.items[0].item[0].items[0].name, "Sub");

  // Fallback to root when parentFolderId does not exist
  const fallbackFolder = CollectionOps.addFolderToItems(v21Col.item, "Fallback", "missing-id");
  assert.equal(fallbackFolder.items[fallbackFolder.items.length - 1].name, "Fallback");
  const fallbackReq = CollectionOps.addRequestToItems(v21Col.item, { name: "FB" }, "missing-id");
  assert.equal(fallbackReq.items[fallbackReq.items.length - 1].name, "FB");

  // Rename, duplicate, delete inside v2.1 `item` array + not-found + invalid args
  assert.equal(CollectionOps.renameRequestInItems(v21Col.item, "", "X").request, null);
  assert.equal(CollectionOps.renameRequestInItems(v21Col.item, "missing", "X").request, null);
  const ren = CollectionOps.renameRequestInItems(v21Col.item, "r-inner", "Renamed");
  assert.equal(ren.request.name, "Renamed");

  assert.equal(CollectionOps.duplicateRequestInItems(v21Col.item, "").request, null);
  assert.equal(CollectionOps.duplicateRequestInItems(v21Col.item, "missing").request, null);
  const dupReq = CollectionOps.duplicateRequestInItems(v21Col.item, "r-inner");
  assert.equal(dupReq.request.name, "Inner Req Copy");

  assert.equal(CollectionOps.deleteRequestFromItems(v21Col.item, "").deleted, null);
  assert.equal(CollectionOps.deleteRequestFromItems(v21Col.item, "missing").deleted, null);
  const delReq = CollectionOps.deleteRequestFromItems(v21Col.item, "r-inner");
  assert.equal(delReq.deleted.id, "r-inner");

  // Sort v2.1 `item` with method tie-breaker (same method rank) and unknown method rank
  const sorted = CollectionOps.sortCollectionItems(v21Col.item, "method", true);
  assert.equal(sorted[0].item[0].name, "No URL Req");
  assert.equal(sorted[0].item[1].name, "Raw URL Req");
  assert.equal(sorted[0].item[2].name, "Inner Req"); // CUSTOM rank 98 before folder rank 99
});

test("generateOpenApiSpec covers path normalization, queryParams, all body modes, schema types, and server fallback", () => {
  const col = {
    name: "Edge API",
    description: { invalid: true },
    variables: { notUrl: "hello" },
    items: [
      {
        id: "r1",
        name: "Plain Host",
        method: "GET",
        url: "api.edge.com/v1/items?a=1&b=",
        queryParams: [
          { key: "explicit", value: "yes" },
          { key: "disabled", value: "no", disabled: true },
          { key: "explicit", value: "dup" },
        ],
        description: { content: "Detailed description" },
      },
      {
        id: "r2",
        name: "Var No Slash",
        method: "POST",
        url: "{{host}}orders/{{orderId}}",
        body: JSON.stringify({ score: 3.14, empty: null, tags: [] }),
      },
      {
        id: "r3",
        name: "String Plain Body",
        method: "POST",
        url: "bare-path",
        body: "plain text payload",
      },
      {
        id: "r4",
        name: "Empty String Body",
        method: "POST",
        url: "",
        body: "   ",
      },
      {
        id: "r5",
        name: "Formdata Body",
        method: "PUT",
        url: "https://fallback.example.com/upload",
        body: {
          mode: "formdata",
          formdata: [
            { key: "title", value: "doc", type: "text" },
            { key: "file", type: "file" },
            { key: "skip", value: "1", disabled: true },
          ],
        },
      },
      {
        id: "r5b",
        name: "Formdata Content Fallback",
        method: "PUT",
        url: "https://fallback.example.com/upload2",
        body: {
          mode: "formdata",
          content: [{ key: "note", value: "hi" }],
        },
      },
      {
        id: "r6",
        name: "Urlencoded Body",
        method: "PATCH",
        url: "https://fallback.example.com/form",
        body: {
          mode: "urlencoded",
          content: [{ key: "k", value: "v" }],
        },
      },
      {
        id: "r7",
        name: "Raw Non-JSON Body",
        method: "POST",
        url: "https://fallback.example.com/raw-text",
        body: { mode: "raw", content: "not-json" },
      },
      {
        id: "r8",
        name: "None & Invalid Bodies",
        method: "POST",
        url: "https://fallback.example.com/none",
        body: { mode: "none" },
      },
      {
        id: "r9",
        name: "Number Body",
        method: "POST",
        url: "https://fallback.example.com/num",
        body: 42,
      },
      {
        id: "r10",
        name: "Empty Raw Object",
        method: "POST",
        url: "https://fallback.example.com/empty-raw",
        body: { mode: "raw", raw: "   " },
      },
    ],
  };

  const spec = CollectionOps.generateOpenApiSpec(col);
  assert.equal(spec.servers[0].url, "https://fallback.example.com");
  assert.equal(spec.paths["/v1/items"].get.description, "Detailed description");
  assert.ok(spec.paths["/v1/items"].get.parameters.some((p) => p.name === "explicit"));
  assert.ok(spec.paths["/{orderId}"].post.requestBody.content["application/json"]);
  assert.equal(
    spec.paths["/{orderId}"].post.requestBody.content["application/json"].schema.properties
      .score.type,
    "number"
  );
  assert.equal(
    spec.paths["/{orderId}"].post.requestBody.content["application/json"].schema.properties
      .empty.nullable,
    true
  );
  assert.ok(spec.paths["/bare-path"].post.requestBody.content["text/plain"]);
  assert.equal(spec.paths["/"].post.requestBody, undefined);
  assert.equal(
    spec.paths["/upload"].put.requestBody.content["multipart/form-data"].schema.properties.file
      .format,
    "binary"
  );
  assert.ok(spec.paths["/form"].patch.requestBody.content["application/x-www-form-urlencoded"]);
  assert.ok(spec.paths["/raw-text"].post.requestBody.content["text/plain"]);
  assert.equal(spec.paths["/none"].post.requestBody, undefined);
  assert.equal(spec.paths["/num"].post.requestBody, undefined);
  assert.equal(spec.paths["/empty-raw"].post.requestBody, undefined);

  // Non-object collection fallback
  const emptySpec = CollectionOps.generateOpenApiSpec(null);
  assert.equal(emptySpec.info.title, "API Collection");
});

test("formatOpenApiYaml and matchMockRoute cover all YAML value shapes and route mismatch branches", () => {
  const complex = {
    emptyStr: "",
    spaced: " leading ",
    boolWord: "true",
    numWord: "123",
    multiline: "line1\nline2",
    nil: null,
    inf: Infinity,
    emptyArr: [],
    emptyObj: {},
    scalars: ["a", 1, true, null],
    nestedArrs: [[], [1, 2]],
    objArr: [
      {},
      { nested: { a: 1 }, emptySub: {}, emptyList: [], deepList: [{ x: 1 }] },
      { firstEmpty: {}, secondEmpty: [], thirdNested: { k: "v" } },
    ],
    "true": "quoted-keyword-key",
  };
  const yaml = CollectionOps.formatOpenApiYaml(complex);
  assert.ok(yaml.includes('emptyStr: ""'));
  assert.ok(yaml.includes('boolWord: "true"'));
  assert.ok(yaml.includes('numWord: "123"'));
  assert.ok(yaml.includes("inf: null"));
  assert.ok(yaml.includes("emptyArr: []"));
  assert.ok(yaml.includes("emptyObj: {}"));
  assert.ok(yaml.includes("- []"));
  assert.ok(yaml.includes("- {}"));
  assert.ok(yaml.includes('"true": quoted-keyword-key'));
  assert.equal(CollectionOps.formatOpenApiYaml("scalar"), "scalar\n");

  assert.equal(CollectionOps.matchMockRoute(null, "GET", "/a"), null);
  const mock = CollectionOps.createMockConfig({
    name: "M",
    items: [{ id: "1", name: "R", method: "GET", url: "/a/b" }],
  });
  assert.equal(CollectionOps.matchMockRoute(mock, "GET", "/a/c"), null);
  assert.equal(CollectionOps.matchMockRoute(mock, "GET", "/a/b/c"), null);
});
