import { useCallback } from "react";
import { createBlankJourney } from "./journeyConstants.js";

export function useJourneyRunner({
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
}) {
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

  return {
    refreshDemoStatus,
    handleToggleDemoServer,
    sendSingleRequest,
    handleRunJourney,
    handleRunSingleStep,
    handleLoadJsonPlaceholderDemo,
    handleNewJourney,
    handleQuickExtract,
  };
}
