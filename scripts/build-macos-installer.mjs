#!/usr/bin/env node
// Build 1-click macOS Native Plugin Installer (.app + Universal arm64/x86_64 .dmg) for Claude Studio.
// Zero external npm dependencies: uses built-in Node zlib + macOS swiftc/lipo/sips/iconutil/hdiutil.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR,
  cdp,
  normalizeVersion,
  getArtifactNames,
  renderCrabIconPng,
  buildZip,
} from './build-common.mjs';
import { collectPluginPayloadFiles } from './build-installer.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_DIST_DIR = path.join(ROOT_DIR, 'dist');

const SWIFT_SOURCES = [
  'installer/macos/common/CdpClient.swift',
  'installer/macos/setup/InstallerCore.swift',
  'installer/macos/setup/InstallerUI.swift',
  'installer/macos/setup/main.swift',
];

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildMacosIcns(outIcnsPath, stageDir) {
  const workDir = fs.mkdtempSync(path.join(stageDir || os.tmpdir(), 'agy-cs-icns-'));
  try {
    const assetPng = path.join(ROOT_DIR, 'assets', 'agy-gemini-clawd.png');
    let srcPng = assetPng;
    if (!fs.existsSync(assetPng)) {
      srcPng = path.join(workDir, 'fallback-512.png');
      fs.writeFileSync(srcPng, renderCrabIconPng(512));
    }

    const iconsetDir = path.join(workDir, 'AppIcon.iconset');
    fs.mkdirSync(iconsetDir, { recursive: true });
    const sizes = [
      ['icon_16x16.png', 16],
      ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32],
      ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128],
      ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256],
      ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512],
      ['icon_512x512@2x.png', 1024],
    ];
    for (const [name, px] of sizes) {
      execFileSync('/usr/bin/sips', ['-z', String(px), String(px), srcPng, '--out', path.join(iconsetDir, name)], {
        stdio: 'ignore',
      });
    }
    fs.mkdirSync(path.dirname(outIcnsPath), { recursive: true });
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconsetDir, '-o', outIcnsPath], {
      stdio: 'ignore',
    });
    return {
      outputPath: outIcnsPath,
      sizeBytes: fs.statSync(outIcnsPath).size,
      source: fs.existsSync(assetPng) ? assetPng : 'generated-crab-png',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function buildInfoPlistXml(cleanVersion) {
  const safeVer = escapeXml(cleanVersion);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>Claude Studio 安装程序</string>
  <key>CFBundleExecutable</key>
  <string>Claude Studio Installer</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>dev.agy.claude-studio.installer</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Claude Studio Installer</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${safeVer}</string>
  <key>CFBundleVersion</key>
  <string>${safeVer}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`;
}

function compileSwiftBinary({ arch = 'universal', outBinPath, stageDir }) {
  const sources = SWIFT_SOURCES.map((rel) => {
    const abs = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing Swift installer source: ${rel}`);
    }
    return abs;
  });

  if (arch === 'native') {
    const hostArch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    execFileSync('/usr/bin/swiftc', [
      '-O',
      '-target',
      `${hostArch}-apple-macos13.0`,
      '-o',
      outBinPath,
      ...sources,
    ], { stdio: 'inherit' });
    return [hostArch];
  }

  const armBin = path.join(stageDir, 'installer-arm64');
  const x64Bin = path.join(stageDir, 'installer-x86_64');
  execFileSync('/usr/bin/swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', armBin, ...sources], {
    stdio: 'inherit',
  });
  execFileSync('/usr/bin/swiftc', ['-O', '-target', 'x86_64-apple-macos13.0', '-o', x64Bin, ...sources], {
    stdio: 'inherit',
  });
  execFileSync('/usr/bin/lipo', ['-create', armBin, x64Bin, '-output', outBinPath], {
    stdio: 'inherit',
  });
  return ['arm64', 'x86_64'];
}

