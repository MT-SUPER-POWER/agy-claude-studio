import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPluginZip, buildZip } from '../scripts/build-installer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const INSTALL_SH = path.join(ROOT_DIR, 'install.sh');

function findUsableBash() {
  if (process.platform !== 'win32') {
    const check = spawnSync('bash', ['--version'], { stdio: 'pipe' });
    return check.status === 0 ? 'bash' : null;
  }
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      const check = spawnSync(bin, ['--version'], { stdio: 'pipe' });
      if (check.status === 0) return bin;
    }
  }
  return null;
}

function toBashPath(p) {
  if (process.platform !== 'win32') return p;
  const resolved = fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p);
  // Git Bash may mount the Windows short TEMP path at /tmp. Use its mount
  // table so mkdir -p need not traverse unrelated protected profile ancestors.
  const relative = path.relative(fs.realpathSync.native(os.tmpdir()), resolved);
  if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep) && relative !== '..') {
    const cygpath = path.resolve(path.dirname(bashBin), '../usr/bin/cygpath.exe');
    return execFileSync(cygpath, ['-u', path.join(os.tmpdir(), relative)], { encoding: 'utf8' }).trim();
  }
  return resolved.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');
}

test('install.sh uses LF endings, strict bash mode, SHA-256 verification, and safe plugin paths', () => {
  assert.ok(fs.existsSync(INSTALL_SH), 'install.sh must exist at repository root');
  const raw = fs.readFileSync(INSTALL_SH, 'utf8');
  assert.ok(raw.startsWith('#!/usr/bin/env bash\n'), 'install.sh must start with #!/usr/bin/env bash LF');
  assert.equal(raw.includes('\r'), false, 'install.sh must use LF line endings only (no CRLF)');
  assert.match(raw, /set -euo pipefail/);
  assert.match(raw, /Claude-Studio-v\$\{ver\}-plugin\.zip/);
  assert.match(raw, /SHA256SUMS\.txt/);
  assert.match(raw, /agy-claude-studio/);
  assert.match(raw, /plugin_data/);
  assert.match(raw, /com\.agy\.claude-style\.plist/);
  assert.match(raw, /--uninstall/);
  assert.match(raw, /--status/);
  assert.match(raw, /--zip/);
  assert.match(raw, /--no-launcher/);
  assert.match(raw, /--antigravity-app/);
  assert.match(raw, /AGY_CLAUDE_STUDIO_LAUNCHER_DIR/);
  assert.match(raw, /resolve_default_launcher_dir/);
  assert.match(raw, /\[ -w "\/Applications" \]/);
  assert.match(raw, /"\$HOME\/Applications"/);
  assert.match(raw, /AGY_CLAUDE_STUDIO_SKIP_CODESIGN/);
  assert.match(raw, /dev\.agy\.claude-studio\.launcher/);

  // Guardrails from Issue #42: never mutate macOS Dock or force-kill Antigravity
  assert.doesNotMatch(raw, /com\.apple\.dock\.plist/);
  assert.doesNotMatch(raw, /killall\s+Dock/);
  assert.doesNotMatch(raw, /pkill\s+-KILL|kill\s+-KILL|kill\s+-9|SIGKILL/);

  // Ensure retired legacy standalone-watcher macOS installer artifacts stay removed (case-sensitive check)
  const macosInstallerEntries = fs.existsSync(path.join(ROOT_DIR, 'installer', 'macos'))
    ? fs.readdirSync(path.join(ROOT_DIR, 'installer', 'macos'))
    : [];
  assert.equal(macosInstallerEntries.includes('Watcher'), false);
  assert.equal(macosInstallerEntries.includes('Common'), false);
  assert.equal(macosInstallerEntries.includes('Setup'), false);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'scripts', 'build-macos.mjs')), false);
});

const bashBin = findUsableBash();

