import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function makeDualQuotaStoreState({ pct5h = 0.4, pctWeek = 0.82 } = {}) {
  return {
    modelQuotaApi: {
      queries: {
        'getModelQuota(undefined)': {
          endpointName: 'getModelQuota',
          status: 'fulfilled',
          fulfilledTimeStamp: 1_796_200_000_000,
          data: {
            groups: [
              {
                displayName: 'Gemini',
                buckets: [
                  { bucketId: 'b5h', window: '5h', remaining: { case: 'remainingFraction', value: pct5h }, resetTime: { seconds: 1_796_207_200 } },
                  { bucketId: 'bwk', window: 'weekly', remaining: { case: 'remainingFraction', value: pctWeek }, resetTime: { seconds: 1_796_632_000 } },
                ],
              },
            ],
          },
        },
      },
    },
  };
}

function createMinimalSidecarDom(initialCfg = {}) {
  const apiCalls = [];
  let storedCfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', ...initialCfg };
  const makeEl = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentElement: null,
      disabled: false,
      checked: false,
      value: '',
      hidden: false,
      style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      get childElementCount() { return this.children.length; },
      set innerHTML(v) {
        if (v === '') {
          for (const c of this.children) c.parentElement = null;
          this.children = [];
        } else {
          this._html = String(v);
        }
      },
      get innerHTML() { return this._html || ''; },
      hasAttribute(k) { return attrs.has(k); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const next = f === undefined ? !attrs.has(k) : Boolean(f); if (next) attrs.set(k, ''); else attrs.delete(k); return next; },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      fire(ev) { for (const fn of listeners.get(ev) || []) fn({ target: this, preventDefault() {}, stopPropagation() {} }); },
      closest(sel) { let cur = this; while (cur) { if (matchesSelector(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelector(sel) {
        for (const c of this.children) {
          if (matchesSelector(c, sel)) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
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
    };
    return el;
  };

  const sectionsEl = makeEl('div');
  const htmlEl = makeEl('html');
  const byId = new Map([['sections', sectionsEl]]);
  const uiScripts = [
    'sidecars/studio/ui/scripts/localization.js',
    'sidecars/studio/ui/scripts/settings-state.js',
    'sidecars/studio/ui/scripts/settings-options.js',
    'sidecars/studio/ui/scripts/settings-form.js',
  ].map((rel) => fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')).join('\n');

  const sandbox = {
    document: {
      documentElement: htmlEl,
      activeElement: null,
      createElement: (t) => makeEl(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      getElementById: (id) => byId.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    sidecar: {
      async fetch(url, opts = {}) {
        const body = opts.body ? JSON.parse(opts.body) : {};
        apiCalls.push({ url, body });
        if (url === '/api/config' && body.key) storedCfg[body.key] = body.value;
        return {
          ok: true,
          async json() { return { ok: true, config: { ...storedCfg }, defaults: { ...cdp.DEFAULT_CONFIG } }; },
        };
      },
    },
    apiCalls,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    console,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Date,
    Math,
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    'function loadActiveTab() { return "settings"; }\nfunction loadCollapsedGroups() { return new Set(); }\nfunction renderNotifySection() {}\nfunction renderSettingsRail() {}\nfunction syncHostThemeAttr() {}\nfunction showToast() {}\nfunction buildAiTranslateCard() { return document.createElement("div"); }\nfunction hasClearableAiTrKey() { return false; }\nfunction buildDepthControl() { return document.createElement("div"); }\nfunction getT() { return TEXTS[currentConfig.language] || TEXTS["zh-CN"]; }\nfunction getEffectiveConfig() { return currentConfig; }\nasync function saveOne(k, v) { apiCalls.push({ key: k, value: v }); currentConfig = { ...currentConfig, [k]: v }; renderForm(currentConfig, { force: true }); }\nasync function saveMany(u) { apiCalls.push({ updates: u }); currentConfig = { ...currentConfig, ...u }; renderForm(currentConfig, { force: true }); }\n' +
      uiScripts +
      '\nthis.__testApi = { TEXTS, expandedClusters, isRowCollapsedByParent, isRowDimmed, formatInlineStatsSummary, renderForm, setCfg(c) { currentConfig = { ...c }; } };',
    ctx,
  );
  sandbox.__testApi.setCfg(storedCfg);
  return { api: sandbox.__testApi, sectionsEl, apiCalls };
}

test('config validators, defaults, and compact refresh payload stay well under 3072 bytes', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  assert.equal(cdp.DEFAULT_CONFIG.footerLayout, 'compact');
  assert.equal(cdp.DEFAULT_CONFIG.cacheTtlHint, false);
  assert.equal(cdp.DEFAULT_CONFIG.quotaCycleMode, 'auto');
  assert.equal(cdp.DEFAULT_CONFIG.quotaRingStyle, 'claude');
  assert.equal(cdp.DEFAULT_CONFIG.ringOrder, 'native-left');

  assert.equal(cdp.validateConfigSetting('footerLayout', 'centered'), true);
  assert.equal(cdp.validateConfigSetting('footerLayout', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('cacheTtlHint', true), true);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', '5h'), true);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', 'weekly'), true);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('quotaRingStyle', 'single'), true);
  assert.equal(cdp.validateConfigSetting('quotaRingStyle', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('ringOrder', 'studio-left'), true);
  assert.equal(cdp.validateConfigSetting('ringOrder', 'bad'), false);

  const sanitized = cdp.sanitizeConfig({
    footerLayout: 'centered',
    cacheTtlHint: true,
    quotaCycleMode: 'weekly',
    quotaRingStyle: 'single',
    ringOrder: 'studio-left',
  });
  assert.equal(sanitized.footerLayout, 'centered');
  assert.equal(sanitized.cacheTtlHint, true);
  assert.equal(sanitized.quotaCycleMode, 'weekly');
  assert.equal(sanitized.quotaRingStyle, 'single');
  assert.equal(sanitized.ringOrder, 'studio-left');

  const parseDelta = (expr) => {
    const m = expr.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
    assert.ok(m, 'config script must serialize delta payload');
    return JSON.parse(m[1]);
  };

  const script = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] },
    hash,
  );
  assert.ok(script.length > 0 && Buffer.byteLength(script, 'utf8') < 3072, `Expected 0 < bytes < 3072, got ${Buffer.byteLength(script, 'utf8')}`);
  const defaultEmptyPinsPayload = parseDelta(script);
  assert.equal(defaultEmptyPinsPayload._d, 1);
  for (const key of ['pollIntervalMs', 'footerLayout', 'cacheTtlHint', 'quotaCycleMode', 'quotaRingStyle', 'ringOrder']) {
    assert.equal(Object.hasOwn(defaultEmptyPinsPayload, key), false, `default ${key} must be omitted from delta`);
  }

  const nonDefaultScript = cdp.buildConfigScriptExpression(
    {
      ...cdp.DEFAULT_CONFIG,
      pollIntervalMs: 3200,
      footerLayout: 'centered',
      cacheTtlHint: true,
      quotaCycleMode: 'weekly',
      quotaRingStyle: 'single',
      ringOrder: 'studio-left',
      pinnedToolbarPlugins: [],
    },
    hash,
  );
  assert.ok(nonDefaultScript.length > 0 && Buffer.byteLength(nonDefaultScript, 'utf8') < 3072);
  const nonDefaultPayload = parseDelta(nonDefaultScript);
  assert.equal(nonDefaultPayload.pollIntervalMs, 3200);
  assert.equal(nonDefaultPayload.footerLayout, 'centered');
  assert.equal(nonDefaultPayload.cacheTtlHint, true);
  assert.equal(nonDefaultPayload.quotaCycleMode, 'weekly');
  assert.equal(nonDefaultPayload.quotaRingStyle, 'single');
  assert.equal(nonDefaultPayload.ringOrder, 'studio-left');

  const defaultScript = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, hash);
  assert.ok(defaultScript.length > 0 && Buffer.byteLength(defaultScript, 'utf8') < 3072);
  assert.equal(Object.hasOwn(parseDelta(defaultScript), 'pollIntervalMs'), false);

  const longCustom = 'Preserve architectural decisions and open blockers. '.repeat(11).slice(0, 560);
  const customScript = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, compactPreset: 'custom', compactCustomText: longCustom, pinnedToolbarPlugins: [] },
    hash,
  );
  assert.ok(customScript.length > 0 && Buffer.byteLength(customScript, 'utf8') < 3072, `560-char custom refresh must stay <3072 bytes, got ${Buffer.byteLength(customScript, 'utf8')}`);
  assert.equal(Object.hasOwn(parseDelta(customScript), 'pollIntervalMs'), false);
});

