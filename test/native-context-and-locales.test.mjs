import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const cdp = require('../src/cdp.js');
const i18nCore = require('../src/i18n-core.js');
const i18nLocales = require('../src/i18n-locales.js');

const STYLE_CSS = cdp.readCss();

function createMiniDom() {
  function matchSingle(el, raw) {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes('>')) {
      const parts = s.split('>').map((x) => x.trim());
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchSingle(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      while (cur) {
        if (matchSingle(cur, parts[0])) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    let rest = s;
    const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName !== tagM[1].toUpperCase()) return false;
      rest = rest.slice(tagM[1].length);
    }
    const tokRe = /(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\])/g;
    let m;
    let matchedAny = Boolean(tagM);
    while ((m = tokRe.exec(rest)) !== null) {
      matchedAny = true;
      const tok = m[1];
      if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else if (tok.startsWith('#')) {
        if (el.id !== tok.slice(1)) return false;
      } else {
        const am = tok.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!am) return false;
        const v = el.getAttribute(am[1]);
        if (am[2] === undefined) {
          if (v === null) return false;
        } else if (v !== am[2]) {
          return false;
        }
      }
    }
    return matchedAny;
  }

  function makeEl(tag, { id = '', className = '', attrs = {}, text = '' } = {}) {
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    if (id) attrMap.set('id', id);
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      children: [],
      parentElement: null,
      _text: text,
      get childNodes() {
        return this._text ? [{ nodeType: 3, nodeValue: this._text, textContent: this._text }, ...this.children] : this.children;
      },
      get firstElementChild() {
        return this.children[0] || null;
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get textContent() {
        return this.children.length ? this._text + this.children.map((c) => c.textContent).join('') : this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      classList: {
        add: (...cs) => cs.forEach((c) => c && classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      style: {
        setProperty() {},
        removeProperty() {},
        getPropertyValue: () => '',
      },
      isConnected: true,
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => {
        if (k === 'id') el.id = String(v);
        attrMap.set(k, String(v));
      },
      removeAttribute: (k) => attrMap.delete(k),
      hasAttribute: (k) => attrMap.has(k),
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      append(...nodes) {
        nodes.forEach((n) => this.appendChild(n));
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        if (child) child.parentElement = null;
        return child;
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      },
      matches(sel) {
        return sel.split(',').some((p) => matchSingle(this, p));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      addEventListener(name, fn) {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(fn);
      },
      removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
      click() { for (const fn of listeners.get('click') || []) fn({ target: this, stopPropagation() {} }); },
      focus() {},

      getBoundingClientRect: () => ({ top: 0, left: 0, right: 200, bottom: 30, width: 200, height: 30 }),
    };
    return el;
  }

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-light' });
  docEl.append(head, body);

  const document = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    title: 'Antigravity',
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? ''), remove() {} }),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const timers = new Set();
  const windowObj = {
    document,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    location: { href: 'https://127.0.0.1:1658/c/test-convo', protocol: 'https:', pathname: '/c/test-convo', search: '', hash: '' },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(24, 24, 27)', display: 'block', getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    localStorage: { _m: new Map(), getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } },
  };

  const sandbox = {
    window: windowObj,
    document,
    globalThis: null,
    console,
    location: windowObj.location,
    navigator: { userAgent: 'Mozilla/5.0 Antigravity/2.38.0 Windows' },
    performance: { now: () => Date.now() },
    getComputedStyle: windowObj.getComputedStyle,
    localStorage: windowObj.localStorage,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (cb) => {
      const id = setTimeout(() => { timers.delete(id); cb(Date.now()); }, 0);
      id.unref?.();
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { clearTimeout(id); timers.delete(id); },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, Math.min(Number(ms) || 0, 10));
      id.unref?.();
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
    setInterval: () => 0,
    clearInterval() {},
    URL,
    HTMLElement: Object,
    Element: Object,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  windowObj.self = windowObj;

  return {
    sandbox,
    docEl,
    body,
    makeEl,
    cleanup() {
      try { vm.runInContext(cdp.REMOVE_EXPRESSION, sandbox); } catch {}
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}

test('cdp config schema validates 5-option ringMode, preserves context modes, and keeps dual-ring nativeContextRing default', () => {
  assert.equal(cdp.DEFAULT_CONFIG.ringMode, 'quota');
  assert.equal(cdp.DEFAULT_CONFIG.nativeContextRing, 'auto');
  assert.deepEqual(cdp.CONFIG_VALIDATORS.ringMode, ['quota', 'quota-used', 'context', 'context-used', 'off']);
  assert.equal(cdp.validateConfigSetting('ringMode', 'off'), true);
  assert.equal(cdp.validateConfigSetting('ringMode', 'quota'), true);
  assert.equal(cdp.validateConfigSetting('ringMode', 'quota-used'), true);
  assert.equal(cdp.validateConfigSetting('ringMode', 'context'), true);
  assert.equal(cdp.validateConfigSetting('ringMode', 'context-used'), true);
  assert.equal(cdp.validateConfigSetting('ringMode', 'invalid'), false);
  assert.equal(cdp.validateConfigSetting('nativeContextRing', 'hide'), true);
  assert.equal(cdp.validateConfigSetting('nativeContextRing', 'auto'), true);
  assert.equal(cdp.validateConfigSetting('nativeContextRing', 'always'), false);

  const sanitized = cdp.sanitizeConfig({ ringMode: 'off', nativeContextRing: 'hide' });
  assert.equal(sanitized.ringMode, 'off');
  assert.equal(sanitized.nativeContextRing, 'hide');

  // Restored context/context-used stay preserved; boolean nativeContextRing migrates cleanly
  assert.equal(cdp.sanitizeConfig({ ringMode: 'context' }).ringMode, 'context');
  assert.equal(cdp.sanitizeConfig({ ringMode: 'context-used' }).ringMode, 'context-used');
  assert.equal(cdp.sanitizeConfig({ nativeContextRing: true }).nativeContextRing, 'auto');
  assert.equal(cdp.sanitizeConfig({ nativeContextRing: false }).nativeContextRing, 'hide');

  const fallback = cdp.sanitizeConfig({ ringMode: 'bad', nativeContextRing: 'bad' });
  assert.equal(fallback.ringMode, 'quota');
  assert.equal(fallback.nativeContextRing, 'auto');
});

test('style.css positions v2.38 context-usage-indicator right of Turbo (order 10 < ring order 11) and aligns seasonal overlays with Tier-1 composerRestyle', () => {
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\s+\.agy-composer-footer\s+\[data-testid="context-usage-indicator"\]\s*\{[\s\S]*?order:\s*10\s*!important;/,
  );
  assert.match(STYLE_CSS, /\.ag-cs-context-ring\s*\{[\s\S]*?order:\s*11;/);
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-native-ctx-ring="hide"\]\s+\.agy-composer-footer\s+\[data-testid="context-usage-indicator"\]\s*\{\s*display:\s*none\s*!important;\s*\}/,
  );
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\s+\.surface-composer\s*>\s*\[data-testid="holiday-snow-overlay"\]\s*\{[\s\S]*?top:\s*var\(--ag-cs-snow-top,\s*0px\)\s*!important;[\s\S]*?bottom:\s*var\(--ag-cs-snow-bottom,/,
  );
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\s+\.surface-composer-card\s*>\s*\[data-testid="holiday-frost-overlay"\]\s*\{[\s\S]*?border-radius:\s*14px\s*!important;[\s\S]*?top:\s*var\(--ag-cs-frost-top,\s*0px\)\s*!important;[\s\S]*?bottom:\s*var\(--ag-cs-frost-bottom,/,
  );
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\[data-ag-cs-host-theme="light"\]\[data-ag-cs-palette\$="-dark"\]\s+\.surface-composer\s*>\s*\[data-testid="holiday-snow-overlay"\]\s*>\s*canvas/,
  );
  assert.match(
    STYLE_CSS,
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\[data-ag-cs-host-theme="dark"\]:not\(\[data-ag-cs-palette="host"\]\):not\(\[data-ag-cs-palette\$="-dark"\]\)\s+\.surface-composer-card\s*>\s*\[data-testid="holiday-frost-overlay"\]\s*>\s*canvas/,
  );
  for (const prop of ['--ag-cs-snow-top', '--ag-cs-snow-bottom', '--ag-cs-frost-top', '--ag-cs-frost-bottom']) {
    assert.ok(cdp.REMOVE_EXPRESSION.includes(prop), `REMOVE_EXPRESSION strips ${prop}`);
  }
});

test('seasonal overlay alignment tracks Tier-1 top/bottom across HUD layouts, scopes frost wakeup per canvas, restores gap immediately on teardown, and exempts collapsed pills', async () => {
  const dom = createMiniDom();
  const rafQueue = new Map();
  let nextRafId = 1;
  dom.sandbox.requestAnimationFrame = (fn) => {
    const id = nextRafId++;
    rafQueue.set(id, fn);
    return id;
  };
  dom.sandbox.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };
  const stepRaf = () => {
    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, fn] of batch) fn();
  };
  const makeRealStyle = () => {
    const vals = new Map();
    const prios = new Map();
    return {
      setProperty(k, v, p = '') { vals.set(k, String(v)); if (p) prios.set(k, p); else prios.delete(k); },
      removeProperty(k) { vals.delete(k); prios.delete(k); },
      getPropertyValue(k) { return vals.get(k) || ''; },
      getPropertyPriority(k) { return prios.get(k) || ''; },
    };
  };

  try {
    // 1. Standard composer with hudTopBar + hudBottomBar (card.previousElementSibling === snowOverlay)
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const composer = dom.makeEl('div', { className: 'surface-composer' });
    const snow = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-snow-overlay' } });
    snow.style = makeRealStyle();
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    card.style = makeRealStyle();
    card.style.setProperty('gap', '10px', 'important');
    const frost = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-frost-overlay' } });
    frost.style = makeRealStyle();
    const canvas1 = dom.makeEl('canvas');
    canvas1.width = 300;
    canvas1.height = 150;
    frost.appendChild(canvas1);
    const tier1 = dom.makeEl('div', { className: 'relative w-full' });

    // Simulate top HUD (49px above Tier-1) and bottom HUD + footer (70px below Tier-1)
    let compRect = { top: 800, bottom: 967, height: 167, width: 768 };
    let cardRect = { top: 800, bottom: 967, height: 167, width: 768 };
    let tier1Rect = { top: 849, bottom: 897, height: 48, width: 768 };
    composer.getBoundingClientRect = () => compRect;
    composer.clientTop = 0;
    composer.clientHeight = 167;
    card.getBoundingClientRect = () => cardRect;
    card.clientTop = 0;
    card.clientHeight = 167;
    tier1.getBoundingClientRect = () => tier1Rect;

    card.appendChild(frost);
    card.appendChild(tier1);
    composer.appendChild(snow);
    composer.appendChild(card);
    inputBox.appendChild(composer);
    dom.body.appendChild(inputBox);

    // 2. Collapsed floating pill composer (must skip gap nudge & clear custom vars)
    const pillBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const pillComp = dom.makeEl('div', {
      className: 'surface-composer agy-floating-composer-pill',
      attrs: { 'data-testid': 'aux-pane-floating-composer', 'data-mode': 'collapsed' },
    });
    const pillSnow = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-snow-overlay' } });
    pillSnow.style = makeRealStyle();
    pillSnow.style.setProperty('--ag-cs-snow-top', '20px');
    const pillCard = dom.makeEl('div', { className: 'surface-composer-card' });
    pillCard.style = makeRealStyle();
    const pillFrost = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-frost-overlay' } });
    pillFrost.style = makeRealStyle();
    pillFrost.style.setProperty('--ag-cs-frost-top', '20px');
    const pillCanvas = dom.makeEl('canvas');
    pillCanvas.width = 300;
    pillCanvas.height = 150;
    pillFrost.appendChild(pillCanvas);
    pillCard.appendChild(pillFrost);
    pillComp.appendChild(pillSnow);
    pillComp.appendChild(pillCard);
    pillBox.appendChild(pillComp);
    dom.body.appendChild(pillBox);

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'off', homeLayout: 'off' }),
      dom.sandbox,
    );
    stepRaf();

    // Exact Tier-1 bounds even though card.previousElementSibling === snow
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-top'), '49px');
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-bottom'), '70px');
    assert.equal(frost.style.getPropertyValue('--ag-cs-frost-top'), '49px');
    assert.equal(frost.style.getPropertyValue('--ag-cs-frost-bottom'), '70px');
    assert.equal(card.style.getPropertyValue('gap'), 'calc(var(--ag-cs-composer-gap, 6px) + 1px)');

    // Collapsed pill must clear stale vars and never nudge gap
    assert.equal(pillSnow.style.getPropertyValue('--ag-cs-snow-top'), '');
    assert.equal(pillFrost.style.getPropertyValue('--ag-cs-frost-top'), '');
    assert.equal(pillCard.style.getPropertyValue('gap'), '');

    // Complete 2-frame wakeup and verify original gap + priority restored
    stepRaf();
    stepRaf();
    assert.equal(card.style.getPropertyValue('gap'), '10px', 'restores host inline gap value');
    assert.equal(card.style.getPropertyPriority('gap'), 'important', 'restores host inline gap priority');

    // Remounting a new frost canvas inside the same card wakes up again (canvas-scoped WeakMap)
    frost.removeChild(canvas1);
    const canvas2 = dom.makeEl('canvas');
    canvas2.width = 300;
    canvas2.height = 150;
    frost.appendChild(canvas2);
    // Also simulate hudBottomBar turning off (card height shrinks from 167 to 131)
    compRect = { top: 800, bottom: 931, height: 131, width: 768 };
    cardRect = { top: 800, bottom: 931, height: 131, width: 768 };
    composer.clientHeight = 131;
    card.clientHeight = 131;

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'off', homeLayout: 'off' });
    stepRaf();
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-bottom'), '34px');
    assert.equal(frost.style.getPropertyValue('--ag-cs-frost-bottom'), '34px');
    assert.equal(card.style.getPropertyValue('gap'), 'calc(var(--ag-cs-composer-gap, 6px) + 1px)', 'wakes replaced canvas');

    // Mid-RAF REMOVE_EXPRESSION must restore gap IMMEDIATELY before RAF fires and clear all 4 CSS vars
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(card.style.getPropertyValue('gap'), '10px', 'restores gap synchronously on REMOVE_EXPRESSION');
    assert.equal(card.style.getPropertyPriority('gap'), 'important', 'restores gap priority synchronously');
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-top'), '');
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-bottom'), '');
    assert.equal(frost.style.getPropertyValue('--ag-cs-frost-top'), '');
    assert.equal(frost.style.getPropertyValue('--ag-cs-frost-bottom'), '');
  } finally {
    dom.cleanup();
  }
});

