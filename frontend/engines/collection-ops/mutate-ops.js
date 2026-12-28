import { slugify, extractDescriptionText, getChildItems, flattenCollectionRequests } from "./helpers.js";
import { normalizePathForOpenApi, extractQueryParamsFromRequest } from "./tree-ops.js";

function inferJsonSchema(value) {
  if (value === null || value === undefined) {
    return { type: "object", nullable: true };
  }
  if (Array.isArray(value)) {
    return {
      type: "array",
      items: value.length > 0 ? inferJsonSchema(value[0]) : { type: "string" },
    };
  }
  const t = typeof value;
  if (t === "boolean") return { type: "boolean" };
  if (t === "number") {
    return Number.isInteger(value) ? { type: "integer" } : { type: "number" };
  }
  if (t === "string") return { type: "string" };
  if (t === "object") {
    const properties = {};
    for (const key of Object.keys(value)) {
      properties[key] = inferJsonSchema(value[key]);
    }
    return {
      type: "object",
      properties,
    };
  }
  return { type: "string" };
}

function extractRequestBodySpec(item) {
  const rawBody = item.body ?? item.request?.body;
  if (!rawBody) return null;

  if (typeof rawBody === "string") {
    const trimmed = rawBody.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return {
        required: true,
        content: {
          "application/json": {
            schema: inferJsonSchema(parsed),
            example: parsed,
          },
        },
      };
    } catch (_) {
      return {
        required: true,
        content: {
          "text/plain": {
            schema: { type: "string" },
            example: trimmed,
          },
        },
      };
    }
  }

  if (typeof rawBody !== "object") return null;
  const mode = String(rawBody.mode ?? rawBody.type ?? "").toLowerCase();
  if (mode === "none") return null;

  if (mode === "formdata" || mode === "form-data") {
    const rows = Array.isArray(rawBody.formdata)
      ? rawBody.formdata
      : Array.isArray(rawBody.content)
        ? rawBody.content
        : [];
    const properties = {};
    for (const r of rows) {
      if (!r || !r.key || r.disabled === true || r.enabled === false) continue;
      properties[String(r.key)] =
        r.type === "file"
          ? { type: "string", format: "binary" }
          : { type: "string" };
    }
    return {
      content: {
        "multipart/form-data": {
          schema: { type: "object", properties },
        },
      },
    };
  }

  if (mode === "urlencoded" || mode === "x-www-form-urlencoded") {
    const rows = Array.isArray(rawBody.urlencoded)
      ? rawBody.urlencoded
      : Array.isArray(rawBody.content)
        ? rawBody.content
        : [];
    const properties = {};
    for (const r of rows) {
      if (!r || !r.key || r.disabled === true || r.enabled === false) continue;
      properties[String(r.key)] = { type: "string" };
    }
    return {
      content: {
        "application/x-www-form-urlencoded": {
          schema: { type: "object", properties },
        },
      },
    };
  }

  const rawText =
    typeof rawBody.raw === "string"
      ? rawBody.raw
      : typeof rawBody.content === "string"
        ? rawBody.content
        : "";
  if (!rawText.trim()) return null;

  try {
    const parsed = JSON.parse(rawText);
    return {
      required: true,
      content: {
        "application/json": {
          schema: inferJsonSchema(parsed),
          example: parsed,
        },
      },
    };
  } catch (_) {
    return {
      required: true,
      content: {
        "text/plain": {
          schema: { type: "string" },
          example: rawText,
        },
      },
    };
  }
}

