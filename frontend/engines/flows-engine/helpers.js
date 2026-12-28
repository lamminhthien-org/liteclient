const STORAGE_KEY = "postman-lightweight.flows.v1";
const LEGACY_JOURNEY_STORAGE_KEY = "postman-lightweight.api-journeys.v1";

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function formatValue(val) {
  if (typeof val === "string") return val;
  if (val === undefined) return "undefined";
  if (val === null) return "null";
  try {
    return JSON.stringify(val);
  } catch (_) {
    return String(val);
  }
}

function interpolateTemplate(text, vars) {
  if (typeof text !== "string") return text;
  if (!vars || typeof vars !== "object") return text;
  return text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return match;
  });
}

function splitPath(path) {
  if (!path || typeof path !== "string") return [];
  const tokens = [];
  const cleaned = path.replace(/^\$\.?/, "").trim();
  if (!cleaned) return tokens;
  const regex = /([^.[\]]+)|\[(\d+|\*)\]/g;
  let m;
  while ((m = regex.exec(cleaned)) !== null) {
    if (m[1] !== undefined) tokens.push(m[1]);
    else if (m[2] !== undefined) tokens.push(m[2] === "*" ? "*" : Number(m[2]));
  }
  return tokens;
}

function getByPath(obj, path) {
  if (obj === null || obj === undefined) return undefined;
  if (!path || path === "$" || path === ".") return obj;
  const tokens = splitPath(path);
  let cur = obj;
  for (const token of tokens) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[token];
  }
  return cur;
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || !name) return undefined;
  const target = String(name).toLowerCase();
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (Array.isArray(entry) && String(entry[0] || "").toLowerCase() === target) {
        return entry[1];
      }
      if (entry && typeof entry === "object" && String(entry.key || entry.name || "").toLowerCase() === target) {
        return entry.value;
      }
    }
    return undefined;
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) return v;
    }
  }
  return undefined;
}

function normalizeHeadersForSend(rawHeaders, vars) {
  const out = {};
  if (Array.isArray(rawHeaders)) {
    for (const h of rawHeaders) {
      if (!h || h.enabled === false || h.disabled === true) continue;
      const key = String(h.key || h.name || "").trim();
      if (!key) continue;
      out[key] = interpolateTemplate(String(h.value ?? ""), vars);
    }
  } else if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (!k) continue;
      out[k] = interpolateTemplate(String(v ?? ""), vars);
    }
  }
  return out;
}

function extractValueByRule(response, rule, randomFn = Math.random) {
  if (!rule || !rule.variableName) {
    return { ok: false, error: "Extraction rule missing variableName" };
  }
  const source = rule.source || "body";
  if (source === "status") {
    return { ok: true, value: String(response.status ?? ""), rawValue: response.status };
  }
  if (source === "header") {
    const val = getHeaderCaseInsensitive(response.headers, rule.path);
    if (val === undefined) {
      return { ok: false, error: `Header '${rule.path}' not found` };
    }
    return { ok: true, value: String(val), rawValue: val };
  }

  const body = response.json !== undefined ? response.json : response.body;
  const mode = rule.mode || "exact";

  if (mode === "exact") {
    const val = getByPath(body, rule.path);
    if (val === undefined) {
      return { ok: false, error: `Path '${rule.path}' not found in response body` };
    }
    return {
      ok: true,
      value: typeof val === "object" && val !== null ? JSON.stringify(val) : String(val),
      rawValue: val,
    };
  }

  const arrPath = rule.arrayPath !== undefined ? rule.arrayPath : rule.path;
  const arr = arrPath ? getByPath(body, arrPath) : body;
  if (!Array.isArray(arr) || arr.length === 0) {
    return {
      ok: false,
      error: `Array at '${arrPath || "$"}' is missing or empty`,
    };
  }

  let pickedIndex = 0;
  if (mode === "random") {
    const r = Number(randomFn());
    pickedIndex = Math.min(arr.length - 1, Math.max(0, Math.floor(r * arr.length)));
  } else if (mode === "first") {
    pickedIndex = 0;
  } else if (mode === "last") {
    pickedIndex = arr.length - 1;
  } else if (mode === "index") {
    const idx = Number(rule.index ?? 0);
    if (!Number.isInteger(idx) || idx < 0 || idx >= arr.length) {
      return { ok: false, error: `Index ${idx} out of bounds (length ${arr.length})` };
    }
    pickedIndex = idx;
  }

  const pickedItem = arr[pickedIndex];
  const finalVal = rule.itemPath ? getByPath(pickedItem, rule.itemPath) : pickedItem;
  if (finalVal === undefined) {
    return {
      ok: false,
      error: `Property '${rule.itemPath}' not found on array item [${pickedIndex}]`,
    };
  }

  return {
    ok: true,
    value: typeof finalVal === "object" && finalVal !== null ? JSON.stringify(finalVal) : String(finalVal),
    rawValue: finalVal,
    pickedIndex,
    arrayLength: arr.length,
  };
}

function discoverResponsePaths(data, maxDepth = 4) {
  const exact = [];
  const arrayItems = [];
  const seenExact = new Set();
  const seenArray = new Set();

  function walk(node, prefix, depth) {
    if (depth > maxDepth || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      const arrPath = prefix || "";
      if (node.length > 0) {
        const sample = node[0];
        if (sample !== null && typeof sample === "object" && !Array.isArray(sample)) {
          for (const [k, v] of Object.entries(sample)) {
            if (v === null || typeof v !== "object") {
              const key = `${arrPath}|${k}`;
              if (!seenArray.has(key)) {
                seenArray.add(key);
                arrayItems.push({
                  label: arrPath ? `${arrPath}[*].${k}` : `[*].${k}`,
                  arrayPath: arrPath,
                  itemPath: k,
                  sampleValue: v,
                  arrayLength: node.length,
                  valueType: typeof v,
                });
              }
            }
          }
        } else {
          const key = `${arrPath}|`;
          if (!seenArray.has(key)) {
            seenArray.add(key);
            arrayItems.push({
              label: arrPath ? `${arrPath}[*]` : `[*]`,
              arrayPath: arrPath,
              itemPath: "",
              sampleValue: sample,
              arrayLength: node.length,
              valueType: typeof sample,
            });
          }
        }
      }
      return;
    }
    if (typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        const nextPath = prefix ? `${prefix}.${k}` : k;
        if (v === null || typeof v !== "object") {
          if (!seenExact.has(nextPath)) {
            seenExact.add(nextPath);
            exact.push({
              label: nextPath,
              path: nextPath,
              sampleValue: v,
              valueType: v === null ? "null" : typeof v,
            });
          }
        } else {
          walk(v, nextPath, depth + 1);
        }
      }
    }
  }

  walk(data, "", 0);
  return { exact, arrayItems };
}

export { STORAGE_KEY, LEGACY_JOURNEY_STORAGE_KEY, deepEqual, formatValue, interpolateTemplate, splitPath, getByPath, getHeaderCaseInsensitive, normalizeHeadersForSend, extractValueByRule, discoverResponsePaths };
