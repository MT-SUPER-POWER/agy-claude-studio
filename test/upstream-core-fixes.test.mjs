import { readStudioServerSource } from './helpers/studio-server-source.mjs';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const initialCwd = process.cwd();
const cdp = require('../src/cdp.js');
const usageCore = require('../src/usage-core.js');
const periodicCore = require('../src/periodic-core.js');
const aiCore = require('../src/ai-translate-core.js');

function mkTmp(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

// ── P0-1 · BOM-safe config reads ────────────────────────────────────────────
test('parseJsonText strips a leading UTF-8 BOM', () => {
  assert.deepEqual(cdp.parseJsonText('\uFEFF{"a":1}'), { a: 1 });
  assert.deepEqual(cdp.parseJsonText('{"a":2}'), { a: 2 });
  assert.throws(() => cdp.parseJsonText('\uFEFF{oops'));
});

test('readConfig keeps user settings when config.json starts with a BOM', () => {
  const dir = mkTmp('agy-bom-');
  try {
    const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ language: 'ja' }), 'utf8');
    const cfg = cdp.readConfig(file);
    assert.equal(cfg.language, 'ja');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('updateConfigSetting preserves BOM-prefixed settings and backs up unparseable files', () => {
  const dir = mkTmp('agy-bak-');
  try {
    const bomFile = path.join(dir, 'bom.json');
    fs.writeFileSync(bomFile, '\uFEFF' + JSON.stringify({ language: 'en' }), 'utf8');
    assert.equal(cdp.updateConfigSetting('language', 'en', bomFile), true);
    assert.equal(fs.existsSync(bomFile + '.corrupt.bak'), false, 'valid BOM file must not be flagged corrupt');

    const badFile = path.join(dir, 'bad.json');
    const badRaw = '{"language": "ja",,,';
    fs.writeFileSync(badFile, badRaw, 'utf8');
    assert.equal(cdp.updateConfigSetting('language', 'en', badFile), true);
    assert.equal(fs.readFileSync(badFile + '.corrupt.bak', 'utf8'), badRaw);
    assert.equal(cdp.readConfig(badFile).language, 'en');

    const emptyFile = path.join(dir, 'empty.json');
    fs.writeFileSync(emptyFile, '', 'utf8');
    assert.equal(cdp.updateConfigSetting('language', 'en', emptyFile), true);
    assert.equal(fs.existsSync(emptyFile + '.corrupt.bak'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── P0-2 · Token HUD after /compact ─────────────────────────────────────────
function usageMeta(checkpointIndex, breakdown, used) {
  return {
    usage: { inputTokens: '1000', cacheReadTokens: '4000', outputTokens: '300' },
    chatStartMetadata: {
      checkpointIndex,
      contextWindowMetadata: {
        maxContextTokens: 256000,
        estimatedTokensUsed: used,
        ...(breakdown ? { tokenBreakdown: breakdown } : {}),
      },
    },
  };
}

test('isChatContextMessageKind recognises chat kinds case-insensitively', () => {
  for (const k of ['USER_INPUT', 'PLANNER_RESPONSE', 'CHECKPOINT', 'SYSTEM_MESSAGE', 'checkpoint', 'System_Message']) {
    assert.equal(usageCore.isChatContextMessageKind(k), true, k);
  }
  for (const k of ['GENERIC', 'VIEW_FILE', '', null, undefined]) {
    assert.equal(usageCore.isChatContextMessageKind(k), false, String(k));
  }
});

test('CHECKPOINT and SYSTEM_MESSAGE breakdown children never count as tool tokens', () => {
  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'hi' } } },
      { status: 3, step: { case: 'checkpoint', value: {} } },
      { status: 3, step: { case: 'systemMessage', value: {} } },
      { status: 3, step: { case: 'viewFile', value: {} } },
    ],
    generatorMetadata: [
      {
        stepIndices: [0, 1, 2, 3],
        metadata: {
          value: usageMeta(1, {
            groups: [
              { type: 1, name: 'System', numTokens: 3000 },
              { type: 2, name: 'Tools', numTokens: 2000 },
              {
                type: 7,
                name: 'Chat',
                numTokens: 9000,
                children: [
                  { name: '0: USER_INPUT', numTokens: 1000 },
                  { name: '1: CHECKPOINT', numTokens: 4000 },
                  { name: '2: SYSTEM_MESSAGE', numTokens: 500 },
                  { name: '3: GENERIC', numTokens: 3500 },
                ],
              },
            ],
          }, 14000),
        },
      },
    ],
  };
  const info = usageCore.analyzeActiveConversation(traj);
  assert.equal(info.toolIoTokens, 3500);
  assert.equal(info.ctxMarkerTokens, 4500);
  assert.equal(info.userMsgTokens, 1000);
  assert.deepEqual(info.toolBreakdown.map((t) => t.name), ['read_file']);
  assert.equal(info.toolBreakdown.some((t) => /checkpoint|system_message/i.test(t.name)), false);
  assert.equal(info.chatMsgTokens, 9000 - 3500);
});

test('pre-compact tokenBreakdown does not leak into the post-compact window', () => {
  const stale = {
    groups: [
      { type: 1, name: 'System', numTokens: 3000 },
      { type: 2, name: 'Tools', numTokens: 2000 },
      { type: 7, name: 'Chat', numTokens: 50000, children: [{ name: '1: GENERIC', numTokens: 50000 }] },
    ],
  };
  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'before' } } },
      { status: 3, step: { case: 'viewFile', value: {} } },
      { status: 3, step: { case: 'checkpoint', value: {} } },
      { status: 3, step: { case: 'userInput', value: { query: 'after' } } },
      { status: 3, step: { case: 'plannerResponse', value: { response: 'ok' } } },
    ],
    generatorMetadata: [
      { stepIndices: [0, 1], metadata: { value: usageMeta(-1, stale, 55000) } },
      { stepIndices: [3, 4], metadata: { value: usageMeta(2, null, 6000) } },
    ],
  };
  const info = usageCore.analyzeActiveConversation(traj);
  assert.equal(info.checkpointIdx, 2);
  assert.equal(info.toolIoTokens, 0, 'stale 50K tool tokens must not leak');
  assert.equal(info.toolBreakdown.some((t) => t.tokens >= 50000), false);
  assert.ok(info.msgTokens < 50000);
});

