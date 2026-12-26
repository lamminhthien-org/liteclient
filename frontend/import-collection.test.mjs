import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("parseImportCollection parses OpenAPI 3.0 YAML with servers, tags, params, JSON body, and $ref", () => {
  const openApiYaml = `
# Sample Petstore OpenAPI 3.0 spec
openapi: "3.0.3"
info:
  title: Petstore API
  description: |
    Manage pets and orders.
    Supports JSON payloads.
servers:
  - url: https://api.petstore.io/v1/
paths:
  /pets:
    get:
      tags: [Pets]
      summary: List all pets
      description: Returns a paginated list of pets
      parameters:
        - name: limit
          in: query
          schema:
            type: integer
            default: 20
        - name: X-Request-Id
          in: header
          example: req-123
      responses:
        "200":
          description: OK
    post:
      tags:
        - Pets
      operationId: createPet
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/NewPet"
  /health:
    get:
      summary: Health check
      responses:
        "200":
          description: Healthy
components:
  schemas:
    NewPet:
      type: object
      properties:
        name:
          type: string
          example: Fido
        age:
          type: integer
          default: 3
        vaccinated:
          type: boolean
`;

  const res = ImportCollection.parseImportCollection(openApiYaml);
  assert.equal(res.ok, true);
  assert.equal(res.format, "openapi-3");
  assert.deepEqual(res.stats, { folders: 1, requests: 3 });

  const col = res.collection;
  assert.equal(col.name, "Petstore API");
  assert.match(col.description, /Manage pets and orders/);
  assert.deepEqual(col.variables, [
    { key: "baseUrl", value: "https://api.petstore.io/v1", type: "string" },
  ]);

  // 1 folder ("Pets") + 1 root request ("Health check")
  assert.equal(col.items.length, 2);
  const petsFolder = col.items[0];
  assert.equal(petsFolder.$kind, "folder");
  assert.equal(petsFolder.name, "Pets");
  assert.equal(petsFolder.items.length, 2);

  const listPets = petsFolder.items[0];
  assert.equal(listPets.name, "List all pets");
  assert.equal(listPets.method, "GET");
  assert.equal(listPets.url, "{{baseUrl}}/pets");
  assert.deepEqual(listPets.queryParams, [{ key: "limit", value: "20" }]);
  assert.deepEqual(listPets.headers, [{ key: "X-Request-Id", value: "req-123" }]);

  const createPet = petsFolder.items[1];
  assert.equal(createPet.name, "createPet");
  assert.equal(createPet.method, "POST");
  assert.equal(createPet.body.mode, "raw");
  assert.deepEqual(JSON.parse(createPet.body.raw), {
    name: "Fido",
    age: 3,
    vaccinated: false,
  });

  const health = col.items[1];
  assert.equal(health.$kind, "http-request");
  assert.equal(health.name, "Health check");
  assert.equal(health.url, "{{baseUrl}}/health");
});

