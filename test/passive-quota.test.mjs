import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp');
const i18nLocales = require('../src/i18n-locales');

test('passive quota reads live v2.37.0 modelQuotaApi.queries and userStatus with zero automatic 25s polling', async () => {
  const futureSec = BigInt(1_796_205_377);
  const env = createPassiveQuotaSandbox({
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.8808, resetTime: { seconds: futureSec, nanos: 0 } },
            },
          ],
        },
      },
      credits: { useAICredits: false, availableCredits: 0, minimumCreditAmountForUsage: 50 },
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    // 1. Cold modelQuotaApi.queries ({}) passively reads userStatus.clientModelConfigs (88%) with ZERO RPC calls
    assert.equal(env.getQuotaRpcCalls(), 0, 'Initial mount must not call retrieveUserQuotaSummary');
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    const botBar = env.card.querySelector('.ag-cs-hud-bottom-bar');
    assert.equal(ringBtn?.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '88%');
    assert.ok(botBar?.innerHTML.includes('88%'), `Expected bottom HUD bar to show 88%, got ${botBar?.innerHTML}`);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus');

    // 2. Zero 25s automatic polling: advance clock well past 25s / 120s / 300s, fire pollTimer, open popover & periodic selector
    for (const stepMs of [30_000, 90_000, 200_000]) {
      env.advanceTimeMs(stepMs);
      env.fireAllIntervals();
      await new Promise((r) => setTimeout(r, 30));
    }
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected context popover to open');
    assert.equal(pop.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'quotas');
    assert.ok(pop.innerHTML.includes('本地缓存'), 'Expected Local cache indicator in quotas tab');

    env.sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'quota-used',
      hudBottomBar: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ringBtn?.querySelector('span')?.textContent, '12%');
    assert.equal(env.getQuotaRpcCalls(), 0, 'Advancing time >300s, polling ticks, config refresh, and opening quotas tab must make 0 RPC calls');

    // 3. When host natively populates store.modelQuotaApi.queries (`all` key), UI passively updates with 0 RPC calls
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:05:00Z' },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            startedTimeStamp: 1_796_200_320_000,
            fulfilledTimeStamp: 1_796_200_320_250,
            data: {
              groups: [
                {
                  displayName: 'Gemini',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      disabled: false,
                      remaining: { case: 'remainingFraction', value: 0.64 },
                      resetTime: { seconds: futureSec, nanos: 0 },
                    },
                  ],
                },
              ],
              isInitialized: true,
            },
          },
        },
      },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.8808, resetTime: { seconds: futureSec, nanos: 0 } },
            },
          ],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 220));

    assert.equal(env.getQuotaRpcCalls(), 0, 'Host store modelQuotaApi update must be read passively with 0 RPC calls');
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'modelQuotaApi');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '36%', 'quota-used ring should reflect 100 - 64 = 36%');
    assert.ok(botBar?.innerHTML.includes('64%'), `Expected bottom HUD bar to update to 64%, got ${botBar?.innerHTML}`);
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop?.innerHTML.includes('64.0%'), 'Open quotas popover should reactively show updated host 64.0%');

    // Clean teardown removes intervals, store subscription, and popover
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(env.getIntervals().size, 0, 'All intervals must be cleared on remove');
    assert.equal(env.getStoreSubscribersCount(), 0, 'Redux store subscription must be unsubscribed on remove');
    assert.equal(env.body.querySelector('.ag-cs-ctx-popover'), null, 'Popover must be removed on teardown');
  } finally {
    env.cleanup();
  }
});

const model = pct => ({
  label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high',
  quotaInfo: { remainingFraction: pct / 100 },
});
const pool = (five, week) => ({ groups: [{ displayName: 'Gemini', buckets: [
  ...(five == null ? [] : [{ window: '5h', remainingPct: five }]),
  ...(week == null ? [] : [{ window: 'weekly', remainingPct: week }]),
] }] });
const api = (data, time, extra = {}) => ({ queries: { all: {
  status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: time, data, ...extra,
} } });
async function waitUntil(predicate, description) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.fail(description);
}

test('both refresh buttons share one native activation, a verified cache result and a 180s cooldown', async t => {
  const initial = {
    userStatus: { cascadeModelConfigData: { clientModelConfigs: [model(82)] } },
    modelQuotaApi: { queries: {} },
  };
  const env = createPassiveQuotaSandbox({ initialStoreState: initial });
  t.after(() => { env.sandbox.__agClaudeStudio?.destroy(); env.cleanup(); });
  const native = env.sandbox.document.createElement('button');
  native.setAttribute('data-testid', 'context-usage-indicator');
  native.setAttribute('aria-expanded', 'false');
  env.footer.appendChild(native);
  let opens = 0, closes = 0;
  native.click = () => {
    const opening = native.getAttribute('aria-expanded') === 'false';
    native.setAttribute('aria-expanded', String(opening));
    if (opening) opens++; else closes++;
  };

  const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off',
    usageStatsEnabled: true, inlineStats: true, ringMode: 'quota', hudBottomBar: true };
  assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
  const ring = () => env.footer.querySelector('.ag-cs-context-ring');
  await waitUntil(() => ring()?.textContent.includes('82%'), 'initial passive userStatus');
  assert.equal(opens, 0);
  ring().dispatch('click');
  const pop = env.body.querySelector('.ag-cs-ctx-popover');
  const button = act => pop.querySelector('button[data-ctx-act="' + act + '"]');
  assert.equal(opens, 0, 'opening the Studio inspector must not open the host panel');
  button('refresh-quota').dispatch('click');
  button('refresh-quota').dispatch('click');
  button('refresh').dispatch('click');
  assert.equal(opens, 1);
  await waitUntil(() => closes === 1, 'close the native panel without waiting for the network');
  const result = data => env.setStoreState({ ...initial, modelQuotaApi: api(data, env.sandbox.Date.now()) });
  result(pool(55, 73));
  await waitUntil(() => ring()?.hasAttribute('data-ring-dual') && pop.textContent.includes('73.0%'), 'native dual windows');
  assert.equal(env.sandbox.__agClaudeStudio.getState().quotaSource, 'modelQuotaApi');
  assert.equal(native.children.length, 0);
  env.setStoreState({ ...initial, userStatus: { cascadeModelConfigData: { clientModelConfigs: [model(71)] } } });
  await waitUntil(() => env.sandbox.__agClaudeStudio.getState().quotaSource === 'manual', 'snapshot after eviction');
  assert.equal(ring().hasAttribute('data-ring-dual'), true);
  assert.match(pop.textContent, /55\.0%/);
  env.advanceTimeMs(10_000);
  button('refresh-quota').dispatch('click');
  await waitUntil(() => pop.querySelector('.ag-cs-ctx-quota-hint')?.textContent.includes('2分50秒'), 'gentle cooldown');
  env.advanceTimeMs(169_000);
  button('refresh').dispatch('click');
  await waitUntil(() => button('refresh')?.getAttribute('data-action-state') === 'cooldown', 'top bar cooldown');
  assert.equal(opens, 1);
  env.advanceTimeMs(2_000);
  button('refresh').dispatch('click');
  assert.equal(opens, 2);
  result(pool(49, 68));
  await waitUntil(() => ring()?.textContent.includes('49%'), 'second native result');
  assert.equal(closes, 2);
  assert.equal(env.getQuotaRpcCalls(), 0, 'Studio must never call the internal service');
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
  assert.equal(env.getStoreSubscribersCount(), 0);
});