test('Clawd mascot lifts onto the seasonal snow crest when snow sits at the composer card top edge', async () => {
  const dom = createMiniDom();
  const rafQueue = new Map();
  let nextRafId = 1;
  dom.sandbox.requestAnimationFrame = (fn) => {
    const id = nextRafId++;
    rafQueue.set(id, fn);
    return id;
  };
  dom.sandbox.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };
  const stepRaf = () => {
    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, fn] of batch) fn();
  };
  const makeRealStyle = () => {
    const vals = new Map();
    const prios = new Map();
    return {
      setProperty(k, v, p = '') { vals.set(k, String(v)); if (p) prios.set(k, p); else prios.delete(k); },
      removeProperty(k) { vals.delete(k); prios.delete(k); },
      getPropertyValue(k) { return vals.get(k) || ''; },
      getPropertyPriority(k) { return prios.get(k) || ''; },
    };
  };

  const origCreateElement = dom.sandbox.document.createElement.bind(dom.sandbox.document);
  dom.sandbox.document.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (!el.animate) el.animate = () => ({ cancel() {}, finished: Promise.resolve() });
    return el;
  };

  try {
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const composer = dom.makeEl('div', { className: 'surface-composer' });
    const snow = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-snow-overlay' } });
    snow.style = makeRealStyle();
    snow.style.setProperty('--snow-ridge-top', '-8px');
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    card.style = makeRealStyle();
    const tier1 = dom.makeEl('div', { className: 'relative w-full' });

    let compRect = { top: 800, bottom: 931, height: 131, width: 768 };
    let cardRect = { top: 800, bottom: 931, height: 131, width: 768 };
    let tier1Rect = { top: 849, bottom: 897, height: 48, width: 768 };
    let snowRect = { top: 849, bottom: 897, height: 48, width: 768 };
    composer.getBoundingClientRect = () => compRect;
    composer.clientTop = 0;
    composer.clientHeight = 131;
    card.getBoundingClientRect = () => cardRect;
    card.clientTop = 0;
    card.clientHeight = 131;
    tier1.getBoundingClientRect = () => tier1Rect;
    snow.getBoundingClientRect = () => snowRect;

    card.appendChild(tier1);
    composer.appendChild(snow);
    composer.appendChild(card);
    inputBox.appendChild(composer);
    dom.body.appendChild(inputBox);

    // 1. composerRestyle: true + top HUD (snow is 49px below card top) -> no lift
    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'crab', homeLayout: 'off' }),
      dom.sandbox,
    );
    stepRaf();
    assert.equal(card.style.getPropertyValue('--ag-cs-crab-lift'), '');

    // 2. composerRestyle: true + no top HUD (Tier-1 at card top) -> lifts 7px onto snow crest
    tier1Rect = { top: 800, bottom: 848, height: 48, width: 768 };
    snowRect = { top: 800, bottom: 848, height: 48, width: 768 };
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'crab', homeLayout: 'off' });
    stepRaf();
    assert.equal(card.style.getPropertyValue('--ag-cs-crab-lift'), '7px');

    // 3. composerRestyle: false (native card top meets snow top) -> still lifts 7px while overlay vars stay cleared
    cardRect = { top: 801, bottom: 924, height: 123, width: 766 };
    snowRect = { top: 800, bottom: 925, height: 125, width: 768 };
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, composerRestyle: false, mascot: 'crab', homeLayout: 'off' });
    stepRaf();
    assert.equal(card.style.getPropertyValue('--ag-cs-crab-lift'), '7px');
    assert.equal(snow.style.getPropertyValue('--ag-cs-snow-top'), '');

    // 4. mascot: 'off' -> clears lift
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, composerRestyle: false, mascot: 'off', homeLayout: 'off' });
    stepRaf();
    assert.equal(card.style.getPropertyValue('--ag-cs-crab-lift'), '');
  } finally {
    dom.cleanup();
  }
});

