import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import i18nLocales from '../src/i18n-locales.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

test('openStudioPane switches existing tab or opens via host sidecar link bridge, and pinRightPane studio triggers once per conversation', async () => {
  const makeEl = (tag, { id = '', className = '', attrs = {}, text = '' } = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className,
      attrs: new Map(Object.entries(attrs)),
      children: [],
      parentElement: null,
      textContent: text,
      isConnected: true,
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains(c) { return String(el.className || '').split(/\s+/).includes(c); },
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 40, right: 400, bottom: 40 }),
      matches: () => false,
      animate: () => ({ cancel() {}, finish() {} }),
      insertBefore(c) { return this.appendChild(c); },
      clicks: 0,
      setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      hasAttribute(k) { return this.attrs.has(k); },
      removeAttribute(k) { this.attrs.delete(k); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...nodes) { for (const c of nodes) this.appendChild(c); },
      remove() { if (this.parentElement) { const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; } },
      addEventListener() {},
      removeEventListener() {},
      click() { this.clicks++; },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '[data-testid="conversation-view"]' && cur.getAttribute('data-testid') === 'conversation-view') return cur;
          if (sel === '[data-testid="agent-input-box"]' && cur.getAttribute('data-testid') === 'agent-input-box') return cur;
          if (sel === '[data-cascade-id]' && cur.hasAttribute('data-cascade-id')) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            const match =
              (sel === '[data-testid="agent-input-box"] .surface-composer-card' && c.className.includes('surface-composer-card')) ||
              (sel === '[data-aux-pane-open]' && c.hasAttribute('data-aux-pane-open')) ||
              (sel === '[data-side-panel-strip]' && c.hasAttribute('data-side-panel-strip')) ||
              (sel === '[data-testid="toggle-aux-sidebar"]' && c.getAttribute('data-testid') === 'toggle-aux-sidebar') ||
              (sel === 'button' && c.tagName === 'BUTTON') ||
              (sel === '.agy-composer-footer' && c.className.includes('agy-composer-footer'));
            if (match) out.push(c);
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
  const root = body.appendChild(makeEl('div', { id: 'root' }));
  const conv = root.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '11111111-1111-4111-8111-111111111111' } }));
  const inputBox = conv.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));

  const auxPane = root.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'false' } }));
  const toggleBtn = auxPane.appendChild(makeEl('button', { attrs: { 'data-testid': 'toggle-aux-sidebar' } }));
  const strip = auxPane.appendChild(makeEl('div', { attrs: { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__google' } }));

  const sidecarCalls = [];
  root.__reactContainer$test = {
    current: {
      child: {
        memoizedProps: {
          value: {
            resolveSidecarLink: (t) => (/agy-claude-studio\/studio/.test(t) ? { title: t } : null),
            onSidecarLinkClick: (t) => { sidecarCalls.push(t); },
          },
        },
      },
    },
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Test - Antigravity',
    getElementById: (id) => (id === 'root' ? root : null),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };

  const timers = new Set();
  const sandbox = {
    document: doc,
    location: { href: 'https://127.0.0.1:2015/c/11111111-1111-4111-8111-111111111111', protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/11111111-1111-4111-8111-111111111111' },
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
    // 1. With pinRightPane: 'studio' and no tab yet -> opens via host sidecar link bridge ONCE for convo-1
    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] }),
      sandbox
    );
    assert.deepEqual(sidecarCalls, ['agy-claude-studio/studio/'], 'Auto-opens Claude Studio pane once when entering conversation');

    // Re-syncing same conversation must NOT re-trigger (polite: never steals focus!)
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(sidecarCalls.length, 1, 'Must not re-open Claude Studio within the same conversation');

    // 2. Switching to a new conversation triggers once again
    conv.setAttribute('data-cascade-id', '22222222-2222-4222-8222-222222222222');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(sidecarCalls.length, 2, 'Auto-opens Claude Studio once when switching to a new conversation');

    // A cached bridge belonging to another conversation is not a safe fallback.
    root.__reactContainer$test.current.child.memoizedProps.value.cascadeId = '33333333-3333-4333-8333-333333333333';
    assert.equal(sandbox.window.__agClaudeStudio.openStudioPane().ok, false);
    assert.equal(sidecarCalls.length, 2);

    // 2b. Legacy usage-monitor target is no longer supported
    const umRes = sandbox.window.__agClaudeStudio.openRightSidecarPane('usage-monitor');
    assert.equal(umRes.ok, false);
    assert.equal(umRes.status, 'invalid_target');

    // 3. Explicit openStudioPane when tab already exists expands closed pane & clicks tab
    const studioTabBtn = strip.appendChild(makeEl('button', { text: 'Claude Studio' }));
    const res = sandbox.window.__agClaudeStudio.openStudioPane({ forceSwitch: true });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'switched');
    assert.equal(toggleBtn.clicks, 1, 'Expands closed aux pane before switching tab');
    assert.equal(studioTabBtn.clicks, 1, 'Clicks existing Claude Studio tab');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('persistent Claude Studio dock stays pinned across Studio tab / closed aux (solo mode), bounces back when other tabs exist, hides slot on collapse, and cleans up on REMOVE_EXPRESSION', async () => {
  const makeEl = (tag, { id = '', className = '', attrs = {}, text = '', rect = null } = {}) => {
    const styleProps = new Map();
    const classes = new Set((className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      attrs: new Map(Object.entries(attrs)),
      children: [],
      parentElement: null,
      textContent: text,
      innerHTML: '',
      clicks: 0,
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === docEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get firstElementChild() { return this.children[0] || null; },
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
        contains(c) { return classes.has(c); },
      },
      getBoundingClientRect: () => rect || (
        classes.has('ag-cs-dock-body')
          ? { left: 700, top: 70, width: 310, height: 900, right: 1010, bottom: 970 }
          : { left: 257, top: 30, width: 1664, height: 1002, right: 1921, bottom: 1032 }
      ),
      matches: () => false,
      animate: () => ({ cancel() {}, finish() {} }),
      setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      hasAttribute(k) { return this.attrs.has(k); },
      removeAttribute(k) { this.attrs.delete(k); },
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      append(...nodes) { for (const c of nodes) this.appendChild(c); },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, c);
        else this.children.push(c);
        return c;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
        }
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatch(type, ev = {}) { for (const fn of [...(listeners.get(type) || [])]) fn(ev); },
      click() {
        this.clicks++;
        for (const fn of listeners.get('click') || []) fn({ stopPropagation() {}, preventDefault() {} });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '[data-testid="sidecar-iframe-slot"]' && cur.getAttribute('data-testid') === 'sidecar-iframe-slot') return cur;
          if (sel === '[data-testid="conversation-view"]' && cur.getAttribute('data-testid') === 'conversation-view') return cur;
          if (sel === '[data-testid="aux-pane-split"]' && cur.getAttribute('data-testid') === 'aux-pane-split') return cur;
          if (sel === '[data-testid="agent-input-box"]' && cur.getAttribute('data-testid') === 'agent-input-box') return cur;
          if (sel === '[data-testid="toggle-aux-sidebar"]' && cur.getAttribute('data-testid') === 'toggle-aux-sidebar') return cur;
          if (sel === '[data-cascade-id]' && cur.hasAttribute('data-cascade-id')) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(',').map((s) => s.trim());
        const matchOne = (c, p) => {
          if (p === 'button') return c.tagName === 'BUTTON';
          if (p === '[data-testid="conversation-view"]') return c.getAttribute('data-testid') === 'conversation-view';
          if (p === '[data-testid="aux-pane-split"]') return c.getAttribute('data-testid') === 'aux-pane-split';
          if (p === '[data-aux-pane-open]') return c.hasAttribute('data-aux-pane-open');
          if (p === '[data-side-panel-strip]') return c.hasAttribute('data-side-panel-strip');
          if (p === '[data-testid="toggle-aux-sidebar"]') return c.getAttribute('data-testid') === 'toggle-aux-sidebar';
          if (p === '[data-testid="toggle-maximize-pane"]') return c.getAttribute('data-testid') === 'toggle-maximize-pane';
          if (p === '[data-testid="browser-url-input"]') return c.getAttribute('data-testid') === 'browser-url-input';
          if (p === '[data-testid="ag-cs-dock-chat-exit-btn"]') return c.getAttribute('data-testid') === 'ag-cs-dock-chat-exit-btn';
          if (p === '[data-testid="side-panel-new-tab-button"]') return c.getAttribute('data-testid') === 'side-panel-new-tab-button';
          if (p === 'iframe[src*="agy-claude-studio--studio"]') return c.tagName === 'IFRAME' && String(c.getAttribute('src') || '').includes('agy-claude-studio--studio');
          if (p === '[data-ag-cs-dock-open]') return c.hasAttribute('data-ag-cs-dock-open');
          if (p === '[data-ag-cs-dock-solo]') return c.hasAttribute('data-ag-cs-dock-solo');
          if (p === '[data-ag-cs-dock-aux-max]') return c.hasAttribute('data-ag-cs-dock-aux-max');
          if (p === '[data-ag-cs-dock-chat-mode]') return c.hasAttribute('data-ag-cs-dock-chat-mode');
          if (p === '[data-ag-cs-chat-mode]') return c.hasAttribute('data-ag-cs-chat-mode');
          if (p === '[data-ag-cs-docked-slot]') return c.hasAttribute('data-ag-cs-docked-slot');
          if (p === '[data-ag-cs-dock-hidden]') return c.hasAttribute('data-ag-cs-dock-hidden');
          if (p === '.ag-cs-pinned-dock') return c.classList.contains('ag-cs-pinned-dock');
          if (p === '.ag-cs-dock-toolbar-btn') return c.classList.contains('ag-cs-dock-toolbar-btn');
          if (p === '[data-testid="pane-titlebar-toolbar"]') return c.getAttribute('data-testid') === 'pane-titlebar-toolbar';
          if (p === '[data-testid="agent-input-box"] .surface-composer-card') return c.classList.contains('surface-composer-card');
          if (p === '.agy-composer-footer') return c.classList.contains('agy-composer-footer');
          return false;
        };
        const walk = (n) => {
          for (const c of n.children) {
            if (parts.some((p) => matchOne(c, p))) out.push(c);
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
  const body = docEl.appendChild(makeEl('body', { className: 'theme-light' }));
  const root = body.appendChild(makeEl('div', { id: 'root' }));
  const topControls = root.appendChild(makeEl('div', {
    className: 'absolute right-0 z-50 flex items-center shrink-0',
    rect: { left: 1852, top: 30, width: 68, height: 40, right: 1920, bottom: 70 },
  }));
  const topControlsInner = topControls.appendChild(makeEl('div', {
    className: 'relative flex items-center gap-1 pr-2',
    rect: { left: 1852, top: 36, width: 68, height: 28, right: 1920, bottom: 64 },
  }));
  topControlsInner.appendChild(makeEl('button', { attrs: { 'data-testid': 'toggle-maximize-pane' } }));
  const toggleAuxBtn = topControlsInner.appendChild(makeEl('button', { attrs: { 'data-testid': 'toggle-aux-sidebar' } }));

  const split = root.appendChild(makeEl('div', {
    attrs: { 'data-testid': 'aux-pane-split' },
    rect: { left: 257, top: 30, width: 1664, height: 1002, right: 1921, bottom: 1032 },
  }));
  const chatCol = split.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '33333333-3333-4333-8333-333333333333' } }));
  const nativeSplitter = split.appendChild(makeEl('div', { className: 'native-splitter' }));
  const auxWrap = split.appendChild(makeEl('div', { className: 'aux-wrap' }));
  const auxPane = auxWrap.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } }));
  const strip = auxPane.appendChild(makeEl('div', { attrs: { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__google' } }));
  const studioTabBtn = strip.appendChild(makeEl('button', {
    text: 'Claude Studio',
    attrs: { 'data-tab-id': 'sidecar__agy-claude-studio/studio__/' },
  }));
  const newTabBtn = strip.appendChild(makeEl('button', {
    text: '',
    attrs: { 'data-testid': 'side-panel-new-tab-button', 'aria-label': '新标签页' },
  }));
  newTabBtn.addEventListener('click', () => {
    strip.setAttribute('data-active-tab-id', 'newTab__empty');
  });
  const overlay = root.appendChild(makeEl('div', {
    className: 'sidecar-overlay',
    rect: { left: 257, top: 30, width: 1664, height: 1002, right: 1921, bottom: 1032 },
  }));
  const origin = 'http://127.0.0.1:4332';
  const src = origin + '/agy-claude-studio--studio/';
  const studioSlot = overlay.appendChild(makeEl('div', { attrs: { 'data-testid': 'sidecar-iframe-slot',
    'data-sidecar-id': 'agy-claude-studio/studio', 'data-sidecar-url': src } }));
  const frame = studioSlot.appendChild(makeEl('iframe', { attrs: { src } }));
  const posts = [];
  frame.contentWindow = { postMessage: (msg, origin) => posts.push({ ...msg, origin }) };
  const nativeSlotStyle = studioSlot.style;
  for (const method of ['setProperty', 'removeProperty']) nativeSlotStyle[method] = () => assert.fail('React owns slot style');

  const docListeners = new Map();
  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Dock Test - Antigravity',
    getElementById: (id) => (id === 'root' ? root : null),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    createElement: (tag) => makeEl(tag),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchClick(target) {
      for (const fn of docListeners.get('click') || []) fn({ target, isTrusted: true });
    },
  };

  const storage = new Map();
  const timers = new Set();
  const winListeners = new Map();
  let hostResizeCount = 0;
  const sandbox = {
    document: doc,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    location: { href: 'https://127.0.0.1:2015/c/33333333-3333-4333-8333-333333333333', protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/33333333-3333-4333-8333-333333333333' },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    URL,
    ResizeObserver: class { constructor(cb) { this.cb = cb; } observe(el) { if (el === split) split.fireResize = this.cb; } disconnect() {} },
    addEventListener: (ev, fn) => {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener: (ev, fn) => {
      const list = winListeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent: (ev) => {
      const type = ev?.type || '';
      if (type === 'resize') hostResizeCount += 1;
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
      return true;
    },
    Event: class { constructor(type) { this.type = type; } },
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
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] }),
      sandbox
    );

    // 0. CSS pins dock to the far right (order: 99) while keeping native aux pane as :last-child
    const cssText = cdp.readCss();
    assert.match(cssText, /\.ag-cs-pinned-dock\s*\{[^}]*\border:\s*99\s*;/, 'Pinned dock CSS must force far-right flex order');
    assert.match(cssText, /\[data-testid="aux-pane-split"\]\[data-ag-cs-dock-open="1"\]\s+\.ag-cs-dock-head/, 'Dock header must reserve top-right controls padding in both solo and 3-column modes');
    assert.match(cssText, /\[data-side-panel-strip\]\s*\{\s*padding-right:\s*max\(8px,\s*calc\(var\(--ag-cs-dock-solo-pr/, 'Middle aux strip must compensate right padding for far-right dock');
    assert.match(cssText, />\s*:last-child(?::not\(\.ag-cs-pinned-dock\))?\s*>\s*\[data-split-sized\]/, 'Inner split-sized container must match clamped aux pane max-width');

    // 1. Active Browser tab with pinRightPane='studio' -> DOM stays before nativeSplitter while CSS places dock far right
    const dockEl = split.children[1];
    assert.ok(dockEl && dockEl.classList.contains('ag-cs-pinned-dock'), 'Dock must insert right before native splitter');
    assert.equal(split.children[0], chatCol);
    assert.equal(split.children[2], nativeSplitter);
    assert.equal(split.getAttribute('data-ag-cs-dock-open'), '1');
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false);
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '310px');
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-solo-pr'), '76px', 'Must reserve top-right controls padding in 3-column mode too');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-left'), '443px');
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-top'), '40px');
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-width'), '310px');
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-height'), '900px');

    const request = posts.find(msg => msg.type === 'ag-cs:request-dock-min-width');
    assert.equal(request.origin, origin);
    assert.ok(Number.isSafeInteger(request.requestId) && request.requestId > 0);
    const send = (payload = {}, envelope = {}) => sandbox.dispatchEvent({
      type: 'message', origin, source: frame.contentWindow, ...envelope,
      data: { type: 'ag-cs:dock-min-width', requestId: request.requestId, minWidth: 338, ...payload },
    });
    const dockWidth = () => split.style.getPropertyValue('--ag-cs-dock-w');
    const flush = () => new Promise(resolve => setTimeout(resolve, 16));
    for (const bad of ['', 'null', '*', 'http://localhost:4332', origin + '/']) send({}, { origin: bad });
    send({}, { source: {} });
    send({ type: 'other' });
    send({ requestId: request.requestId + 1 });
    send({ extra: 1 });
    for (const bad of [NaN, Infinity, -Infinity, null, false, '340', 0, -1]) send({ minWidth: bad });
    await flush();
    assert.equal(dockWidth(), '310px', 'wrong source, origin, generation, and payload cannot change width');
    send({ minWidth: 337.3 });
    assert.equal(dockWidth(), '310px', 'message handler does not synchronously lay out');
    await flush();
    assert.equal(dockWidth(), '338px');

    const wide = split.getBoundingClientRect;
    split.getBoundingClientRect = () => ({ ...wide(), width: 900 });
    split.fireResize();
    await flush();
    assert.equal(dockWidth(), '252px', 'split-only resize yields the measured floor, reserving 648px');
    split.getBoundingClientRect = wide;
    split.fireResize();
    await flush();
    assert.equal(dockWidth(), '338px', 'wide split restores the measurement, not the squeezed width');
    assert.equal(storage.has('agCsPinnedDockWidth'), false);

    frame.dispatch('load'); // New document, same frame element and WindowProxy.
    await flush();
    const nextRequest = posts.filter(m => m.type === 'ag-cs:request-dock-min-width').at(-1);
    assert.notEqual(nextRequest.requestId, request.requestId);
    assert.equal(nextRequest.origin, origin);
    send({ minWidth: 340 }); // Queued report for the previous document.
    await flush();
    assert.equal(dockWidth(), '310px');
    send({ requestId: nextRequest.requestId, minWidth: 327 });
    await flush();
    assert.equal(dockWidth(), '327px');

    // 2. Collapsing dock shrinks to 28px rail, notifies host aux layout to shift cleanly, releases docked slot, and marks slot hidden
    const resizeBeforeCollapse = hostResizeCount;
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    assert.ok(posts.some(m => m.type === 'ag-cs:release-dock-min-width' && m.requestId === nextRequest.requestId && m.origin === origin));
    assert.equal(dockEl.classList.contains('is-collapsed'), true);
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '28px');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(studioSlot.getAttribute('data-ag-cs-dock-hidden'), '1');
    assert.ok(hostResizeCount > resizeBeforeCollapse, 'Collapsing far-right dock in 3-column mode must notify host aux layout');

    // openStudioPane expands collapsed pinned dock instead of reverting to native tab
    const resizeBeforeExpand = hostResizeCount;
    const expandRes = sandbox.window.__agClaudeStudio.openStudioPane({ forceSwitch: true });
    assert.equal(expandRes.ok, true);
    assert.equal(expandRes.status, 'dock_expanded');
    assert.equal(dockEl.classList.contains('is-collapsed'), false);
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);
    assert.equal(studioTabBtn.clicks, 0, 'Must not click native Studio tab when pinned dock handles it');
    assert.ok(hostResizeCount > resizeBeforeExpand, 'Expanding far-right dock in 3-column mode must notify host aux layout');

    // 3. Switching active tab to Claude Studio (with no other tabs) stays pinned in solo mode (never reverts to regular sidebar!)
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock must stay mounted on Studio tab');
    assert.equal(split.getAttribute('data-ag-cs-dock-open'), '1');
    assert.equal(split.getAttribute('data-ag-cs-dock-solo'), '1');
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-solo-pr'), '76px');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(sandbox.window.__agClaudeStudio.getState().pinnedDockSolo, true);

    // Collapsing in solo mode hides the Studio slot cleanly so it never ghosts over the chat pane
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(studioSlot.getAttribute('data-ag-cs-dock-hidden'), '1');
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(false);
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);

    // 4. Closing the native aux sidebar keeps the pinned dock mounted in solo mode
    auxPane.setAttribute('data-aux-pane-open', 'false');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock must stay mounted when native aux pane is closed');
    assert.equal(split.getAttribute('data-ag-cs-dock-solo'), '1');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 4b. User explicitly clicking toggle-aux-sidebar while only Studio tab exists opens blank New Tab in column 3 (never swallows right blank pane!)
    doc.dispatchClick(toggleAuxBtn);
    auxPane.setAttribute('data-aux-pane-open', 'true');
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(newTabBtn.clicks, 1, 'Clicks native New Tab button when user opens right sidebar with only Studio tab');
    assert.equal(strip.getAttribute('data-active-tab-id'), 'newTab__empty');
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false, 'Right blank panel must stay visible in 3-column mode');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 5. Re-opening aux pane with another tab + clicking Plugins -> Claude Studio while collapsed auto-expands dock & bounces back to Browser tab
    auxPane.setAttribute('data-aux-pane-open', 'true');
    const browserTabBtn = strip.appendChild(makeEl('button', {
      text: 'Browser',
      attrs: { 'data-tab-id': 'browser__google' },
    }));
    browserTabBtn.addEventListener('click', () => {
      strip.setAttribute('data-active-tab-id', 'browser__google');
    });
    strip.setAttribute('data-active-tab-id', 'browser__google');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false);

    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(browserTabBtn.clicks, 1, 'Bounces native aux strip back to open Browser tab');
    assert.equal(strip.getAttribute('data-active-tab-id'), 'browser__google');
    assert.equal(dockEl.classList.contains('is-collapsed'), false, 'Auto-expands collapsed pinned dock when re-entering Claude Studio');
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false, 'Remains in 3-column mode');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 5b. When right sidebar is CLOSED (even with dormant Browser tab in strip), clicking Plugins -> Claude Studio
    // stays in solo pinned mode, expands collapsed dock, and closes the unwanted aux sidebar without waking Browser
    const prevBrowserClicks = browserTabBtn.clicks;
    toggleAuxBtn.addEventListener('click', () => {
      const next = auxPane.getAttribute('data-aux-pane-open') === 'true' ? 'false' : 'true';
      auxPane.setAttribute('data-aux-pane-open', next);
    });
    auxPane.setAttribute('data-aux-pane-open', 'false');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    // Simulate Plugins -> Claude Studio opening auxPane to Studio tab (without user clicking toggle-aux-sidebar)
    auxPane.setAttribute('data-aux-pane-open', 'true');
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(auxPane.getAttribute('data-aux-pane-open'), 'false', 'Must close aux sidebar back when it was closed before Plugins -> Claude Studio');
    assert.equal(browserTabBtn.clicks, prevBrowserClicks, 'Must not wake dormant non-Studio tab when aux was closed');
    assert.equal(dockEl.classList.contains('is-collapsed'), false, 'Auto-expands collapsed pinned dock');
    assert.equal(split.getAttribute('data-ag-cs-dock-solo'), '1', 'Stays in solo pinned mode');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 5c. Opening another plugin (e.g. Swarm) opens Column 3 normally without interference
    auxPane.setAttribute('data-aux-pane-open', 'true');
    strip.setAttribute('data-active-tab-id', 'sidecar__swarm/swarm_board__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(auxPane.getAttribute('data-aux-pane-open'), 'true');
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false, 'Other plugin opens Column 3 alongside pinned Studio dock');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 5d. Maximizing the right aux pane (e.g. fullscreen browser/file viewer) keeps the pinned Studio dock & iframe
    // visible on the right across maximizing, settled overlaid, and restoring transitions; collapsing while maximized
    // uses the slim 28px rail (not 0px hidden toolbar), and Chat browser mode shows the Dock bottom exit button.
    chatCol.setAttribute('data-split-overlaid', 'true');
    split.setAttribute('data-split-transition', 'maximizing');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.getAttribute('data-ag-cs-dock-aux-max'), '1', 'Marks split aux-maximized during maximize');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keeps Studio docked while aux pane is maximized');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false, 'Does not hide Studio iframe while aux pane is maximized');
    assert.equal(sandbox.window.__agClaudeStudio.getState().pinnedDockAuxMaximized, true);
    assert.equal(dockEl.hasAttribute('data-ag-cs-chat-mode'), false, 'Non-browser maximized pane does not show Chat exit footer');

    // Settled maximized state (transition cleared, data-split-overlaid remains; host also sets
    // visibility: hidden on the overlaid conversation-view underneath — Dock must stay mounted!)
    split.removeAttribute('data-split-transition');
    chatCol.style.visibility = 'hidden';
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.getAttribute('data-ag-cs-dock-aux-max'), '1', 'Marks split aux-maximized while overlaid');
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), dockEl, 'Keeps Studio Dock mounted even when overlaid conversation-view has visibility: hidden');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keeps Studio docked while aux pane remains overlaid');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);

    // Chat browser maximized mode activates Dock bottom exit button only for gemini.google.com tabs
    const urlInput = auxWrap.appendChild(makeEl('input', { attrs: { 'data-testid': 'browser-url-input', value: 'https://gemini.google.com/app' } }));
    urlInput.value = 'https://gemini.google.com/app';
    let maxToggleClicks = 0;
    const maxToggleBtn = topControlsInner.querySelector('[data-testid="toggle-maximize-pane"]');
    const onMaxToggleClick = () => {
      maxToggleClicks += 1;
      chatCol.removeAttribute('data-split-overlaid');
    };
    maxToggleBtn.addEventListener('click', onMaxToggleClick);
    strip.setAttribute('data-active-tab-id', 'browser__google');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', sidebarExtensionsSection: true, pinnedToolbarPlugins: [] });
    assert.equal(dockEl.getAttribute('data-ag-cs-chat-mode'), '1', 'Marks Dock in Chat mode when maximized on gemini.google.com');
    assert.equal(split.getAttribute('data-ag-cs-dock-chat-mode'), '1');
    assert.equal(sandbox.window.__agClaudeStudio.getState().pinnedDockChatMode, true);
    const exitChatBtn = dockEl.querySelector('[data-testid="ag-cs-dock-chat-exit-btn"]');
    assert.ok(exitChatBtn, 'Renders Exit Chat Mode button in Dock footer');

    // Switching URL to a non-Chat site hides the Chat exit button while keeping Dock visible
    urlInput.value = 'https://github.com/eosglyph/agy-claude-studio';
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', sidebarExtensionsSection: true, pinnedToolbarPlugins: [] });
    assert.equal(dockEl.hasAttribute('data-ag-cs-chat-mode'), false, 'Hides Chat exit footer on non-Gemini browser tabs');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keeps Studio Dock visible for non-Chat browser tabs too');

    // Switch back to Gemini and click Exit Chat Mode button
    urlInput.value = 'https://gemini.google.com/app';
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', sidebarExtensionsSection: true, pinnedToolbarPlugins: [] });
    assert.equal(dockEl.getAttribute('data-ag-cs-chat-mode'), '1');
    exitChatBtn.click();
    assert.equal(maxToggleClicks, 1, 'Exit Chat Mode button clicks toggle-maximize-pane');
    urlInput.remove();
    strip.setAttribute('data-active-tab-id', 'sidecar__swarm/swarm_board__/');

    // Restoring transition (data-split-overlaid removed, data-split-transition="restoring" still active)
    chatCol.removeAttribute('data-split-overlaid');
    chatCol.style.visibility = '';
    split.setAttribute('data-split-transition', 'restoring');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.getAttribute('data-ag-cs-dock-aux-max'), '1', 'Keeps aux-max marker during restoring slide animation');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keeps Studio docked during restoring slide animation');
    assert.equal(dockEl.hasAttribute('data-ag-cs-chat-mode'), false, 'Hides Chat exit footer once restoring begins');

    // Settled restored state -> clears aux-max marker cleanly
    split.removeAttribute('data-split-transition');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.hasAttribute('data-ag-cs-dock-aux-max'), false, 'Clears aux-max attribute once restored');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keeps Studio iframe docked after restore');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);
    assert.equal(sandbox.window.__agClaudeStudio.getState().pinnedDockAuxMaximized, false);

    // Nested split child with data-split-overlaid must NOT falsely trigger aux-pane maximize
    const nestedSplitChild = auxWrap.appendChild(makeEl('div', { attrs: { 'data-split-overlaid': 'true' } }));
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.hasAttribute('data-ag-cs-dock-aux-max'), false, 'Ignores nested split overlaid attr');
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    nestedSplitChild.remove();

    // 5e. When pane-titlebar-toolbar exists, collapsing shrinks dock to 0px and mounts a single sparkle button before native actions
    const titlebarToolbar = chatCol.appendChild(makeEl('div', {
      attrs: { 'data-testid': 'pane-titlebar-toolbar' },
      rect: { left: 1200, top: 36, width: 320, height: 28, right: 1520, bottom: 64 },
    }));
    const capsuleHost = titlebarToolbar.appendChild(makeEl('div', { className: 'wm-capsule-host' }));
    const nativeBtnGroup = titlebarToolbar.appendChild(makeEl('div', { className: 'flex items-center gap-1' }));
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    assert.equal(dockEl.classList.contains('is-toolbar-collapsed'), true, 'Uses 0px toolbar-collapsed mode when titlebar toolbar exists');
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '0px');
    const tbBtn = titlebarToolbar.querySelector('.ag-cs-dock-toolbar-btn');
    assert.ok(tbBtn, 'Mounts sparkle expand button in pane-titlebar-toolbar');
    assert.equal(titlebarToolbar.children[0], capsuleHost, 'Keeps third-party capsule host on the left');
    assert.equal(titlebarToolbar.children[1], tbBtn, 'Places sparkle button right before native toolbar icons');
    assert.equal(titlebarToolbar.children[2], nativeBtnGroup);
    tbBtn.click();
    assert.equal(dockEl.classList.contains('is-collapsed'), false, 'Clicking toolbar sparkle expands Studio dock');
    assert.equal(dockEl.classList.contains('is-toolbar-collapsed'), false);
    assert.equal(titlebarToolbar.querySelector('.ag-cs-dock-toolbar-btn'), null, 'Removes toolbar sparkle button once expanded');

    // A native split drag can cross the Dock threshold without a window event.
    split.getBoundingClientRect = () => ({ ...wide(), width: 559 });
    split.fireResize();
    await flush();
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), null);
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false);
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '');
    split.getBoundingClientRect = wide;
    sandbox.dispatchEvent({ type: 'resize' });
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 6. REMOVE_EXPRESSION tears everything down cleanly including solo/aux-max/hidden attrs and toolbar button
    chatCol.setAttribute('data-split-overlaid', 'true');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.getAttribute('data-ag-cs-dock-aux-max'), '1');
    // Collapsing while maximized keeps slim 28px rail (never 0px toolbar-collapsed behind overlaid pane)
    sandbox.window.__agClaudeStudio.setPinnedDockCollapsed(true);
    assert.equal(dockEl.classList.contains('is-toolbar-collapsed'), false, 'Uses slim 28px rail instead of covered toolbar when collapsing during maximize');
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '28px');
    assert.equal(studioSlot.getAttribute('data-ag-cs-dock-hidden'), '1');
    chatCol.removeAttribute('data-split-overlaid');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(titlebarToolbar.querySelector('.ag-cs-dock-toolbar-btn'), 'Toolbar button mounted once unmaximized');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(winListeners.get('message').length, 0, 'both width and theme listeners removed');
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-w'), '');
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), null);
    assert.equal(titlebarToolbar.querySelector('.ag-cs-dock-toolbar-btn'), null, 'REMOVE_EXPRESSION removes toolbar sparkle button');
    assert.equal(split.hasAttribute('data-ag-cs-dock-open'), false);
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false);
    assert.equal(split.hasAttribute('data-ag-cs-dock-aux-max'), false);
    assert.equal(split.hasAttribute('data-ag-cs-dock-chat-mode'), false);
    assert.equal(split.style.getPropertyValue('--ag-cs-dock-solo-pr'), '');
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(studioSlot.hasAttribute('data-ag-cs-dock-hidden'), false);
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-width'), '');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('disabling composerRestyle keeps HUD stats active and places periodic/orchestrator controls on a single inline row', () => {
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
      get nextSibling() {
        if (!this.parentElement) return null;
        const i = this.parentElement.children.indexOf(this);
        return i >= 0 ? this.parentElement.children[i + 1] || null : null;
      },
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
  const flexRow = footer.appendChild(makeEl('div', { className: 'flex items-center gap-1 min-w-0' }));
  const modelWrap = flexRow.appendChild(makeEl('div', { className: 'min-w-0 no-focus-agent-input' }));
  const modelBtn = modelWrap.appendChild(makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon High' }));
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      modelOptions: [
        { label: 'Gemini 4 Neon (High)', value: 1532 },
        { label: 'Orchestrator (Neon)', value: 1537 },
      ],
      selectedModel: { label: 'Gemini 4 Neon (High)', value: 1532 },
      setSelectedModel: () => {},
    },
    return: null,
  };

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
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: false,
        usageStatsEnabled: true,
        hudTopBar: true,
        hudBottomBar: true,
        inlineStats: true,
      }),
      sandbox
    );
    // Orchestrator switch mounts in flexRow alongside modelWrap (NOT inside block modelWrap); no duplicate sparkle trigger
    const psBtn = card.querySelector('.ag-cs-periodic-trigger');
    const orchBtn = card.querySelector('.ag-cs-orch-switch');
    assert.equal(psBtn, null, 'No duplicate sparkle trigger should mount alongside native model icon');
    assert.ok(orchBtn, 'Orchestrator switch must render when composerRestyle is false');
    assert.equal(orchBtn.parentElement, flexRow, 'Orchestrator switch must mount in flex row, not inside block modelWrap');
    assert.deepEqual(flexRow.children, [modelWrap, orchBtn], 'Inline order must be [Model] [协作] on one row');

    // Disabling composerRestyle must NOT disable HUD stats!
    assert.ok(card.querySelector('.ag-cs-hud-top-bar'), 'Top HUD bar must stay mounted when composerRestyle is false');
    assert.ok(card.querySelector('.ag-cs-hud-bottom-bar'), 'Bottom HUD bar must stay mounted when composerRestyle is false');
    assert.ok(footer.querySelector('.ag-cs-inline-stats'), 'Inline stats must stay mounted when composerRestyle is false');
    assert.ok(footer.querySelector('.ag-cs-context-ring'), 'Context ring must stay mounted when composerRestyle is false');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

