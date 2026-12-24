import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const quotaRetryCore = require('../src/quota-retry-core.js');


// ── 1. formatResumeClockTime & 5-Locale Chat Card Copy ──────────────────────

test('formatResumeClockTime formats same-day and cross-day timestamps across all 5 locales', () => {
  const now = new Date(2026, 11, 3, 17, 5, 0, 0).getTime(); // Thu Dec 3 2026 17:05
  const sameDay = new Date(2026, 11, 3, 17, 57, 20, 0).getTime(); // Thu Dec 3 2026 17:57
  const sameDayLate = new Date(2026, 11, 3, 23, 11, 0, 0).getTime(); // Thu Dec 3 2026 23:11
  const sameDayMidnight = new Date(2026, 11, 3, 0, 5, 0, 0).getTime(); // Thu Dec 3 2026 00:05
  const crossDay = new Date(2026, 11, 8, 14, 8, 0, 0).getTime(); // Tue Dec 8 2026 14:08

  // Same-day
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDay, now, 'zh-CN'), '17:57');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDay, now, 'zh-TW'), '17:57');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDay, now, 'yue'), '17:57');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDay, now, 'ja'), '17:57');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDayLate, now, 'en'), '11:11 PM');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDayMidnight, now, 'en'), '12:05 AM');

  // Cross-day (2026-12-08 is Tuesday)
  assert.equal(quotaRetryCore.formatResumeClockTime(crossDay, now, 'zh-CN'), '12/8 周二 14:08');
  assert.equal(quotaRetryCore.formatResumeClockTime(crossDay, now, 'zh-TW'), '12/8 週二 14:08');
  assert.equal(quotaRetryCore.formatResumeClockTime(crossDay, now, 'yue'), '12/8 週二 14:08');
  assert.equal(quotaRetryCore.formatResumeClockTime(crossDay, now, 'ja'), '12/8(火) 14:08');
  assert.equal(quotaRetryCore.formatResumeClockTime(crossDay, now, 'en'), 'Tue, Dec 8, 2:08 PM');

  // Invalid inputs return empty string safely
  assert.equal(quotaRetryCore.formatResumeClockTime(NaN, now, 'en'), '');
  assert.equal(quotaRetryCore.formatResumeClockTime(sameDay, NaN, 'zh-CN'), '');

  // Chat card 5-locale strings
  const zhCard = quotaRetryCore.getQuotaChatCardStrings('zh-CN');
  assert.equal(zhCard.checkboxLabel, '额度恢复后自动继续');
  assert.equal(zhCard.tryAgain, '立即重试');
  assert.equal(zhCard.openUsage, '查看套餐');
  assert.equal(zhCard.armedStatus(sameDay, now), '将于 17:57 自动继续 · 剩余 52:20');
  assert.equal(zhCard.backoffStatus(2, sameDay, sameDay - 25_000, 4), '第 2/4 次尝试 · 将于 17:57 自动继续（剩余 00:25）');
  assert.equal(zhCard.armedStatus(crossDay, now), '将于 12/8 周二 14:08 自动继续 · 剩余 4天21小时03分');

  const enCard = quotaRetryCore.getQuotaChatCardStrings('en');
  assert.equal(enCard.checkboxLabel, 'Auto-continue when limits reset');
  assert.equal(enCard.tryAgain, 'Try again');
  assert.equal(enCard.openUsage, 'Open usage settings');
  assert.equal(enCard.armedStatus(sameDayLate, sameDayLate - (52 * 60 + 10) * 1000), 'Auto-resuming at 11:11 PM · 52:10 left');
  assert.equal(enCard.backoffStatus(2, sameDayLate, sameDayLate - 25_000, 4), 'Attempt 2/4 · Auto-resuming at 11:11 PM (00:25 left)');
  assert.equal(enCard.verifying, 'Checking if task resumed…');

  assert.equal(quotaRetryCore.getQuotaChatCardStrings('zh-TW').tryAgain, '立即重試');
  assert.equal(quotaRetryCore.getQuotaChatCardStrings('zh-TW').openUsage, '檢視方案');
  assert.equal(quotaRetryCore.getQuotaChatCardStrings('yue').tryAgain, '即刻再試');
  assert.equal(quotaRetryCore.getQuotaChatCardStrings('yue').openUsage, '睇下方案');
  assert.equal(quotaRetryCore.getQuotaChatCardStrings('ja').tryAgain, '今すぐ再試行');
  assert.equal(quotaRetryCore.getQuotaChatCardStrings('ja').openUsage, 'プランを見る');
});

// ── 2. Realistic Antigravity v2.37.0 DOM Simulation Helper ──────────────────

