import { cdp, periodicSync, i18nSync, updateConfigSetting, injectOnce } from './shared.mjs';

const REMOTE_LOCALE_MANIFEST_TTL_MS = 10 * 60 * 1000;
const REMOTE_LOCALE_RETRY_MS = 30_000;

function createRemoteLocaleManifestCache(fetchManifest, now = Date.now) {
  let value = null;
  let lastSuccessAt = -Infinity;
  let lastAttemptAt = -Infinity;
  let inFlight = null;

  function recordSuccess(manifest) {
    const locales = manifest?.locales;
    if (!locales || typeof locales !== 'object' || Array.isArray(locales) || Object.keys(locales).length === 0) return;
    value = manifest;
    lastSuccessAt = now();
  }

  function read() {
    const time = now();
    const stale = time - lastSuccessAt >= REMOTE_LOCALE_MANIFEST_TTL_MS;
    if (stale && !inFlight && time - lastAttemptAt >= REMOTE_LOCALE_RETRY_MS) {
      const previous = value;
      lastAttemptAt = time;
      inFlight = Promise.resolve().then(fetchManifest).then((manifest) => {
        // A manual sync may have supplied newer data while this request was pending.
        if (value === previous) recordSuccess(manifest);
      }).catch(() => {}).finally(() => { inFlight = null; });
    }
    return { value, stale };
  }
  return { read, recordSuccess };
}

const remoteLocaleManifestCache = createRemoteLocaleManifestCache(() => i18nSync.fetchRemoteLocaleManifest({
  userAgent: `agy-claude-studio/${cdp.PLUGIN_VERSION}`,
  timeoutMs: 5000,
}));

async function syncPeriodicElementsApi({
  fetchFn = typeof fetch === 'function' ? fetch : null,
  pluginDataDir = cdp.PLUGIN_DATA_DIR || cdp.STATE_DIR,
  reinjectFn = null,
  canCommit = null,
} = {}) {
  const isAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  const runReinject = reinjectFn || (() => injectOnce({ log: () => {}, canCommit: isAllowed }));
  try {
    const syncRes = await periodicSync.syncAndSavePeriodicElements({
      pluginDataDir,
      fetchFn,
      timeoutMs: 25000,
      canCommit: isAllowed,
    });
    if (!isAllowed()) {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    try {
      await runReinject();
    } catch {}
    return {
      ok: true,
      syncedAt: syncRes.syncedAt,
      totalElements: syncRes.totalElements,
      symbols: syncRes.symbols,
      newSymbols: syncRes.newSymbols,
      updatedSymbols: syncRes.updatedSymbols,
    };
  } catch (err) {
    if (err?.code === 'RESTART_REQUIRED' || err?.message === 'restart_required') {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    return {
      ok: false,
      error: err?.message || 'periodic_sync_failed',
    };
  }
}

async function syncI18nCompatWhitelist({
  fetchFn = typeof fetch === 'function' ? fetch : null,
  pluginDataDir = cdp.PLUGIN_DATA_DIR,
  reinjectFn = null,
  canCommit = null,
} = {}) {
  const isAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  const runReinject = reinjectFn || (() => injectOnce({ log: () => {}, canCommit: isAllowed }));
  try {
    const syncRes = await cdp.syncRemoteI18nCompat({ fetchFn, pluginDataDir, canCommit: isAllowed });
    if (!isAllowed()) {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    try {
      await runReinject();
    } catch {}
    return {
      ok: true,
      ...syncRes,
    };
  } catch (err) {
    if (err?.code === 'RESTART_REQUIRED' || err?.message === 'restart_required') {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    if (err?.status === 404) {
      const local = cdp.readI18nCompatData(pluginDataDir);
      return {
        ok: true,
        fallbackToBundled: true,
        status: 404,
        version: local.version,
        updatedAt: local.updatedAt,
        pluginCount: local.plugins.length,
        selectorCount: local.selectors.length,
      };
    }
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'sync failed',
    };
  }
}

async function syncI18nPackApi({
  lang,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  pluginDataDir = cdp.PLUGIN_DATA_DIR || cdp.STATE_DIR,
  reinjectFn = null,
  canCommit = null,
} = {}) {
  const isAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  const runReinject = reinjectFn || (() => injectOnce({ log: () => {}, canCommit: isAllowed }));
  const cfg = cdp.readConfig();
  const targetLang = lang || cfg.language || 'zh-CN';
  const norm = i18nSync.normalizePackLang(targetLang);
  if (!norm) {
    return {
      ok: true,
      skippedNative: true,
      lang: 'en',
    };
  }
  try {
    const syncRes = await i18nSync.syncLocalePack({
      lang: norm,
      pluginDataDir,
      fetchFn,
      userAgent: `agy-claude-studio/${cdp.PLUGIN_VERSION}`,
      canCommit: isAllowed,
    });
    if (!isAllowed()) {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    remoteLocaleManifestCache.recordSuccess(syncRes.remoteManifest);
    try {
      await runReinject();
    } catch {}
    return {
      ok: true,
      ...syncRes,
    };
  } catch (err) {
    if (err?.code === 'RESTART_REQUIRED' || err?.message === 'restart_required') {
      return { ok: false, error: 'restart_required', reason: 'restart_required' };
    }
    if (err?.status === 404) {
      const local = i18nSync.getLocalePackStatus(norm, pluginDataDir);
      return {
        ok: true,
        fallbackToBundled: true,
        status: 404,
        ...local,
      };
    }
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'i18n_pack_sync_failed',
    };
  }
}

async function resetI18nPackApi({
  lang,
  pluginDataDir = cdp.PLUGIN_DATA_DIR || cdp.STATE_DIR,
  reinjectFn = null,
  canCommit = null,
} = {}) {
  const isAllowed = () => typeof canCommit !== 'function' || Boolean(canCommit());
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  const runReinject = reinjectFn || (() => injectOnce({ log: () => {}, canCommit: isAllowed }));
  const cfg = cdp.readConfig();
  const targetLang = lang || cfg.language || 'zh-CN';
  const norm = i18nSync.normalizePackLang(targetLang);
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  const res = i18nSync.resetLocalePack({ lang: targetLang, pluginDataDir });
  let switchedToLang = null;
  if (norm && !i18nSync.isBundledLang(norm) && cfg.language === norm) {
    if (isAllowed() && updateConfigSetting('language', 'zh-CN')) {
      switchedToLang = 'zh-CN';
    }
  }
  if (!isAllowed()) {
    return { ok: false, error: 'restart_required', reason: 'restart_required' };
  }
  try {
    await runReinject();
  } catch {}
  const nextCfg = cdp.readConfig();
  return {
    ok: Boolean(res.ok),
    removed: res.removed || [],
    switchedToLang,
    status: i18nSync.getLocalePackStatus(nextCfg.language, pluginDataDir),
  };
}

export {
  createRemoteLocaleManifestCache,
  remoteLocaleManifestCache,
  syncPeriodicElementsApi,
  syncI18nCompatWhitelist,
  syncI18nPackApi,
  resetI18nPackApi,
};