test('pollIntervalMs round-trips through buildConfigScriptExpression (60000 -> 2500 -> 3200 -> 2500) and rebuilds pollTimer without leaking', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const env = createPassiveQuotaSandbox({});
  const ctx = vm.createContext(env.sandbox);
  const baseCfg = {
    ...cdp.DEFAULT_CONFIG,
    mascot: 'off',
    homeLayout: 'off',
    usageStatsEnabled: true,
    inlineStats: true,
    pinnedToolbarPlugins: [],
  };

  vm.runInContext(cdp.buildInjectExpression({ ...baseCfg, pollIntervalMs: 60000 }), ctx);
  const readActivePollMs = () => {
    const entries = [...env.getIntervals().values()];
    return { count: entries.length, msList: entries.map((e) => e.ms) };
  };
  assert.equal(env.sandbox.window.__agClaudeStudio.getState().cfg.pollIntervalMs, 60000);
  assert.deepEqual(readActivePollMs(), { count: 1, msList: [60000] });

  for (const nextMs of [2500, 3200, 2500]) {
    const refreshExpr = cdp.buildConfigScriptExpression({ ...baseCfg, pollIntervalMs: nextMs }, hash);
    assert.ok(refreshExpr.length > 0 && Buffer.byteLength(refreshExpr, 'utf8') < 3072);
    const m = refreshExpr.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
    assert.ok(m);
    const payload = JSON.parse(m[1]);
    if (nextMs === cdp.DEFAULT_CONFIG.pollIntervalMs) {
      assert.equal(Object.hasOwn(payload, 'pollIntervalMs'), false);
    } else {
      assert.equal(payload.pollIntervalMs, nextMs);
    }
    vm.runInContext(refreshExpr, ctx);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().cfg.pollIntervalMs, nextMs);
    assert.deepEqual(readActivePollMs(), { count: 1, msList: [nextMs] });
  }

  env.sandbox.window.__agClaudeStudio.destroy();
  assert.equal(env.getIntervals().size, 0);
  env.cleanup();
});

