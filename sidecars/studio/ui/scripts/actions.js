    let configSaveQueue = Promise.resolve();
    let configSaveEpoch = 0;
    let inFlightConfigSaves = 0;
    let pendingConfigUpdates = {};

    function getEffectiveConfig() {
      return { ...(currentConfig || {}), ...pendingConfigUpdates };
    }

    function handleUpgradeGuardResponse(data) {
      if (!data || typeof data !== 'object') return false;
      if (data.reason === 'restart_required' || data.error === 'restart_required') {
        if (typeof applyUpgradeStatePatch === 'function') {
          applyUpgradeStatePatch(data.upgradeState || { phase: 'restart_required', restartRequired: true });
        }
        renderStaticChrome();
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return true;
      }
      if (data.reason === 'update_in_progress' || data.error === 'update_in_progress') {
        showToast(getT().upgradeInProgressToast || getT().updateRunning, 'err');
        return true;
      }
      return false;
    }

    function applySaveConfigResult(data, toastKey, myEpoch, afterApply) {
      if (handleUpgradeGuardResponse(data)) {
        if (myEpoch === configSaveEpoch) {
          renderForm(currentConfig, { force: true, preserveCompactDraft: toastKey === 'smartRenameMenu' });
          if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
        }
        return;
      }
      if (data?.config) currentConfig = data.config;
      if (typeof afterApply === 'function') afterApply();
      syncHostThemeAttr();
      if (currentConfig?.palette === 'host' || currentConfig?.paletteFollowSystem === true) {
        requestHostThemeFromParent();
      }
      renderStaticChrome();
      if (myEpoch === configSaveEpoch) {
        renderForm(currentConfig, { force: true, preserveCompactDraft: toastKey === 'smartRenameMenu' });
      }
      const t = getT();
      const label = getSettingDisplayName(toastKey, t);
      showToast(data?.ok ? t.savedToast(label) : t.invalidToast(label), data?.ok ? 'ok' : 'err');
    }

    function enqueueConfigSave(updates, toastKey, bodyPayload, afterApply, onError) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        renderForm(currentConfig, { force: true, preserveCompactDraft: toastKey === 'smartRenameMenu' });
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return Promise.resolve();
      }
      if (typeof isUpgradeUpdatingState === 'function' && isUpgradeUpdatingState()) {
        renderForm(currentConfig, { force: true, preserveCompactDraft: toastKey === 'smartRenameMenu' });
        showToast(getT().upgradeInProgressToast || getT().updateRunning, 'err');
        return Promise.resolve();
      }
      const myEpoch = ++configSaveEpoch;
      inFlightConfigSaves += 1;
      pendingConfigUpdates = { ...pendingConfigUpdates, ...updates };
      const run = async () => {
        try {
          const res = await apiFetch('/api/config', {
            body: JSON.stringify(bodyPayload),
          });
          const data = await res.json();
          applySaveConfigResult(data, toastKey, myEpoch, afterApply);
        } catch (err) {
          if (typeof onError === 'function') onError();
          if (myEpoch === configSaveEpoch) {
            pendingConfigUpdates = {};
            renderForm(currentConfig, { force: true, preserveCompactDraft: toastKey === 'smartRenameMenu' });
          }
          showToast(getT().saveErrToast(err.message), 'err');
        } finally {
          inFlightConfigSaves = Math.max(0, inFlightConfigSaves - 1);
          if (inFlightConfigSaves === 0) pendingConfigUpdates = {};
        }
      };
      const queued = configSaveQueue.then(run, run);
      configSaveQueue = queued.catch(() => {});
      return queued;
    }

    function saveMany(updates, toastKey) {
      return enqueueConfigSave(updates || {}, toastKey, { updates });
    }

    function saveOne(key, value) {
      return enqueueConfigSave(
        { [key]: value },
        key,
        { key, value },
        () => {
          if (key === 'sidebarGlassOpacity') {
            sidebarGlassDragging = false;
            sidebarGlassDraftOpacity = null;
          }
        },
        () => {
          if (key === 'sidebarGlassOpacity') {
            sidebarGlassDragging = false;
            sidebarGlassDraftOpacity = null;
            syncHostThemeAttr();
          }
        },
      );
    }

    async function refreshStatus() {
      syncHostThemeAttr();
      const startEpoch = configSaveEpoch;
      try {
        const res = await apiFetch('/api/status');
        const st = await res.json();
        if (st?.upgradeState && typeof applyUpgradeStatePatch === 'function') {
          applyUpgradeStatePatch(st.upgradeState);
        }
        const restartRequired = typeof isRestartRequiredState === 'function' && isRestartRequiredState();
        if (restartRequired) {
          lastStatus = { ...(lastStatus || {}), ...st, upgradeState };
          syncHostThemeAttr();
          renderStaticChrome();
          return;
        }
        lastStatus = st;
        if (inFlightConfigSaves === 0 && startEpoch === configSaveEpoch && st.config) {
          currentConfig = st.config;
        }
        syncHostThemeAttr();
        renderStaticChrome();
        renderForm(getEffectiveConfig());
        if (!notifyLoaded && !notifyDirty) {
          void loadNotifyConfig();
        }
        if (typeof smartRenameState !== 'undefined' && typeof updateSmartRenameConfig === 'function' &&
            !smartRenameState.loaded && !smartRenameState.loading) void updateSmartRenameConfig();
        if (!aiTrState.loaded && !aiTrState.dirty) {
          void loadAiTranslateConfig({ silent: true });
        }
      } catch (err) {
        const t = getT();
        document.getElementById('status-text').textContent = t.readFailed;
        document.getElementById('meta-line').textContent = err.message;
      }
    }

    async function postAction(path, labelKey) {
      if (path === '/api/reinject' && typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const btns = document.querySelectorAll('.actions button');
      btns.forEach((b) => (b.disabled = true));
      try {
        const res = await apiFetch(path, {});
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        if (!res.ok || data?.ok === false) throw new Error(data.error || 'Error');
        const t = getT();
        showToast(t.actionOk(t[labelKey]));
        await refreshStatus();
      } catch (err) {
        const t = getT();
        showToast(t.actionFail(t[labelKey], err.message));
      } finally {
        btns.forEach((b) => (b.disabled = false));
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    async function triggerRelaunch() {
      const btns = [
        document.getElementById('btn-relaunch'),
        document.getElementById('btn-restart-relaunch'),
      ].filter(Boolean);
      btns.forEach((b) => (b.disabled = true));
      try {
        const res = await apiFetch('/api/relaunch', {});
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) {
          btns.forEach((b) => (b.disabled = false));
          return;
        }
        if (!res.ok || !data?.ok) throw new Error(data?.error || 'Error');
        showToast(getT().relaunching);
      } catch (err) {
        showToast(getT().relaunchFail(err.message));
        btns.forEach((b) => (b.disabled = false));
      }
    }

    const STUDIO_INTERNAL_CSS_VARS = new Set([
      '--bg', '--bg-rgb', '--fg', '--muted-fg', '--card-bg', '--card-elev',
      '--border-col', '--divider-col', '--control-bg', '--control-hover',
      '--select-bg', '--tab-active-bg', '--input-bg', '--badge-bg',
      '--switch-off', '--ok', '--ok-soft', '--warn', '--warn-bg', '--warn-border',
      '--err', '--shadow-sm', '--radius', '--range-pct',
    ]);
    const bridgedHostCssVars = new Set();

    function isSafeHostCssVarEntry(key, val) {
      if (typeof key !== 'string' || typeof val !== 'string') return false;
      if (!/^--[a-zA-Z0-9_-]{1,64}$/.test(key)) return false;
      if (STUDIO_INTERNAL_CSS_VARS.has(key)) return false;
      if (/^--(?:sidebar-glass|glass|toast|brand-accent|surface-popover|ag-cs)-/i.test(key)) return false;
      const trimmed = val.trim();
      if (!trimmed || trimmed.length > 256) return false;
      if (/[;{}<>\\\r\n\0]|url\s*\(|expression\s*\(|@import/i.test(trimmed)) return false;
      return true;
    }

    function applyHostCssVariables(cssVars, { trackBridged = false, clearBridgedOwnership = false } = {}) {
      if (!cssVars || typeof cssVars !== 'object' || Array.isArray(cssVars)) return 0;
      const rootStyle = typeof document !== 'undefined' ? document.documentElement?.style : null;
      if (!rootStyle || typeof rootStyle.setProperty !== 'function') return 0;
      let applied = 0;
      const nextKeys = trackBridged ? new Set() : null;
      for (const [key, rawVal] of Object.entries(cssVars)) {
        if (!isSafeHostCssVarEntry(key, rawVal)) continue;
        const val = rawVal.trim();
        if (nextKeys) nextKeys.add(key);
        const cur = typeof rootStyle.getPropertyValue === 'function' ? rootStyle.getPropertyValue(key).trim() : '';
        if (clearBridgedOwnership) {
          bridgedHostCssVars.delete(key);
        } else if (trackBridged && (!cur || bridgedHostCssVars.has(key))) {
          bridgedHostCssVars.add(key);
        }
        if (cur !== val) {
          rootStyle.setProperty(key, val);
        }
        applied += 1;
      }
      if (trackBridged && typeof rootStyle.removeProperty === 'function') {
        for (const prevKey of Array.from(bridgedHostCssVars)) {
          if (!nextKeys.has(prevKey)) {
            rootStyle.removeProperty(prevKey);
            bridgedHostCssVars.delete(prevKey);
          }
        }
      }
      return applied;
    }

    function requestHostThemeFromParent() {
      try {
        if (window.parent && window.parent !== window && typeof window.parent.postMessage === 'function') {
          window.parent.postMessage({ type: 'ag-cs:request-host-theme' }, '*');
        }
      } catch {}
    }

    window.addEventListener('message', (ev) => {
      if (ev.source !== window.parent) return;
      if (!isAllowedParentOrigin(ev.origin)) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || msg.type !== 'theme-change') return;
      const payload = msg.payload;
      if (payload !== undefined && (!payload || typeof payload !== 'object' || Array.isArray(payload))) return;
      const cssVars = payload?.cssVariables;
      if (cssVars !== undefined && (!cssVars || typeof cssVars !== 'object' || Array.isArray(cssVars))) return;
      const rawBg = cssVars?.['--background'];
      if (rawBg !== undefined && typeof rawBg !== 'string') return;
      if (cssVars && typeof applyHostCssVariables === 'function') {
        applyHostCssVariables(cssVars, { trackBridged: false, clearBridgedOwnership: true });
      }
      const bg = typeof rawBg === 'string' ? rawBg.trim().slice(0, 64) : undefined;
      const lum = bg && typeof parseColorLuminance === 'function' ? parseColorLuminance(bg) : null;
      if (lum !== null) lastHostThemeHint = lum < 140 ? 'dark' : 'light';
      syncHostThemeAttr(bg);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => syncHostThemeAttr());
      }
    });
    window.addEventListener('message', (ev) => {
      if (ev.source !== window.parent) return;
      if (!isAllowedParentOrigin(ev.origin)) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || msg.type !== 'ag-cs:host-theme') return;
      const cssVars = msg.cssVariables;
      if (cssVars !== undefined && (!cssVars || typeof cssVars !== 'object' || Array.isArray(cssVars))) return;
      const rawHint = msg.hostTheme;
      if (rawHint !== undefined && rawHint !== '' && rawHint !== 'dark' && rawHint !== 'light') return;
      const rawBg = cssVars?.['--background'];
      if (rawBg !== undefined && typeof rawBg !== 'string') return;
      if (rawHint === 'dark' || rawHint === 'light') {
        lastBridgedHostThemeHint = rawHint;
        lastHostThemeHint = rawHint;
      }
      if (cssVars && typeof applyHostCssVariables === 'function') {
        applyHostCssVariables(cssVars, { trackBridged: true });
      }
      const bg = typeof rawBg === 'string' ? rawBg.trim().slice(0, 64) : undefined;
      if (!bg && (rawHint === 'dark' || rawHint === 'light')) {
        lastHostThemeBg = '';
      }
      syncHostThemeAttr(bg);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => syncHostThemeAttr());
      }
    });
    window.addEventListener('message', (ev) => {
      if (ev.source !== window.parent) return;
      if (!isAllowedParentOrigin(ev.origin)) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ag-cs:upgrade-pill-hosted') {
        if (typeof setUpgradePillHostedByDock === 'function') {
          setUpgradePillHostedByDock(Boolean(msg.hosted));
        }
        return;
      }
      if (msg.type === 'ag-cs:open-upgrade-modal') {
        if (typeof openUpgradeNotesModal === 'function') {
          openUpgradeNotesModal();
        } else {
          void triggerSelfUpdate();
        }
      }
    });
    requestHostThemeFromParent();
    if (typeof window.matchMedia === 'function') {
      try {
        window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => syncHostThemeAttr());
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => syncHostThemeAttr());
      } catch {}
    }

    async function checkUpdateSilently({ force = false } = {}) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) return;
      try {
        const res = await apiFetch('/api/check-update', force ? { body: JSON.stringify({ force: true }) } : undefined);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.upgradeState && typeof applyUpgradeStatePatch === 'function') {
          applyUpgradeStatePatch(data.upgradeState);
        }
        if (data?.restartRequired || (typeof isRestartRequiredState === 'function' && isRestartRequiredState())) {
          renderStaticChrome();
          return;
        }
        if (data?.ok) {
          lastUpdateCheck = data;
          renderUpdateCard();
        }
      } catch {
        // Silent background check never disturbs the user
      }
    }

    async function triggerCheckUpdate() {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const btn = document.getElementById('btn-check-update');
      if (btn) btn.disabled = true;
      showToast(getT().updateChecking);
      try {
        const res = await apiFetch('/api/check-update', { body: JSON.stringify({ force: true }) });
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        if (data?.upgradeState && typeof applyUpgradeStatePatch === 'function') {
          applyUpgradeStatePatch(data.upgradeState);
        }
        if (data?.restartRequired || (typeof isRestartRequiredState === 'function' && isRestartRequiredState())) {
          renderStaticChrome();
          showToast(getT().upgradeNeedsRestart);
          return;
        }
        const t = getT();
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Error');
        }
        lastUpdateCheck = data;
        renderUpdateCard();
        if (data.hasUpdate) {
          showToast(t.updateAvailableTitle(data.latestVersion));
        } else {
          showToast(t.updateUpToDate(data.currentVersion));
        }
      } catch (err) {
        showToast(getT().updateFail(err.message));
      } finally {
        if (btn) btn.disabled = false;
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    async function triggerSelfUpdate(confirmedTarget = null) {
      if (isUpgradingNow) return;
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const t = getT();
      const hasSnap = Boolean(confirmedTarget && typeof confirmedTarget === 'object');
      const canAuto = hasSnap
        ? Boolean(confirmedTarget.canAutoUpdate)
        : Boolean(lastUpdateCheck?.canAutoUpdate ?? lastStatus?.update?.canAutoUpdate);
      const rawUrl = (hasSnap ? confirmedTarget.releaseUrl : '')
        || lastUpdateCheck?.releaseUrl
        || lastStatus?.update?.releaseUrl
        || 'https://github.com/eosglyph/agy-claude-studio/releases/latest';
      const releaseUrl = typeof resolveSafeReleaseUrl === 'function'
        ? resolveSafeReleaseUrl(rawUrl)
        : 'https://github.com/eosglyph/agy-claude-studio/releases/latest';
      const targetTag = String((hasSnap ? confirmedTarget.targetTag : lastUpdateCheck?.latestTag) || '').trim();
      const targetVer = String((hasSnap ? confirmedTarget.latestVersion : lastUpdateCheck?.latestVersion) || '').trim();
      if (!canAuto) {
        const mode = (hasSnap ? confirmedTarget.updateMode : '') || lastUpdateCheck?.updateMode || lastStatus?.update?.updateMode;
        showToast(mode === 'dirty_git' ? t.upgradeDirtyGit : t.upgradeManual);
        try {
          window.open(releaseUrl, '_blank', 'noopener,noreferrer');
        } catch {}
        return;
      }
      if (hasSnap && !targetTag) {
        return;
      }

      isUpgradingNow = true;
      const btn = document.getElementById('btn-self-update');
      if (btn) btn.disabled = true;
      renderHeaderUpgradePill();
      showToast(t.updateRunning);
      try {
        const res = await apiFetch('/api/self-update', {
          body: JSON.stringify({ targetTag }),
        });
        const data = await res.json();
        if (data?.upgradeState && typeof applyUpgradeStatePatch === 'function') {
          applyUpgradeStatePatch(data.upgradeState);
        }
        if (!res.ok || !data?.ok) {
          if (data?.incompleteRollback || data?.reason === 'archive_rollback_incomplete') {
            if (typeof applyUpgradeStatePatch === 'function') {
              applyUpgradeStatePatch({
                phase: 'restart_required',
                restartRequired: true,
                incompleteRollback: true,
                reason: 'incomplete_rollback',
              });
            }
            renderStaticChrome();
            showToast(t.restartBannerIncompleteTitle || t.upgradeNeedsRestart, 'err');
            return;
          }
          if (handleUpgradeGuardResponse(data)) return;
          if (data?.reason === 'dirty_worktree') {
            showToast(t.upgradeDirtyGit);
            try { window.open(releaseUrl, '_blank', 'noopener,noreferrer'); } catch {}
            return;
          }
          if (data?.reason === 'archive_download_timeout') {
            showToast(t.upgradeTimeout);
            return;
          }
          if (data?.reason === 'archive_checksum_mismatch') {
            showToast(t.upgradeChecksumMismatch);
            return;
          }
          throw new Error(data?.error || data?.reason || 'Error');
        }
        const nextVer = data.version || targetVer || '';
        lastUpdateCheck = { hasUpdate: false, currentVersion: nextVer };
        if (data.reinjectOk === false || data.needsRestart === true || data.upgradeState?.phase === 'restart_required') {
          if (typeof applyUpgradeStatePatch === 'function') {
            applyUpgradeStatePatch(data.upgradeState || {
              phase: 'restart_required',
              restartRequired: true,
              installedVersion: nextVer,
              backendChanged: Boolean(data.backendChanged),
              reinjectOk: data.reinjectOk,
            });
          }
          renderStaticChrome();
          showToast(t.upgradeNeedsRestart);
          await refreshStatus();
          return;
        }
        showToast(t.upgradeReloading(nextVer));
        await refreshStatus();
        setTimeout(() => {
          try {
            window.location.reload();
          } catch {}
        }, 900);
      } catch (err) {
        const curT = getT();
        const isTimeout = err?.name === 'AbortError' || /operation was aborted|timed out/i.test(String(err?.message || ''));
        showToast(isTimeout ? curT.upgradeTimeout : curT.updateFail(err.message));
      } finally {
        isUpgradingNow = false;
        if (btn) btn.disabled = false;
        renderHeaderUpgradePill();
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    async function triggerSyncI18nPack(targetLang, triggerBtn) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const langToSync = typeof targetLang === 'string' && targetLang ? targetLang : (currentConfig?.language || 'zh-CN');
      const btn = triggerBtn || document.getElementById('btn-sync-i18n-pack');
      if (btn) btn.disabled = true;
      try {
        const res = await apiFetch('/api/i18n-pack/sync', {
          body: JSON.stringify({ lang: langToSync }),
        });
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        const t = getT();
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Error');
        }
        if (data.skippedNative) {
          showToast(t.i18nPackNativeEn);
        } else if (data.fallbackToBundled && typeof t.i18nPackBundledFallback === 'function') {
          showToast(t.i18nPackBundledFallback(data.lang || langToSync, data.dictCount || 0));
        } else {
          showToast(t.i18nPackSynced(data.lang || langToSync, data.dictCount || 0, data.ruleCount || 0));
        }
        await refreshStatus();
      } catch (err) {
        showToast(getT().i18nPackSyncFail(err.message));
      } finally {
        if (btn) btn.disabled = false;
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    async function triggerResetI18nPack(targetLang, triggerBtn) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const langToReset = typeof targetLang === 'string' && targetLang ? targetLang : (currentConfig?.language || 'zh-CN');
      const btn = triggerBtn || document.getElementById('btn-reset-i18n-pack');
      if (btn) btn.disabled = true;
      try {
        const res = await apiFetch('/api/i18n-pack/reset', {
          body: JSON.stringify({ lang: langToReset }),
        });
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Error');
        }
        showToast(getT().i18nPackResetOk);
        await refreshStatus();
      } catch (err) {
        showToast(getT().i18nPackSyncFail(err.message));
      } finally {
        if (btn) btn.disabled = false;
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    async function triggerSyncCompat() {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const btn = document.getElementById('btn-sync-compat');
      if (btn) btn.disabled = true;
      try {
        const res = await apiFetch('/api/sync-i18n-compat', {});
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        const t = getT();
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Error');
        }
        if (data.fallbackToBundled && typeof t.compatBundledFallback === 'function') {
          showToast(t.compatBundledFallback(data.pluginCount || 0, data.selectorCount || 0));
        } else {
          showToast(t.compatSynced(data.pluginCount || 0, data.selectorCount || 0));
        }
        await refreshStatus();
      } catch (err) {
        showToast(getT().compatSyncFail(err.message));
      } finally {
        if (btn) btn.disabled = false;
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
    }

    // Event Bindings
    for (const tab of ['chat', 'tools', 'settings']) {
      document.getElementById('tab-btn-' + tab).addEventListener('click', () => {
        if (tab !== 'settings') setResetPrompt(false, false);
        setActiveTab(tab);
      });
    }
    const handleUpgradeTrigger = () => (typeof openUpgradeNotesModal === 'function' ? openUpgradeNotesModal() : triggerSelfUpdate());
    document.getElementById('btn-header-upgrade')?.addEventListener('click', handleUpgradeTrigger);

    const updateSecEl = document.getElementById('update-section');
    const updateHeadEl = document.getElementById('update-section-head');
    if (updateSecEl && updateHeadEl) {
      updateHeadEl.addEventListener('click', () => toggleGroupCollapse('updates', updateSecEl, updateHeadEl));
    }

    const notifySecEl = document.getElementById('notify-section');
    const notifyHeadEl = document.getElementById('notify-section-head');
    if (notifySecEl && notifyHeadEl) {
      notifyHeadEl.addEventListener('click', () => toggleGroupCollapse('notify', notifySecEl, notifyHeadEl));
    }
    syncSettingsAccordionDom();
    renderSettingsRail();

    const ovNotifySecEl = document.getElementById('overview-notify-card');
    const ovNotifyHeadEl = document.getElementById('ov-notify-head');
    if (ovNotifySecEl && ovNotifyHeadEl) {
      ovNotifyHeadEl.addEventListener('click', () => toggleGroupCollapse('ovNotify', ovNotifySecEl, ovNotifyHeadEl));
    }

    document.getElementById('ov-notify-min-duration').addEventListener('change', (e) => {
      notifyConfig.minDurationSec = Number(e.currentTarget.value);
      const settingsDurSel = document.getElementById('notify-min-duration');
      if (settingsDurSel) settingsDurSel.value = String(notifyConfig.minDurationSec);
      void persistNotifyConfig();
    });

    document.getElementById('btn-ov-notify-config').addEventListener('click', () => {
      expandGroupAndScroll('notify', 'notify-section');
    });
    document.getElementById('btn-ov-notify-test').addEventListener('click', (e) => {
      void triggerTestNotify(e.currentTarget);
    });
    document.getElementById('ov-notify-toggle').addEventListener('change', (e) => {
      const wantOn = e.currentTarget.checked;
      if (wantOn && !isNotifyConfiguredClient(notifyConfig)) {
        e.currentTarget.checked = false;
        showToast(getT().notifyNeedConfigToast);
        expandGroupAndScroll('notify', 'notify-section');
        return;
      }
      notifyConfig.enabled = wantOn;
      void persistNotifyConfig();
    });

    document.getElementById('notify-enabled').addEventListener('change', (e) => {
      notifyConfig.enabled = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('notify-channel').addEventListener('change', (e) => {
      notifyConfig.channel = e.currentTarget.value;
      notifyDirty = true;
      renderNotifyCreds();
      updateNotifyBadgesAndDirtyHint();
    });
    document.getElementById('notify-min-duration').addEventListener('change', (e) => {
      notifyConfig.minDurationSec = Number(e.currentTarget.value);
      void persistNotifyConfig();
    });
    document.getElementById('notify-only-idle').addEventListener('change', (e) => {
      notifyConfig.onlyFullyIdle = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('notify-suppress-children')?.addEventListener('change', (e) => {
      notifyConfig.suppressChildNotifications = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('notify-on-error').addEventListener('change', (e) => {
      notifyConfig.notifyOnError = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('notify-skip-canceled').addEventListener('change', (e) => {
      notifyConfig.skipUserCanceled = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('notify-include-summary').addEventListener('change', (e) => {
      notifyConfig.includeSummary = e.currentTarget.checked;
      void persistNotifyConfig();
    });
    document.getElementById('btn-notify-save').addEventListener('click', () => {
      void persistNotifyConfig();
    });
    document.getElementById('btn-notify-test').addEventListener('click', (e) => {
      void triggerTestNotify(e.currentTarget);
    });

    document.getElementById('btn-relaunch').addEventListener('click', triggerRelaunch);
    document.getElementById('btn-restart-relaunch')?.addEventListener('click', triggerRelaunch);
    document.getElementById('btn-check-update').addEventListener('click', triggerCheckUpdate);
    document.getElementById('btn-self-update').addEventListener('click', handleUpgradeTrigger);
    document.getElementById('chk-receive-prerelease')?.addEventListener('change', async (ev) => {
      const enabled = Boolean(ev.target.checked);
      await saveOne('receivePrerelease', enabled);
      await checkUpdateSilently({ force: true });
    });
    document.getElementById('btn-sync-compat').addEventListener('click', triggerSyncCompat);
    document.getElementById('btn-sync-i18n-pack').addEventListener('click', () => triggerSyncI18nPack());
    document.getElementById('btn-reset-i18n-pack').addEventListener('click', () => triggerResetI18nPack());
    document.getElementById('btn-reinject').addEventListener('click', () => postAction('/api/reinject', 'btnReinject'));
    document.getElementById('btn-remove').addEventListener('click', () => postAction('/api/remove', 'btnRemove'));
    const footerActionsRow = document.getElementById('footer-actions-row');
    const fineTuneButton = document.getElementById('btn-fine-tune');
    const resetButton = document.getElementById('btn-reset');
    const resetPrompt = document.getElementById('reset-prompt');
    const resetCancel = document.getElementById('btn-reset-cancel');
    const resetConfirm = document.getElementById('btn-reset-confirm');
    let resetPending = false;

    if (fineTuneButton) {
      fineTuneButton.addEventListener('click', () => {
        if (typeof openFineTuneView === 'function') openFineTuneView();
      });
    }

    function setResetPrompt(open, focus = true) {
      if (resetPending) return;
      resetPrompt.hidden = !open;
      if (footerActionsRow) footerActionsRow.hidden = open;
      resetButton.hidden = open;
      resetButton.setAttribute('aria-expanded', String(open));
      if (focus) (open ? resetCancel : resetButton).focus();
    }

    resetButton.addEventListener('click', () => setResetPrompt(true));
    resetCancel.addEventListener('click', () => setResetPrompt(false));
    resetPrompt.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setResetPrompt(false);
    });
    resetConfirm.addEventListener('click', async () => {
      if (resetPrompt.hidden || resetPending) return;
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      resetPending = resetCancel.disabled = resetConfirm.disabled = true;
      const t = getT();
      try {
        const res = await apiFetch('/api/reset');
        const data = await res.json();
        if (handleUpgradeGuardResponse(data)) return;
        if (!res.ok || data?.ok !== true) throw new Error(data?.error || 'Error');
        currentConfig = data.config;
      } catch (err) {
        showToast(t.actionFail(t.btnReset, err.message), 'err');
        return;
      } finally {
        resetPending = resetCancel.disabled = resetConfirm.disabled = false;
        if (typeof renderPendingRestartState === 'function') renderPendingRestartState();
      }
      setResetPrompt(false, false);
      const cleared = resetStudioUiPreferences();
      lastUpdateCheck = null;
      syncHostThemeAttr();
      renderStaticChrome();
      renderForm(currentConfig, { force: true });
      syncSettingsAccordionDom();
      document.getElementById('tab-btn-chat').focus();
      showToast(cleared ? t.actionOk(t.btnReset) : t.resetPrefsUnavailable, cleared ? 'ok' : 'err');
    });
    document.getElementById('btn-refresh').addEventListener('click', refreshStatus);

