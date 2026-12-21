// Aux Pane Sidecar UI server for Claude Studio (agy-claude-studio).
// Uses sidecar_sdk and cleans up cleanly via host /healthz watchdog when Antigravity exits.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cdp, lifecycle, PLUGIN_ROOT_DIR, injectOnce, removeFromAllWindows } from './server/shared.mjs';
import {
  getStudioStatus,
  relaunchDesktopHost,
  applyConfigUpdate,
  resetStudioConfig,
} from './server/studio-status.mjs';
import {
  syncPeriodicElementsApi,
  syncI18nCompatWhitelist,
  syncI18nPackApi,
  resetI18nPackApi,
} from './server/sync-apis.mjs';
import {
  openUsageMonitorPaneInHost,
  showScriptOutputInHostChat,
  openSideQuestionInHost,
} from './server/cdp-bridge.mjs';
import { checkStudioUpdate, fetchReleaseNotes, performStudioSelfUpdate } from './server/updater.mjs';
import {
  getScriptsApi,
  upsertScriptApi,
  deleteScriptApi,
  runScriptApi,
  getNotifyConfigApi,
  saveNotifyConfigApi,
  testNotifyApi,
  getAiTranslateConfigApi,
  saveAiTranslateConfigApi,
  testAiTranslateApi,
  listOpenAiModelsApi,
} from './server/integrations.mjs';
import { getLiveTasksApi } from './server/live-tasks.mjs';
import {
  getConversationInspectorApi,
  openInspectorFileApi,
  performEnvironmentActionApi,
} from './server/workspace-inspector.mjs';
import { performFileMenuAction } from './server/file-menu.mjs';
import {
  getSmartRenameConfigApi,
  saveSmartRenameConfigApi,
  createManualRunHandler,
  recoverSmartRenameTemps,
  drainQueuedRenames,
} from './server/smart-rename.mjs';
import { readStudioHtml, createStudioHtmlSnapshot } from './server/html-bundle.mjs';
import { createUpgradeState } from './server/upgrade-state.mjs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Referrer-Policy': 'no-referrer' };

function registerStudioPage(
  app,
  ResponseClass = globalThis.Response,
  {
    upgradeState = createUpgradeState({ runningVersion: cdp.PLUGIN_VERSION }),
    htmlSnapshot = createStudioHtmlSnapshot(),
    readConfigFn = () => cdp.readConfig(),
  } = {}
) {
  let lastKnownPalette = 'host';
  let lastKnownFollowSystem = false;
  try {
    const initialCfg = readConfigFn();
    if (initialCfg && typeof initialCfg === 'object') {
      lastKnownPalette = initialCfg.palette || 'host';
      lastKnownFollowSystem = initialCfg.paletteFollowSystem === true;
    }
  } catch {}

  app.page('/', () => {
    if (upgradeState.isRestartRequired()) {
      return new ResponseClass(htmlSnapshot.getTransitionHtml(), {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: NO_STORE_HEADERS,
      });
    }
    if (upgradeState.isUpdating()) {
      return new ResponseClass(htmlSnapshot.render(lastKnownPalette, lastKnownFollowSystem), {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: NO_STORE_HEADERS,
      });
    }
    const { palette, paletteFollowSystem } = readConfigFn();
    lastKnownPalette = palette || 'host';
    lastKnownFollowSystem = paletteFollowSystem === true;
    return new ResponseClass(htmlSnapshot.render(lastKnownPalette, lastKnownFollowSystem), {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: NO_STORE_HEADERS,
    });
  });
}