test('runtime Plan A matrix toggles data-ag-cs-native-ctx-ring and Studio ring cleanly across all combinations', async () => {
  const dom = createMiniDom();
  try {
    const convo = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const footer = dom.makeEl('div', { className: 'agy-composer-footer' });
    const rightGroup = dom.makeEl('div', { className: 'shrink-0 flex items-center gap-0.5' });
    const nativeRing = dom.makeEl('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-label': 'Context window 33% full' } });
    rightGroup.appendChild(nativeRing);
    footer.appendChild(rightGroup);
    card.appendChild(footer);
    inputBox.appendChild(card);
    convo.appendChild(inputBox);
    dom.body.appendChild(convo);

    const baseCfg = {
      ...cdp.DEFAULT_CONFIG,
      language: 'en',
      homeLayout: 'off',
      mascot: 'off',
      quotaAutoRetry: false,
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'quota',
      nativeContextRing: 'auto',
    };
    vm.runInNewContext(cdp.buildInjectExpression(baseCfg), dom.sandbox);

    // 1. Default (quota + auto / Dual Rings ON) -> native shown alongside Studio quota ring
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.ok(footer.querySelector('.ag-cs-context-ring'), 'Studio quota ring mounted by default');

    // 2. Dual Rings OFF (quota + hide) -> native hidden, single Studio quota ring
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'quota', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'hide');
    assert.ok(footer.querySelector('.ag-cs-context-ring'));

    // 3. quota-used + auto (Dual Rings ON) -> native shown alongside Studio quota-used ring
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'quota-used', nativeContextRing: 'auto' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.ok(footer.querySelector('.ag-cs-context-ring'));

    // 4. quota-used + hide (Dual Rings OFF) -> native hidden
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'quota-used', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'hide');

    // 4b. context + auto (including legacy true) -> native can be shown beside the Studio ring
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context', nativeContextRing: 'auto' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(footer.querySelector('.ag-cs-context-ring')?.getAttribute('data-ring-mode'), 'context');
    assert.equal(footer.querySelector('.ag-cs-context-ring')?.getAttribute('data-ring-display'), 'remaining');

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context', nativeContextRing: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'hide');
    assert.equal(nativeRing.children.length, 0, 'native React indicator is untouched');

    // 4c. context-used + auto (including legacy true) -> native can be shown beside the Studio ring
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context-used', nativeContextRing: 'auto' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(footer.querySelector('.ag-cs-context-ring')?.getAttribute('data-ring-mode'), 'context');
    assert.equal(footer.querySelector('.ag-cs-context-ring')?.getAttribute('data-ring-display'), 'used');

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context-used', nativeContextRing: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'context-used', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'hide');
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ inlineStats: false });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show', 'inline stats disabled leaves native control alone');
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ inlineStats: true });

    // 5. ringMode=off -> native shown regardless of dual-ring switch, Studio ring removed, inline stats preserved
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'off', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(footer.querySelector('.ag-cs-context-ring'), null);
    assert.ok(footer.querySelector('.ag-cs-inline-stats'), 'inline stats stay when only ringMode=off');

    // 6. usageStatsEnabled=false -> native shown
    dom.sandbox.window.__agClaudeStudio.refreshConfig({ usageStatsEnabled: false, ringMode: 'quota', nativeContextRing: 'hide' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');

    // 7. REMOVE_EXPRESSION tears down root attribute cleanly
    vm.runInContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(dom.docEl.hasAttribute('data-ag-cs-native-ctx-ring'), false);
  } finally {
    dom.cleanup();
  }
});