test('refresh in an active composer without its indicator shows local guidance and ignores other composers', async t => {
  const env = createPassiveQuotaSandbox({ initialStoreState: {
    cascadeTrajectorySummaries: {
      '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
    },
    userStatus: { cascadeModelConfigData: { clientModelConfigs: [model(82)] } },
  } });
  t.after(() => { env.sandbox.__agClaudeStudio?.destroy(); env.cleanup(); });
  const other = env.sandbox.document.createElement('button');
  other.setAttribute('data-testid', 'context-usage-indicator');
  other.setAttribute('aria-expanded', 'false');
  let unrelatedClicks = 0;
  other.click = () => { unrelatedClicks++; };
  env.body.appendChild(other); // outside the card owning the Studio inspector
  const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off', usageStatsEnabled: true, inlineStats: true };
  vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox);
  const ring = () => env.footer.querySelector('.ag-cs-context-ring');
  await waitUntil(() => ring()?.textContent.includes('82%'), 'mounted');
  ring().dispatch('click');
  const pop = env.body.querySelector('.ag-cs-ctx-popover');
  await waitUntil(() => pop._agCsRenderedData?.turns > 0, 'active conversation has a turn');
  pop.querySelector('[data-ctx-tab="breakdown"]').dispatch('click');
  pop.querySelector('[data-ctx-act="refresh"]').dispatch('click');
  const hint = () => pop.querySelector('.ag-cs-ctx-quota-hint');
  await waitUntil(() => hint()?.textContent === i18nLocales.getUiStrings('zh-CN').quotaRefreshEnableIndicator, 'calm settings hint on the current tab');
  assert.equal(hint().getAttribute('role'), 'status');
  assert.equal(unrelatedClicks + env.getQuotaRpcCalls(), 0);
  assert.equal(env.sandbox.__agClaudeStudio.getState().quotaManualCooldownMs, 0);
});

test('all 5 locales provide passive quota empty, source, and cooldown messages', () => {
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.ok(ui.quotaPassiveEmpty, `${lang} missing quotaPassiveEmpty`);
    assert.ok(ui.quotaManualRefreshBtn, `${lang} missing quotaManualRefreshBtn`);
    assert.ok(ui.quotaManualRefreshTitle, `${lang} missing quotaManualRefreshTitle`);
    assert.ok(ui.quotaSourceHost, `${lang} missing quotaSourceHost`);
    assert.ok(ui.quotaSourceManual, `${lang} missing quotaSourceManual`);
    assert.ok(ui.quotaSourceSnapshot, `${lang} missing quotaSourceSnapshot`);
    assert.ok(ui.quotaRefreshingLabel, `${lang} missing quotaRefreshingLabel`);
    for (const key of ['quotaRefreshUnavailable', 'quotaRefreshAfterTurn', 'quotaRefreshEnableIndicator', 'quotaRefreshPanelOpen']) {
      assert.ok(ui[key], `${lang} missing ${key}`);
    }
    assert.equal(typeof ui.quotaCooldownMsg, 'function', `${lang} missing quotaCooldownMsg`);
    assert.equal(typeof ui.quotaCooldownShort, 'function', `${lang} missing quotaCooldownShort`);
    assert.ok(ui.quotaFallbackWindowLabel, `${lang} missing quotaFallbackWindowLabel`);
    assert.equal(typeof ui.quotaPoolModelsCount, 'function', `${lang} missing quotaPoolModelsCount`);
    assert.ok(ui.quotaCooldownMsg('2m').includes('2m'));
    assert.ok(ui.quotaCooldownShort('2m').includes('2m'));
    assert.ok(ui.quotaPoolModelsCount(6).includes('6'));
  }
});

test('style.css keeps turns/sub/tool/quota lists in vertical column rule detached from .ag-cs-ctx-sec-head', () => {
  const css = cdp.readCss();
  // 1. .ag-cs-ctx-turns-list, .ag-cs-ctx-sub-list, .ag-cs-ctx-tool-list, .ag-cs-ctx-quota-list share flex-direction: column
  const listRule = css.match(
    /\.ag-cs-ctx-turns-list,\s*\.ag-cs-ctx-sub-list,\s*\.ag-cs-ctx-tool-list,\s*\.ag-cs-ctx-quota-list\s*\{([^}]+)\}/,
  );
  assert.ok(listRule, 'Expected combined vertical list rule for turns/sub/tool/quota lists');
  assert.match(listRule[1], /flex-direction:\s*column/);

  // 2. None of the 3 list selectors may be attached to .ag-cs-ctx-sec-head
  const secHeadMatch = css.match(/([^{}]*\.ag-cs-ctx-sec-head[^{}]*)\{([^}]+)\}/);
  assert.ok(secHeadMatch, 'Expected standalone .ag-cs-ctx-sec-head rule');
  const secHeadSelector = secHeadMatch[1];
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-turns-list/);
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-sub-list/);
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-tool-list/);
  assert.match(secHeadMatch[2], /justify-content:\s*space-between/);
});

test('cold userStatus groups shared-pool models without a Weekly mislabel', async () => {
  const futureSec = BigInt(1_796_212_000);
  const initialConfigs = [
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Gemini 4 Hydrogen (High)', modelId: 'gemini-4-hydrogen-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Neon)', modelId: 'orchestrator-neon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Carbon)', modelId: 'orchestrator-carbon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Argon)', modelId: 'orchestrator-argon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
  ];

  const env = createPassiveQuotaSandbox({
    modelLabel: 'Orchestrator Gemini 4 Neon',
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        cascadeModelConfigData: { clientModelConfigs: initialConfigs },
      },
    },

  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(env.getQuotaRpcCalls(), 0, 'Initial mount must make 0 quota RPC calls');
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '96%');

    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected quotas popover to open');
    assert.equal(env.getQuotaRpcCalls(), 0, 'Opening quotas tab must make 0 quota RPC calls');

    const initialRows = pop.innerHTML.match(/class="ag-cs-ctx-quota-row\b/g) || [];
    assert.equal(initialRows.length, 2, '6 Gemini/Orchestrator models sharing pool + Claude must render as 2 rows');
    assert.ok(pop.innerHTML.includes('Gemini'), 'Expected merged Gemini pool card');
    assert.ok(pop.innerHTML.includes('Claude Opus 5.5'), 'Expected separate Claude Opus 5.5 card');
    assert.ok(pop.innerHTML.includes('6 个模型共享'), 'Expected shared model count badge');
    assert.ok(pop.innerHTML.includes('当前配额: 95.6%'), 'Expected neutral fallback window label on Gemini pool');
    assert.ok(pop.innerHTML.includes('本地缓存'), 'Expected Local cache indicator');
    assert.ok(!pop.innerHTML.includes('周配额'), 'Unknown-window userStatus fallback must NOT mislabel 周配额');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
  } finally {
    env.cleanup();
  }
});

