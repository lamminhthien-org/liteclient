import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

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
