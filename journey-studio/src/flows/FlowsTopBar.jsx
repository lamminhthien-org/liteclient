import React from "react";

export function FlowsTopBar({
  engine,
  flows,
  activeFlow,
  activeFlowId,
  setActiveFlowId,
  setSelectedNodeId,
  mutateActiveFlow,
  showFlowMenu,
  setShowFlowMenu,
  showMoreMenu,
  setShowMoreMenu,
  demoServer,
  demoBusy,
  handleToggleDemoServer,
  handleCreateNewFlow,
  handleLoadPreset,
  handleDeleteCurrentFlow,
  handleDeployToCollection,
  handleShareFlowJson,
  handleExportPostmanCollection,
  handleAutoLayout,
  handleUndo,
  handleRedo,
  undoStack,
  redoStack,
  rightDrawer,
  setRightDrawer,
}) {
  return (
    <header className="pf-topbar">
        <div className="pf-topbar-left">
          <div className="pf-flow-switcher" onClick={(e) => e.stopPropagation()}>
            <input
              className="pf-flow-name-input"
              value={activeFlow.name || ""}
              onChange={(e) => mutateActiveFlow((f) => ({ ...f, name: e.target.value }))}
              aria-label="Flow name"
            />
            <button
              type="button"
              className="pf-topbar-icon-btn"
              title="Switch or create Flow"
              onClick={() => setShowFlowMenu((v) => !v)}
            >
              ▾
            </button>
            {showFlowMenu && (
              <div className="pf-dropdown-menu pf-flow-list-menu">
                <div className="pf-dropdown-header">Flows ({flows.length})</div>
                {flows.map((fl) => (
                  <button
                    key={fl.id}
                    type="button"
                    className={`pf-dropdown-item ${fl.id === activeFlow.id ? "active" : ""}`}
                    onClick={() => {
                      setActiveFlowId(fl.id);
                      setSelectedNodeId(null);
                      setRunStates({});
                      setShowFlowMenu(false);
                      setTimeout(() => reactFlow.fitView({ padding: 0.16, duration: 250 }), 40);
                    }}
                  >
                    <span className="pf-flow-dot" />
                    <span className="pf-dropdown-label">{fl.name || "Untitled Flow"}</span>
                    <span className="pf-dropdown-meta">{(fl.nodes || []).length}</span>
                  </button>
                ))}
                <div className="pf-dropdown-sep" />
                <button type="button" className="pf-dropdown-item accent" onClick={handleCreateNewFlow}>
                  + New Flow
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="pf-topbar-right" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="pf-topbar-icon-btn"
            title="Flow Console"
            onClick={() => setRightDrawer((cur) => (cur === "console" ? null : "console"))}
          >
            ◫
          </button>
          <button
            type="button"
            className="pf-topbar-icon-btn"
            title="Add Request from Collections"
            onClick={() => setRightDrawer((cur) => (cur === "requests" ? null : "requests"))}
          >
            ⊞
          </button>
          <button
            type="button"
            className="pf-btn-deploy"
            title="Save HTTP Request blocks to a Local Collection"
            onClick={handleDeployToCollection}
          >
            Deploy
          </button>
          <div className="pf-share-group">
            <button
              type="button"
              className="pf-btn-share"
              title="Copy Flow JSON"
              onClick={handleShareFlowJson}
            >
              Share
            </button>
            <button
              type="button"
              className="pf-btn-link"
              title="Export Postman v2.1 Collection"
              onClick={handleExportPostmanCollection}
            >
              🔗
            </button>
          </div>
          <div className="pf-more-wrap">
            <button
              type="button"
              className="pf-topbar-icon-btn"
              title="More options"
              onClick={() => setShowMoreMenu((v) => !v)}
            >
              ⋯
            </button>
            {showMoreMenu && (
              <div className="pf-dropdown-menu pf-dropdown-right">
                <button type="button" className="pf-dropdown-item" onClick={() => handleLoadPreset("echo")}>
                  Load Echo + Evaluate Template
                </button>
                <button type="button" className="pf-dropdown-item" onClick={() => handleLoadPreset("social")}>
                  Load Social App User Flow (Demo)
                </button>
                <button type="button" className="pf-dropdown-item" onClick={handleExportPostmanCollection}>
                  Export Postman v2.1 Collection
                </button>
                <div className="pf-dropdown-sep" />
                <button type="button" className="pf-dropdown-item danger" onClick={handleDeleteCurrentFlow}>
                  Delete Current Flow
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

  );
}
