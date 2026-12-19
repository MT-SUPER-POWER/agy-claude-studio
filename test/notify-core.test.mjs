import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveHostSessionMetadata, startNotification } from '../scripts/notify-stop.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const cdp = require(path.join(ROOT_DIR, 'src', 'cdp.js'));
const notifyCore = require(path.join(ROOT_DIR, 'src', 'notify-core.js'));

test('notifyCore.resolveNotifyDataDir prioritizes test override, PLUGIN_DATA, and skips unresolved placeholders', () => {
  const overridden = notifyCore.resolveNotifyDataDir({
    AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: '/tmp/override-notify',
    PLUGIN_DATA: '/tmp/hook-data',
  });
  assert.equal(overridden, path.resolve('/tmp/override-notify'));

  const fromHook = notifyCore.resolveNotifyDataDir({
    PLUGIN_DATA: '/tmp/plugin-data-dir',
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: '/tmp/sidecar_data/agy-claude-studio/studio',
  });
  assert.equal(fromHook, path.resolve('/tmp/plugin-data-dir'));

  const skippedPlaceholder = notifyCore.resolveNotifyDataDir(
    {
      PLUGIN_DATA: '${PLUGIN_DATA}',
      AGY_CLAUDE_STUDIO_PLUGIN_DATA: '${AGY_CLAUDE_STUDIO_PLUGIN_DATA}',
    },
    '/tmp/fallback-dir'
  );
  assert.equal(skippedPlaceholder, path.resolve('/tmp/fallback-dir'));

  const fromSidecarEnv = notifyCore.resolveNotifyDataDir({
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: path.join(os.tmpdir(), 'ag-test', 'sidecar_data', 'agy-claude-studio', 'studio'),
    ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:42000',
  });
  assert.equal(
    fromSidecarEnv,
    path.join(os.tmpdir(), 'ag-test', 'plugin_data', 'agy-claude-studio')
  );
});

test('notifyCore.sanitizeNotifyConfig clamps bounds, guards URL schemes, and merges cleanly', () => {
  const clean = notifyCore.sanitizeNotifyConfig({
    enabled: true,
    channel: 'invalid-channel',
    minDurationSec: 99999,
    cooldownSec: -5,
    channels: {
      serverchan: { sendKey: '  SCT123456  ', apiUrl: 'javascript:alert(1)' },
      bark: { serverUrl: 'file:///etc/passwd', deviceKey: 'bark-key-1' },
      ntfy: { serverUrl: 'https://ntfy.example.com/', topic: ' agy ' },
      webhook: { webhookUrl: 'http://127.0.0.1:9000/hook', authHeader: ' Bearer tok ' },
    },
  });

  assert.equal(clean.enabled, true);
  assert.equal(clean.channel, 'serverchan');
  assert.equal(clean.minDurationSec, 3600);
  assert.equal(clean.cooldownSec, 0);
  assert.equal(clean.channels.serverchan.sendKey, 'SCT123456');
  assert.equal(clean.channels.serverchan.apiUrl, '');
  assert.equal(clean.channels.bark.serverUrl, 'https://api.day.app');
  assert.equal(clean.channels.bark.deviceKey, 'bark-key-1');
  assert.equal(clean.channels.ntfy.topic, 'agy');
  assert.equal(clean.channels.webhook.webhookUrl, 'http://127.0.0.1:9000/hook');
  assert.equal(clean.channels.webhook.authHeader, 'Bearer tok');

  // Merging partial config preserves sibling channel credentials
  const merged = notifyCore.sanitizeNotifyConfig(
    {
      channel: 'bark',
      channels: {
        bark: { deviceKey: 'bark-key-2' },
      },
    },
    clean
  );
  assert.equal(merged.channel, 'bark');
  assert.equal(merged.channels.serverchan.sendKey, 'SCT123456');
  assert.equal(merged.channels.bark.deviceKey, 'bark-key-2');
});

test('notifyCore.readTranscriptTailSummary computes turn duration, strips code blocks, and handles >64KB logs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-transcript-'));
  try {
    const smallFile = path.join(tmpDir, 'small.jsonl');
    const nowMs = Date.parse('2026-11-24T12:01:00Z');
    const lines = [
      JSON.stringify({
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-11-24T12:00:15Z',
        content: '帮我修复登录页报错',
      }),
      JSON.stringify({
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-24T12:00:55Z',
        content:
          '已定位到 Token 过期刷新竞态问题：\n```js\nrefreshToken();\n```\n详情见 [auth.js](file:///src/auth.js)。\n全部单元测试已通过，可直接验证上线。',
      }),
    ];
    fs.writeFileSync(smallFile, lines.join('\n') + '\n', 'utf8');

    const res = notifyCore.readTranscriptTailSummary(smallFile, { nowMs, maxSummaryLen: 180 });
    assert.equal(res.durationSec, 45);
    assert.equal(res.truncatedBeforeUserInput, false);
    assert.equal(res.lastUserInputFromTranscript, '帮我修复登录页报错');
    assert.ok(res.summary.includes('[代码]'));
    assert.ok(!res.summary.includes('refreshToken();'));
    assert.ok(res.summary.includes('auth.js'));
    assert.ok(!res.summary.includes('file:///src/auth.js'));
    assert.ok(res.summary.includes('全部单元测试已通过'));

    // Large file > 64KB where USER_INPUT fell out of tail window
    const largeFile = path.join(tmpDir, 'large.jsonl');
    const filler = 'x'.repeat(2048);
    const largeLines = [
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        created_at: '2026-11-24T11:50:00Z',
        content: '长任务开始',
      }),
    ];
    for (let i = 0; i < 40; i++) {
      largeLines.push(JSON.stringify({ step_index: i + 2, type: 'TOOL_RESULT', content: filler }));
    }
    largeLines.push(
      JSON.stringify({
        step_index: 99,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-24T12:00:50Z',
        content: '第一段总览说明。\n\n中间过程细节很多' + 'A'.repeat(240) + '\n\n最后结论：全部构建与校验已完成。',
      })
    );
    fs.writeFileSync(largeFile, largeLines.join('\n') + '\n', 'utf8');

    const largeRes = notifyCore.readTranscriptTailSummary(largeFile, { maxBytes: 4096, nowMs, maxSummaryLen: 120 });
    assert.equal(largeRes.durationSec, 660); // Bounded backward scan finds the real USER_INPUT beyond maxBytes.
    assert.equal(largeRes.durationSource, 'user_input');
    assert.equal(largeRes.truncatedBeforeUserInput, true);
    assert.equal(largeRes.lastUserInputFromTranscript, '长任务开始');
    assert.ok(largeRes.summary.includes('第一段总览说明'));
    assert.ok(largeRes.summary.includes('最后结论'));
    assert.ok(largeRes.summary.length <= 122);

    // Explicitly exhausting maxScanBytes must return null instead of falling back to head[0]
    const exhaustedRes = notifyCore.readTranscriptTailSummary(largeFile, {
      maxBytes: 4096,
      maxScanBytes: 4096,
      nowMs,
      maxSummaryLen: 120,
    });
    assert.equal(exhaustedRes.durationSec, null);
    assert.equal(exhaustedRes.durationSource, 'unknown');
    assert.equal(exhaustedRes.scanTruncated, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function notificationFixture(overrides = {}) {
  return notifyCore.sanitizeNotifyConfig({
    enabled: true, channel: 'webhook', minDurationSec: 15,
    channels: { webhook: { webhookUrl: 'http://127.0.0.1/' } }, ...overrides,
  });
}

test('child suppression migrates enabled, accepts only boolean false, and survives partial config saves', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(notifyCore.readNotifyConfig(dir).suppressChildNotifications, true);
  fs.writeFileSync(path.join(dir, 'notify.json'), '{"minDurationSec":42}');
  const migrated = notifyCore.readNotifyConfig(dir);
  assert.equal(migrated.minDurationSec, 42);
  assert.equal(migrated.suppressChildNotifications, true);
  assert.equal(notifyCore.sanitizeNotifyConfig({ suppressChildNotifications: 'false' }).suppressChildNotifications, true);
  notifyCore.writeNotifyConfig(dir, { suppressChildNotifications: false });
  notifyCore.writeNotifyConfig(dir, { cooldownSec: 17 });
  assert.equal(notifyCore.readNotifyConfig(dir).suppressChildNotifications, false);
});

test('hook owner metadata distinguishes invoke_subagent, swarm and browser; opt-in labels all three', () => {
  const cfg = notificationFixture();
  for (const [kind, fields, tag] of [
    ['subagent', { parentConversationId: 'main' }, '[Subagent]'],
    ['subagent', { nesting_depth: '1' }, '[Subagent]'],
    ['subagent', { agentType: 'invoke_subagent' }, '[Subagent]'],
    ['swarm', { trajectoryMetadata: { subagentSpec: { typeName: 'worker' } } }, '[Swarm]'],
    ['swarm', { metadata: { agentRole: 'Swarm Worker (editor)' } }, '[Swarm]'],
    ['browser', { trajectoryMetadata: { subagentSpec: { typeName: 'browser' } } }, '[Browser]'],
  ]) {
    const payload = { conversationId: 'this-child', terminationReason: 'ERROR', ...fields };
    assert.equal(notifyCore.classifyNotificationSession(payload), kind);
    assert.equal(notifyCore.shouldSendNotification(payload, cfg, {}, 10_000, 100).reason, 'child_session');
    const allow = { ...cfg, suppressChildNotifications: false };
    assert.equal(notifyCore.shouldSendNotification(payload, allow, {}, 10_000, 100).send, true);
    assert.ok(notifyCore.buildNotificationMessage(payload, {}, allow).title.includes(tag));
  }
  assert.equal(notifyCore.classifyNotificationSession({ nestingDepth: 2 }, 'browser'), 'browser');
  assert.equal(notifyCore.classifyNotificationSession({ nestingDepth: 0 }, 'browser'), 'main');
  for (const metadata of [
    { sessionKind: 'main', agentRole: 'subagent' },
    { trajectoryMetadata: { subagentSpec: { typeName: 'worker' } }, metadata: { nestingDepth: 0 } },
    { parentConversationId: 'other', metadata: { sessionKind: 'root' } },
    { sessionKind: 'swarm' }, // The coordinator isn't necessarily a worker.
    { conversationId: 'me', metadata: { conversationId: 'other', trajectoryMetadata: { nestingDepth: 2 } } },
  ]) assert.equal(notifyCore.classifyNotificationSession(metadata), 'main');
});

test('main sessions are not inferred from missing prompts, tool calls, prose, titles, or fork IDs', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'record.jsonl');
  fs.writeFileSync(log, [
    { type: 'SYSTEM_MESSAGE', content: 'You are a Swarm Worker (example)' },
    { type: 'TOOL_CALL', toolName: 'invoke_subagent', metadata: { subagentSpec: { typeName: 'browser' } } },
    { type: 'TOOL_RESULT', parentConversationId: 'main', content: { agentRole: 'subagent' } },
    { type: 'SESSION_METADATA', conversationId: 'other', nestingDepth: 2 },
    { type: 'PLANNER_RESPONSE', content: 'I invoked /swarm and the browser.' },
  ].map((e) => JSON.stringify(e)).join('\n'));
  const info = notifyCore.readTranscriptTailSummary(log, { conversationId: 'main' });
  const payload = { conversationId: 'main', parentConversationId: 'main', nestingDepth: true,
    lastUserInput: '/swarm please use browser and invoke_subagent', forkParentConversationId: 'origin',
    annotations: { title: '@worker' }, toolName: 'invoke_subagent' };
  assert.equal(info.lastUserInputFromTranscript, '');
  assert.equal(info.sessionKind, 'main');
  assert.equal(notifyCore.classifyNotificationSession(payload, info.sessionKind), 'main');
  assert.equal(notifyCore.shouldSendNotification(payload, notificationFixture(), {}, 10_000, 80, info.sessionKind).send, true);
  assert.doesNotMatch(notifyCore.buildNotificationMessage(payload, info).title, /Subagent|Swarm|Browser/);
});

