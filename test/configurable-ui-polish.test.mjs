import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { matchesSelector, buildChildrenFromHtml } from './helpers/mock-dom.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cdp = require('../src/cdp.js');

function createPolishHarness({
  orchestratorSelected = false,
  turns = [],
  sysTokens = 0,
  msgTokens = 1000,
  realV240Dom = false,
  modelOptions: customModelOptions = null,
  orchestratorPlanners: customPlanners = null,
  selectedModelIndex = null,
  noFiber = false,
  noSetter = false,
  noPlannerSetter = false,
  noEffortSpan = false,
  labelPrefix = null,
  lastStepEpochMs = 0,
  manualRaf = false,
} = {}) {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const props = new Map();
    const listeners = new Map();
    let rawHtml = '';
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      children,
      get childNodes() {
        return el._text ? [{ nodeType: 3, nodeValue: el._text, textContent: el._text }, ...children] : children;
      },
      get childElementCount() { return children.length; },
      _text: opts.text || '',
      get textContent() {
        if (children.length === 0) return el._text;
        return el._text + children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        el._text = String(v ?? '');
        children.length = 0;
        rawHtml = '';
      },
      get innerHTML() {
        return rawHtml || children.map((c) => `<${c.tagName.toLowerCase()}>${c.innerHTML}</${c.tagName.toLowerCase()}>`).join('');
      },
      set innerHTML(v) {
        rawHtml = String(v ?? '');
        el._text = '';
        buildChildrenFromHtml(el, rawHtml, makeEl);
      },
      style: {
        setProperty(k, v) { props.set(k, String(v)); },
        getPropertyValue(k) { return props.get(k) || ''; },
        removeProperty(k) { props.delete(k); },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, f) { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
        contains(c) { return classes.has(c); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get isConnected() {
        let p = el;
        while (p) { if (p === html) return true; p = p.parentElement; }
        return false;
      },
      get nextSibling() {
        if (!el.parentElement) return null;
        const sibs = el.parentElement.children;
        const idx = sibs.indexOf(el);
        return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      getAttributeNames() { return [...attrs.keys()]; },
      appendChild(ch) {
        if (ch.parentElement && ch.parentElement !== el) {
          const idx = ch.parentElement.children.indexOf(ch);
          if (idx >= 0) ch.parentElement.children.splice(idx, 1);
        } else if (ch.parentElement === el) {
          const idx = children.indexOf(ch);
          if (idx >= 0) children.splice(idx, 1);
        }
        ch.parentElement = el;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ref) return el.appendChild(ch);
        if (ch.parentElement) {
          const old = ch.parentElement.children.indexOf(ch);
          if (old >= 0) ch.parentElement.children.splice(old, 1);
        }
        const idx = children.indexOf(ref);
        ch.parentElement = el;
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        return ch;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      contains(other) {
        let cur = other;
        while (cur) { if (cur === el) return true; cur = cur.parentElement; }
        return false;
      },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      dispatch(t, extra = {}) {
        const ev = { type: t, target: el, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const fn of [...(listeners.get(t) || [])]) fn(ev);
      },
      getBoundingClientRect: () => ({ left: 100, top: 200, right: 320, bottom: 224, width: 220, height: 24 }),
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (matchesSelector(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      matches(sel) { return matchesSelector(el, sel); },
      closest(sel) {
        let cur = el;
        while (cur) { if (matchesSelector(cur, sel)) return cur; cur = cur.parentElement; }
        return null;
      },
    };
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-light' });
  html.appendChild(head);
  html.appendChild(body);

  const cascadeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const turnHost = makeEl('div', { attrs: { 'data-turn-content': '1' } });
  const assistantResp = makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Done' });
  turnHost.appendChild(assistantResp);
  convView.appendChild(turnHost);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const tier1 = makeEl('div', { className: 'relative w-full' });
  const editorEl = makeEl('div', { attrs: { 'data-lexical-editor': 'true' } });
  tier1.appendChild(editorEl);
  card.appendChild(tier1);

  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const leftWrap = makeEl('div');
  const leftFlex = makeEl('div', { className: 'flex' });
  const leftInner = makeEl('div', { className: 'flex' });
  const modelWrap = makeEl('div', { className: 'no-focus-agent-input' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const labelOuter = makeEl('span', { attrs: { 'data-testid': 'model-selector-trigger-label' } });
  let nameSpan = null;
  let effortSpan = null;
  if (realV240Dom) {
    labelOuter._text = labelPrefix !== null ? labelPrefix : 'Gemini 4 Neon';
    if (!noEffortSpan) {
      effortSpan = makeEl('span', { className: 'opacity-70', text: ' High' });
      labelOuter.appendChild(effortSpan);
    }
  } else {
    nameSpan = makeEl('span', { text: 'Gemini 4 Neon' });
    if (orchestratorSelected) labelOuter._text = labelPrefix !== null ? labelPrefix : 'Orchestrator ';
    else if (labelPrefix !== null) labelOuter._text = labelPrefix;
    labelOuter.appendChild(nameSpan);
    if (!noEffortSpan) {
      effortSpan = makeEl('span', { text: 'High' });
      labelOuter.appendChild(effortSpan);
    }
  }
  modelBtn.appendChild(labelOuter);

  const defaultModelOptions = [
    { label: 'Gemini 4 Neon (Low)', model: 'MODEL_NEON_LOW', value: 'm1' },
    { label: 'Gemini 4 Neon (Medium)', model: 'MODEL_NEON_MED', value: 'm2' },
    { label: 'Gemini 4 Neon (High)', model: 'MODEL_NEON_HIGH', value: 'm3' },
    { label: 'Orchestrator (Gemini 4 Neon)', model: 'MODEL_ORCH', value: 'orch' },
  ];
  const defaultPlanners = [
    { label: 'Gemini 4 Neon (Low)', modelId: 'MODEL_NEON_LOW', value: 'p_low' },
    { label: 'Gemini 4 Neon (Medium)', modelId: 'MODEL_NEON_MED', value: 'p_med' },
    { label: 'Gemini 4 Neon (High)', modelId: 'MODEL_NEON_HIGH', value: 'p_high' },
  ];
  let modelOptions = customModelOptions ? customModelOptions.slice() : defaultModelOptions;
  let orchestratorPlanners = customPlanners ? customPlanners.slice() : defaultPlanners;
  let selectedModel =
    selectedModelIndex !== null
      ? modelOptions[selectedModelIndex]
      : orchestratorSelected
      ? modelOptions[modelOptions.length - 1]
      : modelOptions[Math.min(2, modelOptions.length - 1)];
  let selectedPlanner = orchestratorPlanners[orchestratorPlanners.length - 1]?.value;
  const setModelCalls = [];
  const selectPlannerCalls = [];
  const fiberProps = {
    get modelOptions() { return modelOptions; },
    get selectedModel() { return selectedModel; },
    ...(noSetter ? {} : { setSelectedModel(opt) { selectedModel = opt; setModelCalls.push(opt); } }),
    get orchestratorPlanners() { return orchestratorPlanners; },
    get orchestratorDefaultPlanner() { return orchestratorPlanners[orchestratorPlanners.length - 1] || null; },
    orchestratorPick: {
      get selected() { return selectedPlanner; },
      ...(noPlannerSetter ? {} : { select(v) { selectedPlanner = v; selectPlannerCalls.push(v); } }),
    },
  };
  if (!noFiber) {
    modelBtn.__reactFiber$test = {
      memoizedProps: fiberProps,
      return: null,
    };
  }

  modelWrap.appendChild(modelBtn);
  leftInner.appendChild(modelWrap);
  leftFlex.appendChild(leftInner);
  leftWrap.appendChild(leftFlex);
  footer.appendChild(leftWrap);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const turnHosts = [];
  if (turns.length > 1) {
    convView.removeChild(turnHost);
    for (let i = 0; i < turns.length; i++) {
      const th = makeEl('div', { attrs: { 'data-turn-content': String(i + 1) } });
      th.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: `Done ${i + 1}` }));
      convView.insertBefore(th, inputBox);
      turnHosts.push(th);
    }
  } else {
    turnHosts.push(turnHost);
  }

  let stepCursor = 0;
  const trajSteps = [];
  const trajMeta = [];
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    const startIdx = stepCursor;
    trajSteps.push({ status: 3, step: { case: 'userInput', value: { query: t.prompt || 'Hi' } } });
    stepCursor += 1;
    for (let j = 0; j < (t.toolCalls || 0); j++) {
      trajSteps.push({ status: 3, step: { case: 'viewFile', value: { path: 'a.js' } } });
      stepCursor += 1;
    }
    const respStep = {
      status: 3,
      step: { case: 'plannerResponse', value: { response: 'Ok' } },
      ...(lastStepEpochMs && i === turns.length - 1
        ? { metadata: { completedAt: new Date(lastStepEpochMs).toISOString() } }
        : {}),
    };
    trajSteps.push(respStep);
    const endIdx = stepCursor;
    stepCursor += 1;
    trajMeta.push({
      stepIndices: [startIdx, endIdx],
      metadata: {
        value: {
          modelDisplayName: t.model || 'Gemini 4 Neon (High)',
          usage: {
            inputTokens: String(t.input || 1000),
            cacheReadTokens: String(t.cache || 9000),
            outputTokens: String(t.output ?? 300),
            ...(t.thinking != null ? { thinkingTokens: String(t.thinking) } : {}),
          },
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: t.ctxUsed || 20000, maxContextTokens: t.ctxMax || 200000 } },
          ...(lastStepEpochMs && i === turns.length - 1 ? { completedAt: new Date(lastStepEpochMs).toISOString() } : {}),
        },
      },
    });
  }
  const trajPayload = {
    trajectory: {
      steps: trajSteps,
      generatorMetadata: trajMeta,
    },
  };

  const docListeners = new Map();
  const doc = {
    readyState: 'complete',
    hidden: false,
    documentElement: html,
    head,
    body,
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    createElement: (tag) => makeEl(tag),
    addEventListener: (t, fn) => { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn); },
    removeEventListener: (t, fn) => docListeners.get(t)?.delete(fn),
  };

  const store = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeId]: { summary: 'Demo', stepCount: trajPayload.trajectory.steps.length, status: 1 } },
      },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [{ label: 'Gemini 4 Neon (High)', quotaInfo: { remainingFraction: 0.8 } }],
        },
      },
    }),
    dispatch() {},
    subscribe() { return () => {}; },
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId, store },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return trajPayload; },
        },
      },
    },
    return: null,
  };
  const rootFiber = {
    child: { memoizedProps: { store } },
    memoizedProps: {},
    sibling: null,
  };
  const appRoot = makeEl('div');
  appRoot._reactRootContainer = { _internalRoot: { current: rootFiber } };
  body.appendChild(appRoot);

  const scheduledTimeoutDelays = [];
  const winListeners = new Map();
  let nextManualRafId = 1;
  const pendingManualRafs = new Map();
  const sandbox = {
    window: null,
    document: doc,
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/', search: '', href: 'http://127.0.0.1:3000/' },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } },
    addEventListener: (t, fn) => { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); },
    removeEventListener: (t, fn) => winListeners.get(t)?.delete(fn),
    getComputedStyle: () => ({ display: 'flex', visibility: 'visible', opacity: '1', backgroundColor: 'rgb(255,255,255)' }),
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => {
      if (manualRaf) {
        const id = nextManualRafId++;
        pendingManualRafs.set(id, fn);
        return id;
      }
      const id = setTimeout(() => { timers.delete(id); fn(Date.now()); }, 5);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => {
      if (manualRaf) {
        pendingManualRafs.delete(id);
        return;
      }
      clearTimeout(id);
      timers.delete(id);
    },
    setTimeout: (fn, ms) => { scheduledTimeoutDelays.push(ms); const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    electronNative: {
      getCascadeTrajectory: async () => trajPayload,
    },
    URL,
    Promise,
    Set,
    Map,
    WeakMap,
    Symbol,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);

  return {
    sandbox,
    html,
    body,
    convView,
    inputBox,
    card,
    footer,
    modelWrap,
    modelBtn,
    labelOuter,
    nameSpan,
    effortSpan,
    turnHosts,
    makeEl,
    setModelCalls,
    selectPlannerCalls,
    scheduledTimeoutDelays,
    pendingManualRafs,
    flushRafs() {
      const entries = [...pendingManualRafs.entries()];
      pendingManualRafs.clear();
      for (const [, fn] of entries) fn(Date.now());
    },
    dispatchDoc(type, ev = {}) {
      const eventObj = { type, stopPropagation() {}, stopImmediatePropagation() {}, preventDefault() {}, ...ev };
      for (const fn of [...(docListeners.get(type) || [])]) fn(eventObj);
      return eventObj;
    },
    dispatchWin(type, ev = {}) {
      const eventObj = { type, ...ev };
      for (const fn of [...(winListeners.get(type) || [])]) fn(eventObj);
      return eventObj;
    },
    setModelState({ options, selected, planners, plannerSelected }) {
      if (options) modelOptions = options;
      if (selected !== undefined) selectedModel = selected;
      if (planners) orchestratorPlanners = planners;
      if (plannerSelected !== undefined) selectedPlanner = plannerSelected;
    },
    cleanup: () => {
      try { vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox); } catch {}
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}

test('effortDockPill defaults off, mounts docked effort pill when enabled, and restores inline badge when turned off', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.effortDockPill, false);
  const h = createPolishHarness();
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: false,
    }), h.sandbox);

    assert.equal(h.footer.querySelector('.ag-cs-effort-switch'), null, 'docked effort pill must not render when effortDockPill=false');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), true, 'inline effort badge stays active when effortDockPill=false');

    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    await new Promise((r) => setTimeout(r, 40));
    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill, 'docked effort pill mounts when effortDockPill=true');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), '1');
    assert.equal(pill.getAttribute('data-ag-cs-effort-tier'), 'high');
    assert.equal(pill.querySelector('.ag-cs-effort-switch-val')?.textContent, '高');
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), false, 'inline effort badge is stripped while docked');

    pill.dispatch('click');
    const pop = h.body.querySelector('.ag-cs-effort-popover');
    assert.ok(pop, 'clicking docked effort pill opens effort popover');
    assert.equal(pill.classList.contains('is-open'), true);

    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: false });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(h.footer.querySelector('.ag-cs-effort-switch'), null, 'docked pill removed when turned off');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), true, 'inline effort badge restored when turned off');

    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    assert.ok(h.footer.querySelector('.ag-cs-effort-switch'));
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, h.sandbox);
    assert.equal(h.footer.querySelector('.ag-cs-effort-switch'), null, 'REMOVE_EXPRESSION removes docked effort pill');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
  } finally {
    h.cleanup();
  }
});

