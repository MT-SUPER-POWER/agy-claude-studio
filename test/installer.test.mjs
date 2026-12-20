import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

function runExe(exePath, args, timeoutMs = 20000, extraEnv = null) {
  return new Promise((resolve, reject) => {
    const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
    const child = spawn(exePath, args, { stdio: 'ignore', windowsHide: true, env });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error(`Timeout running ${path.basename(exePath)} ${args.join(' ')}`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(exePath)} exited with code ${code}`));
    });
  });
}

function findCsc() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('csc.exe (.NET Framework 4.x) not found');
}

function readLnkMetadata(lnkPath) {
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    '$sh = New-Object -ComObject WScript.Shell',
    '$s = $sh.CreateShortcut($env:AGY_LNK_PATH)',
    '@{ targetPath = $s.TargetPath; arguments = $s.Arguments; workingDirectory = $s.WorkingDirectory; iconLocation = $s.IconLocation } | ConvertTo-Json -Compress',
  ].join('\n');
  const out = execFileSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, AGY_LNK_PATH: lnkPath },
    }
  );
  return JSON.parse(out.trim());
}

function listCsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listCsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.cs')) {
      out.push(full);
    }
  }
  return out;
}

import { buildZip, createManifest, getArtifactNames, normalizeVersion } from '../scripts/build-common.mjs';
import {
  VALIDATORS,
  collectPluginPayloadFiles,
  buildPluginZip,
  buildInstaller,
} from '../scripts/build-installer.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'src', 'cdp.js'));

function createMockCdpServer() {
  const sockets = new Set();
  let lastRemovedExpr = null;

  function encodeWsTextFrame(str) {
    const payload = Buffer.from(str, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x81;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  }

  function sendWsMessage(socket, obj) {
    if (!socket.destroyed) {
      socket.write(encodeWsTextFrame(JSON.stringify(obj)));
    }
  }

  function handleCdpCommand(socket, msg) {
    let result = {};
    if (msg.method === 'Runtime.evaluate') {
      lastRemovedExpr = msg.params.expression;
      result = { result: { type: 'object', value: { removed: 3 } } };
    }
    sendWsMessage(socket, { id: msg.id, result });
  }

  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      const addr = server.address();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'PAGE_1',
            type: 'page',
            title: 'Antigravity',
            url: 'https://127.0.0.1:9999/',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/PAGE_1`,
          },
          {
            id: 'DEVTOOLS_1',
            type: 'page',
            title: 'DevTools',
            url: 'devtools://devtools/bundled/inspector.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/DEVTOOLS_1`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    let fragChunks = [];
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) return;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) return;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;
        let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ mask[i & 3];
          }
          payload = unmasked;
        }
        buf = buf.subarray(offset + maskLen + payloadLen);

        if (opcode === 0x8) {
          socket.end();
          return;
        }
        if (opcode === 0x9) {
          const pong = Buffer.alloc(2 + payload.length);
          pong[0] = 0x8a;
          pong[1] = payload.length;
          payload.copy(pong, 2);
          socket.write(pong);
          continue;
        }
        if (opcode === 0x1 || opcode === 0x0) {
          fragChunks.push(payload);
          if (fin) {
            const fullText = Buffer.concat(fragChunks).toString('utf8');
            fragChunks = [];
            try {
              const msg = JSON.parse(fullText);
              handleCdpCommand(socket, msg);
            } catch {}
          }
        }
      }
    });
  });

  return {
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    getLastRemovedExpr() {
      return lastRemovedExpr;
    },
    async close() {
      for (const s of sockets) s.destroy();
      if (!server.listening) return;
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function waitFor(fn, timeoutMs = 6000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for condition');
}

test('installer manifest validators match inject.js and cdp.js defaults', () => {
  const manifestKeys = Object.keys(VALIDATORS).sort();
  assert.deepEqual(manifestKeys, Object.keys(cdp.CONFIG_VALIDATORS).sort());
  for (const k of manifestKeys) {
    assert.ok(k in cdp.DEFAULT_CONFIG, `DEFAULT_CONFIG includes ${k}`);
    const rule = cdp.CONFIG_VALIDATORS[k];
    if (rule === 'boolean') {
      assert.equal(cdp.validateConfigSetting(k, true), true);
      assert.equal(cdp.validateConfigSetting(k, 'invalid'), false);
    } else if (Array.isArray(rule)) {
      assert.equal(cdp.validateConfigSetting(k, rule[0]), true);
      assert.equal(cdp.validateConfigSetting(k, '__invalid_opt__'), false);
    }
  }
  assert.equal(cdp.validateConfigSetting('pollIntervalMs', 3000), true);
  assert.equal(cdp.validateConfigSetting('pollIntervalMs', 50), false);
  assert.equal(cdp.validateConfigSetting('__unknown_key__', true), false);
});

test('unified artifact naming, native plugin payload, and version parity stay consistent', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(cdp.PLUGIN_VERSION, pkg.version);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8')).version, pkg.version);

  assert.equal(normalizeVersion('v2.1.0'), '2.1.0');
  assert.equal(normalizeVersion('2.1.0'), '2.1.0');

  assert.deepEqual(getArtifactNames('v2.1.0'), {
    version: '2.1.0',
    windowsInstaller: 'Claude-Studio-v2.1.0-Windows-x64.exe',
    pluginZip: 'Claude-Studio-v2.1.0-plugin.zip',
  });
  assert.equal(createManifest('v2.1.0').version, '2.1.0');
  assert.deepEqual(getArtifactNames('v2.3.2-beta.1'), {
    version: '2.3.2-beta.1',
    windowsInstaller: 'Claude-Studio-v2.3.2-beta.1-Windows-x64.exe',
    pluginZip: 'Claude-Studio-v2.3.2-beta.1-plugin.zip',
  });
  assert.equal(createManifest('v2.3.2-beta.1').version, '2.3.2-beta.1');

  // A different build version must reach the embedded ZIP's root manifest, not the locale manifest.
  const buildVersion = '8.7.6-beta.5';
  const payload = collectPluginPayloadFiles(buildVersion);
  const manifests = payload.entries.filter((entry) => entry.name === 'manifest.json');
  assert.equal(manifests.length, 1);
  assert.equal(JSON.parse(manifests[0].data.toString('utf8')).version, buildVersion);
  const names = new Set(payload.entries.map((e) => e.name));
  assert.ok(names.has('plugin.json'));
  const runtimePkg = JSON.parse(payload.entries.find((e) => e.name === 'package.json').data);
  assert.equal(runtimePkg.devDependencies, undefined);
  assert.equal(runtimePkg.scripts.prepare, undefined);
  assert.ok(names.has('src/gemini-mascot-assets.js'));
  assert.ok(!names.has('scripts/prepare-gemini.mjs'));
  assert.ok(![...names].some((name) => name.startsWith('node_modules/')));
  assert.ok(names.has('src/ai-translate-core.js'));
  for (const rel of ['src/smart-rename-core.js', 'sidecars/studio/server/smart-rename.mjs', 'sidecars/studio/ui/scripts/smart-rename.js']) {
    assert.ok(names.has(rel), rel);
  }
  assert.ok(names.has('mcp_config.json'));
  assert.ok(names.has('hooks.json'));
  assert.ok(names.has('sidecars/studio/main.mjs'));
  assert.ok(names.has('sidecars/studio/index.html'));
  assert.ok(names.has('sidecars/studio/ui/index.template.html'));
  for (const rel of ['sidecars/studio/index.html', 'sidecars/studio/ui/index.template.html']) {
    const entry = payload.entries.find((e) => e.name === rel);
    assert.ok(entry && entry.data.length > 0, `Expected non-empty payload entry for ${rel}`);
  }
  assert.ok(names.has('skills/studio-doctor/SKILL.md'));
  assert.ok(names.has('skills/studio-setup/SKILL.md'));
  assert.ok(names.has('skills/studio-notify/SKILL.md'));
  assert.ok(names.has('skills/studio-translation-protect/SKILL.md'));
  assert.ok(names.has('scripts/notify-stop.mjs'));
  assert.ok(names.has('scripts/fetch-agy-changelog.mjs'));
  assert.ok(names.has('src/cdp.js'));
  assert.ok(names.has('src/ui-runtime.js'));
  assert.ok(names.has('src/style.css'));
  for (const part of [...cdp.RUNTIME_PARTS, ...cdp.STYLE_PARTS]) assert.ok(names.has('src/' + part), part);
  assert.deepEqual(createManifest(pkg.version).styleParts, cdp.STYLE_PARTS);
  assert.ok(names.has('src/i18n-sync.js'));
  assert.equal(names.has('launch.bat'), false, 'Retired flat launch scripts must not be bundled');
  assert.ok(names.has('locales/manifest.json'));
  assert.ok(names.has('locales/zh-CN.json'));
  assert.equal(names.has('locales/zh-TW.json'), false, 'On-demand zh-TW pack must not be bundled into plugin release');
  assert.equal(names.has('locales/yue.json'), false, 'On-demand yue pack must not be bundled into plugin release');
  assert.equal(names.has('locales/ja.json'), false, 'On-demand ja pack must not be bundled into plugin release');
  assert.ok(names.has('assets/agy-gemini-clawd.ico'));
  assert.equal(names.has('assets/agy-gemini-clawd.png'), false, 'Large source PNG must not be bundled into plugin release');
  assert.equal(payload.icon.source, path.join(ROOT_DIR, 'assets', 'agy-gemini-clawd.ico'));
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'companion')), false, 'Obsolete companion/ directory must not exist');
  assert.equal(names.has('agy-claude-studio-watcher.exe'), false, 'Native plugin payload must not bundle standalone watcher exe');
});

test('published Studio loads and every registered Stop command resolves in the payload', t => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-studio-payload-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const { name, data } of collectPluginPayloadFiles('1.0.0').entries) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./sidecars/studio/main.mjs')"], { cwd: dir });
  const hooks = Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8'))).flatMap(group => group.Stop || []);
  assert.equal(hooks.length, 1);
  for (const { command } of hooks) {
    const [, script] = /^node (\.\/scripts\/[\w-]+\.mjs)$/.exec(command);
    const answer = execFileSync(process.execPath, [script], { input: '{}', cwd: dir, encoding: 'utf8',
      env: { ...process.env, PLUGIN_DATA: dir, AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR: dir } });
    assert.deepEqual(JSON.parse(answer), {});
  }
});