test('bounded head/tail classification and duration do not mistake a short tail for a short run', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-tail-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'record.jsonl');
  const stamp = (ms) => new Date(Date.UTC(2020, 0, 1) + ms).toISOString();
  const opts = { nowMs: Date.parse(stamp(100_000)), maxBytes: 1024 };
  const summary = (entries) => {
    fs.writeFileSync(log, entries.map((e) => JSON.stringify(e)).join('\n'));
    return notifyCore.readTranscriptTailSummary(log, opts);
  };
  const header = { type: 'SYSTEM_MESSAGE', trajectory_metadata: { subagent_spec: { type_name: 'browser' } },
    created_at: stamp(0) };
  const reply = { type: 'PLANNER_RESPONSE', content: 'done', created_at: stamp(65_000) };
  const long = summary([header, { type: 'TOOL_RESULT', content: 'x'.repeat(20_000) }, reply]);
  assert.equal(long.sessionKind, 'browser'); // Metadata is in the head, outside the tail.
  assert.equal(long.durationSec, 65);
  assert.equal(long.summary, 'done');
  const allow = notificationFixture({ suppressChildNotifications: false });
  assert.equal(notifyCore.shouldSendNotification({}, allow, {}, opts.nowMs, long.durationSec, long.sessionKind).send, true);
  const short = summary([header, { ...reply, created_at: stamp(14_900) }]);
  assert.equal(short.durationSec, 14);
  assert.equal(notifyCore.shouldSendNotification({}, allow, {}, opts.nowMs, short.durationSec, short.sessionKind).reason, 'below_min_duration');
  assert.equal(summary([header, { ...reply, created_at: stamp(0) }]).durationSec, 0);
  // When the first row exceeds maxScanBytes and the old reply predates file birth time, never fabricate duration.
  fs.writeFileSync(log, [{ ...header, content: 'x'.repeat(20_000) }, reply].map((e) => JSON.stringify(e)).join('\n'));
  assert.equal(notifyCore.readTranscriptTailSummary(log, { ...opts, maxScanBytes: 4096 }).durationSec, null);
  const noTimes = [{ type: 'SYSTEM_MESSAGE' }, { type: 'PLANNER_RESPONSE', content: 'done' }];
  summary(noTimes);
  const created = fs.statSync(log).birthtimeMs;
  if (created > 0) {
    fs.utimesSync(log, (created + 6000) / 1000, (created + 6000) / 1000);
    const fromFile = notifyCore.readTranscriptTailSummary(log, { nowMs: created + 10_000 });
    // The filesystem can round mtime down by a fraction of a millisecond.
    assert.ok(fromFile.durationSec >= 5 && fromFile.durationSec <= 6);
  }
  assert.equal(notifyCore.readTranscriptTailSummary(path.join(dir, 'absent')).durationSec, null);
});

test('damaged log boundaries, inconsistent clocks and single-write file copies do not fabricate short turns', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-clocks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'session.jsonl');
  const base = Date.UTC(2020, 5, 10);
  const step = (type, seconds) => JSON.stringify({ type, created_at: new Date(base + seconds * 1000).toISOString() });
  const run = (rows) => {
    fs.writeFileSync(log, rows.join('\n'));
    return notifyCore.readTranscriptTailSummary(log, { nowMs: base + 1000_000 }).durationSec;
  };
  for (const rows of [
    ['{"broken":', step('TOOL_RESULT', 550), step('PLANNER_RESPONSE', 551)],
    [step('SYSTEM_MESSAGE', 0), step('PLANNER_RESPONSE', 1), 'not json'],
    [step('SYSTEM_MESSAGE', 0), step('TOOL_RESULT', 600), step('PLANNER_RESPONSE', 1)],
    [step('SYSTEM_MESSAGE', 0), step('TOOL_RESULT', 2000), step('PLANNER_RESPONSE', 1)],
    [step('SYSTEM_MESSAGE', 50), step('PLANNER_RESPONSE', 2)],
    [step('PLANNER_RESPONSE', 1)],
  ]) assert.equal(run(rows), null);

  assert.equal(run([step('USER_INPUT', 0), step('CORTEX_STEP_TYPE_USER_INPUT', 998), step('PLANNER_RESPONSE', 999)]), 2);
  fs.writeFileSync(log, '{}\n{}');
  const birth = fs.statSync(log).birthtimeMs;
  if (birth > 0) {
    fs.utimesSync(log, birth / 1000, birth / 1000);
    assert.equal(notifyCore.readTranscriptTailSummary(log, { nowMs: birth + 10_000 }).durationSec, null);
  }
});

