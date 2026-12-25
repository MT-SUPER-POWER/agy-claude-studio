(function (root, attachActiveRuntime) {
  // Each injected bundle hands its factories to this mount closure exactly once.
  const parts = root.__agCsRuntimeParts;
  delete root.__agCsRuntimeParts;
  function getParts() {
    if (parts) return parts;
    return require('./cdp').RUNTIME_PARTS.filter(file => file.startsWith('runtime/')).map(file => require('./' + file));
  }

  const RENDERER_DEFAULTS = /*__AG_CS_RENDERER_DEFAULTS__*/ null;
  const STORAGE_SETTINGS_KEY = 'agClaudeStyle.settings.v1';
  const STORAGE_FILE_CFG_KEY = 'agClaudeStyle.lastFileConfig.v1';
  const STORAGE_DEFAULT_FLIP_KEY = 'agClaudeStyle.defaultFlipDormantV1';
  const TOOLBAR_PLUGIN_ICONS_KEY = 'agCsToolbarPluginIconsV1';
  const TOOLBAR_SIDECAR_ID_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+$/;
  const NON_LOCAL_SETTINGS = new Set([
    '_d',
    'binding',
    'codeHash',
    'pollIntervalMs',
    'pinnedPluginIcons',
    'i18nOptOutSelectors',
    'periodicOverride',
    'i18nPackOverride',
    'i18nPackHash',
  ]);

  function filterLocalSettings(obj) {
    const out = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    for (const key of Object.keys(obj)) {
      if (!NON_LOCAL_SETTINGS.has(key)) out[key] = obj[key];
    }
    return out;
  }

  function isSafePluginIconSrc(src) {
    if (typeof src !== 'string') return false;
    const s = src.trim();
    if (!s || s.length > 96 * 1024) return false;
    return /^data:image\/(?:svg\+xml|png|webp|jpeg|jpg|gif|x-icon);/i.test(s) || /^https?:\/\//i.test(s);
  }

  function normalizePinnedToolbarIds(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const s = typeof item === 'string' ? item.trim().replace(/\/+$/, '') : '';
      if (!s || s.length > 120 || !TOOLBAR_SIDECAR_ID_RE.test(s)) continue;
      if (s.split('/').some((seg) => !seg || seg === '.' || seg === '..') || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= 12) break;
    }
    return out;
  }

  function retainPinnedIcons(previousIcons, pins) {
    const result = {};
    if (!previousIcons || typeof previousIcons !== 'object') return result;
    const normalizedPins = normalizePinnedToolbarIds(pins);
    for (const id of normalizedPins) {
      if (Object.hasOwn(previousIcons, id) && isSafePluginIconSrc(previousIcons[id])) {
        result[id] = previousIcons[id].trim();
      }
    }
    return result;
  }

  function prunePinnedIconsForConfig(targetCfg) {
    if (!targetCfg || typeof targetCfg !== 'object') return targetCfg;
    const pins = normalizePinnedToolbarIds(targetCfg.pinnedToolbarPlugins);
    targetCfg.pinnedPluginIcons = pins.length
      ? retainPinnedIcons(targetCfg.pinnedPluginIcons, pins)
      : {};
    return targetCfg;
  }

  function decodeRendererDelta(previous, wire, expectedHash) {
    if (!RENDERER_DEFAULTS) return null;
    if (
      !wire ||
      typeof wire !== 'object' ||
      Array.isArray(wire) ||
      wire._d !== 1 ||
      !expectedHash ||
      wire.codeHash !== expectedHash
    ) {
      return null;
    }

    const next = {};
    for (const [key, defaultValue] of Object.entries(RENDERER_DEFAULTS)) {
      const value =
        Object.hasOwn(wire, key) && wire[key] !== undefined
          ? wire[key]
          : defaultValue;
      next[key] = Array.isArray(value) ? [...value] : value;
    }

    next.binding = previous?.binding;
    next.codeHash = expectedHash;

    next.i18nOptOutSelectors = Array.isArray(wire.i18nOptOutSelectors)
      ? [...wire.i18nOptOutSelectors]
      : [];
    next.periodicOverride = wire.periodicOverride || null;
    next.i18nPackOverride = wire.i18nPackOverride || null;
    next.i18nPackHash =
      next.i18nPackOverride && typeof wire.i18nPackHash === 'string'
        ? wire.i18nPackHash
        : '';

    if (next.compactPreset !== 'custom') {
      next.compactCustomText = '';
    }

    const pins = normalizePinnedToolbarIds(next.pinnedToolbarPlugins);
    if (pins.length === 0) {
      next.pinnedPluginIcons = {};
    } else {
      next.pinnedPluginIcons = retainPinnedIcons(previous?.pinnedPluginIcons, pins);
    }

    return next;
  }

  function clearPersistedToolbarPluginIconsIfEmpty(effectiveCfg) {
    if (normalizePinnedToolbarIds(effectiveCfg?.pinnedToolbarPlugins).length > 0) return;
    try {
      if (localStorage.getItem(TOOLBAR_PLUGIN_ICONS_KEY) === null) return;
      if (typeof localStorage.removeItem === 'function') {
        localStorage.removeItem(TOOLBAR_PLUGIN_ICONS_KEY);
      } else {
        localStorage.setItem(TOOLBAR_PLUGIN_ICONS_KEY, '{}');
      }
    } catch {}
  }

  function loadSettings(base) {
    const finalize = (result) => {
      if (result.compactPreset !== 'custom') result.compactCustomText = '';
      prunePinnedIconsForConfig(result);
      return result;
    };
    try {
      const cleanBase = filterLocalSettings(base);
      const baseJson = JSON.stringify(cleanBase);
      const prevBaseJson = localStorage.getItem(STORAGE_FILE_CFG_KEY);
      let saved = {};
      try {
        const rawSaved = JSON.parse(localStorage.getItem(STORAGE_SETTINGS_KEY) || '{}');
        if (rawSaved && typeof rawSaved === 'object' && !Array.isArray(rawSaved)) {
          saved = filterLocalSettings(rawSaved);
        }
      } catch {}
      const defaultFlipMigrated = localStorage.getItem(STORAGE_DEFAULT_FLIP_KEY) === '1';
      if (prevBaseJson && prevBaseJson !== baseJson) {
        // 3-way diff merge: only keys modified externally in config.json override saved UI state.
        let prevBase = {};
        try {
          const parsedPrev = JSON.parse(prevBaseJson);
          if (parsedPrev && typeof parsedPrev === 'object' && !Array.isArray(parsedPrev)) {
            prevBase = filterLocalSettings(parsedPrev);
          }
        } catch {}
        const sameConfigVal = (a, b) => {
          if (a === b) return true;
          if (a && b && typeof a === 'object' && typeof b === 'object') {
            try {
              return JSON.stringify(a) === JSON.stringify(b);
            } catch {}
          }
          return false;
        };
        const merged = { ...saved };
        // Added defaults or the one-shot 3-key false -> true default-flip bundle must not wake a dormant local profile,
        // while an explicit single-key edit before migration still wakes the runtime via normal 3-way merge.
        const added = ['smartRenameMenu', 'workingDots', 'sidebarPolish', 'windowUnreadBadge'].filter(
          key => prevBase[key] === undefined && saved[key] !== true && cleanBase[key] === true
        );
        const isDefaultFlipBundle = !defaultFlipMigrated
          && ['sidebarPolish', 'windowUnreadBadge', 'hudPolish'].every(
            key => prevBase[key] === false && cleanBase[key] === true
          );
        const flipped = isDefaultFlipBundle
          ? ['sidebarPolish', 'windowUnreadBadge'].filter(key => saved[key] !== true)
          : [];
        const suppressed = [...new Set([...added, ...flipped])];
        if (suppressed.length) {
          const legacyBase = { ...prevBase };
          for (const key of suppressed) legacyBase[key] = false;
          if (!isAllFeaturesDisabled(legacyBase) && isAllFeaturesDisabled({ ...legacyBase, ...saved })) {
            for (const key of suppressed) {
              prevBase[key] = true; // A newly introduced or flipped default is not an explicit off -> on edit.
              merged[key] = false;
            }
          }
        }
        for (const key of Object.keys(cleanBase)) {
          if (!sameConfigVal(prevBase[key], cleanBase[key])) {
            merged[key] = cleanBase[key];
          }
        }
        try {
          // Commit merged settings BEFORE advancing lastFileConfig so a partial-write failure
          // never leaves lastFileConfig ahead of stale settings on the next identical refresh.
          localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(merged));
          localStorage.setItem(STORAGE_FILE_CFG_KEY, baseJson);
          if (!defaultFlipMigrated) localStorage.setItem(STORAGE_DEFAULT_FLIP_KEY, '1');
        } catch {}
        return finalize({ ...base, ...merged });
      }
      if (!prevBaseJson) {
        try {
          localStorage.setItem(STORAGE_FILE_CFG_KEY, baseJson);
        } catch {}
      }
      if (!defaultFlipMigrated) {
        try {
          localStorage.setItem(STORAGE_DEFAULT_FLIP_KEY, '1');
        } catch {}
      }
      return finalize({ ...base, ...saved });
    } catch {
      return finalize({ ...base });
    }
  }

  function isAllFeaturesDisabled(cfg) {
    // Child settings (ripple, placeholder, page translation, translation depth, effort accent, HUD children under
    // usageStatsEnabled, compact preset/text and pinned IDs) have no independent renderer lifecycle when their parent
    // toggle is off. Schema/launcher/channel/polling settings alone likewise need no renderer hooks.
    return cfg.language === 'en' && cfg.palette === 'host' && cfg.homeLayout === 'off' &&
      cfg.stepTimelineStyle === 'off' && cfg.mascot === 'off' && cfg.logoInk === 'host' &&
      cfg.pinRightPane === 'off' && cfg.effortSliderStyle === 'off' &&
      cfg.compactChatLayout !== true && cfg.windowUnreadBadge !== true &&
      cfg.sidebarPolish !== true && cfg.sidebarEmptyCollapse !== true &&
      cfg.sidebarExtensionsSection !== true && cfg.smartRenameMenu !== true &&
      cfg.workingDots !== true &&
      ['glassEffect', 'composerRestyle', 'workedForSummary', 'usageStatsEnabled', 'smoothCaret',
        'sidebarRestyle', 'sidebarCompact', 'compactEnhance', 'periodicSelector', 'orchestratorSwitch',
        'fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu',
        'conversationFork', 'toolbarPluginPin', 'geminiLoader', 'quotaAutoRetry',
        'thoughtTranslate'].every(key => cfg[key] === false);
  }

  // Self-contained: cdp.js embeds this same sweep when no live controller survives.
  function clearRuntimeDom() {
    try { globalThis[Symbol.for('ag-cs.branch-edit-cleanup')]?.(); } catch {}
    // The registered cleanup survives a lost controller and removes only the owned title Text.
    globalThis[Symbol.for('ag-cs.window-unread-cleanup')]?.();
    try { globalThis[Symbol.for('ag-cs.dock-width-cleanup')]?.(); } catch {}
    const attrs = `
      data-ag-cs-bot-key data-ag-cs-cache-key data-ag-cs-caret-host data-ag-cs-caret-typing
      data-ag-cs-caret-visible data-ag-cs-cjk data-ag-cs-composer data-ag-cs-convo-crab data-ag-cs-crab-anchor
      data-ag-cs-crab-lifted data-ag-cs-crab-tucked data-ag-cs-chat-mode data-ag-cs-dock-aux-max data-ag-cs-dock-chat-mode data-ag-cs-dock-dragging
      data-ag-cs-dock-hidden data-ag-cs-dock-hidden-tab data-ag-cs-dock-inset data-ag-cs-dock-open data-ag-cs-dock-solo
      data-ag-cs-cache-ttl data-ag-cs-footer-layout data-ag-cs-ring-order
      data-ag-cs-docked-slot data-ag-cs-effort data-ag-cs-effort-accent data-ag-cs-effort-slider
      data-ag-cs-fork data-ag-cs-fork-tip-owned data-ag-cs-forked data-ag-cs-forked-title
      data-ag-cs-fx-glass data-ag-cs-fx-glow data-ag-cs-fx-media data-ag-cs-fx-scrollbar data-ag-cs-fx-terminal
      data-ag-cs-fx-voice data-ag-cs-gemini-loader data-ag-cs-gemini-loader-host data-ag-cs-glass
      data-ag-cs-glass-search data-ag-cs-has-compact-pill data-ag-cs-has-effort data-ag-cs-has-glyph data-ag-cs-has-hud-widgets
      data-ag-cs-has-periodic data-ag-cs-has-pin data-ag-cs-orch-compact data-ag-cs-orch-trigger-icon data-ag-cs-orch-menu-icon data-ag-cs-orch-menu-item data-ag-cs-orch-icon data-ag-cs-effort-docked data-ag-cs-effort-dock-hidden data-ag-cs-effort-tier data-ag-cs-hint-kind data-ag-cs-home data-ag-cs-home-crab-tips
      data-ag-cs-home-ripple data-ag-cs-home-sheet data-ag-cs-host-theme data-ag-cs-hud-compact data-ag-cs-hud-polish data-ag-cs-turn-heat
      data-ag-cs-compact-key data-ag-cs-compact-state data-ag-cs-compact-dock data-ag-cs-ctx-dock
      data-ag-cs-i18n-ignore data-ag-cs-i18n-yield data-ag-cs-in-home data-ag-cs-inline-model-wrap data-ag-cs-lang
      data-ag-cs-logo-ink data-ag-cs-native-quiet data-ag-cs-native-ctx-pct data-ag-cs-native-ctx-level data-ag-cs-native-ctx-ring data-ag-cs-quota-ring-style data-ag-cs-palette data-ag-cs-periodic
      data-ag-cs-periodic-open data-ag-cs-pin-sidecar data-ag-cs-placeholder data-ag-cs-pt-key
      data-ag-cs-queued data-ag-cs-quota-actions data-ag-cs-quota-banner data-ag-cs-quota-body
      data-ag-cs-quota-chat-card data-ag-cs-quota-close data-ag-cs-quota-head data-ag-cs-quota-head-has-close
      data-ag-cs-quota-mode data-ag-cs-quota-no-icon data-ag-cs-quota-plans-hidden data-ag-cs-quota-retry
      data-ag-cs-quota-retry-mode data-ag-cs-quota-slim-active data-ag-cs-quota-slot data-ag-cs-quota-summary
      data-ag-cs-quota-title data-ag-cs-quota-trim-turn data-ag-cs-quota-typea-hidden data-ag-cs-quota-unwrap
      data-ag-cs-rim data-ag-cs-ring-key data-ag-cs-sidebar data-ag-cs-sidebar-compact data-ag-cs-sidebar-glass data-ag-cs-sidebar-glass-clarity data-ag-cs-sidecar-id
      data-ag-cs-tree-row data-ag-cs-project-active data-ag-cs-empty-project data-ag-cs-empty-placeholder
      data-ag-cs-smart-rename-current data-ag-cs-smooth-caret data-ag-cs-stats-key data-ag-cs-step-body data-ag-cs-step-icon
      data-ag-cs-step-timeline data-ag-cs-compact-chat data-ag-cs-compact-plan-src data-ag-cs-collapsed-last-turn data-ag-cs-duplicate-style data-ag-cs-style data-ag-cs-takeover data-ag-cs-thought-scroll
      data-ag-cs-tool-counts data-ag-cs-top-key data-ag-cs-turn-key data-ag-cs-wf-row-summary data-ag-cs-wf-summary data-ag-cs-wf-text
      data-ag-cs-working-dots data-ag-cs-working-dots-host data-ag-cs-working-dots-native-icon
    `.trim().split(/\s+/);
    const strip = el => {
      if (!el) return;
      for (const name of el.getAttributeNames?.() || attrs) {
        if (name.startsWith('data-ag-cs-') && el.hasAttribute?.(name)) el.removeAttribute(name);
      }
    };
    // A marker can be cloned by the host. Only reset the exact CSSStyleSheet we changed.
    const duplicateSheetKey = Symbol.for('ag-cs.duplicate-style-sheet');
    // React can also drop the marker without replacing its sheet.
    document.querySelectorAll('style').forEach(el => {
      if (el[duplicateSheetKey]) {
        el[duplicateSheetKey].disabled = false;
        delete el[duplicateSheetKey];
      }
      if (el.hasAttribute('data-ag-cs-duplicate-style')) el.removeAttribute('data-ag-cs-duplicate-style');
    });
    document.querySelectorAll('[data-ag-cs-fork-tip-owned="1"]').forEach(el => {
      el.removeAttribute('title');
      el.removeAttribute('data-ag-cs-fork-tip-owned');
    });
    document.querySelectorAll('[data-ag-cs-docked-slot], [data-ag-cs-dock-hidden]').forEach(slot => {
      if (slot.parentElement?.getAttribute?.('data-testid') === 'sidecar-iframe-slot') return;
      for (const edge of ['left', 'top', 'width', 'height']) {
        slot.parentElement?.style?.removeProperty?.('--ag-cs-dock-slot-' + edge);
      }
    });
    const stripHost = el => {
      strip(el);
      // React owns the slot's inline style. Only the parent holds our overlay variables.
      if (el.getAttribute?.('data-testid') === 'sidecar-iframe-slot') return;
      for (const prop of ['--ag-cs-rim-color', '--ag-cs-crab-lift', '--ag-cs-effort-cut', '--ag-cs-orch-ico-left',
        '--ag-cs-snow-top', '--ag-cs-snow-bottom', '--ag-cs-frost-top', '--ag-cs-frost-bottom',
        '--ag-cs-dock-w', '--ag-cs-dock-solo-pr', '--ag-cs-dock-inset-top', '--ag-cs-split-w',
        '--ag-cs-dock-slot-left', '--ag-cs-dock-slot-top', '--ag-cs-dock-slot-width', '--ag-cs-dock-slot-height',
        '--ag-cs-sidebar-glass-alpha', '--ag-cs-sidebar-glass-filter']) {
        el.style?.removeProperty?.(prop);
      }
    };
    if (document.documentElement) stripHost(document.documentElement);
    const taggedHosts = attrs.map(name => '[' + name + ']');
    taggedHosts.push('[style*="--ag-cs-"]'); // An interrupted teardown may already have cleared the marker.
    document.querySelectorAll(taggedHosts.join(', ')).forEach(stripHost);
    for (const selector of ['.ag-cs-effort-badge', '.ag-cs-thought-orig-hidden', '.ag-cs-compact-plan-src-hidden']) {
      document.querySelectorAll(selector).forEach(el => el.classList.remove(selector.slice(1)));
    }
    const nodes = document.querySelectorAll(`
      style#ag-cs-aurora-theme-css, style#ag-token-hud-style, .ag-cs-pinned-dock, .ag-cs-dock-toolbar-btn,
      .ag-cs-sidebar-extensions, .ag-cs-toolbar-pin-group, .ag-cs-toolbar-pin-btn, .ag-cs-menu-pin-btn, .ag-cs-home-panel-seat,
      .ag-cs-ripple-host, .ag-cs-ripple-canvas, .ag-cs-crab, .ag-cs-crab-hat, .ag-cs-crab-hat-burst, .ag-cs-working-dots, .ag-cs-inline-stats, .ag-cs-periodic-trigger,
      .ag-cs-orch-switch, .ag-cs-effort-switch, .ag-cs-ps-backdrop, .ag-cs-ps-drawer, .ag-cs-context-ring, .ag-cs-um-ctx-proxy,
      .ag-cs-native-compact, .ag-cs-compact-pill, .ag-cs-ctx-popover, .ag-cs-effort-popover, .ag-cs-smooth-caret, .ag-cs-compact-hint, .ag-cs-compact-plan-card, .ag-cs-turn-bar,
      .ag-cs-hud-top-bar, .ag-cs-quota-floating-tip, .ag-cs-hud-bottom-bar, .ag-cs-hud-rim-progress, .ag-cs-hud-footer-chip,
      .ag-cs-thought-tr-bar, .ag-cs-thought-tr-btn, .ag-cs-thought-tr-box, .ag-cs-quota-retry-wrap,
      .ag-cs-quota-chat-card, #ag-cs-settings-sec, #ag-cs-theme-selector, #ag-cs-theme-dropdown,
      .ag-th-top-bar, .ag-th-bottom-bar, .ag-th-rim-progress, .ag-th-footer-chip, .ag-th-popover,
      .ag-th-turn-bar, .ag-th-reopen-pill, .ag-cs-home-panel, .ag-cs-page-translate-btn, .ag-cs-file-menu,
      .ag-cs-file-toast, .ag-cs-branch-recovery, .ag-cs-branch-edit, .ag-cs-fork-btn, .ag-cs-fork-toast, .ag-cs-smart-rename-item, .ag-cs-smart-rename-toast, .ag-cs-script-chat-card, #ag-cs-periodic-dynamic, #ag-cs-periodic-dynamic-css
    `);
    nodes.forEach(el => el.remove());
    const shadow = document.getElementById?.('ag-usage-monitor-capsule')?.shadowRoot;
    (shadow?.getElementById?.('ag-cs-um-split-css') || shadow?.querySelector?.('#ag-cs-um-split-css'))?.remove();
    return nodes.length;
  }

  function mount(bootstrapConfig, overrideConfig) {
    let initialConfig = bootstrapConfig;
    const hash = bootstrapConfig?.codeHash || '';
    if (
      overrideConfig &&
      typeof overrideConfig === 'object' &&
      !Array.isArray(overrideConfig) &&
      hash &&
      overrideConfig.codeHash === hash
    ) {
      if (overrideConfig._d === 1) {
        const decoded = decodeRendererDelta(bootstrapConfig, overrideConfig, hash);
        if (decoded) initialConfig = decoded;
      } else if (!Object.hasOwn(overrideConfig, '_d')) {
        initialConfig = {
          ...bootstrapConfig,
          ...overrideConfig,
          binding: bootstrapConfig.binding,
          codeHash: hash,
        };
      }
    }

    const sidecarCore = globalThis.__agCsSidecarCore;
    if (sidecarCore && typeof location !== 'undefined' && sidecarCore.isSidecarLocation(location)) {
      return sidecarCore.mountSidecar(initialConfig, decodeRendererDelta);
    }

    const VERSION = 2;
    const CODE_HASH = initialConfig?.codeHash || '';
    if (window.__agTokenHud) {
      try {
        window.__agTokenHud.destroy();
      } catch {}
      delete window.__agTokenHud;
    }
    document
      .querySelectorAll(
        '#ag-token-hud-style, .ag-th-top-bar, .ag-th-bottom-bar, .ag-th-rim-progress, .ag-th-footer-chip, .ag-th-popover, .ag-th-turn-bar, .ag-th-reopen-pill'
      )
      .forEach((n) => n.remove());

    if (
      window.__agClaudeStudio &&
      window.__agClaudeStudio.version === VERSION &&
      typeof window.__agClaudeStudio.refreshDelta === 'function' &&
      (!CODE_HASH || window.__agClaudeStudio.codeHash === CODE_HASH)
    ) {
      window.__agClaudeStudio.refreshConfig(initialConfig);
      return;
    }
    if (Array.isArray(globalThis.__agCsCleanups)) {
      while (globalThis.__agCsCleanups?.length) {
        const fn = globalThis.__agCsCleanups.pop();
        try {
          if (typeof fn === 'function') fn();
        } catch {}
      }
    }
    if (window.__agClaudeStudio) {
      try {
        window.__agClaudeStudio.destroy();
      } catch {}
      delete window.__agClaudeStudio;
    }
    if (window.__agClaudeStyle) {
      try {
        window.__agClaudeStyle.destroy();
      } catch {}
      delete window.__agClaudeStyle;
    }

    if (window.__agCsI18n && typeof window.__agCsI18n.destroy === 'function') {
      try {
        window.__agCsI18n.destroy();
      } catch {}
      delete window.__agCsI18n;
    }

    let base = { ...initialConfig };
    let cfg = loadSettings(base);
    let active = null;
    let disposed = false;
    const controller = { version: VERSION, codeHash: CODE_HASH, refreshConfig, refreshDelta, destroy };

    function detachActiveRuntime() {
      if (!active) return;
      const previous = active;
      active = null;
      for (const name of Object.keys(previous.api)) delete controller[name];
      const cleanups = globalThis.__agCsCleanups;
      const index = cleanups?.indexOf(destroy) ?? -1;
      if (index >= 0) {
        cleanups.splice(index, 1);
        if (!cleanups.length) delete globalThis.__agCsCleanups;
      }
      try { previous.destroy(); } finally {
        clearRuntimeDom();
        previous.restoreTitleBar();
      }
    }

    function pruneBasePinnedIcons(pins) {
      const normalized = normalizePinnedToolbarIds(pins);
      base.pinnedPluginIcons = normalized.length
        ? retainPinnedIcons(base.pinnedPluginIcons, normalized)
        : {};
    }

    function reconcile() {
      if (isAllFeaturesDisabled(cfg)) {
        prunePinnedIconsForConfig(cfg);
        if (!normalizePinnedToolbarIds(cfg.pinnedToolbarPlugins).length) {
          pruneBasePinnedIcons([]);
        }
        clearPersistedToolbarPluginIconsIfEmpty(cfg);
        detachActiveRuntime();
      } else if (!active) {
        // A fresh generation isolates delayed host promises and feature caches from reactivation.
        active = attachActiveRuntime(base, cfg, STORAGE_SETTINGS_KEY, reconcile, getParts(), pruneBasePinnedIcons);
        (globalThis.__agCsCleanups ||= []).push(destroy);
        Object.assign(controller, active.api);
        active.start();
      } else {
        active.refresh(cfg);
      }
    }

    function refreshDelta(wire) {
      if (disposed) return false;
      const rebuilt = decodeRendererDelta(base, wire, CODE_HASH);
      if (!rebuilt) return false;
      base = rebuilt;
      cfg = loadSettings(base);
      reconcile();
      return true;
    }

    function refreshConfig(next) {
      if (disposed) return;
      if (next && typeof next === 'object') {
        if (Object.hasOwn(next, '_d')) {
          return refreshDelta(next);
        }
        base = { ...base, ...next };
        cfg = loadSettings(base);
      } else {
        try {
          const rawSaved = JSON.parse(localStorage.getItem(STORAGE_SETTINGS_KEY) || '{}');
          if (rawSaved && typeof rawSaved === 'object' && !Array.isArray(rawSaved)) {
            cfg = { ...cfg, ...filterLocalSettings(rawSaved) };
          }
        } catch {}
        if (cfg.compactPreset !== 'custom') cfg.compactCustomText = '';
        prunePinnedIconsForConfig(cfg);
        pruneBasePinnedIcons(cfg.pinnedToolbarPlugins);
      }
      reconcile();
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      detachActiveRuntime();
      if (window.__agClaudeStudio === controller) delete window.__agClaudeStudio;
    }

    window.__agClaudeStudio = controller;
    if (isAllFeaturesDisabled(cfg)) {
      prunePinnedIconsForConfig(cfg);
      if (!normalizePinnedToolbarIds(cfg.pinnedToolbarPlugins).length) {
        pruneBasePinnedIcons([]);
      }
      clearPersistedToolbarPluginIconsIfEmpty(cfg);
      try { globalThis[Symbol.for('ag-cs.pdf-measure-guard')]?.(); } catch {}
      clearRuntimeDom();
    } else reconcile();
  }

  if (typeof module === 'object' && module.exports) module.exports = Object.assign(mount, { clearRuntimeDom, isAllFeaturesDisabled });
  else root.__agCsUiMain = mount;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (initialConfig, cfg, STORAGE_SETTINGS_KEY, reconcile, factories, pruneBasePinnedIcons) {
  function setAttrIfChanged(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }
  function removeAttrIfPresent(el, name) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  }
  // Mutable bindings stay with their owner. Accessors keep refresh and teardown in sync.
  const runtime = {
    initialConfig, STORAGE_SETTINGS_KEY, reconcile, pruneBasePinnedIcons, ensureSettingsSection, scheduleSync, onStoreChanged,
    setAttrIfChanged, removeAttrIfPresent,
    get cfg() { return cfg; },
    get submitSyncTimers() { return submitSyncTimers; },
  };
  for (const createPart of factories) {
    Object.defineProperties(runtime, Object.getOwnPropertyDescriptors(createPart(runtime)));
  }
  const {
    periodicCore, quotaRetryCore, nodeContains, getEffectivePalette, domTranslator,
    clockCleanups, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame,
    cancelAnimationFrame, snapshotWaiters, getLang, uiText, cleanupLegacyAuroraArtifacts,
    invalidateEffortCutCache, cancelPendingEffortBadgeRaf, isEffortSliderEnabled,
    syncWindowsTitleBarOverlay, onWindowFocusTitleBar, applyRootAttrs, sameCascadeId,
    ensureHooks, unwatchAllAgentStateProviders, resolveCascadeId, usageRecords, findHomeRoot, findHomeGreeting,
    refreshUsageRollup, syncGreeting, restoreGreetings, unmountPanelSeat, renderHomePanel,
    motionReduced, unmountRipple, syncRipple, activeTrajCache, resolveCardConvoData,
    closeContextPopover, formatCompactK, clearQuotaFeedback, getQuotaManualCooldown,
    syncPassiveQuotaCache, getRingTelemetryForCard, teardownCompactGuideHints, fillBtwCommand,
    findHostReduxStore, resolveActiveConversationIdForHost, getSideQuestionsState,
    cancelSideQuestionRestore, openSideQuestion, fillCompactCommand,
    syncCompactPlanCards, teardownCompactPlanCards,
    renderContextPopoverContent, positionPopoverAboveAnchor, openContextPopover, stepCrab,
    clearCrabPress, syncCrabVisibility, unmountCrab, syncWorkingDotsVisibility, unmountWorkingDots,
    hasMountedWorkingDots, isWorkingDotsScopeNode, isInsideWorkingDotsHost, clearTurnBadges, hideQuotaTip,
    closeDetachedHudOverlays, closeEffortPopover, refreshOpenEffortPopover,
    positionEffortPopover, openEffortPopover, closePeriodicSelector,
    refreshOpenPeriodicSelector, isModelButtonLocked, openPeriodicSelector,
    syncOrchestratorMenuIcons, clearOrchMenuIcons, clearAllOrchTriggers,
    teardownSmoothCarets, queueSmoothCaret, cleanupUsageMonitorFooterSplit,
    openRightSidecarPane, openStudioPane, pinnedDock, flushPendingDockHostActions, detachAllThemeSyncIframes,
    detachAllConvoSyncIframes, teardownPinnedStudioDock, syncAllStudioIframesHostFocus,
    ensureHostThemeObserver,
    teardownHostThemeObserver, onWindowHostThemeMessage, invalidateHostSidecarPluginsCache,
    getPinnedToolbarPlugins, hydrateToolbarPluginIcons, reconcileToolbarPluginIcons, togglePinnedSidecarPlugin,
    toggleToolbarPluginPin, syncPluginsSubmenuPinButtons, findActiveTitlebarToolbar,
    teardownToolbarPinnedPlugins, syncToolbarPinnedPlugins, setPinnedDockCollapsed,
    syncLeftSidebar, teardownLeftSidebar, onEmptyProjectClick,
    syncPinnedStudioDock, syncStudioActivityDomHint, syncComposers, teardownNativeContext, teardownSeasonalOverlays, SETTINGS_SEC_ID, teardownPageTranslate,
    syncPluginDetailTranslateButton, pendingThoughtTranslates, createThoughtCancelledError,
    isThoughtTranslateEnabled, handleThoughtTriggerClick, flushPendingThoughtAutoExpand, teardownThoughtAutoExpand,
    hasActiveThoughtTranslateState, syncThoughtTranslateButtons, teardownThoughtTranslate,
    getThoughtTranslateSummary, quotaRetryEntries, cleanupAllQuotaSlimBanners,
    onDocQuotaCompositionStart, onDocQuotaCompositionEnd, isQuotaEntryActive,
    disarmQuotaRetryEntry, checkQuotaRetryConversationSwitches, cancelQuotaRetryForComposer,
    clearStreamStepVisuals, clearWorkedForSummaries, syncStreamStepVisuals,
    syncWorkedForSummaries, syncConversationStyles, noteConversationStyleMutations, syncQuotaAutoRetry, teardownQuotaAutoRetry, refreshFileMenus, handleFileMenuResult,
    clearFileLinkToast, closeFileLinkMenu, onDocContextMenu,
    isOwnPluginNode, syncForkedSidebarRows, teardownConversationFork,
    syncConversationForkButtons, syncSmartRenameMenu, teardownSmartRename, closeScriptOutputCard, showScriptOutputInChat,
  } = runtime;

  function ensureSettingsSection() {
    const legacy = document.getElementById(SETTINGS_SEC_ID);
    if (legacy) legacy.remove();
  }

  // ── Main Synchronization Loop & Global Event Handlers ──────────────────
  const OBSERVER_SYNC_MIN_GAP_MS = 120;
  let syncQueued = false;
  let syncTimer = null;
  let syncIsRaf = false;
  let observerSyncTimer = null;
  let lastRunSyncAt = 0;

  function cancelScheduledSync() {
    if (observerSyncTimer !== null) {
      clearTimeout(observerSyncTimer);
      observerSyncTimer = null;
    }
    if (syncTimer === null) return;
    try {
      if (syncIsRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(syncTimer);
      } else {
        clearTimeout(syncTimer);
      }
    } catch {}
    syncTimer = null;
    syncQueued = false;
  }

  const GEMINI_LOADER_SPIN_SEL =
    'svg.animate-spin[width="32"], svg.animate-spin[width="40"], svg.animate-spin[width="48"], svg.animate-spin[width="64"]';
  const taggedGeminiLoaderHosts = new Set();

  function syncGeminiLoaderHosts() {
    if (cfg.geminiLoader === false) {
      for (const host of Array.from(taggedGeminiLoaderHosts)) {
        try {
          host.removeAttribute('data-ag-cs-gemini-loader-host');
        } catch {}
        taggedGeminiLoaderHosts.delete(host);
      }
      return;
    }
    const nextHosts = new Set();
    if (typeof document.querySelectorAll === 'function') {
      const svgs = document.querySelectorAll(GEMINI_LOADER_SPIN_SEL);
      for (let i = 0; i < svgs.length; i += 1) {
        const parent = svgs[i]?.parentElement;
        if (parent && parent !== document.body && parent !== document.documentElement) {
          nextHosts.add(parent);
          if (parent.getAttribute('data-ag-cs-gemini-loader-host') !== '1') {
            parent.setAttribute('data-ag-cs-gemini-loader-host', '1');
          }
          taggedGeminiLoaderHosts.add(parent);
        }
      }
    }
    for (const host of Array.from(taggedGeminiLoaderHosts)) {
      if (!host.isConnected || !nextHosts.has(host)) {
        try {
          host.removeAttribute('data-ag-cs-gemini-loader-host');
        } catch {}
        taggedGeminiLoaderHosts.delete(host);
      }
    }
  }

  const GLASS_SEARCH_INPUT_SEL = 'input[data-testid="history-search-input"], input[data-testid="customizations-search"]';
  const taggedGlassSearchHosts = new Set();
  const taggedHomeSheets = new Set();
  const taggedHomeCrabTips = new Set();

  function syncGlassSearchHosts() {
    if (cfg.glassEffect === false) {
      for (const host of Array.from(taggedGlassSearchHosts)) {
        try {
          host.removeAttribute('data-ag-cs-glass-search');
        } catch {}
        taggedGlassSearchHosts.delete(host);
      }
      return;
    }
    const nextHosts = new Set();
    if (typeof document.querySelectorAll === 'function') {
      const searchInputs = document.querySelectorAll(GLASS_SEARCH_INPUT_SEL);
      for (let i = 0; i < searchInputs.length; i += 1) {
        const p = searchInputs[i]?.parentElement;
        if (p && p !== document.body && p !== document.documentElement) {
          nextHosts.add(p);
          if (p.getAttribute?.('data-ag-cs-glass-search') !== '1') {
            p.setAttribute('data-ag-cs-glass-search', '1');
          }
          taggedGlassSearchHosts.add(p);
        }
      }
    }
    for (const host of Array.from(taggedGlassSearchHosts)) {
      if (!host.isConnected || !nextHosts.has(host)) {
        try {
          host.removeAttribute('data-ag-cs-glass-search');
        } catch {}
        taggedGlassSearchHosts.delete(host);
      }
    }
  }

  // Virtualized sidebar rows that show a project glyph get a JS-maintained flag so the stylesheet
  // never needs a `:has([data-project-glyph])` re-evaluated on every recycled row.
  const taggedGlyphRows = new Set();
  function syncSidebarGlyphRows() {
    if (cfg.sidebarRestyle === false) {
      for (const row of Array.from(taggedGlyphRows)) {
        try {
          row.removeAttribute('data-ag-cs-has-glyph');
        } catch {}
        taggedGlyphRows.delete(row);
      }
      return;
    }
    if (typeof document.querySelectorAll !== 'function') return;
    const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    const seen = new Set();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const has = typeof row.querySelector === 'function' && Boolean(row.querySelector('[data-project-glyph]'));
      if (has) {
        seen.add(row);
        if (row.getAttribute?.('data-ag-cs-has-glyph') !== '1') row.setAttribute('data-ag-cs-has-glyph', '1');
        taggedGlyphRows.add(row);
      } else if (row.hasAttribute?.('data-ag-cs-has-glyph')) {
        row.removeAttribute('data-ag-cs-has-glyph');
      }
    }
    for (const row of Array.from(taggedGlyphRows)) {
      if (!row.isConnected || !seen.has(row)) {
        try {
          row.removeAttribute('data-ag-cs-has-glyph');
        } catch {}
        taggedGlyphRows.delete(row);
      }
    }
  }

  function syncHomeSheetAttr(home) {
    const nextSheets = new Set();
    const nextCrabTips = new Set();
    const needHomeSheet = getEffectivePalette() !== 'host' || cfg.homeLayout !== 'off';
    if (needHomeSheet && home) {
      const sheet = typeof home?.closest === 'function' ? home.closest('.agy-sheet') : null;
      if (sheet) {
        nextSheets.add(sheet);
        if (sheet.getAttribute?.('data-ag-cs-home-sheet') !== '1') {
          sheet.setAttribute('data-ag-cs-home-sheet', '1');
        }
        // Reuse only the ripple positioning and greeting rules on the fallback sheet;
        // the legacy flex-column layout is not a verified part of that skeleton.
        if (sheet === home && !home.classList?.contains?.('agy-home')) {
          if (!sheet.hasAttribute('data-ag-cs-in-home')) sheet.setAttribute('data-ag-cs-in-home', '1');
        } else if (sheet.hasAttribute('data-ag-cs-in-home')) sheet.removeAttribute('data-ag-cs-in-home');
        taggedHomeSheets.add(sheet);
      }
      if (cfg.homeLayout === 'studio' && home.classList?.contains?.('agy-home') && home.querySelector('.ag-cs-crab')) {
        const homeChildren = Array.from(home.children || []);
        for (let j = 0; j < homeChildren.length; j += 1) {
          const wrap = homeChildren[j];
          if (!wrap || wrap.tagName !== 'DIV' || wrap.classList?.contains?.('ag-cs-ripple-host')) continue;
          const firstCol = wrap.firstElementChild;
          if (!firstCol || firstCol.tagName !== 'DIV') continue;
          const colChildren = Array.from(firstCol.children || []);
          const hasPopulatedTips = colChildren.some(
            (c) => c && c.tagName === 'DIV' && c.classList?.contains?.('mt-auto') && c.childElementCount > 0
          );
          if (hasPopulatedTips) {
            nextCrabTips.add(firstCol);
            if (firstCol.getAttribute?.('data-ag-cs-home-crab-tips') !== '1') {
              firstCol.setAttribute('data-ag-cs-home-crab-tips', '1');
            }
            taggedHomeCrabTips.add(firstCol);
          }
        }
      }
    }
    for (const sheet of Array.from(taggedHomeSheets)) {
      if (!sheet.isConnected || !nextSheets.has(sheet)) {
        try {
          sheet.removeAttribute('data-ag-cs-home-sheet');
          sheet.removeAttribute('data-ag-cs-in-home');
        } catch {}
        taggedHomeSheets.delete(sheet);
      }
    }
    for (const col of Array.from(taggedHomeCrabTips)) {
      if (!col.isConnected || !nextCrabTips.has(col)) {
        try {
          col.removeAttribute('data-ag-cs-home-crab-tips');
        } catch {}
        taggedHomeCrabTips.delete(col);
      }
    }
  }

  function runSync() {
    if (runtime.destroyed) return;
    lastRunSyncAt = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    if (
      runtime.openEffortPop &&
      (!runtime.openEffortPop.isConnected ||
        !runtime.openEffortAnchor ||
        !runtime.openEffortAnchor.isConnected ||
        (runtime.openEffortModelBtn && !runtime.openEffortModelBtn.isConnected))
    ) {
      closeEffortPopover();
    }
    applyRootAttrs();
    syncGeminiLoaderHosts();
    syncGlassSearchHosts();
    const home = findHomeRoot();
    syncHomeSheetAttr(home);
    syncSidebarGlyphRows();
    const greeting = findHomeGreeting(home);
    syncGreeting(Boolean(greeting), greeting);
    if (greeting && cfg.homeLayout === 'studio') {
      renderHomePanel();
    } else {
      unmountPanelSeat();
    }
    syncRipple(home);
    syncQuotaAutoRetry();
    syncStreamStepVisuals();
    syncWorkedForSummaries();
    syncComposers(home);
    syncOrchestratorMenuIcons();
    syncCompactPlanCards();
    // A composer or its top bar may disappear in this very sync.
    closeDetachedHudOverlays();
    syncPinnedStudioDock();
    syncStudioActivityDomHint();
    syncToolbarPinnedPlugins();
    syncPluginsSubmenuPinButtons();
    syncPluginDetailTranslateButton();
    syncThoughtTranslateButtons();
    syncConversationForkButtons();
    syncSmartRenameMenu();
    syncForkedSidebarRows();
    syncLeftSidebar();
    ensureSettingsSection();
  }

  function scheduleSync() {
    if (runtime.destroyed || syncQueued) return;
    if (observerSyncTimer !== null) {
      clearTimeout(observerSyncTimer);
      observerSyncTimer = null;
    }
    syncQueued = true;
    if (!document.hidden && typeof requestAnimationFrame === 'function') {
      syncIsRaf = true;
      syncTimer = requestAnimationFrame(() => {
        syncTimer = null;
        syncQueued = false;
        runSync();
      });
    } else {
      syncIsRaf = false;
      syncTimer = setTimeout(() => {
        syncTimer = null;
        syncQueued = false;
        runSync();
      }, 50);
    }
  }

  function scheduleObserverSync() {
    if (runtime.destroyed || syncQueued || observerSyncTimer !== null) return;
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    const elapsed = now - lastRunSyncAt;
    if (elapsed >= OBSERVER_SYNC_MIN_GAP_MS) {
      scheduleSync();
      return;
    }
    observerSyncTimer = setTimeout(() => {
      observerSyncTimer = null;
      if (!runtime.destroyed) scheduleSync();
    }, Math.max(16, Math.ceil(OBSERVER_SYNC_MIN_GAP_MS - elapsed)));
  }

  function onStoreChanged() {
    checkQuotaRetryConversationSwitches();
    if (runtime.sideQuestionRestoreActive) {
      const liveCid = resolveActiveConversationIdForHost('', findHostReduxStore());
      if (
        runtime.sideQuestionRestoreActive.conversationId &&
        liveCid &&
        !sameCascadeId(liveCid, runtime.sideQuestionRestoreActive.conversationId)
      ) {
        cancelSideQuestionRestore();
      }
    }
    const { changed: quotaChanged } = syncPassiveQuotaCache();
    if (quotaChanged) {
      if (runtime.openPopover && runtime.openPopover.isConnected) {
        const card = runtime.openPopoverAnchor?.closest?.('.surface-composer-card');
        const latest = runtime.openPopover._agCsRenderedData || resolveCardConvoData(card, null);
        renderContextPopoverContent(runtime.openPopover, latest, runtime.openPopoverCascadeId);
        if (runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
          positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
        }
      }
      if (runtime.openPsDrawer && runtime.openPsDrawer.isConnected && typeof runtime.openPsDrawer._agCsRefreshContent === 'function') {
        runtime.openPsDrawer._agCsRefreshContent();
      }
    }
    if (cfg.homeLayout === 'studio') {
      if (findHomeRoot()) {
        void runtime.refreshLocalConversationFiles?.(false);
        refreshUsageRollup(false);
      } else {
        setTimeout(() => {
          if (!runtime.destroyed && cfg.homeLayout === 'studio') void runtime.ensurePersistentUsageCacheLoaded?.();
        }, 0);
      }
    }
    scheduleSync();
  }

  let allowNativeModelMenuDepth = 0;

  function withNativeModelMenuBypass(modelBtn, fn) {
    allowNativeModelMenuDepth += 1;
    if (modelBtn) {
      try {
        modelBtn._agCsAllowNativeModelMenu = true;
      } catch {}
    }
    try {
      return typeof fn === 'function' ? fn() : undefined;
    } finally {
      allowNativeModelMenuDepth = Math.max(0, allowNativeModelMenuDepth - 1);
      if (modelBtn) {
        try {
          delete modelBtn._agCsAllowNativeModelMenu;
        } catch {}
      }
    }
  }

  function isNativeModelMenuBypassed(ev, modelBtn) {
    if (allowNativeModelMenuDepth > 0) return true;
    if (ev && ev._agCsAllowNativeModelMenu === true) return true;
    if (modelBtn && modelBtn._agCsAllowNativeModelMenu === true) return true;
    return false;
  }

  function findClickedEffortBadge(ev) {
    if (!isEffortSliderEnabled()) return null;
    const t = ev?.target;
    if (!t || !t.closest) return null;
    const badge = t.closest('[data-testid="model-selector-trigger"] .ag-cs-effort-badge, [data-testid="model-selector-trigger"] [data-ag-cs-effort]');
    if (!badge) return null;
    const modelBtn = badge.closest('[data-testid="model-selector-trigger"]');
    if (modelBtn && modelBtn.getAttribute('data-ag-cs-effort-docked') === '1') return null;
    if (isModelButtonLocked(modelBtn)) return null;
    return badge;
  }

  function findInterceptedModelTrigger(ev) {
    if (cfg.periodicSelector === false || !periodicCore) return null;
    if (ev && typeof ev.button === 'number' && ev.button !== 0) return null;
    const t = ev?.target;
    if (!t || !t.closest) return null;
    const modelBtn = t.closest('[data-testid="model-selector-trigger"]');
    if (!modelBtn) return null;
    if (
      isEffortSliderEnabled() &&
      modelBtn.getAttribute('data-ag-cs-effort-docked') !== '1' &&
      t.closest('[data-testid="model-selector-trigger"] .ag-cs-effort-badge, [data-testid="model-selector-trigger"] [data-ag-cs-effort]')
    ) {
      return null;
    }
    if (isNativeModelMenuBypassed(ev, modelBtn)) return null;
    return modelBtn;
  }

  function openPeriodicFromModelTrigger(modelBtn, opts = {}) {
    if (!modelBtn || isModelButtonLocked(modelBtn)) return;
    openPeriodicSelector(null, modelBtn, opts);
  }

  function onDocPointerDown(ev) {
    const effortBadge = findClickedEffortBadge(ev);
    if (effortBadge) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
      return;
    }
    if (runtime.openPopover && !nodeContains(runtime.openPopover, ev.target) && (!runtime.openPopoverAnchor || !nodeContains(runtime.openPopoverAnchor, ev.target))) {
      closeContextPopover();
    }
    if (runtime.openEffortPop && !nodeContains(runtime.openEffortPop, ev.target) && (!runtime.openEffortAnchor || !nodeContains(runtime.openEffortAnchor, ev.target))) {
      closeEffortPopover();
    }
    if (runtime.openFileMenu && !nodeContains(runtime.openFileMenu, ev.target)) {
      closeFileLinkMenu();
    }
    const interceptedModelBtn = findInterceptedModelTrigger(ev);
    if (interceptedModelBtn) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
      return;
    }
    if (runtime.crabState.root) {
      runtime.crabState.stage.quietSince = Date.now();
      if (runtime.crabState.stage.asleep) {
        runtime.crabState.stage.asleep = false;
        runtime.crabState.stage.waking = !motionReduced();
        stepCrab();
      }
    }
    if (runtime.anySmoothCaretVisible || (ev?.target?.closest && ev.target.closest('[data-testid="agent-input-box"]'))) {
      queueSmoothCaret(false);
    }
  }

  function onDocMouseDown(ev) {
    const effortBadge = findClickedEffortBadge(ev);
    if (effortBadge) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
      return;
    }
    const interceptedModelBtn = findInterceptedModelTrigger(ev);
    if (interceptedModelBtn) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
    }
  }

  const submitSyncTimers = new Set();

  function markUserSubmitted(sourceEl = null) {
    runtime.lastUserSubmitAt = Date.now();
    if (!runtime.quotaRetryInternalClick) {
      cancelQuotaRetryForComposer(sourceEl);
    }
    scheduleSync();
    for (const delay of [350, 1100]) {
      const id = setTimeout(() => {
        submitSyncTimers.delete(id);
        if (!runtime.destroyed) scheduleSync();
      }, delay);
      submitSyncTimers.add(id);
    }
  }

  function onDocClick(ev) {
    if (onEmptyProjectClick(ev)) return;
    handleThoughtTriggerClick(ev);
    const effortBadge = findClickedEffortBadge(ev);
    if (effortBadge) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
      const modelBtn = effortBadge.closest('[data-testid="model-selector-trigger"]');
      openEffortPopover(effortBadge, modelBtn);
      return;
    }
    const interceptedModelBtn = findInterceptedModelTrigger(ev);
    if (interceptedModelBtn) {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      ev.preventDefault();
      if (runtime.openEffortPop) closeEffortPopover();
      openPeriodicFromModelTrigger(interceptedModelBtn);
      return;
    }
    const modelBtn = ev?.target?.closest ? ev.target.closest('[data-testid="model-selector-trigger"]') : null;
    if (modelBtn) {
      if (runtime.openEffortPop) closeEffortPopover();
      if (cfg.composerRestyle !== false && cfg.orchestratorSwitch !== false && cfg.orchestratorCompactIcon === true) {
        scheduleSync();
      }
    }
    const submitBtn = ev?.target?.closest ? ev.target.closest('button') : null;
    if (submitBtn && !runtime.quotaRetryInternalClick) {
      if (quotaRetryEntries.has(submitBtn)) {
        disarmQuotaRetryEntry(quotaRetryEntries.get(submitBtn));
      } else if (quotaRetryEntries.size) {
        for (const entry of quotaRetryEntries.values()) {
          if (
            entry.mode === 'continue' &&
            isQuotaEntryActive(entry) &&
            (submitBtn === entry.closeBtn ||
              (entry.banner?.contains?.(submitBtn) && quotaRetryCore?.isQuotaCardCloseButton(submitBtn)))
          ) {
            disarmQuotaRetryEntry(entry);
          }
        }
      }
    }
    if (submitBtn && submitBtn.closest && submitBtn.closest('[data-testid="agent-input-box"]')) {
      const tid = String(submitBtn.getAttribute('data-testid') || '');
      const bType = String(submitBtn.getAttribute('type') || '');
      const aria = String(submitBtn.getAttribute('aria-label') || '');
      const title = String(submitBtn.getAttribute('title') || '');
      const btnText = String(submitBtn.textContent || '').trim();
      if (
        bType === 'submit' ||
        /send|submit/i.test(tid) ||
        /\b(?:send|submit)\b|发送|發送|傳送|送信/i.test(aria) ||
        /\b(?:send|submit)\b|发送|發送|傳送|送信/i.test(title) ||
        /^(?:send|submit|发送|發送|傳送|送信)$/i.test(btnText)
      ) {
        markUserSubmitted(submitBtn);
      }
    }
    if (
      ev?.target?.closest &&
      ev.target.closest(
        'button[data-testid="thinking-collapsible-trigger"], button[data-testid="tool-group-collapsible"], button[data-testid="worked-for-collapsible"], [data-step-index] .group.flex.items-center, [data-step-index] button, [data-step-index] [role="button"]'
      )
    ) {
      scheduleSync();
      const id = setTimeout(() => {
        submitSyncTimers.delete(id);
        if (!runtime.destroyed) scheduleSync();
      }, 45);
      submitSyncTimers.add(id);
    }
    if (
      ev?.target?.closest &&
      ev.target.closest('[data-side-panel-strip], [data-testid="toggle-aux-sidebar"]')
    ) {
      if (runtime.sideQuestionRestoreActive && !runtime.internalSideQuestionClick && !pinnedDock.internalToggleClick) {
        if (ev.target.closest('[data-testid="toggle-aux-sidebar"]')) {
          cancelSideQuestionRestore();
        } else {
          const tabEl = ev.target.closest('[data-tab-id], button, [role="tab"]');
          const clickedTabId =
            tabEl?.getAttribute?.('data-tab-id') ||
            tabEl?.closest?.('[data-tab-id]')?.getAttribute?.('data-tab-id') ||
            '';
          if (clickedTabId !== runtime.sideQuestionRestoreActive.tabId) {
            cancelSideQuestionRestore();
          }
        }
      }
      scheduleSync();
      const id = setTimeout(() => {
        submitSyncTimers.delete(id);
        if (!runtime.destroyed) scheduleSync();
      }, 60);
      submitSyncTimers.add(id);
    }
  }

  function onDocKeyDown(ev) {
    if (ev.key === 'Escape') {
      if (runtime.openPsDrawer) closePeriodicSelector();
      if (runtime.openPopover) closeContextPopover();
      if (runtime.openEffortPop) closeEffortPopover();
      if (runtime.openFileMenu) closeFileLinkMenu();
      return;
    }
    if (
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.isComposing &&
      (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'ArrowDown' || ev.key === 'ArrowUp')
    ) {
      const interceptedModelBtn = findInterceptedModelTrigger(ev);
      if (interceptedModelBtn) {
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        ev.preventDefault();
        if (ev.repeat) return;
        const keepOpen = ev.key === 'ArrowDown' || ev.key === 'ArrowUp';
        openPeriodicFromModelTrigger(interceptedModelBtn, { keepOpen });
        return;
      }
    }
    if (
      ev.key === 'Enter' &&
      !ev.shiftKey &&
      !ev.isComposing &&
      !isOwnPluginNode(ev.target) &&
      ev.target?.closest &&
      ev.target.closest('[data-testid="agent-input-box"]')
    ) {
      markUserSubmitted(ev.target);
    }
  }

  let popoverDraftRaf = 0;
  let popoverDraftTimer = 0;

  function flushLiveDraftPopoverUpdate() {
    popoverDraftRaf = 0;
    popoverDraftTimer = 0;
    if (runtime.destroyed || !runtime.openPopover || !runtime.openPopover.isConnected) return;
    const latest =
      activeTrajCache.get(runtime.openPopoverCascadeId)?.data ||
      runtime.openPopoverAnchor?.closest?.('.surface-composer-card')?._agCsLastData ||
      null;
    const card =
      runtime.openPopoverAnchor?.closest?.('.surface-composer-card') ||
      document.querySelector('[data-testid="agent-input-box"] .surface-composer-card');
    const { ring, draftEst } = getRingTelemetryForCard(card, latest);
    const draft = Number(draftEst.tokens || 0);
    const hasDraft = draft > 0;
    const isLowCtx = Boolean((latest?.calls > 0 || ring.usedTokens > 0) && ring.contextRemainingPct <= 20);
    const curLowCtxAttr = isLowCtx ? (ring.contextRemainingPct <= 10 ? 'danger' : 'warn') : '';
    const usedHero = runtime.openPopover.querySelector('[data-ag-live-used]');
    if (
      runtime.activeHudTab === 'breakdown' &&
      usedHero &&
      Boolean(runtime.openPopover._agCsHadDraft) === hasDraft &&
      (runtime.openPopover._agCsLowCtxAttr || '') === curLowCtxAttr
    ) {
      const lang = getLang();
      const ui = uiText(lang);
      const totalW = ring.maxTokens || 256000;
      const pctOf = (v) => Math.max(0, Math.min(100, (v / totalW) * 100)).toFixed(2);
      const remStr = `${formatCompactK(ring.remainingTokens)} / ${formatCompactK(totalW)} (${ring.contextRemainingPct.toFixed(1)}%)`;
      const usedStr = `${formatCompactK(ring.usedTokens)} (${ring.contextUsedPct.toFixed(1)}%)`;
      const remHero = runtime.openPopover.querySelector('[data-ag-live-rem-hero]');
      const draftSeg = runtime.openPopover.querySelector('[data-ag-live-draft-seg]');
      const kpiRemV = runtime.openPopover.querySelector('[data-ag-live-kpi-rem-v]');
      const kpiRemSub = runtime.openPopover.querySelector('[data-ag-live-kpi-rem-sub]');
      const draftLabel = runtime.openPopover.querySelector('[data-ag-live-draft-label]');
      const draftVal = runtime.openPopover.querySelector('[data-ag-live-draft-val]');
      const remVal = runtime.openPopover.querySelector('[data-ag-live-rem-val]');

      if (remHero) {
        remHero.style.color = ring.color;
        remHero.textContent = `${ui.remAvailLabel || 'Remaining'} ${remStr}`;
      }
      usedHero.textContent = `${ui.usedWord || 'Used'} ${usedStr}${hasDraft ? ` · ${ui.draftWord || 'Draft'} +${formatCompactK(draft)}` : ''}`;
      if (draftSeg) draftSeg.style.width = `${pctOf(draft)}%`;
      if (kpiRemV) {
        kpiRemV.style.color = ring.color;
        kpiRemV.innerHTML = `${formatCompactK(ring.remainingTokens)} <small>(${ring.contextRemainingPct.toFixed(1)}%)</small>`;
      }
      if (kpiRemSub) {
        kpiRemSub.textContent = `${ui.usedWord || 'Used'} ${formatCompactK(ring.usedTokens)} / ${formatCompactK(totalW)}`;
      }
      if (draftLabel) {
        draftLabel.textContent =
          typeof ui.liveDraftN === 'function' ? ui.liveDraftN(draftEst.chars) : `Live Draft (${draftEst.chars} chars)`;
      }
      if (draftVal) {
        draftVal.innerHTML = `${formatCompactK(draft)} <small>(${((draft / totalW) * 100).toFixed(1)}%)</small>`;
      }
      if (remVal) {
        remVal.innerHTML = `${formatCompactK(ring.remainingTokens)} <small>(${((ring.remainingTokens / totalW) * 100).toFixed(1)}%)</small>`;
      }
      return;
    }
    renderContextPopoverContent(runtime.openPopover, latest, runtime.openPopoverCascadeId);
    if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
  }

  function scheduleLiveDraftPopoverUpdate() {
    if (popoverDraftRaf || popoverDraftTimer || runtime.destroyed) return;
    if (typeof requestAnimationFrame === 'function') {
      popoverDraftRaf = requestAnimationFrame(flushLiveDraftPopoverUpdate);
    } else {
      popoverDraftTimer = setTimeout(flushLiveDraftPopoverUpdate, 16);
    }
  }

  function getFocusedComposerEditor() {
    const activeEl = document.activeElement;
    if (!activeEl || !activeEl.closest) return null;
    const ed = activeEl.closest('[data-testid="agent-input-box"] [contenteditable="true"]');
    return ed || null;
  }

  function onDocCaretEvent(ev) {
    const type = ev?.type || '';
    const isTyping = type === 'input' || type === 'keyup' || type === 'compositionupdate' || type === 'compositionend';
    const immediate = type === 'focusin' || type === 'mouseup' || type === 'transitionend';
    const activeEd = getFocusedComposerEditor();

    if (type === 'scroll') {
      if (runtime.quotaTip) hideQuotaTip();
      if (!activeEd) {
        if (runtime.anySmoothCaretVisible) queueSmoothCaret(false, false);
        return;
      }
      const target = ev?.target;
      const affectsEditor =
        target === document ||
        target === document.documentElement ||
        target === document.body ||
        target === activeEd ||
        (target && typeof target.contains === 'function' && target.contains(activeEd)) ||
        (typeof activeEd.contains === 'function' && activeEd.contains(target));
      if (!affectsEditor) return;
      queueSmoothCaret(false, false);
      return;
    }

    if (type === 'selectionchange' || type === 'keyup' || type === 'mouseup') {
      if (!activeEd && !runtime.anySmoothCaretVisible) return;
    }

    if (type === 'focusin') {
      const targetInInput = Boolean(ev?.target?.closest && ev.target.closest('[data-testid="agent-input-box"]'));
      if (!activeEd && !targetInInput && !runtime.anySmoothCaretVisible) return;
    }

    queueSmoothCaret(isTyping, immediate);
    if (type === 'input') {
      if (ev?.target?.closest && ev.target.closest('[data-testid="agent-input-box"]')) {
        scheduleSync();
      }
      if (runtime.openPopover && runtime.openPopover.isConnected) {
        scheduleLiveDraftPopoverUpdate();
      }
    }
  }

  function onDocTransitionEnd(ev) {
    if (ev?.target?.closest && ev.target.closest('[data-testid="agent-input-box"]')) {
      queueSmoothCaret(false, true);
    }
  }

  function onWindowResize() {
    if (runtime.destroyed || pinnedDock.dispatchingHostResize) return;
    hideQuotaTip();
    invalidateEffortCutCache();
    if (runtime.openFileMenu) closeFileLinkMenu();
    if (runtime.openPopover && runtime.openPopover.isConnected && runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
      positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
    }
    if (runtime.openEffortPop && runtime.openEffortPop.isConnected) {
      positionEffortPopover(runtime.openEffortPop, runtime.openEffortAnchor || runtime.openEffortModelBtn);
      if (runtime.openEffortPop && runtime.openEffortPop.isConnected && typeof runtime.openEffortPop._syncEffortKnob === 'function') {
        runtime.openEffortPop._syncEffortKnob(true);
      }
    }
    syncPinnedStudioDock();
    if (runtime.titleBarResizeTimer) clearTimeout(runtime.titleBarResizeTimer);
    runtime.titleBarResizeTimer = setTimeout(() => {
      runtime.titleBarResizeTimer = null;
      if (!runtime.destroyed) syncWindowsTitleBarOverlay(true);
    }, 180);
  }

  const SECONDARY_DOTS_PANE_SEL =
    '[data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]';
  const SECONDARY_DOTS_TEXT_SEL =
    '[data-testid="conversation-view"], [data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="agent-input-box"]';
  const SIDEBAR_CASCADE_EXCLUDE_SEL =
    '[data-testid="conversation-row-sidebar"], [data-testid="conversations-sidebar"]';

  function isEligibleGenericCascadeScope(el) {
    if (!el || typeof el.hasAttribute !== 'function' || !el.hasAttribute('data-cascade-id')) return false;
    if (el.matches?.('[data-testid="agent-input-box"], a, button, ' + SIDEBAR_CASCADE_EXCLUDE_SEL)) return false;
    if (typeof el.closest === 'function' && el.closest(SIDEBAR_CASCADE_EXCLUDE_SEL)) return false;
    return true;
  }

  function isDockStateAttrMutation(m) {
    if (!m || m.type !== 'attributes') return false;
    const attr = m.attributeName;
    if (
      attr !== 'src' && attr !== 'data-sidecar-id' && attr !== 'data-sidecar-url' &&
      attr !== 'data-aux-pane-open' &&
      attr !== 'data-active-tab-id' &&
      attr !== 'data-cascade-id' &&
      attr !== 'data-visible' &&
      attr !== 'data-split-overlaid' &&
      attr !== 'data-split-transition'
    ) {
      return false;
    }
    const targetEl = m.target && typeof m.target.closest === 'function' ? m.target : m.target?.parentElement;
    if (!targetEl || typeof targetEl.closest !== 'function') return false;
    if (attr === 'src') {
      return targetEl.tagName === 'IFRAME' && Boolean(targetEl.closest('[data-testid="sidecar-iframe-slot"]'));
    }
    if (attr === 'data-sidecar-id' || attr === 'data-sidecar-url') {
      return Boolean(targetEl.matches?.('[data-testid="sidecar-iframe-slot"]'));
    }
    if (attr === 'data-split-transition') {
      return Boolean(targetEl.matches?.('[data-testid="aux-pane-split"]'));
    }
    if (attr === 'data-split-overlaid') {
      return Boolean(targetEl.parentElement?.matches?.('[data-testid="aux-pane-split"]'));
    }
    if (attr === 'data-aux-pane-open') {
      return Boolean(
        targetEl.hasAttribute?.('data-aux-pane-open') ||
          targetEl.closest('[data-testid="aux-pane-split"], [data-aux-pane-open]')
      );
    }
    if (attr === 'data-cascade-id') {
      if (
        targetEl.matches?.('[data-testid="conversation-view"], [data-testid="agent-input-box"]') ||
        targetEl.closest('[data-testid="conversation-view"]')
      ) {
        return true;
      }
      if (cfg.workingDots !== false && !targetEl.closest(SIDEBAR_CASCADE_EXCLUDE_SEL)) {
        return Boolean(
          targetEl.matches?.(SECONDARY_DOTS_PANE_SEL) ||
            targetEl.closest(SECONDARY_DOTS_PANE_SEL) ||
            isWorkingDotsScopeNode?.(targetEl) ||
            isEligibleGenericCascadeScope(targetEl)
        );
      }
      return false;
    }
    if (attr === 'data-visible') {
      return Boolean(
        targetEl.matches?.('[data-testid="sidecar-iframe-slot"], [data-testid="conversation-view"]')
      );
    }
    return Boolean(
      targetEl.hasAttribute?.('data-side-panel-strip') ||
        targetEl.closest('[data-side-panel-strip], [data-testid="aux-pane-split"]')
    );
  }

  const IGNORED_HEAVY_WIDGET_SEL =
    '.monaco-editor, .xterm, .pdf-sdk-root, .pdf-viewport, [data-testid="artifact-pdf-view"], [data-testid="pdf-text-layer"], .pdf-sdk-root .textLayer, .pdf-viewport .textLayer, [data-testid="artifact-pdf-view"] .textLayer, .pdfViewer, .file-viewer-root, .code-line';

  function areAllNodesOwnPlugin(nodeList) {
    if (!nodeList || nodeList.length === 0) return true;
    for (let i = 0; i < nodeList.length; i += 1) {
      const n = nodeList[i];
      if (!n || !isOwnPluginNode(n)) return false;
    }
    return true;
  }

  const VIEW_MARKERS = '.agy-sheet, .agy-home, [data-testid="home-greeting"], [data-testid="conversation-view"], [data-testid="agent-input-box"]';
  function isViewVisibilityMutation(m) {
    if (m.attributeName !== 'hidden' && m.attributeName !== 'aria-hidden' && m.attributeName !== 'data-visible') {
      return false;
    }
    if (m.target?.matches?.(VIEW_MARKERS)) return true;
    if (cfg.workingDots !== false) {
      return Boolean(
        m.target?.matches?.(SECONDARY_DOTS_PANE_SEL) ||
          isWorkingDotsScopeNode?.(m.target) ||
          isEligibleGenericCascadeScope(m.target)
      );
    }
    return false;
  }

  function isTrackedHostClassMutation(m, targetEl) {
    if (m.attributeName !== 'class' || !targetEl || targetEl.nodeType !== 1) return false;
    const tag = String(targetEl.tagName || '').toLowerCase();
    if (targetEl.matches?.('.agy-home, .agy-sheet, .surface-composer-card, .agy-composer-footer')) return true;
    if (tag === 'svg' && cfg.geminiLoader !== false) {
      if (
        targetEl.classList?.contains?.('animate-spin') ||
        targetEl.parentElement?.getAttribute?.('data-ag-cs-gemini-loader-host') === '1'
      ) {
        return true;
      }
    }
    if (cfg.workingDots !== false) {
      if (
        targetEl.classList?.contains?.('animate-shimmer-text') ||
        isInsideWorkingDotsHost(targetEl)
      ) {
        return true;
      }
    }
    if (
      typeof targetEl.closest === 'function' &&
      targetEl.closest('[data-testid="agent-input-box"]') &&
      !targetEl.closest('[contenteditable="true"]')
    ) {
      if (
        targetEl.hasAttribute?.('data-ag-cs-queued') ||
        targetEl.hasAttribute?.('data-ag-cs-takeover') ||
        /queued|running|takeover|task/i.test(String(targetEl.getAttribute?.('data-testid') || ''))
      ) {
        return true;
      }
    }
    return false;
  }

  function isIgnorableMutation(m) {
    const targetEl = m.target && typeof m.target.closest === 'function' ? m.target : m.target?.parentElement;
    if (
      m.type === 'childList' &&
      targetEl &&
      typeof targetEl.closest === 'function' &&
      targetEl.closest(IGNORED_HEAVY_WIDGET_SEL) &&
      !targetEl.closest('[data-testid="agent-input-box"]')
    ) {
      return true;
    }
    if (isOwnPluginNode(m.target)) return true;
    if (m.type === 'attributes' && m.target !== document.body && m.target !== document.documentElement) {
      if (m.attributeName === 'aria-expanded' && cfg.smartRenameMenu !== false &&
          targetEl?.getAttribute?.('data-testid') === 'conversation-kebab') return false;
      if (m.attributeName === 'aria-expanded' &&
          cfg.composerRestyle !== false && cfg.orchestratorSwitch !== false && cfg.orchestratorCompactIcon === true &&
          targetEl?.getAttribute?.('data-testid') === 'model-selector-trigger') return false;
      if (m.attributeName === 'aria-expanded' && cfg.stepTimelineStyle !== 'off' &&
          targetEl?.getAttribute?.('data-testid') === 'worked-for-collapsible') return false;
      if (m.attributeName === 'data-open' &&
          targetEl?.getAttribute?.('data-testid') === 'holiday-hat-card-wrapper') return false;
      if (isViewVisibilityMutation(m) || isDockStateAttrMutation(m)) return false;
      if (cfg.sidebarEmptyCollapse && ['aria-expanded', 'aria-disabled', 'disabled'].includes(m.attributeName) &&
          targetEl?.matches?.('button[data-testid="project-header"]')) return false;
      if (cfg.sidebarPolish && ['data-selected', 'aria-current', 'aria-selected'].includes(m.attributeName) &&
          targetEl?.matches?.('[data-testid="conversation-row-sidebar"]')) return false;
      if (m.attributeName === 'disabled' && cfg.conversationFork !== false && targetEl?.tagName === 'FIELDSET') {
        return false;
      }
      return !isTrackedHostClassMutation(m, targetEl);
    }
    if (m.type === 'characterData') {
      if (cfg.workingDots !== false && isInsideWorkingDotsHost(targetEl)) return false;
      if (!targetEl || typeof targetEl.closest !== 'function') return true;
      if (cfg.workingDots !== false) {
        return !targetEl.closest(SECONDARY_DOTS_TEXT_SEL);
      }
      return !targetEl.closest('[data-testid="conversation-view"], [data-testid="agent-input-box"]');
    }
    if (m.type === 'childList') {
      if (
        (m.addedNodes?.length || m.removedNodes?.length) &&
        areAllNodesOwnPlugin(m.addedNodes) &&
        areAllNodesOwnPlugin(m.removedNodes)
      ) {
        return true;
      }
    }
    return false;
  }

  let dockSyncHandle = 0;
  let dockSyncIsRaf = false;
  let dockSyncQueued = false;
  function cancelScheduledDockSync() {
    if (dockSyncHandle) {
      if (dockSyncIsRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(dockSyncHandle);
      } else {
        clearTimeout(dockSyncHandle);
      }
      dockSyncHandle = 0;
    }
    dockSyncIsRaf = false;
    dockSyncQueued = false;
  }
  function scheduleDockSync() {
    if (runtime.destroyed || dockSyncQueued || syncQueued) return;
    dockSyncQueued = true;
    if (!document.hidden && typeof requestAnimationFrame === 'function') {
      dockSyncIsRaf = true;
      dockSyncHandle = requestAnimationFrame(() => {
        dockSyncHandle = 0;
        dockSyncIsRaf = false;
        dockSyncQueued = false;
        syncPinnedStudioDock();
        syncToolbarPinnedPlugins();
        if (cfg.sidebarExtensionsSection) syncLeftSidebar();
      });
    } else {
      dockSyncIsRaf = false;
      dockSyncHandle = setTimeout(() => {
        dockSyncHandle = 0;
        dockSyncQueued = false;
        syncPinnedStudioDock();
        syncToolbarPinnedPlugins();
        if (cfg.sidebarExtensionsSection) syncLeftSidebar();
      }, 50);
    }
  }

  function isPluginUiMutation(m) {
    if (!m || m.type === 'characterData') return false;
    const sel = '[role="menu"], [role="dialog"], [role="switch"], [data-testid*="plugin"]';
    const checkNode = (n) => {
      if (!n || n.nodeType !== 1) return false;
      try {
        if (typeof n.matches === 'function' && n.matches(sel)) return true;
        if (typeof n.closest === 'function' && n.closest(sel)) return true;
      } catch {}
      return false;
    };
    if (checkNode(m.target)) return true;
    if (m.type === 'childList') {
      const lists = [m.addedNodes, m.removedNodes];
      for (const list of lists) {
        if (!list) continue;
        const cap = Math.min(list.length || 0, 8);
        for (let i = 0; i < cap; i += 1) {
          if (checkNode(list[i])) return true;
        }
      }
    }
    return false;
  }

  let charDataThrottleTimer = null;
  const CARET_DECORATOR_SEL = '[data-lexical-decorator], [contenteditable="false"]';
  function nodeListHasCaretDecorator(list) {
    if (!list || list.length === 0) return false;
    for (let i = 0; i < list.length; i += 1) {
      const n = list[i];
      if (!n || n.nodeType !== 1) continue;
      if (n.hasAttribute?.('data-lexical-decorator') || n.getAttribute?.('contenteditable') === 'false') return true;
      if (typeof n.querySelector === 'function' && n.querySelector(CARET_DECORATOR_SEL)) return true;
    }
    return false;
  }
  // Inline decorator chips (`/` pills, Quote chips) mounting/unmounting inside the composer move the
  // caret without a selectionchange: re-measure so the glide caret does not keep a stale position.
  function noteCaretDecoratorMutation(m) {
    if (cfg.smoothCaret === false || m.type !== 'childList') return;
    if (!(m.addedNodes && m.addedNodes.length) && !(m.removedNodes && m.removedNodes.length)) return;
    const host = m.target && m.target.nodeType === 1 ? m.target : m.target?.parentElement;
    if (!host || isOwnPluginNode(host)) return;
    if (typeof host.closest !== 'function' || !host.closest('[data-testid="agent-input-box"]')) return;
    if (!nodeListHasCaretDecorator(m.addedNodes) && !nodeListHasCaretDecorator(m.removedNodes)) return;
    queueSmoothCaret(false, false);
  }
  const observer = new MutationObserver((mutations) => {
    if (runtime.destroyed || mutations.length === 0) return;
    noteConversationStyleMutations(mutations);
    // Also handle a host removal inside our own HUD, before ignoring plugin mutations.
    closeDetachedHudOverlays();
    let hasRelevant = false;
    let hasNonCharData = false;
    let hasDockAttrOnly = false;
    let shouldInvalidatePluginCache = false;
    for (let i = 0; i < mutations.length; i += 1) {
      const m = mutations[i];
      if (isIgnorableMutation(m)) continue;
      noteCaretDecoratorMutation(m);
      if (!shouldInvalidatePluginCache && isPluginUiMutation(m)) {
        shouldInvalidatePluginCache = true;
      }
      if (isDockStateAttrMutation(m)) {
        if (m.attributeName === 'data-cascade-id' || isViewVisibilityMutation(m)) {
          hasRelevant = true;
          hasNonCharData = true;
        }
        hasDockAttrOnly = true;
        if (m.attributeName === 'data-visible' || m.attributeName === 'data-aux-pane-open' || m.attributeName === 'data-active-tab-id') {
          invalidateEffortCutCache();
        }
        if (runtime.sideQuestionRestoreActive && m.target) {
          if (m.attributeName === 'data-active-tab-id') {
            const curTab = m.target.getAttribute('data-active-tab-id') || '';
            if (curTab === runtime.sideQuestionRestoreActive.tabId) {
              runtime.sideQuestionRestoreActive.sawTargetActive = true;
            } else if (curTab && curTab !== runtime.sideQuestionRestoreActive.tabId) {
              cancelSideQuestionRestore();
            }
          } else if (m.attributeName === 'data-aux-pane-open') {
            const auxOpen = m.target.getAttribute('data-aux-pane-open');
            if (auxOpen === 'false' && runtime.sideQuestionRestoreActive.sawTargetActive) {
              cancelSideQuestionRestore();
            }
          }
        }
        continue;
      }
      hasRelevant = true;
      if (m.type !== 'characterData') {
        hasNonCharData = true;
        if (shouldInvalidatePluginCache || i >= 64) break;
      }
    }
    if (shouldInvalidatePluginCache) {
      invalidateHostSidecarPluginsCache();
    }
    if (hasRelevant && hasNonCharData) {
      cancelScheduledDockSync();
      if (hasDockAttrOnly) {
        scheduleSync();
      } else {
        scheduleObserverSync();
      }
      return;
    }
    if (hasDockAttrOnly) {
      scheduleDockSync();
    }
    if (!hasRelevant) return;
    if (!charDataThrottleTimer) {
      charDataThrottleTimer = setTimeout(() => {
        charDataThrottleTimer = null;
        if (!runtime.destroyed) scheduleObserverSync();
      }, 250);
    }
  });

  const DOC_LISTENERS = [
    ['pointerdown', onDocPointerDown],
    ['mousedown', onDocMouseDown],
    ['click', onDocClick],
    ['contextmenu', onDocContextMenu],
    ['keydown', onDocKeyDown],
    ['keyup', onDocCaretEvent],
    ['mouseup', onDocCaretEvent],
    ['input', onDocCaretEvent],
    ['selectionchange', onDocCaretEvent],
    ['focusin', onDocCaretEvent],
    ['focusout', onDocCaretEvent],
    ['scroll', onDocCaretEvent],
    ['compositionstart', onDocQuotaCompositionStart],
    ['compositionupdate', onDocCaretEvent],
    ['compositionend', onDocCaretEvent],
    ['compositionend', onDocQuotaCompositionEnd],
    ['transitionend', onDocTransitionEnd],
  ];

  let pollTimer = null;
  let activePollMs = 0;
  let coreTornDown = false;
  function teardownCore() {
    if (coreTornDown) return;
    coreTornDown = true;
    cancelReady();
    runtime.destroyed = true;
    runtime.syncSystemPaletteListener();
    runtime.teardownWindowUnreadBadge();
    clearOrchMenuIcons?.();
    clearAllOrchTriggers?.();
    for (const finish of snapshotWaiters) finish();
    for (const clear of clockCleanups) clear();
    cancelScheduledSync();
    cancelScheduledDockSync();
    cancelPendingEffortBadgeRaf();
    detachAllConvoSyncIframes();
    detachAllThemeSyncIframes();
    teardownHostThemeObserver();
    runtime.cachedHostReduxStore = null;
    runtime.cachedHostReduxRootEl = null;
    runtime.cachedHostReduxProviderFiber = null;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    activePollMs = 0;
    if (runtime.titleBarResizeTimer) {
      clearTimeout(runtime.titleBarResizeTimer);
      runtime.titleBarResizeTimer = null;
    }
    if (charDataThrottleTimer) {
      clearTimeout(charDataThrottleTimer);
      charDataThrottleTimer = null;
    }
    if (runtime.storeDebounce) {
      clearTimeout(runtime.storeDebounce);
      runtime.storeDebounce = null;
    }
    for (const id of submitSyncTimers) clearTimeout(id);
    submitSyncTimers.clear();
    for (const entry of activeTrajCache.values()) {
      if (entry && entry.refetchTimer) {
        clearTimeout(entry.refetchTimer);
        entry.refetchTimer = null;
      }
    }
    cancelSideQuestionRestore();
    teardownQuotaAutoRetry();
    clearQuotaFeedback();
    runtime.cancelNativeQuotaRefresh?.();
    runtime.cachedQuotaData = null;
    runtime.quotaFetchPromise = null;
    runtime.lastManualQuotaRefreshAt = 0;
    runtime.resetQuotaSnapshotState?.();
    runtime.manualQuotaSnapshot = null;
    runtime.quotaCacheSource = 'none';
    runtime.quotaCacheUpdatedAt = 0;
    runtime.quotaPassiveSig = null;
    if (runtime.caretRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(runtime.caretRaf);
      runtime.caretRaf = 0;
    }
    if (popoverDraftRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(popoverDraftRaf);
      popoverDraftRaf = 0;
    }
    if (popoverDraftTimer) {
      clearTimeout(popoverDraftTimer);
      popoverDraftTimer = 0;
    }
    if (runtime.storeUnsub) {
      try {
        runtime.storeUnsub();
      } catch {}
      runtime.storeUnsub = null;
    }
    unwatchAllAgentStateProviders();
    try {
      observer.disconnect();
    } catch {}
    for (const [evName, handler] of DOC_LISTENERS) {
      try {
        document.removeEventListener(evName, handler, true);
      } catch {}
    }
    if (hostFocusSyncTimer) {
      clearTimeout(hostFocusSyncTimer);
      hostFocusSyncTimer = null;
    }
    if (typeof window.removeEventListener === 'function') {
      try {
        window.removeEventListener('resize', onWindowResize);
        window.removeEventListener('focus', onWindowFocus);
        window.removeEventListener('blur', onWindowBlur);
        window.removeEventListener('message', onWindowHostThemeMessage);
      } catch {}
    }
    if (typeof document.removeEventListener === 'function') {
      try {
        document.removeEventListener('visibilitychange', syncCrabVisibility);
        document.removeEventListener('visibilitychange', syncWorkingDotsVisibility);
      } catch {}
    }
  }

  // ── PDF.js Hidden Measurement Canvas Guard ───────────────────────────────
  // Antigravity's bundled PDF.js TextLayer appends <canvas class="hiddenCanvasElement">
  // directly to document.body and alternates ctx.measureText() with appending <span>s
  // into .textLayer. In Blink, calling measureText() on a connected canvas while document
  // style is dirty forces a synchronous full-document Document::recalcStyle() per span
  // (~55ms x 650 spans = ~40s freeze on long chats due to host compiled_tailwind.css :has()
  // rules). Detaching that single off-screen measurement canvas preserves bit-identical
  // text metrics (including document.fonts) while preventing forced style recalc storms.
  let origCanvasMeasureText = null;
  let guardedCanvasMeasureText = null;

  function installPdfMeasureTextGuard() {
    if (guardedCanvasMeasureText) return;
    const proto = typeof CanvasRenderingContext2D !== 'undefined' && CanvasRenderingContext2D?.prototype;
    if (!proto || typeof proto.measureText !== 'function') return;
    const orig = proto.measureText;
    const wrapped = function agCsGuardedMeasureText() {
      if (guardedCanvasMeasureText !== wrapped) return orig.apply(this, arguments);
      const canvas = this && this.canvas;
      const isPdfHiddenCanvas = Boolean(
        canvas &&
          canvas.isConnected &&
          canvas.parentElement === document.body &&
          (canvas.classList?.contains?.('hiddenCanvasElement') || canvas.className === 'hiddenCanvasElement')
      );
      if (isPdfHiddenCanvas) {
        try {
          canvas.remove();
        } catch {}
      }
      return orig.apply(this, arguments);
    };
    try {
      proto.measureText = wrapped;
      origCanvasMeasureText = orig;
      guardedCanvasMeasureText = wrapped;
      globalThis[Symbol.for('ag-cs.pdf-measure-guard')] = uninstallPdfMeasureTextGuard;
    } catch {}
  }

  function uninstallPdfMeasureTextGuard() {
    if (!guardedCanvasMeasureText || !origCanvasMeasureText) return;
    try {
      const proto = typeof CanvasRenderingContext2D !== 'undefined' && CanvasRenderingContext2D?.prototype;
      if (proto && proto.measureText === guardedCanvasMeasureText) {
        proto.measureText = origCanvasMeasureText;
      }
    } catch {}
    const key = Symbol.for('ag-cs.pdf-measure-guard');
    if (globalThis[key] === uninstallPdfMeasureTextGuard) delete globalThis[key];
    guardedCanvasMeasureText = null;
    origCanvasMeasureText = null;
  }

  let hostFocusSyncTimer = null;
  function onWindowFocus() {
    if (runtime.destroyed) return;
    if (hostFocusSyncTimer) {
      clearTimeout(hostFocusSyncTimer);
      hostFocusSyncTimer = null;
    }
    onWindowFocusTitleBar();
    syncAllStudioIframesHostFocus(true);
    flushPendingDockHostActions?.();
    flushPendingThoughtAutoExpand?.();
  }
  function onWindowBlur() {
    clearCrabPress();
    if (hostFocusSyncTimer) clearTimeout(hostFocusSyncTimer);
    // Moving focus from the host editor into the embedded Studio iframe also fires
    // parent window blur while document.hasFocus() remains true for the OS window.
    hostFocusSyncTimer = setTimeout(() => {
      hostFocusSyncTimer = null;
      if (runtime.destroyed) return;
      if (typeof document.hasFocus === 'function' && document.hasFocus()) return;
      syncAllStudioIframesHostFocus(false);
    }, 50);
  }

  function syncPollTimer() {
    if (runtime.destroyed || !lifecycleStarted) return;
    const nextMs = Math.max(1000, Number(cfg.pollIntervalMs) || 2500);
    if (pollTimer !== null && activePollMs === nextMs) return;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    activePollMs = nextMs;
    pollTimer = setInterval(() => {
      if (runtime.destroyed) return;
      runtime.pollUnreadStore();
      if (document.hidden) return;
      syncConversationStyles(); // Recheck CSSOM-only edits, which do not generate DOM records.
      applyRootAttrs();
      const home = findHomeRoot();
      if (home && cfg.homeLayout === 'studio') {
        refreshUsageRollup(false);
      }
      if (home || hasMountedWorkingDots() || document.querySelector('[data-testid="conversation-view"], [data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-conversation"], [data-testid="agent-input-box"]')) {
        scheduleSync();
      } else {
        if (cfg.sidebarPolish || cfg.sidebarEmptyCollapse || cfg.sidebarExtensionsSection) syncLeftSidebar();
        if (
          (runtime.toolbarPinGroupEl && runtime.toolbarPinGroupEl.isConnected) ||
          (getPinnedToolbarPlugins().length > 0 && findActiveTitlebarToolbar())
        ) {
          syncToolbarPinnedPlugins();
        }
      }
    }, nextMs);
  }

  let lifecycleStarted = false;
  function startLifecycle() {
    if (runtime.destroyed || lifecycleStarted || !document.documentElement) return;
    lifecycleStarted = true;
    installPdfMeasureTextGuard();
    ensureHostThemeObserver();
    observer.observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'disabled', 'aria-expanded', 'aria-disabled', 'data-open', 'data-selected', 'aria-current', 'aria-selected', 'data-aux-pane-open', 'data-active-tab-id', 'data-cascade-id', 'data-visible', 'data-split-overlaid', 'data-split-transition', 'data-sidecar-id', 'data-sidecar-url', 'src', 'hidden', 'aria-hidden'],
    });
    for (const [evName, handler] of DOC_LISTENERS) {
      document.addEventListener(evName, handler, true);
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onWindowResize);
      window.addEventListener('focus', onWindowFocus);
      window.addEventListener('blur', onWindowBlur);
      window.addEventListener('message', onWindowHostThemeMessage);
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', syncCrabVisibility);
      document.addEventListener('visibilitychange', syncWorkingDotsVisibility);
    }

    syncPollTimer();

    runtime.syncWindowUnreadConfig?.();
    ensureHooks(true);
    syncConversationStyles();
    applyRootAttrs();
    runSync();
    if (cfg.homeLayout === 'studio') {
      if (findHomeRoot()) {
        void runtime.refreshLocalConversationFiles?.(false);
        refreshUsageRollup(false);
      } else {
        setTimeout(() => {
          if (!runtime.destroyed && cfg.homeLayout === 'studio') void runtime.ensurePersistentUsageCacheLoaded?.();
        }, 0);
      }
    }
  }

  const api = {
    onFileLinkActionResult(result) {
      handleFileMenuResult(result);
    },
    onUsageCacheResult(result) {
      runtime.onUsageCacheResult?.(result);
    },
    onAiTranslateResult(res) {
      if (runtime.destroyed) return false;
      const requestId = String(res?.requestId || '');
      const pending = pendingThoughtTranslates.get(requestId);
      if (!pending) return false;
      if (!isThoughtTranslateEnabled()) {
        if (pending.ackTimer) clearTimeout(pending.ackTimer);
        if (pending.timer) clearTimeout(pending.timer);
        pendingThoughtTranslates.delete(requestId);
        pending.reject(createThoughtCancelledError('disabled'));
        return false;
      }
      if (res && res.ack === true) {
        if (pending.ackTimer) {
          clearTimeout(pending.ackTimer);
          pending.ackTimer = null;
        }
        return true;
      }
      if (pending.ackTimer) clearTimeout(pending.ackTimer);
      if (pending.timer) clearTimeout(pending.timer);
      pendingThoughtTranslates.delete(requestId);
      pending.resolve(res);
      return true;
    },
    getThoughtTranslateSummary() {
      return getThoughtTranslateSummary();
    },
    openPeriodicSelector(triggerBtn, modelBtn) {
      openPeriodicSelector(triggerBtn, modelBtn);
    },
    withNativeModelMenuBypass(modelBtn, fn) {
      return withNativeModelMenuBypass(modelBtn, fn);
    },
    openEffortPopover(badgeEl, modelBtn) {
      const b = badgeEl || document.querySelector('[data-testid="model-selector-trigger"] .ag-cs-effort-badge, [data-testid="model-selector-trigger"] [data-ag-cs-effort]');
      const m = modelBtn || b?.closest?.('[data-testid="model-selector-trigger"]') || document.querySelector('[data-testid="model-selector-trigger"]');
      openEffortPopover(b, m);
    },
    openContextPopover(anchorEl, tab) {
      const cands = Array.from(
        document.querySelectorAll('.ag-cs-context-ring, .ag-cs-inline-stats, .ag-cs-hud-footer-chip, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar')
      );
      const a =
        anchorEl ||
        cands.find((el) => {
          const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
          return r && r.width > 0 && r.height > 0;
        }) ||
        cands[0];
      const card = a?.closest?.('.surface-composer-card');
      const ib = a?.closest?.('[data-testid="agent-input-box"]') || document.querySelector('[data-testid="agent-input-box"]');
      const cid = resolveCascadeId(ib);
      const data = (cid && activeTrajCache.get(cid)?.data) || card?._agCsLastData || null;
      if (a) openContextPopover(a, data, tab || 'breakdown');
    },
    openStudioPane(opts) {
      return openStudioPane(opts);
    },
    openRightSidecarPane(target, opts) {
      return openRightSidecarPane(target, opts);
    },
    setPinnedDockCollapsed(next) {
      setPinnedDockCollapsed(next);
    },
    getPinnedToolbarPlugins() {
      return getPinnedToolbarPlugins();
    },
    toggleToolbarPluginPin(sidecarId, meta) {
      return toggleToolbarPluginPin(sidecarId, meta);
    },
    togglePinnedSidecarPlugin(sidecarId) {
      return togglePinnedSidecarPlugin(sidecarId);
    },
    showScriptOutputInChat(payload) {
      return showScriptOutputInChat(payload);
    },
    closeScriptOutputCard() {
      closeScriptOutputCard();
    },
    fillBtwCommand(scopeEl, opts) {
      return fillBtwCommand(scopeEl, opts);
    },
    fillCompactCommand(scopeEl, opts) {
      return fillCompactCommand(scopeEl, opts);
    },
    getSideQuestionsState(conversationId) {
      return getSideQuestionsState(conversationId);
    },
    openSideQuestion(opts) {
      return openSideQuestion(opts);
    },
    getState() {
      return {
        cfg: { ...cfg },
        usageRecordsCount: usageRecords.size,
        hasPanel: Boolean(runtime.panelEl && runtime.panelEl.isConnected),
        hasRipple: Boolean(runtime.rippleMount && runtime.rippleMount.canvas.isConnected),
        hasCrab: Boolean(runtime.crabState.root && runtime.crabState.root.isConnected),
        hasWorkingDots: hasMountedWorkingDots(),
        hasPinnedDock: Boolean(pinnedDock.el && pinnedDock.el.isConnected),
        pinnedDockCollapsed: Boolean(pinnedDock.collapsed),
        pinnedDockSolo: Boolean(pinnedDock.soloMode),
        pinnedDockAuxMaximized: Boolean(pinnedDock.auxMaximized),
        pinnedDockChatMode: Boolean(pinnedDock.chatModeActive),
        pinnedToolbarPlugins: getPinnedToolbarPlugins(),
        hasSmoothCaret: Boolean(document.querySelector('.ag-cs-smooth-caret')),
        hasEffortPopover: Boolean(runtime.openEffortPop && runtime.openEffortPop.isConnected),
        hasContextPopover: Boolean(runtime.openPopover && runtime.openPopover.isConnected),
        hasPeriodicSelector: Boolean(runtime.openPsDrawer && runtime.openPsDrawer.isConnected),
        quotaSource: runtime.quotaCacheSource,
        quotaUpdatedAt: runtime.quotaCacheUpdatedAt,
        quotaManualCooldownMs: getQuotaManualCooldown().remainingMs,
      };
    },
  };

  function refresh(next) {
    const previous = cfg;
    cfg = next;
    if (cfg.homeLayout !== 'studio') runtime.cancelHomeUsageWork?.();
    if (cfg.usageStatsEnabled === false) runtime.cancelNativeQuotaRefresh();
    refreshFileMenus(previous);
    reconcileToolbarPluginIcons(cfg.pinnedPluginIcons);
    if (!lifecycleStarted) return;
    if (typeof syncPollTimer === 'function') syncPollTimer();
    runtime.syncWindowUnreadConfig?.();
    applyRootAttrs();
    if (typeof invalidateEffortCutCache === 'function') invalidateEffortCutCache();
    if (cfg.thoughtTranslate === false && typeof teardownThoughtTranslate === 'function') {
      if (typeof hasActiveThoughtTranslateState !== 'function' || hasActiveThoughtTranslateState()) teardownThoughtTranslate();
    }
    if (typeof teardownThoughtAutoExpand === 'function' && !(cfg.thoughtAutoExpand === true && cfg.thoughtTranslate !== false && cfg.thoughtAutoTranslate === true)) {
      if (typeof runtime.thoughtAutoExpandMounted !== 'boolean' || runtime.thoughtAutoExpandMounted) teardownThoughtAutoExpand();
    }
    if (cfg.toolbarPluginPin === false && typeof teardownToolbarPinnedPlugins === 'function') {
      teardownToolbarPinnedPlugins();
    }
    if (cfg.composerRestyle === false && typeof teardownSeasonalOverlays === 'function') {
      teardownSeasonalOverlays();
    }
    if (cfg.conversationFork === false && typeof teardownConversationFork === 'function') {
      teardownConversationFork();
    }
    if (cfg.smartRenameMenu === false && typeof teardownSmartRename === 'function') {
      teardownSmartRename();
    }
    if (typeof invalidateHostSidecarPluginsCache === 'function') {
      invalidateHostSidecarPluginsCache();
    }
    refreshOpenEffortPopover();
    refreshOpenPeriodicSelector();
    runSync();
    scheduleSync();
  }

  function destroy() {
    refreshFileMenus(cfg, true);
    teardownCore();
    for (const fn of [
      teardownPinnedStudioDock,
      teardownToolbarPinnedPlugins,
      teardownLeftSidebar,
      closePeriodicSelector,
      closeContextPopover,
      hideQuotaTip,
      closeEffortPopover,
      closeFileLinkMenu,
      clearFileLinkToast,
      teardownConversationFork,
      teardownSmartRename,
      closeScriptOutputCard,
      teardownSmoothCarets,
      clearTurnBadges,
      unmountRipple,
      unmountPanelSeat,
      () => runtime.teardownUsageCacheBridge?.(),
      unmountCrab,
      unmountWorkingDots,
      () => cleanupUsageMonitorFooterSplit(true),
      cleanupLegacyAuroraArtifacts,
      restoreGreetings,
      teardownPageTranslate,
      uninstallPdfMeasureTextGuard,
      teardownThoughtTranslate,
      teardownThoughtAutoExpand,
      teardownQuotaAutoRetry,
      teardownCompactGuideHints,
      teardownCompactPlanCards,
      teardownNativeContext,
      teardownSeasonalOverlays,
      () => domTranslator && typeof domTranslator.destroy === 'function' && domTranslator.destroy(),
    ]) {
      try {
        fn();
      } catch {}
    }
    if (window.__agCsI18n === domTranslator) delete window.__agCsI18n;
    delete window.__agCsOnPeriodicSyncResult;
    cleanupAllQuotaSlimBanners();
    syncConversationStyles(); // destroyed: restore even sheets in now-detached React subtrees.
    clearStreamStepVisuals();
    clearWorkedForSummaries();
  }

  function restoreTitleBar() {
    runtime.lastTitleBarOverlayKey = '';
    syncWindowsTitleBarOverlay(true);
  }

  function onReady() {
    if (!document.documentElement || runtime.destroyed) return;
    cancelReady();
    startLifecycle();
  }
  function cancelReady() {
    document.removeEventListener?.('readystatechange', onReady);
    document.removeEventListener?.('DOMContentLoaded', onReady);
  }
  function start() {
    if (document.documentElement) startLifecycle();
    else {
      document.addEventListener('readystatechange', onReady);
      document.addEventListener('DOMContentLoaded', onReady);
    }
  }
  return { api, start, refresh, destroy, restoreTitleBar };
});
