import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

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