test('notifyCore.shouldSendNotification enforces filtering, error bypass, null duration pass, and cooldowns', () => {
  const baseCfg = notifyCore.sanitizeNotifyConfig({
    enabled: true,
    channel: 'serverchan',
    minDurationSec: 15,
    cooldownSec: 20,
    onlyFullyIdle: true,
    notifyOnError: true,
    skipUserCanceled: true,
    channels: { serverchan: { sendKey: 'SCT-TEST' } },
  });
  const now = 1_700_000_000_000;

  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, { ...baseCfg, enabled: false }, {}, now, 30).reason,
    'disabled'
  );
  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, { ...baseCfg, channels: { serverchan: { sendKey: '', apiUrl: '' } } }, {}, now, 30).reason,
    'not_configured'
  );
  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'USER_CANCELED', fullyIdle: true }, baseCfg, {}, now, 30).reason,
    'user_canceled'
  );
  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'NO_TOOL_CALL', fullyIdle: false }, baseCfg, {}, now, 30).reason,
    'not_fully_idle'
  );
  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, baseCfg, {}, now, 8).reason,
    'below_min_duration'
  );
  // Truly unknown duration (e.g. unavailable transcript) still permits a main notification.
  assert.equal(
    notifyCore.shouldSendNotification({ terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, baseCfg, {}, now, null).send,
    true
  );

  // Cooldown per conversationId
  const state = { lastSentByConv: { 'conv-a': now - 5000 } };
  assert.equal(
    notifyCore.shouldSendNotification({ conversationId: 'conv-a', terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, baseCfg, state, now, 30).reason,
    'cooldown'
  );
  assert.equal(
    notifyCore.shouldSendNotification({ conversationId: 'conv-b', terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, baseCfg, state, now, 30).send,
    true
  );

  // ERROR bypasses fullyIdle: false, minDurationSec, and cooldown
  assert.equal(
    notifyCore.shouldSendNotification({ conversationId: 'conv-a', terminationReason: 'ERROR', error: 'Boom', fullyIdle: false }, baseCfg, state, now, 2).send,
    true
  );
  assert.equal(
    notifyCore.shouldSendNotification({ conversationId: 'conv-a', terminationReason: 'ERROR', error: 'Boom' }, { ...baseCfg, notifyOnError: false }, state, now, 2).reason,
    'error_muted'
  );
});

test('notifyCore builds and delivers all 8 channels cleanly including UTF-8 ntfy JSON and error interpretation', async () => {
  const msg = notifyCore.buildNotificationMessage(
    {
      workspacePaths: ['/tmp/my-app'],
      terminationReason: 'NO_TOOL_CALL',
      lastUserInput: '构建生产包',
      conversationId: 'c1',
    },
    { durationSec: 75, summary: '构建完成，产物已输出。' },
    notifyCore.DEFAULT_NOTIFY_CONFIG
  );
  assert.equal(msg.title, '✅ [my-app] 任务完成 (1m15s)');
  assert.ok(msg.body.includes('需求：构建生产包'));
  assert.ok(msg.body.includes('构建完成'));

  // ServerChan Turbo vs ServerChan3
  const scTurbo = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'serverchan',
      channels: { serverchan: { sendKey: 'SCT999ABC' } },
    }),
    msg
  );
  assert.equal(scTurbo.url, 'https://sctapi.ftqq.com/SCT999ABC.send');

  const sc3 = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'serverchan',
      channels: { serverchan: { sendKey: 'sctp1234tXYZ' } },
    }),
    msg
  );
  assert.equal(sc3.url, 'https://1234.push.ft07.com/send/sctp1234tXYZ.send');

  // Bark, ntfy (JSON body with UTF-8/emoji, pure ASCII headers), Feishu, DingTalk, WeCom, Telegram, Webhook
  const barkReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'bark',
      channels: { bark: { deviceKey: 'bk1', serverUrl: 'https://bark.example.com/', group: 'Work', sound: 'bell' } },
    }),
    msg
  );
  assert.equal(barkReq.url, 'https://bark.example.com/push');
  assert.equal(JSON.parse(barkReq.body).device_key, 'bk1');

  const ntfyReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'ntfy',
      channels: { ntfy: { topic: 'agy-test', serverUrl: 'https://ntfy.sh', token: 'tk_abc' } },
    }),
    msg
  );
  assert.equal(ntfyReq.url, 'https://ntfy.sh/');
  assert.equal(ntfyReq.headers.Authorization, 'Bearer tk_abc');
  for (const v of Object.values(ntfyReq.headers)) {
    assert.ok(/^[\x00-\x7f]*$/.test(String(v)), 'ntfy headers must remain pure ASCII');
  }
  assert.equal(JSON.parse(ntfyReq.body).title, msg.title);

  const feishuReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({ channel: 'feishu', channels: { feishu: { webhookUrl: 'https://open.feishu.cn/hook/1' } } }),
    msg
  );
  assert.equal(JSON.parse(feishuReq.body).msg_type, 'text');

  const dingReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({ channel: 'dingtalk', channels: { dingtalk: { webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=1' } } }),
    msg
  );
  assert.equal(JSON.parse(dingReq.body).msgtype, 'markdown');

  const wecomReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({ channel: 'wecom', channels: { wecom: { webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1' } } }),
    msg
  );
  assert.equal(JSON.parse(wecomReq.body).msgtype, 'markdown');

  const tgReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({ channel: 'telegram', channels: { telegram: { botToken: '123:ABC', chatId: '-1001' } } }),
    msg
  );
  assert.equal(tgReq.url, 'https://api.telegram.org/bot123%3AABC/sendMessage');
  assert.equal(JSON.parse(tgReq.body).chat_id, '-1001');

  const whReq = notifyCore.buildChannelRequest(
    notifyCore.sanitizeNotifyConfig({ channel: 'webhook', channels: { webhook: { webhookUrl: 'https://example.com/hook', authHeader: 'Bearer x' } } }),
    msg
  );
  assert.equal(whReq.headers.Authorization, 'Bearer x');
  assert.equal(JSON.parse(whReq.body).workspace, 'my-app');

  // deliverNotification interprets channel JSON errors & HTTP errors
  const scCfg = notifyCore.sanitizeNotifyConfig({
    enabled: true,
    channel: 'serverchan',
    channels: { serverchan: { sendKey: 'SCT-TEST' } },
  });
  const okRes = await notifyCore.deliverNotification(scCfg, msg, {
    fetchFn: async () => ({ ok: true, status: 200, async text() { return JSON.stringify({ errno: 0 }); } }),
  });
  assert.equal(okRes.ok, true);

  const errRes = await notifyCore.deliverNotification(scCfg, msg, {
    fetchFn: async () => ({ ok: true, status: 200, async text() { return JSON.stringify({ errno: 40001, errmsg: 'bad sendkey' }); } }),
  });
  assert.equal(errRes.ok, false);
  assert.equal(errRes.error, 'provider rejected notification');
});

test('notify.json isolates secrets from config.json & renderer injection, and Stop hook runs non-blockingly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-notify-e2e-'));
  try {
    const secretKey = 'SUPER_SECRET_KEY_DO_NOT_LEAK';
    notifyCore.writeNotifyConfig(tmpDir, {
      enabled: true,
      channel: 'serverchan',
      minDurationSec: 0,
      channels: { serverchan: { sendKey: secretKey } },
    });

    assert.equal(fs.existsSync(path.join(tmpDir, 'notify.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'config.json')), false);

    const summary = notifyCore.getNotifyStatusSummary(tmpDir);
    assert.deepEqual(summary, {
      enabled: true,
      channel: 'serverchan',
      minDurationSec: 0,
      configured: true,
    });
    assert.equal(JSON.stringify(summary).includes(secretKey), false);

    const injectedExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
    assert.equal(injectedExpr.includes(secretKey), false);
    assert.equal(cdp.RUNTIME_PARTS.includes('notify-core.js'), false);

    // Validate hooks.json contract
    const hooksJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'hooks.json'), 'utf8'));
    const stopList = hooksJson['claude-studio-notify']?.Stop;
    assert.ok(Array.isArray(stopList) && stopList.length === 1);
    assert.equal(stopList[0].type, 'command');
    assert.equal(stopList[0].command, 'node ./scripts/notify-stop.mjs');
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'scripts', 'notify-stop.mjs')));

    // Start local HTTP server to verify detached hook delivery end-to-end
    const received = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        try {
          received.push({
            auth: req.headers.authorization || '',
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          });
        } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });

    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    try {
      const addr = server.address();
      notifyCore.writeNotifyConfig(
        tmpDir,
        {
          enabled: true,
          channel: 'webhook',
          minDurationSec: 15,
          channels: {
            webhook: {
              webhookUrl: `http://127.0.0.1:${addr.port}/hook`,
              authHeader: 'Bearer unit-test',
            },
          },
        },
        false
      );

      // 1) Skipped USER_CANCELED outputs {} immediately and triggers nothing
      const skipped = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'notify-stop.mjs')], {
        input: JSON.stringify({
          conversationId: 'conv-cancel',
          terminationReason: 'USER_CANCELED',
          fullyIdle: true,
        }),
        env: { ...process.env, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: tmpDir },
        encoding: 'utf8',
      });
      assert.equal(skipped.status, 0);
      assert.deepEqual(JSON.parse(skipped.stdout.trim()), {});
      assert.equal(received.length, 0);

      // 2) Valid long turn spawns detached worker & delivers to localhost HTTP server
      const transcriptPath = path.join(tmpDir, 'session.jsonl');
      const now = Date.now();
      fs.writeFileSync(
        transcriptPath,
        [
          JSON.stringify({
            type: 'USER_INPUT',
            source: 'USER_EXPLICIT',
            created_at: new Date(now - 25000).toISOString(),
            content: '跑完测试并构建',
          }),
          JSON.stringify({
            type: 'PLANNER_RESPONSE',
            created_at: new Date(now - 1000).toISOString(),
            content: '全部测试通过！',
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      const triggered = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'notify-stop.mjs')], {
        input: JSON.stringify({
          conversationId: 'conv-done',
          workspacePaths: ['/tmp/studio-repo'],
          transcriptPath,
          lastUserInput: '跑完测试并构建',
          terminationReason: 'NO_TOOL_CALL',
          fullyIdle: true,
        }),
        env: { ...process.env, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: tmpDir },
        encoding: 'utf8',
      });
      assert.equal(triggered.status, 0);
      assert.deepEqual(JSON.parse(triggered.stdout.trim()), {});

      const deadline = Date.now() + 5000;
      while (received.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.equal(received.length, 1, 'Detached worker should deliver HTTP webhook');
      assert.equal(received[0].auth, 'Bearer unit-test');
      assert.ok(received[0].body.title.includes('[studio-repo]'));
      assert.ok(received[0].body.body.includes('全部测试通过'));

      // Child error/idle events must leave no delivery or cooldown footprint.
      const runStop = (payload) => {
        const hook = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'notify-stop.mjs')], {
          input: JSON.stringify(payload), encoding: 'utf8',
          env: { ...process.env, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: tmpDir },
        });
        assert.equal(hook.status, 0);
        assert.equal(hook.stdout, '{}\n');
        assert.equal(hook.stderr, '');
      };
      const child = { fullyIdle: true, transcript_path: transcriptPath };
      for (const [typeName, tag] of [['invoke_subagent', '[Subagent]'], ['worker', '[Swarm]'], ['browser', '[Browser]']]) {
        fs.writeFileSync(transcriptPath, [
          { type: 'SESSION_METADATA', trajectoryMetadata: { subagentSpec: { typeName } }, created_at: new Date(now - 25000).toISOString() },
          { type: 'PLANNER_RESPONSE', content: 'done', created_at: new Date(now).toISOString() },
        ].map((e) => JSON.stringify(e)).join('\n'));
        notifyCore.writeNotifyConfig(tmpDir, { suppressChildNotifications: true });
        runStop({ ...child, conversation_id: typeName, terminationReason: 'ERROR' });
        assert.equal(notifyCore.readNotifyState(tmpDir).lastSentByConv[typeName], undefined);
        notifyCore.writeNotifyConfig(tmpDir, { suppressChildNotifications: false });
        const before = received.length;
        runStop({ ...child, conversation_id: typeName });
        const until = Date.now() + 5000;
        while (received.length === before && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
        assert.equal(received.length, before + 1);
        assert.ok(received[before].body.title.includes(tag));
        assert.equal(received[before].body.conversationId, typeName);
        assert.ok(notifyCore.readNotifyState(tmpDir).lastSentByConv[typeName] > 0);
      }
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ServerChan fullMarkdown sends full Markdown up to ~28KB with title<=32, short<=64, noip=1, while other channels stay concise', async () => {
  const longMd = `# 变更总结\n\n${'- 完成第 N 项检查并验证通过，保留完整 Markdown 代码块与细节说明。\n'.repeat(420)}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-sc-full-'));
  try {
    const transcriptPath = path.join(tmpDir, 'long.jsonl');
    const now = Date.now();
    fs.writeFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: new Date(now - 35000).toISOString(), content: '生成一份完整发版检查报告' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date(now - 1000).toISOString(), content: longMd }),
      ].join('\n') + '\n',
      'utf8'
    );

    const summaryInfo = notifyCore.readTranscriptTailSummary(transcriptPath, { nowMs: now });
    assert.ok(summaryInfo.fullReply.includes('# 变更总结'));
    assert.ok(Buffer.byteLength(summaryInfo.fullReply, 'utf8') <= 28 * 1024);

    // 1) ServerChan with fullMarkdown=true (default)
    const scCfg = notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'serverchan',
      channels: { serverchan: { sendKey: 'SCT123456', fullMarkdown: true } },
    });
    const scMsg = notifyCore.buildNotificationMessage(
      { workspacePaths: ['/tmp/very-long-workspace-directory-name-for-title-clip'], lastUserInput: '生成一份完整发版检查报告', terminationReason: 'NO_TOOL_CALL' },
      summaryInfo,
      scCfg
    );
    const scReq = notifyCore.buildChannelRequest(scCfg, scMsg);
    const scPayload = JSON.parse(scReq.body);
    assert.ok(scPayload.title.length <= 32, 'ServerChan title must be <= 32 chars');
    assert.ok(scPayload.short.length <= 64, 'ServerChan short preview must be <= 64 chars');
    assert.equal(scPayload.noip, 1);
    assert.ok(scPayload.desp.includes('# 变更总结'), 'ServerChan fullMarkdown sends full Markdown desp');
    assert.ok(Buffer.byteLength(scPayload.desp, 'utf8') <= 28 * 1024, 'ServerChan desp stays within 28KB safe ceiling');
    assert.ok(scPayload.desp.length > 5000, 'Full Markdown desp should preserve multi-KB content');

    // 2) ServerChan with fullMarkdown=false falls back to concise summary
    const scShortCfg = notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'serverchan',
      channels: { serverchan: { sendKey: 'SCT123456', fullMarkdown: false } },
    });
    const scShortMsg = notifyCore.buildNotificationMessage(
      { workspacePaths: ['/tmp/demo'], lastUserInput: '生成报告', terminationReason: 'NO_TOOL_CALL' },
      summaryInfo,
      scShortCfg
    );
    assert.equal(scShortMsg.fullBody, '');
    const scShortPayload = JSON.parse(notifyCore.buildChannelRequest(scShortCfg, scShortMsg).body);
    assert.ok(scShortPayload.desp.length < 400, 'Disabling fullMarkdown keeps desp concise');

    // 3) Non-ServerChan channels (e.g. Bark) NEVER get fullBody
    const barkCfg = notifyCore.sanitizeNotifyConfig({
      enabled: true,
      channel: 'bark',
      channels: { bark: { deviceKey: 'dev-1' } },
    });
    const barkMsg = notifyCore.buildNotificationMessage(
      { workspacePaths: ['/tmp/demo'], lastUserInput: '生成报告', terminationReason: 'NO_TOOL_CALL' },
      summaryInfo,
      barkCfg
    );
    assert.equal(barkMsg.fullBody, '');
    const barkPayload = JSON.parse(notifyCore.buildChannelRequest(barkCfg, barkMsg).body);
    assert.ok(barkPayload.body.length < 400, 'Bark stays strictly concise');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('notifyCore dataDir helpers reject non-string truthy inputs with TypeError', () => {
  for (const invalid of [{}, { toString: () => 'evil' }, 123, true, ['x']]) {
    assert.throws(() => notifyCore.resolveNotifyDataDir({}, invalid), TypeError);
    assert.throws(() => notifyCore.getNotifyConfigPath(invalid), TypeError);
    assert.throws(() => notifyCore.getNotifyStatePath(invalid), TypeError);
  }
  assert.equal(fs.existsSync(path.resolve('[object Object]')), false);
});

test('Stop summaries and duration use the current owner and do not inherit a reply from before its last input', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-owner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'mixed.jsonl');
  const base = Date.UTC(2020, 0, 1);
  const input = (id, sec, content) => ({
    type: 'USER_INPUT', conversationId: id, created_at: new Date(base + sec * 1000).toISOString(), content,
  });
  const reply = (id, content) => ({ type: 'PLANNER_RESPONSE', conversation_id: id, content });
  const read = (rows) => {
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
    return notifyCore.readTranscriptTailSummary(file, { conversationId: 'main', nowMs: base + 100_000 });
  };
  const rows = [
    input('main', 0, 'main request'), reply('main', 'main result'),
    input('child', 99, 'other request'), reply('child', 'other result'),
  ];
  const done = read(rows);
  assert.deepEqual([done.lastUserInputFromTranscript, done.fullReply, done.durationSec], ['main request', 'main result', 100]);
  const pending = read([...rows, input('main', 99, 'new request')]);
  assert.deepEqual([pending.lastUserInputFromTranscript, pending.summary, pending.durationSec], ['new request', '', 1]);
});

test('disabling reply summaries also excludes them from the ServerChan card preview for opted-in children', () => {
  const cfg = notifyCore.sanitizeNotifyConfig({ channel: 'serverchan', includeSummary: false,
    suppressChildNotifications: false, channels: { serverchan: { sendKey: 'test-only' } } });
  const msg = notifyCore.buildNotificationMessage({ nestingDepth: 1 },
    { summary: 'reply excerpt', fullReply: 'full reply' }, cfg);
  const body = JSON.parse(notifyCore.buildChannelRequest(cfg, msg).body);
  assert.match(body.title, /Subagent/);
  assert.doesNotMatch(JSON.stringify(body), /reply excerpt|full reply/);
});

test('Host RPC metadata classifies subagents, swarm workers, forked main sessions, and /btw side questions accurately', () => {
  const cfg = notificationFixture({ minDurationSec: 15, suppressChildNotifications: true });
  const allow = notificationFixture({ minDurationSec: 15, suppressChildNotifications: false });
  const barePayload = (conversationId) => ({
    conversationId,
    workspacePaths: ['/tmp/agy-repo'],
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
  });

  // 1) GetConversation with parentConversationId / rootConversationId !== ownId
  const childByParent = {
    available: true,
    conversation: {
      id: '738a3449-1111-4111-8111-111111111111',
      metadata: {
        parentConversationId: '168bf965-0000-4000-8000-000000000000',
        rootConversationId: '168bf965-0000-4000-8000-000000000000',
      },
    },
    trajectorySummary: null,
    isIndexedSideQuestion: false,
  };
  assert.equal(
    notifyCore.classifyNotificationSession(barePayload('738a3449-1111-4111-8111-111111111111'), 'main', childByParent),
    'subagent'
  );
  assert.equal(
    notifyCore.evaluateStopNotification(barePayload('738a3449-1111-4111-8111-111111111111'), cfg, {}, {
      nowMs: 100_000,
      durationSec: 1200,
      hostMetadata: childByParent,
    }).reason,
    'child_session'
  );
  assert.equal(
    notifyCore.evaluateStopNotification(barePayload('738a3449-1111-4111-8111-111111111111'), allow, {}, {
      nowMs: 100_000,
      durationSec: 1200,
      hostMetadata: childByParent,
    }).send,
    true
  );
  assert.match(
    notifyCore.buildNotificationMessage(barePayload('738a3449-1111-4111-8111-111111111111'), {}, allow, childByParent).title,
    /\[Subagent\]/
  );

  // 2) rootConversationId !== ownId without parentConversationId -> child
  const childByRootOnly = {
    id: '97a95c05-2222-4222-8222-222222222222',
    metadata: { rootConversationId: '168bf965-0000-4000-8000-000000000000' },
  };
  assert.equal(
    notifyCore.sessionKindFromMetadata(childByRootOnly, '97a95c05-2222-4222-8222-222222222222'),
    'subagent'
  );
  // Mismatched record.id must be ignored
  assert.equal(
    notifyCore.sessionKindFromMetadata(childByRootOnly, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    null
  );

  // 3) Forked main session: rootConversationId === ownId (no parentConversationId) -> stays 'main'
  const forkedMainConv = {
    id: 'f0000001-3333-4333-8333-333333333333',
    metadata: { rootConversationId: 'F0000001-3333-4333-8333-333333333333' },
  };
  assert.equal(notifyCore.classifyNotificationSession(forkedMainConv), 'main');
  const forkedMainHost = {
    available: true,
    conversation: forkedMainConv,
    trajectorySummary: { status: 'CASCADE_RUN_STATUS_IDLE' },
    isIndexedSideQuestion: false,
  };
  const forkEval = notifyCore.evaluateStopNotification(barePayload(forkedMainConv.id), cfg, {}, {
    nowMs: 100_000,
    durationSec: 1200,
    hostMetadata: forkedMainHost,
  });
  assert.equal(forkEval.send, true);
  assert.equal(forkEval.sessionKind, 'main');
  assert.doesNotMatch(
    notifyCore.buildNotificationMessage(barePayload(forkedMainConv.id), {}, cfg, forkedMainHost).title,
    /\[Subagent\]|\[Swarm\]|\[Browser\]|\[BTW\]/
  );

  // 4) GetAllCascadeTrajectories: nestingDepth > 0, truthy empty subagentSpec {}, swarm worker spec
  assert.equal(
    notifyCore.classifyNotificationSession(barePayload('c-depth'), 'main', {
      available: true,
      conversation: { id: 'c-depth', metadata: {} },
      trajectorySummary: { nestingDepth: 1 },
      isIndexedSideQuestion: false,
    }),
    'subagent'
  );
  assert.equal(
    notifyCore.classifyNotificationSession(barePayload('c-empty-spec'), 'main', {
      available: true,
      conversation: null,
      trajectorySummary: { trajectoryMetadata: { subagentSpec: {} } },
      isIndexedSideQuestion: false,
    }),
    'subagent'
  );
  const swarmHost = {
    available: true,
    conversation: { id: 'c-swarm', metadata: { parentConversationId: 'p-1' } },
    trajectorySummary: { trajectoryMetadata: { subagentSpec: { typeName: 'worker', role: 'Swarm Worker (audit)' } } },
    isIndexedSideQuestion: false,
  };
  assert.equal(notifyCore.classifyNotificationSession(barePayload('c-swarm'), 'main', swarmHost), 'swarm');
  assert.match(notifyCore.buildNotificationMessage(barePayload('c-swarm'), {}, allow, swarmHost).title, /\[Swarm\]/);

  // 5) /btw side questions (isSideQuestion even with nestingDepth: 0, or indexed in parent annotations)
  const btwDirect = {
    available: true,
    conversation: null,
    trajectorySummary: { isSideQuestion: true, nestingDepth: 0 },
    isIndexedSideQuestion: false,
  };
  assert.equal(notifyCore.classifyNotificationSession(barePayload('btw-1'), 'main', btwDirect), 'side_question');
  assert.equal(
    notifyCore.evaluateStopNotification(barePayload('btw-1'), cfg, {}, { nowMs: 100_000, durationSec: 100, hostMetadata: btwDirect }).reason,
    'child_session'
  );
  assert.match(notifyCore.buildNotificationMessage(barePayload('btw-1'), {}, allow, btwDirect).title, /\[BTW\]/);

  const btwIndexed = {
    available: true,
    conversation: null,
    trajectorySummary: { status: 'CASCADE_RUN_STATUS_IDLE' },
    isIndexedSideQuestion: true,
  };
  assert.equal(notifyCore.classifyNotificationSession(barePayload('btw-2'), 'main', btwIndexed), 'side_question');
});

test('step_index === 0 SYSTEM_MESSAGE dispatch envelope fallback activates only when Host RPC is unavailable', (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notify-envelope-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cfg = notificationFixture({ minDurationSec: 15, suppressChildNotifications: true });
  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const childId = '00930e1d-70a1-4a37-bc56-4e7f70913363';
  const mainId = 'aaaa1111-2222-4333-8444-555555555555';
  const nowMs = Date.parse('2026-12-16T10:30:00Z');

  // Real Antigravity invoke_subagent step_index: 0 SYSTEM_MESSAGE envelope
  const subagentLog = path.join(dir, 'subagent.jsonl');
  fs.writeFileSync(
    subagentLog,
    [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-12-16T10:07:37Z',
        content:
          `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:07:37Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Audit the module and return findings.\n</SYSTEM_MESSAGE>`,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-16T10:29:50Z',
        content: 'Completed audit.',
      },
    ].map((row) => JSON.stringify(row)).join('\n'),
    'utf8'
  );

  const subSummary = notifyCore.readTranscriptTailSummary(subagentLog, { nowMs, conversationId: childId });
  assert.equal(subSummary.sessionKind, 'main');
  assert.equal(subSummary.dispatchEnvelopeKind, 'subagent');
  assert.ok(subSummary.durationSec >= 1300);

  // When Host RPC is unavailable, fallback classifies as subagent and suppresses
  const offlineEval = notifyCore.evaluateStopNotification(
    { conversationId: childId, terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    cfg,
    {},
    { nowMs, summaryInfo: subSummary, hostMetadata: { available: false, reason: 'timeout' } }
  );
  assert.equal(offlineEval.send, false);
  assert.equal(offlineEval.reason, 'child_session');
  assert.equal(offlineEval.sessionKind, 'subagent');

  // When Host RPC IS available and returns a clean main session, fallback does NOT override it
  const onlineMainEval = notifyCore.evaluateStopNotification(
    { conversationId: childId, terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    cfg,
    {},
    {
      nowMs,
      summaryInfo: subSummary,
      hostMetadata: {
        available: true,
        conversation: { id: childId, metadata: {} },
        trajectorySummary: { status: 'CASCADE_RUN_STATUS_IDLE' },
        isIndexedSideQuestion: false,
      },
    }
  );
  assert.equal(onlineMainEval.send, true);
  assert.equal(onlineMainEval.sessionKind, 'main');

  // Regular main session that later receives a subagent [Message] at step_index > 0 must NEVER be suppressed
  const mainLog = path.join(dir, 'main.jsonl');
  fs.writeFileSync(
    mainLog,
    [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-16T10:00:00Z',
        content: 'Run a deep review using a subagent',
      },
      {
        step_index: 5,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-16T10:25:00Z',
        content:
          `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:25:00Z sender=${childId} priority=MESSAGE_PRIORITY_HIGH content=Subagent finished.\n</SYSTEM_MESSAGE>`,
      },
      {
        step_index: 6,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-16T10:29:50Z',
        content: 'All done!',
      },
    ].map((row) => JSON.stringify(row)).join('\n'),
    'utf8'
  );
  const mainSummary = notifyCore.readTranscriptTailSummary(mainLog, { nowMs, conversationId: mainId });
  assert.equal(mainSummary.dispatchEnvelopeKind, null);
  const mainEval = notifyCore.evaluateStopNotification(
    { conversationId: mainId, terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    cfg,
    {},
    { nowMs, summaryInfo: mainSummary, hostMetadata: { available: false, reason: 'no_ls_env' } }
  );
  assert.equal(mainEval.send, true);
  assert.equal(mainEval.sessionKind, 'main');

  // Plain prose or self-sender at step_index: 0 must NOT trigger dispatch envelope fallback
  assert.equal(
    notifyCore.detectSubagentDispatchEnvelope({
      step_index: 0,
      source: 'SYSTEM',
      type: 'SYSTEM_MESSAGE',
      content: 'You are a Swarm Worker (example)',
    }, mainId),
    null
  );
  assert.equal(
    notifyCore.detectSubagentDispatchEnvelope({
      step_index: 0,
      source: 'SYSTEM',
      type: 'SYSTEM_MESSAGE',
      content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:07:37Z sender=${childId} priority=MESSAGE_PRIORITY_HIGH content=self`,
    }, childId),
    null
  );
});

