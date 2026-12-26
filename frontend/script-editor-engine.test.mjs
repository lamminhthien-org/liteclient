import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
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

test("highlightJsHtml covers comments, strings, template literals, numbers, literals, calls, and empty input", () => {
  assert.equal(highlightJsHtml(""), "");

  const code = [
    "/* multi\nline */",
    'const s = "a\\"b" + \'c\\\'d\';',
    "const t = `escaped \\` and ${{ a: 1 }} end`;",
    "const nums = [0xFF_00, 3.14_15, 1e+5, 2E-3, .5];",
    "const flag = true || false || null || undefined || NaN;",
    "myHelper(1); // @",
    "const sym = `@`; @",
  ].join("\n");

  const html = highlightJsHtml(code);
  assert.match(html, /js-tok-comment">\/\* multi\nline \*\/<\/span>/);
  assert.match(html, /js-tok-str">&quot;a\\&quot;b&quot;<\/span>/);
  assert.match(html, /js-tok-num">0xFF_00<\/span>/);
  assert.match(html, /js-tok-num">3\.14_15<\/span>/);
  assert.match(html, /js-tok-num">1e\+5<\/span>/);
  assert.match(html, /js-tok-num">2E-3<\/span>/);
  assert.match(html, /js-tok-num">\.5<\/span>/);
  assert.match(html, /js-tok-lit">true<\/span>/);
  assert.match(html, /js-tok-lit">null<\/span>/);
  assert.match(html, /js-tok-fn">myHelper<\/span>/);
});

test("highlightConsoleHtml covers string input, empty lines, standalone errors, and quoted strings", () => {
  const html = highlightConsoleHtml("TypeError: bad 'val'\n\n[log] plain \"str\" text");
  assert.match(html, /con-line-error/);
  assert.match(html, /con-tok-str">&#39;val&#39;<\/span>/);
  assert.match(html, /con-tok-str">&quot;str&quot;<\/span>/);
  assert.match(html, /con-badge-info">\[log\]<\/span>/);
});

test("getScriptCompletions and applyCompletion cover unknown members, globals, force mode, sorting, and no-$0 items", () => {
  // Unknown member chain returns empty
  assert.deepEqual(getScriptCompletions("unknownObj.", 11).items, []);

  // Global identifier completion (includes substring match after prefix match)
  const globalRes = getScriptCompletions("on", 2, { phase: "before" });
  assert.ok(globalRes.items.some((i) => i.label === "console"));

  // Force mode at empty position returns global completions
  const forced = getScriptCompletions("", 0, { phase: "after", force: true });
  assert.ok(forced.items.length > 10);

  // Non-identifier position without force returns empty
  assert.deepEqual(getScriptCompletions("1 + ", 4, { force: false }).items, []);

  // applyCompletion without $0 marker and without insertText
  const applied = applyCompletion("pm.response.c", { replaceStart: 12, replaceEnd: 13 }, { label: "code" });
  assert.equal(applied.value, "pm.response.code");
  assert.equal(applied.cursorPos, 16);
});

test("browser global export attaches ScriptEditorEngine to globalThis", () => {
  const filePath = fileURLToPath(new URL("./script-editor-engine.js", import.meta.url));
  const code = fs.readFileSync(filePath, "utf8");
  const sandbox = { Set, Array, String, Number, Boolean, Math };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: filePath,
    parsingContext: ctx,
  });
  fn({}, undefined, { exports: {} }, filePath, "");
  fn(undefined, undefined, undefined, filePath, "");

  assert.ok(sandbox.ScriptEditorEngine);
  assert.equal(sandbox.ScriptEditorEngine.escapeHtml("<a>"), "&lt;a&gt;");
});
