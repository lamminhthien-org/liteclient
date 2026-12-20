import React from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./flows-studio.css";
import { FlowsStudio } from "./FlowsStudio.jsx";

const mountedRoots = new WeakMap();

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
