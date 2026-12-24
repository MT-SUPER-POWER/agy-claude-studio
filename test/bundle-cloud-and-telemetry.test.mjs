import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import i18nLocales from '../src/i18n-locales.js';
import { matchesElement } from './helpers/mock-dom.mjs';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

test('remote (cloud) conversation populates Token HUD, top bar, turn badges, and popover via live agentStateProvider when getCascadeTrajectory is unimplemented', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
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
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get innerHTML() {
        return this._html || children.map(c => `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('') || this._text;
      },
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
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener() {},
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 100, top: 400, right: 620, bottom: 432, width: 520, height: 32 }),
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

  const cascadeId = '9108d632-06be-4d5d-8338-3e81f464fbfd';
  const prefixedCascadeId = `v1/default/jetski_remote_agents_3p/${cascadeId}`;
  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const u1 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Issue #4' });
  const r1Wrap = makeNode('div', { id: 'remote-turn1' });
  const r1 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Analysis' });
  r1.__reactFiber$test = {
    memoizedProps: {
      cascadeId: prefixedCascadeId,
      stepIndex: 2,
      container: { cascadeId: prefixedCascadeId, steps: [{ stepIndex: 2 }] },
    },
    return: null,
  };
  r1Wrap.appendChild(r1);
  const u2 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Reply plan A' });
  const r2Wrap = makeNode('div', { id: 'remote-turn2' });
  const r2 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Replied' });
  r2.__reactFiber$test = {
    memoizedProps: {
      cascadeId: prefixedCascadeId,
      stepIndex: 4,
      container: { cascadeId: prefixedCascadeId, steps: [{ stepIndex: 4 }] },
    },
    return: null,
  };
  r2Wrap.appendChild(r2);
  for (const el of [u1, r1Wrap, u2, r2Wrap]) convView.appendChild(el);

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Hydrogen High' }));
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  // Live agentStateProvider starts empty (connecting), then streams cloud steps!
  let liveAgentState = {
    conversationId: cascadeId,
    status: 2,
    fullyIdle: false,
    trajectorySlice: {
      conversationId: cascadeId,
      totalStepsLength: 0,
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [],
      generatorMetadatasInSlice: [],
    },
  };
  const providerListeners = new Set();
  let disposedListenerCount = 0;
  const liveProvider = {
    getState: () => liveAgentState,
    onDidChange: (cb) => {
      providerListeners.add(cb);
      return {
        dispose: () => {
          providerListeners.delete(cb);
          disposedListenerCount++;
        },
      };
    },
  };

  let getCascadeCalls = 0;
  let quotaCalls = 0;
  const nowMs = Date.now();
  const rootStore = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId } },
      trajectorySummaries: {
        summaries: {
          [cascadeId]: {
            cloud: true,
            stepCount: 0,
            status: 1,
            lastModifiedTime: { seconds: '1795181631' },
          },
        },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: nowMs - 2000,
            data: {
              groups: [{ name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 72 }] }],
              isInitialized: true,
            },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };

  const trajCtx = {
    peek: (id) => (id === cascadeId ? liveProvider : undefined),
    getAgentStates: () => new Map([[cascadeId, { provider: liveProvider }]]),
    subscribe: (id) => (id === cascadeId ? { agentStateProvider: liveProvider, unsubscribe: () => {} } : undefined),
  };

  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            getCascadeCalls++;
            throw new Error('ConnectError: [unimplemented] unimplemented: cloudproxy: GetConversation: unimplemented');
          },
          async retrieveUserQuotaSummary() {
            quotaCalls++;
            return {
              groups: [{ name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 72 }] }],
            };
          },
        },
        next: {
          memoizedValue: trajCtx,
          next: null,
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
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        usageStatsEnabled: true,
        ringMode: 'quota',
        hudTopBar: true,
        hudBottomBar: true,
        hudPolish: false,
        turnBadges: true,
      }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 60));

    // Must not call unimplemented getCascadeTrajectory for cloud: true summary
    assert.equal(getCascadeCalls, 0);
    assert.equal(quotaCalls, 0, 'Passive host modelQuotaApi cache must render 72% with zero auto quota RPCs');
    assert.equal(providerListeners.size, 1, 'Expected live subscription to cloud agentStateProvider.onDidChange');

    // Now cloud stream delivers steps with step-level modelUsage & empty generatorMetadata stubs
    liveAgentState = {
      conversationId: cascadeId,
      status: 1,
      fullyIdle: true,
      trajectorySlice: {
        conversationId: cascadeId,
        totalStepsLength: 5,
        stepsSlice: { startIndex: 0 },
        stepsInSlice: [
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795180381' }, sourceTrajectoryStepInfo: { stepIndex: 0 } },
            step: { case: 'userInput', value: { query: '', userResponse: '看看 issue #4' } },
          },
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795180385' }, sourceTrajectoryStepInfo: { stepIndex: 1 } },
            step: { case: 'viewFile', value: { absolutePathUri: 'file:///home/antigravity/repo/inject.js', lineRangeBytes: 9000 } },
          },
          {
            status: 3,
            metadata: {
              createdAt: { seconds: '1795180390' },
              viewableAt: { seconds: '1795180393' },
              finishedGeneratingAt: { seconds: '1795180398' },
              modelUsage: { inputTokens: '16000', cacheReadTokens: '30000', outputTokens: '1000', thinkingOutputTokens: '400', responseOutputTokens: '600' },
              modelInfo: { displayName: 'Gemini 4 Neon (High)', modelName: 'gemini-4-neon-high', maxTokens: 1048576 },
              sourceTrajectoryStepInfo: { stepIndex: 2 },
            },
            step: { case: 'plannerResponse', value: { response: '分析完成' } },
          },
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795181503' }, sourceTrajectoryStepInfo: { stepIndex: 3 } },
            step: { case: 'userInput', value: { query: '', userResponse: '按方案 A 回复' } },
          },
          {
            status: 3,
            metadata: {
              createdAt: { seconds: '1795181510' },
              viewableAt: { seconds: '1795181513' },
              finishedGeneratingAt: { seconds: '1795181515' },
              modelUsage: { inputTokens: '4000', cacheReadTokens: '50000', outputTokens: '400', thinkingOutputTokens: '100', responseOutputTokens: '300' },
              modelInfo: { displayName: 'Gemini 4 Hydrogen (High)', modelName: 'gemini-4-hydrogen-high', maxTokens: 1048576 },
              sourceTrajectoryStepInfo: { stepIndex: 4 },
            },
            step: { case: 'plannerResponse', value: { response: '已回复' } },
          },
        ],
        generatorMetadatasInSlice: [0, 1, 2, 3, 4].map((i) => ({
          stepIndices: [i],
          metadata: {},
          plannerConfig: { modelName: 'Gemini 4 Hydrogen (High)' },
        })),
      },
    };
    for (const cb of [...providerListeners]) cb(liveAgentState);
    await new Promise((r) => setTimeout(r, 260));

    const statsBtn = footer.querySelector('.ag-cs-inline-stats');
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    const botBar = card.querySelector('.ag-cs-hud-bottom-bar');
    assert.ok(statsBtn && ringBtn && topBar && botBar);

    // Inline stats reflects real remote calls, steps, speed, total tokens & cache hit
    assert.match(statsBtn.textContent, /^2 轮 5 步 · 200 tok\/s · 101\.4k tok · 80% 缓存$/);
    // Ring stays in quota mode (72%) while Top HUD bar consistently shows context % & 1.05M window!
    assert.equal(ringBtn.querySelector('span')?.textContent, '72%');
    assert.ok(topBar.innerHTML.includes('剩余 95%'), `Expected top bar context remaining 95%, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('/ 1.05M'), `Expected top bar 1.05M window, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('已用 54.3K'), `Expected top bar used 54.3K, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('缓存 80%'), `Expected top bar cache 80%, got ${topBar.innerHTML}`);

    // Per-turn badges mount on BOTH turns even with prefixed v1/default/jetski_remote_agents_3p/ Fiber cascadeId!
    const bar1 = r1Wrap.querySelector('.ag-cs-turn-bar');
    const bar2 = r2Wrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar1 && bar1.innerHTML.includes('#T1'), 'Expected #T1 badge in remote conversation');
    assert.ok(bar2 && bar2.innerHTML.includes('#T2'), 'Expected #T2 badge in remote conversation');

    // Clicking stats opens popover with full remote telemetry
    statsBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.ok(pop.innerHTML.includes('1.05M'));
    assert.ok(pop.innerHTML.includes('Gemini 4 Hydrogen (High)'));

    assert.equal(getCascadeCalls, 0);
    assert.equal(quotaCalls, 0, 'Passive host modelQuotaApi cache must render 72% with zero auto quota RPCs');

    // Teardown must dispose agentStateProvider listener cleanly
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(providerListeners.size, 0);
    assert.ok(disposedListenerCount >= 1);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('fallback to createAgentStateProviderForConvo when getCascadeTrajectory throws cloudproxy unimplemented without cloud summary flag', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSimple = (n, sel) => {
      if (!n || n.nodeType !== 1) return false;
      let rest = sel.trim();
      const tm = /^[a-zA-Z0-9_-]+/.exec(rest);
      if (tm) {
        if (n.tagName !== tm[0].toUpperCase()) return false;
        rest = rest.slice(tm[0].length);
      }
      while (rest) {
        if (rest[0] === '.') {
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
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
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
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || '',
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
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) { c.parentElement = this; c.parentNode = this; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, c); else children.push(c); return c; },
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
      setAttribute(k, v) { attrs.set(k, String(v)); },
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
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (matchesSel(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
    };
  };

  const cascadeId = '87822bdb-220b-46cb-b17e-eb9cbad81014';
  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeNode('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon High' }));
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let getCascadeAttempts = 0;
  let tempProviderDisposed = 0;
  const rootStore = {
    getState: () => ({ trajectorySummaries: { summaries: {} } }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            getCascadeAttempts++;
            throw new Error('ConnectError: [unimplemented] unimplemented: cloudproxy: GetConversation: unimplemented');
          },
          createAgentStateProviderForConvo(id) {
            let st = { conversationId: id, status: 2, trajectorySlice: { stepsInSlice: [] } };
            const listeners = new Set();
            const t = setTimeout(() => {
              st = {
                conversationId: id,
                status: 1,
                fullyIdle: true,
                trajectorySlice: {
                  conversationId: id,
                  totalStepsLength: 2,
                  stepsSlice: { startIndex: 0 },
                  stepsInSlice: [
                    { status: 3, metadata: { createdAt: { seconds: '1795189880' } }, step: { case: 'userInput', value: { userResponse: '环境信息' } } },
                    {
                      status: 3,
                      metadata: {
                        createdAt: { seconds: '1795189882' },
                        viewableAt: { seconds: '1795189884' },
                        finishedGeneratingAt: { seconds: '1795189886' },
                        modelUsage: { inputTokens: '12000', cacheReadTokens: '18000', outputTokens: '300', thinkingOutputTokens: '100', responseOutputTokens: '200' },
                        modelInfo: { displayName: 'Gemini 4 Neon (High)', maxTokens: 1048576 },
                      },
                      step: { case: 'plannerResponse', value: { response: 'Linux x86_64' } },
                    },
                  ],
                  generatorMetadatasInSlice: [{ stepIndices: [1], metadata: {} }],
                },
              };
              for (const cb of [...listeners]) cb(st);
            }, 25);
            timers.add(t);
            return {
              getState: () => st,
              onDidChange: (cb) => {
                listeners.add(cb);
                return { dispose: () => listeners.delete(cb) };
              },
              dispose: () => { tempProviderDisposed++; listeners.clear(); },
            };
          },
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
    getElementById: () => null,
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
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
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
    const res = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context', hudPolish: false }), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(getCascadeAttempts, 1, 'Should attempt getCascadeTrajectory once then remember cloud-only failure');
    assert.ok(tempProviderDisposed >= 1, 'Temporary agentStateProvider must be disposed after snapshot');
    assert.match(footer.querySelector('.ag-cs-inline-stats')?.textContent || '', /^1 轮 2 步 · 150 tok\/s · 30\.3k tok · 60% 缓存$/);
    assert.equal(footer.querySelector('.ag-cs-context-ring span')?.textContent, '97%');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('hudBottomBar reads passive host quota cache in context mode without auto RPC, low-context triggers /compact warning on target composer, copy reports telemetry, and 3-way loadSettings preserves local edits', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 420,
      offsetWidth: 420,
      clientHeight: 32,
      offsetHeight: 32,
      _text: opts.text || '',
      _html: '',
      _props: {},
      style: {
        setProperty(k, v) { el._props[k] = String(v); },
        getPropertyValue(k) { return el._props[k] || ''; },
        removeProperty(k) { delete el._props[k]; },
      },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mBtn = /data-hud-compact-btn="1"/.test(this._html);
        if (mBtn) {
          this.appendChild(makeEl('button', { className: 'ag-cs-hud-compact-btn', attrs: { 'data-hud-compact-btn': '1' }, text: '/compact' }));
        }
        const acts = Array.from(this._html.matchAll(/data-ctx-act="([^"]+)"/g));
        for (const m of acts) {
          this.appendChild(makeEl('button', { className: 'ag-cs-ctx-act-btn', attrs: { 'data-ctx-act': m[1] } }));
        }
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeEl('span', { text: mSpan[1] }));
      },
      get innerHTML() { return this._html; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(ch) { ch.parentElement = ch.parentNode = el; children.push(ch); return ch; },
      insertBefore(ch, ref) { ch.parentElement = ch.parentNode = el; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, ch); else children.push(ch); return ch; },
      removeChild(ch) { const i = children.indexOf(ch); if (i >= 0) children.splice(i, 1); ch.parentElement = ch.parentNode = null; return ch; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') el.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const arr = listeners.get(ev); if (arr) { const i = arr.indexOf(cb); if (i >= 0) arr.splice(i, 1); } },
      dispatch(ev, payload = {}) { for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...payload }); },
      focus() {},
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      getBoundingClientRect: () => ({ left: 10, top: 320, right: 430, bottom: 352, width: 420, height: 32 }),
      closest(sel) { let c = el; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matchesSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  // Two composer boxes: an unrelated earlier box (hidden/other) and our active card's box!
  const otherBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const otherEd = makeEl('div', { attrs: { contenteditable: 'true' }, text: 'untouched other composer' });
  otherBox.appendChild(otherEd);
  body.appendChild(otherBox);

  const cascadeId = 'low-ctx-convo-1';
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const activeBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const activeEd = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(activeEd);
  card.appendChild(footer);
  activeBox.appendChild(card);
  convView.appendChild(activeBox);
  body.appendChild(convView);

  let quotaCalls = 0;
  let copiedText = '';
  const fakeTraj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:00Z' }, step: { case: 'userInput', value: { query: 'Trim context window' } } },
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:05Z' }, step: { case: 'plannerResponse', value: { response: 'Working...' } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [1],
          metadata: {
            value: {
              modelDisplayName: 'Claude Sonnet 4.5',
              usage: { inputTokens: '12000', cacheReadTokens: '160000', outputTokens: '4000', model: 1001 },
              chatStartMetadata: {
                contextWindowMetadata: { maxContextTokens: 200000, estimatedTokensUsed: 176000 }, // 12% free (<= 20%)
              },
            },
          },
        },
      ],
    },
  };
  const fakeRootStore = {
    getState: () => ({
      trajectorySummaries: { [cascadeId]: { summary: { stepCount: 2, status: 1 } } },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: Date.now() - 2000,
            data: {
              groups: [
                {
                  displayName: 'Claude Sonnet',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      remaining: { case: 'remainingFraction', value: 0.65 },
                      resetTime: new Date(Date.now() + 3600000).toISOString(),
                    },
                  ],
                },
              ],
              isInitialized: true,
            },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const fakeSvc = {
    async getCascadeTrajectory() { return fakeTraj; },
    async retrieveUserQuotaSummary() {
      quotaCalls++;
      return {
        groups: [
          {
            displayName: 'Claude Sonnet',
            buckets: [
              {
                bucketId: 'b5h',
                window: '5h',
                remaining: { case: 'remainingFraction', value: 0.65 },
                resetTime: new Date(Date.now() + 3600000).toISOString(),
              },
            ],
          },
        ],
      };
    },
  };
  activeBox.__reactFiber$test = {
    memoizedProps: { cascadeId, store: fakeRootStore, getCascadeTrajectory: fakeSvc.getCascadeTrajectory },
    dependencies: { firstContext: { memoizedValue: fakeSvc, next: null } },
    return: null,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  const storage = { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } };
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN', clipboard: { writeText: async (t) => { copiedText = t; } } },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: storage,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    InputEvent: class { constructor(t, o) { this.type = t; Object.assign(this, o); } },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context', hudBottomBar: true, hudTopBar: true }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 120));

    // 1. hudBottomBar must read passive host modelQuotaApi cache without auto quota RPC
    assert.equal(quotaCalls, 0, 'Expected hudBottomBar to read passive host cache with zero auto quota RPCs');
    const botBar = card.querySelector('.ag-cs-hud-bottom-bar');
    assert.ok(botBar && botBar.innerHTML.includes('65%'), `Expected bottom HUD bar to render 65% quota, got ${botBar?.innerHTML}`);

    // 2. Low context (12% remaining <= 20%) flags context ring, top bar & /compact button
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    assert.ok(ringBtn);
    assert.equal(ringBtn?.getAttribute('data-ctx-low'), 'warn');
    assert.equal(topBar?.getAttribute('data-ctx-low'), 'warn');

    // 3. Clicking context ring opens breakdown popover with low-ctx banner & working Copy button
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.ok(pop.innerHTML.includes('ag-cs-ctx-warn-banner'));
    assert.ok(!pop.innerHTML.includes('ag-cs-ctx-cost'));

    assert.equal(pop.querySelector('button[data-ctx-act="export"]'), null);
    const copyBtn = pop.querySelector('button[data-ctx-act="copy"]');
    copyBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(copiedText, /会话累计/);
    assert.doesNotMatch(copiedText, /参考 API|费用/);

    // 4. Scoped /compact pill (decoupled from hudTopBar) fills activeEd ONLY and leaves otherEd untouched
    assert.equal(topBar.querySelector('[data-hud-compact-btn="1"]'), null);
    const compactBtn = footer.querySelector('[data-compact-pill="1"]');
    assert.ok(compactBtn);
    assert.equal(compactBtn.getAttribute('data-ctx-low'), 'warn');
    compactBtn.dispatch('click');
    assert.equal(activeEd.textContent, '/compact');
    assert.equal(otherEd.textContent, 'untouched other composer');

    // 5. 3-way loadSettings merge keeps local UI preference (hudRimProgress=true) when external config changes only palette
    const savedMap = JSON.parse(storage.getItem('agClaudeStyle.settings.v1') || '{}');
    savedMap.hudRimProgress = true;
    storage.setItem('agClaudeStyle.settings.v1', JSON.stringify(savedMap));
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      ringMode: 'context',
      hudBottomBar: true,
      hudTopBar: true,
      palette: 'claude',
    });
    const stAfter = sandbox.window.__agClaudeStudio.getState();
    assert.equal(stAfter.cfg.palette, 'claude');
    assert.equal(stAfter.cfg.hudRimProgress, true);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('stale async fetchActiveConvo response is discarded when reused composer card navigates to home or empty cascadeId', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const matchesSimple = (n, simple) => {
      if (!n || n.nodeType !== 1) return false;
      let rest = simple.trim();
      const attrMatches = [...rest.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
      for (const m of attrMatches) {
        const [, k, v] = m;
        if (v === undefined) {
          if (!n.hasAttribute(k)) return false;
        } else if (n.getAttribute(k) !== v) return false;
      }
      rest = rest.replace(/\[[^\]]+\]/g, '');
      const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
      for (const m of clsMatches) if (!n.classList.contains(m[1])) return false;
      rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '');
      const idMatch = rest.match(/#([a-zA-Z0-9_\\.-]+)/);
      if (idMatch && n.id !== idMatch[1].replace(/\\/g, '')) return false;
      rest = rest.replace(/#[a-zA-Z0-9_\\.-]+/g, '');
      if (rest && n.tagName !== rest.toUpperCase()) return false;
      return true;
    };
    const matchesChain = (n, sel) =>
      sel.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchesSimple(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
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
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = String(v); },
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
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      getBoundingClientRect() { return { left: 0, top: 0, right: 400, bottom: 40, width: 400, height: 40 }; },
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

  const cascadeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeA } });
  const inputBox = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editorEl = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let resolveFetchA = null;
  const deferredTrajA = new Promise((resolve) => { resolveFetchA = resolve; });
  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeA]: { stepCount: 2, lastModifiedTime: '2026-11-26T10:00:00Z' } },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          getCascadeTrajectory: () => deferredTrajA,
          retrieveUserQuotaSummary: async () => ({ groups: [] }),
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId: cascadeA },
    return: rootFiber,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: (id) => html.querySelector(`#${id}`),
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
    location: { pathname: `/conversation/${cascadeA}` },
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
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');
    assert.equal(typeof resolveFetchA, 'function', 'in-flight trajectory request started for cascadeA');

    // Simulate switching to a transient empty-cascadeId state / home view while reusing the exact same card node
    convView.removeAttribute('data-cascade-id');
    inputBox.__reactFiber$test.memoizedProps.cascadeId = '';
    sandbox.location.pathname = '/';
    const homeWrap = makeEl('div', { className: 'agy-home' });
    convView.removeChild(inputBox);
    body.removeChild(convView);
    homeWrap.appendChild(inputBox);
    body.appendChild(homeWrap);

    // Trigger sync on Home so card resets to empty home data before stale cascadeA resolves
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(card._agCsLastData.calls, 0);

    // Now the stale cascadeA trajectory resolves late — must be discarded, never overwriting the Home card
    resolveFetchA({
      trajectory: {
        steps: [
          { status: 3, step: { case: 'userInput', value: { query: 'Old convo' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Old reply' } } },
        ],
        generatorMetadata: [
          {
            stepIndices: [0, 1],
            metadata: {
              value: {
                modelDisplayName: 'Gemini 4 Neon',
                usage: { inputTokens: '40000', cacheReadTokens: '10000', outputTokens: '2500' },
                chatStartMetadata: {
                  contextWindowMetadata: { estimatedTokensUsed: 50000, maxContextTokens: 256000 },
                },
              },
            },
          },
        ],
      },
    });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(card._agCsLastData.calls, 0, 'stale cascadeA response must not overwrite reused card on Home');
    const statsBtn = footer.querySelector('.ag-cs-inline-stats');
    assert.ok(statsBtn && !statsBtn.textContent.includes('52.5K'), 'footer stats must not display stale cascadeA tokens');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

// Isolated renderer factory tests: real runtime parts, deterministic host/service doubles.
const rollupKey = 'agClaudeStyle.trajRollup.v1';

function rendererHarness({ svc, summaries = {}, states = {}, usage = {}, home = null, dom, storage, win = null, cfg = {} }) {
  let now = Date.UTC(2026, 11, 6, 12, 30);
  const store = { getState: () => ({ trajectorySummaries: { summaries } }) };
  const ctx = { peek: (id) => states[id] && { getState: () => states[id] }, getAgentStates: () => new Map() };
  const anchor = { __reactFiber$test: { memoizedProps: { store },
    dependencies: { firstContext: { memoizedValue: svc, next: { memoizedValue: ctx } } } } };
  const document = dom || { hidden: false, querySelector: (sel) => sel === '.agy-home' ? home : null };
  const origQsa = typeof document.querySelectorAll === 'function' ? document.querySelectorAll.bind(document) : null;
  document.querySelectorAll = (sel) => sel.includes(',') ? [anchor] : (origQsa ? origQsa(sel) : []);
  const sandbox = { document, structuredClone, localStorage: storage || { getItem() {}, setItem() {} },
    ...(win ? { window: win } : {}),
    Date: class extends Date { static now() { return now; } } };
  const runtime = {
    cfg: { homeLayout: 'studio', ...cfg }, setTimeout, clearTimeout, snapshotWaiters: new Set(), scheduleSync() {},
    activeTrajCache: new Map(), subagentTrajCache: new Map(), pruneMapCache() {}, getKnownMaxContextForCard: () => 0,
    STORAGE_USAGE_CACHE_KEY: rollupKey, getLang: () => 'en', uiText: i18nLocales.getUiStrings,
    usageCore: {
      createHomeModelColours: () => () => ({}),
      tsSec: (ts) => Number(ts?.seconds) || (Date.parse(ts) / 1000 || 0),
      analyzeTrajectoryForUsage: (payload, sum, id) => {
        const t = payload.trajectory || payload;
        const calls = t.generatorMetadata.filter((gm) => gm.metadata?.value?.usage).length;
        return { cascadeId: id, calls, days: calls ? { observed: calls } : {}, stepCount: t.steps.length,
          summaryStepCount: sum.stepCount, lastModifiedSec: sum.lastModifiedTime?.seconds || 0 };
      },
      analyzeActiveConversation: (payload) => ({ totalSteps: payload.trajectory.steps.length }),
      attachSubagentSummaries: (data, items) => { data.children = items; },
      ...usage,
    },
  };
  for (const part of ['host-and-home', 'context-inspector']) {
    const source = readFileSync(new URL('../src/runtime/' + part + '.js', import.meta.url), 'utf8');
    sandbox.module = { exports: {} };
    vm.runInNewContext(source, sandbox);
    Object.defineProperties(runtime, Object.getOwnPropertyDescriptors(sandbox.module.exports(runtime)));
  }
  return { runtime, hooks: runtime.ensureHooks(), advance: (ms) => { now += ms; }, sec: now / 1000 };
}

const perfGM = () => ({ stepIndices: [1], metadata: { value: { usage: { inputTokens: '50' } } } });
const perfSteps = () => [{ step: { case: 'userInput' } }, { step: { case: 'plannerResponse' } }];

test('renderer resolution prefers complete current local data, not windowed, stale or metadata-only HUD data', async () => {
  const rpc = { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
  let full = 0, light = 0;
  const svc = { async getCascadeTrajectory() { full++; return rpc; }, async getCascadeTrajectoryGeneratorMetadata() { light++; } };
  const states = {};
  const { runtime, hooks } = rendererHarness({ svc, states });
  const sum = { stepCount: 2, lastModifiedTime: { seconds: 1000 }, status: 'CASCADE_STATUS_IDLE' };
  const fresh = () => ({ conversationId: 'id', lastModifiedTime: sum.lastModifiedTime, status: sum.status,
    contextWindowUsage: { estimatedTokensUsed: 2500 }, trajectorySlice: { totalStepsLength: 2, stepsSlice: { startIndex: 0 },
      stepsInSlice: perfSteps(), generatorMetadatasInSlice: [perfGM()], executorMetadatasInSlice: [{ marker: 'executor' }] } });
  states.id = fresh();
  const fast = await runtime.resolveTrajectoryPayload('id', sum, hooks);
  assert.equal(full, 0);
  assert.equal(fast.trajectory.steps.length, 2);
  assert.equal(fast.trajectory.executorMetadatas[0].marker, 'executor');
  assert.equal(fast.trajectory.contextWindowUsage.estimatedTokensUsed, 2500);
  for (const change of [
    (s) => { s.trajectorySlice.stepsSlice.startIndex = 1; },
    (s) => { s.trajectorySlice.stepOffset = 1; },
    (s) => { s.trajectorySlice.totalStepsLength = 3; },
    (s) => { s.trajectorySlice.generatorMetadataOffset = 1; },
    (s) => { s.trajectorySlice.totalGeneratorMetadatasLength = 2; },
    (s) => { s.trajectorySlice.generatorMetadatasInSlice = []; },
    (s) => { s.lastModifiedTime = { seconds: 999 }; },
    (s) => { s.conversationId = 'other'; },
  ]) {
    states.id = fresh();
    change(states.id);
    assert.equal(await runtime.resolveTrajectoryPayload('id', sum, hooks), rpc);
  }
  assert.equal(full, 8);
  assert.equal(light, 0);
  // A massive active conversation can still get exact turn/executor/step detail.
  assert.equal(await runtime.resolveTrajectoryPayload('id', { ...sum, stepCount: 10000 }, hooks), rpc);
});

test('renderer known-cloud skips full RPC; unknown-cloud discovery probes once and reuses provider fallback', async () => {
  let full = 0, temp = 0;
  const svc = {
    async getCascadeTrajectory() { full++; throw Error('[unimplemented] cloudproxy: GetConversation'); },
    createAgentStateProviderForConvo(id) { temp++; return { getState: () => ({ conversationId: id, steps: perfSteps() }), dispose() {} }; },
  };
  const { runtime, hooks } = rendererHarness({ svc });
  for (const [id, sum] of [['known', { cloud: true }], ['unknown', {}], ['unknown', {}]]) {
    assert.equal((await runtime.resolveTrajectoryPayload(id, sum, hooks, { allowTempStream: true })).trajectory.steps.length, 2);
  }
  assert.equal(full, 1);
  assert.equal(temp, 3);
});

test('Home skips archived, large and old full reads, preserves prior usage and safely falls back from unusable metadata', async () => {
  const full = [], light = [], summaries = {};
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      full.push(cascadeId);
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      return { response: { generatorMetadata: cascadeId === 'light' ? [perfGM()] : [] } };
    },
  };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries });
  const sameHour = { createdTime: { seconds: sec - 100 }, lastModifiedTime: { seconds: sec }, stepCount: 2 };
  Object.assign(summaries, {
    archived: { summary: { ...sameHour, annotations: { archived: true } } },
    light: sameHour, small: sameHour, large: { ...sameHour, stepCount: 5000 },
    crossDay: { ...sameHour, createdTime: { seconds: sec - 86400 }, stepCount: 5000 },
    old: { stepCount: 3, lastModifiedTime: { seconds: sec - 40 * 86400 } },
  });
  const existing = { calls: 5, days: { yesterday: 5 }, stepCount: 8, lastModifiedSec: 10, deleted: true };
  runtime.usageRecords.set('archived', existing);
  runtime.usageRecords.set('large', { calls: 8, days: { yesterday: 8 } });
  await runtime.refreshUsageRollup();
  assert.deepEqual(full, ['small']);
  assert.deepEqual(light.sort(), ['large', 'light', 'small']);
  assert.equal(runtime.usageRecords.get('light').calls, 1);
  assert.equal(runtime.usageRecords.get('large').calls, 8);
  assert.equal(runtime.usageRecords.get('archived'), existing);
  assert.equal(existing.deleted, undefined, 'an archived summary is still present, not deleted');
  assert.equal(runtime.usageRecords.has('crossDay'), false, 'no invented day or zero record');
  advance(16000);
  await runtime.refreshUsageRollup();
  assert.equal(light.length, 3, 'unchanged, deferred large histories are not repeatedly probed');
  assert.equal(full.length, 1);
});

