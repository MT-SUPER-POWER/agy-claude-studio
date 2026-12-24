import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import core from '../src/usage-core.js';
import locales from '../src/i18n-locales.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const bucket = (window, remainingPct, extra) => ({ window, remainingPct, ...extra });

async function waitFor(check, description) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for ' + description);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('weekly is outer, 5h is inner; severity uses headroom even when showing used', () => {
  for (const display of ['remaining', 'used']) {
    for (const [hour, week] of [[65.5, 90], [30, 10], [0, 100], [10, 30]]) {
      const q = { b5h: bucket('5h', hour, { resetIn: '2h', resetSeconds: 123 }),
        bWeek: bucket('weekly', week, { resetIn: '3d', resetSeconds: 456 }), effectiveRemainingPct: Math.min(hour, week) };
      const dual = core.computeDualQuotaRings(q, display);
      assert.equal(dual.isDual, true);
      for (const [which, b, healthy] of [['outer', q.bWeek, '#257de0'], ['inner', q.b5h, '#14b8a6']]) {
        const rem = b.remainingPct, pct = display === 'used' ? 100 - rem : rem;
        assert.deepEqual(dual[which], { ...b, usedPct: 100 - rem, pct, pctRound: Math.round(pct),
          level: rem <= 10 ? 'danger' : rem <= 30 ? 'warn' : 'ok',
          color: rem <= 10 ? '#dc3c3d' : rem <= 30 ? '#fbb315' : healthy });
      }
      const ring = core.computeRingTelemetry({ quotaInfo: q, ringMode: display === 'used' ? 'quota-used' : 'quota' });
      assert.deepEqual(ring.dualQuota, dual);
      assert.equal(ring.quotaRemainingPct, q.effectiveRemainingPct);
    }
  }
});

test('absent, aliased, disabled, malformed and fallback buckets are never dual', () => {
  const h = bucket('5h', 40), w = bucket('weekly', 70), unknown = bucket('unknown', 60);
  for (const [q, inner, outer] of [
    [null, false, false], [{ b5h: h }, true, false], [{ bWeek: w }, false, true],
    [{ b5h: h, bWeek: h }, true, false], [{ b5h: w, bWeek: w }, false, false],
    [{ b5h: bucket('unknown', 30), bWeek: w }, false, true],
    [{ b5h: h, bWeek: { ...w, disabled: true } }, true, false],
    [{ b5h: { ...h, disabled: true }, bWeek: w }, false, true],
    [{ b5h: bucket('5h', null), bWeek: w }, false, true],
    [{ b5h: h, bWeek: bucket('weekly', '70') }, true, false],
    [{ bWeek: unknown }, false, false], [{ b5h: h, bWeek: w, isPerModelFallback: true }, false, false],
  ]) {
    const dual = core.computeDualQuotaRings(q);
    assert.equal(dual.isDual, false);
    assert.equal(Boolean(dual.inner), inner);
    assert.equal(Boolean(dual.outer), outer);
    assert.deepEqual(core.computeRingTelemetry({ quotaInfo: q }).dualQuota, dual);
  }
  const data = core.normalizeQuotaData(null, { cascadeModelConfigData: {
    clientModelConfigs: [{ label: 'Test', quotaInfo: { remainingFraction: 0.68 } }],
  } });
  const active = core.getActiveQuotaInfo(data, 'Test');
  assert.equal(active.isPerModelFallback, true);
  assert.equal(active.bWeek.window, 'unknown');
  assert.equal(core.computeDualQuotaRings(active).isDual, false);
  const single = { ...active, b5h: h, bWeek: h, isPerModelFallback: false, effectiveRemainingPct: 40 };
  assert.match(core.buildTelemetryReport({}, {}, null, single, 'en'), /Model Quota \(Test\): 5h 40\.0%\n/);
});

test('compact reset times show the two largest units and omit missing or expired deadlines', () => {
  const now = 1_796_200_000;
  for (const [seconds, expected] of [
    [6 * 86400 + 11 * 3600 + 59 * 60, '6d11h'], [3 * 86400, '3d'],
    [2 * 3600 + 12 * 60, '2h12m'], [2 * 3600, '2h'], [45 * 60, '45m'],
    [59, '1m'], [0.1, '1m'], [0, ''], [-1, ''],
  ]) {
    assert.equal(core.fmtCompactResetTime(now + seconds, now), expected);
  }
  for (const ts of [undefined, null, 0, -1, 'invalid', Infinity, -Infinity, NaN]) {
    assert.equal(core.fmtCompactResetTime(ts, now), '');
  }
  assert.equal(core.fmtCompactResetTime(now, NaN), '');
});

