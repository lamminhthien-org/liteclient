import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import bridge from './postman-bridge.js';

const {
  createPostmanBridge,
  shouldProxyUrl,
  isLocalOrPrivateHost,
  isPostmanOrAuthHost,
  normalizeHeaders,
  serializeBodyToBase64,
  base64ToUint8Array,
  uint8ArrayToBase64,
  parseRawHeadersString,
  resolveRequestUrl,
} = bridge;

// ---------------------------------------------------------------------------
// Test Utilities
// ---------------------------------------------------------------------------

function createMockNativeXhrClass(recorder) {
  return class MockNativeXHR {
    constructor() {
      this.readyState = 0;
      this.status = 0;
      this.statusText = '';
      this.responseURL = '';
      this.responseText = '';
      this.response = '';
      this.responseType = '';
      this.timeout = 0;
      this.withCredentials = false;
      this._headers = [];
      this._listeners = new Map();
      this.upload = { addEventListener() {}, removeEventListener() {} };
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    }

    open(method, url, asyncFlag = true) {
      this._method = method;
      this._url = url;
      this._async = asyncFlag;
      this.readyState = 1;
    }

    setRequestHeader(name, value) {
      this._headers.push([name, value]);
    }

    send(body) {
      recorder.push({
        method: this._method,
        url: this._url,
        headers: this._headers.slice(),
        body,
      });
      this.status = 200;
      this.statusText = 'OK';
      this.responseURL = this._url;
      this.responseText = '{"native":true}';
      this.response = this.responseType === 'json' ? { native: true } : this.responseText;
      this.readyState = 4;
      queueMicrotask(() => {
        if (typeof this.onreadystatechange === 'function') {
          this.onreadystatechange({ type: 'readystatechange' });
        }
        if (typeof this.onload === 'function') {
          this.onload({ type: 'load' });
        }
        for (const fn of this._listeners.get('load') || []) {
          fn({ type: 'load' });
        }
        if (typeof this.onloadend === 'function') {
          this.onloadend({ type: 'loadend' });
        }
      });
    }

    abort() {
      this._aborted = true;
    }

    getResponseHeader(name) {
      return name.toLowerCase() === 'content-type' ? 'application/json' : null;
    }

    getAllResponseHeaders() {
      return 'content-type: application/json\r\n';
    }
  };
}

