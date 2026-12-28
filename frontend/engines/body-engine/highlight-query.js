import { RAW_CONTENT_TYPES, createEmptyBodyState, uint8ArrayToBase64, stringToUtf8Bytes, concatUint8Arrays, detectRawFormatFromHeaders, looksLikeJson, normalizeKvRows } from "./constants.js";

/**
 * Parse a Postman V3 or V2.1 request body object into our normalized bodyState.
 */
function parsePostmanBody(body, headers) {
  const state = createEmptyBodyState();
  if (!body) return state;

  if (typeof body === "string") {
    if (!body.trim()) return state;
    state.mode = "raw";
    state.raw = body;
    state.rawFormat =
      detectRawFormatFromHeaders(headers) ||
      (looksLikeJson(body) ? "json" : "text");
    return state;
  }

  const rawMode = String(body.mode ?? body.type ?? "").toLowerCase();

  if (rawMode === "none" || rawMode === "") {
    // Check if it still has content/raw/formdata/urlencoded/graphql
    if (typeof body.raw === "string" && body.raw.length > 0) {
      state.mode = "raw";
      state.raw = body.raw;
      state.rawFormat =
        String(body.options?.raw?.language || "").toLowerCase() ||
        detectRawFormatFromHeaders(headers) ||
        (looksLikeJson(body.raw) ? "json" : "text");
      return state;
    }
    if (typeof body.content === "string" && body.content.length > 0) {
      state.mode = "raw";
      state.raw = body.content;
      state.rawFormat =
        detectRawFormatFromHeaders(headers) ||
        (looksLikeJson(body.content) ? "json" : "text");
      return state;
    }
    return state;
  }

  if (rawMode === "formdata" || rawMode === "form-data") {
    state.mode = "form-data";
    const rows = Array.isArray(body.formdata)
      ? body.formdata
      : Array.isArray(body.content)
      ? body.content
      : [];
    state.formData = normalizeKvRows(rows, true);
    return state;
  }

  if (rawMode === "urlencoded" || rawMode === "x-www-form-urlencoded") {
    state.mode = "x-www-form-urlencoded";
    const rows = Array.isArray(body.urlencoded)
      ? body.urlencoded
      : Array.isArray(body.content)
      ? body.content
      : [];
    state.urlencoded = normalizeKvRows(rows, false);
    return state;
  }

  if (rawMode === "file" || rawMode === "binary") {
    state.mode = "binary";
    return state;
  }

  if (rawMode === "graphql") {
    state.mode = "graphql";
    const gql = body.graphql || body.content || {};
    state.graphql = {
      query: String(gql.query ?? ""),
      variables:
        typeof gql.variables === "string"
          ? gql.variables
          : gql.variables
          ? JSON.stringify(gql.variables, null, 2)
          : "",
    };
    return state;
  }

  // Raw variants: "raw", "json", "text", "xml", "html", "javascript"
  state.mode = "raw";
  const text =
    typeof body.raw === "string"
      ? body.raw
      : typeof body.content === "string"
      ? body.content
      : JSON.stringify(body.content ?? body, null, 2);
  state.raw = text;

  if (RAW_CONTENT_TYPES[rawMode]) {
    state.rawFormat = rawMode;
  } else {
    const lang = String(body.options?.raw?.language || "").toLowerCase();
    state.rawFormat =
      (RAW_CONTENT_TYPES[lang] ? lang : null) ||
      detectRawFormatFromHeaders(headers) ||
      (looksLikeJson(text) ? "json" : "text");
  }
  return state;
}

/**
 * Build the HTTP request body bytes + default Content-Type for any body mode.
 */
