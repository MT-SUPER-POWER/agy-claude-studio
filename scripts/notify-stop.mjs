#!/usr/bin/env node
// Shared Stop dispatcher for mobile notifications and automatic conversation titles.
// The foreground hook hands off the event and acknowledges it. Host lookups and
// any wait for an internal conversation ID happen in the detached dispatcher.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import smart from '../src/smart-rename-core.js';
import { isInternalStop, renameConversation, pruneRenameFiles } from '../sidecars/studio/server/smart-rename.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PLUGIN_ROOT_DIR = resolve(__dirname, '..');
const notifyCore = require(join(PLUGIN_ROOT_DIR, 'src', 'notify-core.js'));

function readStdinWithTimeout(timeoutMs = 1500) {
  return new Promise((resolvePromise) => {
    if (process.stdin.isTTY) {
      resolvePromise('');
      return;
    }
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.removeAllListeners('data');
      process.stdin.removeAllListeners('end');
      process.stdin.removeAllListeners('error');
      try {
        process.stdin.pause();
      } catch {}
      resolvePromise(Buffer.concat(chunks).toString('utf8'));
    };

    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    process.stdin.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    try {
      process.stdin.resume();
    } catch {
      finish();
    }
  });
}

async function runDeliverWorker() {
  const payloadFile = String(process.env.AGY_NOTIFY_PAYLOAD_FILE || '').trim();
  try {
    let decoded = null;
    if (payloadFile) {
      decoded = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
    } else {
      const rawB64 = String(process.env.AGY_NOTIFY_PAYLOAD_B64 || '').trim();
      if (!rawB64) return;
      decoded = JSON.parse(Buffer.from(rawB64, 'base64').toString('utf8'));
    }
    const dataDir = decoded?.dataDir ? resolve(String(decoded.dataDir)) : notifyCore.resolveNotifyDataDir(process.env);
    const msg = decoded?.msg;
    if (!msg || typeof msg !== 'object') return;
    const cfg = notifyCore.readNotifyConfig(dataDir);
    if (!cfg.enabled || !notifyCore.isChannelConfigured(cfg)) return;
    await notifyCore.deliverNotification(cfg, msg, { timeoutMs: 8000 });
  } catch {
    // Never propagate errors from detached background delivery.
  } finally {
    if (payloadFile) {
      try {
        fs.unlinkSync(payloadFile);
      } catch {}
    }
  }
}

function startNotification(payload, dataDir, nowMs) {
  const cfg = notifyCore.readNotifyConfig(dataDir);
  if (!cfg.enabled || !notifyCore.isChannelConfigured(cfg)) return;

  const conversationId = payload.conversationId ?? payload.conversation_id;
  const summaryInfo = notifyCore.readTranscriptTailSummary(payload.transcriptPath ?? payload.transcript_path, {
    nowMs, conversationId,
  });
  const state = notifyCore.readNotifyState(dataDir);
  const decision = notifyCore.shouldSendNotification(
    payload,
    cfg,
    state,
    nowMs,
    summaryInfo.durationSec,
    summaryInfo.sessionKind
  );
  if (!decision.send) return;

  const msg = notifyCore.buildNotificationMessage(payload, summaryInfo, cfg);
  notifyCore.recordNotifySent(dataDir, conversationId, nowMs);

  fs.mkdirSync(dataDir, { recursive: true });
  const payloadFile = join(dataDir, `.notify-deliver-${process.pid}-${nowMs}-${Math.random().toString(36).slice(2, 8)}.json`);
  fs.writeFileSync(payloadFile, JSON.stringify({ dataDir, msg }), { encoding: 'utf8', mode: 0o600 });

  const child = spawn(process.execPath, [__filename, '--deliver'], {
    cwd: PLUGIN_ROOT_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      AGY_NOTIFY_PAYLOAD_FILE: payloadFile,
    },
  });
  child.on('error', () => {});
  child.unref();
}

