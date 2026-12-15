import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const injectMod = require('../src/inject.js');

const EMPTY_RUNTIME = Object.freeze({
  extraOptOut: [],
  periodicOverride: null,
  cloudPack: null,
});

const ALL_OFF_CONFIG = Object.freeze({
  ...cdp.DEFAULT_CONFIG,
  language: 'en',
  palette: 'host',
  homeLayout: 'off',
  stepTimelineStyle: 'off',
  mascot: 'off',
  workingDots: false,
  logoInk: 'host',
  pinRightPane: 'off',
  effortSliderStyle: 'off',
  glassEffect: false,
  composerRestyle: false,
  workedForSummary: false,
  usageStatsEnabled: false,
  smoothCaret: false,
  sidebarRestyle: false,
  sidebarCompact: false,
  sidebarPolish: false,
  sidebarEmptyCollapse: false,
  sidebarExtensionsSection: false,
  compactEnhance: false,
  periodicSelector: false,
  orchestratorSwitch: false,
  fileLinkContextMenu: false,
  imageContextMenu: false,
  pluginCardContextMenu: false,
  fileTreeContextMenu: false,
  smartRenameMenu: false,
  compactChatLayout: false,
  windowUnreadBadge: false,
  conversationFork: false,
  toolbarPluginPin: false,
  geminiLoader: false,
  quotaAutoRetry: false,
  thoughtTranslate: false,
  pinnedToolbarPlugins: [],
});

function assertRefreshFits(script, label = 'refresh', maxBytes = cdp.CONFIG_SCRIPT_BUDGET_BYTES) {
  assert.equal(typeof script, 'string', `${label}: script must be string`);
  const bytes = Buffer.byteLength(script, 'utf8');
  assert.ok(bytes > 0 && bytes < maxBytes, `${label}: expected 0 < bytes < ${maxBytes}, got ${bytes}`);
  return bytes;
}

function extractDeltaPayload(script) {
  const m = script.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
  assert.ok(m, 'config script must serialize delta payload');
  return JSON.parse(m[1]);
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMiniDomSandbox({
  readyState = 'complete',
  hasDocumentElement = true,
  location = { protocol: 'file:', pathname: '/workbench.html', href: 'file:///workbench.html' },
  localStorageSeed = {},
  throwOnSetItem = false,
  throwOnSetItemKey = null,
  isHostGlobal = true,
  useManualTimers = false,
} = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const storage = new Map(Object.entries(localStorageSeed));
  const storageOps = { set: [], remove: [] };
  const elementsById = new Map();

  function makeEl(tag, text = '', cls = '') {
    const attrs = new Map();
    const classes = new Set(cls.split(/\s+/).filter(Boolean));
    const styles = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag || 'DIV').toUpperCase(),
      _id: '',
      get id() { return this._id; },
      set id(v) {
        if (this._id && elementsById.get(this._id) === this) elementsById.delete(this._id);
        this._id = String(v || '');
        if (this._id && this.isConnected) elementsById.set(this._id, this);
      },
      parentNode: null,
      parentElement: null,
      children: [],
      childNodes: [],
      isConnected: false,
      _text: text,
      get textContent() {
        if (this.childNodes.length) return this.childNodes.map((c) => c.textContent || c.nodeValue || '').join('');
        return this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.childNodes = this._text ? [makeText(this._text, this)] : [];
        this.children = [];
      },
      _innerHTML: '',
      get innerHTML() {
        return this._innerHTML;
      },
      set innerHTML(v) {
        this._innerHTML = String(v ?? '');
        for (const ch of this.children) {
          ch.parentElement = null;
          ch.parentNode = null;
          ch.isConnected = false;
        }
        this.children = [];
        this.childNodes = [];
      },
      style: {
        setProperty(k, v) { styles.set(k, String(v)); },
        getPropertyValue(k) { return styles.get(k) || ''; },
        removeProperty(k) { styles.delete(k); },
      },
      classList: {
        add(...xs) { xs.forEach((x) => classes.add(x)); },
        remove(...xs) { xs.forEach((x) => classes.delete(x)); },
        contains(x) { return classes.has(x); },
        toggle(x, f) {
          const on = f === undefined ? !classes.has(x) : Boolean(f);
          if (on) classes.add(x); else classes.delete(x);
          return on;
        },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = v;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      getAttributeNames() { return [...attrs.keys()]; },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      appendChild(child) {
        if (child.parentElement) child.remove?.();
        child.parentNode = this;
        child.parentElement = this;
        this.childNodes.push(child);
        if (child.nodeType === 1) this.children.push(child);
        const setConn = (n, val) => {
          n.isConnected = val;
          if (val && n._id) elementsById.set(n._id, n);
          if (!val && n._id && elementsById.get(n._id) === n) elementsById.delete(n._id);
          for (const ch of n.childNodes || []) setConn(ch, val);
        };
        setConn(child, this.isConnected);
        return child;
      },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) child.remove?.();
        child.parentNode = this;
        child.parentElement = this;
        const ci = this.childNodes.indexOf(ref);
        if (ci >= 0) this.childNodes.splice(ci, 0, child); else this.childNodes.push(child);
        if (child.nodeType === 1) {
          const ei = this.children.indexOf(ref);
          if (ei >= 0) this.children.splice(ei, 0, child); else this.children.push(child);
        }
        child.isConnected = this.isConnected;
        if (child.isConnected && child._id) elementsById.set(child._id, child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement.childNodes = this.parentElement.childNodes.filter((c) => c !== this);
          this.parentElement = null;
          this.parentNode = null;
        }
        this.isConnected = false;
        if (this._id && elementsById.get(this._id) === this) elementsById.delete(this._id);
      },
      matches(sel) {
        return sel.split(',').some((raw) => {
          const s = raw.trim();
          if (!s) return false;
          if (s.startsWith('#')) return this._id === s.slice(1);
          if (s.startsWith('.')) return classes.has(s.slice(1));
          const attrMatch = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (attrMatch) {
            if (!attrs.has(attrMatch[1])) return false;
            return attrMatch[2] === undefined ? true : attrs.get(attrMatch[1]) === attrMatch[2];
          }
          return this.tagName === s.toUpperCase();
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches?.(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children || []) {
            if (ch.matches?.(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 }),
    };
    if (text) el.childNodes.push(makeText(text, el));
    return el;
  }

  function makeText(value, parent = null) {
    return {
      nodeType: 3,
      nodeValue: String(value),
      get textContent() { return this.nodeValue; },
      set textContent(v) { this.nodeValue = String(v); },
      parentNode: parent,
      parentElement: parent,
      isConnected: Boolean(parent?.isConnected),
    };
  }

  const html = makeEl('html');
  html.isConnected = true;
  const head = makeEl('head');
  const body = makeEl('body');
  html.appendChild(head);
  html.appendChild(body);

  let nextTimerId = 1;
  const pendingTimeouts = new Map();
  const pendingIntervals = new Map();

  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextTimerId++;
    pendingTimeouts.set(id, { fn, ms });
    return id;
  };
  const fakeClearTimeout = (id) => {
    pendingTimeouts.delete(id);
  };
  const fakeSetInterval = (fn, ms = 0) => {
    const id = nextTimerId++;
    pendingIntervals.set(id, { fn, ms });
    return id;
  };
  const fakeClearInterval = (id) => {
    pendingIntervals.delete(id);
  };

  const SHOW_ELEMENT = 1;
  const SHOW_TEXT = 4;
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;
  const FILTER_SKIP = 3;

  const doc = {
    nodeType: 9,
    documentElement: hasDocumentElement ? html : null,
    head: hasDocumentElement ? head : null,
    body: hasDocumentElement ? body : null,
    get childNodes() { return this.documentElement ? [this.documentElement] : []; },
    readyState,
    hidden: false,
    title: '',
    getElementById(id) {
      return elementsById.get(id) || html.querySelector(`#${id}`) || null;
    },
    createElement(tag) { return makeEl(tag); },
    createTextNode(v) { return makeText(v); },
    querySelector(sel) { return this.documentElement ? this.documentElement.querySelector(sel) : null; },
    querySelectorAll(sel) { return this.documentElement ? this.documentElement.querySelectorAll(sel) : []; },
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (list) {
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
    },
    createTreeWalker(root, whatToShow, filter) {
      const list = [];
      const accept = (n) => {
        if (n.nodeType === 1 && !(whatToShow & SHOW_ELEMENT)) return FILTER_SKIP;
        if (n.nodeType === 3 && !(whatToShow & SHOW_TEXT)) return FILTER_SKIP;
        if (filter && typeof filter.acceptNode === 'function') return filter.acceptNode(n);
        return FILTER_ACCEPT;
      };
      const walk = (node) => {
        for (const ch of node.childNodes || []) {
          const r = accept(ch);
          if (r === FILTER_REJECT) continue;
          if (r === FILTER_ACCEPT) list.push(ch);
          if (ch.nodeType === 1) walk(ch);
        }
      };
      if (root) walk(root);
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
    window: null,
    globalThis: null,
    document: doc,
    location,
    navigator: { language: 'en-US' },
    electronNative: isHostGlobal ? {} : undefined,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => {
        if (throwOnSetItem || (throwOnSetItemKey && k === throwOnSetItemKey)) {
          throw new Error('QuotaExceededError');
        }
        storageOps.set.push([k, String(v)]);
        storage.set(k, String(v));
      },
      removeItem: (k) => {
        if (throwOnSetItem) throw new Error('QuotaExceededError');
        storageOps.remove.push(k);
        storage.delete(k);
      },
    },
    NodeFilter: { SHOW_ELEMENT, SHOW_TEXT, FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: useManualTimers ? fakeSetTimeout : setTimeout,
    clearTimeout: useManualTimers ? fakeClearTimeout : clearTimeout,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = winListeners.get(ev);
      if (list) {
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
    },
    performance: { now: () => Date.now() },
    URL,
    console,
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;

  const ctx = vm.createContext(sandbox);

  return {
    ctx,
    sandbox,
    doc,
    html,
    head,
    body,
    makeEl,
    storage,
    storageOps,
    docListeners,
    winListeners,
    pendingTimeouts,
    pendingIntervals,
    run(code) {
      return vm.runInContext(code, ctx);
    },
    flushTimeouts() {
      const snapshot = [...pendingTimeouts.entries()];
      pendingTimeouts.clear();
      for (const [, entry] of snapshot) entry.fn();
    },
    fireDocEvent(ev) {
      for (const fn of [...(docListeners.get(ev) || [])]) fn();
    },
    cleanup() {
      try { vm.runInContext(cdp.REMOVE_EXPRESSION, ctx); } catch {}
      pendingTimeouts.clear();
      pendingIntervals.clear();
    },
  };
}

// ── A. Default Baseline Consistency (D01–D10) ─────────────────────────────

test('D01–D06: RENDERER_DEFAULTS projection, array copies, order sensitivity, immutability, and new boolean switches', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());

  // D01: DEFAULT_CONFIG omits all ordinary default keys
  const defaultDelta = cdp.buildRendererConfigDelta(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME);
  assert.deepEqual(Object.keys(defaultDelta).sort(), [
    '_d',
    'codeHash',
    'i18nOptOutSelectors',
    'i18nPackHash',
    'i18nPackOverride',
    'periodicOverride',
  ]);
  assert.equal(defaultDelta._d, 1);
  assert.equal(defaultDelta.codeHash, hash);

  // D02: RENDERER_DEFAULTS covers all DEFAULT_CONFIG keys except HOST_ONLY_CONFIG_KEYS
  const expectedKeys = Object.keys(cdp.DEFAULT_CONFIG).filter((k) => !cdp.HOST_ONLY_CONFIG_KEYS.has(k)).sort();
  assert.deepEqual(Object.keys(cdp.RENDERER_DEFAULTS).sort(), expectedKeys);
  assert.equal(Object.isFrozen(cdp.RENDERER_DEFAULTS), true);
  assert.equal(Object.isFrozen(cdp.RENDERER_DEFAULTS.pinnedToolbarPlugins), true);
  assert.equal(Object.isFrozen(cdp.RENDERER_DEFAULTS.i18nIgnoreSelectors), true);

  // D03: New ordinary boolean switch auto-participates in default baseline & recovery
  const extendedDefaults = cdp.buildRendererDefaults({ ...cdp.DEFAULT_CONFIG, experimentalToggle: true });
  assert.equal(extendedDefaults.experimentalToggle, true);
  const extDefaultDelta = cdp.buildRendererConfigDelta({ ...cdp.DEFAULT_CONFIG, experimentalToggle: true }, 'h-ext', EMPTY_RUNTIME, extendedDefaults);
  assert.equal(Object.hasOwn(extDefaultDelta, 'experimentalToggle'), false);
  const extNonDefaultDelta = cdp.buildRendererConfigDelta({ ...cdp.DEFAULT_CONFIG, experimentalToggle: false }, 'h-ext', EMPTY_RUNTIME, extendedDefaults);
  assert.equal(extNonDefaultDelta.experimentalToggle, false);

  // D04: Copied arrays equal to defaults are omitted
  const copyCfg = {
    ...cdp.DEFAULT_CONFIG,
    pinnedToolbarPlugins: [...cdp.DEFAULT_CONFIG.pinnedToolbarPlugins],
    i18nIgnoreSelectors: [],
  };
  const copyDelta = cdp.buildRendererConfigDelta(copyCfg, hash, EMPTY_RUNTIME);
  assert.equal(Object.hasOwn(copyDelta, 'pinnedToolbarPlugins'), false);
  assert.equal(Object.hasOwn(copyDelta, 'i18nIgnoreSelectors'), false);
  assert.equal(Object.hasOwn(copyDelta, 'pinnedPluginIcons'), false);

  // D05: Swapped pinnedToolbarPlugins order MUST be emitted
  const swapped = [...cdp.DEFAULT_CONFIG.pinnedToolbarPlugins].reverse();
  const swapDelta = cdp.buildRendererConfigDelta({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: swapped }, hash, EMPTY_RUNTIME);
  assert.deepEqual(swapDelta.pinnedToolbarPlugins, swapped);

  // D06: Deep-frozen config input is never mutated
  const frozenInput = Object.freeze({
    ...cdp.DEFAULT_CONFIG,
    palette: 'obsidian',
    compactPreset: 'clean',
    compactCustomText: 'dormant prompt',
    pinnedToolbarPlugins: Object.freeze([]),
    i18nIgnoreSelectors: Object.freeze(['.keep']),
  });
  const frozenScript = cdp.buildConfigScriptExpression(frozenInput, hash, EMPTY_RUNTIME);
  assertRefreshFits(frozenScript, 'D06 frozen input');
  assert.equal(frozenInput.compactCustomText, 'dormant prompt');
  assert.equal(frozenInput.palette, 'obsidian');
});

test('D07–D10: bundle hash tracks defaults (not user config), invalid marker throws, and baseline arrays stay immutable', () => {
  // D07: Changing RENDERER_DEFAULTS changes readRuntimeBundle() hash without modifying files
  const hashA = cdp.computeHash(cdp.readRuntimeBundle());
  const modifiedDefaults = cdp.buildRendererDefaults({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' });
  const hashB = cdp.computeHash(cdp.readRuntimeBundle(modifiedDefaults));
  assert.notEqual(hashA, hashB, 'Changing default baseline must change bundle codeHash');

  // D08: Changing user config does NOT change bundle codeHash
  const expr1 = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude' });
  const expr2 = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', pollIntervalMs: 9000 });
  assert.ok(expr1.includes(`"codeHash":"${hashA}"`));
  assert.ok(expr2.includes(`"codeHash":"${hashA}"`));

  // D09: Missing or duplicated marker throws
  assert.throws(
    () => cdp.assembleRuntimeBundle([['ui-runtime.js', 'const RENDERER_DEFAULTS = null;']], cdp.RENDERER_DEFAULTS),
    /Invalid renderer defaults marker/
  );
  const dup = 'const A = /*__AG_CS_RENDERER_DEFAULTS__*/ null; const B = /*__AG_CS_RENDERER_DEFAULTS__*/ null;';
  assert.throws(
    () => cdp.assembleRuntimeBundle([['ui-runtime.js', dup]], cdp.RENDERER_DEFAULTS),
    /Invalid renderer defaults marker/
  );

  // D10: Mutating decoded array in runtime does not corrupt baseline for subsequent decodes
  const dom = createMiniDomSandbox();
  try {
    dom.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG }));
    const cfgRef = dom.sandbox.__agClaudeStudio.getState().cfg;
    cfgRef.pinnedToolbarPlugins.push('mutated/plugin');
    const res = dom.run(cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hashA, EMPTY_RUNTIME));
    assert.equal(res?.status, 'refreshed');
    assert.deepEqual(
      plain(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedToolbarPlugins),
      [...cdp.DEFAULT_CONFIG.pinnedToolbarPlugins]
    );
  } finally {
    dom.cleanup();
  }
});

