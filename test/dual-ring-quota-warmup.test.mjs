import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

async function waitFor(check, description) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for ' + description);
    await new Promise((r) => setTimeout(r, 10));
  }
}

function makeDualRaw(fivePct, weekPct, fiveResetSec, weekResetSec) {
  return {
    groups: [
      {
        displayName: 'Gemini',
        buckets: [
          {
            bucketId: 'b5h',
            window: '5h',
            remaining: { case: 'remainingFraction', value: fivePct / 100 },
            ...(fiveResetSec ? { resetTime: { seconds: fiveResetSec } } : {}),
          },
          {
            bucketId: 'bweek',
            window: 'weekly',
            remaining: { case: 'remainingFraction', value: weekPct / 100 },
            ...(weekResetSec ? { resetTime: { seconds: weekResetSec } } : {}),
          },
        ],
      },
    ],
  };
}

function makeUserStatus(fraction, userId = 'user-A', resetSec = 1_796_210_000) {
  return {
    userId,
    cascadeModelConfigData: {
      clientModelConfigs: [
        {
          label: 'Gemini 4 Neon (High)',
          modelId: 'gemini-4-neon-high',
          disabled: false,
          quotaInfo: { remainingFraction: fraction, resetTime: { seconds: BigInt(resetSec) } },
        },
      ],
    },
  };
}

function attachNativeIndicator(env, { onToggle } = {}) {
  const native = env.sandbox.document.createElement('button');
  native.setAttribute('data-testid', 'context-usage-indicator');
  native.setAttribute('aria-expanded', 'false');
  let opens = 0;
  let closes = 0;
  native.click = () => {
    const opening = native.getAttribute('aria-expanded') === 'false';
    native.setAttribute('aria-expanded', String(opening));
    if (opening) opens += 1;
    else closes += 1;
    onToggle?.(opening, opens, closes);
  };
  env.footer.appendChild(native);
  return { native, getOpens: () => opens, getCloses: () => closes };
}

test('quotaAutoWarmup config schema, Studio drawer wiring, 5 locales, and UTF-8 delta budget', () => {
  const key = 'quotaAutoWarmup';
  assert.equal(cdp.DEFAULT_CONFIG[key], true);
  assert.equal(cdp.CONFIG_VALIDATORS[key], 'boolean');
  for (const v of [true, false]) {
    assert.equal(cdp.validateConfigSetting(key, v), true);
    assert.equal(cdp.sanitizeConfig({ [key]: v })[key], v);
  }
  assert.equal(cdp.validateConfigSetting(key, 'yes'), false);
  assert.equal(cdp.sanitizeConfig({ [key]: 'yes' })[key], true);

  const example = JSON.parse(read('config.example.json'));
  assert.equal(example[key], true);

  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  for (const v of [true, false]) {
    const script = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, [key]: v, pinnedToolbarPlugins: [] }, hash);
    const bytes = Buffer.byteLength(script, 'utf8');
    assert.ok(bytes > 0 && bytes < 3072, `Config script (${v}): ${bytes} bytes`);
  }

  const html = readStudioHtml();
  const api = vm.runInNewContext(
    html.slice(html.indexOf('const PALETTE_OPTS ='), html.indexOf('const ALL_SETTINGS_GROUP_IDS =')) +
      '\n' +
      html.slice(html.indexOf('function isUsageStatsOn(cfg) {'), html.indexOf('function getOptionLabel(')) +
      '\n({ TEXTS, GROUP_DEFS, HUD_CHILD_KEYS, ATTACHED_SUB_KEYS, isRowDimmed, isRowCollapsedByParent })'
  );
  const keys = Array.from(api.GROUP_DEFS.find((g) => g.id === 'telemetry').keys);
  const idx = keys.indexOf('quotaRingStyle');
  assert.equal(keys[idx + 1], key);
  assert.ok(api.HUD_CHILD_KEYS.has(key));
  assert.ok(api.ATTACHED_SUB_KEYS.has(key));

  for (const ringMode of ['quota', 'quota-used', 'context', 'context-used', 'off']) {
    for (const inlineStats of [true, false]) {
      const cfg = { usageStatsEnabled: true, inlineStats, ringMode };
      const hidden = !inlineStats || (ringMode !== 'quota' && ringMode !== 'quota-used');
      assert.equal(api.isRowCollapsedByParent(key, cfg), hidden);
      assert.equal(api.isRowDimmed(key, cfg), hidden);
    }
  }
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const [label, help] = api.TEXTS[lang].items[key];
    assert.ok(label && help, `${lang} missing ${key} strings`);
  }
});

