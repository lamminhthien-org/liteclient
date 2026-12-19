import assert from "node:assert/strict";
import { createDemoServer } from "./server.mjs";

const server = createDemoServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

async function req(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

try {
  // 1. Login
  const login = await req("POST", "/api/auth/login", {
    body: { email: "demo@example.com", password: "secret123" },
  });
  assert.equal(login.status, 200);
  const token = login.json.token;
  assert.ok(token, "Expected bearer token");
  console.log("1. Login OK -> token:", token.slice(0, 16) + "...");

  // 2. List Posts & pick random post ID
  const list = await req("GET", "/api/posts", { token });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.json.posts) && list.json.posts.length > 0);
  const randomPost = list.json.posts[Math.floor(Math.random() * list.json.posts.length)];
  console.log(`2. List Posts OK (${list.json.posts.length} posts) -> random postId: ${randomPost.id}`);

  // 3. Get Post Detail
  const detail = await req("GET", `/api/posts/${randomPost.id}`, { token });
  assert.equal(detail.status, 200);
  const postTitle = detail.json.post.title;
  console.log(`3. Post Detail OK -> "${postTitle}"`);

  // 4. Like Post
  const like = await req("POST", `/api/posts/${randomPost.id}/like`, { token });
  assert.equal(like.status, 200);
  console.log(`4. Like Post OK -> likes: ${like.json.likes}`);

  // 5. Comment on Post
  const comment = await req("POST", `/api/posts/${randomPost.id}/comment`, {
    token,
    body: { text: `Great post: ${postTitle}!` },
  });
  assert.equal(comment.status, 201);
  console.log(`5. Comment OK -> commentId: ${comment.json.comment.id}`);

  // 6. Share Post
  const share = await req("POST", `/api/posts/${randomPost.id}/share`, {
    token,
    body: { channel: "twitter" },
  });
  assert.equal(share.status, 200);
  console.log(`6. Share OK -> shareUrl: ${share.json.shareUrl}`);

  // 7. Logout
  const logout = await req("POST", "/api/auth/logout", { token });
  assert.equal(logout.status, 200);
  assert.equal(logout.json.loggedOut, true);
  console.log("7. Logout OK");

  // 8. Verify revoked token returns 401
  const afterLogout = await req("GET", "/api/posts", { token });
  assert.equal(afterLogout.status, 401);
  console.log("8. Verified token revoked (401 Unauthorized) ✓");
} finally {
  await new Promise((resolve) => server.close(resolve));
}
