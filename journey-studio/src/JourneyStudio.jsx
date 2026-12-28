import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { ScriptExportModal } from "./ScriptExportModal.jsx";
import {
  NODE_TYPES,
  flattenWorkspaceRequests,
  DEMO_GROUP_REQUESTS,
} from "./journey/journeyConstants.js";
import { useJourneyGraph } from "./journey/useJourneyGraph.js";
import { useJourneyRunner } from "./journey/useJourneyRunner.js";
import { JourneyToolbar } from "./journey/JourneyToolbar.jsx";
import { JourneyPalette } from "./journey/JourneyPalette.jsx";
import { JourneyInspector } from "./journey/JourneyInspector.jsx";

function JourneyStudioInner({ engine, host }) {
  const reactFlow = useReactFlow();
  const canvasWrapRef = useRef(null);

  const [journeys, setJourneys] = useState(() => {
    const saved = engine.loadJourneys();
    if (saved.length > 0) return saved;
    const demo = engine.createJsonPlaceholderDemoJourney("https://jsonplaceholder.typicode.com");
    engine.saveJourneys([demo]);
    return [demo];
  });

  const [activeJourneyId, setActiveJourneyId] = useState(() => journeys[0]?.id || "");
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [inspectorTab, setInspectorTab] = useState("request");
  const [paletteFilter, setPaletteFilter] = useState("");
  const [workspaceRequests, setWorkspaceRequests] = useState([]);
  const [showVarsPopover, setShowVarsPopover] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [newVarKey, setNewVarKey] = useState("");
  const [newVarVal, setNewVarVal] = useState("");

  // Live run state
  const [isRunning, setIsRunning] = useState(false);
  const [runStates, setRunStates] = useState({}); // nodeId -> { status, httpStatus, durationMs, error, extracted, response, assertions }
  const [runSummary, setRunSummary] = useState(null);
  const [liveVars, setLiveVars] = useState({});

  // Embedded Demo Backend state
  const [demoServer, setDemoServer] = useState({ running: false, url: null, port: null, embedded: true });
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState(null);
  const [demoGroupOpen, setDemoGroupOpen] = useState(true);
  const [workspaceGroupOpen, setWorkspaceGroupOpen] = useState(true);

  const activeJourney = useMemo(
    () => journeys.find((j) => j.id === activeJourneyId) || journeys[0] || createBlankJourney(),
    [journeys, activeJourneyId]
  );

  // Sync workspace requests from host
  const refreshWorkspaceRequests = useCallback(() => {
    if (host?.getWorkspaceCollections) {
      const cols = host.getWorkspaceCollections() || [];
      setWorkspaceRequests(flattenWorkspaceRequests(cols));
    }
  }, [host]);

  useEffect(() => {
    refreshWorkspaceRequests();
    const timer = setInterval(refreshWorkspaceRequests, 2500);
    return () => clearInterval(timer);
  }, [refreshWorkspaceRequests]);

  // Persist journeys whenever they change
  useEffect(() => {
    engine.saveJourneys(journeys);
  }, [engine, journeys]);

  const updateActiveJourney = useCallback(
    (updater) => {
      setJourneys((prev) =>
        prev.map((j) => {
          if (j.id !== activeJourney.id) return j;
          return typeof updater === "function" ? updater(j) : { ...j, ...updater };
        })
      );
    },
    [activeJourney.id]
  );

  // Enrich nodes with _runState for React Flow rendering
  const {
    displayNodes,
    displayEdges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addNodeToCanvas,
    onDragOver,
    onDrop,
    selectedNode,
    updateSelectedNodeData,
    deleteSelectedNode,
  } = useJourneyGraph({
    engine,
    reactFlow,
    activeJourney,
    updateActiveJourney,
    selectedNodeId,
    setSelectedNodeId,
    runStates,
  });

  // Compute all variables available upstream of selectedNode
  const availableVariables = useMemo(() => {
    const vars = [];
    const seen = new Set();
    for (const [k, v] of Object.entries(activeJourney.variables || {})) {
      seen.add(k);
      vars.push({ name: k, source: "Journey Var", value: liveVars[k] ?? v });
    }
    const ordered = engine.orderJourneyNodes(activeJourney.nodes || [], activeJourney.edges || []);
    for (const node of ordered) {
      if (node.id === selectedNodeId) break;
      for (const rule of node.data?.extractions || []) {
        if (rule?.variableName && !seen.has(rule.variableName)) {
          seen.add(rule.variableName);
          vars.push({
            name: rule.variableName,
            source: node.data?.name || node.id,
            mode: rule.mode,
            value: liveVars[rule.variableName],
          });
        }
      }
    }
    return vars;
  }, [activeJourney, selectedNodeId, engine, liveVars]);

  // Live response + discovered paths for selected node
  const selectedRunState = selectedNodeId ? runStates[selectedNodeId] : null;
  const discoveredPaths = useMemo(() => {
    const json = selectedRunState?.response?.json;
    if (!json) return { exact: [], arrayItems: [] };
    return engine.discoverResponsePaths(json);
  }, [selectedRunState, engine]);

  const selectedNodeScript = useMemo(() => {
    if (!selectedNode) return "";
    const ordered = engine.orderJourneyNodes(activeJourney.nodes || [], activeJourney.edges || []);
    const idx = ordered.findIndex((n) => n.id === selectedNode.id);
    const nextNode = idx >= 0 ? ordered[idx + 1] || null : null;
    return engine.generateStepPostResponseScript(selectedNode, nextNode);
  }, [selectedNode, activeJourney, engine]);

  const {
    refreshDemoStatus,
    handleToggleDemoServer,
    handleRunJourney,
    handleRunSingleStep,
    handleLoadJsonPlaceholderDemo,
    handleNewJourney,
    handleQuickExtract,
  } = useJourneyRunner({
    engine,
    host,
    reactFlow,
    activeJourney,
    setJourneys,
    setActiveJourneyId,
    selectedNode,
    setSelectedNodeId,
    setInspectorTab,
    isRunning,
    setIsRunning,
    setRunStates,
    setRunSummary,
    liveVars,
    setLiveVars,
    demoServer,
    setDemoServer,
    demoBusy,
    setDemoBusy,
    setDemoError,
    updateSelectedNodeData,
  });

  const filteredDemoRequests = useMemo(() => {
    const q = paletteFilter.trim().toLowerCase();
    if (!q) return DEMO_GROUP_REQUESTS;
    return DEMO_GROUP_REQUESTS.filter(
      (r) => r.name.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)
    );
  }, [paletteFilter]);

  const groupedWorkspaceRequests = useMemo(() => {
    const q = paletteFilter.trim().toLowerCase();
    const groups = new Map();
    for (const r of workspaceRequests) {
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !r.url.toLowerCase().includes(q) &&
        !r.collectionName.toLowerCase().includes(q)
      ) {
        continue;
      }
      if (!groups.has(r.collectionName)) groups.set(r.collectionName, []);
      groups.get(r.collectionName).push(r);
    }
    return Array.from(groups.entries());
  }, [workspaceRequests, paletteFilter]);

  return (
    <div className="js-root">
      <JourneyToolbar
        journeys={journeys}
        activeJourney={activeJourney}
        activeJourneyId={activeJourneyId}
        setActiveJourneyId={setActiveJourneyId}
        setSelectedNodeId={setSelectedNodeId}
        updateActiveJourney={updateActiveJourney}
        handleNewJourney={handleNewJourney}
        handleLoadJsonPlaceholderDemo={handleLoadJsonPlaceholderDemo}
        demoServer={demoServer}
        demoBusy={demoBusy}
        demoError={demoError}
        handleToggleDemoServer={handleToggleDemoServer}
        showVarsPopover={showVarsPopover}
        setShowVarsPopover={setShowVarsPopover}
        newVarKey={newVarKey}
        setNewVarKey={setNewVarKey}
        newVarVal={newVarVal}
        setNewVarVal={setNewVarVal}
        liveVars={liveVars}
        isRunning={isRunning}
        handleRunJourney={handleRunJourney}
        setShowExportModal={setShowExportModal}
        runSummary={runSummary}
        setRunSummary={setRunSummary}
        setRunStates={setRunStates}
        setLiveVars={setLiveVars}
      />

      {/* Main 3-Column Studio: Palette | React Flow Canvas | Step Inspector */}
      <div className="js-body">
        <JourneyPalette
          paletteFilter={paletteFilter}
          setPaletteFilter={setPaletteFilter}
          refreshWorkspaceRequests={refreshWorkspaceRequests}
          demoGroupOpen={demoGroupOpen}
          setDemoGroupOpen={setDemoGroupOpen}
          demoServer={demoServer}
          demoBusy={demoBusy}
          demoError={demoError}
          handleToggleDemoServer={handleToggleDemoServer}
          filteredDemoRequests={filteredDemoRequests}
          workspaceGroupOpen={workspaceGroupOpen}
          setWorkspaceGroupOpen={setWorkspaceGroupOpen}
          groupedWorkspaceRequests={groupedWorkspaceRequests}
          addNodeToCanvas={addNodeToCanvas}
        />

        {/* Center React Flow Canvas */}
        <div className="js-canvas" ref={canvasWrapRef} onDrop={onDrop} onDragOver={onDragOver}>
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id);
              if (runStates[node.id]?.response || runStates[node.id]?.error) {
                setInspectorTab("response");
              }
            }}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.18 }}
            colorMode="dark"
            deleteKeyCode={["Backspace", "Delete"]}
          >
            <Background color="#282e3d" gap={20} size={1} />
            <Controls />
            <MiniMap
              nodeColor={(n) => {
                const st = runStates[n.id]?.status;
                if (st === "passed") return "#3ddc84";
                if (st === "failed") return "#ff5c6c";
                if (st === "running") return "#f5b942";
                return "#ff6c37";
              }}
              maskColor="rgba(17, 19, 24, 0.72)"
            />
          </ReactFlow>
        </div>

        <JourneyInspector
          selectedNode={selectedNode}
          selectedRunState={selectedRunState}
          inspectorTab={inspectorTab}
          setInspectorTab={setInspectorTab}
          updateSelectedNodeData={updateSelectedNodeData}
          deleteSelectedNode={deleteSelectedNode}
          availableVariables={availableVariables}
          liveVars={liveVars}
          activeJourney={activeJourney}
          discoveredPaths={discoveredPaths}
          handleQuickExtract={handleQuickExtract}
          handleRunSingleStep={handleRunSingleStep}
          isRunning={isRunning}
          selectedNodeScript={selectedNodeScript}
        />
      </div>

      {showExportModal && (
        <ScriptExportModal
          journey={activeJourney}
          engine={engine}
          host={host}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
}

export function JourneyStudio(props) {
  return (
    <ReactFlowProvider>
      <JourneyStudioInner {...props} />
    </ReactFlowProvider>
  );
}
