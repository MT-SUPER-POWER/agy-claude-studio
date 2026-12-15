import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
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