function createTestEnv({ invoke, initialConfig, seededConfig, locationHref = 'https://web.postman.co/workspace/my-ws' } = {}) {
  const nativeFetchCalls = [];
  const nativeXhrCalls = [];

  const nativeFetch = async (input, init) => {
    nativeFetchCalls.push({ input, init });
    return new Response(JSON.stringify({ native: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const NativeXHR = createMockNativeXhrClass(nativeXhrCalls);

  const globalObj = {
    fetch: nativeFetch,
    XMLHttpRequest: NativeXHR,
    Request,
    Response,
    Headers,
    Blob,
    DOMException,
    location: { href: locationHref },
  };
  globalObj.top = globalObj;

  if (seededConfig) {
    globalObj.__LITECLIENT_INITIAL_CONFIG__ = seededConfig;
  }
  if (invoke) {
    globalObj.__TAURI_INTERNALS__ = { invoke };
  }

  const bridgeApi = createPostmanBridge(globalObj, {
    initialConfig,
    enableHud: false,
  });

  return {
    globalObj,
    bridgeApi,
    nativeFetch,
    NativeXHR,
    nativeFetchCalls,
    nativeXhrCalls,
  };
}

// ---------------------------------------------------------------------------
// 1. Pure Helpers
// ---------------------------------------------------------------------------

describe('Pure encoding & header helpers', () => {
  it('round-trips arbitrary binary bytes through base64', () => {
    const bytes = new Uint8Array([0x00, 0x01, 0x02, 0x7f, 0x80, 0xfe, 0xff]);
    const encoded = uint8ArrayToBase64(bytes);
    const decoded = base64ToUint8Array(encoded);
    assert.deepEqual(Array.from(decoded), Array.from(bytes));

    assert.equal(uint8ArrayToBase64(new Uint8Array(0)), '');
    assert.equal(base64ToUint8Array('').length, 0);
  });

  it('encodes large buffers (>100KB) without call-stack overflow', () => {
    const large = new Uint8Array(120_000);
    for (let i = 0; i < large.length; i++) {
      large[i] = i & 0xff;
    }
    const b64 = uint8ArrayToBase64(large);
    const decoded = base64ToUint8Array(b64);
    assert.equal(decoded.length, large.length);
    assert.equal(decoded[0], 0);
    assert.equal(decoded[119_999], 119_999 & 0xff);
  });

  it('normalizes Headers, tuple arrays, and plain objects', () => {
    const h = new Headers();
    h.append('X-One', '1');
    h.append('X-Two', '2');
    assert.deepEqual(normalizeHeaders(h), [
      ['x-one', '1'],
      ['x-two', '2'],
    ]);

    assert.deepEqual(
      normalizeHeaders([
        ['X-Dup', 'a'],
        ['X-Dup', 'b'],
      ]),
      [
        ['X-Dup', 'a'],
        ['X-Dup', 'b'],
      ]
    );

    assert.deepEqual(
      normalizeHeaders({ Authorization: 'Bearer tok', 'X-Multi': ['1', '2'], Skip: undefined }),
      [
        ['Authorization', 'Bearer tok'],
        ['X-Multi', '1'],
        ['X-Multi', '2'],
      ]
    );
  });

  it('parses raw CRLF/LF header strings', () => {
    const raw = 'Content-Type: application/json\r\nX-Custom: foo:bar\r\n\r\n';
    assert.deepEqual(parseRawHeadersString(raw), [
      ['Content-Type', 'application/json'],
      ['X-Custom', 'foo:bar'],
    ]);
  });

  it('resolves absolute, relative, URL, and Request inputs', () => {
    assert.equal(resolveRequestUrl('http://localhost:3000/a'), 'http://localhost:3000/a');
    assert.equal(
      resolveRequestUrl('/api/v1/users', 'http://localhost:3000/app/index.html'),
      'http://localhost:3000/api/v1/users'
    );
    assert.equal(
      resolveRequestUrl(new URL('http://127.0.0.1:8080/ping')),
      'http://127.0.0.1:8080/ping'
    );
    assert.equal(resolveRequestUrl('/relative-without-base'), null);
  });
});

// ---------------------------------------------------------------------------
// 2. Host Classification & URL Routing
// ---------------------------------------------------------------------------

describe('isLocalOrPrivateHost', () => {
  it('matches localhost, loopback, local/internal DNS, RFC1918, link-local, CGNAT, and IPv6 local ranges', () => {
    const localHosts = [
      'localhost',
      'LOCALHOST.',
      'api.localhost',
      'sub.app.localhost',
      'myprinter.local',
      'service.internal',
      'host.docker.internal',
      '127.0.0.1',
      '127.255.255.254',
      '0.0.0.0',
      '::1',
      '[::1]',
      '::',
      '[::]',
      '0:0:0:0:0:0:0:1',
      '10.0.0.1',
      '10.255.0.42',
      '172.16.0.1',
      '172.24.10.5',
      '172.31.255.255',
      '192.168.0.1',
      '192.168.1.100',
      '169.254.1.10',
      '100.64.0.1',
      '100.127.255.254',
      'fc00::1',
      '[fd12:3456:789a::1]',
      'fe80::1',
      '[fe80::1%en0]',
      '::ffff:127.0.0.1',
    ];

    for (const host of localHosts) {
      assert.equal(isLocalOrPrivateHost(host), true, `expected ${host} to be local/private`);
    }
  });

  it('rejects public IPs and public domains', () => {
    const publicHosts = [
      '172.15.255.255',
      '172.32.0.1',
      '100.63.255.255',
      '100.128.0.1',
      '192.167.1.1',
      '8.8.8.8',
      '1.1.1.1',
      '2001:4860:4860::8888',
      'example.com',
      'api.github.com',
      'notlocalhost.com',
      'my-local.dev',
      '',
    ];

    for (const host of publicHosts) {
      assert.equal(isLocalOrPrivateHost(host), false, `expected ${host} NOT to be local/private`);
    }
  });
});

describe('isPostmanOrAuthHost', () => {
  it('identifies Postman and auth domains', () => {
    const blocked = [
      'postman.co',
      'web.postman.co',
      'postman.com',
      'bifrost.gw.postman.com',
      'getpostman.com',
      'identity.getpostman.com',
      'api.postman-beta.com',
      'metrics.postman.engineering',
      'mock.pstmn.io',
      'accounts.google.com',
      'github.com',
      'login.microsoftonline.com',
    ];

    for (const host of blocked) {
      assert.equal(isPostmanOrAuthHost(host), true, `expected ${host} to be Postman/auth`);
    }
  });

  it('returns false for non-Postman targets', () => {
    const allowed = [
      'localhost',
      'api.example.com',
      'api.github.com',
      'notpostman.com',
      'fake-postman.co',
    ];
    for (const host of allowed) {
      assert.equal(isPostmanOrAuthHost(host), false, `expected ${host} NOT to be Postman/auth`);
    }
  });
});

describe('shouldProxyUrl', () => {
  const baseHref = 'https://web.postman.co/workspace/default';

  it('respects localhost, all, and disabled modes', () => {
    const localhostCfg = { mode: 'localhost', extraProxyHosts: [], bypassHosts: [] };
    assert.equal(shouldProxyUrl('http://localhost:3000/api', localhostCfg, baseHref), true);
    assert.equal(shouldProxyUrl('https://192.168.1.50:8443/v1', localhostCfg, baseHref), true);
    assert.equal(shouldProxyUrl('https://api.example.com/v1', localhostCfg, baseHref), false);
    assert.equal(shouldProxyUrl('https://web.postman.co/api/me', localhostCfg, baseHref), false);

    const allCfg = { mode: 'all', extraProxyHosts: [], bypassHosts: [] };
    assert.equal(shouldProxyUrl('https://api.example.com/v1', allCfg, baseHref), true);
    assert.equal(shouldProxyUrl('http://localhost:3000/api', allCfg, baseHref), true);
    assert.equal(shouldProxyUrl('https://web.postman.co/api/me', allCfg, baseHref), false);
    assert.equal(shouldProxyUrl('https://accounts.google.com/o/oauth2/auth', allCfg, baseHref), false);

    const disabledCfg = { mode: 'disabled', extraProxyHosts: ['api.example.com'], bypassHosts: [] };
    assert.equal(shouldProxyUrl('http://localhost:3000/api', disabledCfg, baseHref), false);
    assert.equal(shouldProxyUrl('https://api.example.com/v1', disabledCfg, baseHref), false);
  });

  it('honors extraProxyHosts and bypassHosts (with wildcard subdomains)', () => {
    const cfg = {
      mode: 'localhost',
      extraProxyHosts: ['staging.mycompany.com', '*.dev.corp'],
      bypassHosts: ['skip.localhost', '*.ignored.local'],
    };

    assert.equal(shouldProxyUrl('https://staging.mycompany.com/graphql', cfg, baseHref), true);
    assert.equal(shouldProxyUrl('https://api.dev.corp/users', cfg, baseHref), true);
    assert.equal(shouldProxyUrl('https://dev.corp/users', cfg, baseHref), false);
    assert.equal(shouldProxyUrl('http://skip.localhost:4000/test', cfg, baseHref), false);
    assert.equal(shouldProxyUrl('http://svc.ignored.local/test', cfg, baseHref), false);
    // Postman domains can NEVER be proxied even if listed in extraProxyHosts
    assert.equal(
      shouldProxyUrl(
        'https://web.postman.co/api',
        { mode: 'all', extraProxyHosts: ['web.postman.co'], bypassHosts: [] },
        baseHref
      ),
      false
    );
  });

  it('never proxies non-HTTP(S) schemes', () => {
    const allCfg = { mode: 'all', extraProxyHosts: [], bypassHosts: [] };
    for (const url of [
      'blob:https://web.postman.co/1234',
      'data:text/plain;base64,SGVsbG8=',
      'ws://localhost:3000/socket',
      'wss://localhost:3000/socket',
      'tauri://localhost/index.html',
      'ipc://localhost/proxy_request',
      'about:blank',
      'chrome-extension://abc/page.html',
    ]) {
      assert.equal(shouldProxyUrl(url, allCfg, baseHref), false, `expected ${url} NOT to be proxied`);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. window.fetch Hook
// ---------------------------------------------------------------------------

describe('window.fetch hook', () => {
  it('proxies http://localhost:3000/api via invoke and returns real Response with url & headers', async () => {
    const ipcCalls = [];
    const invoke = async (cmd, args) => {
      ipcCalls.push({ cmd, args });
      return {
        status: 201,
        statusText: 'Created',
        url: 'http://localhost:3000/api/created',
        headers: [
          ['Content-Type', 'application/json'],
          ['X-Multi', 'first'],
          ['X-Multi', 'second'],
        ],
        bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('{"ok":true,"id":42}')),
        durationMs: 12,
      };
    };

    const { globalObj, nativeFetchCalls, bridgeApi } = createTestEnv({ invoke });

    const res = await globalObj.fetch('http://localhost:3000/api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Custom-Token': 'secret-123',
      },
      body: JSON.stringify({ name: 'test' }),
    });

    assert.equal(nativeFetchCalls.length, 0);
    assert.equal(ipcCalls.length, 1);
    assert.equal(ipcCalls[0].cmd, 'proxy_request');

    const sent = ipcCalls[0].args.request;
    assert.equal(sent.url, 'http://localhost:3000/api');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.followRedirects, true);
    assert.equal(sent.timeoutMs, 30000);
    assert.deepEqual(sent.headers, [
      ['Content-Type', 'application/json'],
      ['X-Custom-Token', 'secret-123'],
    ]);
    assert.equal(
      new TextDecoder().decode(base64ToUint8Array(sent.bodyBase64)),
      '{"name":"test"}'
    );

    assert.equal(res instanceof Response, true);
    assert.equal(res.status, 201);
    assert.equal(res.statusText, 'Created');
    assert.equal(res.url, 'http://localhost:3000/api/created');
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.equal(res.headers.get('x-multi'), 'first, second');
    assert.deepEqual(await res.json(), { ok: true, id: 42 });

    const recent = bridgeApi.getRecentRequests();
    assert.equal(recent.length, 1);
    assert.equal(recent[0].status, 201);
    assert.equal(recent[0].durationMs, 12);
  });

  it('passes through https://web.postman.co/api/me to native fetch untouched', async () => {
    const ipcCalls = [];
    const invoke = async (cmd, args) => {
      ipcCalls.push({ cmd, args });
      throw new Error('Should not be called');
    };

    const { globalObj, nativeFetchCalls } = createTestEnv({ invoke });
    const res = await globalObj.fetch('https://web.postman.co/api/me', { method: 'GET' });

    assert.equal(ipcCalls.length, 0);
    assert.equal(nativeFetchCalls.length, 1);
    assert.equal(nativeFetchCalls[0].input, 'https://web.postman.co/api/me');
    assert.deepEqual(await res.json(), { native: true });
  });

  it('handles Request object input with init overrides', async () => {
    let capturedRequest = null;
    const invoke = async (cmd, args) => {
      capturedRequest = args.request;
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [['Content-Type', 'text/plain']],
        bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('updated')),
        durationMs: 5,
      };
    };

    const { globalObj } = createTestEnv({ invoke });

    const req = new Request('http://localhost:4000/resource', {
      method: 'POST',
      headers: {
        'X-From-Request': 'keep-me',
        'X-Override': 'old-value',
      },
      body: 'original-body',
    });

    const res = await globalObj.fetch(req, {
      method: 'PUT',
      headers: {
        'X-Override': 'new-value',
        'X-Added': 'extra',
      },
    });

    assert.equal(await res.text(), 'updated');
    assert.equal(capturedRequest.method, 'PUT');
    assert.equal(capturedRequest.url, 'http://localhost:4000/resource');
    assert.equal(
      new TextDecoder().decode(base64ToUint8Array(capturedRequest.bodyBase64)),
      'original-body'
    );

    const headerMap = new Map(
      capturedRequest.headers.map(([k, v]) => [k.toLowerCase(), v])
    );
    assert.equal(headerMap.get('x-from-request'), 'keep-me');
    assert.equal(headerMap.get('x-override'), 'new-value');
    assert.equal(headerMap.get('x-added'), 'extra');
  });

  it('serializes URLSearchParams, Uint8Array, ArrayBuffer, Blob, and FormData bodies', async () => {
    const captured = [];
    const invoke = async (_cmd, args) => {
      captured.push(args.request);
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [],
        bodyBase64: '',
        durationMs: 1,
      };
    };

    const { globalObj } = createTestEnv({ invoke });

    // 1. URLSearchParams
    const params = new URLSearchParams({ a: '1', b: 'hello world' });
    await globalObj.fetch('http://localhost:3000/form', { method: 'POST', body: params });
    assert.equal(
      new TextDecoder().decode(base64ToUint8Array(captured[0].bodyBase64)),
      'a=1&b=hello+world'
    );
    assert.equal(
      captured[0].headers.some(
        ([k, v]) =>
          k.toLowerCase() === 'content-type' &&
          v === 'application/x-www-form-urlencoded;charset=UTF-8'
      ),
      true
    );

    // 2. Uint8Array
    const u8 = new Uint8Array([10, 20, 30, 255]);
    await globalObj.fetch('http://localhost:3000/bin1', { method: 'POST', body: u8 });
    assert.deepEqual(Array.from(base64ToUint8Array(captured[1].bodyBase64)), [10, 20, 30, 255]);

    // 3. ArrayBuffer
    const ab = new Uint8Array([99, 100, 101]).buffer;
    await globalObj.fetch('http://localhost:3000/bin2', { method: 'POST', body: ab });
    assert.deepEqual(Array.from(base64ToUint8Array(captured[2].bodyBase64)), [99, 100, 101]);

    // 4. Blob
    const blob = new Blob(['blob-data'], { type: 'text/plain' });
    await globalObj.fetch('http://localhost:3000/blob', { method: 'POST', body: blob });
    assert.equal(
      new TextDecoder().decode(base64ToUint8Array(captured[3].bodyBase64)),
      'blob-data'
    );
    assert.equal(
      captured[3].headers.some(
        ([k, v]) => k.toLowerCase() === 'content-type' && v.startsWith('text/plain')
      ),
      true
    );

    // 5. FormData (text field + file blob)
    const fd = new FormData();
    fd.append('username', 'alice');
    fd.append('avatar', new Blob(['PNGDATA'], { type: 'image/png' }), 'avatar.png');
    await globalObj.fetch('http://localhost:3000/upload', { method: 'POST', body: fd });

    const ctHeader = captured[4].headers.find(([k]) => k.toLowerCase() === 'content-type');
    assert.ok(ctHeader, 'multipart Content-Type should be auto-set');
    const boundaryMatch = ctHeader[1].match(/^multipart\/form-data; boundary=(.+)$/);
    assert.ok(boundaryMatch, `unexpected Content-Type: ${ctHeader[1]}`);
    const boundary = boundaryMatch[1];

    const multipartText = new TextDecoder().decode(base64ToUint8Array(captured[4].bodyBase64));
    assert.ok(multipartText.includes(`--${boundary}\r\n`));
    assert.ok(multipartText.includes('Content-Disposition: form-data; name="username"\r\n\r\nalice\r\n'));
    assert.ok(
      multipartText.includes(
        'Content-Disposition: form-data; name="avatar"; filename="avatar.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n'
      )
    );
    assert.ok(multipartText.endsWith(`--${boundary}--\r\n`));
  });

  it('preserves exact binary response bytes (0x00, 0x01, 0xff, 0xfe)', async () => {
    const rawBytes = new Uint8Array([0x00, 0x01, 0xff, 0xfe]);
    const invoke = async () => ({
      status: 200,
      statusText: 'OK',
      url: 'http://localhost:3000/binary',
      headers: [['Content-Type', 'application/octet-stream']],
      bodyBase64: uint8ArrayToBase64(rawBytes),
      durationMs: 3,
    });

    const { globalObj } = createTestEnv({ invoke });
    const res = await globalObj.fetch('http://localhost:3000/binary');
    const out = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual(Array.from(out), [0x00, 0x01, 0xff, 0xfe]);
  });

  it('handles 204 No Content without throwing in Response constructor', async () => {
    const invoke = async () => ({
      status: 204,
      statusText: 'No Content',
      url: 'http://localhost:3000/items/1',
      headers: [['X-Deleted', 'true']],
      bodyBase64: '',
      durationMs: 2,
    });

    const { globalObj } = createTestEnv({ invoke });
    const res = await globalObj.fetch('http://localhost:3000/items/1', { method: 'DELETE' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('x-deleted'), 'true');
    assert.equal(await res.text(), '');
  });

  it('handles pre-aborted and in-flight AbortController signals', async () => {
    let invokeCount = 0;
    let resolvePending;
    const invoke = () => {
      invokeCount += 1;
      return new Promise((resolve) => {
        resolvePending = resolve;
      });
    };

    const { globalObj } = createTestEnv({ invoke });

    // Pre-aborted
    const preCtrl = new AbortController();
    preCtrl.abort();
    await assert.rejects(
      () => globalObj.fetch('http://localhost:3000/slow', { signal: preCtrl.signal }),
      (err) => err && err.name === 'AbortError'
    );
    assert.equal(invokeCount, 0);

    // In-flight abort
    const liveCtrl = new AbortController();
    const fetchPromise = globalObj.fetch('http://localhost:3000/slow', {
      signal: liveCtrl.signal,
    });
    setTimeout(() => liveCtrl.abort(), 5);

    await assert.rejects(
      () => fetchPromise,
      (err) => err && err.name === 'AbortError'
    );
    assert.equal(invokeCount, 1);

    // Clean up unresolved promise
    if (resolvePending) {
      resolvePending({
        status: 200,
        statusText: 'OK',
        url: 'http://localhost:3000/slow',
        headers: [],
        bodyBase64: '',
        durationMs: 50,
      });
    }
  });

  it('rejects with TypeError on IPC error', async () => {
    const invoke = async () => {
      throw 'connection refused';
    };

    const { globalObj } = createTestEnv({ invoke });
    await assert.rejects(
      () => globalObj.fetch('http://localhost:9999/down'),
      (err) => err instanceof TypeError && err.message.includes('connection refused')
    );
  });

  it('maps redirect: "manual" to followRedirects: false', async () => {
    let seenFollowRedirects = null;
    const invoke = async (_cmd, args) => {
      seenFollowRedirects = args.request.followRedirects;
      return {
        status: 302,
        statusText: 'Found',
        url: args.request.url,
        headers: [['Location', 'http://localhost:3000/target']],
        bodyBase64: '',
        durationMs: 4,
      };
    };

    const { globalObj } = createTestEnv({ invoke });
    const res = await globalObj.fetch('http://localhost:3000/redirect', {
      redirect: 'manual',
    });
    assert.equal(seenFollowRedirects, false);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'http://localhost:3000/target');
  });
});

// ---------------------------------------------------------------------------
// 4. window.XMLHttpRequest Hook
// ---------------------------------------------------------------------------

describe('window.XMLHttpRequest hook', () => {
  it('proxies http://127.0.0.1:8080/items with custom & forbidden headers and standard events', async () => {
    let capturedRequest = null;
    const invoke = async (_cmd, args) => {
      capturedRequest = args.request;
      return {
        status: 200,
        statusText: 'OK',
        url: 'http://127.0.0.1:8080/items',
        headers: [
          ['Content-Type', 'application/json'],
          ['X-Rate-Limit', '100'],
          ['X-Tag', 'alpha'],
          ['X-Tag', 'beta'],
        ],
        bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('{"items":[1,2,3]}')),
        durationMs: 9,
      };
    };

    const { globalObj, nativeXhrCalls } = createTestEnv({ invoke });

    const events = [];
    const readyStates = [];

    const xhr = new globalObj.XMLHttpRequest();
    xhr.onreadystatechange = function () {
      readyStates.push(this.readyState);
    };
    xhr.onload = function () {
      events.push('onload');
    };
    xhr.addEventListener('load', () => {
      events.push('listener:load');
    });

    const done = new Promise((resolve) => {
      xhr.onloadend = function () {
        events.push('onloadend');
        resolve();
      };
    });

    xhr.open('POST', 'http://127.0.0.1:8080/items');
    xhr.setRequestHeader('Cookie', 'session=xyz');
    xhr.setRequestHeader('User-Agent', 'CustomAgent/1.0');
    xhr.setRequestHeader('X-Api-Key', 'k-123');
    xhr.setRequestHeader('Origin', 'http://custom.origin');
    xhr.send('{"create":true}');

    await done;

    assert.equal(nativeXhrCalls.length, 0);
    assert.deepEqual(readyStates, [1, 2, 3, 4]);
    assert.deepEqual(events, ['onload', 'listener:load', 'onloadend']);

    assert.equal(capturedRequest.url, 'http://127.0.0.1:8080/items');
    assert.equal(capturedRequest.method, 'POST');
    assert.deepEqual(capturedRequest.headers, [
      ['Cookie', 'session=xyz'],
      ['User-Agent', 'CustomAgent/1.0'],
      ['X-Api-Key', 'k-123'],
      ['Origin', 'http://custom.origin'],
    ]);
    assert.equal(
      new TextDecoder().decode(base64ToUint8Array(capturedRequest.bodyBase64)),
      '{"create":true}'
    );

    assert.equal(xhr.status, 200);
    assert.equal(xhr.statusText, 'OK');
    assert.equal(xhr.responseURL, 'http://127.0.0.1:8080/items');
    assert.equal(xhr.responseText, '{"items":[1,2,3]}');
    assert.equal(xhr.getResponseHeader('Content-Type'), 'application/json');
    assert.equal(xhr.getResponseHeader('x-tag'), 'alpha, beta');
    assert.equal(xhr.getResponseHeader('X-Missing'), null);
    assert.equal(
      xhr.getAllResponseHeaders(),
      'content-type: application/json\r\nx-rate-limit: 100\r\nx-tag: alpha\r\nx-tag: beta\r\n'
    );
  });

  it('supports responseType = "json" and responseType = "arraybuffer"', async () => {
    const invoke = async (_cmd, args) => {
      if (args.request.url.endsWith('/json')) {
        return {
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [['Content-Type', 'application/json']],
          bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('{"hello":"world"}')),
          durationMs: 3,
        };
      }
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [['Content-Type', 'application/octet-stream']],
        bodyBase64: uint8ArrayToBase64(new Uint8Array([0xde, 0xad, 0xbe, 0xef])),
        durationMs: 3,
      };
    };

    const { globalObj } = createTestEnv({ invoke });

    // JSON
    const xhrJson = new globalObj.XMLHttpRequest();
    xhrJson.responseType = 'json';
    const jsonDone = new Promise((resolve) => {
      xhrJson.onloadend = resolve;
    });
    xhrJson.open('GET', 'http://localhost:8080/json');
    xhrJson.send();
    await jsonDone;
    assert.deepEqual(xhrJson.response, { hello: 'world' });
    assert.throws(() => xhrJson.responseText, (err) => err.name === 'InvalidStateError');

    // ArrayBuffer
    const xhrBuf = new globalObj.XMLHttpRequest();
    xhrBuf.responseType = 'arraybuffer';
    const bufDone = new Promise((resolve) => {
      xhrBuf.onloadend = resolve;
    });
    xhrBuf.open('GET', 'http://localhost:8080/bin');
    xhrBuf.send();
    await bufDone;
    assert.equal(xhrBuf.response instanceof ArrayBuffer, true);
    assert.deepEqual(Array.from(new Uint8Array(xhrBuf.response)), [0xde, 0xad, 0xbe, 0xef]);
  });

  it('handles abort() during in-flight request (onabort + onloadend)', async () => {
    let resolvePending;
    const invoke = () =>
      new Promise((resolve) => {
        resolvePending = resolve;
      });

    const { globalObj } = createTestEnv({ invoke });
    const xhr = new globalObj.XMLHttpRequest();
    const events = [];

    xhr.onabort = () => events.push('abort');
    xhr.onload = () => events.push('load');
    const done = new Promise((resolve) => {
      xhr.onloadend = () => {
        events.push('loadend');
        resolve();
      };
    });

    xhr.open('GET', 'http://localhost:8080/hang');
    xhr.send();
    xhr.abort();
    await done;

    assert.deepEqual(events, ['abort', 'loadend']);
    assert.equal(xhr.status, 0);

    // Resolving IPC after abort must NOT trigger onload
    if (resolvePending) {
      resolvePending({
        status: 200,
        statusText: 'OK',
        url: 'http://localhost:8080/hang',
        headers: [],
        bodyBase64: '',
        durationMs: 100,
      });
    }
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(events, ['abort', 'loadend']);
  });

  it('handles IPC error (onerror + onloadend)', async () => {
    const invoke = async () => {
      throw new Error('TLS handshake failed');
    };

    const { globalObj } = createTestEnv({ invoke });
    const xhr = new globalObj.XMLHttpRequest();
    const events = [];

    xhr.onerror = () => events.push('error');
    const done = new Promise((resolve) => {
      xhr.onloadend = () => {
        events.push('loadend');
        resolve();
      };
    });

    xhr.open('GET', 'https://localhost:8443/fail');
    xhr.send();
    await done;

    assert.deepEqual(events, ['error', 'loadend']);
    assert.equal(xhr.readyState, 4);
    assert.equal(xhr.status, 0);
  });

  it('passes through https://api.getpostman.com/collections to native XHR untouched', async () => {
    let ipcCalled = false;
    const invoke = async () => {
      ipcCalled = true;
      throw new Error('Should not be called');
    };

    const { globalObj, nativeXhrCalls } = createTestEnv({ invoke });
    const xhr = new globalObj.XMLHttpRequest();
    const done = new Promise((resolve) => {
      xhr.onloadend = resolve;
    });

    xhr.open('GET', 'https://api.getpostman.com/collections');
    xhr.setRequestHeader('X-Api-Key', 'pmak-test');
    xhr.send();
    await done;

    assert.equal(ipcCalled, false);
    assert.equal(nativeXhrCalls.length, 1);
    assert.equal(nativeXhrCalls[0].url, 'https://api.getpostman.com/collections');
    assert.deepEqual(nativeXhrCalls[0].headers, [['X-Api-Key', 'pmak-test']]);
    assert.equal(xhr.status, 200);
    assert.equal(xhr.responseText, '{"native":true}');
  });

  it('encodes Basic Auth credentials passed to open(method, url, async, user, password)', async () => {
    let capturedHeaders = null;
    const invoke = async (_cmd, args) => {
      capturedHeaders = args.request.headers;
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [],
        bodyBase64: '',
        durationMs: 1,
      };
    };

    const { globalObj } = createTestEnv({ invoke });
    const xhr = new globalObj.XMLHttpRequest();
    const done = new Promise((resolve) => {
      xhr.onloadend = resolve;
    });

    xhr.open('GET', 'http://localhost:8080/protected', true, 'admin', 's3cr3t');
    xhr.send();
    await done;

    const auth = capturedHeaders.find(([k]) => k.toLowerCase() === 'authorization');
    assert.ok(auth);
    assert.equal(auth[1], 'Basic ' + Buffer.from('admin:s3cr3t').toString('base64'));
  });
});