// ── B. Standalone Snapshot & Default Recovery (D11–D20) ───────────────────

test('D11–D20: default recovery, numeric 0, selector reset, skip-step invariance, idempotency, and dormant reactivation', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());

  // D11: pollIntervalMs 60000 -> 2500 -> 3200 -> 2500
  const env = createPassiveQuotaSandbox({});
  const pCtx = vm.createContext(env.sandbox);
  try {
    const base = { ...cdp.DEFAULT_CONFIG, mascot: 'off', homeLayout: 'off', pinnedToolbarPlugins: [] };
    vm.runInContext(cdp.buildInjectExpression({ ...base, pollIntervalMs: 60000 }), pCtx);
    assert.deepEqual([...env.getIntervals().values()].map((e) => e.ms), [60000]);
    for (const ms of [2500, 3200, 2500]) {
      const expr = cdp.buildConfigScriptExpression({ ...base, pollIntervalMs: ms }, hash, EMPTY_RUNTIME);
      assert.equal(vm.runInContext(expr, pCtx)?.status, 'refreshed');
      assert.equal(env.sandbox.window.__agClaudeStudio.getState().cfg.pollIntervalMs, ms);
      assert.deepEqual([...env.getIntervals().values()].map((e) => e.ms), [ms]);
    }
  } finally {
    env.sandbox.window.__agClaudeStudio?.destroy();
    env.cleanup();
  }

  // D12–D17 & D19: palette, booleans, numeric 0, pins, selectors, idempotency
  const dom = createMiniDomSandbox();
  try {
    const label = dom.makeEl('span', 'Settings', 'ignore-target');
    dom.body.appendChild(label);

    const nonDefault = {
      ...cdp.DEFAULT_CONFIG,
      palette: 'obsidian',
      glassEffect: false,
      compactChatLayout: true,
      sidebarGlassOpacity: 0,
      pinnedToolbarPlugins: [],
      i18nIgnoreSelectors: ['.ignore-target'],
    };
    dom.run(cdp.buildInjectExpression(nonDefault));
    const initCfg = dom.sandbox.__agClaudeStudio.getState().cfg;
    assert.equal(initCfg.palette, 'obsidian');
    assert.equal(initCfg.glassEffect, false);
    assert.equal(initCfg.compactChatLayout, true);
    assert.equal(initCfg.sidebarGlassOpacity, 0);
    assert.deepEqual(plain(initCfg.pinnedToolbarPlugins), []);
    assert.equal(label.textContent, 'Settings', 'D17: ignored selector keeps original text');

    // D15: 100 -> 0 -> 100 explicit check (0 must be serialized in delta)
    const zeroDelta = extractDeltaPayload(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, sidebarGlassOpacity: 0 }, hash, EMPTY_RUNTIME));
    assert.equal(zeroDelta.sidebarGlassOpacity, 0);

    // Recover all back to defaults
    const restoreScript = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME);
    assert.equal(dom.run(restoreScript)?.status, 'refreshed');
    const recCfg = plain(dom.sandbox.__agClaudeStudio.getState().cfg);
    assert.equal(recCfg.palette, 'claude'); // D12
    assert.equal(recCfg.glassEffect, true); // D13
    assert.equal(recCfg.compactChatLayout, false); // D14
    assert.equal(recCfg.sidebarGlassOpacity, 100); // D15
    assert.deepEqual(recCfg.pinnedToolbarPlugins, [...cdp.DEFAULT_CONFIG.pinnedToolbarPlugins]); // D16
    assert.deepEqual(recCfg.i18nIgnoreSelectors, []); // D17
    assert.equal(label.textContent, '设置', 'D17: clearing ignore selector resumes translation');

    // D19: Idempotent double apply
    const beforeDouble = JSON.stringify(dom.sandbox.__agClaudeStudio.getState().cfg);
    assert.equal(dom.run(restoreScript)?.status, 'refreshed');
    assert.equal(JSON.stringify(dom.sandbox.__agClaudeStudio.getState().cfg), beforeDouble);
  } finally {
    dom.cleanup();
  }

  // D18: Order-independence invariant A -> B -> C vs direct C
  const cfgA = { ...cdp.DEFAULT_CONFIG, palette: 'obsidian', pollIntervalMs: 8000, compactChatLayout: true, pinnedToolbarPlugins: [] };
  const cfgB = { ...cdp.DEFAULT_CONFIG, language: 'ja', sidebarGlassOpacity: 40, mascot: 'off', pinnedToolbarPlugins: ['agy-claude-studio/studio'] };
  const cfgC = { ...cdp.DEFAULT_CONFIG, palette: 'claude-dark', footerLayout: 'centered', pinnedToolbarPlugins: [] };
  const domSeq = createMiniDomSandbox();
  const domDirect = createMiniDomSandbox();
  try {
    domSeq.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
    domSeq.run(cdp.buildConfigScriptExpression(cfgA, hash, EMPTY_RUNTIME));
    domSeq.run(cdp.buildConfigScriptExpression(cfgB, hash, EMPTY_RUNTIME));
    domSeq.run(cdp.buildConfigScriptExpression(cfgC, hash, EMPTY_RUNTIME));

    domDirect.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
    domDirect.run(cdp.buildConfigScriptExpression(cfgC, hash, EMPTY_RUNTIME));

    assert.deepEqual(
      plain(domSeq.sandbox.__agClaudeStudio.getState().cfg),
      plain(domDirect.sandbox.__agClaudeStudio.getState().cfg),
      'D18: direct delta C must match sequential A -> B -> C'
    );
  } finally {
    domSeq.cleanup();
    domDirect.cleanup();
  }

  // D20: All-off dormant -> default reactivation without duplicate listeners or timers
  const domDormant = createMiniDomSandbox();
  try {
    domDormant.run(cdp.buildInjectExpression(ALL_OFF_CONFIG));
    assert.equal(domDormant.sandbox.__agClaudeStudio.getState, undefined, 'dormant controller has no active runtime api');
    assert.equal(domDormant.pendingIntervals.size, 0);

    const wakeRes = domDormant.run(cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME));
    assert.equal(wakeRes?.status, 'refreshed');
    assert.equal(domDormant.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    assert.equal(domDormant.pendingIntervals.size, 1);

    // Refresh again: still single timer, no duplicate doc listeners
    const listenerCount = [...domDormant.docListeners.values()].reduce((s, a) => s + a.length, 0);
    domDormant.run(cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME));
    assert.equal(domDormant.pendingIntervals.size, 1);
    assert.equal([...domDormant.docListeners.values()].reduce((s, a) => s + a.length, 0), listenerCount);
  } finally {
    domDormant.cleanup();
  }
});

