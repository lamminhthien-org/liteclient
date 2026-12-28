import { useCallback, useMemo } from "react";
import { addEdge } from "@xyflow/react";
import {
  defaultEdgeOptions,
  summarizeSourceExtractions,
} from "./journeyConstants.js";

export function useJourneyGraph({
  engine,
  reactFlow,
  activeJourney,
  updateActiveJourney,
  selectedNodeId,
  setSelectedNodeId,
  runStates,
}) {
  const displayNodes = useMemo(
    () =>
      (activeJourney.nodes || []).map((n) => ({
        ...n,
        type: "apiStep",
        data: {
          ...n.data,
          _runState: runStates[n.id] || null,
        },
      })),
    [activeJourney.nodes, runStates]
  );

  const displayEdges = useMemo(
    () =>
      (activeJourney.edges || []).map((e) => {
        const srcState = runStates[e.source];
        let stroke = "#ff6c37";
        if (srcState?.status === "passed") stroke = "#3ddc84";
        else if (srcState?.status === "failed") stroke = "#ff5c6c";
        else if (srcState?.status === "running") stroke = "#f5b942";
        return {
          ...defaultEdgeOptions(),
          ...e,
          style: { stroke, strokeWidth: 2 },
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
        };
      }),
    [activeJourney.edges, runStates]
  );

  const onNodesChange = useCallback(
    (changes) => {
      updateActiveJourney((j) => ({
        ...j,
        nodes: changes.applyTo(j.nodes || []).map((n) => {
          if (!n.data) return n;
          const { _runState, ...cleanData } = n.data;
          return { ...n, data: cleanData };
        }),
      }));
    },
    [updateActiveJourney]
  );

  const onEdgesChange = useCallback(
    (changes) => {
      updateActiveJourney((j) => ({
        ...j,
        edges: changes.applyTo(j.edges || []),
      }));
    },
    [updateActiveJourney]
  );

  const onConnect = useCallback(
    (params) => {
      updateActiveJourney((j) => {
        const srcNode = (j.nodes || []).find((n) => n.id === params.source);
        const label = summarizeSourceExtractions(srcNode);
        const newEdge = {
          ...params,
          id: `e-${params.source}-${params.target}-${Date.now()}`,
          label: label || undefined,
          animated: true,
        };
        return { ...j, edges: addEdge(newEdge, j.edges || []) };
      });
    },
    [updateActiveJourney]
  );

  const addNodeToCanvas = useCallback(
    (reqTemplate, position) => {
      const nodeId = `step-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const existingCount = (activeJourney.nodes || []).length;
      const pos = position || {
        x: 80 + (existingCount % 3) * 310,
        y: 100 + Math.floor(existingCount / 3) * 210,
      };
      const newNode = {
        id: nodeId,
        type: "apiStep",
        position: pos,
        data: {
          name: reqTemplate?.name || `Step ${existingCount + 1}`,
          method: reqTemplate?.method || "GET",
          url: reqTemplate?.url || "{{baseUrl}}/api/endpoint",
          headers:
            Array.isArray(reqTemplate?.headers) && reqTemplate.headers.length > 0
              ? reqTemplate.headers
              : [{ key: "Authorization", value: "Bearer {{token}}", enabled: false }],
          body: reqTemplate?.body || "",
          assertions: [{ type: "status-ok", label: "Status is 2xx" }],
          extractions: [],
        },
      };
      updateActiveJourney((j) => ({
        ...j,
        nodes: [...(j.nodes || []), newNode],
      }));
      setSelectedNodeId(nodeId);
    },
    [activeJourney.nodes, updateActiveJourney]
  );

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData("application/x-journey-request");
      if (!raw) return;
      try {
        const template = JSON.parse(raw);
        const position = reactFlow.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        addNodeToCanvas(template, position);
      } catch (_) {}
    },
    [reactFlow, addNodeToCanvas]
  );

  const selectedNode = useMemo(
    () => (activeJourney.nodes || []).find((n) => n.id === selectedNodeId) || null,
    [activeJourney.nodes, selectedNodeId]
  );

  const updateSelectedNodeData = useCallback(
    (patch) => {
      if (!selectedNodeId) return;
      updateActiveJourney((j) => {
        const nextNodes = (j.nodes || []).map((n) => {
          if (n.id !== selectedNodeId) return n;
          const nextData = typeof patch === "function" ? patch(n.data) : { ...n.data, ...patch };
          return { ...n, data: nextData };
        });
        // Keep outgoing edge labels synced with extractions
        const updatedNode = nextNodes.find((n) => n.id === selectedNodeId);
        const label = summarizeSourceExtractions(updatedNode);
        const nextEdges = (j.edges || []).map((e) =>
          e.source === selectedNodeId ? { ...e, label: label || e.label } : e
        );
        return { ...j, nodes: nextNodes, edges: nextEdges };
      });
    },
    [selectedNodeId, updateActiveJourney]
  );

  const deleteSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    updateActiveJourney((j) => ({
      ...j,
      nodes: (j.nodes || []).filter((n) => n.id !== selectedNodeId),
      edges: (j.edges || []).filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId),
    }));
    setSelectedNodeId(null);
  }, [selectedNodeId, updateActiveJourney]);


  return {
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
  };
}