test('post-compact fallback tool scan ignores steps at or before the checkpoint', () => {
  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'before' } } },
      { status: 3, step: { case: 'runCommand', value: {} } },
      { status: 3, step: { case: 'checkpoint', value: {} } },
      { status: 3, step: { case: 'userInput', value: { query: 'after' } } },
      { status: 3, step: { case: 'viewFile', value: {} } },
    ],
    generatorMetadata: [
      { stepIndices: [3, 4], metadata: { value: usageMeta(2, null, 6000) } },
    ],
  };
  const info = usageCore.analyzeActiveConversation(traj);
  const names = info.toolBreakdown.map((t) => t.name);
  assert.ok(names.includes('read_file'));
  assert.equal(names.includes('run_command'), false, 'pre-checkpoint tool must be excluded');
});

// ── P1-2 · Sidecar native <select> colour scheme ────────────────────────────
test('sidecar declares explicit color-scheme per theme and opaque option rules', () => {
  const html = readStudioHtml();
  assert.match(html, /:root\s*\{\s*color-scheme:\s*dark;/);
  assert.match(html, /:root:not\(\[data-theme="dark"\]\)\s*\{\s*color-scheme:\s*light;/);
  assert.match(html, /:root\[data-theme="light"\]\s*\{\s*color-scheme:\s*light;/);
  assert.match(html, /:root\[data-theme="dark"\]\s*\{\s*color-scheme:\s*dark;/);
  assert.doesNotMatch(html, /color-scheme:\s*light dark/);
  assert.match(html, /select option,\s*select optgroup\s*\{[^}]*background-color:\s*var\(--select-bg\);[^}]*color:\s*var\(--fg\);/);
});

// ── P1-5a · Periodic table effort parsing / planner host hint ───────────────
test('parseOptionEffort understands "Extra High" in both spellings', () => {
  for (const label of ['Gemini 4 Neon Extra High', 'Gemini 4 Neon (Extra High)', 'Gemini 4 Neon extra  high']) {
    const p = periodicCore.parseOptionEffort(label);
    assert.equal(p.base, 'Gemini 4 Neon', label);
    assert.equal(p.effortId, 'xhigh', label);
  }
  assert.equal(periodicCore.parseOptionEffort('Gemini 4 Neon (Extra)').effortId, 'xhigh');
  assert.equal(periodicCore.parseOptionEffort('Gemini 4 Neon XHigh').effortId, 'xhigh');
  const high = periodicCore.parseOptionEffort('Gemini 4 Neon High');
  assert.equal(high.effortId, 'high');
  assert.equal(high.base, 'Gemini 4 Neon');
});

test('resolveOrchestratorPlanner honours host preference hint only when nothing is picked', () => {
  const a = { label: 'Gemini 4 Neon (High)', value: 11, modelId: 'neon-high' };
  const b = { label: 'Gemini 4 Argon (Medium)', value: 22, modelId: 'argon-medium' };
  const planners = [a, b];
  // 3-arg callers stay backward compatible
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, 0, a), a);
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, { model: 22 }, a), b);
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, undefined, undefined), a);
  // host hint by value / label / modelId
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, 0, a, 22), b);
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, 0, a, 'gemini 4 argon (medium)'), b);
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, { model: 0 }, a, 'argon-medium'), b);
  // explicit pick wins over hint; unmatched hint falls back to default
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, 11, a, 22), a);
  assert.equal(periodicCore.resolveOrchestratorPlanner(planners, 0, b, 'nonexistent'), b);
});

