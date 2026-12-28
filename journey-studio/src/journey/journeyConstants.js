import { MarkerType } from "@xyflow/react";
import { ApiStepNode } from "../ApiStepNode.jsx";

export const NODE_TYPES = { apiStep: ApiStepNode };

export function defaultEdgeOptions() {
  return {
    type: "smoothstep",
    animated: true,
    markerEnd: { type: MarkerType.ArrowClosed, color: "#ff6c37" },
    style: { stroke: "#ff6c37", strokeWidth: 2 },
    labelStyle: { fill: "#e6eaf2", fontSize: 11, fontWeight: 600 },
    labelBgStyle: { fill: "#1b1f28", fillOpacity: 0.92, stroke: "#282e3d" },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
  };
}

export function summarizeSourceExtractions(node) {
  const rules = node?.data?.extractions || [];
  if (!rules.length) return "";
  return rules
    .map((r) => `${r.mode === "random" ? "🎲 " : ""}{{${r.variableName}}}`)
    .join(", ");
}

export function createBlankJourney() {
  return {
    id: `journey-${Date.now()}`,
    name: "New API Journey",
    description: "Drag API requests onto the canvas and connect them to build a workflow.",
    variables: { baseUrl: "https://jsonplaceholder.typicode.com" },
    nodes: [],
    edges: [],
  };
}

export function flattenWorkspaceRequests(collections = []) {
  const out = [];
  function walk(items, colName) {
    for (const item of items || []) {
      if (item.items && item.items.length > 0 && item.$kind !== "http-request") {
        walk(item.items, colName);
      } else if (item.method || item.url || item.$kind === "http-request") {
        out.push({
          id: item.id || `${colName}-${item.name}-${out.length}`,
          collectionName: colName,
          name: item.name || "Untitled Request",
          method: String(item.method || "GET").toUpperCase(),
          url: String(item.url || ""),
          headers: Array.isArray(item.headers) ? item.headers : [],
          body:
            typeof item.body === "string"
              ? item.body
              : item.body?.content || item.body?.raw || "",
        });
      }
    }
  }
  for (const col of collections) {
    walk(col.items || [], col.name || "Collection");
  }
  return out;
}

export const DEMO_GROUP_REQUESTS = [
  {
    id: "demo-req-list-posts",
    collectionName: "JSONPlaceholder",
    name: "1. List Posts",
    method: "GET",
    url: "{{baseUrl}}/posts",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-get-post",
    collectionName: "JSONPlaceholder",
    name: "2. Get Post Detail",
    method: "GET",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-nested-comments",
    collectionName: "JSONPlaceholder",
    name: "3. Get Post Comments (Nested)",
    method: "GET",
    url: "{{baseUrl}}/posts/{{postId}}/comments",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-filter-comments",
    collectionName: "JSONPlaceholder",
    name: "4. Filter Comments by Post",
    method: "GET",
    url: "{{baseUrl}}/comments?postId={{postId}}",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-create-post",
    collectionName: "JSONPlaceholder",
    name: "5. Create Post",
    method: "POST",
    url: "{{baseUrl}}/posts",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        title: "Follow-up to {{postTitle}}",
        body: "Created during API Journey demo by user {{userId}}.",
        userId: 1,
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-update-post",
    collectionName: "JSONPlaceholder",
    name: "6. Update Post (PUT)",
    method: "PUT",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        id: 1,
        title: "Updated: {{postTitle}}",
        body: "Full replacement payload via PUT.",
        userId: 1,
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-patch-post",
    collectionName: "JSONPlaceholder",
    name: "7. Patch Post (PATCH)",
    method: "PATCH",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        title: "Patched Title for Post #{{postId}}",
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-delete-post",
    collectionName: "JSONPlaceholder",
    name: "8. Delete Post",
    method: "DELETE",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [],
    body: "",
  },
  {
    id: "demo-req-list-users",
    collectionName: "JSONPlaceholder",
    name: "List Users",
    method: "GET",
    url: "{{baseUrl}}/users",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-albums",
    collectionName: "JSONPlaceholder",
    name: "List Albums",
    method: "GET",
    url: "{{baseUrl}}/albums",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-photos",
    collectionName: "JSONPlaceholder",
    name: "List Photos",
    method: "GET",
    url: "{{baseUrl}}/photos",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-todos",
    collectionName: "JSONPlaceholder",
    name: "List Todos",
    method: "GET",
    url: "{{baseUrl}}/todos",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
];
