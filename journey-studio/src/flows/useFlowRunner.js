import { useCallback } from "react";

export function useFlowRunner({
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
}) {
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

  return {
    handleRunFlow,
    handleDeployToCollection,
    handleShareFlowJson,
    handleExportPostmanCollection,
    handleCreateNewFlow,
    handleLoadPreset,
    handleDeleteCurrentFlow,
    handleToggleDemoServer,
  };
}
