/**
 * @fileoverview Custom React Flow node component representing a single HTTP API step
 * in the Journey Studio canvas.
 */
import React from "react";
import { Handle, Position } from "@xyflow/react";

const METHOD_COLORS = {
  GET: "#3ddc84",
  POST: "#f5b942",
  PUT: "#58a6ff",
  PATCH: "#b388ff",
  DELETE: "#ff5c6c",
};

/**
 * Renders an HTTP API step card with method badge, URL preview, variable extraction
 * chips, live execution status pill, and left/right React Flow connection handles.
 *
 * @param {object} props
 * @param {object} props.data - Step node data (`method`, `name`, `url`, `extractions`, `_runState`).
 * @param {boolean} [props.selected] - Whether the node is currently selected on the canvas.
 * @returns {JSX.Element}
 */
export function ApiStepNode({ data, selected }) {
  const method = String(data.method || "GET").toUpperCase();
  const methodColor = METHOD_COLORS[method] || "#939db2";
  const runState = data._runState || null; // { status: "running"|"passed"|"failed", httpStatus, durationMs, error, extracted }
  const extractions = Array.isArray(data.extractions) ? data.extractions : [];

  let stateClass = "";
  if (runState?.status === "running") stateClass = "js-node-running";
  else if (runState?.status === "passed") stateClass = "js-node-passed";
  else if (runState?.status === "failed") stateClass = "js-node-failed";

  return (
    <div className={`js-api-node ${selected ? "js-node-selected" : ""} ${stateClass}`}>
      <Handle type="target" position={Position.Left} className="js-handle js-handle-in" />

      <div className="js-node-header">
        <span className="js-method-badge" style={{ color: methodColor, borderColor: `${methodColor}44`, background: `${methodColor}18` }}>
          {method}
        </span>
        <span className="js-node-title" title={data.name || "API Step"}>
          {data.name || "Untitled Step"}
        </span>
        {runState?.status === "running" && <span className="js-status-pill running">● Running</span>}
        {runState?.status === "passed" && (
          <span className="js-status-pill passed">
            ✓ {runState.httpStatus} · {runState.durationMs}ms
          </span>
        )}
        {runState?.status === "failed" && (
          <span className="js-status-pill failed" title={runState.error || "Failed"}>
            ✕ {runState.httpStatus || "ERR"}
          </span>
        )}
      </div>

      <div className="js-node-url" title={data.url || ""}>
        {data.url || <span className="js-muted">No URL configured</span>}
      </div>

      {extractions.length > 0 && (
        <div className="js-node-extractions">
          {extractions.map((rule) => {
            const liveVal = runState?.extracted?.[rule.variableName];
            const isRandom = rule.mode === "random";
            const srcLabel =
              rule.mode === "exact"
                ? rule.path
                : `${rule.arrayPath || "$"}[${rule.mode}]${rule.itemPath ? `.${rule.itemPath}` : ""}`;
            return (
              <div key={rule.id || rule.variableName} className="js-ext-chip" title={`${srcLabel} → {{${rule.variableName}}}`}>
                <span className="js-ext-icon">{isRandom ? "🎲" : "↳"}</span>
                <span className="js-ext-var">{`{{${rule.variableName}}}`}</span>
                {liveVal !== undefined && (
                  <span className="js-ext-val">
                    = {String(liveVal).length > 14 ? `${String(liveVal).slice(0, 14)}…` : String(liveVal)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {runState?.status === "failed" && runState.error && (
        <div className="js-node-error" title={runState.error}>
          {runState.error}
        </div>
      )}

      <Handle type="source" position={Position.Right} className="js-handle js-handle-out" />
    </div>
  );
}
