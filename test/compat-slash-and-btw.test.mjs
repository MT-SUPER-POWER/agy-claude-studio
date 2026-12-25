import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

// Parallel test workers can delay chained menu/submit timers. Wait for the
// same UI signal we assert below, with a deadline for genuine failures.
async function waitForCompactUi(ready) {
  const deadline = Date.now() + 3000;
  while (!ready() && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
}

test('ui-runtime shows inline compact guide hint only when standalone compact pill is active and clears on typing, IME, or remove', async () => {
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) { this._text = String(v ?? ''); children.length = 0; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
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
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      _listenerCount(ev) { return (listeners.get(ev) || []).length; },
      dispatch(ev) { for (const fn of listeners.get(ev) || []) fn({ type: ev, target: this }); },
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return opts.rect || { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 }; },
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
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const wrap = card.appendChild(makeEl('div', { className: 'relative w-full', rect: { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 } }));
  const ed = wrap.appendChild(makeEl('div', { attrs: { contenteditable: 'true' }, rect: { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 } }));
  const p = ed.appendChild(makeEl('p'));
  const chip = p.appendChild(makeEl('span', {
    attrs: { 'data-lexical-decorator': 'true' },
    rect: { left: 112, top: 606, right: 194, bottom: 628, width: 82, height: 22 },
  }));
  const bdi = chip.appendChild(makeEl('bdi', {
    rect: { left: 112, top: 606, right: 190, bottom: 628, width: 78, height: 22 },
  }));
  bdi.appendChild(makeEl('span', {
    className: 'google-symbols',
    attrs: { 'data-symbol-name': 'unfold_less', 'aria-hidden': 'true' },
    text: 'unfold_less',
  }));
  bdi.appendChild(makeEl('span', { text: 'compact' }));

  let lexNodes = [{ type: 'contextScopeItemMention', trigger: '/', value: '/compact' }];
  const lexListeners = new Set();
  let lexUnsubCalled = false;
  ed.__lexicalEditor = {
    getEditorState() {
      return {
        toJSON() {
          return { root: { children: [{ type: 'paragraph', children: lexNodes }] } };
        },
      };
    },
    registerUpdateListener(fn) {
      lexListeners.add(fn);
      return () => {
        lexUnsubCalled = true;
        lexListeners.delete(fn);
      };
    },
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Test - Antigravity',
    createElement: (t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    getElementById: (id) => docEl.querySelector(`#${id}`),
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
    getComputedStyle: () => ({ paddingRight: '8px', getPropertyValue: () => '' }),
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
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN' }), sandbox);

    const hint = wrap.querySelector('.ag-cs-compact-hint');
    assert.ok(hint, 'Compact guide hint must render inside wrap without modifying contenteditable DOM');
    assert.equal(ed.querySelector('.ag-cs-compact-hint'), null, 'Hint must stay outside Lexical contenteditable DOM');
    assert.ok(hint.textContent.includes('可选：输入压缩要求'));
    assert.equal(hint.style.left, '98px');

    // Composition hides hint immediately, compositionend restores it when still empty
    ed.dispatch('compositionstart');
    assert.equal(wrap.querySelector('.ag-cs-compact-hint'), null, 'IME compositionstart must hide hint');
    ed.dispatch('compositionend');
    assert.ok(wrap.querySelector('.ag-cs-compact-hint'), 'IME compositionend restores hint when empty');

    // Typing instruction text hides hint (via Lexical update listener cleanly)
    lexNodes = [
      { type: 'contextScopeItemMention', trigger: '/', value: '/compact' },
      { type: 'text', text: '保留未完成规划' },
    ];
    for (const fn of lexListeners) fn();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(wrap.querySelector('.ag-cs-compact-hint'), null, 'Hint must disappear once user types compaction prompt');

    // Clearing typed text brings hint back via Lexical listener, and REMOVE_EXPRESSION cleans up both hint & listener
    lexNodes = [{ type: 'contextScopeItemMention', trigger: '/', value: '/compact' }];
    for (const fn of lexListeners) fn();
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(wrap.querySelector('.ag-cs-compact-hint'), 'Hint reappears when custom prompt is cleared');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(wrap.querySelector('.ag-cs-compact-hint'), null, 'REMOVE_EXPRESSION cleans up compact guide hint');
    assert.equal(lexUnsubCalled, true, 'REMOVE_EXPRESSION unsubscribes Lexical compact listener');
    assert.equal(ed._agCsCompactHintBound, undefined, 'REMOVE_EXPRESSION resets compact hint bound flag for clean reinject');
    assert.equal(ed._listenerCount('input'), 0, 'REMOVE_EXPRESSION detaches DOM compact hint listeners');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('ui-runtime clicks inner mention row (not outer option) when filling /compact and mounts guide hint', async () => {
  const timers = new Set();
  let mountMenu = null;
  let outerOptionClicks = 0;
  let innerRowClicks = 0;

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
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) {
        this._text = String(v ?? '');
        children.length = 0;
        if (this._text.includes('data-hud-compact-btn="1"')) {
          const btn = makeEl('button', {
            className: 'ag-cs-hud-compact-btn',
            attrs: { 'data-hud-compact-btn': '1', type: 'button' },
            text: '/compact',
          });
          this.appendChild(btn);
        }
      },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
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
        this.isConnected = false;
      },
      focus() {},
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatch(ev, extra = {}) {
        const eventObj = { type: ev, target: this, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const fn of listeners.get(ev) || []) fn(eventObj);
      },
      dispatchEvent(evObj) {
        const t = evObj?.type || 'event';
        for (const fn of listeners.get(t) || []) fn(evObj);
        return true;
      },
      click() { this.dispatch('click'); },
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return opts.rect || { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 }; },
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
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const wrap = card.appendChild(makeEl('div', { className: 'relative w-full', rect: { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 } }));
  const ed = wrap.appendChild(makeEl('div', { attrs: { contenteditable: 'true' }, rect: { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 } }));
  const footer = card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));

  let lexNodes = [];
  const lexListeners = new Set();
  ed.__lexicalEditor = {
    getEditorState() {
      return {
        toJSON() {
          return { root: { children: lexNodes.length ? [{ type: 'paragraph', children: lexNodes }] : [] } };
        },
      };
    },
    registerUpdateListener(fn) {
      lexListeners.add(fn);
      return () => lexListeners.delete(fn);
    },
  };

  let menuPortal = null;
  mountMenu = () => {
    if (menuPortal) menuPortal.remove();
    menuPortal = body.appendChild(makeEl('div', { attrs: { role: 'listbox', 'data-mention-menu': '' } }));
    const listWrap = menuPortal.appendChild(makeEl('div'));
    // Mimic Antigravity's exact tHb + qHb nested structure: outer [role="option"] with sibling section header
    // (total height > 80 to also test height filtering) and inner cursor-pointer row holding React's onClickCapture.
    const option = listWrap.appendChild(makeEl('div', {
      attrs: { id: 'typeahead-item-0', role: 'option', 'aria-selected': 'true' },
      rect: { left: 100, top: 500, right: 480, bottom: 590, width: 380, height: 90 },
    }));
    option.appendChild(makeEl('div', { attrs: { 'data-testid': 'menu-section-header' }, text: 'Commands' }));
    option.addEventListener('click', () => {
      outerOptionClicks += 1;
    });

    const row = option.appendChild(makeEl('div', {
      className: 'flex w-full px-2 py-1 items-center gap-2 cursor-pointer',
      rect: { left: 100, top: 530, right: 480, bottom: 562, width: 380, height: 32 },
    }));
    const iconOuter = row.appendChild(makeEl('span'));
    iconOuter.appendChild(makeEl('span', {
      className: 'google-symbols',
      attrs: { 'data-symbol-name': 'unfold_less', 'aria-hidden': 'true' },
      text: 'unfold_less',
    }));
    row.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-label' }, text: 'compact' }));
    row.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-description' }, text: 'Compact the conversation now' }));

    row.addEventListener('click', () => {
      innerRowClicks += 1;
      // Replace plain '/compact' text in editor with Lexical contextScopeItemMention chip (BDI + google-symbols)
      ed.textContent = '';
      const p = ed.appendChild(makeEl('p'));
      const chip = p.appendChild(makeEl('span', {
        attrs: { 'data-lexical-decorator': 'true' },
        rect: { left: 112, top: 606, right: 194, bottom: 628, width: 82, height: 22 },
      }));
      const bdi = chip.appendChild(makeEl('bdi', {
        rect: { left: 112, top: 606, right: 190, bottom: 628, width: 78, height: 22 },
      }));
      bdi.appendChild(makeEl('span', {
        className: 'google-symbols',
        attrs: { 'data-symbol-name': 'unfold_less', 'aria-hidden': 'true' },
        text: 'unfold_less',
      }));
      bdi.appendChild(makeEl('span', { text: 'compact' }));
      lexNodes = [{ type: 'contextScopeItemMention', trigger: '/', value: '/compact' }];
      if (menuPortal) {
        menuPortal.remove();
        menuPortal = null;
      }
      for (const fn of lexListeners) fn();
    });
  };

  class MockMouseEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  }

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Test - Antigravity',
    createElement: (t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    execCommand: (cmd, _ui, val) => {
      if (cmd === 'selectAll') return true;
      if (cmd === 'insertText' && val === '/compact') {
        ed.textContent = '/compact';
        lexNodes = [{ type: 'text', text: '/compact' }];
        // Delay menu mount slightly like Antigravity's async typeahead (~90ms)
        const id = setTimeout(() => mountMenu(), 85);
        timers.add(id);
        return true;
      }
      return false;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ paddingRight: '8px', getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MouseEvent: MockMouseEvent,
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
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN', usageStatsEnabled: true, hudTopBar: true }),
      sandbox
    );

    const compactPillBtn = card.querySelector('[data-compact-pill="1"]');
    assert.ok(compactPillBtn, 'Standalone /compact icon button must be rendered');
    compactPillBtn.click();

    await waitForCompactUi(() => wrap.querySelector('.ag-cs-compact-hint'));

    assert.equal(innerRowClicks, 1, 'tryAutoSelectCompactMenu must click inner cursor-pointer row rather than outer [role="option"]');
    assert.equal(outerOptionClicks, 0, 'Outer [role="option"] mock had no bubble trigger; inner row must handle conversion');
    assert.ok(wrap.querySelector('.ag-cs-compact-hint'), 'Inline gray compact guide hint must appear right after chip conversion');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(wrap.querySelector('.ag-cs-compact-hint'), null, 'REMOVE_EXPRESSION cleans up compact guide hint');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('compactPreset config validation, sanitization, and auto-fill after /compact chip conversion', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.compactPreset, 'clean');
  assert.equal(cdp.DEFAULT_CONFIG.compactCustomText, '');
  assert.equal(cdp.validateConfigSetting('compactPreset', 'clean'), true);
  assert.equal(cdp.validateConfigSetting('compactPreset', 'dev'), true);
  assert.equal(cdp.validateConfigSetting('compactPreset', 'continue'), true);
  assert.equal(cdp.validateConfigSetting('compactPreset', 'handoff'), true);
  assert.equal(cdp.validateConfigSetting('compactPreset', 'custom'), true);
  assert.equal(cdp.validateConfigSetting('compactPreset', 'invalid'), false);
  assert.equal(cdp.validateConfigSetting('compactCustomText', '保留待办'), true);
  assert.equal(cdp.validateConfigSetting('compactCustomText', 'a'.repeat(601)), false);
  assert.equal(cdp.validateConfigSetting('compactCustomText', 'bad\0text'), false);

  const sanitized = cdp.sanitizeConfig({ compactPreset: 'bogus', compactCustomText: 'hello\0world' });
  assert.equal(sanitized.compactPreset, 'clean');
  assert.equal(sanitized.compactCustomText, 'helloworld');

  const timers = new Set();
  const insertedTexts = [];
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) {
        this._text = String(v ?? '');
        children.length = 0;
        if (this._text.includes('data-hud-compact-btn="1"')) {
          this.appendChild(makeEl('button', { className: 'ag-cs-hud-compact-btn', attrs: { 'data-hud-compact-btn': '1', type: 'button' }, text: '/compact' }));
        }
      },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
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
        this.isConnected = false;
      },
      focus() {},
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      removeEventListener() {},
      dispatch(ev, extra = {}) {
        const eventObj = { type: ev, target: this, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const fn of listeners.get(ev) || []) fn(eventObj);
      },
      dispatchEvent(evObj) {
        const t = evObj?.type || 'event';
        for (const fn of listeners.get(t) || []) fn(evObj);
        return true;
      },
      click() { this.dispatch('click'); },
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return opts.rect || { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 }; },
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
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const wrap = card.appendChild(makeEl('div', { className: 'relative w-full' }));
  const ed = wrap.appendChild(makeEl('div', { attrs: { contenteditable: 'true' } }));
  card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));

  let lexNodes = [];
  const lexListeners = new Set();
  ed.__lexicalEditor = {
    getEditorState() {
      return { toJSON() { return { root: { children: lexNodes.length ? [{ type: 'paragraph', children: lexNodes }] : [] } }; } };
    },
    registerUpdateListener(fn) {
      lexListeners.add(fn);
      return () => lexListeners.delete(fn);
    },
  };

  let menuPortal = null;
  const mountMenu = () => {
    if (menuPortal) menuPortal.remove();
    menuPortal = body.appendChild(makeEl('div', { attrs: { role: 'listbox', 'data-mention-menu': '' } }));
    const option = menuPortal.appendChild(makeEl('div', { attrs: { role: 'option', 'aria-selected': 'true' } }));
    const row = option.appendChild(makeEl('div', { className: 'cursor-pointer', rect: { left: 100, top: 530, right: 480, bottom: 562, width: 380, height: 32 } }));
    row.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-label' }, text: 'compact' }));
    row.addEventListener('click', () => {
      ed.textContent = '';
      const p = ed.appendChild(makeEl('p'));
      const chip = p.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' } }));
      chip.appendChild(makeEl('bdi', { text: 'compact' }));
      p.appendChild(makeEl('span', { text: ' ' }));
      lexNodes = [
        { type: 'contextScopeItemMention', trigger: '/', value: '/compact' },
        { type: 'text', text: ' ' },
      ];
      if (menuPortal) { menuPortal.remove(); menuPortal = null; }
      for (const fn of lexListeners) fn();
    });
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Test - Antigravity',
    createElement: (t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    execCommand: (cmd, _ui, val) => {
      if (cmd === 'selectAll') return true;
      if (cmd === 'insertText') {
        insertedTexts.push(val);
        if (val === '/compact') {
          ed.textContent = '/compact';
          lexNodes = [{ type: 'text', text: '/compact' }];
          const id = setTimeout(() => mountMenu(), 30);
          timers.add(id);
          return true;
        }
        // Appending preset text after chip
        lexNodes = [
          { type: 'contextScopeItemMention', trigger: '/', value: '/compact' },
          { type: 'text', text: ` ${val}` },
        ];
        const p = ed.querySelector('p') || ed;
        p.appendChild(makeEl('span', { text: val }));
        for (const fn of lexListeners) fn();
        return true;
      }
      return false;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ paddingRight: '8px', getPropertyValue: () => '' }),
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
        language: 'zh-CN',
        usageStatsEnabled: true,
        hudTopBar: true,
        compactPreset: 'clean',
      }),
      sandbox
    );

    const compactPillBtn = card.querySelector('[data-compact-pill="1"]');
    assert.ok(compactPillBtn, 'Standalone /compact icon button must be rendered');
    compactPillBtn.click();

    await new Promise((r) => setTimeout(r, 240));

    assert.equal(insertedTexts[0], '/compact');
    assert.ok(
      insertedTexts[1] && insertedTexts[1].includes('丢弃冗长的工具调用输入输出') && !insertedTexts[1].startsWith(' '),
      'Must insert clean preset text right after trailing space without double-spacing'
    );
    assert.equal(wrap.querySelector('.ag-cs-compact-hint'), null, 'Guide hint must stay hidden once preset text is filled');

    // Switch to handoff preset and verify auto-fill inserts the milestone handoff prompt
    insertedTexts.length = 0;
    ed.textContent = '';
    lexNodes = [];
    sandbox.window.__agClaudeStudio.refreshConfig({ compactPreset: 'handoff' });
    compactPillBtn.click();
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(insertedTexts[0], '/compact');
    assert.ok(
      insertedTexts[1] && insertedTexts[1].includes('丢弃已结案任务的排查过程') && insertedTexts[1].includes('1–3 行归档结论'),
      'Must insert handoff preset text when compactPreset is handoff'
    );

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('compactPreset continue mode and persistent /btw side-question restore & composer chip hint work end-to-end', async () => {
  // 1. Validate compactPreset 'continue' & 'handoff' in config & Studio HTML
  assert.equal(cdp.validateConfigSetting('compactPreset', 'continue'), true);
  assert.equal(cdp.sanitizeConfig({ compactPreset: 'continue' }).compactPreset, 'continue');
  assert.equal(cdp.validateConfigSetting('compactPreset', 'handoff'), true);
  assert.equal(cdp.sanitizeConfig({ compactPreset: 'handoff' }).compactPreset, 'handoff');
  const studioHtml = readStudioHtml();
  assert.ok(studioHtml.includes("['continue', '断点续做']"), 'Studio UI includes continue compact preset');
  assert.ok(studioHtml.includes("['handoff', '阶段收口']"), 'Studio UI includes handoff compact preset');
  assert.ok(studioHtml.includes('id="live-btw-block"') && studioHtml.includes('/api/side-question/open'), 'Studio UI includes persistent /btw dock block');

  // 2. Runtime sandbox test: /btw chip conversion + gray hint + Redux side-question listing & restore
  const timers = new Set();
  const dispatched = [];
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
      _text: opts.text || '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, removeProperty(k) { delete this._props[k]; } },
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c) { return this.appendChild(c); },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      focus() {},
      click() {
        if (typeof opts.onClick === 'function') opts.onClick();
        else if (this.parentElement && typeof this.parentElement.click === 'function') this.parentElement.click();
      },
      dispatchEvent() {},
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 10, top: 8, width: 60, height: 22, right: 70, bottom: 30 }),
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      matches(sel) {
        return sel.split(',').some((s) => {
          const t = s.trim();
          if (t === '[role="option"]') return attrs.get('role') === 'option';
          return false;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '[data-testid="conversation-view"]' && cur.getAttribute('data-testid') === 'conversation-view') return cur;
          if (sel === '[data-testid="agent-input-box"]' && cur.getAttribute('data-testid') === 'agent-input-box') return cur;
          if (sel === '.surface-composer-card' && cur.classList.contains('surface-composer-card')) return cur;
          if (sel === '[data-cascade-id]' && cur.hasAttribute('data-cascade-id')) return cur;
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
              if (p === '*') return true;
              if (p === '[data-testid="agent-input-box"] .surface-composer-card') return c.classList.contains('surface-composer-card');
              if (p === '[data-testid="agent-input-box"]') return c.getAttribute('data-testid') === 'agent-input-box';
              if (p === '[data-testid="agent-input-box"] [contenteditable="true"]') return c.getAttribute('contenteditable') === 'true';
              if (p === '[contenteditable="true"]') return c.getAttribute('contenteditable') === 'true';
              if (p === '.ag-cs-compact-hint') return c.classList.contains('ag-cs-compact-hint');
              if (p === '[data-lexical-decorator="true"]') return c.getAttribute('data-lexical-decorator') === 'true';
              if (p === '[data-mention-menu] [role="option"]' || p === '[role="option"]') return c.getAttribute('role') === 'option';
              if (p === '[data-testid="menu-option-label"]') return c.getAttribute('data-testid') === 'menu-option-label';
              if (p === '[data-aux-pane-open]') return c.hasAttribute('data-aux-pane-open');
              if (p === '[data-testid="toggle-aux-sidebar"]') return c.getAttribute('data-testid') === 'toggle-aux-sidebar';
              return false;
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

  const convoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body', { className: 'theme-standalone' }));
  const root = body.appendChild(makeEl('div', { attrs: { id: 'root' } }));
  const conv = root.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': convoId } }));
  const inputBox = conv.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const edWrap = card.appendChild(makeEl('div', { className: 'ed-wrap' }));
  const ed = edWrap.appendChild(makeEl('div', { attrs: { contenteditable: 'true' } }));
  const auxPane = root.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'false' } }));
  let auxToggleClicks = 0;
  auxPane.appendChild(makeEl('button', { attrs: { 'data-testid': 'toggle-aux-sidebar' }, onClick: () => { auxToggleClicks++; } }));

  const menu = body.appendChild(makeEl('div', { attrs: { 'data-mention-menu': '1' } }));
  let btwOptionClicks = 0;
  const btwOpt = menu.appendChild(makeEl('div', {
    attrs: { role: 'option' },
    onClick: () => {
      btwOptionClicks++;
      ed.textContent = '';
      ed.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'btw' }));
    },
  }));
  btwOpt.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-label' }, text: 'btw' }));

  const reduxState = {
    sideQuestion: {
      states: {
        [convoId]: {
          question: '这个配置怎么写？',
          cascadeId: 'fork-111',
          minimized: true,
          mode: 'btw',
          history: [{ question: '这个配置怎么写？', cascadeId: 'fork-111', startTimestamp: 1700000000, mode: 'btw' }],
          currentIndex: 0,
        },
      },
    },
    ephemeralFork: { forks: {} },
    sidePanelV2: {
      conversationPanes: {
        [convoId]: {
          tabs: [],
          closedTabs: [
            { tab: { id: 'side_question__fork-111', content: { type: 'sideQuestionView', sideQuestionView: { cascadeId: 'fork-111' } } } },
          ],
        },
      },
    },
  };
  root.__reactContainer$test = {
    current: {
      memoizedProps: {
        value: {
          store: {
            getState: () => reduxState,
            dispatch: (act) => dispatched.push(act),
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
    execCommand(cmd, _ui, val) {
      if (cmd === 'insertText') {
        ed.textContent = String(val || '');
        return true;
      }
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    document: doc,
    location: { href: `https://127.0.0.1:2015/c/${convoId}`, protocol: 'https:', hostname: '127.0.0.1', pathname: `/c/${convoId}` },
    getComputedStyle: () => ({ getPropertyValue: () => '', paddingRight: '8px' }),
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl, RegExp,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN', compactPreset: 'continue' }),
      sandbox
    );

    // A. Reads existing closed/minimized side question cleanly
    const sqSnap = sandbox.window.__agClaudeStudio.getSideQuestionsState(convoId);
    assert.equal(sqSnap.ok, true);
    assert.equal(sqSnap.items.length, 1);
    assert.equal(sqSnap.items[0].cascadeId, 'fork-111');
    assert.equal(sqSnap.items[0].question, '这个配置怎么写？');

    // B. Clicking existing entry dispatches restore + sidePanelV2/setContent and opens aux pane
    const openRes = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: convoId, cascadeId: 'fork-111', index: 0 });
    assert.equal(openRes.ok, true);
    assert.equal(openRes.action, 'restored');
    assert.ok(dispatched.some((a) => a.type === 'sideQuestion/restoreSideQuestion' && a.payload === convoId));
    assert.ok(dispatched.some((a) => a.type === 'sidePanelV2/setContent' && a.payload?.content?.type === 'sideQuestionView'));
    assert.ok(dispatched.some((a) => a.type === 'sidePanelV2/setActiveTab' && a.payload?.tabId === 'side_question__fork-111'));
    assert.equal(auxToggleClicks, 1, 'Opens closed aux pane when restoring sideQuestionView tab');

    // C. Clicking forceNew inserts /btw, converts to chip, and shows gray ghost guide hint
    const newRes = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: convoId, forceNew: true });
    assert.equal(newRes.ok, true);
    assert.equal(newRes.action, 'composer_btw');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(btwOptionClicks, 1, 'Auto-selects /btw menu option into native chip');
    const hint = edWrap.querySelector('.ag-cs-compact-hint');
    assert.ok(hint, 'Renders gray ghost hint next to standalone /btw chip');
    assert.equal(hint.getAttribute('data-ag-cs-hint-kind'), 'btw');
    assert.ok(hint.textContent.includes('不影响当前会话'), 'Hint explains /btw does not interrupt current chat');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('getSideQuestionsState reads persisted annotations.sideQuestionCascadeIds/Titles and enriches untitled closed tabs', async () => {
  const timers = new Set();
  const convoId = '3e950d9e-f798-4da2-8b1c-9c2585d7abd4';
  const sqId = 'ff7d0c37-1eaa-4173-ba7b-d9414c30a210';
  const sqId2 = 'aa7d0c37-1eaa-4173-ba7b-d9414c30a299';

  const makeEl = (tag, { id = '', className = '', attrs = {} } = {}) => {
    const classes = new Set((className || '').split(/\s+/).filter(Boolean));
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      attrs: new Map(Object.entries(attrs)),
      children: [],
      parentElement: null,
      textContent: '',
      innerHTML: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : Boolean(force); if (on) classes.add(c); else classes.delete(c); },
        contains: (c) => classes.has(c),
      },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
      remove() { if (!this.parentElement) return; const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
      removeAttribute(k) { this.attrs.delete(k); },
      hasAttribute(k) { return this.attrs.has(k); },
      addEventListener() {},
      removeEventListener() {},
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
    return el;
  };

  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body', { className: 'theme-standalone' }));
  const root = body.appendChild(makeEl('div', { id: 'root' }));
  root.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));

  const reduxState = {
    conversation: { convoState: { type: 'active', cascadeId: convoId } },
    sideQuestion: { states: {} },
    ephemeralFork: { forks: {} },
    sidePanelV2: {
      conversationPanes: {
        [convoId]: {
          tabs: [],
          closedTabs: [
            { tab: { id: `side_question__${sqId}`, content: { type: 'sideQuestionView', sideQuestionView: { cascadeId: sqId } } } },
          ],
        },
      },
    },
    trajectorySummaries: {
      summaries: {
        [convoId]: {
          summary: 'test',
          annotations: {
            sideQuestionCascadeIds: [sqId, sqId2],
            sideQuestionTitles: {
              [sqId]: 'Agy官方新模型特性讨论',
              [sqId2]: '正在跑的旁支研究',
            },
          },
        },
        [sqId]: { status: 1, stepCount: 120, lastModifiedTime: { seconds: '1795700000' } },
        [sqId2]: { status: 2, stepCount: 42, lastModifiedTime: { seconds: '1795705000' } },
      },
    },
  };
  root.__reactContainer$test = {
    current: {
      memoizedProps: {
        value: { store: { getState: () => reduxState, dispatch: () => {} } },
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
    querySelector: (sel) => (sel.includes('agent-input-box') ? root.children[0] : null),
    querySelectorAll: (sel) => (sel.includes('agent-input-box') ? [root.children[0]] : []),
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    document: doc,
    location: { href: 'https://127.0.0.1:2015/', protocol: 'https:', hostname: '127.0.0.1', pathname: '/' },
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl, RegExp,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN' }), sandbox);
    const snap = sandbox.window.__agClaudeStudio.getSideQuestionsState('');
    assert.equal(snap.conversationId, convoId, 'Resolves active conversation from Redux conversation.convoState.cascadeId');
    assert.equal(snap.items.length, 2, 'Includes both closed-tab and persisted-only side questions');
    assert.equal(snap.items[0].cascadeId, sqId2, 'Sorts running side question first');
    assert.equal(snap.items[0].isRunning, true);
    assert.equal(snap.items[0].question, '正在跑的旁支研究');
    assert.equal(snap.items[1].cascadeId, sqId);
    assert.equal(snap.items[1].question, 'Agy官方新模型特性讨论', 'Fills missing title from annotations.sideQuestionTitles');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('getLiveTasksApi counts running side-question sessions and merges persisted sideQuestions from trajectorySummaries', async () => {
  const { getLiveTasksApi } = await import('../sidecars/studio/main.mjs');
  const parentId = 'parent-convo-1';
  const runningSqId = 'sq-running-1';
  const closedSqId = 'sq-closed-2';

  const mockFetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('ListConversations')) {
      if (body.parentConversationId) {
        return { ok: true, status: 200, json: async () => ({ conversations: [] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [
            {
              id: parentId,
              annotations: { title: 'Main Feature Work' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-26T15:00:00Z' },
              metadata: { createTime: '2026-11-26T14:00:00Z' },
            },
          ],
        }),
      };
    }
    if (u.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            [parentId]: {
              summary: 'Main Feature Work',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 50,
              annotations: {
                title: 'Main Feature Work',
                sideQuestionCascadeIds: [runningSqId, closedSqId],
                sideQuestionTitles: {
                  [runningSqId]: '旁支模型对比',
                  [closedSqId]: '历史旁支笔记',
                },
              },
            },
            [runningSqId]: {
              summary: '',
              status: 'CASCADE_RUN_STATUS_RUNNING',
              stepCount: 12,
              lastModifiedTime: '2026-11-26T15:10:00Z',
            },
            [closedSqId]: {
              summary: '',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 8,
              lastModifiedTime: '2026-11-26T14:10:00Z',
            },
          },
        }),
      };
    }
    if (u.includes('GetCascadeTrajectorySteps')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_RUNNING', plannerResponse: { thinking: 'analyzing...' } }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await getLiveTasksApi({
    env: {
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:49998',
      ANTIGRAVITY_CSRF_TOKEN: 'lstok',
    },
    fetchFn: mockFetch,
    allowCdpFallback: false,
    conversationId: parentId,
  });

  assert.equal(res.ok, true);
  assert.equal(res.running.length, 1, 'Running side-question session is counted in running list');
  assert.equal(res.running[0].id, runningSqId);
  assert.equal(res.running[0].isSideQuestion, true);
  assert.equal(res.running[0].title, '旁支模型对比');
  assert.equal(res.running[0].parentConversationId, parentId);
  assert.equal(res.running[0].parentTitle, 'Main Feature Work');
  assert.equal(res.sideQuestions.length, 2, 'Both running and closed persisted side questions are returned');
  assert.equal(res.sideQuestions[0].cascadeId, runningSqId);
  assert.equal(res.sideQuestions[0].isRunning, true);
  assert.equal(res.sideQuestions[1].cascadeId, closedSqId);
  assert.equal(res.sideQuestions[1].question, '历史旁支笔记');
});

