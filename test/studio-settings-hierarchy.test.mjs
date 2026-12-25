import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { STUDIO_SCRIPT_PARTS } from '../sidecars/studio/server/html-bundle.mjs';
import cdp from '../src/cdp.js';
import i18nLocales from '../src/i18n-locales.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function readUiFile(...segments) {
  return fs.readFileSync(path.join(ROOT_DIR, 'sidecars/studio/ui', ...segments), 'utf8');
}

function createStudioSettingsHarness(initialCfg = {}, { missingIds = [], shellModalTree = false, bundle = null, renameConfig = null } = {}) {
  const missingIdSet = new Set(missingIds);
  const focusCalls = [];
  const apiCalls = [];
  let storedCfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', ...initialCfg };

  const makeEl = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      attrs,
      style: { setProperty() {} },
      hasAttribute(k) { return attrs.has(k); },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, force) { if (force === undefined ? !classes.has(c) : force) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      get type() { return attrs.get('type') || ''; },
      set type(v) { attrs.set('type', String(v)); },
      get childElementCount() { return this.children.length; },
      set innerHTML(v) {
        if (v === '') {
          for (const c of this.children) c.parentElement = null;
          this.children = [];
        } else {
          this._html = String(v);
        }
      },
      get innerHTML() { return this._html || ''; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      focus(opts) {
        docRef.activeElement = this;
        focusCalls.push({ node: this, opts });
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(n) {
        if (n && typeof n === 'object') {
          n.parentElement = this;
          this.children.push(n);
        }
        return n;
      },
      removeChild(n) {
        const idx = this.children.indexOf(n);
        if (idx >= 0) this.children.splice(idx, 1);
        if (n && n.parentElement === this) n.parentElement = null;
        return n;
      },
      remove() {
        this.parentElement?.removeChild?.(this);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      fire(type, ev = {}) {
        const event = { preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of listeners.get(type) || []) fn(event);
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

  const sectionsEl = makeEl('div');
  const toastEl = makeEl('div');
  toastEl.id = 'toast';
  const docEl = makeEl('html');
  docEl.toggleAttribute = (k, f) => {
    if (f) docEl.setAttribute(k, '');
    else docEl.attrs.delete(k);
  };
  const dummyIds = new Map();
  const shellEl = makeEl('div');
  shellEl.className = 'studio-shell';
  const headerSiblingEl = makeEl('div');
  headerSiblingEl.className = 'header-card';
  const panelSettingsEl = makeEl('div');
  panelSettingsEl.id = 'panel-settings';
  panelSettingsEl.appendChild(sectionsEl);
  if (shellModalTree) {
    const modalEl = makeEl('div');
    modalEl.id = 'sidebar-chat-risk-modal';
    modalEl.hidden = true;
    const cardEl = makeEl('div');
    cardEl.className = 'risk-modal-card';
    const listEl = makeEl('div');
    listEl.id = 'chat-risk-list';
    const actionsEl = makeEl('div');
    const cancelEl = makeEl('button');
    cancelEl.id = 'btn-chat-risk-cancel';
    const confirmEl = makeEl('button');
    confirmEl.id = 'btn-chat-risk-confirm';
    confirmEl.disabled = true;
    actionsEl.append(cancelEl, confirmEl);
    cardEl.append(listEl, actionsEl);
    modalEl.appendChild(cardEl);
    shellEl.append(headerSiblingEl, panelSettingsEl, modalEl, toastEl);
    dummyIds.set('sidebar-chat-risk-modal', modalEl);
    dummyIds.set('chat-risk-list', listEl);
    dummyIds.set('btn-chat-risk-cancel', cancelEl);
    dummyIds.set('btn-chat-risk-confirm', confirmEl);
  }
  const docListeners = new Map();
  const docRef = {
    documentElement: docEl,
    activeElement: null,
    createElement: makeEl,
    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt || '') }),
    addEventListener(type, fn) {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    fire(type, ev = {}) {
      const event = { preventDefault() {}, stopPropagation() {}, ...ev };
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
    getElementById: (id) => {
      if (missingIdSet.has(id)) return null;
      if (id === 'panel-settings') return panelSettingsEl;
      if (id === 'sections') return sectionsEl;
      if (id === 'toast') return toastEl;
      if (!dummyIds.has(id)) {
        const node = makeEl(id.startsWith('btn-') ? 'button' : 'div');
        node.id = id;
        if (id === 'sidebar-chat-risk-modal') node.hidden = true;
        dummyIds.set(id, node);
      }
      return dummyIds.get(id);
    },
  };

  const windowEvents = {};
  let customFetchHandler = null;
  let hostThemeRequests = 0;
  const storageMap = new Map();
  const ctx = vm.createContext({
    Set, Array, Object, Map, JSON, Math, Number, String, Boolean,
    URL, URLSearchParams, setInterval: () => 1,
    setTimeout: () => 1,
    clearTimeout: () => {},
    document: docRef,
    window: {
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
      location: { search: '', origin: 'http://localhost' },
      addEventListener(type, handler) { windowEvents[type] = handler; },
      sidecar: {
        async fetch(url, opts) {
          if (customFetchHandler) return customFetchHandler(url, opts);
          const payload = JSON.parse(opts.body);
          apiCalls.push({ url, payload });
          if (url === '/api/config') {
            const updates = payload.updates || { [payload.key]: payload.value };
            storedCfg = { ...storedCfg, ...updates };
            return { ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) };
          }
          if (url === '/api/status') {
            return { ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) };
          }
          return { ok: true, json: async () => ({ ok: true }) };
        },
      },
    },
    aiTrState: { loaded: true, dirty: true },
    loadNotifyConfig() {},
    loadAiTranslateConfig() {},
    syncHostThemeAttr() {},
    requestHostThemeFromParent() { hostThemeRequests += 1; },
    renderStaticChrome() {},
    renderNotifySection() {},
    renderSettingsRail() {},
    buildDepthControl: () => makeEl('div'),
    buildAiTranslateCard: () => makeEl('div'),
    hasClearableAiTrKey: () => false,
    buildAiTranslateClearKeyRow: () => makeEl('div'),
  });

  if (bundle) {
    customFetchHandler = async url => {
      apiCalls.push(url);
      if (url === '/api/status') return Response.json({ ok: true, config: storedCfg, cdp: { needsCdpRestart: true } });
      if (url.startsWith('/api/smart-rename') && renameConfig) return Response.json({ ok: true, config: renameConfig });
      if (url.startsWith('/api/smart-rename')) return new Response('Missing', { status: 404 });
      return Response.json({ ok: false });
    };
    docRef.querySelector = sel => sectionsEl.querySelector(sel);
    docRef.querySelectorAll = sel => sectionsEl.querySelectorAll(sel);
    vm.runInContext(bundle.map(file => readUiFile(...file.split('/').slice(1))).join(''), ctx);
    return { ctx, apiCalls, sectionsEl, docRef, windowEvents };
  }

  const actionsSrc = readUiFile('scripts', 'actions.js');
  const postActionIdx = actionsSrc.indexOf('    async function postAction(');
  assert.ok(postActionIdx > 0);
  vm.runInContext(
    [
      ...['localization.js', 'settings-state.js', 'tabs.js', 'theme.js', 'smart-rename.js', 'settings-options.js', 'settings-form.js']
        .map((f) => readUiFile('scripts', f)),
      actionsSrc.slice(0, postActionIdx),
    ].join('\n'),
    ctx,
  );
  vm.runInContext('notifyLoaded = true; smartRenameState.loaded = true;', ctx);
  ctx.__initCfg = { ...storedCfg };
  vm.runInContext('currentConfig = __initCfg; renderForm(currentConfig, { force: true });', ctx);

  return {
    ctx,
    sectionsEl,
    toastEl,
    headerSiblingEl,
    panelSettingsEl,
    docRef,
    focusCalls,
    apiCalls,
    getHostThemeRequests: () => hostThemeRequests,
    setCustomFetchHandler: (fn) => { customFetchHandler = fn; },
    flush: () => new Promise(setImmediate),
  };
}

test('Studio settings hierarchy wraps parent-child clusters cleanly across Appearance, Efficiency, Telemetry, and Thought', async () => {
  const { ctx, sectionsEl, apiCalls, flush } = createStudioSettingsHarness({
    glassEffect: true,
    composerRestyle: true,
    placeholderStyle: 'studio',
    effortSliderStyle: 'claude',
    effortAccent: true,
    usageStatsEnabled: true,
    inlineStats: true,
    hudTopBar: true,
    hudTopBarMode: 'remaining',
    hudTopBarQuota: true,
    thoughtTranslate: true,
    thoughtAutoTranslate: true,
    thoughtAutoExpand: true,
    compactEnhance: true,
  });

  const q = (sel) => sectionsEl.querySelector(sel);

  // Appearance clusters when active
  assert.ok(q('[data-cluster-parent="glassEffect"] [data-row-key="sidebarGlassOpacity"]'));
  assert.ok(q('[data-group-id="appearance"] [data-row-key="composerRestyle"]'));
  assert.ok(q('[data-cluster-parent="effortSliderStyle"] [data-row-key="effortDockPill"] .switch.is-sub-sm'));
  assert.ok(q('[data-group-id="appearance"] [data-cluster-parent="orchestratorSwitch"] [data-row-key="orchestratorCompactIcon"] .switch.is-sub-sm'));

  // Fine-Tuning unlisted checklist holds tucked polish items & segmented placeholderStyle
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="placeholderStyle"] .sub-seg-control'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="effortAccent"] .switch'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="hudPolish"] .switch'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="sidebarPolish"] .switch'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="windowUnreadBadge"] .switch'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="conversationFork"] .switch'));
  assert.ok(q('[data-group-id="fineTune"] [data-row-key="toolbarPluginPin"] .switch'));

  // Motion includes workingDots
  assert.ok(q('[data-group-id="motion"] [data-row-key="workingDots"] .switch'));

  // Efficiency clusters
  assert.ok(q('[data-cluster-parent="contextMenus"] [data-row-key="contextMenuTypes"]'));
  assert.ok(q('[data-cluster-parent="compactEnhance"] button.cluster-summary-btn[data-cluster-key="compactEnhance"]'));

  // Telemetry clusters
  assert.ok(q('[data-cluster-parent="inlineStats"] button.cluster-summary-btn[data-cluster-key="inlineStats"]'));
  assert.ok(q('[data-cluster-parent="turnBadges"] button.cluster-summary-btn[data-cluster-key="turnBadges"]'));
  assert.ok(q('[data-cluster-parent="hudTopBar"] [data-row-key="hudTopBarControls"] .sub-chip-row'));
  assert.equal(q('[data-group-id="telemetry"] [data-row-key="hudPolish"]'), null, 'hudPolish moved to fineTune');

  // Thought auto mode cluster
  assert.ok(q('[data-cluster-parent="thoughtTranslate"] .ai-tr-warn-banner'));
  assert.ok(q('[data-cluster-parent="thoughtTranslate"] [data-row-key="thoughtAutoExpand"] .switch.is-sub-sm'));

  // Turning parents OFF unwraps same-page clusters cleanly back to flat rows,
  // while cross-page dependents in fineTune stay visible & dimmed with helpful hints
  await ctx.saveMany({
    glassEffect: false,
    composerRestyle: false,
    effortSliderStyle: 'chatgpt',
    usageStatsEnabled: false,
    hudTopBar: false,
    thoughtAutoTranslate: false,
  }, 'glassEffect');
  await flush();

  assert.equal(q('[data-cluster-parent="glassEffect"]'), null);
  assert.equal(q('[data-row-key="sidebarGlassOpacity"]'), null);
  assert.equal(q('[data-cluster-parent="effortSliderStyle"]'), null);
  assert.equal(q('[data-row-key="effortDockPill"]'), null);
  // orchestratorCompactIcon is now same-page with composerRestyle in Appearance, so it collapses cleanly
  assert.equal(q('[data-cluster-parent="orchestratorSwitch"]'), null);
  assert.equal(q('[data-row-key="orchestratorCompactIcon"]'), null);

  // Cross-page dependents in fineTune remain visible, dimmed, and explain which parent setting is required
  for (const ftKey of ['placeholderStyle', 'effortAccent', 'hudPolish']) {
    const ftRow = q(`[data-group-id="fineTune"] [data-row-key="${ftKey}"]`);
    assert.ok(ftRow, `cross-page fineTune item ${ftKey} stays visible when parent is off`);
    assert.equal(ftRow.classList.contains('is-dimmed'), true, `${ftKey} is dimmed when parent is off`);
    assert.ok(ftRow.querySelector('.row-desc')?.textContent, `${ftKey} renders cross-page dependency hint`);
  }
  assert.equal(q('[data-cluster-parent="hudTopBar"]'), null);
  assert.equal(q('[data-row-key="hudTopBarControls"]'), null);
  assert.equal(q('[data-cluster-parent="thoughtTranslate"]'), null);
  assert.ok(q('[data-row-key="glassEffect"]'));
  assert.ok(q('[data-row-key="composerRestyle"]'));
  assert.ok(q('[data-row-key="orchestratorSwitch"]'));

  // Turning composerRestyle ON restores same-page orchestratorCompactIcon, then turning orchestratorSwitch OFF collapses it
  await ctx.saveMany({ composerRestyle: true }, 'composerRestyle');
  await flush();
  assert.ok(q('[data-cluster-parent="orchestratorSwitch"] [data-row-key="orchestratorCompactIcon"]'));
  await ctx.saveMany({ orchestratorSwitch: false }, 'orchestratorSwitch');
  await flush();
  assert.equal(q('[data-cluster-parent="orchestratorSwitch"]'), null);
  assert.equal(q('[data-row-key="orchestratorCompactIcon"]'), null);

  // Fine-Tuning unlisted navigation: open -> keeps fineTune open across saves -> back returns to prior group -> rail/reset exit cleanly
  ctx.setSettingsAccordionOpen('appearance');
  assert.equal(q('[data-group-id="appearance"]').classList.contains('is-collapsed'), false);
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), true);
  // Fine-Tuning heading is non-interactive so keyboard activation cannot collapse or persist fineTune
  const fineTuneHead = q('[data-group-id="fineTune"] .section-head');
  assert.equal(fineTuneHead.tagName, 'DIV');

  ctx.openFineTuneView();
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), false);
  assert.equal(q('[data-group-id="appearance"]').classList.contains('is-collapsed'), true);
  assert.equal(ctx.document.getElementById('btn-fine-tune').hidden, true);
  assert.equal(ctx.document.getElementById('footer-actions-sep').hidden, true);
  const backBtnOnOpen = q('[data-group-id="fineTune"] #btn-fine-tune-back');
  assert.equal(ctx.document.activeElement, backBtnOnOpen, 'opening fineTune moves focus to back button');

  // Force re-rendering the form while back button is focused preserves focus on the rebuilt back button
  ctx.renderForm(ctx.getEffectiveConfig(), { force: true });
  const rebuiltBackBtn = q('[data-group-id="fineTune"] #btn-fine-tune-back');
  assert.notEqual(rebuiltBackBtn, backBtnOnOpen, 'force render replaces back button node');
  assert.equal(ctx.document.activeElement, rebuiltBackBtn, 'force render restores focus to rebuilt back button');

  // toggleGroupCollapse('fineTune') is a no-op and never persists 'fineTune' into localStorage
  ctx.toggleGroupCollapse('fineTune', q('[data-group-id="fineTune"]'), fineTuneHead);
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), false);
  const storedGroups = JSON.parse(ctx.window.localStorage.getItem('agCsStudioCollapsedGroups') || '[]');
  assert.equal(storedGroups.includes('fineTune'), false, 'fineTune must never be persisted in collapsedGroups');

  // Static Updates & Notifications stay hidden while fineTune is open even if re-rendered
  ctx.setSettingsAccordionOpen('updates');
  ctx.openFineTuneView();
  assert.equal(ctx.isSettingsGroupCollapsed('updates'), true);
  assert.equal(ctx.isSettingsGroupCollapsed('notify'), true);
  assert.equal(ctx.isSettingsGroupCollapsed('fineTune'), false);
  ctx.setSettingsAccordionOpen('notify');
  ctx.openFineTuneView();
  assert.equal(ctx.isSettingsGroupCollapsed('notify'), true);
  assert.equal(ctx.isSettingsGroupCollapsed('updates'), true);
  ctx.setSettingsAccordionOpen('appearance');
  ctx.openFineTuneView();

  // Saving an item inside fineTune preserves the fineTune sub-view
  await ctx.saveOne('sidebarPolish', false);
  await flush();
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), false);

  // Back button restores the previous rail group ('appearance') and restores focus to trigger
  const backBtn = q('[data-group-id="fineTune"] #btn-fine-tune-back');
  assert.ok(backBtn);
  backBtn.fire('click');
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), true);
  assert.equal(q('[data-group-id="appearance"]').classList.contains('is-collapsed'), false);
  assert.equal(ctx.document.getElementById('btn-fine-tune').hidden, false);
  assert.equal(ctx.document.getElementById('footer-actions-sep').hidden, false);
  assert.equal(ctx.document.activeElement, ctx.document.getElementById('btn-fine-tune'), 'back button restores focus to trigger');

  // Re-opening fineTune then resetting UI preferences exits fineTune and restores footer trigger + separator
  ctx.openFineTuneView();
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), false);
  assert.equal(ctx.document.getElementById('btn-fine-tune').hidden, true);
  ctx.resetStudioUiPreferences();
  ctx.renderForm(ctx.getEffectiveConfig(), { force: true });
  assert.equal(q('[data-group-id="fineTune"]').classList.contains('is-collapsed'), true);
  assert.equal(ctx.document.getElementById('btn-fine-tune').hidden, false, 'reset restores fine-tune footer button');
  assert.equal(ctx.document.getElementById('footer-actions-sep').hidden, false, 'reset restores footer separator');
});