test("parseImportCollection parses Swagger 2.0 JSON and YAML specs", () => {
  const swaggerJson = {
    swagger: "2.0",
    info: { title: "Billing Swagger", description: "Legacy billing API" },
    schemes: ["https"],
    host: "billing.example.com",
    basePath: "/api/v2",
    paths: {
      "/invoices": {
        get: {
          tags: ["Invoices"],
          summary: "Get invoices",
          parameters: [
            { name: "status", in: "query", type: "string", default: "paid" },
            { name: "X-Tenant", in: "header", type: "string", default: "acme" },
          ],
        },
        post: {
          tags: ["Invoices"],
          summary: "Create invoice",
          parameters: [
            {
              name: "body",
              in: "body",
              schema: { $ref: "#/definitions/Invoice" },
            },
          ],
        },
      },
      "/upload": {
        post: {
          consumes: ["multipart/form-data"],
          parameters: [
            { name: "note", in: "formData", type: "string", default: "receipt" },
            { name: "file", in: "formData", type: "file" },
          ],
        },
      },
    },
    definitions: {
      Invoice: {
        type: "object",
        properties: {
          amount: { type: "number", example: 49.99 },
          currency: { type: "string", enum: ["USD", "EUR"] },
        },
      },
    },
  };

  const jsonRes = ImportCollection.parseImportCollection(JSON.stringify(swaggerJson));
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.format, "swagger-2");
  assert.deepEqual(jsonRes.stats, { folders: 1, requests: 3 });
  assert.equal(jsonRes.collection.name, "Billing Swagger");
  assert.deepEqual(jsonRes.collection.variables, [
    { key: "baseUrl", value: "https://billing.example.com/api/v2", type: "string" },
  ]);

  const invFolder = jsonRes.collection.items[0];
  assert.equal(invFolder.$kind, "folder");
  assert.equal(invFolder.name, "Invoices");
  assert.deepEqual(invFolder.items[0].queryParams, [{ key: "status", value: "paid" }]);
  assert.deepEqual(invFolder.items[0].headers, [{ key: "X-Tenant", value: "acme" }]);
  assert.deepEqual(JSON.parse(invFolder.items[1].body.raw), {
    amount: 49.99,
    currency: "USD",
  });

  const uploadReq = jsonRes.collection.items[1];
  assert.equal(uploadReq.name, "POST /upload");
  assert.equal(uploadReq.body.mode, "formdata");
  assert.deepEqual(uploadReq.body.formdata, [
    { key: "note", type: "text", value: "receipt" },
    { key: "file", type: "file", src: null },
  ]);

  // Also test Swagger 2.0 in YAML
  const swaggerYaml = `
swagger: "2.0"
info:
  title: YAML Swagger
schemes:
  - http
host: localhost:8080
basePath: /v1
paths:
  /ping:
    get:
      summary: Ping service
`;
  const yamlRes = ImportCollection.parsePostmanCollection(swaggerYaml);
  assert.equal(yamlRes.ok, true);
  assert.equal(yamlRes.format, "swagger-2");
  assert.equal(yamlRes.collection.name, "YAML Swagger");
  assert.deepEqual(yamlRes.collection.variables, [
    { key: "baseUrl", value: "http://localhost:8080/v1", type: "string" },
  ]);
  assert.equal(yamlRes.collection.items[0].url, "{{baseUrl}}/ping");
});

