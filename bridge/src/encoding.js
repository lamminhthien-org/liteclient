import { BASE64_CHARS, BASE64_LOOKUP, utf8Encoder, utf8Decoder } from "./constants.js";

// ---------------------------------------------------------------------------
// Pure Encoding / Decoding Helpers
// ---------------------------------------------------------------------------

function encodeUtf8(str) {
  if (utf8Encoder) {
    return utf8Encoder.encode(str);
  }
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var codePoint = str.charCodeAt(i);
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(++i);
      var cp = 0x10000 + (((codePoint & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes) {
  if (!bytes || bytes.byteLength === 0) {
    return '';
  }
  var view =
    bytes instanceof Uint8Array
      ? bytes
      : new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength);
  if (utf8Decoder) {
    return utf8Decoder.decode(view);
  }
  var out = '';
  for (var i = 0; i < view.length; i++) {
    out += String.fromCharCode(view[i]);
  }
  return out;
}

/**
 * Encode a Uint8Array (or ArrayBuffer / ArrayBufferView) into a Base64 string.
 * Pure JS implementation — handles arbitrarily large binary payloads without
 * call-stack limits or runtime-specific globals.
 */
function uint8ArrayToBase64(input) {
  if (!input) {
    return '';
  }
  var bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    bytes = new Uint8Array(input);
  }

  var len = bytes.length;
  if (len === 0) {
    return '';
  }

  var chunks = [];
  var chunkSize = 12288; // multiple of 3 for clean chunk boundaries
  for (var offset = 0; offset < len; offset += chunkSize) {
    var end = Math.min(offset + chunkSize, len);
    var str = '';
    var i = offset;
    for (; i + 2 < end; i += 3) {
      var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      str +=
        BASE64_CHARS[(n >> 18) & 63] +
        BASE64_CHARS[(n >> 12) & 63] +
        BASE64_CHARS[(n >> 6) & 63] +
        BASE64_CHARS[n & 63];
    }
    var remaining = end - i;
    if (remaining === 1) {
      var n1 = bytes[i];
      str +=
        BASE64_CHARS[(n1 >> 2) & 63] +
        BASE64_CHARS[(n1 << 4) & 63] +
        '==';
    } else if (remaining === 2) {
      var n2 = (bytes[i] << 8) | bytes[i + 1];
      str +=
        BASE64_CHARS[(n2 >> 10) & 63] +
        BASE64_CHARS[(n2 >> 4) & 63] +
        BASE64_CHARS[(n2 << 2) & 63] +
        '=';
    }
    chunks.push(str);
  }
  return chunks.join('');
}

/**
 * Decode a Base64 string into a Uint8Array.
 */
function base64ToUint8Array(base64) {
  if (!base64 || typeof base64 !== 'string') {
    return new Uint8Array(0);
  }
  var cleaned = base64.replace(/[\r\n\s]/g, '');
  if (cleaned.length === 0) {
    return new Uint8Array(0);
  }

  // Remove trailing padding for length calculation
  var pad = 0;
  if (cleaned.endsWith('==')) {
    pad = 2;
  } else if (cleaned.endsWith('=')) {
    pad = 1;
  }

  var effectiveLen = cleaned.length - pad;
  var byteLen = Math.floor((effectiveLen * 3) / 4);
  var out = new Uint8Array(byteLen);

  var outIdx = 0;
  var buffer = 0;
  var bits = 0;
  for (var i = 0; i < effectiveLen; i++) {
    var code = cleaned.charCodeAt(i);
    var val = code < 256 ? BASE64_LOOKUP[code] : -1;
    if (val === -1) {
      continue;
    }
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (outIdx < byteLen) {
        out[outIdx++] = (buffer >> bits) & 0xff;
      }
    }
  }

  return outIdx === byteLen ? out : out.subarray(0, outIdx);
}

function concatUint8Arrays(parts) {
  var total = 0;
  for (var i = 0; i < parts.length; i++) {
    total += parts[i].byteLength;
  }
  var merged = new Uint8Array(total);
  var offset = 0;
  for (var j = 0; j < parts.length; j++) {
    merged.set(parts[j], offset);
    offset += parts[j].byteLength;
  }
  return merged;
}

export {
  encodeUtf8,
  decodeUtf8,
  uint8ArrayToBase64,
  base64ToUint8Array,
  concatUint8Arrays,
};