test('inlineStats & compactEnhance collapsible summaries stay collapsed by default, preserve expansion across child saves, and reset on parent OFF', async () => {
  const { ctx, sectionsEl, docRef, apiCalls, flush } = createStudioSettingsHarness({
    usageStatsEnabled: true,
    inlineStats: true,
    ringMode: 'quota',
    quotaRingStyle: 'claude',
    nativeContextRing: 'auto',
    compactEnhance: true,
    compactPreset: 'clean',
  });

  const inlineCluster = () => sectionsEl.querySelector('[data-cluster-parent="inlineStats"]');
  const inlineSummary = () => inlineCluster()?.querySelector('button.cluster-summary-btn[data-cluster-key="inlineStats"]');
  const inlineDrawer = () => inlineCluster()?.querySelector('.cluster-drawer');

  // 1. Collapsed by default with live summary
  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'false');
  assert.equal(inlineDrawer(), null);
  const initialSummaryText = inlineSummary().querySelector('.cluster-summary-text').textContent;
  assert.ok(initialSummaryText.includes('配额剩余') && initialSummaryText.includes('暖调 18px') && initialSummaryText.includes('原生环'));

  // 2. Click summary button -> expands drawer & restores focus to summary button
  inlineSummary().focus();
  inlineSummary().fire('click');
  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'true');
  assert.ok(inlineDrawer());
  assert.equal(docRef.activeElement, inlineSummary());
  assert.ok(inlineDrawer().querySelector('[data-row-key="ringMode"] select'));
  assert.ok(inlineDrawer().querySelector('[data-row-key="quotaRingStyle"] .sub-seg-control'));
  assert.ok(inlineDrawer().querySelector('[data-row-key="nativeContextRing"] .switch.is-sub-sm'));
  assert.ok(
    inlineDrawer().querySelector('[data-row-key="nativeContextRing"] .row-desc').textContent.includes('→'),
    'expanded drawer keeps full nativeContextRing host path hint'
  );

  // 3. Click quotaRingStyle segmented pill -> saves, keeps drawer open, updates summary, restores focus to pill
  const applePill = inlineDrawer().querySelector('button.sub-seg-btn[data-seg-key="quotaRingStyle"][data-seg-val="apple"]');
  assert.equal(applePill.getAttribute('aria-pressed'), 'false');
  applePill.focus();
  applePill.fire('click');
  await flush();

  assert.deepEqual(apiCalls.at(-1).payload, { key: 'quotaRingStyle', value: 'apple' });
  assert.ok(inlineDrawer(), 'drawer remains expanded after saving child option');
  const updatedApplePill = inlineDrawer().querySelector('button.sub-seg-btn[data-seg-key="quotaRingStyle"][data-seg-val="apple"]');
  assert.equal(updatedApplePill.getAttribute('aria-pressed'), 'true');
  assert.equal(docRef.activeElement, updatedApplePill);
  assert.ok(inlineSummary().querySelector('.cluster-summary-text').textContent.includes('青蓝 22px'));

  // 4. Turn parent inlineStats OFF -> clears expansion; turning ON starts collapsed again
  const inlineParentCb = inlineCluster().querySelector('[data-row-key="inlineStats"] input');
  inlineParentCb.checked = false;
  inlineParentCb.fire('change');
  await flush();
  assert.equal(inlineCluster(), null);

  const restoredParentCb = sectionsEl.querySelector('[data-row-key="inlineStats"] input');
  restoredParentCb.checked = true;
  restoredParentCb.fire('change');
  await flush();
  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'false');
  assert.equal(inlineDrawer(), null);

  // 5. compactEnhance collapsible summary & drawer
  const compactCluster = () => sectionsEl.querySelector('[data-cluster-parent="compactEnhance"]');
  const compactSummary = () => compactCluster()?.querySelector('button.cluster-summary-btn[data-cluster-key="compactEnhance"]');
  assert.equal(compactSummary().getAttribute('aria-expanded'), 'false');
  assert.equal(compactCluster().querySelector('.cluster-drawer'), null);
  assert.ok(compactSummary().querySelector('.cluster-summary-text').textContent.includes('预设：'));

  compactSummary().fire('click');
  assert.equal(compactSummary().getAttribute('aria-expanded'), 'true');
  assert.ok(compactCluster().querySelector('.cluster-drawer [data-row-key="compactPreset"] select'));
  assert.equal(compactCluster().querySelector('.cluster-drawer [data-compact-ai-notice="1"]'), null);
  assert.ok(compactCluster().querySelector('.cluster-drawer .compact-preset-box .compact-preset-input'));

  // Switching compactPreset to 'ai' displays the inline token-usage notice; switching away hides it
  await ctx.saveOne('compactPreset', 'ai');
  await flush();
  const aiNoticeEl = compactCluster().querySelector('.cluster-drawer [data-compact-ai-notice="1"]');
  assert.ok(aiNoticeEl && aiNoticeEl.classList.contains('ai-tr-warn-banner'));
  assert.match(aiNoticeEl.children[1]?.textContent || '', /Token/);
  await ctx.saveOne('compactPreset', 'clean');
  await flush();
  assert.equal(compactCluster().querySelector('.cluster-drawer [data-compact-ai-notice="1"]'), null);

  // 6. resetStudioUiPreferences clears expandedClusters
  ctx.resetStudioUiPreferences();
  ctx.renderForm(ctx.getEffectiveConfig(), { force: true });
  assert.equal(compactSummary().getAttribute('aria-expanded'), 'false');
});

