import { encodeUtf8, decodeUtf8, uint8ArrayToBase64, base64ToUint8Array } from "./encoding.js";
import { resolveRequestUrl, shouldProxyUrl } from "./matcher.js";
import { hasHeader } from "./headers.js";
import { serializeBodyToBase64 } from "./body-serializer.js";

export function defineXhrMethods(BridgeXMLHttpRequest, ctx) {
  var globalObj = ctx.globalObj;
  var state = ctx.state;
  var getLocationHref = ctx.getLocationHref;
  var getInvoke = ctx.getInvoke;
  var createInvalidStateError = ctx.createInvalidStateError;
  var recordRequest = ctx.recordRequest;

  BridgeXMLHttpRequest.prototype.open = function (
    method,
    url,
    asyncFlag,
    user,
    password
  ) {
    this._clearTimeout();
    var baseHref = getLocationHref();
    var resolvedUrl = resolveRequestUrl(url, baseHref);
    var invoke = getInvoke();

    if (
      invoke &&
      resolvedUrl &&
      shouldProxyUrl(resolvedUrl, state.config, baseHref)
    ) {
      this._proxied = true;
      this._method = String(method || 'GET').toUpperCase();
      this._url = resolvedUrl;
      this._async = asyncFlag === undefined ? true : Boolean(asyncFlag);
      this._status = 0;
      this._statusText = '';
      this._responseURL = '';
      this._responseHeaders = [];
      this._responseBytes = new Uint8Array(0);
      this._requestHeaders = [];
      this._hasBasicAuthFromOpen = false;
      this._inFlight = false;
      this._aborted = false;
      this._timedOut = false;

      if (user !== undefined && user !== null && String(user) !== '') {
        var creds =
          String(user) +
          ':' +
          (password !== undefined && password !== null
            ? String(password)
            : '');
        this._requestHeaders.push([
          'Authorization',
          'Basic ' + uint8ArrayToBase64(encodeUtf8(creds)),
        ]);
        this._hasBasicAuthFromOpen = true;
      }

      this._readyState = 1; // OPENED
      this._dispatchProxiedEvent('readystatechange');
      return;
    }

    this._proxied = false;
    if (!this._native) {
      throw new Error('Native XMLHttpRequest is not available');
    }

    try {
      this._native.responseType = this._responseType;
      this._native.timeout = this._timeout;
      this._native.withCredentials = this._withCredentials;
    } catch (_) {
      // Ignore if native XHR disallows setting before open()
    }

    if (arguments.length <= 2) {
      this._native.open(method, url);
    } else if (arguments.length === 3) {
      this._native.open(method, url, asyncFlag);
    } else if (arguments.length === 4) {
      this._native.open(method, url, asyncFlag, user);
    } else {
      this._native.open(method, url, asyncFlag, user, password);
    }
  };

  BridgeXMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (!this._proxied) {
      if (!this._native) {
        throw new Error('Native XMLHttpRequest is not available');
      }
      return this._native.setRequestHeader(name, value);
    }

    if (this._readyState !== 1 || this._inFlight) {
      throw createInvalidStateError(
        "Failed to execute 'setRequestHeader' on 'XMLHttpRequest': The object's state must be OPENED."
      );
    }

    var headerName = String(name);
    var headerVal = String(value);

    // If open() synthesized a Basic Authorization header and caller now sets
    // an explicit Authorization header, replace the synthesized one.
    if (
      this._hasBasicAuthFromOpen &&
      headerName.toLowerCase() === 'authorization'
    ) {
      this._requestHeaders = this._requestHeaders.filter(function (pair) {
        return pair[0].toLowerCase() !== 'authorization';
      });
      this._hasBasicAuthFromOpen = false;
    }

    this._requestHeaders.push([headerName, headerVal]);
  };

  BridgeXMLHttpRequest.prototype.overrideMimeType = function (mime) {
    this._overrideMimeType = String(mime);
    if (!this._proxied && this._native && this._native.overrideMimeType) {
      this._native.overrideMimeType(mime);
    }
  };

  BridgeXMLHttpRequest.prototype.getResponseHeader = function (name) {
    if (!this._proxied && this._native) {
      return this._native.getResponseHeader(name);
    }
    if (this._readyState < 2 || !name) {
      return null;
    }
    var target = String(name).toLowerCase();
    var matches = [];
    for (var i = 0; i < this._responseHeaders.length; i++) {
      var pair = this._responseHeaders[i];
      if (pair[0].toLowerCase() === target) {
        matches.push(pair[1]);
      }
    }
    return matches.length > 0 ? matches.join(', ') : null;
  };

  BridgeXMLHttpRequest.prototype.getAllResponseHeaders = function () {
    if (!this._proxied && this._native) {
      return this._native.getAllResponseHeaders();
    }
    if (this._readyState < 2 || this._responseHeaders.length === 0) {
      return '';
    }
    var lines = [];
    for (var i = 0; i < this._responseHeaders.length; i++) {
      var pair = this._responseHeaders[i];
      lines.push(pair[0].toLowerCase() + ': ' + pair[1] + '\r\n');
    }
    return lines.join('');
  };

  BridgeXMLHttpRequest.prototype.abort = function () {
    if (!this._proxied) {
      if (this._native) {
        this._native.abort();
      }
      return;
    }

    this._clearTimeout();
    var wasInFlight = this._inFlight;
    this._aborted = true;
    this._inFlight = false;
    this._status = 0;
    this._statusText = '';
    this._responseHeaders = [];
    this._responseBytes = new Uint8Array(0);

    if (wasInFlight) {
      this._readyState = 4;
      this._dispatchProxiedEvent('readystatechange');
      this._dispatchProxiedEvent('abort');
      this._dispatchProxiedEvent('loadend');
    }
    this._readyState = 0;
  };

  BridgeXMLHttpRequest.prototype.send = function (body) {
    if (!this._proxied) {
      if (!this._native) {
        throw new Error('Native XMLHttpRequest is not available');
      }
      return this._native.send(body);
    }

    if (this._readyState !== 1 || this._inFlight) {
      throw createInvalidStateError(
        "Failed to execute 'send' on 'XMLHttpRequest': The object's state must be OPENED."
      );
    }

    var self = this;
    var invoke = getInvoke();
    var startedAt = Date.now();
    this._inFlight = true;
    this._aborted = false;
    this._timedOut = false;

    this._dispatchProxiedEvent('loadstart');

    if (this._timeout > 0) {
      this._timeoutHandle = setTimeout(function () {
        if (!self._inFlight || self._aborted) return;
        self._timedOut = true;
        self._inFlight = false;
        self._timeoutHandle = null;
        self._status = 0;
        self._statusText = '';
        self._readyState = 4;
        recordRequest({
          method: self._method,
          url: self._url,
          status: 0,
          durationMs: Date.now() - startedAt,
          ok: false,
          error: 'Timeout',
        });
        self._dispatchProxiedEvent('readystatechange');
        self._dispatchProxiedEvent('timeout');
        self._dispatchProxiedEvent('loadend');
      }, this._timeout);
    }

    var headersCopy = this._requestHeaders.map(function (pair) {
      return [pair[0], pair[1]];
    });
    var requestMethod = this._method;
    var requestUrl = this._url;
    var effectiveTimeoutMs =
      this._timeout > 0
        ? this._timeout
        : typeof state.config.defaultTimeoutMs === 'number'
          ? state.config.defaultTimeoutMs
          : null;

    serializeBodyToBase64(body)
      .then(function (serialized) {
        if (self._aborted || self._timedOut) {
          return null;
        }
        if (
          serialized.contentType &&
          !hasHeader(headersCopy, 'content-type')
        ) {
          headersCopy.push(['Content-Type', serialized.contentType]);
        }
        if (!invoke) {
          throw new Error('Tauri IPC invoke is unavailable');
        }
        return invoke('proxy_request', {
          request: {
            url: requestUrl,
            method: requestMethod,
            headers: headersCopy,
            bodyBase64: serialized.bodyBase64,
            timeoutMs: effectiveTimeoutMs,
            followRedirects: true,
          },
        });
      })
      .then(function (proxyRes) {
        self._clearTimeout();
        if (!proxyRes || self._aborted || self._timedOut) {
          return;
        }

        self._status =
          typeof proxyRes.status === 'number' ? proxyRes.status : 200;
        self._statusText =
          typeof proxyRes.statusText === 'string' ? proxyRes.statusText : '';
        self._responseURL = proxyRes.url || requestUrl;
        self._responseHeaders = Array.isArray(proxyRes.headers)
          ? proxyRes.headers.map(function (pair) {
              return [String(pair[0]), String(pair[1])];
            })
          : [];
        self._responseBytes = base64ToUint8Array(proxyRes.bodyBase64 || '');

        recordRequest({
          method: requestMethod,
          url: self._responseURL,
          status: self._status,
          durationMs:
            typeof proxyRes.durationMs === 'number'
              ? proxyRes.durationMs
              : Date.now() - startedAt,
          ok: self._status >= 200 && self._status < 400,
          error: null,
        });

        self._readyState = 2; // HEADERS_RECEIVED
        self._dispatchProxiedEvent('readystatechange');
        if (self._aborted || self._timedOut) return;

        self._readyState = 3; // LOADING
        self._dispatchProxiedEvent('readystatechange');
        self._dispatchProxiedEvent('progress');
        if (self._aborted || self._timedOut) return;

        self._inFlight = false;
        self._readyState = 4; // DONE
        self._dispatchProxiedEvent('readystatechange');
        self._dispatchProxiedEvent('load');
        self._dispatchProxiedEvent('loadend');
      })
      .catch(function (err) {
        self._clearTimeout();
        if (self._aborted || self._timedOut) {
          return;
        }
        var errMsg =
          typeof err === 'string'
            ? err
            : err && err.message
              ? err.message
              : String(err);

        recordRequest({
          method: requestMethod,
          url: requestUrl,
          status: 0,
          durationMs: Date.now() - startedAt,
          ok: false,
          error: errMsg,
        });

        self._inFlight = false;
        self._status = 0;
        self._statusText = '';
        self._readyState = 4; // DONE
        self._dispatchProxiedEvent('readystatechange');
        self._dispatchProxiedEvent('error');
        self._dispatchProxiedEvent('loadend');
      });
  };

}
