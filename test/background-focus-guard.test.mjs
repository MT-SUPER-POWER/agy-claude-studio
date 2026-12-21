import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { matchesSelector } from './helpers/mock-dom.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const quotaRetryCore = require('../src/quota-retry-core.js');

const ROOT = path.resolve(import.meta.dirname, '..');
const readUiScript = (name) => fs.readFileSync(path.join(ROOT, 'sidecars', 'studio', 'ui', 'scripts', name), 'utf8');

function createDomSandbox({ hasFocus = true, visibilityState = 'visible', locationHref = 'https://127.0.0.1:2015/c/conv-focus-1' } = {}) {
  let docFocused = Boolean(hasFocus);
  let docVisibility = visibilityState;
  const timers = new Set();
  const windowListeners = new Map();
  const docListeners = new Map();

  function addToMap(map, type, fn) {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  }
  function removeFromMap(map, type, fn) {
    map.get(type)?.delete(fn);
  }
  function emitFromMap(map, type, ev = {}) {
    for (const fn of [...(map.get(type) || [])]) {
      fn({ type, preventDefault() {}, stopPropagation() {}, ...ev });
    }
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const styleProps = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag || 'DIV').toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children: [],
      parentElement: null,
      parentNode: null,
      _text: opts.text || '',
      _rect: opts.rect || { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 },
      clicks: 0,
      focusCalls: 0,
      value: opts.value || '',
      checked: Boolean(opts.checked),
      disabled: Boolean(opts.disabled),
      hidden: Boolean(opts.hidden),
      type: opts.type || attrs.get('type') || '',
      style: {
        display: '',
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
      },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === docEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get textContent() {
        return this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children.length = 0;
      },
      get innerHTML() { return this.textContent; },
      set innerHTML(v) {
        this._text = String(v ?? '');
        this.children.length = 0;
      },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      get childElementCount() { return this.children.length; },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get nextSibling() { return this.nextElementSibling; },
      get previousElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx > 0 ? this.parentElement.children[idx - 1] || null : null;
      },
      getAttribute(k) {
        if (k === 'id') return this.id || null;
        if (k === 'class') return this.className || null;
        if (k === 'type') return this.type || attrs.get('type') || null;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      setAttribute(k, v) {
        const s = String(v);
        if (k === 'id') this.id = s;
        else if (k === 'class') this.className = s;
        else attrs.set(k, s);
      },
      removeAttribute(k) {
        if (k === 'id') this.id = '';
        else if (k === 'class') classes.clear();
        else attrs.delete(k);
      },
      toggleAttribute(k, force) {
        const next = force === undefined ? !this.hasAttribute(k) : Boolean(force);
        if (next) this.setAttribute(k, '');
        else this.removeAttribute(k);
        return next;
      },
      hasAttribute(k) {
        if (k === 'id') return Boolean(this.id);
        if (k === 'class') return classes.size > 0;
        return attrs.has(k);
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentElement = null;
          child.parentNode = null;
        }
        return child;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') this._text += n;
          else if (n) this.appendChild(n);
        }
      },
      insertBefore(child, ref) {
        if (!child) return child;
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
        this.parentNode = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const cleanSel = String(sel || '').replace(/^:scope\s*>\s*/, '');
        const directOnly = /^:scope\s*>/.test(String(sel || ''));
        const out = [];
        const walk = (node, depth) => {
          for (const ch of node.children) {
            if (!directOnly || depth === 0) {
              if (matchesSelector(ch, cleanSel)) out.push(ch);
            }
            if (!directOnly) walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      getBoundingClientRect() { return { ...this._rect }; },
      addEventListener(type, fn) { addToMap(listeners, type, fn); },
      removeEventListener(type, fn) { removeFromMap(listeners, type, fn); },
      dispatchEvent(ev) {
        const eventObj = typeof ev === 'string' ? { type: ev } : { ...ev };
        eventObj.target = eventObj.target || this;
        eventObj.defaultPrevented = Boolean(eventObj.defaultPrevented);
        eventObj.preventDefault = () => { eventObj.defaultPrevented = true; };
        eventObj.stopPropagation = () => {};
        for (const fn of [...(listeners.get(eventObj.type) || [])]) {
          fn(eventObj);
        }
        return !eventObj.defaultPrevented;
      },
      click() {
        this.clicks += 1;
        this.dispatchEvent({ type: 'click' });
        if (typeof opts.onClick === 'function') opts.onClick(this);
      },
      focus() {
        this.focusCalls += 1;
        doc.activeElement = this;
      },
    };
    return el;
  }

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.append(head, body);

  const storage = new Map();
  const doc = {
    documentElement: docEl,
    head,
    body,
    activeElement: body,
    get visibilityState() { return docVisibility; },
    get hidden() { return docVisibility === 'hidden'; },
    hasFocus: () => docFocused,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t || '') }),
    createDocumentFragment: () => makeEl('fragment'),
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    getElementById: (id) => docEl.querySelector('#' + id),
    addEventListener: (type, fn) => addToMap(docListeners, type, fn),
    removeEventListener: (type, fn) => removeFromMap(docListeners, type, fn),
    execCommand: () => false,
  };

  class MockInputEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.data = init.data ?? null;
      this.inputType = init.inputType || '';
      this.defaultPrevented = false;
    }
    preventDefault() { this.defaultPrevented = true; }
  }

  const sandbox = {
    document: doc,
    location: new URL(locationHref),
    URL,
    URLSearchParams,
    InputEvent: MockInputEvent,
    KeyboardEvent: class { constructor(type, init = {}) { Object.assign(this, { type }, init); } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    addEventListener: (type, fn) => addToMap(windowListeners, type, fn),
    removeEventListener: (type, fn) => removeFromMap(windowListeners, type, fn),
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 0); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, WeakMap, WeakSet, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl, Symbol,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return {
    sandbox,
    doc,
    body,
    makeEl,
    windowListeners,
    setFocused(next) { docFocused = Boolean(next); },
    setVisibility(next) { docVisibility = next; },
    fireWindowFocus() { emitFromMap(windowListeners, 'focus'); },
    fireWindowBlur() { emitFromMap(windowListeners, 'blur'); },
    cleanup() {
      try { sandbox.__agClaudeStudio?.destroy?.(); } catch {}
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}

test('dock.js: syncPinRightPane defers bridge/click while unfocused, flushes once on window focus, keeps explicit openStudioPane immediate, and cleans up on teardown', async () => {
  const env = createDomSandbox({ hasFocus: false, locationHref: 'https://127.0.0.1:2015/c/conv-a' });
  const { sandbox, body, makeEl } = env;

  const sidecarClicks = [];
  const rootEl = makeEl('div', { id: 'root' });
  const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-a' } });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const composerCard = makeEl('div', { className: 'surface-composer-card' });
  const editor = makeEl('div', { attrs: { contenteditable: 'true' } });
  composerCard.appendChild(editor);
  inputBox.appendChild(composerCard);
  view.appendChild(inputBox);
  view.__reactFiber$test = {
    memoizedProps: {
      value: {
        cascadeId: 'conv-a',
        resolveSidecarLink: (target) => (target.startsWith('agy-claude-studio/studio') ? { ok: true } : null),
        onSidecarLinkClick: (target) => sidecarClicks.push(target),
      },
    },
  };
  rootEl.appendChild(view);
  body.appendChild(rootEl);

  try {
    const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
    const res = vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 25));

    // Must NOT open sidecar via bridge while window is unfocused
    assert.equal(sidecarClicks.length, 0, 'background syncPinRightPane must not invoke bridge.onSidecarLinkClick while unfocused');

    // Return OS focus -> flushes deferred conv-a ONCE
    env.setFocused(true);
    env.fireWindowFocus();
    assert.equal(sidecarClicks.length, 1, 'window focus must flush deferred syncPinRightPane once');

    // Subsequent window focus must NOT double-fire
    env.fireWindowFocus();
    assert.equal(sidecarClicks.length, 1, 'second window focus must not duplicate sidecar open');

    // Explicit user-initiated openStudioPane still works immediately even when unfocused
    sidecarClicks.length = 0;
    env.setFocused(false);
    const manualRes = sandbox.__agClaudeStudio.openStudioPane();
    assert.equal(manualRes.ok, true);
    assert.equal(sidecarClicks.length, 1, 'explicit openStudioPane must still work immediately while unfocused');

    // Switch to a fresh conversation while unfocused and trigger sync -> deferred, then destroyed before focus returns
    sidecarClicks.length = 0;
    view.setAttribute('data-cascade-id', 'conv-b');
    view.__reactFiber$test.memoizedProps.value.cascadeId = 'conv-b';
    sandbox.location.href = 'https://127.0.0.1:2015/c/conv-b';
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'zh-CN' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sidecarClicks.length, 0, 'background sync on new conversation must defer while unfocused');

    const focusListenersBeforeDestroy = env.windowListeners.get('focus')?.size || 0;
    assert.ok(focusListenersBeforeDestroy >= 1);
    sandbox.__agClaudeStudio.destroy();
    assert.equal(env.windowListeners.get('focus')?.size || 0, 0, 'destroy must remove window focus listener');

    env.setFocused(true);
    env.fireWindowFocus();
    assert.equal(sidecarClicks.length, 0, 'destroyed runtime must not fire deferred clicks on window focus');
  } finally {
    env.cleanup();
  }

  // Case B: existing Studio tab in closed aux pane -> syncPinRightPane defers toggleBtn.click() & existingTab.click() while unfocused
  {
    const env2 = createDomSandbox({ hasFocus: false, locationHref: 'https://127.0.0.1:2015/c/conv-tab' });
    const { sandbox: sb2, body: body2, makeEl: mk2 } = env2;
    const studioTabId = 'sidecar__agy-claude-studio/studio__/';

    const root2 = mk2('div', { id: 'root' });
    const view2 = mk2('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-tab' } });
    const inputBox2 = mk2('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card2 = mk2('div', { className: 'surface-composer-card' });
    card2.appendChild(mk2('div', { attrs: { contenteditable: 'true' } }));
    inputBox2.appendChild(card2);
    view2.appendChild(inputBox2);

    const auxPane2 = mk2('div', { attrs: { 'data-aux-pane-open': 'false' } });
    const strip2 = mk2('div', { attrs: { 'data-side-panel-strip': 'true', 'data-active-tab-id': 'browser__1' } });
    const studioTabBtn2 = mk2('button', {
      attrs: { 'data-tab-id': studioTabId },
      text: 'Claude Studio',
      onClick() { strip2.setAttribute('data-active-tab-id', studioTabId); },
    });
    const toggleBtn2 = mk2('button', {
      attrs: { 'data-testid': 'toggle-aux-sidebar' },
      onClick() { auxPane2.setAttribute('data-aux-pane-open', 'true'); },
    });
    strip2.appendChild(studioTabBtn2);
    auxPane2.appendChild(strip2);
    root2.append(view2, auxPane2, toggleBtn2);
    body2.appendChild(root2);

    try {
      const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
      vm.runInNewContext(cdp.buildInjectExpression(config), sb2);
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(toggleBtn2.clicks, 0, 'syncPinRightPane must not click toggleBtn while unfocused');
      assert.equal(studioTabBtn2.clicks, 0, 'syncPinRightPane must not click existing Studio tab while unfocused');

      env2.setFocused(true);
      env2.fireWindowFocus();
      assert.equal(toggleBtn2.clicks, 1, 'window focus should flush deferred toggleBtn.click() once');
      assert.equal(studioTabBtn2.clicks, 1, 'window focus should flush deferred existingTab.click() once');

      env2.fireWindowFocus();
      assert.equal(toggleBtn2.clicks, 1);
      assert.equal(studioTabBtn2.clicks, 1);
    } finally {
      env2.cleanup();
    }
  }
});