test('native context enhancements follow host values and open panels, without changing indicator children or click behavior', async () => {
  const dom = createMiniDom();
  const pct = 'data-ag-cs-native-ctx-pct';
  const level = 'data-ag-cs-native-ctx-level';
  const btnSel = '.ag-cs-native-compact';
  const makeComposer = (label) => {
    const box = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const editor = dom.makeEl('div', { attrs: { contenteditable: 'true' } });
    const footer = dom.makeEl('div', { className: 'agy-composer-footer' });
    const ring = dom.makeEl('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-label': label } });
    const graphic = dom.makeEl('svg');
    ring.appendChild(graphic);
    footer.appendChild(ring);
    card.append(editor, footer);
    box.appendChild(card);
    dom.body.appendChild(box);
    return { box, card, editor, ring, graphic };
  };
  const a = makeComposer('Context window 69% full');
  const panel = dom.makeEl('section', { id: 'usage-pop', attrs: { 'data-testid': 'context-usage-panel' } });
  const official = dom.makeEl('button', { text: 'Refresh' });
  panel.appendChild(official);
  let opens = 0;
  a.ring.addEventListener('click', () => { opens++; if (!panel.parentElement) dom.body.appendChild(panel); });
  // Deliver a real registered scoped observer callback without a periodic sync.
  const subscriptions = new Map();
  dom.sandbox.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(el, opts) { this.el = el; subscriptions.set(this, { el, opts }); }
    disconnect() { subscriptions.delete(this); }
  };
  try {
    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG, language: 'en', mascot: 'off', homeLayout: 'off', ringMode: 'quota', compactPreset: 'empty',
    }), dom.sandbox);
    const refresh = cfg => dom.sandbox.window.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(a.ring.getAttribute(pct), '69%');
    assert.equal(a.ring.getAttribute(level), 'ok');
    assert.deepEqual(a.ring.childNodes, [a.graphic]);
    const watcher = [...subscriptions].find(([, { el, opts }]) =>
      el === a.ring && opts.attributeFilter?.includes('aria-label'))?.[0];
    assert.ok(watcher);
    a.ring.setAttribute('aria-label', 'Context window 70% full');
    watcher.callback([{ type: 'attributes', target: a.ring, attributeName: 'aria-label' }]);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(a.ring.getAttribute(level), 'warn');
    for (const [label, text, severity] of [
      ['Context window about 90% full, compacted since the last response', '90%', 'danger'],
      ['Context window 9% remaining', '91%', 'danger'],
      ['上下文窗口已使用约 89%', '89%', 'warn'], ['上下文視窗已使用 90%', '90%', 'danger'],
      ['用咗上下文窗口 15%', '15%', 'ok'], ['コンテキスト使用率 約 0%', '0%', 'ok'],
      ['91% of the context window used', '91%', 'danger'], ['Quota 95%', null, null],
    ]) {
      a.ring.setAttribute('aria-label', label);
      refresh({});
      assert.equal(a.ring.getAttribute(pct), text, label);
      assert.equal(a.ring.getAttribute(level), severity, label);
    }
    a.ring.setAttribute('aria-label', 'Context window 90% full');
    a.ring.click();
    const hostObserver = [...subscriptions].find(([, { el, opts }]) =>
      el === dom.docEl && opts.subtree && opts.attributeFilter?.includes('data-active-tab-id'))[0];
    hostObserver.callback([{ type: 'childList', target: dom.body, addedNodes: [panel], removedNodes: [] }]);
    await new Promise(r => setTimeout(r, 30));
    const button = panel.querySelector(btnSel);
    assert.ok(button);
    assert.equal(button.type, 'button');
    assert.deepEqual(panel.children, [official, button]);
    assert.deepEqual(a.ring.childNodes, [a.graphic]);
    assert.equal(opens, 1);
    refresh({});
    assert.deepEqual(panel.children, [official, button]);
    a.editor.textContent = 'unfinished work';
    button.click();
    assert.equal(a.editor.textContent, 'unfinished work');
    a.editor.textContent = '';
    button.click();
    assert.equal(a.editor.textContent, '/compact');
    // The host has converted the command into a slash chip. The same action
    // should now insert the configured preset (and never dispatch a submit).
    a.editor.textContent = '';
    a.editor.appendChild(dom.makeEl('bdi', { text: '/compact' }));
    refresh({ compactPreset: 'custom', compactCustomText: 'Keep open questions.' });
    const commands = [];
    dom.sandbox.document.execCommand = (name, _ui, value) => { commands.push([name, value]); return true; };
    button.click();
    assert.deepEqual(commands, [['insertText', ' Keep open questions.']]);
    delete dom.sandbox.document.execCommand;

    const b = makeComposer('Context window 18% full');
    b.editor.textContent = 'other chat';
    a.editor.textContent = '';
    button.click(); // The previously unique portal owner is now ambiguous.
    assert.equal(a.editor.textContent, '');
    refresh({});
    assert.equal(panel.querySelector(btnSel), null);
    a.ring.setAttribute('id', 'native-A');
    panel.setAttribute('aria-labelledby', 'native-A');
    a.ring.setAttribute('aria-expanded', 'false');
    refresh({});
    assert.equal(panel.querySelector(btnSel), null, 'closed explicitly labelled owner cannot redirect to B');
    panel.removeAttribute('aria-labelledby');
    a.ring.setAttribute('aria-controls', panel.id);
    refresh({});
    assert.equal(panel.querySelector(btnSel), null, 'closed controlling owner cannot redirect to B');
    a.ring.removeAttribute('aria-controls');
    a.ring.removeAttribute('aria-expanded');
    b.ring.setAttribute('aria-controls', panel.id);
    refresh({});
    b.editor.textContent = '';
    panel.querySelector(btnSel).click();
    assert.equal(b.editor.textContent, '/compact');
    assert.equal(a.editor.textContent, '');
    b.editor.remove();
    panel.querySelector(btnSel).click();
    assert.equal(a.editor.textContent, '', 'no document-wide fallback');
    const nestedPanel = dom.makeEl('section', { attrs: { 'data-testid': 'context-usage-panel' } });
    a.ring.appendChild(nestedPanel); // Guard even if the host nests a panel in its trigger.
    refresh({});
    assert.equal(nestedPanel.childNodes.length, 0);
    nestedPanel.remove();

    refresh({ compactEnhance: false });
    assert.equal(panel.querySelector(btnSel), null);
    assert.equal(a.ring.getAttribute(level), 'danger');
    refresh({ compactEnhance: true, ringMode: 'context', nativeContextRing: 'hide' });
    assert.equal(panel.querySelector(btnSel), null);
    assert.equal(a.ring.getAttribute(pct), null);
    assert.equal(a.ring.getAttribute(level), null);
    assert.equal(subscriptions.has(watcher), false, 'unobserve inactive hosts');
    refresh({ ringMode: 'off', nativeContextRing: 'hide' }); // Pairing switch is inactive in native-only mode.
    assert.equal(a.ring.getAttribute(pct), '90%');
    assert.ok(panel.querySelector(btnSel));
    refresh({ usageStatsEnabled: false });
    assert.equal(a.ring.getAttribute(pct), null);
    assert.deepEqual(panel.children, [official]);
    refresh({ usageStatsEnabled: true, nativeContextRing: 'auto' });
    assert.ok(panel.querySelector(btnSel));
    vm.runInContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.deepEqual(a.ring.childNodes, [a.graphic]);
    assert.equal(a.ring.getAttribute(pct), null);
    assert.equal(b.ring.getAttribute(level), null);
    assert.deepEqual(panel.children, [official]);
  } finally { dom.cleanup(); }
});

test('standalone DOM sweep removes native attributes and action without a surviving controller', () => {
  const dom = createMiniDom();
  try {
    const ring = dom.makeEl('button', { attrs: {
      'data-testid': 'context-usage-indicator', 'data-ag-cs-native-ctx-pct': '92%', 'data-ag-cs-native-ctx-level': 'danger',
    } });
    const button = dom.makeEl('button', { className: 'ag-cs-native-compact' });
    dom.body.append(ring, button);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(ring.hasAttribute('data-ag-cs-native-ctx-pct'), false);
    assert.equal(ring.hasAttribute('data-ag-cs-native-ctx-level'), false);
    assert.deepEqual(dom.body.children, [ring]);
  } finally { dom.cleanup(); }
});