// ── P1-8 · Browser.close graceful relaunch ──────────────────────────────────
test('relaunchAntigravityWithCdp tries Browser.close first and skips the OS kill when it exits', async () => {
  let running = true;
  let killed = 0;
  let closedPort = null;
  const res = await cdp.relaunchAntigravityWithCdp({
    waitMs: 1000,
    detectProcess: () => ({ running, pids: running ? [777] : [] }),
    resolveRunningPath: () => '/fake/Antigravity',
    readPort: () => 9333,
    closeBrowser: async (port) => {
      closedPort = port;
      running = false;
      return true;
    },
    terminate: () => { killed++; },
    removePortFile: () => {},
    launch: () => true,
  });
  assert.deepEqual(res, { relaunched: true, reason: 'ok' });
  assert.equal(closedPort, 9333);
  assert.equal(killed, 0);
});

test('relaunchAntigravityWithCdp falls back to the OS terminate when Browser.close does not exit', async () => {
  let running = true;
  let killed = 0;
  const res = await cdp.relaunchAntigravityWithCdp({
    waitMs: 1000,
    detectProcess: () => ({ running, pids: running ? [778] : [] }),
    resolveRunningPath: () => '/fake/Antigravity',
    readPort: () => 9333,
    closeBrowser: async () => { throw new Error('refused'); },
    terminate: () => { killed++; running = false; },
    removePortFile: () => {},
    launch: () => true,
  });
  assert.equal(res.relaunched, true);
  assert.equal(killed, 1);
});

