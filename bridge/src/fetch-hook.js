import { NULL_BODY_STATUSES } from "./constants.js";
import { base64ToUint8Array, uint8ArrayToBase64 } from "./encoding.js";
import { resolveRequestUrl, shouldProxyUrl } from "./matcher.js";
import { normalizeHeaders, hasHeader, combineHeaders } from "./headers.js";
import { serializeBodyToBase64 } from "./body-serializer.js";

export function createFetchHook(ctx) {
  var globalObj = ctx.globalObj;
  var state = ctx.state;
  var originalFetch = ctx.originalFetch;
  var getLocationHref = ctx.getLocationHref;
  var getInvoke = ctx.getInvoke;
  var createAbortError = ctx.createAbortError;
  var recordRequest = ctx.recordRequest;
  var isRequestLike = ctx.isRequestLike;

  // -------------------------------------------------------------------------
  // Fetch Hook
  // -------------------------------------------------------------------------

  function buildFetchResponse(proxyRes, fallbackUrl) {
    var ResponseCtor =
      globalObj.Response ||
      (typeof Response !== 'undefined' ? Response : null);
    var HeadersCtor =
      globalObj.Headers || (typeof Headers !== 'undefined' ? Headers : null);

    var headersObj = HeadersCtor ? new HeadersCtor() : {};
    var rawHeaders = Array.isArray(proxyRes.headers) ? proxyRes.headers : [];
    var setCookieValues = [];
    for (var i = 0; i < rawHeaders.length; i++) {
      var pair = rawHeaders[i];
      if (!Array.isArray(pair) || pair.length < 2) continue;
      var hName = String(pair[0]);
      var hVal = String(pair[1]);
      if (hName.toLowerCase() === 'set-cookie') {
        setCookieValues.push(hVal);
      }
      if (HeadersCtor && typeof headersObj.append === 'function') {
        try {
          headersObj.append(hName, hVal);
        } catch (_) {
          // Skip invalid header names/values rejected by Fetch Headers
        }
      }
    }

    var status = typeof proxyRes.status === 'number' ? proxyRes.status : 200;
    var statusText =
      typeof proxyRes.statusText === 'string' ? proxyRes.statusText : '';
    var bodyBytes = base64ToUint8Array(proxyRes.bodyBase64 || '');
    var bodyInit = NULL_BODY_STATUSES[status] ? null : bodyBytes;

    var response = new ResponseCtor(bodyInit, {
      status: status,
      statusText: statusText,
      headers: headersObj,
    });

    // Browsers strip forbidden response headers like Set-Cookie from
    // Response.headers per WHATWG Fetch spec. Expose them if stripped.
    if (
      setCookieValues.length > 0 &&
      response.headers &&
      typeof response.headers.get === 'function' &&
      response.headers.get('set-cookie') === null
    ) {
      var baseHeaders = response.headers;
      var joinedSetCookie = setCookieValues.join(', ');
      var wrappedHeaders = Object.create(HeadersCtor ? HeadersCtor.prototype : Object.prototype);
      wrappedHeaders.get = function (name) {
        if (String(name || '').toLowerCase() === 'set-cookie') {
          return joinedSetCookie;
        }
        return baseHeaders.get(name);
      };
      wrappedHeaders.has = function (name) {
        if (String(name || '').toLowerCase() === 'set-cookie') {
          return true;
        }
        return baseHeaders.has(name);
      };
      wrappedHeaders.getSetCookie = function () {
        return setCookieValues.slice();
      };
      wrappedHeaders.forEach = function (cb, thisArg) {
        baseHeaders.forEach(cb, thisArg);
        for (var s = 0; s < setCookieValues.length; s++) {
          cb.call(thisArg, setCookieValues[s], 'set-cookie', wrappedHeaders);
        }
      };
      wrappedHeaders.entries = function () {
        var list = [];
        baseHeaders.forEach(function (v, k) {
          list.push([k, v]);
        });
        for (var s = 0; s < setCookieValues.length; s++) {
          list.push(['set-cookie', setCookieValues[s]]);
        }
        return list[Symbol.iterator]();
      };
      wrappedHeaders.keys = function () {
        var list = [];
        baseHeaders.forEach(function (_, k) {
          list.push(k);
        });
        for (var s = 0; s < setCookieValues.length; s++) {
          list.push('set-cookie');
        }
        return list[Symbol.iterator]();
      };
      wrappedHeaders.values = function () {
        var list = [];
        baseHeaders.forEach(function (v) {
          list.push(v);
        });
        for (var s = 0; s < setCookieValues.length; s++) {
          list.push(setCookieValues[s]);
        }
        return list[Symbol.iterator]();
      };
      if (typeof Symbol !== 'undefined' && Symbol.iterator) {
        wrappedHeaders[Symbol.iterator] = wrappedHeaders.entries;
      }
      try {
        Object.defineProperty(response, 'headers', {
          value: wrappedHeaders,
          configurable: true,
        });
      } catch (_) {
        // Ignore if runtime forbids redefining headers
      }
    }

    var finalUrl = proxyRes.url || fallbackUrl || '';
    try {
      Object.defineProperty(response, 'url', {
        value: finalUrl,
        configurable: true,
      });
    } catch (_) {
      // Ignore if runtime forbids redefining url
    }

    return response;
  }

  function hookedFetch(input, init) {
    var invoke = getInvoke();
    var reqLike = isRequestLike(input);
    var rawUrl = reqLike
      ? input.url
      : typeof URL !== 'undefined' && input instanceof URL
        ? input.href
        : String(input);
    var baseHref = getLocationHref();
    var resolvedUrl = resolveRequestUrl(rawUrl, baseHref);

    if (
      !invoke ||
      !resolvedUrl ||
      !shouldProxyUrl(resolvedUrl, state.config, baseHref)
    ) {
      if (typeof originalFetch === 'function') {
        return originalFetch.call(globalObj, input, init);
      }
      return Promise.reject(
        new TypeError('Native fetch is not available in this environment')
      );
    }

    var signal = (init && init.signal) || (reqLike ? input.signal : null);
    if (signal && signal.aborted) {
      return Promise.reject(createAbortError());
    }

    return (async function () {
      var startedAt = Date.now();
      var method = String(
        (init && init.method) || (reqLike && input.method) || 'GET'
      ).toUpperCase();

      var baseHeaders = reqLike ? input.headers : null;
      var overrideHeaders =
        init && init.headers !== undefined ? init.headers : null;
      var headers = combineHeaders(baseHeaders, overrideHeaders);

      var bodyBase64 = null;
      var autoContentType = null;

      if (init && init.body !== undefined) {
        var serialized = await serializeBodyToBase64(init.body);
        bodyBase64 = serialized.bodyBase64;
        autoContentType = serialized.contentType;
      } else if (
        reqLike &&
        method !== 'GET' &&
        method !== 'HEAD' &&
        input.body !== null &&
        input.body !== undefined
      ) {
        var reqSource =
          typeof input.clone === 'function' ? input.clone() : input;
        if (typeof reqSource.arrayBuffer === 'function') {
          var reqBuf = await reqSource.arrayBuffer();
          if (reqBuf && reqBuf.byteLength > 0) {
            bodyBase64 = uint8ArrayToBase64(new Uint8Array(reqBuf));
          }
        }
      }

      if (autoContentType && !hasHeader(headers, 'content-type')) {
        headers.push(['Content-Type', autoContentType]);
      }

      if (signal && signal.aborted) {
        throw createAbortError();
      }

      var redirectMode =
        (init && init.redirect) || (reqLike && input.redirect) || 'follow';
      var followRedirects = redirectMode === 'manual' ? false : true;

      var requestPayload = {
        url: resolvedUrl,
        method: method,
        headers: headers,
        bodyBase64: bodyBase64,
        timeoutMs:
          typeof state.config.defaultTimeoutMs === 'number'
            ? state.config.defaultTimeoutMs
            : null,
        followRedirects: followRedirects,
      };

      var abortHandler = null;
      var ipcPromise = Promise.resolve().then(function () {
        return invoke('proxy_request', { request: requestPayload });
      });

      var proxyRes;
      try {
        if (signal && typeof signal.addEventListener === 'function') {
          var abortPromise = new Promise(function (_, reject) {
            abortHandler = function () {
              reject(createAbortError());
            };
            signal.addEventListener('abort', abortHandler, { once: true });
          });
          proxyRes = await Promise.race([ipcPromise, abortPromise]);
        } else {
          proxyRes = await ipcPromise;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          recordRequest({
            method: method,
            url: resolvedUrl,
            status: 0,
            durationMs: Date.now() - startedAt,
            ok: false,
            error: 'Aborted',
          });
          throw err;
        }
        var errMsg =
          typeof err === 'string'
            ? err
            : err && err.message
              ? err.message
              : String(err);
        recordRequest({
          method: method,
          url: resolvedUrl,
          status: 0,
          durationMs: Date.now() - startedAt,
          ok: false,
          error: errMsg,
        });
        throw new TypeError('Failed to fetch: ' + errMsg);
      } finally {
        if (
          signal &&
          abortHandler &&
          typeof signal.removeEventListener === 'function'
        ) {
          signal.removeEventListener('abort', abortHandler);
        }
      }

      recordRequest({
        method: method,
        url: proxyRes.url || resolvedUrl,
        status: proxyRes.status,
        durationMs:
          typeof proxyRes.durationMs === 'number'
            ? proxyRes.durationMs
            : Date.now() - startedAt,
        ok: proxyRes.status >= 200 && proxyRes.status < 400,
        error: null,
      });

      return buildFetchResponse(proxyRes, resolvedUrl);
    })();
  }

  return hookedFetch;
}
