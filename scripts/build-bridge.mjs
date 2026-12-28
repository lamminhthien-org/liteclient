import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

await esbuild.build({
  entryPoints: [path.join(rootDir, "bridge/src/index.js")],
  bundle: true,
  minify: false,
  format: "iife",
  globalName: "__POSTMAN_BRIDGE_API__",
  target: ["es2020"],
  outfile: path.join(rootDir, "bridge/postman-bridge.js"),
  banner: {
    js: "/**\n * LiteClient — Injected Fetch & XMLHttpRequest Proxy Bridge\n * Built from bridge/src/ via scripts/build-bridge.mjs\n */\n(function () {",
  },
  footer: {
    js: `var __api = __POSTMAN_BRIDGE_API__.default || __POSTMAN_BRIDGE_API__;
if (typeof module !== "undefined" && module.exports) {
  module.exports = __api;
} else if (typeof window !== "undefined") {
  __api.createPostmanBridge(window, { syncInitialConfig: true });
}
})();`,
  },
});

console.log("[build:bridge] Built bridge/postman-bridge.js");