test('hudTopBar 1-line chips and placeholderStyle 2-state segmented control update state and restore focus', async () => {
  const { sectionsEl, docRef, apiCalls, flush } = createStudioSettingsHarness({
    composerRestyle: true,
    placeholderStyle: 'studio',
    usageStatsEnabled: true,
    hudTopBar: true,
    hudTopBarMode: 'remaining',
    hudTopBarQuota: true,
  });

  // 1. hudTopBar cycle chips & toggle chip (including hudTopBarQuotaLabel)
  const modeChip = () => sectionsEl.querySelector('button.sub-chip-btn[data-sub-key="hudTopBarMode"]');
  const quotaChip = () => sectionsEl.querySelector('button.sub-chip-btn[data-sub-key="hudTopBarQuota"]');
  const labelChip = () => sectionsEl.querySelector('button.sub-chip-btn[data-sub-key="hudTopBarQuotaLabel"]');

  assert.equal(modeChip().querySelector('.sub-chip-lbl').textContent, '剩余 %');
  assert.equal(quotaChip().getAttribute('role'), 'switch');
  assert.equal(quotaChip().getAttribute('aria-checked'), 'true');
  assert.equal(quotaChip().classList.contains('is-on'), true);
  assert.equal(labelChip().querySelector('.sub-chip-lbl').textContent, '周期');

  modeChip().focus();
  modeChip().fire('click');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'hudTopBarMode', value: 'used' });
  assert.equal(modeChip().querySelector('.sub-chip-lbl').textContent, '已用 %');
  assert.equal(docRef.activeElement, modeChip());

  labelChip().focus();
  labelChip().fire('click');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'hudTopBarQuotaLabel', value: 'reset' });
  assert.equal(labelChip().querySelector('.sub-chip-lbl').textContent, '倒计时');
  assert.equal(docRef.activeElement, labelChip());

  quotaChip().focus();
  quotaChip().fire('click');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'hudTopBarQuota', value: false });
  assert.equal(quotaChip().getAttribute('aria-checked'), 'false');
  assert.equal(quotaChip().classList.contains('is-on'), false);
  assert.equal(labelChip(), null, 'hudTopBarQuotaLabel chip hides when hudTopBarQuota is disabled');
  assert.equal(docRef.activeElement, quotaChip());

  // 2. placeholderStyle 2-state segmented pill
  const hostSeg = () => sectionsEl.querySelector('button.sub-seg-btn[data-seg-key="placeholderStyle"][data-seg-val="host"]');
  const studioSeg = () => sectionsEl.querySelector('button.sub-seg-btn[data-seg-key="placeholderStyle"][data-seg-val="studio"]');
  assert.equal(studioSeg().getAttribute('aria-pressed'), 'true');
  assert.equal(hostSeg().getAttribute('aria-pressed'), 'false');

  hostSeg().focus();
  hostSeg().fire('click');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'placeholderStyle', value: 'host' });
  assert.equal(hostSeg().getAttribute('aria-pressed'), 'true');
  assert.equal(studioSeg().getAttribute('aria-pressed'), 'false');
  assert.equal(docRef.activeElement, hostSeg());
});

