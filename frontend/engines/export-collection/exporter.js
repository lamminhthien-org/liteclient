import { POSTMAN_V21_SCHEMA, extractDescriptionText, buildPostmanUrl, buildPostmanHeaders } from "./url-headers.js";
import { buildPostmanBody, buildPostmanAuth, buildPostmanEvents, buildPostmanVariables } from "./body-scripts.js";

function convertItemToPostmanV21(item, options = {}) {
  if (!item || typeof item !== "object") return null;

  const reqOverrides = options.requestOverrides || {};
  const itemOverride = item.id ? reqOverrides[item.id] : null;
  const isFolder =
    item.$kind === "folder" ||
    (Array.isArray(item.items) && item.items.length > 0 && !item.method) ||
    (Array.isArray(item.item) && !item.request && !item.method);

  if (isFolder) {
    const childItems = Array.isArray(item.items) ? item.items : item.item || [];
    const folder = {
      name: String(item.name || "Folder"),
      item: childItems
        .map((child) => convertItemToPostmanV21(child, options))
        .filter(Boolean),
    };
    const desc = extractDescriptionText(item.description);
    if (desc) folder.description = desc;
    const auth = buildPostmanAuth(item.auth);
    if (auth) folder.auth = auth;
    const events = buildPostmanEvents(item);
    if (events.length > 0) folder.event = events;
    return folder;
  }

  const headers = buildPostmanHeaders(item.headers ?? item.request?.header);
  const method = String(item.method ?? item.request?.method ?? "GET").toUpperCase();
  const rawUrl = item.url ?? item.request?.url ?? "";
  const queryParams = item.queryParams ?? item.request?.url?.query ?? null;
  const body = buildPostmanBody(item.body ?? item.request?.body, headers);
  const authSource =
    itemOverride && itemOverride.auth !== undefined
      ? itemOverride.auth
      : item.auth ?? item.request?.auth;
  const auth = buildPostmanAuth(authSource);
  const descSource =
    itemOverride && itemOverride.description !== undefined
      ? itemOverride.description
      : item.description ?? item.request?.description;
  const description = extractDescriptionText(descSource);

  const request = {
    method,
    header: headers,
    url: buildPostmanUrl(rawUrl, queryParams),
  };
  if (body) request.body = body;
  if (auth) request.auth = auth;
  if (description) request.description = description;

  const exported = {
    name: String(item.name || "Untitled Request"),
    request,
    response: Array.isArray(item.examples)
      ? item.examples
      : Array.isArray(item.response)
        ? item.response
        : [],
  };
  const events = buildPostmanEvents(item);
  if (events.length > 0) {
    exported.event = events;
  }
  return exported;
}

function convertCollectionToPostmanV21(collection, overrides = {}) {
  const col = collection && typeof collection === "object" ? collection : {};
  const name = String(overrides.name ?? col.name ?? "Exported Collection").trim() || "Exported Collection";
  const description = extractDescriptionText(
    overrides.description !== undefined ? overrides.description : col.description
  );
  const rawItems = Array.isArray(col.items) ? col.items : Array.isArray(col.item) ? col.item : [];

  const info = {
    _postman_id: String(col.id || `export-${Date.now()}`),
    name,
    schema: POSTMAN_V21_SCHEMA,
  };
  if (description) {
    info.description = description;
  }

  const result = {
    info,
    item: rawItems
      .map((it) => convertItemToPostmanV21(it, overrides))
      .filter(Boolean),
  };

  const auth = buildPostmanAuth(overrides.auth !== undefined ? overrides.auth : col.auth);
  if (auth) {
    result.auth = auth;
  }

  const rawVars =
    overrides.variables !== undefined
      ? overrides.variables
      : col.variables ?? col.variable;
  const variables = buildPostmanVariables(rawVars);
  if (variables.length > 0) {
    result.variable = variables;
  }

  const events = buildPostmanEvents(
    overrides.events ? { event: overrides.events } : col
  );
  if (events.length > 0) {
    result.event = events;
  }

  return result;
}

function formatCollectionJson(collection, overrides = {}) {
  return JSON.stringify(convertCollectionToPostmanV21(collection, overrides), null, 2);
}

export { convertItemToPostmanV21, convertCollectionToPostmanV21, formatCollectionJson };
