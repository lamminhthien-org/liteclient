import React, { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { METHOD_COLORS, useBlockActions, StatusBadge } from "./blockShared.jsx";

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