test('dock.js: syncPinnedStudioDock defers close_aux, switch_tab, and cold-Home clicks while unfocused and flushes once on focus', async () => {
  const studioTabId = 'sidecar__agy-claude-studio/studio__/';

  // Case A: Mounted Studio slot with aux open on Studio tab + another tab -> switch_tab deferred while unfocused
  {
    const env = createDomSandbox({ hasFocus: false });
    const { sandbox, body, makeEl } = env;

    const split = makeEl('div', { attrs: { 'data-testid': 'aux-pane-split' }, rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-dock' } });
    const auxPane = makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } });
    const strip = makeEl('div', { attrs: { 'data-side-panel-strip': 'true', 'data-active-tab-id': studioTabId } });
    const studioBtn = makeEl('button', { attrs: { 'data-tab-id': studioTabId }, text: 'Claude Studio' });
    const otherBtn = makeEl('button', {
      attrs: { 'data-tab-id': 'browser__1' },
      text: 'Browser',
      onClick() { strip.setAttribute('data-active-tab-id', 'browser__1'); },
    });
    const toggleBtn = makeEl('button', {
      attrs: { 'data-testid': 'toggle-aux-sidebar' },
      onClick() { auxPane.setAttribute('data-aux-pane-open', 'false'); },
    });
    strip.append(studioBtn, otherBtn);
    auxPane.appendChild(strip);

    const overlay = makeEl('div', { attrs: { 'data-testid': 'sidecar-overlay' } });
    const slot = makeEl('div', { attrs: { 'data-testid': 'sidecar-iframe-slot', 'data-sidecar-id': 'agy-claude-studio/studio' } });
    const iframe = makeEl('iframe', { attrs: { src: 'http://127.0.0.1:4332/?conversationId=conv-dock' } });
    iframe.contentWindow = { postMessage() {} };
    slot.appendChild(iframe);
    overlay.appendChild(slot);

    split.append(view, auxPane);
    body.append(toggleBtn, split, overlay);

    try {
      const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
      vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(toggleBtn.clicks, 0, 'close_aux toggleBtn.click() must not run while unfocused');
      assert.equal(otherBtn.clicks, 0, 'switch_tab otherBtn.click() must not run while unfocused');

      env.setFocused(true);
      env.fireWindowFocus();
      assert.equal(toggleBtn.clicks + otherBtn.clicks, 1, 'deferred dock host action must flush once on focus');
      const totalAfterFirstFocus = toggleBtn.clicks + otherBtn.clicks;

      env.fireWindowFocus();
      assert.equal(toggleBtn.clicks + otherBtn.clicks, totalAfterFirstFocus, 'second focus must not re-click');
    } finally {
      env.cleanup();
    }
  }

  // Case B: Cold Home surface without mounted Studio slot -> toggle/tab click deferred while unfocused
  {
    const env = createDomSandbox({ hasFocus: false, locationHref: 'https://127.0.0.1:2015/' });
    const { sandbox, body, makeEl } = env;

    const sheet = makeEl('div', { className: 'agy-sheet' });
    const split = makeEl('div', { attrs: { 'data-testid': 'aux-pane-split' }, rect: { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 } });
    const home = makeEl('div', { className: 'agy-home' });
    const auxPane = makeEl('div', { attrs: { 'data-aux-pane-open': 'false' } });
    const strip = makeEl('div', { attrs: { 'data-side-panel-strip': 'true', 'data-active-tab-id': '' } });
    const studioTab = makeEl('button', {
      attrs: { 'data-tab-id': studioTabId },
      text: 'Claude Studio',
      onClick() { strip.setAttribute('data-active-tab-id', studioTabId); },
    });
    const toggleBtn = makeEl('button', {
      attrs: { 'data-testid': 'toggle-aux-sidebar' },
      onClick() { auxPane.setAttribute('data-aux-pane-open', 'true'); },
    });
    strip.appendChild(studioTab);
    auxPane.appendChild(strip);
    split.append(home, auxPane, toggleBtn);
    sheet.appendChild(split);
    body.appendChild(sheet);

    try {
      const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
      vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(toggleBtn.clicks, 0, 'cold Home must not click toggleBtn while unfocused');
      assert.equal(studioTab.clicks, 0, 'cold Home must not click Studio tab while unfocused');

      env.setFocused(true);
      env.fireWindowFocus();
      assert.equal(toggleBtn.clicks, 1, 'cold Home toggleBtn should flush once on window focus');
      assert.equal(studioTab.clicks, 1, 'cold Home studioTab should flush once on window focus');

      env.fireWindowFocus();
      assert.equal(toggleBtn.clicks, 1);
      assert.equal(studioTab.clicks, 1);
    } finally {
      env.cleanup();
    }
  }

  // Case C: Mounted Studio slot with user-opened aux pane and no other tab -> new_tab click deferred while unfocused
  {
    const env = createDomSandbox({ hasFocus: false });
    const { sandbox, body, makeEl } = env;

    const split = makeEl('div', { attrs: { 'data-testid': 'aux-pane-split' }, rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-newtab' } });
    const auxPane = makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } });
    const strip = makeEl('div', { attrs: { 'data-side-panel-strip': 'true', 'data-active-tab-id': 'newTab__1' } });
    const studioBtn = makeEl('button', { attrs: { 'data-tab-id': studioTabId }, text: 'Claude Studio' });
    const newTabBtn = makeEl('button', {
      attrs: { 'data-testid': 'side-panel-new-tab-button' },
      onClick() { strip.setAttribute('data-active-tab-id', 'newTab__2'); },
    });
    strip.append(studioBtn, newTabBtn);
    auxPane.appendChild(strip);

    const overlay = makeEl('div', { attrs: { 'data-testid': 'sidecar-overlay' } });
    const slot = makeEl('div', { attrs: { 'data-testid': 'sidecar-iframe-slot', 'data-sidecar-id': 'agy-claude-studio/studio' } });
    const iframe = makeEl('iframe', { attrs: { src: 'http://127.0.0.1:4332/?conversationId=conv-newtab' } });
    iframe.contentWindow = { postMessage() {} };
    slot.appendChild(iframe);
    overlay.appendChild(slot);

    split.append(view, auxPane);
    body.append(split, overlay);

    try {
      const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'studio', mascot: false };
      vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
      await new Promise((r) => setTimeout(r, 25));

      // Now aux switches to Studio tab while unfocused (with lastNonStudioTabId = 'newTab__1')
      strip.setAttribute('data-active-tab-id', studioTabId);
      sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'zh-CN' });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(newTabBtn.clicks, 0, 'new_tab click must not fire while unfocused');

      env.setFocused(true);
      env.fireWindowFocus();
      assert.equal(newTabBtn.clicks, 1, 'new_tab click should flush once on window focus');

      env.fireWindowFocus();
      assert.equal(newTabBtn.clicks, 1);
    } finally {
      env.cleanup();
    }
  }
});