test('orchestratorCompactIcon defaults off, toggles compact prefix and orbit icon attr cleanly', () => {
  assert.equal(cdp.DEFAULT_CONFIG.orchestratorCompactIcon, false);
  const h = createPolishHarness({ orchestratorSelected: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: false,
    }), h.sandbox);

    assert.equal(h.html.getAttribute('data-ag-cs-orch-icon'), 'off');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);

    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.html.getAttribute('data-ag-cs-orch-icon'), 'on');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), '1');

    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: false });
    assert.equal(h.html.getAttribute('data-ag-cs-orch-icon'), 'off');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);

    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, h.sandbox);
    assert.equal(h.html.getAttribute('data-ag-cs-orch-icon'), null);
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);
  } finally {
    h.cleanup();
  }
});

test('hudPolish defaults on without forcing turn heat bar, and toggles Lucide inline stats, Lucide turn badge icons, and Context HUD 75% tick cleanly', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.hudPolish, true);
  assert.equal(cdp.DEFAULT_CONFIG.turnBadgeHeatBar, false);
  assert.equal(cdp.DEFAULT_CONFIG.turnBadgeHeatMode, 'default');
  assert.equal(cdp.sanitizeConfig({}).hudPolish, true);
  assert.equal(cdp.sanitizeConfig({}).turnBadgeHeatBar, false, 'default hudPolish=true must not force turnBadgeHeatBar on new installs');
  const h = createPolishHarness({
    turns: [{ prompt: 'Analyze', model: 'Gemini 4 Neon (High)', input: 40000, cache: 80000, output: 1200, toolCalls: 2, ctxUsed: 120000 }],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      usageStatsEnabled: true,
      inlineStats: true,
      turnBadges: true,
      turnBadgeHeatBar: false,
      hudPolish: false,
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'off');
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'off');
    const statsBtn = h.footer.querySelector('.ag-cs-inline-stats');
    assert.ok(statsBtn);
    assert.equal(statsBtn.querySelector('.ag-cs-stat-svg'), null, 'classic inline stats has no Lucide SVG');
    assert.match(statsBtn.textContent, /1 轮 4 步/);

    const turnBar = h.body.querySelector('.ag-cs-turn-bar');
    assert.ok(turnBar);
    assert.equal(turnBar.getAttribute('data-heat-level'), null, 'classic turn bar has no heat level');
    assert.equal(turnBar.style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(turnBar.querySelector('.ag-cs-tb-ico'), null);
    assert.ok(turnBar.textContent.includes('🔧'));

    statsBtn.dispatch('click');
    const pop = h.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.equal(pop.querySelector('.ag-cs-ctx-compact-tick'), null, 'classic HUD popover has no 75% tick');
    assert.equal(pop.querySelector('.ag-cs-ctx-row.has-fill'), null, 'classic HUD rows have no proportion fill');

    // Toggle hudPolish ON while turnBadgeHeatBar stays OFF
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: true });
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'on');
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'off');
    assert.ok(statsBtn.querySelector('.ag-cs-stat-svg'), 'polished inline stats renders Lucide SVGs');
    assert.equal(statsBtn.querySelector('.ag-cs-stat-turns .ag-cs-stat-val')?.textContent, '1/4');
    assert.match(statsBtn.getAttribute('title') || '', /1 轮 · 4 步/);

    assert.equal(turnBar.getAttribute('data-heat-level'), null, 'hudPolish alone does not enable decoupled turn heat bar');
    assert.equal(turnBar.style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.ok(turnBar.querySelector('.ag-cs-tb-ico'), 'polished turn bar renders Lucide SVGs');
    assert.equal(turnBar.textContent.includes('🔧'), false);

    assert.ok(pop.querySelector('.ag-cs-ctx-compact-tick'), 'polished HUD popover renders 75% /compact tick');
    assert.ok(pop.querySelector('.ag-cs-ctx-row.has-fill'), 'polished HUD rows render proportion fill');

    // Hot-toggle back OFF restores classic DOM
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: false });
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'off');
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'off');
    assert.equal(statsBtn.querySelector('.ag-cs-stat-svg'), null);
    assert.equal(statsBtn.getAttribute('title'), null);
    assert.match(statsBtn.textContent, /1 轮 4 步/);
    assert.equal(turnBar.getAttribute('data-heat-level'), null);
    assert.equal(turnBar.style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.ok(turnBar.textContent.includes('🔧'));
    assert.equal(pop.querySelector('.ag-cs-ctx-compact-tick'), null);
  } finally {
    h.cleanup();
  }
});

test('effortDockPill refuses to mount on fixed single-tier models, missing Fiber, missing setter, or single-tier Orchestrator planners', () => {
  const fixedOpts = [{ label: 'Fixed Model', model: 'MODEL_FIXED', value: 'fixed' }];

  for (const style of ['chatgpt', 'claude']) {
    // 1. Fixed single-tier model with no effort variants
    const hFixed = createPolishHarness({
      realV240Dom: true,
      noEffortSpan: true,
      labelPrefix: 'Fixed Model',
      modelOptions: fixedOpts,
      selectedModelIndex: 0,
    });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), hFixed.sandbox);
      assert.equal(hFixed.footer.querySelector('.ag-cs-effort-switch'), null, `fixed model (${style}) must not mount effort pill`);
      assert.equal(hFixed.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
    } finally {
      hFixed.cleanup();
    }

    // 2. Missing Fiber
    const hNoFiber = createPolishHarness({ realV240Dom: true, noFiber: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), hNoFiber.sandbox);
      assert.equal(hNoFiber.footer.querySelector('.ag-cs-effort-switch'), null, `missing Fiber (${style}) must not mount effort pill`);
    } finally {
      hNoFiber.cleanup();
    }

    // 3. Missing setSelectedModel setter
    const hNoSetter = createPolishHarness({ realV240Dom: true, noSetter: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), hNoSetter.sandbox);
      assert.equal(hNoSetter.footer.querySelector('.ag-cs-effort-switch'), null, `missing setter (${style}) must not mount effort pill`);
    } finally {
      hNoSetter.cleanup();
    }
  }

  // 4. Single-tier Orchestrator planner must NOT mount; multi-tier Orchestrator planner MUST mount
  const hSingleOrch = createPolishHarness({
    orchestratorSelected: true,
    orchestratorPlanners: [{ label: 'Gemini 4 Neon (High)', modelId: 'MODEL_NEON_HIGH', value: 'p_high' }],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), hSingleOrch.sandbox);
    assert.equal(hSingleOrch.footer.querySelector('.ag-cs-effort-switch'), null, 'single-tier Orchestrator planner must not mount effort pill');
  } finally {
    hSingleOrch.cleanup();
  }

  const hMultiOrch = createPolishHarness({ orchestratorSelected: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), hMultiOrch.sandbox);
    assert.ok(hMultiOrch.footer.querySelector('.ag-cs-effort-switch'), 'multi-tier Orchestrator planner mounts effort pill');
  } finally {
    hMultiOrch.cleanup();
  }

  // 5. Adjustable -> Fixed -> Adjustable transition removes pill & closes popover cleanly, then restores
  const hSwap = createPolishHarness({ realV240Dom: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'claude',
      effortDockPill: true,
    }), hSwap.sandbox);
    const pill = hSwap.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill);
    pill.dispatch('click');
    assert.ok(hSwap.body.querySelector('.ag-cs-effort-popover'));

    hSwap.setModelState({ options: fixedOpts, selected: fixedOpts[0] });
    hSwap.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    assert.equal(hSwap.footer.querySelector('.ag-cs-effort-switch'), null, 'switching to fixed model removes pill');
    assert.equal(hSwap.body.querySelector('.ag-cs-effort-popover'), null, 'switching to fixed model closes open popover');

    const neonOpts = [
      { label: 'Gemini 4 Neon (Low)', model: 'MODEL_NEON_LOW', value: 'm1' },
      { label: 'Gemini 4 Neon (High)', model: 'MODEL_NEON_HIGH', value: 'm3' },
    ];
    hSwap.setModelState({ options: neonOpts, selected: neonOpts[1] });
    hSwap.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    assert.ok(hSwap.footer.querySelector('.ag-cs-effort-switch'), 'switching back to adjustable model restores pill');
  } finally {
    hSwap.cleanup();
  }
});

test('real Antigravity v2.40.0 DOM hides ONLY native effort suffix via data-ag-cs-effort-dock-hidden, strips inline badge synchronously, and cleans up', () => {
  const h = createPolishHarness({ realV240Dom: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: false,
    }), h.sandbox);

    assert.equal(h.labelOuter._text, 'Gemini 4 Neon', 'React direct text node preserved');
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), true);
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), null);

    // Enable docked pill — MUST strip inline badge & mark dock-hidden synchronously (zero 1-frame window)
    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), '1');
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), '1', 'ONLY native effort suffix gets dock-hidden');
    assert.equal(h.labelOuter.getAttribute('data-ag-cs-effort-dock-hidden'), null, 'label outer span is never hidden');
    assert.equal(h.labelOuter._text, 'Gemini 4 Neon', 'React model name text node stays untouched');
    assert.equal(h.effortSpan.textContent, ' High', 'React effort span text stays untouched');
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), false, 'stale inline badge cleared synchronously');
    assert.equal(h.modelBtn.hasAttribute('data-ag-cs-has-effort'), false, 'stale has-effort attr cleared synchronously');

    // Disable docked pill — synchronously clears dock-hidden and restores inline badge
    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: false });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), null);
    assert.equal(h.effortSpan.classList.contains('ag-cs-effort-badge'), true);

    // Re-enable, simulate lost controller, verify REMOVE_EXPRESSION still sweeps data-ag-cs-effort-dock-hidden
    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), '1');
    delete h.sandbox.window.__agClaudeStudio;
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, h.sandbox);
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), null, 'controllerless REMOVE_EXPRESSION sweeps dock-hidden');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-effort-docked'), null);
    assert.equal(h.footer.querySelector('.ag-cs-effort-switch'), null);
  } finally {
    h.cleanup();
  }
});

test('effort popover closes on running lock, model switch, modelBtn swap, and conversation card reuse', () => {
  for (const style of ['chatgpt', 'claude']) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill);
      pill.dispatch('click');
      assert.ok(h.body.querySelector('.ag-cs-effort-popover'), `${style} docked popover opens`);

      // Running lock closes open docked popover
      h.modelBtn.disabled = true;
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(pill.getAttribute('aria-disabled'), 'true');
      assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, `${style} docked popover closes on host lock`);

      // Unlock and re-open, then switch to a different model family on the same card
      h.modelBtn.disabled = false;
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      pill.dispatch('click');
      assert.ok(h.body.querySelector('.ag-cs-effort-popover'));

      const carbonOpts = [
        { label: 'Gemini 4 Carbon (Low)', model: 'MODEL_CARBON_LOW', value: 'c1' },
        { label: 'Gemini 4 Carbon (High)', model: 'MODEL_CARBON_HIGH', value: 'c2' },
      ];
      h.setModelState({ options: carbonOpts, selected: carbonOpts[1] });
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, `${style} popover closes when model family switches`);

      // Re-open, then simulate React replacing modelBtn inside the same card
      pill.dispatch('click');
      assert.ok(h.body.querySelector('.ag-cs-effort-popover'));
      const newModelBtn = h.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
      const newLabel = h.makeEl('span', { attrs: { 'data-testid': 'model-selector-trigger-label' } });
      newLabel._text = 'Gemini 4 Carbon';
      newLabel.appendChild(h.makeEl('span', { className: 'opacity-70', text: ' High' }));
      newModelBtn.appendChild(newLabel);
      newModelBtn.__reactFiber$test = h.modelBtn.__reactFiber$test;
      h.modelWrap.removeChild(h.modelBtn);
      h.modelWrap.appendChild(newModelBtn);
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, `${style} popover closes when React swaps modelBtn`);
    } finally {
      h.cleanup();
    }
  }
});

test('effort switch is treated as own plugin node, Enter on it does not mark user submit, and chatgpt mode ignores hidden effortAccent=false', () => {
  const h = createPolishHarness({ realV240Dom: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortAccent: false,
      effortDockPill: true,
    }), h.sandbox);

    assert.equal(
      h.html.getAttribute('data-ag-cs-effort-accent'),
      'on',
      'hidden effortAccent=false must not mute docked pill in chatgpt mode'
    );
    h.sandbox.window.__agClaudeStudio.refreshConfig({ effortSliderStyle: 'claude', effortAccent: false });
    assert.equal(
      h.html.getAttribute('data-ag-cs-effort-accent'),
      'off',
      'effortAccent=false applies in claude mode'
    );

    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill);
    // Verify chat-actions isOwnPluginNode includes .ag-cs-effort-switch
    const chatActionsSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'chat-actions.js'), 'utf8');
    assert.match(chatActionsSrc, /\.ag-cs-orch-switch,\s*\.ag-cs-effort-switch,/);

    // Pressing Enter while focused on .ag-cs-effort-switch must NOT trigger markUserSubmitted (which schedules 350ms & 1100ms timers)
    h.scheduledTimeoutDelays.length = 0;
    let prevented = false;
    h.dispatchDoc('keydown', {
      key: 'Enter',
      shiftKey: false,
      isComposing: false,
      target: pill,
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, false, 'Enter on docked effort pill preserves native button activation');
    assert.equal(h.scheduledTimeoutDelays.includes(350), false, 'Enter on docked effort pill must not call markUserSubmitted');
    assert.equal(h.scheduledTimeoutDelays.includes(1100), false, 'Enter on docked effort pill must not schedule submit sync');

    // Control check: pressing Enter on the Lexical editor inside agent-input-box DOES call markUserSubmitted
    h.scheduledTimeoutDelays.length = 0;
    const editorEl = h.card.querySelector('[data-lexical-editor="true"]');
    h.dispatchDoc('keydown', { key: 'Enter', shiftKey: false, isComposing: false, target: editorEl });
    assert.equal(h.scheduledTimeoutDelays.includes(350), true, 'Enter in editor still calls markUserSubmitted');
  } finally {
    h.cleanup();
  }
});

