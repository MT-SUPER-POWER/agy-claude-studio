import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import cdp from '../src/cdp.js';
import { buildChildrenFromHtml, matchesElement, matchesSimple } from './helpers/mock-dom.mjs';

test('bottom-right context ring navigates directly to quotas or breakdown tab based on ringMode', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const matchesChain = (n, selector) =>
      selector.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      _listeners: listeners,
      clientWidth: 280,
      offsetWidth: 280,
      clientHeight: 30,
      offsetHeight: 30,
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = v; buildChildrenFromHtml(this, v, makeEl); },
      get innerHTML() { return this._html || ''; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      getContext() { return null; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      getBoundingClientRect() { return { left: 200, top: 600, right: 480, bottom: 630, width: 280, height: 30 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) { let cur = this; while (cur) { if (matchesChain(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  const cascadeId = '11111111-1111-4111-8111-111111111111';
  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editorEl = makeEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  footer.appendChild(modelBtn);
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const mockTraj = {
    trajectory: {
      steps: [
        { status: 3, step: { case: 'userInput' } },
        { status: 1, step: { case: 'plannerResponse', value: {} } },
      ],
      generatorMetadata: [
        {
          metadata: {
            value: {
              usage: { inputTokens: '2000', cacheReadTokens: '18000', outputTokens: '500', thinkingOutputTokens: '100' },
              chatStartMetadata: {
                contextWindowMetadata: { estimatedTokensUsed: 50000, maxContextTokens: 256000 },
              },
            },
          },
        },
      ],
    },
  };
  inputBox.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      store: {
        getState: () => ({
          cascadeTrajectorySummaries: {
            [cascadeId]: { stepCount: 2, lastModifiedTime: '2026-11-14T10:00:00Z' },
          },
        }),
        subscribe: () => () => {},
      },
    },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return mockTraj; },
          async retrieveUserQuotaSummary() { return { models: [] }; },
        },
      },
    },
    return: null,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context' }), sandbox);
    await new Promise((r) => setTimeout(r, 80));

    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    assert.ok(ringBtn, 'Expected bottom-right context ring widget');

    ringBtn.dispatch('click');
    let pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'breakdown');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context-used' });
    await new Promise((r) => setTimeout(r, 80));
    ringBtn.dispatch('click');
    pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'breakdown');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    doc.hidden = true;
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'quota-used' });
    await new Promise((r) => setTimeout(r, 80));
    doc.hidden = false;

    ringBtn.dispatch('click');
    pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'quotas');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('new conversation renders bottom-right ring and inline tokens info on home view and during Turn 1 (calls === 0)', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const matchesChain = (n, selector) =>
      selector.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      _listeners: listeners,
      clientWidth: 480,
      offsetWidth: 480,
      clientHeight: 30,
      offsetHeight: 30,
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = v; buildChildrenFromHtml(this, v, makeEl); },
      get innerHTML() { return this._html || ''; },
      get firstChild() { return children[0] || null; },
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get lastElementChild() { return children[children.length - 1] || null; },
      getContext() { return null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      getBoundingClientRect() { return { left: 200, top: 600, right: 680, bottom: 630, width: 480, height: 30 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) { let cur = this; while (cur) { if (matchesChain(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  // Part A: New conversation Home view (.agy-home, no conversation-view, no cascadeId) with ringMode: 'quota'
  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const home = makeEl('div', { className: 'agy-home' });
  const greeting = makeEl('div', { attrs: { 'data-testid': 'home-greeting' } });
  greeting.appendChild(makeEl('h1', { className: 'home-greeting-title', text: 'Welcome' }));
  home.appendChild(greeting);

  const inputBox = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editorEl = makeEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  modelBtn.appendChild(makeEl('span', { text: 'Gemini 4 Hydrogen' }));
  modelBtn.appendChild(makeEl('span', { text: ' Extra' }));
  footer.appendChild(modelBtn);
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  home.appendChild(inputBox);
  body.appendChild(home);

  let currentCascadeId = '';
  let currentStatus = 2;
  let currentTraj = { trajectory: { steps: [], generatorMetadata: [] } };
  const docListeners = new Map();
  inputBox.__reactFiber$test = {
    memoizedProps: {
      get cascadeId() { return currentCascadeId; },
      store: {
        getState: () => ({
          trajectorySummaries: { summaries: currentCascadeId ? { [currentCascadeId]: { stepCount: currentTraj.trajectory.steps.length, status: currentStatus } } : {} },
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [{ label: 'Gemini 4 Hydrogen (XHigh)', quotaInfo: { remainingFraction: 0.42 } }],
            },
          },
        }),
        subscribe: () => () => {},
      },
    },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return currentTraj; },
          async retrieveUserQuotaSummary() {
            return { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: 0.42 } }] }] };
          },
        },
      },
    },
    return: null,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(ev, fn) { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); },
    removeEventListener(ev, fn) { const a = docListeners.get(ev); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'quota', hudTopBar: true, hudPolish: false }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 60));

    // On .agy-home before sending, ring shows quota (42%) and inline stats are mounted (retired top bar & convo-only compact pill stay absent)
    const statsBtn = footer.querySelector('.ag-cs-inline-stats');
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const chip = footer.querySelector('.ag-cs-hud-footer-chip');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    assert.ok(statsBtn, 'Expected inline tokens info on new conversation home view');
    assert.ok(ringBtn, 'Expected bottom-right ring on new conversation home view');
    assert.equal(chip, null, 'Removed footer quota chip must not be mounted');
    assert.equal(topBar, null, 'Retired top HUD bar must not be mounted');
    assert.equal(footer.querySelector('.ag-cs-compact-pill'), null, 'Standalone /compact pill must not mount on home view');
    assert.equal(statsBtn.textContent, '0 轮 0 步 · 0 tok · 0% 缓存');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn.querySelector('span')?.textContent, '42%');

    // Typing a draft in new conversation updates inline tokens estimate live
    editorEl.textContent = '帮我修复新建对话下未显示圆环及tokens信息的问题';
    for (const fn of [...(docListeners.get('input') || [])]) {
      fn({ type: 'input', target: editorEl });
    }
    await new Promise((r) => setTimeout(r, 40));
    assert.match(statsBtn.textContent, /^0 轮 0 步 · ~\d+ tok · 0% 缓存$/);

    // Part B: Transition into a newly started conversation while Turn 1 is still streaming (calls === 0)
    home.remove();
    currentCascadeId = '22222222-2222-4222-8222-222222222222';
    const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': currentCascadeId } });
    editorEl.textContent = '';
    currentTraj = {
      trajectory: {
        steps: [
          { status: 3, step: { case: 'userInput', value: { query: 'Hello' } } },
          { status: 1, metadata: { modelUsage: { outputTokens: '64' } }, step: { case: 'plannerResponse', value: { thinking: 'Thinking...' } } },
        ],
        generatorMetadata: [],
      },
    };
    convView.appendChild(inputBox);
    body.appendChild(convView);
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'quota', hudPolish: false });
    await new Promise((r) => setTimeout(r, 60));

    assert.ok(footer.querySelector('.ag-cs-inline-stats'), 'Expected inline stats during Turn 1 before generatorMetadata');
    assert.ok(footer.querySelector('.ag-cs-context-ring'), 'Expected ring during Turn 1 before generatorMetadata');
    assert.equal(footer.querySelector('.ag-cs-inline-stats')?.textContent, '0 轮 2 步 · ~64 tok · 0% 缓存');
    assert.equal(footer.querySelector('.ag-cs-context-ring span')?.textContent, '42%');

    // Part C: Once Turn 1 completes its first LLM call, stats & ring update in-place and click opens latest data
    currentStatus = 1;
    currentTraj = {
      trajectory: {
        steps: [
          { status: 3, step: { case: 'userInput', value: { query: 'Hello' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Hi' } } },
        ],
        generatorMetadata: [
          {
            stepIndices: [0, 1],
            metadata: {
              value: {
                modelDisplayName: 'Gemini 4 Hydrogen (XHigh)',
                usage: { inputTokens: '1000', cacheReadTokens: '9000', outputTokens: '300' },
                chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 20000, maxContextTokens: 734000 } },
              },
            },
          },
        ],
      },
    };
    doc.hidden = true;
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'quota', hudPolish: false });
    await new Promise((r) => setTimeout(r, 60));
    doc.hidden = false;

    assert.equal(footer.querySelector('.ag-cs-inline-stats')?.textContent, '1 轮 2 步 · 10.3k tok · 90% 缓存');
    footer.querySelector('.ag-cs-inline-stats')?.dispatch('click');
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.ok(pop.innerHTML.includes('734.0K'), `Expected updated 734.0K context window in popover, got ${pop.innerHTML}`);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(footer.querySelector('.ag-cs-inline-stats'), null);
    assert.equal(footer.querySelector('.ag-cs-context-ring'), null);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('ring and popover stay live despite static trajectorySummaries and non-root child Fiber stores', async () => {
  const timers = new Set();
  const intervals = [];
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const matchesChain = (n, selector) =>
      selector.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      _listeners: listeners,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = v; buildChildrenFromHtml(this, v, makeEl); },
      get innerHTML() { return this._html || ''; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      getContext() { return null; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      getBoundingClientRect() { return { left: 200, top: 600, right: 600, bottom: 630, width: 400, height: 30 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) { let cur = this; while (cur) { if (matchesChain(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  const cascadeId = '33333333-3333-4333-8333-333333333333';
  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editorEl = makeEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  footer.appendChild(modelBtn);
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let currentTraj = {
    trajectory: {
      steps: [
        { status: 3, step: { case: 'userInput', value: { query: 'Start' } } },
        { status: 3, step: { case: 'plannerResponse', value: { response: 'Ready' } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [0, 1],
          metadata: {
            value: {
              modelDisplayName: 'Orchestrator (Carbon)',
              usage: { inputTokens: '2000', cacheReadTokens: '7500', outputTokens: '500' },
              chatStartMetadata: {
                contextWindowMetadata: { estimatedTokensUsed: 10000, maxContextTokens: 256000 },
              },
            },
          },
        },
      ],
    },
  };

  // Dummy child store sits below real app root store on Fiber return chain
  const dummyStore = { getState: () => ({ localOnly: true }), subscribe: () => () => {} };
  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          // Intentionally stays frozen at stepCount 2 / old timestamp even as trajectory grows
          [cascadeId]: { stepCount: 2, lastModifiedTime: '2026-11-17T10:00:00Z' },
        },
      },
    }),
    subscribe: () => () => {},
  };
  let trajectoryFetchCount = 0;
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            trajectoryFetchCount += 1;
            return currentTraj;
          },
          async retrieveUserQuotaSummary() { return { groups: [] }; },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId, store: dummyStore },
    return: rootFiber,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  let nowMs = 1_700_000_000_000;
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() { return nowMs; }
  }

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => setTimeout(() => fn(nowMs), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: (fn) => { intervals.push(fn); return intervals.length; },
    clearInterval: () => {},
    performance: { now: () => nowMs },
    Date: MockDate,
    Math, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context' }), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 40));

    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    assert.ok(ringBtn);
    assert.equal(ringBtn.querySelector('span')?.textContent, '96%');

    // Trajectory grows to >50% context used (140K / 256K -> 45% remaining) while trajectorySummaries stays frozen!
    currentTraj = {
      trajectory: {
        steps: [
          { status: 3, step: { case: 'userInput', value: { query: 'Start' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Ready' } } },
          { status: 3, step: { case: 'userInput', value: { query: 'Continue' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Working' } } },
        ],
        generatorMetadata: [
          ...currentTraj.trajectory.generatorMetadata,
          {
            stepIndices: [2, 3],
            metadata: {
              value: {
                modelDisplayName: 'Orchestrator (Carbon)',
                usage: { inputTokens: '12000', cacheReadTokens: '126000', outputTokens: '2000' },
                chatStartMetadata: {
                  contextWindowMetadata: { estimatedTokensUsed: 10000, maxContextTokens: 256000 },
                },
              },
            },
          },
        ],
      },
    };

    // 1. After idle TTL (4s), poll tick refreshes trajectory automatically without summary changes
    nowMs += 4000;
    for (const fn of intervals) fn();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(trajectoryFetchCount >= 2, 'Expected poll after TTL to re-fetch trajectory despite static summary');
    assert.equal(ringBtn.querySelector('span')?.textContent, '45%');

    // 2. Trajectory grows again to 75% used (192K / 256K -> 25% remaining); clicking ring refreshes popover immediately
    currentTraj = {
      trajectory: {
        steps: [
          ...currentTraj.trajectory.steps,
          { status: 3, step: { case: 'userInput', value: { query: 'More' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'More reply' } } },
        ],
        generatorMetadata: [
          ...currentTraj.trajectory.generatorMetadata,
          {
            stepIndices: [4, 5],
            metadata: {
              value: {
                modelDisplayName: 'Orchestrator (Carbon)',
                usage: { inputTokens: '15000', cacheReadTokens: '175000', outputTokens: '2000' },
              },
            },
          },
        ],
      },
    };
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected context popover to open on ring click');
    assert.ok(pop.innerHTML.includes('25.0%'), `Expected popover to refresh to 25.0% remaining, got ${pop.innerHTML}`);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('syncTurnBadges mounts exactly one #T badge on the final agent-response of multi-response tool turns without misalignment, and style.css fixes sidebar badges/actions', async () => {
  const css = cdp.readCss();
  assert.match(
    css,
    /\[data-testid="conversation-row-sidebar"\]\s*\{\s*min-height:\s*28px\s*!important;\s*height:\s*auto\s*!important;/,
    'style.css unlocks conversation row height to auto for two-line project badges'
  );
  assert.ok(
    (css.includes('[data-testid="conversation-row-sidebar"]:has([data-project-glyph])') ||
      css.includes('[data-testid="conversation-row-sidebar"][data-ag-cs-has-glyph="1"]')) &&
      css.includes('min-height: 46px !important;'),
    'style.css expands rows with project badges'
  );
  assert.ok(
    css.includes('.agy-sidebar-row .agy-row-actions') && css.includes('background: transparent !important;'),
    'style.css overrides Antigravity triple-gradient .agy-row-actions backdrop'
  );

  const timers = new Set();
  const matchesSimple = (n, sel) => {
    if (!n || n.nodeType !== 1) return false;
    let rest = sel.replace(/^:scope\s*>\s*/, '').trim();
    if (!rest) return false;
    const tm = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tm) {
      if (n.tagName !== tm[0].toUpperCase()) return false;
      rest = rest.slice(tm[0].length);
    }
    while (rest) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || n.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !n.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? n.hasAttribute(m[1]) : n.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  };
  const matchesChain = (n, selector) =>
    selector.split(',').some((part) => {
      const cleaned = part.replace(/^:scope\s*>\s*/, '').trim();
      const tokens = cleaned.split(/\s+/).filter(Boolean);
      if (tokens.length === 0 || !matchesSimple(n, tokens[tokens.length - 1])) return false;
      let cur = n.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx -= 1;
        cur = cur.parentElement;
      }
      return idx < 0;
    });

  const makeNode = (tag, { id = '', className = '', attrs = {}, text = '' } = {}) => {
    const children = [];
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set(String(className).split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      parentElement: null,
      parentNode: null,
      children,
      _text: text,
      _html: '',
      style: { _p: {}, setProperty(k, v) { this._p[k] = String(v); }, getPropertyValue(k) { return this._p[k] || ''; }, removeProperty(k) { delete this._p[k]; } },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      get innerHTML() { return this._html; },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(ch) { ch.parentElement = this; ch.parentNode = this; children.push(ch); return ch; },
      removeChild(ch) { const i = children.indexOf(ch); if (i >= 0) children.splice(i, 1); ch.parentElement = null; ch.parentNode = null; return ch; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'id') this.id = String(v); if (k === 'class') this.className = String(v); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrMap.has(k) : Boolean(f); if (on) attrMap.set(k, ''); else attrMap.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener() {},
      matches(sel) { return matchesChain(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesChain(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { left: 100, top: 100, right: 500, bottom: 140, width: 400, height: 40 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      isConnected: true,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const c of n.children) {
            const matched = parts.some((p) => {
              if (p.startsWith(':scope >')) return depth === 0 && matchesChain(c, p);
              return matchesChain(c, p);
            });
            if (matched) out.push(c);
            walk(c, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const cascadeId = '44444444-4444-4444-8444-444444444444';
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  // Turn 1: user message + 3 separate agent-response wrappers (simulating text -> tool -> text -> tool -> final summary)
  const u1 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Inspect repo' });
  const r1aWrap = makeNode('div', { id: 'turn1-resp-1' });
  const r1a = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Step 1' });
  r1aWrap.appendChild(r1a);
  const r1bWrap = makeNode('div', { id: 'turn1-resp-2' });
  const r1b = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Step 2' });
  r1bWrap.appendChild(r1b);
  const r1cWrap = makeNode('div', { id: 'turn1-resp-3' });
  const r1c = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Turn 1 final' });
  r1cWrap.appendChild(r1c);

  // Turn 2: user message + 2 separate agent-response wrappers
  const u2 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Fix bug' });
  const r2aWrap = makeNode('div', { id: 'turn2-resp-1' });
  const r2a = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Running test' });
  r2aWrap.appendChild(r2a);
  const r2bWrap = makeNode('div', { id: 'turn2-resp-2' });
  const r2b = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Turn 2 final' });
  r2bWrap.appendChild(r2b);

  for (const el of [u1, r1aWrap, r1bWrap, r1cWrap, u2, r2aWrap, r2bWrap]) convView.appendChild(el);

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  const modelBtn = makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon' });
  footer.appendChild(modelBtn);
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const traj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { query: 'Inspect repo' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700001002' } }, step: { case: 'plannerResponse', value: { response: 'Step 1' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700001003' } }, step: { case: 'viewFile', value: {} } },
        { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Turn 1 final' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, step: { case: 'userInput', value: { query: 'Fix bug' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700002003' } }, step: { case: 'runCommand', value: {} } },
        { status: 3, metadata: { createdAt: { seconds: '1700002006' } }, step: { case: 'plannerResponse', value: { response: 'Turn 2 final' } } },
      ],
      generatorMetadata: [
        { stepIndices: [0, 1], metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '5000', cacheReadTokens: '10000', outputTokens: '300' } } } },
        { stepIndices: [2, 3], metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '6000', cacheReadTokens: '15000', outputTokens: '500' } } } },
        { stepIndices: [4, 5, 6], metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '8000', cacheReadTokens: '25000', outputTokens: '700' } } } },
      ],
    },
  };

  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          [cascadeId]: { stepCount: 7, status: 1, lastModifiedTime: { seconds: '1700002006' } },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return traj; },
          async retrieveUserQuotaSummary() { return { groups: [] }; },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId },
    return: rootFiber,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: '/conversation/multi-resp-1' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    electronApi: {
      async getCascadeTrajectory() { return traj; },
      async getAllCascadeTrajectories() { return {}; },
    },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true }), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    const allBars = convView.querySelectorAll('.ag-cs-turn-bar');
    assert.equal(allBars.length, 2, `Expected exactly 2 turn badges across 5 agent-response nodes, got ${allBars.length}`);

    // Turn 1 badge MUST sit on turn1-resp-3 (NOT turn1-resp-1 or turn1-resp-2)
    assert.equal(r1aWrap.querySelector('.ag-cs-turn-bar'), null);
    assert.equal(r1bWrap.querySelector('.ag-cs-turn-bar'), null);
    const bar1 = r1cWrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar1, 'Expected #T1 badge on final agent-response of Turn 1');
    assert.ok(bar1.innerHTML.includes('#T1'), `Expected #T1 in bar1, got ${bar1.innerHTML}`);

    // Turn 2 badge MUST sit on turn2-resp-2 (NOT turn2-resp-1)
    assert.equal(r2aWrap.querySelector('.ag-cs-turn-bar'), null);
    const bar2 = r2bWrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar2, 'Expected #T2 badge on final agent-response of Turn 2');
    assert.ok(bar2.innerHTML.includes('#T2'), `Expected #T2 in bar2, got ${bar2.innerHTML}`);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('streaming Turn 2 response does not hijack #T1 badge, observer ignores external characterData, and pollIntervalMs is respected', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const cleaned = part.trim().replace(/^:scope\s*>\s*/, '');
        const tokens = cleaned.split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      _text: opts.text || '',
      _html: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get innerHTML() { return this._html; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      getContext() { return null; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); if (k === 'class') node.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 10, top: 100, right: 310, bottom: 130, width: 300, height: 30 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const ch of n.children) {
            const matched = parts.some((p) => {
              if (p.startsWith(':scope >')) return depth === 0 && matchesSel(ch, p);
              return matchesSel(ch, p);
            });
            if (matched) out.push(ch);
            walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const cascadeId = '55555555-5555-4555-8555-555555555555';
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const u1 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Turn 1 prompt' });
  const r1Wrap = makeNode('div', { id: 'turn1-wrap' });
  const r1 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Turn 1 done' });
  r1.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      stepIndex: 1,
      container: {
        cascadeId,
        steps: [{ stepIndex: 1, metadata: { createdAt: { seconds: '1700001005' } } }],
      },
    },
    return: null,
  };
  r1Wrap.appendChild(r1);

  const u2 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Turn 2 prompt' });
  const r2Wrap = makeNode('div', { id: 'turn2-streaming-wrap' });
  const r2 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Streaming...' });
  r2.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      stepIndex: 3,
      container: {
        cascadeId,
        steps: [{ stepIndex: 3, metadata: { createdAt: { seconds: '1700002005' } } }],
      },
    },
    return: null,
  };
  r2Wrap.appendChild(r2);

  for (const el of [u1, r1Wrap, u2, r2Wrap]) convView.appendChild(el);

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon' }));
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  // External code editor outside conversation-view
  const codeEditor = makeNode('div', { className: 'monaco-editor' });
  body.appendChild(codeEditor);

  // Trajectory: Turn 1 completed with generatorMetadata; Turn 2 is streaming with no generatorMetadata yet
  const traj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { query: 'Turn 1 prompt' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Turn 1 done' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, step: { case: 'userInput', value: { query: 'Turn 2 prompt' } } },
        { status: 2, metadata: { createdAt: { seconds: '1700002005' } }, step: { case: 'plannerResponse', value: { response: 'Streaming...' } } },
      ],
      generatorMetadata: [
        { stepIndices: [0, 1], metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '5000', cacheReadTokens: '10000', outputTokens: '300' } } } },
      ],
    },
  };

  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeId]: { stepCount: 4, status: 2, lastModifiedTime: { seconds: '1700002005' } } },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return traj; },
          async retrieveUserQuotaSummary() { return { groups: [] }; },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = { memoizedProps: { cascadeId }, return: rootFiber };

  const intervalDelays = [];
  let observerCb = null;
  let rafCalls = 0;

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => { rafCalls++; return rafCalls; },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: (_fn, ms) => { intervalDelays.push(ms); return intervalDelays.length; },
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    electronApi: {
      async getCascadeTrajectory() { return traj; },
      async getAllCascadeTrajectories() { return {}; },
    },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true, pollIntervalMs: 3200 }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    // Turn 1 badge MUST stay on Turn 1 and NOT jump onto streaming Turn 2 response
    const bar1 = r1Wrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar1, 'Expected #T1 badge to remain mounted on Turn 1');
    assert.ok(bar1.innerHTML.includes('#T1'));
    assert.equal(r2Wrap.querySelector('.ag-cs-turn-bar'), null, 'Streaming Turn 2 must not hijack #T1 badge');

    // Configured pollIntervalMs (3200ms) must NOT be clamped down to 1500ms
    assert.ok(intervalDelays.includes(3200), `Expected pollIntervalMs 3200 to be honored, got ${JSON.stringify(intervalDelays)}`);

    // characterData mutations outside conversation-view / agent-input-box must be ignored
    const rafBefore = rafCalls;
    observerCb([{ type: 'characterData', target: { nodeType: 3, parentElement: codeEditor } }]);
    assert.equal(rafCalls, rafBefore, 'External editor characterData must not trigger scheduleSync');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('virtualized 20-turn chat with thinking Turn 21 never leaks #T11 or #T20 onto thinking node across pre-poll, tool-thinking, and completion stages', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const cleaned = part.trim().replace(/^:scope\s*>\s*/, '');
        const tokens = cleaned.split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 600,
      offsetWidth: 600,
      clientHeight: 32,
      offsetHeight: 32,
      _text: opts.text || '',
      _html: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = String(v); },
      get innerHTML() { return this._html; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const i = ref ? children.indexOf(ref) : -1;
        if (i >= 0) children.splice(i, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); if (k === 'class') node.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 600, bottom: 32, width: 600, height: 32 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const ch of n.children) {
            const matched = parts.some((p) => {
              if (p.startsWith(':scope >')) return depth === 0 && matchesSel(ch, p);
              return matchesSel(ch, p);
            });
            if (matched) out.push(ch);
            walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const cascadeId = '66666666-6666-4666-8666-666666666666';
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });

  // Build 20 completed turns (#T1..#T20) in trajectory, but only mount #T12..#T20 in virtualized DOM
  const steps = [];
  const generatorMetadata = [];
  const domWraps = new Map();
  for (let t = 1; t <= 20; t++) {
    const uStepIdx = (t - 1) * 2;
    const rStepIdx = uStepIdx + 1;
    const tsBase = 1700000000 + t * 100;
    steps.push(
      { status: 3, metadata: { createdAt: { seconds: String(tsBase) } }, step: { case: 'userInput', value: { query: `Prompt ${t}` } } },
      { status: 3, metadata: { createdAt: { seconds: String(tsBase + 5) } }, step: { case: 'plannerResponse', value: { response: `Answer ${t}` } } }
    );
    generatorMetadata.push({
      stepIndices: [uStepIdx, rStepIdx],
      metadata: {
        value: {
          modelDisplayName: 'Gemini 3.8 Flash',
          usage: { inputTokens: String(1000 + t * 100), cacheReadTokens: String(100000 + t * 1000), outputTokens: String(90 + t) },
        },
      },
    });
    if (t >= 12) {
      const uNode = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: `Prompt ${t}` });
      const rWrap = makeNode('div', { id: `turn-${t}-wrap` });
      const rNode = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: `Answer ${t}` });
      rNode.__reactFiber$test = {
        memoizedProps: {
          cascadeId,
          stepIndex: rStepIdx,
          container: {
            cascadeId,
            steps: [{ stepIndex: rStepIdx, status: 3, metadata: { createdAt: { seconds: String(tsBase + 5) } } }],
          },
        },
        return: null,
      };
      rWrap.appendChild(rNode);
      convView.appendChild(uNode);
      convView.appendChild(rWrap);
      domWraps.set(t, rWrap);
    }
  }

  // Mount Turn 21 ("工作中") in the DOM right after #T20
  const u21 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: '那个后台是啥任务' });
  const r21Wrap = makeNode('div', { id: 'turn-21-thinking-wrap' });
  const r21 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: '工作中' });
  // Stage 1: pre-poll window where trajectory still only has #T1..#T20 (#T20.nextUserStepIdx === Infinity),
  // and Turn 21 DOM node has no Fiber step yet (or a new stepIndex > #T20.lastStepIdx)
  r21.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      stepIndex: 41,
      container: {
        cascadeId,
        steps: [{ stepIndex: 41, status: 1, metadata: { createdAt: { seconds: '1700002505' } } }],
      },
    },
    return: null,
  };
  r21Wrap.appendChild(r21);
  convView.appendChild(u21);
  convView.appendChild(r21Wrap);

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 3.8 Flash' }));
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const traj = { trajectory: { steps, generatorMetadata } };
  let sumStepCount = 40;
  let sumStatus = 2;

  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeId]: { stepCount: sumStepCount, status: sumStatus, lastModifiedTime: { seconds: '1700002505' } } },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return traj; },
          async retrieveUserQuotaSummary() { return { groups: [] }; },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = { memoizedProps: { cascadeId }, return: rootFiber };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  let pollFn = null;
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => {
      const id = setTimeout(() => fn(Date.now()), 5);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: (fn) => { pollFn = fn; return 1; },
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    electronApi: {
      async getCascadeTrajectory() { return traj; },
      async getAllCascadeTrajectories() { return {}; },
    },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    // Stage 1 (pre-poll cache window): #T12..#T20 stay on their own nodes, and Turn 21 ("工作中") has NO badge (neither #T11 nor #T20!)
    for (let t = 12; t <= 20; t++) {
      const bar = domWraps.get(t).querySelector('.ag-cs-turn-bar');
      assert.ok(bar && bar.innerHTML.includes(`#T${t}`), `Expected #T${t} on turn ${t} in Stage 1`);
    }
    assert.equal(r21Wrap.querySelector('.ag-cs-turn-bar'), null, 'Stage 1: thinking Turn 21 must not show #T11 or hijack #T20');

    // Stage 2: Trajectory poll delivers Turn 21 userInput + thinking step (and r21 lacks Fiber locator)
    r21.__reactFiber$test = null;
    steps.push(
      { status: 3, metadata: { createdAt: { seconds: '1700002500' } }, step: { case: 'userInput', value: { query: '那个后台是啥任务' } } },
      { status: 1, metadata: { createdAt: { seconds: '1700002505' } }, step: { case: 'plannerResponse', value: { thinking: 'Checking...', response: '' } } }
    );
    sumStepCount = 42;
    if (pollFn) pollFn();
    await new Promise((r) => setTimeout(r, 80));

    assert.ok(domWraps.get(20).querySelector('.ag-cs-turn-bar')?.innerHTML.includes('#T20'));
    assert.equal(r21Wrap.querySelector('.ag-cs-turn-bar'), null, 'Stage 2: unmatched thinking Turn 21 must never fallback to #T11');

    // Stage 3: Turn 21 completes a tool call (Call 1) and is now thinking on Call 2 (status: 1)
    steps[41].status = 3;
    steps.push(
      { status: 3, metadata: { createdAt: { seconds: '1700002506' } }, step: { case: 'viewFile', value: { content: 'task' } } },
      { status: 1, metadata: { createdAt: { seconds: '1700002508' } }, step: { case: 'plannerResponse', value: { thinking: 'Still thinking...', response: '' } } }
    );
    generatorMetadata.push({
      stepIndices: [40, 41],
      metadata: {
        value: {
          modelDisplayName: 'Gemini 3.8 Flash',
          usage: { inputTokens: '500', cacheReadTokens: '125000', outputTokens: '45' },
        },
      },
    });
    r21.__reactFiber$test = {
      memoizedProps: {
        cascadeId,
        stepIndex: 43,
        container: {
          cascadeId,
          steps: [
            { stepIndex: 41, status: 3 },
            { stepIndex: 42, status: 3 },
            { stepIndex: 43, status: 1 },
          ],
        },
      },
      return: null,
    };
    sumStepCount = 44;
    if (pollFn) pollFn();
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(r21Wrap.querySelector('.ag-cs-turn-bar'), null, 'Stage 3: multi-step Turn 21 still thinking on Call 2 must not show premature HUD');

    // Stage 4: Turn 21 completes Call 2 (status: 3) -> #T21 mounts cleanly!
    steps[43].status = 3;
    steps[43].step.value.response = '后台没有正在运行的任务。';
    generatorMetadata.push({
      stepIndices: [42, 43],
      metadata: {
        value: {
          modelDisplayName: 'Gemini 3.8 Flash',
          usage: { inputTokens: '800', cacheReadTokens: '125500', outputTokens: '120' },
        },
      },
    });
    r21.__reactFiber$test.memoizedProps.container.steps[2].status = 3;
    sumStepCount = 45;
    sumStatus = 1;
    if (pollFn) pollFn();
    await new Promise((r) => setTimeout(r, 80));

    const bar21 = r21Wrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar21, 'Stage 4: completed Turn 21 should mount #T21 badge');
    assert.ok(bar21.innerHTML.includes('#T21'), `Expected #T21 in bar21, got ${bar21.innerHTML}`);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

