/**
 * @fileoverview esbuild bundler for the React Flow-based Flows / Journey Studio UI.
 *
 * Compiles `journey-studio/src/index.jsx` (and its CSS imports) into a minified
 * browser IIFE bundle at `frontend/flows-studio.bundle.js` and
 * `frontend/flows-studio.bundle.css`, exposing `window.FlowsStudio` (and legacy
 * `window.JourneyStudio`) for `frontend/app.js` to mount.
 *
 * @usage
 *   node scripts/build-journey-studio.mjs
 *   npm run build:flows
 */
import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

await esbuild.build({
  entryPoints: [path.join(rootDir, "journey-studio/src/index.jsx")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: path.join(rootDir, "frontend/flows-studio.bundle.js"),
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  loader: {
    ".js": "jsx",
    ".jsx": "jsx",
    ".css": "css",
  },
});

console.log("[build:flows] Built frontend/flows-studio.bundle.js and frontend/flows-studio.bundle.css");
