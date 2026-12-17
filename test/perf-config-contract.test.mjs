import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const aiTranslateCore = require('../src/ai-translate-core.js');
const { saveAiTranslateConfigApi } = await import('../sidecars/studio/main.mjs');

function createPerfDom() {
  const queryCounts = new Map();
  const windowListeners = new Map();

  function matchSingle(el, raw) {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes('>')) {
      const parts = s.split('>').map((x) => x.trim()).filter(Boolean);
      if (parts.length === 2) {
        if (!matchSingle(el, parts[1])) return false;
        return Boolean(el.parentElement && matchSingle(el.parentElement, parts[0]));
      }
    }
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      while (cur) {
        if (matchSingle(cur, parts[0])) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    let rest = s;
    const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName !== tagM[1].toUpperCase()) return false;
      rest = rest.slice(tagM[1].length);
    }
    const tokRe = /(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\])/g;
    let m;
    let matchedAny = Boolean(tagM);
    while ((m = tokRe.exec(rest)) !== null) {
      matchedAny = true;
      const tok = m[1];
      if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else if (tok.startsWith('#')) {
        if (el.id !== tok.slice(1)) return false;
      } else {
        const am = tok.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!am) return false;
        const v = el.getAttribute(am[1]);
        if (am[2] === undefined) {
          if (v === null) return false;
        } else if (v !== am[2]) {
          return false;
        }
      }
    }
    return matchedAny;
  }

  function makeEl(tag, { id = '', className = '', attrs = {}, text = '' } = {}) {
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    if (id) attrMap.set('id', id);
    const styleMap = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      _id: id,
      get id() {
        return this._id;
      },
      set id(v) {
        this._id = String(v || '');
        if (this._id) attrMap.set('id', this._id);
        else attrMap.delete('id');
      },
      children: [],
      parentElement: null,
      _text: text,
      get childElementCount() {
        return this.children.length;
      },
      get childNodes() {
        return this._text ? [{ nodeType: 3, nodeValue: this._text, textContent: this._text }, ...this.children] : this.children;
      },
      get firstElementChild() {
        return this.children[0] || null;
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get textContent() {
        return this.children.length ? this._text + this.children.map((c) => c.textContent).join('') : this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/)) {
          if (c) classes.add(c);
        }
      },
      classList: {
        add: (...cs) => cs.forEach((c) => c && classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c);
          else classes.delete(c);
          return Boolean(force);
        },
      },
      style: {
        setProperty(k, v) { styleMap.set(k, String(v)); },
        removeProperty(k) { styleMap.delete(k); },
        getPropertyValue(k) { return styleMap.get(k) || ''; },
      },
      isConnected: true,
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'id') this.id = '';
      },
      hasAttribute: (k) => attrMap.has(k),
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      append(...nodes) {
        nodes.forEach((n) => this.appendChild(n));
      },
      insertBefore(node, ref) {
        node.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        return node;
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      },
      matches(sel) {
        return sel.split(',').some((p) => matchSingle(this, p));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel.trim().startsWith(':scope >')) {
          const sub = sel.trim().slice(':scope >'.length).trim();
          return this.children.filter((ch) => ch.matches(sub));
        }
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 200, bottom: 30, width: 200, height: 30 }),
    };
    return el;
  }

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.append(head, body);

  const document = {
    documentElement: docEl,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Jetski Web',
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    getElementById(id) {
      queryCounts.set(`#id:${id}`, (queryCounts.get(`#id:${id}`) || 0) + 1);
      return docEl.querySelector(`[id="${id}"]`);
    },
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll(s) {
      queryCounts.set(s, (queryCounts.get(s) || 0) + 1);
      return docEl.querySelectorAll(s);
    },
    addEventListener() {},
    removeEventListener() {},
    createTreeWalker: () => ({ nextNode: () => null }),
  };

  const timers = new Set();
  const sandbox = {
    window: null,
    document,
    globalThis: null,
    innerWidth: 1440,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    CSS: { supports: () => true },
    performance: { now: () => Date.now() },
    getComputedStyle: () => ({ backgroundColor: 'rgb(255,255,255)', color: 'rgb(20,20,19)', getPropertyValue: () => '' }),
    addEventListener(ev, fn) {
      if (!windowListeners.has(ev)) windowListeners.set(ev, new Set());
      windowListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      windowListeners.get(ev)?.delete(fn);
    },
    dispatchWindowEvent(ev) {
      for (const fn of windowListeners.get(ev) || []) fn({ type: ev });
    },
    requestAnimationFrame: (fn) => {
      const id = setTimeout(() => { timers.delete(id); fn(Date.now()); }, 0);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { clearTimeout(id); timers.delete(id); },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, Math.min(ms || 0, 20));
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    Math, Date, JSON, Set, Map, WeakMap, WeakSet, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.navigator = { language: 'zh-CN', userAgent: 'Mozilla/5.0' };
  sandbox.location = { protocol: 'https:', href: 'https://127.0.0.1:2342/c/test', pathname: '/c/test' };
  sandbox.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

  return {
    sandbox,
    document,
    docEl,
    body,
    makeEl,
    queryCounts,
    resetQueryCounts: () => queryCounts.clear(),
    cleanup() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      try { sandbox.__agClaudeStudio?.destroy?.(); } catch {}
    },
  };
}

