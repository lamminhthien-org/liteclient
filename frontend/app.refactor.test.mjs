import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT, "frontend");
const APP_DIR = path.join(FRONTEND_DIR, "app");
const STYLES_DIR = path.join(FRONTEND_DIR, "styles");

// Minimal browser-like globals so ES modules under frontend/app/ can be imported in Node.
const storageMap = new Map();
const noop = () => {};
const createStubEl = () => ({
  value: "", innerHTML: "", textContent: "", className: "", dataset: {}, style: {},
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  addEventListener: noop, removeEventListener: noop, appendChild: noop, removeChild: noop,
  setAttribute: noop, getAttribute: () => null, querySelector: () => createStubEl(),
  querySelectorAll: () => [], focus: noop, blur: noop, select: noop, dispatchEvent: noop, closest: () => null,
});

globalThis.localStorage = {
  getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
  setItem: (k, v) => storageMap.set(String(k), String(v)),
  removeItem: (k) => storageMap.delete(String(k)),
  clear: () => storageMap.clear(),
};
globalThis.window = {
  addEventListener: noop, removeEventListener: noop,
  BodyEngine: { createEmptyBodyState: () => ({ mode: "none", raw: "", rawFormat: "json" }) },
};
globalThis.document = {
  body: createStubEl(), documentElement: createStubEl(),
  addEventListener: noop, removeEventListener: noop,
  getElementById: () => createStubEl(), querySelector: () => createStubEl(),
  querySelectorAll: () => [], createElement: () => createStubEl(),
};

const utils = await import("./app/utils.js");
const stateMod = await import("./app/state.js");
const scriptsHelpers = await import("./app/scripts-helpers.js");
const colOpsCore = await import("./app/collection-ops-core.js");

function walkFiles(dir, exts) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (!exts || exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function stripCssCommentsAndStrings(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

// ---------------------------------------------------------------------------
// 1. Frontend App ES Modules (syntax, esbuild bundle, & unit tests)
// ---------------------------------------------------------------------------

test("frontend/app/: every .js file parses with valid ES module syntax", async () => {
  const files = walkFiles(APP_DIR, [".js"]);
  assert.ok(files.length >= 20, `expected >= 20 app modules, found ${files.length}`);

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    await assert.doesNotReject(
      esbuild.transform(source, { loader: "js", format: "esm", sourcefile: file }),
      `Syntax error in ${path.relative(ROOT, file)}`
    );
  }
});

test("frontend/app/main.js bundles cleanly via esbuild with zero warnings or unresolved imports", async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(APP_DIR, "main.js")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    logLevel: "silent",
  });
  assert.equal(result.errors.length, 0, `esbuild errors: ${JSON.stringify(result.errors)}`);
  assert.equal(result.warnings.length, 0, `esbuild warnings: ${JSON.stringify(result.warnings)}`);
  assert.ok(result.outputFiles.length === 1 && result.outputFiles[0].text.length > 1000);
});

test("utils.escapeHtml escapes special HTML characters and handles nullish/non-string values", () => {
  assert.equal(utils.escapeHtml(""), "");
  assert.equal(utils.escapeHtml(null), "");
  assert.equal(utils.escapeHtml(undefined), "");
  assert.equal(utils.escapeHtml(42), "42");
  assert.equal(
    utils.escapeHtml(`<script a="1">&</script>`),
    "&lt;script a=&quot;1&quot;&gt;&amp;&lt;/script&gt;"
  );
});

test("utils.normalizeKeyValueList normalizes arrays, objects, disabled entries, and invalid inputs", () => {
  assert.deepEqual(utils.normalizeKeyValueList(null), []);
  assert.deepEqual(utils.normalizeKeyValueList(undefined), []);
  assert.deepEqual(utils.normalizeKeyValueList("not-a-list"), []);

  assert.deepEqual(
    utils.normalizeKeyValueList([
      { key: "Accept", value: "application/json" },
      { name: "X-Trace", value: "abc" },
      { key: "Ignored", value: "1", disabled: true },
      { key: "", value: "empty-key" },
      null,
    ]),
    [
      { key: "Accept", value: "application/json" },
      { key: "X-Trace", value: "abc" },
    ]
  );

  assert.deepEqual(utils.normalizeKeyValueList({ a: "1", b: 2, c: { nested: true } }), [
    { key: "a", value: "1" },
    { key: "b", value: "2" },
    { key: "c", value: '{"nested":true}' },
  ]);
});

