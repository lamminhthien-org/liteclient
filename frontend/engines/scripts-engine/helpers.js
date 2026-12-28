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

function normalizeVariablesMap(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.disabled === true || entry.enabled === false) continue;
      const key = String(entry.key ?? entry.name ?? "").trim();
      if (!key) continue;
      const val = entry.currentValue ?? entry.value ?? "";
      out[key] = typeof val === "string" ? val : String(val ?? "");
    }
    return out;
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      const key = String(k).trim();
      if (!key) continue;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        if (v.disabled === true || v.enabled === false) continue;
        const val = v.currentValue ?? v.value ?? "";
        out[key] = typeof val === "string" ? val : String(val ?? "");
      } else if (v !== undefined && v !== null) {
        out[key] = String(v);
      }
    }
  }
  return out;
}

function resolveVariableScopes(collectionVars, envVars) {
  const col = collectionVars && typeof collectionVars === "object" ? collectionVars : {};
  const env = envVars && typeof envVars === "object" ? envVars : {};
  const merged = {};
  const details = {};

  for (const [k, v] of Object.entries(col)) {
    if (v !== undefined && v !== null) {
      merged[k] = String(v);
      details[k] = { value: String(v), scope: "collection" };
    }
  }
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v !== null) {
      merged[k] = String(v);
      details[k] = { value: String(v), scope: "environment" };
    }
  }
  return { merged, details };
}

function interpolateVariables(template, vars) {
  if (typeof template !== "string") return template;
  if (!vars || typeof vars !== "object") return template;
  return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return match;
  });
}

function createHeadersObject(rawHeaders) {
  const obj = {};
  if (Array.isArray(rawHeaders)) {
    for (const entry of rawHeaders) {
      if (Array.isArray(entry) && entry[0]) {
        obj[String(entry[0])] = String(entry[1] ?? "");
      } else if (entry && typeof entry === "object" && (entry.key || entry.name)) {
        obj[String(entry.key ?? entry.name)] = String(entry.value ?? "");
      }
    }
  } else if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      obj[k] = String(v ?? "");
    }
  }

  Object.defineProperties(obj, {
    add: {
      enumerable: false,
      value(header) {
        if (header && header.key) {
          obj[String(header.key)] = String(header.value ?? "");
        }
      },
    },
    upsert: {
      enumerable: false,
      value(header) {
        if (header && header.key) {
          obj[String(header.key)] = String(header.value ?? "");
        }
      },
    },
    get: {
      enumerable: false,
      value(name) {
        const target = String(name || "").toLowerCase();
        for (const [k, v] of Object.entries(obj)) {
          if (k.toLowerCase() === target) return v;
        }
        return undefined;
      },
    },
    remove: {
      enumerable: false,
      value(name) {
        const target = String(name || "").toLowerCase();
        for (const k of Object.keys(obj)) {
          if (k.toLowerCase() === target) delete obj[k];
        }
      },
    },
    toObject: {
      enumerable: false,
      value() {
        return { ...obj };
      },
    },
  });

  return obj;
}

export { deepEqual, formatValue, normalizeVariablesMap, resolveVariableScopes, interpolateVariables, createHeadersObject };
