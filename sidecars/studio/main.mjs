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
} from './server/smart-rename.mjs';
import { readStudioHtml } from './server/html-bundle.mjs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Referrer-Policy': 'no-referrer' };

function registerStudioApis(app, ResponseClass = globalThis.Response) {
  let updating = false;
  // The host SDK passes only data to callbacks and skips its UI-token check on GET.
  const api = (route, handler) => app.api(route, handler, 'POST');
  api('/api/status', async () => getStudioStatus());
  api('/api/config', async (data) => applyConfigUpdate(data));
  api('/api/reset', async () => resetStudioConfig());
  api('/api/reinject', async () => {
    const res = await injectOnce({ log: () => {} });
    return { ok: true, ...res };
  });
  api('/api/remove', async () => {
    const removed = await removeFromAllWindows({ log: () => {}, warn: () => {} });
    return { ok: true, removed };
  });
  api('/api/open-usage-monitor', async () => openUsageMonitorPaneInHost());
  api('/api/check-update', (data) => checkStudioUpdate({ forceRefresh: data?.force === true }));
  api('/api/release-notes', (data) => fetchReleaseNotes({
    tag: String(data?.tag || '').trim(),
    forceRefresh: data?.force === true,
  }));
  api('/api/self-update', async (data) => {
    if (updating) return { ok: false, reason: 'update_in_progress' };
    updating = true;
    try {
      return await performStudioSelfUpdate({ targetTag: data?.targetTag || '' });
    } finally {
      updating = false;
    }
  });
  api('/api/sync-i18n-compat', async () => syncI18nCompatWhitelist());
  api('/api/i18n-pack/sync', async (data) => syncI18nPackApi({ lang: data?.lang }));
  api('/api/i18n-pack/reset', async (data) => resetI18nPackApi({ lang: data?.lang }));
  api('/api/periodic-sync', async () => syncPeriodicElementsApi());
  api('/api/notify/read', () => getNotifyConfigApi());
  api('/api/notify', async (data) => saveNotifyConfigApi(data));
  api('/api/notify/test', async (data) => testNotifyApi(data));
  api('/api/ai-translate/read', () => getAiTranslateConfigApi());
  api('/api/ai-translate/save', async (data) => saveAiTranslateConfigApi(data));
  api('/api/ai-translate/test', async (data) => testAiTranslateApi(data));
  api('/api/ai-translate/models', async (data) => listOpenAiModelsApi(data));
  api('/api/smart-rename/read', () => getSmartRenameConfigApi());
  api('/api/smart-rename/save', async (data) => saveSmartRenameConfigApi(data));
  api('/api/smart-rename/run', createManualRunHandler());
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
  api('/api/scripts/list', () => getScriptsApi());
  api('/api/scripts', async (data) => upsertScriptApi(data));
  api('/api/scripts/delete', async (data) => deleteScriptApi(data));
  api('/api/scripts/run', async (data) => runScriptApi(data));
  api('/api/scripts/show-in-chat', async (data) => showScriptOutputInHostChat(data));
  api('/api/relaunch', async () => {
    const res = await relaunchDesktopHost();
    if (!res?.ok) {
      return new ResponseClass(JSON.stringify(res), {
        status: res?.status || 500,
        contentType: 'application/json',
      });
    }
    return res;
  });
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
  const { Response, SidecarApp } = await import('sidecar_sdk');
  const app = new SidecarApp();
  app.page('/', () => {
    const { palette, paletteFollowSystem } = cdp.readConfig();
    return new Response(readStudioHtml(palette, paletteFollowSystem), {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: NO_STORE_HEADERS,
    });
  });
  registerStudioApis(app, Response);
  void recoverSmartRenameTemps().catch(() => {});

  let shuttingDown = false;
  let watchdog = null;
  let detachErrors = null;
  let logger = null;

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref?.();
    try {
      watchdog?.stop();
      detachErrors?.();
      logger?.dispose();
      await app.close();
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

export { readStudioHtml, STUDIO_STYLE_PARTS, STUDIO_SCRIPT_PARTS } from './server/html-bundle.mjs';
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
export { registerStudioApis, startStudioSidecar };