test('cold start with native indicator silently warms dual rings once without consuming manual cooldown', async () => {
  const initialState = { userStatus: makeUserStatus(0.6), modelQuotaApi: { queries: {} } };
  const env = createPassiveQuotaSandbox({ initialStoreState: initialState });
  try {
    const { getOpens, getCloses } = attachNativeIndicator(env, {
      onToggle: (opening) => {
        if (!opening) return;
        env.setStoreState({
          ...initialState,
          modelQuotaApi: {
            queries: {
              all: {
                status: 'fulfilled',
                endpointName: 'getModelQuota',
                fulfilledTimeStamp: env.sandbox.Date.now(),
                data: makeDualRaw(85, 62, BigInt(1_796_207_200), BigInt(1_796_459_200)),
              },
            },
          },
        });
      },
    });

    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');

    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    const pill = () => env.card.querySelector('.ag-cs-hud-quota-pill');
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'auto-warmed dual ring');

    assert.equal(getOpens(), 1, 'should quietly open native indicator once');
    await waitFor(() => getCloses() === 1, 'quiet native panel auto-closes');
    assert.equal(env.getQuotaRpcCalls(), 0, 'Tier 1 warmup must not call RPC');
    assert.equal(env.sandbox.__agClaudeStudio.getState().quotaManualCooldownMs, 0, 'manual refresh cooldown untouched');
    assert.match(pill().textContent, /5h 85% · 7d 62%/);

    // Persisted safely to localStorage despite BigInt timestamps
    const stored = JSON.parse(env.sandbox.localStorage.getItem('ag_cs_dual_quota_snapshot_v1') || 'null');
    assert.ok(stored && stored.raw?.groups?.length === 1);
    assert.deepEqual(stored.dualPools, ['Gemini']);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('cold start without native indicator falls back to one-shot RPC and never polls on intervals', async () => {
  const env = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.75), modelQuotaApi: { queries: {} } },
    onManualQuotaFetch: () => makeDualRaw(70, 55, BigInt(1_796_207_200), BigInt(1_796_459_200)),
  });
  try {
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');

    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    const pill = () => env.card.querySelector('.ag-cs-hud-quota-pill');
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'RPC fallback dual ring');
    assert.equal(env.getQuotaRpcCalls(), 1);
    assert.match(pill().textContent, /5h 70% · 7d 55%/);
    assert.equal(env.sandbox.__agClaudeStudio.getState().quotaManualCooldownMs, 0);

    // Advance clock well past 300s and fire all intervals -> zero periodic RPC polling
    for (const stepMs of [60_000, 120_000, 200_000]) {
      env.advanceTimeMs(stepMs);
      env.fireAllIntervals();
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(env.getQuotaRpcCalls(), 1, 'no periodic polling allowed');
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('passive modelQuotaApi fulfillment survives ~60s RTK eviction and persists across restarts', async () => {
  const userStatus = makeUserStatus(0.6, 'acct-1');
  const env1 = createPassiveQuotaSandbox({
    initialStoreState: { userStatus, modelQuotaApi: { queries: {} } },
    onManualQuotaFetch: () => null, // Simulate host where direct RPC is unavailable
  });
  let savedStorage = null;
  try {
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env1.sandbox).status, 'ok');
    const ring = () => env1.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring()?.textContent.includes('60%'), 'initial fallback');
    assert.equal(ring().hasAttribute('data-ring-dual'), false);

    // Simulate user opening native Model Selector -> "View Usage" populating modelQuotaApi passively
    env1.setStoreState({
      userStatus,
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: env1.sandbox.Date.now(),
            data: makeDualRaw(92, 43, BigInt(1_796_207_200), BigInt(1_796_459_200)),
          },
        },
      },
    });
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'passive dual capture');

    // Simulate RTK Query cache eviction after ~60s closing native menu
    env1.advanceTimeMs(65_000);
    env1.setStoreState({ userStatus: makeUserStatus(0.6, 'acct-1'), modelQuotaApi: { queries: {} } });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ring().getAttribute('data-ring-dual'), '1', 'must stay dual after RTK eviction');
    assert.match(env1.card.querySelector('.ag-cs-hud-quota-pill').textContent, /5h 92% · 7d 43%/);

    savedStorage = env1.sandbox.localStorage.getItem('ag_cs_dual_quota_snapshot_v1');
    assert.ok(savedStorage, 'persisted snapshot should be saved');
  } finally {
    env1.sandbox.__agClaudeStudio?.destroy();
    env1.cleanup();
  }

  // Fresh mount (restarted Antigravity) restores dual ring from localStorage with 0 RPCs & 0 clicks
  const env2 = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.6, 'acct-1'), modelQuotaApi: { queries: {} } },
  });
  try {
    env2.sandbox.localStorage.setItem('ag_cs_dual_quota_snapshot_v1', savedStorage);
    const { getOpens } = attachNativeIndicator(env2);
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env2.sandbox).status, 'ok');
    const ring2 = () => env2.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring2()?.getAttribute('data-ring-dual') === '1', 'restored dual ring from localStorage');
    assert.equal(getOpens(), 0, 'persisted snapshot avoids redundant native click on cold start');
    assert.equal(env2.getQuotaRpcCalls(), 0, 'persisted snapshot avoids redundant RPC on cold start');
    assert.match(env2.card.querySelector('.ag-cs-hud-quota-pill').textContent, /5h 92% · 7d 43%/);

    // Account switch invalidates persisted dual snapshot immediately
    env2.setStoreState({ userStatus: makeUserStatus(0.77, 'acct-2'), modelQuotaApi: { queries: {} } });
    await waitFor(() => ring2()?.textContent.includes('77%') && !ring2()?.hasAttribute('data-ring-dual'), 'account switch clears stale dual ring');
    assert.ok(!env2.sandbox.localStorage.getItem('ag_cs_dual_quota_snapshot_v1'), 'persisted snapshot cleared on account switch');
  } finally {
    env2.sandbox.__agClaudeStudio?.destroy();
    env2.cleanup();
  }

  // Persisted snapshot past its bucket resetTime is ignored on fresh mount
  const env3 = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.8, 'acct-1'), modelQuotaApi: { queries: {} } },
  });
  try {
    const pastSec = Math.floor(env3.sandbox.Date.now() / 1000) - 60;
    env3.sandbox.localStorage.setItem(
      'ag_cs_dual_quota_snapshot_v1',
      JSON.stringify({
        v: 1,
        principal: 'acct-1',
        fetchedAt: env3.sandbox.Date.now() - 120_000,
        expiresAt: env3.sandbox.Date.now() + 3600_000,
        dualPools: ['Gemini'],
        userStatusSig: '',
        raw: makeDualRaw(15, 40, pastSec, pastSec + 86400),
      })
    );
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env3.sandbox).status, 'ok');
    const ring3 = () => env3.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring3()?.textContent.includes('80%'), 'expired persisted snapshot ignored');
    assert.equal(ring3().hasAttribute('data-ring-dual'), false);
  } finally {
    env3.sandbox.__agClaudeStudio?.destroy();
    env3.cleanup();
  }
});

