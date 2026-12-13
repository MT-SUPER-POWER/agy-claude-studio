import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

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

  const script = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] },
    hash,
  );
  assert.ok(Buffer.byteLength(script) < 3072, `Expected <3072 bytes, got ${Buffer.byteLength(script)}`);
});

test('resolveQuotaCycle enforces dual-window guards and never mislabels single-window or fallback pools', () => {
  const dualPool = {
    effectiveRemainingPct: 40,
    isPerModelFallback: false,
    b5h: { window: '5h', remainingPct: 40, disabled: false },
    bWeek: { window: 'weekly', remainingPct: 82, disabled: false },
  };
  const rAuto = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'quota', quotaCycleMode: 'auto' });
  assert.equal(rAuto.pct, 40);
  assert.equal(rAuto.quotaCycleApplied, null);
  assert.equal(rAuto.dualQuota.isDual, true);

  const r5h = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'quota', quotaCycleMode: '5h' });
  assert.equal(r5h.pct, 40);
  assert.equal(r5h.quotaCycleApplied, '5h');
  assert.equal(r5h.dualQuota.isDual, false);

  const rWeek = usageCore.computeRingTelemetry({ quotaInfo: dualPool, ringMode: 'quota', quotaCycleMode: 'weekly' });
  assert.equal(rWeek.pct, 82);
  assert.equal(rWeek.quotaCycleApplied, 'weekly');
  assert.equal(rWeek.dualQuota.isDual, false);

  // Single-window pool where bWeek aliases b5h: selecting 'weekly' falls back neutrally (quotaCycleApplied === null)
  const sharedBucket = { window: '5h', remainingPct: 55, disabled: false };
  const singleWindowPool = {
    effectiveRemainingPct: 55,
    isPerModelFallback: false,
    b5h: sharedBucket,
    bWeek: sharedBucket,
  };
  const rSingleWeek = usageCore.computeRingTelemetry({ quotaInfo: singleWindowPool, ringMode: 'quota', quotaCycleMode: 'weekly' });
  assert.equal(rSingleWeek.pct, 55);
  assert.equal(rSingleWeek.quotaCycleApplied, null, 'must stay neutral when no distinct weekly bucket exists');

  // Unknown-window / per-model fallback pool: never applies 5h or weekly label
  const fallbackPool = {
    effectiveRemainingPct: 70,
    isPerModelFallback: true,
    b5h: { window: '5h', remainingPct: 70, disabled: false },
    bWeek: { window: 'weekly', remainingPct: 70, disabled: false },
  };
  assert.equal(
    usageCore.computeRingTelemetry({ quotaInfo: fallbackPool, ringMode: 'quota', quotaCycleMode: 'weekly' }).quotaCycleApplied,
    null,
    'per-model fallback must never claim Weekly only',
  );
  assert.equal(
    usageCore.computeRingTelemetry({ quotaInfo: fallbackPool, ringMode: 'quota', quotaCycleMode: '5h' }).quotaCycleApplied,
    null,
    'per-model fallback must never claim 5h only',
  );
});

test('computeCacheTtlInfo classifies 5-minute Prompt Cache freshness tiers cleanly', () => {
  const now = 1_800_000_000_000;
  assert.equal(usageCore.computeCacheTtlInfo(0, null, now).level, 'none');
  assert.equal(usageCore.computeCacheTtlInfo(now - 90_000, null, now).level, 'hot');
  assert.equal(usageCore.computeCacheTtlInfo(now - 3 * 60_000, null, now).level, 'warn');
  assert.equal(usageCore.computeCacheTtlInfo(now - 4 * 60_000, null, now).level, 'cold');
});

test('html attributes clear cleanly when inlineStats, usageStatsEnabled, or nativeContextRing turn off', () => {
  const { sandbox } = createPassiveQuotaSandbox({});
  const docEl = sandbox.document.documentElement;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      mascot: 'off',
      homeLayout: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      footerLayout: 'centered',
      ringOrder: 'studio-left',
      quotaRingStyle: 'single',
      nativeContextRing: 'auto',
      ringMode: 'quota',
    }),
    ctx,
  );
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), 'centered');
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), 'studio-left');
  assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), 'single');

  // Turning inlineStats off must clear both footerLayout and ringOrder attributes from <html>
  sandbox.window.__agClaudeStudio.refreshConfig({
    ...cdp.DEFAULT_CONFIG,
    mascot: 'off',
    homeLayout: 'off',
    usageStatsEnabled: true,
    inlineStats: false,
    footerLayout: 'centered',
    ringOrder: 'studio-left',
  });
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), null);
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);

  // Turning nativeContextRing to hide clears ringOrder while preserving centered footerLayout
  sandbox.window.__agClaudeStudio.refreshConfig({
    ...cdp.DEFAULT_CONFIG,
    mascot: 'off',
    homeLayout: 'off',
    usageStatsEnabled: true,
    inlineStats: true,
    footerLayout: 'centered',
    ringOrder: 'studio-left',
    nativeContextRing: 'hide',
  });
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), 'centered');
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);

  sandbox.window.__agClaudeStudio.destroy();
  assert.equal(docEl.getAttribute('data-ag-cs-footer-layout'), null);
  assert.equal(docEl.getAttribute('data-ag-cs-ring-order'), null);
});

test('composer CSS keeps default .ag-cs-inline-stats untouched, scopes optional layouts, and Sidecar exposes 5-locale copy', () => {
  const css = cdp.readCss();
  assert.match(css, /\.ag-cs-inline-stats\s*\{\s*order:\s*4;[\s\S]*?margin-left:\s*2px;[\s\S]*?height:\s*24px;[\s\S]*?font-size:\s*12px;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::before\s*\{[\s\S]*?order:\s*3;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::after\s*\{[\s\S]*?order:\s*5;/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \.ag-cs-context-ring\s*\{[\s\S]*?order:\s*10\s*!important;/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \[data-testid="context-usage-indicator"\]\s*\{[\s\S]*?order:\s*11\s*!important;/);
  assert.match(css, /\[data-ag-cs-cache-ttl="hot"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="warn"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="cold"\]/);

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
  }
});
