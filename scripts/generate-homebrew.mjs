#!/usr/bin/env node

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

function renderCask({ version, tag, repo, macosArm64Sha256, macosX64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  return `cask "postman-lightweight" do
  arch arm: "aarch64", intel: "x64"

  version "${version}"
  sha256 arm:   "${macosArm64Sha256}",
         intel: "${macosX64Sha256}"

  url "https://github.com/${repo}/releases/download/${releaseTag}/Postman.Lightweight_#{version}_#{arch}.dmg"
  name "Postman Lightweight"
  desc "Lightweight Tauri wrapper for Postman Web with a native Rust localhost/CORS proxy bridge"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Postman Lightweight.app"

  zap trash: [
    "~/Library/Application Support/com.thienlam.postman-lightweight",
    "~/Library/Caches/com.thienlam.postman-lightweight",
    "~/Library/Preferences/com.thienlam.postman-lightweight.plist",
    "~/Library/Saved Application State/com.thienlam.postman-lightweight.savedState",
  ]
end
`;
}

function renderFormula({ version, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  return `class PostmanLightweight < Formula
  desc "Lightweight Tauri wrapper for Postman Web with a native Rust localhost/CORS proxy bridge"
  homepage "https://github.com/${repo}"
  version "${version}"

  depends_on :linux

  on_linux do
    on_intel do
      url "https://github.com/${repo}/releases/download/${releaseTag}/Postman.Lightweight_#{version}_amd64.AppImage"
      sha256 "${linuxAmd64Sha256}"
    end

    on_arm do
      url "https://github.com/${repo}/releases/download/${releaseTag}/Postman.Lightweight_#{version}_aarch64.AppImage"
      sha256 "${linuxArm64Sha256}"
    end
  end

  def install
    appimage = Dir["*.AppImage"].first
    chmod 0755, appimage
    libexec.install appimage => "postman-lightweight.AppImage"
    (bin/"postman-lightweight").write <<~EOS
      #!/bin/bash
      exec "#{libexec}/postman-lightweight.AppImage" "$@"
    EOS
  end

  def caveats
    <<~EOS
      On macOS, install the desktop app via Cask instead:
        brew install --cask lamminhthien-org/tap/postman-lightweight
    EOS
  end

  test do
    assert_predicate libexec/"postman-lightweight.AppImage", :exist?
    assert_predicate bin/"postman-lightweight", :executable?
  end
end
`;
}

function main() {
  const args = parseArgs(process.argv);
  const version = requireArg(args, "version").replace(/^v/, "");
  const tag = args.tag || `v${version}`;
  const repo = args.repo || "lamminhthien-org/postman-lightweight-rust-tauri";
  const outDir = requireArg(args, "out-dir");

  const macosArm64Sha256 = requireArg(args, "macos-arm64-sha256");
  const macosX64Sha256 = requireArg(args, "macos-x64-sha256");
  const linuxAmd64Sha256 = requireArg(args, "linux-amd64-sha256");
  const linuxArm64Sha256 = requireArg(args, "linux-arm64-sha256");

  const casksDir = path.join(outDir, "Casks");
  const formulaDir = path.join(outDir, "Formula");
  fs.mkdirSync(casksDir, { recursive: true });
  fs.mkdirSync(formulaDir, { recursive: true });

  const caskPath = path.join(casksDir, "postman-lightweight.rb");
  const formulaPath = path.join(formulaDir, "postman-lightweight.rb");

  fs.writeFileSync(
    caskPath,
    renderCask({ version, tag, repo, macosArm64Sha256, macosX64Sha256 }),
    "utf8",
  );
  fs.writeFileSync(
    formulaPath,
    renderFormula({ version, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }),
    "utf8",
  );

  console.log(`Generated ${caskPath}`);
  console.log(`Generated ${formulaPath}`);
}

main();
