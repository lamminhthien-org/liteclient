import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const LocalStore = require("./local-store.js");

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("LocalStore persists and reloads local collections and preferOffline flag", () => {
  const storage = createMemoryStorage();
  const data = LocalStore.loadLocalData(storage);
  assert.deepEqual(data.collections, []);
  assert.equal(data.preferOffline, false);

  const col = LocalStore.createLocalCollection(data, "My Local API");
  assert.ok(col);
  assert.equal(col.name, "My Local API");
  assert.equal(col.isLocal, true);

  const req = LocalStore.saveRequestToLocalCollection(data, col.id, {
    name: "List Items",
    method: "GET",
    url: "http://localhost:3000/items",
    headers: [{ key: "Accept", value: "application/json" }],
  });
  assert.ok(req);
  assert.equal(col.items.length, 1);

  data.preferOffline = true;
  assert.equal(LocalStore.saveLocalData(data, storage), true);

  const reloaded = LocalStore.loadLocalData(storage);
  assert.equal(reloaded.preferOffline, true);
  assert.equal(reloaded.collections.length, 1);
  assert.equal(reloaded.collections[0].items[0].url, "http://localhost:3000/items");
});

test("LocalStore updates existing local request in-place when id matches", () => {
  const data = LocalStore.createDefaultData();
  const col = LocalStore.createLocalCollection(data, "Auth");
  const first = LocalStore.saveRequestToLocalCollection(data, col.id, {
    name: "Login",
    method: "POST",
    url: "http://localhost:3000/login",
  });
  const updated = LocalStore.saveRequestToLocalCollection(data, col.id, {
    id: first.id,
    name: "Login v2",
    method: "POST",
    url: "http://localhost:3000/v2/login",
  });
  assert.equal(col.items.length, 1);
  assert.equal(updated.name, "Login v2");
  assert.equal(col.items[0].url, "http://localhost:3000/v2/login");
});

test("LocalStore updates nested and imported requests in-place including scripts", () => {
  const data = LocalStore.createDefaultData();
  const col = LocalStore.createLocalCollection(data, "Imported API");
  col.items.push({
    id: "folder-1",
    name: "Users",
    $kind: "folder",
    items: [
      {
        id: "imported-uuid-123",
        name: "Get User",
        $kind: "http-request",
        method: "GET",
        url: "https://api.example.com/users/1",
      },
    ],
  });

  const updated = LocalStore.saveRequestToLocalCollection(data, col.id, {
    id: "imported-uuid-123",
    name: "Get User",
    method: "PUT",
    url: "https://api.example.com/users/2",
    scripts: { afterResponse: "pm.test('ok', () => {});" },
  });

  assert.equal(col.items.length, 1);
  assert.equal(col.items[0].items.length, 1);
  assert.equal(updated.id, "imported-uuid-123");
  assert.equal(col.items[0].items[0].method, "PUT");
  assert.equal(col.items[0].items[0].url, "https://api.example.com/users/2");
  assert.deepEqual(col.items[0].items[0].scripts, { afterResponse: "pm.test('ok', () => {});" });
});

test("LocalStore builds selective sync payload for chosen collections and environments", () => {
  const data = LocalStore.createDefaultData();
  const col1 = LocalStore.createLocalCollection(data, "Users API");
  col1.variables = { HOST: "http://localhost:4000" };
  const col2 = LocalStore.createLocalCollection(data, "Scratch");
  LocalStore.saveRequestToLocalCollection(data, col1.id, {
    name: "Get Users",
    method: "GET",
    url: "http://localhost:4000/users",
  });
  LocalStore.saveRequestToLocalCollection(data, col2.id, {
    name: "Ping",
    method: "GET",
    url: "http://localhost:4000/ping",
  });

  const envs = {
    default: { name: "Default Env", vars: {} },
    local: { name: "Local Dev", vars: { baseUrl: "http://localhost:4000", token: "abc" } },
  };

  assert.equal(LocalStore.hasSyncableLocalData(data, envs), true);

  const payload = LocalStore.buildSyncPayload({
    workspaceName: "Synced Local WS",
    visibility: "personal",
    collections: data.collections,
    selectedCollectionIds: [col1.id],
    environments: envs,
    selectedEnvKeys: ["local", "default"],
  });

  assert.equal(payload.workspaceName, "Synced Local WS");
  assert.equal(payload.visibility, "personal");
  assert.equal(payload.collections.length, 1);
  assert.equal(payload.collections[0].name, "Users API");
  assert.deepEqual(payload.collections[0].variables, [
    { key: "HOST", value: "http://localhost:4000" },
  ]);
  assert.equal(payload.collections[0].items.length, 1);
  assert.equal(payload.environments.length, 1);
  assert.equal(payload.environments[0].name, "Local Dev");
  assert.equal(payload.environments[0].vars.baseUrl, "http://localhost:4000");
});

