import { generateId, slugify, getChildItems, flattenCollectionRequests } from "./helpers.js";
import { normalizePathForOpenApi } from "./tree-ops.js";
import { formatYamlScalar, formatYamlKey } from "./mutate-ops.js";

function toYamlLines(value, indent = 0) {
  const pad = "  ".repeat(indent);

  if (value === null || value === undefined || typeof value !== "object") {
    return [`${pad}${formatYamlScalar(value)}`];
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}[]`];
    const lines = [];
    for (const item of value) {
      if (item === null || item === undefined || typeof item !== "object") {
        lines.push(`${pad}- ${formatYamlScalar(item)}`);
      } else if (Array.isArray(item)) {
        if (item.length === 0) {
          lines.push(`${pad}- []`);
        } else {
          lines.push(`${pad}-`);
          lines.push(...toYamlLines(item, indent + 1));
        }
      } else {
        const keys = Object.keys(item);
        if (keys.length === 0) {
          lines.push(`${pad}- {}`);
        } else {
          const firstKey = keys[0];
          const firstVal = item[firstKey];
          const formattedFirstKey = formatYamlKey(firstKey);
          if (
            firstVal === null ||
            firstVal === undefined ||
            typeof firstVal !== "object" ||
            (Array.isArray(firstVal) && firstVal.length === 0) ||
            (!Array.isArray(firstVal) && Object.keys(firstVal).length === 0)
          ) {
            const scalarText =
              Array.isArray(firstVal)
                ? "[]"
                : firstVal && typeof firstVal === "object"
                  ? "{}"
                  : formatYamlScalar(firstVal);
            lines.push(`${pad}- ${formattedFirstKey}: ${scalarText}`);
          } else {
            lines.push(`${pad}- ${formattedFirstKey}:`);
            lines.push(...toYamlLines(firstVal, indent + 2));
          }
          for (let i = 1; i < keys.length; i += 1) {
            const k = keys[i];
            const v = item[k];
            const fk = formatYamlKey(k);
            if (
              v === null ||
              v === undefined ||
              typeof v !== "object" ||
              (Array.isArray(v) && v.length === 0) ||
              (!Array.isArray(v) && Object.keys(v).length === 0)
            ) {
              const scalarText = Array.isArray(v)
                ? "[]"
                : v && typeof v === "object"
                  ? "{}"
                  : formatYamlScalar(v);
              lines.push(`${pad}  ${fk}: ${scalarText}`);
            } else {
              lines.push(`${pad}  ${fk}:`);
              lines.push(...toYamlLines(v, indent + 2));
            }
          }
        }
      }
    }
    return lines;
  }

  const keys = Object.keys(value);
  if (keys.length === 0) return [`${pad}{}`];
  const lines = [];
  for (const key of keys) {
    const val = value[key];
    const fk = formatYamlKey(key);
    if (val === null || val === undefined || typeof val !== "object") {
      lines.push(`${pad}${fk}: ${formatYamlScalar(val)}`);
    } else if (Array.isArray(val) && val.length === 0) {
      lines.push(`${pad}${fk}: []`);
    } else if (!Array.isArray(val) && Object.keys(val).length === 0) {
      lines.push(`${pad}${fk}: {}`);
    } else {
      lines.push(`${pad}${fk}:`);
      lines.push(...toYamlLines(val, indent + 1));
    }
  }
  return lines;
}

function formatOpenApiYaml(spec) {
  return `${toYamlLines(spec, 0).join("\n")}\n`;
}

function createMockConfig(col, { baseUrl = "http://localhost:4010" } = {}) {
  const source = col && typeof col === "object" ? col : {};
  const requests = flattenCollectionRequests(getChildItems(source));

  const routes = requests.map((req) => {
    const method = String(req.method || "GET").toUpperCase();
    const statusCode =
      method === "POST" ? 201 : method === "DELETE" ? 204 : 200;
    const body =
      method === "DELETE"
        ? null
        : {
            ok: true,
            mock: true,
            name: req.name,
            method,
            path: normalizePathForOpenApi(req.url),
          };

    return {
      id: generateId("mock-route"),
      requestId: req.id,
      name: req.name,
      method,
      path: normalizePathForOpenApi(req.url),
      statusCode,
      delayMs: 0,
      headers: {
        "Content-Type": "application/json",
      },
      body,
    };
  });

  return {
    id: generateId("mock"),
    collectionId: source.id || "",
    name: `${String(source.name || "Collection").trim() || "Collection"} Mock`,
    baseUrl: String(baseUrl || "http://localhost:4010").replace(/\/+$/, ""),
    enabled: true,
    createdAt: new Date().toISOString(),
    routes,
  };
}

function splitPathSegments(pathname) {
  const normalized = normalizePathForOpenApi(pathname);
  return normalized.split("/").filter(Boolean);
}

function isDynamicSegment(seg) {
  return (
    (seg.startsWith("{") && seg.endsWith("}")) ||
    seg.startsWith(":")
  );
}

function matchMockRoute(mockConfig, method, url) {
  if (!mockConfig || !Array.isArray(mockConfig.routes)) return null;
  const reqMethod = String(method || "GET").toUpperCase();
  const reqSegments = splitPathSegments(url);

  for (const route of mockConfig.routes) {
    if (!route || String(route.method || "").toUpperCase() !== reqMethod) {
      continue;
    }
    const routeSegments = splitPathSegments(route.path);
    if (routeSegments.length !== reqSegments.length) {
      continue;
    }
    let matched = true;
    for (let i = 0; i < routeSegments.length; i += 1) {
      const rs = routeSegments[i];
      const ts = reqSegments[i];
      if (!isDynamicSegment(rs) && rs !== ts) {
        matched = false;
        break;
      }
    }
    if (matched) return route;
  }

  return null;
}

function createMonitorConfig(
  col,
  { name, intervalMinutes = 60, environmentKey = "", enabled = true } = {}
) {
  const source = col && typeof col === "object" ? col : {};
  const requests = flattenCollectionRequests(getChildItems(source));
  const colName = String(source.name || "Collection").trim() || "Collection";
  const isEnabled = Boolean(enabled);

  return {
    id: generateId("monitor"),
    collectionId: source.id || "",
    name: name && String(name).trim()
      ? String(name).trim()
      : `${colName} Monitor`,
    intervalMinutes: Number(intervalMinutes) > 0 ? Number(intervalMinutes) : 60,
    environmentKey: String(environmentKey || ""),
    enabled: isEnabled,
    status: isEnabled ? "active" : "paused",
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    requestCount: requests.length,
  };
}

function buildPostmanCliCommand(
  col,
  { environmentName = "", iterations = 1, delayMs = 0, bail = false } = {}
) {
  const source = col && typeof col === "object" ? col : {};
  const filename = `${slugify(source.name, "collection")}.postman_collection.json`;
  const parts = ["postman collection run", `"./${filename}"`];

  const env = String(environmentName || "").trim();
  if (env) {
    parts.push(`-e "${env}"`);
  }

  const iter = Number(iterations);
  if (Number.isFinite(iter) && iter > 1) {
    parts.push(`-n ${Math.floor(iter)}`);
  }

  const delay = Number(delayMs);
  if (Number.isFinite(delay) && delay > 0) {
    parts.push(`--delay-request ${Math.floor(delay)}`);
  }

  if (bail) {
    parts.push("--bail");
  }

  return parts.join(" ");
}

function buildCiCdYaml(
  col,
  { environmentName = "", iterations = 1, delayMs = 0, bail = false } = {}
) {
  const source = col && typeof col === "object" ? col : {};
  const colName = String(source.name || "Collection").trim() || "Collection";
  const cliCommand = buildPostmanCliCommand(source, {
    environmentName,
    iterations,
    delayMs,
    bail,
  });

  return [
    `name: Run ${colName} API Tests`,
    "",
    "on:",
    "  push:",
    "    branches: [main]",
    "  pull_request:",
    "    branches: [main]",
    "  workflow_dispatch:",
    "",
    "jobs:",
    "  api-tests:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Checkout repository",
    "        uses: actions/checkout@v4",
    "",
    "      - name: Install Postman CLI",
    "        run: curl -o- https://dl-cli.pstmn.io/install/linux64.sh | sh",
    "",
    `      - name: Run ${colName}`,
    `        run: ${cliCommand}`,
    "",
  ].join("\n");
}

export { toYamlLines, formatOpenApiYaml, createMockConfig, splitPathSegments, isDynamicSegment, matchMockRoute, createMonitorConfig, buildPostmanCliCommand, buildCiCdYaml };