test('All 5 locales define subCluster copy and Studio CSS keeps performance guardrails', async () => {
  const { ctx, sectionsEl, apiCalls, flush } = createStudioSettingsHarness({
    usageStatsEnabled: true,
    inlineStats: true,
    hudTopBar: true,
    compactEnhance: true,
  });

  const expectedSummaries = {
    'zh-CN': { inline: '配额剩余 · 暖调 18px · 原生环', compact: '预设：精简保留（推荐）' },
    'zh-TW': { inline: '配額剩餘 · 暖調 18px · 原生環', compact: '預設：精簡保留（推薦）' },
    yue: { inline: '配額剩餘 · 暖調 18px · 原生環', compact: '預設：精簡保留（推薦）' },
    en: { inline: 'Quota Left · Warm 18px · Native Ring', compact: 'Preset: Clean Focus (Recommended)' },
    ja: { inline: 'クォータ残 · 暖色 18px · 標準リング', compact: 'プリセット: 精選保持（おすすめ）' },
  };
  const TEXTS = vm.runInContext('TEXTS', ctx);
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const subT = TEXTS[lang]?.subCluster;
    assert.ok(subT?.configure && subT?.edit && subT?.collapse && subT?.presetPrefix, `${lang} defines subCluster action labels`);
    assert.ok(subT?.nativeRingShort && subT?.topBarQuotaShort, `${lang} defines subCluster short toggle labels`);
    for (const rm of ['quota', 'quota-used', 'context', 'context-used', 'off']) {
      assert.ok(subT.ringModeShort?.[rm], `${lang} defines ringModeShort.${rm}`);
    }
    for (const qs of ['claude', 'apple']) {
      assert.ok(subT.quotaStyleShort?.[qs], `${lang} defines quotaStyleShort.${qs}`);
    }
    for (const tm of ['remaining', 'used']) {
      assert.ok(subT.topBarModeShort?.[tm], `${lang} defines topBarModeShort.${tm}`);
    }
    for (const ql of ['window', 'reset']) {
      assert.ok(subT.topBarQuotaLabelShort?.[ql], `${lang} defines topBarQuotaLabelShort.${ql}`);
    }
    assert.ok(subT?.turnBadgeHeatShort, `${lang} defines subCluster.turnBadgeHeatShort`);
    assert.ok(subT?.turnBadgeHeatOff, `${lang} defines subCluster.turnBadgeHeatOff`);
    for (const hm of ['default', 'context']) {
      assert.ok(subT.turnBadgeHeatModeShort?.[hm], `${lang} defines turnBadgeHeatModeShort.${hm}`);
    }
    assert.ok(TEXTS[lang]?.items?.turnBadgeHeatBar?.[0], `${lang} defines items.turnBadgeHeatBar`);
    assert.ok(TEXTS[lang]?.items?.turnBadgeHeatMode?.[2]?.length === 2, `${lang} defines items.turnBadgeHeatMode options`);
    if (lang === 'ja') {
      assert.equal(TEXTS[lang].items.turnBadgeHeatMode[2][1][1], '上限比', 'Japanese context heat mode label stays compact for 220px narrow drawer');
    }

    await ctx.saveOne('language', lang);
    await flush();
    const inlineText = sectionsEl.querySelector('button.cluster-summary-btn[data-cluster-key="inlineStats"] .cluster-summary-text').textContent;
    const compactText = sectionsEl.querySelector('button.cluster-summary-btn[data-cluster-key="compactEnhance"] .cluster-summary-text').textContent;
    assert.equal(inlineText, expectedSummaries[lang].inline, `${lang} renders expected inlineStats summary`);
    assert.equal(compactText, expectedSummaries[lang].compact, `${lang} renders expected compactEnhance summary`);
  }

  const controlsCss = readUiFile('styles', 'settings-controls.css');
  const themeCss = readUiFile('styles', 'theme.css');
  const html = readStudioHtml();

  assert.doesNotMatch(controlsCss, /:has\(/i);
  assert.doesNotMatch(controlsCss, /(?:^|[\s{},>+~])\*\s*(?:,[^{]*)?\{[^{}]*\bscrollbar-width\s*:/im);
  assert.match(controlsCss, /button\.sub-chip-btn\s*\{[^}]*\bwidth:\s*auto\b/s);
  assert.equal(html.includes('.row.is-sub-row'), false);
  for (const token of ['--cluster-bg', '--cluster-border', '--cluster-summary-bg', '--cluster-summary-hover', '--cluster-action-fg']) {
    assert.ok(themeCss.includes(token), `theme.css defines ${token}`);
  }
  assert.ok(html.includes('setting-cluster') && html.includes('cluster-summary-btn') && html.includes('sub-chip-btn'));
});

test('Unsaved /compact draft survives cluster expand/collapse and clears on compactEnhance OFF; rapid toggles and dormancy clear expandedClusters; missing child falls back focus', async () => {
  const { ctx, sectionsEl, docRef, setCustomFetchHandler, flush } = createStudioSettingsHarness({
    usageStatsEnabled: true,
    inlineStats: true,
    ringMode: 'quota',
    quotaRingStyle: 'claude',
    compactEnhance: true,
    compactPreset: 'clean',
  });

  // 1. Expand compactEnhance, type an unsaved draft, collapse & reopen -> draft preserved; toggle inlineStats -> draft preserved
  const compactSummary = () => sectionsEl.querySelector('button.cluster-summary-btn[data-cluster-key="compactEnhance"]');
  const compactDrawer = () => sectionsEl.querySelector('[data-cluster-parent="compactEnhance"] .cluster-drawer');
  const inlineSummary = () => sectionsEl.querySelector('button.cluster-summary-btn[data-cluster-key="inlineStats"]');

  compactSummary().fire('click');
  const ta = compactDrawer().querySelector('.compact-preset-input');
  ta.value = 'My unsaved compaction directive';
  ta.fire('input');
  assert.equal(compactDrawer().querySelector('.compact-preset-save').disabled, false);

  // Collapse compactEnhance -> drawer hides cleanly (not forced open by dirty flag)
  compactSummary().fire('click');
  assert.equal(compactDrawer(), null);

  // Toggle another cluster (inlineStats) -> still doesn't wipe compactDraftValue
  inlineSummary().fire('click');
  assert.ok(sectionsEl.querySelector('[data-cluster-parent="inlineStats"] .cluster-drawer'));

  // Reopen compactEnhance -> draft text & enabled save button are preserved!
  compactSummary().fire('click');
  const reopenedTa = compactDrawer().querySelector('.compact-preset-input');
  assert.equal(reopenedTa.value, 'My unsaved compaction directive');
  assert.equal(compactDrawer().querySelector('.compact-preset-save').disabled, false);

  // Turn compactEnhance OFF -> clears draft & expansion
  const compactSwitch = sectionsEl.querySelector('[data-row-key="compactEnhance"] input');
  compactSwitch.checked = false;
  compactSwitch.fire('change');
  await flush();
  assert.equal(compactDrawer(), null);

  const compactSwitchBack = sectionsEl.querySelector('[data-row-key="compactEnhance"] input');
  compactSwitchBack.checked = true;
  compactSwitchBack.fire('change');
  await flush();
  assert.equal(compactSummary().getAttribute('aria-expanded'), 'false');
  compactSummary().fire('click');
  assert.notEqual(compactDrawer().querySelector('.compact-preset-input').value, 'My unsaved compaction directive');

  // 2. Focus fallback when conditional child (quotaRingStyle) disappears upon changing ringMode to 'context'
  const appleBtn = sectionsEl.querySelector('button.sub-seg-btn[data-seg-key="quotaRingStyle"][data-seg-val="apple"]');
  appleBtn.focus();
  await ctx.saveOne('ringMode', 'context');
  await flush();
  assert.equal(sectionsEl.querySelector('button.sub-seg-btn[data-seg-key="quotaRingStyle"]'), null);
  assert.equal(docRef.activeElement, inlineSummary(), 'focus falls back to inlineStats summary button when quotaRingStyle hides');

  // 3. Turning usageStatsEnabled OFF clears expandedClusters for inlineStats
  const usageMasterCb = sectionsEl.querySelector('[data-row-key="usageStatsEnabled"] input');
  usageMasterCb.checked = false;
  usageMasterCb.fire('change');
  await flush();
  assert.equal(inlineSummary(), null);

  const usageMasterCbBack = sectionsEl.querySelector('[data-row-key="usageStatsEnabled"] input');
  usageMasterCbBack.checked = true;
  usageMasterCbBack.fire('change');
  await flush();
  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'false', 'inlineStats starts collapsed after usageStatsEnabled dormancy cycle');

  // 4. Rapid inlineStats OFF -> ON before first /api/config resolves still clears expandedClusters
  inlineSummary().fire('click');
  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'true');
  const pending = [];
  let liveCfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, inlineStats: true, ringMode: 'context' };
  setCustomFetchHandler((url, opts) => {
    const payload = JSON.parse(opts.body);
    return new Promise((resolve) => pending.push({ payload, resolve }));
  });

  const inlineCbOff = sectionsEl.querySelector('[data-row-key="inlineStats"] input');
  inlineCbOff.checked = false;
  inlineCbOff.fire('change');
  await flush();
  // Before first save resolves, toggle ON immediately
  inlineCbOff.checked = true;
  inlineCbOff.fire('change');
  await flush();

  assert.equal(pending.length, 1);
  const first = pending.shift();
  liveCfg = { ...liveCfg, [first.payload.key]: first.payload.value };
  first.resolve({ ok: true, json: async () => ({ ok: true, config: { ...liveCfg } }) });
  await flush();

  assert.equal(pending.length, 1);
  const second = pending.shift();
  liveCfg = { ...liveCfg, [second.payload.key]: second.payload.value };
  second.resolve({ ok: true, json: async () => ({ ok: true, config: { ...liveCfg } }) });
  await flush();

  assert.equal(inlineSummary().getAttribute('aria-expanded'), 'false', 'rapid OFF->ON clears expandedClusters cleanly');
});

