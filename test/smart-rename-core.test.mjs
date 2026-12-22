import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import core from '../src/smart-rename-core.js';
import { getLiveTasksApi } from '../sidecars/studio/server/live-tasks.mjs';
import { createManualRunHandler, drainQueuedRenames, isInternalStop, pruneRenameFiles, recoverSmartRenameTemps,
  renameConversation, runAutoRename } from '../sidecars/studio/server/smart-rename.mjs';
import { dispatchStop } from '../scripts/notify-stop.mjs';

const user = text => ({ status: 'CORTEX_STEP_STATUS_DONE', metadata: { source: 'CORTEX_STEP_SOURCE_USER_EXPLICIT' },
  type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text }] } });
const assistant = response => ({ status: 'CORTEX_STEP_STATUS_DONE',
  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response, stopReason: 'STOP_REASON_STOP_PATTERN' } });
const good = data => ({ ok: true, data });
function fixture(t) {
  const dataDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-title-')));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const cid = randomUUID(), tmp = randomUUID();
  const conv = { id: cid, state: { runState: 'RUN_STATE_IDLE' }, metadata: {}, annotations: { pinned: true } };
  const temp = { id: tmp, state: { runState: 'RUN_STATE_IDLE' }, metadata: {} };
  const steps = [user('你好'), assistant('你好'), user('修复登录问题'), assistant('已经修复')];
  const generated = [user('generate'), assistant('「修复登录」')];
  const stop = { conversationId: cid, fullyIdle: true, terminationReason: 'NO_TOOL_CALL' };
  const calls = [];
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5555', ANTIGRAVITY_CSRF_TOKEN: 'fixture' };
  const opts = { env, dataDir, stopTime: 1700000001000, pollMs: 1, enabled: () => true, menuEnabled: () => true,
    async callConv(method, body, options) {
      assert.ok(options.timeoutMs > 0);
      calls.push([method, body]);
      if (method === 'GetConversation') return good(body.conversationId === cid ? conv : temp);
      if (method === 'CreateConversation') {
        assert.equal(body.model, 'flash_lite');
        temp.metadata.tags = body.tags;
        generated[0] = user(body.prompt[0].text);
        return good({ conversation: temp });
      }
      assert.equal(method, 'DeleteConversation');
      assert.equal(body.conversationId, tmp);
      return good({});
    },
    async callLs(method, body) {
      if (method === 'UpdateConversationAnnotations') {
        calls.push([method, body]);
        assert.equal(body.cascadeId, cid);
        assert.equal(body.mergeAnnotations, true);
        assert.deepEqual(Object.keys(body.annotations), ['title']);
        Object.assign(conv.annotations, body.annotations);
        return good({});
      }
      if (method === 'GetAllCascadeTrajectories') {
        const info = length => ({ stepCount: length, trajectoryId: cid, lastUserInputTime: { seconds: '1700000000', nanos: 500000000 }, status: 'CASCADE_RUN_STATUS_IDLE',
          latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL' });
        return good({ trajectorySummaries: { [cid]: info(steps.length), [tmp]: info(generated.length) } });
      }
      assert.equal(method, 'GetCascadeTrajectorySteps');
      return good({ steps: (body.cascadeId === cid ? steps : generated).slice(body.stepOffset) });
    },
  };
  return { cid, tmp, conv, temp, steps, generated, calls, stop, opts,
    run: overrides => renameConversation({ conversationId: cid }, { ...opts, ...overrides }) };
}

test('only explicit turns, completed answers and the bounded recent topic enter the title prompt', () => {
  const input = user('更新登录页');
  assert.deepEqual(core.summarize([user('你好'), assistant('好'), input, assistant('已更新')]).turns, 1);
  assert.equal(core.summarize([input]).completed, false);
  assert.equal(core.summarize([{ ...input, metadata: { source: 'SYSTEM' } }]).turns, 0);
  const digest = core.summarize(Array.from({ length: 85 }, () => [input, assistant('甲'.repeat(300))]).flat()).digest;
  assert.ok(digest.length <= 750);
  assert.equal(core.cleanGeneratedTitle('「修复登录」'), '修复登录');
  assert.equal(core.cleanGeneratedTitle('【功能】「修复登录」！'), '修复登录');
  assert.equal(core.cleanGeneratedTitle('探索 SandboxiePlus'), '探索 SandboxiePlus');
  assert.equal(core.cleanGeneratedTitle('甲'.repeat(60)).length, 48);
});

test('shared Stop eligibility excludes idle=false, errors, children and internal metadata', () => {
  const stop = { conversation_id: randomUUID(), terminationReason: 'NO_TOOL_CALL' };
  assert.equal(core.isNormalStop({ ...stop, lastUserInput: core.TEMP_TAG }), true);
  for (const patch of [{ fullyIdle: false }, { error: 'error' }, { terminationReason: 'USER_CANCELED' },
    { trajectoryMetadata: { subagentSpec: { typeName: 'worker' } } }, { metadata: { tags: [core.TEMP_TAG] } }]) {
    assert.equal(core.isNormalStop({ ...stop, ...patch }), false);
  }
});

test('a partial settings save creates missing settings and preserves unreadable existing bytes', t => {
  const { opts } = fixture(t);
  const settings = path.join(opts.dataDir, 'smart-rename.json');
  assert.deepEqual(core.readConfig(opts.dataDir, { strict: true }), { autoMode: 'off', promptPreset: 'verb', customPrompt: '' });
  assert.equal(core.saveConfig(opts.dataDir, { promptPreset: 'custom', customPrompt: 'Local title style' }).ok, true);
  assert.deepEqual(core.saveConfig(opts.dataDir, { autoMode: 'turn2' }).config,
    { autoMode: 'turn2', promptPreset: 'custom', customPrompt: 'Local title style' });
  fs.writeFileSync(settings, '{"autoMode":');
  assert.throws(() => core.readConfig(opts.dataDir, { strict: true }), /Could not read rename settings/);
  assert.deepEqual(core.saveConfig(opts.dataDir, { autoMode: 'off' }), { ok: false, reason: 'storage_unavailable' });
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"autoMode":');
});

test('early internal Stop without payload tags and late Stop after deletion never reach either branch', async t => {
  const f = fixture(t);
  let pushes = 0, jobs = 0;
  const send = event => dispatchStop(event, f.opts.dataDir, {
    internal: e => isInternalStop(e, { ...f.opts, callConv: async () => good(f.temp) }),
    notification: () => pushes++, autoRename: () => jobs++,
  });
  const result = await f.run({ callConv: async (...args) => {
    const res = await f.opts.callConv(...args);
    if (args[0] === 'CreateConversation') await send({ ...f.stop, conversationId: f.tmp });
    return res;
  } });
  assert.deepEqual(result, { ok: true, title: '修复登录' });
  await send({ ...f.stop, conversationId: f.tmp });
  assert.equal(f.conv.annotations.pinned, true);
  assert.deepEqual([pushes, jobs], [0, 0]);
  await send(f.stop);
  assert.deepEqual([pushes, jobs], [1, 1]);
  for (const broken of ['notification', 'autoRename']) {
    let other = 0;
    await dispatchStop(f.stop, f.opts.dataDir, { notification: () => other++, autoRename: () => other++,
      [broken]: () => { throw Error('unavailable'); } });
    assert.equal(other, 1);
  }
  await dispatchStop(f.stop, f.opts.dataDir, { internal: () => { throw Error('probe failed'); },
    notification: () => pushes++, autoRename: () => jobs++ });
  assert.deepEqual([pushes, jobs], [2, 1]);
});

test('auto matches exactly the selected completed turn and deduplicates later Stops', async t => {
  const f = fixture(t);
  core.saveConfig(f.opts.dataDir, 'turn2');
  assert.equal((await f.run({ autoMode: 'turn2' })).reason, 'wrong_turn');
  f.steps.push(user('更新构建'), assistant('更新完成'));
  core.saveConfig(f.opts.dataDir, 'turn1');
  assert.equal((await f.run({ autoMode: 'turn1' })).reason, 'wrong_turn');
  core.saveConfig(f.opts.dataDir, 'turn2');
  assert.ok((await f.run({ autoMode: 'turn2' })).ok);
  delete f.conv.annotations.title;
  assert.equal((await f.run({ autoMode: 'turn2' })).reason, 'already_renamed');
});

test('auto skips unprovable history, unfinished turns and child conversations', async t => {
  const f = fixture(t);
  core.saveConfig(f.opts.dataDir, 'turn1');
  f.conv.metadata.subagentSpec = { typeName: 'worker' };
  assert.equal((await f.run({ autoMode: 'turn1' })).reason, 'subagent');
  delete f.conv.metadata.subagentSpec;
  f.steps.push(user('继续修复'));
  assert.equal((await f.run({ autoMode: 'turn1' })).reason, 'wrong_turn');
  f.steps.push(...Array(96).fill(assistant('旧内容')));
  assert.equal((await f.run({ autoMode: 'turn1' })).reason, 'wrong_turn');
  assert.ok(!f.calls.some(([m]) => m === 'CreateConversation'));
});

for (const change of ['title_changed', 'disabled', 'wrong_turn']) {
  test('rechecks automatic commit for ' + change, async t => {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    let mutated = false;
    const r = await f.run({
      autoMode: 'turn1',
      callConv: async (...args) => {
        const res = await f.opts.callConv(...args);
        if (args[0] === 'CreateConversation' && !mutated) {
          mutated = true;
          if (change === 'title_changed') f.conv.annotations.title = '手动标题';
          else if (change === 'disabled') core.saveConfig(f.opts.dataDir, 'off');
          else f.steps.push(user('新一轮'));
        }
        return res;
      },
    });
    assert.equal(r.reason, change);
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
    assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
  });
}

test('a separate process cannot claim the same host and CID while the manual request holds it', async t => {
  const f = fixture(t);
  const r = await f.run({ confirm: async () => {
    const script = "import {renameConversation as run} from './sidecars/studio/server/smart-rename.mjs';" +
      "console.log((await run({conversationId:process.argv[1]}, {dataDir:process.argv[2],enabled:()=>true,menuEnabled:()=>true})).reason)";
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, f.cid, f.opts.dataDir],
      { env: { ...process.env, ...f.opts.env, AGY_CLAUDE_STUDIO_PLUGIN_DATA: f.opts.dataDir,
        AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: path.join(f.opts.dataDir, 'host.json') }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), 'busy');
  } });
  assert.equal(r.ok, true);
});

