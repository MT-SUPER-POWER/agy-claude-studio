import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { matchesSelector } from './helpers/mock-dom.mjs';

test('Q&A takeover card, side-question panel, and running tasks clear Clawd mascot without double spacing', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSimple = (node, simple) => {
      let rest = simple.trim();
      if (!rest) return false;
      const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
      if (tagMatch) {
        if (node.tagName !== tagMatch[0].toUpperCase()) return false;
        rest = rest.slice(tagMatch[0].length);
      }
      while (rest.length > 0) {
        if (rest[0] === '#') {
          const m = /^#((?:\\.|[a-zA-Z0-9_-])+)/.exec(rest);
          if (!m || node.id !== m[1].replace(/\\/g, '')) return false;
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
        } else {
          return false;
        }
      }
      return true;
    };
    const matchesChain = (node, selector) =>
      selector.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
        let cur = node.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      clientWidth: 640,
      offsetWidth: 640,
      clientHeight: 40,
      offsetHeight: 40,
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const i = this.parentElement.children.indexOf(this);
        return i >= 0 ? this.parentElement.children[i + 1] || null : null;
      },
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
      addEventListener() {},
      removeEventListener() {},
      getContext() { return null; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 640, bottom: 40, width: 640, height: 40 }; },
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

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const rtcWrap = makeEl('div', { className: 'relative z-10 flex flex-col gap-1 min-h-0' });
  const takeoverWrap = makeEl('div', { className: 'relative z-[1] mb-1 flex flex-col min-h-0' });
  const takeoverCard = makeEl('div', { className: 'agy-takeover-frame', attrs: { 'data-testid': 'interaction-takeover-card' } });
  takeoverWrap.appendChild(takeoverCard);

  const contentsWrap = makeEl('div', { className: 'contents' });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const queuedWrap = makeEl('div', { className: 'relative z-[1] flex flex-col gap-2 w-full hidden-if-empty mb-2' });
  const composerShell = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', className: 'surface-composer' });
  const runningWrap = makeEl('div', { className: 'relative z-[1]' });
  const runningPanel = makeEl('div', { className: 'grid grid-rows-[0fr]', attrs: { 'data-testid': 'running-items-panel' } });
  runningWrap.appendChild(runningPanel);
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(footer);
  composerShell.appendChild(runningWrap);
  composerShell.appendChild(card);
  inputBox.appendChild(queuedWrap);
  inputBox.appendChild(composerShell);
  contentsWrap.appendChild(inputBox);

  rtcWrap.appendChild(takeoverWrap);
  rtcWrap.appendChild(contentsWrap);
  convView.appendChild(rtcWrap);
  body.appendChild(convView);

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
    takeoverWrap.style.setProperty('margin-bottom', '17px');
    queuedWrap.style.setProperty('margin-bottom', '8px');
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');

    // 1. Q&A takeover card alone: wrapper raised by 46px with data-ag-cs-takeover="1"
    assert.equal(takeoverWrap.getAttribute('data-ag-cs-takeover'), '1');
    assert.equal(takeoverWrap.style.getPropertyValue('margin-bottom'), '17px');
    assert.equal(queuedWrap.hasAttribute('data-ag-cs-queued'), false);
    assert.equal(runningWrap.hasAttribute('data-ag-cs-queued'), false);

    // 2. When queued message is also present, queuedWrap takes the 46px clearance and takeoverWrap avoids double spacing
    const queuedItem = makeEl('div', { text: '排队中的消息' });
    queuedWrap.appendChild(queuedItem);
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' });
    assert.equal(queuedWrap.getAttribute('data-ag-cs-queued'), '1');
    assert.equal(queuedWrap.style.getPropertyValue('margin-bottom'), '8px');
    assert.equal(takeoverWrap.hasAttribute('data-ag-cs-takeover'), false);
    assert.equal(takeoverWrap.style.getPropertyValue('margin-bottom'), '17px');

    // 3. When queued clears and side-question-panel sits below takeoverWrap, side-question-panel takes clearance
    queuedItem.remove();
    const sideQ = makeEl('div', { attrs: { 'data-testid': 'side-question-panel' } });
    rtcWrap.insertBefore(sideQ, contentsWrap);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(sideQ.getAttribute('data-ag-cs-takeover'), '1');
    assert.equal(sideQ.style.getPropertyValue('margin-bottom'), '');
    assert.equal(takeoverWrap.hasAttribute('data-ag-cs-takeover'), false);

    // 4. When running-items-panel expands (grid-rows-[1fr]), its wrapper takes the 46px clearance
    runningPanel.className = 'grid grid-rows-[1fr]';
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(runningWrap.getAttribute('data-ag-cs-queued'), '1');
    assert.equal(runningWrap.style.getPropertyValue('margin-bottom'), '');
    assert.equal(sideQ.hasAttribute('data-ag-cs-takeover'), false);
    assert.equal(takeoverWrap.hasAttribute('data-ag-cs-takeover'), false);

    // 5. Turning mascot off clears all takeover/queued clearances cleanly
    runningPanel.className = 'grid grid-rows-[0fr]';
    sideQ.remove();
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'off' });
    assert.equal(takeoverWrap.hasAttribute('data-ag-cs-takeover'), false);
    assert.equal(takeoverWrap.style.getPropertyValue('margin-bottom'), '17px');
    assert.equal(runningWrap.hasAttribute('data-ag-cs-queued'), false);

    // 6. Re-enable crab, verify takeover clearance returns, then verify REMOVE_EXPRESSION tears down cleanly
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(takeoverWrap.getAttribute('data-ag-cs-takeover'), '1');
    assert.equal(takeoverWrap.style.getPropertyValue('margin-bottom'), '17px');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(takeoverWrap.hasAttribute('data-ag-cs-takeover'), false);
    assert.equal(takeoverWrap.style.getPropertyValue('margin-bottom'), '17px');

    const injectedCss = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
    assert.ok(injectedCss.includes('interaction-takeover-card'));
    assert.ok(injectedCss.includes('side-question-panel'));
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('unmountRipple tolerates zero-size .agy-home (field=null) and copy honestly reflects failure and success', async () => {
  const timers = new Set();
  const matchesSel = (node, sel) => {
    if (!node || !sel) return false;
    return sel.split(',').some((p) => {
      const s = p.trim();
      if (!s) return false;
      const parts = s.split(/\s+/);
      const tail = parts[parts.length - 1];
      const matchOne = (el, tok) => {
        if (!el) return false;
        const br = /\[([^\]=]+)(?:="([^"]*)")?\]/.exec(tok);
        const tagPart = tok.split('.')[0].split('[')[0];
        if (tagPart && el.tagName !== tagPart.toUpperCase()) return false;
        const partsDot = tok.split('.');
        for (let i = 1; i < partsDot.length; i++) {
          const cls = partsDot[i].replace(/\[.*$/, '');
          if (cls && !el.classList.contains(cls)) return false;
        }
        if (br) {
          const ok = br[2] === undefined ? el.hasAttribute(br[1]) : el.getAttribute(br[1]) === br[2];
          if (!ok) return false;
        }
        return true;
      };
      if (!matchOne(node, tail)) return false;
      let cur = node.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (cur && !matchOne(cur, parts[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });
  };

  const makeEl = (tag, opts = {}) => {
    const children = [];
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      id: opts.id || '',
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); },
        removeProperty(k) { this._props.delete(k); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      },
      dataset: {},
      textContent: opts.text || '',
      _html: '',
      _href: '',
      clientWidth: opts.clientWidth ?? 0,
      clientHeight: opts.clientHeight ?? 0,
      parentElement: null,
      parentNode: null,
      children,
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const x of String(v || '').split(/\s+/).filter(Boolean)) classes.add(x); },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
      },
      get isConnected() {
        let cur = el;
        while (cur.parentElement) cur = cur.parentElement;
        return cur.tagName === 'HTML';
      },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        for (const m of this._html.matchAll(/data-ctx-act="([^"]+)"/g)) {
          this.appendChild(makeEl('button', { attrs: { 'data-ctx-act': m[1] } }));
        }
      },
      get innerHTML() { return this._html; },
      get href() { return this._href; },
      set href(v) { this._href = String(v); },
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
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      dispatch(ev, p = {}) { for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...p }); },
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
    if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  // Hidden/collapsed zero-size home (.agy-home clientWidth=0, clientHeight=0) -> field remains null
  const home = makeEl('div', { className: 'agy-home', clientWidth: 0, clientHeight: 0 });
  body.appendChild(home);

  const cascadeId = 'mixed-cost-convo-1';
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const box = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(footer);
  box.appendChild(card);
  convView.appendChild(box);
  body.appendChild(convView);

  let clipMode = 'reject';
  const mixedTraj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:00Z' }, step: { case: 'userInput', value: { query: 'Test mixed pricing' } } },
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:05Z' }, step: { case: 'plannerResponse', value: { response: 'One' } } },
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:10Z' }, step: { case: 'plannerResponse', value: { response: 'Two' } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [1],
          metadata: { value: { modelDisplayName: 'Claude Sonnet 4.5', usage: { inputTokens: '10000', outputTokens: '2000', model: 1001 } } },
        },
        {
          stepIndices: [2],
          metadata: { value: { modelDisplayName: 'claude-opus-99.9', usage: { inputTokens: '20000', outputTokens: '3000', model: 1999 } } },
        },
      ],
    },
  };
  const fakeSvc = { async getCascadeTrajectory() { return mixedTraj; } };
  box.__reactFiber$test = {
    memoizedProps: { cascadeId, getCascadeTrajectory: fakeSvc.getCascadeTrajectory },
    dependencies: { firstContext: { memoizedValue: fakeSvc, next: null } },
    return: null,
  };

  const storage = { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } };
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
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: {
      language: 'zh-CN',
      clipboard: {
        writeText: () => (clipMode === 'reject' ? Promise.reject(new Error('Clipboard denied')) : Promise.resolve()),
      },
    },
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
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, homeLayout: 'studio', homeRipple: true, ringMode: 'context' }),
      sandbox
    );
    await new Promise((r) => setTimeout(r, 80));

    // 1. Zero-size ripple mounted with field=null -> turning off homeRipple MUST NOT throw TypeError in unmountRipple()
    assert.ok(home.querySelector('.ag-cs-ripple-host'), 'Expected zero-size ripple host attached');
    assert.doesNotThrow(() => {
      sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, homeLayout: 'studio', homeRipple: false, ringMode: 'context' });
    });
    assert.equal(home.querySelector('.ag-cs-ripple-host'), null);

    // Re-enable zero-size ripple, then REMOVE_EXPRESSION (destroy -> unmountRipple) must also not throw
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, homeLayout: 'studio', homeRipple: true, ringMode: 'context' });
    assert.ok(home.querySelector('.ag-cs-ripple-host'));

    // 2. Statistics remain available without pricing UI.
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.doesNotMatch(pop.innerHTML, /部分参考|Ref\. API|ag-cs-ctx-cost/);
    assert.doesNotMatch(pop.innerHTML, /~\$/);

    // Copy failure/success feedback remains, while the export action is absent.
    assert.equal(pop.querySelector('button[data-ctx-act="export"]'), null);
    const copyBtn = pop.querySelector('button[data-ctx-act="copy"]');
    assert.ok(copyBtn);
    copyBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(copyBtn.textContent, '✕ 失败');
    assert.equal(copyBtn.getAttribute('data-action-state'), 'error');
    clipMode = 'resolve';
    copyBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(copyBtn.textContent, '✓ 已复制');
    assert.equal(copyBtn.getAttribute('data-action-state'), 'ok');

    assert.doesNotThrow(() => {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    });
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('inject expression enters sidecar-lite mode on plugin://swarm-- iframe without CSS, syncs language via refreshConfig, and tears down cleanly', () => {
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;
  const FILTER_SKIP = 3;
  const SHOW_ELEMENT = 1;
  const SHOW_TEXT = 4;

  function makeText(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes: [],
      children: [],
    };
  }

  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagM = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagM) {
      if (node.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=*^$]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(node, sel) {
    if (!node || node.nodeType !== 1) return false;
    return sel.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const childNodes = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes,
      get children() {
        return childNodes.filter((c) => c.nodeType === 1);
      },
      get lastElementChild() {
        const ch = this.children;
        return ch[ch.length - 1] || null;
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      appendChild(n) {
        const item = typeof n === 'string' ? makeText(n) : n;
        item.parentElement = this;
        item.parentNode = this;
        childNodes.push(item);
        return item;
      },
      append(...nodes) {
        for (const n of nodes) this.appendChild(n);
        return this;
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
        if (!this.parentNode) return;
        const idx = this.parentNode.childNodes.indexOf(this);
        if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
        this.isConnected = false;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      matches(sel) {
        return matchesSelector(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (matchesSelector(c, sel)) out.push(c);
              walk(c);
            }
          }
        };
        walk(this);
        return out;
      },
      get textContent() {
        return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        childNodes.length = 0;
        this.appendChild(makeText(v));
      },
    };
    if (opts.text) el.appendChild(makeText(opts.text));
    return el;
  }

  class MockMutationObserver {
    observe() {}
    disconnect() {}
  }

  const html = makeEl('html', { attrs: { lang: 'en' } });
  const head = makeEl('head');
  const body = makeEl('body');
  html.append(head, body);

  const tabBoard = makeEl('button', { text: 'Board' });
  const select = makeEl('select', { id: 'f-agent' });
  const optAll = makeEl('option', { text: 'From anyone' });
  const optCoord = makeEl('option', { text: 'From coordinator' });
  select.append(optAll, optCoord);
  const msgBody = makeEl('div', { className: 'msg-body' });
  const postText = makeEl('p', { text: 'Board' });
  msgBody.append(postText);
  const optOutNode = makeEl('span', { className: 'keep-en', text: 'Board' });
  const termNode = makeEl('button', { text: 'Status' });
  body.append(tabBoard, select, msgBody, optOutNode, termNode);

  const doc = {
    nodeType: 9,
    documentElement: html,
    head,
    body,
    get childNodes() {
      return [html];
    },
    defaultView: { MutationObserver: MockMutationObserver },
    getElementById(id) {
      return html.querySelectorAll(`#${id}`)[0] || null;
    },
    createElement(tag) {
      return makeEl(tag);
    },
    querySelectorAll(sel) {
      return html.querySelectorAll(sel);
    },
    addEventListener() {},
    removeEventListener() {},
    createTreeWalker(root, whatToShow, filter) {
      const list = [];
      const accept = (n) => {
        if (n.nodeType === 1 && !(whatToShow & SHOW_ELEMENT)) return FILTER_SKIP;
        if (n.nodeType === 3 && !(whatToShow & SHOW_TEXT)) return FILTER_SKIP;
        if (filter && typeof filter.acceptNode === 'function') return filter.acceptNode(n);
        return FILTER_ACCEPT;
      };
      const traverse = (node) => {
        for (const ch of node.childNodes) {
          const res = accept(ch);
          if (res === FILTER_REJECT) continue;
          if (res === FILTER_ACCEPT) list.push(ch);
          if (ch.nodeType === 1) traverse(ch);
        }
      };
      traverse(root);
      let idx = -1;
      return {
        currentNode: null,
        nextNode() {
          idx += 1;
          if (idx >= list.length) return false;
          this.currentNode = list[idx];
          return true;
        },
      };
    },
  };

  const sandbox = {
    console,
    document: doc,
    location: { protocol: 'plugin:', href: 'plugin://swarm--swarm_board-42226/?token=test' },
    NodeFilter: { SHOW_ELEMENT, SHOW_TEXT, FILTER_ACCEPT, FILTER_REJECT },
    MutationObserver: MockMutationObserver,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const codeHash = cdp.computeHash(cdp.readRuntimeBundle());
  const injectRes = vm.runInNewContext(
    cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN' }),
    sandbox
  );

  assert.equal(injectRes.status, 'ok');
  assert.equal(doc.getElementById(cdp.STYLE_ID), null, 'sidecar must not inject main style.css');
  assert.equal(sandbox.window.__agClaudeStudio.sidecar, true);
  assert.equal(sandbox.window.__agClaudeStudio.getState().language, 'zh-CN');
  assert.equal(tabBoard.textContent, '看板');
  assert.equal(optAll.textContent, '来自所有人');
  assert.equal(optCoord.textContent, '来自 coordinator');
  assert.equal(postText.textContent, 'Board');

  // Lightweight config sync switches language live in Swarm sidecar
  const refreshRes = vm.runInNewContext(
    cdp.buildConfigScriptExpression(
      { ...cdp.DEFAULT_CONFIG, language: 'ja', translationDepth: 'keep-terms', i18nIgnoreSelectors: ['.keep-en'] },
      codeHash
    ),
    sandbox
  );
  assert.equal(refreshRes.status, 'refreshed');
  assert.equal(sandbox.window.__agClaudeStudio.getState().language, 'ja');
  assert.equal(html.getAttribute('data-ag-cs-lang'), 'ja');
  assert.equal(sandbox.window.__agCsI18n.translationDepth, 'keep-terms');
  assert.equal(tabBoard.textContent, 'ボード');
  assert.equal(optAll.textContent, 'すべての投稿者');
  assert.equal(optCoord.textContent, '送信者: coordinator');
  assert.equal(optOutNode.textContent, 'Board', 'i18nIgnoreSelectors must protect .keep-en');
  assert.equal(termNode.textContent, 'Status', 'keep-terms must preserve technical term');

  // Delta with default language (zh-CN), default depth (full), and default empty selectors restores defaults
  const restoreRes = vm.runInNewContext(
    cdp.buildConfigScriptExpression(
      { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', translationDepth: 'full', i18nIgnoreSelectors: [] },
      codeHash
    ),
    sandbox
  );
  assert.equal(restoreRes.status, 'refreshed');
  assert.equal(doc.getElementById(cdp.STYLE_ID), null, 'sidecar must still not inject main style.css');
  assert.equal(sandbox.window.__agClaudeStudio.getState().language, 'zh-CN');
  assert.equal(html.getAttribute('data-ag-cs-lang'), 'zh-CN');
  assert.equal(sandbox.window.__agCsI18n.translationDepth, 'full');
  assert.equal(tabBoard.textContent, '看板');
  assert.equal(optAll.textContent, '来自所有人');
  assert.equal(optCoord.textContent, '来自 coordinator');
  assert.equal(optOutNode.textContent, '看板', 'clearing i18nIgnoreSelectors back to [] must resume translation');
  assert.equal(termNode.textContent, '状态', 'restoring translationDepth=full must translate technical term');

  // Remove expression restores DOM text and cleans globals
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  assert.equal(tabBoard.textContent, 'Board');
  assert.equal(optAll.textContent, 'From anyone');
  assert.equal(optCoord.textContent, 'From coordinator');
  assert.equal(optOutNode.textContent, 'Board');
  assert.equal(termNode.textContent, 'Status');
  assert.equal(html.getAttribute('lang'), 'en');
  assert.equal(sandbox.window.__agClaudeStudio, undefined);
  assert.equal(sandbox.globalThis.__agCsSidecarCore, undefined);
});