function createDockObserverFixture() {
  const timers = new Set();
  const docListeners = new Map();
  let observerCb = null;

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
      clicks: 0,
      _rect: opts.rect || { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900 },
      _text: opts.text || '',
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined ? !classes.has(c) : f) classes.add(c); else classes.delete(c); },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      get firstElementChild() { return children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      insertBefore(c, ref) {
        if (c.parentElement) {
          const old = c.parentElement.children.indexOf(c);
          if (old >= 0) c.parentElement.children.splice(old, 1);
        }
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      click() {
        this.clicks += 1;
        for (const fn of [...(listeners.get('click') || [])]) fn({ target: this });
      },
      getBoundingClientRect() { return this._rect; },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        let cur = this;
        while (cur) {
          for (const s of sels) {
            if (cur.matches(s)) return cur;
            if (s === '[data-testid="aux-pane-split"]' && cur.getAttribute('data-testid') === 'aux-pane-split') return cur;
            if (s === '[data-aux-pane-open]' && cur.hasAttribute('data-aux-pane-open')) return cur;
            if (s === '[data-side-panel-strip]' && cur.hasAttribute('data-side-panel-strip')) return cur;
            if (s === '[data-testid="sidecar-iframe-slot"]' && cur.getAttribute('data-testid') === 'sidecar-iframe-slot') return cur;
            if (s === '[data-tab-id]' && cur.hasAttribute('data-tab-id')) return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(',').map((s) => s.trim());
        const walk = (n) => {
          for (const c of n.children) {
            const ok = parts.some((p) => {
              if (p === '[data-testid="conversation-view"]') return c.getAttribute('data-testid') === 'conversation-view';
              if (p === '[data-testid="aux-pane-split"]') return c.getAttribute('data-testid') === 'aux-pane-split';
              if (p === '[data-aux-pane-open]') return c.hasAttribute('data-aux-pane-open');
              if (p === '[data-side-panel-strip]') return c.hasAttribute('data-side-panel-strip');
              if (p === '[data-testid="toggle-aux-sidebar"]') return c.getAttribute('data-testid') === 'toggle-aux-sidebar';
              if (p === '[data-testid="side-panel-new-tab-button"]') return c.getAttribute('data-testid') === 'side-panel-new-tab-button';
              if (p === 'iframe[src*="agy-claude-studio--studio"]') return c.tagName === 'IFRAME' && (c.getAttribute('src') || '').includes('agy-claude-studio--studio');
              if (p === '[data-testid="sidecar-iframe-slot"]') return c.getAttribute('data-testid') === 'sidecar-iframe-slot';
              if (p === '.ag-cs-pinned-dock') return c.classList.contains('ag-cs-pinned-dock');
              if (p === '.ag-cs-dock-body') return c.classList.contains('ag-cs-dock-body');
              if (p === 'button') return c.tagName === 'BUTTON';
              return c.matches(p);
            });
            if (ok) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

  const html = makeEl('html');
  const head = html.appendChild(makeEl('head'));
  const body = html.appendChild(makeEl('body', { className: 'theme-dark' }));
  const convo = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view' } }));
  const split = convo.appendChild(makeEl('div', {
    attrs: { 'data-testid': 'aux-pane-split' },
    rect: { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900 },
  }));
  split.appendChild(makeEl('div', { className: 'chat-col' }));
  split.appendChild(makeEl('div', { className: 'native-splitter' }));
  const auxPane = split.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } }));
  const strip = auxPane.appendChild(makeEl('div', { attrs: { 'data-side-panel-strip': '1', 'data-active-tab-id': 'browser__1' } }));
  const browserBtn = strip.appendChild(makeEl('button', { attrs: { 'data-tab-id': 'browser__1' }, text: 'Browser' }));
  strip.appendChild(makeEl('button', { attrs: { 'data-tab-id': 'sidecar__agy-claude-studio/studio__/' }, text: 'Claude Studio' }));
  const newTabBtn = strip.appendChild(makeEl('button', { attrs: { 'data-testid': 'side-panel-new-tab-button' } }));
  const toggleAuxBtn = body.appendChild(makeEl('button', { attrs: { 'data-testid': 'toggle-aux-sidebar' } }));
  const overlay = body.appendChild(makeEl('div', { rect: { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900 } }));
  const studioSlot = overlay.appendChild(makeEl('div', { attrs: { 'data-testid': 'sidecar-iframe-slot' } }));
  studioSlot.appendChild(makeEl('iframe', { attrs: { src: 'plugin://agy-claude-studio--studio/' } }));

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    createElement: (t) => makeEl(t, { rect: { left: 450, top: 40, width: 310, height: 860, right: 760, bottom: 900 } }),
    getElementById: (id) => html.querySelectorAll('*').find((e) => e.getAttribute('id') === id) || null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };

  let rafCalls = 0;
  const sandbox = {
    document: doc,
    location: { href: 'https://127.0.0.1:2015/c/44444444-4444-4444-8444-444444444444', protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/44444444-4444-4444-8444-444444444444' },
    URL,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => {
      rafCalls += 1;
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
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return { sandbox, makeEl, timers, body, convo, split, auxPane, strip, browserBtn, newTabBtn, toggleAuxBtn,
    overlay, studioSlot, mutate: (records) => observerCb(records), rafCount: () => rafCalls };
}

test('Dock reacts to real MutationObserver attribute changes, guards narrow windows before clicking host, debounces pending host commits, and avoids steady-state rAF loops', async () => {
  const { sandbox, timers, body, split, auxPane, strip, browserBtn, newTabBtn, toggleAuxBtn, mutate: observerCb, rafCount } = createDockObserverFixture();
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio' }), sandbox);
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock mounted initially');
    await new Promise((r) => setTimeout(r, 270));

    // P2-1: Steady-state refreshConfig must NOT start a new 240ms rAF tracking loop (at most 1 rAF for scheduleSync itself)
    const rafBeforeSteady = rafCount();
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(rafCount() - rafBeforeSteady <= 1, `Steady-state sync must not run 240ms rAF loop (got ${rafCount() - rafBeforeSteady} rAFs)`);

    // P1-5: Pure attribute mutation on data-active-tab-id / data-aux-pane-open wakes Dock sync via MutationObserver
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    observerCb([{ type: 'attributes', target: strip, attributeName: 'data-active-tab-id' }]);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(browserBtn.clicks, 1, 'Attribute mutation triggered Dock sync to bounce back to browser tab');

    // P1-4 (delayed commit): While React has not committed data-active-tab-id yet, a second sync must NOT re-click browserBtn
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(browserBtn.clicks, 1, 'Pending host action prevents duplicate click before React commits');

    // React commits one frame later
    strip.setAttribute('data-active-tab-id', 'browser__1');
    observerCb([{ type: 'attributes', target: strip, attributeName: 'data-active-tab-id' }]);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(split.hasAttribute('data-ag-cs-dock-solo'), false);

    // P2: Mixed MutationObserver batch (Dock attr + childList) schedules only one sync (no duplicate scheduleDockSync + scheduleSync)
    const rafBeforeMixed = rafCount();
    observerCb([
      { type: 'attributes', target: strip, attributeName: 'data-active-tab-id' },
      { type: 'childList', target: body, addedNodes: [], removedNodes: [] },
    ]);
    assert.equal(rafCount() - rafBeforeMixed, 1, 'Mixed MutationObserver batch must schedule only 1 rAF (full sync covers Dock)');
    await new Promise((r) => setTimeout(r, 25));

    // P1-4 (narrow window): Width below 900px in 3-column mode must tear down Dock WITHOUT clicking host buttons
    const clicksBeforeNarrow = {
      browser: browserBtn.clicks,
      toggle: toggleAuxBtn.clicks,
      newTab: newTabBtn.clicks,
    };
    split._rect = { left: 0, top: 0, width: 820, height: 900, right: 820, bottom: 900 };
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), null, 'Narrow 3-column window tears down Dock');
    assert.equal(browserBtn.clicks, clicksBeforeNarrow.browser, 'Must not click otherTabBtn on narrow window');
    assert.equal(toggleAuxBtn.clicks, clicksBeforeNarrow.toggle, 'Must not click toggleAuxBtn on narrow window');
    assert.equal(newTabBtn.clicks, clicksBeforeNarrow.newTab, 'Must not click newTabBtn on narrow window');

    // P2: Pending close_aux at 820px keeps target solo mode (560px threshold) until host commits or times out
    auxPane.setAttribute('data-aux-pane-open', 'false');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Solo mode mounts cleanly at 820px');
    const toggleBeforePendingClose = toggleAuxBtn.clicks;
    const browserBeforePendingClose = browserBtn.clicks;
    auxPane.setAttribute('data-aux-pane-open', 'true');
    strip.setAttribute('data-active-tab-id', 'sidecar__agy-claude-studio/studio__/');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.equal(toggleAuxBtn.clicks, toggleBeforePendingClose + 1, 'Round 1 requests close_aux');
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock stays mounted while close_aux is pending');
    // Round 2 before host commits data-aux-pane-open="false" must keep solo 560px threshold and NOT teardown at 900px
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock must not teardown prematurely at 820px while close_aux is pending');
    assert.equal(browserBtn.clicks, browserBeforePendingClose, 'Pending close_aux must not switch to browser tab');
    auxPane.setAttribute('data-aux-pane-open', 'false');
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] });
    assert.ok(split.querySelector('.ag-cs-pinned-dock'), 'Dock remains mounted in solo mode after host commits close_aux');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Home dock waits for a validated slot, unbinds stale routes, and rebinds after chat without moving a React slot', async () => {
  const { sandbox, makeEl, timers, body, convo, split, overlay, studioSlot, strip, mutate } = createDockObserverFixture();
  const cid = '44444444-4444-4444-8444-444444444444';
  // No conversation-view or legacy Home class on cold start. Keep /c/:id stale throughout.
  convo.removeAttribute('data-testid');
  const main = split.firstElementChild;
  main.className = 'agy-sheet';
  const greeting = main.appendChild(makeEl('div', { attrs: { 'data-testid': 'home-greeting' } }));
  const frame = studioSlot.firstElementChild;
  const posts = [];
  frame.contentWindow = { postMessage(msg) { posts.push(msg); } };
  studioSlot.setAttribute('data-sidecar-id', 'agy-claude-studio/studio');
  studioSlot.style.setProperty('opacity', '0.8');
  frame.removeAttribute('src');
  const tab = strip.querySelector('button[data-tab-id="sidecar__agy-claude-studio/studio__/"]');
  const observed = new Set();
  sandbox.ResizeObserver = class {
    observe(el) { observed.add(el); }
    unobserve(el) { observed.delete(el); }
    disconnect() { observed.clear(); }
  };
  const cfg = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', homeLayout: 'off', mascot: false };

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), sandbox);
    const api = sandbox.window.__agClaudeStudio;
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), null, 'No placeholder over an unready slot');
    assert.equal(tab.clicks, 1, 'Request the native Studio tab once on a positive, wide Home shell');
    api.refreshConfig({});
    assert.equal(tab.clicks, 1, 'Do not steal focus while React is mounting the slot');

    frame.setAttribute('src', 'http://127.0.0.1:4555/'); // Exact sidecar-id identifies a slugless loopback URL.
    mutate([{ type: 'attributes', target: frame, attributeName: 'src' }]);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Late iframe src alone wakes dock selection');
    assert.ok(posts.some(msg => msg.unbound && msg.conversationId === ''), 'Never backfill the stale URL on Home');

    greeting.remove();
    main.setAttribute('data-testid', 'conversation-view');
    main.setAttribute('data-cascade-id', cid);
    // Antigravity may keep the same registered root URL across both surfaces.
    api.refreshConfig({});
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(posts.filter(msg => msg.type === 'ag-cs:active-conversation').at(-1).conversationId, cid);

    main.removeAttribute('data-testid');
    main.removeAttribute('data-cascade-id');
    main.className = 'agy-home';
    api.refreshConfig({});
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'Keep the previously owned frame on return');
    assert.equal(posts.filter(msg => msg.type === 'ag-cs:active-conversation').at(-1).unbound, true);
    assert.equal(studioSlot.parentElement, overlay);
    assert.equal(frame.parentElement, studioSlot);
    assert.deepEqual(studioSlot.style._props, { opacity: '0.8' });

    api.setPinnedDockCollapsed(true);
    assert.equal(studioSlot.getAttribute('data-ag-cs-dock-hidden'), '1');
    api.setPinnedDockCollapsed(false);
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1');

    assert.ok(observed.has(overlay));
    const overlay2 = body.appendChild(makeEl('div'));
    // Host replaces the overlay (same persistent split). Move the slot only in the host fixture.
    studioSlot.remove();
    overlay2.appendChild(studioSlot);
    api.refreshConfig({});
    assert.equal(observed.has(overlay), false);
    assert.ok(observed.has(overlay2));
    assert.equal(overlay.style.getPropertyValue('--ag-cs-dock-slot-width'), '');
    assert.notEqual(overlay2.style.getPropertyValue('--ag-cs-dock-slot-width'), '');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(overlay2.style.getPropertyValue('--ag-cs-dock-slot-width'), '');
    assert.equal(observed.has(overlay2), false);
    assert.equal(split.querySelector('.ag-cs-pinned-dock'), null);
    assert.deepEqual(studioSlot.style._props, { opacity: '0.8' });
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Home never guesses a cached, conflicting, foreign or ambiguous Studio slot', () => {
  const { sandbox, makeEl, timers, convo, split, overlay, studioSlot, strip } = createDockObserverFixture();
  convo.removeAttribute('data-testid');
  split.firstElementChild.className = 'agy-home';
  strip.querySelector('button[data-tab-id="sidecar__agy-claude-studio/studio__/"]').remove();
  const frame = studioSlot.firstElementChild;
  const src = 'plugin://agy-claude-studio--studio/?conversationId=';
  frame.setAttribute('src', src + 'stale-a');
  studioSlot.setAttribute('data-visible', 'false');
  const slot2 = overlay.appendChild(makeEl('div', { attrs: { 'data-testid': 'sidecar-iframe-slot', 'data-visible': 'false' } }));
  slot2.appendChild(makeEl('iframe', { attrs: { src: src + 'stale-b' } }));
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', homeLayout: 'off' }), sandbox);
    const sync = () => sandbox.window.__agClaudeStudio.refreshConfig({});
    const dock = () => split.querySelector('.ag-cs-pinned-dock');
    assert.equal(dock(), null, 'No last-cached-candidate fallback, even with a stale route');
    studioSlot.setAttribute('data-visible', 'true');
    slot2.setAttribute('data-visible', 'true');
    sync();
    assert.equal(dock(), null, 'Two host-visible slots are not an ownership signal');
    slot2.setAttribute('data-visible', 'false');
    studioSlot.setAttribute('data-sidecar-id', 'other/plugin');
    sync();
    assert.equal(dock(), null, 'A Studio-looking URL cannot override an explicit foreign ID');
    studioSlot.setAttribute('data-sidecar-id', 'agy-claude-studio/studio');
    studioSlot.setAttribute('data-sidecar-url', src + 'different');
    sync();
    assert.equal(dock(), null, 'Conflicting slot/iframe conversation IDs are not safe to reuse');
    studioSlot.setAttribute('data-sidecar-url', src + 'stale-a');
    sync();
    assert.equal(studioSlot.getAttribute('data-ag-cs-docked-slot'), '1', 'An unambiguous host-visible Studio slot can be unbound');
    assert.equal(slot2.hasAttribute('data-ag-cs-docked-slot'), false);
    sandbox.window.__agClaudeStudio.refreshConfig({ pinRightPane: 'off' });
    assert.equal(dock(), null);
    assert.equal(studioSlot.hasAttribute('data-ag-cs-docked-slot'), false);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Sticky dock selects active conversation Studio iframe, syncs active conversation via postMessage, and replaces existing slash tokens cleanly', async () => {
  const timers = new Set();

  function makeEl(tag, attrs = {}) {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const styleProps = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      children: [],
      isConnected: true,
      _text: '',
      _rect: { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
      },
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      get textContent() {
        if (this.children.length > 0) return this.children.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
      get src() { return attrMap.get('src') || ''; },
      set src(v) { attrMap.set('src', String(v)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'class') this.className = v; },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
        this.isConnected = false;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener() {},
      dispatchEvent() { return true; },
      focus() {},
      getBoundingClientRect() { return this._rect; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      matches(sel) {
        for (const part of sel.split(',').map((s) => s.trim())) {
          if (part === '[data-testid="agent-input-box"] .surface-composer-card' && classes.has('surface-composer-card') && this.closest('[data-testid="agent-input-box"]')) return true;
          if (part === '[data-testid="agent-input-box"] [contenteditable="true"]' && this.getAttribute('contenteditable') === 'true' && this.closest('[data-testid="agent-input-box"]')) return true;
          if (part === '[data-testid="conversation-view"]' && this.getAttribute('data-testid') === 'conversation-view') return true;
          if (part === '[data-testid="agent-input-box"]' && this.getAttribute('data-testid') === 'agent-input-box') return true;
          if (part === '.surface-composer-card' && classes.has('surface-composer-card')) return true;
          if (part === '[contenteditable="true"]' && this.getAttribute('contenteditable') === 'true') return true;
          if (part === '[data-testid="sidecar-iframe-slot"]' && this.getAttribute('data-testid') === 'sidecar-iframe-slot') return true;
          if (part === '[data-testid="aux-pane-split"]' && this.getAttribute('data-testid') === 'aux-pane-split') return true;
          if (part === '[data-aux-pane-open]' && this.hasAttribute('data-aux-pane-open')) return true;
          if (part === '[data-side-panel-strip]' && this.hasAttribute('data-side-panel-strip')) return true;
          if (part === '[data-lexical-decorator]' && this.hasAttribute('data-lexical-decorator')) return true;
          if (part === '[data-lexical-decorator="true"]' && this.getAttribute('data-lexical-decorator') === 'true') return true;
          if (part === '[data-chip]' && this.hasAttribute('data-chip')) return true;
          if (part === 'iframe[src*="agy-claude-studio--studio"]' && this.tagName === 'IFRAME' && this.src.includes('agy-claude-studio--studio')) return true;
        }
        return false;
      },
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentElement) {
          if (cur.matches(sel)) return cur;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return el;
  }

  const cid1 = '11111111-1111-4111-8111-111111111111';
  const cid2 = '22222222-2222-4222-8222-222222222222';
  const cid3 = '33333333-3333-4333-8333-333333333333';

  const body = makeEl('body');
  const head = makeEl('head');
  const docEl = makeEl('html');
  docEl.append(head, body);

  const split = makeEl('div', { 'data-testid': 'aux-pane-split' });
  split._rect = { left: 0, top: 0, right: 1400, bottom: 900, width: 1400, height: 900 };
  const auxPane = makeEl('div', { 'data-aux-pane-open': 'false' });
  const strip = makeEl('div', { 'data-side-panel-strip': '', 'data-active-tab-id': '' });
  const cv = makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cid2 });
  const box = makeEl('div', { 'data-testid': 'agent-input-box' });
  const card = makeEl('div', { class: 'surface-composer-card' });
  const ed = makeEl('div', { contenteditable: 'true' });

  // Simulate Lexical editor with an existing /compact chip + built-in preset text
  const builtinCleanPreset = i18nLocales.getUiStrings('en').compactPresetClean;
  let lexChildren = [
    { type: 'beautifulMention', trigger: '/', value: 'compact' },
    { type: 'text', text: ` ${builtinCleanPreset}` },
  ];
  let lexClearCount = 0;
  let lexStickyClears = 0;
  const stickyCmd = { type: 'CLEAR_DISMISSED_STICKY_MENTION_COMMAND' };
  const lexRoot = {
    clear() {
      lexClearCount += 1;
      lexChildren = [];
      ed.textContent = '';
    },
    select() {},
  };
  const nodeMap = new Map([['root', lexRoot]]);
  ed.__lexicalEditor = {
    _commands: new Map([[stickyCmd, [new Set()]]]),
    _editorState: { _nodeMap: nodeMap },
    _pendingEditorState: { _nodeMap: nodeMap },
    getEditorState() {
      return {
        toJSON: () => ({
          root: { children: lexChildren.length ? [{ type: 'paragraph', children: lexChildren }] : [] },
        }),
      };
    },
    dispatchCommand(cmd) {
      if (cmd === stickyCmd) lexStickyClears += 1;
      return true;
    },
    update(fn) { fn(); },
  };
  const compactChipEl = makeEl('span', { 'data-lexical-decorator': 'true' });
  compactChipEl.textContent = 'compact';
  const presetTextEl = makeEl('span');
  presetTextEl.textContent = ' drop finished noise';
  ed.append(compactChipEl, presetTextEl);

  card.appendChild(ed);
  box.appendChild(card);
  cv.appendChild(box);
  split.append(cv, auxPane, strip);

  // Two Studio sidecar slots in DOM: convo1 cached first, convo2 second
  const overlay = makeEl('div');
  overlay._rect = { left: 0, top: 0, right: 1400, bottom: 900, width: 1400, height: 900 };
  const postedMsgs = { iframe1: [], iframe2: [] };
  const slot1 = makeEl('div', {
    'data-testid': 'sidecar-iframe-slot',
    'data-sidecar-id': 'agy-claude-studio/studio',
    'data-sidecar-url': `plugin://agy-claude-studio--studio-4332/?token=t&conversationId=${cid1}`,
    'data-visible': 'false',
  });
  const iframe1 = makeEl('iframe', {
    src: `plugin://agy-claude-studio--studio-4332/?token=t&conversationId=${cid1}`,
  });
  iframe1.contentWindow = { postMessage(msg) { postedMsgs.iframe1.push(msg); } };
  slot1.appendChild(iframe1);

  const slot2 = makeEl('div', {
    'data-testid': 'sidecar-iframe-slot',
    'data-sidecar-id': 'agy-claude-studio/studio',
    'data-sidecar-url': `plugin://agy-claude-studio--studio-4332/?token=t&conversationId=${cid2}`,
    'data-visible': 'false',
  });
  const iframe2 = makeEl('iframe', {
    src: `plugin://agy-claude-studio--studio-4332/?token=t&conversationId=${cid2}`,
  });
  iframe2.contentWindow = { postMessage(msg) { postedMsgs.iframe2.push(msg); } };
  slot2.appendChild(iframe2);
  overlay.append(slot1, slot2);
  body.append(split, overlay);

  const doc = {
    documentElement: docEl,
    head,
    body,
    createElement: (t) => {
      const n = makeEl(t);
      n._rect = { left: 1080, top: 70, right: 1390, bottom: 880, width: 310, height: 810 };
      return n;
    },
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    execCommand(cmd, _ui, val) {
      if (cmd === 'insertText') {
        ed.textContent = String(val || '');
        return true;
      }
      return true;
    },
  };

  const sandbox = {
    document: doc,
    location: { href: `https://127.0.0.1:2015/c/${cid2}`, protocol: 'https:', hostname: '127.0.0.1', pathname: `/c/${cid2}` },
    URL,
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
    vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
    await new Promise((r) => setTimeout(r, 40));

    // 1. Sticky dock must pin convo2's slot (not cached convo1's slot)
    assert.equal(slot2.getAttribute('data-ag-cs-docked-slot'), '1', 'Active conversation2 Studio slot must be docked');
    assert.equal(slot1.getAttribute('data-ag-cs-docked-slot'), null, 'Cached conversation1 Studio slot must NOT be docked');

    // An unrelated cached frame may be marked visible first during a host commit.
    // Switching to convo3 (no exact frame yet) should keep the already docked iframe.
    slot1.setAttribute('data-visible', 'true');
    const oldSrc = iframe2.src;
    const dock = split.children.find(el => el.classList.contains('ag-cs-pinned-dock'));
    assert.ok(dock);
    cv.setAttribute('data-cascade-id', cid3);
    sandbox.location.pathname = `/c/${cid3}`;
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(slot2.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(slot1.getAttribute('data-ag-cs-docked-slot'), null);
    assert.equal(iframe2.src, oldSrc);
    assert.equal(iframe2.parentElement, slot2);
    assert.equal(slot2.parentElement, overlay);
    assert.ok(
      postedMsgs.iframe2.some((m) => m?.type === 'ag-cs:active-conversation' && m.conversationId === cid3),
      'Fallback docked iframe must be notified of active conversation change via postMessage'
    );

    // A gap between host-owned iframe removal and insertion must not tear down
    // the plugin's own shell, open the native pane or try to resurrect old slots.
    let nativeOpens = 0;
    cv.__reactFiber$studio = { memoizedProps: { value: {
      cascadeId: cid2, resolveSidecarLink: () => ({}), onSidecarLinkClick: () => { nativeOpens++; },
    } } };
    slot1.remove();
    slot2.remove();
    cv.setAttribute('data-cascade-id', cid2);
    sandbox.location.pathname = `/c/${cid2}`;
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    assert.equal(dock.parentElement, split);
    assert.equal(nativeOpens, 0);
    const newSlot = makeEl('div', { 'data-testid': 'sidecar-iframe-slot', 'data-sidecar-id': 'agy-claude-studio/studio' });
    const replacement = makeEl('iframe', { src: oldSrc });
    replacement.contentWindow = { postMessage() {} };
    newSlot.appendChild(replacement);
    overlay.appendChild(newSlot);
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    assert.equal(dock.parentElement, split);
    assert.equal(newSlot.getAttribute('data-ag-cs-docked-slot'), '1');
    assert.equal(nativeOpens, 0);
    assert.equal(slot2.parentElement, null);

    // 3. Replacing an existing /compact slash token with /btw clears Lexical cleanly and writes /btw
    cv.setAttribute('data-cascade-id', cid2);
    sandbox.location.pathname = `/c/${cid2}`;
    const replaceCompactRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(replaceCompactRes.ok, true, 'fillBtwCommand must replace existing /compact slash token');
    assert.ok(lexClearCount >= 1, 'Lexical root.clear() must be invoked to remove existing slash decorator');
    assert.ok(lexStickyClears >= 1, 'CLEAR_DISMISSED_STICKY_MENTION_COMMAND must be dispatched');
    assert.equal(ed.textContent, '/btw');

    // 4. Non-slash @file mention chip is still protected as draft_present
    lexChildren = [
      { type: 'contextScopeItemMention', trigger: '@', value: 'src/cdp.js' },
      { type: 'text', text: ' check this file' },
    ];
    ed.textContent = '';
    const fileChip = makeEl('span', { 'data-lexical-decorator': 'true' });
    fileChip.textContent = '@src/cdp.js';
    ed.appendChild(fileChip);
    const keepFileDraftRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(keepFileDraftRes.ok, false);
    assert.equal(keepFileDraftRes.reason, 'draft_present', 'Non-slash @file mention draft must still be preserved');

    // 5. Verify Studio HTML renders unified /btw header & handles active-conversation postMessage + draft_present toast
    const html = readStudioHtml();
    assert.match(html, /msg\.type !== 'ag-cs:active-conversation'/);
    assert.match(html, /if \(reason === 'draft_present'\)/);
    const renderFnMatch = html.match(/function renderLiveBtwBlock\(c\) \{[\s\S]*?\n    \}/);
    assert.ok(renderFnMatch, 'renderLiveBtwBlock exists');
    const headIdx = renderFnMatch[0].indexOf("head.className = 'cd-btw-head'");
    const emptyIdx = renderFnMatch[0].indexOf('if (items.length === 0)');
    assert.ok(headIdx > 0 && emptyIdx > headIdx, 'Unified .cd-btw-head must render for both empty and non-empty /btw states');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Slash draft protection, Dock multi-view & unbound sync, and multi-window conversation ownership verification', async () => {
  const cdp = await import('../src/cdp.js');
  const timers = new Set();
  const cid1 = '11111111-1111-4111-8111-111111111111';
  const cid2 = '22222222-2222-4222-8222-222222222222';
  const foreignCid = '99999999-9999-4999-8999-999999999999';

  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const children = [];
    const props = new Map();
    return {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children,
      childNodes: children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _rect: { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 },
      _text: '',
      get textContent() {
        return this._text || children.map((c) => c.textContent || '').join('');
      },
      set textContent(v) {
        this._text = String(v || '');
        children.length = 0;
      },
      style: {
        setProperty(k, v) { props.set(k, String(v)); },
        getPropertyValue(k) { return props.get(k) || ''; },
        removeProperty(k) { props.delete(k); },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined) f = !classes.has(c); if (f) classes.add(c); else classes.delete(c); return f; },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) { c.parentElement = this; c.parentNode = this; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, c); else children.push(c); return c; },
      remove() { if (this.parentElement) { const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; } },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      getBoundingClientRect() { return this._rect; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).some((part) => {
          if (part === '[data-testid="conversation-view"]') return this.getAttribute('data-testid') === 'conversation-view';
          if (part === '[data-testid="agent-input-box"]') return this.getAttribute('data-testid') === 'agent-input-box';
          if (part === '.surface-composer-card') return classes.has('surface-composer-card');
          if (part === '[data-testid="sidecar-iframe-slot"]') return this.getAttribute('data-testid') === 'sidecar-iframe-slot';
          if (part === '[data-testid="aux-pane-split"]') return this.getAttribute('data-testid') === 'aux-pane-split';
          if (part === '[data-aux-pane-open]') return this.hasAttribute('data-aux-pane-open');
          if (part === '[data-side-panel-strip]') return this.hasAttribute('data-side-panel-strip');
          if (part === '[contenteditable="true"]') return this.getAttribute('contenteditable') === 'true';
          if (part === '[data-lexical-decorator="true"]') return this.getAttribute('data-lexical-decorator') === 'true';
          if (part === '[data-lexical-decorator="true"]') return this.getAttribute('data-lexical-decorator') === 'true';
          if (part === '[data-chip]') return this.hasAttribute('data-chip');
          if (part === '[data-testid="agent-loading"]') return this.getAttribute('data-testid') === 'agent-loading';
          if (part === '[data-testid="stop-button"]') return this.getAttribute('data-testid') === 'stop-button';
          if (part === '[data-testid="input-cancel-button"]') return this.getAttribute('data-testid') === 'input-cancel-button';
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
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(',').map((s) => s.trim());
        const walk = (n) => {
          for (const c of n.children) {
            const matched = parts.some((p) => {
              if (p === 'iframe[src*="agy-claude-studio--studio"]') return c.tagName === 'IFRAME' && String(c.getAttribute('src') || '').includes('agy-claude-studio--studio');
              if (p === '[data-testid="agent-input-box"] .surface-composer-card') return c.classList.contains('surface-composer-card') && Boolean(c.closest('[data-testid="agent-input-box"]'));
              if (p === '[data-testid="agent-input-box"] [contenteditable="true"]') return c.getAttribute('contenteditable') === 'true' && Boolean(c.closest('[data-testid="agent-input-box"]'));
              return c.matches(p);
            });
            if (matched) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
  };

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.append(head, body);

  const split = makeEl('div', { 'data-testid': 'aux-pane-split' });
  const auxPane = makeEl('div', { 'data-aux-pane-open': 'false' });
  const strip = makeEl('div', { 'data-side-panel-strip': '', 'data-active-tab-id': '' });

  // Hidden cached conversation-view first in DOM (cid1)
  const cvHidden = makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cid1, 'data-visible': 'false' });
  // Active visible conversation-view second in DOM (cid2)
  const cvActive = makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cid2, 'data-visible': 'true' });
  const box = makeEl('div', { 'data-testid': 'agent-input-box' });
  const card = makeEl('div', { class: 'surface-composer-card' });
  const ed = makeEl('div', { contenteditable: 'true' });

  let lexChildren = [];
  const stickyCmd = { type: 'CLEAR_DISMISSED_STICKY_MENTION_COMMAND' };
  const lexRoot = {
    clear() { lexChildren = []; ed.textContent = ''; },
    select() {},
  };
  const nodeMap = new Map([['root', lexRoot]]);
  const lexEditor = {
    _commands: new Map([[stickyCmd, [new Set()]]]),
    _editorState: { _nodeMap: nodeMap },
    _pendingEditorState: { _nodeMap: nodeMap },
    getEditorState() {
      return {
        toJSON: () => ({
          root: { children: lexChildren.length ? [{ type: 'paragraph', children: lexChildren }] : [] },
        }),
      };
    },
    dispatchCommand() { return true; },
    update(fn) { fn(); },
  };
  ed.__lexicalEditor = lexEditor;

  card.appendChild(ed);
  box.appendChild(card);
  cvActive.appendChild(box);
  split.append(cvHidden, cvActive, auxPane, strip);

  const postedMsgs = [];
  const overlay = makeEl('div');
  const slot = makeEl('div', {
    'data-testid': 'sidecar-iframe-slot',
    'data-sidecar-id': 'agy-claude-studio/studio',
    'data-sidecar-url': `http://127.0.0.1:4332/agy-claude-studio--studio?token=t&conversationId=${cid2}`,
    'data-visible': 'false',
  });
  const iframe = makeEl('iframe', {
    src: `http://127.0.0.1:4332/agy-claude-studio--studio?token=t&conversationId=${cid2}`,
  });
  const iframeLoadHandlers = new Set();
  iframe.addEventListener = (type, handler) => { if (type === 'load') iframeLoadHandlers.add(handler); };
  iframe.removeEventListener = (type, handler) => { if (type === 'load') iframeLoadHandlers.delete(handler); };
  iframe.contentWindow = {
    postMessage(msg, targetOrigin) {
      postedMsgs.push({ msg, targetOrigin });
    },
  };
  slot.appendChild(iframe);
  overlay.appendChild(slot);
  body.append(split, overlay);

  const dispatches = [];
  const rootEl = makeEl('div', { id: 'root' });
  rootEl.__reactContainer$test = {
    memoizedProps: {
      value: {
        store: {
          getState: () => ({
            conversation: { convoState: { cascadeId: cid2 } },
            sidePanelV2: { conversationPanes: { [cid2]: { tabs: [], closedTabs: [] } } },
            trajectorySummaries: { summaries: { [foreignCid]: { stepCount: 1 } } },
          }),
          dispatch(action) { dispatches.push(action); },
        },
      },
    },
  };
  body.appendChild(rootEl);

  let hostFocused = false;
  const doc = {
    hasFocus: () => hostFocused,
    documentElement: docEl,
    head,
    body,
    createElement: (t) => makeEl(t),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    getElementById: (id) => (id === 'root' ? rootEl : null),
    addEventListener() {},
    removeEventListener() {},
    execCommand(cmd, _ui, val) {
      if (cmd === 'insertText') { ed.textContent = String(val || ''); return true; }
      return true;
    },
  };

  const sandbox = {
    document: doc,
    location: { href: `https://127.0.0.1:2015/c/${cid2}`, protocol: 'https:', hostname: '127.0.0.1', pathname: `/c/${cid2}` },
    URL,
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
    const res = vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 40));

    // 1. Multi-view active conversation: must pick cid2 (visible) over cid1 (hidden first DOM view), with exact HTTP origin
    assert.ok(
      postedMsgs.some((m) => m.msg?.type === 'ag-cs:active-conversation' && m.msg.conversationId === cid2 && m.targetOrigin === 'http://127.0.0.1:4332'),
      'Dock must sync active visible conversation cid2 using exact targetOrigin'
    );
    assert.equal(
      postedMsgs.some((m) => m.msg?.conversationId === cid1),
      false,
      'Dock must never treat hidden cached conversation-view cid1 as active'
    );

    const focusPosts = () => postedMsgs.filter(({ msg }) => msg.type === 'ag-cs:host-focus');
    assert.equal(focusPosts().at(-1)?.msg.focused, false, 'A background host initializes its Studio frame as unfocused');
    for (const focused of [true, false]) {
      hostFocused = focused;
      const countBeforeLoad = focusPosts().length;
      for (const handler of iframeLoadHandlers) handler();
      assert.equal(focusPosts().length, countBeforeLoad + 1, 'Each reload replays one fresh focus state');
      assert.equal(focusPosts().at(-1).msg.focused, focused);
      assert.equal(focusPosts().at(-1).targetOrigin, 'http://127.0.0.1:4332');
    }

    // 1b. Active DOM stop-button flip emits ag-cs:activity-hint immediately with verified targetOrigin
    const activityPosts = () => postedMsgs.filter(({ msg }) => msg.type === 'ag-cs:activity-hint');
    const actBefore = activityPosts().length;
    const stopBtn = doc.createElement('button');
    stopBtn.setAttribute('data-testid', 'stop-button');
    cvActive.appendChild(stopBtn);
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(activityPosts().length, actBefore + 1, 'DOM stop-button mount must emit ag-cs:activity-hint(running: true)');
    assert.equal(activityPosts().at(-1).msg.running, true);
    assert.equal(activityPosts().at(-1).msg.reason, 'dom');
    assert.equal(activityPosts().at(-1).targetOrigin, 'http://127.0.0.1:4332');
    stopBtn.remove();
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(activityPosts().length, actBefore + 2, 'DOM stop-button unmount must emit ag-cs:activity-hint(running: false)');
    assert.equal(activityPosts().at(-1).msg.running, false);

    // 2. Switching to new empty conversation without conversationId sends explicit unbound: true message
    cvActive.removeAttribute('data-cascade-id');
    sandbox.location.pathname = '/';
    rootEl.__reactContainer$test.memoizedProps.value.store.getState = () => ({
      conversation: { convoState: { cascadeId: '' } },
      sidePanelV2: { conversationPanes: {} },
    });
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      postedMsgs.some((m) => m.msg?.type === 'ag-cs:active-conversation' && m.msg.conversationId === '' && m.msg.unbound === true),
      'Switching to new empty conversation must post explicit unbound: true message'
    );

    // Restore cid2 for slash/ownership tests
    cvActive.setAttribute('data-cascade-id', cid2);
    sandbox.location.pathname = `/c/${cid2}`;
    rootEl.__reactContainer$test.memoizedProps.value.store.getState = () => ({
      conversation: { convoState: { cascadeId: cid2 } },
      sidePanelV2: { conversationPanes: { [cid2]: { tabs: [], closedTabs: [] } } },
      trajectorySummaries: { summaries: { [foreignCid]: { stepCount: 1 } } },
    });

    // 3. Multi-window ownership verification: foreignCid must return conversation_not_found without dispatching
    const foreignState = sandbox.window.__agClaudeStudio.getSideQuestionsState(foreignCid);
    assert.equal(foreignState.ok, false);
    assert.equal(foreignState.reason, 'conversation_not_found');
    assert.equal(foreignState.action, 'conversation_not_found');

    const foreignOpen = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: foreignCid, cascadeId: 'sq-foreign' });
    assert.equal(foreignOpen.ok, false);
    assert.equal(foreignOpen.reason, 'conversation_not_found');
    assert.equal(foreignOpen.action, 'conversation_not_found');
    assert.equal(dispatches.length, 0, 'Must never dispatch sideQuestion actions for unowned conversation');

    // 4. Draft protection matrix on /btw
    const draftCases = [
      {
        name: 'plain text /btw draft',
        nodes: [{ type: 'text', text: '/btw unfinished question' }],
        domText: '/btw unfinished question',
      },
      {
        name: 'slash + user extra text',
        nodes: [
          { type: 'beautifulMention', trigger: '/', value: 'compact' },
          { type: 'text', text: ' keep my custom instructions' },
        ],
        domText: 'compact keep my custom instructions',
      },
      {
        name: 'slash + @file + text',
        nodes: [
          { type: 'beautifulMention', trigger: '/', value: 'compact' },
          { type: 'contextScopeItemMention', trigger: '@', value: 'src/ui-runtime.js', data: { data: '{"recipe":"file"}' } },
          { type: 'text', text: ' focus here' },
        ],
        domText: 'compact @src/ui-runtime.js focus here',
      },
      {
        name: '@file with recipe metadata',
        nodes: [
          { type: 'contextScopeItemMention', trigger: '@', value: 'src/cdp.js', data: { data: '{"recipe":"file","uri":"file:///src/cdp.js"}' } },
        ],
        domText: '@src/cdp.js',
      },
    ];
    for (const dc of draftCases) {
      lexChildren = dc.nodes;
      ed.textContent = dc.domText;
      const r = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
      assert.equal(r.ok, false, `${dc.name} must be protected`);
      assert.equal(r.reason, 'draft_present', `${dc.name} reason must be draft_present`);
      assert.equal(r.action, 'draft_present', `${dc.name} action must be draft_present`);
      assert.equal(ed.textContent, dc.domText, `${dc.name} must not be cleared`);
    }

    // 5. Lexical unavailable with existing text must preserve draft instead of blindly clearing
    ed.__lexicalEditor = null;
    ed.textContent = '/compact custom draft';
    const noLexRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(noLexRes.ok, false);
    assert.equal(noLexRes.reason, 'draft_present');
    assert.equal(ed.textContent, '/compact custom draft');

    // 6. IME / uncommitted DOM text while Lexical snapshot is empty must protect draft
    ed.__lexicalEditor = lexEditor;
    lexChildren = [];
    ed.textContent = 'zhongwen';
    const imeDraftRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(imeDraftRes.ok, false);
    assert.equal(imeDraftRes.reason, 'draft_present');
    assert.equal(imeDraftRes.action, 'draft_present');
    assert.equal(ed.textContent, 'zhongwen');

    // 7. Standalone /compact when execCommand('insertText') returns false must return ok: false without faking DOM
    lexChildren = [{ type: 'beautifulMention', trigger: '/', value: 'compact' }];
    ed.textContent = 'compact';
    const origExec = doc.execCommand;
    doc.execCommand = (cmd) => (cmd === 'insertText' ? false : true);
    const failedInsertRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    doc.execCommand = origExec;
    assert.equal(failedInsertRes.ok, false, 'failed execCommand must not report ok: true');
    assert.notEqual(ed.textContent, '/btw', 'failed execCommand must not fake /btw in DOM');

    // 7a. Real Lexical async microtask: execCommand('insertText') returns true before DOM text updates synchronously
    lexChildren = [];
    ed.textContent = '';
    doc.execCommand = (cmd, _ui, val) => {
      if (cmd === 'insertText') {
        Promise.resolve().then(() => { ed.textContent = String(val || ''); });
        return true;
      }
      return true;
    };
    const asyncLexRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    doc.execCommand = origExec;
    assert.equal(asyncLexRes.ok, true, 'execCommand returning true must succeed even before async Lexical DOM flush');
    await Promise.resolve();
    assert.equal(ed.textContent, '/btw');

    // 7a2. Real Antigravity contextScopeItemMention chip (trigger: '@', value: 'contextScopeItemMention') for /compact + preset replacement & /btw <-> /compact
    const realCompactChip = {
      type: 'contextScopeItemMention',
      trigger: '@',
      value: 'contextScopeItemMention',
      data: { mentionText: 'compact', data: JSON.stringify({ slashCommand: { info: { name: 'compact', type: 'SLASH_COMMAND_TYPE_SYSTEM' } } }) },
    };
    const realBtwChip = {
      type: 'contextScopeItemMention',
      trigger: '@',
      value: 'contextScopeItemMention',
      data: { mentionText: 'btw', data: JSON.stringify({ recipe: { recipeId: 'btw', title: 'btw', uri: 'file:///btw' } }) },
    };
    const realFileRecipeChip = {
      type: 'contextScopeItemMention',
      trigger: '@',
      value: 'contextScopeItemMention',
      data: { data: JSON.stringify({ filePath: 'src/recipe.js', uri: 'file:///src/recipe.js', recipe: true }) },
    };
    // Standalone real /compact chip -> fillCompactCommand inserts configured preset text after chip
    const presetStr = i18nLocales.getUiStrings('en').compactPresetClean;
    lexChildren = [realCompactChip];
    ed.textContent = '';
    const decChip = makeEl('span', { 'data-lexical-decorator': 'true' });
    decChip.textContent = 'compact';
    ed.appendChild(decChip);
    doc.execCommand = (cmd, _ui, val) => {
      if (cmd === 'insertText') {
        const sp = makeEl('span');
        sp.textContent = String(val || '');
        ed.appendChild(sp);
        return true;
      }
      return true;
    };
    const compactAfterRealChip = sandbox.window.__agClaudeStudio.fillCompactCommand(box);
    assert.equal(compactAfterRealChip, true, 'fillCompactCommand must recognize real Antigravity contextScopeItemMention /compact chip');
    assert.ok(ed.textContent.length > 'compact'.length, 'fillCompactCommand must insert preset text after real /compact chip');
    // Real /compact + known preset -> /btw replaces cleanly
    lexChildren = [realCompactChip, { type: 'text', text: ` ${presetStr}` }];
    doc.execCommand = origExec;
    const btwOverRealCompact = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(btwOverRealCompact.ok, true, '/btw must replace real contextScopeItemMention /compact + preset');
    assert.equal(ed.textContent, '/btw');
    // Real /btw chip -> /compact replaces cleanly
    lexChildren = [realBtwChip];
    ed.textContent = 'btw';
    const compactOverRealBtw = sandbox.window.__agClaudeStudio.fillCompactCommand(box);
    assert.equal(compactOverRealBtw, true, '/compact must replace real contextScopeItemMention /btw chip');
    assert.equal(ed.textContent, '/compact');
    // Real @file mention containing "recipe" in metadata must NEVER be mistaken for slash chip
    lexChildren = [realFileRecipeChip];
    ed.textContent = 'recipe.js';
    const btwOverFileChip = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(btwOverFileChip.ok, false, '@file contextScopeItemMention must be protected as draft');
    assert.equal(btwOverFileChip.reason, 'draft_present');
    assert.equal(ed.textContent, 'recipe.js');

    // 7b. When execCommand is absent and beforeinput is cancelled, fallback must NOT fake DOM text or return ok: true
    lexChildren = [{ type: 'beautifulMention', trigger: '/', value: 'compact' }];
    ed.textContent = 'compact';
    const origDispatch = ed.dispatchEvent;
    doc.execCommand = undefined;
    ed.dispatchEvent = () => false;
    const cancelledFallbackRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    ed.dispatchEvent = origDispatch;
    doc.execCommand = origExec;
    assert.equal(cancelledFallbackRes.ok, false, 'cancelled beforeinput fallback must return ok: false');
    assert.notEqual(ed.textContent, '/btw', 'cancelled beforeinput fallback must not write /btw into DOM');

    // 7c. Composition flag protects draft on BOTH /btw and /compact
    lexChildren = [];
    ed.textContent = '';
    ed._agCsComposing = true;
    const composingBtw = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cid2 });
    assert.equal(composingBtw.ok, false);
    assert.equal(composingBtw.reason, 'draft_present');
    const composingCompact = sandbox.window.__agClaudeStudio.fillCompactCommand(box);
    assert.equal(Boolean(composingCompact?.ok ?? composingCompact), false);
    ed._agCsComposing = false;

    // 8. Owned conversation with empty items requesting explicit cascadeId/tabId/index (including invalid non-integer index) returns side_question_not_found with 0 dispatches and untouched editor
    dispatches.length = 0;
    lexChildren = [];
    ed.textContent = 'keep-me';
    for (const reqOpts of [
      { conversationId: cid2, cascadeId: 'sq-missing' },
      { conversationId: cid2, tabId: 'side_question__missing' },
      { conversationId: cid2, index: 99 },
      { conversationId: cid2, index: 1.5 },
      { conversationId: cid2, index: -1 },
    ]) {
      const missingSq = sandbox.window.__agClaudeStudio.openSideQuestion(reqOpts);
      assert.equal(missingSq.ok, false);
      assert.equal(missingSq.reason, 'side_question_not_found');
      assert.equal(missingSq.action, 'side_question_not_found');
    }
    assert.equal(dispatches.length, 0, 'unknown/invalid side question target must trigger 0 dispatches');
    assert.equal(ed.textContent, 'keep-me', 'invalid restore request must not mutate editor');

    // 9. agent-input-box with its own data-cascade-id is resolved directly
    const cidBox = '33333333-3333-4333-8333-333333333333';
    cvActive.removeAttribute('data-cascade-id');
    box.setAttribute('data-cascade-id', cidBox);
    lexChildren = [];
    ed.textContent = '';
    const boxCidRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: cidBox });
    assert.equal(boxCidRes.ok, true, 'agent-input-box own data-cascade-id must be resolved');
    box.removeAttribute('data-cascade-id');
    cvActive.setAttribute('data-cascade-id', cid2);

    // 10. Dual-visible conversation views (cid1 & cid2 both visible) with route/store at cid2 -> selects cid2
    cvHidden.setAttribute('data-visible', 'true');
    cvActive.setAttribute('data-visible', 'true');
    postedMsgs.length = 0;
    sandbox.location.pathname = `/c/${cid2}`;
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      postedMsgs.some((m) => m.msg?.conversationId === cid1),
      false,
      'Dual-visible views must not blindly pick first DOM node cid1 when route/store is cid2'
    );

    // 11. Mid-commit: neither the new ID nor its input box exists; old route/store and hidden view are not evidence of a new chat.
    cvHidden.setAttribute('data-visible', 'false');
    cvActive.removeAttribute('data-cascade-id');
    box.remove();
    postedMsgs.length = 0;
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      postedMsgs.some((m) => m.msg?.conversationId === cid1 || m.msg?.conversationId === cid2),
      false,
      'Empty active visible view without input box must never leak hidden cid1 or stale cid2'
    );
    assert.equal(postedMsgs.some((m) => m.msg?.type === 'ag-cs:active-conversation'), false,
      'Do not clear the current frame on a transiently missing composer');
    assert.equal(sandbox.window.__agClaudeStudio.getSideQuestionsState('').reason, 'foreground_unresolved');
    // A running background layout entry or unmarked multi-view is not active evidence.
    sandbox.location.pathname = '/';
    rootEl.__reactContainer$test.memoizedProps.value.store.getState = () => ({
      multiConvoLayout: { rootNode: { children: [{ cascadeId: foreignCid }] } },
    });
    cvActive.setAttribute('data-visible', 'false');
    postedMsgs.length = 0;
    sandbox.window.__agClaudeStudio.refreshConfig(config);
    assert.equal(sandbox.window.__agClaudeStudio.getSideQuestionsState('').reason, 'foreground_unresolved');
    assert.equal(postedMsgs.some(m => m.msg?.type === 'ag-cs:active-conversation'), false);
    cvActive.appendChild(box);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(iframeLoadHandlers.size, 0, 'Teardown removes the host focus and conversation load listeners');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('getStudioCommandFrame accepts live expanded docked slot across conversations and Home, rejects collapsed or pinRightPane=off', async () => {
  const fs = await import('node:fs');
  const timers = new Set();
  const cidA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const cidB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const origin = 'http://127.0.0.1:4332';
  const srcA = `${origin}/agy-claude-studio--studio/?token=t&conversationId=${cidA}`;

  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const styleProps = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      children,
      _text: '',
      _rect: { left: 0, top: 0, right: 1400, bottom: 900, width: 1400, height: 900 },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === docEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get firstElementChild() { return this.children[0] || null; },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); this.children.length = 0; },
      get src() { return attrMap.get('src') || ''; },
      set src(v) { attrMap.set('src', String(v)); },
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
      },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'class') this.className = v; },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = this; this.children.push(c); return c; },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, c);
        else this.children.push(c);
        return c;
      },
      remove() {
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
          this.parentElement = null;
        }
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect() {
        if (classes.has('ag-cs-dock-body')) return { left: 1080, top: 70, right: 1390, bottom: 880, width: 310, height: 810 };
        return this._rect;
      },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentElement) {
          if (cur.matches(sel)) return cur;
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
  const body = docEl.appendChild(makeEl('body'));
  const split = body.appendChild(makeEl('div', { 'data-testid': 'aux-pane-split' }));
  const mainPane = split.appendChild(makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cidA }));
  split.appendChild(makeEl('div', { class: 'native-splitter' }));
  const auxPane = split.appendChild(makeEl('div', { 'data-aux-pane-open': 'false' }));
  auxPane.appendChild(makeEl('div', { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__1' }));

  const overlay = body.appendChild(makeEl('div'));
  const slot = overlay.appendChild(makeEl('div', {
    'data-testid': 'sidecar-iframe-slot',
    'data-sidecar-id': 'agy-claude-studio/studio',
    'data-sidecar-url': srcA,
    'data-visible': 'false',
  }));
  const frame = slot.appendChild(makeEl('iframe', { src: srcA }));
  frame.contentWindow = { postMessage() {} };

  const doc = {
    documentElement: docEl,
    head,
    body,
    createElement: (t) => makeEl(t),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };

  let activeCid = cidA;
  let homeRoot = null;
  const cfg = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] };
  const runtime = {
    cfg,
    destroyed: false,
    getLang: () => 'zh-CN',
    getEffectivePalette: () => 'claude',
    detectHostTheme: () => 'dark',
    saveSetting() {},
    applyRootAttrs() {},
    normalizeCascadeId: (s) => String(s || '').trim().toLowerCase(),
    sameCascadeId: (a, b) => Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase()),
    foregroundConversationId: () => activeCid,
    findVisibleConversationView: () => (homeRoot ? null : mainPane),
    findHomeRoot: () => homeRoot,
    invalidateEffortCutCache() {},
    scheduleSync() {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
  };

  const storage = new Map();
  const sandbox = {
    document: doc,
    URL,
    Event: class { constructor(type) { this.type = type; } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    setTimeout: runtime.setTimeout,
    clearTimeout: runtime.clearTimeout,
    requestAnimationFrame: runtime.requestAnimationFrame,
    cancelAnimationFrame: runtime.cancelAnimationFrame,
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(new URL('../src/sidecar-core.js', import.meta.url), 'utf8'), ctx);
    sandbox.module = { exports: {} };
    vm.runInContext(fs.readFileSync(new URL('../src/runtime/dock.js', import.meta.url), 'utf8'), ctx);
    const dockApi = sandbox.module.exports(runtime);

    // Initial mount on conversation A binds the dock to slot A
    dockApi.syncPinnedStudioDock();
    assert.equal(slot.getAttribute('data-ag-cs-docked-slot'), '1');

    // 1. Switch to conversation B (slot still belongs to cidA, data-visible="false", matched=false)
    activeCid = cidB;
    mainPane.setAttribute('data-cascade-id', cidB);
    dockApi.syncPinnedStudioDock();
    assert.equal(slot.getAttribute('data-ag-cs-docked-slot'), '1');
    const crossConvoCmd = dockApi.getStudioCommandFrame();
    assert.ok(crossConvoCmd, 'Expanded live docked Studio slot must be reachable by getStudioCommandFrame across conversations');
    assert.equal(crossConvoCmd.frame, frame);
    assert.equal(crossConvoCmd.origin, origin);
    assert.equal(dockApi.openStudioPane().status, 'already_docked');

    // 2. Collapsed dock returns null so openStudioPane expands it and next probe succeeds
    dockApi.setPinnedDockCollapsed(true);
    assert.equal(dockApi.getStudioCommandFrame(), null, 'Collapsed dock must return null so openStudioPane expands it first');
    const expandRes = dockApi.openStudioPane();
    assert.deepEqual({ ...expandRes }, { ok: true, status: 'dock_expanded' });
    const afterExpandCmd = dockApi.getStudioCommandFrame();
    assert.ok(afterExpandCmd && afterExpandCmd.frame === frame, 'Next probe after dock_expanded must resolve live command frame');

    // 3. Home surface (unbound, matched=false, data-visible="false"): expanded returns frame, collapsed returns null
    activeCid = '';
    mainPane.removeAttribute('data-testid');
    mainPane.removeAttribute('data-cascade-id');
    mainPane.className = 'agy-home';
    homeRoot = mainPane;
    dockApi.syncPinnedStudioDock();
    assert.equal(slot.getAttribute('data-ag-cs-docked-slot'), '1');
    const homeCmd = dockApi.getStudioCommandFrame();
    assert.ok(homeCmd && homeCmd.frame === frame, 'Expanded live docked slot on Home must be reachable by getStudioCommandFrame');
    dockApi.setPinnedDockCollapsed(true);
    assert.equal(dockApi.getStudioCommandFrame(), null, 'Collapsed dock on Home must return null');
    assert.deepEqual({ ...dockApi.openStudioPane() }, { ok: true, status: 'dock_expanded' });
    assert.ok(dockApi.getStudioCommandFrame()?.frame === frame, 'Re-expanding dock on Home restores command frame');

    // 4. pinRightPane === 'off' keeps strict guard (returns null for hidden mismatched slot)
    homeRoot = null;
    mainPane.setAttribute('data-testid', 'conversation-view');
    mainPane.setAttribute('data-cascade-id', cidB);
    activeCid = cidB;
    cfg.pinRightPane = 'off';
    dockApi.syncPinnedStudioDock();
    assert.equal(slot.hasAttribute('data-ag-cs-docked-slot'), false);
    assert.equal(dockApi.getStudioCommandFrame(), null, 'pinRightPane=off must keep strict guard for hidden non-matching slot');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('persistent Studio dock hides duplicate native Studio aux tab and empty-state lone new-tab button, restoring cleanly on teardown', async () => {
  const fs = await import('node:fs');
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
    const styles = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      parentElement: null,
      textContent: opts.text || '',
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, f) => { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
        contains: (c) => classes.has(c),
      },
      style: {
        setProperty: (k, v) => styles.set(k, String(v)),
        getPropertyValue: (k) => styles.get(k) || '',
        removeProperty: (k) => styles.delete(k),
      },
      get isConnected() {
        let p = this;
        while (p.parentElement) p = p.parentElement;
        return p.tagName === 'HTML';
      },
      get firstElementChild() { return this.children[0] || null; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      getAttributeNames: () => [...attrs.keys()],
      setAttribute: (k, v) => { attrs.set(k, String(v)); },
      removeAttribute: (k) => { attrs.delete(k); },
      hasAttribute: (k) => attrs.has(k),
      getBoundingClientRect: () => ({ ...(opts.rect || { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900 }) }),
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, c);
        else this.children.push(c);
        return c;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
        }
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '.agy-aux-tab' && cur.classList.contains('agy-aux-tab')) return cur;
          if (sel === '.agy-hover-actions' && cur.classList.contains('agy-hover-actions')) return cur;
          if (sel === '[data-testid="sidecar-iframe-slot"]' && cur.getAttribute('data-testid') === 'sidecar-iframe-slot') return cur;
          if (sel === '[data-testid="aux-pane-split"]' && cur.getAttribute('data-testid') === 'aux-pane-split') return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(',').map((s) => s.trim());
        const matchOne = (c, p) => {
          if (p === 'button') return c.tagName === 'BUTTON';
          if (p === '[data-tab-id]') return c.hasAttribute('data-tab-id');
          if (p === '.agy-aux-tab') return c.classList.contains('agy-aux-tab');
          if (p === '[data-side-panel-strip]') return c.hasAttribute('data-side-panel-strip');
          if (p === '[data-aux-pane-open]') return c.hasAttribute('data-aux-pane-open');
          if (p === '[data-testid="aux-pane-split"]') return c.getAttribute('data-testid') === 'aux-pane-split';
          if (p === '[data-testid="side-panel-new-tab-button"]') return c.getAttribute('data-testid') === 'side-panel-new-tab-button';
          if (p === '[data-testid="side-panel-pending-terminal-tab"]') return c.getAttribute('data-testid') === 'side-panel-pending-terminal-tab';
          if (p === '[data-testid="side-panel-custom-extra-header"]') return c.getAttribute('data-testid') === 'side-panel-custom-extra-header';
          if (p === '[data-testid="side-panel-custom-trailing-tabs"] button') {
            return c.tagName === 'BUTTON' && Boolean(c.parentElement?.getAttribute?.('data-testid') === 'side-panel-custom-trailing-tabs');
          }
          if (p === '[data-ag-cs-dock-hidden-tab]') return c.hasAttribute('data-ag-cs-dock-hidden-tab');
          if (p === 'iframe[src*="agy-claude-studio--studio"]') return c.tagName === 'IFRAME' && String(c.getAttribute('src') || '').includes('agy-claude-studio--studio');
          if (p === '[data-testid="sidecar-iframe-slot"] > iframe') {
            return c.tagName === 'IFRAME' && c.parentElement?.getAttribute?.('data-testid') === 'sidecar-iframe-slot';
          }
          return false;
        };
        const walk = (n) => {
          for (const c of n.children) {
            if (parts.some((p) => matchOne(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

  const cid = '55555555-5555-4555-8555-555555555555';
  const origin = 'http://127.0.0.1:4412';
  const src = `${origin}/agy-claude-studio--studio/?conversationId=${cid}`;

  const docEl = makeEl('html');
  const body = docEl.appendChild(makeEl('body'));
  const splitRect = { left: 0, top: 0, width: 1400, height: 900, right: 1400, bottom: 900 };
  const split = body.appendChild(makeEl('div', {
    attrs: { 'data-testid': 'aux-pane-split' },
    rect: splitRect,
  }));
  split.getBoundingClientRect = () => ({ ...splitRect });
  const mainPane = split.appendChild(makeEl('div', {
    attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cid },
  }));
  const auxWrap = split.appendChild(makeEl('div'));
  const auxPane = auxWrap.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } }));
  const strip = auxPane.appendChild(makeEl('div', {
    attrs: { 'data-side-panel-strip': 'true', 'data-active-tab-id': 'newTab__empty' },
  }));
  const scroller = strip.appendChild(makeEl('div', { attrs: { 'data-testid': 'side-panel-tab-strip-scroller' } }));
  const studioWrap = scroller.appendChild(makeEl('div', { className: 'agy-aux-tab group' }));
  const studioBtn = studioWrap.appendChild(makeEl('button', {
    text: 'Claude Studio',
    attrs: { 'data-tab-id': 'sidecar__agy-claude-studio/studio__/' },
  }));
  const studioHoverActions = studioWrap.appendChild(makeEl('div', { className: 'agy-hover-actions' }));
  const studioCloseBtn = studioHoverActions.appendChild(makeEl('button', {
    attrs: { 'aria-label': 'Close Claude Studio' },
  }));
  const newTabBtn = strip.appendChild(makeEl('button', {
    attrs: { 'data-testid': 'side-panel-new-tab-button', 'aria-label': '新标签页' },
  }));

  const overlay = body.appendChild(makeEl('div'));
  const slot = overlay.appendChild(makeEl('div', {
    attrs: {
      'data-testid': 'sidecar-iframe-slot',
      'data-sidecar-id': 'agy-claude-studio/studio',
      'data-sidecar-url': src,
      'data-visible': 'false',
    },
  }));
  const frame = slot.appendChild(makeEl('iframe', { attrs: { src } }));
  frame.contentWindow = { postMessage() {} };

  const doc = {
    documentElement: docEl,
    body,
    createElement: (t) => makeEl(t),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };

  const cfg = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', pinnedToolbarPlugins: [] };
  const runtime = {
    cfg,
    destroyed: false,
    getLang: () => 'zh-CN',
    getEffectivePalette: () => 'claude',
    detectHostTheme: () => 'light',
    saveSetting() {},
    applyRootAttrs() {},
    normalizeCascadeId: (s) => String(s || '').trim().toLowerCase(),
    sameCascadeId: (a, b) => Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase()),
    foregroundConversationId: () => cid,
    findVisibleConversationView: () => mainPane,
    findHomeRoot: () => null,
    invalidateEffortCutCache() {},
    scheduleSync() {},
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
  };

  const storage = new Map();
  const sandbox = {
    document: doc,
    URL,
    Event: class { constructor(type) { this.type = type; } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    setTimeout: runtime.setTimeout,
    clearTimeout: runtime.clearTimeout,
    requestAnimationFrame: runtime.requestAnimationFrame,
    cancelAnimationFrame: runtime.cancelAnimationFrame,
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const cssText = cdp.readCss();
    assert.match(
      cssText,
      /\[data-testid="aux-pane-split"\]\[data-ag-cs-dock-open="1"\]\s+\[data-side-panel-strip\]\s+\[data-ag-cs-dock-hidden-tab="1"\]\s*\{\s*display:\s*none\s*!important;/,
      'Dock CSS must hide marked redundant aux tab entries via scoped attribute selector'
    );

    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(new URL('../src/sidecar-core.js', import.meta.url), 'utf8'), ctx);
    sandbox.module = { exports: {} };
    vm.runInContext(fs.readFileSync(new URL('../src/runtime/dock.js', import.meta.url), 'utf8'), ctx);
    const dockApi = sandbox.module.exports(runtime);

    // 1. Blank new-tab page with only hidden Claude Studio tab -> hide Studio .agy-aux-tab wrapper AND lone "+" button
    dockApi.syncPinnedStudioDock();
    assert.equal(split.getAttribute('data-ag-cs-dock-open'), '1');
    assert.equal(studioWrap.getAttribute('data-ag-cs-dock-hidden-tab'), '1', 'Studio .agy-aux-tab wrapper must be hidden');
    assert.equal(studioBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Marker lives on .agy-aux-tab container rather than inner button');
    assert.equal(studioCloseBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Close button inside .agy-hover-actions is hidden via parent wrapper');
    assert.equal(newTabBtn.getAttribute('data-ag-cs-dock-hidden-tab'), '1', 'Lone "+" button must hide on blank new-tab page');

    // 2. Opening a real non-Studio tab restores "+" button immediately while keeping Studio tab hidden
    const termWrap = scroller.appendChild(makeEl('div', { className: 'agy-aux-tab' }));
    termWrap.appendChild(makeEl('button', { text: 'Terminal', attrs: { 'data-tab-id': 'terminal__1' } }));
    strip.setAttribute('data-active-tab-id', 'terminal__1');
    dockApi.syncPinnedStudioDock();
    assert.equal(studioWrap.getAttribute('data-ag-cs-dock-hidden-tab'), '1');
    assert.equal(termWrap.hasAttribute('data-ag-cs-dock-hidden-tab'), false);
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, '"+" button must reappear when another tab is open');

    // 3. Even if activeTabId returns to newTab__empty while another tab stays open, "+" stays visible
    strip.setAttribute('data-active-tab-id', 'newTab__empty');
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, '"+" stays visible when non-Studio tab remains in strip');

    // 4. Closing the non-Studio tab returns to empty-state: "+" hides again unless customView menu trigger
    termWrap.remove();
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.getAttribute('data-ag-cs-dock-hidden-tab'), '1');
    newTabBtn.setAttribute('aria-haspopup', 'menu');
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'customView dropdown trigger must never be hidden');
    newTabBtn.removeAttribute('aria-haspopup');
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.getAttribute('data-ag-cs-dock-hidden-tab'), '1');

    // 5. Pending terminal tab counts as visible other tab -> restores "+"
    const pendingTerm = scroller.appendChild(makeEl('div', { attrs: { 'data-testid': 'side-panel-pending-terminal-tab' } }));
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false);
    pendingTerm.remove();
    dockApi.syncPinnedStudioDock();
    assert.equal(newTabBtn.getAttribute('data-ag-cs-dock-hidden-tab'), '1');

    // 6. Narrow split auto-degrades dock -> immediately clears all hidden markers
    splitRect.width = 760;
    dockApi.syncPinnedStudioDock();
    assert.equal(split.hasAttribute('data-ag-cs-dock-open'), false);
    assert.equal(studioWrap.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Narrow-window fallback must restore native Studio tab');
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Narrow-window fallback must restore "+" button');

    // 7. Re-widening restores dock hiding; turning off pinRightPane clears all hidden markers
    splitRect.width = 1400;
    dockApi.syncPinnedStudioDock();
    assert.equal(studioWrap.getAttribute('data-ag-cs-dock-hidden-tab'), '1');
    assert.equal(newTabBtn.getAttribute('data-ag-cs-dock-hidden-tab'), '1');

    cfg.pinRightPane = 'off';
    dockApi.syncPinnedStudioDock();
    assert.equal(studioWrap.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Disabling persistent dock must restore native Studio tab');
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'Disabling persistent dock must restore "+" button');

    // 8. REMOVE_EXPRESSION / clearRuntimeDom sweeps orphaned data-ag-cs-dock-hidden-tab markers cleanly
    studioWrap.setAttribute('data-ag-cs-dock-hidden-tab', '1');
    newTabBtn.setAttribute('data-ag-cs-dock-hidden-tab', '1');
    vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
    assert.equal(studioWrap.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'REMOVE_EXPRESSION must clear hidden-tab marker on Studio tab');
    assert.equal(newTabBtn.hasAttribute('data-ag-cs-dock-hidden-tab'), false, 'REMOVE_EXPRESSION must clear hidden-tab marker on "+" button');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
