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
