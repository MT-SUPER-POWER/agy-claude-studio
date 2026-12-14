import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  cdp,
  lifecycle,
  notifyCore,
  i18nSync,
  refreshConfigModulesIfChanged,
  PLUGIN_ROOT_DIR,
  resolveNotifyDir,
  updateConfigSetting,
  injectOnce,
} from './shared.mjs';
import { remoteLocaleManifestCache } from './sync-apis.mjs';
import { LATEST_RELEASE_WEB_URL, inspectGitRepoStateAsyncCached, clearUpdateCheckCache } from './updater.mjs';

const LAUNCHER_CACHE_TTL_MS = 30000;
let launcherDiagCache = { at: 0, value: null };

async function getLauncherDiagnosticsCached() {
  const now = Date.now();
  if (launcherDiagCache.value && now - launcherDiagCache.at < LAUNCHER_CACHE_TTL_MS) {
    return launcherDiagCache.value;
  }
  let res = null;
  try {
    res = await lifecycle.ensureDesktopRemoteDebuggingLaunchers({ enabled: true });
  } catch (err) {
    res = { checked: true, configured: false, updated: false, reason: err?.message || 'error' };
  }
  const normalized = {
    checked: Boolean(res?.checked),
    configured: Boolean(res?.configured),
    updated: Boolean(res?.updated),
    updatedCount: Array.isArray(res?.updatedPaths) ? res.updatedPaths.length : 0,
    configuredCount: Array.isArray(res?.configuredPaths) ? res.configuredPaths.length : 0,
    reason: String(res?.reason || ''),
  };
  launcherDiagCache = { at: now, value: normalized };
  return normalized;
}

function detectUsageMonitorInstalled(pluginDirs) {
  const roots = Array.isArray(pluginDirs) && pluginDirs.length > 0
    ? pluginDirs
    : [
        resolve(PLUGIN_ROOT_DIR, '..'),
        join(homedir(), '.gemini', 'config', 'plugins'),
        join(homedir(), '.gemini', 'antigravity', 'plugins'),
      ];
  const seen = new Set();
  for (const rawRoot of roots) {
    if (!rawRoot) continue;
    const root = resolve(String(rawRoot));
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (!existsSync(root)) continue;
      for (const directName of ['usage-monitor', 'antigravity-usage-monitor']) {
        const directManifest = join(root, directName, 'plugin.json');
        if (existsSync(directManifest)) return true;
      }
      const entries = readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const manifestPath = join(root, entry.name, 'plugin.json');
        if (!existsSync(manifestPath)) continue;
        try {
          const parsed = cdp.parseJsonText(readFileSync(manifestPath, 'utf8'));
          const name = String(parsed?.name || '').toLowerCase();
          if (name === 'usage-monitor' || name === 'antigravity-usage-monitor' || /usage-monitor/.test(name)) {
            return true;
          }
        } catch {}
      }
    } catch {}
  }
  return false;
}

function resolveHostPortFilter(lifecycleApi = lifecycle) {
  try {
    const hostKind = typeof lifecycleApi.detectCurrentHostKind === 'function'
      ? lifecycleApi.detectCurrentHostKind()
      : 'unknown';
    return hostKind === 'desktop' || hostKind === 'ide' ? { hostKind } : undefined;
  } catch {
    return undefined;
  }
}

