import test from "node:test";
import assert from "node:assert/strict";
import docsEngine from "./docs-engine.js";

test("extractDescription handles string, Postman object, and empty values", () => {
  assert.equal(docsEngine.extractDescription("Hello **world**"), "Hello **world**");
  assert.equal(docsEngine.extractDescription({ content: "From V2.1", type: "text/markdown" }), "From V2.1");
  assert.equal(docsEngine.extractDescription({ text: "From V3" }), "From V3");
  assert.equal(docsEngine.extractDescription(null), "");
});

test("renderMarkdownHtml renders headings, lists, code, tables, links, and escapes XSS", () => {
  const md = [
    "# API Overview",
    "",
    "Use **Bearer** auth with `Authorization` header. See [docs](https://example.com).",
    "",
    "- Item 1",
    "- Item 2",
    "",
    "```json",
    '{"ok": true}',
    "```",
    "",
    "| Field | Type |",
    "| --- | --- |",
    "| id | string |",
    "",
    "<script>alert(1)</script>",
  ].join("\n");

  const html = docsEngine.renderMarkdownHtml(md);
  assert.match(html, /<h1>API Overview<\/h1>/);
  assert.match(html, /<strong>Bearer<\/strong>/);
  assert.match(html, /<code>Authorization<\/code>/);
  assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">docs<\/a>/);
  assert.match(html, /<ul><li>Item 1<\/li><li>Item 2<\/li><\/ul>/);
  assert.match(html, /<pre class="docs-code-block"><code class="lang-json">\{&quot;ok&quot;: true\}<\/code><\/pre>/);
  assert.match(html, /<table class="docs-table"><thead><tr><th>Field<\/th><th>Type<\/th><\/tr><\/thead><tbody><tr><td>id<\/td><td>string<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("generateRequestMarkdown and generateCollectionMarkdown build clean API docs", () => {
  const reqMd = docsEngine.generateRequestMarkdown({
    name: "Create User",
    method: "POST",
    url: "{{HOST}}/api/v1/users",
    description: "Creates a new user account.",
    authSummary: "Bearer Token",
    queryParams: [{ key: "dryRun", value: "true" }],
    headers: [{ key: "X-Trace-Id", value: "123" }],
    body: { mode: "raw", rawFormat: "json", raw: '{"name":"Ada"}' },
  });

  assert.match(reqMd, /## POST Create User/);
  assert.match(reqMd, /POST \{\{HOST\}\}\/api\/v1\/users/);
  assert.match(reqMd, /\*\*Authorization:\*\* Bearer Token/);
  assert.match(reqMd, /### Query Parameters/);
  assert.match(reqMd, /### Headers/);
  assert.match(reqMd, /### Body \(`raw`\)/);

  const colMd = docsEngine.generateCollectionMarkdown({
    name: "Users API",
    description: "User management endpoints.",
    authSummary: "Bearer Token",
    variables: { HOST: "http://localhost:3000" },
    items: [
      {
        id: "f1",
        name: "Admin",
        $kind: "folder",
        items: [
          { id: "r1", name: "List Users", method: "GET", url: "{{HOST}}/users", description: "Lists all users" },
        ],
      },
    ],
  });

  assert.match(colMd, /# Users API/);
  assert.match(colMd, /\*\*Collection Authorization:\*\* Bearer Token/);
  assert.match(colMd, /\| `\{\{HOST\}\}` \| `http:\/\/localhost:3000` \|/);
  assert.match(colMd, /## GET Admin \/ List Users/);
});