// Small deterministic host: native clicks toggle only their own panel; tests
// choose when RTK publishes. The fake deadline avoids sleeping for network time.
function quotaHarness(t) {
  const usageCore = require('../src/usage-core');
  const factory = require('../src/runtime/composer-hud');
  const subscribers = new Set(), timers = new Map(), listeners = new Set();
  const storageMap = new Map();
  let storageSetCount = 0;
  const quotaStorage = {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { storageSetCount += 1; storageMap.set(k, String(v)); },
    removeItem: k => { storageMap.delete(k); },
  };
  let now = 1900000000000;
  t.mock.method(Date, 'now', () => now);
  const user = { userId: 'A', cascadeModelConfigData: { clientModelConfigs: [model(82)] } };
  let state = { userStatus: { userStatus: user }, modelQuotaApi: { queries: {} } };
  let activeStore = { getState: () => state, subscribe: cb => { subscribers.add(cb); return () => subscribers.delete(cb); } };
  const runtime = { usageCore, quotaStorage, getLang: () => 'en', ensureHooks: () => ({ store: activeStore }),
    setTimeout: (cb, ms) => { const id = Symbol(); timers.set(id, { cb, ms }); return id; },
    clearTimeout: id => timers.delete(id) };
  const hud = factory(runtime);
  const attrs = new Map([['aria-expanded', 'false']]);
  let clicks = 0;
  const trigger = {
    isConnected: true, getAttribute: k => attrs.get(k) ?? null, querySelector: () => null,
    addEventListener: (name, fn) => listeners.add(fn), removeEventListener: (name, fn) => listeners.delete(fn),
    click: () => { clicks++; attrs.set('aria-expanded', String(attrs.get('aria-expanded') !== 'true')); },
  };
  const card = { querySelector: () => trigger };
  const set = (modelQuotaApi, userStatus = user) => {
    state = { modelQuotaApi, userStatus: userStatus ? { userStatus } : null };
    for (const cb of [...subscribers]) cb();
    hud.syncPassiveQuotaCache();
  };
  const swapStore = (nextState) => {
    state = nextState;
    activeStore = { getState: () => state, subscribe: cb => { subscribers.add(cb); return () => subscribers.delete(cb); } };
    hud.syncPassiveQuotaCache();
  };
  return {
    get now() { return now; }, advance: ms => { now += ms; },
    get clicks() { return clicks; }, card, trigger, attrs, user, hud, runtime, set, swapStore,
    subscribers, timers, listeners, storageMap, quotaStorage,
    get storageSetCount() { return storageSetCount; },
    resetStorageSetCount: () => { storageSetCount = 0; },
    fire: ms => { for (const { cb, ms: delay } of [...timers.values()]) if (ms === delay) cb(); },
    refresh: () => hud.refreshQuotaManually(card, { turns: 1 }, 'active'),
  };
}

test('fresh same-pool dual data survives ref churn, eviction, and stale RTK updates; fresher partial passive reads merge by window without inheriting manual origin', async t => {
  const h = quotaHarness(t);
  const start = h.refresh();
  const first = pool(0, 75);
  h.set(api(first, h.now));
  assert.equal((await start).status, 'refreshed');
  const check = (source, five, week) => {
    assert.equal(h.hud.quotaCacheSource, source);
    const { b5h, bWeek } = h.hud.cachedQuotaData.groups[0];
    assert.equal(b5h.remainingPct, five);
    assert.equal(bWeek.remainingPct, week);
  };
  check('modelQuotaApi', 0, 75);
  const churn = { ...h.user, cascadeModelConfigData: { clientModelConfigs: [model(71)] } };
  h.set({ queries: {} }, churn);
  check('manual', 0, 75);
  const old = h.now;
  h.advance(10_000);
  // Stale, pending, failed, uninitialized, empty, or rejected RTK updates cannot corrupt the valid manual snapshot.
  for (const bad of [
    api(pool(3, 4), old - 1000), api(pool(4, 5), old + 1, { status: 'pending' }),
    api({ response: { ...pool(1, 1), readFailed: true } }, h.now),
    api({ ...pool(1, 1), isInitialized: false }, h.now),
    api({ groups: [] }, h.now), api(pool(2, 3), h.now, { status: 'rejected' }),
  ]) {
    h.set(bad, churn);
    check('manual', 0, 75);
  }
  // Fresher partial passive update merges fresher 5h (15%) with unexpired weekly (75%) and stays origin='native'.
  h.set(api(pool(15), h.now), churn);
  check('modelQuotaApi', 15, 75);
  assert.equal(h.hud.activeQuotaSnapshot?.origin, 'native');
  assert.equal(h.hud.manualQuotaSnapshot, null, 'passive update must not inherit manual origin');
  h.set({ queries: {} }, churn);
  check('snapshot', 15, 75);

  // Fresher full passive update supersedes both windows and stays 'snapshot' after eviction.
  h.advance(5_000);
  h.set(api(pool(31, 64), h.now), churn);
  check('modelQuotaApi', 31, 64);
  h.set({ queries: {} }, churn);
  check('snapshot', 31, 64);
  // Refresh cooldown (180s) is decoupled from snapshot validity TTL (30m): snapshot stays valid past 180s.
  h.advance(180_000);
  h.hud.syncPassiveQuotaCache();
  check('snapshot', 31, 64);
  assert.equal(h.hud.getQuotaManualCooldown().inCooldown, false);
  // Once snapshot TTL (30m) elapses, snapshot expires cleanly back to userStatus.
  h.advance(30 * 60 * 1000 - 180_000);
  h.hud.syncPassiveQuotaCache();
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  assert.equal(h.hud.cachedQuotaData.groups[0].effectiveRemainingPct, 71);
});