test('Home fork metadata cannot move inherited calls to the fork day (real usage-core)', async () => {
  const summaries = {}, light = [], full = [];
  let inherited;
  const svc = {
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      return { generatorMetadata: [perfGM()] };
    },
    async getCascadeTrajectory({ cascadeId }) {
      full.push(cascadeId);
      const steps = perfSteps();
      steps[1].metadata = { createdAt: { seconds: inherited } };
      return { response: { trajectory: { steps, generatorMetadata: [perfGM()] } } };
    },
  };
  const { runtime, sec } = rendererHarness({ svc, summaries, usage: usageCore });
  inherited = sec - 3 * 86400;
  const sum = { createdTime: { seconds: sec }, lastModifiedTime: { seconds: sec }, stepCount: 2 };
  Object.assign(summaries, { top: { ...sum, forkParentConversationId: 'origin' },
    nested: { ...sum, trajectoryMetadata: { forkParentConversationId: 'origin' } }, ordinary: sum });
  await runtime.refreshUsageRollup();
  assert.deepEqual(light, ['ordinary']);
  assert.deepEqual(full.sort(), ['nested', 'top']);
  const originalDay = usageCore.homeDayKey(new Date(inherited * 1000));
  const forkDay = usageCore.homeDayKey(new Date(sec * 1000));
  for (const id of ['nested', 'top']) {
    const rec = runtime.usageRecords.get(id);
    assert.equal(rec.calls, 1);
    assert.equal(rec.days[originalDay].calls, 1);
    assert.equal(rec.days[forkDay], undefined);
  }
  assert.equal(runtime.usageRecords.get('ordinary').days[forkDay].calls, 1);
});

test('Home preserves historical usage and never pins an empty full response', async () => {
  const summaries = {};
  const svc = { async getCascadeTrajectory({ cascadeId }) {
    if (cascadeId === 'analyzable') return { trajectory: { steps: perfSteps() } };
    return cascadeId === 'cached' ? {} : { response: { trajectory: { steps: [], generatorMetadata: [] } } };
  } };
  const { runtime, sec } = rendererHarness({ svc, summaries, usage: usageCore });
  const previous = { calls: 8, days: { yesterday: { calls: 8 } }, homeVersion: 'old' };
  for (const id of ['cached', 'analyzable', 'new']) {
    summaries[id] = { stepCount: 2, lastModifiedTime: { seconds: sec } };
    if (id !== 'new') runtime.usageRecords.set(id, previous);
  }
  await runtime.refreshUsageRollup();
  assert.equal(runtime.usageRecords.get('cached'), previous);
  assert.equal(runtime.usageRecords.get('analyzable'), previous);
  assert.equal(previous.homeVersion, 'old');
  assert.equal(runtime.usageRecords.has('new'), false);
});

test('Home and HUD reject shifted local steps even when lengths and advertised slice offsets match', async () => {
  const states = {}, summaries = {}, full = [], light = [];
  const rpc = { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
  const svc = {
    async getCascadeTrajectory({ cascadeId }) { full.push(cascadeId); return rpc; },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) { light.push(cascadeId); return { generatorMetadata: [perfGM()] }; },
  };
  const { runtime, hooks, sec } = rendererHarness({ svc, summaries, states, usage: usageCore });
  const stamp = { seconds: sec };
  const sum = { stepCount: 2, lastModifiedTime: stamp, createdTime: stamp, forkParentConversationId: 'origin' };
  const steps = perfSteps();
  steps[0].metadata = { createdAt: stamp, sourceTrajectoryStepInfo: { stepIndex: 10 } };
  steps[1].metadata = { createdAt: stamp };
  const snapshot = { lastModifiedTime: stamp, trajectorySlice: { totalStepsLength: 2, stepsInSlice: steps,
    generatorMetadatasInSlice: [perfGM()], executorMetadatasInSlice: [] } };
  states.raw = { ...snapshot, conversationId: 'raw' };
  summaries.raw = sum;
  await runtime.refreshUsageRollup();
  assert.deepEqual(light, [], 'offset steps must not supply timestamps for the Home metadata route');
  assert.deepEqual(full, ['raw']);
  // usage-core also accepts pre-normalized envelopes. Verify the final payload, not only the original slice.
  states.envelope = structuredClone({ ...snapshot, conversationId: 'envelope' });
  delete states.envelope.trajectorySlice.stepsInSlice[0].metadata.sourceTrajectoryStepInfo;
  states.envelope.trajectory = { ...rpc.trajectory, stepOffset: 10 };
  assert.equal(await runtime.resolveTrajectoryPayload('envelope', sum, hooks), rpc);
  assert.deepEqual(full, ['raw', 'envelope']);
});

test('Home retries a failed lightweight read after five minutes even when full reads are disallowed', async () => {
  const summaries = {}, full = [], light = [];
  let offline = true;
  const svc = {
    async getCascadeTrajectory({ cascadeId }) { full.push(cascadeId); },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      if (offline) throw new Error('temporarily unavailable');
      return { response: { generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries, usage: usageCore });
  for (const [id, stepCount, age] of [['large', 1000, 0], ['old', 2, 60 * 86400]]) {
    const stamp = { seconds: sec - age };
    summaries[id] = { createdTime: stamp, lastModifiedTime: stamp, stepCount };
  }
  await runtime.refreshUsageRollup();
  assert.deepEqual(light, ['large', 'old']);
  assert.equal(runtime.usageRecords.size, 0);
  offline = false;
  advance(285000);
  await runtime.refreshUsageRollup();
  assert.equal(light.length, 2);
  advance(15000);
  await runtime.refreshUsageRollup();
  assert.deepEqual(light, ['large', 'old', 'large', 'old']);
  assert.equal(runtime.usageRecords.size, 2);
  assert.deepEqual(full, []);
});

test('Home spends six candidates per visit, not per poll; re-entry and force grant fresh budgets', async () => {
  let peak = 0, active = 0;
  const calls = [], summaries = {};
  const svc = { async getCascadeTrajectory({ cascadeId }) {
    calls.push(cascadeId); peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve)); active--;
    return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
  } };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries, home: { isConnected: true, querySelector: () => null } });
  for (let i = 0; i < 17; i++) summaries['id' + i] = { stepCount: 2, lastModifiedTime: { seconds: sec - i } };
  async function drainVisit(want) {
    for (let i = 0; i < 20 && runtime.usageRecords.size < want; i++) await new Promise((r) => setImmediate(r));
    assert.equal(runtime.usageRecords.size, want);
    assert.equal(calls.length, want);
  }
  await runtime.refreshUsageRollup(); // shell is present but its greeting hasn't mounted
  assert.deepEqual(calls, []);
  runtime.syncGreeting(true);
  await runtime.refreshUsageRollup(); // overlapping poll does not consume a second budget
  await drainVisit(6);
  for (let i = 0; i < 3; i++) {
    advance(16000);
    runtime.syncGreeting(true);
    await runtime.refreshUsageRollup();
    assert.equal(calls.length, 6);
  }
  runtime.syncGreeting(false);
  runtime.syncGreeting(true);
  await drainVisit(12);
  await runtime.refreshUsageRollup(true);
  await drainVisit(17);
  assert.equal(new Set(calls).size, 17);
  assert.equal(peak, 2);
});

test('opening a deferred local conversation stamps and persists its usage without rewriting identical data', async () => {
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  const setItem = storage.setItem.bind(storage);
  let writes = 0, light = 0, full = 0, emptyRollup = false, tokens = 50;
  storage.setItem = (key, value) => { writes++; setItem(key, value); };
  const svc = {
    async getCascadeTrajectory() {
      full++;
      const steps = [...perfSteps(), ...Array.from({ length: 255 }, () => ({ step: { case: 'userInput' } }))];
      const gm = perfGM();
      gm.metadata.value.usage.inputTokens = String(tokens);
      return { trajectory: { steps, generatorMetadata: [gm] } };
    },
    async getCascadeTrajectoryGeneratorMetadata() { light++; return { generatorMetadata: [perfGM()] }; },
  };
  const summaries = {};
  const usage = { ...usageCore, analyzeTrajectoryForUsage: (...args) => emptyRollup
    ? { calls: 0, days: {} } : usageCore.analyzeTrajectoryForUsage(...args) };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries, storage, usage });
  const stamp = { seconds: sec - 40 * 86400, nanos: 123 };
  const sum = summaries.large = { stepCount: 257, lastModifiedTime: stamp, status: 1 };
  await runtime.refreshUsageRollup();
  assert.deepEqual([full, light, writes], [0, 0, 0]);

  await runtime.fetchActiveConvo('large');
  const previous = runtime.usageRecords.get('large');
  assert.equal(previous.calls, 1);
  assert.equal(previous.homeVersion, `257|${stamp.seconds}:123|1|false`);
  assert.deepEqual(JSON.parse(storage.getItem(rollupKey)).large, previous);
  await runtime.fetchActiveConvo('large', true);
  assert.equal(writes, 1);

  emptyRollup = true;
  await runtime.fetchActiveConvo('large', true);
  assert.equal(runtime.usageRecords.get('large'), previous);
  assert.equal(writes, 1);
  emptyRollup = false;
  tokens = 75;
  await runtime.fetchActiveConvo('large', true);
  assert.equal(writes, 2, 'changed tokens persist even if the summary version and call count are unchanged');
  const { runtime: reloaded } = rendererHarness({ svc, summaries, storage, usage });
  const rec = reloaded.usageRecords.get('large');
  assert.equal(rec.homeVersion, previous.homeVersion);
  assert.equal(Object.values(rec.days)[0].total, 75);
  await reloaded.refreshUsageRollup();
  assert.equal(full, 4, 'Home accepts the persisted version after reload');

  // Simulate a cache miss at the same summary version, now eligible for metadata.
  // A lingering infinite deferral would suppress this read.
  runtime.usageRecords.delete('large');
  summaries.large = { ...sum, createdTime: stamp };
  advance(16000);
  await runtime.refreshUsageRollup();
  assert.equal(light, 1);
});