// ---------------------------------------------------------------------------
// 5. Config Sync, Seeding, Idempotency & Uninstall
// ---------------------------------------------------------------------------

describe('Control API, config sync, idempotency, and uninstall', () => {
  it('reads window.__LITECLIENT_INITIAL_CONFIG__ when present', () => {
    const { bridgeApi } = createTestEnv({
      seededConfig: {
        mode: 'all',
        allowInsecureLocalhostTls: false,
        defaultTimeoutMs: 15000,
        extraProxyHosts: ['api.dev.internal'],
        bypassHosts: ['skip.local'],
      },
    });

    assert.deepEqual(bridgeApi.getConfig(), {
      mode: 'all',
      allowInsecureLocalhostTls: false,
      defaultTimeoutMs: 15000,
      extraProxyHosts: ['api.dev.internal'],
      bypassHosts: ['skip.local'],
    });
  });

  it('syncs setMode() and updateConfig() with Rust via update_proxy_config', async () => {
    const ipcCalls = [];
    const invoke = async (cmd, args) => {
      ipcCalls.push({ cmd, args });
      if (cmd === 'update_proxy_config') {
        return { ...args.config };
      }
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [],
        bodyBase64: '',
        durationMs: 2,
      };
    };

    const { globalObj, bridgeApi, nativeFetchCalls } = createTestEnv({ invoke });

    // Initially localhost mode -> public URL goes to native fetch
    await globalObj.fetch('https://httpbin.org/get');
    assert.equal(nativeFetchCalls.length, 1);

    // Switch to 'all' mode
    const updated = await bridgeApi.setMode('all');
    assert.equal(updated.mode, 'all');
    assert.equal(ipcCalls[0].cmd, 'update_proxy_config');
    assert.equal(ipcCalls[0].args.config.mode, 'all');

    // Now public URL is proxied via Rust
    await globalObj.fetch('https://httpbin.org/get');
    assert.equal(nativeFetchCalls.length, 1);
    assert.equal(ipcCalls[1].cmd, 'proxy_request');
    assert.equal(ipcCalls[1].args.request.url, 'https://httpbin.org/get');

    // Update timeout & extraProxyHosts
    const patched = await bridgeApi.updateConfig({
      defaultTimeoutMs: 45000,
      extraProxyHosts: ['custom.dev'],
    });
    assert.equal(patched.defaultTimeoutMs, 45000);
    assert.deepEqual(patched.extraProxyHosts, ['custom.dev']);
    assert.equal(patched.mode, 'all');

    // Invalid mode throws RangeError
    await assert.rejects(() => bridgeApi.setMode('invalid'), RangeError);
  });

  it('is idempotent on double install and restores native fetch/XHR on uninstall()', () => {
    const { globalObj, bridgeApi, nativeFetch, NativeXHR } = createTestEnv();

    const hookedFetch = globalObj.fetch;
    const hookedXHR = globalObj.XMLHttpRequest;
    assert.notEqual(hookedFetch, nativeFetch);
    assert.notEqual(hookedXHR, NativeXHR);

    // Second install returns same bridge instance without re-wrapping
    const second = createPostmanBridge(globalObj, { enableHud: false });
    assert.equal(second, bridgeApi);
    assert.equal(globalObj.fetch, hookedFetch);
    assert.equal(globalObj.XMLHttpRequest, hookedXHR);

    // Uninstall restores originals and removes global marker
    bridgeApi.uninstall();
    assert.equal(globalObj.fetch, nativeFetch);
    assert.equal(globalObj.XMLHttpRequest, NativeXHR);
    assert.equal(globalObj.__LITECLIENT_BRIDGE__, undefined);
  });

  it('serializes direct serializeBodyToBase64 calls cleanly', async () => {
    assert.deepEqual(await serializeBodyToBase64(null), {
      bodyBase64: null,
      contentType: null,
    });
    const strRes = await serializeBodyToBase64('hello');
    assert.equal(new TextDecoder().decode(base64ToUint8Array(strRes.bodyBase64)), 'hello');
  });

  it('supports XHR responseType = "blob" and timeout event', async () => {
    const invoke = (_cmd, args) => {
      if (args.request.url.endsWith('/blob')) {
        return Promise.resolve({
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [['Content-Type', 'text/csv']],
          bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('a,b\n1,2')),
          durationMs: 2,
        });
      }
      return new Promise(() => {}); // intentionally hangs for timeout test
    };

    const { globalObj } = createTestEnv({ invoke });

    // Blob response
    const xhrBlob = new globalObj.XMLHttpRequest();
    xhrBlob.responseType = 'blob';
    const blobDone = new Promise((resolve) => {
      xhrBlob.onloadend = resolve;
    });
    xhrBlob.open('GET', 'http://localhost:8080/blob');
    xhrBlob.send();
    await blobDone;
    assert.equal(xhrBlob.response instanceof Blob, true);
    assert.equal(xhrBlob.response.type, 'text/csv');
    assert.equal(await xhrBlob.response.text(), 'a,b\n1,2');

    // Timeout
    const xhrTimeout = new globalObj.XMLHttpRequest();
    xhrTimeout.timeout = 15;
    const events = [];
    xhrTimeout.ontimeout = () => events.push('timeout');
    const timeoutDone = new Promise((resolve) => {
      xhrTimeout.onloadend = () => {
        events.push('loadend');
        resolve();
      };
    });
    xhrTimeout.open('GET', 'http://localhost:8080/hang');
    xhrTimeout.send();
    await timeoutDone;
    assert.deepEqual(events, ['timeout', 'loadend']);
    assert.equal(xhrTimeout.readyState, 4);
  });

  it('auto-installs idempotently when evaluated in a WebView-like window context', async () => {
    const scriptPath = fileURLToPath(new URL('./postman-bridge.js', import.meta.url));
    const source = fs.readFileSync(scriptPath, 'utf8');

    const ipcCalls = [];
    const nativeFetch = async () => new Response('native');
    const sandbox = {
      __LITECLIENT_INITIAL_CONFIG__: {
        mode: 'localhost',
        allowInsecureLocalhostTls: true,
        defaultTimeoutMs: 12000,
        extraProxyHosts: ['api.dev.internal'],
        bypassHosts: [],
      },
      fetch: nativeFetch,
      XMLHttpRequest: createMockNativeXhrClass([]),
      Request,
      Response,
      Headers,
      Blob,
      URL,
      URLSearchParams,
      FormData,
      DOMException,
      TextEncoder,
      TextDecoder,
      setTimeout,
      clearTimeout,
      location: { href: 'https://web.postman.co/' },
      __TAURI_INTERNALS__: {
        invoke: async (cmd, args) => {
          ipcCalls.push({ cmd, args });
          if (cmd === 'get_proxy_config') {
            return {
              mode: 'localhost',
              allowInsecureLocalhostTls: true,
              defaultTimeoutMs: 12000,
              extraProxyHosts: ['api.dev.internal'],
              bypassHosts: [],
            };
          }
          return {
            status: 200,
            statusText: 'OK',
            url: args.request.url,
            headers: [],
            bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('proxied')),
            durationMs: 1,
          };
        },
      },
    };
    sandbox.window = sandbox;
    sandbox.top = sandbox;

    const ctx = vm.createContext(sandbox);
    vm.runInContext(source, ctx, { filename: scriptPath });

    assert.ok(sandbox.__LITECLIENT_BRIDGE__);
    const hookedFetchOnce = sandbox.fetch;
    assert.notEqual(hookedFetchOnce, nativeFetch);
    assert.deepEqual(
      Array.from(sandbox.__LITECLIENT_BRIDGE__.getConfig().extraProxyHosts),
      ['api.dev.internal']
    );

    // Evaluating again must be idempotent (no double-wrapping)
    vm.runInContext(source, ctx, { filename: scriptPath });
    assert.equal(sandbox.fetch, hookedFetchOnce);

    const res = await sandbox.fetch('https://api.dev.internal/ping');
    assert.equal(await res.text(), 'proxied');
  });

  it('mounts HUD only in top frame and removes it cleanly on uninstall()', () => {
    function createMockDoc() {
      const makeNode = (tag) => {
        const node = {
          tagName: tag,
          id: '',
          className: '',
          textContent: '',
          style: {},
          children: [],
          parentNode: null,
          listeners: new Map(),
          get firstChild() {
            return this.children[0] || null;
          },
          setAttribute() {},
          appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
          },
          removeChild(child) {
            const idx = this.children.indexOf(child);
            if (idx !== -1) this.children.splice(idx, 1);
            child.parentNode = null;
            return child;
          },
          addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
          },
          removeEventListener() {},
        };
        return node;
      };
      const body = makeNode('body');
      return {
        body,
        createElement: makeNode,
        addEventListener() {},
        removeEventListener() {},
      };
    }

    // 1. Top frame -> HUD mounts
    const topDoc = createMockDoc();
    const topWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      document: topDoc,
      location: { href: 'https://web.postman.co/' },
      addEventListener() {},
      removeEventListener() {},
    };
    topWin.top = topWin;
    const topBridge = createPostmanBridge(topWin, { enableHud: true });
    assert.equal(topDoc.body.children.length, 1);
    assert.equal(topDoc.body.children[0].id, 'liteclient-hud-host');

    topBridge.uninstall();
    assert.equal(topDoc.body.children.length, 0);

    // 2. Iframe -> HUD does NOT mount
    const iframeDoc = createMockDoc();
    const iframeWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      document: iframeDoc,
      location: { href: 'https://web.postman.co/frame' },
      top: topWin,
      addEventListener() {},
      removeEventListener() {},
    };
    const iframeBridge = createPostmanBridge(iframeWin, { enableHud: true });
    assert.equal(iframeDoc.body.children.length, 0);
    iframeBridge.uninstall();
  });
});