test('orchestratorCompactIcon rejects non-Orchestrator label structure (Gemini 4 Neon <span>High</span>) and non-direct labelSpan', () => {
  // Even if Fiber says orchestratorSelected, DOM without Orchestrator prefix + non-effort child span must NEVER get data-ag-cs-orch-compact
  const hBad = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    labelPrefix: 'Gemini 4 Neon ',
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), hBad.sandbox);
    assert.equal(
      hBad.modelBtn.getAttribute('data-ag-cs-orch-compact'),
      null,
      'must not hide model name when label direct text is model name and child span is only High'
    );
  } finally {
    hBad.cleanup();
  }

  // Non-direct labelSpan wrapped in an extra div must also be rejected
  const hNested = createPolishHarness({ orchestratorSelected: true });
  const wrapper = hNested.makeEl('div');
  hNested.modelBtn.removeChild(hNested.labelOuter);
  wrapper.appendChild(hNested.labelOuter);
  hNested.modelBtn.appendChild(wrapper);
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), hNested.sandbox);
    assert.equal(
      hNested.modelBtn.getAttribute('data-ag-cs-orch-compact'),
      null,
      'must not set orch-compact when labelSpan is not a direct child of modelBtn'
    );
  } finally {
    hNested.cleanup();
  }
});

test('hudPolish preserves narrow-width @container rules, centered effort order, cacheTtlHint compatibility, real heatPct tooltip, and 5-locale strings (including yue)', async () => {
  const composerCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'composer.css'), 'utf8');

  // CSS contracts: low-specificity :where() for polish spans, cacheTtl SVG currentColor, centered effort order, dock-hidden hide rule, scoped orch-compact, non-icon SVG hide
  assert.match(composerCss, /:where\(html\[data-ag-cs-hud-polish="on"\] \.ag-cs-inline-stats > span\)/);
  assert.match(composerCss, /\.ag-cs-inline-stats \.ag-cs-stat-cache\[data-ag-cs-cache-ttl\] \.ag-cs-stat-svg\.is-cache\s*\{\s*color:\s*currentColor;/);
  assert.match(composerCss, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer \.ag-cs-effort-switch\s*\{\s*order:\s*6\s*!important;/);
  assert.match(composerCss, /\[data-testid="model-selector-trigger"\]\[data-ag-cs-effort-docked="1"\] \[data-ag-cs-effort-dock-hidden="1"\]\s*\{\s*display:\s*none\s*!important;/);
  assert.match(composerCss, /\[data-ag-cs-orch-compact="1"\] > \[data-testid="model-selector-trigger-label"\]/);
  const compactLabel = composerCss.match(/\[data-ag-cs-orch-compact="1"\] > \[data-testid="model-selector-trigger-label"\] > span\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(compactLabel, /line-height:\s*inherit\s*!important;/, 'the clipped inner label needs the full parent line height');
  assert.match(compactLabel, /text-overflow:\s*ellipsis;/);
  assert.match(composerCss, /\[data-testid="model-selector-trigger"\] > svg:not\(\[data-testid="model-selector-icon"\]\)\s*\{/);

  // Real heatPct (0%/1%/5% vs 8% min visual bar width) + cacheTtlHint + yue/zh-TW/ko locale check
  const warnEpochMs = Date.now() - 4 * 60 * 1000; // 4m ago => warn
  const h = createPolishHarness({
    lastStepEpochMs: warnEpochMs,
    turns: [
      { prompt: 'Heavy 100%', model: 'Gemini 4 Neon (High)', input: 10000, cache: 10000, output: 20000, ctxUsed: 20000 },
      { prompt: 'Tiny 0%', model: 'Gemini 4 Neon (High)', input: 100, cache: 19900, output: 0, ctxUsed: 20000 },
      { prompt: 'Tiny 1%', model: 'Gemini 4 Neon (High)', input: 100, cache: 19900, output: 200, ctxUsed: 20000 },
      { prompt: 'Small 5%', model: 'Gemini 4 Neon (High)', input: 100, cache: 19900, output: 1000, ctxUsed: 20000 },
    ],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      language: 'yue',
      usageStatsEnabled: true,
      inlineStats: true,
      cacheTtlHint: true,
      turnBadges: true,
      turnBadgeHeatBar: true,
      turnBadgeHeatMode: 'default',
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
      hudPolish: true,
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    // Cache TTL works in hudPolish=true and survives toggling to hudPolish=false
    const statsBtn = h.footer.querySelector('.ag-cs-inline-stats');
    assert.equal(statsBtn.querySelector('.ag-cs-stat-cache')?.getAttribute('data-ag-cs-cache-ttl'), 'warn', 'cacheTtlHint active in hudPolish mode');
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: false });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(statsBtn.querySelector('.ag-cs-stat-cache')?.getAttribute('data-ag-cs-cache-ttl'), 'warn', 'cacheTtlHint preserved when switching back to classic HUD');
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(statsBtn.querySelector('.ag-cs-stat-cache')?.getAttribute('data-ag-cs-cache-ttl'), 'warn', 'cacheTtlHint re-applied when switching back to hudPolish');

    // Heat bar: tiny turns have 8% visual bar width, but tooltip shows REAL 0% / 1% / 5% in Cantonese (not English!)
    const bars = h.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 4);
    assert.equal(bars[0].style.getPropertyValue('--ag-cs-turn-heat'), '100%');
    assert.match(bars[0].getAttribute('title') || '', /今輪相對權重估算：最重輪次嘅 100%/);
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '8%', '0% turn clamps visual bar to 8%');
    assert.match(bars[1].getAttribute('title') || '', /今輪相對權重估算：最重輪次嘅 0%/, '0% turn shows real 0% in yue tooltip');
    assert.equal(bars[2].style.getPropertyValue('--ag-cs-turn-heat'), '8%', '1% turn clamps visual bar to 8%');
    assert.match(bars[2].getAttribute('title') || '', /今輪相對權重估算：最重輪次嘅 1%/, '1% turn shows real 1% in yue tooltip');
    assert.equal(bars[3].style.getPropertyValue('--ag-cs-turn-heat'), '8%', '5% turn clamps visual bar to 8%');
    assert.match(bars[3].getAttribute('title') || '', /今輪相對權重估算：最重輪次嘅 5%/, '5% turn shows real 5% in yue tooltip');

    // Docked effort pill tooltip in yue (not English/Simplified!)
    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    assert.match(pill.getAttribute('title') || '', /撳呢度調整/, 'yue docked effort tooltip uses Cantonese');

    // Context popover 75% tick in yue (not English!)
    statsBtn.dispatch('click');
    const pop = h.body.querySelector('.ag-cs-ctx-popover');
    assert.match(pop.querySelector('.ag-cs-ctx-compact-tick')?.getAttribute('title') || '', /喺自動壓縮之前/, 'yue 75% tick uses Cantonese');

    // Switch across zh-TW, ja, and en to verify full 5-locale support without accidental fallback
    h.sandbox.window.__agClaudeStudio.refreshConfig({ language: 'zh-TW' });
    await new Promise((r) => setTimeout(r, 40));
    assert.match(bars[0].getAttribute('title') || '', /本輪相對權重估算/);
    assert.match(pill.getAttribute('title') || '', /點擊調整/);

    h.sandbox.window.__agClaudeStudio.refreshConfig({ language: 'ja' });
    await new Promise((r) => setTimeout(r, 40));
    assert.match(bars[0].getAttribute('title') || '', /このターンの相対負荷目安/);
    assert.match(pill.getAttribute('title') || '', /クリックで調整/);

    h.sandbox.window.__agClaudeStudio.refreshConfig({ language: 'en' });
    await new Promise((r) => setTimeout(r, 40));
    assert.match(bars[0].getAttribute('title') || '', /Estimated turn load: 100% of the heaviest turn/);
    assert.equal(pill.querySelector('.ag-cs-effort-switch-val')?.textContent, 'High');
    assert.match(pill.getAttribute('title') || '', /Reasoning effort: High/);
  } finally {
    h.cleanup();
  }
});

test('FRAME_EARLY_SKIP_GUARD_JS rejects query-value smuggling (?next=?extensionView, ?redirect=?extensionVariant=1, ?x=extensionView) while allowing real host subframes', () => {
  const injectSrc = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG });
  const guardMatch = injectSrc.match(/const _agSkip=\(\(\)=>\{[\s\S]*?\}\)\(\);/);
  assert.ok(guardMatch, 'guard expression found in buildInjectExpression');
  const runGuard = (href, isSubframe = true) => {
    const u = new URL(href);
    const win = { top: isSubframe ? {} : null };
    if (!isSubframe) win.top = win;
    const ctx = {
      location: { protocol: u.protocol, href: u.href, pathname: u.pathname, hostname: u.hostname, host: u.host, search: u.search },
      window: win,
      URL,
    };
    ctx.globalThis = ctx;
    return Boolean(vm.runInNewContext(`${guardMatch[0]} _agSkip;`, ctx));
  };

  // Negative cases: must skip (_agSkip === true)
  assert.equal(runGuard('http://localhost/?next=?extensionView', true), true, 'must skip ?next=?extensionView');
  assert.equal(runGuard('http://localhost/?redirect=?extensionVariant=1', true), true, 'must skip ?redirect=?extensionVariant=1');
  assert.equal(runGuard('http://localhost/?x=extensionView', true), true, 'must skip ?x=extensionView');
  assert.equal(runGuard('https://example.com/?extensionView=1', true), true, 'must skip remote origin subframe');

  // Positive cases: must allow (_agSkip === false)
  assert.equal(runGuard('http://localhost/?extensionView=1', true), false, 'allows real ?extensionView');
  assert.equal(runGuard('http://127.0.0.1/?foo=1&extensionVariant=2', true), false, 'allows real &extensionVariant=');
  assert.equal(runGuard('http://[::1]:3000/?extensionView=1', true), false, 'allows IPv6 loopback [::1]');
  assert.equal(runGuard('http://localhost/c/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true), false, 'allows conversation /c/<uuid> subframe');
});

test('P1-01 race: stale open slider (ChatGPT, Claude, and Orchestrator) refuses to call host setters after Fiber switches model before next sync', () => {
  const carbonOpts = [
    { label: 'Gemini 4 Carbon (Low)', model: 'MODEL_CARBON_LOW', value: 'c1' },
    { label: 'Gemini 4 Carbon (High)', model: 'MODEL_CARBON_HIGH', value: 'c2' },
  ];

  // Standard ChatGPT & Claude styles: Neon -> Carbon in Fiber without refreshConfig(), then press Home on open slider
  for (const style of ['chatgpt', 'claude']) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);
      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill);
      pill.dispatch('click');
      const pop = h.body.querySelector('.ag-cs-effort-popover');
      assert.ok(pop);
      const track = pop.querySelector('[role="slider"]');
      assert.ok(track);

      // Mutate Fiber to Carbon WITHOUT calling refreshConfig() or runSync()
      h.setModelState({ options: carbonOpts, selected: carbonOpts[1] });
      track.dispatch('keydown', { key: 'Home' });

      assert.equal(h.setModelCalls.length, 0, `${style} must NOT invoke stale setSelectedModel after Fiber switched model`);
      assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, `${style} must close drifted popover immediately`);
    } finally {
      h.cleanup();
    }
  }

  // Orchestrator -> standard Carbon without refreshConfig(), then press Home
  const hOrch = createPolishHarness({ orchestratorSelected: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), hOrch.sandbox);
    const pill = hOrch.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill);
    pill.dispatch('click');
    const track = hOrch.body.querySelector('.ag-cs-effort-popover [role="slider"]');
    assert.ok(track);

    hOrch.setModelState({ options: carbonOpts, selected: carbonOpts[1] });
    track.dispatch('keydown', { key: 'Home' });

    assert.equal(hOrch.selectPlannerCalls.length, 0, 'Orchestrator slider must NOT invoke stale orchestratorPick.select after leaving Orchestrator');
    assert.equal(hOrch.setModelCalls.length, 0, 'must NOT invoke setSelectedModel after leaving Orchestrator');
    assert.equal(hOrch.body.querySelector('.ag-cs-effort-popover'), null, 'drifted Orchestrator popover closes immediately');
  } finally {
    hOrch.cleanup();
  }
});

test('P2-01: commit followed immediately by Escape cancels pending RAF and leaves zero .is-open residue on docked pill', async () => {
  const h = createPolishHarness({ realV240Dom: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), h.sandbox);
    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill);
    pill.dispatch('click');
    const track = h.body.querySelector('.ag-cs-effort-popover [role="slider"]');
    assert.ok(track);

    track.dispatch('keydown', { key: 'Home' });
    assert.equal(h.setModelCalls.length, 1, 'valid commit invokes setSelectedModel');
    assert.equal(h.setModelCalls[0].value, 'm1');

    h.dispatchDoc('keydown', { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, 'popover removed after Escape');
    assert.equal(pill.classList.contains('is-open'), false, 'docked pill must not retain .is-open after post-commit Escape');
  } finally {
    h.cleanup();
  }
});

test('P2-02: plan-locked options and valueless Orchestrator planners are filtered out before mounting or committing', () => {
  // Plan-locked Low + valid High => only 1 selectable tier => pill must NOT mount
  const hLocked = createPolishHarness({
    realV240Dom: true,
    modelOptions: [
      { label: 'Gemini 4 Neon (Low)', model: 'MODEL_NEON_LOW', value: 'l', isPlanLocked: true },
      { label: 'Gemini 4 Neon (High)', model: 'MODEL_NEON_HIGH', value: 'h' },
    ],
    selectedModelIndex: 1,
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), hLocked.sandbox);
    assert.equal(hLocked.footer.querySelector('.ag-cs-effort-switch'), null, 'plan-locked tier must not count toward real variants');
  } finally {
    hLocked.cleanup();
  }

  // Orchestrator planner with missing value on Low + valid Medium/High => Low omitted from slider, Home selects Medium (p_med)
  const hValueless = createPolishHarness({
    orchestratorSelected: true,
    orchestratorPlanners: [
      { label: 'Gemini 4 Neon (Low)', modelId: 'MODEL_NEON_LOW' },
      { label: 'Gemini 4 Neon (Medium)', modelId: 'MODEL_NEON_MED', value: 'p_med' },
      { label: 'Gemini 4 Neon (High)', modelId: 'MODEL_NEON_HIGH', value: 'p_high' },
    ],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), hValueless.sandbox);
    const pill = hValueless.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill, 'two valid planner tiers still mount pill');
    pill.dispatch('click');
    const track = hValueless.body.querySelector('.ag-cs-effort-popover [role="slider"]');
    assert.equal(track.getAttribute('aria-valuemax'), '1', 'valueless Low tier is excluded leaving 2 steps (0..1)');
    track.dispatch('keydown', { key: 'Home' });
    assert.equal(hValueless.selectPlannerCalls.length, 1, 'Home commits first valid planner tier');
    assert.equal(hValueless.selectPlannerCalls[0], 'p_med');
  } finally {
    hValueless.cleanup();
  }
});

