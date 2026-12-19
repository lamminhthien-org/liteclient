import React from "react";
import { createRoot } from "react-dom/client";
import "./journey-studio.css";
import { JourneyStudio } from "./JourneyStudio.jsx";

const mountedRoots = new WeakMap();

export function mount(container, host) {
  if (!container) return;
  let root = mountedRoots.get(container);
  if (!root) {
    root = createRoot(container);
    mountedRoots.set(container, root);
  }
  const engine = window.JourneyEngine;
  if (!engine) {
    throw new Error("window.JourneyEngine must be loaded before JourneyStudio.mount()");
  }
  root.render(<JourneyStudio engine={engine} host={host || {}} />);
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
  window.JourneyStudio = { mount, unmount };
}
