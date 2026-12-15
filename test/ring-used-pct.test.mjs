import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT, 'src', 'cdp.js'));
const usageCore = require(path.join(ROOT, 'src', 'usage-core.js'));
const i18nLocales = require(path.join(ROOT, 'src', 'i18n-locales.js'));

test('config schema accepts 5 ringMode values (quota/quota-used/context/context-used/off) with quota default and validates hudTopBarMode', () => {
  assert.equal(cdp.DEFAULT_CONFIG.ringMode, 'quota');
  assert.equal(cdp.DEFAULT_CONFIG.hudTopBarMode, 'remaining');
  assert.deepEqual(cdp.CONFIG_VALIDATORS.ringMode, ['quota', 'quota-used', 'context', 'context-used', 'off']);
  assert.deepEqual(cdp.CONFIG_VALIDATORS.hudTopBarMode, ['remaining', 'used']);

  for (const mode of ['quota', 'quota-used', 'context', 'context-used', 'off']) {
    assert.equal(cdp.validateConfigSetting('ringMode', mode), true);
    assert.equal(cdp.sanitizeConfig({ ringMode: mode }).ringMode, mode);
  }
  assert.equal(cdp.validateConfigSetting('ringMode', 'bad-mode'), false);
  assert.equal(cdp.sanitizeConfig({ ringMode: 'bad-mode' }).ringMode, 'quota');

  for (const mode of ['remaining', 'used']) {
    assert.equal(cdp.validateConfigSetting('hudTopBarMode', mode), true);
    assert.equal(cdp.sanitizeConfig({ hudTopBarMode: mode }).hudTopBarMode, mode);
  }
  assert.equal(cdp.validateConfigSetting('hudTopBarMode', 'invalid'), false);
  assert.equal(cdp.sanitizeConfig({ hudTopBarMode: 'invalid' }).hudTopBarMode, 'remaining');
});

test('computeRingTelemetry supports context/quota remaining and used modes with headroom-based severity colors', () => {
  const activeInfo = { contextUsed: 36200, maxContextTokens: 512000 };
  const quotaInfo = { effectiveRemainingPct: 82 };

  // 1. context remaining (default)
  const ctxRem = usageCore.computeRingTelemetry({ activeInfo, quotaInfo, ringMode: 'context' });
  assert.equal(ctxRem.mode, 'context');
  assert.equal(ctxRem.display, 'remaining');
  assert.equal(ctxRem.pctRound, 93);
  assert.equal(ctxRem.level, 'ok');
  assert.equal(ctxRem.color, '#257de0');

  // 2. context used (7% used -> still 'ok' blue, NOT danger!)
  const ctxUsed = usageCore.computeRingTelemetry({ activeInfo, quotaInfo, ringMode: 'context-used' });
  assert.equal(ctxUsed.mode, 'context');
  assert.equal(ctxUsed.display, 'used');
  assert.equal(ctxUsed.pctRound, 7);
  assert.equal(Math.round(ctxUsed.remainingPct), 93);
  assert.equal(Math.round(ctxUsed.usedPct), 7);
  assert.equal(ctxUsed.level, 'ok');
  assert.equal(ctxUsed.color, '#257de0');

  // 3. context used at high usage (75% used -> warn; 92% used -> danger)
  const ctxWarn = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 750000, maxContextTokens: 1000000 },
    ringMode: 'context-used',
  });
  assert.equal(ctxWarn.pctRound, 75);
  assert.equal(ctxWarn.level, 'warn');
  assert.equal(ctxWarn.color, '#fbb315');

  const ctxDanger = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 920000, maxContextTokens: 1000000 },
    ringMode: 'context-used',
  });
  assert.equal(ctxDanger.pctRound, 92);
  assert.equal(ctxDanger.level, 'danger');
  assert.equal(ctxDanger.color, '#dc3c3d');

  // 4. quota remaining vs quota used
  const qRem = usageCore.computeRingTelemetry({ activeInfo, quotaInfo, ringMode: 'quota' });
  assert.equal(qRem.mode, 'quota');
  assert.equal(qRem.display, 'remaining');
  assert.equal(qRem.pctRound, 82);
  assert.equal(qRem.quotaUsedPct, 18);
  assert.equal(qRem.level, 'ok');

  const qUsed = usageCore.computeRingTelemetry({ activeInfo, quotaInfo, ringMode: 'quota-used' });
  assert.equal(qUsed.mode, 'quota');
  assert.equal(qUsed.display, 'used');
  assert.equal(qUsed.pctRound, 18);
  assert.equal(qUsed.remainingPct, 82);
  assert.equal(qUsed.usedPct, 18);
  assert.equal(qUsed.level, 'ok');
  assert.equal(qUsed.color, '#257de0');

  // 5. quota-used at critical exhaustion (95% used -> 5% left -> danger red)
  const qDanger = usageCore.computeRingTelemetry({
    activeInfo,
    quotaInfo: { effectiveRemainingPct: 5 },
    ringMode: 'quota-used',
  });
  assert.equal(qDanger.pctRound, 95);
  assert.equal(qDanger.level, 'danger');
  assert.equal(qDanger.color, '#dc3c3d');

  // 6. quota-used falls back to context while preserving display='used' when quota unavailable
  const qFallback = usageCore.computeRingTelemetry({ activeInfo, quotaInfo: null, ringMode: 'quota-used' });
  assert.equal(qFallback.mode, 'context');
  assert.equal(qFallback.display, 'used');
  assert.equal(qFallback.pctRound, 7);
});

