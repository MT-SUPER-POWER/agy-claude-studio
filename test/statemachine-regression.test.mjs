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
const quotaRetryCore = require('../src/quota-retry-core.js');


function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sm-'));
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(turns = 8) {
  let p = Promise.resolve();
  for (let i = 0; i < turns; i += 1) {
    p = p.then(() => {});
  }
  return p;
}

// ── Shared Full Runtime DOM Simulation Harness (Fake Clock + Fake Timers) ───

function createSimulatedRuntimeEnv({
  language = 'zh-CN',
  cascadeId = '11111111-1111-4111-8111-111111111111',
  initialNow = 1_700_000_000_000,
  onExecCommand = null,
  hasFocus = true,
  extraConfig = {},
  fetchImpl = null,
  bindingImpl = null,
} = {}) {
  let fakeNow = initialNow;
  let nextTimerId = 1;
  let docHasFocus = Boolean(hasFocus);
  const timers = new Map();
  const docListeners = new Map();
  const execCommands = [];
  const storageMap = new Map();
  const sessionMap = new Map();
  const sessionSetCalls = [];

  function addTimer(fn, delay, isInterval) {
    const id = nextTimerId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { id, fn, delay: ms, nextAt: fakeNow + ms, isInterval });
    return id;
  }

  function removeTimer(id) {
    timers.delete(id);
  }

  function countActiveIntervals() {
    let n = 0;
    for (const t of timers.values()) {
      if (t.isInterval && t.delay === 1000) n += 1;
    }
    return n;
  }

  function advanceMs(ms) {
    const endAt = fakeNow + ms;
    let guard = 0;
    while (guard < 5000) {
      guard += 1;
      let next = null;
      for (const t of timers.values()) {
        if (t.nextAt <= endAt && (!next || t.nextAt < next.nextAt)) {
          next = t;
        }
      }
      if (!next) break;
      fakeNow = next.nextAt;
      if (next.isInterval) {
        next.nextAt = fakeNow + Math.max(1, next.delay);
      } else {
        timers.delete(next.id);
      }
      next.fn();
    }
    fakeNow = endAt;
  }

  function matchesSingleSelector(el, sel, scopeRoot = null) {
    if (!el || el.nodeType !== 1) return false;
    let s = sel.trim();
    if (!s) return false;
    if (s.startsWith(':scope >')) {
      if (!scopeRoot || el.parentElement !== scopeRoot) return false;
      s = s.slice(':scope >'.length).trim();
    }
    if (s.includes('>')) {
      const parts = s.split('>').map((p) => p.trim()).filter(Boolean);
      const last = parts[parts.length - 1];
      if (!matchesSingleSelector(el, last, scopeRoot)) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchesSingleSelector(cur, parts[i], scopeRoot)) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      const last = parts[parts.length - 1];
      if (!matchesSingleSelector(el, last, scopeRoot)) return false;
      let anc = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        let found = false;
        while (anc) {
          if (matchesSingleSelector(anc, parts[i], scopeRoot)) {
            found = true;
            anc = anc.parentElement;
            break;
          }
          anc = anc.parentElement;
        }
        if (!found) return false;
      }
      return true;
    }
    let rem = s;
    const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName !== tagM[1].toUpperCase()) return false;
      rem = rem.slice(tagM[0].length);
    }
    while (rem.length) {
      if (rem[0] === '#') {
        const m = rem.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || el.id !== m[1]) return false;
        rem = rem.slice(m[0].length);
      } else if (rem[0] === '.') {
        const m = rem.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !el.classList.contains(m[1])) return false;
        rem = rem.slice(m[0].length);
      } else if (rem[0] === '[') {
        const m = rem.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] !== undefined ? val !== m[2] : val === null) return false;
        rem = rem.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(el, selector, scopeRoot = null) {
    return String(selector || '')
      .split(',')
      .some((part) => matchesSingleSelector(el, part, scopeRoot));
  }

  function collectAll(root, selector, out = [], scopeRoot = root) {
    for (const ch of root.children) {
      if (ch.nodeType === 1) {
        if (matchesSelector(ch, selector, scopeRoot)) out.push(ch);
        collectAll(ch, selector, out, scopeRoot);
      }
    }
    return out;
  }

  function makeTextNode(text = '') {
    return {
      nodeType: 3,
      nodeValue: String(text),
      get textContent() { return this.nodeValue; },
      set textContent(v) { this.nodeValue = String(v ?? ''); },
      parentElement: null,
      get parentNode() { return this.parentElement; },
      children: [],
      childNodes: [],
      get isConnected() {
        let cur = this.parentElement;
        while (cur) {
          if (cur === doc.documentElement) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.childNodes.indexOf(this);
          if (i >= 0) this.parentElement.childNodes.splice(i, 1);
          this.parentElement = null;
        }
      },
    };
  }

  function makeEl(tag, { className = '', id = '', text = '', attrs = {}, style = {} } = {}) {
    const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    const listeners = new Map();
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    let textVal = String(text || '');
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      type: attrs.type || '',
      checked: false,
      disabled: false,
      hidden: false,
      clicks: 0,
      innerHTML: '',
      style: { ...style },
      children: [],
      childNodes: [],
      parentElement: null,
      get parentNode() { return this.parentElement; },
      get childElementCount() { return this.children.length; },
      get firstChild() { return this.childNodes[0] || this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      focus() { doc.activeElement = this; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
      },
      get nextElementSibling() { return this.nextSibling; },
      matches(selector) { return matchesSelector(this, selector); },
      get previousElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx > 0 ? this.parentElement.children[idx - 1] : null;
      },
      get textContent() {
        if (this.childNodes.length === 0) return textVal;
        return (textVal ? textVal : '') + this.childNodes.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        textVal = String(v ?? '');
        for (const ch of this.childNodes) ch.parentElement = null;
        this.childNodes = [];
        this.children = [];
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add(...cs) { for (const c of cs) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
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
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.documentElement) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k === 'disabled') this.disabled = true;
      },
      getAttribute(k) {
        if (k === 'id') return this.id || null;
        if (k === 'class') return this.className || null;
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      hasAttribute(k) {
        return this.getAttribute(k) !== null;
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'disabled') this.disabled = false;
      },
      appendChild(child) {
        if (child.parentElement) {
          const ci = child.parentElement.childNodes.indexOf(child);
          if (ci >= 0) child.parentElement.childNodes.splice(ci, 1);
          const ei = child.parentElement.children.indexOf(child);
          if (ei >= 0) child.parentElement.children.splice(ei, 1);
        }
        child.parentElement = this;
        this.childNodes.push(child);
        if (child.nodeType === 1) this.children.push(child);
        return child;
      },
      append(...nodes) {
        for (const n of nodes) {
          this.appendChild(typeof n === 'string' ? makeTextNode(n) : n);
        }
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) {
          const ci = child.parentElement.childNodes.indexOf(child);
          if (ci >= 0) child.parentElement.childNodes.splice(ci, 1);
          const ei = child.parentElement.children.indexOf(child);
          if (ei >= 0) child.parentElement.children.splice(ei, 1);
        }
        child.parentElement = this;
        const cIdx = this.childNodes.indexOf(ref);
        if (cIdx >= 0) this.childNodes.splice(cIdx, 0, child);
        else this.childNodes.push(child);
        if (child.nodeType === 1) {
          const eIdx = this.children.indexOf(ref);
          if (eIdx >= 0) this.children.splice(eIdx, 0, child);
          else this.children.push(child);
        }
        return child;
      },
      remove() {
        if (this.parentElement) {
          const ci = this.parentElement.childNodes.indexOf(this);
          if (ci >= 0) this.parentElement.childNodes.splice(ci, 1);
          const ei = this.parentElement.children.indexOf(this);
          if (ei >= 0) this.parentElement.children.splice(ei, 1);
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
      closest(selector) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, selector)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(selector) {
        return collectAll(this, selector, [], this);
      },
      querySelector(selector) {
        return collectAll(this, selector, [], this)[0] || null;
      },
      getElementsByTagName(t) {
        const up = String(t || '').toUpperCase();
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.tagName === up) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev) {
        const event = ev || {};
        if (!event.target) event.target = this;
        if (typeof event.stopPropagation !== 'function') event.stopPropagation = () => { event._stopped = true; };
        if (typeof event.preventDefault !== 'function') event.preventDefault = () => { event.defaultPrevented = true; };
        if (docListeners.has(event.type)) {
          for (const fn of Array.from(docListeners.get(event.type))) {
            if (fn._capture) fn(event);
          }
        }
        if (listeners.has(event.type)) {
          for (const fn of Array.from(listeners.get(event.type))) fn(event);
        }
        if (!event._stopped && docListeners.has(event.type)) {
          for (const fn of Array.from(docListeners.get(event.type))) {
            if (!fn._capture) fn(event);
          }
        }
        return !event.defaultPrevented;
      },
      click() {
        if (this.disabled) return;
        this.clicks += 1;
        this.dispatchEvent({ type: 'click', target: this });
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 100, height: 24, right: 100, bottom: 24 };
      },
    };
    return el;
  }

  const documentElement = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  let activeStoreCid = cascadeId;
  const fakeStore = {
    getState: () => ({
      activeConversationId: activeStoreCid,
      conversations: activeStoreCid ? { [activeStoreCid]: { id: activeStoreCid } } : {},
    }),
    subscribe: () => () => {},
  };

  const doc = {
    readyState: 'complete',
    documentElement,
    head,
    body,
    activeElement: null,
    hasFocus: () => docHasFocus,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => makeTextNode(t),
    createRange: () => ({
      selectNodeContents() {},
      collapse() {},
    }),
    getElementById: (id) => collectAll(documentElement, `#${id}`)[0] || null,
    querySelectorAll: (sel) => collectAll(documentElement, sel, [], documentElement),
    querySelector: (sel) => collectAll(documentElement, sel, [], documentElement)[0] || null,
    addEventListener(type, fn, capture) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      fn._capture = Boolean(capture);
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    execCommand(cmd, _ui, val) {
      execCommands.push({ cmd, val, activeElement: doc.activeElement });
      if (typeof onExecCommand === 'function') {
        return Boolean(onExecCommand(cmd, val, doc.activeElement));
      }
      return false;
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() { return fakeNow; }
  }

  class FakeInputEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.data = init.data ?? null;
      this.inputType = init.inputType || '';
      this.defaultPrevented = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
  }

  class FakeKeyboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.key = init.key || '';
      this.code = init.code || '';
      this.keyCode = init.keyCode || 0;
      this.which = init.which || 0;
      this.shiftKey = Boolean(init.shiftKey);
      this.isComposing = Boolean(init.isComposing);
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.defaultPrevented = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
  }

  const sandbox = {
    Date: FakeDate,
    InputEvent: FakeInputEvent,
    KeyboardEvent: FakeKeyboardEvent,
    AbortController,
    performance: { now: () => fakeNow },
    console,
    setTimeout: (fn, ms) => addTimer(fn, ms, false),
    clearTimeout: (id) => removeTimer(id),
    setInterval: (fn, ms) => addTimer(fn, ms, true),
    clearInterval: (id) => removeTimer(id),
    requestAnimationFrame: (fn) => addTimer(fn, 16, false),
    cancelAnimationFrame: (id) => removeTimer(id),
    document: doc,
    location: { pathname: `/conversation/${cascadeId}`, href: `http://localhost/conversation/${cascadeId}` },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
      setItem: (k, v) => {
        sessionSetCalls.push({ key: k, value: String(v) });
        sessionMap.set(k, String(v));
      },
      removeItem: (k) => sessionMap.delete(k),
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    getComputedStyle: (el) => ({
      display: el?.style?.display || 'block',
      visibility: el?.style?.visibility || 'visible',
      color: 'rgb(240, 238, 230)',
      backgroundColor: 'rgb(24, 24, 24)',
    }),
    getSelection: () => ({
      removeAllRanges() {},
      addRange() {},
    }),
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    fetch: fetchImpl || (async () => { throw new Error('unexpected_fetch'); }),
    __REDUX_STORE__: fakeStore,
    innerWidth: 1400,
    innerHeight: 900,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (typeof bindingImpl === 'function') {
    sandbox.__agClaudeStudioSetting = bindingImpl;
  }

  function inject(cfgOverrides = {}) {
    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      language,
      mascot: 'none',
      homeRipple: 'off',
      quotaAutoRetry: true,
      ...extraConfig,
      ...cfgOverrides,
    };
    const expr = cdp.buildInjectExpression(cfg);
    vm.runInNewContext(expr, sandbox, { filename: 'ui-runtime-sm.js' });
  }

  function remove() {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox, { filename: 'remove-sm.js' });
  }

  function triggerSync() {
    sandbox.window.__agClaudeStudio?.refreshConfig?.();
  }

  return {
    sandbox,
    doc,
    body,
    makeEl,
    makeTextNode,
    inject,
    remove,
    triggerSync,
    advanceMs,
    countActiveIntervals,
    execCommands,
    sessionMap,
    sessionSetCalls,
    getNow: () => fakeNow,
    setStoreCascadeId: (id) => { activeStoreCid = id; },
    setDocFocus: (v) => { docHasFocus = Boolean(v); },
  };
}

