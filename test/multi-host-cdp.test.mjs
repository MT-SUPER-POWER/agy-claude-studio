import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'src', 'cdp.js'));
const lifecycle = require(path.join(ROOT_DIR, 'src', 'lifecycle.js'));
const watcherCore = require(path.join(ROOT_DIR, 'src', 'watcher-core.js'));

function makeTempDir(t, prefix = 'agy-multi-host-cdp-') {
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
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

// ── 1. Port isolation by hostKind in src/cdp.js ─────────────────────────────
test('resolvePortCandidates isolates desktop, ide, and all port candidates cleanly', () => {
  const desktop = cdp.resolvePortCandidates({ hostKind: 'desktop' });
  const ide = cdp.resolvePortCandidates({ hostKind: 'ide' });
  const all = cdp.resolvePortCandidates({ hostKind: 'all' });
  const defaultAll = cdp.resolvePortCandidates();

  assert.ok(desktop.length >= 1, 'desktop candidates non-empty');
  assert.ok(ide.length >= 1, 'ide candidates non-empty');
  assert.ok(desktop.every((p) => !/Antigravity IDE/i.test(p)), 'desktop excludes IDE paths');
  assert.ok(ide.every((p) => /Antigravity IDE/i.test(p)), 'ide only includes IDE paths');
  assert.deepEqual(all, defaultAll);
  for (const p of desktop) assert.ok(all.includes(p));
  for (const p of ide) assert.ok(all.includes(p));

  // String shorthand also supported
  assert.deepEqual(cdp.resolvePortCandidates('desktop'), desktop);
  assert.deepEqual(cdp.resolvePortCandidates('ide'), ide);
});

test('readActivePorts and readPort honor hostKind filter and AG_CDP_PORT override', (t) => {
  const desktopFile = cdp.resolvePortCandidates({ hostKind: 'desktop' })[0];
  const ideFile = cdp.resolvePortCandidates({ hostKind: 'ide' })[0];

  const prevEnv = process.env.AG_CDP_PORT;
  delete process.env.AG_CDP_PORT;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.AG_CDP_PORT;
    else process.env.AG_CDP_PORT = prevEnv;
  });

  const origReadFileSync = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (filePath, ...rest) => {
    if (filePath === desktopFile) return '9222\n/devtools/browser/desktop\n';
    if (filePath === ideFile) return '54406\n/devtools/browser/ide\n';
    return origReadFileSync.call(fs, filePath, ...rest);
  });

  assert.deepEqual(cdp.readActivePorts({ hostKind: 'desktop' }), [9222]);
  assert.deepEqual(cdp.readActivePorts({ hostKind: 'ide' }), [54406]);
  assert.deepEqual(cdp.readActivePorts({ hostKind: 'all' }), [9222, 54406]);
  assert.equal(cdp.readPort({ hostKind: 'desktop' }), 9222);
  assert.equal(cdp.readPort({ hostKind: 'ide' }), 54406);

  process.env.AG_CDP_PORT = '61111';
  assert.deepEqual(cdp.readActivePorts({ hostKind: 'desktop' }), [61111]);
  assert.equal(cdp.readPort({ hostKind: 'ide' }), 61111);
});