test('install.sh passes bash -n syntax validation', { skip: !bashBin }, () => {
  execFileSync(bashBin, ['-n', toBashPath(INSTALL_SH)], { stdio: 'pipe' });
});

test('install.sh --help documents macOS launcher options and path', { skip: !bashBin }, () => {
  const helpOut = execFileSync(bashBin, [toBashPath(INSTALL_SH), '--help'], { encoding: 'utf8' });
  assert.match(helpOut, /--antigravity-app <path>/);
  assert.match(helpOut, /--no-launcher/);
  assert.match(helpOut, /\/Applications\/Antigravity \(Claude Studio\)\.app/);
  assert.match(helpOut, /~\/Applications/);
});

test('install.sh end-to-end local ZIP install, upgrade preservation, status, uninstall, and zip-slip protection', { skip: !bashBin }, () => {
  // Verify either unzip or working python3 is available inside the bash environment
  const probe = spawnSync(bashBin, ['-c', 'command -v unzip >/dev/null 2>&1 || python3 -c "import zipfile" >/dev/null 2>&1'], { stdio: 'pipe' });
  if (probe.status !== 0) {
    return;
  }

  const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-install-sh-test-')));
  try {
    const fakeHome = path.join(tmpRoot, 'home');
    const pluginDir = path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-claude-studio');
    const dataDir = path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
    const hostCfgPath = path.join(fakeHome, '.gemini', 'config', 'config.json');
    const launchAgentsDir = path.join(fakeHome, 'Library', 'LaunchAgents');
    fs.mkdirSync(path.dirname(hostCfgPath), { recursive: true });
    fs.mkdirSync(launchAgentsDir, { recursive: true });

    // Pre-seed host config with legacy agy-claude-style enabled and another unrelated plugin
    fs.writeFileSync(
      hostCfgPath,
      JSON.stringify({
        theme: 'warm',
        plugins: {
          'agy-claude-style': { enabled: true },
          'other-plugin': { enabled: true },
        },
      }, null, 2) + '\n',
      'utf8'
    );

    // Pre-seed legacy macOS LaunchAgent plist
    const legacyPlist = path.join(launchAgentsDir, 'com.agy.claude-style.plist');
    fs.writeFileSync(legacyPlist, '<plist></plist>\n', 'utf8');

    // Build real plugin ZIP from current repo
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const zipFile = path.join(tmpRoot, `Claude-Studio-v${pkg.version}-plugin.zip`);
    buildPluginZip({ outputPath: zipFile, version: pkg.version });

    const env = {
      ...process.env,
      HOME: toBashPath(fakeHome),
      AGY_CLAUDE_STUDIO_PLUGIN_DIR: toBashPath(pluginDir),
      AGY_CLAUDE_STUDIO_DATA_DIR: toBashPath(dataDir),
      AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: toBashPath(hostCfgPath),
      AGY_CLAUDE_STUDIO_LAUNCH_AGENTS_DIR: toBashPath(launchAgentsDir),
      AGY_CLAUDE_STUDIO_LAUNCHER_DIR: toBashPath(path.join(fakeHome, 'Applications')),
      AGY_CLAUDE_STUDIO_SKIP_CODESIGN: '1',
    };

    // 1. Fresh install from local ZIP
    const installOut = execFileSync(
      bashBin,
      [toBashPath(INSTALL_SH), '--zip', toBashPath(zipFile), '--no-inject'],
      { env, encoding: 'utf8' }
    );
    assert.match(installOut, /Installed Claude Studio/);
    assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'src', 'cdp.js')));
    assert.ok(fs.existsSync(path.join(dataDir, 'config.json')));
    assert.equal(fs.existsSync(legacyPlist), false, 'Legacy LaunchAgent must be removed');

    const hostCfgAfterInstall = JSON.parse(fs.readFileSync(hostCfgPath, 'utf8'));
    assert.equal(hostCfgAfterInstall.theme, 'warm');
    assert.equal(hostCfgAfterInstall.plugins['other-plugin'].enabled, true);
    assert.equal(hostCfgAfterInstall.plugins['agy-claude-studio'].enabled, true);
    assert.equal(hostCfgAfterInstall.plugins['agy-claude-style'].enabled, false);

    // 2. Upgrade preserves user plugin_data and custom scripts/ops/*
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ palette: 'obsidian-dark' }) + '\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'notify.json'), JSON.stringify({ secret: 'keep-me' }) + '\n', 'utf8');
    const customScript = path.join(pluginDir, 'scripts', 'ops', 'user-custom.mjs');
    fs.mkdirSync(path.dirname(customScript), { recursive: true });
    fs.writeFileSync(customScript, '// user custom script\n', 'utf8');

    execFileSync(
      bashBin,
      [toBashPath(INSTALL_SH), '--zip', toBashPath(zipFile), '--no-inject'],
      { env, encoding: 'utf8' }
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')), { palette: 'obsidian-dark' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'notify.json'), 'utf8')), { secret: 'keep-me' });
    assert.equal(fs.readFileSync(customScript, 'utf8'), '// user custom script\n');

    // 3. --status reports installed version and enabled state
    const statusOut = execFileSync(bashBin, [toBashPath(INSTALL_SH), '--status'], { env, encoding: 'utf8' });
    assert.match(statusOut, new RegExp(`Installed\\s*:\\s*yes \\(v${pkg.version.replace(/\./g, '\\.')}\\)`));
    assert.match(statusOut, /\(enabled\)/);

    // 4. Malicious zip-slip archive is rejected without touching installed plugin
    const evilZip = path.join(tmpRoot, 'evil.zip');
    fs.writeFileSync(
      evilZip,
      buildZip([
        { name: '../escaped.txt', data: 'evil' },
        { name: 'agy-claude-studio/plugin.json', data: '{}' },
      ])
    );
    const evilRes = spawnSync(
      bashBin,
      [toBashPath(INSTALL_SH), '--zip', toBashPath(evilZip), '--no-inject'],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(evilRes.status, 0, 'Zip-slip archive must be rejected');
    assert.equal(fs.existsSync(path.join(tmpRoot, 'escaped.txt')), false);

    // 5. --uninstall disables plugin, removes plugin dir, and preserves personal data by default
    const uninstallOut = execFileSync(
      bashBin,
      [toBashPath(INSTALL_SH), '--uninstall', '--no-inject'],
      { env, encoding: 'utf8' }
    );
    assert.match(uninstallOut, /Uninstall complete/);
    assert.equal(fs.existsSync(pluginDir), false);
    assert.ok(fs.existsSync(path.join(dataDir, 'config.json')), 'Personal data must be preserved on default uninstall');
    assert.ok(fs.existsSync(path.join(dataDir, 'notify.json')), 'Personal notify.json must be preserved on default uninstall');
    const hostCfgAfterUninstall = JSON.parse(fs.readFileSync(hostCfgPath, 'utf8'));
    assert.equal(hostCfgAfterUninstall.plugins['agy-claude-studio'].enabled, false);
    assert.equal(hostCfgAfterUninstall.plugins['other-plugin'].enabled, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('install.sh macOS .app CDP launcher creation, safety, --no-launcher, --status, and --uninstall', {
  skip: !bashBin || process.platform !== 'darwin',
}, () => {
  const probe = spawnSync(bashBin, ['-c', 'command -v unzip >/dev/null 2>&1 || python3 -c "import zipfile" >/dev/null 2>&1'], { stdio: 'pipe' });
  if (probe.status !== 0) {
    return;
  }

  const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-install-sh-macos-')));
  try {
    const fakeHome = path.join(tmpRoot, 'home');
    const pluginDir = path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-claude-studio');
    const dataDir = path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
    const hostCfgPath = path.join(fakeHome, '.gemini', 'config', 'config.json');
    const launchAgentsDir = path.join(fakeHome, 'Library', 'LaunchAgents');
    const customLauncherDir = path.join(tmpRoot, 'Custom Apps');
    const launcherAppName = 'Antigravity (Claude Studio).app';
    const customLauncherApp = path.join(customLauncherDir, launcherAppName);
    const customAgApp = path.join(tmpRoot, "O'Brien's Antigravity.app");

    fs.mkdirSync(path.dirname(hostCfgPath), { recursive: true });
    fs.mkdirSync(launchAgentsDir, { recursive: true });
    fs.mkdirSync(path.join(customAgApp, 'Contents', 'MacOS'), { recursive: true });

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const zipFile = path.join(tmpRoot, `Claude-Studio-v${pkg.version}-plugin.zip`);
    buildPluginZip({ outputPath: zipFile, version: pkg.version });

    const baseEnv = {
      ...process.env,
      HOME: fakeHome,
      AGY_CLAUDE_STUDIO_PLUGIN_DIR: pluginDir,
      AGY_CLAUDE_STUDIO_DATA_DIR: dataDir,
      AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: hostCfgPath,
      AGY_CLAUDE_STUDIO_LAUNCH_AGENTS_DIR: launchAgentsDir,
      AGY_CLAUDE_STUDIO_LAUNCHER_DIR: customLauncherDir,
      AGY_CLAUDE_STUDIO_SKIP_CODESIGN: '1',
    };

    // 1. Install with --antigravity-app (including apostrophe and spaces) creates valid launcher bundle
    const installRes = spawnSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', customAgApp, '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(installRes.status, 0, installRes.stderr);
    assert.match(installRes.stdout, /Created macOS CDP launcher:/);
    assert.match(installRes.stdout, /Antigravity \(Claude Studio\)\.app/);
    assert.match(installRes.stdout, /open -a "Antigravity" --args --remote-debugging-port=0/);
    assert.equal(fs.existsSync(path.join(fakeHome, 'Desktop')), false, 'Must not create Desktop clutter');

    const plistPath = path.join(customLauncherApp, 'Contents', 'Info.plist');
    const launchPath = path.join(customLauncherApp, 'Contents', 'MacOS', 'launch');
    assert.ok(fs.existsSync(plistPath), 'Info.plist must be created');
    assert.ok(fs.existsSync(launchPath), 'Contents/MacOS/launch must be created');

    const plistXml = fs.readFileSync(plistPath, 'utf8');
    assert.match(plistXml, /<key>CFBundleIdentifier<\/key>\s*<string>dev\.agy\.claude-studio\.launcher<\/string>/);
    assert.match(plistXml, new RegExp(`<key>CFBundleShortVersionString<\\/key>\\s*<string>${pkg.version.replace(/\./g, '\\.')}<\\/string>`));
    assert.match(plistXml, new RegExp(`<key>CFBundleVersion<\\/key>\\s*<string>${pkg.version.replace(/\./g, '\\.')}<\\/string>`));
    assert.match(plistXml, /<key>LSUIElement<\/key>\s*<true\/>/);
    assert.match(plistXml, /<key>CFBundleIconFile<\/key>\s*<string>AppIcon<\/string>/);
    execFileSync('/usr/bin/plutil', ['-lint', plistPath], { stdio: 'pipe' });

    const launchStat = fs.statSync(launchPath);
    assert.notEqual(launchStat.mode & 0o111, 0, 'launch script must be executable');
    execFileSync('/bin/sh', ['-n', launchPath], { stdio: 'pipe' });

    const launchSrc = fs.readFileSync(launchPath, 'utf8');
    assert.ok(
      launchSrc.includes("O'\\''Brien'\\''s Antigravity.app"),
      'APP_PATH must safely escape single quotes'
    );
    assert.match(launchSrc, /\/usr\/bin\/open -a "\$APP_PATH" --args --remote-debugging-port=0 "\$@"/);
    assert.match(launchSrc, /DevToolsActivePort/);
    assert.match(launchSrc, /\/bin\/kill -TERM/);
    assert.match(launchSrc, /osascript/);
    assert.doesNotMatch(launchSrc, /pkill\s+-KILL|kill\s+-KILL|kill\s+-9|SIGKILL/);
    assert.doesNotMatch(launchSrc, /pkill\s+-TERM\s+-ax\s+"Antigravity"/);

    // 2. --status reports launcher present
    const statusPresent = execFileSync(bashBin, [INSTALL_SH, '--status'], { env: baseEnv, encoding: 'utf8' });
    assert.match(statusPresent, /Launcher app\s*:.*\(present\)/);

    // 3. --uninstall removes launcher and preserves plugin_data
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ palette: 'claude-light' }) + '\n', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'notify.json'), JSON.stringify({ keep: true }) + '\n', 'utf8');
    const uninstallOut = execFileSync(bashBin, [INSTALL_SH, '--uninstall', '--no-inject'], { env: baseEnv, encoding: 'utf8' });
    assert.match(uninstallOut, /Removed macOS launcher:/);
    assert.equal(fs.existsSync(customLauncherApp), false, 'Launcher must be removed on --uninstall');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')), { palette: 'claude-light' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'notify.json'), 'utf8')), { keep: true });

    const statusAbsent = execFileSync(bashBin, [INSTALL_SH, '--status'], { env: baseEnv, encoding: 'utf8' });
    assert.match(statusAbsent, /Launcher app\s*:.*\(not installed\)/);

    // 4. Auto-detect $HOME/Applications/Antigravity.app (sandboxed via AGY_CLAUDE_STUDIO_LAUNCHER_DIR so real /Applications is never touched)
    const homeAppsDir = path.join(fakeHome, 'Applications');
    const homeAgApp = path.join(homeAppsDir, 'Antigravity.app');
    const sandboxLauncherApp = path.join(homeAppsDir, launcherAppName);
    fs.mkdirSync(path.join(homeAgApp, 'Contents', 'MacOS'), { recursive: true });
    const homeAppsEnv = { ...baseEnv, AGY_CLAUDE_STUDIO_LAUNCHER_DIR: homeAppsDir };

    const autoInstallOut = execFileSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--no-inject'],
      { env: homeAppsEnv, encoding: 'utf8' }
    );
    assert.ok(fs.existsSync(path.join(sandboxLauncherApp, 'Contents', 'MacOS', 'launch')));
    assert.match(autoInstallOut, /~\/Applications\/Antigravity \(Claude Studio\)\.app/);
    const autoLaunchSrc = fs.readFileSync(path.join(sandboxLauncherApp, 'Contents', 'MacOS', 'launch'), 'utf8');
    assert.ok(autoLaunchSrc.includes(homeAgApp), 'Auto-detection must prefer ~/Applications/Antigravity.app');

    // Clean up sandboxed launcher before testing --no-launcher
    execFileSync(bashBin, [INSTALL_SH, '--uninstall', '--no-inject'], { env: homeAppsEnv, encoding: 'utf8' });
    assert.equal(fs.existsSync(sandboxLauncherApp), false);

    // 5. --no-launcher skips launcher creation while still installing plugin
    const noLauncherOut = execFileSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', customAgApp, '--no-launcher', '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.match(noLauncherOut, /Skipped macOS launcher creation \(--no-launcher\)/);
    assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
    assert.equal(fs.existsSync(customLauncherApp), false);

    // 6. Missing --antigravity-app warns cleanly and skips launcher without failing plugin install
    const missingAppRes = spawnSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', path.join(tmpRoot, 'Missing.app'), '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(missingAppRes.status, 0, missingAppRes.stderr);
    assert.match(missingAppRes.stderr, /WARNING:.*not found.*skipping macOS launcher creation/i);
    assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
    assert.equal(fs.existsSync(customLauncherApp), false);

    // 7. Security: reject symlink launcher target before writing or removing
    const victimDir = path.join(tmpRoot, 'victim-app');
    const victimSentinel = path.join(victimDir, 'keep.txt');
    fs.mkdirSync(victimDir, { recursive: true });
    fs.writeFileSync(victimSentinel, 'do-not-touch\n', 'utf8');
    fs.mkdirSync(customLauncherDir, { recursive: true });
    fs.symlinkSync(victimDir, customLauncherApp);

    const symTargetInstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', customAgApp, '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(symTargetInstall.status, 0);
    assert.match(symTargetInstall.stderr, /Refusing to create macOS launcher: target path is a symlink/);
    assert.equal(fs.existsSync(path.join(victimDir, 'Contents')), false, 'Must not write through symlink target');
    assert.equal(fs.readFileSync(victimSentinel, 'utf8'), 'do-not-touch\n');

    const symTargetUninstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--uninstall', '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(symTargetUninstall.status, 0);
    assert.match(symTargetUninstall.stderr, /Refusing to remove macOS launcher: target path is a symlink/);
    assert.equal(fs.lstatSync(customLauncherApp).isSymbolicLink(), true, 'Symlink target must not be deleted');
    assert.equal(fs.readFileSync(victimSentinel, 'utf8'), 'do-not-touch\n');
    fs.unlinkSync(customLauncherApp);

    // 8. Security: reject symlink parent directory (even with trailing slash)
    const symlinkParent = path.join(tmpRoot, 'symlink-apps');
    fs.symlinkSync(victimDir, symlinkParent);
    const symParentEnv = { ...baseEnv, AGY_CLAUDE_STUDIO_LAUNCHER_DIR: `${symlinkParent}/` };

    const symParentInstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', customAgApp, '--no-inject'],
      { env: symParentEnv, encoding: 'utf8' }
    );
    assert.equal(symParentInstall.status, 0);
    assert.match(symParentInstall.stderr, /Refusing to create macOS launcher: parent directory is a symlink/);
    assert.equal(fs.existsSync(path.join(victimDir, launcherAppName)), false, 'Must not write into symlink parent');

    const symParentUninstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--uninstall', '--no-inject'],
      { env: symParentEnv, encoding: 'utf8' }
    );
    assert.equal(symParentUninstall.status, 0);
    assert.match(symParentUninstall.stderr, /Refusing to remove macOS launcher: parent directory is a symlink/);
    assert.equal(fs.readFileSync(victimSentinel, 'utf8'), 'do-not-touch\n');

    // 9. Security: refuse to overwrite or delete a foreign bundle with different CFBundleIdentifier
    fs.mkdirSync(path.join(customLauncherApp, 'Contents'), { recursive: true });
    const foreignPlist = path.join(customLauncherApp, 'Contents', 'Info.plist');
    fs.writeFileSync(
      foreignPlist,
      '<plist><dict><key>CFBundleIdentifier</key><string>com.example.foreign</string></dict></plist>\n',
      'utf8'
    );

    const foreignInstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--zip', zipFile, '--antigravity-app', customAgApp, '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(foreignInstall.status, 0);
    assert.match(foreignInstall.stderr, /Refusing to overwrite.*does not belong to Claude Studio/);
    assert.match(fs.readFileSync(foreignPlist, 'utf8'), /com\.example\.foreign/);

    const foreignUninstall = spawnSync(
      bashBin,
      [INSTALL_SH, '--uninstall', '--no-inject'],
      { env: baseEnv, encoding: 'utf8' }
    );
    assert.equal(foreignUninstall.status, 0);
    assert.match(foreignUninstall.stderr, /Refusing to remove.*does not appear to be a Claude Studio launcher/);
    assert.ok(fs.existsSync(foreignPlist), 'Foreign bundle must not be deleted');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
