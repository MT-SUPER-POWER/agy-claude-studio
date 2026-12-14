import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'src', 'cdp.js'));
const lifecycle = require(path.join(ROOT_DIR, 'src', 'lifecycle.js'));

function makeTempDir(t, prefix = 'agy-host-cdp-') {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createMockCdpServer(t, { pageId, title, url, onEvaluate } = {}) {
  const sockets = new Set();
  const encodeWs = (str) => {
    const payload = Buffer.from(str, 'utf8');
    const header = payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : Buffer.from([0x81, 126, (payload.length >> 8) & 0xff, payload.length & 0xff]);
    return Buffer.concat([header, payload]);
  };

  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{
        id: pageId,
        type: 'page',
        title: title || 'Antigravity',
        url: url || `http://127.0.0.1:${port}/`,
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${pageId}`,
      }]));
      return;
    }
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ Browser: 'Chrome/142.0', 'Protocol-Version': '1.3' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const accept = crypto
      .createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const masked = (buf[1] & 0x80) !== 0;
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          for (let i = 0; i < len; i += 1) payload[i] ^= mask[i & 3];
        }
        buf = buf.subarray(offset + maskLen + len);
        if (opcode === 0x8) {
          socket.end();
          return;
        }
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          let result = {};
          if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
            result = { identifier: `script-${pageId}` };
          } else if (msg.method === 'Runtime.evaluate') {
            if (typeof onEvaluate === 'function') {
              onEvaluate(msg.params?.expression || '');
            }
            result = { result: { type: 'object', value: { version: cdp.PLUGIN_VERSION, status: 'ok' } } };
          }
          socket.write(encodeWs(JSON.stringify({ id: msg.id, result })));
        } catch {}
      }
    });
  });

  t.after(async () => {
    for (const sock of sockets) sock.destroy();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  });

  return {
    server,
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async close() {
      for (const sock of sockets) sock.destroy();
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function waitFor(predicate, timeoutMs = 4000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('Timed out waiting for condition');
}

test('resolvePortCandidates filters Desktop vs IDE candidates without overlap', () => {
  const desktop = cdp.resolvePortCandidates({ hostKind: 'desktop' });
  const ide = cdp.resolvePortCandidates({ hostKind: 'ide' });
  const all = cdp.resolvePortCandidates();

  assert.ok(desktop.length >= 1);
  assert.ok(ide.length >= 1);
  assert.equal(desktop.some((p) => /Antigravity IDE/i.test(p)), false);
  assert.equal(ide.every((p) => /Antigravity IDE/i.test(p)), true);
  assert.deepEqual(all, Array.from(new Set([...desktop, ...ide])));
  assert.deepEqual(cdp.resolvePortCandidates({ hostKind: 'invalid-kind' }), all);
});

test('detectCurrentHostContext distinguishes desktop (with/without CDP), ide, cli, and unknown', () => {
  const inspectTree = (nodes) => (pid) => nodes[pid] || { alive: false, ppid: 0, commandLine: '' };

  const desktopNoCdp = lifecycle.detectCurrentHostContext({
    env: { AGY_CLAUDE_STUDIO_PLUGIN_DATA: '/Users/u/.gemini/antigravity/plugin_data/agy-claude-studio' },
    platform: 'darwin',
    ppid: 200,
    inspectWithParent: inspectTree({
      200: { alive: true, ppid: 100, commandLine: '/Applications/Antigravity.app/Contents/Resources/bin/language_server --override_ide_name antigravity' },
      100: { alive: true, ppid: 1, commandLine: '/Applications/Antigravity.app/Contents/MacOS/Antigravity' },
    }),
  });
  assert.equal(desktopNoCdp.kind, 'desktop');
  assert.equal(desktopNoCdp.hostPid, 100);
  assert.equal(desktopNoCdp.hasRemoteDebuggingArg, false);
  assert.equal(desktopNoCdp.appBundlePath, '/Applications/Antigravity.app');

  const desktopWithCdp = lifecycle.detectCurrentHostContext({
    env: {},
    platform: 'darwin',
    ppid: 201,
    inspectWithParent: inspectTree({
      201: { alive: true, ppid: 101, commandLine: '/Applications/Antigravity.app/Contents/Resources/bin/language_server' },
      101: { alive: true, ppid: 1, commandLine: '/Applications/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=0' },
    }),
  });
  assert.equal(desktopWithCdp.kind, 'desktop');
  assert.equal(desktopWithCdp.hasRemoteDebuggingArg, true);

  const ide = lifecycle.detectCurrentHostContext({
    env: { AGY_CLAUDE_STUDIO_PLUGIN_DATA: '/Users/u/.gemini/antigravity-ide/plugin_data/agy-claude-studio' },
    platform: 'darwin',
    ppid: 300,
    inspectWithParent: inspectTree({
      300: { alive: true, ppid: 1, commandLine: '/Applications/Antigravity IDE.app/Contents/MacOS/Electron' },
    }),
  });
  assert.equal(ide.kind, 'ide');
  assert.equal(ide.appBundlePath, '/Applications/Antigravity IDE.app');

  const cli = lifecycle.detectCurrentHostContext({
    env: { AGY_CLAUDE_STUDIO_PLUGIN_DATA: '/Users/u/.gemini/antigravity-cli/plugin_data/agy-claude-studio' },
    platform: 'darwin',
    ppid: 400,
    inspectWithParent: inspectTree({}),
  });
  assert.equal(cli.kind, 'cli');

  const unknown = lifecycle.detectCurrentHostContext({
    env: {},
    platform: 'darwin',
    ppid: 500,
    inspectWithParent: inspectTree({
      500: { alive: true, ppid: 1, commandLine: 'node --test test/host-cdp-autostart.test.mjs' },
    }),
  });
  assert.equal(unknown.kind, 'unknown');
});

test('maybeAutoRelaunchDesktopWithCdp enforces guards, anti-loop cooldown, and desktop-only relaunch', async (t) => {
  const dir = makeTempDir(t, 'agy-relaunch-guard-');
  let relaunchCalls = [];
  let nowMs = 1_700_000_000_000;
  const baseOpts = {
    stateDir: dir,
    env: {},
    platform: 'darwin',
    config: { ...cdp.DEFAULT_CONFIG, autoRelaunchWithCdp: true },
    isAllFeaturesDisabledFn: cdp.isAllFeaturesDisabled,
    detectHostContextFn: () => ({
      kind: 'desktop',
      hostPid: 81184,
      hostCmd: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
      hasRemoteDebuggingArg: false,
      appBundlePath: '/Applications/Antigravity.app',
    }),
    readDesktopPortsFn: () => [],
    probePortFn: async () => false,
    resolveDesktopPortFilesFn: () => ['/tmp/Antigravity/DevToolsActivePort'],
    triggerRelaunchFn: async (opts) => {
      relaunchCalls.push(opts);
      return { ok: true, relaunching: true };
    },
    nowFn: () => nowMs,
    sleepFn: async () => {},
    allowInTest: true,
  };

  // Non-desktop / disabled / already-cdp / reachable guards
  assert.equal((await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    config: { ...cdp.DEFAULT_CONFIG, autoRelaunchWithCdp: false },
  })).reason, 'disabled_in_config');

  assert.equal((await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    config: { ...cdp.DEFAULT_CONFIG, autoRelaunchWithCdp: true },
    isAllFeaturesDisabledFn: () => true,
  })).reason, 'all_features_disabled');

  assert.equal((await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    detectHostContextFn: () => ({ kind: 'ide', hostPid: 77743, hasRemoteDebuggingArg: false, appBundlePath: '' }),
  })).reason, 'non_desktop_host');

  assert.equal((await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    detectHostContextFn: () => ({ kind: 'desktop', hostPid: 85211, hasRemoteDebuggingArg: true, appBundlePath: '/Applications/Antigravity.app' }),
  })).reason, 'already_has_cdp_flag');

  assert.equal((await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    readDesktopPortsFn: () => [55642],
    probePortFn: async (port) => port === 55642,
  })).reason, 'cdp_reachable');
  assert.equal(relaunchCalls.length, 0);

  // First Desktop missing CDP triggers relaunch and writes cooldown file
  const first = await lifecycle.maybeAutoRelaunchDesktopWithCdp(baseOpts);
  assert.equal(first.triggered, true);
  assert.equal(first.reason, 'relaunched');
  assert.equal(relaunchCalls.length, 1);
  assert.deepEqual(relaunchCalls[0].stalePortFiles, ['/tmp/Antigravity/DevToolsActivePort']);
  assert.equal(relaunchCalls[0].hostKind, 'desktop');
  assert.equal(relaunchCalls[0].appBundlePath, '/Applications/Antigravity.app');

  // Immediate retry is blocked by cooldown
  nowMs += 10_000;
  const second = await lifecycle.maybeAutoRelaunchDesktopWithCdp(baseOpts);
  assert.equal(second.triggered, false);
  assert.equal(second.reason, 'cooldown_active');
  assert.equal(relaunchCalls.length, 1);

  // Even after cooldown expires, same hostPid is not relaunched twice
  nowMs += lifecycle.AUTO_RELAUNCH_COOLDOWN_MS + 5_000;
  const thirdSamePid = await lifecycle.maybeAutoRelaunchDesktopWithCdp(baseOpts);
  assert.equal(thirdSamePid.triggered, false);
  assert.equal(thirdSamePid.reason, 'already_attempted_for_pid');
  assert.equal(relaunchCalls.length, 1);

  // New hostPid after cooldown is allowed
  const fourthNewPid = await lifecycle.maybeAutoRelaunchDesktopWithCdp({
    ...baseOpts,
    detectHostContextFn: () => ({
      kind: 'desktop',
      hostPid: 90001,
      hostCmd: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
      hasRemoteDebuggingArg: false,
      appBundlePath: '/Applications/Antigravity.app',
    }),
  });
  assert.equal(fourthNewPid.triggered, true);
  assert.equal(relaunchCalls.length, 2);
});

test('triggerDesktopHostRelaunch on darwin uses pgrep/pkill -ax (no osascript TCC popup) and --remote-debugging-port=0', async () => {
  const spawned = [];
  const res = await lifecycle.triggerDesktopHostRelaunch({
    platform: 'darwin',
    appBundlePath: '/Applications/Antigravity.app',
    hostKind: 'desktop',
    stalePortFiles: ['/tmp/Antigravity/DevToolsActivePort'],
    existsFn: (p) => p === '/Applications/Antigravity.app',
    spawnFn: async (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return { pid: 12345 };
    },
    allowInTest: true,
  });

  assert.equal(res.ok, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].cmd, '/bin/sh');
  const script = spawned[0].args[1];
  assert.match(script, /pkill -TERM -ax "Antigravity"/);
  assert.match(script, /pgrep -ax "Antigravity"/);
  assert.match(script, /pkill -KILL -ax "Antigravity"/);
  assert.doesNotMatch(script, /osascript/);
  assert.match(script, /open -a "\$AGY_RELAUNCH_APP" --args --remote-debugging-port=0/);
  assert.equal(spawned[0].opts.env.AGY_RELAUNCH_APP, '/Applications/Antigravity.app');
});

test('watcher-core injects all reachable CDP ports simultaneously and cleans up across ports', async (t) => {
  const dir = makeTempDir(t, 'agy-multiport-');
  const hostCfg = path.join(dir, 'host-state.json');
  fs.writeFileSync(hostCfg, JSON.stringify({ plugins: { 'agy-claude-studio': { enabled: true } } }));

  const evalsPortA = [];
  const evalsPortB = [];
  const srvA = createMockCdpServer(t, {
    pageId: 'SHARED_PAGE_ID',
    title: 'Desktop Window',
    onEvaluate: (expr) => evalsPortA.push(expr),
  });
  const srvB = createMockCdpServer(t, {
    pageId: 'SHARED_PAGE_ID',
    title: 'IDE Window',
    onEvaluate: (expr) => evalsPortB.push(expr),
  });
  const portA = await srvA.listen();
  const portB = await srvB.listen();

  let activePorts = [portA, portB];
  t.mock.method(cdp, 'readActivePorts', () => activePorts);

  const watcherCorePath = path.join(ROOT_DIR, 'src', 'watcher-core.js');
  const prevCached = require.cache[watcherCorePath];
  delete require.cache[watcherCorePath];
  const watcherCore = require(watcherCorePath);
  t.after(() => {
    if (prevCached) require.cache[watcherCorePath] = prevCached;
    else delete require.cache[watcherCorePath];
  });

  const controller = await watcherCore.startWatchController({
    stateDir: dir,
    antigravityConfigPath: hostCfg,
    watchHostExit: false,
    installWatchdog: false,
    enableConsole: false,
    logFile: null,
    tickIntervalMs: 5000,
  });
  t.after(async () => {
    await controller.stop({ removeFromPages: false });
  });

  await waitFor(() => controller.getAttachedCount() === 2);
  assert.deepEqual(controller.getActivePorts().sort((a, b) => a - b), [portA, portB].sort((a, b) => a - b));
  assert.ok(evalsPortA.length >= 1, 'port A received injection');
  assert.ok(evalsPortB.length >= 1, 'port B received injection');

  // Remove UI across all reachable ports
  await watcherCore.removeInjectedUiFromReachablePages({ timeoutMs: 1500 });
  assert.ok(evalsPortA.some((expr) => expr.includes('window.__agClaudeStudio.destroy')));
  assert.ok(evalsPortB.some((expr) => expr.includes('window.__agClaudeStudio.destroy')));

  // Close port A while port B remains alive -> port B stays attached
  activePorts = [portB];
  await srvA.close();
  await controller.tick();
  assert.equal(controller.getAttachedCount(), 1);
  assert.deepEqual(controller.getActivePorts(), [portB]);
});

test('studio-status isolates Desktop CDP status from an open Antigravity IDE port', async () => {
  const { getStudioStatus } = await import('../sidecars/studio/server/studio-status.mjs');
  const readCalls = [];
  const fakeCdp = {
    ...cdp,
    readConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
    readActivePorts: (opts) => {
      readCalls.push(opts);
      return opts?.hostKind === 'desktop' ? [] : [54406];
    },
    listPages: async () => [{ id: 'ide-1', title: 'IDE', url: 'http://127.0.0.1:54406/', webSocketDebuggerUrl: 'ws://127.0.0.1:54406/p' }],
    isAntigravityPageTarget: () => true,
  };
  const fakeLifecycle = {
    ...lifecycle,
    detectCurrentHostKind: () => 'desktop',
    readWatcherLockInfo: () => ({ alive: true, pid: 1234 }),
    ensureDesktopRemoteDebuggingLaunchers: async () => ({ checked: true, configured: false, reason: 'macos_app_bundle_signed' }),
    resolveDesktopHostExecutable: () => ({ found: true, kind: 'desktop', executablePath: '/Applications/Antigravity.app' }),
  };

  const status = await getStudioStatus({ cdpClient: fakeCdp, lifecycleApi: fakeLifecycle });
  assert.deepEqual(readCalls, [{ hostKind: 'desktop' }]);
  assert.equal(status.cdp.port, null);
  assert.equal(status.cdp.needsCdpRestart, true);
});
