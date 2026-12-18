#!/usr/bin/env node
// Antigravity Official Changelog & Version (ver) Fetcher (MIT, zero external dependencies).
// Usage:
//   node scripts/fetch-agy-changelog.mjs [--all] [--limit N] [--json] [--push] [--raw]
// Fetches https://antigravity.google/docs/changelog.md for the latest Antigravity App releases,
// caches & auto-translates release notes with batched requests, 429 circuit-breaking, and
// Antigravity domain terminology cleanup, then renders a Markdown overview table + structured details.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const CHANGELOG_URL = 'https://antigravity.google/docs/changelog.md';
const GOOGLE_TRANSLATE_URL = 'https://translate.googleapis.com/translate_a/single';
const MYMEMORY_TRANSLATE_URL = 'https://api.mymemory.translated.net/get';
const TRANSLATED_CACHE_VERSION = 3;
const BATCH_MAX_CHARS = 3500;
const BATCH_MAX_LINES = 24;
const CHANGELOG_FETCH_TIMEOUT_MS = 10000;
const TRANSLATE_REQUEST_TIMEOUT_MS = 6000;
const TRANSLATE_TOTAL_BUDGET_MS = 18000;
const TRANSLATE_MIN_USEFUL_BUDGET_MS = 100;
const PROVIDER_NET_ERROR_TRIP_THRESHOLD = 2;

const CATEGORY_LABELS = {
  features: { zh: '新功能', en: 'Features', shortZh: '新功能', shortEn: 'features' },
  improvements: { zh: '改进', en: 'Improvements', shortZh: '改进', shortEn: 'improvements' },
  fixes: { zh: '修复', en: 'Fixes', shortZh: '修复', shortEn: 'fixes' },
  performance: { zh: '性能', en: 'Performance', shortZh: '性能', shortEn: 'performance' },
  security: { zh: '安全', en: 'Security', shortZh: '安全', shortEn: 'security' },
  changes: { zh: '变更', en: 'Changes', shortZh: '变更', shortEn: 'changes' },
};

const ZH_TO_CATEGORY_KEY = {
  新功能: 'features',
  改进: 'improvements',
  修复: 'fixes',
  性能: 'performance',
  安全: 'security',
  变更: 'changes',
};

function parseCliArgs(argv) {
  const out = {
    push: false,
    showAll: false,
    asJson: false,
    rawOnly: false,
    limit: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--push') out.push = true;
    else if (a === '--all') out.showAll = true;
    else if (a === '--json') out.asJson = true;
    else if (a === '--raw' || a === '--en') out.rawOnly = true;
    else if ((a === '--limit' || a === '-n') && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) out.limit = Math.max(1, Math.min(15, n));
    }
  }
  return out;
}

