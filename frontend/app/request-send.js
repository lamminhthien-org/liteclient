import { els } from "./dom.js";
import { setResponseBodyContent } from "./body-highlight.js";
import { getActiveEnv, scheduleCloudEnvironmentSync } from "./cloud-env.js";
import { ensureTabBody, getActiveTab, normalizeKeyValueList, renderKeyValueTable } from "./utils.js";
import { authEngine, bodyEngine, engine, invoke, responseHistoryMod, state } from "./state.js";
import { getCollectionVars, getEffectiveVariables, renderEnvVars, setCollectionVar } from "./env-vars.js";
import { persistLocalState } from "./welcome-precheck.js";
import { getCollectionAuth, getRequestAuth } from "./auth-docs.js";
import { renderConsoleLogs, renderResponseCookies, renderTestResults } from "./response-viewer.js";
import { renderHistory } from "./tabs.js";
import { renderContractsTab } from "./contracts-ui.js";

export async function sendRequest() {
  const rawUrl = els.reqUrl.value.trim();
  const rawMethod = els.reqMethod.value;

  if (!rawUrl) {
    setResponseBodyContent("Please enter a request URL before sending.", { isEmpty: true });
    return;
  }

  els.sendBtn.disabled = true;
  els.sendBtn.textContent = "Sending...";
  setResponseBodyContent("Sending request...", { isEmpty: true });

  const env = getActiveEnv();
  const allTests = [];
  const allLogs = [];
  const scriptErrors = [];

  let reqUrl = rawUrl;
  let reqMethod = rawMethod;
  let reqHeadersObj = {};
  const activeTab = getActiveTab();
  for (const h of normalizeKeyValueList(activeTab?.headers ?? state.activeRequest?.headers)) {
    reqHeadersObj[h.key] = h.value;
  }
  const activeCollectionId = activeTab?.collectionId || null;
  let collectionVars = getCollectionVars(activeCollectionId);
  const bodyState = ensureTabBody(activeTab);
  let reqBodyText = bodyState.mode === "raw" ? bodyState.raw || "" : "";
  let scriptMutatedBody = false;

  // 1. Run Before request script
  const beforeCode = els.reqScriptBefore.value;
  if (engine && beforeCode.trim()) {
    const preRes = engine.runScript(beforeCode, {
      vars: env.vars,
      collectionVars,
      request: {
        url: reqUrl,
        method: reqMethod,
        headers: reqHeadersObj,
        body: reqBodyText,
      },
    });
    const prevEnvVarsJson = JSON.stringify(env.vars || {});
    env.vars = preRes.updatedVars;
    if (JSON.stringify(env.vars || {}) !== prevEnvVarsJson) {
      persistLocalState();
      scheduleCloudEnvironmentSync(env);
    }
    if (activeCollectionId && preRes.updatedCollectionVars) {
      collectionVars = preRes.updatedCollectionVars;
      for (const [k, v] of Object.entries(collectionVars)) {
        setCollectionVar(activeCollectionId, k, v);
      }
    }
    renderEnvVars();
    allTests.push(...preRes.tests);
    allLogs.push(...preRes.logs.map((l) => `[before] ${l}`));
    if (!preRes.ok && preRes.error) {
      scriptErrors.push({ phase: "Before request", message: preRes.error });
      allLogs.push(`[before][error] ${preRes.error}`);
    }
    if (preRes.mutatedRequest) {
      reqUrl = preRes.mutatedRequest.url ?? reqUrl;
      reqMethod = preRes.mutatedRequest.method ?? reqMethod;
      reqHeadersObj = preRes.mutatedRequest.headers ?? reqHeadersObj;
      const nextBody =
        typeof preRes.mutatedRequest.body === "string"
          ? preRes.mutatedRequest.body
          : JSON.stringify(preRes.mutatedRequest.body);
      if (nextBody !== reqBodyText) {
        reqBodyText = nextBody;
        scriptMutatedBody = true;
      }
    }
  }

  // 2. Interpolate {{varName}} placeholders across URL, headers, and body (Environment overrides Collection)
  const effectiveVars = getEffectiveVariables(activeCollectionId).merged;
  const interpolateFn = engine ? engine.interpolateVariables : null;
  if (interpolateFn) {
    reqUrl = interpolateFn(reqUrl, effectiveVars);
    const interpolatedHeaders = {};
    for (const [k, v] of Object.entries(reqHeadersObj)) {
      interpolatedHeaders[interpolateFn(k, effectiveVars)] = interpolateFn(String(v), effectiveVars);
    }
    reqHeadersObj = interpolatedHeaders;
  }

  // 2b. Apply Authorization (request auth or inherited collection auth)
  if (authEngine && activeTab) {
    const reqAuth = getRequestAuth(activeTab);
    const colAuth = activeCollectionId ? getCollectionAuth(activeCollectionId) : null;
    const authRes = await authEngine.applyAuthToRequest({
      url: reqUrl,
      headers: reqHeadersObj,
      auth: reqAuth,
      collectionAuth: colAuth,
      vars: effectiveVars,
      interpolate: interpolateFn,
    });
    reqUrl = authRes.url;
    reqHeadersObj = authRes.headers;
    if (authRes.notes && authRes.notes.length) {
      for (const note of authRes.notes) {
        allLogs.push(`[auth] ${note}`);
      }
    }
  }

  let payload;
  if (scriptMutatedBody) {
    const finalText = interpolateFn ? interpolateFn(reqBodyText, effectiveVars) : reqBodyText;
    payload = bodyEngine.buildRequestBodyPayload(
      { ...bodyState, mode: "raw", raw: finalText },
      effectiveVars,
      null
    );
  } else {
    payload = bodyEngine.buildRequestBodyPayload(bodyState, effectiveVars, interpolateFn);
  }

  const canSendBody = !["GET", "HEAD"].includes(reqMethod);
  const hasBody = canSendBody && payload.hasBody;

  // Auto-set Content-Type if not already provided by user
  if (hasBody && payload.defaultContentType) {
    const hasContentType = Object.keys(reqHeadersObj).some(
      (k) => k.toLowerCase() === "content-type"
    );
    if (!hasContentType) {
      reqHeadersObj["Content-Type"] = payload.defaultContentType;
    }
  }

  const headers = Object.entries(reqHeadersObj);

  try {
    let response;
    if (typeof invoke === "function") {
      response = await invoke("proxy_request", {
        request: {
          url: reqUrl,
          method: reqMethod,
          headers,
          bodyBase64: hasBody ? payload.bodyBase64 : null,
          timeoutMs: 30000,
          followRedirects: true,
        },
      });
    } else {
      const t0 = performance.now();
      const fetchOpts = {
        method: reqMethod,
        headers: Object.fromEntries(headers),
      };
      if (hasBody && payload.bodyBase64 && !["GET", "HEAD"].includes(reqMethod)) {
        fetchOpts.body = Uint8Array.from(atob(payload.bodyBase64), (c) => c.charCodeAt(0));
      }
      const res = await fetch(reqUrl, fetchOpts);
      const buf = new Uint8Array(await res.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) {
        bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      }
      response = {
        status: res.status,
        statusText: res.statusText || "",
        headers: Array.from(res.headers.entries()),
        bodyBase64: btoa(bin),
        durationMs: Math.round(performance.now() - t0),
        sizeBytes: buf.length,
      };
    }

    const rawBytes = response.bodyBase64 ? Uint8Array.from(atob(response.bodyBase64), (c) => c.charCodeAt(0)) : new Uint8Array();
    const decodedText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);

    let displayBody = decodedText;
    let isResponseJson = false;
    try {
      displayBody = JSON.stringify(JSON.parse(decodedText), null, 2);
      isResponseJson = true;
    } catch (_) {
      // Keep plain text if not JSON
    }

    const statusClass =
      response.status >= 200 && response.status < 300
        ? "status-2xx"
        : response.status >= 300 && response.status < 400
        ? "status-3xx"
        : response.status >= 400 && response.status < 500
        ? "status-4xx"
        : "status-5xx";

    els.responseStats.classList.remove("hidden");
    els.resStatus.className = `status-pill ${statusClass}`;
    els.resStatus.textContent = `${response.status} ${response.statusText || ""}`.trim();
    els.resTime.textContent = `${response.durationMs} ms`;
    els.resSize.textContent =
      rawBytes.length >= 1024 ? `${(rawBytes.length / 1024).toFixed(1)} KB` : `${rawBytes.length} B`;

    if (isResponseJson) {
      setResponseBodyContent(bodyEngine.highlightJsonHtml(displayBody), { isHtml: true, isEmpty: false });
    } else {
      setResponseBodyContent(displayBody || "(empty response body)", { isHtml: false, isEmpty: false });
    }

    const resHeaders = (response.headers || []).map(([key, value]) => ({ key, value }));
    els.resHeadersCount.textContent = resHeaders.length ? `(${resHeaders.length})` : "";
    renderKeyValueTable(els.resHeadersTable, resHeaders, "No response headers.");

    const resCookies = window.PostmanCookies
      ? window.PostmanCookies.parseResponseCookies(response.headers || [], reqUrl)
      : [];
    renderResponseCookies(resCookies);

    // 3. Run After response script
    const afterCode = els.reqScriptAfter.value;
    if (engine && afterCode.trim()) {
      const postRes = engine.runScript(afterCode, {
        vars: env.vars,
        collectionVars,
        request: {
          url: reqUrl,
          method: reqMethod,
          headers: reqHeadersObj,
          body: reqBodyText,
        },
        response: {
          code: response.status,
          status: response.statusText || "",
          headers: response.headers || [],
          body: decodedText,
        },
      });
      const prevPostEnvVarsJson = JSON.stringify(env.vars || {});
      env.vars = postRes.updatedVars;
      if (JSON.stringify(env.vars || {}) !== prevPostEnvVarsJson) {
        persistLocalState();
        scheduleCloudEnvironmentSync(env);
      }
      if (activeCollectionId && postRes.updatedCollectionVars) {
        collectionVars = postRes.updatedCollectionVars;
        for (const [k, v] of Object.entries(collectionVars)) {
          setCollectionVar(activeCollectionId, k, v);
        }
      }
      renderEnvVars();
      allTests.push(...postRes.tests);
      allLogs.push(...postRes.logs.map((l) => `[after] ${l}`));
      if (!postRes.ok && postRes.error) {
        scriptErrors.push({ phase: "After response", message: postRes.error });
        allLogs.push(`[after][error] ${postRes.error}`);
      }
    }

    renderTestResults(allTests, scriptErrors);
    renderConsoleLogs(allLogs);

    const activeReqTab = getActiveTab();
    const parsedQueryParams = bodyEngine && typeof bodyEngine.parseQueryParamsFromUrl === "function"
      ? bodyEngine.parseQueryParamsFromUrl(reqUrl)
      : [];
    const historyInput = {
      method: reqMethod,
      url: reqUrl,
      requestName: activeReqTab ? activeReqTab.name : "",
      collectionId: activeCollectionId || null,
      requestId: activeReqTab ? activeReqTab.id : null,
      queryParams: parsedQueryParams,
      requestHeaders: reqHeadersObj,
      requestBody: {
        mode: state.activeBody ? state.activeBody.mode : (reqBodyText ? "raw" : "none"),
        raw: reqBodyText || "",
        language: (state.activeBody && state.activeBody.language) || "json",
      },
      status: response.status,
      statusText: response.statusText || "",
      durationMs: response.durationMs,
      responseHeaders: resHeaders,
      responseBody: decodedText,
      time: new Date().toLocaleTimeString(),
    };
    if (responseHistoryMod) {
      const resRecord = responseHistoryMod.recordHistoryEntry(state.history, historyInput, {
        storage: localStorage,
      });
      state.history = resRecord.history;
      state.lastExecution = resRecord.entry;
    } else {
      state.history.unshift(historyInput);
      if (state.history.length > 50) state.history.pop();
      state.lastExecution = historyInput;
    }
    renderHistory();
    renderContractsTab();
  } catch (err) {
    els.responseStats.classList.add("hidden");
    setResponseBodyContent(`Request failed:\n${err}`, { isHtml: false, isEmpty: false });
    renderResponseCookies([]);
    renderTestResults(allTests, scriptErrors);
    renderConsoleLogs(allLogs);
  } finally {
    els.sendBtn.disabled = false;
    els.sendBtn.textContent = "Send";
  }
}