function registerStudioApis(app, ResponseClass = globalThis.Response, options = {}) {
  const upgradeState = options.upgradeState || createUpgradeState({ runningVersion: cdp.PLUGIN_VERSION });
  const htmlSnapshot = options.htmlSnapshot || null;
  const performSelfUpdateFn = options.performSelfUpdateFn || performStudioSelfUpdate;
  const reinjectOnceFn = options.reinjectOnceFn || (({ canCommit: allow } = {}) => injectOnce({ log: () => {}, canCommit: allow }));
  const relaunchFn = options.relaunchFn || relaunchDesktopHost;
  const configPath = options.configPath || cdp.CONFIG_FILE;

  const canCommit = () => upgradeState.isReady();
  const guardWrite = (handler) => async (data) => {
    const blocked = upgradeState.getGuardError();
    if (blocked) return blocked;
    return handler(data);
  };

  // The host SDK passes only data to callbacks and skips its UI-token check on GET.
  const api = (route, handler) => app.api(route, handler, 'POST');
  api('/api/status', async () => getStudioStatus({ upgradeState: upgradeState.getState() }));
  api('/api/config', guardWrite(async (data) => applyConfigUpdate(data, {
    canCommit,
    getGuardError: () => upgradeState.getGuardError(),
    configPath,
  })));
  api('/api/reset', guardWrite(async () => resetStudioConfig({
    canCommit,
    getGuardError: () => upgradeState.getGuardError(),
    configPath,
  })));
  api('/api/reinject', guardWrite(async () => {
    const blocked = upgradeState.getGuardError();
    if (blocked) return blocked;
    const res = await reinjectOnceFn({ canCommit });
    if (res?.aborted || res?.ok === false) {
      return upgradeState.getGuardError() || {
        ok: false,
        error: res?.reason || 'restart_required',
        reason: res?.reason || 'restart_required',
        upgradeState: upgradeState.getState(),
      };
    }
    return { ok: true, ...res };
  }));
  api('/api/remove', async () => {
    const blocked = upgradeState.getGuardError({ allowInRestartRequired: true });
    if (blocked) return blocked;
    const removed = await removeFromAllWindows({ log: () => {}, warn: () => {} });
    return { ok: true, removed };
  });
  api('/api/open-usage-monitor', async () => openUsageMonitorPaneInHost());
  api('/api/check-update', async (data) => {
    if (upgradeState.isUpdating()) {
      return upgradeState.getGuardError();
    }
    if (upgradeState.isRestartRequired()) {
      const st = upgradeState.getState();
      return {
        ok: true,
        hasUpdate: false,
        currentVersion: st.runningVersion,
        installedVersion: st.installedVersion,
        latestVersion: st.installedVersion || st.runningVersion,
        restartRequired: true,
        canAutoUpdate: false,
        upgradeState: st,
      };
    }
    return checkStudioUpdate({ forceRefresh: data?.force === true });
  });
  api('/api/release-notes', (data) => fetchReleaseNotes({
    tag: String(data?.tag || '').trim(),
    forceRefresh: data?.force === true,
  }));
  api('/api/self-update', async (data) => {
    const begin = upgradeState.beginUpdate();
    if (!begin.ok) return begin;
    try {
      const res = await performSelfUpdateFn({
        targetTag: data?.targetTag || '',
        onDiskCommit: ({ filesUpdated, backendChanged, installedVersion }) => {
          if (filesUpdated && backendChanged) {
            upgradeState.markRestartRequired({
              installedVersion,
              backendChanged: true,
              reinjectOk: null,
              reason: 'backend_updated',
            });
          }
        },
      });
      if (res?.incompleteRollback) {
        const st = upgradeState.markRestartRequired({
          installedVersion: res.version,
          backendChanged: true,
          reinjectOk: false,
          reason: 'incomplete_rollback',
          incompleteRollback: true,
        });
        return { ...res, needsRestart: true, upgradeState: st };
      }
      if (!res?.ok || !res?.filesUpdated) {
        const st = upgradeState.finishUpdate({
          ok: Boolean(res?.ok),
          filesUpdated: false,
          reason: res?.reason || '',
        });
        return { ...res, upgradeState: st };
      }
      if (res.needsRestart || res.backendChanged || res.reinjectOk === false) {
        const st = upgradeState.markRestartRequired({
          installedVersion: res.version,
          backendChanged: Boolean(res.backendChanged),
          reinjectOk: res.reinjectOk ?? false,
          reason: res.reinjectOk === false ? 'reinject_failed' : 'backend_updated',
        });
        return { ...res, needsRestart: true, upgradeState: st };
      }
      if (htmlSnapshot && typeof htmlSnapshot.refreshCandidate === 'function') {
        const swap = htmlSnapshot.refreshCandidate();
        if (!swap.ok) {
          const st = upgradeState.markRestartRequired({
            installedVersion: res.version,
            backendChanged: false,
            reinjectOk: res.reinjectOk,
            reason: 'snapshot_refresh_failed',
          });
          return {
            ...res,
            needsRestart: true,
            reinjectError: swap.error || 'Failed to refresh Studio UI snapshot; please restart Antigravity.',
            upgradeState: st,
          };
        }
      }
      const st = upgradeState.finishUpdate({
        ok: true,
        filesUpdated: true,
        installedVersion: res.version,
        backendChanged: false,
        reinjectOk: res.reinjectOk,
      });
      return { ...res, upgradeState: st };
    } catch (err) {
      const st = upgradeState.isRestartRequired()
        ? upgradeState.getState()
        : upgradeState.finishUpdate({ ok: false, filesUpdated: false, reason: 'update_error' });
      return {
        ok: false,
        filesUpdated: false,
        reinjectOk: null,
        reinjectError: '',
        needsRestart: st.restartRequired,
        reason: 'update_error',
        error: err?.message || String(err),
        upgradeState: st,
      };
    }
  });
  api('/api/sync-i18n-compat', guardWrite(async () => syncI18nCompatWhitelist({ canCommit })));
  api('/api/i18n-pack/sync', guardWrite(async (data) => syncI18nPackApi({ lang: data?.lang, canCommit })));
  api('/api/i18n-pack/reset', guardWrite(async (data) => resetI18nPackApi({ lang: data?.lang, canCommit })));
  api('/api/periodic-sync', guardWrite(async () => syncPeriodicElementsApi({ canCommit })));
  api('/api/notify/read', () => getNotifyConfigApi());
  api('/api/notify', guardWrite(async (data) => saveNotifyConfigApi(data)));
  api('/api/notify/test', async (data) => testNotifyApi(data));
  api('/api/ai-translate/read', () => getAiTranslateConfigApi());
  api('/api/ai-translate/save', guardWrite(async (data) => saveAiTranslateConfigApi(data)));
  api('/api/ai-translate/test', async (data) => testAiTranslateApi(data));
  api('/api/ai-translate/models', async (data) => listOpenAiModelsApi(data));
  api('/api/smart-rename/read', () => getSmartRenameConfigApi());
  api('/api/smart-rename/save', guardWrite(async (data) => saveSmartRenameConfigApi(data)));
  const manualSmartRenameHandler = createManualRunHandler();
  api('/api/smart-rename/run', guardWrite(async (data) => manualSmartRenameHandler(data)));
  api('/api/live-tasks', async (data) =>
    getLiveTasksApi({
      conversationId: String(data?.conversationId || '').trim(),
      unbound: Boolean(data?.unbound),
      fresh: Boolean(data?.fresh),
    })
  );
  api('/api/side-question/open', async (data) => openSideQuestionInHost(data));
  api('/api/conversation-inspector', async (data) => {
    return getConversationInspectorApi({ conversationId: String(data?.conversationId || '').trim() });
  });
  api('/api/file-menu/action', (data) => performFileMenuAction(data));
  api('/api/open-file', async (data) => openInspectorFileApi(data));
  api('/api/env/action', async (data) => performEnvironmentActionApi(data));
  api('/api/scripts/list', () => getScriptsApi({ seedDefaults: upgradeState.isReady() }));
  api('/api/scripts', guardWrite(async (data) => upsertScriptApi(data)));
  api('/api/scripts/delete', guardWrite(async (data) => deleteScriptApi(data)));
  api('/api/scripts/run', async (data) => runScriptApi(data));
  api('/api/scripts/show-in-chat', async (data) => showScriptOutputInHostChat(data));
  api('/api/relaunch', async () => {
    const blocked = upgradeState.getGuardError({ allowInRestartRequired: true });
    if (blocked) return blocked;
    const res = await relaunchFn({ canLaunch: () => !upgradeState.isUpdating() });
    if (res?.reason === 'update_in_progress') {
      return upgradeState.getGuardError({ allowInRestartRequired: true }) || res;
    }
    if (!res?.ok) {
      return new ResponseClass(JSON.stringify(res), {
        status: res?.status || 500,
        contentType: 'application/json',
      });
    }
    return res;
  });
  return { upgradeState };
}

