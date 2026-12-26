import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { parseSetCookieHeader, parseResponseCookies } = require("./cookies.js");

describe("PostmanCookies", () => {
  it("parses a full Set-Cookie header with all attributes", () => {
    const cookie = parseSetCookieHeader(
      "session_id=abc=123==; Domain=.example.com; Path=/api; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly; Secure; SameSite=Lax",
      "https://api.example.com/v1/login"
    );

    assert.deepEqual(cookie, {
      name: "session_id",
      value: "abc=123==",
      domain: ".example.com",
      path: "/api",
      expires: "Wed, 21 Oct 2026 07:28:00 GMT",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
  });

  it("applies default domain, path, and Session expiry when omitted", () => {
    const cookie = parseSetCookieHeader(
      "theme=dark",
      "https://localhost:3000/dashboard"
    );

    assert.deepEqual(cookie, {
      name: "theme",
      value: "dark",
      domain: "localhost",
      path: "/",
      expires: "Session",
      httpOnly: false,
      secure: false,
      sameSite: "",
    });
  });

  it("computes Expires from Max-Age and prioritizes Max-Age over Expires", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const cookie = parseSetCookieHeader(
      "token=xyz; Expires=Wed, 21 Oct 2020 07:28:00 GMT; Max-Age=3600",
      "https://example.com",
      now
    );

    assert.equal(cookie.expires, new Date(now + 3600 * 1000).toUTCString());
  });

  it("extracts multiple Set-Cookie headers case-insensitively", () => {
    const headers = [
      ["Content-Type", "application/json"],
      ["Set-Cookie", "a=1; Path=/"],
      ["set-cookie", "b=2; HttpOnly; Secure"],
      ["X-Request-Id", "req-42"],
    ];

    const cookies = parseResponseCookies(headers, "https://api.test.dev/users");
    assert.equal(cookies.length, 2);
    assert.equal(cookies[0].name, "a");
    assert.equal(cookies[0].value, "1");
    assert.equal(cookies[0].domain, "api.test.dev");
    assert.equal(cookies[1].name, "b");
    assert.equal(cookies[1].value, "2");
    assert.equal(cookies[1].httpOnly, true);
    assert.equal(cookies[1].secure, true);
  });

  it("returns empty array for empty or non-array headers", () => {
    assert.deepEqual(parseResponseCookies([], "https://example.com"), []);
    assert.deepEqual(parseResponseCookies(null, "https://example.com"), []);
  });

  it("handles invalid inputs, empty names, valueless cookies, and malformed URLs", () => {
    assert.equal(parseSetCookieHeader(null), null);
    assert.equal(parseSetCookieHeader(123), null);
    assert.equal(parseSetCookieHeader("   "), null);
    assert.equal(parseSetCookieHeader(";;;"), null);
    assert.equal(parseSetCookieHeader("=no_name"), null);

    // Cookie without '=' delimiter (name only) + invalid request URL
    const flagOnly = parseSetCookieHeader("flagOnly; Secure", "not-a-valid-url");
    assert.deepEqual(flagOnly, {
      name: "flagOnly",
      value: "",
      domain: "",
      path: "/",
      expires: "Session",
      httpOnly: false,
      secure: true,
      sameSite: "",
    });

    // Empty requestUrl and non-string requestUrl
    const noUrl = parseSetCookieHeader("k=v", null);
    assert.equal(noUrl.domain, "");
  });

  it("ignores empty attribute values, invalid Max-Age, and unknown attributes", () => {
    const cookie = parseSetCookieHeader(
      "k=v; Domain=; Path=; Expires=; Max-Age=notanumber; Priority=High; Partitioned; SameSite=Strict",
      "https://api.example.com"
    );
    assert.deepEqual(cookie, {
      name: "k",
      value: "v",
      domain: "api.example.com",
      path: "/",
      expires: "Session",
      httpOnly: false,
      secure: false,
      sameSite: "Strict",
    });
  });

  it("skips malformed header tuples and unparseable Set-Cookie values", () => {
    const headers = [
      null,
      ["Set-Cookie"],
      ["Set-Cookie", "   "],
      ["Set-Cookie", "=bad"],
      ["SET-COOKIE", "ok=1"],
    ];
    const cookies = parseResponseCookies(headers, "https://example.com");
    assert.equal(cookies.length, 1);
    assert.equal(cookies[0].name, "ok");
    assert.equal(cookies[0].value, "1");
  });

  it("exposes window.PostmanCookies when loaded in a browser-like global without module", () => {
    const filePath = path.join(__dirname, "cookies.js");
    const code = fs.readFileSync(filePath, "utf8");
    const sandbox = {};
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: `${filePath}.browser` });
    assert.equal(typeof sandbox.PostmanCookies.parseSetCookieHeader, "function");
    assert.equal(typeof sandbox.PostmanCookies.parseResponseCookies, "function");
    assert.equal(sandbox.PostmanCookies.parseSetCookieHeader("x=1").value, "1");
  });
});