test('closeBrowserViaCdp sends Browser.close over a loopback websocket only', async () => {
  const sent = [];
  const connect = async (url) => {
    sent.push({ url });
    return { send: async (m) => { sent.push({ m }); }, close() { sent.push({ closed: true }); } };
  };
  const fetchOk = async () => ({ json: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9333/devtools/browser/abc' }) });
  assert.equal(await cdp.closeBrowserViaCdp(9333, { fetchFn: fetchOk, connect }), true);
  assert.equal(sent[0].url, 'ws://127.0.0.1:9333/devtools/browser/abc');
  assert.equal(sent[1].m, 'Browser.close');

  sent.length = 0;
  const fetchRemote = async () => ({ json: async () => ({ webSocketDebuggerUrl: 'ws://evil.example.com/devtools/browser/abc' }) });
  assert.equal(await cdp.closeBrowserViaCdp(9333, { fetchFn: fetchRemote, connect }), false);
  assert.equal(sent.length, 0);

  const fetchFail = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal(await cdp.closeBrowserViaCdp(9333, { fetchFn: fetchFail, connect }), false);
  assert.equal(await cdp.closeBrowserViaCdp(0, { fetchFn: fetchOk, connect }), false);
});

// ── P2-2 · Installer AV hygiene + High-DPI (static source guards) ───────────
test('installer self-delete avoids PowerShell -EncodedCommand and form scales by DPI', () => {
  const src = fs.readFileSync(path.join(root, 'installer', 'windows', 'setup', 'Program.cs'), 'utf8');
  assert.equal(/EncodedCommand/.test(src), false);
  assert.match(src, /new ProcessStartInfo\("cmd\.exe"/);
  assert.match(src, /SuspendLayout\(\);\s*AutoScaleDimensions = new SizeF\(96F, 96F\);\s*AutoScaleMode = AutoScaleMode\.Dpi;/);
  assert.match(src, /Controls\.Add\(_closeBtn\);\s*ResumeLayout\(false\);\s*PerformLayout\(\);/);
  assert.equal(/AutoScaleMode\.Font/.test(src), false);
  // C# 5 guard for the newly added code
  assert.equal(/\$"/.test(src), false);
  assert.equal(/\?\.\w/.test(src.replace(/"(?:[^"\\]|\\.)*"/g, '""')), false);
});

// ── P2-1 · GTX chunking never splits surrogate pairs ────────────────────────
test('splitTextForGoogleGtx keeps UTF-16 surrogate pairs intact', () => {
  const emoji = '\u{1F600}';
  const text = 'a' + emoji.repeat(10);
  const chunks = aiCore.splitTextForGoogleGtx(text + '\n\n' + 'b'.repeat(10), 4);
  const joined = chunks.join('');
  for (const c of chunks) {
    assert.ok(c.length <= 4, `chunk too long: ${c.length}`);
    assert.doesNotMatch(c, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'dangling high surrogate');
    assert.doesNotMatch(c, /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, 'dangling low surrogate');
  }
  assert.equal(joined.replace(/\n/g, ''), text + 'b'.repeat(10));

  const plain = aiCore.splitTextForGoogleGtx('x'.repeat(10), 4);
  assert.deepEqual(plain, ['xxxx', 'xxxx', 'xx']);
});

// ── P2-7 · loopback NO_PROXY + cwd lock safety ──────────────────────────────
test('ensureLoopbackNoProxy appends missing loopback hosts without clobbering', () => {
  const env = { NO_PROXY: 'corp.local,127.0.0.1' };
  cdp.ensureLoopbackNoProxy(env);
  assert.equal(env.NO_PROXY, 'corp.local,127.0.0.1,localhost,::1,[::1]');
  assert.equal(env.no_proxy, env.NO_PROXY);
  const before = env.NO_PROXY;
  cdp.ensureLoopbackNoProxy(env);
  assert.equal(env.NO_PROXY, before);
});

test('prepareBackgroundProcess moves cwd into the state dir (injected) and is not run on import', () => {
  const dir = mkTmp('agy-cwd-');
  try {
    const target = path.join(dir, 'state');
    let chdirTo = null;
    const env = {};
    const out = cdp.prepareBackgroundProcess({ stateDir: target, env, chdir: (d) => { chdirTo = d; } });
    assert.equal(out.changedDir, true);
    assert.equal(chdirTo, target);
    assert.ok(fs.existsSync(target));
    assert.match(env.NO_PROXY, /127\.0\.0\.1/);

    const failing = cdp.prepareBackgroundProcess({ stateDir: target, env: {}, chdir: () => { throw new Error('EPERM'); } });
    assert.equal(failing.changedDir, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // Importing the modules must not have altered the test process cwd.
  assert.equal(process.cwd(), initialCwd);
});

test('MCP host calls prepareBackgroundProcess only in its entrypoint block', () => {
  const host = fs.readFileSync(path.join(root, 'plugin', 'mcp-host.js'), 'utf8');
  assert.match(host, /if \(require\.main === module\) \{\s*require\('\.\.\/src\/cdp'\)\.prepareBackgroundProcess\(\{ createDir: false \}\);/);
});

test('sidecar and MCP host JSON file reads are BOM-safe', () => {
  const sidecar = readStudioServerSource();
  assert.equal(/JSON\.parse\(readFileSync\(/.test(sidecar), false);
  const host = fs.readFileSync(path.join(root, 'plugin', 'mcp-host.js'), 'utf8');
  assert.equal(/JSON\.parse\(fs\.readFileSync\(/.test(host), false);
});

// ── Dual-Review Regressions (Astra P1-1/P1-2/P1-3/P2-1 & Neon P1-6/P2-3/P2-4) ─
test('C# CdpClient excludes wcvBrowser/agy-browser and sends CDP Browser.close before CloseMainWindow', () => {
  const cs = fs.readFileSync(path.join(root, 'installer', 'windows', 'common', 'CdpClient.cs'), 'utf8');
  assert.match(cs, /raw\.IndexOf\("wcvBrowser",\s*StringComparison\.OrdinalIgnoreCase\)\s*>=\s*0/);
  assert.match(cs, /raw\.StartsWith\("agy-browser:",\s*StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(cs, /raw\.StartsWith\("blob:",\s*StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(cs, /raw\.StartsWith\("view-source:",\s*StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(cs, /public static bool TryCloseBrowserViaCdp\(/);
  assert.match(cs, /SendAsync\("Browser\.close"/);
  const relaunchIdx = cs.indexOf('public static bool RelaunchAntigravityWithCdp(');
  const tryCloseIdx = cs.indexOf('TryCloseBrowserViaCdp(', relaunchIdx);
  const closeMainIdx = cs.indexOf('CloseMainWindow()', relaunchIdx);
  assert.ok(relaunchIdx > 0 && tryCloseIdx > relaunchIdx && closeMainIdx > tryCloseIdx);
  // Strict C# 5 checks
  assert.equal(/\$"/.test(cs), false);
  assert.equal(/\?\.\w/.test(cs.replace(/"(?:[^"\\]|\\.)*"/g, '""')), false);
});

test('Program.cs self-delete uses /d /v:off, disabledelayedexpansion, rejects CR/LF, and handles % paths', () => {
  const cs = fs.readFileSync(path.join(root, 'installer', 'windows', 'setup', 'Program.cs'), 'utf8');
  assert.match(cs, /setlocal disabledelayedexpansion/);
  assert.match(cs, /"\/d \/v:off \/s \/c /);
  assert.match(cs, /Replace\("%",\s*"%%"\)/);
  assert.match(cs, /'\\r',\s*'\\n'/);
});

test('prepareBackgroundProcess falls back to tmpdir when createDir is false and stateDir is missing', () => {
  const dir = mkTmp('agy-cwd-fallback-');
  try {
    const missing = path.join(dir, 'does-not-exist');
    let chdirTo = null;
    const out = cdp.prepareBackgroundProcess({
      stateDir: missing,
      createDir: false,
      fallbackDir: dir,
      env: {},
      chdir: (d) => { chdirTo = d; },
    });
    assert.equal(out.changedDir, true);
    assert.equal(chdirTo, dir);
    assert.equal(fs.existsSync(missing), false, 'must not create stateDir when createDir is false');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('REMOVE_EXPRESSION cleans up data-ag-cs-has-glyph and usage-core ignores proto3 checkpointIndex 0 on non-checkpoint step 0', () => {
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-cs-has-glyph'));

  const traj = {
    steps: [
      { step: { case: 'userInput', value: { userResponse: 'hello world' } } },
      { step: { case: 'plannerResponse', value: { response: 'hi', toolCalls: [{ name: 'read_file' }] } } },
      { step: { case: 'codeAction', value: {} }, metadata: { toolCall: { name: 'read_file' } } },
    ],
    generatorMetadata: [
      {
        chatModel: {
          model: 'MODEL_CLAUDE',
          usage: { inputTokens: 1000, outputTokens: 200 },
          chatStartMetadata: { checkpointIndex: 0, contextWindowMetadata: { estimatedTokensUsed: 5000, maxContextTokens: 200000 } },
        },
        stepIndices: [0, 1],
      },
    ],
  };
  const analyzed = usageCore.analyzeActiveConversation(traj, 'cid-proto3-cp0');
  assert.ok(analyzed.toolBreakdown.some((t) => t.name === 'read_file'), 'proto3 checkpointIndex:0 must not filter out real steps');
});
