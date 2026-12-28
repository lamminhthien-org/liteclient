import React from "react";

export function JourneyPalette({
  paletteFilter,
  setPaletteFilter,
  refreshWorkspaceRequests,
  demoGroupOpen,
  setDemoGroupOpen,
  demoServer,
  demoBusy,
  demoError,
  handleToggleDemoServer,
  filteredDemoRequests,
  workspaceGroupOpen,
  setWorkspaceGroupOpen,
  groupedWorkspaceRequests,
  addNodeToCanvas,
}) {
  return (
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

  );
}
