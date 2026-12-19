#!/usr/bin/env node
// Build 1-click Windows Native Plugin Installer (.exe) and cross-platform Plugin ZIP for Claude Studio.
// Zero external npm dependencies: uses built-in Node zlib + Windows .NET Framework csc.exe.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR,
  cdp,
  VALIDATORS,
  normalizeVersion,
  getArtifactNames,
  createManifest,
  buildMultiResIco,
  buildZip,
} from './build-common.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_DIST_DIR = path.join(ROOT_DIR, 'dist');

const PLUGIN_ROOT_FILES = [
  'plugin.json',
  'package.json',
  'mcp_config.json',
  'hooks.json',
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
  'config.example.json',
  'i18n-compat.json',
];

const PLUGIN_SRC_FILES = [
  'cdp.js',
  'inject.js',
  'remove.js',
  'lifecycle.js',
  'watcher-core.js',
  'notify-core.js',
  'smart-rename-core.js',
  'scripts-core.js',
  'periodic-sync.js',
  'i18n-sync.js',
  'ai-translate-core.js',
];

const PLUGIN_RUNTIME_SUBDIRS = [
  'plugin',
  'sidecars/studio',
  'skills',
];

// Built-in offline baseline packs only (zh-CN + manifest).
// Additional languages (zh-TW, yue, ja, etc.) are downloaded on demand from GitHub in Studio Settings.
const PLUGIN_BUNDLED_LOCALE_FILES = [
  'locales/manifest.json',
  'locales/zh-CN.json',
];

const PLUGIN_RUNTIME_SCRIPTS = [
  'scripts/WindowsFileAction.cs',
  'scripts/fetch-agy-changelog.mjs',
  'scripts/notify-stop.mjs',
  'scripts/ops/check-repo-metrics.mjs',
  'scripts/ops/sync-periodic-elements.mjs',
];

const PLUGIN_ASSET_FILES = [
  'assets/clawd-banner.svg',
  'assets/clawd-moods.svg',
  'assets/logo.svg',
];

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

function resolveGeminiIconBuffer() {
  const assetIco = path.join(ROOT_DIR, 'assets', 'agy-gemini-clawd.ico');
  if (fs.existsSync(assetIco)) {
    const buf = fs.readFileSync(assetIco);
    if (buf.length > 64) {
      return { buffer: buf, source: assetIco };
    }
  }
  return { buffer: buildMultiResIco(), source: 'generated-crab-ico' };
}

function collectFilesRecursive(relDir, entries, seen) {
  const absDir = path.join(ROOT_DIR, relDir);
  if (!fs.existsSync(absDir)) return;
  for (const item of fs.readdirSync(absDir, { withFileTypes: true })) {
    const childRel = `${relDir}/${item.name}`.replace(/\\/g, '/');
    if (item.isDirectory()) {
      collectFilesRecursive(childRel, entries, seen);
    } else if (item.isFile()) {
      if (seen.has(childRel)) continue;
      seen.add(childRel);
      entries.push({
        name: childRel,
        data: fs.readFileSync(path.join(ROOT_DIR, childRel)),
      });
    }
  }
}

function collectPluginPayloadFiles(version = cdp.PLUGIN_VERSION) {
  const cleanVersion = normalizeVersion(version);
  const manifest = createManifest(cleanVersion);
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  const entries = [];
  const seen = new Set();

  const addFile = (relPath, optional = false) => {
    const normalized = relPath.replace(/\\/g, '/');
    if (seen.has(normalized)) return;
    const absPath = path.join(ROOT_DIR, normalized);
    if (!fs.existsSync(absPath)) {
      if (optional) return;
      throw new Error(`Missing required plugin file: ${normalized}`);
    }
    seen.add(normalized);
    entries.push({ name: normalized, data: fs.readFileSync(absPath) });
  };

  for (const f of PLUGIN_ROOT_FILES) {
    addFile(f, false);
  }
  for (const f of PLUGIN_SRC_FILES) {
    addFile(`src/${f}`, false);
  }
  for (const part of [...cdp.RUNTIME_PARTS, ...cdp.STYLE_PARTS]) {
    addFile(`src/${part}`, false);
  }
  for (const relDir of PLUGIN_RUNTIME_SUBDIRS) {
    collectFilesRecursive(relDir, entries, seen);
  }
  for (const localeFile of PLUGIN_BUNDLED_LOCALE_FILES) {
    addFile(localeFile, false);
  }
  for (const scriptFile of PLUGIN_RUNTIME_SCRIPTS) {
    addFile(scriptFile, scriptFile.startsWith('scripts/ops/'));
  }
  for (const assetFile of PLUGIN_ASSET_FILES) {
    addFile(assetFile, true);
  }

  // Bundle Gemini x Clawd shortcut icon inside assets/ for Windows .lnk shortcuts.
  const icon = resolveGeminiIconBuffer();
  if (!seen.has('assets/agy-gemini-clawd.ico')) {
    seen.add('assets/agy-gemini-clawd.ico');
    entries.push({ name: 'assets/agy-gemini-clawd.ico', data: icon.buffer });
  }

  if (!seen.has('manifest.json')) {
    seen.add('manifest.json');
    entries.push({ name: 'manifest.json', data: Buffer.from(manifestJson, 'utf8') });
  }

  return { entries, icon, version: cleanVersion };
}