function buildMacosInstaller({
  outputPath,
  version = cdp.PLUGIN_VERSION,
  arch = 'universal',
  appOnly = false,
} = {}) {
  if (process.platform !== 'darwin') {
    throw new Error('macOS installer build requires macOS (darwin)');
  }

  const cleanVersion = normalizeVersion(version);
  const artifactNames = getArtifactNames(cleanVersion);
  const defaultOut = appOnly
    ? path.join(DEFAULT_DIST_DIR, 'Claude Studio Installer.app')
    : path.join(DEFAULT_DIST_DIR, artifactNames.macosInstaller);
  const resolvedOut = path.resolve(outputPath || defaultOut);
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-macos-build-'));

  try {
    const { entries: payloadFiles } = collectPluginPayloadFiles(cleanVersion);
    const payloadZipBuf = buildZip(payloadFiles);

    const appBundleDir = appOnly
      ? resolvedOut
      : path.join(stageDir, 'dmg-root', 'Claude Studio Installer.app');
    const contentsDir = path.join(appBundleDir, 'Contents');
    const macOsDir = path.join(contentsDir, 'MacOS');
    const resourcesDir = path.join(contentsDir, 'Resources');

    if (fs.existsSync(appBundleDir)) {
      fs.rmSync(appBundleDir, { recursive: true, force: true });
    }
    fs.mkdirSync(macOsDir, { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });

    const binPath = path.join(macOsDir, 'Claude Studio Installer');
    const builtArchs = compileSwiftBinary({ arch, outBinPath: binPath, stageDir });
    fs.chmodSync(binPath, 0o755);

    const icnsPath = path.join(resourcesDir, 'AppIcon.icns');
    const iconInfo = buildMacosIcns(icnsPath, stageDir);

    const payloadZipPath = path.join(resourcesDir, 'AGY_PAYLOAD.zip');
    fs.writeFileSync(payloadZipPath, payloadZipBuf);

    fs.writeFileSync(path.join(contentsDir, 'Info.plist'), buildInfoPlistXml(cleanVersion), 'utf8');

    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appBundleDir], {
      stdio: 'ignore',
    });

    if (appOnly) {
      return {
        outputPath: resolvedOut,
        appBundlePath: resolvedOut,
        binaryPath: binPath,
        arch: builtArchs,
        payloadZipBytes: payloadZipBuf.length,
        fileCount: payloadFiles.length,
        iconSource: iconInfo.source,
        version: cleanVersion,
      };
    }

    const dmgRoot = path.join(stageDir, 'dmg-root');
    const appsLink = path.join(dmgRoot, 'Applications');
    if (!fs.existsSync(appsLink)) {
      fs.symlinkSync('/Applications', appsLink);
    }

    const tempDmg = path.join(stageDir, 'Claude-Studio.dmg');
    execFileSync('/usr/bin/hdiutil', [
      'create',
      '-volname',
      `Claude Studio v${cleanVersion}`,
      '-srcfolder',
      dmgRoot,
      '-ov',
      '-format',
      'UDZO',
      tempDmg,
    ], { stdio: 'inherit' });

    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.copyFileSync(tempDmg, resolvedOut);
    const stat = fs.statSync(resolvedOut);
    return {
      outputPath: resolvedOut,
      sizeBytes: stat.size,
      payloadZipBytes: payloadZipBuf.length,
      fileCount: payloadFiles.length,
      arch: builtArchs,
      iconSource: iconInfo.source,
      version: cleanVersion,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  let outputPath;
  let version = cdp.PLUGIN_VERSION;
  let arch = 'universal';
  let appOnly = false;
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--out' || args[i] === '-o') && i + 1 < args.length) {
      outputPath = path.resolve(args[++i]);
    } else if (args[i] === '--version' && i + 1 < args.length) {
      version = args[++i];
    } else if (args[i] === '--arch' && i + 1 < args.length) {
      arch = args[++i];
    } else if (args[i] === '--app-only') {
      appOnly = true;
    }
  }
  const res = buildMacosInstaller({ outputPath, version, arch, appOnly });
  console.log(
    `[✓] Built ${res.outputPath}` +
    `${res.sizeBytes ? ` (${(res.sizeBytes / 1024).toFixed(1)} KB)` : ''}; ` +
    `arch=[${res.arch.join(', ')}], payload ${(res.payloadZipBytes / 1024).toFixed(1)} KB, ${res.fileCount} files`
  );
}

export {
  SWIFT_SOURCES,
  buildMacosIcns,
  buildMacosInstaller,
};