test('ringTooltip supports both remaining (backward-compatible) and used display formats', () => {
  const zhUi = i18nLocales.getUiStrings('zh-CN');
  const enUi = i18nLocales.getUiStrings('en');

  const zhRem = zhUi.ringTooltip('475.8K', '512.0K', '92.9', '36.2K', '7.1', 82);
  assert.ok(zhRem.startsWith('剩余可用 475.8K / 512.0K (92.9%)'));
  assert.ok(zhRem.includes('配额剩余 82.0%'));

  const zhUsed = zhUi.ringTooltip('475.8K', '512.0K', '92.9', '36.2K', '7.1', 82, 'used');
  assert.ok(zhUsed.startsWith('已用 36.2K / 512.0K (7.1%)'));
  assert.ok(zhUsed.includes('剩余可用 475.8K (92.9%)'));
  assert.ok(zhUsed.includes('配额已用 18.0% (剩余 82.0%)'));

  const enUsed = enUi.ringTooltip('820.0K', '1.0M', '82.0', '180.0K', '18.0', 75, 'used');
  assert.ok(enUsed.startsWith('Used 180.0K / 1.0M (18.0%)'));
  assert.ok(enUsed.includes('Quota Used 25.0% (75.0% left)'));
});

test('ui-runtime renders ringMode (context/context-used/quota/quota-used), hudTopBarMode (remaining/used), and non-inverted rim progress', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const listeners = new Map();
    const children = [];
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const parseAttrs = (str) => {
      const out = {};
      const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let m;
      while ((m = re.exec(str))) out[m[1]] = m[2] ?? '';
      return out;
    };
    const buildChildrenFromHtml = (parent, htmlStr) => {
      parent.children.length = 0;
      parent._text = '';
      const stack = [parent];
      const tokRe = /<\/([a-zA-Z0-9_-]+)>|<([a-zA-Z0-9_-]+)([^>]*?)(\/?)>|([^<]+)/g;
      let tok;
      while ((tok = tokRe.exec(htmlStr))) {
        if (tok[1]) {
          if (stack.length > 1) stack.pop();
        } else if (tok[2]) {
          const parsed = parseAttrs(tok[3] || '');
          const child = makeEl(tok[2], { className: parsed.class || '', attrs: parsed });
          stack[stack.length - 1].appendChild(child);
          if (!tok[4]) stack.push(child);
        } else if (tok[5]) {
          const cur = stack[stack.length - 1];
          const txt = tok[5].replace(/\s+/g, ' ');
          if (txt.trim()) cur._text += txt;
        }
      }
    };
    const matchesSimple = (n, s) => {
      let rest = s.trim();
      const tm = /^[a-zA-Z0-9_-]+/.exec(rest);
      if (tm) {
        if (n.tagName !== tm[0].toUpperCase()) return false;
        rest = rest.slice(tm[0].length);
      }
      while (rest) {
        if (rest[0] === '#') {
          const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
          if (!m || n.id !== m[1]) return false;
          rest = rest.slice(m[0].length);
        } else if (rest[0] === '.') {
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
    const matchesChain = (n, selector) =>
      selector.split(',').some((part) => {
        const clean = part.trim().replace(/^:scope\s*>\s*/, '');
        const segs = clean.split(/\s*>\s*|\s+/).filter(Boolean);
        if (!segs.length || !matchesSimple(n, segs[segs.length - 1])) return false;
        let cur = n.parentElement;
        for (let i = segs.length - 2; i >= 0; i--) {
          while (cur && !matchesSimple(cur, segs[i])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
        return true;
      });
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      children,
      parentElement: null,
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = v; },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      dataset: {},
      _text: opts.text || '',
      _innerHTML: '',
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get isConnected() { return Boolean(this.parentElement || this.tagName === 'HTML'); },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get textContent() {
        return this._text + children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v ?? '');
        children.length = 0;
      },
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) {
        this._innerHTML = String(v ?? '');
        buildChildrenFromHtml(this, this._innerHTML);
      },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      getAttribute: (k) => (k === 'class' ? [...classes].join(' ') : attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => {
        if (k === 'class') el.className = v;
        else attrs.set(k, String(v));
      },
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      appendChild(c) {
        if (c.parentElement) c.parentElement.removeChild(c);
        c.parentElement = el;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) c.parentElement.removeChild(c);
        c.parentElement = el;
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) children.splice(i, 1);
        c.parentElement = null;
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(s) { return matchesChain(el, s); },
      closest(s) {
        let cur = el;
        while (cur) {
          if (matchesChain(cur, s)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(s) {
        const res = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, s)) res.push(c);
            walk(c);
          }
        };
        walk(el);
        return res;
      },
      querySelector(s) { return el.querySelectorAll(s)[0] || null; },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener() {},
      dispatch(ev, extra = {}) {
        const e = { target: el, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const fn of listeners.get(ev) || []) fn(e);
      },
      animate: () => ({ cancel() {}, pause() {}, play() {}, finish() {} }),
      getBoundingClientRect: () => ({ left: 800, top: 600, right: 860, bottom: 624, width: 60, height: 24 }),
    };
    return el;
  };

  const htmlEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  htmlEl.appendChild(head);
  htmlEl.appendChild(body);

  const cascadeId = 'cid-ring-used-test';
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeEl('div', { attrs: { id: 'antigravity.agentSidePanelInputBox', 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const innerWrap = makeEl('div', { className: 'relative w-full' });
  const editor = makeEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  const modelBtn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Claude Opus 4.6 (Thinking)' });
  footer.appendChild(modelBtn);
  innerWrap.appendChild(editor);
  card.appendChild(innerWrap);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let quotaCalls = 0;
  const quotaRemainingFraction = 0.8; // 80% remaining -> 20% used
  const contextUsedTokens = 36200; // 36.2K / 512K => 7.07% used, 92.93% remaining

  const mockTraj = {
    trajectory: {
      steps: [
        { status: 3, step: { case: 'userInput' } },
        { status: 1, step: { case: 'plannerResponse', value: {} } },
      ],
      generatorMetadata: [
        {
          metadata: {
            value: {
              usage: { inputTokens: '6200', cacheReadTokens: '30000', outputTokens: '0', thinkingOutputTokens: '0' },
              chatStartMetadata: {
                contextWindowMetadata: { estimatedTokensUsed: contextUsedTokens, maxContextTokens: 512000 },
              },
            },
          },
        },
      ],
    },
  };

  inputBox.__reactFiber$test = {
    memoizedProps: {
      cascadeId,
      store: {
        getState: () => ({
          cascadeTrajectorySummaries: {
            [cascadeId]: { stepCount: 2, lastModifiedTime: '2026-12-01T10:00:00Z' },
          },
          userStatus: {
            cascadeModelConfigData: {
              clientModelConfigs: [
                { label: 'Claude Opus 4.6 (Thinking)', quotaInfo: { remainingFraction: quotaRemainingFraction } },
              ],
            },
          },
        }),
        subscribe: () => () => {},
      },
    },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() { return mockTraj; },
          async retrieveUserQuotaSummary() {
            quotaCalls++;
            return {
              groups: [
                {
                  displayName: 'Claude',
                  buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: quotaRemainingFraction } }],
                },
              ],
            };
          },
        },
      },
    },
    return: null,
  };

  const doc = {
    documentElement: htmlEl,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    visibilityState: 'visible',
    createElement: (t) => makeEl(t),
    getElementById: (id) => htmlEl.querySelector(`#${id}`),
    querySelector: (s) => htmlEl.querySelector(s),
    querySelectorAll: (s) => htmlEl.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    document: doc,
    electronNative: {},
    location: { pathname: `/c/${cascadeId}` },
    navigator: { language: 'zh-CN', clipboard: { writeText: async () => {} } },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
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
    // 1. Default: ringMode='quota', hudTopBarMode='remaining', hudRimProgress=true -> passively reads host quota cache (0 RPCs)
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        quotaAutoWarmup: false,
        hudTopBar: true,
        hudTopBarMode: 'remaining',
        hudRimProgress: true,
      }),
      sandbox,
    );
    assert.equal(res?.status, 'ok', `Inject failed: ${JSON.stringify(res)}`);
    await new Promise((r) => setTimeout(r, 90));

    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const inlineBtn = footer.querySelector('.ag-cs-inline-stats');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    const rimFill = card.querySelector('.ag-cs-hud-rim-fill');
    assert.ok(ringBtn, 'Expected bottom-right ring');
    assert.ok(inlineBtn, 'Expected inline stats chip');
    assert.ok(topBar, 'Expected top context bar');
    assert.ok(rimFill, 'Expected rim progress fill');

    assert.equal(quotaCalls, 0, 'quota ringMode must read host quota cache passively without auto RPC');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn.getAttribute('data-ring-display'), 'remaining');
    assert.equal(ringBtn.querySelector('span')?.textContent, '80%');
    const remTxt = topBar.querySelector('.ag-cs-hud-rem')?.textContent?.trim();
    assert.equal(remTxt, '剩余 93% (475.8K / 512.0K)');
    assert.ok(topBar.textContent.includes('已用 36.2K'));
    assert.equal(rimFill.style.width, '7.1%');

    // 2. Switch to ringMode='quota-used' & hudTopBarMode='used' -> displays 20% used, opens 'quotas' tab on ring click
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'quota-used',
      quotaAutoWarmup: false,
      hudTopBar: true,
      hudTopBarMode: 'used',
      hudRimProgress: true,
    });
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(quotaCalls, 0, 'quota-used ringMode must read host quota cache passively without auto RPC');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn.getAttribute('data-ring-display'), 'used');
    assert.equal(ringBtn.querySelector('span')?.textContent, '20%');
    assert.equal(ringBtn.querySelector('.ag-cs-ring-fill')?.getAttribute('stroke'), '#257de0');
    assert.equal(ringBtn.querySelector('.ag-cs-ring-fill')?.getAttribute('stroke-opacity'), '1');
    assert.ok(ringBtn.getAttribute('title').includes('配额已用 20.0% (剩余 80.0%)'), `Unexpected title: ${ringBtn.getAttribute('title')}`);
    assert.equal(topBar.querySelector('.ag-cs-hud-rem')?.textContent?.trim(), '已用 7% (36.2K / 512.0K)');
    assert.ok(topBar.textContent.includes('剩余 475.8K'));
    // Rim progress MUST remain 7.1% (used), NOT inverted to 92.9%!
    assert.equal(rimFill.style.width, '7.1%');

    ringBtn.dispatch('click');
    let pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'quotas');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    // 3. Switch to ringMode='context' -> displays 93% context remaining, hides native context ring, opens 'breakdown' tab on ring click
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'context',
      quotaAutoWarmup: false,
      nativeContextRing: 'auto',
      hudTopBar: true,
      hudTopBarMode: 'remaining',
      hudRimProgress: true,
    });
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(htmlEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'context');
    assert.equal(ringBtn.getAttribute('data-ring-display'), 'remaining');
    assert.equal(ringBtn.querySelector('span')?.textContent, '93%');
    assert.ok(ringBtn.getAttribute('title').includes('剩余可用 475.8K / 512.0K (92.9%)'), `Unexpected title: ${ringBtn.getAttribute('title')}`);

    ringBtn.dispatch('click');
    pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'breakdown');
    assert.ok(pop?.querySelector('button[data-ctx-act="compact"]'), 'breakdown popover must expose /compact action');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    // 4. Switch to ringMode='context-used' -> displays 7% context used, hides native context ring, keeps blue ok stroke, opens 'breakdown' tab
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'context-used',
      quotaAutoWarmup: false,
      nativeContextRing: 'auto',
      hudTopBar: true,
      hudTopBarMode: 'used',
      hudRimProgress: true,
    });
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(htmlEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'context');
    assert.equal(ringBtn.getAttribute('data-ring-display'), 'used');
    assert.equal(ringBtn.querySelector('span')?.textContent, '7%');
    assert.equal(ringBtn.querySelector('.ag-cs-ring-fill')?.getAttribute('stroke'), '#257de0');
    assert.ok(ringBtn.getAttribute('title').includes('已用 36.2K / 512.0K (7.1%)'), `Unexpected title: ${ringBtn.getAttribute('title')}`);

    ringBtn.dispatch('click');
    pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'breakdown');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    // 5. Clicking inline stats opens 'breakdown' tab
    inlineBtn.dispatch('click');
    pop = body.querySelector('.ag-cs-ctx-popover');
    assert.equal(pop?.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'breakdown');
    pop?.querySelector('button[data-ctx-act="close"]')?.dispatch('click');

    // 6. Switch back to ringMode='quota' & hudTopBarMode='remaining' -> displays 80% remaining and restores dual-ring show
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'quota',
      quotaAutoWarmup: false,
      nativeContextRing: 'auto',
      hudTopBar: true,
      hudTopBarMode: 'remaining',
      hudRimProgress: true,
    });
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(htmlEl.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(ringBtn.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn.getAttribute('data-ring-display'), 'remaining');
    assert.equal(ringBtn.querySelector('span')?.textContent, '80%');
    assert.equal(topBar.querySelector('.ag-cs-hud-rem')?.textContent?.trim(), '剩余 93% (475.8K / 512.0K)');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Studio settings UI exposes 5-option ringMode, host path hint for nativeContextRing, and hudTopBarMode sub-option across all 5 languages', () => {
  const html = readStudioHtml();
  const i18nStart = html.indexOf('const PALETTE_OPTS =');
  const groupEnd = html.indexOf('const ALL_SETTINGS_GROUP_IDS =');
  assert.ok(i18nStart > 0 && groupEnd > i18nStart);

  const dimStart = html.indexOf('function isUsageStatsOn(cfg) {');
  const dimEnd = html.indexOf('function getOptionLabel(');
  assert.ok(dimStart > 0 && dimEnd > dimStart);

  const api = vm.runInNewContext(
    `${html.slice(i18nStart, groupEnd)}\n${html.slice(dimStart, dimEnd)}\n({ TEXTS, HUD_CHILD_KEYS, SUB_ROW_KEYS, GROUP_DEFS, isRowDimmed })`,
    { Set, Array, Object },
  );

  const expectedHostPaths = {
    'zh-CN': '设置 → 外观 → 高级 → 对话布局 → 上下文与配额指示器',
    'zh-TW': '設定 → 外觀 → 進階 → 對話版面配置 → 上下文與配額指示器',
    yue: '設定 → 外觀 → 進階 → 對話布局 → 上下文同配額指示器',
    en: 'Settings → Appearance → Advanced → Chat Layout → Context and quota indicator',
    ja: '設定 → 外観 → 詳細設定 → チャットレイアウト → コンテキストとクォータ表示',
  };

  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const items = api.TEXTS[lang]?.items;
    assert.ok(items, `Missing TEXTS.${lang}.items`);
    assert.deepEqual(
      Array.from(items.ringMode[2], ([v]) => v),
      ['quota', 'quota-used', 'context', 'context-used', 'off'],
      `${lang} ringMode must offer quota, quota-used, context, context-used, and off options`,
    );
    assert.ok(
      items.nativeContextRing[1].includes(expectedHostPaths[lang]),
      `${lang} nativeContextRing description must mention host setting path: ${expectedHostPaths[lang]}`,
    );
    assert.deepEqual(
      Array.from(items.hudTopBarMode[2], ([v]) => v),
      ['remaining', 'used'],
      `${lang} hudTopBarMode must offer remaining and used options`,
    );
  }

  const telemetry = api.GROUP_DEFS.find((g) => g.id === 'telemetry');
  assert.ok(telemetry);
  const topBarIdx = telemetry.keys.indexOf('hudTopBar');
  assert.ok(topBarIdx >= 0);
  assert.equal(telemetry.keys[topBarIdx + 1], 'hudTopBarMode', 'hudTopBarMode must sit immediately beneath hudTopBar');
  assert.equal(api.HUD_CHILD_KEYS.has('hudTopBarMode'), true);
  assert.equal(api.SUB_ROW_KEYS.has('hudTopBarMode'), false, 'hudTopBarMode must use flat full-width Claude style like ringMode (no indented left border)');
  assert.equal(html.includes('.row.is-sub-row'), false, 'indented .row.is-sub-row styling must be removed');

  assert.equal(api.isRowDimmed('hudTopBarMode', { usageStatsEnabled: true, hudTopBar: true }), false);
  assert.equal(api.isRowDimmed('hudTopBarMode', { usageStatsEnabled: true, hudTopBar: false }), true);
  assert.equal(api.isRowDimmed('hudTopBarMode', { usageStatsEnabled: false, hudTopBar: true }), true);
  assert.equal(api.isRowDimmed('ringMode', { usageStatsEnabled: true, inlineStats: true }), false);
  assert.equal(api.isRowDimmed('ringMode', { usageStatsEnabled: true, inlineStats: false }), true);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'quota' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'quota-used' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'context' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'context-used' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'off' }), true);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: false, ringMode: 'quota' }), true);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: false, inlineStats: true, ringMode: 'quota' }), true);
  assert.equal(api.isRowDimmed('compactPreset', { compactEnhance: true }), false);
  assert.equal(api.isRowDimmed('compactPreset', { compactEnhance: false }), true);
  assert.equal(api.isRowDimmed('thoughtAutoExpand', { thoughtTranslate: false, thoughtAutoTranslate: false }), true);
  assert.equal(api.isRowDimmed('thoughtAutoExpand', { thoughtTranslate: true, thoughtAutoTranslate: false }), true);
  assert.equal(api.isRowDimmed('thoughtAutoExpand', { thoughtTranslate: false, thoughtAutoTranslate: true }), true);
  assert.equal(api.isRowDimmed('thoughtAutoExpand', { thoughtTranslate: true, thoughtAutoTranslate: true }), false);
});
