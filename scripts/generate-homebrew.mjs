#!/usr/bin/env node
/**
 * @fileoverview Homebrew Cask (macOS) and Formula (Linux) generator for LiteClient releases.
 *
 * Renders `Casks/liteclient.rb` and `Formula/liteclient.rb` under `--out-dir`
 * using release version metadata and SHA-256 checksums for macOS DMG and Linux
 * AppImage release artifacts.
 *
 * @usage
 *   node scripts/generate-homebrew.mjs \
 *     --version <X.Y.Z> \
 *     --out-dir <path> \
 *     --macos-arm64-sha256 <sha256> \
 *     --macos-x64-sha256 <sha256> \
 *     --linux-amd64-sha256 <sha256> \
 *     --linux-arm64-sha256 <sha256> \
 *     [--asset-version <X.Y.Z>] [--tag <vX.Y.Z>] [--repo <owner/repo>]
 */

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = value;
    i += 1;
  }
  return args;
}

function requireArg(args, key) {
  const val = args[key];
  if (!val) {
    throw new Error(`Missing required argument --${key}`);
  }
  return val;
}

function renderCask({ version, assetVersion, tag, repo, macosArm64Sha256, macosX64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  const fileVersion = assetVersion === version ? "#{version}" : assetVersion;
  return `cask "liteclient" do
  arch arm: "aarch64", intel: "x64"

  version "${version}"
  sha256 arm:   "${macosArm64Sha256}",
         intel: "${macosX64Sha256}"

  url "https://github.com/${repo}/releases/download/${releaseTag}/LiteClient_${fileVersion}_#{arch}.dmg"
  name "LiteClient"
  desc "Unofficial lightweight desktop GUI wrapper for Postman CLI built with Tauri v2 and Rust"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "LiteClient.app"

  zap trash: [
    "~/Library/Application Support/com.thienlam.liteclient",
    "~/Library/Caches/com.thienlam.liteclient",
    "~/Library/Preferences/com.thienlam.liteclient.plist",
    "~/Library/Saved Application State/com.thienlam.liteclient.savedState",
  ]
end
`;
}

function renderFormula({ version, assetVersion, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  const fileVersion = assetVersion === version ? "#{version}" : assetVersion;
  return `class Liteclient < Formula
  desc "Unofficial lightweight desktop GUI wrapper for Postman CLI built with Tauri v2 and Rust"
  homepage "https://github.com/${repo}"
  version "${version}"

  depends_on :linux

  on_linux do
    on_intel do
      url "https://github.com/${repo}/releases/download/${releaseTag}/LiteClient_${fileVersion}_amd64.AppImage"
      sha256 "${linuxAmd64Sha256}"
    end

    on_arm do
      url "https://github.com/${repo}/releases/download/${releaseTag}/LiteClient_${fileVersion}_aarch64.AppImage"
      sha256 "${linuxArm64Sha256}"
    end
  end

  def install
    appimage = Dir["*.AppImage"].first
    chmod 0755, appimage
    libexec.install appimage => "liteclient.AppImage"
    (bin/"liteclient").write <<~EOS
      #!/bin/bash
      exec "#{libexec}/liteclient.AppImage" "$@"
    EOS
  end

  def caveats
    <<~EOS
      On macOS, install the desktop app via Cask instead:
        brew install --cask lamminhthien-org/tap/liteclient
    EOS
  end

  test do
    assert_predicate libexec/"liteclient.AppImage", :exist?
    assert_predicate bin/"liteclient", :executable?
  end
end
`;
}

/**
 * CLI entry point that validates required release flags and writes both
 * `Casks/liteclient.rb` and `Formula/liteclient.rb` to `--out-dir`.
 *
 * @returns {void}
 */
function main() {
  const args = parseArgs(process.argv);
  const version = requireArg(args, "version").replace(/^v/, "");
  const assetVersion = (args["asset-version"] || version).replace(/^v/, "");
  const tag = args.tag || `v${version}`;
  const repo = args.repo || "lamminhthien-org/liteclient";
  const outDir = requireArg(args, "out-dir");

  const macosArm64Sha256 = requireArg(args, "macos-arm64-sha256");
  const macosX64Sha256 = requireArg(args, "macos-x64-sha256");
  const linuxAmd64Sha256 = requireArg(args, "linux-amd64-sha256");
  const linuxArm64Sha256 = requireArg(args, "linux-arm64-sha256");

  const casksDir = path.join(outDir, "Casks");
  const formulaDir = path.join(outDir, "Formula");
  fs.mkdirSync(casksDir, { recursive: true });
  fs.mkdirSync(formulaDir, { recursive: true });

  const caskPath = path.join(casksDir, "liteclient.rb");
  const formulaPath = path.join(formulaDir, "liteclient.rb");

  fs.writeFileSync(
    caskPath,
    renderCask({ version, assetVersion, tag, repo, macosArm64Sha256, macosX64Sha256 }),
    "utf8",
  );
  fs.writeFileSync(
    formulaPath,
    renderFormula({ version, assetVersion, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }),
    "utf8",
  );

  console.log(`Generated ${caskPath}`);
  console.log(`Generated ${formulaPath}`);
}

main();
