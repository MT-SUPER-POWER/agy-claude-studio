import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { crc32 as nodeCrc32, inflateRawSync } from 'node:zlib';
import { cdp, lifecycle, PLUGIN_ROOT_DIR, resolveNotifyDir, resolveScriptsDir } from './shared.mjs';

const DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS = 120000;
const DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS = 30000;
const MAX_ARCHIVE_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_PATH_DEPTH = 32;
const MAX_ZIP_PATH_BYTES = 1024;

const LATEST_RELEASE_API_URL = 'https://api.github.com/repos/eosglyph/agy-claude-studio/releases/latest';
const RELEASES_LIST_API_URL = 'https://api.github.com/repos/eosglyph/agy-claude-studio/releases?per_page=10';
const RELEASE_TAG_API_BASE = 'https://api.github.com/repos/eosglyph/agy-claude-studio/releases/tags/';
const LATEST_RELEASE_WEB_URL = 'https://github.com/eosglyph/agy-claude-studio/releases/latest';
const RELEASES_LIST_WEB_URL = 'https://github.com/eosglyph/agy-claude-studio/releases';
const LATEST_PACKAGE_RAW_URL = 'https://raw.githubusercontent.com/eosglyph/agy-claude-studio/main/package.json';
const RAW_CHANGELOG_URL_BASE = 'https://raw.githubusercontent.com/eosglyph/agy-claude-studio/';
const MAX_RELEASE_NOTES_CHARS = 65536;
const RELEASE_TAG_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_NOTES_CACHE_TTL_MS = 10 * 60 * 1000;
const RELEASE_NOTES_CACHE_MAX = 20;

function normalizeReleaseNotesText(raw) {
  const s = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!s) return '';
  return s.length > MAX_RELEASE_NOTES_CHARS ? s.slice(0, MAX_RELEASE_NOTES_CHARS).trimEnd() : s;
}

