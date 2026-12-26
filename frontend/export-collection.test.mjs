import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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


test("UMD browser global export attaches ExportCollection to root", () => {
  const filePath = fileURLToPath(new URL("./export-collection.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: filePath });
  assert.equal(typeof sandbox.ExportCollection.convertCollectionToPostmanV21, "function");
  assert.equal(sandbox.ExportCollection.sanitizeFilename("My API"), "my-api");
  const cjsSandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(code, cjsSandbox, { filename: filePath });
  assert.equal(typeof cjsSandbox.module.exports.convertCollectionToPostmanV21, "function");
});

test("extractDescriptionText, buildPostmanUrl, buildPostmanHeaders, and buildPostmanVariables handle edge cases", () => {
  assert.equal(ExportCollection.extractDescriptionText(null), "");
  assert.equal(ExportCollection.extractDescriptionText({}), "");
  assert.equal(ExportCollection.extractDescriptionText({ content: "doc" }), "doc");

  // Object URL without raw, with protocol/host/port/path/query/hash and string variants
  const objUrl = ExportCollection.buildPostmanUrl({
    protocol: "https",
    host: ["api", "example", "com"],
    port: "8443",
    path: ["v1", "items"],
    query: [{ key: "q", value: "1", description: "search" }],
  });
  assert.equal(objUrl.raw, "https://api.example.com:8443/v1/items");
  assert.equal(objUrl.protocol, "https");
  assert.equal(objUrl.port, "8443");
  assert.deepEqual(objUrl.query, [{ key: "q", value: "1", description: "search" }]);

  // Object URL with raw string, key-only query, malformed percent encoding, and hash
  const hashUrl = ExportCollection.buildPostmanUrl({
    raw: "https://example.com/path?flag&bad=%E0%A4%A#section-1",
  });
  assert.equal(hashUrl.hash, "section-1");
  assert.deepEqual(hashUrl.query, [
    { key: "flag", value: "" },
    { key: "bad", value: "%E0%A4%A" },
  ]);

  // Explicit query params as object map and non-object
  const mapQueryUrl = ExportCollection.buildPostmanUrl("https://example.com/a", { k: "v" });
  assert.deepEqual(mapQueryUrl.query, [{ key: "k", value: "v" }]);
  const numQueryUrl = ExportCollection.buildPostmanUrl("https://example.com/a", 42);
  assert.equal(numQueryUrl.query, undefined);

  // Headers from object map, array with description, and non-object
  assert.deepEqual(ExportCollection.buildPostmanHeaders({ "X-A": "1", "X-B": { n: 2 } }), [
    { key: "X-A", value: "1", type: "text" },
    { key: "X-B", value: '{"n":2}', type: "text" },
  ]);
  assert.deepEqual(
    ExportCollection.buildPostmanHeaders([{ name: "X-Desc", value: "v", description: "d" }]),
    [{ key: "X-Desc", value: "v", type: "text", description: "d" }]
  );
  assert.deepEqual(ExportCollection.buildPostmanHeaders(123), []);

  // Variables from array (with disabled + description) and non-object
  assert.deepEqual(
    ExportCollection.buildPostmanVariables([
      { key: "k1", value: "v1", disabled: true, description: "desc" },
    ]),
    [{ key: "k1", value: "v1", type: "string", disabled: true, description: "desc" }]
  );
  assert.deepEqual(ExportCollection.buildPostmanVariables(123), []);
});

test("buildPostmanBody detects languages from headers and covers formdata/urlencoded disabled & description", () => {
  assert.equal(ExportCollection.buildPostmanBody(null), undefined);
  assert.equal(ExportCollection.buildPostmanBody("   "), undefined);
  assert.equal(ExportCollection.buildPostmanBody(123), undefined);
  assert.equal(ExportCollection.buildPostmanBody({ mode: "raw", raw: "" }), undefined);

  assert.equal(
    ExportCollection.buildPostmanBody("<xml/>", [{ key: "Content-Type", value: "application/xml" }])
      .options.raw.language,
    "xml"
  );
  assert.equal(
    ExportCollection.buildPostmanBody("<html/>", [{ key: "Content-Type", value: "text/html" }])
      .options.raw.language,
    "html"
  );
  assert.equal(
    ExportCollection.buildPostmanBody("var x=1;", [
      { key: "Content-Type", value: "application/javascript" },
    ]).options.raw.language,
    "javascript"
  );
  assert.equal(
    ExportCollection.buildPostmanBody("plain text", [
      { key: "Content-Type", value: "text/plain" },
    ]).options.raw.language,
    "text"
  );
  assert.equal(
    ExportCollection.buildPostmanBody("[1, 2, 3]", []).options.raw.language,
    "json"
  );

  const fd = ExportCollection.buildPostmanBody({
    mode: "formdata",
    formdata: [{ key: "f", value: "1", disabled: true, description: "field desc" }],
  });
  assert.deepEqual(fd.formdata[0], {
    key: "f",
    type: "text",
    value: "1",
    disabled: true,
    description: "field desc",
  });
  assert.deepEqual(
    ExportCollection.buildPostmanBody({ mode: "formdata", content: [{ key: "c", value: "v" }] }),
    { mode: "formdata", formdata: [{ key: "c", type: "text", value: "v" }] }
  );
  assert.deepEqual(
    ExportCollection.buildPostmanBody({ mode: "text", content: "hello" }),
    { mode: "raw", raw: "hello", options: { raw: { language: "text" } } }
  );

  const ue = ExportCollection.buildPostmanBody({
    mode: "urlencoded",
    urlencoded: [{ key: "u", value: "2", enabled: false, description: "enc desc" }],
  });
  assert.deepEqual(ue.urlencoded[0], {
    key: "u",
    value: "2",
    type: "text",
    disabled: true,
    description: "enc desc",
  });
});

test("buildPostmanAuth, buildPostmanEvents, countExportStats, and convertItemToPostmanV21 cover remaining branches", () => {
  assert.deepEqual(ExportCollection.buildPostmanAuth({ type: "oauth2" }), {
    type: "oauth2",
    oauth2: [],
  });

  assert.deepEqual(ExportCollection.buildPostmanEvents(null), []);
  // scripts as array + various script text formats
  const fromArray = ExportCollection.buildPostmanEvents({
    scripts: [
      { type: "beforeRequest", code: "pre();" },
      { listen: "test", exec: ["t1();", "t2();"] },
    ],
  });
  assert.equal(fromArray.length, 2);
  assert.deepEqual(fromArray[0].script.exec, ["pre();"]);
  assert.deepEqual(fromArray[1].script.exec, ["t1();", "t2();"]);

  // event array fallback + string script / string exec / script.exec string / array / fallback
  const fromEvents = ExportCollection.buildPostmanEvents({
    event: [
      { listen: "prerequest", script: "p();" },
      { listen: "test", script: { exec: "t();" } },
    ],
  });
  assert.equal(fromEvents.length, 2);
  assert.deepEqual(fromEvents[0].script.exec, ["p();"]);
  assert.deepEqual(fromEvents[1].script.exec, ["t();"]);

  const fromObjVariants = ExportCollection.buildPostmanEvents({
    scripts: {
      beforeRequest: ["l1", "l2"],
      afterResponse: { exec: "e1" },
    },
  });
  assert.deepEqual(fromObjVariants[0].script.exec, ["l1", "l2"]);
  assert.deepEqual(fromObjVariants[1].script.exec, ["e1"]);

  assert.deepEqual(
    ExportCollection.buildPostmanEvents({ scripts: { beforeRequest: { unknown: 1 } } }),
    []
  );

  // countExportStats with empty/invalid items
  assert.deepEqual(ExportCollection.countExportStats(null), { requests: 0, folders: 0 });
  assert.deepEqual(ExportCollection.countExportStats([{}]), { requests: 0, folders: 0 });

  // convertItemToPostmanV21 with null and folder with events
  assert.equal(ExportCollection.convertItemToPostmanV21(null), null);
  const folder = ExportCollection.convertItemToPostmanV21({
    $kind: "folder",
    name: "F",
    items: [],
    scripts: { beforeRequest: "f();" },
  });
  assert.equal(folder.event.length, 1);
});
