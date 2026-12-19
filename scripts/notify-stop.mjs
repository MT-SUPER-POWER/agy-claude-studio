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
import { callConversationService, callLanguageServer } from '../sidecars/studio/server/host-services.mjs';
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

const HOST_SESSION_LOOKUP_TIMEOUT_MS = 2500;

function sameId(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
}

function findSummaryById(summaries, cid) {
  if (!summaries || typeof summaries !== 'object') return null;
  if (Object.hasOwn(summaries, cid)) return summaries[cid];
  for (const [k, v] of Object.entries(summaries)) {
    if (sameId(k, cid)) return v;
  }
  return null;
}

function isIndexedSideQuestionInSummaries(summaries, cid) {
  if (!summaries || typeof summaries !== 'object' || !cid) return false;
  for (const summary of Object.values(summaries)) {
    if (!summary || typeof summary !== 'object') continue;
    const ids = summary.annotations?.sideQuestionCascadeIds;
    if (Array.isArray(ids) && ids.some((entry) => sameId(entry, cid))) return true;
    const titles = summary.annotations?.sideQuestionTitles;
    if (titles && typeof titles === 'object') {
      for (const key of Object.keys(titles)) {
        if (sameId(key, cid)) return true;
      }
    }
  }
  return false;
}

function extractConversationFromRpcData(data, cid) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const candidate = Object.hasOwn(data, 'conversation') ? data.conversation : data;
  if (!notifyCore.isValidHostConversationRecord(candidate, cid)) return null;
  return candidate;
}

export async function resolveHostSessionMetadata(conversationId, {
  env = process.env,
  callConv = callConversationService,
  callLs = callLanguageServer,
  timeoutMs = HOST_SESSION_LOOKUP_TIMEOUT_MS,
  refineChildKind = false,
} = {}) {
  const cid = typeof conversationId === 'string' ? conversationId.trim() : '';
  const empty = { available: false, complete: false, reason: '', conversation: null, trajectorySummary: null, isIndexedSideQuestion: false };
  if (!cid) return { ...empty, reason: 'no_conversation_id' };
  if (!String(env?.ANTIGRAVITY_LS_ADDRESS || '').trim() || !String(env?.ANTIGRAVITY_CSRF_TOKEN || '').trim()) {
    return { ...empty, reason: 'no_ls_env' };
  }

  const budgetMs = Math.max(200, Math.min(Number(timeoutMs) || HOST_SESSION_LOOKUP_TIMEOUT_MS, 5000));
  const deadline = Date.now() + budgetMs;
  const remaining = () => Math.max(0, deadline - Date.now());

  let conv = null;
  let convOk = false;
  let convReason = '';
  try {
    const got = await callConv('GetConversation', { conversationId: cid }, { env, fresh: true, timeoutMs: remaining() });
    if (got?.ok) {
      const candidate = extractConversationFromRpcData(got.data, cid);
      if (candidate) {
        conv = candidate;
        convOk = true;
      } else {
        convReason = 'invalid_response';
      }
    } else {
      convReason = String(got?.reason || 'rpc_failed');
    }
  } catch (err) {
    convReason = err?.name === 'AbortError' ? 'timeout' : 'rpc_error';
  }

  const convKind = conv ? notifyCore.sessionKindFromMetadata(conv, cid) : null;
  const convProvedChild =
    convKind === 'side_question' ||
    convKind === 'swarm' ||
    convKind === 'browser' ||
    (convKind === 'subagent' && !refineChildKind);
  if (convProvedChild) {
    return {
      available: true,
      complete: true,
      reason: '',
      conversation: conv,
      trajectorySummary: null,
      isIndexedSideQuestion: convKind === 'side_question',
    };
  }

  const fatalTransportFailure =
    !convOk &&
    convReason !== 'invalid_response' &&
    (convReason === 'no_ls_env' ||
      convReason === 'invalid_ls_address' ||
      convReason === 'timeout' ||
      (convReason && !convReason.startsWith('http_')));
  if (fatalTransportFailure || remaining() < 50) {
    const earlyComplete = convKind !== null;
    return {
      available: earlyComplete,
      complete: earlyComplete,
      reason: earlyComplete ? '' : (convReason || 'timeout'),
      conversation: conv,
      trajectorySummary: null,
      isIndexedSideQuestion: false,
    };
  }

  let trajectorySummary = null;
  let isIndexedSideQuestion = false;
  let lsOk = false;
  let lsReason = '';
  try {
    const index = await callLs('GetAllCascadeTrajectories', {}, { env, fresh: true, timeoutMs: remaining() });
    if (
      index?.ok &&
      index.data?.trajectorySummaries &&
      typeof index.data.trajectorySummaries === 'object' &&
      !Array.isArray(index.data.trajectorySummaries)
    ) {
      const summaries = index.data.trajectorySummaries;
      lsOk = true;
      const found = findSummaryById(summaries, cid);
      trajectorySummary = notifyCore.isValidHostTrajectorySummary(found) ? found : null;
      isIndexedSideQuestion = isIndexedSideQuestionInSummaries(summaries, cid);
    } else {
      lsReason = String(index?.reason || 'rpc_failed');
    }
  } catch (err) {
    lsReason = err?.name === 'AbortError' ? 'timeout' : 'rpc_error';
  }

  const hostKind = notifyCore.sessionKindFromHostMetadata(
    { conversation: conv, trajectorySummary, isIndexedSideQuestion },
    cid
  );
  const complete = hostKind !== null || (convOk && lsOk && Boolean(trajectorySummary));
  return {
    available: complete,
    complete,
    reason: complete ? '' : (lsReason || convReason || 'incomplete_hierarchy'),
    conversation: conv,
    trajectorySummary,
    isIndexedSideQuestion,
  };
}

