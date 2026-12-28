import React from "react";
import { FlowsInspectorTab } from "./FlowsInspectorTab.jsx";

export function FlowsRightDrawer({
  activeFlow,
  mutateActiveFlow,
  rightDrawer,
  setRightDrawer,
  selectedNode,
  selectedRunState,
  updateNodeData,
  deleteNode,
  duplicateNode,
  toggleDisableNode,
  newVarKey,
  setNewVarKey,
  newVarVal,
  setNewVarVal,
  liveVars,
  requestSearch,
  setRequestSearch,
  filteredWorkspaceReqs,
  refreshWorkspaceRequests,
  addBlock,
  runLogs,
  setRunLogs,
  runHistory,
  setSelectedNodeId,
}) {
  return (
    <>
        {/* ==================== RIGHT VERTICAL FLOATING DOCK ==================== */}
        <aside className="pf-right-dock" aria-label="Flow panels">
          <button
            type="button"
            className={`pf-dock-icon-btn ${rightDrawer === "variables" ? "active" : ""}`}
            title="Flow Settings & Variables"
            onClick={() => setRightDrawer((cur) => (cur === "variables" ? null : "variables"))}
          >
            ⚙
          </button>
          <button
            type="button"
            className={`pf-dock-icon-btn ${rightDrawer === "inspector" ? "active" : ""}`}
            title="Block Inspector"
            onClick={() => setRightDrawer((cur) => (cur === "inspector" ? null : "inspector"))}
          >
            ◧
          </button>
          <button
            type="button"
            className={`pf-dock-icon-btn ${rightDrawer === "requests" ? "active" : ""}`}
            title="Workspace Requests"
            onClick={() => setRightDrawer((cur) => (cur === "requests" ? null : "requests"))}
          >
            ▤
          </button>
          <button
            type="button"
            className={`pf-dock-icon-btn ${rightDrawer === "console" ? "active" : ""}`}
            title="Console & Run History"
            onClick={() => setRightDrawer((cur) => (cur === "console" ? null : "console"))}
          >
            ▸_
          </button>
        </aside>

        {/* ==================== RIGHT SLIDE-OVER DRAWER ==================== */}
        {rightDrawer && (
          <aside className="pf-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="pf-drawer-header">
              <span className="pf-drawer-title">
                {rightDrawer === "inspector" && (selectedNode ? `Inspect: ${selectedNode.data?.name || selectedNode.type}` : "Block Inspector")}
                {rightDrawer === "variables" && "Flow Variables & Settings"}
                {rightDrawer === "requests" && "Workspace Requests"}
                {rightDrawer === "console" && "Console & Runs"}
              </span>
              <button type="button" className="pf-icon-x" onClick={() => setRightDrawer(null)}>
                ×
              </button>
            </div>

            <div className="pf-drawer-body">
              {/* INSPECTOR DRAWER */}
              {rightDrawer === "inspector" && (
                <FlowsInspectorTab
                  selectedNode={selectedNode}
                  selectedRunState={selectedRunState}
                  updateNodeData={updateNodeData}
                  deleteNode={deleteNode}
                  duplicateNode={duplicateNode}
                  toggleDisableNode={toggleDisableNode}
                />
              )}
              {rightDrawer === "variables" && (
                <div className="pf-vars-drawer">
                  <div className="pf-field">
                    <label>Demo Backend (Social Flow)</label>
                    <div className="pf-demo-card">
                      <div>
                        <div className="pf-demo-status">
                          <span className={`pf-status-dot ${demoServer.running ? "on" : ""}`} />
                          {demoServer.running ? `Running (${demoServer.url})` : "Stopped"}
                        </div>
                        <div className="pf-demo-sub">Local mock server for Social App User Flow</div>
                      </div>
                      <button
                        type="button"
                        className="pf-btn-secondary"
                        disabled={demoBusy}
                        onClick={handleToggleDemoServer}
                      >
                        {demoBusy ? "..." : demoServer.running ? "Stop" : "Start"}
                      </button>
                    </div>
                  </div>

                  <div className="pf-field">
                    <label>Flow Variables</label>
                    {Object.entries(activeFlow.variables || {}).map(([k, v]) => (
                      <div key={k} className="pf-var-edit-row">
                        <span className="pf-var-key">{`{{${k}}}`}</span>
                        <input
                          className="pf-input"
                          value={String(v ?? "")}
                          onChange={(e) =>
                            mutateActiveFlow((f) => ({
                              ...f,
                              variables: { ...(f.variables || {}), [k]: e.target.value },
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="pf-icon-x"
                          onClick={() =>
                            mutateActiveFlow((f) => {
                              const next = { ...(f.variables || {}) };
                              delete next[k];
                              return { ...f, variables: next };
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}

                    <div className="pf-var-add-row">
                      <input
                        className="pf-input"
                        placeholder="key"
                        value={newVarKey}
                        onChange={(e) => setNewVarKey(e.target.value)}
                      />
                      <input
                        className="pf-input"
                        placeholder="value"
                        value={newVarVal}
                        onChange={(e) => setNewVarVal(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pf-btn-secondary"
                        onClick={() => {
                          const k = newVarKey.trim();
                          if (!k) return;
                          mutateActiveFlow((f) => ({
                            ...f,
                            variables: { ...(f.variables || {}), [k]: newVarVal },
                          }));
                          setNewVarKey("");
                          setNewVarVal("");
                        }}
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {Object.keys(liveVars).length > 0 && (
                    <div className="pf-field">
                      <label>Live Runtime Variables</label>
                      <div className="pf-drawer-json-box">
                        <JsonTreeViewer data={liveVars} mode="json" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* WORKSPACE REQUESTS DRAWER */}
              {rightDrawer === "requests" && (
                <div className="pf-requests-drawer">
                  <input
                    className="pf-input"
                    placeholder="Filter workspace requests..."
                    value={requestSearch}
                    onChange={(e) => setRequestSearch(e.target.value)}
                  />
                  <div className="pf-req-drawer-list">
                    {filteredWorkspaceReqs.length === 0 ? (
                      <div className="pf-drawer-empty">No workspace requests found.</div>
                    ) : (
                      filteredWorkspaceReqs.map((req) => (
                        <button
                          key={req.id}
                          type="button"
                          className="pf-req-drawer-item"
                          onClick={() =>
                            addBlock("httpRequest", {
                              name: req.name,
                              method: req.method,
                              url: req.url,
                              headers: req.headers,
                              body: req.body,
                              variables: [],
                              environment: "Global (None)",
                              parseResponse: "auto",
                              allowEnvUpdates: true,
                              ignoreTestFailures: true,
                              settingsOpen: false,
                              extractions: [],
                            })
                          }
                        >
                          <div className="pf-req-drawer-top">
                            <span className={`pf-method-pill m-${req.method.toLowerCase()}`}>{req.method}</span>
                            <span className="pf-req-drawer-name">{req.name}</span>
                          </div>
                          <div className="pf-req-drawer-url">{req.url || req.collectionName}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* CONSOLE & RUN HISTORY DRAWER */}
              {rightDrawer === "console" && (
                <div className="pf-console-drawer">
                  <div className="pf-field">
                    <label>Recent Runs ({runHistory.length})</label>
                    {runHistory.length === 0 ? (
                      <div className="pf-drawer-empty">No runs yet. Click Run on the bottom toolbar.</div>
                    ) : (
                      <div className="pf-run-history-list">
                        {runHistory.map((r) => (
                          <div key={r.id} className="pf-run-hist-row">
                            <span className={`pf-run-badge ${r.ok ? "passed" : "failed"}`}>
                              {r.ok ? "PASSED" : "FAILED"}
                            </span>
                            <span>{r.timestamp}</span>
                            <span className="pf-muted">
                              {r.executedNodes} blocks · {r.durationMs}ms
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pf-field">
                    <label>Console Logs ({runLogs.length})</label>
                    {runLogs.length === 0 ? (
                      <div className="pf-drawer-empty">No console output.</div>
                    ) : (
                      <div className="pf-console-logs">
                        {runLogs.map((l, idx) => (
                          <div key={idx} className={`pf-log-line lvl-${l.level || "log"}`}>
                            <span className="pf-log-src">[{l.nodeName}]</span> {l.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}

    </>
  );
}
