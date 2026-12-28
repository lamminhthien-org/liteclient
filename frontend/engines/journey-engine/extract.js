const STORAGE_KEY = "postman-lightweight.api-journeys.v1";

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

/**
 * Extract a value from an API response using an extraction rule.
 * rule = {
 *   id, variableName, source: "body" | "header" | "status",
 *   mode: "exact" | "random" | "first" | "last" | "index",
 *   path, arrayPath, itemPath, index
 * }
 */
function extractValueByRule(response, rule, randomFn = Math.random) {
  if (!rule || !rule.variableName) {
    return { ok: false, error: "Extraction rule missing variableName" };
  }
  const source = rule.source || "body";
  if (source === "status") {
    return { ok: true, value: String(response.status ?? "") };
  }
  if (source === "header") {
    const val = getHeaderCaseInsensitive(response.headers, rule.path);
    if (val === undefined) {
      return { ok: false, error: `Header '${rule.path}' not found` };
    }
    return { ok: true, value: String(val) };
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

/**
 * Discover inspectable JSON paths (both exact scalar paths and array-item paths)
 * so the UI can let users click any property to extract or randomly pick from an array.
 */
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

/**
 * Topologically sort journey nodes according to directed edges.
 * When edges exist, only connected workflow nodes are included (isolated scratch nodes
 * sitting unwired on the canvas are skipped unless includeIsolated is true), and connected
 * chains are followed depth-first so a flow completes end-to-end without jumping prematurely.
 */
function orderJourneyNodes(nodes = [], edges = [], options = {}) {
  const includeIsolated = Boolean(options.includeIsolated);
  const nodeMap = new Map();
  const inDegree = new Map();
  const adj = new Map();
  const connectedIds = new Set();

  for (const node of nodes) {
    nodeMap.set(node.id, node);
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    if (edge.source === edge.target) continue;
    connectedIds.add(edge.source);
    connectedIds.add(edge.target);
    adj.get(edge.source).push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
  }

  const activeNodes =
    connectedIds.size > 0 && !includeIsolated
      ? nodes.filter((n) => connectedIds.has(n.id))
      : nodes.slice();

  const sortByPos = (a, b) => {
    const ax = a.position?.x ?? 0;
    const bx = b.position?.x ?? 0;
    if (ax !== bx) return ax - bx;
    const ay = a.position?.y ?? 0;
    const by = b.position?.y ?? 0;
    if (ay !== by) return ay - by;
    return String(a.id).localeCompare(String(b.id));
  };

  const roots = activeNodes.filter((n) => (inDegree.get(n.id) || 0) === 0).sort(sortByPos);
  const ordered = [];
  const visited = new Set();

  // Stack-based topological traversal: unlocked downstream neighbors run next
  // so connected chains complete end-to-end before moving to another root.
  const stack = roots.slice().reverse();

  while (stack.length > 0) {
    const current = stack.pop();
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    ordered.push(current);

    const neighbors = (adj.get(current.id) || [])
      .map((id) => nodeMap.get(id))
      .filter(Boolean)
      .sort(sortByPos);

    const ready = [];
    for (const next of neighbors) {
      const nextDeg = (inDegree.get(next.id) || 0) - 1;
      inDegree.set(next.id, nextDeg);
      if (nextDeg <= 0 && !visited.has(next.id)) {
        ready.push(next);
      }
    }
    for (let i = ready.length - 1; i >= 0; i--) {
      stack.push(ready[i]);
    }
  }

  // Fallback if cycle exists: append remaining active nodes deterministically
  if (ordered.length < activeNodes.length) {
    const remaining = activeNodes.filter((n) => !visited.has(n.id)).sort(sortByPos);
    ordered.push(...remaining);
  }

  return ordered;
}

export { STORAGE_KEY, interpolateTemplate, splitPath, getByPath, getHeaderCaseInsensitive, extractValueByRule, discoverResponsePaths, orderJourneyNodes };