test('only a completed final response may be committed, cleanup failure is reported independently', async t => {
  const f = fixture(t);
  f.generated.at(-1).status = 'CORTEX_STEP_STATUS_RUNNING';
  assert.equal((await f.run({ waitMs: 40 })).reason, 'timeout');
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  f.generated.at(-1).status = 'CORTEX_STEP_STATUS_DONE';
  const result = await f.run({ callConv: (...args) => args[0] === 'DeleteConversation' ?
    { ok: false } : f.opts.callConv(...args) });
  assert.deepEqual(result, { ok: true, title: '修复登录', cleanupFailed: true });
});

test('unverified creates and a source CID returned as the temporary ID are never deleted', async t => {
  const f = fixture(t);
  for (const id of [f.tmp, f.cid]) {
    const result = await f.run({ callConv: (m, body, opts) => m === 'CreateConversation' ?
      good({ conversation: { id, metadata: { tags: id === f.cid ? body.tags : [] } } }) : f.opts.callConv(m, body, opts) });
    assert.equal(result.reason, 'unverified_temp');
    assert.ok(!f.calls.some(([m]) => m === 'DeleteConversation'));
  }
});

test('authenticated route accepts only request ID and CID and requires both live window confirmations', async t => {
  const f = fixture(t);
  const run = createManualRunHandler((data, options) => renameConversation(data, { ...f.opts, ...options }));
  const body = { requestId: randomUUID(), conversationId: f.cid };
  assert.equal((await run({ ...body, transcriptPath: 'other' })).reason, 'invalid_request');
  const pre = await run(body);
  assert.ok(pre.confirm);
  assert.ok(!f.calls.some(([m]) => m === 'CreateConversation'));
  assert.equal((await run({ conversationId: f.tmp, requestId: pre.confirm })).reason, 'invalid_request');
  const commit = await run({ ...body, requestId: pre.confirm });
  assert.ok(commit.confirm);
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  assert.equal((await run({ ...body, requestId: pre.confirm })).reason, 'expired');
  assert.equal((await run({ ...body, requestId: commit.confirm })).ok, true);
});

test('untagged Stops without LS credentials wait for a pending create to identify its CID', async t => {
  const f = fixture(t);
  let early, ordinary;
  const check = conversationId => isInternalStop({ conversationId }, { dataDir: f.opts.dataDir, env: {} });
  const r = await f.run({ callConv: async (...args) => {
    const result = await f.opts.callConv(...args);
    if (args[0] === 'CreateConversation') {
      early = check(f.tmp);
      ordinary = check(randomUUID());
    }
    return result;
  } });
  assert.equal(r.ok, true);
  assert.equal(await early, true);
  assert.equal(await ordinary, false);
});

test('a rejected create leaves ordinary notifications available without host credentials', async t => {
  const f = fixture(t);
  const result = await f.run({ callConv: (...args) => args[0] === 'CreateConversation' ?
    { ok: false, reason: 'http_403' } : f.opts.callConv(...args) });
  assert.equal(result.reason, 'host_unavailable');
  assert.equal(await isInternalStop({ conversationId: randomUUID() }, { env: {}, dataDir: f.opts.dataDir }), false);
});

test('unresolved Stops stay ineligible for automatic writes until the cleanup intent expires', async t => {
  const f = fixture(t);
  await f.run({ callConv: (m, body, opts) => m === 'CreateConversation' ?
    { ok: false, reason: 'timeout' } : f.opts.callConv(m, body, opts) });
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  const [name] = fs.readdirSync(dir);
  const file = path.join(dir, name);
  const event = { conversationId: randomUUID() };
  const options = { env: {}, dataDir: f.opts.dataDir, waitMs: 0 };
  assert.equal(await isInternalStop(event, options), null);
  assert.equal(fs.existsSync(file), true);
  const stale = new Date(Date.now() - 25 * 3600_000);
  fs.utimesSync(file, stale, stale);
  assert.equal(await isInternalStop(event, options), false);
  assert.equal(fs.existsSync(file), false);
});

test('the Stop process acknowledges before a detached worker resolves a pending create', async t => {
  const f = fixture(t);
  const other = fixture(t);
  core.saveConfig(f.opts.dataDir, 'turn1');
  await other.run({ dataDir: f.opts.dataDir, callConv: (m, body, opts) => m === 'CreateConversation' ?
    { ok: false, reason: 'timeout' } : other.opts.callConv(m, body, opts) });
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  const [name] = fs.readdirSync(dir);
  const diagnostic = path.join(f.opts.dataDir, 'smart-rename-last-error.json');
  const queued = path.join(f.opts.dataDir, 'smart-rename', 'pending', '0.json');
  const started = Date.now();
  const foreground = spawnSync(process.execPath, ['scripts/notify-stop.mjs'], {
    input: JSON.stringify({ ...f.stop, transcriptPath: 'private-transcript' }), encoding: 'utf8',
    env: { ...process.env, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: f.opts.dataDir,
      ANTIGRAVITY_LS_ADDRESS: '', ANTIGRAVITY_CSRF_TOKEN: '' },
    timeout: 5000,
  });
  assert.equal(foreground.status, 0, foreground.stderr);
  assert.deepEqual(JSON.parse(foreground.stdout), {});
  assert.equal(fs.existsSync(diagnostic), false);
  assert.equal(fs.existsSync(queued), false);
  fs.unlinkSync(path.join(dir, name));
  const deadline = Date.now() + 5000;
  while (!fs.existsSync(queued) && Date.now() < deadline) await delay(25);
  const event = JSON.parse(fs.readFileSync(queued, 'utf8'));
  assert.ok(event.stopTime >= started && event.stopTime <= Date.now());
  assert.deepEqual(event, { conversationId: f.cid, autoMode: 'turn1', stopTime: event.stopTime });
  assert.equal(fs.existsSync(diagnostic), false);
  await drainQueuedRenames(f.opts);
  assert.equal(f.conv.annotations.title, '修复登录');
  assert.equal(fs.existsSync(queued), false);
});

test('rename worker queues only public metadata for either missing value and uses complete LS env directly', t => {
  const { cid, opts: { dataDir } } = fixture(t);
  core.saveConfig(dataDir, 'turn1');
  const stopTime = Date.now();
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  const diagnostic = path.join(dataDir, 'smart-rename-last-error.json');
  function worker(address, token) {
    const result = spawnSync(process.execPath, ['scripts/notify-stop.mjs', '--rename', cid, 'turn1', String(stopTime)], {
      env: { ...process.env, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: dataDir,
        AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: path.join(dataDir, 'host.json'),
        ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token },
      encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout + result.stderr, '');
  }
  worker('', 'private-fixture-token');
  worker('test.invalid', '');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['0.json', '1.json']);
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { conversationId: cid, autoMode: 'turn1', stopTime });
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
  assert.equal(fs.existsSync(diagnostic), false);
  // The transport rejects test.invalid without contacting a real server.
  worker('test.invalid', 'private-fixture-token');
  assert.equal(JSON.parse(fs.readFileSync(diagnostic)).reason, 'host_unavailable');
  assert.equal(fs.readdirSync(dir).length, 2);
});

