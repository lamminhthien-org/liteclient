import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const bodySearch = require("./body-search.js");

test("findMatches finds case-insensitive and case-sensitive non-overlapping matches", () => {
  const text = "Hello hello HELLO world";
  assert.deepEqual(bodySearch.findMatches(text, "hello"), [
    { start: 0, end: 5 },
    { start: 6, end: 11 },
    { start: 12, end: 17 },
  ]);
  assert.deepEqual(bodySearch.findMatches(text, "hello", { caseSensitive: true }), [
    { start: 6, end: 11 },
  ]);
  assert.deepEqual(bodySearch.findMatches(text, ""), []);
  assert.deepEqual(bodySearch.findMatches("aaaa", "aa"), [
    { start: 0, end: 2 },
    { start: 2, end: 4 },
  ]);
});

test("applySearchHighlightsToHtml highlights matches inside syntax-highlighted JSON without breaking tags", () => {
  const html =
    '<span class="json-key">&quot;name&quot;</span><span class="json-punct">:</span> <span class="json-str">&quot;Ada&quot;</span>';
  const res = bodySearch.applySearchHighlightsToHtml(html, "name", { activeIndex: 0 });
  assert.equal(res.matches.length, 1);
  assert.equal(res.activeIndex, 0);
  assert.ok(res.html.includes('<mark class="search-match is-active" data-match-idx="0">name</mark>'));
  assert.ok(res.html.startsWith('<span class="json-key">&quot;'));
});

test("applySearchHighlightsToHtml handles matches spanning across adjacent span tags", () => {
  const html =
    '<span class="json-key">&quot;name&quot;</span><span class="json-punct">:</span>';
  const res = bodySearch.applySearchHighlightsToHtml(html, '"name":', { activeIndex: 0 });
  assert.equal(res.matches.length, 1);
  assert.equal(
    res.html,
    '<span class="json-key"><mark class="search-match is-active" data-match-idx="0">&quot;name&quot;</mark></span><span class="json-punct"><mark class="search-match is-active" data-match-idx="0">:</mark></span>'
  );
});

test("applySearchHighlightsToHtml wraps activeIndex and marks only the active match", () => {
  const res = bodySearch.highlightPlainText("foo bar foo baz foo", "foo", { activeIndex: 4 });
  assert.equal(res.matches.length, 3);
  assert.equal(res.activeIndex, 1);
  assert.equal((res.html.match(/class="search-match is-active"/g) || []).length, 1);
  assert.equal((res.html.match(/class="search-match"/g) || []).length, 2);
});

test("applySearchHighlightsToHtml decodes named, decimal, and hex HTML entities and preserves unknown entities", () => {
  const html =
    "<span>a &amp; b &lt;c&gt; &#39;d&#x27;&nbsp;&#65;&#x42; &unknown; &amp</span>";
  const res = bodySearch.applySearchHighlightsToHtml(html, "a & b <c> 'd'\u00a0AB &unknown; &amp");
  assert.equal(res.matches.length, 1);
  assert.equal(res.activeIndex, 0);
  assert.ok(res.html.includes("&amp;"));
  assert.ok(res.html.includes("&lt;"));
  assert.ok(res.html.includes("&gt;"));
  assert.ok(res.html.includes("&#39;"));
  assert.ok(res.html.includes("&#x27;"));
  assert.ok(res.html.includes("&nbsp;"));
  assert.ok(res.html.includes("&#65;"));
  assert.ok(res.html.includes("&#x42;"));
  assert.ok(res.html.includes("&unknown;"));
});

test("applySearchHighlightsToHtml handles empty queries, no matches, unclosed tags, and null inputs", () => {
  assert.deepEqual(bodySearch.findMatches(null, "a"), []);
  assert.deepEqual(bodySearch.findMatches("abc", null), []);

  const emptyQ = bodySearch.applySearchHighlightsToHtml("<span>hi</span>", "");
  assert.deepEqual(emptyQ, { html: "<span>hi</span>", matches: [], activeIndex: -1 });

  const noMatch = bodySearch.applySearchHighlightsToHtml("<span>hi</span>", "zzz");
  assert.deepEqual(noMatch, { html: "<span>hi</span>", matches: [], activeIndex: -1 });

  const nullHtml = bodySearch.applySearchHighlightsToHtml(null, "a");
  assert.deepEqual(nullHtml, { html: "", matches: [], activeIndex: -1 });

  // Unclosed '<' is treated as plain text
  const unclosed = bodySearch.applySearchHighlightsToHtml("a < b", "< b");
  assert.equal(unclosed.matches.length, 1);

  // highlightPlainText with null input and HTML chars
  const nullPlain = bodySearch.highlightPlainText(null, "x");
  assert.deepEqual(nullPlain, { html: "", matches: [], activeIndex: -1 });

  const escaped = bodySearch.highlightPlainText('<a & "b">', "a &");
  assert.equal(escaped.matches.length, 1);
  assert.ok(escaped.html.includes("&lt;<mark"));
});

test("exposes window.PostmanBodySearch when loaded in a browser-like global without module", () => {
  const filePath = path.join(__dirname, "body-search.js");
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
  assert.equal(typeof sandbox.PostmanBodySearch.findMatches, "function");
  assert.equal(sandbox.PostmanBodySearch.findMatches("abc", "b").length, 1);
});