test('P2-03: same-family external tier change (High -> Low) syncs open ChatGPT and Claude slider aria-valuenow', () => {
  for (const style of ['chatgpt', 'claude']) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);
      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      pill.dispatch('click');
      const track = () => h.body.querySelector('.ag-cs-effort-popover [role="slider"]');
      assert.equal(track().getAttribute('aria-valuenow'), '2', `${style} starts at High (index 2)`);

      // External switch to Low within the exact same model family
      const lowOpt = h.modelBtn.__reactFiber$test.memoizedProps.modelOptions[0];
      h.setModelState({ selected: lowOpt });
      h.effortSpan.textContent = ' Low';
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });

      assert.ok(h.body.querySelector('.ag-cs-effort-popover'), `${style} popover stays open on same-family external tier update`);
      assert.equal(pill.getAttribute('data-ag-cs-effort-tier'), 'low');
      assert.equal(track().getAttribute('aria-valuenow'), '0', `${style} open slider aria-valuenow syncs to Low (index 0)`);
    } finally {
      h.cleanup();
    }
  }
});

test('P2-04: multi-card resize when original card disconnects closes popover cleanly without jumping to Card 2 or throwing', () => {
  const h = createPolishHarness({ realV240Dom: true });
  // Add a second composer card in the document
  const inputBox2 = h.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card2 = h.makeEl('div', { className: 'surface-composer-card' });
  const footer2 = h.makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn2 = h.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  modelBtn2.getBoundingClientRect = () => ({ left: 500, top: 600, right: 680, bottom: 624, width: 180, height: 24 });
  footer2.appendChild(modelBtn2);
  card2.appendChild(footer2);
  inputBox2.appendChild(card2);
  h.body.appendChild(inputBox2);

  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), h.sandbox);
    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    pill.dispatch('click');
    assert.ok(h.body.querySelector('.ag-cs-effort-popover'));

    // Disconnect original card, then trigger window resize
    h.inputBox.removeChild(h.card);
    assert.doesNotThrow(() => h.dispatchWin('resize'));
    assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, 'popover closes instead of jumping to Card 2 on resize');
  } finally {
    h.cleanup();
  }
});

test('P2-05: non-trailing or tier-mismatched native span (<span> Max</span><span>Pro</span> under High) is NOT hidden', () => {
  const h = createPolishHarness({ realV240Dom: true, noEffortSpan: true });
  const maxSpan = h.makeEl('span', { text: ' Max' });
  const proSpan = h.makeEl('span', { text: 'Pro' });
  h.labelOuter.appendChild(maxSpan);
  h.labelOuter.appendChild(proSpan);
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), h.sandbox);
    assert.ok(h.footer.querySelector('.ag-cs-effort-switch'));
    assert.equal(maxSpan.getAttribute('data-ag-cs-effort-dock-hidden'), null, 'mid-label Max span must NOT be hidden');
    assert.equal(proSpan.getAttribute('data-ag-cs-effort-dock-hidden'), null, 'non-effort trailing Pro span must NOT be hidden');
  } finally {
    h.cleanup();
  }
});

test('P2-07: yue Minimal tier uses localized short label (not English) and LICENSE includes Lucide ISC notice', () => {
  const h = createPolishHarness({
    realV240Dom: true,
    modelOptions: [
      { label: 'Gemini 4 Neon (Minimal)', model: 'MODEL_NEON_MIN', value: 'm_min' },
      { label: 'Gemini 4 Neon (High)', model: 'MODEL_NEON_HIGH', value: 'm_high' },
    ],
    selectedModelIndex: 0,
  });
  h.effortSpan.textContent = ' Minimal';
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      language: 'yue',
      composerRestyle: true,
      effortSliderStyle: 'chatgpt',
      effortDockPill: true,
    }), h.sandbox);
    const pill = h.footer.querySelector('.ag-cs-effort-switch');
    assert.ok(pill);
    assert.equal(pill.querySelector('.ag-cs-effort-switch-val')?.textContent, '極簡', 'yue Minimal tier renders localized short label');
    assert.equal(h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'), '1', 'matching trailing Minimal suffix is hidden');
  } finally {
    h.cleanup();
  }

  const licenseText = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(licenseText, /Lucide Icons[\s\S]*ISC License[\s\S]*Cole Bemis/);
  const ctxInspectorSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'context-inspector.js'), 'utf8');
  assert.match(ctxInspectorSrc, /Icons adapted from Lucide \(https:\/\/lucide\.dev\), ISC License/);
});

test('P1-01 dual Fiber branches: flipping HostRoot.stateNode.current to alternate branch rejects stale submission for ChatGPT, Claude, and Orchestrator', () => {
  const carbonOpts = [
    { label: 'Gemini 4 Carbon (Low)', model: 'MODEL_CARBON_LOW', value: 'c1' },
    { label: 'Gemini 4 Carbon (High)', model: 'MODEL_CARBON_HIGH', value: 'c2' },
  ];

  const cases = [
    { style: 'chatgpt', orchestratorSelected: false },
    { style: 'claude', orchestratorSelected: false },
    { style: 'chatgpt', orchestratorSelected: true },
    { style: 'claude', orchestratorSelected: true },
  ];

  for (const { style, orchestratorSelected } of cases) {
    const h = createPolishHarness({ realV240Dom: !orchestratorSelected, orchestratorSelected });
    try {
      const oldProps = h.modelBtn.__reactFiber$test.memoizedProps;
      const newSetterCalls = [];
      let newSelected = carbonOpts[1];
      const newProps = {
        modelOptions: carbonOpts,
        get selectedModel() { return newSelected; },
        setSelectedModel(opt) { newSelected = opt; newSetterCalls.push(opt); },
      };

      const rootContainer = { current: null };
      const hostRootA = { tag: 3, stateNode: rootContainer, return: null, child: null };
      const parentA = { tag: 0, memoizedProps: oldProps, return: hostRootA, child: null };
      const fiberA = { tag: 5, stateNode: h.modelBtn, memoizedProps: {}, return: parentA, alternate: null };
      hostRootA.child = parentA;
      parentA.child = fiberA;

      const hostRootB = { tag: 3, stateNode: rootContainer, return: null, child: null };
      const parentB = { tag: 0, memoizedProps: newProps, return: hostRootB, child: null };
      const fiberB = { tag: 5, stateNode: h.modelBtn, memoizedProps: {}, return: parentB, alternate: fiberA };
      hostRootB.child = parentB;
      parentB.child = fiberB;
      fiberA.alternate = fiberB;

      rootContainer.current = hostRootA;
      // Keep modelBtn.__reactFiber$test pointing at fiberA throughout!
      h.modelBtn.__reactFiber$test = fiberA;

      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill, `pill mounts on initial branch (${style}, orch=${orchestratorSelected})`);
      pill.dispatch('click');
      const track = h.body.querySelector('.ag-cs-effort-popover [role="slider"]');
      assert.ok(track);

      // Flip React committed HostRoot.current to HostRoot B while DOM __reactFiber$ still points at fiberA!
      rootContainer.current = hostRootB;
      track.dispatch('keydown', { key: 'Home' });

      assert.equal(h.setModelCalls.length, 0, `${style} (orch=${orchestratorSelected}) must NOT call stale setSelectedModel`);
      assert.equal(h.selectPlannerCalls.length, 0, `${style} (orch=${orchestratorSelected}) must NOT call stale orchestratorPick.select`);
      assert.equal(newSetterCalls.length, 0, `${style} (orch=${orchestratorSelected}) must NOT commit to new branch either`);
      assert.equal(h.body.querySelector('.ag-cs-effort-popover'), null, `${style} (orch=${orchestratorSelected}) must close drifted popover`);
    } finally {
      h.cleanup();
    }
  }
});

test('P2-01 controlled RAF: stale post-commit RAF does not overwrite a newer same-family tier (Low -> Medium stays Medium)', () => {
  for (const style of ['chatgpt', 'claude']) {
    const h = createPolishHarness({ realV240Dom: true, manualRaf: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill);
      pill.dispatch('click');
      const track = h.body.querySelector('.ag-cs-effort-popover [role="slider"]');
      assert.ok(track);

      // 1. Submit Low via Home (queues post-commit RAF, NOT yet flushed)
      track.dispatch('keydown', { key: 'Home' });
      assert.equal(h.setModelCalls.length, 1);
      assert.equal(h.setModelCalls[0].value, 'm1');
      assert.ok(h.pendingManualRafs.size > 0, 'post-commit RAF is queued');
      const staleRafSnapshot = [...h.pendingManualRafs.entries()];

      // 2. Host moves same family to Medium and syncs
      const medOpt = h.modelBtn.__reactFiber$test.memoizedProps.modelOptions[1];
      h.setModelState({ selected: medOpt });
      h.effortSpan.textContent = ' Medium';
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(pill.getAttribute('data-ag-cs-effort-tier'), 'medium', `${style} pill synced to Medium`);
      assert.equal(pill.querySelector('.ag-cs-effort-switch-val')?.textContent, '中');

      // 3. Flush the old Low post-commit RAF — must NOT revert pill back to Low!
      h.pendingManualRafs.clear();
      for (const [, fn] of staleRafSnapshot) fn(Date.now());

      assert.equal(pill.getAttribute('data-ag-cs-effort-tier'), 'medium', `${style} stale RAF must NOT revert pill back to Low`);
      assert.equal(pill.querySelector('.ag-cs-effort-switch-val')?.textContent, '中', `${style} pill text stays 中`);
    } finally {
      h.cleanup();
    }
  }
});

test('P2-02 drag preservation: refreshConfig preserves slider DOM node identity and _isEffortDragging across non-structural refreshes', () => {
  for (const style of ['chatgpt', 'claude']) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: style,
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill);
      pill.dispatch('click');
      const pop = h.body.querySelector('.ag-cs-effort-popover');
      assert.ok(pop);
      const sliderBefore = pop.querySelector('[role="slider"]');
      assert.ok(sliderBefore);

      // Verify idle non-structural refreshConfig updates in-place without replacing slider DOM node
      const lowOpt = h.modelBtn.__reactFiber$test.memoizedProps.modelOptions[0];
      h.setModelState({ selected: lowOpt });
      h.effortSpan.textContent = ' Low';
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(pop.querySelector('[role="slider"]'), sliderBefore, `${style} idle refreshConfig preserves slider DOM node`);
      assert.equal(sliderBefore.getAttribute('aria-valuenow'), '0', `${style} idle refreshConfig syncs tier in-place`);

      // Enter drag state on slider
      sliderBefore.dispatch('pointerdown', { button: 0, clientX: 120, pointerId: 1 });
      sliderBefore.dispatch('pointermove', { clientX: 165, pointerId: 1 });
      assert.equal(pop._isEffortDragging(), true, `${style} entered drag state`);

      // Non-structural refreshConfig mid-drag must NOT rebuild slider DOM or cancel drag
      const highOpt = h.modelBtn.__reactFiber$test.memoizedProps.modelOptions[2];
      h.setModelState({ selected: highOpt });
      h.effortSpan.textContent = ' High';
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });
      assert.equal(pop.querySelector('[role="slider"]'), sliderBefore, `${style} mid-drag refreshConfig preserves exact slider DOM node`);
      assert.equal(pop._isEffortDragging(), true, `${style} mid-drag refreshConfig keeps _isEffortDragging() === true`);
    } finally {
      h.cleanup();
    }
  }
});

test('P2-01 shared bailed-out Fiber subtree: unrelated HostRoot flip preserves Effort pill, Orchestrator switch, and open popover', () => {
  for (const withModelAlternate of [false, true]) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      const modelProps = h.modelBtn.__reactFiber$test.memoizedProps;
      const rootContainer = { current: null };

      const hostRootA = { tag: 3, stateNode: rootContainer, return: null, child: null, alternate: null };
      const hostRootB = { tag: 3, stateNode: rootContainer, return: null, child: null, alternate: hostRootA };
      hostRootA.alternate = hostRootB;

      const parentA = { tag: 0, memoizedProps: {}, return: hostRootA, child: null, alternate: null };
      const parentB = { tag: 0, memoizedProps: {}, return: hostRootB, child: null, alternate: parentA };
      parentA.alternate = parentB;
      hostRootA.child = parentA;
      hostRootB.child = parentB;

      // Shared bailed-out subtree: both parentA.child and parentB.child point to sharedChild,
      // while sharedChild.return still points to parentA (classic React bailout).
      const sharedChild = { tag: 0, memoizedProps: modelProps, return: parentA, child: null };
      const modelFiber = { tag: 5, stateNode: h.modelBtn, memoizedProps: {}, return: sharedChild, alternate: null };
      if (withModelAlternate) {
        const staleAlt = { tag: 5, stateNode: h.modelBtn, memoizedProps: {}, return: null, alternate: modelFiber };
        modelFiber.alternate = staleAlt;
      }
      sharedChild.child = modelFiber;
      parentA.child = sharedChild;
      parentB.child = sharedChild;

      rootContainer.current = hostRootA;
      h.modelBtn.__reactFiber$test = modelFiber;

      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        orchestratorSwitch: true,
        effortSliderStyle: 'chatgpt',
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      const orch = h.footer.querySelector('.ag-cs-orch-switch');
      assert.ok(pill, `Effort pill mounts initially (alt=${withModelAlternate})`);
      assert.ok(orch, `Orchestrator switch mounts initially (alt=${withModelAlternate})`);
      pill.dispatch('click');
      assert.ok(h.body.querySelector('.ag-cs-effort-popover'));

      // Unrelated React render flips HostRoot A -> HostRoot B while bailing out sharedChild
      rootContainer.current = hostRootB;
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortDockPill: true });

      assert.ok(h.footer.querySelector('.ag-cs-effort-switch'), `Effort pill survives shared-subtree HostRoot flip (alt=${withModelAlternate})`);
      assert.ok(h.footer.querySelector('.ag-cs-orch-switch'), `Orchestrator switch survives shared-subtree HostRoot flip (alt=${withModelAlternate})`);
      const pop = h.body.querySelector('.ag-cs-effort-popover');
      assert.ok(pop, `open Effort popover survives shared-subtree HostRoot flip (alt=${withModelAlternate})`);

      // Slider submission still succeeds on the shared live subtree
      pop.querySelector('[role="slider"]').dispatch('keydown', { key: 'Home' });
      assert.equal(h.setModelCalls.length, 1, `valid commit succeeds on shared subtree (alt=${withModelAlternate})`);
      assert.equal(h.setModelCalls[0].value, 'm1');
    } finally {
      h.cleanup();
    }
  }
});

