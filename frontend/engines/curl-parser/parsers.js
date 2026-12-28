import { VALID_METHODS, IGNORED_FLAGS_WITH_VALUE, isCurlCommand, tokenizeShellCommand, decodeBase64Utf8, detectRawFormat, parseFormField, parseUrlEncodedPairs, createEmptyBody } from "./tokenizer.js";

function parseCurlCommand(input) {
  if (!isCurlCommand(input)) {
    return { ok: false, error: "Input is not a cURL command." };
  }

  const tokens = tokenizeShellCommand(input);
  if (!tokens.length || !/^curl(?:\.exe)?$/i.test(tokens[0])) {
    return { ok: false, error: "Could not parse cURL command." };
  }

  let explicitMethod = null;
  let isHead = false;
  let forceGet = false;
  let url = "";
  const headers = [];
  const dataParts = [];
  const urlEncodedParts = [];
  const formFields = [];
  let isJsonFlag = false;
  let auth = null;

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    const next = () => (i + 1 < tokens.length ? tokens[++i] : "");

    if (tok === "--") {
      if (i + 1 < tokens.length && !url) {
        url = tokens[i + 1];
      }
      break;
    }

    if (tok === "-X" || tok === "--request") {
      explicitMethod = next().trim().toUpperCase();
      continue;
    }
    if (tok.startsWith("-X") && tok.length > 2) {
      explicitMethod = tok.slice(2).trim().toUpperCase();
      continue;
    }
    if (tok.startsWith("--request=")) {
      explicitMethod = tok.slice("--request=".length).trim().toUpperCase();
      continue;
    }

    if (tok === "--url") {
      url = next().trim();
      continue;
    }
    if (tok.startsWith("--url=")) {
      url = tok.slice("--url=".length).trim();
      continue;
    }

    if (tok === "-I" || tok === "--head") {
      isHead = true;
      continue;
    }

    if (tok === "-G" || tok === "--get") {
      forceGet = true;
      continue;
    }

    if (tok === "-H" || tok === "--header") {
      const rawH = next();
      const colonIdx = rawH.indexOf(":");
      if (colonIdx > 0) {
        const key = rawH.slice(0, colonIdx).trim();
        const value = rawH.slice(colonIdx + 1).trim();
        headers.push({ key, value, enabled: true });
      }
      continue;
    }
    if (tok.startsWith("--header=")) {
      const rawH = tok.slice("--header=".length);
      const colonIdx = rawH.indexOf(":");
      if (colonIdx > 0) {
        headers.push({
          key: rawH.slice(0, colonIdx).trim(),
          value: rawH.slice(colonIdx + 1).trim(),
          enabled: true,
        });
      }
      continue;
    }

    if (tok === "-A" || tok === "--user-agent") {
      headers.push({ key: "User-Agent", value: next(), enabled: true });
      continue;
    }

    if (tok === "-e" || tok === "--referer") {
      headers.push({ key: "Referer", value: next(), enabled: true });
      continue;
    }

    if (tok === "-b" || tok === "--cookie") {
      headers.push({ key: "Cookie", value: next(), enabled: true });
      continue;
    }

    if (tok === "-u" || tok === "--user") {
      const creds = next();
      const colonIdx = creds.indexOf(":");
      if (colonIdx >= 0) {
        auth = {
          type: "basic",
          config: {
            username: creds.slice(0, colonIdx),
            password: creds.slice(colonIdx + 1),
          },
        };
      } else {
        auth = {
          type: "basic",
          config: { username: creds, password: "" },
        };
      }
      continue;
    }

    if (tok === "--oauth2-bearer") {
      auth = { type: "bearer", config: { token: next() } };
      continue;
    }

    if (tok === "--json") {
      isJsonFlag = true;
      dataParts.push(next());
      continue;
    }
    if (tok.startsWith("--json=")) {
      isJsonFlag = true;
      dataParts.push(tok.slice("--json=".length));
      continue;
    }

    if (
      tok === "-d" ||
      tok === "--data" ||
      tok === "--data-raw" ||
      tok === "--data-binary" ||
      tok === "--data-ascii"
    ) {
      dataParts.push(next());
      continue;
    }
    if (
      tok.startsWith("--data=") ||
      tok.startsWith("--data-raw=") ||
      tok.startsWith("--data-binary=") ||
      tok.startsWith("--data-ascii=")
    ) {
      dataParts.push(tok.slice(tok.indexOf("=") + 1));
      continue;
    }

    if (tok === "--data-urlencode") {
      urlEncodedParts.push(next());
      continue;
    }
    if (tok.startsWith("--data-urlencode=")) {
      urlEncodedParts.push(tok.slice("--data-urlencode=".length));
      continue;
    }

    if (tok === "-F" || tok === "--form") {
      formFields.push(parseFormField(next(), false));
      continue;
    }
    if (tok === "--form-string") {
      formFields.push(parseFormField(next(), true));
      continue;
    }

    if (IGNORED_FLAGS_WITH_VALUE.has(tok)) {
      next();
      continue;
    }

    // Skip other flags (e.g. -L, --location, -k, -s, -v, --compressed, --http2, etc.)
    if (tok.startsWith("-")) {
      continue;
    }

    // Positional argument: treat as URL if not yet set
    if (!url) {
      url = tok.trim();
    }
  }

  if (!url) {
    return { ok: false, error: "No URL found in cURL command." };
  }

  // Add default JSON headers when --json was used
  if (isJsonFlag) {
    const hasContentType = headers.some((h) => h.key.toLowerCase() === "content-type");
    const hasAccept = headers.some((h) => h.key.toLowerCase() === "accept");
    if (!hasContentType) {
      headers.push({ key: "Content-Type", value: "application/json", enabled: true });
    }
    if (!hasAccept) {
      headers.push({ key: "Accept", value: "application/json", enabled: true });
    }
  }

  // Extract Authorization: Bearer / Basic header into auth state if no explicit -u was set
  const finalHeaders = [];
  for (const h of headers) {
    if (!auth && h.key.toLowerCase() === "authorization") {
      const bearerMatch = /^Bearer\s+(.+)$/i.exec(h.value);
      if (bearerMatch) {
        auth = { type: "bearer", config: { token: bearerMatch[1].trim() } };
        continue;
      }
      const basicMatch = /^Basic\s+(.+)$/i.exec(h.value);
      if (basicMatch) {
        const decoded = decodeBase64Utf8(basicMatch[1].trim());
        if (decoded !== null && decoded.includes(":")) {
          const idx = decoded.indexOf(":");
          auth = {
            type: "basic",
            config: {
              username: decoded.slice(0, idx),
              password: decoded.slice(idx + 1),
            },
          };
          continue;
        }
      }
    }
    finalHeaders.push(h);
  }

  const contentTypeHeader = finalHeaders.find(
    (h) => h.key.toLowerCase() === "content-type"
  );
  const contentType = contentTypeHeader ? contentTypeHeader.value : "";

  const hasBodyData =
    dataParts.length > 0 || urlEncodedParts.length > 0 || formFields.length > 0;

  // Determine HTTP method
  let method = explicitMethod;
  if (!method) {
    if (isHead) {
      method = "HEAD";
    } else if (forceGet) {
      method = "GET";
    } else if (hasBodyData) {
      method = "POST";
    } else {
      method = "GET";
    }
  }
  if (!VALID_METHODS.has(method)) {
    method = "GET";
  }

  // Handle -G / --get: append data parts to URL query string instead of body
  const body = createEmptyBody();
  if (forceGet && (dataParts.length > 0 || urlEncodedParts.length > 0)) {
    const allQueryParts = [...dataParts, ...urlEncodedParts].filter(Boolean);
    if (allQueryParts.length > 0) {
      const sep = url.includes("?") ? "&" : "?";
      url = `${url}${sep}${allQueryParts.join("&")}`;
    }
  } else if (formFields.length > 0) {
    body.mode = "form-data";
    body.formData = formFields;
  } else if (
    urlEncodedParts.length > 0 ||
    (dataParts.length > 0 &&
      contentType.toLowerCase().includes("application/x-www-form-urlencoded"))
  ) {
    const combined = [...dataParts, ...urlEncodedParts].join("&");
    const pairs = parseUrlEncodedPairs(combined);
    body.mode = "x-www-form-urlencoded";
    body.urlencoded = pairs.length ? pairs : [{ enabled: true, key: "", value: "" }];
  } else if (dataParts.length > 0) {
    const rawText = dataParts.join("&");
    body.mode = "raw";
    body.raw = rawText;
    body.rawFormat = isJsonFlag ? "json" : detectRawFormat(contentType, rawText);
  }

  return {
    ok: true,
    request: {
      method,
      url,
      headers: finalHeaders,
      auth: auth || { type: "noauth", config: {} },
      body,
    },
  };
}

export { parseCurlCommand };