// Isolate the inspector clock and host RPCs so hot/idle cache boundaries and
// late responses are deterministic, without allocating a 5000-step payload.
const inspectorSource = readFileSync(new URL('../src/runtime/context-inspector.js', import.meta.url), 'utf8');
function inspectorFixture(summaries, read) {
  let now = 1800000000000, panelRunning = false;
  const runtime = {
    ensureHooks: () => ({ svc: {}, store: { getState: () => ({ cascadeTrajectorySummaries: summaries }) } }),
    findCascadeAgentStateProvider: () => null, cloudOnlyCascadeIds: new Set(), MAX_HOME_FULL_STEPS: 300,
    usageCore: {
      analyzeActiveConversation: (res) => ({ id: res.id, calls: 1, totalSteps: res.steps }),
      analyzeTrajectoryForUsage: (res) => ({ calls: 1, id: res.id }),
      attachSubagentSummaries: (parent, items) => { parent.children = items.map(c => c.analysis?.totalSteps); },
    },
    resolveTrajectoryPayload: async (id) => { await read(id); return { id, steps: summaries[id].stepCount }; },
    activeTrajCache: new Map(), subagentTrajCache: new Map(), usageRecords: new Map(),
    pruneMapCache() {}, getKnownMaxContextForCard: () => 0, scheduleSync() {}, setTimeout, clearTimeout,
    isCardStillInCascade: (card, id) => card.cascadeId === id,
  };
  const document = { hidden: false, querySelectorAll: (selector) =>
    panelRunning && selector.includes('running-items-panel') ? [{ className: 'grid-rows-[1fr]' }] : [] };
  const module = { exports: {} };
  vm.runInNewContext(inspectorSource, {
    module, document, structuredClone, Date: class extends Date { static now() { return now; } },
  });
  const inspector = module.exports(runtime);
  return { runtime, fetch: inspector.fetchActiveConvo, advance(ms) { now += ms; }, setPanel(v) { panelRunning = v; } };
}