test('resolveHostSessionMetadata bounds timeouts, short-circuits proved children, and queries trajectories on 404/empty', async () => {
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:41234', ANTIGRAVITY_CSRF_TOKEN: 'test-csrf' };

  // 1) GetConversation proves child -> does NOT call GetAllCascadeTrajectories when refineChildKind is false
  let lsCalls = 0;
  const proved = await resolveHostSessionMetadata('child-1', {
    env,
    callConv: async () => ({
      ok: true,
      data: { conversation: { id: 'child-1', metadata: { parentConversationId: 'main-1' } } },
    }),
    callLs: async () => {
      lsCalls += 1;
      return { ok: true, data: { trajectorySummaries: {} } };
    },
  });
  assert.equal(proved.available, true);
  assert.equal(lsCalls, 0);
  assert.equal(notifyCore.sessionKindFromHostMetadata(proved, 'child-1'), 'subagent');

  // 2) GetConversation returns 404 (/btw) -> falls through to GetAllCascadeTrajectories and catches indexed side question
  const btwMeta = await resolveHostSessionMetadata('btw-cid', {
    env,
    callConv: async () => ({ ok: false, reason: 'http_404' }),
    callLs: async () => ({
      ok: true,
      data: {
        trajectorySummaries: {
          'parent-cid': {
            status: 'CASCADE_RUN_STATUS_IDLE',
            annotations: { sideQuestionCascadeIds: ['btw-cid'] },
          },
        },
      },
    }),
  });
  assert.equal(btwMeta.available, true);
  assert.equal(btwMeta.isIndexedSideQuestion, true);
  assert.equal(notifyCore.sessionKindFromHostMetadata(btwMeta, 'btw-cid'), 'side_question');

  // 3) Timeout on GetConversation stops immediately without calling GetAllCascadeTrajectories
  let lsCallsAfterTimeout = 0;
  const timedOut = await resolveHostSessionMetadata('child-timeout', {
    env,
    timeoutMs: 300,
    callConv: async () => ({ ok: false, reason: 'timeout' }),
    callLs: async () => {
      lsCallsAfterTimeout += 1;
      return { ok: true, data: { trajectorySummaries: {} } };
    },
  });
  assert.equal(timedOut.available, false);
  assert.equal(timedOut.reason, 'timeout');
  assert.equal(lsCallsAfterTimeout, 0);
});

