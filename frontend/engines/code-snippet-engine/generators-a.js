import { getIndent, escapeSingleQuote, escapeDoubleQuote, escapeBacktick, parseUrlParts, isJsonBody } from "./core.js";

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

export { genJavaScriptJquery, genNodeAxios, genNodeNative, genPythonRequests, genPythonHttpClient, genGoNative, genCLibcurl, genCSharpHttpClient, genCSharpRestSharp, genDartDio };
