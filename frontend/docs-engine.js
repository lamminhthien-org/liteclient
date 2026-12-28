/* Generated from frontend/engines/docs-engine/ — run `npm run build:engines` to rebuild. */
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

  // frontend/engines/docs-engine/index.js
  var index_exports = {};
  __export(index_exports, {
    extractDescription: () => extractDescription,
    flattenCollectionRequests: () => flattenCollectionRequests,
    generateCollectionMarkdown: () => generateCollectionMarkdown,
    generateRequestMarkdown: () => generateRequestMarkdown,
    renderMarkdownHtml: () => renderMarkdownHtml
  });

  // frontend/engines/docs-engine/markdown.js
  function escapeHtml(str) {
    return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function extractDescription(rawDesc) {
    if (!rawDesc) return "";
    if (typeof rawDesc === "string") return rawDesc;
    if (typeof rawDesc === "object") {
      if (typeof rawDesc.content === "string") return rawDesc.content;
      if (typeof rawDesc.text === "string") return rawDesc.text;
    }
    return "";
  }
  function sanitizeHref(url) {
    const trimmed = String(url || "").trim();
    if (/^(https?:|mailto:|\/|#)/i.test(trimmed)) {
      return escapeHtml(trimmed);
    }
    return "#";
  }
  function renderInlineMarkdown(text) {
    let s = escapeHtml(text);
    const codeTokens = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${code}</code>`);
      return `\0CODE${idx}\0`;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
      return `<a href="${sanitizeHref(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
    s = s.replace(/(?<!_)_([^_]+)_(?!_)/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || "");
    return s;
  }
  function renderMarkdownHtml(markdown) {
    const src = String(markdown || "").replace(/\r\n/g, "\n");
    if (!src.trim()) {
      return `<p class="docs-empty-hint">No documentation written yet. Switch to Edit or Split to add Markdown notes.</p>`;
    }
    const lines = src.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const fenceMatch = line.match(/^```([\w-]*)\s*$/);
      if (fenceMatch) {
        const lang = escapeHtml(fenceMatch[1] || "");
        const codeLines = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const langAttr = lang ? ` class="lang-${lang}"` : "";
        out.push(`<pre class="docs-code-block"><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        continue;
      }
      if (!line.trim()) {
        i++;
        continue;
      }
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        out.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
        i++;
        continue;
      }
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        out.push("<hr />");
        i++;
        continue;
      }
      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        out.push(`<blockquote>${quoteLines.map((l) => renderInlineMarkdown(l)).join("<br />")}</blockquote>`);
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const splitCells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const headers = splitCells(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          bodyRows.push(splitCells(lines[i]));
          i++;
        }
        const ths = headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("");
        const trs = bodyRows.map(
          (cells) => `<tr>${headers.map((_, idx) => `<td>${renderInlineMarkdown(cells[idx] || "")}</td>`).join("")}</tr>`
        ).join("");
        out.push(`<table class="docs-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i++;
        }
        out.push(`<ul>${items.map((it) => `<li>${renderInlineMarkdown(it)}</li>`).join("")}</ul>`);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol>${items.map((it) => `<li>${renderInlineMarkdown(it)}</li>`).join("")}</ol>`);
        continue;
      }
      const paraLines = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s+|```|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(\*{3,}|-{3,}|_{3,})\s*$)/.test(lines[i])) {
        paraLines.push(lines[i]);
        i++;
      }
      out.push(`<p>${paraLines.map((l) => renderInlineMarkdown(l)).join("<br />")}</p>`);
    }
    return out.join("\n");
  }
  function normalizeKv(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw.filter((e) => e && e.disabled !== true && (e.key || e.name)).map((e) => ({ key: String(e.key ?? e.name ?? ""), value: String(e.value ?? "") }));
    }
    if (typeof raw === "object") {
      return Object.entries(raw).map(([k, v]) => ({
        key: String(k),
        value: typeof v === "string" ? v : JSON.stringify(v)
      }));
    }
    return [];
  }

  // frontend/engines/docs-engine/generators.js
  function generateRequestMarkdown({
    name = "Untitled Request",
    method = "GET",
    url = "",
    description = "",
    authSummary = "",
    queryParams = [],
    headers = [],
    body = null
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
            const val = r.type === "file" ? r.file?.name || "(file)" : r.value || "";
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
      const isFolder = item.$kind === "folder" || Array.isArray(item.items) && item.items.length > 0 && !item.method;
      if (isFolder) {
        out.push(...flattenCollectionRequests(item.items, [...folderPath, item.name || "Folder"]));
      } else {
        out.push({ item, folderPath });
      }
    }
    return out;
  }
  function generateCollectionMarkdown({
    name = "Collection",
    description = "",
    authSummary = "",
    variables = {},
    items = [],
    getRequestDescription = null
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
        const displayName = folderPath.length ? `${folderPath.join(" / ")} / ${item.name || "Untitled"}` : item.name || "Untitled";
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
            body: item.body && item.body.mode ? item.body : null
          })
        );
      }
    }
    return lines.join("\n");
  }
  return __toCommonJS(index_exports);
})();
if (typeof module === "object" && module.exports) {
  module.exports = __EngineExport;
} else {
  root.DocsEngine = __EngineExport;
}
})(typeof globalThis !== "undefined" ? globalThis : this);
