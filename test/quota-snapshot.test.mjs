import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const cfg = { ...cdp.DEFAULT_CONFIG, homeLayout: 'off', mascot: 'off', quotaAutoWarmup: true };
const status = principal => ({
  userId: principal,
  cascadeModelConfigData: { clientModelConfigs: [{
    label: 'Gemini 4 Neon (High)', modelId: 'neon', quotaInfo: { remainingFraction: 0.8 },
  }] },
});
function dual(pct = 64) {
  return { response: { groups: [{
    displayName: 'Gemini', untrusted: 'discard-me',
    buckets: [
      { window: '5h', remaining: { case: 'remainingFraction', value: pct / 100 } },
      { window: 'weekly', remainingPct: 82 },
    ],
  }] } };
}
function tempCache(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-quota-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'quota-cache.json');
}

function bridge(sandbox, quotaCacheFile, config = () => cfg) {
  const events = new Map();
  const page = { type: 'page', url: sandbox.location.href, webSocketDebuggerUrl: 'fixture', title: 'Antigravity' };
  const session = {
    on: (name, cb) => events.set(name, cb),
    send: async (method, params) => {
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: 'main', loaderId: 'loader', url: sandbox.location.href } } };
      }
      assert.equal(method, 'Runtime.evaluate');
      assert.equal(params.uniqueContextId, 'world');
      const value = vm.runInNewContext(params.expression, sandbox);
      return { result: { value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) } };
    },
  };
  const trustedSource = cdp.trackBindingSource(session, page);
  events.get('Runtime.executionContextCreated')({ context: {
    id: 3, uniqueId: 'world', auxData: { isDefault: true, frameId: 'main' },
  } });
  return (msg, executionContextId = 3) => cdp.handleQuotaCacheBinding({
    msg, session, executionContextId, trustedSource, enabled: () => true, config, quotaCacheFile,
  });
}

test('quota snapshot sanitization enforces actual dual coverage, expiry, bounds and allowlist', () => {
  const now = Date.now();
  const snapshot = {
    v: 1, fetchedAt: now - 1000, expiresAt: now + 90_000_000, principal: 'private',
    raw: dual(), extra: 'discard-me',
  };
  const clean = usageCore.sanitizeQuotaSnapshot(snapshot, now);
  assert.deepEqual(clean.dualPools, ['Gemini']);
  assert.equal(clean.expiresAt, snapshot.fetchedAt + 6 * 3600 * 1000);
  assert.doesNotMatch(JSON.stringify(clean), /private|discard-me/);
  assert.equal(usageCore.sanitizeQuotaSnapshot({ ...snapshot, fetchedAt: now + 1 }, now), null);
  assert.equal(usageCore.sanitizeQuotaSnapshot({ ...snapshot, expiresAt: now }, now), null);
  assert.equal(usageCore.sanitizeQuotaSnapshot({ ...snapshot, raw: dual(101) }, now), null);
  const bucket = snapshot.raw.response.groups[0].buckets[0];
  bucket.resetTime = { seconds: BigInt(Math.floor(now / 1000)) };
  assert.equal(usageCore.sanitizeQuotaSnapshot(snapshot, now), null);
});