test('dual-ring quota tooltips and config script stay within budget in all Studio languages', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  for (const style of ['claude', 'apple', 'single']) {
    const script = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, quotaRingStyle: style, pinnedToolbarPlugins: [] }, hash);
    const bytes = Buffer.byteLength(script, 'utf8');
    assert.ok(bytes > 0 && bytes < 3072, `Config script (${style}): ${bytes} bytes`);
  }
  const dual = core.computeDualQuotaRings({ b5h: bucket('5h', 25, { resetIn: '2h' }), bWeek: bucket('weekly', 70, { resetIn: '3d' }) });
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = locales.getUiStrings(lang);
    assert.deepEqual([ui.quota5hTag, ui.quota7dTag], ['5h', '7d']);
    const args = ['50K', '100K', '50', '50K', '50', 25, 'used'];
    assert.deepEqual(ui.ringTooltip(...args, dual).split('\n'), [
      ui.ringTooltip(...args), `${ui.quota5hLabel} · ${ui.remShort} 25% (2h)`, `${ui.quotaWeeklyLabel} · ${ui.remShort} 70% (3d)`,
    ]);
  }
});

test('passive cache updates ring, bottom HUD, and open quota tab; toggling and removal leave no widgets', async () => {
  const modelLabel = 'Gemini 4 Hydrogen (Medium)';
  const state = { userStatus: { cascadeModelConfigData: { clientModelConfigs: [
    { label: modelLabel, quotaInfo: { remainingFraction: 0.6 } },
    { label: 'Gemini 3 Flash', quotaInfo: { remainingFraction: 0.6 } },
  ] } } };
  const env = createPassiveQuotaSandbox({ initialStoreState: state, modelLabel });
  const cfg = { ...cdp.DEFAULT_CONFIG, mascot: 'off', language: 'zh-CN', hudBottomBar: true };
  const ring = () => env.footer.querySelector('.ag-cs-context-ring');
  const pop = () => env.body.querySelector('.ag-cs-ctx-popover');
  const bottom = () => env.card.querySelector('.ag-cs-hud-bottom-bar');
  let ts = 1796200000000;
  const update = (...buckets) => env.setStoreState({ ...state, modelQuotaApi: { queries: { all: {
    status: 'fulfilled', endpointName: 'getModelQuota', startedTimeStamp: ts, fulfilledTimeStamp: ++ts,
    data: { groups: [{ displayName: 'Gemini', buckets }] },
  } } } });
  const verifySvg = (el) => {
    const svg = el.querySelector('svg');
    assert.equal(svg.getAttribute('viewBox'), '0 0 18 18');
    assert.equal(svg.getAttribute('width'), '18');
    assert.equal(svg.getAttribute('height'), '18');
    assert.equal(svg.querySelectorAll('circle').length, 4);
    for (const [cls, r] of [['.ag-cs-ring-fill.ag-cs-ring-outer', '7.25'], ['.ag-cs-ring-inner', '4.5']]) {
      const arc = svg.querySelector(cls);
      assert.equal(arc.getAttribute('r'), r);
      assert.equal(arc.getAttribute('stroke-width'), '1.5');
      assert.equal(arc.getAttribute('stroke-linecap'), 'round');
    }
  };
  try {
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    await waitFor(() => ring()?.querySelector('span')?.textContent === '60%', 'cold fallback');
    assert.equal(env.card.querySelector('.ag-cs-hud-top-bar'), null, 'retired top bar must not mount');
    assert.equal(ring().hasAttribute('data-ring-dual'), false);
    ring().dispatch('click');
    const header = pop().querySelector('.ag-cs-ctx-top-bar');
    const headingRow = header.querySelector('.ag-cs-ctx-top-row');
    const modelLine = header.querySelector('.ag-cs-ctx-model-badge');
    assert.ok(headingRow.querySelector('.ag-cs-ctx-actions'));
    assert.equal(modelLine.textContent, modelLabel);
    assert.equal(modelLine.parentElement, header);
    assert.equal(headingRow.querySelector('.ag-cs-ctx-model-badge'), null, 'model has the full separate line');
    let row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 1);
    assert.match(row.textContent, /当前配额: 60.0%/);
    assert.match(row.textContent, /2 个模型共享/);
    assert.doesNotMatch(bottom().textContent + row.textContent, /7d|周配额/);
    assert.equal(env.getQuotaRpcCalls(), 0);

    const h = bucket('5h', 0, { resetTime: { seconds: 1796207200 } });
    const w = bucket('weekly', 72, { resetTime: { seconds: 1796459200 } });
    update(h, w);
    await waitFor(() => bottom()?.textContent.includes('7d 72%') && ring()?.hasAttribute('data-ring-dual'), 'dual quota');
    assert.equal(ring().getAttribute('data-ring-dual'), '1');
    assert.deepEqual(ring().querySelectorAll('span').map(s => s.textContent), ['0%']);
    for (const el of [ring(), pop().querySelector('.ag-cs-ctx-quota-top')]) {
      verifySvg(el);
      assert.equal(el.querySelector('.ag-cs-ring-inner').getAttribute('stroke-opacity'), '0');
    }
    for (const el of [bottom(), pop().querySelector('.ag-cs-ctx-quota-pill')]) {
      assert.match(el.textContent, /5h 0% · 7d 72%/);
    }
    const tip = '5小时 · 剩余 0% (2小时0分)\n每周 · 剩余 72% (3天0小时)';
    assert.ok(ring().getAttribute('title').includes(tip));
    row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 2);
    assert.match(row.querySelector('[data-quota-window="5h"]').textContent, /5h: 0.0%.*2小时0分/s);
    assert.match(row.querySelector('[data-quota-window="weekly"]').textContent, /周配额: 72.0%.*3天0小时/s);

    // The effective minimum stays at zero: the other window and countdown still repaint.
    update(h, { ...w, remainingPct: 25, resetTime: { seconds: 1796372800 } });
    await waitFor(() => bottom()?.textContent.includes('7d 25%'), 'weekly-only percentage change');
    assert.equal(ring().querySelector('.ag-cs-ring-outer').getAttribute('stroke'), '#fbb315');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, ringMode: 'quota-used' });
    await waitFor(() => ring()?.querySelector('span')?.textContent === '100%', 'used mode');
    assert.equal(ring().querySelector('span').textContent, '100%');
    assert.equal(ring().querySelector('.ag-cs-ring-inner').getAttribute('stroke-opacity'), '1');
    assert.match(bottom().textContent, /5h 0% · 7d 25%/);

    // Advance past prior snapshot TTL before switching the mock host pool to single-window 5h-only and weekly-only shapes
    env.advanceTimeMs(core.QUOTA_SNAPSHOT_TTL_MS + 1000);
    ts = env.sandbox.Date.now();
    update(h);
    await waitFor(() => bottom()?.textContent.includes('5h 0%') && !ring()?.hasAttribute('data-ring-dual'), '5h only');
    assert.equal(ring().hasAttribute('data-ring-dual'), false);
    row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 1);
    for (const el of [row, bottom()]) {
      assert.match(el.textContent, /5h/);
      assert.doesNotMatch(el.textContent, /7d|周配额/);
    }
    env.advanceTimeMs(core.QUOTA_SNAPSHOT_TTL_MS + 1000);
    ts = env.sandbox.Date.now();
    update(w);
    await waitFor(() => bottom()?.textContent.includes('7d 72%'), 'weekly only');
    assert.match(bottom().textContent, /7d 72%/);
    assert.doesNotMatch(bottom().textContent, /5h/);

    env.setStoreState({});
    await waitFor(() => ring()?.getAttribute('data-ring-mode') === 'context', 'cache removal');
    assert.equal(ring().getAttribute('data-ring-mode'), 'context');
    update(h, w);
    await waitFor(() => bottom()?.textContent.includes('7d 72%'), 'dual quota restored');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, usageStatsEnabled: false });
    await waitFor(() => !ring() && !bottom(), 'HUD off');
    assert.equal(env.card.querySelector('.ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-context-ring'), null);
    env.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await waitFor(() => bottom()?.textContent.includes('7d 72%'), 'restored quota HUD');
    const docEl = env.sandbox.document.documentElement;
    assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), 'claude');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, quotaRingStyle: 'apple' });
    await waitFor(() => ring()?.querySelector('svg')?.getAttribute('viewBox') === '0 0 22 22', 'apple 22px dual ring');
    assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), 'apple');
    assert.equal(ring().querySelector('svg').getAttribute('viewBox'), '0 0 22 22');
    assert.equal(ring().querySelector('.ag-cs-ring-outer').getAttribute('r'), '8.6');
    assert.equal(ring().querySelector('.ag-cs-ring-outer').getAttribute('stroke-width'), '2.2');
    assert.equal(ring().querySelector('.ag-cs-ring-inner').getAttribute('r'), '5.0');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, quotaRingStyle: 'claude' });
    await waitFor(() => ring()?.querySelector('svg')?.getAttribute('viewBox') === '0 0 18 18', 'back to claude 18px dual ring');
    assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), 'claude');
    verifySvg(ring());
    ring().dispatch('click');
    assert.ok(pop());
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(docEl.getAttribute('data-ag-cs-quota-ring-style'), null);
    assert.equal(env.body.querySelectorAll('.ag-cs-hud-quota-pill, .ag-cs-context-ring, .ag-cs-ctx-popover, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar').length, 0);
    assert.equal(env.getStoreSubscribersCount(), 0);
    assert.equal(env.getQuotaRpcCalls(), 0);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('fallback quota tooltip and popover use only the bucket responsible for the effective percentage', async () => {
  const env = createPassiveQuotaSandbox({ initialStoreState: {} });
  const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off', hudBottomBar: true };
  const ring = () => env.footer.querySelector('.ag-cs-context-ring');
  const pop = () => env.body.querySelector('.ag-cs-ctx-popover');
  const afterHours = hours => ({ seconds: env.sandbox.Date.now() / 1000 + hours * 3600 });
  const weekly = bucket('weekly', 100, { disabled: true, resetTime: afterHours(2) });
  const daily = bucket('daily', 100, { resetTime: null });
  const update = (...buckets) => env.setStoreState({ modelQuotaApi: { queries: { all: {
    status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: env.sandbox.Date.now(),
    data: { groups: [{ displayName: 'Gemini', buckets }, { displayName: 'Claude', buckets: [daily] }] },
  } } } });
  try {
    update(weekly, daily);
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    await waitFor(() => ring()?.querySelector('span')?.textContent === '100%', 'fallback HUD');
    ring().dispatch('click');
    assert.match(pop().textContent, /配额剩余 100\.0%/);

    update(weekly, { ...daily, remainingPct: 60, resetTime: afterHours(1) });
    await waitFor(() => ring()?.querySelector('span')?.textContent === '60%', 'unique enabled source');
    // Advance past prior snapshot TTL before switching the mock host pool to an all-disabled bucket schema
    env.advanceTimeMs(core.QUOTA_SNAPSHOT_TTL_MS + 1000);
    update(weekly, { ...daily, disabled: true, remainingPct: 50, resetTime: afterHours(4) });
    await waitFor(() => ring()?.querySelector('span')?.textContent === '50%', 'unique source when all buckets are disabled');
    assert.equal(env.getQuotaRpcCalls(), 0);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

for (const [name, disabled] of [
  ['a disabled userStatus model supplies its own quota', true],
  ['a shared pool without numeric buckets uses the matched model quota', false],
]) {
  test(`fallback keeps the model reset time when ${name}`, async () => {
    const modelLabel = 'Gemini 4 Neon (High)';
    const env = createPassiveQuotaSandbox({ initialStoreState: {}, modelLabel });
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    const pop = () => env.body.querySelector('.ag-cs-ctx-popover');
    const now = env.sandbox.Date.now() / 1000;
    const model = { label: modelLabel, disabled, quotaInfo: { remainingFraction: 0.6, resetTime: { seconds: now + 7920 } } };
    const other = { label: 'Claude Sonnet', quotaInfo: { remainingFraction: 0.8 } };
    const sharedQuota = { groups: [
      { displayName: 'Gemini', buckets: [bucket('weekly', null, { resetTime: { seconds: now + 10800 } })] },
      { displayName: 'Claude', buckets: [bucket('daily', 80)] },
    ] };
    env.setStoreState({
      userStatus: { cascadeModelConfigData: { clientModelConfigs: [model, other] } },
      ...(disabled ? {} : { modelQuotaApi: { queries: { all: {
        status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: env.sandbox.Date.now(), data: sharedQuota,
      } } } }),
    });
    try {
      assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
      await waitFor(() => ring()?.querySelector('span')?.textContent === '60%', 'default ring label');
      ring().dispatch('click');
      assert.match(pop().textContent, /配额剩余 60\.0%/);
      if (disabled) assert.match(pop().textContent, /2小时12分/);
      assert.equal(env.getQuotaRpcCalls(), 0);

      // Round-trip non-defaults back to defaults (omitted in delta)
      const hash = cdp.computeHash(cdp.readRuntimeBundle());
      const nonDefaultRefresh = cdp.buildConfigScriptExpression(
        { ...cfg, quotaRingStyle: 'single', ringOrder: 'studio-left' },
        hash
      );
      assert.equal(vm.runInNewContext(nonDefaultRefresh, env.sandbox)?.status, 'refreshed');
      assert.equal(env.sandbox.document.documentElement.getAttribute('data-ag-cs-quota-ring-style'), 'single');

      const backToDefault = cdp.buildConfigScriptExpression(
        { ...cfg, quotaRingStyle: 'claude', ringOrder: 'native-left' },
        hash
      );
      assert.equal(vm.runInNewContext(backToDefault, env.sandbox)?.status, 'refreshed');
      assert.equal(env.sandbox.document.documentElement.getAttribute('data-ag-cs-quota-ring-style'), 'claude');
      assert.equal(env.sandbox.document.documentElement.getAttribute('data-ag-cs-ring-order'), null);
      assert.equal(env.getQuotaRpcCalls(), 0);
    } finally {
      env.sandbox.__agClaudeStudio?.destroy();
      env.cleanup();
    }
  });
}

test('standalone CDP removal sweeps a body tooltip when the controller is already gone', () => {
  const env = createPassiveQuotaSandbox({ initialStoreState: {} });
  try {
    const tip = env.sandbox.document.createElement('div');
    tip.className = 'ag-cs-quota-floating-tip';
    env.body.appendChild(tip);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(tip.isConnected, false);
  } finally {
    env.cleanup();
  }
});

test('Issue #45: passive View Usage snapshot persists across restart with zero PII, account isolation, unified expiry, and freshness/delta UI', async () => {
  const modelLabel = 'Gemini 4 Hydrogen (Medium)';
  const userA = {
    userId: 'acct-alpha-secret-id',
    email: 'alpha.private@example.com',
    cascadeModelConfigData: { clientModelConfigs: [{ label: modelLabel, quotaInfo: { remainingFraction: 0.62 } }] },
  };
  const userB = {
    userId: 'acct-beta-secret-id',
    email: 'beta.private@example.com',
    cascadeModelConfigData: { clientModelConfigs: [{ label: modelLabel, quotaInfo: { remainingFraction: 0.91 } }] },
  };
  const cfg = { ...cdp.DEFAULT_CONFIG, mascot: 'off', language: 'zh-CN', hudBottomBar: true };
  const sharedStorageMap = {};
  const sharedLocalStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(sharedStorageMap, k) ? sharedStorageMap[k] : null; },
    setItem(k, v) { sharedStorageMap[k] = String(v); },
    removeItem(k) { delete sharedStorageMap[k]; },
  };

  // Session 1: passive native View Usage populates modelQuotaApi for account A, then refreshes with delta
  const env1 = createPassiveQuotaSandbox({
    modelLabel,
    initialStoreState: { userStatus: userA, modelQuotaApi: { queries: {} } },
  });
  env1.sandbox.localStorage = sharedLocalStorage;
  try {
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env1.sandbox).status, 'ok');
    const bot1 = () => env1.card.querySelector('.ag-cs-hud-bottom-bar');
    const ring1 = () => env1.footer.querySelector('.ag-cs-context-ring');
    const pop1 = () => env1.body.querySelector('.ag-cs-ctx-popover');
    await waitFor(() => ring1()?.querySelector('span')?.textContent === '62%', 'cold fallback for user A');
    assert.equal(ring1().hasAttribute('data-ring-dual'), false);
    assert.equal(env1.getQuotaRpcCalls(), 0);

    const t0 = env1.sandbox.Date.now();
    const reset5h = { seconds: Math.floor((t0 + 20 * 60 * 1000) / 1000) };
    const resetWeek = { seconds: Math.floor((t0 + 4 * 86400 * 1000) / 1000) };
    const publish = (ts, p5h, pWeek, user = userA) => env1.setStoreState({
      userStatus: user,
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: ts,
            data: {
              groups: [{
                displayName: 'Gemini',
                buckets: [
                  bucket('5h', p5h, { resetTime: reset5h }),
                  bucket('weekly', pWeek, { resetTime: resetWeek }),
                ],
              }],
            },
          },
        },
      },
    });

    // Passive native read 1 (70% / 80%)
    publish(t0, 70, 80);
    await waitFor(() => ring1()?.hasAttribute('data-ring-dual') && bot1()?.textContent.includes('5h 70% · 7d 80%'), 'passive native dual');

    // Passive native read 2 two minutes later (65% / 80% -> delta -5% on 5h)
    env1.advanceTimeMs(120_000);
    publish(env1.sandbox.Date.now(), 65, 80);
    await waitFor(() => bot1()?.textContent.includes('5h 65% · 7d 80%'), 'updated passive dual');
    ring1().dispatch('click');
    await waitFor(() => Boolean(pop1()?.querySelector('.ag-cs-ctx-quota-delta')), 'delta indicator in popover');
    assert.equal(pop1().querySelector('.ag-cs-ctx-quota-delta').textContent, '-5%');
    assert.match(pop1().querySelector('.ag-cs-ctx-quota-source').textContent, /本地缓存 · 刚刚/);

    // RTK query evicted later: passive snapshot stays intact past 180s cooldown (e.g. 5 minutes)
    env1.setStoreState({ userStatus: userA, modelQuotaApi: { queries: {} } });
    env1.advanceTimeMs(5 * 60 * 1000);
    env1.fireAllIntervals();
    await waitFor(() => env1.sandbox.__agClaudeStudio.getState().quotaSource === 'snapshot', 'retained passive snapshot');
    assert.equal(ring1().getAttribute('data-ring-dual'), '1');
    assert.match(bot1().textContent, /5h 65% · 7d 80%/);
    assert.equal(env1.getQuotaRpcCalls(), 0);

    // Verify localStorage payload has zero plaintext PII
    const persistedJson = sharedStorageMap[core.QUOTA_SNAPSHOT_STORAGE_KEY] || '';
    assert.ok(persistedJson, 'snapshot persisted to localStorage');
    assert.equal(persistedJson.toLowerCase().includes('alpha'), false);
    assert.equal(persistedJson.toLowerCase().includes('example.com'), false);
    assert.equal(persistedJson.includes('acct-alpha-secret-id'), false);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env1.sandbox);
  } finally {
    env1.sandbox.__agClaudeStudio?.destroy();
    env1.cleanup();
  }

  // Session 2 (simulated Antigravity restart, cold modelQuotaApi.queries = {}):
  // Account A restores dual-ring immediately from persisted snapshot with ZERO RPC calls!
  const env2 = createPassiveQuotaSandbox({
    modelLabel,
    initialStoreState: { userStatus: userA, modelQuotaApi: { queries: {} } },
  });
  env2.sandbox.localStorage = sharedLocalStorage;
  env2.advanceTimeMs(7 * 60 * 1000); // 5 minutes after the t0+2m fetch
  try {
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env2.sandbox).status, 'ok');
    const bot2 = () => env2.card.querySelector('.ag-cs-hud-bottom-bar');
    const ring2 = () => env2.footer.querySelector('.ag-cs-context-ring');
    const pop2 = () => env2.body.querySelector('.ag-cs-ctx-popover');
    await waitFor(() => ring2()?.getAttribute('data-ring-dual') === '1' && bot2()?.textContent.includes('5h 65% · 7d 80%'), 'cold restart dual restore');
    assert.equal(env2.sandbox.__agClaudeStudio.getState().quotaSource, 'snapshot');
    assert.equal(env2.getQuotaRpcCalls(), 0, 'restart restore must fire zero RPC calls');

    ring2().dispatch('click');
    await waitFor(() => Boolean(pop2()?.querySelector('.ag-cs-ctx-quota-source')), 'restored source meta');
    assert.match(pop2().querySelector('.ag-cs-ctx-quota-source').textContent, /已缓存 · 5分钟前/);
    assert.equal(pop2().querySelector('.ag-cs-ctx-quota-delta')?.textContent, '-5%');

    // Switching to account B immediately isolates/clears account A's dual snapshot and falls back to B's single ring
    env2.setStoreState({ userStatus: userB, modelQuotaApi: { queries: {} } });
    await waitFor(() => !ring2()?.hasAttribute('data-ring-dual') && ring2()?.querySelector('span')?.textContent === '91%', 'account B isolation');
    assert.equal(env2.sandbox.__agClaudeStudio.getState().quotaSource, 'userStatus');
    assert.equal(env2.getQuotaRpcCalls(), 0);

    // Switching back to account A restores A's still-valid snapshot; passing 5h resetTime prunes only 5h
    // while keeping the still-valid weekly window (80%) as single-ring, then TTL expiry falls back to userStatus (62%).
    env2.setStoreState({ userStatus: userA, modelQuotaApi: { queries: {} } });
    await waitFor(() => ring2()?.getAttribute('data-ring-dual') === '1', 'account A re-restored');
    env2.advanceTimeMs(15 * 60 * 1000); // now past t0 + 20m 5h resetTime, still within 30m TTL
    env2.fireAllIntervals();
    await waitFor(() => !ring2()?.hasAttribute('data-ring-dual') && ring2()?.querySelector('span')?.textContent === '80%', 'single-window expiry keeps valid weekly window');
    assert.equal(env2.sandbox.__agClaudeStudio.getState().quotaSource, 'snapshot');
    env2.advanceTimeMs(15 * 60 * 1000); // now past 30m snapshot TTL
    env2.fireAllIntervals();
    await waitFor(() => ring2()?.querySelector('span')?.textContent === '62%', 'TTL expiry falls back to userStatus');
    assert.equal(env2.sandbox.__agClaudeStudio.getState().quotaSource, 'userStatus');
    assert.equal(env2.getQuotaRpcCalls(), 0);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env2.sandbox);
  } finally {
    env2.sandbox.__agClaudeStudio?.destroy();
    env2.cleanup();
  }
});

