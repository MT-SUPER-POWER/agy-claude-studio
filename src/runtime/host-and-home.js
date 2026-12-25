(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createHostAndHome(runtime) {
  const {
    usageCore, rippleCore, domTranslator, STORAGE_USAGE_CACHE_KEY, setTimeout, clearTimeout,
    requestAnimationFrame, cancelAnimationFrame, snapshotWaiters, getLang, uiText, isDarkTheme,
    scheduleSync, onStoreChanged,
  } = runtime;

  // ── Antigravity React Fiber & Store Bridge ─────────────────────────────
  let cachedSvc = null;
  let cachedStore = null;
  let cachedTrajCtx = null;
  let trajCtxScannedAnchorCount = -1;
  let lastTrajAnchorEl = null;
  let storeUnsub = null;
  let storeDebounce = null;
  const cloudOnlyCascadeIds = new Set();
  const watchedAgentProviders = new Map(); // cascadeId -> { provider, disposable, timer }

  // Observe existing Redux summaries in the renderer, never trajectories or message text.
  // The Stop Hook and OS notifications are intentionally not part of this feature.
  const unreadCleanupKey = Symbol.for('ag-cs.window-unread-cleanup');
  let unread = null;

  function isWindowAway() {
    return document.hidden === true || document.hasFocus?.() === false;
  }

  function renderUnreadPrefix() {
    if (!unread?.count || !document.head) return;
    let title = document.head.querySelector('title');
    if (!title) {
      title = document.createElement('title');
      document.head.appendChild(title);
      unread.createdTitle = title;
    }
    // Own one Text node, not the host title string. A host rewrite/replacement detaches
    // our prefix; a change to a host text node needs no intervention at all.
    const label = '(' + unread.count + ') ';
    if (unread.prefix?.parentNode !== title || unread.prefix.data !== unread.label) {
      if (unread.prefix && unread.prefix.data === unread.label) unread.prefix.remove();
      unread.prefix = document.createTextNode(label);
    }
    if (unread.prefix !== title.firstChild) title.insertBefore(unread.prefix, title.firstChild);
    if (unread.prefix.data !== label) unread.prefix.data = label;
    unread.label = label;
    if (!unread.observer) {
      unread.observer = new MutationObserver(renderUnreadPrefix);
      unread.observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    }
  }

  function clearUnreadPrefix() {
    if (!unread) return;
    unread.count = 0;
    unread.observer?.disconnect();
    unread.observer = null;
    if (unread.prefix && unread.prefix.data === unread.label) unread.prefix.remove();
    unread.prefix = null;
    if (unread.createdTitle && !unread.createdTitle.hasChildNodes()) unread.createdTitle.remove();
    unread.createdTitle = null;
  }

  function onUnreadVisibility() {
    if (!isWindowAway()) clearUnreadPrefix();
  }

  function teardownWindowUnreadBadge() {
    if (!unread) return;
    window?.removeEventListener?.('focus', clearUnreadPrefix);
    document?.removeEventListener?.('visibilitychange', onUnreadVisibility);
    clearUnreadPrefix();
    unread = null;
    if (globalThis[unreadCleanupKey] === teardownWindowUnreadBadge) delete globalThis[unreadCleanupKey];
  }

  const CLEAN_TERMINATION_REASONS = new Set([0, 4, 8, 9, 10]);
  const CLEAN_TERMINATION_REASON_RE =
    /^(?:EXECUTOR_TERMINATION_REASON_)?(?:UNSPECIFIED|NO_TOOL_CALL|TERMINAL_STEP_TYPE|TERMINAL_CUSTOM_HOOK|INJECTED_RESPONSE)$/i;

  function isCleanTerminationReason(reason) {
    if (reason == null || reason === '') return true;
    if (typeof reason === 'number') return CLEAN_TERMINATION_REASONS.has(reason);
    if (typeof reason === 'string') return CLEAN_TERMINATION_REASON_RE.test(reason);
    return false;
  }

  function isSummaryEntryRunning(sum) {
    const status = sum?.status;
    return (
      status === 2 ||
      /^(?:(?:CASCADE_(?:RUN_)?STATUS|RUN_STATE)_)?RUNNING$/i.test(status) ||
      Boolean(sum?.notFullyIdle) ||
      sum?.fullyIdle === false ||
      sum?.hasRunningSubagents === true ||
      sum?.hasActiveChildren === true
    );
  }

  const studioActivity = { store: null, primary: null, fallback: null, initialized: false, runningKey: '' };

  function observeStudioActivitySummaries() {
    if (!cachedStore || runtime.destroyed || typeof runtime.notifyStudioIframesActivityHint !== 'function') return;
    try {
      const state = cachedStore.getState();
      const primary = state?.trajectorySummaries?.summaries;
      const fallback = state?.cascadeTrajectorySummaries;
      if (studioActivity.primary === primary && studioActivity.fallback === fallback && studioActivity.store === cachedStore) return;
      const unwrap = (entry) => entry?.summary && typeof entry.summary === 'object' ? entry.summary : entry;
      const runningIds = [];
      const seen = new Set();
      const check = (id, entry) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const sum = unwrap(entry);
        if (sum && isSummaryEntryRunning(sum)) runningIds.push(id);
      };
      if (primary) for (const id of Object.keys(primary)) check(id, primary[id]);
      if (fallback) for (const id of Object.keys(fallback)) check(id, fallback[id]);
      runningIds.sort();
      const nextKey = runningIds.join(',');
      const prevInitialized = studioActivity.initialized && studioActivity.store === cachedStore;
      const prevKey = studioActivity.runningKey;
      Object.assign(studioActivity, { store: cachedStore, primary, fallback, initialized: true, runningKey: nextKey });
      if (prevInitialized && nextKey !== prevKey) {
        runtime.notifyStudioIframesActivityHint({ running: runningIds.length > 0, reason: 'summary' });
      }
    } catch {
      studioActivity.store = null;
      studioActivity.initialized = false;
      studioActivity.runningKey = '';
    }
  }

  function observeUnreadSummaries() {
    if (!unread || !cachedStore || runtime.destroyed) return;
    try {
      const state = cachedStore.getState();
      const primary = state?.trajectorySummaries?.summaries;
      const fallback = state?.cascadeTrajectorySummaries;
      // Immutable Redux slices: unrelated dispatches cost a pair of identity checks.
      if (unread.primary === primary && unread.fallback === fallback && unread.store === cachedStore) return;
      const previous = unread.store === cachedStore ? unread.running : null;
      const unwrap = (entry) => entry?.summary && typeof entry.summary === 'object' ? entry.summary : entry;
      const sideQuestionIds = new Set();
      for (const source of [primary, fallback]) {
        for (const entry of Object.values(source || {})) {
          const annotations = unwrap(entry)?.annotations;
          if (Array.isArray(annotations?.sideQuestionCascadeIds)) {
            for (const id of annotations.sideQuestionCascadeIds) sideQuestionIds.add(id);
          }
          for (const id of Object.keys(annotations?.sideQuestionTitles || {})) sideQuestionIds.add(id);
        }
      }
      const running = new Map();
      let completed = 0;
      const visit = (id, entry, source) => {
        const sum = unwrap(entry);
        if (sideQuestionIds.has(id) || sum?.isSideQuestion ||
            sum?.trajectoryMetadata?.subagentSpec || sum?.trajectoryMetadata?.parentConversationId) return;
        const status = sum?.status;
        if (isSummaryEntryRunning(sum)) {
          running.set(id, source);
        } else if (previous?.get(id) === source &&
          (status === 1 || /^(?:(?:CASCADE_(?:RUN_)?STATUS|RUN_STATE)_)?(?:IDLE|COMPLETED)$/i.test(status))) {
          // Unknown termination codes are not proof of success. Some summaries expose
          // just the run enum; others also distinguish cancellation/error from clean idle.
          if (!isCleanTerminationReason(sum.latestExecutorTerminationReason)) return;
          completed++;
        }
      };
      if (fallback) for (const id of Object.keys(fallback)) {
        if (!primary || !Object.hasOwn(primary, id)) visit(id, fallback[id], 'fallback');
      }
      if (primary) for (const id of Object.keys(primary)) visit(id, primary[id], 'primary');
      Object.assign(unread, { primary, fallback, store: cachedStore, running });
      if (completed && isWindowAway()) {
        unread.count += completed;
        renderUnreadPrefix();
      }
    } catch {
      // An unreadable snapshot is a discontinuity, not a transition.
      unread.store = null;
      unread.running = null;
    }
  }

  function syncWindowUnreadConfig() {
    if (runtime.cfg.windowUnreadBadge !== true) return teardownWindowUnreadBadge();
    if (unread) return;
    globalThis[unreadCleanupKey]?.();
    unread = { count: 0 };
    globalThis[unreadCleanupKey] = teardownWindowUnreadBadge;
    window?.addEventListener?.('focus', clearUnreadPrefix);
    document?.addEventListener?.('visibilitychange', onUnreadVisibility);
    observeUnreadSummaries();
  }

  function pollUnreadStore() {
    if (!cachedStore) {
      if (unread || typeof runtime.notifyStudioIframesActivityHint === 'function') ensureHooks(true);
      return;
    }
    if (unread && !storeUnsub) observeUnreadSummaries();
    if (!storeUnsub) observeStudioActivitySummaries();
  }

  function sameCascadeId(a, b) {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sa || !sb) return false;
    if (sa === sb) return true;
    const tailA = sa.includes('/') ? sa.split('/').pop() : sa;
    const tailB = sb.includes('/') ? sb.split('/').pop() : sb;
    return Boolean(tailA && tailA === tailB);
  }

  function isTrajectoriesContext(v) {
    if (!v || typeof v !== 'object') return false;
    return (
      typeof v.getAgentStates === 'function' ||
      (typeof v.peek === 'function' && typeof v.subscribe === 'function')
    );
  }

  function isAppRootStore(s) {
    if (!s || typeof s.getState !== 'function') return false;
    try {
      const st = s.getState();
      return Boolean(
        st &&
          typeof st === 'object' &&
          ('trajectorySummaries' in st ||
            'cascadeTrajectorySummaries' in st ||
            'userStatus' in st ||
            'modelQuotaApi' in st ||
            'conversation' in st)
      );
    } catch {
      return false;
    }
  }

  function ensureHooks(allowPartial = false) {
    if (runtime.destroyed) return null;
    const anchors = document.querySelectorAll(
      '[data-testid="conversation-view"], [data-testid="agent-input-box"], [data-testid="agent-response"], [data-testid="conversation-row-sidebar"], [data-testid="new-conversation-button"], [data-testid="home-greeting"]'
    );
    const primaryAnchor = anchors[0] || null;
    if (
      cachedSvc &&
      cachedStore &&
      isAppRootStore(cachedStore) &&
      (cachedTrajCtx || (trajCtxScannedAnchorCount === anchors.length && lastTrajAnchorEl === primaryAnchor))
    ) {
      return { svc: cachedSvc, store: cachedStore, trajCtx: cachedTrajCtx };
    }
    let bestRootStore = isAppRootStore(cachedStore) ? cachedStore : null;
    let fallbackStore = cachedStore || null;
    for (const el of anchors) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = key && el[key]; f && !(cachedSvc && bestRootStore && cachedTrajCtx); f = f.return) {
        const p = f.memoizedProps;
        if (p && p.store && typeof p.store.getState === 'function') {
          if (isAppRootStore(p.store)) bestRootStore = bestRootStore || p.store;
          else if (!fallbackStore) fallbackStore = p.store;
        }
        for (let d = f.dependencies && f.dependencies.firstContext; d; d = d.next) {
          const v = d.memoizedValue;
          if (!v || typeof v !== 'object') continue;
          if (!cachedSvc && typeof v.getCascadeTrajectory === 'function') cachedSvc = v;
          if (!cachedTrajCtx && isTrajectoriesContext(v)) cachedTrajCtx = v;
          if (v.store && typeof v.store.getState === 'function') {
            if (isAppRootStore(v.store)) bestRootStore = bestRootStore || v.store;
            else if (!fallbackStore) fallbackStore = v.store;
          }
        }
      }
      if (cachedSvc && bestRootStore && cachedTrajCtx) break;
    }
    trajCtxScannedAnchorCount = anchors.length;
    lastTrajAnchorEl = primaryAnchor;
    const chosenStore = bestRootStore || fallbackStore;
    if (chosenStore && chosenStore !== cachedStore) {
      if (storeUnsub) {
        try {
          storeUnsub();
        } catch {}
        storeUnsub = null;
      }
      cachedStore = chosenStore;
      observeUnreadSummaries();
      observeStudioActivitySummaries();
    }
    if (cachedStore && !storeUnsub && typeof cachedStore.subscribe === 'function') {
      storeUnsub = cachedStore.subscribe(() => {
        // Capture the edge and focus state now; a fast turn may finish inside the UI debounce.
        if (unread) observeUnreadSummaries();
        observeStudioActivitySummaries();
        if (runtime.destroyed || storeDebounce) return;
        storeDebounce = setTimeout(() => {
          storeDebounce = null;
          if (!runtime.destroyed) onStoreChanged();
        }, 150);
      });
    }
    if (cachedSvc && cachedStore) return { svc: cachedSvc, store: cachedStore, trajCtx: cachedTrajCtx };
    if (allowPartial && (cachedSvc || cachedStore || cachedTrajCtx)) {
      return { svc: cachedSvc, store: cachedStore, trajCtx: cachedTrajCtx };
    }
    return null;
  }

  function findCascadeAgentStateProvider(cascadeId, scopeEl, opts = null) {
    const id = String(cascadeId || '').trim();
    const peekFromTrajCtx = (ctx) => {
      if (!ctx || !id) return null;
      try {
        if (typeof ctx.peek === 'function') {
          const p = ctx.peek(id);
          if (p && typeof p.getState === 'function') return p;
        }
        if (typeof ctx.getAgentStates === 'function') {
          const states = ctx.getAgentStates();
          if (states instanceof Map) {
            const direct = states.get(id);
            if (direct?.provider && typeof direct.provider.getState === 'function') return direct.provider;
            if (!opts?.fastOnly) {
              for (const [k, entry] of states.entries()) {
                if (sameCascadeId(k, id) && entry?.provider && typeof entry.provider.getState === 'function') {
                  return entry.provider;
                }
              }
            }
          } else if (states && typeof states === 'object') {
            const direct = states[id];
            if (direct?.provider && typeof direct.provider.getState === 'function') return direct.provider;
          }
        }
      } catch {}
      return null;
    };

    const fromCached = peekFromTrajCtx(cachedTrajCtx);
    if (fromCached) return fromCached;
    if (opts?.fastOnly) return null;

    const probes = [];
    if (scopeEl) probes.push(scopeEl);
    const cv = document.querySelector('[data-testid="conversation-view"]');
    if (cv && !probes.includes(cv)) probes.push(cv);
    const ib = document.querySelector('[data-testid="agent-input-box"]');
    if (ib && !probes.includes(ib)) probes.push(ib);

    for (const el of probes) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = key && el[key], depth = 0; f && depth < 80; f = f.return, depth++) {
        for (let d = f.dependencies && f.dependencies.firstContext; d; d = d.next) {
          const v = d.memoizedValue;
          if (!v || typeof v !== 'object') continue;
          if (!cachedTrajCtx && isTrajectoriesContext(v)) {
            cachedTrajCtx = v;
            const hit = peekFromTrajCtx(v);
            if (hit) return hit;
          }
          const prov = v.cascadeContext?.state?.agentStateProvider || v.agentStateProvider;
          if (prov && typeof prov.getState === 'function') {
            try {
              const pCid = prov.getState()?.conversationId || '';
              if (!id || !pCid || sameCascadeId(pCid, id)) return prov;
            } catch {}
          }
        }
      }
    }
    return null;
  }

  function unwatchAgentStateProvider(cascadeId) {
    const rec = watchedAgentProviders.get(cascadeId);
    if (!rec) return;
    watchedAgentProviders.delete(cascadeId);
    if (rec.timer) {
      clearTimeout(rec.timer);
      rec.timer = null;
    }
    try {
      if (typeof rec.disposable === 'function') rec.disposable();
      else if (rec.disposable && typeof rec.disposable.dispose === 'function') rec.disposable.dispose();
    } catch {}
  }

  function unwatchAllAgentStateProviders() {
    for (const id of Array.from(watchedAgentProviders.keys())) {
      unwatchAgentStateProvider(id);
    }
  }

  function unwatchDotOnlyAgentStateProviders(keepCascadeIds = null) {
    for (const [id, rec] of Array.from(watchedAgentProviders.entries())) {
      if (!rec?.dotOnly) continue;
      if (keepCascadeIds && keepCascadeIds.has(id)) continue;
      unwatchAgentStateProvider(id);
    }
  }

  function watchAgentStateProvider(cascadeId, provider, opts = null) {
    if (runtime.destroyed || !cascadeId || !provider || typeof provider.onDidChange !== 'function') return;
    const dotOnly = Boolean(opts?.dotOnly);
    const existing = watchedAgentProviders.get(cascadeId);
    if (existing && existing.provider === provider) {
      if (!dotOnly && existing.dotOnly) existing.dotOnly = false;
      return;
    }
    if (existing) unwatchAgentStateProvider(cascadeId);
    if (watchedAgentProviders.size >= 4) {
      for (const oldId of watchedAgentProviders.keys()) {
        if (oldId !== cascadeId) {
          unwatchAgentStateProvider(oldId);
          break;
        }
      }
    }
    const rec = { provider, disposable: null, timer: null, dotOnly };
    try {
      rec.disposable = provider.onDidChange(() => {
        if (runtime.destroyed || rec.timer) return;
        rec.timer = setTimeout(() => {
          rec.timer = null;
          if (runtime.destroyed) return;
          const cacheEntry = runtime.activeTrajCache.get(cascadeId);
          if (cacheEntry) cacheEntry.dirty = true;
          scheduleSync();
        }, 150);
      });
      watchedAgentProviders.set(cascadeId, rec);
    } catch {}
  }

  function hasUsableAgentState(state) {
    if (!state || typeof state !== 'object') return false;
    const slice = state.trajectorySlice;
    if (Array.isArray(slice?.stepsInSlice) && slice.stepsInSlice.length > 0) return true;
    if (Array.isArray(state.steps) && state.steps.length > 0) return true;
    if (state.contextWindowUsage && Number(state.contextWindowUsage.estimatedTokensUsed || 0) > 0) return true;
    return false;
  }

  function isCloudOnlyTrajectoryError(err) {
    const msg = String(err?.message || err || '');
    return /unimplemented|cloudproxy|GetConversation/i.test(msg);
  }

  async function fetchAgentStateSnapshot(cascadeId, h, timeoutMs = 3500) {
    if (!cascadeId || runtime.destroyed) return null;
    let prov = null;
    let cleanup = null;
    try {
      if (typeof h?.trajCtx?.subscribe === 'function') {
        const sub = h.trajCtx.subscribe(cascadeId);
        if (sub?.agentStateProvider && typeof sub.agentStateProvider.getState === 'function') {
          prov = sub.agentStateProvider;
          cleanup = () => {
            try {
              if (typeof sub.unsubscribe === 'function') sub.unsubscribe();
            } catch {}
          };
        }
      }
      if (!prov && typeof h?.svc?.createAgentStateProviderForConvo === 'function') {
        const created = h.svc.createAgentStateProviderForConvo(cascadeId);
        if (created && typeof created.getState === 'function') {
          prov = created;
          cleanup = () => {
            try {
              if (typeof created.dispose === 'function') created.dispose();
            } catch {}
          };
        }
      }
      if (!prov) return null;
      const initial = prov.getState();
      if (hasUsableAgentState(initial)) return initial;
      if (typeof prov.onDidChange === 'function' && timeoutMs > 0) {
        await new Promise((resolve) => {
          let settled = false;
          let disp = null;
          const finish = () => {
            if (settled) return;
            settled = true;
            snapshotWaiters.delete(finish);
            clearTimeout(timer);
            try {
              if (typeof disp === 'function') disp();
              else if (disp && typeof disp.dispose === 'function') disp.dispose();
            } catch {}
            resolve();
          };
          snapshotWaiters.add(finish);
          const timer = setTimeout(finish, timeoutMs);
          try {
            disp = prov.onDidChange(() => {
              try {
                if (hasUsableAgentState(prov.getState())) finish();
              } catch {}
            });
          } catch {
            finish();
          }
          try {
            if (hasUsableAgentState(prov.getState())) finish();
          } catch {}
        });
      }
      return runtime.destroyed ? null : prov.getState();
    } catch {
      return null;
    } finally {
      if (cleanup) cleanup();
    }
  }

  function normalizeAgentStatePayload(state, cascadeId) {
    if (!state || typeof state !== 'object') return null;
    if (typeof usageCore?.normalizeAgentStateToTrajectory === 'function') {
      return usageCore.normalizeAgentStateToTrajectory(state, cascadeId);
    }
    const slice = state.trajectorySlice || {};
    return {
      trajectory: {
        cascadeId: String(cascadeId || state.conversationId || slice.conversationId || ''),
        steps: Array.isArray(slice.stepsInSlice) ? slice.stepsInSlice : Array.isArray(state.steps) ? state.steps : [],
        generatorMetadata: slice.generatorMetadatasInSlice ?? state.generatorMetadata ?? [],
        executorMetadatas: Array.isArray(slice.executorMetadatasInSlice)
          ? slice.executorMetadatasInSlice
          : Array.isArray(state.executorMetadatas) ? state.executorMetadatas
          : state.executorMetadata
          ? [state.executorMetadata]
          : [],
        contextWindowUsage: state.contextWindowUsage || null,
        agentStatus: Number(state.status || 0),
        fullyIdle: typeof state.fullyIdle === 'boolean' ? state.fullyIdle : undefined,
      },
    };
  }

  // Step count is a conservative proxy, not a database-size measurement. Never wake a
  // large/unknown local history just to draw Home. An active HUD may need the real steps.
  const MAX_HOME_FULL_STEPS = 256;
  const HOME_BATCH_SIZE = 2;
  const HOME_VISIT_BUDGET = 6;
  const HOME_FULL_MAX_AGE_MS = 30 * 86400000;

  function timeSec(ts) {
    if (!ts) return 0;
    if (typeof ts === 'object' && ts.seconds != null) return Number(ts.seconds) + Number(ts.nanos || 0) / 1e9;
    if (typeof usageCore?.tsSec === 'function') return Number(usageCore.tsSec(ts)) || 0;
    return typeof ts === 'string' ? Date.parse(ts) / 1000 || 0 : Number(ts) || 0;
  }

  function readProviderState(provider) {
    try { return provider?.getState?.() || null; } catch { return null; }
  }

  function freshLocalSteps(state, id, sum) {
    const slice = state?.trajectorySlice;
    const ids = [state?.conversationId, slice?.conversationId].filter(Boolean);
    if (!ids.length || ids.some((v) => !sameCascadeId(v, id))) return null;
    const steps = slice ? slice.stepsInSlice : state.steps;
    if (!Array.isArray(steps) || !steps.length || Number(steps[0]?.metadata?.sourceTrajectoryStepInfo?.stepIndex || 0) !== 0) return null;
    if ([slice?.stepOffset, slice?.stepsSlice?.startIndex].some((v) => v != null && Number(v) !== 0)) return null;
    // Without an advertised length, the visible tail cannot establish full coverage.
    const total = slice?.totalStepsLength ?? sum?.stepCount;
    if (steps.length !== Number(total) || steps.length < Number(sum?.stepCount || 0)) return null;
    if (sum?.status && state.status && String(sum.status) !== String(state.status)) return null;
    const last = steps[steps.length - 1]?.metadata;
    const modified = timeSec(sum?.lastModifiedTime);
    const stateTime = Math.max(timeSec(state.lastModifiedTime), timeSec(slice?.lastModifiedTime),
      timeSec(last?.createdAt), timeSec(last?.viewableAt), timeSec(last?.finishedGeneratingAt));
    if (modified && stateTime < modified) return null;
    return steps;
  }

  function completeLocalPayload(state, steps, id, forHud = false) {
    if (!steps) return null;
    const slice = state.trajectorySlice || {};
    const gm = slice.generatorMetadatasInSlice ?? state.generatorMetadata;
    if (!Array.isArray(gm) || !gm.length) return null;
    // A full step range can still be paired with a truncated metadata range.
    if ([slice.generatorMetadataOffset, slice.generatorMetadatasSlice?.startIndex,
      slice.executorMetadataOffset, slice.executorMetadatasSlice?.startIndex].some((v) => v != null && Number(v) !== 0)) return null;
    if (slice.totalGeneratorMetadatasLength != null && Number(slice.totalGeneratorMetadatasLength) !== gm.length) return null;
    const executors = slice.executorMetadatasInSlice ?? state.executorMetadatas;
    if (slice.totalExecutorMetadatasLength != null && Number(slice.totalExecutorMetadatasLength) !==
        (executors?.length ?? (state.executorMetadata ? 1 : 0))) return null;
    // With no coverage counter, a GM stub or an unexplained planner turn isn't proof.
    const covered = new Set();
    for (const row of gm) {
      if (row?.metadata?.value?.usage || row?.chatModel?.usage) {
        for (const index of Array.isArray(row.stepIndices) ? row.stepIndices : []) {
          if (Number.isInteger(Number(index)) && steps[Number(index)]) covered.add(Number(index));
        }
      }
    }
    if (!covered.size || steps.some((step, i) => step?.step?.case === 'plannerResponse' &&
      !covered.has(i))) return null;
    if (forHud && !Array.isArray(executors) && !state.executorMetadata && !state.contextWindowUsage &&
        !gm.some((row) => (row?.metadata?.value || row?.chatModel)?.chatStartMetadata?.contextWindowMetadata)) return null;
    const payload = normalizeAgentStatePayload(state, id);
    const t = payload?.response?.trajectory || payload?.trajectory || payload;
    return t?.steps?.length === steps.length && t.generatorMetadata?.length === gm.length &&
      Number(t.stepOffset || 0) === 0 ? payload : null;
  }

  // Share only in-flight full reads, never retain a potentially huge raw response.
  const fullReadsByService = new WeakMap();
  const fullWaiters = [];
  let activeFullReads = 0;
  function readFullTrajectory(svc, cascadeId, shouldContinue, timeoutMs = 0) {
    let fullReads = fullReadsByService.get(svc);
    if (!fullReads) fullReadsByService.set(svc, (fullReads = new Map()));
    const hasCancel = typeof shouldContinue === 'function';
    const hasTimeout = Number(timeoutMs) > 0;
    if (!hasTimeout && fullReads.has(cascadeId)) return fullReads.get(cascadeId);
    const alive = () => !runtime.destroyed && (!hasCancel || shouldContinue());
    if (!alive()) return Promise.resolve(null);
    const pending = (async () => {
      const deadline = hasTimeout ? Date.now() + timeoutMs : 0;
      let acquired = false;
      if (activeFullReads >= 2) {
        acquired = await new Promise((resolve) => {
          let waitTimer = null;
          const waiter = () => {
            if (waitTimer) clearTimeout(waitTimer);
            resolve(true);
          };
          fullWaiters.push(waiter);
          if (hasTimeout) {
            const rem = Math.max(1, deadline - Date.now());
            waitTimer = setTimeout(() => {
              const idx = fullWaiters.indexOf(waiter);
              if (idx >= 0) fullWaiters.splice(idx, 1);
              resolve(false);
            }, rem);
          }
        });
        if (!acquired) return null;
      } else {
        activeFullReads++;
        acquired = true;
      }
      let released = false;
      const releaseSlot = () => {
        if (released || !acquired) return;
        released = true;
        const next = fullWaiters.shift();
        if (next) next();
        else activeFullReads--;
      };
      try {
        if (!alive()) return null;
        if (!hasTimeout) return await svc.getCascadeTrajectory({ cascadeId });
        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;
        let timer = null;
        const rpc = Promise.resolve().then(() => svc.getCascadeTrajectory({ cascadeId }));
        rpc.catch(() => {});
        try {
          return await Promise.race([
            rpc,
            new Promise((resolve) => {
              timer = setTimeout(() => {
                releaseSlot();
                resolve(null);
              }, remaining);
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      } finally {
        releaseSlot();
      }
    })();
    const cleanup = () => {
      if (fullReads.get(cascadeId) === pending) fullReads.delete(cascadeId);
    };
    pending.then(cleanup, cleanup);
    if (!hasCancel && !hasTimeout) fullReads.set(cascadeId, pending);
    return pending;
  }

  async function resolveTrajectoryPayload(cascadeId, sum, h, opts = {}) {
    if (!cascadeId) return null;
    const isCancelled = () => typeof opts.shouldContinue === 'function' && !opts.shouldContinue();
    if (isCancelled()) return null;
    const isCloud = Boolean(sum?.cloud === true || cloudOnlyCascadeIds.has(cascadeId));
    const liveProv = findCascadeAgentStateProvider(cascadeId, opts.scopeEl, opts.fastProviderOnly ? { fastOnly: true } : null);
    const liveState = readProviderState(liveProv);
    const resolveWatchOpts = () => {
      const isDot = typeof opts.isDotOnly === 'function' ? opts.isDotOnly() : Boolean(opts.dotOnly);
      return isDot ? { dotOnly: true } : null;
    };
    if (liveProv && isCloud && !isCancelled()) {
      watchAgentStateProvider(cascadeId, liveProv, resolveWatchOpts());
    }

    if (isCloud) {
      if (hasUsableAgentState(liveState)) {
        return normalizeAgentStatePayload(liveState, cascadeId);
      }
      if (!liveProv || opts.allowTempStream) {
        if (isCancelled()) return null;
        const snap = await fetchAgentStateSnapshot(cascadeId, h, opts.timeoutMs || 3500);
        if (isCancelled()) return null;
        if (hasUsableAgentState(snap)) return normalizeAgentStatePayload(snap, cascadeId);
        if (snap) return normalizeAgentStatePayload(snap, cascadeId);
      }
      return liveState ? normalizeAgentStatePayload(liveState, cascadeId) : null;
    }

    const complete = completeLocalPayload(liveState, freshLocalSteps(liveState, cascadeId, sum), cascadeId, true);
    if (complete) {
      if (opts.watchLive && !isCancelled()) watchAgentStateProvider(cascadeId, liveProv, resolveWatchOpts());
      return complete;
    }

    if (typeof h?.svc?.getCascadeTrajectory === 'function') {
      try {
        const res = await readFullTrajectory(h.svc, cascadeId, opts.shouldContinue, opts.fullTimeoutMs || 0);
        if (isCancelled()) return null;
        const traj = res?.response?.trajectory || res?.trajectory || res;
        if (
          res &&
          ((Array.isArray(traj?.steps) && traj.steps.length > 0) ||
            (Array.isArray(traj?.generatorMetadata) && traj.generatorMetadata.length > 0) ||
            !hasUsableAgentState(liveState))
        ) {
          return res;
        }
      } catch (err) {
        if (isCloudOnlyTrajectoryError(err)) {
          cloudOnlyCascadeIds.add(cascadeId);
          if (liveProv && !isCancelled()) watchAgentStateProvider(cascadeId, liveProv, resolveWatchOpts());
        }
      }
    }

    if (isCancelled()) return null;
    // Local slices are not authoritative on RPC failure either. Keep any previous HUD
    // data instead of publishing a truncated replacement. Unknown-cloud discovery above
    // retains its original provider/snapshot fallback.
    if (!cloudOnlyCascadeIds.has(cascadeId) && (typeof h?.svc?.getCascadeTrajectory === 'function' || sum?.cloud === false)) {
      if (!liveProv && opts.allowTempStream !== false && !isCancelled()) {
        const snap = await fetchAgentStateSnapshot(cascadeId, h, opts.timeoutMs || 3500);
        if (isCancelled()) return null;
        return completeLocalPayload(snap, freshLocalSteps(snap, cascadeId, sum), cascadeId, true);
      }
      return null;
    }
    if (hasUsableAgentState(liveState)) {
      if (liveProv && !isCancelled()) watchAgentStateProvider(cascadeId, liveProv, resolveWatchOpts());
      return normalizeAgentStatePayload(liveState, cascadeId);
    }
    if (opts.allowTempStream !== false && !isCancelled()) {
      const snap = await fetchAgentStateSnapshot(cascadeId, h, opts.timeoutMs || 3500);
      if (snap) return normalizeAgentStatePayload(snap, cascadeId);
    }
    return liveState ? normalizeAgentStatePayload(liveState, cascadeId) : null;
  }

  function getDisplayName() {
    const h = ensureHooks(true);
    const raw = String(h?.store?.getState()?.userStatus?.name || '').trim();
    if (!raw) return '';
    return raw.split(/\s+/)[0] || raw;
  }

  function normalizeCascadeId(raw) {
    const s = String(raw || '').trim();
    if (!s || s === 'conversation') return '';
    const m = s.match(/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
    return m ? m[1] : s;
  }

  const HIDDEN_VIEW = '[hidden], [aria-hidden="true"], [data-visible="false"]';
  const SECONDARY_VIEW = '[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]';
  const NON_HOME_VIEW = HIDDEN_VIEW + ', ' + SECONDARY_VIEW + ', [data-testid="conversation-view"]';
  const HOME_GREETING = '[data-testid="home-greeting"]';

  function isHostViewHidden(node) {
    if (!node || node.closest?.(HIDDEN_VIEW)) return true;
    if (node.checkVisibility?.({ visibilityProperty: true }) !== false) return false;
    // display:contents has no box of its own, even when its descendants are visible.
    if (typeof getComputedStyle !== 'function' || getComputedStyle(node).display !== 'contents') return true;
    for (let cur = node; cur; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    }
    return false;
  }

  function eligibleHomeNode(node) {
    return node && !node.closest?.(NON_HOME_VIEW) && !isHostViewHidden(node);
  }

  function findHomeGreeting(home) {
    const first = home?.querySelector(HOME_GREETING);
    if (!first || eligibleHomeNode(first)) return first || null;
    return Array.from(home.querySelectorAll(HOME_GREETING)).find(eligibleHomeNode) || null;
  }

  function findHomeRoot() {
    const legacy = document.querySelector('.agy-home');
    if (eligibleHomeNode(legacy)) return legacy;
    if (legacy) {
      for (const home of document.querySelectorAll('.agy-home')) {
        if (eligibleHomeNode(home)) return home;
      }
    }
    // A greeting without the old wrapper is meaningful inside a dedicated sheet.
    // Never promote body, the split shell, a chat or a secondary pane to Home.
    for (const greeting of document.querySelectorAll(HOME_GREETING)) {
      if (!eligibleHomeNode(greeting)) continue;
      const sheet = greeting.closest?.('.agy-sheet');
      if (sheet && sheet !== greeting && sheet !== document.body && sheet !== document.documentElement &&
          !sheet.querySelector('[data-testid="conversation-view"], [data-testid="aux-pane-split"], [data-testid="side-panel-v2"], [data-side-panel-strip], [data-testid="sidecar-iframe-slot"]')) {
        return sheet;
      }
    }
    return null;
  }

  function isHomeComposer(node, home) {
    if (!node || node.closest?.(NON_HOME_VIEW)) return false;
    const scope = node.closest?.('.agy-home') || node.closest?.('.agy-sheet');
    return Boolean(scope && scope === (home === undefined ? findHomeRoot() : home));
  }

  function pickPrimaryComposer(cards, home) {
    const available = cards.filter(card => !isHostViewHidden(card));
    // Keep the host's main chat primary in mixed/split layouts.
    return available.find(card => !card.closest?.(SECONDARY_VIEW) && card.closest?.('[data-testid="conversation-view"]')) ||
      available.find(card => isHomeComposer(card, home)) ||
      available.find(card => !card.closest?.(SECONDARY_VIEW)) || available[0] || null;
  }

  function resolveCascadeId(inputBox, opts = {}) {
    if (isHomeComposer(inputBox)) return ''; // A reused input may still carry the previous chat ID.
    if (inputBox) {
      const selfAttrId = normalizeCascadeId(inputBox.getAttribute?.('data-cascade-id'));
      if (selfAttrId) return selfAttrId;
    }
    if (opts?.viewScopedOnly && !inputBox) return '';
    const cv = inputBox ? inputBox.closest('[data-testid="conversation-view"]') : document.querySelector('[data-testid="conversation-view"]');
    if (cv) {
      const attrId = normalizeCascadeId(cv.getAttribute('data-cascade-id'));
      if (attrId) return attrId;
    }
    const readIdFromObj = (obj) => {
      if (!obj || typeof obj !== 'object') return '';
      if (typeof obj.cascadeId === 'string') {
        const id = normalizeCascadeId(obj.cascadeId);
        if (id) return id;
      }
      if (typeof obj.conversationId === 'string') {
        const id = normalizeCascadeId(obj.conversationId);
        if (id) return id;
      }
      if (typeof obj.trajectory?.cascadeId === 'string') {
        const id = normalizeCascadeId(obj.trajectory.cascadeId);
        if (id) return id;
      }
      try {
        const ctxProvCid = obj.cascadeContext?.state?.agentStateProvider?.getState?.()?.conversationId;
        if (typeof ctxProvCid === 'string') {
          const id = normalizeCascadeId(ctxProvCid);
          if (id) return id;
        }
      } catch {}
      try {
        const directProvCid = obj.agentStateProvider?.getState?.()?.conversationId;
        if (typeof directProvCid === 'string') {
          const id = normalizeCascadeId(directProvCid);
          if (id) return id;
        }
      } catch {}
      return '';
    };
    const readCascadeFromFiber = (el, maxDepth) => {
      if (!el) return '';
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = key && el[key], d = 0; f && d < maxDepth; f = f.return, d++) {
        const fromProps = readIdFromObj(f.memoizedProps) || readIdFromObj(f.pendingProps);
        if (fromProps) return fromProps;
        for (let ctx = f.dependencies && f.dependencies.firstContext; ctx; ctx = ctx.next) {
          const fromCtx = readIdFromObj(ctx.memoizedValue);
          if (fromCtx) return fromCtx;
        }
      }
      return '';
    };
    const fromInputFiber = readCascadeFromFiber(inputBox, 60);
    if (fromInputFiber) return fromInputFiber;
    const fromCvFiber = readCascadeFromFiber(cv, 40);
    if (fromCvFiber) return fromCvFiber;
    if (cv) {
      const resp = cv.querySelector('[data-testid="agent-response"]');
      const tf = resp && runtime.extractFiberTurnContainer(resp);
      const tfId = normalizeCascadeId(tf?.cascadeId);
      if (tfId) return tfId;
    }
    if (opts && opts.viewScopedOnly) return '';
    if (!inputBox?.closest?.('[data-testid="subagent-tab-conversation"]')) {
      const h = ensureHooks(true);
      const convoState = h?.store?.getState?.()?.conversation?.convoState;
      if (convoState?.type === 'active' && typeof convoState.cascadeId === 'string') {
        const id = normalizeCascadeId(convoState.cascadeId);
        if (id) return id;
      }
      if (convoState?.type === 'subagent' && typeof convoState.childConversationId === 'string') {
        const id = normalizeCascadeId(convoState.childConversationId);
        if (id) return id;
      }
    }
    const m = location.pathname.match(/\/c\/([0-9a-f-]{36})/i);
    if (m) return m[1];
    return '';
  }

  // ── Usage Rollup Store (Incremental localStorage + cross-restart plugin_data JSON cache) ──
  const usageRecords = new Map(); // cascadeId -> record
  const dirtyUsageIds = new Set();
  const deletedFlagMutations = new Map(); // id -> { deleted, lastModifiedSec, calls }
  const removedUsageIds = new Map(); // id -> { lastModifiedSec, calls }
  const persistUpsert = new Map();
  const persistDeletedFlags = new Map(); // id -> { deleted, lastModifiedSec, calls }
  const persistRemoved = new Map(); // id -> { lastModifiedSec, calls }
  let localCacheHydrated = false;
  const pendingUsageBridge = new Map(); // requestId -> { resolve, timer }
  let nextUsageBridgeId = 0;
  let persistentCacheLoaded = false;
  let persistentLoadPromise = null;
  let persistSaveInFlight = false;
  let persistRetryTimer = null;
  let persistRetryAttempts = 0;
  const LOCAL_FILES_DELETION_TTL_MS = 30000;
  const localConversationFiles = new Map(); // cascadeId -> { mtimeSec, size }
  let localFilesLoaded = false;
  let localFilesComplete = false;
  let localFilesScanFailed = false;
  let localFilesFreshForDeletion = false;
  let pendingDeletionReconcile = false;
  let localFilesScanSeq = 0;
  let localFilesFreshUntil = 0;
  let localFilesRevision = 0;
  let lastLocalFilesScanAt = 0;
  let localFilesScanPromise = null;
  const repairedCloudIds = new Set();
  const deferredUsage = new Map(); // id -> { version, retryAt }; never a synthetic zero record
  const manualFailedUsage = new Map(); // id -> { version, retryAt }; suppresses ghost/unreadable manual failures during cooldown
  const UNSPLIT_FORK_MAX_RETRIES = 2;
  const unsplitForkRetries = new Map(); // cascadeId -> { lastModifiedSec, attempts }; bounded by active summaries/records
  const LAGGING_PARENT_MAX_RETRIES = 1;
  const laggingParentRetries = new Map(); // parentId -> { key: `${homeVersion}|${deficitKey}`, attempts }; bounded by active summaries/records
  let cachedLaggingRevision = -1;
  let cachedLaggingSize = -1;
  let cachedLaggingDeficits = new Map();
  let homeVisitUsed = 0;
  let homeVisitScanned = 0;
  let homeVisitEpoch = 0;
  let usageLoading = false;
  let usageHasData = false;
  let usageCacheDirty = false;
  let usageRevision = 0;
  let manualFailedRevision = 0;
  let historySync = null;
  let lastUsageFetchAt = 0;
  let bookPick = 0.07; // picks Alice / classic benchmark stably per home mount, refreshed on return
  let activeTab = 'overview';
  let activeRange = 'all';
  let modelsExpanded = false;
  let lastPanelRenderKey = '';

  function isStudioHomeEnabled() {
    return !runtime.destroyed && runtime.cfg?.homeLayout === 'studio';
  }

  function hasUsageBridge() {
    const bindingName = runtime.cfg?.binding;
    return isStudioHomeEnabled() && Boolean(bindingName && typeof window !== 'undefined' && typeof window[bindingName] === 'function');
  }

  function sendUsageBridge(payload, timeoutMs = 4000) {
    if (!hasUsageBridge()) return Promise.resolve(null);
    const send = window[runtime.cfg.binding];
    const requestId = 'uc-' + Date.now() + '-' + (++nextUsageBridgeId);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pendingUsageBridge.delete(requestId)) resolve(null);
      }, timeoutMs);
      pendingUsageBridge.set(requestId, { resolve, timer });
      try {
        send(JSON.stringify({ ...payload, requestId }));
      } catch {
        clearTimeout(timer);
        pendingUsageBridge.delete(requestId);
        resolve(null);
      }
    });
  }

  function onUsageCacheResult(result) {
    const id = result?.requestId;
    if (!id) return;
    const pending = pendingUsageBridge.get(id);
    if (!pending) return;
    pendingUsageBridge.delete(id);
    clearTimeout(pending.timer);
    pending.resolve(result);
  }

  function teardownUsageCacheBridge() {
    if (persistRetryTimer) {
      clearTimeout(persistRetryTimer);
      persistRetryTimer = null;
    }
    persistRetryAttempts = 0;
    for (const [id, pending] of pendingUsageBridge.entries()) {
      clearTimeout(pending.timer);
      pendingUsageBridge.delete(id);
      try { pending.resolve(null); } catch {}
    }
    if (runtime.destroyed) {
      persistUpsert.clear();
      persistDeletedFlags.clear();
      persistRemoved.clear();
      dirtyUsageIds.clear();
      deletedFlagMutations.clear();
      removedUsageIds.clear();
      repairedCloudIds.clear();
      unsplitForkRetries.clear();
      laggingParentRetries.clear();
      cachedLaggingRevision = -1;
      cachedLaggingSize = -1;
      cachedLaggingDeficits = new Map();
      usageCacheDirty = false;
    }
  }

  function cancelHomeUsageWork() {
    stopHistorySync();
    teardownUsageCacheBridge();
    localFilesScanSeq += 1;
    localFilesScanPromise = null;
    localFilesFreshForDeletion = false;
    pendingDeletionReconcile = false;
    localFilesFreshUntil = 0;
  }

  function hasPendingPersistDelta() {
    return persistUpsert.size > 0 || persistDeletedFlags.size > 0 || persistRemoved.size > 0;
  }

  function schedulePersistRetry() {
    if (!isStudioHomeEnabled() || persistRetryTimer || !hasPendingPersistDelta() || persistRetryAttempts >= 4) return;
    persistRetryAttempts += 1;
    const delay = Math.min(8000, 1500 * persistRetryAttempts);
    persistRetryTimer = setTimeout(() => {
      persistRetryTimer = null;
      if (isStudioHomeEnabled() && hasPendingPersistDelta()) void flushPersistentUsageCache();
    }, delay);
  }

  async function flushPersistentUsageCache() {
    if (!isStudioHomeEnabled() || persistSaveInFlight || !hasPendingPersistDelta()) return;
    if (!hasUsageBridge()) return;
    if (persistRetryTimer) {
      clearTimeout(persistRetryTimer);
      persistRetryTimer = null;
    }
    persistSaveInFlight = true;
    try {
      while (isStudioHomeEnabled() && hasPendingPersistDelta()) {
        const upsertEntries = Array.from(persistUpsert.entries());
        const deletedEntries = Array.from(persistDeletedFlags.entries());
        const removedEntries = Array.from(persistRemoved.entries());
        persistUpsert.clear();
        persistDeletedFlags.clear();
        persistRemoved.clear();
        const res = await sendUsageBridge({
          action: 'usageCacheSave',
          upsert: upsertEntries.length ? Object.fromEntries(upsertEntries) : undefined,
          deletedFlags: deletedEntries.length ? Object.fromEntries(deletedEntries) : undefined,
          removed: removedEntries.length ? removedEntries.map(([id, meta]) => ({ id, ...meta })) : undefined,
        }, 6000);
        if (!res?.ok) {
          if (!runtime.destroyed) {
            for (const [id, meta] of removedEntries) {
              if (!persistUpsert.has(id) && !persistRemoved.has(id)) persistRemoved.set(id, meta);
            }
            for (const [id, flag] of deletedEntries) {
              if (!persistRemoved.has(id) && !persistUpsert.has(id) && !persistDeletedFlags.has(id)) {
                persistDeletedFlags.set(id, flag);
              }
            }
            for (const [id, rec] of upsertEntries) {
              if (!persistRemoved.has(id) && !persistUpsert.has(id)) persistUpsert.set(id, rec);
            }
            if (isStudioHomeEnabled()) schedulePersistRetry();
          }
          break;
        }
        persistRetryAttempts = 0;
      }
    } finally {
      persistSaveInFlight = false;
    }
  }

  function enforceCloudRecordInvariant(id, rec, forceCloud = false) {
    if (!rec || typeof rec !== 'object') return false;
    if (!forceCloud && !isCloudUsage(id, rec)) return false;
    let changed = false;
    cloudOnlyCascadeIds.add(id);
    if (rec.cloud !== true) {
      rec.cloud = true;
      changed = true;
    }
    if (rec.deleted) {
      delete rec.deleted;
      changed = true;
    }
    if (typeof rec.homeVersion === 'string' && rec.homeVersion.endsWith('|false')) {
      rec.homeVersion = rec.homeVersion.slice(0, -6) + '|true';
      changed = true;
    }
    return changed;
  }

  function compareUsageFreshness(incoming, existing) {
    if (typeof usageCore.compareUsageRecordFreshness === 'function') {
      return usageCore.compareUsageRecordFreshness(incoming, existing);
    }
    const inHas = hasHistoricalUsage(incoming);
    const exHas = hasHistoricalUsage(existing);
    if (inHas !== exHas) return inHas ? 1 : -1;
    const inMod = Number(incoming.lastModifiedSec || 0);
    const exMod = Number(existing.lastModifiedSec || 0);
    if (inMod !== exMod) return inMod > exMod ? 1 : -1;
    const inCalls = Number(incoming.calls || 0);
    const exCalls = Number(existing.calls || 0);
    if (inCalls !== exCalls) return inCalls > exCalls ? 1 : -1;
    const inSplit = Boolean(incoming.forkParentId && hasForkOwnDays(incoming));
    const exSplit = Boolean(existing.forkParentId && hasForkOwnDays(existing));
    if (inSplit !== exSplit) return inSplit ? 1 : -1;
    return 0;
  }

  function isDiskUsageRecordBetter(existing, incoming) {
    if (typeof usageCore.isUsageRecordFresher === 'function') {
      return usageCore.isUsageRecordFresher(existing, incoming, { allowEqual: false });
    }
    return compareUsageFreshness(incoming, existing) > 0;
  }

  function isTombstoneEvictable(id, rec, tombMod) {
    if (!rec || !(tombMod > 0)) return false;
    if (dirtyUsageIds.has(id) || persistUpsert.has(id)) return false;
    if (isCloudUsage(id, rec)) return false;
    return Number(rec.lastModifiedSec || 0) <= tombMod;
  }

  function applyHydrationMirrorToStorageObject(parsed, { mirrorIds, tombstoneIds, tombstones } = {}) {
    let lsChanged = false;
    let memUpdated = false;
    if (mirrorIds) {
      for (const id of mirrorIds) {
        if (removedUsageIds.has(id) || persistRemoved.has(id)) continue;
        const rec = usageRecords.get(id);
        if (!rec || !rec.days) continue;
        const lsExisting = Object.hasOwn(parsed, id) ? parsed[id] : null;
        const lsIsCloud = Boolean(lsExisting && isCloudUsage(id, lsExisting));
        const recIsCloud = isCloudUsage(id, rec);
        const combinedCloud = lsIsCloud || recIsCloud;
        if (!lsExisting || !lsExisting.days) {
          parsed[id] = rec;
          lsChanged = true;
        } else if (isDiskUsageRecordBetter(lsExisting, rec)) {
          let nextRec = rec;
          if (combinedCloud && (!rec.cloud || rec.deleted || (typeof rec.homeVersion === 'string' && rec.homeVersion.endsWith('|false')))) {
            nextRec = { ...rec };
            enforceCloudRecordInvariant(id, nextRec, true);
            if (!dirtyUsageIds.has(id) && !persistUpsert.has(id)) {
              usageRecords.set(id, nextRec);
              memUpdated = true;
            }
          }
          parsed[id] = nextRec;
          lsChanged = true;
        } else if (isDiskUsageRecordBetter(rec, lsExisting)) {
          let nextLs = lsExisting;
          if (combinedCloud) {
            const copy = { ...lsExisting };
            if (enforceCloudRecordInvariant(id, copy, true)) {
              nextLs = copy;
              parsed[id] = nextLs;
              lsChanged = true;
            }
          }
          if (!dirtyUsageIds.has(id) && !persistUpsert.has(id)) {
            usageRecords.set(id, nextLs);
            memUpdated = true;
          }
        } else if (combinedCloud) {
          const nextLs = { ...lsExisting };
          if (enforceCloudRecordInvariant(id, nextLs, true)) {
            parsed[id] = nextLs;
            lsChanged = true;
          }
          if (lsIsCloud && !recIsCloud && !dirtyUsageIds.has(id) && !persistUpsert.has(id)) {
            const nextMem = { ...rec };
            if (enforceCloudRecordInvariant(id, nextMem, true)) {
              usageRecords.set(id, nextMem);
              memUpdated = true;
            }
          }
        }
      }
    }
    if (tombstoneIds && tombstones) {
      for (const id of tombstoneIds) {
        if (!Object.hasOwn(parsed, id)) continue;
        const lsRec = parsed[id];
        const tombMod = Number(tombstones[id] || 0);
        if (isTombstoneEvictable(id, lsRec, tombMod)) {
          delete parsed[id];
          lsChanged = true;
        }
      }
    }
    return { lsChanged, memUpdated };
  }

  function mirrorUsageHydrationToLocalStorage(hydrationMirror) {
    if (!isStudioHomeEnabled() || !hydrationMirror) return false;
    const { mirrorIds, tombstoneIds } = hydrationMirror;
    if ((!mirrorIds || mirrorIds.size === 0) && (!tombstoneIds || tombstoneIds.size === 0)) return false;
    try {
      if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function' || typeof localStorage.setItem !== 'function') return false;
      let parsed = {};
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_USAGE_CACHE_KEY) || '{}');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) parsed = raw;
      } catch {}
      const { lsChanged, memUpdated } = applyHydrationMirrorToStorageObject(parsed, hydrationMirror);
      if (lsChanged) {
        localStorage.setItem(STORAGE_USAGE_CACHE_KEY, JSON.stringify(parsed));
      }
      return memUpdated;
    } catch {
      // QuotaExceededError or restricted storage: degrade silently without affecting memory/disk cache.
      return false;
    }
  }

  function ensurePersistentUsageCacheLoaded() {
    if (!isStudioHomeEnabled()) return Promise.resolve(false);
    loadUsageCache();
    if (persistentCacheLoaded) {
      if (usageCacheDirty) saveUsageCache();
      else if (hasPendingPersistDelta() && !persistRetryTimer) void flushPersistentUsageCache();
      return Promise.resolve(true);
    }
    if (persistentLoadPromise) return persistentLoadPromise;
    const bindingName = runtime.cfg?.binding;
    const send = bindingName && typeof window !== 'undefined' ? window[bindingName] : null;
    if (typeof send !== 'function') return Promise.resolve(false);
    persistentLoadPromise = sendUsageBridge({ action: 'usageCacheLoad' }, 5000).then((res) => {
      if (!isStudioHomeEnabled() || !res?.ok || !res.records || typeof res.records !== 'object') return false;
      persistentCacheLoaded = true;
      let imported = false;
      const mirrorIds = new Set();
      for (const [id, rec] of Object.entries(res.records)) {
        if (!rec || !rec.days || removedUsageIds.has(id) || persistRemoved.has(id)) continue;
        mirrorIds.add(id);
        const diskIsCloud = isCloudUsage(id, rec);
        const diskHadDeleted = Boolean(diskIsCloud && rec.deleted);
        let diskRec = rec;
        if (diskIsCloud) {
          cloudOnlyCascadeIds.add(id);
          if (rec.cloud !== true || rec.deleted || (typeof rec.homeVersion === 'string' && rec.homeVersion.endsWith('|false'))) {
            diskRec = { ...rec };
            enforceCloudRecordInvariant(id, diskRec, true);
          }
        }
        const existing = usageRecords.get(id);
        if (!existing) {
          usageRecords.set(id, diskRec);
          imported = true;
          if (diskHadDeleted) {
            dirtyUsageIds.add(id);
            usageCacheDirty = true;
          }
        } else {
          const wasDirty = dirtyUsageIds.has(id) || persistUpsert.has(id);
          const existingHadDeleted = Boolean(existing.deleted) || repairedCloudIds.has(id);
          repairedCloudIds.delete(id);
          const existingPromoted = enforceCloudRecordInvariant(id, existing, diskIsCloud);
          const isCloudAfter = diskIsCloud || isCloudUsage(id, existing);
          if (!wasDirty && isDiskUsageRecordBetter(existing, diskRec)) {
            usageRecords.set(id, diskRec);
            imported = true;
            if (diskHadDeleted || (isCloudAfter && existingHadDeleted)) {
              dirtyUsageIds.add(id);
              usageCacheDirty = true;
            }
          } else if (existingPromoted || (isCloudAfter && (existingHadDeleted || diskHadDeleted))) {
            if (existingPromoted) imported = true;
            if (isCloudAfter && (existingHadDeleted || diskHadDeleted)) {
              dirtyUsageIds.add(id);
              usageCacheDirty = true;
            }
          }
        }
      }
      for (const id of Array.from(repairedCloudIds)) {
        repairedCloudIds.delete(id);
        const rec = usageRecords.get(id);
        if (rec && isCloudUsage(id, rec)) {
          dirtyUsageIds.add(id);
          usageCacheDirty = true;
        }
      }
      const tombstoneIds = new Set();
      if (res.tombstones && typeof res.tombstones === 'object' && !Array.isArray(res.tombstones)) {
        for (const [id, rawTombMod] of Object.entries(res.tombstones)) {
          if (Object.hasOwn(res.records, id)) continue;
          if (dirtyUsageIds.has(id) || persistUpsert.has(id)) continue;
          const tombMod = Number(rawTombMod || 0);
          if (!(tombMod > 0)) continue;
          tombstoneIds.add(id);
          const existing = usageRecords.get(id);
          if (isTombstoneEvictable(id, existing, tombMod)) {
            usageRecords.delete(id);
            deletedFlagMutations.delete(id);
            unsplitForkRetries.delete(id);
            laggingParentRetries.delete(id);
            imported = true;
          }
        }
      }
      const hydrationMirror = (mirrorIds.size > 0 || tombstoneIds.size > 0)
        ? { mirrorIds, tombstoneIds, tombstones: res.tombstones }
        : null;
      // Migrate legacy localStorage records ONLY when plugin_data/usage-cache.json is empty
      // so stale localStorage entries never resurrect records already pruned on disk.
      if (Object.keys(res.records).length === 0) {
        for (const [id, rec] of usageRecords.entries()) {
          if (hasHistoricalUsage(rec) && !persistRemoved.has(id)) {
            persistUpsert.set(id, rec);
          }
        }
      }
      // Mirror disk-hydrated records and tombstone evictions into localStorage without staging
      // dirtyUsageIds/persistUpsert. When usageCacheDirty is also true, fold into saveUsageCache()
      // so localStorage is parsed and serialized only once.
      if (isStudioHomeEnabled() && usageCacheDirty) {
        saveUsageCache(hydrationMirror);
      } else if (hydrationMirror) {
        if (mirrorUsageHydrationToLocalStorage(hydrationMirror)) imported = true;
      }
      if (imported) {
        if (usageRecords.size > 0) usageHasData = true;
        usageRevision++;
        if (isStudioHomeEnabled() && wasHero) renderHomePanel();
      }
      if (isStudioHomeEnabled() && !usageCacheDirty && hasPendingPersistDelta() && !persistRetryTimer) {
        void flushPersistentUsageCache();
      }
      return true;
    }).catch(() => false).finally(() => {
      persistentLoadPromise = null;
    });
    return persistentLoadPromise;
  }

  function refreshLocalConversationFiles(force = false) {
    if (!isStudioHomeEnabled()) return Promise.resolve(false);
    const now = Date.now();
    if (!force && lastLocalFilesScanAt > 0 && now - lastLocalFilesScanAt < 15000) {
      return Promise.resolve(false);
    }
    if (localFilesScanPromise) return localFilesScanPromise;
    const bindingName = runtime.cfg?.binding;
    const send = bindingName && typeof window !== 'undefined' ? window[bindingName] : null;
    if (typeof send !== 'function') return Promise.resolve(false);
    const seq = ++localFilesScanSeq;
    localFilesFreshForDeletion = false;
    pendingDeletionReconcile = false;
    localFilesFreshUntil = 0;
    localFilesScanFailed = false;
    const markFailed = () => {
      if (seq !== localFilesScanSeq) return;
      localFilesScanFailed = true;
      localFilesComplete = false;
      localFilesFreshForDeletion = false;
      localFilesFreshUntil = 0;
    };
    let scanCompletedComplete = false;
    localFilesScanPromise = sendUsageBridge({ action: 'listLocalConversations' }, 5000).then((res) => {
      if (!isStudioHomeEnabled() || !res?.ok || !Array.isArray(res.files)) {
        markFailed();
        return false;
      }
      if (seq !== localFilesScanSeq) return false;
      const complete = res.complete !== false;
      const doneAt = Date.now();
      localFilesLoaded = true;
      localFilesComplete = complete;
      localFilesScanFailed = false;
      lastLocalFilesScanAt = doneAt;
      localFilesFreshForDeletion = complete;
      localFilesFreshUntil = complete ? doneAt + LOCAL_FILES_DELETION_TTL_MS : 0;
      scanCompletedComplete = complete;
      let changed = res.files.length !== localConversationFiles.size;
      const next = new Map();
      for (const f of res.files) {
        if (!f || typeof f.id !== 'string') continue;
        const entry = { mtimeSec: Number(f.mtimeSec || 0), size: Number(f.size || 0) };
        next.set(f.id, entry);
        if (!changed) {
          const prev = localConversationFiles.get(f.id);
          if (!prev || prev.mtimeSec !== entry.mtimeSec || prev.size !== entry.size) changed = true;
        }
      }
      if (changed) {
        localConversationFiles.clear();
        for (const [k, v] of next.entries()) localConversationFiles.set(k, v);
        localFilesRevision++;
        if (isStudioHomeEnabled() && wasHero) renderHomePanel();
      }
      return true;
    }).catch(() => {
      markFailed();
      return false;
    }).finally(() => {
      if (seq === localFilesScanSeq) {
        localFilesScanPromise = null;
        if (scanCompletedComplete && pendingDeletionReconcile && !usageLoading && isStudioHomeEnabled() && wasHero) {
          pendingDeletionReconcile = false;
          lastUsageFetchAt = 0;
          void refreshUsageRollup(false);
        }
      }
    });
    return localFilesScanPromise;
  }

  function loadUsageCache() {
    if (localCacheHydrated || !isStudioHomeEnabled()) return;
    localCacheHydrated = true;
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_USAGE_CACHE_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        for (const [id, rec] of Object.entries(raw)) {
          if (rec && rec.days) {
            const hadDeleted = Boolean(rec.deleted);
            if (enforceCloudRecordInvariant(id, rec) && hadDeleted) {
              repairedCloudIds.add(id);
            }
            usageRecords.set(id, rec);
          }
        }
        if (usageRecords.size > 0) usageHasData = true;
      }
    } catch {}
  }

  function saveUsageCache(hydrationMirror = null) {
    if (!isStudioHomeEnabled()) return;
    if (!usageCacheDirty) {
      if (hydrationMirror) mirrorUsageHydrationToLocalStorage(hydrationMirror);
      if (hasPendingPersistDelta() && !persistSaveInFlight) void flushPersistentUsageCache();
      return;
    }
    // Stage incremental deltas for cross-restart plugin_data/usage-cache.json persistence.
    for (const [id, meta] of removedUsageIds.entries()) {
      persistUpsert.delete(id);
      persistDeletedFlags.delete(id);
      persistRemoved.set(id, meta);
    }
    for (const [id, mutation] of deletedFlagMutations.entries()) {
      if (!persistRemoved.has(id) && !persistUpsert.has(id)) {
        persistDeletedFlags.set(id, mutation);
      }
    }
    for (const id of dirtyUsageIds) {
      if (removedUsageIds.has(id)) continue;
      const rec = usageRecords.get(id);
      if (rec) {
        persistRemoved.delete(id);
        persistDeletedFlags.delete(id);
        persistUpsert.set(id, rec);
      }
    }
    try {
      let disk = {};
      try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_USAGE_CACHE_KEY) || '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) disk = parsed;
      } catch {}
      const merged = {};
      let importedFromDisk = false;
      for (const [id, rec] of Object.entries(disk)) {
        if (!rec || typeof rec !== 'object') continue;
        if (isCloudUsage(id, rec)) enforceCloudRecordInvariant(id, rec, true);
        if (removedUsageIds.has(id)) {
          const rmMeta = removedUsageIds.get(id);
          const diskMod = Number(rec.lastModifiedSec || 0);
          const obsMod = Number(rmMeta?.lastModifiedSec || 0);
          if (!isCloudUsage(id, rec) && diskMod <= obsMod && (rec.deleted === true || Number(rec.calls || 0) === 0)) continue;
        }
        if (hydrationMirror?.tombstoneIds?.has(id) &&
            isTombstoneEvictable(id, rec, Number(hydrationMirror.tombstones?.[id] || 0))) {
          continue;
        }
        merged[id] = rec;
        if (!usageRecords.has(id) && rec.days) {
          usageRecords.set(id, rec);
          importedFromDisk = true;
        }
      }
      if (hydrationMirror) {
        const { memUpdated } = applyHydrationMirrorToStorageObject(merged, hydrationMirror);
        if (memUpdated) importedFromDisk = true;
      }
      for (const [id, mutation] of deletedFlagMutations.entries()) {
        if (removedUsageIds.has(id) || dirtyUsageIds.has(id)) continue;
        if (Object.hasOwn(merged, id)) {
          const isDeleted = Boolean(mutation?.deleted);
          if (isDeleted && isCloudUsage(id, merged[id])) continue;
          const diskMod = Number(merged[id].lastModifiedSec || 0);
          const obsMod = Number(mutation?.lastModifiedSec || 0);
          const diskCalls = Number(merged[id].calls || 0);
          const obsCalls = Number(mutation?.calls || 0);
          if (isDeleted && (diskMod > obsMod || (diskMod === obsMod && diskCalls > obsCalls))) continue;
          const next = { ...merged[id] };
          if (isCloudUsage(id, next)) enforceCloudRecordInvariant(id, next, true);
          else if (isDeleted) next.deleted = true;
          else delete next.deleted;
          merged[id] = next;
          usageRecords.set(id, next);
        }
      }
      for (const id of dirtyUsageIds) {
        if (removedUsageIds.has(id)) continue;
        const rec = usageRecords.get(id);
        if (rec) {
          const lsExisting = Object.hasOwn(merged, id) ? merged[id] : null;
          if (lsExisting && compareUsageFreshness(rec, lsExisting) < 0) {
            const lsUpdated = Boolean(isCloudUsage(id, rec) && enforceCloudRecordInvariant(id, lsExisting, true));
            usageRecords.set(id, lsExisting);
            importedFromDisk = true;
            if (lsUpdated) persistUpsert.set(id, lsExisting);
            else persistUpsert.delete(id);
            continue;
          }
          if (isCloudUsage(id, lsExisting) || isCloudUsage(id, rec)) {
            enforceCloudRecordInvariant(id, rec, true);
          }
          merged[id] = rec;
        }
      }
      localStorage.setItem(STORAGE_USAGE_CACHE_KEY, JSON.stringify(merged));
      dirtyUsageIds.clear();
      deletedFlagMutations.clear();
      removedUsageIds.clear();
      usageCacheDirty = false;
      if (importedFromDisk) {
        usageHasData = true;
        usageRevision++;
      }
    } catch {
      dirtyUsageIds.clear();
      deletedFlagMutations.clear();
      removedUsageIds.clear();
      usageCacheDirty = false;
    }
    if (hasPendingPersistDelta()) void flushPersistentUsageCache();
  }

  if (isStudioHomeEnabled()) loadUsageCache();

  const MAX_DELETED_USAGE_RECORDS = 2000;
  function hasHistoricalUsage(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (Number(rec.calls || 0) > 0) return true;
    return Boolean(rec.days && typeof rec.days === 'object' && Object.keys(rec.days).length > 0);
  }

  function isCloudUsage(id, sum) {
    return sum?.cloud === true ||
      (typeof sum?.homeVersion === 'string' && sum.homeVersion.endsWith('|true')) ||
      cloudOnlyCascadeIds.has(id);
  }

  function homeUsageVersion(id, sum) {
    const cloud = isCloudUsage(id, sum);
    const ts = sum.lastModifiedTime;
    const base = [cloud ? '' : sum.stepCount, ts?.seconds != null ? ts.seconds + ':' + (ts.nanos || 0) : ts,
      sum.status, cloud];
    if (sum?.orphanLocal) base.push(Number(sum.size || 0));
    return base.join('|');
  }

  function summaryForkParentId(sum, id) {
    if (typeof usageCore?.getForkParentId === 'function') return usageCore.getForkParentId(sum, id);
    if (!sum || typeof sum !== 'object' || sum.trajectoryMetadata?.isBattleModeFork === true) return '';
    const raw = String(sum.forkParentConversationId || sum.trajectoryMetadata?.forkParentConversationId || '').trim();
    const selfId = String(id || '').trim();
    return raw && raw !== selfId ? raw : '';
  }

  function hasForkOwnDays(rec) {
    return Boolean(rec && rec.ownDays && typeof rec.ownDays === 'object' && !Array.isArray(rec.ownDays));
  }

  function unsplitForkModSec(sum, rec = null) {
    return Math.floor(timeSec(sum?.lastModifiedTime) || Number(rec?.lastModifiedSec || 0));
  }

  function getUnsplitForkAttempts(id, sum, rec = null) {
    const entry = unsplitForkRetries.get(id);
    if (!entry) return 0;
    const modSec = unsplitForkModSec(sum, rec);
    if (entry.lastModifiedSec !== modSec) {
      unsplitForkRetries.delete(id);
      return 0;
    }
    return entry.attempts;
  }

  function noteUnsplitForkAttempt(id, sum, rec) {
    if (!rec || !summaryForkParentId(sum, id)) return;
    if (hasForkOwnDays(rec)) {
      if (unsplitForkRetries.delete(id)) manualFailedRevision++;
      return;
    }
    const modSec = unsplitForkModSec(sum, rec);
    const prev = unsplitForkRetries.get(id);
    const nextAttempts = prev && prev.lastModifiedSec === modSec ? prev.attempts + 1 : 1;
    unsplitForkRetries.set(id, { lastModifiedSec: modSec, attempts: nextAttempts });
    if (nextAttempts >= UNSPLIT_FORK_MAX_RETRIES) manualFailedRevision++;
  }

  function getLaggingParentDeficits() {
    if (cachedLaggingRevision === usageRevision && cachedLaggingSize === usageRecords.size) {
      return cachedLaggingDeficits;
    }
    cachedLaggingRevision = usageRevision;
    cachedLaggingSize = usageRecords.size;
    cachedLaggingDeficits =
      typeof usageCore?.getLaggingForkParentDeficits === 'function'
        ? usageCore.getLaggingForkParentDeficits(Array.from(usageRecords.values()))
        : new Map();
    return cachedLaggingDeficits;
  }

  function getLaggingParentAttempts(id, retryKey) {
    const entry = laggingParentRetries.get(id);
    if (!entry) return 0;
    if (entry.key !== retryKey) {
      laggingParentRetries.delete(id);
      return 0;
    }
    return entry.attempts;
  }

  function isLaggingParentNeedingRefresh(id, sum) {
    if (!sum) return false;
    const info = getLaggingParentDeficits().get(id);
    if (!info) return false;
    const retryKey = `${homeUsageVersion(id, sum)}|${info.deficitKey}`;
    return getLaggingParentAttempts(id, retryKey) < LAGGING_PARENT_MAX_RETRIES;
  }

  function noteLaggingParentAttempt(id, sum, priorInfo) {
    if (!priorInfo) return;
    if (!getLaggingParentDeficits().has(id)) {
      if (laggingParentRetries.delete(id)) manualFailedRevision++;
      return;
    }
    const retryKey = `${homeUsageVersion(id, sum)}|${priorInfo.deficitKey}`;
    const prev = laggingParentRetries.get(id);
    const nextAttempts = prev && prev.key === retryKey ? prev.attempts + 1 : 1;
    laggingParentRetries.set(id, { key: retryKey, attempts: nextAttempts });
    if (nextAttempts >= LAGGING_PARENT_MAX_RETRIES) manualFailedRevision++;
  }

  function isUnsplitForkNeedingSplit(id, sum) {
    if (!sum || !summaryForkParentId(sum, id)) return false;
    const rec = usageRecords.get(id);
    return Boolean(!rec || !hasForkOwnDays(rec));
  }

  function isCurrentUsage(id, sum) {
    const rec = usageRecords.get(id);
    if (!rec) return false;
    const forkParentId = summaryForkParentId(sum, id);
    if (forkParentId) {
      if (rec.forkParentId !== forkParentId) return false;
      if (!hasForkOwnDays(rec) && getUnsplitForkAttempts(id, sum, rec) < UNSPLIT_FORK_MAX_RETRIES) {
        return false;
      }
    }
    if (isLaggingParentNeedingRefresh(id, sum)) return false;
    if (rec.homeVersion != null) return rec.homeVersion === homeUsageVersion(id, sum);
    return rec.lastModifiedSec === Math.floor(timeSec(sum.lastModifiedTime)) &&
      (isCloudUsage(id, sum) || (rec.summaryStepCount ?? rec.stepCount) === Number(sum.stepCount || 0));
  }

  function recordUsage(id, rec, sum) {
    const previous = usageRecords.get(id);
    if (!rec || (!hasHistoricalUsage(rec) && hasHistoricalUsage(previous))) return false;
    const shouldBeCloud = isCloudUsage(id, previous) || isCloudUsage(id, sum) || isCloudUsage(id, rec);
    if (previous && compareUsageFreshness(rec, previous) < 0) {
      if (!shouldBeCloud || !enforceCloudRecordInvariant(id, previous, true)) return false;
      dirtyUsageIds.add(id);
      deletedFlagMutations.delete(id);
      removedUsageIds.delete(id);
      usageCacheDirty = true;
      usageHasData = true;
      usageRevision++;
      return true;
    }
    if (shouldBeCloud) {
      enforceCloudRecordInvariant(id, rec, true);
    }
    if (sum) rec.homeVersion = homeUsageVersion(id, sum);
    if (sum?.orphanLocal) rec.orphanLocal = true;
    deferredUsage.delete(id);
    if (manualFailedUsage.delete(id)) manualFailedRevision++;
    if (hasForkOwnDays(rec) && unsplitForkRetries.delete(id)) manualFailedRevision++;
    if (rec.homeVersion !== previous?.homeVersion || rec.calls !== previous?.calls ||
        JSON.stringify(rec) !== JSON.stringify(previous)) {
      usageRecords.set(id, rec);
      dirtyUsageIds.add(id);
      deletedFlagMutations.delete(id);
      removedUsageIds.delete(id);
      usageCacheDirty = true;
      usageHasData = true;
      usageRevision++;
    }
    return true;
  }

  function recordActiveUsage(id, rec, sum) {
    if (!isStudioHomeEnabled()) return;
    loadUsageCache();
    if (recordUsage(id, rec, sum)) saveUsageCache();
  }

  function unwrapHomeSummary(raw) {
    return raw?.summary && typeof raw.summary === 'object' ? raw.summary : raw;
  }

  function makeOrphanSummary(file) {
    if (!file) return null;
    return {
      lastModifiedTime: file.mtimeSec || 0,
      size: Number(file.size || 0),
      stepCount: 0,
      orphanLocal: true,
      annotations: { archived: true },
    };
  }

  function homeSummaries(state) {
    return { ...state?.cascadeTrajectorySummaries, ...state?.trajectorySummaries?.summaries };
  }

  function allHomeSummaries(state) {
    const combined = homeSummaries(state);
    for (const [id, file] of localConversationFiles.entries()) {
      if (!Object.hasOwn(combined, id)) {
        combined[id] = makeOrphanSummary(file);
      }
    }
    return combined;
  }

  function isUnsyncedUsage(id, sum, includeArchived = false) {
    return Boolean(sum && (includeArchived || !sum.annotations?.archived) && !isCurrentUsage(id, sum));
  }

  function isManualFailedCooldown(id, sum, now = Date.now()) {
    const failed = manualFailedUsage.get(id);
    if (!failed) return false;
    if (failed.version !== homeUsageVersion(id, sum) || now >= failed.retryAt) {
      manualFailedUsage.delete(id);
      manualFailedRevision++;
      return false;
    }
    return true;
  }

  function isManualSyncEligible(id, sum, now = Date.now()) {
    return isUnsyncedUsage(id, sum, true) && !isManualFailedCooldown(id, sum, now);
  }

  // Keep memory/localStorage bounded: only the most recently active deleted records survive.
  function pruneDeletedUsageRecords() {
    const deleted = [];
    for (const [id, rec] of usageRecords.entries()) {
      if (rec && rec.deleted && !isCloudUsage(id, rec)) deleted.push([id, Number(rec.lastModifiedSec || 0), Number(rec.calls || 0)]);
    }
    if (deleted.length <= MAX_DELETED_USAGE_RECORDS) return;
    deleted.sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < deleted.length - MAX_DELETED_USAGE_RECORDS; i += 1) {
      const [id, lastModifiedSec, calls] = deleted[i];
      usageRecords.delete(id);
      dirtyUsageIds.delete(id);
      deletedFlagMutations.delete(id);
      unsplitForkRetries.delete(id);
      laggingParentRetries.delete(id);
      removedUsageIds.set(id, { lastModifiedSec, calls });
    }
  }

  function sameUsageHour(a, b) {
    const start = timeSec(a), end = timeSec(b);
    if (!(start > 0 && end >= start && end - start < 3600)) return false;
    const first = new Date(start * 1000), last = new Date(end * 1000);
    return first.toDateString() === last.toDateString() && first.getHours() === last.getHours();
  }

  function mayReadFullOnHome(sum) {
    const count = Number(sum.stepCount), last = timeSec(sum.lastModifiedTime || sum.createdTime);
    return Number.isSafeInteger(count) && count > 0 && count <= MAX_HOME_FULL_STEPS &&
      last > 0 && Date.now() - last * 1000 <= HOME_FULL_MAX_AGE_MS;
  }

  const HOME_VISIT_SCAN_CAP = 48;
  const HISTORY_SYNC_SAVE_BATCH = 5;
  const HISTORY_SYNC_SAVE_MS = 1500;
  const LARGE_LOCAL_CONVO_BYTES = 8 * 1024 * 1024;
  const LARGE_LOCAL_CONVO_STEPS = 1000;

  function canUseSameOriginMetadataRpc() {
    if (typeof fetch !== 'function' || typeof location !== 'object' || typeof localStorage === 'undefined') return false;
    const proto = String(location.protocol || '');
    const host = String(location.hostname || '').toLowerCase();
    if (!/^https?:$/i.test(proto) || (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]')) return false;
    try {
      return Boolean(localStorage.getItem('agy_session_csrf_token'));
    } catch {
      return false;
    }
  }

  function canCallGeneratorMetadataLight(h) {
    return typeof h?.svc?.getCascadeTrajectoryGeneratorMetadata === 'function' || canUseSameOriginMetadataRpc();
  }

  async function fetchGeneratorMetadataPage(id, h, pageToken, timeoutMs) {
    if (typeof h?.svc?.getCascadeTrajectoryGeneratorMetadata === 'function') {
      const req = pageToken ? { cascadeId: id, pageToken } : { cascadeId: id };
      let timer = null;
      const rpc = Promise.resolve().then(() => h.svc.getCascadeTrajectoryGeneratorMetadata(req));
      rpc.catch(() => {});
      try {
        const res = await Promise.race([
          rpc,
          new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
        ]);
        return res?.response || res;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    if (!canUseSameOriginMetadataRpc()) return null;
    let csrf = '';
    try {
      csrf = String(localStorage.getItem('agy_session_csrf_token') || '').trim();
    } catch {}
    if (!csrf) return null;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const req = pageToken ? { cascadeId: id, pageToken } : { cascadeId: id };
      const res = await fetch('/exa.language_server_pb.LanguageServerService/GetCascadeTrajectoryGeneratorMetadata', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
          'x-codeium-csrf-token': csrf,
        },
        body: JSON.stringify(req),
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchGeneratorMetadataLight(id, h, timeoutMs = 8000, shouldContinue = null) {
    const allGm = [];
    let pageToken = '';
    const seenTokens = new Set();
    for (let page = 0; page < 20; page += 1) {
      if (typeof shouldContinue === 'function' && !shouldContinue()) return null;
      const body = await fetchGeneratorMetadataPage(id, h, pageToken, timeoutMs);
      if (!body || typeof body !== 'object') return page === 0 ? null : { generatorMetadata: allGm, nextPageToken: pageToken || 'interrupted' };
      const gm = Array.isArray(body.generatorMetadata) ? body.generatorMetadata : [];
      for (let i = 0; i < gm.length; i += 1) allGm.push(gm[i]);
      const next = typeof body.nextPageToken === 'string' ? body.nextPageToken : '';
      if (!next) return { generatorMetadata: allGm, nextPageToken: '' };
      if (seenTokens.has(next)) return { generatorMetadata: allGm, nextPageToken: next };
      seenTokens.add(next);
      pageToken = next;
    }
    return { generatorMetadata: allGm, nextPageToken: pageToken };
  }

  function enrichSummaryWithLocalFile(id, sum) {
    if (!sum || timeSec(sum.lastModifiedTime) > 0 || timeSec(sum.createdTime) > 0) return sum;
    const file = localConversationFiles.get(id);
    if (!file?.mtimeSec) return sum;
    return { ...sum, lastModifiedTime: file.mtimeSec };
  }

  function planHomeRead(id, sum, h, manual = false) {
    const cloud = isCloudUsage(id, sum);
    if (cloud) return { cloud };
    const state = readProviderState(findCascadeAgentStateProvider(id, null, { fastOnly: true }));
    const steps = freshLocalSteps(state, id, sum);
    const complete = completeLocalPayload(state, steps, id);
    if (complete) return { complete };
    const hasLightRpc = canCallGeneratorMetadataLight(h);
    const localFile = localConversationFiles.get(id);
    const isFork = Boolean(summaryForkParentId(sum, id));
    // Giant local conversations (1000+ steps or >=8MB .db) and orphan files without Redux
    // summaries stall full getCascadeTrajectory IPC; read compact generator metadata directly.
    // Forked conversations still need step timestamps to separate inherited parent calls from new calls.
    const preferLightOnly = Boolean(
      manual &&
      hasLightRpc &&
      !isFork &&
      (sum?.orphanLocal ||
        Number(sum?.stepCount || 0) > LARGE_LOCAL_CONVO_STEPS ||
        Number(localFile?.size || 0) >= LARGE_LOCAL_CONVO_BYTES)
    );
    if (preferLightOnly) return { light: true, lightOnly: true, manual: true, steps: null, isFork };
    // Metadata alone has no step timestamps. Use it only with complete step dates
    // or when the summary dates place all usage within one hour.
    const meta = sum.trajectoryMetadata;
    const sameHour = !isFork && !sum.forkParentConversationId && !meta?.forkParentConversationId && !meta?.parentConversationId &&
      !meta?.rootConversationId && sameUsageHour(sum.createdTime, sum.lastModifiedTime);
    const light = hasLightRpc && (steps || sameHour);
    return light || manual || mayReadFullOnHome(sum) ? { light, manual, steps, isFork } : null;
  }

  async function readHomeUsage(id, sum, h, plan, shouldContinue) {
    const { cloud, complete, light, lightOnly, manual, steps, isFork } = plan;
    const effectiveSum = enrichSummaryWithLocalFile(id, sum);
    if (complete) return usageCore.analyzeTrajectoryForUsage(complete, effectiveSum, id);
    let lightTriedApprox = false;
    const tryLightMetadata = async (requireStepDates) => {
      if (!requireStepDates) lightTriedApprox = true;
      try {
        const body = await fetchGeneratorMetadataLight(id, h, manual ? 12000 : 4000, shouldContinue);
        if (!shouldContinue()) return null;
        const gm = body?.generatorMetadata;
        if (Array.isArray(gm) && gm.length && !body.nextPageToken &&
            (!requireStepDates || !steps || gm.every((row) => Array.isArray(row?.stepIndices) && row.stepIndices.length &&
              row.stepIndices.every((i) => steps[i]?.metadata?.createdAt)))) {
          const rec = usageCore.analyzeTrajectoryForUsage(
            { trajectory: { cascadeId: id, steps: requireStepDates ? (steps || []) : [], generatorMetadata: gm } },
            effectiveSum,
            id
          );
          if (rec?.calls > 0) return rec;
        }
      } catch { /* Retry later or fall back to an eligible full read. */ }
      return null;
    };
    if (light) {
      const rec = await tryLightMetadata(!lightOnly);
      if (rec) return rec;
      if (lightOnly) return null;
    }
    if (!shouldContinue() || (!cloud && !manual && !mayReadFullOnHome(sum))) return null;
    const res = await resolveTrajectoryPayload(id, effectiveSum, h, {
      allowTempStream: Boolean(cloud),
      timeoutMs: 2500,
      fullTimeoutMs: manual && !cloud && canCallGeneratorMetadataLight(h) ? 8000 : 0,
      shouldContinue,
      fastProviderOnly: true,
    });
    if (!shouldContinue()) return null;
    const t = res?.response?.trajectory || res?.trajectory || res;
    if ((Array.isArray(t?.steps) && t.steps.length) || (Array.isArray(t?.generatorMetadata) && t.generatorMetadata.length)) {
      const rec = usageCore.analyzeTrajectoryForUsage(res, effectiveSum, id);
      if (!isCloudUsage(id, sum) || hasHistoricalUsage(rec)) return rec;
      return null;
    }
    // Fall back to lightweight generator metadata (approximate dates allowed) when full trajectory read failed or timed out.
    if (manual && !cloud && !isFork && !lightTriedApprox && canCallGeneratorMetadataLight(h)) {
      return await tryLightMetadata(false);
    }
    return null;
  }

  async function refreshUsageRollup(force = false) {
    if (runtime.destroyed || usageLoading || historySync || runtime.cfg.homeLayout !== 'studio') return;
    const h = ensureHooks();
    if (!h) return;
    if (!persistentCacheLoaded && hasUsageBridge()) {
      await ensurePersistentUsageCacheLoaded();
      if (runtime.destroyed || usageLoading || historySync || runtime.cfg.homeLayout !== 'studio') return;
    }
    if (force) {
      homeVisitUsed = 0;
      homeVisitScanned = 0;
    }
    const home = findHomeRoot();
    // Poll/store ticks can see the shell before its greeting marks the start of a visit.
    if (home && !wasHero && !force) return;
    const visit = homeVisitEpoch;
    const now = Date.now();
    if (!force && usageHasData && now - lastUsageFetchAt < 15000) return;
    const state = h.store.getState();
    const primarySummaries = state?.trajectorySummaries?.summaries;
    const hasPrimarySummaries = Boolean(
      primarySummaries && typeof primarySummaries === 'object' && !Array.isArray(primarySummaries) && Object.keys(primarySummaries).length > 0
    );
    const entries = Object.entries(homeSummaries(state)).filter(([, s]) => !!s);
    if (entries.length === 0 && localConversationFiles.size === 0) {
      usageHasData = true;
      renderHomePanel();
      return;
    }

    const staleEntries = [];
    const presentIds = new Set(localConversationFiles.keys());
    for (const [id, raw] of entries) {
      presentIds.add(id);
      const sum = unwrapHomeSummary(raw);
      if (isCurrentUsage(id, sum)) {
        deferredUsage.delete(id);
        if (manualFailedUsage.delete(id)) manualFailedRevision++;
        continue;
      }
      if (sum.annotations?.archived) continue;
      const version = homeUsageVersion(id, sum);
      const deferred = deferredUsage.get(id);
      if (force || deferred?.version !== version || now >= deferred.retryAt) {
        staleEntries.push([id, version, timeSec(sum.lastModifiedTime)]);
      }
    }
    for (const id of deferredUsage.keys()) {
      if (!presentIds.has(id)) deferredUsage.delete(id);
    }
    for (const id of manualFailedUsage.keys()) {
      if (!presentIds.has(id)) {
        manualFailedUsage.delete(id);
        manualFailedRevision++;
      }
    }
    for (const id of unsplitForkRetries.keys()) {
      if (!presentIds.has(id)) unsplitForkRetries.delete(id);
    }
    for (const id of laggingParentRetries.keys()) {
      if (!presentIds.has(id)) laggingParentRetries.delete(id);
    }
    const hasCompleteLocalInventory = !hasUsageBridge() || Boolean(
      localFilesLoaded &&
      localFilesComplete &&
      !localFilesScanFailed &&
      !localFilesScanPromise &&
      localFilesFreshForDeletion &&
      Date.now() <= localFilesFreshUntil
    );
    if (hasUsageBridge()) {
      if (!hasCompleteLocalInventory) pendingDeletionReconcile = true;
      else if (hasPrimarySummaries) pendingDeletionReconcile = false;
    }
    let deletedStateMutated = false;
    for (const [id, rec] of Array.from(usageRecords.entries())) {
      if (presentIds.has(id)) {
        if (rec && rec.deleted) {
          delete rec.deleted;
          if (isCloudUsage(id, rec)) enforceCloudRecordInvariant(id, rec, true);
          if (!dirtyUsageIds.has(id)) {
            deletedFlagMutations.set(id, {
              deleted: false,
              lastModifiedSec: Number(rec.lastModifiedSec || 0),
              calls: Number(rec.calls || 0),
            });
          }
          removedUsageIds.delete(id);
          deletedStateMutated = true;
        }
        continue;
      }
      const isCloudRec = isCloudUsage(id, rec);
      // Never mark a record deleted without an authoritative complete inventory:
      // - cloud conversations have no local disk inventory or host deletion signal, so preserve absent cloud records
      // - local records require a fresh, complete local conversations/ directory scan when the bridge is active
      // - non-orphan records require the full primary trajectorySummaries map (not a single-chat fallback)
      if (isCloudRec) {
        if (enforceCloudRecordInvariant(id, rec, true)) {
          dirtyUsageIds.add(id);
          deletedFlagMutations.delete(id);
          removedUsageIds.delete(id);
          deletedStateMutated = true;
        }
        continue;
      }
      if (!hasCompleteLocalInventory) continue;
      if (!rec?.orphanLocal && !hasPrimarySummaries) continue;
      if (hasHistoricalUsage(rec)) {
        // The conversation was deleted in the host, but its past token usage stays in the rollup.
        if (rec && !rec.deleted) {
          rec.deleted = true;
          if (!dirtyUsageIds.has(id)) {
            deletedFlagMutations.set(id, {
              deleted: true,
              lastModifiedSec: Number(rec.lastModifiedSec || 0),
              calls: Number(rec.calls || 0),
            });
          }
          removedUsageIds.delete(id);
          deletedStateMutated = true;
        }
      } else {
        usageRecords.delete(id);
        dirtyUsageIds.delete(id);
        deletedFlagMutations.delete(id);
        removedUsageIds.set(id, {
          lastModifiedSec: Number(rec?.lastModifiedSec || 0),
          calls: Number(rec?.calls || 0),
        });
        deletedStateMutated = true;
      }
    }
    const sizeBeforePrune = usageRecords.size;
    pruneDeletedUsageRecords();
    if (usageRecords.size !== sizeBeforePrune) deletedStateMutated = true;

    if (deletedStateMutated) {
      usageCacheDirty = true;
      usageRevision++;
    }
    if (staleEntries.length === 0 || homeVisitUsed >= HOME_VISIT_BUDGET || homeVisitScanned >= HOME_VISIT_SCAN_CAP) {
      saveUsageCache();
      usageHasData = true;
      lastUsageFetchAt = now;
      renderHomePanel();
      return;
    }

    usageLoading = true;
    renderHomePanel();
    const passiveCanContinue = () => !runtime.destroyed && !document.hidden &&
      runtime.cfg.homeLayout === 'studio' && visit === homeVisitEpoch && (!home || home.isConnected);
    try {
      const queuedIds = new Set(staleEntries.map((e) => e[0]));
      const refreshPriority = (id, laggingDeficits) => {
        if (laggingDeficits.has(id)) return 2;
        const sum = currentHomeSummary(h.store, id);
        if (isUnsplitForkNeedingSplit(id, sum)) return 1;
        return 0;
      };
      const prioritizeStaleEntries = (list, startIdx, timeIdx) => {
        const laggingDeficits = getLaggingParentDeficits();
        if (startIdx > 0 && laggingDeficits.size > 0) {
          for (const pid of laggingDeficits.keys()) {
            if (queuedIds.has(pid)) continue;
            const current = currentHomeSummary(h.store, pid);
            if (!current || current.annotations?.archived || !isUnsyncedUsage(pid, current)) continue;
            const ver = homeUsageVersion(pid, current);
            const deferred = deferredUsage.get(pid);
            if (force || deferred?.version !== ver || Date.now() >= deferred.retryAt) {
              list.push([pid, ver, timeSec(current.lastModifiedTime)]);
              queuedIds.add(pid);
            }
          }
        }
        const tail = startIdx > 0 ? list.slice(startIdx) : list;
        tail.sort((a, b) => {
          const aPri = refreshPriority(a[0], laggingDeficits);
          const bPri = refreshPriority(b[0], laggingDeficits);
          if (aPri !== bPri) return bPri - aPri;
          return b[timeIdx] - a[timeIdx];
        });
        if (startIdx > 0) {
          for (let k = 0; k < tail.length; k += 1) list[startIdx + k] = tail[k];
        }
      };
      // Prioritize lagging fork parents and unsplit fork children ahead of newer unrelated
      // conversations, then newest first, within the finite per-visit budget.
      prioritizeStaleEntries(staleEntries, 0, 2);
      for (let i = 0; i < staleEntries.length && homeVisitUsed < HOME_VISIT_BUDGET &&
          homeVisitScanned < HOME_VISIT_SCAN_CAP && !historySync && passiveCanContinue();) {
        if (i > 0) prioritizeStaleEntries(staleEntries, i, 2);
        const batch = [];
        const limit = Math.min(HOME_BATCH_SIZE, HOME_VISIT_BUDGET - homeVisitUsed);
        while (i < staleEntries.length && batch.length < limit && homeVisitScanned < HOME_VISIT_SCAN_CAP) {
          homeVisitScanned++;
          const [id, version] = staleEntries[i++];
          const current = currentHomeSummary(h.store, id);
          if (!isUnsyncedUsage(id, current) || homeUsageVersion(id, current) !== version) continue;
          const plan = planHomeRead(id, current, h);
          if (plan) batch.push([id, current, plan]);
          else deferredUsage.set(id, { version, retryAt: Infinity });
        }
        if (batch.length === 0) break;
        homeVisitUsed += batch.length;
        await Promise.all(batch.map(([id, sum, plan]) => updateHomeUsage(id, sum, h, plan, passiveCanContinue, false)));
      }
      if (!runtime.destroyed) {
        usageHasData = true;
        if (visit === homeVisitEpoch) lastUsageFetchAt = Date.now();
        saveUsageCache();
      }
    } finally {
      usageLoading = false;
      if (historySync) {
        void runHistorySync(historySync);
      } else if (
        !runtime.destroyed &&
        pendingDeletionReconcile &&
        isStudioHomeEnabled() &&
        wasHero &&
        localFilesFreshForDeletion &&
        !localFilesScanPromise &&
        Date.now() <= localFilesFreshUntil
      ) {
        pendingDeletionReconcile = false;
        lastUsageFetchAt = 0;
        void refreshUsageRollup(false);
      } else if (!runtime.destroyed) {
        renderHomePanel();
      }
    }
  }

  function currentHomeSummary(store, id) {
    const state = store.getState();
    const primary = state.trajectorySummaries?.summaries;
    const raw = primary && Object.hasOwn(primary, id) ? primary[id] : state.cascadeTrajectorySummaries?.[id];
    if (raw) return unwrapHomeSummary(raw);
    const localFile = localConversationFiles.get(id);
    return localFile ? makeOrphanSummary(localFile) : null;
  }

  async function updateHomeUsage(id, sum, h, plan, canContinue = () => !runtime.destroyed, manual = false) {
    const previous = usageRecords.get(id);
    const priorLaggingInfo = getLaggingParentDeficits().get(id) || null;
    const isCurrent = () => {
      if (!canContinue() || usageRecords.get(id) !== previous) return false;
      const current = currentHomeSummary(h.store, id);
      return current && (manual || !current.annotations?.archived) && homeUsageVersion(id, current) === homeUsageVersion(id, sum);
    };
    try {
      const rec = await readHomeUsage(id, sum, h, plan, isCurrent);
      if (!isCurrent()) return;
      if (recordUsage(id, rec, sum)) {
        noteUnsplitForkAttempt(id, sum, rec);
        noteLaggingParentAttempt(id, sum, priorLaggingInfo);
        return;
      }
    } catch {
      if (!isCurrent()) return;
    }
    noteLaggingParentAttempt(id, sum, priorLaggingInfo);
    const version = homeUsageVersion(id, sum);
    const retryAt = Date.now() + 300000;
    if (manual) {
      manualFailedUsage.set(id, { version, retryAt });
      manualFailedRevision++;
    } else {
      deferredUsage.set(id, { version, retryAt });
    }
  }

  function canSyncHistory(job) {
    return !job.stopped && !runtime.destroyed && !document.hidden && wasHero &&
      runtime.cfg.homeLayout === 'studio' && job.panel === panelEl && job.panel.isConnected &&
      Boolean(findHomeGreeting(findHomeRoot()));
  }

  function onHistoryVisibilityChange() {
    if (document.hidden) stopHistorySync();
  }

  function stopHistorySync() {
    if (!historySync || historySync.stopped) return;
    historySync.stopped = true;
    document.removeEventListener('visibilitychange', onHistoryVisibilityChange);
    saveUsageCache();
  }

  function toggleHistorySync() {
    if (historySync) {
      stopHistorySync();
      renderHomePanel();
      return;
    }
    const h = ensureHooks();
    if (!h || !panelEl) return;
    const job = { h, panel: panelEl, done: 0, total: 0, stopped: false };
    if (!canSyncHistory(job)) return;
    historySync = job;
    document.addEventListener('visibilitychange', onHistoryVisibilityChange);
    // A click during a passive batch hands off after that batch finishes.
    if (usageLoading) renderHomePanel();
    else void runHistorySync(job);
  }

  async function runHistorySync(job) {
    const canContinue = () => canSyncHistory(job);
    try {
      if (!canContinue()) return;
      if (!persistentCacheLoaded && hasUsageBridge()) {
        await ensurePersistentUsageCacheLoaded();
        if (!canContinue()) return;
      }
      if (hasUsageBridge()) {
        await refreshLocalConversationFiles(true);
        if (!canContinue()) return;
      }
      const { h } = job;
      const work = [];
      const now = Date.now();
      for (const [id, raw] of Object.entries(allHomeSummaries(h.store.getState()))) {
        const sum = unwrapHomeSummary(raw);
        if (isManualSyncEligible(id, sum, now)) work.push([id, timeSec(sum.lastModifiedTime)]);
      }
      const laggingDeficits = getLaggingParentDeficits();
      const manualPriority = (id) => {
        if (laggingDeficits.has(id)) return 2;
        const sum = currentHomeSummary(h.store, id);
        if (isUnsplitForkNeedingSplit(id, sum)) return 1;
        return 0;
      };
      work.sort((a, b) => {
        const aPri = manualPriority(a[0]);
        const bPri = manualPriority(b[0]);
        if (aPri !== bPri) return bPri - aPri;
        return b[1] - a[1];
      });
      job.total = work.length;
      let dirtySinceSave = 0;
      let lastSaveAt = Date.now();
      let savedOnce = false;
      for (const [id] of work) {
        renderHomePanel();
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!canContinue()) break;
        const sum = currentHomeSummary(h.store, id);
        if (isManualSyncEligible(id, sum)) {
          const revBefore = usageRevision;
          await updateHomeUsage(id, sum, h, planHomeRead(id, sum, h, true), canContinue, true);
          if (usageRevision !== revBefore) {
            dirtySinceSave++;
            const nowMs = Date.now();
            if (!savedOnce || dirtySinceSave >= HISTORY_SYNC_SAVE_BATCH || nowMs - lastSaveAt >= HISTORY_SYNC_SAVE_MS) {
              saveUsageCache();
              savedOnce = true;
              dirtySinceSave = 0;
              lastSaveAt = nowMs;
            }
          }
        }
        job.done++;
        if (!canContinue()) break;
      }
    } finally {
      stopHistorySync();
      saveUsageCache();
      historySync = null;
      if (!runtime.destroyed && wasHero && job.panel === panelEl && job.panel.isConnected) renderHomePanel();
    }
  }

  // ── Home Greeting Copy Manager (reversible) ────────────────────────────
  const replacedGreetings = new Map();
  let wasHero = false;

  function syncGreeting(inHero, greeting = findHomeGreeting(findHomeRoot())) {
    const entering = inHero && !wasHero;
    if (inHero !== wasHero) homeVisitEpoch++;
    wasHero = inHero;
    if (!inHero) stopHistorySync();
    if (entering) {
      homeVisitUsed = 0;
      homeVisitScanned = 0;
      lastUsageFetchAt = 0;
      bookPick = Math.random();
      localFilesFreshForDeletion = false;
      localFilesFreshUntil = 0;
      if (runtime.cfg.homeLayout === 'studio') {
        void refreshLocalConversationFiles(true);
        refreshUsageRollup(false);
      }
    }
    if (isStudioHomeEnabled() && !persistRetryTimer) {
      if (usageCacheDirty) saveUsageCache();
      else if (hasPendingPersistDelta()) void flushPersistentUsageCache();
    }

    const h1 = inHero ? greeting?.querySelector('h1') : null;
    restoreGreetings(runtime.cfg.homeLayout === 'studio' ? h1 : null);
    if (!h1) return;

    if (runtime.cfg.homeLayout !== 'studio') {
      if (domTranslator && typeof domTranslator.translateNode === 'function') {
        domTranslator.translateNode(h1);
      }
      return;
    }

    const name = getDisplayName();
    const target = name ? `What's up next, ${name}?` : "What's up next?";
    if (h1.textContent !== target) {
      const originalIgnore = h1.getAttribute('data-ag-no-i18n');
      h1.setAttribute('data-ag-no-i18n', '');
      if (domTranslator && typeof domTranslator.revertNode === 'function') {
        domTranslator.revertNode(h1);
      }
      const prev = replacedGreetings.get(h1);
      const hostText = prev && h1.textContent === prev.written ? prev.host : h1.textContent || '';
      h1.textContent = target;
      replacedGreetings.set(h1, { host: hostText, written: target, originalIgnore: prev ? prev.originalIgnore : originalIgnore });
    }
  }

  function restoreGreetings(keep = null) {
    for (const [el, rec] of replacedGreetings) {
      if (el === keep) continue;
      if (rec.originalIgnore == null) el.removeAttribute('data-ag-no-i18n');
      else el.setAttribute('data-ag-no-i18n', rec.originalIgnore);
      if (el.textContent === rec.written) el.textContent = rec.host;
      replacedGreetings.delete(el);
    }
  }

  // ── Home Dashboard Card Renderer ───────────────────────────────────────
  let panelSeat = null;
  let panelEl = null;
  let heatTipEl = null;
  let unsyncedCountCache = null;
  let rollupAggCache = null;
  let modelColours = usageCore.createHomeModelColours();

  function ensurePanelSeat() {
    const home = findHomeRoot();
    if (!home || runtime.cfg.homeLayout !== 'studio') {
      unmountPanelSeat();
      return null;
    }
    const greeting = findHomeGreeting(home);
    if (!greeting?.parentElement) {
      unmountPanelSeat();
      return null;
    }

    if (!panelSeat || !panelSeat.isConnected || panelSeat.parentElement !== greeting.parentElement) {
      unmountPanelSeat();
      panelSeat = document.createElement('div');
      panelSeat.className = 'ag-cs-home-panel-seat';
      panelSeat.setAttribute('data-ag-no-i18n', '');
      panelEl = document.createElement('section');
      panelEl.className = 'ag-cs-home-panel';
      panelSeat.appendChild(panelEl);
      greeting.parentElement.insertBefore(panelSeat, greeting.nextSibling);
    }
    return panelEl;
  }

  function unmountPanelSeat() {
    stopHistorySync();
    if (panelSeat && panelSeat.parentElement) panelSeat.parentElement.removeChild(panelSeat);
    panelSeat = null;
    panelEl = null;
    heatTipEl = null;
    lastPanelRenderKey = '';
  }

  function showHeatTip(cell, grid) {
    const tipText = cell.getAttribute('data-tip');
    if (!tipText || !heatTipEl) return;
    heatTipEl.textContent = tipText;
    heatTipEl.setAttribute('data-shown', 'true');
    const gBox = grid.getBoundingClientRect();
    const cBox = cell.getBoundingClientRect();
    const tBox = heatTipEl.getBoundingClientRect();
    const centred = cBox.left + cBox.width / 2 - tBox.width / 2;
    const left = Math.min(Math.max(centred, gBox.left), gBox.right - tBox.width) - gBox.left;
    const above = cBox.top - gBox.top;
    const below = gBox.bottom - cBox.bottom;
    const sideBelow = below > above && below >= tBox.height + 6;
    const top = (sideBelow ? cBox.bottom + 6 : cBox.top - 6 - tBox.height) - gBox.top;
    heatTipEl.style.left = Math.round(left) + 'px';
    heatTipEl.style.top = Math.round(top) + 'px';
  }

  function hideHeatTip() {
    if (heatTipEl) heatTipEl.removeAttribute('data-shown');
  }

  function countUnsyncedUsage() {
    const state = cachedStore?.getState();
    const primary = state?.trajectorySummaries?.summaries;
    const fallback = state?.cascadeTrajectorySummaries;
    const revision = usageRevision;
    const cloudCount = cloudOnlyCascadeIds.size;
    const failedRev = manualFailedRevision;
    const localRev = localFilesRevision;
    const now = Date.now();
    if (unsyncedCountCache && unsyncedCountCache.primary === primary && unsyncedCountCache.fallback === fallback &&
        unsyncedCountCache.revision === revision &&
        unsyncedCountCache.cloudCount === cloudCount &&
        unsyncedCountCache.failedRev === failedRev &&
        unsyncedCountCache.localRev === localRev &&
        now < unsyncedCountCache.nextRetryAt) return unsyncedCountCache.count;
    let count = 0;
    for (const [id, raw] of Object.entries(allHomeSummaries(state))) {
      if (isManualSyncEligible(id, unwrapHomeSummary(raw), now)) count++;
    }
    let nextRetryAt = Infinity;
    for (const entry of manualFailedUsage.values()) {
      if (entry.retryAt < nextRetryAt) nextRetryAt = entry.retryAt;
    }
    unsyncedCountCache = {
      primary, fallback, revision, cloudCount, failedRev: manualFailedRevision, localRev, nextRetryAt, count,
    };
    return count;
  }

  function localDayKey(nowDate = new Date(Date.now())) {
    return `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}`;
  }

  function getAggregatedRollup(lang, nowDate = new Date(Date.now()), dayKey = localDayKey(nowDate)) {
    if (rollupAggCache &&
        rollupAggCache.revision === usageRevision &&
        rollupAggCache.range === activeRange &&
        rollupAggCache.bookPick === bookPick &&
        rollupAggCache.lang === lang &&
        rollupAggCache.dayKey === dayKey) {
      return rollupAggCache.data;
    }
    const data = usageCore.aggregateUsageRollup(Array.from(usageRecords.values()), activeRange, bookPick, lang, nowDate);
    rollupAggCache = { revision: usageRevision, range: activeRange, bookPick, lang, dayKey, data };
    return data;
  }

  function renderHomePanel(force = false) {
    const panel = ensurePanelSeat();
    if (!panel) return;
    const lang = getLang();
    const ui = uiText(lang);
    const skeleton = !usageHasData && usageLoading;
    const nowDate = new Date(Date.now());
    const dayKey = localDayKey(nowDate);
    const data = getAggregatedRollup(lang, nowDate, dayKey);
    const unsynced = historySync ? 0 : countUnsyncedUsage();
    const progress = historySync?.total ? `${historySync.done}/${historySync.total}` : '';
    const renderKey = [
      lang,
      dayKey,
      activeTab,
      activeRange,
      modelsExpanded ? '1' : '0',
      skeleton ? 'skel' : 'ready',
      usageRevision,
      usageRecords.size,
      unsynced,
      historySync ? (historySync.stopped ? 'stopping' : progress || 'starting') : '',
      data.sessions,
      data.calls,
      data.tokens,
      data.activeDays,
      data.peakHour || '',
      data.model || '',
    ].join('|');
    if (!force && renderKey === lastPanelRenderKey && panel.childElementCount > 0) return;
    lastPanelRenderKey = renderKey;

    const syncWasFocused = document.activeElement?.classList?.contains('ag-cs-home-history-sync') &&
      panel.contains(document.activeElement);
    panel.innerHTML = '';

    // Header: Tabs + Range Pills
    const head = document.createElement('div');
    head.className = 'ag-cs-home-panel-head';

    const tabs = document.createElement('div');
    tabs.className = 'ag-cs-home-tabs';
    for (const [id, label] of [
      ['overview', ui.tabOverview || 'Overview'],
      ['models', ui.tabModels || 'Models'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cs-home-tab';
      btn.setAttribute('data-tab', id);
      btn.textContent = label;
      if (activeTab === id) btn.setAttribute('data-active', '');
      btn.addEventListener('click', () => {
        activeTab = id;
        renderHomePanel();
      });
      tabs.appendChild(btn);
    }

    const ranges = document.createElement('div');
    ranges.className = 'ag-cs-home-ranges';
    for (const r of usageCore.HOME_RANGES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cs-home-range';
      btn.setAttribute('data-range', r.id);
      btn.textContent = typeof usageCore.homeRangeLabel === 'function' ? usageCore.homeRangeLabel(r, lang) : r.labelEn;
      if (activeRange === r.id) btn.setAttribute('data-active', '');
      btn.addEventListener('click', () => {
        activeRange = r.id;
        renderHomePanel();
      });
      ranges.appendChild(btn);
    }

    head.appendChild(tabs);
    let syncButton;
    if (unsynced || historySync) {
      const btn = syncButton = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cs-home-history-sync';
      const label = historySync
        ? (historySync.stopped ? ui.historySyncStopping || 'Pausing…' : ui.historySyncPause || 'Pause sync')
        : ui.historySyncStart || 'Sync history';
      const detail = historySync ? progress : String(unsynced);
      btn.textContent = detail ? `${label} (${detail})` : label;
      btn.title = historySync ? btn.textContent :
        (ui.historySyncIncomplete || 'Usage history is incomplete ({count} conversations remaining).').replace('{count}', detail);
      btn.setAttribute('aria-label', historySync ? btn.textContent : `${label}. ${btn.title}`);
      btn.disabled = Boolean(historySync?.stopped);
      btn.addEventListener('click', toggleHistorySync);
      head.appendChild(btn);
    }
    head.appendChild(ranges);
    panel.appendChild(head);
    if (
      syncWasFocused &&
      document.visibilityState !== 'hidden' &&
      (typeof document.hasFocus !== 'function' || document.hasFocus())
    ) {
      syncButton?.focus({ preventScroll: true });
    }

    if (activeTab === 'overview') {
      // 3x2 KPI grid
      const stats = document.createElement('div');
      stats.className = 'ag-cs-home-stats';
      const items = [
        ['sessions', ui.kpiSessions || 'Sessions', usageCore.formatHomeCount(data.sessions), String(data.sessions)],
        ['calls', ui.kpiCalls || 'Messages', usageCore.formatHomeCount(data.calls), String(data.calls)],
        ['tokens', ui.kpiTokens || 'Total tokens', usageCore.formatCompactTokens(data.tokens), usageCore.formatHomeCount(data.tokens) + ' tokens'],
        ['days', ui.kpiDays || 'Active days', usageCore.formatHomeCount(data.activeDays), String(data.activeDays)],
        ['peak', ui.kpiPeak || 'Peak hour', data.peakHour || '—', data.peakHour || '—'],
        ['model', ui.kpiFavModel || 'Favorite model', data.model || '—', data.model || '—'],
      ];
      for (const [k, label, valText, titleText] of items) {
        const cell = document.createElement('div');
        cell.className = 'ag-cs-home-stat';
        cell.setAttribute('data-stat', k);
        if (skeleton) cell.setAttribute('data-skeleton', '');
        const lbl = document.createElement('span');
        lbl.className = 'ag-cs-home-stat-label';
        lbl.textContent = label;
        const val = document.createElement('span');
        val.className = 'ag-cs-home-stat-value';
        val.textContent = skeleton ? '' : valText;
        if (!skeleton) val.title = titleText;
        cell.appendChild(lbl);
        cell.appendChild(val);
        stats.appendChild(cell);
      }
      panel.appendChild(stats);

      // 26x7 Heatmap grid
      const heat = document.createElement('div');
      heat.className = 'ag-cs-home-heat';
      if (skeleton) heat.setAttribute('data-skeleton', '');
      const fmt = usageCore.homeShortDateFormat(lang);
      for (const c of data.grid.cells) {
        const sq = document.createElement('span');
        sq.className = 'ag-cs-home-heat-cell';
        sq.setAttribute('data-level', String(c.level));
        if (!skeleton) {
          const tip = `${usageCore.homeShortDate(fmt, c.date)} — ${usageCore.formatCompactTokens(c.tokens)} ${ui.tokenUnit || 'tokens'}`;
          sq.setAttribute('data-tip', tip);
          sq.setAttribute('aria-label', tip);
        }
        heat.appendChild(sq);
      }
      heatTipEl = document.createElement('span');
      heatTipEl.className = 'ag-cs-home-heat-hint';
      heatTipEl.setAttribute('aria-hidden', 'true');
      heat.appendChild(heatTipEl);

      heat.addEventListener('mouseover', (ev) => {
        const target = ev.target && ev.target.closest ? ev.target.closest('.ag-cs-home-heat-cell') : null;
        if (target) showHeatTip(target, heat);
      });
      heat.addEventListener('mouseleave', hideHeatTip);
      panel.appendChild(heat);

      if (data.funBook) {
        const fun = document.createElement('span');
        fun.className = 'ag-cs-home-fun';
        fun.textContent = data.funBook;
        panel.appendChild(fun);
      }
    } else {
      // Models Tab: 30d/7d stacked bar chart + ranked list
      const models = data.models || [];
      if (models.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ag-cs-home-models-empty';
        empty.textContent = ui.noModelUsage || 'No model usage data yet';
        panel.appendChild(empty);
        return;
      }

      const ids = models.map((m) => m.id);
      for (const col of data.modelDays || []) {
        for (const id of Object.keys(col.models || {})) ids.push(id);
      }
      const colours = modelColours(ids);
      const columns = data.modelDays || [];
      const fmt = usageCore.homeShortDateFormat(lang);

      if (columns.length > 0) {
        let peak = 0;
        for (const col of columns) {
          let sum = 0;
          for (const t of Object.values(col.models)) sum += t;
          if (sum > peak) peak = sum;
        }
        const top = usageCore.axisMax(peak);
        const chart = document.createElement('div');
        chart.className = 'ag-cs-home-chart';

        const plot = document.createElement('div');
        plot.className = 'ag-cs-home-chart-plot';
        for (const at of [1, 0.75, 0.5, 0.25, 0]) {
          const tick = document.createElement('span');
          tick.className = 'ag-cs-home-chart-tick';
          tick.style.bottom = `${at * 100}%`;
          tick.textContent = top > 0 ? usageCore.formatCompactTokens(top * at) : '';
          plot.appendChild(tick);
        }

        const bars = document.createElement('div');
        bars.className = 'ag-cs-home-chart-bars';
        for (const col of columns) {
          let dayTotal = 0;
          const stack = [];
          for (const [mId, tok] of Object.entries(col.models)) {
            dayTotal += tok;
            stack.push({ id: mId, tokens: tok });
          }
          stack.sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));
          const colEl = document.createElement('span');
          colEl.className = 'ag-cs-home-chart-col';
          colEl.title = `${usageCore.homeShortDate(fmt, col.date)} · ${usageCore.formatCompactTokens(dayTotal)}`;
          colEl.style.height = `${top > 0 ? (dayTotal / top) * 100 : 0}%`;
          for (const slice of stack) {
            const seg = document.createElement('span');
            seg.className = 'ag-cs-home-chart-seg';
            seg.setAttribute('data-color', String(colours[slice.id] ?? 0));
            seg.style.height = `${dayTotal > 0 ? (slice.tokens / dayTotal) * 100 : 0}%`;
            colEl.appendChild(seg);
          }
          bars.appendChild(colEl);
        }
        plot.appendChild(bars);
        chart.appendChild(plot);

        const axis = document.createElement('div');
        axis.className = 'ag-cs-home-chart-axis';
        chart.appendChild(axis);
        panel.appendChild(chart);

        // Compute non-overlapping X ticks after layout
        requestAnimationFrame(() => {
          if (!axis.isConnected) return;
          const labels = columns.map((c) => usageCore.homeShortDate(fmt, c.date));
          const widths = labels.map((l) => Math.max(32, l.length * 6.5));
          const ticks = usageCore.homeChartTicks(widths, plot.clientWidth || 420);
          axis.innerHTML = '';
          for (const tk of ticks) {
            const sp = document.createElement('span');
            sp.className = 'ag-cs-home-chart-label';
            sp.style.left = `${tk.left}px`;
            sp.textContent = labels[tk.index];
            axis.appendChild(sp);
          }
        });
      }

      // Ranked model rows
      let totalAll = 0;
      for (const m of models) totalAll += m.tokens;
      const shown = modelsExpanded ? models : models.slice(0, usageCore.HOME_MODEL_ROWS);
      const listEl = document.createElement('div');
      listEl.className = 'ag-cs-home-models';
      for (const m of shown) {
        const row = document.createElement('div');
        row.className = 'ag-cs-home-model';
        row.title = `${m.id} · ${m.sessions} ${ui.sessionsUnit || 'sessions'}`;
        const sw = document.createElement('span');
        sw.className = 'ag-cs-home-model-swatch';
        sw.setAttribute('data-color', String(colours[m.id] ?? 0));
        const nm = document.createElement('span');
        nm.className = 'ag-cs-home-model-name';
        nm.textContent = m.id;
        const inp = (m.input || 0) + (m.cacheRead || 0) + (m.cacheWrite || 0);
        const outTok = m.output || 0;
        const sp = document.createElement('span');
        sp.className = 'ag-cs-home-model-split';
        sp.textContent = `${usageCore.formatCompactTokens(inp)} in · ${usageCore.formatCompactTokens(outTok)} out`;
        const sh = document.createElement('span');
        sh.className = 'ag-cs-home-model-share';
        sh.textContent = totalAll > 0 ? ((Math.round((m.tokens / totalAll) * 1000) / 10).toFixed(1) + '%') : '—';
        row.appendChild(sw);
        row.appendChild(nm);
        row.appendChild(sp);
        row.appendChild(sh);
        listEl.appendChild(row);
      }
      if (models.length > usageCore.HOME_MODEL_ROWS) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'ag-cs-home-models-more';
        const hiddenCount = models.length - shown.length;
        more.textContent = modelsExpanded
          ? ui.showLess || 'Show less'
          : typeof ui.showMoreN === 'function'
          ? ui.showMoreN(hiddenCount)
          : `Show ${hiddenCount} more`;
        more.addEventListener('click', () => {
          modelsExpanded = !modelsExpanded;
          renderHomePanel();
        });
        listEl.appendChild(more);
      }
      panel.appendChild(listEl);
    }
  }

  // ── Home Interactive ASCII Matrix & Ripple Field ───────────────────────
  let rippleMount = null;

  function motionReduced() {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function readRipplePalette(canvas) {
    const cs = getComputedStyle(canvas);
    const ink = rippleCore.parseCssColorToRgb(cs.getPropertyValue('--ag-cs-ripple-ink')) || [136, 146, 159];
    const wave = rippleCore.parseCssColorToRgb(cs.getPropertyValue('--ag-cs-ripple-wave')) || [127, 166, 255];
    const dark = isDarkTheme();
    const fontFamily = cs.getPropertyValue('--font-mono').trim() || 'ui-monospace, Consolas, monospace';
    return { ink, wave, dark, fontFamily };
  }

  function unmountRipple() {
    if (!rippleMount) return;
    rippleMount.disposed = true;
    clearTimeout(rippleMount.timer);
    if (rippleMount.rafId) cancelAnimationFrame(rippleMount.rafId);
    if (rippleMount.resizeRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rippleMount.resizeRafId);
    }
    rippleMount.resizeRafId = 0;
    if (rippleMount.ro && typeof rippleMount.ro.disconnect === 'function') rippleMount.ro.disconnect();
    if (rippleMount.root && typeof rippleMount.root.removeEventListener === 'function') {
      rippleMount.root.removeEventListener('pointerdown', rippleMount.onPress);
    }
    document.removeEventListener('visibilitychange', rippleMount.onVis);
    if (rippleMount.field && typeof rippleMount.field.dispose === 'function') {
      rippleMount.field.dispose();
    }
    if (rippleMount.host && typeof rippleMount.host.remove === 'function') {
      rippleMount.host.remove();
    }
    rippleMount = null;
  }

  function syncRipple(root) {
    const home = runtime.cfg.homeRipple !== false && runtime.cfg.homeLayout !== 'off'
      ? (root === undefined ? findHomeRoot() : root) : null;
    if (rippleMount && (rippleMount.root !== home || !rippleMount.canvas.isConnected)) {
      unmountRipple();
    }
    if (!home || rippleMount) return;

    const host = document.createElement('div');
    host.className = 'ag-cs-ripple-host';
    host.setAttribute('aria-hidden', 'true');
    const canvas = document.createElement('canvas');
    canvas.className = 'ag-cs-ripple-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);
    home.insertBefore(host, home.firstChild);

    const state = {
      root: home,
      host,
      canvas,
      width: -1,
      height: -1,
      dpr: 0,
      waves: null,
      field: null,
      timer: 0,
      rafId: 0,
      resizeRafId: 0,
      disposed: false,
      ro: null,
      onPress: null,
      onVis: null,
    };
    let previous = performance.now();
    let frameWanted = false;
    let drawnOnce = false;

    function layout() {
      const w = home.clientWidth;
      const h = home.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (w === state.width && h === state.height && dpr === state.dpr) return;
      state.width = w;
      state.height = h;
      state.dpr = dpr;
      if (w <= 0 || h <= 0) {
        if (state.field) {
          state.field.dispose();
          state.field = null;
        }
        state.waves = null;
        canvas.width = 0;
        canvas.height = 0;
        drawnOnce = false;
        return;
      }
      const cols = Math.ceil(w / rippleCore.RIPPLE.cellWidth);
      const rows = Math.ceil(h / rippleCore.RIPPLE.cellHeight);
      canvas.width = Math.round(cols * rippleCore.RIPPLE.cellWidth * dpr);
      canvas.height = Math.round(rows * rippleCore.RIPPLE.cellHeight * dpr);
      canvas.style.width = `${cols * rippleCore.RIPPLE.cellWidth}px`;
      canvas.style.height = `${rows * rippleCore.RIPPLE.cellHeight}px`;
      if (state.field) state.field.dispose();
      state.waves = rippleCore.createWaveField(cols, rows);
      state.field = rippleCore.createGlyphField(canvas, cols, rows, state.waves);
      drawnOnce = false;
    }

    function wake() {
      clearTimeout(state.timer);
      state.timer = 0;
      if (runtime.destroyed || frameWanted) return;
      if (document.hidden) {
        if (!drawnOnce && canvas.width > 0) drawFrame(performance.now());
        return;
      }
      frameWanted = true;
      state.rafId = requestAnimationFrame(drawFrame);
    }

    function sleep(now) {
      if (runtime.destroyed || document.hidden) return;
      const period = 1000 / rippleCore.RIPPLE.changeRate;
      state.timer = setTimeout(wake, period - (now % period) + 1);
    }

    function drawFrame(now) {
      state.rafId = 0;
      frameWanted = false;
      if (runtime.destroyed) return;
      const still = motionReduced();
      if (state.waves) state.waves.advance(still ? 0 : (now - previous) / 1000);
      previous = now;
      if (canvas.width > 0 && state.field && state.field.needsDraw(now, still)) {
        const pal = readRipplePalette(canvas);
        state.field.draw(now, pal, still);
        drawnOnce = true;
      }
      if (state.field && state.field.busy() && !still) wake();
      else sleep(now);
    }

    state.onPress = (ev) => {
      if (ev.button !== 0 || motionReduced() || !state.waves) return;
      const rect = canvas.getBoundingClientRect();
      const col = Math.floor((ev.clientX - rect.left) / rippleCore.RIPPLE.cellWidth);
      const row = Math.floor((ev.clientY - rect.top) / rippleCore.RIPPLE.cellHeight);
      previous = performance.now();
      state.waves.disturb(col, row);
      wake();
    };
    home.addEventListener('pointerdown', state.onPress, { passive: true });

    state.onVis = () => {
      if (!document.hidden) {
        previous = performance.now();
        wake();
      } else {
        clearTimeout(state.timer);
        state.timer = 0;
        if (state.rafId) cancelAnimationFrame(state.rafId);
        state.rafId = 0;
        frameWanted = false;
      }
    };
    document.addEventListener('visibilitychange', state.onVis);

    if (typeof ResizeObserver === 'function') {
      state.ro = new ResizeObserver(() => {
        if (runtime.destroyed || state.disposed || state.resizeRafId) return;
        if (typeof requestAnimationFrame === 'function') {
          state.resizeRafId = requestAnimationFrame(() => {
            state.resizeRafId = 0;
            if (runtime.destroyed || state.disposed) return;
            layout();
            // Paint the freshly resized canvas in this same frame: assigning canvas.width/height
            // cleared the buffer, and waiting for a second rAF would composite a blank frame.
            if (canvas.width > 0 && state.field) {
              try {
                state.field.draw(performance.now(), readRipplePalette(canvas), motionReduced());
                drawnOnce = true;
              } catch {}
            }
            wake();
          });
        } else {
          layout();
          wake();
        }
      });
      state.ro.observe(home);
    }
    layout();
    state.refreshTheme = () => {
      if (state.field) state.field.invalidate();
      if (document.hidden && canvas.width > 0) drawFrame(performance.now());
      else wake();
    };
    wake();
    rippleMount = state;
  }

  return {
    syncWindowUnreadConfig, teardownWindowUnreadBadge, pollUnreadStore,
    onUsageCacheResult, teardownUsageCacheBridge, cancelHomeUsageWork, ensurePersistentUsageCacheLoaded, refreshLocalConversationFiles,
    cloudOnlyCascadeIds, MAX_HOME_FULL_STEPS, sameCascadeId, ensureHooks, findCascadeAgentStateProvider,
    unwatchAllAgentStateProviders, unwatchDotOnlyAgentStateProviders, watchAgentStateProvider, resolveTrajectoryPayload,
    findHomeRoot, findHomeGreeting, isHomeComposer, isHostViewHidden, pickPrimaryComposer,
    normalizeCascadeId, resolveCascadeId, usageRecords, recordActiveUsage, refreshUsageRollup,
    syncGreeting, restoreGreetings, unmountPanelSeat, renderHomePanel, motionReduced,
    unmountRipple, syncRipple,
    get cachedSvc() { return cachedSvc; },
    get storeUnsub() { return storeUnsub; },
    set storeUnsub(value) { storeUnsub = value; },
    get storeDebounce() { return storeDebounce; },
    set storeDebounce(value) { storeDebounce = value; },
    get panelEl() { return panelEl; },
    get rippleMount() { return rippleMount; },
  };
});
