import React from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

export function StartBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const inputs = Array.isArray(data.inputs) ? data.inputs : [];
  const trigger = data.trigger || "manual";
  const runState = data._runState;

  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  const addInput = () => {
    const next = [
      ...inputs,
      { id: `inp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, key: `input${inputs.length + 1}`, value: "" },
    ];
    updateData({ inputs: next });
  };

  const updateInput = (idx, patch) => {
    const next = inputs.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    updateData({ inputs: next });
  };

  const removeInput = (idx) => {
    updateData({ inputs: inputs.filter((_, i) => i !== idx) });
  };

  return (
    <div
      className={`pf-block pf-block-start ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""} ${runState?.status ? `pf-state-${runState.status}` : ""}`}
      style={data.accentColor ? { "--pf-accent": data.accentColor } : undefined}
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
          canDelete={true}
        />
      )}

      <div className="pf-start-accent" />

      <div className="pf-block-header pf-start-header">
        <div className="pf-header-left">
          <span className="pf-block-icon pf-icon-start" title="Start">↦</span>
          <span className="pf-block-title">Start</span>
        </div>
        <select
          className="pf-inline-select nodrag nopan"
          value={trigger}
          onChange={(e) => updateData({ trigger: e.target.value })}
          title="Change trigger"
        >
          <option value="manual">Change trigger</option>
          <option value="webhook">Webhook trigger</option>
          <option value="schedule">Schedule trigger</option>
        </select>
      </div>

      <div className="pf-start-body">
        {inputs.map((inp, idx) => (
          <div key={inp.id || idx} className="pf-start-input-row nodrag nopan">
            <input
              className="pf-mini-input pf-key-input"
              placeholder="key"
              value={inp.key || ""}
              onChange={(e) => updateInput(idx, { key: e.target.value })}
            />
            <input
              className="pf-mini-input pf-val-input"
              placeholder="default value"
              value={inp.value ?? ""}
              onChange={(e) => updateInput(idx, { value: e.target.value })}
            />
            <button
              type="button"
              className="pf-icon-x"
              title="Remove input"
              onClick={() => removeInput(idx)}
            >
              ×
            </button>
          </div>
        ))}
        <button type="button" className="pf-add-link nodrag nopan" onClick={addInput}>
          + Add input
        </button>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        className="pf-handle pf-handle-out"
        style={{ top: 24 }}
      />
    </div>
  );
}

/* ============================================================================
 * 2. HTTP REQUEST BLOCK (exact match to "Send POST Request to Echo")
 * ========================================================================== */
