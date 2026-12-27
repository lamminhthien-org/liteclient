#!/usr/bin/env node
/**
 * Generates docs/releases.json from CI build artifacts or GitHub Release assets.
 *
 * Usage:
 *   node scripts/generate-release-manifest.mjs \
 *     --version 1.7.4 \
 *     --tag v1.7.4 \
 *     --repo lamminhthien-org/liteclient \
 *     --artifacts-dir artifacts \
 *     --out docs/releases.json
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = 'true';
      }
    }
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function classifyAsset(filename) {
  const lower = filename.toLowerCase();

  let os = null;
  let format = null;
  let formatLabel = null;
  let primary = false;

  if (lower.endsWith('.dmg')) {
    os = 'macos';
    format = 'dmg';
    formatLabel = 'macOS Disk Image (.dmg)';
    primary = true;
  } else if (lower.endsWith('.app.tar.gz')) {
    os = 'macos';
    format = 'tar.gz';
    formatLabel = 'macOS App Archive (.app.tar.gz)';
  } else if (lower.endsWith('.exe')) {
    os = 'windows';
    format = 'exe';
    formatLabel = 'Windows Installer (.exe)';
    primary = true;
  } else if (lower.endsWith('.msi')) {
    os = 'windows';
    format = 'msi';
    formatLabel = 'Windows MSI Package (.msi)';
  } else if (lower.endsWith('.appimage')) {
    os = 'linux';
    format = 'appimage';
    formatLabel = 'Linux AppImage (.AppImage)';
    primary = true;
  } else if (lower.endsWith('.deb')) {
    os = 'linux';
    format = 'deb';
    formatLabel = 'Debian / Ubuntu (.deb)';
  } else if (lower.endsWith('.rpm')) {
    os = 'linux';
    format = 'rpm';
    formatLabel = 'Fedora / RHEL (.rpm)';
  }

  if (!os) return null;

  let arch = 'amd64';
  let chipLabel = 'Intel / x64 (x86_64)';

  if (lower.includes('aarch64') || lower.includes('arm64')) {
    arch = 'arm64';
    chipLabel = os === 'macos' ? 'Apple Silicon (M1 / M2 / M3 / M4)' : 'ARM64 (aarch64)';
  } else if (lower.includes('universal')) {
    arch = 'universal';
    chipLabel = 'Universal (Apple Silicon + Intel)';
  } else if (lower.includes('x64') || lower.includes('amd64') || lower.includes('x86_64')) {
    arch = 'amd64';
    chipLabel = os === 'macos' ? 'Intel (x86_64)' : 'x64 (x86_64)';
  } else if (os === 'macos') {
    arch = 'amd64';
    chipLabel = 'Intel (x86_64)';
  }

  return { os, arch, chipLabel, format, formatLabel, primary };
}

export function buildManifest({ version, tag, repo, artifactsDir, publishedAt }) {
  const cleanVersion = version.replace(/^v/, '');
  const cleanTag = tag || `v${cleanVersion}`;
  const baseDownloadUrl = `https://github.com/${repo}/releases/download/${cleanTag}`;
  const releaseUrl = `https://github.com/${repo}/releases/tag/${cleanTag}`;

  const assets = [];

  if (artifactsDir && fs.existsSync(artifactsDir)) {
    const entries = fs.readdirSync(artifactsDir).sort();
    for (const filename of entries) {
      const fullPath = path.join(artifactsDir, filename);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;

      const meta = classifyAsset(filename);
      if (!meta) continue;

      assets.push({
        name: filename,
        os: meta.os,
        arch: meta.arch,
        chipLabel: meta.chipLabel,
        format: meta.format,
        formatLabel: meta.formatLabel,
        primary: meta.primary,
        size: stat.size,
        sha256: sha256File(fullPath),
        downloadUrl: `${baseDownloadUrl}/${encodeURIComponent(filename)}`,
      });
    }
  }

  return {
    app: 'LiteClient',
    repo,
    version: cleanVersion,
    tag: cleanTag,
    publishedAt: publishedAt || new Date().toISOString(),
    releaseUrl,
    homebrew: {
      tap: 'lamminhthien-org/tap',
      macos: 'brew install --cask liteclient',
      linux: 'brew install liteclient',
    },
    assets,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const pkgPath = path.resolve(process.cwd(), 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : { version: '1.0.0' };

  const version = args.version || pkg.version;
  const tag = args.tag || `v${version.replace(/^v/, '')}`;
  const repo = args.repo || 'lamminhthien-org/liteclient';
  const artifactsDir = args['artifacts-dir'] ? path.resolve(process.cwd(), args['artifacts-dir']) : null;
  const outPath = path.resolve(process.cwd(), args.out || 'docs/releases.json');

  const manifest = buildManifest({
    version,
    tag,
    repo,
    artifactsDir,
    publishedAt: args['published-at'],
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Generated ${outPath} for ${manifest.tag} with ${manifest.assets.length} asset(s).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