test('syncCrab falls back to scoped DOM running signal when trajectory cache lags and ignores other panes', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSimple = (node, simple) => {
      let rest = simple.trim();
      if (!rest) return false;
      const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
      if (tagMatch) {
        if (node.tagName !== tagMatch[0].toUpperCase()) return false;
        rest = rest.slice(tagMatch[0].length);
      }
      while (rest.length > 0) {
        if (rest[0] === '#') {
          const m = /^#((?:\\.|[a-zA-Z0-9_-])+)/.exec(rest);
          if (!m || node.id !== m[1].replace(/\\/g, '')) return false;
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
        } else {
          return false;
        }
      }
      return true;
    };
    const matchesChain = (node, selector) =>
      selector.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
        let cur = node.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      clientWidth: 640,
      offsetWidth: 640,
      clientHeight: 40,
      offsetHeight: 40,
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
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener() {},
      removeEventListener() {},
      getContext() { return null; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 640, bottom: 40, width: 640, height: 40 }; },
      animate(keyframes) {
        const effect = {
          keyframes,
          setKeyframes(next) { this.keyframes = next; },
          updateTiming(next) { this.duration = next.duration; },
        };
        this.animation = { effect, cancel() {}, finished: Promise.resolve() };
        return this.animation;
      },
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

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  // Primary conversation pane (idle initially, no cached trajectory)
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-main' } });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const composerShell = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', className: 'surface-composer' });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(footer);
  composerShell.appendChild(card);
  inputBox.appendChild(composerShell);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  // Unrelated sibling conversation pane that IS running
  const otherView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'conv-other' } });
  const otherRunningPanel = makeEl('div', { className: 'grid grid-rows-[1fr]', attrs: { 'data-testid': 'running-items-panel' } });
  const otherInput = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const otherStop = makeEl('button', { attrs: { 'data-testid': 'stop-button', 'aria-label': 'Stop' } });
  otherInput.appendChild(otherStop);
  otherView.appendChild(otherRunningPanel);
  otherView.appendChild(otherInput);
  body.appendChild(otherView);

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

  let fakeNow = 1_700_000_000_000;
  const FakeDate = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() { return fakeNow; }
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
    requestAnimationFrame: (fn) => setTimeout(() => fn(fakeNow), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => fakeNow },
    Math, Date: FakeDate, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');

    const crab = card.querySelector('.ag-cs-crab');
    assert.ok(crab, 'crab should mount on primary conversation card');
    // 1. Sibling pane running must NOT trigger thinking on the idle primary conversation
    assert.equal(crab.getAttribute('data-animation'), 'idle');

    // A non-generation Cancel inside the same composer is not evidence.
    const cancelDraft = makeEl('button', { attrs: { 'data-testid': 'cancel-draft-edit', 'aria-label': 'Cancel editing' } });
    footer.appendChild(cancelDraft);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'idle', 'unrelated composer Cancel');
    cancelDraft.remove();

    // Even exact stop controls will not count under another composer or a plugin.
    const nestedInput = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    nestedInput.appendChild(makeEl('button', { attrs: { 'data-testid': 'input-cancel-button' } }));
    convView.appendChild(nestedInput);
    const plugin = makeEl('div', { className: 'ag-cs-pinned-dock' });
    plugin.appendChild(makeEl('button', { attrs: { 'data-testid': 'stop-button' } }));
    footer.appendChild(plugin);
    const nestedPanel = makeEl('div', { className: 'grid grid-rows-[1fr]', attrs: { 'data-testid': 'running-items-panel' } });
    convView.appendChild(nestedPanel);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'idle', 'nested composer, child panel and plugin do not own this run');
    plugin.remove();
    nestedInput.remove();
    nestedPanel.remove();

    const hiddenStop = makeEl('button', { attrs: { 'data-testid': 'input-cancel-button', 'aria-hidden': 'true' } });
    footer.appendChild(hiddenStop);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'idle', 'hidden native cancel');
    hiddenStop.remove();
    const disabledStop = makeEl('button', { attrs: { 'data-testid': 'stop-button', 'aria-disabled': 'true' } });
    footer.appendChild(disabledStop);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'idle', 'disabled native stop');
    disabledStop.remove();

    // A locale-independent native control remains sufficient when the cache lags.
    const stopBtn = makeEl('button', { attrs: { 'data-testid': 'input-cancel-button', 'aria-label': '生成を停止' } });
    footer.appendChild(stopBtn);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'thinking');

    // Switching skins mid-animation updates both layers without replacing the player.
    const strip = crab.querySelector('.ag-cs-crab-strip');
    const animation = strip.animation;
    const changeSkin = (mascot, urls) => {
      const result = vm.runInNewContext(cdp.buildRefreshExpression({ ...cdp.DEFAULT_CONFIG, mascot }), sandbox);
      assert.equal(result.status, 'refreshed');
      assert.equal(card.querySelectorAll('.ag-cs-crab').length, 1);
      assert.equal(card.querySelector('.ag-cs-crab-strip'), strip);
      assert.equal(strip.animation, animation);
      assert.equal(animation.effect.duration, sandbox.__agCsCrabAssets.CRAB_SHEETS.thinking.frames * 80);
      const sheet = { box: urls.box || sandbox.__agCsCrabAssets.CRAB_SHEETS.thinking.box };
      assert.equal(animation.effect.keyframes[9].transform, sandbox.__agCsMascotCore.frameOffset(sheet, 9, 1));
      assert.equal(crab.getAttribute('data-mascot'), mascot);
      assert.equal(crab.getAttribute('data-animation'), 'thinking');
      assert.equal(crab.style.getPropertyValue('--ag-cs-mascot-sheet'), `url("${urls.body}")`);
      assert.equal(crab.style.getPropertyValue('--ag-cs-crab-ink'), `url("${urls.ink}")`);
    };
    changeSkin('gemini', sandbox.__agCsGeminiMascotAssets.thinking);
    changeSkin('crab', sandbox.__agCsCrabAssets.CRAB_SHEET_URLS.thinking);

    // A DOM-only falling edge could be cancellation; don't claim a completion.
    fakeNow += 1200;
    stopBtn.remove();
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'idle');

    // React may reuse the very same card for another conversation. Reset its
    // stage even within the minimum hold time for the old thinking animation.
    footer.appendChild(stopBtn);
    fakeNow += 1200;
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(crab.getAttribute('data-animation'), 'thinking');
    convView.setAttribute('data-cascade-id', 'conv-replacement');
    stopBtn.remove();
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    const replacement = card.querySelector('.ag-cs-crab');
    assert.equal(replacement, crab, 'the owned node is reused, but animation state is not');
    assert.equal(replacement.getAttribute('data-animation'), 'idle');

    // Disable/re-enable, then destroy: no old animation state survives.
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'off' });
    assert.equal(card.querySelector('.ag-cs-crab'), null);
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    assert.equal(card.querySelector('.ag-cs-crab').getAttribute('data-animation'), 'idle');

    // Clean teardown while Gemini is active
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' });
    assert.equal(card.querySelector('.ag-cs-crab').getAttribute('data-mascot'), 'gemini');
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(sandbox.__agCsGeminiMascotAssets, undefined);
    assert.equal(card.hasAttribute('data-ag-cs-crab-anchor'), false);
    assert.equal(card.querySelector('.ag-cs-crab'), null);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('holiday pixel Santa hat follows official window, mounts on Clawd & Gemini without dismissing on click, and avoids lifting host holiday hat', async () => {
  const mascotCore = (await import('../src/mascot-core.js')).default;
  // 1. Pure date window matches Antigravity official window (Dec 2026 + Jan 1, 2027)
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2026, 10, 30, 23, 59)), false, 'Nov 30 2026 is before window');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2026, 11, 1, 0, 0)), true, 'Dec 1 2026 starts window');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2026, 11, 25, 9, 30)), true, 'Christmas Day 2026 is inside window');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2026, 11, 31, 23, 59)), true, 'Dec 31 2026 is inside window');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2027, 0, 1, 12, 0)), true, 'Jan 1 2027 is inside window');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2027, 0, 2, 0, 0)), false, 'Jan 2 2027 retires holiday hat');
  assert.equal(mascotCore.isHolidayHatSeason(new Date(2027, 11, 25, 9, 0)), false, 'Dec 2027 follows exact 2026/2027 official window');
  assert.equal(mascotCore.isHolidayHatSeason('invalid-date'), false, 'Invalid date returns false');

  // 2. Runtime mount, click interaction (never disappears), skin switch, date retirement, and host hat clearance
  const timers = new Set();
  const makeEl = (tag, { id = '', className = '', attrs = {}, text = '' } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const styles = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      parentElement: null,
      children: [],
      textContent: text,
      _innerHTML: '',
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) {
        this._innerHTML = String(v || '');
        if (this._innerHTML.includes('<svg')) {
          this.children = [];
          const svg = makeEl('svg', { className: 'ag-cs-crab-hat-svg' });
          this.appendChild(svg);
        }
      },
      get childElementCount() { return this.children.length; },
      get firstElementChild() { return this.children[0] || null; },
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
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      getAttributeNames: () => [...attrMap.keys()],
      setAttribute: (k, v) => { attrMap.set(k, String(v)); },
      removeAttribute: (k) => { attrMap.delete(k); },
      hasAttribute: (k) => attrMap.has(k),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 760, height: 120, right: 760, bottom: 120 }),
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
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
      dispatch(ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) fn({ stopPropagation() {}, preventDefault() {}, ...payload });
      },
      animate(keyframes, timing) {
        const anim = {
          keyframes,
          timing,
          playState: 'running',
          cancelled: false,
          effect: {
            keyframes,
            duration: timing?.duration,
            setKeyframes(kf) { this.keyframes = kf; },
            updateTiming(t) { if (t?.duration !== undefined) this.duration = t.duration; },
          },
          cancel() { this.cancelled = true; this.playState = 'idle'; },
          pause() { this.playState = 'paused'; },
          play() { this.playState = 'running'; },
          finished: new Promise(() => {}),
        };
        this.lastAnim = anim;
        return anim;
      },
      matches(sel) {
        return matchesSelector(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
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

  let fakeNow = new Date(2026, 11, 25, 9, 30, 0).getTime();
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() { return fakeNow; }
  }

  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body'));
  const convView = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'holiday-test-1' } }));
  const inputBox = convView.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  // Native Antigravity holiday hat wrapper above composer shell
  const hostHatHost = inputBox.appendChild(makeEl('div', { className: 'relative w-full' }));
  hostHatHost.appendChild(makeEl('button', { attrs: { 'data-testid': 'holiday-hat-button' } }));
  const hostHatCardWrap = hostHatHost.appendChild(makeEl('div', { attrs: { 'data-testid': 'holiday-hat-card-wrapper', 'data-open': 'false' } }));
  const shell = inputBox.appendChild(makeEl('div', { id: 'antigravity.agentSidePanelInputBox', className: 'surface-composer' }));
  const card = shell.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));

  const doc = {
    documentElement: docEl,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Holiday Mascot Test',
    getElementById: () => null,
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    createElement: (t) => makeEl(t),
    addEventListener() {},
    removeEventListener() {},
  };

  const observers = [];
  const sandbox = {
    document: doc,
    location: { href: 'http://127.0.0.1:2234/c/holiday-test-1', protocol: 'http:', hostname: '127.0.0.1', pathname: '/c/holiday-test-1' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.opts = null; observers.push(this); }
      observe(_target, opts) { this.opts = opts; }
      disconnect() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => setTimeout(() => fn(fakeNow), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => fakeNow },
    Math, Date: FakeDate, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' }), sandbox);
    assert.equal(res.status, 'ok');

    // Host holiday hat wrapper must NOT receive data-ag-cs-queued="1" (prevents 46px upward jump)
    assert.equal(hostHatHost.hasAttribute('data-ag-cs-queued'), false, 'Host holiday hat wrapper must never be tagged data-ag-cs-queued');
    assert.equal(inputBox.hasAttribute('data-ag-cs-crab-tucked'), false, 'Mascot stays visible while host holiday drawer is closed');

    // Mascot wears our pixel Santa hat on Gemini
    const crab = card.querySelector('.ag-cs-crab');
    assert.ok(crab, 'Gemini mascot should mount');
    assert.equal(crab.getAttribute('data-mascot'), 'gemini');
    assert.equal(crab.getAttribute('data-holiday-hat'), '1');
    const hat = crab.querySelector('.ag-cs-crab-hat');
    assert.ok(hat, 'Pixel Santa hat should mount inside Gemini mascot during Dec 2026');

    // Clicking the hat plays hop + festive burst + happy reaction and NEVER dismisses the hat
    hat.dispatch('click');
    assert.equal(crab.querySelector('.ag-cs-crab-hat'), hat, 'Clicking mascot hat must never remove it');
    assert.equal(crab.getAttribute('data-animation'), 'happy', 'Clicking hat cheers up mascot');
    assert.ok(crab.querySelector('.ag-cs-crab-hat-burst'), 'Clicking hat spawns festive emoji burst');
    assert.ok(hat.firstElementChild.lastAnim, 'Clicking hat animates the SVG');
    assert.ok(hat.lastAnim, 'Hat container runs frame-locked steps(1) animation synced with sprite');
    assert.equal(hat.lastAnim.effect.keyframes[0].transform, 'translate(0px, 0px) rotate(0deg)');
    assert.equal(hat.lastAnim.effect.keyframes[3].transform, 'translate(0px, -16px) rotate(-8deg)', 'Gemini happy jump peak tracks -16px');
    assert.equal(hat.lastAnim.effect.keyframes[6].transform, 'translate(0px, 2px) rotate(2deg)', 'Gemini happy landing squash tracks +2px');

    // Switching to Clawd keeps the same Santa hat worn and updates frame track in-place
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'crab' });
    assert.equal(crab.getAttribute('data-mascot'), 'crab');
    assert.equal(crab.querySelector('.ag-cs-crab-hat'), hat, 'Clawd also wears the Santa hat');
    assert.equal(hat.lastAnim.effect.keyframes[3].transform, 'translate(0px, -10px) rotate(-6deg)', 'Clawd happy jump peak tracks -10px');

    // Opening Antigravity's native holiday drawer via data-open mutation triggers MutationObserver directly (no manual refresh)
    const mainObserver = observers.find((o) => Array.isArray(o.opts?.attributeFilter) && o.opts.attributeFilter.includes('aria-expanded'));
    assert.ok(mainObserver, 'Main MutationObserver should be registered');
    assert.ok(mainObserver.opts.attributeFilter.includes('data-open'), 'Main MutationObserver attributeFilter must include data-open');
    fakeNow += 500;
    hostHatCardWrap.setAttribute('data-open', 'true');
    mainObserver.cb([{ type: 'attributes', attributeName: 'data-open', target: hostHatCardWrap }]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(inputBox.getAttribute('data-ag-cs-crab-tucked'), '1', 'Mascot tucks away via observer when native holiday card opens');
    fakeNow += 500;
    hostHatCardWrap.setAttribute('data-open', 'false');
    mainObserver.cb([{ type: 'attributes', attributeName: 'data-open', target: hostHatCardWrap }]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(inputBox.hasAttribute('data-ag-cs-crab-tucked'), false, 'Mascot reappears via observer when native holiday card closes');

    // Even if native host hat is completely removed (after user clicks Got it), mascot hat stays on
    hostHatHost.remove();
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' });
    assert.equal(crab.querySelector('.ag-cs-crab-hat'), hat, 'Mascot hat persists after native host hat is dismissed');

    // Advancing clock past Jan 1, 2027 automatically retires the holiday hat
    fakeNow = new Date(2027, 0, 2, 0, 5, 0).getTime();
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' });
    assert.equal(crab.querySelector('.ag-cs-crab-hat'), null, 'Holiday hat auto-retires on Jan 2, 2027');
    assert.equal(crab.hasAttribute('data-holiday-hat'), false);

    // Turning back to Dec 25 and running REMOVE_EXPRESSION cleans everything cleanly
    fakeNow = new Date(2026, 11, 25, 10, 0, 0).getTime();
    sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, mascot: 'gemini' });
    assert.ok(crab.querySelector('.ag-cs-crab-hat'));
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(card.querySelector('.ag-cs-crab'), null);
    assert.equal(card.querySelector('.ag-cs-crab-hat'), null);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