test('resolveQuotaCycle strictly requires dualQuota.isDual === true (single-window neutrality matrix)', () => {
  const dualPool = {
    effectiveRemainingPct: 40,
    isPerModelFallback: false,
    b5h: { window: '5h', remainingPct: 40, disabled: false },
    bWeek: { window: 'weekly', remainingPct: 82, disabled: false },
  };
  assert.deepEqual(
    {
      pct: usageCore.resolveQuotaCycle(dualPool, 'auto').pct,
      cycleApplied: usageCore.resolveQuotaCycle(dualPool, 'auto').cycleApplied,
    },
    { pct: 40, cycleApplied: null },
  );
  assert.deepEqual(
    {
      pct: usageCore.resolveQuotaCycle(dualPool, '5h').pct,
      cycleApplied: usageCore.resolveQuotaCycle(dualPool, '5h').cycleApplied,
    },
    { pct: 40, cycleApplied: '5h' },
  );
  assert.deepEqual(
    {
      pct: usageCore.resolveQuotaCycle(dualPool, 'weekly').pct,
      cycleApplied: usageCore.resolveQuotaCycle(dualPool, 'weekly').cycleApplied,
    },
    { pct: 82, cycleApplied: 'weekly' },
  );

  // Neutrality matrix: every non-dual pool MUST return cycleApplied === null for both '5h' and 'weekly'
  const shared5h = { window: '5h', remainingPct: 55, disabled: false };
  const sharedWeek = { window: 'weekly', remainingPct: 68, disabled: false };
  const nonDualCases = [
    ['single 5h pool (bWeek null)', { effectiveRemainingPct: 55, isPerModelFallback: false, b5h: shared5h, bWeek: null }],
    ['single weekly pool (b5h null)', { effectiveRemainingPct: 68, isPerModelFallback: false, b5h: null, bWeek: sharedWeek }],
    ['aliased bWeek === b5h (5h)', { effectiveRemainingPct: 55, isPerModelFallback: false, b5h: shared5h, bWeek: shared5h }],
    ['aliased bWeek === b5h (weekly)', { effectiveRemainingPct: 68, isPerModelFallback: false, b5h: sharedWeek, bWeek: sharedWeek }],
    ['disabled 5h bucket', { effectiveRemainingPct: 82, isPerModelFallback: false, b5h: { window: '5h', remainingPct: 40, disabled: true }, bWeek: sharedWeek }],
    ['disabled weekly bucket', { effectiveRemainingPct: 40, isPerModelFallback: false, b5h: shared5h, bWeek: { window: 'weekly', remainingPct: 82, disabled: true } }],
    ['invalid 5h pct (NaN)', { effectiveRemainingPct: 82, isPerModelFallback: false, b5h: { window: '5h', remainingPct: Number.NaN, disabled: false }, bWeek: sharedWeek }],
    ['invalid weekly pct (null)', { effectiveRemainingPct: 55, isPerModelFallback: false, b5h: shared5h, bWeek: { window: 'weekly', remainingPct: null, disabled: false } }],
    ['out-of-range 5h pct (-1)', { effectiveRemainingPct: 68, isPerModelFallback: false, b5h: { window: '5h', remainingPct: -1, disabled: false }, bWeek: sharedWeek }],
    ['out-of-range weekly pct (120)', { effectiveRemainingPct: 55, isPerModelFallback: false, b5h: shared5h, bWeek: { window: 'weekly', remainingPct: 120, disabled: false } }],
    ['out-of-range 5h pct (Infinity)', { effectiveRemainingPct: 68, isPerModelFallback: false, b5h: { window: '5h', remainingPct: Infinity, disabled: false }, bWeek: sharedWeek }],
    ['unknown window on bWeek', { effectiveRemainingPct: 55, isPerModelFallback: false, b5h: shared5h, bWeek: { window: 'unknown', remainingPct: 82, disabled: false } }],
    ['unknown window on b5h', { effectiveRemainingPct: 68, isPerModelFallback: false, b5h: { window: 'daily', remainingPct: 40, disabled: false }, bWeek: sharedWeek }],
    ['isPerModelFallback === true', { effectiveRemainingPct: 70, isPerModelFallback: true, b5h: { window: '5h', remainingPct: 40, disabled: false }, bWeek: { window: 'weekly', remainingPct: 82, disabled: false } }],
  ];
  for (const [label, pool] of nonDualCases) {
    for (const mode of ['5h', 'weekly']) {
      const res = usageCore.resolveQuotaCycle(pool, mode);
      assert.equal(res.cycleApplied, null, `${label} in mode=${mode} must stay neutral`);
      assert.equal(res.pct, pool.effectiveRemainingPct, `${label} in mode=${mode} must keep effectiveRemainingPct`);
      const tel = usageCore.computeRingTelemetry({ quotaInfo: pool, ringMode: 'quota', quotaCycleMode: mode });
      assert.equal(tel.quotaCycleApplied, null, `telemetry ${label} in mode=${mode} must stay neutral`);
      assert.equal(tel.footerQuotaCycle, null, `telemetry ${label} in mode=${mode} must not produce footerQuotaCycle`);
    }
  }

  // getActiveQuotaInfo ignores out-of-range (-1, 120, Infinity, NaN) buckets so valid sibling bucket stays intact
  for (const badPct of [-1, 120, Infinity, Number.NaN]) {
    const active = usageCore.getActiveQuotaInfo(
      {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              { id: 'b5h', window: '5h', disabled: false, remainingPct: badPct, resetSeconds: 100 },
              { id: 'bwk', window: 'weekly', disabled: false, remainingPct: 64, resetSeconds: 200 },
            ],
          },
        ],
        modelConfigs: [],
      },
      'Gemini 4 Neon',
    );
    assert.equal(active.effectiveRemainingPct, 64, `badPct=${badPct} must not corrupt valid sibling effectiveRemainingPct`);
    assert.equal(usageCore.computeDualQuotaRings(active).isDual, false, `badPct=${badPct} must not produce dual rings`);
    assert.equal(usageCore.resolveQuotaCycle(active, 'weekly').cycleApplied, null, `badPct=${badPct} must keep cycle neutral`);
  }
});

