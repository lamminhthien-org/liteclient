import { STORAGE_KEY } from "./extract.js";

/**
 * Built-in JSONPlaceholder API Journey covering all core REST operations:
 * List Posts -> Get Post -> Nested Comments -> Filter Comments -> Create -> Update (PUT) -> Patch -> Delete
 */
function createJsonPlaceholderDemoJourney(baseUrl = "https://jsonplaceholder.typicode.com") {
  const id = `journey-jsonplaceholder-demo-${Date.now()}`;
  return {
    id,
    name: "JSONPlaceholder API Journey (Demo)",
    description:
      "Live REST API flow using jsonplaceholder.typicode.com: List → Get → Nested Comments → Filter → Create → Update → Patch → Delete",
    variables: {
      baseUrl,
    },
    nodes: [
      {
        id: "step-list-posts",
        type: "apiStep",
        position: { x: 40, y: 120 },
        data: {
          name: "1. List Posts",
          method: "GET",
          url: "{{baseUrl}}/posts",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Posts loaded (200)" },
            { type: "json-path-exists", path: "0.id", label: "Returns posts array" },
          ],
          extractions: [
            {
              id: "ext-random-post-id",
              variableName: "postId",
              source: "body",
              mode: "random",
              arrayPath: "",
              itemPath: "id",
            },
          ],
        },
      },
      {
        id: "step-get-post",
        type: "apiStep",
        position: { x: 350, y: 120 },
        data: {
          name: "2. Get Post Detail",
          method: "GET",
          url: "{{baseUrl}}/posts/{{postId}}",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Post detail found (200)" },
            { type: "json-path-exists", path: "title", label: "Has post title" },
          ],
          extractions: [
            { id: "ext-post-title", variableName: "postTitle", source: "body", mode: "exact", path: "title" },
            { id: "ext-post-user", variableName: "userId", source: "body", mode: "exact", path: "userId" },
          ],
        },
      },
      {
        id: "step-nested-comments",
        type: "apiStep",
        position: { x: 660, y: 120 },
        data: {
          name: "3. Get Post Comments (Nested)",
          method: "GET",
          url: "{{baseUrl}}/posts/{{postId}}/comments",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Nested comments loaded (200)" },
            { type: "json-path-exists", path: "0.email", label: "Contains comment items" },
          ],
          extractions: [
            { id: "ext-comment-email", variableName: "commentEmail", source: "body", mode: "exact", path: "0.email" },
          ],
        },
      },
      {
        id: "step-filter-comments",
        type: "apiStep",
        position: { x: 970, y: 120 },
        data: {
          name: "4. Filter Comments by Post",
          method: "GET",
          url: "{{baseUrl}}/comments?postId={{postId}}",
          headers: [{ key: "Accept", value: "application/json", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Filtered comments loaded (200)" },
            { type: "json-path-exists", path: "0.id", label: "Has filtered comments" },
          ],
          extractions: [],
        },
      },
      {
        id: "step-create-post",
        type: "apiStep",
        position: { x: 40, y: 360 },
        data: {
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
          assertions: [
            { type: "status-equals", expected: 201, label: "Post created (201)" },
            { type: "json-path-exists", path: "id", label: "Returns created post id" },
          ],
          extractions: [
            { id: "ext-created-id", variableName: "createdPostId", source: "body", mode: "exact", path: "id" },
          ],
        },
      },
      {
        id: "step-update-post",
        type: "apiStep",
        position: { x: 350, y: 360 },
        data: {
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
          assertions: [
            { type: "status-equals", expected: 200, label: "Post updated (200)" },
            { type: "json-path-exists", path: "title", label: "Returns updated title" },
          ],
          extractions: [],
        },
      },
      {
        id: "step-patch-post",
        type: "apiStep",
        position: { x: 660, y: 360 },
        data: {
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
          assertions: [
            { type: "status-equals", expected: 200, label: "Post patched (200)" },
            { type: "json-path-exists", path: "title", label: "Returns patched title" },
          ],
          extractions: [],
        },
      },
      {
        id: "step-delete-post",
        type: "apiStep",
        position: { x: 970, y: 360 },
        data: {
          name: "8. Delete Post",
          method: "DELETE",
          url: "{{baseUrl}}/posts/{{postId}}",
          headers: [],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Post deleted (200)" },
          ],
          extractions: [],
        },
      },
    ],
    edges: [
      { id: "e-1-2", source: "step-list-posts", target: "step-get-post", label: "🎲 {{postId}}", animated: true },
      { id: "e-2-3", source: "step-get-post", target: "step-nested-comments", label: "{{postId}}", animated: true },
      { id: "e-3-4", source: "step-nested-comments", target: "step-filter-comments", label: "{{postId}}", animated: true },
      { id: "e-4-5", source: "step-filter-comments", target: "step-create-post", label: "{{postTitle}}", animated: true },
      { id: "e-5-6", source: "step-create-post", target: "step-update-post", label: "{{postId}}", animated: true },
      { id: "e-6-7", source: "step-update-post", target: "step-patch-post", label: "{{postId}}", animated: true },
      { id: "e-7-8", source: "step-patch-post", target: "step-delete-post", label: "{{postId}}", animated: true },
    ],
  };
}

function loadJourneys(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveJourneys(journeys, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(journeys) ? journeys : []));
    return true;
  } catch (_) {
    return false;
  }
}

export { createJsonPlaceholderDemoJourney, loadJourneys, saveJourneys };