test('a bucket reset prunes only the expired window and falls back to userStatus once all windows expire', async t => {
  const h = quotaHarness(t);
  const data = pool(21, 42);
  data.groups[0].buckets[0].resetTime = { seconds: (h.now + 30_000) / 1000 };
  data.groups[0].buckets[1].resetTime = { seconds: (h.now + 90_000) / 1000 };
  const done = h.refresh();
  h.set(api(data, h.now));
  assert.equal((await done).ok, true);
  h.set({ queries: {} });
  assert.equal(h.hud.quotaCacheSource, 'manual');
  // At +30s: 5h expires and is pruned, while unexpired weekly (42%) stays usable as single-window
  h.advance(30_000);
  h.hud.syncPassiveQuotaCache();
  assert.equal(h.hud.quotaCacheSource, 'manual');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h, null);
  assert.equal(h.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 42);
  // At +90s: weekly also expires -> entire snapshot expires cleanly back to userStatus
  h.advance(60_000);
  h.hud.syncPassiveQuotaCache();
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
});

test('an account change invalidates even a fresh dual snapshot', async t => {
  const h = quotaHarness(t);
  const done = h.refresh();
  h.set(api(pool(21, 41), h.now));
  assert.equal((await done).ok, true);
  h.set({ queries: {} }, { ...h.user, userId: 'B' });
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.manualQuotaSnapshot, null);
});

test('missing, open, and ambiguous controls do not consume cooldown or toggle any other panel', async t => {
  const h = quotaHarness(t);
  const absent = { querySelector: () => null };
  for (const [turns, cid, status] of [[0, '', 'after-turn'], [0, 'new', 'after-turn'], [2, 'active', 'enable-indicator']]) {
    assert.equal((await h.hud.refreshQuotaManually(absent, { turns }, cid)).status, status);
  }
  h.attrs.set('aria-expanded', 'true');
  assert.equal((await h.refresh()).status, 'panel-open');
  h.attrs.delete('aria-expanded');
  assert.equal((await h.refresh()).status, 'unavailable');
  h.attrs.set('data-state', 'open');
  assert.equal((await h.refresh()).status, 'panel-open');
  assert.equal(h.subscribers.size + h.timers.size + h.clicks, 0);
  assert.equal(h.hud.getQuotaManualCooldown().inCooldown, false);
});

test('stale cache, pending/rejected/failed and unrelated updates cannot report refresh success; bounded teardown', async t => {
  const h = quotaHarness(t);
  const raw = pool(55, 82);
  const stale = api(raw, h.now - 30_000);
  h.set(stale);
  const attempt = h.refresh();
  assert.equal(h.clicks, 1);
  assert.equal(h.subscribers.size, 1);
  h.set(stale);
  h.set(api(raw, undefined, { status: 'pending', startedTimeStamp: h.now }));
  h.set(api(raw, h.now, { endpointName: 'someOtherQuery' }));
  h.set(api({ response: { ...pool(1, 1), readFailed: true } }, h.now));
  h.set(api(raw, h.now, { status: 'rejected' }));
  h.set(api({ groups: [] }, h.now));
  h.fire(4000);
  assert.equal((await attempt).status, 'unavailable');
  assert.equal(h.clicks, 2);
  assert.equal(h.hud.manualQuotaSnapshot, null);
  // Passive reading from `stale` (30s old, within unified 30m TTL) is preserved as a unified snapshot
  // without ever falsely reporting manual refresh success.
  assert.equal(h.hud.quotaCacheSource, 'snapshot');
  assert.equal(h.hud.activeQuotaSnapshot?.origin, 'native');
  assert.equal(h.subscribers.size + h.timers.size + h.listeners.size, 0);
  h.advance(181_000);
  const active = h.refresh();
  h.runtime.destroyed = true;
  h.hud.cancelNativeQuotaRefresh();
  assert.equal((await active).status, 'aborted');
  assert.equal(h.clicks, 4);
  h.set(api(pool(99, 99), h.now));
  assert.equal(h.hud.manualQuotaSnapshot, null, 'late result cannot rebuild a manual snapshot');
  assert.equal(h.subscribers.size + h.timers.size + h.listeners.size, 0);
});

test('never reopens a dismissed panel, closes a user-reopened panel or locks up after a click error', async t => {
  const h = quotaHarness(t);
  const attempt = h.refresh();
  h.attrs.set('aria-expanded', 'false'); // dismissed by the host
  h.fire(48);
  assert.equal(h.clicks, 1);
  for (const fn of h.listeners) fn({ isTrusted: true }); // human reopens
  h.attrs.set('aria-expanded', 'true');
  h.set(api(pool(44, 72), h.now));
  assert.equal((await attempt).status, 'refreshed');
  assert.equal(h.clicks, 1);
  assert.equal(h.attrs.get('aria-expanded'), 'true');
  h.advance(181_000);
  h.attrs.set('aria-expanded', 'false');
  h.trigger.click = () => { throw new Error('native control unmounted'); };
  assert.equal((await h.refresh()).status, 'unavailable');
  assert.equal(h.hud.quotaFetchPromise, null);
  assert.equal(h.subscribers.size + h.timers.size + h.listeners.size, 0);
});

test('style.css defines .ag-cs-ctx-quota-members badge styling with nowrap and help cursor', () => {
  const css = cdp.readCss();
  const membersRule = css.match(/\.ag-cs-ctx-quota-members\s*\{([^}]+)\}/);
  assert.ok(membersRule, 'Expected .ag-cs-ctx-quota-members rule in src/style.css');
  assert.match(membersRule[1], /margin-left:\s*auto/);
  assert.match(membersRule[1], /white-space:\s*nowrap/);
  assert.match(membersRule[1], /cursor:\s*help/);
});