// Fake the watcher's acknowledgement + result protocol. No network or provider required.
function createThoughtBridgeEnv(options = {}) {
  const requests = [];
  const env = createSimulatedRuntimeEnv({
    ...options,
    bindingImpl(raw) {
      const msg = JSON.parse(raw);
      if (msg.action !== 'translateText') return;
      requests.push(msg);
      env.sandbox.window.__agClaudeStudio.onAiTranslateResult({ requestId: msg.requestId, ack: true });
    },
  });
  return {
    ...env, requests,
    reply(index, result) {
      env.sandbox.window.__agClaudeStudio.onAiTranslateResult({ requestId: requests[index].requestId, ...result });
    },
  };
}

function buildThoughtBlock(env, { triggerText = 'Thought for 3s', thoughtText = 'Analyzing the architecture carefully.' } = {}) {
  const wrap = env.makeEl('div', { className: 'thought-container' });
  const triggerBtn = env.makeEl('button', {
    attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' },
    text: triggerText,
  });
  const scrollWrap = env.makeEl('div', { className: 'overflow-y-auto' });
  const mdRoot = env.makeEl('div', { attrs: { 'data-markdown-root': '1' } });
  const p = env.makeEl('p', { text: thoughtText });
  mdRoot.appendChild(p);
  scrollWrap.appendChild(mdRoot);
  wrap.appendChild(triggerBtn);
  wrap.appendChild(scrollWrap);
  env.body.appendChild(wrap);
  return { wrap, triggerBtn, scrollWrap, mdRoot, p };
}

