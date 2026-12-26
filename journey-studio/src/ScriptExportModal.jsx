/**
 * @fileoverview Modal dialog for previewing, copying, exporting, and syncing
 * auto-generated Postman test scripts and v2.1 collections from a Journey Studio flow.
 */
import React, { useMemo, useState } from "react";

/**
 * Displays generated collection-level scripts, per-request `pm.test` scripts, and
 * full Postman v2.1 JSON, with actions to copy, download, save locally, or sync to
 * Postman Cloud.
 *
 * @param {object} props
 * @param {object} props.journey - Active journey model (name, nodes, edges, variables).
 * @param {object} props.engine - `JourneyEngine` / `FlowsEngine` instance providing script/collection builders.
 * @param {object} [props.host] - Host bridge (`saveGeneratedCollection`, `saveAndSyncToPostman`).
 * @param {() => void} props.onClose - Callback invoked when the modal is dismissed.
 * @returns {JSX.Element}
 */
export function ScriptExportModal({ journey, engine, host, onClose }) {
  const [collectionName, setCollectionName] = useState(journey.name || "API Journey Collection");
  const [activeTab, setActiveTab] = useState("overall");
  const [statusMsg, setStatusMsg] = useState(null);
  const [copied, setCopied] = useState(false);

  const journeyCopy = useMemo(
    () => ({ ...journey, name: collectionName.trim() || "API Journey Collection" }),
    [journey, collectionName]
  );

  const localCollection = useMemo(
    () => engine.buildLocalCollectionFromJourney(journeyCopy),
    [engine, journeyCopy]
  );

  const postmanV21 = useMemo(
    () => engine.buildPostmanV21CollectionFromJourney(journeyCopy),
    [engine, journeyCopy]
  );

  const overallScript = useMemo(() => {
    const header = engine.generateCollectionLevelScript(journeyCopy);
    const stepsBlock = localCollection.items
      .map(
        (item, idx) =>
          `// -------------------------------------------------------------------------\n` +
          `// Step ${idx + 1}: ${item.method} ${item.name}\n` +
          `// URL: ${item.url}\n` +
          `// -------------------------------------------------------------------------\n` +
          (item.scripts?.afterResponse || "")
      )
      .join("\n");
    return `${header}\n${stepsBlock}`;
  }, [engine, journeyCopy, localCollection]);

  const v21JsonText = useMemo(() => JSON.stringify(postmanV21, null, 2), [postmanV21]);

  function handleCopy() {
    const text = activeTab === "v21" ? v21JsonText : overallScript;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  function handleDownloadJson() {
    const blob = new Blob([v21JsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = collectionName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "api-journey";
    a.href = url;
    a.download = `${safeName}.postman_collection.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({ type: "success", text: `Downloaded ${safeName}.postman_collection.json (Postman v2.1)` });
  }

  function handleSaveLocal() {
    if (host?.saveGeneratedCollection) {
      const saved = host.saveGeneratedCollection(localCollection);
      setStatusMsg({
        type: "success",
        text: `Saved "${saved?.name || localCollection.name}" (${localCollection.items.length} requests + test scripts) to Local Collections!`,
      });
    } else {
      setStatusMsg({ type: "error", text: "Local Collection host bridge is unavailable." });
    }
  }

  function handleSyncToPostmanCloud() {
    if (host?.saveAndSyncToPostman) {
      host.saveAndSyncToPostman(localCollection);
      setStatusMsg({
        type: "success",
        text: `Saved "${localCollection.name}" locally and opened Postman Cloud Sync.`,
      });
    } else {
      handleSaveLocal();
    }
  }

  return (
    <div className="js-modal-backdrop" onClick={onClose}>
      <div className="js-modal" onClick={(e) => e.stopPropagation()}>
        <div className="js-modal-header">
          <div>
            <h3>Generate Postman Test Scripts &amp; Collection</h3>
            <p className="js-modal-sub">
              {localCollection.items.length} ordered requests · {localCollection.variables.length} variables · Auto-generated{" "}
              <code>pm.test</code> &amp; data extraction scripts
            </p>
          </div>
          <button type="button" className="js-btn js-btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="js-modal-name-row">
          <label>Collection Name</label>
          <input
            type="text"
            className="js-input"
            value={collectionName}
            onChange={(e) => setCollectionName(e.target.value)}
            placeholder="My API Journey Collection"
          />
        </div>

        <div className="js-modal-tabs">
          <button
            type="button"
            className={`js-tab-btn ${activeTab === "overall" ? "active" : ""}`}
            onClick={() => setActiveTab("overall")}
          >
            Overall Collection Scripts
          </button>
          <button
            type="button"
            className={`js-tab-btn ${activeTab === "steps" ? "active" : ""}`}
            onClick={() => setActiveTab("steps")}
          >
            Per-Request Scripts ({localCollection.items.length})
          </button>
          <button
            type="button"
            className={`js-tab-btn ${activeTab === "v21" ? "active" : ""}`}
            onClick={() => setActiveTab("v21")}
          >
            Postman v2.1 JSON
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" className="js-btn js-btn-ghost js-btn-xs" onClick={handleCopy}>
            {copied ? "✓ Copied" : "Copy"}
          </button>
        </div>

        <div className="js-modal-body">
          {activeTab === "overall" && <pre className="js-code-block">{overallScript}</pre>}

          {activeTab === "steps" && (
            <div className="js-steps-script-list">
              {localCollection.items.map((item, idx) => (
                <div key={item.id} className="js-step-script-card">
                  <div className="js-step-script-head">
                    <span className="js-method-mini">{item.method}</span>
                    <strong>
                      {idx + 1}. {item.name}
                    </strong>
                    <span className="js-muted">{item.url}</span>
                  </div>
                  <pre className="js-code-block">{item.scripts?.afterResponse || "// No script"}</pre>
                </div>
              ))}
            </div>
          )}

          {activeTab === "v21" && <pre className="js-code-block">{v21JsonText}</pre>}
        </div>

        {statusMsg && (
          <div className={`js-modal-status ${statusMsg.type === "error" ? "error" : "success"}`}>
            {statusMsg.text}
          </div>
        )}

        <div className="js-modal-footer">
          <button type="button" className="js-btn js-btn-ghost" onClick={handleDownloadJson}>
            ⬇ Export Postman v2.1 JSON
          </button>
          <div className="js-modal-footer-right">
            <button type="button" className="js-btn js-btn-secondary" onClick={handleSaveLocal}>
              💾 Save to Local Collection
            </button>
            <button type="button" className="js-btn js-btn-primary" onClick={handleSyncToPostmanCloud}>
              ☁ Store in Postman Cloud
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
