function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Extracts plain Markdown string from Postman V2.1/V3 description field
 * (which can be a string, `{ content, type }`, or null/undefined).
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
 * Safe, lightweight Markdown-to-HTML renderer for API documentation.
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

export { escapeHtml, extractDescription, sanitizeHref, renderInlineMarkdown, renderMarkdownHtml, normalizeKv };