test('Precise subtitle deduplication hides redundant .row-desc (preserving hover title), keeps guidance hints, and moves sidebarExtensionsSection into Labs', async () => {
  const { ctx, sectionsEl, apiCalls, flush } = createStudioSettingsHarness({
    receivePrerelease: false,
    glassEffect: true,
    composerRestyle: true,
    effortSliderStyle: 'claude',
    usageStatsEnabled: true,
    inlineStats: true,
    hudTopBar: true,
    thoughtTranslate: true,
    thoughtAutoTranslate: true,
    fileLinkContextMenu: true,
  });

  const row = (key) => sectionsEl.querySelector(`[data-row-key="${key}"]`);

  // 1. Self-explanatory / control-duplicating rows omit .row-desc and put desc in title tooltip
  for (const key of [
    'pinRightPane', 'palette', 'homeLayout', 'sidebarCompact',
    'glassEffect', 'sidebarGlassOpacity', 'composerRestyle', 'placeholderStyle',
    'effortSliderStyle', 'effortAccent', 'language', 'translationDepth',
    'hudTopBar', 'hudBottomBar', 'hudRimProgress', 'thoughtAutoExpand',
  ]) {
    const r = row(key);
    assert.ok(r, `${key} row exists`);
    assert.equal(r.classList.contains('is-compact-row'), true, `${key} has is-compact-row class`);
    assert.equal(r.querySelector('.row-desc'), null, `${key} omits redundant .row-desc`);
    assert.ok(r.querySelector('.row-label')?.title, `${key} preserves full description as hover title`);
  }

  // 2. Guidance / location / host-path rows preserve visible .row-desc
  for (const key of ['paletteMode', 'sidebarPolish', 'periodicSelector', 'toolbarPluginPin', 'conversationFork', 'inlineStats', 'thoughtTranslate']) {
    const r = row(key);
    assert.ok(r?.querySelector('.row-desc')?.textContent, `${key} keeps visible guidance .row-desc`);
  }

  // 3. Conditional descriptions on contextMenus and usageStatsEnabled: hidden when ON, shown when OFF
  assert.equal(row('contextMenus').querySelector('.row-desc'), null, 'contextMenus hides .row-desc when ON (pills below)');
  assert.equal(row('usageStatsEnabled').querySelector('.row-desc'), null, 'usageStatsEnabled hides .row-desc when ON (children below)');

  await ctx.saveMany({
    fileLinkContextMenu: false,
    imageContextMenu: false,
    pluginCardContextMenu: false,
    fileTreeContextMenu: false,
    usageStatsEnabled: false,
  }, 'contextMenus');
  await flush();
  assert.ok(row('contextMenus').querySelector('.row-desc')?.textContent, 'contextMenus restores .row-desc when OFF');
  assert.ok(row('usageStatsEnabled').querySelector('.row-desc')?.textContent, 'usageStatsEnabled restores .row-desc when OFF');

  // 4. sidebarExtensionsSection is moved from appearance into labs (gated by receivePrerelease)
  assert.equal(sectionsEl.querySelector('[data-group-id="appearance"] [data-row-key="sidebarExtensionsSection"]'), null);
  assert.equal(sectionsEl.querySelector('[data-group-id="labs"] [data-row-key="sidebarExtensionsSection"]'), null);
  assert.ok(sectionsEl.querySelector('[data-group-id="labs"] .labs-gate'), 'labs shows prerelease gate when receivePrerelease is false');

  await ctx.saveOne('receivePrerelease', true);
  await flush();
  const labsExtRow = sectionsEl.querySelector('[data-group-id="labs"] [data-row-key="sidebarExtensionsSection"]');
  assert.ok(labsExtRow, 'sidebarExtensionsSection renders inside labs when receivePrerelease is true');
  assert.equal(labsExtRow.querySelector('.row-name')?.textContent, '侧栏 Chat（Gemini）');
  assert.equal(labsExtRow.querySelector('.row-risk-badge')?.textContent, '风险项', 'Marks sidebar Chat with risk badge');
  assert.equal(labsExtRow.querySelector('.row-desc')?.textContent, '在左侧栏添加 Chat 入口，点击用内置浏览器打开 Gemini 网页版');
  assert.equal(labsExtRow.classList.contains('is-dimmed'), false, 'unlocked Labs Chat row is not dimmed');
  const labsCb = labsExtRow.querySelector('input');
  assert.equal(labsCb.checked, false, 'Labs Chat switch defaults to off');
  assert.equal(labsCb.disabled, false, 'unlocked Labs Chat switch is enabled');

  // Enabling opens 3-checkbox risk confirmation modal instead of saving immediately
  const callsBeforeEnable = apiCalls.length;
  labsCb.checked = true;
  labsCb.fire('change');
  await flush();
  assert.equal(apiCalls.length, callsBeforeEnable, 'does not save before all 3 risk acknowledgments are checked');
  assert.equal(labsCb.checked, false, 'keeps switch off until modal is confirmed');
  const riskModal = ctx.document.getElementById('sidebar-chat-risk-modal');
  const riskConfirmBtn = ctx.document.getElementById('btn-chat-risk-confirm');
  const riskCancelBtn = ctx.document.getElementById('btn-chat-risk-cancel');
  const riskList = ctx.document.getElementById('chat-risk-list');
  assert.equal(riskModal.hidden, false, 'risk confirmation modal is visible');
  const riskBoxes = riskList.querySelectorAll('input');
  assert.equal(riskBoxes.length, 3, 'renders 3 mandatory risk checkboxes');
  assert.equal(riskConfirmBtn.disabled, true, 'confirm button starts disabled');

  // Checking only 2 of 3 keeps confirm disabled
  riskBoxes[0].checked = true;
  riskBoxes[0].fire('change');
  riskBoxes[1].checked = true;
  riskBoxes[1].fire('change');
  assert.equal(riskConfirmBtn.disabled, true, 'confirm button stays disabled until all 3 boxes are checked');

  // Canceling closes modal without saving
  riskCancelBtn.fire('click');
  assert.equal(riskModal.hidden, true, 'cancel closes modal');
  assert.equal(apiCalls.length, callsBeforeEnable, 'cancel does not save sidebarExtensionsSection');

  // Re-opening resets all 3 boxes; checking all 3 enables confirm and saves true
  labsCb.checked = true;
  labsCb.fire('change');
  assert.equal(riskModal.hidden, false);
  const freshBoxes = riskList.querySelectorAll('input');
  assert.equal(freshBoxes.every((b) => b.checked === false), true, 're-opening resets all checkboxes');
  for (const box of freshBoxes) {
    box.checked = true;
    box.fire('change');
  }
  assert.equal(riskConfirmBtn.disabled, false, 'confirm button enables once all 3 are checked');
  riskConfirmBtn.fire('click');
  await flush();
  assert.equal(riskModal.hidden, true);
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'sidebarExtensionsSection', value: true });

  // Turning OFF saves immediately without modal
  const updatedCb = sectionsEl.querySelector('[data-group-id="labs"] [data-row-key="sidebarExtensionsSection"] input');
  assert.equal(updatedCb.checked, true);
  updatedCb.checked = false;
  updatedCb.fire('change');
  await flush();
  assert.equal(riskModal.hidden, true, 'turning OFF does not reopen risk modal');
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'sidebarExtensionsSection', value: false });

  // Verify all 5 locales define complete sidebarChatRisk copy
  const allTexts = vm.runInContext('TEXTS', ctx);
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const riskCopy = allTexts[lang]?.sidebarChatRisk;
    assert.ok(riskCopy?.rowBadge && riskCopy?.modalBadge && riskCopy?.title && riskCopy?.subtitle, `${lang} defines risk modal header`);
    assert.equal(Array.isArray(riskCopy?.items) && riskCopy.items.length, 3, `${lang} defines 3 risk items`);
    assert.ok(riskCopy?.footnote && riskCopy?.cancel && riskCopy?.confirm, `${lang} defines risk footer/actions`);
    assert.ok(riskCopy?.modalUnavailable && riskCopy?.restartRequired, `${lang} defines fail-closed and restart notices`);
  }
});

for (const legacy of [true, false]) {
  test('Studio bootstrap survives ' + (legacy ? 'a pre-rename script list' : 'missing rename routes'), async () => {
    const bundle = STUDIO_SCRIPT_PARTS.filter(file => !legacy || !file.endsWith('/smart-rename.js'));
    const { ctx, sectionsEl, docRef, apiCalls, windowEvents } = createStudioSettingsHarness({}, { bundle });
    await new Promise(setImmediate);
    vm.runInContext("setActiveTab('settings')", ctx);
    windowEvents.focus();
    await vm.runInContext('refreshStatus()', ctx);
    assert.equal(sectionsEl.querySelector('[data-row-key="smartRenameMenu"]'), null);
    assert.ok(sectionsEl.querySelector('[data-row-key="compactEnhance"]'));
    assert.equal(docRef.getElementById('cdp-banner').classList.contains('show'), true);
    assert.equal(apiCalls.filter(url => url === '/api/smart-rename/read').length, legacy ? 0 : 1);
  });
}

test('entering Settings and refocusing the panel both reload external rename preferences', async () => {
  const renameConfig = { autoMode: 'off' };
  const { ctx, windowEvents } = createStudioSettingsHarness({}, { bundle: STUDIO_SCRIPT_PARTS, renameConfig });
  await new Promise(setImmediate);
  renameConfig.autoMode = 'turn1';
  vm.runInContext("setActiveTab('settings')", ctx);
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('smartRenameState.autoMode', ctx), 'turn1');
  renameConfig.autoMode = 'turn2';
  windowEvents.focus();
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('smartRenameState.autoMode', ctx), 'turn2');
});

