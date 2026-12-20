import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ExportCollection = require("./export-collection.js");

test("buildExportFilename sanitizes collection names safely", () => {
  assert.equal(
    ExportCollection.buildExportFilename("Users API (v2.1)!"),
    "users-api-v2-1.postman_collection.json"
  );
  assert.equal(
    ExportCollection.buildExportFilename("   "),
    "collection.postman_collection.json"
  );
  assert.equal(
    ExportCollection.buildExportFilename("My_Collection"),
    "my-collection.postman_collection.json"
  );
});

test("convertCollectionToPostmanV21 preserves info, recursive folders, auth, variables, and events", () => {
  const collection = {
    id: "col-123",
    name: "Payments API",
    description: "Handles checkout and refunds.",
    auth: { type: "bearer", bearer: { token: "{{apiToken}}" } },
    variables: { baseUrl: "https://api.example.com", version: "v1" },
    scripts: {
      beforeRequest: "console.log('col pre');",
      afterResponse: "pm.test('ok', () => pm.response.to.have.status(200));",
    },
    items: [
      {
        id: "folder-1",
        name: "Orders",
        $kind: "folder",
        description: "Order endpoints",
        auth: { type: "apikey", apikey: { key: "x-api-key", value: "secret", in: "header" } },
        items: [
          {
            id: "folder-2",
            name: "Admin",
            $kind: "folder",
            items: [
              {
                id: "req-1",
                name: "Refund Order",
                $kind: "http-request",
                method: "post",
                url: "{{baseUrl}}/{{version}}/orders/42/refund?dryRun=true",
                headers: [
                  { key: "Content-Type", value: "application/json" },
                  { key: "X-Debug", value: "1", disabled: true },
                ],
                body: {
                  mode: "raw",
                  raw: '{"reason":"duplicate"}',
                  options: { raw: { language: "json" } },
                },
                auth: { type: "inherit" },
                description: { content: "Issues a full refund." },
                scripts: {
                  beforeRequest: "pm.variables.set('ts', Date.now());",
                  afterResponse: "pm.expect(pm.response.code).to.equal(200);",
                },
              },
            ],
          },
        ],
      },
      {
        id: "req-2",
        name: "Health",
        method: "GET",
        url: "http://localhost:3000/health",
      },
    ],
  };

  const out = ExportCollection.convertCollectionToPostmanV21(collection);
  assert.equal(out.info._postman_id, "col-123");
  assert.equal(out.info.name, "Payments API");
  assert.equal(out.info.description, "Handles checkout and refunds.");
  assert.equal(out.info.schema, ExportCollection.POSTMAN_V21_SCHEMA);

  assert.deepEqual(out.variable, [
    { key: "baseUrl", value: "https://api.example.com", type: "string" },
    { key: "version", value: "v1", type: "string" },
  ]);

  assert.deepEqual(out.auth, {
    type: "bearer",
    bearer: [{ key: "token", value: "{{apiToken}}", type: "string" }],
  });

  assert.equal(out.event.length, 2);
  assert.equal(out.event[0].listen, "prerequest");
  assert.deepEqual(out.event[0].script.exec, ["console.log('col pre');"]);
  assert.equal(out.event[1].listen, "test");

  // Recursive folder check
  assert.equal(out.item.length, 2);
  const ordersFolder = out.item[0];
  assert.equal(ordersFolder.name, "Orders");
  assert.equal(ordersFolder.description, "Order endpoints");
  assert.equal(ordersFolder.auth.type, "apikey");
  assert.equal(ordersFolder.item.length, 1);

  const adminFolder = ordersFolder.item[0];
  assert.equal(adminFolder.name, "Admin");
  assert.equal(adminFolder.item.length, 1);

  const refundReq = adminFolder.item[0];
  assert.equal(refundReq.name, "Refund Order");
  assert.equal(refundReq.request.method, "POST");
  assert.equal(refundReq.request.auth, undefined); // inherit omitted
  assert.equal(refundReq.request.description, "Issues a full refund.");
  assert.deepEqual(refundReq.request.url, {
    raw: "{{baseUrl}}/{{version}}/orders/42/refund?dryRun=true",
    host: ["{{baseUrl}}"],
    path: ["{{version}}", "orders", "42", "refund"],
    query: [{ key: "dryRun", value: "true" }],
  });
  assert.deepEqual(refundReq.request.header, [
    { key: "Content-Type", value: "application/json", type: "text" },
    { key: "X-Debug", value: "1", type: "text", disabled: true },
  ]);
  assert.deepEqual(refundReq.request.body, {
    mode: "raw",
    raw: '{"reason":"duplicate"}',
    options: { raw: { language: "json" } },
  });
  assert.equal(refundReq.event.length, 2);
  assert.deepEqual(refundReq.response, []);

  // Stats check
  assert.deepEqual(ExportCollection.countExportStats(out.item), {
    requests: 2,
    folders: 2,
  });

  // Full URL with port
  const healthReq = out.item[1];
  assert.deepEqual(healthReq.request.url, {
    raw: "http://localhost:3000/health",
    protocol: "http",
    host: ["localhost"],
    port: "3000",
    path: ["health"],
  });
});

