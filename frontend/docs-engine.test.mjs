import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("extractDescription and renderMarkdownHtml cover empty input, unsafe links, blockquotes, hr, ordered lists, and inline styles", () => {
  assert.equal(docsEngine.extractDescription({}), "");
  assert.equal(docsEngine.extractDescription(123), "");

  // Empty markdown hint
  assert.match(docsEngine.renderMarkdownHtml("   "), /docs-empty-hint/);

  const md = [
    "---",
    "",
    "> Quote line 1",
    "> Quote line 2",
    "",
    "1. First",
    "2. Second",
    "",
    "```",
    "plain code",
    "```",
    "",
    "__bold__ *em1* _em2_ ~~del~~ [bad](javascript:alert(1))",
  ].join("\n");

  const html = docsEngine.renderMarkdownHtml(md);
  assert.match(html, /<hr \/>/);
  assert.match(html, /<blockquote>Quote line 1<br \/>Quote line 2<\/blockquote>/);
  assert.match(html, /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
  assert.match(html, /<pre class="docs-code-block"><code>plain code<\/code><\/pre>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>em1<\/em>/);
  assert.match(html, /<em>em2<\/em>/);
  assert.match(html, /<del>del<\/del>/);
  assert.match(html, /href="#"/);
});

test("generateRequestMarkdown and generateCollectionMarkdown cover all body modes, object KV maps, and folder heuristics", () => {
  // Object headers/queryParams + invalid primitive KV
  const objKvMd = docsEngine.generateRequestMarkdown({
    name: "GQL",
    method: "POST",
    queryParams: { a: "1", b: { x: 2 } },
    headers: 42,
    body: { mode: "graphql", graphql: { query: "{ ping }", variables: '{"id":1}' } },
  });
  assert.match(objKvMd, /```graphql/);
  assert.match(objKvMd, /```json/);

  // urlencoded body
  const ueMd = docsEngine.generateRequestMarkdown({
    body: {
      mode: "x-www-form-urlencoded",
      urlencoded: [
        { key: "k", value: "v", enabled: true },
        { key: "skip", value: "1", enabled: false },
      ],
    },
  });
  assert.match(ueMd, /\| `k` \| `v` \|/);
  assert.doesNotMatch(ueMd, /skip/);

  // form-data body with text and file rows
  const fdMd = docsEngine.generateRequestMarkdown({
    body: {
      mode: "form-data",
      formData: [
        { key: "note", type: "text", value: "hi" },
        { key: "doc", type: "file", file: { name: "a.pdf" } },
        { key: "anon", type: "file" },
      ],
    },
  });
  assert.match(fdMd, /\| `doc` \| file \| `a\.pdf` \|/);
  assert.match(fdMd, /\| `anon` \| file \| `\(file\)` \|/);

  // Collection with folder detected via items array, unnamed items, and getRequestDescription callback
  const colMd = docsEngine.generateCollectionMarkdown({
    items: [
      {
        items: [{ url: "https://example.com", body: { mode: "raw", rawFormat: "xml", raw: "<a/>" } }],
      },
    ],
    getRequestDescription: () => "Custom desc",
  });
  assert.match(colMd, /## GET Folder \/ Untitled/);
  assert.match(colMd, /Custom desc/);
  assert.match(colMd, /```xml/);
});

test("browser global export attaches DocsEngine to globalThis", () => {
  const filePath = fileURLToPath(new URL("./docs-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { Object, Array, String, Number, JSON };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.DocsEngine);
  assert.equal(sandbox.DocsEngine.extractDescription("hi"), "hi");
});
