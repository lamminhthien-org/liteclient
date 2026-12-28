import { generateId, extractDescriptionText, extractUrlString, normalizeHeaders, normalizeQueryParams, normalizeBody, normalizeAuth, extractScriptText } from "./normalize.js";
import { parseYamlScalar } from "./openapi.js";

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

export { normalizeScripts, normalizeVariables, convertEntry, stripYamlComment, splitFlowItems, findMappingColon, unquoteYamlKey };