test('computeRingTelemetry keeps shared dualQuota and effective pct intact across all 5 Astra matrix scenarios', async () => {
  const dualPool = {
    effectiveRemainingPct: 40,
    isPerModelFallback: false,
    b5h: { window: '5h', remainingPct: 40, disabled: false },
    bWeek: { window: 'weekly', remainingPct: 82, disabled: false },
  };

  // Unit check: computeRingTelemetry NEVER wipes dualQuota or mutates shared quotaRemainingPct
  const tWeek = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'quota', quotaCycleMode: 'weekly' });
  assert.equal(tWeek.dualQuota.isDual, true);
  assert.equal(tWeek.dualQuota.inner.remainingPct, 40);
  assert.equal(tWeek.dualQuota.outer.remainingPct, 82);
  assert.equal(tWeek.quotaRemainingPct, 40, 'shared quotaRemainingPct stays at effective 40%');
  assert.equal(tWeek.pct, 40, 'shared pct stays at effective 40%');
  assert.equal(tWeek.quotaCycleApplied, 'weekly');
  assert.equal(tWeek.footerQuotaCycle.pct, 82);
  assert.equal(tWeek.footerQuotaCycle.pctRound, 82);

  const tWeekUsed = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'quota-used', quotaCycleMode: 'weekly' });
  assert.equal(tWeekUsed.dualQuota.isDual, true);
  assert.equal(tWeekUsed.footerQuotaCycle.pct, 18);
  assert.equal(tWeekUsed.footerQuotaCycle.remainingPct, 82);

  const tCtxWeek = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'context', quotaCycleMode: 'weekly' });
  assert.equal(tCtxWeek.mode, 'context');
  assert.equal(tCtxWeek.dualQuota.isDual, true);
  assert.equal(tCtxWeek.quotaRemainingPct, 40, 'context mode hover keeps effective 40%, not 82%');
  assert.equal(tCtxWeek.footerQuotaCycle, null);
  assert.equal(tCtxWeek.quotaCycleApplied, null);

  // Full live runtime E2E check across all 5 matrix rows (footer ring + top HUD + bottom HUD)
  const env = createPassiveQuotaSandbox({ initialStoreState: makeDualQuotaStoreState({ pct5h: 0.4, pctWeek: 0.82 }) });
  const ctx = vm.createContext(env.sandbox);
  const baseCfg = {
    ...cdp.DEFAULT_CONFIG,
    language: 'en',
    mascot: 'off',
    homeLayout: 'off',
    usageStatsEnabled: true,
    hudTopBar: true,
    hudTopBarQuota: true,
    hudBottomBar: true,
    inlineStats: true,
    ringMode: 'quota',
    quotaRingStyle: 'single',
    quotaCycleMode: 'auto',
  };
  vm.runInContext(cdp.buildInjectExpression(baseCfg), ctx);
  await new Promise((r) => setTimeout(r, 15));

  const topQuotaText = () => env.card.querySelector('.ag-cs-hud-top-bar .ag-cs-hud-quota-pill')?.textContent || '';
  const botText = () => env.card.querySelector('.ag-cs-hud-bottom-bar')?.textContent || '';
  const footerRing = () => env.footer.querySelector('.ag-cs-context-ring');

  // Row 1: auto + single -> footer 40% (hover keeps both 5h & 7d), top HUD 5h 40% · 7d 82%
  assert.equal(footerRing().querySelector('span').textContent, '40%');
  assert.equal(footerRing().hasAttribute('data-ring-dual'), false);
  assert.match(footerRing().getAttribute('title'), /5 hours.*40%/);
  assert.match(footerRing().getAttribute('title'), /Weekly.*82%/);
  assert.match(topQuotaText(), /5h 40%.*7d 82%/);
  assert.match(botText(), /5h 40%.*7d 82%/);

  // Row 2: weekly + single -> footer 82% · Weekly only, top HUD & bottom HUD STILL 5h 40% · 7d 82%
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...baseCfg, quotaCycleMode: 'weekly', quotaRingStyle: 'single' });
  assert.equal(footerRing().querySelector('span').textContent, '82%');
  assert.equal(footerRing().hasAttribute('data-ring-dual'), false);
  assert.match(footerRing().getAttribute('title'), /Quota Rem 82\.0% · Weekly only/);
  assert.match(topQuotaText(), /5h 40%.*7d 82%/);
  assert.match(botText(), /5h 40%.*7d 82%/);

  // Row 3: weekly + inlineStats: false -> footer removed, top HUD STILL 5h 40% · 7d 82%
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...baseCfg, quotaCycleMode: 'weekly', inlineStats: false });
  assert.equal(footerRing(), null);
  assert.equal(env.footer.querySelector('.ag-cs-inline-stats'), null);
  assert.match(topQuotaText(), /5h 40%.*7d 82%/);
  assert.match(botText(), /5h 40%.*7d 82%/);

  // Row 4: weekly + context -> context ring, hover Quota Rem 40.0% (NOT 82%), top HUD STILL 5h 40% · 7d 82%
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...baseCfg, quotaCycleMode: 'weekly', ringMode: 'context', inlineStats: true });
  assert.equal(footerRing().getAttribute('data-ring-mode'), 'context');
  assert.match(footerRing().getAttribute('title'), /Quota Rem 40\.0%/);
  assert.doesNotMatch(footerRing().getAttribute('title'), /82\.0%|Weekly only/);
  assert.match(topQuotaText(), /5h 40%.*7d 82%/);

  // Row 5: auto + context -> context ring, hover Quota Rem 40.0%, top HUD 5h 40% · 7d 82%
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...baseCfg, quotaCycleMode: 'auto', ringMode: 'context', inlineStats: true });
  assert.equal(footerRing().getAttribute('data-ring-mode'), 'context');
  assert.match(footerRing().getAttribute('title'), /Quota Rem 40\.0%/);
  assert.match(topQuotaText(), /5h 40%.*7d 82%/);

  env.sandbox.window.__agClaudeStudio.destroy();
  env.cleanup();
});