export async function startNotification(payload, dataDir, nowMs, {
  env = process.env,
  callConv = callConversationService,
  callLs = callLanguageServer,
  timeoutMs = HOST_SESSION_LOOKUP_TIMEOUT_MS,
  deliver = null,
} = {}) {
  const cfg = notifyCore.readNotifyConfig(dataDir);
  if (!cfg.enabled || !notifyCore.isChannelConfigured(cfg)) return;

  const conversationId = String(payload.conversationId ?? payload.conversation_id ?? '').trim();
  const state = notifyCore.readNotifyState(dataDir);
  const priorIdle = conversationId ? notifyCore.getConvIdleBoundary(state, conversationId) : null;
  const summaryInfo = notifyCore.readTranscriptTailSummary(payload.transcriptPath ?? payload.transcript_path, {
    nowMs,
    conversationId,
    lastIdleAt: priorIdle,
  });

  const isFullyIdle = payload.fullyIdle === true || payload.fully_idle === true;
  const recordIdleIfNeeded = () => {
    if (isFullyIdle && conversationId && !summaryInfo.noNewActivity) {
      notifyCore.recordNotifyIdle(dataDir, conversationId, nowMs, summaryInfo.latestStepIndex);
    }
  };

  // Skip Host RPC when non-hierarchy filters already suppress this stop event.
  // When local duration is unknown (null), preCheck passes it through so any
  // opportunistic Host RPC metadata can still refine timing before final decision.
  const preCheck = notifyCore.shouldSendNotification(
    payload,
    { ...cfg, suppressChildNotifications: false },
    state,
    nowMs,
    summaryInfo.durationSec,
    summaryInfo
  );
  if (!preCheck.send) {
    // Still record confirmed idle boundaries for non-child sessions muted by
    // minDurationSec / cooldown / user_canceled / error_muted, while avoiding
    // unnecessary disk writes & lock contention for suppressed child sessions.
    const localKind = notifyCore.classifyNotificationSession(payload, summaryInfo, null);
    if (cfg.suppressChildNotifications === false || localKind === 'main') {
      recordIdleIfNeeded();
    }
    return;
  }

  const payloadKind = notifyCore.sessionKindFromMetadata(payload, conversationId);
  const transcriptKind = summaryInfo.sessionKind;
  const needsChildRefinement = cfg.suppressChildNotifications === false;
  const payloadResolved = payloadKind !== null && (!needsChildRefinement || payloadKind !== 'subagent');
  const transcriptResolved = transcriptKind !== 'main' && (!needsChildRefinement || transcriptKind !== 'subagent');
  const alreadyClassified = payloadResolved || transcriptResolved;

  let hostMetadata = null;
  if (!alreadyClassified && conversationId) {
    hostMetadata = await resolveHostSessionMetadata(conversationId, {
      env,
      callConv,
      callLs,
      timeoutMs,
      refineChildKind: needsChildRefinement,
    });
  }

  const resolvedSummary = notifyCore.resolveStopTiming(summaryInfo, {
    nowMs,
    lastIdleAt: priorIdle,
    hostUserMs: hostMetadata?.trajectorySummary?.lastUserInputTime ?? null,
  });

  // Re-read cooldown state after async Host RPC to close overlapping Stop races.
  const latestState = hostMetadata ? notifyCore.readNotifyState(dataDir) : state;
  const decision = notifyCore.evaluateStopNotification(payload, cfg, latestState, {
    nowMs,
    summaryInfo: resolvedSummary,
    hostMetadata,
  });
  if (decision.reason !== 'child_session') {
    recordIdleIfNeeded();
  }
  if (!decision.send) return;

  // Atomically check cooldown and claim send slot under the state lock so
  // concurrent Stop workers cannot both deliver notifications.
  const claim = notifyCore.tryClaimNotification(dataDir, {
    conversationId,
    nowMs,
    cooldownSec: cfg.cooldownSec,
    isError: decision.isError,
  });
  if (!claim?.claimed) return;

  const msg = notifyCore.buildNotificationMessage(payload, resolvedSummary, cfg, hostMetadata);

  if (typeof deliver === 'function') {
    await deliver({ dataDir, msg, decision, hostMetadata });
    return;
  }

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
