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
import { SWIFT_SOURCES, buildMacosInstaller } from '../scripts/build-macos-installer.mjs';
import { parseBuildInstallerArgs, resolveTargetPlan } from '../scripts/build-installer.mjs';
import { getArtifactNames } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'src', 'cdp.js'));

function runBinary(binPath, args, timeoutMs = 25000, extraEnv = null) {
  return new Promise((resolve, reject) => {
    const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
    const child = spawn(binPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error(`Timeout running ${path.basename(binPath)} ${args.join(' ')}`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function createMockCdpServer() {
  const sockets = new Set();
  let lastEvaluatedExpr = null;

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

  function decodeClientTextFrames(buf) {
    const messages = [];
    let offset = 0;
    while (offset + 2 <= buf.length) {
      const b0 = buf[offset];
      const b1 = buf[offset + 1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let cursor = offset + 2;
      if (len === 126) {
        if (cursor + 2 > buf.length) break;
        len = buf.readUInt16BE(cursor);
        cursor += 2;
      } else if (len === 127) {
        if (cursor + 8 > buf.length) break;
        len = Number(buf.readBigUInt64BE(cursor));
        cursor += 8;
      }
      const maskLen = masked ? 4 : 0;
      if (cursor + maskLen + len > buf.length) break;
      let payload = Buffer.from(buf.subarray(cursor + maskLen, cursor + maskLen + len));
      if (masked) {
        const mask = buf.subarray(cursor, cursor + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i % 4];
        }
      }
      if (opcode === 0x01) {
        messages.push(payload.toString('utf8'));
      }
      offset = cursor + maskLen + len;
    }
    return messages;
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
    const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n'));
    sockets.add(socket);
    let recv = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      recv = Buffer.concat([recv, chunk]);
      for (const msgText of decodeClientTextFrames(recv)) {
        try {
          const msg = JSON.parse(msgText);
          if (msg.method === 'Runtime.evaluate') {
            lastEvaluatedExpr = msg.params.expression;
            socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { result: { type: 'object', value: { removed: 1 } } } })));
          }
        } catch {}
      }
      recv = Buffer.alloc(0);
    });
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    server,
    start: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    getLastEvaluatedExpr: () => lastEvaluatedExpr,
    close: () => {
      for (const s of sockets) {
        try { s.destroy(); } catch {}
      }
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

test('macOS Swift installer sources, UI Dark Mode contract, and standalone workflow satisfy upstream boundaries', () => {
  assert.equal(getArtifactNames('v2.5.2').macosInstaller, 'Claude-Studio-v2.5.2-macOS-Universal.dmg');
  for (const rel of SWIFT_SOURCES) {
    const abs = path.join(ROOT_DIR, rel);
    assert.ok(fs.existsSync(abs), `Missing ${rel}`);
  }
  const coreSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer/macos/setup/InstallerCore.swift'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer/macos/setup/InstallerUI.swift'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer/macos/setup/main.swift'), 'utf8');
  const workflowSrc = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/macos-installer.yml'), 'utf8');

  // Core safety & opt-in additive Dock default
  assert.match(coreSrc, /var addDockIcon = false/);
  assert.doesNotMatch(coreSrc, /pkill\s+-KILL/);
  assert.match(coreSrc, /AGY_CS_TEST_SYSTEM_ROOT/);
  assert.match(coreSrc, /validateStudioInstallTarget/);
  assert.match(coreSrc, /validateStudioUninstallTarget/);
  assert.match(coreSrc, /preValidateArchiveEntries/);
  assert.match(coreSrc, /createDirectAntigravityLauncher/);
  assert.match(coreSrc, /createDesktopLauncherShortcut/);
  assert.match(coreSrc, /syncDockLauncherOnInstall/);
  assert.match(coreSrc, /restoreDockLauncherOnUninstall/);
  assert.match(coreSrc, /--remote-debugging-port=0/);

  // CLI options
  assert.match(mainSrc, /--status/);
  assert.match(mainSrc, /--silent/);
  assert.match(mainSrc, /--uninstall/);
  assert.match(mainSrc, /--add-to-dock/);
  assert.match(mainSrc, /--no-add-to-dock/);

  // UI Dark Mode contrast & honest additive Dock copy
  assert.match(uiSrc, /window\.appearance\s*=\s*NSAppearance\(named:\s*\.aqua\)/);
  assert.match(uiSrc, /shortcutCheck\.attributedTitle/);
  assert.match(uiSrc, /dockCheck\.attributedTitle/);
  assert.match(uiSrc, /ClaudePalette\.inkPrimary/);
  assert.doesNotMatch(uiSrc, /零重启/);
  assert.match(uiSrc, /重启一次 Dock/);
  assert.match(uiSrc, /原版图标/);
  assert.match(uiSrc, /不替换原版图标/);
  assert.match(uiSrc, /启动器本体始终安装于应用程序目录/);
  assert.doesNotMatch(uiSrc, /重新安装\s*\/\s*更新/);
  assert.match(uiSrc, /"更新插件"/);
  assert.match(uiSrc, /"重新安装"/);
  assert.match(uiSrc, /"卸载插件"/);

  // Standalone decoupled macOS workflow (separate SHA256SUMS-macOS.txt, no Homebrew tap)
  assert.match(workflowSrc, /!github\.event\.release\.prerelease/);
  assert.match(workflowSrc, /upload_to_release:/);
  assert.match(workflowSrc, /SHA256SUMS-macOS\.txt/);
  assert.match(workflowSrc, /gh release upload "\$TAG" "\$DMG_FILE" SHA256SUMS-macOS\.txt --clobber/);
  assert.doesNotMatch(workflowSrc, />\s*SHA256SUMS\.txt\b/);
  assert.doesNotMatch(workflowSrc, /HOMEBREW_TAP_TOKEN|mt-super-power\/tap/i);

  // README Gatekeeper & no Homebrew tap / no xattr workaround
  for (const docFile of ['README.md', 'README.zh-CN.md']) {
    const doc = fs.readFileSync(path.join(ROOT_DIR, docFile), 'utf8');
    assert.doesNotMatch(doc, /mt-super-power\/tap/i, `${docFile} must not reference third-party Homebrew tap`);
    assert.doesNotMatch(doc, /\bxattr\s+-[cd]r\b/, `${docFile} must not recommend xattr quarantine removal`);
  }
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8'), /Open Anyway/);
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'README.zh-CN.md'), 'utf8'), /仍要打开/);
});

