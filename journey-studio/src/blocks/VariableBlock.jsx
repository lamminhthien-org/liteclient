import React from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

export function VariableBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const updateData = (patch) => actions.updateNodeData?.(id, patch);
  const sourceMode = data.sourceMode || "extract";
  const extractMode = data.extractMode || "exact";

  return (
    <div
      className={`pf-block pf-block-var ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""} ${runState?.status ? `pf-state-${runState.status}` : ""}`}
    >
      {selected && (
        <BlockFloatingToolbar
          nodeId={id}
          disabled={data.disabled}
          accentColor={data.accentColor}
          onDuplicate={actions.duplicateNode}
          onToggleDisable={actions.toggleDisableNode}
          onChangeColor={actions.changeNodeColor}
          onOpenInspector={actions.openInspector}
          onDelete={actions.deleteNode}
        />
      )}

      <Handle type="target" position={Position.Left} id="in" className="pf-handle pf-handle-in" style={{ top: 24 }} />
      <Handle type="source" position={Position.Right} id="out" className="pf-handle pf-handle-out" style={{ top: 24 }} />

      <div className="pf-block-header">
        <div className="pf-header-left">
          <span className="pf-var-icon">x=</span>
          <span className="pf-block-title">Create Variable</span>
        </div>
        <StatusBadge runState={runState} />
      </div>

      <div className="pf-logic-body nodrag nopan">
        <div className="pf-var-row">
          <input
            className="pf-mini-input"
            placeholder="variableName"
            value={data.variableName || ""}
            onChange={(e) => updateData({ variableName: e.target.value })}
          />
          <select
            className="pf-inline-select"
            value={sourceMode}
            onChange={(e) => updateData({ sourceMode: e.target.value })}
          >
            <option value="extract">From Input</option>
            <option value="literal">Static Value</option>
          </select>
        </div>

        {sourceMode === "literal" ? (
          <input
            className="pf-mini-input"
            placeholder="Value or {{template}}"
            value={data.value ?? ""}
            onChange={(e) => updateData({ value: e.target.value })}
          />
        ) : (
          <>
            <div className="pf-var-row">
              <select
                className="pf-inline-select"
                value={extractMode}
                onChange={(e) => updateData({ extractMode: e.target.value })}
              >
                <option value="exact">Exact path</option>
                <option value="random">🎲 Random item</option>
                <option value="first">First item</option>
                <option value="last">Last item</option>
              </select>
              <input
                className="pf-mini-input"
                placeholder={extractMode === "exact" ? "e.g. token or user.id" : "array path (e.g. posts)"}
                value={extractMode === "exact" ? data.path || "" : data.arrayPath || ""}
                onChange={(e) =>
                  updateData(extractMode === "exact" ? { path: e.target.value } : { arrayPath: e.target.value })
                }
              />
            </div>
            {extractMode !== "exact" && (
              <input
                className="pf-mini-input"
                placeholder="item property (e.g. id)"
                value={data.itemPath || ""}
                onChange={(e) => updateData({ itemPath: e.target.value })}
              />
            )}
          </>
        )}

        {runState?.extracted && Object.keys(runState.extracted).length > 0 && (
          <div className="pf-var-live">
            {Object.entries(runState.extracted).map(([k, v]) => (
              <span key={k} className="pf-ext-pill">{`{{${k}}} = ${String(v).slice(0, 20)}`}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 7. DELAY BLOCK
 * ========================================================================== */
