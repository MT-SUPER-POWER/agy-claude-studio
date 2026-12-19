// Zero-dependency mobile push notification core for Claude Studio (agy-claude-studio).
// Node-only (Stop hook + local studio sidecar). Never bundled or injected into renderer pages.
const { randomUUID } = require('node:crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cdp = require('./cdp.js');

const CHANNEL_LIST = [
  'serverchan',
  'bark',
  'ntfy',
  'feishu',
  'dingtalk',
  'wecom',
  'telegram',
  'webhook',
];

const DEFAULT_NOTIFY_CONFIG = {
  enabled: false,
  channel: 'serverchan',
  minDurationSec: 180,
  cooldownSec: 20,
  onlyFullyIdle: true,
  notifyOnError: true,
  skipUserCanceled: true,
  suppressChildNotifications: true,
  includeSummary: true,
  channels: {
    serverchan: { sendKey: '', apiUrl: '', fullMarkdown: true },
    bark: { serverUrl: 'https://api.day.app', deviceKey: '', group: 'Claude Studio', sound: '' },
    ntfy: { serverUrl: 'https://ntfy.sh', topic: '', token: '' },
    feishu: { webhookUrl: '' },
    dingtalk: { webhookUrl: '' },
    wecom: { webhookUrl: '' },
    telegram: { botToken: '', chatId: '', apiBase: 'https://api.telegram.org' },
    webhook: { webhookUrl: '', authHeader: '' },
  },
};

function isUnresolvedVar(raw) {
  const s = String(raw || '').trim();
  return !s || s.includes('${');
}

function assertOptionalDirString(value, name) {
  if (value !== undefined && value !== null && value !== '' && typeof value !== 'string') {
    throw new TypeError(`Expected ${name} to be a string, got ${typeof value}`);
  }
}

function resolveNotifyDataDir(env = process.env, fallbackDir = null) {
  const testOverride = String(env?.AGY_CLAUDE_STUDIO_NOTIFY_DATA_DIR || '').trim();
  if (!isUnresolvedVar(testOverride)) {
    return path.resolve(testOverride);
  }
  const hookPluginData = String(env?.PLUGIN_DATA || '').trim();
  if (!isUnresolvedVar(hookPluginData)) {
    return cdp.normalizeCliPluginDataDir(hookPluginData);
  }
  const cdpResolved = cdp.resolvePluginDataDir(env);
  if (cdpResolved) {
    return cdpResolved;
  }
  assertOptionalDirString(fallbackDir, 'fallbackDir');
  if (fallbackDir) {
    return path.resolve(fallbackDir);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
}

function getNotifyConfigPath(dataDir) {
  assertOptionalDirString(dataDir, 'dataDir');
  const dir = dataDir ? path.resolve(dataDir) : resolveNotifyDataDir();
  return path.join(dir, 'notify.json');
}

function getNotifyStatePath(dataDir) {
  assertOptionalDirString(dataDir, 'dataDir');
  const dir = dataDir ? path.resolve(dataDir) : resolveNotifyDataDir();
  return path.join(dir, 'notify-state.json');
}

function isValidHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function clampInt(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeString(raw, maxLen = 1024) {
  if (raw === undefined || raw === null) return '';
  return String(raw).trim().slice(0, maxLen);
}

function sanitizeUrlField(raw, defaultUrl = '') {
  const s = sanitizeString(raw, 2048);
  if (!s) return defaultUrl;
  return isValidHttpUrl(s) ? s : defaultUrl;
}

function cloneDefaultConfig() {
  return JSON.parse(JSON.stringify(DEFAULT_NOTIFY_CONFIG));
}

function sanitizeNotifyConfig(raw, base = DEFAULT_NOTIFY_CONFIG) {
  const safeBase = base && typeof base === 'object' ? base : DEFAULT_NOTIFY_CONFIG;
  const out = cloneDefaultConfig();

  // Seed from base first
  if (safeBase !== DEFAULT_NOTIFY_CONFIG) {
    const seeded = sanitizeNotifyConfig(safeBase, DEFAULT_NOTIFY_CONFIG);
    Object.assign(out, seeded);
    out.channels = JSON.parse(JSON.stringify(seeded.channels));
  }

  if (!raw || typeof raw !== 'object') return out;

  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (typeof raw.channel === 'string' && CHANNEL_LIST.includes(raw.channel.trim())) {
    out.channel = raw.channel.trim();
  }
  if (raw.minDurationSec !== undefined) {
    out.minDurationSec = clampInt(raw.minDurationSec, out.minDurationSec, 0, 3600);
  }
  if (raw.cooldownSec !== undefined) {
    out.cooldownSec = clampInt(raw.cooldownSec, out.cooldownSec, 0, 3600);
  }
  if (typeof raw.onlyFullyIdle === 'boolean') out.onlyFullyIdle = raw.onlyFullyIdle;
  if (typeof raw.notifyOnError === 'boolean') out.notifyOnError = raw.notifyOnError;
  if (typeof raw.skipUserCanceled === 'boolean') out.skipUserCanceled = raw.skipUserCanceled;
  if (typeof raw.suppressChildNotifications === 'boolean') out.suppressChildNotifications = raw.suppressChildNotifications;
  if (typeof raw.includeSummary === 'boolean') out.includeSummary = raw.includeSummary;

  const rawChannels = raw.channels && typeof raw.channels === 'object' ? raw.channels : {};
  const has = (obj, k) => obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, k);

  if (has(rawChannels, 'serverchan')) {
    const src = rawChannels.serverchan;
    if (has(src, 'sendKey')) out.channels.serverchan.sendKey = sanitizeString(src.sendKey, 512);
    if (has(src, 'apiUrl')) out.channels.serverchan.apiUrl = sanitizeUrlField(src.apiUrl, '');
    if (typeof src?.fullMarkdown === 'boolean') out.channels.serverchan.fullMarkdown = src.fullMarkdown;
  }
  if (has(rawChannels, 'bark')) {
    const src = rawChannels.bark;
    if (has(src, 'serverUrl')) out.channels.bark.serverUrl = sanitizeUrlField(src.serverUrl, DEFAULT_NOTIFY_CONFIG.channels.bark.serverUrl);
    if (has(src, 'deviceKey')) out.channels.bark.deviceKey = sanitizeString(src.deviceKey, 512);
    if (has(src, 'group')) out.channels.bark.group = sanitizeString(src.group, 128);
    if (has(src, 'sound')) out.channels.bark.sound = sanitizeString(src.sound, 128);
  }
  if (has(rawChannels, 'ntfy')) {
    const src = rawChannels.ntfy;
    if (has(src, 'serverUrl')) out.channels.ntfy.serverUrl = sanitizeUrlField(src.serverUrl, DEFAULT_NOTIFY_CONFIG.channels.ntfy.serverUrl);
    if (has(src, 'topic')) out.channels.ntfy.topic = sanitizeString(src.topic, 256);
    if (has(src, 'token')) out.channels.ntfy.token = sanitizeString(src.token, 512);
  }
  if (has(rawChannels, 'feishu')) {
    const src = rawChannels.feishu;
    if (has(src, 'webhookUrl')) out.channels.feishu.webhookUrl = sanitizeUrlField(src.webhookUrl, '');
  }
  if (has(rawChannels, 'dingtalk')) {
    const src = rawChannels.dingtalk;
    if (has(src, 'webhookUrl')) out.channels.dingtalk.webhookUrl = sanitizeUrlField(src.webhookUrl, '');
  }
  if (has(rawChannels, 'wecom')) {
    const src = rawChannels.wecom;
    if (has(src, 'webhookUrl')) out.channels.wecom.webhookUrl = sanitizeUrlField(src.webhookUrl, '');
  }
  if (has(rawChannels, 'telegram')) {
    const src = rawChannels.telegram;
    if (has(src, 'botToken')) out.channels.telegram.botToken = sanitizeString(src.botToken, 512);
    if (has(src, 'chatId')) out.channels.telegram.chatId = sanitizeString(src.chatId, 256);
    if (has(src, 'apiBase')) out.channels.telegram.apiBase = sanitizeUrlField(src.apiBase, DEFAULT_NOTIFY_CONFIG.channels.telegram.apiBase);
  }
  if (has(rawChannels, 'webhook')) {
    const src = rawChannels.webhook;
    if (has(src, 'webhookUrl')) out.channels.webhook.webhookUrl = sanitizeUrlField(src.webhookUrl, '');
    if (has(src, 'authHeader')) out.channels.webhook.authHeader = sanitizeString(src.authHeader, 1024);
  }

  return out;
}

function isChannelConfigured(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  const ch = cfg.channel;
  const creds = cfg.channels?.[ch];
  if (!creds || typeof creds !== 'object') return false;
  switch (ch) {
    case 'serverchan':
      return Boolean(String(creds.sendKey || '').trim() || isValidHttpUrl(creds.apiUrl));
    case 'bark':
      return Boolean(isValidHttpUrl(creds.serverUrl) && String(creds.deviceKey || '').trim());
    case 'ntfy':
      return Boolean(isValidHttpUrl(creds.serverUrl) && String(creds.topic || '').trim());
    case 'feishu':
    case 'dingtalk':
    case 'wecom':
    case 'webhook':
      return Boolean(isValidHttpUrl(creds.webhookUrl));
    case 'telegram':
      return Boolean(
        String(creds.botToken || '').trim() &&
          String(creds.chatId || '').trim() &&
          isValidHttpUrl(creds.apiBase)
      );
    default:
      return false;
  }
}

function privateNotifyDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid notification data directory');
  if (process.platform !== 'win32' && (fs.statSync(dir).mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
}

function readNotifyConfig(dataDir, { strict = false } = {}) {
  const filePath = getNotifyConfigPath(dataDir);
  let fd;
  try {
    if (!fs.lstatSync(filePath).isFile()) throw new Error('Invalid notification settings file');
    privateNotifyDir(filePath);
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid notification settings file');
    if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o600) fs.fchmodSync(fd, 0o600);
    const raw = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return sanitizeNotifyConfig(raw, DEFAULT_NOTIFY_CONFIG);
  } catch (error) {
    // An absent file is normal. Fail closed on an unreadable existing file when merging a write.
    if (strict && (error.code !== 'ENOENT' || fd !== undefined)) throw new Error('Could not read notification settings');
    return cloneDefaultConfig();
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writeNotifyConfig(dataDir, raw, mergeExisting = true) {
  const filePath = getNotifyConfigPath(dataDir);
  const base = mergeExisting ? readNotifyConfig(dataDir, { strict: true }) : DEFAULT_NOTIFY_CONFIG;
  const sanitized = sanitizeNotifyConfig(raw, base);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  privateNotifyDir(filePath);
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(sanitized, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(tempPath, filePath);
  } finally {
    try { fs.unlinkSync(tempPath); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return { config: sanitized, configured: isChannelConfigured(sanitized), path: filePath };
}

function getNotifyStatusSummary(dataDir) {
  const cfg = readNotifyConfig(dataDir);
  return {
    enabled: Boolean(cfg.enabled),
    channel: cfg.channel,
    minDurationSec: cfg.minDurationSec,
    configured: isChannelConfigured(cfg),
  };
}

const NOTIFY_STATE_LOCK_STALE_MS = 5000;
const NOTIFY_STATE_LOCK_FORCE_STALE_MS = 15000;
const NOTIFY_STATE_LOCK_RETRIES = 40;
const NOTIFY_STATE_LOCK_WAIT_MS = 15;
const NOTIFY_STATE_LOCK_SAB =
  typeof SharedArrayBuffer === 'function' && typeof Atomics?.wait === 'function'
    ? new Int32Array(new SharedArrayBuffer(4))
    : null;

function sleepSyncMs(ms) {
  if (NOTIFY_STATE_LOCK_SAB) {
    try {
      Atomics.wait(NOTIFY_STATE_LOCK_SAB, 0, 0, ms);
      return;
    } catch {}
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

function isPidAliveForLock(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readLockTokenInfo(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    const sep = raw.indexOf(':');
    if (sep <= 0) return { raw, pid: Number(raw) || 0, token: raw };
    return { raw, pid: Number(raw.slice(0, sep)) || 0, token: raw };
  } catch {
    return null;
  }
}

function tryReclaimStaleLock(lockPath) {
  try {
    const st = fs.statSync(lockPath);
    const ageMs = Date.now() - st.mtimeMs;
    if (ageMs <= NOTIFY_STATE_LOCK_STALE_MS) return false;
    const info = readLockTokenInfo(lockPath);
    if (info && info.pid > 0 && isPidAliveForLock(info.pid) && ageMs <= NOTIFY_STATE_LOCK_FORCE_STALE_MS) {
      return false;
    }
    // Atomically move aside before unlinking so two reclaimers cannot unlink a newer holder's lock.
    const graveyard = `${lockPath}.stale.${randomUUID()}`;
    fs.renameSync(lockPath, graveyard);
    try { fs.unlinkSync(graveyard); } catch {}
    return true;
  } catch {
    return false;
  }
}

function withNotifyStateLock(dataDir, fn) {
  const dir = dataDir ? path.resolve(dataDir) : resolveNotifyDataDir();
  const lockPath = path.join(dir, '.notify-state.lock');
  const ownToken = `${process.pid}:${randomUUID()}`;
  let acquired = false;

  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < NOTIFY_STATE_LOCK_RETRIES; attempt++) {
      let created = false;
      try {
        const fd = fs.openSync(lockPath, 'wx', 0o600);
        created = true;
        try {
          fs.writeFileSync(fd, `${ownToken}\n`, 'utf8');
        } finally {
          fs.closeSync(fd);
        }
        acquired = true;
        break;
      } catch (err) {
        if (created) {
          // Clean up half-written lock file on write failure so we never leave an orphan lock.
          try { fs.unlinkSync(lockPath); } catch {}
          break;
        }
        if (err?.code !== 'EEXIST') break;
        if (tryReclaimStaleLock(lockPath)) {
          continue;
        }
        sleepSyncMs(NOTIFY_STATE_LOCK_WAIT_MS);
      }
    }
  } catch {}

  if (!acquired) {
    return { ok: false, reason: 'lock_unavailable' };
  }

  try {
    return fn();
  } finally {
    // Only remove the lock file if we still own it.
    try {
      const current = readLockTokenInfo(lockPath);
      if (current && current.token === ownToken) {
        fs.unlinkSync(lockPath);
      }
    } catch {}
  }
}

function normalizeStepIndex(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function normalizeIdleBoundary(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { idleAt: raw, lastStepIndex: null };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const idleAt = Number(raw.idleAt ?? raw.at ?? raw.timestamp);
    if (Number.isFinite(idleAt) && idleAt > 0) {
      return {
        idleAt,
        lastStepIndex: normalizeStepIndex(raw.lastStepIndex ?? raw.stepIndex ?? raw.step_index),
      };
    }
  }
  return null;
}

function getConvTimestampFromMap(map, conversationId) {
  if (!map || typeof map !== 'object') return 0;
  const convId = String(conversationId || '').trim();
  if (!convId) return 0;
  if (Object.prototype.hasOwnProperty.call(map, convId)) {
    const direct = Number(map[convId] || 0);
    if (Number.isFinite(direct) && direct > 0) return direct;
  }
  for (const [k, v] of Object.entries(map)) {
    if (sameId(k, convId)) {
      const ts = Number(v || 0);
      if (Number.isFinite(ts) && ts > 0) return ts;
    }
  }
  return 0;
}

function getConvIdleBoundary(state, conversationId) {
  const map = state?.lastIdleByConv;
  if (!map || typeof map !== 'object') return null;
  const convId = String(conversationId || '').trim();
  if (!convId) return null;
  if (Object.prototype.hasOwnProperty.call(map, convId)) {
    return normalizeIdleBoundary(map[convId]);
  }
  for (const [k, v] of Object.entries(map)) {
    if (sameId(k, convId)) return normalizeIdleBoundary(v);
  }
  return null;
}

function readNotifyState(dataDir) {
  const filePath = getNotifyStatePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return { lastSentByConv: {}, lastIdleByConv: {} };
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const sentMap = {};
    if (raw && raw.lastSentByConv && typeof raw.lastSentByConv === 'object') {
      for (const [k, v] of Object.entries(raw.lastSentByConv)) {
        const ts = Number(v);
        if (k && Number.isFinite(ts) && ts > 0) sentMap[k] = ts;
      }
    }
    const idleMap = {};
    if (raw && raw.lastIdleByConv && typeof raw.lastIdleByConv === 'object') {
      for (const [k, v] of Object.entries(raw.lastIdleByConv)) {
        const norm = normalizeIdleBoundary(v);
        if (k && norm) idleMap[k] = norm;
      }
    }
    const out = { lastSentByConv: sentMap, lastIdleByConv: idleMap };
    const lastSentAt = Number(raw?.lastSentAt);
    if (Number.isFinite(lastSentAt) && lastSentAt > 0) out.lastSentAt = lastSentAt;
    return out;
  } catch {
    return { lastSentByConv: {}, lastIdleByConv: {} };
  }
}

function mergeConvEntryKey(map, convId) {
  if (Object.prototype.hasOwnProperty.call(map, convId)) return convId;
  for (const k of Object.keys(map)) {
    if (sameId(k, convId)) return k;
  }
  return convId;
}

function buildMergedNotifyState(state, convId, { validSentAt = null, validIdleAt = null, validStepIdx = null } = {}) {
  const sentMap = { ...(state?.lastSentByConv || {}) };
  const idleMap = { ...(state?.lastIdleByConv || {}) };

  if (convId && validSentAt !== null) {
    const key = mergeConvEntryKey(sentMap, convId);
    const prev = Number(sentMap[key] || 0);
    sentMap[key] = prev > 0 ? Math.max(prev, validSentAt) : validSentAt;
  }

  if (convId && validIdleAt !== null) {
    const key = mergeConvEntryKey(idleMap, convId);
    const prev = normalizeIdleBoundary(idleMap[key]);
    if (!prev || validIdleAt > prev.idleAt) {
      idleMap[key] = { idleAt: validIdleAt, lastStepIndex: validStepIdx };
    } else if (validIdleAt === prev.idleAt) {
      const mergedStep =
        validStepIdx !== null && prev.lastStepIndex !== null
          ? Math.max(prev.lastStepIndex, validStepIdx)
          : validStepIdx !== null
            ? validStepIdx
            : prev.lastStepIndex;
      idleMap[key] = { idleAt: prev.idleAt, lastStepIndex: mergedStep };
    }
  }

  const sentEntries = Object.entries(sentMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50);
  const idleEntries = Object.entries(idleMap)
    .sort((a, b) => b[1].idleAt - a[1].idleAt)
    .slice(0, 200);

  const prevLastSentAt = Number(state?.lastSentAt || 0);
  const nextLastSentAt =
    validSentAt !== null ? Math.max(prevLastSentAt, validSentAt) : prevLastSentAt > 0 ? prevLastSentAt : undefined;

  return {
    ...(nextLastSentAt !== undefined ? { lastSentAt: nextLastSentAt } : {}),
    lastSentByConv: Object.fromEntries(sentEntries),
    lastIdleByConv: Object.fromEntries(idleEntries),
  };
}

function updateNotifyState(dataDir, conversationId, { sentAt = null, idleAt = null, lastStepIndex = null } = {}) {
  const filePath = getNotifyStatePath(dataDir);
  const convId = String(conversationId || '').trim();
  const validSentAt = typeof sentAt === 'number' && Number.isFinite(sentAt) && sentAt > 0 ? sentAt : null;
  const validIdleAt = typeof idleAt === 'number' && Number.isFinite(idleAt) && idleAt > 0 ? idleAt : null;
  const validStepIdx = normalizeStepIndex(lastStepIndex);

  return withNotifyStateLock(dataDir, () => {
    const state = readNotifyState(dataDir);
    const next = buildMergedNotifyState(state, convId, { validSentAt, validIdleAt, validStepIdx });
    try {
      cdp.atomicWriteFileSync(filePath, JSON.stringify(next, null, 2) + '\n');
    } catch {
      return { ok: false, reason: 'write_failed' };
    }
    return { ok: true, ...next };
  });
}

function tryClaimNotification(dataDir, { conversationId = '', nowMs = Date.now(), cooldownSec = 0, isError = false } = {}) {
  const filePath = getNotifyStatePath(dataDir);
  const convId = String(conversationId || '').trim();
  const validNow = typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  const cdSec = typeof cooldownSec === 'number' && Number.isFinite(cooldownSec) && cooldownSec > 0 ? cooldownSec : 0;

  const lockResult = withNotifyStateLock(dataDir, () => {
    const state = readNotifyState(dataDir);
    if (!isError && cdSec > 0 && convId) {
      const lastSentAt = getConvTimestampFromMap(state.lastSentByConv, convId);
      if (lastSentAt > 0 && validNow - lastSentAt < cdSec * 1000) {
        return { ok: true, claimed: false, reason: 'cooldown', state };
      }
    }
    const next = buildMergedNotifyState(state, convId, { validSentAt: validNow });
    try {
      cdp.atomicWriteFileSync(filePath, JSON.stringify(next, null, 2) + '\n');
    } catch {
      return { ok: false, claimed: Boolean(isError), reason: 'write_failed' };
    }
    return { ok: true, claimed: true, reason: '', state: next };
  });

  if (!lockResult?.ok && lockResult?.reason === 'lock_unavailable') {
    return { ok: false, claimed: Boolean(isError), reason: 'lock_unavailable' };
  }
  return lockResult;
}

function recordNotifySent(dataDir, conversationId, nowMs = Date.now()) {
  return updateNotifyState(dataDir, conversationId, { sentAt: nowMs });
}

function recordNotifyIdle(dataDir, conversationId, nowMs = Date.now(), lastStepIndex = null) {
  return updateNotifyState(dataDir, conversationId, { idleAt: nowMs, lastStepIndex });
}

const SERVERCHAN_MAX_DESP_BYTES = 28 * 1024;

function clipText(str, maxLen) {
  const s = String(str || '').trim();
  if (s.length <= maxLen) return s;
  if (maxLen <= 1) return s.slice(0, maxLen);
  return `${s.slice(0, maxLen - 1).trimEnd()}…`;
}

function clipUtf8Bytes(str, maxBytes, suffix = '\n\n> *(内容过长，已按 Server酱 32KB 上限自动截断，完整内容请回到电脑查看)*') {
  const s = String(str || '');
  if (!s || Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const budget = Math.max(0, maxBytes - suffixBytes);
  if (budget <= 0) return '';
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(s.slice(0, mid), 'utf8') <= budget) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let end = lo;
  if (end > 0) {
    const code = s.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return `${s.slice(0, end).trimEnd()}${suffix}`;
}

function summarizeReplyText(raw, maxLen = 180) {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw.replace(/```[\s\S]*?```/g, '\n[代码]\n');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');

  const lines = text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s{0,3}(?:#{1,6}\s*|>\s*|[-*+]\s+|\d+\.\s+)/, '')
        .replace(/[*_~]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean);

  // Deduplicate adjacent [代码] / [图片] markers
  const deduped = [];
  for (const line of lines) {
    if ((line === '[代码]' || line === '[图片]') && deduped[deduped.length - 1] === line) {
      continue;
    }
    deduped.push(line);
  }

  const joined = deduped.join('\n').trim();
  if (!joined) return '';
  if (joined.length <= maxLen) return joined;

  if (deduped.length >= 2) {
    const half = Math.max(24, Math.floor((maxLen - 3) / 2));
    const head = clipText(deduped[0], half);
    const tail = clipText(deduped[deduped.length - 1], maxLen - 3 - head.length);
    return `${head}\n…\n${tail}`;
  }

  const single = deduped[0];
  const half = Math.max(20, Math.floor((maxLen - 3) / 2));
  const head = clipText(single, half);
  const tailRaw = single.slice(Math.max(0, single.length - (maxLen - 3 - head.length))).trimStart();
  return `${head} … ${tailRaw}`;
}

// Only read fields describing the owner of the current conversation. A main
// conversation *invoking* a browser, /swarm or invoke_subagent is not a child.
const CHILD_SESSION_KINDS = new Set(['subagent', 'swarm', 'browser', 'side_question']);
const SPECIFIC_CHILD_KINDS = new Set(['swarm', 'browser', 'side_question']);
const UUID_RE_SRC = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SUBAGENT_DISPATCH_ENVELOPE_RE = new RegExp(
  '(?:^|\\r?\\n)<SYSTEM_MESSAGE>\\r?\\n\\[Message\\]\\s+timestamp=\\d{4}-\\d{2}-\\d{2}T\\S+\\s+sender=(' +
    UUID_RE_SRC +
    ')(?:\\s+priority=[A-Z0-9_]+)?\\s+content=',
  'i'
);

function sameId(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return Boolean(x && y && x === y);
}

function conversationIdOf(record) {
  const id = record?.conversationId ?? record?.conversation_id;
  return typeof id === 'string' ? id.trim() : '';
}

function isPlainNonEmptyObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0);
}

function ownerIdOf(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return '';
  const explicit = conversationIdOf(record);
  if (explicit) return explicit;
  const cascade = record.cascadeId ?? record.cascade_id;
  if (typeof cascade === 'string' && cascade.trim()) return cascade.trim();
  // Host RPC GetConversation records identify the conversation via `id` (never a transcript step).
  const isStep = Boolean(record.type) || record.step_index !== undefined || record.stepIndex !== undefined;
  if (!isStep && typeof record.id === 'string' && record.id.trim()) {
    return record.id.trim();
  }
  return '';
}

function sessionKindFromMetadata(record, conversationId) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const explicitOwnId = typeof conversationId === 'string' ? conversationId.trim() : '';
  const recordOwnerId = ownerIdOf(record) || ownerIdOf(record.conversation);
  const ownId = explicitOwnId || recordOwnerId;
  const matchesOwner = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (!ownId) return true;
    const id = ownerIdOf(value);
    return !id || sameId(id, ownId);
  };
  if (!matchesOwner(record)) return null;

  const conv = matchesOwner(record.conversation) ? record.conversation : null;
  const envelope = matchesOwner(record.metadata) ? record.metadata : null;
  const convEnvelope = conv && matchesOwner(conv.metadata) ? conv.metadata : null;
  const scopes = [
    record,
    conv,
    envelope,
    convEnvelope,
    record.trajectoryMetadata ?? record.trajectory_metadata,
    conv?.trajectoryMetadata ?? conv?.trajectory_metadata,
    record.conversationMetadata ?? record.conversation_metadata,
    conv?.conversationMetadata ?? conv?.conversation_metadata,
    envelope?.trajectoryMetadata ?? envelope?.trajectory_metadata,
    convEnvelope?.trajectoryMetadata ?? convEnvelope?.trajectory_metadata,
  ];
  const normalized = (fields) =>
    fields.filter((v) => typeof v === 'string').map((v) => v.trim().toLowerCase()).filter(Boolean);
  let kind = null;
  let sawZeroDepth = false;
  let sawSelfRoot = false;
  for (const scope of scopes) {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope) || !matchesOwner(scope)) continue;
    const spec = scope.subagentSpec ?? scope.subagent_spec;
    const specObj = spec && typeof spec === 'object' && !Array.isArray(spec) ? spec : null;
    const specType = specObj ? (specObj.typeName ?? specObj.type_name) : (typeof spec === 'string' ? spec : '');
    const specRole = specObj ? (specObj.role ?? specObj.agentRole ?? specObj.agent_role) : '';
    const ownerRoles = normalized([
      scope.agentRole ?? scope.agent_role,
      scope.agentType ?? scope.agent_type,
      scope.sessionKind ?? scope.session_kind,
    ]);
    const depth = scope.nestingDepth ?? scope.nesting_depth;
    // When host fields disagree, never silence an explicitly top-level owner role.
    if (ownerRoles.some((r) => r === 'main' || r === 'root')) return 'main';

    const root = scope.rootConversationId ?? scope.root_conversation_id;
    const scopeOwnId = ownId || ownerIdOf(scope);
    if (typeof root === 'string' && root.trim() && Boolean(scopeOwnId) && sameId(root, scopeOwnId)) {
      sawSelfRoot = true;
    }

    const tabId = typeof scope.tabId === 'string' ? scope.tabId.trim().toLowerCase() : '';
    const mode = typeof scope.mode === 'string' ? scope.mode.trim().toLowerCase() : '';
    if (
      scope.isSideQuestion === true ||
      scope.is_side_question === true ||
      ownerRoles.some((r) => r === 'side_question' || r === 'side-question' || r === 'sidequestion' || r === 'btw') ||
      tabId.startsWith('side_question__') ||
      mode === 'btw'
    ) {
      kind = 'side_question';
      continue;
    }

    if (depth === 0 || depth === '0') {
      sawZeroDepth = true;
      continue;
    }

    const roles = ownerRoles.concat(normalized([specType, specRole]));
    // A bare "swarm" can be the coordinating main session; require a worker.
    if (
      roles.some((r) => /^swarm[ _-]worker(?: *\([^()]*\))?$/.test(r)) ||
      normalized([specType]).includes('worker')
    ) {
      if (kind !== 'side_question') kind = 'swarm';
    } else if (roles.some((r) => /^(?:browser|browser[ _-]subagent)$/.test(r))) {
      if (kind !== 'side_question') kind = 'browser';
    } else if (!kind) {
      const parent = scope.parentConversationId ?? scope.parent_conversation_id;
      const hasDistinctParent =
        typeof parent === 'string' && parent.trim() && (!scopeOwnId || !sameId(parent, scopeOwnId));
      // Forked main sessions carry rootConversationId === ownId with no parentConversationId.
      const hasDistinctRoot =
        typeof root === 'string' && root.trim() && Boolean(scopeOwnId) && !sameId(root, scopeOwnId);
      const hasPositiveDepth =
        (Number.isSafeInteger(depth) || (typeof depth === 'string' && /^\d+$/.test(depth))) && Number(depth) > 0;
      const hasTruthySpec = Boolean(specObj || (typeof spec === 'string' && spec.trim()));
      if (
        hasDistinctParent ||
        hasDistinctRoot ||
        hasPositiveDepth ||
        scope.isSubagent === true ||
        scope.is_subagent === true ||
        roles.some((r) => r === 'subagent' || r === 'invoke_subagent') ||
        hasTruthySpec
      ) {
        kind = 'subagent';
      }
    }
  }
  if (kind === 'side_question') return 'side_question';
  if (sawZeroDepth) return 'main';
  if (kind) return kind;
  if (sawSelfRoot) return 'main';
  return null;
}

function isValidHostConversationRecord(record, conversationId = '') {
  if (!isPlainNonEmptyObject(record)) return false;
  const ownId = typeof conversationId === 'string' ? conversationId.trim() : '';
  const rawId = record.id ?? record.conversationId ?? record.conversation_id ?? record.cascadeId ?? record.cascade_id;
  if (rawId !== undefined && rawId !== null && rawId !== '') {
    if (typeof rawId !== 'string') return false;
    if (ownId && !sameId(rawId, ownId)) return false;
  }
  const hasMatchingId = typeof rawId === 'string' && Boolean(rawId.trim()) && (!ownId || sameId(rawId, ownId));
  if (hasMatchingId) return true;
  if (sessionKindFromMetadata(record, ownId) !== null) return true;
  return (
    isPlainNonEmptyObject(record.metadata) ||
    isPlainNonEmptyObject(record.trajectoryMetadata) ||
    isPlainNonEmptyObject(record.conversationMetadata) ||
    isPlainNonEmptyObject(record.annotations) ||
    isPlainNonEmptyObject(record.state)
  );
}

function isValidHostTrajectorySummary(record) {
  return isPlainNonEmptyObject(record);
}

function hasAuthoritativeHostVerdict(hostMetadata, ownId) {
  if (!hostMetadata || typeof hostMetadata !== 'object' || Array.isArray(hostMetadata)) return false;
  if (hostMetadata.available !== true || hostMetadata.complete === false) return false;
  return (
    isValidHostConversationRecord(hostMetadata.conversation, ownId) &&
    isValidHostTrajectorySummary(hostMetadata.trajectorySummary)
  );
}

function sessionKindFromHostMetadata(hostMetadata, conversationId) {
  if (!hostMetadata || typeof hostMetadata !== 'object' || Array.isArray(hostMetadata)) return null;
  if (hostMetadata.isIndexedSideQuestion === true) return 'side_question';

  const isBundle =
    Object.prototype.hasOwnProperty.call(hostMetadata, 'conversation') ||
    Object.prototype.hasOwnProperty.call(hostMetadata, 'trajectorySummary') ||
    Object.prototype.hasOwnProperty.call(hostMetadata, 'isIndexedSideQuestion') ||
    Object.prototype.hasOwnProperty.call(hostMetadata, 'available');

  if (!isBundle) {
    return sessionKindFromMetadata(hostMetadata, conversationId);
  }

  const records = [hostMetadata.conversation, hostMetadata.trajectorySummary].filter(
    (r) => r && typeof r === 'object' && !Array.isArray(r)
  );
  let kind = null;
  for (const rec of records) {
    const recKind = sessionKindFromMetadata(rec, conversationId);
    if (SPECIFIC_CHILD_KINDS.has(recKind)) return recKind;
    if (recKind === 'subagent') {
      kind = 'subagent';
    } else if (recKind === 'main' && !kind) {
      kind = 'main';
    }
  }
  return kind;
}

function detectSubagentDispatchEnvelope(entry, conversationId = '') {
  if (!entry || typeof entry !== 'object') return null;
  const stepIndex = entry.step_index ?? entry.stepIndex;
  if (stepIndex !== 0) return null;
  if (entryType(entry) !== 'SYSTEM_MESSAGE') return null;
  if (
    entry.source !== undefined &&
    entry.source !== null &&
    !/^(?:CORTEX_STEP_SOURCE_)?SYSTEM$/i.test(String(entry.source).trim())
  ) {
    return null;
  }
  const content = typeof entry.content === 'string' ? entry.content : '';
  if (!content) return null;
  if (
    !content.startsWith('The following is a <SYSTEM_MESSAGE> not actually sent by the user.') &&
    !content.startsWith('<SYSTEM_MESSAGE>\n[Message] ') &&
    !content.startsWith('<SYSTEM_MESSAGE>\r\n[Message] ')
  ) {
    return null;
  }
  const match = SUBAGENT_DISPATCH_ENVELOPE_RE.exec(content);
  if (!match) return null;
  const senderId = match[1];
  const ownId = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (ownId && sameId(senderId, ownId)) return null;
  return 'subagent';
}

function resolveTranscriptKind(transcriptKind, allowEnvelopeFallback) {
  if (typeof transcriptKind === 'string') return transcriptKind;
  if (!transcriptKind || typeof transcriptKind !== 'object') return null;
  if (CHILD_SESSION_KINDS.has(transcriptKind.sessionKind)) return transcriptKind.sessionKind;
  if (allowEnvelopeFallback && CHILD_SESSION_KINDS.has(transcriptKind.dispatchEnvelopeKind)) {
    return transcriptKind.dispatchEnvelopeKind;
  }
  return transcriptKind.sessionKind || null;
}

function classifyNotificationSession(payload, transcriptKind, hostMetadata = null) {
  const ownId = ownerIdOf(payload);
  const hookKind = sessionKindFromMetadata(payload, ownId);
  // Explicit root metadata beats a copied/mismatched transcript; a specific
  // host or transcript subtype can refine a generic parent/depth signal.
  if (hookKind === 'main' || SPECIFIC_CHILD_KINDS.has(hookKind)) return hookKind;

  const hostKind = sessionKindFromHostMetadata(hostMetadata, ownId);
  if (hostKind === 'main') return hookKind || 'main';
  if (SPECIFIC_CHILD_KINDS.has(hostKind)) return hostKind;

  const allowEnvelopeFallback = !hasAuthoritativeHostVerdict(hostMetadata, ownId);
  const effectiveTranscriptKind = resolveTranscriptKind(transcriptKind, allowEnvelopeFallback);
  if (SPECIFIC_CHILD_KINDS.has(effectiveTranscriptKind)) return effectiveTranscriptKind;
  if (hostKind === 'subagent') return 'subagent';
  if (effectiveTranscriptKind === 'subagent') return 'subagent';
  return hookKind || 'main';
}

function readJsonlWindow(fd, offset, length, cutStart, cutEnd, conversationId) {
  // Read one preceding byte to distinguish a split row from a row boundary.
  const extra = cutStart ? 1 : 0;
  const buf = Buffer.alloc(length + extra);
  const n = fs.readSync(fd, buf, 0, buf.length, offset - extra);
  let text = buf.toString('utf8', 0, n);
  if (cutStart) {
    const nl = text.indexOf('\n');
    text = nl < 0 ? '' : text.slice(nl + 1);
  }
  if (cutEnd) text = text.slice(0, text.lastIndexOf('\n') + 1);
  const entries = [];
  for (const line of text.split('\n')) {
    const row = line.trim();
    if (!row) continue;
    // Keep an invalid row as an unknown endpoint, not as evidence of a short turn.
    let entry = null;
    try { if (row[0] === '{') entry = JSON.parse(row); } catch {}
    const owner = conversationIdOf(entry) || conversationIdOf(entry?.metadata);
    // A row explicitly owned by another session is not this turn's text or clock.
    entries.push(owner && conversationId && !sameId(owner, conversationId) ? null : entry);
  }
  return entries;
}

const MAX_FIRST_JSONL_LINE_BYTES = 128 * 1024;
const FIRST_LINE_CHUNK_BYTES = 8192;
const DEFAULT_MAX_TURN_SCAN_BYTES = 4 * 1024 * 1024;
const BACKWARD_SCAN_CHUNK_BYTES = 65536;
const WAKE_STEP_TYPES = new Set(['SYSTEM_MESSAGE', 'SESSION_START']);
const TOOL_ACTIVITY_STEP_TYPES = new Set(['TOOL_RESULT', 'TOOL_CALL', 'GENERIC', 'RUN_COMMAND', 'COMMAND_STATUS']);

function readFirstJsonlEntry(fd, fileSize, conversationId, maxBytes = MAX_FIRST_JSONL_LINE_BYTES) {
  const limit = Math.min(fileSize, maxBytes);
  if (limit <= 0) return null;
  const chunks = [];
  let pos = 0;
  let foundNewline = false;
  while (pos < limit) {
    const step = Math.min(FIRST_LINE_CHUNK_BYTES, limit - pos);
    const buf = Buffer.allocUnsafe(step);
    const n = fs.readSync(fd, buf, 0, step, pos);
    if (n <= 0) break;
    const slice = buf.subarray(0, n);
    const nl = slice.indexOf(0x0a);
    if (nl >= 0) {
      chunks.push(slice.subarray(0, nl));
      foundNewline = true;
      break;
    }
    chunks.push(slice);
    pos += n;
  }
  if (!foundNewline && pos < fileSize) return null;
  const row = Buffer.concat(chunks).toString('utf8').trim();
  if (!row || row[0] !== '{') return null;
  let entry = null;
  try {
    entry = JSON.parse(row);
  } catch {
    return null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const owner = conversationIdOf(entry) || conversationIdOf(entry?.metadata);
  if (owner && conversationId && !sameId(owner, conversationId)) return null;
  return entry;
}

function entryType(entry) {
  return String(entry?.type || '').toUpperCase().replace(/^CORTEX_STEP_TYPE_/, '');
}

function parseTimestampValue(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object' && !Array.isArray(value) && value.seconds != null) {
    if (!/^\d+$/.test(String(value.seconds)) || !/^\d{1,9}$/.test(String(value.nanos ?? 0))) return null;
    const ms = Number(value.seconds) * 1000 + Number(value.nanos ?? 0) / 1e6;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value >= 1e9 && value < 1e10 ? value * 1000 : value;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return null;
    return num >= 1e9 && num < 1e10 ? num * 1000 : num;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function entryRawTime(entry) {
  const value = entry?.created_at ?? entry?.createdAt ?? entry?.metadata?.createdAt ?? entry?.timestamp;
  return parseTimestampValue(value);
}

function entryTime(entry, nowMs = Infinity) {
  const ms = entryRawTime(entry);
  return ms !== null && ms <= nowMs ? ms : null;
}

function entryStepIndex(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return normalizeStepIndex(entry.step_index ?? entry.stepIndex);
}

function isUserInputEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return entryType(entry) === 'USER_INPUT' || entry.source === 'USER_EXPLICIT';
}

function hasPlannerToolCalls(entry) {
  return Boolean(
    (Array.isArray(entry?.tool_calls) && entry.tool_calls.length > 0) ||
    (Array.isArray(entry?.toolCalls) && entry.toolCalls.length > 0)
  );
}

function readExactSync(fd, buf, length, position) {
  let total = 0;
  while (total < length) {
    const n = fs.readSync(fd, buf, total, length - total, position + total);
    if (n <= 0) break;
    total += n;
  }
  return total;
}

function checkPriorIdleRelation(ts, stepIdx, priorIdleAt, priorIdleStepIndex, priorIdleSecMs) {
  if (!priorIdleAt) return 'after';
  // Timestamp strictly before priorIdle's whole second always belongs to an earlier turn,
  // even if the prior Stop read a slightly lagging transcript (smaller lastStepIndex).
  if (ts !== null && ts < priorIdleSecMs) return 'at_or_before';
  if (priorIdleStepIndex !== null && stepIdx !== null) {
    if (stepIdx <= priorIdleStepIndex) {
      // Only treat a smaller step_index as a new turn if log rotation clearly reset indexing
      // (strictly smaller step_index AND timestamp clearly newer than priorIdleAt).
      if (stepIdx < priorIdleStepIndex && ts !== null && ts > priorIdleAt + 5000) return 'after';
      return 'at_or_before';
    }
    return 'after';
  }
  if (ts !== null) {
    if (ts > priorIdleAt) return 'after';
    return 'ambiguous';
  }
  return 'unknown';
}

function scanTranscriptTurnBackward(
  fd,
  fileSize,
  {
    conversationId = '',
    nowMs = Date.now(),
    priorIdleAt = null,
    priorIdleStepIndex = null,
    scanBudget = DEFAULT_MAX_TURN_SCAN_BYTES,
  } = {}
) {
  const hasPriorIdle = Number.isFinite(priorIdleAt) && priorIdleAt > 0 && priorIdleAt <= nowMs;
  const priorIdleSecMs = hasPriorIdle ? Math.floor(priorIdleAt / 1000) * 1000 : null;

  let userInput = null;
  let userFound = false;
  let userMs = null;
  let userOffset = -1;
  let userFutureConflict = false;
  let replyText = '';
  let latestStepIndex = null;
  let validStepCount = 0;
  let firstEntry = null;
  let lastEntry = null;
  let earliestWakeMs = null;
  let sawPlannerReply = false;
  let sawToolAfterWake = false;
  let earlierCompletedPlannerFound = false;
  let sawInvalidRow = false;
  let sawFutureEntry = false;
  let sawReadAnomaly = false;
  let reachedFileStart = false;
  let reachedIdleBoundary = false;
  let ambiguousIdleBoundary = false;
  let scanLimitReached = false;
  let stopScan = false;
  let minValidTs = Infinity;
  let maxValidTs = -Infinity;

  const processLine = (lineBuf, lineStartOffset) => {
    const row = lineBuf.toString('utf8').trim();
    if (!row) return;
    let entry = null;
    try {
      if (row[0] === '{') entry = JSON.parse(row);
    } catch {}
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      sawInvalidRow = true;
      return;
    }

    const owner = conversationIdOf(entry) || conversationIdOf(entry?.metadata);
    if (owner && conversationId && !sameId(owner, conversationId)) return;

    const rawTs = entryRawTime(entry);
    const stepIdx = entryStepIndex(entry);
    const type = entryType(entry);
    const isUser = isUserInputEntry(entry);
    const isPlanner = type === 'PLANNER_RESPONSE';

    // Handle rows created after this Stop's stopTime:
    // - Before seeing any valid step for this turn, skip future rows (detached dispatch reading next turn).
    // - Once valid steps for this turn are already seen, a future USER_INPUT acts as an uncertain turn
    //   boundary so we never splice the current reply with an older turn's prompt/duration.
    if (rawTs !== null && rawTs > nowMs) {
      sawFutureEntry = true;
      if (validStepCount > 0 && isUser) {
        userFound = true;
        userInput = entry;
        userMs = null;
        userOffset = lineStartOffset;
        userFutureConflict = true;
        stopScan = true;
      }
      return;
    }

    if (latestStepIndex === null && stepIdx !== null) {
      latestStepIndex = stepIdx;
    }

    if (hasPriorIdle) {
      const rel = checkPriorIdleRelation(rawTs, stepIdx, priorIdleAt, priorIdleStepIndex, priorIdleSecMs);
      if (rel === 'at_or_before') {
        reachedIdleBoundary = true;
        stopScan = true;
        return;
      }
      if (rel === 'ambiguous' || rel === 'unknown') {
        reachedIdleBoundary = true;
        ambiguousIdleBoundary = true;
        if (rel === 'ambiguous' && isUser) {
          userFound = true;
          userInput = entry;
          userMs = null;
          userOffset = lineStartOffset;
        }
        stopScan = true;
        return;
      }
    }

    validStepCount += 1;
    if (lastEntry === null) lastEntry = entry;
    firstEntry = entry;
    if (rawTs !== null) {
      if (rawTs < minValidTs) minValidTs = rawTs;
      if (rawTs > maxValidTs) maxValidTs = rawTs;
    }

    if (isPlanner) {
      if (!replyText && typeof entry.content === 'string' && entry.content.trim()) {
        replyText = entry.content;
      }
      if (
        sawPlannerReply &&
        !hasPlannerToolCalls(entry) &&
        !sawToolAfterWake &&
        earliestWakeMs !== null &&
        !earlierCompletedPlannerFound
      ) {
        earlierCompletedPlannerFound = true;
      }
      sawPlannerReply = true;
    }

    if (isUser) {
      userFound = true;
      userInput = entry;
      userMs = rawTs;
      userOffset = lineStartOffset;
      stopScan = true;
      return;
    }

    if (TOOL_ACTIVITY_STEP_TYPES.has(type)) {
      if (earliestWakeMs !== null) {
        sawToolAfterWake = true;
      }
    }

    if (rawTs !== null && WAKE_STEP_TYPES.has(type)) {
      if (earliestWakeMs === null || rawTs < earliestWakeMs) {
        earliestWakeMs = rawTs;
      }
    }
  };

  let pos = fileSize;
  let scannedBytes = 0;
  let trailingParts = [];

  while (pos > 0 && scannedBytes < scanBudget && !stopScan) {
    const step = Math.min(BACKWARD_SCAN_CHUNK_BYTES, pos, scanBudget - scannedBytes);
    const readStart = pos - step;
    const buf = Buffer.allocUnsafe(step);
    const n = readExactSync(fd, buf, step, readStart);
    if (n !== step) {
      sawReadAnomaly = true;
      stopScan = true;
      break;
    }
    const chunk = buf.subarray(0, n);
    pos = readStart;
    scannedBytes += n;

    let lineEnd = n;
    for (let idx = n - 1; idx >= 0; idx--) {
      if (chunk[idx] === 0x0a) {
        const headSlice = chunk.subarray(idx + 1, lineEnd);
        const lineBuf =
          trailingParts.length > 0 ? Buffer.concat([headSlice, ...trailingParts.reverse()]) : headSlice;
        trailingParts = [];
        lineEnd = idx;
        processLine(lineBuf, readStart + idx + 1);
        if (stopScan) break;
      }
    }

    if (!stopScan && lineEnd > 0) {
      trailingParts.push(chunk.subarray(0, lineEnd));
    }
  }

  if (!stopScan && pos === 0) {
    if (trailingParts.length > 0) {
      const firstLineBuf = trailingParts.length === 1 ? trailingParts[0] : Buffer.concat(trailingParts.reverse());
      trailingParts = [];
      processLine(firstLineBuf, 0);
    }
    reachedFileStart = true;
  } else if (!stopScan && pos > 0) {
    // Check 1 preceding byte to see if the scan budget landed cleanly on a line boundary.
    let boundaryComplete = false;
    if (trailingParts.length > 0) {
      const probe = Buffer.allocUnsafe(1);
      if (readExactSync(fd, probe, 1, pos - 1) === 1 && probe[0] === 0x0a) {
        const completeLineBuf = trailingParts.length === 1 ? trailingParts[0] : Buffer.concat(trailingParts.reverse());
        trailingParts = [];
        processLine(completeLineBuf, pos);
        boundaryComplete = true;
      }
    }
    if (!stopScan && (!boundaryComplete || !userFound)) {
      scanLimitReached = true;
    }
  }

  return {
    userInput,
    userFound,
    userMs,
    userOffset,
    userFutureConflict,
    replyText,
    latestStepIndex,
    validStepCount,
    firstEntry,
    lastEntry,
    earliestWakeMs,
    earlierCompletedPlannerFound,
    sawInvalidRow,
    sawFutureEntry,
    sawReadAnomaly,
    reachedFileStart,
    reachedIdleBoundary,
    ambiguousIdleBoundary,
    scanLimitReached,
    minValidTs,
    maxValidTs,
  };
}

function readTranscriptTailSummary(
  transcriptPath,
  {
    maxBytes = 65536,
    maxScanBytes = DEFAULT_MAX_TURN_SCAN_BYTES,
    nowMs = Date.now(),
    maxSummaryLen = 180,
    conversationId = '',
    lastIdleAt = null,
    lastIdleStepIndex = null,
  } = {}
) {
  const empty = {
    durationSec: null,
    durationSource: 'unknown',
    allowHostFallback: true,
    noNewActivity: false,
    latestStepIndex: null,
    sessionKind: 'main',
    dispatchEnvelopeKind: null,
    truncatedBeforeUserInput: false,
    scanTruncated: false,
    summary: '',
    fullReply: '',
    lastUserInputFromTranscript: '',
  };
  if (!transcriptPath || typeof transcriptPath !== 'string') return empty;

  const idleNorm = normalizeIdleBoundary(lastIdleAt);
  const priorIdleAt = idleNorm ? idleNorm.idleAt : null;
  const priorIdleStepIndex =
    normalizeStepIndex(lastIdleStepIndex) !== null
      ? normalizeStepIndex(lastIdleStepIndex)
      : idleNorm
        ? idleNorm.lastStepIndex
        : null;

  let fd = null;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    if (!stat.isFile() || !size) return empty;

    const tailBudget = clampInt(maxBytes, 65536, 1024, 65536);
    const scanBudget = clampInt(maxScanBytes, DEFAULT_MAX_TURN_SCAN_BYTES, tailBudget, 16 * 1024 * 1024);
    const headBudget = 8192;
    // If the windows touch, parse once so the row at the join isn't lost.
    const toRead = size <= tailBudget + headBudget ? size : tailBudget;
    const offset = size - toRead;
    conversationId = typeof conversationId === 'string' ? conversationId.trim() : '';

    // Keep session classification strictly bounded to head + tail windows.
    const tail = readJsonlWindow(fd, offset, toRead, offset > 0, false, conversationId);
    const head = offset ? readJsonlWindow(fd, 0, headBudget, false, true, conversationId) : [];
    const sampled = head.concat(tail);
    let sessionKind = null;
    let dispatchEnvelopeKind = null;
    for (const e of sampled) {
      if (!e || e.toolName || e.tool_name || e.toolCall || e.tool_call) continue;
      if (!dispatchEnvelopeKind) {
        dispatchEnvelopeKind = detectSubagentDispatchEnvelope(e, conversationId);
      }
      if (!['', 'SYSTEM_MESSAGE', 'SESSION_START', 'SESSION_METADATA', 'TRAJECTORY_METADATA', 'CONVERSATION_METADATA'].includes(entryType(e))) continue;
      const kind = sessionKindFromMetadata(e, conversationId);
      if (kind === 'main') { sessionKind = kind; dispatchEnvelopeKind = null; break; }
      if (kind && (!sessionKind || sessionKind === 'subagent')) sessionKind = kind;
    }
    if (offset > 0 && head.length === 0 && sessionKind !== 'main' && !dispatchEnvelopeKind) {
      const firstEntry = readFirstJsonlEntry(fd, size, conversationId);
      if (firstEntry && !firstEntry.toolName && !firstEntry.tool_name && !firstEntry.toolCall && !firstEntry.tool_call) {
        if (sessionKindFromMetadata(firstEntry, conversationId) !== 'main') {
          dispatchEnvelopeKind = detectSubagentDispatchEnvelope(firstEntry, conversationId);
        }
      }
    }

    const scan = scanTranscriptTurnBackward(fd, size, {
      conversationId,
      nowMs,
      priorIdleAt,
      priorIdleStepIndex,
      scanBudget,
    });

    const hasPriorIdle = Number.isFinite(priorIdleAt) && priorIdleAt > 0 && priorIdleAt <= nowMs;
    const noNewActivity = Boolean(
      hasPriorIdle &&
      scan.reachedIdleBoundary &&
      scan.validStepCount === 0 &&
      !scan.ambiguousIdleBoundary &&
      !scan.sawInvalidRow &&
      !scan.sawReadAnomaly
    );

    let durationSec = null;
    let durationSource = 'unknown';
    let allowHostFallback = false;

    if (scan.sawReadAnomaly) {
      durationSec = null;
      durationSource = 'unknown';
      allowHostFallback = false;
    } else if (scan.userFound) {
      if (scan.userMs !== null) {
        durationSec = Math.max(0, Math.floor((nowMs - scan.userMs) / 1000));
        durationSource = 'user_input';
      } else {
        // Real USER_INPUT found for this turn without a valid usable timestamp (or future clock conflict).
        // Never fall back to an earlier turn or cached host lastUserInputTime without independent proof.
        allowHostFallback = false;
      }
    } else if (scan.reachedIdleBoundary) {
      // Secondary wake after a previously confirmed idle boundary without a new USER_INPUT.
      if (scan.earliestWakeMs !== null) {
        durationSec = Math.max(0, Math.floor((nowMs - scan.earliestWakeMs) / 1000));
        durationSource = 'wake';
      }
      allowHostFallback = false;
    } else if (
      hasPriorIdle &&
      scan.reachedFileStart &&
      !scan.sawInvalidRow &&
      !scan.sawFutureEntry &&
      scan.earliestWakeMs !== null &&
      scan.earliestWakeMs > priorIdleAt
    ) {
      // File rotated or truncated after prior idle, leaving only the new wake segment.
      durationSec = Math.max(0, Math.floor((nowMs - scan.earliestWakeMs) / 1000));
      durationSource = 'wake';
      allowHostFallback = false;
    } else if (scan.reachedFileStart && !hasPriorIdle && !scan.sawInvalidRow && !scan.sawFutureEntry) {
      // Whole file scanned cleanly with no USER_INPUT (e.g. single-run subagent/browser transcript).
      if (scan.earlierCompletedPlannerFound) {
        // Multiple separated activities without USER_INPUT or prior idle boundary:
        // avoid both whole-file overestimation and heuristic underestimation.
        durationSec = null;
        durationSource = 'unknown';
      } else {
        const first = scan.firstEntry;
        const last = scan.lastEntry;
        const start = entryTime(first, nowMs);
        const end = entryTime(last, nowMs);
        const within = (lo, hi) =>
          (scan.minValidTs === Infinity || scan.minValidTs >= lo) &&
          (scan.maxValidTs === -Infinity || scan.maxValidTs <= hi);
        if (first && last && first !== last && start !== null && end !== null && end >= start && within(start, end)) {
          durationSec = Math.floor((end - start) / 1000);
          durationSource = 'single_run';
        } else if (
          first &&
          last &&
          first !== last &&
          stat.birthtimeMs > 0 &&
          stat.mtimeMs - stat.birthtimeMs >= 1000 &&
          Math.floor(stat.mtimeMs) <= nowMs &&
          (start === null || end === null || end >= start) &&
          within(Math.floor(stat.birthtimeMs), Math.ceil(stat.mtimeMs))
        ) {
          durationSec = Math.floor((stat.mtimeMs - stat.birthtimeMs) / 1000);
          durationSource = 'single_run';
        }
      }
    } else if (scan.scanLimitReached && !scan.sawInvalidRow) {
      // Scan budget exhausted before finding USER_INPUT; never fall back to head[0] or birthtime.
      allowHostFallback = true;
    }

    const truncatedBeforeUserInput = Boolean(offset > 0 && (!scan.userFound || scan.userOffset < offset));

    return {
      durationSec,
      durationSource,
      allowHostFallback,
      noNewActivity,
      latestStepIndex: scan.latestStepIndex,
      sessionKind: sessionKind || 'main',
      dispatchEnvelopeKind,
      truncatedBeforeUserInput,
      scanTruncated: Boolean(scan.scanLimitReached && !scan.userFound),
      summary: summarizeReplyText(scan.replyText, maxSummaryLen),
      fullReply: clipUtf8Bytes(String(scan.replyText || '').trim(), SERVERCHAN_MAX_DESP_BYTES),
      lastUserInputFromTranscript:
        !scan.userFutureConflict && typeof scan.userInput?.content === 'string'
          ? scan.userInput.content.trim()
          : '',
    };
  } catch {
    return empty;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function resolveStopTiming(summaryInfo, { nowMs = Date.now(), lastIdleAt = null, hostUserMs = null } = {}) {
  if (!summaryInfo || typeof summaryInfo !== 'object') return summaryInfo;
  if (typeof summaryInfo.durationSec === 'number' && Number.isFinite(summaryInfo.durationSec)) {
    return summaryInfo;
  }
  if (summaryInfo.allowHostFallback === false) return summaryInfo;
  const parsedHostMs = parseTimestampValue(hostUserMs);
  if (parsedHostMs === null || parsedHostMs <= 0 || parsedHostMs > nowMs) return summaryInfo;
  const idleNorm = normalizeIdleBoundary(lastIdleAt);
  const priorIdleAt = idleNorm && idleNorm.idleAt <= nowMs ? idleNorm.idleAt : null;
  if (priorIdleAt !== null && parsedHostMs <= priorIdleAt) return summaryInfo;
  return {
    ...summaryInfo,
    durationSec: Math.max(0, Math.floor((nowMs - parsedHostMs) / 1000)),
    durationSource: 'host_user_input',
  };
}

function shouldSendNotification(payload, cfg, state, nowMs = Date.now(), durationSec = null, transcriptKind, hostMetadata = null) {
  if (!cfg?.enabled) {
    return { send: false, reason: 'disabled' };
  }
  if (!isChannelConfigured(cfg)) {
    return { send: false, reason: 'not_configured' };
  }
  if (cfg.suppressChildNotifications !== false && classifyNotificationSession(payload, transcriptKind, hostMetadata) !== 'main') {
    return { send: false, reason: 'child_session' };
  }

  const terminationReason = String(payload?.terminationReason || '').toUpperCase();
  const isError =
    terminationReason === 'ERROR' || Boolean(payload?.error && String(payload.error).trim());

  if (terminationReason === 'USER_CANCELED' && cfg.skipUserCanceled !== false) {
    return { send: false, reason: 'user_canceled' };
  }
  if (isError && !cfg.notifyOnError) {
    return { send: false, reason: 'error_muted' };
  }
  if (!isError && cfg.onlyFullyIdle !== false && (payload?.fullyIdle === false || payload?.fully_idle === false)) {
    return { send: false, reason: 'not_fully_idle' };
  }
  if (!isError && transcriptKind && typeof transcriptKind === 'object' && transcriptKind.noNewActivity === true) {
    return { send: false, reason: 'no_new_activity' };
  }
  if (
    !isError &&
    cfg.minDurationSec > 0 &&
    typeof durationSec === 'number' &&
    durationSec < cfg.minDurationSec
  ) {
    return { send: false, reason: 'below_min_duration', durationSec };
  }

  const convId = conversationIdOf(payload);
  const lastSentAt = convId ? getConvTimestampFromMap(state?.lastSentByConv, convId) : 0;
  if (
    !isError &&
    cfg.cooldownSec > 0 &&
    convId &&
    lastSentAt > 0 &&
    nowMs - lastSentAt < cfg.cooldownSec * 1000
  ) {
    return { send: false, reason: 'cooldown' };
  }

  return { send: true, isError, durationSec };
}

function evaluateStopNotification(
  payload,
  cfg,
  state,
  { nowMs = Date.now(), summaryInfo = null, durationSec = undefined, transcriptKind = undefined, hostMetadata = null } = {}
) {
  const resolvedDuration = durationSec !== undefined ? durationSec : (summaryInfo?.durationSec ?? null);
  const resolvedTranscript = transcriptKind !== undefined ? transcriptKind : summaryInfo;
  const sessionKind = classifyNotificationSession(payload, resolvedTranscript, hostMetadata);
  const decision = shouldSendNotification(payload, cfg, state, nowMs, resolvedDuration, resolvedTranscript, hostMetadata);
  return { ...decision, sessionKind };
}

function formatDuration(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '';
  const total = Math.round(sec);
  if (total < 60) return `${total}s`;
  if (total >= 3600) {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return `${h}h${m}m`;
  }
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m${s}s`;
}

function buildNotificationMessage(payload, summaryInfo = {}, cfg = DEFAULT_NOTIFY_CONFIG, hostMetadata = null) {
  const wsRaw =
    (Array.isArray(payload?.workspacePaths) && payload.workspacePaths[0]) || payload?.cwd || '';
  const workspace = wsRaw ? path.basename(String(wsRaw)) || String(wsRaw) : 'Antigravity';
  const terminationReason = String(payload?.terminationReason || '').toUpperCase();
  const isError =
    terminationReason === 'ERROR' || Boolean(payload?.error && String(payload.error).trim());
  const isWarn =
    !isError &&
    (terminationReason === 'MAX_INVOCATIONS' ||
      terminationReason === 'MAX_TOKEN_BUDGET_EXCEEDED' ||
      terminationReason === 'MAX_FORCED_INVOCATIONS');
  const level = isError ? 'error' : isWarn ? 'warn' : 'info';

  const durationSec = typeof summaryInfo?.durationSec === 'number' ? summaryInfo.durationSec : null;
  const durStr = formatDuration(durationSec);
  const durSuffix = durStr ? ` (${durStr})` : '';

  const kind = classifyNotificationSession(payload, summaryInfo, hostMetadata);
  const tag = ({ subagent: '[Subagent] ', swarm: '[Swarm] ', browser: '[Browser] ', side_question: '[BTW] ' })[kind] || '';
  const title = isError
    ? `❌ ${tag}[${workspace}] 执行异常${durSuffix}`
    : isWarn
    ? `⚠️ ${tag}[${workspace}] 任务暂停${durSuffix}`
    : `✅ ${tag}[${workspace}] 任务完成${durSuffix}`;

  const rawPrompt = String(
    payload?.lastUserInput || summaryInfo?.lastUserInputFromTranscript || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const promptLine = rawPrompt ? `需求：${clipText(rawPrompt, 80)}` : '';

  let detailLine = '';
  if (isError && payload?.error && String(payload.error).trim()) {
    detailLine = `错误：${clipText(String(payload.error).replace(/\s+/g, ' ').trim(), 240)}`;
  } else if (cfg?.includeSummary !== false && summaryInfo?.summary) {
    detailLine = String(summaryInfo.summary).trim();
  }

  const parts = [];
  if (promptLine) parts.push(promptLine);
  if (detailLine) parts.push(detailLine);
  const body = parts.length > 0 ? parts.join('\n\n') : '任务已结束，请回到电脑查看结果。';

  const short = clipText(
    String(detailLine || body)
      .replace(/\s+/g, ' ')
      .trim(),
    64
  );

  let fullBody = '';
  const wantServerChanFull =
    cfg?.channel === 'serverchan' &&
    cfg?.channels?.serverchan?.fullMarkdown !== false &&
    cfg?.includeSummary !== false &&
    !isError &&
    Boolean(summaryInfo?.fullReply && String(summaryInfo.fullReply).trim());
  if (wantServerChanFull) {
    const fullParts = [];
    if (promptLine) fullParts.push(`> ${promptLine}`);
    fullParts.push(String(summaryInfo.fullReply).trim());
    fullBody = clipUtf8Bytes(fullParts.join('\n\n'), SERVERCHAN_MAX_DESP_BYTES);
  }

  return {
    title,
    body,
    short,
    fullBody,
    level,
    workspace,
    durationSec,
    terminationReason,
    conversationId: conversationIdOf(payload),
    timestamp: new Date().toISOString(),
  };
}

function buildChannelRequest(cfg, msg) {
  if (!cfg || !isChannelConfigured(cfg)) {
    throw new Error('Notification channel is not configured');
  }
  const ch = cfg.channel;
  const creds = cfg.channels[ch] || {};
  const title = String(msg?.title || 'Claude Studio Notification');
  const body = String(msg?.body || '');
  const level = String(msg?.level || 'info');

  switch (ch) {
    case 'serverchan': {
      let url = '';
      if (isValidHttpUrl(creds.apiUrl)) {
        url = creds.apiUrl;
      } else {
        const key = String(creds.sendKey || '').trim();
        const sc3Match = /^sctp(\d+)t/i.exec(key);
        url = sc3Match
          ? `https://${sc3Match[1]}.push.ft07.com/send/${encodeURIComponent(key)}.send`
          : `https://sctapi.ftqq.com/${encodeURIComponent(key)}.send`;
      }
      const scTitle = clipText(title, 32);
      const useFull = creds.fullMarkdown !== false && Boolean(msg?.fullBody && String(msg.fullBody).trim());
      const desp = clipUtf8Bytes(useFull ? String(msg.fullBody) : body, SERVERCHAN_MAX_DESP_BYTES);
      const scShort = clipText(
        String(msg?.short || body)
          .replace(/\s+/g, ' ')
          .trim(),
        64
      );
      const payload = { title: scTitle, desp, noip: 1 };
      if (scShort) payload.short = scShort;
      return {
        url,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      };
    }

    case 'bark': {
      const base = String(creds.serverUrl || 'https://api.day.app').replace(/\/+$/, '');
      const payload = {
        device_key: String(creds.deviceKey || '').trim(),
        title,
        body,
      };
      if (creds.group) payload.group = String(creds.group).trim();
      if (creds.sound) payload.sound = String(creds.sound).trim();
      return {
        url: `${base}/push`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      };
    }

    case 'ntfy': {
      const base = String(creds.serverUrl || 'https://ntfy.sh').replace(/\/+$/, '');
      const headers = { 'Content-Type': 'application/json; charset=utf-8' };
      const token = String(creds.token || '').trim();
      if (token) {
        headers.Authorization = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
      }
      // Always use ntfy JSON publish endpoint so UTF-8/emoji titles never trigger fetch ByteString errors.
      const payload = {
        topic: String(creds.topic || '').trim(),
        title,
        message: body,
        priority: level === 'error' ? 4 : 3,
        tags: [level === 'error' ? 'x' : level === 'warn' ? 'warning' : 'white_check_mark'],
      };
      return {
        url: `${base}/`,
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      };
    }

    case 'feishu': {
      return {
        url: creds.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          msg_type: 'text',
          content: { text: body ? `${title}\n${body}` : title },
        }),
      };
    }

    case 'dingtalk': {
      return {
        url: creds.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: {
            title,
            text: `### ${title}\n\n${body}`,
          },
        }),
      };
    }

    case 'wecom': {
      return {
        url: creds.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: {
            content: `**${title}**\n${body}`,
          },
        }),
      };
    }

    case 'telegram': {
      const base = String(creds.apiBase || 'https://api.telegram.org').replace(/\/+$/, '');
      const token = String(creds.botToken || '').trim();
      return {
        url: `${base}/bot${encodeURIComponent(token)}/sendMessage`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          chat_id: String(creds.chatId || '').trim(),
          text: body ? `${title}\n\n${body}` : title,
        }),
      };
    }

    case 'webhook': {
      const headers = { 'Content-Type': 'application/json; charset=utf-8' };
      const auth = String(creds.authHeader || '').trim();
      if (auth) headers.Authorization = auth;
      return {
        url: creds.webhookUrl,
        method: 'POST',
        headers,
        body: JSON.stringify({
          title,
          body,
          level,
          workspace: msg?.workspace || '',
          durationSec: msg?.durationSec ?? null,
          terminationReason: msg?.terminationReason || '',
          conversationId: msg?.conversationId || '',
          timestamp: msg?.timestamp || new Date().toISOString(),
        }),
      };
    }

    default:
      throw new Error(`Unsupported channel: ${ch}`);
  }
}

