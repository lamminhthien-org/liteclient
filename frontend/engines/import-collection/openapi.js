import { stripYamlComment, splitFlowItems, findMappingColon, unquoteYamlKey } from "./postman-v2.js";

function parseYamlScalar(raw) {
  const str = raw.trim();
  if (str === "" || str === "null" || str === "Null" || str === "NULL" || str === "~") {
    return null;
  }
  if (str === "true" || str === "True" || str === "TRUE") {
    return true;
  }
  if (str === "false" || str === "False" || str === "FALSE") {
    return false;
  }
  if (str.startsWith('"')) {
    if (!str.endsWith('"') || str.length < 2) {
      throw new Error("Unclosed double-quoted string");
    }
    try {
      return JSON.parse(str);
    } catch {
      return str.slice(1, -1).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  if (str.startsWith("'")) {
    if (!str.endsWith("'") || str.length < 2) {
      throw new Error("Unclosed single-quoted string");
    }
    return str.slice(1, -1).replace(/''/g, "'");
  }
  if (str.startsWith("[")) {
    if (!str.endsWith("]")) {
      throw new Error("Unclosed flow sequence");
    }
    const inner = str.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((item) => parseYamlScalar(item));
  }
  if (str.startsWith("{")) {
    if (!str.endsWith("}")) {
      throw new Error("Unclosed flow mapping");
    }
    const inner = str.slice(1, -1).trim();
    if (!inner) return {};
    const obj = {};
    for (const pair of splitFlowItems(inner)) {
      const colonIdx = findMappingColon(pair);
      if (colonIdx === -1) {
        throw new Error(`Invalid flow mapping entry: ${pair}`);
      }
      const key = unquoteYamlKey(pair.slice(0, colonIdx));
      const val = pair.slice(colonIdx + 1).trim();
      obj[key] = val === "" ? null : parseYamlScalar(val);
    }
    return obj;
  }
  if (/^[+-]?(?:0|[1-9][0-9]*)$/.test(str)) {
    return Number(str);
  }
  if (/^[+-]?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(str) || /^[+-]?\d+[eE][+-]?\d+$/.test(str)) {
    return Number(str);
  }
  return str;
}

function parseYaml(text) {
  if (typeof text !== "string") {
    throw new Error("YAML input must be a string");
  }
  const rawLines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    const noComment = stripYamlComment(raw);
    const trimmed = noComment.trim();
    if (!trimmed || trimmed === "---" || trimmed === "...") {
      lines.push({ indent: -1, content: "", raw, empty: true });
      continue;
    }
    const indentMatch = raw.match(/^( *)/);
    const indent = indentMatch ? indentMatch[1].length : 0;
    lines.push({ indent, content: trimmed, raw, empty: false });
  }

  let pos = 0;

  function skipEmpty() {
    while (pos < lines.length && lines[pos].empty) {
      pos += 1;
    }
  }

  function parseMultilineBlock(indicator, parentIndent) {
    const folded = indicator[0] === ">";
    const chomp = indicator.includes("-") ? "strip" : indicator.includes("+") ? "keep" : "clip";
    const blockLines = [];
    let blockIndent = null;

    while (pos < lines.length) {
      const line = lines[pos];
      if (line.raw.trim() === "") {
        blockLines.push("");
        pos += 1;
        continue;
      }
      const indentMatch = line.raw.match(/^( *)/);
      const lineIndent = indentMatch ? indentMatch[1].length : 0;
      if (lineIndent <= parentIndent) {
        break;
      }
      if (blockIndent === null) {
        blockIndent = lineIndent;
      }
      blockLines.push(line.raw.slice(Math.min(blockIndent, lineIndent)));
      pos += 1;
    }

    while (blockLines.length > 0 && blockLines[blockLines.length - 1] === "" && chomp !== "keep") {
      blockLines.pop();
    }

    let result;
    if (folded) {
      result = blockLines.reduce((acc, cur, idx) => {
        if (idx === 0) return cur;
        if (cur === "" || blockLines[idx - 1] === "") {
          return `${acc}\n${cur}`;
        }
        return `${acc} ${cur}`;
      }, "");
    } else {
      result = blockLines.join("\n");
    }

    if (chomp === "clip" && result.length > 0) {
      result += "\n";
    }
    return result;
  }

  function parseBlock(minIndent) {
    skipEmpty();
    if (pos >= lines.length) return null;

    const first = lines[pos];
    if (first.indent < minIndent) return null;

    if (first.content === "-" || first.content.startsWith("- ")) {
      return parseSequence(first.indent);
    }

    if (findMappingColon(first.content) !== -1) {
      return parseMapping(first.indent);
    }

    pos += 1;
    return parseYamlScalar(first.content);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (pos < lines.length) {
      skipEmpty();
      if (pos >= lines.length) break;
      const line = lines[pos];
      if (line.indent !== seqIndent) break;
      if (!(line.content === "-" || line.content.startsWith("- "))) break;

      const rest = line.content.slice(1).trim();
      pos += 1;

      if (!rest) {
        skipEmpty();
        if (pos < lines.length && lines[pos].indent > seqIndent) {
          arr.push(parseBlock(lines[pos].indent));
        } else {
          arr.push(null);
        }
        continue;
      }

      if (/^[|>][+-]?$/.test(rest)) {
        arr.push(parseMultilineBlock(rest, seqIndent));
        continue;
      }

      const colonIdx = findMappingColon(rest);
      if (colonIdx !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
        const itemIndent = seqIndent + 2;
        const obj = {};
        const key = unquoteYamlKey(rest.slice(0, colonIdx));
        const valStr = rest.slice(colonIdx + 1).trim();
        if (!valStr) {
          skipEmpty();
          if (pos < lines.length && lines[pos].indent > itemIndent) {
            obj[key] = parseBlock(lines[pos].indent);
          } else {
            obj[key] = null;
          }
        } else if (/^[|>][+-]?$/.test(valStr)) {
          obj[key] = parseMultilineBlock(valStr, itemIndent);
        } else {
          obj[key] = parseYamlScalar(valStr);
        }

        // Continue reading sibling keys of this inline mapping
        while (pos < lines.length) {
          skipEmpty();
          if (pos >= lines.length) break;
          const nextLine = lines[pos];
          if (nextLine.indent < itemIndent) break;
          if (nextLine.indent === itemIndent && findMappingColon(nextLine.content) !== -1) {
            const cIdx = findMappingColon(nextLine.content);
            const k = unquoteYamlKey(nextLine.content.slice(0, cIdx));
            const vStr = nextLine.content.slice(cIdx + 1).trim();
            pos += 1;
            if (!vStr) {
              skipEmpty();
              if (pos < lines.length && lines[pos].indent > itemIndent) {
                obj[k] = parseBlock(lines[pos].indent);
              } else if (
                pos < lines.length &&
                lines[pos].indent === itemIndent &&
                (lines[pos].content === "-" || lines[pos].content.startsWith("- "))
              ) {
                obj[k] = parseSequence(itemIndent);
              } else {
                obj[k] = null;
              }
            } else if (/^[|>][+-]?$/.test(vStr)) {
              obj[k] = parseMultilineBlock(vStr, itemIndent);
            } else {
              obj[k] = parseYamlScalar(vStr);
            }
          } else {
            break;
          }
        }
        arr.push(obj);
        continue;
      }

      arr.push(parseYamlScalar(rest));
    }
    return arr;
  }

  function parseMapping(mapIndent) {
    const obj = {};
    while (pos < lines.length) {
      skipEmpty();
      if (pos >= lines.length) break;
      const line = lines[pos];
      if (line.indent !== mapIndent) break;
      if (line.content === "-" || line.content.startsWith("- ")) break;

      const colonIdx = findMappingColon(line.content);
      if (colonIdx === -1) break;

      const key = unquoteYamlKey(line.content.slice(0, colonIdx));
      const valStr = line.content.slice(colonIdx + 1).trim();
      pos += 1;

      if (!valStr) {
        skipEmpty();
        if (pos < lines.length && lines[pos].indent > mapIndent) {
          obj[key] = parseBlock(lines[pos].indent);
        } else if (
          pos < lines.length &&
          lines[pos].indent === mapIndent &&
          (lines[pos].content === "-" || lines[pos].content.startsWith("- "))
        ) {
          obj[key] = parseSequence(mapIndent);
        } else {
          obj[key] = null;
        }
      } else if (/^[|>][+-]?$/.test(valStr)) {
        obj[key] = parseMultilineBlock(valStr, mapIndent);
      } else {
        obj[key] = parseYamlScalar(valStr);
      }
    }
    return obj;
  }

  skipEmpty();
  if (pos >= lines.length) return null;
  return parseBlock(0);
}

// =========================================================================
// OpenAPI 3.0/3.1, Swagger 2.0, and HAR 1.2 converters
// =========================================================================

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

export { parseYamlScalar, parseYaml, HTTP_METHODS };