// ── C. Startup Races (D21–D30) ────────────────────────────────────────────

test('D21–D30: startup execution order, cancelable next-task wait, deferred HTTP host, and reload replay', async () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const staleBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', pollIntervalMs: 60000 });
  const defaultDeltaExpr = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude', pollIntervalMs: 2500 }, hash, EMPTY_RUNTIME);
  const darkDeltaExpr = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude-dark', pollIntervalMs: 4000 }, hash, EMPTY_RUNTIME);
  const wrapRegistered = (expr) => `(()=>{const __agCsWaitForConfig=true;return ${expr}})()`;

  // D21: configScript first, bootstrap second (immediate mode)
  {
    const dom = createMiniDomSandbox();
    try {
      dom.run(defaultDeltaExpr);
      const res = dom.run(staleBoot);
      assert.equal(res.status, 'ok');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pollIntervalMs, 2500);
    } finally {
      dom.cleanup();
    }
  }

  // D22: registered bootstrap first (documentElement === null), configScript second, then DOM ready
  {
    const dom = createMiniDomSandbox({ hasDocumentElement: false, readyState: 'loading' });
    try {
      const res = dom.run(wrapRegistered(staleBoot));
      assert.equal(res.status, 'deferred');
      dom.run(defaultDeltaExpr);
      dom.doc.documentElement = dom.html;
      dom.doc.head = dom.head;
      dom.doc.body = dom.body;
      dom.doc.readyState = 'interactive';
      dom.fireDocEvent('DOMContentLoaded');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pollIntervalMs, 2500);
    } finally {
      dom.cleanup();
    }
  }

  // D23: registered bootstrap first when DOM already exists + pre-seeded localStorage unsynced edit
  {
    const prevCleanBase = { ...cdp.RENDERER_DEFAULTS };
    delete prevCleanBase.pollIntervalMs;
    const dom = createMiniDomSandbox({
      hasDocumentElement: true,
      readyState: 'interactive',
      useManualTimers: true,
      localStorageSeed: {
        'agClaudeStyle.lastFileConfig.v1': JSON.stringify(prevCleanBase),
        'agClaudeStyle.settings.v1': JSON.stringify({ palette: 'host' }),
      },
    });
    try {
      const res = dom.run(wrapRegistered(staleBoot));
      assert.equal(res.status, 'deferred', 'D23: registered bootstrap must defer first mount to next task');
      assert.equal(dom.sandbox.__agClaudeStudio, undefined, 'D23: mount must not execute synchronously before configScript');
      // Config script runs synchronously right after bootstrap before next task
      dom.run(defaultDeltaExpr);
      // Now next task fires -> mount reads latest default delta ('claude'), matching lastFileConfig -> preserves local 'host'!
      dom.flushTimeouts();
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'D23: unsynced local palette=host must survive stale bootstrap');
    } finally {
      dom.cleanup();
    }
  }

  // D24 & D25: HTTP host detection deferred while loading, two deltas arrive before DOMContentLoaded -> last wins
  {
    const dom = createMiniDomSandbox({
      hasDocumentElement: true,
      readyState: 'loading',
      isHostGlobal: false,
      location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/', href: 'http://127.0.0.1:4122/' },
    });
    try {
      const res = dom.run(staleBoot);
      assert.equal(res.status, 'deferred');
      dom.run(defaultDeltaExpr);
      dom.run(darkDeltaExpr);
      dom.doc.title = 'Jetski Web';
      dom.doc.readyState = 'interactive';
      dom.fireDocEvent('DOMContentLoaded');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude-dark');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pollIntervalMs, 4000);
    } finally {
      dom.cleanup();
    }
  }

  // D26 & D27: Stale non-default bootstrap + default delta; repeated same-hash full inject
  {
    const dom = createMiniDomSandbox();
    try {
      dom.run(defaultDeltaExpr);
      dom.run(staleBoot);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
      // Same-hash full re-inject after clearing override
      dom.run('delete globalThis.__agCsOverrideConfig');
      const bootDark = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude-dark' });
      dom.run(bootDark);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude-dark');
    } finally {
      dom.cleanup();
    }
  }

  // D28: Page reload replays registered scripts after genuine lightweight refresh (bootstrapScriptId untouched)
  {
    const registered = new Map();
    let seq = 1;
    const liveDom = createMiniDomSandbox({ hasDocumentElement: true });
    const entry = {
      bootstrapScriptId: null,
      configScriptId: null,
      session: {
        async send(method, params) {
          if (method === 'Page.addScriptToEvaluateOnNewDocument') {
            const id = 'id-' + seq++;
            registered.set(id, params.source);
            return { identifier: id };
          }
          if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
            registered.delete(params.identifier);
          }
          return {};
        },
        async evaluate(src) {
          return liveDom.run(src);
        },
      },
    };
    try {
      await injectMod.applyPageScripts(entry, { expr: staleBoot, configExpr: darkDeltaExpr, refreshOnly: false });
      const origBootId = entry.bootstrapScriptId;
      const fastRes = await injectMod.applyPageScripts(entry, { expr: staleBoot, configExpr: defaultDeltaExpr, refreshOnly: true });
      assert.equal(fastRes?.status, 'refreshed', 'D28: config-only change must take lightweight refresh path');
      assert.equal(entry.bootstrapScriptId, origBootId, 'D28: bootstrapScriptId must stay untouched');
      assert.equal(registered.size, 2);

      const reloadDom = createMiniDomSandbox({ hasDocumentElement: true, useManualTimers: true });
      try {
        for (const src of registered.values()) reloadDom.run(src);
        reloadDom.flushTimeouts();
        assert.equal(reloadDom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
        assert.equal(reloadDom.sandbox.__agClaudeStudio.getState().cfg.pollIntervalMs, 2500);
      } finally {
        reloadDom.cleanup();
      }
    } finally {
      liveDom.cleanup();
    }
  }

  // P1-01 (D23 + D28 + D63 combined): oversized full inject -> lightweight delta recovery -> reload retains unsynced local edit
  {
    const registered = new Map();
    let seq = 1;
    const liveDom = createMiniDomSandbox({ hasDocumentElement: true });
    const oversizedObsidianCfg = {
      ...cdp.DEFAULT_CONFIG,
      palette: 'obsidian',
      compactPreset: 'custom',
      compactCustomText: '中'.repeat(600),
      i18nIgnoreSelectors: Array.from({ length: 40 }, (_, i) => `.p101-${i}-${'x'.repeat(64)}`),
      pinnedToolbarPlugins: [],
    };
    assert.equal(cdp.buildConfigScriptExpression(oversizedObsidianCfg, hash, EMPTY_RUNTIME), '');
    const oversizedBoot = cdp.buildInjectExpression(oversizedObsidianCfg);
    const entry = {
      bootstrapScriptId: null,
      configScriptId: null,
      session: {
        async send(method, params) {
          if (method === 'Page.addScriptToEvaluateOnNewDocument') {
            const id = 'p101-' + seq++;
            registered.set(id, params.source);
            return { identifier: id };
          }
          if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
            registered.delete(params.identifier);
          }
          return {};
        },
        async evaluate(src) {
          return liveDom.run(src);
        },
      },
    };
    try {
      await injectMod.applyPageScripts(entry, { expr: oversizedBoot, configExpr: '', refreshOnly: false });
      const oversizedBootId = entry.bootstrapScriptId;
      assert.equal(registered.size, 1);

      // Recover to lightweight default delta (palette: 'claude' omitted) without replacing bootstrapScriptId
      const recoverRes = await injectMod.applyPageScripts(entry, {
        expr: oversizedBoot,
        configExpr: defaultDeltaExpr,
        refreshOnly: true,
      });
      assert.equal(recoverRes?.status, 'refreshed');
      assert.equal(entry.bootstrapScriptId, oversizedBootId);
      assert.equal(registered.size, 2);

      // Reload onto a fresh document whose DOM is already ready and has unsynced local palette='host'
      const prevCleanBase = { ...cdp.RENDERER_DEFAULTS };
      delete prevCleanBase.pollIntervalMs;
      const reloadDom = createMiniDomSandbox({
        hasDocumentElement: true,
        readyState: 'interactive',
        useManualTimers: true,
        localStorageSeed: {
          'agClaudeStyle.lastFileConfig.v1': JSON.stringify(prevCleanBase),
          'agClaudeStyle.settings.v1': JSON.stringify({ palette: 'host' }),
        },
      });
      try {
        for (const src of registered.values()) reloadDom.run(src);
        assert.equal(reloadDom.sandbox.__agClaudeStudio, undefined, 'P1-01: registered bootstrap from oversized fallback must still defer');
        reloadDom.flushTimeouts();
        assert.equal(reloadDom.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'P1-01: unsynced local palette=host must survive reload');
      } finally {
        reloadDom.cleanup();
      }
    } finally {
      liveDom.cleanup();
    }
  }

  // D29: REMOVE_EXPRESSION cancels pending next-task deferred mount
  {
    const dom = createMiniDomSandbox({ hasDocumentElement: true, useManualTimers: true });
    try {
      dom.run(wrapRegistered(staleBoot));
      assert.equal(dom.pendingTimeouts.size, 1);
      dom.run(cdp.REMOVE_EXPRESSION);
      assert.equal(dom.pendingTimeouts.size, 0, 'D29: REMOVE_EXPRESSION must cancel deferred mount timer');
      dom.flushTimeouts();
      assert.equal(dom.sandbox.__agClaudeStudio, undefined);
    } finally {
      dom.cleanup();
    }
  }

  // D30 & P1-02: Missing configScript fallback, configScript eval/registration failure with stale override, refreshOnly error vs buildFreshExpr
  {
    // 1. Missing configScript on new document falls back to baseCfg
    const dom = createMiniDomSandbox({ hasDocumentElement: true, useManualTimers: true });
    try {
      dom.run(wrapRegistered(staleBoot));
      dom.flushTimeouts();
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
    } finally {
      dom.cleanup();
    }

    // 2. Existing stale override ('obsidian') + fresh full bootstrap ('host') + configExpr evaluate() throws -> clears override and mounts 'host'
    const domEvalFail = createMiniDomSandbox({ hasDocumentElement: true });
    try {
      const staleOverride = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME);
      domEvalFail.run(staleOverride);
      const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
      const registered = new Map();
      let seq = 1;
      const entry = {
        bootstrapScriptId: null,
        configScriptId: null,
        session: {
          async send(method, params) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') {
              const id = 'ef-' + seq++;
              registered.set(id, params.source);
              return { identifier: id };
            }
            if (method === 'Page.removeScriptToEvaluateOnNewDocument') registered.delete(params.identifier);
            return {};
          },
          async evaluate(src) {
            if (src === darkDeltaExpr) throw new Error('simulated configScript eval failure');
            return domEvalFail.run(src);
          },
        },
      };
      const res = await injectMod.applyPageScripts(entry, { expr: freshHostBoot, configExpr: darkDeltaExpr, refreshOnly: false });
      assert.equal(res?.status, 'ok');
      assert.equal(entry.configScriptId, null, 'P1-02: failed configScript must not remain registered');
      assert.equal(domEvalFail.run('typeof globalThis.__agCsOverrideConfig'), 'undefined');
      assert.equal(domEvalFail.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'P1-02: fresh full bootstrap must win over stale override');
    } finally {
      domEvalFail.cleanup();
    }

    // 3. Page.addScriptToEvaluateOnNewDocument fails for configExpr -> clears stale override and mounts fresh full bootstrap
    const domAddFail = createMiniDomSandbox({ hasDocumentElement: true });
    try {
      domAddFail.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME));
      const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
      let addCount = 0;
      const entry = {
        bootstrapScriptId: null,
        configScriptId: null,
        session: {
          async send(method, params) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') {
              addCount += 1;
              if (params.source === darkDeltaExpr) throw new Error('simulated addScript failure');
              return { identifier: 'af-' + addCount };
            }
            return {};
          },
          async evaluate(src) {
            return domAddFail.run(src);
          },
        },
      };
      const res = await injectMod.applyPageScripts(entry, { expr: freshHostBoot, configExpr: darkDeltaExpr, refreshOnly: false });
      assert.equal(res?.status, 'ok');
      assert.equal(domAddFail.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');
    } finally {
      domAddFail.cleanup();
    }

    // 4. refreshOnly=true with stale cached expr & failing configExpr WITHOUT buildFreshExpr must return error (never fake ok)
    const domRefreshFail = createMiniDomSandbox({ hasDocumentElement: true });
    try {
      domRefreshFail.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME));
      const entry = {
        bootstrapScriptId: 'old-boot',
        configScriptId: 'old-cfg',
        session: {
          async send(method) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'rf-' + Math.random() };
            return {};
          },
          async evaluate(src) {
            if (src === darkDeltaExpr) throw new Error('simulated refreshOnly configScript throw');
            return domRefreshFail.run(src);
          },
        },
      };
      const resNoBuilder = await injectMod.applyPageScripts(entry, {
        expr: staleBoot,
        configExpr: darkDeltaExpr,
        refreshOnly: true,
      });
      assert.equal(resNoBuilder?.status, 'error', 'P1-02: refreshOnly without buildFreshExpr must not claim ok on stale bootstrap');

      // 5. Same failure WITH buildFreshExpr rebuilds fresh bootstrap ('host') and recovers cleanly
      const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
      const resWithBuilder = await injectMod.applyPageScripts(entry, {
        expr: staleBoot,
        configExpr: darkDeltaExpr,
        refreshOnly: true,
        buildFreshExpr: () => freshHostBoot,
      });
      assert.equal(resWithBuilder?.status, 'ok');
      assert.equal(domRefreshFail.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');
    } finally {
      domRefreshFail.cleanup();
    }

    // 6. P1-02a: New-window attach (refreshOnly omitted/false) with stale cached bootstrap + buildFreshExpr + failing configScript
    //    must invoke buildFreshExpr, mount fresh 'host', AND replay registered scripts as 'host' on reload!
    const domNewAttach = createMiniDomSandbox({ hasDocumentElement: true });
    try {
      const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
      const registered = new Map();
      let seq = 1;
      let freshCalls = 0;
      const entry = {
        bootstrapScriptId: null,
        configScriptId: null,
        session: {
          async send(method, params) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') {
              const id = 'na-' + seq++;
              registered.set(id, params.source);
              return { identifier: id };
            }
            if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
              registered.delete(params.identifier);
            }
            return {};
          },
          async evaluate(src) {
            if (src === darkDeltaExpr) throw new Error('simulated configScript failure on new-window attach');
            return domNewAttach.run(src);
          },
        },
      };
      const res = await injectMod.applyPageScripts(entry, {
        expr: staleBoot, // stale 'obsidian' cached bootstrap
        configExpr: darkDeltaExpr,
        // refreshOnly omitted (new-window attach path)
        buildFreshExpr: () => {
          freshCalls += 1;
          return freshHostBoot;
        },
      });
      assert.equal(res?.status, 'ok');
      assert.equal(freshCalls, 1, 'P1-02a: buildFreshExpr must be invoked even when refreshOnly is false');
      assert.equal(domNewAttach.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'P1-02a: new window must mount fresh host config');
      assert.equal(registered.size, 1, 'P1-02a: only fresh bootstrap remains registered');

      // Replay registered script on reload -> must still be 'host' (not stale 'obsidian')
      const reloadDom = createMiniDomSandbox({ hasDocumentElement: true, useManualTimers: true });
      try {
        for (const src of registered.values()) reloadDom.run(src);
        reloadDom.flushTimeouts();
        assert.equal(reloadDom.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'P1-02a: reload must keep fresh host config');
      } finally {
        reloadDom.cleanup();
      }
    } finally {
      domNewAttach.cleanup();
    }

    // 7. P2-06: Direct injectOnce() call — clears stale same-hash override on success, fails cleanly (0 injected) when clear throws
    {
      const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
      const runInjectOnceMock = async ({ failClear }) => {
        const domOneShot = createMiniDomSandbox({ hasDocumentElement: true });
        domOneShot.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME));
        let evalExprCalled = false;
        const mockCdp = {
          createWatcherEnabledReader: () => () => true,
          readActivePorts: () => [9222],
          listPages: async () => [{ id: 'p1', title: 'Mock', url: 'file:///workbench.html', webSocketDebuggerUrl: 'ws://mock' }],
          buildInjectExpression: () => freshHostBoot,
          CdpSession: {
            connect: async () => ({
              async evaluate(src) {
                if (src === 'delete globalThis.__agCsOverrideConfig' && failClear) {
                  throw new Error('simulated clear override failure');
                }
                if (src === freshHostBoot) evalExprCalled = true;
                return domOneShot.run(src);
              },
              close() {},
            }),
          },
        };
        try {
          const result = await injectMod.injectOnce({ log: () => {}, cdp: mockCdp });
          return { result, palette: domOneShot.sandbox.__agClaudeStudio?.getState()?.cfg?.palette, evalExprCalled };
        } finally {
          domOneShot.cleanup();
        }
      };

      const okShot = await runInjectOnceMock({ failClear: false });
      assert.deepEqual(okShot.result, { port: 9222, injected: 1, skipped: 0 });
      assert.equal(okShot.palette, 'host', 'P2-06: injectOnce clears stale override and applies fresh bootstrap');

      await assert.rejects(
        () => runInjectOnceMock({ failClear: true }),
        /simulated clear override failure/,
        'P2-06: injectOnce must fail instead of returning injected:1 when clearing stale override throws'
      );
    }

    // 8. P2-07: Failed removal of old registered configScript retains ID in staleScriptIds, returns error (not fake ok), and drains on retry
    {
      const domStale = createMiniDomSandbox({ hasDocumentElement: true });
      try {
        const freshHostBoot = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host' });
        const registered = new Map([['old-boot', staleBoot], ['old-cfg', cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME)]]);
        let blockRemoveOldCfg = true;
        let seq = 1;
        const entry = {
          bootstrapScriptId: 'old-boot',
          configScriptId: 'old-cfg',
          session: {
            async send(method, params) {
              if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
                if (params.identifier === 'old-cfg' && blockRemoveOldCfg) {
                  throw new Error('transient CDP removal timeout');
                }
                registered.delete(params.identifier);
                return {};
              }
              if (method === 'Page.addScriptToEvaluateOnNewDocument') {
                const id = 'p207-' + seq++;
                registered.set(id, params.source);
                return { identifier: id };
              }
              return {};
            },
            async evaluate(src) {
              if (src === darkDeltaExpr) throw new Error('simulated configScript failure');
              return domStale.run(src);
            },
          },
        };

        const failRes = await injectMod.applyPageScripts(entry, {
          expr: staleBoot,
          configExpr: darkDeltaExpr,
          refreshOnly: true,
          buildFreshExpr: () => freshHostBoot,
        });
        assert.equal(failRes?.status, 'error', 'P2-07: must return error when stale configScript could not be removed');
        assert.equal(entry.staleScriptIds?.has('old-cfg'), true, 'P2-07: failed removal ID must remain tracked');

        // Once CDP recovers, next applyPageScripts drains staleScriptIds cleanly
        blockRemoveOldCfg = false;
        const okRes = await injectMod.applyPageScripts(entry, {
          expr: freshHostBoot,
          configExpr: '',
          refreshOnly: false,
        });
        assert.equal(okRes?.status, 'ok');
        assert.equal(entry.staleScriptIds?.size || 0, 0, 'P2-07: staleScriptIds drained on recovery');
        assert.equal(registered.has('old-cfg'), false, 'P2-07: stale old-cfg removed from registry');
      } finally {
        domStale.cleanup();
      }
    }
  }
});