function createClaudeUiTestEnv({
  language = 'zh-CN',
  cascadeId = '11111111-1111-4111-8111-111111111111',
  initialNow = new Date(2026, 11, 3, 17, 0, 0, 0).getTime(),
  onExecCommand = null,
} = {}) {
  let fakeNow = initialNow;
  let nextTimerId = 1;
  const timers = new Map();
  const docListeners = new Map();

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
        if (t.nextAt <= endAt && (!next || t.nextAt < next.nextAt)) next = t;
      }
      if (!next) break;
      fakeNow = next.nextAt;
      if (next.isInterval) next.nextAt = fakeNow + Math.max(1, next.delay);
      else timers.delete(next.id);
      next.fn();
    }
    fakeNow = endAt;
  }

  function matchesSingleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s.includes('>')) {
      const parts = s.split('>').map((x) => x.trim());
      if (!matchesSingleSelector(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchesSingleSelector(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      const last = parts[parts.length - 1];
      if (!matchesSingleSelector(el, last)) return false;
      let anc = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        let found = false;
        while (anc) {
          if (matchesSingleSelector(anc, parts[i])) {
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
        const m = rem.match(/^#((?:\\.|[a-zA-Z0-9_-])+)/);
        if (!m) return false;
        const expectedId = m[1].replace(/\\/g, '');
        if (el.id !== expectedId) return false;
        rem = rem.slice(m[0].length);
      } else if (rem[0] === '.') {
        const m = rem.match(/^\.((?:\\.|[a-zA-Z0-9_\[\]-])+)/);
        if (!m) return false;
        const expectedCls = m[1].replace(/\\/g, '');
        if (!el.classList.contains(expectedCls)) return false;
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

  function matchesSelector(el, selectorList) {
    return String(selectorList || '')
      .split(',')
      .some((part) => matchesSingleSelector(el, part));
  }

  function makeEl(tag, { id = '', className = '', attrs = {}, text = '', rectHeight = 36, overflowY = '' } = {}) {
    const classes = new Set((className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const styleProps = new Map();
    if (overflowY) styleProps.set('overflow-y', overflowY);
    const style = {
      display: '',
      visibility: '',
      overflowY,
      height: '',
      setProperty(k, v) {
        styleProps.set(k, String(v));
      },
      getPropertyValue(k) {
        return styleProps.get(k) || '';
      },
      removeProperty(k) {
        styleProps.delete(k);
      },
    };
    let textVal = text;
    let customHeight = rectHeight;

    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      type: attrs.type || '',
      checked: false,
      disabled: false,
      clicks: 0,
      innerHTML: '',
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
      style,
      children: [],
      parentElement: null,
      get parentNode() { return this.parentElement; },
      get childNodes() { return this.children; },
      get childElementCount() { return this.children.length; },
      get firstChild() { return this.children[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      focus() { doc.activeElement = this; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
      },
      get textContent() {
        if (this.children.length === 0) return textVal;
        return (textVal ? textVal + ' ' : '') + this.children.map((c) => c.textContent).join(' ');
      },
      set textContent(v) {
        textVal = String(v ?? '');
        if (this.children.length > 0 && v === '') this.children = [];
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
        if (child.parentElement) child.remove();
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) child.remove();
        const idx = this.children.indexOf(ref);
        child.parentElement = this;
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      remove() {
        if (!this.parentElement) return;
        const i = this.parentElement.children.indexOf(this);
        if (i >= 0) this.parentElement.children.splice(i, 1);
        this.parentElement = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchesSelector(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev) {
        const event = {
          target: this,
          stopped: false,
          prevented: false,
          stopPropagation() { this.stopped = true; },
          stopImmediatePropagation() { this.stopped = true; },
          preventDefault() { this.prevented = true; },
          ...ev,
        };
        const type = event.type;
        for (const fn of Array.from(docListeners.get(type) || [])) {
          fn(event);
          if (event.stopped) return !event.prevented;
        }
        for (const fn of Array.from(listeners.get(type) || [])) {
          fn(event);
        }
        return !event.prevented;
      },
      click() {
        this.clicks += 1;
        this.dispatchEvent({ type: 'click', button: 0 });
      },
      setRectHeight(h) {
        customHeight = h;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 480, height: customHeight, right: 480, bottom: customHeight };
      },
      animate() {
        return { playState: 'running', cancel() {}, pause() {}, play() {} };
      },
    };
    return el;
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  const appRoot = makeEl('div', { id: 'root' });
  body.appendChild(appRoot);
  html.appendChild(head);
  html.appendChild(body);

  let currentStoreCascadeId = cascadeId;
  const storeSubs = new Set();
  const mockStore = {
    getState() {
      return {
        conversation: { convoState: { type: 'active', cascadeId: currentStoreCascadeId } },
      };
    },
    dispatch() {},
    subscribe(fn) {
      storeSubs.add(fn);
      return () => storeSubs.delete(fn);
    },
  };
  appRoot['__reactContainer$mock'] = {
    current: {
      memoizedProps: { value: { store: mockStore } },
      child: null,
      sibling: null,
      return: null,
    },
  };

  const doc = {
    documentElement: html,
    head,
    body,
    activeElement: body,
    hidden: false,
    readyState: 'complete',
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t || ''), parentElement: null }),
    getElementById: (id) => html.querySelector('#' + id),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    execCommand(cmd, _ui, val) {
      if (typeof onExecCommand === 'function') return Boolean(onExecCommand(cmd, val, doc.activeElement));
      return false;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    RegExp,
    JSON,
    Promise,
    Error,
    TypeError,
    Date: FakeDate,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => addTimer(fn, ms, false),
    clearTimeout: (id) => removeTimer(id),
    setInterval: (fn, ms) => addTimer(fn, ms, true),
    clearInterval: (id) => removeTimer(id),
    requestAnimationFrame: (fn) => addTimer(() => fn(fakeNow), 16, false),
    cancelAnimationFrame: (id) => removeTimer(id),
    performance: { now: () => fakeNow },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    localStorage: {
      _map: new Map(),
      getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
      setItem(k, v) { this._map.set(k, String(v)); },
      removeItem(k) { this._map.delete(k); },
    },
    location: { pathname: `/c/${cascadeId}`, href: `https://local.antigravity/c/${cascadeId}`, protocol: 'https:' },
    document: doc,
    getComputedStyle: (el) => ({
      display: el?.style?.display || 'block',
      visibility: el?.style?.visibility || 'visible',
      overflowY: el?.style?.overflowY || el?.style?.getPropertyValue?.('overflow-y') || 'visible',
      backgroundColor: 'rgb(255, 255, 255)',
      color: 'rgb(22, 22, 22)',
      getPropertyValue: () => '',
    }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);

  function inject(cfgOverride = {}) {
    const expr = cdp.buildInjectExpression({
      language,
      palette: 'claude',
      composerRestyle: true,
      mascot: 'crab',
      homeRipple: false,
      smoothCaret: false,
      usageStatsEnabled: false,
      pollIntervalMs: 60_000,
      ...cfgOverride,
    });
    vm.runInContext(expr, ctx);
    advanceMs(60);
  }

  function remove() {
    vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
  }

  function triggerSync(cfgPatch = {}) {
    sandbox.window.__agClaudeStudio?.refreshConfig?.({
      language: sandbox.window.__agClaudeStudio?.getConfig?.()?.language || language,
      ...cfgPatch,
    });
    advanceMs(60);
  }

  return {
    ctx,
    sandbox,
    doc,
    body,
    makeEl,
    inject,
    remove,
    advanceMs,
    countActiveIntervals,
    triggerSync,
  };
}

function buildRealisticV237Conversation(env, {
  cascadeId = '11111111-1111-4111-8111-111111111111',
  headerText = '已达到基础模型配额上限',
  bodyText = '你当前套餐的基础配额将于 2026/12/3 17:57:20 刷新。如需立即继续使用此模型，请开启 AI 额度超额计费。',
  viewPlansLabel = '查看套餐',
  overagesLabel = '允许超额',
  includeViewPlans = true,
  slotHeight = 40,
  scrollTop = 960,
  scrollHeight = 1000,
  clientHeight = 400,
} = {}) {
  const view = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });

  // Scrollable conversation stream container with realistic 5-child static outer div.relative.w-full
  const scrollArea = env.makeEl('div', { className: 'overflow-y-auto', overflowY: 'auto' });
  scrollArea.scrollHeight = scrollHeight;
  scrollArea.clientHeight = clientHeight;
  scrollArea.scrollTop = scrollTop;

  const staticOuter = env.makeEl('div', { className: 'relative w-full' });
  const topSentinel = env.makeEl('div', { className: 'h-px' });
  const loadEarlier = env.makeEl('div', { className: 'load-earlier' });
  const msgList = env.makeEl('div', { className: 'relative flex flex-col gap-y-3' });
  const agentResp = env.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: '已完成前两步修改。' });
  msgList.appendChild(agentResp);
  const bottomSentinel = env.makeEl('div', { className: 'h-px' });
  const bottomSpacer = env.makeEl('div', { className: 'h-[48px]' });
  bottomSpacer.style.height = '48px';

  staticOuter.appendChild(topSentinel);
  staticOuter.appendChild(loadEarlier);
  staticOuter.appendChild(msgList);
  staticOuter.appendChild(bottomSentinel);
  staticOuter.appendChild(bottomSpacer);
  scrollArea.appendChild(staticOuter);

  // Real v2.37.0 agent-input-box: child 0 = floating quota slot, child 1 = composer shell
  const inputBox = env.makeEl('div', { className: 'flex flex-col', attrs: { 'data-testid': 'agent-input-box' } });
  const quotaSlot = env.makeEl('div', {
    className: 'relative z-[1] flex flex-col gap-2 w-full hidden-if-empty mb-2',
    rectHeight: slotHeight,
  });

  const quotaCard = env.makeEl('div', { className: 'floating-quota-card' });
  const headerRow = env.makeEl('div', { className: 'quota-card-header' });
  const titleEl = env.makeEl('span', { text: headerText });
  const closeBtn = env.makeEl('button', { attrs: { 'aria-label': 'Close' }, text: '×' });
  headerRow.appendChild(titleEl);
  headerRow.appendChild(closeBtn);
  const bodyEl = env.makeEl('p', { text: bodyText });
  const actionRow = env.makeEl('div', { className: 'quota-card-actions' });
  let plansBtn = null;
  if (includeViewPlans) {
    plansBtn = env.makeEl('button', { text: viewPlansLabel });
    actionRow.appendChild(plansBtn);
  }
  const overagesBtn = env.makeEl('button', { text: overagesLabel });
  actionRow.appendChild(overagesBtn);

  quotaCard.appendChild(headerRow);
  quotaCard.appendChild(bodyEl);
  quotaCard.appendChild(actionRow);
  quotaSlot.appendChild(quotaCard);

  const composerShell = env.makeEl('div', {
    id: 'antigravity.agentSidePanelInputBox',
    className: 'surface-composer',
  });
  const composerCard = env.makeEl('div', { className: 'surface-composer-card' });
  const editor = env.makeEl('div', { attrs: { 'data-lexical-editor': 'true', contenteditable: 'true' } });
  const voiceBtn = env.makeEl('button', { attrs: { 'data-testid': 'voice-start-button', 'aria-label': 'Voice input' } });
  const sendBtn = env.makeEl('button', { attrs: { type: 'submit', 'aria-label': 'Send message' }, text: 'Send' });
  sendBtn.style.display = 'none';
  composerCard.appendChild(editor);
  composerCard.appendChild(voiceBtn);
  composerCard.appendChild(sendBtn);
  composerShell.appendChild(composerCard);

  inputBox.appendChild(quotaSlot);
  inputBox.appendChild(composerShell);

  view.appendChild(scrollArea);
  view.appendChild(inputBox);
  env.body.appendChild(view);

  return {
    view,
    scrollArea,
    staticOuter,
    msgList,
    bottomSpacer,
    inputBox,
    quotaSlot,
    quotaCard,
    headerRow,
    titleEl,
    closeBtn,
    bodyEl,
    actionRow,
    plansBtn,
    overagesBtn,
    composerShell,
    composerCard,
    editor,
    voiceBtn,
    sendBtn,
  };
}

// ── 3. Slim Banner Tagging + Temporarily Hide Crab/HUD/Rim + Cleanup ────────

test('Type B card in agent-input-box tags slim banner & data-ag-cs-quota-slim-active (hiding crab, top HUD bar, and rim progress without touching switches), skips 46px queued clearance, and cleans up on unmount or style off', () => {
  const env = createClaudeUiTestEnv({ language: 'zh-CN' });
  const dom = buildRealisticV237Conversation(env, { slotHeight: 40 });
  env.inject({ mascot: 'crab', hudTopBar: true, hudRimProgress: true, palette: 'claude', composerRestyle: true });

  // Official card, slot, and inputBox tagged cleanly without moving any React DOM node
  assert.equal(dom.quotaCard.getAttribute('data-ag-cs-quota-banner'), 'slim');
  assert.equal(dom.quotaSlot.getAttribute('data-ag-cs-quota-slot'), '1');
  assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');
  assert.equal(dom.headerRow.getAttribute('data-ag-cs-quota-head'), '1');
  assert.equal(dom.headerRow.getAttribute('data-ag-cs-quota-head-has-close'), '1');
  assert.equal(dom.titleEl.getAttribute('data-ag-cs-quota-title'), '1');
  assert.equal(dom.bodyEl.getAttribute('data-ag-cs-quota-body'), '1');
  assert.equal(dom.bodyEl.getAttribute('title'), dom.bodyEl.textContent);
  assert.equal(dom.actionRow.getAttribute('data-ag-cs-quota-actions'), '1');
  assert.equal(dom.closeBtn.getAttribute('data-ag-cs-quota-close'), '1');
  assert.equal(dom.quotaCard.parentElement, dom.quotaSlot, 'Never move React quotaCard node');

  // syncCrabClearance skips 46px margin-bottom and does not lift crab (crab is temporarily hidden via CSS)
  assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-queued'), false);
  assert.equal(dom.quotaSlot.style.getPropertyValue('margin-bottom'), '');
  assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
  assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');

  // Disabling Claude style (host palette + composerRestyle=false) cleans slim attrs and restores crab/HUD/rim visibility
  env.triggerSync({ palette: 'host', composerRestyle: false });
  assert.equal(dom.quotaCard.hasAttribute('data-ag-cs-quota-banner'), false);
  assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-quota-slot'), false);
  assert.equal(dom.inputBox.hasAttribute('data-ag-cs-quota-slim-active'), false);
  assert.equal(dom.bodyEl.hasAttribute('title'), false);
  assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
  assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');

  // Re-enable Claude style -> re-tags slim-active; then remove quota card -> full cleanup
  env.triggerSync({ palette: 'claude', composerRestyle: true });
  assert.equal(dom.quotaCard.getAttribute('data-ag-cs-quota-banner'), 'slim');
  assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');

  dom.quotaCard.remove();
  env.triggerSync();
  assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-quota-slot'), false);
  assert.equal(dom.inputBox.hasAttribute('data-ag-cs-quota-slim-active'), false);
  assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
  assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');
  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);

  env.remove();
});

// ── 4. Standalone In-Chat Claude Card Mount, Status, Actions, & Scroll Guard ─

test('in-chat Claude quota card mounts in static outer container (outside gap-y-3), renders fixed checkbox + status line + Try again & View plans proxy, and respects scroll guard', async () => {
  const inserted = [];
  let dom;
  const env = createClaudeUiTestEnv({
    language: 'zh-CN',
    initialNow: new Date(2026, 11, 3, 17, 5, 10, 0).getTime(),
    onExecCommand(cmd, val, activeEl) {
      if (cmd === 'insertText' && activeEl === dom.editor) {
        inserted.push(val);
        Promise.resolve().then(() => {
          dom.editor.appendChild(env.makeEl('p', { text: val }));
          dom.voiceBtn.style.display = 'none';
          dom.sendBtn.style.display = '';
        });
        return true;
      }
      return false;
    },
  });

  // Case A: User is near bottom (dist = 1000 - 560 - 400 = 40 <= 80) -> auto-scrolls to bottom on first mount
  dom = buildRealisticV237Conversation(env, {
    scrollTop: 560,
    scrollHeight: 1000,
    clientHeight: 400,
  });
  dom.sendBtn.addEventListener('click', () => {
    dom.editor.children = [];
    dom.sendBtn.style.display = 'none';
  });

  env.inject();

  const chatCard = env.doc.querySelector('.ag-cs-quota-chat-card');
  assert.ok(chatCard, 'In-chat Claude quota card must mount');
  assert.equal(chatCard.getAttribute('data-ag-no-i18n'), '1');
  assert.equal(chatCard.getAttribute('data-ag-cs-quota-chat-card'), '1');
  assert.equal(chatCard.parentElement, dom.staticOuter, 'Must mount inside static div.relative.w-full');
  assert.equal(dom.msgList.contains(chatCard), false, 'Must NEVER mount inside dynamic gap-y-3 message list');
  assert.equal(chatCard.nextSibling, dom.bottomSpacer, 'Mounts cleanly before bottom 48px spacer');
  assert.equal(dom.scrollArea.scrollTop, dom.scrollArea.scrollHeight, 'Auto-scrolls when near bottom (<= 80px)');

  // Header & body elements
  assert.equal(chatCard.querySelector('.ag-cs-quota-chat-title').textContent, '已达到基础模型配额上限');
  const wrap = chatCard.querySelector('.ag-cs-quota-retry-wrap');
  const input = wrap.querySelector('.ag-cs-quota-retry-input');
  const textEl = wrap.querySelector('.ag-cs-quota-retry-text');
  const statusEl = chatCard.querySelector('.ag-cs-quota-chat-status');
  const tryAgainBtn = chatCard.querySelector('.ag-cs-quota-chat-btn.is-secondary');
  const openUsageBtn = chatCard.querySelector('.ag-cs-quota-chat-btn.is-primary');

  assert.equal(textEl.textContent, '额度恢复后自动继续');
  assert.equal(statusEl.hasAttribute('hidden'), true);
  assert.equal(tryAgainBtn.textContent, '立即重试');
  assert.equal(openUsageBtn.querySelector('.ag-cs-quota-chat-btn-label').textContent, '查看套餐');

  // Checking checkbox keeps checkbox text fixed and reveals clock + countdown in status line above
  input.checked = true;
  input.dispatchEvent({ type: 'change' });
  assert.equal(textEl.textContent, '额度恢复后自动继续', 'Checkbox label must never jump width');
  assert.equal(statusEl.hasAttribute('hidden'), false);
  assert.equal(statusEl.textContent, '将于 17:58 自动继续 · 剩余 53:10');

  // Switching language live updates checkbox label, status line, and buttons in English
  env.triggerSync({ language: 'en' });
  assert.equal(textEl.textContent, 'Auto-continue when limits reset');
  assert.ok(statusEl.textContent.startsWith('Auto-resuming at 5:58 PM · '));
  assert.equal(tryAgainBtn.textContent, 'Try again');
  assert.equal(openUsageBtn.querySelector('.ag-cs-quota-chat-btn-label').textContent, 'Open usage settings');

  // Uncheck -> status line hides again
  input.checked = false;
  input.dispatchEvent({ type: 'change' });
  assert.equal(statusEl.hasAttribute('hidden'), true);
  assert.equal(env.countActiveIntervals(), 0);

  // [查看套餐] proxies click to native View plans button
  openUsageBtn.click();
  assert.equal(dom.plansBtn.clicks, 1);

  // [立即重试] respects non-empty user draft without overwriting
  dom.editor.appendChild(env.makeEl('p', { text: 'Keep my draft' }));
  tryAgainBtn.click();
  assert.equal(inserted.length, 0);
  assert.equal(dom.sendBtn.clicks, 0);

  // Empty editor -> [立即重试] sends single-shot resume prompt without arming backoff
  dom.editor.children = [];
  tryAgainBtn.click();
  await Promise.resolve();
  await Promise.resolve();
  env.advanceMs(50);
  assert.equal(inserted.length, 1);
  assert.equal(dom.sendBtn.clicks, 1);
  assert.equal(input.checked, false, 'Manual Try again must not force auto-continue checkbox on');
  assert.equal(env.countActiveIntervals(), 0);

  env.remove();

  // Case B: User scrolled up reading older history (dist = 1000 - 200 - 400 = 400 > 80) -> NEVER hijacks scroll
  const envB = createClaudeUiTestEnv({ language: 'zh-CN' });
  const domB = buildRealisticV237Conversation(envB, {
    includeViewPlans: false,
    scrollTop: 200,
    scrollHeight: 1000,
    clientHeight: 400,
  });
  envB.inject();
  assert.equal(domB.scrollArea.scrollTop, 200, 'Must NOT hijack scroll when user is > 80px above bottom');
  const openBtnB = envB.doc.querySelector('.ag-cs-quota-chat-btn.is-primary');
  assert.equal(openBtnB.hasAttribute('hidden'), true, 'Primary View plans button hides when native button absent');
  envB.remove();
});

// ── 5. Full Cleanup on × Close, quotaAutoRetry=false, destroy() & CSS Rules ─

test('clicking official close ×, disabling quotaAutoRetry, and destroy()/REMOVE_EXPRESSION zero out chat card, slim tags, crab lift, and timers', () => {
  // Path A: Clicking official slim banner × close button
  {
    const env = createClaudeUiTestEnv({ language: 'zh-CN' });
    const dom = buildRealisticV237Conversation(env, { slotHeight: 42 });
    env.inject();

    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
    assert.equal(dom.quotaCard.getAttribute('data-ag-cs-quota-banner'), 'slim');
    assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');

    dom.closeBtn.click();
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
    assert.equal(dom.quotaCard.hasAttribute('data-ag-cs-quota-banner'), false);
    assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-quota-slot'), false);
    assert.equal(dom.inputBox.hasAttribute('data-ag-cs-quota-slim-active'), false);
    assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
    assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');
    assert.equal(env.countActiveIntervals(), 0);

    // Subsequent sync does not resurrect dismissed card
    env.triggerSync();
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
    env.remove();
  }

  // Path B: Toggling cfg.quotaAutoRetry = false
  {
    const env = createClaudeUiTestEnv({ language: 'zh-CN' });
    const dom = buildRealisticV237Conversation(env, { slotHeight: 40 });
    env.inject();
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 1);
    assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');

    env.triggerSync({ quotaAutoRetry: false });
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
    assert.equal(dom.quotaCard.hasAttribute('data-ag-cs-quota-banner'), false);
    assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-quota-slot'), false);
    assert.equal(dom.inputBox.hasAttribute('data-ag-cs-quota-slim-active'), false);
    assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
    assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');
    env.remove();
  }

  // Path C: destroy() / REMOVE_EXPRESSION full teardown
  {
    const env = createClaudeUiTestEnv({ language: 'en' });
    const dom = buildRealisticV237Conversation(env, { slotHeight: 40 });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);
    assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');

    env.remove();
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-retry-wrap').length, 0);
    assert.equal(dom.quotaCard.hasAttribute('data-ag-cs-quota-banner'), false);
    assert.equal(dom.quotaSlot.hasAttribute('data-ag-cs-quota-slot'), false);
    assert.equal(dom.inputBox.hasAttribute('data-ag-cs-quota-slim-active'), false);
    assert.equal(dom.headerRow.hasAttribute('data-ag-cs-quota-head'), false);
    assert.equal(dom.bodyEl.hasAttribute('data-ag-cs-quota-body'), false);
    assert.equal(dom.actionRow.hasAttribute('data-ag-cs-quota-actions'), false);
    assert.equal(dom.closeBtn.hasAttribute('data-ag-cs-quota-close'), false);
    assert.equal(dom.composerCard.hasAttribute('data-ag-cs-crab-lifted'), false);
    assert.equal(dom.composerCard.style.getPropertyValue('--ag-cs-crab-lift'), '');
    assert.equal(env.countActiveIntervals(), 0);
  }

  // CSS & REMOVE_EXPRESSION invariants
  const css = cdp.readCss();
  assert.ok(css.includes('[data-ag-cs-quota-slim-active="1"] .ag-cs-crab'), 'Slim banner must hide Clawd crab');
  assert.ok(css.includes('[data-ag-cs-quota-slim-active="1"] .ag-cs-hud-top-bar'), 'Slim banner must hide top context HUD bar');
  assert.ok(css.includes('[data-ag-cs-quota-slim-active="1"] .ag-cs-hud-rim-progress'), 'Slim banner must hide rim progress line');
  assert.ok(css.includes('[data-ag-cs-quota-slim-active="1"] [data-ag-cs-rim="1"]'), 'Slim banner must hide rim border shadow');
  const quotaSection = css.slice(css.indexOf('/* ── Quota Exhausted Banner Auto-Retry Checkbox'));
  assert.ok(!quotaSection.includes(':has('), 'Quota dual-layer CSS must never use :has()');
  assert.ok(!quotaSection.includes('scrollbar-width'), 'Quota dual-layer CSS must never use scrollbar-width');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-quota-chat-card'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('--ag-cs-crab-lift'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-banner'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-slim-active'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-summary'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-plans-hidden'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-trim-turn'));
});

