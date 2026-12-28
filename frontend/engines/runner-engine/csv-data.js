const DEFAULT_OPTIONS = Object.freeze({
  runType: "functional",
  runMethod: "local",
  iterations: 1,
  delayMs: 0,
  persistResponses: true,
  turnOffLogs: false,
  stopOnError: true,
  keepVariables: true,
  ignoreCookies: false,
  saveCookies: true,
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseCsvRows(text) {
  const rows = [];
  let currentRow = [];
  let currentField = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      currentField += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
      i += 1;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      currentRow.push(currentField);
      currentField = "";
      rows.push(currentRow);
      currentRow = [];
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }

    currentField += ch;
    i += 1;
  }

  if (inQuotes) {
    return { ok: false, error: "Unclosed quote in CSV data." };
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((row) =>
    row.some((cell) => String(cell).trim() !== "")
  );
  return { ok: true, rows: nonEmptyRows };
}

function parseIterationData(rawText, format = "auto") {
  if (typeof rawText !== "string") {
    return { ok: false, error: "Iteration data must be a string.", rows: [], columns: [] };
  }

  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    return { ok: false, error: "Iteration data is empty.", rows: [], columns: [] };
  }

  let resolvedFormat = String(format || "auto").toLowerCase();
  if (resolvedFormat === "auto") {
    resolvedFormat = cleaned.startsWith("[") || cleaned.startsWith("{") ? "json" : "csv";
  }

  if (resolvedFormat === "json") {
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON: ${err && err.message ? err.message : String(err)}`,
        rows: [],
        columns: [],
      };
    }

    if (!Array.isArray(parsed)) {
      return {
        ok: false,
        error: "JSON iteration data must be an array of objects.",
        rows: [],
        columns: [],
      };
    }

    const columns = [];
    const colSet = new Set();
    const rows = [];

    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i];
      if (!isPlainObject(entry)) {
        return {
          ok: false,
          error: `JSON item at index ${i} must be an object.`,
          rows: [],
          columns: [],
        };
      }
      for (const key of Object.keys(entry)) {
        if (!colSet.has(key)) {
          colSet.add(key);
          columns.push(key);
        }
      }
      rows.push({ ...entry });
    }

    return { ok: true, rows, columns, format: "json" };
  }

  if (resolvedFormat === "csv") {
    const parsedCsv = parseCsvRows(cleaned);
    if (!parsedCsv.ok) {
      return { ok: false, error: parsedCsv.error, rows: [], columns: [] };
    }

    if (parsedCsv.rows.length === 0) {
      return { ok: false, error: "CSV data contains no rows.", rows: [], columns: [] };
    }

    const headerRow = parsedCsv.rows[0].map((col) => String(col).trim());
    if (headerRow.every((col) => !col)) {
      return { ok: false, error: "CSV header row is empty.", rows: [], columns: [] };
    }

    const rows = [];
    for (let r = 1; r < parsedCsv.rows.length; r += 1) {
      const rawRow = parsedCsv.rows[r];
      const rowObj = {};
      for (let c = 0; c < headerRow.length; c += 1) {
        const colName = headerRow[c];
        if (!colName) continue;
        rowObj[colName] = rawRow[c] !== undefined ? rawRow[c] : "";
      }
      rows.push(rowObj);
    }

    const columns = headerRow.filter(Boolean);
    return { ok: true, rows, columns, format: "csv" };
  }

  return {
    ok: false,
    error: `Unsupported iteration data format: ${resolvedFormat}`,
    rows: [],
    columns: [],
  };
}

function percentile(sortedValues, pct) {
  if (sortedValues.length === 0) return 0;
  const rank = Math.ceil((pct / 100) * sortedValues.length) - 1;
  const index = Math.min(sortedValues.length - 1, Math.max(0, rank));
  return sortedValues[index];
}

function computePerformanceMetrics(results) {
  const list = Array.isArray(results) ? results : [];
  const totalRequests = list.length;

  if (totalRequests === 0) {
    return {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      errorRate: 0,
      minMs: 0,
      avgMs: 0,
      p50Ms: 0,
      p90Ms: 0,
      p95Ms: 0,
      maxMs: 0,
      totalDurationMs: 0,
      throughputRps: 0,
    };
  }

  let successfulRequests = 0;
  let totalDurationMs = 0;
  const durations = [];

  for (const item of list) {
    const ok = Boolean(item && item.ok && !item.error);
    if (ok) successfulRequests += 1;
    const ms = item && Number.isFinite(Number(item.durationMs))
      ? Math.max(0, Number(item.durationMs))
      : 0;
    durations.push(ms);
    totalDurationMs += ms;
  }

  durations.sort((a, b) => a - b);

  const failedRequests = totalRequests - successfulRequests;
  const errorRate = failedRequests / totalRequests;
  const minMs = durations[0];
  const maxMs = durations[durations.length - 1];
  const avgMs = Math.round((totalDurationMs / totalRequests) * 100) / 100;
  const p50Ms = percentile(durations, 50);
  const p90Ms = percentile(durations, 90);
  const p95Ms = percentile(durations, 95);
  const throughputRps = totalDurationMs > 0
    ? Math.round(((totalRequests / totalDurationMs) * 1000) * 100) / 100
    : 0;

  return {
    totalRequests,
    successfulRequests,
    failedRequests,
    errorRate,
    minMs,
    avgMs,
    p50Ms,
    p90Ms,
    p95Ms,
    maxMs,
    totalDurationMs,
    throughputRps,
  };
}

function normalizeOptions(rawOptions = {}) {
  const merged = { ...DEFAULT_OPTIONS, ...(isPlainObject(rawOptions) ? rawOptions : {}) };
  const rawIterations = Number(merged.iterations);
  const iterations = Number.isFinite(rawIterations) ? Math.max(1, Math.floor(rawIterations)) : 1;
  const rawDelay = Number(merged.delayMs);
  const delayMs = Number.isFinite(rawDelay) ? Math.max(0, Math.floor(rawDelay)) : 0;

  return {
    runType: String(merged.runType || DEFAULT_OPTIONS.runType),
    runMethod: String(merged.runMethod || DEFAULT_OPTIONS.runMethod),
    iterations,
    delayMs,
    persistResponses: Boolean(merged.persistResponses),
    turnOffLogs: Boolean(merged.turnOffLogs),
    stopOnError: Boolean(merged.stopOnError),
    keepVariables: Boolean(merged.keepVariables),
    ignoreCookies: Boolean(merged.ignoreCookies),
    saveCookies: Boolean(merged.saveCookies),
  };
}

export { DEFAULT_OPTIONS, isPlainObject, parseCsvRows, parseIterationData, percentile, computePerformanceMetrics, normalizeOptions };
