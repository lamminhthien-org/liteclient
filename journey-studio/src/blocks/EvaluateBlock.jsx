import React from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

export function EvaluateBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const inputs = Array.isArray(data.inputs) ? data.inputs : [];
  const language = data.language || "ts";

  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  const addInputVar = () => {
    const next = [
      ...inputs,
      { id: `in${Date.now()}`, name: `var${inputs.length + 1}`, path: "" },
    ];
    updateData({ inputs: next });
  };

  const updateInputVar = (idx, patch) => {
    updateData({
      inputs: inputs.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    });
  };

  const removeInputVar = (idx) => {
    updateData({ inputs: inputs.filter((_, i) => i !== idx) });
  };

  return (
    <div
      className={`pf-block pf-block-evaluate ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""} ${runState?.status ? `pf-state-${runState.status}` : ""}`}
      style={data.accentColor ? { borderTopColor: data.accentColor, borderTopWidth: 2 } : undefined}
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

      {/* Header */}
      <div className="pf-block-header">
        <div className="pf-header-left">
          <span className="pf-code-icon">&lt;/&gt;</span>
          <span className="pf-block-title">{data.name || "Evaluate"}</span>
        </div>
        <div className="pf-header-right">
          <StatusBadge runState={runState} />
          <select
            className="pf-lang-select nodrag nopan"
            value={language}
            onChange={(e) => updateData({ language: e.target.value })}
            title="Script language"
          >
            <option value="ts">TS</option>
            <option value="js">JS</option>
            <option value="fql">FQL</option>
          </select>
        </div>
      </div>

      {/* Input variable bindings */}
      <div className="pf-eval-inputs">
        {inputs.map((inp, idx) => (
          <div key={inp.id || idx} className="pf-eval-input-row">
            <Handle
              type="target"
              position={Position.Left}
              id={`in-${inp.id || inp.name}`}
              className="pf-handle pf-handle-in"
            />
            <span className="pf-grip">⋮⋮</span>
            <input
              className="pf-eval-varname nodrag nopan"
              value={inp.name || ""}
              placeholder="variable"
              onChange={(e) => updateInputVar(idx, { name: e.target.value })}
            />
            <div className="pf-eval-path-box nodrag nopan">
              <span className="pf-path-icon">⌖</span>
              <input
                className="pf-eval-path-input"
                value={inp.path || ""}
                placeholder="Enter path..."
                onChange={(e) => updateInputVar(idx, { path: e.target.value })}
              />
            </div>
            {inputs.length > 1 && (
              <button
                type="button"
                className="pf-icon-x nodrag nopan"
                onClick={() => removeInputVar(idx)}
                title="Remove input"
              >
                ×
              </button>
            )}
          </div>
        ))}

        <div className="pf-eval-add-row nodrag nopan">
          <span className="pf-eval-add-label">variable</span>
          <button type="button" className="pf-eval-plus-btn" onClick={addInputVar} title="Add input variable">
            +
          </button>
        </div>
      </div>

      {/* Code Editor */}
      <div className="pf-eval-editor-wrap nodrag nopan">
        <textarea
          className="pf-eval-code"
          spellCheck={false}
          rows={6}
          value={data.code || ""}
          placeholder={
            language === "fql"
              ? "request.body.posts[0].id"
              : 'pm.test("Status code is 200", function () {\n  pm.expect(request.http.status).to.equal(200);\n});'
          }
          onChange={(e) => updateData({ code: e.target.value })}
        />
        {runState?.error && <div className="pf-eval-err">{runState.error}</div>}
      </div>

      {/* Output Ports: Result ?, Tests [], Evals {} */}
      <div className="pf-ports-section pf-eval-outputs">
        <div className="pf-port-row">
          <div className="pf-port-left" />
          <div className="pf-port-right">
            <span className="pf-port-label">Result</span>
            <span className="pf-port-type">?</span>
            <Handle
              type="source"
              position={Position.Right}
              id="result"
              className="pf-handle pf-handle-out"
            />
          </div>
        </div>
        <div className="pf-port-row">
          <div className="pf-port-left" />
          <div className="pf-port-right">
            <span className="pf-port-label">Tests</span>
            <span className="pf-port-type">[]</span>
            <Handle
              type="source"
              position={Position.Right}
              id="tests"
              className="pf-handle pf-handle-out"
            />
          </div>
        </div>
        <div className="pf-port-row">
          <div className="pf-port-left" />
          <div className="pf-port-right">
            <span className="pf-port-label">Evals</span>
            <span className="pf-port-type">{"{}"}</span>
            <Handle
              type="source"
              position={Position.Right}
              id="evals"
              className="pf-handle pf-handle-out"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. DISPLAY BLOCK + ATTACHED INPUT/OUTPUT INSPECTOR (exact screenshot match)
 * ========================================================================== */