test('slim banner sets Claude-style summary attr without mutating text, hides duplicate View plans button, and trims final turn min-height with full cleanup', () => {
  const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
  const sameDayTarget = new Date(2026, 11, 3, 23, 10, 0, 0).getTime();
  const crossDayTarget = new Date(2026, 11, 8, 14, 8, 40, 0).getTime();

  assert.equal(
    quotaRetryCore.getQuotaChatCardStrings('zh-CN').slimSummary(sameDayTarget, now),
    '开启超额以继续工作 · 23:10 刷新'
  );
  assert.equal(
    quotaRetryCore.getQuotaChatCardStrings('zh-CN').slimSummary(crossDayTarget, now),
    '开启超额以继续工作 · 12/8 周二 14:08 刷新'
  );
  assert.equal(
    quotaRetryCore.getQuotaChatCardStrings('en').slimSummary(sameDayTarget, now),
    'Get more usage to keep working · Resets at 11:10 PM'
  );
  assert.equal(
    quotaRetryCore.getQuotaChatCardStrings('en').slimSummary(crossDayTarget, now),
    'Get more usage to keep working · Resets Tue, Dec 8, 2:08 PM'
  );

  const env = createClaudeUiTestEnv({ language: 'zh-CN', initialNow: now });
  const dom = buildRealisticV237Conversation(env, {
    bodyText: "Your plan's baseline quota will refresh on 2026/12/8 14:08:40. To continue using this model now, enable AI Credit overages.",
  });
  env.inject();

  // 1. Original text untouched, Claude summary set on attribute
  assert.ok(dom.bodyEl.textContent.includes('2026/12/8 14:08:40'));
  assert.equal(
    dom.bodyEl.getAttribute('data-ag-cs-quota-summary'),
    '开启超额以继续工作 · 12/8 周二 14:08 刷新'
  );

  // 2. Duplicate native View plans button marked hidden while overages stays visible and chat card proxy still clicks it
  assert.equal(dom.plansBtn.getAttribute('data-ag-cs-quota-plans-hidden'), '1');
  assert.equal(dom.overagesBtn.hasAttribute('data-ag-cs-quota-plans-hidden'), false);
  const openUsageBtn = env.doc.querySelector('.ag-cs-quota-chat-btn.is-primary');
  assert.ok(openUsageBtn);
  openUsageBtn.click();
  assert.equal(dom.plansBtn.clicks, 1);

  // 3. Last turn inside gap-y-3 marked for min-height trim to remove large gap above chat card
  const lastTurn = dom.msgList.lastElementChild;
  assert.equal(lastTurn.getAttribute('data-ag-cs-quota-trim-turn'), '1');

  // 4. Close × clears summary, hidden button attr, and turn trim attr
  dom.closeBtn.click();
  assert.equal(dom.bodyEl.hasAttribute('data-ag-cs-quota-summary'), false);
  assert.equal(dom.plansBtn.hasAttribute('data-ag-cs-quota-plans-hidden'), false);
  assert.equal(lastTurn.hasAttribute('data-ag-cs-quota-trim-turn'), false);
  env.remove();
});

