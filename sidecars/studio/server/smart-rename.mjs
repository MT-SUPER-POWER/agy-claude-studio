import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import cdp from '../../../src/cdp.js';
import lifecycle from '../../../src/lifecycle.js';
import core from '../../../src/smart-rename-core.js';
import notify from '../../../src/notify-core.js';
import { callConversationService, callLanguageServer } from './host-services.mjs';

const JOB_MS = 25_000;
const STALE_LOCK_MS = JOB_MS * 4;
const RECOVERY_BATCH_SIZE = 8;
const RECOVERY_RETRY_DELAY_MS = 15_000;
const RECOVERY_MAX_RETRIES = 3;
const WINDOW = 96;
const MANUAL_FULL_LIMIT = 600;
const CREATE_INTENT_TTL_MS = 60_000;
const CREATE_INTENT_RE = /^creating-([0-9a-f]{32})-([0-9a-f-]{36})-(claude-studio-smart-rename-tmp-[0-9a-f-]{36})(?:-([0-9a-f-]{36}))?$/i;
const fail = reason => { throw new Error(reason); };
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 32);
const workDir = dir => path.join(dir, 'smart-rename');
const intentDir = dir => path.join(workDir(dir), 'creating');
const hostKey = env => hash(lifecycle.resolveLsOrigin(env.ANTIGRAVITY_LS_ADDRESS) || '');

export function getSmartRenameConfigApi() {
  try {
    const config = core.readConfig(core.resolveDataDir(), { strict: true });
    return { ok: true, config, presetPrompts: core.PRESET_PROMPTS };
  } catch {
    return { ok: false, reason: 'storage_unavailable' };
  }
}
export function saveSmartRenameConfigApi(data) {
  const res = core.saveConfig(core.resolveDataDir(), data);
  return res.ok ? { ...res, presetPrompts: core.PRESET_PROMPTS } : res;
}

function isStaleLock(lock, now = Date.now()) {
  try {
    const stat = fs.lstatSync(lock);
    return stat.isFile() && Number.isFinite(stat.mtimeMs) && (now - stat.mtimeMs > STALE_LOCK_MS);
  } catch {
    return false;
  }
}

function isLockAlive(lock, now = Date.now()) {
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
    process.kill(pid, 0);
    return !isStaleLock(lock, now);
  } catch (err) {
    if (err.code === 'EPERM') return !isStaleLock(lock, now);
    if (err.code === 'ENOENT' || err.code === 'ESRCH') return false;
    throw err;
  }
}

function listKeyLockSlots(dir, key) {
  const prefix = key + '-';
  let names;
  try { names = fs.readdirSync(dir); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const slots = [];
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const suffix = name.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    slots.push({ slot: Number(suffix), file: path.join(dir, name) });
  }
  slots.sort((a, b) => a.slot - b.slot);
  return slots;
}

// Publish a complete PID atomically. Scan every existing slot for the key before
// and after linking so stale-slot cleanup can never violate mutual exclusion.
function claim(dir, key) {
  fs.mkdirSync(dir, { recursive: true });
  const owner = path.join(dir, randomUUID());
  fs.writeFileSync(owner, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    const existing = listKeyLockSlots(dir, key);
    for (const entry of existing) {
      if (isLockAlive(entry.file)) return null;
    }
    const startSlot = existing.length ? existing[existing.length - 1].slot + 1 : 0;
    for (let slot = startSlot; ; slot++) {
      const lock = path.join(dir, key + '-' + slot);
      try {
        fs.linkSync(owner, lock);
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        if (isLockAlive(lock)) return null;
        continue;
      }
      let conflict = false;
      try {
        for (const entry of listKeyLockSlots(dir, key)) {
          if (entry.slot !== slot && isLockAlive(entry.file)) {
            conflict = true;
            break;
          }
        }
      } catch (err) {
        discard(lock);
        throw err;
      }
      if (conflict) {
        discard(lock);
        return null;
      }
      return () => discard(lock);
    }
  } finally {
    discard(owner);
  }
}

function discard(file) {
  try { fs.unlinkSync(file); } catch {}
}

const DAY = 86_400_000;
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const MARKER = new RegExp('^(?:internal-|auto-[0-9a-f]{32}-)' + ID + '$', 'i');
const LOCK_FILE_RE = new RegExp('^([0-9a-f]{32}-' + ID + ')-(\\d+)$', 'i');
const RELAY = new RegExp('^\\.notify-(?:stop-' + ID + '|deliver-\\d+-\\d+-[a-z0-9]+)\\.json$', 'i');
const QUEUE_TTL_MS = 5 * 60_000;
const QUEUE_BATCH_SIZE = 4;
const QUEUE_SLOTS = Array.from({ length: 32 }, (_, i) => i + '.json');
const QUEUE_RETRY_RE = new RegExp('^' + ID + '\\.retry$', 'i');
const QUEUE_TEMP = new RegExp('^' + ID + '\\.(?:tmp|running|pruning|retry)$', 'i');
const NLINK_SETTLE_DELAYS_MS = [25, 50, 75, 100, 150];
const FOREIGN_404_BACKOFF_MS = 15_000;
const queueDir = dir => path.join(workDir(dir), 'pending');
const hasLsEnv = env => env.ANTIGRAVITY_LS_ADDRESS?.trim() && env.ANTIGRAVITY_CSRF_TOKEN?.trim();
const queueEventKey = event => `${event.conversationId.toLowerCase()}:${event.autoMode}:${event.stopTime}`;

