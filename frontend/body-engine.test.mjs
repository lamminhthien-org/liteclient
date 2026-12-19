import test from "node:test";
import assert from "node:assert/strict";
import bodyEngine from "./body-engine.js";

const {
  createEmptyBodyState,
  highlightVarsInText,
  highlightJsonHtml,
  parseQueryParamsFromUrl,
  buildUrlWithQueryParams,
  parsePostmanBody,
  buildRequestBodyPayload,
} = bodyEngine;

test("highlightJsonHtml colorizes keys, strings, numbers, booleans, null, and punctuation safely", () => {
  const input = '{"name": "<Ada>", "age": 36, "active": true, "meta": null}';
  const html = highlightJsonHtml(input);

  assert.match(html, /<span class="json-key">&quot;name&quot;<\/span>/);
  assert.match(html, /<span class="json-string">&quot;&lt;Ada&gt;&quot;<\/span>/);
  assert.match(html, /<span class="json-number">36<\/span>/);
  assert.match(html, /<span class="json-bool">true<\/span>/);
  assert.match(html, /<span class="json-null">null<\/span>/);
  assert.match(html, /<span class="json-punc">\{<\/span>/);
});

test("parsePostmanBody handles Postman V2.1 and V3 formats for all 6 body modes", () => {
  // none
  assert.equal(parsePostmanBody(null).mode, "none");
  assert.equal(parsePostmanBody({ mode: "none" }).mode, "none");

  // raw JSON (V2.1)
  const rawV2 = parsePostmanBody({
    mode: "raw",
    raw: '{"ok":true}',
    options: { raw: { language: "json" } },
  });
  assert.equal(rawV2.mode, "raw");
  assert.equal(rawV2.rawFormat, "json");
  assert.equal(rawV2.raw, '{"ok":true}');

  // raw JSON (V3)
  const rawV3 = parsePostmanBody({ type: "json", content: '{"hello":"world"}' });
  assert.equal(rawV3.mode, "raw");
  assert.equal(rawV3.rawFormat, "json");
  assert.equal(rawV3.raw, '{"hello":"world"}');

  // form-data
  const fd = parsePostmanBody({
    mode: "formdata",
    formdata: [
      { key: "user", value: "ada", type: "text" },
      { key: "avatar", type: "file" },
    ],
  });
  assert.equal(fd.mode, "form-data");
  assert.equal(fd.formData.length, 2);
  assert.equal(fd.formData[1].type, "file");

  // x-www-form-urlencoded
  const ue = parsePostmanBody({
    mode: "urlencoded",
    urlencoded: [{ key: "grant_type", value: "client_credentials" }],
  });
  assert.equal(ue.mode, "x-www-form-urlencoded");
  assert.equal(ue.urlencoded[0].key, "grant_type");

  // binary
  assert.equal(parsePostmanBody({ mode: "file" }).mode, "binary");

  // graphql
  const gql = parsePostmanBody({
    mode: "graphql",
    graphql: { query: "query { ping }", variables: '{"id":1}' },
  });
  assert.equal(gql.mode, "graphql");
  assert.equal(gql.graphql.query, "query { ping }");
  assert.equal(gql.graphql.variables, '{"id":1}');
});

test("buildRequestBodyPayload encodes none, raw, urlencoded, form-data, binary, and graphql", () => {
  const interp = (s, vars) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? "");

  // none
  const noneRes = buildRequestBodyPayload(createEmptyBodyState(), {}, interp);
  assert.equal(noneRes.hasBody, false);
  assert.equal(noneRes.bodyBase64, null);

  // raw JSON
  const rawRes = buildRequestBodyPayload(
    { mode: "raw", rawFormat: "json", raw: '{"user":"{{u}}"}' },
    { u: "ada" },
    interp
  );
  assert.equal(rawRes.hasBody, true);
  assert.equal(rawRes.defaultContentType, "application/json");
  assert.equal(Buffer.from(rawRes.bodyBase64, "base64").toString("utf8"), '{"user":"ada"}');

  // x-www-form-urlencoded
  const ueRes = buildRequestBodyPayload(
    {
      mode: "x-www-form-urlencoded",
      urlencoded: [
        { enabled: true, key: "a", value: "1 2" },
        { enabled: false, key: "skip", value: "x" },
      ],
    },
    {},
    interp
  );
  assert.equal(ueRes.hasBody, true);
  assert.equal(ueRes.defaultContentType, "application/x-www-form-urlencoded");
  assert.equal(Buffer.from(ueRes.bodyBase64, "base64").toString("utf8"), "a=1+2");

  // form-data (text + binary file)
  const fdRes = buildRequestBodyPayload(
    {
      mode: "form-data",
      formData: [
        { enabled: true, key: "title", type: "text", value: "hello" },
        {
          enabled: true,
          key: "bin",
          type: "file",
          file: {
            name: "test.bin",
            type: "application/octet-stream",
            bytes: new Uint8Array([0x00, 0xff, 0x41]),
          },
        },
      ],
    },
    {},
    interp
  );
  assert.equal(fdRes.hasBody, true);
  assert.match(fdRes.defaultContentType, /^multipart\/form-data; boundary=/);
  const fdBuf = Buffer.from(fdRes.bodyBase64, "base64");
  assert.ok(fdBuf.includes(Buffer.from('name="title"')));
  assert.ok(fdBuf.includes(Buffer.from('filename="test.bin"')));
  assert.ok(fdBuf.includes(Buffer.from([0x00, 0xff, 0x41])));

  // binary
  const binRes = buildRequestBodyPayload(
    {
      mode: "binary",
      binary: { name: "a.png", type: "image/png", bytes: new Uint8Array([1, 2, 3, 4]) },
    },
    {},
    interp
  );
  assert.equal(binRes.hasBody, true);
  assert.equal(binRes.defaultContentType, "image/png");
  assert.deepEqual(Array.from(Buffer.from(binRes.bodyBase64, "base64")), [1, 2, 3, 4]);

  // graphql
  const gqlRes = buildRequestBodyPayload(
    {
      mode: "graphql",
      graphql: { query: "query { user(id: $id) { name } }", variables: '{"id": 42}' },
    },
    {},
    interp
  );
  assert.equal(gqlRes.hasBody, true);
  assert.equal(gqlRes.defaultContentType, "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(gqlRes.bodyBase64, "base64").toString("utf8")), {
    query: "query { user(id: $id) { name } }",
    variables: { id: 42 },
  });
});