test('Studio OOPIF: settings-form.js and smart-rename.js never call .focus() when unfocused or !chatFrameFocused, and inspector.js pauses 8s refreshStatus poll until focus returns', () => {
  // 1. settings-form.js & smart-rename.js focus guards
  {
    const env = createDomSandbox({ hasFocus: false });
    const { doc, body, makeEl } = env;
    const sections = makeEl('div', { id: 'sections' });
    body.appendChild(sections);

    let frameFocused = true;
    const ctx = vm.createContext({
      document: doc,
      window: {
        parent: {},
        location: new URL('http://127.0.0.1:4332/'),
        addEventListener() {},
        removeEventListener() {},
      },
      localStorage: env.sandbox.localStorage,
      URL,
      URLSearchParams,
      console,
      setTimeout,
      clearTimeout,
      get chatFrameFocused() { return frameFocused; },
      set chatFrameFocused(v) { frameFocused = Boolean(v); },
      renderNotifySection() {},
      renderSettingsRail() {},
      buildDepthControl: () => makeEl('div'),
      buildAiTranslateCard: () => makeEl('div'),
      buildAiTranslateClearKeyRow: () => makeEl('div'),
      hasClearableAiTrKey: () => false,
      aiTrState: { loaded: true, dirty: false },
      notifyDirty: false,
      currentConfig: { ...cdp.DEFAULT_CONFIG },
      lastStatus: { config: { ...cdp.DEFAULT_CONFIG }, i18nPack: { packs: [] } },
      getEffectiveConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
      isUsageStatsOn: () => false,
      saveConfigKey() {},
      showToast() {},
      apiFetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }),
      configSaveQueue: Promise.resolve(),
    });

    const bundle = ['localization.js', 'settings-state.js', 'tabs.js', 'theme.js', 'smart-rename.js', 'settings-options.js', 'settings-form.js']
      .map(readUiScript)
      .join('\n');
    vm.runInContext(bundle, ctx);

    // Initial render
    vm.runInContext('renderForm(getEffectiveConfig(), { force: true });', ctx);

    // Simulate user previously focused a row checkbox in #sections
    const firstCheckbox = sections.querySelector('[data-row-key] input[type="checkbox"]');
    assert.ok(firstCheckbox, 'settings form should render checkbox controls');
    doc.activeElement = firstCheckbox;

    // Case 1a: document.hasFocus() === false (e.g. user in another app or parent chat box)
    env.setFocused(false);
    frameFocused = true;
    vm.runInContext('renderForm(getEffectiveConfig(), { force: true });', ctx);
    const rebuiltUnfocused = sections.querySelector(`[data-row-key="${firstCheckbox.closest('[data-row-key]').getAttribute('data-row-key')}"] input[type="checkbox"]`);
    assert.equal(rebuiltUnfocused.focusCalls, 0, 'settings-form.js must NOT call restoreEl.focus() when document.hasFocus() is false');

    // Case 1b: document.hasFocus() === true but chatFrameFocused === false
    doc.activeElement = rebuiltUnfocused;
    env.setFocused(true);
    frameFocused = false;
    vm.runInContext('renderForm(getEffectiveConfig(), { force: true });', ctx);
    const rebuiltHostBlurred = sections.querySelector(`[data-row-key="${rebuiltUnfocused.closest('[data-row-key]').getAttribute('data-row-key')}"] input[type="checkbox"]`);
    assert.equal(rebuiltHostBlurred.focusCalls, 0, 'settings-form.js must NOT call restoreEl.focus() when chatFrameFocused is false');

    // Case 1c: both chatFrameFocused && document.hasFocus() are true -> focus restores cleanly
    doc.activeElement = rebuiltHostBlurred;
    env.setFocused(true);
    frameFocused = true;
    vm.runInContext('renderForm(getEffectiveConfig(), { force: true });', ctx);
    const rebuiltFocused = sections.querySelector(`[data-row-key="${rebuiltHostBlurred.closest('[data-row-key]').getAttribute('data-row-key')}"] input[type="checkbox"]`);
    assert.equal(rebuiltFocused.focusCalls, 1, 'settings-form.js should restore focus when frame and document are focused');

    // 2. smart-rename.js focus guard
    const cluster = makeEl('div', { attrs: { 'data-cluster-parent': 'smartRenameMenu' } });
    const drawer = makeEl('div', { className: 'cluster-drawer' });
    const timingRow = makeEl('div', { attrs: { 'data-row-key': 'smartRenameAutoMode' } });
    const timingSel = makeEl('select');
    timingRow.appendChild(timingSel);
    const presetRow = makeEl('div', { attrs: { 'data-row-key': 'smartRenamePreset' } });
    const presetSel = makeEl('select');
    presetRow.appendChild(presetSel);
    const input = makeEl('textarea', { className: 'smart-rename-input' });
    const save = makeEl('button', { className: 'smart-rename-save' });
    drawer.append(timingRow, presetRow, input, save);
    cluster.appendChild(drawer);
    body.appendChild(cluster);

    vm.runInContext('smartRenameState.loaded = true; smartRenameState.loading = false; smartRenameState.draftDirty = false;', ctx);
    doc.activeElement = save;

    // Unfocused document -> must NOT focus input
    env.setFocused(false);
    frameFocused = true;
    ctx.__testCluster = cluster;
    vm.runInContext('syncSmartRenameCluster(__testCluster, getEffectiveConfig(), getT());', ctx);
    assert.equal(input.focusCalls, 0, 'smart-rename.js must NOT call input.focus() when document.hasFocus() is false');

    // Blurred host (!chatFrameFocused) -> must NOT focus input
    env.setFocused(true);
    frameFocused = false;
    vm.runInContext('syncSmartRenameCluster(__testCluster, getEffectiveConfig(), getT());', ctx);
    assert.equal(input.focusCalls, 0, 'smart-rename.js must NOT call input.focus() when chatFrameFocused is false');

    // Focused host + document -> focuses input cleanly
    env.setFocused(true);
    frameFocused = true;
    vm.runInContext('syncSmartRenameCluster(__testCluster, getEffectiveConfig(), getT());', ctx);
    assert.equal(input.focusCalls, 1, 'smart-rename.js should focus input when focused');
  }

  // 3. inspector.js 8s refreshStatus interval pauses when !chatFrameFocused and flushes once on ag-cs:host-focus
  {
    const intervals = [];
    const windowEvents = {};
    let statusRefreshes = 0;
    const noop = () => {};
    const node = () => ({
      children: [],
      style: {},
      classList: { remove: noop, toggle: noop, add: noop },
      addEventListener: noop,
      setAttribute: noop,
      set innerHTML(_) { this.children = []; },
      appendChild(el) { this.children.push(el); },
    });
    const nodes = new Map();
    for (const id of ['cd-ctx-bar', 'cd-ctx-rows', 'cd-ctx-ratio', 'cd-mcp-count', 'cd-env-ws-row', 'cd-env-ws-name', 'live-tasks-list', 'live-tasks-badge']) {
      nodes.set(id, node());
    }
    const parentObj = {};
    const win = {
      location: { search: '', origin: 'http://127.0.0.1:4332' },
      parent: parentObj,
      innerWidth: 320,
      innerHeight: 700,
      addEventListener(type, fn) { windowEvents[type] = fn; },
    };
    const ctx = vm.createContext({
      URLSearchParams,
      window: win,
      document: { visibilityState: 'visible', addEventListener: noop, getElementById: (id) => nodes.get(id), createElement: node },
      activeTab: 'settings',
      currentConfig: { language: 'en' },
      setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; },
      clearInterval: noop,
      setTimeout: () => 1,
      clearTimeout: noop,
      renderStaticChrome: noop,
      renderNotifySection: noop,
      renderScriptsCard: noop,
      refreshStatus() { statusRefreshes += 1; },
      checkUpdateSilently: noop,
      loadNotifyConfig: noop,
      updateSmartRenameConfig: noop,
      installSmartRenameReceiver: noop,
      loadAiTranslateConfig: noop,
      loadScripts: noop,
      apiFetch: () => Promise.resolve({ ok: true, json: async () => ({ ok: true }) }),
    });
    vm.runInContext(readUiScript('tabs.js') + '\n' + readUiScript('live-tasks.js') + '\n' + readUiScript('inspector.js'), ctx);

    const statusPoll = intervals.find((item) => item.ms === 8000);
    assert.ok(statusPoll, 'inspector.js should register 8s status poll interval');
    assert.equal(statusRefreshes, 1, 'initial bootstrap refreshStatus runs once');

    // Host blurs -> 8s poll skips refreshStatus
    windowEvents.message({ source: parentObj, origin: 'http://127.0.0.1:4332', data: { type: 'ag-cs:host-focus', focused: false } });
    statusPoll.fn();
    statusPoll.fn();
    assert.equal(statusRefreshes, 1, '8s poll must not call refreshStatus while !chatFrameFocused');

    // Host regains focus -> flushes pending refreshStatus ONCE
    windowEvents.message({ source: parentObj, origin: 'http://127.0.0.1:4332', data: { type: 'ag-cs:host-focus', focused: true } });
    assert.equal(statusRefreshes, 2, 'regaining focus via ag-cs:host-focus must flush missed refreshStatus once');

    // Repeated focus message does not duplicate refreshStatus
    windowEvents.message({ source: parentObj, origin: 'http://127.0.0.1:4332', data: { type: 'ag-cs:host-focus', focused: true } });
    assert.equal(statusRefreshes, 2);
  }
});

