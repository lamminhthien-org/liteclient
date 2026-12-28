import { generateCollectionLevelScript, buildLocalCollectionFromJourney } from "./codegen.js";

/**
 * Build a standard Postman Collection v2.1.0 JSON object ready for import or Newman/Postman CLI.
 */
function buildPostmanV21CollectionFromJourney(journey) {
  const localCol = buildLocalCollectionFromJourney(journey);
  const collectionLevelScript = generateCollectionLevelScript(journey);

  return {
    info: {
      _postman_id: `journey-${Date.now()}`,
      name: localCol.name,
      description: localCol.description,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    variable: localCol.variables.map((v) => ({
      key: v.key,
      value: v.value,
      type: "string",
    })),
    event: [
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: collectionLevelScript.split("\n"),
        },
      },
    ],
    item: localCol.items.map((item) => {
      const events = [];
      if (item.scripts?.beforeRequest && item.scripts.beforeRequest.trim()) {
        events.push({
          listen: "prerequest",
          script: {
            type: "text/javascript",
            exec: item.scripts.beforeRequest.split("\n"),
          },
        });
      }
      if (item.scripts?.afterResponse && item.scripts.afterResponse.trim()) {
        events.push({
          listen: "test",
          script: {
            type: "text/javascript",
            exec: item.scripts.afterResponse.split("\n"),
          },
        });
      }

      const req = {
        method: item.method,
        header: (item.headers || []).map((h) => ({
          key: h.key,
          value: h.value,
          disabled: h.enabled === false,
        })),
        url: {
          raw: item.url,
        },
        description: item.description || "",
      };

      if (item.body && item.body.content) {
        req.body = {
          mode: "raw",
          raw: item.body.content,
          options: {
            raw: { language: "json" },
          },
        };
      }

      return {
        name: item.name,
        event: events,
        request: req,
        response: [],
      };
    }),
  };
}

/**
 * Built-in example Social Feed API Journey matching the user's scenario:
 * Login -> List Posts -> Random Post Detail -> Like -> Comment -> Share -> Logout
 */
function createSocialDemoJourney(baseUrl = "http://127.0.0.1:4010") {
  const id = `journey-social-demo-${Date.now()}`;
  return {
    id,
    name: "Social App User Journey (Demo)",
    description:
      "End-to-end flow: Login → List Posts → Pick Random Post ID → Post Detail → Like → Comment → Share → Logout",
    variables: {
      baseUrl,
      email: "demo@example.com",
      password: "secret123",
    },
    nodes: [
      {
        id: "step-login",
        type: "apiStep",
        position: { x: 40, y: 120 },
        data: {
          name: "1. Login",
          method: "POST",
          url: "{{baseUrl}}/api/auth/login",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          body: JSON.stringify({ email: "{{email}}", password: "{{password}}" }, null, 2),
          assertions: [
            { type: "status-equals", expected: 200, label: "Login succeeds (200)" },
            { type: "json-path-exists", path: "token", label: "Returns bearer token" },
          ],
          extractions: [
            { id: "ext-token", variableName: "token", source: "body", mode: "exact", path: "token" },
            { id: "ext-user", variableName: "userId", source: "body", mode: "exact", path: "user.id" },
          ],
        },
      },
      {
        id: "step-posts",
        type: "apiStep",
        position: { x: 350, y: 120 },
        data: {
          name: "2. List Posts",
          method: "GET",
          url: "{{baseUrl}}/api/posts",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Posts loaded (200)" },
            { type: "json-path-exists", path: "posts", label: "Contains posts array" },
          ],
          extractions: [
            {
              id: "ext-random-post",
              variableName: "postId",
              source: "body",
              mode: "random",
              arrayPath: "posts",
              itemPath: "id",
            },
          ],
        },
      },
      {
        id: "step-detail",
        type: "apiStep",
        position: { x: 660, y: 120 },
        data: {
          name: "3. Get Post Detail",
          method: "GET",
          url: "{{baseUrl}}/api/posts/{{postId}}",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Post detail found (200)" },
            { type: "json-path-exists", path: "post.title", label: "Has post title" },
          ],
          extractions: [
            { id: "ext-title", variableName: "postTitle", source: "body", mode: "exact", path: "post.title" },
          ],
        },
      },
      {
        id: "step-like",
        type: "apiStep",
        position: { x: 180, y: 360 },
        data: {
          name: "4. Like Post",
          method: "POST",
          url: "{{baseUrl}}/api/posts/{{postId}}/like",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Post liked (200)" },
            { type: "json-path-exists", path: "likes", label: "Returns updated likes count" },
          ],
          extractions: [],
        },
      },
      {
        id: "step-comment",
        type: "apiStep",
        position: { x: 480, y: 360 },
        data: {
          name: "5. Comment on Post",
          method: "POST",
          url: "{{baseUrl}}/api/posts/{{postId}}/comment",
          headers: [
            { key: "Authorization", value: "Bearer {{token}}", enabled: true },
            { key: "Content-Type", value: "application/json", enabled: true },
          ],
          body: JSON.stringify({ text: "Awesome read: {{postTitle}}!" }, null, 2),
          assertions: [
            { type: "status-equals", expected: 201, label: "Comment created (201)" },
            { type: "json-path-exists", path: "comment.id", label: "Returns comment id" },
          ],
          extractions: [
            { id: "ext-cmt", variableName: "commentId", source: "body", mode: "exact", path: "comment.id" },
          ],
        },
      },
      {
        id: "step-share",
        type: "apiStep",
        position: { x: 780, y: 360 },
        data: {
          name: "6. Share Post",
          method: "POST",
          url: "{{baseUrl}}/api/posts/{{postId}}/share",
          headers: [
            { key: "Authorization", value: "Bearer {{token}}", enabled: true },
            { key: "Content-Type", value: "application/json", enabled: true },
          ],
          body: JSON.stringify({ channel: "twitter" }, null, 2),
          assertions: [
            { type: "status-equals", expected: 200, label: "Post shared (200)" },
            { type: "json-path-exists", path: "shareUrl", label: "Returns share URL" },
          ],
          extractions: [
            { id: "ext-share", variableName: "shareUrl", source: "body", mode: "exact", path: "shareUrl" },
          ],
        },
      },
      {
        id: "step-logout",
        type: "apiStep",
        position: { x: 1080, y: 240 },
        data: {
          name: "7. Logout",
          method: "POST",
          url: "{{baseUrl}}/api/auth/logout",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          assertions: [
            { type: "status-equals", expected: 200, label: "Logged out (200)" },
            { type: "json-path-equals", path: "loggedOut", expected: "true", label: "loggedOut is true" },
          ],
          extractions: [],
        },
      },
    ],
    edges: [
      { id: "e-1-2", source: "step-login", target: "step-posts", label: "{{token}}", animated: true },
      { id: "e-2-3", source: "step-posts", target: "step-detail", label: "🎲 {{postId}}", animated: true },
      { id: "e-3-4", source: "step-detail", target: "step-like", label: "{{postId}}", animated: true },
      { id: "e-4-5", source: "step-like", target: "step-comment", label: "{{postTitle}}", animated: true },
      { id: "e-5-6", source: "step-comment", target: "step-share", label: "{{postId}}", animated: true },
      { id: "e-6-7", source: "step-share", target: "step-logout", label: "{{token}}", animated: true },
    ],
  };
}

export { buildPostmanV21CollectionFromJourney, createSocialDemoJourney };
