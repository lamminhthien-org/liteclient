// ---------------------------------------------------------------------------
// Pure Header & Body Serialization Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize Headers, array of [name, value] tuples, or plain object into
 * `[string, string][]` preserving duplicate header entries.
 */
function normalizeHeaders(headersInput) {
  var result = [];
  if (!headersInput) {
    return result;
  }

  if (Array.isArray(headersInput)) {
    for (var i = 0; i < headersInput.length; i++) {
      var entry = headersInput[i];
      if (Array.isArray(entry) && entry.length >= 2) {
        result.push([String(entry[0]), String(entry[1])]);
      }
    }
    return result;
  }

  // Fetch Headers instance or Headers-like iterable with entries()
  if (
    typeof headersInput.entries === 'function' &&
    typeof headersInput.get === 'function'
  ) {
    var iter = headersInput.entries();
    var step = iter.next();
    while (!step.done) {
      var pair = step.value;
      if (pair && pair.length >= 2) {
        result.push([String(pair[0]), String(pair[1])]);
      }
      step = iter.next();
    }
    return result;
  }

  // Plain object map
  if (typeof headersInput === 'object') {
    var keys = Object.keys(headersInput);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var val = headersInput[key];
      if (val === undefined || val === null) {
        continue;
      }
      if (Array.isArray(val)) {
        for (var v = 0; v < val.length; v++) {
          result.push([String(key), String(val[v])]);
        }
      } else {
        result.push([String(key), String(val)]);
      }
    }
  }

  return result;
}

function hasHeader(headersList, targetName) {
  var lower = targetName.toLowerCase();
  for (var i = 0; i < headersList.length; i++) {
    if (headersList[i][0].toLowerCase() === lower) {
      return true;
    }
  }
  return false;
}

function combineHeaders(baseHeaders, overrideHeaders) {
  var base = normalizeHeaders(baseHeaders);
  if (overrideHeaders === undefined || overrideHeaders === null) {
    return base;
  }
  var override = normalizeHeaders(overrideHeaders);
  var overriddenNames = Object.create(null);
  for (var i = 0; i < override.length; i++) {
    overriddenNames[override[i][0].toLowerCase()] = true;
  }
  var combined = [];
  for (var j = 0; j < base.length; j++) {
    if (!overriddenNames[base[j][0].toLowerCase()]) {
      combined.push(base[j]);
    }
  }
  for (var k = 0; k < override.length; k++) {
    combined.push(override[k]);
  }
  return combined;
}

/**
 * Parse an HTTP raw headers string (CRLF or LF separated) into
 * `[name, value][]`.
 */
function parseRawHeadersString(raw) {
  var result = [];
  if (!raw || typeof raw !== 'string') {
    return result;
  }
  var lines = raw.split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line) {
      continue;
    }
    var colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    var name = line.slice(0, colonIdx).trim();
    var value = line.slice(colonIdx + 1).trim();
    if (name) {
      result.push([name, value]);
    }
  }
  return result;
}

export {
  normalizeHeaders,
  hasHeader,
  combineHeaders,
  parseRawHeadersString,
};