test('v2.38.0 new UI strings and dynamic rules translate across all 4 locale packs', () => {
  const cases = [
    ['Context and quota indicator', '上下文与配额指示器'],
    ['Context Window', '上下文窗口'],
    ['Instructions and tools', '指令与工具'],
    ['Hide snow', '隐藏积雪'],
    ['Hide Seasonal Touches', '隐藏季节特效'],
    ['Context window 33% full', '上下文窗口已使用 33%'],
    ['Context window about 45% full, compacted since the last response', '上下文窗口已使用约 45%（上次回复后已压缩）'],
    ['33% used', '已用 33%'],
    ['33% of the context window used', '已使用上下文窗口的 33%'],
    ['12.4K of 200K tokens', '12.4K / 200K tokens'],
  ];

  const zhPack = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'locales/zh-CN.json'), 'utf8'));
  assert.equal(zhPack.agyVersion, '2.42.0');
  const zhTr = i18nCore.createDomTranslator(() => zhPack);
  zhTr.setLanguage('zh-CN', null);
  for (const [src, expected] of cases) {
    assert.equal(zhTr.t(src), expected, `zh-CN should translate "${src}"`);
  }

  for (const lang of ['zh-TW', 'yue', 'ja']) {
    const bundle = i18nLocales.resolveLocaleBundle(lang);
    assert.equal(bundle.agyVersion, '2.42.0');
    const tr = i18nCore.createDomTranslator(() => bundle);
    tr.setLanguage(lang, null);
    for (const [src] of cases) {
      const out = tr.t(src);
      assert.notEqual(out, src, `${lang} should translate "${src}"`);
    }
  }
});

test('v2.38.0 native model-selector-icon avoids duplicate sparkle trigger and cleans legacy .ag-cs-periodic-trigger', () => {
  const dom = createMiniDom();
  try {
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const footer = dom.makeEl('div', { className: 'agy-composer-footer', attrs: { 'data-ag-cs-has-periodic': '1' } });
    const legacySparkle = dom.makeEl('button', { className: 'ag-cs-periodic-trigger' });
    const modelWrap = dom.makeEl('div', { className: 'no-focus-agent-input' });
    const modelBtn = dom.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const nativeIcon = dom.makeEl('img', { attrs: { 'data-testid': 'model-selector-icon', 'data-icon': '' } });
    const label = dom.makeEl('span', { text: 'Gemini 4 Neon' });
    modelBtn.append(nativeIcon, label);
    modelWrap.appendChild(modelBtn);
    footer.append(legacySparkle, modelWrap);
    card.appendChild(footer);
    inputBox.appendChild(card);
    dom.body.appendChild(inputBox);

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, periodicSelector: true, mascot: 'off', homeLayout: 'off' }),
      dom.sandbox
    );

    assert.equal(footer.querySelector('.ag-cs-periodic-trigger'), null, 'legacy sparkle trigger removed on inject');
    assert.equal(footer.hasAttribute('data-ag-cs-has-periodic'), false, 'legacy data-ag-cs-has-periodic attr cleaned');
    assert.ok(modelBtn.querySelector('[data-testid="model-selector-icon"]'), 'native v2.38.0 model brand icon preserved');

    dom.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    assert.equal(dom.sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, true);
    assert.equal(footer.getAttribute('data-ag-cs-periodic-open'), '1');
    assert.equal(modelBtn.getAttribute('data-ag-cs-periodic-open'), '1');

    dom.sandbox.window.__agClaudeStudio.openPeriodicSelector(null, modelBtn);
    assert.equal(dom.sandbox.window.__agClaudeStudio.getState().hasPeriodicSelector, false);
    assert.equal(footer.hasAttribute('data-ag-cs-periodic-open'), false);
    assert.equal(modelBtn.hasAttribute('data-ag-cs-periodic-open'), false);
  } finally {
    dom.cleanup();
  }
});

function createTranslatorMiniDom() {
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;
  const FILTER_SKIP = 3;
  const SHOW_TEXT = 4;
  const SHOW_ELEMENT = 1;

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
        const m = /^\[([^\]=*^$]+)(?:(\^?=)"([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const val = node.getAttribute(m[1]);
        if (!m[2]) {
          if (val === null) return false;
        } else if (m[2] === '^=') {
          if (typeof val !== 'string' || !val.startsWith(m[3])) return false;
        } else if (val !== m[3]) {
          return false;
        }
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
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      append(...nodes) {
        for (const n of nodes) {
          const item = typeof n === 'string' ? makeText(n) : n;
          item.parentElement = this;
          item.parentNode = this;
          childNodes.push(item);
        }
        return this;
      },
      appendChild(n) {
        return this.append(n);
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
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.childNodes) {
            if (ch.nodeType === 1) {
              if (matchesSelector(ch, sel)) out.push(ch);
              walk(ch);
            }
          }
        };
        walk(this);
        return out;
      },
      get textContent() {
        return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
    };
    if (opts.text) el.append(makeText(opts.text));
    return el;
  }

  class MockMutationObserver {
    observe() {}
    disconnect() {}
  }

  const html = makeEl('html', { attrs: { lang: 'en' } });
  const body = makeEl('body');
  html.append(body);

  const doc = {
    nodeType: 9,
    documentElement: html,
    body,
    get childNodes() {
      return [html];
    },
    defaultView: { MutationObserver: MockMutationObserver },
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
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };

  return {
    doc,
    body,
    makeEl,
    NodeFilter: { SHOW_TEXT, SHOW_ELEMENT, FILTER_ACCEPT, FILTER_REJECT },
    MutationObserver: MockMutationObserver,
  };
}

