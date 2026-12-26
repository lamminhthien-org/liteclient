import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("highlightVarsInText, highlightJsonHtml, and query helpers handle edge cases", () => {
  // Empty inputs & trailing text / newline
  assert.equal(highlightVarsInText(""), "");
  assert.equal(highlightVarsInText("{{A}} tail", null), '<span class="url-var-token unresolved" data-var="A">{{A}}</span> tail');
  assert.equal(highlightJsonHtml(""), "");
  const jsonEdge = highlightJsonHtml('{"ok": false}\n   ', { A: { value: "1" } });
  assert.match(jsonEdge, /<span class="json-bool">false<\/span>/);
  const trailingNl = highlightJsonHtml('{"a": 1}\n');
  assert.ok(trailingNl.endsWith(" "));

  // parseQueryParamsFromUrl edge cases: no ?, empty ?, malformed %, key-only param
  assert.deepEqual(parseQueryParamsFromUrl("https://example.com/path"), []);
  assert.deepEqual(parseQueryParamsFromUrl("https://example.com/path?"), []);
  assert.deepEqual(parseQueryParamsFromUrl("https://example.com/path?flag&bad=%E0%A4%A&empty="), [
    { enabled: true, key: "flag", value: "" },
    { enabled: true, key: "bad", value: "%E0%A4%A" },
    { enabled: true, key: "empty", value: "" },
  ]);

  // buildUrlWithQueryParams with non-array, key-only, and reserved characters
  assert.equal(buildUrlWithQueryParams("https://example.com/p", null), "https://example.com/p");
  assert.equal(
    buildUrlWithQueryParams("https://example.com/p", [
      { enabled: true, key: "flag", value: "" },
      { enabled: true, key: "a&b=c#d", value: "x&y#z" },
    ]),
    "https://example.com/p?flag&a%26b%3Dc%23d=x%26y%23z"
  );
});

test("parsePostmanBody covers string bodies, content-type header detection, and fallback variants", () => {
  // String body variants
  assert.equal(parsePostmanBody("   ").mode, "none");
  assert.equal(parsePostmanBody('{"a":1}').rawFormat, "json");
  assert.equal(parsePostmanBody("[1, 2]").rawFormat, "json");
  assert.equal(parsePostmanBody("{broken json}").rawFormat, "text");
  assert.equal(parsePostmanBody("<root/>", { "Content-Type": "application/xml" }).rawFormat, "xml");
  assert.equal(parsePostmanBody("<p>hi</p>", [{ key: "Content-Type", value: "text/html" }]).rawFormat, "html");
  assert.equal(
    parsePostmanBody("console.log(1)", [
      { key: "Content-Type", value: "application/xml", disabled: true },
      { name: "Content-Type", value: "application/javascript" },
    ]).rawFormat,
    "javascript"
  );
  assert.equal(parsePostmanBody("plain", { "content-type": "text/plain" }).rawFormat, "text");
  assert.equal(parsePostmanBody("plain", { "content-type": "application/octet-stream" }).rawFormat, "text");

  // mode: "" with raw or content
  const emptyModeRaw = parsePostmanBody({ mode: "", raw: '{"x":1}' });
  assert.equal(emptyModeRaw.mode, "raw");
  assert.equal(emptyModeRaw.rawFormat, "json");

  const emptyModeContent = parsePostmanBody({ mode: "none", content: "hello" });
  assert.equal(emptyModeContent.mode, "raw");
  assert.equal(emptyModeContent.rawFormat, "text");

  // form-data & urlencoded via V3 content array and empty fallback
  const fdV3 = parsePostmanBody({ mode: "form-data", content: [{ name: "k", value: "v", disabled: true }] });
  assert.equal(fdV3.formData[0].enabled, false);
  assert.equal(fdV3.formData[0].key, "k");
  const fdEmpty = parsePostmanBody({ mode: "form-data" });
  assert.equal(fdEmpty.formData.length, 1);

  const ueV3 = parsePostmanBody({ mode: "x-www-form-urlencoded", content: [{ key: "a", value: "1" }] });
  assert.equal(ueV3.urlencoded[0].key, "a");
  const ueEmpty = parsePostmanBody({ mode: "urlencoded" });
  assert.equal(ueEmpty.urlencoded.length, 1);

  // graphql with object variables and missing variables
  const gqlObj = parsePostmanBody({ mode: "graphql", content: { query: "{ a }", variables: { x: 1 } } });
  assert.match(gqlObj.graphql.variables, /"x": 1/);
  const gqlNoVars = parsePostmanBody({ mode: "graphql" });
  assert.equal(gqlNoVars.graphql.variables, "");

  // raw with object content (JSON-stringified)
  const rawObj = parsePostmanBody({ mode: "raw", content: { a: 1 } });
  assert.equal(rawObj.rawFormat, "json");
  assert.match(rawObj.raw, /"a": 1/);
});