test('queued Stops respect current settings, internal IDs, host dedupe and diagnostic filtering', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  const enqueue = () => runAutoRename({ conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() }, { dataDir, env: {} });
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  await enqueue();
  await drainQueuedRenames({ dataDir, env: {} });
  await drainQueuedRenames({ ...f.opts, ready: () => false });
  assert.equal(fs.readdirSync(dir).length, 1);
  core.saveConfig(dataDir, 'turn2');
  await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  core.saveConfig(dataDir, 'turn1');
  await enqueue();
  await drainQueuedRenames({ ...f.opts, enabled: () => false });
  assert.deepEqual(fs.readdirSync(dir), []);
  await enqueue();
  const marker = core.internalIdentityFile(dataDir, f.cid);
  fs.writeFileSync(marker, '');
  await drainQueuedRenames(f.opts);
  assert.deepEqual(f.calls, []);
  fs.unlinkSync(marker);
  await enqueue();
  await drainQueuedRenames({ ...f.opts, callConv: async () => ({ ok: false, reason: 'timeout' }) });
  const error = JSON.parse(fs.readFileSync(path.join(dataDir, 'smart-rename-last-error.json')));
  assert.deepEqual(error, { reason: 'timeout', time: error.time });
  assert.ok(Number.isSafeInteger(error.time));
  await enqueue();
  await enqueue();
  await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(f.calls.filter(([m]) => m === 'CreateConversation').length, 1);
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
  assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
});

test('queue rejects bad IDs, modes and timestamps, drops invalid files, and prunes only owned stale entries', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  const event = { conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() };
  const invalid = [{ conversationId: '../invalid' }, { autoMode: 'off' }, { autoMode: null },
    { stopTime: '123' }, { stopTime: event.stopTime + 60_000 }, { stopTime: event.stopTime - 300_000 },
    { stopTime: event.stopTime - 0.5 }].map(patch => ({ ...event, ...patch }));
  for (const item of invalid) await runAutoRename(item, { dataDir, env: {} });
  assert.equal(fs.existsSync(dir), false);
  fs.mkdirSync(dir, { recursive: true });
  const malformed = [...invalid, { ...event, extra: true }, null].map(item => JSON.stringify(item));
  malformed.push('{', JSON.stringify(event) + ' '.repeat(256));
  malformed.forEach((raw, i) => fs.writeFileSync(path.join(dir, i + '.json'), raw));
  for (let i = 0; i < malformed.length; i += 4) await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(f.calls, []);
  const old = new Date(Date.now() - 310_000);
  for (const name of ['0.json', randomUUID() + '.running', randomUUID() + '.tmp', 'notes.json']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '');
    fs.utimesSync(file, old, old);
  }
  fs.writeFileSync(path.join(dir, '1.json'), JSON.stringify(event));
  pruneRenameFiles(dataDir);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['1.json', 'notes.json']);
});

test('queue never consumes linked data or follows a redirected pending directory', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const event = { conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() };
  const other = fixture(t).opts.dataDir;
  const target = path.join(other, '0.json');
  fs.writeFileSync(target, JSON.stringify(event));
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });
  fs.linkSync(target, path.join(dir, '0.json'));
  await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  const redirected = fixture(t).opts.dataDir;
  core.saveConfig(redirected, 'turn1');
  fs.mkdirSync(path.join(redirected, 'smart-rename'));
  fs.symlinkSync(other, path.join(redirected, 'smart-rename', 'pending'), 'junction');
  await runAutoRename(event, { dataDir: redirected, env: {} });
  await drainQueuedRenames({ ...f.opts, dataDir: redirected });
  pruneRenameFiles(redirected, Date.now() + 600_000);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(fs.readdirSync(other), ['0.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(target)), event);
});

test('queue is bounded and a second poll cannot enter while a batch is awaiting the host', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  for (let i = 0; i < 33; i++) {
    await runAutoRename({ conversationId: randomUUID(), autoMode: 'turn1', stopTime: Date.now() }, { dataDir, env: {} });
  }
  assert.equal(fs.readdirSync(dir).length, 32);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'smart-rename-last-error.json'))).reason, 'queue_full');
  let calls = 0;
  const opts = { ...f.opts, async callConv() {
    if (++calls === 1) await drainQueuedRenames(opts);
    return { ok: false, reason: 'timeout' };
  } };
  await drainQueuedRenames(opts);
  assert.equal(calls, 4);
  assert.equal(fs.readdirSync(dir).length, 28);
});

test('foreign host http_404 requeues the event without losing it or polluting diagnostics, and skips re-claiming', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const stopTime = Date.now();
  await runAutoRename({ conversationId: f.cid, autoMode: 'turn1', stopTime }, { dataDir, env: {} });
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  const diagnostic = path.join(dataDir, 'smart-rename-last-error.json');

  // Host B polls first, gets http_404 from GetConversation -> must preserve the event for Host A.
  let hostBCalls = 0;
  const hostBEnv = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:49999', ANTIGRAVITY_CSRF_TOKEN: 'tok-b' };
  await drainQueuedRenames({
    ...f.opts,
    env: hostBEnv,
    async callConv(method) {
      hostBCalls++;
      if (method === 'GetConversation') return { ok: false, reason: 'http_404' };
      return { ok: false, reason: 'unexpected' };
    },
  });
  assert.equal(hostBCalls, 1);
  assert.equal(fs.readdirSync(dir).length, 1, 'event must remain queued after foreign host 404');
  assert.equal(fs.existsSync(diagnostic), false, 'foreign host 404 must not write diagnostic error');

  // Host B polls again immediately -> skips the inode without issuing another RPC.
  await drainQueuedRenames({
    ...f.opts,
    env: hostBEnv,
    async callConv() {
      hostBCalls++;
      return { ok: false, reason: 'http_404' };
    },
  });
  assert.equal(hostBCalls, 1, 'Host B must not thrash the same foreign-host queue entry');

  // Host A (owning the conversation) polls next and completes the rename.
  await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
});

test('queue waits through brief publisher unlink delay (>50ms) and hands back events if ready turns false after claim', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });

  // Simulate a publisher whose temp hard-link unlink is delayed by 110ms.
  const event = { conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() };
  const tmpLink = path.join(dir, randomUUID() + '.tmp');
  fs.writeFileSync(tmpLink, JSON.stringify(event), { mode: 0o600 });
  fs.linkSync(tmpLink, path.join(dir, '0.json'));
  const unlinkTimer = setTimeout(() => { try { fs.unlinkSync(tmpLink); } catch {} }, 110);
  try {
    await drainQueuedRenames(f.opts);
  } finally {
    clearTimeout(unlinkTimer);
    try { fs.unlinkSync(tmpLink); } catch {}
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);

  // Simulate ready() turning false after claim before any host RPC runs: event must be returned safely.
  const cid2 = randomUUID();
  await runAutoRename({ conversationId: cid2, autoMode: 'turn1', stopTime: Date.now() }, { dataDir, env: {} });
  let readyChecks = 0;
  let hostTouched = false;
  await drainQueuedRenames({
    ...f.opts,
    ready: () => ++readyChecks <= 2,
    async callConv() { hostTouched = true; return { ok: false, reason: 'unexpected' }; },
  });
  assert.equal(hostTouched, false);
  assert.equal(fs.readdirSync(dir).length, 1, 'claimed event must be handed back when shutdown begins pre-RPC');
});

test('unclaimable leading slots do not starve later queued events in the same batch', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(dir, i + '.json'), JSON.stringify({ conversationId: randomUUID(), autoMode: 'turn1', stopTime: Date.now() }));
  }
  fs.writeFileSync(path.join(dir, '4.json'), JSON.stringify({ conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() }));
  const origRename = fs.promises.rename;
  fs.promises.rename = async (src, dst) => {
    if (/[\\/][0-3]\.json$/.test(src)) {
      const err = new Error('EBUSY');
      err.code = 'EBUSY';
      throw err;
    }
    return origRename(src, dst);
  };
  try {
    await drainQueuedRenames(f.opts);
  } finally {
    fs.promises.rename = origRename;
  }
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
  assert.equal(fs.existsSync(path.join(dir, '4.json')), false);
});

test('pruneRenameFiles claims fixed queue slots atomically and never leaves .pruning files behind', t => {
  const { cid, opts: { dataDir } } = fixture(t);
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const staleSlot = path.join(dir, '0.json');
  const freshSlot = path.join(dir, '1.json');
  const stalePruning = path.join(dir, randomUUID() + '.pruning');
  fs.writeFileSync(staleSlot, JSON.stringify({ conversationId: cid, autoMode: 'turn1', stopTime: now - 400_000 }));
  fs.writeFileSync(freshSlot, JSON.stringify({ conversationId: cid, autoMode: 'turn1', stopTime: now }));
  fs.writeFileSync(stalePruning, '');
  const oldTime = new Date(now - 400_000);
  fs.utimesSync(staleSlot, oldTime, oldTime);
  fs.utimesSync(stalePruning, oldTime, oldTime);
  pruneRenameFiles(dataDir, now);
  assert.deepEqual(fs.readdirSync(dir), ['1.json']);
});

