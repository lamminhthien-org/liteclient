import test from "node:test";
import assert from "node:assert/strict";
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
