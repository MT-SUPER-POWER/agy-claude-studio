import { execFile, execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cdp, lifecycle, PLUGIN_ROOT_DIR, resolveNotifyDir, resolveScriptsDir } from './shared.mjs';

const LATEST_RELEASE_API_URL = 'https://api.github.com/repos/eosglyph/agy-claude-studio/releases/latest';
const RELEASES_LIST_API_URL = 'https://api.github.com/repos/eosglyph/agy-claude-studio/releases?per_page=10';
const LATEST_RELEASE_WEB_URL = 'https://github.com/eosglyph/agy-claude-studio/releases/latest';
const RELEASES_LIST_WEB_URL = 'https://github.com/eosglyph/agy-claude-studio/releases';
const LATEST_PACKAGE_RAW_URL = 'https://raw.githubusercontent.com/eosglyph/agy-claude-studio/main/package.json';

function parseSemver(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '').split('+')[0];
  if (!clean) return null;
  const dashIdx = clean.indexOf('-');
  const coreStr = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean;
  const preStr = dashIdx >= 0 ? clean.slice(dashIdx + 1) : '';
  const parts = coreStr.split('.').map((n) => parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  while (parts.length < 3) parts.push(0);
  const prerelease = preStr ? preStr.split('.').filter(Boolean) : [];
  return { core: parts.slice(0, 3), prerelease };
}

function isPrereleaseTag(raw) {
  const parsed = parseSemver(raw);
  return Boolean(parsed && parsed.prerelease.length > 0);
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] > pb.core[i]) return 1;
    if (pa.core[i] < pb.core[i]) return -1;
  }
  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const na = parseInt(ai, 10);
      const nb = parseInt(bi, 10);
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ai !== bi) {
      return ai > bi ? 1 : -1;
    }
  }
  return 0;
}

function inspectGitRepoState(pluginDir = PLUGIN_ROOT_DIR, execFn = execFileSync) {
  const isGitRepo = Boolean(pluginDir && existsSync(join(pluginDir, '.git')));
  if (!isGitRepo) return { isGitRepo: false, gitClean: false, branch: '' };
  try {
    const statusOut = String(execFn('git', ['status', '--porcelain'], { cwd: pluginDir, env: buildSafeChildEnv(), encoding: 'utf8', timeout: 5000 })).trim();
    let branch = '';
    try {
      branch = String(execFn('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: pluginDir, env: buildSafeChildEnv(), encoding: 'utf8', timeout: 5000 })).trim();
    } catch {}
    return { isGitRepo: true, gitClean: statusOut.length === 0, branch };
  } catch {
    return { isGitRepo: true, gitClean: false, branch: '' };
  }
}

const GIT_STATE_CACHE_TTL_MS = 30000;
const gitStateAsyncCache = new Map(); // resolvedDir -> { at, value, promise }

function execGitAsync(args, cwd, timeoutMs = 5000) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile('git', args, { cwd, env: buildSafeChildEnv(), encoding: 'utf8', timeout: timeoutMs }, (err, stdout) => {
      if (err) return rejectPromise(err);
      resolvePromise(String(stdout || '').trim());
    });
  });
}