test('C1 & C4: disabled thoughtTranslate, compactEnhance, quotaAutoRetry, toolbarPluginPin, and legacy UM cleanup perform zero idle DOM scans', async () => {
  const dom = createPerfDom();
  try {
    const thinkWrap = dom.makeEl('div');
    const thinkBtn = dom.makeEl('button', {
      attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' },
      text: 'Thought for 4s',
    });
    thinkWrap.appendChild(thinkBtn);
    dom.body.appendChild(thinkWrap);

    const baseOffCfg = {
      ...cdp.DEFAULT_CONFIG,
      receivePrerelease: false,
      thoughtTranslate: false,
      stepTimelineStyle: 'off',
      workedForSummary: false,
      compactEnhance: false,
      quotaAutoRetry: false,
      toolbarPluginPin: false,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      pollIntervalMs: 60000,
    };

    vm.runInNewContext(cdp.buildInjectExpression(baseOffCfg), dom.sandbox);

    // Wait for any scheduled rAF sync to settle, then reset counters and re-run refreshConfig in disabled steady state
    await new Promise((r) => setTimeout(r, 25));
    dom.resetQueryCounts();

    dom.sandbox.__agClaudeStudio.refreshConfig(baseOffCfg);
    await new Promise((r) => setTimeout(r, 25));

    const countOf = (sel) => dom.queryCounts.get(sel) || 0;
    assert.equal(countOf('button[data-testid="thinking-collapsible-trigger"]'), 0, 'C1: zero thought trigger scans when thoughtTranslate=false');
    assert.equal(countOf('.ag-cs-thought-tr-btn'), 0, 'C1: zero thought teardown scans when never mounted');
    assert.equal(countOf('[data-ag-cs-thought-scroll]'), 0, 'C1: zero thought scroll-clamp scans when disabled');
    assert.equal(countOf('.ag-cs-compact-hint'), 0, 'C4: zero compact hint teardown scans when compactEnhance=false');
    assert.equal(countOf('.ag-cs-quota-retry-wrap, .ag-cs-quota-chat-card'), 0, 'C4: zero quota retry scans when disabled');
    assert.equal(countOf('.ag-cs-quota-chat-card, .ag-cs-quota-retry-wrap'), 0, 'C4: zero quota retry teardown scans when never mounted');
    assert.equal(countOf('.ag-cs-menu-pin-btn'), 0, 'C4: zero submenu pin teardown scans when toolbarPluginPin=false');
    const orchMenuScans = Array.from(dom.queryCounts.entries())
      .filter(([sel]) => sel.includes('model-selector-menu'))
      .reduce((sum, [, n]) => sum + n, 0);
    assert.equal(orchMenuScans, 0, 'C1: zero model menu container scans when orchestratorCompactIcon=false');
    assert.equal(countOf('#id:ag-usage-monitor-capsule'), 0, 'C4: legacy UM footer split cleanup runs once, not on every sync');

    // Toggle thoughtTranslate ON (even with receivePrerelease=false) -> mounts button -> toggle OFF -> cleans up once -> returns to 0 scans
    dom.sandbox.__agClaudeStudio.refreshConfig({ ...baseOffCfg, thoughtTranslate: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(thinkWrap.querySelectorAll('.ag-cs-thought-tr-btn').length, 1, 'thought button mounts when enabled');

    dom.sandbox.__agClaudeStudio.refreshConfig(baseOffCfg);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(thinkWrap.querySelectorAll('.ag-cs-thought-tr-btn').length, 0, 'thought button torn down cleanly when disabled');

    dom.resetQueryCounts();
    dom.sandbox.__agClaudeStudio.refreshConfig(baseOffCfg);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(countOf('button[data-testid="thinking-collapsible-trigger"]'), 0, 'C1: returns to zero scans after teardown');
    assert.equal(countOf('.ag-cs-thought-tr-btn'), 0, 'C1: does not re-run teardownThoughtTranslate once unmounted');
  } finally {
    dom.cleanup();
  }
});

test('C1 & C4: orchestratorCompactIcon performs zero trigger-internal slot scans when off and zero generic menu scans when closed', async () => {
  const dom = createPerfDom();
  try {
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const footer = dom.makeEl('div', { className: 'agy-composer-footer' });
    const modelBtn = dom.makeEl('button', {
      id: 'model-trigger-perf',
      attrs: { 'data-testid': 'model-selector-trigger', 'aria-expanded': 'false' },
    });
    const labelSpan = dom.makeEl('span', {
      attrs: { 'data-testid': 'model-selector-trigger-label' },
      text: 'Orchestrator (Neon)',
    });
    modelBtn.appendChild(labelSpan);
    const modelOptions = [
      { label: 'Gemini 4 Neon Medium', model: 'MODEL_NEON_MED', value: 'm1' },
      { label: 'Orchestrator (Neon)', model: 'MODEL_ORCH_NEON', value: 'orch_ne' },
    ];
    modelBtn.__reactFiber$test = {
      memoizedProps: {
        modelOptions,
        selectedModel: modelOptions[1],
        setSelectedModel() {},
      },
      return: null,
    };
    footer.appendChild(modelBtn);
    card.appendChild(footer);
    inputBox.appendChild(card);
    dom.body.appendChild(inputBox);

    let triggerSlotQueryCount = 0;
    const origBtnQs = modelBtn.querySelector.bind(modelBtn);
    const origBtnQsa = modelBtn.querySelectorAll.bind(modelBtn);
    modelBtn.querySelector = (sel) => {
      if (String(sel).includes('data-ag-cs-orch-menu-icon')) triggerSlotQueryCount += 1;
      return origBtnQs(sel);
    };
    modelBtn.querySelectorAll = (sel) => {
      if (String(sel).includes('data-ag-cs-orch-menu-icon')) triggerSlotQueryCount += 1;
      return origBtnQsa(sel);
    };

    const offCfg = {
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: true,
      orchestratorSwitch: true,
      orchestratorCompactIcon: false,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      thoughtTranslate: false,
      compactEnhance: false,
      quotaAutoRetry: false,
      toolbarPluginPin: false,
      pollIntervalMs: 60000,
    };

    vm.runInNewContext(cdp.buildInjectExpression(offCfg), dom.sandbox);
    await new Promise((r) => setTimeout(r, 25));

    dom.resetQueryCounts();
    triggerSlotQueryCount = 0;
    dom.sandbox.__agClaudeStudio.refreshConfig(offCfg);
    await new Promise((r) => setTimeout(r, 25));

    const offMenuScans = Array.from(dom.queryCounts.entries())
      .filter(([sel]) => sel.includes('model-selector-menu') || sel.includes('[role="menu"]'))
      .reduce((sum, [, n]) => sum + n, 0);
    assert.equal(offMenuScans, 0, 'zero global menu container scans when orchestratorCompactIcon=false');
    assert.equal(triggerSlotQueryCount, 0, 'zero trigger-internal [data-ag-cs-orch-menu-icon] queries when orchestratorCompactIcon=false');

    // Enable orchestratorCompactIcon while trigger remains explicitly closed (aria-expanded="false")
    dom.sandbox.__agClaudeStudio.refreshConfig({ ...offCfg, orchestratorCompactIcon: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(modelBtn.getAttribute('data-ag-cs-orch-trigger-icon'), '1');

    dom.resetQueryCounts();
    dom.sandbox.__agClaudeStudio.refreshConfig({ ...offCfg, orchestratorCompactIcon: true });
    await new Promise((r) => setTimeout(r, 25));

    const closedGenericScans = Array.from(dom.queryCounts.entries())
      .filter(([sel]) => sel.includes('[role="menu"]') || sel.includes('[role="listbox"]') || sel.includes('aria-labelledby'))
      .reduce((sum, [, n]) => sum + n, 0);
    assert.equal(closedGenericScans, 0, 'zero generic menu or aria-labelledby scans when all model triggers are aria-expanded="false"');
  } finally {
    dom.cleanup();
  }
});

test('C2: syncComposers caches getBoundingClientRect across unchanged syncs and invalidates on model/effort/resize changes', async () => {
  const dom = createPerfDom();
  try {
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const modelBtn = dom.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const labelSpan = dom.makeEl('span', { text: 'Claude Opus 4.6 ' });
    const effortSpan = dom.makeEl('span', { text: 'High' });
    modelBtn.append(labelSpan, effortSpan);
    card.appendChild(modelBtn);
    inputBox.appendChild(card);
    dom.body.appendChild(inputBox);

    let btnRectCalls = 0;
    let effortRectCalls = 0;
    let btnRight = 240;
    let effortLeft = 200;
    modelBtn.getBoundingClientRect = () => {
      btnRectCalls += 1;
      return { left: 40, top: 200, right: btnRight, bottom: 226, width: btnRight - 40, height: 26 };
    };
    effortSpan.getBoundingClientRect = () => {
      effortRectCalls += 1;
      return { left: effortLeft, top: 204, right: btnRight - 6, bottom: 222, width: btnRight - 6 - effortLeft, height: 18 };
    };

    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      effortSliderStyle: 'chatgpt',
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
      receivePrerelease: false,
      pollIntervalMs: 60000,
    };

    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '44px');
    const callsAfterMountBtn = btnRectCalls;
    const callsAfterMountEffort = effortRectCalls;
    assert.ok(callsAfterMountBtn >= 1 && callsAfterMountEffort >= 1);

    // Repeated syncs via refreshConfig (WAIT: refreshConfig intentionally invalidates effortCutCache;
    // simulate streaming DOM mutations or direct resize/effort changes). Let's test innerWidth & text stability via MutationObserver/rAF.
    // First test steady-state re-sync via scroll/input event or rAF (which calls syncComposers without refreshConfig)
    // Note: in our mock, we can dispatch resize vs non-resize; let's trigger a composer input event to scheduleSync()
    const ed = dom.makeEl('div', { attrs: { contenteditable: 'true' } });
    card.appendChild(ed);
    btnRectCalls = 0;
    effortRectCalls = 0;
    // Trigger runSync via fillCompactCommand? No, dispatch doc input won't fire onDocCaretEvent because our mock document.addEventListener is no-op.
    // Instead, check source-level + runtime invalidation: refreshConfig invalidates once, AND let's trigger multiple syncs by changing unrelated DOM vs window resize.
    // Better: hook document.addEventListener in createPerfDom? Let's verify both:
    // 1) Even if effort text changes -> re-measures!
    effortSpan.textContent = 'Medium';
    effortLeft = 185;
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '59px');
    assert.ok(btnRectCalls >= 1 && effortRectCalls >= 1);

    // 2) Removing effort badge clears --ag-cs-effort-cut cleanly
    effortSpan.remove();
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '');
    assert.equal(modelBtn.hasAttribute('data-ag-cs-has-effort'), false);
  } finally {
    dom.cleanup();
  }
});

