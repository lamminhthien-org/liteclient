/**
 * @fileoverview Legacy API Journey Studio canvas component (`JourneyStudio`)
 * built on `@xyflow/react`.
 *
 * Models linear and branching API request journeys using {@link ApiStepNode}
 * steps, interactive response-field variable extraction, live step-by-step
 * execution, and {@link ScriptExportModal} Postman v2.1 collection export.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  MarkerType,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { ApiStepNode } from "./ApiStepNode.jsx";
import { ScriptExportModal } from "./ScriptExportModal.jsx";

const NODE_TYPES = { apiStep: ApiStepNode };

function defaultEdgeOptions() {
  return {
    type: "smoothstep",
    animated: true,
    markerEnd: { type: MarkerType.ArrowClosed, color: "#6366f1" },
    style: { stroke: "#6366f1", strokeWidth: 2 },
    labelStyle: { fill: "#e6eaf2", fontSize: 11, fontWeight: 600 },
    labelBgStyle: { fill: "#1b1f28", fillOpacity: 0.92, stroke: "#282e3d" },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
  };
}

function summarizeSourceExtractions(node) {
  const rules = node?.data?.extractions || [];
  if (!rules.length) return "";
  return rules
    .map((r) => `${r.mode === "random" ? "🎲 " : ""}{{${r.variableName}}}`)
    .join(", ");
}

function createBlankJourney() {
  return {
    id: `journey-${Date.now()}`,
    name: "New API Journey",
    description: "Drag API requests onto the canvas and connect them to build a workflow.",
    variables: { baseUrl: "https://jsonplaceholder.typicode.com" },
    nodes: [],
    edges: [],
  };
}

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

const DEMO_GROUP_REQUESTS = [
  {
    id: "demo-req-list-posts",
    collectionName: "JSONPlaceholder",
    name: "1. List Posts",
    method: "GET",
    url: "{{baseUrl}}/posts",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-get-post",
    collectionName: "JSONPlaceholder",
    name: "2. Get Post Detail",
    method: "GET",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-nested-comments",
    collectionName: "JSONPlaceholder",
    name: "3. Get Post Comments (Nested)",
    method: "GET",
    url: "{{baseUrl}}/posts/{{postId}}/comments",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-filter-comments",
    collectionName: "JSONPlaceholder",
    name: "4. Filter Comments by Post",
    method: "GET",
    url: "{{baseUrl}}/comments?postId={{postId}}",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-create-post",
    collectionName: "JSONPlaceholder",
    name: "5. Create Post",
    method: "POST",
    url: "{{baseUrl}}/posts",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        title: "Follow-up to {{postTitle}}",
        body: "Created during API Journey demo by user {{userId}}.",
        userId: 1,
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-update-post",
    collectionName: "JSONPlaceholder",
    name: "6. Update Post (PUT)",
    method: "PUT",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        id: 1,
        title: "Updated: {{postTitle}}",
        body: "Full replacement payload via PUT.",
        userId: 1,
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-patch-post",
    collectionName: "JSONPlaceholder",
    name: "7. Patch Post (PATCH)",
    method: "PATCH",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [{ key: "Content-Type", value: "application/json; charset=UTF-8", enabled: true }],
    body: JSON.stringify(
      {
        title: "Patched Title for Post #{{postId}}",
      },
      null,
      2
    ),
  },
  {
    id: "demo-req-delete-post",
    collectionName: "JSONPlaceholder",
    name: "8. Delete Post",
    method: "DELETE",
    url: "{{baseUrl}}/posts/{{postId}}",
    headers: [],
    body: "",
  },
  {
    id: "demo-req-list-users",
    collectionName: "JSONPlaceholder",
    name: "List Users",
    method: "GET",
    url: "{{baseUrl}}/users",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-albums",
    collectionName: "JSONPlaceholder",
    name: "List Albums",
    method: "GET",
    url: "{{baseUrl}}/albums",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-photos",
    collectionName: "JSONPlaceholder",
    name: "List Photos",
    method: "GET",
    url: "{{baseUrl}}/photos",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
  {
    id: "demo-req-list-todos",
    collectionName: "JSONPlaceholder",
    name: "List Todos",
    method: "GET",
    url: "{{baseUrl}}/todos",
    headers: [{ key: "Accept", value: "application/json", enabled: true }],
    body: "",
  },
];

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

  const refreshDemoStatus = useCallback(async () => {
    if (!host?.getDemoServerStatus) return;
    try {
      const st = await host.getDemoServerStatus();
      setDemoServer(st);
    } catch (_) {}
  }, [host]);

  useEffect(() => {
    refreshDemoStatus();
  }, [refreshDemoStatus]);

  const handleToggleDemoServer = useCallback(async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    setDemoError(null);
    try {
      if (demoServer.running) {
        const st = host?.stopDemoServer
          ? await host.stopDemoServer()
          : { running: false, url: null, port: null, embedded: false };
        setDemoServer(st);
      } else {
        const st = host?.startDemoServer
          ? await host.startDemoServer(4010)
          : { running: false, url: null, port: null, embedded: false };
        setDemoServer(st);
        if (st.running && st.url) {
          setJourneys((prev) =>
            prev.map((j) =>
              j.id === activeJourneyId
                ? { ...j, variables: { ...(j.variables || {}), baseUrl: st.url } }
                : j
            )
          );
        }
      }
    } catch (err) {
      setDemoError(err.message || String(err));
    } finally {
      setDemoBusy(false);
    }
  }, [demoBusy, demoServer.running, host, activeJourneyId]);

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
        let stroke = "#6366f1";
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

  const sendSingleRequest = useCallback(
    async ({ method, url, headers, body }) => {
      if (host?.sendRequest) {
        return host.sendRequest({ method, url, headers, body });
      }
      const start = performance.now();
      const resp = await fetch(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" || !body ? undefined : body,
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
    },
    [host]
  );

  // Run the entire journey live
  const handleRunJourney = useCallback(async () => {
    if (isRunning) return;
    setIsRunning(true);
    setRunStates({});
    setRunSummary(null);
    setLiveVars({ ...(activeJourney.variables || {}) });

    try {
      const envVars = host?.getActiveEnvVars ? host.getActiveEnvVars() : {};
      const stepDelaySec = Math.max(0, Number(activeJourney.stepDelaySeconds ?? 1) || 0);
      const summary = await engine.runJourney({
        journey: activeJourney,
        initialVars: { ...envVars, ...(activeJourney.variables || {}) },
        stepDelayMs: Math.round(stepDelaySec * 1000),
        sendRequest: sendSingleRequest,
        onEvent: (evt) => {
          if (evt.type === "step-start") {
            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: { status: "running", method: evt.method, resolvedUrl: evt.url },
            }));
          } else if (evt.type === "step-complete" || evt.type === "step-error") {
            const extractedMap = {};
            for (const ext of evt.result.extractions || []) {
              if (ext.ok && ext.rule?.variableName) {
                extractedMap[ext.rule.variableName] = ext.value;
              }
            }
            const failReason =
              evt.result.error ||
              evt.result.assertions?.find((a) => !a.passed)?.error ||
              evt.result.extractions?.find((e) => !e.ok)?.error ||
              null;

            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: {
                status: evt.result.passed ? "passed" : "failed",
                method: evt.result.method,
                resolvedUrl: evt.result.url,
                httpStatus: evt.result.response?.status,
                durationMs: evt.result.durationMs,
                error: failReason,
                extracted: extractedMap,
                response: evt.result.response,
                assertions: evt.result.assertions,
                extractions: evt.result.extractions,
              },
            }));
            if (evt.varsSnapshot) {
              setLiveVars(evt.varsSnapshot);
            }
          }
        },
      });
      setRunSummary(summary);
      setLiveVars(summary.finalVars || {});
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, activeJourney, engine, host, sendSingleRequest]);

  // Run just the currently selected step using current live/journey variables
  const handleRunSingleStep = useCallback(async () => {
    if (!selectedNode || isRunning) return;
    setIsRunning(true);
    try {
      const envVars = host?.getActiveEnvVars ? host.getActiveEnvVars() : {};
      const singleJourney = {
        ...activeJourney,
        nodes: [selectedNode],
        edges: [],
      };
      await engine.runJourney({
        journey: singleJourney,
        initialVars: { ...envVars, ...(activeJourney.variables || {}), ...liveVars },
        sendRequest: sendSingleRequest,
        onEvent: (evt) => {
          if (evt.type === "step-start") {
            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: { status: "running", method: evt.method, resolvedUrl: evt.url },
            }));
          } else if (evt.type === "step-complete" || evt.type === "step-error") {
            const extractedMap = {};
            for (const ext of evt.result.extractions || []) {
              if (ext.ok && ext.rule?.variableName) {
                extractedMap[ext.rule.variableName] = ext.value;
              }
            }
            const failReason =
              evt.result.error ||
              evt.result.assertions?.find((a) => !a.passed)?.error ||
              evt.result.extractions?.find((e) => !e.ok)?.error ||
              null;

            setRunStates((prev) => ({
              ...prev,
              [evt.nodeId]: {
                status: evt.result.passed ? "passed" : "failed",
                method: evt.result.method,
                resolvedUrl: evt.result.url,
                httpStatus: evt.result.response?.status,
                durationMs: evt.result.durationMs,
                error: failReason,
                extracted: extractedMap,
                response: evt.result.response,
                assertions: evt.result.assertions,
                extractions: evt.result.extractions,
              },
            }));
            if (evt.varsSnapshot) {
              setLiveVars((prev) => ({ ...prev, ...evt.varsSnapshot }));
            }
          }
        },
      });
      setInspectorTab("response");
    } finally {
      setIsRunning(false);
    }
  }, [selectedNode, isRunning, activeJourney, engine, host, liveVars, sendSingleRequest]);

  const handleLoadJsonPlaceholderDemo = useCallback(() => {
    const demo = engine.createJsonPlaceholderDemoJourney("https://jsonplaceholder.typicode.com");
    setJourneys((prev) => [demo, ...prev]);
    setActiveJourneyId(demo.id);
    setSelectedNodeId("step-list-posts");
    setRunStates({});
    setRunSummary(null);
    setTimeout(() => reactFlow.fitView({ padding: 0.16, duration: 300 }), 60);
  }, [engine, reactFlow]);

  const handleNewJourney = useCallback(() => {
    const fresh = createBlankJourney();
    setJourneys((prev) => [fresh, ...prev]);
    setActiveJourneyId(fresh.id);
    setSelectedNodeId(null);
    setRunStates({});
    setRunSummary(null);
  }, []);

  const handleQuickExtract = useCallback(
    (ruleDraft) => {
      if (!selectedNode) return;
      const existing = selectedNode.data?.extractions || [];
      const newRule = {
        id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        source: "body",
        ...ruleDraft,
      };
      updateSelectedNodeData({ extractions: [...existing, newRule] });
      setInspectorTab("extract");
    },
    [selectedNode, updateSelectedNodeData]
  );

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
      {/* Top Toolbar */}
      <div className="js-toolbar">
        <div className="js-toolbar-left">
          <span className="js-exp-badge">EXPERIMENTAL</span>
          <span className="js-toolbar-title">API Journey</span>
          <select
            className="js-select"
            value={activeJourney.id}
            onChange={(e) => {
              setActiveJourneyId(e.target.value);
              setSelectedNodeId(null);
              setRunStates({});
              setRunSummary(null);
            }}
          >
            {journeys.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="js-input js-name-input"
            value={activeJourney.name}
            onChange={(e) => updateActiveJourney({ name: e.target.value })}
            title="Rename active journey"
          />
          <button type="button" className="js-btn js-btn-ghost" onClick={handleNewJourney} title="Create a blank journey">
            + New
          </button>
          <button
            type="button"
            className="js-btn js-btn-ghost"
            onClick={handleLoadJsonPlaceholderDemo}
            title="Load the 8-step JSONPlaceholder REST demo (List → Get → Nested Comments → Filter → Create → Update → Patch → Delete)"
          >
            ✦ Load JSONPlaceholder Demo
          </button>
        </div>

        <div className="js-toolbar-right">
          <button
            type="button"
            className="js-btn js-btn-ghost"
            onClick={() => setShowVarsPopover((v) => !v)}
            title="Configure journey variables"
          >
            Vars ({Object.keys(activeJourney.variables || {}).length})
          </button>
          <label className="js-delay-control" title="Delay in seconds between each API step">
            <span>Delay</span>
            <input
              type="number"
              min="0"
              max="30"
              step="0.5"
              className="js-input js-delay-input"
              value={activeJourney.stepDelaySeconds ?? 1}
              onChange={(e) =>
                updateActiveJourney({
                  stepDelaySeconds: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
            <span>s</span>
          </label>
          <button
            type="button"
            className="js-btn js-btn-run"
            onClick={handleRunJourney}
            disabled={isRunning || (activeJourney.nodes || []).length === 0}
          >
            {isRunning ? "⏳ Running..." : "▶ Run Journey"}
          </button>
          <button
            type="button"
            className="js-btn js-btn-primary"
            onClick={() => setShowExportModal(true)}
            disabled={(activeJourney.nodes || []).length === 0}
          >
            ⚡ Generate Scripts &amp; Save
          </button>
        </div>
      </div>

      {/* Variables Popover */}
      {showVarsPopover && (
        <div className="js-vars-popover">
          <div className="js-vars-popover-head">
            <strong>Journey Variables</strong>
            <button type="button" className="js-btn js-btn-ghost js-btn-xs" onClick={() => setShowVarsPopover(false)}>
              ✕
            </button>
          </div>
          <div className="js-vars-list">
            {Object.entries(activeJourney.variables || {}).map(([k, v]) => (
              <div key={k} className="js-var-row">
                <code className="js-var-key">{k}</code>
                <input
                  type="text"
                  className="js-input js-input-sm"
                  value={v}
                  onChange={(e) =>
                    updateActiveJourney((j) => ({
                      ...j,
                      variables: { ...(j.variables || {}), [k]: e.target.value },
                    }))
                  }
                />
                <button
                  type="button"
                  className="js-btn js-btn-ghost js-btn-xs"
                  onClick={() =>
                    updateActiveJourney((j) => {
                      const next = { ...(j.variables || {}) };
                      delete next[k];
                      return { ...j, variables: next };
                    })
                  }
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <div className="js-var-add">
            <input
              type="text"
              className="js-input js-input-sm"
              placeholder="key"
              value={newVarKey}
              onChange={(e) => setNewVarKey(e.target.value)}
            />
            <input
              type="text"
              className="js-input js-input-sm"
              placeholder="value"
              value={newVarVal}
              onChange={(e) => setNewVarVal(e.target.value)}
            />
            <button
              type="button"
              className="js-btn js-btn-primary js-btn-xs"
              onClick={() => {
                const k = newVarKey.trim();
                if (!k) return;
                updateActiveJourney((j) => ({
                  ...j,
                  variables: { ...(j.variables || {}), [k]: newVarVal },
                }));
                setNewVarKey("");
                setNewVarVal("");
              }}
            >
              Add
            </button>
          </div>
        </div>
      )}

      {/* Live Run Summary Banner */}
      {runSummary && (
        <div className={`js-run-banner ${runSummary.ok ? "passed" : "failed"}`}>
          <div className="js-run-banner-left">
            <strong>{runSummary.ok ? "✓ Journey Passed" : "✕ Journey Failed"}</strong>
            <span>
              {runSummary.passedSteps}/{runSummary.totalSteps} steps passed · {runSummary.durationMs}ms
            </span>
          </div>
          <div className="js-run-banner-vars">
            {Object.entries(runSummary.finalVars || {})
              .filter(([k]) => !["baseUrl", "email", "password"].includes(k))
              .slice(0, 6)
              .map(([k, v]) => (
                <span key={k} className="js-live-var-pill" title={`${k} = ${v}`}>
                  <code>{k}</code>={String(v).length > 18 ? `${String(v).slice(0, 18)}…` : String(v)}
                </span>
              ))}
          </div>
        </div>
      )}

      {/* Main 3-Column Studio: Palette | React Flow Canvas | Step Inspector */}
      <div className="js-workspace">
        {/* Left Drag-and-Drop Palette */}
        <aside className="js-palette">
          <div className="js-palette-head">
            <span>API Palette</span>
            <button
              type="button"
              className="js-btn js-btn-ghost js-btn-xs"
              onClick={() => addNodeToCanvas(null)}
              title="Add blank HTTP step"
            >
              + Step
            </button>
          </div>

          <div
            className="js-drag-card js-drag-blank"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(
                "application/x-journey-request",
                JSON.stringify({ name: "New API Step", method: "GET", url: "{{baseUrl}}/api/..." })
              );
              e.dataTransfer.effectAllowed = "move";
            }}
            onClick={() => addNodeToCanvas(null)}
          >
            <span className="js-method-mini">HTTP</span>
            <span className="js-drag-label">+ Blank API Step (drag or click)</span>
          </div>

          <input
            type="search"
            className="js-input js-palette-search"
            placeholder="Filter workspace APIs..."
            value={paletteFilter}
            onChange={(e) => setPaletteFilter(e.target.value)}
          />

          <div className="js-palette-list">
            {/* Dedicated Demo Only Group */}
            <div className="js-palette-group">
              <button
                type="button"
                className="js-group-header"
                onClick={() => setDemoGroupOpen((v) => !v)}
              >
                <span className="js-group-chevron">{demoGroupOpen ? "▾" : "▸"}</span>
                <span className="js-group-title">JSONPlaceholder APIs</span>
                <span className="js-demo-pill">DEMO</span>
              </button>

              {demoGroupOpen && (
                <div className="js-group-body">
                  <div className="js-demo-note">
                    <div className="js-demo-note-head">
                      <span className="js-demo-dot on" />
                      <span>https://jsonplaceholder.typicode.com</span>
                    </div>
                    <p className="js-demo-note-text">
                      Live public REST API — no local server required. Drag endpoints or click ▶ Run Journey.
                    </p>
                  </div>

                  {filteredDemoRequests.map((req) => (
                    <div
                      key={req.id}
                      className="js-drag-card"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("application/x-journey-request", JSON.stringify(req));
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => addNodeToCanvas(req)}
                      title={`Drag or click to add: ${req.method} ${req.url}`}
                    >
                      <span className={`js-method-mini m-${req.method.toLowerCase()}`}>{req.method}</span>
                      <div className="js-drag-meta">
                        <div className="js-drag-name">{req.name}</div>
                        <div className="js-drag-col">Demo · JSONPlaceholder</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Workspace Collections Group */}
            <div className="js-palette-group">
              <button
                type="button"
                className="js-group-header"
                onClick={() => setWorkspaceGroupOpen((v) => !v)}
              >
                <span className="js-group-chevron">{workspaceGroupOpen ? "▾" : "▸"}</span>
                <span className="js-group-title">Workspace APIs</span>
                <span className="js-group-count">{workspaceRequests.length}</span>
              </button>

              {workspaceGroupOpen && (
                <div className="js-group-body">
                  {groupedWorkspaceRequests.length === 0 ? (
                    <div className="js-palette-empty">
                      Open a collection in the sidebar to drag your own workspace requests here.
                    </div>
                  ) : (
                    groupedWorkspaceRequests.map(([colName, reqs]) => (
                      <div key={colName} className="js-col-subgroup">
                        <div className="js-col-subgroup-label" title={colName}>
                          {colName}
                        </div>
                        {reqs.map((req) => (
                          <div
                            key={req.id}
                            className="js-drag-card"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData("application/x-journey-request", JSON.stringify(req));
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onClick={() => addNodeToCanvas(req)}
                            title={`Drag or click to add: ${req.method} ${req.url}`}
                          >
                            <span className={`js-method-mini m-${req.method.toLowerCase()}`}>{req.method}</span>
                            <div className="js-drag-meta">
                              <div className="js-drag-name">{req.name}</div>
                              <div className="js-drag-col">{req.collectionName}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </aside>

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
                return "#6366f1";
              }}
              maskColor="rgba(17, 19, 24, 0.72)"
            />
          </ReactFlow>
        </div>

        {/* Right Step Inspector */}
        {selectedNode && (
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
            </div>
          </aside>
        )}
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

/**
 * Root Journey Studio component wrapped in a `ReactFlowProvider`.
 *
 * @param {object} props
 * @param {object} props.engine - Journey execution and Postman script/collection generator engine.
 * @param {object} [props.host] - Host bridge callbacks from `frontend/app.js`.
 * @returns {JSX.Element}
 */
export function JourneyStudio(props) {
  return (
    <ReactFlowProvider>
      <JourneyStudioInner {...props} />
    </ReactFlowProvider>
  );
}