test('Type A native Retry banner renders unified Claude-style card, hides native shell cleanly, proxies Try again/Upgrade/Close, and restores native on remove', () => {
  const now = new Date(2026, 11, 3, 17, 0, 0, 0).getTime();
  const env = createClaudeUiTestEnv({ language: 'zh-CN', initialNow: now });

  const view = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '11111111-1111-4111-8111-111111111111' } });
  const banner = env.makeEl('div', { className: 'quota-error-banner' });
  const head = env.makeEl('div', { className: 'quota-head' });
  head.appendChild(env.makeEl('span', { text: '已达到模型配额上限' }));
  const closeBtn = env.makeEl('button', { attrs: { 'aria-label': 'Close' }, text: '×' });
  head.appendChild(closeBtn);
  const body = env.makeEl('p', { text: '个人配额已用尽，将于 1小时23分钟56秒后重置。' });
  const actions = env.makeEl('div', { className: 'quota-actions' });
  const upgradeBtn = env.makeEl('button', { text: '查看套餐' });
  const retryBtn = env.makeEl('button', { text: '重试' });
  actions.appendChild(upgradeBtn);
  actions.appendChild(retryBtn);
  banner.appendChild(head);
  banner.appendChild(body);
  banner.appendChild(actions);
  view.appendChild(banner);
  env.body.appendChild(view);

  env.inject();

  const chatCard = env.doc.querySelector('.ag-cs-quota-chat-card');
  assert.ok(chatCard, 'Type A should render unified Claude-style chat card');
  assert.equal(chatCard.getAttribute('data-ag-cs-quota-mode'), 'retry');
  assert.equal(banner.nextSibling, chatCard);
  assert.equal(banner.getAttribute('data-ag-cs-quota-typea-hidden'), '1');
  assert.equal(chatCard.querySelector('.ag-cs-quota-chat-title').textContent, '已达到模型配额上限');
  assert.equal(chatCard.querySelector('.ag-cs-quota-retry-text').textContent, '额度恢复后自动重试');
  assert.ok(chatCard.querySelector('.ag-cs-quota-chat-status').textContent.includes('重置'));

  // Proxy buttons click native Retry and Upgrade buttons
  chatCard.querySelector('.ag-cs-quota-chat-btn.is-secondary').click();
  assert.equal(retryBtn.clicks, 1);
  chatCard.querySelector('.ag-cs-quota-chat-btn.is-primary').click();
  assert.equal(upgradeBtn.clicks, 1);

  // Teardown restores native Type A shell cleanly
  env.remove();
  assert.equal(banner.hasAttribute('data-ag-cs-quota-typea-hidden'), false);
  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-quota-typea-hidden'));
});

