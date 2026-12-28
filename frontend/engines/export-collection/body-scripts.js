import { extractDescriptionText, detectLanguageFromHeaders, looksLikeJson } from "./url-headers.js";

function buildPostmanBody(rawBody, headers) {
  if (!rawBody) return undefined;

  const rawLangs = new Set(["json", "text", "xml", "html", "javascript"]);

  if (typeof rawBody === "string") {
    if (!rawBody.trim()) return undefined;
    const language =
      detectLanguageFromHeaders(headers) || (looksLikeJson(rawBody) ? "json" : "text");
    return {
      mode: "raw",
      raw: rawBody,
      options: { raw: { language } },
    };
  }

  if (typeof rawBody !== "object") return undefined;

  const mode = String(rawBody.mode ?? rawBody.type ?? "").toLowerCase();

  if (mode === "none") return undefined;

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
          type: "text",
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

  // Raw text variants or mode omitted with raw/content
  const rawText =
    typeof rawBody.raw === "string"
      ? rawBody.raw
      : typeof rawBody.content === "string"
        ? rawBody.content
        : "";

  if (!rawText) return undefined;

  const declaredLang = String(rawBody.options?.raw?.language || rawBody.rawFormat || "").toLowerCase();
  const language =
    (rawLangs.has(mode) ? mode : null) ||
    (rawLangs.has(declaredLang) ? declaredLang : null) ||
    detectLanguageFromHeaders(headers) ||
    (looksLikeJson(rawText) ? "json" : "text");

  return {
    mode: "raw",
    raw: rawText,
    options: { raw: { language } },
  };
}

function buildPostmanAuth(rawAuth) {
  if (!rawAuth || typeof rawAuth !== "object") return undefined;
  const type = String(rawAuth.type || "").trim();
  if (!type || type === "inherit") return undefined;
  if (type === "noauth") {
    return { type: "noauth" };
  }

  const section = rawAuth[type] ?? rawAuth.config;
  if (Array.isArray(section)) {
    return {
      type,
      [type]: section
        .filter((entry) => entry && entry.key)
        .map((entry) => ({
          key: String(entry.key),
          value: entry.value ?? "",
          type: entry.type || "string",
        })),
    };
  }

  if (section && typeof section === "object") {
    const entries = Object.entries(section)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .map(([key, value]) => ({
        key: String(key),
        value: String(value),
        type: "string",
      }));
    return {
      type,
      [type]: entries,
    };
  }

  return { type, [type]: [] };
}

function extractScriptText(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry;
  if (Array.isArray(entry)) return entry.join("\n");
  if (typeof entry.code === "string") return entry.code;
  if (typeof entry.script === "string") return entry.script;
  if (Array.isArray(entry.exec)) return entry.exec.join("\n");
  if (typeof entry.exec === "string") return entry.exec;
  if (entry.script && Array.isArray(entry.script.exec)) return entry.script.exec.join("\n");
  if (entry.script && typeof entry.script.exec === "string") return entry.script.exec;
  return "";
}

function buildPostmanEvents(item) {
  if (!item || typeof item !== "object") return [];
  let beforeRequest = "";
  let afterResponse = "";

  if (item.scripts) {
    if (Array.isArray(item.scripts)) {
      for (const s of item.scripts) {
        const kind = String(s.type || s.listen || "").toLowerCase();
        const code = extractScriptText(s);
        if (kind === "beforerequest" || kind === "before_request" || kind === "prerequest") {
          beforeRequest = code;
        } else if (kind === "afterresponse" || kind === "after_response" || kind === "test") {
          afterResponse = code;
        }
      }
    } else if (typeof item.scripts === "object") {
      beforeRequest = extractScriptText(
        item.scripts.beforeRequest ?? item.scripts.prerequest ?? item.scripts.before_request
      );
      afterResponse = extractScriptText(
        item.scripts.afterResponse ?? item.scripts.test ?? item.scripts.after_response
      );
    }
  }

  if (Array.isArray(item.event)) {
    for (const ev of item.event) {
      const listen = String(ev.listen || "").toLowerCase();
      const code = extractScriptText(ev.script || ev);
      if (listen === "prerequest" && !beforeRequest) {
        beforeRequest = code;
      } else if (listen === "test" && !afterResponse) {
        afterResponse = code;
      }
    }
  }

  const events = [];
  if (beforeRequest && beforeRequest.trim()) {
    events.push({
      listen: "prerequest",
      script: {
        type: "text/javascript",
        exec: beforeRequest.split("\n"),
      },
    });
  }
  if (afterResponse && afterResponse.trim()) {
    events.push({
      listen: "test",
      script: {
        type: "text/javascript",
        exec: afterResponse.split("\n"),
      },
    });
  }
  return events;
}

function buildPostmanVariables(rawVars) {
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

function countExportStats(items) {
  let requests = 0;
  let folders = 0;
  for (const item of items || []) {
    if (Array.isArray(item.item)) {
      folders += 1;
      const sub = countExportStats(item.item);
      requests += sub.requests;
      folders += sub.folders;
    } else if (item.request) {
      requests += 1;
    }
  }
  return { requests, folders };
}

export { buildPostmanBody, buildPostmanAuth, extractScriptText, buildPostmanEvents, buildPostmanVariables, countExportStats };