test("parseImportCollection parses HAR 1.2 JSON with pseudo-header filtering, queryString, and postData", () => {
  const har = {
    log: {
      version: "1.2",
      creator: { name: "Chrome", version: "120" },
      pages: [{ id: "page_1", title: "Checkout Flow" }],
      entries: [
        {
          request: {
            method: "GET",
            url: "https://shop.example.com/api/cart?currency=USD",
            headers: [
              { name: ":authority", value: "shop.example.com" },
              { name: ":method", value: "GET" },
              { name: ":path", value: "/api/cart?currency=USD" },
              { name: ":scheme", value: "https" },
              { name: "Accept", value: "application/json" },
            ],
            queryString: [{ name: "currency", value: "USD" }],
          },
        },
        {
          request: {
            method: "POST",
            url: "https://shop.example.com/api/checkout",
            headers: [{ name: "Content-Type", value: "application/json" }],
            queryString: [],
            postData: {
              mimeType: "application/json",
              text: '{"cartId":"c-99"}',
            },
          },
        },
        {
          request: {
            method: "POST",
            url: "https://shop.example.com/api/login",
            headers: [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
            queryString: [],
            postData: {
              mimeType: "application/x-www-form-urlencoded",
              params: [
                { name: "user", value: "alice" },
                { name: "pass", value: "secret" },
              ],
            },
          },
        },
      ],
    },
  };

  const res = ImportCollection.parseImportCollection(JSON.stringify(har));
  assert.equal(res.ok, true);
  assert.equal(res.format, "har");
  assert.deepEqual(res.stats, { folders: 0, requests: 3 });
  assert.equal(res.collection.name, "Checkout Flow");

  const [cart, checkout, login] = res.collection.items;
  assert.equal(cart.name, "GET /api/cart");
  assert.deepEqual(cart.headers, [{ key: "Accept", value: "application/json" }]);
  assert.deepEqual(cart.queryParams, [{ key: "currency", value: "USD" }]);
  assert.equal(cart.body, null);

  assert.equal(checkout.name, "POST /api/checkout");
  assert.deepEqual(checkout.body, {
    mode: "raw",
    raw: '{"cartId":"c-99"}',
    options: { raw: { language: "json" } },
  });

  assert.equal(login.name, "POST /api/login");
  assert.deepEqual(login.body, {
    mode: "urlencoded",
    urlencoded: [
      { key: "user", value: "alice" },
      { key: "pass", value: "secret" },
    ],
  });
});


test("UMD browser global export attaches ImportCollection to root", () => {
  const filePath = fileURLToPath(new URL("./import-collection.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: filePath });
  assert.equal(typeof sandbox.ImportCollection.parsePostmanCollection, "function");
  const cjsSandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(code, cjsSandbox, { filename: filePath });
  assert.equal(typeof cjsSandbox.module.exports.parsePostmanCollection, "function");
});

test("parsePostmanCollection covers URL objects without raw, headers/query/vars maps, all body modes, and script formats", () => {
  const col = {
    info: {
      name: "Edge Postman",
      description: { invalid: true },
    },
    variable: { v1: "one" },
    scripts: [
      { type: "beforeRequest", code: "colPre();" },
      { listen: "test", script: "colPost();" },
    ],
    item: [
      null,
      { ignored: true },
      {
        name: "Structured URL & Bodies",
        request: {
          method: "POST",
          url: {
            protocol: "https",
            host: ["api", "example", "com"],
            port: "8443",
            path: ["v1", "items"],
            query: [{ key: "a", value: "1", description: "qdesc" }],
            hash: "top",
          },
          header: { "X-Map": "val", "X-Obj": { n: 1 } },
          body: "plain string body",
        },
        scripts: {
          beforeRequest: ["p1();", "p2();"],
          afterResponse: { exec: ["t1();", "t2();"] },
        },
      },
      {
        name: "URL no query + hash + map queryParams + non-object headers",
        $kind: "http-request",
        method: "GET",
        url: { protocol: "http", host: "localhost", path: "ping", hash: "h" },
        headers: 123,
        queryParams: { k: "v" },
        body: { mode: "none" },
        scripts: {
          beforeRequest: { exec: "singleExec();" },
          afterResponse: { script: { exec: "nestedExec();" } },
        },
      },
      {
        name: "Script alias keys + script.exec array",
        $kind: "http-request",
        method: "GET",
        url: "/scripts-alias",
        scripts: {
          before_request: { script: { exec: ["aliasPre();"] } },
          after_response: "aliasPost();",
        },
      },
      {
        name: "Non-string URL + formdata/urlencoded/graphql/file/raw variants",
        $kind: "http-request",
        method: "POST",
        url: 42,
        headers: [{ key: "H", value: "1", description: "hdesc" }],
        queryParams: 42,
        body: {
          mode: "form-data",
          content: [
            { key: "t", value: "v", disabled: true, description: "fdesc" },
            { key: "f", type: "file", file: { name: "a.bin" } },
          ],
        },
        scripts: { beforeRequest: { unknown: 1 } },
      },
      {
        name: "Urlencoded content + disabled + desc",
        $kind: "http-request",
        method: "POST",
        url: "/u",
        body: {
          mode: "x-www-form-urlencoded",
          content: [{ key: "k", value: "v", enabled: false, description: "udesc" }],
        },
      },
      {
        name: "GraphQL object vars + file binary + empty raw + non-obj body",
        $kind: "http-request",
        method: "POST",
        url: "/gql",
        body: { mode: "graphql", graphql: { query: "{ a }", variables: { x: 1 } } },
      },
      {
        name: "Binary file body",
        $kind: "http-request",
        method: "PUT",
        url: "/bin",
        body: { mode: "binary", binary: { name: "doc.pdf" } },
      },
      {
        name: "Raw content + empty raw + number body",
        $kind: "http-request",
        method: "POST",
        url: "/raw",
        body: { mode: "text", content: "hello" },
      },
      {
        name: "Empty raw returns null",
        $kind: "http-request",
        method: "POST",
        url: "/empty",
        body: { mode: "text", content: "" },
      },
      {
        name: "Number body returns null",
        $kind: "http-request",
        method: "POST",
        url: "/num",
        body: 99,
      },
    ],
  };

  const res = ImportCollection.parsePostmanCollection(col);
  assert.equal(res.ok, true);
  assert.equal(res.collection.variables[0].key, "v1");
  assert.deepEqual(res.collection.scripts, {
    beforeRequest: "colPre();",
    afterResponse: "colPost();",
  });
  assert.equal(res.collection.items[0].url, "https://api.example.com:8443/v1/items?a=1#top");
  assert.deepEqual(res.collection.items[0].body, { mode: "raw", raw: "plain string body" });
  assert.equal(res.collection.items[1].url, "http://localhost/ping#h");
  assert.equal(res.collection.items[1].body, null);
  assert.equal(res.collection.items[2].url, "/scripts-alias");
  assert.deepEqual(res.collection.items[2].scripts, {
    beforeRequest: "aliasPre();",
    afterResponse: "aliasPost();",
  });
  assert.equal(res.collection.items[3].url, "");
  assert.equal(res.collection.items[3].body.formdata[0].disabled, true);
  assert.equal(res.collection.items[3].body.formdata[0].description, "fdesc");
  assert.equal(res.collection.items[4].body.urlencoded[0].disabled, true);
  assert.equal(res.collection.items[4].body.urlencoded[0].description, "udesc");
  assert.equal(res.collection.items[5].body.graphql.variables, '{\n  "x": 1\n}');
  assert.deepEqual(res.collection.items[6].body, { mode: "file", file: { src: "doc.pdf" } });
  assert.deepEqual(res.collection.items[7].body, { mode: "raw", raw: "hello" });
  assert.equal(res.collection.items[8].body, null);
  assert.equal(res.collection.items[9].body, null);

  // Non-object variable input & array with description
  const varRes = ImportCollection.parsePostmanCollection({
    info: { name: "Vars" },
    variable: [{ key: "k", value: "v", description: "vdesc" }],
    item: [],
  });
  assert.equal(varRes.collection.variables[0].description, "vdesc");
  const badVarRes = ImportCollection.parsePostmanCollection({
    info: { name: "Vars2" },
    variable: 42,
    item: [],
  });
  assert.deepEqual(badVarRes.collection.variables, []);
});

test("parseYaml covers comments, quotes, escapes, flow collections, multiline blocks, sequences, mappings, and errors", () => {
  assert.throws(() => ImportCollection.parseYaml(123), /must be a string/);
  assert.equal(ImportCollection.parseYaml("   \n# only comment\n---\n..."), null);
  assert.equal(ImportCollection.parseYaml("just-a-scalar"), "just-a-scalar");

  const doc = ImportCollection.parseYaml(`
# Comment
nullVal: ~
boolTrue: True
boolFalse: FALSE
floatVal: 3.14
sciVal: 1e3
singleQuoted: 'it''s # not a comment'
doubleQuoted: "a \\"quote\\" and # hash"
"esc\\"key": 1
'sq''key': 2
[bracketKey]: 3
badJsonEscape: "\\x"
emptyFlowArr: []
emptyFlowObj: {}
flowArr: ['a''b', "c\\"d", [1, 2], {k: "v:1", empty: }]
flowObj: {"quoted:key": 'val', nested: [1, {a: true}]}
folded: >-
  first line
  second line

  third paragraph

kept: |+
  line A

emptyKey:
seqAtSameIndent:
- item1
-
  nestedInEmptyDash: 1
-
- |
  multi in seq
- inlineKey:
    sub: 2
  siblingEmpty:
  siblingSeq:
  - s1
  siblingMulti: >
    folded sibling
- inlineNull:
- inlineMulti: |-
    stripped
- k1: v1
  notAMappingLine
`);

  assert.equal(doc.nullVal, null);
  assert.equal(doc.boolTrue, true);
  assert.equal(doc.boolFalse, false);
  assert.equal(doc.floatVal, 3.14);
  assert.equal(doc.sciVal, 1000);
  assert.equal(doc.singleQuoted, "it's # not a comment");
  assert.equal(doc.doubleQuoted, 'a "quote" and # hash');
  assert.equal(doc['esc"key'], 1);
  assert.equal(doc["sq'key"], 2);
  assert.equal(doc["[bracketKey]"], 3);
  assert.equal(doc.badJsonEscape, "\\x");
  assert.deepEqual(doc.emptyFlowArr, []);
  assert.deepEqual(doc.emptyFlowObj, {});
  assert.equal(doc.flowArr[0], "a'b");
  assert.equal(doc.flowArr[1], 'c"d');
  assert.deepEqual(doc.flowArr[2], [1, 2]);
  assert.deepEqual(doc.flowArr[3], { k: "v:1", empty: null });
  assert.equal(doc.flowObj["quoted:key"], "val");
  assert.equal(doc.folded, "first line second line\n\nthird paragraph");
  assert.ok(doc.kept.includes("line A"));
  assert.equal(doc.emptyKey, null);
  assert.equal(doc.seqAtSameIndent[0], "item1");
  assert.deepEqual(doc.seqAtSameIndent[1], { nestedInEmptyDash: 1 });
  assert.equal(doc.seqAtSameIndent[2], null);
  assert.equal(doc.seqAtSameIndent[3], "multi in seq\n");
  assert.deepEqual(doc.seqAtSameIndent[4].inlineKey, { sub: 2 });
  assert.equal(doc.seqAtSameIndent[4].siblingEmpty, null);
  assert.deepEqual(doc.seqAtSameIndent[4].siblingSeq, ["s1"]);
  assert.equal(doc.seqAtSameIndent[4].siblingMulti, "folded sibling\n");
  assert.deepEqual(doc.seqAtSameIndent[5], { inlineNull: null });
  assert.deepEqual(doc.seqAtSameIndent[6], { inlineMulti: "stripped" });

  // Flow & scalar syntax errors
  assert.throws(() => ImportCollection.parseYaml('a: "unclosed'), /Unclosed double-quoted/);
  assert.throws(() => ImportCollection.parseYaml("a: 'unclosed"), /Unclosed single-quoted/);
  assert.throws(() => ImportCollection.parseYaml("a: [1, 2"), /Unclosed flow sequence/);
  assert.throws(() => ImportCollection.parseYaml("a: {k: 1"), /Unclosed flow mapping/);
  assert.throws(() => ImportCollection.parseYaml("a: {invalidEntry}"), /Invalid flow mapping/);
  assert.throws(() => ImportCollection.parseYaml("a: [1, ]]]"), /Unexpected closing bracket/);
  assert.throws(() => ImportCollection.parseYaml('a: ["unclosed]'), /Unclosed quote or bracket/);
});

test("OpenAPI 3, Swagger 2, HAR 1.2, and mergeImportedCollection cover remaining branches", () => {
  // OpenAPI 3 with $ref edge cases, allOf/oneOf/anyOf/array/string formats, examples, urlencoded/multipart/plain bodies
  const openApi = {
    openapi: "3.0.3",
    info: { title: "Complex OpenAPI" },
    paths: {
      "/complex": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                examples: {
                  ex1: { $ref: "#/components/examples/SampleEx" },
                },
              },
            },
          },
        },
        put: {
          requestBody: {
            content: {
              "application/x-www-form-urlencoded": {
                schema: {
                  type: "object",
                  properties: {
                    email: { type: "string", format: "email" },
                    date: { type: "string", format: "date" },
                    dt: { type: "string", format: "date-time" },
                    id: { type: "string", format: "uuid" },
                    list: { type: "array", items: { type: "string" } },
                    combined: {
                      allOf: [
                        { type: "object", properties: { a: { oneOf: [{ type: "integer" }] } } },
                        { type: "object", properties: { b: { anyOf: [{ type: "boolean" }] } } },
                      ],
                    },
                    unknown: {},
                    extRef: { $ref: "external.yaml#/Foo" },
                    badRef: { $ref: "#/components/schemas/DoesNotExist" },
                    deep: { $ref: "#/components/schemas/DeepLoop" },
                  },
                },
              },
            },
          },
        },
        patch: {
          requestBody: {
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  properties: {
                    file: { type: "string", format: "binary" },
                    note: { type: "string" },
                  },
                },
              },
            },
          },
        },
        delete: {
          requestBody: {
            content: {
              "text/plain": { example: "raw-delete-body" },
            },
          },
        },
      },
      "/empty-media": {
        post: {
          requestBody: {
            content: { "text/plain": {} },
          },
        },
      },
    },
    components: {
      examples: {
        SampleEx: { value: { hello: "world" } },
      },
      schemas: {
        DeepLoop: {
          type: "object",
          properties: {
            next: { $ref: "#/components/schemas/DeepLoop" },
          },
        },
      },
    },
  };

  const oaRes = ImportCollection.parseImportCollection(openApi);
  assert.equal(oaRes.ok, true);
  assert.equal(oaRes.collection.items[0].body.mode, "raw");
  assert.deepEqual(JSON.parse(oaRes.collection.items[0].body.raw), { hello: "world" });
  assert.equal(oaRes.collection.items[1].body.mode, "urlencoded");
  assert.equal(oaRes.collection.items[2].body.mode, "formdata");
  assert.equal(oaRes.collection.items[2].body.formdata[0].type, "file");
  assert.equal(oaRes.collection.items[3].body.raw, "raw-delete-body");
  assert.equal(oaRes.collection.items[4].body, null);

  // Swagger 2 with urlencoded formData (non-multipart)
  const swRes = ImportCollection.parseImportCollection({
    swagger: "2.0",
    info: { title: "Form Swagger" },
    paths: {
      "/submit": {
        post: {
          parameters: [{ name: "field", in: "formData", type: "string", default: "val" }],
        },
      },
    },
  });
  assert.equal(swRes.ok, true);
  assert.equal(swRes.collection.items[0].body.mode, "urlencoded");
  assert.deepEqual(swRes.collection.items[0].body.urlencoded, [{ key: "field", value: "val" }]);

  // HAR with invalid URL, multipart formdata (file + text), non-JSON raw text, and null entry
  const harRes = ImportCollection.parseImportCollection({
    log: {
      entries: [
        null,
        {
          request: {
            method: "POST",
            url: "not-a-valid-url",
            postData: {
              mimeType: "multipart/form-data",
              params: [
                { name: "f", fileName: "a.png" },
                { name: "t", value: "hello" },
              ],
            },
          },
        },
        {
          request: {
            method: "POST",
            url: "https://example.com/plain",
            postData: { mimeType: "text/plain", text: "plain body" },
          },
        },
      ],
    },
  });
  assert.equal(harRes.ok, true);
  assert.equal(harRes.collection.items[0].name, "POST not-a-valid-url");
  assert.equal(harRes.collection.items[0].body.mode, "formdata");
  assert.equal(harRes.collection.items[0].body.formdata[0].type, "file");
  assert.equal(harRes.collection.items[1].body.raw, "plain body");

  // mergeImportedCollection with null localData, Date in collection, and overwrite by id
  const withDate = {
    id: "col-id-1",
    name: "Dated",
    createdAt: new Date("2025-02-02T00:00:00Z"),
    items: [],
  };
  const m1 = ImportCollection.mergeImportedCollection(null, withDate, "create");
  assert.equal(m1.action, "created");
  assert.ok(m1.collection.createdAt instanceof Date);

  const m2 = ImportCollection.mergeImportedCollection(
    { collections: "not-an-array" },
    withDate,
    "create"
  );
  assert.equal(m2.localData.collections.length, 1);

  const m3 = ImportCollection.mergeImportedCollection(
    m1.localData,
    { id: "col-id-1", name: "Renamed", items: [] },
    "overwrite"
  );
  assert.equal(m3.action, "overwritten");
  assert.equal(m3.collection.name, "Renamed");
});