test("buildPostmanUrl merges explicit queryParams when URL has no query string", () => {
  const url = ExportCollection.buildPostmanUrl("https://api.example.com/users", [
    { key: "page", value: "2" },
    { key: "limit", value: "20", disabled: true },
  ]);
  assert.equal(url.raw, "https://api.example.com/users?page=2");
  assert.deepEqual(url.query, [
    { key: "page", value: "2" },
    { key: "limit", value: "20", disabled: true },
  ]);
});

test("buildPostmanBody handles raw, form-data, urlencoded, graphql, binary, and none", () => {
  assert.equal(ExportCollection.buildPostmanBody({ mode: "none" }), undefined);

  assert.deepEqual(
    ExportCollection.buildPostmanBody('{"hello":"world"}', []),
    {
      mode: "raw",
      raw: '{"hello":"world"}',
      options: { raw: { language: "json" } },
    }
  );

  assert.deepEqual(
    ExportCollection.buildPostmanBody({
      mode: "form-data",
      formData: [
        { key: "name", type: "text", value: "Alice" },
        { key: "avatar", type: "file", file: { name: "pic.png" } },
      ],
    }),
    {
      mode: "formdata",
      formdata: [
        { key: "name", type: "text", value: "Alice" },
        { key: "avatar", type: "file", src: "pic.png" },
      ],
    }
  );

  assert.deepEqual(
    ExportCollection.buildPostmanBody({
      mode: "x-www-form-urlencoded",
      content: [{ key: "grant_type", value: "client_credentials" }],
    }),
    {
      mode: "urlencoded",
      urlencoded: [{ key: "grant_type", value: "client_credentials", type: "text" }],
    }
  );

  assert.deepEqual(
    ExportCollection.buildPostmanBody({
      mode: "graphql",
      graphql: { query: "{ users { id } }", variables: { limit: 5 } },
    }),
    {
      mode: "graphql",
      graphql: { query: "{ users { id } }", variables: '{\n  "limit": 5\n}' },
    }
  );

  assert.deepEqual(
    ExportCollection.buildPostmanBody({
      mode: "binary",
      binary: { name: "report.pdf" },
    }),
    {
      mode: "file",
      file: { src: "report.pdf" },
    }
  );
});

test("buildPostmanAuth supports noauth, inherit, AuthEngine config, and v2.1 array format", () => {
  assert.equal(ExportCollection.buildPostmanAuth({ type: "inherit" }), undefined);
  assert.deepEqual(ExportCollection.buildPostmanAuth({ type: "noauth" }), { type: "noauth" });

  assert.deepEqual(
    ExportCollection.buildPostmanAuth({
      type: "basic",
      config: { username: "admin", password: "secret" },
    }),
    {
      type: "basic",
      basic: [
        { key: "username", value: "admin", type: "string" },
        { key: "password", value: "secret", type: "string" },
      ],
    }
  );

  const alreadyV21 = {
    type: "bearer",
    bearer: [{ key: "token", value: "xyz", type: "string" }],
  };
  assert.deepEqual(ExportCollection.buildPostmanAuth(alreadyV21), alreadyV21);
});

test("convertCollectionToPostmanV21 applies overrides and formatCollectionJson returns valid JSON", () => {
  const collection = {
    id: "col-override",
    name: "Original",
    items: [
      { id: "r1", name: "Get", method: "GET", url: "http://localhost/test" },
    ],
  };

  const json = ExportCollection.formatCollectionJson(collection, {
    description: "Updated docs",
    variables: { env: "staging" },
    auth: { type: "bearer", config: { token: "override-tok" } },
    requestOverrides: {
      r1: {
        description: "Updated req doc",
        auth: { type: "noauth" },
      },
    },
  });

  const parsed = JSON.parse(json);
  assert.equal(parsed.info.description, "Updated docs");
  assert.deepEqual(parsed.variable, [{ key: "env", value: "staging", type: "string" }]);
  assert.deepEqual(parsed.auth, {
    type: "bearer",
    bearer: [{ key: "token", value: "override-tok", type: "string" }],
  });
  assert.equal(parsed.item[0].request.description, "Updated req doc");
  assert.deepEqual(parsed.item[0].request.auth, { type: "noauth" });
});