function buildTypeABanner(env, view, { bannerText = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1m.' } = {}) {
  const banner = env.makeEl('div', { className: 'quota-error-banner' });
  const msg = env.makeEl('div', { text: bannerText });
  const actions = env.makeEl('div', { className: 'quota-actions' });
  const retryBtn = env.makeEl('button', { text: 'Retry' });
  const upgradeBtn = env.makeEl('button', { text: 'Upgrade' });
  actions.appendChild(retryBtn);
  actions.appendChild(upgradeBtn);
  banner.appendChild(msg);
  banner.appendChild(actions);
  view.appendChild(banner);
  return { banner, msg, actions, retryBtn, upgradeBtn };
}

function buildTypeAConversation(env, {
  cascadeId = '11111111-1111-4111-8111-111111111111',
  bannerText = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1m.',
} = {}) {
  const view = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const stepRows = env.makeEl('div', { attrs: { 'data-step-rows': 'true' } });
  view.appendChild(stepRows);
  const { banner, msg, actions, retryBtn, upgradeBtn } = buildTypeABanner(env, view, { bannerText });
  env.body.appendChild(view);
  return { view, stepRows, banner, msg, actions, retryBtn, upgradeBtn };
}

function buildTypeBConversation(env, {
  cascadeId = '11111111-1111-4111-8111-111111111111',
  bodyText = "Your plan's baseline quota will refresh on 2026/12/3 17:01:00. To continue using this model now, enable AI Credit overages.",
} = {}) {
  const view = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const stepRows = env.makeEl('div', { attrs: { 'data-step-rows': 'true' } });
  view.appendChild(stepRows);

  const card = env.makeEl('div', { className: 'floating-quota-card' });
  const header = env.makeEl('div', { className: 'quota-card-header' });
  header.appendChild(env.makeEl('span', { text: '已达到基础模型配额上限' }));
  const closeBtn = env.makeEl('button', { attrs: { 'aria-label': 'Close' }, text: '×' });
  header.appendChild(closeBtn);
  const bodyEl = env.makeEl('p', { text: bodyText });
  const actionRow = env.makeEl('div', { className: 'quota-card-actions' });
  const viewPlansBtn = env.makeEl('button', { text: 'View plans' });
  const enableOveragesBtn = env.makeEl('button', { text: 'Enable overages' });
  actionRow.appendChild(viewPlansBtn);
  actionRow.appendChild(enableOveragesBtn);
  card.appendChild(header);
  card.appendChild(bodyEl);
  card.appendChild(actionRow);

  const inputBox = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const composerCard = env.makeEl('div', { className: 'surface-composer-card' });
  const editor = env.makeEl('div', {
    attrs: { 'data-lexical-editor': 'true', contenteditable: 'true' },
  });
  const sendBtn = env.makeEl('button', {
    attrs: { 'data-testid': 'send-button', type: 'submit', 'aria-label': 'Send' },
    style: { display: 'none' },
  });
  const voiceBtn = env.makeEl('button', {
    attrs: { 'data-testid': 'voice-start-button', 'aria-label': 'Voice' },
  });
  composerCard.appendChild(editor);
  composerCard.appendChild(voiceBtn);
  composerCard.appendChild(sendBtn);
  inputBox.appendChild(composerCard);

  view.appendChild(card);
  view.appendChild(inputBox);
  env.body.appendChild(view);

  return { view, stepRows, card, closeBtn, bodyEl, actionRow, inputBox, composerCard, editor, sendBtn, voiceBtn };
}

test('a thought trigger never adopts adjacent reply lists as a step body or translation source', async () => {
  const requests = [];
  const env = createSimulatedRuntimeEnv({
    extraConfig: { thoughtTranslate: true, thoughtAutoTranslate: false, stepTimelineStyle: 'card' },
    bindingImpl: (raw) => {
      const msg = JSON.parse(raw);
      if (msg.action === 'translateText') requests.push(msg.text);
    },
  });
  const thought = buildThoughtBlock(env);
  // Thought Markdown can have the same typography as final replies; the dedicated
  // scroll panel following its trigger, not the CSS classes alone, identifies it.
  thought.mdRoot.classList.add('select-text', 'md-divider-spacing');
  const response = env.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });
  env.body.appendChild(response);
  response.appendChild(thought.wrap); // A dedicated thought card can still live inside a message.
  const directThought = buildThoughtBlock(env);
  directThought.scrollWrap.appendChild(directThought.p);
  directThought.mdRoot.remove();
  directThought.scrollWrap.setAttribute('data-markdown-root', '1');
  directThought.scrollWrap.classList.add('select-text', 'md-divider-spacing');
  response.appendChild(directThought.wrap); // Typography can also be on the scroll node itself.
  const makeReply = (kind) => {
    const outer = env.makeEl('div', { className: kind === 'wrapped' ? 'flex' : '', attrs: { 'data-testid': 'agent-response' } });
    const trigger = env.makeEl('button', {
      text: 'Thought for 4s', attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' },
    });
    const md = env.makeEl('div', {
      className: 'select-text md-divider-spacing', attrs: { 'data-markdown-root': '1' },
    });
    const ol = env.makeEl('ol');
    ol.appendChild(env.makeEl('li', { text: 'This list belongs to the final reply.' }));
    md.appendChild(ol);
    if (!kind.startsWith('unmarked')) md.setAttribute('data-testid', 'planner-response-text');
    const candidate = kind === 'direct' ? md : env.makeEl('div', { className: ['scrollable', 'unmarked-scroll'].includes(kind) ? 'overflow-y-auto' : '' });
    if (candidate !== md) candidate.appendChild(md);
    outer.append(trigger, candidate);
    const otherScrollPane = env.makeEl('div', { className: 'overflow-y-auto' });
    env.body.append(outer, otherScrollPane);
    return { candidate, md, trigger, outer, otherScrollPane };
  };
  const replies = ['direct', 'wrapped', 'scrollable', 'unmarked', 'unmarked-scroll'].map(makeReply);
  try {
    env.inject();
    for (const { candidate, md, trigger, outer, otherScrollPane } of replies) {
      assert.equal(otherScrollPane.getAttribute('data-ag-cs-step-body'), null);
      assert.equal(candidate.getAttribute('data-ag-cs-step-body'), null);
      assert.equal(candidate.getAttribute('data-ag-cs-thought-scroll'), null);
      outer.querySelector('.ag-cs-thought-tr-btn').click();
      env.advanceMs(550);
      await flushMicrotasks();
      assert.equal(trigger.clicks, 0, 'waiting for the thought body must not collapse an expanded trigger');
      assert.equal(md.classList.contains('ag-cs-thought-orig-hidden'), false);
    }
    assert.deepEqual(requests, []);
    assert.equal(directThought.scrollWrap.getAttribute('data-ag-cs-step-body'), 'thought');
    assert.equal(directThought.scrollWrap.getAttribute('data-ag-cs-thought-scroll'), 'full');
    assert.equal(thought.scrollWrap.getAttribute('data-ag-cs-step-body'), 'thought');
    assert.equal(thought.scrollWrap.getAttribute('data-ag-cs-thought-scroll'), 'full');
    thought.wrap.querySelector('.ag-cs-thought-tr-btn').click();
    await flushMicrotasks();
    assert.deepEqual(requests, [thought.p.textContent]);
    // Recycle the mounted node for a reply while the translation is in flight.
    thought.mdRoot.setAttribute('data-testid', 'planner-response-text');
    env.triggerSync();
    env.advanceMs(50);
    assert.equal(thought.scrollWrap.getAttribute('data-ag-cs-thought-scroll'), null);
    assert.equal(thought.scrollWrap.getAttribute('data-ag-cs-step-body'), null);
  } finally {
    env.remove();
  }
});

