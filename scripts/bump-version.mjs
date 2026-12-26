#!/usr/bin/env node
/**
 * @fileoverview Synchronized semantic version bumper for LiteClient.
 *
 * Updates the version string in lockstep across `package.json`,
 * `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`,
 * with optional Git commit and annotated release tag creation.
 *
 * @usage
 *   node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [options]
 *   npm run version:patch | version:minor | version:major
 *
 * @flags
 *   --dry-run    Preview version updates and Git commands without modifying files.
 *   --commit     Stage updated files and commit (`chore: bump version to vX.Y.Z`).
 *   --tag        Create an annotated Git tag `vX.Y.Z` (implies `--commit`).
 *   -h, --help   Print CLI usage instructions and exit.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const FILES = {
  packageJson: path.join(ROOT, "package.json"),
  tauriConf: path.join(ROOT, "src-tauri", "tauri.conf.json"),
  cargoToml: path.join(ROOT, "src-tauri", "Cargo.toml"),
  cargoLock: path.join(ROOT, "src-tauri", "Cargo.lock"),
};

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

function printUsage() {
  console.log(`Usage:
  node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [options]

Options:
  --dry-run   Preview changes without writing files
  --commit    Create a git commit after bumping ("chore: bump version to vX.Y.Z")
  --tag       Create an annotated git tag ("vX.Y.Z") after committing (implies --commit)
  -h, --help  Show this help message

Examples:
  npm run version:patch
  npm run version:minor
  npm run version:major
  npm run version:bump -- 0.2.0
  npm run version:bump -- patch --tag
  npm run version:bump -- minor --dry-run`);
}

function parseArgs(argv) {
  const flags = {
    dryRun: false,
    commit: false,
    tag: false,
    help: false,
  };
  let target = null;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      flags.dryRun = true;
    } else if (arg === "--commit") {
      flags.commit = true;
    } else if (arg === "--tag") {
      flags.tag = true;
      flags.commit = true;
    } else if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!target) {
      target = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return { target, flags };
}

function computeNextVersion(currentVersion, target) {
  const match = SEMVER_RE.exec(currentVersion);
  if (!match) {
    throw new Error(`Current version "${currentVersion}" is not valid semver.`);
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (target === "patch") {
    return `${major}.${minor}.${patch + 1}`;
  }
  if (target === "minor") {
    return `${major}.${minor + 1}.0`;
  }
  if (target === "major") {
    return `${major + 1}.0.0`;
  }

  const cleaned = target.replace(/^v/, "");
  if (!SEMVER_RE.test(cleaned)) {
    throw new Error(
      `Invalid version "${target}". Expected patch, minor, major, or semver (e.g. 0.2.0).`
    );
  }
  return cleaned;
}

function updateJsonVersion(filePath, nextVersion) {
  const raw = fs.readFileSync(filePath, "utf8");
  const replaced = raw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`
  );
  if (replaced === raw) {
    throw new Error(`Could not find "version" field in ${path.relative(ROOT, filePath)}`);
  }
  return replaced;
}

function updateCargoTomlVersion(filePath, nextVersion) {
  const raw = fs.readFileSync(filePath, "utf8");
  const replaced = raw.replace(
    /(\[package\][\s\S]*?\nversion\s*=\s*")([^"]+)(")/,
    `$1${nextVersion}$3`
  );
  if (replaced === raw) {
    throw new Error(`Could not find [package] version in ${path.relative(ROOT, filePath)}`);
  }
  return replaced;
}

function updateCargoLockVersion(filePath, nextVersion) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const replaced = raw.replace(
    /(\[\[package\]\]\nname = "liteclient"\nversion = ")([^"]+)(")/,
    `$1${nextVersion}$3`
  );
  if (replaced === raw) {
    throw new Error(
      `Could not find liteclient package version in ${path.relative(ROOT, filePath)}`
    );
  }
  return replaced;
}

function runGit(args) {
  execFileSync("git", args, { cwd: ROOT, stdio: "inherit" });
}

/**
 * CLI entry point that parses arguments, computes the next semver, updates all
 * manifest files, and optionally commits and tags the release in Git.
 *
 * @returns {void}
 */
function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\n`);
    printUsage();
    process.exit(1);
  }

  if (parsed.flags.help || !parsed.target) {
    printUsage();
    process.exit(parsed.flags.help ? 0 : 1);
  }

  const pkg = JSON.parse(fs.readFileSync(FILES.packageJson, "utf8"));
  const currentVersion = pkg.version;
  const nextVersion = computeNextVersion(currentVersion, parsed.target);

  if (nextVersion === currentVersion) {
    console.error(`Version is already ${currentVersion}.`);
    process.exit(1);
  }

  const updates = [
    {
      file: FILES.packageJson,
      content: updateJsonVersion(FILES.packageJson, nextVersion),
    },
    {
      file: FILES.tauriConf,
      content: updateJsonVersion(FILES.tauriConf, nextVersion),
    },
    {
      file: FILES.cargoToml,
      content: updateCargoTomlVersion(FILES.cargoToml, nextVersion),
    },
  ];

  const cargoLockContent = updateCargoLockVersion(FILES.cargoLock, nextVersion);
  if (cargoLockContent !== null) {
    updates.push({
      file: FILES.cargoLock,
      content: cargoLockContent,
    });
  }

  const prefix = parsed.flags.dryRun ? "[dry-run] " : "";
  console.log(`${prefix}Bumping version: ${currentVersion} -> ${nextVersion}`);

  for (const { file, content } of updates) {
    const rel = path.relative(ROOT, file);
    if (!parsed.flags.dryRun) {
      fs.writeFileSync(file, content, "utf8");
    }
    console.log(`  ${prefix}updated ${rel}`);
  }

  if (parsed.flags.dryRun) {
    if (parsed.flags.commit) {
      console.log(`  [dry-run] git commit -m "chore: bump version to v${nextVersion}"`);
    }
    if (parsed.flags.tag) {
      console.log(`  [dry-run] git tag -a v${nextVersion} -m "Release v${nextVersion}"`);
    }
    return;
  }

  if (parsed.flags.commit) {
    const relFiles = updates.map(({ file }) => path.relative(ROOT, file));
    runGit(["add", ...relFiles]);
    runGit(["commit", "-m", `chore: bump version to v${nextVersion}`]);
  }

  if (parsed.flags.tag) {
    runGit(["tag", "-a", `v${nextVersion}`, "-m", `Release v${nextVersion}`]);
    console.log(`\nCreated tag v${nextVersion}. Push with:\n  git push origin main --follow-tags`);
  } else {
    console.log(
      `\nNext steps:\n  git diff\n  git commit -am "chore: bump version to v${nextVersion}"\n  git tag v${nextVersion} && git push origin v${nextVersion}`
    );
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
