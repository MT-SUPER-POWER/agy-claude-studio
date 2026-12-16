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
  extractZipArchive,
  parseSha256Sums,
  performArchiveSelfUpdate,
} from '../sidecars/studio/server/updater.mjs';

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
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const file of ['cdp.js', 'inject.js', 'ui-runtime.js', 'style.css', 'lifecycle.js']) {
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
    fs.writeFileSync(path.join(releaseSrc, 'src', 'ui-runtime.js'), '// ui-only update v2.2.5\n', 'utf8');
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
  fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
  fs.mkdirSync(pluginDataDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version }), 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version }), 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'src', 'ui-runtime.js'), `// ui v${version}\n`, 'utf8');
  fs.writeFileSync(path.join(pluginDataDir, 'config.json'), JSON.stringify({ palette: 'obsidian' }), 'utf8');
  return { pluginDir, pluginDataDir };
}

function makePluginZipBuffer(version = '2.7.0') {
  return buildZip([
    { name: 'agy-claude-studio/plugin.json', data: JSON.stringify({ name: 'agy-claude-studio', version }) },
    { name: 'agy-claude-studio/package.json', data: JSON.stringify({ name: 'agy-claude-studio', version }) },
    { name: 'agy-claude-studio/src/ui-runtime.js', data: `// ui v${version}\n` },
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
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'ui-runtime.js'), 'utf8'), '// ui v2.7.0\n');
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
    assert.equal(fs.readFileSync(path.join(pluginDir, 'src', 'ui-runtime.js'), 'utf8'), '// ui v2.6.0\n');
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
