/**
 * @fileoverview Multi-language HTTP code snippet generator and lightweight syntax
 * highlighter supporting 25 Postman-compatible language/library targets.
 *
 * Works as both a CommonJS module (Node.js) and a browser global (`window.PostmanCodeSnippetEngine`).
 *
 * @example
 * const CodeSnippetEngine = require("./code-snippet-engine.js");
 * const curl = CodeSnippetEngine.generateCodeSnippet("curl", {
 *   method: "POST",
 *   url: "https://api.example.com/users",
 *   headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
 *   bodyMode: "raw",
 *   body: '{"name":"Ada"}',
 * });
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PostmanCodeSnippetEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /**
   * Supported target language/library descriptors.
   * @type {Array<{id: string, label: string, syntax: string}>}
   */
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

  /**
   * Default code generation formatting options.
   * @type {{followRedirects: boolean, indentCount: number, indentType: string, trimBody: boolean, multiline: boolean}}
   */
  const DEFAULT_OPTIONS = {
    followRedirects: true,
    indentCount: 2,
    indentType: "space",
    trimBody: false,
    multiline: true,
  };

  /**
   * Return a shallow copy of all supported code snippet language targets.
   *
   * @returns {Array<{id: string, label: string, syntax: string}>} Supported languages list.
   * @example
   * const langs = CodeSnippetEngine.getLanguages();
   */
  function getLanguages() {
    return LANGUAGES.slice();
  }

  /**
   * Look up a language descriptor by its ID, falling back to `"curl"` if not found.
   *
   * @param {string} id - Language target ID (e.g. `"javascript-fetch"`, `"python-requests"`).
   * @returns {{id: string, label: string, syntax: string}} Matching language descriptor.
   * @example
   * const lang = CodeSnippetEngine.getLanguageById("python-requests");
   */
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

  function genJavaScriptJquery(req, opts) {
    const ind = getIndent(opts, 1);
    const ind2 = getIndent(opts, 2);
    const lines = ["var settings = {"];
    lines.push(`${ind}"url": "${escapeDoubleQuote(req.url)}",`);
    lines.push(`${ind}"method": "${req.method}",`);
    lines.push(`${ind}"timeout": 0,`);
    if (req.headers.length) {
      lines.push(`${ind}"headers": {`);
      req.headers.forEach((h, i) => {
        const comma = i < req.headers.length - 1 ? "," : "";
        lines.push(`${ind2}"${escapeDoubleQuote(h.key)}": "${escapeDoubleQuote(h.value)}"${comma}`);
      });
      lines.push(`${ind}},`);
    }
    if (req.hasBody) {
      lines.push(`${ind}"data": "${escapeDoubleQuote(req.bodyText)}",`);
    }
    lines.push("};");
    lines.push("");
    lines.push("$.ajax(settings).done(function (response) {");
    lines.push(`${ind}console.log(response);`);
    lines.push("});");
    return lines.join("\n");
  }

  function genNodeAxios(req, opts) {
    const ind = getIndent(opts, 1);
    const ind2 = getIndent(opts, 2);
    const lines = ["const axios = require('axios');"];
    if (req.hasBody) {
      if (isJsonBody(req)) {
        try {
          const parsed = JSON.parse(req.bodyText);
          lines.push(`let data = JSON.stringify(${JSON.stringify(parsed, null, ind)});`);
        } catch {
          lines.push(`let data = '${escapeSingleQuote(req.bodyText)}';`);
        }
      } else {
        lines.push(`let data = '${escapeSingleQuote(req.bodyText)}';`);
      }
      lines.push("");
    }
    lines.push("let config = {");
    lines.push(`${ind}method: '${req.method.toLowerCase()}',`);
    lines.push(`${ind}maxBodyLength: Infinity,`);
    lines.push(`${ind}url: '${escapeSingleQuote(req.url)}',`);
    if (req.headers.length) {
      lines.push(`${ind}headers: {`);
      req.headers.forEach((h, i) => {
        const comma = i < req.headers.length - 1 ? "," : "";
        lines.push(`${ind2}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}'${comma}`);
      });
      lines.push(`${ind}},`);
    }
    if (req.hasBody) {
      lines.push(`${ind}data: data`);
    }
    lines.push("};");
    lines.push("");
    lines.push("axios.request(config)");
    lines.push(".then((response) => {");
    lines.push(`${ind}console.log(JSON.stringify(response.data));`);
    lines.push("})");
    lines.push(".catch((error) => {");
    lines.push(`${ind}console.log(error);`);
    lines.push("});");
    return lines.join("\n");
  }

  function genNodeNative(req, opts) {
    const ind = getIndent(opts, 1);
    const ind2 = getIndent(opts, 2);
    const parts = parseUrlParts(req.url);
    const mod = parts.protocol === "http:" ? "http" : "https";
    const lines = [`const ${mod} = require('${mod}');`, ""];
    lines.push("const options = {");
    lines.push(`${ind}method: '${req.method}',`);
    lines.push(`${ind}hostname: '${escapeSingleQuote(parts.hostname)}',`);
    if (parts.port) lines.push(`${ind}port: ${parts.port},`);
    lines.push(`${ind}path: '${escapeSingleQuote(parts.path)}',`);
    lines.push(`${ind}headers: {`);
    req.headers.forEach((h, i) => {
      const comma = i < req.headers.length - 1 ? "," : "";
      lines.push(`${ind2}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}'${comma}`);
    });
    lines.push(`${ind}}`);
    lines.push("};");
    lines.push("");
    lines.push(`const req = ${mod}.request(options, (res) => {`);
    lines.push(`${ind}const chunks = [];`);
    lines.push(`${ind}res.on("data", (chunk) => chunks.push(chunk));`);
    lines.push(`${ind}res.on("end", () => console.log(Buffer.concat(chunks).toString()));`);
    lines.push("});");
    lines.push("");
    if (req.hasBody) {
      lines.push(`req.write("${escapeDoubleQuote(req.bodyText)}");`);
    }
    lines.push("req.end();");
    return lines.join("\n");
  }

  function genPythonRequests(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["import requests", ""];
    lines.push(`url = "${escapeDoubleQuote(req.url)}"`);
    lines.push("");
    if (req.hasBody) {
      lines.push(`payload = "${escapeDoubleQuote(req.bodyText)}"`);
    } else {
      lines.push("payload = {}");
    }
    if (req.headers.length) {
      lines.push("headers = {");
      req.headers.forEach((h, i) => {
        const comma = i < req.headers.length - 1 ? "," : "";
        lines.push(`${ind}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}'${comma}`);
      });
      lines.push("}");
    } else {
      lines.push("headers = {}");
    }
    lines.push("");
    const redirectArg = opts.followRedirects ? "" : ", allow_redirects=False";
    lines.push(`response = requests.request("${req.method}", url, headers=headers, data=payload${redirectArg})`);
    lines.push("");
    lines.push("print(response.text)");
    return lines.join("\n");
  }

  function genPythonHttpClient(req, opts) {
    const ind = getIndent(opts, 1);
    const parts = parseUrlParts(req.url);
    const connClass = parts.protocol === "http:" ? "HTTPConnection" : "HTTPSConnection";
    const lines = ["import http.client", ""];
    lines.push(`conn = http.client.${connClass}("${escapeDoubleQuote(parts.host)}")`);
    lines.push(`payload = "${escapeDoubleQuote(req.hasBody ? req.bodyText : "")}"`);
    if (req.headers.length) {
      lines.push("headers = {");
      req.headers.forEach((h, i) => {
        const comma = i < req.headers.length - 1 ? "," : "";
        lines.push(`${ind}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}'${comma}`);
      });
      lines.push("}");
    } else {
      lines.push("headers = {}");
    }
    lines.push(`conn.request("${req.method}", "${escapeDoubleQuote(parts.path)}", payload, headers)`);
    lines.push("res = conn.getresponse()");
    lines.push("data = res.read()");
    lines.push('print(data.decode("utf-8"))');
    return lines.join("\n");
  }

  function genGoNative(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = [
      "package main",
      "",
      "import (",
      `${ind}"fmt"`,
      `${ind}"io"`,
      `${ind}"net/http"`,
    ];
    if (req.hasBody) lines.push(`${ind}"strings"`);
    lines.push(")", "", "func main() {");
    lines.push(`${ind}url := "${escapeDoubleQuote(req.url)}"`);
    lines.push(`${ind}method := "${req.method}"`);
    if (req.hasBody) {
      lines.push(`${ind}payload := strings.NewReader(\`${escapeBacktick(req.bodyText)}\`)`);
    }
    lines.push("");
    lines.push(`${ind}client := &http.Client{}`);
    lines.push(`${ind}req, err := http.NewRequest(method, url, ${req.hasBody ? "payload" : "nil"})`);
    lines.push(`${ind}if err != nil {`);
    lines.push(`${ind}${ind}fmt.Println(err)`);
    lines.push(`${ind}${ind}return`);
    lines.push(`${ind}}`);
    for (const h of req.headers) {
      lines.push(`${ind}req.Header.Add("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}")`);
    }
    lines.push("");
    lines.push(`${ind}res, err := client.Do(req)`);
    lines.push(`${ind}if err != nil {`);
    lines.push(`${ind}${ind}fmt.Println(err)`);
    lines.push(`${ind}${ind}return`);
    lines.push(`${ind}}`);
    lines.push(`${ind}defer res.Body.Close()`);
    lines.push("");
    lines.push(`${ind}body, err := io.ReadAll(res.Body)`);
    lines.push(`${ind}if err != nil {`);
    lines.push(`${ind}${ind}fmt.Println(err)`);
    lines.push(`${ind}${ind}return`);
    lines.push(`${ind}}`);
    lines.push(`${ind}fmt.Println(string(body))`);
    lines.push("}");
    return lines.join("\n");
  }

  function genCLibcurl(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = [
      "CURL *curl;",
      "CURLcode res;",
      "curl = curl_easy_init();",
      "if (curl) {",
      `${ind}curl_easy_setopt(curl, CURLOPT_CUSTOMREQUEST, "${req.method}");`,
      `${ind}curl_easy_setopt(curl, CURLOPT_URL, "${escapeDoubleQuote(req.url)}");`,
    ];
    if (opts.followRedirects) {
      lines.push(`${ind}curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);`);
    }
    if (req.headers.length) {
      lines.push(`${ind}struct curl_slist *headers = NULL;`);
      for (const h of req.headers) {
        lines.push(`${ind}headers = curl_slist_append(headers, "${escapeDoubleQuote(`${h.key}: ${h.value}`)}");`);
      }
      lines.push(`${ind}curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);`);
    }
    if (req.hasBody) {
      lines.push(`${ind}const char *data = "${escapeDoubleQuote(req.bodyText)}";`);
      lines.push(`${ind}curl_easy_setopt(curl, CURLOPT_POSTFIELDS, data);`);
    }
    lines.push(`${ind}res = curl_easy_perform(curl);`);
    lines.push("}");
    lines.push("curl_easy_cleanup(curl);");
    return lines.join("\n");
  }

  function genCSharpHttpClient(req) {
    const lines = [
      "var client = new HttpClient();",
      `var request = new HttpRequestMessage(HttpMethod.${req.method[0] + req.method.slice(1).toLowerCase()}, "${escapeDoubleQuote(req.url)}");`,
    ];
    for (const h of req.headers) {
      if (h.key.toLowerCase() === "content-type") continue;
      lines.push(`request.Headers.Add("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}");`);
    }
    if (req.hasBody) {
      const ct = req.headers.find((h) => h.key.toLowerCase() === "content-type")?.value || "text/plain";
      lines.push(`var content = new StringContent("${escapeDoubleQuote(req.bodyText)}", null, "${escapeDoubleQuote(ct)}");`);
      lines.push("request.Content = content;");
    }
    lines.push("var response = await client.SendAsync(request);");
    lines.push("response.EnsureSuccessStatusCode();");
    lines.push("Console.WriteLine(await response.Content.ReadAsStringAsync());");
    return lines.join("\n");
  }

  function genCSharpRestSharp(req) {
    const lines = [
      "var options = new RestClientOptions() {",
      "  MaxTimeout = -1,",
      "};",
      "var client = new RestClient(options);",
      `var request = new RestRequest("${escapeDoubleQuote(req.url)}", Method.${req.method[0] + req.method.slice(1).toLowerCase()});`,
    ];
    for (const h of req.headers) {
      lines.push(`request.AddHeader("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}");`);
    }
    if (req.hasBody) {
      const ct = req.headers.find((h) => h.key.toLowerCase() === "content-type")?.value || "text/plain";
      lines.push(`var body = @"${req.bodyText.replace(/"/g, '""')}";`);
      lines.push(`request.AddStringBody(body, "${escapeDoubleQuote(ct)}");`);
    }
    lines.push("RestResponse response = await client.ExecuteAsync(request);");
    lines.push("Console.WriteLine(response.Content);");
    return lines.join("\n");
  }

  function genDartDio(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["var headers = {"];
    for (const h of req.headers) {
      lines.push(`${ind}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}',`);
    }
    lines.push("};");
    if (req.hasBody) {
      lines.push(`var data = '${escapeSingleQuote(req.bodyText)}';`);
    }
    lines.push("var dio = Dio();");
    lines.push("var response = await dio.request(");
    lines.push(`${ind}'${escapeSingleQuote(req.url)}',`);
    lines.push(`${ind}options: Options(`);
    lines.push(`${ind}${ind}method: '${req.method}',`);
    lines.push(`${ind}${ind}headers: headers,`);
    lines.push(`${ind}),`);
    if (req.hasBody) lines.push(`${ind}data: data,`);
    lines.push(");");
    lines.push("if (response.statusCode == 200) {");
    lines.push(`${ind}print(json.encode(response.data));`);
    lines.push("}");
    return lines.join("\n");
  }

  function genDartHttp(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["var headers = {"];
    for (const h of req.headers) {
      lines.push(`${ind}'${escapeSingleQuote(h.key)}': '${escapeSingleQuote(h.value)}',`);
    }
    lines.push("};");
    lines.push(`var request = http.Request('${req.method}', Uri.parse('${escapeSingleQuote(req.url)}'));`);
    if (req.hasBody) {
      lines.push(`request.body = '''${req.bodyText}''';`);
    }
    lines.push("request.headers.addAll(headers);");
    lines.push("");
    lines.push("http.StreamedResponse response = await request.send();");
    lines.push("if (response.statusCode == 200) {");
    lines.push(`${ind}print(await response.stream.bytesToString());`);
    lines.push("}");
    return lines.join("\n");
  }

  function genJavaOkHttp(req, opts) {
    const ind = getIndent(opts, 1);
    const ct = req.headers.find((h) => h.key.toLowerCase() === "content-type")?.value || "text/plain";
    const lines = [
      "OkHttpClient client = new OkHttpClient().newBuilder()",
      `${ind}.build();`,
    ];
    if (req.hasBody) {
      lines.push(`MediaType mediaType = MediaType.parse("${escapeDoubleQuote(ct)}");`);
      lines.push(`RequestBody body = RequestBody.create(mediaType, "${escapeDoubleQuote(req.bodyText)}");`);
    }
    lines.push("Request request = new Request.Builder()");
    lines.push(`${ind}.url("${escapeDoubleQuote(req.url)}")`);
    lines.push(`${ind}.method("${req.method}", ${req.hasBody ? "body" : "null"})`);
    for (const h of req.headers) {
      lines.push(`${ind}.addHeader("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}")`);
    }
    lines.push(`${ind}.build();`);
    lines.push("Response response = client.newCall(request).execute();");
    return lines.join("\n");
  }

  function genJavaUnirest(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = [
      "Unirest.setTimeouts(0, 0);",
      `HttpResponse<String> response = Unirest.${req.method.toLowerCase()}("${escapeDoubleQuote(req.url)}")`,
    ];
    for (const h of req.headers) {
      lines.push(`${ind}.header("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}")`);
    }
    if (req.hasBody) {
      lines.push(`${ind}.body("${escapeDoubleQuote(req.bodyText)}")`);
    }
    lines.push(`${ind}.asString();`);
    return lines.join("\n");
  }

  function genPhpCurl(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["<?php", "", "$curl = curl_init();", "", "curl_setopt_array($curl, array("];
    lines.push(`${ind}CURLOPT_URL => '${escapeSingleQuote(req.url)}',`);
    lines.push(`${ind}CURLOPT_RETURNTRANSFER => true,`);
    lines.push(`${ind}CURLOPT_FOLLOWLOCATION => ${opts.followRedirects ? "true" : "false"},`);
    lines.push(`${ind}CURLOPT_CUSTOMREQUEST => '${req.method}',`);
    if (req.hasBody) {
      lines.push(`${ind}CURLOPT_POSTFIELDS => '${escapeSingleQuote(req.bodyText)}',`);
    }
    if (req.headers.length) {
      lines.push(`${ind}CURLOPT_HTTPHEADER => array(`);
      for (const h of req.headers) {
        lines.push(`${ind}${ind}'${escapeSingleQuote(`${h.key}: ${h.value}`)}',`);
      }
      lines.push(`${ind}),`);
    }
    lines.push("));", "", "$response = curl_exec($curl);", "curl_close($curl);", "echo $response;");
    return lines.join("\n");
  }

  function genPhpGuzzle(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["<?php", "$client = new Client();", "$headers = ["];
    for (const h of req.headers) {
      lines.push(`${ind}'${escapeSingleQuote(h.key)}' => '${escapeSingleQuote(h.value)}',`);
    }
    lines.push("];");
    if (req.hasBody) {
      lines.push(`$body = '${escapeSingleQuote(req.bodyText)}';`);
      lines.push(`$request = new Request('${req.method}', '${escapeSingleQuote(req.url)}', $headers, $body);`);
    } else {
      lines.push(`$request = new Request('${req.method}', '${escapeSingleQuote(req.url)}', $headers);`);
    }
    lines.push("$res = $client->sendAsync($request)->wait();");
    lines.push("echo $res->getBody();");
    return lines.join("\n");
  }

  function genPowerShell(req) {
    const lines = ["$headers = New-Object \"System.Collections.Generic.Dictionary[[String],[String]]\""];
    for (const h of req.headers) {
      lines.push(`$headers.Add("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}")`);
    }
    lines.push("");
    if (req.hasBody) {
      lines.push(`$body = "${escapeDoubleQuote(req.bodyText)}"`);
      lines.push("");
      lines.push(`$response = Invoke-RestMethod '${escapeSingleQuote(req.url)}' -Method '${req.method}' -Headers $headers -Body $body`);
    } else {
      lines.push(`$response = Invoke-RestMethod '${escapeSingleQuote(req.url)}' -Method '${req.method}' -Headers $headers`);
    }
    lines.push("$response | ConvertTo-Json");
    return lines.join("\n");
  }

  function genRubyNetHttp(req) {
    const lines = [
      'require "uri"',
      'require "net/http"',
      "",
      `url = URI("${escapeDoubleQuote(req.url)}")`,
      "",
      "https = Net::HTTP.new(url.host, url.port)",
      'https.use_ssl = (url.scheme == "https")',
      "",
      `request = Net::HTTP::${req.method[0] + req.method.slice(1).toLowerCase()}.new(url)`,
    ];
    for (const h of req.headers) {
      lines.push(`request["${escapeDoubleQuote(h.key)}"] = "${escapeDoubleQuote(h.value)}"`);
    }
    if (req.hasBody) {
      lines.push(`request.body = "${escapeDoubleQuote(req.bodyText)}"`);
    }
    lines.push("", "response = https.request(request)", "puts response.read_body");
    return lines.join("\n");
  }

  function genRustReqwest(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = [
      "#[tokio::main]",
      "async fn main() -> Result<(), Box<dyn std::error::Error>> {",
      `${ind}let client = reqwest::Client::builder().build()?;`,
      `${ind}let mut headers = reqwest::header::HeaderMap::new();`,
    ];
    for (const h of req.headers) {
      lines.push(`${ind}headers.insert("${escapeDoubleQuote(h.key)}", "${escapeDoubleQuote(h.value)}".parse()?);`);
    }
    lines.push("");
    lines.push(`${ind}let request = client.request(reqwest::Method::${req.method}, "${escapeDoubleQuote(req.url)}")`);
    lines.push(`${ind}${ind}.headers(headers)`);
    if (req.hasBody) {
      lines.push(`${ind}${ind}.body("${escapeDoubleQuote(req.bodyText)}")`);
    }
    lines.push(`${ind}${ind};`);
    lines.push("");
    lines.push(`${ind}let response = request.send().await?;`);
    lines.push(`${ind}let body = response.text().await?;`);
    lines.push(`${ind}println!("{}", body);`);
    lines.push(`${ind}Ok(())`);
    lines.push("}");
    return lines.join("\n");
  }

  function genShellHttpie(req, opts) {
    const sep = opts.multiline ? " \\\n" : " ";
    const parts = [];
    if (req.hasBody) {
      parts.push(`echo '${escapeSingleQuote(req.bodyText)}' | http ${req.method} '${escapeSingleQuote(req.url)}'`);
    } else {
      parts.push(`http ${req.method} '${escapeSingleQuote(req.url)}'`);
    }
    for (const h of req.headers) {
      parts.push(`'${escapeSingleQuote(`${h.key}:${h.value}`)}'`);
    }
    return parts.join(sep);
  }

  function genShellWget(req, opts) {
    const sep = opts.multiline ? " \\\n" : " ";
    const parts = ["wget --no-check-certificate --quiet", `--method ${req.method}`];
    for (const h of req.headers) {
      parts.push(`--header '${escapeSingleQuote(`${h.key}: ${h.value}`)}'`);
    }
    if (req.hasBody) {
      parts.push(`--body-data '${escapeSingleQuote(req.bodyText)}'`);
    }
    parts.push(`-O - '${escapeSingleQuote(req.url)}'`);
    return parts.join(sep);
  }

  function genSwiftUrlSession(req, opts) {
    const ind = getIndent(opts, 1);
    const lines = ["import Foundation", ""];
    lines.push(`var request = URLRequest(url: URL(string: "${escapeDoubleQuote(req.url)}")!, timeoutInterval: Double.infinity)`);
    for (const h of req.headers) {
      lines.push(`request.addValue("${escapeDoubleQuote(h.value)}", forHTTPHeaderField: "${escapeDoubleQuote(h.key)}")`);
    }
    lines.push(`request.httpMethod = "${req.method}"`);
    if (req.hasBody) {
      lines.push(`let postData = "${escapeDoubleQuote(req.bodyText)}".data(using: .utf8)`);
      lines.push("request.httpBody = postData");
    }
    lines.push("");
    lines.push("let task = URLSession.shared.dataTask(with: request) { data, response, error in");
    lines.push(`${ind}guard let data = data else {`);
    lines.push(`${ind}${ind}print(String(describing: error))`);
    lines.push(`${ind}${ind}return`);
    lines.push(`${ind}}`);
    lines.push(`${ind}print(String(data: data, encoding: .utf8)!)`);
    lines.push("}");
    lines.push("task.resume()");
    return lines.join("\n");
  }

  const GENERATORS = {
    "c-libcurl": genCLibcurl,
    "csharp-httpclient": genCSharpHttpClient,
    "csharp-restsharp": genCSharpRestSharp,
    curl: genCurl,
    "dart-dio": genDartDio,
    "dart-http": genDartHttp,
    "go-native": genGoNative,
    http: genHttp,
    "java-okhttp": genJavaOkHttp,
    "java-unirest": genJavaUnirest,
    "javascript-fetch": genJavaScriptFetch,
    "javascript-jquery": genJavaScriptJquery,
    "javascript-xhr": genJavaScriptXhr,
    "nodejs-axios": genNodeAxios,
    "nodejs-native": genNodeNative,
    "php-curl": genPhpCurl,
    "php-guzzle": genPhpGuzzle,
    "powershell-restmethod": genPowerShell,
    "python-httpclient": genPythonHttpClient,
    "python-requests": genPythonRequests,
    "ruby-nethttp": genRubyNetHttp,
    "rust-reqwest": genRustReqwest,
    "shell-httpie": genShellHttpie,
    "shell-wget": genShellWget,
    "swift-urlsession": genSwiftUrlSession,
  };

  /**
   * Generate an HTTP client code snippet for the specified language target.
   * Falls back to `"curl"` if `langId` is unrecognized.
   *
   * @param {string} langId - Target language ID from {@link LANGUAGES}.
   * @param {object} request - Request descriptor (`method`, `url`, `headers`, `bodyMode`, `body`, `formFields`, `urlencodedFields`).
   * @param {object} [options] - Formatting options overriding {@link DEFAULT_OPTIONS}.
   * @returns {string} Generated source code snippet.
   * @example
   * const snippet = CodeSnippetEngine.generateCodeSnippet("javascript-fetch", {
   *   method: "GET",
   *   url: "https://api.example.com/health",
   * });
   */
  function generateCodeSnippet(langId, request, options) {
    const opts = { ...DEFAULT_OPTIONS, ...(options || {}) };
    const req = normalizeRequest(request, opts);
    const fn = GENERATORS[langId] || GENERATORS.curl;
    return fn(req, opts);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Escape and syntax-highlight a generated code snippet as safe HTML spans.
   *
   * @param {string} code - Raw snippet source code.
   * @param {string} [langId] - Language ID used to select syntax rules (e.g. shell flags vs Rust attributes).
   * @returns {string} HTML-escaped snippet with `cs-tok-*` span classes.
   * @example
   * const html = CodeSnippetEngine.highlightSnippetHtml("curl --location 'https://example.com'", "curl");
   */
  function highlightSnippetHtml(code, langId) {
    const raw = String(code || "");
    if (!raw) return "";
    const lang = getLanguageById(langId);
    const syntax = lang ? lang.syntax : "shell";

    // Tokenize strings, comments, flags, keywords, numbers safely
    const tokenRe =
      /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|#[^\n]*|--?[a-zA-Z0-9_-]+|\b(?:const|let|var|function|return|await|async|import|from|package|func|if|else|defer|new|true|false|null|nil|None|True|False|require|echo|print|println|puts|guard|in|using|struct|fn|mut|pub|curl|http|wget|fetch|axios|requests)\b|\b\d+(?:\.\d+)?\b)/g;

    let out = "";
    let last = 0;
    let m;
    while ((m = tokenRe.exec(raw)) !== null) {
      if (m.index > last) {
        out += escapeHtml(raw.slice(last, m.index));
      }
      const tok = m[0];
      const escaped = escapeHtml(tok);
      if (tok.startsWith("'") || tok.startsWith('"') || tok.startsWith("`")) {
        out += `<span class="cs-tok-str">${escaped}</span>`;
      } else if (tok.startsWith("//") || (tok.startsWith("#") && syntax !== "rust")) {
        out += `<span class="cs-tok-comment">${escaped}</span>`;
      } else if (tok.startsWith("-") && syntax === "shell") {
        out += `<span class="cs-tok-flag">${escaped}</span>`;
      } else if (/^\d/.test(tok)) {
        out += `<span class="cs-tok-num">${escaped}</span>`;
      } else {
        out += `<span class="cs-tok-kw">${escaped}</span>`;
      }
      last = m.index + tok.length;
    }
    if (last < raw.length) {
      out += escapeHtml(raw.slice(last));
    }
    return out;
  }

  return {
    LANGUAGES,
    DEFAULT_OPTIONS,
    getLanguages,
    getLanguageById,
    generateCodeSnippet,
    highlightSnippetHtml,
  };
});
