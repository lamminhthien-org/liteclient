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
  outfile: path.join(rootDir, "frontend/journey-studio.bundle.js"),
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  loader: {
    ".js": "jsx",
    ".jsx": "jsx",
    ".css": "css",
  },
});

console.log("[build:journey] Built frontend/journey-studio.bundle.js and frontend/journey-studio.bundle.css");