test('hot giant parent analysis outlives child progress, start/stop and aggregate DOM signals, not parent updates or its absolute TTL', async () => {
  const summaries = { main: { stepCount: 5000, status: 1 } };
  const reads = [];
  const sim = inspectorFixture(summaries, (id) => reads.push(id));
  const noChildren = await sim.fetch('main');
  summaries.child = { stepCount: 1, status: 1, trajectoryMetadata: { parentConversationId: 'main' } };
  for (const running of [true, true, false]) {
    sim.advance(5000);
    summaries.main.hasRunningSubagents = running;
    summaries.child.status = running ? 2 : 1;
    summaries.child.stepCount++;
    sim.setPanel(running);
    const data = await sim.fetch('main');
    assert.equal(data.children[0], summaries.child.stepCount);
  }
  assert.equal(reads.filter(id => id === 'main').length, 1);
  assert.equal(noChildren.children, undefined, 'child attachment must not mutate the published pre-child analysis');
  sim.advance(105001);
  await sim.fetch('main');
  assert.equal(reads.filter(id => id === 'main').length, 2, 'child updates must not renew parent analysis');
  summaries.main.status = 2;
  await sim.fetch('main');
  assert.equal(reads.filter(id => id === 'main').length, 3, 'parent running start refreshes immediately');
  await sim.fetch('main', true);
  assert.equal(reads.filter(id => id === 'main').length, 4, 'explicit force bypasses reuse');
});

