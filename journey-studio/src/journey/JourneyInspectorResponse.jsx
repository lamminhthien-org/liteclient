import React from "react";

export function JourneyInspectorResponse({
  inspectorTab,
  selectedNode,
  selectedRunState,
  discoveredPaths,
  handleQuickExtract,
  handleRunSingleStep,
  isRunning,
  selectedNodeScript,
}) {
  return (
    <>
              {inspectorTab === "response" && (
                <div className="js-form">
                  {!selectedRunState?.response && !selectedRunState?.error ? (
                    <div className="js-help">
                      This step hasn&apos;t run yet. Click <strong>▶ Run Step</strong> above or{" "}
                      <strong>▶ Run Journey</strong> to capture its live HTTP status, assertions, and JSON response.
                    </div>
                  ) : (
                    <>
                      <div className="js-resp-meta">
                        <span className={`js-status-pill ${selectedRunState.status}`}>
                          {selectedRunState.httpStatus
                            ? `HTTP ${selectedRunState.httpStatus} · ${selectedRunState.durationMs}ms`
                            : `Error · ${selectedRunState.durationMs ?? 0}ms`}
                        </span>
                      </div>

                      {selectedRunState.resolvedUrl && (
                        <div className="js-resolved-url" title={selectedRunState.resolvedUrl}>
                          <span className="js-method-mini">{selectedRunState.method || selectedNode.data?.method}</span>
                          <code>{selectedRunState.resolvedUrl}</code>
                        </div>
                      )}

                      {selectedRunState.error && (
                        <div className="js-demo-note-err">{selectedRunState.error}</div>
                      )}

                      {Array.isArray(selectedRunState.assertions) && selectedRunState.assertions.length > 0 && (
                        <div className="js-picker-section">
                          <div className="js-label">Assertions</div>
                          {selectedRunState.assertions.map((a, idx) => (
                            <div key={idx} className={`js-assert-row ${a.passed ? "passed" : "failed"}`}>
                              <span>{a.passed ? "✓" : "✕"}</span>
                              <span>{a.label}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {Array.isArray(selectedRunState.extractions) && selectedRunState.extractions.length > 0 && (
                        <div className="js-picker-section">
                          <div className="js-label">Extracted Variables</div>
                          {selectedRunState.extractions.map((ext, idx) => (
                            <div key={idx} className={`js-assert-row ${ext.ok ? "passed" : "failed"}`}>
                              <span>{ext.ok ? "✓" : "✕"}</span>
                              <code>{`{{${ext.rule?.variableName}}}`}</code>
                              <span className="js-muted">
                                {ext.ok ? `= ${String(ext.value).slice(0, 32)}` : ext.error}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {discoveredPaths.arrayItems.length > 0 && (
                        <div className="js-picker-section">
                          <div className="js-label">Array Properties (pick random or first element)</div>
                          {discoveredPaths.arrayItems.map((item) => (
                            <div key={item.label} className="js-picker-row">
                              <div className="js-picker-info">
                                <code>{item.label}</code>
                                <span className="js-muted">
                                  ({item.arrayLength} items · e.g. {String(item.sampleValue)})
                                </span>
                              </div>
                              <div className="js-picker-actions">
                                <button
                                  type="button"
                                  className="js-btn js-btn-primary js-btn-xs"
                                  onClick={() =>
                                    handleQuickExtract({
                                      variableName: item.itemPath ? `random_${item.itemPath}` : "randomItem",
                                      mode: "random",
                                      arrayPath: item.arrayPath,
                                      itemPath: item.itemPath,
                                    })
                                  }
                                >
                                  🎲 Random
                                </button>
                                <button
                                  type="button"
                                  className="js-btn js-btn-ghost js-btn-xs"
                                  onClick={() =>
                                    handleQuickExtract({
                                      variableName: item.itemPath ? `first_${item.itemPath}` : "firstItem",
                                      mode: "first",
                                      arrayPath: item.arrayPath,
                                      itemPath: item.itemPath,
                                    })
                                  }
                                >
                                  First
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {discoveredPaths.exact.length > 0 && (
                        <div className="js-picker-section">
                          <div className="js-label">Output Properties (click to extract)</div>
                          {discoveredPaths.exact.slice(0, 14).map((item) => (
                            <div key={item.path} className="js-picker-row">
                              <div className="js-picker-info">
                                <code>{item.path}</code>
                                <span className="js-muted">= {String(item.sampleValue).slice(0, 26)}</span>
                              </div>
                              <button
                                type="button"
                                className="js-btn js-btn-ghost js-btn-xs"
                                onClick={() =>
                                  handleQuickExtract({
                                    variableName: item.path.split(".").pop(),
                                    mode: "exact",
                                    path: item.path,
                                  })
                                }
                              >
                                + Extract
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="js-label">Raw Response Body</div>
                      <pre className="js-code-block js-resp-pre">{selectedRunState.response.bodyText}</pre>
                    </>
                  )}
                </div>
              )}

              {inspectorTab === "script" && (
                <div className="js-form">
                  <p className="js-help">
                    Auto-generated Postman <strong>Post-response (Tests)</strong> script for this step:
                  </p>
                  <pre className="js-code-block">{selectedNodeScript}</pre>
                </div>
              )}
    </>
  );
}