test('Issue #45: missing account identifier stays strictly in-memory and never writes to localStorage', async () => {
  const modelLabel = 'Gemini 4 Hydrogen (Medium)';
  const anonUser = {
    cascadeModelConfigData: { clientModelConfigs: [{ label: modelLabel, quotaInfo: { remainingFraction: 0.7 } }] },
  };
  const cfg = { ...cdp.DEFAULT_CONFIG, mascot: 'off', language: 'en' };
  const env = createPassiveQuotaSandbox({
    modelLabel,
    initialStoreState: { userStatus: anonUser, modelQuotaApi: { queries: {} } },
  });
  try {
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    const t0 = env.sandbox.Date.now();
    env.setStoreState({
      userStatus: anonUser,
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: t0,
            data: {
              groups: [{
                displayName: 'Gemini',
                buckets: [
                  bucket('5h', 50, { resetTime: { seconds: Math.floor((t0 + 3600_000) / 1000) } }),
                  bucket('weekly', 80, { resetTime: { seconds: Math.floor((t0 + 86400_000) / 1000) } }),
                ],
              }],
            },
          },
        },
      },
    });
    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'in-memory dual active');
    assert.equal(env.sandbox.localStorage.getItem(core.QUOTA_SNAPSHOT_STORAGE_KEY), null, 'anonymous session must never persist to localStorage');
    // Still survives RTK eviction in-memory within the same session
    env.setStoreState({ userStatus: anonUser, modelQuotaApi: { queries: {} } });
    await waitFor(() => env.sandbox.__agClaudeStudio.getState().quotaSource === 'snapshot', 'in-memory retention');
    assert.equal(ring().getAttribute('data-ring-dual'), '1');
    assert.equal(env.sandbox.localStorage.getItem(core.QUOTA_SNAPSHOT_STORAGE_KEY), null);
    assert.equal(env.getQuotaRpcCalls(), 0);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});
