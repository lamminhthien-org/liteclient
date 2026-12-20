import test from "node:test";
import assert from "node:assert/strict";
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