function buildPluginZip({ outputPath, version = cdp.PLUGIN_VERSION, prefix = 'agy-claude-studio/' } = {}) {
  const cleanVersion = normalizeVersion(version);
  const resolvedOut = outputPath || path.join(DEFAULT_DIST_DIR, getArtifactNames(cleanVersion).pluginZip);
  const { entries } = collectPluginPayloadFiles(cleanVersion);
  const normalizedPrefix = prefix ? prefix.replace(/\\/g, '/').replace(/\/?$/, '/') : '';
  const zipEntries = entries.map((e) => ({
    name: `${normalizedPrefix}${e.name}`,
    data: e.data,
  }));
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const zipBuf = buildZip(zipEntries);
  fs.writeFileSync(resolvedOut, zipBuf);
  return {
    outputPath: resolvedOut,
    sizeBytes: zipBuf.length,
    fileCount: zipEntries.length,
    version: cleanVersion,
  };
}

function buildInstaller({ outputPath, version = cdp.PLUGIN_VERSION } = {}) {
  const cleanVersion = normalizeVersion(version);
  const resolvedOut = outputPath || path.join(DEFAULT_DIST_DIR, getArtifactNames(cleanVersion).windowsInstaller);
  const csc = findCsc();
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-build-'));

  try {
    const { entries: payloadFiles, icon } = collectPluginPayloadFiles(cleanVersion);
    const icoPath = path.join(stageDir, 'app.ico');
    fs.writeFileSync(icoPath, icon.buffer);

    const payloadZip = path.join(stageDir, 'payload.zip');
    fs.writeFileSync(payloadZip, buildZip(payloadFiles));

    const commonMiniJson = path.join(ROOT_DIR, 'installer', 'windows', 'common', 'MiniJson.cs');
    const commonCdpClient = path.join(ROOT_DIR, 'installer', 'windows', 'common', 'CdpClient.cs');
    const setupManifest = path.join(ROOT_DIR, 'installer', 'windows', 'setup', 'app.manifest');
    const setupMain = path.join(ROOT_DIR, 'installer', 'windows', 'setup', 'Program.cs');
    const tempOut = path.join(stageDir, 'installer.exe');

    execFileSync(csc, [
      '/nologo',
      '/utf8output',
      '/codepage:65001',
      '/langversion:5',
      '/target:winexe',
      '/optimize+',
      `/win32icon:${icoPath}`,
      `/win32manifest:${setupManifest}`,
      `/resource:${payloadZip},AGY_PAYLOAD.zip`,
      `/out:${tempOut}`,
      '/r:System.dll',
      '/r:System.Core.dll',
      '/r:System.Drawing.dll',
      '/r:System.IO.Compression.dll',
      '/r:System.IO.Compression.FileSystem.dll',
      '/r:System.Management.dll',
      '/r:System.Net.Http.dll',
      '/r:System.Windows.Forms.dll',
      commonMiniJson,
      commonCdpClient,
      setupMain,
    ], { stdio: 'inherit' });

    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.copyFileSync(tempOut, resolvedOut);
    const stat = fs.statSync(resolvedOut);
    return {
      outputPath: resolvedOut,
      sizeBytes: stat.size,
      payloadZipBytes: fs.statSync(payloadZip).size,
      fileCount: payloadFiles.length,
      iconSource: icon.source,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

const VALID_TARGETS = new Set(['win', 'macos', 'all']);

function parseBuildInstallerArgs(args = process.argv.slice(2), defaultVersion = cdp.PLUGIN_VERSION) {
  let outputPath;
  let outDir;
  let pluginZipOut;
  let pluginZipOnly = false;
  let version = defaultVersion;
  let target = null;
  let arch = 'universal';
  let appOnly = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((arg === '--out' || arg === '-o') && i + 1 < args.length) {
      outputPath = path.resolve(args[++i]);
    } else if (arg === '--out-dir' && i + 1 < args.length) {
      outDir = path.resolve(args[++i]);
    } else if (arg === '--plugin-zip' && i + 1 < args.length) {
      pluginZipOut = path.resolve(args[++i]);
    } else if (arg === '--plugin-zip-only') {
      pluginZipOnly = true;
    } else if (arg === '--version' && i + 1 < args.length) {
      version = args[++i];
    } else if (arg === '--target' && i + 1 < args.length) {
      target = String(args[++i]).trim().toLowerCase();
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg === '--arch' && i + 1 < args.length) {
      arch = args[++i];
    } else if (arg === '--app-only') {
      appOnly = true;
    }
  }

  if (target !== null && !VALID_TARGETS.has(target)) {
    throw new Error(`Invalid --target "${target}": expected one of win, macos, all`);
  }

  return {
    outputPath,
    outDir,
    pluginZipOut,
    pluginZipOnly,
    version: normalizeVersion(version),
    target,
    arch,
    appOnly,
  };
}

function resolveTargetPlan(parsedArgs, platform = process.platform) {
  const {
    outputPath,
    outDir,
    pluginZipOut,
    pluginZipOnly = false,
    version = cdp.PLUGIN_VERSION,
    target = null,
    appOnly = false,
  } = parsedArgs || {};
  const cleanVersion = normalizeVersion(version);
  const names = getArtifactNames(cleanVersion);
  const baseDir = outDir || DEFAULT_DIST_DIR;
  const skipped = [];

  if (pluginZipOnly) {
    return {
      target,
      platform,
      version: cleanVersion,
      buildPluginZip: true,
      buildWindows: false,
      buildMacos: false,
      skipped,
      outputs: {
        pluginZip: pluginZipOut || path.join(baseDir, names.pluginZip),
        windows: undefined,
        macos: undefined,
      },
    };
  }

  if (target === 'macos') {
    const macosName = appOnly ? 'Claude Studio Installer.app' : names.macosInstaller;
    return {
      target,
      platform,
      version: cleanVersion,
      buildPluginZip: Boolean(pluginZipOut),
      buildWindows: false,
      buildMacos: true,
      skipped,
      outputs: {
        pluginZip: pluginZipOut,
        windows: undefined,
        macos: outputPath || path.join(baseDir, macosName),
      },
    };
  }

  if (target === 'all') {
    const buildWindows = platform === 'win32';
    const buildMacos = platform === 'darwin';
    if (!buildWindows) {
      skipped.push({
        target: 'win',
        reason: `Skipped Windows .exe installer on ${platform} (requires Windows .NET Framework csc.exe)`,
      });
    }
    if (!buildMacos) {
      skipped.push({
        target: 'macos',
        reason: `Skipped macOS .dmg installer on ${platform} (requires macOS swiftc/hdiutil toolchain)`,
      });
    }
    const macosName = appOnly ? 'Claude Studio Installer.app' : names.macosInstaller;
    return {
      target,
      platform,
      version: cleanVersion,
      buildPluginZip: true,
      buildWindows,
      buildMacos,
      skipped,
      outputs: {
        pluginZip: pluginZipOut || path.join(baseDir, names.pluginZip),
        windows: buildWindows ? path.join(baseDir, names.windowsInstaller) : undefined,
        macos: buildMacos ? path.join(baseDir, macosName) : undefined,
      },
    };
  }

  // Default (target omitted) or explicit --target win: preserve upstream Windows CLI behavior.
  return {
    target,
    platform,
    version: cleanVersion,
    buildPluginZip: Boolean(pluginZipOut),
    buildWindows: true,
    buildMacos: false,
    skipped,
    outputs: {
      pluginZip: pluginZipOut,
      windows: outputPath || path.join(baseDir, names.windowsInstaller),
      macos: undefined,
    },
  };
}

async function runCli(argv = process.argv.slice(2)) {
  const parsed = parseBuildInstallerArgs(argv);
  const plan = resolveTargetPlan(parsed, process.platform);

  if (plan.buildPluginZip) {
    const zipRes = buildPluginZip({ outputPath: plan.outputs.pluginZip, version: plan.version });
    console.log(
      `[✓] Packaged ${zipRes.outputPath} (${(zipRes.sizeBytes / 1024).toFixed(1)} KB, ${zipRes.fileCount} files)`
    );
  }
  if (plan.buildWindows) {
    const res = buildInstaller({ outputPath: plan.outputs.windows, version: plan.version });
    console.log(
      `[✓] Built ${res.outputPath} (${(res.sizeBytes / 1024).toFixed(1)} KB; ` +
      `payload ${(res.payloadZipBytes / 1024).toFixed(1)} KB, ${res.fileCount} files)`
    );
  }
  if (plan.buildMacos) {
    const { buildMacosInstaller } = await import('./build-macos-installer.mjs');
    const res = buildMacosInstaller({
      outputPath: plan.outputs.macos,
      version: plan.version,
      arch: parsed.arch,
      appOnly: parsed.appOnly,
    });
    console.log(
      `[✓] Built ${res.outputPath}` +
      `${res.sizeBytes ? ` (${(res.sizeBytes / 1024).toFixed(1)} KB)` : ''}; ` +
      `arch=[${res.arch.join(', ')}], payload ${(res.payloadZipBytes / 1024).toFixed(1)} KB, ${res.fileCount} files`
    );
  }
  for (const skip of plan.skipped) {
    console.log(`[i] ${skip.reason}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  // Defer CLI execution past ESM module evaluation so dynamic import('./build-macos-installer.mjs')
  // does not deadlock against build-macos-installer.mjs's static import of collectPluginPayloadFiles.
  setImmediate(() => {
    runCli(process.argv.slice(2)).catch((err) => {
      console.error(err?.stack || String(err));
      process.exitCode = 1;
    });
  });
}

export {
  VALIDATORS,
  getArtifactNames,
  collectPluginPayloadFiles,
  buildPluginZip,
  buildInstaller,
  buildZip,
  buildMultiResIco,
  parseBuildInstallerArgs,
  resolveTargetPlan,
};