test('cacheTtlHint end-to-end uses real analyzeActiveConversation timestamps across <3m, 3-5m, >=5m, streaming, and toggle off', async () => {
  // Verify no stale _capsuleBridge reference remains in composer-layout.js
  const layoutSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/runtime/composer-layout.js'), 'utf8');
  assert.doesNotMatch(layoutSrc, /_capsuleBridge/);

  // Unit check: computeCacheTtlInfo uses <3m hot, 3-5m warn (4m is warn, NOT cold!), >=5m cold
  const now = 1_800_000_000_000;
  assert.equal(usageCore.computeCacheTtlInfo(0, null, now).level, 'none');
  assert.equal(usageCore.computeCacheTtlInfo(now + 2000, null, now).level, 'hot');
  assert.equal(usageCore.computeCacheTtlInfo(now + 2000, null, now).elapsedMs, 0);
  assert.equal(usageCore.computeCacheTtlInfo(now - 90_000, null, now).level, 'hot');
  assert.equal(usageCore.computeCacheTtlInfo(now - 3 * 60_000, null, now).level, 'warn');
  assert.equal(usageCore.computeCacheTtlInfo(now - 4 * 60_000, null, now).level, 'warn', 'minute 4 must NOT claim cold/expired');
  assert.equal(usageCore.computeCacheTtlInfo(now - 5 * 60_000, null, now).level, 'cold');

  // 1. analyzeActiveConversation via generatorMetadata (createdAt + ttft + streamingDuration)
  const baseSec = 1_796_200_000;
  const gmTraj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: { seconds: baseSec - 120 } }, step: { case: 'userInput', value: { query: 'hi' } } },
        { status: 3, metadata: { createdAt: { seconds: baseSec - 100 } }, step: { case: 'plannerResponse', value: { response: 'ok' } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [1],
          metadata: {
            value: {
              modelDisplayName: 'Gemini 4 Neon',
              usage: { inputTokens: '4000', cacheReadTokens: '20000', outputTokens: '500' },
              timeToFirstToken: { seconds: 2 },
              streamingDuration: { seconds: 8 },
            },
          },
        },
      ],
    },
  };
  const analyzedGm = usageCore.analyzeActiveConversation(gmTraj);
  assert.equal(analyzedGm.lastCall.createdAtSec, baseSec - 100);
  assert.equal(analyzedGm.lastCall.finishedAtSec, baseSec - 90);

  // 1b. Truthy placeholder finishedGeneratingAt ({ seconds: 0 }, { seconds: -1 }, { seconds: Infinity }, 'invalid') must fall through to valid completedAt
  for (const placeholder of [{ seconds: 0 }, { seconds: -1 }, { seconds: Infinity }, 'invalid']) {
    const placeholderTraj = {
      trajectory: {
        steps: [
          { status: 3, metadata: { createdAt: { seconds: baseSec - 120 } }, step: { case: 'userInput', value: { query: 'hi' } } },
          { status: 3, metadata: { createdAt: { seconds: baseSec - 100 } }, step: { case: 'plannerResponse', value: { response: 'ok' } } },
        ],
        generatorMetadata: [
          {
            stepIndices: [1],
            metadata: {
              value: {
                modelDisplayName: 'Gemini 4 Neon',
                usage: { inputTokens: '4000', cacheReadTokens: '20000', outputTokens: '500' },
                finishedGeneratingAt: placeholder,
                completedAt: { seconds: baseSec - 85 },
              },
            },
          },
        ],
      },
    };
    const analyzedPlaceholder = usageCore.analyzeActiveConversation(placeholderTraj);
    assert.equal(
      analyzedPlaceholder.lastCall.finishedAtSec,
      baseSec - 85,
      `placeholder finishedGeneratingAt=${JSON.stringify(placeholder)} must fall back to completedAt`,
    );
  }

  // 2. analyzeActiveConversation via steps[].metadata.modelUsage fallback (explicit finishedGeneratingAt)
  const stepTraj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: { seconds: baseSec - 140 } }, step: { case: 'userInput', value: { query: 'hi' } } },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: baseSec - 120 },
            viewableAt: { seconds: baseSec - 118 },
            finishedGeneratingAt: { seconds: baseSec - 105 },
            modelUsage: { inputTokens: '3000', cacheReadTokens: '15000', outputTokens: '400' },
          },
          step: { case: 'plannerResponse', value: { response: 'remote ok' } },
        },
      ],
      generatorMetadata: [],
    },
  };
  const analyzedStep = usageCore.analyzeActiveConversation(stepTraj);
  assert.equal(analyzedStep.lastCall.createdAtSec, baseSec - 120);
  assert.equal(analyzedStep.lastCall.finishedAtSec, baseSec - 105);

  // 3. Full live runtime E2E with real trajectory -> analyzeActiveConversation -> syncInlineCacheTtl
  let activeTraj = gmTraj;
  const env = createPassiveQuotaSandbox({ initialStoreState: makeDualQuotaStoreState() });
  const inputBox = env.card.parentElement;
  inputBox.__reactFiber$test.dependencies.firstContext.memoizedValue.getCascadeTrajectory = async () => activeTraj;
  const ctx = vm.createContext(env.sandbox);
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    language: 'en',
    mascot: 'off',
    homeLayout: 'off',
    usageStatsEnabled: true,
    inlineStats: true,
    cacheTtlHint: true,
  };
  vm.runInContext(cdp.buildInjectExpression(cfg), ctx);
  await new Promise((r) => setTimeout(r, 20));

  const cacheEl = () => env.footer.querySelector('.ag-cs-inline-stats .ag-cs-stat-cache');
  // Elapsed = 90s (<3m) -> hot
  assert.equal(cacheEl().getAttribute('data-ag-cs-cache-ttl'), 'hot');
  assert.match(cacheEl().getAttribute('title'), /1m30s.*last model call.*5m/);

  // Advance +150s -> elapsed = 240s = 4m (3-5m) -> warn (NOT cold!)
  env.advanceTimeMs(150_000);
  env.sandbox.window.__agClaudeStudio.refreshConfig(cfg);
  assert.equal(cacheEl().getAttribute('data-ag-cs-cache-ttl'), 'warn');
  assert.match(cacheEl().getAttribute('title'), /4m0s.*3–5m.*5m/);

  // Advance +60s -> elapsed = 300s = 5m (>=5m) -> cold
  env.advanceTimeMs(60_000);
  env.sandbox.window.__agClaudeStudio.refreshConfig(cfg);
  assert.equal(cacheEl().getAttribute('data-ag-cs-cache-ttl'), 'cold');
  assert.match(cacheEl().getAttribute('title'), /5m0s.*>=5m.*5m/);

  // Switch to steps[].metadata.modelUsage fallback trajectory with active running step -> must NOT falsely mark cold
  const runningStepTraj = {
    trajectory: {
      steps: [
        stepTraj.trajectory.steps[0],
        stepTraj.trajectory.steps[1],
        { status: 2, metadata: { createdAt: { seconds: baseSec + 200 } }, step: { case: 'plannerResponse', value: { response: '...' } } },
      ],
      generatorMetadata: [],
    },
  };
  activeTraj = runningStepTraj;
  // Trigger a fresh fetch via cascade change or manual refresh
  const env2 = createPassiveQuotaSandbox({
    cascadeId: '88888888-8888-4888-8888-888888888888',
    initialStoreState: makeDualQuotaStoreState(),
  });
  env2.advanceTimeMs(210_000); // >5m past finishedGeneratingAt (baseSec - 105)
  env2.card.parentElement.__reactFiber$test.dependencies.firstContext.memoizedValue.getCascadeTrajectory = async () => runningStepTraj;
  const ctx2 = vm.createContext(env2.sandbox);
  vm.runInContext(cdp.buildInjectExpression(cfg), ctx2);
  await new Promise((r) => setTimeout(r, 20));
  const cacheEl2 = env2.footer.querySelector('.ag-cs-inline-stats .ag-cs-stat-cache');
  assert.equal(cacheEl2.getAttribute('data-ag-cs-cache-ttl'), null, 'actively running conversation must not show stale cold/warn');
  assert.equal(cacheEl2.getAttribute('title'), null);
  env2.sandbox.window.__agClaudeStudio.destroy();
  env2.cleanup();

  // Turning cacheTtlHint off must cleanly clear data-ag-cs-cache-ttl and title
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...cfg, cacheTtlHint: false });
  assert.equal(cacheEl().getAttribute('data-ag-cs-cache-ttl'), null);
  assert.equal(cacheEl().getAttribute('title'), null);

  // Turning inlineStats off must cleanly remove inline stats element
  env.sandbox.window.__agClaudeStudio.refreshConfig({ ...cfg, cacheTtlHint: true, inlineStats: false });
  assert.equal(env.footer.querySelector('.ag-cs-inline-stats'), null);

  env.sandbox.window.__agClaudeStudio.destroy();
  env.cleanup();
});