test('v2.38.0 Environment / Credentials UI translates across all 4 locales and protects credential-row user data', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createTranslatorMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;

  try {
    // 1. Settings -> Environment page sections & empty states
    const page = makeEl('div');
    const navEnv = makeEl('span', { text: 'Environments' });
    const navCred = makeEl('span', { text: 'Credentials' });
    const descAll = makeEl('p', {
      text: 'Configure global network secrets and environment variables for your antigravity environments.',
    });
    const descSecretsOnly = makeEl('p', {
      text: 'Configure global network secrets for your jetski environments.',
    });
    const secVarsTitle = makeEl('h3', { text: 'Environment variables' });
    const secVarsSub = makeEl('p', {
      text: 'Available directly inside your environment. Code running in the environment can read these values.',
    });
    const addVarBtn = makeEl('button', { text: '+ Add variable' });
    const emptyVars = makeEl('div', { text: 'No environment variables saved for this project yet.' });
    const emptyGlobalVars = makeEl('div', { text: 'No global environment variables saved yet.' });

    const secSecretsTitle = makeEl('h3', { text: 'Network secrets' });
    const secSecretsSub = makeEl('p', {
      text: 'Never exposed inside your environment. Injected by the proxy only on requests to allowed hosts.',
    });
    const addSecretBtn = makeEl('button', { text: '+ Add secret' });
    const emptySecrets = makeEl('div', { text: 'No network secrets saved for this project yet.' });
    const emptyGlobalSecrets = makeEl('div', { text: 'No global network secrets saved yet.' });
    const errTitle = makeEl('span', { text: 'Environment error' });
    const saveErr = makeEl('span', { text: 'Failed to save credential.' });
    const delErr = makeEl('span', { text: 'Failed to delete credential.' });

    // 2. Credential row: user label & description MUST stay untranslated (even relative time tokens like "now"/"5m");
    //    host fixed badge ("Global") & action buttons ("Configure"/"Replace"/"Delete") MUST translate
    const credRow1 = makeEl('div', { attrs: { 'data-testid': 'credential-row-cred-1' } });
    const credLabel1 = makeEl('span', { text: 'App' }); // dangerous short word as user label
    const credAuthPill = makeEl('span', { className: 'font-mono', attrs: { 'data-testid': 'credential-auth-pill' }, text: 'Bearer' });
    const credPluginPill = makeEl('span', { className: 'font-mono', attrs: { 'data-testid': 'credential-plugin-pill' }, text: 'Plugin: github' });
    const credGlobalBadge1 = makeEl('span', { attrs: { 'data-testid': 'settings-row-badge' }, text: 'Global' });
    const credDesc1 = makeEl('div', { text: '•••••••• · api.example.com · $API_KEY' });
    const replaceBtn = makeEl('button', { text: 'Replace' });
    const deleteBtn1 = makeEl('button', { text: 'Delete' });
    credRow1.append(credLabel1, credAuthPill, credPluginPill, credGlobalBadge1, credDesc1, replaceBtn, deleteBtn1);

    const credRow2 = makeEl('div', { attrs: { 'data-testid': 'credential-row-cred-2' } });
    const credLabel2 = makeEl('span', { text: 'Default' }); // another common UI word as user label
    const credDesc2 = makeEl('div', { text: '•••••••• · $OPENAI_API_KEY' });
    const configureBtn = makeEl('button', { text: 'Configure' });
    credRow2.append(credLabel2, credDesc2, configureBtn);

    const credRow3 = makeEl('div', { attrs: { 'data-testid': 'credential-row-cred-3' } });
    const credLabel3Now = makeEl('span', { text: 'now' });
    const credLabel3Time = makeEl('span', { text: '5m' });
    const credDesc3 = makeEl('div', { text: '•••••••• · now · 5m · $TIME_KEY' });
    const credGlobalBadge3 = makeEl('span', { attrs: { 'data-testid': 'settings-row-badge' }, text: 'Global' });
    const credBtn3 = makeEl('button', { text: 'Replace' });
    credRow3.append(credLabel3Now, credLabel3Time, credDesc3, credGlobalBadge3, credBtn3);

    // 3. Add / Replace / Delete modal ([role="dialog"])
    const dialog = makeEl('div', { attrs: { role: 'dialog' } });
    const dlgAddTitle = makeEl('h2', { text: 'Add Environment Variable' });
    const dlgAddSecretTitle = makeEl('h2', { text: 'Add Network Secret' });
    const dlgReplaceVarTitle = makeEl('h2', { text: 'Replace environment variable: API_TOKEN' });
    const dlgReplaceSecretTitle = makeEl('h2', { text: 'Replace secret: STRIPE_KEY' });
    const dlgDotenvHint = makeEl('span', { text: 'Paste a single KEY=VALUE line or fill fields below' });
    const dlgPasteEnvBtn = makeEl('button', { text: 'Paste .env' });
    const dlgParseEnvBtn = makeEl('button', { text: 'Parse .env' });
    const dlgKeyLabel = makeEl('label', { text: 'Key' });
    const dlgValLabel = makeEl('label', { text: 'Value' });
    const dlgScopeLabel = makeEl('span', { text: 'Scope' });
    const dlgNameInput = makeEl('input', { attrs: { placeholder: 'e.g. App Environment' } });
    const dlgValArea = makeEl('textarea', { attrs: { placeholder: 'Enter value (hidden after saving; multiline supported)' } });
    const dlgHostsLabel = makeEl('label', { text: 'Allowed hosts' });
    const dlgPlaceholderEnvLabel = makeEl('label', { text: 'Placeholder env var' });
    const dlgGlobalScope = makeEl('div', { text: 'Global (all projects)' });
    const dlgSavedHint = makeEl('p', { text: 'Saved securely. Secret values are hidden after saving.' });
    const dlgDeleteTitle = makeEl('h2', { text: 'Delete Network Secret' });
    const dlgDeleteBody = makeEl('div', { attrs: { 'data-testid': 'delete-credential-modal' } });
    const dlgDeleteMsg = makeEl('div');
    const dlgDeletePrompt = makeEl('span', { text: 'Are you sure you want to delete' });
    const dlgDeleteStrongApp = makeEl('strong', { text: 'App' });
    const dlgDeleteStrongDefault = makeEl('strong', { text: 'Default' });
    const dlgDeleteStrongNow = makeEl('strong', { text: 'now' });
    const dlgDeleteStrong5m = makeEl('strong', { text: '5m' });
    const dlgDeleteWarn = makeEl('span', { text: 'Deleted secrets cannot be recovered.' });
    const dlgDeleteCancel = makeEl('button', { text: 'Cancel' });
    const dlgDeleteConfirm = makeEl('button', { text: 'Delete' });
    dlgDeleteMsg.append(
      dlgDeletePrompt,
      dlgDeleteStrongApp,
      dlgDeleteStrongDefault,
      dlgDeleteStrongNow,
      dlgDeleteStrong5m,
      dlgDeleteWarn,
    );
    dlgDeleteBody.append(dlgDeleteMsg, dlgDeleteCancel, dlgDeleteConfirm);
    dialog.append(
      dlgAddTitle,
      dlgAddSecretTitle,
      dlgReplaceVarTitle,
      dlgReplaceSecretTitle,
      dlgDotenvHint,
      dlgPasteEnvBtn,
      dlgParseEnvBtn,
      dlgKeyLabel,
      dlgValLabel,
      dlgScopeLabel,
      dlgNameInput,
      dlgValArea,
      dlgHostsLabel,
      dlgPlaceholderEnvLabel,
      dlgGlobalScope,
      dlgSavedHint,
      dlgDeleteTitle,
      dlgDeleteBody,
    );

    // 4. Unscoped short words outside dialog/menu/credential-row MUST stay untranslated
    const outsideGuard = makeEl('div');
    const outsideNodes = ['Key', 'Value', 'Scope', 'Repo', 'Labs', 'Nickname', 'App', 'Subtitles', 'Replace', 'Configure', 'Enter', 'Fig', 'JJ'].map((w) => {
      const s = makeEl('span', { text: w });
      outsideGuard.append(s);
      return [w, s];
    });

    page.append(
      navEnv,
      navCred,
      descAll,
      descSecretsOnly,
      secVarsTitle,
      secVarsSub,
      addVarBtn,
      emptyVars,
      emptyGlobalVars,
      secSecretsTitle,
      secSecretsSub,
      addSecretBtn,
      emptySecrets,
      emptyGlobalSecrets,
      errTitle,
      saveErr,
      delErr,
      credRow1,
      credRow2,
      credRow3,
      dialog,
      outsideGuard,
    );
    body.append(page);

    const packs = new Map(
      ['zh-CN', 'zh-TW', 'yue', 'ja'].map((lang) => [
        lang,
        JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'locales', `${lang}.json`), 'utf8')),
      ]),
    );
    const tr = i18nCore.createDomTranslator((lang) => packs.get(lang));

    const translatedEls = [
      [navEnv, 'Environments'],
      [navCred, 'Credentials'],
      [descAll, 'Configure global network secrets and environment variables for your antigravity environments.'],
      [descSecretsOnly, 'Configure global network secrets for your jetski environments.'],
      [secVarsTitle, 'Environment variables'],
      [secVarsSub, 'Available directly inside your environment. Code running in the environment can read these values.'],
      [addVarBtn, '+ Add variable'],
      [emptyVars, 'No environment variables saved for this project yet.'],
      [emptyGlobalVars, 'No global environment variables saved yet.'],
      [secSecretsTitle, 'Network secrets'],
      [secSecretsSub, 'Never exposed inside your environment. Injected by the proxy only on requests to allowed hosts.'],
      [addSecretBtn, '+ Add secret'],
      [emptySecrets, 'No network secrets saved for this project yet.'],
      [emptyGlobalSecrets, 'No global network secrets saved yet.'],
      [errTitle, 'Environment error'],
      [saveErr, 'Failed to save credential.'],
      [delErr, 'Failed to delete credential.'],
      [replaceBtn, 'Replace'],
      [deleteBtn1, 'Delete'],
      [configureBtn, 'Configure'],
      [credGlobalBadge1, 'Global'],
      [credGlobalBadge3, 'Global'],
      [credBtn3, 'Replace'],
      [dlgAddTitle, 'Add Environment Variable'],
      [dlgAddSecretTitle, 'Add Network Secret'],
      [dlgReplaceVarTitle, 'Replace environment variable: API_TOKEN'],
      [dlgReplaceSecretTitle, 'Replace secret: STRIPE_KEY'],
      [dlgDotenvHint, 'Paste a single KEY=VALUE line or fill fields below'],
      [dlgPasteEnvBtn, 'Paste .env'],
      [dlgParseEnvBtn, 'Parse .env'],
      [dlgKeyLabel, 'Key'],
      [dlgValLabel, 'Value'],
      [dlgScopeLabel, 'Scope'],
      [dlgHostsLabel, 'Allowed hosts'],
      [dlgPlaceholderEnvLabel, 'Placeholder env var'],
      [dlgGlobalScope, 'Global (all projects)'],
      [dlgSavedHint, 'Saved securely. Secret values are hidden after saving.'],
      [dlgDeleteTitle, 'Delete Network Secret'],
      [dlgDeletePrompt, 'Are you sure you want to delete'],
      [dlgDeleteWarn, 'Deleted secrets cannot be recovered.'],
      [dlgDeleteCancel, 'Cancel'],
      [dlgDeleteConfirm, 'Delete'],
    ];

    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'ja']) {
      tr.setLanguage(lang, doc);

      // Every Environment UI string, Global badge & row button translates in all 4 locales
      for (const [el, orig] of translatedEls) {
        assert.notEqual(el.textContent, orig, `[${lang}] expected translation for "${orig}"`);
      }
      assert.notEqual(dlgNameInput.getAttribute('placeholder'), 'e.g. App Environment', `[${lang}] placeholder should translate`);
      assert.notEqual(dlgValArea.getAttribute('placeholder'), 'Enter value (hidden after saving; multiline supported)', `[${lang}] textarea placeholder should translate`);

      // User credential names & descriptions inside [data-testid^="credential-row-"] stay protected (including "now" / "5m")
      assert.equal(credLabel1.textContent, 'App', `[${lang}] credential-row label "App" must NOT be translated`);
      assert.equal(credLabel2.textContent, 'Default', `[${lang}] credential-row label "Default" must NOT be translated`);
      assert.equal(credLabel3Now.textContent, 'now', `[${lang}] credential-row label "now" must NOT be translated`);
      assert.equal(credLabel3Time.textContent, '5m', `[${lang}] credential-row label "5m" must NOT be translated`);
      assert.equal(credAuthPill.textContent, 'Bearer', `[${lang}] credential auth pill must stay untranslated`);
      assert.equal(credPluginPill.textContent, 'Plugin: github', `[${lang}] credential plugin pill must stay untranslated`);
      assert.equal(credDesc1.textContent, '•••••••• · api.example.com · $API_KEY', `[${lang}] credential description must stay untranslated`);
      assert.equal(credDesc2.textContent, '•••••••• · $OPENAI_API_KEY', `[${lang}] credential env var description must stay untranslated`);
      assert.equal(credDesc3.textContent, '•••••••• · now · 5m · $TIME_KEY', `[${lang}] credential description with "now"/"5m" must stay untranslated`);

      // User credential names inside [data-testid="delete-credential-modal"] strong stay protected
      assert.equal(dlgDeleteStrongApp.textContent, 'App', `[${lang}] delete modal <strong>App</strong> must NOT be translated`);
      assert.equal(dlgDeleteStrongDefault.textContent, 'Default', `[${lang}] delete modal <strong>Default</strong> must NOT be translated`);
      assert.equal(dlgDeleteStrongNow.textContent, 'now', `[${lang}] delete modal <strong>now</strong> must NOT be translated`);
      assert.equal(dlgDeleteStrong5m.textContent, '5m', `[${lang}] delete modal <strong>5m</strong> must NOT be translated`);

      // Dangerous short words outside dialog/menu/credential-row stay untouched
      for (const [word, el] of outsideNodes) {
        assert.equal(el.textContent, word, `[${lang}] unscoped short word "${word}" outside dialog/menu must NOT be translated`);
      }
    }

    // Specific zh-CN sanity assertions
    tr.setLanguage('zh-CN', doc);
    assert.equal(replaceBtn.textContent, '替换');
    assert.equal(configureBtn.textContent, '配置');
    assert.equal(deleteBtn1.textContent, '删除');
    assert.equal(dlgKeyLabel.textContent, '键名');
    assert.equal(dlgReplaceVarTitle.textContent, '替换环境变量：API_TOKEN');
    assert.equal(descAll.textContent, '为你的 antigravity 环境配置全局网络密钥与环境变量。');

    // Revert cleanly to English
    tr.setLanguage('en', doc);
    for (const [el, orig] of translatedEls) {
      assert.equal(el.textContent, orig, `revert to en failed for "${orig}"`);
    }
    assert.equal(dlgNameInput.getAttribute('placeholder'), 'e.g. App Environment');

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('v2.38.0 Settings, Sidebar menus, Apps, and Official Fork strings translate across all 4 locales and revert cleanly', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createTranslatorMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;

  try {
    const dialog = makeEl('div', { attrs: { role: 'dialog' } });
    const settingsEls = [
      ['Terminal placement', makeEl('span', { text: 'Terminal placement' })],
      ['Bottom Panel', makeEl('button', { text: 'Bottom Panel' })],
      ['Side Panel', makeEl('button', { text: 'Side Panel' })],
      ['Hide name and email', makeEl('span', { text: 'Hide name and email' })],
      ['Enable browser agent', makeEl('span', { text: 'Enable browser agent' })],
      ['Include Jetski default customizations', makeEl('span', { text: 'Include Jetski default customizations' })],
      ['Default workspace VCS', makeEl('span', { text: 'Default workspace VCS' })],
      ['Labs', makeEl('h3', { text: 'Labs' })],
      ['Nickname', makeEl('span', { text: 'Nickname' })],
      ['Console Telemetry', makeEl('div', { text: 'Console Telemetry' })],
      ['Custom Flags', makeEl('div', { text: 'Custom Flags' })],
      ['Reset 2 overrides', makeEl('button', { text: 'Reset 2 overrides' })],
      ['Not referenced by any feature (3)', makeEl('span', { text: 'Not referenced by any feature (3)' })],
      [
        'Controls whether terminal commands require your approval before running.\n\nNote: A change to this setting will only apply to new messages sent to the agent. In-progress responses will use the previous setting value.',
        makeEl('span', {
          text: 'Controls whether terminal commands require your approval before running.\n\nNote: A change to this setting will only apply to new messages sent to the agent. In-progress responses will use the previous setting value.',
        }),
      ],
      [
        'Give each Best of N fork its own clone of your Git repository instead of a copy-on-write overlay. Each fork is then a real repository, so commits it makes are kept when you choose it as the winner. Forks take longer to create, and the wait grows with the size of your repository. See https://antigravity.dev/docs/best-of-n.',
        makeEl('span', {
          text: 'Give each Best of N fork its own clone of your Git repository instead of a copy-on-write overlay. Each fork is then a real repository, so commits it makes are kept when you choose it as the winner. Forks take longer to create, and the wait grows with the size of your repository. See https://antigravity.dev/docs/best-of-n.',
        }),
      ],
      ['Current parameter: ', makeEl('div', { text: 'Current parameter: ' })],
    ];
    for (const [, el] of settingsEls) dialog.append(el);

    const menu = makeEl('div', { attrs: { role: 'menu' } });
    const menuEls = [
      ['Group By', makeEl('span', { text: 'Group By' })],
      ['Sort Conversations', makeEl('span', { text: 'Sort Conversations' })],
      ['Sort Workspaces', makeEl('span', { text: 'Sort Workspaces' })],
      ['Sort Projects', makeEl('span', { text: 'Sort Projects' })],
      ['Project + Worktree', makeEl('span', { text: 'Project + Worktree' })],
      ['Workspace + Worktree', makeEl('span', { text: 'Workspace + Worktree' })],
      ['Repo', makeEl('span', { text: 'Repo' })],
      ['Subtitles', makeEl('span', { text: 'Subtitles' })],
      ['Decorations', makeEl('span', { text: 'Decorations' })],
      ['Only Archived', makeEl('span', { text: 'Only Archived' })],
      ['Only Automations', makeEl('span', { text: 'Only Automations' })],
      ['Last User Prompt', makeEl('span', { text: 'Last User Prompt' })],
      ['Manual Order', makeEl('span', { text: 'Manual Order' })],
      ['Show in Sidebar', makeEl('span', { text: 'Show in Sidebar' })],
      ['1 day', makeEl('span', { text: '1 day' })],
      ['7 days', makeEl('span', { text: '7 days' })],
    ];
    for (const [, el] of menuEls) menu.append(el);

    const mainEls = [
      ['Sort and filter conversations (2 active)', makeEl('button', { text: 'Sort and filter conversations (2 active)' })],
      ['Filter workspaces', makeEl('button', { text: 'Filter workspaces' })],
      ['Filter projects', makeEl('button', { text: 'Filter projects' })],
      ['Apps', makeEl('h2', { text: 'Apps' })],
      ['Connected', makeEl('span', { text: 'Connected' })],
      ['Reconnect', makeEl('button', { text: 'Reconnect' })],
      ['No apps connected yet. Connect one from Marketplace.', makeEl('div', { text: 'No apps connected yet. Connect one from Marketplace.' })],
      ['No apps found for "Linear".', makeEl('div', { text: 'No apps found for "Linear".' })],
      ['Clear category', makeEl('button', { attrs: { 'aria-label': 'Clear category' }, text: 'Clear category' })],
      ['Fork Conversation', makeEl('button', { text: 'Fork Conversation' })],
      ['Creating Fork...', makeEl('span', { text: 'Creating Fork...' })],
      ['Fork in Current Workspace', makeEl('span', { text: 'Fork in Current Workspace' })],
      ['Fork in Shared Workspace', makeEl('span', { text: 'Fork in Shared Workspace' })],
      ['Fork in New Workspace', makeEl('span', { text: 'Fork in New Workspace' })],
      [
        'Shares this repository, with a working copy of its own. Uncommitted changes stay behind.',
        makeEl('div', { text: 'Shares this repository, with a working copy of its own. Uncommitted changes stay behind.' }),
      ],
      ['Creating worktree for the forked conversation...', makeEl('div', { text: 'Creating worktree for the forked conversation...' })],
      ['The server returned no conversation to fork into.', makeEl('div', { text: 'The server returned no conversation to fork into.' })],
    ];

    body.append(dialog, menu, ...mainEls.map(([, el]) => el));

    const allEls = [...settingsEls, ...menuEls, ...mainEls];
    const packs = new Map(
      ['zh-CN', 'zh-TW', 'yue', 'ja'].map((lang) => [
        lang,
        JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'locales', `${lang}.json`), 'utf8')),
      ]),
    );
    const tr = i18nCore.createDomTranslator((lang) => packs.get(lang));

    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'ja']) {
      tr.setLanguage(lang, doc);
      for (const [orig, el] of allEls) {
        assert.notEqual(el.textContent, orig, `[${lang}] expected translation for "${orig}"`);
      }
    }

    tr.setLanguage('en', doc);
    for (const [orig, el] of allEls) {
      assert.equal(el.textContent, orig, `revert to en failed for "${orig}"`);
    }

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('locales/manifest.json matches generated locale packs (zh-CN, zh-TW, yue, ja) with exact sha256, bytes, and counts', () => {
  const localesDir = path.join(ROOT_DIR, 'locales');
  const manifest = JSON.parse(fs.readFileSync(path.join(localesDir, 'manifest.json'), 'utf8'));

  assert.equal(manifest.agyVersion, '2.42.0');
  assert.deepEqual(Object.keys(manifest.locales), ['zh-CN', 'zh-TW', 'yue', 'ja']);
  assert.equal(fs.existsSync(path.join(localesDir, 'ko.json')), false, 'ko.json does not exist in this repo');

  for (const [lang, meta] of Object.entries(manifest.locales)) {
    const filePath = path.join(localesDir, meta.file);
    const rawBuf = fs.readFileSync(filePath);
    const pack = JSON.parse(rawBuf.toString('utf8'));
    const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');

    assert.equal(pack.lang, lang);
    assert.equal(pack.agyVersion, '2.42.0');
    assert.equal(meta.bytes, rawBuf.length, `${lang} bytes mismatch`);
    assert.equal(meta.sha256, sha256, `${lang} sha256 mismatch`);
    assert.equal(meta.dictCount, Object.keys(pack.dict || {}).length, `${lang} dictCount mismatch`);
    assert.equal(meta.ruleCount, (pack.rules || []).length, `${lang} ruleCount mismatch`);
    assert.equal(meta.timeRuleCount, (pack.timeRules || []).length, `${lang} timeRuleCount mismatch`);
    assert.equal(meta.sentenceCount, (pack.sentences || []).length, `${lang} sentenceCount mismatch`);
  }
});

