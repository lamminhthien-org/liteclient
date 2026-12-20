import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ImportCollection = require("./import-collection.js");
const ExportCollection = require("./export-collection.js");

test("parsePostmanCollection parses Postman v2.1 JSON with nested folders, headers, query, body, auth, variables, and scripts", () => {
  const postmanV21 = {
    info: {
      _postman_id: "pm-col-1",
      name: "Payments API",
      description: { content: "Checkout and refunds API" },
      schema: ExportCollection.POSTMAN_V21_SCHEMA,
    },
    auth: {
      type: "bearer",
      bearer: [{ key: "token", value: "{{apiToken}}", type: "string" }],
    },
    variable: [
      { key: "baseUrl", value: "https://api.example.com", type: "string" },
      { key: "apiToken", value: "secret", type: "string", disabled: true },
    ],
    event: [
      {
        listen: "prerequest",
        script: { type: "text/javascript", exec: ["console.log('col pre');"] },
      },
      {
        listen: "test",
        script: { type: "text/javascript", exec: ["pm.test('ok', () => {});"] },
      },
    ],
    item: [
      {
        name: "Orders",
        description: "Order management",
        auth: {
          type: "apikey",
          apikey: [{ key: "x-api-key", value: "abc", type: "string" }],
        },
        item: [
          {
            name: "Admin",
            item: [
              {
                name: "Refund Order",
                request: {
                  method: "post",
                  header: [
                    { key: "Content-Type", value: "application/json" },
                    { key: "X-Debug", value: "1", disabled: true },
                  ],
                  url: {
                    raw: "{{baseUrl}}/orders/42/refund?dryRun=true&limit=10",
                    host: ["{{baseUrl}}"],
                    path: ["orders", "42", "refund"],
                    query: [
                      { key: "dryRun", value: "true" },
                      { key: "limit", value: "10", disabled: true },
                    ],
                  },
                  body: {
                    mode: "raw",
                    raw: '{"reason":"duplicate"}',
                    options: { raw: { language: "json" } },
                  },
                  auth: { type: "noauth" },
                  description: "Issues a refund",
                },
                event: [
                  {
                    listen: "prerequest",
                    script: { exec: ["pm.variables.set('ts', Date.now());"] },
                  },
                  {
                    listen: "test",
                    script: { exec: ["pm.response.to.have.status(200);"] },
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "Health Check",
        request: {
          method: "GET",
          url: "http://localhost:3000/health",
          header: [],
        },
      },
    ],
  };

  const res = ImportCollection.parsePostmanCollection(JSON.stringify(postmanV21));
  assert.equal(res.ok, true);
  assert.deepEqual(res.stats, { folders: 2, requests: 2 });

  const col = res.collection;
  assert.equal(col.$kind, "collection");
  assert.equal(col.isLocal, true);
  assert.match(col.id, /^local-col-/);
  assert.equal(col.name, "Payments API");
  assert.equal(col.description, "Checkout and refunds API");
  assert.equal(col.auth.type, "bearer");
  assert.equal(col.variables.length, 2);
  assert.equal(col.variables[1].disabled, true);
  assert.deepEqual(col.scripts, {
    beforeRequest: "console.log('col pre');",
    afterResponse: "pm.test('ok', () => {});",
  });

  // Nested folders
  assert.equal(col.items.length, 2);
  const orders = col.items[0];
  assert.equal(orders.$kind, "folder");
  assert.equal(orders.isLocal, true);
  assert.match(orders.id, /^local-fld-/);
  assert.equal(orders.name, "Orders");
  assert.equal(orders.description, "Order management");
  assert.equal(orders.auth.type, "apikey");

  const admin = orders.items[0];
  assert.equal(admin.$kind, "folder");
  assert.match(admin.id, /^local-fld-/);
  assert.equal(admin.name, "Admin");

  const refund = admin.items[0];
  assert.equal(refund.$kind, "http-request");
  assert.equal(refund.isLocal, true);
  assert.match(refund.id, /^local-req-/);
  assert.equal(refund.name, "Refund Order");
  assert.equal(refund.method, "POST");
  assert.equal(refund.url, "{{baseUrl}}/orders/42/refund?dryRun=true&limit=10");
  assert.deepEqual(refund.headers, [
    { key: "Content-Type", value: "application/json" },
    { key: "X-Debug", value: "1", disabled: true },
  ]);
  assert.deepEqual(refund.queryParams, [
    { key: "dryRun", value: "true" },
    { key: "limit", value: "10", disabled: true },
  ]);
  assert.deepEqual(refund.body, {
    mode: "raw",
    raw: '{"reason":"duplicate"}',
    options: { raw: { language: "json" } },
  });
  assert.deepEqual(refund.auth, { type: "noauth" });
  assert.equal(refund.description, "Issues a refund");
  assert.deepEqual(refund.scripts, {
    beforeRequest: "pm.variables.set('ts', Date.now());",
    afterResponse: "pm.response.to.have.status(200);",
  });

  const health = col.items[1];
  assert.equal(health.$kind, "http-request");
  assert.equal(health.method, "GET");
  assert.equal(health.url, "http://localhost:3000/health");
  assert.notEqual(health.id, refund.id);
});

test("parsePostmanCollection handles urlencoded, formdata, and graphql bodies", () => {
  const input = {
    info: { name: "Bodies", schema: ExportCollection.POSTMAN_V21_SCHEMA },
    item: [
      {
        name: "Form URL Encoded",
        request: {
          method: "POST",
          url: "https://example.com/form",
          body: {
            mode: "urlencoded",
            urlencoded: [{ key: "a", value: "1" }, { key: "b", value: "2", disabled: true }],
          },
        },
      },
      {
        name: "Multipart",
        request: {
          method: "POST",
          url: "https://example.com/upload",
          body: {
            mode: "formdata",
            formdata: [
              { key: "title", value: "doc", type: "text" },
              { key: "file", src: "/tmp/a.txt", type: "file" },
            ],
          },
        },
      },
      {
        name: "GraphQL",
        request: {
          method: "POST",
          url: "https://example.com/graphql",
          body: {
            mode: "graphql",
            graphql: { query: "{ viewer { id } }", variables: '{"a":1}' },
          },
        },
      },
    ],
  };

  const res = ImportCollection.parsePostmanCollection(input);
  assert.equal(res.ok, true);
  assert.deepEqual(res.stats, { folders: 0, requests: 3 });
  assert.equal(res.collection.items[0].body.mode, "urlencoded");
  assert.equal(res.collection.items[0].body.urlencoded.length, 2);
  assert.equal(res.collection.items[1].body.mode, "formdata");
  assert.equal(res.collection.items[1].body.formdata[1].type, "file");
  assert.equal(res.collection.items[2].body.mode, "graphql");
  assert.equal(res.collection.items[2].body.graphql.query, "{ viewer { id } }");
});

test("parsePostmanCollection supports native internal format and round-trips with ExportCollection.convertCollectionToPostmanV21", () => {
  const nativeCol = {
    id: "orig-col-1",
    name: "Native Collection",
    $kind: "collection",
    description: "Internal format",
    variables: [{ key: "host", value: "https://api.local" }],
    items: [
      {
        id: "orig-fld-1",
        name: "Users",
        $kind: "folder",
        items: [
          {
            id: "orig-req-1",
            name: "List Users",
            $kind: "http-request",
            method: "GET",
            url: "{{host}}/users?active=true",
            headers: [{ key: "Accept", value: "application/json" }],
            queryParams: [{ key: "active", value: "true" }],
            description: "Fetches active users",
          },
        ],
      },
    ],
  };

  // Direct import of native format
  const nativeRes = ImportCollection.parsePostmanCollection(nativeCol);
  assert.equal(nativeRes.ok, true);
  assert.deepEqual(nativeRes.stats, { folders: 1, requests: 1 });
  assert.equal(nativeRes.collection.name, "Native Collection");
  assert.equal(nativeRes.collection.isLocal, true);
  assert.notEqual(nativeRes.collection.id, "orig-col-1");

  // Round-trip: native -> ExportCollection v2.1 -> ImportCollection -> ExportCollection v2.1
  const exportedV21 = ExportCollection.convertCollectionToPostmanV21(nativeRes.collection);
  const reimported = ImportCollection.parsePostmanCollection(exportedV21);
  assert.equal(reimported.ok, true);
  assert.deepEqual(reimported.stats, { folders: 1, requests: 1 });
  assert.equal(reimported.collection.name, "Native Collection");
  assert.equal(reimported.collection.items[0].name, "Users");
  assert.equal(reimported.collection.items[0].items[0].name, "List Users");
  assert.equal(reimported.collection.items[0].items[0].method, "GET");
  assert.equal(reimported.collection.items[0].items[0].url, "{{host}}/users?active=true");
  assert.deepEqual(reimported.collection.items[0].items[0].headers, [
    { key: "Accept", value: "application/json" },
  ]);
});

test("parsePostmanCollection returns errors for invalid JSON, non-objects, and missing fields", () => {
  const empty = ImportCollection.parsePostmanCollection("   ");
  assert.equal(empty.ok, false);
  assert.match(empty.error, /empty/i);

  const badJson = ImportCollection.parsePostmanCollection("{not valid json");
  assert.equal(badJson.ok, false);
  assert.match(badJson.error, /invalid json/i);

  const arrInput = ImportCollection.parsePostmanCollection("[]");
  assert.equal(arrInput.ok, false);
  assert.match(arrInput.error, /object/i);

  const unknownShape = ImportCollection.parsePostmanCollection({ foo: "bar" });
  assert.equal(unknownShape.ok, false);
  assert.match(unknownShape.error, /unrecognized/i);

  const missingName = ImportCollection.parsePostmanCollection({
    info: { name: "   " },
    item: [],
  });
  assert.equal(missingName.ok, false);
  assert.match(missingName.error, /name/i);
});

test("mergeImportedCollection supports create and overwrite modes", () => {
  const existing = {
    id: "local-col-existing",
    name: "Payments API",
    $kind: "collection",
    isLocal: true,
    description: "Old desc",
    variables: [],
    auth: null,
    items: [{ id: "local-req-old", name: "Old", $kind: "http-request", method: "GET", url: "/" }],
  };
  const localData = {
    collections: [existing],
    environments: null,
    preferOffline: false,
  };

  const imported = {
    id: "local-col-new",
    name: "payments api",
    $kind: "collection",
    isLocal: true,
    description: "New desc",
    variables: [{ key: "v", value: "2" }],
    auth: { type: "bearer", bearer: [{ key: "token", value: "xyz" }] },
    items: [{ id: "local-req-new", name: "New", $kind: "http-request", method: "POST", url: "/v2" }],
  };

  // create mode appends
  const createdRes = ImportCollection.mergeImportedCollection(localData, imported, "create");
  assert.equal(createdRes.action, "created");
  assert.equal(createdRes.localData.collections.length, 2);
  assert.equal(createdRes.collection.id, "local-col-new");

  // overwrite mode matches by case-insensitive name and preserves existing id
  const overwriteRes = ImportCollection.mergeImportedCollection(localData, imported, "overwrite");
  assert.equal(overwriteRes.action, "overwritten");
  assert.equal(overwriteRes.localData.collections.length, 1);
  assert.equal(overwriteRes.collection.id, "local-col-existing");
  assert.equal(overwriteRes.collection.description, "New desc");
  assert.deepEqual(overwriteRes.collection.variables, [{ key: "v", value: "2" }]);
  assert.equal(overwriteRes.collection.auth.type, "bearer");
  assert.equal(overwriteRes.collection.items.length, 1);
  assert.equal(overwriteRes.collection.items[0].name, "New");

  // overwrite mode appends when no match exists
  const unmatched = { ...imported, id: "local-col-other", name: "Other API" };
  const appendedRes = ImportCollection.mergeImportedCollection(localData, unmatched, "overwrite");
  assert.equal(appendedRes.action, "created");
  assert.equal(appendedRes.localData.collections.length, 2);
});
