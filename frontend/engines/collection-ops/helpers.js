const METHOD_ORDER = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];
const METHOD_RANK = new Map(METHOD_ORDER.map((m, i) => [m, i]));

let idCounter = 0;

function generateId(prefix = "local") {
  idCounter += 1;
  const safePrefix = String(prefix || "local")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-") || "local";
  const rand = Math.random().toString(36).slice(2, 6);
  return `${safePrefix}-${Date.now()}-${idCounter.toString(36)}-${rand}`;
}

function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (Array.isArray(value)) {
    return value.map((entry) => deepClone(entry));
  }
  const copy = {};
  for (const key of Object.keys(value)) {
    copy[key] = deepClone(value[key]);
  }
  return copy;
}

function slugify(text, fallback = "collection") {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

function extractUrlString(rawUrl) {
  if (typeof rawUrl === "string") return rawUrl;
  if (rawUrl && typeof rawUrl === "object") {
    if (typeof rawUrl.raw === "string") return rawUrl.raw;
    const protocol = rawUrl.protocol ? `${rawUrl.protocol}://` : "";
    const host = Array.isArray(rawUrl.host)
      ? rawUrl.host.join(".")
      : String(rawUrl.host || "");
    const port = rawUrl.port ? `:${rawUrl.port}` : "";
    const path = Array.isArray(rawUrl.path)
      ? rawUrl.path.join("/")
      : String(rawUrl.path || "");
    return `${protocol}${host}${port}${path ? `/${path.replace(/^\/+/, "")}` : ""}`;
  }
  return "";
}

function extractDescriptionText(desc) {
  if (!desc) return "";
  if (typeof desc === "string") return desc;
  if (typeof desc === "object" && typeof desc.content === "string") {
    return desc.content;
  }
  return "";
}

function getChildItems(item) {
  if (!item || typeof item !== "object") return [];
  if (Array.isArray(item.items)) return item.items;
  if (Array.isArray(item.item)) return item.item;
  return [];
}

function isFolderItem(item) {
  if (!item || typeof item !== "object") return false;
  if (item.$kind === "folder") return true;
  if (item.method || item.request) return false;
  return Array.isArray(item.items) || Array.isArray(item.item) || !item.method;
}

function getItemMethod(item) {
  if (!item || typeof item !== "object") return "";
  const raw = item.method ?? item.request?.method ?? "";
  return raw ? String(raw).toUpperCase() : "";
}

function flattenCollectionRequests(items, folderPath = []) {
  const result = [];
  const list = Array.isArray(items) ? items : [];
  const currentPath = Array.isArray(folderPath) ? folderPath : [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (isFolderItem(item)) {
      const nextPath = item.name
        ? [...currentPath, String(item.name)]
        : [...currentPath];
      const children = getChildItems(item);
      result.push(...flattenCollectionRequests(children, nextPath));
    } else {
      result.push({
        item,
        id: item.id != null ? String(item.id) : "",
        name: String(item.name || "Untitled Request"),
        method: getItemMethod(item) || "GET",
        url: extractUrlString(item.url ?? item.request?.url ?? ""),
        folderPath: [...currentPath],
      });
    }
  }

  return result;
}

function insertIntoFolder(items, parentFolderId, newEntry) {
  if (!parentFolderId) {
    items.push(newEntry);
    return true;
  }
  for (const entry of items) {
    if (!entry || typeof entry !== "object") continue;
    if (isFolderItem(entry)) {
      if (entry.id === parentFolderId) {
        if (!Array.isArray(entry.items)) {
          entry.items = Array.isArray(entry.item) ? entry.item : [];
        }
        entry.items.push(newEntry);
        return true;
      }
      const childList = Array.isArray(entry.items)
        ? entry.items
        : Array.isArray(entry.item)
          ? entry.item
          : null;
      if (childList && insertIntoFolder(childList, parentFolderId, newEntry)) {
        return true;
      }
    }
  }
  return false;
}

function addFolderToItems(items, name, parentFolderId = null) {
  const nextItems = deepClone(Array.isArray(items) ? items : []);
  const folder = {
    id: generateId("local-folder"),
    name: String(name || "New Folder").trim() || "New Folder",
    $kind: "folder",
    isLocal: true,
    items: [],
  };
  const inserted = insertIntoFolder(nextItems, parentFolderId, folder);
  if (!inserted) {
    nextItems.push(folder);
  }
  return { items: nextItems, folder };
}

function addRequestToItems(items, reqInput = {}, parentFolderId = null) {
  const nextItems = deepClone(Array.isArray(items) ? items : []);
  const input = reqInput && typeof reqInput === "object" ? reqInput : {};
  const request = {
    id: input.id ? String(input.id) : generateId("local-req"),
    name: String(input.name || "Untitled Request").trim() || "Untitled Request",
    $kind: "http-request",
    isLocal: true,
    method: String(input.method || "GET").toUpperCase(),
    url: extractUrlString(input.url),
    headers: Array.isArray(input.headers) ? deepClone(input.headers) : [],
    queryParams: Array.isArray(input.queryParams)
      ? deepClone(input.queryParams)
      : [],
    body: input.body !== undefined ? deepClone(input.body) : null,
    auth: input.auth !== undefined ? deepClone(input.auth) : null,
    description: input.description !== undefined ? input.description : null,
    scripts: input.scripts !== undefined ? deepClone(input.scripts) : null,
  };
  const inserted = insertIntoFolder(nextItems, parentFolderId, request);
  if (!inserted) {
    nextItems.push(request);
  }
  return { items: nextItems, request };
}

function regenerateItemIds(item) {
  const cloned = deepClone(item);
  if (!cloned || typeof cloned !== "object") return cloned;
  if (isFolderItem(cloned)) {
    cloned.id = generateId("local-folder");
    if (Array.isArray(cloned.items)) {
      cloned.items = cloned.items.map(regenerateItemIds);
    }
    if (Array.isArray(cloned.item)) {
      cloned.item = cloned.item.map(regenerateItemIds);
    }
  } else {
    cloned.id = generateId("local-req");
  }
  return cloned;
}

function renameRequestInItems(items, requestId, newName) {
  const nextItems = deepClone(Array.isArray(items) ? items : []);
  const trimmed = String(newName || "").trim();
  if (!requestId || !trimmed) return { items: nextItems, request: null };
  let updated = null;
  function walk(list) {
    if (!Array.isArray(list)) return false;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (!isFolderItem(item) && item.id === requestId) {
        item.name = trimmed;
        updated = item;
        return true;
      }
      const children = Array.isArray(item.items)
        ? item.items
        : Array.isArray(item.item)
          ? item.item
          : null;
      if (children && walk(children)) return true;
    }
    return false;
  }
  walk(nextItems);
  return { items: nextItems, request: updated };
}