test('two foreign hosts alternating on 4 unknown slots do not starve the 5th valid event (stable event backoff)', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });
  const stopTime = Date.now();
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(dir, i + '.json'), JSON.stringify({ conversationId: randomUUID(), autoMode: 'turn1', stopTime }));
  }
  fs.writeFileSync(path.join(dir, '4.json'), JSON.stringify({ conversationId: f.cid, autoMode: 'turn1', stopTime }));

  const hostBEnv = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:49998', ANTIGRAVITY_CSRF_TOKEN: 'tok-b2' };
  const hostAOpts = {
    ...f.opts,
    async callConv(method, body, options) {
      if (method === 'GetConversation' && body?.conversationId !== f.cid && body?.conversationId !== f.tmp) {
        return { ok: false, reason: 'http_404' };
      }
      return f.opts.callConv(method, body, options);
    },
  };
  let hostB404s = 0;
  const hostBOpts = {
    ...f.opts,
    env: hostBEnv,
    async callConv(method) {
      if (method === 'GetConversation') hostB404s++;
      return { ok: false, reason: 'http_404' };
    },
  };

  // Host A and Host B alternate polling; Host A must finish f.cid on its second poll at latest without thrashing.
  await drainQueuedRenames(hostAOpts);
  await drainQueuedRenames(hostBOpts);
  await drainQueuedRenames(hostAOpts);
  await drainQueuedRenames(hostBOpts);
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
  assert.ok(hostB404s <= 5, `expected bounded Host B probes, got ${hostB404s}`);
});

test('full queue during foreign-host 404 preserves sole copy as .retry and owning host consumes it', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  fs.mkdirSync(dir, { recursive: true });
  const stopTime = Date.now();
  fs.writeFileSync(path.join(dir, '0.json'), JSON.stringify({ conversationId: f.cid, autoMode: 'turn1', stopTime }));
  for (let i = 1; i < 32; i++) {
    fs.writeFileSync(path.join(dir, i + '.json'), JSON.stringify({ conversationId: randomUUID(), autoMode: 'turn1', stopTime }));
  }

  const hostBEnv = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:49997', ANTIGRAVITY_CSRF_TOKEN: 'tok-b3' };
  let filledVacatedSlot = false;
  for (let round = 0; round < 10 && !filledVacatedSlot; round++) {
    await drainQueuedRenames({
      ...f.opts,
      env: hostBEnv,
      async callConv(method, body) {
        if (!filledVacatedSlot && method === 'GetConversation' && body?.conversationId === f.cid) {
          filledVacatedSlot = true;
          // Another Stop fills the vacated slot while Host B is probing f.cid.
          await runAutoRename({ conversationId: randomUUID(), autoMode: 'turn1', stopTime }, { dataDir, env: {} });
        }
        return { ok: false, reason: 'http_404' };
      },
    });
  }
  assert.equal(filledVacatedSlot, true, 'Host B must probe f.cid deterministically');
  const afterB = fs.readdirSync(dir);
  const retryFile = afterB.find(name => /\.retry$/i.test(name) &&
    JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).conversationId === f.cid);
  assert.ok(retryFile, 'target event must be preserved as .retry with exact payload when all 32 slots are full');

  // Owning Host A drains and completes f.cid from the preserved .retry file.
  const hostAOpts = {
    ...f.opts,
    async callConv(method, body, options) {
      if (method === 'GetConversation' && body?.conversationId !== f.cid && body?.conversationId !== f.tmp) {
        return { ok: false, reason: 'http_404' };
      }
      return f.opts.callConv(method, body, options);
    },
  };
  for (let round = 0; round < 10 && f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length === 0; round++) {
    await drainQueuedRenames(hostAOpts);
  }
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
  assert.equal(fs.existsSync(path.join(dir, retryFile)), false);
  const remainingCids = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).conversationId);
  assert.equal(remainingCids.includes(f.cid), false, 'no duplicate copy of f.cid may remain queued');
});

test('read-only phase shutdown (including concurrent RPC failure) and transient read EBUSY preserve queued events', async t => {
  const f = fixture(t);
  const { dataDir } = f.opts;
  core.saveConfig(dataDir, 'turn1');
  const dir = path.join(dataDir, 'smart-rename', 'pending');
  await runAutoRename({ conversationId: f.cid, autoMode: 'turn1', stopTime: Date.now() }, { dataDir, env: {} });

  // 1. Shutdown occurs concurrently with a read-only RPC failure: must classify as interrupted and preserve.
  let alive = true;
  await drainQueuedRenames({
    ...f.opts,
    ready: () => alive,
    async callConv(method) {
      if (method === 'GetConversation') {
        alive = false;
        return { ok: false, reason: 'timeout' };
      }
      return { ok: false, reason: 'unexpected' };
    },
  });
  assert.equal(f.calls.filter(([m]) => m === 'CreateConversation').length, 0);
  assert.equal(fs.readdirSync(dir).length, 1, 'interrupted pre-write RPC failure must remain queued');

  // 2. Transient EBUSY when opening claimed `.running` file must preserve event as `.retry` and succeed next poll.
  const origOpen = fs.promises.open;
  let injectedEbusy = false;
  fs.promises.open = async (p, flags) => {
    if (!injectedEbusy && /\.running$/i.test(String(p))) {
      injectedEbusy = true;
      const err = new Error('EBUSY');
      err.code = 'EBUSY';
      throw err;
    }
    return origOpen(p, flags);
  };
  try {
    await drainQueuedRenames(f.opts);
  } finally {
    fs.promises.open = origOpen;
  }
  assert.equal(injectedEbusy, true);
  assert.equal(fs.readdirSync(dir).length, 1, 'transient EBUSY during claim read must preserve event');
  await drainQueuedRenames(f.opts);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(f.calls.filter(([m]) => m === 'UpdateConversationAnnotations').length, 1);
});

test('live tasks exclude proven temporary IDs across the list and summary sources', async t => {
  const f = fixture(t);
  const summaryTagged = randomUUID(), markerOnly = randomUUID();
  const identity = core.internalIdentityFile(f.opts.dataDir, markerOnly);
  fs.mkdirSync(path.dirname(identity));
  fs.writeFileSync(identity, '');
  const active = { status: 'CASCADE_RUN_STATUS_RUNNING' };
  const records = {
    GetAllCascadeTrajectories: { trajectorySummaries: {
      [f.cid]: active, [f.tmp]: active,
      [summaryTagged]: { ...active, trajectoryMetadata: { tags: [core.TEMP_TAG] } },
      [markerOnly]: active,
    } },
    ListConversations: { conversations: [
      f.conv, { ...f.temp, metadata: { tags: [core.TEMP_TAG] } }, { id: summaryTagged }, { id: markerOnly },
    ] },
  };
  const data = await getLiveTasksApi({
    ...f.opts, allowCdpFallback: false,
    fetchFn: async (url, req) => Response.json(JSON.parse(req.body).parentConversationId ? {} : records[url.split('/').at(-1)]),
  });
  assert.deepEqual(data.running.map(x => x.id), [f.cid]);
  assert.deepEqual(data.recent, []);
  assert.equal(data.totalCount, 1);
});

test('a generated answer after a tool call is discarded and the owned conversation is cleaned', async t => {
  const f = fixture(t);
  f.generated.splice(1, 0, { plannerResponse: { toolCalls: [{ name: 'sample' }] } });
  assert.deepEqual(await f.run(), { ok: false, reason: 'generation_failed' });
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
});

test('terminal status can arrive before the final trajectory step becomes visible', async t => {
  const f = fixture(t);
  let polls = 0;
  const result = await f.run({ callLs: async (method, body) => {
    if (body.cascadeId === f.tmp && !polls++) return good({ steps: [] });
    return f.opts.callLs(method, body);
  } });
  assert.ok(polls >= 2);
  assert.deepEqual(result, { ok: true, title: '修复登录' });
});

test('title cleanup retains technical spelling and excludes controls, emoji-only and symbol-only output', () => {
  for (const term of ['Node.js', 'C#', 'C++', 'v2.5.2-beta.1', '@scope/pkg']) {
    assert.equal(core.cleanGeneratedTitle('Title: “' + term + '”！'), term);
  }
  assert.equal(core.cleanGeneratedTitle('N\u202eode\u0000.\u2066js\u2069'), 'Node.js');
  assert.equal(core.cleanGeneratedTitle('[Node.js] v2.5.2-beta.1'), '[Node.js] v2.5.2-beta.1');
  for (const text of ['🚀🔥', '「」！？', '+@#$', '\u0001\u202b']) assert.equal(core.cleanGeneratedTitle(text), '');
  const input = user('检查引用');
  input.userInput.items.push({ text: 'private copy', chunk: { value: { scopeItem: {
    value: { path: '/private/file.js', content: 'sensitive data' },
  } } } });
  const { digest } = core.summarize([input, assistant('done')]);
  assert.match(digest, /检查引用 file\.js/);
  assert.doesNotMatch(digest, /sensitive|private/);
});