function interpretChannelResponse(channel, resStatus, jsonBody) {
  if (!jsonBody || typeof jsonBody !== 'object') {
    return { ok: true };
  }
  switch (channel) {
    case 'serverchan': {
      const errno = jsonBody.errno ?? jsonBody.code;
      if (errno !== undefined && Number(errno) !== 0) {
        return { ok: false, error: jsonBody.errmsg || jsonBody.message || `errno ${errno}` };
      }
      return { ok: true };
    }
    case 'bark': {
      if (jsonBody.code !== undefined && Number(jsonBody.code) !== 200) {
        return { ok: false, error: jsonBody.message || `code ${jsonBody.code}` };
      }
      return { ok: true };
    }
    case 'feishu': {
      const code = jsonBody.code ?? jsonBody.StatusCode;
      if (code !== undefined && Number(code) !== 0) {
        return { ok: false, error: jsonBody.msg || jsonBody.StatusMessage || `code ${code}` };
      }
      return { ok: true };
    }
    case 'dingtalk':
    case 'wecom': {
      if (jsonBody.errcode !== undefined && Number(jsonBody.errcode) !== 0) {
        return { ok: false, error: jsonBody.errmsg || `errcode ${jsonBody.errcode}` };
      }
      return { ok: true };
    }
    case 'telegram': {
      if (jsonBody.ok === false) {
        return { ok: false, error: jsonBody.description || `HTTP ${resStatus}` };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

async function deliverNotification(
  cfg,
  msg,
  { fetchFn = typeof fetch === 'function' ? fetch : null, timeoutMs = 5000 } = {}
) {
  const startedAt = Date.now();
  const channel = cfg?.channel || 'unknown';
  if (!fetchFn) {
    return { ok: false, channel, status: 0, error: 'fetch unavailable', latencyMs: 0 };
  }
  let reqSpec;
  try {
    reqSpec = buildChannelRequest(cfg, msg);
  } catch (err) {
    return {
      ok: false,
      channel,
      status: 0,
      error: err?.message || 'invalid channel config',
      latencyMs: Date.now() - startedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, Number(timeoutMs) || 5000));
  timer.unref?.();

  try {
    const res = await fetchFn(reqSpec.url, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: reqSpec.body,
      redirect: 'error',
      signal: controller.signal,
    });

    const rawText = await res.text();
    if (controller.signal.aborted) throw controller.signal.reason;

    let parsedJson = null;
    if (rawText && (rawText.trim().startsWith('{') || rawText.trim().startsWith('['))) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {}
    }

    if (!res.ok) {
      return {
        ok: false,
        channel,
        status: res.status,
        error: `HTTP ${res.status}`,
        latencyMs: Date.now() - startedAt,
      };
    }

    const interpreted = interpretChannelResponse(channel, res.status, parsedJson);
    if (!interpreted.ok) {
      return {
        ok: false,
        channel,
        status: res.status,
        error: 'provider rejected notification',
        latencyMs: Date.now() - startedAt,
      };
    }

    return {
      ok: true,
      channel,
      status: res.status,
      error: '',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      channel,
      status: 0,
      error: controller.signal.aborted || err?.name === 'AbortError' ? 'timeout' : 'network error',
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  CHANNEL_LIST,
  DEFAULT_NOTIFY_CONFIG,
  resolveNotifyDataDir,
  getNotifyConfigPath,
  getNotifyStatePath,
  isValidHttpUrl,
  sanitizeNotifyConfig,
  isChannelConfigured,
  readNotifyConfig,
  writeNotifyConfig,
  getNotifyStatusSummary,
  readNotifyState,
  getConvIdleBoundary,
  updateNotifyState,
  tryClaimNotification,
  recordNotifySent,
  recordNotifyIdle,
  summarizeReplyText,
  sessionKindFromMetadata,
  sessionKindFromHostMetadata,
  isValidHostConversationRecord,
  isValidHostTrajectorySummary,
  detectSubagentDispatchEnvelope,
  classifyNotificationSession,
  readTranscriptTailSummary,
  resolveStopTiming,
  shouldSendNotification,
  evaluateStopNotification,
  formatDuration,
  buildNotificationMessage,
  buildChannelRequest,
  deliverNotification,
};
