import { decodeUtf8 } from "./encoding.js";

export function defineXhrProperties(BridgeXMLHttpRequest, ctx, XHR_EVENT_NAMES) {
  var globalObj = ctx.globalObj;
  var createInvalidStateError = ctx.createInvalidStateError;

  // Define on* event handler properties
  XHR_EVENT_NAMES.forEach(function (evtName) {
    var prop = 'on' + evtName;
    Object.defineProperty(BridgeXMLHttpRequest.prototype, prop, {
      configurable: true,
      enumerable: true,
      get: function () {
        return this._handlers[prop] || null;
      },
      set: function (fn) {
        var handler = typeof fn === 'function' ? fn : null;
        this._handlers[prop] = handler;
        if (this._native) {
          var self = this;
          this._native[prop] = handler
            ? function (evt) {
                if (self._proxied) return;
                handler.call(self, evt);
              }
            : null;
        }
      },
    });
  });

  Object.defineProperties(BridgeXMLHttpRequest.prototype, {
    readyState: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.readyState;
        }
        return this._readyState;
      },
    },
    status: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.status;
        }
        return this._status;
      },
    },
    statusText: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.statusText;
        }
        return this._statusText;
      },
    },
    responseURL: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.responseURL;
        }
        return this._responseURL;
      },
    },
    responseText: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.responseText;
        }
        if (this._responseType !== '' && this._responseType !== 'text') {
          throw createInvalidStateError(
            "Failed to read the 'responseText' property from 'XMLHttpRequest': The value is only accessible if the object's 'responseType' is '' or 'text'."
          );
        }
        if (this._readyState < 3) {
          return '';
        }
        return decodeUtf8(this._responseBytes);
      },
    },
    response: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.response;
        }
        var type = this._responseType;
        if (type === '' || type === 'text') {
          return this._readyState < 3 ? '' : decodeUtf8(this._responseBytes);
        }
        if (this._readyState !== 4) {
          return null;
        }
        if (type === 'arraybuffer') {
          return this._responseBytes.buffer.slice(
            this._responseBytes.byteOffset,
            this._responseBytes.byteOffset + this._responseBytes.byteLength
          );
        }
        if (type === 'json') {
          try {
            return JSON.parse(decodeUtf8(this._responseBytes));
          } catch (_) {
            return null;
          }
        }
        if (type === 'blob') {
          var BlobCtor =
            globalObj.Blob || (typeof Blob !== 'undefined' ? Blob : null);
          if (!BlobCtor) {
            return null;
          }
          var mime =
            this._overrideMimeType ||
            this.getResponseHeader('content-type') ||
            '';
          return new BlobCtor([this._responseBytes], { type: mime });
        }
        return null;
      },
    },
    responseType: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.responseType;
        }
        return this._responseType;
      },
      set: function (val) {
        this._responseType = String(val || '');
        if (this._native && !this._proxied) {
          try {
            this._native.responseType = this._responseType;
          } catch (_) {
            // Ignore if native XHR rejects setting responseType in current state
          }
        }
      },
    },
    timeout: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.timeout;
        }
        return this._timeout;
      },
      set: function (val) {
        var num = Number(val) || 0;
        this._timeout = num >= 0 ? num : 0;
        if (this._native && !this._proxied) {
          try {
            this._native.timeout = this._timeout;
          } catch (_) {
            // Ignore sync XHR timeout restriction in native XHR
          }
        }
      },
    },
    withCredentials: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native) {
          return this._native.withCredentials;
        }
        return this._withCredentials;
      },
      set: function (val) {
        this._withCredentials = Boolean(val);
        if (this._native && !this._proxied) {
          try {
            this._native.withCredentials = this._withCredentials;
          } catch (_) {
            // Ignore
          }
        }
      },
    },
    upload: {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!this._proxied && this._native && this._native.upload) {
          return this._native.upload;
        }
        return this._uploadStub;
      },
    },
  });

}