test('Issue #45 regression: A->B switch quarantines preserved host queries and aborts A in-flight manual refresh', async t => {
  const usageCore = require('../src/usage-core');
  const h = quotaHarness(t);
  const userB = { userId: 'B', cascadeModelConfigData: { clientModelConfigs: [model(91)] } };
  const keyA = usageCore.resolveQuotaAccountKey(h.user);
  const keyB = usageCore.resolveQuotaAccountKey(userB);

  // 1. Account A ingests dual quota from host modelQuotaApi
  const queriesA = api(pool(20, 80), h.now, { requestId: 'req-a-1' });
  h.set(queriesA, h.user);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);
  const stored1 = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.ok(stored1.accounts[keyA]);
  assert.equal(stored1.accounts[keyB], undefined);

  // 2. Account switches A -> B while Redux STILL preserves A's fulfilled queriesA!
  //    B must NOT ingest or persist A's data; falls back cleanly to B's userStatus (91%).
  h.set(queriesA, userB);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  assert.equal(h.hud.cachedQuotaData.groups[0].effectiveRemainingPct, 91);
  const stored2 = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.equal(stored2.accounts[keyB], undefined, 'A query must never be persisted under account B');

  // Repeated sync while queriesA stays in Redux must keep quarantining queriesA
  h.hud.syncPassiveQuotaCache();
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);

  // 3. Switch back to A -> A restores its persisted snapshot, then starts an in-flight manual refresh.
  //    While A's refresh is in flight, account switches to B and A's response completes!
  h.set({ queries: {} }, h.user);
  assert.equal(h.hud.quotaCacheSource, 'snapshot');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);
  const tStartA = h.now;
  const inFlightA = h.refresh();
  h.advance(100);
  // B logs in and A's in-flight request completes in the same update -> must abort & quarantine!
  h.set(api(pool(11, 22), h.now, { requestId: 'req-a-2', startedTimeStamp: tStartA }), userB);
  assert.equal((await inFlightA).status, 'aborted');
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  const stored3 = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.equal(stored3.accounts[keyB], undefined, 'A in-flight refresh result must never be attributed to B');

  // 4. Even if A starts a second refresh, B logs in first (empty queries), and A's late response arrives later
  //    with startedTimeStamp < switch time, B must still reject it.
  h.advance(181_000);
  h.set({ queries: {} }, h.user);
  const tStartA2 = h.now;
  const inFlightA2 = h.refresh();
  h.advance(50);
  h.set({ queries: {} }, userB);
  assert.equal((await inFlightA2).status, 'aborted');
  h.advance(50);
  h.set(api(pool(13, 26), h.now, { requestId: 'req-a-3', startedTimeStamp: tStartA2 }), userB);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);

  // 5. Once a genuinely NEW query arrives for B (started after switch, new data + requestId), quarantine lifts!
  h.advance(100);
  h.set(api(pool(65, 95), h.now, { requestId: 'req-b-1', startedTimeStamp: h.now - 10 }), userB);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 65);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, undefined, 'B must not compute delta against A');
  const stored4 = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.ok(stored4.accounts[keyB]);
});

test('Issue #45 regression: anon<->logged-in transitions and anon session switches isolate snapshots and suppress cross-session deltaPct', t => {
  const usageCore = require('../src/usage-core');
  const h = quotaHarness(t);
  const anon1 = { userTier: { name: 'Free' }, cascadeModelConfigData: { clientModelConfigs: [model(60)] } };
  const anon2 = { userTier: { name: 'Pro' }, cascadeModelConfigData: { clientModelConfigs: [model(85)] } };
  const userB = { userId: 'B', cascadeModelConfigData: { clientModelConfigs: [model(90)] } };

  // 1. Start in anon1 and ingest dual quota -> strictly in-memory, zero localStorage writes
  const qAnon1 = api(pool(40, 70), h.now, { requestId: 'anon-1' });
  h.set(qAnon1, anon1);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 40);
  assert.equal(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY), null);

  // 2. Anon1 -> anon2 on the same store (tier/profile change) with preserved queries:
  //    drops anon1 snapshot, quarantines qAnon1, and new anon2 reading omits cross-session deltaPct.
  h.set(qAnon1, anon2);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  h.advance(1000);
  h.set(api(pool(50, 80), h.now, { requestId: 'anon-2', startedTimeStamp: h.now }), anon2);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 50);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, undefined, 'must not compute delta across anon sessions');

  // 3. Anon2 logout (userStatus: null) -> login (new anon without tier) drops snapshot & suppresses deltaPct
  h.set({ queries: {} }, null);
  assert.equal(h.hud.activeQuotaSnapshot, null);
  const anonPlain = { cascadeModelConfigData: { clientModelConfigs: [model(77)] } };
  h.set({ queries: {} }, anonPlain);
  h.advance(1000);
  const qAnonPlain = api(pool(45, 75), h.now, { requestId: 'anon-3', startedTimeStamp: h.now });
  h.set(qAnonPlain, anonPlain);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 45);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, undefined);

  // 4. Anon -> logged-in userB with preserved qAnonPlain: quarantines anon query, never persists it under B
  h.set(qAnonPlain, userB);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  assert.equal(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY), null);

  // 5. Logged-in userB ingests own quota -> switches to anon with preserved queriesB -> quarantines B's query
  h.advance(1000);
  const qUserB = api(pool(55, 88), h.now, { requestId: 'b-1', startedTimeStamp: h.now });
  h.set(qUserB, userB);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  h.set(qUserB, anon1);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);

  // 6. Store swap while anonymous drops prior in-memory snapshot and suppresses cross-store deltaPct
  h.advance(1000);
  h.set(api(pool(33, 66), h.now, { requestId: 'anon-store-1', startedTimeStamp: h.now }), anon1);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 33);
  h.swapStore({ userStatus: { userStatus: anon1 }, modelQuotaApi: { queries: {} } });
  assert.equal(h.hud.activeQuotaSnapshot, null);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
});

test('Issue #45 regression: repeated passive sync after partial pruning performs only 1 localStorage.setItem', t => {
  const h = quotaHarness(t);
  const expired5h = Math.floor((h.now - 10_000) / 1000);
  const futureWeek = Math.floor((h.now + 86400_000) / 1000);
  const partialRaw = {
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { window: '5h', remainingPct: 10, resetTime: { seconds: expired5h } },
        { window: 'weekly', remainingPct: 78, resetTime: { seconds: futureWeek } },
      ],
    }],
  };
  h.resetStorageSetCount();
  h.set(api(partialRaw, h.now, { requestId: 'partial-1' }), h.user);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h, null);
  assert.equal(h.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 78);
  assert.equal(h.storageSetCount, 1, 'initial ingest of partially-pruned host query writes localStorage once');

  // Repeated passive syncs with the same partially-pruned host query must NOT re-write localStorage
  for (let i = 0; i < 6; i += 1) {
    h.advance(5_000);
    h.hud.syncPassiveQuotaCache();
  }
  assert.equal(h.storageSetCount, 1, 'repeated passive syncs after partial pruning must perform strictly 1 setItem');
});

