import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readStudioHtml } from '../sidecars/studio/main.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require('../src/cdp.js');
const locales = require('../src/i18n-locales.js');

const read = (rel) => fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');

function createCompactPillEnv({
  reducedMotion = false,
  usedTokens = 20000,
  maxTokens = 200000,
  calls = 1,
  isHome = false,
  collapsedFloating = false,
} = {}) {
  const timers = new Set();
  let nextTimerId = 1;
  const activeTimers = new Map();
  const insertedTexts = [];
  let lexNodes = [];
  let menuOpen = false;
  let menuItem = null;

  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const styles = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      parentNode: null,
      children,
      get childNodes() {
        return children.length ? children : this._text ? [{ nodeType: 3, nodeValue: this._text, textContent: this._text }] : [];
      },
      get childElementCount() { return children.length; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      get firstChild() { return this.childNodes[0] || null; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      _text: opts.text || '',
      get textContent() {
        return children.length ? children.map((c) => c.textContent).join('') : this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        children.length = 0;
      },
      _html: '',
      get innerHTML() { return this._html || this.textContent; },
      set innerHTML(v) { this._html = String(v ?? ''); children.length = 0; },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === docEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
        toggle: (x, f) => {
          const on = f === undefined ? !classes.has(x) : Boolean(f);
          if (on) classes.add(x);
          else classes.delete(x);
          return on;
        },
      },
      style: {
        setProperty: (k, v) => styles.set(k, String(v)),
        getPropertyValue: (k) => styles.get(k) || '',
        removeProperty: (k) => styles.delete(k),
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      getAttributeNames() { return [...attrs.keys()]; },
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        c.parentNode = this;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        c.parentNode = this;
        const i = ref ? children.indexOf(ref) : -1;
        if (i >= 0) children.splice(i, 0, c);
        else children.push(c);
        return c;
      },
      append(...ns) { ns.forEach((n) => this.appendChild(n)); },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatch(type, ev = {}) {
        const event = { type, target: this, stopPropagation() {}, preventDefault() {}, ...ev };
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
      click() { this.dispatch('click'); },
      focus() {},
      getBoundingClientRect() { return { left: 0, top: 0, right: 320, bottom: 40, width: 320, height: 40 }; },
      matches(sel) { return matchSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matchSelector(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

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
    const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[1].toUpperCase()) return false;
      rest = rest.slice(tagMatch[1].length);
    }
    const tokenRe = /(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\])/g;
    let m;
    while ((m = tokenRe.exec(rest)) !== null) {
      const tok = m[1];
      if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else if (tok.startsWith('#')) {
        if (el.getAttribute('id') !== tok.slice(1)) return false;
      } else {
        const am = tok.match(/^\[([^=\]*~^$]+)(?:(\*?=)"([^"]*)")?\]$/);
        if (!am) return false;
        const v = el.getAttribute(am[1]);
        if (!am[2]) {
          if (v === null) return false;
        } else if (am[2] === '*=') {
          if (v === null || !v.includes(am[3])) return false;
        } else if (v !== am[3]) {
          return false;
        }
      }
    }
    return true;
  }

  function matchSelector(el, sel) {
    return String(sel || '').split(',').some((part) => matchSingle(el, part));
  }

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.append(head, body);

  const cascadeId = '11111111-1111-4111-8111-111111111111';
  const rootScope = isHome
    ? makeEl('div', { className: 'agy-home' })
    : makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box', 'data-cascade-id': cascadeId } });
  const shell = makeEl('div', {
    className: collapsedFloating ? 'surface-composer agy-floating-composer-pill' : 'surface-composer',
    attrs: {
      id: 'antigravity.agentSidePanelInputBox',
      ...(collapsedFloating ? { 'data-testid': 'aux-pane-floating-composer', 'data-mode': 'collapsed' } : {}),
    },
  });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const tier1 = makeEl('div', { className: 'relative w-full' });
  const ed = makeEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  ed.__lexicalEditor = {
    isComposing: () => false,
    getEditorState: () => ({
      toJSON: () => ({ root: { type: 'root', children: [{ type: 'paragraph', children: lexNodes }] } }),
    }),
  };
  tier1.appendChild(ed);

  const footer = makeEl('div', {
    className: isHome ? '' : 'agy-composer-footer',
    attrs: isHome ? { 'data-testid': 'input-box-bottom-toolbar' } : {},
  });
  const leftGrp = makeEl('div');
  const rightGrp = makeEl('div');
  footer.append(leftGrp, rightGrp);
  card.append(tier1, footer);
  shell.appendChild(card);
  inputBox.appendChild(shell);
  rootScope.appendChild(inputBox);
  body.appendChild(rootScope);

  // Wire trajectory fiber so usage-core computes exact context percentage
  const traj = {
    steps: calls > 0
      ? [
          { status: 3, step: { case: 'userInput' } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'ok' } } },
        ]
      : [],
    generatorMetadata: calls > 0
      ? [
          {
            metadata: {
              value: {
                usage: {
                  inputTokens: String(Math.max(0, usedTokens - 1000)),
                  cacheReadTokens: '0',
                  outputTokens: '1000',
                  thinkingOutputTokens: '0',
                },
                chatStartMetadata: {
                  contextWindowMetadata: { estimatedTokensUsed: usedTokens, maxContextTokens: maxTokens },
                },
              },
            },
          },
        ]
      : [],
  };
  inputBox.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      store: {
        getState: () => ({
          cascadeTrajectorySummaries: { [cascadeId]: { stepCount: traj.steps.length, lastModifiedTime: '2026-12-01T10:00:00Z' } },
        }),
        subscribe: () => () => {},
      },
    },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            return { trajectory: traj };
          },
        },
      },
    },
    return: null,
  };

  const storage = new Map();
  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    createElement: (tag) => makeEl(tag),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    getElementById: (id) => docEl.querySelector('#' + id),
    addEventListener: () => {},
    removeEventListener: () => {},
    execCommand(cmd, _ui, val) {
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') {
        ed.textContent = '';
        lexNodes = [];
        return true;
      }
      if (cmd === 'insertText') {
        insertedTexts.push(String(val));
        if (val === '/compact') {
          ed.textContent = '/compact';
          lexNodes = [{ type: 'text', text: '/compact' }];
          menuOpen = true;
          menuItem = makeEl('div', {
            attrs: { role: 'option', 'aria-selected': 'true' },
            text: '/compact Compact conversation context',
          });
          menuItem.addEventListener('click', () => {
            menuOpen = false;
            menuItem.remove();
            const chip = makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: '/compact' });
            ed.textContent = '';
            ed.appendChild(chip);
            lexNodes = [
              {
                type: 'contextScopeItemMention',
                trigger: '@',
                value: 'compact',
                data: { mentionText: 'compact', data: JSON.stringify({ slashCommand: { info: { name: 'compact' } } }) },
              },
              { type: 'text', text: ' ' },
            ];
          });
          const listbox = makeEl('div', { attrs: { role: 'listbox' } });
          listbox.appendChild(menuItem);
          body.appendChild(listbox);
        } else {
          lexNodes.push({ type: 'text', text: String(val) });
          ed._text += String(val);
        }
        return true;
      }
      return false;
    },
  };

  const sandbox = {
    document: doc,
    location: { protocol: 'file:', pathname: isHome ? '/' : `/c/${cascadeId}`, href: `file:///c/${cascadeId}` },
    navigator: { userAgent: 'Mozilla/5.0' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    matchMedia: (q) => ({
      matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener() {},
      removeEventListener() {},
    }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    Range: class { selectNodeContents() {} collapse() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (fn) => {
      const id = setTimeout(() => fn(Date.now()), 5);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      const handle = setTimeout(() => {
        activeTimers.delete(id);
        timers.delete(handle);
        fn();
      }, ms);
      activeTimers.set(id, handle);
      timers.add(handle);
      return id;
    },
    clearTimeout: (id) => {
      const handle = activeTimers.get(id);
      if (handle) {
        clearTimeout(handle);
        timers.delete(handle);
        activeTimers.delete(id);
      }
    },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const setUserDraft = (text) => {
    ed.textContent = text;
    lexNodes = [{ type: 'text', text }];
  };

  const cleanup = () => {
    try { sandbox.__agClaudeStudio?.destroy(); } catch {}
    for (const id of timers) clearTimeout(id);
    timers.clear();
    activeTimers.clear();
  };

  return { sandbox, doc, docEl, body, card, footer, ed, insertedTexts, setUserDraft, cleanup, makeEl };
}

test('hudTopBar stays intact while /compact pill is cleanly decoupled with schema validation and delta budget compliance', () => {
  for (const keptKey of ['hudTopBar', 'hudTopBarMode', 'hudTopBarQuota', 'hudTopBarQuotaLabel']) {
    assert.equal(Object.prototype.hasOwnProperty.call(cdp.DEFAULT_CONFIG, keptKey), true, `${keptKey} preserved in DEFAULT_CONFIG`);
    assert.equal(Object.prototype.hasOwnProperty.call(cdp.CONFIG_VALIDATORS, keptKey), true, `${keptKey} preserved in CONFIG_VALIDATORS`);
    assert.equal(Object.prototype.hasOwnProperty.call(cdp.RENDERER_DEFAULTS, keptKey), true, `${keptKey} preserved in RENDERER_DEFAULTS`);
  }

  assert.equal(cdp.DEFAULT_CONFIG.compactPill, true);
  assert.equal(cdp.CONFIG_VALIDATORS.compactPill, 'boolean');
  assert.equal(cdp.validateConfigSetting('compactPill', true), true);
  assert.equal(cdp.validateConfigSetting('compactPill', false), true);
  assert.equal(cdp.validateConfigSetting('compactPill', 'yes'), false);
  assert.equal(cdp.sanitizeConfig({ compactPill: false }).compactPill, false);
  assert.equal(cdp.sanitizeConfig({ compactPill: 'bad' }).compactPill, true);

  const example = JSON.parse(read('config.example.json'));
  assert.equal(example.compactPill, true);
  assert.equal(Object.prototype.hasOwnProperty.call(example, 'hudTopBar'), true);

  // Delta config script stays well under 3072 UTF-8 byte budget
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  for (const val of [true, false]) {
    const script = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, compactPill: val, pinnedToolbarPlugins: [] }, hash);
    const bytes = Buffer.byteLength(script, 'utf8');
    assert.ok(bytes > 0 && bytes < cdp.CONFIG_SCRIPT_BUDGET_BYTES, `compactPill=${val} script fits budget: ${bytes} bytes`);
  }
});

test('standalone /compact pill mounts cleanly in conversation footer, works with usageStats off & composerRestyle off, and never mounts on Home or collapsed floating pill', async () => {
  // 1. Conversation composer with usageStatsEnabled: false and composerRestyle: false
  const env = createCompactPillEnv({ usedTokens: 10000, maxTokens: 200000 });
  try {
    // Seed a legacy pre-upgrade top bar & floating tip to verify active sweeping
    const staleTop = env.makeEl('div', { className: 'ag-cs-hud-top-bar' });
    env.card.insertBefore(staleTop, env.card.firstElementChild);

    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        composerRestyle: false,
        usageStatsEnabled: false,
        compactEnhance: true,
        compactPill: true,
      }),
      env.sandbox
    );
    assert.equal(res.status, 'ok');
    assert.equal(env.card.querySelector('.ag-cs-hud-top-bar'), null, 'Stale legacy top HUD bar must be swept');

    const pill = env.footer.querySelector('.ag-cs-compact-pill');
    assert.ok(pill, 'Standalone /compact pill mounts even when usageStatsEnabled & composerRestyle are false');
    assert.equal(pill.getAttribute('data-compact-pill'), '1');
    assert.equal(pill.querySelector('.ag-cs-compact-pill-lbl'), null, 'Icon-only /compact button omits visible label text');
    assert.ok(pill.querySelector('.ag-cs-compact-pill-ico'), 'Icon-only /compact button renders compression SVG icon');
    assert.equal(pill.getAttribute('data-ctx-low'), null, 'Calm state when usageStatsEnabled is false');
    assert.equal(env.footer.getAttribute('data-ag-cs-has-compact-pill'), '1');

    // Enabling hudTopBar renders the top bar cleanly WITHOUT any coupled .ag-cs-hud-compact-btn
    const topBarEnv = createCompactPillEnv({ usedTokens: 50000, maxTokens: 200000 });
    try {
      vm.runInNewContext(
        cdp.buildInjectExpression({
          ...cdp.DEFAULT_CONFIG,
          mascot: 'off',
          usageStatsEnabled: true,
          hudTopBar: true,
          compactEnhance: true,
          compactPill: true,
        }),
        topBarEnv.sandbox
      );
      const topBar = topBarEnv.card.querySelector('.ag-cs-hud-top-bar');
      assert.ok(topBar, 'hudTopBar remains intact when enabled');
      assert.equal(topBar.querySelector('[data-hud-compact-btn], .ag-cs-hud-compact-btn'), null, 'hudTopBar no longer embeds coupled /compact button');
      assert.ok(topBarEnv.footer.querySelector('.ag-cs-compact-pill'), 'Standalone icon-only /compact button renders independently');
    } finally {
      topBarEnv.cleanup();
    }

    // Toggle compactPill OFF via delta -> clean removal
    const hash = cdp.computeHash(cdp.readRuntimeBundle());
    const offDelta = cdp.buildConfigScriptExpression(
      { ...cdp.DEFAULT_CONFIG, mascot: 'off', composerRestyle: false, usageStatsEnabled: false, compactEnhance: true, compactPill: false },
      hash
    );
    assert.equal(vm.runInNewContext(offDelta, env.sandbox)?.status, 'refreshed');
    assert.equal(env.footer.querySelector('.ag-cs-compact-pill'), null, 'Pill unmounts when compactPill is false');
    assert.equal(env.footer.hasAttribute('data-ag-cs-has-compact-pill'), false);

    // Toggle compactPill ON then compactEnhance OFF -> parent switch removes pill
    const onDelta = cdp.buildConfigScriptExpression(
      { ...cdp.DEFAULT_CONFIG, mascot: 'off', composerRestyle: false, usageStatsEnabled: false, compactEnhance: true, compactPill: true },
      hash
    );
    vm.runInNewContext(onDelta, env.sandbox);
    assert.ok(env.footer.querySelector('.ag-cs-compact-pill'));

    const parentOffDelta = cdp.buildConfigScriptExpression(
      { ...cdp.DEFAULT_CONFIG, mascot: 'off', composerRestyle: false, usageStatsEnabled: false, compactEnhance: false, compactPill: true },
      hash
    );
    vm.runInNewContext(parentOffDelta, env.sandbox);
    assert.equal(env.footer.querySelector('.ag-cs-compact-pill'), null, 'Parent compactEnhance=false removes pill');
    assert.equal(env.footer.hasAttribute('data-ag-cs-has-compact-pill'), false);

    // Re-enable and verify REMOVE_EXPRESSION sweeps everything cleanly
    vm.runInNewContext(onDelta, env.sandbox);
    assert.ok(env.footer.querySelector('.ag-cs-compact-pill'));
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(env.footer.querySelector('.ag-cs-compact-pill'), null);
    assert.equal(env.footer.hasAttribute('data-ag-cs-has-compact-pill'), false);
  } finally {
    env.cleanup();
  }

  // 2. Home view never mounts standalone /compact pill
  const homeEnv = createCompactPillEnv({ isHome: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, mascot: 'off', compactEnhance: true, compactPill: true }), homeEnv.sandbox);
    assert.equal(homeEnv.card.querySelector('.ag-cs-compact-pill'), null, 'Home composer must not mount /compact pill');
  } finally {
    homeEnv.cleanup();
  }

  // 3. Collapsed floating composer pill never mounts standalone /compact pill
  const collapsedEnv = createCompactPillEnv({ collapsedFloating: true });
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, mascot: 'off', compactEnhance: true, compactPill: true }), collapsedEnv.sandbox);
    assert.equal(collapsedEnv.card.querySelector('.ag-cs-compact-pill'), null, 'Collapsed floating composer must not mount /compact pill');
  } finally {
    collapsedEnv.cleanup();
  }
});

