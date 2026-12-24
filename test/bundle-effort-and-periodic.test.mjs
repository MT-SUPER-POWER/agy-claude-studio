import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { buildChildrenFromHtml } from './helpers/mock-dom.mjs';

test('effort popover uses clientWidth (immune to pop-in scale), preserves Extra label, and mounts ChatGPT status only on interaction', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const matchesSimple = (n, s) => {
      let rest = s.trim();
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
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      _listeners: listeners,
      clientWidth: opts.clientWidth ?? (classes.has('ag-cs-effort-track') ? 230 : 264),
      offsetWidth: opts.offsetWidth ?? (classes.has('ag-cs-effort-track') ? 230 : 264),
      clientHeight: opts.clientHeight ?? 30,
      offsetHeight: opts.offsetHeight ?? 30,
      _knobTransitionLog: [],
      style: {
        _props: {},
        transition: '',
        backgroundImage: '',
        setProperty(k, v) {
          this._props[k] = String(v);
          if (k === '--ag-cs-knob-x') node._knobTransitionLog.push({ val: String(v), transition: this.transition });
        },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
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
      get innerHTML() { return this._html || ''; },
      set innerHTML(v) { this._html = String(v); buildChildrenFromHtml(this, this._html, makeNode); },
      get childElementCount() { return children.length; },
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
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); if (k === 'class') this.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, force) { const on = force === undefined ? !attrs.has(k) : Boolean(force); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      dispatch(ev, payload = {}) {
        const list = listeners.get(ev) || [];
        for (const fn of list) fn({ stopPropagation() {}, preventDefault() {}, ...payload });
      },
      getContext() { return null; },
      getBoundingClientRect() {
        // Simulate 0.98 pop-in scale transform distorting boundingClientRect while clientWidth remains unscaled (230)
        if (classes.has('ag-cs-effort-track')) return { left: 16, top: 20, right: 241.4, bottom: 50, width: 225.4, height: 30 };
        return { left: 100, top: 500, right: 240, bottom: 524, width: 140, height: 24 };
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel.split(',').some((p) => matchesSimple(cur, p.trim()))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (parts.some((p) => matchesSimple(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-light' });
  html.appendChild(head);
  html.appendChild(body);

  const card = makeNode('div', { className: 'surface-composer-card' });
  const modelNameSpan = makeNode('span', { text: 'Gemini 4 Hydrogen Extra' });
  const effortSpan = makeNode('span', { text: ' Extra' });
  const modelBtn = makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  modelBtn.appendChild(modelNameSpan);
  modelBtn.appendChild(effortSpan);
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: { label: 'Gemini 4 Hydrogen (XHigh)' },
      modelOptions: [
        { label: 'Gemini 3.8 Flash (Low)' },
        { label: 'Gemini 3.8 Flash (Medium)' },
        { label: 'Gemini 3.8 Flash (High)' },
        { label: 'Gemini 4 Hydrogen (Low)' },
        { label: 'Gemini 4 Hydrogen (Medium)' },
        { label: 'Gemini 4 Hydrogen (High)' },
        { label: 'Gemini 4 Hydrogen (XHigh)' },
      ],
      setSelectedModel() {},
    },
    return: null,
  };
  card.appendChild(modelBtn);
  const inputBox = makeNode('div', { attrs: { 'data-testid': 'agent-input-box' } });
  inputBox.appendChild(card);
  body.appendChild(inputBox);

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

  const winListeners = new Map();
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: '/workspace' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    addEventListener(ev, fn) { if (!winListeners.has(ev)) winListeners.set(ev, new Set()); winListeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { winListeners.get(ev)?.delete(fn); },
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
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, effortSliderStyle: 'claude' }), sandbox);
    assert.equal(winListeners.get('resize')?.size || 0, 1);

    // 1. Open Claude slider on Light theme + Extra badge + scaled getBoundingClientRect()
    sandbox.window.__agClaudeStudio.openEffortPopover(effortSpan, modelBtn);
    const pop = body.querySelector('.ag-cs-effort-popover');
    assert.ok(pop);
    assert.equal(pop.getAttribute('data-effort-theme'), 'light');
    assert.equal(pop.querySelector('.ag-cs-effort-value')?.textContent.trim(), 'Extra');

    const knob = pop.querySelector('.ag-cs-effort-knob');
    assert.ok(knob);
    // track.clientWidth === 230 => span = 214 => at apex (prog = 1) must be 214.00px (NOT scaled 209.40px)
    assert.equal(knob.style.getPropertyValue('--ag-cs-knob-x'), '214.00px');
    // Initial mount sets --ag-cs-knob-x synchronously with transition === 'none' so knob does not sweep from 0px
    assert.ok(knob._knobTransitionLog.length >= 1);
    assert.equal(knob._knobTransitionLog[0].val, '214.00px');
    assert.equal(knob._knobTransitionLog[0].transition, 'none');
    assert.equal(knob.style.transition, '');

    // If track.clientWidth === 0 (hidden/detached), positionKnob falls back cleanly to left: calc(...)
    const track = pop.querySelector('.ag-cs-effort-track');
    track.clientWidth = 0;
    pop._syncEffortKnob();
    assert.equal(knob.style.left, 'calc(1.0000 * (100% - 16px))');

    // 2. Switch to ChatGPT (Codex) mode: preserves "Extra" in value label, mounts 22 stars + nebula, responds to ArrowLeft/End
    doc.hidden = true;
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, effortSliderStyle: 'chatgpt', hudTopBar: true });
    await new Promise((r) => setTimeout(r, 80));
    doc.hidden = false;

    const codexTrack = pop.querySelector('.ag-cs-codex-track');
    assert.ok(codexTrack, 'Expected Codex track element');
    assert.equal(pop.querySelectorAll('.ag-cs-codex-star').length, 22);
    assert.equal(pop.querySelector('.ag-cs-codex-value')?.textContent.trim(), 'Extra');
    assert.equal(pop.getAttribute('data-energy'), '1');
    codexTrack.dispatch('keydown', { key: 'Home' });
    assert.equal(pop.querySelector('.ag-cs-codex-value')?.textContent.trim(), 'Low');
    codexTrack.dispatch('keydown', { key: 'End' });
    assert.equal(pop.querySelector('.ag-cs-codex-value')?.textContent.trim(), 'Extra');

    // 3. Clicking XHigh from High when host dynamically sets badge to " Extra" updates open popover to "Extra"
    doc.hidden = true;
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, effortSliderStyle: 'claude' });
    await new Promise((r) => setTimeout(r, 80));
    doc.hidden = false;
    modelBtn.__reactFiber$test.memoizedProps.selectedModel = { label: 'Gemini 4 Hydrogen (High)' };
    modelBtn.__reactFiber$test.memoizedProps.setSelectedModel = (opt) => {
      modelBtn.__reactFiber$test.memoizedProps.selectedModel = opt;
      effortSpan.textContent = /\bXHigh\b/i.test(opt.label) ? ' Extra' : ' High';
    };
    effortSpan.textContent = ' High';
    effortSpan.setAttribute('data-ag-cs-effort', 'xhigh'); // intentionally stale attr must not shadow live ' High' text
    sandbox.window.__agClaudeStudio.openEffortPopover(effortSpan, modelBtn); // closes previous
    assert.equal(pop.parentElement, null);
    sandbox.window.__agClaudeStudio.openEffortPopover(effortSpan, modelBtn); // opens on High
    const activePop = body.querySelector('.ag-cs-effort-popover');
    assert.ok(activePop);
    assert.equal(activePop.querySelector('.ag-cs-effort-value')?.textContent.trim(), 'High');
    const xhighTick = activePop.querySelector('.ag-cs-effort-tick[data-effort-id="xhigh"]');
    assert.ok(xhighTick);
    xhighTick.dispatch('click', { detail: 1 });
    assert.equal(effortSpan.getAttribute('data-ag-cs-effort'), 'extra');
    assert.equal(activePop.querySelector('.ag-cs-effort-value')?.textContent.trim(), 'Extra');
    assert.equal(activePop.querySelector('.ag-cs-effort-track')?.getAttribute('aria-valuetext'), 'Extra');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(winListeners.get('resize')?.size || 0, 0);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('periodic selector sparkle trigger mounts left of model selector, switches models via Fiber, and cleans up on remove', () => {
  const timers = new Set();
  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const node = {
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      value: '',
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(html) { children.length = 0; this._html = html; },
      get innerHTML() { return this._html || ''; },
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get lastElementChild() { return children[children.length - 1] || null; },
      clientWidth: 900,
      clientHeight: 700,
      appendChild(ch) {
        ch.parentElement = this;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        ch.parentElement = this;
        ch.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        ch.parentNode = null;
        return ch;
      },
      remove() {
        if (this.parentElement) this.parentElement.removeChild(this);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, force) {
        const on = force === undefined ? !attrs.has(k) : Boolean(force);
        if (on) attrs.set(k, ''); else attrs.delete(k);
        return on;
      },
      addEventListener(ev, cb) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(cb);
      },
      removeEventListener() {},
      dispatch(ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...payload });
      },
      getContext() { return null; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 480, bottom: 300, width: 480, height: 300 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matches(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  }
  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else return false;
    }
    return true;
  }
  function matches(node, selector) {
    return selector.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editor = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const modelText = makeEl('span', { text: 'Gemini 4 Hydrogen (High)' });
  modelBtn.appendChild(modelText);

  const selectedCalls = [];
  const options = [
    { label: 'Gemini 4 Hydrogen (High)', value: 1525, disabled: false, modelId: 'gemini-4-hydrogen-high' },
    { label: 'Gemini 4 Neon (Low)', value: 1531, disabled: false, modelId: 'gemini-4-neon-low' },
    { label: 'Gemini 4 Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini 4 Argon (High)', value: 1417, disabled: false, modelId: 'gemini-4-argon-high' },
    { label: 'Claude Opus 5.5 (High)', value: 1402, disabled: false, modelId: 'claude-opus-5-5-high' },
  ];
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: options[0],
      modelOptions: options,
      modelSorts: [
        {
          name: 'Recommended',
          groups: [
            {
              groupName: '',
              options: [
                ...options,
                {
                  label: 'Gemini 4 Carbon (High)',
                  value: 1427,
                  disabled: true,
                  tagTitle: 'AI Ultra',
                  tagDescription: 'Available on AI Ultra',
                  modelId: 'gemini-4-carbon-high',
                },
              ],
            },
          ],
        },
      ],
      setSelectedModel(opt) { selectedCalls.push(opt); },
    },
    return: null,
  };

  footer.appendChild(modelBtn);
  card.appendChild(editor);
  card.appendChild(footer);
  inputBox.appendChild(card);
  body.appendChild(inputBox);

  const doc = {
    documentElement: html,
    head,
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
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
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');

    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null, 'no duplicate sparkle trigger mounted alongside native model icon');

    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true);
    const drawer = body.querySelector('.ag-cs-ps-drawer');
    assert.ok(drawer, 'Periodic Table drawer opened');

    const carbonTile = drawer.querySelector('[data-ps-symbol="C"]');
    assert.ok(carbonTile, '6 C tile present');
    carbonTile.dispatch('click');
    const lockedBadge = drawer.querySelector('.ag-cs-ps-badge.is-locked');
    assert.ok(lockedBadge, 'subscription-locked badge rendered for Carbon');
    assert.ok(lockedBadge.textContent.includes('当前订阅暂不可用'));
    assert.ok(lockedBadge.textContent.includes('AI Ultra'), 'v2.37.0 plan-locked tagTitle from modelSorts surfaced in preview badge');

    // Switch to All list tab: v2.37.0 plan-locked Carbon appears under locked section and is strictly non-selectable
    const allTab = drawer.querySelector('[data-ps-tab="all"]');
    assert.ok(allTab, 'All models tab present');
    allTab.dispatch('click');
    const lockedCard = drawer.querySelector('[data-ps-locked="1"]');
    assert.ok(lockedCard, 'Plan-locked model rendered with data-ps-locked="1" in list view');
    assert.equal(lockedCard.getAttribute('aria-disabled'), 'true');
    lockedCard.dispatch('click');
    assert.equal(selectedCalls.length, 0, 'Clicking a plan-locked model card must never call setSelectedModel');
    const periodicTab = drawer.querySelector('[data-ps-tab="periodic"]');
    if (periodicTab) periodicTab.dispatch('click');

    const syncBtn = drawer.querySelector('.ag-cs-ps-sync-btn');
    assert.ok(syncBtn, 'AI Studio sync button present in header');
    syncBtn.dispatch('click');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);
    assert.ok(editor.textContent.includes('aistudio.google.com'), 'composer populated with AI Studio sync prompt');

    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true);
    const drawer2 = body.querySelector('.ag-cs-ps-drawer');
    const neonTile = drawer2.querySelector('[data-ps-symbol="Ne"]');
    assert.ok(neonTile, '10 Ne tile present');
    // First click on multi-effort element pins it and keeps drawer open for effort selection
    neonTile.dispatch('click');
    assert.equal(selectedCalls.length, 0, 'First click on multi-effort tile must not prematurely close drawer');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'Drawer stays open to pick effort tier');
    assert.equal(neonTile.classList.contains('is-pinned'), true, 'Clicked element tile is visually pinned');
    const effortBtns = drawer2.querySelectorAll('.ag-cs-ps-effort-btn');
    assert.ok(effortBtns.length >= 2, 'Effort buttons rendered in preview bar for pinned element');
    // Moving across a dormant tile while pinned must not wipe out the pinned element effort buttons
    const dormantTile = drawer2.querySelector('.ag-cs-ps-tile.is-dormant');
    if (dormantTile) dormantTile.dispatch('mouseenter');
    assert.ok(drawer2.querySelectorAll('.ag-cs-ps-effort-btn').length >= 2, 'Dormant hover preserves pinned effort buttons');
    const highBtn = effortBtns.find((b) => /high/i.test(b.textContent)) || effortBtns[effortBtns.length - 1];
    highBtn.dispatch('click');
    assert.equal(selectedCalls.length, 1);
    assert.equal(selectedCalls[0].modelId, 'gemini-4-neon-high');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // Clicking an already-pinned element a second time commits preferred variant directly
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer3 = body.querySelector('.ag-cs-ps-drawer');
    const neonTile2 = drawer3.querySelector('[data-ps-symbol="Ne"]');
    neonTile2.dispatch('click');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true);
    neonTile2.dispatch('click');
    assert.equal(selectedCalls.length, 2);
    assert.equal(selectedCalls[1].modelId, 'gemini-4-neon-high');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // P1 regression: mid-session model lock/removal must not resurrect stale card on tab switch/search or commit stale option
    const findSelectableFamilyCard = (rootEl, familyId) =>
      rootEl.querySelectorAll(`[data-ps-family="${familyId}"]`).find((el) => el.getAttribute('data-ps-locked') !== '1') || null;
    const findLockedFamilyCard = (rootEl, familyId) =>
      rootEl.querySelectorAll(`[data-ps-family="${familyId}"]`).find((el) => el.getAttribute('data-ps-locked') === '1') || null;

    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer4 = body.querySelector('.ag-cs-ps-drawer');
    const allTab4 = drawer4.querySelector('[data-ps-tab="all"]');
    allTab4.dispatch('click');
    const staleOpusCard = findSelectableFamilyCard(drawer4, 'claude-opus-5-5');
    assert.ok(staleOpusCard, 'Claude Opus 5.5 starts selectable before host locks it');

    // Host updates Fiber props mid-session: removes Claude Opus 5.5 from modelOptions & marks it locked in modelSorts,
    // and replaces Gemini 4 Argon with a fresh live object instance.
    const liveArgonFresh = { label: 'Gemini 4 Argon (High)', value: 1417, disabled: false, modelId: 'gemini-4-argon-high', _liveMarker: 'fresh' };
    const updatedEnabled = [options[0], options[1], options[2], liveArgonFresh];
    const newlyLockedOpus = {
      label: 'Claude Opus 5.5 (High)',
      value: 1402,
      disabled: true,
      tagTitle: 'AI Ultra',
      tagDescription: 'Available on AI Ultra',
      modelId: 'claude-opus-5-5-high',
    };
    modelBtn.__reactFiber$test.memoizedProps = {
      ...modelBtn.__reactFiber$test.memoizedProps,
      modelOptions: updatedEnabled,
      modelSorts: [
        {
          name: 'Recommended',
          groups: [{ groupName: '', options: [...updatedEnabled, newlyLockedOpus] }],
        },
      ],
    };

    // Clicking the already-rendered stale Opus card must refuse to commit and refresh drawer content immediately
    staleOpusCard.dispatch('click');
    assert.equal(selectedCalls.length, 2, 'Clicking stale option after mid-session lock must not call setSelectedModel');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'Drawer stays open after rejecting stale option');
    assert.ok(
      findLockedFamilyCard(drawer4, 'claude-opus-5-5'),
      'Drawer refreshed to show Claude Opus 5.5 as plan-locked'
    );

    // Switching tabs & typing search must read live Fiber props and never resurrect stale selectable Opus card
    const claudeTab4 = drawer4.querySelector('[data-ps-tab="claude"]');
    if (claudeTab4) claudeTab4.dispatch('click');
    assert.equal(
      findSelectableFamilyCard(drawer4, 'claude-opus-5-5'),
      null,
      'Tab switch must never resurrect stale selectable Claude Opus 5.5 card'
    );
    const searchInput4 = drawer4.querySelector('.ag-cs-ps-search');
    assert.ok(searchInput4, 'Search input present');
    searchInput4.value = 'opus';
    searchInput4.dispatch('input');
    assert.equal(
      findSelectableFamilyCard(drawer4, 'claude-opus-5-5'),
      null,
      'Search input must never resurrect stale selectable Claude Opus 5.5 card'
    );
    assert.ok(
      findLockedFamilyCard(drawer4, 'claude-opus-5-5'),
      'Search shows live locked Claude Opus 5.5 card'
    );

    // Selecting live Argon passes the fresh live option object instance to setSelectedModel
    allTab4.dispatch('click');
    searchInput4.value = 'argon';
    searchInput4.dispatch('input');
    const argonCard = findSelectableFamilyCard(drawer4, 'gemini-4-argon');
    assert.ok(argonCard, 'Live Gemini 4 Argon card rendered');
    argonCard.dispatch('click');
    assert.equal(selectedCalls.length, 3);
    assert.equal(selectedCalls[2], liveArgonFresh, 'commitPeriodicModelOption must pass live option object to setSelectedModel');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(body.querySelector('.ag-cs-periodic-trigger'), null);
    assert.equal(body.querySelector('.ag-cs-ps-drawer'), null);
    assert.equal(sandbox.__agCsPeriodicCore, undefined);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('model selector partitions name from effort pill without duplicate sparkle, suppresses native menu when periodicSelector is on, supports bypass, and cleans up', () => {
  const css = cdp.readCss();
  assert.ok(css.includes('[data-testid="model-selector-trigger"]::before'), 'style.css uses ::before background split for model name');
  assert.ok(css.includes('--ag-cs-effort-cut'), 'style.css clips ::before via --ag-cs-effort-cut');
  assert.equal(css.includes('.ag-cs-periodic-trigger'), false, 'style.css omits retired .ag-cs-periodic-trigger rules');
  assert.ok(
    !/:has\([^)]*:has\(/.test(css),
    'style.css must never nest :has() inside :has() (invalid in CSS Selectors Level 4)'
  );
  assert.ok(
    css.includes('[data-testid="model-selector-trigger"]:not(:disabled):not([aria-disabled="true"]):hover:not(:has([data-ag-cs-effort]:hover))::before'),
    'style.css excludes effort hover from highlighting model name ::before'
  );

  const timers = new Set();
  const docCaptureListeners = new Map();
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
      const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
      if (idMatch && n.getAttribute('id') !== idMatch[1]) return false;
      rest = rest.replace(/#[A-Za-z0-9_-]+/g, '');
      const clsMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)];
      for (const m of clsMatches) if (!n.classes.has(m[1])) return false;
      rest = rest.replace(/\.[A-Za-z0-9_-]+/g, '');
      if (rest && n.tagName !== rest.toUpperCase()) return false;
      return true;
    };
    const matchesSel = (n, sel) => {
      const parts = sel.trim().split(/\s+/);
      let cur = n;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (i === parts.length - 1) {
          if (!matchesSimple(cur, parts[i])) return false;
        } else {
          cur = cur.parentElement;
          while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
          if (!cur) return false;
        }
      }
      return true;
    };
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentElement: null,
      children,
      classes,
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); },
        removeProperty(k) { this._props.delete(k); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
      get isConnected() { let p = this; while (p) { if (p === html) return true; p = p.parentElement; } return false; },
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
      },
      get textContent() {
        return children.length ? children.map((c) => c.textContent).join('') : (el._text || '');
      },
      set textContent(v) { children.length = 0; el._text = String(v ?? ''); },
      _text: opts.text || '',
      set innerHTML(v) { children.length = 0; el._html = String(v || ''); },
      get innerHTML() { return el._html || ''; },
      appendChild(c) { if (c.parentElement) c.parentElement.removeChild(c); children.push(c); c.parentElement = el; return c; },
      insertBefore(c, ref) {
        if (c.parentElement) c.parentElement.removeChild(c);
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c); else children.push(c);
        c.parentElement = el;
        return c;
      },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentElement; } return false; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      closest(s) {
        const list = s.split(',').map((x) => x.trim());
        let c = el;
        while (c) {
          if (list.some((x) => matchesSel(c, x))) return c;
          c = c.parentElement;
        }
        return null;
      },
      querySelectorAll(s) {
        const list = s.split(',').map((x) => x.trim());
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (list.some((x) => matchesSel(c, x))) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(s) { return el.querySelectorAll(s)[0] || null; },
      getBoundingClientRect: () => opts.rect || { left: 20, top: 200, width: 120, height: 26, right: 140, bottom: 226 },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { const arr = listeners.get(type) || []; const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1); },
      dispatchEvent(ev) {
        ev.target = ev.target || el;
        ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
        ev.stopPropagation = ev.stopPropagation || (() => { ev._stopped = true; });
        ev.stopImmediatePropagation = ev.stopImmediatePropagation || (() => { ev._stopped = true; ev._immStopped = true; });
        for (const fn of [...(docCaptureListeners.get(ev.type) || [])]) {
          fn(ev);
          if (ev._immStopped) break;
        }
        if (ev._stopped) return !ev.defaultPrevented;
        let cur = el;
        while (cur && !ev._stopped) {
          for (const fn of [...(cur._listeners?.get(ev.type) || [])]) {
            fn(ev);
            if (ev._immStopped) break;
          }
          cur = cur.parentElement;
        }
        return !ev.defaultPrevented;
      },
      _listeners: listeners,
    };
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  html.appendChild(head);
  html.appendChild(body);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', {
    attrs: { 'data-testid': 'model-selector-trigger' },
    rect: { left: 40, top: 200, width: 140, height: 26, right: 180, bottom: 226 },
  });
  const labelWrap = makeEl('span', { className: 'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap', text: 'Gemini 4 Neon' });
  const effortSpan = makeEl('span', {
    className: 'opacity-70',
    text: ' High',
    rect: { left: 146, top: 204, width: 32, height: 18, right: 178, bottom: 222 },
  });
  labelWrap.appendChild(effortSpan);
  modelBtn.appendChild(labelWrap);

  const options = [
    { label: 'Gemini 4 Neon (Low)', value: 1531, disabled: false, modelId: 'gemini-4-neon-low' },
    { label: 'Gemini 4 Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini 3.8 Flash', value: 1500, disabled: false, modelId: 'gemini-3-8-flash' },
  ];
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: options[1],
      modelOptions: options,
      setSelectedModel() {},
    },
    return: null,
  };

  let nativeMenuOpens = 0;
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    modelBtn.addEventListener(type, () => { nativeMenuOpens += 1; });
  }

  footer.appendChild(modelBtn);
  card.appendChild(footer);
  inputBox.appendChild(card);
  body.appendChild(inputBox);

  const doc = {
    documentElement: html,
    head,
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(type, fn, capture) {
      if (!capture) return;
      if (!docCaptureListeners.has(type)) docCaptureListeners.set(type, []);
      docCaptureListeners.get(type).push(fn);
    },
    removeEventListener(type, fn, capture) {
      if (!capture) return;
      const arr = docCaptureListeners.get(type) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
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
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok', JSON.stringify(res));

    // 1. Real Antigravity DOM (bare TextNode + child effort span) sets data-ag-cs-has-effort & --ag-cs-effort-cut
    assert.equal(modelBtn.getAttribute('data-ag-cs-has-effort'), '1');
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '38px');
    assert.equal(effortSpan.classList.contains('ag-cs-effort-badge'), true);
    assert.equal(effortSpan.getAttribute('data-ag-cs-effort'), 'high');

    // 2. Clicking model label wrapper suppresses native menu and opens Periodic Table
    for (const type of ['pointerdown', 'mousedown', 'click']) {
      labelWrap.dispatchEvent({ type, button: 0 });
    }
    assert.equal(nativeMenuOpens, 0, 'native model menu must not open when periodicSelector is enabled');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'clicking model name opens periodic selector');

    // Close drawer via Escape
    for (const fn of [...(docCaptureListeners.get('keydown') || [])]) {
      fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    }
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // ArrowUp / ArrowDown on modelBtn also opens Periodic Table and blocks native menu
    modelBtn.dispatchEvent({ type: 'keydown', key: 'ArrowUp' });
    assert.equal(nativeMenuOpens, 0);
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'ArrowUp opens periodic selector');
    for (const fn of [...(docCaptureListeners.get('keydown') || [])]) {
      fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    }
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // 3. Clicking effort badge opens ONLY effort popover (no native menu, no periodic selector)
    for (const type of ['pointerdown', 'mousedown', 'click']) {
      effortSpan.dispatchEvent({ type, button: 0 });
    }
    assert.equal(nativeMenuOpens, 0, 'clicking effort badge must not open native model menu');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'clicking effort badge must not open periodic selector');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasEffortPopover, true, 'clicking effort badge opens effort popover');

    // 3b. When effortSlider: false and periodicSelector: true, clicking model trigger (including effort span) opens periodic selector directly (no duplicate sparkle button)
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, effortSlider: false, periodicSelector: true });
    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null, 'no duplicate sparkle trigger injected');
    effortSpan.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(nativeMenuOpens, 0, 'periodicSelector: true still opens periodic selector directly when effortSlider is false');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'clicking model trigger opens periodic selector when effortSlider is false');
    for (const fn of [...(docCaptureListeners.get('keydown') || [])]) {
      fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    }
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // 4. Programmatic bypass reaches native model menu without opening periodic selector
    sandbox.window.__agClaudeStudio.withNativeModelMenuBypass(modelBtn, () => {
      modelBtn.dispatchEvent({ type: 'click', button: 0 });
    });
    assert.equal(nativeMenuOpens, 1, 'programmatic bypass reaches native model button click handler');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    // 5. Disabling periodicSelector restores native menu, while keeping effort badge independent
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, effortSlider: true, periodicSelector: false });
    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null, 'no sparkle trigger when periodicSelector is false');
    labelWrap.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(nativeMenuOpens, 2, 'native model menu works normally when periodicSelector is false');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    effortSpan.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(nativeMenuOpens, 2, 'effort badge remains independent when periodicSelector is false');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasEffortPopover, true);

    // 6. Model without effort badge clears data-ag-cs-has-effort and --ag-cs-effort-cut
    effortSpan.remove();
    labelWrap.textContent = 'Gemini 3.8 Flash';
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, periodicSelector: true });
    assert.equal(modelBtn.hasAttribute('data-ag-cs-has-effort'), false);
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '');
    assert.equal(modelBtn.querySelector('.ag-cs-effort-badge'), null);

    // 7. Cleanup removes all new attributes/classes/vars and listeners
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(modelBtn.hasAttribute('data-ag-cs-has-effort'), false);
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '');
    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null);
    assert.equal(docCaptureListeners.get('click')?.length || 0, 0);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('inline model trigger avoids *:has() and duplicate sparkle, opens periodic on ArrowDown/ArrowUp, and passes through modifiers/IME', () => {
  const css = cdp.readCss();
  assert.equal(/\*:has\(>\s*\.no-focus-agent-input/.test(css), false, 'style.css must not use *:has(> .no-focus-agent-input ...)');
  assert.equal(css.includes('.ag-cs-periodic-trigger'), false, 'style.css must not retain retired .ag-cs-periodic-trigger rules');

  const timers = new Set();
  const docCaptureListeners = new Map();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const matchesSimple = (n, simple) => {
      if (!n || n.nodeType !== 1) return false;
      let rest = simple.trim();
      for (const m of rest.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)) {
        const [, k, v] = m;
        if (v === undefined) {
          if (!n.hasAttribute(k)) return false;
        } else if (n.getAttribute(k) !== v) return false;
      }
      rest = rest.replace(/\[[^\]]+\]/g, '');
      for (const m of rest.matchAll(/\.([A-Za-z0-9_-]+)/g)) if (!n.classes.has(m[1])) return false;
      rest = rest.replace(/\.[A-Za-z0-9_-]+/g, '');
      if (rest && n.tagName !== rest.toUpperCase()) return false;
      return true;
    };
    const matchesSel = (n, sel) => {
      const parts = sel.trim().split(/\s+/);
      let cur = n;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (i === parts.length - 1) {
          if (!matchesSimple(cur, parts[i])) return false;
        } else {
          cur = cur.parentElement;
          while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
          if (!cur) return false;
        }
      }
      return true;
    };
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      classes,
      children,
      childNodes: children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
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
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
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
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) children.splice(i, 1);
        c.parentElement = null;
        c.parentNode = null;
        c.isConnected = false;
        return c;
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.removeChild(this);
        }
        this.isConnected = false;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatchEvent(ev) {
        ev.target = ev.target || this;
        let stopped = false;
        let defaultPrevented = false;
        ev.stopPropagation = () => { stopped = true; };
        ev.stopImmediatePropagation = () => { stopped = true; };
        ev.preventDefault = () => { defaultPrevented = true; };
        Object.defineProperty(ev, 'defaultPrevented', { get: () => defaultPrevented });
        for (const fn of [...(docCaptureListeners.get(ev.type) || [])]) {
          fn(ev);
          if (stopped) return !defaultPrevented;
        }
        for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
        return !defaultPrevented;
      },
      closest(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        let cur = this;
        while (cur) {
          if (sels.some((s) => matchesSel(cur, s))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const sels = sel.split(',').map((s) => s.trim());
        const walk = (n) => {
          for (const c of n.children) {
            if (sels.some((s) => matchesSel(c, s))) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      getBoundingClientRect: () => ({ left: 100, top: 200, width: 120, height: 26, right: 220, bottom: 226 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
    };
    return el;
  };

  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  const html = makeEl('html');
  html.appendChild(head);
  html.appendChild(body);
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  // Inline mode (no .agy-composer-footer)
  const inlineParent = card.appendChild(makeEl('div', { className: 'inline-row' }));
  const wrap = inlineParent.appendChild(makeEl('div', { className: 'no-focus-agent-input' }));
  const modelBtn = wrap.appendChild(makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Claude Sonnet 4.6' }));

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => html.querySelectorAll('*').find((e) => e.getAttribute('id') === id) || null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(type, fn, capture) {
      if (!capture) return;
      if (!docCaptureListeners.has(type)) docCaptureListeners.set(type, []);
      docCaptureListeners.get(type).push(fn);
    },
    removeEventListener(type, fn, capture) {
      if (!capture) return;
      const list = docCaptureListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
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
    const injectRes = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, periodicSelector: true }), sandbox);
    assert.equal(injectRes.status, 'ok', JSON.stringify(injectRes));
    assert.equal(inlineParent.querySelector('.ag-cs-periodic-trigger'), null, 'no duplicate sparkle button mounted in inline mode');
    assert.equal(inlineParent.hasAttribute('data-ag-cs-inline-model-wrap'), false, 'inline parent does not need retired wrap attr');

    // ArrowDown and ArrowUp open periodic selector idempotently, and repeat: true never toggles it closed
    for (const key of ['ArrowDown', 'ArrowUp']) {
      const notPrevented = modelBtn.dispatchEvent({ type: 'keydown', key });
      assert.equal(notPrevented, false, `${key} should be prevented when opening periodic selector`);
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, `${key} must open periodic selector`);

      const repeatNotPrevented = modelBtn.dispatchEvent({ type: 'keydown', key, repeat: true });
      assert.equal(repeatNotPrevented, false, `held ${key} (repeat: true) should still prevent native menu`);
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, `held ${key} (repeat: true) must not close periodic selector`);

      const idempotentNotPrevented = modelBtn.dispatchEvent({ type: 'keydown', key });
      assert.equal(idempotentNotPrevented, false, `second ${key} should be prevented`);
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, `second ${key} must keep periodic selector open`);

      const enterRepeatNotPrevented = modelBtn.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: true });
      assert.equal(enterRepeatNotPrevented, false, 'held Enter (repeat: true) should still prevent native menu');
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'held Enter (repeat: true) must not toggle periodic selector');

      for (const fn of [...(docCaptureListeners.get('keydown') || [])]) {
        fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      }
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);
    }

    // Modifier keys and IME composition pass through without opening periodic selector
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
      const notPrevented = modelBtn.dispatchEvent({ type: 'keydown', key: 'Enter', ...mod });
      assert.equal(notPrevented, true, `Enter with ${JSON.stringify(mod)} must not be intercepted`);
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);
    }

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(inlineParent.hasAttribute('data-ag-cs-inline-model-wrap'), false, 'REMOVE_EXPRESSION cleans inline wrap attr');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('composerRestyle=false and effortSliderStyle=off preserve native footer, glass exclusion, and native model/effort interaction', () => {
  const css = cdp.readCss();

  assert.equal(cdp.sanitizeConfig({ effortSliderStyle: 'off' }).effortSliderStyle, 'off');

  // Native footer flex rules are strictly gated on mounted inline stats / context ring and allow shrinking
  assert.ok(
    css.includes('html[data-ag-cs-composer="off"] .agy-composer-footer[data-ag-cs-has-hud-widgets="1"] > div:nth-child(1)'),
    'composer="off" footer div:nth-child(1) rule must only apply when stats or ring are mounted'
  );
  assert.ok(
    css.includes('html[data-ag-cs-composer="off"] .agy-composer-footer[data-ag-cs-has-hud-widgets="1"] > div:nth-child(2)'),
    'composer="off" footer div:nth-child(2) rule must only apply when stats or ring are mounted'
  );
  assert.equal(
    css.includes('html[data-ag-cs-composer="off"] .agy-composer-footer > div:nth-child(1)'),
    false,
    'Unconditional composer="off" footer flex override must be removed'
  );
  assert.equal(
    css.includes('flex: 1 0 auto;'),
    false,
    'Footer flex must not lock flex-shrink: 0'
  );

  // Glass rules must not repaint native composer card or send button when composerRestyle is off
  assert.equal(
    css.includes('html[data-ag-cs-style][data-ag-cs-glass="on"] .surface-composer-card'),
    false,
    'Glass composer surface rules must be scoped to [data-ag-cs-composer="on"]'
  );
  assert.equal(
    css.includes('[data-ag-cs-composer="off"] [data-testid="send-button"]'),
    false,
    'Glass rules must not style native send button when composerRestyle is off'
  );
  assert.ok(
    css.includes('html[data-ag-cs-style]:is([data-ag-cs-composer="on"], [data-ag-cs-effort-slider="on"]) [data-testid="model-selector-trigger"]'),
    'Model selector trigger override must be scoped to active composer/effort features (not periodic-only)'
  );
  assert.equal(
    css.includes('html[data-ag-cs-style]:is([data-ag-cs-composer="on"], [data-ag-cs-effort-slider="on"], [data-ag-cs-periodic="on"]) [data-testid="model-selector-trigger"]'),
    false,
    'Model selector trigger override must not apply when composerRestyle=false and effortSliderStyle=off'
  );
  assert.ok(
    css.includes('html[data-ag-cs-style][data-ag-cs-effort-slider="on"] [data-ag-cs-effort]'),
    'Effort badge styles must be scoped to [data-ag-cs-effort-slider="on"]'
  );
  const labelMatch = css.match(
    /html\[data-ag-cs-style\]:is\(\[data-ag-cs-composer="on"\],\s*\[data-ag-cs-effort-slider="on"\]\)\s*\[data-testid="model-selector-trigger"\]\s*>\s*span\s*\{([^}]*)\}/
  );
  assert.ok(labelMatch, 'Scoped model-selector-trigger > span rule must exist');
  assert.ok(labelMatch[1].includes('text-box: normal !important;'), 'model-selector-trigger > span must reset text-box: normal');
  assert.ok(labelMatch[1].includes('text-box-trim: none !important;'), 'model-selector-trigger > span must reset text-box-trim: none');
  assert.ok(labelMatch[1].includes('margin-top: 0 !important;'), 'model-selector-trigger > span must reset margin-top: 0');
  assert.ok(labelMatch[1].includes('margin-bottom: 0 !important;'), 'model-selector-trigger > span must reset margin-bottom: 0');

  // Runtime behavior: switching effortSliderStyle -> off strips tags, closes popover, and passes clicks through
  const timers = new Set();
  const docCaptureListeners = new Map();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const props = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      children,
      childNodes: children,
      get childElementCount() { return children.length; },
      textContent: opts.text || '',
      style: {
        setProperty(k, v) { props.set(k, String(v)); },
        getPropertyValue(k) { return props.get(k) || ''; },
        removeProperty(k) { props.delete(k); },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get isConnected() {
        let p = el;
        while (p) { if (p === html) return true; p = p.parentElement; }
        return false;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      getBoundingClientRect: opts.rect || (() => ({ left: 40, top: 200, right: 200, bottom: 226, width: 160, height: 26 })),
      appendChild(c) { c.parentElement = el; children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      animate() { return { cancel() {}, finished: Promise.resolve(), onfinish: null }; },
      addEventListener() {},
      removeEventListener() {},
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c.contains && c.contains(target));
      },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
          const tokens = part.replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
          const matchSingle = (node, simple) => {
            if (!node || node.nodeType !== 1) return false;
            if (simple === '*') return true;
            let rest = simple;
            for (const m of rest.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)) {
              const [, k, v] = m;
              if (v === undefined ? !node.hasAttribute(k) : node.getAttribute(k) !== v) return false;
            }
            rest = rest.replace(/\[[^\]]+\]/g, '');
            const idM = rest.match(/#([A-Za-z0-9_-]+)/);
            if (idM && node.getAttribute('id') !== idM[1]) return false;
            rest = rest.replace(/#[A-Za-z0-9_-]+/g, '');
            const tagM = rest.match(/^[a-zA-Z]+/);
            if (tagM && node.tagName !== tagM[0].toUpperCase()) return false;
            for (const m of rest.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
              if (!node.classList.contains(m[1])) return false;
            }
            return true;
          };
          let idx = tokens.length - 1;
          if (!matchSingle(el, tokens[idx])) return false;
          let cur = el.parentElement;
          for (idx -= 1; idx >= 0; idx--) {
            if (tokens[idx] === '>') {
              idx -= 1;
              if (!cur || !matchSingle(cur, tokens[idx])) return false;
              cur = cur.parentElement;
            } else {
              while (cur && !matchSingle(cur, tokens[idx])) cur = cur.parentElement;
              if (!cur) return false;
              cur = cur.parentElement;
            }
          }
          return true;
        });
      },
      closest(sel) {
        for (let cur = el; cur; cur = cur.parentElement) {
          if (cur.matches && cur.matches(sel)) return cur;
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
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-light' });
  html.appendChild(head);
  html.appendChild(body);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const labelWrap = makeEl('span');
  const modelNameSpan = makeEl('span', { text: 'Gemini 4 Neon' });
  const effortSpan = makeEl('span', {
    text: ' High',
    rect: () => ({ left: 150, top: 200, right: 196, bottom: 226, width: 46, height: 26 }),
  });
  labelWrap.appendChild(modelNameSpan);
  labelWrap.appendChild(effortSpan);
  modelBtn.appendChild(labelWrap);
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: { model: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      modelOptions: [
        { model: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
        { model: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
        { model: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      ],
      setSelectedModel() {},
    },
    return: null,
  };
  footer.appendChild(modelBtn);
  card.appendChild(footer);
  inputBox.appendChild(card);
  body.appendChild(inputBox);

  const document = {
    documentElement: html,
    head,
    body,
    createElement: (t) => makeEl(t),
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(type, fn, cap) {
      if (cap) {
        if (!docCaptureListeners.has(type)) docCaptureListeners.set(type, new Set());
        docCaptureListeners.get(type).add(fn);
      }
    },
    removeEventListener(type, fn, cap) {
      if (cap) docCaptureListeners.get(type)?.delete(fn);
    },
  };

  const sandbox = {
    document,
    innerWidth: 1200,
    innerHeight: 800,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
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
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        composerRestyle: false,
        periodicSelector: false,
        effortSliderStyle: 'chatgpt',
      }),
      sandbox
    );
    assert.equal(html.getAttribute('data-ag-cs-effort-slider'), 'on');
    assert.equal(html.getAttribute('data-ag-cs-periodic'), 'off');
    assert.equal(html.getAttribute('data-ag-cs-host-theme'), 'light');
    assert.equal(effortSpan.getAttribute('data-ag-cs-effort'), 'high');
    assert.equal(modelBtn.getAttribute('data-ag-cs-has-effort'), '1');
    assert.equal(footer.getAttribute('data-ag-cs-has-hud-widgets'), '1', 'footer is tagged with data-ag-cs-has-hud-widgets when inlineStats is enabled');

    sandbox.window.__agClaudeStudio.openEffortPopover(effortSpan, modelBtn);
    assert.ok(body.querySelector('.ag-cs-effort-popover'), 'Effort popover opens when effortSliderStyle is chatgpt');

    // Switch effortSliderStyle to 'off': must close popover, strip all effort attrs/classes/vars, and never intercept clicks
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: false,
      periodicSelector: false,
      effortSliderStyle: 'off',
    });
    assert.equal(html.getAttribute('data-ag-cs-effort-slider'), 'off');
    assert.equal(body.querySelector('.ag-cs-effort-popover'), null, 'Switching effortSliderStyle to off closes open popover');
    assert.equal(effortSpan.hasAttribute('data-ag-cs-effort'), false, 'Strips data-ag-cs-effort when off');
    assert.equal(effortSpan.classList.contains('ag-cs-effort-badge'), false, 'Strips ag-cs-effort-badge when off');
    assert.equal(modelBtn.hasAttribute('data-ag-cs-has-effort'), false, 'Strips data-ag-cs-has-effort when off');
    assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '', 'Removes --ag-cs-effort-cut when off');

    let prevented = false;
    let stopped = false;
    const clickEv = {
      target: effortSpan,
      button: 0,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = true; },
    };
    for (const fn of [...(docCaptureListeners.get('pointerdown') || [])]) fn(clickEv);
    for (const fn of [...(docCaptureListeners.get('click') || [])]) fn(clickEv);
    assert.equal(prevented, false, 'Native effort click must pass through when effortSliderStyle is off');
    assert.equal(stopped, false, 'Native effort click must not stop propagation when off');
    assert.equal(body.querySelector('.ag-cs-effort-popover'), null, 'Effort popover stays closed on click when off');

    sandbox.window.__agClaudeStudio.openEffortPopover(effortSpan, modelBtn);
    assert.equal(body.querySelector('.ag-cs-effort-popover'), null, 'Direct openEffortPopover is no-op when off');

    // Toggling inlineStats off removes data-ag-cs-has-hud-widgets, and re-enabling restores it before REMOVE_EXPRESSION cleans up
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: false,
      periodicSelector: false,
      effortSliderStyle: 'off',
      inlineStats: false,
    });
    assert.equal(footer.hasAttribute('data-ag-cs-has-hud-widgets'), false, 'Removes data-ag-cs-has-hud-widgets when inlineStats is false');

    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      composerRestyle: false,
      periodicSelector: false,
      effortSliderStyle: 'off',
      inlineStats: true,
    });
    assert.equal(footer.getAttribute('data-ag-cs-has-hud-widgets'), '1', 'Restores data-ag-cs-has-hud-widgets when inlineStats is re-enabled');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(html.hasAttribute('data-ag-cs-effort-slider'), false);
    assert.equal(html.hasAttribute('data-ag-cs-periodic'), false);
    assert.equal(html.hasAttribute('data-ag-cs-host-theme'), false);
    assert.equal(footer.hasAttribute('data-ag-cs-has-hud-widgets'), false);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('effort hot-switch to off cancels pending rAF and leaves zero fake text/ARIA residue; periodic+off passes native trigger through', async () => {
  const timers = new Set();
  const rafQueue = [];
  const docCaptureListeners = new Map();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const props = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children,
      parentElement: null,
      isConnected: true,
      disabled: false,
      get textContent() { return this._text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v || ''); children.length = 0; },
      _html: '',
      get innerHTML() { return this._html; },
      set innerHTML(html) {
        this._html = String(html || '');
        children.length = 0;
        const stack = [this];
        const tagRe = /<(\/?)(div|button|span|svg|path)\b([^>]*)>/gi;
        let m;
        while ((m = tagRe.exec(this._html)) !== null) {
          const isClose = m[1] === '/';
          const tagName = m[2].toLowerCase();
          const attrStr = m[3] || '';
          const selfClose = /\/\s*$/.test(attrStr) || tagName === 'path';
          if (isClose) {
            if (stack.length > 1) stack.pop();
            continue;
          }
          const parsedAttrs = {};
          let parsedClass = '';
          const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
          let am;
          while ((am = attrRe.exec(attrStr)) !== null) {
            if (am[1] === 'class') parsedClass = am[2];
            else parsedAttrs[am[1]] = am[2];
          }
          const child = makeEl(tagName, { className: parsedClass, attrs: parsedAttrs });
          stack[stack.length - 1].appendChild(child);
          if (!selfClose) stack.push(child);
        }
      },
      _rect: { left: 100, top: 600, right: 260, bottom: 626, width: 160, height: 26 },
      style: {
        setProperty(k, v) { props.set(k, String(v)); },
        getPropertyValue(k) { return props.get(k) || ''; },
        removeProperty(k) { props.delete(k); },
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
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get childElementCount() { return children.length; },
      appendChild(c) {
        if (c.parentElement) {
          const i = c.parentElement.children.indexOf(c);
          if (i >= 0) c.parentElement.children.splice(i, 1);
        }
        c.parentElement = this;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) {
          const i = c.parentElement.children.indexOf(c);
          if (i >= 0) c.parentElement.children.splice(i, 1);
        }
        c.parentElement = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
        }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener(ev, fn) {
        const a = listeners.get(ev);
        if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
      },
      dispatchEvent(ev) {
        const e = {
          target: this,
          button: 0,
          key: '',
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.propagationStopped = true; },
          stopImmediatePropagation() { this.propagationStopped = true; },
          ...ev,
        };
        const cap = docCaptureListeners.get(e.type) || [];
        for (const fn of [...cap]) {
          fn(e);
          if (e.propagationStopped) break;
        }
        if (!e.propagationStopped) {
          for (const fn of [...(listeners.get(e.type) || [])]) fn(e);
        }
        return !e.defaultPrevented;
      },
      getBoundingClientRect() { return this._rect; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).some((s) => {
          if (s === '*') return true;
          if (s === 'span') return el.tagName === 'SPAN';
          if (s === 'button') return el.tagName === 'BUTTON';
          if (s === '[data-testid="agent-input-box"] .surface-composer-card') return classes.has('surface-composer-card') && Boolean(this.closest('[data-testid="agent-input-box"]'));
          if (s === '.ag-cs-effort-popover') return classes.has('ag-cs-effort-popover');
          if (s === '.ag-cs-codex-track') return classes.has('ag-cs-codex-track');
          if (s === '.ag-cs-codex-seg') return classes.has('ag-cs-codex-seg');
          if (s === '.ag-cs-effort-track') return classes.has('ag-cs-effort-track');
          if (s === '.ag-cs-effort-tick') return classes.has('ag-cs-effort-tick');
          if (s === '.ag-cs-effort-step') return classes.has('ag-cs-effort-step');
          if (s === '[data-step-idx="2"]') return attrs.get('data-step-idx') === '2';
          if (s === '[data-step-idx="0"]') return attrs.get('data-step-idx') === '0';
          if (s === '[data-testid="model-selector-trigger"]') return attrs.get('data-testid') === 'model-selector-trigger';
          if (s === '[data-testid="model-selector-trigger"] .ag-cs-effort-badge') return classes.has('ag-cs-effort-badge') && Boolean(this.parentElement?.closest('[data-testid="model-selector-trigger"]'));
          if (s === '[data-testid="model-selector-trigger"] [data-ag-cs-effort]') return attrs.has('data-ag-cs-effort') && Boolean(this.parentElement?.closest('[data-testid="model-selector-trigger"]'));
          if (s === '.ag-cs-effort-badge') return classes.has('ag-cs-effort-badge');
          if (s === '[data-ag-cs-effort]') return attrs.has('data-ag-cs-effort');
          if (s === '.ag-cs-periodic-trigger') return classes.has('ag-cs-periodic-trigger');
          if (s === '.surface-composer-card') return classes.has('surface-composer-card');
          if (s === '[data-testid="agent-input-box"]') return attrs.get('data-testid') === 'agent-input-box';
          if (s === '.no-focus-agent-input') return classes.has('no-focus-agent-input');
          return false;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.matches(sel)) out.push(c);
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
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelWrap = makeEl('div', { className: 'no-focus-agent-input' });
  const modelBtn = makeEl('button', {
    attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': 'GPT-5.3-Codex Medium' },
  });
  const labelSpan = makeEl('span');
  labelSpan.textContent = 'GPT-5.3-Codex';
  const effortSpan = makeEl('span');
  effortSpan.textContent = ' Medium';
  modelBtn.appendChild(labelSpan);
  modelBtn.appendChild(effortSpan);
  modelWrap.appendChild(modelBtn);
  footer.appendChild(modelWrap);
  card.appendChild(footer);
  inputBox.appendChild(card);
  body.appendChild(inputBox);

  let nativeMenuClicks = 0;
  let nativeKeydowns = 0;
  modelBtn.addEventListener('click', () => { nativeMenuClicks += 1; });
  modelBtn.addEventListener('keydown', () => { nativeKeydowns += 1; });

  const setModelCalls = [];
  const options = [
    { label: 'GPT-5.3-Codex Low', value: 'codex-low' },
    { label: 'GPT-5.3-Codex Medium', value: 'codex-med' },
    { label: 'GPT-5.3-Codex High', value: 'codex-high' },
    { label: 'GPT-5.3-Codex Extra High', value: 'codex-xhigh' },
  ];
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: options[1],
      modelOptions: options,
      setSelectedModel(opt) {
        setModelCalls.push(opt.value);
        this.selectedModel = opt;
        effortSpan.textContent = ' ' + opt.label.replace(/^GPT-5\.3-Codex\s+/, '');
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
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(ev, fn, cap) {
      if (cap) {
        if (!docCaptureListeners.has(ev)) docCaptureListeners.set(ev, []);
        docCaptureListeners.get(ev).push(fn);
      }
    },
    removeEventListener(ev, fn, cap) {
      if (cap && docCaptureListeners.has(ev)) {
        const a = docCaptureListeners.get(ev);
        const i = a.indexOf(fn);
        if (i >= 0) a.splice(i, 1);
      }
    },
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'en-US' },
    location: { pathname: '/' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => {
      const id = rafQueue.length + 1;
      rafQueue.push({ id, fn, cancelled: false });
      return id;
    },
    cancelAnimationFrame: (id) => {
      const item = rafQueue.find((r) => r.id === id);
      if (item) item.cancelled = true;
    },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const item of batch) {
      if (!item.cancelled) item.fn(Date.now());
    }
  };

  try {
    // 1. periodicSelector: true + effortSliderStyle: 'chatgpt' keeps partitioned behavior
    const mountRes = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, periodicSelector: true, effortSliderStyle: 'chatgpt', mascot: false }),
      sandbox
    );
    assert.equal(mountRes.status, 'ok');
    labelSpan.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'model name opens periodic selector when effortSliderStyle is chatgpt');
    assert.equal(nativeMenuClicks, 0);
    docCaptureListeners.get('keydown').forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));

    // 2. Without setSelectedModel, interacting with an effort step must NOT fake host span text or aria-label
    const savedSetter = modelBtn.__reactFiber$test.memoizedProps.setSelectedModel;
    delete modelBtn.__reactFiber$test.memoizedProps.setSelectedModel;
    effortSpan.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasEffortPopover, true, 'popover opens without setter');
    const noSetterTrack = body.querySelector('.ag-cs-codex-track');
    assert.ok(noSetterTrack, 'codex track renders in popover');
    noSetterTrack.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    assert.equal(setModelCalls.length, 0, 'no setter means 0 model setter calls');
    assert.equal(effortSpan.textContent, ' Medium', 'must not fake host effort span text when setSelectedModel is absent');
    assert.equal(modelBtn.getAttribute('aria-label'), 'GPT-5.3-Codex Medium', 'must not fake modelBtn aria-label when setSelectedModel is absent');
    modelBtn.__reactFiber$test.memoizedProps.setSelectedModel = savedSetter;
    docCaptureListeners.get('keydown').forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));

    // 3. Select step in both claude and chatgpt styles, verify setter & rAF cancellation, force-run stale callbacks, and verify zero residue
    for (const styleMode of ['claude', 'chatgpt']) {
      setModelCalls.length = 0;
      rafQueue.length = 0;
      sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, periodicSelector: true, effortSliderStyle: styleMode, mascot: false });
      effortSpan.dispatchEvent({ type: 'click', button: 0 });
      assert.equal(sandbox.window.__agClaudeStudio.getState().hasEffortPopover, true, `${styleMode} popover opens`);
      const pop = body.querySelector('.ag-cs-effort-popover');
      assert.ok(pop, `${styleMode} popover exists`);
      if (styleMode === 'chatgpt') {
        const track = pop.querySelector('.ag-cs-codex-track');
        assert.ok(track, 'chatgpt track exists');
        track.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
      } else {
        const tick = pop.querySelectorAll('.ag-cs-effort-tick')[2];
        assert.ok(tick, 'claude tick exists');
        tick.dispatchEvent({ type: 'click', button: 0 });
      }
      assert.equal(setModelCalls.length, 1, `${styleMode} step interaction invokes setSelectedModel once`);
      assert.ok(rafQueue.length >= 1, `${styleMode} commitSelection queues badge rAF`);
      const capturedRafs = [...rafQueue];
      sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, periodicSelector: true, effortSliderStyle: 'off', mascot: false });
      assert.ok(capturedRafs.some((r) => r.cancelled), `${styleMode} -> off cancels pending badge rAF`);
      // Force-invoke stale rAF callbacks to verify generation + off guard
      for (const item of capturedRafs) item.fn(Date.now());
      assert.equal(effortSpan.hasAttribute('data-ag-cs-effort'), false, `${styleMode} -> off strips data-ag-cs-effort even after stale rAF`);
      assert.equal(effortSpan.classList.contains('ag-cs-effort-badge'), false, `${styleMode} -> off strips badge class even after stale rAF`);
      assert.equal(modelBtn.hasAttribute('data-ag-cs-has-effort'), false, `${styleMode} -> off strips data-ag-cs-has-effort even after stale rAF`);
      assert.equal(modelBtn.style.getPropertyValue('--ag-cs-effort-cut'), '', `${styleMode} -> off strips --ag-cs-effort-cut even after stale rAF`);
      assert.equal(modelBtn.getAttribute('aria-label'), 'GPT-5.3-Codex Medium', `${styleMode} -> off keeps native aria-label untouched`);
    }

    // 4. periodicSelector: true + effortSliderStyle: 'off' opens periodic directly on model trigger (no duplicate sparkle button); periodicSelector: false passes mouse & keyboard through to native menu
    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null, 'no duplicate sparkle trigger mounted');
    const prevClicks = nativeMenuClicks;
    const prevKeys = nativeKeydowns;
    modelBtn.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(nativeMenuClicks, prevClicks, 'periodicSelector: true intercepts model trigger click even when effortSliderStyle is off');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'model trigger click opens periodic selector when effortSliderStyle is off');
    docCaptureListeners.get('keydown').forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);

    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, periodicSelector: false, effortSliderStyle: 'off', mascot: false });
    modelBtn.dispatchEvent({ type: 'click', button: 0 });
    assert.equal(nativeMenuClicks, prevClicks + 1, 'native model trigger click passes through when periodicSelector is false');
    for (const key of ['Enter', ' ', 'ArrowDown', 'ArrowUp']) {
      modelBtn.dispatchEvent({ type: 'keydown', key });
    }
    assert.equal(nativeKeydowns, prevKeys + 4, 'native model trigger keyboard events pass through when periodicSelector is false');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'native trigger must not open periodic selector when periodicSelector is false');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('periodic selector Orchestrator tab switches planners via orchestratorPick, enters Orchestrator mode consistently, renders read-only executors, and falls back on legacy hosts', () => {
  const timers = new Set();
  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const node = {
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      value: '',
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => {
          const on = f === undefined ? !classes.has(c) : Boolean(f);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(html) { children.length = 0; this._html = html; },
      get innerHTML() { return this._html || ''; },
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get lastElementChild() { return children[children.length - 1] || null; },
      clientWidth: 900,
      clientHeight: 700,
      appendChild(ch) {
        ch.parentElement = this;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        ch.parentElement = this;
        ch.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        ch.parentNode = null;
        return ch;
      },
      remove() {
        if (this.parentElement) this.parentElement.removeChild(this);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(ev, cb) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(cb);
      },
      removeEventListener() {},
      dispatch(ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...payload });
      },
      getContext() { return null; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 480, bottom: 300, width: 480, height: 300 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matches(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  }
  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else return false;
    }
    return true;
  }
  function matches(node, selector) {
    return selector.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editor = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const modelText = makeEl('span', { text: 'Gemini Helium (High)' });
  modelBtn.appendChild(modelText);

  const heliumHigh = { label: 'Gemini Helium (High)', value: 1701, disabled: false, modelId: 'gemini-helium-high' };
  const neonHigh = { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' };
  const opusHigh = { label: 'Claude Opus 5.5 (High)', value: 1402, disabled: false, modelId: 'claude-opus-5-5-high' };
  const unifiedOrch = { label: 'Orchestrator', value: 1537, disabled: false, modelId: 'gemini-pro-orchestrator-neon' };

  const planners = [
    { label: 'Gemini Neon (Low)', value: 1534, disabled: false, modelId: 'gemini-4-neon-low' },
    { label: 'Gemini Neon (Medium)', value: 1533, disabled: false, modelId: 'gemini-4-neon-medium' },
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (XHigh)', value: 1535, disabled: false, modelId: 'gemini-4-neon-xhigh' },
    { label: 'Gemini Carbon (High)', value: 1427, disabled: false, modelId: 'gemini-4-carbon-high' },
    { label: 'Gemini Carbon (XHigh)', value: 1430, disabled: false, modelId: 'gemini-4-carbon-xhigh' },
    { label: 'Claude Opus 5.5 (Low)', value: 1400, disabled: false, modelId: 'claude-opus-5-5-low' },
    { label: 'Claude Opus 5.5 (Medium)', value: 1401, disabled: false, modelId: 'claude-opus-5-5-medium' },
    { label: 'Claude Opus 5.5 (High)', value: 1402, disabled: false, modelId: 'claude-opus-5-5-high' },
    { label: 'Claude Opus 5.5 (XHigh)', value: 1403, disabled: false, modelId: 'claude-opus-5-5-xhigh' },
  ];
  const executors = [
    { label: 'Gemini Neon (Low)', value: 1534, disabled: false, modelId: 'gemini-4-neon-low' },
    { label: 'Gemini Neon (Medium)', value: 1533, disabled: false, modelId: 'gemini-4-neon-medium' },
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (XHigh)', value: 1535, disabled: false, modelId: 'gemini-4-neon-xhigh' },
    { label: 'Gemini Helium (Low)', value: 1700, disabled: false, modelId: 'gemini-helium-low' },
    { label: 'Gemini Helium (Medium)', value: 1703, disabled: false, modelId: 'gemini-helium-medium' },
    { label: 'Gemini Helium (High)', value: 1701, disabled: false, modelId: 'gemini-helium-high' },
    { label: 'Gemini Helium (XHigh)', value: 1702, disabled: false, modelId: 'gemini-helium-xhigh' },
    { label: 'Gemini Hydrogen (Low)', value: 1527, disabled: false, modelId: 'gemini-4-hydrogen-low' },
    { label: 'Gemini Hydrogen (Medium)', value: 1526, disabled: false, modelId: 'gemini-4-hydrogen-medium' },
    { label: 'Gemini Hydrogen (High)', value: 1525, disabled: false, modelId: 'gemini-4-hydrogen-high' },
    { label: 'Gemini Hydrogen (XHigh)', value: 1528, disabled: false, modelId: 'gemini-4-hydrogen-xhigh' },
    { label: 'Claude Sonnet 5.5 (Low)', value: 1405, disabled: false, modelId: 'claude-sonnet-5-5-low' },
    { label: 'Claude Sonnet 5.5 (Medium)', value: 1404, disabled: false, modelId: 'claude-sonnet-5-5-medium' },
    { label: 'Claude Sonnet 5.5 (High)', value: 1406, disabled: false, modelId: 'claude-sonnet-5-5-high' },
  ];
  const plannerIndex = new Map([
    ['claude-opus-5-5', {}],
    ['gemini-4-carbon', {}],
    ['gemini-4-neon', {}],
  ]);

  const callLog = [];
  const fiberProps = {
    selectedModel: heliumHigh,
    modelOptions: [heliumHigh, neonHigh, opusHigh, unifiedOrch],
    orchestratorPlanners: planners,
    orchestratorExecutors: executors,
    orchestratorPlannerIndex: plannerIndex,
    orchestratorDefaultPlanner: planners[3], // Gemini Neon (XHigh)
    orchestratorPick: {
      model: 0,
      select(modelValue) {
        callLog.push({ type: 'pick', value: modelValue });
        fiberProps.orchestratorPick.model = modelValue;
      },
    },
    setSelectedModel(opt) {
      callLog.push({ type: 'model', opt });
      fiberProps.selectedModel = opt;
      modelText.textContent = opt.label;
    },
  };
  modelBtn.__reactFiber$test = { memoizedProps: fiberProps, return: null };

  footer.appendChild(modelBtn);
  card.appendChild(editor);
  card.appendChild(footer);
  inputBox.appendChild(card);
  body.appendChild(inputBox);

  const doc = {
    documentElement: html,
    head,
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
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
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');

    // 1. Standard mode -> open Orchestrator tab -> inspect inactive status, ordered planners, read-only executors
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer = body.querySelector('.ag-cs-ps-drawer');
    assert.ok(drawer, 'Periodic drawer opened');
    const orchTab = drawer.querySelector('[data-ps-tab="orchestrator"]');
    assert.ok(orchTab, 'Orchestrator tab present');
    orchTab.dispatch('click');

    const orchPanel = drawer.querySelector('[data-ps-orch-enhanced="1"]');
    assert.ok(orchPanel, 'Enhanced Orchestrator panel rendered');
    const statusStrip = orchPanel.querySelector('.ag-cs-ps-orch-status');
    assert.equal(statusStrip.getAttribute('data-ps-orch-active'), '0', 'Status reflects inactive Orchestrator mode');
    assert.equal(statusStrip.querySelector('[data-ps-orch-action="enable"]'), null, 'Redundant enable button is removed');
    const openExecSettingBtn = statusStrip.querySelector('[data-ps-open-setting="orchestratorExecutorModel"]');
    assert.ok(openExecSettingBtn, 'Native settings deep-link button sits in status strip');
    assert.equal(orchPanel.querySelectorAll('.ag-cs-ps-list-card.is-selected').length, 0, 'No planner card marked active while in standard mode');

    const plannerCards = orchPanel.querySelectorAll('[data-ps-planner-family]');
    assert.deepEqual(
      plannerCards.map((c) => c.getAttribute('data-ps-planner-family')),
      ['claude-opus-5-5', 'gemini-carbon', 'gemini-neon'],
      'Planner families follow orchestratorPlannerIndex order'
    );

    const execSec = orchPanel.querySelector('[data-ps-orch-section="executors"]');
    assert.ok(execSec, 'Executors section present');
    assert.equal(execSec.getAttribute('data-ps-readonly'), '1', 'Executors section marked read-only');
    assert.equal(execSec.querySelectorAll('button').length, 0, 'Executors section must not contain clickable buttons');
    assert.equal(execSec.querySelectorAll('[role="switch"]').length, 0, 'Executors section must not forge switches');
    assert.equal(execSec.querySelectorAll('[data-ps-exec-family]').length, 4, 'All 4 executor families rendered');
    assert.ok(execSec.textContent.includes('(15)'), 'Executor pool header shows total 15 executor variants');
    assert.ok(execSec.querySelector('[data-ps-orch-settings-hint="1"]'), 'Native settings hint rendered');

    // Select Claude Opus 5.5 (High) while in standard mode -> selects planner 1402 AND switches into Orchestrator mode
    const opusHighBtn = orchPanel.querySelector('[data-ps-planner-value="1402"]');
    assert.ok(opusHighBtn, 'Claude Opus 5.5 High effort button present');
    opusHighBtn.dispatch('click');
    assert.deepEqual(
      callLog.map((c) => (c.type === 'pick' ? `pick:${c.value}` : `model:${c.opt.value}`)),
      ['pick:1402', 'model:1537'],
      'Selecting planner from standard mode calls orchestratorPick.select(1402) then enters Orchestrator mode via setSelectedModel'
    );
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'Drawer closes after selecting planner');

    // 2. Already in Orchestrator mode -> re-open Orchestrator tab -> active state reflects Claude Opus 5.5 (High)
    callLog.length = 0;
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer2 = body.querySelector('.ag-cs-ps-drawer');
    drawer2.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    const orchPanel2 = drawer2.querySelector('[data-ps-orch-enhanced="1"]');
    assert.equal(
      orchPanel2.querySelector('.ag-cs-ps-orch-status').getAttribute('data-ps-orch-active'),
      '1',
      'Status reflects active Orchestrator mode'
    );
    const opusCard2 = orchPanel2.querySelector('[data-ps-planner-family="claude-opus-5-5"]');
    assert.equal(opusCard2.classList.contains('is-selected'), true, 'Active planner family highlighted');
    assert.equal(
      orchPanel2.querySelector('[data-ps-planner-value="1402"]').classList.contains('is-active'),
      true,
      'Active planner effort tier highlighted'
    );

    // Search inside Orchestrator tab filters executors & planners cleanly
    const searchInput2 = drawer2.querySelector('.ag-cs-ps-search');
    searchInput2.value = 'sonnet';
    searchInput2.dispatch('input');
    assert.equal(drawer2.querySelector('[data-ps-orch-section="planners"]'), null, 'Search "sonnet" hides non-matching planners');
    assert.equal(drawer2.querySelectorAll('[data-ps-exec-family]').length, 1, 'Search "sonnet" keeps Claude Sonnet 5.5 executor');
    searchInput2.value = '';
    searchInput2.dispatch('input');

    // Click Gemini Neon card while already in Orchestrator mode -> picks Neon High (1532) without redundant setSelectedModel
    const neonCard2 = drawer2.querySelector('[data-ps-planner-family="gemini-neon"]');
    neonCard2.dispatch('click');
    assert.deepEqual(
      callLog.map((c) => (c.type === 'pick' ? `pick:${c.value}` : `model:${c.opt.value}`)),
      ['pick:1532'],
      'Switching planner while already in Orchestrator mode calls orchestratorPick.select(1532) directly'
    );

    // 3. Exit Orchestrator via status strip button returns to matching standard model
    callLog.length = 0;
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer3 = body.querySelector('.ag-cs-ps-drawer');
    drawer3.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    const exitBtn = drawer3.querySelector('[data-ps-orch-action="exit"]');
    assert.ok(exitBtn, 'Exit Orchestrator button rendered when active');
    exitBtn.dispatch('click');
    assert.equal(callLog.length, 1);
    assert.equal(callLog[0].type, 'model');
    assert.equal(callLog[0].opt.value, 1532, 'Exiting Orchestrator returns to matching Gemini Neon (High)');

    // 4. Mid-session guards: disabled planner & removed Orchestrator mode refuse split-brain picks
    callLog.length = 0;
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer4 = body.querySelector('.ag-cs-ps-drawer');
    drawer4.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    const staleCarbonBtn = drawer4.querySelector('[data-ps-planner-value="1427"]');
    const savedPlanners = fiberProps.orchestratorPlanners;
    fiberProps.orchestratorPlanners = savedPlanners.map((p) =>
      p.value === 1427 ? { ...p, disabled: true, tagTitle: 'AI Ultra' } : p
    );
    staleCarbonBtn.dispatch('click');
    assert.equal(callLog.length, 0, 'Refuses to call orchestratorPick.select for a planner disabled mid-session');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'Drawer stays open on disabled planner');
    fiberProps.orchestratorPlanners = savedPlanners;

    const staleOpusBtn = drawer4.querySelector('[data-ps-planner-value="1402"]');
    fiberProps.modelOptions = [heliumHigh, neonHigh, opusHigh];
    staleOpusBtn.dispatch('click');
    assert.equal(callLog.length, 0, 'Refuses to mutate orchestratorPick when Orchestrator mode cannot be entered');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true, 'Drawer stays open on rejected stale pick');
    drawer4.querySelector('.ag-cs-ps-close').dispatch('click');
    assert.equal(sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'Close button closes periodic drawer');

    // 5. Legacy host fallback (no orchestratorPlanners / orchestratorPick) renders original Orchestrator (Neon)/(Carbon) list
    const legacyOrchNeon = { label: 'Orchestrator (Neon)', value: 1537, disabled: false, modelId: 'gemini-pro-orchestrator-neon' };
    const legacyOrchCarbon = { label: 'Orchestrator (Carbon)', value: 1667, disabled: false, modelId: 'gemini-pro-orchestrator' };
    fiberProps.modelOptions = [heliumHigh, neonHigh, legacyOrchNeon, legacyOrchCarbon];
    fiberProps.selectedModel = neonHigh;
    delete fiberProps.orchestratorPlanners;
    delete fiberProps.orchestratorExecutors;
    delete fiberProps.orchestratorPlannerIndex;
    delete fiberProps.orchestratorDefaultPlanner;
    delete fiberProps.orchestratorPick;

    callLog.length = 0;
    sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    const drawer5 = body.querySelector('.ag-cs-ps-drawer');
    drawer5.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    assert.equal(drawer5.querySelector('[data-ps-orch-enhanced="1"]'), null, 'Legacy host does not render enhanced Orchestrator panel');
    const legacyCarbonCard = drawer5.querySelector('[data-ps-family="orchestrator-carbon"]');
    assert.ok(legacyCarbonCard, 'Legacy Orchestrator (Carbon) card rendered');
    legacyCarbonCard.dispatch('click');
    assert.equal(callLog.length, 1);
    assert.equal(callLog[0].type, 'model');
    assert.equal(callLog[0].opt, legacyOrchCarbon, 'Legacy click commits Orchestrator (Carbon) via setSelectedModel');

    // 6. Clean teardown via REMOVE_EXPRESSION
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(body.querySelector('.ag-cs-ps-drawer'), null);
    assert.equal(body.querySelector('.ag-cs-ps-backdrop'), null);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('unified Orchestrator preserves Carbon planner when pick.model lags at 0, restores Carbon across restart, and guards locked trigger on exit/enable', () => {
  const timers = new Set();
  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const node = {
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      value: '',
      disabled: false,
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => {
          const on = f === undefined ? !classes.has(c) : Boolean(f);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(html) { children.length = 0; this._html = html; },
      get innerHTML() { return this._html || ''; },
      get childElementCount() { return children.length; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get lastElementChild() { return children[children.length - 1] || null; },
      clientWidth: 900,
      clientHeight: 700,
      appendChild(ch) {
        ch.parentElement = this;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        ch.parentElement = this;
        ch.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        ch.parentNode = null;
        return ch;
      },
      remove() {
        if (this.parentElement) this.parentElement.removeChild(this);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(ev, cb) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(cb);
      },
      removeEventListener() {},
      dispatch(ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...payload });
      },
      getContext() { return null; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 480, bottom: 300, width: 480, height: 300 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matches(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  }
  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else return false;
    }
    return true;
  }
  function matches(node, selector) {
    return selector.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  const sharedStorage = {};
  const neonHigh = { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' };
  const carbonHigh = { label: 'Gemini Carbon (High)', value: 1427, disabled: false, modelId: 'gemini-4-carbon-high' };
  // Real v2.43.0 unified Orchestrator entry still carries modelId 'gemini-pro-orchestrator-neon'
  const unifiedOrch = { label: 'Orchestrator', value: 1537, disabled: false, modelId: 'gemini-pro-orchestrator-neon' };
  const planners = [
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (XHigh)', value: 1535, disabled: false, modelId: 'gemini-4-neon-xhigh' },
    { label: 'Gemini Carbon (High)', value: 1427, disabled: false, modelId: 'gemini-4-carbon-high' },
  ];

  function createSession(initialSelectedModel, lagPickModelAtZero) {
    const html = makeEl('html');
    const head = makeEl('head');
    const body = makeEl('body', { className: 'theme-dark' });
    html.appendChild(head);
    html.appendChild(body);

    const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = makeEl('div', { className: 'surface-composer-card' });
    const editor = makeEl('div', { attrs: { contenteditable: 'true' } });
    const footer = makeEl('div', { className: 'agy-composer-footer' });
    const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const modelText = makeEl('span', { text: initialSelectedModel.label });
    modelBtn.appendChild(modelText);

    const callLog = [];
    const rafQueue = [];
    const fiberProps = {
      selectedModel: initialSelectedModel,
      modelOptions: [neonHigh, carbonHigh, unifiedOrch],
      orchestratorPlanners: planners,
      orchestratorExecutors: [],
      orchestratorDefaultPlanner: planners[1], // Neon XHigh
      orchestratorPick: {
        model: 0,
        select(modelValue) {
          callLog.push({ type: 'pick', value: modelValue });
          if (!lagPickModelAtZero) fiberProps.orchestratorPick.model = modelValue;
        },
      },
      setSelectedModel(opt) {
        callLog.push({ type: 'model', opt });
        fiberProps.selectedModel = opt;
        modelText.textContent = opt.label;
      },
    };
    modelBtn.__reactFiber$test = { memoizedProps: fiberProps, return: null };

    footer.appendChild(modelBtn);
    card.appendChild(editor);
    card.appendChild(footer);
    inputBox.appendChild(card);
    body.appendChild(inputBox);

    const doc = {
      documentElement: html,
      head,
      body,
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => html.querySelector(`#${id}`),
      querySelector: (sel) => html.querySelector(sel),
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      addEventListener() {},
      removeEventListener() {},
    };
    const sandbox = {
      window: null,
      globalThis: null,
      document: doc,
      navigator: { language: 'zh-CN' },
      location: { pathname: '/' },
      localStorage: {
        getItem(k) { return Object.prototype.hasOwnProperty.call(sharedStorage, k) ? sharedStorage[k] : null; },
        setItem(k, v) { sharedStorage[k] = String(v); },
        removeItem(k) { delete sharedStorage[k]; },
      },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      matchMedia: () => ({ matches: false }),
      MutationObserver: class { observe() {} disconnect() {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame: (fn) => {
        rafQueue.push(fn);
        return rafQueue.length;
      },
      cancelAnimationFrame() {},
      setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
      clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      performance: { now: () => Date.now() },
      Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');
    return { sandbox, body, modelBtn, fiberProps, callLog, rafQueue };
  }

  try {
    // 1. Standard Gemini Neon -> open Orchestrator tab -> click Gemini Carbon (High) while pick.model stays 0 (async host lag)
    const s1 = createSession(neonHigh, true);
    s1.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, s1.modelBtn);
    const drawer1 = s1.body.querySelector('.ag-cs-ps-drawer');
    drawer1.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    drawer1.querySelector('[data-ps-planner-value="1427"]').dispatch('click');

    // Flush queued rAF syncs while orchestratorPick.model is still 0
    while (s1.rafQueue.length) {
      const fn = s1.rafQueue.shift();
      fn(Date.now());
    }
    assert.deepEqual(
      s1.callLog.map((c) => (c.type === 'pick' ? `pick:${c.value}` : `model:${c.opt.value}`)),
      ['pick:1427', 'model:1537'],
      'syncOrRestoreOrchestratorPlanner must NOT overwrite newly selected Carbon (1427) back to Neon when pick.model lags at 0'
    );

    // Locked trigger guard on exitBtn (and commitPeriodicModelOption): when agent is running, clicking exit closes drawer without mutating host
    s1.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, s1.modelBtn);
    const drawerLocked = s1.body.querySelector('.ag-cs-ps-drawer');
    drawerLocked.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    const exitBtn = drawerLocked.querySelector('[data-ps-orch-action="exit"]');
    assert.ok(exitBtn, 'Exit button present while Orchestrator is active');
    s1.modelBtn.setAttribute('aria-disabled', 'true');
    s1.callLog.length = 0;
    exitBtn.dispatch('click');
    assert.equal(s1.callLog.length, 0, 'Locked model trigger must block exitBtn from calling setSelectedModel');
    assert.equal(s1.sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'Drawer closes on locked trigger');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, s1.sandbox);

    // 2. Restart session directly in unified Orchestrator mode with pick.model === 0 -> restores Carbon (1427) from localStorage
    const s2 = createSession(unifiedOrch, false);
    assert.deepEqual(
      s2.callLog.map((c) => (c.type === 'pick' ? `pick:${c.value}` : `model:${c.opt.value}`)),
      ['pick:1427'],
      'Restart in unified Orchestrator restores saved Carbon (1427) planner despite unified option modelId containing neon'
    );
    assert.equal(s2.fiberProps.orchestratorPick.model, 1427);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, s2.sandbox);

    // 3. Clicking executor settings button invokes host stepHandler.openSetting({ settingId: 'orchestratorExecutorModel' })
    const s3 = createSession(neonHigh, false);
    s3.fiberProps.orchestratorExecutors = [
      { label: 'Gemini Helium (High)', value: 1521, disabled: false, modelId: 'gemini-4-helium-high' },
    ];
    const openedSettings = [];
    s3.modelBtn.__reactFiber$test.return = {
      memoizedProps: {
        stepHandler: {
          openSetting(arg) {
            openedSettings.push(arg);
          },
        },
      },
      return: null,
    };
    s3.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, s3.modelBtn);
    const drawer3 = s3.body.querySelector('.ag-cs-ps-drawer');
    drawer3.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    const settingBtn3 = drawer3.querySelector('[data-ps-open-setting="orchestratorExecutorModel"]');
    assert.ok(settingBtn3, 'Executor native settings button rendered');
    settingBtn3.dispatch('click');
    assert.equal(openedSettings.length, 1, 'Calls host stepHandler.openSetting once');
    assert.equal(openedSettings[0]?.settingId, 'orchestratorExecutorModel', 'Calls host stepHandler.openSetting with orchestratorExecutorModel');
    assert.equal(s3.sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false, 'Closes periodic drawer on settings jump');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, s3.sandbox);

    // 4. Without stepHandler.openSetting, falls back safely to URL query navigation
    const s4 = createSession(neonHigh, false);
    s4.fiberProps.orchestratorExecutors = [
      { label: 'Gemini Helium (High)', value: 1521, disabled: false, modelId: 'gemini-4-helium-high' },
    ];
    const pushedUrls = [];
    s4.sandbox.location = { href: 'http://127.0.0.1:2654/c/test-convo', pathname: '/c/test-convo' };
    s4.sandbox.history = {
      pushState(_state, _title, url) {
        pushedUrls.push(String(url));
      },
    };
    s4.sandbox.URL = URL;
    s4.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, s4.modelBtn);
    const drawer4 = s4.body.querySelector('.ag-cs-ps-drawer');
    drawer4.querySelector('[data-ps-tab="orchestrator"]').dispatch('click');
    drawer4.querySelector('[data-ps-open-setting="orchestratorExecutorModel"]').dispatch('click');
    assert.equal(pushedUrls.length, 1, 'Falls back to URL query navigation');
    const fallbackUrl = new URL(pushedUrls[0]);
    assert.equal(fallbackUrl.searchParams.get('settingsOpen'), 'true');
    assert.equal(fallbackUrl.searchParams.get('settingsScreen'), 'Models');
    assert.equal(fallbackUrl.searchParams.get('settingsSection'), 'orchestratorExecutorModel');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, s4.sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