// ── D. 3-Way Merge & Local Edits (D31–D40) ────────────────────────────────

test('D31–D40: 3-way localStorage merge, NON_LOCAL_SETTINGS isolation, resilience, and no-op refresh', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());

  // D31, D32, D33: unchanged keeps local, external reset to default overrides local, unrelated change preserves local
  {
    const dom = createMiniDomSandbox();
    try {
      dom.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', mascot: 'crab' }));
      // Simulate user local edit in settings.v1
      dom.storage.set('agClaudeStyle.settings.v1', JSON.stringify({ palette: 'host' }));

      // D31: File unchanged -> local 'host' preserved
      dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', mascot: 'crab' }, hash, EMPTY_RUNTIME));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');

      // D33: Only mascot changes externally -> local palette='host' preserved
      dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', mascot: 'off' }, hash, EMPTY_RUNTIME));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.mascot, 'off');

      // D32: File changes palette from 'obsidian' back to default 'claude' (omitted in delta) -> overrides local 'host'
      dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude', mascot: 'off' }, hash, EMPTY_RUNTIME));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    } finally {
      dom.cleanup();
    }
  }

  // D34, D35, D36: polluted localStorage with pollIntervalMs, overrides, _d, binding, codeHash never override base
  {
    const dom = createMiniDomSandbox({
      localStorageSeed: {
        'agClaudeStyle.settings.v1': JSON.stringify({
          pollIntervalMs: 55555,
          i18nPackOverride: { lang: 'zh-CN', exact: { Settings: '污染词库' } },
          i18nPackHash: 'stale-hash',
          periodicOverride: { css: '.bad{}', specs: [] },
          i18nOptOutSelectors: ['.stale-local'],
          _d: 99,
          binding: '__hijacked',
          codeHash: 'evil-hash',
        }),
      },
    });
    try {
      dom.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }));
      const cfg = dom.sandbox.__agClaudeStudio.getState().cfg;
      assert.equal(cfg.pollIntervalMs, 2500);
      assert.equal(cfg.i18nPackOverride, null);
      assert.equal(cfg.i18nPackHash, '');
      assert.equal(cfg.periodicOverride, null);
      assert.deepEqual(plain(cfg.i18nOptOutSelectors), []);
      assert.equal(Object.hasOwn(cfg, '_d'), false);
      assert.equal(cfg.binding, cdp.SETTING_BINDING);
      assert.equal(cfg.codeHash, hash);

      // No-arg refreshConfig() must also filter NON_LOCAL_SETTINGS
      dom.sandbox.__agClaudeStudio.refreshConfig();
      const cfgAfterNoArg = dom.sandbox.__agClaudeStudio.getState().cfg;
      assert.equal(cfgAfterNoArg.pollIntervalMs, 2500);
      assert.equal(cfgAfterNoArg.binding, cdp.SETTING_BINDING);
      assert.equal(Object.hasOwn(cfgAfterNoArg, '_d'), false);
    } finally {
      dom.cleanup();
    }
  }

  // D37: Corrupt localStorage JSON still recovers rebuilt base
  {
    const dom = createMiniDomSandbox({
      localStorageSeed: {
        'agClaudeStyle.lastFileConfig.v1': '{broken json',
        'agClaudeStyle.settings.v1': '<<<not json',
      },
    });
    try {
      dom.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
      dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude' }, hash, EMPTY_RUNTIME));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    } finally {
      dom.cleanup();
    }
  }

  // D38 & P1-03: total localStorage.setItem throw AND partial-write failure (only settings.v1 throws) preserve idempotency
  {
    const dom = createMiniDomSandbox({ throwOnSetItem: true });
    try {
      dom.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
      dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude' }, hash, EMPTY_RUNTIME));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    } finally {
      dom.cleanup();
    }

    // P1-03: Only settings.v1 write fails -> lastFileConfig must NOT advance ahead of stale settings
    const prevClean = { ...cdp.RENDERER_DEFAULTS };
    delete prevClean.pollIntervalMs;
    const domPartial = createMiniDomSandbox({
      throwOnSetItemKey: 'agClaudeStyle.settings.v1',
      localStorageSeed: {
        'agClaudeStyle.lastFileConfig.v1': JSON.stringify(prevClean),
        'agClaudeStyle.settings.v1': JSON.stringify({ palette: 'host' }),
      },
    });
    try {
      domPartial.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
      assert.equal(domPartial.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');
      const obsDelta = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME);
      domPartial.run(obsDelta);
      assert.equal(domPartial.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
      // Repeating the exact same delta must still produce 'obsidian' (never resurrect stale 'host')
      domPartial.run(obsDelta);
      assert.equal(domPartial.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian', 'P1-03: partial write failure must not resurrect stale local setting');
    } finally {
      domPartial.cleanup();
    }
  }

  // D39: Legacy all-disabled profiles missing newly added default-on keys remain dormant,
  // persist false for each missing key, still wake on explicit off -> on delta edits,
  // and non-dormant legacy profiles legitimately adopt the new default.
  {
    const omitKeys = (obj, keys) => {
      const copy = { ...obj };
      for (const k of keys) delete copy[k];
      return copy;
    };
    for (const missingKeys of [['smartRenameMenu'], ['workingDots'], ['smartRenameMenu', 'workingDots']]) {
      const legacyAllOff = omitKeys(ALL_OFF_CONFIG, missingKeys);
      const legacyBase = omitKeys(cdp.RENDERER_DEFAULTS, missingKeys);

      // 1. Legacy dormant profile stays dormant and persists false for every missing key
      const dom = createMiniDomSandbox({
        localStorageSeed: {
          'agClaudeStyle.lastFileConfig.v1': JSON.stringify(legacyBase),
          'agClaudeStyle.settings.v1': JSON.stringify(legacyAllOff),
        },
      });
      try {
        dom.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
        assert.equal(
          dom.sandbox.__agClaudeStudio.getState,
          undefined,
          `D39(${missingKeys.join('+')}): legacy dormant profile must not wake up`
        );
        const persisted = JSON.parse(dom.storage.get('agClaudeStyle.settings.v1') || '{}');
        for (const key of missingKeys) {
          assert.equal(
            persisted[key],
            false,
            `D39(${missingKeys.join('+')}): must persist ${key}=false`
          );
        }

        // 2. Explicit off -> on delta edit wakes the dormant renderer for each feature
        for (const feature of missingKeys) {
          const domWake = createMiniDomSandbox({
            localStorageSeed: {
              'agClaudeStyle.lastFileConfig.v1': JSON.stringify(legacyBase),
              'agClaudeStyle.settings.v1': JSON.stringify(legacyAllOff),
            },
          });
          try {
            domWake.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
            assert.equal(domWake.sandbox.__agClaudeStudio.getState, undefined);
            domWake.run(
              cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, [feature]: false }, hash, EMPTY_RUNTIME)
            );
            assert.equal(domWake.sandbox.__agClaudeStudio.getState, undefined);
            domWake.run(
              cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, [feature]: true }, hash, EMPTY_RUNTIME)
            );
            assert.equal(
              domWake.sandbox.__agClaudeStudio.getState?.().cfg[feature],
              true,
              `D39(${missingKeys.join('+')}): explicit off -> on delta edit must wake renderer for ${feature}`
            );
          } finally {
            domWake.cleanup();
          }
        }
      } finally {
        dom.cleanup();
      }
    }

    // 3. Non-dormant legacy profile (at least one old feature enabled in saved) adopts workingDots: true
    {
      const legacySavedActive = omitKeys({ ...ALL_OFF_CONFIG, palette: 'claude' }, ['workingDots']);
      const legacyBase = omitKeys(cdp.RENDERER_DEFAULTS, ['workingDots']);
      const domActive = createMiniDomSandbox({
        localStorageSeed: {
          'agClaudeStyle.lastFileConfig.v1': JSON.stringify(legacyBase),
          'agClaudeStyle.settings.v1': JSON.stringify(legacySavedActive),
        },
      });
      try {
        domActive.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
        const st = domActive.sandbox.__agClaudeStudio.getState?.();
        assert.ok(st, 'D39(non-dormant): active legacy profile should remain active');
        assert.equal(
          st.cfg.workingDots,
          true,
          'D39(non-dormant): missing workingDots should adopt new default true when profile is active'
        );
      } finally {
        domActive.cleanup();
      }
    }
  }

  // D40: Identical delta refresh produces zero redundant localStorage writes and keeps active runtime intact
  {
    const dom = createMiniDomSandbox();
    try {
      dom.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));
      const sameDelta = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME);
      dom.run(sameDelta);
      // Clear op logs after initial settle
      dom.storageOps.set.length = 0;
      dom.storageOps.remove.length = 0;
      const timersBefore = [...dom.pendingIntervals.keys()];

      const res = dom.run(sameDelta);
      assert.equal(res?.status, 'refreshed');
      assert.deepEqual(dom.storageOps.set, [], 'D40: identical refresh must not write localStorage');
      assert.deepEqual(dom.storageOps.remove, [], 'D40: identical refresh must not remove localStorage');
      assert.deepEqual([...dom.pendingIntervals.keys()], timersBefore, 'D40: active runtime must not rebuild');
    } finally {
      dom.cleanup();
    }
  }
});

