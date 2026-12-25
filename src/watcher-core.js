// Background CDP watcher controller for Claude Studio (agy-claude-studio).
const fs = require('fs');
const path = require('path');
const cdpMod = require('./cdp');
const {
  PID_FILE,
  LOCK_FILE,
  STATE_DIR: CDP_STATE_DIR,
  CONFIG_FILE: CDP_CONFIG_FILE,
  SETTING_BINDING,
  readConfig,
  readCss,
  readRuntimeBundle,
  computeHash,
  CdpSession,
  buildInjectExpression,
  buildConfigScriptExpression,
  REMOVE_EXPRESSION,
  createBackendGenerationGuard,
} = cdpMod;
const {
  applyPageScripts,
  retirePageScripts,
  unregisterPageScripts,
  isDriftAllowedReadOnlyAction,
  isEntryActiveForBinding,
  handleThoughtTranslateBinding,
  handleCancelThoughtTranslateBinding,
  cancelSessionThoughtTranslates,
} = require('./inject');
let pinnedPeriodicSync = null;
try {
  pinnedPeriodicSync = require('./periodic-sync.js');
} catch {}
const {
  createSafeLogger,
  createIdleHostTracker,
  startHostWatchdog,
  acquireWatcherLock,
} = require('./lifecycle');

const ROOT_DIR = path.resolve(__dirname, '..');
const STATE_DIR = (process.env.AGY_CLAUDE_STUDIO_STATE_DIR || process.env.AGY_CLAUDE_STYLE_STATE_DIR)
  ? path.resolve(process.env.AGY_CLAUDE_STUDIO_STATE_DIR || process.env.AGY_CLAUDE_STYLE_STATE_DIR)
  : CDP_STATE_DIR || ROOT_DIR;
const LOG_FILE = path.join(STATE_DIR, 'watch.log');

function shortTitle(page) {
  const t = (page && (page.title || page.url)) || '';
  return t.length > 60 ? t.slice(0, 57) + '...' : t;
}

async function resolveReachableTargets(options = {}) {
  const hostKind = options && typeof options.hostKind === 'string' ? options.hostKind.trim() : '';
  const ports = cdpMod.readActivePorts(hostKind && hostKind !== 'all' ? { hostKind } : undefined);
  if (!ports.length) return { targets: [], ports: [], pages: [] };
  const results = await Promise.all(
    ports.map(async (port) => {
      try {
        const pages = await cdpMod.listPages(port);
        return {
          port,
          pages: Array.isArray(pages) ? pages : [],
          reachable: true,
        };
      } catch {
        return { port, pages: [], reachable: false };
      }
    })
  );
  const targets = results
    .filter((r) => r.reachable)
    .map(({ port, pages }) => ({ port, pages }));
  const reachablePorts = targets.map((t) => t.port);
  const flatPages = [];
  for (const { port, pages } of targets) {
    for (const page of pages) {
      flatPages.push({
        port,
        targetKey: `${port}:${page.id}`,
        page,
      });
    }
  }
  return { targets, ports: reachablePorts, pages: flatPages };
}

async function resolveReachableTarget(options = {}) {
  const { targets } = await resolveReachableTargets(options);
  if (targets.length === 0) {
    const hostKind = options && typeof options.hostKind === 'string' ? options.hostKind.trim() : '';
    const ports = cdpMod.readActivePorts(hostKind && hostKind !== 'all' ? { hostKind } : undefined);
    return { port: ports.length > 0 ? ports[0] : null, pages: null };
  }
  const withPages = targets.find((t) => t.pages.length > 0);
  return withPages || targets[0];
}

async function removeInjectedUiFromReachablePages({ timeoutMs = 1200 } = {}) {
  const run = async () => {
    const { pages } = await resolveReachableTargets();
    if (!pages || pages.length === 0) return;
    await Promise.allSettled(
      pages.map(async ({ page }) => {
        const session = await CdpSession.connect(page.webSocketDebuggerUrl, 800);
        try {
          await session.evaluate(REMOVE_EXPRESSION);
        } finally {
          session.close();
        }
      })
    );
  };
  const timeout = new Promise((resolve) => {
    const t = setTimeout(resolve, Math.max(100, Number(timeoutMs) || 1200));
    if (typeof t.unref === 'function') t.unref();
  });
  await Promise.race([run().catch(() => {}), timeout]);
}