test('standalone /compact pill triggers real Lexical /compact + preset, shows tactile pulse/blocked feedback, and respects prefers-reduced-motion', async () => {
  const env = createCompactPillEnv({ usedTokens: 160000, maxTokens: 200000 });
  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: false, // Even with inlineStats off, telemetry feeds high-context cue
        compactEnhance: true,
        compactPill: true,
        compactPreset: 'clean',
      }),
      env.sandbox
    );
    await new Promise((r) => setTimeout(r, 90));

    const pill = env.footer.querySelector('.ag-cs-compact-pill');
    assert.ok(pill);
    assert.equal(pill.getAttribute('data-ctx-low'), 'warn', '80% context used triggers warn cue even when inlineStats is off');
    assert.match(pill.getAttribute('title'), /80%/);

    // Clicking with empty composer fills /compact + clean preset via real execCommand('insertText') and pulses
    pill.click();
    assert.equal(pill.getAttribute('data-ag-cs-compact-state'), 'pulsing', 'Triggering /compact sets tactile pulsing state');
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(env.insertedTexts[0], '/compact');
    assert.ok(env.insertedTexts[1]?.includes('丢弃冗长的工具调用输入输出'), 'Real preset inserted after /compact chip');
    await new Promise((r) => setTimeout(r, 340));
    assert.equal(pill.hasAttribute('data-ag-cs-compact-state'), false, 'Pulse attribute clears after animation');

    // Clicking when user has an unsaved draft protects draft and triggers blocked shake;
    // rapid consecutive click flushes layout once (offsetWidth) so CSS shake animation replays.
    let offsetWidthReads = 0;
    Object.defineProperty(pill, 'offsetWidth', {
      configurable: true,
      get() {
        offsetWidthReads += 1;
        return 76;
      },
    });
    env.setUserDraft('Keep my unsaved prompt');
    pill.click();
    assert.equal(pill.getAttribute('data-ag-cs-compact-state'), 'blocked', 'Draft protection sets blocked shake state');
    assert.equal(offsetWidthReads, 0, 'First click without prior feedback state avoids forced reflow');
    assert.equal(env.ed.textContent, 'Keep my unsaved prompt');
    // Rapid second click within 360ms while still blocked triggers reflow to replay shake
    pill.click();
    assert.equal(pill.getAttribute('data-ag-cs-compact-state'), 'blocked', 'Rapid second click re-applies blocked state');
    assert.equal(offsetWidthReads, 1, 'Rapid click while state is active reads offsetWidth once to restart CSS animation');
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(pill.hasAttribute('data-ag-cs-compact-state'), false, 'Blocked attribute clears after shake');
  } finally {
    env.cleanup();
  }

  // Reduced motion suppresses pulse state while keeping /compact fill functional
  const rmEnv = createCompactPillEnv({ reducedMotion: true, usedTokens: 186000, maxTokens: 200000 });
  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'en',
        mascot: 'off',
        usageStatsEnabled: true,
        compactEnhance: true,
        compactPill: true,
        compactPreset: 'clean',
      }),
      rmEnv.sandbox
    );
    await new Promise((r) => setTimeout(r, 90));
    const pill = rmEnv.footer.querySelector('.ag-cs-compact-pill');
    assert.equal(pill.getAttribute('data-ctx-low'), 'danger', '93% context used triggers danger cue');
    assert.match(pill.getAttribute('title'), /93% used/);
    pill.click();
    assert.equal(pill.hasAttribute('data-ag-cs-compact-state'), false, 'Reduced motion suppresses JS animation state');
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(rmEnv.insertedTexts[0], '/compact');
  } finally {
    rmEnv.cleanup();
  }
});