function validEvent(event, now = Date.now()) {
  return core.validId(event?.conversationId) && ['turn1', 'turn2'].includes(event.autoMode) &&
    Number.isSafeInteger(event.stopTime) && event.stopTime <= now && event.stopTime > now - QUEUE_TTL_MS &&
    Object.keys(event).length === 3;
}

// Only the detached Stop worker publishes. Link a complete file into a free
// slot so simultaneous workers cannot overwrite one another or exceed the cap.
function enqueueRename(dataDir, event) {
  const dir = queueDir(dataDir);
  for (const folder of [dataDir, workDir(dataDir), dir]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(folder).isDirectory()) throw new Error('Invalid queue directory');
  }
  const tmp = path.join(dir, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp, JSON.stringify(event), { mode: 0o600, flag: 'wx' });
    for (const name of QUEUE_SLOTS) {
      try {
        fs.linkSync(tmp, path.join(dir, name));
        return true;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
    return false;
  } finally { discard(tmp); }
}

// Return an exclusively claimed queue file via atomic rename to a recoverable
// `.retry` name so we never reintroduce a multi-hardlink (nlink=2) window and
// never unlink the sole copy on failure.
function returnClaimedFile(dir, claimedFile) {
  try {
    fs.renameSync(claimedFile, path.join(dir, randomUUID() + '.retry'));
    return true;
  } catch {
    return false;
  }
}

async function returnClaimedFileAsync(dir, claimedFile) {
  for (const wait of [0, 25, 75]) {
    if (wait) await delay(wait);
    try {
      await fs.promises.rename(claimedFile, path.join(dir, randomUUID() + '.retry'));
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return true;
    }
  }
  return false;
}

export async function runAutoRename({ conversationId, autoMode, stopTime }, {
  env = process.env, dataDir = core.resolveDataDir(env), fromQueue = false, ...options
} = {}) {
  if (!core.validId(conversationId) || !['turn1', 'turn2'].includes(autoMode)) return { ok: false, reason: 'invalid_conversation_id' };
  let reason;
  let result = null;
  if (!hasLsEnv(env)) {
    const event = { conversationId, autoMode, stopTime };
    if (!validEvent(event) || core.isInternalConversation(dataDir, conversationId)) return { ok: false, reason: 'invalid_event' };
    try {
      if (enqueueRename(dataDir, event)) return { ok: true, queued: true };
      reason = 'queue_full';
    } catch { reason = 'queue_unavailable'; }
  } else {
    result = await renameConversation({ conversationId }, { ...options, env, dataDir, autoMode, stopTime });
    reason = result.cleanupFailed ? 'cleanup_failed' : result.dedupeFailed ? 'dedupe_failed' : result.reason;
    if (fromQueue && (result.sourceNotFound || (result.reason === 'interrupted' && !result.sideEffectStarted))) {
      return result;
    }
  }
  // Store only a diagnostic code, never conversation text or credentials.
  if (['queue_full', 'queue_unavailable', 'cleanup_failed', 'dedupe_failed', 'no_ls_env', 'host_unavailable',
    'timeout', 'unverified_temp', 'generation_failed'].includes(reason)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dataDir, 'smart-rename-last-error.json'),
      JSON.stringify({ reason, time: Date.now() }), { mode: 0o600 });
  }
  return result || { ok: false, reason };
}

async function readQueuedRename(file, { settleNlink = true } = {}) {
  const stat = await fs.promises.lstat(file, { bigint: true });
  if (!stat.isFile() || stat.size > 256n || Number(stat.mtimeMs) <= Date.now() - QUEUE_TTL_MS) return;
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    let opened = await handle.stat({ bigint: true });
    // A publisher may still be unlinking its temporary name under OS scheduling jitter.
    if (settleNlink && opened.isFile() && opened.nlink > 1n) {
      for (const wait of NLINK_SETTLE_DELAYS_MS) {
        await delay(wait);
        opened = await handle.stat({ bigint: true });
        if (opened.nlink === 1n) break;
      }
    }
    if (!opened.isFile() || opened.nlink !== 1n || opened.ino !== stat.ino || opened.dev !== stat.dev ||
        opened.size > 256n || Number(opened.mtimeMs) <= Date.now() - QUEUE_TTL_MS) return;
    const buffer = Buffer.alloc(257);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead > 256) return;
    try {
      return JSON.parse(buffer.toString('utf8', 0, bytesRead));
    } catch {
      return;
    }
  } finally { await handle.close(); }
}

const draining = new Set();
const backoffByHost = new Map();
const scanCursorByDir = new Map();
function getHostBackoff(host, now = Date.now()) {
  let map = backoffByHost.get(host);
  if (!map) {
    map = new Map();
    backoffByHost.set(host, map);
  }
  for (const [key, until] of map) {
    if (until <= now) map.delete(key);
  }
  while (map.size > 256) map.delete(map.keys().next().value);
  return map;
}