test("utils.formatBytes formats bytes and kilobytes and handles non-finite inputs", () => {
  assert.equal(utils.formatBytes(NaN), "0 B");
  assert.equal(utils.formatBytes(Infinity), "0 B");
  assert.equal(utils.formatBytes(0), "0 B");
  assert.equal(utils.formatBytes(512), "512 B");
  assert.equal(utils.formatBytes(1024), "1.0 KB");
  assert.equal(utils.formatBytes(1536), "1.5 KB");
});

test("utils.getActiveTab and ensureTabBody manage tab state safely", () => {
  stateMod.state.openTabs = [{ id: "t1", name: "Req 1" }];
  stateMod.state.activeTabId = "t1";
  assert.equal(utils.getActiveTab().id, "t1");

  stateMod.state.activeTabId = "missing";
  assert.equal(utils.getActiveTab(), null);

  const fallbackBody = utils.ensureTabBody(null);
  assert.equal(fallbackBody.mode, "none");

  const tab = { id: "t2" };
  const created = utils.ensureTabBody(tab);
  assert.equal(tab.body, created);
  assert.equal(utils.ensureTabBody(tab), created);
});

test("utils.renderKeyValueTable, setGuideStatus, and modal status helpers update containers", () => {
  const container = { innerHTML: "" };
  utils.renderKeyValueTable(container, [], "No <rows>");
  assert.equal(container.innerHTML, '<div class="empty-state">No &lt;rows&gt;</div>');

  utils.renderKeyValueTable(container, [{ key: "X-A", value: `"1"` }], "Empty");
  assert.ok(container.innerHTML.includes('<div class="kv-key">X-A</div>'));
  assert.ok(container.innerHTML.includes('<div class="kv-val">&quot;1&quot;</div>'));

  const el = {
    textContent: "",
    className: "",
    removed: [],
    classList: {
      remove(cls) {
        el.removed.push(cls);
      },
    },
  };
  utils.setGuideStatus(el, "Ready", "ok");
  assert.equal(el.textContent, "Ready");
  assert.equal(el.className, "guide-status is-ok");
  utils.setGuideStatus(el, "");
  assert.equal(el.className, "guide-status hidden");

  utils.showModalStatus(el, "Failed", true);
  assert.equal(el.className, "sync-status-msg is-error");
  assert.deepEqual(el.removed, ["hidden"]);
  utils.hideModalStatus(el);
  assert.equal(el.className, "sync-status-msg hidden");
  assert.equal(el.textContent, "");
});

test("utils.loadJsonStorage and saveJsonStorage round-trip JSON and tolerate corrupt data", () => {
  storageMap.clear();
  assert.deepEqual(utils.loadJsonStorage("missing-key", { ok: true }), { ok: true });

  utils.saveJsonStorage("prefs", { theme: "dark", count: 3 });
  assert.deepEqual(utils.loadJsonStorage("prefs", null), { theme: "dark", count: 3 });

  storageMap.set("broken", "{not-valid-json");
  assert.deepEqual(utils.loadJsonStorage("broken", []), []);
});

test("state.js, scripts-helpers.js, and collection-ops-core.js expose expected defaults and helpers", () => {
  assert.equal(stateMod.LOCAL_WORKSPACE_ID, "__local__");
  assert.ok(stateMod.state.collectionDetails instanceof Map);
  assert.ok(stateMod.state.expandedIds instanceof Set);

  assert.ok(scriptsHelpers.getDefaultExampleForPhase("before").includes("pm.environment.set"));
  assert.ok(scriptsHelpers.getDefaultExampleForPhase("after").includes("pm.test"));

  assert.equal(colOpsCore.isCloudWorkspaceActive(), false);
  stateMod.state.collections = [{ id: "c1", name: "Demo Col" }];
  stateMod.state.collectionDetails.set("c1", { id: "c1", items: [{ id: "r1" }] });
  const col = colOpsCore.getCollectionObject("c1");
  assert.equal(col.name, "Demo Col");
  assert.equal(col.items.length, 1);

  stateMod.state.workspaces = [{ id: "ws-1", name: "Team WS", visibility: "personal" }];
  const workspaces = colOpsCore.getAvailableWorkspaces();
  assert.equal(workspaces[0].id, "__local__");
  assert.ok(workspaces.some((w) => w.id === "ws-1" && w.name === "Team WS"));
});

// ---------------------------------------------------------------------------
// 2. Frontend Styles (frontend/styles.css & frontend/styles/)
// ---------------------------------------------------------------------------