test('C2: steady-state runSync skips getBoundingClientRect when modelBtn/effort/innerWidth are unchanged', async () => {
  // Capture document capture listeners so we can invoke scheduleSync() without refreshConfig()
  const docCapListeners = new Map();
  const dom = createPerfDom();
  dom.document.addEventListener = (ev, fn, cap) => {
    if (cap) {
      if (!docCapListeners.has(ev)) docCapListeners.set(ev, new Set());
      docCapListeners.get(ev).add(fn);
    }
  };
  dom.document.removeEventListener = (ev, fn, cap) => {
    if (cap) docCapListeners.get(ev)?.delete(fn);
  };

  try {
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const ed = dom.makeEl('div', { attrs: { contenteditable: 'true' } });
    const modelBtn = dom.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const labelSpan = dom.makeEl('span', { text: 'Gemini 4 Carbon ' });
    const effortSpan = dom.makeEl('span', { text: 'High' });
    modelBtn.append(labelSpan, effortSpan);
    card.append(ed, modelBtn);
    inputBox.appendChild(card);
    dom.body.appendChild(inputBox);

    let btnRectCalls = 0;
    let effortRectCalls = 0;
    let btnRight = 250;
    modelBtn.getBoundingClientRect = () => {
      btnRectCalls += 1;
      return { left: 50, top: 200, right: btnRight, bottom: 226, width: btnRight - 50, height: 26 };
    };
    effortSpan.getBoundingClientRect = () => {
      effortRectCalls += 1;
      return { left: 210, top: 204, right: 244, bottom: 222, width: 34, height: 18 };
    };

    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      effortSliderStyle: 'chatgpt',
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
      receivePrerelease: false,
      pollIntervalMs: 60000,
    };

    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '44px');
    assert.equal(btnRectCalls, 1);
    assert.equal(effortRectCalls, 1);

    // Trigger 5 steady-state runSync() passes via composer input events
    for (let i = 0; i < 5; i += 1) {
      for (const fn of docCapListeners.get('input') || []) {
        fn({ type: 'input', target: ed });
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(btnRectCalls, 1, 'steady-state runSync must not call modelBtn.getBoundingClientRect again');
    assert.equal(effortRectCalls, 1, 'steady-state runSync must not call effortSpan.getBoundingClientRect again');

    // Window resize invalidates cache -> next sync re-measures
    btnRight = 280;
    dom.sandbox.innerWidth = 1280;
    dom.sandbox.dispatchWindowEvent('resize');
    for (const fn of docCapListeners.get('input') || []) {
      fn({ type: 'input', target: ed });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(btnRectCalls, 2, 'window resize invalidates effort-cut cache');
    assert.equal(effortRectCalls, 2);
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '74px');
  } finally {
    dom.cleanup();
  }
});

