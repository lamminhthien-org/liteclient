import { DEFAULT_OPTIONS, getLanguageById, getIndent, normalizeRequest, escapeSingleQuote, escapeDoubleQuote, genCurl, genHttp, genJavaScriptFetch, genJavaScriptXhr } from "./core.js";
import { genJavaScriptJquery, genNodeAxios, genNodeNative, genPythonRequests, genPythonHttpClient, genGoNative, genCLibcurl, genCSharpHttpClient, genCSharpRestSharp, genDartDio } from "./generators-a.js";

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

export { genDartHttp, genJavaOkHttp, genJavaUnirest, genPhpCurl, genPhpGuzzle, genPowerShell, genRubyNetHttp, genRustReqwest, genShellHttpie, genShellWget, genSwiftUrlSession, GENERATORS, generateCodeSnippet, escapeHtml, highlightSnippetHtml };