test('bridge checks the current document, account, config and freshness before serving a bounded snapshot', async t => {
  const file = tempCache(t);
  let request, reply, activeConfig = cfg;
  const url = 'http://127.0.0.1:5020/';
  const sandbox = { location: { href: url }, window: { __agClaudeStudio: {
    getQuotaCacheRequest: () => request,
    onQuotaCacheResult: result => { reply = result; },
  } } };
  const send = bridge(sandbox, file, () => activeConfig);
  const msg = { requestId: 'quota-1', action: 'quotaCache', principal: 'not-authority', path: '/ignored' };
  const now = Date.now();
  const snapshot = { v: 1, fetchedAt: now - 5000, expiresAt: now + 900000, raw: dual() };
  request = { mode: 'save', principal: 'account-A', snapshot };
  await send(msg, 100);
  sandbox.location.href = url + 'preview/untrusted';
  await send(msg);
  sandbox.location.href = url;
  activeConfig = { ...cfg, quotaAutoWarmup: false };
  await send(msg);
  activeConfig = { ...cfg, usageStatsEnabled: false };
  await send(msg);
  assert.equal(fs.existsSync(file), false);
  activeConfig = cfg;
  await send(msg);
  assert.equal(reply?.ok, true);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /account-A|discard-me|not-authority/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  request.snapshot = { ...snapshot, fetchedAt: now - 30000, raw: dual(11) };
  await send(msg);
  request = { mode: 'load', principal: 'account-B' };
  await send(msg);
  assert.equal(reply.snapshot, null);
  request.principal = 'account-A';
  await send(msg);
  assert.equal(reply.snapshot.raw.groups[0].buckets[0].remainingPct, 64);
  assert.deepEqual(Array.from(reply.snapshot.dualPools), ['Gemini']);
  const claude = { ...dual(27).response.groups[0], displayName: 'Claude' };
  const saveGroups = async (groups, fetchedAt) => {
    request = { mode: 'save', principal: 'account-A', snapshot: { ...snapshot, fetchedAt, raw: { groups } } };
    await send(msg);
    request = { mode: 'load', principal: 'account-A' };
    await send(msg);
    return Array.from(reply.snapshot.dualPools);
  };
  assert.deepEqual(await saveGroups([claude], now - 4000), ['Claude'], 'switch to an unrelated provider');
  assert.deepEqual(await saveGroups([claude, ...dual().response.groups], now - 3000), ['Claude', 'Gemini']);
  assert.deepEqual(await saveGroups([claude], now - 2000), ['Claude', 'Gemini'], 'reject a strict subset');
  request.mode = 'clear';
  activeConfig = { ...cfg, quotaAutoWarmup: false };
  await send(msg);
  activeConfig = cfg;
  request.mode = 'load';
  await send(msg);
  assert.equal(reply.snapshot, null);
});

test('a new renderer on a different origin restores only its own quota, independent of Studio Home', async t => {
  const file = tempCache(t);
  const time = Date.now() - 30000;
  let port = 5060;
  async function mount(principal, pct, delta) {
    const env = createPassiveQuotaSandbox({
      initialStoreState: { userStatus: status(principal), modelQuotaApi: { queries: {} } },
      onManualQuotaFetch: () => dual(pct),
    });
    const w = env.sandbox;
    env.advanceTimeMs(time - w.Date.now() + delta);
    w.location.href = 'http://127.0.0.1:' + (++port) + w.location.pathname;
    const send = bridge(w, file);
    const inflight = [];
    w[cdp.SETTING_BINDING] = payload => {
      const msg = JSON.parse(payload);
      if (msg.action === 'quotaCache') inflight.push(send(msg));
    };
    try {
      assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), w).status, 'ok');
      const ring = () => env.footer.querySelector('.ag-cs-context-ring');
      const end = Date.now() + 5000;
      while (!ring()?.hasAttribute('data-ring-dual') && Date.now() < end) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      await Promise.all(inflight);
      assert.ok(ring()?.hasAttribute('data-ring-dual'));
      assert.ok(inflight.length, 'binding should have been used');
      assert.equal(w.localStorage.getItem('ag_cs_dual_quota_snapshot_v1'), null);
      return { calls: env.getQuotaRpcCalls(), text: ring().textContent, origin: w.__agClaudeStudio.getState().quotaSnapshotOrigin };
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, w);
      assert.equal(env.getStoreSubscribersCount(), 0);
      assert.equal(env.getIntervals().size, 0);
      env.cleanup();
    }
  }
  assert.deepEqual(await mount('account-A', 64, 0), { calls: 1, text: '64%', origin: 'warmup' });
  assert.deepEqual(await mount('account-B', 32, 5000), { calls: 1, text: '32%', origin: 'warmup' });
  assert.deepEqual(await mount('account-A', 9, 10000), { calls: 0, text: '64%', origin: 'persisted' });
  assert.deepEqual(await mount('account-B', 9, 15000), { calls: 0, text: '32%', origin: 'persisted' });
});
