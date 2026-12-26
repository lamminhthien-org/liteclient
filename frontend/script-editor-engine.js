/**
 * @fileoverview JavaScript script syntax highlighter, console log highlighter,
 * and context-aware autocomplete engine for the Postman Lightweight script editor.
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.ScriptEditorEngine`).
 *
 * @example
 * const ScriptEditorEngine = require("./script-editor-engine.js");
 * const html = ScriptEditorEngine.highlightJsHtml('pm.environment.set("k", "v");');
 * const ctx = ScriptEditorEngine.getScriptCompletions("pm.env", 6, { phase: "before" });
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ScriptEditorEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /**
   * Escape HTML special characters (`&`, `<`, `>`, `"`, `'`) to prevent XSS when rendering code or logs.
   *
   * @param {string} str - Raw input string.
   * @returns {string} HTML-escaped string.
   */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const JS_KEYWORDS = new Set([
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "export",
    "extends",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "import",
    "in",
    "instanceof",
    "let",
    "new",
    "of",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield",
  ]);

  const JS_LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);

  const JS_BUILTINS = new Set([
    "pm",
    "console",
    "JSON",
    "Math",
    "Date",
    "Object",
    "Array",
    "String",
    "Number",
    "Boolean",
    "RegExp",
    "Error",
    "TypeError",
    "RangeError",
    "Promise",
    "Map",
    "Set",
    "parseInt",
    "parseFloat",
    "isNaN",
    "isFinite",
    "encodeURIComponent",
    "decodeURIComponent",
    "encodeURI",
    "decodeURI",
    "btoa",
    "atob",
  ]);

  function isIdentStart(ch) {
    return (
      (ch >= "a" && ch <= "z") ||
      (ch >= "A" && ch <= "Z") ||
      ch === "_" ||
      ch === "$"
    );
  }

  function isIdentPart(ch) {
    return isIdentStart(ch) || (ch >= "0" && ch <= "9");
  }

  function isDigit(ch) {
    return ch >= "0" && ch <= "9";
  }

  /**
   * Tokenize and syntax-highlight JavaScript source code into HTML spans (`js-tok-*`).
   * Appends a trailing space when `code` ends with a newline so `<pre><code>` backdrops align with `<textarea>`.
   *
   * @param {string|null|undefined} code - JavaScript source text.
   * @returns {string} Highlighted HTML markup.
   * @example
   * const html = ScriptEditorEngine.highlightJsHtml("const x = pm.response.code;");
   */
  function highlightJsHtml(code) {
    const src = String(code ?? "");
    if (!src) return "";

    let out = "";
    let i = 0;
    const len = src.length;
    let prevNonWs = "";

    while (i < len) {
      const ch = src[i];

      // Single-line comment
      if (ch === "/" && src[i + 1] === "/") {
        let j = i + 2;
        while (j < len && src[j] !== "\n") j++;
        out += `<span class="js-tok-comment">${escapeHtml(src.slice(i, j))}</span>`;
        i = j;
        continue;
      }

      // Multi-line comment
      if (ch === "/" && src[i + 1] === "*") {
        let j = i + 2;
        while (j < len && !(src[j] === "*" && src[j + 1] === "/")) j++;
        if (j < len) j += 2;
        out += `<span class="js-tok-comment">${escapeHtml(src.slice(i, j))}</span>`;
        i = j;
        continue;
      }

      // Single or double quoted string
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        while (j < len && src[j] !== quote && src[j] !== "\n") {
          if (src[j] === "\\") j += 2;
          else j++;
        }
        if (j < len && src[j] === quote) j++;
        out += `<span class="js-tok-str">${escapeHtml(src.slice(i, j))}</span>`;
        prevNonWs = quote;
        i = j;
        continue;
      }

      // Template literal
      if (ch === "`") {
        let j = i + 1;
        let chunkStart = i;
        while (j < len && src[j] !== "`") {
          if (src[j] === "\\") {
            j += 2;
            continue;
          }
          if (src[j] === "$" && src[j + 1] === "{") {
            if (j > chunkStart) {
              out += `<span class="js-tok-str">${escapeHtml(src.slice(chunkStart, j))}</span>`;
            }
            out += `<span class="js-tok-punct">\${</span>`;
            j += 2;
            let depth = 1;
            const exprStart = j;
            while (j < len && depth > 0) {
              if (src[j] === "{") depth++;
              else if (src[j] === "}") depth--;
              if (depth > 0) j++;
            }
            out += highlightJsHtml(src.slice(exprStart, j));
            if (j < len && src[j] === "}") {
              out += `<span class="js-tok-punct">}</span>`;
              j++;
            }
            chunkStart = j;
            continue;
          }
          j++;
        }
        if (j < len && src[j] === "`") j++;
        if (j > chunkStart) {
          out += `<span class="js-tok-str">${escapeHtml(src.slice(chunkStart, j))}</span>`;
        }
        prevNonWs = "`";
        i = j;
        continue;
      }

      // Number
      if (isDigit(ch) || (ch === "." && isDigit(src[i + 1]))) {
        let j = i;
        if (ch === "0" && (src[i + 1] === "x" || src[i + 1] === "X")) {
          j += 2;
          while (j < len && /[0-9a-fA-F_]/.test(src[j])) j++;
        } else {
          while (j < len && (isDigit(src[j]) || src[j] === "_")) j++;
          if (j < len && src[j] === "." && isDigit(src[j + 1])) {
            j++;
            while (j < len && (isDigit(src[j]) || src[j] === "_")) j++;
          }
          if (j < len && (src[j] === "e" || src[j] === "E")) {
            j++;
            if (j < len && (src[j] === "+" || src[j] === "-")) j++;
            while (j < len && isDigit(src[j])) j++;
          }
        }
        out += `<span class="js-tok-num">${escapeHtml(src.slice(i, j))}</span>`;
        prevNonWs = "0";
        i = j;
        continue;
      }

      // Identifier / keyword / builtin / property / function call
      if (isIdentStart(ch)) {
        let j = i + 1;
        while (j < len && isIdentPart(src[j])) j++;
        const word = src.slice(i, j);

        // Look ahead for '(' ignoring spaces
        let k = j;
        while (k < len && (src[k] === " " || src[k] === "\t")) k++;
        const isCall = src[k] === "(";
        const isProp = prevNonWs === ".";

        if (isProp) {
          const cls = isCall ? "js-tok-fn" : "js-tok-prop";
          out += `<span class="${cls}">${escapeHtml(word)}</span>`;
        } else if (JS_KEYWORDS.has(word)) {
          out += `<span class="js-tok-kw">${escapeHtml(word)}</span>`;
        } else if (JS_LITERALS.has(word)) {
          out += `<span class="js-tok-lit">${escapeHtml(word)}</span>`;
        } else if (JS_BUILTINS.has(word)) {
          out += `<span class="js-tok-builtin">${escapeHtml(word)}</span>`;
        } else if (isCall) {
          out += `<span class="js-tok-fn">${escapeHtml(word)}</span>`;
        } else {
          out += escapeHtml(word);
        }

        prevNonWs = word;
        i = j;
        continue;
      }

      // Punctuation / operators
      if ("{}[]().,;:?+-*/%=!&|^~<>".includes(ch)) {
        out += `<span class="js-tok-punct">${escapeHtml(ch)}</span>`;
        prevNonWs = ch;
        i++;
        continue;
      }

      // Whitespace or other characters
      out += escapeHtml(ch);
      if (ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r") {
        prevNonWs = ch;
      }
      i++;
    }

    // Pad trailing newline so <pre><code> height matches <textarea> scrolling
    if (src.endsWith("\n")) {
      out += " ";
    }
    return out;
  }

  function highlightConsoleFragment(text) {
    const src = String(text ?? "");
    if (!src) return "";

    // Match JSON-like strings, URLs, numbers, booleans/null/undefined, HTTP methods, and punctuation
    const tokenRe =
      /(https?:\/\/[^\s"'<>]+)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\b(true|false|null|undefined)\b|(-?\b\d+(?:\.\d+)?\b)|([{}[\]:,])/g;

    let out = "";
    let last = 0;
    let m;
    while ((m = tokenRe.exec(src)) !== null) {
      if (m.index > last) {
        out += escapeHtml(src.slice(last, m.index));
      }
      if (m[1]) {
        out += `<span class="con-tok-url">${escapeHtml(m[1])}</span>`;
      } else if (m[2]) {
        // Check if it's a JSON key (followed by optional whitespace and ':')
        const after = src.slice(m.index + m[2].length);
        if (/^\s*:/.test(after) && m[2].startsWith('"')) {
          out += `<span class="con-tok-key">${escapeHtml(m[2])}</span>`;
        } else {
          out += `<span class="con-tok-str">${escapeHtml(m[2])}</span>`;
        }
      } else if (m[3]) {
        out += `<span class="con-tok-method">${escapeHtml(m[3])}</span>`;
      } else if (m[4]) {
        out += `<span class="con-tok-lit">${escapeHtml(m[4])}</span>`;
      } else if (m[5]) {
        out += `<span class="con-tok-num">${escapeHtml(m[5])}</span>`;
      } else if (m[6]) {
        out += `<span class="con-tok-punct">${escapeHtml(m[6])}</span>`;
      }
      last = tokenRe.lastIndex;
    }
    if (last < src.length) {
      out += escapeHtml(src.slice(last));
    }
    return out;
  }

  function highlightConsoleLine(line) {
    const raw = String(line ?? "");
    const levelMatch = raw.match(/^\[(error|warn|info|log|before|after)\]\s*/i);
    if (levelMatch) {
      const level = levelMatch[1].toLowerCase();
      const rest = raw.slice(levelMatch[0].length);
      const lineClass =
        level === "error"
          ? "con-line con-line-error"
          : level === "warn"
          ? "con-line con-line-warn"
          : "con-line";
      const badgeClass =
        level === "error"
          ? "con-badge con-badge-error"
          : level === "warn"
          ? "con-badge con-badge-warn"
          : "con-badge con-badge-info";
      return `<span class="${lineClass}"><span class="${badgeClass}">[${escapeHtml(level)}]</span> ${highlightConsoleFragment(rest)}</span>`;
    }

    if (/^(?:[A-Za-z]*Error|FAIL)\b/.test(raw)) {
      return `<span class="con-line con-line-error">${highlightConsoleFragment(raw)}</span>`;
    }

    return `<span class="con-line">${highlightConsoleFragment(raw)}</span>`;
  }

  /**
   * Highlight console log lines (badges like `[warn]`/`[error]`, URLs, HTTP methods, JSON tokens, and errors)
   * into safe HTML spans.
   *
   * @param {string[]|string|null|undefined} logs - Array of log lines or a newline-delimited string.
   * @returns {string} Newline-joined HTML markup for the console viewer.
   * @example
   * const html = ScriptEditorEngine.highlightConsoleHtml(["[info] GET https://api.example.com"]);
   */
  function highlightConsoleHtml(logs) {
    const lines = Array.isArray(logs) ? logs : String(logs ?? "").split("\n");
    return lines.map((line) => highlightConsoleLine(line)).join("\n");
  }

  // ── Autocomplete / Code Suggestions ──────────────────────────────────

  const MEMBER_COMPLETIONS = {
    pm: [
      { label: "environment", kind: "prop", detail: "Environment variables API", insertText: "environment." },
      { label: "collectionVariables", kind: "prop", detail: "Collection variables API", insertText: "collectionVariables." },
      { label: "variables", kind: "prop", detail: "Merged variables API", insertText: "variables." },
      { label: "request", kind: "prop", detail: "Current request object", insertText: "request." },
      { label: "response", kind: "prop", detail: "Response object (After response)", insertText: "response.", phase: "after" },
      { label: "test", kind: "fn", detail: "pm.test(name, fn)", insertText: 'test("$0", () => {\n  \n});' },
      { label: "expect", kind: "fn", detail: "pm.expect(actual)", insertText: "expect($0)" },
    ],
    "pm.environment": [
      { label: "get", kind: "method", detail: "get(key) → value", insertText: 'get("$0")' },
      { label: "set", kind: "method", detail: "set(key, value)", insertText: 'set("$0", )' },
      { label: "unset", kind: "method", detail: "unset(key)", insertText: 'unset("$0")' },
      { label: "has", kind: "method", detail: "has(key) → boolean", insertText: 'has("$0")' },
      { label: "toObject", kind: "method", detail: "toObject() → plain object", insertText: "toObject()" },
    ],
    "pm.collectionVariables": [
      { label: "get", kind: "method", detail: "get(key) → value", insertText: 'get("$0")' },
      { label: "set", kind: "method", detail: "set(key, value)", insertText: 'set("$0", )' },
      { label: "unset", kind: "method", detail: "unset(key)", insertText: 'unset("$0")' },
      { label: "has", kind: "method", detail: "has(key) → boolean", insertText: 'has("$0")' },
      { label: "toObject", kind: "method", detail: "toObject() → plain object", insertText: "toObject()" },
    ],
    "pm.variables": [
      { label: "get", kind: "method", detail: "get(key) → value", insertText: 'get("$0")' },
      { label: "set", kind: "method", detail: "set(key, value)", insertText: 'set("$0", )' },
      { label: "unset", kind: "method", detail: "unset(key)", insertText: 'unset("$0")' },
      { label: "has", kind: "method", detail: "has(key) → boolean", insertText: 'has("$0")' },
      { label: "replaceIn", kind: "method", detail: "replaceIn(template) → string", insertText: 'replaceIn("$0")' },
    ],
    "pm.request": [
      { label: "url", kind: "prop", detail: "Request URL string", insertText: "url" },
      { label: "method", kind: "prop", detail: "HTTP method string", insertText: "method" },
      { label: "headers", kind: "prop", detail: "Request headers object", insertText: "headers." },
      { label: "body", kind: "prop", detail: "Request body string", insertText: "body" },
    ],
    "pm.request.headers": [
      { label: "get", kind: "method", detail: "get(name) → value", insertText: 'get("$0")' },
      { label: "add", kind: "method", detail: "add({ key, value })", insertText: 'add({ key: "$0", value: "" })' },
      { label: "upsert", kind: "method", detail: "upsert({ key, value })", insertText: 'upsert({ key: "$0", value: "" })' },
      { label: "remove", kind: "method", detail: "remove(name)", insertText: 'remove("$0")' },
      { label: "toObject", kind: "method", detail: "toObject() → plain object", insertText: "toObject()" },
    ],
    "pm.response": [
      { label: "code", kind: "prop", detail: "HTTP status code (number)", insertText: "code" },
      { label: "status", kind: "prop", detail: "HTTP status text", insertText: "status" },
      { label: "json", kind: "method", detail: "json() → parsed JSON", insertText: "json()" },
      { label: "text", kind: "method", detail: "text() → raw body string", insertText: "text()" },
      { label: "headers", kind: "prop", detail: "Response headers object", insertText: "headers." },
      { label: "to", kind: "prop", detail: "pm.response.to.have.status(200)", insertText: "to." },
    ],
    "pm.response.headers": [
      { label: "get", kind: "method", detail: "get(name) → value", insertText: 'get("$0")' },
      { label: "toObject", kind: "method", detail: "toObject() → plain object", insertText: "toObject()" },
    ],
    "pm.response.to": [
      { label: "have", kind: "prop", detail: "pm.response.to.have.status(...)", insertText: "have." },
    ],
    "pm.response.to.have": [
      { label: "status", kind: "method", detail: "status(200)", insertText: "status($0)" },
    ],
    console: [
      { label: "log", kind: "method", detail: "console.log(...args)", insertText: "log($0)" },
      { label: "info", kind: "method", detail: "console.info(...args)", insertText: "info($0)" },
      { label: "warn", kind: "method", detail: "console.warn(...args)", insertText: "warn($0)" },
      { label: "error", kind: "method", detail: "console.error(...args)", insertText: "error($0)" },
    ],
    JSON: [
      { label: "parse", kind: "method", detail: "JSON.parse(text)", insertText: "parse($0)" },
      { label: "stringify", kind: "method", detail: "JSON.stringify(value)", insertText: "stringify($0)" },
    ],
    Object: [
      { label: "keys", kind: "method", detail: "Object.keys(obj)", insertText: "keys($0)" },
      { label: "values", kind: "method", detail: "Object.values(obj)", insertText: "values($0)" },
      { label: "entries", kind: "method", detail: "Object.entries(obj)", insertText: "entries($0)" },
      { label: "assign", kind: "method", detail: "Object.assign(target, ...sources)", insertText: "assign($0)" },
    ],
    Array: [
      { label: "isArray", kind: "method", detail: "Array.isArray(val)", insertText: "isArray($0)" },
      { label: "from", kind: "method", detail: "Array.from(iterable)", insertText: "from($0)" },
    ],
    Math: [
      { label: "floor", kind: "method", detail: "Math.floor(x)", insertText: "floor($0)" },
      { label: "ceil", kind: "method", detail: "Math.ceil(x)", insertText: "ceil($0)" },
      { label: "round", kind: "method", detail: "Math.round(x)", insertText: "round($0)" },
      { label: "random", kind: "method", detail: "Math.random()", insertText: "random()" },
      { label: "max", kind: "method", detail: "Math.max(...nums)", insertText: "max($0)" },
      { label: "min", kind: "method", detail: "Math.min(...nums)", insertText: "min($0)" },
    ],
    Date: [
      { label: "now", kind: "method", detail: "Date.now() → timestamp ms", insertText: "now()" },
    ],
  };

  const EXPECT_CHAIN_COMPLETIONS = [
    { label: "to", kind: "prop", detail: "Chaining getter", insertText: "to." },
    { label: "be", kind: "prop", detail: "Chaining getter", insertText: "be." },
    { label: "have", kind: "prop", detail: "Chaining getter", insertText: "have." },
    { label: "not", kind: "prop", detail: "Negate assertion", insertText: "not." },
    { label: "equal", kind: "method", detail: "Strict equality (===)", insertText: "equal($0)" },
    { label: "eql", kind: "method", detail: "Deep equality", insertText: "eql($0)" },
    { label: "property", kind: "method", detail: "property(name, [value])", insertText: 'property("$0")' },
    { label: "include", kind: "method", detail: "Substring / element / subset", insertText: "include($0)" },
    { label: "a", kind: "method", detail: 'Type check: a("string")', insertText: 'a("$0")' },
    { label: "an", kind: "method", detail: 'Type check: an("object")', insertText: 'an("$0")' },
    { label: "above", kind: "method", detail: "Number > n", insertText: "above($0)" },
    { label: "below", kind: "method", detail: "Number < n", insertText: "below($0)" },
    { label: "ok", kind: "prop", detail: "Truthy assertion", insertText: "ok" },
    { label: "true", kind: "prop", detail: "Strict true", insertText: "true" },
    { label: "false", kind: "prop", detail: "Strict false", insertText: "false" },
    { label: "null", kind: "prop", detail: "Strict null", insertText: "null" },
    { label: "undefined", kind: "prop", detail: "Strict undefined", insertText: "undefined" },
  ];

  const GLOBAL_COMPLETIONS = [
    { label: "pm", kind: "builtin", detail: "Postman script runtime API", insertText: "pm." },
    { label: "console", kind: "builtin", detail: "Console logging API", insertText: "console." },
    { label: "pm.test", kind: "snippet", detail: "Add a test assertion", insertText: 'pm.test("$0", () => {\n  \n});' },
    { label: "pm.expect", kind: "snippet", detail: "Expect assertion", insertText: "pm.expect($0).to.equal()" },
    { label: "pm.response.json()", kind: "snippet", detail: "Parse JSON response", insertText: "const data = pm.response.json();", phase: "after" },
    { label: "pm.response.to.have.status", kind: "snippet", detail: "Assert HTTP status code", insertText: "pm.response.to.have.status($0);", phase: "after" },
    { label: "pm.environment.get", kind: "snippet", detail: "Read environment variable", insertText: 'pm.environment.get("$0")' },
    { label: "pm.environment.set", kind: "snippet", detail: "Save environment variable", insertText: 'pm.environment.set("$0", );' },
    { label: "console.log", kind: "snippet", detail: "Log to Console tab", insertText: "console.log($0);" },
    { label: "JSON", kind: "builtin", detail: "JSON utilities", insertText: "JSON." },
    { label: "Object", kind: "builtin", detail: "Object utilities", insertText: "Object." },
    { label: "Array", kind: "builtin", detail: "Array utilities", insertText: "Array." },
    { label: "Math", kind: "builtin", detail: "Math utilities", insertText: "Math." },
    { label: "Date", kind: "builtin", detail: "Date utilities", insertText: "Date." },
    { label: "const", kind: "kw", detail: "Declare constant", insertText: "const " },
    { label: "let", kind: "kw", detail: "Declare variable", insertText: "let " },
    { label: "function", kind: "kw", detail: "Declare function", insertText: "function $0() {\n  \n}" },
    { label: "return", kind: "kw", detail: "Return value", insertText: "return " },
    { label: "if", kind: "kw", detail: "Conditional block", insertText: "if ($0) {\n  \n}" },
    { label: "for", kind: "kw", detail: "For loop", insertText: "for (const $0 of ) {\n  \n}" },
    { label: "try", kind: "kw", detail: "Try/catch block", insertText: "try {\n  $0\n} catch (err) {\n  console.error(err);\n}" },
  ];

  function filterAndSort(items, prefix, phase) {
    const q = (prefix || "").toLowerCase();
    return items
      .filter((item) => {
        if (item.phase && phase && item.phase !== phase) return false;
        if (!q) return true;
        return item.label.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.label.localeCompare(b.label);
      });
  }

  /**
   * Compute context-aware autocomplete suggestions at `cursorPos` inside a pre-request or post-response script.
   * Supports live variable names inside `pm.*.get/set/unset/has("...")`, `pm.expect(...)` chains,
   * member access (`pm.*`, `console.*`, `JSON.*`, etc.), and global identifiers/snippets.
   *
   * @param {string} code - Current script text.
   * @param {number} [cursorPos] - Caret index in `code` (defaults to end of `code`).
   * @param {object} [options={}] - Completion options.
   * @param {"before"|"after"} [options.phase="before"] - Script execution phase (controls `pm.response` availability).
   * @param {string[]} [options.variables=[]] - Known variable names for string-argument suggestions.
   * @param {boolean} [options.force=false] - When `true`, returns global completions even with an empty prefix.
   * @returns {{items: Array<{label: string, kind: string, detail: string, insertText: string}>, replaceStart: number, replaceEnd: number, prefix: string}} Completion list and replacement range.
   * @example
   * const ctx = ScriptEditorEngine.getScriptCompletions("pm.env", 6, { phase: "before" });
   */
  function getScriptCompletions(code, cursorPos, options = {}) {
    const src = String(code ?? "");
    const pos = Math.max(0, Math.min(Number(cursorPos ?? src.length), src.length));
    const before = src.slice(0, pos);
    const phase = options.phase || "before";
    const variables = Array.isArray(options.variables) ? options.variables : [];
    const force = Boolean(options.force);

    // 1. Variable name completion inside pm.(environment|collectionVariables|variables).(get|set|unset|has)("..."
    const varCallMatch = before.match(
      /pm\.(?:environment|collectionVariables|variables)\.(?:get|set|unset|has)\(\s*(['"])([A-Za-z0-9_.-]*)$/
    );
    if (varCallMatch) {
      const prefix = varCallMatch[2];
      const replaceStart = pos - prefix.length;
      const varItems = variables.map((v) => ({
        label: String(v),
        kind: "var",
        detail: "Variable",
        insertText: String(v),
      }));
      const items = filterAndSort(varItems, prefix, phase);
      return { items, replaceStart, replaceEnd: pos, prefix };
    }

    // 2. Expect chain completion: pm.expect(...).to.be...
    const expectMatch = before.match(/pm\.expect\([^)]*\)(?:\.[A-Za-z_$][\w$]*)*\.([A-Za-z_$][\w$]*)?$/);
    if (expectMatch) {
      const prefix = expectMatch[1] || "";
      const replaceStart = pos - prefix.length;
      const items = filterAndSort(EXPECT_CHAIN_COMPLETIONS, prefix, phase);
      return { items, replaceStart, replaceEnd: pos, prefix };
    }

    // 3. Member access completion: pm.environment.g -> get
    const memberMatch = before.match(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.([A-Za-z_$][\w$]*)?$/);
    if (memberMatch) {
      const chain = memberMatch[1];
      const prefix = memberMatch[2] || "";
      const replaceStart = pos - prefix.length;
      const list = MEMBER_COMPLETIONS[chain];
      if (list) {
        const items = filterAndSort(list, prefix, phase);
        return { items, replaceStart, replaceEnd: pos, prefix };
      }
      return { items: [], replaceStart, replaceEnd: pos, prefix };
    }

    // 4. Global / identifier completion
    const identMatch = before.match(/([A-Za-z_$][\w$]*)$/);
    if (identMatch) {
      const prefix = identMatch[1];
      const replaceStart = pos - prefix.length;
      const items = filterAndSort(GLOBAL_COMPLETIONS, prefix, phase);
      return { items, replaceStart, replaceEnd: pos, prefix };
    }

    if (force) {
      const items = filterAndSort(GLOBAL_COMPLETIONS, "", phase);
      return { items, replaceStart: pos, replaceEnd: pos, prefix: "" };
    }

    return { items: [], replaceStart: pos, replaceEnd: pos, prefix: "" };
  }

  /**
   * Apply a chosen completion item to `code` using the replacement range from {@link getScriptCompletions},
   * positioning the cursor at the `$0` placeholder if present.
   *
   * @param {string} code - Current script text.
   * @param {{replaceStart: number, replaceEnd: number}} completionContext - Context returned by {@link getScriptCompletions}.
   * @param {{label: string, insertText?: string}} item - Selected completion item.
   * @returns {{value: string, cursorPos: number}} Updated script text and new caret position.
   * @example
   * const applied = ScriptEditorEngine.applyCompletion(code, ctx, ctx.items[0]);
   */
  function applyCompletion(code, completionContext, item) {
    const src = String(code ?? "");
    const start = completionContext.replaceStart;
    const end = completionContext.replaceEnd;
    const rawInsert = item.insertText ?? item.label;
    const markerIdx = rawInsert.indexOf("$0");
    const insertText = markerIdx >= 0 ? rawInsert.replace("$0", "") : rawInsert;
    const newValue = src.slice(0, start) + insertText + src.slice(end);
    const newCursor = markerIdx >= 0 ? start + markerIdx : start + insertText.length;
    return { value: newValue, cursorPos: newCursor };
  }

  return {
    escapeHtml,
    highlightJsHtml,
    highlightConsoleHtml,
    getScriptCompletions,
    applyCompletion,
  };
});
