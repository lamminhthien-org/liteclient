/**
 * @fileoverview Floating quick-action toolbar displayed above a selected block
 * node in the Flows Studio canvas.
 */
import React, { useState } from "react";

const ACCENT_COLORS = [
  { id: "none", label: "Default", hex: null },
  { id: "indigo", label: "Indigo", hex: "#6366f1" },
  { id: "blue", label: "Blue", hex: "#4f8ef7" },
  { id: "green", label: "Green", hex: "#3ddc84" },
  { id: "purple", label: "Purple", hex: "#a78bfa" },
  { id: "yellow", label: "Yellow", hex: "#f5b942" },
  { id: "red", label: "Red", hex: "#f87171" },
];

/**
 * Renders quick-action controls (inspect, accent color picker, enable/disable,
 * duplicate, and delete) for a Flows Studio block node.
 *
 * @param {object} props
 * @param {string} props.nodeId - ID of the target React Flow node.
 * @param {boolean} [props.disabled] - Whether the block is currently bypassed during execution.
 * @param {string | null} [props.accentColor] - Active hex accent color or `null` for default.
 * @param {(nodeId: string) => void} [props.onDuplicate] - Duplicates the block on the canvas.
 * @param {(nodeId: string) => void} [props.onToggleDisable] - Toggles the block's disabled state.
 * @param {(nodeId: string, hex: string | null) => void} [props.onChangeColor] - Updates the block accent color.
 * @param {(nodeId: string) => void} [props.onOpenInspector] - Opens the side inspector for this block.
 * @param {(nodeId: string) => void} [props.onDelete] - Deletes the block from the canvas.
 * @param {boolean} [props.canDelete=true] - Whether the delete button is shown (false for Start block).
 * @returns {JSX.Element}
 */
export function BlockFloatingToolbar({
  nodeId,
  disabled,
  accentColor,
  onDuplicate,
  onToggleDisable,
  onChangeColor,
  onOpenInspector,
  onDelete,
  canDelete = true,
}) {
  const [showColors, setShowColors] = useState(false);

  return (
    <div
      className="pf-block-toolbar nodrag nopan"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="pf-bt-btn"
        title="Inspect Block Details"
        onClick={() => onOpenInspector?.(nodeId)}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M8 2.5L9.5 6.2L13.5 7.5L9.5 8.8L8 12.5L6.5 8.8L2.5 7.5L6.5 6.2L8 2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
        </svg>
      </button>

      <div className="pf-bt-color-wrap">
        <button
          type="button"
          className="pf-bt-btn"
          title="Block Accent Color"
          onClick={() => setShowColors((v) => !v)}
        >
          <span
            className="pf-bt-color-dot"
            style={{ background: accentColor || "#8b949e" }}
          />
        </button>
        {showColors && (
          <div className="pf-bt-color-menu">
            {ACCENT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`pf-bt-swatch ${accentColor === c.hex ? "active" : ""}`}
                style={{ background: c.hex || "#30363d" }}
                title={c.label}
                onClick={() => {
                  onChangeColor?.(nodeId, c.hex);
                  setShowColors(false);
                }}
              />
            ))}
          </div>
        )}
      </div>

      <button
        type="button"
        className={`pf-bt-btn ${disabled ? "active" : ""}`}
        title={disabled ? "Enable Block" : "Disable Block"}
        onClick={() => onToggleDisable?.(nodeId)}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.3"/>
          <path d="M8 5v6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
        </svg>
      </button>

      <button
        type="button"
        className="pf-bt-btn"
        title="Duplicate Block"
        onClick={() => onDuplicate?.(nodeId)}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
          <path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" stroke="currentColor" strokeWidth="1.3"/>
        </svg>
      </button>

      {canDelete && (
        <button
          type="button"
          className="pf-bt-btn danger"
          title="Delete Block"
          onClick={() => onDelete?.(nodeId)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path d="M3 4.5h10M6.2 4.5V3a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.5M5 4.5l.6 8a1 1 0 0 0 1 .9h2.8a1 1 0 0 0 1-.9l.6-8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
      )}
    </div>
  );
}