test('package.json installer scripts and build-installer --target win|macos|all planning work cleanly across OSes', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['build:installer'], 'node scripts/build-installer.mjs');
  assert.equal(pkg.scripts['build:installer:win'], 'node scripts/build-installer.mjs --target win');
  assert.equal(pkg.scripts['build:installer:macos'], 'node scripts/build-installer.mjs --target macos');
  assert.equal(pkg.scripts['build:installer:all'], 'node scripts/build-installer.mjs --target all');

  const outDir = path.resolve(os.tmpdir(), 'agy-plan-out');
  const defaultDistDir = path.join(ROOT_DIR, 'dist');

  // Default omitted --target preserves upstream Windows CLI behavior and writes into dist/
  const defaultPlan = resolveTargetPlan(parseBuildInstallerArgs(['--version', '2.7.1']), 'win32');
  assert.equal(defaultPlan.buildWindows, true);
  assert.equal(defaultPlan.buildMacos, false);
  assert.equal(defaultPlan.buildPluginZip, false);
  assert.equal(defaultPlan.outputs.windows, path.join(defaultDistDir, 'Claude-Studio-v2.7.1-Windows-x64.exe'));

  // Omitted --out/--out-dir defaults to dist/ across all targets
  assert.equal(
    resolveTargetPlan(parseBuildInstallerArgs(['--plugin-zip-only', '--version', '2.7.1']), 'linux').outputs.pluginZip,
    path.join(defaultDistDir, 'Claude-Studio-v2.7.1-plugin.zip')
  );
  assert.equal(
    resolveTargetPlan(parseBuildInstallerArgs(['--target', 'macos', '--version', '2.7.1']), 'darwin').outputs.macos,
    path.join(defaultDistDir, 'Claude-Studio-v2.7.1-macOS-Universal.dmg')
  );
  const allDarwinDefault = resolveTargetPlan(parseBuildInstallerArgs(['--target', 'all', '--version', '2.7.1']), 'darwin');
  assert.equal(allDarwinDefault.outputs.pluginZip, path.join(defaultDistDir, 'Claude-Studio-v2.7.1-plugin.zip'));
  assert.equal(allDarwinDefault.outputs.macos, path.join(defaultDistDir, 'Claude-Studio-v2.7.1-macOS-Universal.dmg'));
  assert.equal(allDarwinDefault.outputs.windows, undefined);

  // --plugin-zip-only builds only plugin ZIP regardless of platform
  const zipOnlyPlan = resolveTargetPlan(parseBuildInstallerArgs(['--plugin-zip-only', '--out-dir', outDir, '--version', '2.7.1']), 'linux');
  assert.equal(zipOnlyPlan.buildPluginZip, true);
  assert.equal(zipOnlyPlan.buildWindows, false);
  assert.equal(zipOnlyPlan.buildMacos, false);
  assert.equal(zipOnlyPlan.outputs.pluginZip, path.join(outDir, 'Claude-Studio-v2.7.1-plugin.zip'));

  // --target win
  const winPlan = resolveTargetPlan(parseBuildInstallerArgs(['--target', 'win', '--out-dir', outDir, '--version', '2.7.1']), 'win32');
  assert.equal(winPlan.buildWindows, true);
  assert.equal(winPlan.buildMacos, false);
  assert.equal(winPlan.buildPluginZip, false);
  assert.equal(winPlan.outputs.windows, path.join(outDir, 'Claude-Studio-v2.7.1-Windows-x64.exe'));

  // --target macos with --arch & --app-only pass-through
  const macParsed = parseBuildInstallerArgs(['--target=macos', '--arch', 'native', '--app-only', '--out-dir', outDir, '--version', '2.7.1']);
  assert.equal(macParsed.arch, 'native');
  assert.equal(macParsed.appOnly, true);
  const macPlan = resolveTargetPlan(macParsed, 'darwin');
  assert.equal(macPlan.buildWindows, false);
  assert.equal(macPlan.buildMacos, true);
  assert.equal(macPlan.buildPluginZip, false);
  assert.equal(macPlan.outputs.macos, path.join(outDir, 'Claude Studio Installer.app'));

  // --target all on darwin: builds plugin ZIP + macOS DMG, skips Windows
  const allDarwin = resolveTargetPlan(parseBuildInstallerArgs(['--target', 'all', '--out-dir', outDir, '--version', '2.7.1']), 'darwin');
  assert.equal(allDarwin.buildPluginZip, true);
  assert.equal(allDarwin.buildMacos, true);
  assert.equal(allDarwin.buildWindows, false);
  assert.equal(allDarwin.outputs.pluginZip, path.join(outDir, 'Claude-Studio-v2.7.1-plugin.zip'));
  assert.equal(allDarwin.outputs.macos, path.join(outDir, 'Claude-Studio-v2.7.1-macOS-Universal.dmg'));
  assert.deepEqual(allDarwin.skipped.map((s) => s.target), ['win']);

  // --target all on win32: builds plugin ZIP + Windows EXE, skips macOS
  const allWin = resolveTargetPlan(parseBuildInstallerArgs(['--target', 'all', '--out-dir', outDir, '--version', '2.7.1']), 'win32');
  assert.equal(allWin.buildPluginZip, true);
  assert.equal(allWin.buildWindows, true);
  assert.equal(allWin.buildMacos, false);
  assert.equal(allWin.outputs.pluginZip, path.join(outDir, 'Claude-Studio-v2.7.1-plugin.zip'));
  assert.equal(allWin.outputs.windows, path.join(outDir, 'Claude-Studio-v2.7.1-Windows-x64.exe'));
  assert.deepEqual(allWin.skipped.map((s) => s.target), ['macos']);

  // --target all on linux: builds plugin ZIP, skips both win and macos
  const allLinux = resolveTargetPlan(parseBuildInstallerArgs(['--target', 'all', '--out-dir', outDir, '--version', '2.7.1']), 'linux');
  assert.equal(allLinux.buildPluginZip, true);
  assert.equal(allLinux.buildWindows, false);
  assert.equal(allLinux.buildMacos, false);
  assert.deepEqual(allLinux.skipped.map((s) => s.target), ['win', 'macos']);

  // Invalid target throws
  assert.throws(() => parseBuildInstallerArgs(['--target', 'solaris']), /Invalid --target/);
});