test("highlightVarsInText highlights resolved and unresolved {{variables}} safely", () => {
  const html = highlightVarsInText("<tag>{{HOST}}/items/{{MISSING}}</tag>", {
    HOST: { value: "https://api.example.com", scope: "environment" },
  });

  assert.match(html, /&lt;tag&gt;/);
  assert.match(
    html,
    /<span class="url-var-token resolved" data-var="HOST">\{\{HOST\}\}<\/span>/
  );
  assert.match(
    html,
    /<span class="url-var-token unresolved" data-var="MISSING">\{\{MISSING\}\}<\/span>/
  );
});

test("highlightJsonHtml highlights {{variables}} inside JSON strings and unquoted values", () => {
  const input = '{"filters": {"correlationId": "{{CORRELATION_ID}}", "limit": {{LIMIT}}}}';
  const html = highlightJsonHtml(input, {
    LIMIT: { value: "50", scope: "collection" },
  });

  assert.match(
    html,
    /<span class="url-var-token unresolved" data-var="CORRELATION_ID">\{\{CORRELATION_ID\}\}<\/span>/
  );
  assert.match(
    html,
    /<span class="url-var-token resolved" data-var="LIMIT">\{\{LIMIT\}\}<\/span>/
  );
});

test("parseQueryParamsFromUrl and buildUrlWithQueryParams preserve {{variables}}, disabled rows, and hash", () => {
  const url = "{{HOST}}/api/v1/items?correlationId={{CORRELATION_ID}}&page=2#top";
  const parsed = parseQueryParamsFromUrl(url);
  assert.deepEqual(parsed, [
    { enabled: true, key: "correlationId", value: "{{CORRELATION_ID}}" },
    { enabled: true, key: "page", value: "2" },
  ]);

  const rebuilt = buildUrlWithQueryParams(url, [
    { enabled: true, key: "correlationId", value: "{{CORRELATION_ID}}" },
    { enabled: false, key: "page", value: "2" },
    { enabled: true, key: "active", value: "true" },
  ]);
  assert.equal(rebuilt, "{{HOST}}/api/v1/items?correlationId={{CORRELATION_ID}}&active=true#top");

  const cleared = buildUrlWithQueryParams(url, [
    { enabled: false, key: "page", value: "2" },
  ]);
  assert.equal(cleared, "{{HOST}}/api/v1/items#top");
});