test('recycling a translated thought restores its original Markdown and drops obsolete controls', async () => {
  for (const change of ['reply', 'lost-trigger', 'changed-trigger']) {
    const env = createThoughtBridgeEnv({ language: 'en' });
    const { mdRoot, triggerBtn } = buildThoughtBlock(env);
    try {
      env.inject();
      env.doc.querySelector('.ag-cs-thought-tr-btn').click();
      env.reply(0, { ok: true, translatedText: 'Old translation' });
      await flushMicrotasks();
      assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), true);
      if (change === 'reply') mdRoot.setAttribute('data-testid', 'planner-response-text');
      if (change === 'lost-trigger') triggerBtn.remove();
      if (change === 'changed-trigger') triggerBtn.setAttribute('data-testid', 'other-action');
      env.triggerSync(); env.advanceMs(50);
      assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), false, change);
      assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box'), null, change);
      if (change !== 'reply') assert.equal(env.doc.querySelector('.ag-cs-thought-tr-bar'), null, change);
      assert.equal(env.requests.length, 1);
    } finally { env.remove(); }
  }
});

test('a cached tool header stops tagging its detail when the host recycles it for a reply', () => {
  const env = createSimulatedRuntimeEnv({ extraConfig: { stepTimelineStyle: 'guide' } });
  const row = env.makeEl('div', { attrs: { 'data-step-index': '1' } });
  const header = env.makeEl('div', { className: 'group flex w-full min-w-0 items-center', text: 'Ran npm test', attrs: { 'aria-expanded': 'true' } });
  const detail = env.makeEl('div', { text: 'Done.' });
  row.append(header, detail);
  env.body.appendChild(row);
  try {
    env.inject();
    assert.equal(detail.getAttribute('data-ag-cs-step-body'), 'tool-detail');
    detail.setAttribute('data-testid', 'planner-response-text');
    env.triggerSync();
    env.advanceMs(50);
    assert.equal(detail.getAttribute('data-ag-cs-step-body'), null);
  } finally {
    env.remove();
  }
});

// ── B1: Thought Translation Cancellation, Gen Guard & Cache Consistency ─────

test('B1: ai-translate-core inFlightRequests.delete verifies === task under concurrent force:true', async () => {
  const dir = makeTempDir();
  aiTranslateCore.clearTranslateCache();
  try {
    const dA = createDeferred();
    const dB = createDeferred();
    let fetchCalls = 0;

    const fetchImpl = async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) return dA.promise;
      if (fetchCalls === 2) return dB.promise;
      throw new Error(`Unexpected 3rd fetch call #${fetchCalls}`);
    };

    // Start Task A (force: false)
    const pA = aiTranslateCore.translateText({
      text: 'Concurrent in-flight guard test',
      targetLang: 'zh-CN',
      pluginDataDir: dir,
      env: {},
      fetchImpl,
    });
    // Start Task B (force: true) which overwrites inFlightRequests[cacheKey]
    const pB = aiTranslateCore.translateText({
      text: 'Concurrent in-flight guard test',
      targetLang: 'zh-CN',
      force: true,
      pluginDataDir: dir,
      env: {},
      fetchImpl,
    });

    assert.equal(fetchCalls, 2);

    // Task A settles first with failure (so cache is NOT populated, exercising inFlightRequests directly).
    // Its finally MUST NOT delete Task B from inFlightRequests.
    dA.resolve({ ok: false, status: 500, json: async () => ({}) });
    const resA = await pA;
    assert.equal(resA.ok, false);

    // Task C (force: false) arrives while Task B is still pending -> MUST join Task B (no 3rd fetch).
    const pC = aiTranslateCore.translateText({
      text: 'Concurrent in-flight guard test',
      targetLang: 'zh-CN',
      pluginDataDir: dir,
      env: {},
      fetchImpl,
    });
    assert.equal(fetchCalls, 2, 'Task C must deduplicate onto Task B without starting a 3rd fetch');

    dB.resolve({
      ok: true,
      status: 200,
      json: async () => [[['并发保护测试', 'Concurrent in-flight guard test', null, null, 1]]],
    });
    const [resB, resC] = await Promise.all([pB, pC]);
    assert.equal(resB.ok, true);
    assert.equal(resB.translatedText, '并发保护测试');
    assert.equal(resC.translatedText, '并发保护测试');
  } finally {
    aiTranslateCore.clearTranslateCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B1: teardown or hot-disable during pending bridge request cancels silently without Google GTX fallback, cache write, or DOM mount', async () => {
  for (const mode of ['disable-thought', 'destroy', 'backend-disabled']) {
    let fetchCalls = 0;
    const bridgeRequests = [];
    const env = createSimulatedRuntimeEnv({
      language: 'zh-CN',
      extraConfig: { receivePrerelease: false, thoughtTranslate: true, thoughtAutoTranslate: false },
      fetchImpl: async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => [[['不应出现的译文', 'orig', null, null, 1]]],
        };
      },
      bindingImpl: (raw) => {
        const msg = JSON.parse(raw);
        if (msg.action === 'translateText') {
          bridgeRequests.push(msg);
        }
      },
    });
    const dom = buildThoughtBlock(env);
    env.inject();

    const trBtn = env.doc.querySelector('.ag-cs-thought-tr-btn');
    assert.ok(trBtn, `[${mode}] thought translate button must mount`);

    trBtn.click();
    await flushMicrotasks();
    assert.equal(bridgeRequests.length, 1, `[${mode}] bridge request should be dispatched`);
    assert.equal(fetchCalls, 0);

    if (mode === 'disable-thought') {
      env.sandbox.window.__agClaudeStudio.refreshConfig({ thoughtTranslate: false });
    } else if (mode === 'destroy') {
      env.sandbox.window.__agClaudeStudio.destroy();
    } else if (mode === 'backend-disabled') {
      env.sandbox.window.__agClaudeStudio.onAiTranslateResult({
        requestId: bridgeRequests[0].requestId,
        ok: false,
        translatedText: '',
        error: 'thought_translate_disabled',
      });
    }

    await flushMicrotasks(12);
    env.advanceMs(300);
    await flushMicrotasks(8);

    assert.equal(fetchCalls, 0, `[${mode}] MUST NEVER fall back to Google GTX on cancellation/disable`);
    assert.equal(env.doc.querySelectorAll('.ag-cs-thought-tr-box').length, 0, `[${mode}] must not mount translation box`);
    assert.equal(dom.mdRoot.classList.contains('ag-cs-thought-orig-hidden'), false, `[${mode}] must not hide original thought`);
    assert.equal(env.sessionSetCalls.length, 0, `[${mode}] must not write stale translation to sessionStorage`);
    if (mode !== 'destroy') {
      env.remove();
    }
  }
});

test('failed, missing or timed-out thought bridge never discloses thought text to a renderer fallback', async () => {
  for (const mode of ['missing', 'no-ack', 'timeout', 'error', 'invalid']) {
    let fetchCalls = 0;
    const options = { language: 'en', fetchImpl: async () => { fetchCalls++; throw new Error('unexpected fetch'); } };
    const env = mode === 'missing' || mode === 'no-ack'
      ? createSimulatedRuntimeEnv({ ...options, bindingImpl: mode === 'no-ack' ? () => {} : null })
      : createThoughtBridgeEnv(options);
    const { mdRoot } = buildThoughtBlock(env);
    env.inject();
    const btn = env.doc.querySelector('.ag-cs-thought-tr-btn');
    btn.click();
    if (mode === 'error') env.reply(0, { ok: false, error: 'backend_failed' });
    if (mode === 'invalid') env.reply(0, { ok: true, translatedText: '' });
    if (mode === 'no-ack') env.advanceMs(1250);
    if (mode === 'timeout') env.advanceMs(24600);
    await flushMicrotasks(12);
    assert.equal(fetchCalls, 0, mode);
    assert.equal(btn.disabled, false, mode);
    assert.ok(btn.classList.contains('is-tip'), mode);
    assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box'), null, mode);
    assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), false, mode);
    assert.equal(env.sessionSetCalls.length, 0, mode);
    env.remove();
  }
});

