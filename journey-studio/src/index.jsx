/**
 * @fileoverview Browser entry point for the bundled Flows / Journey Studio React app.
 *
 * Exposes `window.FlowsStudio` (and legacy alias `window.JourneyStudio`) with
 * {@link mount} and {@link unmount} helpers so the vanilla JS host (`frontend/app.js`)
 * can mount the React Flow canvas into an arbitrary DOM container.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./flows-studio.css";
import { FlowsStudio } from "./FlowsStudio.jsx";

const mountedRoots = new WeakMap();

/**
 * Mounts (or re-renders) the {@link FlowsStudio} React tree inside `container`.
 *
 * Requires `window.FlowsEngine` to be loaded prior to invocation.
 *
 * @param {HTMLElement | null} container - Host DOM element to render into.
 * @param {object} [host] - Host bridge callbacks provided by `frontend/app.js`
 *   (request execution, collection persistence, cloud sync, demo server controls, etc.).
 * @returns {void}
 */
export function mount(container, host) {
  if (!container) return;
  let root = mountedRoots.get(container);
  if (!root) {
    root = createRoot(container);
    mountedRoots.set(container, root);
  }
  const engine = window.FlowsEngine;
  if (!engine) {
    throw new Error("window.FlowsEngine must be loaded before FlowsStudio.mount()");
  }
  root.render(<FlowsStudio engine={engine} host={host || {}} />);
}

/**
 * Unmounts the React root previously mounted into `container` and releases its reference.
 *
 * @param {HTMLElement | null} container - Host DOM element previously passed to {@link mount}.
 * @returns {void}
 */
export function unmount(container) {
  if (!container) return;
  const root = mountedRoots.get(container);
  if (root) {
    root.unmount();
    mountedRoots.delete(container);
  }
}

if (typeof window !== "undefined") {
  window.FlowsStudio = { mount, unmount };
  // Keep legacy alias for backward compatibility
  window.JourneyStudio = window.FlowsStudio;
}