async function startStudioSidecar() {
  if (!process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim()) {
    throw new Error('Missing Antigravity sidecar UI token');
  }
  // Module-relative assets and absolute state paths have been resolved by now.
  // Do not change the cwd (or the proxy environment) just by importing this API.
  cdp.prepareBackgroundProcess();
  try {
    lifecycle.cleanupLegacyFlatRootFiles(PLUGIN_ROOT_DIR);
  } catch {}
  // Build startup HTML snapshot and upgrade state machine eagerly before accepting any HTTP request.
  const upgradeState = createUpgradeState({ runningVersion: cdp.PLUGIN_VERSION });
  const htmlSnapshot = createStudioHtmlSnapshot();
  const { Response, SidecarApp } = await import('sidecar_sdk');
  const app = new SidecarApp();
  registerStudioPage(app, Response, { upgradeState, htmlSnapshot });
  registerStudioApis(app, Response, { upgradeState, htmlSnapshot });
  void recoverSmartRenameTemps().catch(() => {});

  let shuttingDown = false;
  let activeDrain = null;
  const ready = () => !shuttingDown && upgradeState.isReady();
  const pluginEnabled = cdp.createWatcherEnabledReader();
  const renameTimer = setInterval(() => {
    if (activeDrain) return;
    activeDrain = drainQueuedRenames({ ready, enabled: pluginEnabled })
      .catch(() => {})
      .finally(() => { activeDrain = null; });
  }, 2000);
  renameTimer.unref();
  let watchdog = null;
  let detachErrors = null;
  let logger = null;

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(renameTimer);
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref?.();
    try {
      watchdog?.stop();
      detachErrors?.();
      logger?.dispose();
      try {
        await app.close();
      } catch {
        // Ignore close errors so in-flight queue drain still gets its bounded settle window.
      }
      if (activeDrain) {
        await Promise.race([activeDrain, new Promise((r) => { const t = setTimeout(r, 800); t.unref?.(); })]);
      }
    } catch {
      // Ignore close errors
    } finally {
      clearTimeout(forceTimer);
      lifecycle.exitProcessCleanly(0, 50);
    }
  };

  logger = lifecycle.createSafeLogger({
    enableConsole: false,
    logFile: null,
    onBrokenPipe: () => {
      void shutdown();
    },
  });
  detachErrors = logger.installProcessErrorGuards({
    onFatalPipe: () => {
      void shutdown();
    },
  });

  watchdog = lifecycle.startHostWatchdog({
    lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
    watchStdin: false,
    checkIntervalMs: 3000,
    maxLsFailures: 2,
    onShutdown: () => {
      void shutdown();
    },
  });

  await app.run();
  return app;
}

