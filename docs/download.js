(() => {
  const REPO = 'lamminhthien-org/liteclient';
  const GITHUB_LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;

  function formatBytes(bytes) {
    if (!bytes || Number.isNaN(Number(bytes))) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = Number(bytes);
    let idx = 0;
    while (value >= 1024 && idx < units.length - 1) {
      value /= 1024;
      idx++;
    }
    return `${value.toFixed(value >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `Published ${d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
  }

  function classifyAssetName(filename) {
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
      formatLabel = 'macOS Archive (.app.tar.gz)';
    } else if (lower.endsWith('.exe')) {
      os = 'windows';
      format = 'exe';
      formatLabel = 'Windows Installer (.exe)';
      primary = true;
    } else if (lower.endsWith('.msi')) {
      os = 'windows';
      format = 'msi';
      formatLabel = 'Windows MSI (.msi)';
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
    let chipLabel = os === 'macos' ? 'Intel (x86_64)' : 'x64 (x86_64)';

    if (lower.includes('aarch64') || lower.includes('arm64')) {
      arch = 'arm64';
      chipLabel = os === 'macos' ? 'Apple Silicon (M1 / M2 / M3 / M4)' : 'ARM64 (aarch64)';
    } else if (lower.includes('universal')) {
      arch = 'universal';
      chipLabel = 'Universal (Apple Silicon + Intel)';
    }

    return { os, arch, chipLabel, format, formatLabel, primary };
  }

  async function detectClientPlatform() {
    const ua = navigator.userAgent || '';
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    const lower = `${platform} ${ua}`.toLowerCase();

    let os = 'macos';
    if (lower.includes('win')) os = 'windows';
    else if (lower.includes('linux') || lower.includes('x11')) os = 'linux';
    else if (lower.includes('mac')) os = 'macos';

    let arch = os === 'macos' ? 'arm64' : 'amd64';

    if (navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === 'function') {
      try {
        const hints = await navigator.userAgentData.getHighEntropyValues(['architecture']);
        if (hints && hints.architecture) {
          const a = hints.architecture.toLowerCase();
          if (a.includes('arm')) arch = 'arm64';
          else if (a.includes('x86')) arch = 'amd64';
        }
      } catch {
        // fallback to heuristic
      }
    } else if (lower.includes('arm64') || lower.includes('aarch64')) {
      arch = 'arm64';
    }

    return { os, arch };
  }

  function osDisplayName(os) {
    if (os === 'macos') return 'macOS';
    if (os === 'windows') return 'Windows';
    if (os === 'linux') return 'Linux';
    return os;
  }

  function compareVersions(a, b) {
    const pa = String(a || '0').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  function renderRelease(manifest, client, sourceLabel) {
    const pillText = document.getElementById('release-pill-text');
    const statusVersion = document.getElementById('status-version');
    const statusDate = document.getElementById('status-date');
    const statusSource = document.getElementById('status-source');
    const statusLink = document.getElementById('status-release-link');

    if (pillText) pillText.textContent = `Latest CI Build ${manifest.tag} • Verified Release`;
    if (statusVersion) statusVersion.textContent = `Version: ${manifest.tag}`;
    if (statusDate) statusDate.textContent = formatDate(manifest.publishedAt);
    if (statusSource) statusSource.textContent = sourceLabel;
    if (statusLink && manifest.releaseUrl) statusLink.href = manifest.releaseUrl;

    const assets = Array.isArray(manifest.assets) ? manifest.assets : [];

    // Highlight detected OS card
    document.querySelectorAll('.os-card[data-os]').forEach((card) => {
      card.classList.toggle('highlighted', card.dataset.os === client.os);
    });

    // Pick recommended asset
    const sameOs = assets.filter((a) => a.os === client.os);
    const recommended =
      sameOs.find((a) => a.arch === client.arch && a.primary) ||
      sameOs.find((a) => a.arch === client.arch) ||
      sameOs.find((a) => a.primary) ||
      sameOs[0] ||
      assets[0];

    const recTitle = document.getElementById('recommended-title');
    const recSub = document.getElementById('recommended-sub');
    const recBtn = document.getElementById('recommended-btn');
    const recBtnLabel = document.getElementById('recommended-btn-label');
    const recBadge = document.getElementById('recommended-badge');

    if (recommended) {
      recBadge.textContent = `Detected: ${osDisplayName(client.os)} (${client.arch === 'arm64' ? 'ARM64 / Apple Silicon' : 'x64 / Intel'})`;
      recTitle.textContent = `LiteClient ${manifest.tag} for ${osDisplayName(recommended.os)} — ${recommended.chipLabel}`;
      recSub.textContent = `${recommended.name}${recommended.size ? ` • ${formatBytes(recommended.size)}` : ''}`;
      recBtn.href = recommended.downloadUrl;
      recBtnLabel.textContent = `Download ${recommended.format.toUpperCase()}`;
    } else {
      recTitle.textContent = `LiteClient ${manifest.tag}`;
      recSub.textContent = 'View all release assets directly on GitHub Releases.';
      recBtn.href = manifest.releaseUrl || `https://github.com/${REPO}/releases/latest`;
      recBtnLabel.textContent = 'Open GitHub Releases';
    }

    // Render OS cards
    for (const osKey of ['macos', 'windows', 'linux']) {
      const container = document.getElementById(`assets-${osKey}`);
      if (!container) continue;
      const list = assets
        .filter((a) => a.os === osKey)
        .sort((a, b) => Number(b.primary) - Number(a.primary) || a.arch.localeCompare(b.arch));

      if (list.length === 0) {
        container.innerHTML = `<div class="asset-row"><span class="asset-sub">No ${osDisplayName(osKey)} artifacts in this release yet.</span></div>`;
        continue;
      }

      container.innerHTML = list
        .map(
          (asset) => `
          <div class="asset-row">
            <div class="asset-meta">
              <span class="asset-chip">${asset.chipLabel}</span>
              <span class="asset-sub" title="${asset.name}">${asset.formatLabel}${asset.size ? ` • ${formatBytes(asset.size)}` : ''}</span>
            </div>
            <a class="btn ${asset.primary ? 'btn-primary' : 'btn-secondary'} btn-sm" href="${asset.downloadUrl}">
              ⬇ ${asset.format.toUpperCase()}
            </a>
          </div>
        `
        )
        .join('');
    }

    // Render artifacts & checksums table
    const tbody = document.getElementById('artifacts-table-body');
    if (tbody) {
      if (assets.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="color: var(--text-dim);">No artifacts available.</td></tr>`;
      } else {
        tbody.innerHTML = assets
          .map(
            (asset) => `
            <tr>
              <td>${osDisplayName(asset.os)}</td>
              <td>${asset.chipLabel}</td>
              <td class="mono">${asset.name}</td>
              <td>${formatBytes(asset.size)}</td>
              <td class="mono" style="font-size: 0.78rem; color: var(--text-dim);">${asset.sha256 ? `${asset.sha256.slice(0, 16)}…` : '—'}</td>
              <td style="text-align: right;">
                <a class="btn btn-secondary btn-sm" href="${asset.downloadUrl}">Download</a>
              </td>
            </tr>
          `
          )
          .join('');
      }
    }
  }

  async function fetchLiveGitHubRelease() {
    const res = await fetch(GITHUB_LATEST_API, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-cache',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const assets = (data.assets || [])
      .map((a) => {
        const meta = classifyAssetName(a.name);
        if (!meta) return null;
        return {
          name: a.name,
          os: meta.os,
          arch: meta.arch,
          chipLabel: meta.chipLabel,
          format: meta.format,
          formatLabel: meta.formatLabel,
          primary: meta.primary,
          size: a.size,
          sha256: null,
          downloadUrl: a.browser_download_url,
        };
      })
      .filter(Boolean);

    return {
      app: 'LiteClient',
      repo: REPO,
      version: String(data.tag_name || '').replace(/^v/, ''),
      tag: data.tag_name || 'latest',
      publishedAt: data.published_at,
      releaseUrl: data.html_url,
      assets,
    };
  }

  async function init() {
    // Copy buttons
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const el = document.getElementById(btn.dataset.copy);
        if (!el) return;
        try {
          await navigator.clipboard.writeText(el.textContent.trim());
          const prev = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => (btn.textContent = prev), 1600);
        } catch {
          // ignore
        }
      });
    });

    const client = await detectClientPlatform();
    let localManifest = null;

    try {
      const res = await fetch('releases.json', { cache: 'no-cache' });
      if (res.ok) {
        localManifest = await res.json();
        renderRelease(localManifest, client, 'CI Manifest');
      }
    } catch {
      // ignore if opened via file:// without server
    }

    // Live check against GitHub Releases API to always reflect newest successful CI release
    try {
      const live = await fetchLiveGitHubRelease();
      if (live && live.assets.length > 0) {
        if (!localManifest || compareVersions(live.version, localManifest.version) > 0) {
          renderRelease(live, client, 'Live GitHub Release');
        } else if (compareVersions(live.version, localManifest.version) === 0) {
          // Merge live sizes/urls while keeping CI SHA-256 checksums
          const shaMap = new Map(localManifest.assets.map((a) => [a.name, a.sha256]));
          live.assets = live.assets.map((a) => ({
            ...a,
            sha256: shaMap.get(a.name) || a.sha256,
          }));
          renderRelease(live, client, 'CI Verified • Live Synced');
        }
      }
    } catch {
      // Rate-limited or offline: keep CI manifest rendered
    }
  }

  init();
})();