test('P2-02 drag cancel: pointercancel and lostpointercapture flush deferred style switch with zero setter calls', () => {
  const transitions = [
    { from: 'chatgpt', to: 'claude', cancelEvent: 'pointercancel' },
    { from: 'chatgpt', to: 'claude', cancelEvent: 'lostpointercapture' },
    { from: 'claude', to: 'chatgpt', cancelEvent: 'pointercancel' },
    { from: 'claude', to: 'chatgpt', cancelEvent: 'lostpointercapture' },
  ];

  for (const { from, to, cancelEvent } of transitions) {
    const h = createPolishHarness({ realV240Dom: true });
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        effortSliderStyle: from,
        effortDockPill: true,
      }), h.sandbox);

      const pill = h.footer.querySelector('.ag-cs-effort-switch');
      assert.ok(pill);
      pill.dispatch('click');
      const pop = h.body.querySelector('.ag-cs-effort-popover');
      assert.ok(pop);
      assert.equal(pop.getAttribute('data-effort-style'), from);

      const slider = pop.querySelector('[role="slider"]');
      slider.dispatch('pointerdown', { button: 0, clientX: 120, pointerId: 1 });
      slider.dispatch('pointermove', { clientX: 165, pointerId: 1 });
      assert.equal(pop._isEffortDragging(), true);

      // Structural style change mid-drag is deferred
      h.sandbox.window.__agClaudeStudio.refreshConfig({ effortSliderStyle: to });
      assert.equal(pop.getAttribute('data-effort-style'), from, `${from}->${to} style switch deferred during drag`);
      assert.equal(pop._agCsPendingRefresh, true);

      // Cancel drag via pointercancel / lostpointercapture => flushes deferred refresh with 0 setter calls
      slider.dispatch(cancelEvent, { clientX: 165, pointerId: 1 });
      assert.equal(pop.getAttribute('data-effort-style'), to, `${from}->${to} flushed on ${cancelEvent}`);
      assert.equal(pop._agCsPendingRefresh, false);
      assert.equal(h.setModelCalls.length, 0, `${cancelEvent} must not invoke setSelectedModel`);
      assert.ok(h.body.querySelector('.ag-cs-effort-popover'), 'popover remains open in updated style');
    } finally {
      h.cleanup();
    }
  }
});

test('orchestratorCompactIcon accepts all official Orchestrator locale prefixes with single-planner span and rejects Standard mode', () => {
  const localesDir = path.join(ROOT, 'locales');
  const localePrefixes = ['zh-CN', 'zh-TW', 'yue', 'ja'].map((lang) => {
    const pack = JSON.parse(fs.readFileSync(path.join(localesDir, `${lang}.json`), 'utf8'));
    const translated = pack?.dict?.Orchestrator;
    assert.ok(translated, `${lang}.json must define Orchestrator translation`);
    return { lang, prefix: translated };
  });
  localePrefixes.push({ lang: 'en', prefix: 'Orchestrator' });
  localePrefixes.push({ lang: 'ko', prefix: '오케스트레이터' });

  for (const { lang, prefix } of localePrefixes) {
    const h = createPolishHarness({
      orchestratorSelected: true,
      realV240Dom: true,
      labelPrefix: prefix,
    });
    h.effortSpan.textContent = ' Gemini 4 Neon High';
    try {
      vm.runInNewContext(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: true,
        orchestratorSwitch: true,
        orchestratorCompactIcon: true,
        effortSliderStyle: 'chatgpt',
        effortDockPill: true,
      }), h.sandbox);

      assert.equal(
        h.modelBtn.getAttribute('data-ag-cs-orch-compact'),
        '1',
        `[${lang}] Orchestrator single-planner-span DOM ("${prefix}") must enable data-ag-cs-orch-compact`
      );
      assert.equal(
        h.effortSpan.getAttribute('data-ag-cs-effort-dock-hidden'),
        null,
        `[${lang}] combined planner span must NOT be hidden by data-ag-cs-effort-dock-hidden`
      );
    } finally {
      h.cleanup();
    }
  }

  // Standard mode ("Gemini 4 Neon" + <span> High</span>) must stay rejected
  const hStd = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    labelPrefix: 'Gemini 4 Neon',
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), hStd.sandbox);
    assert.equal(
      hStd.modelBtn.getAttribute('data-ag-cs-orch-compact'),
      null,
      'Standard-mode model label must still be rejected by hasValidOrchCompactStructure'
    );
    assert.equal(
      hStd.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'),
      null,
      'Standard-mode model label must also NOT receive data-ag-cs-orch-trigger-icon'
    );
  } finally {
    hStd.cleanup();
  }
});

test('turnBadgeHeatBar toggles independently of hudPolish, supports default and context modes across 5 locales, and preserves legacy hudPolish upgrade', async () => {
  // 1. Validators, legacy upgrade preservation, and explicit opt-out retention
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatBar', true), true);
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatBar', false), true);
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatBar', 'yes'), false);
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatMode', 'default'), true);
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatMode', 'context'), true);
  assert.equal(cdp.validateConfigSetting('turnBadgeHeatMode', 'tokens'), false);

  assert.equal(cdp.sanitizeConfig({ hudPolish: true }).turnBadgeHeatBar, true, 'legacy hudPolish=true preserves heat bar when turnBadgeHeatBar is omitted');
  assert.equal(cdp.sanitizeConfig({ hudPolish: true, turnBadgeHeatBar: false }).turnBadgeHeatBar, false, 'explicit turnBadgeHeatBar=false overrides legacy hudPolish=true');
  assert.equal(cdp.sanitizeConfig({ hudPolish: false }).turnBadgeHeatBar, false);

  const up1 = cdp.upgradePersistedConfig({ configSchemaVersion: 3, hudPolish: true });
  assert.equal(up1.migrated, true);
  assert.equal(up1.config.turnBadgeHeatBar, true);
  assert.equal(cdp.upgradePersistedConfig(up1.config).migrated, false);

  // 2. CSS contract: independent data-ag-cs-turn-heat gate with no :has()
  const tokenHudCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'token-hud.css'), 'utf8');
  assert.doesNotMatch(tokenHudCss, /:has\(/i);
  assert.match(tokenHudCss, /html\[data-ag-cs-turn-heat="on"\]\s+\.ag-cs-turn-bar\[data-heat-level\]::after/);
  assert.doesNotMatch(tokenHudCss, /html\[data-ag-cs-hud-polish="on"\]\s+\.ag-cs-turn-bar::after/);

  // 3. Independent runtime rendering in classic (hudPolish=false) and polished (hudPolish=true) modes + default vs context formula
  const h = createPolishHarness({
    turns: [
      { prompt: 'Turn 1 (1%)', model: 'Gemini 4 Neon (High)', input: 500, cache: 9000, output: 500, toolCalls: 1, ctxUsed: 10000, ctxMax: 1000000 },
      { prompt: 'Turn 2 (49%)', model: 'Gemini 4 Neon (High)', input: 500, cache: 489500, output: 500, toolCalls: 1, ctxUsed: 490500, ctxMax: 1000000 },
      { prompt: 'Turn 3 (52%)', model: 'Gemini 4 Neon (High)', input: 500, cache: 519000, output: 500, toolCalls: 1, ctxUsed: 520000, ctxMax: 1000000 },
      { prompt: 'Turn 4 (76%)', model: 'Gemini 4 Neon (High)', input: 500, cache: 759000, output: 500, toolCalls: 1, ctxUsed: 760000, ctxMax: 1000000 },
    ],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      usageStatsEnabled: true,
      turnBadges: true,
      turnBadgeHeatBar: true,
      turnBadgeHeatMode: 'default',
      hudPolish: false,
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'off');
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'on');
    const bars = h.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 4);
    assert.ok(bars[0].textContent.includes('🔧'), 'classic icons preserved while heat bar is enabled');
    // Turn 2 has largest relative weight (ctxDelta=480500 + output=500 = 481000 -> 100%)
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '100%');
    assert.equal(bars[1].getAttribute('data-heat-level'), 'high');
    assert.match(bars[1].getAttribute('title') || '', /本轮相对权重估算：最重轮次的 100%/);

    // Switch calculation formula to 'context' while hudPolish stays OFF
    h.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadgeHeatMode: 'context' });
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(bars[0].style.getPropertyValue('--ag-cs-turn-heat'), '8%', '1% context clamps visual bar to 8%');
    assert.equal(bars[0].getAttribute('data-heat-level'), 'low');
    assert.match(bars[0].getAttribute('title') || '', /本轮上下文占比：1%（10\.0K \/ 1\.00M）/);

    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '49%');
    assert.equal(bars[1].getAttribute('data-heat-level'), 'low', '49% < 50% stays low');
    assert.match(bars[1].getAttribute('title') || '', /本轮上下文占比：49%（490\.5K \/ 1\.00M）/);

    assert.equal(bars[2].style.getPropertyValue('--ag-cs-turn-heat'), '52%');
    assert.equal(bars[2].getAttribute('data-heat-level'), 'mid', '52% in [50, 74] is mid');

    assert.equal(bars[3].style.getPropertyValue('--ag-cs-turn-heat'), '76%');
    assert.equal(bars[3].getAttribute('data-heat-level'), 'high', '76% >= 75% is high');

    // Verify 5-locale context tooltips
    for (const [lang, expectedRe] of [
      ['zh-TW', /本輪上下文佔比：49%（490\.5K \/ 1\.00M）/],
      ['yue', /今輪上下文佔比：49%（490\.5K \/ 1\.00M）/],
      ['ja', /このターンのコンテキスト使用率：49%（490\.5K \/ 1\.00M）/],
      ['en', /Turn context usage: 49% \(490\.5K \/ 1\.00M\)/],
    ]) {
      h.sandbox.window.__agClaudeStudio.refreshConfig({ language: lang });
      await new Promise((r) => setTimeout(r, 40));
      assert.match(bars[1].getAttribute('title') || '', expectedRe, `${lang} context tooltip matches`);
    }

    // Toggle hudPolish ON -> Lucide icons appear while context heat bar stays active
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: true });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'on');
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'on');
    assert.ok(bars[0].querySelector('.ag-cs-tb-ico'));
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '49%');

    // Toggle turnBadgeHeatBar OFF -> clears hairline attributes/style while hudPolish stays ON
    h.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadgeHeatBar: false });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'off');
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(bars[1].getAttribute('data-heat-level'), null);
    assert.equal(bars[1].getAttribute('title'), null);
    assert.ok(bars[0].querySelector('.ag-cs-tb-ico'), 'hudPolish Lucide icons remain active when heat bar is disabled');

    // Turn turnBadgeHeatBar back ON, then turnBadges OFF -> clean teardown
    h.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadgeHeatBar: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'on');
    h.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadges: false });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(h.html.getAttribute('data-ag-cs-turn-heat'), 'off');
    assert.equal(h.body.querySelectorAll('.ag-cs-turn-bar').length, 0);
  } finally {
    h.cleanup();
  }
});

test('context heat uses only call-local window evidence across model switches, normalized step modelInfo, and live snapshots', async () => {
  const a = 'Gemini 4 Neon (High)', b = 'Claude Sonnet';
  const h = createPolishHarness({
    turns: [a, b, a, b, a].map((model) => ({
      model, ctxUsed: 160000, ctxMax: model === a ? 1000000 : 200000,
      input: 109000, cache: 50000, output: 1000,
    })),
  });
  try {
    const { trajectory: t } = await h.sandbox.electronNative.getCascadeTrajectory();
    for (const i of [2, 3, 4]) delete t.generatorMetadata[i].metadata.value.chatStartMetadata;
    // Turn 3 step uses unparenthesized displayName 'Gemini 4 Neon' — normalized match against 'Gemini 4 Neon (High)'
    t.steps[5].metadata = { modelInfo: { displayName: 'Gemini 4 Neon', maxTokens: 1000000 } };
    t.steps[7].metadata = { modelInfo: { displayName: b, maxTokens: 200000 } };
    // Turn 5 carries mismatched model B metadata on its step — must NOT be borrowed by model A
    t.steps[9].metadata = { modelInfo: { displayName: b, maxTokens: 200000 } };
    // Active conversation live window override (734K) must remain for HUD, not rewrite historical turns
    t.contextWindowUsage = { maxContextTokens: 734000, estimatedTokensUsed: 160000 };

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true, turnBadgeHeatBar: true,
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bars = h.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 5);
    assert.ok(bars[4].getAttribute('title'), 'relative default mode initially renders heat tooltip on turn 5');

    h.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadgeHeatMode: 'context' });
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(bars.map((bar) => bar.getAttribute('data-heat-level')), ['low', 'high', 'low', 'high', null]);
    assert.deepEqual(bars.map((bar) => bar.style.getPropertyValue('--ag-cs-turn-heat')), ['16%', '80%', '16%', '80%', '']);
    assert.match(bars[2].getAttribute('title') || '', /16% .*1\.00M/);
    assert.match(bars[3].getAttribute('title') || '', /80% .*200\.0K/);
    assert.equal(bars[4].getAttribute('title'), null, 'missing/mismatched evidence hides heat bar and clears old relative title');
    assert.ok(bars[4].textContent.includes('#T5'), 'turn badge text stays intact when heat bar is hidden');
  } finally {
    h.cleanup();
  }
});