async function inspectGitRepoStateAsyncCached(pluginDir = PLUGIN_ROOT_DIR) {
  const isGitRepo = Boolean(pluginDir && existsSync(join(pluginDir, '.git')));
  if (!isGitRepo) return { isGitRepo: false, gitClean: false, branch: '' };
  const key = resolve(pluginDir);
  const now = Date.now();
  const cached = gitStateAsyncCache.get(key);
  if (cached?.value && now - cached.at < GIT_STATE_CACHE_TTL_MS) {
    return cached.value;
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const run = (async () => {
    try {
      const [statusOut, branch] = await Promise.all([
        execGitAsync(['status', '--porcelain'], pluginDir, 5000),
        execGitAsync(['rev-parse', '--abbrev-ref', 'HEAD'], pluginDir, 5000).catch(() => ''),
      ]);
      const value = { isGitRepo: true, gitClean: statusOut.length === 0, branch };
      gitStateAsyncCache.set(key, { at: Date.now(), value, promise: null });
      return value;
    } catch {
      const value = { isGitRepo: true, gitClean: false, branch: '' };
      gitStateAsyncCache.set(key, { at: Date.now(), value, promise: null });
      return value;
    }
  })();
  gitStateAsyncCache.set(key, { at: cached?.at || 0, value: cached?.value || null, promise: run });
  return run;
}

const UPDATE_CHECK_CACHE_TTL_MS = 10 * 60 * 1000;
let updateCheckCache = { at: 0, channel: '', value: null };

function clearUpdateCheckCache() {
  updateCheckCache = { at: 0, channel: '', value: null };
}

function isValidStudioPluginDir(pluginDir) {
  if (!pluginDir) return false;
  const manifestPath = join(pluginDir, 'plugin.json');
  if (!existsSync(manifestPath)) return false;
  try {
    const manifest = cdp.parseJsonText(readFileSync(manifestPath, 'utf8'));
    const name = String(manifest?.name || '').trim().toLowerCase();
    return name === 'agy-claude-studio' || name.startsWith('agy-claude-');
  } catch {
    return false;
  }
}

async function checkStudioUpdate({
  fetchFn = typeof fetch === 'function' ? fetch : null,
  pluginDir = PLUGIN_ROOT_DIR,
  currentVersion = cdp.PLUGIN_VERSION,
  execFn = execFileSync,
  timeoutMs = 8000,
  forceRefresh = false,
  includePrerelease = undefined,
} = {}) {
  const wantBeta =
    typeof includePrerelease === 'boolean'
      ? includePrerelease
      : Boolean(cdp.readConfig().receivePrerelease);
  const channel = wantBeta ? 'beta' : 'stable';

  const isDefaultCall =
    pluginDir === PLUGIN_ROOT_DIR &&
    currentVersion === cdp.PLUGIN_VERSION &&
    execFn === execFileSync &&
    (fetchFn === fetch || fetchFn === null);

  if (
    isDefaultCall &&
    !forceRefresh &&
    updateCheckCache.value &&
    updateCheckCache.channel === channel &&
    Date.now() - updateCheckCache.at < UPDATE_CHECK_CACHE_TTL_MS
  ) {
    return updateCheckCache.value;
  }

  const gitState = inspectGitRepoState(pluginDir, execFn);
  const canArchiveUpdate = !gitState.isGitRepo && isValidStudioPluginDir(pluginDir);
  const updateMode = gitState.isGitRepo
    ? gitState.gitClean
      ? 'git'
      : 'dirty_git'
    : canArchiveUpdate
    ? 'archive'
    : 'manual';
  const canAutoUpdate = updateMode === 'git' || updateMode === 'archive';
  const extraState = { ...gitState, updateMode, canAutoUpdate, channel, receivePrerelease: wantBeta };

  if (!fetchFn) {
    return { ok: false, error: 'fetch unavailable', currentVersion, ...extraState, releaseUrl: LATEST_RELEASE_WEB_URL };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const ua = `agy-claude-studio/${currentVersion}`;

  const buildOkResult = ({ latestTag, releaseName, publishedAt, releaseUrl, source, isPrerelease = false }) => {
    const cleanTag = String(latestTag || '').trim();
    const latestVersion = cleanTag.replace(/^v/i, '');
    const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
    const result = {
      ok: true,
      source,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      latestTag: cleanTag || `v${currentVersion}`,
      hasUpdate,
      isPrerelease: Boolean(isPrerelease || isPrereleaseTag(cleanTag)),
      releaseName: String(releaseName || cleanTag || ''),
      publishedAt: String(publishedAt || ''),
      releaseUrl: String(releaseUrl || LATEST_RELEASE_WEB_URL),
      ...extraState,
    };
    if (isDefaultCall) {
      updateCheckCache = { at: Date.now(), channel, value: result };
    }
    return result;
  };

  let primaryErr = '';
  try {
    if (wantBeta) {
      // 0a. Beta channel primary: GitHub Releases list API (includes pre-releases, skips drafts)
      try {
        const listRes = await fetchFn(RELEASES_LIST_API_URL, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': ua },
          signal: controller.signal,
        });
        if (listRes.ok) {
          const list = await listRes.json();
          if (Array.isArray(list)) {
            let best = null;
            for (const item of list) {
              if (!item || item.draft) continue;
              const tag = String(item.tag_name || '').trim();
              if (!parseSemver(tag)) continue;
              if (!best || compareSemver(tag, best.tag_name) > 0) {
                best = item;
              }
            }
            if (best?.tag_name) {
              return buildOkResult({
                latestTag: best.tag_name,
                releaseName: best.name || best.tag_name,
                publishedAt: best.published_at || '',
                releaseUrl: best.html_url || RELEASES_LIST_WEB_URL,
                source: 'github-releases-api',
                isPrerelease: Boolean(best.prerelease || isPrereleaseTag(best.tag_name)),
              });
            }
          }
        } else {
          primaryErr = `HTTP ${listRes.status}`;
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        primaryErr = err?.message || 'network error';
      }

      // 0b. Beta channel fallback: public Releases HTML page (no REST API 60/hr limit)
      try {
        const htmlRes = await fetchFn(RELEASES_LIST_WEB_URL, {
          headers: { 'User-Agent': ua },
          signal: controller.signal,
        });
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          const re = /\/eosglyph\/agy-claude-studio\/releases\/tag\/(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi;
          let bestTag = '';
          let match = null;
          while ((match = re.exec(html)) !== null) {
            const candidate = match[1];
            if (!bestTag || compareSemver(candidate, bestTag) > 0) {
              bestTag = candidate;
            }
          }
          if (bestTag) {
            return buildOkResult({
              latestTag: bestTag,
              releaseName: bestTag,
              publishedAt: '',
              releaseUrl: `https://github.com/eosglyph/agy-claude-studio/releases/tag/${encodeURIComponent(bestTag)}`,
              source: 'releases-html',
              isPrerelease: isPrereleaseTag(bestTag),
            });
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    // 1. Primary (Stable): GitHub Releases latest API (rich metadata; may hit 403/429 rate limits on shared IPs)
    try {
      const res = await fetchFn(LATEST_RELEASE_API_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': ua },
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        const latestTag = String(data?.tag_name || '').trim();
        if (latestTag) {
          return buildOkResult({
            latestTag,
            releaseName: data?.name || latestTag,
            publishedAt: data?.published_at || '',
            releaseUrl: data?.html_url || LATEST_RELEASE_WEB_URL,
            source: 'github-api',
          });
        }
      } else {
        primaryErr = `HTTP ${res.status}`;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      primaryErr = err?.message || 'network error';
    }

    // 2. Fallback A: GitHub Releases web redirect (no 60/hr REST API rate limit)
    try {
      const webRes = await fetchFn(LATEST_RELEASE_WEB_URL, {
        redirect: 'manual',
        headers: { 'User-Agent': ua },
        signal: controller.signal,
      });
      const loc = String(webRes?.headers?.get?.('location') || webRes?.url || '').trim();
      const tagMatch = loc.match(/\/releases\/tag\/(v?\d+\.\d+\.\d+[^/?#]*)/i);
      if (tagMatch) {
        return buildOkResult({
          latestTag: tagMatch[1],
          releaseName: tagMatch[1],
          publishedAt: '',
          releaseUrl: loc.startsWith('http') ? loc : `https://github.com${loc}`,
          source: 'release-redirect',
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }

    // 3. Fallback B: Raw package.json on main (no REST API rate limit)
    try {
      const rawRes = await fetchFn(LATEST_PACKAGE_RAW_URL, {
        headers: { Accept: 'application/json', 'User-Agent': ua },
        signal: controller.signal,
      });
      if (rawRes.ok) {
        const pkg = await rawRes.json();
        const ver = String(pkg?.version || '').trim().replace(/^v/i, '');
        if (ver) {
          return buildOkResult({
            latestTag: `v${ver}`,
            releaseName: `v${ver}`,
            publishedAt: '',
            releaseUrl: LATEST_RELEASE_WEB_URL,
            source: 'raw-package',
          });
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }

    return {
      ok: false,
      error: primaryErr || 'update check failed',
      currentVersion,
      ...extraState,
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'network error',
      currentVersion,
      ...extraState,
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  } finally {
    clearTimeout(timer);
  }
}

function findExtractedStudioRoot(extractDir) {
  if (isValidStudioPluginDir(extractDir)) return extractDir;
  try {
    const entries = readdirSync(extractDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const cand = join(extractDir, ent.name);
      if (isValidStudioPluginDir(cand)) return cand;
    }
  } catch {}
  return null;
}

const ARCHIVE_SKIP_TOP_NAMES = new Set(['.git', '.github', '.gitignore', 'node_modules', 'dist', 'release', 'releases']);
const UPDATE_DATA_NAMES = new Set([
  'plugin_data', 'config.json', 'notify.json', 'notify-state.json', 'scripts.json',
  'periodic-override.json', 'i18n-compat-remote.json', 'i18n-packs', '.watch.pid', '.watch.lock.json',
]);

function containsUpdatePath(parent, file) {
  const rel = relative(parent, file);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

function getUpdatePathGuard(pluginDir, pluginDataDir) {
  const installRoot = realpathSync.native(pluginDir);
  const candidates = [pluginDataDir, cdp.STATE_DIR, cdp.CONFIG_FILE, resolveNotifyDir(), resolveScriptsDir()];
  const protectedPaths = new Set();
  for (const candidate of candidates.filter(Boolean)) {
    const raw = resolve(candidate);
    const rel = relative(resolve(pluginDir), raw);
    if (rel && containsUpdatePath(resolve(pluginDir), raw)) protectedPaths.add(resolve(installRoot, rel));
    try {
      const actual = realpathSync.native(raw);
      if (relative(installRoot, actual) && containsUpdatePath(installRoot, actual)) protectedPaths.add(actual);
    } catch {}
  }
  const isProtected = (target, replacingDirectory = false) => {
    const first = relative(installRoot, target).split(sep)[0].toLowerCase();
    return UPDATE_DATA_NAMES.has(first) || [...protectedPaths].some((data) => (
      containsUpdatePath(data, target) || (replacingDirectory && containsUpdatePath(target, data))
    ));
  };
  return { installRoot, isProtected };
}

function getArchiveCopyPlan(sourceRoot, installRoot, isProtected) {
  const files = [];
  const visit = (source, destination, top = false) => {
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (top && ARCHIVE_SKIP_TOP_NAMES.has(entry.name.toLowerCase())) continue;
      const src = join(source, entry.name);
      const dst = join(destination, entry.name);
      if (isProtected(dst, !entry.isDirectory())) continue;
      if (!(entry.isFile() || entry.isDirectory())) throw new Error('Release archive contains an unsupported file type');
      const sourceStat = lstatSync(src);
      if (entry.isFile() && sourceStat.nlink !== 1) throw new Error('Release archive contains a hard link');
      const targetStat = lstatSync(dst, { throwIfNoEntry: false });
      if (targetStat && (entry.isDirectory() ? !targetStat.isDirectory() : !targetStat.isFile() || targetStat.nlink !== 1)) {
        throw new Error(`Unsafe update destination: ${relative(installRoot, dst)}`);
      }
      if (entry.isDirectory()) visit(src, dst);
      else files.push({ src, dst, exists: Boolean(targetStat) });
    }
  };
  visit(sourceRoot, installRoot, true);
  return files;
}

function applyArchiveCopyPlan(files, backupDir) {
  mkdirSync(backupDir);
  for (const [index, file] of files.entries()) {
    if (file.exists) copyFileSync(file.dst, join(backupDir, String(index)));
  }
  let lastAttempt = -1;
  try {
    for (const [index, file] of files.entries()) {
      mkdirSync(dirname(file.dst), { recursive: true });
      lastAttempt = index;
      copyFileSync(file.src, file.dst);
    }
  } catch (error) {
    let rollbackFailed = false;
    for (let index = lastAttempt; index >= 0; index -= 1) {
      const file = files[index];
      try {
        if (file.exists) copyFileSync(join(backupDir, String(index)), file.dst);
        else if (existsSync(file.dst)) unlinkSync(file.dst);
      } catch {
        rollbackFailed = true;
      }
    }
    if (rollbackFailed) throw new Error('Archive update failed and could not restore every file', { cause: error });
    throw error;
  }
}

function buildSafeChildEnv(baseEnv = process.env) {
  return Object.fromEntries(Object.entries(baseEnv).filter(([key]) => !/^ANTIGRAVITY_SIDECAR_/i.test(key)));
}

/**
 * Run the newly installed src/inject.js in a fresh Node subprocess so
 * post-upgrade reinjection never uses stale in-memory require() caches.
 */
function runSubprocessReinject(
  pluginDir = PLUGIN_ROOT_DIR,
  { timeoutMs = 20000, nodeExecPath = process.execPath } = {}
) {
  const rootDir = resolve(String(pluginDir || PLUGIN_ROOT_DIR));
  const injectScript = join(rootDir, 'src', 'inject.js');
  if (!existsSync(injectScript)) {
    return Promise.reject(new Error(`Missing inject script: ${injectScript}`));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      nodeExecPath,
      [injectScript],
      {
        cwd: rootDir,
        env: buildSafeChildEnv(),
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
      (err, stdout, stderr) => {
        const out = String(stdout || '');
        const errOut = String(stderr || '');
        if (err) {
          const detail = [err.message, errOut.trim(), out.trim()].filter(Boolean).join(' | ');
          const wrapped = new Error(detail || 'Subprocess reinject failed');
          wrapped.code = err.code;
          wrapped.signal = err.signal;
          wrapped.stdout = out;
          wrapped.stderr = errOut;
          rejectPromise(wrapped);
          return;
        }
        resolvePromise({
          ok: true,
          scriptPath: injectScript,
          stdout: out,
          stderr: errOut,
        });
      }
    );
  });
}

const RELEASE_TAG = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const UPDATE_NOT_APPLIED = Object.freeze({
  ok: false, filesUpdated: false, reinjectOk: null, reinjectError: '', needsRestart: false,
});

const NON_BACKEND_EXEMPT_EXACT = new Set([
  'src/ui-runtime.js',
  'src/style.css',
  'src/usage-core.js',
  'src/effort-core.js',
  'src/i18n-core.js',
  'src/ripple-core.js',
  'src/mascot-core.js',
  'src/corner-dots-core.js',
  'sidecars/studio/index.html',
]);

function requiresBackendRestart(file) {
  const norm = String(file || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm) return false;
  const lower = norm.toLowerCase();
  if (/^src\/(?:runtime\/[^/]+\.js|styles\/[^/]+\.css)$/.test(lower)) return false;
  if (lower.startsWith('sidecars/studio/ui/')) return false;
  if (lower.startsWith('sidecars/studio/server/')) return true;
  if (NON_BACKEND_EXEMPT_EXACT.has(lower)) return false;
  if (/^(?:locales|skills|docs|\.github)\//i.test(norm)) return false;
  if (/^(?:readme|changelog|license)(?:\.[^/]+)?$/i.test(norm)) return false;
  if (/\.(?:md|txt|css|html|svg|png|jpg|jpeg|webp|ico|woff2?|ttf)$/i.test(lower)) return false;
  return true;
}

function isManifestRuntimeChanged(relPath, srcPath, dstPath) {
  const norm = String(relPath || '').trim().replace(/\\/g, '/').toLowerCase();
  if (norm !== 'plugin.json' && norm !== 'package.json') return true;
  try {
    const nextJson = cdp.parseJsonText(readFileSync(srcPath, 'utf8'));
    const prevJson = cdp.parseJsonText(readFileSync(dstPath, 'utf8'));
    if (!nextJson || typeof nextJson !== 'object' || !prevJson || typeof prevJson !== 'object') return true;
    if (norm === 'plugin.json') {
      const stripVersion = (obj) => {
        const copy = { ...obj };
        delete copy.version;
        return JSON.stringify(copy);
      };
      return stripVersion(nextJson) !== stripVersion(prevJson);
    }
    const runtimeKeys = ['main', 'bin', 'type', 'exports', 'imports', 'scripts', 'dependencies', 'optionalDependencies', 'peerDependencies', 'engines'];
    for (const k of runtimeKeys) {
      if (JSON.stringify(nextJson[k] ?? null) !== JSON.stringify(prevJson[k] ?? null)) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

async function activateUpdate(reinjectFn, filesUpdated, backendChanged) {
  try {
    const result = await reinjectFn();
    if (result?.ok === false || (typeof result?.code === 'number' && result.code !== 0)) {
      throw new Error(result.error || result.stderr || `Reinjection failed (code ${result.code ?? 'unknown'})`);
    }
    return {
      filesUpdated,
      reinjectOk: true,
      reinjectError: backendChanged ? 'Restart Antigravity to load the updated plugin backend.' : '',
      needsRestart: backendChanged,
    };
  } catch (err) {
    return { filesUpdated, reinjectOk: false, reinjectError: err?.message || String(err), needsRestart: true };
  }
}

async function performArchiveSelfUpdate({
  pluginDir,
  pluginDataDir,
  targetTag = '',
  fetchFn = typeof fetch === 'function' ? fetch : null,
  execFn = execFileSync,
  reinjectFn = () => runSubprocessReinject(pluginDir),
  timeoutMs = 30000,
} = {}) {
  if (!isValidStudioPluginDir(pluginDir)) {
    return { ...UPDATE_NOT_APPLIED, reason: 'not_git_repo', releaseUrl: LATEST_RELEASE_WEB_URL };
  }
  if (!fetchFn) {
    return { ...UPDATE_NOT_APPLIED, reason: 'fetch_unavailable', releaseUrl: LATEST_RELEASE_WEB_URL };
  }

  let cleanTag = String(targetTag || '').trim();
  if (!cleanTag) {
    const chk = await checkStudioUpdate({ fetchFn, pluginDir, execFn, forceRefresh: true });
    if (!chk.ok || !chk.latestTag) {
      return {
        ...UPDATE_NOT_APPLIED,
        reason: 'update_check_failed',
        error: chk?.error || 'Could not resolve latest release tag',
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }
    cleanTag = chk.latestTag;
  }
  if (!RELEASE_TAG.test(cleanTag)) {
    return { ...UPDATE_NOT_APPLIED, reason: 'invalid_tag', error: `Invalid release tag: ${cleanTag}`, releaseUrl: LATEST_RELEASE_WEB_URL };
  }

  const normalizedTag = cleanTag.startsWith('v') ? cleanTag : `v${cleanTag}`;
  const tarUrl = `https://github.com/eosglyph/agy-claude-studio/archive/refs/tags/${encodeURIComponent(normalizedTag)}.tar.gz`;
  const tmpRoot = mkdtempSync(join(tmpdir(), 'agy-cs-upd-'));
  const archivePath = join(tmpRoot, 'release.tar.gz');
  const extractDir = join(tmpRoot, 'extracted');

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let buf = null;
    try {
      const res = await fetchFn(tarUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': `agy-claude-studio/${cdp.PLUGIN_VERSION}` },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        return {
          ...UPDATE_NOT_APPLIED,
          reason: 'archive_download_failed',
          error: `HTTP ${res.status}`,
          releaseUrl: LATEST_RELEASE_WEB_URL,
        };
      }
      buf = Buffer.from(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }

    if (!buf || buf.length < 100) {
      return {
        ...UPDATE_NOT_APPLIED,
        reason: 'archive_download_failed',
        error: 'Downloaded archive is empty',
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }

    writeFileSync(archivePath, buf);
    mkdirSync(extractDir, { recursive: true });
    execFn('tar', ['-xzf', archivePath, '-C', extractDir], { env: buildSafeChildEnv(), encoding: 'utf8', timeout: timeoutMs });

    const sourceRoot = findExtractedStudioRoot(extractDir);
    if (!sourceRoot) {
      return {
        ...UPDATE_NOT_APPLIED,
        reason: 'archive_invalid',
        error: 'Release archive missing valid plugin.json',
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }

    const { installRoot, isProtected } = getUpdatePathGuard(pluginDir, pluginDataDir);
    const files = getArchiveCopyPlan(sourceRoot, installRoot, isProtected);
    const backendChanged = files.some(({ src, dst, exists }) => {
      const rel = relative(installRoot, dst);
      if (!requiresBackendRestart(rel)) return false;
      if (!exists) return true;
      if (readFileSync(src).equals(readFileSync(dst))) return false;
      return isManifestRuntimeChanged(rel, src, dst);
    });
    applyArchiveCopyPlan(files, join(tmpRoot, 'backup'));

    try {
      lifecycle.cleanupLegacyFlatRootFiles(installRoot);
    } catch {}

    let nextVersion = normalizedTag.replace(/^v/i, '');
    try {
      const pkg = cdp.parseJsonText(readFileSync(join(pluginDir, 'package.json'), 'utf8'));
      if (pkg?.version) nextVersion = String(pkg.version);
    } catch {}

    updateCheckCache = { at: 0, value: null };

    return {
      ok: true,
      ...(await activateUpdate(reinjectFn, true, backendChanged)),
      mode: 'archive',
      updated: true,
      version: nextVersion,
      tag: normalizedTag,
    };
  } catch (err) {
    return {
      ...UPDATE_NOT_APPLIED,
      reason: 'archive_update_failed',
      error: err?.message || String(err),
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  } finally {
    try {
      rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

async function performStudioSelfUpdate({
  pluginDir = PLUGIN_ROOT_DIR,
  pluginDataDir = cdp.PLUGIN_DATA_DIR,
  execFn = execFileSync,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  targetTag = '',
  allowArchive = true,
  reinjectFn = () => runSubprocessReinject(pluginDir),
} = {}) {
  const gitState = inspectGitRepoState(pluginDir, execFn);
  if (!gitState.isGitRepo) {
    if (allowArchive && isValidStudioPluginDir(pluginDir)) {
      return performArchiveSelfUpdate({
        pluginDir,
        pluginDataDir,
        targetTag,
        fetchFn,
        execFn,
        reinjectFn,
      });
    }
    return {
      ...UPDATE_NOT_APPLIED,
      reason: 'not_git_repo',
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  }
  if (!gitState.gitClean) {
    return {
      ...UPDATE_NOT_APPLIED,
      reason: 'dirty_worktree',
      branch: gitState.branch,
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  }
  try {
    const options = { cwd: pluginDir, env: buildSafeChildEnv(), encoding: 'utf8', timeout: 25000 };
    const requested = String(targetTag || '').trim();
    if (requested && !RELEASE_TAG.test(requested)) {
      return { ...UPDATE_NOT_APPLIED, reason: 'invalid_tag', error: `Invalid release tag: ${requested}` };
    }
    const tag = requested && (requested.startsWith('v') ? requested : `v${requested}`);
    const ref = tag ? `refs/tags/${tag}` : '@{upstream}';
    if (tag) execFn('git', ['fetch', 'origin', `${ref}:${ref}`], options);
    else execFn('git', ['fetch', '--tags', 'origin'], options);
    const target = String(execFn('git', ['rev-parse', '--verify', `${ref}^{commit}`], options)).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(target)) throw new Error(`Invalid commit for ${ref}`);
    if (tag) {
      try {
        execFn('git', ['merge-base', '--is-ancestor', 'HEAD', target], options);
      } catch (err) {
        if (err.status !== 1) throw err;
        return { ...UPDATE_NOT_APPLIED, reason: 'not_fast_forward', error: `Cannot fast-forward HEAD to ${tag}` };
      }
    }
    const { installRoot, isProtected } = getUpdatePathGuard(pluginDir, pluginDataDir);
    const diff = execFn('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD', target, '--'], options);
    const changes = String(diff).split('\0').filter(Boolean);
    if (changes.some((file) => isProtected(resolve(installRoot, file), true))) {
      return { ...UPDATE_NOT_APPLIED, reason: 'protected_data_path', releaseUrl: LATEST_RELEASE_WEB_URL };
    }
    const pullOut = String(execFn('git', ['merge', '--ff-only', '--no-overwrite-ignore', target], options)).trim();
    const updated = !/already up[ -]to[ -]date/i.test(pullOut);
    let nextVersion = cdp.PLUGIN_VERSION;
    try {
      const pkg = cdp.parseJsonText(readFileSync(join(pluginDir, 'package.json'), 'utf8'));
      if (pkg?.version) nextVersion = String(pkg.version);
    } catch {}
    updateCheckCache = { at: 0, value: null };
    return {
      ok: true,
      ...(await activateUpdate(reinjectFn, updated, updated && changes.some(requiresBackendRestart))),
      mode: 'git',
      tag,
      updated,
      output: pullOut,
      version: nextVersion,
      branch: gitState.branch,
    };
  } catch (err) {
    return {
      ...UPDATE_NOT_APPLIED,
      reason: 'git_pull_failed',
      error: err?.message || String(err),
      releaseUrl: LATEST_RELEASE_WEB_URL,
    };
  }
}

export {
  LATEST_RELEASE_WEB_URL,
  compareSemver,
  inspectGitRepoStateAsyncCached,
  clearUpdateCheckCache,
  checkStudioUpdate,
  buildSafeChildEnv,
  runSubprocessReinject,
  requiresBackendRestart,
  performArchiveSelfUpdate,
  performStudioSelfUpdate,
};