test('Issue #45 regression: post-switch late response missing startedTimeStamp is quarantined until proven for current account', async t => {
  const usageCore = require('../src/usage-core');
  const h = quotaHarness(t);
  const userB = { userId: 'B', cascadeModelConfigData: { clientModelConfigs: [model(91)] } };
  const keyB = usageCore.resolveQuotaAccountKey(userB);

  // Account A starts manual refresh while queries are empty, then switches to B before any query entry appears.
  const inFlightA = h.refresh();
  h.advance(50);
  h.set({ queries: {} }, userB);
  assert.equal((await inFlightA).status, 'aborted');

  // Late response for A arrives WITHOUT startedTimeStamp -> MUST NOT display or persist for B!
  h.advance(50);
  h.set(api(pool(12, 34), h.now, { requestId: 'late-A' }), userB);
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  assert.equal(h.hud.cachedQuotaData.groups[0].effectiveRemainingPct, 91);
  assert.equal(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY), null);

  // Provenance proof (b): a query observed as status='pending' under B after switch is accepted when it fulfills
  // even if startedTimeStamp is omitted.
  h.advance(50);
  h.set(api(undefined, undefined, { status: 'pending', requestId: 'req-B-pending' }), userB);
  h.advance(50);
  h.set(api(pool(61, 89), h.now, { requestId: 'req-B-pending' }), userB);
  assert.equal(h.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 61);
  const stored = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.ok(stored.accounts[keyB]);

  // Even when B has an active refreshQuotaManually() in flight, an unproven late response from A
  // (missing startedTimeStamp and never observed pending under B) MUST NOT complete B's refresh or persist!
  const userC = { userId: 'C', cascadeModelConfigData: { clientModelConfigs: [model(77)] } };
  const keyC = usageCore.resolveQuotaAccountKey(userC);
  h.advance(181_000);
  h.set({ queries: {} }, userC);
  let resolvedC = false;
  const refreshC = h.refresh().then((r) => { resolvedC = true; return r; });
  h.advance(50);
  // C's real request is pending; A/B's late response without startedTimeStamp arrives first
  h.set({
    queries: {
      'getModelQuota({})': { status: 'pending', endpointName: 'getModelQuota', requestId: 'req-C-real' },
      all: { status: 'fulfilled', endpointName: 'getModelQuota', requestId: 'late-unproven', fulfilledTimeStamp: h.now, data: pool(11, 22) },
    },
  }, userC);
  await Promise.resolve();
  assert.equal(resolvedC, false, 'unproven late response must NOT complete C manual refresh');
  assert.equal(h.hud.quotaCacheSource, 'userStatus');
  assert.equal(h.hud.activeQuotaSnapshot, null);
  const storedBeforeC = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.equal(storedBeforeC.accounts[keyC], undefined, 'unproven late response must NOT persist under C');

  // Once C's own proven pending request fulfills, C's refresh completes cleanly
  h.advance(50);
  h.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', requestId: 'req-C-real', fulfilledTimeStamp: h.now, data: pool(68, 92) },
      all: { status: 'fulfilled', endpointName: 'getModelQuota', requestId: 'late-unproven', fulfilledTimeStamp: h.now - 50, data: pool(11, 22) },
    },
  }, userC);
  const resC = await refreshC;
  assert.equal(resC.status, 'refreshed');
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 68);
  assert.equal(h.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 92);
  const storedAfterC = JSON.parse(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.ok(storedAfterC.accounts[keyC]);
});

