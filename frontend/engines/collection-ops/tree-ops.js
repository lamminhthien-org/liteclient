import { METHOD_RANK, deepClone, getChildItems, isFolderItem, getItemMethod, flattenCollectionRequests, duplicateCollection } from "./helpers.js";

function compareItemsByMode(a, b, mode) {
  const nameA = String((a && a.name) || "").toLowerCase();
  const nameB = String((b && b.name) || "").toLowerCase();

  if (mode === "name-desc") {
    return nameB.localeCompare(nameA);
  }

  if (mode === "method") {
    const rankA = isFolderItem(a)
      ? 99
      : METHOD_RANK.has(getItemMethod(a))
        ? METHOD_RANK.get(getItemMethod(a))
        : 98;
    const rankB = isFolderItem(b)
      ? 99
      : METHOD_RANK.has(getItemMethod(b))
        ? METHOD_RANK.get(getItemMethod(b))
        : 98;
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    return nameA.localeCompare(nameB);
  }

  return nameA.localeCompare(nameB);
}

function sortCollectionItems(items, mode = "name-asc", recursive = true) {
  const list = deepClone(Array.isArray(items) ? items : []);
  list.sort((a, b) => compareItemsByMode(a, b, mode));
  if (recursive) {
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      if (isFolderItem(entry)) {
        if (Array.isArray(entry.items)) {
          entry.items = sortCollectionItems(entry.items, mode, true);
        }
        if (Array.isArray(entry.item)) {
          entry.item = sortCollectionItems(entry.item, mode, true);
        }
      }
    }
  }
  return list;
}

function forkCollection(
  col,
  {
    targetWorkspaceId = "__local__",
    targetWorkspaceName = "Local Workspace",
    label,
    envKeys = [],
    autoPull = false,
    watchSource = true,
    useAs = "fork",
  } = {}
) {
  const source = col && typeof col === "object" ? col : {};
  const sourceName = String(source.name || "Collection").trim() || "Collection";
  const forkName = label && String(label).trim()
    ? String(label).trim()
    : `${sourceName}'s Fork`;
  const forkedAt = new Date().toISOString();
  const normalizedEnvKeys = Array.isArray(envKeys) ? [...envKeys] : [];
  const normalizedUseAs = useAs === "dependency" ? "dependency" : "fork";

  const collection = duplicateCollection(source, { name: forkName });
  collection.workspaceId = targetWorkspaceId;
  collection.workspaceName = targetWorkspaceName;
  collection.isLocal = targetWorkspaceId === "__local__";
  collection.forkedFrom = {
    id: source.id || "",
    name: sourceName,
    useAs: normalizedUseAs,
    autoPull: Boolean(autoPull),
    watchSource: Boolean(watchSource),
    envKeys: normalizedEnvKeys,
    forkedAt,
  };

  const forkMeta = {
    sourceCollectionId: source.id || "",
    sourceCollectionName: sourceName,
    forkedCollectionId: collection.id,
    label: forkName,
    targetWorkspaceId,
    targetWorkspaceName,
    useAs: normalizedUseAs,
    autoPull: Boolean(autoPull),
    watchSource: Boolean(watchSource),
    envKeys: normalizedEnvKeys,
    forkedAt,
  };

  const dependencyDescriptor =
    normalizedUseAs === "dependency"
      ? {
          type: "local-dependency",
          name: forkName,
          sourceCollectionId: source.id || "",
          sourceCollectionName: sourceName,
          localCollectionId: collection.id,
          workspaceId: targetWorkspaceId,
          workspaceName: targetWorkspaceName,
          envKeys: normalizedEnvKeys,
          autoPull: Boolean(autoPull),
          watchSource: Boolean(watchSource),
          linkedAt: forkedAt,
        }
      : null;

  return {
    collection,
    forkMeta,
    dependencyDescriptor,
  };
}

function moveCollection(
  col,
  { targetWorkspaceId, targetWorkspaceName, monitors = [] } = {}
) {
  const source = col && typeof col === "object" ? col : {};
  const movedAt = new Date().toISOString();
  const collection = deepClone(source);
  if (targetWorkspaceId !== undefined) {
    collection.workspaceId = targetWorkspaceId;
    collection.isLocal = targetWorkspaceId === "__local__";
  }
  if (targetWorkspaceName !== undefined) {
    collection.workspaceName = targetWorkspaceName;
  }
  collection.movedAt = movedAt;

  let pausedMonitorCount = 0;
  const updatedMonitors = (Array.isArray(monitors) ? monitors : []).map((m) => {
    const cloned = deepClone(m);
    if (cloned && source.id && cloned.collectionId === source.id) {
      cloned.status = "paused";
      cloned.enabled = false;
      cloned.pausedReason = "Collection moved to another workspace";
      cloned.updatedAt = movedAt;
      pausedMonitorCount += 1;
    }
    return cloned;
  });

  return {
    collection,
    updatedMonitors,
    pausedMonitorCount,
  };
}

