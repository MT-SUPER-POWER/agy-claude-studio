// Inject Claude Studio (agy-claude-studio) into every open Antigravity window over CDP.
//
//   node inject.js            one-shot: inject now and exit
//   node inject.js --watch    daemon mode: auto-inject into new/reloaded windows
//                             and hot-reload style.css / *.js / config.json
//   node inject.js --launch   launch Antigravity with --remote-debugging-port=0
//                             (add --relaunch to restart a running instance without CDP)
//   node inject.js --managed  managed mode (equivalent to --launch --watch --exit-on-host-close):
//                             launch/attach Antigravity with CDP, watch windows, and exit when host closes
//   Options: --exit-on-host-close, --startup-grace <sec> (default 90s), --poll-ms <ms>, --replace
const fs = require('fs');
const path = require('path');
const cdpApi = require('./cdp');
// Eagerly pin sibling backend helpers at process startup so post-upgrade disk replacements
// can never trigger a first-time lazy require() of a mismatched generation.
let pinnedAiTranslateCore = null;
try {
  pinnedAiTranslateCore = require('./ai-translate-core.js');
} catch {}
let pinnedPeriodicSync = null;
try {
  pinnedPeriodicSync = require('./periodic-sync.js');
} catch {}
const {
  PID_FILE,
  CONFIG_FILE,
  SETTING_BINDING,
  STARTUP_GRACE_SECONDS,
} = cdpApi;

const MANAGED = process.argv.includes('--managed');
const LAUNCH = MANAGED || process.argv.includes('--launch');
const WATCH = MANAGED || process.argv.includes('--watch');
const RELAUNCH = process.argv.includes('--relaunch');
const REPLACE_EXISTING = process.argv.includes('--replace');
const SKIP_IF_RUNNING = process.argv.includes('--skip-if-running');
const EXIT_ON_HOST_CLOSE_FLAG = MANAGED || process.argv.includes('--exit-on-host-close');
const ROOT_DIR = path.resolve(__dirname, '..');
const LOG_FILE = path.join(ROOT_DIR, 'watch.log');

