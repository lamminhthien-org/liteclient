/**
 * @fileoverview Main Postman Flows-style visual workflow editor component
 * (`FlowsStudio`) built on `@xyflow/react`.
 *
 * Provides the interactive drag-and-drop block canvas, block catalog drawer,
 * live flow runner, variable/output inspector, preset templates, and Postman
 * collection export/sync integration. Mounted via `journey-studio/src/index.jsx`.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  MiniMap,
  addEdge,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { FLOW_NODE_TYPES } from "./blocks/FlowBlocks.jsx";
import { JsonTreeViewer } from "./blocks/JsonTreeViewer.jsx";

const BLOCK_CATALOG = [
  {
    category: "Triggers",
    items: [
      {
        type: "start",
        icon: "↦",
        label: "Start",
        desc: "Trigger and seed inputs for the flow",
        defaultData: { name: "Start", trigger: "manual", inputs: [] },
      },
    ],
  },
  {
    category: "Requests",
    items: [
      {
        type: "httpRequest",
        icon: "HTTP",
        label: "HTTP Request",
        desc: "Send an HTTP request and route Success / Fail",
        defaultData: {
          name: "Send HTTP Request",
          method: "GET",
          url: "https://postman-echo.com/get",
          headers: [],
          body: "",
          variables: [],
          environment: "Global (None)",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [],
        },
      },
    ],
  },
  {
    category: "Logic & Code",
    items: [
      {
        type: "evaluate",
        icon: "</>",
        label: "Evaluate",
        desc: "Run TS/JS with pm.test & pm.expect or FQL expressions",
        defaultData: {
          name: "Evaluate",
          language: "ts",
          inputs: [{ id: "in1", name: "request", path: "" }],
          code: 'pm.test("Status code is 200", function () {\n  pm.expect(request.http.status).to.equal(200);\n});',
        },
      },
      {
        type: "condition",
        icon: "⑂",
        label: "If",
        desc: "Branch flow based on a condition",
        defaultData: {
          name: "If",
          mode: "expression",
          expression: "value?.http?.status === 200",
        },
      },
      {
        type: "variable",
        icon: "x=",
        label: "Create Variable",
        desc: "Set or extract a variable (exact or random array item)",
        defaultData: {
          name: "Create Variable",
          variableName: "myVar",
          sourceMode: "extract",
          extractMode: "exact",
          path: "",
          arrayPath: "",
          itemPath: "",
          value: "",
        },
      },
      {
        type: "delay",
        icon: "⏱",
        label: "Delay",
        desc: "Pause execution for a number of milliseconds",
        defaultData: { name: "Delay", delayMs: 500 },
      },
    ],
  },
  {
    category: "Output",
    items: [
      {
        type: "display",
        icon: "</>",
        label: "Display",
        desc: "Visualize test results, JSON, and inspect Input/Output",
        defaultData: { name: "Display", displayType: "auto", inspectorPinned: true },
      },
      {
        type: "log",
        icon: "▤",
        label: "Log",
        desc: "Write incoming payload to the Flow Console",
        defaultData: { name: "Log", label: "Log" },
      },
    ],
  },
];

function flattenWorkspaceRequests(collections = []) {
  const out = [];
  function walk(items, colName) {
    for (const item of items || []) {
      if (item.items && item.items.length > 0 && item.$kind !== "http-request") {
        walk(item.items, colName);
      } else if (item.method || item.url || item.$kind === "http-request") {
        out.push({
          id: item.id || `${colName}-${item.name}-${out.length}`,
          collectionName: colName,
          name: item.name || "Untitled Request",
          method: String(item.method || "GET").toUpperCase(),
          url: String(item.url || ""),
          headers: Array.isArray(item.headers) ? item.headers : [],
          body:
            typeof item.body === "string"
              ? item.body
              : item.body?.content || item.body?.raw || "",
        });
      }
    }
  }
  for (const col of collections) {
    walk(col.items || [], col.name || "Collection");
  }
  return out;
}

function defaultFlowEdge(params = {}) {
  return {
    ...params,
    type: "default",
    animated: false,
    style: { stroke: "#8c95a6", strokeWidth: 1.8 },
  };
}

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

  // Execute the Flow
  const handleRunFlow = useCallback(async () => {
    if (isRunning) return;
    setIsRunning(true);
    setBannerError(null);
    setRunStates({});
    setActiveEdges({});
    setRunLogs([]);

    const envVars = host?.getActiveEnvVars ? host.getActiveEnvVars() : {};
    const sendRequest = host?.sendRequest
      ? host.sendRequest
      : async ({ method, url, headers, body }) => {
          const start = performance.now();
          const resp = await fetch(url, {
            method,
            headers,
            body: method === "GET" || method === "HEAD" || !body ? undefined : String(body),
          });
          const bodyText = await resp.text();
          const respHeaders = {};
          resp.headers.forEach((v, k) => {
            respHeaders[k] = v;
          });
          return {
            status: resp.status,
            statusText: resp.statusText,
            headers: respHeaders,
            bodyText,
            durationMs: Math.round(performance.now() - start),
          };
        };

    try {
      const summary = await engine.runFlow({
        flow: activeFlow,
        envVars,
        sendRequest,
        stepDelayMs,
        stopOnError,
        onEvent: (evt) => {
          if (evt.type === "node-start") {
            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: { ...(prev[evt.nodeId] || {}), status: "running" },
            }));
          } else if (evt.type === "edge-active") {
            setActiveEdges((prev) => ({ ...prev, [evt.edgeId]: true }));
          } else if (evt.type === "node-complete" || evt.type === "node-error") {
            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: evt.result,
            }));
            if (evt.varsSnapshot) setLiveVars(evt.varsSnapshot);
          } else if (evt.type === "log") {
            setRunLogs((prev) => [...prev, evt]);
          }
        },
      });

      setRunHistory((prev) => [
        {
          id: `run-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          ok: summary.ok,
          durationMs: summary.durationMs,
          executedNodes: summary.executedNodes,
          tests: summary.tests,
        },
        ...prev.slice(0, 19),
      ]);

      if (!summary.ok) {
        const failedCount = summary.failedNodes || 1;
        setBannerError(`Flow finished with ${failedCount} failed block${failedCount > 1 ? "s" : ""}.`);
      }
    } catch (err) {
      setBannerError(err.message || String(err));
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, activeFlow, engine, host, stepDelayMs, stopOnError]);

  // Export Flow to Local Collection or download JSON
  const handleDeployToCollection = () => {
    const col = engine.buildLocalCollectionFromFlow(activeFlow);
    if (host?.saveGeneratedCollection) {
      host.saveGeneratedCollection(col);
      showToast(`Saved "${col.name}" (${col.items.length} requests) to Local Collections`);
    } else {
      showToast("Local collection generated");
    }
  };

  const handleShareFlowJson = () => {
    const payload = JSON.stringify(activeFlow, null, 2);
    navigator.clipboard?.writeText(payload).then(() => {
      showToast("Flow JSON copied to clipboard");
    });
  };

  const handleExportPostmanCollection = () => {
    const v21 = engine.buildPostmanV21CollectionFromFlow(activeFlow);
    const blob = new Blob([JSON.stringify(v21, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(activeFlow.name || "flow").replace(/[^a-z0-9-_]+/gi, "_")}.postman_collection.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported Postman v2.1 Collection");
  };

  const handleCreateNewFlow = () => {
    const fresh = engine.createBlankFlow(`New flow ${flows.length + 1}`);
    setFlows((prev) => [...prev, fresh]);
    setActiveFlowId(fresh.id);
    setSelectedNodeId(null);
    setRunStates({});
    setShowFlowMenu(false);
  };

  const handleLoadPreset = (preset) => {
    const created =
      preset === "social"
        ? engine.createSocialDemoFlow(demoServer.url || "http://127.0.0.1:4010")
        : engine.createEchoDemoFlow();
    setFlows((prev) => [...prev, created]);
    setActiveFlowId(created.id);
    setSelectedNodeId(null);
    setRunStates({});
    setShowMoreMenu(false);
    setTimeout(() => reactFlow.fitView({ padding: 0.16, duration: 300 }), 60);
  };

  const handleDeleteCurrentFlow = () => {
    if (flows.length <= 1) {
      const fresh = engine.createBlankFlow("New flow");
      setFlows([fresh]);
      setActiveFlowId(fresh.id);
    } else {
      const remaining = flows.filter((f) => f.id !== activeFlow.id);
      setFlows(remaining);
      setActiveFlowId(remaining[0].id);
    }
    setSelectedNodeId(null);
    setRunStates({});
    setShowMoreMenu(false);
  };

  const handleToggleDemoServer = async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    try {
      const st = demoServer.running
        ? await host?.stopDemoServer?.()
        : await host?.startDemoServer?.(4010);
      if (st) {
        setDemoServer(st);
        showToast(st.running ? `Demo server running at ${st.url}` : "Demo server stopped");
      }
    } catch (err) {
      setBannerError(err.message || String(err));
    } finally {
      setDemoBusy(false);
    }
  };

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
      {/* ==================== TOP BAR (Postman Flows Header) ==================== */}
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

        {/* ==================== ERROR / TOAST BANNER (above bottom dock) ==================== */}
        {bannerError && (
          <div className="pf-error-banner" role="alert">
            <span className="pf-warn-icon">⚠</span>
            <span>{bannerError}</span>
            <button type="button" className="pf-banner-retry" onClick={handleRunFlow}>
              Retry
            </button>
            <button type="button" className="pf-icon-x" onClick={() => setBannerError(null)}>
              ×
            </button>
          </div>
        )}

        {toastMsg && <div className="pf-toast">{toastMsg}</div>}

        {/* ==================== + BLOCK PICKER POPOVER ==================== */}
        {showBlockPicker && (
          <div
            className="pf-block-picker"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pf-bp-search-wrap">
              <input
                className="pf-bp-search"
                autoFocus
                placeholder="Search blocks (HTTP, Evaluate, Display, If...)"
                value={blockSearch}
                onChange={(e) => setBlockSearch(e.target.value)}
              />
            </div>
            <div className="pf-bp-list">
              {filteredBlocks.map((cat) => (
                <div key={cat.category} className="pf-bp-group">
                  <div className="pf-bp-cat">{cat.category}</div>
                  {cat.items.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      className="pf-bp-item"
                      onClick={() => addBlock(item.type, item.defaultData)}
                    >
                      <span className="pf-bp-icon">{item.icon}</span>
                      <div className="pf-bp-text">
                        <div className="pf-bp-label">{item.label}</div>
                        <div className="pf-bp-desc">{item.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ==================== BOTTOM FLOATING TOOLBAR (exact Postman Flows match) ==================== */}
        <div className="pf-bottom-dock" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="pf-bd-icon"
            title="Undo"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
          >
            ↶
          </button>
          <button
            type="button"
            className="pf-bd-icon"
            title="Redo"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
          >
            ↷
          </button>

          <div className="pf-bd-sep" />

          <button
            type="button"
            className="pf-bd-icon"
            title="Fit to View"
            onClick={() => reactFlow.fitView({ padding: 0.16, duration: 250 })}
          >
            ⤢
          </button>
          <button
            type="button"
            className="pf-bd-icon"
            title="Auto-layout blocks"
            onClick={handleAutoLayout}
          >
            ⊞
          </button>

          {/* Blue Split Run Button */}
          <div className="pf-run-split">
            <button
              type="button"
              className={`pf-run-btn ${isRunning ? "running" : ""}`}
              disabled={isRunning}
              onClick={handleRunFlow}
            >
              <span className="pf-play-tri">{isRunning ? "⏳" : "▷"}</span>
              <span>{isRunning ? "Running..." : "Run"}</span>
            </button>
            <button
              type="button"
              className="pf-run-caret"
              title="Run options"
              onClick={() => setShowRunOptions((v) => !v)}
            >
              ⌃
            </button>

            {showRunOptions && (
              <div className="pf-run-options-menu">
                <label className="pf-run-opt-row">
                  <span>Step delay (ms)</span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    className="pf-mini-input"
                    style={{ width: 72 }}
                    value={stepDelayMs}
                    onChange={(e) => setStepDelayMs(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="pf-run-opt-row">
                  <span>Stop on first error</span>
                  <input
                    type="checkbox"
                    checked={stopOnError}
                    onChange={(e) => setStopOnError(e.target.checked)}
                  />
                </label>
                <button
                  type="button"
                  className="pf-dropdown-item"
                  onClick={() => {
                    setRunStates({});
                    setActiveEdges({});
                    setBannerError(null);
                    setShowRunOptions(false);
                  }}
                >
                  Clear block outputs
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`pf-bd-icon ${rightDrawer === "console" ? "active" : ""}`}
            title="Run history & console"
            onClick={() => setRightDrawer((cur) => (cur === "console" ? null : "console"))}
          >
            ↺
          </button>

          <div className="pf-bd-sep" />

          <button
            type="button"
            className={`pf-bd-block-btn ${showBlockPicker ? "active" : ""}`}
            onClick={() => setShowBlockPicker((v) => !v)}
          >
            + Block
          </button>

          <button
            type="button"
            className="pf-bd-icon pf-bd-text"
            title="Add Text Annotation"
            onClick={() => addBlock("annotation", { text: "" })}
          >
            T
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Root Flows Studio component wrapped in a `ReactFlowProvider`.
 *
 * @param {object} props
 * @param {object} props.engine - `window.FlowsEngine` instance managing flow execution, templates, and export.
 * @param {object} [props.host] - Host bridge from `frontend/app.js` providing HTTP execution,
 *   workspace collections, environment variables, local persistence, and demo server controls.
 * @returns {JSX.Element}
 */
export function FlowsStudio({ engine, host }) {
  return (
    <ReactFlowProvider>
      <FlowsStudioInner engine={engine} host={host} />
    </ReactFlowProvider>
  );
}