test('Home skips zero-RPC large and old summaries before spending its six-candidate budget', async () => {
  const summaries = {}, light = [], full = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) { full.push(cascadeId); },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      return { generatorMetadata: [perfGM()] };
    },
  };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries });
  for (let i = 0; i < 7; i++) {
    summaries[`large${i}`] = { stepCount: 257, lastModifiedTime: { seconds: sec - i } };
    const old = { seconds: sec - 45 * 86400 - i };
    summaries[`read${i}`] = { stepCount: 2, createdTime: old, lastModifiedTime: old };
  }
  summaries.old = { stepCount: 2, lastModifiedTime: { seconds: sec - 31 * 86400 } };
  await runtime.refreshUsageRollup();
  assert.deepEqual(light, ['read0', 'read1', 'read2', 'read3', 'read4', 'read5']);
  assert.deepEqual(full, []);
  advance(16000);
  await runtime.refreshUsageRollup();
  assert.equal(light.length, 6);
});

function historySyncHarness(svc, summaries, states) {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const { document, localStorage: storage } = sandbox;
  const visibility = new EventTarget();
  document.addEventListener = visibility.addEventListener.bind(visibility);
  document.removeEventListener = visibility.removeEventListener.bind(visibility);
  const home = body.appendChild(document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const usage = {
    ...usageCore,
    aggregateUsageRollup: (...args) => usageCore.aggregateUsageRollup(...args, new Date(Date.UTC(2026, 11, 6, 12, 30))),
  };
  const { runtime, sec, advance } = rendererHarness({ svc, summaries, states, storage, usage, dom: document });
  return {
    runtime, sec, advance, storage, home,
    button: () => runtime.panelEl?.querySelector('.ag-cs-home-history-sync'),
    hide() { document.hidden = true; visibility.dispatchEvent(new Event('visibilitychange')); },
    show() { document.hidden = false; visibility.dispatchEvent(new Event('visibilitychange')); },
  };
}

async function waitForHistory(check) {
  const deadline = performance.now() + 1500;
  while (!check() && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.ok(check(), 'expected Home history sync state');
}

test('Home history sync is opt-in, newest first and sequential, with live totals and incremental persistence', async () => {
  const summaries = {}, states = {}, reads = [], light = [], pending = [];
  let active = 0, peak = 0;
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => pending.push(resolve));
      active--;
      const steps = perfSteps();
      if (cascadeId === 'large') steps.push(...Array.from({ length: 255 }, () => ({ step: { case: 'userInput' } })));
      return { trajectory: { steps, generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime, sec, button, storage } = historySyncHarness(svc, summaries, states);
  const recent = { seconds: sec }, old = { seconds: sec - 40 * 86400 };
  summaries.large = { stepCount: 257, lastModifiedTime: recent };
  summaries.old = { stepCount: 2, lastModifiedTime: old };
  summaries.archived = { summary: { stepCount: 400, lastModifiedTime: { seconds: sec - 1 }, annotations: { archived: true } } };
  runtime.syncGreeting(true);
  await waitForHistory(() => button()?.textContent === 'Sync history (3)');
  assert.match(button().title, /incomplete \(3 conversations remaining\)/);
  assert.match(button().getAttribute('aria-label'), /^Sync history\./);
  assert.deepEqual(reads, [], 'passive Home refresh must still skip archived, large, and old conversations');

  // These routes become available after passive Home has already deferred them.
  svc.getCascadeTrajectoryGeneratorMetadata = async ({ cascadeId }) => {
    light.push(cascadeId);
    return { generatorMetadata: [perfGM()] };
  };
  summaries.light = { stepCount: 500, createdTime: recent, lastModifiedTime: recent };
  summaries.live = { stepCount: 2, lastModifiedTime: old };
  states.live = { conversationId: 'live', lastModifiedTime: old, trajectorySlice: {
    stepsInSlice: perfSteps(), totalStepsLength: 2, generatorMetadatasInSlice: [perfGM()],
  } };
  button().dispatch('click');
  await waitForHistory(() => pending.length === 1);
  assert.equal(button().textContent, 'Pause sync (0/5)');
  await runtime.refreshUsageRollup(true);
  pending.shift()();

  // light runs via metadata, then archived suspends on full RPC.
  await waitForHistory(() => pending.length === 1);
  assert.deepEqual(reads, ['large', 'archived']);
  assert.deepEqual(light, ['light']);
  assert.equal(button().textContent, 'Pause sync (2/5)');
  const cache = () => JSON.parse(storage.getItem(rollupKey));
  assert.deepEqual(Object.keys(cache()), ['large']);
  assert.equal(runtime.panelEl.querySelector('[data-stat="calls"] .ag-cs-home-stat-value').textContent, '2');
  assert.ok(runtime.panelEl.querySelectorAll('.ag-cs-home-heat-cell').some((cell) => Number(cell.getAttribute('data-level')) > 0));
  pending.shift()();

  // old suspends on full RPC next.
  await waitForHistory(() => pending.length === 1);
  assert.deepEqual(reads, ['large', 'archived', 'old']);
  pending.shift()();

  await waitForHistory(() => !button());
  assert.deepEqual(Object.keys(cache()), ['large', 'light', 'archived', 'old', 'live']);
  assert.deepEqual(reads, ['large', 'archived', 'old']);
  assert.equal(peak, 1);
});

test('Home history sync retains completed items and stops at lifecycle boundaries', async (t) => {
  for (const action of ['pause click', 'leave Home', 'unmount', 'hide and show', 'destroy']) {
    await t.test(action, async () => {
      const summaries = {}, reads = [];
      let release;
      const svc = { async getCascadeTrajectory({ cascadeId }) {
        reads.push(cascadeId);
        if (cascadeId === 'second') await new Promise((resolve) => { release = resolve; });
        return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
      } };
      const { runtime, sec, button, storage, home, hide, show } = historySyncHarness(svc, summaries);
      for (const [index, id] of ['first', 'second', 'third'].entries()) {
        summaries[id] = { stepCount: 500, lastModifiedTime: { seconds: sec - index } };
      }
      runtime.syncGreeting(true);
      await waitForHistory(() => button()?.textContent === 'Sync history (3)');
      button().dispatch('click');
      await waitForHistory(() => release);
      const cache = () => JSON.parse(storage.getItem(rollupKey));
      assert.deepEqual(Object.keys(cache()), ['first']);
      if (action === 'pause click') button().dispatch('click');
      if (action === 'leave Home') { home.remove(); runtime.syncGreeting(false); }
      if (action === 'unmount') runtime.unmountPanelSeat();
      if (action === 'hide and show') { hide(); show(); }
      if (action === 'destroy') { runtime.destroyed = true; runtime.unmountPanelSeat(); }
      release();
      if (['pause click', 'hide and show'].includes(action)) {
        await waitForHistory(() => button()?.textContent === 'Sync history (2)');
      } else {
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.deepEqual(reads, ['first', 'second']);
      assert.deepEqual(Object.keys(cache()), ['first']);
    });
  }
});

test('Home history sync waits for the passive batch and pauses before a metadata read can fall back', async () => {
  const summaries = {}, reads = [], light = [], passive = [];
  let finishMetadata;
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      if (cascadeId !== 'large') await new Promise((resolve) => passive.push(resolve));
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      return new Promise((resolve) => { finishMetadata = resolve; });
    },
  };
  const { runtime, sec, button } = historySyncHarness(svc, summaries);
  summaries.first = { stepCount: 2, lastModifiedTime: { seconds: sec } };
  summaries.second = { stepCount: 2, lastModifiedTime: { seconds: sec - 1 } };
  const older = { seconds: sec - 2 };
  summaries.large = { stepCount: 500, createdTime: older, lastModifiedTime: older };
  runtime.syncGreeting(true);
  assert.deepEqual(reads, ['first', 'second']);
  button().dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(light, [], 'manual sync waits for passive RPCs to settle');
  for (const resolve of passive) resolve();
  await waitForHistory(() => finishMetadata);
  assert.equal(button().textContent, 'Pause sync (0/1)');
  button().dispatch('click');
  finishMetadata({ generatorMetadata: [] });
  await waitForHistory(() => button()?.textContent === 'Sync history (1)');
  assert.deepEqual(light, ['large']);
  assert.deepEqual(reads, ['first', 'second']);
});

test('Home history sync works on modern .agy-sheet Home without .agy-home wrapper', async () => {
  const summaries = {}, reads = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const { document, localStorage: storage } = sandbox;
  const visibility = new EventTarget();
  document.addEventListener = visibility.addEventListener.bind(visibility);
  document.removeEventListener = visibility.removeEventListener.bind(visibility);
  const sheet = body.appendChild(document.createElement('div'));
  sheet.className = 'agy-sheet';
  sheet.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const usage = {
    ...usageCore,
    aggregateUsageRollup: (...args) => usageCore.aggregateUsageRollup(...args, new Date(Date.UTC(2026, 11, 6, 12, 30))),
  };
  const { runtime, sec } = rendererHarness({ svc, summaries, storage, usage, dom: document });
  summaries.modern = { stepCount: 500, lastModifiedTime: { seconds: sec } };
  runtime.syncGreeting(true);
  const button = () => runtime.panelEl?.querySelector('.ag-cs-home-history-sync');
  await waitForHistory(() => button()?.textContent === 'Sync history (1)');
  button().dispatch('click');
  await waitForHistory(() => !button());
  assert.deepEqual(reads, ['modern']);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(rollupKey))), ['modern']);
});

test('Passive Home scan bounds candidate probes per visit and avoids DOM Fiber walks on ineligible history', async () => {
  const summaries = {}, light = [], full = [];
  let domWalkQueries = 0;
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const { document } = sandbox;
  const origQs = document.querySelector.bind(document);
  document.querySelector = (sel) => {
    if (sel === '[data-testid="conversation-view"]' || sel === '[data-testid="agent-input-box"]') domWalkQueries++;
    return origQs(sel);
  };
  const home = body.appendChild(document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      full.push(cascadeId);
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
      light.push(cascadeId);
      return { generatorMetadata: [perfGM()] };
    },
  };
  const { runtime, hooks, sec, advance } = rendererHarness({ svc, summaries, dom: document, usage: usageCore });
  assert.ok(hooks && hooks.svc, 'ensureHooks must resolve service so passive probing actually runs');
  for (let i = 0; i < 60; i++) {
    summaries[`huge${i}`] = { stepCount: 600, lastModifiedTime: { seconds: sec - i } };
  }
  const old = { seconds: sec - 90 * 86400 };
  summaries.beyondCap = { stepCount: 2, createdTime: old, lastModifiedTime: old };
  runtime.syncGreeting(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(domWalkQueries, 0, 'passive candidate planning must not walk DOM/Fiber per skipped summary');
  assert.deepEqual(light, [], 'entries beyond the 48-candidate per-visit cap are not probed on first refresh');
  assert.deepEqual(full, []);

  // A subsequent poll within the same Home visit must NOT reset the scan cap and reach beyondCap.
  advance(20000);
  await runtime.refreshUsageRollup(false);
  assert.equal(domWalkQueries, 0);
  assert.deepEqual(light, [], 'same-visit follow-up poll must keep per-visit scan cap enforced');
});

test('Queued manual full trajectory read cancels before RPC dispatch if paused while waiting for a slot', async () => {
  const summaries = {}, reads = [];
  const blockers = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      if (cascadeId === 'busy1' || cascadeId === 'busy2') {
        await new Promise((resolve) => blockers.push(resolve));
      }
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime, sec, button } = historySyncHarness(svc, summaries);
  summaries.busy1 = { stepCount: 500, lastModifiedTime: { seconds: sec - 10 } };
  summaries.busy2 = { stepCount: 500, lastModifiedTime: { seconds: sec - 11 } };
  summaries.queued = { stepCount: 500, lastModifiedTime: { seconds: sec } };
  runtime.syncGreeting(true);
  await waitForHistory(() => button()?.textContent === 'Sync history (3)');

  // Occupy both full-read concurrency slots via active conversation reads.
  const p1 = runtime.fetchActiveConvo('busy1');
  const p2 = runtime.fetchActiveConvo('busy2');
  await waitForHistory(() => blockers.length === 2);

  // Queue manual sync read behind the two occupied slots, then pause before slots free.
  button().dispatch('click');
  await waitForHistory(() => button()?.textContent === 'Pause sync (0/3)');
  await new Promise((resolve) => setTimeout(resolve, 10));
  button().dispatch('click');
  assert.match(button().textContent, /Pausing/);

  // Release both slots; the paused queued manual item must NOT dispatch getCascadeTrajectory.
  for (const resolve of blockers) resolve();
  await Promise.all([p1, p2]);
  await waitForHistory(() => button()?.textContent === 'Sync history (1)');
  assert.deepEqual(reads, ['busy1', 'busy2']);
});

test('Manual history sync batches localStorage writes instead of serializing full cache on every item', async () => {
  const summaries = {};
  const svc = {
    async getCascadeTrajectory() {
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime, sec, button, storage } = historySyncHarness(svc, summaries);
  const origSetItem = storage.setItem.bind(storage);
  let writes = 0;
  storage.setItem = (k, v) => { writes++; origSetItem(k, v); };
  for (let i = 0; i < 12; i++) {
    summaries[`hist${i}`] = { stepCount: 500, lastModifiedTime: { seconds: sec - i } };
  }
  runtime.syncGreeting(true);
  await waitForHistory(() => button()?.textContent === 'Sync history (12)');
  writes = 0;
  button().dispatch('click');
  await waitForHistory(() => !button());
  assert.ok(writes >= 2 && writes <= 5, `Expected batched writes (2..5) for 12 items, got ${writes}`);
  assert.equal(Object.keys(JSON.parse(storage.getItem(rollupKey))).length, 12);
});

test('Manual history sync includes host-archived conversations and suppresses ghost failures during cooldown', async () => {
  const summaries = {}, reads = [];
  let ghostReadable = false;
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      if (cascadeId === 'ghost' && !ghostReadable) throw new Error('not found');
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime, sec, advance, button, storage } = historySyncHarness(svc, summaries);
  summaries.archOk = { stepCount: 2, lastModifiedTime: { seconds: sec }, annotations: { archived: true } };
  summaries.ghost = { stepCount: 500, lastModifiedTime: { seconds: sec - 10 }, annotations: { archived: true } };

  // Passive Home entry must still skip archived summaries (0 RPCs).
  runtime.syncGreeting(true);
  await waitForHistory(() => button()?.textContent === 'Sync history (2)');
  assert.deepEqual(reads, []);

  // Manual sync reads archOk and persists it; ghost fails and enters cooldown so the badge clears cleanly.
  button().dispatch('click');
  await waitForHistory(() => !button());
  assert.deepEqual(reads, ['archOk', 'ghost']);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(rollupKey))), ['archOk']);

  // After cooldown expires (5 min), ghost becomes eligible again and succeeds once restored.
  ghostReadable = true;
  advance(300001);
  runtime.renderHomePanel(true);
  await waitForHistory(() => button()?.textContent === 'Sync history (1)');
  button().dispatch('click');
  await waitForHistory(() => !button());
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(rollupKey))), ['archOk', 'ghost']);
});

test('Deleted historical usage records retain up to 2000 entries before pruning oldest', async () => {
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  const seed = {};
  for (let i = 0; i < 2005; i++) {
    seed[`del_${i}`] = { cascadeId: `del_${i}`, calls: 1, days: { '2026-12-01': { total: 100 } }, lastModifiedSec: 1000 + i, deleted: true };
  }
  storage.setItem(rollupKey, JSON.stringify(seed));
  const summaries = { alive: { stepCount: 2, lastModifiedTime: { seconds: 9999 } } };
  const svc = {
    async getCascadeTrajectory() {
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const { runtime } = rendererHarness({ svc, summaries, storage });
  await runtime.refreshUsageRollup(true);
  const deletedRemaining = Array.from(runtime.usageRecords.values()).filter((r) => r?.deleted);
  assert.equal(deletedRemaining.length, 2000);
  assert.equal(runtime.usageRecords.has('del_0'), false, 'oldest deleted records beyond 2000 are pruned');
  assert.equal(runtime.usageRecords.has('del_5'), true, 'newest 2000 deleted records survive');
});

test('Manual failure does not pollute passive cooldown, closing Studio Home stops passive batches, and shared storage merges across runtimes', async () => {
  // 1. Manual failure on archived summary must not block passive read if unarchived at same version.
  {
    const summaries = {}, reads = [];
    let readable = false;
    const svc = {
      async getCascadeTrajectory({ cascadeId }) {
        reads.push(cascadeId);
        if (!readable) throw new Error('temporary error');
        return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
      },
    };
    const { runtime, sec, advance, button } = historySyncHarness(svc, summaries);
    summaries.item = { stepCount: 2, lastModifiedTime: { seconds: sec }, annotations: { archived: true } };
    runtime.syncGreeting(true);
    await waitForHistory(() => button()?.textContent === 'Sync history (1)');
    button().dispatch('click');
    await waitForHistory(() => !button());
    assert.deepEqual(reads, ['item']);

    readable = true;
    summaries.item = { stepCount: 2, lastModifiedTime: { seconds: sec } };
    advance(20000);
    await runtime.refreshUsageRollup(false);
    assert.deepEqual(reads, ['item', 'item'], 'passive refresh must not be blocked by manualFailedUsage');
    assert.equal(runtime.usageRecords.get('item')?.calls, 1);
  }

  // 2. Switching homeLayout away from studio while first passive batch is in-flight stops remaining passive batches.
  {
    const summaries = {}, reads = [], pending = [];
    const svc = {
      async getCascadeTrajectory({ cascadeId }) {
        reads.push(cascadeId);
        await new Promise((resolve) => pending.push(resolve));
        return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
      },
    };
    const { runtime, sec } = historySyncHarness(svc, summaries);
    for (let i = 0; i < 6; i++) summaries[`p${i}`] = { stepCount: 2, lastModifiedTime: { seconds: sec - i } };
    runtime.syncGreeting(true);
    await waitForHistory(() => pending.length === 2);
    runtime.cfg.homeLayout = 'classic';
    runtime.unmountPanelSeat();
    while (pending.length) pending.shift()();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(reads, ['p0', 'p1'], 'closing Studio Home must prevent subsequent passive RPC batches');
  }

  // 3. Two runtimes sharing localStorage preserve each other's saved conversations,
  //    never overwrite newer disk usage when only toggling deleted, and never resurrect pruned records.
  {
    const { sandbox: { localStorage: sharedStorage } } = createPassiveQuotaSandbox({});
    sharedStorage.setItem(rollupKey, JSON.stringify({
      sharedChat: { cascadeId: 'sharedChat', calls: 10, days: { '2026-12-06': { total: 100 } }, lastModifiedSec: 1000 },
      prunedByA: { cascadeId: 'prunedByA', calls: 1, days: { '2026-12-01': { total: 10 } }, lastModifiedSec: 100, deleted: true },
      prunedActiveByA: { cascadeId: 'prunedActiveByA', calls: 2, days: { '2026-12-01': { total: 20 } }, lastModifiedSec: 120 },
    }));
    const summariesA = {
      winA: { stepCount: 500, lastModifiedTime: { seconds: 1796600000 } },
      sharedChat: { stepCount: 500, lastModifiedTime: { seconds: 1796600020 } },
    };
    const summariesB = {
      winB: { stepCount: 500, lastModifiedTime: { seconds: 1796600010 } },
    };
    const svc = {
      async getCascadeTrajectory() {
        return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
      },
    };
    const a = rendererHarness({ svc, summaries: summariesA, storage: sharedStorage, usage: usageCore });
    const b = rendererHarness({ svc, summaries: summariesB, storage: sharedStorage, usage: usageCore });
    await a.runtime.fetchActiveConvo('winA');
    // Simulate Window A updating sharedChat to 80 calls and pruning prunedByA & prunedActiveByA on disk.
    const onDisk = JSON.parse(sharedStorage.getItem(rollupKey));
    onDisk.sharedChat = { ...onDisk.sharedChat, calls: 80, lastModifiedSec: 2000 };
    delete onDisk.prunedByA;
    delete onDisk.prunedActiveByA;
    sharedStorage.setItem(rollupKey, JSON.stringify(onDisk));

    // Window B marks sharedChat & prunedActiveByA deleted (missing from summariesB) and saves winB.
    // Because Window A already updated sharedChat on disk to a newer revision (lastModifiedSec: 2000, calls: 80),
    // Window B's stale deleted flag observation must be rejected so active records are never wrongly deleted.
    await b.runtime.refreshUsageRollup(true);
    await b.runtime.fetchActiveConvo('winB');
    const saved = JSON.parse(sharedStorage.getItem(rollupKey));
    assert.deepEqual(Object.keys(saved).sort(), ['sharedChat', 'winA', 'winB']);
    assert.equal(saved.sharedChat.calls, 80, 'deleted flag patch must preserve newer usage count on disk');
    assert.equal(saved.sharedChat.deleted, undefined, 'stale window observation must not mark newer disk record deleted');
    assert.equal(Object.hasOwn(saved, 'prunedByA'), false, 'unrelated save must not resurrect record pruned by another window');
    assert.equal(Object.hasOwn(saved, 'prunedActiveByA'), false, 'deleted flag patch must not resurrect record pruned by another window');

    // A window that observes the current revision (lastModifiedSec: 2000, calls: 80) CAN mark it deleted.
    const c = rendererHarness({ svc, summaries: summariesB, storage: sharedStorage, usage: usageCore });
    await c.runtime.refreshUsageRollup(true);
    const savedAfterCurrent = JSON.parse(sharedStorage.getItem(rollupKey));
    assert.equal(savedAfterCurrent.sharedChat.calls, 80);
    assert.equal(savedAfterCurrent.sharedChat.deleted, true);
  }

  // 4. Midnight date rollover invalidates both rollup aggregation cache and non-forced renderHomePanel DOM.
  {
    let aggCalls = 0;
    const usage = {
      ...usageCore,
      aggregateUsageRollup: (...args) => {
        aggCalls++;
        return usageCore.aggregateUsageRollup(...args);
      },
    };
    const { sandbox, body } = createPassiveQuotaSandbox({});
    const home = body.appendChild(sandbox.document.createElement('div'));
    home.className = 'agy-home';
    home.appendChild(sandbox.document.createElement('div')).setAttribute('data-testid', 'home-greeting');
    const svc = { async getCascadeTrajectory() { return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } }; } };
    const { runtime, advance } = rendererHarness({ svc, summaries: {}, dom: sandbox.document, usage });
    runtime.syncGreeting(true);
    Object.defineProperty(runtime.panelEl, 'childElementCount', { get() { return this.children.length; }, configurable: true });
    const before = aggCalls;
    runtime.renderHomePanel(false);
    assert.equal(aggCalls, before, 'same-day render reuses cached aggregation');
    const lastCellBefore = runtime.panelEl.querySelectorAll('.ag-cs-home-heat-cell').at(-1)?.getAttribute('data-tip');
    advance(24 * 3600 * 1000);
    runtime.renderHomePanel(false);
    assert.equal(aggCalls, before + 1, 'next local day invalidates rollup aggregation cache');
    const lastCellAfter = runtime.panelEl.querySelectorAll('.ag-cs-home-heat-cell').at(-1)?.getAttribute('data-tip');
    assert.notEqual(lastCellAfter, lastCellBefore, 'non-forced renderHomePanel refreshes heatmap date across midnight');
  }
});

