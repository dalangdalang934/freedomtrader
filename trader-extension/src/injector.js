(function () {
  const STORAGE_KEYS = [
    'overlayEnabled',
    'overlayDomains',
    'overlayPosition',
    'overlayCollapsed',
    'overlaySize',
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
  const MIN_WIDTH = 340;
  const MAX_WIDTH = 640;
  const MIN_HEIGHT = 520;
  const MAX_HEIGHT = 960;
  const EDGE_MARGIN = 16;
  const SOL_ADDR = '[1-9A-HJ-NP-Za-km-z]{32,44}';

  let shadowRootRef = null;
  let hostEl = null;
  let mountEl = null;
  let panelEl = null;
  let launcherEl = null;
  let closeEl = null;
  let collapseEl = null;
  let dragging = false;
  let resizing = false;
  let resizeDirection = '';
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let resizeStartX = 0;
  let resizeStartY = 0;
  let resizeStartWidth = PANEL_WIDTH;
  let resizeStartHeight = PANEL_HEIGHT;
  let iframeEl = null;
  let lastTargetKey = '';
  let panelSize = { width: PANEL_WIDTH, height: PANEL_HEIGHT };

  function setInteractionMode(active) {
    if (iframeEl) iframeEl.style.pointerEvents = active ? 'none' : 'auto';
  }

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

  function normalizeSize(size) {
    const width = Math.min(Math.max(Number(size?.width) || PANEL_WIDTH, MIN_WIDTH), MAX_WIDTH);
    const height = Math.min(Math.max(Number(size?.height) || PANEL_HEIGHT, MIN_HEIGHT), MAX_HEIGHT);
    return { width, height };
  }

  function clampPosition(pos) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const maxLeft = Math.max(EDGE_MARGIN, width - panelSize.width - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, height - 56);
    const left = Math.min(Math.max(pos.left ?? maxLeft, EDGE_MARGIN), maxLeft);
    const top = Math.min(Math.max(pos.top ?? 88, EDGE_MARGIN), maxTop);
    return { left, top };
  }

  function defaultPosition() {
    return clampPosition({
      left: window.innerWidth - panelSize.width - EDGE_MARGIN,
      top: 88,
    });
  }

  function saveOverlayState(patch) {
    chrome.storage.local.set(patch).catch(() => {});
  }

  function detectTarget(url) {
    const solPatterns = [
      new RegExp(`pump\\.fun\\/coin\\/(${SOL_ADDR})`, 'i'),
      new RegExp(`dexscreener\\.com\\/solana\\/(${SOL_ADDR})`, 'i'),
      new RegExp(`birdeye\\.so\\/token\\/(${SOL_ADDR})`, 'i'),
      new RegExp(`gmgn\\.ai\\/sol\\/token\\/(${SOL_ADDR})`, 'i'),
      new RegExp(`solscan\\.io\\/token\\/(${SOL_ADDR})`, 'i'),
      new RegExp(`photons?\\.club\\/[^/]*\\/token\\/(${SOL_ADDR})`, 'i'),
    ];
    for (const pattern of solPatterns) {
      const match = url.match(pattern);
      if (match) return { address: match[1], chain: 'sol' };
    }

    const bscPatterns = [
      /debot\.io\/(address|token)\/[^/]*\/(?:\d+_)?(0x[a-fA-F0-9]{40})/i,
      /debot\.ai\/(address|token)\/[^/]*\/(?:\d+_)?(0x[a-fA-F0-9]{40})/i,
      /gmgn\.ai\/token\/[^/]*\/(0x[a-fA-F0-9]{40})/i,
      /dexscreener\.com\/[^/]*\/(0x[a-fA-F0-9]{40})/i,
      /dextools\.io.*\/(0x[a-fA-F0-9]{40})/i,
      /poocoin\.app\/tokens\/(0x[a-fA-F0-9]{40})/i,
      /bscscan\.com\/token\/(0x[a-fA-F0-9]{40})/i,
      /bscscan\.com\/address\/(0x[a-fA-F0-9]{40})/i,
      /pancakeswap\.finance.*outputCurrency=(0x[a-fA-F0-9]{40})/i,
      /photons\.club\/token\/[^/]*\/(0x[a-fA-F0-9]{40})/i,
      /birdeye\.so\/token\/(0x[a-fA-F0-9]{40})/i,
    ];
    for (const pattern of bscPatterns) {
      const match = url.match(pattern);
      if (match) return { address: match[match.length - 1].toLowerCase(), chain: 'bsc' };
    }

    return null;
  }

  function buildTraderUrl(target) {
    const url = new URL(chrome.runtime.getURL('src/trader.html'));
    url.searchParams.set('mode', 'embedded');
    if (target?.address) {
      url.searchParams.set('address', target.address);
      url.searchParams.set('chain', target.chain);
    }
    return url.toString();
  }

  function syncTargetToFrame() {
    if (!iframeEl) return;
    const target = detectTarget(window.location.href);
    const targetKey = target ? `${target.chain}:${target.address}` : '';
    if (!iframeEl.src) {
      iframeEl.src = buildTraderUrl(target);
      lastTargetKey = targetKey;
      return;
    }
    if (targetKey === lastTargetKey) return;
    lastTargetKey = targetKey;
    iframeEl.contentWindow?.postMessage({
      type: 'FT_EMBED_TARGET',
      address: target?.address || '',
      chain: target?.chain || 'bsc',
    }, '*');
  }

  function applyPanelSize(size) {
    panelSize = normalizeSize(size);
    if (!shadowRootRef) return;
    shadowRootRef.host.style.setProperty('--ft-panel-width', `${panelSize.width}px`);
    shadowRootRef.host.style.setProperty('--ft-panel-height', `${panelSize.height}px`);
    if (mountEl) {
      const rect = mountEl.getBoundingClientRect();
      applyPosition({ left: rect.left, top: rect.top });
    }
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
    iframeEl = null;
  }

  function buildOverlay(config) {
    if (document.getElementById(ROOT_ID)) return;

    hostEl = document.createElement('div');
    hostEl.id = ROOT_ID;
    hostEl.style.all = 'initial';
    hostEl.style.position = 'fixed';
    hostEl.style.left = '0';
    hostEl.style.top = '0';
    hostEl.style.width = '0';
    hostEl.style.height = '0';
    hostEl.style.overflow = 'visible';
    hostEl.style.zIndex = '2147483647';
    hostEl.style.pointerEvents = 'auto';

    shadowRootRef = hostEl.attachShadow({ mode: 'open' });
    hostEl.style.setProperty('--ft-panel-width', `${panelSize.width}px`);
    hostEl.style.setProperty('--ft-panel-height', `${panelSize.height}px`);
    shadowRootRef.innerHTML = `
      <style>
        :host { all: initial; }
        .ft-mount {
          position: fixed;
          width: var(--ft-panel-width);
          pointer-events: auto;
          font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        .ft-launcher {
          width: 58px;
          height: 58px;
          border-radius: 20px;
          background: linear-gradient(135deg, #0d9373, #22d3a7);
          color: #fff;
          box-shadow: 0 16px 40px rgba(13,147,115,0.3);
          display: none;
          align-items: center;
          justify-content: center;
          font-size: 12px;
          font-weight: 800;
          cursor: pointer;
          user-select: none;
          letter-spacing: 0.08em;
        }
        .ft-panel {
          width: var(--ft-panel-width);
          height: var(--ft-panel-height);
          border-radius: 18px;
          overflow: hidden;
          background: rgba(255,255,255,0.96);
          border: 1px solid rgba(20,25,40,0.08);
          box-shadow: 0 24px 60px rgba(15,23,42,0.22);
          backdrop-filter: blur(18px);
          position: relative;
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
        .ft-subtitle {
          font-size: 10px;
          opacity: 0.82;
          margin-left: 8px;
          letter-spacing: 0.06em;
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
          height: calc(var(--ft-panel-height) - 44px);
          border: 0;
          background: #f5f6f8;
        }
        .ft-resize-zone {
          position: absolute;
          z-index: 3;
          background: transparent;
        }
        .ft-resize-zone[data-dir="n"] {
          top: -4px;
          left: 10px;
          right: 10px;
          height: 8px;
          cursor: ns-resize;
        }
        .ft-resize-zone[data-dir="s"] {
          bottom: -4px;
          left: 10px;
          right: 10px;
          height: 8px;
          cursor: ns-resize;
        }
        .ft-resize-zone[data-dir="w"] {
          left: -4px;
          top: 10px;
          bottom: 10px;
          width: 8px;
          cursor: ew-resize;
        }
        .ft-resize-zone[data-dir="e"] {
          right: -4px;
          top: 10px;
          bottom: 10px;
          width: 8px;
          cursor: ew-resize;
        }
        .ft-resize-zone[data-dir="nw"] {
          left: -4px;
          top: -4px;
          width: 12px;
          height: 12px;
          cursor: nwse-resize;
        }
        .ft-resize-zone[data-dir="ne"] {
          right: -4px;
          top: -4px;
          width: 12px;
          height: 12px;
          cursor: nesw-resize;
        }
        .ft-resize-zone[data-dir="sw"] {
          left: -4px;
          bottom: -4px;
          width: 12px;
          height: 12px;
          cursor: nesw-resize;
        }
        .ft-resize-zone[data-dir="se"] {
          right: -4px;
          bottom: -4px;
          width: 12px;
          height: 12px;
          cursor: nwse-resize;
          background:
            linear-gradient(135deg, transparent 0 45%, rgba(13,147,115,0.16) 45% 55%, transparent 55% 100%);
        }
        @media (max-width: 560px) {
          .ft-mount {
            width: min(var(--ft-panel-width), calc(100vw - ${EDGE_MARGIN * 2}px));
          }
          .ft-panel {
            width: min(var(--ft-panel-width), calc(100vw - ${EDGE_MARGIN * 2}px));
            height: min(var(--ft-panel-height), calc(100vh - ${EDGE_MARGIN * 2}px));
          }
          .ft-frame {
            height: calc(min(var(--ft-panel-height), calc(100vh - ${EDGE_MARGIN * 2}px)) - 44px);
          }
        }
      </style>
      <div class="ft-mount">
        <div class="ft-launcher" title="打开快捷交易">FT GO</div>
        <div class="ft-panel">
          <div class="ft-toolbar">
            <div>
              <span class="ft-title">QUICK TRADE</span>
              <span class="ft-subtitle">Freedom Trader</span>
            </div>
            <div class="ft-actions">
              <button class="ft-btn ft-collapse" type="button" title="收起">−</button>
              <button class="ft-btn ft-close" type="button" title="关闭">×</button>
            </div>
          </div>
          <iframe class="ft-frame" src="${chrome.runtime.getURL('src/trader.html?mode=embedded')}" allow="clipboard-read; clipboard-write"></iframe>
          <div class="ft-resize-zone" data-dir="n" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="s" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="w" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="e" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="nw" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="ne" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="sw" title="拖动调整大小"></div>
          <div class="ft-resize-zone" data-dir="se" title="拖动调整大小"></div>
        </div>
      </div>
    `;

    document.documentElement.appendChild(hostEl);

    mountEl = shadowRootRef.querySelector('.ft-mount');
    panelEl = shadowRootRef.querySelector('.ft-panel');
    launcherEl = shadowRootRef.querySelector('.ft-launcher');
    iframeEl = shadowRootRef.querySelector('.ft-frame');
    closeEl = shadowRootRef.querySelector('.ft-close');
    collapseEl = shadowRootRef.querySelector('.ft-collapse');
    const resizeHandles = shadowRootRef.querySelectorAll('.ft-resize-zone');
    const toolbar = shadowRootRef.querySelector('.ft-toolbar');

    applyPosition(config.overlayPosition || defaultPosition());
    setCollapsed(Boolean(config.overlayCollapsed));

    launcherEl.addEventListener('click', () => setCollapsed(false));
    collapseEl.addEventListener('click', () => setCollapsed(true));
    closeEl.addEventListener('click', () => teardown());
    iframeEl.addEventListener('load', () => syncTargetToFrame());

    toolbar.addEventListener('mousedown', (event) => {
      if (resizing) return;
      dragging = true;
      setInteractionMode(true);
      const rect = mountEl.getBoundingClientRect();
      dragOffsetX = event.clientX - rect.left;
      dragOffsetY = event.clientY - rect.top;
      event.preventDefault();
    });

    resizeHandles.forEach((handle) => {
      handle.addEventListener('mousedown', (event) => {
        resizing = true;
        resizeDirection = handle.dataset.dir || 'se';
        dragging = false;
        setInteractionMode(true);
        resizeStartX = event.clientX;
        resizeStartY = event.clientY;
        resizeStartWidth = panelSize.width;
        resizeStartHeight = panelSize.height;
        event.preventDefault();
        event.stopPropagation();
      });
    });

    window.addEventListener('mousemove', (event) => {
      if (resizing) {
        const dx = event.clientX - resizeStartX;
        const dy = event.clientY - resizeStartY;
        const rect = mountEl.getBoundingClientRect();
        const nextSize = { width: resizeStartWidth, height: resizeStartHeight };
        const nextPos = { left: rect.left, top: rect.top };

        if (resizeDirection.includes('e')) nextSize.width = resizeStartWidth + dx;
        if (resizeDirection.includes('s')) nextSize.height = resizeStartHeight + dy;
        if (resizeDirection.includes('w')) nextSize.width = resizeStartWidth - dx;
        if (resizeDirection.includes('n')) nextSize.height = resizeStartHeight - dy;

        const normalized = normalizeSize(nextSize);
        if (resizeDirection.includes('w')) nextPos.left = rect.right - normalized.width;
        if (resizeDirection.includes('n')) nextPos.top = rect.bottom - normalized.height;

        applyPanelSize(normalized);
        applyPosition(nextPos);
        return;
      }
      if (!dragging || !mountEl) return;
      applyPosition({
        left: event.clientX - dragOffsetX,
        top: event.clientY - dragOffsetY,
      });
    });

    window.addEventListener('mouseup', () => {
      if (resizing) {
        resizing = false;
        resizeDirection = '';
        setInteractionMode(false);
        saveOverlayState({ overlaySize: { width: panelSize.width, height: panelSize.height } });
        return;
      }
      if (!dragging || !mountEl) return;
      dragging = false;
      setInteractionMode(false);
      const rect = mountEl.getBoundingClientRect();
      saveOverlayState({ overlayPosition: { left: Math.round(rect.left), top: Math.round(rect.top) } });
    });

    window.addEventListener('resize', () => {
      if (!mountEl) return;
      const rect = mountEl.getBoundingClientRect();
      applyPosition({ left: rect.left, top: rect.top });
    });

    syncTargetToFrame();
  }

  async function refresh() {
    const config = await chrome.storage.local.get(STORAGE_KEYS).catch(() => ({}));
    applyPanelSize(config.overlaySize);
    const enabled = config.overlayEnabled !== false;
    const rules = readRules(config.overlayDomains);
    const matched = enabled && matchesHostname(window.location.hostname, rules);

    if (!matched) {
      teardown();
      return;
    }

    if (!hostEl) buildOverlay(config);
    else {
      applyPanelSize(config.overlaySize);
      syncTargetToFrame();
    }
  }

  function installUrlChangeHooks() {
    const wrap = (methodName) => {
      const original = history[methodName];
      history[methodName] = function (...args) {
        const result = original.apply(this, args);
        setTimeout(() => syncTargetToFrame(), 50);
        return result;
      };
    };
    wrap('pushState');
    wrap('replaceState');
    window.addEventListener('popstate', () => setTimeout(() => syncTargetToFrame(), 50));
    window.addEventListener('hashchange', () => setTimeout(() => syncTargetToFrame(), 50));
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (!Object.keys(changes).some((key) => STORAGE_KEYS.includes(key))) return;
    refresh();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'FT_OPEN_OVERLAY') return;
    refresh().then(() => setCollapsed(false));
  });

  installUrlChangeHooks();
  refresh();
})();
