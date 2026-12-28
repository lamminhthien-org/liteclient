import { useCallback, useMemo } from "react";
import { addEdge } from "@xyflow/react";
import { defaultFlowEdge } from "./flowConstants.js";

export function useFlowMutations({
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
}) {
  const pushUndoSnapshot = useCallback((flowSnapshot) => {
    if (!flowSnapshot) return;
    setUndoStack((prev) => [...prev.slice(-29), { nodes: flowSnapshot.nodes, edges: flowSnapshot.edges }]);
    setRedoStack([]);
  }, []);

  const mutateActiveFlow = useCallback(
    (updater, recordUndo = false) => {
      setFlows((prev) =>
        prev.map((f) => {
          if (f.id !== activeFlow.id) return f;
          if (recordUndo) pushUndoSnapshot(f);
          return updater(f);
        })
      );
    },
    [activeFlow.id, pushUndoSnapshot]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, { nodes: activeFlow.nodes, edges: activeFlow.edges }]);
    setFlows((prev) =>
      prev.map((f) => (f.id === activeFlow.id ? { ...f, nodes: last.nodes, edges: last.edges } : f))
    );
  }, [undoStack, activeFlow, setFlows]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, { nodes: activeFlow.nodes, edges: activeFlow.edges }]);
    setFlows((prev) =>
      prev.map((f) => (f.id === activeFlow.id ? { ...f, nodes: next.nodes, edges: next.edges } : f))
    );
  }, [redoStack, activeFlow, setFlows]);

  // Node actions passed into blocks
  const updateNodeData = useCallback(
    (nodeId, patch) => {
      mutateActiveFlow((f) => ({
        ...f,
        nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
      }));
    },
    [mutateActiveFlow]
  );

  const deleteNode = useCallback(
    (nodeId) => {
      mutateActiveFlow(
        (f) => ({
          ...f,
          nodes: f.nodes.filter((n) => n.id !== nodeId),
          edges: f.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
        }),
        true
      );
      setSelectedNodeId((cur) => (cur === nodeId ? null : cur));
    },
    [mutateActiveFlow]
  );

  const duplicateNode = useCallback(
    (nodeId) => {
      const orig = activeFlow.nodes.find((n) => n.id === nodeId);
      if (!orig) return;
      const copy = {
        ...orig,
        id: `${orig.type}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        position: { x: (orig.position?.x ?? 0) + 40, y: (orig.position?.y ?? 0) + 40 },
        data: JSON.parse(JSON.stringify(orig.data || {})),
      };
      mutateActiveFlow((f) => ({ ...f, nodes: [...f.nodes, copy] }), true);
      setSelectedNodeId(copy.id);
    },
    [activeFlow.nodes, mutateActiveFlow]
  );

  const toggleDisableNode = useCallback(
    (nodeId) => {
      mutateActiveFlow((f) => ({
        ...f,
        nodes: f.nodes.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, disabled: !n.data?.disabled } } : n
        ),
      }));
    },
    [mutateActiveFlow]
  );

  const changeNodeColor = useCallback(
    (nodeId, hex) => {
      updateNodeData(nodeId, { accentColor: hex });
    },
    [updateNodeData]
  );

  const openInspector = useCallback((nodeId) => {
    setSelectedNodeId(nodeId);
    setRightDrawer("inspector");
  }, []);

  const blockActions = useMemo(
    () => ({
      updateNodeData,
      deleteNode,
      duplicateNode,
      toggleDisableNode,
      changeNodeColor,
      openInspector,
    }),
    [updateNodeData, deleteNode, duplicateNode, toggleDisableNode, changeNodeColor, openInspector]
  );

  // Enrich nodes & edges for ReactFlow
  const rfNodes = useMemo(
    () =>
      (activeFlow.nodes || []).map((n) => ({
        ...n,
        selected: n.id === selectedNodeId,
        data: {
          ...n.data,
          _runState: runStates[n.id] || null,
          _actions: blockActions,
          _workspaceRequests: workspaceRequests,
        },
      })),
    [activeFlow.nodes, selectedNodeId, runStates, blockActions, workspaceRequests]
  );

  const rfEdges = useMemo(
    () =>
      (activeFlow.edges || []).map((e) => {
        const isActive = Boolean(activeEdges[e.id]);
        const isFail = e.sourceHandle === "fail" || e.sourceHandle === "false";
        return {
          ...defaultFlowEdge(e),
          animated: isActive,
          style: {
            stroke: isActive ? "#4f8ef7" : isFail ? "#f87171" : "#8c95a6",
            strokeWidth: isActive ? 2.4 : 1.8,
          },
        };
      }),
    [activeFlow.edges, activeEdges]
  );

  const onNodesChange = useCallback(
    (changes) => {
      mutateActiveFlow((f) => ({
        ...f,
        nodes: changes.applyTo(f.nodes || []).map((n) => {
          if (!n.data) return n;
          const { _runState, _actions, _workspaceRequests, ...cleanData } = n.data;
          return { ...n, data: cleanData };
        }),
      }));
    },
    [mutateActiveFlow]
  );

  const onEdgesChange = useCallback(
    (changes) => {
      mutateActiveFlow((f) => ({
        ...f,
        edges: changes.applyTo(f.edges || []),
      }));
    },
    [mutateActiveFlow]
  );

  const onConnect = useCallback(
    (params) => {
      mutateActiveFlow(
        (f) => ({
          ...f,
          edges: addEdge(
            defaultFlowEdge({
              ...params,
              id: `e-${params.source}-${params.sourceHandle || "o"}-${params.target}-${params.targetHandle || "i"}-${Date.now()}`,
            }),
            f.edges
          ),
        }),
        true
      );
    },
    [mutateActiveFlow]
  );

  // Add block to canvas center
  const addBlock = useCallback(
    (type, defaultData = {}, customPos = null) => {
      let position = customPos;
      if (!position && canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const center = reactFlow.screenToFlowPosition({
          x: rect.left + rect.width * 0.5 + (Math.random() * 60 - 30),
          y: rect.top + rect.height * 0.45 + (Math.random() * 60 - 30),
        });
        position = { x: Math.round(center.x), y: Math.round(center.y) };
      }
      const newNode = {
        id: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type,
        position: position || { x: 240, y: 180 },
        data: JSON.parse(JSON.stringify(defaultData)),
      };
      mutateActiveFlow((f) => ({ ...f, nodes: [...f.nodes, newNode] }), true);
      setSelectedNodeId(newNode.id);
      setShowBlockPicker(false);
    },
    [mutateActiveFlow, reactFlow]
  );

  // Auto-layout nodes cleanly left-to-right by topological depth
  const handleAutoLayout = useCallback(() => {
    const nodes = activeFlow.nodes || [];
    const edges = activeFlow.edges || [];
    const inDeg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) {
      if (adj.has(e.source) && inDeg.has(e.target)) {
        adj.get(e.source).push(e.target);
        inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
      }
    }
    const level = new Map();
    const queue = [];
    for (const n of nodes) {
      if ((inDeg.get(n.id) || 0) === 0) {
        level.set(n.id, 0);
        queue.push(n.id);
      }
    }
    while (queue.length > 0) {
      const cur = queue.shift();
      const curLvl = level.get(cur) || 0;
      for (const nxt of adj.get(cur) || []) {
        level.set(nxt, Math.max(level.get(nxt) || 0, curLvl + 1));
        queue.push(nxt);
      }
    }
    const cols = new Map();
    for (const n of nodes) {
      const col = level.get(n.id) ?? 0;
      if (!cols.has(col)) cols.set(col, []);
      cols.get(col).push(n.id);
    }
    const posMap = new Map();
    for (const [col, ids] of cols.entries()) {
      ids.forEach((id, rowIdx) => {
        posMap.set(id, { x: 60 + col * 360, y: 120 + rowIdx * 280 });
      });
    }
    mutateActiveFlow(
      (f) => ({
        ...f,
        nodes: f.nodes.map((n) => (posMap.has(n.id) ? { ...n, position: posMap.get(n.id) } : n)),
      }),
      true
    );
    setTimeout(() => reactFlow.fitView({ padding: 0.18, duration: 300 }), 40);
  }, [activeFlow, mutateActiveFlow, reactFlow]);

  return {
    mutateActiveFlow,
    handleUndo,
    handleRedo,
    updateNodeData,
    deleteNode,
    duplicateNode,
    toggleDisableNode,
    changeNodeColor,
    openInspector,
    blockActions,
    rfNodes,
    rfEdges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addBlock,
    handleAutoLayout,
  };
}