test('HUD bounds child reads, preserves order/turn payloads, and reuses unchanged massive analysis', async () => {
  let childActive = 0, peak = 0, main = 0;
  const reads = [], summaries = { main: { stepCount: 5000, status: 1 } };
  for (let i = 0; i < 14; i++) summaries['c' + i] = { summary: 'child ' + i, stepCount: 2, status: 1,
    lastModifiedTime: { seconds: 1, nanos: 1 }, trajectoryMetadata: { parentConversationId: 'main' } };
  const svc = { async getCascadeTrajectory({ cascadeId }) {
    if (cascadeId === 'main') main++;
    else {
      reads.push(cascadeId); peak = Math.max(peak, ++childActive);
      await new Promise((resolve) => setImmediate(resolve)); childActive--;
    }
    return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
  } };
  const { runtime, advance } = rendererHarness({ svc, summaries });
  const data = await runtime.fetchActiveConvo('main');
  assert.equal(peak, 2);
  assert.equal(reads.length, 12);
  assert.equal(Array.from(data.children, (c) => c.id).join(','), reads.join(','));
  assert.ok(data.children.every((c) => c.analysis.totalSteps === 2));
  advance(30000);
  assert.equal(await runtime.fetchActiveConvo('main'), data);
  assert.equal(main, 1, 'unchanged large idle analyses last beyond the normal TTL');
  summaries.c5.lastModifiedTime.nanos++;
  await runtime.fetchActiveConvo('main');
  assert.equal(main, 1, 'a child-only change must not cause an unchanged large parent to deserialize');
  assert.equal(reads.length, 13);
  assert.equal(reads.at(-1), 'c5');
  advance(100000);
  await runtime.fetchActiveConvo('main');
  assert.equal(main, 2, 'child-only updates do not extend the absolute parent lifetime');
});

test('overlapping full trajectory reads share only within a host service and release on error', async () => {
  let first = 0, second = 0;
  const svc = { async getCascadeTrajectory() {
    first++; await new Promise((r) => setImmediate(r)); throw Error('temporarily unavailable');
  } };
  const other = { async getCascadeTrajectory() { second++; return { trajectory: { steps: perfSteps() } }; } };
  const { runtime, hooks } = rendererHarness({ svc });
  const read = (h) => runtime.resolveTrajectoryPayload('same', {}, h, { allowTempStream: false });
  const [a, b, c] = await Promise.all([read(hooks), read(hooks), read({ svc: other })]);
  assert.equal(a, null); assert.equal(b, null);
  assert.equal(c.trajectory.steps.length, 2);
  assert.equal(first, 1); assert.equal(second, 1);
  await read(hooks);
  assert.equal(first, 2);
});

test('usage-core parses Connect-JSON chatModel metadata and interpolates multi-day timestamps', () => {
  const c0 = Date.UTC(2026, 11, 5, 10, 0, 0);
  const c1 = Date.UTC(2026, 11, 6, 10, 0, 0);
  const rec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        cascadeId: 'arch-1',
        steps: [],
        generatorMetadata: [
          {
            chatModel: {
              model: 'MODEL_PLACEHOLDER_M417',
              modelDisplayName: 'Gemini 4 Argon (High)',
              usage: { inputTokens: '1000', outputTokens: '200', cacheReadTokens: '3000', cacheWriteTokens: '0' },
            },
          },
          {
            chatModel: {
              model: 'MODEL_PLACEHOLDER_M417',
              modelDisplayName: 'Gemini 4 Argon (High)',
              usage: { inputTokens: '2000', outputTokens: '400', cacheReadTokens: '6000', cacheWriteTokens: '0' },
            },
          },
        ],
      },
    },
    { createdTime: new Date(c0).toISOString(), lastModifiedTime: new Date(c1).toISOString(), stepCount: 12000 },
    'arch-1'
  );
  assert.equal(rec.calls, 2);
  const dayKeys = Object.keys(rec.days).sort();
  assert.equal(dayKeys.length, 2, 'multi-day metadata-only conversation distributes across createdTime..lastModifiedTime');
  const total = Object.values(rec.days).reduce((acc, d) => acc + d.total, 0);
  assert.equal(total, 12600);
  assert.ok(rec.days[dayKeys[0]].models['Gemini 4 Argon (High)']);

  // Prototype-polluting model names normalize to 'unknown' safely
  const protoRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        cascadeId: 'proto-1',
        steps: [],
        generatorMetadata: [
          { chatModel: { modelDisplayName: '__proto__', usage: { inputTokens: '10', outputTokens: '5' } } },
          { chatModel: { modelDisplayName: 'constructor', usage: { inputTokens: '20', outputTokens: '5' } } },
        ],
      },
    },
    { lastModifiedTime: new Date(c1).toISOString(), stepCount: 2 },
    'proto-1'
  );
  const protoDay = Object.values(protoRec.days)[0];
  assert.equal(protoDay.models.unknown.total, 40);
  assert.equal(({}).total, undefined);
});

test('persistent usage-cache.json merges deltas safely across restarts and listLocalConversationFiles never opens db contents', async (t) => {
  const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-usage-cache-')));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
  const cacheFile = path.join(tmpRoot, 'usage-cache.json');
  const convDir = path.join(tmpRoot, 'conversations');
  fs.mkdirSync(convDir, { recursive: true });

  const idA = '05da112f-21dc-4106-93a9-9972d604825c';
  const idB = '30ce55a6-03ff-42be-9dde-6fc1c92bd78a';
  // Write non-SQLite garbage bytes to verify listLocalConversationFiles ONLY reads directory metadata.
  fs.writeFileSync(path.join(convDir, idA + '.db'), 'not-a-sqlite-file');
  fs.writeFileSync(path.join(convDir, idB + '.pb'), 'not-a-protobuf');
  fs.writeFileSync(path.join(convDir, 'ignore-me.txt'), 'x');
  fs.writeFileSync(path.join(convDir, idA + '.db-wal'), 'wal');

  const files = cdp.listLocalConversationFiles(convDir);
  assert.deepEqual(files.map((f) => f.id).sort(), [idA, idB]);
  assert.ok(files.every((f) => f.mtimeSec > 0 && f.size > 0));

  const recA = {
    cascadeId: idA,
    stepCount: 17790,
    summaryStepCount: 17790,
    lastModifiedSec: 1796500000,
    subagent: false,
    calls: 5648,
    homeVersion: '17790|1796500000|1|false',
    days: {
      '2026-12-06': {
        calls: 5648, input: 1000, output: 200, cacheRead: 5000, cacheWrite: 0, total: 6200,
        hours: Array.from({ length: 24 }, (_, h) => (h === 10 ? 5648 : 0)),
        models: { 'Gemini 4 Argon (High)': { input: 1000, output: 200, cacheRead: 5000, cacheWrite: 0, total: 6200, calls: 5648 } },
      },
    },
  };
  await cdp.mergeAndSaveUsageCache({
    upsert: { [idA]: recA, __proto__: { polluted: true } },
  }, cacheFile);

  // Unversioned or stale deleted flag must NOT mark an active record deleted or trigger tombstone pruning.
  await cdp.mergeAndSaveUsageCache({
    deletedFlags: { [idA]: true, [idB]: true },
  }, cacheFile);
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.deleted, undefined, 'unversioned deleted=true must be rejected');
  await cdp.mergeAndSaveUsageCache({
    deletedFlags: { [idA]: { deleted: true, lastModifiedSec: recA.lastModifiedSec - 10, calls: recA.calls } },
  }, cacheFile);
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.deleted, undefined, 'stale deleted=true must be rejected');

  // Versioned deleted flag patch matching current revision applies only to existing keys and preserves counts.
  await cdp.mergeAndSaveUsageCache({
    deletedFlags: {
      [idA]: { deleted: true, lastModifiedSec: recA.lastModifiedSec, calls: recA.calls },
      [idB]: { deleted: true, lastModifiedSec: recA.lastModifiedSec, calls: 1 },
    },
  }, cacheFile);

  // Stale upsert (fewer calls / older lastModifiedSec) cannot downgrade newer disk record
  await cdp.mergeAndSaveUsageCache({
    upsert: { [idA]: { ...recA, calls: 5, lastModifiedSec: 1796400000 } },
  }, cacheFile);

  const loaded = cdp.readUsageCache(cacheFile);
  assert.deepEqual(Object.keys(loaded), [idA]);
  assert.equal(loaded[idA].deleted, true);
  assert.equal(loaded[idA].calls, 5648);
  assert.equal(({}).polluted, undefined);

  // Active (non-deleted) record with calls cannot be erased by stale removed[]
  await cdp.mergeAndSaveUsageCache({ deletedFlags: { [idA]: { deleted: false, lastModifiedSec: recA.lastModifiedSec, calls: recA.calls } } }, cacheFile);
  await cdp.mergeAndSaveUsageCache({ removed: [{ id: idA, lastModifiedSec: recA.lastModifiedSec, calls: recA.calls }] }, cacheFile);
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.calls, 5648);

  // Stale deletion in a full 2000-deleted cache cannot prune an active record into a tombstone
  const fullDeletedUpsert = {};
  for (let i = 0; i < 2000; i += 1) {
    const cid = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    fullDeletedUpsert[cid] = { ...recA, cascadeId: cid, lastModifiedSec: recA.lastModifiedSec + 100 + i, deleted: true };
  }
  await cdp.mergeAndSaveUsageCache({ upsert: fullDeletedUpsert }, cacheFile);
  await cdp.mergeAndSaveUsageCache({ deletedFlags: { [idA]: { deleted: true, lastModifiedSec: recA.lastModifiedSec - 1, calls: recA.calls } } }, cacheFile);
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.calls, 5648, 'stale deleted flag must not prune active record at 2000-deleted cap');
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.deleted, undefined);

  // Removing a deleted record with current revision records a tombstone so a stale upsert cannot resurrect it
  await cdp.mergeAndSaveUsageCache({ deletedFlags: { [idA]: { deleted: true, lastModifiedSec: recA.lastModifiedSec, calls: recA.calls } } }, cacheFile);
  await cdp.mergeAndSaveUsageCache({ removed: [{ id: idA, lastModifiedSec: recA.lastModifiedSec, calls: recA.calls }] }, cacheFile);
  assert.equal(Object.hasOwn(cdp.readUsageCache(cacheFile), idA), false);
  await cdp.mergeAndSaveUsageCache({ upsert: { [idA]: { ...recA, calls: 5 } } }, cacheFile);
  assert.equal(Object.hasOwn(cdp.readUsageCache(cacheFile), idA), false, 'stale upsert must not resurrect tombstoned record');
  // Genuinely newer timestamp clears tombstone and saves
  await cdp.mergeAndSaveUsageCache({ upsert: { [idA]: { ...recA, lastModifiedSec: recA.lastModifiedSec + 10 } } }, cacheFile);
  assert.equal(cdp.readUsageCache(cacheFile)[idA]?.calls, 5648);

  // Corrupt JSON on disk fails merge strictly without overwriting existing file contents
  const corruptFile = path.join(tmpRoot, 'corrupt-usage-cache.json');
  fs.writeFileSync(corruptFile, '{corrupt', 'utf8');
  await assert.rejects(() => cdp.mergeAndSaveUsageCache({ upsert: { [idA]: recA } }, corruptFile));
  assert.equal(fs.readFileSync(corruptFile, 'utf8'), '{corrupt', 'failed read must never overwrite disk cache');

  // Binding roundtrip over trusted CDP context (and rejection of arbitrary non-host route)
  const baseUrl = 'https://127.0.0.1:4123/';
  let frameUrl = baseUrl;
  const events = new Map();
  const evals = [];
  const session = {
    on: (name, cb) => events.set(name, cb),
    send: async (method, params) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'L1', url: frameUrl } } };
      evals.push(params.expression);
      return {};
    },
  };
  const trustedSource = cdp.trackBindingSource(session, { type: 'page', url: baseUrl, title: 'Antigravity', webSocketDebuggerUrl: 'fixture' });
  events.get('Runtime.executionContextCreated')({ context: { id: 3, uniqueId: 'u-3', auxData: { isDefault: true, frameId: 'main' } } });

  await cdp.handleUsageCacheBinding({
    msg: { action: 'usageCacheLoad', requestId: 'req-load-1' },
    session, executionContextId: 3, trustedSource, enabled: () => true,
    config: () => ({ homeLayout: 'studio' }),
    usageCacheFile: cacheFile, conversationsDir: convDir,
  });
  await cdp.handleUsageCacheBinding({
    msg: { action: 'listLocalConversations', requestId: 'req-list-1' },
    session, executionContextId: 3, trustedSource, enabled: () => true,
    config: () => ({ homeLayout: 'studio' }),
    usageCacheFile: cacheFile, conversationsDir: convDir,
  });
  // Disabling Studio Home blocks all usage-cache bridge operations (load, save, listLocal)
  for (const action of ['usageCacheLoad', 'usageCacheSave', 'listLocalConversations']) {
    await cdp.handleUsageCacheBinding({
      msg: { action, requestId: 'req-home-off-' + action, upsert: { [idB]: recA } },
      session, executionContextId: 3, trustedSource, enabled: () => true,
      config: () => ({ homeLayout: 'off' }),
      usageCacheFile: cacheFile, conversationsDir: convDir,
    });
  }
  frameUrl = 'https://127.0.0.1:4123/preview/untrusted';
  await cdp.handleUsageCacheBinding({
    msg: { action: 'usageCacheLoad', requestId: 'req-blocked' },
    session, executionContextId: 3, trustedSource, enabled: () => true,
    config: () => ({ homeLayout: 'studio' }),
    usageCacheFile: cacheFile, conversationsDir: convDir,
  });
  assert.equal(evals.length, 2);
  assert.match(evals[0], /onUsageCacheResult/);
  assert.match(evals[0], new RegExp(idA));
  assert.match(evals[1], new RegExp(idB));
  assert.equal(Object.hasOwn(cdp.readUsageCache(cacheFile), idB), false, 'disabled Home must not persist writes');
});

test('disabling homeLayout stops renderer usage-cache loads, inspector writes, and cancels pending persistence', async () => {
  const bridgeCalls = [];
  const storage = new Map();
  const svc = {
    async getCascadeTrajectory() {
      return { trajectory: { steps: perfSteps(), generatorMetadata: [perfGM()] } };
    },
  };
  const h = rendererHarness({
    svc,
    summaries: { active1: { stepCount: 2, lastModifiedTime: { seconds: 1796600100 } } },
    storage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    usage: usageCore,
    cfg: { homeLayout: 'off', binding: '__agCsTestUsage' },
    win: { __agCsTestUsage: (raw) => bridgeCalls.push(JSON.parse(raw)) },
  });
  await h.runtime.ensurePersistentUsageCacheLoaded();
  await h.runtime.refreshLocalConversationFiles(true);
  await h.runtime.fetchActiveConvo('active1');
  assert.equal(bridgeCalls.length, 0, 'homeLayout=off must never call usageCacheLoad/Save/listLocal');
  assert.equal(storage.size, 0, 'homeLayout=off must not write localStorage usage rollup');
});