test('Type B chat card never floats to top of centered conversation-view during switch hydration and always re-attaches below msgList', () => {
  const env = createClaudeUiTestEnv({ language: 'zh-CN' });
  const dom = buildRealisticV237Conversation(env, { slotHeight: 40 });
  dom.view.className = 'w-full flex h-full min-h-0 flex-col items-center relative isolate outline-none overflow-y-auto';

  // Simulate conversation switch: scroll container unmounts while agent-input-box stays mounted
  dom.scrollArea.remove();

  env.inject();
  // Must NOT mount directly inside centered conversation-view while msgList is absent,
  // yet bottom slim banner & crab/HUD/rim suppression MUST already be active (zero native flash during loading spinner)
  assert.equal(env.doc.querySelectorAll('.ag-cs-quota-chat-card').length, 0);
  assert.equal(dom.quotaCard.getAttribute('data-ag-cs-quota-banner'), 'slim');
  assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');

  // Even during a transient activeCid mismatch while switching conversations, bottom slim banner stays slim
  dom.view.setAttribute('data-cascade-id', '22222222-2222-4222-8222-222222222222');
  env.triggerSync();
  assert.equal(dom.quotaCard.getAttribute('data-ag-cs-quota-banner'), 'slim');
  assert.equal(dom.inputBox.getAttribute('data-ag-cs-quota-slim-active'), '1');
  dom.view.setAttribute('data-cascade-id', '11111111-1111-4111-8111-111111111111');

  // React finishes hydrating new conversation scroll container before inputBox
  const newScroll = env.makeEl('div', { className: 'h-full overflow-y-auto' });
  const newOuter = env.makeEl('div', { className: 'relative w-full' });
  const newMsgList = env.makeEl('div', { className: 'relative flex flex-col gap-y-3' });
  const nestedGap = env.makeEl('div', { className: 'flex flex-col gap-y-3' });
  const turn = env.makeEl('div', { className: 'flex items-start' });
  turn.appendChild(nestedGap);
  turn.appendChild(env.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: '最新回复' }));
  newMsgList.appendChild(turn);
  const newSpacer = env.makeEl('div', { className: 'h-[48px]' });
  newSpacer.style.height = '48px';
  newOuter.appendChild(newMsgList);
  newOuter.appendChild(newSpacer);
  newScroll.appendChild(newOuter);
  dom.view.insertBefore(newScroll, dom.inputBox);

  env.triggerSync();
  const chatCard = env.doc.querySelector('.ag-cs-quota-chat-card');
  assert.ok(chatCard, 'Chat card should mount once msgList hydrates');
  assert.ok(chatCard.parentElement === newOuter, 'Must mount in outermost msgList parent, not nested gap-y-3 or centered view');
  assert.ok(chatCard.nextSibling === newSpacer, 'Must sit immediately before bottom spacer');

  // If React swaps out scroll container again while card exists, never trap it in centered view; re-attach on next hydration
  newScroll.remove();
  env.triggerSync();
  assert.ok(chatCard.parentElement !== dom.view, 'Must never fall back into centered conversation-view');

  const thirdScroll = env.makeEl('div', { className: 'h-full overflow-y-auto' });
  const thirdOuter = env.makeEl('div', { className: 'relative w-full' });
  const thirdMsgList = env.makeEl('div', { className: 'relative flex flex-col gap-y-3' });
  thirdMsgList.appendChild(env.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: '第三段回复' }));
  thirdOuter.appendChild(thirdMsgList);
  thirdScroll.appendChild(thirdOuter);
  dom.view.insertBefore(thirdScroll, dom.inputBox);

  env.triggerSync();
  assert.ok(chatCard.parentElement === thirdOuter, 'Must re-attach to bottom of new conversation outer');
  assert.equal(chatCard.nextSibling, null);
  env.remove();
});