// ── 2. ps -ww everywhere on macOS/POSIX ─────────────────────────────────────
test('all ps invocations in src/cdp.js and src/lifecycle.js include -ww to prevent truncation', () => {
  const files = [
    path.join(ROOT_DIR, 'src', 'cdp.js'),
    path.join(ROOT_DIR, 'src', 'lifecycle.js'),
  ];
  const psCallRe = /execFileSync\(\s*['"](?:\/bin\/)?ps['"]\s*,\s*([^,\n]+)/g;
  let totalChecked = 0;

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(psCallRe)) {
      totalChecked += 1;
      const argExpr = match[1].trim();
      if (argExpr.startsWith('[')) {
        assert.match(argExpr, /['"]-ww['"]/, `${path.basename(file)} ps call missing -ww: ${match[0]}`);
      } else {
        // Variable arg array (e.g. resolveRunningAntigravityPath): check preceding declaration
        const start = Math.max(0, match.index - 260);
        const context = src.slice(start, match.index + match[0].length);
        assert.match(context, /['"]-ww['"]/, `${path.basename(file)} dynamic ps call missing -ww: ${context}`);
      }
    }
  }
  assert.ok(totalChecked >= 7, `expected at least 7 ps calls across cdp.js and lifecycle.js, checked ${totalChecked}`);
});

test('ps -ww preserves long command lines (>220 chars) in lifecycle and cdp process inspection', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX ps -ww test');
    return;
  }
  const padding = 'x'.repeat(240);
  const child = spawn(
    process.execPath,
    ['-e', 'setTimeout(() => {}, 10000)', '--', `--pad=${padding}`, '--remote-debugging-port=0'],
    { stdio: 'ignore' }
  );
  t.after(() => {
    try { child.kill('SIGKILL'); } catch {}
  });
  await new Promise((r) => setTimeout(r, 150));

  const identity = lifecycle.inspectProcessIdentity(child.pid);
  assert.equal(identity.alive, true);
  assert.match(identity.commandLine, /--remote-debugging-port=0/, 'inspectProcessIdentity must not truncate args');

  const withParent = lifecycle.inspectProcessWithParent(child.pid);
  assert.equal(withParent.alive, true);
  assert.equal(withParent.ppid, process.pid);
  assert.match(withParent.commandLine, /--remote-debugging-port=0/, 'inspectProcessWithParent must not truncate args');

  assert.equal(
    cdp.hasRemoteDebuggingFlag([child.pid]),
    true,
    'hasRemoteDebuggingFlag must detect flag past 240+ chars'
  );
});

// ── 3. Host context detection via parent PID traversal ──────────────────────
test('detectCurrentHostContext walks parent PIDs to distinguish Desktop, IDE, CLI, and CDP flags', () => {
  const desktopChain = new Map([
    [300, {
      alive: true,
      ppid: 200,
      exeName: 'language_server_macos_arm',
      commandLine: '/Applications/Antigravity.app/Contents/Resources/bin/language_server_macos_arm --override_ide_name antigravity',
    }],
    [200, {
      alive: true,
      ppid: 1,
      exeName: 'Antigravity',
      commandLine: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
    }],
  ]);
  const desktopCtx = lifecycle.detectCurrentHostContext({
    env: {},
    platform: 'darwin',
    ppid: 300,
    inspectWithParent: (pid) => desktopChain.get(pid) || { alive: false, ppid: 0, exeName: '', commandLine: '' },
  });
  assert.equal(desktopCtx.kind, 'desktop');
  assert.equal(desktopCtx.hostPid, 200);
  assert.equal(desktopCtx.hasRemoteDebuggingArg, false);
  assert.equal(desktopCtx.appBundlePath, '/Applications/Antigravity.app');
  assert.equal(
    lifecycle.detectCurrentHostKind({
      env: {},
      platform: 'darwin',
      ppid: 300,
      inspectWithParent: (pid) => desktopChain.get(pid) || { alive: false, ppid: 0, exeName: '', commandLine: '' },
    }),
    'desktop'
  );

  // Desktop with --remote-debugging-port=0
  const desktopCdpChain = new Map([
    [310, {
      alive: true,
      ppid: 210,
      exeName: 'Antigravity',
      commandLine: '/Users/alice/My Apps/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=0',
    }],
  ]);
  const desktopCdpCtx = lifecycle.detectCurrentHostContext({
    env: {},
    platform: 'darwin',
    ppid: 310,
    inspectWithParent: (pid) => desktopCdpChain.get(pid) || { alive: false, ppid: 0, exeName: '', commandLine: '' },
  });
  assert.equal(desktopCdpCtx.kind, 'desktop');
  assert.equal(desktopCdpCtx.hasRemoteDebuggingArg, true);
  assert.equal(desktopCdpCtx.appBundlePath, '/Users/alice/My Apps/Antigravity.app');

  // IDE host (traversing past Helper to main IDE app)
  const ideChain = new Map([
    [400, {
      alive: true,
      ppid: 390,
      exeName: 'Antigravity IDE Helper (Plugin)',
      commandLine: '/Applications/Antigravity IDE.app/Contents/Frameworks/Antigravity IDE Helper (Plugin).app/Contents/MacOS/Antigravity IDE Helper (Plugin) --type=utility',
    }],
    [390, {
      alive: true,
      ppid: 1,
      exeName: 'Antigravity IDE',
      commandLine: '/Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE --remote-debugging-port=0',
    }],
  ]);
  const ideCtx = lifecycle.detectCurrentHostContext({
    env: {},
    platform: 'darwin',
    ppid: 400,
    inspectWithParent: (pid) => ideChain.get(pid) || { alive: false, ppid: 0, exeName: '', commandLine: '' },
  });
  assert.equal(ideCtx.kind, 'ide');
  assert.equal(ideCtx.hostPid, 390);
  assert.equal(ideCtx.hasRemoteDebuggingArg, true);
  assert.equal(ideCtx.appBundlePath, '/Applications/Antigravity IDE.app');

  // CLI host via PLUGIN_DATA
  const cliCtx = lifecycle.detectCurrentHostContext({
    env: { PLUGIN_DATA: '/Users/alice/.gemini/antigravity-cli/plugin_data/agy-claude-studio' },
    platform: 'darwin',
    ppid: 999,
    inspectWithParent: () => {
      throw new Error('should short-circuit for CLI');
    },
  });
  assert.equal(cliCtx.kind, 'cli');

  // Fallback to dataPaths when ppid lookup fails
  const fallbackIdeCtx = lifecycle.detectCurrentHostContext({
    env: { PLUGIN_DATA: '/Users/alice/.gemini/antigravity-ide/sidecar_data/agy-claude-studio' },
    platform: 'darwin',
    ppid: 0,
    inspectWithParent: () => ({ alive: false, ppid: 0, exeName: '', commandLine: '' }),
  });
  assert.equal(fallbackIdeCtx.kind, 'ide');
});

// ── 4. Multi-port concurrent watching in src/watcher-core.js ────────────────
test('watcher-core resolves and injects multiple reachable CDP ports concurrently and cleans up across ports', async (t) => {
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

  let activePorts = [portA, 1, portB]; // port 1 is unreachable/stale
  t.mock.method(cdp, 'readActivePorts', () => activePorts);

  const resolved = await watcherCore.resolveReachableTargets();
  assert.deepEqual(resolved.ports.slice().sort((a, b) => a - b), [portA, portB].sort((a, b) => a - b));
  assert.equal(resolved.pages.length, 2);
  assert.notEqual(resolved.pages[0].targetKey, resolved.pages[1].targetKey, 'same pageId on different ports gets distinct targetKey');

  const singleTarget = await watcherCore.resolveReachableTarget();
  assert.ok(singleTarget.port === portA || singleTarget.port === portB);
  assert.equal(singleTarget.pages.length, 1);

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

// ── 5. Sidecar port isolation in studio-status.mjs ──────────────────────────
test('studio-status isolates Desktop CDP status from an open Antigravity IDE port', async () => {
  const { resolveHostPortFilter, getStudioStatus, relaunchDesktopHost } = await import(
    '../sidecars/studio/server/studio-status.mjs'
  );

  assert.deepEqual(resolveHostPortFilter({ detectCurrentHostKind: () => 'desktop' }), { hostKind: 'desktop' });
  assert.deepEqual(resolveHostPortFilter({ detectCurrentHostKind: () => 'ide' }), { hostKind: 'ide' });
  assert.equal(resolveHostPortFilter({ detectCurrentHostKind: () => 'unknown' }), undefined);

  const readCalls = [];
  const fakeCdp = {
    ...cdp,
    readConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
    readActivePorts: (opts) => {
      readCalls.push(opts);
      return opts?.hostKind === 'desktop' ? [] : [54406];
    },
    listPages: async () => [
      { id: 'ide-1', title: 'IDE', url: 'http://127.0.0.1:54406/', webSocketDebuggerUrl: 'ws://127.0.0.1:54406/p' },
    ],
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

  // relaunchDesktopHost forwards exact hostKind, appBundlePath, and host-scoped stalePortFiles
  const relaunchCalls = [];
  const relaunchRes = await relaunchDesktopHost({
    cdpClient: fakeCdp,
    lifecycleApi: {
      ...fakeLifecycle,
      detectCurrentHostContext: () => ({
        kind: 'desktop',
        hostPid: 555,
        hostCmd: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
        hasRemoteDebuggingArg: false,
        appBundlePath: '/Applications/Antigravity.app',
      }),
      triggerDesktopHostRelaunch: async (opts) => {
        relaunchCalls.push(opts);
        return { ok: true, relaunching: true };
      },
    },
  });
  assert.equal(relaunchRes.ok, true);
  assert.equal(relaunchCalls.length, 1);
  assert.equal(relaunchCalls[0].hostKind, 'desktop');
  assert.equal(relaunchCalls[0].appBundlePath, '/Applications/Antigravity.app');
  assert.deepEqual(relaunchCalls[0].stalePortFiles, cdp.resolvePortCandidates({ hostKind: 'desktop' }));

  // Respects canLaunch update guard
  const blocked = await relaunchDesktopHost({ canLaunch: () => false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
});

test('cdp-bridge scopes readActivePorts to detected hostKind (desktop vs ide)', async (t) => {
  const { getLiveTasksCdpFallback } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  const seenOpts = [];
  t.mock.method(lifecycle, 'detectCurrentHostKind', () => 'ide');

  const res = await getLiveTasksCdpFallback({
    ...cdp,
    readActivePorts: (opts) => {
      seenOpts.push(opts);
      return [];
    },
    listPages: async () => [],
  });
  assert.deepEqual(seenOpts, [{ hostKind: 'ide' }]);
  assert.equal(res.ok, true);
  assert.equal(res.available, false);
});

// ── 6. Safe macOS relaunch (exact bundle targeting, graceful SIGTERM, NO SIGKILL, clean abort) ──
test('triggerDesktopHostRelaunch on darwin targets exact .app bundle, never uses SIGKILL, and aborts cleanly on timeout', async () => {
  const spawned = [];
  const res = await lifecycle.triggerDesktopHostRelaunch({
    platform: 'darwin',
    appBundlePath: '/Applications/Antigravity.app',
    hostKind: 'desktop',
    stalePortFiles: ['/Users/alice/Library/Application Support/Antigravity/DevToolsActivePort'],
    existsFn: (p) => p === '/Applications/Antigravity.app',
    realpathFn: (p) => p,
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
  const env = spawned[0].opts.env;

  // Exact bundle targeting via env vars (no blind name matching or shell interpolation)
  assert.equal(env.AGY_RELAUNCH_APP, '/Applications/Antigravity.app');
  assert.equal(env.AGY_RELAUNCH_MATCH_PREFIX, '/Applications/Antigravity.app/Contents/MacOS/');
  assert.equal(env.AGY_RELAUNCH_MATCH_EXACT, '');
  assert.match(env.AGY_RELAUNCH_ABORT_MSG, /did not exit in time/i);

  // Uses /bin/ps -ww and graceful kill -TERM ONLY
  assert.match(script, /\/bin\/ps -ww -ax -o pid=,comm=/);
  assert.match(script, /kill -TERM "\$p"/);

  // Strictly NO SIGKILL / pkill -KILL / kill -9 / killall / blind pgrep -x
  assert.doesNotMatch(script, /pkill\s+-KILL|SIGKILL|kill\s+-9|kill\s+-KILL|killall|pgrep\s+-x|pgrep\s+-ax/i);

  // Aborts cleanly on timeout before deleting port files or calling open -a
  const abortIdx = script.indexOf('exit 1');
  const rmIdx = script.indexOf('rm -f "$f"');
  const openIdx = script.indexOf('/usr/bin/open -a "$AGY_RELAUNCH_APP" --args --remote-debugging-port=0');
  assert.ok(abortIdx > 0, 'script aborts cleanly with exit 1 on timeout');
  assert.ok(rmIdx > abortIdx, 'stale port files are only removed after target exits');
  assert.ok(openIdx > rmIdx, 'open -a only runs after target exits (never launches duplicate)');

  // IDE targeting isolates Antigravity IDE.app from Antigravity.app
  const ideSpawned = [];
  const ideRes = await lifecycle.triggerDesktopHostRelaunch({
    platform: 'darwin',
    appBundlePath: '/Applications/Antigravity IDE.app',
    hostKind: 'ide',
    stalePortFiles: ['/Users/alice/Library/Application Support/Antigravity IDE/DevToolsActivePort'],
    existsFn: (p) => p === '/Applications/Antigravity IDE.app',
    realpathFn: (p) => p,
    spawnFn: async (cmd, args, opts) => {
      ideSpawned.push({ cmd, args, opts });
      return { pid: 12346 };
    },
    allowInTest: true,
  });
  assert.equal(ideRes.ok, true);
  assert.equal(ideSpawned[0].opts.env.AGY_RELAUNCH_APP, '/Applications/Antigravity IDE.app');
  assert.equal(ideSpawned[0].opts.env.AGY_RELAUNCH_MATCH_PREFIX, '/Applications/Antigravity IDE.app/Contents/MacOS/');
});

test('darwin relaunch awk matcher isolates Desktop vs IDE, helpers, language_server, and spaces in paths', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX awk test');
    return;
  }
  const awkBin = fs.existsSync('/usr/bin/awk') ? '/usr/bin/awk' : 'awk';
  const script = lifecycle.buildDarwinRelaunchScript();
  // Verify the entire generated POSIX sh script parses cleanly with /bin/sh -n
  execFileSync('/bin/sh', ['-n'], { input: script, encoding: 'utf8' });
  const awkMatch = script.match(/\/usr\/bin\/awk '([\s\S]*?)'/);
  assert.ok(awkMatch && awkMatch[1], 'awk matcher extracted from buildDarwinRelaunchScript');
  const awkProgram = awkMatch[1];

  const syntheticPs = [
    '  101 /Applications/Antigravity.app/Contents/MacOS/Antigravity',
    '  102 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer)',
    '  103 /Applications/Antigravity.app/Contents/Resources/bin/language_server_macos_arm',
    '  201 /Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE',
    '  202 /Applications/Antigravity IDE.app/Contents/Frameworks/Antigravity IDE Helper.app/Contents/MacOS/Antigravity IDE Helper',
    '  301 /Users/Alice Smith/Applications/Antigravity.app/Contents/MacOS/Antigravity',
    '  401 /Applications/Other.app/Contents/MacOS/Other',
  ].join('\n') + '\n';

  const runMatcher = (envOverrides) =>
    execFileSync(awkBin, [awkProgram], {
      input: syntheticPs,
      encoding: 'utf8',
      env: { ...process.env, ...envOverrides },
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);

  assert.deepEqual(
    runMatcher({
      AGY_RELAUNCH_MATCH_PREFIX: '/Applications/Antigravity.app/Contents/MacOS/',
      AGY_RELAUNCH_MATCH_PREFIX_REAL: '',
      AGY_RELAUNCH_MATCH_EXACT: '',
    }),
    ['101'],
    'Desktop target matches ONLY /Applications/Antigravity.app main PID'
  );

  assert.deepEqual(
    runMatcher({
      AGY_RELAUNCH_MATCH_PREFIX: '/Applications/Antigravity IDE.app/Contents/MacOS/',
      AGY_RELAUNCH_MATCH_PREFIX_REAL: '',
      AGY_RELAUNCH_MATCH_EXACT: '',
    }),
    ['201'],
    'IDE target matches ONLY /Applications/Antigravity IDE.app main PID'
  );

  assert.deepEqual(
    runMatcher({
      AGY_RELAUNCH_MATCH_PREFIX: '/Users/Alice Smith/Applications/Antigravity.app/Contents/MacOS/',
      AGY_RELAUNCH_MATCH_PREFIX_REAL: '',
      AGY_RELAUNCH_MATCH_EXACT: '',
    }),
    ['301'],
    'Custom bundle path with spaces matches ONLY that bundle main PID'
  );
});

test('cdp.matchMacHostComm separates Desktop, IDE, helpers, and relaunchAntigravityWithCdp aborts cleanly on timeout', async () => {
  assert.equal(
    cdp.matchMacHostComm('/Applications/Antigravity.app/Contents/MacOS/Antigravity', {
      appPath: '/Applications/Antigravity.app',
    }),
    true
  );
  assert.equal(
    cdp.matchMacHostComm('/Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE', {
      appPath: '/Applications/Antigravity.app',
    }),
    false
  );
  assert.equal(
    cdp.matchMacHostComm(
      '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
      { appPath: '/Applications/Antigravity.app' }
    ),
    false
  );
  assert.equal(
    cdp.matchMacHostComm('/Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE', {
      appPath: '/Applications/Antigravity IDE.app',
    }),
    true
  );

  // If process refuses to exit on graceful SIGTERM, abort cleanly without launching duplicate
  let launchCalled = 0;
  let removeCalled = 0;
  const stuckRes = await cdp.relaunchAntigravityWithCdp({
    appPath: '/Applications/Antigravity.app',
    waitMs: 120,
    detectProcess: () => ({ running: true, pids: [99999] }),
    terminate: () => {},
    removePortFile: () => { removeCalled += 1; },
    launch: () => {
      launchCalled += 1;
      return true;
    },
  });
  assert.deepEqual(stuckRes, { relaunched: false, reason: 'still-running' });
  assert.equal(removeCalled, 0, 'must not delete port file if process is still running');
  assert.equal(launchCalled, 0, 'must not launch duplicate instance if process is still running');
});

// ── 7. Scheme B (auto-relaunch) strictly excluded from PR 1 ─────────────────
test('Scheme B auto-relaunch is excluded from lifecycle, mcp-host, and config.example.json', () => {
  assert.equal('maybeAutoRelaunchDesktopWithCdp' in lifecycle, false);
  assert.equal('AUTO_RELAUNCH_COOLDOWN_MS' in lifecycle, false);

  const mcpHostSrc = fs.readFileSync(path.join(ROOT_DIR, 'plugin', 'mcp-host.js'), 'utf8');
  const lifecycleSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'lifecycle.js'), 'utf8');
  const exampleCfgSrc = fs.readFileSync(path.join(ROOT_DIR, 'config.example.json'), 'utf8');

  for (const [name, src] of [
    ['plugin/mcp-host.js', mcpHostSrc],
    ['src/lifecycle.js', lifecycleSrc],
    ['config.example.json', exampleCfgSrc],
  ]) {
    assert.doesNotMatch(src, /maybeAutoRelaunchDesktopWithCdp/, `${name} must not contain maybeAutoRelaunchDesktopWithCdp`);
    assert.doesNotMatch(src, /\.desktop-relaunch\.json/, `${name} must not contain .desktop-relaunch.json`);
  }
});
