(function () {
  const STORAGE_KEYS = [
    'overlayEnabled',
    'overlayDomains',
    'overlayPosition',
    'overlayCollapsed',
  ];
  const DEFAULT_DOMAINS = [
    'gmgn.ai',
    'debot.io',
    'binance.com',
    'okx.com',
    'pump.fun',
    'dexscreener.com',
    'birdeye.so',
    'photons.club',
  ];
  const ROOT_ID = 'ft-overlay-root';
  const PANEL_WIDTH = 420;
  const PANEL_HEIGHT = 760;
  const EDGE_MARGIN = 16;

  let shadowRootRef = null;
  let hostEl = null;
  let mountEl = null;
  let panelEl = null;
  let launcherEl = null;
  let closeEl = null;
  let collapseEl = null;
  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let currentConfig = null;

  function normalizeRule(rule) {
    return String(rule || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/^\*\./, '');
  }

  function readRules(raw) {
    if (!raw) return DEFAULT_DOMAINS.slice();
    if (Array.isArray(raw)) return raw.map(normalizeRule).filter(Boolean);
    return String(raw)
      .split(/[\n,]/)
      .map(normalizeRule)
      .filter(Boolean);
  }

  function matchesHostname(hostname, rules) {
    const host = normalizeRule(hostname);
    return rules.some((rule) => host === rule || host.endsWith(`.${rule}`));
  }

  function clampPosition(pos) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const maxLeft = Math.max(EDGE_MARGIN, width - PANEL_WIDTH - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, height - 56);
    const left = Math.min(Math.max(pos.left ?? maxLeft, EDGE_MARGIN), maxLeft);
    const top = Math.min(Math.max(pos.top ?? 88, EDGE_MARGIN), maxTop);
    return { left, top };
  }

  function defaultPosition() {
    return clampPosition({
      left: window.innerWidth - PANEL_WIDTH - EDGE_MARGIN,
      top: 88,
    });
  }

  function saveOverlayState(patch) {
    chrome.storage.local.set(patch).catch(() => {});
  }

  function setCollapsed(collapsed) {
    if (!panelEl || !launcherEl) return;
    panelEl.style.display = collapsed ? 'none' : 'block';
    launcherEl.style.display = collapsed ? 'flex' : 'none';
    saveOverlayState({ overlayCollapsed: collapsed });
  }

  function applyPosition(pos) {
    if (!mountEl) return;
    const next = clampPosition(pos);
    mountEl.style.left = `${next.left}px`;
    mountEl.style.top = `${next.top}px`;
  }

  function teardown() {
    if (hostEl) hostEl.remove();
    shadowRootRef = null;
    hostEl = null;
    mountEl = null;
    panelEl = null;
    launcherEl = null;
    closeEl = null;
    collapseEl = null;
  }

  function buildOverlay(config) {
    if (document.getElementById(ROOT_ID)) return;

    hostEl = document.createElement('div');
    hostEl.id = ROOT_ID;
    hostEl.style.all = 'initial';
    hostEl.style.position = 'fixed';
    hostEl.style.inset = '0';
    hostEl.style.zIndex = '2147483647';
    hostEl.style.pointerEvents = 'none';

    shadowRootRef = hostEl.attachShadow({ mode: 'open' });
    shadowRootRef.innerHTML = `
      <style>
        :host { all: initial; }
        .ft-mount {
          position: fixed;
          width: ${PANEL_WIDTH}px;
          pointer-events: auto;
          font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        .ft-launcher {
          width: 52px;
          height: 52px;
          border-radius: 18px;
          background: linear-gradient(135deg, #0d9373, #22d3a7);
          color: #fff;
          box-shadow: 0 16px 40px rgba(13,147,115,0.3);
          display: none;
          align-items: center;
          justify-content: center;
          font-size: 14px;
          font-weight: 800;
          cursor: pointer;
          user-select: none;
        }
        .ft-panel {
          width: ${PANEL_WIDTH}px;
          height: ${PANEL_HEIGHT}px;
          border-radius: 18px;
          overflow: hidden;
          background: rgba(255,255,255,0.96);
          border: 1px solid rgba(20,25,40,0.08);
          box-shadow: 0 24px 60px rgba(15,23,42,0.22);
          backdrop-filter: blur(18px);
        }
        .ft-toolbar {
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 10px 0 14px;
          background: linear-gradient(135deg, rgba(13,147,115,0.96), rgba(34,211,167,0.92));
          color: #fff;
          cursor: move;
          user-select: none;
        }
        .ft-title {
          font-size: 12px;
          font-weight: 800;
          letter-spacing: 0.08em;
        }
        .ft-actions {
          display: flex;
          gap: 6px;
        }
        .ft-btn {
          width: 26px;
          height: 26px;
          border: none;
          border-radius: 8px;
          background: rgba(255,255,255,0.18);
          color: #fff;
          cursor: pointer;
          font-size: 14px;
          font-weight: 700;
        }
        .ft-btn:hover {
          background: rgba(255,255,255,0.28);
        }
        .ft-frame {
          width: 100%;
          height: calc(${PANEL_HEIGHT}px - 44px);
          border: 0;
          background: #f5f6f8;
        }
        @media (max-width: 560px) {
          .ft-mount {
            width: min(${PANEL_WIDTH}px, calc(100vw - ${EDGE_MARGIN * 2}px));
          }
          .ft-panel {
            width: min(${PANEL_WIDTH}px, calc(100vw - ${EDGE_MARGIN * 2}px));
            height: min(${PANEL_HEIGHT}px, calc(100vh - ${EDGE_MARGIN * 2}px));
          }
          .ft-frame {
            height: calc(min(${PANEL_HEIGHT}px, calc(100vh - ${EDGE_MARGIN * 2}px)) - 44px);
          }
        }
      </style>
      <div class="ft-mount">
        <div class="ft-launcher" title="打开 Freedom Trader">FT</div>
        <div class="ft-panel">
          <div class="ft-toolbar">
            <div class="ft-title">FREEDOM TRADER</div>
            <div class="ft-actions">
              <button class="ft-btn ft-collapse" type="button" title="收起">−</button>
              <button class="ft-btn ft-close" type="button" title="关闭">×</button>
            </div>
          </div>
          <iframe class="ft-frame" src="${chrome.runtime.getURL('src/trader.html?mode=embedded')}" allow="clipboard-read; clipboard-write"></iframe>
        </div>
      </div>
    `;

    document.documentElement.appendChild(hostEl);

    mountEl = shadowRootRef.querySelector('.ft-mount');
    panelEl = shadowRootRef.querySelector('.ft-panel');
    launcherEl = shadowRootRef.querySelector('.ft-launcher');
    closeEl = shadowRootRef.querySelector('.ft-close');
    collapseEl = shadowRootRef.querySelector('.ft-collapse');
    const toolbar = shadowRootRef.querySelector('.ft-toolbar');

    applyPosition(config.overlayPosition || defaultPosition());
    setCollapsed(Boolean(config.overlayCollapsed));

    launcherEl.addEventListener('click', () => setCollapsed(false));
    collapseEl.addEventListener('click', () => setCollapsed(true));
    closeEl.addEventListener('click', () => teardown());

    toolbar.addEventListener('mousedown', (event) => {
      dragging = true;
      const rect = mountEl.getBoundingClientRect();
      dragOffsetX = event.clientX - rect.left;
      dragOffsetY = event.clientY - rect.top;
      event.preventDefault();
    });

    window.addEventListener('mousemove', (event) => {
      if (!dragging || !mountEl) return;
      applyPosition({
        left: event.clientX - dragOffsetX,
        top: event.clientY - dragOffsetY,
      });
    });

    window.addEventListener('mouseup', () => {
      if (!dragging || !mountEl) return;
      dragging = false;
      const rect = mountEl.getBoundingClientRect();
      saveOverlayState({ overlayPosition: { left: Math.round(rect.left), top: Math.round(rect.top) } });
    });

    window.addEventListener('resize', () => {
      if (!mountEl) return;
      const rect = mountEl.getBoundingClientRect();
      applyPosition({ left: rect.left, top: rect.top });
    });
  }

  async function refresh() {
    const config = await chrome.storage.local.get(STORAGE_KEYS).catch(() => ({}));
    currentConfig = config;
    const enabled = config.overlayEnabled !== false;
    const rules = readRules(config.overlayDomains);
    const matched = enabled && matchesHostname(window.location.hostname, rules);

    if (!matched) {
      teardown();
      return;
    }

    if (!hostEl) buildOverlay(config);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (!Object.keys(changes).some((key) => STORAGE_KEYS.includes(key))) return;
    refresh();
  });

  refresh();
})();
