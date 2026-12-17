import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildZip } from '../scripts/build-common.mjs';
import {
  DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS,
  DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS,
  stripReleaseInstallTail,
  extractChangelogSection,
  selectLocalizedReleaseNotes,
  checkStudioUpdate,
  fetchReleaseNotes,
  extractZipArchive,
  parseSha256Sums,
  performArchiveSelfUpdate,
} from '../sidecars/studio/server/updater.mjs';
import { readStudioHtml } from '../sidecars/studio/server/html-bundle.mjs';

const require = createRequire(import.meta.url);
const lifecycle = require('../src/lifecycle.js');
const studioMain = require('../sidecars/studio/main.mjs');

function makeTempDir(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

// Released inject.sh, also used to exercise CRLF checkouts and edited copies.
const releasedInject = `#!/usr/bin/env bash
# Inject Claude Studio (agy-claude-studio) into Antigravity windows once.
cd "$(dirname "$0")"
echo "Injecting Claude Studio (agy-claude-studio)..."
node inject.js
`;

function writeLayout(root) {
  fs.mkdirSync(path.join(root, 'src', 'runtime'), { recursive: true });
  for (const file of ['cdp.js', 'inject.js', 'ui-runtime.js', 'style.css', 'lifecycle.js', 'runtime/theme.js']) {
    fs.writeFileSync(path.join(root, 'src', file), '/* new layout */\n');
  }
}

test('LEGACY_FLAT_ROOT_FILES contains exact 31 pre-v2.2.4 migrated and retired root files', () => {
  assert.equal(lifecycle.LEGACY_FLAT_ROOT_FILES.length, 31);
  assert.equal(new Set(lifecycle.LEGACY_FLAT_ROOT_FILES).size, 31);
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('cdp.js'));
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('ui-runtime.js'));
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('style.css'));
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('watch-hidden.vbs'));
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('launch.bat'));
  assert.ok(lifecycle.LEGACY_FLAT_ROOT_FILES.includes('launch.sh'));
});

test('cleanupLegacyFlatRootFiles removes published originals while preserving valid root, src, ops, and custom files', () => {
  const rootDir = makeTempDir('agy-cs-cleanup-');
  try {
    writeLayout(rootDir);
    fs.mkdirSync(path.join(rootDir, 'scripts', 'ops'), { recursive: true });
    fs.writeFileSync(path.join(rootDir, 'package.json'), '{"name":"agy-claude-studio"}\n', 'utf8');
    fs.writeFileSync(path.join(rootDir, 'plugin.json'), '{"name":"agy-claude-studio"}\n', 'utf8');
    fs.writeFileSync(path.join(rootDir, 'i18n-compat.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(rootDir, 'scripts', 'ops', 'user.js'), '// user script\n', 'utf8');
    fs.writeFileSync(path.join(rootDir, 'custom-user-note.txt'), 'keep me\n', 'utf8');

    for (const file of lifecycle.LEGACY_FLAT_ROOT_FILES) {
      fs.writeFileSync(path.join(rootDir, file), `legacy:${file}\n`, 'utf8');
    }

    fs.writeFileSync(path.join(rootDir, 'inject.sh'), releasedInject.replace(/\n/g, '\r\n'));
    const modifiedScript = releasedInject + '# customized\n';
    fs.writeFileSync(path.join(rootDir, 'launch.sh'), modifiedScript);
    const res = lifecycle.cleanupLegacyFlatRootFiles(rootDir);
    assert.equal(res.skipped, false);
    assert.equal(res.reason, 'cleaned');
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.removed, ['inject.sh']);
    assert.equal(fs.existsSync(path.join(rootDir, 'inject.sh')), false);
    assert.deepEqual(res.preserved, lifecycle.LEGACY_FLAT_ROOT_FILES.filter((file) => file !== 'inject.sh'));
    assert.equal(fs.readFileSync(path.join(rootDir, 'launch.sh'), 'utf8'), modifiedScript);

    assert.equal(fs.existsSync(path.join(rootDir, 'package.json')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'i18n-compat.json')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'cdp.js')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'inject.js')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'scripts', 'ops', 'user.js')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'custom-user-note.txt')), true);

    // Re-running on an already clean directory is a fast no-op
    const second = lifecycle.cleanupLegacyFlatRootFiles(rootDir);
    assert.equal(second.skipped, false);
    assert.equal(second.reason, 'already_clean');
    assert.deepEqual(second.removed, []);
    assert.deepEqual(second.errors, []);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('cleanupLegacyFlatRootFiles skips when .git directory or .git worktree file is present', () => {
  const repoDir = makeTempDir('agy-cs-gitdir-');
  const wtDir = makeTempDir('agy-cs-gitfile-');
  try {
    for (const dir of [repoDir, wtDir]) {
      writeLayout(dir);
      fs.writeFileSync(path.join(dir, 'inject.sh'), releasedInject);
      fs.writeFileSync(path.join(dir, 'src', 'cdp.js'), '// src\n', 'utf8');
      fs.writeFileSync(path.join(dir, 'cdp.js'), '// legacy\n', 'utf8');
      fs.writeFileSync(path.join(dir, 'launch.bat'), '@echo off\n', 'utf8');
    }
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(wtDir, '.git'), 'gitdir: /tmp/fake-worktree\n', 'utf8');

    const resRepo = lifecycle.cleanupLegacyFlatRootFiles(repoDir);
    assert.equal(resRepo.skipped, true);
    assert.equal(resRepo.reason, 'git_repo');
    assert.deepEqual(resRepo.removed, []);
    assert.equal(fs.existsSync(path.join(repoDir, 'cdp.js')), true);
    assert.equal(fs.existsSync(path.join(repoDir, 'launch.bat')), true);

    const resWt = lifecycle.cleanupLegacyFlatRootFiles(wtDir);
    assert.equal(resWt.skipped, true);
    assert.equal(resWt.reason, 'git_repo');
    assert.deepEqual(resWt.removed, []);
    for (const dir of [repoDir, wtDir]) assert.ok(fs.existsSync(path.join(dir, 'inject.sh')));
    assert.equal(fs.existsSync(path.join(wtDir, 'cdp.js')), true);
    assert.equal(fs.existsSync(path.join(wtDir, 'launch.bat')), true);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(wtDir, { recursive: true, force: true });
  }
});