// ---------------------------------------------------------------------------
// 6. Comprehensive Coverage: Encoding, URL, Headers & Body Edge Cases
// ---------------------------------------------------------------------------

describe('Encoding, UTF-8 fallbacks, headers, URL, and body edge cases', () => {
  it('handles uint8ArrayToBase64 and base64ToUint8Array edge inputs', () => {
    assert.equal(uint8ArrayToBase64(null), '');
    assert.equal(uint8ArrayToBase64(undefined), '');

    // ArrayBuffer
    const ab = new Uint8Array([65, 66, 67]).buffer;
    assert.equal(uint8ArrayToBase64(ab), 'QUJD');

    // ArrayBufferView (DataView / Int16Array with byteOffset)
    const backing = new Uint8Array([0, 68, 69, 70, 0]);
    const dv = new DataView(backing.buffer, 1, 3);
    assert.equal(uint8ArrayToBase64(dv), 'REVG');

    // Plain array (fallback branch) and 1-byte / 2-byte remainders
    assert.equal(uint8ArrayToBase64([65]), 'QQ==');
    assert.equal(uint8ArrayToBase64([65, 66]), 'QUI=');

    // base64ToUint8Array whitespace-only, invalid chars, and non-ASCII
    assert.equal(base64ToUint8Array(null).length, 0);
    assert.equal(base64ToUint8Array('  \r\n\t ').length, 0);
    assert.deepEqual(Array.from(base64ToUint8Array('QU!JD\u0100')), [65, 66, 67]);
    assert.deepEqual(Array.from(base64ToUint8Array('QQ==')), [65]);
    assert.deepEqual(Array.from(base64ToUint8Array('QUI=')), [65, 66]);
  });

  it('exercises pure-JS UTF-8 encoder/decoder and Error fallbacks when TextEncoder/TextDecoder/DOMException are absent', async () => {
    const scriptPath = fileURLToPath(new URL('./postman-bridge.js', import.meta.url));
    const source = fs.readFileSync(scriptPath, 'utf8');

    const sandbox = {
      module: { exports: {} },
      URL,
      URLSearchParams,
      Uint8Array,
      Int16Array,
      ArrayBuffer,
      DataView,
      Response,
      Headers,
      Request,
      setTimeout,
      clearTimeout,
      // Explicitly omit TextEncoder, TextDecoder, DOMException
      TextEncoder: undefined,
      TextDecoder: undefined,
      DOMException: undefined,
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(source, ctx, { filename: scriptPath });
    const fallbackApi = sandbox.module.exports;

    // 1-byte ASCII, 2-byte (é), 3-byte (€), 4-byte surrogate pair (😀)
    const sample = 'Aé€😀';
    const serialized = await fallbackApi.serializeBodyToBase64(sample);
    const expectedBytes = Array.from(new TextEncoder().encode(sample));
    const actualBytes = Array.from(fallbackApi.base64ToUint8Array(serialized.bodyBase64));
    assert.deepEqual(actualBytes, expectedBytes);

    // Exercise decodeUtf8 fallback (empty + non-empty) and DOMException fallbacks
    const win = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      Response,
      Headers,
      Request,
      location: { href: 'https://web.postman.co/' },
      __TAURI_INTERNALS__: {
        invoke: async (_cmd, args) => ({
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [],
          bodyBase64: args.request.url.endsWith('/empty')
            ? ''
            : fallbackApi.uint8ArrayToBase64(new Uint8Array([72, 105])),
          durationMs: 1,
        }),
      },
    };
    win.top = win;
    fallbackApi.createPostmanBridge(win, { enableHud: false });

    // Pre-aborted fetch hits createAbortError() without DOMException
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(
      () => win.fetch('http://localhost:3000/a', { signal: ctrl.signal }),
      (err) => err && err.name === 'AbortError'
    );

    // XHR responseText with responseType='json' hits createInvalidStateError() without DOMException
    const xhrErr = new win.XMLHttpRequest();
    xhrErr.open('GET', 'http://localhost:3000/ok');
    xhrErr.responseType = 'json';
    assert.throws(
      () => xhrErr.responseText,
      (err) => err && err.name === 'InvalidStateError'
    );

    // XHR decodeUtf8 fallback with non-empty bytes + Blob unavailable fallback
    const xhrText = new win.XMLHttpRequest();
    const doneText = new Promise((r) => {
      xhrText.onloadend = r;
    });
    xhrText.open('GET', 'http://localhost:3000/hi');
    xhrText.send();
    await doneText;
    assert.equal(xhrText.responseText, 'Hi');
    xhrText.responseType = 'blob';
    assert.equal(xhrText.response, null);

    // XHR decodeUtf8 fallback with empty bytes
    const xhrEmpty = new win.XMLHttpRequest();
    const doneEmpty = new Promise((r) => {
      xhrEmpty.onloadend = r;
    });
    xhrEmpty.open('GET', 'http://localhost:3000/empty');
    xhrEmpty.send();
    await doneEmpty;
    assert.equal(xhrEmpty.responseText, '');
  });

  it('handles edge cases in normalizeHeaders, parseRawHeadersString, resolveRequestUrl, and host classifiers', () => {
    assert.deepEqual(normalizeHeaders(null), []);
    assert.deepEqual(normalizeHeaders('not-an-object'), []);
    assert.deepEqual(normalizeHeaders([['only-key']]), []);
    assert.deepEqual(normalizeHeaders({ A: null, B: 'ok' }), [['B', 'ok']]);

    assert.deepEqual(parseRawHeadersString(null), []);
    assert.deepEqual(parseRawHeadersString(''), []);
    assert.deepEqual(
      parseRawHeadersString('NoColonLine\r\n: empty-name\r\nValid: 123\n'),
      [['Valid', '123']]
    );

    assert.equal(resolveRequestUrl(null), null);
    assert.equal(resolveRequestUrl(''), null);
    assert.equal(
      resolveRequestUrl({ url: 'http://localhost:3000/from-obj' }),
      'http://localhost:3000/from-obj'
    );
    assert.equal(
      resolveRequestUrl(12345, 'http://localhost:3000/items/'),
      'http://localhost:3000/items/12345'
    );

    // Invalid IPv4/IPv6 literals
    assert.equal(isLocalOrPrivateHost('999.0.0.1'), false);
    assert.equal(isLocalOrPrivateHost('::ffff:999.0.0.1'), false);
    assert.equal(isLocalOrPrivateHost('1::2::3'), false);
    assert.equal(isLocalOrPrivateHost('1:2:3'), false);
    assert.equal(isLocalOrPrivateHost('1:2:3:4:5:6:7:8::9'), false);
    assert.equal(isLocalOrPrivateHost('zzzz::1'), false);
    assert.equal(isLocalOrPrivateHost('1::zzzz'), false);

    assert.equal(isPostmanOrAuthHost(''), false);
    assert.equal(isPostmanOrAuthHost(null), false);

    // shouldProxyUrl edge cases
    assert.equal(shouldProxyUrl('', undefined), false);
    assert.equal(shouldProxyUrl('http://./', { mode: 'all' }), false);
    assert.equal(shouldProxyUrl('http://localhost:10533/agent', { mode: 'all' }), false);
    assert.equal(shouldProxyUrl('http://127.0.0.1:10533/agent', { mode: 'all' }), false);
    assert.equal(shouldProxyUrl('http://[::1]:10533/agent', { mode: 'all' }), false);
    assert.equal(
      shouldProxyUrl('http://example.com/', { mode: 'localhost', extraProxyHosts: [''] }),
      false
    );
    assert.equal(shouldProxyUrl('http://localhost:3000/', { mode: 'unknown' }), false);
  });

  it('serializes duck-typed FormData/URLSearchParams/Blob, ReadableStream chunks, and fallback values', async () => {
    // Duck-typed URLSearchParams
    const duckParams = {
      [Symbol.toStringTag]: 'URLSearchParams',
      toString: () => 'foo=bar',
    };
    const pRes = await serializeBodyToBase64(duckParams);
    assert.equal(pRes.contentType, 'application/x-www-form-urlencoded;charset=UTF-8');
    assert.equal(new TextDecoder().decode(base64ToUint8Array(pRes.bodyBase64)), 'foo=bar');

    // Duck-typed Blob without type
    const duckBlob = {
      size: 2,
      type: '',
      arrayBuffer: async () => new Uint8Array([0x41, 0x42]).buffer,
    };
    const bRes = await serializeBodyToBase64(duckBlob);
    assert.equal(bRes.contentType, null);
    assert.deepEqual(Array.from(base64ToUint8Array(bRes.bodyBase64)), [0x41, 0x42]);

    // Duck-typed FormData with anonymous Blob (no name, no type) & special chars
    const duckFormData = {
      [Symbol.toStringTag]: 'FormData',
      entries() {
        return [
          ['file\r\n"1', duckBlob],
          ['text', 'val'],
        ][Symbol.iterator]();
      },
    };
    const fdRes = await serializeBodyToBase64(duckFormData);
    assert.ok(fdRes.contentType.startsWith('multipart/form-data; boundary='));
    const fdText = new TextDecoder().decode(base64ToUint8Array(fdRes.bodyBase64));
    assert.ok(fdText.includes('name="file%0D%0A%221"; filename="blob"'));
    assert.ok(fdText.includes('Content-Type: application/octet-stream'));

    // ReadableStream with Uint8Array, ArrayBufferView (Int16Array), ArrayBuffer, and string
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([65]));
        controller.enqueue(new Int16Array(new Uint8Array([66, 67]).buffer));
        controller.enqueue(new Uint8Array([68]).buffer);
        controller.enqueue('EF');
        controller.close();
      },
    });
    const sRes = await serializeBodyToBase64(stream);
    assert.equal(new TextDecoder().decode(base64ToUint8Array(sRes.bodyBase64)), 'ABCDEF');

    // Duck-typed ReadableStream without releaseLock
    let idx = 0;
    const duckStream = {
      getReader() {
        return {
          async read() {
            if (idx++ === 0) return { done: false, value: 'ok' };
            return { done: true, value: undefined };
          },
        };
      },
    };
    const dsRes = await serializeBodyToBase64(duckStream);
    assert.equal(new TextDecoder().decode(base64ToUint8Array(dsRes.bodyBase64)), 'ok');

    // Fallback primitive/object
    const numRes = await serializeBodyToBase64(12345);
    assert.equal(new TextDecoder().decode(base64ToUint8Array(numRes.bodyBase64)), '12345');
  });
});