test('a superseded inspector skips queued and in-flight children without invalidating unchanged parent analysis', async () => {
  const summaries = { main: { stepCount: 5000, status: 2, hasRunningSubagents: true } };
  for (const id of ['a', 'b', 'c', 'd']) summaries[id] = { status: 2, stepCount: 1, trajectoryMetadata: { parentConversationId: 'main' } };
  const reads = [], blockers = [];
  let block = false;
  const sim = inspectorFixture(summaries, (id) => {
    reads.push(id);
    if (id !== 'main' && block) return new Promise(resolve => blockers.push(resolve));
  });
  const first = await sim.fetch('main');
  for (const id of ['a', 'b', 'c', 'd']) summaries[id].stepCount = 2;
  sim.advance(5000);
  block = true;
  const second = sim.fetch('main');
  await new Promise(setImmediate);
  assert.equal(blockers.length, 2);
  summaries.a.stepCount = 3;
  const replacement = sim.fetch('main');
  for (const resolve of blockers) resolve();
  await Promise.all([second, replacement]);
  assert.equal(sim.runtime.activeTrajCache.get('main').data, first);
  assert.equal(sim.runtime.subagentTrajCache.get('a').stepCount, 1);
  assert.deepEqual(reads, ['main', 'a', 'b', 'c', 'd', 'a', 'b']);
  block = false;
  assert.equal((await sim.fetch('main')).children[0], 3);
  assert.equal(reads.filter(id => id === 'main').length, 1);
});

