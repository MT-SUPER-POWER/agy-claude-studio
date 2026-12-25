(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createTheme(runtime) {
  const {
    ensureSettingsSection, scheduleSync,
  } = runtime;

  const usageCore = globalThis.__agCsUsageCore;
  const rippleCore = globalThis.__agCsRippleCore;
  const mascotCore = globalThis.__agCsMascotCore;
  const crabAssets = globalThis.__agCsCrabAssets;
  const geminiMascotAssets = globalThis.__agCsGeminiMascotAssets;
  const cornerDotsCore = globalThis.__agCsCornerDotsCore;
  const effortCore = globalThis.__agCsEffortCore;
  const periodicCore = globalThis.__agCsPeriodicCore;
  const quotaRetryCore = globalThis.__agCsQuotaRetryCore;
  const streamStepsCore = globalThis.__agCsStreamStepsCore;
  const forkCore = globalThis.__agCsForkCore;
  const i18nCore = globalThis.__agCsI18nCore;
  const i18nLocales = globalThis.__agCsLocales;

  function nodeContains(parent, child) {
    if (!parent || !child) return false;
    if (typeof parent.contains === 'function') return parent.contains(child);
    let cur = child;
    while (cur) {
      if (cur === parent) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function isExplicitDarkPalette(val) {
    return val === 'obsidian-dark' || val === 'claude-dark';
  }

  function isExplicitLightPalette(val) {
    return val === 'obsidian' || val === 'claude';
  }

  function normalizePaletteId(val) {
    if (
      val === 'claude' ||
      val === 'claude-dark' ||
      val === 'obsidian' ||
      val === 'obsidian-dark' ||
      val === 'host'
    ) {
      return val;
    }
    return 'obsidian';
  }

  let systemPaletteQuery = null;
  function syncSystemPaletteListener() {
    const enabled = !destroyed && runtime.cfg?.paletteFollowSystem === true && runtime.cfg.palette !== 'host';
    if (enabled && !systemPaletteQuery && typeof window.matchMedia === 'function') {
      systemPaletteQuery = window.matchMedia('(prefers-color-scheme: dark)');
      systemPaletteQuery?.addEventListener?.('change', scheduleSync);
    } else if (!enabled && systemPaletteQuery) {
      systemPaletteQuery.removeEventListener?.('change', scheduleSync);
      systemPaletteQuery = null;
    }
  }

  function readExplicitHostTheme() {
    const b = document.body?.classList;
    const h = document.documentElement?.classList;
    if (b?.contains('theme-light') || b?.contains('light-theme') || b?.contains('light')) return 'light';
    if (b?.contains('theme-dark') || b?.contains('dark') || b?.contains('dark-theme')) return 'dark';
    if (h?.contains('theme-light') || h?.contains('light-theme') || h?.contains('light')) return 'light';
    if (h?.contains('theme-dark') || h?.contains('dark') || h?.contains('dark-theme')) return 'dark';
    const bTheme = String(document.body?.getAttribute?.('data-theme') || '').trim().toLowerCase();
    if (bTheme === 'light' || bTheme === 'dark') return bTheme;
    const hTheme = String(document.documentElement?.getAttribute?.('data-theme') || '').trim().toLowerCase();
    if (hTheme === 'light' || hTheme === 'dark') return hTheme;
    return '';
  }

  function getEffectivePalette() {
    const palette = normalizePaletteId(runtime.cfg?.palette);
    if (palette === 'host' || runtime.cfg?.paletteFollowSystem !== true) return palette;
    const hostTheme = readExplicitHostTheme();
    const isDark = hostTheme
      ? hostTheme === 'dark'
      : systemPaletteQuery
        ? systemPaletteQuery.matches
        : typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return palette.replace(/-dark$/, '') + (isDark ? '-dark' : '');
  }

  function getPaletteDisplayName(val, lang) {
    const ui = uiText(lang);
    const p = normalizePaletteId(val);
    if (p === 'claude-dark') return ui.optClaudeDark || 'Claude (Dark)';
    if (p === 'claude') return ui.optClaude || 'Claude (Light)';
    if (p === 'obsidian-dark') return ui.optObsidianDark || 'Obsidian (Dark)';
    if (p === 'host') return ui.optHost || 'Host';
    return ui.optObsidian || 'Obsidian (Light)';
  }

  function isUsageStatsEnabled() {
    if (typeof runtime.cfg.usageStatsEnabled === 'boolean') return runtime.cfg.usageStatsEnabled;
    if (typeof runtime.cfg.usageMonitorCompat === 'boolean') return !runtime.cfg.usageMonitorCompat;
    return true;
  }
  let activeI18nPackOverride = null;
  function resolveActiveLocaleBundle(targetLang) {
    if (
      activeI18nPackOverride &&
      typeof activeI18nPackOverride === 'object' &&
      activeI18nPackOverride.lang === targetLang
    ) {
      return activeI18nPackOverride;
    }
    return i18nLocales && typeof i18nLocales.resolveLocaleBundle === 'function'
      ? i18nLocales.resolveLocaleBundle(targetLang)
      : null;
  }

  const domTranslator =
    i18nCore && i18nLocales && typeof i18nCore.createDomTranslator === 'function'
      ? i18nCore.createDomTranslator(resolveActiveLocaleBundle)
      : null;
  if (domTranslator && typeof window !== 'undefined') {
    window.__agCsI18n = domTranslator;
  }

  const STORAGE_USAGE_CACHE_KEY = 'agClaudeStyle.trajRollup.v1';
  const STORAGE_LAST_STD_MODEL_KEY = 'agClaudeStyle.lastStdModel.v1';
  const STORAGE_LAST_ORCH_PLANNER_KEY = 'agClaudeStyle.lastOrchPlanner.v1';

  let lastStandardModelMeta = null;
  let lastOrchPlannerMeta = null;
  let restoredOrchPlannerOnce = false;
  let modelPrefsLoaded = false;
  function loadModelPrefs() {
    if (modelPrefsLoaded) return;
    modelPrefsLoaded = true;
    function read(key) {
      try {
        const value = JSON.parse(localStorage.getItem(key));
        return value && typeof value === 'object' ? value : null;
      } catch { return null; }
    }
    lastStandardModelMeta = read(STORAGE_LAST_STD_MODEL_KEY);
    lastOrchPlannerMeta = read(STORAGE_LAST_ORCH_PLANNER_KEY);
  }

  function rememberOrchestratorPlanner(opt) {
    if (!opt || !periodicCore) return;
    const label = String(opt.label || opt.modelId || '').trim();
    if (!label && (opt.value === undefined || opt.value === null || opt.value === 0)) return;
    restoredOrchPlannerOnce = true;
    const parsed = periodicCore.parseOptionEffort(label);
    const el =
      typeof periodicCore.matchGemini4Element === 'function'
        ? periodicCore.matchGemini4Element(parsed.base || label, opt.modelId || '')
        : null;
    const next = {
      value: opt.value,
      modelId: String(opt.modelId || ''),
      label,
      effortId: parsed.effortId || '',
      symbol: el ? el.symbol : '',
    };
    if (
      lastOrchPlannerMeta &&
      lastOrchPlannerMeta.value === next.value &&
      lastOrchPlannerMeta.modelId === next.modelId &&
      lastOrchPlannerMeta.label === next.label
    ) {
      return;
    }
    lastOrchPlannerMeta = next;
    try {
      localStorage.setItem(STORAGE_LAST_ORCH_PLANNER_KEY, JSON.stringify(next));
    } catch {}
  }

  function readOrchestratorPrefHint(fp, modelBtn) {
    try {
      const h = typeof runtime.ensureHooks === 'function' ? runtime.ensureHooks(true) : null;
      const store = h?.store || null;
      const redux = typeof runtime.cachedHostReduxStore !== 'undefined' ? runtime.cachedHostReduxStore : null;
      const candidates = [fp, store, store?.getState?.(), redux, redux?.getState?.()];
      for (let i = 0; i < candidates.length; i += 1) {
        const c = candidates[i];
        if (!c || typeof c !== 'object') continue;
        if (typeof c.getPrefValue === 'function') {
          const v = c.getPrefValue('orchestratorModel');
          if (v !== undefined && v !== null && v !== '' && v !== 0) return v;
        }
        const direct = c.preferences?.orchestratorModel ?? c.userPreferences?.orchestratorModel;
        if (direct !== undefined && direct !== null && direct !== '' && direct !== 0) return direct;
      }
    } catch {}
    if (modelBtn) {
      const lbl = String(
        (typeof runtime.getCurrentModelLabel === 'function' && runtime.getCurrentModelLabel(modelBtn?.closest?.('.surface-composer-card'))) ||
          modelBtn.textContent ||
          ''
      ).trim();
      if (lbl) return lbl;
    }
    return undefined;
  }

  function syncOrRestoreOrchestratorPlanner(fp, state) {
    if (!state?.isOrchestrator || !fp || !Array.isArray(fp.orchestratorPlanners) || !fp.orchestratorPlanners.length) {
      return;
    }
    const planners = fp.orchestratorPlanners.filter((p) => p && !p.disabled);
    if (!planners.length) return;
    const pick = fp.orchestratorPick;
    if (!pick || typeof pick !== 'object') return;

    const pickVal = pick.model;
    if (pickVal !== undefined && pickVal !== null && pickVal !== 0) {
      restoredOrchPlannerOnce = true;
      const liveHit = planners.find((p) => p.value === pickVal || p.modelId === pickVal);
      if (liveHit) rememberOrchestratorPlanner(liveHit);
      return;
    }

    if (restoredOrchPlannerOnce || typeof pick.select !== 'function') return;
    restoredOrchPlannerOnce = true;

    const enforceSymbolMatch = Array.isArray(state.all) && state.all.length > 1;
    const activeSym = enforceSymbolMatch ? String(state.activeSymbol || '') : '';
    const getPlannerSym = (p) => {
      if (!p || typeof periodicCore?.matchGemini4Element !== 'function') return '';
      const parsed = periodicCore.parseOptionEffort(p.label || p.modelId || '');
      const el = periodicCore.matchGemini4Element(parsed.base || p.label || '', p.modelId || '');
      return el ? el.symbol : '';
    };

    let target = null;
    if (lastOrchPlannerMeta) {
      const candidate =
        planners.find(
          (p) =>
            (lastOrchPlannerMeta.value !== undefined && p.value === lastOrchPlannerMeta.value) ||
            (lastOrchPlannerMeta.modelId && p.modelId === lastOrchPlannerMeta.modelId) ||
            (lastOrchPlannerMeta.label && p.label === lastOrchPlannerMeta.label)
        ) || null;
      if (candidate && (!enforceSymbolMatch || !activeSym || !getPlannerSym(candidate) || getPlannerSym(candidate) === activeSym)) {
        target = candidate;
      }
    }
    if (!target && lastStandardModelMeta && typeof periodicCore?.findMatchingOrchestratorPlanner === 'function') {
      const candidate = periodicCore.findMatchingOrchestratorPlanner(
        planners,
        lastStandardModelMeta,
        lastStandardModelMeta.effortId
      );
      if (candidate && (!enforceSymbolMatch || !activeSym || !getPlannerSym(candidate) || getPlannerSym(candidate) === activeSym)) {
        target = candidate;
      }
    }
    if (!target || target.value === undefined || target.value === null) return;
    const liveActive =
      typeof periodicCore?.resolveOrchestratorPlanner === 'function'
        ? periodicCore.resolveOrchestratorPlanner(
            planners,
            fp.orchestratorPick,
            fp.orchestratorDefaultPlanner,
            readOrchestratorPrefHint(fp, null)
          )
        : fp.orchestratorDefaultPlanner;
    if (liveActive && liveActive.value === target.value) {
      return;
    }
    try {
      rememberOrchestratorPlanner(target);
      pick.select(target.value);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => scheduleSync());
      } else {
        scheduleSync();
      }
    } catch {}
  }

  function rememberStandardModel(opt) {
    if (!opt || !periodicCore) return;
    if (typeof periodicCore.parseOrchestratorOption === 'function' && periodicCore.parseOrchestratorOption(opt)) {
      return;
    }
    const label = String(opt.label || opt.modelId || '').trim();
    if (!label) return;
    const parsed = periodicCore.parseOptionEffort(label);
    const next = {
      modelId: String(opt.modelId || ''),
      label,
      value: opt.value,
      effortId: parsed.effortId || '',
    };
    if (
      lastStandardModelMeta &&
      lastStandardModelMeta.modelId === next.modelId &&
      lastStandardModelMeta.label === next.label &&
      lastStandardModelMeta.effortId === next.effortId
    ) {
      return;
    }
    lastStandardModelMeta = next;
    try {
      localStorage.setItem(STORAGE_LAST_STD_MODEL_KEY, JSON.stringify(next));
    } catch {}
  }

  let destroyed = false;
  // Include short-lived retries/animation frames as well as named feature timers.
  // A late host promise cannot schedule work for a disposed generation.
  const clockCleanups = [];
  function ownClock(schedule, cancel, repeats = false) {
    if (!schedule) return [];
    const pending = new Set();
    const stop = id => { pending.delete(id); cancel?.call(globalThis, id); };
    clockCleanups.push(() => { for (const id of pending) stop(id); });
    return [(fn, ...args) => {
      if (destroyed) return 0;
      let id;
      let fired = false;
      id = schedule.call(globalThis, (...values) => {
        fired = true;
        if (!repeats) pending.delete(id);
        if (!destroyed) fn(...values);
      }, ...args);
      if (repeats || !fired) pending.add(id);
      return id;
    }, stop];
  }
  const [setTimeout, clearTimeout] = ownClock(globalThis.setTimeout, globalThis.clearTimeout);
  const [setInterval, clearInterval] = ownClock(globalThis.setInterval, globalThis.clearInterval, true);
  const [requestAnimationFrame, cancelAnimationFrame] = ownClock(globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame);
  const snapshotWaiters = new Set();

  function saveSetting(key, value) {
    runtime.cfg[key] = value;
    try {
      const saved = JSON.parse(localStorage.getItem(runtime.STORAGE_SETTINGS_KEY) || '{}');
      saved[key] = value;
      localStorage.setItem(runtime.STORAGE_SETTINGS_KEY, JSON.stringify(saved));
    } catch {}
    try {
      const send = window[runtime.cfg.binding];
      if (typeof send === 'function') send(JSON.stringify({ key, value }));
    } catch {}
    runtime.reconcile();
  }

  function getLang() {
    const raw = runtime.cfg.language || runtime.initialConfig?.language || 'zh-CN';
    if (i18nCore && typeof i18nCore.normalizeLanguage === 'function') {
      return i18nCore.normalizeLanguage(raw);
    }
    return raw === 'zh-TW' || raw === 'yue' || raw === 'en' || raw === 'ja' ? raw : 'zh-CN';
  }

  function uiText(lang = getLang()) {
    if (i18nLocales && typeof i18nLocales.getUiStrings === 'function') {
      return i18nLocales.getUiStrings(lang);
    }
    return {};
  }

  function isZh() {
    const lang = getLang();
    return lang === 'zh-CN' || lang === 'zh-TW' || lang === 'yue';
  }

  function fmtBucketReset(bucket, lang = getLang()) {
    if (!bucket) return '';
    if (bucket.resetSeconds > 0 && typeof usageCore?.fmtResetTime === 'function') {
      return usageCore.fmtResetTime(bucket.resetSeconds, lang) || bucket.resetIn || '';
    }
    return bucket.resetIn || '';
  }

  function detectHostTheme() {
    return readExplicitHostTheme() || 'dark';
  }

  function isDarkTheme() {
    const p = getEffectivePalette();
    if (isExplicitDarkPalette(p)) return true;
    if (isExplicitLightPalette(p)) return false;
    return detectHostTheme() === 'dark';
  }

  let lastThemeKey = '';
  let lastAppliedLang = '';
  let lastAppliedI18nPackKey = 'none';
  let lastTranslationDepth = 'full';
  let lastOfficialHostLocale = '';
  let lastHudPolishAttr = '';

  function detectOfficialHostLocale() {
    return i18nCore && typeof i18nCore.detectOfficialHostLocale === 'function'
      ? i18nCore.detectOfficialHostLocale(typeof window !== 'undefined' ? window : globalThis)
      : '';
  }

  function computeI18nPackKey(pack, hash) {
    if (!pack) return 'none';
    if (typeof hash === 'string' && hash) return 'h:' + hash;
    try {
      return 'raw:' + JSON.stringify(pack);
    } catch {
      return 'raw:';
    }
  }

  function refreshOpenContextPopover() {
    if (!runtime.openPopover || !runtime.openPopover.isConnected) return;
    const latest = runtime.activeTrajCache.get(runtime.openPopoverCascadeId)?.data || null;
    runtime.renderContextPopoverContent(runtime.openPopover, latest, runtime.openPopoverCascadeId);
    if (runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
      runtime.positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
    }
  }

  function refreshOpenUiForLanguage() {
    const home = runtime.findHomeRoot();
    const greeting = runtime.findHomeGreeting(home);
    runtime.syncGreeting(Boolean(greeting), greeting);
    if (greeting && runtime.cfg.homeLayout === 'studio') runtime.renderHomePanel(true);
    runtime.refreshOpenEffortPopover();
    refreshOpenContextPopover();
    runtime.refreshOpenPeriodicSelector();
    runtime.syncComposers(home);
    runtime.syncWorkedForSummaries();
    runtime.syncForkedSidebarRows();
    runtime.syncPluginDetailTranslateButton();
    ensureSettingsSection();
  }

  function cleanupLegacyAuroraArtifacts() {
    const html = document.documentElement;
    if (html) {
      html.removeAttribute('data-ag-custom-theme');
      html.removeAttribute('data-aux-pane-maximized');
      for (const oldAttr of [
        'data-ag-cs-fx-glass',
        'data-ag-cs-fx-scrollbar',
        'data-ag-cs-fx-voice',
        'data-ag-cs-fx-media',
        'data-ag-cs-fx-glow',
        'data-ag-cs-fx-terminal',
      ]) {
        html.removeAttribute(oldAttr);
      }
      if (html.style && typeof html.style.removeProperty === 'function') {
        html.style.removeProperty('--antigravity-active-theme-id');
      }
    }
    document
      .querySelectorAll('style#ag-cs-aurora-theme-css, #ag-cs-theme-selector, #ag-cs-theme-dropdown')
      .forEach((el) => el.remove());
  }

  const PERIODIC_DYNAMIC_STYLE_ID = 'ag-cs-periodic-dynamic';
  let psSyncState = { status: 'idle', label: '', timer: null, reqId: '' };

  function applyPeriodicOverride(override) {
    if (periodicCore && typeof periodicCore.setDynamicSpecs === 'function') {
      periodicCore.setDynamicSpecs(override && override.specs ? override.specs : null);
    }
    const cssText = override && typeof override.css === 'string' ? override.css : '';
    const existing = document.getElementById(PERIODIC_DYNAMIC_STYLE_ID);
    if (!cssText) {
      if (existing) existing.remove();
      return;
    }
    const targetParent = document.head || document.documentElement;
    if (!targetParent) return;
    let styleEl = existing;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = PERIODIC_DYNAMIC_STYLE_ID;
      targetParent.appendChild(styleEl);
    }
    if (styleEl.textContent !== cssText) styleEl.textContent = cssText;
  }

  window.__agCsOnPeriodicSyncResult = function (res) {
    if (!res || typeof res !== 'object') return;
    if (psSyncState.reqId && res.requestId && res.requestId !== psSyncState.reqId) return;
    if (psSyncState.timer) {
      clearTimeout(psSyncState.timer);
      psSyncState.timer = null;
    }
    const lang = getLang();
    const ui = uiText(lang);
    if (res.ok) {
      if (res.override) {
        runtime.cfg.periodicOverride = res.override;
        applyPeriodicOverride(res.override);
      }
      const total = Number(res.totalElements || 0);
      const added = Array.isArray(res.newSymbols) ? res.newSymbols : [];
      const doneLbl = added.length
        ? `${ui.psSyncAdded || 'Added'} ${added.join(', ')} (${total})`
        : `${ui.psSyncDone || 'Synced'} (${total})`;
      psSyncState = { status: 'synced', label: doneLbl, timer: null, reqId: '' };
      psSyncState.timer = setTimeout(() => {
        psSyncState = { status: 'idle', label: '', timer: null, reqId: '' };
        runtime.refreshOpenPeriodicSelector();
      }, 4000);
      runtime.refreshOpenPeriodicSelector();
    } else {
      psSyncState = {
        status: 'fallback',
        label: ui.psSyncFailFallback || 'Direct sync failed · Use prompt',
        timer: null,
        reqId: '',
      };
      psSyncState.timer = setTimeout(() => {
        psSyncState = { status: 'idle', label: '', timer: null, reqId: '' };
        runtime.refreshOpenPeriodicSelector();
      }, 10000);
      runtime.refreshOpenPeriodicSelector();
    }
  };

  let effortConfigGeneration = 0;
  let lastEffortSliderEnabled = null;
  let pendingEffortBadgeRaf = 0;
  const effortCutCache = new WeakMap();
  let effortCutEpoch = 0;

  function invalidateEffortCutCache() {
    effortCutEpoch += 1;
  }

  function cancelPendingEffortBadgeRaf() {
    if (pendingEffortBadgeRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pendingEffortBadgeRaf);
      pendingEffortBadgeRaf = 0;
    }
  }

  function isEffortSliderEnabled() {
    if (runtime.cfg.effortSlider === false) return false;
    const styleMode =
      effortCore && typeof effortCore.normalizeEffortStyle === 'function'
        ? effortCore.normalizeEffortStyle(runtime.cfg.effortSliderStyle)
        : String(runtime.cfg.effortSliderStyle || '').trim().toLowerCase();
    return styleMode !== 'off';
  }

  function cleanupEffortBadgesInDom() {
    invalidateEffortCutCache();
    if (runtime.openEffortPop) runtime.closeEffortPopover();
    const btns = document.querySelectorAll('[data-testid="model-selector-trigger"]');
    for (const modelBtn of btns) {
      for (const el of modelBtn.querySelectorAll('.ag-cs-effort-badge, [data-ag-cs-effort]')) {
        if (el.hasAttribute('data-ag-cs-effort')) el.removeAttribute('data-ag-cs-effort');
        if (el.classList.contains('ag-cs-effort-badge')) el.classList.remove('ag-cs-effort-badge');
      }
      if (modelBtn.hasAttribute('data-ag-cs-has-effort')) {
        modelBtn.removeAttribute('data-ag-cs-has-effort');
      }
      if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')) {
        modelBtn.style.removeProperty('--ag-cs-effort-cut');
      }
      modelBtn._agCsHasEffortTagged = false;
    }
  }

  let lastTitleBarOverlayKey = '';
  let titleBarResizeTimer = null;
  let titleBarOverlayModifiedByPlugin = false;

  function parseOverlayCssColor(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none') return null;
    if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
        return Number.isFinite(r + g + b + a) ? { r, g, b, a } : null;
      }
      if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return Number.isFinite(r + g + b + a) ? { r, g, b, a } : null;
      }
      return null;
    }
    const parseAlpha = (rawAlpha) => {
      if (rawAlpha === undefined) return 1;
      const val = rawAlpha.endsWith('%') ? parseFloat(rawAlpha) / 100 : Number(rawAlpha);
      return Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : NaN;
    };
    const linearToSrgb255 = (c) => {
      const clamped = Math.max(0, Math.min(1, c));
      const enc = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
      return enc * 255;
    };
    const oklabToRgba = (L, a, b, alpha) => {
      const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
      const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
      const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
      const l = l_ * l_ * l_;
      const m = m_ * m_ * m_;
      const s3 = s_ * s_ * s_;
      const r = linearToSrgb255(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s3);
      const g = linearToSrgb255(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s3);
      const bl = linearToSrgb255(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s3);
      return Number.isFinite(r + g + bl + alpha) ? { r, g, b: bl, a: alpha } : null;
    };
    const m = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/);
    if (m) {
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      const a = parseAlpha(m[4]);
      if (!Number.isFinite(r + g + b + a)) return null;
      return { r, g, b, a };
    }
    const srgbM = s.match(/^color\(\s*srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/);
    if (srgbM) {
      const r = Number(srgbM[1]) * 255;
      const g = Number(srgbM[2]) * 255;
      const b = Number(srgbM[3]) * 255;
      const a = parseAlpha(srgbM[4]);
      if (!Number.isFinite(r + g + b + a)) return null;
      return { r, g, b, a };
    }
    const oklabM = s.match(/^oklab\(\s*([+-]?[0-9.]+%?)\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/);
    if (oklabM) {
      const L = oklabM[1].endsWith('%') ? parseFloat(oklabM[1]) / 100 : Number(oklabM[1]);
      const aComp = Number(oklabM[2]);
      const bComp = Number(oklabM[3]);
      const alpha = parseAlpha(oklabM[4]);
      if (!Number.isFinite(L + aComp + bComp + alpha)) return null;
      return oklabToRgba(L, aComp, bComp, alpha);
    }
    const oklchM = s.match(/^oklch\(\s*([+-]?[0-9.]+%?)\s+([+-]?[0-9.]+)\s+([+-]?[0-9.]+)(?:deg)?(?:\s*\/\s*([0-9.]+%?))?\s*\)$/);
    if (oklchM) {
      const L = oklchM[1].endsWith('%') ? parseFloat(oklchM[1]) / 100 : Number(oklchM[1]);
      const C = Number(oklchM[2]);
      const H = (Number(oklchM[3]) * Math.PI) / 180;
      const alpha = parseAlpha(oklchM[4]);
      if (!Number.isFinite(L + C + H + alpha)) return null;
      return oklabToRgba(L, C * Math.cos(H), C * Math.sin(H), alpha);
    }
    return null;
  }

  function toHex6Color(c) {
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${ch(c.r)}${ch(c.g)}${ch(c.b)}`;
  }

  function compositeOver(base, top) {
    const a = Math.max(0, Math.min(1, top.a));
    return {
      r: base.r * (1 - a) + top.r * a,
      g: base.g * (1 - a) + top.g * a,
      b: base.b * (1 - a) + top.b * a,
      a: 1,
    };
  }

  // Sync Windows Electron titleBarOverlay colors with active theme/palette & modal scrims.
  // Never pass `height` so Electron preserves the native DPI-scaled strip height.
  function syncWindowsTitleBarOverlay(force = false) {
    const setOverlay =
      typeof window !== 'undefined' &&
      window.electronNative &&
      typeof window.electronNative.setTitleBarOverlay === 'function'
        ? window.electronNative.setTitleBarOverlay
        : null;
    if (!setOverlay || typeof getComputedStyle !== 'function') return;
    if (destroyed && !force) return;
    const paletteIsHost = !destroyed && getEffectivePalette() === 'host';
    if ((paletteIsHost || destroyed) && !titleBarOverlayModifiedByPlugin) return;
    const root = document.body || document.documentElement;
    if (!root) return;
    try {
      const rootCs = getComputedStyle(root);
      const htmlCs = document.documentElement && document.documentElement !== root ? getComputedStyle(document.documentElement) : rootCs;
      const readColorVar = (names, csList = [rootCs, htmlCs]) => {
        for (let i = 0; i < names.length; i += 1) {
          for (let j = 0; j < csList.length; j += 1) {
            const v = csList[j]?.getPropertyValue?.(names[i]);
            const parsed = parseOverlayCssColor(v);
            if (parsed && parsed.a > 0.05) return parsed;
          }
        }
        return null;
      };

      const dark = destroyed ? detectHostTheme() === 'dark' : isDarkTheme();
      const insetShell = document.querySelector('.agy-inset-shell') || document.querySelector('.agy-shell');
      const insetCs = insetShell ? getComputedStyle(insetShell) : null;
      let baseBg =
        (insetCs && parseOverlayCssColor(insetCs.backgroundColor)?.a > 0.05 ? parseOverlayCssColor(insetCs.backgroundColor) : null) ||
        (insetCs ? readColorVar(['--shell-canvas'], [insetCs]) : null) ||
        readColorVar(['--shell-canvas', '--sidebar', '--background']);
      if (!baseBg) {
        const bodyBg = parseOverlayCssColor(rootCs?.backgroundColor);
        if (bodyBg && bodyBg.a > 0.05) baseBg = bodyBg;
      }
      if (!baseBg) baseBg = dark ? { r: 24, g: 24, b: 27, a: 1 } : { r: 250, g: 249, b: 245, a: 1 };

      // Prefer the actual top-right caption surface (v2.37+ window-controls-reserve, v2.38+ legacy reserve, or title-menu-bar).
      const titleBar =
        document.querySelector('[data-testid="window-controls-reserve"]') ||
        document.querySelector('[data-testid="legacy-window-controls-reserve"]') ||
        document.querySelector('[data-testid="title-menu-bar"]');
      let bg = baseBg;
      if (titleBar) {
        const tbBg = parseOverlayCssColor(getComputedStyle(titleBar)?.backgroundColor);
        if (tbBg && tbBg.a > 0.05) {
          bg = tbBg.a >= 0.99 ? tbBg : compositeOver(baseBg, tbBg);
        }
      }

      let fg = readColorVar(['--secondary-foreground', '--foreground']);
      if (!fg) {
        const bodyFg = parseOverlayCssColor(rootCs?.color);
        if (bodyFg && bodyFg.a > 0.05) fg = bodyFg;
      }
      if (!fg) fg = dark ? { r: 236, g: 238, b: 242, a: 1 } : { r: 31, g: 30, b: 29, a: 1 };

      const scrims = document.querySelectorAll('.modal-backdrop, .ag-cs-ps-backdrop, [data-testid="modal-backdrop"]');
      for (let i = 0; i < scrims.length; i += 1) {
        const sc = scrims[i];
        if (!sc || !sc.isConnected) continue;
        const scs = getComputedStyle(sc);
        if (!scs || scs.display === 'none' || scs.visibility === 'hidden' || Number(scs.opacity) === 0) continue;
        const scrimColor = parseOverlayCssColor(scs.backgroundColor);
        if (scrimColor && scrimColor.a > 0.01) {
          bg = compositeOver(bg, scrimColor);
          fg = compositeOver(fg, scrimColor);
        }
      }

      const color = toHex6Color(bg);
      const symbolColor = toHex6Color(fg);
      const key = `${color}|${symbolColor}`;
      if (!force && !paletteIsHost && !destroyed && key === lastTitleBarOverlayKey) return;
      lastTitleBarOverlayKey = key;
      setOverlay.call(window.electronNative, { color, symbolColor });
      titleBarOverlayModifiedByPlugin = !destroyed && !paletteIsHost;
    } catch {}
  }

  function onWindowFocusTitleBar() {
    if (!destroyed) syncWindowsTitleBarOverlay(true);
  }

  function applyRootAttrs() {
    if (destroyed) return;
    const html = document.documentElement;
    if (!html) return;
    const setHtmlAttr = (name, val) => {
      if (html.getAttribute(name) !== val) html.setAttribute(name, val);
    };
    const removeHtmlAttr = (name) => {
      const has = typeof html.hasAttribute === 'function' ? html.hasAttribute(name) : html.getAttribute(name) !== null;
      if (has) html.removeAttribute(name);
    };
    syncSystemPaletteListener();
    applyPeriodicOverride(runtime.cfg.periodicOverride || null);
    const palette = getEffectivePalette();
    const lang = getLang();
    const dark = isDarkTheme();
    const nextEffortEnabled = isEffortSliderEnabled();
    if (runtime.cfg.orchestratorSwitch !== false || runtime.cfg.periodicSelector !== false || nextEffortEnabled) loadModelPrefs();
    if (lastEffortSliderEnabled !== null && lastEffortSliderEnabled !== nextEffortEnabled) {
      effortConfigGeneration += 1;
      cancelPendingEffortBadgeRaf();
      if (!nextEffortEnabled) cleanupEffortBadgesInDom();
    }
    lastEffortSliderEnabled = nextEffortEnabled;
    setHtmlAttr('data-ag-cs-style', '1');
    setHtmlAttr('data-ag-cs-palette', palette);
    setHtmlAttr('data-ag-cs-host-theme', detectHostTheme());
    setHtmlAttr('data-ag-cs-glass', runtime.cfg.glassEffect === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-home', runtime.cfg.homeLayout === 'classic' ? 'classic' : runtime.cfg.homeLayout === 'off' ? 'off' : 'studio');
    setHtmlAttr('data-ag-cs-home-ripple', runtime.cfg.homeRipple !== false && runtime.cfg.homeLayout !== 'off' ? 'on' : 'off');
    setHtmlAttr('data-ag-cs-composer', runtime.cfg.composerRestyle === false ? 'off' : 'on');
    setHtmlAttr(
      'data-ag-cs-step-timeline',
      runtime.cfg.stepTimelineStyle === 'guide' ? 'guide' : runtime.cfg.stepTimelineStyle === 'off' ? 'off' : 'card'
    );
    if (runtime.cfg.compactChatLayout === true) setHtmlAttr('data-ag-cs-compact-chat', '1');
    else removeHtmlAttr('data-ag-cs-compact-chat');
    setHtmlAttr('data-ag-cs-wf-summary', runtime.cfg.workedForSummary === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-fork', runtime.cfg.conversationFork === false ? 'off' : 'on');
    const effRingMode = runtime.resolveEffectiveRingMode(runtime.cfg.ringMode);
    const studioRingActive = isUsageStatsEnabled() && runtime.cfg.inlineStats !== false && effRingMode !== 'off';
    const showNativeCtxRing =
      !studioRingActive ||
      (runtime.cfg.nativeContextRing !== 'hide' && runtime.cfg.nativeContextRing !== false);
    const composerRestyleActive = runtime.cfg.composerRestyle !== false;
    const inlineStatsActive = isUsageStatsEnabled() && runtime.cfg.inlineStats !== false;
    setHtmlAttr('data-ag-cs-native-ctx-ring', showNativeCtxRing ? 'show' : 'hide');
    setHtmlAttr(
      'data-ag-cs-quota-ring-style',
      runtime.cfg.quotaRingStyle === 'apple' ? 'apple' : runtime.cfg.quotaRingStyle === 'single' ? 'single' : 'claude'
    );
    if (composerRestyleActive && inlineStatsActive && runtime.cfg.footerLayout === 'centered') {
      setHtmlAttr('data-ag-cs-footer-layout', 'centered');
    } else {
      removeHtmlAttr('data-ag-cs-footer-layout');
    }
    if (composerRestyleActive && inlineStatsActive && studioRingActive && showNativeCtxRing && runtime.cfg.ringOrder === 'studio-left') {
      setHtmlAttr('data-ag-cs-ring-order', 'studio-left');
    } else {
      removeHtmlAttr('data-ag-cs-ring-order');
    }
    setHtmlAttr('data-ag-cs-logo-ink', runtime.cfg.logoInk === 'host' ? 'host' : runtime.cfg.logoInk === 'foreground' ? 'foreground' : 'accent');
    setHtmlAttr('data-ag-cs-gemini-loader', runtime.cfg.geminiLoader === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-working-dots', runtime.cfg.workingDots === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-sidebar', runtime.cfg.sidebarRestyle === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-sidebar-compact', runtime.cfg.sidebarCompact === true ? 'on' : 'off');
    const sidebarGlassOpacity = Number.isInteger(runtime.cfg.sidebarGlassOpacity)
      ? Math.max(0, Math.min(100, runtime.cfg.sidebarGlassOpacity))
      : 100;
    const sidebarGlassMode =
      runtime.cfg.glassEffect !== false && sidebarGlassOpacity < 100
        ? 'frosted'
        : palette === 'host'
        ? 'host'
        : 'off';
    const sidebarGlassClarity =
      sidebarGlassMode === 'host' || (sidebarGlassMode === 'frosted' && sidebarGlassOpacity <= 55)
        ? 'high'
        : sidebarGlassMode === 'frosted' && sidebarGlassOpacity < 85
        ? 'mid'
        : '';
    setHtmlAttr('data-ag-cs-sidebar-glass', sidebarGlassMode);
    if (sidebarGlassClarity) setHtmlAttr('data-ag-cs-sidebar-glass-clarity', sidebarGlassClarity);
    else removeHtmlAttr('data-ag-cs-sidebar-glass-clarity');
    if (sidebarGlassMode === 'frosted') {
      html.style?.setProperty?.('--ag-cs-sidebar-glass-alpha', (sidebarGlassOpacity / 100).toFixed(2));
      html.style?.setProperty?.(
        '--ag-cs-sidebar-glass-filter',
        sidebarGlassOpacity > 0 && sidebarGlassOpacity < 100 ? 'blur(16px) saturate(1.12)' : 'none'
      );
    } else {
      html.style?.removeProperty?.('--ag-cs-sidebar-glass-alpha');
      html.style?.removeProperty?.('--ag-cs-sidebar-glass-filter');
    }
    removeHtmlAttr('data-ag-cs-hud-compact');
    setHtmlAttr('data-ag-cs-effort-slider', nextEffortEnabled ? 'on' : 'off');
    const effortStyleMode = effortCore?.normalizeEffortStyle
      ? effortCore.normalizeEffortStyle(runtime.cfg.effortSliderStyle)
      : runtime.cfg.effortSliderStyle === 'claude'
      ? 'claude'
      : 'chatgpt';
    setHtmlAttr('data-ag-cs-effort-accent', effortStyleMode === 'claude' && runtime.cfg.effortAccent === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-periodic', runtime.cfg.periodicSelector === false ? 'off' : 'on');
    setHtmlAttr('data-ag-cs-orch-icon', runtime.cfg.orchestratorSwitch !== false && runtime.cfg.orchestratorCompactIcon === true ? 'on' : 'off');
    const nextHudPolishAttr = isUsageStatsEnabled() && runtime.cfg.hudPolish === true ? 'on' : 'off';
    setHtmlAttr('data-ag-cs-hud-polish', nextHudPolishAttr);
    const nextTurnHeatAttr =
      isUsageStatsEnabled() && runtime.cfg.turnBadges !== false && runtime.cfg.turnBadgeHeatBar === true
        ? 'on'
        : 'off';
    setHtmlAttr('data-ag-cs-turn-heat', nextTurnHeatAttr);
    if (lastHudPolishAttr && lastHudPolishAttr !== nextHudPolishAttr) {
      refreshOpenContextPopover();
    }
    lastHudPolishAttr = nextHudPolishAttr;
    const officialHostLocale = detectOfficialHostLocale();
    setHtmlAttr('data-ag-cs-lang', lang);
    const isCjk =
      (i18nCore && typeof i18nCore.isCjkLanguage === 'function' ? i18nCore.isCjkLanguage(lang) : isZh()) ||
      /^(?:zh|ja|ko|yue)(?:[-_]|$)/i.test(officialHostLocale);
    if (isCjk) setHtmlAttr('data-ag-cs-cjk', '1');
    else removeHtmlAttr('data-ag-cs-cjk');

    cleanupLegacyAuroraArtifacts();
    syncWindowsTitleBarOverlay();

    if (domTranslator && typeof domTranslator.setExtraOptOut === 'function') {
      const mergedOptOut = [
        ...(Array.isArray(runtime.cfg.i18nOptOutSelectors) ? runtime.cfg.i18nOptOutSelectors : []),
        ...(Array.isArray(runtime.cfg.i18nIgnoreSelectors) ? runtime.cfg.i18nIgnoreSelectors : []),
      ];
      domTranslator.setExtraOptOut(mergedOptOut, document);
    }

    const nextPackOverride =
      runtime.cfg.i18nPackOverride && typeof runtime.cfg.i18nPackOverride === 'object' && typeof runtime.cfg.i18nPackOverride.lang === 'string'
        ? runtime.cfg.i18nPackOverride
        : null;
    const nextPackHash = nextPackOverride && typeof runtime.cfg.i18nPackHash === 'string' ? runtime.cfg.i18nPackHash : '';
    const nextPackKey = computeI18nPackKey(nextPackOverride, nextPackHash);
    const prevLang = lastAppliedLang;
    const prevPackKey = lastAppliedI18nPackKey;
    const prevOfficialHostLocale = lastOfficialHostLocale;
    const translatorOfficialLocale = domTranslator?.officialHostLocale || '';
    const packChanged = nextPackKey !== prevPackKey;
    const officialChanged =
      officialHostLocale !== prevOfficialHostLocale ||
      (Boolean(domTranslator) && officialHostLocale !== translatorOfficialLocale);
    activeI18nPackOverride = nextPackOverride;
    const depth = runtime.cfg.translationDepth === 'keep-terms' ? 'keep-terms' : 'full';
    if (lang !== prevLang || packChanged || depth !== lastTranslationDepth || officialChanged) {
      lastTranslationDepth = depth;
      lastAppliedLang = lang;
      lastAppliedI18nPackKey = nextPackKey;
      lastOfficialHostLocale = officialHostLocale;
      if (typeof window !== 'undefined' && window.__agI18n && typeof window.__agI18n.revert === 'function') {
        try {
          window.__agI18n.revert();
        } catch {}
      }
      if (domTranslator && typeof domTranslator.setLanguage === 'function') {
        domTranslator.setLanguage(lang, document, packChanged || officialChanged, depth);
      }
      if (prevLang !== '') {
        refreshOpenUiForLanguage();
      }
    }

    const themeKey = `${palette}|${dark ? 'd' : 'l'}`;
    if (themeKey !== lastThemeKey) {
      const wasInitial = lastThemeKey === '';
      lastThemeKey = themeKey;
      if (runtime.rippleMount && typeof runtime.rippleMount.refreshTheme === 'function') {
        runtime.rippleMount.refreshTheme();
      }
      runtime.refreshOpenEffortPopover();
      runtime.refreshOpenPeriodicSelector();
      if (!wasInitial) {
        ensureSettingsSection();
      }
    }
    runtime.ensureHostThemeBodyObserved();
    runtime.syncAllStudioIframesHostTheme();
  }

  return {
    usageCore, rippleCore, mascotCore, crabAssets, geminiMascotAssets, cornerDotsCore, effortCore, periodicCore, quotaRetryCore,
    streamStepsCore, forkCore, nodeContains, getEffectivePalette, isUsageStatsEnabled,
    domTranslator, STORAGE_USAGE_CACHE_KEY, rememberOrchestratorPlanner,
    readOrchestratorPrefHint, syncOrRestoreOrchestratorPlanner, rememberStandardModel,
    clockCleanups, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame,
    cancelAnimationFrame, snapshotWaiters, saveSetting, getLang, detectOfficialHostLocale,
    getLastOfficialHostLocale: () => lastOfficialHostLocale, uiText, fmtBucketReset,
    detectHostTheme, isDarkTheme, cleanupLegacyAuroraArtifacts, effortCutCache,
    invalidateEffortCutCache, cancelPendingEffortBadgeRaf, isEffortSliderEnabled,
    syncWindowsTitleBarOverlay, onWindowFocusTitleBar, applyRootAttrs, syncSystemPaletteListener,
    get lastStandardModelMeta() { return lastStandardModelMeta; },
    get destroyed() { return destroyed; },
    set destroyed(value) { destroyed = value; },
    get psSyncState() { return psSyncState; },
    set psSyncState(value) { psSyncState = value; },
    get effortConfigGeneration() { return effortConfigGeneration; },
    get pendingEffortBadgeRaf() { return pendingEffortBadgeRaf; },
    set pendingEffortBadgeRaf(value) { pendingEffortBadgeRaf = value; },
    get effortCutEpoch() { return effortCutEpoch; },
    get lastTitleBarOverlayKey() { return lastTitleBarOverlayKey; },
    set lastTitleBarOverlayKey(value) { lastTitleBarOverlayKey = value; },
    get titleBarResizeTimer() { return titleBarResizeTimer; },
    set titleBarResizeTimer(value) { titleBarResizeTimer = value; },
  };
});