test('multi-call turn preserves same-model call-local window max and refuses cross-model borrowing', async () => {
  const h = createPolishHarness({
    turns: [
      { prompt: 'Turn 1 multi-call same model', model: 'Gemini 4 Neon (High)', input: 109000, cache: 50000, output: 1000, toolCalls: 1, ctxUsed: 160000, ctxMax: 1000000 },
      { prompt: 'Turn 2 multi-call cross model', model: 'Gemini 4 Neon (High)', input: 109000, cache: 50000, output: 1000, toolCalls: 1, ctxUsed: 160000, ctxMax: 1000000 },
    ],
  });
  try {
    const { trajectory: t } = await h.sandbox.electronNative.getCascadeTrajectory();
    // Turn 1: step indices [0, 1, 2]; split into call 1 (has chatStartMetadata 1M) + call 2 (tool continuation, no chatStartMetadata, same model w/o effort suffix)
    t.generatorMetadata[0].stepIndices = [0, 1];
    // Turn 2: step indices [3, 4, 5]; split into call 1 (Gemini 4 Neon 1M) + call 2 (switched to Claude Sonnet, no chatStartMetadata)
    t.generatorMetadata[1].stepIndices = [3, 4];
    t.generatorMetadata.splice(1, 0, {
      stepIndices: [2],
      metadata: {
        value: {
          modelDisplayName: 'Gemini 4 Neon',
          usage: { inputTokens: '109000', cacheReadTokens: '50000', outputTokens: '1000' },
        },
      },
    });
    t.generatorMetadata.push({
      stepIndices: [5],
      metadata: {
        value: {
          modelDisplayName: 'Claude Sonnet',
          usage: { inputTokens: '109000', cacheReadTokens: '50000', outputTokens: '1000' },
        },
      },
    });

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    const bars = h.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 2);
    // Turn 1 recovers 1M from earlier same-model call in the same turn
    assert.equal(bars[0].getAttribute('data-heat-level'), 'low');
    assert.equal(bars[0].style.getPropertyValue('--ag-cs-turn-heat'), '16%');
    assert.match(bars[0].getAttribute('title') || '', /16% .*1\.00M/);
    // Turn 2 final call is Claude Sonnet without window max; must NOT borrow Gemini 4 Neon's 1M
    assert.equal(bars[1].getAttribute('data-heat-level'), null);
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(bars[1].getAttribute('title'), null);
  } finally {
    h.cleanup();
  }
});

test('cloud window stays live for the HUD but does not relabel historical turn heat', async () => {
  const h = createPolishHarness({ turns: [{}, {}] });
  try {
    const { trajectory: t } = await h.sandbox.electronNative.getCascadeTrajectory();
    t.generatorMetadata = [];
    t.contextWindowUsage = { maxContextTokens: 1048576, estimatedTokensUsed: 170300 };
    t.steps[1].metadata = { modelInfo: { displayName: 'Claude Sonnet', maxTokens: 200000 }, modelUsage: { inputTokens: '159000', outputTokens: '1000' } };
    t.steps[3].metadata = { modelInfo: { displayName: 'Gemini 4 Neon', maxTokens: 1048576 }, modelUsage: { inputTokens: '169300', outputTokens: '1000' } };
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bars = h.body.querySelectorAll('.ag-cs-turn-bar');
    assert.deepEqual(bars.map((bar) => bar.getAttribute('data-heat-level')), ['high', 'low']);
    assert.equal(bars[0].style.getPropertyValue('--ag-cs-turn-heat'), '80%');
    assert.match(bars[0].getAttribute('title') || '', /80% .*200\.0K/);
    assert.match(bars[1].getAttribute('title') || '', /16% .*1\.05M/);
  } finally {
    h.cleanup();
  }
});

test('subagent fiber badges align ctxUsed with main chain and never borrow parent window max', async () => {
  const h = createPolishHarness({
    turns: [
      { prompt: 'Parent turn', model: 'Gemini 4 Neon (High)', input: 109000, cache: 50000, output: 1000, ctxUsed: 160000, ctxMax: 1000000 },
    ],
  });
  try {
    const subWrap = h.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
    // Subagent turn 1: has modelUsage only (no window metadata) -> must hide heat bar, never borrow parent 1M
    const subHostNoMax = h.makeEl('div', { attrs: { 'data-turn-content': 'sub-1' } });
    const subRespNoMax = h.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Subagent 1 done' });
    subRespNoMax.__reactFiber$test = {
      memoizedProps: {
        cascadeId: 'sub-cascade-1',
        stepIndex: 1,
        container: {
          cascadeId: 'sub-cascade-1',
          steps: [
            {
              stepIndex: 1,
              status: 3,
              metadata: {
                modelUsage: { inputTokens: '100000', cacheReadTokens: '20000', cacheWriteTokens: '32000', outputTokens: '10000', thinkingOutputTokens: '2000' },
              },
              step: { case: 'plannerResponse', value: { response: 'Subagent 1 done' } },
            },
          ],
        },
      },
      return: null,
    };
    subHostNoMax.appendChild(subRespNoMax);

    // Subagent turn 2: has modelInfo.maxTokens=200K + cacheWrite + visible response (100K+20K+32K+8K = 160K -> 80% high)
    const subHostWithMax = h.makeEl('div', { attrs: { 'data-turn-content': 'sub-2' } });
    const subRespWithMax = h.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Subagent 2 done' });
    subRespWithMax.__reactFiber$test = {
      memoizedProps: {
        cascadeId: 'sub-cascade-2',
        stepIndex: 1,
        container: {
          cascadeId: 'sub-cascade-2',
          steps: [
            {
              stepIndex: 1,
              status: 3,
              metadata: {
                modelInfo: { displayName: 'Claude Sonnet', maxTokens: 200000 },
                modelUsage: { inputTokens: '100000', cacheReadTokens: '20000', cacheWriteTokens: '32000', outputTokens: '10000', thinkingOutputTokens: '2000' },
              },
              step: { case: 'plannerResponse', value: { response: 'Subagent 2 done' } },
            },
          ],
        },
      },
      return: null,
    };
    subHostWithMax.appendChild(subRespWithMax);

    subWrap.appendChild(subHostNoMax);
    subWrap.appendChild(subHostWithMax);
    h.turnHosts[0].appendChild(subWrap);

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    const parentBar = h.turnHosts[0].children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    const subBarNoMax = subHostNoMax.children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    const subBarWithMax = subHostWithMax.children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    assert.ok(parentBar && subBarNoMax && subBarWithMax, 'all parent and subagent badges mount');

    assert.equal(parentBar.getAttribute('data-heat-level'), 'low');
    assert.match(parentBar.getAttribute('title') || '', /16% .*1\.00M/);

    assert.equal(subBarNoMax.getAttribute('data-heat-level'), null, 'subagent without step max hides context heat bar');
    assert.equal(subBarNoMax.style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(subBarNoMax.getAttribute('title'), null);
    assert.ok(subBarNoMax.textContent.includes('160.0K'), 'subagent badge ctxUsed aligns with main chain (inp+cr+cw+resp)');

    assert.equal(subBarWithMax.getAttribute('data-heat-level'), 'high');
    assert.equal(subBarWithMax.style.getPropertyValue('--ag-cs-turn-heat'), '80%');
    assert.match(subBarWithMax.getAttribute('title') || '', /80% .*160\.0K \/ 200\.0K/);
  } finally {
    h.cleanup();
  }
});

test('context heat rejects cloud model mismatch, distinct window-spec variants, and output-only turns with unknown ctxUsed', async () => {
  // 1. Cloud step with modelUsage displayName !== modelInfo displayName must not adopt mismatched modelInfo.maxTokens
  const hCloud = createPolishHarness({ turns: [{}, {}] });
  try {
    const { trajectory: t } = await hCloud.sandbox.electronNative.getCascadeTrajectory();
    t.generatorMetadata = [];
    // Turn 1: A (1M) with prompt tokens -> valid 16% low
    // Turn 2: modelUsage says Model A, modelInfo says Model B (200K) -> mismatch, must hide heat bar
    t.steps[1].metadata = {
      modelInfo: { displayName: 'Model A', maxTokens: 1000000 },
      modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
    };
    t.steps[3].metadata = {
      modelInfo: { displayName: 'Model B', maxTokens: 200000 },
      modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
    };
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), hCloud.sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bars = hCloud.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 2);
    assert.equal(bars[0].getAttribute('data-heat-level'), 'low');
    assert.equal(bars[1].getAttribute('data-heat-level'), null, 'cloud modelUsage/modelInfo mismatch hides heat bar');
    assert.equal(bars[1].getAttribute('title'), null);
  } finally {
    hCloud.cleanup();
  }

  // 2. Same-turn multi-call with distinct parenthesized window specs (1M vs 200K) must NOT merge denominators
  const hVariant = createPolishHarness({
    turns: [{ model: 'Model X (200K)', ctxUsed: 160000, ctxMax: 200000, input: 109000, cache: 50000, output: 1000 }],
  });
  try {
    const { trajectory: t } = await hVariant.sandbox.electronNative.getCascadeTrajectory();
    const call1 = structuredClone(t.generatorMetadata[0]);
    call1.metadata.value.modelDisplayName = 'Model X (1M)';
    call1.metadata.value.chatStartMetadata.contextWindowMetadata.maxContextTokens = 1000000;
    const call2 = structuredClone(t.generatorMetadata[0]);
    call2.metadata.value.modelDisplayName = 'Model X (200K)';
    delete call2.metadata.value.chatStartMetadata;
    t.generatorMetadata = [call1, call2];

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), hVariant.sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bars = hVariant.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 1);
    assert.equal(bars[0].getAttribute('data-heat-level'), null, 'distinct (1M) vs (200K) variants must not borrow denominator');
    assert.equal(bars[0].getAttribute('title'), null);
  } finally {
    hVariant.cleanup();
  }

  // 3. Output-only cloud turn (no prompt tokens -> ctxUsed falls back to prevCtx for badge) must hide context heat bar
  const hUnknownUsed = createPolishHarness({ turns: [{}, {}] });
  try {
    const { trajectory: t } = await hUnknownUsed.sandbox.electronNative.getCascadeTrajectory();
    t.generatorMetadata = [];
    t.steps[1].metadata = {
      modelInfo: { displayName: 'Model A', maxTokens: 1000000 },
      modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
    };
    t.steps[3].metadata = {
      modelInfo: { displayName: 'Model B', maxTokens: 200000 },
      modelUsage: { modelDisplayName: 'Model B', inputTokens: '0', outputTokens: '1000' },
    };
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), hUnknownUsed.sandbox);
    await new Promise((r) => setTimeout(r, 80));
    const bars = hUnknownUsed.body.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(bars.length, 2);
    assert.equal(bars[0].getAttribute('data-heat-level'), 'low');
    assert.equal(bars[1].getAttribute('data-heat-level'), null, 'output-only turn with fallback prevCtx hides context heat bar');
    assert.equal(bars[1].style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(bars[1].getAttribute('title'), null);
  } finally {
    hUnknownUsed.cleanup();
  }

  // 4. Subagent Fiber: reject modelUsage/modelInfo mismatch AND output-only trailing call (same-model & cross-model), clearing prior heat
  const hSub = createPolishHarness({
    turns: [{ prompt: 'Parent', model: 'Gemini 4 Neon (High)', input: 109000, cache: 50000, output: 1000, ctxUsed: 160000, ctxMax: 1000000 }],
  });
  try {
    const subWrap = hSub.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
    const makeSubHost = (id, steps) => {
      const host = hSub.makeEl('div', { attrs: { 'data-turn-content': id } });
      const resp = hSub.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: `${id} done` });
      resp.__reactFiber$test = {
        memoizedProps: { cascadeId: id, stepIndex: steps.length, container: { cascadeId: id, steps } },
        return: null,
      };
      host.appendChild(resp);
      subWrap.appendChild(host);
      return { host, resp };
    };
    const subMismatch = makeSubHost('sub-mismatch', [
      {
        stepIndex: 1,
        status: 3,
        metadata: {
          modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
          modelInfo: { displayName: 'Model B', maxTokens: 200000 },
        },
        step: { case: 'plannerResponse', value: { response: 'mismatch' } },
      },
    ]);
    const subSameModelTrailing = makeSubHost('sub-same-trail', [
      {
        stepIndex: 1,
        status: 3,
        metadata: {
          modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
          modelInfo: { displayName: 'Model A', maxTokens: 1000000 },
        },
        step: { case: 'plannerResponse', value: { response: 'step 1' } },
      },
      {
        stepIndex: 2,
        status: 3,
        metadata: {
          modelUsage: { modelDisplayName: 'Model A', inputTokens: '0', outputTokens: '1000' },
          modelInfo: { displayName: 'Model A', maxTokens: 1000000 },
        },
        step: { case: 'plannerResponse', value: { response: 'step 2' } },
      },
    ]);
    const subCrossModelSteps = [
      {
        stepIndex: 1,
        status: 3,
        metadata: {
          modelUsage: { modelDisplayName: 'Model A', inputTokens: '159000', outputTokens: '1000' },
          modelInfo: { displayName: 'Model A', maxTokens: 1000000 },
        },
        step: { case: 'plannerResponse', value: { response: 'step 1' } },
      },
    ];
    const subCrossModel = makeSubHost('sub-cross-trail', subCrossModelSteps);
    hSub.turnHosts[0].appendChild(subWrap);

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', usageStatsEnabled: true, turnBadges: true,
      turnBadgeHeatBar: true, turnBadgeHeatMode: 'context',
    }), hSub.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    const barMismatch = subMismatch.host.children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    const barSameTrail = subSameModelTrailing.host.children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    const barCross = subCrossModel.host.children.find((c) => c.classList.contains('ag-cs-turn-bar'));
    assert.ok(barMismatch && barSameTrail && barCross);
    assert.equal(barMismatch.getAttribute('data-heat-level'), null, 'Fiber modelUsage/modelInfo mismatch hides heat bar');
    assert.equal(barMismatch.getAttribute('title'), null);
    assert.equal(barSameTrail.getAttribute('data-heat-level'), null, 'Fiber same-model output-only trailing call hides heat bar');
    assert.equal(barSameTrail.getAttribute('title'), null);
    assert.equal(barCross.getAttribute('data-heat-level'), 'low', 'Fiber initially shows known 16% low heat before trailing call');
    assert.match(barCross.getAttribute('title') || '', /16% .*1\.00M/);

    // Append output-only cross-model call -> must clear prior heat attributes, style, and title
    subCrossModelSteps.push({
      stepIndex: 2,
      status: 3,
      metadata: {
        modelUsage: { modelDisplayName: 'Model B', inputTokens: '0', outputTokens: '1000' },
        modelInfo: { displayName: 'Model B', maxTokens: 200000 },
      },
      step: { case: 'plannerResponse', value: { response: 'step 2' } },
    });
    subCrossModel.resp.__reactFiber$test.memoizedProps.stepIndex = 2;
    hSub.sandbox.window.__agClaudeStudio.refreshConfig({ turnBadgeHeatMode: 'context' });
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(barCross.getAttribute('data-heat-level'), null, 'Fiber cross-model output-only trailing call clears prior heat level');
    assert.equal(barCross.style.getPropertyValue('--ag-cs-turn-heat'), '');
    assert.equal(barCross.getAttribute('title'), null);
  } finally {
    hSub.cleanup();
  }
});

