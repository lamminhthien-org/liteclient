import React from "react";
import { JourneyInspectorRequest } from "./JourneyInspectorRequest.jsx";
import { JourneyInspectorResponse } from "./JourneyInspectorResponse.jsx";

export function JourneyInspector({
  selectedNode,
  selectedRunState,
  inspectorTab,
  setInspectorTab,
  updateSelectedNodeData,
  deleteSelectedNode,
  availableVariables,
  liveVars,
  activeJourney,
  discoveredPaths,
  handleQuickExtract,
  handleRunSingleStep,
  isRunning,
  selectedNodeScript,
}) {
  if (!selectedNode) return null;

  return (
          <aside className="js-inspector">
            <div className="js-inspector-head">
              <strong>{selectedNode.data?.name || "Step Inspector"}</strong>
              <div className="js-inspector-head-actions">
                <button
                  type="button"
                  className="js-btn js-btn-run js-btn-xs"
                  onClick={handleRunSingleStep}
                  disabled={isRunning}
                  title="Run just this API step with current variables"
                >
                  ▶ Run Step
                </button>
                <button
                  type="button"
                  className="js-btn js-btn-danger js-btn-xs"
                  onClick={deleteSelectedNode}
                  title="Delete step"
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="js-btn js-btn-ghost js-btn-xs"
                  onClick={() => setSelectedNodeId(null)}
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="js-inspector-tabs">
              {[
                { id: "request", label: "Request" },
                { id: "extract", label: `Extract (${(selectedNode.data?.extractions || []).length})` },
                {
                  id: "response",
                  label: selectedRunState?.httpStatus
                    ? `Response · ${selectedRunState.httpStatus}`
                    : selectedRunState?.status === "failed"
                    ? "Response · ERR"
                    : "Response",
                },
                { id: "script", label: "Script" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`js-tab-btn ${inspectorTab === t.id ? "active" : ""}`}
                  onClick={() => setInspectorTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="js-inspector-body">
              <JourneyInspectorRequest
                inspectorTab={inspectorTab}
                selectedNode={selectedNode}
                updateSelectedNodeData={updateSelectedNodeData}
                availableVariables={availableVariables}
                liveVars={liveVars}
                activeJourney={activeJourney}
                discoveredPaths={discoveredPaths}
              />
              <JourneyInspectorResponse
                inspectorTab={inspectorTab}
                selectedNode={selectedNode}
                selectedRunState={selectedRunState}
                discoveredPaths={discoveredPaths}
                handleQuickExtract={handleQuickExtract}
                handleRunSingleStep={handleRunSingleStep}
                isRunning={isRunning}
                selectedNodeScript={selectedNodeScript}
              />
            </div>
          </aside>
  );
}