test('5-locale tooltip copy, Studio UI settings, and CSS guardrails hold for standalone /compact pill', () => {
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = locales.getUiStrings(lang);
    assert.equal(typeof ui.compactPillTitle, 'function', `${lang} exports compactPillTitle`);
    assert.equal(ui.compactPillTitle(30, ''), ui.compactBtnTitle, `${lang} calm tooltip matches compactBtnTitle`);
    assert.ok(ui.compactPillTitle(78, 'warn').includes('78%'), `${lang} warn tooltip includes percentage`);
    assert.ok(ui.compactPillTitle(92, 'danger').includes('92%'), `${lang} danger tooltip includes percentage`);
  }

  const studioHtml = readStudioHtml();
  assert.ok(studioHtml.includes('hudTopBar'), 'Studio UI preserves hudTopBar settings');
  assert.ok(studioHtml.includes('compactPill'), 'Studio UI exposes compactPill setting');

  const composerCss = read('src/styles/composer.css');
  const tokenHudCss = read('src/styles/token-hud.css');
  assert.match(tokenHudCss, /\.ag-cs-hud-top-bar\b/, 'hudTopBar CSS preserved in token-hud.css');
  assert.doesNotMatch(tokenHudCss, /\.ag-cs-hud-compact-btn\b/, 'Decoupled .ag-cs-hud-compact-btn CSS removed from token-hud.css');
  const pillCss = composerCss.slice(composerCss.indexOf('.ag-cs-compact-pill {'));
  assert.match(pillCss, /\[data-ag-cs-compact-dock="native"\]/, 'Supports unified docked capsule with native context ring');
  assert.match(pillCss, /\[data-ag-cs-ctx-dock="open"\]/, 'Slides out into a unified capsule on hover/focus/high-context');
  assert.doesNotMatch(pillCss, /:has\(/i, 'Standalone /compact pill CSS never uses :has()');
  assert.doesNotMatch(pillCss, /scrollbar-width/i, 'Standalone /compact pill CSS never sets scrollbar-width');
  // P1 cascade guard: transient pulsing/blocked states must follow all [data-ctx-low] warn/danger rules
  const lastCtxLowIdx = Math.max(
    pillCss.lastIndexOf('[data-ctx-low="warn"]'),
    pillCss.lastIndexOf('[data-ctx-low="danger"]')
  );
  const pulsingIdx = pillCss.indexOf('.ag-cs-compact-pill[data-ag-cs-compact-state="pulsing"]');
  const blockedIdx = pillCss.indexOf('.ag-cs-compact-pill[data-ag-cs-compact-state="blocked"]');
  assert.ok(lastCtxLowIdx > 0 && pulsingIdx > lastCtxLowIdx, 'pulsing rules must follow all [data-ctx-low] rules in cascade order');
  assert.ok(blockedIdx > lastCtxLowIdx, 'blocked rule must follow all [data-ctx-low] rules in cascade order');
  assert.match(
    pillCss,
    /\.ag-cs-compact-pill\[data-ctx-low="warn"\]:not\(\[data-ag-cs-compact-state\]\)\s*\{\s*animation:\s*ag-cs-cp-breathe-warn/,
    'warn breathe animation yields while transient compact-state is active'
  );
  assert.match(
    pillCss,
    /\.ag-cs-compact-pill\[data-ctx-low="danger"\]:not\(\[data-ag-cs-compact-state\]\)\s*\{\s*animation:\s*ag-cs-cp-breathe-danger/,
    'danger breathe animation yields while transient compact-state is active'
  );
  assert.match(pillCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'Reduced motion disables /compact pill animations');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-compact-pill'), 'REMOVE_EXPRESSION sweeps .ag-cs-compact-pill');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-hud-top-bar'), 'REMOVE_EXPRESSION sweeps .ag-cs-hud-top-bar');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-has-compact-pill'), 'REMOVE_EXPRESSION strips data-ag-cs-has-compact-pill');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-ctx-dock'), 'REMOVE_EXPRESSION strips data-ag-cs-ctx-dock');
});

