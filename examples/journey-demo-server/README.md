# Social Feed Demo Backend (API Journey Example Project)

A self-contained, zero-dependency Node.js backend for testing **Postman Lightweight**'s experimental **API Journey (Workflow)** feature end-to-end.

![API Journey Demo Walkthrough](../../docs/screenshots/api-journey-demo.gif)

## Quick Start

From the repository root:

```bash
# Start the demo server on http://127.0.0.1:4010
npm run demo:server
```

Or directly inside this example project folder:

```bash
cd examples/journey-demo-server
npm start       # Starts server on http://127.0.0.1:4010 (override with PORT=xxxx)
npm test        # Runs the 7-step end-to-end smoke test
```

## Endpoints

| Step | Method | Endpoint | Auth | Description |
| --- | --- | --- | --- | --- |
| 1 | `POST` | `/api/auth/login` | None | Returns `{ token, user }` for `{ email, password }` |
| 2 | `GET` | `/api/posts` | `Bearer <token>` | Returns `{ posts: [{ id, title, ... }], total }` |
| 3 | `GET` | `/api/posts/:id` | `Bearer <token>` | Returns full post detail (`{ post }`) |
| 4 | `POST` | `/api/posts/:id/like` | `Bearer <token>` | Increments post likes count |
| 5 | `POST` | `/api/posts/:id/comment` | `Bearer <token>` | Adds a comment `{ text }` and returns `201` |
| 6 | `POST` | `/api/posts/:id/share` | `Bearer <token>` | Increments shares and returns `{ shareUrl }` |
| 7 | `POST` | `/api/auth/logout` | `Bearer <token>` | Revokes token (subsequent calls return `401`) |
| — | `GET` | `/api/health` | None | Health check & active session count |
| — | `POST` | `/api/reset` | None | Resets in-memory posts & sessions |

## Testing with Postman Lightweight API Journey

1. Start the demo server (`npm run demo:server`).
2. Launch Postman Lightweight (`npm run dev`).
3. Click **Journey (`EXP`)** in the left activity rail.
4. Click **✦ Load Social Demo** (already loaded by default on first open).
5. Click **▶ Run Journey** — watch all 7 React Flow nodes execute in sequence, extract `token`, pick a random `postId` from `posts[*]`, fetch detail, like, comment, share, and logout.
6. Click any node → **Response** tab to interactively pick output properties or `🎲 Random` array elements.
7. Click **⚡ Generate Scripts & Save** to save the collection + auto-generated `pm.test` scripts to Local Collections, push to Postman Cloud, or export Postman v2.1 JSON.

## Pre-Generated Postman Collection

This folder also includes [`social-journey.postman_collection.json`](./social-journey.postman_collection.json), exported directly from the API Journey builder, ready to import into Postman or run via Postman CLI:

```bash
postman collection run examples/journey-demo-server/social-journey.postman_collection.json
```