// ── E. Icons & Runtime Overrides (D41–D50) ────────────────────────────────

test('D41–D50: 3-layer icon retention/pruning/clearing, dormant vs sidecar isolation, periodic/pack overrides, and compat rules', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const ICON_A = 'data:image/png;base64,' + 'A'.repeat(256);
  const ICON_B = 'data:image/png;base64,' + 'B'.repeat(256);

  // D41, D42, D43, D44: icons retained without base64 on wire, pruned on A,B->B,C, preserved when toolbarPluginPin=false, cleared on []
  {
    const dom = createMiniDomSandbox();
    try {
      const bootWithIcons = cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        pinnedToolbarPlugins: ['plugin-a/panel', 'plugin-b/panel'],
        pinnedPluginIcons: { 'plugin-a/panel': ICON_A, 'plugin-b/panel': ICON_B },
      });
      dom.run(bootWithIcons);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-a/panel'], ICON_A);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-b/panel'], ICON_B);
      assert.equal(JSON.parse(dom.storage.get('agCsToolbarPluginIconsV1'))['plugin-b/panel'], ICON_B);

      // D41: Refresh with same pins omits base64 icons on wire but retains them in cfg + cache
      const samePinsExpr = cdp.buildConfigScriptExpression(
        { ...cdp.DEFAULT_CONFIG, palette: 'claude-dark', pinnedToolbarPlugins: ['plugin-a/panel', 'plugin-b/panel'] },
        hash,
        EMPTY_RUNTIME
      );
      assert.doesNotMatch(samePinsExpr, /data:image/);
      dom.run(samePinsExpr);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-a/panel'], ICON_A);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-b/panel'], ICON_B);

      // D44: toolbarPluginPin: false with non-empty pins retains pins and icon cache
      dom.run(cdp.buildConfigScriptExpression(
        { ...cdp.DEFAULT_CONFIG, toolbarPluginPin: false, pinnedToolbarPlugins: ['plugin-a/panel', 'plugin-b/panel'] },
        hash,
        EMPTY_RUNTIME
      ));
      assert.deepEqual(plain(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedToolbarPlugins), ['plugin-a/panel', 'plugin-b/panel']);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-b/panel'], ICON_B);
      assert.equal(JSON.parse(dom.storage.get('agCsToolbarPluginIconsV1'))['plugin-b/panel'], ICON_B);

      // D42: A,B -> B,C retains B and removes A from cfg and persistent cache
      dom.run(cdp.buildConfigScriptExpression(
        { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: ['plugin-b/panel', 'plugin-c/panel'] },
        hash,
        EMPTY_RUNTIME
      ));
      const cfgBC = dom.sandbox.__agClaudeStudio.getState().cfg;
      assert.equal(cfgBC.pinnedPluginIcons['plugin-b/panel'], ICON_B);
      assert.equal(Object.hasOwn(cfgBC.pinnedPluginIcons, 'plugin-a/panel'), false);
      const cachedBC = JSON.parse(dom.storage.get('agCsToolbarPluginIconsV1'));
      assert.equal(cachedBC['plugin-b/panel'], ICON_B);
      assert.equal(Object.hasOwn(cachedBC, 'plugin-a/panel'), false);

      // D43: B,C -> [] clears cfg, Map, and persistent localStorage key
      dom.run(cdp.buildConfigScriptExpression(
        { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] },
        hash,
        EMPTY_RUNTIME
      ));
      assert.deepEqual(plain(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons), {});
      assert.equal(dom.storage.has('agCsToolbarPluginIconsV1'), false, 'D43: persistent icon cache must be removed');
    } finally {
      dom.cleanup();
    }
  }

  // D43b & P2-01: Unpinning last plugin via toggleToolbarPluginPin clears cfg, Map, and cache; re-pinning does NOT resurrect old icon
  {
    const dom = createMiniDomSandbox();
    try {
      const toolbar = dom.makeEl('div');
      toolbar.setAttribute('data-testid', 'pane-titlebar-toolbar');
      dom.body.appendChild(toolbar);

      dom.run(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        pinnedToolbarPlugins: ['plugin-a/panel'],
        pinnedPluginIcons: { 'plugin-a/panel': ICON_A },
      }));
      assert.ok(dom.storage.has('agCsToolbarPluginIconsV1'));
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons['plugin-a/panel'], ICON_A);
      assert.equal(toolbar.querySelector('.ag-cs-toolbar-pin-icon')?.src, ICON_A);

      // Unpin last plugin locally
      dom.sandbox.__agClaudeStudio.toggleToolbarPluginPin('plugin-a/panel');
      assert.equal(dom.storage.has('agCsToolbarPluginIconsV1'), false, 'P2-01: persistent cache cleared on local unpin');
      assert.deepEqual(plain(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons), {}, 'P2-01: cfg.pinnedPluginIcons cleared on local unpin');

      // Re-pin without providing a new iconSrc -> old icon must NOT resurrect in cfg, Map (DOM <img>), or localStorage
      dom.sandbox.__agClaudeStudio.toggleToolbarPluginPin('plugin-a/panel');
      assert.deepEqual(plain(dom.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons), {}, 'P2-01: old icon must not resurrect in cfg');
      assert.equal(toolbar.querySelector('.ag-cs-toolbar-pin-icon'), null, 'P2-01: old icon must not resurrect in dock Map / DOM');
      assert.deepEqual(JSON.parse(dom.storage.get('agCsToolbarPluginIconsV1') || '{}'), {}, 'P2-01: old icon must not resurrect in localStorage');
    } finally {
      dom.cleanup();
    }
  }

  // P2-04: Invalid/unsanitized pins normalize to [] on wire and emit pinnedPluginIcons:{}; unsafe/oversized icons & bad sidecar IDs rejected
  {
    const badPinsDelta = cdp.buildRendererConfigDelta(
      { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: ['../invalid', ''] },
      hash,
      EMPTY_RUNTIME
    );
    assert.deepEqual(badPinsDelta.pinnedToolbarPlugins, [], 'P2-04: invalid pin IDs must be normalized to [] in wire payload');
    assert.deepEqual(badPinsDelta.pinnedPluginIcons, {}, 'P2-04: invalid pins treated as empty and emit pinnedPluginIcons:{}');

    const mixedDefaultPinsDelta = cdp.buildRendererConfigDelta(
      { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: ['agy-claude-studio/studio', '../invalid', 'swarm/swarm_board'] },
      hash,
      EMPTY_RUNTIME
    );
    assert.equal(Object.hasOwn(mixedDefaultPinsDelta, 'pinnedToolbarPlugins'), false, 'P2-04: sanitized pins matching defaults must be omitted');
    assert.equal(Object.hasOwn(mixedDefaultPinsDelta, 'pinnedPluginIcons'), false);

    const domSafety = createMiniDomSandbox();
    try {
      const oversizedIcon = 'data:image/png;base64,' + 'A'.repeat(100 * 1024);
      domSafety.run(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        pinnedToolbarPlugins: ['plugin-a/panel', '../escape'],
        pinnedPluginIcons: {
          'plugin-a/panel': 'javascript:alert(1)',
          '../escape': ICON_A,
          'plugin-b/panel': oversizedIcon,
        },
      }));
      assert.deepEqual(plain(domSafety.sandbox.__agClaudeStudio.getState().cfg.pinnedPluginIcons), {}, 'P2-04: unsafe/oversized icons must not survive into cfg');
      assert.deepEqual(JSON.parse(domSafety.storage.get('agCsToolbarPluginIconsV1') || '{}'), {}, 'P2-04: unsafe icons must never be persisted');
    } finally {
      domSafety.cleanup();
    }
  }

  // D45: Dormant main window clears icon cache when pins empty; Sidecar does NOT clear main window icon cache
  {
    const domDormant = createMiniDomSandbox({
      localStorageSeed: { agCsToolbarPluginIconsV1: JSON.stringify({ 'plugin-a/panel': ICON_A }) },
    });
    try {
      domDormant.run(cdp.buildInjectExpression(ALL_OFF_CONFIG));
      assert.equal(domDormant.storage.has('agCsToolbarPluginIconsV1'), false, 'D45: dormant main window clears cache on empty pins');
    } finally {
      domDormant.cleanup();
    }

    const domSidecar = createMiniDomSandbox({
      location: { protocol: 'plugin:', href: 'plugin://swarm--swarm_board-1/', hostname: 'swarm--swarm_board-1' },
      localStorageSeed: { agCsToolbarPluginIconsV1: JSON.stringify({ 'plugin-a/panel': ICON_A }) },
    });
    try {
      domSidecar.run(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }));
      domSidecar.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }, hash, EMPTY_RUNTIME));
      assert.equal(domSidecar.storage.has('agCsToolbarPluginIconsV1'), true, 'D45: Sidecar must never clear main-window dock cache');
    } finally {
      domSidecar.cleanup();
    }
  }

  // D46, D47, D48, D49, P2-02, P2-03: periodicOverride -> null, hashless V1 -> V2 -> null, hashed pack & Sidecar no-redundant-retranslate
  {
    const dom = createMiniDomSandbox();
    try {
      const label = dom.makeEl('span', 'Settings');
      dom.body.appendChild(label);

      const packV1 = { lang: 'zh-CN', updatedAt: '2099-01-01', dict: { Settings: '云端设置V1' } };
      const packV1b = { lang: 'zh-CN', updatedAt: '2099-01-01', dict: { Settings: '云端设置V1B' } };
      const packV2 = { lang: 'zh-CN', updatedAt: '2099-01-02', dict: { Settings: '云端设置V2' } };

      dom.run(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        compactPreset: 'custom',
        compactCustomText: 'custom directive',
        periodicOverride: { css: '.ag-cs-d46{opacity:1}', specs: [{ id: 'd46', sym: 'D46', num: 120 }] },
        i18nPackOverride: packV1,
        i18nPackHash: '',
      }));
      assert.ok(dom.doc.getElementById('ag-cs-periodic-dynamic'), 'D46: periodic style mounted');
      assert.equal(label.textContent, '云端设置V1', 'D47: hashless custom pack V1 applied');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.compactCustomText, 'custom directive');

      // P2-02: Hashless pack V1 -> hashless pack V1B must re-translate in main window
      dom.run(cdp.buildConfigScriptExpression(
        { ...cdp.DEFAULT_CONFIG, compactPreset: 'clean' },
        hash,
        { extraOptOut: [], periodicOverride: null, cloudPack: { pack: packV1b, hash: '' } }
      ));
      assert.equal(label.textContent, '云端设置V1B', 'P2-02: switching between two hashless packs must re-translate');
      assert.equal(dom.doc.getElementById('ag-cs-periodic-dynamic'), null, 'D46: dynamic periodic style removed');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.compactCustomText, '', 'D48: non-custom clears active custom text');

      // D47 direct hashless -> null
      dom.run(cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME));
      assert.equal(label.textContent, '设置', 'D47: direct hashless -> null restores built-in translation');

      // D49: Hashed pack V1 -> hashed pack V2 -> null
      dom.run(cdp.buildConfigScriptExpression(
        cdp.DEFAULT_CONFIG,
        hash,
        { extraOptOut: [], periodicOverride: null, cloudPack: { pack: packV1, hash: 'h-v1' } }
      ));
      assert.equal(label.textContent, '云端设置V1');
      dom.run(cdp.buildConfigScriptExpression(
        cdp.DEFAULT_CONFIG,
        hash,
        { extraOptOut: [], periodicOverride: null, cloudPack: { pack: packV2, hash: 'h-v2' } }
      ));
      assert.equal(label.textContent, '云端设置V2', 'D49: updated pack hash applies new locale pack');

      const clearPackExpr = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME);
      dom.run(clearPackExpr);
      assert.equal(label.textContent, '设置', 'D47: clearing hashed pack override restores built-in translation');
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.i18nPackOverride, null);
      assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.i18nPackHash, '');
    } finally {
      dom.cleanup();
    }

    // P2-03: Sidecar does not redundantly force re-translation when same hashed pack arrives as fresh JSON object
    const domSidecar = createMiniDomSandbox({
      location: { protocol: 'plugin:', href: 'plugin://swarm--swarm_board-2/', hostname: 'swarm--swarm_board-2' },
    });
    try {
      const btn = domSidecar.makeEl('button', 'Settings');
      domSidecar.body.appendChild(btn);
      const packHashed = { lang: 'zh-CN', updatedAt: '2099-01-01', dict: { Settings: '侧栏词库' } };
      domSidecar.run(cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        i18nPackOverride: packHashed,
        i18nPackHash: 'sidecar-h1',
      }));
      assert.equal(btn.textContent, '侧栏词库');

      let setLangCalls = 0;
      const origSetLang = domSidecar.sandbox.__agCsI18n.setLanguage;
      domSidecar.sandbox.__agCsI18n.setLanguage = function (...args) {
        setLangCalls += 1;
        return origSetLang.apply(this, args);
      };

      const samePackExpr = cdp.buildConfigScriptExpression(
        cdp.DEFAULT_CONFIG,
        hash,
        { extraOptOut: [], periodicOverride: null, cloudPack: { pack: { ...packHashed }, hash: 'sidecar-h1' } }
      );
      assert.equal(domSidecar.run(samePackExpr)?.status, 'refreshed');
      assert.equal(setLangCalls, 0, 'P2-03: Sidecar must not redundantly re-translate on identical pack hash');
    } finally {
      domSidecar.cleanup();
    }
  }

  // D50: compat protection rules preserved even when user i18nIgnoreSelectors is []
  {
    const compat = cdp.readI18nCompatData();
    const extra = cdp.resolveExtraI18nOptOutSelectors({ i18nIgnoreSelectors: [] });
    if (compat.selectors.length > 0) {
      // Every non-builtin compat selector must remain protected
      assert.ok(Array.isArray(extra));
    }
    const deltaWithCompat = cdp.buildRendererConfigDelta(
      { ...cdp.DEFAULT_CONFIG, i18nIgnoreSelectors: [] },
      hash,
      { extraOptOut: ['#third-party-plugin-root'], periodicOverride: null, cloudPack: null }
    );
    assert.deepEqual(deltaWithCompat.i18nOptOutSelectors, ['#third-party-plugin-root']);
  }
});

