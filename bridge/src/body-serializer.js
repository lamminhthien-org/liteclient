import { encodeUtf8, uint8ArrayToBase64, concatUint8Arrays } from "./encoding.js";

function escapeMultipartParam(value) {
  return String(value)
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/"/g, '%22');
}

function generateMultipartBoundary() {
  var hex = '';
  for (var i = 0; i < 16; i++) {
    hex += Math.floor(Math.random() * 16).toString(16);
  }
  return '----PostmanLightweightBoundary' + hex;
}

function isFormDataLike(body) {
  if (!body || typeof body !== 'object') {
    return false;
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return true;
  }
  return (
    Object.prototype.toString.call(body) === '[object FormData]' &&
    typeof body.entries === 'function'
  );
}

function isUrlSearchParamsLike(body) {
  if (!body || typeof body !== 'object') {
    return false;
  }
  if (
    typeof URLSearchParams !== 'undefined' &&
    body instanceof URLSearchParams
  ) {
    return true;
  }
  return Object.prototype.toString.call(body) === '[object URLSearchParams]';
}

function isBlobLike(body) {
  if (!body || typeof body !== 'object') {
    return false;
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return true;
  }
  return (
    typeof body.arrayBuffer === 'function' &&
    typeof body.size === 'number' &&
    typeof body.type === 'string'
  );
}

function isReadableStreamLike(body) {
  if (!body || typeof body !== 'object') {
    return false;
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    return true;
  }
  return typeof body.getReader === 'function';
}

/**
 * Serialize any Fetch/XHR body into `{ bodyBase64, contentType }`.
 * Always returns a Promise.
 */
async function serializeBodyToBase64(body) {
  if (body === null || body === undefined) {
    return { bodyBase64: null, contentType: null };
  }

  if (typeof body === 'string') {
    return {
      bodyBase64: uint8ArrayToBase64(encodeUtf8(body)),
      contentType: null,
    };
  }

  if (isUrlSearchParamsLike(body)) {
    return {
      bodyBase64: uint8ArrayToBase64(encodeUtf8(body.toString())),
      contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
    };
  }

  if (
    body instanceof ArrayBuffer ||
    Object.prototype.toString.call(body) === '[object ArrayBuffer]'
  ) {
    return {
      bodyBase64: uint8ArrayToBase64(new Uint8Array(body)),
      contentType: null,
    };
  }

  if (ArrayBuffer.isView(body)) {
    return {
      bodyBase64: uint8ArrayToBase64(
        new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
      ),
      contentType: null,
    };
  }

  if (isFormDataLike(body)) {
    var boundary = generateMultipartBoundary();
    var chunks = [];
    var crlf = encodeUtf8('\r\n');
    var iter = body.entries();
    var step = iter.next();
    while (!step.done) {
      var fieldName = escapeMultipartParam(step.value[0]);
      var fieldVal = step.value[1];

      if (isBlobLike(fieldVal)) {
        var filename = escapeMultipartParam(
          typeof fieldVal.name === 'string' ? fieldVal.name : 'blob'
        );
        var partType = fieldVal.type || 'application/octet-stream';
        var fileHeader =
          '--' +
          boundary +
          '\r\n' +
          'Content-Disposition: form-data; name="' +
          fieldName +
          '"; filename="' +
          filename +
          '"\r\n' +
          'Content-Type: ' +
          partType +
          '\r\n\r\n';
        chunks.push(encodeUtf8(fileHeader));
        var fileBuf = await fieldVal.arrayBuffer();
        chunks.push(new Uint8Array(fileBuf));
        chunks.push(crlf);
      } else {
        var fieldHeader =
          '--' +
          boundary +
          '\r\n' +
          'Content-Disposition: form-data; name="' +
          fieldName +
          '"\r\n\r\n';
        chunks.push(encodeUtf8(fieldHeader));
        chunks.push(encodeUtf8(String(fieldVal)));
        chunks.push(crlf);
      }
      step = iter.next();
    }
    chunks.push(encodeUtf8('--' + boundary + '--\r\n'));

    return {
      bodyBase64: uint8ArrayToBase64(concatUint8Arrays(chunks)),
      contentType: 'multipart/form-data; boundary=' + boundary,
    };
  }

  if (isBlobLike(body)) {
    var blobBuf = await body.arrayBuffer();
    return {
      bodyBase64: uint8ArrayToBase64(new Uint8Array(blobBuf)),
      contentType: body.type || null,
    };
  }

  if (isReadableStreamLike(body)) {
    var reader = body.getReader();
    var streamChunks = [];
    try {
      while (true) {
        var readResult = await reader.read();
        if (readResult.done) break;
        var chunk = readResult.value;
        if (chunk instanceof Uint8Array) {
          streamChunks.push(chunk);
        } else if (ArrayBuffer.isView(chunk)) {
          streamChunks.push(
            new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          );
        } else if (chunk instanceof ArrayBuffer) {
          streamChunks.push(new Uint8Array(chunk));
        } else if (typeof chunk === 'string') {
          streamChunks.push(encodeUtf8(chunk));
        }
      }
    } finally {
      if (typeof reader.releaseLock === 'function') {
        reader.releaseLock();
      }
    }
    return {
      bodyBase64: uint8ArrayToBase64(concatUint8Arrays(streamChunks)),
      contentType: null,
    };
  }

  return {
    bodyBase64: uint8ArrayToBase64(encodeUtf8(String(body))),
    contentType: null,
  };
}

export {
  escapeMultipartParam,
  generateMultipartBoundary,
  isFormDataLike,
  isUrlSearchParamsLike,
  isBlobLike,
  isReadableStreamLike,
  serializeBodyToBase64,
};
