import { generateId, deepClone, extractDescriptionText } from "./normalize.js";
import { HTTP_METHODS } from "./openapi.js";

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

export { resolveRef, generateSchemaExample, extractMediaTypeExample, buildOpenApi3Body, groupEndpointsByTag, parseOpenApi3 };