test('rename selects save in place with independent drafts, focus and localized feedback', async () => {
  const { ctx, setCustomFetchHandler, sectionsEl, docRef, flush } = createStudioSettingsHarness();
  const stored = { autoMode: 'turn2', promptPreset: 'verb', customPrompt: '' };
  const writes = [];
  let reject = false;
  setCustomFetchHandler(async (url, options) => {
    if (url.endsWith('/save')) {
      const patch = JSON.parse(options.body);
      writes.push(patch);
      if (reject) return Response.json({ ok: false }, { status: 409 });
      Object.assign(stored, patch);
    }
    return Response.json({ ok: true, config: stored, presetPrompts: { verb: 'Default prompt', topic: 'Topic prompt' } });
  });
  vm.runInContext("smartRenameState.loaded = false; showToast = (message, kind) => { globalThis.toastKind = kind; };", ctx);
  const q = sel => sectionsEl.querySelector(sel);
  const rename = () => q('[data-cluster-parent="smartRenameMenu"]');
  const compact = () => q('[data-cluster-parent="compactEnhance"] .compact-preset-input');
  const timing = () => rename().querySelector('[data-row-key="smartRenameAutoMode"] select');
  const preset = () => rename().querySelector('[data-row-key="smartRenamePreset"] select');
  const prompt = () => rename().querySelector('.smart-rename-input');
  const save = () => rename().querySelector('.smart-rename-save');
  q('[data-cluster-parent="compactEnhance"] .cluster-summary-btn').fire('click');
  q('[data-row-key="smartRenameMenu"] .row-label').fire('click');
  assert.equal(timing().disabled, true);
  await vm.runInContext('updateSmartRenameConfig()', ctx);
  assert.equal(timing().value, 'turn2');
  const notice = () => rename().querySelector('.smart-rename-notice');
  assert.equal(notice().hidden, false);
  assert.match(notice().textContent, /轻量模型/);
  assert.match(notice().textContent, /权限/);
  const models = { 'zh-CN': '轻量模型', 'zh-TW': '輕量模型', yue: '輕量模型', en: 'lightweight model', ja: '軽量モデル' };
  for (const [lang, model] of Object.entries(models)) {
    const { autoNotice, placeholder } = vm.runInContext("TEXTS['" + lang + "'].subCluster.smartRename", ctx);
    for (const text of [autoNotice, placeholder, i18nLocales.getUiStrings(lang).smartRenameRunning]) {
      assert.ok(text.includes(model), `${lang} mentions ${model}`);
      assert.doesNotMatch(text, /Hydrogen|Helium/i);
    }
    assert.match(autoNotice, /临时|臨時|temporary|一時的/, `${lang} autoNotice mentions temporary chat`);
    assert.match(autoNotice, /权限|權限|permissions|権限/, `${lang} autoNotice mentions host tool permissions`);
    assert.match(autoNotice, /删除|刪除|deleted|削除/, `${lang} autoNotice mentions auto deletion`);
  }
  assert.equal(rename().querySelector('.sub-seg-control'), null);
  assert.equal(prompt().value, 'Default prompt');
  assert.equal(save().disabled, true);
  const compactDraft = compact();
  compactDraft.value = 'Independent compact draft';
  compactDraft.fire('input');
  const mode = timing();
  mode.focus();
  mode.value = 'turn1';
  mode.fire('change');
  await flush();
  assert.deepEqual(writes, [{ autoMode: 'turn1' }]);
  assert.equal(timing(), mode);
  assert.equal(docRef.activeElement, mode);
  assert.equal(mode.value, 'turn1');
  assert.equal(compact(), compactDraft);
  assert.equal(compact().value, 'Independent compact draft');
  assert.equal(ctx.toastKind, 'ok');

  prompt().value = 'My title format';
  prompt().fire('input');
  const summary = () => rename().querySelector('.cluster-summary-btn');
  summary().focus();
  summary().fire('click');
  assert.equal(docRef.activeElement, summary());
  assert.equal(prompt(), null);
  summary().fire('click');
  assert.equal(prompt().value, 'My title format');
  reject = true;
  const picker = preset();
  picker.focus();
  picker.value = 'topic';
  picker.fire('change');
  await flush();
  assert.equal(ctx.toastKind, 'err');
  assert.equal(picker.value, 'verb');
  assert.equal(docRef.activeElement, picker);
  assert.equal(prompt().value, 'My title format');
  assert.equal(save().disabled, false);
  reject = false;
  picker.value = 'topic';
  picker.fire('change');
  await flush();
  assert.equal(picker.value, 'topic');
  assert.equal(prompt().value, 'My title format');
  stored.autoMode = 'off';
  await vm.runInContext('updateSmartRenameConfig()', ctx);
  assert.equal(notice().hidden, true);
  assert.equal(timing().value, 'off');
  assert.equal(prompt().value, 'My title format');
  prompt().focus();
  prompt().fire('keydown', { ctrlKey: true, key: 'Enter' });
  await flush();
  assert.deepEqual(writes.at(-1), { promptPreset: 'custom', customPrompt: 'My title format' });
  assert.equal(docRef.activeElement, prompt());
  assert.equal(save().disabled, true);
  prompt().value = 'Draft to discard';
  prompt().fire('input');
  vm.runInContext('resetStudioUiPreferences()', ctx);
  assert.equal(vm.runInContext('smartRenameState.draftValue', ctx), null);
  assert.equal(vm.runInContext("expandedClusters.has('smartRenameMenu')", ctx), false);
});

