/* Generated from frontend/engines/curl-parser/ — run `npm run build:engines` to rebuild. */
((root) => {
var __EngineExport = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // frontend/engines/curl-parser/index.js
  var index_exports = {};
  __export(index_exports, {
    isCurlCommand: () => isCurlCommand,
    parseCurlCommand: () => parseCurlCommand,
    tokenizeShellCommand: () => tokenizeShellCommand
  });

  // frontend/engines/curl-parser/tokenizer.js
  var VALID_METHODS = /* @__PURE__ */ new Set([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS"
  ]);
  var IGNORED_FLAGS_WITH_VALUE = /* @__PURE__ */ new Set([
    "-o",
    "--output",
    "-m",
    "--max-time",
    "--connect-timeout",
    "-x",
    "--proxy",
    "-U",
    "--proxy-user",
    "-c",
    "--cookie-jar",
    "-w",
    "--write-out",
    "-r",
    "--range",
    "-E",
    "--cert",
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
    "-K",
    "--config",
    "-D",
    "--dump-header",
    "-T",
    "--upload-file",
    "--oauth2-bearer"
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
          case "a":
            return "\x07";
          case "b":
            return "\b";
          case "e":
            return "\x1B";
          case "f":
            return "\f";
          case "n":
            return "\n";
          case "r":
            return "\r";
          case "t":
            return "	";
          case "v":
            return "\v";
          case "\\":
            return "\\";
          case "'":
            return "'";
          case '"':
            return '"';
          case "?":
            return "?";
          case "x":
            return String.fromCharCode(parseInt(esc.slice(1), 16));
          case "u":
            return String.fromCharCode(parseInt(esc.slice(1), 16));
          default:
            return String.fromCharCode(parseInt(esc, 8));
        }
      }
    );
  }
  function tokenizeShellCommand(input) {
    if (typeof input !== "string") return [];
    const normalized = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ").replace(/`\r?\n/g, " ");
    const tokens = [];
    let current = "";
    let inToken = false;
    let i = 0;
    const len = normalized.length;
    while (i < len) {
      const ch = normalized[i];
      if (/\s/.test(ch)) {
        if (inToken) {
          tokens.push(current);
          current = "";
          inToken = false;
        }
        i++;
        continue;
      }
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
    if (trimmed.startsWith("{") && trimmed.endsWith("}") || trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        JSON.parse(trimmed);
        return "json";
      } catch {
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
    if (!isFormString && val.startsWith("@")) {
      let filePath = val.slice(1);
      if (filePath.startsWith('"') && filePath.endsWith('"') || filePath.startsWith("'") && filePath.endsWith("'")) {
        filePath = filePath.slice(1, -1);
      }
      return { enabled: true, key, type: "file", value: filePath, file: null };
    }
    if (val.length >= 2 && (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'"))) {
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
          value: safeDecodeUriComponent(part.slice(eqIdx + 1))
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
      graphql: { query: "", variables: "" }
    };
  }

  // frontend/engines/curl-parser/parsers.js
  function parseCurlCommand(input) {
    if (!isCurlCommand(input)) {
      return { ok: false, error: "Input is not a cURL command." };
    }
    const tokens = tokenizeShellCommand(input);
    if (!tokens.length || !/^curl(?:\.exe)?$/i.test(tokens[0])) {
      return { ok: false, error: "Could not parse cURL command." };
    }
    let explicitMethod = null;
    let isHead = false;
    let forceGet = false;
    let url = "";
    const headers = [];
    const dataParts = [];
    const urlEncodedParts = [];
    const formFields = [];
    let isJsonFlag = false;
    let auth = null;
    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      const next = () => i + 1 < tokens.length ? tokens[++i] : "";
      if (tok === "--") {
        if (i + 1 < tokens.length && !url) {
          url = tokens[i + 1];
        }
        break;
      }
      if (tok === "-X" || tok === "--request") {
        explicitMethod = next().trim().toUpperCase();
        continue;
      }
      if (tok.startsWith("-X") && tok.length > 2) {
        explicitMethod = tok.slice(2).trim().toUpperCase();
        continue;
      }
      if (tok.startsWith("--request=")) {
        explicitMethod = tok.slice("--request=".length).trim().toUpperCase();
        continue;
      }
      if (tok === "--url") {
        url = next().trim();
        continue;
      }
      if (tok.startsWith("--url=")) {
        url = tok.slice("--url=".length).trim();
        continue;
      }
      if (tok === "-I" || tok === "--head") {
        isHead = true;
        continue;
      }
      if (tok === "-G" || tok === "--get") {
        forceGet = true;
        continue;
      }
      if (tok === "-H" || tok === "--header") {
        const rawH = next();
        const colonIdx = rawH.indexOf(":");
        if (colonIdx > 0) {
          const key = rawH.slice(0, colonIdx).trim();
          const value = rawH.slice(colonIdx + 1).trim();
          headers.push({ key, value, enabled: true });
        }
        continue;
      }
      if (tok.startsWith("--header=")) {
        const rawH = tok.slice("--header=".length);
        const colonIdx = rawH.indexOf(":");
        if (colonIdx > 0) {
          headers.push({
            key: rawH.slice(0, colonIdx).trim(),
            value: rawH.slice(colonIdx + 1).trim(),
            enabled: true
          });
        }
        continue;
      }
      if (tok === "-A" || tok === "--user-agent") {
        headers.push({ key: "User-Agent", value: next(), enabled: true });
        continue;
      }
      if (tok === "-e" || tok === "--referer") {
        headers.push({ key: "Referer", value: next(), enabled: true });
        continue;
      }
      if (tok === "-b" || tok === "--cookie") {
        headers.push({ key: "Cookie", value: next(), enabled: true });
        continue;
      }
      if (tok === "-u" || tok === "--user") {
        const creds = next();
        const colonIdx = creds.indexOf(":");
        if (colonIdx >= 0) {
          auth = {
            type: "basic",
            config: {
              username: creds.slice(0, colonIdx),
              password: creds.slice(colonIdx + 1)
            }
          };
        } else {
          auth = {
            type: "basic",
            config: { username: creds, password: "" }
          };
        }
        continue;
      }
      if (tok === "--oauth2-bearer") {
        auth = { type: "bearer", config: { token: next() } };
        continue;
      }
      if (tok === "--json") {
        isJsonFlag = true;
        dataParts.push(next());
        continue;
      }
      if (tok.startsWith("--json=")) {
        isJsonFlag = true;
        dataParts.push(tok.slice("--json=".length));
        continue;
      }
      if (tok === "-d" || tok === "--data" || tok === "--data-raw" || tok === "--data-binary" || tok === "--data-ascii") {
        dataParts.push(next());
        continue;
      }
      if (tok.startsWith("--data=") || tok.startsWith("--data-raw=") || tok.startsWith("--data-binary=") || tok.startsWith("--data-ascii=")) {
        dataParts.push(tok.slice(tok.indexOf("=") + 1));
        continue;
      }
      if (tok === "--data-urlencode") {
        urlEncodedParts.push(next());
        continue;
      }
      if (tok.startsWith("--data-urlencode=")) {
        urlEncodedParts.push(tok.slice("--data-urlencode=".length));
        continue;
      }
      if (tok === "-F" || tok === "--form") {
        formFields.push(parseFormField(next(), false));
        continue;
      }
      if (tok === "--form-string") {
        formFields.push(parseFormField(next(), true));
        continue;
      }
      if (IGNORED_FLAGS_WITH_VALUE.has(tok)) {
        next();
        continue;
      }
      if (tok.startsWith("-")) {
        continue;
      }
      if (!url) {
        url = tok.trim();
      }
    }
    if (!url) {
      return { ok: false, error: "No URL found in cURL command." };
    }
    if (isJsonFlag) {
      const hasContentType = headers.some((h) => h.key.toLowerCase() === "content-type");
      const hasAccept = headers.some((h) => h.key.toLowerCase() === "accept");
      if (!hasContentType) {
        headers.push({ key: "Content-Type", value: "application/json", enabled: true });
      }
      if (!hasAccept) {
        headers.push({ key: "Accept", value: "application/json", enabled: true });
      }
    }
    const finalHeaders = [];
    for (const h of headers) {
      if (!auth && h.key.toLowerCase() === "authorization") {
        const bearerMatch = /^Bearer\s+(.+)$/i.exec(h.value);
        if (bearerMatch) {
          auth = { type: "bearer", config: { token: bearerMatch[1].trim() } };
          continue;
        }
        const basicMatch = /^Basic\s+(.+)$/i.exec(h.value);
        if (basicMatch) {
          const decoded = decodeBase64Utf8(basicMatch[1].trim());
          if (decoded !== null && decoded.includes(":")) {
            const idx = decoded.indexOf(":");
            auth = {
              type: "basic",
              config: {
                username: decoded.slice(0, idx),
                password: decoded.slice(idx + 1)
              }
            };
            continue;
          }
        }
      }
      finalHeaders.push(h);
    }
    const contentTypeHeader = finalHeaders.find(
      (h) => h.key.toLowerCase() === "content-type"
    );
    const contentType = contentTypeHeader ? contentTypeHeader.value : "";
    const hasBodyData = dataParts.length > 0 || urlEncodedParts.length > 0 || formFields.length > 0;
    let method = explicitMethod;
    if (!method) {
      if (isHead) {
        method = "HEAD";
      } else if (forceGet) {
        method = "GET";
      } else if (hasBodyData) {
        method = "POST";
      } else {
        method = "GET";
      }
    }
    if (!VALID_METHODS.has(method)) {
      method = "GET";
    }
    const body = createEmptyBody();
    if (forceGet && (dataParts.length > 0 || urlEncodedParts.length > 0)) {
      const allQueryParts = [...dataParts, ...urlEncodedParts].filter(Boolean);
      if (allQueryParts.length > 0) {
        const sep = url.includes("?") ? "&" : "?";
        url = `${url}${sep}${allQueryParts.join("&")}`;
      }
    } else if (formFields.length > 0) {
      body.mode = "form-data";
      body.formData = formFields;
    } else if (urlEncodedParts.length > 0 || dataParts.length > 0 && contentType.toLowerCase().includes("application/x-www-form-urlencoded")) {
      const combined = [...dataParts, ...urlEncodedParts].join("&");
      const pairs = parseUrlEncodedPairs(combined);
      body.mode = "x-www-form-urlencoded";
      body.urlencoded = pairs.length ? pairs : [{ enabled: true, key: "", value: "" }];
    } else if (dataParts.length > 0) {
      const rawText = dataParts.join("&");
      body.mode = "raw";
      body.raw = rawText;
      body.rawFormat = isJsonFlag ? "json" : detectRawFormat(contentType, rawText);
    }
    return {
      ok: true,
      request: {
        method,
        url,
        headers: finalHeaders,
        auth: auth || { type: "noauth", config: {} },
        body
      }
    };
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.CurlParser = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
