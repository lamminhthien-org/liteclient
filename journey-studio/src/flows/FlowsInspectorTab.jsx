import React from "react";
import { JsonTreeViewer } from "../blocks/JsonTreeViewer.jsx";

export function FlowsInspectorTab({
  selectedNode,
  selectedRunState,
  updateNodeData,
  deleteNode,
  duplicateNode,
  toggleDisableNode,
}) {
  return (
    <>
              {rightDrawer === "inspector" && !selectedNode && (
                <div className="pf-drawer-empty">Select any block on the canvas to edit its full configuration and inspect live I/O.</div>
              )}

              {rightDrawer === "inspector" && selectedNode && (
                <div className="pf-inspector-content">
                  {selectedNode.type === "httpRequest" && (
                    <>
                      <div className="pf-field">
                        <label>Block Name</label>
                        <input
                          className="pf-input"
                          value={selectedNode.data?.name || ""}
                          onChange={(e) => updateNodeData(selectedNode.id, { name: e.target.value })}
                        />
                      </div>
                      <div className="pf-field-row">
                        <div className="pf-field" style={{ width: 100 }}>
                          <label>Method</label>
                          <select
                            className="pf-input"
                            value={selectedNode.data?.method || "GET"}
                            onChange={(e) => updateNodeData(selectedNode.id, { method: e.target.value })}
                          >
                            {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((m) => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </select>
                        </div>
                        <div className="pf-field" style={{ flex: 1 }}>
                          <label>URL</label>
                          <input
                            className="pf-input"
                            placeholder="https://postman-echo.com/post"
                            value={selectedNode.data?.url || ""}
                            onChange={(e) => updateNodeData(selectedNode.id, { url: e.target.value })}
                          />
                        </div>
                      </div>

                      <div className="pf-field">
                        <label>Headers (JSON or Key: Value lines)</label>
                        <textarea
                          className="pf-textarea"
                          rows={3}
                          placeholder="Content-Type: application/json"
                          value={(selectedNode.data?.headers || [])
                            .map((h) => `${h.key}: ${h.value}`)
                            .join("\n")}
                          onChange={(e) => {
                            const headers = e.target.value
                              .split("\n")
                              .map((line) => {
                                const idx = line.indexOf(":");
                                if (idx === -1) return null;
                                return {
                                  key: line.slice(0, idx).trim(),
                                  value: line.slice(idx + 1).trim(),
                                  enabled: true,
                                };
                              })
                              .filter((h) => h && h.key);
                            updateNodeData(selectedNode.id, { headers });
                          }}
                        />
                      </div>

                      <div className="pf-field">
                        <label>Request Body</label>
                        <textarea
                          className="pf-textarea"
                          rows={5}
                          placeholder='{"key": "value"}'
                          value={selectedNode.data?.body || ""}
                          onChange={(e) => updateNodeData(selectedNode.id, { body: e.target.value })}
                        />
                      </div>

                      <div className="pf-field">
                        <div className="pf-field-head">
                          <label>Quick Variable Extractions ({(selectedNode.data?.extractions || []).length})</label>
                          <button
                            type="button"
                            className="pf-link-btn"
                            onClick={() => {
                              const exts = Array.isArray(selectedNode.data?.extractions)
                                ? selectedNode.data.extractions
                                : [];
                              updateNodeData(selectedNode.id, {
                                extractions: [
                                  ...exts,
                                  {
                                    id: `ext-${Date.now()}`,
                                    variableName: `var${exts.length + 1}`,
                                    source: "body",
                                    mode: "exact",
                                    path: "",
                                  },
                                ],
                              });
                            }}
                          >
                            + Add
                          </button>
                        </div>
                        {(selectedNode.data?.extractions || []).map((ext, idx) => (
                          <div key={ext.id || idx} className="pf-ext-editor-row">
                            <input
                              className="pf-input"
                              placeholder="varName"
                              value={ext.variableName || ""}
                              onChange={(e) => {
                                const next = selectedNode.data.extractions.map((item, i) =>
                                  i === idx ? { ...item, variableName: e.target.value } : item
                                );
                                updateNodeData(selectedNode.id, { extractions: next });
                              }}
                            />
                            <select
                              className="pf-input"
                              value={ext.mode || "exact"}
                              onChange={(e) => {
                                const next = selectedNode.data.extractions.map((item, i) =>
                                  i === idx ? { ...item, mode: e.target.value } : item
                                );
                                updateNodeData(selectedNode.id, { extractions: next });
                              }}
                            >
                              <option value="exact">Exact</option>
                              <option value="random">🎲 Random</option>
                              <option value="first">First</option>
                              <option value="last">Last</option>
                            </select>
                            <input
                              className="pf-input"
                              placeholder={ext.mode === "exact" ? "json.path" : "arrayPath"}
                              value={ext.mode === "exact" ? ext.path || "" : ext.arrayPath || ""}
                              onChange={(e) => {
                                const next = selectedNode.data.extractions.map((item, i) =>
                                  i === idx
                                    ? ext.mode === "exact"
                                      ? { ...item, path: e.target.value }
                                      : { ...item, arrayPath: e.target.value }
                                    : item
                                );
                                updateNodeData(selectedNode.id, { extractions: next });
                              }}
                            />
                            <button
                              type="button"
                              className="pf-icon-x"
                              onClick={() => {
                                updateNodeData(selectedNode.id, {
                                  extractions: selectedNode.data.extractions.filter((_, i) => i !== idx),
                                });
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {selectedRunState && (
                    <div className="pf-field">
                      <label>Last Run Output</label>
                      <div className="pf-drawer-json-box">
                        <JsonTreeViewer data={selectedRunState.output} mode="json" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* VARIABLES & SETTINGS DRAWER */}
    </>
  );
}