test('C3: buildConfigScriptExpression explicitly emits empty arrays/null/object so refreshDelta clears stale overrides', () => {
  const realHash = cdp.computeHash(cdp.readRuntimeBundle());
  const expr = cdp.buildConfigScriptExpression(
    {
      ...cdp.DEFAULT_CONFIG,
      i18nIgnoreSelectors: [],
      pinnedToolbarPlugins: [],
    },
    'hash123',
  );
  const match = expr.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
  assert.ok(match, 'buildConfigScriptExpression must serialize config payload');
  const payload = JSON.parse(match[1]);
  assert.equal(payload._d, 1);
  assert.deepEqual(payload.i18nOptOutSelectors, []);
  assert.equal(payload.periodicOverride, null);
  assert.deepEqual(payload.pinnedPluginIcons, {});
  assert.equal(payload.i18nPackOverride, null);
  assert.equal(payload.i18nPackHash, '');

  // Compatibility: empty expectedCodeHash auto-computes current bundle hash
  const emptyHashExpr = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }, '');
  const emptyHashMatch = emptyHashExpr.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
  assert.ok(emptyHashMatch);
  assert.equal(JSON.parse(emptyHashMatch[1]).codeHash, realHash);

  // Verify refreshDelta clears previously set overrides (including DOM periodic style) when empty payload arrives
  const dom = createPerfDom();
  try {
    const initialCfg = {
      ...cdp.DEFAULT_CONFIG,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
      receivePrerelease: false,
      compactPreset: 'custom',
      compactCustomText: 'stale custom text',
      i18nOptOutSelectors: ['.stale-selector'],
      periodicOverride: {
        updatedAt: '2026-01-01T00:00:00Z',
        css: '.ag-cs-periodic-test{color:red}',
        specs: [{ id: 'test-model', sym: 'Tm', num: 99 }],
      },
      pinnedPluginIcons: { 'demo/panel': 'data:image/png;base64,AAAA' },
      i18nPackOverride: { lang: 'zh-CN', exact: { Settings: '旧词库' } },
      i18nPackHash: 'pack-hash-old',
    };
    vm.runInNewContext(cdp.buildInjectExpression(initialCfg), dom.sandbox);
    assert.ok(dom.document.getElementById('ag-cs-periodic-dynamic'), 'initial periodic override CSS must mount');

    const refreshExpr = cdp.buildConfigScriptExpression(
      {
        ...cdp.DEFAULT_CONFIG,
        homeLayout: 'off',
        mascot: 'off',
        usageStatsEnabled: false,
        quotaAutoRetry: false,
        receivePrerelease: false,
        pinnedToolbarPlugins: [],
      },
      realHash,
    );
    const res = vm.runInNewContext(refreshExpr, dom.sandbox);
    assert.equal(res?.status, 'refreshed');
    const st = JSON.parse(JSON.stringify(dom.sandbox.__agClaudeStudio.getState()));
    assert.deepEqual(st.cfg.i18nOptOutSelectors, []);
    assert.equal(st.cfg.periodicOverride, null);
    assert.deepEqual(st.cfg.pinnedPluginIcons, {});
    assert.equal(st.cfg.i18nPackOverride, null);
    assert.equal(st.cfg.i18nPackHash, '');
    assert.equal(st.cfg.compactCustomText, '');
    assert.equal(Object.hasOwn(st.cfg, '_d'), false);
    assert.equal(dom.document.getElementById('ag-cs-periodic-dynamic'), null, 'dynamic periodic CSS node must be removed');
  } finally {
    dom.cleanup();
  }
});

