/**
 * @fileoverview Multi-format API collection importer and zero-dependency YAML parser.
 *
 * Imports Postman Collection v2.0/v2.1 JSON, OpenAPI 3.0/3.1 (JSON or YAML),
 * Swagger 2.0 (JSON or YAML), HAR 1.2 JSON, and Postman Lightweight native format
 * into normalized internal collections, and merges them into LocalStore data in
 * `"create"` or `"overwrite"` mode.
 *
 * @example
 * // Node.js
 * const ImportCollection = require("./import-collection.js");
 * const res = ImportCollection.parseImportCollection(yamlOrJsonText);
 * if (res.ok) {
 *   const merged = ImportCollection.mergeImportedCollection(localData, res.collection, "create");
 * }
 *
 * @example
 * // Browser global
 * const parsed = window.ImportCollection.parsePostmanCollection(jsonString);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ImportCollection = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  let idCounter = 0;

  function generateId(prefix = "local") {
    idCounter += 1;
    const safePrefix =
      String(prefix || "local")
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, "-") || "local";
    const rand = Math.random().toString(36).slice(2, 6);
    return `${safePrefix}-${Date.now()}-${idCounter.toString(36)}-${rand}`;
  }

  function deepClone(value) {
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (value instanceof Date) {
      return new Date(value.getTime());
    }
    if (Array.isArray(value)) {
      return value.map((entry) => deepClone(entry));
    }
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = deepClone(value[key]);
    }
    return copy;
  }

  function extractDescriptionText(desc) {
    if (!desc) return "";
    if (typeof desc === "string") return desc;
    if (typeof desc === "object" && typeof desc.content === "string") {
      return desc.content;
    }
    return "";
  }

  function extractUrlString(rawUrl) {
    if (typeof rawUrl === "string") return rawUrl;
    if (rawUrl && typeof rawUrl === "object") {
      if (typeof rawUrl.raw === "string") return rawUrl.raw;
      const protocol = rawUrl.protocol ? `${rawUrl.protocol}://` : "";
      const host = Array.isArray(rawUrl.host)
        ? rawUrl.host.join(".")
        : String(rawUrl.host || "");
      const port = rawUrl.port ? `:${rawUrl.port}` : "";
      const path = Array.isArray(rawUrl.path)
        ? rawUrl.path.join("/")
        : String(rawUrl.path || "");
      const base = `${protocol}${host}${port}${path ? `/${path.replace(/^\/+/, "")}` : ""}`;
      if (Array.isArray(rawUrl.query) && rawUrl.query.length > 0) {
        const pairs = rawUrl.query
          .filter((p) => p && !p.disabled && p.enabled !== false && (p.key || p.name))
          .map(
            (p) =>
              `${encodeURIComponent(String(p.key ?? p.name ?? ""))}=${encodeURIComponent(String(p.value ?? ""))}`
          );
        if (pairs.length > 0) {
          return `${base}?${pairs.join("&")}${rawUrl.hash ? `#${rawUrl.hash}` : ""}`;
        }
      }
      return `${base}${rawUrl.hash ? `#${rawUrl.hash}` : ""}`;
    }
    return "";
  }

  function normalizeHeaders(rawHeaders) {
    if (!rawHeaders) return [];
    if (Array.isArray(rawHeaders)) {
      return rawHeaders
        .filter((h) => h && (h.key !== undefined || h.name !== undefined))
        .map((h) => {
          const entry = {
            key: String(h.key ?? h.name ?? ""),
            value: String(h.value ?? ""),
          };
          if (h.disabled === true || h.enabled === false) {
            entry.disabled = true;
          }
          const desc = extractDescriptionText(h.description);
          if (desc) entry.description = desc;
          return entry;
        })
        .filter((h) => h.key !== "");
    }
    if (typeof rawHeaders === "object") {
      return Object.entries(rawHeaders).map(([key, value]) => ({
        key: String(key),
        value: typeof value === "string" ? value : JSON.stringify(value ?? ""),
      }));
    }
    return [];
  }

  function normalizeQueryParams(rawParams) {
    if (!rawParams) return [];
    if (Array.isArray(rawParams)) {
      return rawParams
        .filter((p) => p && (p.key !== undefined || p.name !== undefined))
        .map((p) => {
          const entry = {
            key: String(p.key ?? p.name ?? ""),
            value: String(p.value ?? ""),
          };
          if (p.disabled === true || p.enabled === false) {
            entry.disabled = true;
          }
          const desc = extractDescriptionText(p.description);
          if (desc) entry.description = desc;
          return entry;
        })
        .filter((p) => p.key !== "" || p.value !== "");
    }
    if (typeof rawParams === "object") {
      return Object.entries(rawParams).map(([key, value]) => ({
        key: String(key),
        value: String(value ?? ""),
      }));
    }
    return [];
  }

  function normalizeBody(rawBody) {
    if (!rawBody) return null;

    if (typeof rawBody === "string") {
      if (!rawBody) return null;
      return {
        mode: "raw",
        raw: rawBody,
      };
    }

    if (typeof rawBody !== "object") return null;

    const mode = String(rawBody.mode ?? rawBody.type ?? "").toLowerCase();
    if (mode === "none") return null;

    if (mode === "formdata" || mode === "form-data") {
      const rows = Array.isArray(rawBody.formdata)
        ? rawBody.formdata
        : Array.isArray(rawBody.formData)
          ? rawBody.formData
          : Array.isArray(rawBody.content)
            ? rawBody.content
            : [];
      const formdata = rows
        .filter((r) => r && (r.key || r.value || r.src))
        .map((r) => {
          const item = {
            key: String(r.key ?? ""),
            type: r.type === "file" ? "file" : "text",
          };
          if (item.type === "file") {
            item.src = r.src ?? r.file?.name ?? null;
          } else {
            item.value = String(r.value ?? "");
          }
          if (r.disabled === true || r.enabled === false) {
            item.disabled = true;
          }
          const desc = extractDescriptionText(r.description);
          if (desc) item.description = desc;
          return item;
        });
      return { mode: "formdata", formdata };
    }

    if (mode === "urlencoded" || mode === "x-www-form-urlencoded") {
      const rows = Array.isArray(rawBody.urlencoded)
        ? rawBody.urlencoded
        : Array.isArray(rawBody.content)
          ? rawBody.content
          : [];
      const urlencoded = rows
        .filter((r) => r && (r.key || r.value))
        .map((r) => {
          const item = {
            key: String(r.key ?? ""),
            value: String(r.value ?? ""),
          };
          if (r.disabled === true || r.enabled === false) {
            item.disabled = true;
          }
          const desc = extractDescriptionText(r.description);
          if (desc) item.description = desc;
          return item;
        });
      return { mode: "urlencoded", urlencoded };
    }

    if (mode === "graphql") {
      const gql = rawBody.graphql || rawBody.content || {};
      const variables =
        typeof gql.variables === "string"
          ? gql.variables
          : gql.variables
            ? JSON.stringify(gql.variables, null, 2)
            : "";
      return {
        mode: "graphql",
        graphql: {
          query: String(gql.query ?? ""),
          variables,
        },
      };
    }

    if (mode === "file" || mode === "binary") {
      const src = rawBody.file?.src ?? rawBody.binary?.name ?? rawBody.src ?? null;
      return {
        mode: "file",
        file: { src },
      };
    }

    const rawText =
      typeof rawBody.raw === "string"
        ? rawBody.raw
        : typeof rawBody.content === "string"
          ? rawBody.content
          : "";

    if (!rawText && mode !== "raw") return null;

    const result = {
      mode: "raw",
      raw: rawText,
    };
    if (rawBody.options && typeof rawBody.options === "object") {
      result.options = deepClone(rawBody.options);
    }
    return result;
  }

  function normalizeAuth(rawAuth) {
    if (!rawAuth || typeof rawAuth !== "object") return null;
    const type = String(rawAuth.type || "").trim();
    if (!type) return null;
    return deepClone(rawAuth);
  }

  function extractScriptText(entry) {
    if (!entry) return "";
    if (typeof entry === "string") return entry;
    if (Array.isArray(entry)) return entry.join("\n");
    if (typeof entry.code === "string") return entry.code;
    if (typeof entry.script === "string") return entry.script;
    if (Array.isArray(entry.exec)) return entry.exec.join("\n");
    if (typeof entry.exec === "string") return entry.exec;
    if (entry.script && Array.isArray(entry.script.exec)) {
      return entry.script.exec.join("\n");
    }
    if (entry.script && typeof entry.script.exec === "string") {
      return entry.script.exec;
    }
    return "";
  }

  function normalizeScripts(item) {
    if (!item || typeof item !== "object") return null;
    let beforeRequest = "";
    let afterResponse = "";

    if (item.scripts) {
      if (Array.isArray(item.scripts)) {
        for (const s of item.scripts) {
          const kind = String(s.type || s.listen || "").toLowerCase();
          const code = extractScriptText(s);
          if (
            kind === "beforerequest" ||
            kind === "before_request" ||
            kind === "prerequest"
          ) {
            beforeRequest = code;
          } else if (
            kind === "afterresponse" ||
            kind === "after_response" ||
            kind === "test"
          ) {
            afterResponse = code;
          }
        }
      } else if (typeof item.scripts === "object") {
        beforeRequest = extractScriptText(
          item.scripts.beforeRequest ??
            item.scripts.prerequest ??
            item.scripts.before_request
        );
        afterResponse = extractScriptText(
          item.scripts.afterResponse ??
            item.scripts.test ??
            item.scripts.after_response
        );
      }
    }

    if (Array.isArray(item.event)) {
      for (const ev of item.event) {
        if (!ev || typeof ev !== "object") continue;
        const listen = String(ev.listen || "").toLowerCase();
        const code = extractScriptText(ev.script || ev);
        if (listen === "prerequest" && !beforeRequest) {
          beforeRequest = code;
        } else if (listen === "test" && !afterResponse) {
          afterResponse = code;
        }
      }
    }

    if (!beforeRequest.trim() && !afterResponse.trim()) {
      return null;
    }

    const scripts = {};
    if (beforeRequest.trim()) scripts.beforeRequest = beforeRequest;
    if (afterResponse.trim()) scripts.afterResponse = afterResponse;
    return scripts;
  }

  function normalizeVariables(rawVars) {
    if (!rawVars) return [];
    if (Array.isArray(rawVars)) {
      return rawVars
        .filter((v) => v && v.key)
        .map((v) => {
          const entry = {
            key: String(v.key),
            value: String(v.value ?? ""),
            type: v.type || "string",
          };
          if (v.disabled === true || v.enabled === false) {
            entry.disabled = true;
          }
          const desc = extractDescriptionText(v.description);
          if (desc) entry.description = desc;
          return entry;
        });
    }
    if (typeof rawVars === "object") {
      return Object.entries(rawVars).map(([key, value]) => ({
        key: String(key),
        value: String(value ?? ""),
        type: "string",
      }));
    }
    return [];
  }

  function convertEntry(entry, stats) {
    if (!entry || typeof entry !== "object") return null;

    const isFolder =
      entry.$kind === "folder" ||
      (Array.isArray(entry.item) && !entry.request && !entry.method) ||
      (Array.isArray(entry.items) && !entry.request && !entry.method);

    if (isFolder) {
      stats.folders += 1;
      const rawChildren = Array.isArray(entry.item)
        ? entry.item
        : Array.isArray(entry.items)
          ? entry.items
          : [];
      const children = rawChildren
        .map((child) => convertEntry(child, stats))
        .filter(Boolean);

      return {
        id: generateId("local-fld"),
        name: String(entry.name || "Untitled Folder").trim() || "Untitled Folder",
        $kind: "folder",
        isLocal: true,
        description: extractDescriptionText(entry.description) || null,
        auth: normalizeAuth(entry.auth),
        scripts: normalizeScripts(entry),
        items: children,
      };
    }

    const req = entry.request && typeof entry.request === "object" ? entry.request : null;
    const isRequest =
      Boolean(req) || entry.$kind === "http-request" || Boolean(entry.method);

    if (!isRequest) return null;

    stats.requests += 1;
    const method = String(req?.method ?? entry.method ?? "GET").toUpperCase();
    const rawUrl = req?.url ?? entry.url ?? "";
    const url = extractUrlString(rawUrl);
    const headers = normalizeHeaders(entry.headers ?? req?.header ?? req?.headers);
    const queryParams = normalizeQueryParams(
      entry.queryParams ?? (rawUrl && typeof rawUrl === "object" ? rawUrl.query : null)
    );
    const body = normalizeBody(entry.body ?? req?.body);
    const auth = normalizeAuth(entry.auth ?? req?.auth);
    const description =
      extractDescriptionText(entry.description ?? req?.description) || null;
    const scripts = normalizeScripts(entry);

    return {
      id: generateId("local-req"),
      name: String(entry.name || "Untitled Request").trim() || "Untitled Request",
      $kind: "http-request",
      isLocal: true,
      method,
      url,
      headers,
      queryParams,
      body,
      auth,
      description,
      scripts,
    };
  }

  // =========================================================================
  // Lightweight zero-dependency YAML parser (OpenAPI 3.x / Swagger 2.0)
  // =========================================================================

  function stripYamlComment(line) {
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inDouble) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inDouble = false;
        }
      } else if (inSingle) {
        if (ch === "'") {
          if (line[i + 1] === "'") {
            i += 1;
          } else {
            inSingle = false;
          }
        }
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function splitFlowItems(str) {
    const items = [];
    let current = "";
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let escaped = false;

    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (inDouble) {
        current += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inDouble = false;
        }
      } else if (inSingle) {
        current += ch;
        if (ch === "'") {
          if (str[i + 1] === "'") {
            current += "'";
            i += 1;
          } else {
            inSingle = false;
          }
        }
      } else {
        if (ch === '"') {
          inDouble = true;
          current += ch;
        } else if (ch === "'") {
          inSingle = true;
          current += ch;
        } else if (ch === "[" || ch === "{") {
          depth += 1;
          current += ch;
        } else if (ch === "]" || ch === "}") {
          depth -= 1;
          if (depth < 0) {
            throw new Error("Unexpected closing bracket in flow collection");
          }
          current += ch;
        } else if (ch === "," && depth === 0) {
          items.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
    }
    if (inSingle || inDouble || depth !== 0) {
      throw new Error("Unclosed quote or bracket in flow collection");
    }
    if (current.trim() !== "") {
      items.push(current.trim());
    }
    return items;
  }

  function findMappingColon(str) {
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    let depth = 0;
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (inDouble) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inDouble = false;
        }
      } else if (inSingle) {
        if (ch === "'") {
          if (str[i + 1] === "'") {
            i += 1;
          } else {
            inSingle = false;
          }
        }
      } else {
        if (ch === '"') {
          inDouble = true;
        } else if (ch === "'") {
          inSingle = true;
        } else if (ch === "[" || ch === "{") {
          depth += 1;
        } else if (ch === "]" || ch === "}") {
          depth -= 1;
        } else if (ch === ":" && depth === 0) {
          const next = str[i + 1];
          if (next === undefined || next === " " || next === "\t") {
            return i;
          }
        }
      }
    }
    return -1;
  }

  function unquoteYamlKey(rawKey) {
    const trimmed = rawKey.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
    ) {
      return String(parseYamlScalar(trimmed));
    }
    return trimmed;
  }

  function parseYamlScalar(raw) {
    const str = raw.trim();
    if (str === "" || str === "null" || str === "Null" || str === "NULL" || str === "~") {
      return null;
    }
    if (str === "true" || str === "True" || str === "TRUE") {
      return true;
    }
    if (str === "false" || str === "False" || str === "FALSE") {
      return false;
    }
    if (str.startsWith('"')) {
      if (!str.endsWith('"') || str.length < 2) {
        throw new Error("Unclosed double-quoted string");
      }
      try {
        return JSON.parse(str);
      } catch {
        return str.slice(1, -1).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
    }
    if (str.startsWith("'")) {
      if (!str.endsWith("'") || str.length < 2) {
        throw new Error("Unclosed single-quoted string");
      }
      return str.slice(1, -1).replace(/''/g, "'");
    }
    if (str.startsWith("[")) {
      if (!str.endsWith("]")) {
        throw new Error("Unclosed flow sequence");
      }
      const inner = str.slice(1, -1).trim();
      if (!inner) return [];
      return splitFlowItems(inner).map((item) => parseYamlScalar(item));
    }
    if (str.startsWith("{")) {
      if (!str.endsWith("}")) {
        throw new Error("Unclosed flow mapping");
      }
      const inner = str.slice(1, -1).trim();
      if (!inner) return {};
      const obj = {};
      for (const pair of splitFlowItems(inner)) {
        const colonIdx = findMappingColon(pair);
        if (colonIdx === -1) {
          throw new Error(`Invalid flow mapping entry: ${pair}`);
        }
        const key = unquoteYamlKey(pair.slice(0, colonIdx));
        const val = pair.slice(colonIdx + 1).trim();
        obj[key] = val === "" ? null : parseYamlScalar(val);
      }
      return obj;
    }
    if (/^[+-]?(?:0|[1-9][0-9]*)$/.test(str)) {
      return Number(str);
    }
    if (/^[+-]?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(str) || /^[+-]?\d+[eE][+-]?\d+$/.test(str)) {
      return Number(str);
    }
    return str;
  }

  /**
   * Parse a YAML string into plain JavaScript values (objects, arrays, strings, numbers,
   * booleans, and `null`). Supports block mappings/sequences, flow `[...]` / `{...}`,
   * quoted scalars, comments, and literal (`|`) / folded (`>`) multiline blocks.
   *
   * @param {string} text - Raw YAML document string.
   * @returns {*} Parsed JavaScript value, or `null` for an empty document.
   * @throws {Error} When `text` is not a string or contains invalid YAML syntax.
   * @example
   * parseYaml("openapi: 3.0.3\ninfo:\n  title: Demo");
   * // => { openapi: "3.0.3", info: { title: "Demo" } }
   */
  function parseYaml(text) {
    if (typeof text !== "string") {
      throw new Error("YAML input must be a string");
    }
    const rawLines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const lines = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const raw = rawLines[i];
      const noComment = stripYamlComment(raw);
      const trimmed = noComment.trim();
      if (!trimmed || trimmed === "---" || trimmed === "...") {
        lines.push({ indent: -1, content: "", raw, empty: true });
        continue;
      }
      const indentMatch = raw.match(/^( *)/);
      const indent = indentMatch ? indentMatch[1].length : 0;
      lines.push({ indent, content: trimmed, raw, empty: false });
    }

    let pos = 0;

    function skipEmpty() {
      while (pos < lines.length && lines[pos].empty) {
        pos += 1;
      }
    }

    function parseMultilineBlock(indicator, parentIndent) {
      const folded = indicator[0] === ">";
      const chomp = indicator.includes("-") ? "strip" : indicator.includes("+") ? "keep" : "clip";
      const blockLines = [];
      let blockIndent = null;

      while (pos < lines.length) {
        const line = lines[pos];
        if (line.raw.trim() === "") {
          blockLines.push("");
          pos += 1;
          continue;
        }
        const indentMatch = line.raw.match(/^( *)/);
        const lineIndent = indentMatch ? indentMatch[1].length : 0;
        if (lineIndent <= parentIndent) {
          break;
        }
        if (blockIndent === null) {
          blockIndent = lineIndent;
        }
        blockLines.push(line.raw.slice(Math.min(blockIndent, lineIndent)));
        pos += 1;
      }

      while (blockLines.length > 0 && blockLines[blockLines.length - 1] === "" && chomp !== "keep") {
        blockLines.pop();
      }

      let result;
      if (folded) {
        result = blockLines.reduce((acc, cur, idx) => {
          if (idx === 0) return cur;
          if (cur === "" || blockLines[idx - 1] === "") {
            return `${acc}\n${cur}`;
          }
          return `${acc} ${cur}`;
        }, "");
      } else {
        result = blockLines.join("\n");
      }

      if (chomp === "clip" && result.length > 0) {
        result += "\n";
      }
      return result;
    }

    function parseBlock(minIndent) {
      skipEmpty();
      if (pos >= lines.length) return null;

      const first = lines[pos];
      if (first.indent < minIndent) return null;

      if (first.content === "-" || first.content.startsWith("- ")) {
        return parseSequence(first.indent);
      }

      if (findMappingColon(first.content) !== -1) {
        return parseMapping(first.indent);
      }

      pos += 1;
      return parseYamlScalar(first.content);
    }

    function parseSequence(seqIndent) {
      const arr = [];
      while (pos < lines.length) {
        skipEmpty();
        if (pos >= lines.length) break;
        const line = lines[pos];
        if (line.indent !== seqIndent) break;
        if (!(line.content === "-" || line.content.startsWith("- "))) break;

        const rest = line.content.slice(1).trim();
        pos += 1;

        if (!rest) {
          skipEmpty();
          if (pos < lines.length && lines[pos].indent > seqIndent) {
            arr.push(parseBlock(lines[pos].indent));
          } else {
            arr.push(null);
          }
          continue;
        }

        if (/^[|>][+-]?$/.test(rest)) {
          arr.push(parseMultilineBlock(rest, seqIndent));
          continue;
        }

        const colonIdx = findMappingColon(rest);
        if (colonIdx !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
          const itemIndent = seqIndent + 2;
          const obj = {};
          const key = unquoteYamlKey(rest.slice(0, colonIdx));
          const valStr = rest.slice(colonIdx + 1).trim();
          if (!valStr) {
            skipEmpty();
            if (pos < lines.length && lines[pos].indent > itemIndent) {
              obj[key] = parseBlock(lines[pos].indent);
            } else {
              obj[key] = null;
            }
          } else if (/^[|>][+-]?$/.test(valStr)) {
            obj[key] = parseMultilineBlock(valStr, itemIndent);
          } else {
            obj[key] = parseYamlScalar(valStr);
          }

          // Continue reading sibling keys of this inline mapping
          while (pos < lines.length) {
            skipEmpty();
            if (pos >= lines.length) break;
            const nextLine = lines[pos];
            if (nextLine.indent < itemIndent) break;
            if (nextLine.indent === itemIndent && findMappingColon(nextLine.content) !== -1) {
              const cIdx = findMappingColon(nextLine.content);
              const k = unquoteYamlKey(nextLine.content.slice(0, cIdx));
              const vStr = nextLine.content.slice(cIdx + 1).trim();
              pos += 1;
              if (!vStr) {
                skipEmpty();
                if (pos < lines.length && lines[pos].indent > itemIndent) {
                  obj[k] = parseBlock(lines[pos].indent);
                } else if (
                  pos < lines.length &&
                  lines[pos].indent === itemIndent &&
                  (lines[pos].content === "-" || lines[pos].content.startsWith("- "))
                ) {
                  obj[k] = parseSequence(itemIndent);
                } else {
                  obj[k] = null;
                }
              } else if (/^[|>][+-]?$/.test(vStr)) {
                obj[k] = parseMultilineBlock(vStr, itemIndent);
              } else {
                obj[k] = parseYamlScalar(vStr);
              }
            } else {
              break;
            }
          }
          arr.push(obj);
          continue;
        }

        arr.push(parseYamlScalar(rest));
      }
      return arr;
    }

    function parseMapping(mapIndent) {
      const obj = {};
      while (pos < lines.length) {
        skipEmpty();
        if (pos >= lines.length) break;
        const line = lines[pos];
        if (line.indent !== mapIndent) break;
        if (line.content === "-" || line.content.startsWith("- ")) break;

        const colonIdx = findMappingColon(line.content);
        if (colonIdx === -1) break;

        const key = unquoteYamlKey(line.content.slice(0, colonIdx));
        const valStr = line.content.slice(colonIdx + 1).trim();
        pos += 1;

        if (!valStr) {
          skipEmpty();
          if (pos < lines.length && lines[pos].indent > mapIndent) {
            obj[key] = parseBlock(lines[pos].indent);
          } else if (
            pos < lines.length &&
            lines[pos].indent === mapIndent &&
            (lines[pos].content === "-" || lines[pos].content.startsWith("- "))
          ) {
            obj[key] = parseSequence(mapIndent);
          } else {
            obj[key] = null;
          }
        } else if (/^[|>][+-]?$/.test(valStr)) {
          obj[key] = parseMultilineBlock(valStr, mapIndent);
        } else {
          obj[key] = parseYamlScalar(valStr);
        }
      }
      return obj;
    }

    skipEmpty();
    if (pos >= lines.length) return null;
    return parseBlock(0);
  }

  // =========================================================================
  // OpenAPI 3.0/3.1, Swagger 2.0, and HAR 1.2 converters
  // =========================================================================

  const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

  function resolveRef(root, obj, seen = new Set()) {
    if (!obj || typeof obj !== "object" || typeof obj.$ref !== "string") {
      return obj;
    }
    const ref = obj.$ref;
    if (!ref.startsWith("#/") || seen.has(ref)) {
      return obj;
    }
    seen.add(ref);
    const parts = ref
      .slice(2)
      .split("/")
      .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    let cur = root;
    for (const part of parts) {
      if (cur && typeof cur === "object" && part in cur) {
        cur = cur[part];
      } else {
        return obj;
      }
    }
    return resolveRef(root, cur, seen);
  }

  function generateSchemaExample(root, rawSchema, depth = 0) {
    if (!rawSchema || typeof rawSchema !== "object" || depth > 8) {
      return null;
    }
    const schema = resolveRef(root, rawSchema);
    if (!schema || typeof schema !== "object") return null;

    if (schema.example !== undefined) return deepClone(schema.example);
    if (schema.default !== undefined) return deepClone(schema.default);
    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      return schema.enum[0];
    }

    if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
      const merged = {};
      for (const sub of schema.allOf) {
        const sample = generateSchemaExample(root, sub, depth + 1);
        if (sample && typeof sample === "object" && !Array.isArray(sample)) {
          Object.assign(merged, sample);
        }
      }
      return merged;
    }

    if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
      return generateSchemaExample(root, schema.oneOf[0], depth + 1);
    }
    if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
      return generateSchemaExample(root, schema.anyOf[0], depth + 1);
    }

    const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    if (type === "object" || (schema.properties && typeof schema.properties === "object")) {
      const out = {};
      const props = schema.properties || {};
      for (const key of Object.keys(props)) {
        out[key] = generateSchemaExample(root, props[key], depth + 1);
      }
      return out;
    }
    if (type === "array" || schema.items) {
      return [generateSchemaExample(root, schema.items, depth + 1)];
    }
    if (type === "integer" || type === "number") return 0;
    if (type === "boolean") return false;
    if (type === "string") {
      if (schema.format === "email") return "user@example.com";
      if (schema.format === "date") return "2024-01-01";
      if (schema.format === "date-time") return "2024-01-01T00:00:00Z";
      if (schema.format === "uuid") return "00000000-0000-0000-0000-000000000000";
      return "string";
    }
    return {};
  }

  function extractMediaTypeExample(root, mediaObj) {
    if (!mediaObj || typeof mediaObj !== "object") return null;
    if (mediaObj.example !== undefined) return mediaObj.example;
    if (mediaObj.examples && typeof mediaObj.examples === "object") {
      const firstKey = Object.keys(mediaObj.examples)[0];
      if (firstKey) {
        const ex = resolveRef(root, mediaObj.examples[firstKey]);
        if (ex && ex.value !== undefined) return ex.value;
      }
    }
    if (mediaObj.schema) {
      return generateSchemaExample(root, mediaObj.schema);
    }
    return null;
  }

  function buildOpenApi3Body(root, rawRequestBody) {
    const reqBody = resolveRef(root, rawRequestBody);
    if (!reqBody || typeof reqBody !== "object" || !reqBody.content || typeof reqBody.content !== "object") {
      return null;
    }
    const content = reqBody.content;
    const jsonKey = Object.keys(content).find((k) => k.toLowerCase().includes("application/json") || k.toLowerCase().endsWith("+json"));
    if (jsonKey) {
      const sample = extractMediaTypeExample(root, content[jsonKey]);
      const raw = typeof sample === "string" ? sample : JSON.stringify(sample ?? {}, null, 2);
      return {
        mode: "raw",
        raw,
        options: { raw: { language: "json" } },
      };
    }

    const urlEncKey = Object.keys(content).find((k) => k.toLowerCase().includes("application/x-www-form-urlencoded"));
    if (urlEncKey) {
      const schema = resolveRef(root, content[urlEncKey]?.schema);
      const props = schema && typeof schema.properties === "object" ? schema.properties : {};
      const urlencoded = Object.keys(props).map((key) => {
        const val = generateSchemaExample(root, props[key]);
        return {
          key,
          value: val === null || val === undefined ? "" : typeof val === "object" ? JSON.stringify(val) : String(val),
        };
      });
      return { mode: "urlencoded", urlencoded };
    }

    const formKey = Object.keys(content).find((k) => k.toLowerCase().includes("multipart/form-data"));
    if (formKey) {
      const schema = resolveRef(root, content[formKey]?.schema);
      const props = schema && typeof schema.properties === "object" ? schema.properties : {};
      const formdata = Object.keys(props).map((key) => {
        const prop = resolveRef(root, props[key]) || {};
        if (prop.format === "binary" || prop.format === "base64") {
          return { key, type: "file", src: null };
        }
        const val = generateSchemaExample(root, prop);
        return {
          key,
          type: "text",
          value: val === null || val === undefined ? "" : typeof val === "object" ? JSON.stringify(val) : String(val),
        };
      });
      return { mode: "formdata", formdata };
    }

    const firstKey = Object.keys(content)[0];
    if (firstKey) {
      const sample = extractMediaTypeExample(root, content[firstKey]);
      if (sample !== null && sample !== undefined) {
        return {
          mode: "raw",
          raw: typeof sample === "string" ? sample : JSON.stringify(sample, null, 2),
        };
      }
    }
    return null;
  }

  function groupEndpointsByTag(endpoints, stats) {
    const rootItems = [];
    const folderMap = new Map();

    for (const { tag, request } of endpoints) {
      stats.requests += 1;
      if (tag) {
        if (!folderMap.has(tag)) {
          stats.folders += 1;
          const folder = {
            id: generateId("local-fld"),
            name: tag,
            $kind: "folder",
            isLocal: true,
            description: null,
            auth: null,
            scripts: null,
            items: [],
          };
          folderMap.set(tag, folder);
          rootItems.push(folder);
        }
        folderMap.get(tag).items.push(request);
      } else {
        rootItems.push(request);
      }
    }
    return rootItems;
  }

  function parseOpenApi3(doc) {
    const name = String(doc.info?.title || "").trim() || "Imported OpenAPI";
    const description = extractDescriptionText(doc.info?.description) || null;
    const rawServerUrl =
      Array.isArray(doc.servers) && doc.servers[0] && typeof doc.servers[0].url === "string"
        ? doc.servers[0].url.trim().replace(/\/+$/, "")
        : "";
    const variables = [{ key: "baseUrl", value: rawServerUrl, type: "string" }];

    const endpoints = [];
    const paths = doc.paths && typeof doc.paths === "object" ? doc.paths : {};

    for (const pathKey of Object.keys(paths)) {
      const pathItem = paths[pathKey];
      if (!pathItem || typeof pathItem !== "object") continue;
      const pathParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

      for (const methodKey of HTTP_METHODS) {
        const op = pathItem[methodKey];
        if (!op || typeof op !== "object") continue;

        const method = methodKey.toUpperCase();
        const opName =
          String(op.summary || op.operationId || `${method} ${pathKey}`).trim();
        const allParams = [
          ...pathParams,
          ...(Array.isArray(op.parameters) ? op.parameters : []),
        ].map((p) => resolveRef(doc, p));

        const queryParams = [];
        const headers = [];
        for (const p of allParams) {
          if (!p || typeof p !== "object" || !p.name) continue;
          const sampleVal =
            p.example !== undefined
              ? p.example
              : p.schema
                ? generateSchemaExample(doc, p.schema)
                : "";
          const valueStr =
            sampleVal === null || sampleVal === undefined
              ? ""
              : typeof sampleVal === "object"
                ? JSON.stringify(sampleVal)
                : String(sampleVal);
          const entry = { key: String(p.name), value: valueStr };
          if (p.description) entry.description = extractDescriptionText(p.description);
          if (p.in === "query") {
            queryParams.push(entry);
          } else if (p.in === "header") {
            headers.push(entry);
          }
        }

        const body = buildOpenApi3Body(doc, op.requestBody);
        const tag = Array.isArray(op.tags) && op.tags[0] ? String(op.tags[0]).trim() : "";

        endpoints.push({
          tag,
          request: {
            id: generateId("local-req"),
            name: opName,
            $kind: "http-request",
            isLocal: true,
            method,
            url: `{{baseUrl}}${pathKey}`,
            headers,
            queryParams,
            body,
            auth: null,
            description: extractDescriptionText(op.description) || null,
            scripts: null,
          },
        });
      }
    }

    const stats = { folders: 0, requests: 0 };
    const items = groupEndpointsByTag(endpoints, stats);

    return {
      ok: true,
      format: "openapi-3",
      collection: {
        id: generateId("local-col"),
        name,
        $kind: "collection",
        isLocal: true,
        description,
        auth: null,
        variables,
        scripts: null,
        items,
      },
      stats,
    };
  }

  function parseSwagger2(doc) {
    const name = String(doc.info?.title || "").trim() || "Imported Swagger";
    const description = extractDescriptionText(doc.info?.description) || null;
    const scheme = Array.isArray(doc.schemes) && doc.schemes[0] ? String(doc.schemes[0]) : "https";
    const host = doc.host ? String(doc.host).trim().replace(/\/+$/, "") : "";
    const basePath = doc.basePath ? String(doc.basePath).trim().replace(/\/+$/, "") : "";
    const baseUrl = host ? `${scheme}://${host}${basePath}` : basePath;
    const variables = [{ key: "baseUrl", value: baseUrl, type: "string" }];

    const endpoints = [];
    const paths = doc.paths && typeof doc.paths === "object" ? doc.paths : {};

    for (const pathKey of Object.keys(paths)) {
      const pathItem = paths[pathKey];
      if (!pathItem || typeof pathItem !== "object") continue;
      const pathParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

      for (const methodKey of HTTP_METHODS) {
        const op = pathItem[methodKey];
        if (!op || typeof op !== "object") continue;

        const method = methodKey.toUpperCase();
        const opName =
          String(op.summary || op.operationId || `${method} ${pathKey}`).trim();
        const allParams = [
          ...pathParams,
          ...(Array.isArray(op.parameters) ? op.parameters : []),
        ].map((p) => resolveRef(doc, p));

        const queryParams = [];
        const headers = [];
        const formParams = [];
        let body = null;

        for (const p of allParams) {
          if (!p || typeof p !== "object") continue;
          if (p.in === "query" && p.name) {
            const val = p.default !== undefined ? String(p.default) : "";
            const entry = { key: String(p.name), value: val };
            if (p.description) entry.description = extractDescriptionText(p.description);
            queryParams.push(entry);
          } else if (p.in === "header" && p.name) {
            const val = p.default !== undefined ? String(p.default) : "";
            const entry = { key: String(p.name), value: val };
            if (p.description) entry.description = extractDescriptionText(p.description);
            headers.push(entry);
          } else if (p.in === "body") {
            const sample = p.schema ? generateSchemaExample(doc, p.schema) : {};
            body = {
              mode: "raw",
              raw: typeof sample === "string" ? sample : JSON.stringify(sample ?? {}, null, 2),
              options: { raw: { language: "json" } },
            };
          } else if (p.in === "formData" && p.name) {
            formParams.push(p);
          }
        }

        if (!body && formParams.length > 0) {
          const consumes = Array.isArray(op.consumes)
            ? op.consumes
            : Array.isArray(doc.consumes)
              ? doc.consumes
              : [];
          const isMultipart =
            formParams.some((p) => p.type === "file") ||
            consumes.some((c) => String(c).toLowerCase().includes("multipart/form-data"));
          if (isMultipart) {
            body = {
              mode: "formdata",
              formdata: formParams.map((p) =>
                p.type === "file"
                  ? { key: String(p.name), type: "file", src: null }
                  : { key: String(p.name), type: "text", value: p.default !== undefined ? String(p.default) : "" }
              ),
            };
          } else {
            body = {
              mode: "urlencoded",
              urlencoded: formParams.map((p) => ({
                key: String(p.name),
                value: p.default !== undefined ? String(p.default) : "",
              })),
            };
          }
        }

        const tag = Array.isArray(op.tags) && op.tags[0] ? String(op.tags[0]).trim() : "";

        endpoints.push({
          tag,
          request: {
            id: generateId("local-req"),
            name: opName,
            $kind: "http-request",
            isLocal: true,
            method,
            url: `{{baseUrl}}${pathKey}`,
            headers,
            queryParams,
            body,
            auth: null,
            description: extractDescriptionText(op.description) || null,
            scripts: null,
          },
        });
      }
    }

    const stats = { folders: 0, requests: 0 };
    const items = groupEndpointsByTag(endpoints, stats);

    return {
      ok: true,
      format: "swagger-2",
      collection: {
        id: generateId("local-col"),
        name,
        $kind: "collection",
        isLocal: true,
        description,
        auth: null,
        variables,
        scripts: null,
        items,
      },
      stats,
    };
  }

  function parseHar(doc) {
    const log = doc.log;
    const pageTitle =
      Array.isArray(log.pages) && log.pages[0] && typeof log.pages[0].title === "string"
        ? log.pages[0].title.trim()
        : "";
    const name = pageTitle || "Imported HAR";
    const description = extractDescriptionText(log.comment) || null;
    const stats = { folders: 0, requests: 0 };
    const items = [];

    for (const entry of log.entries) {
      if (!entry || typeof entry !== "object" || !entry.request || typeof entry.request !== "object") {
        continue;
      }
      const req = entry.request;
      const method = String(req.method || "GET").toUpperCase();
      const url = String(req.url || "");
      let reqName = `${method} ${url}`;
      try {
        const parsedUrl = new URL(url);
        reqName = `${method} ${parsedUrl.pathname || "/"}`;
      } catch {
        // Keep fallback name
      }

      const headers = Array.isArray(req.headers)
        ? req.headers
            .filter((h) => h && h.name && !String(h.name).startsWith(":"))
            .map((h) => ({
              key: String(h.name),
              value: String(h.value ?? ""),
            }))
        : [];

      const queryParams = Array.isArray(req.queryString)
        ? req.queryString
            .filter((q) => q && q.name !== undefined)
            .map((q) => ({
              key: String(q.name),
              value: String(q.value ?? ""),
            }))
        : [];

      let body = null;
      if (req.postData && typeof req.postData === "object") {
        const mime = String(req.postData.mimeType || "").toLowerCase();
        if (Array.isArray(req.postData.params) && req.postData.params.length > 0) {
          if (mime.includes("multipart/form-data")) {
            body = {
              mode: "formdata",
              formdata: req.postData.params.map((p) =>
                p.fileName
                  ? { key: String(p.name || ""), type: "file", src: String(p.fileName) }
                  : { key: String(p.name || ""), type: "text", value: String(p.value ?? "") }
              ),
            };
          } else {
            body = {
              mode: "urlencoded",
              urlencoded: req.postData.params.map((p) => ({
                key: String(p.name || ""),
                value: String(p.value ?? ""),
              })),
            };
          }
        } else if (typeof req.postData.text === "string" && req.postData.text.length > 0) {
          body = {
            mode: "raw",
            raw: req.postData.text,
          };
          if (mime.includes("json")) {
            body.options = { raw: { language: "json" } };
          }
        }
      }

      stats.requests += 1;
      items.push({
        id: generateId("local-req"),
        name: reqName,
        $kind: "http-request",
        isLocal: true,
        method,
        url,
        headers,
        queryParams,
        body,
        auth: null,
        description: extractDescriptionText(entry.comment) || null,
        scripts: null,
      });
    }

    return {
      ok: true,
      format: "har",
      collection: {
        id: generateId("local-col"),
        name,
        $kind: "collection",
        isLocal: true,
        description,
        auth: null,
        variables: [],
        scripts: null,
        items,
      },
      stats,
    };
  }

  /**
   * Parse a collection from a JSON string, YAML string, or plain object.
   * Automatically detects Postman v2.0/v2.1, OpenAPI 3.0/3.1, Swagger 2.0, HAR 1.2,
   * and Postman Lightweight native collection formats.
   * Also exported under the alias `parseImportCollection`.
   *
   * @param {string|Object} rawInput - Collection source text (JSON/YAML) or parsed object.
   * @returns {{
   *   ok: true,
   *   format: "postman-v2"|"native"|"openapi-3"|"swagger-2"|"har",
   *   collection: Object,
   *   stats: { folders: number, requests: number }
   * } | { ok: false, error: string }}
   *   Parse result with normalized collection and item counts, or an error message.
   * @example
   * const res = parsePostmanCollection('{"info":{"name":"Demo"},"item":[]}');
   */
  function parsePostmanCollection(rawInput) {
    let parsed = rawInput;
    if (typeof rawInput === "string") {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return { ok: false, error: "Collection input is empty." };
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch (jsonErr) {
        try {
          parsed = parseYaml(trimmed);
        } catch (yamlErr) {
          return {
            ok: false,
            error: `Invalid JSON or YAML: ${jsonErr && jsonErr.message ? jsonErr.message : yamlErr.message}`,
          };
        }
      }
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        error: "Collection must be a JSON or YAML object.",
      };
    }

    // OpenAPI 3.0 / 3.1
    if (typeof parsed.openapi === "string") {
      return parseOpenApi3(parsed);
    }

    // Swagger 2.0
    if (typeof parsed.swagger === "string") {
      return parseSwagger2(parsed);
    }

    // HAR 1.2
    if (parsed.log && typeof parsed.log === "object" && Array.isArray(parsed.log.entries)) {
      return parseHar(parsed);
    }

    const isPostmanFormat =
      parsed.info &&
      typeof parsed.info === "object" &&
      Array.isArray(parsed.item);

    const isNativeFormat =
      parsed.$kind === "collection" && Array.isArray(parsed.items);

    if (!isPostmanFormat && !isNativeFormat) {
      return {
        ok: false,
        error:
          "Unrecognized collection format. Expected Postman v2.0/v2.1, OpenAPI 3.0/3.1, Swagger 2.0, HAR 1.2, or Postman Lightweight native format.",
      };
    }

    const rawName = isPostmanFormat ? parsed.info.name : parsed.name;
    const name = String(rawName || "").trim();
    if (!name) {
      return {
        ok: false,
        error: "Collection is missing a name.",
      };
    }

    const rawDesc = isPostmanFormat ? parsed.info.description : parsed.description;
    const rawItems = isPostmanFormat ? parsed.item : parsed.items;
    const stats = { folders: 0, requests: 0 };
    const items = rawItems
      .map((entry) => convertEntry(entry, stats))
      .filter(Boolean);

    const collection = {
      id: generateId("local-col"),
      name,
      $kind: "collection",
      isLocal: true,
      description: extractDescriptionText(rawDesc) || null,
      auth: normalizeAuth(parsed.auth),
      variables: normalizeVariables(parsed.variable ?? parsed.variables),
      scripts: normalizeScripts(parsed),
      items,
    };

    return {
      ok: true,
      format: isPostmanFormat ? "postman-v2" : "native",
      collection,
      stats,
    };
  }

  /**
   * Immutably merge an imported collection into a LocalStore data structure.
   * In `"overwrite"` mode, replaces an existing collection matched by `id` or
   * case-insensitive `name` (preserving its existing `id`), or appends if no match exists.
   *
   * @param {Object|null|undefined} localData - Existing LocalStore state (`{ collections, ... }`).
   * @param {Object} importedCol - Normalized collection object to merge.
   * @param {"create"|"overwrite"} [mode="create"] - Merge strategy.
   * @returns {{ localData: Object, collection: Object, action: "created"|"overwritten" }}
   *   Cloned LocalStore state, stored collection, and action taken.
   */
  function mergeImportedCollection(localData, importedCol, mode = "create") {
    const base =
      localData && typeof localData === "object"
        ? deepClone(localData)
        : { collections: [], environments: null, preferOffline: false };
    if (!Array.isArray(base.collections)) {
      base.collections = [];
    }

    const incoming = deepClone(importedCol);

    if (mode === "overwrite") {
      const incomingName = String(incoming.name || "").trim().toLowerCase();
      const idx = base.collections.findIndex((c) => {
        if (!c || typeof c !== "object") return false;
        if (incoming.id && c.id === incoming.id) return true;
        if (incomingName && String(c.name || "").trim().toLowerCase() === incomingName) {
          return true;
        }
        return false;
      });

      if (idx >= 0) {
        const existing = base.collections[idx];
        const updated = {
          ...existing,
          name: incoming.name || existing.name,
          $kind: "collection",
          isLocal: true,
          description: incoming.description ?? null,
          variables: incoming.variables ?? [],
          auth: incoming.auth ?? null,
          scripts: incoming.scripts ?? null,
          items: Array.isArray(incoming.items) ? incoming.items : [],
        };
        base.collections[idx] = updated;
        return {
          localData: base,
          collection: updated,
          action: "overwritten",
        };
      }
    }

    base.collections.push(incoming);
    return {
      localData: base,
      collection: incoming,
      action: "created",
    };
  }

  return {
    parsePostmanCollection,
    parseImportCollection: parsePostmanCollection,
    parseYaml,
    mergeImportedCollection,
  };
});