test('thought-translation.js: syncThoughtAutoExpand defers clicks while unfocused or activeElement is IFRAME, flushes on focus, keeps manual click immediate, and cleans up on teardown', async () => {
  const env = createDomSandbox({ hasFocus: false });
  const { sandbox, doc, body, makeEl } = env;

  const rootEl = makeEl('div', { id: 'root' });
  const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-thought' } });
  const thoughtWrap = makeEl('div');
  const triggerBtn = makeEl('button', {
    attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'false' },
    text: 'Thought for 3s',
    onClick(btn) { btn.setAttribute('aria-expanded', 'true'); },
  });
  const mdBody = makeEl('div', { className: 'prose', text: 'Reasoning details here.' });
  thoughtWrap.append(triggerBtn, mdBody);
  view.appendChild(thoughtWrap);
  rootEl.appendChild(view);
  body.appendChild(rootEl);

  try {
    const config = {
      ...cdp.DEFAULT_CONFIG,
      pinRightPane: 'off',
      mascot: false,
      thoughtTranslate: true,
      thoughtAutoTranslate: true,
      thoughtAutoExpand: true,
    };
    const res = vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 25));

    // Unfocused -> must NOT programmatically click thinking trigger
    assert.equal(triggerBtn.clicks, 0, 'syncThoughtAutoExpand must not click triggerBtn while unfocused');

    // Focused, but activeElement is an OOPIF IFRAME -> still defers click
    const studioIframe = makeEl('iframe');
    body.appendChild(studioIframe);
    env.setFocused(true);
    doc.activeElement = studioIframe;
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'zh-CN' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(triggerBtn.clicks, 0, 'syncThoughtAutoExpand must not click triggerBtn while activeElement is an IFRAME');

    // Focus moves out of IFRAME and window focus fires -> expands once
    doc.activeElement = body;
    env.fireWindowFocus();
    assert.equal(triggerBtn.clicks, 1, 'syncThoughtAutoExpand must flush once on window focus');

    // Manual click-to-translate on a collapsed trigger works immediately even while unfocused
    const wrap2 = makeEl('div');
    const trigger2 = makeEl('button', {
      attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'false' },
      text: 'Thought for 2s',
      onClick(btn) { btn.setAttribute('aria-expanded', 'true'); },
    });
    const md2 = makeEl('div', { className: 'prose', text: 'Second thought block.' });
    wrap2.append(trigger2, md2);
    view.appendChild(wrap2);

    env.setFocused(false);
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'en' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(trigger2.clicks, 0, 'second thought trigger must remain deferred while unfocused');

    const manualBtn = wrap2.querySelector('.ag-cs-thought-tr-btn');
    assert.ok(manualBtn, 'thought translate button should mount');
    manualBtn.click();
    assert.equal(trigger2.clicks, 1, 'manual click-to-translate must expand collapsed thought immediately even if unfocused');

    // Teardown clears pending state and removes focus listener
    const wrap3 = makeEl('div');
    const trigger3 = makeEl('button', {
      attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'false' },
      text: 'Thought for 1s',
    });
    wrap3.appendChild(trigger3);
    view.appendChild(wrap3);
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'zh-CN' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(trigger3.clicks, 0);

    sandbox.__agClaudeStudio.destroy();
    env.setFocused(true);
    env.fireWindowFocus();
    assert.equal(trigger3.clicks, 0, 'destroyed runtime must not auto-expand deferred thought triggers on focus');
  } finally {
    env.cleanup();
  }
});