test('destroy during parent RPC discards response before analysis, usage writes and final cache commit', async () => {
  let unblock;
  const sim = inspectorFixture({ main: { stepCount: 5000 } }, () => new Promise(resolve => { unblock = resolve; }));
  const pending = sim.fetch('main');
  sim.runtime.destroyed = true;
  unblock();
  assert.equal(await pending, null);
  assert.equal(sim.runtime.usageRecords.size, 0);
  assert.equal(sim.runtime.activeTrajCache.get('main').data, null);
});

test('navigation or destruction during child reads prevents queued RPCs, child cache writes and parent aggregate commit', async () => {
  for (const reason of ['navigated', 'destroyed']) {
    const summaries = { main: { stepCount: 5000 } }, blockers = [], reads = [];
    for (const id of ['a', 'b', 'c', 'd']) summaries[id] = { stepCount: 1, trajectoryMetadata: { parentConversationId: 'main' } };
    const sim = inspectorFixture(summaries, (id) => {
      reads.push(id);
      if (id !== 'main') return new Promise(resolve => blockers.push(resolve));
    });
    const card = { cascadeId: 'main' };
    const pending = sim.fetch('main', false, card);
    await new Promise(setImmediate);
    assert.equal(blockers.length, 2);
    if (reason === 'destroyed') sim.runtime.destroyed = true;
    else card.cascadeId = 'other';
    for (const resolve of blockers) resolve();
    await pending;
    assert.deepEqual(reads, ['main', 'a', 'b']);
    assert.equal(sim.runtime.subagentTrajCache.size, 0);
    assert.equal(sim.runtime.activeTrajCache.get('main').data, null);
  }
});

