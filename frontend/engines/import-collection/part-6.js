import { generateId, deepClone, extractDescriptionText, normalizeAuth } from "./normalize.js";
import { normalizeScripts, normalizeVariables, convertEntry } from "./postman-v2.js";
import { parseYaml } from "./openapi.js";
import { parseOpenApi3 } from "./insomnia-har.js";
import { parseSwagger2, parseHar } from "./importer.js";

function parsePostmanCollection(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: "Collection input is empty." };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (jsonErr) {
      try {
        parsed = parseYaml(trimmed);
      } catch (yamlErr) {
        return {
          ok: false,
          error: `Invalid JSON or YAML: ${jsonErr && jsonErr.message ? jsonErr.message : yamlErr.message}`,
        };
      }
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "Collection must be a JSON or YAML object.",
    };
  }

  // OpenAPI 3.0 / 3.1
  if (typeof parsed.openapi === "string") {
    return parseOpenApi3(parsed);
  }

  // Swagger 2.0
  if (typeof parsed.swagger === "string") {
    return parseSwagger2(parsed);
  }

  // HAR 1.2
  if (parsed.log && typeof parsed.log === "object" && Array.isArray(parsed.log.entries)) {
    return parseHar(parsed);
  }

  const isPostmanFormat =
    parsed.info &&
    typeof parsed.info === "object" &&
    Array.isArray(parsed.item);

  const isNativeFormat =
    parsed.$kind === "collection" && Array.isArray(parsed.items);

  if (!isPostmanFormat && !isNativeFormat) {
    return {
      ok: false,
      error:
        "Unrecognized collection format. Expected Postman v2.0/v2.1, OpenAPI 3.0/3.1, Swagger 2.0, HAR 1.2, or Postman Lightweight native format.",
    };
  }

  const rawName = isPostmanFormat ? parsed.info.name : parsed.name;
  const name = String(rawName || "").trim();
  if (!name) {
    return {
      ok: false,
      error: "Collection is missing a name.",
    };
  }

  const rawDesc = isPostmanFormat ? parsed.info.description : parsed.description;
  const rawItems = isPostmanFormat ? parsed.item : parsed.items;
  const stats = { folders: 0, requests: 0 };
  const items = rawItems
    .map((entry) => convertEntry(entry, stats))
    .filter(Boolean);

  const collection = {
    id: generateId("local-col"),
    name,
    $kind: "collection",
    isLocal: true,
    description: extractDescriptionText(rawDesc) || null,
    auth: normalizeAuth(parsed.auth),
    variables: normalizeVariables(parsed.variable ?? parsed.variables),
    scripts: normalizeScripts(parsed),
    items,
  };

  return {
    ok: true,
    format: isPostmanFormat ? "postman-v2" : "native",
    collection,
    stats,
  };
}

function mergeImportedCollection(localData, importedCol, mode = "create") {
  const base =
    localData && typeof localData === "object"
      ? deepClone(localData)
      : { collections: [], environments: null, preferOffline: false };
  if (!Array.isArray(base.collections)) {
    base.collections = [];
  }

  const incoming = deepClone(importedCol);

  if (mode === "overwrite") {
    const incomingName = String(incoming.name || "").trim().toLowerCase();
    const idx = base.collections.findIndex((c) => {
      if (!c || typeof c !== "object") return false;
      if (incoming.id && c.id === incoming.id) return true;
      if (incomingName && String(c.name || "").trim().toLowerCase() === incomingName) {
        return true;
      }
      return false;
    });

    if (idx >= 0) {
      const existing = base.collections[idx];
      const updated = {
        ...existing,
        name: incoming.name || existing.name,
        $kind: "collection",
        isLocal: true,
        description: incoming.description ?? null,
        variables: incoming.variables ?? [],
        auth: incoming.auth ?? null,
        scripts: incoming.scripts ?? null,
        items: Array.isArray(incoming.items) ? incoming.items : [],
      };
      base.collections[idx] = updated;
      return {
        localData: base,
        collection: updated,
        action: "overwritten",
      };
    }
  }

  base.collections.push(incoming);
  return {
    localData: base,
    collection: incoming,
    action: "created",
  };
}

export { parsePostmanCollection, mergeImportedCollection };