test('html attributes clear cleanly when composerRestyle, inlineStats, usageStatsEnabled, or nativeContextRing turn off', () => {
  const { sandbox, cleanup } = createPassiveQuotaSandbox({});
  const docEl = sandbox.document.documentElement;
  const ctx = vm.createContext(sandbox);
  const fullOn = {
    ...cdp.DEFAULT_CONFIG,
    mascot: 'off',
    homeLayout: 'off',
    composerRestyle: true,
    usageStatsEnabled: true,
    inlineStats: true,
    footerLayout: 'centered',
    ringOrder: 'studio-left',
    quotaRingStyle: 'single',
    nativeContextRing: 'auto',
    ringMode: 'quota',
  };
  vm.runInContext(cdp.buildInjectExpression(fullOn), ctx);
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), 'centered');
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), 'studio-left');
  assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), 'single');

  // Turning composerRestyle off MUST clear both footerLayout and ringOrder attributes from <html>
  sandbox.window.__agClaudeStudio.refreshConfig({ ...fullOn, composerRestyle: false });
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), null);
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);

  // Re-enabling composerRestyle restores both attributes
  sandbox.window.__agClaudeStudio.refreshConfig(fullOn);
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), 'centered');
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), 'studio-left');

  // Turning inlineStats off clears both
  sandbox.window.__agClaudeStudio.refreshConfig({ ...fullOn, inlineStats: false });
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), null);
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);

  // Turning nativeContextRing to hide clears ringOrder while preserving centered footerLayout
  sandbox.window.__agClaudeStudio.refreshConfig({ ...fullOn, nativeContextRing: 'hide' });
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), 'centered');
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);

  sandbox.window.__agClaudeStudio.destroy();
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), null);
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);
  cleanup();
});