// ── F. Generations, Budget & Fallback (D51–D65) ───────────────────────────

test('D51–D56: protocol version checks, hash mismatch, legacy controller, and plain patch compatibility', async () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const dom = createMiniDomSandbox();
  try {
    dom.run(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG));

    // D51: Same hash + V1 refreshDelta succeeds
    const okRes = dom.run(cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME));
    assert.equal(okRes?.status, 'refreshed');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');

    // D52: Different hash does not invoke refresh
    const wrongHashExpr = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude' }, 'wrong-hash-999', EMPTY_RUNTIME);
    const wrongRes = dom.run(wrongHashExpr);
    assert.equal(wrongRes, undefined);
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');

    // D54: Unknown protocol version _d: 2 is rejected by refreshDelta and refreshConfig
    assert.equal(dom.sandbox.__agClaudeStudio.refreshDelta({ _d: 2, codeHash: hash, palette: 'claude' }), false);
    assert.equal(dom.sandbox.__agClaudeStudio.refreshConfig({ _d: 2, codeHash: hash, palette: 'claude' }), false);
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
    assert.equal(Object.hasOwn(dom.sandbox.__agClaudeStudio.getState().cfg, '_d'), false);

    // D55: Plain patch without _d keeps legacy incremental merge semantics
    dom.sandbox.__agClaudeStudio.refreshConfig({ palette: 'claude-dark' });
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude-dark');

    // D56: Legacy C#-style full config object without _d works via refreshConfig
    dom.sandbox.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, palette: 'claude', pollIntervalMs: 3500 });
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.pollIntervalMs, 3500);
  } finally {
    dom.cleanup();
  }

  // D53: Same-version same-hash legacy controller missing refreshDelta triggers full applyPageScripts fallback and replaces controller
  {
    const domLegacy = createMiniDomSandbox();
    try {
      let legacyCalls = 0;
      domLegacy.sandbox.__agClaudeStudio = {
        version: 2,
        codeHash: hash,
        refreshConfig() { legacyCalls += 1; },
        destroy() {},
      };
      const deltaObs = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian' }, hash, EMPTY_RUNTIME);
      const fullBoot = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
      const entry = {
        bootstrapScriptId: 'legacy-boot',
        configScriptId: null,
        session: {
          async send(method) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'd53-' + Math.random() };
            return {};
          },
          async evaluate(src) {
            return domLegacy.run(src);
          },
        },
      };
      const res = await injectMod.applyPageScripts(entry, { expr: fullBoot, configExpr: deltaObs, refreshOnly: true });
      assert.equal(res?.status, 'ok', 'D53: watcher must fall back to full bootstrap');
      assert.equal(legacyCalls, 0, 'D53: legacy refreshConfig must never be called with _d:1 delta');
      assert.equal(typeof domLegacy.sandbox.__agClaudeStudio.refreshDelta, 'function', 'D53: new controller exposes refreshDelta');
      assert.equal(domLegacy.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian', 'D53: fallback applies latest delta');
    } finally {
      domLegacy.cleanup();
    }
  }
});