test('startNotification async flow integrates Host RPC suppression, Fork pass-through, opt-in tags, and timeout fallback', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-notify-rpc-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:41235', ANTIGRAVITY_CSRF_TOKEN: 'test-csrf' };
  const nowMs = Date.parse('2026-12-16T10:30:00Z');
  const writeConfig = (suppressChildNotifications) => {
    notifyCore.writeNotifyConfig(
      tmpDir,
      {
        enabled: true,
        channel: 'webhook',
        minDurationSec: 15,
        suppressChildNotifications,
        channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
      },
      false
    );
  };

  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const subagentId = '738a3449-1111-4111-8111-111111111111';
  const forkId = 'f0000001-2222-4222-8222-222222222222';
  const btwId = 'b7000001-3333-4333-8333-333333333333';
  const mainId = 'a0000001-4444-4444-8444-444444444444';

  const subTranscript = path.join(tmpDir, 'sub.jsonl');
  fs.writeFileSync(
    subTranscript,
    [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-16T10:05:00Z',
        content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:05:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Long task\n</SYSTEM_MESSAGE>`,
      },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Subagent done.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );
  const mainTranscript = path.join(tmpDir, 'main.jsonl');
  fs.writeFileSync(
    mainTranscript,
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-16T10:10:00Z', content: 'Fix bug' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Fixed bug.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  const delivered = [];
  const deliver = async (item) => { delivered.push(item); };

  // 1) Long-running subagent suppressed via Host RPC when suppressChildNotifications: true
  writeConfig(true);
  await startNotification(
    { conversationId: subagentId, transcriptPath: subTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      callConv: async () => ({
        ok: true,
        data: { conversation: { id: subagentId, metadata: { parentConversationId: parentId, rootConversationId: parentId } } },
      }),
      callLs: async () => ({ ok: true, data: { trajectorySummaries: {} } }),
    }
  );
  assert.equal(delivered.length, 0);

  // 2) Same subagent allowed and tagged [Swarm] when suppressChildNotifications: false
  writeConfig(false);
  await startNotification(
    { conversationId: subagentId, transcriptPath: subTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      callConv: async () => ({
        ok: true,
        data: { conversation: { id: subagentId, metadata: { parentConversationId: parentId } } },
      }),
      callLs: async () => ({
        ok: true,
        data: { trajectorySummaries: { [subagentId]: { nestingDepth: 1, trajectoryMetadata: { subagentSpec: { typeName: 'worker' } } } } },
      }),
    }
  );
  assert.equal(delivered.length, 1);
  assert.match(delivered[0].msg.title, /\[Swarm\]/);

  // 3) Forked main session (rootConversationId === ownId) NOT suppressed when suppressChildNotifications: true
  writeConfig(true);
  await startNotification(
    { conversationId: forkId, transcriptPath: mainTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      callConv: async () => ({
        ok: true,
        data: { conversation: { id: forkId, metadata: { rootConversationId: forkId } } },
      }),
      callLs: async () => ({ ok: true, data: { trajectorySummaries: { [forkId]: { status: 'CASCADE_RUN_STATUS_IDLE' } } } }),
    }
  );
  assert.equal(delivered.length, 2);
  assert.doesNotMatch(delivered[1].msg.title, /\[Subagent\]|\[Swarm\]|\[Browser\]|\[BTW\]/);

  // 4) /btw side question (GetConversation 404 + GetAllCascadeTrajectories isSideQuestion) suppressed
  await startNotification(
    { conversationId: btwId, transcriptPath: mainTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      callConv: async () => ({ ok: false, reason: 'http_404' }),
      callLs: async () => ({ ok: true, data: { trajectorySummaries: { [btwId]: { isSideQuestion: true } } } }),
    }
  );
  assert.equal(delivered.length, 2);

  // 5) Host RPC unavailable/timed out -> subagent falls back to step_index === 0 SYSTEM_MESSAGE envelope and is suppressed;
  //    regular main session still notifies without hanging
  const subagentId2 = '738a3449-9999-4999-8999-999999999999';
  await startNotification(
    { conversationId: subagentId2, transcriptPath: subTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      timeoutMs: 250,
      callConv: async () => ({ ok: false, reason: 'timeout' }),
      callLs: async () => ({ ok: false, reason: 'timeout' }),
    }
  );
  assert.equal(delivered.length, 2);

  await startNotification(
    { conversationId: mainId, transcriptPath: mainTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver,
      timeoutMs: 250,
      callConv: async () => ({ ok: false, reason: 'timeout' }),
      callLs: async () => ({ ok: false, reason: 'timeout' }),
    }
  );
  assert.equal(delivered.length, 3);
  assert.equal(delivered[2].msg.conversationId, mainId);
});

test('Stop hook subprocess end-to-end suppresses real-shape subagents and /btw via live localhost Host RPC mock', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-stop-rpc-e2e-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const subagentId = '738a3449-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const forkId = 'f0000001-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const btwId = 'b7000001-cccc-4ccc-8ccc-cccccccccccc';
  const csrf = 'e2e-host-csrf-token';

  const rpcHits = [];
  const hostServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.headers['x-antigravity-csrf-token'] !== csrf) {
        res.writeHead(403);
        res.end();
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      rpcHits.push({ url: req.url, body });
      if (req.url === '/product.v1.ConversationService/GetConversation') {
        if (body.conversationId === subagentId) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            conversation: {
              id: subagentId,
              metadata: { parentConversationId: parentId, rootConversationId: parentId },
            },
          }));
          return;
        }
        if (body.conversationId === forkId) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            conversation: {
              id: forkId,
              metadata: { rootConversationId: forkId },
            },
          }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      if (req.url === '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          trajectorySummaries: {
            [forkId]: { status: 'CASCADE_RUN_STATUS_IDLE' },
            [parentId]: {
              status: 'CASCADE_RUN_STATUS_IDLE',
              annotations: { sideQuestionCascadeIds: [btwId] },
            },
          },
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  const received = [];
  const webhookServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { received.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise((r) => hostServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => webhookServer.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await new Promise((r) => hostServer.close(r));
    await new Promise((r) => webhookServer.close(r));
  });

  const hostPort = hostServer.address().port;
  const webhookPort = webhookServer.address().port;
  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 15,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: `http://127.0.0.1:${webhookPort}/hook` } },
    },
    false
  );

  // Real-shape transcript without any synthetic SESSION_METADATA / TRAJECTORY_METADATA lines
  const transcriptPath = path.join(tmpDir, 'real-shape.jsonl');
  const now = Date.now();
  fs.writeFileSync(
    transcriptPath,
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: new Date(now - 950_000).toISOString(), content: 'Run long task' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: new Date(now - 1000).toISOString(), content: 'Done.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  const runHook = (conversationId) => {
    const res = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'notify-stop.mjs')], {
      input: JSON.stringify({
        conversationId,
        transcriptPath,
        workspacePaths: ['/tmp/claude-studio'],
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      }),
      encoding: 'utf8',
      timeout: 5000,
      env: {
        ...process.env,
        AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: tmpDir,
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hostPort}`,
        ANTIGRAVITY_CSRF_TOKEN: csrf,
      },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '{}\n');
  };

  // Subagent and /btw are suppressed; forked main session is delivered
  runHook(subagentId);
  runHook(btwId);
  runHook(forkId);

  const allThreeDispatched = () => {
    const convIds = new Set(
      rpcHits.filter((h) => h.url.endsWith('/GetConversation')).map((h) => h.body?.conversationId)
    );
    const lsCount = rpcHits.filter((h) => h.url.endsWith('/GetAllCascadeTrajectories')).length;
    const pendingRelays = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.notify-stop-'));
    return (
      convIds.has(subagentId) &&
      convIds.has(btwId) &&
      convIds.has(forkId) &&
      lsCount >= 2 &&
      pendingRelays.length === 0 &&
      received.length >= 1
    );
  };
  const deadline = Date.now() + 8000;
  while (!allThreeDispatched() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(allThreeDispatched(), true, 'All 3 detached dispatch workers should complete Host RPC checks');
  // Allow any stray delivery worker to settle before asserting only the fork notified
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(received.length, 1);
  assert.equal(received[0].conversationId, forkId);
  assert.doesNotMatch(received[0].title, /\[Subagent\]|\[Swarm\]|\[Browser\]|\[BTW\]/);
  assert.equal(notifyCore.readNotifyState(tmpDir).lastSentByConv[subagentId], undefined);
  assert.equal(notifyCore.readNotifyState(tmpDir).lastSentByConv[btwId], undefined);
  assert.ok(rpcHits.some((h) => h.url.endsWith('/GetConversation') && h.body.conversationId === subagentId));
  assert.ok(rpcHits.some((h) => h.url.endsWith('/GetConversation') && h.body.conversationId === btwId));
  assert.ok(rpcHits.some((h) => h.url.endsWith('/GetConversation') && h.body.conversationId === forkId));
});

test('P1-1: invalid, empty, or partial Host RPC responses never disable dispatch-envelope fallback', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-p1-1-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:41236', ANTIGRAVITY_CSRF_TOKEN: 'test-csrf' };
  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const childId = '738a3449-5555-4555-8555-555555555555';
  const nowMs = Date.parse('2026-12-16T10:30:00Z');

  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 15,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );

  const subTranscript = path.join(tmpDir, 'sub.jsonl');
  fs.writeFileSync(
    subTranscript,
    [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-16T10:05:00Z',
        content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:05:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Subagent task\n</SYSTEM_MESSAGE>`,
      },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Done.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  // Reject {}, { conversation: null }, [], and mismatched id when trajectories time out
  for (const badData of [{}, { conversation: null }, [], { id: 'other-id', metadata: {} }]) {
    const meta = await resolveHostSessionMetadata(childId, {
      env,
      callConv: async () => ({ ok: true, data: badData }),
      callLs: async () => ({ ok: false, reason: 'timeout' }),
    });
    assert.equal(meta.available, false);
    assert.equal(meta.complete, false);
    assert.equal(meta.conversation, null);
  }

  // Partial GetConversation (valid id, no self-root/child evidence) + GetAllCascadeTrajectories timeout
  // must NOT disable strict dispatch-envelope fallback
  const partialMeta = await resolveHostSessionMetadata(childId, {
    env,
    callConv: async () => ({ ok: true, data: { conversation: { id: childId, metadata: { createTime: '2026-12-16T10:05:00Z' } } } }),
    callLs: async () => ({ ok: false, reason: 'timeout' }),
  });
  assert.equal(partialMeta.available, false);
  assert.equal(partialMeta.complete, false);

  const delivered = [];
  for (const badData of [
    {},
    { conversation: null },
    [],
    { conversation: { id: childId, metadata: { createTime: '2026-12-16T10:05:00Z' } } },
  ]) {
    await startNotification(
      { conversationId: childId, transcriptPath: subTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
      tmpDir,
      nowMs,
      {
        env,
        deliver: async (item) => delivered.push(item),
        callConv: async () => ({ ok: true, data: badData }),
        callLs: async () => ({ ok: false, reason: 'timeout' }),
      }
    );
  }
  assert.equal(delivered.length, 0, 'Subagent must still be suppressed via dispatch-envelope fallback');
});

test('P1-2: progressive bounded first-line read parses >8 KiB step_index === 0 envelope in >72 KiB transcript and caps at 128 KiB', (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-p1-2-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const childId = '738a3449-6666-4666-8666-666666666666';
  const nowMs = Date.parse('2026-12-16T10:30:00Z');

  // 9 KiB first JSONL line + >72 KiB total transcript
  const longFirstFile = path.join(dir, 'long-first.jsonl');
  const firstLine = JSON.stringify({
    step_index: 0,
    source: 'SYSTEM',
    type: 'SYSTEM_MESSAGE',
    created_at: '2026-12-16T10:00:00Z',
    content:
      `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:00:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=` +
      '详情'.repeat(1600) + // ~9.6 KiB UTF-8 multibyte text
      '\n</SYSTEM_MESSAGE>',
  });
  assert.ok(Buffer.byteLength(firstLine, 'utf8') > 9 * 1024);

  const rows = [firstLine];
  const filler = 'y'.repeat(2048);
  for (let i = 1; i <= 40; i++) {
    rows.push(JSON.stringify({ step_index: i, type: 'TOOL_RESULT', content: filler }));
  }
  rows.push(
    JSON.stringify({
      step_index: 41,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-16T10:29:50Z',
      content: 'Long subagent run completed cleanly.',
    })
  );
  fs.writeFileSync(longFirstFile, rows.join('\n') + '\n', 'utf8');
  assert.ok(fs.statSync(longFirstFile).size > 72 * 1024);

  const summary = notifyCore.readTranscriptTailSummary(longFirstFile, { nowMs, conversationId: childId });
  assert.equal(summary.dispatchEnvelopeKind, 'subagent');
  assert.ok(summary.summary.includes('Long subagent run completed cleanly'));

  // >128 KiB first line cleanly hits the cap and returns null without failing
  const hugeFirstFile = path.join(dir, 'huge-first.jsonl');
  const hugeLine = JSON.stringify({
    step_index: 0,
    source: 'SYSTEM',
    type: 'SYSTEM_MESSAGE',
    content:
      `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:00:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=` +
      'z'.repeat(135 * 1024) +
      '\n</SYSTEM_MESSAGE>',
  });
  fs.writeFileSync(
    hugeFirstFile,
    [hugeLine, ...rows.slice(1)].join('\n') + '\n',
    'utf8'
  );
  const hugeSummary = notifyCore.readTranscriptTailSummary(hugeFirstFile, { nowMs, conversationId: childId });
  assert.equal(hugeSummary.dispatchEnvelopeKind, null);
  assert.ok(hugeSummary.summary.includes('Long subagent run completed cleanly'));
});