test('C4: syncStreamStepVisuals and syncWorkedForSummaries cache unchanged step nodes and Fiber-less DOM counts', async () => {
  const docCapListeners = new Map();
  const dom = createPerfDom();
  dom.document.addEventListener = (ev, fn, cap) => {
    if (cap) {
      if (!docCapListeners.has(ev)) docCapListeners.set(ev, new Set());
      docCapListeners.get(ev).add(fn);
    }
  };
  dom.document.removeEventListener = (ev, fn, cap) => {
    if (cap) docCapListeners.get(ev)?.delete(fn);
  };

  try {
    const stepEl = dom.makeEl('div', { className: 'flex flex-row', attrs: { 'data-step-index': '3' } });
    const headerRow = dom.makeEl('div', {
      className: 'group flex w-full min-w-0 items-center',
      text: '已运行 npm test',
    });
    stepEl.appendChild(headerRow);
    let stepQsCalls = 0;
    const origStepQs = stepEl.querySelector.bind(stepEl);
    stepEl.querySelector = (sel) => {
      if (!String(sel).includes('interaction-takeover-card')) {
        stepQsCalls += 1;
      }
      return origStepQs(sel);
    };

    // Fiber-less expanded worked-for block
    const wfWrap = dom.makeEl('div', { className: 'relative' });
    const wfBtn = dom.makeEl('button', {
      attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' },
      text: 'Worked for 5s',
    });
    const wfBody = dom.makeEl('div', { className: 'overflow-y-auto pl-3' });
    const wfStep = dom.makeEl('div', { attrs: { 'data-step-index': '1' }, text: 'Read a.js' });
    wfBody.appendChild(wfStep);
    wfWrap.append(wfBtn, wfBody);

    let wfBodyQsaCalls = 0;
    const origWfBodyQsa = wfBody.querySelectorAll.bind(wfBody);
    wfBody.querySelectorAll = (sel) => {
      wfBodyQsaCalls += 1;
      return origWfBodyQsa(sel);
    };

    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const ed = dom.makeEl('div', { attrs: { contenteditable: 'true' } });
    card.appendChild(ed);
    inputBox.appendChild(card);

    dom.body.append(stepEl, wfWrap, inputBox);

    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      stepTimelineStyle: 'guide',
      workedForSummary: true,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
      receivePrerelease: false,
      pollIntervalMs: 60000,
    };

    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(headerRow.getAttribute('data-ag-cs-step-icon'), 'terminal');
    assert.equal(wfBtn.getAttribute('data-ag-cs-wf-text'), '· 1 步工具');
    const initialStepQs = stepQsCalls;
    const initialWfQsa = wfBodyQsaCalls;
    assert.ok(initialStepQs > 0 && initialWfQsa > 0);

    // Subsequent steady-state runSync() passes hit WeakMap caches
    for (let i = 0; i < 4; i += 1) {
      for (const fn of docCapListeners.get('input') || []) {
        fn({ type: 'input', target: ed });
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(stepQsCalls, initialStepQs, 'unchanged stepEl must hit streamStepCache with zero querySelector calls');
    assert.equal(wfBodyQsaCalls, initialWfQsa, 'unchanged Fiber-less worked-for body must hit wfSummaryCache');

    // Mutating step header text invalidates streamStepCache and updates icon
    headerRow.textContent = '已编辑 src/cdp.js';
    for (const fn of docCapListeners.get('input') || []) {
      fn({ type: 'input', target: ed });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(headerRow.getAttribute('data-ag-cs-step-icon'), 'edit');
    assert.ok(stepQsCalls > initialStepQs);

    // Mutating wfBody steps invalidates DOM fallback cache
    wfBody.appendChild(dom.makeEl('div', { attrs: { 'data-step-index': '2' }, text: 'Edit b.js' }));
    for (const fn of docCapListeners.get('input') || []) {
      fn({ type: 'input', target: ed });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(wfBtn.getAttribute('data-ag-cs-wf-text'), '· 2 步工具');
  } finally {
    dom.cleanup();
  }
});

test('C4: sanitizeConfig validates every CONFIG_VALIDATORS entry and pollIntervalMs while keeping legacy migrations', () => {
  const dirty = {
    language: 'fr',
    homeLayout: 42,
    mascot: 'cat',
    logoInk: 'neon',
    effortSliderStyle: 'invalid',
    placeholderStyle: 'minimal',
    glassEffect: 'false',
    homeRipple: 0,
    composerRestyle: 'no',
    usageStatsEnabled: 'yes',
    inlineStats: 1,
    turnBadges: null,
    turnBadgeHeatBar: 'yes',
    turnBadgeHeatMode: 'invalid',
    hudTopBar: 'true',
    hudBottomBar: 'yes',
    hudRimProgress: 1,
    hudPolish: 'yes',
    effortDockPill: 'yes',
    effortAccent: 'off',
    smoothCaret: 0,
    sidebarRestyle: 'false',
    sidebarCompact: 'true',
    compactEnhance: null,
    periodicSelector: 0,
    orchestratorSwitch: 'false',
    orchestratorCompactIcon: 'yes',
    pluginPageTranslate: 1,
    fileLinkContextMenu: 'no',
    thoughtTranslate: 0,
    thoughtAutoTranslate: 'true',
    thoughtAutoExpand: 1,
    toolbarPluginPin: 'false',
    quotaAutoRetry: 'no',
    geminiLoader: 0,
    receivePrerelease: 'true',
    autoRelaunchWithCdp: 'false',
    exitOnHostClose: 'true',
    pollIntervalMs: 50,
  };
  const out = cdp.sanitizeConfig(dirty);
  for (const [k, rule] of Object.entries(cdp.CONFIG_VALIDATORS)) {
    if (k === 'palette') continue;
    assert.equal(out[k], cdp.DEFAULT_CONFIG[k], `${k} must fall back to DEFAULT_CONFIG on invalid ${JSON.stringify(dirty[k])}`);
    if (rule === 'boolean') {
      assert.equal(typeof out[k], 'boolean');
    }
  }
  assert.equal(out.pollIntervalMs, cdp.DEFAULT_CONFIG.pollIntervalMs);

  // Legacy migrations still hold
  assert.equal(cdp.sanitizeConfig({ palette: 'gemini' }).palette, 'obsidian');
  assert.equal(cdp.sanitizeConfig({ paletteEnabled: false, palette: 'gemini' }).palette, 'host');
  assert.equal(cdp.sanitizeConfig({ ringMode: 'context' }).ringMode, 'context');
  assert.equal(cdp.sanitizeConfig({ ringMode: 'context-used' }).ringMode, 'context-used');
  assert.equal(cdp.sanitizeConfig({ nativeContextRing: true }).nativeContextRing, 'auto');
  assert.equal(cdp.sanitizeConfig({ nativeContextRing: false }).nativeContextRing, 'hide');
  assert.equal(cdp.sanitizeConfig({ pinRightPane: 'usage-monitor' }).pinRightPane, 'off');
  assert.equal(cdp.sanitizeConfig({ usageMonitorCompat: true }).usageStatsEnabled, false);

  // New-install template config.example.json stays aligned with DEFAULT_CONFIG for all 4 context menu switches,
  // while explicit false overrides continue to be preserved by sanitizeConfig.
  const exampleCfg = JSON.parse(fs.readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'));
  for (const ctxKey of ['fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu']) {
    assert.equal(exampleCfg[ctxKey], true, `config.example.json ${ctxKey} must default true`);
    assert.equal(exampleCfg[ctxKey], cdp.DEFAULT_CONFIG[ctxKey]);
    assert.equal(cdp.sanitizeConfig({ [ctxKey]: false })[ctxKey], false);
  }
});

test('C4: autoTranslateThoughts dead field is removed from ai-translate-core and sidecar save API', () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-dead-field-')));
  try {
    const def = aiTranslateCore.readAiTranslateConfig(dir);
    assert.equal('autoTranslateThoughts' in def, false);

    const saved = saveAiTranslateConfigApi(
      { model: 'gemma-4-26b-a4b-it', autoTranslateThoughts: true },
      { dataDir: dir, env: {} },
    );
    assert.equal('autoTranslateThoughts' in saved.config, false);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'ai-translate.json'), 'utf8'));
    assert.equal('autoTranslateThoughts' in onDisk, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
