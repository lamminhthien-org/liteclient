import test from "node:test";
import assert from "node:assert/strict";
import curlParser from "./curl-parser.js";
import codeSnippetEngine from "./code-snippet-engine.js";

test("isCurlCommand detects cURL commands and rejects plain URLs", () => {
  assert.equal(curlParser.isCurlCommand("curl https://api.example.com/users"), true);
  assert.equal(curlParser.isCurlCommand("  CURL -X POST https://api.example.com"), true);
  assert.equal(curlParser.isCurlCommand("curl.exe https://api.example.com"), true);
  assert.equal(curlParser.isCurlCommand("https://api.example.com/curl"), false);
  assert.equal(curlParser.isCurlCommand("{{baseUrl}}/users"), false);
  assert.equal(curlParser.isCurlCommand(""), false);
  assert.equal(curlParser.isCurlCommand(null), false);
});

test("parseCurlCommand parses GET, explicit methods, HEAD, and ignored flags with values", () => {
  const getRes = curlParser.parseCurlCommand(
    "curl --location -m 30 -o /tmp/out.json 'https://api.example.com/v1/users?page=2&limit=10'"
  );
  assert.equal(getRes.ok, true);
  assert.equal(getRes.request.method, "GET");
  assert.equal(getRes.request.url, "https://api.example.com/v1/users?page=2&limit=10");
  assert.equal(getRes.request.body.mode, "none");

  const delRes = curlParser.parseCurlCommand("curl -X DELETE https://api.example.com/users/42");
  assert.equal(delRes.ok, true);
  assert.equal(delRes.request.method, "DELETE");
  assert.equal(delRes.request.url, "https://api.example.com/users/42");

  const headRes = curlParser.parseCurlCommand("curl -I https://api.example.com/health");
  assert.equal(headRes.ok, true);
  assert.equal(headRes.request.method, "HEAD");
});

test("parseCurlCommand parses multiline POST with headers, JSON body, and Bearer auth", () => {
  const cmd = `curl --location 'https://api.example.com/orders' \\
  --header 'Content-Type: application/json' \\
  --header 'X-Trace-Id: abc-123' \\
  --header 'Authorization: Bearer secret-token-99' \\
  --data-raw '{"item":"book","qty":2}'`;

  const res = curlParser.parseCurlCommand(cmd);
  assert.equal(res.ok, true);
  assert.equal(res.request.method, "POST");
  assert.equal(res.request.url, "https://api.example.com/orders");
  assert.deepEqual(res.request.auth, {
    type: "bearer",
    config: { token: "secret-token-99" },
  });
  assert.deepEqual(res.request.headers, [
    { key: "Content-Type", value: "application/json", enabled: true },
    { key: "X-Trace-Id", value: "abc-123", enabled: true },
  ]);
  assert.equal(res.request.body.mode, "raw");
  assert.equal(res.request.body.rawFormat, "json");
  assert.equal(res.request.body.raw, '{"item":"book","qty":2}');
});

test("parseCurlCommand supports Basic auth via -u and Authorization header", () => {
  const uRes = curlParser.parseCurlCommand("curl -u alice:s3cr3t https://api.example.com/me");
  assert.equal(uRes.ok, true);
  assert.deepEqual(uRes.request.auth, {
    type: "basic",
    config: { username: "alice", password: "s3cr3t" },
  });

  const b64 = Buffer.from("bob:p@ss:word").toString("base64");
  const hRes = curlParser.parseCurlCommand(
    `curl -H "Authorization: Basic ${b64}" https://api.example.com/me`
  );
  assert.equal(hRes.ok, true);
  assert.deepEqual(hRes.request.auth, {
    type: "basic",
    config: { username: "bob", password: "p@ss:word" },
  });
  assert.equal(hRes.request.headers.length, 0);
});