test('Issue #45 regression: restart preserves merged weekly window when host holds same-T1 partial 5h query, and all-expired incoming prunes snapshot without resurrection', t => {
  const usageCore = require('../src/usage-core');
  const factory = require('../src/runtime/composer-hud');
  const h = quotaHarness(t);
  const future5h = { seconds: Math.floor((h.now + 3600_000) / 1000) };
  const futureWeek = { seconds: Math.floor((h.now + 3 * 86400_000) / 1000) };

  // T0: dual Gemini (5h 20%, weekly 80%)
  const t0 = h.now;
  h.set(api({
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { window: '5h', remainingPct: 20, resetTime: future5h },
        { window: 'weekly', remainingPct: 80, resetTime: futureWeek },
      ],
    }],
  }, t0), h.user);

  // T1: partial host query (5h 50% only) merges with T0 weekly 80% and persists to localStorage
  h.advance(60_000);
  const t1 = h.now;
  const hostPartialT1 = api({
    groups: [{
      displayName: 'Gemini',
      buckets: [{ window: '5h', remainingPct: 50, resetTime: future5h }],
    }],
  }, t1);
  h.set(hostPartialT1, h.user);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 50);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, 30);
  assert.equal(h.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);

  // Simulated restart: fresh composer-hud instance with same persisted localStorage, while host Redux still holds T1 5h 50%
  let restartedState = { userStatus: { userStatus: h.user }, modelQuotaApi: hostPartialT1 };
  const restartedStore = { getState: () => restartedState, subscribe: () => () => {} };
  const restartedHud = factory({
    usageCore,
    quotaStorage: h.quotaStorage,
    getLang: () => 'en',
    ensureHooks: () => ({ store: restartedStore }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  restartedHud.syncPassiveQuotaCache();
  assert.equal(restartedHud.cachedQuotaData.groups[0].b5h.remainingPct, 50);
  assert.equal(restartedHud.cachedQuotaData.groups[0].b5h.deltaPct, 30);
  assert.equal(restartedHud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);

  // P1-3: fresher host query where Gemini 5h is expired + Claude is valid -> Gemini keeps weekly 80% ONLY (no 5h!)
  h.advance(30_000);
  const pastReset = { seconds: Math.floor((h.now - 10_000) / 1000) };
  h.set(api({
    groups: [
      { displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 15, resetTime: pastReset }] },
      {
        displayName: 'Claude',
        buckets: [
          { window: '5h', remainingPct: 25, resetTime: future5h },
          { window: 'weekly', remainingPct: 35, resetTime: futureWeek },
        ],
      },
    ],
  }, h.now), h.user);
  const gemAfter = h.hud.cachedQuotaData.groups.find((g) => g.groupName === 'Gemini');
  const claudeAfter = h.hud.cachedQuotaData.groups.find((g) => g.groupName === 'Claude');
  assert.ok(gemAfter);
  assert.equal(gemAfter.b5h, null, 'expired Gemini 5h must not be resurrected');
  assert.equal(gemAfter.bWeek.remainingPct, 80);
  assert.ok(claudeAfter);
  assert.equal(claudeAfter.b5h.remainingPct, 25);
  assert.equal(claudeAfter.bWeek.remainingPct, 35);

  // P1-3 all-expired incoming: fresher host query has ONLY expired Claude 5h -> strips Claude 5h, keeps Claude weekly & Gemini weekly
  h.advance(30_000);
  h.set(api({
    groups: [{ displayName: 'Claude', buckets: [{ window: '5h', remainingPct: 10, resetTime: pastReset }] }],
  }, h.now), h.user);
  const claudeAfterAllExp = h.hud.cachedQuotaData.groups.find((g) => g.groupName === 'Claude');
  assert.ok(claudeAfterAllExp);
  assert.equal(claudeAfterAllExp.b5h, null, 'all-expired incoming host query must prune matching window from active snapshot');
  assert.equal(claudeAfterAllExp.bWeek.remainingPct, 35);

  // Concurrent multi-query Redux state: fresher all-expired `all` (T1, Gemini 5h expired) alongside older
  // still-valid `getModelQuota({})` (T0, Gemini 5h 20% + weekly 80%) MUST retain ONLY ['weekly'] (80%), dropping expired 5h.
  const h2 = quotaHarness(t);
  const f5h = { seconds: Math.floor((h2.now + 3600_000) / 1000) };
  const fWeek = { seconds: Math.floor((h2.now + 3 * 86400_000) / 1000) };
  const tStart = h2.now;
  const dualAtT0 = {
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { window: '5h', remainingPct: 20, resetTime: f5h },
        { window: 'weekly', remainingPct: 80, resetTime: fWeek },
      ],
    }],
  };
  h2.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: tStart, data: dualAtT0 },
    },
  }, h2.user);
  assert.equal(h2.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);
  assert.equal(h2.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);

  h2.advance(60_000);
  const expPast = { seconds: Math.floor((h2.now - 5_000) / 1000) };
  h2.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: h2.now,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 15, resetTime: expPast }] }] },
      },
      'getModelQuota({})': {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: tStart,
        data: dualAtT0,
      },
    },
  }, h2.user);
  assert.equal(h2.hud.cachedQuotaData.groups[0].b5h, null, 'older valid query must not mask fresher all-expired 5h query');
  assert.equal(h2.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);
  assert.deepEqual(h2.hud.cachedQuotaData.groups[0].buckets.map((b) => b.window), ['weekly']);
  assert.equal(h2.hud.activeQuotaSnapshot.groups[0].buckets[0].fetchedAt, tStart, 'must not bump weekly fetchedAt to T1');

  // At T1 + 1000ms, Redux evicts `all` (leaving only older `getModelQuota({})` at T0):
  // retained tombstone MUST prevent T0 query from resurrecting expired 5h, in memory AND persisted storage!
  h2.advance(1000);
  h2.set({
    queries: {
      'getModelQuota({})': {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: tStart,
        data: dualAtT0,
      },
    },
  }, h2.user);
  assert.equal(h2.hud.cachedQuotaData.groups[0].b5h, null, 'evicting newer expired query must NOT resurrect 5h from T0 query');
  assert.equal(h2.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);
  assert.equal(h2.hud.activeQuotaSnapshot.groups[0].buckets[0].fetchedAt, tStart, 'weekly fetchedAt stays T0 after eviction');
  const keyA2 = usageCore.resolveQuotaAccountKey(h2.user);
  const persistedAfterEvict = JSON.parse(h2.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA2];
  assert.deepEqual(persistedAfterEvict.groups[0].buckets.map((b) => b.window), ['weekly']);
  assert.ok(persistedAfterEvict.expiredWindows, 'bounded PII-free tombstone persisted');

  // Even across a simulated restart while host Redux still holds only T0 query, tombstone prevents 5h resurrection
  const restartState2 = {
    userStatus: { userStatus: h2.user },
    modelQuotaApi: {
      queries: {
        'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: tStart, data: dualAtT0 },
      },
    },
  };
  const restartHud2 = factory({
    usageCore,
    quotaStorage: h2.quotaStorage,
    getLang: () => 'en',
    ensureHooks: () => ({ store: { getState: () => restartState2, subscribe: () => () => {} } }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  restartHud2.syncPassiveQuotaCache();
  assert.equal(restartHud2.cachedQuotaData.groups[0].b5h, null, 'persisted tombstone blocks T0 resurrection across restart');
  assert.equal(restartHud2.cachedQuotaData.groups[0].bWeek.remainingPct, 80);

  // At T2 > T1, a genuinely fresh query (5h 95%) clears the tombstone and restores 5h 95% + weekly 80% cleanly
  h2.advance(1000);
  const f5hNew = { seconds: Math.floor((h2.now + 5 * 3600_000) / 1000) };
  h2.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: h2.now,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 95, resetTime: f5hNew }] }] },
      },
      'getModelQuota({})': {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: tStart,
        data: dualAtT0,
      },
    },
  }, h2.user);
  assert.equal(h2.hud.cachedQuotaData.groups[0].b5h.remainingPct, 95);
  assert.equal(h2.hud.cachedQuotaData.groups[0].bWeek.remainingPct, 80);
  const persistedAfterT2 = JSON.parse(h2.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA2];
  assert.equal(persistedAfterT2.expiredWindows, undefined, 'cleared tombstone is pruned from storage');

  // Single-window tombstone-only persistence across eviction and restart:
  // T0 (5h 20% only) -> T1 (`all` expires 5h) falls back to userStatus AND persists tombstone-only expiredWindows ->
  // T1 + 1s evicts `all` (leaving only T0 query) stays fallen back -> simulated restart with T0 query still suppresses 5h ->
  // T2 fresh 5h 95% restores cleanly and clears expiredWindows!
  const h3 = quotaHarness(t);
  const t3Start = h3.now;
  const keyA3 = usageCore.resolveQuotaAccountKey(h3.user);
  const single5hAtT0 = {
    groups: [{
      displayName: 'Gemini',
      buckets: [{ window: '5h', remainingPct: 20, resetTime: { seconds: Math.floor((t3Start + 3600_000) / 1000) } }],
    }],
  };
  h3.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t3Start, data: single5hAtT0 },
    },
  }, h3.user);
  assert.equal(h3.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h3.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);

  h3.advance(60_000);
  const expPast3 = { seconds: Math.floor((h3.now - 5_000) / 1000) };
  h3.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: h3.now,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 15, resetTime: expPast3 }] }] },
      },
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t3Start, data: single5hAtT0 },
    },
  }, h3.user);
  assert.equal(h3.hud.quotaCacheSource, 'userStatus');
  assert.equal(h3.hud.activeQuotaSnapshot, null);
  assert.equal(h3.hud.cachedQuotaData.groups[0].b5h, null);
  const persistedTombOnly = JSON.parse(h3.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA3];
  assert.deepEqual(persistedTombOnly.groups, []);
  assert.ok(persistedTombOnly.expiredWindows, 'tombstone-only entry persisted when last window expires');
  // Default loadPersistedQuotaSnapshot caller without includeTombstoneOnly must see null (not displayable quota)
  assert.equal(usageCore.loadPersistedQuotaSnapshot(h3.quotaStorage, keyA3, h3.now), null);

  // T1 + 1s evicts `all`, leaving only T0 query -> stays fallen back!
  h3.advance(1000);
  h3.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t3Start, data: single5hAtT0 },
    },
  }, h3.user);
  assert.equal(h3.hud.quotaCacheSource, 'userStatus');
  assert.equal(h3.hud.activeQuotaSnapshot, null);
  assert.equal(h3.hud.cachedQuotaData.groups[0].b5h, null);

  // Simulated restart while Redux still holds stale T0 query -> tombstone-only entry suppresses 5h resurrection!
  const restartState3 = {
    userStatus: { userStatus: h3.user },
    modelQuotaApi: {
      queries: {
        'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t3Start, data: single5hAtT0 },
      },
    },
  };
  const restartHud3 = factory({
    usageCore,
    quotaStorage: h3.quotaStorage,
    getLang: () => 'en',
    ensureHooks: () => ({ store: { getState: () => restartState3, subscribe: () => () => {} } }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  restartHud3.syncPassiveQuotaCache();
  assert.equal(restartHud3.quotaCacheSource, 'userStatus');
  assert.equal(restartHud3.activeQuotaSnapshot, null);
  assert.equal(restartHud3.cachedQuotaData.groups[0].b5h, null, 'restarted instance must suppress stale T0 5h via tombstone-only persistence');

  // T2 fresh 5h 95% restores cleanly and clears expiredWindows from storage
  h3.advance(1000);
  h3.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: h3.now,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 95, resetTime: { seconds: Math.floor((h3.now + 5 * 3600_000) / 1000) } }] }] },
      },
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t3Start, data: single5hAtT0 },
    },
  }, h3.user);
  assert.equal(h3.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h3.hud.cachedQuotaData.groups[0].b5h.remainingPct, 95);
  const persistedAfterT2Single = JSON.parse(h3.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA3];
  assert.equal(persistedAfterT2Single.expiredWindows, undefined, 'fresh T2 clears tombstone-only expiredWindows');

  // Natural local clock crossing resetTime emits tombstones both in-memory AND during sleep/restart hydration:
  // T0 old query (5h 20%, no resetTime) -> T1 newer query (5h 15%, resetTime = T1 + 5s) ->
  // T1 + 1s evict T1 query (leaving only T0) -> T1 + 6s crosses resetTime -> tombstone emitted & blocks T0 immediately + across restart!
  const h4 = quotaHarness(t);
  const t4Zero = h4.now;
  const keyA4 = usageCore.resolveQuotaAccountKey(h4.user);
  const oldT0NoReset = {
    groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 20 }] }],
  };
  h4.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t4Zero, data: oldT0NoReset },
    },
  }, h4.user);
  assert.equal(h4.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);

  h4.advance(10_000);
  const t4One = h4.now;
  const resetAtT1Plus5s = { seconds: Math.floor((t4One + 5_000) / 1000) };
  h4.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: t4One,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 15, resetTime: resetAtT1Plus5s }] }] },
      },
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t4Zero, data: oldT0NoReset },
    },
  }, h4.user);
  assert.equal(h4.hud.cachedQuotaData.groups[0].b5h.remainingPct, 15);

  // Clone storage snapshot BEFORE resetTime passes to test sleep/restart crossing resetTime independently
  const preResetStorageMap = new Map(h4.storageMap);
  const preResetStorage = {
    getItem: (k) => (preResetStorageMap.has(k) ? preResetStorageMap.get(k) : null),
    setItem: (k, v) => { preResetStorageMap.set(k, String(v)); },
    removeItem: (k) => { preResetStorageMap.delete(k); },
  };

  // T1 + 1s: evict T1 query from Redux (leaving only stale T0 query)
  h4.advance(1_000);
  h4.set({
    queries: {
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t4Zero, data: oldT0NoReset },
    },
  }, h4.user);
  assert.equal(h4.hud.cachedQuotaData.groups[0].b5h.remainingPct, 15);

  // T1 + 6s: local clock naturally crosses T1 + 5s resetTime!
  h4.advance(5_000);
  h4.hud.syncPassiveQuotaCache();
  assert.equal(h4.hud.activeQuotaSnapshot, null);
  assert.equal(h4.hud.quotaCacheSource, 'userStatus');
  assert.equal(h4.hud.cachedQuotaData.groups[0].b5h, null, 'natural resetTime expiry must emit tombstone and block T0 in same pass');
  const persistedNatural = JSON.parse(h4.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA4];
  assert.deepEqual(persistedNatural.groups, []);
  assert.ok(persistedNatural.expiredWindows, 'tombstone persisted on natural resetTime expiry');

  // Simulated restart with T0 query still suppresses 5h 20%
  const restartT0State = {
    userStatus: { userStatus: h4.user },
    modelQuotaApi: {
      queries: {
        'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t4Zero, data: oldT0NoReset },
      },
    },
  };
  const restartHud4 = factory({
    usageCore,
    quotaStorage: h4.quotaStorage,
    getLang: () => 'en',
    ensureHooks: () => ({ store: { getState: () => restartT0State, subscribe: () => () => {} } }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  restartHud4.syncPassiveQuotaCache();
  assert.equal(restartHud4.activeQuotaSnapshot, null);
  assert.equal(restartHud4.quotaCacheSource, 'userStatus');
  assert.equal(restartHud4.cachedQuotaData.groups[0].b5h, null);

  // Sleep/restart crossing resetTime directly from persisted T1 snapshot also emits tombstone & blocks T0!
  const sleepRestartHud = factory({
    usageCore,
    quotaStorage: preResetStorage,
    getLang: () => 'en',
    ensureHooks: () => ({ store: { getState: () => restartT0State, subscribe: () => () => {} } }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  sleepRestartHud.syncPassiveQuotaCache();
  assert.equal(sleepRestartHud.activeQuotaSnapshot, null);
  assert.equal(sleepRestartHud.quotaCacheSource, 'userStatus');
  assert.equal(sleepRestartHud.cachedQuotaData.groups[0].b5h, null, 'persisted T1 crossing resetTime on restart must block T0');

  // T2 fresh 5h 95% clears tombstone and restores cleanly
  h4.advance(1_000);
  h4.set({
    queries: {
      all: {
        status: 'fulfilled',
        endpointName: 'getModelQuota',
        fulfilledTimeStamp: h4.now,
        data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 95, resetTime: { seconds: Math.floor((h4.now + 5 * 3600_000) / 1000) } }] }] },
      },
      'getModelQuota({})': { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: t4Zero, data: oldT0NoReset },
    },
  }, h4.user);
  assert.equal(h4.hud.quotaCacheSource, 'modelQuotaApi');
  assert.equal(h4.hud.cachedQuotaData.groups[0].b5h.remainingPct, 95);
  const persistedAfterT2Natural = JSON.parse(h4.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[keyA4];
  assert.equal(persistedAfterT2Natural.expiredWindows, undefined);
});

test('Issue #45 regression: anonymous sessions omit deltaPct even when two updates share the same userTier', t => {
  const usageCore = require('../src/usage-core');
  const h = quotaHarness(t);
  const anonFree = { userTier: { name: 'Free' }, cascadeModelConfigData: { clientModelConfigs: [model(60)] } };

  h.set(api(pool(20, 80), h.now, { requestId: 'anon-free-1', startedTimeStamp: h.now }), anonFree);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 20);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, undefined);

  h.advance(60_000);
  h.set(api(pool(70, 80), h.now, { requestId: 'anon-free-2', startedTimeStamp: h.now }), anonFree);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.remainingPct, 70);
  assert.equal(h.hud.cachedQuotaData.groups[0].b5h.deltaPct, undefined, 'anonymous sessions must omit deltaPct');
  assert.equal(h.quotaStorage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY), null);
});