export async function drainQueuedRenames({
  env = process.env, dataDir = core.resolveDataDir(env), ready = () => true, ...options
} = {}) {
  if (!hasLsEnv(env) || draining.has(dataDir) || !ready()) return;
  draining.add(dataDir);
  try {
    const dir = queueDir(dataDir);
    for (const folder of [dataDir, workDir(dataDir), dir]) {
      if (!(await fs.promises.lstat(folder)).isDirectory()) return;
    }
    const now = Date.now();
    const myHost = hostKey(env);
    const backoff = getHostBackoff(myHost, now);
    const allEntries = (await fs.promises.readdir(dir, { withFileTypes: true }))
      .filter(entry => entry.isFile() && (QUEUE_SLOTS.includes(entry.name) || QUEUE_RETRY_RE.test(entry.name)));
    if (!allEntries.length) return;
    const prevCursor = scanCursorByDir.get(dataDir) || 0;
    const start = prevCursor % allEntries.length;
    scanCursorByDir.set(dataDir, (start + 1) % allEntries.length);
    while (scanCursorByDir.size > 64) scanCursorByDir.delete(scanCursorByDir.keys().next().value);
    let processed = 0;
    for (let i = 0; i < allEntries.length; i++) {
      if (!ready() || processed >= QUEUE_BATCH_SIZE) break;
      const entry = allEntries[(start + i) % allEntries.length];
      const slotPath = path.join(dir, entry.name);
      // Fast read-only peek: skip events currently in backoff for this host without renaming or churning inodes.
      try {
        const peek = await readQueuedRename(slotPath, { settleNlink: false });
        if (validEvent(peek, Date.now()) && (backoff.get(queueEventKey(peek)) || 0) > Date.now()) continue;
      } catch {}
      // An atomic claim allows only one Sidecar to handle this Stop.
      const file = path.join(dir, randomUUID() + '.running');
      try { await fs.promises.rename(slotPath, file); }
      catch { continue; }
      let preserved = false;
      let startedHostCall = false;
      try {
        const event = await readQueuedRename(file);
        if (!validEvent(event) || core.isInternalConversation(dataDir, event.conversationId)) continue;
        const evKey = queueEventKey(event);
        if ((backoff.get(evKey) || 0) > Date.now()) {
          await returnClaimedFileAsync(dir, file);
          preserved = true;
          continue;
        }
        if (!ready()) {
          // Shutdown or upgrade started before any host RPC was issued; hand the event back safely.
          await returnClaimedFileAsync(dir, file);
          preserved = true;
          break;
        }
        processed++;
        startedHostCall = true;
        const res = await runAutoRename(event, { ...options, env, dataDir, ready, fromQueue: true });
        if (res?.sourceNotFound) {
          const until = Math.min(Date.now() + FOREIGN_404_BACKOFF_MS, event.stopTime + QUEUE_TTL_MS);
          backoff.set(evKey, until);
          await returnClaimedFileAsync(dir, file);
          preserved = true;
        } else if (res?.reason === 'interrupted' && !res?.sideEffectStarted) {
          await returnClaimedFileAsync(dir, file);
          preserved = true;
          break;
        }
      } catch (err) {
        // Transient filesystem I/O errors before any host RPC must preserve the event for retry,
        // rather than discarding the sole copy as malformed data.
        if (!startedHostCall && err?.code) {
          await returnClaimedFileAsync(dir, file);
          preserved = true;
        }
      } finally {
        if (!preserved) await fs.promises.unlink(file).catch(() => {});
      }
    }
  } catch { /* The queue is absent until the first Stop without LS credentials. */ }
  finally { draining.delete(dataDir); }
}

// Limit metadata work even on long-lived installs. Rotate the sample across sweeps.
export function pruneRenameFiles(dataDir, now = Date.now()) {
  for (const [dir, pattern, ttl] of [[dataDir, RELAY, 3600_000], [workDir(dataDir), MARKER, 30 * DAY],
    [intentDir(dataDir), CREATE_INTENT_RE, DAY], [queueDir(dataDir), QUEUE_TEMP, QUEUE_TTL_MS]]) {
    let names;
    const queue = dir === queueDir(dataDir);
    try {
      if (queue && ![dataDir, workDir(dataDir), dir].every(folder => fs.lstatSync(folder).isDirectory())) continue;
      names = fs.readdirSync(dir).filter(name => pattern.test(name) || (queue && QUEUE_SLOTS.includes(name)));
    } catch { continue; }
    const offset = Math.floor(Math.random() * names.length);
    for (let i = 0; i < Math.min(names.length, 64); i++) {
      const name = names[(offset + i) % names.length];
      const file = path.join(dir, name);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.mtimeMs >= now - ttl) continue;
        if (queue && QUEUE_SLOTS.includes(name)) {
          // Claim fixed queue slots atomically before deleting so concurrent slot reuse cannot lose a fresh event.
          const claimed = path.join(dir, randomUUID() + '.pruning');
          try { fs.renameSync(file, claimed); }
          catch { continue; }
          let confirmedExpired = false;
          try {
            const claimedStat = fs.lstatSync(claimed);
            if (claimedStat.isFile() && claimedStat.mtimeMs < now - ttl) {
              confirmedExpired = true;
            } else {
              returnClaimedFile(dir, claimed);
            }
          } catch {
            // Do not delete on transient stat error; return to recoverable `.retry` instead.
            returnClaimedFile(dir, claimed);
          } finally {
            if (confirmedExpired) discard(claimed);
          }
        } else {
          discard(file);
        }
      } catch {}
    }
  }
  // Key-coordinated lock sweep: only prune a key's locks when every slot for that key
  // is older than DAY, unlinking from highest slot down to preserve mutual exclusion.
  const dir = workDir(dataDir);
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  const byKey = new Map();
  for (const name of names) {
    const m = LOCK_FILE_RE.exec(name);
    if (!m) continue;
    const lockKey = m[1].toLowerCase();
    let list = byKey.get(lockKey);
    if (!list) { list = []; byKey.set(lockKey, list); }
    list.push({ slot: Number(m[2]), file: path.join(dir, name) });
  }
  const keys = Array.from(byKey.keys());
  if (!keys.length) return;
  const offset = Math.floor(Math.random() * keys.length);
  for (let i = 0; i < Math.min(keys.length, 64); i++) {
    const slots = byKey.get(keys[(offset + i) % keys.length]);
    let allExpired = true;
    for (const entry of slots) {
      try {
        const stat = fs.lstatSync(entry.file);
        if (!stat.isFile() || !(stat.mtimeMs < now - DAY)) {
          allExpired = false;
          break;
        }
      } catch {
        allExpired = false;
        break;
      }
    }
    if (!allExpired) continue;
    slots.sort((a, b) => b.slot - a.slot);
    for (const entry of slots) discard(entry.file);
  }
}