test('automatic rename checks parent indexes, children, title and turn identity before both writes', async t => {
  const f = fixture(t);
  core.saveConfig(f.opts.dataDir, 'turn1');
  for (const patch of [
    { isSideQuestion: true }, { hasRunningSubagents: true }, { hasActiveChildren: true },
    { notFullyIdle: true }, { fullyIdle: false }, { annotations: { title: 'user title' } },
    { lastUserInputTime: { seconds: '1700000001', nanos: 1000000 } },
    { lastUserInputTime: undefined }, { lastUserInputTime: 'invalid' },
    { parent: { sideQuestionCascadeIds: [f.cid] } }, { parent: { sideQuestionTitles: { [f.cid]: '' } } },
  ]) {
    for (const at of [1, 2]) {
      let phase = 0;
      f.calls.length = 0;
      const result = await f.run({
        autoMode: 'turn1',
        confirm: async () => { if (phase === 0) phase = 1; },
        callConv: async (...args) => {
          const res = await f.opts.callConv(...args);
          if (args[0] === 'CreateConversation') phase = 2;
          return res;
        },
        callLs: async (...args) => {
          const answer = await f.opts.callLs(...args);
          const index = answer.data.trajectorySummaries;
          if (index && phase >= at) {
            if (patch.parent) index[randomUUID()] = { annotations: patch.parent };
            else Object.assign(index[f.cid], patch);
          }
          return answer;
        },
      });
      assert.equal(result.ok, false, JSON.stringify(patch));
      assert.equal(f.calls.some(([m]) => m === 'CreateConversation'), at === 2);
      assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
    }
  }
  assert.equal((await f.run({ autoMode: 'turn1', stopTime: null })).reason, 'wrong_turn');
  let n = 0;
  const times = [1700000000500, '2023-11-14T22:13:20.500Z', { seconds: 1700000000, nanos: 500000000 }, 1700000000.5];
  assert.equal((await f.run({ autoMode: 'turn1', callLs: async (...args) => {
    const res = await f.opts.callLs(...args);
    const index = res.data.trajectorySummaries;
    if (index) index[f.cid].lastUserInputTime = times[n++ % 3];
    return res;
  } })).ok, true);
});

test('delayed create and a tag invisible on the first reads cannot escape the detached Stop dispatcher', async t => {
  const f = fixture(t);
  let stop, probes = 0, leaks = 0;
  const result = await f.run({ callConv: async (...args) => {
    if (args[0] === 'CreateConversation') {
      stop = dispatchStop({ conversationId: f.tmp }, f.opts.dataDir, {
        notification: () => leaks++, autoRename: () => leaks++,
        internal: event => isInternalStop(event, { ...f.opts, callConv: async () => {
          probes++;
          return good(f.temp);
        } }),
      });
      await delay(1950);
    }
    return f.opts.callConv(...args);
  } });
  await stop;
  assert.ok(result.ok && probes >= 2);
  assert.equal(leaks, 0);
});

async function loseReply(f) {
  const result = await f.run({ callConv: async (...args) => {
    const data = await f.opts.callConv(...args);
    return args[0] === 'CreateConversation' ? { ok: false, reason: 'timeout' } : data;
  } });
  assert.equal(result.reason, 'timeout');
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  const [name] = fs.readdirSync(dir);
  const raw = fs.readFileSync(path.join(dir, name), 'utf8');
  assert.equal(JSON.parse(raw).sourceId, f.cid);
  assert.doesNotMatch(raw, /修复|对话摘要|fixture/);
  return dir;
}

for (const recovery of ['tagged Stop', 'late host tag', 'startup', 'takeover', 'tag removed']) {
  test('lost CreateConversation reply recovery via ' + recovery, async t => {
    const f = fixture(t);
    const dir = await loseReply(f);
    const tags = f.temp.metadata.tags;
    if (recovery === 'takeover') f.generated.push(user('继续'));
    if (recovery === 'tag removed') f.temp.metadata.tags = [];
    if (recovery === 'startup') {
      const options = { ...f.opts, callConv: async (...args) => args[0] === 'ListConversations'
        ? good({ conversations: [f.conv, f.temp] }) : f.opts.callConv(...args) };
      await recoverSmartRenameTemps(options);
      await recoverSmartRenameTemps(options);
    } else {
      let tries = 0;
      const late = recovery === 'late host tag';
      assert.equal(await isInternalStop({ conversationId: f.tmp, tags: late ? [] : [tags[1]] }, {
        ...f.opts, callConv: async (...args) => late && tries++ === 0 ? good({ id: f.tmp }) : f.opts.callConv(...args),
      }), true);
    }
    const deletable = !['takeover', 'tag removed'].includes(recovery);
    assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, Number(deletable));
    assert.equal(fs.readdirSync(dir).length, Number(recovery === 'tag removed'));
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  });
}

test('an unresolved overlapping Stop may notify but cannot enter auto rename', async t => {
  const f = fixture(t);
  await loseReply(f);
  let jobs = 0, alerts = 0;
  await dispatchStop({ conversationId: randomUUID() }, f.opts.dataDir, {
    internal: event => isInternalStop(event, { env: {}, dataDir: f.opts.dataDir, waitMs: 0 }),
    notification: () => alerts++, autoRename: () => jobs++,
  });
  assert.deepEqual([alerts, jobs], [1, 0]);
});

test('prompt substitution or a second input invalidates adoption and deletion independently', async t => {
  for (const change of ['replace', 'append', 'after commit']) {
    const f = fixture(t);
    let tempReads = 0;
    const result = await f.run({
      callLs: async (...args) => {
        const answer = await f.opts.callLs(...args);
        if (args[0] === 'GetCascadeTrajectorySteps' && args[1].cascadeId === f.tmp && ++tempReads === 1) {
          if (change === 'replace') f.generated[0] = user('different prompt');
          if (change === 'append') f.generated.push(user('another question'));
        }
        if (args[0] === 'UpdateConversationAnnotations') f.generated.push(user('another question'));
        return answer;
      },
    });
    assert.equal(result.ok, change === 'after commit');
    assert.equal(f.calls.some(([m]) => m === 'UpdateConversationAnnotations'), result.ok);
    assert.ok(!f.calls.some(([m]) => m === 'DeleteConversation'));
  }
});

test('invalid Windows PID locks skip safely and an already removed lock never breaks release', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename');
  let key;
  const result = await f.run({ confirm: async () => {
    if (key) return;
    const lock = fs.readdirSync(dir).find(name => name.endsWith('-0'));
    key = lock.slice(0, -1);
    fs.unlinkSync(path.join(dir, lock));
  } });
  assert.equal(result.ok, true);
  for (const [i, pid] of ['', '0', 'not-a-pid', '-1', '1.5'].entries()) fs.writeFileSync(path.join(dir, key + i), pid);
  assert.equal((await f.run()).ok, true);
});

test('terminal punctuation or MAX_TOKENS fails on the first idle poll', async t => {
  for (const reason of ['NO_TOOL_CALL', 'MAX_TOKENS']) {
    const f = fixture(t);
    if (reason === 'NO_TOOL_CALL') f.generated[1] = assistant('……！？');
    let reads = 0;
    const result = await f.run({ waitMs: 1000, callLs: async (...args) => {
      const res = await f.opts.callLs(...args);
      if (res.data.trajectorySummaries) {
        reads++;
        res.data.trajectorySummaries[f.tmp].latestExecutorTerminationReason = reason;
      }
      return res;
    } });
    assert.equal(result.reason, 'generation_failed');
    assert.equal(reads, 4); // 1 source + 1 idle poll + 2 cleanup integrity checks (no extra poll iterations)
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  }
});

test('expiry is restricted to owned files and preserves recent markers, settings and unrelated files', async t => {
  const f = fixture(t);
  const dir = await loseReply(f);
  const root = path.dirname(dir);
  const files = [path.join(dir, fs.readdirSync(dir)[0]), core.internalIdentityFile(f.opts.dataDir, f.tmp),
    path.join(root, 'auto-' + 'a'.repeat(32) + '-' + f.cid),
    path.join(f.opts.dataDir, '.notify-stop-' + randomUUID() + '.json'),
    path.join(f.opts.dataDir, '.notify-deliver-123-123-abc.json')];
  const other = path.join(root, 'internal-not-ours');
  const fresh = core.internalIdentityFile(f.opts.dataDir, f.cid);
  const old = new Date(Date.now() - 31 * 86400000);
  for (const file of [...files, other]) {
    fs.writeFileSync(file, '');
    fs.utimesSync(file, old, old);
  }
  fs.writeFileSync(fresh, '');
  core.saveConfig(f.opts.dataDir, 'turn1');
  pruneRenameFiles(f.opts.dataDir);
  assert.ok(files.every(file => !fs.existsSync(file)));
  assert.ok(fs.existsSync(other) && fs.existsSync(fresh));
  assert.equal(core.readConfig(f.opts.dataDir).autoMode, 'turn1');
});

