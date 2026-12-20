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

  function parsePostmanCollection(rawInput) {
    let parsed = rawInput;
    if (typeof rawInput === "string") {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return { ok: false, error: "Collection input is empty." };
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        return {
          ok: false,
          error: `Invalid JSON: ${err && err.message ? err.message : "parse error"}`,
        };
      }
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        error: "Collection must be a JSON object.",
      };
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
          "Unrecognized collection format. Expected Postman Collection v2.0/v2.1 (info + item) or Postman Lightweight native format ($kind: 'collection' + items).",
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
      collection,
      stats,
    };
  }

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
    mergeImportedCollection,
  };
});
