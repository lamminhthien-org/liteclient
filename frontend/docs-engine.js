/**
 * @fileoverview Markdown documentation generator and safe Markdown-to-HTML renderer
 * for API requests and Postman collections.
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.DocsEngine`).
 *
 * @example
 * const DocsEngine = require("./docs-engine.js");
 * const md = DocsEngine.generateRequestMarkdown({
 *   name: "List Users",
 *   method: "GET",
 *   url: "https://api.example.com/users",
 * });
 * const html = DocsEngine.renderMarkdownHtml(md);
 */
((root, factory) => {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DocsEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Extract a plain Markdown string from a Postman V2.1/V3 description field
   * (which may be a string, `{ content, type }`, `{ text }`, or null/undefined).
   *
   * @param {string|{content?: string, text?: string}|null|undefined} rawDesc - Raw description value.
   * @returns {string} Extracted Markdown string, or `""` when empty.
   * @example
   * DocsEngine.extractDescription({ content: "Creates a user." }); // "Creates a user."
   */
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

    // Inline code (`...`)
    const codeTokens = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    // Links [label](url)
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
      return `<a href="${sanitizeHref(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // Bold **...** or __...__
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");

    // Italic *...* or _..._
    s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
    s = s.replace(/(?<!_)_([^_]+)_(?!_)/g, "<em>$1</em>");

    // Strikethrough ~~...~~
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    // Restore inline code
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || "");
    return s;
  }

  /**
   * Render a Markdown string into sanitized HTML for API documentation previews.
   * Supports headings, fenced code blocks, tables, lists, blockquotes, horizontal rules,
   * inline code, links (sanitized), bold, italic, and strikethrough.
   *
   * @param {string|null|undefined} markdown - Markdown source text.
   * @returns {string} Safe HTML string.
   * @example
   * const html = DocsEngine.renderMarkdownHtml("# Overview\n\nUse **Bearer** auth.");
   */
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

      // Fenced code block ```lang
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

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Heading # .. ######
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        out.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        out.push("<hr />");
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        out.push(`<blockquote>${quoteLines.map((l) => renderInlineMarkdown(l)).join("<br />")}</blockquote>`);
        continue;
      }

      // Markdown table
      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const splitCells = (row) =>
          row
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const headers = splitCells(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          bodyRows.push(splitCells(lines[i]));
          i++;
        }
        const ths = headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("");
        const trs = bodyRows
          .map(
            (cells) =>
              `<tr>${headers.map((_, idx) => `<td>${renderInlineMarkdown(cells[idx] || "")}</td>`).join("")}</tr>`
          )
          .join("");
        out.push(`<table class="docs-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i++;
        }
        out.push(`<ul>${items.map((it) => `<li>${renderInlineMarkdown(it)}</li>`).join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol>${items.map((it) => `<li>${renderInlineMarkdown(it)}</li>`).join("")}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,6}\s+|```|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(\*{3,}|-{3,}|_{3,})\s*$)/.test(lines[i])
      ) {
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
      return raw
        .filter((e) => e && e.disabled !== true && (e.key || e.name))
        .map((e) => ({ key: String(e.key ?? e.name ?? ""), value: String(e.value ?? "") }));
    }
    if (typeof raw === "object") {
      return Object.entries(raw).map(([k, v]) => ({
        key: String(k),
        value: typeof v === "string" ? v : JSON.stringify(v),
      }));
    }
    return [];
  }

  /**
   * Generate clean Markdown documentation for a single HTTP request.
   *
   * @param {object} options - Request documentation metadata.
   * @param {string} [options.name="Untitled Request"] - Request display name.
   * @param {string} [options.method="GET"] - HTTP method.
   * @param {string} [options.url=""] - Request URL.
   * @param {string|object} [options.description=""] - Request description (Markdown string or Postman object).
   * @param {string} [options.authSummary=""] - Human-readable authorization summary.
   * @param {Array<object>|Record<string, string>} [options.queryParams=[]] - Query parameters list or map.
   * @param {Array<object>|Record<string, string>} [options.headers=[]] - Request headers list or map.
   * @param {object|null} [options.body=null] - Normalized request body state.
   * @returns {string} Generated Markdown string.
   * @example
   * const md = DocsEngine.generateRequestMarkdown({
   *   name: "Create User",
   *   method: "POST",
   *   url: "{{HOST}}/users",
   *   body: { mode: "raw", rawFormat: "json", raw: '{"name":"Ada"}' },
   * });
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

  /**
   * Flatten a nested collection folder/item tree into a flat list of `{ item, folderPath }` entries.
   *
   * @param {Array<object>} items - Collection items (requests and/or nested folders).
   * @param {string[]} [folderPath=[]] - Accumulated parent folder names.
   * @returns {Array<{item: object, folderPath: string[]}>} Flattened request entries with folder breadcrumbs.
   * @example
   * const flat = DocsEngine.flattenCollectionRequests(collection.items);
   */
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
   * Generate full Markdown documentation for an entire collection, including
   * collection description, authorization summary, variables table, and all endpoints.
   *
   * @param {object} options - Collection documentation metadata.
   * @param {string} [options.name="Collection"] - Collection name.
   * @param {string|object} [options.description=""] - Collection description.
   * @param {string} [options.authSummary=""] - Human-readable collection authorization summary.
   * @param {Record<string, string>} [options.variables={}] - Collection variables map.
   * @param {Array<object>} [options.items=[]] - Collection items tree.
   * @param {((item: object) => string)|null} [options.getRequestDescription=null] - Optional resolver for per-request descriptions.
   * @returns {string} Generated collection Markdown document.
   * @example
   * const md = DocsEngine.generateCollectionMarkdown({
   *   name: "Users API",
   *   variables: { HOST: "https://api.example.com" },
   *   items: [{ name: "List Users", method: "GET", url: "{{HOST}}/users" }],
   * });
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

  return {
    extractDescription,
    renderMarkdownHtml,
    generateRequestMarkdown,
    generateCollectionMarkdown,
    flattenCollectionRequests,
  };
});