// ---------------------------------------------------------------------------
// 7. Fetch Hook & Bridge Factory Edge Cases
// ---------------------------------------------------------------------------

describe('Fetch hook & bridge factory edge cases', () => {
  it('validates globalObj, supports opts.invoke and __TAURI__.core.invoke, and handles missing native fetch', async () => {
    assert.throws(() => createPostmanBridge(null), TypeError);

    // opts.invoke override
    const seen = [];
    const env1 = createTestEnv();
    env1.bridgeApi.uninstall();
    const b1 = createPostmanBridge(env1.globalObj, {
      enableHud: false,
      invoke: async (cmd, args) => {
        seen.push(cmd);
        return {
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [],
          bodyBase64: '',
          durationMs: 1,
        };
      },
    });
    await env1.globalObj.fetch(new URL('http://localhost:3000/via-opts'));
    assert.deepEqual(seen, ['proxy_request']);
    b1.uninstall();

    // __TAURI__.core.invoke fallback
    const env2 = {
      fetch: undefined,
      XMLHttpRequest: undefined,
      Response,
      Headers,
      Request,
      location: { href: 'https://web.postman.co/' },
      __TAURI__: {
        core: {
          invoke: async (_cmd, args) => ({
            status: 200,
            statusText: 'OK',
            url: args.request.url,
            headers: [],
            bodyBase64: '',
            durationMs: 1,
          }),
        },
      },
    };
    env2.top = env2;
    const b2 = createPostmanBridge(env2, { enableHud: false });
    const r2 = await env2.fetch('http://localhost:3000/tauri-core');
    assert.equal(r2.status, 200);

    // Non-proxied URL when originalFetch is missing -> rejects with TypeError
    await assert.rejects(
      () => env2.fetch('https://web.postman.co/no-native'),
      TypeError
    );

    // uninstall when originalFetch / OriginalXHR were undefined deletes properties
    b2.uninstall();
    assert.equal('fetch' in env2, false);
    assert.equal('XMLHttpRequest' in env2, false);
    // Double uninstall is a safe no-op
    b2.uninstall();
  });

  it('handles plain Request-like input, abort during body serialization, non-Error IPC throw, and recentRequests cap', async () => {
    let throwPrimitive = false;
    const invoke = async (_cmd, args) => {
      if (throwPrimitive) {
        throw 502;
      }
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [['Bad Header Name', 'ignored'], ['X-Ok', '1']],
        bodyBase64: '',
        durationMs: 1,
      };
    };

    const { globalObj, bridgeApi } = createTestEnv({ invoke });

    // Plain Request-like object without clone()
    const plainReq = {
      url: 'http://localhost:3000/plain-req',
      method: 'POST',
      headers: { 'X-Plain': 'yes' },
      body: 'payload',
      arrayBuffer: async () => new TextEncoder().encode('payload').buffer,
    };
    const res = await globalObj.fetch(plainReq);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-ok'), '1');

    // Abort triggered during async body serialization
    const ctrl = new AbortController();
    const abortingBlob = {
      size: 1,
      type: 'text/plain',
      async arrayBuffer() {
        ctrl.abort();
        return new Uint8Array([65]).buffer;
      },
    };
    await assert.rejects(
      () =>
        globalObj.fetch('http://localhost:3000/abort-mid-body', {
          method: 'POST',
          body: abortingBlob,
          signal: ctrl.signal,
        }),
      (err) => err && err.name === 'AbortError'
    );

    // Non-string, non-Error IPC rejection
    throwPrimitive = true;
    await assert.rejects(
      () => globalObj.fetch('http://localhost:3000/prim-err'),
      (err) => err instanceof TypeError && err.message.includes('502')
    );

    // Explicit Content-Type with URLSearchParams hits hasHeader() === true
    throwPrimitive = false;
    await globalObj.fetch('http://localhost:3000/explicit-ct', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: new URLSearchParams({ k: 'v' }),
    });

    // Exceed MAX_RECENT_REQUESTS (20) to verify ring-buffer trimming
    for (let i = 0; i < 22; i++) {
      await globalObj.fetch(`http://localhost:3000/req-${i}`);
    }
    assert.equal(bridgeApi.getRecentRequests().length, 20);
  });

  it('preserves stripped Set-Cookie headers on Response and tolerates non-configurable url/headers', async () => {
    // Custom Response that strips set-cookie from headers.get()
    class StrippingResponse {
      constructor(body, init) {
        this.status = init.status;
        this.statusText = init.statusText;
        this._body = body;
        const inner = new Headers(init.headers);
        this.headers = {
          get: (n) => (String(n).toLowerCase() === 'set-cookie' ? null : inner.get(n)),
          has: (n) => (String(n).toLowerCase() === 'set-cookie' ? false : inner.has(n)),
          forEach: (cb, thisArg) => inner.forEach(cb, thisArg),
        };
      }
    }

    const win1 = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      Response: StrippingResponse,
      Headers,
      Request,
      location: { href: 'https://web.postman.co/' },
      __TAURI_INTERNALS__: {
        invoke: async () => ({
          status: 200,
          statusText: 'OK',
          url: 'http://localhost:3000/cookies',
          headers: [
            ['Content-Type', 'text/plain'],
            ['Set-Cookie', 'a=1; Path=/'],
            ['Set-Cookie', 'b=2; HttpOnly'],
          ],
          bodyBase64: '',
          durationMs: 1,
        }),
      },
    };
    win1.top = win1;
    createPostmanBridge(win1, { enableHud: false });

    const r1 = await win1.fetch('http://localhost:3000/cookies');
    assert.equal(r1.headers.get('set-cookie'), 'a=1; Path=/, b=2; HttpOnly');
    assert.equal(r1.headers.get('content-type'), 'text/plain');
    assert.equal(r1.headers.has('set-cookie'), true);
    assert.equal(r1.headers.has('content-type'), true);
    assert.equal(r1.headers.has('x-missing'), false);
    assert.deepEqual(r1.headers.getSetCookie(), ['a=1; Path=/', 'b=2; HttpOnly']);

    const forEachPairs = [];
    r1.headers.forEach((v, k) => forEachPairs.push([k, v]));
    assert.ok(forEachPairs.some(([k, v]) => k === 'set-cookie' && v === 'a=1; Path=/'));

    assert.ok(Array.from(r1.headers.entries()).some(([k]) => k === 'set-cookie'));
    assert.ok(Array.from(r1.headers.keys()).includes('set-cookie'));
    assert.ok(Array.from(r1.headers.values()).includes('b=2; HttpOnly'));
    assert.ok(Array.from(r1.headers).some(([k]) => k === 'set-cookie'));

    // Non-configurable headers & url properties trigger catch blocks cleanly
    class FrozenResponse extends StrippingResponse {
      constructor(body, init) {
        super(body, init);
        Object.defineProperty(this, 'headers', { value: this.headers, configurable: false });
        Object.defineProperty(this, 'url', { value: 'frozen', configurable: false });
      }
    }
    const win2 = {
      ...win1,
      Response: FrozenResponse,
    };
    delete win2.__LITECLIENT_BRIDGE__;
    win2.top = win2;
    createPostmanBridge(win2, { enableHud: false });
    const r2 = await win2.fetch('http://localhost:3000/cookies');
    assert.equal(r2.url, 'frozen');
  });
});

