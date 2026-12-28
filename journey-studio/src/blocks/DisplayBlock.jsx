import React, { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { BlockFloatingToolbar } from "./BlockFloatingToolbar.jsx";
import { JsonTreeViewer } from "./JsonTreeViewer.jsx";
import { useBlockActions, StatusBadge } from "./blockShared.jsx";

function isTestResultArray(val) {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every((item) => item && typeof item === "object" && typeof item.name === "string" && typeof item.passed === "boolean")
  );
}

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