function startAutoRename(event, dataDir, stopTime) {
  const { autoMode } = smart.readConfig(dataDir);
  if (autoMode === 'off' || !smart.isNormalStop(event)) return;
  const cid = event.conversationId ?? event.conversation_id;
  const child = spawn(process.execPath, [__filename, '--rename', cid, autoMode, String(stopTime)], {
    cwd: PLUGIN_ROOT_DIR, detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
}

export async function dispatchStop(event, dataDir, {
  internal = isInternalStop, notification = startNotification, autoRename = startAutoRename, stopTime = Date.now(),
} = {}) {
  const cid = event.conversationId ?? event.conversation_id;
  let status = null;
  try { status = await internal(event, { dataDir }); } catch {}
  if (status || smart.isInternalConversation(dataDir, cid, event)) return;
  const branches = status === false ? [notification, autoRename] : [notification];
  await Promise.allSettled(branches.map(branch =>
    Promise.resolve().then(() => branch(event, dataDir, stopTime))));
}

function handOffStop(event, dataDir) {
  const cid = event.conversationId ?? event.conversation_id;
  if (!smart.hasTag(event) && smart.isInternalConversation(dataDir, cid)) return;
  const cfg = notifyCore.readNotifyConfig(dataDir);
  const notifyEnabled = cfg.enabled && notifyCore.isChannelConfigured(cfg);
  const renameEnabled = smart.readConfig(dataDir).autoMode !== 'off' && smart.isNormalStop(event);
  if (!notifyEnabled && !renameEnabled && !smart.hasTag(event)) return;
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, '.notify-stop-' + randomUUID() + '.json');
  const discard = () => { try { fs.unlinkSync(file); } catch {} };
  try {
    fs.writeFileSync(file, JSON.stringify({ event, stopTime: Date.now() }), { mode: 0o600, flag: 'wx' });
    const child = spawn(process.execPath, [__filename, '--dispatch'], {
      cwd: PLUGIN_ROOT_DIR, detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, AGY_STUDIO_STOP_FILE: file },
    });
    child.on('error', discard);
    child.unref();
  } catch {
    discard();
  }
}

async function runDispatchWorker() {
  const dataDir = notifyCore.resolveNotifyDataDir(process.env);
  const file = process.env.AGY_STUDIO_STOP_FILE;
  if (!file || dirname(file) !== dataDir || !/^\.notify-stop-[0-9a-f-]{36}\.json$/i.test(basename(file))) return;
  delete process.env.AGY_STUDIO_STOP_FILE;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  } finally {
    try { fs.unlinkSync(file); } catch {}
  }
  if (payload?.event && Number.isFinite(payload.stopTime)) {
    pruneRenameFiles(dataDir);
    await dispatchStop(payload.event, dataDir, { stopTime: payload.stopTime });
  }
}

async function runAutoWorker() {
  const [, , , conversationId, autoMode, timestamp] = process.argv;
  if (!['turn1', 'turn2'].includes(autoMode) || !smart.validId(conversationId)) return;
  const dataDir = smart.resolveDataDir();
  const result = await renameConversation({ conversationId }, { dataDir, autoMode, stopTime: Number(timestamp) });
  // Store only the diagnostic code, never conversation text or credentials.
  const reason = result.cleanupFailed ? 'cleanup_failed' : result.dedupeFailed ? 'dedupe_failed' : result.reason;
  if (['cleanup_failed', 'dedupe_failed', 'no_ls_env', 'host_unavailable', 'timeout', 'unverified_temp', 'generation_failed'].includes(reason)) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(join(dataDir, 'smart-rename-last-error.json'),
      JSON.stringify({ reason, time: Date.now() }), { mode: 0o600 });
  }
}

async function runStopHook() {
  try {
    const rawStdin = await readStdinWithTimeout(1500);
    if (!rawStdin || !rawStdin.trim()) return;

    let payload = null;
    try {
      payload = JSON.parse(rawStdin);
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object') return;

    const dataDir = notifyCore.resolveNotifyDataDir(process.env);
    handOffStop(payload, dataDir);
  } catch {
    // Swallow all errors so Antigravity's Stop hook contract always succeeds.
  } finally {
    process.stdout.write('{}\n');
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(__filename)) {
  const workers = { '--deliver': runDeliverWorker, '--dispatch': runDispatchWorker, '--rename': runAutoWorker };
  const run = Object.hasOwn(workers, process.argv[2]) ? workers[process.argv[2]] : runStopHook;
  run().catch(() => {});
}