function extractCollectionServers(col, requests) {
  const servers = [];
  const seen = new Set();

  const rawVars = col.variables ?? col.variable;
  const varEntries = Array.isArray(rawVars)
    ? rawVars
    : rawVars && typeof rawVars === "object"
      ? Object.entries(rawVars).map(([key, value]) => ({ key, value }))
      : [];

  for (const v of varEntries) {
    if (!v || !v.key) continue;
    const val = String(v.value ?? "").trim();
    if (!val) continue;
    if (/^https?:\/\//i.test(val) && !seen.has(val)) {
      seen.add(val);
      servers.push({
        url: val,
        description: `From collection variable "${v.key}"`,
      });
    }
  }

  if (servers.length === 0) {
    for (const req of requests) {
      const match = /^(https?:\/\/[^/?#]+)/i.exec(req.url || "");
      if (match && !seen.has(match[1])) {
        seen.add(match[1]);
        servers.push({ url: match[1] });
        break;
      }
    }
  }

  return servers;
}

function generateOpenApiSpec(col) {
  const source = col && typeof col === "object" ? col : {};
  const requests = flattenCollectionRequests(getChildItems(source));
  const description = extractDescriptionText(source.description);

  const info = {
    title: String(source.name || "API Collection"),
    version: "1.0.0",
  };
  if (description) {
    info.description = description;
  }

  const spec = {
    openapi: "3.0.3",
    info,
  };

  const servers = extractCollectionServers(source, requests);
  if (servers.length > 0) {
    spec.servers = servers;
  }

  const tagSet = new Set();
  const paths = {};

  for (const req of requests) {
    const pathKey = normalizePathForOpenApi(req.url);
    const methodKey = String(req.method || "GET").toLowerCase();
    if (!paths[pathKey]) {
      paths[pathKey] = {};
    }

    const operation = {
      summary: req.name,
      operationId: slugify(`${methodKey}-${req.name}`, `${methodKey}-request`),
    };

    const opDesc = extractDescriptionText(
      req.item.description ?? req.item.request?.description
    );
    if (opDesc) {
      operation.description = opDesc;
    }

    if (req.folderPath.length > 0) {
      const tag = req.folderPath[req.folderPath.length - 1];
      tagSet.add(tag);
      operation.tags = [tag];
    }

    const parameters = [];
    const pathParamMatches = pathKey.matchAll(/\{([^}]+)\}/g);
    for (const m of pathParamMatches) {
      parameters.push({
        name: m[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      });
    }
    parameters.push(...extractQueryParamsFromRequest(req.item, req.url));

    if (parameters.length > 0) {
      operation.parameters = parameters;
    }

    if (!["get", "head", "delete"].includes(methodKey)) {
      const requestBody = extractRequestBodySpec(req.item);
      if (requestBody) {
        operation.requestBody = requestBody;
      }
    }

    const defaultCode =
      methodKey === "post" ? "201" : methodKey === "delete" ? "204" : "200";
    operation.responses = {
      [defaultCode]: {
        description:
          defaultCode === "201"
            ? "Created"
            : defaultCode === "204"
              ? "No Content"
              : "OK",
      },
    };

    paths[pathKey][methodKey] = operation;
  }

  if (tagSet.size > 0) {
    spec.tags = [...tagSet].map((name) => ({ name }));
  }
  spec.paths = paths;

  return spec;
}

function needsYamlQuote(str) {
  if (str === "") return true;
  if (/^\s|\s$/.test(str)) return true;
  if (/^(true|false|null|~|yes|no|on|off)$/i.test(str)) return true;
  if (/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(str)) return true;
  if (/[:#{}[\],&*!|>'"%@`]/.test(str)) return true;
  if (/\n|\r/.test(str)) return true;
  return false;
}

function formatYamlScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  const str = String(value);
  if (needsYamlQuote(str)) {
    return JSON.stringify(str);
  }
  return str;
}

function formatYamlKey(key) {
  const str = String(key);
  if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(str) && !/^(true|false|null|~|yes|no|on|off)$/i.test(str)) {
    return str;
  }
  return JSON.stringify(str);
}

export { inferJsonSchema, extractRequestBodySpec, extractCollectionServers, generateOpenApiSpec, needsYamlQuote, formatYamlScalar, formatYamlKey };
