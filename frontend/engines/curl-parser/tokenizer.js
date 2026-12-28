const VALID_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

// Flags that consume a following argument which we don't map to request fields
const IGNORED_FLAGS_WITH_VALUE = new Set([
  "-o", "--output",
  "-m", "--max-time",
  "--connect-timeout",
  "-x", "--proxy",
  "-U", "--proxy-user",
  "-c", "--cookie-jar",
  "-w", "--write-out",
  "-r", "--range",
  "-E", "--cert",
  "--key",
  "--cacert",
  "--capath",
  "--ciphers",
  "--resolve",
  "--interface",
  "--limit-rate",
  "--max-redirs",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "--unix-socket",
  "--abstract-unix-socket",
  "-K", "--config",
  "-D", "--dump-header",
  "-T", "--upload-file",
  "--oauth2-bearer",
]);

function isCurlCommand(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  return /^curl(?:\.exe)?(?:\s|$)/i.test(trimmed);
}

function decodeAnsiCString(str) {
  return str.replace(
    /\\([abefnrtv\\'"?]|x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{4}|[0-7]{1,3})/g,
    (_, esc) => {
      switch (esc[0]) {
        case "a": return "\x07";
        case "b": return "\b";
        case "e": return "\x1b";
        case "f": return "\f";
        case "n": return "\n";
        case "r": return "\r";
        case "t": return "\t";
        case "v": return "\v";
        case "\\": return "\\";
        case "'": return "'";
        case '"': return '"';
        case "?": return "?";
        case "x": return String.fromCharCode(parseInt(esc.slice(1), 16));
        case "u": return String.fromCharCode(parseInt(esc.slice(1), 16));
        default: return String.fromCharCode(parseInt(esc, 8));
      }
    }
  );
}

/**
 * Tokenize a shell command string into an array of arguments.
 * Supports bash/zsh, Windows cmd (^ line continuation), and PowerShell (` line continuation).
 */
function tokenizeShellCommand(input) {
  if (typeof input !== "string") return [];
  // Normalize line continuations: \<newline>, ^<newline>, `<newline>
  const normalized = input
    .replace(/\\\r?\n/g, " ")
    .replace(/\^\r?\n/g, " ")
    .replace(/`\r?\n/g, " ");

  const tokens = [];
  let current = "";
  let inToken = false;
  let i = 0;
  const len = normalized.length;

  while (i < len) {
    const ch = normalized[i];

    // Whitespace outside quotes splits tokens
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      i++;
      continue;
    }

    // ANSI-C quoting: $'...'
    if (ch === "$" && normalized[i + 1] === "'") {
      inToken = true;
      i += 2;
      let buf = "";
      while (i < len) {
        if (normalized[i] === "\\" && i + 1 < len) {
          buf += normalized[i] + normalized[i + 1];
          i += 2;
        } else if (normalized[i] === "'") {
          i++;
          break;
        } else {
          buf += normalized[i];
          i++;
        }
      }
      current += decodeAnsiCString(buf);
      continue;
    }

    // Single-quoted string: '...'
    if (ch === "'") {
      inToken = true;
      i++;
      while (i < len && normalized[i] !== "'") {
        current += normalized[i];
        i++;
      }
      if (i < len && normalized[i] === "'") i++;
      continue;
    }

    // Double-quoted string: "..."
    if (ch === '"') {
      inToken = true;
      i++;
      while (i < len && normalized[i] !== '"') {
        if (normalized[i] === "\\" && i + 1 < len) {
          const next = normalized[i + 1];
          if (next === '"' || next === "\\" || next === "$" || next === "`") {
            current += next;
            i += 2;
            continue;
          }
        }
        current += normalized[i];
        i++;
      }
      if (i < len && normalized[i] === '"') i++;
      continue;
    }

    // Backslash escape outside quotes
    if (ch === "\\" && i + 1 < len) {
      inToken = true;
      current += normalized[i + 1];
      i += 2;
      continue;
    }

    inToken = true;
    current += ch;
    i++;
  }

  if (inToken) {
    tokens.push(current);
  }

  return tokens;
}

function decodeBase64Utf8(b64) {
  try {
    if (typeof atob === "function") {
      return atob(b64);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(b64, "base64").toString("utf8");
    }
  } catch {
    return null;
  }
  return null;
}

function detectRawFormat(contentType, bodyText) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("json")) return "json";
  if (ct.includes("xml")) return "xml";
  if (ct.includes("html")) return "html";
  if (ct.includes("javascript")) return "javascript";
  if (ct.includes("text/plain")) return "text";

  const trimmed = String(bodyText || "").trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // Not valid JSON
    }
  }
  return "text";
}

function parseFormField(rawSpec, isFormString) {
  const eqIdx = rawSpec.indexOf("=");
  if (eqIdx === -1) {
    return { enabled: true, key: rawSpec.trim(), type: "text", value: "", file: null };
  }
  const key = rawSpec.slice(0, eqIdx).trim();
  let val = rawSpec.slice(eqIdx + 1);

  // Strip optional curl ;type=... metadata suffix on form fields if unquoted
  if (!isFormString && val.startsWith("@")) {
    let filePath = val.slice(1);
    // Strip surrounding quotes e.g. @"/tmp/a.pdf"
    if (
      (filePath.startsWith('"') && filePath.endsWith('"')) ||
      (filePath.startsWith("'") && filePath.endsWith("'"))
    ) {
      filePath = filePath.slice(1, -1);
    }
    return { enabled: true, key, type: "file", value: filePath, file: null };
  }

  // Strip surrounding quotes if present (e.g. title="Report")
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1);
  }

  return { enabled: true, key, type: "text", value: val, file: null };
}

function parseUrlEncodedPairs(rawStr) {
  const pairs = [];
  const parts = String(rawStr || "").split("&").filter(Boolean);
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      pairs.push({ enabled: true, key: safeDecodeUriComponent(part), value: "" });
    } else {
      pairs.push({
        enabled: true,
        key: safeDecodeUriComponent(part.slice(0, eqIdx)),
        value: safeDecodeUriComponent(part.slice(eqIdx + 1)),
      });
    }
  }
  return pairs;
}

function safeDecodeUriComponent(str) {
  try {
    return decodeURIComponent(String(str).replace(/\+/g, " "));
  } catch {
    return String(str);
  }
}

function createEmptyBody() {
  return {
    mode: "none",
    rawFormat: "json",
    raw: "",
    formData: [{ enabled: true, key: "", type: "text", value: "", file: null }],
    urlencoded: [{ enabled: true, key: "", value: "" }],
    binary: null,
    graphql: { query: "", variables: "" },
  };
}

export { VALID_METHODS, IGNORED_FLAGS_WITH_VALUE, isCurlCommand, decodeAnsiCString, tokenizeShellCommand, decodeBase64Utf8, detectRawFormat, parseFormField, parseUrlEncodedPairs, safeDecodeUriComponent, createEmptyBody };