function pendingCreates(dataDir) {
  const dir = intentDir(dataDir);
  let names;
  try { names = fs.readdirSync(dir); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const pending = [];
  for (const name of names) {
    const match = CREATE_INTENT_RE.exec(name);
    if (!match) continue;
    const file = path.join(dir, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 1024) continue;
      const raw = fs.readFileSync(file, 'utf8');
      const intent = raw && JSON.parse(raw);
      const durable = intent && intent.tag === match[3] && intent.sourceId === match[2] &&
        Number.isFinite(intent.createdAt) && /^[a-f0-9]{32}$/.test(intent.promptHash);
      const createdAt = durable ? intent.createdAt : stat.mtimeMs;
      if (Date.now() - Math.min(createdAt, stat.mtimeMs) > (durable ? DAY : CREATE_INTENT_TTL_MS)) {
        discard(file);
        continue;
      }
      pending.push({ file, key: match[1] + '-' + match[2], sourceId: match[2], tag: match[3],
        cid: match[4], createdAt, promptHash: durable ? intent.promptHash : null });
    } catch (err) {
      if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    }
  }
  return pending;
}

function matchesPrompt(steps, intent) {
  const prompt = core.singlePrompt(steps);
  return !!prompt && hash(prompt) === intent.promptHash;
}

