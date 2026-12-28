const LANGUAGES = [
  { id: "c-libcurl", label: "C - libcurl", syntax: "c" },
  { id: "csharp-httpclient", label: "C# - HttpClient", syntax: "csharp" },
  { id: "csharp-restsharp", label: "C# - RestSharp", syntax: "csharp" },
  { id: "curl", label: "cURL", syntax: "shell" },
  { id: "dart-dio", label: "Dart - dio", syntax: "dart" },
  { id: "dart-http", label: "Dart - http", syntax: "dart" },
  { id: "go-native", label: "Go - Native", syntax: "go" },
  { id: "http", label: "HTTP", syntax: "http" },
  { id: "java-okhttp", label: "Java - OkHttp", syntax: "java" },
  { id: "java-unirest", label: "Java - Unirest", syntax: "java" },
  { id: "javascript-fetch", label: "JavaScript - Fetch", syntax: "javascript" },
  { id: "javascript-jquery", label: "JavaScript - jQuery", syntax: "javascript" },
  { id: "javascript-xhr", label: "JavaScript - XHR", syntax: "javascript" },
  { id: "nodejs-axios", label: "NodeJs - Axios", syntax: "javascript" },
  { id: "nodejs-native", label: "NodeJs - Native", syntax: "javascript" },
  { id: "php-curl", label: "PHP - cURL", syntax: "php" },
  { id: "php-guzzle", label: "PHP - Guzzle", syntax: "php" },
  { id: "powershell-restmethod", label: "PowerShell - RestMethod", syntax: "powershell" },
  { id: "python-httpclient", label: "Python - http.client", syntax: "python" },
  { id: "python-requests", label: "Python - Requests", syntax: "python" },
  { id: "ruby-nethttp", label: "Ruby - Net::HTTP", syntax: "ruby" },
  { id: "rust-reqwest", label: "Rust - reqwest", syntax: "rust" },
  { id: "shell-httpie", label: "Shell - HTTPie", syntax: "shell" },
  { id: "shell-wget", label: "Shell - Wget", syntax: "shell" },
  { id: "swift-urlsession", label: "Swift - URLSession", syntax: "swift" },
];

const DEFAULT_OPTIONS = {
  followRedirects: true,
  indentCount: 2,
  indentType: "space",
  trimBody: false,
  multiline: true,
};

function getLanguages() {
  return LANGUAGES.slice();
}

function getLanguageById(id) {
  return LANGUAGES.find((l) => l.id === id) || LANGUAGES.find((l) => l.id === "curl");
}

function getIndent(options, level = 1) {
  const unit =
    options.indentType === "tab"
      ? "\t"
      : " ".repeat(Math.max(1, Math.min(8, Number(options.indentCount) || 2)));
  return unit.repeat(level);
}

function normalizeRequest(input, options) {
  const req = input || {};
  const method = String(req.method || "GET").trim().toUpperCase() || "GET";
  const url = String(req.url || "").trim() || "https://example.com";

  // Normalize headers into array of { key, value }
  const headers = [];
  if (Array.isArray(req.headers)) {
    for (const h of req.headers) {
      if (!h || h.enabled === false) continue;
      const key = String(h.key || "").trim();
      if (!key) continue;
      headers.push({ key, value: String(h.value ?? "") });
    }
  } else if (req.headers && typeof req.headers === "object") {
    for (const [k, v] of Object.entries(req.headers)) {
      const key = String(k || "").trim();
      if (!key) continue;
      headers.push({ key, value: String(v ?? "") });
    }
  }

  const canHaveBody = !["GET", "HEAD"].includes(method);
  let bodyMode = req.bodyMode || "none";
  let bodyText = "";
  let formFields = [];
  let urlencodedFields = [];

  if (canHaveBody) {
    if (bodyMode === "formdata" && Array.isArray(req.formFields)) {
      formFields = req.formFields.filter((f) => f && f.enabled !== false && String(f.key || "").trim());
      if (!formFields.length) bodyMode = "none";
    } else if (bodyMode === "urlencoded" && Array.isArray(req.urlencodedFields)) {
      urlencodedFields = req.urlencodedFields.filter(
        (f) => f && f.enabled !== false && String(f.key || "").trim()
      );
      if (urlencodedFields.length) {
        bodyText = urlencodedFields
          .map((f) => `${encodeURIComponent(f.key)}=${encodeURIComponent(f.value ?? "")}`)
          .join("&");
      } else {
        bodyMode = "none";
      }
    } else if (typeof req.body === "string" && req.body.length > 0) {
      bodyText = options.trimBody ? req.body.trim() : req.body;
      if (bodyMode === "none") bodyMode = "raw";
    } else {
      bodyMode = "none";
    }
  } else {
    bodyMode = "none";
  }

  return {
    method,
    url,
    headers,
    bodyMode,
    bodyText,
    formFields,
    urlencodedFields,
    hasBody: bodyMode !== "none" && (bodyText.length > 0 || formFields.length > 0),
  };
}