test('long thought sends scene: thought-long with extended dynamic timeout, propagates cancel on timeout/teardown, attributes errors, and renders truncation notice', async () => {
  const sentActions = [];
  const env = createSimulatedRuntimeEnv({
    language: 'zh-CN',
    extraConfig: { thoughtTranslate: true, thoughtAutoTranslate: false },
    bindingImpl(raw) {
      const msg = JSON.parse(raw);
      sentActions.push(msg);
      if (msg.action === 'translateText') {
        env.sandbox.window.__agClaudeStudio.onAiTranslateResult({ requestId: msg.requestId, ack: true });
      }
    },
  });
  const longText = 'Reasoning step '.repeat(140); // > 2000 chars
  const { mdRoot } = buildThoughtBlock(env, { thoughtText: longText });
  try {
    env.inject();
    const btn = env.doc.querySelector('.ag-cs-thought-tr-btn');
    btn.click();
    await flushMicrotasks(6);
    const req1 = sentActions.find((m) => m.action === 'translateText');
    assert.ok(req1);
    assert.equal(req1.scene, 'thought-long', 'long thought >= 1500 chars must send scene: thought-long');

    // Must NOT time out at 25s (short timeout) — dynamic budget for >2000 chars exceeds 33s
    env.advanceMs(25000);
    await flushMicrotasks(6);
    assert.equal(btn.classList.contains('is-loading'), true);
    assert.equal(sentActions.some((m) => m.action === 'cancelTranslateText'), false);

    // Advance past dynamic budget -> times out, displays attributed tip, and sends cancelTranslateText
    env.advanceMs(25000);
    await flushMicrotasks(8);
    assert.equal(btn.classList.contains('is-tip'), true);
    assert.equal(btn.textContent, '翻译超时');
    const cancelMsg = sentActions.find((m) => m.action === 'cancelTranslateText' && m.requestId === req1.requestId);
    assert.ok(cancelMsg, 'frontend timeout must dispatch cancelTranslateText to abort Node request');

    // Clear tip timer and verify rate_limit error attribution
    env.advanceMs(3000);
    btn.click();
    await flushMicrotasks(6);
    const req2 = sentActions.filter((m) => m.action === 'translateText').at(-1);
    env.sandbox.window.__agClaudeStudio.onAiTranslateResult({
      requestId: req2.requestId,
      ok: false,
      error: 'http_429',
      errorCategory: 'rate_limit',
    });
    await flushMicrotasks(8);
    assert.equal(btn.textContent, '请求限流');
    assert.match(btn.title, /429/);

    // Clear tip timer and verify retry during the 2.8s error tip window clears _agCsTipTimer cleanly
    // First click immediately while still in the error tip window (after 500ms < 2800ms)
    env.advanceMs(500);
    btn.click();
    await flushMicrotasks(6);
    assert.equal(btn.classList.contains('is-loading'), true, 'immediate retry during tip window must enter loading');
    assert.equal(btn.disabled, true);
    // Advance past the original 2800ms tip timer expiry — loading state must NOT be overwritten back to idle
    env.advanceMs(2500);
    assert.equal(btn.classList.contains('is-loading'), true, 'stale tip timer must not overwrite active loading state');
    assert.equal(btn.disabled, true);
    const req3 = sentActions.filter((m) => m.action === 'translateText').at(-1);
    env.sandbox.window.__agClaudeStudio.onAiTranslateResult({
      requestId: req3.requestId,
      ok: true,
      translatedText: '这是前 12,000 字的译文内容。',
      provider: 'ai-studio',
      modelUsed: 'gemini-3.5-flash-lite',
      truncated: true,
      originalLength: 14500,
      translatedLength: 12000,
    });
    await flushMicrotasks(8);
    assert.equal(btn.classList.contains('is-active'), true, 'completed retry must remain in active state');
    const truncNote = env.doc.querySelector('.ag-cs-thought-tr-trunc-note');
    assert.ok(truncNote, 'truncated translation must mount explicit truncation notice');
    assert.match(truncNote.textContent, /14,500/);
    assert.match(truncNote.textContent, /12,000/);
    assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), true);

    // onAiTranslateResult must explicitly return false when requestId is unknown or after destroy
    assert.equal(
      env.sandbox.window.__agClaudeStudio.onAiTranslateResult({ requestId: 'unknown-req', ack: true }),
      false,
      'unknown pending requestId must return false so Node ack aborts upstream fetch'
    );
  } finally {
    env.remove();
  }
});

test('B1: late thought bridge results after hot-disable or teardown+re-enable never pollute cache/sessionStorage/DOM', async () => {
  for (const reenable of [false, true]) {
    const env = createThoughtBridgeEnv();
    const { mdRoot } = buildThoughtBlock(env);
    env.inject();
    env.doc.querySelector('.ag-cs-thought-tr-btn').click();
    assert.equal(env.requests.length, 1);
    const api = env.sandbox.window.__agClaudeStudio;
    api.refreshConfig({ thoughtTranslate: false });
    if (reenable) api.refreshConfig({ thoughtTranslate: true });
    env.reply(0, { ok: true, translatedText: 'stale' });
    await flushMicrotasks(12);
    env.advanceMs(300);
    assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box'), null);
    assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), false);
    assert.equal(env.sessionSetCalls.length, 0);
    assert.equal(api.getThoughtTranslateSummary().cacheSize, 0);
    env.remove();
  }
});

test('thoughtAutoExpand requires automatic translation and leaves a user-collapsed thought closed', async () => {
  const env = createThoughtBridgeEnv();
  const { triggerBtn } = buildThoughtBlock(env);
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.addEventListener('click', () => {
    triggerBtn.setAttribute('aria-expanded', String(triggerBtn.getAttribute('aria-expanded') !== 'true'));
  });

  env.inject({ thoughtAutoTranslate: false, thoughtAutoExpand: true });
  env.advanceMs(3000);
  assert.equal(triggerBtn.clicks, 0, 'On-demand mode does not open host blocks');
  assert.equal(env.requests.length, 0);
  const api = env.sandbox.window.__agClaudeStudio;
  api.refreshConfig({ thoughtAutoTranslate: true, thoughtAutoExpand: false });
  env.advanceMs(3000);
  assert.equal(triggerBtn.clicks, 0, 'A disabled auto-expand stays disabled');
  assert.equal(env.requests.length, 0);

  api.refreshConfig({ thoughtAutoExpand: true });
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'true');
  triggerBtn.click(); // genuine host click, not the plugin's programmatic click
  env.advanceMs(3000);
  env.triggerSync();
  assert.equal(triggerBtn.clicks, 2, 'One auto-expand and one manual collapse');
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(env.requests.length, 0, 'Do not translate a user-collapsed thought');
  env.remove();
});