test('live tasks read the identity directory once for thousands of historical IDs', async t => {
  const f = fixture(t);
  const index = Object.fromEntries(Array.from({ length: 2000 }, () => [randomUUID(), {}]));
  const { readdirSync, existsSync } = fs;
  let reads = 0, probes = 0;
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    if (dir === path.join(f.opts.dataDir, 'smart-rename')) reads++;
    return readdirSync(dir, ...args);
  });
  t.mock.method(fs, 'existsSync', file => {
    if (String(file).includes('internal-')) probes++;
    return existsSync(file);
  });
  await getLiveTasksApi({ ...f.opts, allowCdpFallback: false,
    fetchFn: async url => Response.json(url.endsWith('ListConversations') ? { conversations: [] } : { trajectorySummaries: index }),
  });
  assert.deepEqual([reads, probes], [1, 0]);
});

test('auto-rename skips before create when an active child subagent references parentConversationId', async t => {
  for (const status of ['CASCADE_RUN_STATUS_RUNNING', 2, 'CASCADE_RUN_STATUS_CANCELLING']) {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    const childId = randomUUID();
    const result = await f.run({
      autoMode: 'turn1',
      callLs: async (...args) => {
        const res = await f.opts.callLs(...args);
        if (res.data.trajectorySummaries) {
          res.data.trajectorySummaries[childId] = {
            status,
            trajectoryMetadata: { parentConversationId: f.cid },
          };
        }
        return res;
      },
    });
    assert.deepEqual(result, { ok: false, reason: 'subagent' }, String(status));
    assert.ok(!f.calls.some(([m]) => m === 'CreateConversation'));
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  }
});

test('auto-rename aborts before write if an active child subagent appears during generation', async t => {
  for (const status of ['CASCADE_RUN_STATUS_RUNNING', 2, 'CASCADE_RUN_STATUS_CANCELLING']) {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    const childId = randomUUID();
    let created = false;
    const result = await f.run({
      autoMode: 'turn1',
      callConv: async (...args) => {
        const res = await f.opts.callConv(...args);
        if (args[0] === 'CreateConversation') created = true;
        return res;
      },
      callLs: async (...args) => {
        const res = await f.opts.callLs(...args);
        if (res.data.trajectorySummaries && created) {
          res.data.trajectorySummaries[childId] = {
            status,
            trajectoryMetadata: { parentConversationId: f.cid },
          };
        }
        return res;
      },
    });
    assert.deepEqual(result, { ok: false, reason: 'subagent' }, String(status));
    assert.ok(f.calls.some(([m]) => m === 'CreateConversation'));
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
    assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
  }
});

test('completed child, unrelated parent child, and /btw side-question child do not block auto-rename', async t => {
  const cases = [
    { name: 'completed child', child: cid => ({ status: 'CASCADE_RUN_STATUS_IDLE', trajectoryMetadata: { parentConversationId: cid } }) },
    { name: 'other parent child', child: () => ({ status: 'CASCADE_RUN_STATUS_RUNNING', trajectoryMetadata: { parentConversationId: randomUUID() } }) },
    { name: 'isSideQuestion flag', child: cid => ({ status: 'CASCADE_RUN_STATUS_RUNNING', isSideQuestion: true, trajectoryMetadata: { parentConversationId: cid } }) },
    { name: 'sideQuestionCascadeIds index', child: cid => ({ status: 'CASCADE_RUN_STATUS_RUNNING', trajectoryMetadata: { parentConversationId: cid } }),
      parentAnnotations: childId => ({ sideQuestionCascadeIds: [childId] }) },
    { name: 'sideQuestionTitles index', child: cid => ({ status: 'CASCADE_RUN_STATUS_RUNNING', trajectoryMetadata: { parentConversationId: cid } }),
      parentAnnotations: childId => ({ sideQuestionTitles: { [childId]: 'btw' } }) },
  ];
  for (const spec of cases) {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    const childId = randomUUID();
    const result = await f.run({
      autoMode: 'turn1',
      callLs: async (...args) => {
        const res = await f.opts.callLs(...args);
        if (res.data.trajectorySummaries) {
          res.data.trajectorySummaries[childId] = spec.child(f.cid);
          if (spec.parentAnnotations) {
            res.data.trajectorySummaries[f.cid].annotations = spec.parentAnnotations(childId);
          }
        }
        return res;
      },
    });
    assert.deepEqual(result, { ok: true, title: '修复登录' }, spec.name);
    assert.ok(f.calls.some(([m]) => m === 'UpdateConversationAnnotations'), spec.name);
  }
});

test('tagged Stop arriving before CreateConversation timeout hands off cleanup to the original job', async t => {
  const f = fixture(t);
  let stopHandled = false;
  let deletesDuringStop = -1;
  const result = await f.run({
    callConv: async (method, body, options) => {
      if (method === 'CreateConversation') {
        await f.opts.callConv(method, body, options);
        stopHandled = await isInternalStop({ conversationId: f.tmp, tags: [body.tags[1]] }, f.opts);
        deletesDuringStop = f.calls.filter(([m]) => m === 'DeleteConversation').length;
        return { ok: false, reason: 'timeout' };
      }
      return f.opts.callConv(method, body, options);
    },
  });
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  assert.equal(stopHandled, true);
  assert.equal(deletesDuringStop, 0);
  assert.deepEqual(result, { ok: false, reason: 'timeout' });
  assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, 1);
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  assert.equal(fs.readdirSync(dir).length, 0);
  assert.equal(core.isInternalConversation(f.opts.dataDir, f.tmp), true);
});

test('Stop-before-timeout handoff refuses to delete when user continued chatting in the temp conversation', async t => {
  const f = fixture(t);
  let stopHandled = false;
  const result = await f.run({
    callConv: async (method, body, options) => {
      if (method === 'CreateConversation') {
        await f.opts.callConv(method, body, options);
        stopHandled = await isInternalStop({ conversationId: f.tmp, tags: [body.tags[1]] }, f.opts);
        f.generated.push(user('继续追问'));
        return { ok: false, reason: 'timeout' };
      }
      return f.opts.callConv(method, body, options);
    },
  });
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  assert.equal(stopHandled, true);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'timeout');
  assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, 0);
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  assert.equal(fs.readdirSync(dir).length, 0);
});

test('cleanup refuses deletion across early-Stop handoff and startup recovery when trajectory steps lag behind summary stepCount', async t => {
  const f = fixture(t);
  let lagSteps = true;
  const laggedLs = async (method, body, options) => {
    const res = await f.opts.callLs(method, body, options);
    if (lagSteps && method === 'GetAllCascadeTrajectories' && res.data?.trajectorySummaries?.[f.tmp]) {
      res.data.trajectorySummaries[f.tmp].stepCount = 4; // User continued chatting (4 steps) while steps RPC still returns 2-step prefix
    }
    return res;
  };
  const result = await f.run({
    callLs: laggedLs,
    callConv: async (method, body, options) => {
      if (method === 'CreateConversation') {
        await f.opts.callConv(method, body, options);
        await isInternalStop({ conversationId: f.tmp, tags: [body.tags[1]] }, { ...f.opts, callLs: laggedLs });
        return { ok: false, reason: 'timeout' };
      }
      return f.opts.callConv(method, body, options);
    },
  });
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  assert.equal(result.ok, false);
  assert.equal(result.cleanupFailed, true);
  assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, 0, 'must not delete lagged trajectory');
  assert.ok(fs.readdirSync(dir).length >= 1, 'preserves recovery intent while trajectory is incomplete');

  // Startup recovery also refuses deletion while stepCount > steps.length
  await recoverSmartRenameTemps({ ...f.opts, callLs: laggedLs });
  assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, 0, 'startup recovery refuses partial trajectory');
  assert.ok(fs.readdirSync(dir).length >= 1, 'intent still preserved after partial startup recovery');

  // Once the full 4-step trajectory (with user follow-up) becomes visible, startup recovery relinquishes ownership without deleting
  lagSteps = false;
  f.generated.push(user('第二轮提问'), assistant('第二轮回答'));
  await recoverSmartRenameTemps(f.opts);
  assert.equal(f.calls.filter(([m]) => m === 'DeleteConversation').length, 0, 'relinquishes continued conversation safely');
  assert.equal(fs.readdirSync(dir).length, 0, 'cleans relinquished intent');
});