function duplicateRequestInItems(items, requestId) {
  const nextItems = deepClone(Array.isArray(items) ? items : []);
  if (!requestId) return { items: nextItems, request: null };
  let clonedReq = null;
  function walk(list) {
    if (!Array.isArray(list)) return false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== "object") continue;
      if (!isFolderItem(item) && item.id === requestId) {
        const copy = regenerateItemIds(item);
        const baseName = String(item.name || "Untitled Request").trim() || "Untitled Request";
        copy.name = `${baseName} Copy`;
        copy.isLocal = true;
        list.splice(i + 1, 0, copy);
        clonedReq = copy;
        return true;
      }
      const children = Array.isArray(item.items)
        ? item.items
        : Array.isArray(item.item)
          ? item.item
          : null;
      if (children && walk(children)) return true;
    }
    return false;
  }
  walk(nextItems);
  return { items: nextItems, request: clonedReq };
}

function deleteRequestFromItems(items, requestId) {
  const nextItems = deepClone(Array.isArray(items) ? items : []);
  if (!requestId) return { items: nextItems, deleted: null };
  let deleted = null;
  function walk(list) {
    if (!Array.isArray(list)) return false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== "object") continue;
      if (!isFolderItem(item) && item.id === requestId) {
        deleted = list.splice(i, 1)[0];
        return true;
      }
      const children = Array.isArray(item.items)
        ? item.items
        : Array.isArray(item.item)
          ? item.item
          : null;
      if (children && walk(children)) return true;
    }
    return false;
  }
  walk(nextItems);
  return { items: nextItems, deleted };
}

function duplicateCollection(col, { name } = {}) {
  const source = col && typeof col === "object" ? col : {};
  const cloned = deepClone(source);
  const defaultName = `${String(source.name || "Collection").trim() || "Collection"} Copy`;
  cloned.id = generateId("local-col");
  cloned.name = name !== undefined && String(name).trim()
    ? String(name).trim()
    : defaultName;
  if (Array.isArray(cloned.items)) {
    cloned.items = cloned.items.map(regenerateItemIds);
  }
  if (Array.isArray(cloned.item)) {
    cloned.item = cloned.item.map(regenerateItemIds);
  }
  return cloned;
}

export { METHOD_ORDER, METHOD_RANK, idCounter, generateId, deepClone, slugify, extractUrlString, extractDescriptionText, getChildItems, isFolderItem, getItemMethod, flattenCollectionRequests, insertIntoFolder, addFolderToItems, addRequestToItems, regenerateItemIds, renameRequestInItems, duplicateRequestInItems, deleteRequestFromItems, duplicateCollection };
