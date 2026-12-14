import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { matchesSelector, buildChildrenFromHtml } from './helpers/mock-dom.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');

function createPolishHarness({ orchestratorSelected = false, turns = [], sysTokens = 0, msgTokens = 1000 } = {}) {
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
      childNodes: children,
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
  const nameSpan = makeEl('span', { text: orchestratorSelected ? 'Gemini 4 Neon' : 'Gemini 4 Neon' });
  const effortSpan = makeEl('span', { text: 'High' });
  if (orchestratorSelected) labelOuter._text = 'Orchestrator ';
  labelOuter.appendChild(nameSpan);
  labelOuter.appendChild(effortSpan);
  modelBtn.appendChild(labelOuter);

  const modelOptions = [
    { label: 'Gemini 4 Neon (Low)', model: 'MODEL_NEON_LOW', value: 'm1' },
    { label: 'Gemini 4 Neon (Medium)', model: 'MODEL_NEON_MED', value: 'm2' },
    { label: 'Gemini 4 Neon (High)', model: 'MODEL_NEON_HIGH', value: 'm3' },
    { label: 'Orchestrator (Gemini 4 Neon)', model: 'MODEL_ORCH', value: 'orch' },
  ];
  const orchestratorPlanners = [
    { label: 'Gemini 4 Neon (Low)', modelId: 'MODEL_NEON_LOW', value: 'p_low' },
    { label: 'Gemini 4 Neon (Medium)', modelId: 'MODEL_NEON_MED', value: 'p_med' },
    { label: 'Gemini 4 Neon (High)', modelId: 'MODEL_NEON_HIGH', value: 'p_high' },
  ];
  let selectedModel = orchestratorSelected ? modelOptions[3] : modelOptions[2];
  let selectedPlanner = 'p_high';
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      modelOptions,
      get selectedModel() { return selectedModel; },
      setSelectedModel(opt) { selectedModel = opt; },
      orchestratorPlanners,
      orchestratorDefaultPlanner: orchestratorPlanners[2],
      orchestratorPick: {
        get selected() { return selectedPlanner; },
        select(v) { selectedPlanner = v; },
      },
    },
    return: null,
  };

  modelWrap.appendChild(modelBtn);
  leftInner.appendChild(modelWrap);
  leftFlex.appendChild(leftInner);
  leftWrap.appendChild(leftFlex);
  footer.appendChild(leftWrap);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const trajPayload = {
    trajectory: {
      steps: turns.flatMap((t) => [
        { status: 3, step: { case: 'userInput', value: { query: t.prompt || 'Hi' } } },
        ...Array.from({ length: t.toolCalls || 0 }, () => ({ status: 3, step: { case: 'viewFile', value: { path: 'a.js' } } })),
        { status: 3, step: { case: 'plannerResponse', value: { response: 'Ok' } } },
      ]),
      generatorMetadata: turns.map((t, idx) => ({
        stepIndices: [0, 1 + (t.toolCalls || 0)],
        metadata: {
          value: {
            modelDisplayName: t.model || 'Gemini 4 Neon (High)',
            usage: { inputTokens: String(t.input || 1000), cacheReadTokens: String(t.cache || 9000), outputTokens: String(t.output || 300) },
            chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: t.ctxUsed || 20000, maxContextTokens: 200000 } },
          },
        },
      })),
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

  const sandbox = {
    window: null,
    document: doc,
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/', search: '', href: 'http://127.0.0.1:3000/' },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } },
    getComputedStyle: () => ({ display: 'flex', visibility: 'visible', opacity: '1', backgroundColor: 'rgb(255,255,255)' }),
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => { timers.delete(id); fn(Date.now()); }, 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { clearTimeout(id); timers.delete(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; },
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
    card,
    footer,
    modelBtn,
    effortSpan,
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

test('hudPolish defaults off, toggles Lucide inline stats, turn cost hairline, and Context HUD 75% tick cleanly', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.hudPolish, false);
  const h = createPolishHarness({
    turns: [{ prompt: 'Analyze', model: 'Gemini 4 Neon (High)', input: 40000, cache: 80000, output: 1200, toolCalls: 2, ctxUsed: 120000 }],
  });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      usageStatsEnabled: true,
      inlineStats: true,
      turnBadges: true,
      hudPolish: false,
    }), h.sandbox);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'off');
    const statsBtn = h.footer.querySelector('.ag-cs-inline-stats');
    assert.ok(statsBtn);
    assert.equal(statsBtn.querySelector('.ag-cs-stat-svg'), null, 'classic inline stats has no Lucide SVG');
    assert.match(statsBtn.textContent, /1 轮 4 步/);

    const turnBar = h.body.querySelector('.ag-cs-turn-bar');
    assert.ok(turnBar);
    assert.equal(turnBar.getAttribute('data-heat-level'), null, 'classic turn bar has no heat level');
    assert.equal(turnBar.querySelector('.ag-cs-tb-ico'), null);
    assert.ok(turnBar.textContent.includes('🔧'));

    statsBtn.dispatch('click');
    const pop = h.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.equal(pop.querySelector('.ag-cs-ctx-compact-tick'), null, 'classic HUD popover has no 75% tick');
    assert.equal(pop.querySelector('.ag-cs-ctx-row.has-fill'), null, 'classic HUD rows have no proportion fill');

    // Toggle hudPolish ON
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: true });
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'on');
    assert.ok(statsBtn.querySelector('.ag-cs-stat-svg'), 'polished inline stats renders Lucide SVGs');
    assert.equal(statsBtn.querySelector('.ag-cs-stat-turns .ag-cs-stat-val')?.textContent, '1/4');
    assert.match(statsBtn.getAttribute('title') || '', /1 轮 · 4 步/);

    assert.ok(turnBar.getAttribute('data-heat-level'), 'polished turn bar sets heat level');
    assert.ok(turnBar.style.getPropertyValue('--ag-cs-turn-heat'));
    assert.ok(turnBar.querySelector('.ag-cs-tb-ico'), 'polished turn bar renders Lucide SVGs');
    assert.equal(turnBar.textContent.includes('🔧'), false);

    assert.ok(pop.querySelector('.ag-cs-ctx-compact-tick'), 'polished HUD popover renders 75% /compact tick');
    assert.ok(pop.querySelector('.ag-cs-ctx-row.has-fill'), 'polished HUD rows render proportion fill');

    // Hot-toggle back OFF restores classic DOM
    h.sandbox.window.__agClaudeStudio.refreshConfig({ hudPolish: false });
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(h.html.getAttribute('data-ag-cs-hud-polish'), 'off');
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