async function getStudioStatus({ cdpClient = cdp, lifecycleApi = lifecycle } = {}) {
  if (cdpClient === cdp) {
    refreshConfigModulesIfChanged();
  }
  const config = cdpClient.readConfig();
  const portFilter = resolveHostPortFilter(lifecycleApi);
  const ports = portFilter ? cdpClient.readActivePorts(portFilter) : cdpClient.readActivePorts();
  const watcherLock = lifecycleApi.readWatcherLockInfo(cdpClient.PID_FILE, cdpClient.LOCK_FILE);
  const watcherAlive = Boolean(watcherLock && watcherLock.alive);
  const watcherPid = watcherAlive ? watcherLock.pid : null;
  const usageMonitorInstalled = detectUsageMonitorInstalled();

  let activePort = null;
  let pages = [];
  let windowCount = 0;
  for (const port of ports) {
    try {
      const list = await cdpClient.listPages(port);
      activePort = port;
      pages = list.map((p) => ({
        id: p.id,
        title: p.title || p.url || 'Antigravity',
      }));
      windowCount = list.filter((p) => cdpClient.isAntigravityPageTarget(p)).length || pages.length;
      if (pages.length > 0) break;
    } catch {}
  }

  const launcher = !activePort
    ? await getLauncherDiagnosticsCached()
    : { checked: false, configured: true, updated: false, updatedCount: 0, configuredCount: 0, reason: '' };
  const hostInfo = !activePort ? lifecycleApi.resolveDesktopHostExecutable() : { found: false };
  const canRelaunch = Boolean(hostInfo.found || process.platform === 'win32' || process.platform === 'darwin');

  const remoteManifest = remoteLocaleManifestCache.read();
  const compatInfo = cdpClient.readI18nCompatData();
  const updateState = await inspectGitRepoStateAsyncCached(PLUGIN_ROOT_DIR);
  const hasPluginManifest = existsSync(join(PLUGIN_ROOT_DIR, 'plugin.json'));
  const updateMode = updateState.isGitRepo
    ? updateState.gitClean
      ? 'git'
      : 'dirty_git'
    : hasPluginManifest
    ? 'archive'
    : 'manual';

  return {
    ok: true,
    version: cdpClient.PLUGIN_VERSION,
    config,
    defaults: cdpClient.DEFAULT_CONFIG,
    watcher: {
      alive: watcherAlive,
      pid: watcherAlive ? watcherPid : null,
    },
    integrations: {
      usageMonitorInstalled,
    },
    i18nCompat: {
      version: compatInfo.version,
      updatedAt: compatInfo.updatedAt,
      hasRemote: compatInfo.hasRemote,
      pluginCount: compatInfo.plugins.length,
      selectorCount: compatInfo.selectors.length,
    },
    i18nPack: {
      ...i18nSync.getLocalePackStatus(config.language, cdpClient.PLUGIN_DATA_DIR || cdpClient.STATE_DIR, {
        remoteManifest: remoteManifest.value,
      }),
      stale: remoteManifest.stale,
    },
    notify: notifyCore.getNotifyStatusSummary(resolveNotifyDir()),
    update: {
      isGitRepo: updateState.isGitRepo,
      gitClean: updateState.gitClean,
      updateMode,
      canAutoUpdate: updateMode === 'git' || updateMode === 'archive',
      releaseUrl: LATEST_RELEASE_WEB_URL,
    },
    launcher,
    cdp: {
      port: activePort,
      candidatePorts: ports,
      pageCount: pages.length,
      windowCount,
      needsCdpRestart: !activePort,
      canRelaunch,
      pages,
    },
  };
}

async function relaunchDesktopHost() {
  await lifecycle.ensureDesktopRemoteDebuggingLaunchers({ enabled: true }).catch(() => null);
  launcherDiagCache = { at: 0, value: null };
  const hostCtx = typeof lifecycle.detectCurrentHostContext === 'function'
    ? lifecycle.detectCurrentHostContext()
    : { kind: 'unknown', appBundlePath: '' };
  const portFilter = hostCtx.kind === 'desktop' || hostCtx.kind === 'ide' ? { hostKind: hostCtx.kind } : undefined;
  return lifecycle.triggerDesktopHostRelaunch({
    stalePortFiles: portFilter ? cdp.resolvePortCandidates(portFilter) : cdp.resolvePortCandidates(),
    tempDir: cdp.STATE_DIR,
    hostKind: hostCtx.kind === 'desktop' || hostCtx.kind === 'ide' ? hostCtx.kind : '',
    appBundlePath: hostCtx.appBundlePath || '',
  });
}

async function applyConfigUpdate(data) {
  refreshConfigModulesIfChanged();
  const updates = data && typeof data.updates === 'object' && data.updates !== null
    ? data.updates
    : data && typeof data.key === 'string'
    ? { [data.key]: data.value }
    : {};

  const applied = [];
  const rejected = [];
  for (const [k, v] of Object.entries(updates)) {
    if (updateConfigSetting(k, v)) {
      applied.push(k);
    } else {
      rejected.push(k);
    }
  }

  const watcherLock = lifecycle.readWatcherLockInfo(cdp.PID_FILE, cdp.LOCK_FILE);
  const watcherAlive = Boolean(watcherLock && watcherLock.alive);
  const watcherPid = watcherAlive ? watcherLock.pid : null;
  if (applied.includes('receivePrerelease')) {
    clearUpdateCheckCache();
  }
  if (applied.length > 0 && !watcherAlive) {
    try {
      await injectOnce({ log: () => {} });
    } catch {}
  }

  return {
    ok: rejected.length === 0,
    applied,
    rejected,
    config: cdp.readConfig(),
  };
}

async function resetStudioConfig() {
  refreshConfigModulesIfChanged();
  // Reset only the settings document. Scripts, credentials and operation state share this directory.
  cdp.atomicWriteFileSync(cdp.CONFIG_FILE, JSON.stringify(cdp.DEFAULT_CONFIG, null, 2) + '\n');
  clearUpdateCheckCache();
  const watcherLock = lifecycle.readWatcherLockInfo(cdp.PID_FILE, cdp.LOCK_FILE);
  if (!watcherLock || !watcherLock.alive) {
    try {
      await injectOnce({ log: () => {} });
    } catch {}
  }
  return { ok: true, config: cdp.readConfig() };
}

export {
  detectUsageMonitorInstalled,
  getStudioStatus,
  relaunchDesktopHost,
  applyConfigUpdate,
  resetStudioConfig,
};