test('cleanupLegacyFlatRootFiles skips a partial layout even when src/cdp.js exists', () => {
  const rootDir = makeTempDir('agy-cs-nosrc-');
  try {
    writeLayout(rootDir);
    fs.unlinkSync(path.join(rootDir, 'src', 'style.css'));
    fs.writeFileSync(path.join(rootDir, 'inject.sh'), releasedInject);
    fs.writeFileSync(path.join(rootDir, 'cdp.js'), '// legacy\n', 'utf8');
    fs.writeFileSync(path.join(rootDir, 'watch.bat'), '@echo off\n', 'utf8');

    const res = lifecycle.cleanupLegacyFlatRootFiles(rootDir);
    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'missing_src_layout');
    assert.deepEqual(res.removed, []);
    assert.equal(fs.existsSync(path.join(rootDir, 'cdp.js')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'watch.bat')), true);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('cleanup preserves links even when their target contains a released original', (t) => {
  const root = makeTempDir('agy-cs-link-');
  try {
    writeLayout(root);
    const original = path.join(root, 'keep');
    fs.writeFileSync(original, releasedInject);
    const link = path.join(root, 'inject.sh');
    try {
      fs.symlinkSync(original, link, 'file');
    } catch (err) {
      if (err.code !== 'EPERM') throw err;
      // Windows without symlink privileges still permits directory junctions.
      fs.symlinkSync(path.join(root, 'src'), link, 'junction');
      t.diagnostic('Tested a junction on this Windows host');
    }
    assert.deepEqual(lifecycle.cleanupLegacyFlatRootFiles(root).preserved, ['inject.sh']);
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.equal(fs.readFileSync(original, 'utf8'), releasedInject);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runSubprocessReinject executes target src/inject.js in a fresh Node subprocess', async () => {
  const pluginDir = makeTempDir('agy-cs-reinject-');
  try {
    fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
    const markerPath = path.join(pluginDir, 'reinject-marker.json');
    const stubInject = path.join(pluginDir, 'src', 'inject.js');
    fs.writeFileSync(
      stubInject,
      [
        "const fs = require('fs');",
        "const path = require('path');",
        `fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify({`,
        '  pid: process.pid,',
        '  cwd: fs.realpathSync.native(process.cwd()),',
        '  script: fs.realpathSync.native(__filename),',
        "}));",
        "console.log('reinjected-ok');",
      ].join('\n'),
      'utf8'
    );

    const res = await studioMain.runSubprocessReinject(pluginDir);
    assert.equal(res.ok, true);
    assert.equal(fs.realpathSync.native(res.scriptPath), fs.realpathSync.native(stubInject));
    assert.match(res.stdout, /reinjected-ok/);

    const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    assert.notEqual(marker.pid, process.pid);
    assert.equal(marker.cwd, pluginDir);
    assert.equal(marker.script, fs.realpathSync.native(stubInject));
  } finally {
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }
});

test('runSubprocessReinject captures stderr when subprocess exits non-zero', async () => {
  const pluginDir = makeTempDir('agy-cs-reinject-fail-');
  try {
    fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(pluginDir, 'src', 'inject.js'),
      "console.error('boom-stderr'); process.exit(2);\n",
      'utf8'
    );

    await assert.rejects(
      () => studioMain.runSubprocessReinject(pluginDir),
      (err) => {
        assert.match(err.message, /boom-stderr/);
        assert.match(err.stderr, /boom-stderr/);
        return true;
      }
    );
  } finally {
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }
});

test('v2.2.3 overlay, restart cleanup and next archive update use the installed subprocess injector', async () => {
  const tmpDir = makeTempDir('agy-cs-arch-cleanup-');
  try {
    const pluginDir = path.join(tmpDir, 'installed-plugin');
    const pluginDataDir = path.join(tmpDir, 'plugin-data');
    const releaseSrc = path.join(tmpDir, 'agy-claude-studio-2.2.4');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });
    fs.mkdirSync(path.join(releaseSrc, 'src'), { recursive: true });

    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.3' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.3' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'inject.sh'), releasedInject);
    fs.writeFileSync(path.join(pluginDir, 'launch.bat'), 'user-edited');
    writeLayout(releaseSrc);

    const markerPath = path.join(pluginDir, 'archive-reinject-marker.txt');
    fs.writeFileSync(path.join(releaseSrc, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.4' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.4' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'src', 'cdp.js'), 'module.exports = { PLUGIN_VERSION: "2.2.4" };\n', 'utf8');
    fs.writeFileSync(
      path.join(releaseSrc, 'src', 'inject.js'),
      `require('fs').writeFileSync(${JSON.stringify(markerPath)}, 'subprocess-ran:' + process.pid, 'utf8');\n`,
      'utf8'
    );

    // v2.2.3 copied the new layout over the flat install and called its cached injector.
    // Start a fresh process against the installed lifecycle as the restarted host does.
    fs.copyFileSync(new URL('../src/lifecycle.js', import.meta.url), path.join(releaseSrc, 'src', 'lifecycle.js'));
    fs.cpSync(releaseSrc, pluginDir, { recursive: true });
    assert.ok(fs.existsSync(path.join(pluginDir, 'inject.sh')));
    const restart = execFileSync(process.execPath, ['-e',
      "console.log(JSON.stringify(require('./src/lifecycle').cleanupLegacyFlatRootFiles(process.cwd())))",
    ], { cwd: pluginDir, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(restart).removed, ['inject.sh']);
    assert.equal(fs.existsSync(markerPath), false);
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ version: '2.2.5' }));
    fs.writeFileSync(path.join(releaseSrc, 'src', 'runtime', 'theme.js'), '// ui-only update v2.2.5\n', 'utf8');
    const tarFile = path.join(tmpDir, 'v2.2.5.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', tmpDir, 'agy-claude-studio-2.2.4']);
    const tarBuf = fs.readFileSync(tarFile);

    const updateOptions = {
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.2.5',
      fetchFn: async (url) => {
        if (String(url).endsWith('.tar.gz')) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => tarBuf.buffer.slice(tarBuf.byteOffset, tarBuf.byteOffset + tarBuf.byteLength),
          };
        }
        return { ok: false, status: 404 };
      },
    };
    const updRes = await studioMain.performStudioSelfUpdate(updateOptions);

    assert.equal(updRes.ok, true);
    assert.equal(updRes.mode, 'archive');
    assert.equal(updRes.version, '2.2.5');

    assert.equal(updRes.filesUpdated, true);
    assert.equal(updRes.reinjectOk, true);
    assert.equal(updRes.needsRestart, false);
    assert.equal(updRes.reinjectError, '');
    assert.equal(fs.existsSync(path.join(pluginDir, 'inject.sh')), false);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'launch.bat'), 'utf8'), 'user-edited');
    assert.equal(fs.existsSync(path.join(pluginDir, 'src', 'cdp.js')), true);
    assert.equal(fs.existsSync(markerPath), true);
    assert.match(fs.readFileSync(markerPath, 'utf8'), /^subprocess-ran:\d+$/);

    // Next archive update that modifies a persistent backend file (src/cdp.js) must require restart
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ version: '2.2.6' }));
    fs.writeFileSync(path.join(releaseSrc, 'src', 'cdp.js'), 'module.exports = { PLUGIN_VERSION: "2.2.6" };\n', 'utf8');
    const tarFile2 = path.join(tmpDir, 'v2.2.6.tar.gz');
    execFileSync('tar', ['-czf', tarFile2, '-C', tmpDir, 'agy-claude-studio-2.2.4']);
    const tarBuf2 = fs.readFileSync(tarFile2);
    const updResBackend = await studioMain.performStudioSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.2.6',
      fetchFn: async (url) => {
        if (String(url).endsWith('.tar.gz')) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => tarBuf2.buffer.slice(tarBuf2.byteOffset, tarBuf2.byteOffset + tarBuf2.byteLength),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    assert.equal(updResBackend.ok, true);
    assert.equal(updResBackend.reinjectOk, true);
    assert.equal(updResBackend.needsRestart, true);
    assert.match(updResBackend.reinjectError, /updated plugin backend/);
    const failed = await studioMain.performStudioSelfUpdate({ ...updateOptions, reinjectFn() { throw Error('activation failed'); } });
    assert.equal(failed.ok, true);
    assert.equal(failed.filesUpdated, true);
    assert.equal(failed.reinjectOk, false);
    assert.match(failed.reinjectError, /activation failed/);
    assert.equal(failed.needsRestart, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function makeStreamingResponse(buf, { chunkSize = 256, delayMs = 0, stallAfterChunks = -1 } = {}) {
  let offset = 0;
  let sentChunks = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-length' ? String(buf.length) : null) },
    body: {
      getReader() {
        let cancelled = false;
        return {
          async read() {
            if (cancelled || offset >= buf.length) return { done: true, value: undefined };
            if (stallAfterChunks >= 0 && sentChunks >= stallAfterChunks) {
              return await new Promise(() => {});
            }
            if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
            if (cancelled) return { done: true, value: undefined };
            const end = Math.min(buf.length, offset + chunkSize);
            const slice = buf.subarray(offset, end);
            offset = end;
            sentChunks += 1;
            return { done: false, value: new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength) };
          },
          async cancel() {
            cancelled = true;
          },
        };
      },
    },
  };
}