test('Risk confirmation modal fails closed when DOM is missing, traps Tab/Shift+Tab with inert siblings, and guides restart on old backend rejection', async () => {
  // 1. Missing modal DOM fails closed: keeps checkbox off, does NOT call /api/config, shows reload toast
  const missingHarness = createStudioSettingsHarness(
    { receivePrerelease: true, sidebarExtensionsSection: false, language: 'zh-CN' },
    { missingIds: ['sidebar-chat-risk-modal'] }
  );
  const missingCb = missingHarness.sectionsEl.querySelector('[data-row-key="sidebarExtensionsSection"] input');
  assert.ok(missingCb);
  missingCb.checked = true;
  missingCb.fire('change');
  await missingHarness.flush();
  assert.equal(missingCb.checked, false, 'switch stays unchecked when risk modal DOM is missing');
  assert.equal(missingHarness.apiCalls.length, 0, 'must fail closed and never save sidebarExtensionsSection=true without modal');
  assert.match(missingHarness.toastEl.textContent, /重新加载|Studio/);
  assert.equal(missingHarness.toastEl.classList.contains('is-err'), true);

  // Missing inner controls (e.g. confirm button) also fails closed
  const partialHarness = createStudioSettingsHarness(
    { receivePrerelease: true, sidebarExtensionsSection: false, language: 'en' },
    { missingIds: ['btn-chat-risk-confirm'] }
  );
  const partialCb = partialHarness.sectionsEl.querySelector('[data-row-key="sidebarExtensionsSection"] input');
  partialCb.checked = true;
  partialCb.fire('change');
  await partialHarness.flush();
  assert.equal(partialCb.checked, false);
  assert.equal(partialHarness.apiCalls.length, 0);
  assert.match(partialHarness.toastEl.textContent, /Reload/i);

  // 2. Full shell DOM: inert applied on background siblings, Tab/Shift+Tab trapped inside modal, focus restored only if connected
  const trapHarness = createStudioSettingsHarness(
    { receivePrerelease: true, sidebarExtensionsSection: false, language: 'en' },
    { shellModalTree: true }
  );
  const trapCb = trapHarness.sectionsEl.querySelector('[data-row-key="sidebarExtensionsSection"] input');
  trapCb.isConnected = true;
  trapCb.checked = true;
  trapCb.fire('change');
  await trapHarness.flush();

  const modal = trapHarness.docRef.getElementById('sidebar-chat-risk-modal');
  const list = trapHarness.docRef.getElementById('chat-risk-list');
  const cancelBtn = trapHarness.docRef.getElementById('btn-chat-risk-cancel');
  const confirmBtn = trapHarness.docRef.getElementById('btn-chat-risk-confirm');
  const boxes = list.querySelectorAll('input');

  assert.equal(modal.hidden, false);
  assert.equal(trapHarness.headerSiblingEl.hasAttribute('inert'), true, 'marks background header inert');
  assert.equal(trapHarness.panelSettingsEl.hasAttribute('inert'), true, 'marks background settings panel inert');
  assert.equal(trapHarness.toastEl.hasAttribute('inert'), false, 'toast remains unaffected');
  assert.equal(trapHarness.docRef.activeElement, boxes[0], 'initial focus lands on first checkbox');

  // Shift+Tab on first checkbox wraps to cancelBtn (since confirmBtn is disabled)
  let prevented = false;
  trapHarness.docRef.fire('keydown', { key: 'Tab', shiftKey: true, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(trapHarness.docRef.activeElement, cancelBtn, 'Shift+Tab wraps to last enabled focusable (cancelBtn)');

  // Tab on cancelBtn wraps back to first checkbox while confirmBtn is disabled
  prevented = false;
  trapHarness.docRef.fire('keydown', { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(trapHarness.docRef.activeElement, boxes[0], 'Tab wraps from cancelBtn back to first checkbox');

  // Once all 3 boxes are checked, confirmBtn becomes enabled and joins the Tab wrap cycle
  for (const box of boxes) {
    box.checked = true;
    box.fire('change');
  }
  assert.equal(confirmBtn.disabled, false);
  boxes[0].focus();
  trapHarness.docRef.fire('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(trapHarness.docRef.activeElement, confirmBtn, 'Shift+Tab wraps to enabled confirmBtn');
  trapHarness.docRef.fire('keydown', { key: 'Tab', shiftKey: false });
  assert.equal(trapHarness.docRef.activeElement, boxes[0], 'Tab wraps from confirmBtn back to first checkbox');

  // Escape closes modal, clears inert, and restores focus to connected trigger
  trapHarness.docRef.fire('keydown', { key: 'Escape' });
  assert.equal(modal.hidden, true);
  assert.equal(trapHarness.headerSiblingEl.hasAttribute('inert'), false, 'restores inert on close');
  assert.equal(trapHarness.panelSettingsEl.hasAttribute('inert'), false, 'restores inert on close');
  assert.equal(trapHarness.docRef.activeElement, trapCb, 'restores focus to connected trigger');

  // Reopen and detach trigger -> closing must NOT focus a disconnected trigger
  trapCb.checked = true;
  trapCb.fire('change');
  trapCb.isConnected = false;
  const focusCountBeforeClose = trapHarness.focusCalls.length;
  trapHarness.docRef.fire('keydown', { key: 'Escape' });
  assert.equal(modal.hidden, true);
  assert.equal(trapHarness.focusCalls.length, focusCountBeforeClose, 'does not focus detached activeRiskModalTrigger');

  // 3. Mixed-version old Sidecar backend rejecting sidebarExtensionsSection=true shows restart guidance
  trapHarness.setCustomFetchHandler(async (url, opts) => {
    const payload = JSON.parse(opts.body);
    trapHarness.apiCalls.push({ url, payload });
    return {
      ok: true,
      json: async () => ({
        ok: false,
        applied: [],
        rejected: ['sidebarExtensionsSection'],
        config: { ...cdp.DEFAULT_CONFIG, language: 'en', receivePrerelease: true, sidebarExtensionsSection: false },
      }),
    };
  });
  const liveCb = trapHarness.sectionsEl.querySelector('[data-row-key="sidebarExtensionsSection"] input');
  liveCb.checked = true;
  liveCb.fire('change');
  for (const box of list.querySelectorAll('input')) {
    box.checked = true;
    box.fire('change');
  }
  confirmBtn.fire('click');
  await trapHarness.flush();
  assert.equal(modal.hidden, true);
  assert.match(trapHarness.toastEl.textContent, /Restart Antigravity/i, 'shows friendly restart guidance instead of generic invalid error');
  assert.equal(trapHarness.toastEl.classList.contains('is-err'), true);
  assert.equal(trapHarness.sectionsEl.querySelector('[data-row-key="sidebarExtensionsSection"] input').checked, false);
});

test('theme and appearance use separate native dropdowns and preserve keyboard focus', async () => {
  const { sectionsEl, docRef, apiCalls, getHostThemeRequests, flush } = createStudioSettingsHarness({ palette: 'claude-dark' });
  const row = key => sectionsEl.querySelector('[data-row-key="' + key + '"]');
  const select = key => row(key)?.querySelector('select');
  const current = key => select(key).children.filter(option => option.selected).map(option => option.value);
  const choose = async (key, value) => {
    const control = select(key);
    control.focus();
    control.value = value;
    control.fire('change');
    await flush();
    assert.deepEqual(current(key), [value]);
    assert.equal(docRef.activeElement, select(key));
  };
  const body = row('homeLayout').parentElement;
  assert.equal(row('paletteFollowSystem'), null);
  for (const key of ['palette', 'paletteMode']) {
    assert.ok(row(key).parentElement === body, key + ' uses the same row hover and spacing as Home Layout');
    assert.equal(row(key).classList.contains('is-attached-sub'), false);
    assert.equal(row(key).querySelector('input, button'), null);
    assert.equal(row(key).querySelectorAll('select').length, 1);
    assert.equal(select(key).getAttribute('aria-label'), row(key).querySelector('.row-name').textContent);
  }
  assert.deepEqual(select('palette').children.map(opt => opt.value), ['claude', 'obsidian', 'host']);
  assert.deepEqual(select('paletteMode').children.map(opt => opt.value), ['system', 'light', 'dark']);
  assert.equal(row('palette').querySelector('.row-desc'), null);
  assert.match(row('paletteMode').querySelector('.row-desc')?.textContent || '', /Antigravity/);
  assert.deepEqual(current('palette'), ['claude']);
  assert.deepEqual(current('paletteMode'), ['dark']);
  const reqsBeforeSystem = getHostThemeRequests();
  await choose('paletteMode', 'system');
  assert.deepEqual(apiCalls.at(-1).payload, { updates: { paletteFollowSystem: true } });
  assert.equal(getHostThemeRequests(), reqsBeforeSystem + 1, 'enabling System appearance requests host theme handshake');
  const afterSystem = apiCalls.length;
  await choose('paletteMode', 'system');
  assert.equal(apiCalls.length, afterSystem, 'selecting the current mode does not save');
  await choose('palette', 'obsidian');
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'palette', value: 'obsidian-dark' });
  assert.deepEqual(current('paletteMode'), ['system']);
  const beforeManual = apiCalls.length;
  await choose('paletteMode', 'light');
  assert.equal(apiCalls.length, beforeManual + 1, 'change the palette and leave System in one request');
  assert.deepEqual(apiCalls.at(-1).payload, { updates: { palette: 'obsidian', paletteFollowSystem: false } });
  await choose('paletteMode', 'dark');
  assert.deepEqual(apiCalls.at(-1).payload, { updates: { palette: 'obsidian-dark', paletteFollowSystem: false } });
  await choose('paletteMode', 'system');
  await choose('paletteMode', 'dark');
  assert.deepEqual(apiCalls.at(-1).payload, { updates: { palette: 'obsidian-dark', paletteFollowSystem: false } });
  await choose('palette', 'host');
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'palette', value: 'host' });
  assert.equal(row('paletteMode'), null);
  assert.match(row('palette').querySelector('.row-desc').textContent, /Antigravity/);
  await choose('palette', 'claude');
  assert.ok(select('paletteMode'));
  assert.equal(apiCalls.filter(c => c.payload?.key === 'paletteMode').length, 0);
});

test('stale second window explicit Dark save always sends palette and paletteFollowSystem: false (cached manual vs server system)', async () => {
  const winB = createStudioSettingsHarness({ palette: 'claude', paletteFollowSystem: false });
  let serverCfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', palette: 'claude', paletteFollowSystem: true };
  winB.setCustomFetchHandler(async (url, opts) => {
    const payload = JSON.parse(opts.body);
    winB.apiCalls.push({ url, payload });
    const updates = payload.updates || { [payload.key]: payload.value };
    serverCfg = { ...serverCfg, ...updates };
    return { ok: true, json: async () => ({ ok: true, config: { ...serverCfg } }) };
  });

  const modeSelect = winB.sectionsEl.querySelector('[data-row-key="paletteMode"] select');
  modeSelect.value = 'dark';
  modeSelect.fire('change');
  await winB.flush();

  assert.deepEqual(winB.apiCalls.at(-1).payload, {
    updates: { palette: 'claude-dark', paletteFollowSystem: false },
  });
  assert.equal(serverCfg.palette, 'claude-dark');
  assert.equal(serverCfg.paletteFollowSystem, false);
  assert.equal(
    winB.sectionsEl.querySelector('[data-row-key="paletteMode"] select').children.find(o => o.selected).value,
    'dark',
  );
});

test('stale second window explicit Dark save always sends palette and paletteFollowSystem: false (cached system-dark vs server light)', async () => {
  const winB = createStudioSettingsHarness({ palette: 'claude-dark', paletteFollowSystem: true });
  let serverCfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', palette: 'claude', paletteFollowSystem: false };
  winB.setCustomFetchHandler(async (url, opts) => {
    const payload = JSON.parse(opts.body);
    winB.apiCalls.push({ url, payload });
    const updates = payload.updates || { [payload.key]: payload.value };
    serverCfg = { ...serverCfg, ...updates };
    return { ok: true, json: async () => ({ ok: true, config: { ...serverCfg } }) };
  });

  const modeSelect = winB.sectionsEl.querySelector('[data-row-key="paletteMode"] select');
  modeSelect.value = 'dark';
  modeSelect.fire('change');
  await winB.flush();

  assert.deepEqual(winB.apiCalls.at(-1).payload, {
    updates: { palette: 'claude-dark', paletteFollowSystem: false },
  });
  assert.equal(serverCfg.palette, 'claude-dark');
  assert.equal(serverCfg.paletteFollowSystem, false);
  assert.equal(
    winB.sectionsEl.querySelector('[data-row-key="paletteMode"] select').children.find(o => o.selected).value,
    'dark',
  );
});

test('rapid dropdown changes resolve against queued appearance and theme settings', async () => {
  const { sectionsEl, apiCalls, flush } = createStudioSettingsHarness({ palette: 'claude-dark', paletteFollowSystem: true });
  const select = key => sectionsEl.querySelector('[data-row-key="' + key + '"] select');
  assert.equal(select('paletteMode').children.find(opt => opt.selected).value, 'system');
  for (const [key, value] of [['paletteMode', 'light'], ['palette', 'obsidian'], ['paletteMode', 'system']]) {
    select(key).value = value;
    select(key).fire('change');
  }
  await flush();
  assert.deepEqual(apiCalls.slice(-3).map(call => call.payload), [
    { updates: { palette: 'claude', paletteFollowSystem: false } },
    { key: 'palette', value: 'obsidian' },
    { updates: { paletteFollowSystem: true } },
  ]);
  assert.equal(select('palette').children.find(opt => opt.selected).value, 'obsidian');
  assert.equal(select('paletteMode').children.find(opt => opt.selected).value, 'system');
});

test('turnBadges collapsible summary drawer toggles turnBadgeHeatBar, switches turnBadgeHeatMode segmented pills, resets on parent/stats OFF, and restores focus', async () => {
  const { ctx, sectionsEl, docRef, apiCalls, flush } = createStudioSettingsHarness({
    usageStatsEnabled: true,
    turnBadges: true,
    turnBadgeHeatBar: false,
    turnBadgeHeatMode: 'default',
  });

  const cluster = () => sectionsEl.querySelector('[data-cluster-parent="turnBadges"]');
  const summaryBtn = () => cluster()?.querySelector('button.cluster-summary-btn[data-cluster-key="turnBadges"]');
  const summaryText = () => summaryBtn()?.querySelector('.cluster-summary-text')?.textContent;
  const drawer = () => cluster()?.querySelector('.cluster-drawer');
  const heatCb = () => drawer()?.querySelector('[data-row-key="turnBadgeHeatBar"] input');
  const modePill = val => drawer()?.querySelector(`button.sub-seg-btn[data-seg-key="turnBadgeHeatMode"][data-seg-val="${val}"]`);

  // 1. Collapsed by default with off summary
  assert.ok(cluster());
  assert.equal(summaryBtn().getAttribute('aria-expanded'), 'false');
  assert.equal(drawer(), null);
  assert.equal(summaryText(), '热力条：关');

  // 2. Click summary button -> expands drawer, preserves focus on summary button, hides turnBadgeHeatMode when heat bar is off
  summaryBtn().focus();
  summaryBtn().fire('click');
  assert.equal(summaryBtn().getAttribute('aria-expanded'), 'true');
  assert.ok(drawer());
  assert.equal(docRef.activeElement, summaryBtn());
  assert.ok(drawer().querySelector('[data-row-key="turnBadgeHeatBar"] .switch.is-sub-sm'));
  assert.equal(heatCb().getAttribute('aria-label'), '轮次底部热力条', 'turnBadgeHeatBar switch exposes localized aria-label');
  assert.equal(heatCb().checked, false);
  assert.equal(drawer().querySelector('[data-row-key="turnBadgeHeatMode"]'), null, 'turnBadgeHeatMode hides when turnBadgeHeatBar is off');

  // 3. Toggle turnBadgeHeatBar ON -> keeps drawer open, updates summary, reveals segmented mode pills, preserves focus
  heatCb().focus();
  heatCb().checked = true;
  heatCb().fire('change');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'turnBadgeHeatBar', value: true });
  assert.ok(drawer());
  assert.equal(heatCb().checked, true);
  assert.equal(summaryText(), '热力条 · 默认');
  assert.equal(docRef.activeElement, heatCb());
  assert.ok(drawer().querySelector('[data-row-key="turnBadgeHeatMode"] .sub-seg-control'));
  assert.equal(modePill('default').getAttribute('aria-pressed'), 'true');
  assert.equal(modePill('context').getAttribute('aria-pressed'), 'false');

  // 4. Click context pill -> saves, keeps drawer open, updates summary, preserves focus on context pill
  modePill('context').focus();
  modePill('context').fire('click');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'turnBadgeHeatMode', value: 'context' });
  assert.ok(drawer());
  assert.equal(summaryText(), '热力条 · 上下文');
  assert.equal(modePill('default').getAttribute('aria-pressed'), 'false');
  assert.equal(modePill('context').getAttribute('aria-pressed'), 'true');
  assert.equal(docRef.activeElement, modePill('context'));

  // 5. Turn turnBadgeHeatBar OFF while context pill holds focus -> hides mode row, updates summary, restores focus to heatCb
  await ctx.saveOne('turnBadgeHeatBar', false);
  await flush();
  assert.equal(drawer().querySelector('[data-row-key="turnBadgeHeatMode"]'), null);
  assert.equal(summaryText(), '热力条：关');
  assert.equal(docRef.activeElement, heatCb());

  // 6. Turn parent turnBadges OFF -> unwraps cluster & resets expansion; turning back ON starts collapsed
  const parentOffCb = cluster().querySelector('[data-row-key="turnBadges"] input');
  parentOffCb.checked = false;
  parentOffCb.fire('change');
  await flush();
  assert.equal(cluster(), null);
  assert.ok(sectionsEl.querySelector('[data-row-key="turnBadges"]'));

  const parentOnCb = sectionsEl.querySelector('[data-row-key="turnBadges"] input');
  parentOnCb.checked = true;
  parentOnCb.fire('change');
  await flush();
  assert.equal(summaryBtn().getAttribute('aria-expanded'), 'false');
  assert.equal(drawer(), null);

  // 7. Expand again, then turn usageStatsEnabled OFF and back ON -> resets turnBadges back to collapsed
  summaryBtn().fire('click');
  assert.equal(summaryBtn().getAttribute('aria-expanded'), 'true');
  assert.ok(drawer());

  const statsOffCb = sectionsEl.querySelector('[data-row-key="usageStatsEnabled"] input');
  statsOffCb.checked = false;
  statsOffCb.fire('change');
  await flush();
  const statsOnCb = sectionsEl.querySelector('[data-row-key="usageStatsEnabled"] input');
  statsOnCb.checked = true;
  statsOnCb.fire('change');
  await flush();
  assert.equal(summaryBtn().getAttribute('aria-expanded'), 'false');
  assert.equal(drawer(), null);
});

