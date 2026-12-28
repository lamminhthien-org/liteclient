import { defineXhrProperties } from "./xhr-props.js";
import { defineXhrMethods } from "./xhr-methods.js";

export function createXhrHook(ctx) {
  var globalObj = ctx.globalObj;
  var OriginalXHR = ctx.OriginalXHR;

  // -------------------------------------------------------------------------
  // XMLHttpRequest Hook
  // -------------------------------------------------------------------------

  var XHR_EVENT_NAMES = [
    'readystatechange',
    'loadstart',
    'progress',
    'abort',
    'error',
    'load',
    'timeout',
    'loadend',
  ];

  function createStubUploadTarget() {
    var listeners = Object.create(null);
    return {
      addEventListener: function (type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      removeEventListener: function (type, fn) {
        if (!listeners[type]) return;
        listeners[type] = listeners[type].filter(function (f) {
          return f !== fn;
        });
      },
      dispatchEvent: function () {
        return true;
      },
    };
  }

  function BridgeXMLHttpRequest() {
    this._native =
      typeof OriginalXHR === 'function' ? new OriginalXHR() : null;
    this._proxied = false;
    this._method = '';
    this._url = '';
    this._async = true;
    this._readyState = 0;
    this._status = 0;
    this._statusText = '';
    this._responseURL = '';
    this._responseHeaders = [];
    this._responseBytes = new Uint8Array(0);
    this._requestHeaders = [];
    this._hasBasicAuthFromOpen = false;
    this._responseType = '';
    this._timeout = 0;
    this._withCredentials = false;
    this._overrideMimeType = null;
    this._inFlight = false;
    this._aborted = false;
    this._timedOut = false;
    this._timeoutHandle = null;
    this._listeners = [];
    this._handlers = Object.create(null);
    this._uploadStub = createStubUploadTarget();
  }

  BridgeXMLHttpRequest.UNSENT = 0;
  BridgeXMLHttpRequest.OPENED = 1;
  BridgeXMLHttpRequest.HEADERS_RECEIVED = 2;
  BridgeXMLHttpRequest.LOADING = 3;
  BridgeXMLHttpRequest.DONE = 4;

  BridgeXMLHttpRequest.prototype.UNSENT = 0;
  BridgeXMLHttpRequest.prototype.OPENED = 1;
  BridgeXMLHttpRequest.prototype.HEADERS_RECEIVED = 2;
  BridgeXMLHttpRequest.prototype.LOADING = 3;
  BridgeXMLHttpRequest.prototype.DONE = 4;

  BridgeXMLHttpRequest.prototype._createEvent = function (type) {
    var evt = {
      type: type,
      target: this,
      currentTarget: this,
      loaded: this._responseBytes ? this._responseBytes.byteLength : 0,
      total: this._responseBytes ? this._responseBytes.byteLength : 0,
      lengthComputable: true,
    };
    return evt;
  };

  BridgeXMLHttpRequest.prototype._dispatchProxiedEvent = function (type) {
    var evt = this._createEvent(type);
    var handler = this._handlers['on' + type];
    if (typeof handler === 'function') {
      try {
        handler.call(this, evt);
      } catch (_) {
        // Match browser behavior: do not prevent subsequent listeners
      }
    }

    var snapshot = this._listeners.slice();
    for (var i = 0; i < snapshot.length; i++) {
      var item = snapshot[i];
      if (item.type !== type) continue;
      if (item.once) {
        this.removeEventListener(item.type, item.listener, item.options);
      }
      try {
        if (typeof item.listener === 'function') {
          item.listener.call(this, evt);
        } else if (
          item.listener &&
          typeof item.listener.handleEvent === 'function'
        ) {
          item.listener.handleEvent(evt);
        }
      } catch (_) {
        // Continue dispatching remaining listeners
      }
    }
  };

  BridgeXMLHttpRequest.prototype._clearTimeout = function () {
    if (this._timeoutHandle !== null) {
      clearTimeout(this._timeoutHandle);
      this._timeoutHandle = null;
    }
  };

  BridgeXMLHttpRequest.prototype.addEventListener = function (
    type,
    listener,
    listenerOptions
  ) {
    if (!listener) return;
    var self = this;
    var once = Boolean(
      listenerOptions &&
        typeof listenerOptions === 'object' &&
        listenerOptions.once
    );
    var nativeWrapper = function (evt) {
      if (self._proxied) return;
      if (typeof listener === 'function') {
        listener.call(self, evt);
      } else if (typeof listener.handleEvent === 'function') {
        listener.handleEvent(evt);
      }
    };

    this._listeners.push({
      type: type,
      listener: listener,
      options: listenerOptions,
      once: once,
      nativeWrapper: nativeWrapper,
    });

    if (this._native && typeof this._native.addEventListener === 'function') {
      this._native.addEventListener(type, nativeWrapper, listenerOptions);
    }
  };

  BridgeXMLHttpRequest.prototype.removeEventListener = function (
    type,
    listener,
    listenerOptions
  ) {
    for (var i = 0; i < this._listeners.length; i++) {
      var item = this._listeners[i];
      if (item.type === type && item.listener === listener) {
        this._listeners.splice(i, 1);
        if (
          this._native &&
          typeof this._native.removeEventListener === 'function'
        ) {
          this._native.removeEventListener(
            type,
            item.nativeWrapper,
            listenerOptions
          );
        }
        break;
      }
    }
  };

  BridgeXMLHttpRequest.prototype.dispatchEvent = function (event) {
    if (!this._proxied && this._native && this._native.dispatchEvent) {
      return this._native.dispatchEvent(event);
    }
    if (event && event.type) {
      this._dispatchProxiedEvent(event.type);
    }
    return true;
  };

  defineXhrProperties(BridgeXMLHttpRequest, ctx, XHR_EVENT_NAMES);
  defineXhrMethods(BridgeXMLHttpRequest, ctx);

  return BridgeXMLHttpRequest;
}