test('orchestratorCompactIcon shows orbit icon on Remote flat Orchestrator trigger without hiding text, avoids duplicate native icons, and sweeps cleanly', () => {
  const composerCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'composer.css'), 'utf8');
  assert.match(
    composerCss,
    /\[data-ag-cs-orch-icon="on"\] \[data-testid="model-selector-trigger"\]\[data-ag-cs-orch-compact="1"\]::after/
  );
  assert.match(
    composerCss,
    /\[data-ag-cs-orch-icon="on"\] \[data-testid="model-selector-trigger"\]\[data-ag-cs-orch-trigger-icon="1"\]::after/
  );
  assert.doesNotMatch(
    composerCss,
    /\[data-testid="model-selector-orchestrator"\][^,]*span\[data-icon\]:empty/,
    'legacy empty data-icon fallback removed so JS data-ag-cs-orch-menu-icon is the sole slot drawer (no nested double icons)'
  );
  assert.match(composerCss, /\[data-ag-cs-orch-icon="on"\] \[data-ag-cs-orch-menu-icon="1"\]/);
  assert.match(composerCss, /\[data-ag-cs-orch-icon="on"\] \[data-ag-cs-orch-menu-item="inline"\]::before/);
  assert.match(composerCss, /\[data-ag-cs-orch-icon="on"\] \[data-ag-cs-orch-menu-item="inset"\]::before/);
  assert.match(composerCss, /--ag-cs-orch-ico-left/);

  const remoteOpts = [
    { label: 'Gemini 4 Neon Medium', model: 'MODEL_NEON_MED', value: 'm1' },
    { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', value: 'orch_ne' },
    { label: 'Orchestrator (Carbon)', model: 'MODEL_ORCH_CARBON', value: 'orch_c' },
    { label: 'Orchestrator (Argon)', model: 'MODEL_ORCH_ARGON', value: 'orch_ar' },
    { label: 'Claude Opus 5.5 Medium', model: 'MODEL_CLAUDE_OPUS', value: 'claude_opus' },
  ];
  const h = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    noEffortSpan: true,
    labelPrefix: 'Orchestrator (Neon)',
    modelOptions: remoteOpts,
    selectedModelIndex: 1,
  });

  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: false,
    }), h.sandbox);

    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null);

    // Enable orchestratorCompactIcon => flat Remote label keeps full text (no orch-compact) and gets trigger icon
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null, 'Remote flat label must NOT collapse prefix with font-size: 0');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1', 'Remote flat Orchestrator label gets trigger orbit icon');

    // If Antigravity adds a native SVG model-selector-icon before text, do not render a duplicate icon
    const nativeSvg = h.makeEl('svg', { attrs: { 'data-testid': 'model-selector-icon' } });
    h.modelBtn.insertBefore(nativeSvg, h.labelOuter);
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null, 'must not double-render icon when native model-selector-icon exists');
    nativeSvg.remove();
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1');

    // Switching to standard model clears trigger icon
    h.setModelState({ selected: remoteOpts[0] });
    h.labelOuter.textContent = 'Gemini 4 Neon Medium';
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null, 'switching to standard model clears trigger icon');

    // Switch back to Orchestrator, verify turning orchestratorCompactIcon off clears it
    h.setModelState({ selected: remoteOpts[1] });
    h.labelOuter.textContent = 'Orchestrator (Neon)';
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1');
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: false });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null);

    // Controllerless REMOVE_EXPRESSION sweeps trigger & menu attrs/vars
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1');
    const straySlot = h.makeEl('span', { attrs: { 'data-ag-cs-orch-menu-icon': '1' } });
    const strayItem = h.makeEl('div', { attrs: { 'data-ag-cs-orch-menu-item': 'inset' } });
    strayItem.style.setProperty('--ag-cs-orch-ico-left', '8px');
    h.body.appendChild(straySlot);
    h.body.appendChild(strayItem);

    delete h.sandbox.window.__agClaudeStudio;
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, h.sandbox);
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null, 'REMOVE_EXPRESSION sweeps trigger icon attr');
    assert.equal(straySlot.getAttribute('data-ag-cs-orch-menu-icon'), null, 'REMOVE_EXPRESSION sweeps menu icon slot attr');
    assert.equal(strayItem.getAttribute('data-ag-cs-orch-menu-item'), null, 'REMOVE_EXPRESSION sweeps menu item attr');
    assert.equal(strayItem.style.getPropertyValue('--ag-cs-orch-ico-left'), '', 'REMOVE_EXPRESSION sweeps --ag-cs-orch-ico-left');
  } finally {
    h.cleanup();
  }

  // Stale DOM ("Gemini 4 Neon <span>High</span>") while Fiber says orchestratorSelected must reject BOTH compact and trigger icon
  const hBad = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    labelPrefix: 'Gemini 4 Neon ',
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), hBad.sandbox);
    assert.equal(hBad.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);
    assert.equal(hBad.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null);
  } finally {
    hBad.cleanup();
  }
});

test('orchestratorCompactIcon tags Remote Model dropdown menu Orchestrator rows without touching trailing slots, non-Orch rows, or unrelated menus', () => {
  const remoteOpts = [
    { label: 'Gemini 4 Neon Medium', model: 'MODEL_NEON_MED', value: 'm1' },
    { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', value: 'orch_ne' },
    { label: 'Orchestrator (Carbon)', model: 'MODEL_ORCH_CARBON', value: 'orch_c' },
    { label: 'Orchestrator (Argon)', model: 'MODEL_ORCH_ARGON', value: 'orch_ar' },
    { label: 'Claude Opus 5.5 Medium', model: 'MODEL_CLAUDE_OPUS', value: 'claude_opus' },
  ];
  const h = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    noEffortSpan: true,
    labelPrefix: 'Orchestrator (Neon)',
    modelOptions: remoteOpts,
    selectedModelIndex: 1,
  });

  // Build native Remote Model dropdown menu
  const modelMenu = h.makeEl('div', { attrs: { role: 'menu' } });

  const rowGemini = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const gemLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  gemLead.appendChild(h.makeEl('svg'));
  rowGemini.appendChild(gemLead);
  rowGemini.appendChild(h.makeEl('span', { text: 'Gemini 4 Neon Medium' }));
  modelMenu.appendChild(rowGemini);

  const rowNeon = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const neonLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  rowNeon.appendChild(neonLead);
  rowNeon.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon) New' }));
  rowNeon.appendChild(h.makeEl('svg')); // trailing info icon
  rowNeon.appendChild(h.makeEl('svg')); // trailing check icon
  modelMenu.appendChild(rowNeon);

  const rowCarbon = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const carbonLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  const carbonTrailingCheckSlot = h.makeEl('span', { attrs: { 'data-icon': '' } });
  rowCarbon.appendChild(carbonLead);
  rowCarbon.appendChild(h.makeEl('span', { text: 'Orchestrator (Carbon) New' }));
  rowCarbon.appendChild(carbonTrailingCheckSlot);
  modelMenu.appendChild(rowCarbon);

  const rowArgon = h.makeEl('div', { attrs: { role: 'menuitem' } });
  rowArgon.appendChild(h.makeEl('span', { text: 'Orchestrator (Argon) New' }));
  modelMenu.appendChild(rowArgon);

  const rowClaude = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const claudeLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  claudeLead.appendChild(h.makeEl('svg'));
  rowClaude.appendChild(claudeLead);
  rowClaude.appendChild(h.makeEl('span', { text: 'Claude Opus 5.5 Medium' }));
  modelMenu.appendChild(rowClaude);

  const rowUsage = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const usageLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  usageLead.appendChild(h.makeEl('svg'));
  rowUsage.appendChild(usageLead);
  rowUsage.appendChild(h.makeEl('span', { text: 'View Usage' }));
  modelMenu.appendChild(rowUsage);

  // Build unrelated menu containing "Orchestrator Settings"
  const otherMenu = h.makeEl('div', { attrs: { role: 'menu' } });
  const rowSettings = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const settingsLead = h.makeEl('span', { attrs: { 'data-icon': '' } });
  rowSettings.appendChild(settingsLead);
  rowSettings.appendChild(h.makeEl('span', { text: 'Orchestrator Settings' }));
  otherMenu.appendChild(rowSettings);

  h.body.appendChild(modelMenu);
  h.body.appendChild(otherMenu);

  // Override getComputedStyle to verify inset left padding calculation for fallback rowArgon
  h.sandbox.getComputedStyle = (el) => {
    if (el === rowArgon) return { paddingLeft: '28px', display: 'flex', visibility: 'visible', opacity: '1' };
    if (el === rowGemini) return { paddingLeft: '8px', display: 'flex', visibility: 'visible', opacity: '1' };
    return { paddingLeft: '8px', display: 'flex', visibility: 'visible', opacity: '1', backgroundColor: 'rgb(255,255,255)' };
  };

  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: false,
    }), h.sandbox);

    assert.equal(neonLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(carbonLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(rowArgon.getAttribute('data-ag-cs-orch-menu-item'), null);

    // Enable orchestratorCompactIcon
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });

    assert.equal(neonLead.getAttribute('data-ag-cs-orch-menu-icon'), '1', 'Orchestrator (Neon) leading icon slot tagged');
    assert.equal(carbonLead.getAttribute('data-ag-cs-orch-menu-icon'), '1', 'Orchestrator (Carbon) leading icon slot tagged');
    assert.equal(carbonTrailingCheckSlot.getAttribute('data-ag-cs-orch-menu-icon'), null, 'trailing empty checkmark slot must NOT be tagged');
    assert.equal(rowArgon.getAttribute('data-ag-cs-orch-menu-item'), 'inset', 'fallback Orchestrator (Argon) row uses inset mode when indented');
    assert.equal(rowArgon.style.getPropertyValue('--ag-cs-orch-ico-left'), '8px', 'inset mode aligns left icon offset with siblings');

    // Non-Orchestrator rows and unrelated menu stay untagged
    assert.equal(gemLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(rowGemini.getAttribute('data-ag-cs-orch-menu-item'), null);
    assert.equal(claudeLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(usageLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(settingsLead.getAttribute('data-ag-cs-orch-menu-icon'), null, 'unrelated menu Orchestrator Settings must stay untagged');
    assert.equal(rowSettings.getAttribute('data-ag-cs-orch-menu-item'), null);

    // Inline fallback check when sibling padding matches
    h.sandbox.getComputedStyle = () => ({ paddingLeft: '8px', display: 'flex', visibility: 'visible', opacity: '1' });
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });
    assert.equal(rowArgon.getAttribute('data-ag-cs-orch-menu-item'), 'inline', 'fallback uses inline mode when padding matches siblings');
    assert.equal(rowArgon.style.getPropertyValue('--ag-cs-orch-ico-left'), '', 'inline mode clears inset left offset');

    // Turning orchestratorCompactIcon off cleanly clears all menu icon tags & CSS vars
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: false });
    assert.equal(neonLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(carbonLead.getAttribute('data-ag-cs-orch-menu-icon'), null);
    assert.equal(rowArgon.getAttribute('data-ag-cs-orch-menu-item'), null);
    assert.equal(rowArgon.style.getPropertyValue('--ag-cs-orch-ico-left'), '');
  } finally {
    h.cleanup();
  }
});