test('turn stats bar defines flex order 9999 and re-anchors to the end of host when trailing turn siblings mount later', async () => {
  const css = cdp.readCss();
  const turnBarBlock = /\.ag-cs-turn-bar\s*\{([^}]*)\}/.exec(css);
  assert.ok(turnBarBlock, 'Expected .ag-cs-turn-bar rule in assembled CSS');
  assert.match(turnBarBlock[1], /\border\s*:\s*9999\s*;/);

  const timers = new Set();
  const observers = [];
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const cleaned = part.trim().replace(/^:scope\s*>\s*/, '');
        const tokens = cleaned.split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      _text: opts.text || '',
      _html: '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get innerHTML() { return this._html; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) {
        if (c.parentElement && c.parentElement !== this) c.parentElement.removeChild(c);
        else {
          const i = children.indexOf(c);
          if (i >= 0) children.splice(i, 1);
        }
        c.parentElement = this;
        c.parentNode = this;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement && c.parentElement !== this) c.parentElement.removeChild(c);
        else {
          const i = children.indexOf(c);
          if (i >= 0) children.splice(i, 1);
        }
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      getContext() { return null; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
          c.parentNode = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); if (k === 'class') node.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 10, top: 100, right: 310, bottom: 130, width: 300, height: 30 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const ch of n.children) {
            const matched = parts.some((p) => {
              if (p.startsWith(':scope >')) return depth === 0 && matchesSel(ch, p);
              return matchesSel(ch, p);
            });
            if (matched) out.push(ch);
            walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const cascadeId = '66666666-6666-4666-8666-666666666666';
  const subCascadeId = '77777777-7777-4777-8777-777777777777';
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const host = makeNode('div', { className: 'flex flex-col gap-0.5 w-full scroll-mt-4', attrs: { 'data-turn-content': '1' } });
  const userMsg = makeNode('div', { attrs: { 'data-testid': 'user-message' }, text: 'Turn 1 prompt' });
  const agentResp = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Turn 1 done' });
  agentResp.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      stepIndex: 1,
      container: {
        cascadeId,
        steps: [{ stepIndex: 1, status: 3, metadata: { createdAt: { seconds: '1700001005' } } }],
      },
    },
    return: null,
  };
  // Nested descendant container with its own .ag-cs-turn-bar; host must never steal/hoist it
  const nestedWrap = makeNode('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
  const nestedHost = makeNode('div', { attrs: { 'data-turn-content': 'sub-1' } });
  const nestedResp = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Subagent done' });
  nestedResp.__reactFiber$test = {
    memoizedProps: {
      cascadeId: subCascadeId,
      stepIndex: 1,
      container: {
        cascadeId: subCascadeId,
        steps: [
          {
            stepIndex: 1,
            status: 3,
            metadata: { modelUsage: { inputTokens: '400', cacheReadTokens: '600', outputTokens: '50' } },
            step: { case: 'plannerResponse', value: { response: 'Subagent done' } },
          },
        ],
      },
    },
    return: null,
  };
  nestedHost.appendChild(nestedResp);
  nestedWrap.appendChild(nestedHost);

  host.appendChild(userMsg);
  host.appendChild(agentResp);
  host.appendChild(nestedWrap);
  convView.appendChild(host);

  const nodeLabels = new Map([
    [host, 'host'],
    [userMsg, 'userMsg'],
    [agentResp, 'agentResp'],
    [nestedWrap, 'nestedWrap'],
    [nestedHost, 'nestedHost'],
    [nestedResp, 'nestedResp'],
  ]);
  const labelNode = (n) => (n ? nodeLabels.get(n) || `${n.tagName.toLowerCase()}.${n.className || ''}` : 'null');
  const labelNodes = (nodes) => nodes.map(labelNode);

  let barAppendCount = 0;
  const origHostAppendChild = host.appendChild.bind(host);
  host.appendChild = (c) => {
    if (c?.classList?.contains('ag-cs-turn-bar')) barAppendCount += 1;
    return origHostAppendChild(c);
  };

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon' }));
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const traj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { query: 'Turn 1 prompt' } } },
        { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Turn 1 done' } } },
      ],
      generatorMetadata: [
        { stepIndices: [0, 1], metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '5000', cacheReadTokens: '10000', outputTokens: '300' } } } },
      ],
    },
  };

  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeId]: { stepCount: 2, status: 1, lastModifiedTime: { seconds: '1700001005' } } },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return traj; },
          async retrieveUserQuotaSummary() { return { groups: [] }; },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId },
    return: rootFiber,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'en-US' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class {
      constructor(cb) { this._cb = cb; this._subscriptions = []; observers.push(this); }
      observe(target, options = {}) { this._subscriptions.push({ target, options: { ...options } }); }
      disconnect() { this._subscriptions = []; }
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 8); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    electronApi: {
      async getCascadeTrajectory() { return traj; },
      async getAllCascadeTrajectories() { return {}; },
    },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const isNodeInSubtree = (root, target) => {
    let cur = target;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentElement;
    }
    return false;
  };
  const dispatchChildListMutation = (target, addedNodes = [], removedNodes = []) => {
    let notified = 0;
    for (const obs of observers) {
      const subscribed = obs._subscriptions.some(
        ({ target: obsTarget, options }) =>
          Boolean(options?.childList) &&
          (obsTarget === target || (Boolean(options?.subtree) && isNodeInSubtree(obsTarget, target)))
      );
      if (subscribed) {
        notified += 1;
        obs._cb([{ type: 'childList', target, addedNodes, removedNodes }]);
      }
    }
    return notified;
  };

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    const directHostBars = host.children.filter((c) => c.classList.contains('ag-cs-turn-bar'));
    assert.equal(directHostBars.length, 1, 'Expected host to mount its own direct #T1 bar');
    const bar = directHostBars[0];
    nodeLabels.set(bar, 'bar');
    const nestedHostBars = nestedHost.children.filter((c) => c.classList.contains('ag-cs-turn-bar'));
    assert.equal(nestedHostBars.length, 1, 'Expected nested descendant host to mount its own #T1 bar');
    const nestedBar = nestedHostBars[0];
    nodeLabels.set(nestedBar, 'nestedBar');
    assert.ok(bar !== nestedBar, 'Host bar and nested descendant bar must be distinct elements');
    assert.equal(labelNode(bar.parentElement), 'host');
    assert.equal(labelNode(nestedBar.parentElement), 'nestedHost');
    assert.equal(labelNode(nestedHost.lastElementChild), 'nestedBar');
    assert.ok(bar.innerHTML.includes('#T1'));
    assert.equal(labelNode(host.lastElementChild), 'bar');
    assert.equal(barAppendCount, 1);

    // Simulate React subsequently committing trailing native siblings after .ag-cs-turn-bar
    const taskRunningRow = makeNode('div', { text: '1 task running' });
    const fieldset = makeNode('fieldset', { className: 'min-w-0', text: '1m ago' });
    nodeLabels.set(taskRunningRow, 'taskRunningRow');
    nodeLabels.set(fieldset, 'fieldset');
    host.appendChild(taskRunningRow);
    host.appendChild(fieldset);
    assert.equal(labelNode(host.lastElementChild), 'fieldset');

    const notified = dispatchChildListMutation(host, [taskRunningRow, fieldset]);
    assert.ok(notified > 0, 'Expected childList MutationObserver subscription to receive host mutation');

    await new Promise((r) => setTimeout(r, 150));

    assert.deepEqual(labelNodes(host.children), ['userMsg', 'agentResp', 'nestedWrap', 'taskRunningRow', 'fieldset', 'bar']);
    assert.equal(labelNode(host.lastElementChild), 'bar');
    assert.equal(host.children.filter((c) => c.classList.contains('ag-cs-turn-bar')).length, 1);
    assert.equal(labelNode(nestedBar.parentElement), 'nestedHost');
    assert.equal(barAppendCount, 2);

    // Re-syncing again when bar is already the last child must cause 0 additional appendChild calls on bar
    const appendCountBeforeResync = barAppendCount;
    const timestampNote = makeNode('span', { text: 'just now' });
    fieldset.appendChild(timestampNote);
    dispatchChildListMutation(fieldset, [timestampNote]);
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true });

    await new Promise((r) => setTimeout(r, 150));

    assert.equal(
      barAppendCount,
      appendCountBeforeResync,
      'Re-syncing when bar is already last child must not re-append bar'
    );
    assert.deepEqual(labelNodes(host.children), ['userMsg', 'agentResp', 'nestedWrap', 'taskRunningRow', 'fieldset', 'bar']);
    assert.equal(labelNode(host.lastElementChild), 'bar');
    assert.equal(labelNode(nestedBar.parentElement), 'nestedHost');

    // If host loses its own direct bar while nestedHost already holds nestedBar,
    // re-mounting host's bar must create a fresh direct bar and NEVER steal/hoist nestedBar.
    bar.remove();
    assert.equal(host.children.filter((c) => c.classList.contains('ag-cs-turn-bar')).length, 0);
    assert.equal(labelNode(nestedBar.parentElement), 'nestedHost');
    dispatchChildListMutation(host, [], [bar]);
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, turnBadges: true });

    await new Promise((r) => setTimeout(r, 150));

    const remountedHostBars = host.children.filter((c) => c.classList.contains('ag-cs-turn-bar'));
    assert.equal(remountedHostBars.length, 1, 'Expected host to mount a fresh direct #T1 bar');
    const remountedBar = remountedHostBars[0];
    nodeLabels.set(remountedBar, 'remountedBar');
    assert.ok(remountedBar !== nestedBar, 'Host must not steal/hoist nested descendant .ag-cs-turn-bar');
    assert.equal(labelNode(remountedBar.parentElement), 'host');
    assert.equal(labelNode(host.lastElementChild), 'remountedBar');
    assert.equal(labelNode(nestedBar.parentElement), 'nestedHost', 'Nested .ag-cs-turn-bar must stay in its own container');
    assert.equal(labelNode(nestedHost.lastElementChild), 'nestedBar');
    assert.deepEqual(labelNodes(host.children), ['userMsg', 'agentResp', 'nestedWrap', 'taskRunningRow', 'fieldset', 'remountedBar']);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(host.querySelectorAll('.ag-cs-turn-bar').length, 0);
    assert.deepEqual(labelNodes(host.children), ['userMsg', 'agentResp', 'nestedWrap', 'taskRunningRow', 'fieldset']);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('syncTurnBadges suppresses #T badge locally when agent-response has shimmer or agent-loading without affecting completed turns', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const cleaned = part.trim().replace(/^:scope\s*>\s*/, '');
        const tokens = cleaned.split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      _text: opts.text || '',
      _html: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = String(v); children.length = 0; },
      get innerHTML() { return this._html; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) children.splice(i, 1);
        c.parentElement = null;
        c.parentNode = null;
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); if (k === 'class') node.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 10, top: 100, right: 310, bottom: 130, width: 300, height: 30 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const ch of n.children) {
            const matched = parts.some((p) => (p.startsWith(':scope >') ? depth === 0 && matchesSel(ch, p) : matchesSel(ch, p)));
            if (matched) out.push(ch);
            walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  try {
    const html = makeNode('html');
    const head = makeNode('head');
    const body = makeNode('body', { className: 'theme-dark' });
    html.appendChild(head);
    html.appendChild(body);

    const cascadeId = '77777777-7777-4777-8777-777777777777';
    const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });

    const u1 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Turn 1' });
    const h1 = makeNode('div', { attrs: { 'data-turn-content': '1' } });
    const r1 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Done 1' });
    // Hidden shimmer + shimmer & agent-loading inside prose/code + escaped HTML on completed Turn 1 must NOT suppress #T1 (P2-05)
    const r1HiddenShimmer = makeNode('span', { className: 'animate-shimmer-text hidden', text: 'Hidden' });
    const r1Prose = makeNode('div', { attrs: { 'data-testid': 'planner-response-text' } });
    r1Prose.appendChild(makeNode('span', { className: 'animate-shimmer-text', text: 'Prose mention' }));
    const r1ProseLoadingWrap = makeNode('div', { className: 'prose' });
    r1ProseLoadingWrap.appendChild(makeNode('span', { attrs: { 'data-testid': 'agent-loading' }, text: '' }));
    r1ProseLoadingWrap.appendChild(makeNode('code', { text: '<span data-testid="agent-loading">escaped</span>' }));
    r1.appendChild(r1HiddenShimmer);
    r1.appendChild(r1Prose);
    r1.appendChild(r1ProseLoadingWrap);
    r1.__reactFiber$test = {
      memoizedProps: {
        cascadeId,
        container: { cascadeId, steps: [{ stepIndex: 1, status: 3, step: { case: 'plannerResponse', value: { response: 'Done 1' } } }] },
      },
    };
    h1.appendChild(r1);

    const u2 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Turn 2' });
    const h2 = makeNode('div', { attrs: { 'data-turn-content': '2' } });
    const r2 = makeNode('div', { attrs: { 'data-testid': 'agent-response' } });
    const r2Shimmer = makeNode('span', { className: 'animate-shimmer-text', text: 'Running command...' });
    r2.appendChild(r2Shimmer);
    // Simulate mid-turn gap where Fiber steps momentarily all have status:3
    r2.__reactFiber$test = {
      memoizedProps: {
        cascadeId,
        container: { cascadeId, steps: [{ stepIndex: 3, status: 3, step: { case: 'plannerResponse', value: { response: 'Working...' } } }] },
      },
    };
    h2.appendChild(r2);

    convView.appendChild(u1);
    convView.appendChild(h1);
    convView.appendChild(u2);
    convView.appendChild(h2);
    body.appendChild(convView);

    const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box', 'data-cascade-id': cascadeId } });
    const card = makeNode('div', { className: 'surface-composer-card' });
    const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
    const footer = makeNode('div', { className: 'agy-composer-footer' });
    footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Neon' }));
    card.appendChild(editorEl);
    card.appendChild(footer);
    inputBox.appendChild(card);
    convView.appendChild(inputBox);

    const store = {
      getState: () => ({
        trajectorySummaries: { summaries: { [cascadeId]: { status: 1, stepCount: 4, lastModifiedTime: { seconds: '1700001010' } } } },
        cascadeTrajectorySummaries: {},
      }),
      subscribe: () => () => {},
    };
    const traj = {
      trajectory: {
        cascadeId,
        steps: [
          { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { items: [{ text: 'Turn 1' }] } } },
          { status: 3, metadata: { createdAt: { seconds: '1700001002' } }, step: { case: 'plannerResponse', value: { response: 'Done 1' } } },
          { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'userInput', value: { items: [{ text: 'Turn 2' }] } } },
          { status: 3, metadata: { createdAt: { seconds: '1700001010' } }, step: { case: 'plannerResponse', value: { response: 'Working...' } } },
        ],
        generatorMetadata: [
          { stepIndices: [1], metadata: { value: { modelDisplayName: 'Neon', usage: { inputTokens: '1000', outputTokens: '100', cacheReadTokens: '0' } } } },
          { stepIndices: [3], metadata: { value: { modelDisplayName: 'Neon', usage: { inputTokens: '2000', outputTokens: '120', cacheReadTokens: '0' } } } },
        ],
      },
    };
    const rootFiber = {
      memoizedProps: { store },
      dependencies: {
        firstContext: {
          memoizedValue: {
            async getCascadeTrajectory() { return traj; },
            async retrieveUserQuotaSummary() { return { groups: [] }; },
          },
        },
      },
      return: null,
    };
    inputBox.__reactFiber$test = {
      memoizedProps: { cascadeId },
      return: rootFiber,
    };

    const sandbox = {
      window: null,
      globalThis: null,
      document: {
        documentElement: html,
        head,
        body,
        hidden: false,
        readyState: 'complete',
        createElement: (t) => makeNode(t),
        createElementNS: (_ns, t) => makeNode(t),
        getElementById: (id) => html.querySelector(`[id="${id}"]`),
        querySelector: (s) => html.querySelector(s),
        querySelectorAll: (s) => html.querySelectorAll(s),
        addEventListener() {},
        removeEventListener() {},
        createTreeWalker: () => ({ nextNode: () => null }),
      },
      location: { href: `http://127.0.0.1:6776/c/${cascadeId}`, pathname: `/c/${cascadeId}`, protocol: 'http:', hostname: '127.0.0.1' },
      navigator: { language: 'en-US', userAgent: 'Chrome' },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
      CSS: { supports: () => true },
      performance: { now: () => Date.now() },
      getComputedStyle: () => ({ backgroundColor: 'rgb(20,20,20)', color: 'rgb(240,240,240)' }),
      requestAnimationFrame: (fn) => { const id = setTimeout(() => { timers.delete(id); fn(Date.now()); }, 0); timers.add(id); return id; },
      cancelAnimationFrame: (id) => { clearTimeout(id); timers.delete(id); },
      setTimeout: (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, Math.min(ms || 0, 25)); timers.add(id); return id; },
      clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
      setInterval: () => 0,
      clearInterval: () => {},
      console, Math, Date, Set, Map, WeakMap, WeakSet, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Promise,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      usageStatsEnabled: true,
      turnBadges: true,
      workingDots: false,
      mascot: 'off',
      homeLayout: 'off',
      quotaAutoRetry: false,
    }), sandbox);
    await new Promise((r) => setTimeout(r, 90));

    // Phase 1: Turn 2 has local .animate-shimmer-text -> #T1 mounted, #T2 suppressed!
    assert.equal(h1.querySelectorAll('.ag-cs-turn-bar').length, 1, 'Completed Turn 1 keeps #T1 badge');
    assert.equal(h2.querySelectorAll('.ag-cs-turn-bar').length, 0, 'Turn 2 with local shimmer must not flash #T2 badge');

    // Phase 2: Replace shimmer with [data-testid="agent-loading"] -> #T2 stays suppressed!
    r2Shimmer.remove();
    const r2Loading = makeNode('div', { attrs: { 'data-testid': 'agent-loading' }, text: 'Thinking...' });
    r2.appendChild(r2Loading);
    sandbox.window.__agClaudeStudio.refreshConfig({ turnBadges: true });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(h1.querySelectorAll('.ag-cs-turn-bar').length, 1);
    assert.equal(h2.querySelectorAll('.ag-cs-turn-bar').length, 0, 'Turn 2 with local agent-loading must not flash #T2 badge');

    // Phase 3: Remove loading indicator -> #T2 mounts cleanly!
    r2Loading.remove();
    sandbox.window.__agClaudeStudio.refreshConfig({ turnBadges: true });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(h1.querySelectorAll('.ag-cs-turn-bar').length, 1);
    assert.equal(h2.querySelectorAll('.ag-cs-turn-bar').length, 1, 'Completed Turn 2 mounts #T2 once local loading clears');
    assert.ok(h2.querySelector('.ag-cs-turn-bar').innerHTML.includes('#T2'));

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