test('host-and-home.js: renderHomePanel skips syncButton.focus() when document.hasFocus() is false and restores when focused', async () => {
  const env = createDomSandbox({ hasFocus: false, locationHref: 'https://127.0.0.1:2015/' });
  const { sandbox, doc, body, makeEl } = env;

  const rootEl = makeEl('div', { id: 'root' });
  const homeRoot = makeEl('div', { className: 'agy-home' });
  const greeting = makeEl('h1', { attrs: { 'data-testid': 'home-greeting' }, text: 'Good morning' });
  const mockStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          '11111111-1111-4111-8111-111111111111': {
            stepCount: 4,
            lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) },
          },
        },
      },
    }),
    subscribe: () => () => {},
    dispatch() {},
  };
  greeting.__reactFiber$test = {
    memoizedProps: { store: mockStore },
    return: null,
  };
  homeRoot.appendChild(greeting);
  rootEl.appendChild(homeRoot);
  body.appendChild(rootEl);

  try {
    const config = { ...cdp.DEFAULT_CONFIG, pinRightPane: 'off', mascot: false, homeLayout: 'studio', windowUnreadBadge: false };
    vm.runInNewContext(cdp.buildInjectExpression(config), sandbox);
    await new Promise((r) => setTimeout(r, 25));

    const initialSyncBtn = homeRoot.querySelector('.ag-cs-home-history-sync');
    assert.ok(initialSyncBtn, 'home panel should render history sync button when unsynced conversations exist');

    // Leave activeElement on sync button while window is blurred, change language to trigger re-render
    doc.activeElement = initialSyncBtn;
    env.setFocused(false);
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'zh-CN' });
    const blurredSyncBtn = homeRoot.querySelector('.ag-cs-home-history-sync');
    assert.ok(blurredSyncBtn);
    assert.equal(blurredSyncBtn.focusCalls, 0, 'renderHomePanel must not call syncButton.focus() when document.hasFocus() is false');

    // Focus window, change language to trigger re-render -> restores focus to sync button
    doc.activeElement = blurredSyncBtn;
    env.setFocused(true);
    sandbox.__agClaudeStudio.refreshConfig({ ...config, language: 'en' });
    const focusedSyncBtn = homeRoot.querySelector('.ag-cs-home-history-sync');
    assert.ok(focusedSyncBtn);
    assert.equal(focusedSyncBtn.focusCalls, 1, 'renderHomePanel should restore syncButton.focus() when document is focused');
  } finally {
    env.cleanup();
  }
});