test("parseCurlCommand supports form-data, urlencoded, --json, and -G query data", () => {
  const formRes = curlParser.parseCurlCommand(
    `curl -X POST https://api.example.com/upload --form 'title="Report"' --form 'file=@"/tmp/a.pdf"'`
  );
  assert.equal(formRes.ok, true);
  assert.equal(formRes.request.body.mode, "form-data");
  assert.deepEqual(formRes.request.body.formData, [
    { enabled: true, key: "title", type: "text", value: "Report", file: null },
    { enabled: true, key: "file", type: "file", value: "/tmp/a.pdf", file: null },
  ]);

  const urlEncRes = curlParser.parseCurlCommand(
    `curl -X POST https://api.example.com/login -H 'Content-Type: application/x-www-form-urlencoded' -d 'user=john+doe&role=admin'`
  );
  assert.equal(urlEncRes.ok, true);
  assert.equal(urlEncRes.request.body.mode, "x-www-form-urlencoded");
  assert.deepEqual(urlEncRes.request.body.urlencoded, [
    { enabled: true, key: "user", value: "john doe" },
    { enabled: true, key: "role", value: "admin" },
  ]);

  const jsonRes = curlParser.parseCurlCommand(
    `curl --json '{"ping":true}' https://api.example.com/ping`
  );
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.request.method, "POST");
  assert.equal(jsonRes.request.body.mode, "raw");
  assert.equal(jsonRes.request.body.rawFormat, "json");
  assert.ok(jsonRes.request.headers.some((h) => h.key === "Content-Type" && h.value === "application/json"));

  const getDataRes = curlParser.parseCurlCommand(
    `curl -G https://api.example.com/search -d 'q=hello' -d 'page=2'`
  );
  assert.equal(getDataRes.ok, true);
  assert.equal(getDataRes.request.method, "GET");
  assert.equal(getDataRes.request.url, "https://api.example.com/search?q=hello&page=2");
  assert.equal(getDataRes.request.body.mode, "none");
});

test("parseCurlCommand handles single-quote escapes, ANSI-C quoting, and Windows continuations", () => {
  const escRes = curlParser.parseCurlCommand(
    `curl -X POST 'https://api.example.com/note' -d 'it'\\''s working'`
  );
  assert.equal(escRes.ok, true);
  assert.equal(escRes.request.body.raw, "it's working");

  const ansiRes = curlParser.parseCurlCommand(
    `curl -X POST https://api.example.com/note -d $'line1\\nline2'`
  );
  assert.equal(ansiRes.ok, true);
  assert.equal(ansiRes.request.body.raw, "line1\nline2");

  const winRes = curlParser.parseCurlCommand(
    `curl.exe ^\r\n  -X PATCH ^\r\n  -H "X-Env: win" ^\r\n  "https://api.example.com/items/1"`
  );
  assert.equal(winRes.ok, true);
  assert.equal(winRes.request.method, "PATCH");
  assert.equal(winRes.request.url, "https://api.example.com/items/1");
  assert.deepEqual(winRes.request.headers, [{ key: "X-Env", value: "win", enabled: true }]);
});

test("parseCurlCommand round-trips cURL generated by CodeSnippetEngine", () => {
  const generated = codeSnippetEngine.generateCodeSnippet("curl", {
    method: "POST",
    url: "{{baseUrl}}/api/items",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
      { key: "X-Custom", value: "42", enabled: true },
    ],
    bodyMode: "raw",
    body: '{"name":"widget"}',
  });

  const parsed = curlParser.parseCurlCommand(generated);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.request.method, "POST");
  assert.equal(parsed.request.url, "{{baseUrl}}/api/items");
  assert.equal(parsed.request.body.mode, "raw");
  assert.equal(parsed.request.body.rawFormat, "json");
  assert.equal(parsed.request.body.raw, '{"name":"widget"}');
  assert.ok(parsed.request.headers.some((h) => h.key === "X-Custom" && h.value === "42"));
});