test('late completion survives inner or outer collapse; fresh renderer restores session cache without a request', async () => {
  for (const collapse of ['inner', 'outer']) {
    const env = createThoughtBridgeEnv({ language: 'en' });
    const block = buildThoughtBlock(env);
    env.inject();
    env.doc.querySelector('.ag-cs-thought-tr-btn').click();
    assert.equal(env.requests.length, 1);
    if (collapse === 'inner') {
      block.triggerBtn.setAttribute('aria-expanded', 'false');
      block.scrollWrap.remove();
    } else {
      block.wrap.remove();
    }
    const result = { ok: true, provider: 'openai-compatible', modelUsed: 'local-demo', translatedText: 'Restored translation' };
    env.reply(0, result);
    await flushMicrotasks();
    assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box'), null);
    const stored = JSON.parse(env.sessionMap.get('ag-cs-thought-tr-cache-v1'));
    assert.equal(stored.length, 1);
    assert.equal(stored[0][1].translatedText, result.translatedText);
    assert.equal(stored[0][2].visible, true);

    // Start fresh with no in-memory cache and re-open the original host thought.
    env.remove();
    if (collapse === 'inner') {
      block.wrap.appendChild(block.scrollWrap);
      block.triggerBtn.setAttribute('aria-expanded', 'true');
    } else {
      buildThoughtBlock(env);
    }
    env.inject();
    assert.equal(env.requests.length, 1);
    assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box').textContent, result.translatedText);
    assert.equal(env.doc.querySelector('.ag-cs-thought-tr-badge').textContent, 'local-demo');
    env.remove();
  }
});

test('compact thought toolbar stays in the header, unclamps only expanded, completed thoughts and cleans up', async () => {
  const env = createThoughtBridgeEnv({ language: 'en' });
  const { wrap, triggerBtn, scrollWrap } = buildThoughtBlock(env);
  const groupTrigger = env.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const groupScroll = env.makeEl('div', { className: 'overflow-y-auto' });
  env.body.append(groupTrigger, groupScroll);
  groupScroll.appendChild(wrap);
  env.inject();
  env.triggerSync();
  assert.equal(wrap.querySelectorAll(':scope > .ag-cs-thought-tr-bar').length, 1);
  const bar = wrap.querySelector(':scope > .ag-cs-thought-tr-bar');
  const meta = bar.querySelector('.ag-cs-thought-tr-meta');
  assert.equal(meta.hidden, true);
  const scrollFlag = 'data-ag-cs-thought-scroll';
  for (const el of [scrollWrap, groupScroll]) assert.equal(el.getAttribute(scrollFlag), 'full');

  const css = fs.readFileSync(new URL('../src/styles/thought-translation.css', import.meta.url), 'utf8');
  const barRule = css.match(/\.ag-cs-thought-tr-bar\s*\{([^}]+)}/)[1];
  for (const decl of [/position:\s*absolute/, /top:\s*\d/, /right:\s*\d/, /display:\s*inline-flex/]) assert.match(barRule, decl);
  const fullRule = css.match(/\[data-ag-cs-thought-scroll=['"]full['"]\]\s*\{([^}]+)}/)[1];
  for (const decl of [/max-height:\s*none/, /overflow-y:\s*visible/, /mask-image:\s*none/]) assert.match(fullRule, decl);

  triggerBtn.textContent = 'Thinking';
  env.triggerSync();
  for (const el of [scrollWrap, groupScroll]) assert.equal(el.hasAttribute(scrollFlag), false);
  triggerBtn.textContent = 'Thought for 3s';
  triggerBtn.setAttribute('aria-expanded', 'false');
  env.triggerSync();
  for (const el of [scrollWrap, groupScroll]) assert.equal(el.hasAttribute(scrollFlag), false);
  triggerBtn.setAttribute('aria-expanded', 'true');
  env.triggerSync();
  bar.querySelector('.ag-cs-thought-tr-btn').click();
  env.reply(0, { ok: true, translatedText: 'Translated', provider: 'openai-compatible', modelUsed: 'gemma-4-26b-custom' });
  await flushMicrotasks();
  assert.equal(meta.hidden, false);
  assert.equal(meta.querySelector('.ag-cs-thought-tr-badge').textContent, 'gemma-4-26b-custom');
  assert.equal(bar.querySelector('.ag-cs-thought-tr-box'), null, 'Translated content belongs beside the host markdown');
  assert.ok(scrollWrap.querySelector('.ag-cs-thought-tr-box'));
  env.sandbox.window.__agClaudeStudio.refreshConfig({ thoughtTranslate: false });
  for (const el of [scrollWrap, groupScroll]) assert.equal(el.hasAttribute(scrollFlag), false);
  assert.equal(wrap.querySelector('.ag-cs-thought-tr-bar'), null);
  env.remove();
});

test('a streaming change during the bounded retry never paints old output against newer source', async () => {
  const env = createThoughtBridgeEnv();
  const { p, mdRoot } = buildThoughtBlock(env, { thoughtText: 'First draft' });
  env.inject();
  env.doc.querySelector('.ag-cs-thought-tr-btn').click();
  p.textContent = 'Second draft';
  env.reply(0, { ok: true, translatedText: 'First translation' });
  await flushMicrotasks();
  assert.equal(env.requests.length, 2);
  assert.equal(env.requests[1].text, 'Second draft');
  p.textContent = 'Final draft';
  env.reply(1, { ok: true, translatedText: 'Second translation' });
  await flushMicrotasks();
  env.triggerSync();
  assert.equal(env.requests.length, 2, 'Retry only once per original request');
  assert.equal(env.doc.querySelector('.ag-cs-thought-tr-box'), null);
  assert.equal(mdRoot.classList.contains('ag-cs-thought-orig-hidden'), false);
  env.remove();
});

test('B1: drainThoughtAutoQueue finally does not clobber thoughtAutoActive across teardown->re-enable and cache eviction syncs UI state', async () => {
  // Part 1: Cross-gen auto-translate serialization check
  {
    const env = createThoughtBridgeEnv({ extraConfig: { thoughtTranslate: true, thoughtAutoTranslate: true } });
    buildThoughtBlock(env, { thoughtText: 'First thought block for auto translation.' });
    buildThoughtBlock(env, { thoughtText: 'Second thought block waiting in queue.' });
    env.inject();

    env.advanceMs(2500);
    await flushMicrotasks();
    assert.equal(env.requests.length, 1, 'Only one queued request starts');
    const api = env.sandbox.window.__agClaudeStudio;
    api.refreshConfig({ thoughtTranslate: false });
    api.refreshConfig({ thoughtTranslate: true, thoughtAutoTranslate: true });
    env.advanceMs(2500);
    await flushMicrotasks();
    assert.equal(env.requests.length, 2, 'New generation starts a new request');

    env.reply(0, { ok: true, translatedText: 'stale' });
    await flushMicrotasks(12);
    env.advanceMs(500);
    assert.equal(env.requests.length, 2, 'Late gen-0 reply must not release the gen-1 queue');

    env.reply(1, { ok: true, translatedText: 'first' });
    await flushMicrotasks(12);
    env.advanceMs(600);
    await flushMicrotasks();
    assert.equal(env.requests.length, 3, 'The current request releases the queue');
    env.remove();
  }

  // Part 2: Evicting oldest thoughtTranslateCache key also evicts thoughtTranslateUiState key
  {
    const runtimeSrc = cdp.readRuntimeBundle();
    const fnMatch = runtimeSrc.match(/function setThoughtTranslateCache\([\s\S]*?\n  \}/);
    assert.ok(fnMatch, 'setThoughtTranslateCache must exist in ui-runtime.js');
    const thoughtTranslateCache = new Map();
    const thoughtTranslateUiState = new Map();
    const THOUGHT_TR_CACHE_LIMIT = 3;
    const schedulePersistThoughtTranslateCache = () => {};
    const setThoughtTranslateCache = new Function(
      'thoughtTranslateCache',
      'thoughtTranslateUiState',
      'THOUGHT_TR_CACHE_LIMIT',
      'schedulePersistThoughtTranslateCache',
      `${fnMatch[0]}; return setThoughtTranslateCache;`
    )(thoughtTranslateCache, thoughtTranslateUiState, THOUGHT_TR_CACHE_LIMIT, schedulePersistThoughtTranslateCache);

    for (let i = 1; i <= 4; i += 1) {
      const k = `zh-CN::k${i}`;
      setThoughtTranslateCache(k, { translatedText: `t${i}` });
      thoughtTranslateUiState.set(k, { translated: true, visible: true, bilingual: false });
    }
    assert.equal(thoughtTranslateCache.size, 3);
    assert.equal(thoughtTranslateCache.has('zh-CN::k1'), false);
    assert.equal(thoughtTranslateUiState.has('zh-CN::k1'), false, 'Evicted cache key must also be removed from thoughtTranslateUiState');
    assert.equal(thoughtTranslateUiState.has('zh-CN::k4'), true);
  }
});

// ── B2: Quota Auto-Retry v2 Type A Unmount/Remount 3-Step Backoff ───────────

test('B2: Type A banner unmount & remount during verifying preserves full +1m/+5m/+30m 3-step backoff ladder', () => {
  const env = createSimulatedRuntimeEnv({ language: 'zh-CN' });
  const dom = buildTypeAConversation(env);
  env.inject();

  const wrap = env.doc.querySelector('.ag-cs-quota-retry-wrap');
  const statusEl = env.doc.querySelector('.ag-cs-quota-chat-status');
  const input = wrap.querySelector('.ag-cs-quota-retry-input');
  input.checked = true;
  input.dispatchEvent({ type: 'change' });

  // Attempt 1 fires at T = resetAt + 1m (120s)
  env.advanceMs(120_000);
  assert.equal(dom.retryBtn.clicks, 1);
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'verifying');

  // Host immediately unmounts old error banner + retryBtn; sync runs while detached
  dom.banner.remove();
  env.triggerSync();
  assert.equal(env.countActiveIntervals(), 1, 'Verifying Type A entry must survive sync when old banner unmounts');
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'verifying');

  // 2s later, host mounts a brand-new Type A banner + Retry button
  env.advanceMs(2000);
  const b2 = buildTypeABanner(env, dom.view);
  env.triggerSync();

  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-retry-wrap').length, 1, 'Must adopt existing entry without duplicating widget');
  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
  assert.equal(b2.banner.getAttribute('data-ag-cs-quota-typea-hidden'), '1');
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'armed');
  assert.equal(input.checked, true);
  assert.ok(statusEl.textContent.startsWith('第 2/3 次尝试 · '), `Expected Attempt 2/3, got: ${statusEl.textContent}`);

  // Attempt 2 fires at resetAt + 5m (~238s remaining) on the NEW retryBtn (b2.retryBtn)
  env.advanceMs(240_000);
  assert.equal(dom.retryBtn.clicks, 1, 'Old detached retryBtn must not be clicked again');
  assert.equal(b2.retryBtn.clicks, 1, 'Adopted new retryBtn2 must fire on Attempt 2');
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'verifying');

  // Host unmounts b2 and mounts b3 -> adopts and advances to Attempt 3/3 (+30m)
  b2.banner.remove();
  env.triggerSync();
  assert.equal(env.countActiveIntervals(), 1);
  env.advanceMs(2000);
  const b3 = buildTypeABanner(env, dom.view);
  env.triggerSync();

  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'armed');
  assert.ok(statusEl.textContent.startsWith('第 3/3 次尝试 · '), `Expected Attempt 3/3, got: ${statusEl.textContent}`);

  // Attempt 3 fires at resetAt + 30m (~1496s remaining) on b3.retryBtn
  env.advanceMs(1_500_000);
  assert.equal(b3.retryBtn.clicks, 1, 'Adopted new retryBtn3 must fire on Attempt 3');

  // Host unmounts b3 and mounts b4 -> exhausts cleanly after 3rd attempt
  b3.banner.remove();
  env.advanceMs(2000);
  const b4 = buildTypeABanner(env, dom.view);
  env.triggerSync();

  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'idle');
  assert.equal(input.checked, false);
  assert.equal(env.countActiveIntervals(), 0);

  // Never fires a 4th time
  env.advanceMs(1_800_000);
  assert.equal(b4.retryBtn.clicks, 0);
  env.remove();
});