test('active child subagent guard normalizes UUID case, handles string enum "2", and allows terminal CANCELLED', async t => {
  // Uppercase parentConversationId + string "2" must still block auto-rename
  {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    const childId = randomUUID();
    const res = await f.run({
      autoMode: 'turn1',
      callLs: async (method, body, options) => {
        const out = await f.opts.callLs(method, body, options);
        if (method === 'GetAllCascadeTrajectories') {
          out.data.trajectorySummaries[childId] = {
            status: '2',
            stepCount: 2,
            trajectoryMetadata: { parentConversationId: f.cid.toUpperCase() },
          };
        }
        return out;
      },
    });
    assert.equal(res.reason, 'subagent');
    assert.ok(!f.calls.some(([m]) => m === 'CreateConversation'));
  }

  // Terminal CASCADE_RUN_STATUS_CANCELLED child must NOT false-block auto-rename
  {
    const f = fixture(t);
    core.saveConfig(f.opts.dataDir, 'turn1');
    const childId = randomUUID();
    const res = await f.run({
      autoMode: 'turn1',
      callLs: async (method, body, options) => {
        const out = await f.opts.callLs(method, body, options);
        if (method === 'GetAllCascadeTrajectories') {
          out.data.trajectorySummaries[childId] = {
            status: 'CASCADE_RUN_STATUS_CANCELLED',
            stepCount: 2,
            trajectoryMetadata: { parentConversationId: f.cid.toUpperCase() },
          };
        }
        return out;
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.title, '修复登录');
  }
});

test('cross-host startup recovery preserves foreign-host intents on http_404 and prioritizes current host', async t => {
  const f = fixture(t);
  const dir = await loseReply(f);
  const [baseName] = fs.readdirSync(dir);
  const suffixed = path.join(dir, baseName + '-' + f.tmp);
  fs.renameSync(path.join(dir, baseName), suffixed);

  // Host B (different LS address) receives http_404 -> must preserve Host A's intent
  const hostBEnv = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:6666', ANTIGRAVITY_CSRF_TOKEN: 'host-b' };
  await recoverSmartRenameTemps({
    ...f.opts,
    env: hostBEnv,
    callConv: async (method) => {
      if (method === 'GetConversation') return { ok: false, reason: 'http_404' };
      return good({});
    },
  });
  assert.equal(fs.existsSync(suffixed), true, 'foreign host http_404 must not discard Host A recovery intent');

  // Host A (matching LS address) receives http_404 -> safely marks already cleaned and discards intent
  await recoverSmartRenameTemps({
    ...f.opts,
    callConv: async (method) => {
      if (method === 'GetConversation') return { ok: false, reason: 'http_404' };
      return good({});
    },
  });
  assert.equal(fs.existsSync(suffixed), false, 'matching host http_404 cleans already-deleted intent');
});

test('manual rename defers second window confirmation until after all verification RPCs and aborts commit if switched or disabled', async t => {
  // 1. Window switches/cancels during the pre-commit verification RPCs -> second confirm rejects before UpdateConversationAnnotations
  {
    const f = fixture(t);
    const trace = [];
    let switchedDuringVerify = false;
    let confirmCalls = 0;
    const result = await f.run({
      callConv: async (method, body, options) => {
        const res = await f.opts.callConv(method, body, options);
        trace.push(method + ':' + (body.conversationId === f.cid ? 'src' : body.conversationId === f.tmp ? 'tmp' : 'create'));
        if (method === 'GetConversation' && body.conversationId === f.cid && trace.includes('CreateConversation:create')) {
          switchedDuringVerify = true;
        }
        return res;
      },
      callLs: async (method, body, options) => {
        const res = await f.opts.callLs(method, body, options);
        trace.push(method + (body.cascadeId ? ':' + (body.cascadeId === f.cid ? 'src' : 'tmp') : ''));
        return res;
      },
      confirm: async () => {
        confirmCalls++;
        trace.push('confirm:' + confirmCalls);
        if (confirmCalls === 2 && switchedDuringVerify) throw new Error('canceled');
      },
    });
    assert.deepEqual(result, { ok: false, reason: 'canceled' });
    assert.equal(confirmCalls, 2);
    const idxConfirm2 = trace.indexOf('confirm:2');
    const idxCreate = trace.indexOf('CreateConversation:create');
    const afterCreate = trace.slice(idxCreate + 1, idxConfirm2);
    assert.ok(afterCreate.includes('GetConversation:tmp'), 'verifies temp conversation before second confirm');
    assert.ok(afterCreate.includes('GetCascadeTrajectorySteps:tmp'), 'verifies temp steps before second confirm');
    assert.ok(afterCreate.includes('GetConversation:src'), 're-reads source conversation before second confirm');
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'), 'must not commit after rejected second confirm');
    assert.equal(f.calls.at(-1)[0], 'DeleteConversation', 'cleans up temp conversation after abort');
  }

  // 2. Settings disabled while awaiting second confirm -> synchronous recheck blocks UpdateConversationAnnotations
  {
    const f = fixture(t);
    let menuOn = true;
    let confirmCalls = 0;
    const result = await f.run({
      menuEnabled: () => menuOn,
      confirm: async () => {
        if (++confirmCalls === 2) menuOn = false;
      },
    });
    assert.deepEqual(result, { ok: false, reason: 'disabled' });
    assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
    assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
  }
});

test('pruneRenameFiles removes expired lock files (>1d) while preserving fresh locks', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename');
  fs.mkdirSync(dir, { recursive: true });
  const staleLock = path.join(dir, 'a'.repeat(32) + '-' + f.cid + '-0');
  const freshLock = path.join(dir, 'b'.repeat(32) + '-' + f.cid + '-1');
  const unrelated = path.join(dir, 'not-a-lock-0');
  fs.writeFileSync(staleLock, String(process.pid));
  fs.writeFileSync(freshLock, String(process.pid));
  fs.writeFileSync(unrelated, String(process.pid));
  const expired = new Date(Date.now() - 25 * 3600_000);
  fs.utimesSync(staleLock, expired, expired);
  fs.utimesSync(unrelated, expired, expired);

  pruneRenameFiles(f.opts.dataDir);
  assert.equal(fs.existsSync(staleLock), false, 'removes lock file older than 1 day');
  assert.equal(fs.existsSync(freshLock), true, 'preserves active/fresh lock file');
  assert.equal(fs.existsSync(unrelated), true, 'ignores non-lock files');
});

test('claim treats reused-PID lock older than JOB_MS * 4 as stale instead of permanent busy, while respecting fresh locks', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename');
  let keyPrefix;
  const probe = await f.run({
    confirm: async () => {
      if (keyPrefix) return;
      const lock = fs.readdirSync(dir).find(name => name.endsWith('-0'));
      keyPrefix = lock.slice(0, -1);
    },
  });
  assert.equal(probe.ok, true);
  const slot0 = path.join(dir, keyPrefix + '0');

  // Fresh lock owned by a live PID (process.pid) must block as busy
  fs.writeFileSync(slot0, String(process.pid));
  assert.deepEqual(await f.run(), { ok: false, reason: 'busy' });

  // Once the lock is older than JOB_MS * 4 (100s), claim advances to slot 1 and succeeds
  const stale = new Date(Date.now() - 120_000);
  fs.utimesSync(slot0, stale, stale);
  const recovered = await f.run();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.title, '修复登录');
});