test("buildRequestBodyPayload covers empty/fallback cases and no-interpolateFn mode", () => {
  assert.equal(bodyEngine.uint8ArrayToBase64(new Uint8Array([])), "");
  assert.equal(bodyEngine.uint8ArrayToBase64(null), "");

  // Raw empty & unknown format without interpolateFn
  const rawEmpty = buildRequestBodyPayload({ mode: "raw", rawFormat: "unknown", raw: "" });
  assert.equal(rawEmpty.hasBody, false);
  assert.equal(rawEmpty.defaultContentType, "text/plain");

  // urlencoded empty
  const ueEmpty = buildRequestBodyPayload({
    mode: "x-www-form-urlencoded",
    urlencoded: [{ enabled: true, key: "", value: "x" }],
  });
  assert.equal(ueEmpty.hasBody, false);
  assert.equal(ueEmpty.bodyBase64, null);

  // form-data empty and file defaults
  const fdEmpty = buildRequestBodyPayload({
    mode: "form-data",
    formData: [{ enabled: false, key: "a", value: "1" }, { enabled: true, key: "", value: "2" }],
  });
  assert.equal(fdEmpty.hasBody, false);

  const fdDefaultFile = buildRequestBodyPayload({
    mode: "form-data",
    formData: [{ enabled: true, key: "f", type: "file", file: { bytes: new Uint8Array([65]) } }],
  });
  assert.equal(fdDefaultFile.hasBody, true);
  assert.ok(Buffer.from(fdDefaultFile.bodyBase64, "base64").toString("utf8").includes('filename="file"'));

  // binary empty & defaults
  assert.equal(buildRequestBodyPayload({ mode: "binary", binary: null }).hasBody, false);
  const binDefault = buildRequestBodyPayload({ mode: "binary", binary: { bytes: new Uint8Array([1]) } });
  assert.equal(binDefault.defaultContentType, "application/octet-stream");

  // graphql with no variables and with invalid JSON variables
  const gqlNoVars = buildRequestBodyPayload({ mode: "graphql", graphql: { query: "{ ping }", variables: "" } });
  assert.deepEqual(JSON.parse(Buffer.from(gqlNoVars.bodyBase64, "base64").toString("utf8")), { query: "{ ping }" });

  const gqlBadVars = buildRequestBodyPayload({ mode: "graphql", graphql: { query: "{ ping }", variables: "{bad" } });
  assert.deepEqual(JSON.parse(Buffer.from(gqlBadVars.bodyBase64, "base64").toString("utf8")), {
    query: "{ ping }",
    variables: "{bad",
  });

  // Unknown mode
  assert.equal(buildRequestBodyPayload({ mode: "mystery" }).hasBody, false);
});

test("browser global export and non-Buffer uint8ArrayToBase64 fallback", () => {
  const filePath = fileURLToPath(new URL("./body-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {
    btoa,
    TextEncoder,
    Uint8Array,
    URLSearchParams,
    RegExp,
    Array,
    Object,
    String,
    JSON,
    Date,
    decodeURIComponent,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.BodyEngine, "attaches BodyEngine to globalThis when module is absent");
  const b64 = sandbox.BodyEngine.uint8ArrayToBase64(new Uint8Array([72, 101, 108, 108, 111]));
  assert.equal(b64, "SGVsbG8=");
});