test('Windows C# sources define native plugin installer contract and stay strictly C# 5 compatible', () => {
  const csClient = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const csSetup = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'setup', 'Program.cs'), 'utf8');

  assert.match(csClient, /public\s+const\s+int\s+DefaultStartupGraceSeconds\s*=\s*90\s*;/);
  assert.match(csClient, /EnsureAntigravityWithCdpAsync/);
  assert.match(csClient, /ActivateAntigravityWindow/);
  assert.ok(csClient.includes('FindAntigravityFromUninstallRegistry'), 'CdpClient.cs must probe Windows Uninstall registry');
  assert.ok(csClient.includes('FindAntigravityFromShortcuts'), 'CdpClient.cs must probe Start Menu / Desktop shortcuts');
  assert.ok(csClient.includes('"--managed"'), 'CdpClient.cs must treat --managed equivalently to --watch');
  assert.ok(csClient.includes('BuildConfigScriptExpression'));
  assert.ok(csClient.includes('ReadBundleAndCssHashes'));
  assert.ok(csClient.includes('__agCsOverrideConfig'));
  assert.ok(csClient.includes('plugin://swarm--'), 'CdpClient.cs must include Swarm sidecar iframe targets');
  assert.ok(csClient.includes("location.protocol === 'plugin:'"), 'CdpClient.cs must skip CSS injection in plugin: sidecars');
  assert.ok(createManifest('v2.1.0').parts.includes('sidecar-core.js'), 'Installer manifest must bundle sidecar-core.js');
  assert.equal(csClient.includes('System.Windows.Forms'), false, 'CdpClient.cs must not reference System.Windows.Forms');

  // The E2E bypasses the real GUI and uninstall registry under its test system root.
  // Check that both use the same value exercised through --status.
  assert.match(csSetup, /PluginManifest\.ReadVersion\(MiniJson\.ParseObject\(/);
  // Legacy cleanup is destructive. Neutral display metadata is OK for --status,
  // but install must reject an unreadable embedded manifest before the first write.
  assert.match(csSetup, /EmbeddedVersion\s*=\s*PayloadVersion\s*\?\?\s*PluginManifest\.UnknownVersion/);
  assert.match(csSetup, /OperationResult RunInstall\([^)]*\)\s*\{(?:\s|\/\/[^\n]*\n)*if \(PayloadVersion == null\)\s*throw new InvalidDataException/);
  assert.match(csClient, /m\.Version\s*=\s*ReadVersion\(raw\)/);
  assert.match(csSetup, /verLbl\.Text\s*=\s*"v"\s*\+\s*InstallerCore\.EmbeddedVersion/);
  assert.match(csSetup, /SetValue\("DisplayVersion",\s*EmbeddedVersion\b/);
  assert.match(csSetup, /TargetPath[\s\S]*?antigravityExe/);
  assert.ok(csSetup.includes('--remote-debugging-port=0'), 'Direct shortcut must launch Antigravity with --remote-debugging-port=0');
  assert.ok(csSetup.includes('agy-gemini-clawd.ico'), 'Installer must use Gemini x Clawd icon for shortcuts');
  assert.ok(csSetup.includes('AGY_CS_TEST_SYSTEM_ROOT'));
  assert.ok(csSetup.includes('AGYClaudeStudioStop_'));
  assert.ok(csSetup.includes('AGYClaudeStyleStop_'));
  assert.ok(csSetup.includes('WatcherPidStatus.Owned'));
  assert.equal(csSetup.includes('-EncodedCommand'), false);
  assert.ok(csSetup.includes('new ProcessStartInfo("cmd.exe"'));
  assert.ok(csSetup.includes('SetHostPluginEnabled'));
  assert.ok(csSetup.includes('ValidateStudioInstallTarget'));
  assert.ok(csSetup.includes('ValidateStudioUninstallTarget'));
  const uninstall = csSetup.slice(csSetup.indexOf('string installDir = ValidateStudioUninstallTarget'));
  assert.match(uninstall, /Directory\.Delete\(installDir, true\)[\s\S]*bool dirStillExists[\s\S]*if \(failures.Count == 0 && !opts.NoAutostart\)[\s\S]*DeleteSubKeyTree\(UninstallRegSubKey/);
  const atomic = csSetup.slice(csSetup.indexOf('private static void WriteHostConfigAtomic'), csSetup.indexOf('private static HostPluginStateSnapshot CaptureHostPluginState'));
  assert.match(atomic, /try\s*\{\s*File\.WriteAllText[\s\S]*File\.Move[\s\S]*finally\s*\{\s*try \{ File\.Delete\(tmpPath\)/);
  assert.ok(csSetup.includes('GetFinalPathNameByHandleW'));
  assert.ok(csSetup.includes('GetFileInformationByHandle'), 'Program.cs must inspect NTFS link counts via GetFileInformationByHandle');
  assert.ok(csSetup.includes('BY_HANDLE_FILE_INFORMATION'));
  assert.ok(csSetup.includes('nNumberOfLinks'));
  assert.ok(csSetup.includes('MoveFileExW'), 'Program.cs must swap directory entries via MoveFileExW');
  assert.ok(csSetup.includes('MOVEFILE_REPLACE_EXISTING'));
  assert.ok(csSetup.includes('OpenPinnedDirectoryHandle'), 'Program.cs must pin parent directory handles without FILE_SHARE_DELETE');
  assert.ok(csSetup.includes('EnsureSubdirectoryTreeSafe'), 'Program.cs must verify ancestor directories before creating subdirs');
  assert.ok(csSetup.includes('StopLegacyStandaloneProcesses'), 'Program.cs must separate legacy process stop from post-deploy deletion');
  assert.ok(csSetup.includes('StageArchiveStream'));
  assert.ok(csSetup.includes('ValidateStagedPayload'));
  assert.ok(csSetup.includes('DeployStagedPayload'));
  assert.ok(csSetup.includes('DeployFileAtomically'));
  assert.ok(csSetup.includes('OpsManifestFileName'), 'Program.cs must track bundled scripts/ops hashes in .ops-manifest.json');
  assert.ok(csSetup.includes('rollbackIncomplete'), 'Program.cs must preserve backupDir if rollback is incomplete');
  assert.ok(csSetup.includes('FileMode.CreateNew'), 'Atomic deployment must write unique temp files with FileMode.CreateNew');
  assert.equal(
    csSetup.includes('new FileStream(destPath, FileMode.Create'),
    false,
    'Installer must never truncate target install files in-place via FileMode.Create'
  );

  const csFiles = listCsFiles(path.join(ROOT_DIR, 'installer'));
  csFiles.push(path.join(ROOT_DIR, 'scripts', 'WindowsFileAction.cs'));
  for (const file of csFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT_DIR, file);
    assert.equal(src.includes('$"'), false, `${rel} must not use C# 6 interpolated strings ($")`);
    assert.equal(src.includes('?.'), false, `${rel} must not use C# 6 null-conditional (?.)`);
    assert.equal(src.includes('?['), false, `${rel} must not use C# 6 null-conditional (?[)`);
    assert.equal(src.includes('??='), false, `${rel} must not use C# 8 null-coalescing assignment (??=)`);
    assert.equal(/\bout\s+var\b/.test(src), false, `${rel} must not use C# 7 out var`);
    assert.equal(/\bnameof\s*\(/.test(src), false, `${rel} must not use C# 6 nameof(...)`);
    assert.equal(/\busing\s+var\b/.test(src), false, `${rel} must not use C# 8 using var`);
  }
});

test(
  'Windows 1-click native plugin installer cleans legacy 2.1/2.2 installs, migrates config, creates Gemini-icon shortcut, enables plugin, and cleanly uninstalls',
  { skip: process.platform !== 'win32' ? 'Windows-only native plugin installer E2E test' : false },
  async () => {
    const workDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-native-exe-e2e-')));
    const testSysRoot = path.join(workDir, 'sysroot');
    const installerExe = path.join(workDir, 'installer.exe');
    const pluginZip = path.join(workDir, 'plugin.zip');

    const userProfile = path.join(testSysRoot, 'UserProfile');
    const localAppData = path.join(testSysRoot, 'LocalAppData');
    const startupDir = path.join(testSysRoot, 'Startup');
    const startMenuDir = path.join(testSysRoot, 'StartMenu');
    const desktopDir = path.join(testSysRoot, 'Desktop');

    const pluginDir = path.join(userProfile, '.gemini', 'config', 'plugins', 'agy-claude-studio');
    const pluginDataDir = path.join(userProfile, '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
    const hostConfigPath = path.join(userProfile, '.gemini', 'config', 'config.json');
    const uninstallerExe = path.join(localAppData, 'agy-claude-studio-setup', 'agy-claude-studio-installer.exe');

    const mockAgDir = path.join(workDir, 'CustomAntigravity');
    const mockAgExe = path.join(mockAgDir, 'Antigravity.exe');
    fs.mkdirSync(mockAgDir, { recursive: true });
    fs.writeFileSync(mockAgExe, 'MZ-mock-antigravity', 'utf8');

    // Seed legacy 2.1.0 / 2.2.0 / 2.2.1 standalone artifacts + independent upstream plugin + user personal files that MUST survive!
    const legacyStyleDir = path.join(localAppData, 'agy-claude-style');
    const legacyStudioDir = path.join(localAppData, 'agy-claude-studio');
    const upstreamStylePluginDir = path.join(userProfile, '.gemini', 'config', 'plugins', 'agy-claude-style');
    const upstreamStyleMarker = path.join(upstreamStylePluginDir, 'upstream-keep.txt');
    fs.mkdirSync(legacyStyleDir, { recursive: true });
    fs.mkdirSync(legacyStudioDir, { recursive: true });
    fs.mkdirSync(upstreamStylePluginDir, { recursive: true });
    fs.mkdirSync(startupDir, { recursive: true });
    fs.mkdirSync(startMenuDir, { recursive: true });
    fs.mkdirSync(desktopDir, { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'scripts', 'ops'), { recursive: true });
    fs.mkdirSync(path.dirname(hostConfigPath), { recursive: true });

    fs.writeFileSync(path.join(legacyStyleDir, 'config.json'), JSON.stringify({ palette: 'host', language: 'en' }), 'utf8');
    fs.writeFileSync(path.join(legacyStudioDir, 'config.json'), JSON.stringify({ palette: 'obsidian', language: 'zh-CN' }), 'utf8');
    fs.writeFileSync(
      path.join(upstreamStylePluginDir, 'plugin.json'),
      JSON.stringify({
        name: 'agy-claude-style',
        displayName: 'AGY Claude Style',
        version: '5.0.1',
        repository: 'https://github.com/0DNANCY/agy-claude-style',
      }),
      'utf8'
    );
    fs.writeFileSync(upstreamStyleMarker, 'must-not-delete-upstream-plugin', 'utf8');
    fs.writeFileSync(path.join(startupDir, 'AGY-Claude-Style.lnk'), 'legacy-startup', 'utf8');
    fs.writeFileSync(path.join(startupDir, 'Claude-Studio.lnk'), 'legacy-startup-2', 'utf8');
    fs.writeFileSync(path.join(desktopDir, 'Antigravity (AGY Claude Style).lnk'), 'legacy-desk', 'utf8');
    // User's personal Gemini.lnk must NEVER be touched!
    const userGeminiLnk = path.join(desktopDir, 'Gemini.lnk');
    fs.writeFileSync(userGeminiLnk, 'user-custom-gemini-shortcut', 'utf8');
    // User's existing notify.json and custom ops script must NEVER be overwritten or deleted!
    const userNotifyPath = path.join(pluginDataDir, 'notify.json');
    fs.writeFileSync(userNotifyPath, JSON.stringify({ serverchan: { sendKey: 'KEEP_ME_SECRET' } }), 'utf8');
    const customOpsScript = path.join(pluginDir, 'scripts', 'ops', 'custom-user-script.mjs');
    fs.writeFileSync(customOpsScript, 'export const keep = true;\n', 'utf8');
    const existingBundledOps = path.join(pluginDir, 'scripts', 'ops', 'check-repo-metrics.mjs');
    fs.writeFileSync(existingBundledOps, '// user-customized-ops-file\n', 'utf8');

    const oldScript = path.join(pluginDir, 'inject.sh');
    const original = '#!/usr/bin/env bash\n# Inject Claude Studio (agy-claude-studio) into Antigravity windows once.\ncd "$(dirname "$0")"\necho "Injecting Claude Studio (agy-claude-studio)..."\nnode inject.js\n';
    fs.writeFileSync(oldScript, original.replace(/\n/g, '\r\n'));
    const userScript = path.join(pluginDir, 'launch.bat');
    fs.writeFileSync(userScript, '@echo keep my launcher');

    // Existing host config with another plugin + legacy agy-claude-style
    fs.writeFileSync(
      hostConfigPath,
      JSON.stringify({
        theme: 'warm',
        plugins: {
          'usage-monitor': { enabled: true },
          'agy-claude-style': { enabled: true },
        },
      }, null, 2),
      'utf8'
    );

    const outStatus = path.join(workDir, 'status.json');
    const outInstall = path.join(workDir, 'install.json');
    const outUpgrade = path.join(workDir, 'upgrade.json');
    const outUninstall = path.join(workDir, 'uninstall.json');

    const testEnv = {
      AGY_CS_TEST_SYSTEM_ROOT: testSysRoot,
      AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: hostConfigPath,
    };

    const mockCdp = createMockCdpServer();

    try {
      const zipRes = buildPluginZip({ outputPath: pluginZip });
      assert.ok(fs.existsSync(pluginZip));
      assert.ok(zipRes.fileCount >= 30);

      // A release override differs from package.json and plugin.json inside this fixture.
      // Only the manifest at the root of AGY_PAYLOAD.zip contains this value.
      const installerVersion = '8.7.6-beta.5';
      const buildRes = buildInstaller({ outputPath: installerExe, version: installerVersion });
      assert.ok(fs.existsSync(installerExe));
      assert.ok(buildRes.sizeBytes > 150 * 1024);
      assert.equal(
        buildRes.iconSource,
        path.join(ROOT_DIR, 'assets', 'agy-gemini-clawd.ico'),
        'Installer uses Gemini x Clawd icon from assets/'
      );
      assert.equal(fs.existsSync(path.join(ROOT_DIR, 'companion')), false, 'Obsolete companion/ directory must not exist');

      // Exercise the shared version parser in the compiled assembly without touching HKCU.
      const probe = `
        $ErrorActionPreference = 'Stop'
        $setup = [Reflection.Assembly]::LoadFrom($env:AGY_TEST_SETUP)
        $core = $setup.GetType('AgyClaudeStudio.Installer.InstallerCore', $true)
        $readVersion = $core.GetMethod('ReadEmbeddedVersion', [Reflection.BindingFlags]'Static, NonPublic')
        # Ordinary framework assemblies contain no AGY_PAYLOAD.zip. No install or host mutation.
        if ($null -ne $readVersion.Invoke($null, @([string].Assembly))) {
          throw 'Missing embedded manifest must not authorize an upgrade'
        }
        $path = Join-Path $env:AGY_TEST_DIR 'manifest.json'
        foreach ($json in @('{}', '{"version":null}', '{"version":42}', '{"version":"  "}')) {
          [IO.File]::WriteAllText($path, $json)
          if ([AgyClaudeStudio.PluginManifest]::Load($env:AGY_TEST_DIR).Version -ne '0.0.0') {
            throw "Expected neutral version for $json"
          }
        }`;
      const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(probe, 'utf16le').toString('base64')], {
        env: { ...process.env, AGY_TEST_SETUP: installerExe, AGY_TEST_DIR: workDir }, windowsHide: true, timeout: 15000,
      });

      // 1) --status reports legacy installs and not yet installed
      await runExe(
        installerExe,
        ['--status', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outStatus],
        15000,
        testEnv
      );
      const st = JSON.parse(fs.readFileSync(outStatus, 'utf8'));
      assert.equal(st.installed, false);
      assert.equal(st.installerVersion, installerVersion, 'must read version from the EXE before extraction');
      assert.equal(st.installType, 'native-plugin');
      assert.equal(st.installDir, pluginDir);
      assert.equal(st.antigravityExe, mockAgExe);
      assert.equal(st.legacyInstalls.length, 2, 'only legacy standalone installs reported, not upstream agy-claude-style plugin');
      assert.equal(st.upstreamStylePluginEnabled, true, 'reports enabled upstream agy-claude-style plugin separately');

      // 2) Run --silent --desktop-shortcut install (full 3-safeguard flow)
      await runExe(
        installerExe,
        ['--silent', '--desktop-shortcut', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outInstall],
        20000,
        testEnv
      );
      const res1 = JSON.parse(fs.readFileSync(outInstall, 'utf8'));
      assert.equal(res1.ok, true);
      assert.equal(res1.installType, 'native-plugin');
      assert.equal(res1.installDir, pluginDir);
      assert.equal(res1.hostPluginEnabled, true);
      assert.equal(res1.preservedExistingConfig, true);
      assert.equal(res1.migratedConfigFrom, path.join(legacyStudioDir, 'config.json'));

      // Safeguard 1: Legacy standalone installs cleaned; independent upstream plugin, user configs & Gemini.lnk preserved!
      assert.equal(fs.existsSync(legacyStyleDir), false, 'v2.1.0 standalone dir removed');
      assert.equal(fs.existsSync(legacyStudioDir), false, 'v2.2.0/v2.2.1 standalone dir removed');
      assert.equal(fs.existsSync(upstreamStylePluginDir), true, 'upstream agy-claude-style plugin dir must NOT be deleted');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin', 'upstream plugin files untouched');
      assert.equal(res1.cleanedLegacyItems.includes('legacy-plugin:agy-claude-style'), false);
      assert.equal(fs.existsSync(path.join(startupDir, 'AGY-Claude-Style.lnk')), false);
      assert.equal(fs.existsSync(path.join(startupDir, 'Claude-Studio.lnk')), false);
      assert.equal(fs.existsSync(path.join(desktopDir, 'Antigravity (AGY Claude Style).lnk')), false);
      assert.equal(fs.readFileSync(userGeminiLnk, 'utf8'), 'user-custom-gemini-shortcut', 'User Gemini.lnk untouched');
      assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'config.json'), 'utf8')).palette, 'obsidian');
      assert.equal(JSON.parse(fs.readFileSync(userNotifyPath, 'utf8')).serverchan.sendKey, 'KEEP_ME_SECRET');
      assert.equal(fs.readFileSync(customOpsScript, 'utf8'), 'export const keep = true;\n');
      assert.equal(fs.readFileSync(existingBundledOps, 'utf8'), '// user-customized-ops-file\n');

      assert.equal(fs.existsSync(oldScript), false);
      assert.equal(fs.readFileSync(userScript, 'utf8'), '@echo keep my launcher');

      // Safeguard 2: Complete native plugin deployed & enabled in host config (without touching unrelated keys)
      assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
      assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8')).version, installerVersion);
      assert.ok(fs.existsSync(path.join(pluginDir, 'hooks.json')));
      assert.ok(fs.existsSync(path.join(pluginDir, 'sidecars', 'studio', 'main.mjs')));
      assert.ok(fs.existsSync(path.join(pluginDir, 'skills', 'studio-doctor', 'SKILL.md')));
      assert.ok(fs.existsSync(path.join(pluginDir, 'assets', 'agy-gemini-clawd.ico')));
      assert.equal(fs.existsSync(path.join(pluginDir, 'agy-claude-studio-watcher.exe')), false);
      assert.ok(fs.existsSync(uninstallerExe), 'Uninstaller copied outside pluginDir');

      const hostCfg = JSON.parse(fs.readFileSync(hostConfigPath, 'utf8'));
      assert.equal(hostCfg.theme, 'warm');
      assert.equal(hostCfg.plugins['usage-monitor'].enabled, true);
      assert.equal(hostCfg.plugins['agy-claude-studio'].enabled, true);
      assert.equal(hostCfg.plugins['agy-claude-style'].enabled, false);

      // Safeguard 3: Verified direct .lnk shortcuts with Gemini x Clawd icon
      const startMenuLnk = path.join(startMenuDir, 'Antigravity (Claude Studio).lnk');
      const desktopLnk = path.join(desktopDir, 'Antigravity (Claude Studio).lnk');
      assert.ok(fs.existsSync(startMenuLnk));
      assert.ok(fs.existsSync(desktopLnk));

      const expectedIcon = `${path.join(localAppData, 'agy-claude-studio-setup', 'agy-gemini-clawd.ico')},0`;
      for (const lnk of [startMenuLnk, desktopLnk]) {
        const meta = readLnkMetadata(lnk);
        assert.equal(meta.targetPath.toLowerCase(), mockAgExe.toLowerCase());
        assert.equal(meta.arguments, '--remote-debugging-port=0');
        assert.equal(meta.workingDirectory.toLowerCase(), mockAgDir.toLowerCase());
        assert.equal(meta.iconLocation.toLowerCase(), expectedIcon.toLowerCase());
      }

      fs.writeFileSync(oldScript, original);
      fs.writeFileSync(path.join(pluginDir, '.git'), 'gitdir: elsewhere');
      // 3) Re-install / upgrade preserves existing plugin_data/config.json
      fs.writeFileSync(path.join(pluginDataDir, 'config.json'), JSON.stringify({ palette: 'claude', language: 'ja' }), 'utf8');
      await runExe(
        installerExe,
        ['--silent', '--desktop-shortcut', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outUpgrade],
        20000,
        testEnv
      );
      const res2 = JSON.parse(fs.readFileSync(outUpgrade, 'utf8'));
      assert.equal(res2.ok, true);
      assert.equal(fs.readFileSync(oldScript, 'utf8'), original);
      assert.equal(res2.preservedExistingConfig, true);
      assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'config.json'), 'utf8')).language, 'ja');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin', 'upstream plugin survives upgrades too');

      // 3B) --status after install reports clean environment when upstream plugin is paused
      const outStatusAfter = path.join(workDir, 'status-after.json');
      await runExe(
        installerExe,
        ['--status', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outStatusAfter],
        15000,
        testEnv
      );
      const stAfter = JSON.parse(fs.readFileSync(outStatusAfter, 'utf8'));
      assert.equal(stAfter.installed, true);
      assert.equal(stAfter.legacyInstalls.length, 0);
      assert.equal(stAfter.upstreamStylePluginEnabled, false);

      // 3C) Reject --install-dir targeting the independent upstream agy-claude-style plugin on both install and uninstall
      const outRejectInstall = path.join(workDir, 'reject-install.json');
      const outRejectUninstall = path.join(workDir, 'reject-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--install-dir', upstreamStylePluginDir, '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outRejectInstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outRejectInstall, 'utf8')).ok, false);
      assert.equal(JSON.parse(fs.readFileSync(path.join(upstreamStylePluginDir, 'plugin.json'), 'utf8')).version, '5.0.1');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin');

      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--install-dir', upstreamStylePluginDir, '--cdp-port', '1', '--out', outRejectUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outRejectUninstall, 'utf8')).ok, false);
      assert.equal(JSON.parse(fs.readFileSync(path.join(upstreamStylePluginDir, 'plugin.json'), 'utf8')).version, '5.0.1');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin');

      // Also reject a parent directory (e.g. ~/.gemini/config/plugins) that contains the upstream plugin
      const pluginsParentDir = path.dirname(upstreamStylePluginDir);
      const outRejectParentUninstall = path.join(workDir, 'reject-parent-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--install-dir', pluginsParentDir, '--cdp-port', '1', '--out', outRejectParentUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outRejectParentUninstall, 'utf8')).ok, false);
      assert.equal(fs.existsSync(pluginDir), true, 'Studio plugin dir untouched when parent uninstall rejected');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin', 'Upstream plugin untouched when parent uninstall rejected');

      // 4) --uninstall from copied uninstaller restores CDP pages, disables host plugin, removes pluginDir & shortcuts, preserves plugin_data!
      const port = await mockCdp.start();
      await runExe(
        uninstallerExe,
        ['--uninstall', '--silent', '--cdp-port', String(port), '--out', outUninstall],
        20000,
        testEnv
      );
      const res3 = JSON.parse(fs.readFileSync(outUninstall, 'utf8'));
      assert.equal(res3.ok, true);
      assert.equal(res3.selfDeleteScheduled, true);
      assert.deepEqual(res3.injectedPages, ['Antigravity']);
      assert.equal(mockCdp.getLastRemovedExpr(), cdp.REMOVE_EXPRESSION);
      assert.equal(fs.existsSync(pluginDir), false);
      assert.equal(fs.existsSync(startMenuLnk), false);
      assert.equal(fs.existsSync(desktopLnk), false);
      assert.equal(fs.readFileSync(userGeminiLnk, 'utf8'), 'user-custom-gemini-shortcut', 'Uninstall keeps user Gemini.lnk');
      assert.equal(JSON.parse(fs.readFileSync(hostConfigPath, 'utf8')).plugins['agy-claude-studio'].enabled, false);
      assert.equal(JSON.parse(fs.readFileSync(userNotifyPath, 'utf8')).serverchan.sendKey, 'KEEP_ME_SECRET', 'Uninstall preserves plugin_data');
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin', 'Uninstall preserves upstream plugin');

      await waitFor(() => (!fs.existsSync(path.dirname(uninstallerExe)) ? true : null), 8000, 150);

      // 5) Stale config entry without upstream directory: --status and install stay consistent (no silent mutation)
      const upstreamBackupDir = `${upstreamStylePluginDir}.bak`;
      fs.renameSync(upstreamStylePluginDir, upstreamBackupDir);
      const staleHostCfg = JSON.parse(fs.readFileSync(hostConfigPath, 'utf8'));
      staleHostCfg.plugins['agy-claude-style'] = { enabled: true };
      fs.writeFileSync(hostConfigPath, JSON.stringify(staleHostCfg, null, 2), 'utf8');

      const outStaleStatus = path.join(workDir, 'status-stale.json');
      await runExe(
        installerExe,
        ['--status', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outStaleStatus],
        15000,
        testEnv
      );
      assert.equal(JSON.parse(fs.readFileSync(outStaleStatus, 'utf8')).upstreamStylePluginEnabled, false);

      const outStaleInstall = path.join(workDir, 'install-stale.json');
      await runExe(
        installerExe,
        ['--silent', '--no-autostart', '--antigravity-exe', mockAgExe, '--cdp-port', '1', '--out', outStaleInstall],
        20000,
        testEnv
      );
      assert.equal(JSON.parse(fs.readFileSync(outStaleInstall, 'utf8')).ok, true);
      assert.equal(
        JSON.parse(fs.readFileSync(hostConfigPath, 'utf8')).plugins['agy-claude-style'].enabled,
        true,
        'Absent upstream plugin directory must not cause silent config flip'
      );

      // 6) Uninstalling Studio while upstream agy-claude-style is enabled (even if both are enabled) skips live CDP teardown
      fs.renameSync(upstreamBackupDir, upstreamStylePluginDir);
      const upstreamActiveCfg = JSON.parse(fs.readFileSync(hostConfigPath, 'utf8'));
      upstreamActiveCfg.plugins['agy-claude-studio'] = { enabled: true };
      upstreamActiveCfg.plugins['agy-claude-style'] = { enabled: true };
      fs.writeFileSync(hostConfigPath, JSON.stringify(upstreamActiveCfg, null, 2), 'utf8');

      const outUpstreamActiveUninstall = path.join(workDir, 'uninstall-upstream-active.json');
      await runExe(
        installerExe,
        ['--uninstall', '--silent', '--no-autostart', '--cdp-port', String(port), '--out', outUpstreamActiveUninstall],
        20000,
        testEnv
      );
      const resUpstreamActive = JSON.parse(fs.readFileSync(outUpstreamActiveUninstall, 'utf8'));
      assert.equal(resUpstreamActive.ok, true);
      assert.deepEqual(resUpstreamActive.injectedPages, [], 'Skip live CDP teardown when upstream plugin is enabled');
      assert.equal(fs.existsSync(pluginDir), false);
      assert.equal(fs.readFileSync(upstreamStyleMarker, 'utf8'), 'must-not-delete-upstream-plugin');
      assert.equal(JSON.parse(fs.readFileSync(hostConfigPath, 'utf8')).plugins['agy-claude-studio'].enabled, false);
      assert.equal(JSON.parse(fs.readFileSync(hostConfigPath, 'utf8')).plugins['agy-claude-style'].enabled, true);
    } finally {
      try { await mockCdp.close(); } catch {}
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }
);

