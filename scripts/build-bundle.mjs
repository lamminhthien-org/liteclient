#!/usr/bin/env node
/**
 * @fileoverview Cross-platform Tauri v2 desktop bundle builder for LiteClient.
 *
 * Detects the host OS (macOS, Windows, or Linux), selects appropriate default
 * installer bundle formats (`app,dmg`, `nsis,msi`, or `appimage[,deb][,rpm]`),
 * resolves the Tauri CLI binary (`node_modules/.bin/tauri`, `cargo tauri`, or
 * `npx @tauri-apps/cli@2`), and runs `tauri build`.
 *
 * @usage
 *   node scripts/build-bundle.mjs [options] [-- <extra tauri build flags>]
 *   npm run build:bundle
 *
 * @flags
 *   --dry-run              Print the detected OS, bundles, and command without building.
 *   --bundles, -b <list>   Override default OS bundle targets (e.g. `--bundles dmg`).
 *   --debug, -d            Build with the Cargo debug profile instead of release.
 *   --target, -t <triple>  Cross-compile for a specific Rust target triple.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function hasCommand(cmd, args = ["--version"]) {
  const res = spawnSync(cmd, args, {
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  return res.status === 0;
}

function detectOsBundles(platform) {
  switch (platform) {
    case "darwin":
      return {
        osName: "macOS",
        bundles: ["app", "dmg"],
      };
    case "win32":
      return {
        osName: "Windows",
        bundles: ["nsis", "msi"],
      };
    case "linux": {
      const bundles = ["appimage"];
      if (hasCommand("dpkg-deb", ["--version"])) bundles.push("deb");
      if (hasCommand("rpmbuild", ["--version"])) bundles.push("rpm");
      return {
        osName: "Linux",
        bundles,
      };
    }
    default:
      return {
        osName: platform,
        bundles: ["all"],
      };
  }
}

function resolveTauriCommand() {
  const localBin = path.join(
    rootDir,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tauri.cmd" : "tauri"
  );
  if (existsSync(localBin)) {
    return { cmd: localBin, prefixArgs: [] };
  }

  if (hasCommand("cargo", ["tauri", "--version"])) {
    return { cmd: "cargo", prefixArgs: ["tauri"] };
  }

  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  return { cmd: npxCmd, prefixArgs: ["--yes", "@tauri-apps/cli@2"] };
}

/**
 * Parses CLI flags, resolves the Tauri CLI and platform bundle targets, and
 * executes `tauri build` (or prints the planned command when `--dry-run` is set).
 *
 * @returns {void}
 */
function main() {
  const rawArgs = process.argv.slice(2);
  const dryRun = rawArgs.includes("--dry-run");
  const passthroughArgs = rawArgs.filter((arg) => arg !== "--dry-run");

  const hasExplicitBundles = passthroughArgs.some(
    (arg) => arg === "--bundles" || arg === "-b" || arg.startsWith("--bundles=")
  );

  const { osName, bundles } = detectOsBundles(process.platform);
  const { cmd, prefixArgs } = resolveTauriCommand();

  const tauriArgs = [...prefixArgs, "build"];
  if (!hasExplicitBundles) {
    tauriArgs.push("--bundles", bundles.join(","));
  }
  tauriArgs.push(...passthroughArgs);

  console.log(`Detected OS: ${osName} (${process.platform}/${process.arch})`);
  if (!hasExplicitBundles) {
    console.log(`Bundle targets: ${bundles.join(", ")}`);
  }
  console.log(`Running: ${cmd} ${tauriArgs.join(" ")}`);

  if (dryRun) {
    console.log("Dry run complete (no build executed).");
    return;
  }

  const result = spawnSync(cmd, tauriArgs, {
    cwd: rootDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  if (result.error) {
    console.error(`Failed to start Tauri CLI: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  const profile = passthroughArgs.includes("--debug") || passthroughArgs.includes("-d")
    ? "debug"
    : "release";
  const targetFlagIdx = passthroughArgs.findIndex((arg) => arg === "--target" || arg === "-t");
  const targetTriple =
    targetFlagIdx !== -1 && passthroughArgs[targetFlagIdx + 1]
      ? passthroughArgs[targetFlagIdx + 1]
      : null;

  const bundleDir = targetTriple
    ? path.join(rootDir, "src-tauri", "target", targetTriple, profile, "bundle")
    : path.join(rootDir, "src-tauri", "target", profile, "bundle");
  console.log(`\nBundle build complete! Artifacts are in:\n  ${bundleDir}`);
}

main();
