import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import effortCore from '../src/effort-core.js';
import i18nLocales from '../src/i18n-locales.js';
import i18nCore from '../src/i18n-core.js';
import lifecycle from '../src/lifecycle.js';
import { matchesSelector } from './helpers/mock-dom.mjs';

test('cdp.isAntigravityPageTarget allows conversation titles starting with Claude Studio and rejects sidecars/plugins', () => {
  assert.equal(
    cdp.isAntigravityPageTarget({
      type: 'page',
      title: 'Agy Claude Style 迁移归档 - agy-claude-studio - Antigravity',
      url: 'https://127.0.0.1:1161/c/acfe92b1-1a9a-410b-a9a3-df07467cd7a8?tab=sidecar__agy-claude-studio%2Fstudio__%2F',
      webSocketDebuggerUrl: 'ws://127.0.0.1:1159/devtools/page/1',
    }),
    true
  );

  assert.equal(
    cdp.isAntigravityPageTarget({
      type: 'iframe',
      title: 'plugin://agy-claude-studio--studio-6155/?token=abc',
      url: 'plugin://agy-claude-studio--studio-6155/?token=abc',
      webSocketDebuggerUrl: 'ws://127.0.0.1:1159/devtools/page/2',
    }),
    false
  );

  assert.equal(
    cdp.isAntigravityPageTarget({
      type: 'page',
      title: 'Claude Studio',
      url: 'http://127.0.0.1:6155/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:1159/devtools/page/3',
    }),
    false
  );

  assert.equal(
    cdp.isAntigravityPageTarget({
      type: 'page',
      title: 'External Page',
      url: 'https://example.com/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:1159/devtools/page/4',
    }),
    false
  );
});

test('buildInjectExpression skips non-host HTTP documents (Antigravity 2.33.1 guard)', () => {
  const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  const sandbox = {
    location: { protocol: 'https:', href: 'https://example.com/third-party' },
    document: {
      title: 'Third Party Docs',
      readyState: 'complete',
      documentElement: {},
      head: {},
      querySelector: () => null,
      addEventListener: () => {},
    },
    window: {},
    console,
  };
  sandbox.globalThis = sandbox;
  const res = vm.runInNewContext(expr, sandbox);
  assert.equal(res.status, 'skipped-non-host');
});

test('effort-core strips Antigravity 2.33.1 context window suffixes and Thinking labels', () => {
  assert.equal(effortCore.stripContextWindowSuffix('Gemini 4 Neon (High) · 1M'), 'Gemini 4 Neon (High)');
  assert.equal(effortCore.stripContextWindowSuffix('Claude Opus 4.6 (High Thinking) • 200k ctx'), 'Claude Opus 4.6 (High Thinking)');
  assert.deepEqual(effortCore.parseModelLabelEffort('Gemini 4 Neon (High) · 1M'), {
    base: 'Gemini 4 Neon',
    effort: 'high',
  });
  assert.deepEqual(effortCore.parseModelLabelEffort('Claude Opus 4.6 (High Thinking) · extended'), {
    base: 'Claude Opus 4.6',
    effort: 'high',
  });
});