test("frontend/styles.css @imports resolve to non-empty CSS files with balanced braces", () => {
  const manifestPath = path.join(FRONTEND_DIR, "styles.css");
  const manifest = fs.readFileSync(manifestPath, "utf8");
  const imports = [...manifest.matchAll(/@import\s+["']([^"']+)["']\s*;/g)].map((m) => m[1]);
  assert.ok(imports.length >= 20, `expected >= 20 @imports, found ${imports.length}`);

  for (const rel of imports) {
    assert.ok(rel.startsWith("./styles/"), `unexpected @import path: ${rel}`);
    const full = path.resolve(FRONTEND_DIR, rel);
    assert.ok(fs.existsSync(full), `missing CSS file for @import "${rel}"`);
    const content = fs.readFileSync(full, "utf8");
    assert.ok(content.trim().length > 0, `empty CSS file: ${rel}`);

    const cleaned = stripCssCommentsAndStrings(content);
    let depth = 0;
    for (const ch of cleaned) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      assert.ok(depth >= 0, `unexpected closing brace in ${rel}`);
    }
    assert.equal(depth, 0, `unbalanced braces (depth=${depth}) in ${rel}`);
  }
});

// ---------------------------------------------------------------------------
// 3. Frontend Index HTML (frontend/index.html)
// ---------------------------------------------------------------------------

test("frontend/index.html references existing local scripts/stylesheets and loads app/main.js as module", () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");

  const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => m[1]);
  const scriptSrcs = [];
  let foundMainModule = false;

  for (const attrs of scriptTags) {
    const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (!srcMatch) continue;
    const src = srcMatch[1];
    scriptSrcs.push(src);
    if (!/^https?:\/\//i.test(src)) {
      const full = path.resolve(FRONTEND_DIR, src);
      assert.ok(fs.existsSync(full), `missing script referenced in index.html: ${src}`);
    }
    if (src === "app/main.js" && /\btype=["']module["']/i.test(attrs)) {
      foundMainModule = true;
    }
  }

  assert.ok(scriptSrcs.length > 0, "expected local <script src> entries in index.html");
  assert.ok(foundMainModule, 'expected <script type="module" src="app/main.js"> in index.html');

  const linkTags = [...html.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]);
  let stylesheetCount = 0;
  for (const attrs of linkTags) {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) continue;
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    stylesheetCount++;
    const href = hrefMatch[1];
    if (!/^https?:\/\//i.test(href)) {
      const full = path.resolve(FRONTEND_DIR, href);
      assert.ok(fs.existsSync(full), `missing stylesheet referenced in index.html: ${href}`);
    }
  }
  assert.ok(stylesheetCount > 0, "expected at least one stylesheet <link> in index.html");
});

// ---------------------------------------------------------------------------
// 4. Bridge & Studio Bundles
// ---------------------------------------------------------------------------

test("bridge and flows studio built bundles exist and are non-empty", () => {
  const bundles = [
    "bridge/postman-bridge.js",
    "frontend/flows-studio.bundle.js",
    "frontend/flows-studio.bundle.css",
  ];
  for (const rel of bundles) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `missing bundle: ${rel}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size > 0, `bundle is empty: ${rel}`);
  }
});

// ---------------------------------------------------------------------------
// 5. Codebase Maintainability Guardrail (<= 400 lines per source file)
// ---------------------------------------------------------------------------

test("maintainability guardrail: no source file in modularized directories exceeds 400 lines", () => {
  const dirs = [
    { rel: "src-tauri/src", exts: [".rs"] },
    { rel: "bridge/src", exts: [".js", ".mjs", ".cjs"] },
    { rel: "journey-studio/src", exts: [".js", ".jsx", ".ts", ".tsx", ".css"] },
    { rel: "frontend/styles", exts: [".css"] },
    { rel: "frontend/engines", exts: [".js", ".mjs"] },
    { rel: "frontend/app", exts: [".js", ".mjs"] },
  ];

  const violations = [];
  for (const { rel, exts } of dirs) {
    const files = walkFiles(path.join(ROOT, rel), exts);
    assert.ok(files.length > 0, `expected source files in ${rel}`);
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split("\n").length;
      if (lines > 400) {
        violations.push(`${path.relative(ROOT, file)} (${lines} lines)`);
      }
    }
  }
  assert.deepEqual(violations, [], `Files exceeding 400 lines:\n${violations.join("\n")}`);
});
