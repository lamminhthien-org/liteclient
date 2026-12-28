import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { FLOW_NODE_TYPES } from "./blocks/FlowBlocks.jsx";
import { BLOCK_CATALOG, flattenWorkspaceRequests } from "./flows/flowConstants.js";
import { useFlowMutations } from "./flows/useFlowMutations.js";
import { useFlowRunner } from "./flows/useFlowRunner.js";
import { FlowsTopBar } from "./flows/FlowsTopBar.jsx";
import { FlowsRightDrawer } from "./flows/FlowsRightDrawer.jsx";
import { FlowsBottomToolbar } from "./flows/FlowsBottomToolbar.jsx";

function FlowsStudioInner({ engine, host }) {
  const reactFlow = useReactFlow();
  const canvasRef = useRef(null);

  const [flows, setFlows] = useState(() => {
    const saved = engine.loadFlows();
    if (saved.length > 0) return saved;
    const echo = engine.createEchoDemoFlow();
    const social = engine.createSocialDemoFlow("http://127.0.0.1:4010");
    engine.saveFlows([echo, social]);
    return [echo, social];
  });

  const [activeFlowId, setActiveFlowId] = useState(() => flows[0]?.id || "");
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [rightDrawer, setRightDrawer] = useState(null); // null | "inspector" | "console" | "variables" | "requests"
  const [showFlowMenu, setShowFlowMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showBlockPicker, setShowBlockPicker] = useState(false);
  const [blockSearch, setBlockSearch] = useState("");
  const [showRunOptions, setShowRunOptions] = useState(false);
  const [stepDelayMs, setStepDelayMs] = useState(0);
  const [stopOnError, setStopOnError] = useState(false);

  // Undo / Redo stacks per session
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // Workspace requests & demo server
  const [workspaceRequests, setWorkspaceRequests] = useState([]);
  const [requestSearch, setRequestSearch] = useState("");
  const [demoServer, setDemoServer] = useState({ running: false, url: null, port: null, embedded: true });
  const [demoBusy, setDemoBusy] = useState(false);

  // Live Run State
  const [isRunning, setIsRunning] = useState(false);
  const [runStates, setRunStates] = useState({});
  const [activeEdges, setActiveEdges] = useState({});
  const [runLogs, setRunLogs] = useState([]);
  const [runHistory, setRunHistory] = useState([]);
  const [liveVars, setLiveVars] = useState({});
  const [bannerError, setBannerError] = useState(null);
  const [toastMsg, setToastMsg] = useState(null);

  // Variables drawer inputs
  const [newVarKey, setNewVarKey] = useState("");
  const [newVarVal, setNewVarVal] = useState("");

  const activeFlow = useMemo(
    () => flows.find((f) => f.id === activeFlowId) || flows[0] || engine.createBlankFlow(),
    [flows, activeFlowId, engine]
  );

  // Persist flows
  useEffect(() => {
    engine.saveFlows(flows);
  }, [engine, flows]);

  // Refresh workspace requests
  const refreshWorkspaceRequests = useCallback(() => {
    if (host?.getWorkspaceCollections) {
      setWorkspaceRequests(flattenWorkspaceRequests(host.getWorkspaceCollections() || []));
    }
  }, [host]);

  useEffect(() => {
    refreshWorkspaceRequests();
    const timer = setInterval(refreshWorkspaceRequests, 3000);
    return () => clearInterval(timer);
  }, [refreshWorkspaceRequests]);

  // Demo server status
  useEffect(() => {
    if (!host?.getDemoServerStatus) return;
    host.getDemoServerStatus().then(setDemoServer).catch(() => {});
  }, [host]);

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  const {
    mutateActiveFlow,
    handleUndo,
    handleRedo,
    updateNodeData,
    deleteNode,
    duplicateNode,
    toggleDisableNode,
    openInspector,
    rfNodes,
    rfEdges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addBlock,
    handleAutoLayout,
  } = useFlowMutations({
    engine,
    reactFlow,
    activeFlow,
    setFlows,
    setSelectedNodeId,
    setRightDrawer,
    undoStack,
    setUndoStack,
    redoStack,
    setRedoStack,
    runStates,
    activeEdges,
    workspaceRequests,
    showToast,
  });

  const {
    handleRunFlow,
    handleDeployToCollection,
    handleShareFlowJson,
    handleExportPostmanCollection,
    handleCreateNewFlow,
    handleLoadPreset,
    handleDeleteCurrentFlow,
    handleToggleDemoServer,
  } = useFlowRunner({
    engine,
    host,
    reactFlow,
    flows,
    setFlows,
    activeFlow,
    setActiveFlowId,
    setSelectedNodeId,
    setShowFlowMenu,
    isRunning,
    setIsRunning,
    setRunStates,
    setActiveEdges,
    setRunLogs,
    setRunHistory,
    setLiveVars,
    setBannerError,
    stepDelayMs,
    stopOnError,
    demoServer,
    setDemoServer,
    demoBusy,
    setDemoBusy,
    showToast,
  });

  const selectedNode = useMemo(
    () => (activeFlow.nodes || []).find((n) => n.id === selectedNodeId) || null,
    [activeFlow.nodes, selectedNodeId]
  );

  const selectedRunState = selectedNode ? runStates[selectedNode.id] : null;

  const filteredBlocks = useMemo(() => {
    const q = blockSearch.trim().toLowerCase();
    if (!q) return BLOCK_CATALOG;
    return BLOCK_CATALOG.map((cat) => ({
      ...cat,
      items: cat.items.filter(
        (i) => i.label.toLowerCase().includes(q) || i.desc.toLowerCase().includes(q)
      ),
    })).filter((cat) => cat.items.length > 0);
  }, [blockSearch]);

  const filteredWorkspaceReqs = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    if (!q) return workspaceRequests;
    return workspaceRequests.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.url.toLowerCase().includes(q) ||
        r.collectionName.toLowerCase().includes(q)
    );
  }, [workspaceRequests, requestSearch]);

  return (
    <div
      className="pf-studio"
      onClick={() => {
        setShowFlowMenu(false);
        setShowMoreMenu(false);
        setShowRunOptions(false);
      }}
    >
      <FlowsTopBar
        engine={engine}
        flows={flows}
        activeFlow={activeFlow}
        activeFlowId={activeFlowId}
        setActiveFlowId={setActiveFlowId}
        setSelectedNodeId={setSelectedNodeId}
        mutateActiveFlow={mutateActiveFlow}
        showFlowMenu={showFlowMenu}
        setShowFlowMenu={setShowFlowMenu}
        showMoreMenu={showMoreMenu}
        setShowMoreMenu={setShowMoreMenu}
        demoServer={demoServer}
        demoBusy={demoBusy}
        handleToggleDemoServer={handleToggleDemoServer}
        handleCreateNewFlow={handleCreateNewFlow}
        handleLoadPreset={handleLoadPreset}
        handleDeleteCurrentFlow={handleDeleteCurrentFlow}
        handleDeployToCollection={handleDeployToCollection}
        handleShareFlowJson={handleShareFlowJson}
        handleExportPostmanCollection={handleExportPostmanCollection}
        handleAutoLayout={handleAutoLayout}
        handleUndo={handleUndo}
        handleRedo={handleRedo}
        undoStack={undoStack}
        redoStack={redoStack}
        rightDrawer={rightDrawer}
        setRightDrawer={setRightDrawer}
      />

      {/* ==================== MAIN CANVAS AREA ==================== */}
      <div className="pf-canvas-shell" ref={canvasRef}>
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={FLOW_NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={(_, node) => setSelectedNodeId(node.id)}
          onPaneClick={() => {
            setSelectedNodeId(null);
            setShowBlockPicker(false);
          }}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.2}
          maxZoom={2}
          deleteKeyCode={["Backspace", "Delete"]}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#343842" />
          <MiniMap
            position="bottom-left"
            className="pf-minimap"
            nodeColor={(n) => {
              if (n.type === "start") return "#ff6c37";
              if (n.type === "display") return "#4f8ef7";
              if (n.type === "evaluate") return "#a78bfa";
              return "#525866";
            }}
            maskColor="rgba(16, 17, 20, 0.72)"
            pannable
            zoomable
          />
        </ReactFlow>

        <FlowsRightDrawer
          activeFlow={activeFlow}
          mutateActiveFlow={mutateActiveFlow}
          rightDrawer={rightDrawer}
          setRightDrawer={setRightDrawer}
          selectedNode={selectedNode}
          selectedRunState={selectedRunState}
          updateNodeData={updateNodeData}
          deleteNode={deleteNode}
          duplicateNode={duplicateNode}
          toggleDisableNode={toggleDisableNode}
          newVarKey={newVarKey}
          setNewVarKey={setNewVarKey}
          newVarVal={newVarVal}
          setNewVarVal={setNewVarVal}
          liveVars={liveVars}
          requestSearch={requestSearch}
          setRequestSearch={setRequestSearch}
          filteredWorkspaceReqs={filteredWorkspaceReqs}
          refreshWorkspaceRequests={refreshWorkspaceRequests}
          addBlock={addBlock}
          runLogs={runLogs}
          setRunLogs={setRunLogs}
          runHistory={runHistory}
          setSelectedNodeId={setSelectedNodeId}
        />

        <FlowsBottomToolbar
          reactFlow={reactFlow}
          bannerError={bannerError}
          setBannerError={setBannerError}
          toastMsg={toastMsg}
          showBlockPicker={showBlockPicker}
          setShowBlockPicker={setShowBlockPicker}
          blockSearch={blockSearch}
          setBlockSearch={setBlockSearch}
          filteredBlocks={filteredBlocks}
          addBlock={addBlock}
          isRunning={isRunning}
          handleRunFlow={handleRunFlow}
          showRunOptions={showRunOptions}
          setShowRunOptions={setShowRunOptions}
          stepDelayMs={stepDelayMs}
          setStepDelayMs={setStepDelayMs}
          stopOnError={stopOnError}
          setStopOnError={setStopOnError}
          handleAutoLayout={handleAutoLayout}
          handleUndo={handleUndo}
          handleRedo={handleRedo}
          undoStack={undoStack}
          redoStack={redoStack}
          rightDrawer={rightDrawer}
          setRightDrawer={setRightDrawer}
          runLogs={runLogs}
        />
      </div>
    </div>
  );
}

export function FlowsStudio({ engine, host }) {
  return (
    <ReactFlowProvider>
      <FlowsStudioInner engine={engine} host={host} />
    </ReactFlowProvider>
  );
}