test(
  'Windows file actions marshal shell callbacks from MTA to STA',
  { skip: process.platform !== 'win32' ? 'Windows-only C# 5 file action probe' : false },
  () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-file-action-')));
    try {
      const probe = path.join(dir, 'RevealProbe.cs');
      const exe = path.join(dir, 'RevealProbe.exe');
      fs.writeFileSync(probe, `
using System;
using System.Threading;
using AgyClaudeStudio;
class RevealProbe {
    [MTAThread]
    public static int Main() {
        if (Thread.CurrentThread.GetApartmentState() != ApartmentState.MTA) return 1;
        return WindowsFileAction.RunInSta(delegate {
            return Thread.CurrentThread.GetApartmentState() == ApartmentState.STA;
        }) ? 0 : 1;
    }
}`, 'utf8');
      execFileSync(findCsc(), ['/nologo', '/langversion:5', '/codepage:65001', `/out:${exe}`,
        path.join(ROOT_DIR, 'scripts', 'WindowsFileAction.cs'), probe], { stdio: 'inherit' });
      execFileSync(exe, [], { timeout: 15000, windowsHide: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test(
  'Windows installer enforces Studio ownership, blocks junction traversal, and reports partial failures honestly',
  { skip: process.platform !== 'win32' ? 'Windows-only installer safety regression test' : false },
  async () => {
    const workDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-safety-e2e-')));
    const testSysRoot = path.join(workDir, 'sysroot');
    const installerExe = path.join(workDir, 'installer.exe');

    const userProfile = path.join(testSysRoot, 'UserProfile');
    const pluginDataDir = path.join(userProfile, '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
    const upstreamStylePluginDir = path.join(userProfile, '.gemini', 'config', 'plugins', 'agy-claude-style');
    const hostConfigPath = path.join(userProfile, '.gemini', 'config', 'config.json');

    const testEnv = {
      AGY_CS_TEST_SYSTEM_ROOT: testSysRoot,
      AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: hostConfigPath,
    };

    const cleanupJunctions = [];
    let lockHolder = null;

    try {
      fs.mkdirSync(pluginDataDir, { recursive: true });
      fs.mkdirSync(upstreamStylePluginDir, { recursive: true });
      fs.mkdirSync(path.dirname(hostConfigPath), { recursive: true });

      const notifySentinel = path.join(pluginDataDir, 'notify.json');
      fs.writeFileSync(notifySentinel, JSON.stringify({ keep: 'plugin-data-secret' }), 'utf8');
      fs.writeFileSync(
        path.join(upstreamStylePluginDir, 'plugin.json'),
        JSON.stringify({ name: 'agy-claude-style', version: '5.0.1' }),
        'utf8'
      );
      fs.writeFileSync(
        hostConfigPath,
        JSON.stringify({ plugins: { 'agy-claude-style': { enabled: true } } }, null, 2),
        'utf8'
      );

      buildInstaller({ outputPath: installerExe, version: '8.7.6-safety.1' });

      // 1) P1-01: Installing into or uninstalling an existing non-empty non-Studio directory must be rejected BEFORE any write or deletion
      const unrelatedDir = path.join(workDir, 'unrelated-workspace');
      const unrelatedSentinel = path.join(unrelatedDir, 'important.txt');
      fs.mkdirSync(unrelatedDir, { recursive: true });
      fs.writeFileSync(unrelatedSentinel, 'do-not-delete-me', 'utf8');
      const outUnrelatedInstall = path.join(workDir, 'out-unrelated-install.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', unrelatedDir, '--cdp-port', '1', '--out', outUnrelatedInstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      const resUnrelatedInstall = JSON.parse(fs.readFileSync(outUnrelatedInstall, 'utf8'));
      assert.equal(resUnrelatedInstall.ok, false);
      assert.ok(resUnrelatedInstall.error && resUnrelatedInstall.error.includes('Claude Studio'));
      assert.equal(fs.existsSync(path.join(unrelatedDir, 'plugin.json')), false, 'Refused install must not write plugin.json into non-empty unrelated dir');
      assert.equal(fs.readFileSync(unrelatedSentinel, 'utf8'), 'do-not-delete-me');

      const outUnrelatedUninstall = path.join(workDir, 'out-unrelated-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', unrelatedDir, '--cdp-port', '1', '--out', outUnrelatedUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      const resUnrelated = JSON.parse(fs.readFileSync(outUnrelatedUninstall, 'utf8'));
      assert.equal(resUnrelated.ok, false);
      assert.ok(resUnrelated.error && resUnrelated.error.includes('Claude Studio'));
      assert.equal(fs.readFileSync(unrelatedSentinel, 'utf8'), 'do-not-delete-me');

      // Foreign plugin.json directory must be rejected on both install and uninstall
      const foreignPluginDir = path.join(workDir, 'foreign-plugin');
      const foreignSentinel = path.join(foreignPluginDir, 'keep.txt');
      fs.mkdirSync(foreignPluginDir, { recursive: true });
      fs.writeFileSync(path.join(foreignPluginDir, 'plugin.json'), JSON.stringify({ name: 'some-other-plugin' }), 'utf8');
      fs.writeFileSync(foreignSentinel, 'foreign-plugin-file', 'utf8');
      const outForeignInstall = path.join(workDir, 'out-foreign-install.json');
      const outForeignUninstall = path.join(workDir, 'out-foreign-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', foreignPluginDir, '--cdp-port', '1', '--out', outForeignInstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outForeignInstall, 'utf8')).ok, false);
      assert.equal(fs.readFileSync(foreignSentinel, 'utf8'), 'foreign-plugin-file');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', foreignPluginDir, '--cdp-port', '1', '--out', outForeignUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outForeignUninstall, 'utf8')).ok, false);
      assert.equal(fs.readFileSync(foreignSentinel, 'utf8'), 'foreign-plugin-file');

      // 2) P1-01: Uninstalling or installing into plugin_data must be rejected
      const outPluginDataUninstall = path.join(workDir, 'out-plugindata-uninstall.json');
      const outPluginDataInstall = path.join(workDir, 'out-plugindata-install.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', pluginDataDir, '--cdp-port', '1', '--out', outPluginDataUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outPluginDataUninstall, 'utf8')).ok, false);
      assert.equal(JSON.parse(fs.readFileSync(notifySentinel, 'utf8')).keep, 'plugin-data-secret');

      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', pluginDataDir, '--cdp-port', '1', '--out', outPluginDataInstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outPluginDataInstall, 'utf8')).ok, false);
      assert.equal(JSON.parse(fs.readFileSync(notifySentinel, 'utf8')).keep, 'plugin-data-secret');

      // Non-existent safe installDir is allowed during uninstall (e.g. user already deleted folder)
      const missingStudioDir = path.join(workDir, 'already-deleted-studio');
      const outMissingUninstall = path.join(workDir, 'out-missing-uninstall.json');
      await runExe(
        installerExe,
        ['--uninstall', '--silent', '--no-autostart', '--install-dir', missingStudioDir, '--cdp-port', '1', '--out', outMissingUninstall],
        15000,
        testEnv
      );
      assert.equal(JSON.parse(fs.readFileSync(outMissingUninstall, 'utf8')).ok, true);

      // 3) P1-02: Internal directory junction inside installDir must be rejected BEFORE any write
      const externalTargetDir = path.join(workDir, 'external-target');
      const externalSentinel = path.join(externalTargetDir, 'cdp.js');
      fs.mkdirSync(externalTargetDir, { recursive: true });
      fs.writeFileSync(externalSentinel, 'external-sentinel-untouched', 'utf8');

      const junctionHostDir = path.join(workDir, 'studio-with-internal-junction');
      fs.mkdirSync(junctionHostDir, { recursive: true });
      const internalSrcJunction = path.join(junctionHostDir, 'src');
      fs.symlinkSync(externalTargetDir, internalSrcJunction, 'junction');
      cleanupJunctions.push(internalSrcJunction);

      const outInternalJunction = path.join(workDir, 'out-internal-junction.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', junctionHostDir, '--cdp-port', '1', '--out', outInternalJunction],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outInternalJunction, 'utf8')).ok, false);
      assert.equal(fs.readFileSync(externalSentinel, 'utf8'), 'external-sentinel-untouched', 'External file behind junction must remain untouched');
      assert.equal(fs.existsSync(path.join(junctionHostDir, 'plugin.json')), false, 'Pre-validation must abort before writing any payload file');

      // Root directory junction must be rejected on both install and uninstall
      const rootJunction = path.join(workDir, 'studio-root-junction');
      fs.symlinkSync(externalTargetDir, rootJunction, 'junction');
      cleanupJunctions.push(rootJunction);
      const outRootJunctionInstall = path.join(workDir, 'out-root-junction-install.json');
      const outRootJunctionUninstall = path.join(workDir, 'out-root-junction-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', rootJunction, '--cdp-port', '1', '--out', outRootJunctionInstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outRootJunctionInstall, 'utf8')).ok, false);
      assert.equal(fs.readFileSync(externalSentinel, 'utf8'), 'external-sentinel-untouched');

      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', rootJunction, '--cdp-port', '1', '--out', outRootJunctionUninstall],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outRootJunctionUninstall, 'utf8')).ok, false);
      assert.equal(fs.readFileSync(externalSentinel, 'utf8'), 'external-sentinel-untouched');

      // Ancestor junction aliasing upstream agy-claude-style must be caught via canonical path resolution
      const upstreamAliasJunction = path.join(workDir, 'upstream-alias');
      fs.symlinkSync(upstreamStylePluginDir, upstreamAliasJunction, 'junction');
      cleanupJunctions.push(upstreamAliasJunction);
      const outAncestorAlias = path.join(workDir, 'out-ancestor-alias.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', path.join(upstreamAliasJunction, 'sub'), '--cdp-port', '1', '--out', outAncestorAlias],
          15000,
          testEnv
        ),
        /exited with code 1/
      );
      assert.equal(JSON.parse(fs.readFileSync(outAncestorAlias, 'utf8')).ok, false);
      assert.equal(fs.existsSync(path.join(upstreamStylePluginDir, 'sub')), false);

      // 4) P2-06: Host config update failure on install & uninstall reports ok:false honestly
      const customStudioDir = path.join(workDir, 'custom-studio-install');
      fs.writeFileSync(hostConfigPath, '{corrupted-host-config', 'utf8');
      const outCorruptInstall = path.join(workDir, 'out-corrupt-install.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', outCorruptInstall],
          20000,
          testEnv
        ),
        /exited with code 1/
      );
      const resCorruptInstall = JSON.parse(fs.readFileSync(outCorruptInstall, 'utf8'));
      assert.equal(resCorruptInstall.ok, false);
      assert.equal(resCorruptInstall.hostPluginEnabled, false);
      assert.ok(resCorruptInstall.error && resCorruptInstall.error.includes('config.json'));
      assert.equal(fs.readFileSync(hostConfigPath, 'utf8'), '{corrupted-host-config', 'Corrupt host config preserved untouched');

      // Restore valid host config and confirm clean install succeeds
      fs.writeFileSync(hostConfigPath, JSON.stringify({ plugins: {} }, null, 2), 'utf8');
      const outCleanInstall = path.join(workDir, 'out-clean-install.json');
      await runExe(
        installerExe,
        ['--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', outCleanInstall],
        20000,
        testEnv
      );
      const resCleanInstall = JSON.parse(fs.readFileSync(outCleanInstall, 'utf8'));
      assert.equal(resCleanInstall.ok, true);
      assert.equal(resCleanInstall.hostPluginEnabled, true);

      // Uninstall with a directory lock (child process cwd inside customStudioDir) must report ok:false
      // instead of swallowing Directory.Delete failure
      lockHolder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
        cwd: customStudioDir,
        stdio: 'ignore',
        windowsHide: true,
      });
      await new Promise((r) => setTimeout(r, 250));
      const outLockedUninstall = path.join(workDir, 'out-locked-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', outLockedUninstall],
          20000,
          testEnv
        ),
        /exited with code 1/
      );
      const resLockedUninstall = JSON.parse(fs.readFileSync(outLockedUninstall, 'utf8'));
      assert.equal(resLockedUninstall.ok, false);
      assert.ok(resLockedUninstall.error && resLockedUninstall.error.includes('插件目录'));
      assert.equal(fs.existsSync(customStudioDir), true);

      try { lockHolder.kill(); } catch {}
      await new Promise((resolve) => {
        lockHolder.once('exit', resolve);
        setTimeout(resolve, 2000);
      });
      lockHolder = null;

      assert.equal(fs.existsSync(path.join(customStudioDir, 'plugin.json')), false);
      const unrelated = path.join(customStudioDir, 'unrelated.txt');
      fs.writeFileSync(unrelated, 'keep');
      const retryOut = path.join(workDir, 'out-retry.json');
      await assert.rejects(runExe(installerExe,
        ['--uninstall', '--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', retryOut],
        20000, testEnv));
      assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep');
      fs.unlinkSync(unrelated);
      await runExe(installerExe,
        ['--uninstall', '--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', retryOut],
        20000, testEnv);
      assert.equal(JSON.parse(fs.readFileSync(retryOut, 'utf8')).ok, true);
      assert.equal(fs.existsSync(customStudioDir), false);

      // Re-install so plugin.json exists cleanly, then verify uninstall with corrupted host config reports ok:false
      await runExe(
        installerExe,
        ['--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', outCleanInstall],
        20000,
        testEnv
      );
      fs.writeFileSync(hostConfigPath, '{corrupted-again', 'utf8');
      const outCorruptUninstall = path.join(workDir, 'out-corrupt-uninstall.json');
      await assert.rejects(
        () => runExe(
          installerExe,
          ['--uninstall', '--silent', '--no-autostart', '--install-dir', customStudioDir, '--cdp-port', '1', '--out', outCorruptUninstall],
          20000,
          testEnv
        ),
        /exited with code 1/
      );
      const resCorruptUninstall = JSON.parse(fs.readFileSync(outCorruptUninstall, 'utf8'));
      assert.equal(resCorruptUninstall.ok, false);
      assert.ok(resCorruptUninstall.error && resCorruptUninstall.error.includes('config.json'));
    } finally {
      if (lockHolder) {
        try { lockHolder.kill(); } catch {}
      }
      for (const j of cleanupJunctions) {
        try { fs.unlinkSync(j); } catch {}
      }
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }
);

