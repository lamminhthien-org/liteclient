/**
 * @fileoverview Pure search and highlight helpers for Request Body and Response Body.
 *
 * Finds non-overlapping text matches and wraps them in `<mark class="search-match">`
 * tags across syntax-highlighted HTML without corrupting existing markup or HTML entities.
 * Works both as a browser global (`window.PostmanBodySearch`) and as a CommonJS module.
 *
 * @example
 * const bodySearch = require("./body-search.js");
 * const { html, matches, activeIndex } = bodySearch.highlightPlainText(
 *   "foo bar foo",
 *   "foo",
 *   { activeIndex: 1 }
 * );
 */
(function (root) {
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decodeHtmlEntity(entity) {
    switch (entity) {
      case "&amp;":
        return "&";
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&quot;":
        return '"';
      case "&#39;":
      case "&#x27;":
        return "'";
      case "&nbsp;":
        return "\u00a0";
      default: {
        const numMatch = /^&#(\d+);$/.exec(entity);
        if (numMatch) return String.fromCodePoint(parseInt(numMatch[1], 10));
        const hexMatch = /^&#x([0-9a-fA-F]+);$/.exec(entity);
        if (hexMatch) return String.fromCodePoint(parseInt(hexMatch[1], 16));
        return entity;
      }
    }
  }

  /**
   * Find all non-overlapping occurrences of `query` in `text`.
   *
   * @param {string} text - Plain text to search.
   * @param {string} query - Substring to search for.
   * @param {object} [options] - Search options.
   * @param {boolean} [options.caseSensitive=false] - Whether matching is case-sensitive.
   * @returns {Array<{start: number, end: number}>} Character offset ranges for each match.
   * @example
   * findMatches("Hello hello", "hello");
   * // => [{ start: 0, end: 5 }, { start: 6, end: 11 }]
   */
  function findMatches(text, query, options) {
    const src = String(text ?? "");
    const needle = String(query ?? "");
    if (!needle) return [];

    const caseSensitive = Boolean(options && options.caseSensitive);
    const haystack = caseSensitive ? src : src.toLowerCase();
    const target = caseSensitive ? needle : needle.toLowerCase();

    const matches = [];
    let pos = 0;
    while (pos <= haystack.length - target.length) {
      const idx = haystack.indexOf(target, pos);
      if (idx === -1) break;
      matches.push({ start: idx, end: idx + target.length });
      pos = idx + target.length;
    }
    return matches;
  }

  /**
   * Tokenize HTML into tags (`{ type: "tag", raw }`) and decoded characters
   * (`{ type: "char", ch, raw }`) so matches can span across syntax-highlight
   * `<span>` boundaries without breaking HTML structure.
   */
  function tokenizeHtml(html) {
    const tokens = [];
    const len = html.length;
    let i = 0;
    while (i < len) {
      const c = html[i];
      if (c === "<") {
        const close = html.indexOf(">", i + 1);
        if (close !== -1) {
          tokens.push({ type: "tag", raw: html.slice(i, close + 1) });
          i = close + 1;
          continue;
        }
      }
      if (c === "&") {
        const semi = html.indexOf(";", i + 1);
        if (semi !== -1 && semi - i <= 10) {
          const entity = html.slice(i, semi + 1);
          const decoded = decodeHtmlEntity(entity);
          if (decoded !== entity) {
            tokens.push({ type: "char", ch: decoded, raw: entity });
            i = semi + 1;
            continue;
          }
        }
      }
      tokens.push({ type: "char", ch: c, raw: c });
      i += 1;
    }
    return tokens;
  }

  /**
   * Apply `<mark class="search-match">` (and `is-active` for `activeIndex`)
   * to an existing HTML string without corrupting tags or HTML entities.
   * Matches spanning across element boundaries are split cleanly into nested marks.
   *
   * @param {string} html - Existing HTML markup (e.g. syntax-highlighted JSON).
   * @param {string} query - Substring to highlight against the decoded plain text.
   * @param {object} [options] - Highlight options.
   * @param {boolean} [options.caseSensitive=false] - Whether matching is case-sensitive.
   * @param {number} [options.activeIndex=0] - Index of the active match (wrapped modulo match count).
   * @returns {{html: string, matches: Array<{start: number, end: number}>, activeIndex: number}}
   *   Highlighted HTML, match ranges, and resolved active match index (`-1` if no matches).
   * @example
   * applySearchHighlightsToHtml("<span>hello</span>", "ell", { activeIndex: 0 });
   */
  function applySearchHighlightsToHtml(html, query, options) {
    const srcHtml = String(html ?? "");
    const needle = String(query ?? "");
    if (!needle) {
      return { html: srcHtml, matches: [], activeIndex: -1 };
    }

    const tokens = tokenizeHtml(srcHtml);
    let plainText = "";
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === "char") {
        plainText += tokens[i].ch;
      }
    }

    const matches = findMatches(plainText, needle, options);
    if (!matches.length) {
      return { html: srcHtml, matches: [], activeIndex: -1 };
    }

    const rawActive =
      options && typeof options.activeIndex === "number" ? options.activeIndex : 0;
    const activeIndex = ((rawActive % matches.length) + matches.length) % matches.length;

    // Map each plain-text character index to its match index (or -1).
    const charMatchIdx = new Int32Array(plainText.length);
    charMatchIdx.fill(-1);
    for (let m = 0; m < matches.length; m++) {
      const { start, end } = matches[m];
      for (let k = start; k < end; k++) {
        charMatchIdx[k] = m;
      }
    }

    let out = "";
    let charPos = 0;
    let openMatch = -1;

    function openMark(matchIdx) {
      const cls =
        matchIdx === activeIndex ? "search-match is-active" : "search-match";
      out += `<mark class="${cls}" data-match-idx="${matchIdx}">`;
      openMatch = matchIdx;
    }

    function closeMark() {
      if (openMatch !== -1) {
        out += "</mark>";
        openMatch = -1;
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.type === "tag") {
        // Close any active <mark> before a tag so tags are always properly nested.
        if (openMatch !== -1) {
          closeMark();
        }
        out += tok.raw;
      } else {
        const mIdx = charMatchIdx[charPos];
        charPos += 1;
        if (mIdx !== openMatch) {
          closeMark();
          if (mIdx !== -1) {
            openMark(mIdx);
          }
        }
        out += tok.raw;
      }
    }
    closeMark();

    return { html: out, matches, activeIndex };
  }

  /**
   * Escape plain text for HTML and apply `<mark>` search highlights.
   *
   * @param {string} text - Raw plain text.
   * @param {string} query - Substring to highlight.
   * @param {object} [options] - Highlight options (`caseSensitive`, `activeIndex`).
   * @returns {{html: string, matches: Array<{start: number, end: number}>, activeIndex: number}}
   *   Escaped and highlighted HTML with match metadata.
   * @example
   * highlightPlainText("<b>foo</b>", "foo");
   */
  function highlightPlainText(text, query, options) {
    const escaped = escapeHtml(text ?? "");
    return applySearchHighlightsToHtml(escaped, query, options);
  }

  const api = {
    findMatches,
    applySearchHighlightsToHtml,
    highlightPlainText,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PostmanBodySearch = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
