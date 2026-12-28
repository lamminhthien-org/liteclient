import { generateId, extractDescriptionText } from "./normalize.js";
import { HTTP_METHODS } from "./openapi.js";
import { resolveRef, generateSchemaExample, groupEndpointsByTag } from "./insomnia-har.js";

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

export { parseSwagger2, parseHar };