// ---------------------------------------------------------------------------
// 8. XMLHttpRequest Edge Cases
// ---------------------------------------------------------------------------

describe('XMLHttpRequest comprehensive edge cases', () => {
  it('covers proxied upload stub, event listener options/errors, dispatchEvent, and getters/setters', async () => {
    let mode = 'ok';
    const invoke = async (_cmd, args) => {
      if (mode === 'bad-json') {
        return {
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [['Content-Type', 'application/json']],
          bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('{not-json')),
          durationMs: 1,
        };
      }
      if (mode === 'empty-headers') {
        return {
          status: 200,
          statusText: 'OK',
          url: args.request.url,
          headers: [],
          bodyBase64: '',
          durationMs: 1,
        };
      }
      if (mode === 'string-err') {
        throw 'raw-xhr-error';
      }
      if (mode === 'num-err') {
        throw 999;
      }
      return {
        status: 200,
        statusText: 'OK',
        url: args.request.url,
        headers: [['Content-Type', 'text/plain']],
        bodyBase64: uint8ArrayToBase64(new TextEncoder().encode('hello')),
        durationMs: 2,
      };
    };

    const { globalObj } = createTestEnv({ invoke });

    const xhr = new globalObj.XMLHttpRequest();
    // Upload stub methods on proxied XHR
    xhr.open('POST', 'http://localhost:3000/up', true, 'user', 'pass');
    const upFn = () => {};
    xhr.upload.addEventListener('progress', upFn);
    xhr.upload.removeEventListener('progress', upFn);
    xhr.upload.removeEventListener('nonexistent', upFn);
    assert.equal(xhr.upload.dispatchEvent({ type: 'progress' }), true);

    // Override synthesized Basic Auth with explicit Authorization header
    xhr.setRequestHeader('Authorization', 'Bearer explicit');

    // Before readyState >= 2/3
    assert.equal(xhr.responseText, '');
    assert.equal(xhr.response, '');
    assert.equal(xhr.getResponseHeader('content-type'), null);
    assert.equal(xhr.getAllResponseHeaders(), '');

    // Negative timeout clamps to 0; withCredentials round-trips
    xhr.timeout = -50;
    assert.equal(xhr.timeout, 0);
    xhr.withCredentials = true;
    assert.equal(xhr.withCredentials, true);

    // addEventListener edge cases: null listener, once, handleEvent, throwing handler/listener
    xhr.addEventListener('load', null);
    let onceCount = 0;
    let objCount = 0;
    xhr.addEventListener('load', () => {
      onceCount += 1;
    }, { once: true });
    xhr.addEventListener('load', {
      handleEvent() {
        objCount += 1;
      },
    });
    xhr.addEventListener('load', () => {
      throw new Error('listener-boom');
    });
    xhr.onload = () => {
      throw new Error('handler-boom');
    };
    assert.equal(typeof xhr.onload, 'function');
    assert.equal(xhr.onerror, null);

    // dispatchEvent on proxied XHR
    assert.equal(xhr.dispatchEvent({ type: 'custom' }), true);

    const done = new Promise((r) => {
      xhr.onloadend = r;
    });
    xhr.send(new URLSearchParams({ a: '1' }));

    // Calling setRequestHeader or send while in-flight throws InvalidStateError
    assert.throws(() => xhr.setRequestHeader('X-Late', '1'), (e) => e.name === 'InvalidStateError');
    assert.throws(() => xhr.send(), (e) => e.name === 'InvalidStateError');

    await done;
    assert.equal(onceCount, 1);
    assert.equal(objCount, 1);
    assert.equal(xhr.response, 'hello');

    // Invalid JSON returns null; unknown responseType returns null; readyState !== 4 for json returns null
    mode = 'bad-json';
    const xhrJson = new globalObj.XMLHttpRequest();
    xhrJson.open('GET', 'http://localhost:3000/bad-json');
    xhrJson.responseType = 'json';
    assert.equal(xhrJson.responseType, 'json');
    assert.equal(xhrJson.response, null);
    // Set non-zero timeout that gets cleared on fast completion (_clearTimeout)
    xhrJson.timeout = 5000;
    const doneJson = new Promise((r) => {
      xhrJson.onloadend = r;
    });
    xhrJson.send();
    await doneJson;
    assert.equal(xhrJson.response, null);

    // Rejecting IPC after abort() hits catch early-return guard
    let rejectLate;
    const lateWin = createTestEnv({
      invoke: () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        }),
    });
    const xhrLateErr = new lateWin.globalObj.XMLHttpRequest();
    xhrLateErr.open('GET', 'http://localhost:3000/late-err');
    xhrLateErr.send();
    await new Promise((r) => setTimeout(r, 5));
    xhrLateErr.abort();
    rejectLate(new Error('late-failure'));
    await new Promise((r) => setTimeout(r, 10));

    xhrJson.responseType = 'document';
    assert.equal(xhrJson.response, null);

    // overrideMimeType on proxied blob + Blob unavailable case
    xhrJson.overrideMimeType('application/x-custom');
    xhrJson.responseType = 'blob';
    assert.equal(xhrJson.response.type, 'application/x-custom');

    // Empty headers -> getAllResponseHeaders returns ''
    mode = 'empty-headers';
    const xhrEmptyH = new globalObj.XMLHttpRequest();
    const doneEH = new Promise((r) => {
      xhrEmptyH.onloadend = r;
    });
    xhrEmptyH.open('GET', 'http://localhost:3000/empty-h');
    xhrEmptyH.send();
    await doneEH;
    assert.equal(xhrEmptyH.getAllResponseHeaders(), '');

    // Abort during readyState 2 and readyState 3
    mode = 'ok';
    for (const stopState of [2, 3]) {
      const xhrStop = new globalObj.XMLHttpRequest();
      await new Promise((resolve) => {
        xhrStop.onreadystatechange = () => {
          if (xhrStop.readyState === stopState) {
            xhrStop.abort();
            resolve();
          }
        };
        xhrStop.open('GET', 'http://localhost:3000/stop');
        xhrStop.send();
      });
      assert.equal(xhrStop.readyState, 0);
    }

    // Abort when not in-flight
    const xhrIdle = new globalObj.XMLHttpRequest();
    xhrIdle.open('GET', 'http://localhost:3000/idle');
    xhrIdle.abort();
    assert.equal(xhrIdle.readyState, 0);

    // String & primitive IPC errors
    for (const errMode of ['string-err', 'num-err']) {
      mode = errMode;
      const xhrE = new globalObj.XMLHttpRequest();
      const doneE = new Promise((r) => {
        xhrE.onloadend = r;
      });
      xhrE.open('GET', 'http://localhost:3000/err');
      xhrE.send();
      await doneE;
      assert.equal(xhrE.status, 0);
    }
  });

  it('covers native XHR passthrough getters, setters, open overloads, listeners, and missing NativeXHR', async () => {
    const openCalls = [];
    class ThrowingNativeXHR extends createMockNativeXhrClass([]) {
      constructor() {
        super();
        this._throwOnSetters = false;
      }
      set responseType(v) {
        if (this._throwOnSetters) throw new Error('no responseType');
        this._rt = v;
      }
      get responseType() {
        return this._rt || '';
      }
      set timeout(v) {
        if (this._throwOnSetters) throw new Error('no timeout');
        this._to = v;
      }
      get timeout() {
        return this._to || 0;
      }
      set withCredentials(v) {
        if (this._throwOnSetters) throw new Error('no creds');
        this._wc = v;
      }
      get withCredentials() {
        return Boolean(this._wc);
      }
      open(...args) {
        openCalls.push(args);
        super.open(...args);
      }
      overrideMimeType(m) {
        this._mime = m;
      }
      dispatchEvent(e) {
        this._dispatched = e;
        return true;
      }
    }

    const win = {
      fetch: async () => new Response(''),
      XMLHttpRequest: ThrowingNativeXHR,
      Response,
      Headers,
      Request,
      location: { href: 'https://web.postman.co/' },
    };
    win.top = win;
    createPostmanBridge(win, { enableHud: false });

    const xhr = new win.XMLHttpRequest();
    // Native setters throwing are safely caught
    xhr._native._throwOnSetters = true;
    xhr.responseType = 'json';
    xhr.timeout = 100;
    xhr.withCredentials = true;
    xhr.open('GET', 'https://web.postman.co/a', true);
    xhr._native._throwOnSetters = false;

    // open() with 2, 3, 4, 5 args
    xhr.open('GET', 'https://web.postman.co/b');
    xhr.open('GET', 'https://web.postman.co/c', true, 'u');
    xhr.open('GET', 'https://web.postman.co/d', true, 'u', 'p');
    assert.equal(openCalls.length, 4);

    // Native listeners (function + handleEvent + removeEventListener) & dispatchEvent
    let fnCalled = 0;
    let objCalled = 0;
    const fn = () => {
      fnCalled += 1;
    };
    const obj = {
      handleEvent() {
        objCalled += 1;
      },
    };
    xhr.addEventListener('load', fn);
    xhr.addEventListener('load', obj);
    xhr.addEventListener('abort', fn);
    xhr.removeEventListener('abort', fn);
    xhr.onload = null;
    assert.equal(xhr.dispatchEvent({ type: 'ping' }), true);
    xhr.overrideMimeType('text/plain');

    const done = new Promise((r) => {
      xhr.onloadend = r;
    });
    xhr.send();
    await done;

    assert.equal(fnCalled, 1);
    assert.equal(objCalled, 1);
    assert.equal(xhr.readyState, 4);
    assert.equal(xhr.status, 200);
    assert.equal(xhr.statusText, 'OK');
    assert.equal(xhr.responseURL, 'https://web.postman.co/d');
    assert.equal(xhr.responseType, 'json');
    assert.equal(xhr.timeout, 100);
    assert.equal(xhr.withCredentials, true);
    assert.ok(xhr.upload);
    assert.equal(xhr.getResponseHeader('content-type'), 'application/json');
    assert.equal(xhr.getAllResponseHeaders(), 'content-type: application/json\r\n');
    assert.deepEqual(xhr.response, { native: true });
    xhr.abort();

    // Missing OriginalXHR: non-proxied open/setRequestHeader/send throw; abort is safe no-op
    const winNoXhr = {
      fetch: async () => new Response(''),
      XMLHttpRequest: undefined,
      location: { href: 'https://web.postman.co/' },
      __TAURI_INTERNALS__: {
        invoke: async () => ({
          status: 200,
          statusText: 'OK',
          url: 'http://localhost:3000/x',
          headers: [],
          bodyBase64: '',
          durationMs: 1,
        }),
      },
    };
    winNoXhr.top = winNoXhr;
    createPostmanBridge(winNoXhr, { enableHud: false });
    const bare = new winNoXhr.XMLHttpRequest();
    assert.throws(() => bare.open('GET', 'https://web.postman.co/x'), /Native XMLHttpRequest/);
    assert.throws(() => bare.setRequestHeader('A', 'B'), /Native XMLHttpRequest/);
    assert.throws(() => bare.send(), /Native XMLHttpRequest/);
    bare.abort();

    // Invoke disappears between open() and send() -> hits error path
    const disappearing = new winNoXhr.XMLHttpRequest();
    disappearing.open('GET', 'http://localhost:3000/vanish');
    delete winNoXhr.__TAURI_INTERNALS__;
    const vanishDone = new Promise((r) => {
      disappearing.onloadend = r;
    });
    disappearing.send();
    await vanishDone;
    assert.equal(disappearing.status, 0);
  });
});