test('B2: Type A detached error-step failure honors awaitingCardUntil grace (adopts remounted banner and expires cleanly when absent)', () => {
  // Subtest 1: Error step arrives while detached -> armed Attempt 2/3 survives grace -> adopts new banner -> fires Attempt 2
  {
    const env = createSimulatedRuntimeEnv({ language: 'zh-CN' });
    const dom = buildTypeAConversation(env);
    env.inject();

    const wrap = env.doc.querySelector('.ag-cs-quota-retry-wrap');
    const statusEl = env.doc.querySelector('.ag-cs-quota-chat-status');
    const input = wrap.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    env.advanceMs(120_000);
    assert.equal(dom.retryBtn.clicks, 1);

    // Old banner unmounts AND new quota error step arrives BEFORE replacement banner renders
    dom.banner.remove();
    dom.stepRows.appendChild(env.makeEl('div', { text: '错误 个人配额已用尽，请升级订阅以提升额度上限。' }));

    // Tick sees hasNewErrorStep -> advances to armed Attempt 2/3 with awaitingCardUntil grace
    env.advanceMs(1000);
    env.triggerSync();
    assert.equal(env.countActiveIntervals(), 1, 'Detached armed Type A within awaitingCardUntil grace must survive sync');
    assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'armed');
    assert.ok(statusEl.textContent.startsWith('第 2/3 次尝试 · '));

    // Replacement banner arrives 3s later -> adopted seamlessly keeping Attempt 2/3
    env.advanceMs(3000);
    const b2 = buildTypeABanner(env, dom.view);
    env.triggerSync();
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
    assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'armed');
    assert.ok(statusEl.textContent.startsWith('第 2/3 次尝试 · '));

    // Fires Attempt 2 at +5m
    env.advanceMs(240_000);
    assert.equal(b2.retryBtn.clicks, 1);
    env.remove();
  }

  // Subtest 2: If no replacement banner arrives before awaitingCardUntil (8s) expires, entry is cleaned up cleanly
  {
    const env = createSimulatedRuntimeEnv({ language: 'zh-CN' });
    const dom = buildTypeAConversation(env);
    env.inject();

    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    env.advanceMs(120_000);
    dom.banner.remove();
    dom.stepRows.appendChild(env.makeEl('div', { text: '错误 个人配额已用尽，请升级订阅以提升额度上限。' }));

    env.advanceMs(1000);
    assert.equal(env.countActiveIntervals(), 1);

    // Advance past 8s grace with no replacement banner
    env.advanceMs(9000);
    assert.equal(env.countActiveIntervals(), 0, 'Expired awaitingCardUntil must clean up detached Type A entry');
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
    env.remove();
  }
});

// ── B3: Quota Type B Pre-Submit Editor Verification & Safe Rollback ─────────

