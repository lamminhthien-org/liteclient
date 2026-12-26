import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const engine = require("./code-snippet-engine.js");

test("getLanguages returns all supported Postman code snippet targets", () => {
  const langs = engine.getLanguages();
  assert.ok(langs.length >= 20);
  const ids = langs.map((l) => l.id);
  for (const expected of [
    "c-libcurl",
    "csharp-httpclient",
    "csharp-restsharp",
    "curl",
    "dart-dio",
    "dart-http",
    "go-native",
    "http",
    "java-okhttp",
    "java-unirest",
    "javascript-fetch",
    "nodejs-axios",
    "python-requests",
    "rust-reqwest",
  ]) {
    assert.ok(ids.includes(expected), `missing ${expected}`);
  }
});

test("generateCodeSnippet produces accurate cURL for GET and POST with headers and JSON body", () => {
  const getOut = engine.generateCodeSnippet("curl", {
    method: "GET",
    url: "{{baseUrl}}/users",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
  });
  assert.match(getOut, /curl --location '{{baseUrl}}\/users'/);
  assert.match(getOut, /--header 'Accept: application\/json'/);

  const postOut = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://api.example.com/users",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
      { key: "X-Disabled", value: "skip", enabled: false },
    ],
    bodyMode: "raw",
    body: '{"name":"Ada"}',
  });
  assert.match(postOut, /--request POST/);
  assert.match(postOut, /--header 'Content-Type: application\/json'/);
  assert.doesNotMatch(postOut, /X-Disabled/);
  assert.match(postOut, /--data '\{"name":"Ada"\}'/);
});

test("generateCodeSnippet supports formdata and urlencoded in cURL and fetch", () => {
  const formCurl = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://api.example.com/upload",
    bodyMode: "formdata",
    formFields: [
      { key: "title", value: "Report", type: "text", enabled: true },
      { key: "file", value: "/tmp/a.pdf", type: "file", enabled: true },
    ],
  });
  assert.match(formCurl, /--form 'title="Report"'/);
  assert.match(formCurl, /--form 'file=@"\/tmp\/a\.pdf"'/);

  const urlFetch = engine.generateCodeSnippet("javascript-fetch", {
    method: "POST",
    url: "https://api.example.com/login",
    bodyMode: "urlencoded",
    urlencodedFields: [{ key: "user", value: "ada", enabled: true }],
  });
  assert.match(urlFetch, /new URLSearchParams\(\)/);
  assert.match(urlFetch, /urlencoded\.append\("user", "ada"\)/);
});

test("every registered language generates non-empty output without throwing", () => {
  const req = {
    method: "POST",
    url: "https://api.example.com/v1/items?limit=10",
    headers: {
      Authorization: "Bearer tok_123",
      "Content-Type": "application/json",
    },
    bodyMode: "raw",
    body: '{"hello":"world"}',
  };
  for (const lang of engine.getLanguages()) {
    const out = engine.generateCodeSnippet(lang.id, req);
    assert.equal(typeof out, "string");
    assert.ok(out.length > 10, `empty output for ${lang.id}`);
    assert.ok(out.includes("api.example.com"), `missing host for ${lang.id}`);
  }
});

test("highlightSnippetHtml escapes HTML and highlights strings and flags", () => {
  const html = engine.highlightSnippetHtml(`curl --location '<script>alert(1)</script>'`, "curl");
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /cs-tok-flag/);
  assert.match(html, /cs-tok-str/);
});

test("every language handles GET without body/headers, http:// with port, and custom options", () => {
  const getReq = {
    method: "GET",
    url: "http://localhost:8080/v1/health?ok=1",
    headers: {},
  };
  const opts = { followRedirects: false, indentType: "tab", multiline: false, trimBody: true };
  for (const lang of engine.getLanguages()) {
    const out = engine.generateCodeSnippet(lang.id, getReq, opts);
    assert.equal(typeof out, "string");
    assert.ok(out.length > 5, `empty GET output for ${lang.id}`);
  }
});