test('Studio offers Clawd, Gemini and Off in every locale and counts either mascot once', () => {
  for (const language of cdp.CONFIG_VALIDATORS.language) {
    const cfg = { ...cdp.DEFAULT_CONFIG, language, workingDots: false, smoothCaret: false, homeRipple: false, geminiLoader: false };
    const { api, sectionsEl, apiCalls } = createMinimalSidecarDom(cfg);
    api.renderForm(cfg, { force: true });
    const skins = () => sectionsEl.querySelectorAll('button[data-seg-key="mascot"]');
    const badge = () => sectionsEl.querySelector('[data-group-id="motion"]').querySelector('.section-badge').textContent;
    assert.deepEqual(skins().map((b) => b.getAttribute('data-seg-val')), ['crab', 'gemini', 'off']);
    assert.deepEqual(skins().slice(0, 2).map((b) => b.title), ['Clawd', 'Gemini']);
    assert.equal(skins()[0].getAttribute('aria-pressed'), 'true');
    for (const [i, value] of [[1, 'gemini'], [2, 'off'], [0, 'crab']]) {
      skins()[i].fire('click');
      assert.equal(apiCalls.at(-1).key, 'mascot');
      assert.equal(apiCalls.at(-1).value, value);
      assert.equal(skins()[i].getAttribute('aria-pressed'), 'true');
      assert.equal(badge(), api.TEXTS[language].activeRatioBadge(value === 'off' ? 0 : 1, 5));
    }
  }
});

test('Sidecar handles composerRestyle cross-page dependency, 3-col segmented controls, and formatInlineStatsSummary', () => {
  const { api, sectionsEl, apiCalls } = createMinimalSidecarDom({
    language: 'zh-CN',
    composerRestyle: false,
    usageStatsEnabled: true,
    inlineStats: true,
    footerLayout: 'centered',
    ringOrder: 'studio-left',
    ringMode: 'quota',
    quotaCycleMode: 'auto',
    quotaRingStyle: 'single',
    nativeContextRing: 'auto',
  });

  // Cross-page dependency: composerRestyle === false keeps footerLayout & ringOrder visible but dimmed
  const cfgOff = {
    ...cdp.DEFAULT_CONFIG,
    composerRestyle: false,
    usageStatsEnabled: true,
    inlineStats: true,
    ringMode: 'quota',
    nativeContextRing: 'auto',
  };
  assert.equal(api.isRowCollapsedByParent('footerLayout', cfgOff), false);
  assert.equal(api.isRowCollapsedByParent('ringOrder', cfgOff), false);
  assert.equal(api.isRowDimmed('footerLayout', cfgOff), true);
  assert.equal(api.isRowDimmed('ringOrder', cfgOff), true);

  // Render expanded inlineStats drawer with composerRestyle: false
  api.expandedClusters.add('inlineStats');
  api.renderForm(cfgOff, { force: true });
  const layoutRow = sectionsEl.querySelector('[data-row-key="footerLayout"]');
  const orderRow = sectionsEl.querySelector('[data-row-key="ringOrder"]');
  const cycleRow = sectionsEl.querySelector('[data-row-key="quotaCycleMode"]');
  const styleRow = sectionsEl.querySelector('[data-row-key="quotaRingStyle"]');
  assert.ok(layoutRow.classList.contains('is-dimmed'));
  assert.ok(orderRow.classList.contains('is-dimmed'));
  assert.match(layoutRow.querySelector('.row-desc')?.textContent || '', /Claude 风格输入框/);
  assert.match(orderRow.querySelector('.row-desc')?.textContent || '', /Claude 风格输入框/);

  // Disabled segmented buttons ignore clicks
  const layoutBtns = layoutRow.querySelectorAll('button.sub-seg-btn');
  assert.equal(layoutBtns.length, 2);
  assert.ok(layoutBtns.every((b) => b.disabled === true));
  layoutBtns[1].fire('click');
  assert.equal(apiCalls.length, 0, 'disabled segmented button must not save');

  // 3-option segmented controls get .is-3col (no 2+1 orphan wrap); 2-option controls do not
  assert.ok(cycleRow.querySelector('.sub-seg-control.is-3col'), 'quotaCycleMode uses 3-col grid');
  assert.ok(styleRow.querySelector('.sub-seg-control.is-3col'), 'quotaRingStyle uses 3-col grid');
  assert.equal(layoutRow.querySelector('.sub-seg-control').classList.contains('is-3col'), false);
  assert.equal(orderRow.querySelector('.sub-seg-control').classList.contains('is-3col'), false);

  // formatInlineStatsSummary covers single, 5h, weekly, apple, claude
  const zhT = api.TEXTS['zh-CN'];
  const enT = api.TEXTS.en;
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'auto', quotaRingStyle: 'claude', nativeContextRing: 'auto' }, zhT),
    '配额剩余 · 暖调 18px · 原生环',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'auto', quotaRingStyle: 'apple', nativeContextRing: 'auto' }, zhT),
    '配额剩余 · 青蓝 22px · 原生环',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'auto', quotaRingStyle: 'single', nativeContextRing: 'auto' }, zhT),
    '配额剩余 · 极简单环 · 原生环',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: '5h', quotaRingStyle: 'apple', nativeContextRing: 'auto' }, zhT),
    '配额剩余 · 仅 5h · 原生环',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'weekly', quotaRingStyle: 'single', nativeContextRing: 'hide' }, zhT),
    '配额剩余 · 仅周',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'auto', quotaRingStyle: 'single', nativeContextRing: 'hide' }, enT),
    'Quota Left · Single',
  );
  assert.equal(
    api.formatInlineStatsSummary({ ringMode: 'quota', quotaCycleMode: 'weekly', quotaRingStyle: 'apple', nativeContextRing: 'hide' }, enT),
    'Quota Left · Weekly',
  );
});