test('full Studio bundle keeps Updates & Notifications collapsed during Fine-Tuning re-renders and restores footer on reset', async () => {
  const { ctx, docRef } = createStudioSettingsHarness({}, { bundle: STUDIO_SCRIPT_PARTS });
  const panelSettings = docRef.getElementById('panel-settings');
  const updateSec = docRef.getElementById('update-section');
  updateSec.classList.add('section');
  updateSec.setAttribute('data-group-id', 'updates');
  const notifySec = docRef.getElementById('notify-section');
  notifySec.classList.add('section');
  notifySec.setAttribute('data-group-id', 'notify');
  panelSettings.append(notifySec, updateSec);

  ctx.renderStaticChrome();
  ctx.renderForm(cdp.DEFAULT_CONFIG, { force: true });

  // 1. Open Fine-Tuning from Updates, then re-render static chrome + update card
  ctx.setSettingsAccordionOpen('updates');
  assert.equal(updateSec.classList.contains('is-collapsed'), false);
  ctx.openFineTuneView();
  ctx.renderStaticChrome();
  ctx.renderUpdateCard();
  assert.equal(updateSec.classList.contains('is-collapsed'), true, 'Updates must stay collapsed while Fine-Tuning is open');
  assert.equal(notifySec.classList.contains('is-collapsed'), true, 'Notifications must stay collapsed while Fine-Tuning is open');

  // 2. Open Fine-Tuning from Notifications, then re-render notify section
  ctx.setSettingsAccordionOpen('notify');
  assert.equal(notifySec.classList.contains('is-collapsed'), false);
  ctx.openFineTuneView();
  ctx.renderNotifySection({ rebuildCreds: false });
  ctx.renderStaticChrome();
  assert.equal(notifySec.classList.contains('is-collapsed'), true, 'Notifications must stay collapsed after renderNotifySection while Fine-Tuning is open');
  assert.equal(updateSec.classList.contains('is-collapsed'), true);
  assert.equal(docRef.getElementById('btn-fine-tune').hidden, true);

  // 3. Reset preferences restores both footer trigger and separator
  ctx.resetStudioUiPreferences();
  ctx.renderStaticChrome();
  ctx.renderForm(cdp.DEFAULT_CONFIG, { force: true });
  ctx.syncSettingsAccordionDom();
  assert.equal(docRef.getElementById('btn-fine-tune').hidden, false);
  assert.equal(docRef.getElementById('footer-actions-sep').hidden, false);
});

test('Language & Translation renders top sunset banner and shows unseen red exclamation badge until actually viewed', () => {
  const { ctx, sectionsEl, docRef } = createStudioSettingsHarness({}, { bundle: STUDIO_SCRIPT_PARTS });
  const rail = docRef.getElementById('settings-rail');

  // Initial state: active tab is 'chat' (not viewing Settings -> Language)
  ctx.renderStaticChrome();
  ctx.renderForm(cdp.DEFAULT_CONFIG, { force: true });
  ctx.renderSettingsRail();

  // Sunset banner is placed at the very top of Language & Translation body
  const transBody = sectionsEl.querySelector('[data-group-id="translation"] .section-body');
  assert.ok(transBody, 'translation section body should render');
  const firstChild = transBody.children[0];
  assert.ok(firstChild?.classList?.contains('i18n-sunset-banner'), 'sunset banner must be first child of translation body');
  assert.equal(firstChild.getAttribute('data-role'), 'official-i18n-note');
  assert.ok(firstChild.querySelector('.i18n-sunset-banner-title')?.textContent?.includes('退役'));

  // While on Chat tab, even if accordion happens to point to translation, badge stays unseen
  const getBadge = () => rail.querySelector('button.settings-rail-btn[data-group-id="translation"] .settings-rail-alert');
  assert.ok(getBadge(), 'unseen red ! badge must appear on Language rail button initially');
  assert.equal(getBadge().textContent, '!');
  ctx.setSettingsAccordionOpen('translation');
  ctx.renderSettingsRail();
  assert.ok(getBadge(), 'badge must stay unseen until Settings tab is actually active');

  // Switching to Settings tab while Language is open marks it seen and removes the badge immediately
  ctx.setActiveTab('settings');
  assert.equal(getBadge(), null, 'badge disappears once user views Language & Translation');
  assert.equal(ctx.window.localStorage.getItem('agCsStudioI18nSunsetNoticeSeenV1'), '1');

  // Re-rendering the rail keeps badge permanently hidden
  ctx.renderSettingsRail();
  assert.equal(getBadge(), null, 'badge stays hidden across re-renders after seen');

  // Resetting UI preferences clears seen state so badge can show again
  ctx.resetStudioUiPreferences();
  ctx.renderSettingsRail();
  assert.ok(getBadge(), 'resetStudioUiPreferences clears seen marker');
});