test('seasonal ResizeObserver prunes and unobserves disconnected composer targets on conversation switch', () => {
  const dom = createMiniDom();
  const observed = new Set();
  const unobserved = [];
  const makeRealStyle = () => {
    const vals = new Map();
    const prios = new Map();
    return {
      setProperty(k, v, p = '') { vals.set(k, String(v)); if (p) prios.set(k, p); else prios.delete(k); },
      removeProperty(k) { vals.delete(k); prios.delete(k); },
      getPropertyValue(k) { return vals.get(k) || ''; },
      getPropertyPriority(k) { return prios.get(k) || ''; },
    };
  };
  dom.sandbox.ResizeObserver = class MockResizeObserver {
    observe(el) { observed.add(el); }
    unobserve(el) { unobserved.push(el); observed.delete(el); }
    disconnect() { observed.clear(); }
  };

  try {
    const makeComposerSet = () => {
      const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
      const composer = dom.makeEl('div', { className: 'surface-composer' });
      const snow = dom.makeEl('div', { attrs: { 'data-testid': 'holiday-snow-overlay' } });
      snow.style = makeRealStyle();
      const card = dom.makeEl('div', { className: 'surface-composer-card' });
      card.style = makeRealStyle();
      const tier1 = dom.makeEl('div', { className: 'relative w-full' });
      card.appendChild(tier1);
      composer.appendChild(snow);
      composer.appendChild(card);
      inputBox.appendChild(composer);
      return { inputBox, composer, card, tier1 };
    };

    const first = makeComposerSet();
    dom.body.appendChild(first.inputBox);

    vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'off', homeLayout: 'off' }),
      dom.sandbox,
    );

    assert.equal(observed.has(first.composer), true);
    assert.equal(observed.has(first.card), true);
    assert.equal(observed.has(first.tier1), true);
    assert.equal(observed.size, 3);

    // Detach first composer (e.g. conversation switch; createMiniDom hardcodes isConnected: true)
    dom.body.removeChild(first.inputBox);
    first.composer.isConnected = false;
    first.card.isConnected = false;
    first.tier1.isConnected = false;
    const second = makeComposerSet();
    dom.body.appendChild(second.inputBox);

    dom.sandbox.window.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, composerRestyle: true, mascot: 'off', homeLayout: 'off' });

    assert.equal(unobserved.includes(first.composer), true, 'detached composer must be unobserved');
    assert.equal(unobserved.includes(first.card), true, 'detached card must be unobserved');
    assert.equal(unobserved.includes(first.tier1), true, 'detached tier1 must be unobserved');
    assert.equal(observed.has(first.composer), false);
    assert.equal(observed.has(first.card), false);
    assert.equal(observed.has(first.tier1), false);
    assert.equal(observed.has(second.composer), true);
    assert.equal(observed.has(second.card), true);
    assert.equal(observed.has(second.tier1), true);
    assert.equal(observed.size, 3);
  } finally {
    dom.cleanup();
  }
});