// ---------------------------------------------------------------------------
// 9. Floating HUD, syncInitialConfig & Error Resilience
// ---------------------------------------------------------------------------

describe('Floating HUD interactions, DOMContentLoaded, syncInitialConfig, and error guards', () => {
  function createRichMockDoc({ hasBody = true, hasDocEl = true, hasShadow = true } = {}) {
    let throwOnCreate = false;
    let throwOnRemove = false;
    const docListeners = new Map();

    const makeNode = (tag) => {
      if (throwOnCreate) {
        throw new Error('createElement-boom');
      }
      const node = {
        tagName: tag,
        id: '',
        className: '',
        textContent: '',
        title: '',
        type: '',
        style: {},
        children: [],
        parentNode: null,
        listeners: new Map(),
        shadowRoot: null,
        get firstChild() {
          return this.children[0] || null;
        },
        setAttribute() {},
        attachShadow() {
          const shadow = makeNode('#shadow-root');
          this.shadowRoot = shadow;
          return shadow;
        },
        appendChild(child) {
          child.parentNode = this;
          this.children.push(child);
          return child;
        },
        removeChild(child) {
          if (throwOnRemove) {
            throw new Error('removeChild-boom');
          }
          const idx = this.children.indexOf(child);
          if (idx !== -1) this.children.splice(idx, 1);
          child.parentNode = null;
          return child;
        },
        addEventListener(type, fn) {
          if (!this.listeners.has(type)) this.listeners.set(type, []);
          this.listeners.get(type).push(fn);
        },
        removeEventListener() {},
        click() {
          for (const fn of this.listeners.get('click') || []) {
            fn({ stopPropagation() {} });
          }
        },
      };
      if (!hasShadow) {
        delete node.attachShadow;
      }
      return node;
    };

    const body = hasBody ? makeNode('body') : null;
    const documentElement = hasDocEl ? makeNode('html') : null;

    return {
      body,
      documentElement,
      createElement: makeNode,
      setThrowOnCreate(v) {
        throwOnCreate = v;
      },
      setThrowOnRemove(v) {
        throwOnRemove = v;
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      removeEventListener() {},
      emit(type) {
        for (const fn of docListeners.get(type) || []) {
          fn();
        }
      },
    };
  }

  it('exercises HUD shadow DOM, mode buttons, pill/collapse, keydown, request rows, and error catches', async () => {
    const doc = createRichMockDoc({ hasBody: true, hasShadow: true });
    const winListeners = new Map();
    let failUpdate = false;
    let failGetConfig = false;

    const win = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      Response,
      Headers,
      Request,
      document: doc,
      location: { href: 'https://web.postman.co/' },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener() {},
      __TAURI_INTERNALS__: {
        invoke: async (cmd, args) => {
          if (cmd === 'get_proxy_config') {
            if (failGetConfig) throw new Error('ipc-not-ready');
            return { mode: 'all', defaultTimeoutMs: 25000 };
          }
          if (cmd === 'update_proxy_config') {
            if (failUpdate) throw new Error('update-failed');
            return { ...args.config };
          }
          if (args.request.url.includes('/fail')) {
            throw new Error('boom');
          }
          return {
            status: 200,
            statusText: 'OK',
            url: args.request.url,
            headers: [],
            bodyBase64: '',
            durationMs: 7,
          };
        },
      },
    };
    win.top = win;

    const bridgeApi = createPostmanBridge(win, {
      enableHud: true,
      syncInitialConfig: true,
    });
    // Wait for syncInitialConfig microtask to settle
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bridgeApi.getConfig().mode, 'all');

    const hostEl = doc.body.children[0];
    assert.ok(hostEl.shadowRoot);
    const wrap = hostEl.shadowRoot.children[1];
    const popover = wrap.children[0];
    const modesBar = popover.children[1];
    const pill = wrap.children[1];
    const collapseBtn = pill.children[3];

    // Click pill to open popover, then click collapse to minimize, then click pill to uncollapse
    pill.click();
    assert.equal(popover.style.display, 'block');
    collapseBtn.click();
    assert.equal(popover.style.display, 'none');
    pill.click();
    collapseBtn.click();
    collapseBtn.click();

    // Click mode buttons (all, disabled, localhost) + failure branch
    modesBar.children[2].click(); // disabled
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(bridgeApi.getConfig().mode, 'disabled');

    modesBar.children[0].click(); // localhost
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(bridgeApi.getConfig().mode, 'localhost');

    failUpdate = true;
    modesBar.children[1].click(); // triggers setMode().catch(...)
    await new Promise((r) => setTimeout(r, 5));
    failUpdate = false;

    // Trigger proxied requests (long URL > 48 chars + failing request) to render HUD rows & truncateUrl
    await win.fetch('http://localhost:3000/very/long/path/that/exceeds/forty-eight/characters/total');
    await assert.rejects(() => win.fetch('http://localhost:3000/fail'));

    // Toggle HUD visibility with Alt+Shift+P
    for (const fn of winListeners.get('keydown') || []) {
      fn({ altKey: true, shiftKey: true, key: 'P' });
    }
    assert.equal(hostEl.style.display, 'none');

    // Make renderHud throw during recordRequest and updateConfig (before & after IPC)
    doc.setThrowOnCreate(true);
    await win.fetch('http://localhost:3000/hud-throw');
    await bridgeApi.updateConfig({ defaultTimeoutMs: 20000 });
    doc.setThrowOnCreate(false);

    // Make removeChild throw during uninstall() -> caught safely
    doc.setThrowOnRemove(true);
    bridgeApi.uninstall();
    doc.setThrowOnRemove(false);

    // Trigger retained pill click handler after uninstall (hostEl is now null)
    pill.click();
  });

  it('covers DOMContentLoaded mounting, missing document/top errors, and syncInitialConfig failure/HUD throw', async () => {
    // 1. Cross-origin iframe where accessing globalObj.top throws
    const crossOriginWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      document: createRichMockDoc(),
      get top() {
        throw new Error('Blocked a frame with origin');
      },
    };
    const bCross = createPostmanBridge(crossOriginWin, { enableHud: true });
    bCross.uninstall();

    // 2. Missing document
    const noDocWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
    };
    noDocWin.top = noDocWin;
    const bNoDoc = createPostmanBridge(noDocWin, { enableHud: true });
    bNoDoc.uninstall();

    // 3. doc.body is null and doc.documentElement is null on DOMContentLoaded, then uninstalled
    const emptyDoc = createRichMockDoc({ hasBody: false, hasDocEl: false });
    const deferWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      document: emptyDoc,
      __TAURI_INTERNALS__: {
        invoke: async () => {
          throw new Error('not ready');
        },
      },
    };
    deferWin.top = deferWin;
    const bDefer = createPostmanBridge(deferWin, {
      enableHud: true,
      syncInitialConfig: true,
    });
    // Fires DOMContentLoaded when both body & documentElement are null
    emptyDoc.emit('DOMContentLoaded');
    // Uninstall then fire DOMContentLoaded again -> hits `if (state.uninstalled || hostEl)`
    bDefer.uninstall();
    emptyDoc.emit('DOMContentLoaded');
    await new Promise((r) => setTimeout(r, 10));

    // 4. syncInitialConfig succeeds while renderHud throws
    const throwDoc = createRichMockDoc({ hasBody: true, hasShadow: false });
    const syncThrowWin = {
      fetch: async () => new Response(''),
      XMLHttpRequest: createMockNativeXhrClass([]),
      document: throwDoc,
      __TAURI_INTERNALS__: {
        invoke: async () => {
          throwDoc.setThrowOnCreate(true);
          return { mode: 'all' };
        },
      },
    };
    syncThrowWin.top = syncThrowWin;
    const bSync = createPostmanBridge(syncThrowWin, {
      enableHud: true,
      syncInitialConfig: true,
    });
    await new Promise((r) => setTimeout(r, 10));
    throwDoc.setThrowOnCreate(false);
    bSync.uninstall();
  });
});
