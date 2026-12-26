/**
 * @fileoverview React Flow custom block components for the Postman Flows-style
 * visual workflow builder ({@link FlowsStudio}).
 *
 * Defines 9 block types exported via {@link FLOW_NODE_TYPES}:
 * `start`, `httpRequest`, `evaluate`, `display`, `condition`, `variable`,
 * `delay`, `log`, and `annotation`. Each block receives standard React Flow
 * node props `{ id, data, selected }` where `data._actions` provides host
 * callbacks (`updateNodeData`, `duplicateNode`, `deleteNode`, etc.) and
 * `data._runState` carries live execution status and outputs.
 */
import React, { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { JsonTreeViewer } from "./JsonTreeViewer.jsx";

const METHOD_COLORS = {
  GET: "#3ddc84",
  POST: "#f5b942",
  PUT: "#58a6ff",
  PATCH: "#b388ff",
  DELETE: "#ff5c6c",
  HEAD: "#939db2",
  OPTIONS: "#939db2",
};

function useBlockActions(data) {
  return data?._actions || {};
}

function StatusBadge({ runState }) {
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
/**
 * Entry-point trigger block that seeds initial flow input variables.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
/**
 * HTTP request execution block supporting method, URL, headers, body, variable
 * extraction, environment selection, and Success/Fail output handles.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
export function HttpRequestBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const workspaceRequests = data._workspaceRequests || [];
  const [varsOpen, setVarsOpen] = useState(false);
  const [reqPickerOpen, setReqPickerOpen] = useState(false);

  const method = String(data.method || "GET").toUpperCase();
  const methodColor = METHOD_COLORS[method] || "#939db2";
  const settingsOpen = data.settingsOpen !== undefined ? Boolean(data.settingsOpen) : false;
  const variables = Array.isArray(data.variables) ? data.variables : [];
  const extractions = Array.isArray(data.extractions) ? data.extractions : [];
  const hasUrl = Boolean(String(data.url || "").trim());

  const updateData = (patch) => actions.updateNodeData?.(id, patch);

  const handlePickRequest = (req) => {
    updateData({
      name: req.name || data.name,
      method: req.method || "GET",
      url: req.url || "",
      headers: Array.isArray(req.headers) ? req.headers : [],
      body: req.body || "",
      requestLoadError: null,
    });
    setReqPickerOpen(false);
  };

  const addBlockVar = () => {
    updateData({
      variables: [...variables, { id: `v-${Date.now()}`, key: "", value: "", enabled: true }],
    });
  };

  const updateBlockVar = (idx, patch) => {
    updateData({
      variables: variables.map((v, i) => (i === idx ? { ...v, ...patch } : v)),
    });
  };

  const removeBlockVar = (idx) => {
    updateData({ variables: variables.filter((_, i) => i !== idx) });
  };

  return (
    <div
      className={`pf-block pf-block-http ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""} ${runState?.status ? `pf-state-${runState.status}` : ""}`}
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
          <span className="pf-http-badge-icon">HTTP</span>
          <input
            className="pf-title-input nodrag nopan"
            value={data.name || ""}
            placeholder="Send HTTP Request"
            onChange={(e) => updateData({ name: e.target.value })}
          />
        </div>
        <StatusBadge runState={runState} />
      </div>

      {/* Request Summary / Selector Box */}
      <div className="pf-http-req-wrap nodrag nopan">
        {!hasUrl || data.requestLoadError ? (
          <div
            className="pf-req-error-box"
            onClick={() => setReqPickerOpen((v) => !v)}
            title="Click to select or configure a request"
          >
            <span className="pf-warn-icon">⚠</span>
            <span>{data.requestLoadError || "Select or configure a request"}</span>
          </div>
        ) : (
          <div
            className="pf-req-pill-box"
            onClick={() => actions.openInspector?.(id)}
            title="Click to edit request details"
          >
            <span
              className="pf-method-tag"
              style={{ color: methodColor }}
            >
              {method}
            </span>
            <span className="pf-req-url-text">{data.url}</span>
            <button
              type="button"
              className="pf-req-pick-btn"
              title="Swap request from collection"
              onClick={(e) => {
                e.stopPropagation();
                setReqPickerOpen((v) => !v);
              }}
            >
              ▾
            </button>
          </div>
        )}

        {reqPickerOpen && (
          <div className="pf-req-picker-dropdown">
            <div className="pf-picker-header">
              <span>Select a Request</span>
              <button
                type="button"
                className="pf-link-btn"
                onClick={() => {
                  setReqPickerOpen(false);
                  actions.openInspector?.(id);
                }}
              >
                Edit Inline ↗
              </button>
            </div>
            <div className="pf-picker-list">
              {workspaceRequests.length === 0 ? (
                <div className="pf-picker-empty">No workspace requests loaded. Click "Edit Inline" to type any URL.</div>
              ) : (
                workspaceRequests.map((req) => (
                  <button
                    key={req.id}
                    type="button"
                    className="pf-picker-item"
                    onClick={() => handlePickRequest(req)}
                  >
                    <span className="pf-method-tag" style={{ color: METHOD_COLORS[req.method] || "#939db2" }}>
                      {req.method}
                    </span>
                    <span className="pf-picker-name">{req.name}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Ports section: Send (left) | Success {} & Fail {} (right) */}
      <div className="pf-ports-section">
        <div className="pf-port-row">
          <div className="pf-port-left">
            <Handle
              type="target"
              position={Position.Left}
              id="send"
              className="pf-handle pf-handle-in"
            />
            <span className="pf-port-icon">»</span>
            <span className="pf-port-label">Send</span>
          </div>
          <div className="pf-port-right">
            <span className="pf-port-label">Success</span>
            <span className="pf-port-type">{"{}"}</span>
            <Handle
              type="source"
              position={Position.Right}
              id="success"
              className="pf-handle pf-handle-out pf-handle-success"
            />
          </div>
        </div>
        <div className="pf-port-row">
          <div className="pf-port-left" />
          <div className="pf-port-right">
            <span className="pf-port-label">Fail</span>
            <span className="pf-port-type">{"{}"}</span>
            <Handle
              type="source"
              position={Position.Right}
              id="fail"
              className="pf-handle pf-handle-out pf-handle-fail"
            />
          </div>
        </div>
      </div>

      {/* Extractions chips (if any) */}
      {extractions.length > 0 && (
        <div className="pf-http-extractions">
          {extractions.map((ext) => {
            const live = runState?.extracted?.[ext.variableName];
            return (
              <span key={ext.id || ext.variableName} className="pf-ext-pill" title={`${ext.mode}: ${ext.path || ext.arrayPath}`}>
                {ext.mode === "random" ? "🎲 " : "↳ "}
                {`{{${ext.variableName}}}`}
                {live !== undefined ? ` = ${String(live).slice(0, 12)}` : ""}
              </span>
            );
          })}
        </div>
      )}

      {/* Variables & Environment Bar */}
      <div className="pf-http-meta-bar nodrag nopan">
        <button
          type="button"
          className="pf-meta-btn"
          onClick={() => setVarsOpen((v) => !v)}
        >
          Variables ({variables.length})
        </button>
        <span className="pf-env-chip" title="Active Environment">
          ⊞ {data.environment || "Global (None)"}
        </span>
      </div>

      {varsOpen && (
        <div className="pf-inline-vars nodrag nopan">
          {variables.map((v, idx) => (
            <div key={v.id || idx} className="pf-start-input-row">
              <input
                className="pf-mini-input pf-key-input"
                placeholder="var"
                value={v.key || ""}
                onChange={(e) => updateBlockVar(idx, { key: e.target.value })}
              />
              <input
                className="pf-mini-input pf-val-input"
                placeholder="value"
                value={v.value ?? ""}
                onChange={(e) => updateBlockVar(idx, { value: e.target.value })}
              />
              <button type="button" className="pf-icon-x" onClick={() => removeBlockVar(idx)}>
                ×
              </button>
            </div>
          ))}
          <button type="button" className="pf-add-link" onClick={addBlockVar}>
            + Add variable override
          </button>
        </div>
      )}

      {/* Collapsible Additional settings (3) — exact match to screenshot */}
      <div className="pf-settings-section nodrag nopan">
        <button
          type="button"
          className="pf-settings-toggle"
          onClick={() => updateData({ settingsOpen: !settingsOpen })}
        >
          <span>{settingsOpen ? "−" : "+"} Additional settings (3)</span>
        </button>

        {settingsOpen && (
          <div className="pf-settings-body">
            <div className="pf-setting-field">
              <label className="pf-setting-label">Parse Response</label>
              <select
                className="pf-setting-select"
                value={data.parseResponse || "auto"}
                onChange={(e) => updateData({ parseResponse: e.target.value })}
              >
                <option value="auto">Auto</option>
                <option value="json">JSON</option>
                <option value="text">Text</option>
                <option value="raw">Raw</option>
              </select>
            </div>

            <div className="pf-setting-toggle-row">
              <span className="pf-setting-label">Allow scripts to update environment variables</span>
              <button
                type="button"
                role="switch"
                aria-checked={data.allowEnvUpdates !== false}
                className={`pf-switch ${data.allowEnvUpdates !== false ? "on" : ""}`}
                onClick={() => updateData({ allowEnvUpdates: data.allowEnvUpdates === false })}
              >
                <span className="pf-switch-thumb" />
              </button>
            </div>

            <div className="pf-setting-toggle-row">
              <span className="pf-setting-label">Ignore test failures when routing</span>
              <button
                type="button"
                role="switch"
                aria-checked={data.ignoreTestFailures !== false}
                className={`pf-switch ${data.ignoreTestFailures !== false ? "on" : ""}`}
                onClick={() => updateData({ ignoreTestFailures: data.ignoreTestFailures === false })}
              >
                <span className="pf-switch-thumb" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. EVALUATE BLOCK (exact match to Postman Flows Evaluate TS/FQL block)
 * ========================================================================== */
/**
 * Code and assertion evaluation block supporting TypeScript/JavaScript
 * (`pm.test` / `pm.expect`) and FQL expressions over named block inputs.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
function isTestResultArray(val) {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every((item) => item && typeof item === "object" && typeof item.name === "string" && typeof item.passed === "boolean")
  );
}

/**
 * Output visualization block rendering live JSON trees, raw payloads, or
 * formatted values received on its input handle.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
export function DisplayBlock({ id, data, selected }) {
  const actions = useBlockActions(data);
  const runState = data._runState;
  const [ioTab, setIoTab] = useState("input");
  const [dataMode, setDataMode] = useState("json");
  const [copied, setCopied] = useState(false);

  const updateData = (patch) => actions.updateNodeData?.(id, patch);
  const displayType = data.displayType || "auto";
  const pinned = data.inspectorPinned !== false;
  const showInspector = selected || pinned;

  const incoming = runState?.input;
  const outgoing = runState?.output;
  const hasInput = incoming !== undefined;
  const hasOutput = outgoing !== undefined;
  const activeIoData = ioTab === "input" ? incoming : outgoing;

  const showTestsView =
    displayType === "tests" || (displayType === "auto" && isTestResultArray(incoming));

  const copyData = () => {
    if (activeIoData === undefined) return;
    const text = typeof activeIoData === "string" ? activeIoData : JSON.stringify(activeIoData, null, 2);
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <div className="pf-display-wrapper">
      <div
        className={`pf-block pf-block-display ${selected ? "pf-selected" : ""} ${data.disabled ? "pf-disabled" : ""}`}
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

        <Handle
          type="target"
          position={Position.Left}
          id="in"
          className="pf-handle pf-handle-in"
          style={{ top: 56 }}
        />

        {/* Header */}
        <div className="pf-block-header">
          <div className="pf-header-left">
            <span className="pf-code-icon">&lt;/&gt;</span>
            <span className="pf-block-title">{data.name || "Display"}</span>
          </div>
          <select
            className="pf-inline-select nodrag nopan"
            value={displayType}
            onChange={(e) => updateData({ displayType: e.target.value })}
          >
            <option value="auto">Text (Auto)</option>
            <option value="tests">Tests</option>
            <option value="json">JSON</option>
            <option value="raw">Raw</option>
          </select>
        </div>

        {/* Display Body */}
        <div className="pf-display-body nodrag nopan">
          {!hasInput ? (
            <div className="pf-display-placeholder">
              Connect any block output here and click <strong>Run</strong> to inspect results.
            </div>
          ) : showTestsView && Array.isArray(incoming) ? (
            <div className="pf-tests-view">
              <div className="pf-tests-summary-bar">
                <span className="pf-tests-heading">Tests</span>
                <span
                  className={`pf-tests-count ${
                    incoming.every((t) => t.passed || t.skipped) ? "all-passed" : "has-failed"
                  }`}
                >
                  Passed {incoming.filter((t) => t.passed).length}/{incoming.length}
                </span>
              </div>
              <div className="pf-tests-list">
                {incoming.map((t, idx) => (
                  <div key={idx} className="pf-test-item">
                    <span className={`pf-test-badge ${t.skipped ? "skipped" : t.passed ? "passed" : "failed"}`}>
                      {t.skipped ? "SKIPPED" : t.passed ? "PASSED" : "FAILED"}
                    </span>
                    <span className="pf-test-name">{t.name}</span>
                    {t.error && <div className="pf-test-error">{t.error}</div>}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="pf-display-data-preview">
              <JsonTreeViewer data={incoming} mode={displayType === "raw" ? "raw" : "json"} />
            </div>
          )}
        </div>

        <div className="pf-settings-section">
          <div className="pf-settings-toggle muted">+ Additional settings (0)</div>
        </div>
      </div>

      {/* Attached Input / Output Inspector Panel (exact match to screenshot) */}
      {showInspector && (
        <div
          className={`pf-io-inspector nodrag nopan ${selected ? "pf-io-selected" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="pf-io-tabs">
            <button
              type="button"
              className={`pf-io-tab ${ioTab === "input" ? "active" : ""}`}
              onClick={() => setIoTab("input")}
            >
              Input
              {hasInput && <span className="pf-io-dot" />}
            </button>
            <button
              type="button"
              className={`pf-io-tab ${ioTab === "output" ? "active" : ""}`}
              onClick={() => setIoTab("output")}
            >
              Output
              {hasOutput && <span className="pf-io-dot" />}
            </button>
            <button
              type="button"
              className={`pf-io-pin ${pinned ? "pinned" : ""}`}
              title={pinned ? "Unpin inspector" : "Pin inspector"}
              onClick={() => updateData({ inspectorPinned: !pinned })}
            >
              📌
            </button>
          </div>

          <div className="pf-io-toolbar">
            <span className="pf-io-data-label">▾ Data</span>
            <div className="pf-io-toolbar-right">
              <select
                className="pf-io-mode-select"
                value={dataMode}
                onChange={(e) => setDataMode(e.target.value)}
              >
                <option value="json">JSON</option>
                <option value="raw">Raw</option>
              </select>
              <button type="button" className="pf-io-copy" onClick={copyData} title="Copy data">
                {copied ? "✓" : "❐"}
              </button>
            </div>
          </div>

          <div className="pf-io-body">
            <JsonTreeViewer data={activeIoData} mode={dataMode} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 5. IF / CONDITION BLOCK
 * ========================================================================== */
/**
 * Conditional branching (`If`) block routing execution to True or False
 * output handles based on an expression or comparison rule.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
/**
 * Variable assignment/lookup block (`Create Variable` / `Get Variable`) for
 * reading or writing shared flow-scoped variables.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
/**
 * Timing block that pauses flow execution for a configurable duration in milliseconds.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
/**
 * Console logging block that records evaluated expressions or messages to the
 * Flows Studio execution log.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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
/**
 * Sticky-note text annotation block for documenting sections of a flow canvas.
 *
 * @param {{ id: string, data: object, selected?: boolean }} props
 * @returns {JSX.Element}
 */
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

/**
 * React Flow `nodeTypes` registry mapping block type keys to their components.
 *
 * @type {Record<string, React.ComponentType<{ id: string, data: object, selected?: boolean }>>}
 */
export const FLOW_NODE_TYPES = {
  start: StartBlock,
  httpRequest: HttpRequestBlock,
  evaluate: EvaluateBlock,
  display: DisplayBlock,
  condition: ConditionBlock,
  variable: VariableBlock,
  delay: DelayBlock,
  log: LogBlock,
  annotation: AnnotationBlock,
};
