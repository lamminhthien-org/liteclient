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

export { idCounter, generateId, deepClone, extractDescriptionText, extractUrlString, normalizeHeaders, normalizeQueryParams, normalizeBody, normalizeAuth, extractScriptText };