test('quota-retry.js: blurred auto-continue prefers focus-free beforeinput path without calling ed.focus(), falling back only when beforeinput is unhandled', async () => {
  const createQuotaRetry = require('../src/runtime/quota-retry.js');

  async function runBlurredInsert({ handleBeforeInput }) {
    const env = createDomSandbox({ hasFocus: false });
    const { doc, body, makeEl } = env;
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevInputEvent = globalThis.InputEvent;
    const prevRAF = globalThis.requestAnimationFrame;
    globalThis.document = doc;
    globalThis.window = env.sandbox;
    globalThis.InputEvent = env.sandbox.InputEvent;
    globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    doc.documentElement.setAttribute('data-ag-cs-style', '1');

    let execInsertCalls = 0;
    doc.execCommand = (cmd, _ui, val) => {
      if (cmd === 'insertText') {
        execInsertCalls += 1;
        editor.textContent = String(val || '');
        voiceBtn.style.display = 'none';
        sendBtn.style.display = '';
        return true;
      }
      return false;
    };

    const cascadeId = '11111111-1111-4111-8111-111111111111';
    const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
    const stepRows = makeEl('div', { attrs: { 'data-step-rows': 'true' } });
    stepRows.appendChild(makeEl('div', { text: 'Error: Individual quota reached. Resets in 1m.' }));
    view.appendChild(stepRows);

    const card = makeEl('div', { className: 'floating-quota-card' });
    const headerRow = makeEl('div', { className: 'quota-card-header' });
    headerRow.append(makeEl('span', { text: 'Baseline model quota reached' }), makeEl('button', { attrs: { 'aria-label': 'Close' }, text: '×' }));
    const bodyEl = makeEl('p', { text: "Your plan's baseline quota will refresh in 1m. To continue using this model now, enable AI Credit overages." });
    const actionRow = makeEl('div', { className: 'quota-card-actions' });
    actionRow.append(makeEl('button', { text: 'View plans' }), makeEl('button', { text: 'Allow overages' }));
    card.append(headerRow, bodyEl, actionRow);

    const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const composerCard = makeEl('div', { className: 'surface-composer-card' });
    const editor = makeEl('div', { attrs: { 'data-lexical-editor': 'true', contenteditable: 'true' } });
    const voiceBtn = makeEl('button', { attrs: { 'data-testid': 'voice-start-button' } });
    const sendBtn = makeEl('button', { attrs: { 'data-testid': 'send-button', type: 'submit' }, text: 'Send' });
    sendBtn.style.display = 'none';
    composerCard.append(editor, voiceBtn, sendBtn);
    inputBox.appendChild(composerCard);
    view.append(card, inputBox);
    body.appendChild(view);

    if (handleBeforeInput) {
      editor.addEventListener('beforeinput', (ev) => {
        if (ev.inputType === 'insertText' && ev.data) {
          ev.preventDefault();
          editor.textContent = ev.data;
          voiceBtn.style.display = 'none';
          sendBtn.style.display = '';
        }
      });
    }

    try {
      let tickFn = null;
      const runtime = {
        cfg: { ...cdp.DEFAULT_CONFIG, quotaAutoRetry: true },
        destroyed: false,
        quotaRetryCore,
        getLang: () => 'en',
        uiText: () => ({}),
        isClaudeQuotaSlimStyleEnabled: () => false,
        isMascotEnabled: () => true,
        syncCrabClearance: () => {},
        setTimeout: env.sandbox.setTimeout,
        clearTimeout: env.sandbox.clearTimeout,
        setInterval: (fn) => { tickFn = fn; return 1; },
        clearInterval: () => { tickFn = null; },
        isOwnPluginNode: () => false,
        findVisibleConversationView: () => view,
        foregroundConversationId: () => cascadeId,
        findHostReduxStore: () => null,
        resolveActiveConversationIdForHost: () => cascadeId,
        sameCascadeId: (a, b) => a === b,
        normalizeCascadeId: (s) => String(s || '').trim(),
      };

      const qr = createQuotaRetry(runtime);
      qr.syncQuotaAutoRetry();
      const entries = [...qr.quotaRetryEntries.values()];
      assert.equal(entries.length, 1, 'quota entry should be registered');

      // Arm auto-continue and fire the background timer while document.hasFocus() is false
      const checkbox = view.querySelector('.ag-cs-quota-retry-input');
      assert.ok(checkbox, 'quota retry checkbox should mount');
      checkbox.checked = true;
      checkbox.dispatchEvent({ type: 'change' });
      assert.equal(typeof tickFn, 'function', 'quota auto-retry ticker should be armed');
      entries[0].targetAt = Date.now() - 1;
      if (entries[0].backoff) entries[0].backoff.targetAt = Date.now() - 1;
      tickFn();

      await new Promise((r) => setTimeout(r, 40));
      qr.teardownQuotaAutoRetry();

      return {
        focusCalls: editor.focusCalls,
        execInsertCalls,
        sendClicks: sendBtn.clicks,
        text: editor.textContent,
      };
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.InputEvent = prevInputEvent;
      globalThis.requestAnimationFrame = prevRAF;
      env.cleanup();
    }
  }

  // When Lexical handles beforeinput, ed.focus() must NEVER be called while blurred
  const primary = await runBlurredInsert({ handleBeforeInput: true });
  assert.equal(primary.focusCalls, 0, 'blurred beforeinput insert must not call ed.focus()');
  assert.equal(primary.execInsertCalls, 0, 'blurred beforeinput insert must not need execCommand');
  assert.equal(primary.sendClicks, 1, 'prompt should still be submitted via sendBtn');

  // When beforeinput is NOT handled, falls back to ed.focus() + execCommand safely
  const fallback = await runBlurredInsert({ handleBeforeInput: false });
  assert.ok(fallback.focusCalls >= 1, 'fallback path may call ed.focus() when beforeinput is unhandled');
  assert.equal(fallback.execInsertCalls, 1, 'fallback path should use execCommand');
  assert.equal(fallback.sendClicks, 1, 'fallback prompt should still submit');
});
