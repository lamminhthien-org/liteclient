import React from "react";

export const METHOD_COLORS = {
  GET: "#3ddc84",
  POST: "#f5b942",
  PUT: "#58a6ff",
  PATCH: "#b388ff",
  DELETE: "#ff5c6c",
  HEAD: "#939db2",
  OPTIONS: "#939db2",
};

export function useBlockActions(data) {
  return data?._actions || {};
}

export function StatusBadge({ runState }) {
  if (!runState) return null;
  if (runState.status === "running") {
    return <span className="pf-run-badge running">● Running</span>;
  }
  if (runState.status === "passed") {
    const label = runState.httpStatus
      ? `${runState.httpStatus} · ${runState.durationMs ?? 0}ms`
      : `✓ ${runState.durationMs ?? 0}ms`;
    return <span className="pf-run-badge passed">{label}</span>;
  }
  if (runState.status === "failed") {
    return (
      <span className="pf-run-badge failed" title={runState.error || "Failed"}>
        ✕ {runState.httpStatus || "ERR"}
      </span>
    );
  }
  if (runState.status === "skipped") {
    return <span className="pf-run-badge skipped">Skipped</span>;
  }
  return null;
}

/* ============================================================================
 * 1. START BLOCK (exact Postman Flows orange left accent bar)
 * ========================================================================== */