test('nonempty partial Home summary preserves active local (incomplete scan) and cloud (even after complete local scan) records at 2000-deleted cap', async () => {
  const activeLocalId = '11111111-1111-4111-8111-111111111111';
  const activeCloudId = '33333333-3333-4333-8333-333333333333';
  const unrelatedId = '22222222-2222-4222-8222-222222222222';
  const baseRec = {
    stepCount: 20,
    summaryStepCount: 20,
    lastModifiedSec: 1796600000,
    subagent: false,
    calls: 12,
    days: { '2026-12-07': { calls: 12, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150, hours: Array(24).fill(0), models: {} } },
  };
  const disk = {
    [activeLocalId]: { ...baseRec, cascadeId: activeLocalId },
    [activeCloudId]: { ...baseRec, cascadeId: activeCloudId, cloud: true },
  };
  for (let i = 0; i < 2000; i += 1) {
    const cid = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    disk[cid] = { ...baseRec, cascadeId: cid, lastModifiedSec: 1796600100 + i, deleted: true };
  }
  const savedDeltas = [];
  let loadedCount = 0;
  let rt = null;
  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: { [unrelatedId]: { stepCount: 1, lastModifiedTime: { seconds: 1796600500 } } },
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsPartialCheck' },
    win: {
      __agCsPartialCheck: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          loadedCount += 1;
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: disk }));
        } else if (msg.action === 'listLocalConversations') {
          queueMicrotask(() => rt?.onUsageCacheResult({
            requestId: msg.requestId, action: 'listLocal', ok: true, complete: true,
            files: [{ id: activeLocalId, mtimeSec: 1796600000, size: 1024 }],
          }));
        } else if (msg.action === 'usageCacheSave') {
          savedDeltas.push(msg);
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: Object.keys(disk).length }));
        }
      },
    },
  });
  rt = h.runtime;
  // Intentionally leave cloudOnlyCascadeIds empty to verify cold-restart cloud detection via persisted rec.cloud.
  // Also verify sanitizeUsageCacheRecord and disk upsert preserve cloud=true even when an unhydrated window upserts without cloud metadata.
  const tmpCloudDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-cloud-cache-'));
  try {
    const tmpCloudFile = path.join(tmpCloudDir, 'usage-cache.json');
    await cdp.mergeAndSaveUsageCache({ upsert: { [activeCloudId]: disk[activeCloudId] } }, tmpCloudFile);
    assert.equal(cdp.readUsageCache(tmpCloudFile)[activeCloudId]?.cloud, true, 'disk cache must preserve cloud=true');
    await cdp.mergeAndSaveUsageCache({
      upsert: { [activeCloudId]: { ...baseRec, cascadeId: activeCloudId, lastModifiedSec: 1796600050, calls: 15 } },
    }, tmpCloudFile);
    const mergedCloud = cdp.readUsageCache(tmpCloudFile)[activeCloudId];
    assert.equal(mergedCloud?.calls, 15);
    assert.equal(mergedCloud?.cloud, true, 'disk upsert without cloud metadata must preserve existing cloud=true');
  } finally {
    fs.rmSync(tmpCloudDir, { recursive: true, force: true });
  }

  // 1. Before local directory scan completes: neither active local nor active cloud record may be marked deleted
  await h.runtime.refreshUsageRollup(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(loadedCount, 1, 'persistent usage cache must actually load before checking deletion gate');
  assert.ok(h.runtime.usageRecords.has(activeLocalId), 'active local record must be loaded into usageRecords');
  assert.ok(h.runtime.usageRecords.has(activeCloudId), 'active cloud record must be loaded into usageRecords');
  assert.equal(h.runtime.usageRecords.get(activeLocalId).deleted, undefined, 'local record stays active while local inventory is incomplete');
  assert.equal(h.runtime.usageRecords.get(activeCloudId).deleted, undefined, 'cloud record stays active under partial summary');

  // 2. Refresh cloud record via recordActiveUsage WITHOUT cloud metadata, then run complete local scan + partial summary
  h.runtime.recordActiveUsage(
    activeCloudId,
    { ...baseRec, cascadeId: activeCloudId, lastModifiedSec: 1796600060, calls: 16 },
    { stepCount: 24, lastModifiedTime: { seconds: 1796600060 } }
  );
  assert.equal(h.runtime.usageRecords.get(activeCloudId)?.cloud, true, 'renderer usage update without cloud metadata must carry forward cloud=true');
  assert.ok(h.runtime.usageRecords.get(activeCloudId)?.homeVersion?.endsWith('|true'));

  // 3. Even after a complete local directory scan finishes: absent cloud record must STILL stay active
  await h.runtime.refreshLocalConversationFiles(true);
  await h.runtime.refreshUsageRollup(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.runtime.usageRecords.get(activeLocalId).deleted, undefined, 'local record present on disk stays active');
  assert.equal(h.runtime.usageRecords.get(activeCloudId).deleted, undefined, 'cloud record stays active after refresh without cloud metadata + complete local inventory');
  const emittedDelete = savedDeltas.some((d) =>
    d.deletedFlags && (Object.hasOwn(d.deletedFlags, activeLocalId) || Object.hasOwn(d.deletedFlags, activeCloudId))
  );
  assert.equal(emittedDelete, false, 'partial summary must never emit deletedFlags for active local or cloud records');

  // 4. Refresh BEFORE hydration (same revision without cloud metadata) -> hydrate -> complete local scan + partial summary
  const tmpPreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-pre-hydrate-'));
  try {
    const preFile = path.join(tmpPreDir, 'usage-cache.json');
    await cdp.mergeAndSaveUsageCache({ upsert: disk }, preFile);
    let rt2 = null;
    const h2 = rendererHarness({
      svc: { async getCascadeTrajectory() { return null; } },
      summaries: { [unrelatedId]: { stepCount: 1, lastModifiedTime: { seconds: 1796600500 } } },
      usage: usageCore,
      cfg: { homeLayout: 'studio', binding: '__agCsPreHydrate' },
      win: {
        __agCsPreHydrate: (raw) => {
          const msg = JSON.parse(raw);
          queueMicrotask(async () => {
            if (msg.action === 'usageCacheLoad') {
              rt2?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: cdp.readUsageCache(preFile) });
            } else if (msg.action === 'listLocalConversations') {
              rt2?.onUsageCacheResult({
                requestId: msg.requestId, action: 'listLocal', ok: true, complete: true,
                files: [{ id: activeLocalId, mtimeSec: 1796600000, size: 1024 }],
              });
            } else if (msg.action === 'usageCacheSave') {
              const r = await cdp.mergeAndSaveUsageCache(msg, preFile);
              rt2?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: r.ok, count: r.count });
            }
          });
        },
      },
    });
    rt2 = h2.runtime;
    // Unhydrated window refreshes activeCloudId WITHOUT cloud metadata
    h2.runtime.recordActiveUsage(
      activeCloudId,
      { ...baseRec, cascadeId: activeCloudId, lastModifiedSec: 1796600080, calls: 18 },
      { stepCount: 25, lastModifiedTime: { seconds: 1796600080 } }
    );
    await new Promise((r) => setTimeout(r, 25));
    // Now hydrate the same revision from disk (which preserved cloud=true), scan local files, and run partial summary
    await h2.runtime.ensurePersistentUsageCacheLoaded();
    assert.equal(h2.runtime.usageRecords.get(activeCloudId)?.cloud, true, 'hydration must merge cloud=true even when timestamp/calls match');
    await h2.runtime.refreshLocalConversationFiles(true);
    await h2.runtime.refreshUsageRollup(true);
    await new Promise((r) => setTimeout(r, 25));
    const finalDisk = cdp.readUsageCache(preFile);
    assert.equal(finalDisk[activeCloudId]?.cloud, true, 'cloud record survives on disk after pre-hydration refresh + partial summary');
    assert.equal(finalDisk[activeCloudId]?.deleted, undefined);
    // Direct disk merge must also reject inferred deletion/removal of known cloud records
    await cdp.mergeAndSaveUsageCache({
      deletedFlags: { [activeCloudId]: { deleted: true, lastModifiedSec: 1796600080, calls: 18 } },
      removed: [{ id: activeCloudId, lastModifiedSec: 1796600080, calls: 18 }],
    }, preFile);
    assert.equal(cdp.readUsageCache(preFile)[activeCloudId]?.deleted, undefined, 'disk merge rejects inferred cloud deletion/removal');
  } finally {
    fs.rmSync(tmpPreDir, { recursive: true, force: true });
  }
});

test('renderer hydrates from persistent usage-cache.json across port changes and syncs orphan/large db via light metadata RPC', async () => {
  const orphanId = '30ce55a6-03ff-42be-9dde-6fc1c92bd78a';
  const persistedId = '05da112f-21dc-4106-93a9-9972d604825c';
  const disk = {
    [persistedId]: {
      cascadeId: persistedId,
      stepCount: 50,
      summaryStepCount: 50,
      lastModifiedSec: 1796550000,
      subagent: false,
      calls: 10,
      homeVersion: '50|1796550000|1|false',
      days: {
        '2026-12-06': {
          calls: 10, input: 500, output: 100, cacheRead: 1000, cacheWrite: 0, total: 1600,
          hours: Array.from({ length: 24 }, (_, h) => (h === 12 ? 10 : 0)),
          models: { 'Gemini 4': { input: 500, output: 100, cacheRead: 1000, cacheWrite: 0, total: 1600, calls: 10 } },
        },
      },
    },
  };
  const savedPayloads = [];
  const lightCalls = [];
  const fullCalls = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fullCalls.push(cascadeId);
      throw new Error('must not call full getCascadeTrajectory on orphan/large db');
    },
    async getCascadeTrajectoryGeneratorMetadata({ cascadeId, pageToken }) {
      lightCalls.push([cascadeId, pageToken || '']);
      if (!pageToken) {
        return {
          generatorMetadata: [
            {
              chatModel: {
                modelDisplayName: 'Gemini 4 Argon (High)',
                usage: { inputTokens: '4000', outputTokens: '500', cacheReadTokens: '10000', cacheWriteTokens: '0' },
              },
            },
          ],
          nextPageToken: 'p2',
        };
      }
      return {
        generatorMetadata: [
          {
            chatModel: {
              modelDisplayName: 'Gemini 4 Argon (High)',
              usage: { inputTokens: '2000', outputTokens: '300', cacheReadTokens: '5000', cacheWriteTokens: '0' },
            },
          },
        ],
      };
    },
  };
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const { document, localStorage: storage } = sandbox;
  const visibility = new EventTarget();
  document.addEventListener = visibility.addEventListener.bind(visibility);
  document.removeEventListener = visibility.removeEventListener.bind(visibility);
  const home = body.appendChild(document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const usage = {
    ...usageCore,
    aggregateUsageRollup: (...args) => usageCore.aggregateUsageRollup(...args, new Date(Date.UTC(2026, 11, 6, 12, 30))),
  };
  let runtimeRef = null;
  const mockWin = {
    __agClaudeStudioSetting: (raw) => {
      const msg = JSON.parse(raw);
      queueMicrotask(() => {
        if (msg.action === 'usageCacheLoad') {
          runtimeRef?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: disk });
        } else if (msg.action === 'listLocalConversations') {
          runtimeRef?.onUsageCacheResult({
            requestId: msg.requestId, action: 'listLocal', ok: true,
            files: [{ id: orphanId, mtimeSec: 1796560000, size: 324 * 1024 * 1024 }],
          });
        } else if (msg.action === 'usageCacheSave') {
          savedPayloads.push(msg);
          runtimeRef?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: Object.keys(msg.upsert || {}).length });
        }
      });
    },
  };
  const { runtime } = rendererHarness({ svc, summaries: {}, storage, usage, dom: document, win: mockWin });
  runtime.cfg.binding = '__agClaudeStudioSetting';
  runtimeRef = runtime;
  // Fresh port: localStorage is empty, but usage-cache.json hydrates persistedId and discovers orphanId!
  runtime.syncGreeting(true);
  await waitForHistory(() => runtime.usageRecords.has(persistedId));
  const btn = () => runtime.panelEl?.querySelector('.ag-cs-home-history-sync');
  await waitForHistory(() => btn()?.textContent === 'Sync history (1)');
  assert.deepEqual(fullCalls, [], 'passive Home refresh never reads orphan local db');

  // Manual click syncs orphanId via paginated light metadata RPC and persists delta via usageCacheSave!
  btn().dispatch('click');
  await waitForHistory(() => runtime.usageRecords.has(orphanId) && savedPayloads.some((p) => p.upsert?.[orphanId]));
  assert.deepEqual(lightCalls, [[orphanId, ''], [orphanId, 'p2']]);
  assert.deepEqual(fullCalls, []);
  assert.equal(runtime.usageRecords.get(orphanId).calls, 2);
  assert.equal(runtime.usageRecords.get(orphanId).orphanLocal, true);
});

