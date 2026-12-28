import React from "react";

export function FlowsBottomToolbar({
  reactFlow,
  bannerError,
  setBannerError,
  toastMsg,
  showBlockPicker,
  setShowBlockPicker,
  blockSearch,
  setBlockSearch,
  filteredBlocks,
  addBlock,
  isRunning,
  handleRunFlow,
  showRunOptions,
  setShowRunOptions,
  stepDelayMs,
  setStepDelayMs,
  stopOnError,
  setStopOnError,
  handleAutoLayout,
  handleUndo,
  handleRedo,
  undoStack,
  redoStack,
  rightDrawer,
  setRightDrawer,
  runLogs,
}) {
  return (
    <>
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
    </>
  );
}