test('compact pill docks onto Studio ring first (falling back to native ring), opens unified capsule on hover/high-context, and cleans up anchor attributes', async () => {
  const env = createCompactPillEnv({ usedTokens: 40000, maxTokens: 200000 });
  const nativeInd = env.makeEl('button', {
    attrs: { 'data-testid': 'context-usage-indicator', type: 'button', 'aria-label': 'Context 20%' },
  });
  env.footer.appendChild(nativeInd);
  try {
    vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        composerRestyle: true,
        usageStatsEnabled: true,
        compactEnhance: true,
        compactPill: true,
      }),
      env.sandbox
    );
    await new Promise((r) => setTimeout(r, 80));

    const pill = env.footer.querySelector('.ag-cs-compact-pill');
    const studioRing = env.footer.querySelector('.ag-cs-context-ring');
    assert.ok(pill);
    assert.ok(studioRing);
    assert.equal(pill.getAttribute('data-ag-cs-compact-dock'), 'studio', 'Docks onto Studio ring on the right first');
    assert.equal(studioRing.getAttribute('data-ag-cs-ctx-dock'), null, 'Resting capsule stays collapsed at normal context');
    assert.equal(pill.getAttribute('data-ag-cs-ctx-dock'), null);

    // Hovering Studio ring opens unified capsule on both elements
    studioRing.dispatch('pointerenter');
    assert.equal(studioRing.getAttribute('data-ag-cs-ctx-dock'), 'open');
    assert.equal(pill.getAttribute('data-ag-cs-ctx-dock'), 'open');

    // Moving cursor onto pill keeps capsule open across leave delay
    studioRing.dispatch('pointerleave');
    pill.dispatch('pointerenter');
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(studioRing.getAttribute('data-ag-cs-ctx-dock'), 'open', 'Capsule stays open while hovering compact wing');

    // Leaving pill closes unified capsule after gentle 200ms debounce
    pill.dispatch('pointerleave');
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(studioRing.getAttribute('data-ag-cs-ctx-dock'), null);
    assert.equal(pill.getAttribute('data-ag-cs-ctx-dock'), null);

    // Disabling Studio ring (ringMode: 'off') falls back seamlessly to native context ring
    env.sandbox.window.__agClaudeStudio.refreshConfig({ ringMode: 'off' });
    assert.equal(pill.getAttribute('data-ag-cs-compact-dock'), 'native', 'Falls back to native ring when Studio ring is off');
    nativeInd.dispatch('pointerenter');
    assert.equal(nativeInd.getAttribute('data-ag-cs-ctx-dock'), 'open');
    assert.equal(pill.getAttribute('data-ag-cs-ctx-dock'), 'open');

    // Clean teardown removes dock attributes even if open
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(nativeInd.getAttribute('data-ag-cs-ctx-dock'), null, 'REMOVE_EXPRESSION clears anchor dock attribute');
  } finally {
    env.cleanup();
  }
});