test('P1-03: cloud invariant clears stale deleted flag on hydration/Node cache and survives >2000 deleted pruning on both sides', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-cloud-inv-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cacheFile = path.join(tmpDir, 'usage-cache.json');
  const cloudId = '44444444-4444-4444-8444-444444444444';
  const baseDay = { '2026-12-08': { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150, hours: Array(24).fill(0), models: {} } };

  // 1. Node side: legacy corrupt disk file with { cloud: true, deleted: true } + >2000 deleted records
  const rawDisk = {
    schemaVersion: 1,
    updatedAt: Date.now(),
    conversations: {
      [cloudId]: {
        cascadeId: cloudId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 2,
        subagent: false, calls: 1, cloud: true, deleted: true, homeVersion: '|2|1|false', days: baseDay,
      },
    },
    tombstones: {},
  };
  for (let i = 0; i < 2005; i += 1) {
    const cid = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    rawDisk.conversations[cid] = {
      cascadeId: cid, stepCount: 5, summaryStepCount: 5, lastModifiedSec: 100 + i,
      subagent: false, calls: 1, deleted: true, days: baseDay,
    };
  }
  fs.writeFileSync(cacheFile, JSON.stringify(rawDisk), 'utf8');

  // sanitizeUsageCacheRecord / readUsageCache strips deleted from cloud records immediately
  const sanitizedCloud = cdp.readUsageCache(cacheFile)[cloudId];
  assert.equal(sanitizedCloud?.cloud, true);
  assert.equal(sanitizedCloud?.deleted, undefined);
  assert.equal(sanitizedCloud?.homeVersion, '|2|1|true');

  // Trigger Node capacity pruning (>2000 deleted): cloud record with earliest timestamp (2) MUST survive!
  await cdp.mergeAndSaveUsageCache({
    upsert: {
      [cloudId]: {
        cascadeId: cloudId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 2,
        subagent: false, calls: 1, deleted: true, days: baseDay,
      },
    },
  }, cacheFile);
  const afterNodePrune = cdp.readUsageCache(cacheFile);
  assert.equal(afterNodePrune[cloudId]?.cloud, true, 'Node upsert merge must preserve cloud=true');
  assert.equal(afterNodePrune[cloudId]?.deleted, undefined, 'Node upsert merge must clear deleted on cloud record');
  const nodeDeletedCount = Object.values(afterNodePrune).filter((r) => r.deleted).length;
  assert.equal(nodeDeletedCount, 2000, 'Node cap prunes only non-cloud deleted records down to 2000');

  // 2. Renderer side: localStorage holds { lastModifiedSec: 2, calls: 1, deleted: true } (no cloud flag)
  //    and disk holds { lastModifiedSec: 2, calls: 1, cloud: true } (exact tie in revision) + 2005 deleted records.
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  const lsSeed = {
    [cloudId]: {
      cascadeId: cloudId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 2,
      subagent: false, calls: 1, deleted: true, homeVersion: '10|2|1|false', days: baseDay,
    },
  };
  for (let i = 0; i < 2005; i += 1) {
    const cid = `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    lsSeed[cid] = {
      cascadeId: cid, stepCount: 5, summaryStepCount: 5, lastModifiedSec: 500 + i,
      subagent: false, calls: 1, deleted: true, days: baseDay,
    };
  }
  storage.setItem(rollupKey, JSON.stringify(lsSeed));

  const savedCalls = [];
  let rt = null;
  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: { alive: { stepCount: 1, lastModifiedTime: { seconds: 9999 } } },
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsCloudInv' },
    win: {
      __agCsCloudInv: (raw) => {
        const msg = JSON.parse(raw);
        queueMicrotask(() => {
          if (msg.action === 'usageCacheLoad') {
            rt?.onUsageCacheResult({
              requestId: msg.requestId,
              action: 'load',
              ok: true,
              records: {
                [cloudId]: {
                  cascadeId: cloudId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 2,
                  subagent: false, calls: 1, cloud: true, days: baseDay,
                },
              },
              tombstones: {},
            });
          } else if (msg.action === 'listLocalConversations') {
            rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'listLocal', ok: true, complete: true, files: [] });
          } else if (msg.action === 'usageCacheSave') {
            savedCalls.push(msg);
            rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: 1 });
          }
        });
      },
    },
  });
  rt = h.runtime;

  await h.runtime.ensurePersistentUsageCacheLoaded();
  await new Promise((r) => setTimeout(r, 20));
  const hydrated = h.runtime.usageRecords.get(cloudId);
  assert.equal(hydrated?.cloud, true, 'hydration must promote local record to cloud=true');
  assert.equal(hydrated?.deleted, undefined, 'hydration must clear stale deleted flag on cloud record');
  assert.equal(hydrated?.homeVersion, '10|2|1|true');
  const persistedLs = JSON.parse(storage.getItem(rollupKey));
  assert.equal(persistedLs[cloudId]?.cloud, true, 'cleaned cloud record persisted to localStorage');
  assert.equal(persistedLs[cloudId]?.deleted, undefined, 'stale deleted flag cleared in localStorage');
  assert.ok(savedCalls.some((m) => m.upsert?.[cloudId]?.cloud === true && m.upsert?.[cloudId]?.deleted === undefined),
    'cleanup of stale deleted flag on cloud record is persisted via usageCacheSave');

  // Complete local scan + rollup pruning (>2000 deleted records): cloud record survives renderer pruning too!
  await h.runtime.refreshLocalConversationFiles(true);
  await h.runtime.refreshUsageRollup(true);
  assert.ok(h.runtime.usageRecords.has(cloudId), 'cloud record with oldest timestamp survives renderer >2000 deleted pruning');
  assert.equal(h.runtime.usageRecords.get(cloudId)?.deleted, undefined);
  const rendererDeletedCount = Array.from(h.runtime.usageRecords.values()).filter((r) => r?.deleted).length;
  assert.equal(rendererDeletedCount, 2000);
});

test('P2-01 & P2-02: hydration respects lastModifiedSec over older higher calls and evicts tombstoned localStorage records', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-tomb-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cacheFile = path.join(tmpDir, 'usage-cache.json');
  const newerLocalId = '55555555-5555-4555-8555-555555555555';
  const tombEvictId = '66666666-6666-4666-8666-666666666666';
  const tombNewerKeepId = '77777777-7777-4777-8777-777777777777';
  const baseDay = (calls, total) => ({ '2026-12-08': { calls, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, hours: Array(24).fill(0), models: {} } });

  // Prepare disk cache with older/higher-calls record and two tombstones
  await cdp.mergeAndSaveUsageCache({
    upsert: {
      [newerLocalId]: { cascadeId: newerLocalId, lastModifiedSec: 90, calls: 4, days: baseDay(4, 400) },
      [tombEvictId]: { cascadeId: tombEvictId, lastModifiedSec: 500, calls: 2, deleted: true, days: baseDay(2, 200) },
      [tombNewerKeepId]: { cascadeId: tombNewerKeepId, lastModifiedSec: 500, calls: 2, deleted: true, days: baseDay(2, 200) },
    },
  }, cacheFile);
  await cdp.mergeAndSaveUsageCache({
    removed: [
      { id: tombEvictId, lastModifiedSec: 500, calls: 2 },
      { id: tombNewerKeepId, lastModifiedSec: 500, calls: 2 },
    ],
  }, cacheFile);

  // Verify handleUsageCacheBinding returns tombstones in usageCacheLoad response
  const baseUrl = 'https://127.0.0.1:4124/';
  const events = new Map();
  let capturedReply = null;
  const session = {
    on: (name, cb) => events.set(name, cb),
    send: async (method, params) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'L1', url: baseUrl } } };
      const m = /onUsageCacheResult\?\.\((.*)\)$/.exec(params.expression);
      if (m) capturedReply = JSON.parse(m[1]);
      return {};
    },
  };
  const trustedSource = cdp.trackBindingSource(session, { type: 'page', url: baseUrl, title: 'Antigravity', webSocketDebuggerUrl: 'fixture' });
  events.get('Runtime.executionContextCreated')({ context: { id: 1, uniqueId: 'u-1', auxData: { isDefault: true, frameId: 'main' } } });
  await cdp.handleUsageCacheBinding({
    msg: { action: 'usageCacheLoad', requestId: 'req-tomb-1' },
    session, executionContextId: 1, trustedSource, enabled: () => true,
    config: () => ({ homeLayout: 'studio' }),
    usageCacheFile: cacheFile, conversationsDir: tmpDir,
  });
  assert.equal(capturedReply?.ok, true);
  assert.equal(capturedReply?.tombstones?.[tombEvictId], 500, 'usageCacheLoad must propagate disk tombstones');
  assert.equal(capturedReply?.tombstones?.[tombNewerKeepId], 500);

  // Seed renderer localStorage with newerLocalId (mod=100, calls=3), stale tombEvictId (mod=500), and newer tombNewerKeepId (mod=600)
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  storage.setItem(rollupKey, JSON.stringify({
    [newerLocalId]: { cascadeId: newerLocalId, lastModifiedSec: 100, calls: 3, days: baseDay(3, 300) },
    [tombEvictId]: { cascadeId: tombEvictId, lastModifiedSec: 500, calls: 2, days: baseDay(2, 200) },
    [tombNewerKeepId]: { cascadeId: tombNewerKeepId, lastModifiedSec: 600, calls: 5, days: baseDay(5, 500) },
  }));

  let rt = null;
  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsTombHydrate' },
    win: {
      __agCsTombHydrate: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt?.onUsageCacheResult({
            requestId: msg.requestId,
            action: 'load',
            ok: true,
            records: capturedReply.records,
            tombstones: capturedReply.tombstones,
          }));
        }
      },
    },
  });
  rt = h.runtime;

  await h.runtime.ensurePersistentUsageCacheLoaded();
  assert.equal(h.runtime.usageRecords.get(newerLocalId)?.lastModifiedSec, 100, 'older disk record with more calls must NOT overwrite newer local record');
  assert.equal(h.runtime.usageRecords.get(newerLocalId)?.calls, 3);
  assert.equal(h.runtime.usageRecords.has(tombEvictId), false, 'disk tombstone must evict stale localStorage-only record');
  assert.equal(h.runtime.usageRecords.has(tombNewerKeepId), true, 'genuinely newer local record survives older tombstone');
  const lsAfter = JSON.parse(storage.getItem(rollupKey));
  assert.equal(Object.hasOwn(lsAfter, tombEvictId), false, 'evicted tombstoned record is also removed from localStorage');
  assert.equal(Object.hasOwn(lsAfter, tombNewerKeepId), true);
});

test('P2-03: failed or in-flight local scan never reuses stale localFilesComplete to mark conversations deleted', async () => {
  const existingId = '88888888-8888-4888-8888-888888888888';
  const newConvoId = '99999999-9999-4999-8999-999999999999';
  const baseDay = { '2026-12-08': { calls: 2, input: 200, output: 50, cacheRead: 0, cacheWrite: 0, total: 250, hours: Array(24).fill(0), models: {} } };

  let scanMode = 'ok-initial';
  let pendingScanResolve = null;
  let rt = null;
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const home = body.appendChild(sandbox.document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(sandbox.document.createElement('div')).setAttribute('data-testid', 'home-greeting');

  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: { [existingId]: { stepCount: 4, lastModifiedTime: { seconds: 1796600100 } } },
    storage: sandbox.localStorage,
    dom: sandbox.document,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsScanGuard' },
    win: {
      __agCsScanGuard: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: {}, tombstones: {} }));
        } else if (msg.action === 'listLocalConversations') {
          if (scanMode === 'ok-initial') {
            queueMicrotask(() => rt?.onUsageCacheResult({
              requestId: msg.requestId, action: 'listLocal', ok: true, complete: true,
              files: [{ id: existingId, mtimeSec: 1796600100, size: 1024 }],
            }));
          } else if (scanMode === 'fail') {
            queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'listLocal', ok: false }));
          } else if (scanMode === 'hold') {
            pendingScanResolve = (files) => rt?.onUsageCacheResult({
              requestId: msg.requestId, action: 'listLocal', ok: true, complete: true, files,
            });
          }
        } else if (msg.action === 'usageCacheSave') {
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: 1 }));
        }
      },
    },
  });
  rt = h.runtime;

  // 1. First scan succeeds completely with only existingId.
  await h.runtime.refreshLocalConversationFiles(true);
  // New conversation is recorded locally while absent from old inventory & partial summary.
  h.runtime.recordActiveUsage(
    newConvoId,
    { cascadeId: newConvoId, stepCount: 6, summaryStepCount: 6, lastModifiedSec: 1796600200, calls: 2, days: baseDay },
    { stepCount: 6, lastModifiedTime: { seconds: 1796600200 } }
  );

  // 2. Subsequent scan FAILS -> must invalidate previous localFilesComplete so newConvoId is NOT marked deleted!
  scanMode = 'fail';
  const okFail = await h.runtime.refreshLocalConversationFiles(true);
  assert.equal(okFail, false);
  await h.runtime.refreshUsageRollup(true);
  assert.equal(h.runtime.usageRecords.get(newConvoId)?.deleted, undefined, 'failed scan must not reuse stale complete flag for deletion');

  // 3. Re-entering Home while a new scan is IN-FLIGHT must NOT mark newConvoId deleted!
  scanMode = 'ok-initial';
  await h.runtime.refreshLocalConversationFiles(true);
  scanMode = 'hold';
  h.runtime.syncGreeting(false);
  h.runtime.syncGreeting(true);
  await h.runtime.refreshUsageRollup(true);
  assert.equal(h.runtime.usageRecords.get(newConvoId)?.deleted, undefined, 'in-flight scan on Home entry must block deletion inference');

  // 4. Once the held scan resolves as complete (without newConvoId), deletion reconciliation runs automatically without waiting for manual force.
  assert.ok(typeof pendingScanResolve === 'function');
  pendingScanResolve([{ id: existingId, mtimeSec: 1796600100, size: 1024 }]);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(h.runtime.usageRecords.get(newConvoId)?.deleted, true, 'completing fresh scan automatically triggers deletion reconciliation');
});

test('P2-04: toggling Home off and back on after failed save preserves and re-flushes uncommitted persistence deltas', async () => {
  const convoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const baseDay = { '2026-12-08': { calls: 3, input: 300, output: 100, cacheRead: 0, cacheWrite: 0, total: 400, hours: Array(24).fill(0), models: {} } };
  let saveShouldSucceed = false;
  let holdSave = false;
  let heldSaveReqId = null;
  const saveAttempts = [];
  let rt = null;
  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsTogglePersist' },
    win: {
      __agCsTogglePersist: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: {}, tombstones: {} }));
        } else if (msg.action === 'usageCacheSave') {
          saveAttempts.push(msg);
          if (holdSave) {
            heldSaveReqId = msg.requestId;
            return;
          }
          queueMicrotask(() => rt?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: saveShouldSucceed, count: 1 }));
        }
      },
    },
  });
  rt = h.runtime;

  // Hydrate once so persistentCacheLoaded === true
  await h.runtime.ensurePersistentUsageCacheLoaded();

  // Case A: save fails (returns ok: false), then user disables Home before retry fires, then re-enables Home.
  h.runtime.recordActiveUsage(
    convoId,
    { cascadeId: convoId, stepCount: 8, summaryStepCount: 8, lastModifiedSec: 1796600300, calls: 3, days: baseDay },
    { stepCount: 8, lastModifiedTime: { seconds: 1796600300 } }
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 1);

  // Disable Home while delta is waiting for retry
  h.runtime.cfg.homeLayout = 'off';
  h.runtime.cancelHomeUsageWork();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 1, 'no saves while Home is disabled');

  // Re-enable Home and allow save to succeed
  saveShouldSucceed = true;
  h.runtime.cfg.homeLayout = 'studio';
  await h.runtime.ensurePersistentUsageCacheLoaded();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 2, 're-enabling Home must re-flush preserved pending delta even when persistentCacheLoaded is already true');
  assert.equal(saveAttempts[1].upsert?.[convoId]?.calls, 3);

  // Case B: save is IN-FLIGHT when Home is toggled off -> cancelled bridge reply must requeue delta for next enable!
  holdSave = true;
  h.runtime.recordActiveUsage(
    convoId,
    { cascadeId: convoId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 1796600400, calls: 4, days: baseDay },
    { stepCount: 10, lastModifiedTime: { seconds: 1796600400 } }
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 3);
  assert.ok(heldSaveReqId, 'save request is in-flight');

  h.runtime.cfg.homeLayout = 'off';
  h.runtime.cancelHomeUsageWork();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 3, 'cancelling in-flight save while disabling Home emits no extra call');

  holdSave = false;
  saveShouldSucceed = true;
  h.runtime.cfg.homeLayout = 'studio';
  await h.runtime.ensurePersistentUsageCacheLoaded();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveAttempts.length, 4, 'in-flight cancelled delta must be requeued and flushed on Home re-enable');
  assert.equal(saveAttempts[3].upsert?.[convoId]?.calls, 4);
});

test('usage-cache persistence preserves forkParentId/ownDays and Home re-syncs stale pre-fix large fork records without lightOnly interpolation', async () => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-fork-dedup-')));
  try {
    const cacheFile = path.join(tmpDir, 'usage-cache.json');
    const parentId = 'parent-fork-source-11111111';
    const forkId = 'fork-child-target-22222222';
    const day1Sec = Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / 1000);
    const forkAtSec = Math.floor(Date.UTC(2026, 11, 9, 8, 51, 0) / 1000);
    const postForkSec = Math.floor(Date.UTC(2026, 11, 9, 10, 0, 0) / 1000);
    const d1 = usageCore.homeDayKey(new Date(day1Sec * 1000));
    const d2 = usageCore.homeDayKey(new Date(postForkSec * 1000));

    const parentRec = {
      cascadeId: parentId,
      stepCount: 1500,
      summaryStepCount: 1500,
      lastModifiedSec: forkAtSec,
      subagent: false,
      calls: 1,
      homeVersion: `1500|${forkAtSec}:0|1|false`,
      days: {
        [d1]: { calls: 1, input: 1000, output: 200, cacheRead: 9000, cacheWrite: 0, total: 10200, hours: new Array(24).fill(0), models: {} },
      },
    };
    const stalePreFixFork = {
      cascadeId: forkId,
      stepCount: 1502,
      summaryStepCount: 1502,
      lastModifiedSec: postForkSec,
      subagent: false,
      calls: 2,
      homeVersion: `1502|${postForkSec}:0|1|false`,
      days: {
        [d1]: { calls: 1, input: 1000, output: 200, cacheRead: 9000, cacheWrite: 0, total: 10200, hours: new Array(24).fill(0), models: {} },
        [d2]: { calls: 1, input: 500, output: 100, cacheRead: 4400, cacheWrite: 0, total: 5000, hours: new Array(24).fill(0), models: {} },
      },
    };
    await cdp.mergeAndSaveUsageCache({ upsert: { [parentId]: parentRec, [forkId]: stalePreFixFork } }, cacheFile);

    // Upgraded fork record at the same lastModifiedSec/calls replaces pre-fix record, while stale pre-fix record cannot strip ownDays.
    const upgradedFork = {
      ...stalePreFixFork,
      forkParentId: parentId,
      ownCalls: 1,
      ownDays: {
        [d2]: { calls: 1, input: 500, output: 100, cacheRead: 4400, cacheWrite: 0, total: 5000, hours: new Array(24).fill(0), models: {} },
      },
    };
    await cdp.mergeAndSaveUsageCache({ upsert: { [forkId]: upgradedFork } }, cacheFile);
    let onDisk = cdp.readUsageCache(cacheFile);
    assert.equal(onDisk[forkId].forkParentId, parentId);
    assert.equal(onDisk[forkId].ownCalls, 1);
    assert.equal(onDisk[forkId].ownDays[d2].total, 5000);
    assert.equal(onDisk[forkId].ownDays[d1], undefined);

    await cdp.mergeAndSaveUsageCache({ upsert: { [forkId]: stalePreFixFork } }, cacheFile);
    onDisk = cdp.readUsageCache(cacheFile);
    assert.equal(onDisk[forkId].forkParentId, parentId, 'stale pre-fix payload must not strip forkParentId/ownDays');
    assert.equal(onDisk[forkId].ownDays[d2].total, 5000);

    // Runtime: stale pre-fix large fork (>1000 steps) is flagged unsynced and manual sync uses full trajectory (not lightOnly) to compute ownDays.
    const lightCalls = [];
    const fullCalls = [];
    const svc = {
      async getCascadeTrajectoryGeneratorMetadata({ cascadeId }) {
        lightCalls.push(cascadeId);
        return { generatorMetadata: [] };
      },
      async getCascadeTrajectory({ cascadeId }) {
        fullCalls.push(cascadeId);
        return {
          trajectory: {
            steps: [
              { metadata: { createdAt: { seconds: String(day1Sec), nanos: 0 } } },
              { metadata: { createdAt: { seconds: String(postForkSec), nanos: 0 } } },
            ],
            generatorMetadata: [
              { stepIndices: [0], chatModel: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '1000', outputTokens: '200', cacheReadTokens: '9000', cacheWriteTokens: '0' } } },
              { stepIndices: [1], chatModel: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '500', outputTokens: '100', cacheReadTokens: '4400', cacheWriteTokens: '0' } } },
            ],
          },
        };
      },
    };
    const summaries = {
      [parentId]: { stepCount: 1500, createdTime: { seconds: String(day1Sec) }, lastModifiedTime: { seconds: String(forkAtSec), nanos: 0 }, status: 1 },
      [forkId]: { stepCount: 1502, forkParentConversationId: parentId, createdTime: { seconds: String(forkAtSec) }, lastModifiedTime: { seconds: String(postForkSec), nanos: 0 }, status: 1 },
    };
    const { sandbox, body } = createPassiveQuotaSandbox({});
    const { document, localStorage: storage } = sandbox;
    const visibility = new EventTarget();
    document.addEventListener = visibility.addEventListener.bind(visibility);
    document.removeEventListener = visibility.removeEventListener.bind(visibility);
    const home = body.appendChild(document.createElement('div'));
    home.className = 'agy-home';
    home.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');
    const diskInit = { [parentId]: parentRec, [forkId]: stalePreFixFork };
    let runtimeRef = null;
    const mockWin = {
      __agClaudeStudioSetting: (raw) => {
        const msg = JSON.parse(raw);
        queueMicrotask(() => {
          if (msg.action === 'usageCacheLoad') {
            runtimeRef?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: diskInit });
          } else if (msg.action === 'listLocalConversations') {
            runtimeRef?.onUsageCacheResult({ requestId: msg.requestId, action: 'listLocal', ok: true, complete: true, files: [] });
          } else if (msg.action === 'usageCacheSave') {
            runtimeRef?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: Object.keys(msg.upsert || {}).length });
          }
        });
      },
    };
    const { runtime } = rendererHarness({ svc, summaries, storage, usage: usageCore, dom: document, win: mockWin });
    runtime.cfg.binding = '__agClaudeStudioSetting';
    runtimeRef = runtime;
    runtime.syncGreeting(true);
    const btn = () => runtime.panelEl?.querySelector('.ag-cs-home-history-sync');
    await waitForHistory(() => btn()?.textContent === 'Sync history (1)');
    btn().dispatch('click');
    await waitForHistory(() => runtime.usageRecords.get(forkId)?.forkParentId === parentId);
    assert.deepEqual(lightCalls, [], 'large forked conversation must skip timestamp-less lightOnly RPC');
    assert.deepEqual(fullCalls, [forkId]);
    const agg = usageCore.aggregateUsageRollup(Array.from(runtime.usageRecords.values()), 'all', 0.0, true, new Date(postForkSec * 1000));
    assert.equal(agg.tokens, 15200, 'deduplicated Home total equals parent (10200) + post-fork own usage (5000)');
    assert.equal(agg.calls, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1-1: sanitizeUsageCacheRecord drops orphan ownDays without forkParentId and cache merges guard lastModifiedSec and calls', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-fork-guard-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cacheFile = path.join(tmpDir, 'usage-cache.json');
  const mkDay = (calls, total) => ({
    '2026-12-09': { calls, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, hours: Array(24).fill(0), models: {} },
  });

  // 1. Orphan ownDays/ownCalls without valid forkParentId are stripped by sanitizeUsageCacheRecord
  const orphanId = 'orphan-own-days-11111111';
  const selfRefId = 'self-ref-fork-22222222';
  await cdp.mergeAndSaveUsageCache({
    upsert: {
      [orphanId]: { cascadeId: orphanId, lastModifiedSec: 100, calls: 2, days: mkDay(2, 200), ownCalls: 1, ownDays: mkDay(1, 100) },
      [selfRefId]: { cascadeId: selfRefId, forkParentId: selfRefId, lastModifiedSec: 100, calls: 2, days: mkDay(2, 200), ownCalls: 1, ownDays: mkDay(1, 100) },
    },
  }, cacheFile);
  const sanitized = cdp.readUsageCache(cacheFile);
  assert.equal(sanitized[orphanId].forkParentId, undefined);
  assert.equal(sanitized[orphanId].ownDays, undefined, 'orphan ownDays without forkParentId must be dropped');
  assert.equal(sanitized[orphanId].ownCalls, undefined, 'orphan ownCalls without forkParentId must be dropped');
  assert.equal(sanitized[selfRefId].forkParentId, undefined);
  assert.equal(sanitized[selfRefId].ownDays, undefined, 'self-parent ownDays must be dropped');

  // 2. Node mergeAndSaveUsageCache: older or same-second fewer-calls record with ownDays NEVER overwrites newer/higher-calls record
  const guardOlderId = 'guard-older-33333333';
  const guardCallsId = 'guard-calls-44444444';
  const upgradeTieId = 'upgrade-tie-55555555';
  await cdp.mergeAndSaveUsageCache({
    upsert: {
      [guardOlderId]: { cascadeId: guardOlderId, lastModifiedSec: 200, calls: 3, days: mkDay(3, 300) },
      [guardCallsId]: { cascadeId: guardCallsId, lastModifiedSec: 200, calls: 5, days: mkDay(5, 500) },
      [upgradeTieId]: { cascadeId: upgradeTieId, lastModifiedSec: 200, calls: 3, days: mkDay(3, 300) },
    },
  }, cacheFile);
  await cdp.mergeAndSaveUsageCache({
    upsert: {
      [guardOlderId]: { cascadeId: guardOlderId, forkParentId: 'p1', lastModifiedSec: 190, calls: 3, days: mkDay(3, 300), ownCalls: 1, ownDays: mkDay(1, 100) },
      [guardCallsId]: { cascadeId: guardCallsId, forkParentId: 'p1', lastModifiedSec: 200, calls: 4, days: mkDay(4, 400), ownCalls: 1, ownDays: mkDay(1, 100) },
      [upgradeTieId]: { cascadeId: upgradeTieId, forkParentId: 'p1', lastModifiedSec: 200, calls: 3, days: mkDay(3, 300), ownCalls: 1, ownDays: mkDay(1, 100) },
    },
  }, cacheFile);
  const afterNode = cdp.readUsageCache(cacheFile);
  assert.equal(afterNode[guardOlderId].lastModifiedSec, 200, 'older ownDays payload must not overwrite newer record on disk');
  assert.equal(afterNode[guardOlderId].ownDays, undefined);
  assert.equal(afterNode[guardCallsId].calls, 5, 'same-second fewer-calls ownDays payload must not overwrite higher-calls record on disk');
  assert.equal(afterNode[guardCallsId].ownDays, undefined);
  assert.equal(afterNode[upgradeTieId].forkParentId, 'p1', 'exact tie with ownDays upgrades unsplit record on disk');
  assert.equal(afterNode[upgradeTieId].ownCalls, 1);

  // 3. Renderer hydration (ensurePersistentUsageCacheLoaded): older or fewer-calls disk ownDays never overwrites local record
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  storage.setItem(rollupKey, JSON.stringify({
    [guardOlderId]: { cascadeId: guardOlderId, lastModifiedSec: 200, calls: 3, days: mkDay(3, 300) },
    [guardCallsId]: { cascadeId: guardCallsId, lastModifiedSec: 200, calls: 5, days: mkDay(5, 500) },
    [upgradeTieId]: { cascadeId: upgradeTieId, lastModifiedSec: 200, calls: 3, days: mkDay(3, 300) },
  }));
  let rt = null;
  const h = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsForkHydrateGuard' },
    win: {
      __agCsForkHydrateGuard: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt?.onUsageCacheResult({
            requestId: msg.requestId,
            action: 'load',
            ok: true,
            records: {
              [guardOlderId]: { cascadeId: guardOlderId, forkParentId: 'p1', lastModifiedSec: 190, calls: 3, days: mkDay(3, 300), ownCalls: 1, ownDays: mkDay(1, 100) },
              [guardCallsId]: { cascadeId: guardCallsId, forkParentId: 'p1', lastModifiedSec: 200, calls: 4, days: mkDay(4, 400), ownCalls: 1, ownDays: mkDay(1, 100) },
              [upgradeTieId]: { cascadeId: upgradeTieId, forkParentId: 'p1', lastModifiedSec: 200, calls: 3, days: mkDay(3, 300), ownCalls: 1, ownDays: mkDay(1, 100) },
            },
            tombstones: {},
          }));
        }
      },
    },
  });
  rt = h.runtime;
  await h.runtime.ensurePersistentUsageCacheLoaded();
  assert.equal(h.runtime.usageRecords.get(guardOlderId)?.lastModifiedSec, 200, 'older disk record with ownDays must not overwrite newer local record');
  assert.equal(h.runtime.usageRecords.get(guardOlderId)?.ownDays, undefined);
  assert.equal(h.runtime.usageRecords.get(guardCallsId)?.calls, 5, 'same-second fewer-calls disk record with ownDays must not overwrite higher-calls local record');
  assert.equal(h.runtime.usageRecords.get(guardCallsId)?.ownDays, undefined);
  assert.equal(h.runtime.usageRecords.get(upgradeTieId)?.forkParentId, 'p1', 'exact-tie disk record with ownDays upgrades local record');
  assert.equal(h.runtime.usageRecords.get(upgradeTieId)?.ownCalls, 1);
});

test('P1-2: half-baked fork cache record triggers rescan when full trajectory arrives and stops retrying after bounded cap when timestamps stay missing', async () => {
  const parentId = 'parent-halfbaked-11111111';
  const recoverableForkId = 'fork-halfbaked-22222222';
  const untouchedForkId = 'fork-untouched-33333333';
  const timestamplessForkId = 'fork-nots-44444444';
  const nowSec = Math.floor(Date.now() / 1000);
  const preSec = nowSec - 7200;
  const forkSec = nowSec - 3600;
  const postSec = nowSec - 600;
  const dPost = usageCore.homeDayKey(new Date(postSec * 1000));
  const mkDay = (calls, total) => ({
    [dPost]: { calls, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, hours: Array(24).fill(0), models: {} },
  });

  const fullCalls = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fullCalls.push(cascadeId);
      if (cascadeId === recoverableForkId) {
        return {
          trajectory: {
            steps: [
              { metadata: { createdAt: { seconds: String(preSec), nanos: 0 } } },
              { metadata: { createdAt: { seconds: String(postSec), nanos: 0 } } },
            ],
            generatorMetadata: [
              { stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '1000', outputTokens: '0' } } },
              { stepIndices: [1], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '400', outputTokens: '0' } } },
            ],
          },
        };
      }
      if (cascadeId === timestamplessForkId) {
        return {
          trajectory: {
            steps: [],
            generatorMetadata: [
              { chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '600', outputTokens: '0' } } },
            ],
          },
        };
      }
      return null;
    },
  };

  const summaries = {
    [recoverableForkId]: {
      stepCount: 2,
      forkParentConversationId: parentId,
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
      status: 1,
    },
    [untouchedForkId]: {
      stepCount: 1,
      forkParentConversationId: parentId,
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(forkSec), nanos: 0 },
      status: 1,
    },
    [timestamplessForkId]: {
      stepCount: 1,
      forkParentConversationId: parentId,
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
      status: 1,
    },
  };

  const { sandbox, body } = createPassiveQuotaSandbox({});
  const { document, localStorage: storage } = sandbox;
  const home = body.appendChild(document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(document.createElement('div')).setAttribute('data-testid', 'home-greeting');

  // Seed localStorage with:
  // - recoverableForkId: half-baked (forkParentId set, ownDays === undefined, matching homeVersion)
  // - untouchedForkId: legitimately split with 0 post-fork calls (ownDays: {}, matching homeVersion)
  // - timestamplessForkId: half-baked (forkParentId set, ownDays === undefined, matching homeVersion)
  storage.setItem(rollupKey, JSON.stringify({
    [recoverableForkId]: {
      cascadeId: recoverableForkId,
      forkParentId: parentId,
      stepCount: 2,
      summaryStepCount: 2,
      lastModifiedSec: postSec,
      calls: 2,
      homeVersion: `2|${postSec}:0|1|false`,
      days: mkDay(2, 1400),
    },
    [untouchedForkId]: {
      cascadeId: untouchedForkId,
      forkParentId: parentId,
      stepCount: 1,
      summaryStepCount: 1,
      lastModifiedSec: forkSec,
      calls: 1,
      ownCalls: 0,
      ownDays: {},
      homeVersion: `1|${forkSec}:0|1|false`,
      days: mkDay(1, 1000),
    },
    [timestamplessForkId]: {
      cascadeId: timestamplessForkId,
      forkParentId: parentId,
      stepCount: 1,
      summaryStepCount: 1,
      lastModifiedSec: postSec,
      calls: 1,
      homeVersion: `1|${postSec}:0|1|false`,
      days: mkDay(1, 600),
    },
  }));

  const { runtime } = rendererHarness({ svc, summaries, storage, usage: usageCore, dom: document });
  runtime.syncGreeting(true);

  // First passive refresh triggered by syncGreeting(true) scans recoverableForkId (recovers ownDays)
  // and timestamplessForkId (attempt 1), while untouchedForkId (ownDays: {}) is NEVER rescanned.
  await waitForHistory(() => runtime.usageRecords.get(recoverableForkId)?.ownCalls === 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fullCalls.filter((id) => id === untouchedForkId).length, 0, 'legitimately split fork with ownDays: {} must not rescan');
  assert.equal(fullCalls.filter((id) => id === recoverableForkId).length, 1, 'half-baked fork rescans once and recovers ownDays');
  assert.equal(runtime.usageRecords.get(recoverableForkId)?.ownCalls, 1);
  assert.equal(runtime.usageRecords.get(recoverableForkId)?.ownDays?.[dPost]?.total, 400);
  assert.equal(fullCalls.filter((id) => id === timestamplessForkId).length, 1);

  // Second forced refresh: recoverableForkId is now current; timestamplessForkId takes attempt 2 (reaches cap).
  await runtime.refreshUsageRollup(true);
  assert.equal(fullCalls.filter((id) => id === recoverableForkId).length, 1);
  assert.equal(fullCalls.filter((id) => id === timestamplessForkId).length, 2);

  // Third & fourth forced refreshes: bounded cap stops further retries for timestamplessForkId,
  // and Sync history badge clears (0 unsynced).
  await runtime.refreshUsageRollup(true);
  await runtime.refreshUsageRollup(true);
  assert.equal(fullCalls.filter((id) => id === timestamplessForkId).length, 2, 'permanently timestamp-less fork must stop retrying after bounded cap');
  assert.equal(runtime.usageRecords.get(timestamplessForkId)?.ownDays, undefined);
  assert.equal(runtime.panelEl?.querySelector('.ag-cs-home-history-sync'), null, 'capped timestamp-less fork clears Sync history badge');
});

test('P1-03 & P2-03: recordActiveUsage/localStorage merge block freshness downgrades and 513 unsplit forks cap cleanly without thrashing', async () => {
  const forkId = 'fork-downgrade-guard-11111111';
  const callsId = 'calls-downgrade-guard-22222222';
  const tabMergeId = 'tab-merge-guard-33333333';
  const nowSec = Math.floor(Date.now() / 1000);
  const dKey = usageCore.homeDayKey(new Date(nowSec * 1000));
  const mkDay = (calls, total) => ({
    [dKey]: { calls, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, hours: Array(24).fill(0), models: {} },
  });

  // Part A: recordActiveUsage refuses to downgrade same-second split record or higher-calls record
  const { sandbox: { localStorage: storage } } = createPassiveQuotaSandbox({});
  const splitRec = {
    cascadeId: forkId,
    forkParentId: 'parent-a',
    stepCount: 5,
    summaryStepCount: 5,
    lastModifiedSec: nowSec,
    calls: 3,
    ownCalls: 1,
    homeVersion: `5|${nowSec}:0|1|false`,
    days: mkDay(3, 300),
    ownDays: mkDay(1, 100),
  };
  const higherCallsRec = {
    cascadeId: callsId,
    stepCount: 8,
    summaryStepCount: 8,
    lastModifiedSec: nowSec,
    calls: 5,
    homeVersion: `8|${nowSec}:0|1|false`,
    days: mkDay(5, 500),
  };
  storage.setItem(rollupKey, JSON.stringify({ [forkId]: splitRec, [callsId]: higherCallsRec }));

  const { runtime } = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
  });

  // Attempt to overwrite splitRec with same-second unsplit record via recordActiveUsage -> rejected
  runtime.recordActiveUsage(
    forkId,
    { cascadeId: forkId, stepCount: 5, summaryStepCount: 5, lastModifiedSec: nowSec, calls: 3, days: mkDay(3, 300) },
    { stepCount: 5, lastModifiedTime: { seconds: String(nowSec), nanos: 0 }, status: 1 }
  );
  assert.equal(runtime.usageRecords.get(forkId)?.forkParentId, 'parent-a', 'recordActiveUsage must not strip forkParentId/ownDays on same revision');
  assert.equal(runtime.usageRecords.get(forkId)?.ownCalls, 1);

  // Attempt to overwrite higherCallsRec with same-second fewer-calls record -> rejected
  runtime.recordActiveUsage(
    callsId,
    { cascadeId: callsId, stepCount: 8, summaryStepCount: 8, lastModifiedSec: nowSec, calls: 4, days: mkDay(4, 400) },
    { stepCount: 8, lastModifiedTime: { seconds: String(nowSec), nanos: 0 }, status: 1 }
  );
  assert.equal(runtime.usageRecords.get(callsId)?.calls, 5, 'recordActiveUsage must not downgrade higher-calls record on same revision');

  // Part B: cross-tab localStorage merge in saveUsageCache refuses to overwrite a fresher split record already in localStorage
  const lsParsed = JSON.parse(storage.getItem(rollupKey));
  lsParsed[tabMergeId] = {
    cascadeId: tabMergeId,
    forkParentId: 'parent-b',
    stepCount: 6,
    summaryStepCount: 6,
    lastModifiedSec: nowSec,
    calls: 4,
    ownCalls: 2,
    homeVersion: `6|${nowSec}:0|1|false`,
    days: mkDay(4, 400),
    ownDays: mkDay(2, 200),
  };
  storage.setItem(rollupKey, JSON.stringify(lsParsed));
  // Runtime does NOT yet have tabMergeId in memory, and receives an unsplit record at the same revision
  runtime.recordActiveUsage(
    tabMergeId,
    { cascadeId: tabMergeId, stepCount: 6, summaryStepCount: 6, lastModifiedSec: nowSec, calls: 4, days: mkDay(4, 400) },
    { stepCount: 6, lastModifiedTime: { seconds: String(nowSec), nanos: 0 }, status: 1 }
  );
  const lsAfterMerge = JSON.parse(storage.getItem(rollupKey));
  assert.equal(lsAfterMerge[tabMergeId]?.forkParentId, 'parent-b', 'saveUsageCache must not downgrade fresher split record in localStorage');
  assert.equal(lsAfterMerge[tabMergeId]?.ownCalls, 2);
  assert.equal(runtime.usageRecords.get(tabMergeId)?.ownCalls, 2, 'in-memory record adopts fresher split record from localStorage');

  // Part B2: older non-cloud active writeback must NOT clear deleted: true on a newer locally deleted record
  //          (both in-memory recordActiveUsage and cross-tab localStorage saveUsageCache merge).
  const deletedInMemId = 'deleted-inmem-guard-44444444';
  const deletedInLsId = 'deleted-inls-guard-55555555';
  const newerDeletedRec = (id) => ({
    cascadeId: id,
    stepCount: 8,
    summaryStepCount: 8,
    lastModifiedSec: nowSec,
    calls: 5,
    deleted: true,
    homeVersion: `8|${nowSec}:0|1|false`,
    days: mkDay(5, 500),
  });
  runtime.usageRecords.set(deletedInMemId, newerDeletedRec(deletedInMemId));
  runtime.recordActiveUsage(
    deletedInMemId,
    { cascadeId: deletedInMemId, stepCount: 2, summaryStepCount: 2, lastModifiedSec: nowSec - 100, calls: 1, days: mkDay(1, 100) },
    { stepCount: 2, lastModifiedTime: { seconds: String(nowSec - 100), nanos: 0 }, status: 1 }
  );
  assert.equal(runtime.usageRecords.get(deletedInMemId)?.deleted, true, 'older non-cloud recordActiveUsage must not clear newer deleted: true');
  assert.equal(runtime.usageRecords.get(deletedInMemId)?.calls, 5);

  const lsWithDeleted = JSON.parse(storage.getItem(rollupKey));
  lsWithDeleted[deletedInLsId] = newerDeletedRec(deletedInLsId);
  storage.setItem(rollupKey, JSON.stringify(lsWithDeleted));
  runtime.recordActiveUsage(
    deletedInLsId,
    { cascadeId: deletedInLsId, stepCount: 2, summaryStepCount: 2, lastModifiedSec: nowSec - 100, calls: 1, days: mkDay(1, 100) },
    { stepCount: 2, lastModifiedTime: { seconds: String(nowSec - 100), nanos: 0 }, status: 1 }
  );
  const lsAfterDeletedMerge = JSON.parse(storage.getItem(rollupKey));
  assert.equal(lsAfterDeletedMerge[deletedInLsId]?.deleted, true, 'older non-cloud saveUsageCache merge must not clear newer deleted: true in localStorage');
  assert.equal(lsAfterDeletedMerge[deletedInLsId]?.calls, 5);
  assert.equal(runtime.usageRecords.get(deletedInLsId)?.deleted, true);

  // Part C: 513 unsplit forks cap at 2 attempts each without LRU eviction thrashing
  const forkTotal = 513;
  const forkSummaries = {};
  const forkSeed = {};
  const callCounts = new Map();
  const forkCreatedSec = nowSec - 3600;
  const forkModSec = nowSec - 60;
  for (let i = 0; i < forkTotal; i += 1) {
    const id = `unsplit-513-${String(i).padStart(4, '0')}`;
    forkSummaries[id] = {
      stepCount: 1,
      forkParentConversationId: 'parent-513',
      createdTime: { seconds: String(forkCreatedSec), nanos: 0 },
      lastModifiedTime: { seconds: String(forkModSec), nanos: 0 },
      status: 1,
    };
    forkSeed[id] = {
      cascadeId: id,
      forkParentId: 'parent-513',
      stepCount: 1,
      summaryStepCount: 1,
      lastModifiedSec: forkModSec,
      calls: 1,
      homeVersion: `1|${forkModSec}:0|1|false`,
      days: mkDay(1, 100),
    };
  }
  const { sandbox: sb513, body: body513 } = createPassiveQuotaSandbox({});
  sb513.localStorage.setItem(rollupKey, JSON.stringify(forkSeed));
  const home513 = body513.appendChild(sb513.document.createElement('div'));
  home513.className = 'agy-home';
  home513.appendChild(sb513.document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const h513 = rendererHarness({
    svc: {
      async getCascadeTrajectory({ cascadeId }) {
        callCounts.set(cascadeId, (callCounts.get(cascadeId) || 0) + 1);
        return {
          trajectory: {
            steps: [],
            generatorMetadata: [{ chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '100', outputTokens: '0' } } }],
          },
        };
      },
    },
    summaries: forkSummaries,
    storage: sb513.localStorage,
    usage: usageCore,
    dom: sb513.document,
  });
  // Run forced passive batches (6 per visit) until all 513 complete 2 attempts (ceil(513*2/6) = 171 visits) + 3 extra visits to prove 0 thrashing.
  for (let round = 0; round < 175; round += 1) {
    await h513.runtime.refreshUsageRollup(true);
  }
  assert.equal(callCounts.size, forkTotal, 'every one of the 513 unsplit forks was attempted');
  let maxAttempts = 0;
  let totalAttempts = 0;
  for (const cnt of callCounts.values()) {
    if (cnt > maxAttempts) maxAttempts = cnt;
    totalAttempts += cnt;
  }
  assert.equal(maxAttempts, 2, 'no unsplit fork exceeds bounded 2-attempt cap even with 513 entries');
  assert.equal(totalAttempts, forkTotal * 2, 'zero cyclic thrashing beyond 2 attempts per fork across 513 forks');
});

test('Astra P2-03: Home passive refresh prioritizes lagging fork parent ahead of newer unrelated conversations within visit budget', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const d1Sec = nowSec - 7200;
  const d2Sec = nowSec - 3600;
  const forkSec = nowSec - 1800;
  const childSec = nowSec - 900;
  const d1Key = usageCore.homeDayKey(new Date(d1Sec * 1000));
  const d2Key = usageCore.homeDayKey(new Date(childSec * 1000));

  const parentId = 'lagging-parent-p203-1111';
  const childId = 'forked-child-p203-2222';
  const mkDay = (calls, total) => ({
    calls,
    input: total,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total,
    hours: new Array(24).fill(0),
    models: { Neon: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, calls } },
  });

  // Parent is cached with only 1 call (10 tokens) at older timestamp, while host summary shows stepCount: 2 at d2Sec.
  // Child is already cached with inherited 10+100 (2 calls) + own 50 (1 call) = 160 (3 calls).
  const initialCache = {
    [parentId]: {
      cascadeId: parentId,
      stepCount: 1,
      summaryStepCount: 1,
      lastModifiedSec: d1Sec,
      calls: 1,
      homeVersion: `1|${d1Sec}:0|1|false`,
      days: { [d1Key]: mkDay(1, 10) },
    },
    [childId]: {
      cascadeId: childId,
      forkParentId: parentId,
      stepCount: 3,
      summaryStepCount: 3,
      lastModifiedSec: childSec,
      calls: 3,
      ownCalls: 1,
      inheritedCalls: 2,
      inheritedTokens: 110,
      homeVersion: `3|${childSec}:0|1|false`,
      days: d1Key === d2Key ? { [d1Key]: mkDay(3, 160) } : { [d1Key]: mkDay(2, 110), [d2Key]: mkDay(1, 50) },
      ownDays: { [d2Key]: mkDay(1, 50) },
    },
  };

  // Host summaries: parent is OLDER than 10 brand-new unrelated stale conversations (which would exceed the 6-item visit budget).
  const summaries = {
    [parentId]: { stepCount: 2, createdTime: { seconds: String(d1Sec), nanos: 0 }, lastModifiedTime: { seconds: String(d2Sec), nanos: 0 }, status: 1 },
    [childId]: { stepCount: 3, forkParentConversationId: parentId, createdTime: { seconds: String(forkSec), nanos: 0 }, lastModifiedTime: { seconds: String(childSec), nanos: 0 }, status: 1 },
  };
  for (let i = 0; i < 10; i += 1) {
    const id = `newer-unrelated-${String(i).padStart(2, '0')}`;
    const t = nowSec - 60 + i; // strictly newer than parentId
    summaries[id] = { stepCount: 2, createdTime: { seconds: String(t - 10), nanos: 0 }, lastModifiedTime: { seconds: String(t), nanos: 0 }, status: 1 };
  }

  const fetchedOrder = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fetchedOrder.push(cascadeId);
      if (cascadeId === parentId) {
        return {
          trajectory: {
            cascadeId: parentId,
            steps: [
              { metadata: { createdAt: { seconds: String(d1Sec), nanos: 0 } } },
              { metadata: { createdAt: { seconds: String(d2Sec), nanos: 0 } } },
            ],
            generatorMetadata: [
              { stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '10', outputTokens: '0' } } },
              { stepIndices: [1], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '100', outputTokens: '0' } } },
            ],
          },
        };
      }
      return {
        trajectory: {
          cascadeId,
          steps: [{ metadata: { createdAt: { seconds: String(nowSec - 30), nanos: 0 } } }],
          generatorMetadata: [
            { stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '5', outputTokens: '0' } } },
          ],
        },
      };
    },
  };

  const { sandbox, body } = createPassiveQuotaSandbox({});
  sandbox.localStorage.setItem(rollupKey, JSON.stringify(initialCache));
  const home = body.appendChild(sandbox.document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(sandbox.document.createElement('div')).setAttribute('data-testid', 'home-greeting');

  const { runtime } = rendererHarness({
    svc,
    summaries,
    storage: sandbox.localStorage,
    usage: usageCore,
    dom: sandbox.document,
  });

  // Even BEFORE passive refresh completes, rollup already reports exact 160 tokens / 3 calls (no undercount).
  const beforeAgg = usageCore.aggregateUsageRollup(Array.from(runtime.usageRecords.values()), 'all', 0.0, true, new Date(nowSec * 1000));
  assert.equal(beforeAgg.tokens, 160);
  assert.equal(beforeAgg.calls, 3);

  await runtime.refreshUsageRollup(true);
  assert.equal(fetchedOrder.length, 6, 'Passive visit still respects the 6-candidate home read budget');
  assert.equal(fetchedOrder[0], parentId, 'Lagging fork parent must be prioritized FIRST ahead of newer unrelated conversations');
  assert.equal(runtime.usageRecords.get(parentId)?.calls, 2);
  assert.equal(usageCore.findLaggingForkParents(Array.from(runtime.usageRecords.values())).size, 0);

  // After parent catches up + 5 unrelated conversations (5*5=25 tokens), total = 160 + 25 = 185 tokens, 3 + 5 = 8 calls.
  const afterAgg = usageCore.aggregateUsageRollup(Array.from(runtime.usageRecords.values()), 'all', 0.0, true, new Date(nowSec * 1000));
  assert.equal(afterAgg.tokens, 185);
  assert.equal(afterAgg.calls, 8);
});

test('Astra P2-04: lagging fork parent with matching current homeVersion enters refresh queue under bounded retry cap and unsplit child is prioritized', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const d1Sec = nowSec - 7200;
  const d2Sec = nowSec - 3600;
  const forkSec = nowSec - 1800;
  const childSec = nowSec - 900;
  const d1Key = usageCore.homeDayKey(new Date(d1Sec * 1000));
  const d2Key = usageCore.homeDayKey(new Date(childSec * 1000));
  const mkDay = (calls, total) => ({
    calls,
    input: total,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total,
    hours: new Array(24).fill(0),
    models: { Neon: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, calls } },
  });

  // Case 1: Parent cached with EXACT SAME homeVersion as host summary (would normally pass isCurrentUsage!),
  // plus an older unsplit fork child and 8 newer unrelated stale conversations.
  const parentId = 'same-ver-lagging-parent-1';
  const splitChildId = 'split-child-p204-2';
  const unsplitChildId = 'unsplit-child-p204-3';
  const sameVerCache = {
    [parentId]: {
      cascadeId: parentId,
      stepCount: 1,
      summaryStepCount: 1,
      lastModifiedSec: d1Sec,
      calls: 1,
      homeVersion: `1|${d1Sec}:0|1|false`,
      days: { [d1Key]: mkDay(1, 10) },
    },
    [splitChildId]: {
      cascadeId: splitChildId,
      forkParentId: parentId,
      stepCount: 3,
      summaryStepCount: 3,
      lastModifiedSec: childSec,
      calls: 3,
      ownCalls: 1,
      inheritedCalls: 2,
      inheritedTokens: 110,
      homeVersion: `3|${childSec}:0|1|false`,
      days: d1Key === d2Key ? { [d1Key]: mkDay(3, 160) } : { [d1Key]: mkDay(2, 110), [d2Key]: mkDay(1, 50) },
      ownDays: { [d2Key]: mkDay(1, 50) },
    },
    [unsplitChildId]: {
      cascadeId: unsplitChildId,
      forkParentId: parentId,
      stepCount: 3,
      summaryStepCount: 3,
      lastModifiedSec: forkSec + 60,
      calls: 3,
      homeVersion: `3|${forkSec + 60}:0|1|false`,
      days: { [d1Key]: mkDay(3, 150) },
    },
  };
  const summaries = {
    // Notice: parent summary has EXACT same stepCount:1 and lastModifiedTime:d1Sec as cache homeVersion!
    [parentId]: { stepCount: 1, createdTime: { seconds: String(d1Sec), nanos: 0 }, lastModifiedTime: { seconds: String(d1Sec), nanos: 0 }, status: 1 },
    [splitChildId]: { stepCount: 3, forkParentConversationId: parentId, createdTime: { seconds: String(forkSec), nanos: 0 }, lastModifiedTime: { seconds: String(childSec), nanos: 0 }, status: 1 },
    [unsplitChildId]: { stepCount: 3, forkParentConversationId: parentId, createdTime: { seconds: String(forkSec), nanos: 0 }, lastModifiedTime: { seconds: String(forkSec + 60), nanos: 0 }, status: 1 },
  };
  for (let i = 0; i < 8; i += 1) {
    const id = `newer-p204-${i}`;
    const t = nowSec - 30 + i;
    summaries[id] = { stepCount: 2, createdTime: { seconds: String(t - 10), nanos: 0 }, lastModifiedTime: { seconds: String(t), nanos: 0 }, status: 1 };
  }

  // Simulate server STILL returning stale 1-call payload for parentId -> must try ONCE and NOT loop endlessly!
  const fetchCounts = new Map();
  const fetchOrder = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fetchCounts.set(cascadeId, (fetchCounts.get(cascadeId) || 0) + 1);
      fetchOrder.push(cascadeId);
      if (cascadeId === parentId) {
        return {
          trajectory: {
            cascadeId: parentId,
            steps: [{ metadata: { createdAt: { seconds: String(d1Sec), nanos: 0 } } }],
            generatorMetadata: [{ stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '10', outputTokens: '0' } } }],
          },
        };
      }
      if (cascadeId === unsplitChildId) {
        return {
          trajectory: {
            cascadeId: unsplitChildId,
            steps: [
              { metadata: { createdAt: { seconds: String(d1Sec), nanos: 0 } } },
              { metadata: { createdAt: { seconds: String(d1Sec + 60), nanos: 0 } } },
              { metadata: { createdAt: { seconds: String(forkSec + 60), nanos: 0 } } },
            ],
            generatorMetadata: [
              { stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '10', outputTokens: '0' } } },
              { stepIndices: [1], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '100', outputTokens: '0' } } },
              { stepIndices: [2], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '40', outputTokens: '0' } } },
            ],
          },
        };
      }
      return {
        trajectory: {
          cascadeId,
          steps: [{ metadata: { createdAt: { seconds: String(nowSec - 20), nanos: 0 } } }],
          generatorMetadata: [{ stepIndices: [0], chatModel: { modelDisplayName: 'Neon', usage: { inputTokens: '5', outputTokens: '0' } } }],
        },
      };
    },
  };

  const { sandbox, body } = createPassiveQuotaSandbox({});
  sandbox.localStorage.setItem(rollupKey, JSON.stringify(sameVerCache));
  const home = body.appendChild(sandbox.document.createElement('div'));
  home.className = 'agy-home';
  home.appendChild(sandbox.document.createElement('div')).setAttribute('data-testid', 'home-greeting');
  const { runtime } = rendererHarness({ svc, summaries, storage: sandbox.localStorage, usage: usageCore, dom: sandbox.document });

  await runtime.refreshUsageRollup(true);
  assert.equal(fetchOrder[0], parentId, 'Lagging parent with matching current homeVersion still enters queue FIRST');
  assert.equal(fetchOrder[1], unsplitChildId, 'Unsplit fork child is prioritized ahead of newer unrelated conversations');
  assert.equal(fetchCounts.get(parentId), 1);

  // Subsequent forced visits must NOT loop endlessly on the same (homeVersion, deficitKey)
  await runtime.refreshUsageRollup(true);
  await runtime.refreshUsageRollup(true);
  assert.equal(fetchCounts.get(parentId), 1, 'Bounded retry guard stops endless re-fetches when parent remains lagging at same version/deficit');
});

test('ensurePersistentUsageCacheLoaded mirrors disk-hydrated records to localStorage without write-back and survives hot-reinject', async () => {
  const histLocalId = '11111111-1111-4111-8111-111111111111';
  const histCloudId = '22222222-2222-4222-8222-222222222222';
  const freshLocalId = '33333333-3333-4333-8333-333333333333';
  const dayA = { '2026-12-06': { calls: 4, input: 400, output: 100, cacheRead: 0, cacheWrite: 0, total: 500, hours: Array(24).fill(0), models: {} } };
  const dayB = { '2026-12-07': { calls: 9, input: 900, output: 200, cacheRead: 0, cacheWrite: 0, total: 1100, hours: Array(24).fill(0), models: {} } };

  const diskRecords = {
    [histLocalId]: { cascadeId: histLocalId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 1796550000, subagent: false, calls: 4, days: dayA },
    [histCloudId]: { cascadeId: histCloudId, stepCount: 20, summaryStepCount: 20, lastModifiedSec: 1796560000, subagent: false, cloud: true, calls: 9, days: dayB },
  };

  // 1. Fresh port (empty localStorage) -> disk hydration mirrors to localStorage with ZERO usageCacheSave calls
  const storageMap = new Map();
  let setItemCount = 0;
  const storage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { setItemCount += 1; storageMap.set(k, String(v)); },
    removeItem: (k) => storageMap.delete(k),
  };
  const saveCalls = [];
  let rt1 = null;
  const h1 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest1' },
    win: {
      __agCsMirrorTest1: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt1?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: diskRecords, tombstones: {} }));
        } else if (msg.action === 'usageCacheSave') {
          saveCalls.push(msg);
          queueMicrotask(() => rt1?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: 2 }));
        }
      },
    },
  });
  rt1 = h1.runtime;

  assert.equal(await h1.runtime.ensurePersistentUsageCacheLoaded(), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveCalls.length, 0, 'disk hydration mirror must never trigger usageCacheSave write-back');
  assert.equal(setItemCount, 1, 'disk hydration writes localStorage once');
  const mirrored = JSON.parse(storageMap.get('agClaudeStyle.trajRollup.v1') || '{}');
  assert.equal(mirrored[histLocalId]?.calls, 4);
  assert.equal(mirrored[histCloudId]?.calls, 9);
  assert.equal(mirrored[histCloudId]?.cloud, true);

  // 2. Simulate hot-reinject (new runtime, cleared memory) while bridge is frozen/unreachable -> recovers full history from localStorage
  const h2 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest2' },
    win: {
      __agCsMirrorTest2: () => { /* intentionally unresponsive bridge */ },
    },
  });
  assert.equal(h2.runtime.usageRecords.size, 2, 'hot-reinjected runtime recovers full disk-mirrored history from localStorage');
  assert.equal(h2.runtime.usageRecords.get(histLocalId)?.calls, 4);
  assert.equal(h2.runtime.usageRecords.get(histCloudId)?.calls, 9);

  // 3. Fresher localStorage record is never downgraded by older disk record; identical cache triggers zero setItem writes
  storageMap.set('agClaudeStyle.trajRollup.v1', JSON.stringify({
    [freshLocalId]: { cascadeId: freshLocalId, stepCount: 30, summaryStepCount: 30, lastModifiedSec: 1796600900, subagent: false, calls: 15, days: dayB },
    [histLocalId]: { cascadeId: histLocalId, stepCount: 4, summaryStepCount: 4, lastModifiedSec: 1796540000, subagent: false, calls: 1, days: dayA },
  }));
  const olderDisk = {
    [freshLocalId]: { cascadeId: freshLocalId, stepCount: 10, summaryStepCount: 10, lastModifiedSec: 1796600100, subagent: false, calls: 3, days: dayA },
    [histLocalId]: diskRecords[histLocalId],
  };
  let rt3 = null;
  const saveCalls3 = [];
  const h3 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest3' },
    win: {
      __agCsMirrorTest3: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt3?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: olderDisk, tombstones: {} }));
        } else if (msg.action === 'usageCacheSave') {
          saveCalls3.push(msg);
        }
      },
    },
  });
  rt3 = h3.runtime;
  assert.equal(await h3.runtime.ensurePersistentUsageCacheLoaded(), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saveCalls3.length, 0);
  const afterMerge = JSON.parse(storageMap.get('agClaudeStyle.trajRollup.v1') || '{}');
  assert.equal(afterMerge[freshLocalId]?.calls, 15, 'fresher localStorage record must not be downgraded by older disk record');
  assert.equal(afterMerge[histLocalId]?.calls, 4, 'older localStorage record is upgraded by fresher disk record');

  // 4. QuotaExceededError on localStorage.setItem degrades silently without breaking hydration
  let rt4 = null;
  const quotaStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  const h4 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage: quotaStorage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest4' },
    win: {
      __agCsMirrorTest4: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt4?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: diskRecords, tombstones: {} }));
        }
      },
    },
  });
  rt4 = h4.runtime;
  assert.equal(await h4.runtime.ensurePersistentUsageCacheLoaded(), true);
  assert.equal(h4.runtime.usageRecords.size, 2, 'in-memory hydration still succeeds when localStorage.setItem throws');

  // 5. Empty disk or already up-to-date localStorage performs zero unnecessary setItem writes
  let unchangedWrites = 0;
  const prePopulated = JSON.stringify(diskRecords);
  const unchangedStorage = {
    getItem: () => prePopulated,
    setItem: () => { unchangedWrites += 1; },
    removeItem: () => {},
  };
  let rt5 = null;
  const h5 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage: unchangedStorage,
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest5' },
    win: {
      __agCsMirrorTest5: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt5?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: diskRecords, tombstones: {} }));
        }
      },
    },
  });
  rt5 = h5.runtime;
  assert.equal(await h5.runtime.ensurePersistentUsageCacheLoaded(), true);
  assert.equal(unchangedWrites, 0, 'identical disk records must not cause redundant localStorage.setItem calls');

  // 6. Disabling Home mid-flight suppresses localStorage mirroring
  let midFlightWrites = 0;
  let releaseLoad = null;
  let rt6 = null;
  const h6 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage: {
      getItem: () => null,
      setItem: () => { midFlightWrites += 1; },
      removeItem: () => {},
    },
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest6' },
    win: {
      __agCsMirrorTest6: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          releaseLoad = () => rt6?.onUsageCacheResult({ requestId: msg.requestId, action: 'load', ok: true, records: diskRecords, tombstones: {} });
        }
      },
    },
  });
  rt6 = h6.runtime;
  const loadPending = h6.runtime.ensurePersistentUsageCacheLoaded();
  h6.runtime.cfg.homeLayout = 'off';
  releaseLoad();
  assert.equal(await loadPending, false);
  assert.equal(midFlightWrites, 0, 'disabling Home mid-flight must not write localStorage');

  // 7. Astra P2-01..P2-04: cleared localStorage repair, cloud identity preservation, in-flight tombstone eviction,
  //    fresher localStorage sync-back to memory, and single setItem when usageCacheDirty is also true
  const repairId = '44444444-4444-4444-8444-444444444444';
  const cloudRaceId = '55555555-5555-4555-8555-555555555555';
  const tombRaceId = '66666666-6666-4666-8666-666666666666';
  const fresherLsId = '77777777-7777-4777-8777-777777777777';
  const dirtyCloudId = '88888888-8888-4888-8888-888888888888';
  const s7Map = new Map();
  let s7Writes = 0;
  s7Map.set('agClaudeStyle.trajRollup.v1', JSON.stringify({
    [repairId]: { cascadeId: repairId, stepCount: 5, summaryStepCount: 5, lastModifiedSec: 1796550020, subagent: false, calls: 4, days: dayA },
  }));
  let release7 = null;
  let rt7 = null;
  const h7 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage: {
      getItem: (k) => (s7Map.has(k) ? s7Map.get(k) : null),
      setItem: (k, v) => { s7Writes += 1; s7Map.set(k, String(v)); },
      removeItem: (k) => s7Map.delete(k),
    },
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest7' },
    win: {
      __agCsMirrorTest7: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          release7 = () => rt7?.onUsageCacheResult({
            requestId: msg.requestId,
            action: 'load',
            ok: true,
            records: {
              [repairId]: { cascadeId: repairId, stepCount: 5, summaryStepCount: 5, lastModifiedSec: 1796550020, subagent: false, calls: 4, days: dayA },
              [cloudRaceId]: { cascadeId: cloudRaceId, stepCount: 12, summaryStepCount: 12, lastModifiedSec: 1796550030, subagent: false, calls: 6, days: dayB },
              [fresherLsId]: { cascadeId: fresherLsId, stepCount: 4, summaryStepCount: 4, lastModifiedSec: 1796550020, subagent: false, calls: 2, days: dayA },
              [dirtyCloudId]: { cascadeId: dirtyCloudId, stepCount: 8, summaryStepCount: 8, lastModifiedSec: 1796550025, subagent: false, cloud: true, deleted: true, calls: 3, days: dayA },
            },
            tombstones: { [tombRaceId]: 1796550030 },
          });
        } else if (msg.action === 'usageCacheSave') {
          queueMicrotask(() => rt7?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: 4 }));
        }
      },
    },
  });
  rt7 = h7.runtime;
  const p7 = h7.runtime.ensurePersistentUsageCacheLoaded();
  // While load is in flight: localStorage loses repairId, gains cloudRaceId(cloud:true, old), stale tombRaceId, and fresher fresherLsId
  s7Map.set('agClaudeStyle.trajRollup.v1', JSON.stringify({
    [cloudRaceId]: { cascadeId: cloudRaceId, stepCount: 6, summaryStepCount: 6, lastModifiedSec: 1796550020, subagent: false, cloud: true, calls: 3, days: dayA },
    [tombRaceId]: { cascadeId: tombRaceId, stepCount: 2, summaryStepCount: 2, lastModifiedSec: 1796550020, subagent: false, calls: 1, days: dayA },
    [fresherLsId]: { cascadeId: fresherLsId, stepCount: 20, summaryStepCount: 20, lastModifiedSec: 1796550040, subagent: false, calls: 9, days: dayB },
  }));
  release7();
  assert.equal(await p7, true);
  assert.equal(s7Writes, 1, 'combined mirror + dirty cloud repair must serialize localStorage only once');
  const parsed7 = JSON.parse(s7Map.get('agClaudeStyle.trajRollup.v1') || '{}');
  assert.equal(parsed7[repairId]?.calls, 4, 'P2-01: missing localStorage record is repaired even when memory already matched disk');
  assert.equal(parsed7[cloudRaceId]?.calls, 6, 'P2-02: fresher disk record updates localStorage');
  assert.equal(parsed7[cloudRaceId]?.cloud, true, 'P2-02: cloud identity from in-flight localStorage is preserved in localStorage');
  assert.equal(h7.runtime.usageRecords.get(cloudRaceId)?.cloud, true, 'P2-02: cloud identity is also preserved in memory');
  assert.equal(Object.hasOwn(parsed7, tombRaceId), false, 'P2-03: stale in-flight localStorage record is evicted by disk tombstone');
  assert.equal(h7.runtime.usageRecords.has(tombRaceId), false, 'P2-06: combined save must not re-import tombstoned records into memory');
  assert.equal(parsed7[fresherLsId]?.calls, 9, 'P2-04: fresher localStorage record is preserved');
  assert.equal(h7.runtime.usageRecords.get(fresherLsId)?.calls, 9, 'P2-04: fresher localStorage record is synced back to memory');

  // 8. P2-06 real-world path: initial memory & localStorage hold tombstoned local record + stale deleted cloud record;
  //    disk returns clean cloud record + tombstone -> combined save evicts tombstoned record from BOTH localStorage and memory
  const preTombId = '99999999-9999-4999-8999-999999999999';
  const localDeletedCloudId = 'aaaaaaaa-1111-4222-8333-444444444444';
  const s8Map = new Map();
  let s8Writes = 0;
  s8Map.set('agClaudeStyle.trajRollup.v1', JSON.stringify({
    [preTombId]: { cascadeId: preTombId, stepCount: 3, summaryStepCount: 3, lastModifiedSec: 1796550010, subagent: false, calls: 2, days: dayA },
    [localDeletedCloudId]: { cascadeId: localDeletedCloudId, stepCount: 8, summaryStepCount: 8, lastModifiedSec: 1796550020, subagent: false, cloud: true, deleted: true, calls: 3, days: dayA },
  }));
  let rt8 = null;
  const h8 = rendererHarness({
    svc: { async getCascadeTrajectory() { return null; } },
    summaries: {},
    storage: {
      getItem: (k) => (s8Map.has(k) ? s8Map.get(k) : null),
      setItem: (k, v) => { s8Writes += 1; s8Map.set(k, String(v)); },
      removeItem: (k) => s8Map.delete(k),
    },
    usage: usageCore,
    cfg: { homeLayout: 'studio', binding: '__agCsMirrorTest8' },
    win: {
      __agCsMirrorTest8: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'usageCacheLoad') {
          queueMicrotask(() => rt8?.onUsageCacheResult({
            requestId: msg.requestId,
            action: 'load',
            ok: true,
            records: {
              [localDeletedCloudId]: { cascadeId: localDeletedCloudId, stepCount: 8, summaryStepCount: 8, lastModifiedSec: 1796550020, subagent: false, cloud: true, calls: 3, days: dayA },
            },
            tombstones: { [preTombId]: 1796550050 },
          }));
        } else if (msg.action === 'usageCacheSave') {
          queueMicrotask(() => rt8?.onUsageCacheResult({ requestId: msg.requestId, action: 'save', ok: true, count: 1 }));
        }
      },
    },
  });
  rt8 = h8.runtime;
  assert.equal(h8.runtime.usageRecords.has(preTombId), true);
  assert.equal(await h8.runtime.ensurePersistentUsageCacheLoaded(), true);
  assert.equal(s8Writes, 1);
  const parsed8 = JSON.parse(s8Map.get('agClaudeStyle.trajRollup.v1') || '{}');
  assert.equal(Object.hasOwn(parsed8, preTombId), false, 'P2-06: tombstoned record removed from localStorage');
  assert.equal(h8.runtime.usageRecords.has(preTombId), false, 'P2-06: tombstoned record stays evicted from memory after combined save');
});