test('B3: Type B aborts auto-submit and preserves user draft when user edits composer during async wait window', async () => {
  const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
  let dom;
  const enterEvents = [];
  const env = createSimulatedRuntimeEnv({
    language: 'zh-CN',
    initialNow: now,
    onExecCommand(cmd, val, activeEl) {
      if (cmd === 'insertText' && activeEl === dom.editor) {
        Promise.resolve().then(() => {
          dom.editor.appendChild(env.makeEl('p', { text: val }));
          dom.sendBtn.style.display = '';
        });
        return true;
      }
      return false;
    },
  });
  dom = buildTypeBConversation(env);
  dom.editor.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') enterEvents.push(ev);
  });
  env.inject();

  const input = env.doc.querySelector('.ag-cs-quota-retry-input');
  input.checked = true;
  input.dispatchEvent({ type: 'change' });

  // Fire at T = 120s -> execCommand queues microtask insert
  env.advanceMs(120_000);
  await flushMicrotasks(2);

  // Before rAF/attemptSubmit fires, user types into the editor
  dom.editor.textContent = '';
  dom.editor.appendChild(env.makeEl('p', { text: '请继续，另外顺便帮我检查一下性能' }));

  env.advanceMs(500);
  await flushMicrotasks(4);

  assert.equal(dom.sendBtn.clicks, 0, 'Must NOT click Send when user edited draft during wait window');
  assert.equal(enterEvents.length, 0, 'Must NOT dispatch Enter when user edited draft');
  assert.equal(dom.editor.textContent, '请继续，另外顺便帮我检查一下性能', 'Must preserve user draft untouched');
  assert.equal(input.checked, false);
  assert.equal(env.countActiveIntervals(), 0);
  assert.equal(env.execCommands.some((c) => c.cmd === 'delete'), false, 'Must NOT delete user draft');
  env.remove();
});

test('B3: Type B aborts auto-submit when user inserts Lexical @mention or /btw slash token during wait window', async () => {
  for (const mode of ['lexical-btw-recipe', 'dom-decorator']) {
    const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
    let dom;
    let lexNodes = [];
    const env = createSimulatedRuntimeEnv({
      language: 'zh-CN',
      initialNow: now,
      onExecCommand(cmd, val, activeEl) {
        if (cmd === 'insertText' && activeEl === dom.editor) {
          Promise.resolve().then(() => {
            dom.editor.appendChild(env.makeEl('p', { text: val }));
            lexNodes = [{ type: 'text', text: val }];
            dom.sendBtn.style.display = '';
          });
          return true;
        }
        return false;
      },
    });
    dom = buildTypeBConversation(env);
    if (mode === 'lexical-btw-recipe') {
      dom.editor.__lexicalEditor = {
        getEditorState: () => ({
          toJSON: () => ({
            root: {
              type: 'root',
              children: [{ type: 'paragraph', children: lexNodes }],
            },
          }),
        }),
      };
    }
    env.inject();

    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    env.advanceMs(120_000);
    await flushMicrotasks(2);

    if (mode === 'lexical-btw-recipe') {
      // Simulate real Antigravity /btw slash token: contextScopeItemMention + trigger: '@' + recipe uri file:///btw
      lexNodes.push({
        type: 'contextScopeItemMention',
        trigger: '@',
        value: 'btw',
        data: { recipe: { uri: 'file:///btw' } },
      });
    } else {
      dom.editor.appendChild(env.makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: '/btw' }));
    }

    env.advanceMs(500);
    await flushMicrotasks(4);

    assert.equal(dom.sendBtn.clicks, 0, `[${mode}] must NOT submit when user inserted mention/slash token`);
    assert.equal(input.checked, false);
    assert.equal(env.execCommands.some((c) => c.cmd === 'delete'), false);
    env.remove();
  }
});

test('B3: Type B aborts without re-inserting or submitting when user clears committed prompt during retry window', async () => {
  const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
  let dom;
  let beforeInputCount = 0;
  const enterEvents = [];
  const env = createSimulatedRuntimeEnv({
    language: 'zh-CN',
    initialNow: now,
    onExecCommand(cmd, val, activeEl) {
      if (cmd === 'insertText' && activeEl === dom.editor) {
        Promise.resolve().then(() => {
          dom.editor.appendChild(env.makeEl('p', { text: val }));
          // Keep sendBtn hidden initially so attemptSubmit observes prompt and schedules 50ms retry
        });
        return true;
      }
      return false;
    },
  });
  dom = buildTypeBConversation(env);
  dom.editor.addEventListener('beforeinput', () => { beforeInputCount += 1; });
  dom.editor.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') enterEvents.push(ev);
  });
  env.inject();

  const input = env.doc.querySelector('.ag-cs-quota-retry-input');
  input.checked = true;
  input.dispatchEvent({ type: 'change' });

  // Fire at T = 120s, flush microtask + 16ms rAF so prompt is observed and 50ms retry is scheduled
  env.advanceMs(120_000);
  await flushMicrotasks(3);
  env.advanceMs(20);
  assert.equal(dom.editor.textContent, quotaRetryCore.getQuotaResumePrompt('zh-CN'));

  // User explicitly clears editor during 50ms retry wait
  dom.editor.textContent = '';

  env.advanceMs(600);
  await flushMicrotasks(4);

  assert.equal(dom.sendBtn.clicks, 0, 'Must NOT click Send after user cleared prompt');
  assert.equal(enterEvents.length, 0, 'Must NOT dispatch Enter after user cleared prompt');
  assert.equal(beforeInputCount, 0, 'Must NOT re-insert prompt via beforeinput after user cleared it');
  assert.equal(dom.editor.textContent, '');
  assert.equal(input.checked, false);
  env.remove();
});

test('B3: Enter fallback verifies unchanged prompt, and failure rollback clears editor ONLY when content still matches inserted prompt', async () => {
  // Subtest 1: Enter fallback blocked when user edits before final retry
  {
    const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
    let dom;
    const enterEvents = [];
    const env = createSimulatedRuntimeEnv({
      language: 'zh-CN',
      initialNow: now,
      onExecCommand(cmd, val, activeEl) {
        if (cmd === 'insertText' && activeEl === dom.editor) {
          Promise.resolve().then(() => {
            dom.editor.appendChild(env.makeEl('p', { text: val }));
          });
          return true;
        }
        return false;
      },
    });
    dom = buildTypeBConversation(env);
    dom.editor.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') enterEvents.push(ev);
    });
    env.inject();

    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    env.advanceMs(120_000);
    await flushMicrotasks(3);
    env.advanceMs(20); // rAF observed prompt, scheduled 50ms retry (sendBtn remains hidden)

    // User modifies draft before retries finish
    dom.editor.textContent = '';
    dom.editor.appendChild(env.makeEl('p', { text: '我自己写了一段新内容' }));

    env.advanceMs(600);
    await flushMicrotasks(4);

    assert.equal(enterEvents.length, 0, 'Enter fallback must NOT fire on modified user draft');
    assert.equal(dom.editor.textContent, '我自己写了一段新内容');
    assert.equal(env.execCommands.some((c) => c.cmd === 'delete'), false);
    env.remove();
  }

  // Subtest 2: Undeliverable submission rolls back inserted prompt ONLY when unchanged
  {
    const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
    let dom;
    const env = createSimulatedRuntimeEnv({
      language: 'zh-CN',
      initialNow: now,
      onExecCommand(cmd, val, activeEl) {
        if (cmd === 'insertText' && activeEl === dom.editor) {
          Promise.resolve().then(() => {
            dom.editor.appendChild(env.makeEl('p', { text: val }));
          });
          return true;
        }
        if (cmd === 'delete' && activeEl === dom.editor) {
          dom.editor.textContent = '';
          return true;
        }
        return cmd === 'selectAll';
      },
    });
    dom = buildTypeBConversation(env);
    // Remove dispatchEvent to force the undeliverable-submission rollback branch
    dom.editor.dispatchEvent = null;
    env.inject();

    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    env.advanceMs(120_000);
    await flushMicrotasks(3);
    env.advanceMs(600);
    await flushMicrotasks(4);

    assert.equal(env.execCommands.some((c) => c.cmd === 'delete'), true, 'Unchanged prompt must be rolled back on undeliverable failure');
    assert.equal(dom.editor.textContent, '');
    assert.equal(input.checked, false);
    env.remove();
  }
});
