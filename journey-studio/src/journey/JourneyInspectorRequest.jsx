import React from "react";

export function JourneyInspectorRequest({
  inspectorTab,
  selectedNode,
  updateSelectedNodeData,
  availableVariables,
  liveVars,
  activeJourney,
  discoveredPaths,
}) {
  return (
    <>
              {inspectorTab === "request" && (
                <div className="js-form">
                  <label className="js-label">Step Name</label>
                  <input
                    type="text"
                    className="js-input"
                    value={selectedNode.data?.name || ""}
                    onChange={(e) => updateSelectedNodeData({ name: e.target.value })}
                  />

                  <label className="js-label">Method &amp; URL</label>
                  <div className="js-row">
                    <select
                      className="js-select"
                      style={{ width: 92 }}
                      value={selectedNode.data?.method || "GET"}
                      onChange={(e) => updateSelectedNodeData({ method: e.target.value })}
                    >
                      {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      className="js-input"
                      value={selectedNode.data?.url || ""}
                      onChange={(e) => updateSelectedNodeData({ url: e.target.value })}
                      placeholder="{{baseUrl}}/api/posts/{{postId}}"
                    />
                  </div>

                  {availableVariables.length > 0 && (
                    <div className="js-upstream-box">
                      <div className="js-label">Reuse Upstream Variables (click to insert into URL)</div>
                      <div className="js-chip-wrap">
                        {availableVariables.map((v) => (
                          <button
                            key={v.name}
                            type="button"
                            className="js-var-chip"
                            title={`From ${v.source}${v.value !== undefined ? ` (${v.value})` : ""}`}
                            onClick={() =>
                              updateSelectedNodeData({
                                url: `${selectedNode.data?.url || ""}{{${v.name}}}`,
                              })
                            }
                          >
                            {v.mode === "random" ? "🎲 " : ""}
                            {`{{${v.name}}}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="js-section-head">
                    <label className="js-label">Headers</label>
                    <button
                      type="button"
                      className="js-btn js-btn-ghost js-btn-xs"
                      onClick={() =>
                        updateSelectedNodeData({
                          headers: [...(selectedNode.data?.headers || []), { key: "", value: "", enabled: true }],
                        })
                      }
                    >
                      + Header
                    </button>
                  </div>
                  {(selectedNode.data?.headers || []).map((h, idx) => (
                    <div key={idx} className="js-row">
                      <input
                        type="text"
                        className="js-input js-input-sm"
                        placeholder="Header"
                        value={h.key || ""}
                        onChange={(e) => {
                          const next = [...(selectedNode.data?.headers || [])];
                          next[idx] = { ...next[idx], key: e.target.value };
                          updateSelectedNodeData({ headers: next });
                        }}
                      />
                      <input
                        type="text"
                        className="js-input js-input-sm"
                        placeholder="Bearer {{token}}"
                        value={h.value || ""}
                        onChange={(e) => {
                          const next = [...(selectedNode.data?.headers || [])];
                          next[idx] = { ...next[idx], value: e.target.value };
                          updateSelectedNodeData({ headers: next });
                        }}
                      />
                      <button
                        type="button"
                        className="js-btn js-btn-ghost js-btn-xs"
                        onClick={() => {
                          const next = (selectedNode.data?.headers || []).filter((_, i) => i !== idx);
                          updateSelectedNodeData({ headers: next });
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}

                  <label className="js-label">JSON Body</label>
                  <textarea
                    className="js-textarea"
                    rows={5}
                    value={selectedNode.data?.body || ""}
                    onChange={(e) => updateSelectedNodeData({ body: e.target.value })}
                    placeholder='{"text": "Comment on {{postTitle}}"}'
                  />
                </div>
              )}

              {inspectorTab === "extract" && (
                <div className="js-form">
                  <p className="js-help">
                    Extract properties from this API&apos;s JSON response to reuse in downstream steps. Use{" "}
                    <strong>Random Array Item</strong> to pick a random ID from a list response!
                  </p>

                  {(selectedNode.data?.extractions || []).map((rule, idx) => (
                    <div key={rule.id || idx} className="js-rule-card">
                      <div className="js-row">
                        <input
                          type="text"
                          className="js-input js-input-sm"
                          placeholder="Variable name (e.g. postId)"
                          value={rule.variableName || ""}
                          onChange={(e) => {
                            const next = [...(selectedNode.data?.extractions || [])];
                            next[idx] = { ...next[idx], variableName: e.target.value };
                            updateSelectedNodeData({ extractions: next });
                          }}
                        />
                        <select
                          className="js-select js-input-sm"
                          value={rule.mode || "exact"}
                          onChange={(e) => {
                            const next = [...(selectedNode.data?.extractions || [])];
                            next[idx] = { ...next[idx], mode: e.target.value };
                            updateSelectedNodeData({ extractions: next });
                          }}
                        >
                          <option value="exact">Exact Path</option>
                          <option value="random">🎲 Random Array Item</option>
                          <option value="first">First Array Item</option>
                          <option value="last">Last Array Item</option>
                          <option value="index">Array Index</option>
                        </select>
                        <button
                          type="button"
                          className="js-btn js-btn-ghost js-btn-xs"
                          onClick={() => {
                            const next = (selectedNode.data?.extractions || []).filter((_, i) => i !== idx);
                            updateSelectedNodeData({ extractions: next });
                          }}
                        >
                          ✕
                        </button>
                      </div>

                      {rule.mode === "exact" ? (
                        <input
                          type="text"
                          className="js-input js-input-sm"
                          placeholder="JSON path (e.g. token or user.id)"
                          value={rule.path || ""}
                          onChange={(e) => {
                            const next = [...(selectedNode.data?.extractions || [])];
                            next[idx] = { ...next[idx], path: e.target.value };
                            updateSelectedNodeData({ extractions: next });
                          }}
                        />
                      ) : (
                        <div className="js-row">
                          <input
                            type="text"
                            className="js-input js-input-sm"
                            placeholder="Array path (e.g. posts)"
                            value={rule.arrayPath || ""}
                            onChange={(e) => {
                              const next = [...(selectedNode.data?.extractions || [])];
                              next[idx] = { ...next[idx], arrayPath: e.target.value };
                              updateSelectedNodeData({ extractions: next });
                            }}
                          />
                          <input
                            type="text"
                            className="js-input js-input-sm"
                            placeholder="Item field (e.g. id)"
                            value={rule.itemPath || ""}
                            onChange={(e) => {
                              const next = [...(selectedNode.data?.extractions || [])];
                              next[idx] = { ...next[idx], itemPath: e.target.value };
                              updateSelectedNodeData({ extractions: next });
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ))}

                  <button
                    type="button"
                    className="js-btn js-btn-secondary"
                    onClick={() =>
                      handleQuickExtract({
                        variableName: `var${(selectedNode.data?.extractions || []).length + 1}`,
                        mode: "exact",
                        path: "",
                      })
                    }
                  >
                    + Add Extraction Rule
                  </button>
                </div>
              )}

    </>
  );
}