test('orchestratorCompactIcon hardens menu discovery, excludes settings rows and non-model menus, avoids tail-slot double icons, cleans stray triggers, and caches menu padding lookup', () => {
  const remoteOpts = [
    { label: 'Gemini 4 Neon Medium', model: 'MODEL_NEON_MED', value: 'm1' },
    { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', value: 'orch_ne' },
    { label: 'Orchestrator (Carbon)', model: 'MODEL_ORCH_CARBON', value: 'orch_c' },
    { label: 'Orchestrator (Argon)', model: 'MODEL_ORCH_ARGON', value: 'orch_ar' },
    { label: 'Claude Opus 5.5 Medium', model: 'MODEL_CLAUDE_OPUS', value: 'claude_opus' },
  ];
  const h = createPolishHarness({
    orchestratorSelected: true,
    realV240Dom: true,
    noEffortSpan: true,
    labelPrefix: 'Orchestrator (Neon)',
    modelOptions: remoteOpts,
    selectedModelIndex: 1,
  });

  // Model trigger explicitly closed initially -> generic menus / @ mention list must be ignored
  h.modelBtn.setAttribute('aria-expanded', 'false');

  // 1. @ mention listbox with filenames matching "Gemini 4 ..." and "Orchestrator (Neon) ..."
  const mentionMenu = h.makeEl('div', { attrs: { role: 'listbox', 'data-mention-menu': '' } });
  const mentionGem = h.makeEl('div', { attrs: { role: 'option' } });
  mentionGem.appendChild(h.makeEl('span', { text: 'Gemini 4 Neon notes.md' }));
  const mentionOrch = h.makeEl('div', { attrs: { role: 'option' } });
  mentionOrch.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon) Guide.md' }));
  mentionMenu.appendChild(mentionGem);
  mentionMenu.appendChild(mentionOrch);
  h.body.appendChild(mentionMenu);

  // 2. Unrelated listbox with only View Usage + non-model Orchestrator text
  const usageOnlyList = h.makeEl('div', { attrs: { role: 'listbox' } });
  const usageOnlyRow = h.makeEl('div', { attrs: { role: 'option' } });
  usageOnlyRow.appendChild(h.makeEl('span', { text: 'View Usage' }));
  const nonModelOrchRow = h.makeEl('div', { attrs: { role: 'option' } });
  nonModelOrchRow.appendChild(h.makeEl('span', { text: 'Orchestrator (example) not a model' }));
  const bareOrchNoStdRow = h.makeEl('div', { attrs: { role: 'option' } });
  bareOrchNoStdRow.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  usageOnlyList.appendChild(usageOnlyRow);
  usageOnlyList.appendChild(nonModelOrchRow);
  usageOnlyList.appendChild(bareOrchNoStdRow);
  h.body.appendChild(usageOnlyList);

  // 3. Closed / hidden model menus (hidden, aria-hidden="true", data-state="closed")
  const hiddenMenu = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-menu', hidden: '' } });
  const hiddenOrch = h.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' } });
  const hiddenSlot = h.makeEl('span', { attrs: { 'data-icon': '' } });
  hiddenOrch.appendChild(hiddenSlot);
  hiddenOrch.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  hiddenMenu.appendChild(hiddenOrch);
  h.body.appendChild(hiddenMenu);

  const ariaHiddenMenu = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-popover', 'aria-hidden': 'true' } });
  const ariaHiddenOrch = h.makeEl('div', { attrs: { role: 'menuitem' } });
  ariaHiddenOrch.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  ariaHiddenMenu.appendChild(ariaHiddenOrch);
  h.body.appendChild(ariaHiddenMenu);

  const closedStateMenu = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-content', 'data-state': 'closed' } });
  const closedStateOrch = h.makeEl('div', { attrs: { role: 'menuitem' } });
  closedStateOrch.appendChild(h.makeEl('span', { text: 'Orchestrator (Carbon)' }));
  closedStateMenu.appendChild(closedStateOrch);
  h.body.appendChild(closedStateMenu);

  // 4. Real open model menu linked via aria-controls, containing:
  //    - multiple native-icon rows
  //    - settings rows WITH orchestrator-like testids
  //    - a [data-testid="model-selector-orchestrator"] row with ONLY text + trailing empty check slot
  //    - two slotless fallback rows to verify menu-level getComputedStyle reference caching
  const openMenu = h.makeEl('div', { attrs: { id: 'real-model-menu', role: 'menu' } });
  const nativeRows = [];
  for (let i = 0; i < 4; i++) {
    const r = h.makeEl('div', { attrs: { role: 'menuitem' } });
    const ic = h.makeEl('span', { attrs: { 'data-icon': '' } });
    ic.appendChild(h.makeEl('svg'));
    r.appendChild(ic);
    r.appendChild(h.makeEl('span', { text: i === 0 ? 'Gemini 4 Neon Medium' : `Claude Opus 5.${i} Medium` }));
    openMenu.appendChild(r);
    nativeRows.push(r);
  }

  const rowOrchSettings = h.makeEl('div', {
    attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator-settings' },
  });
  const settingsSlot = h.makeEl('span', { attrs: { 'data-icon': '' } });
  rowOrchSettings.appendChild(settingsSlot);
  rowOrchSettings.appendChild(h.makeEl('span', { text: 'Orchestrator Settings' }));
  openMenu.appendChild(rowOrchSettings);

  const rowOrchSelection = h.makeEl('div', {
    attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator-selection' },
  });
  rowOrchSelection.appendChild(h.makeEl('span', { text: 'Orchestrator model selection' }));
  openMenu.appendChild(rowOrchSelection);

  const rowTailOnly = h.makeEl('div', {
    attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' },
  });
  const tailEmptyCheckSlot = h.makeEl('span', { attrs: { 'data-icon': '' } });
  rowTailOnly.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  rowTailOnly.appendChild(tailEmptyCheckSlot);
  openMenu.appendChild(rowTailOnly);

  const rowFallback2 = h.makeEl('div', { attrs: { role: 'menuitem' } });
  rowFallback2.appendChild(h.makeEl('span', { text: 'Orchestrator (Carbon)' }));
  openMenu.appendChild(rowFallback2);

  const rowFallback3 = h.makeEl('div', { attrs: { role: 'menuitem' } });
  rowFallback3.appendChild(h.makeEl('span', { text: 'Orchestrator (Argon)' }));
  openMenu.appendChild(rowFallback3);

  let styleCallsOnNative = 0;
  let styleCallsOnFallback = 0;
  h.sandbox.getComputedStyle = (el) => {
    if (nativeRows.includes(el)) {
      styleCallsOnNative += 1;
      return { paddingLeft: '8px', display: 'flex', visibility: 'visible', opacity: '1' };
    }
    if (el === rowTailOnly || el === rowFallback2 || el === rowFallback3) {
      styleCallsOnFallback += 1;
      return { paddingLeft: '28px', display: 'flex', visibility: 'visible', opacity: '1' };
    }
    return { paddingLeft: '8px', display: 'flex', visibility: 'visible', opacity: '1', backgroundColor: 'rgb(255,255,255)' };
  };

  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), h.sandbox);

    // While trigger is closed: mention list, usage-only list, and hidden/closed menus all stay untagged
    assert.equal(mentionOrch.getAttribute('data-ag-cs-orch-menu-item'), null, '@ mention list must stay untagged');
    assert.equal(nonModelOrchRow.getAttribute('data-ag-cs-orch-menu-item'), null, 'non-model listbox must stay untagged');
    assert.equal(bareOrchNoStdRow.getAttribute('data-ag-cs-orch-menu-item'), null, 'View Usage + bare Orch without standard models must stay untagged');
    assert.equal(hiddenSlot.getAttribute('data-ag-cs-orch-menu-icon'), null, 'hidden model menu must stay untagged');
    assert.equal(ariaHiddenOrch.getAttribute('data-ag-cs-orch-menu-item'), null, 'aria-hidden model menu must stay untagged');
    assert.equal(closedStateOrch.getAttribute('data-ag-cs-orch-menu-item'), null, 'data-state=closed model menu must stay untagged');

    // Open the real model menu via aria-expanded="true" + aria-controls
    h.body.appendChild(openMenu);
    h.modelBtn.setAttribute('aria-expanded', 'true');
    h.modelBtn.setAttribute('aria-controls', 'real-model-menu');
    styleCallsOnNative = 0;
    styleCallsOnFallback = 0;
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });

    // Settings rows inside the SAME real model menu must NOT be tagged
    assert.equal(settingsSlot.getAttribute('data-ag-cs-orch-menu-icon'), null, 'model-selector-orchestrator-settings slot must NOT be tagged');
    assert.equal(rowOrchSettings.getAttribute('data-ag-cs-orch-menu-item'), null, 'model-selector-orchestrator-settings row must NOT be tagged');
    assert.equal(rowOrchSelection.getAttribute('data-ag-cs-orch-menu-item'), null, 'model-selector-orchestrator-selection row must NOT be tagged');

    // Trailing empty check slot on [data-testid="model-selector-orchestrator"] is NOT tagged as leading slot;
    // row gets inset fallback (and CSS excludes :not([data-ag-cs-orch-menu-item]) and requires :first-child)
    assert.equal(tailEmptyCheckSlot.getAttribute('data-ag-cs-orch-menu-icon'), null, 'trailing empty check slot must stay untagged');
    assert.equal(rowTailOnly.getAttribute('data-ag-cs-orch-menu-item'), 'inset');
    assert.equal(rowTailOnly.style.getPropertyValue('--ag-cs-orch-ico-left'), '8px');
    assert.equal(rowFallback2.getAttribute('data-ag-cs-orch-menu-item'), 'inset');
    assert.equal(rowFallback3.getAttribute('data-ag-cs-orch-menu-item'), 'inset');

    // Reference icon-row getComputedStyle is cached once per menu (1 native read + 3 fallback reads, NOT 3 * 4)
    assert.equal(styleCallsOnNative, 1, 'reference icon row paddingLeft must be read at most once per menu');
    assert.equal(styleCallsOnFallback, 3, 'each slotless fallback row reads its own paddingLeft once');

    // Unrelated menus stay untagged even while model trigger is open
    assert.equal(mentionOrch.getAttribute('data-ag-cs-orch-menu-item'), null);
    assert.equal(nonModelOrchRow.getAttribute('data-ag-cs-orch-menu-item'), null);

    // Move already-tagged flat trigger button outside the composer card (still connected to document.body),
    // then turn off orchestratorCompactIcon -> stray trigger must be cleaned cleanly
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1');
    h.body.appendChild(h.modelBtn);
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: false });
    assert.equal(h.html.getAttribute('data-ag-cs-orch-icon'), 'off');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), null, 'stray trigger moved outside card must be cleaned on toggle off');
    assert.equal(h.modelBtn.getAttribute('data-ag-cs-orch-compact'), null);
  } finally {
    h.cleanup();
  }
});

test('orchestratorCompactIcon handles hidden ancestors, closed submenus, short settings testids, and nested menu dedup', () => {
  const h = createPolishHarness({
    modelText: 'Orchestrator (Neon)',
    modelOptions: [
      { label: 'Gemini 4 Neon (High)', model: 'MODEL_PLACEHOLDER_M26' },
      { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', isOrchestrator: true },
    ],
    selectedModel: { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', isOrchestrator: true },
  });
  // Trigger without aria-expanded -> enters unknown compatibility path
  h.modelBtn.removeAttribute('aria-expanded');

  // 1. Ancestor display:none wrapping a dedicated model-selector-menu must NOT preempt visible generic listbox
  const hiddenParent = h.makeEl('div');
  hiddenParent.style.display = 'none';
  const hiddenDedicated = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-menu' } });
  const hiddenDedicatedOrch = h.makeEl('div', { attrs: { role: 'menuitem' } });
  hiddenDedicatedOrch.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  hiddenDedicated.appendChild(hiddenDedicatedOrch);
  hiddenParent.appendChild(hiddenDedicated);
  h.body.appendChild(hiddenParent);

  const visibleListbox = h.makeEl('div', { attrs: { role: 'listbox' } });
  const visGem = h.makeEl('div', { attrs: { role: 'option' }, text: 'Gemini 4 Neon (High)' });
  const visOrch = h.makeEl('div', { attrs: { role: 'option' }, text: 'Orchestrator (Neon)' });
  visibleListbox.appendChild(visGem);
  visibleListbox.appendChild(visOrch);
  h.body.appendChild(visibleListbox);

  // 2. Nested dedicated menu (model-selector-menu -> model-selector-content) + CSS-hidden submenu + closed submenu + short settings testid
  const outerMenu = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-menu' } });
  const innerContent = h.makeEl('div', { attrs: { 'data-testid': 'model-selector-content' } });

  // Place a CSS-class-only display:none submenu BEFORE the visible native ref row to verify it neither gets tagged nor steals ref padding
  const cssHiddenSubmenu = h.makeEl('div', { attrs: { role: 'menu', class: 'hidden-submenu' } });
  const cssHiddenRefRow = h.makeEl('div', { attrs: { role: 'menuitem' } });
  cssHiddenRefRow.appendChild(h.makeEl('svg'));
  const cssHiddenOrchRow = h.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Orchestrator (Neon)' });
  cssHiddenSubmenu.appendChild(cssHiddenRefRow);
  cssHiddenSubmenu.appendChild(cssHiddenOrchRow);
  innerContent.appendChild(cssHiddenSubmenu);

  const refNativeRow = h.makeEl('div', { attrs: { role: 'menuitem' } });
  const refSvg = h.makeEl('svg', { attrs: { 'data-testid': 'model-selector-icon' } });
  refNativeRow.appendChild(refSvg);
  refNativeRow.appendChild(h.makeEl('span', { text: 'Gemini 4 Neon (High)' }));
  innerContent.appendChild(refNativeRow);

  const nestedOrchRow = h.makeEl('div', { attrs: { role: 'menuitem' } });
  nestedOrchRow.appendChild(h.makeEl('span', { text: 'Orchestrator (Neon)' }));
  innerContent.appendChild(nestedOrchRow);

  const shortSettingsRow = h.makeEl('div', {
    attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator-settings' },
    text: 'Orchestrator',
  });
  innerContent.appendChild(shortSettingsRow);

  const closedSubmenu = h.makeEl('div', { attrs: { 'data-state': 'closed' } });
  const closedSubOrch = h.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Orchestrator (Neon)' });
  closedSubmenu.appendChild(closedSubOrch);
  innerContent.appendChild(closedSubmenu);

  outerMenu.appendChild(innerContent);

  let refPadReads = 0;
  h.sandbox.getComputedStyle = (el) => {
    if (el === cssHiddenSubmenu || el === hiddenParent) return { paddingLeft: '8px', display: 'none' };
    if (el === cssHiddenRefRow) return { paddingLeft: '28px', display: 'flex' };
    if (el === refNativeRow) {
      refPadReads += 1;
      return { paddingLeft: '8px', display: 'flex' };
    }
    if (el === nestedOrchRow) return { paddingLeft: '28px', display: 'flex' };
    return { paddingLeft: '8px', display: 'flex' };
  };

  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: true,
    }), h.sandbox);

    // Ancestor display:none dedicated menu must stay untagged AND must not block visible listbox
    assert.equal(hiddenDedicatedOrch.getAttribute('data-ag-cs-orch-menu-item'), null, 'ancestor display:none dedicated menu stays untagged');
    assert.equal(visOrch.getAttribute('data-ag-cs-orch-menu-item'), 'inline', 'visible listbox is not preempted by hidden dedicated menu');

    // Now mount nested dedicated menu (outer + inner) and resync
    h.body.appendChild(outerMenu);
    refPadReads = 0;
    h.sandbox.window.__agClaudeStudio.refreshConfig({ orchestratorCompactIcon: true });

    assert.equal(cssHiddenOrchRow.getAttribute('data-ag-cs-orch-menu-item'), null, 'CSS-computed display:none submenu row stays untagged');
    assert.equal(nestedOrchRow.getAttribute('data-ag-cs-orch-menu-item'), 'inset', 'visible row keeps inset mode without hidden ref stealing padding');
    assert.equal(nestedOrchRow.style.getPropertyValue('--ag-cs-orch-ico-left'), '8px');
    assert.equal(refPadReads, 1, 'nested model-selector-menu/content deduplicated so ref row getComputedStyle read only once');
    assert.equal(shortSettingsRow.getAttribute('data-ag-cs-orch-menu-item'), null, 'short-label settings testid must NOT fall through to text match');
    assert.equal(closedSubOrch.getAttribute('data-ag-cs-orch-menu-item'), null, 'closed submenu inside visible menu must stay untagged');
  } finally {
    h.cleanup();
  }
});