function stripReleaseInstallTail(raw) {
  let s = normalizeReleaseNotesText(raw);
  if (!s) return '';
  // Strip leading bilingual jump links such as `> [中文](#...) · [English](#...)`
  s = s.replace(/^(?:>\s*\[[^\]]+\]\(#[^)]+\)(?:\s*[·|]\s*\[[^\]]+\]\(#[^)]+\))*\s*\n+)+/i, '');
  // Strip trailing installation section appended by release workflow
  s = s.replace(/(?:^|\n)##\s+(?:下载与安装|下載與安裝|Downloads?\s*(?:&|and)\s*Install)(?=\s|\/|·|$)[\s\S]*$/i, '');
  // Strip trailing horizontal rules and Full Changelog link in either order
  s = s.replace(/(?:\n---+\s*)+$/g, '').trimEnd();
  s = s.replace(/(?:^|\n)\*\*Full Changelog\*\*:[^\n]*\s*$/i, '').trimEnd();
  s = s.replace(/(?:\n---+\s*)+$/g, '');
  return s.trim();
}

function extractChangelogSection(changelogMd, targetTag) {
  const cleanTag = String(targetTag || '').trim();
  const bareVer = cleanTag.replace(/^v/i, '');
  if (!bareVer || !RELEASE_TAG_RE.test(cleanTag)) return '';
  const text = String(changelogMd || '').replace(/\r\n?/g, '\n');
  if (!text) return '';
  const wantVer = bareVer.toLowerCase();
  const headingRe = /^##\s+(?:\[(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(\s+\([^\]\r\n]+\))?\]|(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?))(?:\s|$)/i;
  const lines = text.split('\n');
  let startIdx = -1;
  let fallbackStartIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(headingRe);
    const token = (m?.[1] || m?.[3] || '').replace(/^v/i, '').toLowerCase();
    if (token && token === wantVer) {
      if (m?.[2]) {
        if (fallbackStartIdx < 0) fallbackStartIdx = i + 1;
      } else {
        startIdx = i + 1;
        break;
      }
    }
  }
  if (startIdx < 0) startIdx = fallbackStartIdx;
  if (startIdx < 0) return '';
  let endIdx = lines.length;
  for (let i = startIdx; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return stripReleaseInstallTail(lines.slice(startIdx, endIdx).join('\n'));
}

function selectLocalizedReleaseNotes(rawNotes, lang = 'zh-CN') {
  const clean = stripReleaseInstallTail(rawNotes);
  if (!clean) return '';
  const zhRe = /^#{2,3}\s+(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\s*(?:更新亮点|更新亮點|更新说明|更新說明)|中文(?:更新说明|更新說明|说明|說明)?)\s*$/im;
  const enRe = /^#{2,3}\s+(?:What'?s\s+New(?:\s+in\s+v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)?|English(?:\s+Notes)?)\s*$/im;
  const zhMatch = zhRe.exec(clean);
  const enMatch = enRe.exec(clean);
  const wantZh = lang === 'zh-CN' || lang === 'zh-TW' || lang === 'yue';
  if (zhMatch && enMatch) {
    const zhStart = zhMatch.index;
    const enStart = enMatch.index;
    let slice = '';
    if (wantZh) {
      slice = zhStart < enStart
        ? clean.slice(zhStart + zhMatch[0].length, enStart)
        : clean.slice(zhStart + zhMatch[0].length);
    } else {
      slice = enStart < zhStart
        ? clean.slice(enStart + enMatch[0].length, zhStart)
        : clean.slice(enStart + enMatch[0].length);
    }
    return slice.replace(/(?:\n---+\s*)+$/g, '').trim();
  }
  return clean;
}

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
const releaseNotesCache = new Map();

function clearUpdateCheckCache() {
  updateCheckCache = { at: 0, channel: '', value: null };
  releaseNotesCache.clear();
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

  const buildOkResult = ({ latestTag, releaseName, publishedAt, releaseUrl, source, isPrerelease = false, releaseNotes = '' }) => {
    const cleanTag = String(latestTag || '').trim();
    const latestVersion = cleanTag.replace(/^v/i, '');
    const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
    const cleanedNotes = stripReleaseInstallTail(releaseNotes);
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
      releaseNotes: cleanedNotes,
      ...extraState,
    };
    if (isDefaultCall) {
      updateCheckCache = { at: Date.now(), channel, value: result };
      if (cleanedNotes && result.latestTag) {
        releaseNotesCache.set(result.latestTag.toLowerCase(), {
          at: Date.now(),
          value: { ok: true, tag: result.latestTag, releaseNotes: cleanedNotes, source },
        });
      }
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
                releaseNotes: best.body || '',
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
            releaseNotes: data?.body || '',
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

async function fetchReleaseNotes({
  tag = '',
  fetchFn = typeof fetch === 'function' ? fetch : null,
  currentVersion = cdp.PLUGIN_VERSION,
  timeoutMs = 8000,
  forceRefresh = false,
} = {}) {
  const cleanTag = String(tag || '').trim();
  if (!cleanTag || !RELEASE_TAG_RE.test(cleanTag)) {
    return { ok: false, tag: cleanTag, releaseNotes: '', error: 'invalid_tag' };
  }
  const canonicalTag = /^v/i.test(cleanTag) ? `v${cleanTag.slice(1)}` : `v${cleanTag}`;
  const cacheKey = canonicalTag.toLowerCase();
  const isDefaultCall = fetchFn === fetch || fetchFn === null;

  if (isDefaultCall && !forceRefresh) {
    if (
      updateCheckCache.value?.latestTag &&
      String(updateCheckCache.value.latestTag).toLowerCase() === cacheKey &&
      updateCheckCache.value.releaseNotes
    ) {
      return {
        ok: true,
        tag: canonicalTag,
        releaseNotes: updateCheckCache.value.releaseNotes,
        source: 'update-cache',
      };
    }
    const cached = releaseNotesCache.get(cacheKey);
    if (cached && Date.now() - cached.at < RELEASE_NOTES_CACHE_TTL_MS) {
      return cached.value;
    }
  }

  if (!fetchFn) {
    return { ok: false, tag: canonicalTag, releaseNotes: '', error: 'fetch_unavailable' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const ua = `agy-claude-studio/${currentVersion}`;

  const saveAndReturn = (notes, source) => {
    const res = { ok: true, tag: canonicalTag, releaseNotes: notes, source };
    if (isDefaultCall) {
      if (releaseNotesCache.size >= RELEASE_NOTES_CACHE_MAX) {
        const firstKey = releaseNotesCache.keys().next().value;
        if (firstKey !== undefined) releaseNotesCache.delete(firstKey);
      }
      releaseNotesCache.set(cacheKey, { at: Date.now(), value: res });
    }
    return res;
  };

  let lastErr = '';
  try {
    // 1. Primary: Raw CHANGELOG.md at exact release tag (no GitHub REST API 60/hr limit)
    try {
      const res = await fetchFn(`${RAW_CHANGELOG_URL_BASE}${encodeURIComponent(canonicalTag)}/CHANGELOG.md`, {
        headers: { 'User-Agent': ua },
        signal: controller.signal,
      });
      if (res.ok) {
        const section = extractChangelogSection(await res.text(), canonicalTag);
        if (section) return saveAndReturn(section, 'raw-changelog-tag');
      } else {
        lastErr = `HTTP ${res.status}`;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastErr = err?.message || 'network error';
    }

    // 2. Secondary: GitHub Releases tag API (covers pre-releases whose notes live only on Release body)
    try {
      const apiRes = await fetchFn(`${RELEASE_TAG_API_BASE}${encodeURIComponent(canonicalTag)}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': ua },
        signal: controller.signal,
      });
      if (apiRes.ok) {
        const data = await apiRes.json();
        const body = stripReleaseInstallTail(data?.body || '');
        if (body) return saveAndReturn(body, 'github-release-tag-api');
      } else {
        lastErr = `HTTP ${apiRes.status}`;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastErr = err?.message || 'network error';
    }

    // 3. Tertiary: Raw CHANGELOG.md on main branch
    try {
      const mainRes = await fetchFn(`${RAW_CHANGELOG_URL_BASE}main/CHANGELOG.md`, {
        headers: { 'User-Agent': ua },
        signal: controller.signal,
      });
      if (mainRes.ok) {
        const section = extractChangelogSection(await mainRes.text(), canonicalTag);
        if (section) return saveAndReturn(section, 'raw-changelog-main');
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }

    return { ok: false, tag: canonicalTag, releaseNotes: '', error: lastErr || 'release_notes_unavailable' };
  } catch (err) {
    return {
      ok: false,
      tag: canonicalTag,
      releaseNotes: '',
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'network error',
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
    if (rollbackFailed) {
      const wrapped = new Error('Archive update failed and could not restore every file', { cause: error });
      wrapped.incompleteRollback = true;
      wrapped.rollbackComplete = false;
      wrapped.code = 'INCOMPLETE_ROLLBACK';
      throw wrapped;
    }
    const wrapped = error instanceof Error ? error : new Error(String(error));
    wrapped.incompleteRollback = false;
    wrapped.rollbackComplete = true;
    throw wrapped;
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

class ArchiveDownloadTimeoutError extends Error {
  constructor(kind, ms) {
    const sec = Math.max(1, Math.round(Number(ms || 0) / 1000));
    super(kind === 'idle' ? `Update download stalled for ${sec}s` : `Update download timed out after ${sec}s`);
    this.name = 'ArchiveDownloadTimeoutError';
    this.code = 'DOWNLOAD_TIMEOUT';
    this.timeoutKind = kind;
  }
}

function isAbortOrTimeoutError(err) {
  if (!err) return false;
  if (err instanceof ArchiveDownloadTimeoutError || err.code === 'DOWNLOAD_TIMEOUT') return true;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  return /operation was aborted|timed out/i.test(String(err.message || ''));
}

let fallbackCrcTable = null;
function computeCrc32(buf) {
  if (typeof nodeCrc32 === 'function') return nodeCrc32(buf) >>> 0;
  if (!fallbackCrcTable) {
    fallbackCrcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      fallbackCrcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = fallbackCrcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseSha256Sums(text) {
  const map = new Map();
  let validLines = 0;
  let invalidLines = 0;
  let conflict = false;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) {
      invalidLines += 1;
      continue;
    }
    validLines += 1;
    const name = match[2].trim();
    const hash = match[1].toLowerCase();
    if (map.has(name) && map.get(name) !== hash) {
      conflict = true;
    }
    map.set(name, hash);
  }
  map._meta = { validLines, invalidLines, conflict };
  return map;
}

function cancelResponseBodySafe(res) {
  try {
    const body = res?.body;
    if (body && typeof body.cancel === 'function') {
      Promise.resolve(body.cancel()).catch(() => {});
    }
  } catch {}
}

function cancelReaderSafe(reader) {
  try {
    if (reader && typeof reader.cancel === 'function') {
      Promise.resolve(reader.cancel()).catch(() => {});
    }
  } catch {}
}

async function downloadBufferWithTimeout(
  fetchFn,
  url,
  {
    headers = {},
    totalDeadlineMs,
    idleTimeoutMs = DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS,
    maxBytes = MAX_ARCHIVE_DOWNLOAD_BYTES,
  } = {}
) {
  const remainingTotal = totalDeadlineMs - Date.now();
  if (remainingTotal <= 0) {
    throw new ArchiveDownloadTimeoutError('total', idleTimeoutMs);
  }
  const effectiveIdleMs = Math.max(1, Math.min(idleTimeoutMs, remainingTotal));
  const ctrl = new AbortController();
  let timeoutKind = '';
  let timeoutDuration = remainingTotal;
  let idleTimer = null;
  const totalTimer = setTimeout(() => {
    timeoutKind = 'total';
    timeoutDuration = remainingTotal;
    ctrl.abort();
  }, remainingTotal);
  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    const left = totalDeadlineMs - Date.now();
    if (left <= 0) {
      timeoutKind = 'total';
      timeoutDuration = remainingTotal;
      ctrl.abort();
      return;
    }
    const wait = Math.max(1, Math.min(effectiveIdleMs, left));
    idleTimer = setTimeout(() => {
      timeoutKind = 'idle';
      timeoutDuration = wait;
      ctrl.abort();
    }, wait);
  };

  let res = null;
  let reader = null;
  let onAbortReject = null;
  const abortPromise = new Promise((_, reject) => {
    onAbortReject = () => reject(new ArchiveDownloadTimeoutError(timeoutKind || 'total', timeoutDuration));
    ctrl.signal.addEventListener('abort', onAbortReject, { once: true });
  });
  abortPromise.catch(() => {});
  try {
    armIdleTimer();
    res = await Promise.race([
      fetchFn(url, {
        redirect: 'follow',
        headers,
        signal: ctrl.signal,
      }),
      abortPromise,
    ]);
    if (!res?.ok) {
      const status = Number(res?.status || 0);
      cancelResponseBodySafe(res);
      res = null;
      return { ok: false, status, buffer: null };
    }
    const declaredLen = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      ctrl.abort();
      cancelResponseBodySafe(res);
      res = null;
      throw new Error(`Downloaded archive exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    armIdleTimer();

    if (res.body && typeof res.body.getReader === 'function') {
      reader = res.body.getReader();
      const readAll = async () => {
        const chunks = [];
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (ctrl.signal.aborted) {
            throw new ArchiveDownloadTimeoutError(timeoutKind || 'total', timeoutDuration);
          }
          if (!value || value.byteLength === 0) continue;
          armIdleTimer();
          const chunk = Buffer.isBuffer(value)
            ? value
            : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            throw new Error(`Downloaded archive exceeds maximum allowed size (${maxBytes} bytes)`);
          }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks, totalBytes);
      };
      const buf = await Promise.race([readAll(), abortPromise]);
      try {
        reader.releaseLock?.();
      } catch {}
      reader = null;
      return { ok: true, status: Number(res.status || 200), buffer: buf };
    }

    const buf = Buffer.from(await Promise.race([res.arrayBuffer(), abortPromise]));
    if (buf.length > maxBytes) {
      throw new Error(`Downloaded archive exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    return { ok: true, status: Number(res.status || 200), buffer: buf };
  } catch (err) {
    if (!ctrl.signal.aborted) {
      try {
        ctrl.abort();
      } catch {}
    }
    if (timeoutKind || isAbortOrTimeoutError(err)) {
      throw new ArchiveDownloadTimeoutError(timeoutKind || 'total', timeoutDuration);
    }
    throw err;
  } finally {
    clearTimeout(totalTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (onAbortReject) ctrl.signal.removeEventListener('abort', onAbortReject);
    if (reader) {
      cancelReaderSafe(reader);
      reader = null;
    } else if (ctrl.signal.aborted && res) {
      cancelResponseBodySafe(res);
    }
  }
}

async function verifyPluginZipChecksum(
  zipBuf,
  pluginZipName,
  checksumsUrl,
  { fetchFn, headers, totalDeadlineMs, idleTimeoutMs }
) {
  const remaining = totalDeadlineMs - Date.now();
  if (remaining <= 0) {
    throw new ArchiveDownloadTimeoutError('total', idleTimeoutMs);
  }
  const checksumDeadline = Date.now() + Math.min(15000, remaining);
  let res;
  try {
    res = await downloadBufferWithTimeout(fetchFn, checksumsUrl, {
      headers,
      totalDeadlineMs: checksumDeadline,
      idleTimeoutMs: Math.min(15000, idleTimeoutMs),
      maxBytes: 256 * 1024,
    });
  } catch (err) {
    if (err instanceof ArchiveDownloadTimeoutError && totalDeadlineMs - Date.now() <= 0) {
      throw err;
    }
    if (/exceeds maximum allowed size/i.test(String(err?.message || ''))) {
      return { status: 'invalid', error: 'Release SHA256SUMS manifest exceeds size limit' };
    }
    return { status: 'unavailable' };
  }
  if (!res.ok) {
    if (res.status === 404 || res.status === 410) {
      return { status: 'unavailable' };
    }
    return { status: 'invalid', error: `Failed to verify SHA256SUMS manifest (HTTP ${res.status})` };
  }
  if (!res.buffer || res.buffer.length === 0) {
    return { status: 'invalid', error: 'Release SHA256SUMS manifest is empty' };
  }
  const sums = parseSha256Sums(res.buffer.toString('utf8'));
  const meta = sums._meta || { validLines: 0, invalidLines: 0, conflict: false };
  if (meta.validLines === 0 || meta.invalidLines > 0 || meta.conflict) {
    return { status: 'invalid', error: 'Release SHA256SUMS manifest is malformed' };
  }
  const expected = sums.get(pluginZipName);
  if (!expected) {
    return { status: 'invalid', error: `Release SHA256SUMS manifest missing entry for ${pluginZipName}` };
  }
  const actual = createHash('sha256').update(zipBuf).digest('hex');
  if (actual !== expected) {
    return { status: 'mismatch', expected, actual };
  }
  return { status: 'verified', expected, actual };
}

const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function hasZip64ExtraField(extraBuf) {
  let off = 0;
  while (off + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(off);
    const dataSize = extraBuf.readUInt16LE(off + 2);
    if (headerId === 0x0001) return true;
    off += 4 + dataSize;
  }
  return false;
}

function isUnsafeZipSegment(seg) {
  if (!seg || seg === '.' || seg === '..') return true;
  if (seg.includes(':') || /[\x00-\x1f]/.test(seg)) return true;
  if (/[ .]$/.test(seg)) return true;
  if (WINDOWS_RESERVED_NAME_RE.test(seg)) return true;
  return false;
}

function extractZipArchive(zipBuf, extractDir) {
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    throw new Error('Invalid ZIP archive: buffer too short');
  }
  const minEocdPos = Math.max(0, zipBuf.length - 65557);
  let eocdPos = -1;
  for (let i = zipBuf.length - 22; i >= minEocdPos; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = zipBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBuf.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP archive: missing end-of-central-directory record');
  }

  const diskNum = zipBuf.readUInt16LE(eocdPos + 4);
  const cdDisk = zipBuf.readUInt16LE(eocdPos + 6);
  const entriesOnDisk = zipBuf.readUInt16LE(eocdPos + 8);
  const entryCount = zipBuf.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuf.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
  if (diskNum !== 0 || cdDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new Error('Unsupported multi-disk ZIP archive');
  }
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported ZIP64 archive');
  }
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`);
  }
  if (cdOffset + cdSize > eocdPos) {
    throw new Error('Invalid ZIP archive: central directory out of bounds');
  }

  mkdirSync(extractDir, { recursive: true });
  const resolvedExtractDir = realpathSync.native(extractDir);
  let pos = cdOffset;
  let totalUncompressed = 0;
  const seenPaths = new Map(); // normalized lower path -> 'file' | 'dir'
  const explicitDirs = new Set();

  for (let i = 0; i < entryCount; i += 1) {
    if (pos + 46 > cdOffset + cdSize || zipBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupted central directory entry');
    }
    const versionMadeBy = zipBuf.readUInt16LE(pos + 4);
    const flags = zipBuf.readUInt16LE(pos + 8);
    const method = zipBuf.readUInt16LE(pos + 10);
    const expectedCrc = zipBuf.readUInt32LE(pos + 16);
    const compressedSize = zipBuf.readUInt32LE(pos + 20);
    const uncompressedSize = zipBuf.readUInt32LE(pos + 24);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const diskNumberStart = zipBuf.readUInt16LE(pos + 34);
    const externalAttrs = zipBuf.readUInt32LE(pos + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: truncated central directory entry');
    }
    if (diskNumberStart !== 0) {
      throw new Error('Unsupported multi-disk ZIP archive');
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      hasZip64ExtraField(zipBuf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen))
    ) {
      throw new Error('Unsupported ZIP64 archive');
    }
    if ((flags & 0x1) !== 0) {
      throw new Error('Unsupported encrypted ZIP archive');
    }
    if ((versionMadeBy >> 8) === 3) {
      const modeType = (externalAttrs >>> 16) & 0o170000;
      if (modeType !== 0 && modeType !== 0o100000 && modeType !== 0o040000) {
        throw new Error('Release archive contains an unsupported file type');
      }
    }

    const cdNameBuf = zipBuf.subarray(pos + 46, pos + 46 + nameLen);
    if (cdNameBuf.length > MAX_ZIP_PATH_BYTES) {
      throw new Error('Unsafe ZIP entry path: path exceeds maximum length');
    }
    const rawName = cdNameBuf.toString('utf8');
    pos = nextPos;
    if (!rawName || rawName.includes('\0') || rawName.includes('\\')) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }
    if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }
    const isDir = rawName.endsWith('/');
    const trimmed = isDir ? rawName.slice(0, -1) : rawName;
    if (!trimmed) continue;
    const segments = trimmed.split('/');
    if (segments.length > MAX_ZIP_PATH_DEPTH || segments.some(isUnsafeZipSegment)) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }

    const destPath = resolve(resolvedExtractDir, ...segments);
    if (!containsUpdatePath(resolvedExtractDir, destPath) || destPath === resolvedExtractDir) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }

    // Validate Local File Header consistency for both directory and file entries
    if (localHeaderOffset + 30 > cdOffset || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Invalid ZIP archive: corrupted local file header');
    }
    const localFlags = zipBuf.readUInt16LE(localHeaderOffset + 6);
    const localMethod = zipBuf.readUInt16LE(localHeaderOffset + 8);
    const localCrc = zipBuf.readUInt32LE(localHeaderOffset + 14);
    const localCompSize = zipBuf.readUInt32LE(localHeaderOffset + 18);
    const localUncompSize = zipBuf.readUInt32LE(localHeaderOffset + 22);
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error('Invalid ZIP archive: entry data out of bounds');
    }
    const localNameBuf = zipBuf.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen);
    if (!localNameBuf.equals(cdNameBuf)) {
      throw new Error(`Invalid ZIP archive: local/central filename mismatch for ${rawName}`);
    }
    if (localMethod !== method || localFlags !== flags) {
      throw new Error(`Invalid ZIP archive: local/central header mismatch for ${rawName}`);
    }
    if (
      localCompSize === 0xffffffff ||
      localUncompSize === 0xffffffff ||
      hasZip64ExtraField(zipBuf.subarray(localHeaderOffset + 30 + localNameLen, dataStart))
    ) {
      throw new Error('Unsupported ZIP64 archive');
    }
    if ((localFlags & 0x0008) === 0 && (localCrc !== expectedCrc || localCompSize !== compressedSize || localUncompSize !== uncompressedSize)) {
      throw new Error(`Invalid ZIP archive: local/central size or CRC mismatch for ${rawName}`);
    }

    // Validate parent directory types against earlier entries
    for (let p = 1; p < segments.length; p += 1) {
      const parentKey = segments.slice(0, p).join('/').toLowerCase();
      const existingParent = seenPaths.get(parentKey);
      if (existingParent === 'file') {
        throw new Error(`ZIP path collision with existing file: ${rawName}`);
      }
      seenPaths.set(parentKey, 'dir');
    }

    const normKey = segments.join('/').toLowerCase();
    if (isDir) {
      if (seenPaths.get(normKey) === 'file') {
        throw new Error(`ZIP path collision between directory and file: ${rawName}`);
      }
      if (explicitDirs.has(normKey)) {
        throw new Error(`Duplicate ZIP directory entry: ${rawName}`);
      }
      explicitDirs.add(normKey);
      seenPaths.set(normKey, 'dir');
      mkdirSync(destPath, { recursive: true });
      continue;
    }

    if (seenPaths.has(normKey)) {
      throw new Error(`Duplicate or conflicting ZIP entry path: ${rawName}`);
    }
    seenPaths.set(normKey, 'file');

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size (${MAX_ZIP_UNCOMPRESSED_BYTES} bytes)`);
    }

    const compSlice = zipBuf.subarray(dataStart, dataEnd);
    let out;
    if (method === 0) {
      out = Buffer.from(compSlice);
    } else if (method === 8) {
      out = inflateRawSync(compSlice, { maxOutputLength: Math.max(uncompressedSize, 1) });
    } else {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    if (out.length !== uncompressedSize) {
      throw new Error(`Invalid ZIP archive: uncompressed size mismatch for ${rawName}`);
    }
    if (computeCrc32(out) !== expectedCrc) {
      throw new Error(`Invalid ZIP archive: CRC32 mismatch for ${rawName}`);
    }

    mkdirSync(dirname(destPath), { recursive: true });
    writeFileSync(destPath, out, { flag: 'wx' });
  }

  if (pos !== cdOffset + cdSize) {
    throw new Error('Invalid ZIP archive: trailing bytes in central directory');
  }
}

const NON_BACKEND_EXEMPT_EXACT = new Set([
  'src/style.css',
  'src/effort-core.js',
  'src/i18n-core.js',
  'src/ripple-core.js',
  'src/mascot-core.js',
  'src/corner-dots-core.js',
  'sidecars/studio/index.html',
]);

function normalizeUpdateRelPath(file) {
  return String(file || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function isManifestListedPartPath(relPath) {
  const lower = normalizeUpdateRelPath(relPath).toLowerCase();
  return (
    /^src\/(?:runtime\/[^/]+\.js|styles\/[^/]+\.css)$/.test(lower) ||
    lower.startsWith('sidecars/studio/ui/')
  );
}

function isStudioUiAssetPath(relPath) {
  const lower = normalizeUpdateRelPath(relPath).toLowerCase();
  return lower.startsWith('sidecars/studio/ui/') || lower === 'sidecars/studio/index.html';
}

function requiresBackendRestart(file) {
  const norm = normalizeUpdateRelPath(file);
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

function isManifestRuntimeChangedContent(relPath, nextRaw, prevRaw) {
  const norm = normalizeUpdateRelPath(relPath).toLowerCase();
  if (norm !== 'plugin.json' && norm !== 'package.json') return true;
  if (nextRaw === null || nextRaw === undefined || prevRaw === null || prevRaw === undefined) return true;
  try {
    const nextText = Buffer.isBuffer(nextRaw) ? nextRaw.toString('utf8') : String(nextRaw);
    const prevText = Buffer.isBuffer(prevRaw) ? prevRaw.toString('utf8') : String(prevRaw);
    const nextJson = cdp.parseJsonText(nextText);
    const prevJson = cdp.parseJsonText(prevText);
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

function isManifestRuntimeChanged(relPath, srcPath, dstPath) {
  const norm = normalizeUpdateRelPath(relPath).toLowerCase();
  if (norm !== 'plugin.json' && norm !== 'package.json') return true;
  try {
    return isManifestRuntimeChangedContent(relPath, readFileSync(srcPath, 'utf8'), readFileSync(dstPath, 'utf8'));
  } catch {
    return true;
  }
}

function classifyChangeRequiresRestart({ relPath, existedBefore = true, existsAfter = true, prevBuf = null, nextBuf = null }) {
  const norm = normalizeUpdateRelPath(relPath);
  if (!norm) return false;
  if (prevBuf && nextBuf && prevBuf.equals(nextBuf)) return false;
  // Adding or deleting a file under manifest-listed UI/runtime/style parts cannot be discovered
  // by an already-running process's frozen ESM/CJS manifest list.
  if (isManifestListedPartPath(norm) && (!existedBefore || !existsAfter)) {
    return true;
  }
  if (!requiresBackendRestart(norm)) return false;
  if (!existedBefore || !existsAfter) return true;
  return isManifestRuntimeChangedContent(norm, nextBuf, prevBuf);
}

async function activateUpdate(reinjectFn, filesUpdated, backendChanged) {
  try {
    const result = await reinjectFn();
    if (result?.ok === false || (typeof result?.code === 'number' && result.code !== 0)) {
      throw new Error(result.error || result.stderr || `Reinjection failed (code ${result.code ?? 'unknown'})`);
    }
    return {
      filesUpdated,
      backendChanged: Boolean(backendChanged),
      reinjectOk: true,
      reinjectError: backendChanged ? 'Restart Antigravity to load the updated plugin backend.' : '',
      needsRestart: Boolean(backendChanged),
    };
  } catch (err) {
    return {
      filesUpdated,
      backendChanged: Boolean(backendChanged),
      reinjectOk: false,
      reinjectError: err?.message || String(err),
      needsRestart: true,
    };
  }
}

async function performArchiveSelfUpdate({
  pluginDir,
  pluginDataDir,
  targetTag = '',
  fetchFn = typeof fetch === 'function' ? fetch : null,
  execFn = execFileSync,
  reinjectFn = () => runSubprocessReinject(pluginDir),
  onDiskCommit = null,
  copyPlanApplier = applyArchiveCopyPlan,
  timeoutMs = DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS,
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
  const encodedTag = encodeURIComponent(normalizedTag);
  const pluginZipName = `Claude-Studio-${normalizedTag}-plugin.zip`;
  const pluginZipUrl = `https://github.com/eosglyph/agy-claude-studio/releases/download/${encodedTag}/${encodeURIComponent(pluginZipName)}`;
  const checksumsUrl = `https://github.com/eosglyph/agy-claude-studio/releases/download/${encodedTag}/SHA256SUMS.txt`;
  const tarUrl = `https://github.com/eosglyph/agy-claude-studio/archive/refs/tags/${encodedTag}.tar.gz`;
  const tmpRoot = mkdtempSync(join(tmpdir(), 'agy-cs-upd-'));
  const archivePath = join(tmpRoot, 'release.tar.gz');
  const extractDir = join(tmpRoot, 'extracted');

  const effectiveTotalMs = Math.max(10, Number(timeoutMs) || DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS);
  const effectiveIdleMs = Math.max(10, Math.min(Number(idleTimeoutMs) || DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS, effectiveTotalMs));
  const totalDeadlineMs = Date.now() + effectiveTotalMs;
  const headers = { 'User-Agent': `agy-claude-studio/${cdp.PLUGIN_VERSION}` };

  try {
    let extractedFormat = '';
    let primaryErr = null;
    let primaryHttpStatus = 0;
    let primaryZipBuf = null;

    // 1. Prefer the slim runtime-only plugin ZIP published alongside every Release (~0.5 MB vs ~6.4 MB full repo tarball)
    try {
      const zipRes = await downloadBufferWithTimeout(fetchFn, pluginZipUrl, {
        headers,
        totalDeadlineMs,
        idleTimeoutMs: effectiveIdleMs,
      });
      if (zipRes.ok && zipRes.buffer && zipRes.buffer.length >= 22) {
        const b = zipRes.buffer;
        if (b[0] === 0x50 && b[1] === 0x4b) {
          primaryZipBuf = b;
        } else {
          primaryErr = new Error('Downloaded plugin package is not a valid ZIP archive');
        }
      } else if (!zipRes.ok) {
        primaryHttpStatus = zipRes.status;
        primaryErr = new Error(`HTTP ${zipRes.status}`);
      } else {
        primaryErr = new Error('Downloaded archive is empty');
      }
    } catch (err) {
      if (err instanceof ArchiveDownloadTimeoutError && err.timeoutKind === 'total') {
        throw err;
      }
      primaryErr = err;
    }

    if (primaryZipBuf) {
      const checksum = await verifyPluginZipChecksum(primaryZipBuf, pluginZipName, checksumsUrl, {
        fetchFn,
        headers,
        totalDeadlineMs,
        idleTimeoutMs: effectiveIdleMs,
      });
      if (checksum.status === 'mismatch' || checksum.status === 'invalid') {
        return {
          ...UPDATE_NOT_APPLIED,
          reason: 'archive_checksum_mismatch',
          error: checksum.error || 'Downloaded plugin package failed SHA256 verification',
          releaseUrl: LATEST_RELEASE_WEB_URL,
        };
      }
      extractZipArchive(primaryZipBuf, extractDir);
      extractedFormat = 'plugin-zip';
    }

    // 2. Fallback to GitHub source tag tarball if the slim plugin ZIP is absent (404) or its CDN stalled/errored
    if (!extractedFormat) {
      if (totalDeadlineMs - Date.now() <= 0) {
        if (isAbortOrTimeoutError(primaryErr)) throw primaryErr;
        throw new ArchiveDownloadTimeoutError('total', effectiveTotalMs);
      }
      let tarRes;
      try {
        tarRes = await downloadBufferWithTimeout(fetchFn, tarUrl, {
          headers,
          totalDeadlineMs,
          idleTimeoutMs: effectiveIdleMs,
        });
      } catch (tarErr) {
        if (isAbortOrTimeoutError(tarErr)) throw tarErr;
        if (isAbortOrTimeoutError(primaryErr)) throw primaryErr;
        throw tarErr;
      }
      if (!tarRes.ok) {
        if (isAbortOrTimeoutError(primaryErr)) throw primaryErr;
        return {
          ...UPDATE_NOT_APPLIED,
          reason: 'archive_download_failed',
          error: `HTTP ${tarRes.status || primaryHttpStatus}`,
          releaseUrl: LATEST_RELEASE_WEB_URL,
        };
      }
      const buf = tarRes.buffer;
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
      execFn('tar', ['-xzf', archivePath, '-C', extractDir], {
        env: buildSafeChildEnv(),
        encoding: 'utf8',
        timeout: Math.max(30000, effectiveTotalMs),
      });
      extractedFormat = 'tarball';
    }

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
    let backendChanged = false;
    let uiFilesChanged = false;
    for (const { src, dst, exists } of files) {
      const rel = relative(installRoot, dst);
      const nextBuf = readFileSync(src);
      const prevBuf = exists ? readFileSync(dst) : null;
      if (prevBuf && prevBuf.equals(nextBuf)) continue;
      if (isStudioUiAssetPath(rel)) uiFilesChanged = true;
      if (classifyChangeRequiresRestart({ relPath: rel, existedBefore: exists, existsAfter: true, prevBuf, nextBuf })) {
        backendChanged = true;
      }
    }
    copyPlanApplier(files, join(tmpRoot, 'backup'));

    try {
      lifecycle.cleanupLegacyFlatRootFiles(installRoot);
    } catch {}

    let nextVersion = normalizedTag.replace(/^v/i, '');
    try {
      const pkg = cdp.parseJsonText(readFileSync(join(pluginDir, 'package.json'), 'utf8'));
      if (pkg?.version) nextVersion = String(pkg.version);
    } catch {}

    updateCheckCache = { at: 0, value: null };
    if (typeof onDiskCommit === 'function') {
      onDiskCommit({
        filesUpdated: true,
        backendChanged,
        uiFilesChanged,
        installedVersion: nextVersion,
        mode: 'archive',
      });
    }

    return {
      ok: true,
      ...(await activateUpdate(reinjectFn, true, backendChanged)),
      uiFilesChanged,
      mode: 'archive',
      packageFormat: extractedFormat,
      updated: true,
      version: nextVersion,
      tag: normalizedTag,
    };
  } catch (err) {
    if (err?.incompleteRollback === true) {
      return {
        ok: false,
        filesUpdated: true,
        backendChanged: true,
        reinjectOk: false,
        reinjectError: err.message,
        needsRestart: true,
        incompleteRollback: true,
        rollbackComplete: false,
        reason: 'archive_rollback_incomplete',
        error: err?.message || String(err),
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }
    if (isAbortOrTimeoutError(err)) {
      return {
        ...UPDATE_NOT_APPLIED,
        reason: 'archive_download_timeout',
        error: err instanceof ArchiveDownloadTimeoutError ? err.message : 'Update download timed out',
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }
    return {
      ...UPDATE_NOT_APPLIED,
      rollbackComplete: Boolean(err?.rollbackComplete),
      incompleteRollback: false,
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
  onDiskCommit = null,
  copyPlanApplier = applyArchiveCopyPlan,
  timeoutMs = DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS,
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
        onDiskCommit,
        copyPlanApplier,
        timeoutMs,
        idleTimeoutMs,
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
    const beforeHead = String(execFn('git', ['rev-parse', 'HEAD'], options)).trim();
    const beforeSnapshot = new Map();
    for (const file of changes) {
      const abs = resolve(installRoot, file);
      const existedBefore = existsSync(abs);
      let prevBuf = null;
      if (existedBefore) {
        try {
          prevBuf = readFileSync(abs);
        } catch {}
      }
      beforeSnapshot.set(file, { existedBefore, prevBuf });
    }
    let pullOut = '';
    try {
      pullOut = String(execFn('git', ['merge', '--ff-only', '--no-overwrite-ignore', target], options)).trim();
    } catch (mergeErr) {
      let diskVerifiedClean = true;
      try {
        const afterHead = String(execFn('git', ['rev-parse', 'HEAD'], options)).trim();
        const statusOut = String(execFn('git', ['status', '--porcelain'], options)).trim();
        if (afterHead !== beforeHead || statusOut.length > 0) {
          diskVerifiedClean = false;
        } else {
          for (const [file, snap] of beforeSnapshot.entries()) {
            const abs = resolve(installRoot, file);
            const existsNow = existsSync(abs);
            if (existsNow !== snap.existedBefore) {
              diskVerifiedClean = false;
              break;
            }
            if (existsNow && snap.prevBuf && !readFileSync(abs).equals(snap.prevBuf)) {
              diskVerifiedClean = false;
              break;
            }
          }
        }
      } catch {
        diskVerifiedClean = false;
      }
      if (!diskVerifiedClean) {
        return {
          ok: false,
          filesUpdated: true,
          backendChanged: true,
          reinjectOk: false,
          reinjectError: mergeErr?.message || String(mergeErr),
          needsRestart: true,
          incompleteRollback: true,
          rollbackComplete: false,
          reason: 'git_merge_incomplete',
          error: mergeErr?.message || String(mergeErr),
          releaseUrl: LATEST_RELEASE_WEB_URL,
        };
      }
      return {
        ...UPDATE_NOT_APPLIED,
        rollbackComplete: true,
        incompleteRollback: false,
        reason: 'git_pull_failed',
        error: mergeErr?.message || String(mergeErr),
        releaseUrl: LATEST_RELEASE_WEB_URL,
      };
    }
    const updated = !/already up[ -]to[ -]date/i.test(pullOut);
    let backendChanged = false;
    let uiFilesChanged = false;
    if (updated) {
      for (const file of changes) {
        const abs = resolve(installRoot, file);
        const before = beforeSnapshot.get(file) || { existedBefore: false, prevBuf: null };
        const existsAfter = existsSync(abs);
        let nextBuf = null;
        if (existsAfter) {
          try {
            nextBuf = readFileSync(abs);
          } catch {}
        }
        if (isStudioUiAssetPath(file)) uiFilesChanged = true;
        if (
          classifyChangeRequiresRestart({
            relPath: file,
            existedBefore: before.existedBefore,
            existsAfter,
            prevBuf: before.prevBuf,
            nextBuf,
          })
        ) {
          backendChanged = true;
        }
      }
    }
    let nextVersion = cdp.PLUGIN_VERSION;
    try {
      const pkg = cdp.parseJsonText(readFileSync(join(pluginDir, 'package.json'), 'utf8'));
      if (pkg?.version) nextVersion = String(pkg.version);
    } catch {}
    updateCheckCache = { at: 0, value: null };
    if (updated && typeof onDiskCommit === 'function') {
      onDiskCommit({
        filesUpdated: true,
        backendChanged,
        uiFilesChanged,
        installedVersion: nextVersion,
        mode: 'git',
      });
    }
    return {
      ok: true,
      ...(await activateUpdate(reinjectFn, updated, backendChanged)),
      uiFilesChanged,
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
  DEFAULT_ARCHIVE_TOTAL_TIMEOUT_MS,
  DEFAULT_ARCHIVE_IDLE_TIMEOUT_MS,
  compareSemver,
  inspectGitRepoStateAsyncCached,
  clearUpdateCheckCache,
  stripReleaseInstallTail,
  extractChangelogSection,
  selectLocalizedReleaseNotes,
  checkStudioUpdate,
  fetchReleaseNotes,
  buildSafeChildEnv,
  runSubprocessReinject,
  requiresBackendRestart,
  isManifestRuntimeChanged,
  isManifestRuntimeChangedContent,
  classifyChangeRequiresRestart,
  applyArchiveCopyPlan,
  parseSha256Sums,
  extractZipArchive,
  performArchiveSelfUpdate,
  performStudioSelfUpdate,
};