test(
  'Windows installer blocks NTFS hardlink overwrites, pre-stages upgrades with rollback on failure, and preserves scripts/ops/*',
  { skip: process.platform !== 'win32' ? 'Windows-only NTFS hardlink & staging regression test' : false },
  async () => {
    const workDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-hardlink-stage-')));
    const testSysRoot = path.join(workDir, 'sysroot');
    const installerV1 = path.join(workDir, 'installer-v1.exe');
    const installerV2 = path.join(workDir, 'installer-v2.exe');

    const userProfile = path.join(testSysRoot, 'UserProfile');
    const hostConfigPath = path.join(userProfile, '.gemini', 'config', 'config.json');
    const installParent = path.join(workDir, 'plugins-root');
    const installDir = path.join(installParent, 'agy-claude-studio');

    const testEnv = {
      AGY_CS_TEST_SYSTEM_ROOT: testSysRoot,
      AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: hostConfigPath,
    };

    const assertNoTempArtifacts = () => {
      for (const dir of [installParent, installDir, path.join(installDir, 'src')]) {
        if (!fs.existsSync(dir)) continue;
        for (const name of fs.readdirSync(dir)) {
          assert.equal(
            name.startsWith('.agy-cs-stage-') || name.startsWith('.agy-cs-backup-') || name.startsWith('.agy-cs-tmp-'),
            false,
            `Unexpected leftover installer temp artifact in ${dir}: ${name}`
          );
        }
      }
    };

    let fileLockProc = null;

    try {
      fs.mkdirSync(path.dirname(hostConfigPath), { recursive: true });
      fs.mkdirSync(installParent, { recursive: true });
      fs.writeFileSync(hostConfigPath, JSON.stringify({ plugins: {} }, null, 2), 'utf8');

      buildInstaller({ outputPath: installerV1, version: '8.7.6-v1.0' });
      buildInstaller({ outputPath: installerV2, version: '8.7.6-v2.0' });

      // 1) Initial clean install (v1)
      const outV1 = path.join(workDir, 'out-v1.json');
      await runExe(
        installerV1,
        ['--silent', '--no-autostart', '--install-dir', installDir, '--cdp-port', '1', '--out', outV1],
        20000,
        testEnv
      );
      assert.equal(JSON.parse(fs.readFileSync(outV1, 'utf8')).ok, true);
      assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8')).version, '8.7.6-v1.0');
      assertNoTempArtifacts();

      // Seed user custom ops script & user-edited bundled ops script
      const customOpsPath = path.join(installDir, 'scripts', 'ops', 'my-custom-ops.mjs');
      const editedBundledOpsPath = path.join(installDir, 'scripts', 'ops', 'check-repo-metrics.mjs');
      fs.mkdirSync(path.dirname(customOpsPath), { recursive: true });
      fs.writeFileSync(customOpsPath, '// user-only custom ops script\nexport const custom = 42;\n', 'utf8');
      fs.writeFileSync(editedBundledOpsPath, '// user-edited bundled ops script\n', 'utf8');

      // 2) Astra P2-08: Real NTFS hardlink inside installDir pointing to outside canary file MUST be refused!
      const outsideCanary = path.join(workDir, 'outside-canary.txt');
      const canaryText = 'OUTSIDE_CANARY_MUST_STAY_100PCT_UNTOUCHED';
      fs.writeFileSync(outsideCanary, canaryText, 'utf8');

      const targetCdpPath = path.join(installDir, 'src', 'cdp.js');
      const originalCdpContent = fs.readFileSync(targetCdpPath, 'utf8');
      fs.unlinkSync(targetCdpPath);
      fs.linkSync(outsideCanary, targetCdpPath);
      assert.equal(fs.statSync(outsideCanary).nlink, 2, 'Canary file must have NTFS hardlink count = 2');

      const outHardlinkReject = path.join(workDir, 'out-hardlink-reject.json');
      await assert.rejects(
        () => runExe(
          installerV2,
          ['--silent', '--no-autostart', '--install-dir', installDir, '--cdp-port', '1', '--out', outHardlinkReject],
          20000,
          testEnv
        ),
        /exited with code 1/
      );
      const resHardlink = JSON.parse(fs.readFileSync(outHardlinkReject, 'utf8'));
      assert.equal(resHardlink.ok, false);
      assert.ok(
        resHardlink.error && resHardlink.error.includes('硬链接') && resHardlink.error.includes('2'),
        `Expected NTFS hardlink error message, got: ${resHardlink.error}`
      );
      assert.equal(fs.readFileSync(outsideCanary, 'utf8'), canaryText, 'Outside canary file MUST remain untouched');
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8')).version,
        '8.7.6-v1.0',
        'Existing install manifest must remain untouched when hardlink check fails'
      );
      assert.equal(fs.readFileSync(customOpsPath, 'utf8'), '// user-only custom ops script\nexport const custom = 42;\n');
      assert.equal(fs.readFileSync(editedBundledOpsPath, 'utf8'), '// user-edited bundled ops script\n');
      assertNoTempArtifacts();

      // Restore normal single-link file for subsequent staging tests
      fs.unlinkSync(targetCdpPath);
      fs.writeFileSync(targetCdpPath, originalCdpContent, 'utf8');
      assert.equal(fs.statSync(outsideCanary).nlink, 1);

      // 3) Staging validation failure (incomplete archive missing sidecars/studio/main.mjs) & path traversal rejection
      //    Both must fail in staging BEFORE modifying installDir and leave zero temp staging directories.
      const incompleteZipPath = path.join(workDir, 'incomplete-payload.zip');
      fs.writeFileSync(
        incompleteZipPath,
        buildZip([
          { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '9.9.9-bad' }), 'utf8') },
          { name: 'plugin.json', data: Buffer.from(JSON.stringify({ name: 'agy-claude-studio', version: '9.9.9-bad' }), 'utf8') },
          { name: 'src/cdp.js', data: Buffer.from('// SHOULD NOT BE DEPLOYED\n', 'utf8') },
          { name: 'src/ui-runtime.js', data: Buffer.from('// SHOULD NOT BE DEPLOYED\n', 'utf8') },
          { name: 'src/style.css', data: Buffer.from('/* SHOULD NOT BE DEPLOYED */\n', 'utf8') },
          // Deliberately missing sidecars/studio/main.mjs!
        ])
      );

      const traversalZipPath = path.join(workDir, 'traversal-payload.zip');
      fs.writeFileSync(
        traversalZipPath,
        buildZip([
          { name: '../outside-escape.txt', data: Buffer.from('ESCAPED', 'utf8') },
          { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '9.9.9-trav' }), 'utf8') },
        ])
      );

      const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const stagingProbe = `
        $ErrorActionPreference = 'Stop'
        $setup = [Reflection.Assembly]::LoadFrom($env:AGY_TEST_SETUP)
        $core = $setup.GetType('AgyClaudeStudio.Installer.InstallerCore', $true)
        $deploy = $core.GetMethod('ExtractAndDeployArchiveStream', [Reflection.BindingFlags]'Static, NonPublic', $null, @([IO.Stream], [string]), $null)

        function Invoke-ZipExpectFail([string]$zipPath, [string]$expectedSubstr) {
          $fs = [IO.File]::OpenRead($zipPath)
          try {
            $caught = $false
            try {
              [void]$deploy.Invoke($null, @($fs, $env:AGY_TEST_INSTALL_DIR))
            } catch {
              $caught = $true
              $ex = $_.Exception
              while ($null -ne $ex.InnerException) { $ex = $ex.InnerException }
              $msg = [string]$ex.Message
              if ($msg -notlike "*$expectedSubstr*") {
                throw ("Unexpected error for " + $zipPath + ": " + $msg)
              }
            }
            if (-not $caught) {
              throw ("Expected ExtractAndDeployArchiveStream to fail for " + $zipPath)
            }
          } finally {
            $fs.Dispose()
          }
        }

        Invoke-ZipExpectFail $env:AGY_INCOMPLETE_ZIP 'sidecars\\studio\\main.mjs'
        Invoke-ZipExpectFail $env:AGY_TRAVERSAL_ZIP '非法压缩包路径'
      `;
      execFileSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(stagingProbe, 'utf16le').toString('base64')],
        {
          windowsHide: true,
          timeout: 15000,
          env: {
            ...process.env,
            AGY_TEST_SETUP: installerV2,
            AGY_TEST_INSTALL_DIR: installDir,
            AGY_INCOMPLETE_ZIP: incompleteZipPath,
            AGY_TRAVERSAL_ZIP: traversalZipPath,
          },
        }
      );

      assert.equal(fs.existsSync(path.join(installParent, 'outside-escape.txt')), false, 'Traversal entry must never escape');
      assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8')).version, '8.7.6-v1.0');
      assert.equal(fs.readFileSync(targetCdpPath, 'utf8'), originalCdpContent);
      assert.equal(fs.readFileSync(customOpsPath, 'utf8'), '// user-only custom ops script\nexport const custom = 42;\n');
      assert.equal(fs.readFileSync(editedBundledOpsPath, 'utf8'), '// user-edited bundled ops script\n');
      assertNoTempArtifacts();

      // 4) Mid-deploy rollback test + P1-2 legacy preservation on deploy failure:
      //    Seed legacy standalone dirs, mark plugin.json (first archive entry) with a v1 sentinel,
      //    and exclusively lock src/ui-runtime.js (later entry) while upgrading v1 -> v2.
      //    plugin.json gets replaced mid-deploy and MUST roll back to its exact v1 sentinel,
      //    AND legacy standalone dirs MUST remain intact until deploy succeeds!
      const localAppData = path.join(testSysRoot, 'LocalAppData');
      const legacyStudioDir = path.join(localAppData, 'agy-claude-studio');
      const legacyStyleDir = path.join(localAppData, 'agy-claude-style');
      const legacyStudioMarker = path.join(legacyStudioDir, 'legacy-keep.txt');
      const legacyStyleMarker = path.join(legacyStyleDir, 'legacy-style-keep.txt');
      fs.mkdirSync(legacyStudioDir, { recursive: true });
      fs.mkdirSync(legacyStyleDir, { recursive: true });
      fs.writeFileSync(legacyStudioMarker, 'must-survive-failed-deploy', 'utf8');
      fs.writeFileSync(legacyStyleMarker, 'must-survive-failed-deploy-style', 'utf8');

      const pluginJsonPath = path.join(installDir, 'plugin.json');
      const v1PluginJson = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
      v1PluginJson.version = '8.7.6-v1.0-sentinel';
      fs.writeFileSync(pluginJsonPath, JSON.stringify(v1PluginJson, null, 2), 'utf8');

      const lockReadyFile = path.join(workDir, 'lock-ready.txt');
      const lockedTargetFile = path.join(installDir, 'src', 'ui-runtime.js');
      const lockScript = `
        $fs = [IO.File]::Open($env:AGY_LOCK_FILE, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        try {
          [IO.File]::WriteAllText($env:AGY_LOCK_READY, 'locked')
          Start-Sleep -Seconds 30
        } finally {
          $fs.Dispose()
        }
      `;
      fileLockProc = spawn(
        powershell,
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(lockScript, 'utf16le').toString('base64')],
        {
          stdio: 'ignore',
          windowsHide: true,
          env: {
            ...process.env,
            AGY_LOCK_FILE: lockedTargetFile,
            AGY_LOCK_READY: lockReadyFile,
          },
        }
      );
      await waitFor(() => (fs.existsSync(lockReadyFile) ? true : null), 8000, 80);

      const outMidFail = path.join(workDir, 'out-mid-fail.json');
      await assert.rejects(
        () => runExe(
          installerV2,
          ['--silent', '--no-autostart', '--install-dir', installDir, '--cdp-port', '1', '--out', outMidFail],
          20000,
          testEnv
        ),
        /exited with code 1/
      );
      const resMidFail = JSON.parse(fs.readFileSync(outMidFail, 'utf8'));
      assert.equal(resMidFail.ok, false);
      // Verify rollback restored already-deployed plugin.json, preserved manifest.json & scripts/ops/*,
      // AND kept legacy standalone directories intact (P1-2)!
      assert.equal(
        JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8')).version,
        '8.7.6-v1.0-sentinel',
        'Mid-deploy failure must roll back already-overwritten plugin.json to its exact pre-upgrade sentinel'
      );
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8')).version,
        '8.7.6-v1.0',
        'Mid-deploy failure must leave manifest.json at v1'
      );
      assert.equal(fs.readFileSync(legacyStudioMarker, 'utf8'), 'must-survive-failed-deploy', 'Legacy studio dir must stay intact when deploy fails');
      assert.equal(fs.readFileSync(legacyStyleMarker, 'utf8'), 'must-survive-failed-deploy-style', 'Legacy style dir must stay intact when deploy fails');
      assert.equal(fs.readFileSync(customOpsPath, 'utf8'), '// user-only custom ops script\nexport const custom = 42;\n');
      assert.equal(fs.readFileSync(editedBundledOpsPath, 'utf8'), '// user-edited bundled ops script\n');
      assertNoTempArtifacts();

      // Release file lock
      try { fileLockProc.kill(); } catch {}
      await new Promise((resolve) => {
        fileLockProc.once('exit', resolve);
        setTimeout(resolve, 2000);
      });
      fileLockProc = null;

      // 5) Clean staged upgrade v1 -> v2 succeeds, cleans legacy dirs AFTER deploy, and preserves scripts/ops/*
      const outV2 = path.join(workDir, 'out-v2.json');
      await runExe(
        installerV2,
        ['--silent', '--no-autostart', '--install-dir', installDir, '--cdp-port', '1', '--out', outV2],
        20000,
        testEnv
      );
      assert.equal(JSON.parse(fs.readFileSync(outV2, 'utf8')).ok, true);
      assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8')).version, '8.7.6-v2.0');
      assert.equal(fs.existsSync(legacyStudioDir), false, 'Legacy studio dir should be cleaned after deploy succeeds');
      assert.equal(fs.existsSync(legacyStyleDir), false, 'Legacy style dir should be cleaned after deploy succeeds');
      assert.equal(fs.readFileSync(customOpsPath, 'utf8'), '// user-only custom ops script\nexport const custom = 42;\n');
      assert.equal(fs.readFileSync(editedBundledOpsPath, 'utf8'), '// user-edited bundled ops script\n');
      assertNoTempArtifacts();

      // 6) P2-4 + P1-1 + P2-7 compiled-assembly regression probes:
      //    (a) Untouched bundled scripts/ops/* upgrades v1 -> v2 while user-edited & user-created scripts stay preserved.
      //    (b) Secondary rollback failure preserves backupDir and reports its exact path in thrown error.
      //    (c) Failed fresh install removes newly created empty root and nested parent directories.
      const opsInstallDir = path.join(workDir, 'ops-upgrade-test');
      const v1OpsZip = path.join(workDir, 'ops-v1.zip');
      const v2OpsZip = path.join(workDir, 'ops-v2.zip');
      const makeCoreEntries = (ver, untouchedOpsBody, editedOpsBody) => [
        { name: 'plugin.json', data: Buffer.from(JSON.stringify({ name: 'agy-claude-studio', version: ver }), 'utf8') },
        { name: 'src/cdp.js', data: Buffer.from(`// cdp ${ver}\n`, 'utf8') },
        { name: 'src/ui-runtime.js', data: Buffer.from(`// ui-runtime ${ver}\n`, 'utf8') },
        { name: 'src/style.css', data: Buffer.from(`/* style ${ver} */\n`, 'utf8') },
        { name: 'sidecars/studio/main.mjs', data: Buffer.from(`// sidecar ${ver}\n`, 'utf8') },
        { name: 'scripts/ops/bundled-untouched.mjs', data: Buffer.from(untouchedOpsBody, 'utf8') },
        { name: 'scripts/ops/bundled-edited.mjs', data: Buffer.from(editedOpsBody, 'utf8') },
        { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: ver }), 'utf8') },
      ];
      fs.writeFileSync(v1OpsZip, buildZip(makeCoreEntries('1.0.0', '// v1-untouched-bundled\n', '// v1-editable-bundled\n')));
      fs.writeFileSync(v2OpsZip, buildZip(makeCoreEntries('2.0.0', '// v2-upgraded-bundled\n', '// v2-must-not-overwrite-edited\n')));

      const freshFailRoot = path.join(workDir, 'fresh-rollback-root');
      const freshFailTarget = path.join(freshFailRoot, 'nested', 'agy-claude-studio');
      const rollbackPreserveReport = path.join(workDir, 'rollback-preserve-report.json');

      const hardeningProbe = `
        $ErrorActionPreference = 'Stop'
        $setup = [Reflection.Assembly]::LoadFrom($env:AGY_TEST_SETUP)
        $core = $setup.GetType('AgyClaudeStudio.Installer.InstallerCore', $true)
        $bf = [Reflection.BindingFlags]'Static, NonPublic'
        $deploy2 = $core.GetMethod('ExtractAndDeployArchiveStream', $bf, $null, @([IO.Stream], [string]), $null)
        $deploy3 = $core.GetMethod('ExtractAndDeployArchiveStream', $bf, $null, @([IO.Stream], [string], [Action[string]]), $null)

        # (a) P2-4: v1 install -> user edits bundled-edited.mjs & adds user-custom.mjs -> v2 upgrade
        $s1 = [IO.File]::OpenRead($env:AGY_V1_OPS_ZIP)
        try { [void]$deploy2.Invoke($null, @($s1, $env:AGY_OPS_DIR)) } finally { $s1.Dispose() }

        $editedPath = Join-Path $env:AGY_OPS_DIR 'scripts\\ops\\bundled-edited.mjs'
        $customPath = Join-Path $env:AGY_OPS_DIR 'scripts\\ops\\user-custom.mjs'
        [IO.File]::WriteAllText($editedPath, "// user-modified-content\`n")
        [IO.File]::WriteAllText($customPath, "// user-created-script\`n")

        $s2 = [IO.File]::OpenRead($env:AGY_V2_OPS_ZIP)
        try { [void]$deploy2.Invoke($null, @($s2, $env:AGY_OPS_DIR)) } finally { $s2.Dispose() }

        # (b) P1-1: Deploy failure + secondary rollback failure preserves backupDir and reports its path
        $uiPath = Join-Path $env:AGY_OPS_DIR 'src\\ui-runtime.js'
        $pluginPath = Join-Path $env:AGY_OPS_DIR 'plugin.json'
        $lockUi = [IO.File]::Open($uiPath, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        $script:lockPlugin = $null
        $script:capturedBackupDir = ''
        $rbErrorMsg = ''
        try {
          $hook = [Action[string]]{
            param([string]$bakDir)
            $script:capturedBackupDir = $bakDir
            $script:lockPlugin = [IO.File]::Open($pluginPath, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
          }
          $s3 = [IO.File]::OpenRead($env:AGY_V1_OPS_ZIP)
          try {
            $caught = $false
            try {
              [void]$deploy3.Invoke($null, @($s3, $env:AGY_OPS_DIR, $hook))
            } catch {
              $caught = $true
              $ex = $_.Exception
              while ($null -ne $ex.InnerException -and $ex -is [Reflection.TargetInvocationException]) { $ex = $ex.InnerException }
              $rbErrorMsg = [string]$ex.Message
            }
            if (-not $caught) { throw 'Expected deploy + rollback failure to throw' }
          } finally {
            $s3.Dispose()
          }
        } finally {
          if ($null -ne $script:lockPlugin) { $script:lockPlugin.Dispose() }
          $lockUi.Dispose()
        }

        # (c) P2-7: Failed fresh install cleans newly created empty root & parent directories
        $stageDir = Join-Path ([IO.Path]::GetTempPath()) ('agy-cs-fresh-fail-stage-' + [Guid]::NewGuid().ToString('N'))
        [void][IO.Directory]::CreateDirectory($stageDir)
        try {
          $entryType = $core.GetNestedType('StagedPayloadEntry', [Reflection.BindingFlags]'NonPublic')
          $listType = [System.Collections.Generic.List\`1].MakeGenericType(@($entryType))
          $entries = [Activator]::CreateInstance($listType)

          $goodStageFile = Join-Path $stageDir 'plugin.json'
          [IO.File]::WriteAllText($goodStageFile, '{"name":"agy-claude-studio","version":"1.0.0"}')
          $e1 = [Activator]::CreateInstance($entryType)
          $entryType.GetField('RelPath').SetValue($e1, 'plugin.json')
          $entryType.GetField('StagedPath').SetValue($e1, $goodStageFile)
          [void]$entries.Add($e1)

          $e2 = [Activator]::CreateInstance($entryType)
          $entryType.GetField('RelPath').SetValue($e2, 'src\\missing.js')
          $entryType.GetField('StagedPath').SetValue($e2, (Join-Path $stageDir 'does-not-exist.js'))
          [void]$entries.Add($e2)

          $deployStaged = $core.GetMethod('DeployStagedPayload', $bf)
          $invokeArgs = [object[]]@($stageDir, $entries, $env:AGY_FRESH_FAIL_TARGET, $false, $null)
          $freshCaught = $false
          try {
            [void]$deployStaged.Invoke($null, $invokeArgs)
          } catch {
            $freshCaught = $true
          }
          if (-not $freshCaught) { throw 'Expected fresh install deploy failure' }
        } finally {
          if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue }
        }

        [pscustomobject]@{
          backupDir = $script:capturedBackupDir
          backupExists = [bool]($script:capturedBackupDir -and (Test-Path -LiteralPath $script:capturedBackupDir))
          backupFileCount = if ($script:capturedBackupDir -and (Test-Path -LiteralPath $script:capturedBackupDir)) { @(Get-ChildItem -LiteralPath $script:capturedBackupDir -File).Count } else { 0 }
          errorMessage = $rbErrorMsg
        } | ConvertTo-Json -Compress | Set-Content -LiteralPath $env:AGY_RB_REPORT -Encoding UTF8
      `;

      execFileSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(hardeningProbe, 'utf16le').toString('base64')],
        {
          windowsHide: true,
          timeout: 20000,
          env: {
            ...process.env,
            AGY_TEST_SETUP: installerV2,
            AGY_V1_OPS_ZIP: v1OpsZip,
            AGY_V2_OPS_ZIP: v2OpsZip,
            AGY_OPS_DIR: opsInstallDir,
            AGY_FRESH_FAIL_TARGET: freshFailTarget,
            AGY_RB_REPORT: rollbackPreserveReport,
          },
        }
      );

      // Verify (a) P2-4
      assert.equal(
        fs.readFileSync(path.join(opsInstallDir, 'scripts', 'ops', 'bundled-untouched.mjs'), 'utf8'),
        '// v2-upgraded-bundled\n',
        'Untouched bundled ops script must upgrade cleanly from v1 -> v2'
      );
      assert.equal(
        fs.readFileSync(path.join(opsInstallDir, 'scripts', 'ops', 'bundled-edited.mjs'), 'utf8'),
        '// user-modified-content\n',
        'User-modified bundled ops script must be preserved'
      );
      assert.equal(
        fs.readFileSync(path.join(opsInstallDir, 'scripts', 'ops', 'user-custom.mjs'), 'utf8'),
        '// user-created-script\n',
        'User-created ops script must be preserved'
      );

      // Verify (b) P1-1
      const rbReport = JSON.parse(fs.readFileSync(rollbackPreserveReport, 'utf8').replace(/^\uFEFF/, ''));
      assert.ok(rbReport.backupDir, 'backupDir should be captured');
      assert.equal(rbReport.backupExists, true, 'Incomplete rollback MUST preserve backupDir on disk');
      assert.ok(rbReport.backupFileCount >= 1, 'Preserved backupDir must still contain original backup file(s)');
      assert.ok(
        rbReport.errorMessage.includes(rbReport.backupDir),
        `Rollback failure error must report preserved backupDir path: ${rbReport.errorMessage}`
      );
      assert.ok(
        rbReport.errorMessage.toLowerCase().includes('plugin.json'),
        `Rollback failure error must list failed file: ${rbReport.errorMessage}`
      );

      // Verify (c) P2-7
      assert.equal(fs.existsSync(freshFailTarget), false, 'Failed fresh install must remove newly created empty installDir');
      assert.equal(fs.existsSync(freshFailRoot), false, 'Failed fresh install must remove newly created empty parent dirs');

      // 7) P1-3 regression: if a directory inside installDir becomes a junction before rollback,
      //    rollback MUST abort without deleting/overwriting outside targets and MUST preserve backupDir!
      const driftInstallDir = path.join(workDir, 'drift-rollback-install');
      const outsideVictimDir = path.join(workDir, 'outside-victim-dir');
      fs.mkdirSync(outsideVictimDir, { recursive: true });
      const outsideCreatedTarget = path.join(outsideVictimDir, 'new-created.txt');
      const outsideBackupTarget = path.join(outsideVictimDir, 'backed-up.txt');
      fs.writeFileSync(outsideCreatedTarget, 'OUTSIDE_CREATED_UNTOUCHED', 'utf8');
      fs.writeFileSync(outsideBackupTarget, 'OUTSIDE_BACKUP_UNTOUCHED', 'utf8');

      const v1DriftZip = path.join(workDir, 'drift-v1.zip');
      const v2DriftZip = path.join(workDir, 'drift-v2.zip');
      fs.writeFileSync(
        v1DriftZip,
        buildZip([
          { name: 'plugin.json', data: Buffer.from(JSON.stringify({ name: 'agy-claude-studio', version: '1.0.0' }), 'utf8') },
          { name: 'sub/backed-up.txt', data: Buffer.from('v1-backed-up', 'utf8') },
          { name: 'src/cdp.js', data: Buffer.from('// cdp v1\n', 'utf8') },
          { name: 'src/ui-runtime.js', data: Buffer.from('// ui v1\n', 'utf8') },
          { name: 'src/style.css', data: Buffer.from('/* css v1 */\n', 'utf8') },
          { name: 'sidecars/studio/main.mjs', data: Buffer.from('// sidecar v1\n', 'utf8') },
          { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '1.0.0' }), 'utf8') },
        ])
      );
      fs.writeFileSync(
        v2DriftZip,
        buildZip([
          { name: 'plugin.json', data: Buffer.from(JSON.stringify({ name: 'agy-claude-studio', version: '2.0.0' }), 'utf8') },
          { name: 'sub/backed-up.txt', data: Buffer.from('v2-backed-up', 'utf8') },
          { name: 'extra/new-created.txt', data: Buffer.from('v2-created', 'utf8') },
          { name: 'src/cdp.js', data: Buffer.from('// cdp v2\n', 'utf8') },
          { name: 'src/ui-runtime.js', data: Buffer.from('// ui v2\n', 'utf8') },
          { name: 'src/style.css', data: Buffer.from('/* css v2 */\n', 'utf8') },
          { name: 'sidecars/studio/main.mjs', data: Buffer.from('// sidecar v2\n', 'utf8') },
          { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '2.0.0' }), 'utf8') },
        ])
      );

      const driftReportPath = path.join(workDir, 'drift-rollback-report.json');
      const driftProbe = `
        $ErrorActionPreference = 'Stop'
        $setup = [Reflection.Assembly]::LoadFrom($env:AGY_TEST_SETUP)
        $core = $setup.GetType('AgyClaudeStudio.Installer.InstallerCore', $true)
        $bf = [Reflection.BindingFlags]'Static, NonPublic'
        $deploy2 = $core.GetMethod('ExtractAndDeployArchiveStream', $bf, $null, @([IO.Stream], [string]), $null)
        $deploy3 = $core.GetMethod('ExtractAndDeployArchiveStream', $bf, $null, @([IO.Stream], [string], [Action[string]]), $null)

        $s1 = [IO.File]::OpenRead($env:AGY_DRIFT_V1)
        try { [void]$deploy2.Invoke($null, @($s1, $env:AGY_DRIFT_DIR)) } finally { $s1.Dispose() }

        $uiPath = Join-Path $env:AGY_DRIFT_DIR 'src\\ui-runtime.js'
        $extraDir = Join-Path $env:AGY_DRIFT_DIR 'extra'
        $subDir = Join-Path $env:AGY_DRIFT_DIR 'sub'
        $lockUi = [IO.File]::Open($uiPath, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        $script:capturedDriftBak = ''
        $driftErr = ''
        try {
          $hook = [Action[string]]{
            param([string]$bakDir)
            $script:capturedDriftBak = $bakDir
            if (Test-Path -LiteralPath $extraDir) { Remove-Item -LiteralPath $extraDir -Recurse -Force }
            if (Test-Path -LiteralPath $subDir) { Remove-Item -LiteralPath $subDir -Recurse -Force }
            & cmd.exe /c ('mklink /J "' + $extraDir + '" "' + $env:AGY_OUTSIDE_VICTIM + '"') | Out-Null
            & cmd.exe /c ('mklink /J "' + $subDir + '" "' + $env:AGY_OUTSIDE_VICTIM + '"') | Out-Null
          }
          $s2 = [IO.File]::OpenRead($env:AGY_DRIFT_V2)
          try {
            $caught = $false
            try {
              [void]$deploy3.Invoke($null, @($s2, $env:AGY_DRIFT_DIR, $hook))
            } catch {
              $caught = $true
              $ex = $_.Exception
              while ($null -ne $ex.InnerException -and $ex -is [Reflection.TargetInvocationException]) { $ex = $ex.InnerException }
              $driftErr = [string]$ex.Message
            }
            if (-not $caught) { throw 'Expected junction-drift rollback failure to throw' }
          } finally {
            $s2.Dispose()
          }
        } finally {
          $lockUi.Dispose()
          if (Test-Path -LiteralPath $extraDir) { & cmd.exe /c ('rmdir "' + $extraDir + '"') | Out-Null }
          if (Test-Path -LiteralPath $subDir) { & cmd.exe /c ('rmdir "' + $subDir + '"') | Out-Null }
        }

        [pscustomobject]@{
          backupDir = $script:capturedDriftBak
          backupExists = [bool]($script:capturedDriftBak -and (Test-Path -LiteralPath $script:capturedDriftBak))
          errorMessage = $driftErr
        } | ConvertTo-Json -Compress | Set-Content -LiteralPath $env:AGY_DRIFT_REPORT -Encoding UTF8
      `;

      execFileSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(driftProbe, 'utf16le').toString('base64')],
        {
          windowsHide: true,
          timeout: 20000,
          env: {
            ...process.env,
            AGY_TEST_SETUP: installerV2,
            AGY_DRIFT_V1: v1DriftZip,
            AGY_DRIFT_V2: v2DriftZip,
            AGY_DRIFT_DIR: driftInstallDir,
            AGY_OUTSIDE_VICTIM: outsideVictimDir,
            AGY_DRIFT_REPORT: driftReportPath,
          },
        }
      );

      const driftReport = JSON.parse(fs.readFileSync(driftReportPath, 'utf8').replace(/^\uFEFF/, ''));
      assert.ok(driftReport.backupDir, 'Drift rollback must capture backupDir');
      assert.equal(driftReport.backupExists, true, 'Junction-drifted rollback MUST preserve backupDir');
      assert.ok(
        driftReport.errorMessage.includes(driftReport.backupDir),
        `Drift rollback error must report preserved backupDir: ${driftReport.errorMessage}`
      );
      assert.equal(
        fs.readFileSync(outsideCreatedTarget, 'utf8'),
        'OUTSIDE_CREATED_UNTOUCHED',
        'Rollback createdFiles delete must NEVER follow a junction outside trusted root'
      );
      assert.equal(
        fs.readFileSync(outsideBackupTarget, 'utf8'),
        'OUTSIDE_BACKUP_UNTOUCHED',
        'Rollback backup restore must NEVER follow a junction outside trusted root'
      );
    } finally {
      if (fileLockProc) {
        try { fileLockProc.kill(); } catch {}
      }
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }
);