async function startWatchController(options = {}) {
  const {
    mode = 'cli',
    keepAlive = false,
    watchHostExit = true,
    maxIdleFailures = Number(process.env.AG_WATCH_MAX_IDLE_FAILURES) || 3,
    tickIntervalMs = 2000,
    backoffIntervalMs = 10000,
    parentPid = 0,
    watchStdin = false,
    installWatchdog = true,
    replaceExisting = false,
    preserveModes = [],
    enableConsole = true,
    logFile = LOG_FILE,
    lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS,
    updateConfigSetting = null,
    onExit = null,
  } = options;

  const resolvedStateDir = options.stateDir
    ? path.resolve(options.stateDir)
    : STATE_DIR;
  const pidFile = options.pidFile || path.join(resolvedStateDir, '.watch.pid');
  const lockFile = options.lockFile || path.join(resolvedStateDir, '.watch.lock.json');
  const resolvedLogFile = options.logFile !== undefined ? options.logFile : path.join(resolvedStateDir, 'watch.log');

  let stopPromise = null;
  let stopped = false;

  const logger = createSafeLogger({
    logFile: resolvedLogFile,
    enableConsole,
    onBrokenPipe: () => {
      void stop({ removeFromPages: false, exitCode: 0, reason: 'broken-pipe' });
    },
  });

  const lock = await acquireWatcherLock({
    pidFile,
    lockFile,
    mode,
    replaceExisting,
    preserveModes,
  });

  if (!lock.acquired) {
    const err = new Error(`守护进程已在运行 (PID ${lock.existingPid})。如需重启请先运行 node src/remove.js 或 npm run remove`);
    err.code = 'WATCHER_LOCKED';
    err.existingPid = lock.existingPid;
    err.existingMode = lock.existingMode || null;
    err.preserved = Boolean(lock.preserved);
    logger.dispose();
    throw err;
  }

  logger.resetLogFile();
  logger.log(
    `[*] Claude Studio (agy-claude-studio) 守护模式启动 (PID ${process.pid}, mode=${mode}${keepAlive ? ', keep-alive' : ''})，每 ${Math.round(tickIntervalMs / 1000)} 秒检查一次窗口`
  );

  const attached = new Map();
  const activePorts = new Set();
  const enabled = cdpMod.createWatcherEnabledReader(options.antigravityConfigPath);
  const generationGuard = options.generationGuard || createBackendGenerationGuard({
    rootDir: options.rootDir || ROOT_DIR,
    configPath: CDP_CONFIG_FILE,
  });
  let driftLogged = false;
  let driftUnregisterStarted = false;
  function unregisterAttachedOnDrift() {
    if (driftUnregisterStarted) return;
    driftUnregisterStarted = true;
    const activeEntries = Array.from(attached.values()).filter((e) => e && e.session && !e.session.closed);
    if (activeEntries.length) {
      for (const e of activeEntries) {
        cancelSessionThoughtTranslates(e.session, 'generation_drift');
      }
      void Promise.allSettled(activeEntries.map((e) => unregisterPageScripts(e)));
    }
  }
  function checkGenerationDrift(changedFilename = '') {
    if (!generationGuard.checkDrift({ changedFilename })) return false;
    if (!driftLogged) {
      driftLogged = true;
      const st = generationGuard.getStatus();
      logger.log(
        `[*] 检测到后端版本变更 (${st.reason || 'drift'})，已冻结旧守护进程的配置写入与自动重注入并注销旧版注册脚本，等待宿主重启`
      );
      unregisterAttachedOnDrift();
    }
    return true;
  }
  const skippedTargets = new Map();
  const idleTracker = createIdleHostTracker({ maxIdleFailures, keepAlive });
  let currentConfig = readConfig();
  let currentCodeHash = computeHash(readRuntimeBundle());
  let currentCssHash = computeHash(readCss());
  let expr = buildInjectExpression(currentConfig);
  let configExpr = buildConfigScriptExpression(currentConfig, currentCodeHash);
  let lastPort = null;
  let busy = false;
  let tickTimer = null;
  let reloadTimer = null;
  let fsWatcher = null;
  let configWatcher = null;
  let watchdog = null;
  let detachErrorGuards = null;

  function clearAttachedSessions() {
    for (const entry of attached.values()) {
      if (entry && entry.session) {
        cancelSessionThoughtTranslates(entry.session, 'watcher_shutdown');
        entry.session.onClose = null;
        entry.session.close();
      }
    }
    attached.clear();
    skippedTargets.clear();
  }

  async function apply(entry, { refreshOnly = false } = {}) {
    if (checkGenerationDrift()) {
      return { status: 'paused', reason: 'backend_drifted' };
    }
    const res = await applyPageScripts(entry, {
      expr,
      configExpr,
      refreshOnly,
      enabled: () => !stopped && !generationGuard.isDrifted() && enabled(),
      canCommit: () => !stopped && !checkGenerationDrift(),
      buildFreshExpr: () => {
        expr = cdpMod.buildInjectExpression(currentConfig);
        return expr;
      },
    });
    if (res && typeof res.status === 'string' && res.status.startsWith('error')) {
      throw new Error(res.error || res.status);
    }
    return res;
  }

  async function attach(page, { port = null, targetKey = null } = {}) {
    if (stopped) return;
    const key = targetKey || (port != null ? `${port}:${page.id}` : String(page.id));
    attached.set(key, null);
    try {
      const session = await CdpSession.connect(page.webSocketDebuggerUrl);
      if (stopped) {
        session.close();
        attached.delete(key);
        return;
      }
      const entry = { session, bootstrapScriptId: null, configScriptId: null, page, port, targetKey: key };
      attached.set(key, entry);

      session.onClose = () => {
        cancelSessionThoughtTranslates(session, 'session_closed');
        attached.delete(key);
        if (!stopped) {
          logger.log(`[-] 窗口已关闭: ${shortTitle(page)}`);
        }
      };

      let periodicSyncInFlight = false;
      const trustedSource = cdpMod.trackBindingSource(session, page);
      await session.send('Page.enable');
      session.on('Runtime.bindingCalled', async ({ name, payload, executionContextId }) => {
        if (name !== SETTING_BINDING) return;
        try {
          const msg = JSON.parse(payload);
          const action = msg?.action;
          const allowDriftReadOnly = isDriftAllowedReadOnlyAction(action);
          const entryActive = () => isEntryActiveForBinding(entry, { allowDriftReadOnly, stopped });
          if (!entryActive()) return;
          if (!allowDriftReadOnly && checkGenerationDrift()) return;
          if (msg?.action === 'translateText') {
            await handleThoughtTranslateBinding(session, msg, trustedSource, executionContextId, cdpMod, {
              canContinue: () => entryActive() && !checkGenerationDrift() && enabled(),
            });
            return;
          }
          if (msg?.action === 'cancelTranslateText') {
            await handleCancelThoughtTranslateBinding(session, msg, trustedSource, executionContextId);
            return;
          }
          if (action === 'fileLinkAction') {
            await cdpMod.handleFileMenuBinding({
              msg, session, executionContextId, trustedSource, enabled: () => entryActive() && enabled(),
            });
            return;
          }
          if (action === 'usageCacheLoad' || action === 'usageCacheSave' || action === 'listLocalConversations') {
            const isReadOnlyUsage = action === 'usageCacheLoad' || action === 'listLocalConversations';
            await cdpMod.handleUsageCacheBinding({
              msg, session, executionContextId, trustedSource,
              enabled: () => entryActive() && (isReadOnlyUsage || !checkGenerationDrift()) && enabled(),
              config: () => (isReadOnlyUsage ? cdpMod.readConfigReadOnly() : cdpMod.readConfig()),
            });
            return;
          }
          const origin = await cdpMod.captureBindingDocument(session, trustedSource, executionContextId, false);
          if (!origin?.sameWorld() || entry.retired || !enabled()) return;
          if (checkGenerationDrift()) {
            return;
          }
          if (msg && msg.action === 'syncPeriodicElements') {
            const requestId = String(msg.requestId || '');
            if (periodicSyncInFlight) {
              session
                .evaluate(
                  `window.__agCsOnPeriodicSyncResult && window.__agCsOnPeriodicSyncResult(${JSON.stringify({
                    requestId,
                    ok: false,
                    error: 'already_running',
                  })});`
                )
                .catch(() => {});
              return;
            }
            periodicSyncInFlight = true;
            (async () => {
              try {
                const periodicSync = pinnedPeriodicSync || require('./periodic-sync.js');
                const dataDir = cdpMod.PLUGIN_DATA_DIR || cdpMod.STATE_DIR;
                const syncRes = await periodicSync.syncAndSavePeriodicElements({
                  pluginDataDir: dataDir,
                  timeoutMs: 25000,
                  canCommit: () => !stopped && !checkGenerationDrift(),
                });
                if (checkGenerationDrift()) return;
                logger.log(
                  `[↻] AI Studio 元素周期表同步完成: ${syncRes.totalElements} 个元素` +
                    (syncRes.newSymbols.length ? ` (新增: ${syncRes.newSymbols.join(', ')})` : '')
                );
                triggerHotReload(periodicSync.PERIODIC_OVERRIDE_FILENAME);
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
                logger.log(`[!] AI Studio 元素同步失败: ${err?.message || err}`);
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
          if (typeof updateConfigSetting !== 'function') return;
          if (!generationGuard.canWriteConfig()) {
            logger.log('[*] 已阻止跨版本配置写入，请重启 Antigravity 后重试');
            return;
          }
          const { key, value } = msg;
          if (updateConfigSetting(key, value)) {
            logger.log(`[⚙] 设置已保存: ${key} = ${JSON.stringify(value)}`);
          }
        } catch {}
      });
      await session.send('Runtime.enable');
      await session.send('Runtime.addBinding', { name: SETTING_BINDING });
      const res = await apply(entry);
      if (res.status === 'paused') {
        // stop() may already be retiring this session; let that cleanup finish.
        if (!stopped) {
          session.onClose = null;
          if (generationGuard.isDrifted()) {
            await unregisterPageScripts(entry);
          } else {
            await retirePageScripts(entry);
          }
          session.close();
          attached.delete(key);
        }
        return;
      }
      if (res && res.status === 'skipped-non-host') {
        for (const id of [entry.configScriptId, entry.bootstrapScriptId]) {
          if (!id) continue;
          await session
            .send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id })
            .catch(() => {});
        }
        session.onClose = null;
        session.close();
        attached.delete(key);
        skippedTargets.set(key, page.url || '');
        return;
      }
      idleTracker.markAttached();
      logger.log(`[✓] 已注入 agy-claude-studio: ${shortTitle(page)} (${res.status})`);
    } catch (err) {
      const entry = attached.get(key);
      if (entry && entry.session) {
        entry.session.onClose = null;
        entry.session.close();
      }
      attached.delete(key);
      if (!stopped) {
        logger.log(`[!] 注入失败，稍后重试: ${shortTitle(page)} — ${err.message}`);
      }
    }
  }

  async function removeInjectedUiBestEffort() {
    const activeEntries = Array.from(attached.values()).filter((e) => e && e.session && !e.session.closed);
    if (activeEntries.length) {
      // Commands have their own CDP deadlines. Don't close a live session under
      // an in-flight refresh before its registrations and mounted UI are removed.
      await Promise.allSettled(activeEntries.map(retirePageScripts));
    } else {
      await removeInjectedUiFromReachablePages({ timeoutMs: 1200 });
    }
  }

  async function stop({ removeFromPages = false, exitCode = 0, reason = 'stop' } = {}) {
    if (stopPromise) return stopPromise;
    stopped = true;
    stopPromise = (async () => {
      if (tickTimer) {
        clearTimeout(tickTimer);
        tickTimer = null;
      }
      if (reloadTimer) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
      }
      if (fsWatcher) {
        try {
          fsWatcher.close();
        } catch {}
        fsWatcher = null;
      }
      if (configWatcher) {
        try {
          configWatcher.close();
        } catch {}
        configWatcher = null;
      }
      if (watchdog) {
        watchdog.stop();
        watchdog = null;
      }
      if (detachErrorGuards) {
        detachErrorGuards();
        detachErrorGuards = null;
      }
      if (removeFromPages) {
        await removeInjectedUiBestEffort();
      }
      clearAttachedSessions();
      lock.release();
      logger.dispose();
      await new Promise((r) => setTimeout(r, 25));
      if (typeof onExit === 'function') {
        await onExit(exitCode, reason);
      }
    })();
    return stopPromise;
  }

  async function tick() {
    if (stopped || busy) return;
    busy = true;
    try {
      const active = enabled();
      if (!active && attached.size) {
        await Promise.all([...attached.values()].filter(Boolean).map(retirePageScripts));
        clearAttachedSessions();
      }
      if (!active && !watchHostExit) return;
      const { ports: reachablePorts, pages: flatPages } = await resolveReachableTargets();
      if (stopped) return;

      if (!reachablePorts || reachablePorts.length === 0) {
        if (attached.size > 0) {
          clearAttachedSessions();
        }
        idleTracker.recordTick({ reachable: false, pageCount: 0, attachedCount: attached.size });
        if (watchHostExit && idleTracker.shouldExit()) {
          logger.log('[✓] 检测到 Antigravity 已关闭，守护进程自动退出');
          await stop({ removeFromPages: false, exitCode: 0, reason: 'host-closed' });
          return;
        }
        if (idleTracker.shouldBackoff()) {
          activePorts.clear();
          lastPort = null;
        }
        return;
      }

      const reachablePortSet = new Set(reachablePorts);
      for (const [key, entry] of attached.entries()) {
        if (entry && entry.port != null && !reachablePortSet.has(entry.port)) {
          if (entry.session) {
            entry.session.onClose = null;
            entry.session.close();
          }
          attached.delete(key);
        }
      }
      for (const port of Array.from(activePorts)) {
        if (!reachablePortSet.has(port)) {
          activePorts.delete(port);
        }
      }
      for (const port of reachablePorts) {
        if (!activePorts.has(port)) {
          logger.log(`[+] 连接到调试端口 ${port}`);
          activePorts.add(port);
        }
      }
      lastPort = reachablePorts[0] ?? null;

      const activePageUrls = new Map(flatPages.map(({ targetKey, page }) => [targetKey, page.url || '']));
      for (const [key, prevUrl] of skippedTargets.entries()) {
        if (!activePageUrls.has(key) || activePageUrls.get(key) !== prevUrl) {
          skippedTargets.delete(key);
        }
      }

      if (active && !checkGenerationDrift()) {
        await Promise.all(
          flatPages
            .filter(({ targetKey }) => !attached.has(targetKey) && !skippedTargets.has(targetKey))
            .map(({ port, targetKey, page }) => attach(page, { port, targetKey }))
        );
      }

      idleTracker.recordTick({
        reachable: true,
        pageCount: flatPages.length,
        attachedCount: attached.size,
      });

      if (watchHostExit && idleTracker.shouldExit()) {
        logger.log('[✓] 检测到 Antigravity 窗口全部关闭，守护进程自动退出');
        await stop({ removeFromPages: false, exitCode: 0, reason: 'host-closed' });
        return;
      }
    } finally {
      busy = false;
    }
  }

  function scheduleNextTick() {
    if (stopped) return;
    const delay = idleTracker.shouldBackoff() ? backoffIntervalMs : tickIntervalMs;
    tickTimer = setTimeout(async () => {
      tickTimer = null;
      try {
        await tick();
      } catch (err) {
        if (!stopped) logger.log(`[!] 轮询异常: ${err.message}`);
      }
      scheduleNextTick();
    }, delay);
  }

  function triggerHotReload(filename) {
    if (stopped) return;
    if (checkGenerationDrift(filename)) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      if (stopped) return;
      if (checkGenerationDrift(filename)) return;
      const baseChanged = path.basename(String(filename || '')).toLowerCase();
      const isConfigOnly =
        baseChanged === path.basename(CDP_CONFIG_FILE).toLowerCase() ||
        baseChanged === 'periodic-override.json';
      let refreshOnly = false;
      try {
        currentConfig = cdpMod.readConfig();
        if (isConfigOnly) {
          const nextCodeHash = cdpMod.computeHash(cdpMod.readRuntimeBundle());
          const nextCssHash = cdpMod.computeHash(cdpMod.readCss());
          if (nextCodeHash === currentCodeHash && nextCssHash === currentCssHash) {
            configExpr = cdpMod.buildConfigScriptExpression(currentConfig, currentCodeHash);
            refreshOnly = Boolean(configExpr);
            if (!refreshOnly) expr = cdpMod.buildInjectExpression(currentConfig);
          } else {
            currentCodeHash = nextCodeHash;
            currentCssHash = nextCssHash;
            expr = cdpMod.buildInjectExpression(currentConfig);
            configExpr = cdpMod.buildConfigScriptExpression(currentConfig, currentCodeHash);
          }
        } else {
          currentCodeHash = cdpMod.computeHash(cdpMod.readRuntimeBundle());
          currentCssHash = cdpMod.computeHash(cdpMod.readCss());
          expr = cdpMod.buildInjectExpression(currentConfig);
          configExpr = cdpMod.buildConfigScriptExpression(currentConfig, currentCodeHash);
        }
      } catch (err) {
        logger.log(`[!] 读取文件失败: ${err.message}`);
        return;
      }
      if (checkGenerationDrift(filename)) return;
      let n = 0;
      for (const entry of attached.values()) {
        if (!entry || stopped || generationGuard.isDrifted()) continue;
        try {
          await apply(entry, { refreshOnly });
          n++;
        } catch (err) {
          logger.log(`[!] 热更新窗口失败: ${err?.message || err}`);
        }
      }
      if (!stopped && !generationGuard.isDrifted()) {
        logger.log(`[↻] ${filename} 已变更，已${refreshOnly ? '轻量刷新' : '热更新'} ${n} 个窗口`);
      }
    }, 180);
    if (typeof reloadTimer.unref === 'function') reloadTimer.unref();
  }

  try {
    fsWatcher = fs.watch(__dirname, { recursive: true }, (_, filename) => {
      if (stopped || !filename) return;
      if (filename.startsWith('.')) return;
      if (!/\.(css|js|json)$/i.test(filename)) return;
      if (/^(?:package|plugin|mcp_config)\.json$/i.test(filename)) return;
      triggerHotReload(filename);
    });
    if (typeof fsWatcher.unref === 'function') fsWatcher.unref();
  } catch {}

  try {
    const configDir = path.dirname(CDP_CONFIG_FILE);
    const configBase = path.basename(CDP_CONFIG_FILE).toLowerCase();
    if (path.resolve(configDir) !== path.resolve(__dirname)) {
      fs.mkdirSync(configDir, { recursive: true });
      configWatcher = fs.watch(configDir, (_, filename) => {
        if (stopped || !filename) return;
        const base = path.basename(filename).toLowerCase();
        if (base !== configBase && base !== 'periodic-override.json') return;
        triggerHotReload(base);
      });
      if (typeof configWatcher.unref === 'function') configWatcher.unref();
    }
  } catch {}

  detachErrorGuards = logger.installProcessErrorGuards({
    onFatalPipe: () => {
      void stop({ removeFromPages: false, exitCode: 0, reason: 'broken-pipe' });
    },
  });

  if (installWatchdog) {
    watchdog = startHostWatchdog({
      lsAddress,
      parentPid,
      watchStdin,
      onShutdown: (reason) => {
        if (reason !== 'broken-pipe') {
          logger.log(`[*] 收到退出信号 (${reason})，守护进程退出`);
        }
        void stop({ removeFromPages: false, exitCode: 0, reason });
      },
    });
  }

  await tick();
  if (!stopped) {
    scheduleNextTick();
  }

  return {
    stop,
    tick,
    getAttachedCount: () => attached.size,
    getLastPort: () => lastPort,
    getActivePorts: () => Array.from(activePorts),
    isStopped: () => stopped,
    isGenerationDrifted: () => generationGuard.isDrifted(),
    getGenerationStatus: () => generationGuard.getStatus(),
  };
}

module.exports = {
  LOG_FILE,
  shortTitle,
  resolveReachableTargets,
  resolveReachableTarget,
  removeInjectedUiFromReachablePages,
  startWatchController,
};
