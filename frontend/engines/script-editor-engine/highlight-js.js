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

export { escapeHtml, JS_KEYWORDS, JS_LITERALS, JS_BUILTINS, isIdentStart, isIdentPart, isDigit, highlightJsHtml, highlightConsoleFragment };