function parseIntArg(flag, envName) {
  const prefix = `${flag}=`;
  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    let raw = null;
    if (arg === flag && i + 1 < process.argv.length) {
      raw = process.argv[i + 1];
    } else if (arg.startsWith(prefix)) {
      raw = arg.slice(prefix.length);
    }
    if (raw !== null) {
      const n = parseInt(raw, 10);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  if (envName && process.env[envName]) {
    const n = parseInt(process.env[envName], 10);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

const PARENT_PID = parseIntArg('--parent-pid', 'AG_PARENT_PID');
const STARTUP_GRACE_SECONDS_VAL =
  parseIntArg('--startup-grace', 'AG_STARTUP_GRACE_SEC') || STARTUP_GRACE_SECONDS;
const POLL_INTERVAL_MS = Math.max(
  100,
  Math.min(10000, parseIntArg('--poll-ms', 'AG_WATCH_POLL_MS') || 2000)
);

function log(...args) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  try {
    console.log(line);
  } catch {}
  if (WATCH) {
    try {
      const stat = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE) : null;
      if (stat && stat.size > 1024 * 1024) {
        fs.writeFileSync(LOG_FILE, '');
      }
      fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`);
    } catch {}
  }
}

function shortTitle(page) {
  const t = page.title || page.url || page.id || 'unknown';
  return t.length > 60 ? t.slice(0, 57) + '...' : t;
}

// Track active thought-translation AbortControllers per CDP session so renderer timeouts,
// teardown, or session close immediately abort in-flight upstream requests in Node.
const activeThoughtTranslateControllers = new WeakMap();

function getSessionTranslateMap(session) {
  if (!session || typeof session !== 'object') return null;
  let map = activeThoughtTranslateControllers.get(session);
  if (!map) {
    map = new Map();
    activeThoughtTranslateControllers.set(session, map);
  }
  return map;
}

function cancelSessionThoughtTranslates(session, reason = 'session_closed') {
  const map = session && typeof session === 'object' ? activeThoughtTranslateControllers.get(session) : null;
  if (!map) return 0;
  let count = 0;
  for (const [reqId, rec] of Array.from(map.entries())) {
    map.delete(reqId);
    try {
      rec?.controller?.abort?.(reason);
      count += 1;
    } catch {}
  }
  return count;
}

async function handleCancelThoughtTranslateBinding(
  session,
  msg,
  trustedSource,
  executionContextId
) {
  const map = session && typeof session === 'object' ? activeThoughtTranslateControllers.get(session) : null;
  if (!map || map.size === 0) return 0;
  const requestId = typeof msg?.requestId === 'string' ? msg.requestId.slice(0, 100) : '';
  const cancelAll = msg?.all === true && !requestId;
  if (!requestId && !cancelAll) return 0;

  const callerToken = typeof trustedSource?.contextToken === 'function'
    ? trustedSource.contextToken(executionContextId)
    : null;
  let verifiedFallback = null;
  const isAuthorizedFor = async (rec) => {
    if (rec.contextToken && callerToken) {
      return rec.contextToken === callerToken;
    }
    if (verifiedFallback === null) {
      verifiedFallback = typeof trustedSource === 'function'
        ? Boolean(await trustedSource(executionContextId, true))
        : false;
    }
    return verifiedFallback;
  };

  let cancelled = 0;
  if (requestId) {
    const rec = map.get(requestId);
    if (!rec) return 0;
    if (!await isAuthorizedFor(rec)) return 0;
    map.delete(requestId);
    try {
      rec.controller.abort('client_cancelled');
      cancelled = 1;
    } catch {}
    return cancelled;
  }

  for (const [id, rec] of Array.from(map.entries())) {
    if (!await isAuthorizedFor(rec)) continue;
    map.delete(id);
    try {
      rec.controller.abort('client_cancelled');
      cancelled += 1;
    } catch {}
  }
  return cancelled;
}

// Both standalone --watch and the MCP watcher use this bridge. Provider settings stay in Node.
async function handleThoughtTranslateBinding(
  session,
  msg,
  trustedSource,
  executionContextId,
  host = cdpApi,
  { canContinue = null } = {}
) {
  const isAllowed = () => typeof canContinue !== 'function' || Boolean(canContinue());
  const requestId = String(msg.requestId || '').slice(0, 100);
  if (!requestId || !isAllowed()) return;
  const origin = await (host.captureBindingDocument || cdpApi.captureBindingDocument)(session, trustedSource, executionContextId);
  if (!origin || !origin.sameWorld() || !isAllowed()) return;
  const reply = async (fields) => {
    const expression = `typeof window.__agClaudeStudio?.onAiTranslateResult === 'function' && window.__agClaudeStudio.onAiTranslateResult?.(${JSON.stringify({ requestId, ...fields })})`;
    const result = await origin.evaluate(expression);
    return !!result && !result.exceptionDetails && result.result?.value !== false && await origin.current();
  };
  const sessionMap = getSessionTranslateMap(session);
  const controller = new AbortController();
  const contextToken = typeof trustedSource?.contextToken === 'function'
    ? trustedSource.contextToken(executionContextId)
    : null;
  let registered = false;
  try {
    const readCfg = typeof host.readConfigReadOnly === 'function' ? host.readConfigReadOnly : host.readConfig;
    const cfg = readCfg();
    if (!host.isThoughtTranslateAllowed(cfg)) return reply({ ok: false, error: 'thought_translate_disabled', errorCategory: 'cancelled' });
    if (!isAllowed()) return;
    if (!await reply({ ack: true })) return;
    if (!origin.sameWorld() || !isAllowed()) return;
    // Only accept translation input from the host. Ignore any renderer-supplied endpoint or key.
    const aiCore = pinnedAiTranslateCore || require('./ai-translate-core.js');
    const rawText = typeof msg.text === 'string' ? msg.text : '';
    const maxLen = Number(aiCore.MAX_TRANSLATE_TEXT_LEN) || 12000;
    const boundedText = rawText.length > maxLen + 1 ? rawText.slice(0, maxLen + 1) : rawText;
    const budget = typeof aiCore.computeTranslateTimeoutBudget === 'function'
      ? aiCore.computeTranslateTimeoutBudget(Math.min(rawText.length, maxLen))
      : { attemptTimeoutMs: 12000, totalTimeoutMs: 22000 };
    const normalizedScene = msg.scene === 'long'
      ? 'long'
      : msg.scene === 'thought-long'
        ? 'thought-long'
        : 'thought';

    if (sessionMap) {
      const prev = sessionMap.get(requestId);
      if (prev && prev.controller) {
        try { prev.controller.abort('superseded'); } catch {}
      }
      sessionMap.set(requestId, { controller, contextToken });
      registered = true;
    }

    const result = await aiCore.translateText({
      text: boundedText,
      originalLength: rawText.length,
      targetLang: typeof msg.targetLang === 'string' && msg.targetLang.trim()
        ? msg.targetLang.trim().slice(0, 32) : cfg.language || 'zh-CN',
      scene: normalizedScene,
      force: Boolean(msg.force),
      timeoutMs: budget.totalTimeoutMs,
      attemptTimeoutMs: budget.attemptTimeoutMs,
      signal: controller.signal,
      pluginDataDir: host.PLUGIN_DATA_DIR || host.STATE_DIR,
    });
    if (controller.signal.aborted || result?.cancelled || !origin.sameWorld() || !isAllowed()) return;
    const {
      ok, translatedText, provider, modelUsed, cached, latencyMs, fallbackReason,
      error, errorCategory, truncated, originalLength, translatedLength, chunkCount,
    } = result;
    await reply({
      ok, translatedText, provider, modelUsed, cached, latencyMs, fallbackReason,
      error, errorCategory, truncated, originalLength, translatedLength, chunkCount,
    });
  } catch {
    if (!controller.signal.aborted && origin.sameWorld() && isAllowed()) {
      await reply({ ok: false, error: 'translate_failed', errorCategory: 'unknown' });
    }
  } finally {
    if (registered && sessionMap) {
      const cur = sessionMap.get(requestId);
      if (cur && cur.controller === controller) {
        sessionMap.delete(requestId);
      }
    }
  }
}

async function injectOnce({ log: outLog = log, cdp = cdpApi, canCommit = null } = {}) {
  const isAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  if (!isAllowed()) {
    return { ok: false, aborted: true, reason: 'restart_required', port: null, injected: 0, skipped: 0 };
  }
  const enabled = cdp.createWatcherEnabledReader();
  if (!enabled()) {
    outLog('[*] 宿主已禁用 Claude Studio，跳过注入');
    return { port: null, injected: 0, skipped: 0 };
  }
  const ports = typeof cdp.readActivePorts === 'function' ? cdp.readActivePorts() : [cdp.readPort()].filter(Boolean);
  if (!ports.length) {
    const proc = cdp.detectAntigravityProcess();
    throw new Error(cdp.formatCdpUnavailableMessage({ running: proc.running, port: null }));
  }
  let port = null;
  let pages = null;
  for (const cand of ports) {
    if (!isAllowed()) {
      return { ok: false, aborted: true, reason: 'restart_required', port: null, injected: 0, skipped: 0 };
    }
    try {
      const list = await cdp.listPages(cand);
      port = cand;
      pages = list;
      if (pages.length > 0) break;
    } catch {}
  }
  if (!isAllowed()) {
    return { ok: false, aborted: true, reason: 'restart_required', port, injected: 0, skipped: 0 };
  }
  if (!pages) {
    const proc = cdp.detectAntigravityProcess();
    throw new Error(cdp.formatCdpUnavailableMessage({ running: proc.running, port: ports[0] }));
  }
  if (pages.length === 0) throw new Error('未找到 Antigravity 窗口页面');

  outLog(`[+] 调试端口 ${port}，发现 ${pages.length} 个窗口`);
  const expr = cdp.buildInjectExpression();
  let injected = 0;
  let skipped = 0;
  let failed = 0;
  let lastError = null;
  for (const page of pages) {
    if (!isAllowed()) {
      return { ok: false, aborted: true, reason: 'restart_required', port, injected, skipped };
    }
    let session;
    try {
      session = await cdp.CdpSession.connect(page.webSocketDebuggerUrl);
      if (!isAllowed()) {
        return { ok: false, aborted: true, reason: 'restart_required', port, injected, skipped };
      }
      if (!enabled()) break;
      await session.evaluate('delete globalThis.__agCsOverrideConfig');
      if (!isAllowed()) {
        return { ok: false, aborted: true, reason: 'restart_required', port, injected, skipped };
      }
      const res = await session.evaluate(expr);
      if (res && res.status === 'skipped-non-host') {
        skipped += 1;
        continue;
      }
      if (!res || (typeof res.status === 'string' && res.status.startsWith('error'))) {
        failed += 1;
        lastError = new Error(res?.error || res?.status || 'inject_failed');
        outLog(`[!] ${shortTitle(page)} 注入失败: ${lastError.message}`);
        continue;
      }
      injected += 1;
      outLog(`[✓] ${shortTitle(page)} (agy-claude-studio ${res.version} · 状态: ${res.status})`);
    } catch (err) {
      failed += 1;
      lastError = err;
      outLog(`[!] ${shortTitle(page)} 注入失败: ${err?.message || err}`);
    } finally {
      session?.close();
    }
  }
  if (failed > 0 && injected === 0) {
    throw lastError || new Error('inject_failed');
  }
  return failed > 0 ? { port, injected, skipped, failed } : { port, injected, skipped };
}

async function launchWithCdp({ autoRelaunchFromConfig = false } = {}) {
  const enabled = cdpApi.createWatcherEnabledReader();
  if (!enabled()) return;
  const autoRelaunchWithCdp =
    WATCH || autoRelaunchFromConfig ? cdpApi.readConfig().autoRelaunchWithCdp === true : false;
  const res = await cdpApi.ensureAntigravityWithCdp({
    port: 0,
    relaunch: RELAUNCH,
    autoRelaunchWithCdp,
  });
  if (res.action === 'already-cdp') {
    log(`[✓] Antigravity 已在调试端口 ${res.port} 运行 (${res.pagesCount} 个窗口)`);
    return;
  }
  if (res.action === 'waiting-cdp') {
    log(`[*] Antigravity 已携带调试参数启动 (PID: ${res.pids.join(', ')})，等待调试端口就绪...`);
    return;
  }
  if (res.action === 'relaunched') {
    log('[✓] 已重新启动 Antigravity（CDP 远程调试端口已开启）');
    return;
  }
  if (res.action === 'launched') {
    log('[✓] 已以 --remote-debugging-port=0 启动 Antigravity');
    return;
  }
  if (res.action === 'running-without-cdp') {
    throw new Error(
      `Antigravity 正在运行但未开启 CDP 端口（PID: ${res.pids.join(', ')}）。` +
        `请先完全退出 Antigravity，或运行 node src/inject.js --launch --relaunch 自动重启。`
    );
  }
  if (res.action === 'relaunch-failed') {
    throw new Error(`自动重启失败 (${res.reason})，请手动完全退出 Antigravity 后重试`);
  }
  throw new Error('未找到 Antigravity 可执行程序，请手动以 --remote-debugging-port=0 启动');
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function releasePidFile() {
  try {
    if (fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(PID_FILE);
    }
  } catch {}
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireLock(opts = {}) {
  const pidFile = opts.pidFile || PID_FILE;
  const targetDir = opts.targetDir || ROOT_DIR;
  const replaceExisting = opts.replaceExisting !== undefined ? opts.replaceExisting : REPLACE_EXISTING;
  const allowGracefulDuplicateExit = Boolean(opts.allowGracefulDuplicateExit);
  const duplicateWaitMs = Number.isInteger(opts.duplicateWaitMs) && opts.duplicateWaitMs >= 0 ? opts.duplicateWaitMs : 0;
  const killFn = typeof opts.killFn === 'function' ? opts.killFn : (p, sig) => process.kill(p, sig);
  const exitFn = typeof opts.exitFn === 'function' ? opts.exitFn : (code) => process.exit(code);
  const aliveCheck = (p) => {
    try {
      killFn(p, 0);
      return true;
    } catch (err) {
      return Boolean(err && err.code === 'EPERM');
    }
  };

  const decision = cdpApi.resolveExistingWatchPidAction(pidFile, targetDir, {
    selfPid: opts.selfPid,
    killFn,
    inspectFn: opts.inspectFn,
    platform: opts.platform,
  });

  if (decision.action === 'refuse') {
    const errMsg = `[!] 无法验证 .watch.pid 进程归属 (PID ${decision.pid})，出于安全策略拒绝终止或覆盖锁文件`;
    console.error(errMsg);
    return exitFn(1, { blocked: true, reason: decision.reason || 'unknown', pid: decision.pid });
  }

  if (decision.action === 'owned') {
    const pid = decision.pid;
    if (replaceExisting) {
      try {
        killFn(pid, 'SIGTERM');
      } catch {}
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && aliveCheck(pid)) {
        sleepSync(50);
      }
      if (aliveCheck(pid)) {
        try {
          killFn(pid, 'SIGKILL');
        } catch {}
      }
    } else if (allowGracefulDuplicateExit) {
      if (duplicateWaitMs > 0) {
        const deadline = Date.now() + duplicateWaitMs;
        while (Date.now() < deadline && aliveCheck(pid)) {
          sleepSync(100);
        }
      }
      if (aliveCheck(pid)) {
        log(`[*] 监听进程已在运行 (PID ${pid})，跳过重复启动`);
        return { acquired: false, duplicate: true, pid };
      }
      const reDecision = cdpApi.resolveExistingWatchPidAction(pidFile, targetDir, {
        selfPid: opts.selfPid,
        killFn,
        inspectFn: opts.inspectFn,
        platform: opts.platform,
      });
      if (reDecision.action === 'refuse') {
        const errMsg = `[!] 无法验证 .watch.pid 进程归属 (PID ${reDecision.pid})，出于安全策略拒绝终止或覆盖锁文件`;
        console.error(errMsg);
        return exitFn(1, { blocked: true, reason: reDecision.reason || 'unknown', pid: reDecision.pid });
      }
      if (reDecision.action === 'owned') {
        log(`[*] 监听进程已在运行 (PID ${reDecision.pid})，跳过重复启动`);
        return { acquired: false, duplicate: true, pid: reDecision.pid };
      }
    } else {
      console.error(`[!] 守护进程已在运行 (PID ${pid})。如需重启请先运行 node src/remove.js 或附加 --replace`);
      return exitFn(1, { blocked: true, reason: 'already-running', pid });
    }
  }

  // Only reached when action is 'write', 'clear' (dead/foreign/invalid), or 'owned' resolved via --replace / prior exit.
  cdpApi.writeFileAtomic(pidFile, String(opts.selfPid || process.pid));
  if (!opts.skipExitHook) {
    process.on('exit', releasePidFile);
  }
  return { acquired: true, replaced: decision.action === 'owned', priorStatus: decision.status };
}

function applyPageScripts(entry, options = {}) {
  // Attach, hot reload and config sync share the script IDs for this target.
  const next = (entry.pending || Promise.resolve()).then(() =>
    entry.retired || options.enabled?.() === false || options.canCommit?.() === false
      ? { status: 'paused' }
      : writePageScripts(entry, options));
  entry.pending = next.catch(() => {});
  return next;
}

const DRIFT_ALLOWED_READONLY_ACTIONS = new Set([
  'fileLinkAction',
  'usageCacheLoad',
  'listLocalConversations',
]);

function isDriftAllowedReadOnlyAction(action) {
  return typeof action === 'string' && DRIFT_ALLOWED_READONLY_ACTIONS.has(action);
}

function isEntryActiveForBinding(entry, { allowDriftReadOnly = false, stopped = false } = {}) {
  if (stopped || !entry || entry.session?.closed) return false;
  if (!entry.retired) return true;
  return Boolean(allowDriftReadOnly && entry.driftUnregistered && !entry.cleanup);
}

function retirePageScripts(entry) {
  entry.retired = true;
  entry.driftUnregistered = false;
  return entry.cleanup ||= removePageScripts(entry, { runRemoveExpression: true });
}

// Unregister previously registered OnNewDocument scripts (e.g. on cross-gen drift)
// WITHOUT running REMOVE_EXPRESSION, so a newly upgraded V2 UI on the page is never wiped.
function unregisterPageScripts(entry) {
  entry.retired = true;
  if (!entry.cleanup) entry.driftUnregistered = true;
  return entry.unregister ||= removePageScripts(entry, { runRemoveExpression: false });
}

function isScriptNotFoundError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return /script\s+not\s+found|no\s+script(?:\s+with\s+given\s+identifier|\s+for\s+identifier)?|invalid\s+script\s+identifier|unknown\s+script/.test(msg);
}

async function tryRemoveRegisteredScript(entry, identifier) {
  if (!identifier) return true;
  const clearTracked = () => {
    entry.staleScriptIds?.delete?.(identifier);
    if (entry.configScriptId === identifier) entry.configScriptId = null;
    if (entry.bootstrapScriptId === identifier) entry.bootstrapScriptId = null;
  };
  try {
    await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    clearTracked();
    return true;
  } catch (err) {
    if (isScriptNotFoundError(err)) {
      clearTracked();
      return true;
    }
    (entry.staleScriptIds ||= new Set()).add(identifier);
    return false;
  }
}

async function drainStaleScripts(entry) {
  if (!entry.staleScriptIds || entry.staleScriptIds.size === 0) return true;
  let allRemoved = true;
  for (const id of Array.from(entry.staleScriptIds)) {
    const ok = await tryRemoveRegisteredScript(entry, id);
    if (!ok) allRemoved = false;
  }
  return allRemoved;
}

async function removePageScripts(entry, { runRemoveExpression = true } = {}) {
  await entry.pending;
  const ids = new Set([entry.configScriptId, entry.bootstrapScriptId, ...(entry.staleScriptIds || [])].filter(Boolean));
  for (const identifier of ids) {
    await tryRemoveRegisteredScript(entry, identifier);
  }
  if (runRemoveExpression) {
    await entry.session.evaluate(cdpApi.REMOVE_EXPRESSION).catch(() => {});
  }
}

async function writePageScripts(entry, { expr, configExpr, refreshOnly = false, buildFreshExpr = null, canCommit = null } = {}) {
  const isCommittedAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  const wrapRegisteredBootstrap = (source) => `(()=>{const __agCsWaitForConfig=true;return ${source}})()`;
  const hasStaleScripts = () => Boolean(entry.staleScriptIds && entry.staleScriptIds.size > 0);

  const clearConfigScript = async () => {
    if (!entry.configScriptId) return true;
    return await tryRemoveRegisteredScript(entry, entry.configScriptId);
  };
  const clearBootstrapScript = async () => {
    if (!entry.bootstrapScriptId) return true;
    return await tryRemoveRegisteredScript(entry, entry.bootstrapScriptId);
  };

  if (!isCommittedAllowed()) return { status: 'paused' };

  if (refreshOnly && configExpr && entry.bootstrapScriptId) {
    const staleOk = await drainStaleScripts(entry);
    const oldCfgRemoved = await clearConfigScript();
    if (!isCommittedAllowed()) return { status: 'paused' };
    if (staleOk && oldCfgRemoved && !hasStaleScripts()) {
      try {
        const { identifier } = await entry.session.send('Page.addScriptToEvaluateOnNewDocument', {
          source: configExpr,
        });
        entry.configScriptId = identifier;
        if (!isCommittedAllowed()) {
          await clearConfigScript();
          return { status: 'paused' };
        }
        const fastRes = await entry.session.evaluate(configExpr);
        if (fastRes && fastRes.status === 'refreshed') return fastRes;
      } catch {
        // Fall through to full bootstrap recovery below.
      }
    }
  }

  await clearConfigScript();
  await clearBootstrapScript();
  await drainStaleScripts(entry);
  if (!isCommittedAllowed()) return { status: 'paused' };

  let effectiveExpr = expr;
  const registerBootstrap = async (source) => {
    await clearBootstrapScript();
    if (!isCommittedAllowed()) return false;
    const { identifier } = await entry.session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: wrapRegisteredBootstrap(source),
    });
    entry.bootstrapScriptId = identifier;
    return true;
  };

  if (!await registerBootstrap(effectiveExpr)) return { status: 'paused' };
  await drainStaleScripts(entry);
  if (!isCommittedAllowed()) {
    await clearBootstrapScript();
    return { status: 'paused' };
  }

  if (configExpr) {
    let configErr = null;
    try {
      const { identifier: cfgId } = await entry.session.send('Page.addScriptToEvaluateOnNewDocument', {
        source: configExpr,
      });
      entry.configScriptId = cfgId;
      if (!isCommittedAllowed()) {
        await clearConfigScript();
        await clearBootstrapScript();
        return { status: 'paused' };
      }
      // Apply latest config override before evaluating (possibly cached) full bootstrap expr.
      await entry.session.evaluate(configExpr);
    } catch (err) {
      configErr = err;
    }

    if (configErr) {
      await clearConfigScript();
      await drainStaleScripts(entry);
      if (!isCommittedAllowed()) {
        await clearBootstrapScript();
        return { status: 'paused' };
      }
      // Always rebuild a fresh full bootstrap whenever buildFreshExpr is provided,
      // even when refreshOnly is false (e.g., new-window attach with stale cached expr).
      if (typeof buildFreshExpr === 'function') {
        effectiveExpr = buildFreshExpr();
        if (!await registerBootstrap(effectiveExpr)) return { status: 'paused' };
        await drainStaleScripts(entry);
      } else if (refreshOnly) {
        await entry.session.evaluate('delete globalThis.__agCsOverrideConfig').catch(() => {});
        return {
          status: 'error',
          error: configErr && configErr.message ? configErr.message : String(configErr),
        };
      }
      if (hasStaleScripts() || entry.configScriptId) {
        await entry.session.evaluate('delete globalThis.__agCsOverrideConfig').catch(() => {});
        return {
          status: 'error',
          error: 'Failed to remove stale registered script during fallback',
        };
      }
      if (!isCommittedAllowed()) {
        await clearBootstrapScript();
        return { status: 'paused' };
      }
      try {
        await entry.session.evaluate('delete globalThis.__agCsOverrideConfig');
      } catch (clearErr) {
        return {
          status: 'error',
          error: clearErr && clearErr.message ? clearErr.message : String(clearErr),
        };
      }
      if (!isCommittedAllowed()) {
        await clearBootstrapScript();
        return { status: 'paused' };
      }
      return await entry.session.evaluate(effectiveExpr);
    }
  }

  if (hasStaleScripts() || (!configExpr && entry.configScriptId)) {
    if (configExpr === '') {
      await entry.session.evaluate('delete globalThis.__agCsOverrideConfig').catch(() => {});
    }
    return {
      status: 'error',
      error: 'Failed to remove stale registered script',
    };
  }

  if (!isCommittedAllowed()) {
    await clearConfigScript();
    await clearBootstrapScript();
    return { status: 'paused' };
  }

  if (configExpr === '') {
    try {
      await entry.session.evaluate('delete globalThis.__agCsOverrideConfig');
    } catch (clearErr) {
      return {
        status: 'error',
        error: clearErr && clearErr.message ? clearErr.message : String(clearErr),
      };
    }
    if (!isCommittedAllowed()) {
      await clearBootstrapScript();
      return { status: 'paused' };
    }
  }
  return await entry.session.evaluate(effectiveExpr);
}

async function watch({
  forceExitOnHostClose = false,
  startupGraceEnabled = false,
  allowGracefulDuplicateExit = false,
} = {}) {
  const lockRes = acquireLock({ allowGracefulDuplicateExit });
  if (!lockRes || !lockRes.acquired) return;
  try {
    fs.writeFileSync(LOG_FILE, '');
  } catch {}
  log(
    `[*] Claude Studio (agy-claude-studio) 守护模式启动 (PID ${process.pid})，每 ${POLL_INTERVAL_MS / 1000} 秒检查一次窗口`
  );

  const watchStartedAt = Date.now();
  const startupGraceMs = STARTUP_GRACE_SECONDS_VAL * 1000;
  const effectiveExitOnCloseFlag = EXIT_ON_HOST_CLOSE_FLAG || forceExitOnHostClose;

  const attached = new Map();
  const enabled = cdpApi.createWatcherEnabledReader();
  const generationGuard = cdpApi.createBackendGenerationGuard({
    rootDir: ROOT_DIR,
    configPath: CONFIG_FILE,
  });
  let driftLogged = false;
  let driftUnregisterStarted = false;
  function unregisterAttachedOnDrift() {
    if (driftUnregisterStarted) return;
    driftUnregisterStarted = true;
    const activeEntries = Array.from(attached.values()).filter((e) => e && e.session && !e.session.closed);
    if (activeEntries.length) {
      void Promise.allSettled(activeEntries.map((e) => unregisterPageScripts(e)));
    }
  }
  function checkGenerationDrift(changedFilename = '') {
    if (!generationGuard.checkDrift({ changedFilename })) return false;
    if (!driftLogged) {
      driftLogged = true;
      const st = generationGuard.getStatus();
      log(
        `[*] 检测到后端版本变更 (${st.reason || 'drift'})，已冻结旧守护进程的配置写入与自动重注入并注销旧版注册脚本，等待宿主重启`
      );
      unregisterAttachedOnDrift();
    }
    return true;
  }
  let currentConfig = cdpApi.readConfig();
  let currentCodeHash = cdpApi.computeHash(cdpApi.readRuntimeBundle());
  let currentCssHash = cdpApi.computeHash(cdpApi.readCss());
  let expr = cdpApi.buildInjectExpression(currentConfig);
  let configExpr = cdpApi.buildConfigScriptExpression(currentConfig, currentCodeHash);
  let shuttingDown = false;
  let tickTimer = null;
  let reloadTimer = null;
  let watcher = null;

  function closeAllSessions() {
    for (const entry of attached.values()) {
      if (entry && entry.session) {
        cancelSessionThoughtTranslates(entry.session, 'watcher_shutdown');
        try {
          entry.session.onClose = null;
          entry.session.close();
        } catch {}
      }
    }
    attached.clear();
  }

  function shutdown(code = 0, reason = '') {
    if (shuttingDown) return;
    shuttingDown = true;
    if (reason) log(`[*] 守护进程退出: ${reason}`);
    if (tickTimer) {
      clearTimeout(tickTimer);
      tickTimer = null;
    }
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    if (watcher) {
      try {
        watcher.close();
      } catch {}
      watcher = null;
    }
    closeAllSessions();
    releasePidFile();
    process.exit(code);
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    process.on(sig, () => shutdown(0, `收到信号 ${sig}`));
  }

  // Prevent orphan CPU spin when stdout/stderr pipe disconnects (e.g. ELECTRON_RUN_AS_NODE=1)
  for (const stream of [process.stdout, process.stderr]) {
    if (stream && typeof stream.on === 'function') {
      stream.on('error', (err) => {
        if (err && (err.code === 'EPIPE' || err.code === 'EOF' || err.code === 'ERR_STREAM_DESTROYED')) {
          shutdown(0);
        }
      });
    }
  }
  if ((PARENT_PID || process.env.ELECTRON_RUN_AS_NODE === '1') && process.stdin && !process.stdin.isTTY) {
    try {
      const st = fs.fstatSync(0);
      if (st.isFIFO() || st.isSocket()) {
        process.stdin.resume();
        process.stdin.on('end', () => shutdown(0, '标准输入管道已关闭'));
        process.stdin.on('close', () => shutdown(0, '标准输入管道已断开'));
      }
    } catch {}
  }

  async function apply(entry, opts = {}) {
    if (checkGenerationDrift()) {
      return { status: 'paused', reason: 'backend_drifted' };
    }
    const res = await applyPageScripts(entry, {
      expr,
      configExpr,
      enabled: () => !shuttingDown && !generationGuard.isDrifted() && enabled(),
      canCommit: () => !shuttingDown && !checkGenerationDrift(),
      refreshOnly: opts.refreshOnly,
      buildFreshExpr: () => {
        expr = cdpApi.buildInjectExpression(currentConfig);
        return expr;
      },
    });
    if (res && typeof res.status === 'string' && res.status.startsWith('error')) {
      throw new Error(res.error || res.status);
    }
    return res;
  }

  async function attach(page) {
    attached.set(page.id, null);
    try {
      const session = await cdpApi.CdpSession.connect(page.webSocketDebuggerUrl);
      const entry = { session, bootstrapScriptId: null, configScriptId: null };
      attached.set(page.id, entry);
      session.onClose = () => {
        cancelSessionThoughtTranslates(session, 'session_closed');
        attached.delete(page.id);
        log(`[-] 窗口已关闭: ${shortTitle(page)}`);
      };
      let periodicSyncInFlight = false;
      const trustedSource = cdpApi.trackBindingSource(session, page);
      await session.send('Page.enable');
      session.on('Runtime.bindingCalled', async ({ name, payload, executionContextId }) => {
        if (name !== SETTING_BINDING) return;
        try {
          const msg = JSON.parse(payload);
          const action = msg?.action;
          const allowDriftReadOnly = isDriftAllowedReadOnlyAction(action);
          const entryActive = () => isEntryActiveForBinding(entry, { allowDriftReadOnly, stopped: shuttingDown });
          if (!entryActive()) return;
          if (!allowDriftReadOnly && checkGenerationDrift()) return;
          if (msg?.action === 'translateText') {
            await handleThoughtTranslateBinding(session, msg, trustedSource, executionContextId, cdpApi, {
              canContinue: () => entryActive() && !checkGenerationDrift() && enabled(),
            });
            return;
          }
          if (msg?.action === 'cancelTranslateText') {
            await handleCancelThoughtTranslateBinding(session, msg, trustedSource, executionContextId);
            return;
          }
          if (action === 'fileLinkAction') {
            await cdpApi.handleFileMenuBinding({
              msg, session, executionContextId, trustedSource, enabled: () => entryActive() && enabled(),
            });
            return;
          }
          if (action === 'usageCacheLoad' || action === 'usageCacheSave' || action === 'listLocalConversations') {
            const isReadOnlyUsage = action === 'usageCacheLoad' || action === 'listLocalConversations';
            await cdpApi.handleUsageCacheBinding({
              msg, session, executionContextId, trustedSource,
              enabled: () => entryActive() && (isReadOnlyUsage || !checkGenerationDrift()) && enabled(),
              config: () => (isReadOnlyUsage ? cdpApi.readConfigReadOnly() : cdpApi.readConfig()),
            });
            return;
          }
          const origin = await cdpApi.captureBindingDocument(session, trustedSource, executionContextId, false);
          if (!origin?.sameWorld() || entry.retired || !enabled()) return;
          if (checkGenerationDrift()) return;
          if (msg && msg.action === 'syncPeriodicElements') {
            const requestId = String(msg.requestId || '');
            if (periodicSyncInFlight) return;
            periodicSyncInFlight = true;
            (async () => {
              try {
                const periodicSync = pinnedPeriodicSync || require('./periodic-sync.js');
                const dataDir = cdpApi.PLUGIN_DATA_DIR || cdpApi.STATE_DIR;
                const syncRes = await periodicSync.syncAndSavePeriodicElements({
                  pluginDataDir: dataDir,
                  timeoutMs: 25000,
                  canCommit: () => !shuttingDown && !checkGenerationDrift(),
                });
                if (checkGenerationDrift()) return;
                log(`[↻] AI Studio 元素周期表同步完成: ${syncRes.totalElements} 个元素`);
                configExpr = cdpApi.buildConfigScriptExpression(currentConfig, currentCodeHash);
                if (!configExpr) expr = cdpApi.buildInjectExpression(currentConfig);
                for (const item of attached.values()) {
                  if (item && !generationGuard.isDrifted()) await apply(item, { refreshOnly: true }).catch(() => {});
                }
                if (!session.closed) {
                  await origin
                    .evaluate(
                      `window.__agCsOnPeriodicSyncResult && window.__agCsOnPeriodicSyncResult(${JSON.stringify({
                        requestId,
                        ok: true,
                        totalElements: syncRes.totalElements,
                        symbols: syncRes.symbols,
                        newSymbols: syncRes.newSymbols,
                        updatedSymbols: syncRes.updatedSymbols,
                        syncedAt: syncRes.syncedAt,
                        override: syncRes.override,
                      })});`
                    )
                    .catch(() => {});
                }
              } catch (err) {
                log(`[!] AI Studio 元素同步失败: ${err?.message || err}`);
                if (!session.closed) {
                  await origin
                    .evaluate(
                      `window.__agCsOnPeriodicSyncResult && window.__agCsOnPeriodicSyncResult(${JSON.stringify({
                        requestId,
                        ok: false,
                        error: String(err?.message || err || 'sync_failed').slice(0, 180),
                      })});`
                    )
                    .catch(() => {});
                }
              } finally {
                periodicSyncInFlight = false;
              }
            })();
            return;
          }
          const { key, value } = msg;
          if (!generationGuard.canWriteConfig()) {
            log('[*] 已阻止跨版本配置写入，请重启 Antigravity 后重试');
            return;
          }
          if (cdpApi.updateConfigSetting(key, value)) {
            currentConfig = cdpApi.readConfig();
            log(`[⚙] 设置已保存: ${key} = ${JSON.stringify(value)}`);
          }
        } catch {}
      });
      await session.send('Runtime.enable');
      await session.send('Runtime.addBinding', { name: SETTING_BINDING });
      const res = await apply(entry);
      if (res.status === 'paused') {
        session.onClose = null;
        if (generationGuard.isDrifted()) {
          await unregisterPageScripts(entry);
        } else {
          await retirePageScripts(entry);
        }
        session.close();
        attached.delete(page.id);
        return;
      }
      hadAttachedWindow = true;
      log(`[✓] 已注入 agy-claude-studio: ${shortTitle(page)} (${res.status})`);
    } catch (err) {
      const entry = attached.get(page.id);
      if (entry) entry.session.close();
      attached.delete(page.id);
      log(`[!] 注入失败，稍后重试: ${shortTitle(page)} — ${err.message}`);
    }
  }

  let busy = false;
  let lastPort = null;
  let hadAttachedWindow = false;
  let consecutivePortFailures = 0;
  let noCdpRunningTicks = 0;
  let warnedNoCdpSig = '';
  let relaunchedPidSig = '';
  let lastRelaunchAt = 0;
  let cdpFlagCache = { pidSig: '', hasFlag: false };

  async function tick() {
    if (busy || shuttingDown) return;
    if (PARENT_PID && !isAlive(PARENT_PID)) {
      shutdown(0, `父进程 ${PARENT_PID} 已退出`);
      return;
    }
    busy = true;
    let nextDelayMs = POLL_INTERVAL_MS;
    try {
      const active = enabled();
      if (!active && attached.size) {
        await Promise.all([...attached.values()].filter(Boolean).map(retirePageScripts));
        closeAllSessions();
      }
      if (!active && !effectiveExitOnCloseFlag && !currentConfig.exitOnHostClose) return;
      const port = cdpApi.readPort();
      let pages = null;
      if (port) {
        try {
          pages = await cdpApi.listPages(port);
        } catch {
          pages = null;
        }
      }

      if (port && pages !== null) {
        consecutivePortFailures = 0;
        noCdpRunningTicks = 0;
        warnedNoCdpSig = '';
        cdpFlagCache = { pidSig: '', hasFlag: false };
        if (port !== lastPort) {
          closeAllSessions();
          log(`[+] 连接到调试端口 ${port}`);
          lastPort = port;
        }
        if (active && !checkGenerationDrift()) await Promise.all(pages.filter((p) => !attached.has(p.id)).map(attach));
      } else {
        consecutivePortFailures++;
        if (consecutivePortFailures >= 3 && (attached.size > 0 || lastPort !== null)) {
          closeAllSessions();
          lastPort = null;
        }

        const proc = process.env.AG_CDP_PORT ? { running: false, pids: [] } : cdpApi.detectAntigravityProcess();
        const shouldExitOnClose = effectiveExitOnCloseFlag || currentConfig.exitOnHostClose === true;
        if (shouldExitOnClose && hadAttachedWindow && attached.size === 0 && consecutivePortFailures >= 3 && !proc.running) {
          shutdown(0, 'Antigravity 宿主已关闭');
          return;
        }
        if (
          shouldExitOnClose &&
          startupGraceEnabled &&
          !hadAttachedWindow &&
          attached.size === 0 &&
          consecutivePortFailures >= 2 &&
          !proc.running &&
          Date.now() - watchStartedAt >= startupGraceMs
        ) {
          shutdown(0, `启动超过 ${STARTUP_GRACE_SECONDS_VAL} 秒仍未检测到 Antigravity CDP 端口`);
          return;
        }

        if (proc.running && active && enabled()) {
          noCdpRunningTicks++;
          const pidSig = proc.pids.slice().sort((a, b) => a - b).join(',');
          if (noCdpRunningTicks >= 3) {
            if (cdpFlagCache.pidSig !== pidSig) {
              cdpFlagCache = { pidSig, hasFlag: cdpApi.hasRemoteDebuggingFlag(proc.pids) };
            }
            if (cdpFlagCache.hasFlag) {
              if (warnedNoCdpSig !== `cdp:${pidSig}`) {
                warnedNoCdpSig = `cdp:${pidSig}`;
                log('[*] 检测到 Antigravity 已携带 --remote-debugging-port 参数，继续等待调试端口响应...');
              }
            } else {
              if (warnedNoCdpSig !== pidSig) {
                warnedNoCdpSig = pidSig;
                log(`[!] ${cdpApi.formatCdpUnavailableMessage({ running: true, port })}`);
                if (!currentConfig.autoRelaunchWithCdp) {
                  log('[*] 提示：可在 config.json 中设置 "autoRelaunchWithCdp": true 以启用自动温和重启接管');
                }
              }
              if (
                currentConfig.autoRelaunchWithCdp === true &&
                relaunchedPidSig !== pidSig &&
                Date.now() - lastRelaunchAt >= 60000
              ) {
                relaunchedPidSig = pidSig;
                lastRelaunchAt = Date.now();
                log('[↻] autoRelaunchWithCdp 已启用：正在温和重启 Antigravity 并附加 --remote-debugging-port=0 ...');
                const res = await cdpApi.relaunchAntigravityWithCdp({ port: 0 });
                if (res.relaunched) {
                  log('[✓] 已以 CDP 模式重启 Antigravity，等待窗口就绪...');
                  noCdpRunningTicks = 0;
                  cdpFlagCache = { pidSig: '', hasFlag: false };
                } else {
                  log(`[!] 自动重启未完成 (${res.reason})，请手动完全退出 Antigravity 后以 --remote-debugging-port=0 启动`);
                }
              }
            }
          }
        } else {
          noCdpRunningTicks = 0;
          warnedNoCdpSig = '';
          cdpFlagCache = { pidSig: '', hasFlag: false };
          if (consecutivePortFailures >= 3 && !(startupGraceEnabled && !hadAttachedWindow)) {
            nextDelayMs = Math.max(5000, POLL_INTERVAL_MS);
          }
        }
      }
    } finally {
      busy = false;
      if (!shuttingDown) {
        tickTimer = setTimeout(tick, nextDelayMs);
      }
    }
  }

  watcher = fs.watch(__dirname, { recursive: true }, (_, filename) => {
    if (!filename || !/\.(css|js|json)$/i.test(filename) || filename.startsWith('.')) return;
    if (checkGenerationDrift(filename)) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      if (shuttingDown || checkGenerationDrift(filename)) return;
      let refreshOnly = false;
      try {
        currentConfig = cdpApi.readConfig();
        const nextCodeHash = cdpApi.computeHash(cdpApi.readRuntimeBundle());
        const nextCssHash = cdpApi.computeHash(cdpApi.readCss());
        refreshOnly =
          Boolean(currentCodeHash) &&
          nextCodeHash === currentCodeHash &&
          nextCssHash === currentCssHash;
        currentCodeHash = nextCodeHash;
        currentCssHash = nextCssHash;
        configExpr = cdpApi.buildConfigScriptExpression(currentConfig, currentCodeHash);
        if (!configExpr) refreshOnly = false;
        if (!refreshOnly) expr = cdpApi.buildInjectExpression(currentConfig);
      } catch (err) {
        log(`[!] 读取文件失败: ${err.message}`);
        return;
      }
      if (shuttingDown || checkGenerationDrift(filename)) return;
      let n = 0;
      for (const entry of attached.values()) {
        if (!entry || shuttingDown || generationGuard.isDrifted()) continue;
        try {
          await apply(entry, { refreshOnly });
          n++;
        } catch (err) {
          log(`[!] 热更新窗口失败: ${err?.message || err}`);
        }
      }
      if (!shuttingDown && !generationGuard.isDrifted()) {
        log(`[↻] ${filename} 已变更，已热更新 ${n} 个窗口${refreshOnly ? '（轻量配置同步）' : ''}`);
      }
    }, 180);
  });

  if (WATCH) {
    process.on('uncaughtException', (err) => {
      log(`[!] 未捕获异常: ${err && err.stack ? err.stack : err}`);
    });
    process.on('unhandledRejection', (err) => {
      log(`[!] 未处理 Promise 拒绝: ${err && err.stack ? err.stack : err}`);
    });
  }

  await tick();
}

async function main() {
  if (LAUNCH && WATCH) {
    await launchWithCdp({ autoRelaunchFromConfig: true });
    await watch({
      forceExitOnHostClose: true,
      startupGraceEnabled: true,
      allowGracefulDuplicateExit: true,
    });
  } else if (LAUNCH) {
    await launchWithCdp({ autoRelaunchFromConfig: false });
  } else if (WATCH) {
    await watch({
      forceExitOnHostClose: false,
      startupGraceEnabled: EXIT_ON_HOST_CLOSE_FLAG,
      allowGracefulDuplicateExit: SKIP_IF_RUNNING,
    });
  } else {
    await injectOnce();
  }
}

module.exports = {
  acquireLock,
  applyPageScripts,
  retirePageScripts,
  unregisterPageScripts,
  isDriftAllowedReadOnlyAction,
  isEntryActiveForBinding,
  handleThoughtTranslateBinding,
  handleCancelThoughtTranslateBinding,
  cancelSessionThoughtTranslates,
  updateConfigSetting: cdpApi.updateConfigSetting,
  injectOnce,
  launchWithCdp,
  watch,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(`[✗] ${err.message}`);
    process.exit(1);
  });
}
