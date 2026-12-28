import { HUD_RECENT_LIMIT } from "./constants.js";

export function createHudMounter(ctx, bridgeApi) {
  var globalObj = ctx.globalObj;
  var opts = ctx.opts;
  var state = ctx.state;

  // -------------------------------------------------------------------------
  // Floating Status HUD (Top Frame Only)
  // -------------------------------------------------------------------------

  function isTopWindow() {
    try {
      return globalObj === globalObj.top;
    } catch (_) {
      return false;
    }
  }

  function mountHudIfEligible() {
    if (opts.enableHud === false) {
      return;
    }
    var doc = opts.document || globalObj.document;
    if (!doc || typeof doc.createElement !== 'function') {
      return;
    }
    if (!isTopWindow()) {
      return;
    }

    var hostEl = null;
    var popoverOpen = false;
    var collapsed = false;
    var hidden = false;
    var domContentLoadedHandler = null;
    var keydownHandler = null;

    function modeLabel(mode) {
      if (mode === 'all') return 'Rust Proxy: All';
      if (mode === 'disabled') return 'Rust Proxy: Off';
      return 'Rust Proxy: Localhost';
    }

    function modeColor(mode) {
      if (mode === 'all') return '#38bdf8';
      if (mode === 'disabled') return '#71717a';
      return '#22c55e';
    }

    function truncateUrl(url) {
      if (!url) return '';
      return url.length > 48 ? url.slice(0, 45) + '...' : url;
    }

    function createHudDom() {
      if (state.uninstalled || hostEl) {
        return;
      }
      var targetParent = doc.body || doc.documentElement;
      if (!targetParent) {
        return;
      }

      hostEl = doc.createElement('div');
      hostEl.id = 'liteclient-hud-host';
      hostEl.style.position = 'fixed';
      hostEl.style.left = '12px';
      hostEl.style.bottom = '12px';
      hostEl.style.zIndex = '2147483647';
      hostEl.style.fontFamily =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

      var root =
        typeof hostEl.attachShadow === 'function'
          ? hostEl.attachShadow({ mode: 'open' })
          : hostEl;

      var style = doc.createElement('style');
      style.textContent = [
        ':host { all: initial; position: fixed; left: 12px; bottom: 12px; z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
        '.wrap { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }',
        '.pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 10px; border-radius: 999px; background: rgba(24, 24, 27, 0.92); color: #f4f4f5; border: 1px solid rgba(255, 255, 255, 0.14); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35); backdrop-filter: blur(8px); font-size: 12px; line-height: 1; cursor: pointer; user-select: none; }',
        '.pill:hover { border-color: rgba(255, 255, 255, 0.28); }',
        '.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }',
        '.badge { padding: 2px 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); font-size: 11px; font-variant-numeric: tabular-nums; color: #e4e4e7; }',
        '.collapse-btn { background: transparent; border: none; color: #a1a1aa; cursor: pointer; padding: 0 2px; font-size: 12px; line-height: 1; }',
        '.collapse-btn:hover { color: #ffffff; }',
        '.popover { width: 320px; padding: 12px; border-radius: 12px; background: rgba(24, 24, 27, 0.96); color: #f4f4f5; border: 1px solid rgba(255, 255, 255, 0.14); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45); backdrop-filter: blur(10px); font-size: 12px; }',
        '.pop-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-weight: 600; font-size: 12px; color: #fafafa; }',
        '.modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 10px; }',
        '.mode-btn { padding: 6px 6px; border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(255, 255, 255, 0.05); color: #d4d4d8; font-size: 11px; cursor: pointer; text-align: center; }',
        '.mode-btn:hover { background: rgba(255, 255, 255, 0.12); }',
        '.mode-btn.active { border-color: #22c55e; background: rgba(34, 197, 94, 0.18); color: #ffffff; font-weight: 600; }',
        '.section-title { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #a1a1aa; margin-bottom: 6px; }',
        '.req-list { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; max-height: 150px; overflow-y: auto; }',
        '.req-row { display: grid; grid-template-columns: 44px 36px 46px 1fr; gap: 6px; align-items: center; padding: 4px 6px; border-radius: 6px; background: rgba(255, 255, 255, 0.04); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }',
        '.req-empty { color: #71717a; font-size: 11px; padding: 4px 0; }',
        '.st-ok { color: #4ade80; }',
        '.st-err { color: #f87171; }',
        '.url-cell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #d4d4d8; }',
        '.tip { font-size: 11px; line-height: 1.4; color: #a1a1aa; border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 8px; }',
      ].join('\n');
      root.appendChild(style);

      var wrap = doc.createElement('div');
      wrap.className = 'wrap';
      root.appendChild(wrap);

      var popover = doc.createElement('div');
      popover.className = 'popover';
      popover.style.display = 'none';
      wrap.appendChild(popover);

      var popHeader = doc.createElement('div');
      popHeader.className = 'pop-header';
      var popTitle = doc.createElement('span');
      popTitle.textContent = 'LiteClient Proxy';
      var popHint = doc.createElement('span');
      popHint.style.color = '#71717a';
      popHint.style.fontWeight = '400';
      popHint.style.fontSize = '10px';
      popHint.textContent = 'Alt+Shift+P';
      popHeader.appendChild(popTitle);
      popHeader.appendChild(popHint);
      popover.appendChild(popHeader);

      var modesBar = doc.createElement('div');
      modesBar.className = 'modes';
      var modeDefs = [
        { id: 'localhost', label: 'Localhost & LAN' },
        { id: 'all', label: 'All Non-Postman' },
        { id: 'disabled', label: 'Disabled' },
      ];
      var modeButtons = {};
      modeDefs.forEach(function (def) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'mode-btn';
        btn.textContent = def.label;
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          setMode(def.id).catch(function () {
            // Keep UI responsive even if IPC fails
          });
        });
        modesBar.appendChild(btn);
        modeButtons[def.id] = btn;
      });
      popover.appendChild(modesBar);

      var reqTitle = doc.createElement('div');
      reqTitle.className = 'section-title';
      reqTitle.textContent = 'Recent Proxied Requests';
      popover.appendChild(reqTitle);

      var reqList = doc.createElement('div');
      reqList.className = 'req-list';
      popover.appendChild(reqList);

      var tip = doc.createElement('div');
      tip.className = 'tip';
      tip.textContent =
        'Tip: Select Browser Agent in Postman Web bottom-right so requests route through this Rust proxy.';
      popover.appendChild(tip);

      var pill = doc.createElement('div');
      pill.className = 'pill';
      pill.setAttribute('role', 'button');
      pill.setAttribute('tabindex', '0');

      var dot = doc.createElement('span');
      dot.className = 'dot';
      var labelSpan = doc.createElement('span');
      var badgeSpan = doc.createElement('span');
      badgeSpan.className = 'badge';
      var collapseBtn = doc.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'collapse-btn';
      collapseBtn.title = 'Minimize / expand';

      collapseBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        collapsed = !collapsed;
        if (collapsed) {
          popoverOpen = false;
        }
        renderHud();
      });

      pill.addEventListener('click', function () {
        if (collapsed) {
          collapsed = false;
        } else {
          popoverOpen = !popoverOpen;
        }
        renderHud();
      });

      pill.appendChild(dot);
      pill.appendChild(labelSpan);
      pill.appendChild(badgeSpan);
      pill.appendChild(collapseBtn);
      wrap.appendChild(pill);

      function renderHud() {
        if (!hostEl) return;
        hostEl.style.display = hidden ? 'none' : 'block';
        var cfg = state.config;
        dot.style.background = modeColor(cfg.mode);
        labelSpan.textContent = modeLabel(cfg.mode);
        labelSpan.style.display = collapsed ? 'none' : 'inline';
        badgeSpan.textContent = String(state.totalCount);
        collapseBtn.textContent = collapsed ? '+' : '−';
        popover.style.display = popoverOpen && !collapsed ? 'block' : 'none';

        modeDefs.forEach(function (def) {
          var btn = modeButtons[def.id];
          if (cfg.mode === def.id) {
            btn.className = 'mode-btn active';
          } else {
            btn.className = 'mode-btn';
          }
        });

        while (reqList.firstChild) {
          reqList.removeChild(reqList.firstChild);
        }

        var recent = state.recentRequests.slice(0, HUD_RECENT_LIMIT);
        if (recent.length === 0) {
          var empty = doc.createElement('div');
          empty.className = 'req-empty';
          empty.textContent = 'No proxied requests yet.';
          reqList.appendChild(empty);
        } else {
          for (var i = 0; i < recent.length; i++) {
            var item = recent[i];
            var row = doc.createElement('div');
            row.className = 'req-row';

            var mCell = doc.createElement('span');
            mCell.textContent = item.method;

            var sCell = doc.createElement('span');
            sCell.className = item.ok ? 'st-ok' : 'st-err';
            sCell.textContent = item.status > 0 ? String(item.status) : 'ERR';

            var dCell = doc.createElement('span');
            dCell.style.color = '#a1a1aa';
            dCell.textContent = item.durationMs + 'ms';

            var uCell = doc.createElement('span');
            uCell.className = 'url-cell';
            uCell.title = item.url;
            uCell.textContent = truncateUrl(item.url);

            row.appendChild(mCell);
            row.appendChild(sCell);
            row.appendChild(dCell);
            row.appendChild(uCell);
            reqList.appendChild(row);
          }
        }
      }

      state.hudUpdater = renderHud;
      targetParent.appendChild(hostEl);
      renderHud();
    }

    keydownHandler = function (e) {
      if (e && e.altKey && e.shiftKey && String(e.key).toLowerCase() === 'p') {
        hidden = !hidden;
        if (typeof state.hudUpdater === 'function') {
          state.hudUpdater();
        }
      }
    };

    if (typeof globalObj.addEventListener === 'function') {
      globalObj.addEventListener('keydown', keydownHandler);
    }

    if (doc.body) {
      createHudDom();
    } else if (typeof doc.addEventListener === 'function') {
      domContentLoadedHandler = function () {
        createHudDom();
      };
      doc.addEventListener('DOMContentLoaded', domContentLoadedHandler, {
        once: true,
      });
    }

    state.hudDestroy = function () {
      if (
        keydownHandler &&
        typeof globalObj.removeEventListener === 'function'
      ) {
        globalObj.removeEventListener('keydown', keydownHandler);
      }
      if (
        domContentLoadedHandler &&
        typeof doc.removeEventListener === 'function'
      ) {
        doc.removeEventListener('DOMContentLoaded', domContentLoadedHandler);
      }
      if (hostEl && hostEl.parentNode) {
        hostEl.parentNode.removeChild(hostEl);
      }
      hostEl = null;
    };
  }

  return mountHudIfEligible;
}
