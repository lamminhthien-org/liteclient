/**
 * @fileoverview Collapsible JSON tree and raw text viewer used inside Flows Studio
 * Output / Display blocks and the block inspector drawer.
 */
import React, { useState } from "react";

function JsonNode({ name, value, depth = 0, defaultExpanded = true }) {
  const [expanded, setExpanded] = useState(defaultExpanded && depth < 3);

  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === "object" && !isArray;
  const isExpandable = isArray || isObject;

  if (!isExpandable) {
    let valClass = "pf-json-str";
    let display = String(value);
    if (value === null) {
      valClass = "pf-json-null";
      display = "null";
    } else if (value === undefined) {
      valClass = "pf-json-null";
      display = "undefined";
    } else if (typeof value === "boolean") {
      valClass = "pf-json-bool";
      display = String(value);
    } else if (typeof value === "number") {
      valClass = "pf-json-num";
      display = String(value);
    } else if (typeof value === "string") {
      valClass = "pf-json-str";
      display = `"${value}"`;
    }

    return (
      <div className="pf-json-row" style={{ paddingLeft: depth * 14 }}>
        {name !== undefined && <span className="pf-json-key">{name}: </span>}
        <span className={valClass}>{display}</span>
      </div>
    );
  }

  const entries = isArray ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  const countLabel = isArray
    ? `${entries.length} ${entries.length === 1 ? "item" : "items"} []`
    : `${entries.length} ${entries.length === 1 ? "key" : "keys"} {}`;

  return (
    <div className="pf-json-branch">
      <div
        className="pf-json-row pf-json-toggle"
        style={{ paddingLeft: depth * 14 }}
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
      >
        <span className="pf-json-caret">{expanded ? "▾" : "▸"}</span>
        {name !== undefined && <span className="pf-json-key">{name}: </span>}
        <span className="pf-json-meta">{countLabel}</span>
      </div>
      {expanded && (
        <div className="pf-json-children">
          {entries.map(([k, v]) => (
            <JsonNode key={k} name={k} value={v} depth={depth + 1} defaultExpanded={depth < 2} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Renders arbitrary JSON values either as an interactive collapsible tree (`mode="json"`)
 * or as formatted raw text (`mode="raw"`).
 *
 * @param {object} props
 * @param {*} props.data - Value to display (`undefined` renders an empty-state placeholder).
 * @param {"json" | "raw"} [props.mode="json"] - Display mode.
 * @returns {JSX.Element}
 */
export function JsonTreeViewer({ data, mode = "json" }) {
  if (data === undefined) {
    return <div className="pf-json-empty">No data yet. Run the flow to inspect values.</div>;
  }

  if (mode === "raw") {
    const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
    return <pre className="pf-json-raw">{text}</pre>;
  }

  if (Array.isArray(data)) {
    if (data.length === 0) {
      return <div className="pf-json-row pf-json-meta">0 items []</div>;
    }
    return (
      <div className="pf-json-tree">
        {data.map((item, idx) => (
          <JsonNode key={idx} name={String(idx)} value={item} depth={0} defaultExpanded={idx < 3} />
        ))}
      </div>
    );
  }

  if (data !== null && typeof data === "object") {
    return (
      <div className="pf-json-tree">
        {Object.entries(data).map(([k, v]) => (
          <JsonNode key={k} name={k} value={v} depth={0} defaultExpanded />
        ))}
      </div>
    );
  }

  return (
    <div className="pf-json-tree">
      <JsonNode value={data} depth={0} />
    </div>
  );
}