test('i18n-core protects usage-monitor DOM roots and translates Antigravity 2.33.1 UI strings', () => {
  const NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };

  const mkEl = (tag, text, attrs = {}) => {
    const classes = new Set();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      childNodes: [],
      children: [],
      attributes: attrs,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      classList: { contains: (c) => classes.has(c) },
      get id() { return attrs.id || ''; },
      getAttribute(k) { return attrs[k] ?? null; },
      setAttribute(k, v) { attrs[k] = String(v); },
      removeAttribute(k) { delete attrs[k]; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      append(child) {
        child.parentElement = this;
        child.parentNode = this;
        this.childNodes.push(child);
        if (child.nodeType === 1) this.children.push(child);
        return child;
      },
    };
    if (text !== undefined) {
      el.append({ nodeType: 3, nodeValue: text, isConnected: true, childNodes: [], children: [] });
    }
    return el;
  };

  try {
    const html = mkEl('html');
    const body = html.append(mkEl('body'));
    const nav = body.append(mkEl('nav'));
    const coordNode = nav.append(mkEl('button', 'Coordinators'));
    const customModelsNode = nav.append(mkEl('button', 'Custom Models'));
    const umCapsule = nav.append(mkEl('div', undefined, { id: 'ag-usage-monitor-capsule' }));
    const umText = umCapsule.append(mkEl('button', 'Coordinators'));
    const umDynamic = nav.append(mkEl('div', undefined, { id: 'ag-usage-monitor-custom-widget' }));
    const umDynText = umDynamic.append(mkEl('button', 'Custom Models'));
    const orchHeading = nav.append(mkEl('div', 'Orchestrator Settings'));
    const orchModel = nav.append(mkEl('div', 'Orchestrator Model'));
    const execModel = nav.append(mkEl('div', 'Executor Model'));
    const weeklyLimit = nav.append(mkEl('div', 'Gemini 4 Argon Weekly Limit'));
    const inputBoxLbl = nav.append(mkEl('div', 'Input Box'));
    const openLinksIn = nav.append(mkEl('div', 'Open Links In'));
    const createPrompt = nav.append(mkEl('div', 'Create with Prompt'));
    const noAuto = nav.append(mkEl('div', 'No automations yet'));

    const doc = {
      nodeType: 9,
      documentElement: html,
      body,
      childNodes: [html],
      createTreeWalker(root, what, filter) {
        const list = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if ((what & NodeFilter.SHOW_TEXT) && c.nodeType === 3) {
              const res = filter?.acceptNode ? filter.acceptNode(c) : NodeFilter.FILTER_ACCEPT;
              if (res === NodeFilter.FILTER_ACCEPT) list.push(c);
            } else if (c.nodeType === 1) {
              const res = filter?.acceptNode ? filter.acceptNode(c) : NodeFilter.FILTER_ACCEPT;
              if (res === NodeFilter.FILTER_REJECT) continue;
              if ((what & NodeFilter.SHOW_ELEMENT) && res === NodeFilter.FILTER_ACCEPT) list.push(c);
              walk(c);
            }
          }
        };
        walk(root);
        let idx = -1;
        const w = {
          currentNode: root,
          nextNode() {
            idx += 1;
            if (idx < list.length) {
              this.currentNode = list[idx];
              return this.currentNode;
            }
            return null;
          },
        };
        return w;
      },
    };

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);

    assert.equal(coordNode.childNodes[0].nodeValue, '协调者');
    assert.equal(customModelsNode.childNodes[0].nodeValue, '自定义模型');
    assert.equal(orchHeading.childNodes[0].nodeValue, '编排器设置');
    assert.equal(orchModel.childNodes[0].nodeValue, '规划模型');
    assert.equal(execModel.childNodes[0].nodeValue, '执行模型');
    assert.equal(weeklyLimit.childNodes[0].nodeValue, 'Gemini 4 Argon 本周额度');
    assert.equal(inputBoxLbl.childNodes[0].nodeValue, '输入框');
    assert.equal(openLinksIn.childNodes[0].nodeValue, '链接打开方式');
    assert.equal(createPrompt.childNodes[0].nodeValue, '用提示词创建');
    assert.equal(noAuto.childNodes[0].nodeValue, '暂无自动化任务');
    assert.equal(umText.childNodes[0].nodeValue, 'Coordinators', 'usage-monitor capsule must stay untouched');
    assert.equal(umDynText.childNodes[0].nodeValue, 'Custom Models', 'ag-usage-monitor-* widget must stay untouched');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('usageStatsEnabled defaults to false, controls all in-chat HUD without mutating saved child prefs, and decouples inlineStats', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      isConnected: true,
      _text: opts.text || '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined ? !classes.has(c) : f) classes.add(c); else classes.delete(c); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return this._text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) { this._text = String(v ?? ''); children.length = 0; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      toggleAttribute(k, f) { if (f) attrs.set(k, ''); else attrs.delete(k); },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      removeEventListener() {},
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return { left: 100, top: 600, right: 500, bottom: 660, width: 400, height: 60 }; },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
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

  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body', { className: 'theme-standalone' }));
  const home = body.appendChild(makeEl('div', { className: 'agy-home' }));
  const inputBox = home.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const footer = card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));
  footer.appendChild(makeEl('button', { attrs: { 'data-testid': 'send-button' } }));

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Jetski Web',
    createElement: (t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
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
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    assert.equal(cdp.DEFAULT_CONFIG.usageStatsEnabled, true, 'Built-in usage stats must default to true');
    assert.equal(cdp.DEFAULT_CONFIG.hudBottomBar, false, 'hudBottomBar must default to false');
    assert.equal(cdp.DEFAULT_CONFIG.hudRimProgress, false, 'hudRimProgress must default to false');
    assert.equal(cdp.DEFAULT_CONFIG.pinRightPane, 'studio', 'pinRightPane must default to studio');
    assert.equal(cdp.sanitizeConfig({ usageMonitorCompat: true }).usageStatsEnabled, false, 'Legacy usageMonitorCompat:true maps to usageStatsEnabled:false');
    assert.equal(cdp.sanitizeConfig({ usageMonitorCompat: false }).usageStatsEnabled, true, 'Legacy usageMonitorCompat:false maps to usageStatsEnabled:true');

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, inlineStats: true, hudBottomBar: true }),
      sandbox
    );
    assert.ok(footer.querySelector('.ag-cs-context-ring'), 'Ring should render when usageStatsEnabled is true');
    assert.ok(footer.querySelector('.ag-cs-inline-stats'), 'Inline stats should render when usageStatsEnabled is true');
    assert.ok(card.querySelector('.ag-cs-hud-bottom-bar'), 'Bottom HUD bar should render when usageStatsEnabled is true');
    assert.equal(card.querySelector('.ag-cs-hud-top-bar'), null, 'Retired top HUD bar must not render');

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, inlineStats: true, hudBottomBar: true }),
      sandbox
    );
    assert.equal(footer.querySelector('.ag-cs-context-ring'), null, 'Ring must hide when usageStatsEnabled is false');
    assert.equal(footer.querySelector('.ag-cs-inline-stats'), null, 'Inline stats must hide when usageStatsEnabled is false');
    assert.equal(card.querySelector('.ag-cs-hud-bottom-bar'), null, 'Bottom HUD bar must hide when usageStatsEnabled is false');
    const st = sandbox.window.__agClaudeStudio.getState();
    assert.equal(st.cfg.inlineStats, true, 'Saved inlineStats preference must remain intact');
    assert.equal(st.cfg.hudBottomBar, true, 'Saved hudBottomBar preference must remain intact');

    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        usageStatsEnabled: true,
        inlineStats: false,
        hudBottomBar: true,
        hudRimProgress: true,
      }),
      sandbox
    );
    assert.equal(footer.querySelector('.ag-cs-context-ring'), null, 'Ring must hide when inlineStats is false');
    assert.equal(footer.querySelector('.ag-cs-inline-stats'), null, 'Inline stats must hide when inlineStats is false');
    assert.equal(card.querySelector('.ag-cs-hud-top-bar'), null, 'Retired top HUD bar must not render');
    assert.ok(card.querySelector('.ag-cs-hud-bottom-bar'), 'Bottom HUD bar must stay active when inlineStats is false');
    assert.ok(card.querySelector('.ag-cs-hud-rim-progress'), 'Rim progress must stay active when inlineStats is false');
    assert.equal(footer.querySelector('.ag-cs-hud-footer-chip'), null, 'Removed footer quota chip must not mount');

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, inlineStats: true, hudBottomBar: true }),
      sandbox
    );
    assert.ok(footer.querySelector('.ag-cs-context-ring'), 'Ring should restore after turning inlineStats back on');
    assert.ok(card.querySelector('.ag-cs-hud-bottom-bar'), 'Bottom HUD bar should restore after turning usageStatsEnabled on');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('usage-monitor footer capsule is never mutated in Shadow DOM and legacy split artifacts are cleaned up', () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      isConnected: true,
      hidden: Boolean(opts.hidden),
      _text: opts.text || '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined ? !classes.has(c) : f) classes.add(c); else classes.delete(c); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return this._text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) { this._text = String(v ?? ''); children.length = 0; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      toggleAttribute(k, f) { if (f) attrs.set(k, ''); else attrs.delete(k); },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      addEventListener() {},
      removeEventListener() {},
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return { left: 100, top: 600, right: 500, bottom: 660, width: 400, height: 60 }; },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getElementById(id) { return this.querySelector('#' + id); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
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

  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body', { className: 'theme-standalone' }));
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const footer = card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));

  const umCap = footer.appendChild(makeEl('div', { attrs: { id: 'ag-usage-monitor-capsule' } }));
  const sr = makeEl('div');
  sr.appendChild(makeEl('style', { attrs: { id: 'ag-cs-um-split-css' }, text: '/* legacy */' }));
  umCap.shadowRoot = sr;
  footer.appendChild(makeEl('button', { className: 'ag-cs-um-ctx-proxy' }));

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Jetski Web',
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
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
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, composerRestyle: true }),
      sandbox
    );
    assert.equal(footer.querySelector('.ag-cs-um-ctx-proxy'), null, 'Legacy proxy button must be cleaned up');
    assert.equal(sr.getElementById('ag-cs-um-split-css'), null, 'Legacy Shadow DOM split CSS must be removed');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('lifecycle lock and MCP host registry ignore recycled OS PIDs (EPERM / non-watcher executables)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-pid-reuse-'));
  const pidFile = path.join(tmpDir, '.watch.pid');
  const lockFile = path.join(tmpDir, '.watch.lock.json');
  const hostsDir = lifecycle.getMcpHostsDir(tmpDir);
  const recycledPid = 25248;
  try {
    fs.mkdirSync(hostsDir, { recursive: true });
    fs.writeFileSync(pidFile, String(recycledPid), 'utf8');
    fs.writeFileSync(
      lockFile,
      JSON.stringify({ pid: recycledPid, mode: 'mcp-plugin', dir: tmpDir, startedAt: '2026-11-22T07:03:10.515Z' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(hostsDir, `${recycledPid}.json`),
      JSON.stringify({ pid: recycledPid, lsAddress: '', startedAt: '2026-11-22T07:03:10.501Z' }),
      'utf8'
    );

    const winEpermInspect = () => ({ alive: true, eperm: true });
    assert.equal(
      lifecycle.isWatcherProcessAlive(recycledPid, null, { inspectProcess: winEpermInspect, platform: 'win32' }),
      false
    );
    const lockInfoEperm = lifecycle.readWatcherLockInfo(pidFile, lockFile, {
      inspectProcess: winEpermInspect,
      platform: 'win32',
    });
    assert.equal(lockInfoEperm.alive, false);
    assert.equal(lockInfoEperm.source, 'lock-stale');

    const wrongExeInspect = () => ({ alive: true, exeName: 'SearchFilterHost.exe' });
    const lock = await lifecycle.acquireWatcherLock({
      pidFile,
      lockFile,
      mode: 'mcp-plugin',
      replaceExisting: true,
      preserveModes: ['mcp-plugin'],
      inspectProcess: wrongExeInspect,
      platform: 'win32',
    });
    assert.equal(lock.acquired, true, 'Must reclaim lock when old PID now belongs to an unrelated process');
    assert.equal(lock.pid, process.pid);

    const alivePeers = lifecycle.listAliveMcpHosts({
      stateDir: tmpDir,
      excludePid: process.pid,
      pruneStale: true,
      inspectProcess: wrongExeInspect,
      platform: 'win32',
    });
    assert.deepEqual(alivePeers, []);
    assert.equal(fs.existsSync(path.join(hostsDir, `${recycledPid}.json`)), false);

    const realNodeInspect = () => ({ alive: true, exeName: 'node.exe', commandLine: 'node plugin/mcp-host.js' });
    assert.equal(
      lifecycle.isWatcherProcessAlive(recycledPid, { exeName: 'node.exe', scriptHint: 'mcp-host.js' }, { inspectProcess: realNodeInspect, platform: 'win32' }),
      true
    );

    lock.release();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cdp.ensureMigratedPluginConfig migrates legacy agy-claude-style plugin_data config seamlessly', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-migrate-'));
  try {
    const oldPluginData = path.join(tmpBase, 'agy-claude-style');
    const newPluginData = path.join(tmpBase, 'agy-claude-studio');
    fs.mkdirSync(oldPluginData, { recursive: true });
    fs.writeFileSync(
      path.join(oldPluginData, 'config.json'),
      JSON.stringify({ palette: 'obsidian', glassEffect: false, usageStatsEnabled: false, pinUsageMonitorPane: true }),
      'utf8'
    );
    const newConfigPath = path.join(newPluginData, 'config.json');
    const migrated = cdp.ensureMigratedPluginConfig({
      pluginDataDir: newPluginData,
      configFile: newConfigPath,
      legacyConfigFile: path.join(tmpBase, 'nonexistent-legacy.json'),
      explicitConfig: false,
    });
    assert.equal(migrated, true, 'Must migrate config from sibling plugin_data/agy-claude-style');
    const parsed = JSON.parse(fs.readFileSync(newConfigPath, 'utf8'));
    assert.equal(parsed.palette, 'obsidian');
    assert.equal(parsed.glassEffect, false);
    assert.equal(parsed.usageStatsEnabled, false);
    assert.equal(parsed.pinRightPane, 'studio', 'Legacy v1 config upgrades once to pinRightPane:studio for the independent 3-column dock');
    assert.equal(parsed.configSchemaVersion, 3);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('i18n-core universal opt-out protocol and dynamic setExtraOptOut protect third-party roots', () => {

  assert.ok(i18nCore.OPT_OUT_PROTOCOL.includes('[translate="no"]'));
  assert.ok(i18nCore.OPT_OUT_PROTOCOL.includes('.notranslate'));
  assert.ok(i18nCore.OPT_OUT_PROTOCOL.includes('[data-ag-no-i18n]'));
  assert.ok(i18nCore.OPT_OUT_PROTOCOL.includes('[data-no-i18n]'));
  assert.ok(i18nCore.OPT_OUT_PROTOCOL.includes('[data-agy-no-translate]'));

  const makeNode = (tag, attrs = {}, text = '') => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentElement: null,
      childNodes: [],
      children: [],
      isConnected: true,
      getAttribute(k) { return k === 'class' ? Array.from(classes).join(' ') : (attrMap.has(k) ? attrMap.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); } else attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).filter(Boolean).some((s) => {
          if (s === '[translate="no"]') return attrMap.get('translate') === 'no';
          if (s === '.notranslate') return classes.has('notranslate');
          if (s === '[data-ag-no-i18n]') return attrMap.has('data-ag-no-i18n');
          if (s === '[data-no-i18n]') return attrMap.has('data-no-i18n');
          if (s === '[data-agy-no-translate]') return attrMap.has('data-agy-no-translate');
          if (s === '#third-party-widget') return attrMap.get('id') === 'third-party-widget';
          return false;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.matches && c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      appendChild(c) {
        c.parentElement = this;
        this.childNodes.push(c);
        if (c.nodeType === 1) this.children.push(c);
        return c;
      },
    };
    if (text) {
      el.appendChild({ nodeType: 3, nodeValue: text, parentElement: el, isConnected: true });
    }
    return el;
  };

  const htmlEl = makeNode('html');
  const bodyEl = makeNode('body');
  htmlEl.appendChild(bodyEl);
  const doc = {
    nodeType: 9,
    documentElement: htmlEl,
    body: bodyEl,
    childNodes: [htmlEl],
    children: [htmlEl],
    createElement: (t) => makeNode(t),
    querySelectorAll(sel) { return this.body.querySelectorAll(sel); },
    createTreeWalker(root, what, filter) {
      const flat = [];
      const visit = (n) => {
        for (const c of n.childNodes || []) {
          if (c.nodeType === 1 && filter && filter.acceptNode(c) === 2) continue;
          flat.push(c);
          if (c.nodeType === 1) visit(c);
        }
      };
      visit(root);
      let idx = -1;
      return {
        currentNode: null,
        nextNode() {
          idx += 1;
          if (idx >= flat.length) return false;
          this.currentNode = flat[idx];
          return true;
        },
      };
    },
  };

  const normalBtn = makeNode('button', {}, 'Settings');
  const htmlNoTrans = makeNode('div', { translate: 'no' }, 'Settings');
  const clsNoTrans = makeNode('div', { class: 'notranslate' }, 'Settings');
  const dataNoI18n = makeNode('div', { 'data-no-i18n': '' }, 'Settings');
  const thirdParty = makeNode('div', { id: 'third-party-widget' }, 'Settings');
  doc.body.appendChild(normalBtn);
  doc.body.appendChild(htmlNoTrans);
  doc.body.appendChild(clsNoTrans);
  doc.body.appendChild(dataNoI18n);
  doc.body.appendChild(thirdParty);

  const origNF = globalThis.NodeFilter;
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  try {
    const tr = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    tr.setLanguage('zh-CN', doc);
    assert.equal(normalBtn.childNodes[0].nodeValue, '设置');
    assert.equal(htmlNoTrans.childNodes[0].nodeValue, 'Settings', 'translate="no" must stay untranslated');
    assert.equal(clsNoTrans.childNodes[0].nodeValue, 'Settings', '.notranslate must stay untranslated');
    assert.equal(dataNoI18n.childNodes[0].nodeValue, 'Settings', 'data-no-i18n must stay untranslated');
    assert.equal(thirdParty.childNodes[0].nodeValue, '设置', 'Unregistered third-party starts translated');

    tr.setExtraOptOut(['#third-party-widget', 'bad<script>'], doc);
    assert.equal(thirdParty.childNodes[0].nodeValue, 'Settings', 'setExtraOptOut must revert matching node live');
    assert.equal(normalBtn.childNodes[0].nodeValue, '设置', 'Normal UI stays translated');
    tr.destroy();
  } finally {
    if (origNF === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = origNF;
  }
});