function sameId(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

function isActiveSummaryStatus(status) {
  if (status === 2 || status === '2') return true;
  const upper = String(status ?? '').toUpperCase();
  return upper === 'CASCADE_RUN_STATUS_RUNNING' ||
    upper === 'CASCADE_RUN_STATUS_CANCELLING' ||
    upper === 'CASCADE_RUN_STATUS_CANCELING' ||
    upper === 'RUNNING' ||
    upper === 'CANCELLING' ||
    upper === 'CANCELING';
}

function isTerminalSummaryStatus(status) {
  if (status === 1 || status === '1') return true;
  const upper = String(status ?? '').toUpperCase();
  return /^CASCADE_RUN_STATUS_(?:IDLE|ERROR|FAILED|CANCELED|CANCELLED)$/.test(upper) ||
    /^(?:IDLE|ERROR|FAILED|CANCELED|CANCELLED)$/.test(upper);
}

function findSummaryById(summaries, cid) {
  if (!summaries || typeof summaries !== 'object') return null;
  if (Object.hasOwn(summaries, cid)) return summaries[cid];
  for (const [k, v] of Object.entries(summaries)) {
    if (sameId(k, cid)) return v;
  }
  return null;
}

// Re-read the entire temporary trajectory for every delete attempt. Relinquish
// ownership permanently on evidence of a different prompt or another user turn.
async function cleanupTemp(intent, cid, { env, callConv, callLs }, attempts = 2) {
  if (!intent.promptHash || !core.validId(cid) || cid.toLowerCase() === intent.sourceId) return false;
  const body = { conversationId: cid };
  const opts = { env, fresh: true, timeoutMs: 1000 };
  const sameHost = !env?.ANTIGRAVITY_LS_ADDRESS || !intent.key || intent.key.startsWith(hostKey(env) + '-');
  for (let i = 0; i < attempts; i++) {
    const got = await callConv('GetConversation', body, opts);
    const conv = got?.data?.conversation ?? got?.data;
    if (got?.reason === 'http_404' && intent.cid && sameHost) return true;
    if (!got?.ok || !sameId(conv?.id, cid) || !core.hasTag(conv, intent.tag) ||
        !/^RUN_STATE_(?:IDLE|CANCELED|CANCELLED|ERROR|FAILED)$/.test(conv.state?.runState)) return false;
    const index = await callLs('GetAllCascadeTrajectories', {}, opts);
    const info = index?.ok ? findSummaryById(index.data?.trajectorySummaries, cid) : null;
    const count = Number(info?.stepCount);
    if (!info || isActiveSummaryStatus(info.status) || !isTerminalSummaryStatus(info.status) ||
        !Number.isSafeInteger(count) || count < 1 || count > WINDOW) return false;
    const res = await callLs('GetCascadeTrajectorySteps', { cascadeId: cid, stepOffset: 0 }, opts);
    const steps = res?.data?.steps;
    if (!res?.ok || !Array.isArray(steps) || steps.length !== count) return false;
    if (steps.some(step => step?.status === 'CORTEX_STEP_STATUS_RUNNING')) return false;
    if (!matchesPrompt(steps, intent)) {
      discard(intent.file);
      return false;
    }
    const recheck = await callLs('GetAllCascadeTrajectories', {}, opts);
    const after = recheck?.ok ? findSummaryById(recheck.data?.trajectorySummaries, cid) : null;
    if (!after || Number(after.stepCount) !== count ||
        (info.trajectoryId && after.trajectoryId !== info.trajectoryId) ||
        isActiveSummaryStatus(after.status) || !isTerminalSummaryStatus(after.status)) return false;
    if ((await callConv('DeleteConversation', body, opts))?.ok) return true;
  }
  return false;
}

async function recoverOne(intent, cid, options) {
  if (!intent.promptHash || !core.validId(cid) || cid.toLowerCase() === intent.sourceId) return;
  const baseIntentFile = intent.cid && intent.file.endsWith('-' + intent.cid)
    ? intent.file.slice(0, -(intent.cid.length + 1))
    : intent.file;
  let handoffFile = intent.cid ? intent.file : null;
  if (!intent.cid && fs.existsSync(intent.file)) {
    handoffFile = intent.file + '-' + cid;
    try {
      const payload = { tag: intent.tag, sourceId: intent.sourceId, createdAt: intent.createdAt, promptHash: intent.promptHash };
      fs.writeFileSync(handoffFile, JSON.stringify(payload), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  const release = claim(workDir(options.dataDir), intent.key);
  if (!release) return; // The original job is still responsible for this conversation.
  try {
    const hasHandoff = Boolean(handoffFile && fs.existsSync(handoffFile));
    const targetFile = hasHandoff ? handoffFile : fs.existsSync(intent.file) ? intent.file : null;
    if (!targetFile) return;
    const targetIntent = targetFile === intent.file && intent.cid ? intent : { ...intent, cid, file: targetFile };
    if (await cleanupTemp(targetIntent, cid, options, 1)) {
      fs.writeFileSync(core.internalIdentityFile(options.dataDir, cid), '', { mode: 0o600 });
      discard(intent.file);
      if (handoffFile) discard(handoffFile);
      discard(baseIntentFile);
    } else if (!fs.existsSync(targetFile)) {
      discard(intent.file);
      if (handoffFile) discard(handoffFile);
      discard(baseIntentFile);
    } else if (hasHandoff && baseIntentFile !== handoffFile) {
      fs.writeFileSync(core.internalIdentityFile(options.dataDir, cid), '', { mode: 0o600 });
      discard(baseIntentFile);
    }
  } finally { release(); }
}

const recoveryLastAttempt = new Map();
const recoveryRetryTimers = new Map();
let recoveryAttemptSeq = 0;

function attemptKey(dataDir, tag) {
  return dataDir + '\0' + tag;
}

function clearRecoveryRetry(dataDir) {
  const existing = recoveryRetryTimers.get(dataDir);
  if (existing) {
    clearTimeout(existing);
    recoveryRetryTimers.delete(dataDir);
  }
}

function pruneRecoveryAttempts(dataDir, activeItems) {
  const activeKeys = new Set(activeItems.map(item => attemptKey(dataDir, item.tag)));
  const prefix = dataDir + '\0';
  for (const key of recoveryLastAttempt.keys()) {
    if (key.startsWith(prefix) && !activeKeys.has(key)) recoveryLastAttempt.delete(key);
  }
  while (recoveryLastAttempt.size > 1024) {
    const oldest = recoveryLastAttempt.keys().next().value;
    if (oldest === undefined) break;
    recoveryLastAttempt.delete(oldest);
  }
}

export async function recoverSmartRenameTemps({
  env = process.env,
  dataDir = core.resolveDataDir(env),
  callConv = callConversationService,
  callLs = callLanguageServer,
  retryDelayMs = (callConv === callConversationService && callLs === callLanguageServer) ? RECOVERY_RETRY_DELAY_MS : 0,
  maxRetries = RECOVERY_MAX_RETRIES,
  _retryAttempt = 0,
} = {}) {
  clearRecoveryRetry(dataDir);
  pruneRenameFiles(dataDir);
  if (!env.ANTIGRAVITY_LS_ADDRESS || !env.ANTIGRAVITY_CSRF_TOKEN) return;
  const myPrefix = hostKey(env) + '-';
  const allPending = pendingCreates(dataDir).filter(item => item.promptHash);
  pruneRecoveryAttempts(dataDir, allPending);
  allPending.sort((a, b) =>
    ((recoveryLastAttempt.get(attemptKey(dataDir, a.tag)) || 0) - (recoveryLastAttempt.get(attemptKey(dataDir, b.tag)) || 0)) ||
    (Number(b.key.startsWith(myPrefix)) - Number(a.key.startsWith(myPrefix))) ||
    (a.createdAt - b.createdAt)
  );
  const pending = allPending.slice(0, RECOVERY_BATCH_SIZE);
  if (!pending.length) return;
  const candidates = [];
  if (pending.some(item => !item.cid)) {
    const opts = { env, fresh: true, timeoutMs: 2000 };
    const [list, index] = await Promise.all([
      callConv('ListConversations', { pageSize: 100, includeArchived: false }, opts),
      callLs('GetAllCascadeTrajectories', {}, opts),
    ]);
    if (list?.ok && Array.isArray(list.data?.conversations)) {
      for (const conv of list.data.conversations) candidates.push([conv.id, conv]);
    }
    if (index?.ok) {
      for (const entry of Object.entries(index.data?.trajectorySummaries || {})) candidates.push(entry);
    }
  }
  for (const item of pending) {
    const key = attemptKey(dataDir, item.tag);
    recoveryLastAttempt.delete(key);
    recoveryLastAttempt.set(key, ++recoveryAttemptSeq);
    const cid = item.cid || candidates.find(([, record]) => core.hasTag(record, item.tag))?.[0];
    await recoverOne(item, cid, { env, dataDir, callConv, callLs }).catch(() => {});
  }
  const remaining = pendingCreates(dataDir).filter(item => item.promptHash);
  pruneRecoveryAttempts(dataDir, remaining);
  if (retryDelayMs > 0 && _retryAttempt < maxRetries && remaining.length > 0 &&
      (allPending.length > pending.length || remaining.some(item => item.key.startsWith(myPrefix)))) {
    const timer = setTimeout(() => {
      recoveryRetryTimers.delete(dataDir);
      if (!fs.existsSync(intentDir(dataDir))) return;
      void recoverSmartRenameTemps({
        env, dataDir, callConv, callLs, retryDelayMs, maxRetries, _retryAttempt: _retryAttempt + 1,
      }).catch(() => {});
    }, retryDelayMs);
    timer.unref?.();
    recoveryRetryTimers.set(dataDir, timer);
  }
}

// true = internal, false = unrelated, null = unresolved (never eligible for automatic writes).
export async function isInternalStop(event, {
  env = process.env, dataDir = core.resolveDataDir(env), callConv = callConversationService,
  callLs = callLanguageServer, waitMs = JOB_MS,
} = {}) {
  const cid = event?.conversationId ?? event?.conversation_id;
  if (!core.validId(cid)) return core.hasTag(event);
  const known = () => core.isInternalConversation(dataDir, cid);
  const pending = pendingCreates(dataDir);
  const canRead = env.ANTIGRAVITY_LS_ADDRESS && env.ANTIGRAVITY_CSRF_TOKEN;
  async function tagged(record) {
    const intent = pending.find(item => core.hasTag(record, item.tag) && item.sourceId !== cid.toLowerCase());
    if (!intent) return core.hasTag(record);
    fs.writeFileSync(core.internalIdentityFile(dataDir, cid), '', { mode: 0o600 });
    if (canRead) await recoverOne(intent, cid, { env, dataDir, callConv, callLs }).catch(() => {});
    return true;
  }
  if (await tagged(event) || known()) return true;
  const overlapping = pending.filter(item => !item.cid && item.sourceId !== cid.toLowerCase() &&
    (!env.ANTIGRAVITY_LS_ADDRESS || item.key.startsWith(hostKey(env) + '-')));
  if (!overlapping.length) return known();
  const deadline = overlapping.reduce((end, item) => Math.max(end, item.createdAt + JOB_MS), 0);
  const started = Date.now();
  const end = Math.min(started + waitMs, deadline);
  let pause = 50;
  do {
    if (canRead) {
      let got;
      try { got = await callConv('GetConversation', { conversationId: cid }, { env, fresh: true, timeoutMs: 1000 }); }
      catch { /* The create reply can still establish identity. */ }
      const conv = got?.data?.conversation ?? got?.data;
      if (got?.ok && conv?.id === cid) {
        if (await tagged(conv)) return true;
        // Old cleanup records must not block unrelated verified sessions for a day.
        if (started >= deadline) return known();
      }
    }
    if (!overlapping.some(item => fs.existsSync(item.file)) || known()) return known();
    if (Date.now() >= end) break;
    await delay(Math.min(pause, end - Date.now()));
    pause = Math.min(pause * 2, 1000);
  } while (true);
  return known() || null;
}

function successful(summary) {
  return summary?.status === 'CASCADE_RUN_STATUS_IDLE' && core.normalEnd(summary.latestExecutorTerminationReason);
}

function isIndexedSideQuestion(parent, id) {
  const ids = parent?.annotations?.sideQuestionCascadeIds;
  const titles = parent?.annotations?.sideQuestionTitles;
  if (Array.isArray(ids) && ids.some(entry => sameId(entry, id))) return true;
  if (titles && typeof titles === 'object') {
    for (const key of Object.keys(titles)) {
      if (sameId(key, id)) return true;
    }
  }
  return false;
}

export async function renameConversation({ conversationId: cid }, {
  env = process.env, dataDir = core.resolveDataDir(env), autoMode = null, stopTime = null,
  callConv = callConversationService, callLs = callLanguageServer, waitMs = JOB_MS, pollMs = 250,
  enabled = cdp.createWatcherEnabledReader(), menuEnabled = () => cdp.readConfig().smartRenameMenu !== false,
  ready = () => true, confirm = async () => {},
} = {}) {
  if (!core.validId(cid)) return { ok: false, reason: 'invalid_conversation_id' };
  if (!env.ANTIGRAVITY_LS_ADDRESS || !env.ANTIGRAVITY_CSRF_TOKEN) return { ok: false, reason: 'no_ls_env' };
  const end = Date.now() + waitMs;
  const dir = workDir(dataDir);
  let release, ownedId, intent, pending, cleanupFailed = false, sourceProbeDone = false, sourceNotFound = false, sideEffectStarted = false, result;
  const remaining = () => Math.max(0, end - Date.now());
  function checkSettings() {
    if (!ready()) fail('interrupted');
    if (!enabled() || (autoMode ? core.readConfig(dataDir).autoMode !== autoMode : !menuEnabled())) fail('disabled');
  }
  async function rpc(call, method, body, pendingCreate) {
    const timeoutMs = remaining();
    if (!timeoutMs) {
      if (pendingCreate) fs.rmSync(pendingCreate, { force: true });
      fail('timeout');
    }
    const r = await call(method, body, { env, timeoutMs, fresh: true });
    if (!r?.ok) {
      if (pendingCreate && /^(?:invalid_ls_address|no_ls_env|http_(?:400|401|403|404|405|422|429))$/.test(r?.reason)) {
        fs.rmSync(pendingCreate, { force: true });
      }
      if (!sideEffectStarted && !ready()) fail('interrupted');
      if (method === 'GetConversation' && body?.conversationId === cid && !sourceProbeDone && !sideEffectStarted && r?.reason === 'http_404') {
        sourceNotFound = true;
      }
      fail(r?.reason === 'timeout' ? 'timeout' : 'host_unavailable');
    }
    return r.data;
  }
  async function conversation(id) {
    const data = await rpc(callConv, 'GetConversation', { conversationId: id });
    const conv = data?.conversation ?? data;
    if (conv?.id !== id) fail('host_unavailable');
    return conv;
  }
  async function summary(id) {
    const data = await rpc(callLs, 'GetAllCascadeTrajectories', {});
    const summaries = data?.trajectorySummaries || {};
    const info = findSummaryById(summaries, id);
    if (autoMode && id === cid) {
      for (const [otherId, other] of Object.entries(summaries)) {
        if (!other || typeof other !== 'object') continue;
        if (isIndexedSideQuestion(other, id)) fail('subagent');
        if (sameId(other.trajectoryMetadata?.parentConversationId, id) &&
            !other.isSideQuestion && !isIndexedSideQuestion(info, otherId) &&
            (isActiveSummaryStatus(other.status) ||
              (other.status != null && other.status !== '' && !isTerminalSummaryStatus(other.status)))) {
          fail('subagent');
        }
      }
    }
    return info;
  }
  async function tail(id, info, { includeHead = false } = {}) {
    const count = Number(info?.stepCount);
    if (!Number.isSafeInteger(count) || count < 1) fail('empty_content');
    const offset = includeHead && count <= MANUAL_FULL_LIMIT ? 0 : Math.max(0, count - WINDOW);
    const data = await rpc(callLs, 'GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: offset });
    if (!Array.isArray(data?.steps) || data.steps.length !== count - offset) {
      if (id === ownedId) return []; // Idle status may precede publication of the final step.
      fail('trajectory_changed');
    }
    return data.steps;
  }
  function checkSource(conv, info) {
    if (core.isInternalConversation(dataDir, cid, conv, info)) fail('internal');
    if (autoMode) {
      if (notify.classifyNotificationSession(conv) !== 'main' || notify.classifyNotificationSession(info) !== 'main' ||
          core.unsafeForAuto(conv) || core.unsafeForAuto(info)) fail('subagent');
      if (conv.annotations?.title?.trim() || info?.annotations?.title?.trim()) fail('title_changed');
      if (conv.state?.runState !== 'RUN_STATE_IDLE' || !successful(info) || info.stepCount > WINDOW) fail('wrong_turn');
      const inputTime = core.parseTimestampMs(info.lastUserInputTime);
      if (!(inputTime > 0) || !Number.isFinite(stopTime) || inputTime > stopTime ||
          !Number.isSafeInteger(Number(info.stepCount)) || Number(info.stepCount) < 1) fail('wrong_turn');
      return [Number(info.stepCount), inputTime, info.trajectoryId].join('|');
    }
  }
  async function execute() {
    checkSettings();
    const key = hostKey(env) + '-' + cid.toLowerCase();
    const done = path.join(dir, 'auto-' + key);
    release = claim(dir, key);
    if (!release) fail('busy');
    if (autoMode && fs.existsSync(done)) fail('already_renamed');
    const source = await conversation(cid);
    sourceProbeDone = true;
    const originalTitle = source.annotations?.title ?? '';
    const info = await summary(cid);
    const turn = checkSource(source, info);
    const { digest, turns, completed } = core.summarize(await tail(cid, info, { includeHead: !autoMode }));
    if (!digest) fail('empty_content');
    if (autoMode && (!completed || 'turn' + turns !== autoMode)) fail('wrong_turn');
    await confirm(remaining());
    if (autoMode && checkSource(await conversation(cid), await summary(cid)) !== turn) fail('wrong_turn');
    checkSettings();
    sideEffectStarted = true;
    const tag = core.TEMP_TAG + '-' + randomUUID();
    fs.mkdirSync(intentDir(dataDir), { recursive: true, mode: 0o700 });
    pruneRenameFiles(dataDir);
    pending = path.join(intentDir(dataDir), 'creating-' + hostKey(env) + '-' + cid.toLowerCase() + '-' + tag);
    const prompt = core.promptFor(digest, core.readConfig(dataDir));
    intent = { tag, sourceId: cid.toLowerCase(), createdAt: Date.now(), promptHash: hash(prompt) };
    fs.writeFileSync(pending, JSON.stringify(intent), { flag: 'wx', mode: 0o600 });
    // An ambiguous create (lost response) leaves the intent for tag-based Stop filtering.
    const created = await rpc(callConv, 'CreateConversation', {
      model: 'flash_lite', tags: [core.TEMP_TAG, tag], prompt: [{ text: prompt }],
    }, pending);
    const tmp = created?.conversation;
    if (!core.validId(tmp?.id) || tmp.id.toLowerCase() === cid.toLowerCase()) fail('unverified_temp');
    // Creation identifies the CID even if an older host omits tags in its reply.
    const identified = core.hasTag(tmp, tag) ? tmp : await conversation(tmp.id);
    if (!core.hasTag(identified, tag)) fail('unverified_temp');
    ownedId = tmp.id;
    intent.cid = ownedId;
    intent.file = pending;
    fs.writeFileSync(core.internalIdentityFile(dataDir, ownedId), '', { mode: 0o600 });
    fs.renameSync(pending, pending + '-' + ownedId);
    intent.file = pending + '-' + ownedId;
    function verifyPrompt(steps) {
      if (matchesPrompt(steps, intent)) return;
      if (steps.length) {
        discard(intent.file);
        ownedId = null;
      }
      fail('unverified_temp');
    }
    let title, generatedCount;
    while (!title) {
      const conv = await conversation(ownedId);
      if (!core.hasTag(conv, tag)) { ownedId = null; fail('unverified_temp'); }
      if (/CANCEL/.test(conv.state?.runState)) fail('canceled');
      if (/ERROR|FAIL/.test(conv.state?.runState)) fail('generation_failed');
      if (conv.state?.runState === 'RUN_STATE_IDLE') {
        const terminal = await summary(ownedId);
        const status = [terminal?.status, terminal?.latestExecutorTerminationReason].join(' ');
        if (/CANCEL/.test(status)) fail('canceled');
        if (/ERROR|FAIL/.test(status)) fail('generation_failed');
        if (terminal?.status === 'CASCADE_RUN_STATUS_IDLE' && !successful(terminal)) fail('generation_failed');
        if (successful(terminal)) {
          if (!(terminal.stepCount > 0) || terminal.stepCount > WINDOW) fail('generation_failed');
          const steps = await tail(ownedId, terminal);
          if (core.hasToolCalls(steps)) fail('generation_failed');
          if (steps.length && !steps.some(step => step.status === 'CORTEX_STEP_STATUS_RUNNING')) {
            verifyPrompt(steps);
            generatedCount = steps.length;
            title = core.cleanGeneratedTitle(core.finalText(steps));
            if (!title) fail('generation_failed');
          }
        }
      }
      if (!title) await delay(Math.min(pollMs, remaining()));
    }
    const temp = await conversation(ownedId);
    const current = await summary(ownedId);
    if (!core.hasTag(temp, tag) || temp.state?.runState !== 'RUN_STATE_IDLE' || !successful(current) ||
        Number(current.stepCount) !== generatedCount) fail('unverified_temp');
    const final = await tail(ownedId, current);
    verifyPrompt(final);
    if (core.hasToolCalls(final) ||
        core.cleanGeneratedTitle(core.finalText(final)) !== title) fail('unverified_temp');
    const now = autoMode ? await summary(cid) : null;
    const latest = await conversation(cid);
    if ((latest.annotations?.title ?? '') !== originalTitle) fail('title_changed');
    if (autoMode && checkSource(latest, now) !== turn) fail('wrong_turn');
    checkSettings();
    await confirm(remaining());
    if (!autoMode) {
      const afterConfirm = await conversation(cid);
      if ((afterConfirm.annotations?.title ?? '') !== originalTitle) fail('title_changed');
    }
    checkSettings();
    await rpc(callLs, 'UpdateConversationAnnotations', { cascadeId: cid, annotations: { title }, mergeAnnotations: true });
    if (autoMode) {
      try { fs.writeFileSync(done, autoMode, { mode: 0o600 }); }
      catch { return { ok: true, title, dedupeFailed: true }; }
    }
    return { ok: true, title };
  }
  try { result = await execute(); }
  catch (err) {
    result = { ok: false, reason: err.code ? 'storage_unavailable' : err.message };
    if (sourceNotFound && result.reason === 'host_unavailable') result.sourceNotFound = true;
    if (result.reason === 'interrupted') result.sideEffectStarted = sideEffectStarted;
  }
  finally {
    let handoffHandled = false;
    try {
      if (ownedId) {
        cleanupFailed = !await cleanupTemp(intent, ownedId, { env, callConv, callLs });
        if (!cleanupFailed || !fs.existsSync(intent.file)) {
          discard(intent.file);
          discard(pending);
        }
      } else if (intent && !intent.cid) {
        const handoff = pendingCreates(dataDir).find(item => item.tag === intent.tag && item.cid);
        if (handoff) {
          handoffHandled = true;
          cleanupFailed = !await cleanupTemp(handoff, handoff.cid, { env, callConv, callLs });
          if (!cleanupFailed || fs.existsSync(handoff.file)) {
            fs.writeFileSync(core.internalIdentityFile(dataDir, handoff.cid), '', { mode: 0o600 });
          }
          if (!cleanupFailed || !fs.existsSync(handoff.file)) discard(handoff.file);
          discard(pending);
        }
      }
    } catch { cleanupFailed = true; }
    finally { release?.(); }
    if (!ownedId && intent && !intent.cid && !handoffHandled) {
      try {
        const late = pendingCreates(dataDir).find(item => item.tag === intent.tag && item.cid);
        if (late) await recoverOne(late, late.cid, { env, dataDir, callConv, callLs }).catch(() => {});
      } catch {}
    }
  }
  return cleanupFailed ? { ...result, cleanupFailed: true } : result;
}

// The SDK exposes POST callbacks without a document lifetime signal. Each write
// checkpoint therefore needs a fresh acknowledgement from the initiating window.
export function createManualRunHandler(rename = renameConversation) {
  const continuations = new Map();
  const active = new Set();
  return async function run(data) {
    const { conversationId, requestId } = data || {};
    const token = typeof requestId === 'string' ? requestId.replace(/^confirm-/, '') : '';
    if (!core.validId(conversationId) || !core.validId(token) || Object.keys(data).length !== 2) {
      return { ok: false, reason: 'invalid_request' };
    }
    const next = continuations.get(requestId);
    if (next) {
      if (next.cid !== conversationId) return { ok: false, reason: 'invalid_request' };
      continuations.delete(requestId);
      return new Promise(resolve => next.resume(resolve));
    }
    if (requestId.startsWith('confirm-')) return { ok: false, reason: 'expired' };
    if (active.has(requestId) || active.size >= 16) return { ok: false, reason: 'busy' };
    active.add(requestId);
    return new Promise(resolve => {
      let respond = resolve;
      const confirm = ms => new Promise((proceed, reject) => {
        const challenge = 'confirm-' + randomUUID();
        const timer = setTimeout(() => {
          continuations.delete(challenge);
          reject(new Error('timeout'));
        }, Math.min(ms, 3500));
        continuations.set(challenge, { cid: conversationId, resume(reply) {
          clearTimeout(timer);
          respond = reply;
          proceed();
        } });
        respond({ confirm: challenge });
      });
      rename({ conversationId }, { confirm }).then(result => respond(result), () => respond({ ok: false, reason: 'host_unavailable' }))
        .finally(() => active.delete(requestId));
    });
  };
}