test('recoverSmartRenameTemps rotates past 8 stuck intents so the 9th intent is covered on round 2 without starvation', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  fs.mkdirSync(dir, { recursive: true });
  // Obtain exact host prefix via a lost-create helper
  await loseReply(f);
  const [sampleName] = fs.readdirSync(dir);
  const hostPrefix = sampleName.split('-')[1];
  const samplePayload = JSON.parse(fs.readFileSync(path.join(dir, sampleName), 'utf8'));
  fs.unlinkSync(path.join(dir, sampleName));

  const baseTime = Date.now() - 60_000;
  const stuckIds = new Set();
  const records = [];
  for (let i = 0; i < 9; i++) {
    const srcId = randomUUID();
    const tmpId = randomUUID();
    const tag = core.TEMP_TAG + '-' + randomUUID();
    const file = path.join(dir, `creating-${hostPrefix}-${srcId}-${tag}-${tmpId}`);
    fs.writeFileSync(file, JSON.stringify({
      tag,
      sourceId: srcId,
      createdAt: baseTime + i * 1000,
      promptHash: samplePayload.promptHash,
    }), { mode: 0o600 });
    records.push({ srcId, tmpId, tag, file });
    if (i < 8) stuckIds.add(tmpId);
  }
  const ninth = records[8];
  const deleted = [];
  const attempted = [];
  const options = {
    ...f.opts,
    callConv: async (method, body) => {
      if (method === 'GetConversation') {
        attempted.push(body.conversationId);
        if (stuckIds.has(body.conversationId)) return { ok: false, reason: 'timeout' };
        if (body.conversationId === ninth.tmpId) {
          return good({ id: ninth.tmpId, state: { runState: 'RUN_STATE_IDLE' }, metadata: { tags: [core.TEMP_TAG, ninth.tag] } });
        }
      }
      if (method === 'DeleteConversation') {
        deleted.push(body.conversationId);
        return good({});
      }
      return good({});
    },
    callLs: async (method, body) => {
      if (method === 'GetAllCascadeTrajectories') {
        return good({
          trajectorySummaries: {
            [ninth.tmpId]: {
              stepCount: f.generated.length,
              trajectoryId: ninth.tmpId,
              status: 'CASCADE_RUN_STATUS_IDLE',
              latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL',
            },
          },
        });
      }
      if (method === 'GetCascadeTrajectorySteps' && body.cascadeId === ninth.tmpId) {
        return good({ steps: f.generated });
      }
      return good({ steps: [] });
    },
  };

  // Round 1 processes the first 8 stuck records (budget = 8); 9th is not reached yet
  await recoverSmartRenameTemps(options);
  assert.equal(attempted.length, 8);
  assert.equal(attempted.includes(ninth.tmpId), false);
  assert.deepEqual(deleted, []);
  assert.equal(fs.existsSync(ninth.file), true);

  // Round 2 prioritizes the unattempted 9th record and cleans it up cleanly
  await recoverSmartRenameTemps(options);
  assert.equal(attempted.includes(ninth.tmpId), true);
  assert.deepEqual(deleted, [ninth.tmpId]);
  assert.equal(fs.existsSync(ninth.file), false);

  // Bounded delayed retry automatically schedules a single follow-up pass when retryDelayMs > 0 and stops at maxRetries
  const tenthSrc = randomUUID();
  const tenthTmp = randomUUID();
  const tenthTag = core.TEMP_TAG + '-' + randomUUID();
  const tenthFile = path.join(dir, `creating-${hostPrefix}-${tenthSrc}-${tenthTag}-${tenthTmp}`);
  fs.writeFileSync(tenthFile, JSON.stringify({
    tag: tenthTag,
    sourceId: tenthSrc,
    createdAt: baseTime + 10_000,
    promptHash: samplePayload.promptHash,
  }), { mode: 0o600 });
  // Reset attempt tracking by calling with a fresh dataDir subset or directly verifying retry on 9 items:
  // Right now 8 stuck items have newer attempt seqs than unattempted tenthFile -> make tenthFile arrive after round 1
  fs.unlinkSync(tenthFile);
  let retryRounds = 0;
  const retryDeleted = [];
  const retryOpts = {
    ...options,
    retryDelayMs: 15,
    maxRetries: 1,
    callConv: async (method, body) => {
      if (method === 'GetConversation' && body.conversationId === tenthTmp) {
        return good({ id: tenthTmp, state: { runState: 'RUN_STATE_IDLE' }, metadata: { tags: [core.TEMP_TAG, tenthTag] } });
      }
      if (method === 'DeleteConversation' && body.conversationId === tenthTmp) {
        retryDeleted.push(tenthTmp);
        return good({});
      }
      return options.callConv(method, body);
    },
    callLs: async (method, body) => {
      if (method === 'GetAllCascadeTrajectories') {
        return good({
          trajectorySummaries: {
            [tenthTmp]: {
              stepCount: f.generated.length,
              trajectoryId: tenthTmp,
              status: 'CASCADE_RUN_STATUS_IDLE',
              latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL',
            },
          },
        });
      }
      if (method === 'GetCascadeTrajectorySteps' && body.cascadeId === tenthTmp) {
        return good({ steps: f.generated });
      }
      return options.callLs(method, body);
    },
  };
  const beforeRetryAttempts = attempted.length;
  await recoverSmartRenameTemps({
    ...retryOpts,
    callConv: async (method, body) => {
      if (method === 'GetConversation' && !fs.existsSync(tenthFile) && retryRounds === 0) {
        retryRounds = 1;
        // Write 10th intent after round 0 already snapshotted its 8 stuck items so retry pass picks it up
        fs.writeFileSync(tenthFile, JSON.stringify({
          tag: tenthTag,
          sourceId: tenthSrc,
          createdAt: baseTime + 10_000,
          promptHash: samplePayload.promptHash,
        }), { mode: 0o600 });
      }
      return retryOpts.callConv(method, body);
    },
  });
  const deadline = Date.now() + 1000;
  while (retryDeleted.length === 0 && Date.now() < deadline) await delay(10);
  assert.deepEqual(retryDeleted, [tenthTmp]);
  assert.equal(fs.existsSync(tenthFile), false);
  const attemptsAfterRetry = attempted.length;
  assert.ok(attemptsAfterRetry > beforeRetryAttempts);
  await delay(50);
  assert.equal(attempted.length, attemptsAfterRetry, 'delayed retry stops after maxRetries');
});

test('stale slot-0 lock + active slot-1 + pruneRenameFiles preserves mutual exclusion against concurrent contender', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename');
  let keyPrefix;
  const probe = await f.run({
    confirm: async () => {
      if (keyPrefix) return;
      const lock = fs.readdirSync(dir).find(name => name.endsWith('-0'));
      keyPrefix = lock.slice(0, -1);
    },
  });
  assert.equal(probe.ok, true);
  const slot0 = path.join(dir, keyPrefix + '0');
  fs.writeFileSync(slot0, String(process.pid));
  const expired = new Date(Date.now() - 25 * 3600_000);
  fs.utimesSync(slot0, expired, expired);

  let contenderResult;
  const firstRun = await f.run({
    confirm: async () => {
      if (contenderResult !== undefined) return;
      // Run prune while slot 1 is actively held: slot 0 must NOT be deleted and contender must see busy
      pruneRenameFiles(f.opts.dataDir);
      assert.equal(fs.existsSync(slot0), true, 'prune must not unlink slot 0 while slot 1 is active for the same key');
      contenderResult = await f.run();
    },
  });
  assert.equal(firstRun.ok, true);
  assert.deepEqual(contenderResult, { ok: false, reason: 'busy' });

  // After firstRun releases slot 1, only expired slot 0 remains and prune cleanly removes it
  pruneRenameFiles(f.opts.dataDir);
  assert.equal(fs.existsSync(slot0), false, 'prune removes expired slot 0 once no active slots remain for the key');
});

test('manual rename aborts with title_changed if source title is edited during the second confirm', async t => {
  const f = fixture(t);
  let confirmCalls = 0;
  const result = await f.run({
    confirm: async () => {
      if (++confirmCalls === 2) {
        f.conv.annotations.title = '用户刚改的标题';
      }
    },
  });
  assert.deepEqual(result, { ok: false, reason: 'title_changed' });
  assert.ok(!f.calls.some(([m]) => m === 'UpdateConversationAnnotations'));
  assert.equal(f.calls.at(-1)[0], 'DeleteConversation');
});

test('recoverSmartRenameTemps rotates across mixed hosts so 8 stuck current-host intents do not starve an older host intent', async t => {
  const f = fixture(t);
  const dir = path.join(f.opts.dataDir, 'smart-rename', 'creating');
  fs.mkdirSync(dir, { recursive: true });
  await loseReply(f);
  const [sampleName] = fs.readdirSync(dir);
  const hostPrefix = sampleName.split('-')[1];
  const otherHostPrefix = (hostPrefix.startsWith('a') ? 'b' : 'a').repeat(32);
  const samplePayload = JSON.parse(fs.readFileSync(path.join(dir, sampleName), 'utf8'));
  fs.unlinkSync(path.join(dir, sampleName));

  const baseTime = Date.now() - 60_000;
  const stuckIds = new Set();
  for (let i = 0; i < 8; i++) {
    const srcId = randomUUID();
    const tmpId = randomUUID();
    const tag = core.TEMP_TAG + '-' + randomUUID();
    fs.writeFileSync(path.join(dir, `creating-${hostPrefix}-${srcId}-${tag}-${tmpId}`), JSON.stringify({
      tag, sourceId: srcId, createdAt: baseTime + i * 1000, promptHash: samplePayload.promptHash,
    }), { mode: 0o600 });
    stuckIds.add(tmpId);
  }
  const otherSrc = randomUUID();
  const otherTmp = randomUUID();
  const otherTag = core.TEMP_TAG + '-' + randomUUID();
  const otherFile = path.join(dir, `creating-${otherHostPrefix}-${otherSrc}-${otherTag}-${otherTmp}`);
  fs.writeFileSync(otherFile, JSON.stringify({
    tag: otherTag, sourceId: otherSrc, createdAt: baseTime + 9000, promptHash: samplePayload.promptHash,
  }), { mode: 0o600 });

  const deleted = [];
  const options = {
    ...f.opts,
    callConv: async (method, body) => {
      if (method === 'GetConversation') {
        if (stuckIds.has(body.conversationId)) return { ok: false, reason: 'timeout' };
        if (body.conversationId === otherTmp) {
          return good({ id: otherTmp, state: { runState: 'RUN_STATE_IDLE' }, metadata: { tags: [core.TEMP_TAG, otherTag] } });
        }
      }
      if (method === 'DeleteConversation') {
        deleted.push(body.conversationId);
        return good({});
      }
      return good({});
    },
    callLs: async (method, body) => {
      if (method === 'GetAllCascadeTrajectories') {
        return good({
          trajectorySummaries: {
            [otherTmp]: {
              stepCount: f.generated.length,
              trajectoryId: otherTmp,
              status: 'CASCADE_RUN_STATUS_IDLE',
              latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL',
            },
          },
        });
      }
      if (method === 'GetCascadeTrajectorySteps' && body.cascadeId === otherTmp) {
        return good({ steps: f.generated });
      }
      return good({ steps: [] });
    },
  };

  await recoverSmartRenameTemps(options);
  assert.deepEqual(deleted, [], 'round 1 prioritizes current-host untried intents');
  await recoverSmartRenameTemps(options);
  assert.deepEqual(deleted, [otherTmp], 'round 2 rotates to untried other-host intent instead of starving it');
  assert.equal(fs.existsSync(otherFile), false);
});
