import React from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

export function ConditionBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  return (
    <div
      className={`pf-block pf-block-logic ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""} ${runState?.status ? `pf-state-${runState.status}` : ""}`}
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

      <div className="pf-block-header">
        <div className="pf-header-left">
          <span className="pf-logic-icon">⑂</span>
          <span className="pf-block-title">{data.name || "If"}</span>
        </div>
        {runState?.branch && (
          <span className={`pf-run-badge ${runState.branch === "true" ? "passed" : "failed"}`}>
            {runState.branch.toUpperCase()}
          </span>
        )}
      </div>

      <div className="pf-logic-body nodrag nopan">
        <label className="pf-setting-label">Condition (JS expression on `value`)</label>
        <input
          className="pf-mini-input"
          value={data.expression || "value?.http?.status === 200"}
          placeholder="value?.http?.status === 200"
          onChange={(e) => updateData({ mode: "expression", expression: e.target.value })}
        />
      </div>

      <div className="pf-ports-section">
        <div className="pf-port-row">
          <div className="pf-port-left">
            <Handle type="target" position={Position.Left} id="in" className="pf-handle pf-handle-in" />
            <span className="pf-port-label">Input</span>
          </div>
          <div className="pf-port-right">
            <span className="pf-port-label">True</span>
            <Handle type="source" position={Position.Right} id="true" className="pf-handle pf-handle-out pf-handle-success" />
          </div>
        </div>
        <div className="pf-port-row">
          <div className="pf-port-left" />
          <div className="pf-port-right">
            <span className="pf-port-label">False</span>
            <Handle type="source" position={Position.Right} id="false" className="pf-handle pf-handle-out pf-handle-fail" />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. CREATE / EXTRACT VARIABLE BLOCK (preserves random array pick!)
 * ========================================================================== */
