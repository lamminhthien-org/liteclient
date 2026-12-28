/**
 * Built-in Flow matching the Postman Flows screenshot:
 * Start -> Send POST Request to Echo -> Evaluate (pm.test Status code is 200) -> Display
 */
function createEchoDemoFlow() {
  return {
    id: `flow-echo-${Date.now()}`,
    name: "New flow",
    description: "Start → Send POST Request to Echo → Evaluate (pm.test) → Display",
    variables: {},
    nodes: [
      {
        id: "start-1",
        type: "start",
        position: { x: 40, y: 160 },
        data: {
          name: "Start",
          trigger: "manual",
          inputs: [],
        },
      },
      {
        id: "req-1",
        type: "httpRequest",
        position: { x: 320, y: 140 },
        data: {
          name: "Send POST Request to Echo",
          method: "POST",
          url: "https://postman-echo.com/post",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          body: JSON.stringify({ message: "Hello from Postman Flows!" }, null, 2),
          variables: [],
          environment: "Global (None)",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: true,
          extractions: [],
        },
      },
      {
        id: "eval-1",
        type: "evaluate",
        position: { x: 670, y: 140 },
        data: {
          name: "Evaluate",
          language: "ts",
          inputs: [{ id: "in1", name: "request", path: "" }],
          code: `pm.test("Status code is 200", function () {\n  pm.expect(request.http.status).to.equal(200);\n});`,
        },
      },
      {
        id: "disp-1",
        type: "display",
        position: { x: 1030, y: 140 },
        data: {
          name: "Display",
          displayType: "auto",
          inspectorPinned: true,
        },
      },
    ],
    edges: [
      { id: "e-start-req", source: "start-1", sourceHandle: "out", target: "req-1", targetHandle: "send" },
      { id: "e-req-eval", source: "req-1", sourceHandle: "success", target: "eval-1", targetHandle: "in-in1" },
      { id: "e-eval-disp", source: "eval-1", sourceHandle: "tests", target: "disp-1", targetHandle: "in" },
    ],
  };
}

/**
 * Social App User Flow (migrated from the original API Journey Social Demo)
 */
function createSocialDemoFlow(baseUrl = "http://127.0.0.1:4010") {
  return {
    id: `flow-social-demo-${Date.now()}`,
    name: "Social App User Flow (Demo)",
    description: "Start → Login → List Posts → Pick Random Post → Post Detail → Like → Comment → Share → Logout → Evaluate → Display",
    variables: {
      baseUrl,
      email: "demo@example.com",
      password: "secret123",
    },
    nodes: [
      {
        id: "start-social",
        type: "start",
        position: { x: 40, y: 150 },
        data: {
          name: "Start",
          trigger: "manual",
          inputs: [
            { id: "i-base", key: "baseUrl", value: baseUrl },
            { id: "i-email", key: "email", value: "demo@example.com" },
            { id: "i-pass", key: "password", value: "secret123" },
          ],
        },
      },
      {
        id: "step-login",
        type: "httpRequest",
        position: { x: 320, y: 120 },
        data: {
          name: "1. Login",
          method: "POST",
          url: "{{baseUrl}}/api/auth/login",
          headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
          body: JSON.stringify({ email: "{{email}}", password: "{{password}}" }, null, 2),
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [
            { id: "ext-token", variableName: "token", source: "body", mode: "exact", path: "token" },
            { id: "ext-user", variableName: "userId", source: "body", mode: "exact", path: "user.id" },
          ],
        },
      },
      {
        id: "step-posts",
        type: "httpRequest",
        position: { x: 670, y: 120 },
        data: {
          name: "2. List Posts",
          method: "GET",
          url: "{{baseUrl}}/api/posts",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [
            { id: "ext-random-post", variableName: "postId", source: "body", mode: "random", arrayPath: "posts", itemPath: "id" },
          ],
        },
      },
      {
        id: "step-detail",
        type: "httpRequest",
        position: { x: 1020, y: 120 },
        data: {
          name: "3. Get Post Detail",
          method: "GET",
          url: "{{baseUrl}}/api/posts/{{postId}}",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [
            { id: "ext-title", variableName: "postTitle", source: "body", mode: "exact", path: "post.title" },
          ],
        },
      },
      {
        id: "step-like",
        type: "httpRequest",
        position: { x: 320, y: 420 },
        data: {
          name: "4. Like Post",
          method: "POST",
          url: "{{baseUrl}}/api/posts/{{postId}}/like",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [],
        },
      },
      {
        id: "step-comment",
        type: "httpRequest",
        position: { x: 670, y: 420 },
        data: {
          name: "5. Comment on Post",
          method: "POST",
          url: "{{baseUrl}}/api/posts/{{postId}}/comment",
          headers: [
            { key: "Authorization", value: "Bearer {{token}}", enabled: true },
            { key: "Content-Type", value: "application/json", enabled: true },
          ],
          body: JSON.stringify({ text: "Awesome read: {{postTitle}}!" }, null, 2),
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [
            { id: "ext-cmt", variableName: "commentId", source: "body", mode: "exact", path: "comment.id" },
          ],
        },
      },
      {
        id: "step-logout",
        type: "httpRequest",
        position: { x: 1020, y: 420 },
        data: {
          name: "6. Logout",
          method: "POST",
          url: "{{baseUrl}}/api/auth/logout",
          headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }],
          body: "",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [],
        },
      },
      {
        id: "eval-social",
        type: "evaluate",
        position: { x: 1380, y: 420 },
        data: {
          name: "Evaluate",
          language: "ts",
          inputs: [{ id: "in1", name: "logout", path: "" }],
          code: `pm.test("Logout succeeded (200)", function () {\n  pm.expect(logout.http.status).to.equal(200);\n});\npm.test("Session revoked", function () {\n  pm.expect(logout.body.loggedOut).to.be.true;\n});`,
        },
      },
      {
        id: "disp-social",
        type: "display",
        position: { x: 1740, y: 420 },
        data: {
          name: "Display",
          displayType: "auto",
          inspectorPinned: true,
        },
      },
    ],
    edges: [
      { id: "e-s-1", source: "start-social", sourceHandle: "out", target: "step-login", targetHandle: "send" },
      { id: "e-1-2", source: "step-login", sourceHandle: "success", target: "step-posts", targetHandle: "send" },
      { id: "e-2-3", source: "step-posts", sourceHandle: "success", target: "step-detail", targetHandle: "send" },
      { id: "e-3-4", source: "step-detail", sourceHandle: "success", target: "step-like", targetHandle: "send" },
      { id: "e-4-5", source: "step-like", sourceHandle: "success", target: "step-comment", targetHandle: "send" },
      { id: "e-5-6", source: "step-comment", sourceHandle: "success", target: "step-logout", targetHandle: "send" },
      { id: "e-6-eval", source: "step-logout", sourceHandle: "success", target: "eval-social", targetHandle: "in-in1" },
      { id: "e-eval-disp", source: "eval-social", sourceHandle: "tests", target: "disp-social", targetHandle: "in" },
    ],
  };
}

function createBlankFlow(name = "New flow") {
  return {
    id: `flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    description: "",
    variables: {},
    nodes: [
      {
        id: `start-${Date.now()}`,
        type: "start",
        position: { x: 80, y: 200 },
        data: {
          name: "Start",
          trigger: "manual",
          inputs: [],
        },
      },
    ],
    edges: [],
  };
}

export { createEchoDemoFlow, createSocialDemoFlow, createBlankFlow };
