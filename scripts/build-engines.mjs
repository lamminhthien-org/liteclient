#!/usr/bin/env node
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

export const ENGINES = [
  { name: "auth-engine", globalName: "AuthEngine" },
  { name: "body-engine", globalName: "BodyEngine" },
  { name: "code-snippet-engine", globalName: "PostmanCodeSnippetEngine" },
  { name: "collection-ops", globalName: "CollectionOps" },
  { name: "curl-parser", globalName: "CurlParser" },
  { name: "docs-engine", globalName: "DocsEngine" },
  { name: "export-collection", globalName: "ExportCollection" },
  { name: "flows-engine", globalName: "FlowsEngine" },
  { name: "import-collection", globalName: "ImportCollection" },
  { name: "journey-engine", globalName: "JourneyEngine" },
  { name: "runner-engine", globalName: "CollectionRunner" },
  { name: "script-editor-engine", globalName: "ScriptEditorEngine" },
  { name: "script-templates", globalName: "ScriptTemplates" },
  { name: "scripts-engine", globalName: "ScriptsEngine" },
];

async function buildAll() {
  await Promise.all(
    ENGINES.map(async ({ name, globalName }) => {
      const entry = path.join(rootDir, "frontend", "engines", name, "index.js");
      const outfile = path.join(rootDir, "frontend", `${name}.js`);
      await build({
        entryPoints: [entry],
        outfile,
        bundle: true,
        format: "iife",
        globalName: "__EngineExport",
        platform: "neutral",
        target: ["es2020"],
        banner: {
          js: `/* Generated from frontend/engines/${name}/ — run \`npm run build:engines\` to rebuild. */\n((root) => {`,
        },
        footer: {
          js: `if (typeof module === "object" && module.exports) {\n  module.exports = __EngineExport;\n} else {\n  root.${globalName} = __EngineExport;\n}\n})(typeof globalThis !== "undefined" ? globalThis : this);`,
        },
      });
    })
  );
  console.log(`Built ${ENGINES.length} frontend engines.`);
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
