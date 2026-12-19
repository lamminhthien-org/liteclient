import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

function createInitialPosts() {
  return [
    {
      id: "post-101",
      title: "Building Visual API Workflows with React Flow",
      author: "Alice Chen",
      excerpt: "How visual graphs make chaining auth tokens and dynamic IDs effortless.",
      content: "Chaining API requests manually is error-prone. Visual workflows let you wire response fields directly into downstream requests.",
      likes: 12,
      shares: 3,
      comments: [
        { id: "cmt-1", author: "Bob", text: "Super helpful breakdown!", createdAt: "2026-12-18T10:00:00.000Z" },
      ],
    },
    {
      id: "post-102",
      title: "Zero-Overhead Local API Testing in Tauri",
      author: "David Park",
      excerpt: "Why native Rust HTTP proxies eliminate CORS headaches on localhost.",
      content: "Routing localhost traffic through a native Rust reqwest engine avoids browser preflight blocks while staying lightweight.",
      likes: 27,
      shares: 8,
      comments: [],
    },
    {
      id: "post-103",
      title: "Designing Resilient Postman Test Scripts",
      author: "Maya Lin",
      excerpt: "Automating assertions, random data selection, and collection variables.",
      content: "Generating deterministic pm.test blocks from a visual journey keeps your QA collections in sync with real user flows.",
      likes: 19,
      shares: 5,
      comments: [
        { id: "cmt-2", author: "Sam", text: "Love the random ID trick!", createdAt: "2026-12-19T08:30:00.000Z" },
      ],
    },
    {
      id: "post-104",
      title: "Token Lifecycle & Session Security Checklist",
      author: "Liam Nguyen",
      excerpt: "Always verify that logout properly revokes bearer tokens.",
      content: "End-to-end journeys should validate not only login and authenticated actions, but also token revocation on logout.",
      likes: 34,
      shares: 11,
      comments: [],
    },
    {
      id: "post-105",
      title: "From Exploratory Requests to Automated Regression Suites",
      author: "Sofia Patel",
      excerpt: "Turn everyday API exploration into repeatable Postman collections.",
      content: "Once your journey passes visually, exporting it directly into a Postman collection makes CI execution a one-liner.",
      likes: 15,
      shares: 4,
      comments: [],
    },
  ];
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

export function createDemoServer() {
  const sessions = new Map(); // token -> { user, createdAt }
  let posts = createInitialPosts();

  function authenticate(req) {
    const header = req.headers["authorization"] || "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) return null;
    const token = match[1].trim();
    const session = sessions.get(token);
    if (!session) return null;
    return { token, ...session };
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = (req.method || "GET").toUpperCase();

    try {
      // GET /api/health
      if (method === "GET" && pathname === "/api/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "journey-demo-server",
          postsCount: posts.length,
          activeSessions: sessions.size,
        });
      }

      // POST /api/reset
      if (method === "POST" && pathname === "/api/reset") {
        sessions.clear();
        posts = createInitialPosts();
        return sendJson(res, 200, { ok: true, reset: true });
      }

      // POST /api/auth/login
      if (method === "POST" && pathname === "/api/auth/login") {
        const body = await readJsonBody(req);
        const email = String(body.email || "").trim();
        const password = String(body.password || "").trim();
        if (!email || !password) {
          return sendJson(res, 400, { error: "email and password are required" });
        }
        if (password === "wrong") {
          return sendJson(res, 401, { error: "Invalid credentials" });
        }
        const token = `tok_${crypto.randomBytes(16).toString("hex")}`;
        const user = {
          id: `usr_${crypto.createHash("sha1").update(email).digest("hex").slice(0, 8)}`,
          email,
          name: email.split("@")[0].replace(/[^a-zA-Z0-9]+/g, " ").trim() || "Demo User",
        };
        sessions.set(token, { user, createdAt: new Date().toISOString() });
        return sendJson(res, 200, {
          ok: true,
          token,
          tokenType: "Bearer",
          expiresIn: 3600,
          user,
        });
      }

      // POST /api/auth/logout
      if (method === "POST" && pathname === "/api/auth/logout") {
        const auth = authenticate(req);
        if (!auth) {
          return sendJson(res, 401, { error: "Unauthorized: valid Bearer token required" });
        }
        sessions.delete(auth.token);
        return sendJson(res, 200, {
          ok: true,
          loggedOut: true,
          userId: auth.user.id,
        });
      }

      // GET /api/posts
      if (method === "GET" && pathname === "/api/posts") {
        const auth = authenticate(req);
        if (!auth) {
          return sendJson(res, 401, { error: "Unauthorized: valid Bearer token required" });
        }
        const summaryPosts = posts.map((p) => ({
          id: p.id,
          title: p.title,
          author: p.author,
          excerpt: p.excerpt,
          likes: p.likes,
          shares: p.shares,
          commentCount: p.comments.length,
        }));
        return sendJson(res, 200, {
          ok: true,
          total: summaryPosts.length,
          posts: summaryPosts,
        });
      }

      // Match /api/posts/:id and sub-actions
      const postMatch = /^\/api\/posts\/([^/]+)(?:\/(like|comment|share))?$/.exec(pathname);
      if (postMatch) {
        const auth = authenticate(req);
        if (!auth) {
          return sendJson(res, 401, { error: "Unauthorized: valid Bearer token required" });
        }
        const postId = decodeURIComponent(postMatch[1]);
        const action = postMatch[2] || null;
        const post = posts.find((p) => p.id === postId);
        if (!post) {
          return sendJson(res, 404, { error: `Post '${postId}' not found` });
        }

        // GET /api/posts/:id
        if (method === "GET" && !action) {
          return sendJson(res, 200, {
            ok: true,
            post: {
              ...post,
              commentCount: post.comments.length,
            },
          });
        }

        // POST /api/posts/:id/like
        if (method === "POST" && action === "like") {
          post.likes += 1;
          return sendJson(res, 200, {
            ok: true,
            postId: post.id,
            likes: post.likes,
            likedBy: auth.user.email,
          });
        }

        // POST /api/posts/:id/comment
        if (method === "POST" && action === "comment") {
          const body = await readJsonBody(req);
          const text = String(body.text || "").trim();
          if (!text) {
            return sendJson(res, 400, { error: "comment text is required" });
          }
          const comment = {
            id: `cmt_${crypto.randomBytes(6).toString("hex")}`,
            postId: post.id,
            author: auth.user.name,
            text,
            createdAt: new Date().toISOString(),
          };
          post.comments.push(comment);
          return sendJson(res, 201, {
            ok: true,
            comment,
            commentCount: post.comments.length,
          });
        }

        // POST /api/posts/:id/share
        if (method === "POST" && action === "share") {
          const body = await readJsonBody(req);
          const channel = String(body.channel || "copy-link").trim();
          post.shares += 1;
          return sendJson(res, 200, {
            ok: true,
            postId: post.id,
            shares: post.shares,
            channel,
            shareUrl: `http://127.0.0.1:${server.address()?.port || 4010}/posts/${post.id}?ref=${auth.user.id}`,
          });
        }
      }

      return sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "Bad request" });
    }
  });

  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 4010);
  const host = process.env.HOST || "127.0.0.1";
  const server = createDemoServer();
  server.listen(port, host, () => {
    console.log(`[journey-demo-server] Listening on http://${host}:${port}`);
    console.log(`  POST /api/auth/login`);
    console.log(`  GET  /api/posts`);
    console.log(`  GET  /api/posts/:id`);
    console.log(`  POST /api/posts/:id/like`);
    console.log(`  POST /api/posts/:id/comment`);
    console.log(`  POST /api/posts/:id/share`);
    console.log(`  POST /api/auth/logout`);
  });
}
