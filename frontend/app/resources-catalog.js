import { state } from "./state.js";
import { escapeHtml } from "./utils.js";

// =========================================================================
// Resources Panel (Import Collection, Fork Collection, Git Sync)
// =========================================================================
const GIT_CONFIG_STORAGE_KEY = "postman-lightweight.git-config.v1";

export function loadGitConfig() {
  try {
    const raw = localStorage.getItem(GIT_CONFIG_STORAGE_KEY);
    if (!raw) return { repoPath: "", remoteUrl: "", branch: "main" };
    const parsed = JSON.parse(raw);
    return {
      repoPath: typeof parsed.repoPath === "string" ? parsed.repoPath : "",
      remoteUrl: typeof parsed.remoteUrl === "string" ? parsed.remoteUrl : "",
      branch: typeof parsed.branch === "string" && parsed.branch.trim() ? parsed.branch : "main",
    };
  } catch {
    return { repoPath: "", remoteUrl: "", branch: "main" };
  }
}

export function saveGitConfig(cfg) {
  try {
    localStorage.setItem(GIT_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export function populateResourcesForkSelect() {
  const selectEl = document.getElementById("res-fork-select");
  const forkBtn = document.getElementById("res-fork-btn");
  if (!selectEl || !forkBtn) return;

  const seen = new Set();
  const items = [];
  for (const col of state.collections || []) {
    if (col && col.id && !seen.has(col.id)) {
      seen.add(col.id);
      items.push({ id: col.id, name: col.name || col.id });
    }
  }
  for (const col of state.localData?.collections || []) {
    if (col && col.id && !seen.has(col.id)) {
      seen.add(col.id);
      items.push({ id: col.id, name: `${col.name || col.id} (Local)` });
    }
  }

  const prev = selectEl.value;
  if (!items.length) {
    selectEl.innerHTML = `<option value="">No collections available</option>`;
    forkBtn.disabled = true;
    return;
  }

  selectEl.innerHTML = items
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join("");
  if (prev && items.some((c) => c.id === prev)) {
    selectEl.value = prev;
  }
  forkBtn.disabled = false;
}

export function refreshResourcesPanel() {
  populateResourcesForkSelect();
  const cfg = loadGitConfig();
  const repoPathInput = document.getElementById("git-repo-path");
  const remoteUrlInput = document.getElementById("git-remote-url");
  const branchInput = document.getElementById("git-branch");
  if (repoPathInput && !repoPathInput.value) repoPathInput.value = cfg.repoPath;
  if (remoteUrlInput && !remoteUrlInput.value) remoteUrlInput.value = cfg.remoteUrl;
  if (branchInput && !branchInput.value) branchInput.value = cfg.branch;
}

export const PUBLIC_RESOURCE_CATALOG = [
  {
    id: "pub-jsonplaceholder",
    name: "JSONPlaceholder REST API",
    category: "REST",
    description: "Free fake REST API for prototyping and testing CRUD requests.",
    variables: [{ key: "baseUrl", value: "https://jsonplaceholder.typicode.com", enabled: true }],
    items: [
      {
        id: "pub-jp-1",
        $kind: "request",
        name: "List Posts",
        method: "GET",
        url: "{{baseUrl}}/posts",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-jp-2",
        $kind: "request",
        name: "Get Post by ID",
        method: "GET",
        url: "{{baseUrl}}/posts/1",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-jp-3",
        $kind: "request",
        name: "Create Post",
        method: "POST",
        url: "{{baseUrl}}/posts",
        headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
        params: [],
        body: {
          mode: "raw",
          raw: JSON.stringify({ title: "Hello", body: "World", userId: 1 }, null, 2),
          rawLanguage: "json",
        },
      },
      {
        id: "pub-jp-4",
        $kind: "request",
        name: "List Users",
        method: "GET",
        url: "{{baseUrl}}/users",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
    ],
  },
  {
    id: "pub-github-rest",
    name: "GitHub Public REST API",
    category: "Developer",
    description: "Public endpoints for GitHub users, repositories, and search.",
    variables: [{ key: "baseUrl", value: "https://api.github.com", enabled: true }],
    items: [
      {
        id: "pub-gh-1",
        $kind: "request",
        name: "Get User Profile",
        method: "GET",
        url: "{{baseUrl}}/users/octocat",
        headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-gh-2",
        $kind: "request",
        name: "List User Repositories",
        method: "GET",
        url: "{{baseUrl}}/users/octocat/repos",
        headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
        params: [{ key: "per_page", value: "10", enabled: true }],
        body: { mode: "none" },
      },
      {
        id: "pub-gh-3",
        $kind: "request",
        name: "Get Repository",
        method: "GET",
        url: "{{baseUrl}}/repos/octocat/Hello-World",
        headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-gh-4",
        $kind: "request",
        name: "Search Repositories",
        method: "GET",
        url: "{{baseUrl}}/search/repositories?q=postman",
        headers: [{ key: "Accept", value: "application/vnd.github+json", enabled: true }],
        params: [{ key: "q", value: "postman", enabled: true }],
        body: { mode: "none" },
      },
    ],
  },
  {
    id: "pub-swagger-petstore",
    name: "Swagger Petstore (OpenAPI)",
    category: "OpenAPI",
    description: "Classic OpenAPI 3.0 sample store API for pets and inventory.",
    variables: [{ key: "baseUrl", value: "https://petstore3.swagger.io/api/v3", enabled: true }],
    items: [
      {
        id: "pub-pet-1",
        $kind: "request",
        name: "Find Pets by Status",
        method: "GET",
        url: "{{baseUrl}}/pet/findByStatus?status=available",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [{ key: "status", value: "available", enabled: true }],
        body: { mode: "none" },
      },
      {
        id: "pub-pet-2",
        $kind: "request",
        name: "Get Pet by ID",
        method: "GET",
        url: "{{baseUrl}}/pet/1",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-pet-3",
        $kind: "request",
        name: "Add New Pet",
        method: "POST",
        url: "{{baseUrl}}/pet",
        headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
        params: [],
        body: {
          mode: "raw",
          raw: JSON.stringify({ id: 101, name: "doggie", status: "available" }, null, 2),
          rawLanguage: "json",
        },
      },
      {
        id: "pub-pet-4",
        $kind: "request",
        name: "Store Inventory",
        method: "GET",
        url: "{{baseUrl}}/store/inventory",
        headers: [{ key: "Accept", value: "application/json", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
    ],
  },
  {
    id: "pub-httpbin",
    name: "HTTPBin Echo & Testing",
    category: "Testing",
    description: "HTTP request & response echo service for inspecting headers, auth, and delays.",
    variables: [{ key: "baseUrl", value: "https://httpbin.org", enabled: true }],
    items: [
      {
        id: "pub-hb-1",
        $kind: "request",
        name: "GET Echo",
        method: "GET",
        url: "{{baseUrl}}/get?source=postman-lightweight",
        headers: [],
        params: [{ key: "source", value: "postman-lightweight", enabled: true }],
        body: { mode: "none" },
      },
      {
        id: "pub-hb-2",
        $kind: "request",
        name: "POST JSON Echo",
        method: "POST",
        url: "{{baseUrl}}/post",
        headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
        params: [],
        body: {
          mode: "raw",
          raw: JSON.stringify({ message: "ping", ok: true }, null, 2),
          rawLanguage: "json",
        },
      },
      {
        id: "pub-hb-3",
        $kind: "request",
        name: "Bearer Auth Check",
        method: "GET",
        url: "{{baseUrl}}/bearer",
        headers: [{ key: "Authorization", value: "Bearer demo-token", enabled: true }],
        params: [],
        body: { mode: "none" },
      },
      {
        id: "pub-hb-4",
        $kind: "request",
        name: "Delayed Response (1s)",
        method: "GET",
        url: "{{baseUrl}}/delay/1",
        headers: [],
        params: [],
        body: { mode: "none" },
      },
    ],
  },
];