function makePluginFixture(tmpDir, version = '2.6.0') {
  const pluginDir = path.join(tmpDir, 'installed-plugin');
  const pluginDataDir = path.join(pluginDir, 'plugin_data');
  fs.mkdirSync(path.join(pluginDir, 'src', 'runtime'), { recursive: true });
  fs.mkdirSync(pluginDataDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version }), 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version }), 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'src', 'runtime', 'theme.js'), `// ui v${version}\n`, 'utf8');
  fs.writeFileSync(path.join(pluginDataDir, 'config.json'), JSON.stringify({ palette: 'obsidian' }), 'utf8');
  return { pluginDir, pluginDataDir };
}

function makePluginZipBuffer(version = '2.7.0') {
  return buildZip([
    { name: 'agy-claude-studio/plugin.json', data: JSON.stringify({ name: 'agy-claude-studio', version }) },
    { name: 'agy-claude-studio/package.json', data: JSON.stringify({ name: 'agy-claude-studio', version }) },
    { name: 'agy-claude-studio/src/runtime/theme.js', data: `// ui v${version}\n` },
    { name: 'agy-claude-studio/plugin_data/config.json', data: JSON.stringify({ palette: 'clobbered' }) },
  ]);
}

test('Issue #49: archive self-update prefers slim Release plugin ZIP with SHA256 verification and streaming chunks', async () => {
  assert.equal(DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS, 120000);
  assert.equal(DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS, 30000);

  const tmpDir = makeTempDir('agy-cs-zip-upd-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    const zipBuf = makePluginZipBuffer('2.7.0');
    const sha = createHash('sha256').update(zipBuf).digest('hex');
    const sumsText = `${sha}  Claude-Studio-v2.7.0-plugin.zip\n`;
    const fetchedUrls = [];
    let tarCalled = false;

    const res = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      fetchFn: async (url) => {
        fetchedUrls.push(url);
        if (url.endsWith('/Claude-Studio-v2.7.0-plugin.zip')) {
          return makeStreamingResponse(zipBuf, { chunkSize: 64, delayMs: 2 });
        }
        if (url.endsWith('/SHA256SUMS.txt')) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => Buffer.from(sumsText, 'utf8'),
          };
        }
        throw new Error(`Unexpected URL fetched: ${url}`);
      },
      execFn: () => {
        tarCalled = true;
        throw new Error('tar should not be called when plugin ZIP succeeds');
      },
      reinjectFn: async () => ({ ok: true }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.mode, 'archive');
    assert.equal(res.packageFormat, 'plugin-zip');
    assert.equal(res.version, '2.7.0');
    assert.equal(res.needsRestart, false);
    assert.equal(tarCalled, false);
    assert.deepEqual(fetchedUrls, [
      'https://github.com/eosglyph/agy-claude-studio/releases/download/v2.7.0/Claude-Studio-v2.7.0-plugin.zip',
      'https://github.com/eosglyph/agy-claude-studio/releases/download/v2.7.0/SHA256SUMS.txt',
    ]);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'runtime', 'theme.js'), 'utf8'), '// ui v2.7.0\n');
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'config.json'), 'utf8')).palette, 'obsidian');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49: SHA256SUMS mismatch fails closed without falling back to tarball or touching files', async () => {
  const tmpDir = makeTempDir('agy-cs-zip-badsha-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    const zipBuf = makePluginZipBuffer('2.7.0');
    const fetchedUrls = [];

    const res = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      fetchFn: async (url) => {
        fetchedUrls.push(url);
        if (url.endsWith('/Claude-Studio-v2.7.0-plugin.zip')) {
          return { ok: true, status: 200, arrayBuffer: async () => zipBuf };
        }
        if (url.endsWith('/SHA256SUMS.txt')) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => Buffer.from(`${'0'.repeat(64)}  Claude-Studio-v2.7.0-plugin.zip\n`, 'utf8'),
          };
        }
        throw new Error(`Should not fall back on checksum mismatch: ${url}`);
      },
      reinjectFn: async () => ({ ok: true }),
    });

    assert.equal(res.ok, false);
    assert.equal(res.reason, 'archive_checksum_mismatch');
    assert.equal(res.filesUpdated, false);
    assert.equal(fetchedUrls.some((u) => u.includes('/archive/refs/tags/')), false);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'runtime', 'theme.js'), 'utf8'), '// ui v2.6.0\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49: 404 on slim plugin ZIP falls back cleanly to source tarball', async () => {
  const tmpDir = makeTempDir('agy-cs-zip-fallback-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    const releaseSrc = path.join(tmpDir, 'agy-claude-studio-2.7.0');
    fs.mkdirSync(path.join(releaseSrc, 'src'), { recursive: true });
    fs.writeFileSync(path.join(releaseSrc, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }));
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }));
    fs.writeFileSync(path.join(releaseSrc, 'src', 'ui-runtime.js'), '// ui tar v2.7.0\n');
    const tarFile = path.join(tmpDir, 'v2.7.0.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', tmpDir, 'agy-claude-studio-2.7.0']);
    const tarBuf = fs.readFileSync(tarFile);

    const fetchedUrls = [];
    const res = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      fetchFn: async (url) => {
        fetchedUrls.push(url);
        if (url.endsWith('.zip')) return { ok: false, status: 404 };
        if (url.endsWith('.tar.gz')) return makeStreamingResponse(tarBuf, { chunkSize: 128 });
        return { ok: false, status: 404 };
      },
      reinjectFn: async () => ({ ok: true }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.packageFormat, 'tarball');
    assert.equal(res.version, '2.7.0');
    assert.equal(fetchedUrls.length, 2);
    assert.ok(fetchedUrls[0].endsWith('/Claude-Studio-v2.7.0-plugin.zip'));
    assert.ok(fetchedUrls[1].endsWith('/archive/refs/tags/v2.7.0.tar.gz'));
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'ui-runtime.js'), 'utf8'), '// ui tar v2.7.0\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49: streaming idle timeout resets on active chunks and surfaces archive_download_timeout on stall or total cap', async () => {
  const tmpDir = makeTempDir('agy-cs-zip-timeout-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    const zipBuf = makePluginZipBuffer('2.7.0');
    const chunkSize = Math.max(16, Math.ceil(zipBuf.length / 5));

    // A. Slow but actively progressing stream exceeds idleTimeoutMs in total duration yet succeeds
    const slowOk = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      timeoutMs: 1200,
      idleTimeoutMs: 90,
      fetchFn: async (url) => {
        if (url.endsWith('.zip')) return makeStreamingResponse(zipBuf, { chunkSize, delayMs: 35 });
        return { ok: false, status: 404 };
      },
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(slowOk.ok, true);
    assert.equal(slowOk.packageFormat, 'plugin-zip');

    // B. Stalled stream triggers clean archive_download_timeout (not raw AbortError copy)
    const stalled = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.1',
      timeoutMs: 400,
      idleTimeoutMs: 50,
      fetchFn: async () => makeStreamingResponse(zipBuf, { chunkSize: 32, stallAfterChunks: 1 }),
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(stalled.ok, false);
    assert.equal(stalled.reason, 'archive_download_timeout');
    assert.equal(stalled.filesUpdated, false);
    assert.doesNotMatch(stalled.error, /This operation was aborted/i);
    assert.match(stalled.error, /stalled|timed out/i);

    // C. Total timeout cap stops an endlessly trickling stream
    const totalExpired = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.2',
      timeoutMs: 110,
      idleTimeoutMs: 80,
      fetchFn: async () => makeStreamingResponse(zipBuf, { chunkSize: 16, delayMs: 40 }),
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(totalExpired.ok, false);
    assert.equal(totalExpired.reason, 'archive_download_timeout');
    assert.equal(totalExpired.filesUpdated, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49: extractZipArchive rejects traversal, absolute paths, CRC mismatch, and Unix symlinks; Studio UI localizes timeout errors', () => {
  const tmpDir = makeTempDir('agy-cs-zip-sec-');
  try {
    assert.equal(parseSha256Sums(`${'a'.repeat(64)}  *Claude-Studio-v2.6.0-plugin.zip\n`).get('Claude-Studio-v2.6.0-plugin.zip'), 'a'.repeat(64));

    const traversalZip = buildZip([{ name: '../escape.txt', data: 'bad' }]);
    assert.throws(() => extractZipArchive(traversalZip, path.join(tmpDir, 'out1')), /Unsafe ZIP entry path/);

    const absZip = buildZip([{ name: '/etc/passwd', data: 'bad' }]);
    assert.throws(() => extractZipArchive(absZip, path.join(tmpDir, 'out2')), /Unsafe ZIP entry path/);

    const driveZip = buildZip([{ name: 'C:evil.txt', data: 'bad' }]);
    assert.throws(() => extractZipArchive(driveZip, path.join(tmpDir, 'out3')), /Unsafe ZIP entry path/);

    const badCrcZip = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'hello world' }]));
    // Flip matching bit in both Local File Header and Central Directory CRC32 so post-inflate CRC check catches corruption
    badCrcZip[14] ^= 0xff;
    const cdSig = badCrcZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    badCrcZip[cdSig + 16] ^= 0xff;
    assert.throws(() => extractZipArchive(badCrcZip, path.join(tmpDir, 'out4')), /CRC32 mismatch/);

    const symlinkZip = Buffer.from(buildZip([{ name: 'agy-claude-studio/link.txt', data: 'target' }]));
    const cdPos = symlinkZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    symlinkZip.writeUInt16LE((3 << 8) | 20, cdPos + 4); // Unix creator
    symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdPos + 38); // S_IFLNK
    assert.throws(() => extractZipArchive(symlinkZip, path.join(tmpDir, 'out5')), /unsupported file type/);

    // Verify all 5 locales & actions.js handle archive_download_timeout and archive_checksum_mismatch
    const locSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/localization.js', import.meta.url), 'utf8');
    const actSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/actions.js', import.meta.url), 'utf8');
    assert.equal((locSrc.match(/\bupgradeTimeout:/g) || []).length, 5);
    assert.equal((locSrc.match(/\bupgradeChecksumMismatch:/g) || []).length, 5);
    assert.match(actSrc, /data\?\.reason === 'archive_download_timeout'/);
    assert.match(actSrc, /data\?\.reason === 'archive_checksum_mismatch'/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49 hardening: invalid/empty/conflicting/oversize SHA256SUMS fail closed and primary gzip does not run tar directly', async () => {
  const tmpDir = makeTempDir('agy-cs-zip-hard1-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    const zipBuf = makePluginZipBuffer('2.7.0');
    const sha = createHash('sha256').update(zipBuf).digest('hex');

    const badManifestCases = [
      { label: 'empty 200', status: 200, body: '' },
      { label: 'malformed HTML 200', status: 200, body: '<html>error</html>' },
      { label: 'missing entry', status: 200, body: `${sha}  Claude-Studio-v2.7.0-Windows-x64.exe\n` },
      { label: 'conflicting duplicates', status: 200, body: `${sha}  Claude-Studio-v2.7.0-plugin.zip\n${'b'.repeat(64)}  Claude-Studio-v2.7.0-plugin.zip\n` },
      { label: 'oversize > 256 KiB', status: 200, body: `${sha}  Claude-Studio-v2.7.0-plugin.zip\n` + 'x'.repeat(270 * 1024) },
      { label: 'HTTP 500 error', status: 500, body: 'server error' },
    ];

    for (const tc of badManifestCases) {
      const urls = [];
      const res = await performArchiveSelfUpdate({
        pluginDir,
        pluginDataDir,
        targetTag: 'v2.7.0',
        fetchFn: async (url) => {
          urls.push(url);
          if (url.endsWith('.zip')) return { ok: true, status: 200, arrayBuffer: async () => zipBuf };
          if (url.endsWith('SHA256SUMS.txt')) {
            return { ok: tc.status === 200, status: tc.status, arrayBuffer: async () => Buffer.from(tc.body, 'utf8') };
          }
          throw new Error(`Unexpected fallback for ${tc.label}: ${url}`);
        },
        reinjectFn: async () => ({ ok: true }),
      });
      assert.equal(res.ok, false, `expected fail closed for ${tc.label}`);
      assert.equal(res.reason, 'archive_checksum_mismatch', `expected checksum failure for ${tc.label}`);
      assert.equal(res.filesUpdated, false);
      assert.equal(urls.some((u) => u.endsWith('.tar.gz')), false, `must not fall back to tar for ${tc.label}`);
    }

    // Primary .zip URL returning gzip bytes must NOT execute tar on the .zip URL; it must fall back to explicit .tar.gz URL
    const fakeGzip = Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), Buffer.alloc(120, 0x41)]);
    const urls = [];
    let tarExecuted = false;
    const gzipOnZipRes = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      fetchFn: async (url) => {
        urls.push(url);
        if (url.endsWith('.zip')) return { ok: true, status: 200, arrayBuffer: async () => fakeGzip };
        return { ok: false, status: 404 };
      },
      execFn: () => {
        tarExecuted = true;
        throw new Error('tar must not run on gzip returned by .zip URL');
      },
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(gzipOnZipRes.ok, false);
    assert.equal(tarExecuted, false);
    assert.deepEqual(urls, [
      'https://github.com/eosglyph/agy-claude-studio/releases/download/v2.7.0/Claude-Studio-v2.7.0-plugin.zip',
      'https://github.com/eosglyph/agy-claude-studio/archive/refs/tags/v2.7.0.tar.gz',
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49 hardening: hanging/rejecting reader.cancel never blocks timeout, non-OK/oversize cancel body, and idle stall falls back to tar within total deadline', async () => {
  const tmpDir = makeTempDir('agy-cs-zip-hard2-');
  try {
    const { pluginDir, pluginDataDir } = makePluginFixture(tmpDir, '2.6.0');
    let cancelCalls = 0;

    // 1. Hanging reader.cancel() after stalled read() must return promptly without blocking
    const t0 = Date.now();
    const resHang = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      timeoutMs: 90,
      idleTimeoutMs: 30,
      fetchFn: async () => ({
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              read: () => new Promise(() => {}),
              cancel: () => {
                cancelCalls += 1;
                return new Promise(() => {});
              },
            };
          },
        },
      }),
      reinjectFn: async () => ({ ok: true }),
    });
    const elapsed = Date.now() - t0;
    assert.equal(resHang.ok, false);
    assert.equal(resHang.reason, 'archive_download_timeout');
    assert.ok(cancelCalls >= 1, 'reader.cancel must be invoked on timeout');
    assert.ok(elapsed < 1000, `hanging reader.cancel must not stall caller (took ${elapsed}ms)`);

    // 2. Non-OK 404 and oversize Content-Length both cancel unconsumed response body
    let bodyCancelCount = 0;
    const resOversize = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      fetchFn: async (url) => {
        if (url.endsWith('.zip')) {
          return {
            ok: false,
            status: 404,
            body: { cancel: () => { bodyCancelCount += 1; return Promise.resolve(); } },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(64 * 1024 * 1024) : null) },
          body: { cancel: () => { bodyCancelCount += 1; return Promise.reject(new Error('ignore cancel rejection')); } },
        };
      },
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(resOversize.ok, false);
    assert.equal(bodyCancelCount, 2, 'both 404 and oversize responses must cancel their bodies');

    // 3. Idle stall on .zip CDN falls back to .tar.gz and succeeds within shared total deadline
    const releaseSrc = path.join(tmpDir, 'agy-claude-studio-2.7.0');
    fs.mkdirSync(path.join(releaseSrc, 'src'), { recursive: true });
    fs.writeFileSync(path.join(releaseSrc, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }));
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }));
    fs.writeFileSync(path.join(releaseSrc, 'src', 'ui-runtime.js'), '// fallback after idle stall\n');
    const tarFile = path.join(tmpDir, 'v2.7.0.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', tmpDir, 'agy-claude-studio-2.7.0']);
    const tarBuf = fs.readFileSync(tarFile);

    const stallFallback = await performArchiveSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.7.0',
      timeoutMs: 2000,
      idleTimeoutMs: 40,
      fetchFn: async (url) => {
        if (url.endsWith('.zip')) {
          return {
            ok: true,
            status: 200,
            body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: () => Promise.resolve() }) },
          };
        }
        return makeStreamingResponse(tarBuf, { chunkSize: 128 });
      },
      reinjectFn: async () => ({ ok: true }),
    });
    assert.equal(stallFallback.ok, true);
    assert.equal(stallFallback.packageFormat, 'tarball');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'ui-runtime.js'), 'utf8'), '// fallback after idle stall\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #49 hardening: extractZipArchive enforces CD/Local header parity, ZIP64/multi-disk limits, collisions, and Windows illegal names', () => {
  const tmpDir = makeTempDir('agy-cs-zip-hard3-');
  try {
    // 1. Local/Central filename mismatch
    const nameMismatch = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    const lfhNameOff = 30;
    nameMismatch[lfhNameOff] = 'X'.charCodeAt(0);
    assert.throws(() => extractZipArchive(nameMismatch, path.join(tmpDir, 'm1')), /filename mismatch/);

    // 2. Local/Central compression method mismatch
    const methodMismatch = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    methodMismatch.writeUInt16LE(0, 8); // local method = store, CD = deflate
    assert.throws(() => extractZipArchive(methodMismatch, path.join(tmpDir, 'm2')), /header mismatch/);

    // 3. Entry diskNumberStart != 0
    const badDisk = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    const cdStart = badDisk.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    badDisk.writeUInt16LE(1, cdStart + 34);
    assert.throws(() => extractZipArchive(badDisk, path.join(tmpDir, 'm3')), /multi-disk/);

    // 4. Entry ZIP64 sentinel
    const zip64Entry = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    const cd64 = zip64Entry.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    zip64Entry.writeUInt32LE(0xffffffff, cd64 + 24);
    assert.throws(() => extractZipArchive(zip64Entry, path.join(tmpDir, 'm4')), /ZIP64/);

    // 5. Windows illegal names (colon/ADS, reserved device name, trailing dot/space)
    for (const badName of ['agy-claude-studio/file:stream', 'agy-claude-studio/CON.txt', 'agy-claude-studio/trailing.', 'agy-claude-studio/space ']) {
      const z = buildZip([{ name: badName, data: 'x' }]);
      assert.throws(() => extractZipArchive(z, path.join(tmpDir, 'w_' + Math.random().toString(36).slice(2))), /Unsafe ZIP entry path/);
    }

    // 6. Case-insensitive duplicate file & file/dir collision
    const dupCase = buildZip([
      { name: 'agy-claude-studio/ReadMe.md', data: 'a' },
      { name: 'agy-claude-studio/readme.md', data: 'b' },
    ]);
    assert.throws(() => extractZipArchive(dupCase, path.join(tmpDir, 'd1')), /Duplicate or conflicting/);

    const fileDirCollision = buildZip([
      { name: 'agy-claude-studio/foo', data: 'file' },
      { name: 'agy-claude-studio/foo/bar.txt', data: 'child' },
    ]);
    assert.throws(() => extractZipArchive(fileDirCollision, path.join(tmpDir, 'd2')), /collision/);

    const dupDir = buildZip([
      { name: 'agy-claude-studio/sub/', data: '' },
      { name: 'agy-claude-studio/sub/', data: '' },
    ]);
    assert.throws(() => extractZipArchive(dupDir, path.join(tmpDir, 'd3')), /Duplicate ZIP directory/);

    // 7. Local bit-3 data descriptor mismatch & Local ZIP64 sentinel & excessive path depth
    const bit3Mismatch = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    bit3Mismatch.writeUInt16LE(bit3Mismatch.readUInt16LE(6) | 0x0008, 6);
    assert.throws(() => extractZipArchive(bit3Mismatch, path.join(tmpDir, 'm5')), /header mismatch/);

    const localZip64 = Buffer.from(buildZip([{ name: 'agy-claude-studio/a.txt', data: 'abc' }]));
    const cdBit3 = localZip64.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    localZip64.writeUInt16LE(localZip64.readUInt16LE(6) | 0x0008, 6);
    localZip64.writeUInt16LE(localZip64.readUInt16LE(cdBit3 + 8) | 0x0008, cdBit3 + 8);
    localZip64.writeUInt32LE(0xffffffff, 18);
    assert.throws(() => extractZipArchive(localZip64, path.join(tmpDir, 'm6')), /ZIP64/);

    const deepPath = 'agy-claude-studio/' + Array.from({ length: 34 }, (_, i) => `d${i}`).join('/') + '/a.txt';
    assert.throws(() => extractZipArchive(buildZip([{ name: deepPath, data: 'x' }]), path.join(tmpDir, 'm7')), /Unsafe ZIP entry path/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('release notes parser strips install boilerplate, extracts CHANGELOG tag sections, and localizes zh/en', () => {
  const realChangelog = fs.readFileSync(path.resolve('CHANGELOG.md'), 'utf8');
  const v260 = extractChangelogSection(realChangelog, 'v2.6.0');
  assert.ok(v260.includes('### v2.6.0 更新亮点'));
  assert.ok(v260.includes("### What's New in v2.6.0"));
  assert.ok(!v260.includes('## [v2.5.1]'));
  assert.ok(!v260.includes('Full Changelog'));

  const zh = selectLocalizedReleaseNotes(v260, 'zh-CN');
  assert.ok(zh.includes('#### 新功能'));
  assert.ok(!zh.includes('#### New Features'));

  const en = selectLocalizedReleaseNotes(v260, 'en');
  assert.ok(en.includes('#### New Features'));
  assert.ok(!en.includes('#### 新功能'));

  const ja = selectLocalizedReleaseNotes(v260, 'ja');
  assert.ok(ja.includes('#### New Features'));
  assert.ok(!ja.includes('#### 新功能'));

  const withInstallTail = `${v260}\n\n## 下载与安装 / Downloads & Install\n\n\`\`\`text\n帮我装一下\n\`\`\`\n`;
  const stripped = stripReleaseInstallTail(withInstallTail);
  assert.ok(!stripped.includes('下载与安装'));
  assert.ok(!stripped.includes('帮我装一下'));

  const singleLang = '#### Beta Fixes\n- **Fast ZIP**: fixed timeout';
  assert.equal(selectLocalizedReleaseNotes(singleLang, 'zh-CN'), singleLang);

  // P2-3 regression: stable lookup must not match a prerelease heading sharing the same core prefix
  const mixedChangelog = [
    '# Changelog',
    '## [v2.7.0-beta.1] - 2026-12-16',
    'BETA_ONLY',
    '## [v2.7.0 (Upstream)] - 2026-12-16',
    'UPSTREAM_ONLY',
    '## [v2.7.0] - 2026-12-17',
    'STABLE_ONLY',
    '## [v2.8.0 (Upstream)] - 2026-12-18',
    'FALLBACK_UPSTREAM_ONLY',
  ].join('\n');
  assert.equal(extractChangelogSection(mixedChangelog, 'v2.7.0'), 'STABLE_ONLY');
  assert.equal(extractChangelogSection(mixedChangelog, 'v2.7.0-beta.1'), 'BETA_ONLY');
  assert.equal(extractChangelogSection(mixedChangelog, 'v2.8.0'), 'FALLBACK_UPSTREAM_ONLY');
});

test('checkStudioUpdate surfaces cleaned releaseNotes and fetchReleaseNotes falls back cleanly across raw CHANGELOG and tag API', async () => {
  const sampleBody = '> [中文](#zh) · [English](#en)\n\n### v2.7.0 更新亮点\n\n- **更新说明弹窗**：升级前可查看说明。\n\n---\n\n### What\'s New in v2.7.0\n\n- **Upgrade Notes Modal**: Preview changes before updating.\n\n## 下载与安装 / Downloads & Install\nInstall guide';
  const stableRes = await checkStudioUpdate({
    currentVersion: '2.6.0',
    includePrerelease: false,
    execFn: () => '',
    fetchFn: async (url) => {
      assert.ok(String(url).includes('/releases/latest'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v2.7.0',
          name: 'v2.7.0',
          published_at: '2026-12-16T00:00:00Z',
          html_url: 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.7.0',
          body: sampleBody,
        }),
      };
    },
  });
  assert.equal(stableRes.ok, true);
  assert.equal(stableRes.hasUpdate, true);
  assert.ok(stableRes.releaseNotes.includes('更新说明弹窗'));
  assert.ok(!stableRes.releaseNotes.includes('下载与安装'));

  // Reject unsafe tag input
  const badTag = await fetchReleaseNotes({ tag: '../etc/passwd', fetchFn: async () => { throw new Error('should not fetch'); } });
  assert.equal(badTag.ok, false);
  assert.equal(badTag.error, 'invalid_tag');

  // Primary raw CHANGELOG at tag -> fallback to GitHub tag API when tag changelog is missing (e.g. beta)
  const seenUrls = [];
  const betaNotes = await fetchReleaseNotes({
    tag: 'v2.7.0-beta.1',
    fetchFn: async (url) => {
      seenUrls.push(String(url));
      if (String(url).includes('raw.githubusercontent.com')) {
        return { ok: false, status: 404, text: async () => '' };
      }
      if (String(url).includes('/releases/tags/v2.7.0-beta.1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ body: '### Beta Preview\n- **Test item**\n\n## 下载与安装\nskip' }),
        };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(betaNotes.ok, true);
  assert.equal(betaNotes.source, 'github-release-tag-api');
  assert.ok(betaNotes.releaseNotes.includes('Test item'));
  assert.ok(!betaNotes.releaseNotes.includes('下载与安装'));
  assert.ok(seenUrls[0].includes('raw.githubusercontent.com/eosglyph/agy-claude-studio/v2.7.0-beta.1/CHANGELOG.md'));

  // Raw CHANGELOG extraction on tag
  const changelogNotes = await fetchReleaseNotes({
    tag: '2.7.0',
    fetchFn: async (url) => {
      if (String(url).includes('/v2.7.0/CHANGELOG.md')) {
        return {
          ok: true,
          status: 200,
          text: async () => '# Changelog\n\n## [v2.7.0] - 2026-12-16\n\n### v2.7.0 更新亮点\n\n- **新增更新说明**\n\n## [v2.6.0] - 2026-12-15\n\nOld\n',
        };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(changelogNotes.ok, true);
  assert.equal(changelogNotes.source, 'raw-changelog-tag');
  assert.ok(changelogNotes.releaseNotes.includes('新增更新说明'));
  assert.ok(!changelogNotes.releaseNotes.includes('Old'));
});

test('Studio UI upgrade confirmation modal previews notes safely, preserves header pill on cancel, and upgrades on confirm', async () => {
  const html = readStudioHtml('claude', false);
  assert.match(html, /<dialog\s+id="upgrade-notes-modal"[^>]*closedby="any"[^>]*aria-labelledby="upgrade-notes-title"/);
  assert.match(html, /const handleUpgradeTrigger\s*=\s*\(\)\s*=>\s*\(typeof openUpgradeNotesModal === 'function'\s*\?\s*openUpgradeNotesModal\(\)\s*:\s*triggerSelfUpdate\(\)\)/);
  assert.match(html, /btn-header-upgrade'\)\?\.addEventListener\('click',\s*handleUpgradeTrigger\)/);
  assert.match(html, /btn-self-update'\)\.addEventListener\('click',\s*handleUpgradeTrigger\)/);

  // Extract and exercise the update-and-chrome.js modal & safe markdown renderer in isolation
  const localizationSrc = fs.readFileSync(path.resolve('sidecars/studio/ui/scripts/localization.js'), 'utf8');
  const updateChromeSrc = fs.readFileSync(path.resolve('sidecars/studio/ui/scripts/update-and-chrome.js'), 'utf8');

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.childNodes = this.children;
      this.attrs = {};
      this.listeners = {};
      this.className = '';
      this.textContent = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.returnValue = '';
      this.scrollTop = 0;
      this.style = {};
      this.classList = {
        set: new Set(),
        add: (...cls) => cls.forEach((c) => this.classList.set.add(c)),
        remove: (...cls) => cls.forEach((c) => this.classList.set.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (this.classList.set.has(c)) this.classList.set.delete(c);
            else this.classList.set.add(c);
          } else if (force) this.classList.set.add(c);
          else this.classList.set.delete(c);
        },
        contains: (c) => this.classList.set.has(c),
      };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); }
    appendChild(child) { this.children.push(child); return child; }
    append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    dispatch(type, ev = {}) {
      for (const fn of this.listeners[type] || []) fn(ev);
    }
    showModal() {
      this.open = true;
      this.hidden = false;
    }
    close(val = '') {
      this.returnValue = val;
      this.open = false;
      this.dispatch('close', {});
    }
  }
  // Reset children when textContent is cleared
  Object.defineProperty(FakeElement.prototype, 'textContent', {
    get() {
      if (this._text !== undefined) return this._text;
      return this.children.map((c) => c.textContent || '').join('');
    },
    set(v) {
      this._text = String(v);
      this.children.length = 0;
    },
  });

  const ids = [
    'btn-header-upgrade', 'upgrade-notes-modal', 'upgrade-notes-ver', 'upgrade-notes-beta',
    'upgrade-notes-title', 'upgrade-notes-meta', 'upgrade-notes-body', 'upgrade-notes-link',
    'btn-upgrade-notes-close', 'btn-upgrade-notes-cancel', 'btn-upgrade-notes-confirm',
  ];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement(id === 'upgrade-notes-modal' ? 'dialog' : 'div')]));
  const fakeDoc = {
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
  };

  let selfUpdateCalls = 0;
  let lastConfirmedTarget = null;
  let notesApiCalls = 0;
  const ctx = {
    document: fakeDoc,
    URL,
    currentConfig: { language: 'zh-CN' },
    lastStatus: { version: '2.6.0', update: { canAutoUpdate: true, updateMode: 'archive' } },
    lastUpdateCheck: {
      ok: true,
      hasUpdate: true,
      currentVersion: '2.6.0',
      latestVersion: '2.7.0',
      latestTag: 'v2.7.0',
      isPrerelease: false,
      canAutoUpdate: true,
      updateMode: 'archive',
      publishedAt: '2026-12-16T08:00:00Z',
      releaseUrl: 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.7.0',
      releaseNotes: '### v2.7.0 更新亮点\n\n#### 新功能\n- **更新预览（[#50](https://github.com/eosglyph/agy-claude-studio/pull/50)）**：支持 `safe` 渲染与 [bad](javascript:alert(1)) 过滤。\n\n---\n\n### What\'s New in v2.7.0\n\n#### New Features\n- English only',
    },
    getT: () => ctx.TEXTS['zh-CN'],
    triggerSelfUpdate: async (confirmedTarget) => {
      selfUpdateCalls += 1;
      lastConfirmedTarget = confirmedTarget || null;
    },
    apiFetch: async (path) => {
      if (path === '/api/release-notes') {
        notesApiCalls += 1;
        return {
          ok: true,
          json: async () => ({ ok: true, tag: 'v2.7.0', releaseNotes: '#### 新功能\n- **延迟拉取成功**' }),
        };
      }
      return { ok: false };
    },
  };

  const fn = new Function(
    'ctx',
    `with (ctx) {\n${localizationSrc}\nctx.TEXTS = TEXTS;\n${updateChromeSrc}\nreturn { openUpgradeNotesModal, closeUpgradeNotesModal, renderHeaderUpgradePill, setUpgradePillHostedByDock };\n}`,
  );
  const api = fn(ctx);

  // 1. Header pill is shown; opening modal renders Chinese notes safely and strips javascript: link
  api.renderHeaderUpgradePill();
  assert.equal(byId['btn-header-upgrade'].hidden, false);
  // When Dock hosts the upgrade pill, inner iframe pill hides cleanly; when Dock releases, it restores
  api.setUpgradePillHostedByDock(true);
  assert.equal(byId['btn-header-upgrade'].hidden, true);
  api.setUpgradePillHostedByDock(false);
  assert.equal(byId['btn-header-upgrade'].hidden, false);

  api.openUpgradeNotesModal();
  assert.equal(byId['upgrade-notes-modal'].open, true);
  assert.equal(byId['upgrade-notes-ver'].textContent, 'v2.6.0 → v2.7.0');
  assert.equal(byId['btn-upgrade-notes-confirm'].textContent, '继续更新');
  assert.equal(selfUpdateCalls, 0);

  const collectText = (node) => (node.children?.length ? node.children.map(collectText).join('') : (node.textContent || ''));
  const collectLinks = (node, out = []) => {
    if (node.tagName === 'A') out.push(node.href);
    for (const c of node.children || []) collectLinks(c, out);
    return out;
  };
  const collectTags = (node, tag, out = []) => {
    if (node.tagName === tag) out.push(node);
    for (const c of node.children || []) collectTags(c, tag, out);
    return out;
  };
  const bodyText = collectText(byId['upgrade-notes-body']);
  assert.ok(bodyText.includes('新功能'));
  assert.ok(bodyText.includes('更新预览'));
  assert.ok(!bodyText.includes('English only'));
  const links = collectLinks(byId['upgrade-notes-body']);
  assert.deepEqual(links, ['https://github.com/eosglyph/agy-claude-studio/pull/50']);

  // 1b. Verbose multi-item release notes render as compact expandable <details> and drop redundant lead paragraph
  byId['btn-upgrade-notes-cancel'].dispatch('click');
  ctx.lastUpdateCheck.releaseNotes = [
    '### v2.7.0 更新亮点',
    '',
    '这是一段会被精简掉的冗余导语。',
    '',
    '#### 新功能',
    '- **功能一（[#51](https://github.com/eosglyph/agy-claude-studio/pull/51)）**：这里是第一条很长的详细说明。',
    '- **功能二**：这里是第二条很长的详细说明。',
    '- **功能三**：这里是第三条很长的详细说明。',
  ].join('\n');
  api.openUpgradeNotesModal();
  const detailsEls = collectTags(byId['upgrade-notes-body'], 'DETAILS');
  assert.equal(detailsEls.length, 3);
  const compactText = collectText(byId['upgrade-notes-body']);
  assert.ok(!compactText.includes('这是一段会被精简掉的冗余导语'));
  assert.ok(compactText.includes('功能一'));

  // 2. Canceling modal keeps header upgrade pill visible and does NOT trigger upgrade
  byId['btn-upgrade-notes-cancel'].dispatch('click');
  assert.equal(byId['upgrade-notes-modal'].open, false);
  assert.equal(selfUpdateCalls, 0);
  assert.equal(ctx.lastUpdateCheck.hasUpdate, true);
  api.renderHeaderUpgradePill();
  assert.equal(byId['btn-header-upgrade'].hidden, false);

  // 3. On-demand /api/release-notes fetch when releaseNotes was empty, then confirm installs the reviewed tag even if lastUpdateCheck mutates while open (P1-1)
  ctx.lastUpdateCheck.releaseNotes = '';
  ctx.lastUpdateCheck.releaseUrl = 'https://evil.example/phish';
  api.openUpgradeNotesModal();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notesApiCalls, 1);
  assert.ok(collectText(byId['upgrade-notes-body']).includes('延迟拉取成功'));
  // Mutate global lastUpdateCheck to a different beta release while modal is still open
  ctx.lastUpdateCheck = {
    ...ctx.lastUpdateCheck,
    latestVersion: '2.8.0-beta.1',
    latestTag: 'v2.8.0-beta.1',
  };
  byId['btn-upgrade-notes-confirm'].dispatch('click');
  assert.equal(byId['upgrade-notes-modal'].open, false);
  assert.equal(selfUpdateCalls, 1);
  assert.equal(lastConfirmedTarget?.targetTag, 'v2.7.0');
  assert.equal(lastConfirmedTarget?.releaseUrl, 'https://github.com/eosglyph/agy-claude-studio/releases/latest');
});
