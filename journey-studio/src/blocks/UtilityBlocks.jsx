import React from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

export function DelayBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  return (
    <div className={`pf-block pf-block-compact ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""}`}>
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
      <Handle type="target" position={Position.Left} id="in" className="pf-handle pf-handle-in" />
      <Handle type="source" position={Position.Right} id="out" className="pf-handle pf-handle-out" />
      <div className="pf-block-header">
        <div className="pf-header-left">
          <span className="pf-block-icon">⏱</span>
          <span className="pf-block-title">Delay</span>
        </div>
        <StatusBadge runState={runState} />
      </div>
      <div className="pf-compact-body nodrag nopan">
        <input
          type="number"
          min="0"
          step="100"
          className="pf-mini-input"
          value={data.delayMs ?? 500}
          onChange={(e) => updateData({ delayMs: Number(e.target.value) || 0 })}
        />
        <span className="pf-unit">ms</span>
      </div>
    </div>
  );
}

/* ============================================================================
 * 8. LOG BLOCK
 * ========================================================================== */
export function LogBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  return (
    <div className={`pf-block pf-block-compact ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""}`}>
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
      <Handle type="target" position={Position.Left} id="in" className="pf-handle pf-handle-in" />
      <Handle type="source" position={Position.Right} id="out" className="pf-handle pf-handle-out" />
      <div className="pf-block-header">
        <div className="pf-header-left">
          <span className="pf-block-icon">▤</span>
          <span className="pf-block-title">Log</span>
        </div>
        <StatusBadge runState={runState} />
      </div>
      <div className="pf-compact-body nodrag nopan">
        <input
          className="pf-mini-input"
          placeholder="Log label..."
          value={data.label || ""}
          onChange={(e) => updateData({ label: e.target.value })}
        />
      </div>
    </div>
  );
}

/* ============================================================================
 * 9. ANNOTATION / TEXT BLOCK (from the 'T' tool on bottom dock)
 * ========================================================================== */
export function AnnotationBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  return (
    <div className={`pf-annotation ${selected ? "pf-selected" : ""}`}>
      {selected && (
        <BlockFloatingToolbar
          nodeId={id}
          disabled={false}
          accentColor={data.accentColor}
          onDuplicate={actions.duplicateNode}
          onToggleDisable={actions.toggleDisableNode}
          onChangeColor={actions.changeNodeColor}
          onOpenInspector={actions.openInspector}
          onDelete={actions.deleteNode}
        />
      )}
      <textarea
        className="pf-annotation-text nodrag nopan"
        rows={3}
        placeholder="Write a note..."
        value={data.text || ""}
        onChange={(e) => updateData({ text: e.target.value })}
      />
    </div>
  );
}