test("LocalStore handles missing/corrupt/throwing storage gracefully", () => {
  // Default (no localStorage in Node) and explicit null storage
  assert.deepEqual(LocalStore.loadLocalData(), LocalStore.createDefaultData());
  assert.deepEqual(LocalStore.loadLocalData(null), LocalStore.createDefaultData());
  assert.equal(LocalStore.saveLocalData(LocalStore.createDefaultData()), false);
  assert.equal(LocalStore.saveLocalData(LocalStore.createDefaultData(), null), false);

  // Corrupt JSON in storage
  const badStorage = createMemoryStorage();
  badStorage.setItem(LocalStore.STORAGE_KEY, "{not valid json");
  assert.deepEqual(LocalStore.loadLocalData(badStorage), LocalStore.createDefaultData());

  // Malformed shapes inside valid JSON
  badStorage.setItem(LocalStore.STORAGE_KEY, JSON.stringify({ collections: "nope", environments: "nope" }));
  assert.deepEqual(LocalStore.loadLocalData(badStorage), LocalStore.createDefaultData());

  // Throwing setItem
  const throwingStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  assert.deepEqual(LocalStore.loadLocalData(throwingStorage), LocalStore.createDefaultData());
  assert.equal(LocalStore.saveLocalData(LocalStore.createDefaultData(), throwingStorage), false);
});

test("LocalStore handles edge cases for collection/request creation and sync helpers", () => {
  const data = LocalStore.createDefaultData();
  assert.equal(LocalStore.createLocalCollection(data, "   "), null);
  assert.equal(LocalStore.saveRequestToLocalCollection(data, "missing-col", { name: "X" }), null);

  // Collection with non-array items & nested folder miss & default request fields
  const col = LocalStore.createLocalCollection(data, "Edge");
  col.items = null;
  const saved = LocalStore.saveRequestToLocalCollection(data, col.id, { name: "   " });
  assert.equal(saved.name, "Untitled Request");
  assert.equal(saved.method, "GET");

  col.items.push({ id: "f1", $kind: "folder", items: [{ id: "other", name: "Other" }] });
  const added = LocalStore.saveRequestToLocalCollection(data, col.id, {
    id: "new-id",
    name: "New",
    queryParams: [{ key: "a", value: "1" }],
  });
  assert.equal(added.id, "new-id");
  assert.equal(col.items.length, 3);

  // hasSyncableLocalData branches
  const emptyData = LocalStore.createDefaultData();
  assert.equal(LocalStore.hasSyncableLocalData(emptyData, null), false);
  assert.equal(LocalStore.hasSyncableLocalData(emptyData, { e1: { name: "Empty", vars: {} } }), false);
  assert.equal(
    LocalStore.hasSyncableLocalData(emptyData, { e1: { name: "HasVar", vars: { k: "v" } } }),
    true
  );

  // buildSyncPayload with array variables, missing fields, and defaults
  const arrayVarCol = {
    id: "c-arr",
    name: "Array Vars",
    variables: [{ key: "A", value: "1" }],
    items: [{}],
  };
  const payload = LocalStore.buildSyncPayload({
    workspaceName: "  My WS  ",
    collections: [arrayVarCol],
    selectedCollectionIds: ["c-arr"],
    environments: { e1: { vars: { k: null } } },
    selectedEnvKeys: ["e1"],
  });
  assert.equal(payload.workspaceName, "My WS");
  assert.equal(payload.visibility, "personal");
  assert.deepEqual(payload.collections[0].variables, [{ key: "A", value: "1" }]);
  assert.equal(payload.collections[0].items[0].name, "Untitled Request");
  assert.equal(payload.collections[0].items[0].method, "GET");
  assert.equal(payload.environments[0].name, "Environment");
  assert.equal(payload.environments[0].vars.k, "");
});

test("exposes window.LocalStore when loaded in a browser-like global without module", () => {
  const filePath = path.join(__dirname, "local-store.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
  assert.equal(sandbox.LocalStore.LOCAL_WORKSPACE_ID, "__local__");
});
