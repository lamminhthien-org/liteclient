import test from "node:test";
import assert from "node:assert/strict";
import ScriptEditorEngine from "./script-editor-engine.js";

const {
  highlightJsHtml,
  highlightConsoleHtml,
  getScriptCompletions,
  applyCompletion,
} = ScriptEditorEngine;

test("highlightJsHtml highlights keywords, builtins, strings, numbers, comments, and escapes HTML", () => {
  const code = `// check <tag>\nconst data = pm.response.json();\nif (data.count === 42) {\n  console.log(\`ok: \${data.name}\`);\n}\n`;
  const html = highlightJsHtml(code);

  assert.match(html, /<span class="js-tok-comment">\/\/ check &lt;tag&gt;<\/span>/);
  assert.match(html, /<span class="js-tok-kw">const<\/span>/);
  assert.match(html, /<span class="js-tok-builtin">pm<\/span>/);
  assert.match(html, /<span class="js-tok-prop">response<\/span>/);
  assert.match(html, /<span class="js-tok-fn">json<\/span>/);
  assert.match(html, /<span class="js-tok-num">42<\/span>/);
  assert.match(html, /<span class="js-tok-builtin">console<\/span>/);
  assert.match(html, /<span class="js-tok-fn">log<\/span>/);
  assert.ok(html.endsWith(" "), "pads trailing newline with a space for textarea scroll parity");
});

test("highlightConsoleHtml colorizes log levels, JSON, URLs, HTTP methods, and escapes HTML", () => {
  const logs = [
    '[before] GET https://api.example.com/users',
    '{"id": 123, "active": true, "note": "<script>"}',
    "[warn] Slow response: 1450",
    "[error] ReferenceError: x is not defined",
  ];
  const html = highlightConsoleHtml(logs);

  assert.match(html, /con-badge-info">\[before\]<\/span>/);
  assert.match(html, /con-tok-method">GET<\/span>/);
  assert.match(html, /con-tok-url">https:\/\/api\.example\.com\/users<\/span>/);
  assert.match(html, /con-tok-key">&quot;id&quot;<\/span>/);
  assert.match(html, /con-tok-num">123<\/span>/);
  assert.match(html, /con-tok-lit">true<\/span>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /con-line-warn/);
  assert.match(html, /con-line-error/);
});

test("getScriptCompletions suggests pm members and respects before/after phase", () => {
  const beforeRes = getScriptCompletions("pm.", 3, { phase: "before" });
  const beforeLabels = beforeRes.items.map((i) => i.label);
  assert.ok(beforeLabels.includes("environment"));
  assert.ok(beforeLabels.includes("request"));
  assert.ok(!beforeLabels.includes("response"), "pm.response is only in after phase");

  const afterRes = getScriptCompletions("pm.", 3, { phase: "after" });
  const afterLabels = afterRes.items.map((i) => i.label);
  assert.ok(afterLabels.includes("response"));
});

test("getScriptCompletions suggests nested member methods, expect chains, and live variable names", () => {
  const envRes = getScriptCompletions("pm.environment.s", 16, { phase: "after" });
  assert.equal(envRes.items[0].label, "set");

  const expectRes = getScriptCompletions("pm.expect(x).to.eq", 18, { phase: "after" });
  const expectLabels = expectRes.items.map((i) => i.label);
  assert.ok(expectLabels.includes("equal"));
  assert.ok(expectLabels.includes("eql"));

  const varRes = getScriptCompletions('pm.environment.get("auth', 24, {
    phase: "before",
    variables: ["authToken", "baseUrl", "authRefresh"],
  });
  const varLabels = varRes.items.map((i) => i.label);
  assert.deepEqual(varLabels, ["authRefresh", "authToken"]);
});

test("applyCompletion replaces prefix and positions cursor at $0 placeholder", () => {
  const code = "pm.environment.g";
  const ctx = getScriptCompletions(code, code.length, { phase: "before" });
  const getItem = ctx.items.find((i) => i.label === "get");
  const applied = applyCompletion(code, ctx, getItem);

  assert.equal(applied.value, 'pm.environment.get("")');
  assert.equal(applied.cursorPos, 'pm.environment.get("'.length);
});