test('P1-3: Fork self-root returns explicit main and resists inherited dispatch envelope even when trajectories are offline', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-p1-3-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:41237', ANTIGRAVITY_CSRF_TOKEN: 'test-csrf' };
  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const forkId = 'f0000001-7777-4777-8777-777777777777';
  const nowMs = Date.parse('2026-12-16T10:30:00Z');

  // Direct unit check: self-root returns explicit 'main'
  const forkConv = { id: forkId, metadata: { rootConversationId: forkId.toUpperCase() } };
  assert.equal(notifyCore.sessionKindFromMetadata(forkConv, forkId), 'main');
  // Child evidence still beats self-root if both somehow appear
  assert.equal(
    notifyCore.sessionKindFromMetadata(
      { id: forkId, metadata: { rootConversationId: forkId, parentConversationId: parentId } },
      forkId
    ),
    'subagent'
  );

  // Fork main session whose transcript inherited a step_index === 0 dispatch envelope while trajectories are offline
  const inheritedTranscript = path.join(tmpDir, 'fork-inherited.jsonl');
  fs.writeFileSync(
    inheritedTranscript,
    [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-16T10:00:00Z',
        content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:00:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Inherited step\n</SYSTEM_MESSAGE>`,
      },
      { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-16T10:15:00Z', content: 'Continue in fork' },
      { step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Fork reply done.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 15,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );

  const delivered = [];
  await startNotification(
    { conversationId: forkId, transcriptPath: inheritedTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver: async (item) => delivered.push(item),
      callConv: async () => ({ ok: true, data: { conversation: forkConv } }),
      callLs: async () => ({ ok: false, reason: 'timeout' }),
    }
  );
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].decision.sessionKind, 'main');
  assert.doesNotMatch(delivered[0].msg.title, /\[Subagent\]|\[Swarm\]|\[Browser\]|\[BTW\]/);
});

test('P2-1 & P2-2: startNotification re-reads cooldown state after async RPC and refines payload-only subagent to [Swarm] when opted in', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-p2-1-2-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:41238', ANTIGRAVITY_CSRF_TOKEN: 'test-csrf' };
  const nowMs = Date.parse('2026-12-16T10:30:00Z');
  const mainId = 'a0000001-8888-4888-8888-888888888888';
  const swarmId = 's0000001-9999-4999-8999-999999999999';
  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';

  const transcript = path.join(tmpDir, 'turn.jsonl');
  fs.writeFileSync(
    transcript,
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-16T10:15:00Z', content: 'Work' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Finished.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  // P2-1: Concurrent worker writes cooldown state while async Host RPC is in flight
  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 15,
      cooldownSec: 60,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );
  const delivered = [];
  await startNotification(
    { conversationId: mainId, transcriptPath: transcript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    {
      env,
      deliver: async (item) => delivered.push(item),
      callConv: async () => {
        notifyCore.recordNotifySent(tmpDir, mainId, nowMs - 2000);
        return { ok: true, data: { conversation: { id: mainId, metadata: { rootConversationId: mainId } } } };
      },
      callLs: async () => ({ ok: true, data: { trajectorySummaries: { [mainId]: { status: 'CASCADE_RUN_STATUS_IDLE' } } } }),
    }
  );
  assert.equal(delivered.length, 0, 'Freshly recorded cooldown during async RPC must suppress duplicate delivery');

  // P2-2: Opt-in suppressChildNotifications: false with generic payload parentConversationId refines [Subagent] -> [Swarm]
  notifyCore.writeNotifyConfig(tmpDir, { suppressChildNotifications: false });
  let lsQueried = false;
  await startNotification(
    {
      conversationId: swarmId,
      parentConversationId: parentId,
      transcriptPath: transcript,
      workspacePaths: ['/tmp/repo'],
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    },
    tmpDir,
    nowMs,
    {
      env,
      deliver: async (item) => delivered.push(item),
      callConv: async () => ({
        ok: true,
        data: { conversation: { id: swarmId, metadata: { parentConversationId: parentId } } },
      }),
      callLs: async () => {
        lsQueried = true;
        return {
          ok: true,
          data: {
            trajectorySummaries: {
              [swarmId]: { nestingDepth: 1, trajectoryMetadata: { subagentSpec: { typeName: 'worker', role: 'Swarm Worker (fix)' } } },
            },
          },
        };
      },
    }
  );
  assert.equal(lsQueried, true);
  assert.equal(delivered.length, 1);
  assert.match(delivered[0].msg.title, /\[Swarm\]/);
});

test('P2-3: real localhost slow Host RPC aborts within bounded timeout and falls back cleanly', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-p2-3-timeout-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const pendingTimers = [];
  const slowServer = http.createServer((req, res) => {
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      }
    }, 3000);
    timer.unref?.();
    pendingTimers.push(timer);
    req.on('close', () => clearTimeout(timer));
  });
  await new Promise((r) => slowServer.listen(0, '127.0.0.1', r));
  t.after(async () => {
    for (const timer of pendingTimers) clearTimeout(timer);
    slowServer.closeAllConnections?.();
    await new Promise((r) => slowServer.close(r));
  });

  const env = {
    ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${slowServer.address().port}`,
    ANTIGRAVITY_CSRF_TOKEN: 'timeout-csrf',
  };
  const parentId = '168bf965-e51d-4ef6-83de-f78c3e7189b7';
  const subId = '738a3449-dddd-4ddd-8ddd-dddddddddddd';
  const mainId = 'a0000001-eeee-4eee-8eee-eeeeeeeeeeee';
  const nowMs = Date.parse('2026-12-16T10:30:00Z');

  const startedAt = Date.now();
  const meta = await resolveHostSessionMetadata(subId, { env, timeoutMs: 250 });
  const elapsedMs = Date.now() - startedAt;
  assert.equal(meta.available, false);
  assert.equal(meta.complete, false);
  assert.equal(meta.reason, 'timeout');
  assert.ok(elapsedMs < 1500, `Host RPC should abort promptly on timeout (took ${elapsedMs}ms)`);

  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 15,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );
  const subTranscript = path.join(tmpDir, 'sub.jsonl');
  fs.writeFileSync(
    subTranscript,
    [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-16T10:05:00Z',
        content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-16T10:05:00Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Slow LS test\n</SYSTEM_MESSAGE>`,
      },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Done.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );
  const mainTranscript = path.join(tmpDir, 'main.jsonl');
  fs.writeFileSync(
    mainTranscript,
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-16T10:15:00Z', content: 'Normal request' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-16T10:29:50Z', content: 'Normal reply.' },
    ].map((e) => JSON.stringify(e)).join('\n'),
    'utf8'
  );

  const delivered = [];
  const deliver = async (item) => delivered.push(item);
  await startNotification(
    { conversationId: subId, transcriptPath: subTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    { env, timeoutMs: 250, deliver }
  );
  assert.equal(delivered.length, 0);

  await startNotification(
    { conversationId: mainId, transcriptPath: mainTranscript, workspacePaths: ['/tmp/repo'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    nowMs,
    { env, timeoutMs: 250, deliver }
  );
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].msg.conversationId, mainId);
});

test('formatDuration formats >= 1h as XhYm while keeping < 1h as XmYs / Xs and null omitted', () => {
  assert.equal(notifyCore.formatDuration(0), '0s');
  assert.equal(notifyCore.formatDuration(59), '59s');
  assert.equal(notifyCore.formatDuration(60), '1m0s');
  assert.equal(notifyCore.formatDuration(3599), '59m59s');
  assert.equal(notifyCore.formatDuration(3600), '1h0m');
  assert.equal(notifyCore.formatDuration(3659), '1h0m');
  assert.equal(notifyCore.formatDuration(3900), '1h5m');
  assert.equal(notifyCore.formatDuration(18059), '5h0m');
  assert.equal(notifyCore.formatDuration(null), '');
  assert.equal(notifyCore.formatDuration(-5), '');
  assert.equal(notifyCore.formatDuration(Number.NaN), '');

  const msgHour = notifyCore.buildNotificationMessage(
    { workspacePaths: ['/tmp/demo'], terminationReason: 'NO_TOOL_CALL' },
    { durationSec: 3900, summary: 'done' },
    notifyCore.DEFAULT_NOTIFY_CONFIG
  );
  assert.equal(msgHour.title, '✅ [demo] 任务完成 (1h5m)');
  assert.equal(msgHour.durationSec, 3900);

  const msgErrHour = notifyCore.buildNotificationMessage(
    { workspacePaths: ['/tmp/demo'], terminationReason: 'ERROR', error: 'fail' },
    { durationSec: 3900 },
    notifyCore.DEFAULT_NOTIFY_CONFIG
  );
  assert.equal(msgErrHour.title, '❌ [demo] 执行异常 (1h5m)');

  const msgNull = notifyCore.buildNotificationMessage(
    { workspacePaths: ['/tmp/demo'], terminationReason: 'NO_TOOL_CALL' },
    { durationSec: null, summary: 'done' },
    notifyCore.DEFAULT_NOTIFY_CONFIG
  );
  assert.equal(msgNull.title, '✅ [demo] 任务完成');
  assert.equal(msgNull.durationSec, null);
});

test('bounded backward scan recovers current turn USER_INPUT in multi-turn >64KB logs and handles chunk/UTF-8/invalid boundaries', (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notify-bscan-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = Date.UTC(2026, 10, 1, 0, 0, 0);
  const stamp = (sec) => new Date(base + sec * 1000).toISOString();

  // A2: Old session created 5 hours ago; current turn ran 60s with 90KB of tool output
  const multiTurnLog = path.join(dir, 'multi-turn.jsonl');
  const rows = [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(0), content: '五小时前的第一轮' },
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(30), content: '第一轮完成' },
    { step_index: 2, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(18000), content: '续聊：修复推送计时' },
    { step_index: 3, type: 'TOOL_RESULT', created_at: stamp(18020), content: '中'.repeat(30000) },
    { step_index: 4, type: 'PLANNER_RESPONSE', created_at: stamp(18059), content: '已修复完成' },
  ];
  // Use CRLF and omit trailing newline (A14)
  fs.writeFileSync(multiTurnLog, rows.map((r) => JSON.stringify(r)).join('\r\n'), 'utf8');
  const multiRes = notifyCore.readTranscriptTailSummary(multiTurnLog, { nowMs: base + 18060 * 1000 });
  assert.equal(multiRes.durationSec, 60);
  assert.equal(multiRes.durationSource, 'user_input');
  assert.equal(multiRes.lastUserInputFromTranscript, '续聊：修复推送计时');
  assert.equal(multiRes.summary, '已修复完成');

  // A5/A6: UTF-8 multi-byte Chinese USER_INPUT crossing the exact 64KiB chunk boundary
  const crossLog = path.join(dir, 'cross-chunk.jsonl');
  const fillerTool = JSON.stringify({ step_index: 2, type: 'TOOL_RESULT', created_at: stamp(18030), content: 'a'.repeat(65490) });
  const crossRows = [
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: stamp(0), content: '远古消息' }),
    JSON.stringify({ step_index: 1, type: 'USER_INPUT', created_at: stamp(18010), content: '跨块中文测试😀边界字符验证' }),
    fillerTool,
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(18058), content: '跨块回复' }),
  ];
  fs.writeFileSync(crossLog, crossRows.join('\n') + '\n', 'utf8');
  const crossRes = notifyCore.readTranscriptTailSummary(crossLog, { nowMs: base + 18060 * 1000 });
  assert.equal(crossRes.durationSec, 50);
  assert.equal(crossRes.lastUserInputFromTranscript, '跨块中文测试😀边界字符验证');

  // A8: Tool output exceeding maxScanBytes returns null instead of head[0] (5 hours)
  const hugeRes = notifyCore.readTranscriptTailSummary(multiTurnLog, {
    nowMs: base + 18060 * 1000,
    maxBytes: 4096,
    maxScanBytes: 8192,
  });
  assert.equal(hugeRes.durationSec, null);
  assert.equal(hugeRes.scanTruncated, true);
  assert.equal(hugeRes.allowHostFallback, true);

  // A9: Latest USER_INPUT exists but lacks created_at -> must NOT fall back to previous turn or head[0]
  const missingTsLog = path.join(dir, 'missing-ts.jsonl');
  fs.writeFileSync(
    missingTsLog,
    [
      { step_index: 0, type: 'USER_INPUT', created_at: stamp(0), content: '5h ago' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(10), content: 'old reply' },
      { step_index: 2, type: 'USER_INPUT', content: 'new input without timestamp' },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(18059), content: 'new reply' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const missingTsRes = notifyCore.readTranscriptTailSummary(missingTsLog, { nowMs: base + 18060 * 1000 });
  assert.equal(missingTsRes.durationSec, null);
  assert.equal(missingTsRes.lastUserInputFromTranscript, 'new input without timestamp');
  assert.equal(missingTsRes.summary, 'new reply');

  // A10: Future entries written after stopTime are excluded so async dispatch recovers its own turn cleanly
  const futureLog = path.join(dir, 'future.jsonl');
  fs.writeFileSync(
    futureLog,
    [
      { step_index: 0, type: 'USER_INPUT', created_at: stamp(100), content: 'turn 1 prompt' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(155), content: 'turn 1 reply' },
      { step_index: 2, type: 'USER_INPUT', created_at: stamp(162), content: 'turn 2 future prompt' },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(165), content: 'turn 2 future reply' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const futureRes = notifyCore.readTranscriptTailSummary(futureLog, { nowMs: base + 160 * 1000 });
  assert.equal(futureRes.durationSec, 60);
  assert.equal(futureRes.lastUserInputFromTranscript, 'turn 1 prompt');
  assert.equal(futureRes.summary, 'turn 1 reply');

  // A12: Case-insensitive conversationId ownership matching
  const caseLog = path.join(dir, 'case.jsonl');
  fs.writeFileSync(
    caseLog,
    [
      { step_index: 0, conversationId: 'CONV-AA-11', type: 'USER_INPUT', created_at: stamp(100), content: 'mine' },
      { step_index: 1, conversationId: 'conv-other', type: 'USER_INPUT', created_at: stamp(159), content: 'other' },
      { step_index: 2, conversationId: 'conv-aa-11', type: 'PLANNER_RESPONSE', created_at: stamp(158), content: 'my reply' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const caseRes = notifyCore.readTranscriptTailSummary(caseLog, {
    conversationId: 'conv-aa-11',
    nowMs: base + 160 * 1000,
  });
  assert.equal(caseRes.durationSec, 60);
  assert.equal(caseRes.lastUserInputFromTranscript, 'mine');
  assert.equal(caseRes.summary, 'my reply');

  // B5: Full file without USER_INPUT but containing two separated SYSTEM_MESSAGE -> PLANNER_RESPONSE activities
  // Without priorIdle, conservatively returns null (neither whole-file 5h nor heuristic cut)
  const noUserMultiLog = path.join(dir, 'no-user-multi.jsonl');
  fs.writeFileSync(
    noUserMultiLog,
    [
      { step_index: 0, type: 'SYSTEM_MESSAGE', created_at: stamp(0), content: 'first run' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(60), content: 'first done' },
      { step_index: 2, type: 'SYSTEM_MESSAGE', created_at: stamp(18000), content: 'second wake' },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(18045), content: 'second done' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const noUserMultiRes = notifyCore.readTranscriptTailSummary(noUserMultiLog, { nowMs: base + 18060 * 1000 });
  assert.equal(noUserMultiRes.durationSec, null);
  assert.equal(noUserMultiRes.durationSource, 'unknown');

  // P2-1: Single-run without USER_INPUT having a mid-run progress reply + TOOL_RESULT + MESSAGE must NOT be cut to 2s
  const singleRunProgressLog = path.join(dir, 'single-run-progress.jsonl');
  fs.writeFileSync(
    singleRunProgressLog,
    [
      { step_index: 0, type: 'SYSTEM_MESSAGE', created_at: stamp(0), content: 'start task' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(45), content: 'working on it' },
      { step_index: 2, type: 'TOOL_RESULT', created_at: stamp(80), content: 'tool done' },
      { step_index: 3, type: 'MESSAGE', created_at: stamp(98), content: 'internal note' },
      { step_index: 4, type: 'PLANNER_RESPONSE', created_at: stamp(99), content: 'final result' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const progressRes = notifyCore.readTranscriptTailSummary(singleRunProgressLog, { nowMs: base + 100 * 1000 });
  assert.equal(progressRes.durationSec, 99);
  assert.equal(progressRes.durationSource, 'single_run');

  // P1-4: Future USER_INPUT sitting between an older turn and a valid current reply must NOT splice old prompt/duration
  const futureConflictLog = path.join(dir, 'future-conflict.jsonl');
  fs.writeFileSync(
    futureConflictLog,
    [
      { step_index: 0, type: 'USER_INPUT', created_at: stamp(1), content: 'old prompt' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(5), content: 'past reply' },
      { step_index: 2, type: 'USER_INPUT', created_at: stamp(101), content: 'skewed future prompt' },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(99), content: 'current reply' },
    ].map((r) => JSON.stringify(r)).join('\n'),
    'utf8'
  );
  const futureConflictRes = notifyCore.readTranscriptTailSummary(futureConflictLog, { nowMs: base + 100 * 1000 });
  assert.equal(futureConflictRes.durationSec, null);
  assert.equal(futureConflictRes.allowHostFallback, false);
  assert.equal(futureConflictRes.summary, 'current reply');
  assert.equal(futureConflictRes.lastUserInputFromTranscript, '');

  // P2-5: Complete USER_INPUT line landing cleanly on the exact maxScanBytes boundary is recovered via 1-byte newline probe
  const exactBoundaryLog = path.join(dir, 'exact-boundary.jsonl');
  const exactPrefix = '{}\n';
  const baseObj = { step_index: 1, type: 'USER_INPUT', created_at: stamp(18000), content: '' };
  const overhead = Buffer.byteLength(JSON.stringify(baseObj), 'utf8');
  baseObj.content = 'x'.repeat(65536 - overhead);
  const exactLine = JSON.stringify(baseObj);
  assert.equal(Buffer.byteLength(exactLine, 'utf8'), 65536);
  fs.writeFileSync(exactBoundaryLog, exactPrefix + exactLine, 'utf8');
  const exactRes = notifyCore.readTranscriptTailSummary(exactBoundaryLog, {
    nowMs: base + 18060 * 1000,
    maxBytes: 65536,
    maxScanBytes: 65536,
  });
  assert.equal(exactRes.durationSec, 60);
  assert.equal(exactRes.scanTruncated, false);
});

test('independent lastIdleByConv isolates secondary wakes even after muted short turns and preserves continuous non-idle runs', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notify-idle-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const base = Date.UTC(2026, 10, 1, 8, 0, 0);
  const stamp = (sec) => new Date(base + sec * 1000).toISOString();

  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 30,
      cooldownSec: 0,
      onlyFullyIdle: true,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );

  const convId = '11111111-2222-4333-8444-555555555555';
  const transcript = path.join(tmpDir, 'conv.jsonl');
  const delivered = [];
  const deliver = async (item) => delivered.push(item);

  // C2 (3d): Turn 1 ran 5s -> muted by minDurationSec=30, but fullyIdle=true MUST still record lastIdleByConv
  const turn1Rows = [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(0), content: 'quick check' },
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(5), content: 'quick done' },
  ];
  fs.writeFileSync(transcript, turn1Rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await startNotification(
    { conversationId: convId, transcriptPath: transcript, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    base + 6000,
    { env: {}, deliver }
  );
  assert.equal(delivered.length, 0, 'Short 6s turn is muted by minDurationSec');
  const stateAfterTurn1 = notifyCore.readNotifyState(tmpDir);
  assert.equal(stateAfterTurn1.lastSentByConv[convId], undefined, 'Muted turn does not touch lastSentByConv');
  assert.deepEqual(stateAfterTurn1.lastIdleByConv[convId], { idleAt: base + 6000, lastStepIndex: 1 });

  // 5 hours later: secondary SYSTEM_MESSAGE wake runs 45s -> MUST compute 46s, NOT 5h0m
  const wakeRows = [
    ...turn1Rows,
    { step_index: 2, type: 'SYSTEM_MESSAGE', created_at: stamp(18000), content: 'background timer wake' },
    { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(18045), content: 'wake summary' },
  ];
  fs.writeFileSync(transcript, wakeRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await startNotification(
    { conversationId: convId, transcriptPath: transcript, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    base + 18046 * 1000,
    { env: {}, deliver }
  );
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].msg.durationSec, 46);
  assert.equal(delivered[0].msg.title, '✅ [app] 任务完成 (46s)');
  assert.ok(delivered[0].msg.body.includes('wake summary'));
  assert.ok(!delivered[0].msg.body.includes('quick check'));

  // C9 & C10: Wake after idle with only a lone PLANNER_RESPONSE -> null duration (not 0s muted), and stale log -> no old reply
  const staleRes = notifyCore.readTranscriptTailSummary(transcript, {
    conversationId: convId,
    nowMs: base + 25000 * 1000,
    lastIdleAt: notifyCore.getConvIdleBoundary(notifyCore.readNotifyState(tmpDir), convId),
  });
  assert.equal(staleRes.durationSec, null);
  assert.equal(staleRes.summary, '');
  assert.equal(staleRes.lastUserInputFromTranscript, '');

  const loneReplyLog = path.join(tmpDir, 'lone-reply.jsonl');
  fs.writeFileSync(
    loneReplyLog,
    [
      ...wakeRows,
      { step_index: 4, type: 'PLANNER_RESPONSE', created_at: stamp(25000), content: 'late lone reply' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const loneRes = notifyCore.readTranscriptTailSummary(loneReplyLog, {
    conversationId: convId,
    nowMs: base + 25001 * 1000,
    lastIdleAt: notifyCore.getConvIdleBoundary(notifyCore.readNotifyState(tmpDir), convId),
  });
  assert.equal(loneRes.durationSec, null);
  assert.equal(loneRes.summary, 'late lone reply');
  assert.equal(
    notifyCore.shouldSendNotification(
      { conversationId: convId, terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
      notifyCore.readNotifyConfig(tmpDir),
      {},
      base + 25001 * 1000,
      loneRes.durationSec,
      loneRes
    ).send,
    true
  );

  // Same-second follow-up USER_INPUT with step_index > priorIdle.lastStepIndex is recognized cleanly
  const sameSecLog = path.join(tmpDir, 'same-sec.jsonl');
  fs.writeFileSync(
    sameSecLog,
    [
      ...wakeRows,
      { step_index: 4, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(18046), content: 'instant follow-up' },
      { step_index: 5, type: 'PLANNER_RESPONSE', created_at: stamp(18106), content: 'follow-up done' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const sameSecRes = notifyCore.readTranscriptTailSummary(sameSecLog, {
    conversationId: convId,
    nowMs: base + 18106 * 1000,
    lastIdleAt: { idleAt: base + 18046 * 1000 + 600, lastStepIndex: 3 },
  });
  assert.equal(sameSecRes.durationSec, 60);
  assert.equal(sameSecRes.lastUserInputFromTranscript, 'instant follow-up');

  // C12: Same-second USER_INPUT without step_index is treated conservatively (null, never older turn)
  const ambigLog = path.join(tmpDir, 'ambig.jsonl');
  fs.writeFileSync(
    ambigLog,
    [
      { type: 'USER_INPUT', created_at: stamp(0), content: 'old' },
      { type: 'USER_INPUT', created_at: stamp(18046), content: 'same-second' },
      { type: 'PLANNER_RESPONSE', created_at: stamp(18106), content: 'reply' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const ambigRes = notifyCore.readTranscriptTailSummary(ambigLog, {
    nowMs: base + 18106 * 1000,
    lastIdleAt: { idleAt: base + 18046 * 1000 + 400, lastStepIndex: null },
  });
  assert.equal(ambigRes.durationSec, null);

  // C4: onlyFullyIdle=false mid-run notification (fullyIdle=false) must NOT set lastIdleByConv or cut continuous run
  notifyCore.writeNotifyConfig(tmpDir, { onlyFullyIdle: false, minDurationSec: 30 });
  const contId = '22222222-3333-4444-8555-666666666666';
  const contLog = path.join(tmpDir, 'continuous.jsonl');
  const contPart1 = [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(0), content: 'long background task' },
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(300), content: 'subagent still running' },
  ];
  fs.writeFileSync(contLog, contPart1.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await startNotification(
    { conversationId: contId, transcriptPath: contLog, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: false },
    tmpDir,
    base + 300 * 1000,
    { env: {}, deliver }
  );
  assert.equal(delivered.length, 2);
  assert.equal(delivered[1].msg.durationSec, 300);
  assert.equal(notifyCore.readNotifyState(tmpDir).lastIdleByConv[contId], undefined, 'Non-idle stop must not record idle boundary');

  const contPart2 = [
    ...contPart1,
    { step_index: 2, type: 'SYSTEM_MESSAGE', created_at: stamp(1800), content: 'subagent done' },
    { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(1860), content: 'all done' },
  ];
  fs.writeFileSync(contLog, contPart2.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await startNotification(
    { conversationId: contId, transcriptPath: contLog, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    base + 1860 * 1000,
    { env: {}, deliver }
  );
  assert.equal(delivered.length, 3);
  assert.equal(delivered[2].msg.durationSec, 1860, 'Continuous task preserves full 31m duration');
  assert.equal(delivered[2].msg.title, '✅ [app] 任务完成 (31m0s)');
});

test('opportunistic Host RPC lastUserInputTime fallback aligns decision & title, rejects stale/future values, and state updates stay monotonic', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notify-host-time-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const base = Date.UTC(2026, 10, 1, 10, 0, 0);
  const stamp = (sec) => new Date(base + sec * 1000).toISOString();

  // D1-D4: resolveStopTiming pure checks (ISO, unix seconds, protobuf, stale <= priorIdle, future)
  const unknownSummary = { durationSec: null, durationSource: 'unknown', allowHostFallback: true };
  assert.equal(
    notifyCore.resolveStopTiming(unknownSummary, { nowMs: base + 120_000, hostUserMs: stamp(20) }).durationSec,
    100
  );
  assert.equal(
    notifyCore.resolveStopTiming(unknownSummary, { nowMs: base + 120_000, hostUserMs: Math.floor((base + 20_000) / 1000) }).durationSec,
    100
  );
  assert.equal(
    notifyCore.resolveStopTiming(unknownSummary, {
      nowMs: base + 120_000,
      hostUserMs: { seconds: String(Math.floor((base + 20_000) / 1000)), nanos: 0 },
    }).durationSec,
    100
  );
  // Stale host time <= priorIdleAt must be rejected
  assert.equal(
    notifyCore.resolveStopTiming(unknownSummary, {
      nowMs: base + 120_000,
      lastIdleAt: { idleAt: base + 50_000, lastStepIndex: 2 },
      hostUserMs: stamp(20),
    }).durationSec,
    null
  );
  // Future / invalid host time must be rejected
  assert.equal(
    notifyCore.resolveStopTiming(unknownSummary, { nowMs: base + 120_000, hostUserMs: stamp(200) }).durationSec,
    null
  );
  assert.equal(
    notifyCore.resolveStopTiming({ ...unknownSummary, allowHostFallback: false }, { nowMs: base + 120_000, hostUserMs: stamp(20) }).durationSec,
    null
  );

  // D5 & D9: startNotification uses resolved host duration consistently when transcript scan budget is exhausted
  // (missing-timestamp USER_INPUT stays allowHostFallback=false per P2-3 so stale host cache cannot revive old turns)
  notifyCore.writeNotifyConfig(
    tmpDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 60,
      cooldownSec: 0,
      onlyFullyIdle: true,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:42000', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const convShort = '33333333-4444-4555-8666-777777777777';
  const convLong = '44444444-5555-4666-8777-888888888888';
  // Missing-timestamp USER_INPUT must NOT allow host fallback (P2-3)
  const missingTsTranscript = path.join(tmpDir, 'missing-ts-host.jsonl');
  fs.writeFileSync(
    missingTsTranscript,
    [
      { step_index: 0, type: 'USER_INPUT', created_at: stamp(1), content: 'old' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(5), content: 'past' },
      { step_index: 2, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'new without timestamp' },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: stamp(119), content: 'done' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const missingInfo = notifyCore.readTranscriptTailSummary(missingTsTranscript, { nowMs: base + 120_000 });
  assert.equal(missingInfo.allowHostFallback, false);
  assert.equal(
    notifyCore.resolveStopTiming(missingInfo, { nowMs: base + 120_000, hostUserMs: stamp(1) }).durationSec,
    null
  );

  // Oversized transcript exceeding 4 MiB default scan budget triggers opportunistic host lastUserInputTime fallback
  const hugeTranscript = path.join(tmpDir, 'huge-host-fallback.jsonl');
  const hugeFiller = 'z'.repeat(4 * 1024 * 1024 + 4096);
  fs.writeFileSync(
    hugeTranscript,
    [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: stamp(1), content: 'very old' }),
      JSON.stringify({ step_index: 1, type: 'TOOL_RESULT', created_at: stamp(110), content: hugeFiller }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', created_at: stamp(119), content: 'done' }),
    ].join('\n') + '\n',
    'utf8'
  );

  const delivered = [];
  const deliver = async (item) => delivered.push(item);
  // Host reports short 20s turn -> filtered out by minDurationSec=60
  await startNotification(
    { conversationId: convShort, transcriptPath: hugeTranscript, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    base + 120_000,
    {
      env,
      deliver,
      callConv: async () => ({ ok: true, data: { conversation: { id: convShort, metadata: {} } } }),
      callLs: async () => ({
        ok: true,
        data: { trajectorySummaries: { [convShort]: { status: 'CASCADE_RUN_STATUS_IDLE', lastUserInputTime: stamp(100) } } },
      }),
    }
  );
  assert.equal(delivered.length, 0, 'Host-recovered 20s turn must be filtered by minDurationSec=60');

  // Host reports 90s turn -> passes filter AND renders (1m30s) in title + 90 in msg.durationSec
  await startNotification(
    { conversationId: convLong, transcriptPath: hugeTranscript, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    tmpDir,
    base + 120_000,
    {
      env,
      deliver,
      callConv: async () => ({ ok: true, data: { conversation: { id: convLong, metadata: {} } } }),
      callLs: async () => ({
        ok: true,
        data: { trajectorySummaries: { [convLong]: { status: 'CASCADE_RUN_STATUS_IDLE', lastUserInputTime: stamp(30) } } },
      }),
    }
  );
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].decision.durationSec, 90);
  assert.equal(delivered[0].msg.durationSec, 90);
  assert.equal(delivered[0].msg.title, '✅ [app] 任务完成 (1m30s)');

  // E: State preserves both maps across updates, upgrades legacy state files, and never regresses timestamps on out-of-order writes
  const stateDir = path.join(tmpDir, 'state-checks');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    notifyCore.getNotifyStatePath(stateDir),
    JSON.stringify({ lastSentAt: 1000, lastSentByConv: { 'legacy-conv': 1000 } }),
    'utf8'
  );
  const legacyRead = notifyCore.readNotifyState(stateDir);
  assert.equal(legacyRead.lastSentByConv['legacy-conv'], 1000);
  assert.deepEqual(legacyRead.lastIdleByConv, {});

  notifyCore.recordNotifyIdle(stateDir, 'conv-x', 5000, 8);
  notifyCore.recordNotifySent(stateDir, 'conv-x', 5000);
  // Out-of-order older writes must not overwrite newer timestamps
  notifyCore.recordNotifyIdle(stateDir, 'conv-x', 3000, 2);
  notifyCore.recordNotifySent(stateDir, 'conv-x', 3000);
  const finalState = notifyCore.readNotifyState(stateDir);
  assert.equal(finalState.lastSentByConv['legacy-conv'], 1000);
  assert.equal(finalState.lastSentByConv['conv-x'], 5000);
  assert.deepEqual(finalState.lastIdleByConv['conv-x'], { idleAt: 5000, lastStepIndex: 8 });
});

test('P1/P2 hardening: duplicate Stop suppression, step/time consistency, rotated logs, unknown-owner rows, lock failure refusal, and multi-process atomic claim', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'notify-hardening-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const base = Date.UTC(2026, 10, 1, 9, 0, 0);
  const stamp = (sec) => new Date(base + sec * 1000).toISOString();

  // P1-1: Duplicate Stop on an already-muted 5s turn with identical transcript must NOT bypass minDurationSec or advance idleAt
  const dupDir = path.join(tmpDir, 'dup-stop');
  fs.mkdirSync(dupDir, { recursive: true });
  notifyCore.writeNotifyConfig(
    dupDir,
    {
      enabled: true,
      channel: 'webhook',
      minDurationSec: 30,
      cooldownSec: 20,
      onlyFullyIdle: true,
      suppressChildNotifications: true,
      channels: { webhook: { webhookUrl: 'http://127.0.0.1/hook' } },
    },
    false
  );
  const dupConv = '55555555-6666-4777-8888-999999999999';
  const dupLog = path.join(dupDir, 'short.jsonl');
  fs.writeFileSync(
    dupLog,
    [
      { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: stamp(0), content: 'short' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(4), content: 'done' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const dupDelivered = [];
  await startNotification(
    { conversationId: dupConv, transcriptPath: dupLog, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    dupDir,
    base + 5000,
    { env: {}, deliver: async (item) => dupDelivered.push(item) }
  );
  await startNotification(
    { conversationId: dupConv, transcriptPath: dupLog, workspacePaths: ['/tmp/app'], terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
    dupDir,
    base + 6000,
    { env: {}, deliver: async (item) => dupDelivered.push(item) }
  );
  assert.equal(dupDelivered.length, 0, 'Duplicate Stop with zero new activity must remain suppressed');
  assert.equal(notifyCore.readNotifyState(dupDir).lastIdleByConv[dupConv].idleAt, base + 5000, 'Duplicate Stop must not advance idleAt');

  // P2-2: Delayed log flush (step_index > priorIdleStepIndex, but timestamp < priorIdleSecMs) must NOT resurrect old turn
  const lagLog = path.join(tmpDir, 'lag.jsonl');
  fs.writeFileSync(
    lagLog,
    [
      { step_index: 3, type: 'USER_INPUT', created_at: stamp(1), content: 'delayed old input' },
      { step_index: 4, type: 'PLANNER_RESPONSE', created_at: stamp(2), content: 'delayed old reply' },
      { step_index: 5, type: 'SYSTEM_MESSAGE', created_at: stamp(95), content: 'new wake' },
      { step_index: 6, type: 'PLANNER_RESPONSE', created_at: stamp(99), content: 'new done' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const lagRes = notifyCore.readTranscriptTailSummary(lagLog, {
    nowMs: base + 100_000,
    lastIdleAt: { idleAt: base + 5000, lastStepIndex: 2 },
  });
  assert.equal(lagRes.durationSec, 5);
  assert.equal(lagRes.durationSource, 'wake');
  assert.equal(lagRes.lastUserInputFromTranscript, '');

  // P2-2 & P2-7: Rotated log containing only new wake segment (with reset step_index <= priorIdleStepIndex but newer ts)
  const rotatedLog = path.join(tmpDir, 'rotated.jsonl');
  fs.writeFileSync(
    rotatedLog,
    [
      { step_index: 0, type: 'SYSTEM_MESSAGE', created_at: stamp(95), content: 'rotated wake' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: stamp(99), content: 'rotated done' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const rotatedRes = notifyCore.readTranscriptTailSummary(rotatedLog, {
    nowMs: base + 100_000,
    lastIdleAt: { idleAt: base + 5000, lastStepIndex: 11 },
  });
  assert.equal(rotatedRes.durationSec, 5);
  assert.equal(rotatedRes.durationSource, 'wake');

  // P2-8: Rows lacking both timestamp and step_index behind priorIdle must NOT leak old reply/prompt
  const unknownOldLog = path.join(tmpDir, 'unknown-old.jsonl');
  fs.writeFileSync(
    unknownOldLog,
    [
      { type: 'USER_INPUT', content: 'unlabeled old input' },
      { type: 'PLANNER_RESPONSE', content: 'unlabeled old reply' },
      { type: 'SYSTEM_MESSAGE', created_at: stamp(95), content: 'new wake' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8'
  );
  const unknownOldRes = notifyCore.readTranscriptTailSummary(unknownOldLog, {
    nowMs: base + 100_000,
    lastIdleAt: { idleAt: base + 5000, lastStepIndex: null },
  });
  assert.equal(unknownOldRes.summary, '');
  assert.equal(unknownOldRes.lastUserInputFromTranscript, '');
  assert.equal(unknownOldRes.durationSec, 5);

  // P1-2: Lock held by active process prevents unlocked overwrite and returns lock_unavailable
  const lockDir = path.join(tmpDir, 'lock-held');
  fs.mkdirSync(lockDir, { recursive: true });
  notifyCore.recordNotifyIdle(lockDir, 'conv-keep', 1000, 1);
  const lockPath = path.join(lockDir, '.notify-state.lock');
  fs.writeFileSync(lockPath, `${process.pid}:external-holder\n`, 'utf8');
  const blockedRes = notifyCore.recordNotifySent(lockDir, 'conv-blocked', 9999);
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.reason, 'lock_unavailable');
  assert.equal(notifyCore.readNotifyState(lockDir).lastSentByConv['conv-blocked'], undefined, 'Must not overwrite without lock');
  assert.equal(notifyCore.readNotifyState(lockDir).lastIdleByConv['conv-keep'].idleAt, 1000);
  fs.unlinkSync(lockPath);

  // P1-3: Real concurrent multi-process tryClaimNotification allows only ONE winner within cooldown
  const raceDir = path.join(tmpDir, 'race-claim');
  fs.mkdirSync(raceDir, { recursive: true });
  const workerScript = path.join(tmpDir, 'claim-worker.cjs');
  const notifyCorePath = path.join(ROOT_DIR, 'src', 'notify-core.js');
  fs.writeFileSync(
    workerScript,
    `
    const notifyCore = require(${JSON.stringify(notifyCorePath)});
    const [dir, cid, nowStr] = process.argv.slice(2);
    const res = notifyCore.tryClaimNotification(dir, {
      conversationId: cid,
      nowMs: Number(nowStr),
      cooldownSec: 60,
      isError: false,
    });
    process.stdout.write(JSON.stringify(res));
    `,
    'utf8'
  );
  const { spawn } = await import('node:child_process');
  const runClaimChild = (ts) =>
    new Promise((resolveChild, rejectChild) => {
      const child = spawn(process.execPath, [workerScript, raceDir, 'race-conv', String(ts)], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', rejectChild);
      child.on('close', () => {
        try { resolveChild(JSON.parse(out)); } catch (e) { rejectChild(e); }
      });
    });
  const [r1, r2, r3] = await Promise.all([
    runClaimChild(base + 10_000),
    runClaimChild(base + 10_005),
    runClaimChild(base + 10_010),
  ]);
  const winners = [r1, r2, r3].filter((r) => r.claimed === true);
  assert.equal(winners.length, 1, `Exactly one concurrent process may claim cooldown slot, got ${JSON.stringify([r1, r2, r3])}`);
});