function buildRequestBodyPayload(bodyState, envVars, interpolateFn) {
  const interp =
    typeof interpolateFn === "function"
      ? (s) => interpolateFn(String(s ?? ""), envVars || {})
      : (s) => String(s ?? "");

  const mode = bodyState?.mode || "none";

  if (mode === "none") {
    return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
  }

  if (mode === "raw") {
    const text = interp(bodyState.raw || "");
    const fmt = bodyState.rawFormat || "text";
    const ct = RAW_CONTENT_TYPES[fmt] || "text/plain";
    if (!text.length) {
      return { hasBody: false, bodyBase64: null, defaultContentType: ct, textPreview: "" };
    }
    return {
      hasBody: true,
      bodyBase64: uint8ArrayToBase64(stringToUtf8Bytes(text)),
      defaultContentType: ct,
      textPreview: text,
    };
  }

  if (mode === "x-www-form-urlencoded") {
    const params = new URLSearchParams();
    for (const row of bodyState.urlencoded || []) {
      if (!row || row.enabled === false) continue;
      const k = interp(row.key || "");
      if (!k) continue;
      params.append(k, interp(row.value || ""));
    }
    const encoded = params.toString();
    return {
      hasBody: encoded.length > 0,
      bodyBase64: encoded.length > 0 ? uint8ArrayToBase64(stringToUtf8Bytes(encoded)) : null,
      defaultContentType: "application/x-www-form-urlencoded",
      textPreview: encoded,
    };
  }

  if (mode === "form-data") {
    const boundary = `----PostmanLightweightBoundary${Date.now().toString(16)}`;
    const parts = [];
    let fieldCount = 0;

    for (const row of bodyState.formData || []) {
      if (!row || row.enabled === false) continue;
      const k = interp(row.key || "");
      if (!k) continue;
      fieldCount++;

      const safeName = k.replace(/"/g, '\\"');
      if (row.type === "file" && row.file && row.file.bytes) {
        const safeFile = String(row.file.name || "file").replace(/"/g, '\\"');
        const mime = row.file.type || "application/octet-stream";
        parts.push(
          stringToUtf8Bytes(
            `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"; filename="${safeFile}"\r\nContent-Type: ${mime}\r\n\r\n`
          )
        );
        parts.push(row.file.bytes);
        parts.push(stringToUtf8Bytes("\r\n"));
      } else {
        const val = interp(row.value || "");
        parts.push(
          stringToUtf8Bytes(
            `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n${val}\r\n`
          )
        );
      }
    }

    if (fieldCount === 0) {
      return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
    }

    parts.push(stringToUtf8Bytes(`--${boundary}--\r\n`));
    const fullBytes = concatUint8Arrays(parts);
    return {
      hasBody: true,
      bodyBase64: uint8ArrayToBase64(fullBytes),
      defaultContentType: `multipart/form-data; boundary=${boundary}`,
      textPreview: `[multipart/form-data: ${fieldCount} field(s), ${fullBytes.length} bytes]`,
    };
  }

  if (mode === "binary") {
    const bin = bodyState.binary;
    if (!bin || !bin.bytes || !bin.bytes.length) {
      return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
    }
    return {
      hasBody: true,
      bodyBase64: uint8ArrayToBase64(bin.bytes),
      defaultContentType: bin.type || "application/octet-stream",
      textPreview: `[binary: ${bin.name || "file"}, ${bin.bytes.length} bytes]`,
    };
  }

  if (mode === "graphql") {
    const query = interp(bodyState.graphql?.query || "");
    const varsText = interp(bodyState.graphql?.variables || "").trim();
    let variables = undefined;
    if (varsText) {
      try {
        variables = JSON.parse(varsText);
      } catch (_) {
        // Send raw string if user has invalid JSON variables
        variables = varsText;
      }
    }
    const payload = JSON.stringify(
      variables !== undefined ? { query, variables } : { query }
    );
    return {
      hasBody: true,
      bodyBase64: uint8ArrayToBase64(stringToUtf8Bytes(payload)),
      defaultContentType: "application/json",
      textPreview: payload,
    };
  }

  return { hasBody: false, bodyBase64: null, defaultContentType: null, textPreview: "" };
}

export { parsePostmanBody, buildRequestBodyPayload };