function escapeSingleQuote(str) {
  return String(str).replace(/'/g, "'\\''");
}

function escapeDoubleQuote(str) {
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

function escapeBacktick(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

function parseUrlParts(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return {
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port,
      host: u.host,
      path: (u.pathname || "/") + (u.search || ""),
    };
  } catch {
    const m = String(rawUrl).match(/^(https?:)\/\/([^/?#]+)(\/[^#]*)?/i);
    if (m) {
      const host = m[2];
      const [hostname, port = ""] = host.split(":");
      return {
        protocol: m[1],
        hostname,
        port,
        host,
        path: m[3] || "/",
      };
    }
    return {
      protocol: "https:",
      hostname: rawUrl,
      port: "",
      host: rawUrl,
      path: "/",
    };
  }
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return headers.some((h) => h.key.toLowerCase() === lower);
}

function isJsonBody(req) {
  const ct = req.headers.find((h) => h.key.toLowerCase() === "content-type");
  if (ct && /json/i.test(ct.value)) return true;
  const trimmed = req.bodyText.trim();
  return (trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"));
}

// --- Generators ---

function genCurl(req, opts) {
  const sep = opts.multiline ? " \\\n" : " ";
  const parts = ["curl"];
  if (opts.followRedirects) parts.push("--location");
  if (req.method !== "GET" || req.hasBody) {
    parts.push(`--request ${req.method}`);
  }
  parts.push(`'${escapeSingleQuote(req.url)}'`);

  for (const h of req.headers) {
    parts.push(`--header '${escapeSingleQuote(`${h.key}: ${h.value}`)}'`);
  }

  if (req.bodyMode === "formdata") {
    for (const f of req.formFields) {
      const val = f.type === "file" ? `@"${f.value || "/path/to/file"}"` : `"${escapeDoubleQuote(f.value ?? "")}"`;
      parts.push(`--form '${escapeSingleQuote(f.key)}=${val}'`);
    }
  } else if (req.bodyMode === "urlencoded") {
    for (const f of req.urlencodedFields) {
      parts.push(`--data-urlencode '${escapeSingleQuote(`${f.key}=${f.value ?? ""}`)}'`);
    }
  } else if (req.hasBody) {
    parts.push(`--data '${escapeSingleQuote(req.bodyText)}'`);
  }

  if (parts.length <= 3 && !opts.multiline) return parts.join(" ");
  const first = parts.slice(0, opts.followRedirects ? 3 : 2).join(" ");
  const rest = parts.slice(opts.followRedirects ? 3 : 2);
  if (!rest.length) return first;
  return [first, ...rest].join(sep);
}

function genHttp(req) {
  const parts = parseUrlParts(req.url);
  const lines = [`${req.method} ${parts.path} HTTP/1.1`, `Host: ${parts.host}`];
  for (const h of req.headers) {
    if (h.key.toLowerCase() === "host") continue;
    lines.push(`${h.key}: ${h.value}`);
  }
  if (req.hasBody) {
    if (!hasHeader(req.headers, "content-length")) {
      lines.push(`Content-Length: ${req.bodyText.length}`);
    }
    lines.push("", req.bodyText);
  }
  return lines.join("\n");
}

function genJavaScriptFetch(req, opts) {
  const ind = getIndent(opts, 1);
  const lines = ["const myHeaders = new Headers();"];
  for (const h of req.headers) {
    lines.push(`myHeaders.append("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}");`);
  }
  lines.push("");

  let bodyVar = null;
  if (req.bodyMode === "formdata") {
    bodyVar = "formdata";
    lines.push("const formdata = new FormData();");
    for (const f of req.formFields) {
      lines.push(`formdata.append("${escapeDoubleQuote(f.key)}", "${escapeDoubleQuote(f.value ?? "")}");`);
    }
    lines.push("");
  } else if (req.bodyMode === "urlencoded") {
    bodyVar = "urlencoded";
    lines.push("const urlencoded = new URLSearchParams();");
    for (const f of req.urlencodedFields) {
      lines.push(`urlencoded.append("${escapeDoubleQuote(f.key)}", "${escapeDoubleQuote(f.value ?? "")}");`);
    }
    lines.push("");
  } else if (req.hasBody) {
    bodyVar = "raw";
    if (isJsonBody(req)) {
      try {
        const parsed = JSON.parse(req.bodyText);
        lines.push(`const raw = JSON.stringify(${JSON.stringify(parsed, null, ind)});`);
      } catch {
        lines.push(`const raw = "${escapeDoubleQuote(req.bodyText)}";`);
      }
    } else {
      lines.push(`const raw = "${escapeDoubleQuote(req.bodyText)}";`);
    }
    lines.push("");
  }

  lines.push("const requestOptions = {");
  lines.push(`${ind}method: "${req.method}",`);
  lines.push(`${ind}headers: myHeaders,`);
  if (bodyVar) lines.push(`${ind}body: ${bodyVar},`);
  lines.push(`${ind}redirect: "${opts.followRedirects ? "follow" : "manual"}"`);
  lines.push("};");
  lines.push("");
  lines.push(`fetch("${escapeDoubleQuote(req.url)}", requestOptions)`);
  lines.push(`${ind}.then((response) => response.text())`);
  lines.push(`${ind}.then((result) => console.log(result))`);
  lines.push(`${ind}.catch((error) => console.error(error));`);
  return lines.join("\n");
}

function genJavaScriptXhr(req, opts) {
  const ind = getIndent(opts, 1);
  const lines = [];
  if (req.hasBody) {
    lines.push(`var data = "${escapeDoubleQuote(req.bodyText)}";`);
    lines.push("");
  }
  lines.push("var xhr = new XMLHttpRequest();");
  lines.push("xhr.withCredentials = true;");
  lines.push("");
  lines.push('xhr.addEventListener("readystatechange", function() {');
  lines.push(`${ind}if (this.readyState === 4) {`);
  lines.push(`${ind}${ind}console.log(this.responseText);`);
  lines.push(`${ind}}`);
  lines.push("});");
  lines.push("");
  lines.push(`xhr.open("${req.method}", "${escapeDoubleQuote(req.url)}");`);
  for (const h of req.headers) {
    lines.push(`xhr.setRequestHeader("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}");`);
  }
  lines.push("");
  lines.push(req.hasBody ? "xhr.send(data);" : "xhr.send();");
  return lines.join("\n");
}

export { LANGUAGES, DEFAULT_OPTIONS, getLanguages, getLanguageById, getIndent, normalizeRequest, escapeSingleQuote, escapeDoubleQuote, escapeBacktick, parseUrlParts, hasHeader, isJsonBody, genCurl, genHttp, genJavaScriptFetch, genJavaScriptXhr };