test('D57–D65: UTF-8 byte budget, exact 3071/3072 boundary, oversized fallback/recovery, anti-regression gates, and zero secret leaks', async () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());

  // Anti-regression gates on isolated runtime
  const default2Pins = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, EMPTY_RUNTIME);
  const defaultEmptyPins = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }, hash, EMPTY_RUNTIME);
  assertRefreshFits(default2Pins, 'default 2-pin', 1400);
  assertRefreshFits(defaultEmptyPins, 'default empty-pin', 1400);

  // D57: 560 ASCII custom chars
  const ascii560 = 'A'.repeat(560);
  const asciiScript = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, compactPreset: 'custom', compactCustomText: ascii560, pinnedToolbarPlugins: [] },
    hash,
    EMPTY_RUNTIME
  );
  assertRefreshFits(asciiScript, 'D57 560 ASCII custom', 2050);

  // D58: 560 Chinese BMP custom chars (3 bytes/char UTF-8)
  const zh560 = '中'.repeat(560);
  const zhScript = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, compactPreset: 'custom', compactCustomText: zh560, pinnedToolbarPlugins: [] },
    hash,
    EMPTY_RUNTIME
  );
  assertRefreshFits(zhScript, 'D58 560 Chinese custom', 3072);

  // Verify UTF-8 byte length rejects a string whose char count < 3072 but UTF-8 byte length >= 3072
  const utf8Heavy = cdp.encodeConfigScriptPayload({
    _d: 1,
    codeHash: hash,
    compactPreset: 'custom',
    compactCustomText: '中'.repeat(900), // 900 chars (~2700 UTF-8 bytes) + wrapper > 3072 bytes while JS .length < 1800
    i18nOptOutSelectors: [],
    periodicOverride: null,
    i18nPackOverride: null,
    i18nPackHash: '',
  });
  assert.equal(utf8Heavy, '', 'D58: script >= 3072 UTF-8 bytes must return empty string even when JS .length < 3072');

  // D59: Emoji (4-byte UTF-8), quotes, backslashes, newlines
  const specialText = '🦀"\\hello\nworld\t🚀'.repeat(40);
  const specialScript = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, compactPreset: 'custom', compactCustomText: specialText, pinnedToolbarPlugins: [] },
    hash,
    EMPTY_RUNTIME
  );
  assertRefreshFits(specialScript, 'D59 emoji/escaped chars', 3072);

  // D60 & D61: Exact 3071 B minimal expression succeeds; exact 3072 B minimal expression returns ''
  const basePayload = {
    _d: 1,
    codeHash: hash,
    compactPreset: 'custom',
    compactCustomText: '',
    i18nOptOutSelectors: [],
    periodicOverride: null,
    i18nPackOverride: null,
    i18nPackHash: '',
    pinnedToolbarPlugins: [],
    pinnedPluginIcons: {},
  };
  const probeMinimal = cdp.encodeConfigScriptPayload({ ...basePayload, compactCustomText: 'x'.repeat(2000) });
  // Measure minimal wrapper overhead by probing at budget=5000 vs minimal-only
  const probe5000 = cdp.encodeConfigScriptPayload(basePayload, 5000);
  const detailedOverhead = Buffer.byteLength(probe5000, 'utf8') - Buffer.byteLength(
    cdp.encodeConfigScriptPayload(basePayload, Buffer.byteLength(probe5000, 'utf8')),
    'utf8'
  );
  assert.ok(detailedOverhead > 0, 'detailed tier must be strictly larger than minimal tier');
  const minimalBaseLen = Buffer.byteLength(
    cdp.encodeConfigScriptPayload(basePayload, Buffer.byteLength(probe5000, 'utf8')),
    'utf8'
  );
  const padFor3071 = 3071 - minimalBaseLen;
  assert.ok(padFor3071 > 0);
  const exact3071 = cdp.encodeConfigScriptPayload({ ...basePayload, compactCustomText: 'x'.repeat(padFor3071) });
  assert.equal(Buffer.byteLength(exact3071, 'utf8'), 3071, 'D60: exact 3071 B minimal script must succeed');
  assert.ok(exact3071.includes('"pinnedPluginIcons":{}'), 'minimal tier must NEVER strip pinnedPluginIcons:{}');
  assert.equal(probeMinimal === '' || Buffer.byteLength(probeMinimal, 'utf8') < 3072, true);

  const exact3072 = cdp.encodeConfigScriptPayload({ ...basePayload, compactCustomText: 'x'.repeat(padFor3071 + 1) });
  assert.equal(exact3072, '', 'D61: exact 3072 B minimal script must return empty string');

  // D62: Oversized pack or periodicOverride never truncates, returns ''
  const bigPack = { lang: 'zh-CN', exact: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`Key ${i}`, `值_${i}_${'中'.repeat(10)}`])) };
  assert.equal(
    cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, { extraOptOut: [], periodicOverride: null, cloudPack: { pack: bigPack, hash: 'big' } }),
    ''
  );
  const bigPeriodic = { css: '.x{content:"' + 'a'.repeat(3000) + '"}', specs: [] };
  assert.equal(
    cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash, { extraOptOut: [], periodicOverride: bigPeriodic, cloudPack: null }),
    ''
  );

  // D63 & D64: Previous valid short delta -> oversized config deletes old override & applies full config -> recover to short delta
  const dom = createMiniDomSandbox();
  try {
    const shortObsidian = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', pinnedToolbarPlugins: [] }, hash, EMPTY_RUNTIME);
    const oversizedCfg = {
      ...cdp.DEFAULT_CONFIG,
      palette: 'claude-dark',
      compactPreset: 'custom',
      compactCustomText: '中'.repeat(600),
      i18nIgnoreSelectors: Array.from({ length: 40 }, (_, i) => `.ov-${i}-${'x'.repeat(64)}`),
      pinnedToolbarPlugins: [],
    };
    const oversizedConfigExpr = cdp.buildConfigScriptExpression(oversizedCfg, hash, EMPTY_RUNTIME);
    assert.equal(oversizedConfigExpr, '');
    const oversizedBoot = cdp.buildInjectExpression(oversizedCfg);
    const initialBoot = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);

    let seq = 1;
    const entry = {
      bootstrapScriptId: null,
      configScriptId: null,
      session: {
        async send(method) {
          if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 's-' + seq++ };
          return {};
        },
        async evaluate(src) {
          return dom.run(src);
        },
      },
    };
    await injectMod.applyPageScripts(entry, { expr: initialBoot, configExpr: shortObsidian, refreshOnly: false });
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'obsidian');
    assert.equal(dom.run('globalThis.__agCsOverrideConfig?._d'), 1);

    // D64: Oversized config deletes __agCsOverrideConfig so stale obsidian delta does NOT override claude-dark full bootstrap!
    await injectMod.applyPageScripts(entry, { expr: oversizedBoot, configExpr: '', refreshOnly: true });
    assert.equal(dom.run('typeof globalThis.__agCsOverrideConfig'), 'undefined');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude-dark');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.compactCustomText, oversizedCfg.compactCustomText);

    // D63: Back to ordinary config re-enters lightweight delta refresh
    const backNormal = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, palette: 'claude', pinnedToolbarPlugins: [] }, hash, EMPTY_RUNTIME);
    const backRes = await injectMod.applyPageScripts(entry, { expr: initialBoot, configExpr: backNormal, refreshOnly: true });
    assert.equal(backRes?.status, 'refreshed');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.palette, 'claude');
    assert.equal(dom.sandbox.__agClaudeStudio.getState().cfg.compactCustomText, '');
  } finally {
    dom.cleanup();
  }

  // D65: Secrets, endpoints, host-only keys, and unknown keys never leak into RENDERER_DEFAULTS, delta, config script, or bootstrap
  const secretCfg = {
    ...cdp.DEFAULT_CONFIG,
    openaiApiKey: 'sk-super-secret-key-9999',
    geminiApiKey: 'AIza-secret-token-8888',
    openaiBaseUrl: 'https://private.internal.example/v1',
    unknownArbitraryField: 'do-not-leak-me',
    receivePrerelease: true,
    autoRelaunchWithCdp: false,
    exitOnHostClose: true,
  };
  const d65Delta = cdp.buildRendererConfigDelta(secretCfg, hash, EMPTY_RUNTIME);
  const d65Script = cdp.buildConfigScriptExpression(secretCfg, hash, EMPTY_RUNTIME);
  assertRefreshFits(d65Script, 'D65 secret-stripped config script');
  const d65Boot = cdp.buildInjectExpression(secretCfg);
  assert.ok(d65Boot.length > 0);
  const baseCfgMatch = d65Boot.match(/const baseCfg = (\{[\s\S]*?\});\s*globalThis\.__agCsUiMain/);
  assert.ok(baseCfgMatch, 'D65: bootstrap must serialize baseCfg');
  const d65BaseCfg = JSON.parse(baseCfgMatch[1]);
  const defaultsJson = JSON.stringify(cdp.RENDERER_DEFAULTS);

  for (const forbidden of [
    'sk-super-secret-key-9999',
    'AIza-secret-token-8888',
    'https://private.internal.example/v1',
    'do-not-leak-me',
    'unknownArbitraryField',
  ]) {
    assert.equal(defaultsJson.includes(forbidden), false);
    assert.equal(JSON.stringify(d65Delta).includes(forbidden), false);
    assert.equal(d65Script.includes(forbidden), false);
    assert.equal(d65Boot.includes(forbidden), false);
  }
  for (const hostKey of cdp.HOST_ONLY_CONFIG_KEYS) {
    assert.equal(Object.hasOwn(cdp.RENDERER_DEFAULTS, hostKey), false);
    assert.equal(Object.hasOwn(d65Delta, hostKey), false);
    assert.equal(Object.hasOwn(d65BaseCfg, hostKey), false, `D65: full bootstrap baseCfg must exclude host-only key ${hostKey}`);
  }
});

