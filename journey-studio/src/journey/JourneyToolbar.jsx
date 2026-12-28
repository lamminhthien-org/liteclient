import React from "react";

export function JourneyToolbar({
  journeys,
  activeJourney,
  activeJourneyId,
  setActiveJourneyId,
  setSelectedNodeId,
  updateActiveJourney,
  handleNewJourney,
  handleLoadJsonPlaceholderDemo,
  demoServer,
  demoBusy,
  demoError,
  handleToggleDemoServer,
  showVarsPopover,
  setShowVarsPopover,
  newVarKey,
  setNewVarKey,
  newVarVal,
  setNewVarVal,
  liveVars,
  isRunning,
  handleRunJourney,
  setShowExportModal,
  runSummary,
  setRunSummary,
  setRunStates,
  setLiveVars,
}) {
  return (
    <>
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

    </>
  );
}