test("generateCodeSnippet covers fallback languages, URL edge cases, body modes, and headers", () => {
  // Unknown language falls back to curl
  assert.equal(engine.getLanguageById("nonexistent").id, "curl");
  const fallback = engine.generateCodeSnippet("nonexistent", { method: "GET", url: "https://example.com" });
  assert.match(fallback, /^curl --location 'https:\/\/example\.com'$/);

  // cURL with urlencoded, default file path in formdata, and empty headers/fields filtering
  const urlEncCurl = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://example.com/form",
    headers: [{ key: "  ", value: "ignored" }, { key: "X-A", value: "1" }],
    bodyMode: "urlencoded",
    urlencodedFields: [{ key: "a", value: "b", enabled: true }],
  });
  assert.match(urlEncCurl, /--data-urlencode 'a=b'/);

  const emptyFormCurl = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://example.com/form",
    bodyMode: "formdata",
    formFields: [{ key: "", value: "x", enabled: true }],
  });
  assert.doesNotMatch(emptyFormCurl, /--form/);

  const emptyUrlEncCurl = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://example.com/form",
    bodyMode: "urlencoded",
    urlencodedFields: [{ key: "x", value: "1", enabled: false }],
  });
  assert.doesNotMatch(emptyUrlEncCurl, /--data-urlencode/);

  const defaultFileCurl = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://example.com/up",
    bodyMode: "formdata",
    formFields: [{ key: "doc", type: "file", value: "" }],
  });
  assert.match(defaultFileCurl, /@\"\/path\/to\/file\"/);

  // Implicit raw body when bodyMode is "none" but body string is provided, with trimBody
  const implicitRaw = engine.generateCodeSnippet(
    "curl",
    { method: "POST", url: "https://example.com", headers: { "": "skip", "X-Test": "1" }, bodyMode: "none", body: "  hi  " },
    { trimBody: true }
  );
  assert.match(implicitRaw, /--data 'hi'/);

  // POST with no body exercises empty-body fallback for body-capable methods
  const postNoBody = engine.generateCodeSnippet("curl", {
    method: "POST",
    url: "https://example.com/empty",
  });
  assert.doesNotMatch(postNoBody, /--data/);

  // HTTP snippet skips duplicate Host, preserves explicit Content-Length, and handles invalid-port template URL
  const httpOut = engine.generateCodeSnippet("http", {
    method: "POST",
    url: "http://{{host}}:{{port}}/items",
    headers: { Host: "override.local", "Content-Length": "5" },
    bodyMode: "raw",
    body: "hello",
  });
  assert.match(httpOut, /Host: \{\{host\}\}:\{\{port\}\}/);
  assert.match(httpOut, /Content-Length: 5/);

  // parseUrlParts fallback when URL has no scheme
  const noSchemeHttp = engine.generateCodeSnippet("http", {
    method: "GET",
    url: "{{baseUrl}}/items",
  });
  assert.match(noSchemeHttp, /Host: \{\{baseUrl\}\}\/items/);

  // javascript-fetch: formdata, invalid JSON body, and plain text body
  const fetchForm = engine.generateCodeSnippet("javascript-fetch", {
    method: "POST",
    url: "https://example.com/up",
    bodyMode: "formdata",
    formFields: [{ key: "f", value: "v" }],
  });
  assert.match(fetchForm, /new FormData\(\)/);

  const fetchBadJson = engine.generateCodeSnippet("javascript-fetch", {
    method: "POST",
    url: "https://example.com",
    headers: { "Content-Type": "application/json" },
    bodyMode: "raw",
    body: "{not-json",
  });
  assert.match(fetchBadJson, /const raw = "\{not-json";/);

  const fetchPlain = engine.generateCodeSnippet("javascript-fetch", {
    method: "POST",
    url: "https://example.com",
    bodyMode: "raw",
    body: "plain text",
  });
  assert.match(fetchPlain, /const raw = "plain text";/);

  // nodejs-axios: invalid JSON and plain text body
  const axiosBadJson = engine.generateCodeSnippet("nodejs-axios", {
    method: "POST",
    url: "https://example.com",
    headers: { "Content-Type": "application/json" },
    bodyMode: "raw",
    body: "{bad",
  });
  assert.match(axiosBadJson, /let data = '\{bad';/);

  const axiosPlain = engine.generateCodeSnippet("nodejs-axios", {
    method: "POST",
    url: "https://example.com",
    bodyMode: "raw",
    body: "plain",
  });
  assert.match(axiosPlain, /let data = 'plain';/);
});

test("highlightSnippetHtml covers empty input, comments, numbers, keywords, and rust # handling", () => {
  assert.equal(engine.highlightSnippetHtml("", "curl"), "");
  const jsHtml = engine.highlightSnippetHtml("// comment\nconst n = 42.5; // end\ntail", "javascript-fetch");
  assert.match(jsHtml, /cs-tok-comment/);
  assert.match(jsHtml, /cs-tok-kw">const<\/span>/);
  assert.match(jsHtml, /cs-tok-num">42\.5<\/span>/);
  assert.match(jsHtml, /tail$/);

  const rustHtml = engine.highlightSnippetHtml("#[tokio::main]\nfn main() {}", "rust-reqwest");
  assert.doesNotMatch(rustHtml, /cs-tok-comment/);
});

test("browser global export attaches PostmanCodeSnippetEngine to globalThis", () => {
  const filePath = fileURLToPath(new URL("./code-snippet-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { URL, Object, Array, String, Number, Math, JSON, encodeURIComponent };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.PostmanCodeSnippetEngine);
  assert.ok(sandbox.PostmanCodeSnippetEngine.getLanguages().length >= 20);
});
