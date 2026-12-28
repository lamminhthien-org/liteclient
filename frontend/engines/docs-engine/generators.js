import { extractDescription, normalizeKv } from "./markdown.js";

/**
 * Generates clean Markdown documentation for a single request.
 */
function generateRequestMarkdown({
  name = "Untitled Request",
  method = "GET",
  url = "",
  description = "",
  authSummary = "",
  queryParams = [],
  headers = [],
  body = null,
}) {
  const lines = [];
  lines.push(`## ${String(method).toUpperCase()} ${name}`);
  if (url) {
    lines.push("");
    lines.push("```http");
    lines.push(`${String(method).toUpperCase()} ${url}`);
    lines.push("```");
  }

  const desc = extractDescription(description).trim();
  if (desc) {
    lines.push("");
    lines.push(desc);
  }

  if (authSummary) {
    lines.push("");
    lines.push(`**Authorization:** ${authSummary}`);
  }

  const paramsList = normalizeKv(queryParams);
  if (paramsList.length) {
    lines.push("");
    lines.push("### Query Parameters");
    lines.push("");
    lines.push("| Key | Value |");
    lines.push("| --- | --- |");
    for (const p of paramsList) {
      lines.push(`| \`${p.key}\` | \`${p.value}\` |`);
    }
  }

  const headersList = normalizeKv(headers);
  if (headersList.length) {
    lines.push("");
    lines.push("### Headers");
    lines.push("");
    lines.push("| Key | Value |");
    lines.push("| --- | --- |");
    for (const h of headersList) {
      lines.push(`| \`${h.key}\` | \`${h.value}\` |`);
    }
  }

  if (body && body.mode && body.mode !== "none") {
    lines.push("");
    lines.push(`### Body (\`${body.mode}\`)`);
    lines.push("");
    if (body.mode === "raw" && body.raw) {
      const lang = body.rawFormat === "json" ? "json" : body.rawFormat || "";
      lines.push("```" + lang);
      lines.push(body.raw);
      lines.push("```");
    } else if (body.mode === "graphql" && body.graphql) {
      lines.push("```graphql");
      lines.push(body.graphql.query || "");
      lines.push("```");
      if (body.graphql.variables) {
        lines.push("");
        lines.push("```json");
        lines.push(body.graphql.variables);
        lines.push("```");
      }
    } else if (body.mode === "x-www-form-urlencoded" && Array.isArray(body.urlencoded)) {
      const rows = body.urlencoded.filter((r) => r.enabled !== false && r.key);
      if (rows.length) {
        lines.push("| Key | Value |");
        lines.push("| --- | --- |");
        for (const r of rows) {
          lines.push(`| \`${r.key}\` | \`${r.value || ""}\` |`);
        }
      }
    } else if (body.mode === "form-data" && Array.isArray(body.formData)) {
      const rows = body.formData.filter((r) => r.enabled !== false && r.key);
      if (rows.length) {
        lines.push("| Key | Type | Value |");
        lines.push("| --- | --- | --- |");
        for (const r of rows) {
          const val = r.type === "file" ? (r.file?.name || "(file)") : (r.value || "");
          lines.push(`| \`${r.key}\` | ${r.type || "text"} | \`${val}\` |`);
        }
      }
    }
  }

  return lines.join("\n");
}

function flattenCollectionRequests(items, folderPath = []) {
  const out = [];
  for (const item of items || []) {
    const isFolder = item.$kind === "folder" || (Array.isArray(item.items) && item.items.length > 0 && !item.method);
    if (isFolder) {
      out.push(...flattenCollectionRequests(item.items, [...folderPath, item.name || "Folder"]));
    } else {
      out.push({ item, folderPath });
    }
  }
  return out;
}

/**
 * Generates full Markdown documentation for an entire collection.
 */
function generateCollectionMarkdown({
  name = "Collection",
  description = "",
  authSummary = "",
  variables = {},
  items = [],
  getRequestDescription = null,
}) {
  const lines = [];
  lines.push(`# ${name}`);

  const desc = extractDescription(description).trim();
  if (desc) {
    lines.push("");
    lines.push(desc);
  }

  if (authSummary) {
    lines.push("");
    lines.push(`**Collection Authorization:** ${authSummary}`);
  }

  const varEntries = Object.entries(variables || {});
  if (varEntries.length) {
    lines.push("");
    lines.push("## Collection Variables");
    lines.push("");
    lines.push("| Variable | Value |");
    lines.push("| --- | --- |");
    for (const [k, v] of varEntries) {
      lines.push(`| \`{{${k}}}\` | \`${v}\` |`);
    }
  }

  const flat = flattenCollectionRequests(items);
  if (flat.length) {
    lines.push("");
    lines.push("## Endpoints");
    for (const { item, folderPath } of flat) {
      const displayName = folderPath.length ? `${folderPath.join(" / ")} / ${item.name || "Untitled"}` : (item.name || "Untitled");
      const reqDesc = getRequestDescription ? getRequestDescription(item) : extractDescription(item.description);
      lines.push("");
      lines.push("---");
      lines.push("");
      lines.push(
        generateRequestMarkdown({
          name: displayName,
          method: item.method || "GET",
          url: item.url || "",
          description: reqDesc,
          queryParams: item.queryParams,
          headers: item.headers,
          body: item.body && item.body.mode ? item.body : null,
        })
      );
    }
  }

  return lines.join("\n");
}

export { generateRequestMarkdown, flattenCollectionRequests, generateCollectionMarkdown };