function resolveDataDir() {
  return (
    process.env.PLUGIN_DATA ||
    process.env.AGY_CLAUDE_STUDIO_DATA_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio')
  );
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function writeJsonSafe(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|section|article|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function cleanBulletLine(raw) {
  let line = String(raw || '').trim();
  // Separate merged category headers like "Fixes(1)Fixed an issue..." or "Improvements(2)Added..."
  line = line.replace(/^(Improvements|Fixes|Features|Changes|Security|Performance)\s*\((\d+)\)\s*/i, (_, cat, cnt) => {
    const meta = CATEGORY_LABELS[cat.toLowerCase()];
    const zhCat = meta ? meta.zh : cat;
    return `【${zhCat} (${cnt})】`;
  });
  return line;
}

const CATEGORY_HEADING_RE = /^(?:Improvements|Fixes|Features|Changes|Security|Performance)(?:(?:\s*\(\d+\))?:?$|\s*\(\d+\))/i;
const PARSED_ZH_CAT_RE = /^【(新功能|改进|修复|性能|安全|变更)(?:\s*\((\d+)\))?】\s*(.*)$/;
const STANDALONE_EN_CAT_RE = /^(Improvements|Fixes|Features|Changes|Security|Performance)(?:\s*\((\d+)\))?:?$/i;

const MAX_RELEASE_BULLETS = 1000;

function isHtmlDocument(raw) {
  const s = String(raw || '').trimStart();
  if (/^<(?:!doctype|html|head|body)\b/i.test(s)) return true;
  return /<(?:article|section|div|details)\b/i.test(s) && !/^#{1,3}\s+Antigravity App\s*$/m.test(s);
}

function parseLatestReleases(text, limit = 5) {
  const source = String(text || '').replace(/\r\n?/g, '\n');
  const mdMatch = source.match(/^#{1,3}\s+Antigravity App\s*$/m);
  const start = mdMatch && typeof mdMatch.index === 'number' ? mdMatch.index : source.indexOf('Antigravity App\nv');
  if (start < 0) return [];
  const slice = source.slice(start, start + 240000);
  const rawLines = slice.split('\n');
  const releases = [];
  let current = null;
  let seenCategory = false;
  let inBullet = false;
  let bulletIndent = null;

  const finalizeCurrent = () => {
    if (!current) return false;
    releases.push(current);
    current = null;
    seenCategory = false;
    inBullet = false;
    bulletIndent = null;
    return releases.length >= limit;
  };

  for (let i = 1; i < rawLines.length; i += 1) {
    const origLine = rawLines[i];
    const rawLine = origLine.trim();
    if (!rawLine) continue;
    if (/^(?:#{1,3}\s+)?(?:Antigravity (?:CLI|IDE|SDK)|IDE Extensions)\b/.test(rawLine)) break;
    if (/^---+$/.test(rawLine)) {
      if (finalizeCurrent()) break;
      continue;
    }
    const verMatch = rawLine.match(/^(?:#{1,6}\s+)?(?:\[(v\d+\.\d+\.\d+)\]\([^)]*\)|(v\d+\.\d+\.\d+))$/);
    if (verMatch) {
      if (finalizeCurrent()) break;
      current = { version: verMatch[1] || verMatch[2], date: '', headline: '', bullets: [] };
      seenCategory = false;
      inBullet = false;
      bulletIndent = null;
      continue;
    }
    if (!current) continue;
    if (rawLine === 'Latest') continue;
    if (!current.date && /^[A-Z][a-z]+ \d{1,2}, 20\d{2}$/.test(rawLine)) {
      current.date = rawLine;
      continue;
    }

    const indentLen = origLine.match(/^[\t ]*/)[0].replace(/\t/g, '  ').length;
    const isBulletLine = /^[*+-]\s+/.test(rawLine);

    if (inBullet && bulletIndent !== null && indentLen > bulletIndent && current.bullets.length > 0) {
      const prevIdx = current.bullets.length - 1;
      const contText = isBulletLine ? rawLine.replace(/^[*+-]\s+/, '').trim() : rawLine;
      if (contText) {
        current.bullets[prevIdx] = isBulletLine
          ? `${current.bullets[prevIdx]} · ${contText}`
          : `${current.bullets[prevIdx]} ${contText}`;
      }
      continue;
    }

    const line = rawLine
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\*\*((?:Improvements|Fixes|Features|Changes|Security|Performance)(?:\s*\(\d+\))?):?\*\*:?$/i, '$1')
      .replace(/^[*+-]\s+/, '')
      .trim();
    if (!line) continue;
    if (CATEGORY_HEADING_RE.test(line)) {
      seenCategory = true;
      inBullet = false;
      bulletIndent = null;
      if (current.bullets.length < MAX_RELEASE_BULLETS) {
        current.bullets.push(cleanBulletLine(line));
      }
      continue;
    }
    if (!current.headline && !seenCategory) {
      current.headline = line;
      continue;
    }
    if (current.bullets.length < MAX_RELEASE_BULLETS) {
      current.bullets.push(cleanBulletLine(line));
      if (isBulletLine) {
        inBullet = true;
        bulletIndent = indentLen;
      } else {
        inBullet = false;
        bulletIndent = null;
      }
    }
  }
  if (current && releases.length < limit) releases.push(current);
  return releases;
}

function matchCategoryBullet(line) {
  const trimmed = String(line || '').trim();
  const zhMatch = trimmed.match(PARSED_ZH_CAT_RE);
  if (zhMatch) {
    const key = ZH_TO_CATEGORY_KEY[zhMatch[1]] || 'changes';
    return {
      key,
      declaredCount: zhMatch[2] ? Number.parseInt(zhMatch[2], 10) : null,
      rest: zhMatch[3].trim(),
    };
  }
  const enMatch = trimmed.match(STANDALONE_EN_CAT_RE);
  if (enMatch) {
    return {
      key: enMatch[1].toLowerCase(),
      declaredCount: enMatch[2] ? Number.parseInt(enMatch[2], 10) : null,
      rest: '',
    };
  }
  return null;
}

function structureRelease(rel, { useTranslated = true } = {}) {
  const bullets =
    useTranslated && Array.isArray(rel?.bulletsZh) && rel.bulletsZh.length > 0
      ? rel.bulletsZh
      : Array.isArray(rel?.bullets)
      ? rel.bullets
      : [];
  const rawBullets = Array.isArray(rel?.bullets) ? rel.bullets : bullets;
  const hasAnyCategory =
    rawBullets.some((b) => Boolean(matchCategoryBullet(b))) || bullets.some((b) => Boolean(matchCategoryBullet(b)));

  const summaryParts = [];
  const sections = [];
  let currentSection = null;

  for (let i = 0; i < bullets.length; i += 1) {
    const line = String(bullets[i] || '').trim();
    if (!line) continue;
    const cat = matchCategoryBullet(line) || matchCategoryBullet(rawBullets[i]);
    if (cat) {
      const meta = CATEGORY_LABELS[cat.key] || { zh: cat.key, en: cat.key };
      currentSection = {
        key: cat.key,
        labelZh: meta.zh,
        labelEn: meta.en,
        declaredCount: cat.declaredCount,
        items: [],
      };
      sections.push(currentSection);
      const displayMatch = matchCategoryBullet(line);
      const body = displayMatch ? displayMatch.rest : '';
      if (body) currentSection.items.push(body);
      continue;
    }
    if (!currentSection) {
      if (hasAnyCategory) {
        summaryParts.push(line);
      } else {
        currentSection = {
          key: 'general',
          labelZh: '更新内容',
          labelEn: 'Highlights',
          declaredCount: null,
          items: [line],
        };
        sections.push(currentSection);
      }
      continue;
    }
    currentSection.items.push(line);
  }

  const counts = {};
  for (const sec of sections) {
    const effectiveCount = Math.max(sec.declaredCount || 0, sec.items.length);
    if (effectiveCount > 0) {
      counts[sec.key] = (counts[sec.key] || 0) + effectiveCount;
    }
  }

  return {
    version: rel?.version || '',
    date: rel?.date || '',
    headline: useTranslated ? rel?.headlineZh || rel?.headline || '' : rel?.headline || '',
    summary: summaryParts.join(' '),
    sections,
    counts,
  };
}

function formatDateZh(enDate) {
  const m = String(enDate || '').match(/^([A-Z][a-z]+)\s+(\d{1,2}),\s*(20\d{2})$/);
  if (!m) return enDate || '未知日期';
  const months = {
    January: 1, February: 2, March: 3, April: 4, May: 5, June: 6,
    July: 7, August: 8, September: 9, October: 10, November: 11, December: 12,
  };
  const mo = months[m[1]];
  if (!mo) return enDate;
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
}

function escapeMdCell(text) {
  return String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function formatCountsBadge(counts, { rawOnly = false } = {}) {
  const order = ['features', 'improvements', 'fixes', 'performance', 'security', 'changes'];
  const parts = [];
  for (const key of order) {
    const n = Number(counts?.[key] || 0);
    if (n <= 0) continue;
    const meta = CATEGORY_LABELS[key];
    parts.push(rawOnly ? `${n} ${meta.shortEn}` : `${n} ${meta.shortZh}`);
  }
  if (parts.length > 0) return parts.join(' / ');
  const general = Number(counts?.general || 0);
  if (general > 0) return rawOnly ? `${general} items` : `${general} 项变更`;
  return '—';
}

function preprocessTranslationText(rawBody) {
  return String(rawBody || '')
    .replace(/\bfloating composer pill\b/gi, 'floating input pill')
    .replace(/\bfloating composer\b/gi, 'floating input box')
    .replace(/\bcomposer\b/gi, 'input box')
    .replace(/\bremote agents\b/gi, 'remote AI agents')
    .replace(/\bremote agent\b/gi, 'remote AI agent')
    .replace(/\b(the|a|single)\s+agent\b/gi, '$1 AI agent')
    .replace(/\bagent (progress|selector|replies|turns)\b/gi, 'AI agent $1')
    .replace(/\bwhile a turn is running\b/gi, 'while a conversation turn is running')
    .replace(/\bduring a turn\b/gi, 'during a conversation turn')
    .replace(/\bduring active turns\b/gi, 'during active conversation turns')
    .replace(/\bsubsequent turns\b/gi, 'subsequent conversation turns')
    .replace(/\blong-running turns\b/gi, 'long-running conversation turns')
    .replace(/\bAI agent turns\b/gi, 'AI agent conversation turns')
    .replace(/\bshortcut\b/gi, 'keyboard shortcut');
}

function postprocessTranslationText(translated, rawSource, targetLang) {
  let out = String(translated || '').trim();
  if (!/^zh/i.test(String(targetLang || ''))) return out;
  const src = String(rawSource || '');
  out = out
    .replace(/浮动作曲家药丸|浮动输入框药丸|浮动输入药丸|浮動作曲家藥丸|浮動輸入框藥丸/g, '浮动输入胶囊')
    .replace(/浮动作曲家|浮動作曲家/g, '浮动输入框')
    .replace(/作曲家/g, '输入框')
    .replace(/在线客服|客服人员|在線客服|客服人員/g, '代理')
    .replace(/AI\s*代理/g, '代理');
  if (/\bpill\b/i.test(src)) {
    out = out.replace(/药丸|藥丸/g, '胶囊');
  }
  if (/\bshortcut\b/i.test(src)) {
    out = out.replace(/捷径|捷徑/g, '快捷键');
  }
  if (/\bturns?\b/i.test(src)) {
    out = out.replace(/回合/g, '对话轮次');
  }
  return out;
}

function splitLinePrefix(line) {
  const str = String(line || '');
  const prefixMatch = str.match(/^(【[^】]+】)\s*/);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  const rawBody = prefixMatch ? str.slice(prefixMatch[0].length).trim() : str.trim();
  return { prefix, rawBody };
}

function isRateLimitError(err) {
  const msg = String(err?.message || err || '');
  return /(?:429|403|quota)/i.test(msg);
}

function formatErrorDetail(err) {
  if (!err) return 'unknown error';
  const baseMsg = String(err?.message || err).trim() || 'unknown error';
  const extras = [];
  const seen = new Set();
  let cur = err;
  for (let depth = 0; cur && typeof cur === 'object' && depth < 4; depth += 1) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const code = typeof cur.code === 'string' && cur.code.trim() ? cur.code.trim() : '';
    const msg = typeof cur.message === 'string' && cur.message.trim() ? cur.message.trim() : '';
    if (depth > 0) {
      if (code && msg && !msg.includes(code)) extras.push(`${code}: ${msg}`);
      else if (msg && msg !== baseMsg) extras.push(msg);
      else if (code) extras.push(code);
    } else if (code && !baseMsg.includes(code)) {
      extras.push(code);
    }
    if (Array.isArray(cur.errors) && cur.errors.length > 0) {
      const subParts = [];
      for (const sub of cur.errors.slice(0, 2)) {
        const subCode = typeof sub?.code === 'string' && sub.code.trim() ? sub.code.trim() : '';
        const subMsg = typeof sub?.message === 'string' && sub.message.trim() ? sub.message.trim() : '';
        const item = subCode && subMsg && !subMsg.includes(subCode)
          ? `${subCode}: ${subMsg}`
          : subMsg || subCode;
        if (item && !subParts.includes(item)) subParts.push(item);
      }
      if (subParts.length > 0) extras.push(subParts.join('; '));
    }
    cur = cur.cause;
  }
  const uniqueExtras = extras.filter((item, idx) => item && item !== baseMsg && extras.indexOf(item) === idx);
  return uniqueExtras.length > 0 ? `${baseMsg} (${uniqueExtras.join(' -> ')})` : baseMsg;
}

function isTransientNetworkError(err) {
  if (!err) return false;
  const name = String(err?.name || '');
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  const detail = formatErrorDetail(err);
  if (/(?:mymemory_input_too_long|google_invalid|google_empty)/i.test(detail)) return false;
  return /(?:fetch failed|timeout|timed out|aborted|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|EHOSTUNREACH|ENETUNREACH|UND_ERR_|socket|network|http_5\d\d|HTTP 5\d\d|status_5\d\d)/i.test(
    detail
  );
}

function isProviderOutageError(err) {
  return isTransientNetworkError(err);
}

function getRemainingBudgetMs(providerState, nowFn = Date.now) {
  if (typeof providerState?.deadlineMs !== 'number' || !Number.isFinite(providerState.deadlineMs)) {
    return Infinity;
  }
  return providerState.deadlineMs - nowFn();
}

function isBudgetExceeded(providerState, nowFn = Date.now, minUsefulMs = 0) {
  const remainingMs = getRemainingBudgetMs(providerState, nowFn);
  if (remainingMs <= 0) return true;
  return minUsefulMs > 0 && remainingMs < minUsefulMs;
}

function clampTimeoutToBudget(timeoutMs, providerState, nowFn = Date.now, minUsefulMs = TRANSLATE_MIN_USEFUL_BUDGET_MS) {
  const remainingMs = getRemainingBudgetMs(providerState, nowFn);
  if (remainingMs <= 0) return 0;
  if (Number.isFinite(remainingMs) && remainingMs < minUsefulMs) return 0;
  const clamped = Number.isFinite(remainingMs) ? Math.min(timeoutMs, Math.floor(remainingMs)) : timeoutMs;
  return Math.max(1, Math.floor(clamped));
}

function recordProviderSuccess(providerState, provider) {
  if (!providerState) return;
  if (provider === 'google') providerState.googleNetErrors = 0;
  else if (provider === 'myMemory') providerState.myMemoryNetErrors = 0;
}

function recordProviderFailure(providerState, provider, err) {
  if (!providerState) return;
  const tripKey = provider === 'google' ? 'googleTripped' : 'myMemoryTripped';
  const countKey = provider === 'google' ? 'googleNetErrors' : 'myMemoryNetErrors';
  if (isRateLimitError(err)) {
    providerState[tripKey] = true;
    return;
  }
  if (isProviderOutageError(err)) {
    providerState[countKey] = Number(providerState[countKey] || 0) + 1;
    if (providerState[countKey] >= PROVIDER_NET_ERROR_TRIP_THRESHOLD) {
      providerState[tripKey] = true;
    }
  }
}

async function fetchChangelogHtml(
  url = CHANGELOG_URL,
  {
    fetchFn = fetch,
    timeoutMs = CHANGELOG_FETCH_TIMEOUT_MS,
    retryDelayMs = 350,
    maxAttempts = 2,
  } = {}
) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await fetchFn(url, {
        headers: { 'User-Agent': 'ClaudeStudioChangelog/1.0' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const httpErr = new Error(`HTTP ${res.status} fetching ${url}`);
        if (res.status >= 500 && attempt + 1 < maxAttempts) {
          lastErr = httpErr;
          if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
          continue;
        }
        throw httpErr;
      }
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt + 1 < maxAttempts && isTransientNetworkError(err)) {
        if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function translateViaGoogle(text, targetLang, fetchFn = fetch, { timeoutMs = TRANSLATE_REQUEST_TIMEOUT_MS } = {}) {
  const url = `${GOOGLE_TRANSLATE_URL}?client=gtx&sl=en&tl=${encodeURIComponent(targetLang)}&dt=t`;
  const body = new URLSearchParams({ q: String(text || '') }).toString();
  const effectiveTimeoutMs = Math.max(1, Math.floor(Number(timeoutMs) || TRANSLATE_REQUEST_TIMEOUT_MS));
  const res = await fetchFn(url, {
    method: 'POST',
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'Mozilla/5.0',
    },
    body,
    signal: AbortSignal.timeout(effectiveTimeoutMs),
  });
  if (!res.ok) throw new Error(`google_http_${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('google_invalid');
  const out = data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('').trim();
  if (!out) throw new Error('google_empty');
  return out;
}

async function translateViaMyMemory(text, targetLang, fetchFn = fetch, { timeoutMs = TRANSLATE_REQUEST_TIMEOUT_MS } = {}) {
  const mmLang = String(targetLang || 'zh-CN').trim() || 'zh-CN';
  // Don't cache the translation of a truncated prefix as if it covered the whole line.
  if (text.length > 460) throw new Error('mymemory_input_too_long');
  const url = `${MYMEMORY_TRANSLATE_URL}?q=${encodeURIComponent(text)}&langpair=en|${encodeURIComponent(mmLang)}`;
  const effectiveTimeoutMs = Math.max(1, Math.floor(Number(timeoutMs) || TRANSLATE_REQUEST_TIMEOUT_MS));
  const res = await fetchFn(url, {
    credentials: 'omit',
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(effectiveTimeoutMs),
  });
  if (!res.ok) throw new Error(`mymemory_http_${res.status}`);
  const data = await res.json();
  if (Number(data?.responseStatus) !== 200) {
    throw new Error(`mymemory_status_${data?.responseStatus ?? 'unknown'}`);
  }
  const out = String(data?.responseData?.translatedText || '').trim();
  if (!out || /MYMEMORY WARNING/i.test(out)) throw new Error('mymemory_quota');
  return out;
}

async function translateLineDetailed(
  line,
  targetLang,
  {
    fetchFn = fetch,
    providerState = null,
    nowFn = Date.now,
    timeoutMs = TRANSLATE_REQUEST_TIMEOUT_MS,
    minUsefulMs = TRANSLATE_MIN_USEFUL_BUDGET_MS,
  } = {}
) {
  if (!line || !/[A-Za-z]{2,}/.test(line)) return { text: line, failed: false };
  const { prefix, rawBody } = splitLinePrefix(line);
  if (!rawBody) return { text: line, failed: false };
  if (isBudgetExceeded(providerState, nowFn, minUsefulMs)) return { text: line, failed: true };
  const body = preprocessTranslationText(rawBody);

  if (!providerState?.googleTripped) {
    const reqTimeoutMs = clampTimeoutToBudget(timeoutMs, providerState, nowFn, minUsefulMs);
    if (reqTimeoutMs <= 0) return { text: line, failed: true };
    try {
      const translated = await translateViaGoogle(body, targetLang, fetchFn, { timeoutMs: reqTimeoutMs });
      recordProviderSuccess(providerState, 'google');
      return { text: prefix + postprocessTranslationText(translated, rawBody, targetLang), failed: false };
    } catch (err) {
      recordProviderFailure(providerState, 'google', err);
    }
  }

  if (!providerState?.myMemoryTripped) {
    const reqTimeoutMs = clampTimeoutToBudget(timeoutMs, providerState, nowFn, minUsefulMs);
    if (reqTimeoutMs <= 0) return { text: line, failed: true };
    try {
      const translated = await translateViaMyMemory(body, targetLang, fetchFn, { timeoutMs: reqTimeoutMs });
      recordProviderSuccess(providerState, 'myMemory');
      return { text: prefix + postprocessTranslationText(translated, rawBody, targetLang), failed: false };
    } catch (err) {
      recordProviderFailure(providerState, 'myMemory', err);
    }
  }

  return { text: line, failed: true };
}

async function translateLinesBatched(
  lines,
  targetLang,
  {
    fetchFn = fetch,
    providerState = null,
    nowFn = Date.now,
    retryDelayMs = 350,
    timeoutMs = TRANSLATE_REQUEST_TIMEOUT_MS,
    minUsefulMs = TRANSLATE_MIN_USEFUL_BUDGET_MS,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}
) {
  const results = lines.map((line) => ({ text: line, failed: false }));
  const pending = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = String(lines[i] || '');
    if (!line || !/[A-Za-z]{2,}/.test(line)) continue;
    const { prefix, rawBody } = splitLinePrefix(line);
    if (!rawBody || STANDALONE_EN_CAT_RE.test(rawBody)) continue;
    pending.push({
      index: i,
      line,
      prefix,
      rawBody,
      body: preprocessTranslationText(rawBody).replace(/\r?\n+/g, ' ').trim(),
    });
  }
  if (!pending.length) return results;

  // Group into safe ~3500-char POST chunks so a typical release translates in 1 HTTP call
  const chunks = [];
  let curChunk = [];
  let curLen = 0;
  for (const item of pending) {
    const addLen = item.body.length + 1;
    if (curChunk.length > 0 && (curChunk.length >= BATCH_MAX_LINES || curLen + addLen > BATCH_MAX_CHARS)) {
      chunks.push(curChunk);
      curChunk = [];
      curLen = 0;
    }
    curChunk.push(item);
    curLen += addLen;
  }
  if (curChunk.length > 0) chunks.push(curChunk);

  for (const chunk of chunks) {
    if (isBudgetExceeded(providerState, nowFn, minUsefulMs)) {
      for (const it of chunk) {
        results[it.index] = { text: it.line, failed: true };
      }
      continue;
    }
    if (!providerState?.googleTripped) {
      let chunkDone = false;
      for (
        let attempt = 0;
        attempt < 2 && !chunkDone && !providerState?.googleTripped && !isBudgetExceeded(providerState, nowFn, minUsefulMs);
        attempt += 1
      ) {
        const reqTimeoutMs = clampTimeoutToBudget(timeoutMs, providerState, nowFn, minUsefulMs);
        if (reqTimeoutMs <= 0) break;
        try {
          const joined = chunk.map((it) => it.body).join('\n');
          const translatedBlock = await translateViaGoogle(joined, targetLang, fetchFn, { timeoutMs: reqTimeoutMs });
          recordProviderSuccess(providerState, 'google');
          const parts = translatedBlock
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (parts.length === chunk.length) {
            for (let k = 0; k < chunk.length; k += 1) {
              const it = chunk[k];
              results[it.index] = {
                text: it.prefix + postprocessTranslationText(parts[k], it.rawBody, targetLang),
                failed: false,
              };
            }
            chunkDone = true;
            break;
          }
          break;
        } catch (err) {
          recordProviderFailure(providerState, 'google', err);
          if (providerState?.googleTripped || isBudgetExceeded(providerState, nowFn, minUsefulMs)) {
            break;
          }
          if (attempt === 0 && retryDelayMs > 0) {
            const remainingBeforeRetry = getRemainingBudgetMs(providerState, nowFn);
            if (remainingBeforeRetry <= 0 || (Number.isFinite(remainingBeforeRetry) && remainingBeforeRetry <= minUsefulMs)) {
              break;
            }
            const maxSleepMs = Number.isFinite(remainingBeforeRetry)
              ? Math.min(retryDelayMs, Math.max(0, Math.floor(remainingBeforeRetry - minUsefulMs)))
              : retryDelayMs;
            if (maxSleepMs <= 0) {
              break;
            }
            await sleepFn(maxSleepMs);
          }
        }
      }
      if (chunkDone) continue;
    }

    // Fallback per-line (respects rate-limit/outage circuit breakers and overall time budget)
    for (const it of chunk) {
      results[it.index] = await translateLineDetailed(it.line, targetLang, {
        fetchFn,
        providerState,
        nowFn,
        timeoutMs,
        minUsefulMs,
      });
    }
  }

  return results;
}

async function translateLine(line, targetLang) {
  const result = await translateLineDetailed(line, targetLang);
  return result.text;
}

function buildReleaseContentHash(rel) {
  const payload = JSON.stringify({
    headline: String(rel?.headline || ''),
    bullets: Array.isArray(rel?.bullets) ? rel.bullets.map((item) => String(item || '')) : [],
  });
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

function buildTranslationCacheKey(rel, targetLang) {
  return `${rel.version}:${targetLang}:${buildReleaseContentHash(rel)}`;
}

async function translateReleasesWithCache(
  releases,
  targetLang,
  state,
  {
    translateLineFn = translateLineDetailed,
    fetchFn = fetch,
    detailCount = Infinity,
    translationBudgetMs = TRANSLATE_TOTAL_BUDGET_MS,
    nowFn = Date.now,
    retryDelayMs = 350,
    timeoutMs = TRANSLATE_REQUEST_TIMEOUT_MS,
    minUsefulMs = TRANSLATE_MIN_USEFUL_BUDGET_MS,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}
) {
  const prevCacheVersion = state.translatedCacheVersion;
  const previousFullCache =
    typeof prevCacheVersion === 'number' &&
    prevCacheVersion >= 2 &&
    prevCacheVersion < TRANSLATED_CACHE_VERSION &&
    state.translatedCache &&
    typeof state.translatedCache === 'object'
      ? { ...state.translatedCache }
      : null;

  if (
    !state.translatedCache ||
    typeof state.translatedCache !== 'object' ||
    state.translatedCacheVersion !== TRANSLATED_CACHE_VERSION
  ) {
    state.translatedCache = {};
    state.translatedHeadlineCache = {};
    state.translatedCacheVersion = TRANSLATED_CACHE_VERSION;
  }
  if (!state.translatedHeadlineCache || typeof state.translatedHeadlineCache !== 'object') {
    state.translatedHeadlineCache = {};
  }

  const translated = new Array(releases.length);
  const pending = [];
  const lines = [];
  const fullOffsets = new Map();
  const headlineOffsets = new Map();

  for (let idx = 0; idx < releases.length; idx += 1) {
    const rel = releases[idx];
    const needFull = idx < detailCount;
    const contentHash = buildReleaseContentHash(rel);
    const cacheKey = `${rel.version}:${targetLang}:${contentHash}`;
    const cached = state.translatedCache[cacheKey];

    if (
      cached &&
      cached.contentHash === contentHash &&
      cached.targetLang === targetLang &&
      cached.headlineSrc === rel.headline &&
      Array.isArray(cached.bullets) &&
      cached.bullets.length === rel.bullets.length
    ) {
      translated[idx] = {
        ...rel,
        headlineZh: cached.headlineZh || rel.headline,
        bulletsZh: cached.bullets,
        translationFailed: false,
      };
      continue;
    }

    let hKey = null;
    if (!needFull) {
      const headlineHash = createHash('sha256').update(String(rel.headline || ''), 'utf8').digest('hex').slice(0, 16);
      hKey = `${rel.version}:${targetLang}:${headlineHash}`;
      const cachedHeadline = state.translatedHeadlineCache[hKey];
      if (!fullOffsets.has(cacheKey) && cachedHeadline && cachedHeadline.headlineSrc === rel.headline && cachedHeadline.headlineZh) {
        translated[idx] = {
          ...rel,
          headlineZh: cachedHeadline.headlineZh,
          bulletsZh: rel.bullets,
          translationFailed: false,
        };
        continue;
      }
    }

    // Share only identical cache keys. Different versions keep their positions
    // even when their English headlines happen to be identical.
    let start = fullOffsets.get(cacheKey) ?? (hKey ? headlineOffsets.get(hKey) : undefined);
    if (start === undefined) {
      start = lines.length;
      lines.push(rel.headline);
      if (needFull) {
        fullOffsets.set(cacheKey, start);
        lines.push(...rel.bullets);
      } else {
        headlineOffsets.set(hKey, start);
      }
    }
    pending.push({ idx, start, cacheKey, contentHash, hKey });
  }

  if (!pending.length) return translated;
  let results;
  if (translateLineFn === translateLineDetailed) {
    const providerState = {
      googleTripped: false,
      myMemoryTripped: false,
      googleNetErrors: 0,
      myMemoryNetErrors: 0,
      deadlineMs: Number.isFinite(translationBudgetMs) ? nowFn() + translationBudgetMs : Infinity,
    };
    results = await translateLinesBatched(lines, targetLang, {
      fetchFn,
      providerState,
      nowFn,
      retryDelayMs,
      timeoutMs,
      minUsefulMs,
      sleepFn,
    });
  } else {
    results = [];
    for (const line of lines) {
      const res = await translateLineFn(line, targetLang);
      results.push(typeof res === 'string' ? { text: res, failed: false } : res);
    }
  }

  for (const { idx, start, cacheKey, contentHash, hKey } of pending) {
    const rel = releases[idx];
    const headlineRes = results[start];
    let headlineZh = headlineRes.text;
    if (hKey) {
      const full = state.translatedCache[cacheKey];
      if (fullOffsets.has(cacheKey) && full?.headlineSrc === rel.headline &&
          full.contentHash === contentHash && full.bullets?.length === rel.bullets.length) {
        // Preserve the full-cache result even when an identical release is in
        // the overview-only range (the sequential implementation did this).
        translated[idx] = {
          ...rel, headlineZh: full.headlineZh || rel.headline, bulletsZh: full.bullets, translationFailed: false,
        };
        continue;
      }
      const failed = Boolean(headlineRes.failed);
      if (!failed && headlineZh) {
        state.translatedHeadlineCache[hKey] = {
          targetLang,
          headlineSrc: rel.headline,
          headlineZh,
        };
        const hKeys = Object.keys(state.translatedHeadlineCache);
        if (hKeys.length > 24) {
          for (const oldKey of hKeys.slice(0, hKeys.length - 24)) {
            delete state.translatedHeadlineCache[oldKey];
          }
        }
      }
      translated[idx] = { ...rel, headlineZh, bulletsZh: rel.bullets, translationFailed: failed };
      continue;
    }

    const bulletResults = results.slice(start + 1, start + 1 + rel.bullets.length);
    const anyFailed = headlineRes.failed || bulletResults.some((r) => r.failed);
    let bulletsZh = bulletResults.map((r) => r.text);
    if (!anyFailed) {
      state.translatedCache[cacheKey] = {
        contentHash,
        targetLang,
        headlineSrc: rel.headline,
        headlineZh,
        bullets: bulletsZh,
      };
      // Keep cache compact (latest 10 entries)
      const keys = Object.keys(state.translatedCache);
      if (keys.length > 10) {
        for (const oldKey of keys.slice(0, keys.length - 10)) {
          delete state.translatedCache[oldKey];
        }
      }
      translated[idx] = { ...rel, headlineZh, bulletsZh, translationFailed: false };
    } else {
      delete state.translatedCache[cacheKey];
      // Graceful migration fallback: reuse previous v2+ cached entry with glossary cleanup if available
      const prev = previousFullCache?.[cacheKey];
      const prevFallback = prev?.contentHash === contentHash && prev.targetLang === targetLang &&
        prev.headlineSrc === rel.headline && Array.isArray(prev.bullets) && prev.bullets.length === rel.bullets.length;
      if (prevFallback) {
        headlineZh = postprocessTranslationText(prev.headlineZh, rel.headline, targetLang);
        bulletsZh = prev.bullets.map((b, bi) => {
          const { prefix, rawBody } = splitLinePrefix(b);
          return prefix + postprocessTranslationText(rawBody, rel.bullets[bi], targetLang);
        });
      }
      translated[idx] = { ...rel, headlineZh, bulletsZh, translationFailed: !prevFallback };
    }
  }
  return translated;
}

function formatChangelogReport({
  releases,
  prevVersion = '',
  isNew = false,
  showAll = false,
  rawOnly = false,
  translationFallback = false,
}) {
  const structured = releases.map((rel) => structureRelease(rel, { useTranslated: !rawOnly }));
  const latest = structured[0];
  const latestDate = rawOnly ? latest.date || 'Unknown' : formatDateZh(latest.date);
  const latestCountsText = formatCountsBadge(latest.counts, { rawOnly });

  const statusTag = isNew
    ? `🆕 发现 Antigravity 新版本 ${latest.version}（上次 ${prevVersion}）`
    : prevVersion
    ? `✅ Antigravity 最新 ${latest.version}（无新版本）`
    : `📌 Antigravity 最新 ${latest.version}`;

  const lines = [
    `${statusTag} · ${latestDate}${latestCountsText !== '—' ? ` · ${latestCountsText}` : ''}`,
  ];

  if (translationFallback && !rawOnly) {
    lines.push('注：公共翻译接口当前限流或连接超时，部分内容暂以英文展示，稍后重跑会自动补齐中文缓存。');
  }

  lines.push(
    '',
    '### 最近版本总览（Antigravity App）',
    '| 版本 | 发布日期 | 改动规模 | 核心主题 |',
    '| --- | --- | ---: | --- |'
  );

  for (let i = 0; i < structured.length; i += 1) {
    const item = structured[i];
    const verCell = i === 0 ? `\`${escapeMdCell(item.version)}\` **最新**` : `\`${escapeMdCell(item.version)}\``;
    const dateCell = rawOnly ? item.date || '—' : formatDateZh(item.date);
    const scaleCell = formatCountsBadge(item.counts, { rawOnly });
    const topicCell = escapeMdCell(item.headline || '—');
    lines.push(`| ${verCell} | ${dateCell} | ${scaleCell} | ${topicCell} |`);
  }

  const detailLimit = Math.min(1, structured.length);
  const perSectionCap = showAll ? 120 : 30;
  let anyTruncated = false;

  for (let i = 0; i < detailLimit; i += 1) {
    const item = structured[i];
    const dateLabel = rawOnly ? item.date || 'Unknown' : formatDateZh(item.date);
    lines.push('');
    lines.push(`### ${item.version} 更新详情（${dateLabel}）`);
    if (item.headline) lines.push(`**${item.headline}**`);
    if (item.summary) lines.push(item.summary);

    for (const sec of item.sections) {
      const total = Math.max(sec.declaredCount || 0, sec.items.length);
      const secTitle = rawOnly ? `${sec.labelEn} (${total})` : `${sec.labelZh}（${total} 项）`;
      lines.push('');
      lines.push(`#### ${secTitle}`);
      const shown = sec.items.slice(0, perSectionCap);
      for (const entry of shown) {
        lines.push(`- ${entry}`);
      }
      const omitted = Math.max(0, total - shown.length);
      if (omitted > 0) {
        anyTruncated = true;
        lines.push(
          showAll
            ? `- … 其余 ${omitted} 项已省略`
            : `- … 其余 ${omitted} 项可加 \`--all\` 参数查看完整内容`
        );
      }
    }
  }

  if (!showAll) {
    lines.push('');
    lines.push(
      anyTruncated
        ? '提示：加 `--all` 查看当前版本完整条目，加 `--raw` 查看英文原文。'
        : '提示：加 `--raw` 查看英文原文。'
    );
  }

  return lines.join('\n');
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const fetchLimit = cli.limit || 5;
  const detailCount = 1;

  const rawDoc = await fetchChangelogHtml(CHANGELOG_URL);
  const text = isHtmlDocument(rawDoc) ? stripHtml(rawDoc) : rawDoc;
  const rawReleases = parseLatestReleases(text, fetchLimit);
  if (!rawReleases.length) {
    throw new Error('Could not parse Antigravity App releases from changelog');
  }

  const dataDir = resolveDataDir();
  const userCfg = readJsonSafe(path.join(dataDir, 'config.json'));
  const lang = String(userCfg.language || 'zh-CN');
  const shouldTranslate = !cli.rawOnly && lang !== 'en';
  const targetLang = lang === 'zh-TW' || lang === 'yue' ? 'zh-TW' : lang === 'ja' ? 'ja' : 'zh-CN';

  const statePath = path.join(dataDir, 'agy-changelog-state.json');
  const state = readJsonSafe(statePath);
  const releases = shouldTranslate
    ? await translateReleasesWithCache(rawReleases, targetLang, state, { detailCount })
    : rawReleases.map((r) => ({ ...r, headlineZh: r.headline, bulletsZh: r.bullets, translationFailed: false }));

  const latest = releases[0];
  const prevVersion = state.lastAgyVersion || '';
  const isNew = Boolean(prevVersion && prevVersion !== latest.version);
  const translationFallback = shouldTranslate && releases.some((r) => r.translationFailed);

  const report = formatChangelogReport({
    releases,
    prevVersion,
    isNew,
    showAll: cli.showAll,
    rawOnly: cli.rawOnly,
    translationFallback,
  });

  if (cli.asJson) {
    const structured = releases.map((rel) => structureRelease(rel, { useTranslated: !cli.rawOnly }));
    console.log(
      JSON.stringify(
        {
          ok: true,
          latestVersion: latest.version,
          previousVersion: prevVersion || null,
          isNew,
          translationFallback,
          date: latest.date || null,
          headline: latest.headlineZh || latest.headline || '',
          headlineEn: latest.headline || '',
          counts: structured[0]?.counts || {},
          releases,
          structured,
        },
        null,
        2
      )
    );
  } else {
    console.log(report);
  }

  state.lastAgyVersion = latest.version;
  state.lastAgyCheckAt = new Date().toISOString();
  writeJsonSafe(statePath, state);

  if (cli.push && isNew) {
    try {
      const notifyCore = require(path.join(REPO_ROOT, 'src', 'notify-core.js'));
      const cfg = notifyCore.readNotifyConfig(dataDir);
      if (cfg.enabled && notifyCore.isChannelConfigured(cfg)) {
        const pushRes = await notifyCore.deliverNotification(cfg, {
          title: `Antigravity 新版本 ${latest.version}`,
          body: report,
          level: 'info',
          workspace: 'Antigravity',
          durationSec: 0,
          terminationReason: 'CHANGELOG_CHECK',
          timestamp: new Date().toISOString(),
        });
        if (!cli.asJson) {
          console.log(`\n[Push] ${pushRes.ok ? '已推送' : '推送失败: ' + (pushRes.error || pushRes.status)}`);
        }
      }
    } catch (err) {
      console.error('[Push] error:', err?.message || err);
    }
  }
}

export {
  CHANGELOG_URL,
  TRANSLATED_CACHE_VERSION,
  CHANGELOG_FETCH_TIMEOUT_MS,
  TRANSLATE_REQUEST_TIMEOUT_MS,
  TRANSLATE_TOTAL_BUDGET_MS,
  TRANSLATE_MIN_USEFUL_BUDGET_MS,
  PROVIDER_NET_ERROR_TRIP_THRESHOLD,
  parseCliArgs,
  isHtmlDocument,
  stripHtml,
  cleanBulletLine,
  parseLatestReleases,
  structureRelease,
  formatCountsBadge,
  formatChangelogReport,
  preprocessTranslationText,
  postprocessTranslationText,
  buildReleaseContentHash,
  buildTranslationCacheKey,
  formatErrorDetail,
  isTransientNetworkError,
  fetchChangelogHtml,
  translateLine,
  translateLineDetailed,
  translateLinesBatched,
  translateViaGoogle,
  translateViaMyMemory,
  translateReleasesWithCache,
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error('Antigravity 更新日志抓取失败:', formatErrorDetail(err));
    process.exit(1);
  });
}