test('userStatus quota drift triggers quiet re-warmup after cooldown without dropping to single ring', async () => {
  const initialState = { userStatus: makeUserStatus(0.9, 'acct-drift'), modelQuotaApi: { queries: {} } };
  let round = 0;
  const env = createPassiveQuotaSandbox({
    initialStoreState: initialState,
    onManualQuotaFetch: () => {
      round += 1;
      return round === 1
        ? makeDualRaw(90, 80, 1_796_207_200, 1_796_459_200)
        : makeDualRaw(40, 75, 1_796_207_200, 1_796_459_200);
    },
  });
  try {
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    const pill = () => env.card.querySelector('.ag-cs-hud-quota-pill');
    await waitFor(() => pill()?.textContent.includes('5h 90% · 7d 80%'), 'initial warmup');
    assert.equal(env.getQuotaRpcCalls(), 1);

    // Quota drops in userStatus (e.g. after a turn) -> stays dual while drifted, re-warms after cooldown
    env.advanceTimeMs(185_000);
    env.setStoreState({ userStatus: makeUserStatus(0.4, 'acct-drift'), modelQuotaApi: { queries: {} } });
    await waitFor(() => pill()?.textContent.includes('5h 40% · 7d 75%'), 're-warmed after drift');
    assert.equal(ring().getAttribute('data-ring-dual'), '1');
    assert.equal(env.getQuotaRpcCalls(), 2);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('hot-toggling quotaAutoWarmup to false and REMOVE_EXPRESSION restore strict passive state cleanly', async () => {
  const env = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.65), modelQuotaApi: { queries: {} } },
    onManualQuotaFetch: () => makeDualRaw(65, 50, 1_796_207_200, 1_796_459_200),
  });
  try {
    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'initial dual ring');

    const hash = cdp.computeHash(cdp.readRuntimeBundle());
    const offScript = cdp.buildConfigScriptExpression({ ...cfg, quotaAutoWarmup: false }, hash);
    assert.equal(vm.runInNewContext(offScript, env.sandbox)?.status, 'refreshed');
    await waitFor(() => !ring()?.hasAttribute('data-ring-dual') && ring()?.textContent.includes('65%'), 'reverted to passive single ring');
    assert.ok(!env.sandbox.localStorage.getItem('ag_cs_dual_quota_snapshot_v1'), 'persisted snapshot cleared when disabled');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(env.getIntervals().size, 0);
    assert.equal(env.getStoreSubscribersCount(), 0);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('v2.38+ fiber-hook discovery fetches dual quota when h.svc lacks retrieveUserQuotaSummary', async () => {
  const env = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.82), modelQuotaApi: { queries: {} } },
  });
  try {
    const inputBox = env.card.closest('[data-testid="agent-input-box"]');
    delete inputBox.__reactFiber$test.dependencies.firstContext.memoizedValue.retrieveUserQuotaSummary;

    const calls = [];
    const client = {
      async retrieveUserQuotaSummary(forceRefresh) {
        calls.push(forceRefresh);
        const fivePct = calls.length === 1 ? 82 : 45;
        return {
          $typeName: 'exa.language_server_pb.RetrieveUserQuotaSummaryResponse',
          response: makeDualRaw(fivePct, 41, BigInt(1_796_207_200), BigInt(1_796_459_200)),
        };
      },
    };
    const parentFiber = {
      child: {
        memoizedState: {
          memoizedState: { deps: [false, client, () => {}] },
          next: null,
        },
        sibling: null,
      },
      return: null,
    };
    env.modelBtn.__reactFiber$v238 = { return: parentFiber };

    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');

    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    const pill = () => env.card.querySelector('.ag-cs-hud-quota-pill');
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'dual ring via fiber-hook quota client');
    assert.deepEqual(calls, [false], 'warmup passes forceRefresh=false');
    assert.match(pill().textContent, /5h 82% · 7d 41%/);

    // Persisted despite BigInt timestamps in response.groups
    const stored = JSON.parse(env.sandbox.localStorage.getItem('ag_cs_dual_quota_snapshot_v1') || 'null');
    assert.ok(stored && stored.raw?.groups?.length === 1);

    // Firing intervals must not poll
    env.advanceTimeMs(120_000);
    env.fireAllIntervals();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(calls.length, 1);

    // Explicit manual refresh invokes forceRefresh=true
    ring().dispatch('click');
    const pop = env.body.querySelector('.ag-cs-ctx-popover');
    pop.querySelector('[data-ctx-act="refresh-quota"]').dispatch('click');
    await waitFor(() => pill()?.textContent.includes('5h 45% · 7d 41%'), 'manual refresh via fiber-hook quota client');
    assert.deepEqual(calls, [false, true]);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('cold-start late-mount does not lock out warmup for 180s and retries after short backoff', async () => {
  const env = createPassiveQuotaSandbox({
    initialStoreState: { userStatus: makeUserStatus(0.74), modelQuotaApi: { queries: {} } },
  });
  try {
    const inputBox = env.card.closest('[data-testid="agent-input-box"]');
    delete inputBox.__reactFiber$test.dependencies.firstContext.memoizedValue.retrieveUserQuotaSummary;

    const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', mascot: 'off' };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');

    const ring = () => env.footer.querySelector('.ag-cs-context-ring');
    await waitFor(() => ring()?.textContent.includes('74%'), 'initial fallback before quota client mounts');
    assert.equal(ring().hasAttribute('data-ring-dual'), false);
    // Let the initial warmup microtask settle before advancing fake time.
    await new Promise((r) => setTimeout(r, 30));

    // Mount the fiber-hook quota client slightly later (e.g. React finished mounting model selector)
    let calls = 0;
    env.modelBtn.__reactFiber$late = {
      return: {
        child: {
          memoizedState: {
            memoizedState: {
              retrieveUserQuotaSummary: async () => {
                calls += 1;
                return { response: makeDualRaw(74, 52, BigInt(1_796_207_200), BigInt(1_796_459_200)) };
              },
            },
            next: null,
          },
          sibling: null,
        },
        return: null,
      },
    };

    // Only 3.5s (not 180s!) is needed for retry
    env.advanceTimeMs(3500);
    env.fireAllIntervals();
    await waitFor(() => ring()?.getAttribute('data-ring-dual') === '1', 'retried warmup succeeds after 3.5s');
    assert.equal(calls, 1);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

/** Isolated renderer clock. A quota sync is an event, never an RPC timer. */
function coldHud(t, { user = makeUserStatus(0.9), query = null, fetch, client = 'context' } = {}) {
  let now = 1_796_200_000_000;
  const timers = new Map();
  let state = { userStatus: user, modelQuotaApi: { queries: {} } };
  const store = { getState: () => state };
  const storage = new Map();
  const sandbox = {
    module: {}, Date: class extends Date { static now() { return now; } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  };
  sandbox.module.exports = {};
  vm.runInNewContext(read('src/runtime/composer-hud.js'), sandbox);
  const runtime = {
    cfg: { ...cdp.DEFAULT_CONFIG, hudTopBar: false, hudBottomBar: false },
    usageCore, getLang: () => 'en', fmtBucketReset: () => '',
    ensureHooks: () => ({ svc: {}, store }),
    setTimeout: (fn, ms) => { const id = Symbol(); timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id),
  };
  const hud = sandbox.module.exports(runtime);
  t.after(() => {
    runtime.destroyed = true;
    hud.resetQuotaWarmupState();
    assert.equal(timers.size, 0);
  });
  const calls = [];
  const service = {
    async retrieveUserQuotaSummary(force) {
      calls.push(force);
      if (fetch) return fetch(force, calls.length);
      return { response: { groups: [
        ...makeDualRaw(39, 75).groups,
        { ...makeDualRaw(62, 56).groups[0], displayName: 'Claude and GPT models' },
      ] } };
    },
  };
  const button = { getAttribute: () => 'Select model, current: Gemini 4 Neon (High)' };
  const card = { querySelector: selector => selector.includes('model-selector-trigger') ? button : null };
  function mount(kind) {
    const value = kind === 'context' ? { core: { cloudCodeService: service } } : {};
    card.__reactFiber$box = { dependencies: { firstContext: { memoizedValue: value } } };
    button.__reactFiber$model = kind === 'hook'
      ? { return: { child: { memoizedState: { memoizedState: [service, [service, false]] } } } }
      : null;
  }
  function publish(data, status = 'fulfilled') {
    state = { ...state, modelQuotaApi: { queries: data ? { all: {
      endpointName: 'getModelQuota', status, data, fulfilledTimeStamp: now,
    } } : {} } };
  }
  mount(client);
  if (query) publish(query);
  return {
    hud, runtime, calls, card, storage, mount, publish, timers,
    setUser: userStatus => { state = { ...state, userStatus }; },
    advance: ms => { now += ms; },
    ring: () => hud.getRingTelemetryForCard(card, null).ring,
    sync: () => { hud.syncPassiveQuotaCache(); return hud.maybeAutoWarmupDualQuota(card, 'active'); },
  };
}

test('the composer context alone exposes the quota service before the selector child mounts', async t => {
  const h = coldHud(t);
  await h.sync();
  assert.deepEqual(h.calls, [false]);
  assert.equal(h.ring().dualQuota.isDual, true);
  assert.equal(h.hud.quotaCacheSource, 'warmup');
  assert.equal(h.hud.getQuotaManualCooldown().inCooldown, false);
  assert.equal((await h.hud.refreshQuotaManually(h.card, null, 'active')).ok, true);
  assert.deepEqual(h.calls, [false, true]);
});

test('unmounted controls never spend the RPC failure budget, even after three misses', async t => {
  const h = coldHud(t, { client: 'none' });
  for (let i = 0; i < 3; i++) { await h.sync(); h.advance(3500); }
  assert.deepEqual(h.calls, []);
  h.mount('hook');
  await h.sync();
  assert.deepEqual(h.calls, [false]);
  assert.equal(h.ring().dualQuota.isDual, true);
});

test('warmup checks the selected pool, including when another pool already has dual windows', async t => {
  for (const other of [false, true]) {
    const query = makeDualRaw(90, 80);
    query.groups[0].buckets.pop();
    if (other) query.groups.push({ ...makeDualRaw(62, 56).groups[0], displayName: 'Claude and GPT models' });
    const h = coldHud(t, { query, client: 'hook' });
    await h.sync();
    assert.deepEqual(h.calls, [false]);
    assert.equal(h.ring().dualQuota.isDual, true);
    h.advance(190_000);
    await h.sync();
    assert.equal(h.calls.length, 1);
  }
});

test('a pending host refetch is allowed to finish before filling a missing window', async t => {
  const h = coldHud(t, { client: 'hook' });
  const partial = makeDualRaw(90, 80);
  partial.groups[0].buckets.pop();
  h.publish(partial, 'pending');
  await h.sync();
  assert.deepEqual(h.calls, []);
  h.advance(1000);
  h.publish(partial);
  await h.sync();
  assert.deepEqual(h.calls, [false]);
});

test('a confirmed single-window account stays neutral and does not poll', async t => {
  const partial = makeDualRaw(60, 80);
  partial.groups[0].buckets.pop();
  const h = coldHud(t, { client: 'hook', fetch: () => partial });
  await h.sync();
  for (let i = 0; i < 5; i++) { h.advance(190_000); await h.sync(); }
  assert.equal(h.ring().dualQuota.isDual, false);
  assert.equal(h.ring().pctRound, 60);
  assert.equal(h.calls.length, 1);
});

test('a retained RTK result cannot mask userStatus changes or resurrect expired data', async t => {
  for (const reason of ['drift', 'reset', 'ttl']) {
    const query = makeDualRaw(90, 80, reason === 'reset' ? 1_796_200_220 : null, 1_796_459_200);
    const h = coldHud(t, { query, client: 'hook' });
    await h.sync();
    assert.equal(h.ring().pctRound, 80);
    assert.equal(h.calls.length, 0);
    h.advance(reason === 'ttl' ? 21_600_001 : 225_000);
    if (reason === 'drift') h.setUser(makeUserStatus(0.39));
    else assert.equal(h.ring().dualQuota.isDual, false, reason + ' must retire the old entry immediately');
    await h.sync();
    assert.equal(h.calls.length, 1, reason);
    assert.equal(h.ring().pctRound, 39, reason);
    assert.equal(h.hud.manualQuotaSnapshot.drifted, false);
  }
});

test('a late quota response cannot cross an account change, opt-out or teardown', async t => {
  for (const reason of ['account', 'disable', 'destroy']) {
    let finish;
    const h = coldHud(t, { client: 'hook', fetch: () => new Promise(resolve => { finish = resolve; }) });
    const pending = h.sync();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof finish, 'function');
    if (reason === 'account') h.setUser(makeUserStatus(0.77, 'user-B'));
    else {
      h.runtime.cfg.quotaAutoWarmup = false;
      h.runtime.destroyed = reason === 'destroy';
      h.hud.resetQuotaWarmupState({ clearPersisted: reason === 'disable' });
    }
    finish(makeDualRaw(39, 75));
    await pending;
    assert.equal(h.hud.manualQuotaSnapshot, null, reason);
    assert.equal(h.storage.size, 0, reason);
  }
});

test('unrelated providers cannot supply dual rings or suppress the selected model query', async t => {
  const query = makeDualRaw(23, 12);
  query.groups[0].displayName = 'Claude and GPT models';
  const h = coldHud(t, { query });
  assert.equal(h.ring().dualQuota.isDual, false);
  assert.equal(h.ring().pctRound, 90);
  await h.sync();
  assert.deepEqual(h.calls, [false]);
  assert.equal(h.ring().pctRound, 39);
});

test('an unknown account stays passive, then starts when identified and never reuses another account’s Redux result', async t => {
  const h = coldHud(t, { user: null, fetch: () => makeDualRaw(39, 75) });
  await h.sync();
  assert.deepEqual(h.calls, []);
  h.setUser(makeUserStatus(0.77));
  await h.sync();
  assert.deepEqual(h.calls, [false]);
  h.advance(2000);
  h.publish(makeDualRaw(55, 22));
  await h.sync();
  assert.equal(h.ring().pctRound, 22);
  h.setUser(makeUserStatus(0.81, 'user-B'));
  h.mount('none');
  await h.sync();
  assert.equal(h.ring().pctRound, 81);
  assert.equal(h.storage.size, 0);
});

test('only real request failures count toward the long cooldown', async t => {
  const h = coldHud(t, { fetch: (_, n) => { if (n <= 3) throw Error('offline'); return makeDualRaw(63, 89); } });
  for (let n = 1; n <= 3; n++) {
    await h.sync();
    h.advance(2000);
    await h.sync();
    assert.equal(h.calls.length, n);
    h.advance(1500);
  }
  h.advance(170000);
  await h.sync();
  assert.equal(h.calls.length, 3);
  h.advance(7000);
  await h.sync();
  assert.equal(h.calls.length, 4);
  assert.equal(h.ring().pctRound, 63);
});

test('a hanging RPC releases its slot and its late completion cannot replace a fresh response', async t => {
  let resolve;
  const h = coldHud(t, { fetch: (_, n) => n === 1 ? new Promise(done => { resolve = done; }) : makeDualRaw(62, 73) });
  const pending = h.sync();
  await new Promise(done => setImmediate(done));
  assert.equal(h.timers.size, 1);
  const deadline = [...h.timers.values()][0];
  assert.ok(deadline.ms > 0 && deadline.ms <= 10000);
  deadline.fn();
  await pending;
  assert.equal(h.timers.size, 0);
  h.advance(4000);
  await h.sync();
  assert.equal(h.calls.length, 2);
  resolve(makeDualRaw(11, 15));
  await new Promise(done => setImmediate(done));
  assert.equal(h.ring().pctRound, 62);
});

test('concurrent manual refreshes share the same direct call and are cancellable', async t => {
  const h = coldHud(t, { fetch: () => new Promise(() => {}) });
  const manual = () => h.hud.refreshQuotaManually(h.card, null, 'active');
  const requests = [manual(), manual()];
  await new Promise(done => setImmediate(done));
  assert.deepEqual(h.calls, [true]);
  assert.ok(h.hud.quotaFetchPromise);
  h.runtime.cfg.quotaAutoWarmup = false;
  h.hud.resetQuotaWarmupState({ clearPersisted: true });
  for (const res of await Promise.all(requests)) assert.equal(res.status, 'aborted');
  assert.equal(h.timers.size, 0);
  assert.equal(h.hud.quotaFetchPromise, null);
});

test('a hidden footer ring without other quota displays does not initiate a query', async t => {
  const h = coldHud(t);
  h.runtime.cfg.inlineStats = false;
  await h.sync();
  assert.equal(h.calls.length, 0);
  h.runtime.cfg.hudTopBar = true;
  h.runtime.cfg.hudTopBarQuota = true;
  await h.sync();
  assert.equal(h.calls.length, 1);
});

test('a pending host query without a timestamp cannot block warmup permanently', async t => {
  const h = coldHud(t);
  const partial = makeDualRaw(57, 79);
  partial.groups[0].buckets.pop();
  h.publish(partial, 'pending');
  await h.sync();
  assert.equal(h.calls.length, 0);
  h.advance(10001);
  await h.sync();
  assert.equal(h.calls.length, 1);
  assert.equal(h.ring().pctRound, 39);
});

test('a response for just the selected provider can replace an unrelated cached pool', async t => {
  const other = makeDualRaw(23, 12);
  other.groups[0].displayName = 'Claude and GPT models';
  const h = coldHud(t, { query: other, fetch: () => makeDualRaw(67, 78) });
  await h.sync();
  assert.equal(h.ring().pctRound, 67);
  assert.equal(h.ring().dualQuota.isDual, true);
  h.advance(181000);
  await h.sync();
  assert.equal(h.calls.length, 1);
});

test('a manual query that confirms a single window does not immediately trigger a second request', async t => {
  const single = makeDualRaw(42, 81);
  single.groups[0].buckets.pop();
  const h = coldHud(t, { fetch: () => single });
  assert.equal((await h.hud.refreshQuotaManually(h.card, null, 'active')).ok, true);
  await h.sync();
  assert.equal(h.ring().pctRound, 42);
  assert.deepEqual(h.calls, [true]);
});
