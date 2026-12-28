import { LOCAL_WORKSPACE_ID, engine, exportCollection, importCollection, invoke, localStore, state } from "./state.js";
import { loadCollections } from "./collections-loader.js";
import { PUBLIC_RESOURCE_CATALOG, loadGitConfig, populateResourcesForkSelect, saveGitConfig } from "./resources-catalog.js";
import { escapeHtml, hideModalStatus, showModalStatus } from "./utils.js";
import { openForkModal } from "./modals-col-ops.js";


export function initGitSync() {
  // --- Git Sync ---
  const repoPathInput = document.getElementById("git-repo-path");
  const remoteUrlInput = document.getElementById("git-remote-url");
  const branchInput = document.getElementById("git-branch");
  const commitMsgInput = document.getElementById("git-commit-msg");
  const statusBox = document.getElementById("git-status-box");

  const gitBtns = [
    document.getElementById("git-init-btn"),
    document.getElementById("git-status-btn"),
    document.getElementById("git-export-btn"),
    document.getElementById("git-import-btn"),
    document.getElementById("git-pull-btn"),
    document.getElementById("git-commit-btn"),
    document.getElementById("git-push-btn"),
  ].filter(Boolean);

  const initialCfg = loadGitConfig();
  if (repoPathInput) repoPathInput.value = initialCfg.repoPath;
  if (remoteUrlInput) remoteUrlInput.value = initialCfg.remoteUrl;
  if (branchInput) branchInput.value = initialCfg.branch;

  function getGitConfigFromInputs() {
    const cfg = {
      repoPath: (repoPathInput?.value || "").trim(),
      remoteUrl: (remoteUrlInput?.value || "").trim(),
      branch: (branchInput?.value || "").trim() || "main",
    };
    saveGitConfig(cfg);
    return cfg;
  }

  [repoPathInput, remoteUrlInput, branchInput].forEach((el) => {
    el?.addEventListener("change", getGitConfigFromInputs);
  });

  function setGitBusy(busy) {
    gitBtns.forEach((b) => {
      b.disabled = busy;
    });
  }

  function setGitStatusText(kind, text) {
    if (!statusBox) return;
    statusBox.className = `git-status-box${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
    statusBox.textContent = text;
  }

  function formatGitStatusInfo(info, header) {
    const lines = [];
    if (header) lines.push(header);
    if (!info) return lines.join("\n");
    if (info.gitAvailable === false) {
      lines.push("Git CLI is not available on PATH.");
      return lines.join("\n");
    }
    lines.push(`Repo: ${info.repoPath || "(none)"}`);
    lines.push(`Git Repo: ${info.isGitRepo ? "Yes" : "No"}`);
    if (info.branch) lines.push(`Branch: ${info.branch}`);
    if (info.remoteUrl) lines.push(`Remote: ${info.remoteUrl}`);
    const changed = Array.isArray(info.changedFiles) ? info.changedFiles : [];
    lines.push(`Changed files (${changed.length}):${changed.length ? "\n  " + changed.join("\n  ") : " clean"}`);
    const commits = Array.isArray(info.recentCommits) ? info.recentCommits : [];
    if (commits.length) {
      lines.push(`Recent commits:\n  ${commits.slice(0, 5).join("\n  ")}`);
    }
    return lines.join("\n");
  }

  async function runGitAction(actionName, fn) {
    if (!invoke) {
      setGitStatusText("err", "Git Sync requires the Tauri desktop app (IPC unavailable in browser mode).");
      return;
    }
    const cfg = getGitConfigFromInputs();
    if (!cfg.repoPath) {
      setGitStatusText("err", "Please enter a Repo Path first.");
      return;
    }
    setGitBusy(true);
    setGitStatusText("", `${actionName}...`);
    try {
      await fn(cfg);
    } catch (err) {
      setGitStatusText("err", `${actionName} failed:\n${err?.message || String(err)}`);
    } finally {
      setGitBusy(false);
    }
  }

  document.getElementById("git-init-btn")?.addEventListener("click", () => {
    runGitAction("Init / Clone", async (cfg) => {
      const info = await invoke("git_init_or_clone", {
        repoPath: cfg.repoPath,
        remoteUrl: cfg.remoteUrl || null,
        branch: cfg.branch || null,
      });
      setGitStatusText("ok", formatGitStatusInfo(info, "Repository ready."));
    });
  });

  document.getElementById("git-status-btn")?.addEventListener("click", () => {
    runGitAction("Checking status", async (cfg) => {
      const info = await invoke("git_status", { repoPath: cfg.repoPath });
      setGitStatusText(info?.isGitRepo ? "ok" : "", formatGitStatusInfo(info));
    });
  });

  document.getElementById("git-export-btn")?.addEventListener("click", () => {
    runGitAction("Saving collections to repo", async (cfg) => {
      if (!exportCollection) throw new Error("Export engine not loaded.");
      const localCols = state.localData?.collections || [];
      if (!localCols.length) {
        setGitStatusText("err", "No local collections to save.");
        return;
      }
      const collections = localCols.map((col) => {
        const v21 = exportCollection.convertCollectionToPostmanV21(col);
        return {
          filename: exportCollection.buildExportFilename(col.name || col.id || "collection"),
          content: JSON.stringify(v21, null, 2),
        };
      });
      const written = await invoke("git_export_collections", {
        repoPath: cfg.repoPath,
        collections,
      });
      setGitStatusText("ok", `Saved ${written.length} collection(s) to repo:\n  ${written.join("\n  ")}`);
    });
  });

  document.getElementById("git-import-btn")?.addEventListener("click", () => {
    runGitAction("Loading collections from repo", async (cfg) => {
      if (!importCollection || !localStore) throw new Error("Import engine not loaded.");
      const files = await invoke("git_import_collections", { repoPath: cfg.repoPath });
      if (!Array.isArray(files) || !files.length) {
        setGitStatusText("", "No collection JSON files found in repository.");
        return;
      }
      let importedCount = 0;
      const errors = [];
      for (const f of files) {
        const parsed = importCollection.parsePostmanCollection(f.content);
        if (!parsed.ok) {
          errors.push(`${f.filename}: ${parsed.error}`);
          continue;
        }
        const merged = importCollection.mergeImportedCollection(state.localData, parsed.collection, "overwrite");
        state.localData = merged.localData;
        importedCount++;
      }
      localStore.saveLocalData(state.localData);
      if (state.selectedWorkspaceId === LOCAL_WORKSPACE_ID) {
        await loadCollections(LOCAL_WORKSPACE_ID);
      }
      populateResourcesForkSelect();
      const summary = `Loaded ${importedCount} of ${files.length} collection(s) into Local Workspace.`;
      setGitStatusText(
        errors.length ? "err" : "ok",
        errors.length ? `${summary}\nSkipped:\n  ${errors.join("\n  ")}` : summary
      );
    });
  });

  document.getElementById("git-pull-btn")?.addEventListener("click", () => {
    runGitAction("Pulling from remote", async (cfg) => {
      const output = await invoke("git_pull", {
        repoPath: cfg.repoPath,
        branch: cfg.branch || null,
      });
      setGitStatusText("ok", `Pull complete:\n${output || "Already up to date."}`);
    });
  });

  async function handleGitCommit(push) {
    const label = push ? "Commit & Push" : "Commit";
    await runGitAction(label, async (cfg) => {
      const message = (commitMsgInput?.value || "").trim() || "Update collections";
      const res = await invoke("git_commit_and_push", {
        repoPath: cfg.repoPath,
        message,
        push,
        branch: cfg.branch || null,
      });
      const lines = [
        `Committed: ${res.committed ? "Yes" : "No (nothing to commit)"}`,
        ...(push ? [`Pushed: ${res.pushed ? "Yes" : "No"}`] : []),
        res.output ? `\n${res.output}` : "",
      ].filter(Boolean);
      setGitStatusText("ok", lines.join("\n"));
    });
  }

  document.getElementById("git-commit-btn")?.addEventListener("click", () => handleGitCommit(false));
  document.getElementById("git-push-btn")?.addEventListener("click", () => handleGitCommit(true));
}