test(
  'macOS native plugin installer builds Universal DMG, defaults Dock untouched, supports opt-in localized Dock restore, and safely generates launcher',
  { skip: process.platform !== 'darwin' ? 'macOS-only native plugin installer E2E test' : false },
  async () => {
    const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-mac-e2e-')));
    const dmgPath = path.join(workDir, 'Claude-Studio-Universal.dmg');
    const appPath = path.join(workDir, 'Claude Studio Installer.app');
    const cdpServer = createMockCdpServer();

    try {
      // 1) Verify Universal fat binary (.dmg) build compiles arm64 + x86_64 cleanly
      const buildRes = buildMacosInstaller({
        outputPath: dmgPath,
        version: '8.7.6-beta.5',
        arch: 'universal',
      });
      assert.ok(fs.existsSync(dmgPath), 'Expected Universal .dmg to exist');
      assert.ok(buildRes.sizeBytes > 100_000, 'Expected non-trivial .dmg size');
      assert.deepEqual(buildRes.arch, ['arm64', 'x86_64']);

      // Build fast native .app bundle for sandbox CLI execution tests
      const appBuild = buildMacosInstaller({
        outputPath: appPath,
        version: '8.7.6-beta.5',
        arch: 'native',
        appOnly: true,
      });
      const binPath = appBuild.binaryPath;
      assert.ok(fs.existsSync(binPath), 'Expected installer executable inside .app');

      // 2) Setup isolated test home with mock Antigravity.app, legacy plist, legacy plugin config, custom user script, and host config
      const sandboxRoot = path.join(workDir, 'sandbox');
      const homeDir = path.join(sandboxRoot, 'Home');
      const mockAgApp = path.join(workDir, 'Antigravity.app');
      fs.mkdirSync(path.join(mockAgApp, 'Contents', 'MacOS'), { recursive: true });
      fs.writeFileSync(
        path.join(mockAgApp, 'Contents', 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Antigravity</string>
<key>CFBundleShortVersionString</key><string>2.40.0</string>
<key>CFBundleIdentifier</key><string>com.google.antigravity</string>
</dict></plist>`
      );

      const legacyLaDir = path.join(homeDir, 'Library/LaunchAgents');
      fs.mkdirSync(legacyLaDir, { recursive: true });
      const legacyPlist = path.join(legacyLaDir, 'com.agy.claude-style.plist');
      fs.writeFileSync(legacyPlist, '<plist></plist>');

      const legacyDataDir = path.join(homeDir, '.gemini/antigravity/plugin_data/agy-claude-style');
      fs.mkdirSync(legacyDataDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDataDir, 'config.json'), JSON.stringify({ palette: 'obsidian-dark', language: 'en' }));

      const hostCfgDir = path.join(homeDir, '.gemini/config');
      const hostCfgPath = path.join(hostCfgDir, 'config.json');
      fs.mkdirSync(hostCfgDir, { recursive: true });
      fs.writeFileSync(
        hostCfgPath,
        JSON.stringify({
          userSettings: { conversationWidth: 'CONVERSATION_WIDTH_DEFAULT' },
          plugins: {
            'other-plugin': { enabled: true },
            'agy-claude-style': { enabled: true },
          },
        })
      );

      const installDir = path.join(homeDir, '.gemini/config/plugins/agy-claude-studio');
      fs.mkdirSync(path.join(installDir, 'scripts/ops'), { recursive: true });
      fs.writeFileSync(path.join(installDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '0.0.0' }));
      fs.writeFileSync(path.join(installDir, 'scripts/ops/user-custom.mjs'), '// keep-me\n');

      const dockPlistPath = path.join(homeDir, 'Library/Preferences/com.apple.dock.plist');
      const dockRestorePath = path.join(homeDir, '.gemini/antigravity/plugin_data/agy-claude-studio/dock-restore.json');
      const makeDockXml = (items) => {
        const dicts = items.map((it) => `    <dict>
      <key>GUID</key><integer>${it.guid}</integer>
      <key>tile-type</key><string>file-tile</string>
      <key>tile-data</key>
      <dict>
        <key>bundle-identifier</key><string>${it.bundleId}</string>
        <key>file-label</key><string>${it.label}</string>
        <key>file-data</key>
        <dict>
          <key>_CFURLString</key><string>${it.url}</string>
          <key>_CFURLStringType</key><integer>15</integer>
        </dict>
      </dict>
    </dict>`).join('\n');
        return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>persistent-apps</key>
  <array>
${dicts}
  </array>
</dict></plist>`;
      };
      const writeDockTiles = (items) => {
        fs.mkdirSync(path.dirname(dockPlistPath), { recursive: true });
        fs.writeFileSync(dockPlistPath, makeDockXml(items), 'utf8');
        execFileSync('/usr/bin/plutil', ['-convert', 'binary1', dockPlistPath]);
      };
      const readDockTiles = () => {
        const xml = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', dockPlistPath], { encoding: 'utf8' });
        const arrMatch = xml.match(/<key>persistent-apps<\/key>\s*<array>([\s\S]*?)<\/array>/);
        const body = arrMatch ? arrMatch[1] : '';
        const tileBlocks = [];
        let depth = 0;
        let start = -1;
        for (const m of body.matchAll(/<\/?dict>/g)) {
          if (m[0] === '<dict>') {
            if (depth === 0) start = m.index;
            depth += 1;
          } else {
            depth -= 1;
            if (depth === 0 && start >= 0) {
              tileBlocks.push(body.slice(start, m.index + 7));
              start = -1;
            }
          }
        }
        return tileBlocks.map((block) => ({
          bundleId: block.match(/<key>bundle-identifier<\/key>\s*<string>([^<]*)<\/string>/)?.[1] || '',
          label: block.match(/<key>file-label<\/key>\s*<string>([^<]*)<\/string>/)?.[1] || '',
          url: block.match(/<key>_CFURLString<\/key>\s*<string>([^<]*)<\/string>/)?.[1] || '',
        }));
      };

      const mockAgUrl = `file://${encodeURI(mockAgApp)}/`;
      const normFileUrl = (u) => u.replace(/^file:\/\/\/private(\/var\/)/, 'file://$1');
      writeDockTiles([
        { guid: 101, bundleId: 'com.google.antigravity-ide', label: 'Antigravity IDE', url: 'file:///Applications/Antigravity%20IDE.app/' },
        { guid: 102, bundleId: 'com.google.antigravity', label: 'Antigravity', url: mockAgUrl },
      ]);
      const dockBytesBeforeDefault = fs.readFileSync(dockPlistPath);

      const env = { AGY_CS_TEST_SYSTEM_ROOT: sandboxRoot };

      // 3) Check --status before install
      const statusBefore = await runBinary(binPath, ['--status'], 15000, env);
      assert.equal(statusBefore.code, 0, statusBefore.stderr);
      const statusBeforeJson = JSON.parse(statusBefore.stdout);
      assert.equal(statusBeforeJson.installerVersion, '8.7.6-beta.5');
      assert.equal(statusBeforeJson.installed, false);

      // 4) Default --silent install (WITHOUT --replace-dock-icon) MUST leave com.apple.dock.plist completely untouched
      const installRes = await runBinary(
        binPath,
        ['--silent', '--antigravity-app', mockAgApp],
        25000,
        env
      );
      assert.equal(installRes.code, 0, installRes.stderr || installRes.stdout);
      const inst = JSON.parse(installRes.stdout);
      assert.equal(inst.ok, true);
      assert.equal(inst.installed, true);
      assert.equal(inst.installedVersion, '8.7.6-beta.5');
      assert.equal(inst.hostPluginEnabled, true);
      assert.equal(inst.dockUpdated, false, 'Default install must not touch macOS Dock');
      assert.equal(inst.dockAction, 'unchanged');
      assert.deepEqual(fs.readFileSync(dockPlistPath), dockBytesBeforeDefault, 'com.apple.dock.plist bytes must be unchanged by default');
      assert.equal(fs.existsSync(dockRestorePath), false, 'dock-restore.json must not be created when Dock is untouched');
      assert.equal(fs.existsSync(legacyPlist), false, 'Legacy LaunchAgent plist must be removed');

      // Custom user script preserved
      assert.equal(fs.readFileSync(path.join(installDir, 'scripts/ops/user-custom.mjs'), 'utf8'), '// keep-me\n');

      // Migrated config from legacy style
      const activeCfgPath = path.join(homeDir, '.gemini/antigravity/plugin_data/agy-claude-studio/config.json');
      assert.ok(fs.existsSync(activeCfgPath));
      assert.equal(JSON.parse(fs.readFileSync(activeCfgPath, 'utf8')).palette, 'obsidian-dark');

      // Host config preserved other keys and enabled studio / disabled legacy style
      const hostCfgAfter = JSON.parse(fs.readFileSync(hostCfgPath, 'utf8'));
      assert.equal(hostCfgAfter.userSettings.conversationWidth, 'CONVERSATION_WIDTH_DEFAULT');
      assert.equal(hostCfgAfter.plugins['other-plugin'].enabled, true);
      assert.equal(hostCfgAfter.plugins['agy-claude-studio'].enabled, true);
      assert.equal(hostCfgAfter.plugins['agy-claude-style'].enabled, false);

      // Launcher .app bundle created in Applications (real bundle) and Desktop (symlink shortcut), with safe non-SIGKILL launch script
      const appsLauncher = path.join(homeDir, 'Applications', 'Antigravity (Claude Studio).app');
      const deskLauncher = path.join(homeDir, 'Desktop', 'Antigravity (Claude Studio).app');
      const launchScriptPath = path.join(appsLauncher, 'Contents/MacOS/launch');
      assert.equal(fs.lstatSync(appsLauncher).isSymbolicLink(), false, 'Applications launcher must be a real .app bundle');
      assert.ok(fs.existsSync(path.join(appsLauncher, 'Contents/Info.plist')));
      assert.ok(fs.existsSync(path.join(appsLauncher, 'Contents/Resources/AppIcon.icns')));
      assert.ok(fs.existsSync(launchScriptPath));
      assert.equal(fs.lstatSync(deskLauncher).isSymbolicLink(), true, 'Desktop entry must be a symlink shortcut to Applications launcher');
      assert.equal(fs.realpathSync(deskLauncher), fs.realpathSync(appsLauncher));
      assert.ok(fs.existsSync(path.join(deskLauncher, 'Contents/Info.plist')));

      const launchScript = fs.readFileSync(launchScriptPath, 'utf8');
      execFileSync('/bin/sh', ['-n', launchScriptPath]);
      assert.match(launchScript, /--remote-debugging-port=0/);
      assert.match(launchScript, /CFBundleExecutable/);
      assert.match(launchScript, /Contents\/MacOS\//);
      assert.match(launchScript, /osascript/);
      assert.doesNotMatch(launchScript, /pkill\s+-KILL/i, 'Launcher script must not use pkill -KILL');
      assert.doesNotMatch(launchScript, /-KILL\b|SIGKILL/i, 'Launcher script must not force-kill with SIGKILL');
      assert.doesNotMatch(launchScript, /pgrep\s+-ax\s+"Antigravity"/, 'Launcher script must match target .app bundle path, not bare process name');

      // 5) Safety checks: refuse symlink target and refuse foreign plugin directory
      const symTarget = path.join(workDir, 'symlink-target');
      fs.symlinkSync(installDir, symTarget);
      const symRes = await runBinary(binPath, ['--silent', '--install-dir', symTarget], 15000, env);
      assert.equal(symRes.code, 1);
      assert.match(symRes.stdout, /符号链接/);

      const foreignDir = path.join(workDir, 'foreign-plugin');
      fs.mkdirSync(foreignDir, { recursive: true });
      fs.writeFileSync(path.join(foreignDir, 'plugin.json'), JSON.stringify({ name: 'other-vendor-plugin' }));
      const foreignRes = await runBinary(binPath, ['--silent', '--install-dir', foreignDir], 15000, env);
      assert.equal(foreignRes.code, 1);
      assert.match(foreignRes.stdout, /非 Claude Studio/);

      // 6) Mock CDP server + DevToolsActivePort -> --uninstall --silent executes REMOVE_EXPRESSION, preserves plugin_data, leaves Dock untouched
      const port = await cdpServer.start();
      const portDir = path.join(homeDir, 'Library/Application Support/Antigravity');
      fs.mkdirSync(portDir, { recursive: true });
      fs.writeFileSync(path.join(portDir, 'DevToolsActivePort'), `${port}\n/devtools/browser/1\n`);

      const uninstRes = await runBinary(binPath, ['--uninstall', '--silent'], 20000, env);
      assert.equal(uninstRes.code, 0, uninstRes.stderr || uninstRes.stdout);
      const uninst = JSON.parse(uninstRes.stdout);
      assert.equal(uninst.ok, true);
      assert.equal(uninst.installed, false);
      assert.equal(uninst.hostPluginEnabled, false);
      assert.equal(uninst.dockUpdated, false);
      assert.equal(uninst.dockAction, 'unchanged');
      assert.deepEqual(fs.readFileSync(dockPlistPath), dockBytesBeforeDefault);
      assert.equal(uninst.preservedExistingConfig, true);
      assert.deepEqual(uninst.cleanedPages, ['PAGE_1']);
      assert.equal(cdpServer.getLastEvaluatedExpr(), cdp.REMOVE_EXPRESSION);
      assert.equal(fs.existsSync(installDir), false);
      assert.equal(fs.existsSync(appsLauncher), false);
      assert.equal(fs.existsSync(deskLauncher), false);
      assert.ok(fs.existsSync(activeCfgPath), 'plugin_data config must be preserved on uninstall');

      // 7) --no-desktop-shortcut still installs real launcher bundle in Applications while omitting Desktop symlink
      const noDeskRes = await runBinary(
        binPath,
        ['--silent', '--antigravity-app', mockAgApp, '--no-desktop-shortcut'],
        25000,
        env
      );
      assert.equal(noDeskRes.code, 0, noDeskRes.stderr || noDeskRes.stdout);
      const noDeskJson = JSON.parse(noDeskRes.stdout);
      assert.equal(noDeskJson.ok, true);
      assert.equal(fs.lstatSync(appsLauncher).isSymbolicLink(), false, 'Applications launcher must still be created when --no-desktop-shortcut is passed');
      assert.ok(fs.existsSync(path.join(appsLauncher, 'Contents/Info.plist')));
      assert.equal(fs.existsSync(deskLauncher), false, 'Desktop symlink must not be created with --no-desktop-shortcut');
      assert.equal(noDeskJson.desktopLauncherAppPath ?? null, null);
      assert.equal(noDeskJson.dockUpdated, false);
      assert.equal(noDeskJson.dockAction, 'unchanged');

      // 8) Explicit --add-to-dock APPENDS launcher without replacing stock Antigravity; user Dock additions & reorderings are preserved on uninstall
      const optInRes = await runBinary(
        binPath,
        ['--silent', '--antigravity-app', mockAgApp, '--add-to-dock'],
        25000,
        env
      );
      assert.equal(optInRes.code, 0, optInRes.stderr || optInRes.stdout);
      const optIn = JSON.parse(optInRes.stdout);
      assert.equal(optIn.dockUpdated, true);
      assert.equal(optIn.dockAction, 'added');

      const dockAfterOptIn = readDockTiles();
      assert.equal(dockAfterOptIn.length, 3, 'Dock must keep stock Antigravity and append the launcher as a new entry');
      assert.deepEqual(
        dockAfterOptIn.map((t) => t.bundleId),
        ['com.google.antigravity-ide', 'com.google.antigravity', 'dev.agy.claude-studio.launcher']
      );
      assert.equal(normFileUrl(dockAfterOptIn[1].url), normFileUrl(mockAgUrl));
      assert.match(dockAfterOptIn[2].url, /Antigravity%20\(Claude%20Studio\)\.app/);
      assert.ok(fs.existsSync(dockRestorePath), 'dock-restore.json must record added Dock state');
      assert.equal(JSON.parse(fs.readFileSync(dockRestorePath, 'utf8')).replacedInPlace, false);

      // Simulate user adding Notes and reordering launcher ahead of stock Antigravity & IDE after install
      const launcherUrl = dockAfterOptIn[2].url;
      writeDockTiles([
        { guid: 301, bundleId: 'com.apple.Notes', label: 'Notes', url: 'file:///System/Applications/Notes.app/' },
        { guid: 103, bundleId: 'dev.agy.claude-studio.launcher', label: 'Antigravity (Claude Studio)', url: launcherUrl },
        { guid: 102, bundleId: 'com.google.antigravity', label: 'Antigravity', url: mockAgUrl },
        { guid: 101, bundleId: 'com.google.antigravity-ide', label: 'Antigravity IDE', url: 'file:///Applications/Antigravity%20IDE.app/' },
      ]);

      const removeAddedRes = await runBinary(binPath, ['--uninstall', '--silent'], 20000, env);
      assert.equal(removeAddedRes.code, 0, removeAddedRes.stderr || removeAddedRes.stdout);
      const removeAddedJson = JSON.parse(removeAddedRes.stdout);
      assert.equal(removeAddedJson.dockUpdated, true);
      assert.equal(removeAddedJson.dockAction, 'removed');
      assert.equal(fs.existsSync(dockRestorePath), false);

      const dockAfterRemoveAdded = readDockTiles();
      assert.deepEqual(
        dockAfterRemoveAdded.map((t) => t.bundleId),
        ['com.apple.Notes', 'com.google.antigravity', 'com.google.antigravity-ide'],
        'Uninstall must remove ONLY the added launcher entry while preserving stock Antigravity, user-added apps, and order'
      );
      assert.equal(normFileUrl(dockAfterRemoveAdded[1].url), normFileUrl(mockAgUrl));

      // 9) If user already manually removed the launcher from Dock, --uninstall respects that (dockAction === 'unchanged')
      const optInAgainRes = await runBinary(
        binPath,
        ['--silent', '--antigravity-app', mockAgApp, '--add-to-dock'],
        25000,
        env
      );
      assert.equal(optInAgainRes.code, 0, optInAgainRes.stderr || optInAgainRes.stdout);
      assert.equal(JSON.parse(optInAgainRes.stdout).dockAction, 'added');

      writeDockTiles([
        { guid: 301, bundleId: 'com.apple.Notes', label: 'Notes', url: 'file:///System/Applications/Notes.app/' },
        { guid: 101, bundleId: 'com.google.antigravity-ide', label: 'Antigravity IDE', url: 'file:///Applications/Antigravity%20IDE.app/' },
      ]);
      const dockBytesAfterManualRemoval = fs.readFileSync(dockPlistPath);

      const respectRemovalRes = await runBinary(binPath, ['--uninstall', '--silent'], 20000, env);
      assert.equal(respectRemovalRes.code, 0, respectRemovalRes.stderr || respectRemovalRes.stdout);
      const respectRemovalJson = JSON.parse(respectRemovalRes.stdout);
      assert.equal(respectRemovalJson.dockUpdated, false);
      assert.equal(respectRemovalJson.dockAction, 'unchanged');
      assert.deepEqual(fs.readFileSync(dockPlistPath), dockBytesAfterManualRemoval);
      assert.equal(fs.existsSync(dockRestorePath), false);

      // 10) Legacy --replace-dock-icon alias behaves additively when stock tile is absent and removes cleanly on uninstall
      writeDockTiles([
        { guid: 201, bundleId: 'com.google.antigravity-ide', label: 'Antigravity IDE', url: 'file:///Applications/Antigravity%20IDE.app/' },
      ]);
      const addedRes = await runBinary(
        binPath,
        ['--silent', '--antigravity-app', mockAgApp, '--replace-dock-icon'],
        25000,
        env
      );
      assert.equal(addedRes.code, 0, addedRes.stderr || addedRes.stdout);
      const addedJson = JSON.parse(addedRes.stdout);
      assert.equal(addedJson.dockUpdated, true);
      assert.equal(addedJson.dockAction, 'added');
      assert.equal(readDockTiles().length, 2);
      assert.equal(readDockTiles()[1].bundleId, 'dev.agy.claude-studio.launcher');

      const removedRes = await runBinary(binPath, ['--uninstall', '--silent'], 20000, env);
      assert.equal(removedRes.code, 0, removedRes.stderr || removedRes.stdout);
      const removedJson = JSON.parse(removedRes.stdout);
      assert.equal(removedJson.dockUpdated, true);
      assert.equal(removedJson.dockAction, 'removed');
      assert.equal(readDockTiles().length, 1);
      assert.equal(readDockTiles()[0].bundleId, 'com.google.antigravity-ide');

      const lipoOut = execFileSync('/usr/bin/lipo', ['-archs', binPath], { encoding: 'utf8' });
      assert.ok(lipoOut.trim().length > 0);
    } finally {
      await cdpServer.close();
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
);
