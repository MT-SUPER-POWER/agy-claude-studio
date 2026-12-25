(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createDock(runtime) {
  const {
    getEffectivePalette, setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame,
    saveSetting, getLang, detectHostTheme, invalidateEffortCutCache, applyRootAttrs,
    sameCascadeId, normalizeCascadeId, findVisibleConversationView, foregroundConversationId,
  } = runtime;

  const RIGHT_PANE_TARGETS = {
    studio: {
      sidecarTarget: 'agy-claude-studio/studio/',
      sidecarFallback: 'agy-claude-studio/studio',
      tabId: 'sidecar__agy-claude-studio/studio__/',
      sidecarId: 'agy-claude-studio/studio',
      labelRe: /^Claude Studio$/i,
    },
  };
  let lastPinnedPaneConvoKey = null;
  let lastPinnedPaneTarget = 'off';
  let homeTabRequest = null;
  let pendingPinRightPaneConvoKey = null;
  let pendingStudioDockSync = false;

  function canPerformBackgroundHostAction() {
    if (typeof document === 'undefined') return false;
    if (document.visibilityState === 'hidden') return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    return true;
  }

  function getEffectivePinRightPane() {
    if (runtime.cfg.pinRightPane === 'off' || runtime.cfg.pinRightPane === 'usage-monitor') {
      return 'off';
    }
    if (runtime.cfg.pinRightPane === 'studio') {
      return 'studio';
    }
    if (typeof runtime.cfg.pinUsageMonitorPane === 'boolean') {
      return 'off';
    }
    return 'studio';
  }

  function findSidecarLinkBridge() {
    let activeCid = '';
    try {
      activeCid = foregroundConversationId();
    } catch {
      return null;
    }
    let fallback = null;
    try {
      const searchFiber = (start, limit) => {
        if (!start) return null;
        const queue = [start];
        let visited = 0;
        while (queue.length && visited < limit) {
          const f = queue.shift();
          visited += 1;
          const v = f?.memoizedProps?.value;
          if (v && typeof v.onSidecarLinkClick === 'function' && typeof v.resolveSidecarLink === 'function') {
            const bridgeCid = normalizeCascadeId(v.cascadeId) || String(v.cascadeId || '').trim();
            if (activeCid && bridgeCid === activeCid) {
              return v;
            }
            // A bridge scoped to a different conversation would open that
            // background pane. Only an unscoped bridge is a safe fallback.
            if (!bridgeCid && !fallback) fallback = v;
            if (!activeCid && !bridgeCid) return v;
          }
          if (f?.child) queue.push(f.child);
          if (f?.sibling) queue.push(f.sibling);
        }
        return null;
      };

      const convoViews = Array.from(document.querySelectorAll('[data-testid="conversation-view"]'));
      const activeView =
        convoViews.find((el) => {
          const cid = normalizeCascadeId(el.getAttribute?.('data-cascade-id')) || String(el.getAttribute?.('data-cascade-id') || '').trim();
          return activeCid && cid === activeCid;
        }) ||
        convoViews.find((el) => {
          const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
          return r && r.width > 0 && r.height > 0;
        }) ||
        null;
      if (activeView) {
        const cfk = Object.keys(activeView).find((k) => k.startsWith('__reactFiber'));
        if (cfk && activeView[cfk]) {
          const hit = searchFiber(activeView[cfk], 4000);
          if (hit) return hit;
        }
      }

      const rootEl = document.getElementById('root') || document.body?.firstElementChild;
      if (!rootEl) return fallback;
      const fk = Object.keys(rootEl).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
      const start = fk ? rootEl[fk]?.current || rootEl[fk] : null;
      const rootHit = searchFiber(start, 12000);
      if (rootHit) return rootHit;
    } catch {}
    return fallback;
  }

  function findHostExtensibilityAndStore() {
    let ext = null;
    let store = null;
    try {
      store = typeof runtime.findHostReduxStore === 'function' ? runtime.findHostReduxStore() : null;
    } catch {}
    try {
      const rootEl = document.getElementById('root') || document.body?.firstElementChild;
      if (rootEl) {
        const fk = Object.keys(rootEl).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
        const start = fk ? rootEl[fk]?.current || rootEl[fk] : null;
        if (start) {
          const queue = [start];
          let visited = 0;
          while (queue.length && visited < 15000 && (!ext || !store)) {
            const f = queue.shift();
            visited += 1;
            const val = f?.memoizedProps?.value;
            if (val && typeof val === 'object') {
              if (!ext && typeof val.get === 'function' && Array.isArray(val.featureNames)) {
                try {
                  const candidate = val.get('extensibility');
                  if (candidate && typeof candidate.provider?.getState === 'function') {
                    ext = candidate;
                  }
                } catch {}
              }
              if (
                !store &&
                val.store &&
                typeof val.store.getState === 'function' &&
                typeof val.store.dispatch === 'function'
              ) {
                store = val.store;
              }
            }
            if (f?.child) queue.push(f.child);
            if (f?.sibling) queue.push(f.sibling);
          }
        }
      }
    } catch {}
    return { ext, store };
  }

  function resolveHostSidecarPanelScope(state) {
    let projectId = '';
    try {
      const parsed = new URL(String(typeof location !== 'undefined' ? location.href || '' : ''));
      projectId = String(parsed.searchParams.get('project') || '').trim();
    } catch {}
    const stateSnapshotStore = { getState: () => state };
    const hasVisibleConvo = Boolean(findVisibleConversationView(true));
    const hasHomeRoot = Boolean(runtime.findHomeRoot());
    const readDraftScope = () => {
      const drafts = state?.sidePanelV2?.draftCascadeIds || state?.sidePanel?.draftCascadeIds;
      if (!drafts || typeof drafts !== 'object') return null;
      const draftKey = projectId || 'outside-of-project';
      if (!Object.prototype.hasOwnProperty.call(drafts, draftKey)) return null;
      const rawDraftCid = drafts[draftKey];
      if (typeof rawDraftCid !== 'string') return null;
      const draftCid = normalizeCascadeId(rawDraftCid);
      if (!draftCid) return null;
      const panelScope = projectId
        ? { kind: 'draft', cascadeId: draftCid, projectId }
        : { kind: 'draft', cascadeId: draftCid };
      return { panelScope, cascadeId: draftCid };
    };
    if (hasVisibleConvo) {
      const activeCid = foregroundConversationId(stateSnapshotStore);
      if (activeCid) {
        return { panelScope: { kind: 'cascadeId', cascadeId: activeCid }, cascadeId: activeCid };
      }
      // Empty string confirms a fresh blank draft conversation; null means a transitioning view.
      if (activeCid === '') return readDraftScope();
      return null;
    }
    if (hasHomeRoot) {
      return readDraftScope();
    }
    // Neither a visible conversation view nor a confirmed Home surface is mounted:
    // refuse to route using cached drafts or stale Redux conversation state.
    return null;
  }

  function openSidecarViaExtensibilityStore(sidecarId, fallbackTitle = '') {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return false;
    const hostInfo = discoverHostSidecarPlugins(true);
    if ((hostInfo.disabledIds && hostInfo.disabledIds.has(id)) || !isToolbarPluginVisibleInHost(id, hostInfo)) {
      return false;
    }

    const { ext, store } = findHostExtensibilityAndStore();
    if (!ext || !store) return false;

    let states = null;
    try {
      states = ext.provider.getState();
    } catch {
      return false;
    }
    if (!Array.isArray(states) || !states.length) return false;

    const sc = states.find((item) => normalizeToolbarSidecarId(item?.sidecarId) === id);
    if (!sc) return false;
    const scCfg = sc.config || {};
    if (scCfg.disabled || scCfg.hasWebUi === false || sc.userConfig?.enabled === false) {
      return false;
    }

    let state = null;
    try {
      state = store.getState();
    } catch {
      return false;
    }
    let scopeInfo = null;
    try {
      scopeInfo = resolveHostSidecarPanelScope(state);
    } catch {
      return false;
    }
    if (!scopeInfo) return false;

    const meta = parseHostSidecarMeta(id, scCfg, fallbackTitle || id.split('/')[0], {
      pluginName: id.split('/')[0] || '',
      isBundled: typeof sc.isBundled === 'boolean' ? sc.isBundled : undefined,
    });
    const viewPath = meta.viewPath || '/';
    const title = meta.title || fallbackTitle || id.split('/')[0];
    let url = '';
    if (sc.baseUrl && typeof ext.resolveSidecarUrl === 'function') {
      try {
        url = String(ext.resolveSidecarUrl(sc.baseUrl, viewPath) || '');
      } catch {}
    } else if (sc.baseUrl) {
      url = String(sc.baseUrl);
    }
    const canLazyStart = Boolean(typeof ext.ensureSidecarStarted === 'function' && scopeInfo.cascadeId);
    if (!url && !canLazyStart) return false;

    const sidecarView = { sidecarId: id, path: viewPath, url, title };
    if (scopeInfo.cascadeId) sidecarView.cascadeId = scopeInfo.cascadeId;
    const tabId = `sidecar__${id}__${viewPath}`;
    try {
      store.dispatch({
        type: 'sidePanelV2/setContent',
        payload: {
          panelScope: scopeInfo.panelScope,
          content: { type: 'sidecarView', sidecarView },
          tabId,
        },
      });
      store.dispatch({
        type: 'sidePanel/setSidePanelOpen',
        payload: {
          panelScope: scopeInfo.panelScope,
          isOpen: true,
        },
      });
      if (!url && canLazyStart) {
        Promise.resolve(ext.ensureSidecarStarted(id, scopeInfo.cascadeId)).catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  function findRightSidecarTabButton(strip, spec) {
    if (!strip || !spec) return null;
    for (const btn of strip.querySelectorAll('button')) {
      if (btn.getAttribute('data-tab-id') === spec.tabId) return btn;
      const aria = btn.getAttribute('aria-label') || '';
      const hasTabIdAttr = btn.hasAttribute('data-tab-id');
      if (aria && !hasTabIdAttr) continue;
      try {
        const fk = Object.keys(btn).find((k) => k.startsWith('__reactFiber'));
        let f = fk ? btn[fk] : null;
        for (let i = 0; i < 6 && f; i++, f = f.return) {
          const tab = f?.memoizedProps?.tab;
          if (tab && (tab.id === spec.tabId || tab.content?.sidecarView?.sidecarId === spec.sidecarId)) {
            return btn;
          }
        }
      } catch {}
      const label = (btn.textContent || '').trim();
      if (!aria && spec.labelRe.test(label)) {
        return btn;
      }
    }
    return null;
  }

  function openRightSidecarPane(targetKey, { forceSwitch = true, allowBackground = true } = {}) {
    const spec = RIGHT_PANE_TARGETS[targetKey];
    if (!spec) return { ok: false, status: 'invalid_target' };

    const auxPane = document.querySelector('[data-aux-pane-open]');
    const strip = document.querySelector('[data-side-panel-strip]');
    const isAuxOpen = auxPane ? auxPane.getAttribute('data-aux-pane-open') === 'true' : Boolean(strip);
    const activeTabId = strip?.getAttribute('data-active-tab-id') || '';

    if (isAuxOpen && activeTabId === spec.tabId) {
      return { ok: true, status: 'already_open' };
    }

    if (!allowBackground && !canPerformBackgroundHostAction()) {
      return { ok: false, status: 'deferred_unfocused' };
    }

    const existingTab = findRightSidecarTabButton(strip, spec);
    if (existingTab) {
      if (!isAuxOpen) {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && typeof toggleBtn.click === 'function') toggleBtn.click();
      }
      if (forceSwitch && activeTabId !== spec.tabId) {
        existingTab.click();
      }
      return { ok: true, status: 'switched' };
    }

    const bridge = findSidecarLinkBridge();
    if (bridge) {
      let resolved = null;
      try {
        resolved = bridge.resolveSidecarLink(spec.sidecarTarget) || bridge.resolveSidecarLink(spec.sidecarFallback);
      } catch {}
      if (resolved) {
        try {
          bridge.onSidecarLinkClick(spec.sidecarTarget);
          return { ok: true, status: 'opened' };
        } catch {}
      }
    }
    if (openSidecarViaExtensibilityStore(spec.sidecarId, 'Claude Studio')) {
      return { ok: true, status: 'opened' };
    }
    return { ok: false, status: 'not_found' };
  }

  function openStudioPane(opts = {}) {
    const found = getEffectivePinRightPane() === 'studio' && pinnedDock.el && pinnedDock.el.isConnected ? findLiveStudioSlot() : null;
    if (found) {
      if (pinnedDock.collapsed) {
        setPinnedDockCollapsed(false);
        return { ok: true, status: 'dock_expanded' };
      }
      syncPinnedStudioDockPosition(found);
      return { ok: true, status: 'already_docked' };
    }
    return openRightSidecarPane('studio', opts);
  }

  function syncPinRightPane(convoKey) {
    const target = getEffectivePinRightPane();
    if (target === 'off') {
      lastPinnedPaneTarget = 'off';
      lastPinnedPaneConvoKey = null;
      pendingPinRightPaneConvoKey = null;
      return;
    }
    const key = String(convoKey || '');
    if (!key) return;
    if (lastPinnedPaneTarget === target && lastPinnedPaneConvoKey === key) return;
    if (target === 'studio' && findLiveStudioSlot()) {
      lastPinnedPaneTarget = target;
      lastPinnedPaneConvoKey = key;
      pendingPinRightPaneConvoKey = null;
      return;
    }
    if (waitForStudioRemount()) return;
    if (!canPerformBackgroundHostAction()) {
      pendingPinRightPaneConvoKey = key;
      return;
    }
    pendingPinRightPaneConvoKey = null;
    const res = openRightSidecarPane(target, { forceSwitch: true, allowBackground: false });
    if (res.ok) {
      lastPinnedPaneTarget = target;
      lastPinnedPaneConvoKey = key;
    }
  }

  // ── Persistent 3-Column Claude Studio Dock ────────────────────────────────
  const DOCK_WIDTH_KEY = 'agCsPinnedDockWidth';
  const DOCK_COLLAPSED_KEY = 'agCsPinnedDockCollapsed';
  const { DOCK_DEFAULT_WIDTH, DOCK_FALLBACK_MIN, DOCK_MAX_MIN, DOCK_MAX_WIDTH, clampPinnedDockWidth, dockWidthTargetOrigin } =
    globalThis.__agCsSidecarCore || require('../sidecar-core');
  const DOCK_MIN_SPLIT_WIDTH = 900;
  const DOCK_MIN_SOLO_SPLIT_WIDTH = 560;
  const DOCK_COLLAPSED_WIDTH = 28;

  const pinnedDock = {
    el: null,
    headEl: null,
    badgeEl: null,
    upgradeBtn: null,
    upgradeState: { visible: false, text: '', title: '', disabled: false },
    collapseBtn: null,
    expandBtn: null,
    expandLabelEl: null,
    toolbarBtn: null,
    bodyEl: null,
    footerEl: null,
    chatExitBtn: null,
    chatExitLabelEl: null,
    resizerEl: null,
    splitEl: null,
    slotEl: null,
    hiddenSlotEl: null,
    hiddenIframeEl: null,
    overlayEl: null,
    resizeObserver: null,
    observedOverlay: null,
    posRaf: 0,
    trackRaf: 0,
    trackUntil: 0,
    splitTransitionStart: null,
    splitTransitionEnd: null,
    width: DOCK_DEFAULT_WIDTH,
    collapsed: false,
    toolbarCollapsed: false,
    soloMode: false,
    auxMaximized: false,
    chatModeActive: false,
    lastNonStudioTabId: '',
    prevActiveTabId: '',
    prevAuxOpen: false,
    bounceAt: 0,
    userToggledAuxAt: 0,
    internalToggleClick: false,
    auxCloseAttempted: false,
    userForcedAuxOpen: false,
    toggleClickListener: null,
    toggleKeyListener: null,
    dragging: false,
    dragMove: null,
    dragUp: null,
    dispatchingHostResize: false,
    lastLang: '',
  };

  try {
    const savedW = Number(localStorage.getItem(DOCK_WIDTH_KEY));
    if (Number.isFinite(savedW) && savedW >= DOCK_FALLBACK_MIN && savedW <= DOCK_MAX_WIDTH) {
      pinnedDock.width = Math.round(savedW);
    }
    pinnedDock.collapsed = localStorage.getItem(DOCK_COLLAPSED_KEY) === '1';
  } catch {}

  function getDockCopy(lang) {
    if (lang === 'en') {
      return { badge: 'Pinned', collapseTitle: 'Collapse pinned Claude Studio', expandTitle: 'Expand pinned Claude Studio', railLabel: 'Studio', exitChatLabel: 'Exit Chat Mode', exitChatTitle: 'Exit full-width Chat mode and return to conversation' };
    }
    if (lang === 'ja') {
      return { badge: '常駐', collapseTitle: '常駐 Claude Studio を折りたたむ', expandTitle: '常駐 Claude Studio を展開', railLabel: 'Studio', exitChatLabel: 'Chat モードを終了', exitChatTitle: '全幅 Chat モードを終了して会話に戻る' };
    }
    if (lang === 'zh-TW') {
      return { badge: '常駐', collapseTitle: '收合常駐 Claude Studio', expandTitle: '展開常駐 Claude Studio', railLabel: 'Studio', exitChatLabel: '退出 Chat 模式', exitChatTitle: '退出全寬 Chat 模式並返回對話' };
    }
    if (lang === 'yue') {
      return { badge: '長駐', collapseTitle: '收埋長駐 Claude Studio', expandTitle: '展開長駐 Claude Studio', railLabel: 'Studio', exitChatLabel: '退出 Chat 模式', exitChatTitle: '退出全寬 Chat 模式並返回對話' };
    }
    return { badge: '常驻', collapseTitle: '收起常驻 Claude Studio', expandTitle: '展开常驻 Claude Studio', railLabel: 'Studio', exitChatLabel: '退出 Chat 模式', exitChatTitle: '退出全宽 Chat 模式并返回对话' };
  }

  const widthCleanupKey = Symbol.for('ag-cs.dock-width-cleanup');
  let widthBinding = null;
  // A generation rejects queued reports after iframe reload/rebind. Identity
  // comes from the exact WindowProxy and serialized origin, not this number.
  let widthGeneration = Math.floor(Math.random() * 2 ** 40);

  function bindingMatches(frame, slot) {
    const b = widthBinding;
    return b && b.frame === frame && b.slot === slot && b.win === frame.contentWindow &&
      b.src === frame.getAttribute('src') && b.url === slot.getAttribute('data-sidecar-url') &&
      b.id === slot.getAttribute('data-sidecar-id');
  }

  function releaseDockWidth() {
    const b = widthBinding;
    if (!b) return;
    widthBinding = null;
    window.removeEventListener?.('message', onDockWidthReport);
    b.frame.removeEventListener?.('load', b.onLoad);
    try { b.win.postMessage({ type: 'ag-cs:release-dock-min-width', requestId: b.requestId }, b.origin); } catch {}
    if (globalThis[widthCleanupKey] === releaseDockWidth) delete globalThis[widthCleanupKey];
  }

  function onDockWidthReport(ev) {
    const b = widthBinding;
    const msg = ev?.data;
    if (!b || runtime.destroyed || ev?.source !== b.win || ev.origin !== b.origin ||
        !msg || typeof msg !== 'object' || Array.isArray(msg) || msg.type !== 'ag-cs:dock-min-width' ||
        msg.requestId !== b.requestId || !Number.isFinite(msg.minWidth) || msg.minWidth <= 0 ||
        Object.keys(msg).length !== 3 || !['type', 'requestId', 'minWidth'].every(k => Object.hasOwn(msg, k))) return;
    if (!b.frame.isConnected || pinnedDock.iframeEl !== b.frame || pinnedDock.slotEl !== b.slot ||
        !bindingMatches(b.frame, b.slot) || b.frame.closest('[data-testid="sidecar-iframe-slot"]') !== b.slot) return;
    const measured = Math.min(DOCK_MAX_MIN, Math.ceil(msg.minWidth));
    if (measured === b.measured) return;
    b.measured = measured;
    scheduleDockPositionSync(); // Re-select the active frame before writing any layout.
  }

  function bindDockWidth(frame, slot) {
    if (bindingMatches(frame, slot)) return;
    releaseDockWidth();
    const src = frame.getAttribute('src'), url = slot.getAttribute('data-sidecar-url'), id = slot.getAttribute('data-sidecar-id');
    const origin = dockWidthTargetOrigin(src, url, id);
    const win = frame.contentWindow;
    if (!origin || !win || typeof win.postMessage !== 'function') return;
    const requestId = ++widthGeneration;
    const onLoad = () => {
      if (widthBinding?.requestId !== requestId) return;
      releaseDockWidth();
      scheduleDockPositionSync(); // Revalidate after navigation, even with a surviving WindowProxy.
    };
    widthBinding = { frame, slot, win, src, url, id, origin, requestId, onLoad, measured: null };
    globalThis[widthCleanupKey] = releaseDockWidth;
    frame.addEventListener?.('load', onLoad);
    window.addEventListener?.('message', onDockWidthReport);
    try { win.postMessage({ type: 'ag-cs:request-dock-min-width', requestId }, origin); } catch { releaseDockWidth(); }
  }

  function tooNarrowForDock(splitWidth, soloMode, requirePositive = false) {
    const minRequired = soloMode ? DOCK_MIN_SOLO_SPLIT_WIDTH : DOCK_MIN_SPLIT_WIDTH;
    return requirePositive ? !(splitWidth >= minRequired) : splitWidth > 0 && splitWidth < minRequired;
  }

  function renderedDockWidth(splitWidth, preferred = pinnedDock.width) {
    const measured = widthBinding?.measured;
    // Inset mode adds card padding and body borders outside the iframe. Read
    // from our own Dock only, during layout, never inside a message handler.
    const inner = measured && pinnedDock.bodyEl?.clientWidth;
    const chrome = inner > 0 ? Math.max(0, pinnedDock.el.offsetWidth - inner) : 0;
    return clampPinnedDockWidth(preferred, splitWidth, pinnedDock.soloMode, measured, chrome);
  }

  function findFloatingTopRightCluster(scope = null) {
    const root = scope && typeof scope.querySelector === 'function' ? scope : document;
    const toggleBtn = root.querySelector('[data-testid="toggle-aux-sidebar"]');
    const winControls = root.querySelector('[data-testid="window-controls-reserve"]');
    const anchor = toggleBtn || winControls;
    if (!anchor) return null;
    let cluster = anchor.parentElement;
    let cur = cluster;
    for (let i = 0; i < 4 && cur && cur !== document.body && cur !== document.documentElement; i += 1) {
      const cls = String(cur.className || '');
      if (/\babsolute\b/.test(cls) && /\bright-0\b/.test(cls)) {
        return cur;
      }
      if (/\babsolute\b/.test(cls)) {
        cluster = cur;
      }
      cur = cur.parentElement;
    }
    return cluster || anchor;
  }

  function measureSoloHeadRightPadding() {
    const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
    const winControls = document.querySelector('[data-testid="window-controls-reserve"]');
    if (!toggleBtn && !winControls) return 44;
    const cluster = findFloatingTopRightCluster(document);
    const r = typeof cluster?.getBoundingClientRect === 'function' ? cluster.getBoundingClientRect() : null;
    if (r && r.width > 0) {
      return Math.max(40, Math.min(260, Math.ceil(r.width) + 8));
    }
    const hasMaximize = Boolean(document.querySelector('[data-testid="toggle-maximize-pane"]'));
    if (winControls) return hasMaximize ? 214 : 182;
    return hasMaximize ? 76 : 44;
  }

  function measureDockInsetTop(split) {
    if (!split) return 0;
    const insetShell =
      typeof split.closest === 'function'
        ? split.closest('.agy-inset-shell') || split.closest('.agy-sheet[data-sheet-inset="true"]')
        : null;
    const winControls =
      (insetShell && typeof insetShell.querySelector === 'function'
        ? insetShell.querySelector('[data-testid="window-controls-reserve"]')
        : null) || document.querySelector('[data-testid="window-controls-reserve"]');
    const cluster = (insetShell && findFloatingTopRightCluster(insetShell)) || findFloatingTopRightCluster(document);
    const clusterCls = String(cluster?.className || '');
    const isFloatingCluster = Boolean(cluster && /\babsolute\b/.test(clusterCls));
    const probeEl = winControls ? (isFloatingCluster ? cluster : winControls) : insetShell && isFloatingCluster ? cluster : null;
    if (!insetShell && !winControls) return 0;

    const splitRect = typeof split.getBoundingClientRect === 'function' ? split.getBoundingClientRect() : null;
    const probeRect = probeEl && typeof probeEl.getBoundingClientRect === 'function' ? probeEl.getBoundingClientRect() : null;
    if (
      splitRect &&
      probeRect &&
      splitRect.width > 0 &&
      splitRect.height > 0 &&
      probeRect.width > 0 &&
      probeRect.height > 0
    ) {
      const overlapsX = probeRect.right > splitRect.left && probeRect.left < splitRect.right;
      const overlapsY = probeRect.bottom > splitRect.top && probeRect.top < splitRect.top + 80;
      if (overlapsX && overlapsY) {
        return Math.max(32, Math.min(72, Math.round(probeRect.bottom - splitRect.top)));
      }
      return 0;
    }
    if (insetShell && (winControls || isFloatingCluster)) {
      return 46;
    }
    return 0;
  }

  function syncDockSplitMetrics(split) {
    if (!split) return { splitW: 0, insetTop: 0, insetChanged: false };
    const splitRect = typeof split.getBoundingClientRect === 'function' ? split.getBoundingClientRect() : null;
    const splitW = splitRect && Number.isFinite(splitRect.width) && splitRect.width > 0 ? Math.floor(splitRect.width) : 0;
    const insetTop = measureDockInsetTop(split);
    const wasInset = split.getAttribute?.('data-ag-cs-dock-inset') === '1';
    const prevInsetVal = split.style?.getPropertyValue?.('--ag-cs-dock-inset-top') || '';
    if (insetTop > 0) {
      if (!wasInset) split.setAttribute('data-ag-cs-dock-inset', '1');
      setStylePropIfChanged(split.style, '--ag-cs-dock-inset-top', `${insetTop}px`);
    } else {
      if (wasInset) split.removeAttribute('data-ag-cs-dock-inset');
      if (prevInsetVal) split.style?.removeProperty?.('--ag-cs-dock-inset-top');
    }
    setStylePropIfChanged(split.style, '--ag-cs-dock-solo-pr', `${measureSoloHeadRightPadding()}px`);
    if (splitW > 0) {
      setStylePropIfChanged(split.style, '--ag-cs-split-w', `${splitW}px`);
    }
    const nextInsetVal = insetTop > 0 ? `${insetTop}px` : '';
    return {
      splitW,
      insetTop,
      insetChanged: wasInset !== (insetTop > 0) || prevInsetVal !== nextInsetVal,
    };
  }

  function findNonStudioTabButton(strip, preferredTabId) {
    if (!strip) return null;
    const spec = RIGHT_PANE_TARGETS.studio;
    let firstMatch = null;
    for (const btn of strip.querySelectorAll('button')) {
      if (btn.getAttribute('data-testid') === 'side-panel-new-tab-button') continue;
      let tabId = btn.getAttribute('data-tab-id') || '';
      let sidecarId = '';
      if (!tabId) {
        try {
          const fk = Object.keys(btn).find((k) => k.startsWith('__reactFiber'));
          let f = fk ? btn[fk] : null;
          for (let i = 0; i < 6 && f; i++, f = f.return) {
            const tab = f?.memoizedProps?.tab;
            if (tab && tab.id) {
              tabId = String(tab.id);
              sidecarId = String(tab.content?.sidecarView?.sidecarId || '');
              break;
            }
          }
        } catch {}
      }
      if (!tabId) continue;
      if (tabId === spec.tabId || tabId.startsWith(`sidecar__${spec.sidecarId}__`) || sidecarId === spec.sidecarId) continue;
      const label = (btn.textContent || '').trim();
      if (!btn.getAttribute('aria-label') && spec.labelRe.test(label)) continue;
      if (preferredTabId && tabId === preferredTabId) return btn;
      if (!firstMatch) firstMatch = btn;
    }
    return firstMatch;
  }

  const boundConvoSyncIframes = new Set();
  const boundThemeSyncIframes = new Set();
  const boundHostFocusIframes = new Map();

  function detachThemeSyncIframe(iframe) {
    if (!iframe) return;
    if (iframe._agCsThemeSyncLoadHandler && typeof iframe.removeEventListener === 'function') {
      try {
        iframe.removeEventListener('load', iframe._agCsThemeSyncLoadHandler);
      } catch {}
    }
    delete iframe._agCsThemeSyncLoadHandler;
    delete iframe._agCsThemeSyncLoadBound;
    delete iframe._agCsPostedThemeSig;
    boundThemeSyncIframes.delete(iframe);
  }

  function detachAllThemeSyncIframes() {
    for (const iframe of Array.from(boundThemeSyncIframes)) {
      detachThemeSyncIframe(iframe);
    }
    boundThemeSyncIframes.clear();
    for (const iframe of boundHostFocusIframes.keys()) detachHostFocusIframe(iframe);
  }

  function detachConvoSyncIframe(iframe) {
    if (!iframe) return;
    if (iframe._agCsConvoSyncLoadHandler && typeof iframe.removeEventListener === 'function') {
      try {
        iframe.removeEventListener('load', iframe._agCsConvoSyncLoadHandler);
      } catch {}
    }
    delete iframe._agCsConvoSyncLoadHandler;
    delete iframe._agCsConvoSyncLoadBound;
    delete iframe._agCsPostedCid;
    delete iframe._agCsPostedState;
    boundConvoSyncIframes.delete(iframe);
  }

  function detachAllConvoSyncIframes() {
    for (const iframe of Array.from(boundConvoSyncIframes)) {
      detachConvoSyncIframe(iframe);
    }
    boundConvoSyncIframes.clear();
  }

  function releaseDockedStudioSlot({ keepHidden = false } = {}) {
    releaseDockWidth();
    if (pinnedDock.iframeEl) {
      syncDockedUpgradePillHost(pinnedDock.iframeEl, false, { force: true });
      detachUpgradeSyncIframe(pinnedDock.iframeEl);
      detachConvoSyncIframe(pinnedDock.iframeEl);
      detachThemeSyncIframe(pinnedDock.iframeEl);
      pinnedDock.iframeEl = null;
    }
    resetDockedUpgradeState();
    if (pinnedDock.slotEl) {
      try {
        pinnedDock.slotEl.removeAttribute('data-ag-cs-docked-slot');
        if (!keepHidden) pinnedDock.slotEl.removeAttribute('data-ag-cs-dock-hidden');
      } catch {}
      pinnedDock.slotEl = null;
    }
    if (!keepHidden && pinnedDock.hiddenSlotEl) {
      try {
        pinnedDock.hiddenSlotEl.removeAttribute('data-ag-cs-dock-hidden');
      } catch {}
      pinnedDock.hiddenSlotEl = null;
      pinnedDock.hiddenIframeEl = null;
    }
    if (pinnedDock.overlayEl) {
      try {
        pinnedDock.overlayEl.style?.removeProperty?.('--ag-cs-dock-slot-left');
        pinnedDock.overlayEl.style?.removeProperty?.('--ag-cs-dock-slot-top');
        pinnedDock.overlayEl.style?.removeProperty?.('--ag-cs-dock-slot-width');
        pinnedDock.overlayEl.style?.removeProperty?.('--ag-cs-dock-slot-height');
      } catch {}
      pinnedDock.overlayEl = null;
    }
  }

  function hideStudioSlotWhileCollapsed(preFound = null) {
    const found = preFound || findLiveStudioSlot();
    releaseDockedStudioSlot({ keepHidden: true });
    if (pinnedDock.hiddenSlotEl && pinnedDock.hiddenSlotEl !== found?.slot) {
      try {
        pinnedDock.hiddenSlotEl.removeAttribute('data-ag-cs-dock-hidden');
      } catch {}
      pinnedDock.hiddenSlotEl = null;
      pinnedDock.hiddenIframeEl = null;
    }
    if (found?.slot) {
      try {
        if (found.slot.getAttribute('data-ag-cs-dock-hidden') !== '1') {
          found.slot.setAttribute('data-ag-cs-dock-hidden', '1');
        }
      } catch {}
      pinnedDock.hiddenSlotEl = found.slot;
      pinnedDock.hiddenIframeEl = found.iframe;
    }
  }

  function stopDockDrag() {
    if (!pinnedDock.dragging) return;
    pinnedDock.dragging = false;
    document.documentElement?.removeAttribute('data-ag-cs-dock-dragging');
    if (pinnedDock.dragMove) {
      window.removeEventListener?.('pointermove', pinnedDock.dragMove, true);
      pinnedDock.dragMove = null;
    }
    if (pinnedDock.dragUp) {
      window.removeEventListener?.('pointerup', pinnedDock.dragUp, true);
      window.removeEventListener?.('pointercancel', pinnedDock.dragUp, true);
      pinnedDock.dragUp = null;
    }
  }

  function stopDockTracking() {
    if (pinnedDock.posRaf) {
      if (typeof requestAnimationFrame === 'function') cancelAnimationFrame?.(pinnedDock.posRaf);
      else clearTimeout(pinnedDock.posRaf);
      pinnedDock.posRaf = 0;
    }
    if (pinnedDock.trackRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pinnedDock.trackRaf);
      pinnedDock.trackRaf = 0;
    }
    pinnedDock.trackUntil = 0;
  }

  function detachDockSplitListeners() {
    clearDockedHiddenAuxTabs();
    if (pinnedDock.resizeObserver) {
      try {
        pinnedDock.resizeObserver.disconnect();
      } catch {}
      pinnedDock.resizeObserver = null;
      pinnedDock.observedOverlay = null;
    }
    if (pinnedDock.splitEl) {
      if (pinnedDock.splitTransitionStart) {
        pinnedDock.splitEl.removeEventListener?.('transitionstart', pinnedDock.splitTransitionStart, true);
      }
      if (pinnedDock.splitTransitionEnd) {
        pinnedDock.splitEl.removeEventListener?.('transitionend', pinnedDock.splitTransitionEnd, true);
      }
      try {
        pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-open');
        pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-solo');
        pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-aux-max');
        pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-chat-mode');
        pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-inset');
        pinnedDock.splitEl.style?.removeProperty?.('--ag-cs-dock-w');
        pinnedDock.splitEl.style?.removeProperty?.('--ag-cs-dock-solo-pr');
        pinnedDock.splitEl.style?.removeProperty?.('--ag-cs-dock-inset-top');
        pinnedDock.splitEl.style?.removeProperty?.('--ag-cs-split-w');
      } catch {}
      pinnedDock.splitEl = null;
    }
    pinnedDock.splitTransitionStart = null;
    pinnedDock.splitTransitionEnd = null;
  }

  function ensureDockToggleListeners() {
    if (!pinnedDock.toggleClickListener && typeof document.addEventListener === 'function') {
      pinnedDock.toggleClickListener = (ev) => {
        if (pinnedDock.internalToggleClick) return;
        const target = ev?.target;
        const toggleBtn = typeof target?.closest === 'function' ? target.closest('[data-testid="toggle-aux-sidebar"]') : null;
        if (toggleBtn) {
          const curAux = document.querySelector('[data-aux-pane-open]');
          const wasOpen = curAux ? curAux.getAttribute('data-aux-pane-open') === 'true' : false;
          pinnedDock.userToggledAuxAt = wasOpen ? 0 : Date.now();
          pinnedDock.auxCloseAttempted = false;
        }
      };
      document.addEventListener('click', pinnedDock.toggleClickListener, true);
    }
    if (!pinnedDock.toggleKeyListener && typeof document.addEventListener === 'function') {
      pinnedDock.toggleKeyListener = (ev) => {
        if ((ev?.ctrlKey || ev?.metaKey) && ev?.shiftKey && String(ev?.key || '').toLowerCase() === 'b') {
          const curAux = document.querySelector('[data-aux-pane-open]');
          const wasOpen = curAux ? curAux.getAttribute('data-aux-pane-open') === 'true' : false;
          pinnedDock.userToggledAuxAt = wasOpen ? 0 : Date.now();
          pinnedDock.auxCloseAttempted = false;
        }
      };
      document.addEventListener('keydown', pinnedDock.toggleKeyListener, true);
    }
  }

  function detachDockToggleListeners() {
    if (pinnedDock.toggleClickListener && typeof document.removeEventListener === 'function') {
      document.removeEventListener('click', pinnedDock.toggleClickListener, true);
      pinnedDock.toggleClickListener = null;
    }
    if (pinnedDock.toggleKeyListener && typeof document.removeEventListener === 'function') {
      document.removeEventListener('keydown', pinnedDock.toggleKeyListener, true);
      pinnedDock.toggleKeyListener = null;
    }
  }

  // React may remove the old iframe and insert its replacement in separate
  // commits. Retain only our shell for that gap; never move or navigate a slot.
  const SLOT_REMOUNT_GRACE_MS = 200;
  let slotGapTimer = 0;
  let slotGapExpired = false;

  function finishSlotGap() {
    if (slotGapTimer) clearTimeout(slotGapTimer);
    slotGapTimer = 0;
    slotGapExpired = false;
  }

  function waitForStudioRemount() {
    if (!pinnedDock.slotEl || slotGapExpired) return false;
    if (!slotGapTimer) {
      slotGapTimer = setTimeout(() => {
        slotGapTimer = 0;
        slotGapExpired = true;
        if (!runtime.destroyed) runtime.scheduleSync();
      }, SLOT_REMOUNT_GRACE_MS);
    }
    return true;
  }

  function teardownPinnedStudioDock() {
    finishSlotGap();
    pendingStudioDockSync = false;
    if (runtime.destroyed || getEffectivePinRightPane() === 'off') {
      pendingPinRightPaneConvoKey = null;
    }
    const shouldNotifyAux = Boolean(
      !runtime.destroyed &&
        pinnedDock.splitEl &&
        pinnedDock.splitEl.getAttribute?.('data-ag-cs-dock-open') === '1' &&
        !pinnedDock.soloMode
    );
    stopDockDrag();
    stopDockTracking();
    clearDockedHiddenAuxTabs();
    releaseDockedStudioSlot();
    detachDockSplitListeners();
    detachDockToggleListeners();
    pinnedDock.soloMode = false;
    pinnedDock.auxMaximized = false;
    pinnedDock.chatModeActive = false;
    pinnedDock.toolbarCollapsed = false;
    pinnedDock.auxCloseAttempted = false;
    pinnedDock.userForcedAuxOpen = false;
    pinnedDock.pendingHostAction = null;
    if (pinnedDock.toolbarBtn) {
      try {
        pinnedDock.toolbarBtn.remove();
      } catch {}
    }
    if (pinnedDock.el) {
      try {
        pinnedDock.el.removeAttribute('data-ag-cs-chat-mode');
        pinnedDock.el.remove();
      } catch {}
    }
    if (shouldNotifyAux) {
      notifyHostAuxReposition();
    }
  }

  function setStylePropIfChanged(styleObj, prop, val) {
    if (!styleObj || typeof styleObj.setProperty !== 'function') return false;
    if (typeof styleObj.getPropertyValue === 'function' && styleObj.getPropertyValue(prop) === val) {
      return false;
    }
    styleObj.setProperty(prop, val);
    return true;
  }

  function extractConversationIdFromUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    try {
      const parsed = new URL(s);
      const q = parsed.searchParams.get('conversationId') || '';
      if (q) return normalizeCascadeId(q) || q.trim();
    } catch {
      const m = s.match(/[?&]conversationId=([^&#]+)/i);
      if (m && m[1]) {
        try {
          const dec = decodeURIComponent(m[1]);
          return normalizeCascadeId(dec) || dec.trim();
        } catch {}
      }
    }
    return '';
  }

  function findAuxMaximizedConversationView() {
    const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"]')).filter(
      (v) => !v.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')
    );
    if (!views.length) return null;
    const overlaidViews = views.filter((v) => {
      if (
        v.getAttribute?.('data-visible') === 'false' ||
        v.getAttribute?.('aria-hidden') === 'true' ||
        v.hidden === true
      ) {
        return false;
      }
      if (v.style?.display === 'none') return false;
      if (typeof getComputedStyle === 'function') {
        try {
          if (getComputedStyle(v)?.display === 'none') return false;
        } catch {}
      }
      const split = v.closest?.('[data-testid="aux-pane-split"]');
      if (!split || !isAuxPaneMaximized(split)) return false;
      const r = typeof split.getBoundingClientRect === 'function' ? split.getBoundingClientRect() : null;
      return !r || (r.width > 0 && r.height > 0);
    });
    if (!overlaidViews.length) return null;
    if (overlaidViews.length === 1) return overlaidViews[0];
    const activeCid = foregroundConversationId();
    if (activeCid) {
      const hit = overlaidViews.find((v) => {
        const cid = normalizeCascadeId(v.getAttribute?.('data-cascade-id')) || String(v.getAttribute?.('data-cascade-id') || '').trim();
        return cid && sameCascadeId(cid, activeCid);
      });
      if (hit) return hit;
    }
    return overlaidViews[0];
  }

  function getDockSurface() {
    const view = findVisibleConversationView() || findAuxMaximizedConversationView();
    return { view, home: view ? null : runtime.findHomeRoot() };
  }
  function resolveStudioIframeTargetOrigin(iframe, slot) {
    const sidecarId = slot?.getAttribute?.('data-sidecar-id') || '';
    if (sidecarId && sidecarId !== 'agy-claude-studio/studio') return null;
    const iframeUrl = iframe?.getAttribute?.('src') || iframe?.src || '';
    const slotUrl = slot?.getAttribute?.('data-sidecar-url') || '';
    const rawUrl = iframeUrl || slotUrl;
    if (!rawUrl) return null;
    try {
      const parsed = new URL(rawUrl);
      if (iframeUrl && slotUrl) {
        const parsedSlot = new URL(slotUrl);
        if (parsed.protocol !== parsedSlot.protocol) return null;
        if (parsed.origin && parsed.origin !== 'null' && parsedSlot.origin && parsedSlot.origin !== 'null' && parsed.origin !== parsedSlot.origin) {
          return null;
        }
        if (parsed.protocol === 'plugin:' && parsed.hostname !== parsedSlot.hostname) {
          return null;
        }
      }
      const isHttp = /^https?:$/i.test(parsed.protocol);
      const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]' || parsed.hostname === '::1';
      const hostMatches = /^agy-claude-studio--studio(?:$|-)/i.test(parsed.hostname || '');
      const pathMatches = /^\/agy-claude-studio--studio(?:\/|$)/i.test(parsed.pathname || '');
      if (isHttp && parsed.origin && parsed.origin !== 'null') {
        if (hostMatches || (isLoopback && (sidecarId === 'agy-claude-studio/studio' || pathMatches))) {
          return parsed.origin;
        }
        return null;
      }
      if (parsed.protocol === 'plugin:' && hostMatches) {
        return '*';
      }
    } catch {}
    return null;
  }

  const HOST_THEME_CSS_VARS = [
    '--background',
    '--foreground',
    '--card',
    '--card-foreground',
    '--card-border',
    '--popover',
    '--popover-foreground',
    '--primary',
    '--primary-foreground',
    '--secondary',
    '--secondary-foreground',
    '--muted',
    '--muted-foreground',
    '--accent',
    '--accent-foreground',
    '--destructive',
    '--destructive-foreground',
    '--border',
    '--input',
    '--ring',
    '--sidebar',
    '--sidebar-foreground',
    '--sidebar-primary',
    '--sidebar-primary-foreground',
    '--sidebar-accent',
    '--sidebar-accent-foreground',
    '--sidebar-border',
    '--sidebar-ring',
    '--sidebar-secondary',
    '--sidebar-muted',
    '--content',
    '--shell',
    '--shell-canvas',
    '--body-background',
    '--link',
    '--error',
    '--warning',
    '--success',
    '--placeholder',
    '--code-foreground',
    '--glass',
    '--glass-border',
    '--glass-shadow',
    '--scrim',
  ];

  function readExplicitHostThemeHint() {
    const html = document.documentElement;
    const body = document.body;
    const b = body?.classList;
    const h = html?.classList;
    if (b?.contains('theme-light') || b?.contains('light-theme') || b?.contains('light')) return 'light';
    if (b?.contains('theme-dark') || b?.contains('dark') || b?.contains('dark-theme')) return 'dark';
    if (h?.contains('theme-light') || h?.contains('light-theme') || h?.contains('light')) return 'light';
    if (h?.contains('theme-dark') || h?.contains('dark') || h?.contains('dark-theme')) return 'dark';
    const bTheme = String(body?.getAttribute?.('data-theme') || '').trim().toLowerCase();
    if (bTheme === 'light' || bTheme === 'dark') return bTheme;
    const hTheme = String(html?.getAttribute?.('data-theme') || '').trim().toLowerCase();
    if (hTheme === 'light' || hTheme === 'dark') return hTheme;
    if (getEffectivePalette() === 'host' && typeof window.getComputedStyle === 'function') {
      try {
        const bodyCs = body ? window.getComputedStyle(body) : null;
        const htmlCs = html ? window.getComputedStyle(html) : null;
        const scheme = String(bodyCs?.colorScheme || htmlCs?.colorScheme || '').trim().toLowerCase();
        if (scheme === 'light' || scheme === 'dark') return scheme;
      } catch {}
    }
    return '';
  }

  function readHostThemeCssVariables() {
    if (runtime.destroyed || getEffectivePalette() !== 'host') return null;
    const html = document.documentElement;
    const body = document.body;
    if (!html) return null;
    let bodyCs = null;
    let htmlCs = null;
    try {
      if (body && typeof window.getComputedStyle === 'function') bodyCs = window.getComputedStyle(body);
    } catch {}
    try {
      if (typeof window.getComputedStyle === 'function') htmlCs = window.getComputedStyle(html);
    } catch {}
    const cssVariables = {};
    let count = 0;
    for (let i = 0; i < HOST_THEME_CSS_VARS.length; i += 1) {
      const name = HOST_THEME_CSS_VARS[i];
      let raw = '';
      try {
        raw = (bodyCs && typeof bodyCs.getPropertyValue === 'function' ? bodyCs.getPropertyValue(name) : '') || '';
      } catch {}
      if (!raw || !String(raw).trim()) {
        try {
          raw = (htmlCs && typeof htmlCs.getPropertyValue === 'function' ? htmlCs.getPropertyValue(name) : '') || '';
        } catch {}
      }
      if (!raw || !String(raw).trim()) {
        try {
          raw = body?.style?.getPropertyValue?.(name) || html?.style?.getPropertyValue?.(name) || '';
        } catch {}
      }
      const val = String(raw || '').trim();
      if (val && val.length <= 256) {
        cssVariables[name] = val;
        count += 1;
      }
    }
    return { cssVariables, count };
  }

  function shouldBridgeHostTheme() {
    if (runtime.destroyed) return false;
    return getEffectivePalette() === 'host' || runtime.cfg?.paletteFollowSystem === true;
  }

  function buildHostThemeBridgeSnapshot() {
    if (!shouldBridgeHostTheme()) return null;
    const resolvedPalette = getEffectivePalette();
    if (resolvedPalette !== 'host') {
      const hostTheme = readExplicitHostThemeHint() || (resolvedPalette.endsWith('-dark') ? 'dark' : 'light');
      return {
        hostTheme,
        cssVariables: undefined,
        sig: `hint|${hostTheme}`,
      };
    }
    const collected = readHostThemeCssVariables();
    if (!collected) return null;
    const hostTheme = readExplicitHostThemeHint();
    if (collected.count === 0 && !hostTheme) return null;
    const sig = `${hostTheme}|${JSON.stringify(collected.cssVariables)}`;
    return {
      hostTheme,
      cssVariables: collected.cssVariables,
      sig,
    };
  }

  function findAllStudioSidecarIframes() {
    const out = [];
    const seen = new Set();
    if (pinnedDock.iframeEl && pinnedDock.iframeEl.isConnected) {
      seen.add(pinnedDock.iframeEl);
      out.push(pinnedDock.iframeEl);
    }
    if (typeof document.querySelectorAll === 'function') {
      const nodes = document.querySelectorAll('iframe[src*="agy-claude-studio--studio"]');
      for (let i = 0; i < nodes.length; i += 1) {
        const iframe = nodes[i];
        if (!iframe || seen.has(iframe)) continue;
        seen.add(iframe);
        out.push(iframe);
      }
    }
    return out;
  }

  function syncStudioIframeHostTheme(iframe, { force = false, snapshot = null } = {}) {
    if (!shouldBridgeHostTheme() || !iframe) return false;
    try {
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      if (!slot) return false;
      if (slot.hasAttribute?.('data-sidecar-id') && slot.getAttribute('data-sidecar-id') !== 'agy-claude-studio/studio') {
        return false;
      }
      const targetOrigin = resolveStudioIframeTargetOrigin(iframe, slot);
      if (!targetOrigin) return false;
      const win = iframe.contentWindow;
      if (!win || typeof win.postMessage !== 'function') return false;
      if (!iframe._agCsThemeSyncLoadBound && typeof iframe.addEventListener === 'function') {
        const onLoad = () => {
          if (runtime.destroyed || !iframe.isConnected) return;
          iframe._agCsPostedThemeSig = '';
          syncStudioIframeHostTheme(iframe, { force: true });
        };
        iframe._agCsThemeSyncLoadBound = true;
        iframe._agCsThemeSyncLoadHandler = onLoad;
        boundThemeSyncIframes.add(iframe);
        iframe.addEventListener('load', onLoad);
      }
      const snap = snapshot || buildHostThemeBridgeSnapshot();
      if (!snap) return false;
      if (!force && iframe._agCsPostedThemeSig === snap.sig) return false;
      iframe._agCsPostedThemeSig = snap.sig;
      const payload = {
        type: 'ag-cs:host-theme',
        hostTheme: snap.hostTheme,
      };
      if (snap.cssVariables) payload.cssVariables = snap.cssVariables;
      win.postMessage(payload, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function syncAllStudioIframesHostTheme({ force = false } = {}) {
    if (runtime.destroyed) return 0;
    for (const iframe of Array.from(boundThemeSyncIframes)) {
      if (!iframe || !iframe.isConnected) detachThemeSyncIframe(iframe);
    }
    const iframes = findAllStudioSidecarIframes();
    for (const iframe of boundHostFocusIframes.keys()) {
      if (!iframe.isConnected) detachHostFocusIframe(iframe);
    }
    for (const iframe of iframes) bindHostFocusIframe(iframe);
    if (!shouldBridgeHostTheme()) {
      for (let i = 0; i < iframes.length; i += 1) {
        if (iframes[i]?._agCsPostedThemeSig) iframes[i]._agCsPostedThemeSig = '';
      }
      for (const iframe of boundThemeSyncIframes) {
        if (iframe?._agCsPostedThemeSig) iframe._agCsPostedThemeSig = '';
      }
      return 0;
    }
    if (iframes.length === 0) return 0;
    const snap = buildHostThemeBridgeSnapshot();
    if (!snap) return 0;
    let sent = 0;
    for (let i = 0; i < iframes.length; i += 1) {
      if (syncStudioIframeHostTheme(iframes[i], { force, snapshot: snap })) sent += 1;
    }
    return sent;
  }

  const hostThemeObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          if (runtime.destroyed) return;
          scheduleHostThemeSync();
        })
      : null;
  let hostThemeRootObserved = false;
  let hostThemeBodyObserved = false;
  let hostThemeSyncQueued = false;
  let hostThemeSyncHandle = 0;
  let hostThemeSyncIsRaf = false;

  function cancelScheduledHostThemeSync() {
    if (hostThemeSyncHandle) {
      if (hostThemeSyncIsRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(hostThemeSyncHandle);
      } else {
        clearTimeout(hostThemeSyncHandle);
      }
      hostThemeSyncHandle = 0;
    }
    hostThemeSyncIsRaf = false;
    hostThemeSyncQueued = false;
  }

  function runHostThemeSyncFromObserver() {
    if (runtime.destroyed) return;
    const html = document.documentElement;
    const nextHostTheme = detectHostTheme();
    const nextPalette = getEffectivePalette();
    const nextOfficialLocale =
      typeof runtime.detectOfficialHostLocale === 'function' ? runtime.detectOfficialHostLocale() : '';
    const currentYield = html?.getAttribute?.('data-ag-cs-i18n-yield') || '';
    const lastTrackedOfficial =
      typeof runtime.getLastOfficialHostLocale === 'function'
        ? runtime.getLastOfficialHostLocale()
        : currentYield;
    const translatorOfficial = runtime.domTranslator?.officialHostLocale || '';
    if (html && (
      html.getAttribute('data-ag-cs-host-theme') !== nextHostTheme ||
      html.getAttribute('data-ag-cs-palette') !== nextPalette ||
      currentYield !== nextOfficialLocale ||
      lastTrackedOfficial !== nextOfficialLocale ||
      (Boolean(runtime.domTranslator) && nextOfficialLocale !== translatorOfficial)
    )) {
      applyRootAttrs();
      return;
    }
    if (shouldBridgeHostTheme()) {
      syncAllStudioIframesHostTheme();
    }
  }

  function scheduleHostThemeSync() {
    if (runtime.destroyed || hostThemeSyncQueued) return;
    hostThemeSyncQueued = true;
    if (!document.hidden && typeof requestAnimationFrame === 'function') {
      hostThemeSyncIsRaf = true;
      hostThemeSyncHandle = requestAnimationFrame(() => {
        hostThemeSyncHandle = 0;
        hostThemeSyncIsRaf = false;
        hostThemeSyncQueued = false;
        runHostThemeSyncFromObserver();
      });
    } else {
      hostThemeSyncIsRaf = false;
      hostThemeSyncHandle = setTimeout(() => {
        hostThemeSyncHandle = 0;
        hostThemeSyncQueued = false;
        runHostThemeSyncFromObserver();
      }, 0);
    }
  }

  function ensureHostThemeBodyObserved() {
    if (runtime.destroyed || !hostThemeObserver || !hostThemeRootObserved || hostThemeBodyObserved || !document.body) return;
    try {
      hostThemeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-theme'],
      });
      hostThemeBodyObserved = true;
    } catch {}
  }

  function ensureHostThemeObserver() {
    if (runtime.destroyed || !hostThemeObserver || hostThemeRootObserved || !document.documentElement) return;
    try {
      hostThemeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-theme', 'lang'],
      });
      hostThemeRootObserved = true;
      ensureHostThemeBodyObserved();
    } catch {
      hostThemeRootObserved = false;
      hostThemeBodyObserved = false;
    }
  }

  function teardownHostThemeObserver() {
    cancelScheduledHostThemeSync();
    if (hostThemeObserver) {
      try {
        hostThemeObserver.disconnect();
      } catch {}
    }
    hostThemeRootObserved = false;
    hostThemeBodyObserved = false;
  }

  function postStudioIframeHostFocus(iframe, focused) {
    if (runtime.destroyed || !iframe) return false;
    try {
      const slot = iframe.closest?.('[data-testid="sidecar-iframe-slot"]');
      if (!slot || (slot.hasAttribute?.('data-sidecar-id') && slot.getAttribute('data-sidecar-id') !== 'agy-claude-studio/studio')) return false;
      const targetOrigin = resolveStudioIframeTargetOrigin(iframe, slot);
      const win = iframe.contentWindow;
      if (!targetOrigin || !win || typeof win.postMessage !== 'function') return false;
      win.postMessage({ type: 'ag-cs:host-focus', focused: Boolean(focused) }, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function bindHostFocusIframe(iframe) {
    if (!iframe?.isConnected || boundHostFocusIframes.has(iframe) || typeof iframe.addEventListener !== 'function') return;
    const onLoad = () => {
      if (runtime.destroyed || !iframe.isConnected) return;
      postStudioIframeHostFocus(iframe, document.hasFocus?.() !== false);
    };
    iframe.addEventListener('load', onLoad);
    boundHostFocusIframes.set(iframe, onLoad);
    onLoad(); // Also initialize frames that had already loaded before discovery.
  }

  function detachHostFocusIframe(iframe) {
    try { iframe.removeEventListener?.('load', boundHostFocusIframes.get(iframe)); } catch {}
    boundHostFocusIframes.delete(iframe);
  }

  function syncAllStudioIframesHostFocus(focused) {
    if (runtime.destroyed) return 0;
    let posted = 0;
    for (const iframe of findAllStudioSidecarIframes()) {
      if (postStudioIframeHostFocus(iframe, focused)) posted += 1;
    }
    return posted;
  }

  let lastActivityHintRunning = null;
  let lastActivityHintAt = 0;
  let lastDomRunningHint = null;

  function postStudioIframeActivityHint(iframe, hint) {
    if (runtime.destroyed || !iframe) return false;
    try {
      const slot = iframe.closest?.('[data-testid="sidecar-iframe-slot"]');
      if (!slot || (slot.hasAttribute?.('data-sidecar-id') && slot.getAttribute('data-sidecar-id') !== 'agy-claude-studio/studio')) return false;
      const targetOrigin = resolveStudioIframeTargetOrigin(iframe, slot);
      const win = iframe.contentWindow;
      if (!targetOrigin || !win || typeof win.postMessage !== 'function') return false;
      win.postMessage({
        type: 'ag-cs:activity-hint',
        running: Boolean(hint?.running),
        reason: String(hint?.reason || ''),
      }, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function notifyStudioIframesActivityHint(hint) {
    if (runtime.destroyed) return 0;
    const running = Boolean(hint?.running);
    const now = Date.now();
    if (lastActivityHintRunning === running && now - lastActivityHintAt < 800) return 0;
    const iframes = findAllStudioSidecarIframes();
    if (!iframes.length) return 0;
    let posted = 0;
    for (const iframe of iframes) {
      if (postStudioIframeActivityHint(iframe, hint)) posted += 1;
    }
    if (posted > 0) {
      lastActivityHintRunning = running;
      lastActivityHintAt = now;
    }
    return posted;
  }

  function syncStudioActivityDomHint() {
    if (runtime.destroyed) return;
    if (!findAllStudioSidecarIframes().length) return;
    let domRunning = false;
    const views = document.querySelectorAll?.('[data-testid="conversation-view"]');
    if (views && views.length) {
      for (let v = 0; v < views.length && !domRunning; v += 1) {
        const view = views[v];
        if (!view || !view.isConnected) continue;
        if (typeof isElementVisibleForDock === 'function' && !isElementVisibleForDock(view)) continue;
        const nodes = view.querySelectorAll?.(
          '[data-testid="agent-loading"], [data-testid="stop-button"], [data-testid="input-cancel-button"]'
        );
        if (!nodes || !nodes.length) continue;
        for (let i = 0; i < nodes.length; i += 1) {
          const el = nodes[i];
          if (!el || el.disabled || el.getAttribute?.('aria-disabled') === 'true') continue;
          domRunning = true;
          break;
        }
      }
    }
    if (lastDomRunningHint === null) {
      lastDomRunningHint = domRunning;
      return;
    }
    if (domRunning !== lastDomRunningHint) {
      lastDomRunningHint = domRunning;
      notifyStudioIframesActivityHint({ running: domRunning, reason: 'dom' });
    }
  }

  function resetDockedUpgradeState() {
    pinnedDock.upgradeState = { visible: false, text: '', title: '', disabled: false };
    if (pinnedDock.upgradeBtn) {
      pinnedDock.upgradeBtn.hidden = true;
      pinnedDock.upgradeBtn.textContent = '';
      pinnedDock.upgradeBtn.title = '';
      pinnedDock.upgradeBtn.disabled = false;
    }
  }

  function detachUpgradeSyncIframe(iframe) {
    if (!iframe) return;
    if (iframe._agCsUpgradeLoadHandler && typeof iframe.removeEventListener === 'function') {
      try { iframe.removeEventListener('load', iframe._agCsUpgradeLoadHandler); } catch {}
    }
    iframe._agCsUpgradeLoadHandler = null;
    iframe._agCsUpgradePillHosted = null;
  }

  function applyDockedUpgradePillState() {
    const btn = pinnedDock.upgradeBtn;
    if (!btn) return;
    const st = pinnedDock.upgradeState || {};
    const canShow = Boolean(
      st.visible &&
      st.text &&
      pinnedDock.el &&
      pinnedDock.el.isConnected &&
      pinnedDock.iframeEl &&
      pinnedDock.iframeEl.isConnected
    );
    btn.hidden = !canShow;
    if (canShow) {
      btn.textContent = st.text;
      btn.title = st.title || st.text;
      btn.disabled = Boolean(st.disabled);
    }
  }

  function syncDockedUpgradePillHost(iframe, hosted, { force = false } = {}) {
    if (!iframe) return false;
    const nextHosted = Boolean(hosted);
    if (!force && iframe._agCsUpgradePillHosted === nextHosted) return true;
    try {
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      const targetOrigin = slot ? resolveStudioIframeTargetOrigin(iframe, slot) : null;
      const win = iframe.contentWindow;
      if (!targetOrigin || !win || typeof win.postMessage !== 'function') return false;
      if (nextHosted && !iframe._agCsUpgradeLoadHandler && typeof iframe.addEventListener === 'function') {
        const onLoad = () => {
          if (runtime.destroyed || !iframe.isConnected || pinnedDock.iframeEl !== iframe) return;
          resetDockedUpgradeState();
          iframe._agCsUpgradePillHosted = null;
          syncDockedUpgradePillHost(iframe, true, { force: true });
        };
        iframe._agCsUpgradeLoadHandler = onLoad;
        iframe.addEventListener('load', onLoad);
      }
      iframe._agCsUpgradePillHosted = nextHosted;
      win.postMessage({ type: 'ag-cs:upgrade-pill-hosted', hosted: nextHosted }, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function triggerDockedUpgradeModal() {
    const iframe = pinnedDock.iframeEl;
    if (!iframe || !iframe.isConnected) return;
    if (pinnedDock.collapsed) setPinnedDockCollapsed(false);
    try {
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      const targetOrigin = slot ? resolveStudioIframeTargetOrigin(iframe, slot) : null;
      const win = iframe.contentWindow;
      if (!targetOrigin || !win || typeof win.postMessage !== 'function') return;
      win.postMessage({ type: 'ag-cs:open-upgrade-modal' }, targetOrigin);
    } catch {}
  }

  function onWindowHostThemeMessage(ev) {
    if (runtime.destroyed || !ev || !ev.data || typeof ev.data !== 'object') return;
    const msgType = ev.data.type;
    if (msgType !== 'ag-cs:request-host-theme' && msgType !== 'ag-cs:upgrade-pill') return;
    if (!ev.source || ev.source === window) return;
    const iframes = findAllStudioSidecarIframes();
    for (let i = 0; i < iframes.length; i += 1) {
      const iframe = iframes[i];
      if (!iframe || iframe.contentWindow !== ev.source) continue;
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      const targetOrigin = slot ? resolveStudioIframeTargetOrigin(iframe, slot) : null;
      if (!targetOrigin) return;
      if (targetOrigin !== '*' && ev.origin && ev.origin !== 'null' && ev.origin !== targetOrigin) return;
      if (msgType === 'ag-cs:request-host-theme') {
        if (shouldBridgeHostTheme()) syncStudioIframeHostTheme(iframe, { force: true });
        return;
      }
      // ag-cs:upgrade-pill
      const isHosted = Boolean(
        pinnedDock.el &&
        pinnedDock.el.isConnected &&
        pinnedDock.iframeEl === iframe
      );
      if (isHosted) {
        const rawText = typeof ev.data.text === 'string' ? ev.data.text.trim().slice(0, 40) : '';
        const rawTitle = typeof ev.data.title === 'string' ? ev.data.title.trim().slice(0, 120) : '';
        pinnedDock.upgradeState = {
          visible: Boolean(ev.data.visible && rawText),
          text: rawText,
          title: rawTitle || rawText,
          disabled: Boolean(ev.data.disabled),
        };
        applyDockedUpgradePillState();
      }
      syncDockedUpgradePillHost(iframe, isHosted, { force: true });
      return;
    }
  }

  function syncDockedIframeConversation(iframe, activeCid) {
    if (!iframe) return;
    try {
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      if (!slot) return;
      if (slot.hasAttribute?.('data-sidecar-id') && slot.getAttribute('data-sidecar-id') !== 'agy-claude-studio/studio') {
        return;
      }
      const targetOrigin = resolveStudioIframeTargetOrigin(iframe, slot);
      if (!targetOrigin) return;
      const win = iframe.contentWindow;
      if (!win || typeof win.postMessage !== 'function') return;
      bindHostFocusIframe(iframe);
      if (!iframe._agCsConvoSyncLoadBound && typeof iframe.addEventListener === 'function') {
        const onLoad = () => {
          if (runtime.destroyed || !iframe.isConnected || pinnedDock.iframeEl !== iframe) return;
          iframe._agCsPostedCid = '';
          iframe._agCsPostedState = '';
          const liveCid = foregroundConversationId();
          syncDockedIframeConversation(iframe, liveCid);
        };
        iframe._agCsConvoSyncLoadBound = true;
        iframe._agCsConvoSyncLoadHandler = onLoad;
        boundConvoSyncIframes.add(iframe);
        iframe.addEventListener('load', onLoad);
      }
      if (activeCid == null) return; // Incomplete host transition: keep the last binding.
      const nextCid = activeCid ? (normalizeCascadeId(activeCid) || String(activeCid).trim()) : '';
      const stateKey = nextCid ? `cid:${nextCid}` : 'unbound';
      if (iframe._agCsPostedState === stateKey) return;
      iframe._agCsPostedState = stateKey;
      iframe._agCsPostedCid = nextCid;
      const payload = nextCid
        ? { type: 'ag-cs:active-conversation', conversationId: nextCid }
        : { type: 'ag-cs:active-conversation', conversationId: '', unbound: true };
      win.postMessage(payload, targetOrigin);
    } catch {}
  }

  function findLiveStudioSlot(surface = getDockSurface()) {
    const { view, home } = surface;
    if (!view && !home) return null;
    // A loopback Studio URL need not contain the slug when the host identifies the slot.
    const iframes = document.querySelectorAll(
      'iframe[src*="agy-claude-studio--studio"], [data-testid="sidecar-iframe-slot"] > iframe'
    );
    if (!iframes.length) return null;
    const homeSheet = home?.closest?.('.agy-sheet');
    const candidates = [];
    for (const iframe of iframes) {
      const slot = typeof iframe.closest === 'function' ? iframe.closest('[data-testid="sidecar-iframe-slot"]') : null;
      const overlay = slot?.parentElement || null;
      if (!slot || !overlay || overlay.getAttribute?.('data-testid') === 'sidecar-iframe-slot') continue;
      const url = iframe.getAttribute?.('src') || iframe.src;
      if (!url || !resolveStudioIframeTargetOrigin(iframe, slot)) continue;
      const frameCid = extractConversationIdFromUrl(url);
      const owner = extractConversationIdFromUrl(slot.getAttribute?.('data-sidecar-url'));
      if (owner && frameCid && !sameCascadeId(frameCid, owner)) continue;
      const slotCid = frameCid || owner;
      if (home) {
        const sheet = slot.closest?.('.agy-sheet');
        if (sheet && sheet !== homeSheet) continue;
      }
      const isVisible = slot.getAttribute?.('data-visible') === 'true';
      candidates.push({ iframe, slot, overlay, slotCid, isVisible });
    }
    if (!candidates.length) return null;
    if (home) {
      // Never guess the last cached session on Home. The host-selected slot, a unique
      // sessionless slot, or the slot already owned by this dock can be explicitly unbound.
      const visible = candidates.filter((c) => c.isVisible);
      const unbound = candidates.filter((c) => !c.slotCid);
      const eligible = visible.length ? visible : unbound.length ? unbound :
        candidates.filter((c) => (c.slot === pinnedDock.slotEl && c.iframe === pinnedDock.iframeEl) ||
          (c.slot === pinnedDock.hiddenSlotEl && c.iframe === pinnedDock.hiddenIframeEl));
      return eligible.length === 1 ? { ...eligible[0], activeCid: '', matched: false } : null;
    }
    const activeCid = foregroundConversationId();
    const current = candidates.find((c) => c.iframe === pinnedDock.iframeEl);
    let chosen = null;
    let matched = false;
    if (activeCid) {
      const exact = candidates.filter((c) => c.slotCid && sameCascadeId(c.slotCid, activeCid));
      if (exact.length > 0) {
        chosen = exact.find((c) => c === current) || exact.find((c) => c.isVisible) || exact[exact.length - 1];
        matched = true;
      }
    }
    if (!chosen) {
      // Rebind the existing document instead of swapping in a different cached
      // frame just because the host toggled data-visible or reordered its slots.
      chosen = current ||
        candidates.find((c) => c.isVisible) ||
        candidates.find((c) => !c.slotCid) ||
        candidates[candidates.length - 1];
    }
    return { ...chosen, activeCid, matched };
  }

  function getStudioCommandFrame() {
    const found = findLiveStudioSlot();
    if (!found) return null;
    const isDockedLive = Boolean(
      getEffectivePinRightPane() === 'studio' &&
      pinnedDock.el?.isConnected &&
      !pinnedDock.collapsed &&
      found.slot === pinnedDock.slotEl &&
      found.iframe === pinnedDock.iframeEl &&
      found.slot.getAttribute?.('data-ag-cs-docked-slot') === '1'
    );
    if (found.slotCid && !found.matched && !found.isVisible && !isDockedLive) return null;
    const { iframe: frame, slot } = found;
    const src = frame.getAttribute('src');
    const origin = dockWidthTargetOrigin(src, slot.getAttribute('data-sidecar-url'), slot.getAttribute('data-sidecar-id'));
    if (!origin || !frame.isConnected || !frame.contentWindow) return null;
    return { frame, slot, src, origin, win: frame.contentWindow };
  }

  function isAuxPaneMaximized(split) {
    if (!split) return false;
    const trans = split.getAttribute?.('data-split-transition') || '';
    if (trans === 'maximizing' || trans === 'restoring') return true;
    const children = Array.from(split.children || []);
    for (const ch of children) {
      if (ch && ch.getAttribute?.('data-split-overlaid') === 'true') return true;
    }
    return false;
  }

  function notifyHostAuxReposition() {
    if (runtime.destroyed || pinnedDock.dispatchingHostResize) return;
    if (typeof window.dispatchEvent !== 'function') return;
    pinnedDock.dispatchingHostResize = true;
    try {
      const ev = typeof Event === 'function' ? new Event('resize') : { type: 'resize' };
      window.dispatchEvent(ev);
    } catch {} finally {
      pinnedDock.dispatchingHostResize = false;
    }
  }

  function syncPinnedStudioDockPosition(preFound = null) {
    if (runtime.destroyed || !pinnedDock.el || !pinnedDock.el.isConnected) return;
    const { splitW } = syncDockSplitMetrics(pinnedDock.splitEl);
    if (tooNarrowForDock(splitW, pinnedDock.soloMode)) {
      teardownPinnedStudioDock(); // A split can shrink without a window resize.
      return;
    }
    if (pinnedDock.collapsed) {
      hideStudioSlotWhileCollapsed(preFound);
      return;
    }
    const found = preFound || findLiveStudioSlot();
    if (widthBinding && (!found || !bindingMatches(found.iframe, found.slot))) releaseDockWidth();
    // This also re-clamps on ResizeObserver-only split changes, without writing
    // the user's persistent drag preference or relying on a window resize.
    const nextWidth = renderedDockWidth(splitW);
    if (setStylePropIfChanged(pinnedDock.splitEl?.style, '--ag-cs-dock-w', nextWidth + 'px')) {
      invalidateEffortCutCache();
      if (!pinnedDock.soloMode) notifyHostAuxReposition();
    }
    if (!found) {
      if (waitForStudioRemount()) return;
      releaseDockedStudioSlot();
      return;
    }
    finishSlotGap();
    if (pinnedDock.slotEl && (pinnedDock.slotEl !== found.slot || pinnedDock.overlayEl !== found.overlay)) {
      releaseDockedStudioSlot();
    }
    const iframeChanged = pinnedDock.iframeEl !== found.iframe;
    if (pinnedDock.iframeEl && iframeChanged) {
      syncDockedUpgradePillHost(pinnedDock.iframeEl, false, { force: true });
      detachUpgradeSyncIframe(pinnedDock.iframeEl);
      detachConvoSyncIframe(pinnedDock.iframeEl);
      resetDockedUpgradeState();
    }
    if (pinnedDock.hiddenSlotEl && pinnedDock.hiddenSlotEl !== found.slot) {
      try {
        pinnedDock.hiddenSlotEl.removeAttribute('data-ag-cs-dock-hidden');
      } catch {}
      pinnedDock.hiddenSlotEl = null;
      pinnedDock.hiddenIframeEl = null;
    }
    const bodyRect = typeof pinnedDock.bodyEl?.getBoundingClientRect === 'function'
      ? pinnedDock.bodyEl.getBoundingClientRect()
      : null;
    const overlayRect = typeof found.overlay.getBoundingClientRect === 'function'
      ? found.overlay.getBoundingClientRect()
      : null;
    if (!bodyRect || !overlayRect || bodyRect.width < 40 || bodyRect.height < 40) {
      releaseDockedStudioSlot();
      return;
    }
    const borderLeft = Number(pinnedDock.bodyEl?.clientLeft || 0);
    const borderTop = Number(pinnedDock.bodyEl?.clientTop || 0);
    const innerWidth = Number(pinnedDock.bodyEl?.clientWidth || 0);
    const innerHeight = Number(pinnedDock.bodyEl?.clientHeight || 0);
    const left = Math.round(bodyRect.left - overlayRect.left + (Number.isFinite(borderLeft) ? borderLeft : 0));
    const top = Math.round(bodyRect.top - overlayRect.top + (Number.isFinite(borderTop) ? borderTop : 0));
    const width = Math.round(innerWidth >= 40 ? innerWidth : bodyRect.width);
    const height = Math.round(innerHeight >= 40 ? innerHeight : bodyRect.height);
    if (found.overlay.style?.setProperty) {
      setStylePropIfChanged(found.overlay.style, '--ag-cs-dock-slot-left', `${left}px`);
      setStylePropIfChanged(found.overlay.style, '--ag-cs-dock-slot-top', `${top}px`);
      setStylePropIfChanged(found.overlay.style, '--ag-cs-dock-slot-width', `${width}px`);
      setStylePropIfChanged(found.overlay.style, '--ag-cs-dock-slot-height', `${height}px`);
    }
    if (found.slot.hasAttribute('data-ag-cs-dock-hidden')) {
      found.slot.removeAttribute('data-ag-cs-dock-hidden');
    }
    pinnedDock.hiddenSlotEl = null;
    pinnedDock.hiddenIframeEl = null;
    if (found.slot.getAttribute('data-ag-cs-docked-slot') !== '1') {
      found.slot.setAttribute('data-ag-cs-docked-slot', '1');
    }
    pinnedDock.slotEl = found.slot;
    pinnedDock.iframeEl = found.iframe;
    pinnedDock.overlayEl = found.overlay;
    bindDockWidth(found.iframe, found.slot);
    syncDockedIframeConversation(found.iframe, found.activeCid);
    syncStudioIframeHostTheme(found.iframe);
    syncDockedUpgradePillHost(found.iframe, true, { force: iframeChanged });
    applyDockedUpgradePillState();
  }

  function scheduleDockPositionSync() {
    if (runtime.destroyed || pinnedDock.posRaf) return;
    const sync = () => {
      pinnedDock.posRaf = 0;
      syncPinnedStudioDockPosition();
    };
    pinnedDock.posRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(sync) : setTimeout(sync, 16);
  }

  function trackDockTransition(durationMs = 620) {
    if (runtime.destroyed || typeof requestAnimationFrame !== 'function') {
      syncPinnedStudioDockPosition();
      if (!pinnedDock.soloMode) notifyHostAuxReposition();
      return;
    }
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    pinnedDock.trackUntil = Math.max(pinnedDock.trackUntil, now + durationMs);
    if (pinnedDock.trackRaf) return;
    const tick = () => {
      pinnedDock.trackRaf = 0;
      if (runtime.destroyed || !pinnedDock.el || !pinnedDock.el.isConnected) return;
      syncPinnedStudioDockPosition();
      const t = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
      if (t < pinnedDock.trackUntil) {
        pinnedDock.trackRaf = requestAnimationFrame(tick);
      } else if (!pinnedDock.soloMode) {
        // Dispatch a single resize notification after the split transition settles (never 60fps during PDF/aux rendering).
        notifyHostAuxReposition();
      }
    };
    pinnedDock.trackRaf = requestAnimationFrame(tick);
  }

  function ensureDockToolbarButton() {
    if (pinnedDock.toolbarBtn) return pinnedDock.toolbarBtn;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-dock-toolbar-btn';
    btn.setAttribute('data-ag-no-i18n', '1');
    btn.setAttribute('data-testid', 'ag-cs-dock-expand-btn');
    btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5 14.35 9.65 21.5 12l-7.15 2.35L12 21.5l-2.35-7.15L2.5 12l7.15-2.35Z"/></svg>';
    const copy = getDockCopy(getLang());
    btn.setAttribute('title', copy.expandTitle);
    btn.setAttribute('aria-label', copy.expandTitle);
    btn.addEventListener?.('click', (ev) => {
      ev.stopPropagation?.();
      setPinnedDockCollapsed(false);
    });
    pinnedDock.toolbarBtn = btn;
    return btn;
  }

  function findDockTitlebarToolbar(split) {
    if (!split) return null;
    const root = split.firstElementChild && !split.firstElementChild.classList?.contains?.('ag-cs-pinned-dock')
      ? split.firstElementChild
      : split;
    const list = typeof root.querySelectorAll === 'function'
      ? Array.from(root.querySelectorAll('[data-testid="pane-titlebar-toolbar"]'))
      : [];
    if (!list.length) return null;
    for (const tb of list) {
      const r = typeof tb.getBoundingClientRect === 'function' ? tb.getBoundingClientRect() : null;
      if (!r || (r.width > 0 && r.height > 0)) return tb;
    }
    return list[0];
  }

  function syncDockToolbarButton(split) {
    const studioPinnedInToolbar =
      isToolbarPluginPinned(RIGHT_PANE_TARGETS.studio.sidecarId) &&
      isToolbarPluginVisibleInHost(RIGHT_PANE_TARGETS.studio.sidecarId);
    if (!split || !pinnedDock.collapsed || pinnedDock.auxMaximized) {
      if (pinnedDock.toolbarBtn && pinnedDock.toolbarBtn.parentElement) {
        try {
          pinnedDock.toolbarBtn.remove();
        } catch {}
      }
      return false;
    }
    const toolbar = findDockTitlebarToolbar(split);
    if (!toolbar) {
      if (pinnedDock.toolbarBtn && pinnedDock.toolbarBtn.parentElement) {
        try {
          pinnedDock.toolbarBtn.remove();
        } catch {}
      }
      return false;
    }
    if (studioPinnedInToolbar) {
      if (pinnedDock.toolbarBtn && pinnedDock.toolbarBtn.parentElement) {
        try {
          pinnedDock.toolbarBtn.remove();
        } catch {}
      }
      return true;
    }
    const btn = ensureDockToolbarButton();
    const kids = Array.from(toolbar.children || []).filter((ch) => ch !== btn);
    let refNode = null;
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      const ch = kids[i];
      if (!ch.classList?.contains?.('wm-capsule-host') && !ch.classList?.contains?.('ag-cs-toolbar-pin-group')) {
        refNode = ch;
        break;
      }
    }
    if (refNode && typeof toolbar.insertBefore === 'function') {
      if (btn.parentElement !== toolbar || btn.nextElementSibling !== refNode) {
        toolbar.insertBefore(btn, refNode);
      }
    } else if (btn.parentElement !== toolbar) {
      toolbar.appendChild(btn);
    }
    return true;
  }

  // ── Titlebar Pinned Plugins (Pin from "⋮ → Plugins" submenu) ──────────────
  const TOOLBAR_PLUGIN_ICONS_KEY = 'agCsToolbarPluginIconsV1';
  const TOOLBAR_SIDECAR_ID_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+$/;
  const TOOLBAR_PIN_SVG =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4h8"/><path d="M9.5 4v6L6.5 13.5V15h11v-1.5L14.5 10V4"/><path d="M12 15v6"/></svg>';
  const TOOLBAR_STUDIO_SPARK_SVG =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="color:var(--ag-cs-accent,var(--primary,#d97757))"><path d="M12 2.5 14.35 9.65 21.5 12l-7.15 2.35L12 21.5l-2.35-7.15L2.5 12l7.15-2.35Z"/></svg>';
  const TOOLBAR_FALLBACK_PLUGIN_SVG =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 3.5a2.5 2.5 0 0 1 2.5 2.5v1.5h1.5a2 2 0 0 1 2 2v3h-1.5a2.5 2.5 0 0 0 0 5H20.5v1a2 2 0 0 1-2 2h-3v-1.5a2.5 2.5 0 0 0-5 0V20.5H5.5a2 2 0 0 1-2-2v-3H5a2.5 2.5 0 0 0 0-5H3.5v-1a2 2 0 0 1 2-2H12V6a2.5 2.5 0 0 1 2.5-2.5Z"/></svg>';

  const toolbarPluginIcons = new Map();
  const toolbarPluginMeta = new Map();
  let toolbarPinGroupEl = null;
  const HOST_SIDECAR_CACHE_TTL_MS = 1000;
  let hostSidecarPluginsCache = {
    at: 0,
    map: new Map(),
    disabledIds: new Set(),
    discovered: false,
    sawExtensibility: false,
    resolveSidecarLink: null,
  };

  function invalidateHostSidecarPluginsCache() {
    hostSidecarPluginsCache.at = 0;
  }

  function isLikelyHostPluginsContext(val) {
    if (!val || typeof val !== 'object' || !Array.isArray(val.plugins)) return false;
    // Never treat an in-flight empty loading state as an authoritative empty plugin list.
    if (
      val.plugins.length === 0 &&
      (val.pluginsLoading === true || val.isLoadingPlugins === true || val.loading === true)
    ) {
      return false;
    }
    const keys = Object.keys(val);
    return keys.some((k) =>
      /^(?:sidecars|reloadPlugins|refreshPlugins|installPlugin|uninstallPlugin|togglePlugin|enablePlugin|disablePlugin|setPluginEnabled|installedPlugins|marketplacePlugins)$/i.test(
        k
      )
    );
  }

  function getToolbarPinCopy(lang) {
    if (lang === 'en') {
      return { pinTitle: 'Pin to top bar', unpinTitle: 'Unpin from top bar' };
    }
    if (lang === 'ja') {
      return { pinTitle: 'トップバーにピン留め', unpinTitle: 'トップバーからピン留め解除' };
    }
    if (lang === 'zh-TW') {
      return { pinTitle: '釘選到頂欄', unpinTitle: '取消頂欄釘選' };
    }
    if (lang === 'yue') {
      return { pinTitle: '釘上頂欄', unpinTitle: '取消頂欄釘選' };
    }
    return { pinTitle: '钉到顶栏', unpinTitle: '取消顶栏钉选' };
  }

  function normalizeToolbarSidecarId(raw) {
    const s = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
    if (!s || s.length > 120 || !TOOLBAR_SIDECAR_ID_RE.test(s)) return '';
    if (s.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return '';
    return s;
  }

  function getPinnedToolbarPlugins() {
    const raw = Array.isArray(runtime.cfg.pinnedToolbarPlugins) ? runtime.cfg.pinnedToolbarPlugins : [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const id = normalizeToolbarSidecarId(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= 12) break;
    }
    return out;
  }

  function isToolbarPluginPinEnabled() {
    return runtime.cfg.toolbarPluginPin !== false;
  }

  function isToolbarPluginPinned(sidecarId) {
    if (!isToolbarPluginPinEnabled()) return false;
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return false;
    return getPinnedToolbarPlugins().includes(id);
  }

  function isSafePluginIconSrc(src) {
    if (typeof src !== 'string') return false;
    const s = src.trim();
    if (!s || s.length > 96 * 1024) return false;
    return /^data:image\/(?:svg\+xml|png|webp|jpeg|jpg|gif|x-icon);/i.test(s) || /^https?:\/\//i.test(s);
  }

  function hydrateToolbarPluginIcons(iconMapObj) {
    try {
      const saved = JSON.parse(localStorage.getItem(TOOLBAR_PLUGIN_ICONS_KEY) || '{}');
      if (saved && typeof saved === 'object') {
        for (const [k, v] of Object.entries(saved)) {
          const id = normalizeToolbarSidecarId(k);
          if (id && isSafePluginIconSrc(v) && !toolbarPluginIcons.has(id)) {
            toolbarPluginIcons.set(id, v.trim());
          }
        }
      }
    } catch {}
    if (iconMapObj && typeof iconMapObj === 'object') {
      for (const [k, v] of Object.entries(iconMapObj)) {
        const id = normalizeToolbarSidecarId(k);
        if (id && isSafePluginIconSrc(v)) {
          toolbarPluginIcons.set(id, v.trim());
        }
      }
    }
  }

  function clearToolbarPluginIconsCache() {
    try {
      if (localStorage.getItem(TOOLBAR_PLUGIN_ICONS_KEY) === null) return;
      if (typeof localStorage.removeItem === 'function') {
        localStorage.removeItem(TOOLBAR_PLUGIN_ICONS_KEY);
      } else {
        localStorage.setItem(TOOLBAR_PLUGIN_ICONS_KEY, '{}');
      }
    } catch {}
  }

  function persistToolbarPluginIconsCache() {
    try {
      const pinned = new Set(getPinnedToolbarPlugins());
      if (pinned.size === 0) {
        clearToolbarPluginIconsCache();
        return;
      }
      const out = {};
      for (const id of pinned) {
        const src = toolbarPluginIcons.get(id);
        if (src && isSafePluginIconSrc(src)) out[id] = src;
      }
      const nextJson = JSON.stringify(out);
      if (localStorage.getItem(TOOLBAR_PLUGIN_ICONS_KEY) !== nextJson) {
        localStorage.setItem(TOOLBAR_PLUGIN_ICONS_KEY, nextJson);
      }
    } catch {}
  }

  function reconcileToolbarPluginIcons(iconMapObj) {
    const pins = getPinnedToolbarPlugins();
    if (!pins.length) {
      toolbarPluginIcons.clear();
      clearToolbarPluginIconsCache();
      if (runtime.cfg && typeof runtime.cfg === 'object') runtime.cfg.pinnedPluginIcons = {};
      runtime.pruneBasePinnedIcons?.([]);
      return;
    }
    hydrateToolbarPluginIcons(iconMapObj);
    const allowed = new Set(pins);
    for (const id of Array.from(toolbarPluginIcons.keys())) {
      if (!allowed.has(id)) {
        toolbarPluginIcons.delete(id);
      }
    }
    if (runtime.cfg && typeof runtime.cfg === 'object') {
      const nextCfgIcons = {};
      const curIcons = runtime.cfg.pinnedPluginIcons;
      if (curIcons && typeof curIcons === 'object') {
        for (const id of pins) {
          const src = curIcons[id];
          if (typeof src === 'string' && isSafePluginIconSrc(src)) {
            nextCfgIcons[id] = src.trim();
          }
        }
      }
      runtime.cfg.pinnedPluginIcons = nextCfgIcons;
    }
    runtime.pruneBasePinnedIcons?.(pins);
    persistToolbarPluginIconsCache();
  }

  function rememberToolbarPluginIcon(sidecarId, src) {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id || !isSafePluginIconSrc(src)) return;
    const clean = src.trim();
    const prev = toolbarPluginIcons.get(id);
    if (prev !== clean) {
      toolbarPluginIcons.set(id, clean);
      if (isToolbarPluginPinned(id)) persistToolbarPluginIconsCache();
    }
  }

  reconcileToolbarPluginIcons(runtime.cfg?.pinnedPluginIcons ?? runtime.initialConfig?.pinnedPluginIcons);

  function parseHostSidecarMeta(id, scCfg, fallbackTitle, extra = null) {
    const cfgObj = scCfg && typeof scCfg === 'object' ? scCfg : {};
    const views = Array.isArray(cfgObj.uiConfig?.views) ? cfgObj.uiConfig.views : [];
    const view = views.find((v) => v && v.entrypoint === 1) || views[0] || null;
    const rawViewPath = view && typeof view.path === 'string' ? view.path.trim() : '';
    const hasDeclaredView = Boolean(rawViewPath);
    const rawPath = hasDeclaredView ? rawViewPath : '/';
    const viewPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const title = String(
      view?.title || cfgObj.uiConfig?.displayName || cfgObj.displayName || fallbackTitle || id
    ).trim();
    const meta = {
      sidecarId: id,
      pluginName: String(extra?.pluginName || id.split('/')[0] || ''),
      title,
      viewPath,
      rawViewPath,
      hasDeclaredView,
      targetPath: `${id}${viewPath}`,
    };
    if (extra && typeof extra.isBundled === 'boolean') {
      meta.isBundled = extra.isBundled;
    }
    return meta;
  }

  function probeBuiltinSidecarViaBridge(resolveSidecarLink, id) {
    if (typeof resolveSidecarLink !== 'function' || !id) return null;
    for (const target of [`${id}/`, id]) {
      try {
        const res = resolveSidecarLink(target);
        const resolvedId = normalizeToolbarSidecarId(res?.icon?.props?.sidecarId);
        if (res && resolvedId === id) {
          const title = String(res.title || id.split('/')[0] || id).trim();
          return {
            sidecarId: id,
            pluginName: id.split('/')[0] || '',
            title,
            viewPath: '/',
            rawViewPath: '/',
            hasDeclaredView: true,
            targetPath: `${id}/`,
            isBundled: true,
          };
        }
      } catch {}
    }
    return null;
  }

  function discoverHostSidecarPlugins(force = false) {
    const now = Date.now();
    if (!force && hostSidecarPluginsCache.at && now - hostSidecarPluginsCache.at < HOST_SIDECAR_CACHE_TTL_MS) {
      return hostSidecarPluginsCache;
    }
    const found = new Map();
    const disabledIds = new Set();
    let discovered = false;
    let sawExtensibility = false;
    let resolveSidecarLinkFn = null;
    try {
      const rootEl = document.getElementById('root') || document.body?.firstElementChild;
      if (rootEl) {
        const fk = Object.keys(rootEl).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
        const start = fk ? rootEl[fk]?.current || rootEl[fk] : null;
        if (start) {
          const queue = [start];
          let visited = 0;
          let sawPluginsCtx = false;
          let sawLikelyEmptyHostContext = false;
          const extEntries = [];
          const pluginEntries = [];
          const pluginsKnownIds = new Set();
          while (queue.length && visited < 6000) {
            const f = queue.shift();
            visited += 1;
            const val = f?.memoizedProps?.value;
            if (val && typeof val === 'object') {
              // 1. Canonical v2.37+ extensibility sidecar provider (includes built-in bundled sidecars like swarm/swarm_board).
              if (!sawExtensibility && typeof val.get === 'function' && Array.isArray(val.featureNames)) {
                try {
                  const ext = val.get('extensibility');
                  const prov = ext && ext.provider;
                  const states = prov && typeof prov.getState === 'function' ? prov.getState() : null;
                  if (Array.isArray(states) && states.length > 0) {
                    sawExtensibility = true;
                    for (const sc of states) {
                      const id = normalizeToolbarSidecarId(sc?.sidecarId);
                      if (!id) continue;
                      const scCfg = sc?.config || {};
                      const isEnabled = !scCfg.disabled && scCfg.hasWebUi !== false && sc?.userConfig?.enabled !== false;
                      const isBundled = typeof sc?.isBundled === 'boolean' ? sc.isBundled : undefined;
                      const meta = parseHostSidecarMeta(id, scCfg, id.split('/')[0], {
                        pluginName: id.split('/')[0] || '',
                        isBundled,
                      });
                      extEntries.push({ id, isEnabled, isBundled, meta });
                    }
                  }
                } catch {}
              }
              // 2. Installed user/marketplace plugins context (tracks immediate enable/disable/uninstall in Plugins UI).
              if (!sawPluginsCtx && Array.isArray(val.plugins)) {
                let matchedSidecars = false;
                const localEnabled = [];
                const localKnown = [];
                const localDisabled = [];
                for (const p of val.plugins) {
                  if (!p || typeof p !== 'object' || !Array.isArray(p.sidecars)) continue;
                  matchedSidecars = true;
                  const pluginDisabled = Boolean(p.disabled || p.forceDisabled || p.enabled === false || p.userConfig?.enabled === false);
                  for (const sc of p.sidecars) {
                    const id = normalizeToolbarSidecarId(sc?.sidecarId);
                    if (!id) continue;
                    localKnown.push(id);
                    const scCfg = sc?.config || {};
                    if (pluginDisabled || scCfg.disabled || scCfg.hasWebUi === false || sc?.userConfig?.enabled === false) {
                      localDisabled.push(id);
                      continue;
                    }
                    const meta = parseHostSidecarMeta(id, scCfg, p.displayName || p.name, {
                      pluginName: String(p.name || ''),
                    });
                    localEnabled.push({ id, meta });
                  }
                }
                if (matchedSidecars) {
                  sawPluginsCtx = true;
                  for (const id of localKnown) pluginsKnownIds.add(id);
                  for (const id of localDisabled) disabledIds.add(id);
                  for (const item of localEnabled) pluginEntries.push(item);
                } else if (isLikelyHostPluginsContext(val)) {
                  if (
                    val.plugins.length === 0 ||
                    val.plugins.every((p) => p && typeof p === 'object' && (typeof p.name === 'string' || typeof p.id === 'string'))
                  ) {
                    // Keep traversing in case a deeper provider carries actual sidecars;
                    // only commit empty discovery after BFS finishes without a sidecars match.
                    sawLikelyEmptyHostContext = true;
                  }
                }
              }
              // 3. Sidecar link resolver fallback (used only if extensibility provider is unavailable).
              if (!resolveSidecarLinkFn && typeof val.resolveSidecarLink === 'function') {
                resolveSidecarLinkFn = val.resolveSidecarLink;
              }
              if (sawExtensibility && sawPluginsCtx) {
                break;
              }
            }
            if (f?.child) queue.push(f.child);
            if (f?.sibling) queue.push(f.sibling);
          }
          if (!sawPluginsCtx && sawLikelyEmptyHostContext) {
            sawPluginsCtx = true;
          }
          discovered = sawExtensibility || sawPluginsCtx;
          for (const { id, meta } of pluginEntries) {
            if (disabledIds.has(id)) continue;
            found.set(id, meta);
            toolbarPluginMeta.set(id, { ...(toolbarPluginMeta.get(id) || {}), ...meta });
          }
          for (const { id, isEnabled, isBundled, meta } of extEntries) {
            if (!isEnabled) {
              disabledIds.add(id);
              found.delete(id);
              continue;
            }
            if (disabledIds.has(id)) continue;
            if (isBundled === false && sawPluginsCtx && !pluginsKnownIds.has(id)) continue;
            if (!found.has(id)) {
              found.set(id, meta);
              toolbarPluginMeta.set(id, { ...(toolbarPluginMeta.get(id) || {}), ...meta });
            }
          }
        }
      }
    } catch {}
    hostSidecarPluginsCache = {
      at: now,
      map: found,
      disabledIds,
      discovered,
      sawExtensibility,
      resolveSidecarLink: resolveSidecarLinkFn,
    };
    return hostSidecarPluginsCache;
  }

  function isToolbarPluginVisibleInHost(sidecarId, hostDiscovery = null) {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return false;
    const info = hostDiscovery || discoverHostSidecarPlugins();
    if (!info.discovered) return true;
    if (info.map.has(id)) return true;
    if (info.disabledIds && info.disabledIds.has(id)) return false;
    if (!info.sawExtensibility && info.resolveSidecarLink) {
      const meta = probeBuiltinSidecarViaBridge(info.resolveSidecarLink, id);
      if (meta) {
        info.map.set(id, meta);
        toolbarPluginMeta.set(id, { ...(toolbarPluginMeta.get(id) || {}), ...meta });
        return true;
      }
    }
    return false;
  }

  function extractSidecarIdFromReactChildren(node, depth = 5) {
    if (!node || depth <= 0) return '';
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = extractSidecarIdFromReactChildren(child, depth - 1);
        if (hit) return hit;
      }
      return '';
    }
    if (typeof node === 'object') {
      const props = node.props;
      if (props && typeof props === 'object') {
        if (typeof props.sidecarId === 'string') {
          const id = normalizeToolbarSidecarId(props.sidecarId);
          if (id) return id;
        }
        if (props.children) {
          return extractSidecarIdFromReactChildren(props.children, depth - 1);
        }
      }
    }
    return '';
  }

  function extractSidecarIdFromMenuItem(itemEl) {
    if (!itemEl) return '';
    const attrId = normalizeToolbarSidecarId(itemEl.getAttribute?.('data-ag-cs-sidecar-id') || '');
    if (attrId) return attrId;
    try {
      const fk = Object.keys(itemEl).find((k) => k.startsWith('__reactFiber'));
      let f = fk ? itemEl[fk] : null;
      for (let i = 0; i < 8 && f; i += 1, f = f.return) {
        const p = f.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        if (typeof p.sidecarId === 'string') {
          const id = normalizeToolbarSidecarId(p.sidecarId);
          if (id) return id;
        }
        if (p.sidecar && typeof p.sidecar.sidecarId === 'string') {
          const id = normalizeToolbarSidecarId(p.sidecar.sidecarId);
          if (id) return id;
        }
        const fromChild = extractSidecarIdFromReactChildren(p.children, 5);
        if (fromChild) return fromChild;
      }
    } catch {}
    return '';
  }

  function readMenuItemCleanLabel(itemEl) {
    if (!itemEl) return '';
    const parts = [];
    const kids = Array.from(itemEl.childNodes || []);
    for (const node of kids) {
      if (node.nodeType === 1 && node.classList?.contains?.('ag-cs-menu-pin-btn')) continue;
      const t = String(node.textContent || '').trim();
      if (t) parts.push(t);
    }
    return parts.join(' ').trim();
  }

  function findSidecarTabInStrip(strip, sidecarId) {
    if (!strip || !sidecarId) return null;
    const prefix = `sidecar__${sidecarId}__`;
    const exactId = `${prefix}/`;
    for (const btn of strip.querySelectorAll('button')) {
      if (btn.getAttribute('data-testid') === 'side-panel-new-tab-button') continue;
      const attrTabId = btn.getAttribute('data-tab-id') || '';
      if (btn.getAttribute('aria-label') && !attrTabId) continue;
      if (attrTabId === exactId || attrTabId.startsWith(prefix)) {
        return btn;
      }
      try {
        const fk = Object.keys(btn).find((k) => k.startsWith('__reactFiber'));
        let f = fk ? btn[fk] : null;
        for (let i = 0; i < 6 && f; i += 1, f = f.return) {
          const tab = f?.memoizedProps?.tab;
          if (
            tab &&
            (tab.id === exactId ||
              (typeof tab.id === 'string' && tab.id.startsWith(prefix)) ||
              normalizeToolbarSidecarId(tab.content?.sidecarView?.sidecarId) === sidecarId)
          ) {
            return btn;
          }
        }
      } catch {}
    }
    return null;
  }

  function isSidecarCurrentlyActive(sidecarId) {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return false;
    if (
      id === RIGHT_PANE_TARGETS.studio.sidecarId &&
      getEffectivePinRightPane() === 'studio' &&
      pinnedDock.el &&
      pinnedDock.el.isConnected
    ) {
      return !pinnedDock.collapsed;
    }
    const auxPane = document.querySelector('[data-aux-pane-open]');
    const strip = document.querySelector('[data-side-panel-strip]');
    const isAuxOpen = auxPane ? auxPane.getAttribute('data-aux-pane-open') === 'true' : Boolean(strip);
    if (!isAuxOpen) return false;
    const activeTabId = strip?.getAttribute('data-active-tab-id') || '';
    const prefix = `sidecar__${id}__`;
    if (activeTabId && (activeTabId === `${prefix}/` || activeTabId.startsWith(prefix))) {
      return true;
    }
    if (strip) {
      const tabBtn = findSidecarTabInStrip(strip, id);
      if (
        tabBtn &&
        (tabBtn.getAttribute('aria-selected') === 'true' ||
          tabBtn.getAttribute('data-active') === 'true' ||
          tabBtn.getAttribute('data-state') === 'active')
      ) {
        return true;
      }
    }
    return false;
  }

  function openSidebarSidecar(id) {
    return togglePinnedSidecarPlugin(id, { openOnly: true });
  }

  function togglePinnedSidecarPlugin(sidecarId, { openOnly = false } = {}) {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return { ok: false, status: 'invalid_sidecar' };
    if (openOnly && isSidecarCurrentlyActive(id)) return { ok: true, status: 'already_open' };

    if (
      !openOnly && id === RIGHT_PANE_TARGETS.studio.sidecarId &&
      getEffectivePinRightPane() === 'studio' &&
      ((pinnedDock.el && pinnedDock.el.isConnected) || findLiveStudioSlot())
    ) {
      if (!pinnedDock.collapsed) {
        setPinnedDockCollapsed(true);
        syncToolbarPinnedPlugins();
        return { ok: true, status: 'dock_collapsed' };
      }
      const res = openStudioPane();
      syncToolbarPinnedPlugins();
      return res;
    }

    const auxPane = document.querySelector('[data-aux-pane-open]');
    const strip = document.querySelector('[data-side-panel-strip]');
    const isAuxOpen = auxPane ? auxPane.getAttribute('data-aux-pane-open') === 'true' : Boolean(strip);

    if (!openOnly && isAuxOpen && isSidecarCurrentlyActive(id)) {
      const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (toggleBtn && typeof toggleBtn.click === 'function') {
        pinnedDock.userToggledAuxAt = Date.now();
        toggleBtn.click();
        return { ok: true, status: 'closed' };
      }
      return { ok: false, status: 'no_toggle_button' };
    }

    const existingTab = findSidecarTabInStrip(strip, id);
    if (existingTab) {
      pinnedDock.userForcedAuxOpen = true;
      pinnedDock.userToggledAuxAt = Date.now();
      if (!isAuxOpen) {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && typeof toggleBtn.click === 'function') toggleBtn.click();
      }
      existingTab.click();
      return { ok: true, status: 'switched' };
    }

    const meta = toolbarPluginMeta.get(id) || discoverHostSidecarPlugins().map.get(id) || null;
    const bridge = findSidecarLinkBridge();
    if (bridge) {
      const primaryTarget = meta?.targetPath || `${id}/`;
      const fallbackTarget = id;
      let targetToOpen = primaryTarget;
      let resolved = null;
      try {
        resolved = bridge.resolveSidecarLink(primaryTarget);
        if (!resolved && fallbackTarget !== primaryTarget) {
          resolved = bridge.resolveSidecarLink(fallbackTarget);
          if (resolved) targetToOpen = fallbackTarget;
        }
      } catch {}
      if (resolved) {
        try {
          pinnedDock.userForcedAuxOpen = true;
          pinnedDock.userToggledAuxAt = Date.now();
          bridge.onSidecarLinkClick(targetToOpen);
          return { ok: true, status: 'opened' };
        } catch {}
      }
    }
    if (openSidecarViaExtensibilityStore(id, meta?.title || '')) {
      pinnedDock.userForcedAuxOpen = true;
      pinnedDock.userToggledAuxAt = Date.now();
      return { ok: true, status: 'opened' };
    }
    return { ok: false, status: 'not_found' };
  }

  function toggleToolbarPluginPin(sidecarId, metaHint = null) {
    const id = normalizeToolbarSidecarId(sidecarId);
    if (!id) return { pinned: false, list: getPinnedToolbarPlugins() };
    if (metaHint && typeof metaHint === 'object') {
      const prevMeta = toolbarPluginMeta.get(id) || {};
      if (metaHint.title) {
        toolbarPluginMeta.set(id, { ...prevMeta, sidecarId: id, title: String(metaHint.title).trim() });
      }
      if (metaHint.iconSrc) {
        rememberToolbarPluginIcon(id, metaHint.iconSrc);
      }
    }
    const current = getPinnedToolbarPlugins();
    const idx = current.indexOf(id);
    let nextList;
    let nextPinned;
    if (idx >= 0) {
      nextList = current.filter((x) => x !== id);
      nextPinned = false;
    } else {
      nextList = current.length >= 12 ? [...current.slice(0, 11), id] : [...current, id];
      nextPinned = true;
    }
    saveSetting('pinnedToolbarPlugins', nextList);
    reconcileToolbarPluginIcons();
    if (id === RIGHT_PANE_TARGETS.studio.sidecarId && pinnedDock.el && pinnedDock.splitEl) {
      applyPinnedDockStateToDom();
    }
    syncPluginsSubmenuPinButtons();
    syncToolbarPinnedPlugins();
    return { pinned: nextPinned, list: nextList };
  }

  let pluginsSubmenuPinMounted = false;

  function syncPluginsSubmenuPinButtons() {
    if (runtime.destroyed) return;
    if (!isToolbarPluginPinEnabled()) {
      if (pluginsSubmenuPinMounted) {
        pluginsSubmenuPinMounted = false;
        document.querySelectorAll('.ag-cs-menu-pin-btn').forEach((el) => {
          try {
            if (el.parentElement?.hasAttribute?.('data-ag-cs-has-pin')) {
              el.parentElement.removeAttribute('data-ag-cs-has-pin');
            }
            el.remove();
          } catch {}
        });
        document.querySelectorAll('[data-ag-cs-has-pin]').forEach((el) => {
          try {
            el.removeAttribute('data-ag-cs-has-pin');
          } catch {}
        });
      }
      return;
    }
    const items = document.querySelectorAll('[role="menu"] [role="menuitem"]');
    if (!items.length) return;
    const copy = getToolbarPinCopy(getLang());
    const pinnedSet = new Set(getPinnedToolbarPlugins());

    for (const item of items) {
      const sidecarId = extractSidecarIdFromMenuItem(item);
      if (!sidecarId) {
        if (item.hasAttribute?.('data-ag-cs-has-pin')) {
          item.removeAttribute('data-ag-cs-has-pin');
        }
        continue;
      }

      const label = readMenuItemCleanLabel(item);
      if (label) {
        const prevMeta = toolbarPluginMeta.get(sidecarId) || {};
        toolbarPluginMeta.set(sidecarId, { ...prevMeta, sidecarId, title: label });
      }
      const img = item.querySelector('img');
      const imgSrc = img ? img.getAttribute('src') || img.src || '' : '';
      if (imgSrc) {
        rememberToolbarPluginIcon(sidecarId, imgSrc);
      }

      let pinBtn = Array.from(item.children || []).find((ch) => ch.classList?.contains?.('ag-cs-menu-pin-btn')) || null;
      if (!pinBtn) {
        pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'ag-cs-menu-pin-btn';
        pinBtn.setAttribute('data-ag-no-i18n', '1');
        pinBtn.setAttribute('data-testid', 'ag-cs-menu-pin-btn');
        pinBtn.innerHTML = TOOLBAR_PIN_SVG;
        const blockMenuEvent = (ev) => {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          ev.stopImmediatePropagation?.();
        };
        pinBtn.addEventListener?.('pointerdown', blockMenuEvent);
        pinBtn.addEventListener?.('pointerup', blockMenuEvent);
        pinBtn.addEventListener?.('mousedown', blockMenuEvent);
        pinBtn.addEventListener?.('mouseup', blockMenuEvent);
        pinBtn.addEventListener?.('click', (ev) => {
          blockMenuEvent(ev);
          const sid = pinBtn.getAttribute('data-ag-cs-pin-sidecar') || '';
          const liveImg = item.querySelector('img');
          const liveSrc = liveImg ? liveImg.getAttribute('src') || liveImg.src || '' : '';
          toggleToolbarPluginPin(sid, {
            title: readMenuItemCleanLabel(item),
            iconSrc: liveSrc,
          });
        });
        item.appendChild(pinBtn);
      }
      if (item.getAttribute?.('data-ag-cs-has-pin') !== '1') {
        item.setAttribute('data-ag-cs-has-pin', '1');
      }
      pluginsSubmenuPinMounted = true;

      const pinned = pinnedSet.has(sidecarId);
      pinBtn.setAttribute('data-ag-cs-pin-sidecar', sidecarId);
      pinBtn.classList.toggle('is-pinned', pinned);
      pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
      const tip = pinned ? copy.unpinTitle : copy.pinTitle;
      pinBtn.setAttribute('title', tip);
      pinBtn.setAttribute('aria-label', tip);
    }
  }

  function findActiveTitlebarToolbar() {
    const split = document.querySelector('[data-testid="aux-pane-split"]');
    if (split) {
      const fromSplit = findDockTitlebarToolbar(split);
      if (fromSplit) return fromSplit;
    }
    const list = Array.from(document.querySelectorAll('[data-testid="pane-titlebar-toolbar"]'));
    if (!list.length) return null;
    for (const tb of list) {
      const r = typeof tb.getBoundingClientRect === 'function' ? tb.getBoundingClientRect() : null;
      if (!r || (r.width > 0 && r.height > 0)) return tb;
    }
    return list[0];
  }

  function renderToolbarPinButtonIcon(btn, sidecarId) {
    const iconSrc = toolbarPluginIcons.get(sidecarId) || '';
    const isStudio = sidecarId === RIGHT_PANE_TARGETS.studio.sidecarId;
    const prevKey = btn._agCsIconKey || '';
    const nextKey = iconSrc ? `img:${iconSrc}` : isStudio ? 'svg:studio' : 'svg:fallback';
    if (prevKey === nextKey) return;
    btn._agCsIconKey = nextKey;
    if (iconSrc) {
      btn.textContent = '';
      const img = document.createElement('img');
      img.className = 'ag-cs-toolbar-pin-icon';
      img.alt = '';
      img.draggable = false;
      img.src = iconSrc;
      btn.appendChild(img);
    } else if (isStudio) {
      btn.innerHTML = TOOLBAR_STUDIO_SPARK_SVG;
    } else {
      btn.innerHTML = TOOLBAR_FALLBACK_PLUGIN_SVG;
    }
  }

  function teardownToolbarPinnedPlugins() {
    pluginsSubmenuPinMounted = false;
    if (toolbarPinGroupEl && toolbarPinGroupEl.parentElement) {
      try {
        toolbarPinGroupEl.remove();
      } catch {}
    }
    toolbarPinGroupEl = null;
    document.querySelectorAll('.ag-cs-toolbar-pin-group, .ag-cs-menu-pin-btn').forEach((el) => {
      try {
        if (el.parentElement?.hasAttribute?.('data-ag-cs-has-pin')) {
          el.parentElement.removeAttribute('data-ag-cs-has-pin');
        }
        el.remove();
      } catch {}
    });
    document.querySelectorAll('[data-ag-cs-has-pin]').forEach((el) => {
      try {
        el.removeAttribute('data-ag-cs-has-pin');
      } catch {}
    });
  }

  function syncToolbarPinnedPlugins(opts = {}) {
    if (runtime.destroyed) return;
    if (!isToolbarPluginPinEnabled()) {
      if (toolbarPinGroupEl && toolbarPinGroupEl.parentElement) {
        try {
          toolbarPinGroupEl.remove();
        } catch {}
      }
      return;
    }
    const pinned = getPinnedToolbarPlugins();
    if (!pinned.length) {
      if (toolbarPinGroupEl && toolbarPinGroupEl.parentElement) {
        try {
          toolbarPinGroupEl.remove();
        } catch {}
      }
      return;
    }
    const toolbar = findActiveTitlebarToolbar();
    if (!toolbar) {
      if (toolbarPinGroupEl && toolbarPinGroupEl.parentElement) {
        try {
          toolbarPinGroupEl.remove();
        } catch {}
      }
      return;
    }

    const hostDiscovery = discoverHostSidecarPlugins(Boolean(opts?.forceDiscover));
    const hostMap = hostDiscovery.map;
    const visiblePinned = hostDiscovery.discovered
      ? pinned.filter((id) => isToolbarPluginVisibleInHost(id, hostDiscovery))
      : pinned;
    if (!visiblePinned.length) {
      if (toolbarPinGroupEl && toolbarPinGroupEl.parentElement) {
        try {
          toolbarPinGroupEl.remove();
        } catch {}
      }
      return;
    }

    if (!toolbarPinGroupEl) {
      toolbarPinGroupEl = document.createElement('div');
      toolbarPinGroupEl.className = 'ag-cs-toolbar-pin-group';
      toolbarPinGroupEl.setAttribute('data-ag-no-i18n', '1');
      toolbarPinGroupEl.setAttribute('data-testid', 'ag-cs-toolbar-pin-group');
    }

    const existingBtns = new Map();
    for (const ch of Array.from(toolbarPinGroupEl.children || [])) {
      const sid = ch.getAttribute?.('data-ag-cs-sidecar-id') || '';
      if (sid) existingBtns.set(sid, ch);
    }

    const wantedSet = new Set(visiblePinned);
    for (const [sid, btn] of existingBtns.entries()) {
      if (!wantedSet.has(sid)) {
        btn.remove();
        existingBtns.delete(sid);
      }
    }

    let cursor = toolbarPinGroupEl.firstElementChild;
    for (const sidecarId of visiblePinned) {
      let btn = existingBtns.get(sidecarId);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cs-toolbar-pin-btn';
        btn.setAttribute('data-ag-no-i18n', '1');
        btn.setAttribute('data-testid', 'ag-cs-toolbar-pin-btn');
        btn.setAttribute('data-ag-cs-sidecar-id', sidecarId);
        btn.addEventListener?.('click', (ev) => {
          ev.stopPropagation?.();
          togglePinnedSidecarPlugin(sidecarId);
        });
      }

      const meta = toolbarPluginMeta.get(sidecarId) || hostMap.get(sidecarId) || null;
      const displayTitle =
        meta?.title ||
        (sidecarId === RIGHT_PANE_TARGETS.studio.sidecarId ? 'Claude Studio' : sidecarId.split('/')[0]);
      if (btn.getAttribute('title') !== displayTitle) {
        btn.setAttribute('title', displayTitle);
        btn.setAttribute('aria-label', displayTitle);
      }

      renderToolbarPinButtonIcon(btn, sidecarId);

      const active = isSidecarCurrentlyActive(sidecarId);
      if (btn.classList.contains('is-active') !== active) {
        btn.classList.toggle('is-active', active);
      }
      const pressedVal = active ? 'true' : 'false';
      if (btn.getAttribute('aria-pressed') !== pressedVal) {
        btn.setAttribute('aria-pressed', pressedVal);
      }

      if (btn !== cursor) {
        toolbarPinGroupEl.insertBefore(btn, cursor || null);
      } else {
        cursor = cursor.nextElementSibling;
      }
    }

    const kids = Array.from(toolbar.children || []).filter((ch) => ch !== toolbarPinGroupEl);
    let refNode = null;
    for (const ch of kids) {
      if (ch.classList?.contains?.('ag-cs-dock-toolbar-btn')) {
        refNode = ch;
        break;
      }
    }
    if (!refNode) {
      for (let i = kids.length - 1; i >= 0; i -= 1) {
        const ch = kids[i];
        if (!ch.classList?.contains?.('wm-capsule-host')) {
          refNode = ch;
          break;
        }
      }
    }
    if (refNode && typeof toolbar.insertBefore === 'function') {
      if (toolbarPinGroupEl.parentElement !== toolbar || toolbarPinGroupEl.nextElementSibling !== refNode) {
        toolbar.insertBefore(toolbarPinGroupEl, refNode);
      }
    } else if (toolbarPinGroupEl.parentElement !== toolbar) {
      toolbar.appendChild(toolbarPinGroupEl);
    }
  }

  const DOCK_HIDDEN_TAB_ATTR = 'data-ag-cs-dock-hidden-tab';
  const dockHiddenAuxNodes = new Set();

  function clearDockedHiddenAuxTabs() {
    for (const node of dockHiddenAuxNodes) {
      try {
        node.removeAttribute?.(DOCK_HIDDEN_TAB_ATTR);
      } catch {}
    }
    dockHiddenAuxNodes.clear();
    try {
      document.querySelectorAll?.(`[${DOCK_HIDDEN_TAB_ATTR}]`).forEach((el) => {
        try {
          el.removeAttribute?.(DOCK_HIDDEN_TAB_ATTR);
        } catch {}
      });
    } catch {}
  }

  function isStudioAuxTabElement(el, spec = RIGHT_PANE_TARGETS.studio) {
    if (!el || !spec) return false;
    if (el.getAttribute?.('data-testid') === 'side-panel-new-tab-button') return false;
    if (typeof el.closest === 'function' && el.closest('.agy-hover-actions')) return false;
    const tabId = String(el.getAttribute?.('data-tab-id') || '');
    const prefix = `sidecar__${spec.sidecarId}__`;
    if (tabId) {
      return tabId === spec.tabId || tabId.startsWith(prefix);
    }
    const aria = el.getAttribute?.('aria-label') || '';
    if (aria) return false;
    try {
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
      let f = fk ? el[fk] : null;
      for (let i = 0; i < 6 && f; i += 1, f = f.return) {
        const tab = f?.memoizedProps?.tab;
        if (tab) {
          return (
            tab.id === spec.tabId ||
            (typeof tab.id === 'string' && tab.id.startsWith(prefix)) ||
            tab.content?.sidecarView?.sidecarId === spec.sidecarId
          );
        }
      }
    } catch {}
    const label = (el.textContent || '').trim();
    return Boolean(label && spec.labelRe.test(label));
  }

  function resolveAuxTabContainer(el, strip) {
    if (!el || !strip) return el || null;
    if (typeof el.closest === 'function') {
      const wrap = el.closest('.agy-aux-tab');
      if (wrap && wrap !== strip && (typeof strip.contains !== 'function' || strip.contains(wrap))) {
        return wrap;
      }
    }
    return el;
  }

  function syncDockedStudioAuxTabs(split) {
    const nextHidden = new Set();
    if (split && split.getAttribute?.('data-ag-cs-dock-open') === '1') {
      const strips = typeof split.querySelectorAll === 'function'
        ? Array.from(split.querySelectorAll('[data-side-panel-strip]'))
        : [];
      const spec = RIGHT_PANE_TARGETS.studio;
      const prefix = `sidecar__${spec.sidecarId}__`;
      for (const strip of strips) {
        const studioTabNodes = new Set();
        const candidates = typeof strip.querySelectorAll === 'function'
          ? Array.from(strip.querySelectorAll('button, [data-tab-id]'))
          : [];
        for (const el of candidates) {
          if (!isStudioAuxTabElement(el, spec)) continue;
          const container = resolveAuxTabContainer(el, strip);
          if (container) {
            studioTabNodes.add(container);
            nextHidden.add(container);
          }
        }
        if (studioTabNodes.size === 0) continue;

        const activeTabId = String(strip.getAttribute?.('data-active-tab-id') || '');
        const isStudioActive = activeTabId === spec.tabId || activeTabId.startsWith(prefix);
        const isEmptyNewTabState = !activeTabId || activeTabId === 'newTab__empty' || isStudioActive;
        if (!isEmptyNewTabState) continue;

        let hasOtherVisibleTab = Boolean(
          strip.querySelector?.('[data-testid="side-panel-pending-terminal-tab"]') ||
          strip.querySelector?.('[data-testid="side-panel-custom-extra-header"]')
        );
        if (!hasOtherVisibleTab && typeof strip.querySelectorAll === 'function') {
          const auxTabs = Array.from(strip.querySelectorAll('.agy-aux-tab'));
          if (auxTabs.some((t) => !studioTabNodes.has(t))) {
            hasOtherVisibleTab = true;
          }
        }
        if (!hasOtherVisibleTab && typeof strip.querySelectorAll === 'function') {
          const trailingBtns = Array.from(strip.querySelectorAll('[data-testid="side-panel-custom-trailing-tabs"] button'));
          if (trailingBtns.some((b) => !studioTabNodes.has(resolveAuxTabContainer(b, strip)))) {
            hasOtherVisibleTab = true;
          }
        }
        if (!hasOtherVisibleTab) {
          hasOtherVisibleTab = Boolean(findNonStudioTabButton(strip));
        }
        if (!hasOtherVisibleTab) {
          const newTabBtn = strip.querySelector?.('[data-testid="side-panel-new-tab-button"]');
          if (newTabBtn && !newTabBtn.getAttribute?.('aria-haspopup')) {
            nextHidden.add(newTabBtn);
          }
        }
      }
    }

    for (const prev of Array.from(dockHiddenAuxNodes)) {
      if (!nextHidden.has(prev)) {
        try {
          prev.removeAttribute?.(DOCK_HIDDEN_TAB_ATTR);
        } catch {}
        dockHiddenAuxNodes.delete(prev);
      }
    }
    for (const node of nextHidden) {
      try {
        if (node.getAttribute?.(DOCK_HIDDEN_TAB_ATTR) !== '1') {
          node.setAttribute?.(DOCK_HIDDEN_TAB_ATTR, '1');
        }
        dockHiddenAuxNodes.add(node);
      } catch {}
    }
  }

  function applyPinnedDockStateToDom(opts = {}) {
    if (!pinnedDock.el || !pinnedDock.splitEl) return;
    const { splitW, insetChanged } = syncDockSplitMetrics(pinnedDock.splitEl);
    const useToolbarCollapsed = syncDockToolbarButton(pinnedDock.splitEl);
    pinnedDock.toolbarCollapsed = Boolean(pinnedDock.collapsed && useToolbarCollapsed);
    const activeWidth = pinnedDock.collapsed
      ? (useToolbarCollapsed ? 0 : DOCK_COLLAPSED_WIDTH)
      : renderedDockWidth(splitW);

    const wasOpen = pinnedDock.splitEl.getAttribute?.('data-ag-cs-dock-open') === '1';
    const wasSolo = pinnedDock.splitEl.getAttribute?.('data-ag-cs-dock-solo') === '1';
    const wasAuxMax = pinnedDock.splitEl.getAttribute?.('data-ag-cs-dock-aux-max') === '1';
    const wasChatMode = pinnedDock.splitEl.getAttribute?.('data-ag-cs-dock-chat-mode') === '1';
    const wasCollapsed = Boolean(pinnedDock.el.classList?.contains?.('is-collapsed'));
    const wasToolbarCollapsed = Boolean(pinnedDock.el.classList?.contains?.('is-toolbar-collapsed'));
    const prevDockW = pinnedDock.splitEl.style?.getPropertyValue?.('--ag-cs-dock-w') || '';
    const nextDockW = `${activeWidth}px`;
    const isRestoring = pinnedDock.splitEl.getAttribute?.('data-split-transition') === 'restoring';
    const nextChatMode = Boolean(
      runtime.cfg.sidebarExtensionsSection &&
      pinnedDock.auxMaximized &&
      !isRestoring &&
      !pinnedDock.collapsed &&
      typeof runtime.isChatBrowserActive === 'function' &&
      runtime.isChatBrowserActive()
    );
    pinnedDock.chatModeActive = nextChatMode;

    if (wasCollapsed !== Boolean(pinnedDock.collapsed)) {
      pinnedDock.el.classList?.toggle?.('is-collapsed', pinnedDock.collapsed);
    }
    if (wasToolbarCollapsed !== pinnedDock.toolbarCollapsed) {
      pinnedDock.el.classList?.toggle?.('is-toolbar-collapsed', pinnedDock.toolbarCollapsed);
    }
    if (!wasOpen) {
      pinnedDock.splitEl.setAttribute('data-ag-cs-dock-open', '1');
    }
    if (pinnedDock.auxMaximized) {
      if (!wasAuxMax) pinnedDock.splitEl.setAttribute('data-ag-cs-dock-aux-max', '1');
    } else if (wasAuxMax) {
      pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-aux-max');
    }
    if (nextChatMode) {
      if (!wasChatMode) pinnedDock.splitEl.setAttribute('data-ag-cs-dock-chat-mode', '1');
      if (pinnedDock.el.getAttribute?.('data-ag-cs-chat-mode') !== '1') {
        pinnedDock.el.setAttribute('data-ag-cs-chat-mode', '1');
      }
    } else {
      if (wasChatMode) pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-chat-mode');
      if (pinnedDock.el.hasAttribute?.('data-ag-cs-chat-mode')) {
        pinnedDock.el.removeAttribute('data-ag-cs-chat-mode');
      }
    }
    if (pinnedDock.soloMode) {
      if (!wasSolo) pinnedDock.splitEl.setAttribute('data-ag-cs-dock-solo', '1');
    } else if (wasSolo) {
      pinnedDock.splitEl.removeAttribute('data-ag-cs-dock-solo');
    }
    syncDockedStudioAuxTabs(pinnedDock.splitEl);
    const widthChanged = setStylePropIfChanged(pinnedDock.splitEl.style, '--ag-cs-dock-w', nextDockW) || prevDockW !== nextDockW;
    const stateChanged =
      Boolean(opts.forceTrack) ||
      !wasOpen ||
      wasSolo !== Boolean(pinnedDock.soloMode) ||
      wasAuxMax !== Boolean(pinnedDock.auxMaximized) ||
      wasChatMode !== nextChatMode ||
      wasCollapsed !== Boolean(pinnedDock.collapsed) ||
      insetChanged ||
      widthChanged;
    if (widthChanged || wasSolo !== Boolean(pinnedDock.soloMode) || wasAuxMax !== Boolean(pinnedDock.auxMaximized)) {
      invalidateEffortCutCache();
    }

    const lang = getLang();
    if (pinnedDock.lastLang !== lang) {
      pinnedDock.lastLang = lang;
      const copy = getDockCopy(lang);
      if (pinnedDock.badgeEl) {
        pinnedDock.badgeEl.setAttribute('title', copy.badge);
        pinnedDock.badgeEl.setAttribute('aria-label', copy.badge);
      }
      if (pinnedDock.collapseBtn) {
        pinnedDock.collapseBtn.setAttribute('title', copy.collapseTitle);
        pinnedDock.collapseBtn.setAttribute('aria-label', copy.collapseTitle);
      }
      if (pinnedDock.expandBtn) {
        pinnedDock.expandBtn.setAttribute('title', copy.expandTitle);
        pinnedDock.expandBtn.setAttribute('aria-label', copy.expandTitle);
      }
      if (pinnedDock.toolbarBtn) {
        pinnedDock.toolbarBtn.setAttribute('title', copy.expandTitle);
        pinnedDock.toolbarBtn.setAttribute('aria-label', copy.expandTitle);
      }
      if (pinnedDock.expandLabelEl) pinnedDock.expandLabelEl.textContent = copy.railLabel;
      if (pinnedDock.chatExitBtn) {
        pinnedDock.chatExitBtn.setAttribute('title', copy.exitChatTitle);
        pinnedDock.chatExitBtn.setAttribute('aria-label', copy.exitChatLabel);
      }
      if (pinnedDock.chatExitLabelEl) pinnedDock.chatExitLabelEl.textContent = copy.exitChatLabel;
    }

    if (pinnedDock.collapsed) {
      hideStudioSlotWhileCollapsed(opts.preFound || null);
      if (stateChanged && !pinnedDock.soloMode) {
        notifyHostAuxReposition();
        trackDockTransition(240);
      }
    } else {
      syncPinnedStudioDockPosition(opts.preFound || null);
      if (stateChanged) {
        if (!pinnedDock.soloMode) notifyHostAuxReposition();
        trackDockTransition(240);
      }
    }
  }

  function setPinnedDockCollapsed(nextCollapsed) {
    pinnedDock.collapsed = Boolean(nextCollapsed);
    try {
      localStorage.setItem(DOCK_COLLAPSED_KEY, pinnedDock.collapsed ? '1' : '0');
    } catch {}
    applyPinnedDockStateToDom();
    syncToolbarPinnedPlugins();
  }

  function ensurePinnedDockElement() {
    if (pinnedDock.el) return pinnedDock.el;
    const dock = document.createElement('div');
    dock.className = 'ag-cs-pinned-dock';
    dock.setAttribute('data-ag-no-i18n', '1');
    dock.setAttribute('data-testid', 'ag-cs-pinned-dock');

    const resizer = document.createElement('div');
    resizer.className = 'ag-cs-dock-resizer';
    resizer.addEventListener?.('pointerdown', (ev) => {
      if (pinnedDock.collapsed || (ev.button !== undefined && ev.button !== 0)) return;
      ev.preventDefault?.();
      ev.stopPropagation?.();
      const startX = Number(ev.clientX || 0);
      const splitWidth = () => pinnedDock.splitEl?.getBoundingClientRect?.().width;
      const startW = renderedDockWidth(splitWidth());
      let moved = false;
      pinnedDock.dragging = true;
      document.documentElement?.setAttribute('data-ag-cs-dock-dragging', '1');

      pinnedDock.dragMove = (moveEv) => {
        if (!pinnedDock.dragging) return;
        const delta = startX - Number(moveEv.clientX || 0);
        const splitW = splitWidth();
        const nextW = renderedDockWidth(splitW, startW + delta);
        if (nextW !== renderedDockWidth(splitW) && nextW >= DOCK_FALLBACK_MIN) {
          moved = true;
          pinnedDock.width = nextW;
          pinnedDock.splitEl?.style?.setProperty?.('--ag-cs-dock-w', `${nextW}px`);
        }
        syncPinnedStudioDockPosition();
      };
      pinnedDock.dragUp = () => {
        stopDockDrag();
        try {
          if (moved) localStorage.setItem(DOCK_WIDTH_KEY, String(pinnedDock.width));
        } catch {}
        syncPinnedStudioDockPosition();
        if (!pinnedDock.soloMode) notifyHostAuxReposition();
      };
      window.addEventListener?.('pointermove', pinnedDock.dragMove, true);
      window.addEventListener?.('pointerup', pinnedDock.dragUp, true);
      window.addEventListener?.('pointercancel', pinnedDock.dragUp, true);
    });

    const head = document.createElement('div');
    head.className = 'ag-cs-dock-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ag-cs-dock-title-wrap';
    const spark = document.createElement('span');
    spark.className = 'ag-cs-dock-spark';
    spark.textContent = '✦';
    const title = document.createElement('span');
    title.className = 'ag-cs-dock-title';
    title.textContent = 'Claude Studio';
    const badge = document.createElement('span');
    badge.className = 'ag-cs-dock-badge';
    badge.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4h8"/><path d="M9.5 4v6L6.5 13.5V15h11v-1.5L14.5 10V4"/><path d="M12 15v6"/></svg>';
    titleWrap.append(spark, title, badge);

    const headRight = document.createElement('div');
    headRight.className = 'ag-cs-dock-head-right';

    const upgradeBtn = document.createElement('button');
    upgradeBtn.type = 'button';
    upgradeBtn.className = 'ag-cs-dock-upgrade-pill';
    upgradeBtn.hidden = true;
    upgradeBtn.addEventListener?.('click', (ev) => {
      ev.stopPropagation?.();
      triggerDockedUpgradeModal();
    });

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'ag-cs-dock-btn';
    collapseBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 11-5-5-5 5"/><path d="m17 18-5-5-5 5"/></svg>';
    collapseBtn.addEventListener?.('click', (ev) => {
      ev.stopPropagation?.();
      setPinnedDockCollapsed(true);
    });

    headRight.append(upgradeBtn, collapseBtn);
    head.append(titleWrap, headRight);

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'ag-cs-dock-expand-rail';
    const expandGlyph = document.createElement('span');
    expandGlyph.className = 'ag-cs-dock-expand-glyph';
    expandGlyph.textContent = '✦';
    const expandLabel = document.createElement('span');
    expandLabel.className = 'ag-cs-dock-expand-label';
    expandBtn.append(expandGlyph, expandLabel);
    expandBtn.addEventListener?.('click', (ev) => {
      ev.stopPropagation?.();
      setPinnedDockCollapsed(false);
    });

    const body = document.createElement('div');
    body.className = 'ag-cs-dock-body';

    const footer = document.createElement('div');
    footer.className = 'ag-cs-dock-footer';
    footer.setAttribute('data-testid', 'ag-cs-dock-chat-footer');

    const chatExitBtn = document.createElement('button');
    chatExitBtn.type = 'button';
    chatExitBtn.className = 'ag-cs-dock-chat-exit-btn';
    chatExitBtn.setAttribute('data-testid', 'ag-cs-dock-chat-exit-btn');
    chatExitBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';
    const chatExitLabel = document.createElement('span');
    chatExitLabel.className = 'ag-cs-dock-chat-exit-label';
    const initCopy = getDockCopy(getLang());
    chatExitLabel.textContent = initCopy.exitChatLabel;
    chatExitBtn.setAttribute('title', initCopy.exitChatTitle);
    chatExitBtn.setAttribute('aria-label', initCopy.exitChatLabel);
    chatExitBtn.appendChild(chatExitLabel);
    chatExitBtn.addEventListener?.('click', (ev) => {
      ev.stopPropagation?.();
      runtime.exitChatMode?.();
    });
    footer.appendChild(chatExitBtn);

    dock.append(resizer, head, expandBtn, body, footer);

    pinnedDock.el = dock;
    pinnedDock.headEl = head;
    pinnedDock.badgeEl = badge;
    pinnedDock.upgradeBtn = upgradeBtn;
    pinnedDock.collapseBtn = collapseBtn;
    pinnedDock.expandBtn = expandBtn;
    pinnedDock.expandLabelEl = expandLabel;
    pinnedDock.bodyEl = body;
    pinnedDock.footerEl = footer;
    pinnedDock.chatExitBtn = chatExitBtn;
    pinnedDock.chatExitLabelEl = chatExitLabel;
    pinnedDock.resizerEl = resizer;
    return dock;
  }

  function findDockAuxToggle(split, home) {
    const selector = '[data-testid="toggle-aux-sidebar"]';
    if (!home) return document.querySelector(selector);
    const local = split.querySelectorAll(selector);
    if (local.length === 1) return local[0];
    // Floating titlebar controls may be outside the split. No guessing between shells.
    if (local.length || document.querySelectorAll('[data-testid="aux-pane-split"]').length !== 1) return null;
    const all = document.querySelectorAll(selector);
    return all.length === 1 ? all[0] : null;
  }

  function syncPinnedStudioDock() {
    if (runtime.destroyed) return;
    if (getEffectivePinRightPane() !== 'studio') {
      homeTabRequest = null;
      pendingPinRightPaneConvoKey = null;
      pendingStudioDockSync = false;
      teardownPinnedStudioDock();
      return;
    }
    const surface = getDockSurface();
    const { view, home } = surface;
    const splitSel = '[data-testid="aux-pane-split"]';
    let split;
    if (home) {
      split = home.closest?.(splitSel);
      if (!split) {
        const scope = home.closest?.('.agy-sheet') || home;
        const splits = scope.querySelectorAll(splitSel);
        if (splits.length === 1) split = splits[0];
      }
    } else if (view) {
      split = view.closest?.(splitSel) || document.querySelector(splitSel);
    }
    if (homeTabRequest && (homeTabRequest.home !== home || homeTabRequest.split !== split)) homeTabRequest = null;
    if (!split) {
      if (!view && !home && pinnedDock.splitEl?.isConnected && waitForStudioRemount()) return;
      teardownPinnedStudioDock();
      return;
    }
    const scope = home ? split : document;
    const auxPane = scope.querySelector('[data-aux-pane-open]');
    const strip = scope.querySelector('[data-side-panel-strip]');
    const isAuxOpen = auxPane ? auxPane.getAttribute('data-aux-pane-open') === 'true' : false;
    const activeTabId = strip?.getAttribute('data-active-tab-id') || '';
    const isStudioActiveTab = activeTabId === RIGHT_PANE_TARGETS.studio.tabId;

    const found = findLiveStudioSlot(surface);
    if (!found) {
      if (waitForStudioRemount()) return;
      teardownPinnedStudioDock();
      // Cold Home has no conversation key to trigger syncPinRightPane. Request an
      // existing native Studio tab once; never search unrelated conversation providers.
      if (home && !homeTabRequest && strip && !(isAuxOpen && isStudioActiveTab)) {
        const tab = findRightSidecarTabButton(strip, RIGHT_PANE_TARGETS.studio);
        const width = split.getBoundingClientRect?.().width || 0;
        if (tab && width >= (isAuxOpen ? DOCK_MIN_SPLIT_WIDTH : DOCK_MIN_SOLO_SPLIT_WIDTH)) {
          const toggle = !isAuxOpen && findDockAuxToggle(split, home);
          if (isAuxOpen || toggle) {
            if (!canPerformBackgroundHostAction()) {
              pendingStudioDockSync = true;
              return;
            }
            homeTabRequest = { home, split };
            pinnedDock.prevAuxOpen = isAuxOpen;
            if (isAuxOpen && activeTabId) pinnedDock.lastNonStudioTabId = activeTabId;
            if (toggle) toggle.click();
            if (!isStudioActiveTab) tab.click();
          }
        }
      }
      return;
    }

    ensureDockToggleListeners();

    const now = Date.now();
    const prevTab = pinnedDock.prevActiveTabId;
    const prevAuxOpen = pinnedDock.prevAuxOpen;
    if (activeTabId && !isStudioActiveTab) {
      pinnedDock.lastNonStudioTabId = activeTabId;
      pinnedDock.auxCloseAttempted = false;
      pinnedDock.bounceAt = 0;
      if (pinnedDock.pendingHostAction && pinnedDock.pendingHostAction.type !== 'close_aux') {
        pinnedDock.pendingHostAction = null;
      }
    }
    if (!isAuxOpen) {
      pinnedDock.auxCloseAttempted = false;
      pinnedDock.userForcedAuxOpen = false;
      pinnedDock.pendingHostAction = null;
      if (prevAuxOpen) pinnedDock.userToggledAuxAt = 0;
    }
    if (pinnedDock.pendingHostAction && now - pinnedDock.pendingHostAction.startedAt >= 1500) {
      pinnedDock.pendingHostAction = null;
    }
    pinnedDock.prevActiveTabId = activeTabId;
    pinnedDock.prevAuxOpen = isAuxOpen;

    const recentUserAuxToggle = now - pinnedDock.userToggledAuxAt < 1500;
    if (isAuxOpen && !prevAuxOpen && recentUserAuxToggle) {
      pinnedDock.userForcedAuxOpen = true;
      pinnedDock.userToggledAuxAt = 0;
    }

    // If user explicitly re-entered Claude Studio (e.g. via Plugins -> Claude Studio)
    // while the pinned dock was collapsed, expand the pinned dock instead of yielding.
    const reenteredStudio = isAuxOpen && isStudioActiveTab && (
      (prevTab && prevTab !== RIGHT_PANE_TARGETS.studio.tabId) ||
      (!prevAuxOpen && !recentUserAuxToggle)
    );
    if (reenteredStudio && pinnedDock.collapsed) {
      pinnedDock.collapsed = false;
      try {
        localStorage.setItem(DOCK_COLLAPSED_KEY, '0');
      } catch {}
    }

    const activePendingHostAction =
      pinnedDock.pendingHostAction && now - pinnedDock.pendingHostAction.startedAt < 1500
        ? pinnedDock.pendingHostAction
        : null;

    let expectedSoloMode = !isAuxOpen || isStudioActiveTab;
    let plannedHostOp = null;
    if (isAuxOpen && isStudioActiveTab && strip) {
      if (activePendingHostAction) {
        expectedSoloMode = activePendingHostAction.type === 'close_aux';
        plannedHostOp = activePendingHostAction.type;
      } else {
        const otherTabBtn = findNonStudioTabButton(strip, pinnedDock.lastNonStudioTabId);
        const newTabBtn = strip.querySelector('[data-testid="side-panel-new-tab-button"]');
        const wasBlankNewTab = /^newTab__/i.test(pinnedDock.lastNonStudioTabId);

        if (!prevAuxOpen && !recentUserAuxToggle && !pinnedDock.userForcedAuxOpen) {
          expectedSoloMode = true;
          plannedHostOp = 'close_aux';
        } else if (otherTabBtn && typeof otherTabBtn.click === 'function') {
          expectedSoloMode = false;
          plannedHostOp = 'switch_tab';
        } else if (pinnedDock.userForcedAuxOpen || recentUserAuxToggle || (prevAuxOpen && wasBlankNewTab)) {
          expectedSoloMode = false;
          plannedHostOp = 'new_tab';
        } else {
          expectedSoloMode = true;
          plannedHostOp = 'close_aux';
        }
      }
    }

    const splitRect = typeof split.getBoundingClientRect === 'function' ? split.getBoundingClientRect() : null;
    if (tooNarrowForDock(splitRect?.width, expectedSoloMode, Boolean(home))) {
      teardownPinnedStudioDock();
      return;
    }

    let soloMode = expectedSoloMode;
    const hasPendingHostAction = Boolean(activePendingHostAction);
    if (isAuxOpen && isStudioActiveTab && strip && !hasPendingHostAction) {
      if (!canPerformBackgroundHostAction()) {
        if (plannedHostOp === 'close_aux' || plannedHostOp === 'switch_tab' || plannedHostOp === 'new_tab') {
          pendingStudioDockSync = true;
        }
      } else {
        const otherTabBtn = findNonStudioTabButton(strip, pinnedDock.lastNonStudioTabId);
        const newTabBtn = strip.querySelector('[data-testid="side-panel-new-tab-button"]');

        if (plannedHostOp === 'close_aux') {
          // Right sidebar was CLOSED and user clicked Plugins -> Claude Studio (or only redundant Studio tab remains):
          // stay in pinned solo mode and quietly close the native right sidebar back so it does not pop open.
          const toggleBtn = findDockAuxToggle(split, home);
          if (toggleBtn && typeof toggleBtn.click === 'function' && !pinnedDock.auxCloseAttempted) {
            pinnedDock.auxCloseAttempted = true;
            pinnedDock.pendingHostAction = { type: 'close_aux', startedAt: now };
            pinnedDock.internalToggleClick = true;
            try {
              toggleBtn.click();
            } catch {}
            pinnedDock.internalToggleClick = false;
            const nextAuxOpen = auxPane ? auxPane.getAttribute('data-aux-pane-open') === 'true' : false;
            pinnedDock.prevAuxOpen = nextAuxOpen;
            if (!nextAuxOpen) {
              pinnedDock.auxCloseAttempted = false;
              pinnedDock.pendingHostAction = null;
            }
          }
        } else if (plannedHostOp === 'switch_tab' && otherTabBtn && typeof otherTabBtn.click === 'function') {
          // Right sidebar was already open (or user toggled it open) and another non-Studio tab exists ->
          // bounce back to keep 3-column mode intact without showing a duplicate Studio tab.
          if (now - pinnedDock.bounceAt >= 250) {
            pinnedDock.bounceAt = now;
            pinnedDock.pendingHostAction = { type: 'switch_tab', startedAt: now };
            try {
              otherTabBtn.click();
            } catch {}
            const refreshedTabId = strip.getAttribute('data-active-tab-id') || '';
            if (refreshedTabId && refreshedTabId !== RIGHT_PANE_TARGETS.studio.tabId) {
              pinnedDock.lastNonStudioTabId = refreshedTabId;
              pinnedDock.prevActiveTabId = refreshedTabId;
              pinnedDock.pendingHostAction = null;
              soloMode = false;
            }
          }
        } else if (plannedHostOp === 'new_tab') {
          // User explicitly toggled open the right native aux pane (or was viewing the blank new tab):
          // never swallow the right blank panel; open Antigravity's native New Tab if available.
          soloMode = false;
          if (newTabBtn && typeof newTabBtn.click === 'function' && now - pinnedDock.bounceAt >= 250) {
            pinnedDock.bounceAt = now;
            pinnedDock.pendingHostAction = { type: 'new_tab', startedAt: now };
            try {
              newTabBtn.click();
            } catch {}
            const refreshedTabId = strip.getAttribute('data-active-tab-id') || '';
            if (refreshedTabId && refreshedTabId !== RIGHT_PANE_TARGETS.studio.tabId) {
              pinnedDock.lastNonStudioTabId = refreshedTabId;
              pinnedDock.prevActiveTabId = refreshedTabId;
              pinnedDock.pendingHostAction = null;
            }
          }
        }
      }
    }

    pinnedDock.soloMode = soloMode;
    pinnedDock.auxMaximized = isAuxPaneMaximized(split);

    const dockEl = ensurePinnedDockElement();
    if (pinnedDock.splitEl !== split) {
      detachDockSplitListeners();
      pinnedDock.splitEl = split;
      const isDirectSplitLayoutTransition = (ev) => {
        const tgt = ev?.target;
        if (!tgt || (tgt !== split && tgt.parentElement !== split)) return false;
        const prop = String(ev?.propertyName || '').toLowerCase();
        return !prop || /^(?:width|max-width|min-width|flex|transform|left|right|inset|padding)/i.test(prop);
      };
      pinnedDock.splitTransitionStart = (ev) => {
        if (isDirectSplitLayoutTransition(ev)) trackDockTransition(650);
      };
      pinnedDock.splitTransitionEnd = (ev) => {
        if (isDirectSplitLayoutTransition(ev)) {
          scheduleDockPositionSync();
          if (!pinnedDock.soloMode) notifyHostAuxReposition();
        }
      };
      split.addEventListener?.('transitionstart', pinnedDock.splitTransitionStart, true);
      split.addEventListener?.('transitionend', pinnedDock.splitTransitionEnd, true);

      if (typeof ResizeObserver === 'function') {
        try {
          const ro = new ResizeObserver(() => {
            if (pinnedDock.splitEl) syncDockSplitMetrics(pinnedDock.splitEl);
            scheduleDockPositionSync();
          });
          ro.observe(split);
          if (split.firstElementChild) ro.observe(split.firstElementChild);
          ro.observe(pinnedDock.bodyEl);
          pinnedDock.resizeObserver = ro;
        } catch {}
      }
    }

    // React can replace the overlay without replacing the split on route changes.
    if (pinnedDock.resizeObserver && pinnedDock.observedOverlay !== found.overlay) {
      if (pinnedDock.observedOverlay) pinnedDock.resizeObserver.unobserve?.(pinnedDock.observedOverlay);
      pinnedDock.resizeObserver.observe(found.overlay);
      pinnedDock.observedOverlay = found.overlay;
    }

    if (dockEl.parentElement !== split) {
      const nativeChildren = Array.from(split.children || []).filter(
        (ch) => !ch.classList?.contains('ag-cs-pinned-dock')
      );
      const insertBeforeEl = nativeChildren.length >= 2 ? nativeChildren[1] : null;
      if (insertBeforeEl && typeof split.insertBefore === 'function') {
        split.insertBefore(dockEl, insertBeforeEl);
      } else {
        split.appendChild(dockEl);
      }
    }

    applyPinnedDockStateToDom({ preFound: found });
  }

  function flushPendingDockHostActions() {
    if (runtime.destroyed || !canPerformBackgroundHostAction()) return;
    const deferredConvoKey = pendingPinRightPaneConvoKey;
    const hadPendingDockSync = pendingStudioDockSync;
    pendingPinRightPaneConvoKey = null;
    pendingStudioDockSync = false;
    if (deferredConvoKey) {
      syncPinRightPane(deferredConvoKey);
    }
    if (hadPendingDockSync) {
      syncPinnedStudioDock();
    }
  }

  return {
    openRightSidecarPane, openStudioPane, getStudioCommandFrame, syncPinRightPane, pinnedDock,
    flushPendingDockHostActions,
    detachAllThemeSyncIframes, detachAllConvoSyncIframes, teardownPinnedStudioDock,
    syncAllStudioIframesHostTheme, syncAllStudioIframesHostFocus, notifyStudioIframesActivityHint, syncStudioActivityDomHint, ensureHostThemeBodyObserved, ensureHostThemeObserver,
    teardownHostThemeObserver, onWindowHostThemeMessage, invalidateHostSidecarPluginsCache,
    discoverHostSidecarPlugins, isSidecarCurrentlyActive, openSidebarSidecar,
    getPinnedToolbarPlugins, hydrateToolbarPluginIcons, reconcileToolbarPluginIcons, togglePinnedSidecarPlugin,
    toggleToolbarPluginPin, syncPluginsSubmenuPinButtons, findActiveTitlebarToolbar,
    teardownToolbarPinnedPlugins, syncToolbarPinnedPlugins, setPinnedDockCollapsed,
    syncPinnedStudioDock,
    get toolbarPinGroupEl() { return toolbarPinGroupEl; },
  };
});