function safeRealpath(filePath) {
  if (!filePath) return '';
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

function isSameEntryPath(a, b) {
  if (!a || !b) return false;
  return process.platform === 'win32'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

const invokedPath = process.argv[1] ? safeRealpath(process.argv[1]) : '';
const currentPath = safeRealpath(fileURLToPath(import.meta.url));
if (isSameEntryPath(invokedPath, currentPath)) {
  startStudioSidecar().catch((err) => {
    console.error('[agy-claude-studio sidecar] failed:', err?.message || err);
    process.exit(1);
  });
}

export {
  readStudioHtml,
  buildBaseStudioHtml,
  renderStudioHtmlPalette,
  readTransitionHtml,
  createStudioHtmlSnapshot,
  isStudioDevReloadEnabled,
  STUDIO_STYLE_PARTS,
  STUDIO_SCRIPT_PARTS,
} from './server/html-bundle.mjs';
export { createUpgradeState, UPGRADE_PHASES } from './server/upgrade-state.mjs';
export { resolveNotifyDir, resolveAiTranslateDir, resolveScriptsDir } from './server/shared.mjs';
export {
  detectUsageMonitorInstalled,
  getStudioStatus,
  applyConfigUpdate,
  resetStudioConfig,
  relaunchDesktopHost,
} from './server/studio-status.mjs';
export {
  createRemoteLocaleManifestCache,
  syncI18nCompatWhitelist,
  syncI18nPackApi,
  resetI18nPackApi,
  syncPeriodicElementsApi,
} from './server/sync-apis.mjs';
export { queryHostSideQuestions, openSideQuestionInHost } from './server/cdp-bridge.mjs';
export {
  buildSafeChildEnv,
  requiresBackendRestart,
  classifyChangeRequiresRestart,
  compareSemver,
  stripReleaseInstallTail,
  extractChangelogSection,
  selectLocalizedReleaseNotes,
  checkStudioUpdate,
  fetchReleaseNotes,
  runSubprocessReinject,
  performArchiveSelfUpdate,
  performStudioSelfUpdate,
} from './server/updater.mjs';
export {
  getNotifyConfigApi,
  saveNotifyConfigApi,
  testNotifyApi,
  getAiTranslateConfigApi,
  saveAiTranslateConfigApi,
  testAiTranslateApi,
  listOpenAiModelsApi,
  getScriptsApi,
  upsertScriptApi,
  deleteScriptApi,
  runScriptApi,
} from './server/integrations.mjs';
export { classifyLiveStepActivity, getLiveTasksApi } from './server/live-tasks.mjs';
export { normalizeGitRemoteToWebUrl, inspectWorkspaceGitMeta } from './server/workspace-git.mjs';
export {
  spawnDetachedSafe,
  extractContextBreakdownFromGm,
  getConversationInspectorApi,
  openInspectorFileApi,
  performEnvironmentActionApi,
} from './server/workspace-inspector.mjs';
export { registerStudioPage, registerStudioApis, startStudioSidecar };