test('composer CSS keeps ringOrder minimal (order only), scopes centered layout, and Sidecar CSS/copy stay complete', () => {
  const css = cdp.readCss();
  assert.match(css, /\.ag-cs-inline-stats\s*\{\s*order:\s*4;[\s\S]*?margin-left:\s*2px;[\s\S]*?height:\s*24px;[\s\S]*?font-size:\s*12px;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::before\s*\{[\s\S]*?order:\s*3;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::after\s*\{[\s\S]*?order:\s*5;/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \.ag-cs-context-ring\s*\{\s*order:\s*10\s*!important;\s*\}/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \[data-testid="context-usage-indicator"\]\s*\{\s*order:\s*11\s*!important;\s*\}/);
  // ringOrder must NOT override native ring height, SVG strokes, or danger pill styling
  const composerCss = fs.readFileSync(path.join(ROOT_DIR, 'src/styles/composer.css'), 'utf8');
  const ringOrderBlock = composerCss.slice(composerCss.indexOf('data-ag-cs-ring-order="studio-left"'));
  assert.doesNotMatch(ringOrderBlock, /svg\s+circle|stroke:|--ag-cs-native-ctx-stroke|height:\s*24px/);
  assert.match(css, /\[data-ag-cs-cache-ttl="hot"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="warn"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="cold"\]/);

  const controlsCss = fs.readFileSync(path.join(ROOT_DIR, 'sidecars/studio/ui/styles/settings-controls.css'), 'utf8');
  assert.match(controlsCss, /\.sub-seg-control\.is-3col\s*\{[\s\S]*?repeat\(3,\s*minmax\(0,\s*1fr\)\)/);

  const html = readStudioHtml();
  const api = vm.runInNewContext(
    html.slice(html.indexOf('const PALETTE_OPTS ='), html.indexOf('const ALL_SETTINGS_GROUP_IDS =')) + '\n({ TEXTS })',
  );
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    for (const k of ['footerLayout', 'cacheTtlHint', 'quotaCycleMode', 'quotaRingStyle', 'ringOrder']) {
      assert.ok(api.TEXTS[lang].items[k]?.[0], `${lang} missing ${k} title`);
      assert.ok(api.TEXTS[lang].items[k]?.[1], `${lang} missing ${k} description`);
    }
    assert.match(api.TEXTS[lang].items.cacheTtlHint[1], /5/, `${lang} cacheTtlHint description notes 5-minute window`);
    assert.doesNotMatch(api.TEXTS[lang].items.cacheTtlHint[1], /3[–—~〜-]4|≥\s*4|>=\s*4|4分以上/, `${lang} cacheTtlHint must not claim expired at 4m`);
    assert.ok(api.TEXTS[lang].subCluster.quotaStyleShort?.single, `${lang} missing quotaStyleShort.single`);
    assert.ok(api.TEXTS[lang].subCluster.quotaCycleShort?.['5h'], `${lang} missing quotaCycleShort.5h`);
    assert.ok(api.TEXTS[lang].subCluster.quotaCycleShort?.weekly, `${lang} missing quotaCycleShort.weekly`);
    assert.ok(api.TEXTS[lang].subCluster.requiresComposerRestyle, `${lang} missing requiresComposerRestyle`);
  }
});