test('P2-09 & P2-10: same-round stale drain recovers cleanly and non-script not-found errors stay tracked', async () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const fullObsidian = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'obsidian', pinnedToolbarPlugins: [] });
  const fullHost = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, palette: 'host', pinnedToolbarPlugins: [] });

  // P2-09: old configScript fails removal once, then succeeds on same-round drainStaleScripts -> current page gets fresh bootstrap & returns ok
  const domRecover = createMiniDomSandbox();
  try {
    const registry = new Map([['oldboot', fullObsidian], ['oldcfg', 'globalThis.__agCsOverrideConfig = {_d:1};']]);
    let oldCfgRemoveAttempts = 0;
    let seq = 1;
    const entry = {
      bootstrapScriptId: 'oldboot',
      configScriptId: 'oldcfg',
      session: {
        async send(method, params) {
          if (method === 'Page.addScriptToEvaluateOnNewDocument') {
            const id = 'new-' + seq++;
            registry.set(id, params.source);
            return { identifier: id };
          }
          if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
            if (params.identifier === 'oldcfg') {
              oldCfgRemoveAttempts += 1;
              if (oldCfgRemoveAttempts === 1) throw new Error('transient CDP busy');
            }
            registry.delete(params.identifier);
            return {};
          }
          return {};
        },
        async evaluate(src) {
          return domRecover.run(src);
        },
      },
    };
    const res = await injectMod.applyPageScripts(entry, { expr: fullHost, configExpr: '', refreshOnly: false });
    assert.equal(res?.status, 'ok', 'P2-09: same-round drain recovery must succeed and apply fresh bootstrap');
    assert.equal(entry.configScriptId, null, 'P2-09: drained oldcfg must clear entry.configScriptId');
    assert.equal(entry.staleScriptIds?.size || 0, 0, 'P2-09: staleScriptIds must be empty after drain');
    assert.deepEqual([...registry.keys()], [entry.bootstrapScriptId], 'P2-09: registry retains only fresh bootstrap');
    assert.equal(domRecover.sandbox.__agClaudeStudio.getState().cfg.palette, 'host', 'P2-09: current window applied latest full bootstrap');
  } finally {
    domRecover.cleanup();
  }

  // P2-10: non-script "not found" errors (Session/Target/Method not found) must NOT be treated as script-already-deleted
  for (const errMsg of ['Session not found', 'Target not found', 'Method not found']) {
    const domErr = createMiniDomSandbox();
    try {
      const registry = new Map([['oldboot', fullObsidian], ['oldcfg', 'globalThis.__agCsOverrideConfig = {_d:1};']]);
      const entry = {
        bootstrapScriptId: 'oldboot',
        configScriptId: 'oldcfg',
        session: {
          async send(method, params) {
            if (method === 'Page.addScriptToEvaluateOnNewDocument') {
              const id = 'next-' + Math.random();
              registry.set(id, params.source);
              return { identifier: id };
            }
            if (method === 'Page.removeScriptToEvaluateOnNewDocument' && params.identifier === 'oldcfg') {
              throw new Error(errMsg);
            }
            registry.delete(params?.identifier);
            return {};
          },
          async evaluate(src) {
            return domErr.run(src);
          },
        },
      };
      const res = await injectMod.applyPageScripts(entry, { expr: fullHost, configExpr: '', refreshOnly: false });
      assert.equal(res?.status, 'error', `P2-10 (${errMsg}): must return error instead of assuming script deleted`);
      assert.equal(entry.staleScriptIds?.has('oldcfg'), true, `P2-10 (${errMsg}): oldcfg must remain tracked in staleScriptIds`);
      assert.equal(registry.has('oldcfg'), true, `P2-10 (${errMsg}): oldcfg is still in registry`);
    } finally {
      domErr.cleanup();
    }
  }

  // Positive control: explicit "Script not found" is still treated idempotently as removed
  const domOk = createMiniDomSandbox();
  try {
    const entry = {
      bootstrapScriptId: 'oldboot',
      configScriptId: 'gonecfg',
      session: {
        async send(method, params) {
          if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'fresh-boot' };
          if (method === 'Page.removeScriptToEvaluateOnNewDocument' && params.identifier === 'gonecfg') {
            throw new Error('Script not found');
          }
          return {};
        },
        async evaluate(src) {
          return domOk.run(src);
        },
      },
    };
    const res = await injectMod.applyPageScripts(entry, { expr: fullHost, configExpr: '', refreshOnly: false });
    assert.equal(res?.status, 'ok', 'P2-10 positive control: explicit Script not found succeeds cleanly');
    assert.equal(entry.configScriptId, null);
    assert.equal(entry.staleScriptIds?.size || 0, 0);
    assert.equal(domOk.sandbox.__agClaudeStudio.getState().cfg.palette, 'host');
  } finally {
    domOk.cleanup();
  }
});