test('/btw draft protection preserves non-empty drafts, handles restore errors without overwriting, and cancels delayed restore timers on destroy/switch', async () => {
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
      clicks: 0,
      focusCount: 0,
      _text: opts.text || '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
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
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      insertBefore(c) { return this.appendChild(c); },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      focus() { this.focusCount += 1; },
      click() { this.clicks += 1; },
      dispatchEvent() {},
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 10, top: 8, width: 60, height: 22, right: 70, bottom: 30 }),
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        let cur = this;
        while (cur) {
          for (const s of sels) {
            if (s === '[data-testid="conversation-view"]' && cur.getAttribute('data-testid') === 'conversation-view') return cur;
            if (s === '[data-testid="agent-input-box"]' && cur.getAttribute('data-testid') === 'agent-input-box') return cur;
            if (s === '.surface-composer-card' && cur.classList.contains('surface-composer-card')) return cur;
            if (s === '[data-cascade-id]' && cur.hasAttribute('data-cascade-id')) return cur;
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
              if (p === '*') return true;
              if (p === '[data-testid="agent-input-box"] .surface-composer-card') return c.classList.contains('surface-composer-card');
              if (p === '[data-testid="agent-input-box"]') return c.getAttribute('data-testid') === 'agent-input-box';
              if (p === '.surface-composer-card') return c.classList.contains('surface-composer-card');
              if (p === '[contenteditable="true"]') return c.getAttribute('contenteditable') === 'true';
              if (p === '[data-side-panel-strip]') return c.hasAttribute('data-side-panel-strip');
              if (p === '[data-aux-pane-open="true"]') return c.getAttribute('data-aux-pane-open') === 'true';
              if (p === '[data-testid="agent-input-box"] [contenteditable="true"]') {
                return c.getAttribute('contenteditable') === 'true' && Boolean(c.closest('[data-testid="agent-input-box"]'));
              }
              if (p === 'button') return c.tagName === 'BUTTON';
              return false;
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

  let shouldThrowOnDispatch = false;
  let activeCid = '11111111-1111-4111-8111-111111111111';
  const store = {
    getState: () => ({
      conversation: { convoState: { cascadeId: activeCid } },
      sideQuestion: {
        states: {
          '11111111-1111-4111-8111-111111111111': {
            minimized: false,
            history: [{ cascadeId: 'sq-1', question: 'Why?' }],
          },
        },
      },
      sidePanelV2: { panes: {} },
    }),
    dispatch: () => {
      if (shouldThrowOnDispatch) throw new Error('host dispatch failed');
    },
  };

  const html = makeEl('html');
  const head = html.appendChild(makeEl('head'));
  const body = html.appendChild(makeEl('body', { className: 'theme-dark' }));
  const root = body.appendChild(makeEl('div', { attrs: { id: 'root' } }));
  root.__reactContainer$test = { current: { memoizedProps: { value: { store } } } };

  const convo1 = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '11111111-1111-4111-8111-111111111111' } }));
  const box1 = convo1.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box', 'data-cascade-id': '11111111-1111-4111-8111-111111111111' } }));
  const card1 = box1.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const ed1 = card1.appendChild(makeEl('div', { attrs: { contenteditable: 'true' }, text: 'unsent user draft' }));

  const convo2 = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '22222222-2222-4222-8222-222222222222' } }));
  const box2 = convo2.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box', 'data-cascade-id': '22222222-2222-4222-8222-222222222222' } }));
  const card2 = box2.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const ed2 = card2.appendChild(makeEl('div', { attrs: { contenteditable: 'true' }, text: '' }));

  const sidePane = body.appendChild(makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } }));
  const strip = sidePane.appendChild(makeEl('div', { attrs: { 'data-side-panel-strip': '1', 'data-active-tab-id': 'browser__1' } }));
  const sqTabBtn = strip.appendChild(makeEl('button', { attrs: { 'data-tab-id': 'side_question__sq-1' } }));
  const sqBox = sidePane.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const sqEditor = sqBox.appendChild(makeEl('div', { attrs: { contenteditable: 'true' } }));

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? '') }),
    getElementById: (id) => html.querySelectorAll('*').find((e) => e.getAttribute('id') === id) || null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    document: doc,
    location: { href: 'https://127.0.0.1:2015/', protocol: 'https:', hostname: '127.0.0.1', pathname: '/' },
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
    vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);

    // 1. Non-empty draft in convo1 is preserved
    const draftRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: '11111111-1111-4111-8111-111111111111' });
    assert.equal(draftRes.ok, false);
    assert.equal(draftRes.reason, 'draft_present');
    assert.equal(ed1.textContent, 'unsent user draft', 'Draft text must never be overwritten');

    const forceNewRes = sandbox.window.__agClaudeStudio.openSideQuestion({ forceNew: true, conversationId: '11111111-1111-4111-8111-111111111111' });
    assert.equal(forceNewRes.ok, false);
    assert.equal(forceNewRes.action, 'draft_present');
    assert.equal(ed1.textContent, 'unsent user draft');

    // 2. Empty composer in convo2 is targeted cleanly without touching convo1
    const c2Res = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: '22222222-2222-4222-8222-222222222222' });
    assert.equal(c2Res.ok, true);
    assert.equal(ed2.textContent, '/btw');
    assert.equal(ed1.textContent, 'unsent user draft');

    // 2b. Non-existent explicit conversationId must NOT fall back to first composer
    ed2.textContent = '';
    const missingRes = sandbox.window.__agClaudeStudio.fillBtwCommand({ conversationId: '99999999-9999-4999-8999-999999999999' });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.reason, 'conversation_not_found');
    assert.equal(ed1.textContent, 'unsent user draft', 'Missing conversationId must not touch convo1');
    assert.equal(ed2.textContent, '', 'Missing conversationId must not fall back to empty convo2');

    const missingForceNew = sandbox.window.__agClaudeStudio.openSideQuestion({ forceNew: true, conversationId: '99999999-9999-4999-8999-999999999999' });
    assert.equal(missingForceNew.ok, false);
    assert.equal(missingForceNew.action, 'conversation_not_found');
    assert.equal(ed2.textContent, '');

    // 3. Restore error returns explicit restore_failed and never overwrites draft
    shouldThrowOnDispatch = true;
    const errRes = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: '11111111-1111-4111-8111-111111111111', cascadeId: 'sq-1' });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.action, 'restore_failed');
    assert.equal(ed1.textContent, 'unsent user draft', 'Restore error must not overwrite user draft');

    // 3b. User switching to another sidebar tab within 40ms cancels delayed restore retries and never steals focus
    shouldThrowOnDispatch = false;
    strip.setAttribute('data-active-tab-id', 'side_question__sq-1');
    const switchTestRes = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: '11111111-1111-4111-8111-111111111111', cascadeId: 'sq-1' });
    assert.equal(switchTestRes.ok, true);
    const clicksBeforeUserSwitch = sqTabBtn.clicks;
    const focusBeforeUserSwitch = sqEditor.focusCount;
    // Simulate user switching to browser tab within 10ms
    await new Promise((r) => setTimeout(r, 10));
    strip.setAttribute('data-active-tab-id', 'browser__1');
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(sqTabBtn.clicks, clicksBeforeUserSwitch, 'Delayed restore retry must not click back to old /btw tab after user switched');
    assert.equal(sqEditor.focusCount, focusBeforeUserSwitch, 'Delayed restore retry must not steal focus after user switched');

    // 4. Destroy cancels pending 40-140ms restore timers so they do not click tabs or steal focus
    shouldThrowOnDispatch = false;
    const okRes = sandbox.window.__agClaudeStudio.openSideQuestion({ conversationId: '11111111-1111-4111-8111-111111111111', cascadeId: 'sq-1' });
    assert.equal(okRes.ok, true);
    const clicksAtRestore = sqTabBtn.clicks;
    const focusAtRestore = sqEditor.focusCount;
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(sqTabBtn.clicks, clicksAtRestore, 'Destroyed runtime must not fire delayed tab click');
    assert.equal(sqEditor.focusCount, focusAtRestore, 'Destroyed runtime must not steal focus after unmount');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('compactPreset ai fills plain-text directive without /compact token and compact-prompt card supports Fill Only and Compact with Plan', async () => {
  assert.equal(cdp.validateConfigSetting('compactPreset', 'ai'), true);
  assert.equal(cdp.sanitizeConfig({ compactPreset: 'ai' }).compactPreset, 'ai');
  const studioHtml = readStudioHtml();
  assert.ok(studioHtml.includes("['ai', '智能定制（AI 生成）']"), 'Studio UI includes ai compact preset option');

  const timers = new Set();
  const insertedTexts = [];
  let sendClicks = 0;
  let cancelVisible = true;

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
      disabled: Boolean(opts.disabled),
      hidden: false,
      value: opts.value || '',
      rows: opts.rows || 0,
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      get innerText() { return this.textContent; },
      set innerHTML(v) { this._html = String(v ?? ''); },
      get innerHTML() { return this._html || ''; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this; c.parentNode = this;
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
        this.isConnected = false;
      },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { if (listeners.has(type)) listeners.set(type, listeners.get(type).filter((x) => x !== fn)); },
      dispatchEvent(ev) {
        const e = ev || { type: '' };
        e.stopPropagation ||= () => {};
        e.preventDefault ||= () => {};
        e.target ||= this;
        for (const fn of (listeners.get(e.type) || []).slice()) fn(e);
        return true;
      },
      click() {
        if (this.disabled) return;
        this.dispatchEvent({ type: 'click', target: this, stopPropagation() {}, preventDefault() {} });
      },
      focus() {},
      getBoundingClientRect() { return { left: 10, top: 10, right: 320, bottom: 40, width: 310, height: 30 }; },
      matches(sel) {
        return sel.split(',').some((raw) => {
          const s = raw.trim();
          if (!s) return false;
          if (s.includes(' ')) {
            const parts = s.split(/\s+/);
            if (!this.matches(parts[parts.length - 1])) return false;
            let cur = this.parentElement;
            for (let pi = parts.length - 2; pi >= 0; pi--) {
              let found = false;
              while (cur) {
                if (cur.matches(parts[pi])) { found = true; cur = cur.parentElement; break; }
                cur = cur.parentElement;
              }
              if (!found) return false;
            }
            return true;
          }
          let rest = s;
          const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
          if (tagMatch) {
            if (this.tagName !== tagMatch[1].toUpperCase()) return false;
            rest = rest.slice(tagMatch[1].length);
          }
          const attrMatches = [...rest.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)];
          for (const m of attrMatches) {
            if (m[2] !== undefined) {
              if (this.getAttribute(m[1]) !== m[2]) return false;
            } else if (!this.hasAttribute(m[1])) return false;
          }
          rest = rest.replace(/\[[^\]]+\]/g, '');
          const idMatch = rest.match(/#([a-zA-Z0-9_-]+)/);
          if (idMatch && this.id !== idMatch[1]) return false;
          rest = rest.replace(/#[a-zA-Z0-9_-]+/g, '');
          const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
          for (const m of clsMatches) {
            if (!this.classList.contains(m[1])) return false;
          }
          return true;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; }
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
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.appendChild(head);
  docEl.appendChild(body);

  const convoView = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  body.appendChild(convoView);

  // Assistant reply containing real Antigravity .md-code-surface with compact-prompt language tag
  const respEl = makeEl('div', { attrs: { 'data-testid': 'planner-response-text' } });
  const mdRoot = makeEl('div', { attrs: { 'data-markdown-root': '' } });
  const pre = makeEl('pre');
  const surf = makeEl('div', { className: 'md-code-surface' });
  const surfHead = makeEl('div');
  surfHead.appendChild(makeEl('div', { className: 'font-sans text-base text-muted-foreground', text: 'compact-prompt' }));
  const surfBody = makeEl('div', { className: 'p-3' });
  const codeBlock = makeEl('div', { className: 'code-block' });
  const line1 = makeEl('div', { className: 'line-content', text: '/compact 丢弃旧日志与调试试错；保留 worktree/compact-ai-preset 现状。' });
  const line2 = makeEl('div', { className: 'line-content', text: '压缩完成后仅简短确认并等待下一步指示。' });
  codeBlock.appendChild(line1);
  codeBlock.appendChild(line2);
  surfBody.appendChild(codeBlock);
  surf.appendChild(surfHead);
  surf.appendChild(surfBody);
  pre.appendChild(surf);
  mdRoot.appendChild(pre);
  respEl.appendChild(mdRoot);
  convoView.appendChild(respEl);

  const box = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const wrap = makeEl('div');
  const ed = makeEl('div', { attrs: { contenteditable: 'true' } });
  wrap.appendChild(ed);
  card.appendChild(wrap);
  const cancelBtn = makeEl('button', { attrs: { 'data-testid': 'input-cancel-button' } });
  const sendBtn = makeEl('button', { attrs: { 'data-testid': 'send-button' } });
  sendBtn.addEventListener('click', () => { sendClicks += 1; });
  box.appendChild(card);
  box.appendChild(cancelBtn);
  box.appendChild(sendBtn);
  convoView.appendChild(box);

  let lexParas = [];
  const lexListeners = [];
  ed.__lexicalEditor = {
    getEditorState: () => ({ toJSON: () => ({ root: { children: lexParas } }) }),
    registerUpdateListener: (fn) => { lexListeners.push(fn); return () => {}; },
    update: (fn) => {
      lexParas = [];
      ed.textContent = '';
      try { fn(); } catch {}
    },
    _editorState: { _nodeMap: new Map([['root', { clear() { lexParas = []; ed.textContent = ''; }, select() {} }]]) },
  };

  let menuEl = null;
  const mountMenu = () => {
    if (menuEl) menuEl.remove();
    menuEl = makeEl('div', { attrs: { 'data-mention-menu': '1' } });
    const opt = makeEl('div', { attrs: { role: 'option' } });
    const inner = makeEl('div', { className: 'cursor-pointer' });
    inner.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-label' }, text: '/compact' }));
    inner.addEventListener('click', () => {
      menuEl?.remove();
      menuEl = null;
      ed.textContent = '';
      const p = makeEl('p');
      const chip = makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' });
      p.appendChild(chip);
      p.appendChild(makeEl('span', { text: ' ' }));
      ed.appendChild(p);
      lexParas = [{
        type: 'paragraph',
        children: [
          { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
          { type: 'text', text: ' ' },
        ],
      }];
    });
    opt.appendChild(inner);
    menuEl.appendChild(opt);
    body.appendChild(menuEl);
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => makeEl('span', { text: t }),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    execCommand: (cmd, _ui, val) => {
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') { ed.textContent = ''; lexParas = []; return true; }
      if (cmd === 'insertText') {
        insertedTexts.push(val);
        if (val === '/compact') {
          ed.textContent = '/compact';
          lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: '/compact' }] }];
          const id = setTimeout(() => mountMenu(), 25);
          timers.add(id);
          return true;
        }
        const firstMention = lexParas[0]?.children?.find((n) => n.type === 'contextScopeItemMention');
        if (firstMention) {
          const lines = String(val).split('\n');
          const p0 = ed.querySelector('p') || ed;
          p0.appendChild(makeEl('span', { text: lines[0] }));
          lexParas = [{ type: 'paragraph', children: [firstMention, { type: 'text', text: ` ${lines[0]}` }] }];
          for (let i = 1; i < lines.length; i += 1) {
            const nextP = makeEl('p', { text: lines[i] });
            ed.appendChild(nextP);
            lexParas.push({ type: 'paragraph', children: [{ type: 'text', text: lines[i] }] });
          }
          return true;
        }
        ed.textContent = val;
        lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: val }] }];
        return true;
      }
      return false;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: (el) => {
      if (el === cancelBtn) return { display: cancelVisible ? 'inline-flex' : 'none', visibility: 'visible', opacity: '1', getPropertyValue: () => '' };
      return { display: 'inline-flex', visibility: 'visible', opacity: '1', paddingRight: '8px', getPropertyValue: () => '' };
    },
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl, RegExp,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        compactEnhance: true,
        compactPreset: 'ai',
      }),
      sandbox
    );

    // 1. While streaming (cancelBtn visible), compact-prompt card must NOT prematurely mount
    assert.equal(respEl.querySelector('.ag-cs-compact-plan-card'), null, 'Must defer card mount while last reply is streaming');
    assert.equal(pre.getAttribute('data-ag-cs-compact-plan-src'), null);

    // 2. Clicking /compact in ai mode inserts plain text directive WITHOUT /compact slash token
    const aiFilled = sandbox.window.__agClaudeStudio.fillCompactCommand(card);
    assert.equal(aiFilled, true);
    assert.equal(insertedTexts.length, 1);
    assert.ok(insertedTexts[0].includes('compact-prompt') && !insertedTexts[0].startsWith('/compact'), 'ai mode must insert plain directive without /compact token');
    // Second click must not duplicate
    sandbox.window.__agClaudeStudio.fillCompactCommand(card);
    assert.equal(insertedTexts.length, 1, 'Repeated click in ai mode must not duplicate prompt');

    // Clear composer and finish streaming -> card mounts & strips leading /compact prefix
    ed.textContent = '';
    lexParas = [];
    insertedTexts.length = 0;
    cancelVisible = false;
    sandbox.window.__agClaudeStudio.refreshConfig({ compactPreset: 'ai' });

    const planCard = respEl.querySelector('.ag-cs-compact-plan-card');
    assert.ok(planCard, 'Must mount custom compaction plan card once streaming completes');
    assert.equal(pre.getAttribute('data-ag-cs-compact-plan-src'), '1');
    const ta = planCard.querySelector('.ag-cs-compact-plan-input');
    assert.ok(ta.value.startsWith('丢弃旧日志与调试试错') && !ta.value.startsWith('/compact'), 'Must strip accidental leading /compact prefix');
    const fillBtn = planCard.querySelector('.ag-cs-compact-plan-btn.is-secondary');
    const runBtn = planCard.querySelector('.ag-cs-compact-plan-btn.is-primary');
    const resetBtn = planCard.querySelector('.ag-cs-compact-plan-reset');
    assert.equal(fillBtn.textContent, '仅填入');
    assert.equal(runBtn.textContent, '按此方案压缩');
    assert.equal(resetBtn.hidden, true);

    // 3. Edit textarea with multi-line prompt -> reset button reveals; Fill Only invokes /compact token + edited text without sending
    ta.value = '只保留当前 worktree 与未测项，丢弃历史日志。\n压缩完成后仅简短确认。';
    ta.dispatchEvent({ type: 'input' });
    assert.equal(resetBtn.hidden, false);
    fillBtn.click();
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(insertedTexts[0], '/compact', 'Fill Only must convert real /compact slash token');
    assert.ok(insertedTexts[1] && insertedTexts[1].includes('只保留当前 worktree 与未测项'), 'Fill Only must insert edited custom prompt');
    assert.equal(sendClicks, 0, 'Fill Only must never auto-submit');
    assert.equal(lexParas.length, 2, 'Fixture must split multi-line prompt into 2 real Lexical paragraphs');

    // 4. Clicking primary Compact with Plan right after Fill Only submits directly via send-button (real 2-paragraph Lexical)
    runBtn.click();
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(sendClicks, 1, 'Compact with Plan must click native send-button once after verifying /compact chip + full multi-paragraph prompt');

    // 5. Primary button blocks safely if conversation is busy
    ed.textContent = '';
    lexParas = [];
    cancelVisible = true;
    runBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sendClicks, 1, 'Must not auto-submit while conversation is running');
    assert.ok(planCard.querySelector('.ag-cs-compact-plan-status').textContent.includes('正在运行'));

    // 6. Primary button blocks safely if composer has unsaved user draft
    cancelVisible = false;
    ed.textContent = '我还有未发完的草稿';
    lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: '我还有未发完的草稿' }] }];
    runBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sendClicks, 1, 'Must not clobber unsaved user draft');
    assert.ok(planCard.querySelector('.ag-cs-compact-plan-status').textContent.includes('草稿'));

    // 7. Reset restores original prompt; compactEnhance=false tears down cleanly and restores raw <pre>
    resetBtn.click();
    assert.ok(ta.value.startsWith('丢弃旧日志与调试试错'));
    assert.equal(resetBtn.hidden, true);
    sandbox.window.__agClaudeStudio.refreshConfig({ compactEnhance: false });
    assert.equal(respEl.querySelector('.ag-cs-compact-plan-card'), null, 'Disabling compactEnhance must remove plan card');
    assert.equal(pre.getAttribute('data-ag-cs-compact-plan-src'), null, 'Disabling compactEnhance must restore raw pre');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('compact plan card enforces cross-conversation isolation, strict full-content submit guard, disable cancellation, multi-paragraph linebreak, and accurate failure statuses', async () => {
  const timers = new Set();

  const matchesSelector = (el, sel) => {
    const parts = String(sel || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      const tokens = part.split(/\s+/).filter(Boolean);
      const matchSimple = (node, simple) => {
        if (!node || !simple) return false;
        let rest = simple;
        const tagM = rest.match(/^[a-zA-Z0-9-]+/);
        if (tagM) {
          if (node.tagName !== tagM[0].toUpperCase()) return false;
          rest = rest.slice(tagM[0].length);
        }
        const attrRe = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
        let m;
        while ((m = attrRe.exec(rest))) {
          const val = node.getAttribute(m[1]);
          if (m[2] !== undefined ? val !== m[2] : val === null) return false;
        }
        rest = rest.replace(attrRe, '');
        const idM = rest.match(/#([a-zA-Z0-9_-]+)/);
        if (idM) {
          if (node.id !== idM[1]) return false;
          rest = rest.replace(/#[a-zA-Z0-9_-]+/g, '');
        }
        const clsRe = /\.([a-zA-Z0-9_-]+)/g;
        while ((m = clsRe.exec(rest))) {
          if (!node.classList.contains(m[1])) return false;
        }
        return true;
      };
      if (!matchSimple(el, tokens[tokens.length - 1])) continue;
      if (tokens.length === 1) return true;
      let cur = el.parentElement;
      let ti = tokens.length - 2;
      while (cur && ti >= 0) {
        if (matchSimple(cur, tokens[ti])) ti -= 1;
        cur = cur.parentElement;
      }
      if (ti < 0) return true;
    }
    return false;
  };

  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      isConnected: true,
      disabled: false,
      hidden: false,
      value: opts.value || '',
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
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) { this._text = String(v ?? ''); children.length = 0; },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
      toggleAttribute(k, f) { if (f) attrs.set(k, ''); else attrs.delete(k); },
      insertBefore(child, ref) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        return child;
      },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const markConnected = (node, state) => {
          node.isConnected = state;
          for (const c of node.children || []) markConnected(c, state);
        };
        markConnected(child, this.isConnected);
        children.push(child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
        const markDisconnected = (node) => {
          node.isConnected = false;
          for (const c of node.children || []) markDisconnected(c);
        };
        markDisconnected(this);
      },
      focus() { activeEd = this; },
      animate() { return { cancel() {} }; },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      removeEventListener(ev, fn) {
        const list = listeners.get(ev);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evObj) {
        const t = evObj?.type || 'event';
        for (const fn of [...(listeners.get(t) || [])]) fn(evObj);
        return true;
      },
      click() {
        if (this.disabled) return;
        this.dispatchEvent({ type: 'click', target: this, stopPropagation() {}, preventDefault() {} });
      },
      getBoundingClientRect() { return { left: 100, top: 600, right: 500, bottom: 636, width: 400, height: 36 }; },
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
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.appendChild(head);
  docEl.appendChild(body);

  let activeEd = null;
  let allowMenuMount = true;
  let useMicrotaskFlush = true;
  let menuEl = null;

  const makeConvo = (cid, planLines) => {
    const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cid } });
    const resp = makeEl('div', { attrs: { 'data-testid': 'planner-response-text' } });
    const pre = makeEl('pre');
    const surf = makeEl('div', { className: 'md-code-surface' });
    const surfHead = makeEl('div');
    surfHead.appendChild(makeEl('div', { text: 'compact-prompt' }));
    const surfBody = makeEl('div');
    const codeBlock = makeEl('div', { className: 'code-block' });
    for (const line of planLines) {
      codeBlock.appendChild(makeEl('div', { className: 'line-content', text: line }));
    }
    surfBody.appendChild(codeBlock);
    surf.appendChild(surfHead);
    surf.appendChild(surfBody);
    pre.appendChild(surf);
    resp.appendChild(pre);
    view.appendChild(resp);

    const box = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = makeEl('div', { className: 'surface-composer-card' });
    const wrap = makeEl('div');
    const ed = makeEl('div', { attrs: { contenteditable: 'true' } });
    wrap.appendChild(ed);
    card.appendChild(wrap);
    const sendBtn = makeEl('button', { attrs: { 'data-testid': 'send-button' } });
    const state = {
      cid,
      view,
      resp,
      pre,
      box,
      card,
      ed,
      sendBtn,
      sendClicks: 0,
      lexParas: [],
      composing: false,
    };
    sendBtn.addEventListener('click', () => { state.sendClicks += 1; });
    box.appendChild(card);
    box.appendChild(sendBtn);
    view.appendChild(box);
    body.appendChild(view);

    ed.__lexicalEditor = {
      isComposing: () => state.composing,
      getEditorState: () => ({ toJSON: () => ({ root: { children: state.lexParas } }) }),
      registerUpdateListener: () => () => {},
      update: (fn) => {
        state.lexParas = [];
        ed.textContent = '';
        try { fn(); } catch {}
      },
      _editorState: { _nodeMap: new Map([['root', { clear() { state.lexParas = []; ed.textContent = ''; }, select() {} }]]) },
    };
    return state;
  };

  const convoA = makeConvo('convo-aaaa-1111', [
    'first line keep architecture context and open todos',
    'second paragraph with linebreak verification details',
  ]);
  const convoB = makeConvo('convo-bbbb-2222', [
    'conversation b unrelated compaction directive text',
  ]);

  const stateForEd = (ed) => (ed === convoA.ed ? convoA : ed === convoB.ed ? convoB : null);

  const mountMenuFor = (targetEd) => {
    if (!allowMenuMount) return;
    if (menuEl) menuEl.remove();
    menuEl = makeEl('div', { attrs: { 'data-mention-menu': '1' } });
    const opt = makeEl('div', { attrs: { role: 'option' } });
    const inner = makeEl('div', { className: 'cursor-pointer' });
    inner.appendChild(makeEl('span', { attrs: { 'data-testid': 'menu-option-label' }, text: '/compact' }));
    inner.addEventListener('click', () => {
      menuEl?.remove();
      menuEl = null;
      const st = stateForEd(targetEd);
      if (!st) return;
      st.ed.textContent = '';
      const p = makeEl('p');
      p.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
      p.appendChild(makeEl('span', { text: ' ' }));
      st.ed.appendChild(p);
      st.lexParas = [{
        type: 'paragraph',
        children: [
          { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
          { type: 'text', text: ' ' },
        ],
      }];
    });
    opt.appendChild(inner);
    menuEl.appendChild(opt);
    body.appendChild(menuEl);
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => makeEl('span', { text: t }),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    execCommand: (cmd, _ui, val) => {
      const st = stateForEd(activeEd);
      if (!st) return false;
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') { st.ed.textContent = ''; st.lexParas = []; return true; }
      if (cmd === 'insertText') {
        const applyInsert = () => {
          if (val === '/compact') {
            st.ed.textContent = '/compact';
            st.lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: '/compact' }] }];
            const id = setTimeout(() => mountMenuFor(st.ed), 20);
            timers.add(id);
            return;
          }
          const firstMention = st.lexParas[0]?.children?.find((n) => n.type === 'contextScopeItemMention');
          if (firstMention) {
            const lines = String(val).split('\n');
            const p0 = st.ed.querySelector('p') || st.ed;
            p0.appendChild(makeEl('span', { text: lines[0] }));
            st.lexParas = [{ type: 'paragraph', children: [firstMention, { type: 'text', text: ` ${lines[0]}` }] }];
            for (let i = 1; i < lines.length; i += 1) {
              st.ed.appendChild(makeEl('p', { text: lines[i] }));
              st.lexParas.push({ type: 'paragraph', children: [{ type: 'text', text: lines[i] }] });
            }
            return;
          }
          st.ed.textContent = val;
          st.lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: val }] }];
        };
        if (useMicrotaskFlush) Promise.resolve().then(applyInsert);
        else applyInsert();
        return true;
      }
      return false;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ display: 'inline-flex', visibility: 'visible', opacity: '1', paddingRight: '8px', getPropertyValue: () => '' }),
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl, RegExp,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        compactEnhance: true,
        compactPreset: 'ai',
        mascotEnabled: false,
      }),
      sandbox
    );

    const cardA = convoA.resp.querySelector('.ag-cs-compact-plan-card');
    assert.ok(cardA, 'Conversation A must mount plan card');
    const fillBtnA = cardA.querySelector('.ag-cs-compact-plan-btn.is-secondary');
    const runBtnA = cardA.querySelector('.ag-cs-compact-plan-btn.is-primary');
    const statusA = cardA.querySelector('.ag-cs-compact-plan-status');
    const taA = cardA.querySelector('.ag-cs-compact-plan-input');

    // 1. P1-01: Cross-conversation isolation — removing A's composer must NEVER fall back to B's composer
    convoA.box.remove();
    runBtnA.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoB.sendClicks, 0, 'Card A must NEVER send into conversation B');
    assert.equal(convoB.ed.textContent, '', 'Card A must NEVER fill conversation B composer');
    assert.equal(runBtnA.disabled, false, 'Buttons must remain unlocked after no_editor');
    assert.equal(fillBtnA.disabled, false);
    assert.ok(statusA.textContent.includes('未找到'), 'no_editor must show accurate missing-composer status');
    assert.ok(!statusA.textContent.includes('按 Enter'), 'no_editor must not claim /compact was filled');

    // Re-attach A's composer
    convoA.view.appendChild(convoA.box);

    // 2. P2-01: Real multi-paragraph Lexical (2 paragraphs + linebreak) fill-then-submit & microtask flush
    fillBtnA.click();
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(convoA.sendClicks, 0);
    assert.equal(convoA.lexParas.length, 2, 'Two Lexical paragraphs must exist after Fill Only');
    // Also test a Lexical paragraph containing an explicit linebreak node + <br> in DOM
    convoA.ed.textContent = '';
    const pBr = makeEl('p');
    pBr.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
    pBr.appendChild(makeEl('span', { text: ' first line keep architecture context and open todos' }));
    pBr.appendChild(makeEl('br'));
    pBr.appendChild(makeEl('span', { text: 'second paragraph with linebreak verification details' }));
    convoA.ed.appendChild(pBr);
    convoA.lexParas = [{
      type: 'paragraph',
      children: [
        { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
        { type: 'text', text: ' first line keep architecture context and open todos' },
        { type: 'linebreak' },
        { type: 'text', text: 'second paragraph with linebreak verification details' },
      ],
    }];
    runBtnA.click();
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(convoA.sendClicks, 1, 'Multi-line linebreak Lexical plan must match and submit');

    // 3. P1-02: Appending EXTRA DRAFT during auto-submit retry window cancels auto-submit and preserves draft
    convoA.ed.textContent = '';
    const pDraft = makeEl('p');
    pDraft.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
    pDraft.appendChild(makeEl('span', { text: ' first line keep architecture context and open todos' }));
    convoA.ed.appendChild(pDraft);
    const pDraft2 = makeEl('p', { text: 'second paragraph with linebreak verification details' });
    convoA.ed.appendChild(pDraft2);
    convoA.lexParas = [
      {
        type: 'paragraph',
        children: [
          { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
          { type: 'text', text: ' first line keep architecture context and open todos' },
        ],
      },
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'second paragraph with linebreak verification details' }],
      },
    ];
    runBtnA.click();
    // User appends extra text before the 70ms submit timer fires (first 18 chars still match!)
    await new Promise((r) => setTimeout(r, 20));
    pDraft2.appendChild(makeEl('span', { text: ' EXTRA DRAFT' }));
    convoA.lexParas[1].children.push({ type: 'text', text: ' EXTRA DRAFT' });
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(convoA.sendClicks, 1, 'Must cancel auto-submit when user appends draft text during retry window');
    assert.ok(convoA.ed.textContent.includes('EXTRA DRAFT'), 'Must preserve user draft');
    assert.equal(runBtnA.disabled, false);
    assert.ok(statusA.textContent.includes('已变动') || statusA.textContent.includes('取消自动发送'), 'Must report draft_changed accurately');

    // 4. P1-02: Active IME composing cancels auto-submit
    convoA.ed.textContent = '';
    const pIme = makeEl('p');
    pIme.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
    pIme.appendChild(makeEl('span', { text: ' first line keep architecture context and open todos' }));
    convoA.ed.appendChild(pIme);
    convoA.ed.appendChild(makeEl('p', { text: 'second paragraph with linebreak verification details' }));
    convoA.lexParas = [
      {
        type: 'paragraph',
        children: [
          { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
          { type: 'text', text: ' first line keep architecture context and open todos' },
        ],
      },
      { type: 'paragraph', children: [{ type: 'text', text: 'second paragraph with linebreak verification details' }] },
    ];
    runBtnA.click();
    await new Promise((r) => setTimeout(r, 20));
    convoA.composing = true;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoA.sendClicks, 1, 'Must not auto-submit during active IME composition');
    convoA.composing = false;

    // 5. P2-02 & P2-03: Detached editor during async menu wait unlocks buttons and shows detached status (NOT Filled/Enter)
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    allowMenuMount = false;
    runBtnA.click();
    assert.equal(runBtnA.disabled, true);
    await new Promise((r) => setTimeout(r, 20));
    convoA.ed.remove();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(runBtnA.disabled, false, 'Detached editor must unlock primary button');
    assert.equal(fillBtnA.disabled, false, 'Detached editor must unlock secondary button');
    assert.ok(!statusA.textContent.includes('按 Enter'), 'Detached editor must not show Filled/Enter fallback');
    assert.ok(statusA.textContent.includes('刷新') || statusA.textContent.includes('切换') || statusA.textContent.includes('重试'));

    // Re-attach editor & test menu_timeout accurate status
    convoA.card.firstElementChild.appendChild(convoA.ed);
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    runBtnA.click();
    await waitForCompactUi(() => !runBtnA.disabled);
    assert.equal(runBtnA.disabled, false, 'menu_timeout must unlock buttons');
    assert.ok(statusA.textContent.includes('命令菜单'), 'menu_timeout must display accurate menu failure message');
    assert.ok(!statusA.textContent.includes('已填入 /compact，请手动按 Enter 发送'));

    // 6. P2-03: Genuine send_fallback (verified chip + full prompt, send button disabled) shows Filled/Enter message
    allowMenuMount = true;
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    convoA.sendBtn.disabled = true;
    runBtnA.click();
    await waitForCompactUi(() => !runBtnA.disabled);
    assert.equal(convoA.sendClicks, 1);
    assert.equal(runBtnA.disabled, false);
    assert.equal(statusA.textContent, '已填入 /compact，请手动按 Enter 发送');
    convoA.sendBtn.disabled = false;

    // 7. P1-03: Toggling compactEnhance=false mid-flight cancels pending timers and prevents clicking Send
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    runBtnA.click();
    await new Promise((r) => setTimeout(r, 15));
    sandbox.window.__agClaudeStudio.refreshConfig({ compactEnhance: false });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(convoA.sendClicks, 1, 'Disabling compactEnhance mid-flight must cancel timers and never click Send');
    assert.equal(convoA.resp.querySelector('.ag-cs-compact-plan-card'), null);

    // Re-enable compactEnhance, edit textarea, trigger directly on already-filled plan, then disable during send retry window
    sandbox.window.__agClaudeStudio.refreshConfig({ compactEnhance: true });
    const cardA2 = convoA.resp.querySelector('.ag-cs-compact-plan-card');
    assert.ok(cardA2);
    const runBtnA2 = cardA2.querySelector('.ag-cs-compact-plan-btn.is-primary');
    convoA.ed.textContent = '';
    const pRe = makeEl('p');
    pRe.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
    pRe.appendChild(makeEl('span', { text: ' first line keep architecture context and open todos' }));
    convoA.ed.appendChild(pRe);
    convoA.ed.appendChild(makeEl('p', { text: 'second paragraph with linebreak verification details' }));
    convoA.lexParas = [
      {
        type: 'paragraph',
        children: [
          { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
          { type: 'text', text: ' first line keep architecture context and open todos' },
        ],
      },
      { type: 'paragraph', children: [{ type: 'text', text: 'second paragraph with linebreak verification details' }] },
    ];
    runBtnA2.click();
    // Immediately disable during the 70ms send-retry window
    sandbox.window.__agClaudeStudio.refreshConfig({ compactEnhance: false });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(convoA.sendClicks, 1, 'Disabling compactEnhance during send-retry window must cancel Send');

    // Plain HUD fillCompactCommand (no customPrompt/autoSubmit) must STILL convert /compact slash token even when compactEnhance is false
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    const hudFillOk = sandbox.window.__agClaudeStudio.fillCompactCommand(convoA.card);
    assert.equal(hudFillOk, true, 'plain HUD /compact trigger remains available when compactEnhance is false');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoA.ed.querySelectorAll('[data-lexical-decorator="true"]').length, 1, 'plain HUD /compact must still convert native slash menu item when compactEnhance is false');

    // 8. P1-2: Cross-conversation plain-text draft protection — filling plan in convo A must NEVER allow clobbering
    // an identical plain-text draft (without /compact chip) in convo B, nor in convo A after chip removal.
    sandbox.window.__agClaudeStudio.refreshConfig({ compactEnhance: true, compactPreset: 'ai' });
    const cardA3 = convoA.resp.querySelector('.ag-cs-compact-plan-card');
    const cardB3 = convoB.resp.querySelector('.ag-cs-compact-plan-card');
    assert.ok(cardA3 && cardB3, 'Both conversations must mount compact plan cards');
    const fillBtnA3 = cardA3.querySelector('.ag-cs-compact-plan-btn.is-secondary');
    const runBtnA3 = cardA3.querySelector('.ag-cs-compact-plan-btn.is-primary');
    const statusA3 = cardA3.querySelector('.ag-cs-compact-plan-status');
    const taA3 = cardA3.querySelector('.ag-cs-compact-plan-input');
    const runBtnB3 = cardB3.querySelector('.ag-cs-compact-plan-btn.is-primary');
    const statusB3 = cardB3.querySelector('.ag-cs-compact-plan-status');
    const sharedPlanText = 'preserve architecture baseline and pending regression tests only';
    taA3.value = sharedPlanText;
    taA3.dispatchEvent({ type: 'input' });
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    allowMenuMount = true;
    fillBtnA3.click();
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(convoA.sendClicks, 1, 'Fill Only in convo A must not auto-send');

    // Put the exact same plain-text string (NO /compact chip) as an unsent draft in convo B
    convoB.ed.textContent = sharedPlanText;
    convoB.lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: sharedPlanText }] }];
    const sendBClicksBefore = convoB.sendClicks;
    runBtnB3.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoB.sendClicks, sendBClicksBefore, 'Convo B must NOT auto-send over plain-text draft matching convo A filled plan');
    assert.equal(convoB.ed.textContent, sharedPlanText, 'Convo B plain-text draft must remain untouched');
    assert.ok(statusB3.textContent.includes('草稿'), 'Convo B must trigger draft protection status');

    // Even inside convo A, removing the /compact chip so only plain text remains must protect the plain-text draft
    convoA.ed.textContent = sharedPlanText;
    convoA.lexParas = [{ type: 'paragraph', children: [{ type: 'text', text: sharedPlanText }] }];
    runBtnA3.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoA.sendClicks, 1, 'Convo A must NOT overwrite plain-text draft lacking /compact chip');
    assert.equal(convoA.ed.textContent, sharedPlanText);
    assert.ok(statusA3.textContent.includes('草稿'));

    // Failed fill (menu_timeout) must NOT record the plan as filled on the editor
    const failedPlanText = 'menu timeout plan should never be recorded as filled';
    taA3.value = failedPlanText;
    taA3.dispatchEvent({ type: 'input' });
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    allowMenuMount = false;
    fillBtnA3.click();
    await waitForCompactUi(() => !fillBtnA3.disabled);
    assert.equal(fillBtnA3.disabled, false);
    assert.ok(statusA3.textContent.includes('命令菜单'), 'menu_timeout status expected');
    allowMenuMount = true;
    // User manually types /compact + failedPlanText; switching to another plan must NOT treat it as plugin-filled
    convoA.ed.textContent = '';
    const manualP = makeEl('p');
    manualP.appendChild(makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: 'compact' }));
    manualP.appendChild(makeEl('span', { text: ` ${failedPlanText}` }));
    convoA.ed.appendChild(manualP);
    convoA.lexParas = [{
      type: 'paragraph',
      children: [
        { type: 'contextScopeItemMention', trigger: '@', value: '/compact', recipe: '{"uri":"file:///compact"}' },
        { type: 'text', text: ` ${failedPlanText}` },
      ],
    }];
    taA3.value = 'another different compaction directive for convo a';
    taA3.dispatchEvent({ type: 'input' });
    runBtnA3.click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(convoA.sendClicks, 1, 'Failed fill must not whitelist manual /compact text for overwriting');
    assert.ok(statusA3.textContent.includes('草稿'), 'Must protect manually typed /compact text after failed fill');

    // 9. Neon P2-4: Synchronous throw inside fillCompactCommand after op creation must settle op, unlock buttons, and leave no stale op
    convoA.ed.textContent = '';
    convoA.lexParas = [];
    const origFocus = convoA.ed.focus;
    let shouldThrowFocus = true;
    convoA.ed.focus = () => {
      if (shouldThrowFocus) throw new Error('simulated sync focus error');
      return origFocus.call(convoA.ed);
    };
    runBtnA3.click();
    convoA.ed.focus = origFocus;
    shouldThrowFocus = false;
    assert.equal(runBtnA3.disabled, false, 'Synchronous throw in fillCompactCommand must settle op and unlock primary button');
    assert.equal(fillBtnA3.disabled, false, 'Synchronous throw in fillCompactCommand must settle op and unlock secondary button');
    assert.ok(statusA3.textContent.length > 0, 'Synchronous throw must report error status on card');
    // Subsequent valid fill succeeds cleanly (proving op was settled and cleaned from activeCompactOpByEditor)
    fillBtnA3.click();
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(fillBtnA3.disabled, false);
    assert.ok(convoA.ed.textContent.includes('another different compaction directive'), 'Subsequent fill after error recovery must succeed');

    void taA;
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