function generateTestsForCollection(col) {
  const source = col && typeof col === "object" ? col : {};
  const requests = flattenCollectionRequests(getChildItems(source));

  return requests.map((req) => {
    const method = String(req.method || "GET").toUpperCase();
    const lines = [];

    if (method === "POST") {
      lines.push('pm.test("Status code is 200 or 201 (2xx)", function () {');
      lines.push("  const code = pm.response.code;");
      lines.push(
        "  pm.expect(code === 200 || code === 201 || (code >= 200 && code < 300)).to.be.true;"
      );
      lines.push("});");
    } else {
      lines.push('pm.test("Status code is 200 or 204 (2xx)", function () {');
      lines.push("  const code = pm.response.code;");
      lines.push(
        "  pm.expect(code === 200 || code === 204 || (code >= 200 && code < 300)).to.be.true;"
      );
      lines.push("});");
    }

    lines.push("");
    lines.push('pm.test("Response time is less than 2000ms", function () {');
    lines.push("  pm.expect(pm.response.responseTime).to.be.below(2000);");
    lines.push("});");

    if (method !== "DELETE") {
      lines.push("");
      lines.push(
        'pm.test("Response has JSON content-type and valid JSON", function () {'
      );
      lines.push(
        '  const contentType = pm.response.headers.get("Content-Type") || "";'
      );
      lines.push(
        '  pm.expect(contentType.toLowerCase()).to.include("application/json");'
      );
      lines.push("  pm.expect(() => pm.response.json()).to.not.throw();");
      lines.push("});");
    }

    return {
      requestId: req.id,
      name: req.name,
      method,
      url: req.url,
      script: lines.join("\n"),
    };
  });
}

function normalizePathForOpenApi(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str) return "/";

  const noHash = str.split("#")[0];
  const noQuery = noHash.split("?")[0];

  let pathPart = noQuery;
  const schemeMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*(.*)$/.exec(noQuery);
  if (schemeMatch) {
    pathPart = schemeMatch[1] || "/";
  } else if (/^\{\{[^}]+\}\}/.test(noQuery)) {
    const rest = noQuery.replace(/^\{\{[^}]+\}\}/, "");
    if (rest.startsWith("/") || rest === "") {
      pathPart = rest || "/";
    } else {
      const slashIdx = rest.indexOf("/");
      pathPart = slashIdx >= 0 ? rest.slice(slashIdx) : "/";
    }
  } else if (!pathPart.startsWith("/")) {
    const slashIdx = pathPart.indexOf("/");
    if (slashIdx >= 0 && /[.:]/.test(pathPart.slice(0, slashIdx))) {
      pathPart = pathPart.slice(slashIdx);
    } else {
      pathPart = `/${pathPart}`;
    }
  }

  if (!pathPart.startsWith("/")) {
    pathPart = `/${pathPart}`;
  }

  // Convert :param and {{var}} path segments to {param} / {var}
  pathPart = pathPart
    .replace(/\{\{\s*([^}\s]+)\s*\}\}/g, "{$1}")
    .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, "{$1}");

  // Normalize duplicate slashes
  pathPart = pathPart.replace(/\/{2,}/g, "/");
  return pathPart || "/";
}

function extractQueryParamsFromRequest(item, urlStr) {
  const params = [];
  const seen = new Set();

  const explicit = item.queryParams ?? item.request?.url?.query;
  if (Array.isArray(explicit)) {
    for (const p of explicit) {
      if (!p || (!p.key && !p.name)) continue;
      if (p.disabled === true || p.enabled === false) continue;
      const name = String(p.key ?? p.name);
      if (seen.has(name)) continue;
      seen.add(name);
      params.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
        ...(p.value !== undefined && p.value !== "" ? { example: String(p.value) } : {}),
      });
    }
  }

  const noHash = String(urlStr || "").split("#")[0];
  const qIdx = noHash.indexOf("?");
  if (qIdx >= 0) {
    const qs = noHash.slice(qIdx + 1);
    for (const pair of qs.split("&")) {
      if (!pair) continue;
      const eqIdx = pair.indexOf("=");
      const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
      const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : "";
      const name = decodeURIComponent(rawKey.replace(/\+/g, " "));
      if (!name || seen.has(name)) continue;
      seen.add(name);
      params.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
        ...(rawVal
          ? { example: decodeURIComponent(rawVal.replace(/\+/g, " ")) }
          : {}),
      });
    }
  }

  return params;
}

export { compareItemsByMode, sortCollectionItems, forkCollection, moveCollection, generateTestsForCollection, normalizePathForOpenApi, extractQueryParamsFromRequest };
