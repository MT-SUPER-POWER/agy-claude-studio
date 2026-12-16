(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createComposerHud(runtime) {
  const {
    usageCore, setTimeout, clearTimeout, requestAnimationFrame, getLang, uiText,
    fmtBucketReset, sameCascadeId, ensureHooks, normalizeCascadeId, resolveCascadeId,
  } = runtime;

  // ── Composer Decorations, Token HUD Inspector, Effort Slider & Smooth Caret ─
  const MAX_ACTIVE_TRAJ_CACHE = 40;
  const MAX_SUBAGENT_TRAJ_CACHE = 80;
  const activeTrajCache = new Map(); // cascadeId -> { fetching, lastMod, lastStep, data }
  const subagentTrajCache = new Map(); // subId -> { stepCount, status, analysis }
  function pruneMapCache(map, maxEntries, protectedKeys) {
    if (!map || map.size <= maxEntries) return;
    for (const k of map.keys()) {
      if (map.size <= maxEntries) break;
      if (protectedKeys && protectedKeys.has(k)) continue;
      const val = map.get(k);
      if (val && (val.fetching || val.promise)) continue;
      map.delete(k);
    }
  }
  const knownModelMaxCtx = new Map(); // normalized model base -> maxContextTokens
  const expandedHudGroups = new Set();
  const QUOTA_MANUAL_REFRESH_COOLDOWN_MS =
    Number(usageCore?.QUOTA_MANUAL_REFRESH_COOLDOWN_MS) || 180000;
  const QUOTA_SNAPSHOT_TTL_MS =
    Number(usageCore?.QUOTA_SNAPSHOT_TTL_MS) || 30 * 60 * 1000;
  let cachedQuotaData = null;
  let quotaFetchPromise = null;
  let lastManualQuotaRefreshAt = 0;
  let activeQuotaSnapshot = null; // unified snapshot from passive native reads, manual refreshes, or persisted storage
  let lastQuotaAccountKey = null;
  let hydratedQuotaAccountKey = null;
  let quotaAccountEpoch = 0;
  let lastQuotaStoreRef = null;
  let lastAnonSessionSig = '';
  let lastQuotaHadUserStatus = false;
  let lastQuotaSwitchAtMs = 0;
  let postSwitchProvenanceActive = false;
  const quarantinedHostQueries = new Map(); // cacheKey -> { dataRef, requestId, fulfilledTimeStamp, startedTimeStamp, switchAtMs }
  const pendingQueryRequestIdsForCurrentAccount = new Set();
  let expiredWindowTombstones = new Map(); // poolKey -> Map<window, expiredAtFetchTs>
  let lastObservedHostQueries = new Map(); // cacheKey -> { dataRef, requestId, fulfilledTimeStamp, startedTimeStamp }
  let lastIngestedHostSig = null; // { accountKey, sessionKey, cacheKey, sourceRawRef, updatedAt, activeWindowSig }
  let cancelNativeQuotaRequest = null;
  let quotaCacheSource = 'none'; // 'modelQuotaApi' | 'userStatus' | 'manual' | 'snapshot' | 'none'
  let quotaCacheUpdatedAt = 0;
  let quotaPassiveSig = null;
  let quotaFeedback = null; // { text, kind, until }
  let quotaFeedbackTimer = null;
  let openPopover = null;
  let openPopoverAnchor = null;
  let quotaTip = null;
  let quotaTipOwner = null;
  let openPopoverCascadeId = '';
  let activeHudTab = 'breakdown';

  function normalizeModelCtxKey(label) {
    return String(label || '')
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\b(?:low|medium|med|high|xhigh|extra|max|minimal|light|none|off|ultra)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function getKnownMaxContextForCard(card, data) {
    const key = normalizeModelCtxKey(getCurrentModelLabel(card) || data?.lastModel || '');
    return (key && knownModelMaxCtx.get(key)) || 0;
  }

  function createEmptyConvoData(cascadeId = '', maxContextTokens = 0) {
    const known = maxContextTokens > 0 ? { maxContextTokens } : undefined;
    if (usageCore && typeof usageCore.analyzeActiveConversation === 'function') {
      return usageCore.analyzeActiveConversation(null, { cascadeId, knownLimits: known });
    }
    const maxCtx = maxContextTokens > 0 ? maxContextTokens : 256000;
    return {
      cascadeId: String(cascadeId || ''),
      turns: 0,
      turnDetails: [],
      toolBreakdown: [],
      chatMsgTokens: 0,
      toolResultsTokens: 0,
      overheadTokens: 0,
      lastModel: '',
      lastFreshInput: 0,
      lastCacheRead: 0,
      lastOutput: 0,
      lastThinking: 0,
      totalOutput: 0,
      subagents: [],
      subagentCount: 0,
      subagentCalls: 0,
      subagentTokens: 0,
      calls: 0,
      totalCalls: 0,
      callList: [],
      lastCall: null,
      hasCalls: false,
      steps: 0,
      totalSteps: 0,
      contextUsed: 0,
      contextRemaining: maxCtx,
      maxContextTokens: maxCtx,
      contextPct: 0,
      contextRemainingPct: 100,
      sysTokens: 0,
      toolsTokens: 0,
      msgTokens: 0,
      sysChildren: [],
      toolsChildren: [],
      msgChildren: [],
      topSteps: [],
      userMsgTokens: 0,
      botMsgTokens: 0,
      toolIoTokens: 0,
      sumInput: 0,
      sumCacheRead: 0,
      sumCacheWrite: 0,
      sumOutput: 0,
      sumThinking: 0,
      sumResponse: 0,
      totalTokens: 0,
      sumAllTokens: 0,
      cacheHitPct: 0,
      overallCacheHitPct: 0,
      overallThinkPct: 0,
      lastSpeed: 0,
      lastTtft: 0,
      avgTtft: 0,
      avgSpeed: 0,
      latestValidSpeed: 0,
      liveSpeed: 0,
      liveTokens: 0,
      displaySpeed: 0,
      isLiveSpeed: false,
      peakSpeed: 0,
      sustainedPeakSpeed: 0,
      checkpointIdx: -1,
      compactedSteps: 0,
      truncationReason: 0,
      budgets: { customizationTokenBudget: 20000, rulesTokenBudget: 20000 },
      hasActiveLimits: false,
      isRunning: false,
      isThinking: false,
      hasError: false,
    };
  }

  function resolveCardConvoData(card, fallbackData) {
    const ib = card?.closest?.('[data-testid="agent-input-box"]');
    const cid = resolveCascadeId(ib);
    if (cid) {
      const hit = activeTrajCache.get(cid)?.data;
      if (hit) return hit;
    }
    return card?._agCsLastData || fallbackData || createEmptyConvoData(cid, getKnownMaxContextForCard(card, fallbackData));
  }

  function closeContextPopover() {
    if (openPopover && openPopover.parentElement) openPopover.parentElement.removeChild(openPopover);
    openPopover = null;
    openPopoverAnchor = null;
    openPopoverCascadeId = '';
  }

  function formatCompactK(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return (v / 1000000).toFixed(2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getCurrentModelLabel(card) {
    const scope = card || document;
    const btn = scope.querySelector('[data-testid="model-selector-trigger"]');
    if (btn) {
      const aria = btn.getAttribute('aria-label') || '';
      const jaMatch = aria.match(/（現在[：:]\s*(.+)）$/);
      if (jaMatch && jaMatch[1]) return jaMatch[1].trim();
      const m = aria.match(/(?:当前|目前|而家|现在|現在|Current)[：:]\s*(.+)$/i);
      if (m && m[1]) return m[1].trim();
      const txt = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) return txt;
    }
    return '';
  }

  const EDITOR_BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR']);

  function isHiddenDraftNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hidden === true) return true;
    const ariaHidden = typeof node.getAttribute === 'function' ? node.getAttribute('aria-hidden') : null;
    if (ariaHidden === 'true') return true;
    const st = node.style;
    if (st && (st.display === 'none' || st.visibility === 'hidden')) return true;
    const cls = typeof node.className === 'string' ? node.className : '';
    if (cls && /\b(?:sr-only|hidden)\b/.test(cls)) return true;
    return false;
  }

  function readEditorPlainText(ed) {
    if (!ed) return '';
    if (!ed.childNodes || ed.childNodes.length === 0) return String(ed.textContent || '');
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.nodeValue) parts.push(node.nodeValue);
        return;
      }
      if (node.nodeType !== 1) return;
      if (node !== ed && isHiddenDraftNode(node)) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BR') {
        parts.push('\n');
        return;
      }
      const isBlock = node !== ed && EDITOR_BLOCK_TAGS.has(tag);
      if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
        parts.push('\n');
      }
      const kids = node.childNodes;
      if (kids && kids.length) {
        for (let i = 0; i < kids.length; i += 1) walk(kids[i]);
      } else if (node.textContent) {
        parts.push(node.textContent);
      }
      if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
        parts.push('\n');
      }
    };
    walk(ed);
    return parts.join('');
  }

  function getDraftInfo(card) {
    const scope = card || document.querySelector('[data-testid="agent-input-box"]') || document;
    const ed = scope.querySelector ? scope.querySelector('[contenteditable="true"]') : null;
    if (!ed || typeof usageCore.estimateTextTokens !== 'function') {
      return { tokens: 0, chars: 0, cjk: 0, words: 0, codeSymbols: 0 };
    }
    const textContentRaw = String(ed.textContent || '');
    if (!textContentRaw.trim()) {
      return { tokens: 0, chars: 0, cjk: 0, words: 0, codeSymbols: 0 };
    }
    // Extract plain text from DOM nodes without forcing synchronous layout.
    const raw = readEditorPlainText(ed).trim();
    if (!raw) {
      return { tokens: 0, chars: 0, cjk: 0, words: 0, codeSymbols: 0 };
    }
    return usageCore.estimateTextTokens(raw);
  }

  function clearQuotaFeedback() {
    if (quotaFeedbackTimer) {
      clearTimeout(quotaFeedbackTimer);
      quotaFeedbackTimer = null;
    }
    quotaFeedback = null;
  }

  function setQuotaFeedback(text, kind = 'info', durationMs = 3600) {
    clearQuotaFeedback();
    if (!text) return;
    quotaFeedback = { text: String(text), kind, until: Date.now() + durationMs };
    quotaFeedbackTimer = setTimeout(() => {
      quotaFeedbackTimer = null;
      quotaFeedback = null;
      if (!runtime.destroyed && openPopover?.isConnected) {
        const card = openPopoverAnchor?.closest?.('.surface-composer-card');
        const latest = openPopover._agCsRenderedData || resolveCardConvoData(card, null);
        runtime.renderContextPopoverContent(openPopover, latest, openPopoverCascadeId);
        if (openPopoverAnchor && openPopoverAnchor.isConnected) {
          runtime.positionPopoverAboveAnchor(openPopover, openPopoverAnchor);
        }
      }
    }, durationMs);
  }

  function getQuotaManualCooldown(nowMs = Date.now()) {
    if (typeof usageCore?.getQuotaCooldownStatus === 'function') {
      return usageCore.getQuotaCooldownStatus(lastManualQuotaRefreshAt, nowMs, QUOTA_MANUAL_REFRESH_COOLDOWN_MS);
    }
    if (!(lastManualQuotaRefreshAt > 0)) return { inCooldown: false, remainingMs: 0, remainingSec: 0 };
    const remainingMs = Math.max(0, QUOTA_MANUAL_REFRESH_COOLDOWN_MS - Math.max(0, nowMs - lastManualQuotaRefreshAt));
    return { inCooldown: remainingMs > 0, remainingMs, remainingSec: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0 };
  }

  function formatQuotaCooldownWait(remainingSec, lang) {
    if (typeof usageCore?.fmtCooldownWait === 'function') {
      return usageCore.fmtCooldownWait(remainingSec, lang);
    }
    const sec = Math.max(1, Math.ceil(Number(remainingSec) || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? (s > 0 ? `${m}m ${s}s` : `${m}m`) : `${s}s`;
  }

  function getQuotaStorage() {
    try {
      if (runtime && Object.prototype.hasOwnProperty.call(runtime, 'quotaStorage')) {
        return runtime.quotaStorage || null;
      }
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }

  function resolveAnonSessionSig(userStatusObj) {
    if (!userStatusObj || typeof userStatusObj !== 'object') return '';
    const parts = [];
    for (const k of ['name', 'displayName', 'username', 'sub', 'login', 'handle', 'teamId', 'organizationId', 'orgId', 'workspaceId', 'sessionId']) {
      const v = userStatusObj[k];
      if (typeof v === 'string' && v.trim()) parts.push(`${k}:${v.trim()}`);
      else if (typeof v === 'number' && Number.isFinite(v)) parts.push(`${k}:${v}`);
    }
    const tier = userStatusObj.userTier;
    if (tier && typeof tier === 'object') {
      if (typeof tier.id === 'string' && tier.id.trim()) parts.push(`tid:${tier.id.trim()}`);
      if (typeof tier.name === 'string' && tier.name.trim()) parts.push(`tnm:${tier.name.trim()}`);
    }
    const plan = userStatusObj.planStatus?.planInfo;
    if (plan && typeof plan === 'object') {
      if (typeof plan.planName === 'string' && plan.planName.trim()) parts.push(`pn:${plan.planName.trim()}`);
      if (typeof plan.teamsTier === 'string' && plan.teamsTier.trim()) parts.push(`tt:${plan.teamsTier.trim()}`);
    }
    return parts.join('|');
  }

  function hasAnyUserStatusData(userStatusObj, accountKey, anonSig) {
    if (!userStatusObj || typeof userStatusObj !== 'object') return false;
    return Boolean(
      accountKey ||
      anonSig ||
      userStatusObj.cascadeModelConfigData?.clientModelConfigs ||
      userStatusObj.userTier ||
      userStatusObj.planStatus
    );
  }

  function recordObservedPendingQueries(st) {
    const queries = st?.modelQuotaApi?.queries;
    if (!queries || typeof queries !== 'object') return;
    for (const [key, entry] of Object.entries(queries)) {
      if (!entry || typeof entry !== 'object') continue;
      const reqId = typeof entry.requestId === 'string' ? entry.requestId : '';
      if (entry.status !== 'pending' || !reqId) continue;
      const startedTs = typeof entry.startedTimeStamp === 'number' && Number.isFinite(entry.startedTimeStamp)
        ? entry.startedTimeStamp
        : 0;
      const q = quarantinedHostQueries.get(key);
      const matchesPreSwitch =
        (startedTs > 0 && lastQuotaSwitchAtMs > 0 && startedTs < lastQuotaSwitchAtMs) ||
        Boolean(q && q.requestId && q.requestId === reqId);
      if (!matchesPreSwitch) {
        pendingQueryRequestIdsForCurrentAccount.add(reqId);
      }
    }
  }

  function recordObservedHostQueries(st) {
    lastObservedHostQueries = new Map();
    const queries = st?.modelQuotaApi?.queries;
    if (!queries || typeof queries !== 'object') return;
    recordObservedPendingQueries(st);
    for (const [key, entry] of Object.entries(queries)) {
      if (!entry || typeof entry !== 'object') continue;
      const ts = typeof entry.fulfilledTimeStamp === 'number' && Number.isFinite(entry.fulfilledTimeStamp)
        ? entry.fulfilledTimeStamp
        : 0;
      const startedTs = typeof entry.startedTimeStamp === 'number' && Number.isFinite(entry.startedTimeStamp)
        ? entry.startedTimeStamp
        : 0;
      const reqId = typeof entry.requestId === 'string' ? entry.requestId : '';
      lastObservedHostQueries.set(key, {
        dataRef: entry.data || null,
        requestId: reqId,
        fulfilledTimeStamp: ts,
        startedTimeStamp: startedTs,
      });
    }
  }

  function quarantineObservedHostQueries(nowMs = Date.now()) {
    for (const [key, snap] of lastObservedHostQueries.entries()) {
      quarantinedHostQueries.set(key, { ...snap, switchAtMs: nowMs });
    }
  }

  function quarantineHostQueriesFromState(st, nowMs = Date.now()) {
    const queries = st?.modelQuotaApi?.queries;
    if (!queries || typeof queries !== 'object') return;
    for (const [key, entry] of Object.entries(queries)) {
      if (!entry || typeof entry !== 'object') continue;
      const ts = typeof entry.fulfilledTimeStamp === 'number' && Number.isFinite(entry.fulfilledTimeStamp)
        ? entry.fulfilledTimeStamp
        : 0;
      const startedTs = typeof entry.startedTimeStamp === 'number' && Number.isFinite(entry.startedTimeStamp)
        ? entry.startedTimeStamp
        : 0;
      const reqId = typeof entry.requestId === 'string' ? entry.requestId : '';
      quarantinedHostQueries.set(key, {
        dataRef: entry.data || null,
        requestId: reqId,
        fulfilledTimeStamp: ts,
        startedTimeStamp: startedTs,
        switchAtMs: nowMs,
      });
    }
  }

  function isHostQueryQuarantined(cacheKey, entry) {
    if (!entry || typeof entry !== 'object') return false;
    const startedTs = typeof entry.startedTimeStamp === 'number' && Number.isFinite(entry.startedTimeStamp)
      ? entry.startedTimeStamp
      : 0;
    const ts = typeof entry.fulfilledTimeStamp === 'number' && Number.isFinite(entry.fulfilledTimeStamp)
      ? entry.fulfilledTimeStamp
      : 0;
    const reqId = typeof entry.requestId === 'string' ? entry.requestId : '';
    if (startedTs > 0 && lastQuotaSwitchAtMs > 0 && startedTs < lastQuotaSwitchAtMs) {
      return true;
    }
    if (cacheKey && quarantinedHostQueries.has(cacheKey)) {
      const q = quarantinedHostQueries.get(cacheKey);
      if (q.dataRef && entry.data === q.dataRef) return true;
      if (q.requestId && reqId && reqId === q.requestId) return true;
      if (startedTs > 0 && q.switchAtMs > 0 && startedTs < q.switchAtMs) return true;
      if (ts <= q.fulfilledTimeStamp) {
        const hasNewReq = Boolean(reqId && reqId !== q.requestId);
        const hasNewData = Boolean(entry.data && entry.data !== q.dataRef);
        if (!(hasNewReq && hasNewData)) return true;
      }
    }
    if (postSwitchProvenanceActive) {
      const provenByStartTs = startedTs > 0 && lastQuotaSwitchAtMs > 0 && startedTs >= lastQuotaSwitchAtMs;
      const provenByPending = Boolean(reqId && pendingQueryRequestIdsForCurrentAccount.has(reqId));
      if (!provenByStartTs && !provenByPending) {
        return true;
      }
    }
    if (cacheKey && quarantinedHostQueries.has(cacheKey)) {
      quarantinedHostQueries.delete(cacheKey);
    }
    return false;
  }

  function currentQuotaSessionKey(accountKey) {
    return accountKey || `anon:${quotaAccountEpoch}`;
  }

  function maxTombstoneTimestamp(map) {
    let maxTs = 0;
    if (!(map instanceof Map)) return 0;
    for (const winMap of map.values()) {
      for (const ts of winMap.values()) {
        if (typeof ts === 'number' && Number.isFinite(ts) && ts > maxTs) maxTs = ts;
      }
    }
    return maxTs;
  }

  function persistQuotaStateForAccount(accountKey, snapshot, nowMs) {
    if (!accountKey || typeof usageCore?.savePersistedQuotaSnapshot !== 'function') return;
    if (snapshot) {
      usageCore.savePersistedQuotaSnapshot(
        getQuotaStorage(),
        accountKey,
        { ...snapshot, expiredWindowTombstones },
        nowMs,
        QUOTA_SNAPSHOT_TTL_MS,
      );
      return;
    }
    if (expiredWindowTombstones instanceof Map && expiredWindowTombstones.size > 0) {
      const tombTs = maxTombstoneTimestamp(expiredWindowTombstones);
      if (tombTs > 0) {
        usageCore.savePersistedQuotaSnapshot(
          getQuotaStorage(),
          accountKey,
          { fetchedAt: tombTs, origin: 'native', groups: [], expiredWindowTombstones },
          nowMs,
          QUOTA_SNAPSHOT_TTL_MS,
        );
        return;
      }
    }
    usageCore.savePersistedQuotaSnapshot(getQuotaStorage(), accountKey, null, nowMs, QUOTA_SNAPSHOT_TTL_MS);
  }

  function tombstonesSignature(map) {
    if (!(map instanceof Map) || map.size === 0) return '';
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([pk, wm]) => `${pk}:${Array.from(wm.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([w, t]) => `${w}=${t}`).join(',')}`)
      .join('|');
  }

  function clearSupersededTombstones(groups, fallbackFetchedAt) {
    if (!(expiredWindowTombstones instanceof Map) || expiredWindowTombstones.size === 0) return;
    for (const g of groups || []) {
      const pk = typeof usageCore?.resolveQuotaPoolKey === 'function' ? usageCore.resolveQuotaPoolKey(g) : (g?.poolKey || '');
      const winMap = expiredWindowTombstones.get(pk);
      if (!winMap) continue;
      for (const b of g?.buckets || []) {
        if (!b || b.disabled) continue;
        const w = String(b.window || '');
        const tombTs = winMap.get(w) || 0;
        const bTs = typeof b.fetchedAt === 'number' && b.fetchedAt > 0 ? b.fetchedAt : fallbackFetchedAt;
        if (tombTs > 0 && bTs > tombTs) {
          winMap.delete(w);
        }
      }
      if (winMap.size === 0) expiredWindowTombstones.delete(pk);
    }
  }

  function resetQuotaSnapshotState() {
    activeQuotaSnapshot = null;
    lastQuotaAccountKey = null;
    hydratedQuotaAccountKey = null;
    quotaAccountEpoch = 0;
    lastQuotaStoreRef = null;
    lastAnonSessionSig = '';
    lastQuotaHadUserStatus = false;
    lastQuotaSwitchAtMs = 0;
    postSwitchProvenanceActive = false;
    lastIngestedHostSig = null;
    quarantinedHostQueries.clear();
    pendingQueryRequestIdsForCurrentAccount.clear();
    expiredWindowTombstones = new Map();
    lastObservedHostQueries.clear();
  }

  function ingestQuotaSnapshot(hit, store, userStatusObj, origin = 'native', nowMs = Date.now()) {
    if (!hit || !hit.raw) return null;
    if (typeof usageCore?.isValidQuotaTimestamp === 'function' &&
        !usageCore.isValidQuotaTimestamp(hit.updatedAt, nowMs, QUOTA_SNAPSHOT_TTL_MS)) {
      return null;
    }
    const accountKey =
      typeof usageCore?.resolveQuotaAccountKey === 'function'
        ? usageCore.resolveQuotaAccountKey(userStatusObj)
        : '';
    const sessionKey = currentQuotaSessionKey(accountKey);
    const prevForSession =
      activeQuotaSnapshot &&
      activeQuotaSnapshot.accountKey === accountKey &&
      (activeQuotaSnapshot.sessionKey || activeQuotaSnapshot.accountKey || '') === sessionKey
        ? activeQuotaSnapshot
        : null;
    const sanitized =
      typeof usageCore?.sanitizeQuotaSnapshotFromRaw === 'function'
        ? usageCore.sanitizeQuotaSnapshotFromRaw(hit.raw, {
            fetchedAt: hit.updatedAt,
            origin,
            accountKey,
            sessionKey,
            prevSnapshot: prevForSession,
            prunedWindowsByPool: hit.prunedWindowsByPool || null,
            nowMs,
            ttlMs: QUOTA_SNAPSHOT_TTL_MS,
          })
        : null;
    if (!sanitized) return null;
    const merged =
      typeof usageCore?.mergeQuotaSnapshots === 'function' && prevForSession
        ? usageCore.mergeQuotaSnapshots(prevForSession, sanitized, nowMs, QUOTA_SNAPSHOT_TTL_MS)
        : sanitized;
    if (!merged) return null;
    clearSupersededTombstones(merged.groups, merged.fetchedAt);
    activeQuotaSnapshot = {
      ...merged,
      accountKey,
      sessionKey,
      store,
      sourceRawRef: hit.sourceRawRef || hit.raw,
      expiredWindowTombstones,
      restored: false,
    };
    lastQuotaAccountKey = accountKey;
    lastIngestedHostSig = {
      accountKey,
      sessionKey,
      cacheKey: hit.cacheKey || '',
      sourceRawRef: hit.sourceRawRef || hit.raw,
      updatedAt: hit.updatedAt,
      activeWindowSig: hit.activeWindowSig || merged.activeWindowSig || '',
    };
    if (accountKey) {
      hydratedQuotaAccountKey = accountKey;
      if (typeof usageCore?.savePersistedQuotaSnapshot === 'function') {
        usageCore.savePersistedQuotaSnapshot(getQuotaStorage(), accountKey, activeQuotaSnapshot, nowMs, QUOTA_SNAPSHOT_TTL_MS);
      }
    }
    return activeQuotaSnapshot;
  }

  // Strictly passive quota reader: reads Antigravity host Redux cache (`modelQuotaApi.queries`
  // or `userStatus.cascadeModelConfigData.clientModelConfigs`) and unifies it with the
  // account-isolated Studio snapshot cache with zero RPC calls or timers.
  function syncPassiveQuotaCache(forceRecompute = false) {
    if (typeof usageCore?.normalizeQuotaData !== 'function') {
      return { data: cachedQuotaData, changed: false };
    }
    const nowMs = Date.now();
    const h = ensureHooks(true);
    const store = h?.store || findHostReduxStore();
    let st = null;
    try {
      st = store?.getState?.() || null;
    } catch {
      st = null;
    }
    const lang = getLang();
    const userStatusObj =
      typeof usageCore.unwrapUserStatus === 'function'
        ? usageCore.unwrapUserStatus(st)
        : st?.userStatus?.userStatus || st?.userStatus || null;
    const modelConfigsRef = userStatusObj?.cascadeModelConfigData?.clientModelConfigs || null;
    const creditsRef = st?.credits || null;
    const userTierRef = userStatusObj?.userTier || null;
    const planStatusRef = userStatusObj?.planStatus || null;

    const accountKey =
      typeof usageCore.resolveQuotaAccountKey === 'function'
        ? usageCore.resolveQuotaAccountKey(userStatusObj)
        : '';
    const anonSig = accountKey ? '' : resolveAnonSessionSig(userStatusObj);
    const hasUserStatus = hasAnyUserStatusData(userStatusObj, accountKey, anonSig);

    // Detect account switches (A -> B, A -> anon, anon -> B) and anonymous session/store/login switches.
    const accountSwitched = lastQuotaAccountKey !== null && accountKey !== lastQuotaAccountKey;
    const storeSwitched = lastQuotaStoreRef !== null && store !== lastQuotaStoreRef;
    const anonSessionSwitched =
      !accountKey &&
      lastQuotaAccountKey === '' &&
      (anonSig !== lastAnonSessionSig || hasUserStatus !== lastQuotaHadUserStatus);

    if (accountSwitched || storeSwitched || anonSessionSwitched) {
      const hadPriorSession = Boolean(lastQuotaAccountKey) || lastQuotaHadUserStatus;
      const hadObservedQueries = lastObservedHostQueries.size > 0;
      quotaAccountEpoch += 1;
      lastQuotaSwitchAtMs = nowMs;
      quarantineObservedHostQueries(nowMs);
      if (hadPriorSession) {
        quarantineHostQueriesFromState(st, nowMs);
      }
      if (hadPriorSession || hadObservedQueries) {
        postSwitchProvenanceActive = true;
      }
      pendingQueryRequestIdsForCurrentAccount.clear();
      expiredWindowTombstones = new Map();
      activeQuotaSnapshot = null;
      hydratedQuotaAccountKey = null;
      lastIngestedHostSig = null;
      quotaPassiveSig = null;
      if (cancelNativeQuotaRequest) {
        try { cancelNativeQuotaRequest(); } catch {}
      }
    }
    recordObservedHostQueries(st);
    lastQuotaAccountKey = accountKey;
    lastQuotaStoreRef = store;
    lastAnonSessionSig = anonSig;
    lastQuotaHadUserStatus = hasUserStatus;
    const sessionKey = currentQuotaSessionKey(accountKey);

    // Cold-start hydration from sanitized, hashed-account localStorage snapshot (zero RPC).
    if (accountKey && !activeQuotaSnapshot && hydratedQuotaAccountKey !== accountKey) {
      hydratedQuotaAccountKey = accountKey;
      const loaded =
        typeof usageCore.loadPersistedQuotaSnapshot === 'function'
          ? usageCore.loadPersistedQuotaSnapshot(
              getQuotaStorage(),
              accountKey,
              nowMs,
              QUOTA_SNAPSHOT_TTL_MS,
              { includeTombstoneOnly: true },
            )
          : null;
      if (loaded) {
        if (
          loaded.expiredWindowTombstones instanceof Map &&
          loaded.expiredWindowTombstones.size > 0 &&
          typeof usageCore.mergeExpiredWindowTombstones === 'function'
        ) {
          expiredWindowTombstones = usageCore.mergeExpiredWindowTombstones(
            expiredWindowTombstones,
            loaded.expiredWindowTombstones,
            nowMs,
            QUOTA_SNAPSHOT_TTL_MS,
          );
        }
        if (!loaded.tombstoneOnly && Array.isArray(loaded.groups) && loaded.groups.length > 0) {
          activeQuotaSnapshot = {
            ...loaded,
            accountKey,
            sessionKey,
            store,
            sourceRawRef: null,
            expiredWindowTombstones,
            restored: true,
          };
        }
      }
    }

    if (typeof usageCore.pruneExpiredWindowTombstones === 'function') {
      const prevTombSig = tombstonesSignature(expiredWindowTombstones);
      expiredWindowTombstones = usageCore.pruneExpiredWindowTombstones(
        expiredWindowTombstones,
        nowMs,
        QUOTA_SNAPSHOT_TTL_MS,
      );
      if (prevTombSig && tombstonesSignature(expiredWindowTombstones) !== prevTombSig && !activeQuotaSnapshot) {
        persistQuotaStateForAccount(accountKey, null, nowMs);
      }
    }

    // Apply unified TTL + per-window resetTime expiry to activeQuotaSnapshot (single-window expiry keeps valid window).
    if (activeQuotaSnapshot && typeof usageCore.pruneExpiredQuotaData === 'function') {
      const prunedSnap = usageCore.pruneExpiredQuotaData(
        activeQuotaSnapshot.raw,
        activeQuotaSnapshot.fetchedAt,
        nowMs,
        QUOTA_SNAPSHOT_TTL_MS,
      );
      if (
        prunedSnap.prunedResetWindowTsByPool instanceof Map &&
        prunedSnap.prunedResetWindowTsByPool.size > 0 &&
        typeof usageCore.mergeExpiredWindowTombstones === 'function'
      ) {
        expiredWindowTombstones = usageCore.mergeExpiredWindowTombstones(
          expiredWindowTombstones,
          prunedSnap.prunedResetWindowTsByPool,
          nowMs,
          QUOTA_SNAPSHOT_TTL_MS,
        );
      }
      if (!prunedSnap.usable) {
        activeQuotaSnapshot = null;
        persistQuotaStateForAccount(accountKey, null, nowMs);
      } else if (prunedSnap.prunedWindows > 0) {
        activeQuotaSnapshot = {
          ...activeQuotaSnapshot,
          groups: prunedSnap.groups,
          raw: prunedSnap.raw,
          dualPools: prunedSnap.dualPools,
          activeWindowSig: prunedSnap.activeWindowSig,
          expiredWindowTombstones,
        };
        if (lastIngestedHostSig && lastIngestedHostSig.accountKey === accountKey && lastIngestedHostSig.sessionKey === sessionKey) {
          lastIngestedHostSig = { ...lastIngestedHostSig, activeWindowSig: prunedSnap.activeWindowSig };
        }
        persistQuotaStateForAccount(accountKey, activeQuotaSnapshot, nowMs);
      }
    }

    const hostCache =
      typeof usageCore.extractHostQuotaCache === 'function'
        ? usageCore.extractHostQuotaCache(st, {
            nowMs,
            ttlMs: QUOTA_SNAPSHOT_TTL_MS,
            isEntryExcluded: (key, entry) => isHostQueryQuarantined(key, entry),
            expiredWindowTombstones,
          })
        : { raw: null, sourceRawRef: null, requestId: '', activeWindowSig: '', source: 'none', updatedAt: 0, readFailed: false, cacheKey: '' };

    const rawHostEntry =
      hostCache.source === 'modelQuotaApi' && hostCache.cacheKey
        ? st?.modelQuotaApi?.queries?.[hostCache.cacheKey] || null
        : null;

    // If the host store cleared both userStatus and modelQuotaApi (signed out / store reset), drop in-memory snapshot.
    if (!hasUserStatus && !accountKey && hostCache.source === 'none') {
      activeQuotaSnapshot = null;
      lastIngestedHostSig = null;
      expiredWindowTombstones = new Map();
    }

    const hostIsApi = hostCache.source === 'modelQuotaApi';
    const hostEntryStatus = hostIsApi ? (rawHostEntry?.status || 'fulfilled') : '';
    const hostFulfilled = hostIsApi && hostEntryStatus === 'fulfilled';

    // Persist per-account/session explicit window expiry tombstones so Redux evicting a newer
    // expired query cannot let an older concurrent query resurrect the expired window.
    let tombstonesChanged = false;
    if (
      hostCache.expiredWindowTsByPool instanceof Map &&
      hostCache.expiredWindowTsByPool.size > 0 &&
      typeof usageCore.mergeExpiredWindowTombstones === 'function'
    ) {
      const prevTombSig = tombstonesSignature(expiredWindowTombstones);
      expiredWindowTombstones = usageCore.mergeExpiredWindowTombstones(
        expiredWindowTombstones,
        hostCache.expiredWindowTsByPool,
        nowMs,
        QUOTA_SNAPSHOT_TTL_MS,
      );
      tombstonesChanged = tombstonesSignature(expiredWindowTombstones) !== prevTombSig;
    }

    // Propagate explicit window expirations (including persisted tombstones) into activeQuotaSnapshot
    // per-bucket timestamp without bumping surviving sibling windows' fetchedAt.
    if (
      activeQuotaSnapshot &&
      expiredWindowTombstones.size > 0 &&
      typeof usageCore.pruneWindowsFromQuotaSnapshot === 'function'
    ) {
      const expiredForSnap = new Map();
      for (const g of activeQuotaSnapshot.groups || []) {
        const pk = typeof usageCore.resolveQuotaPoolKey === 'function' ? usageCore.resolveQuotaPoolKey(g) : (g.poolKey || '');
        const winMap = expiredWindowTombstones.get(pk);
        if (!winMap) continue;
        for (const b of g.buckets || []) {
          const w = String(b?.window || '');
          const expTs = winMap.get(w) || 0;
          const bTs = typeof b?.fetchedAt === 'number' && b.fetchedAt > 0 ? b.fetchedAt : activeQuotaSnapshot.fetchedAt;
          if (expTs > 0 && expTs >= bTs) {
            if (!expiredForSnap.has(pk)) expiredForSnap.set(pk, new Set());
            expiredForSnap.get(pk).add(w);
          }
        }
      }
      if (expiredForSnap.size > 0) {
        const res = usageCore.pruneWindowsFromQuotaSnapshot(activeQuotaSnapshot, expiredForSnap);
        if (res.changed) {
          if (!res.usable) {
            activeQuotaSnapshot = null;
            persistQuotaStateForAccount(accountKey, null, nowMs);
          } else {
            activeQuotaSnapshot = { ...res.snapshot, expiredWindowTombstones };
            if (lastIngestedHostSig && lastIngestedHostSig.accountKey === accountKey && lastIngestedHostSig.sessionKey === sessionKey) {
              lastIngestedHostSig = { ...lastIngestedHostSig, activeWindowSig: res.snapshot.activeWindowSig };
            }
            persistQuotaStateForAccount(accountKey, activeQuotaSnapshot, nowMs);
          }
        } else if (tombstonesChanged) {
          activeQuotaSnapshot = { ...activeQuotaSnapshot, expiredWindowTombstones };
          persistQuotaStateForAccount(accountKey, activeQuotaSnapshot, nowMs);
        }
      } else if (tombstonesChanged) {
        activeQuotaSnapshot = { ...activeQuotaSnapshot, expiredWindowTombstones };
        persistQuotaStateForAccount(accountKey, activeQuotaSnapshot, nowMs);
      }
    } else if (!activeQuotaSnapshot && tombstonesChanged && !hostFulfilled) {
      persistQuotaStateForAccount(accountKey, null, nowMs);
    }

    // Redux replaces clientModelConfigs after ordinary turns. Its identity is
    // useful for re-rendering credits/models, not for dating quota windows.
    let chosenRaw = hostCache.raw;
    let chosenSource = hostCache.source;
    let chosenUpdatedAt = hostCache.updatedAt;

    if (hostFulfilled) {
      const snap = activeQuotaSnapshot;
      const isOlderThanSnap = Boolean(snap && hostCache.updatedAt < snap.fetchedAt);
      if (isOlderThanSnap) {
        chosenRaw = snap.raw;
        chosenSource = snap.origin === 'manual' && !snap.restored ? 'manual' : 'snapshot';
        chosenUpdatedAt = snap.fetchedAt;
      } else {
        const alreadyIngestedSame = Boolean(
          snap &&
          lastIngestedHostSig &&
          lastIngestedHostSig.accountKey === accountKey &&
          lastIngestedHostSig.sessionKey === sessionKey &&
          lastIngestedHostSig.cacheKey === hostCache.cacheKey &&
          lastIngestedHostSig.sourceRawRef === hostCache.sourceRawRef &&
          lastIngestedHostSig.updatedAt === hostCache.updatedAt &&
          lastIngestedHostSig.activeWindowSig === hostCache.activeWindowSig
        );
        if (!alreadyIngestedSame) {
          // Passive host reads always carry origin 'native' and merge per-pool/window by timestamp.
          ingestQuotaSnapshot(hostCache, store, userStatusObj, 'native', nowMs);
        }
        chosenRaw = activeQuotaSnapshot ? activeQuotaSnapshot.raw : hostCache.raw;
        chosenSource = 'modelQuotaApi';
        chosenUpdatedAt = activeQuotaSnapshot ? activeQuotaSnapshot.fetchedAt : hostCache.updatedAt;
      }
    } else if (activeQuotaSnapshot) {
      chosenRaw = activeQuotaSnapshot.raw;
      chosenSource = activeQuotaSnapshot.origin === 'manual' && !activeQuotaSnapshot.restored ? 'manual' : 'snapshot';
      chosenUpdatedAt = activeQuotaSnapshot.fetchedAt;
    }

    if (
      !forceRecompute &&
      quotaPassiveSig &&
      quotaPassiveSig.raw === chosenRaw &&
      quotaPassiveSig.source === chosenSource &&
      quotaPassiveSig.updatedAt === chosenUpdatedAt &&
      quotaPassiveSig.accountKey === accountKey &&
      quotaPassiveSig.modelConfigs === modelConfigsRef &&
      quotaPassiveSig.credits === creditsRef &&
      quotaPassiveSig.userTier === userTierRef &&
      quotaPassiveSig.planStatus === planStatusRef &&
      quotaPassiveSig.lang === lang
    ) {
      return { data: cachedQuotaData, changed: false };
    }

    const nextData =
      chosenSource === 'none' && !creditsRef && !userTierRef && !planStatusRef
        ? null
        : usageCore.normalizeQuotaData(chosenRaw, userStatusObj || st, creditsRef, lang);

    const changed =
      quotaCacheSource !== chosenSource ||
      quotaCacheUpdatedAt !== chosenUpdatedAt ||
      Boolean(cachedQuotaData) !== Boolean(nextData) ||
      (cachedQuotaData?.groups?.length || 0) !== (nextData?.groups?.length || 0) ||
      quotaPassiveSig?.raw !== chosenRaw ||
      quotaPassiveSig?.accountKey !== accountKey ||
      quotaPassiveSig?.modelConfigs !== modelConfigsRef ||
      quotaPassiveSig?.credits !== creditsRef ||
      quotaPassiveSig?.userTier !== userTierRef ||
      quotaPassiveSig?.planStatus !== planStatusRef ||
      quotaPassiveSig?.lang !== lang;

    cachedQuotaData = nextData;
    quotaCacheSource = chosenSource;
    quotaCacheUpdatedAt = chosenUpdatedAt;
    quotaPassiveSig = {
      raw: chosenRaw,
      source: chosenSource,
      updatedAt: chosenUpdatedAt,
      accountKey,
      modelConfigs: modelConfigsRef,
      credits: creditsRef,
      userTier: userTierRef,
      planStatus: planStatusRef,
      lang,
    };
    return { data: cachedQuotaData, changed };
  }

  // A nested subagent composer can live inside the primary card. Descendant
  // queries alone would click its indicator or fill its editor by mistake.
  function ownedComposerChild(card, selector) {
    const first = card?.querySelector?.(selector);
    if (!first || !card.matches?.('.surface-composer-card')) return first || null;
    const box = card.closest('[data-testid="agent-input-box"]');
    const belongs = el => el.closest('.surface-composer-card') === card && el.closest('[data-testid="agent-input-box"]') === box;
    return belongs(first) ? first : Array.from(card.querySelectorAll(selector)).find(belongs) || null;
  }

  function nativeRingTrigger(indicator) {
    return indicator.matches?.('button, [role="button"]') ? indicator :
      indicator.querySelector('button, [role="button"]') || indicator;
  }

  function nativeTriggerExpanded(trigger, ring = trigger) {
    for (const el of trigger === ring ? [trigger] : [trigger, ring]) {
      const expanded = el.getAttribute('aria-expanded');
      if (expanded === 'true' || expanded === 'false') return expanded === 'true';
      const state = el.getAttribute('data-state');
      if (state === 'open' || state === 'closed') return state === 'open';
      if (el.popoverTargetElement) return el.popoverTargetElement.matches(':popover-open');
    }
    return null;
  }

  function nativePanelOpen(trigger, ring) {
    const expanded = nativeTriggerExpanded(trigger, ring);
    if (expanded !== null) return expanded;
    const id = trigger.getAttribute('aria-controls') || ring.getAttribute('aria-controls');
    if (id && !/\s/.test(id)) {
      const panel = document.getElementById(id);
      return Boolean(panel && !panel.hidden && !panel.closest('[hidden], [aria-hidden="true"], [data-state="closed"]') &&
        (!panel.checkVisibility || panel.checkVisibility({ visibilityProperty: true })));
    }
    return null; // Unknown host markup: never guess which direction a click would toggle.
  }

  function cancelNativeQuotaRefresh() {
    cancelNativeQuotaRequest?.();
    runtime.clearQuietNativePanel?.();
  }

  // Only this explicit gesture opens the host panel. RTK owns both the request
  // and its cache; Studio observes a new fulfillment without dispatching an RPC.
  async function refreshQuotaManually(card, data, cascadeId) {
    syncPassiveQuotaCache();
    if (quotaFetchPromise) return quotaFetchPromise;
    const result = status => ({ status, ok: status === 'refreshed', data: cachedQuotaData, ...getQuotaManualCooldown() });
    const startedAt = Date.now();
    if (getQuotaManualCooldown(startedAt).inCooldown) return result('cooldown');

    const indicator = ownedComposerChild(card, '[data-testid="context-usage-indicator"]');
    if (!indicator) return result(!cascadeId || !(data?.turns > 0) ? 'after-turn' : 'enable-indicator');
    const trigger = nativeRingTrigger(indicator);
    const wasOpen = nativePanelOpen(trigger, indicator);
    if (wasOpen) return result('panel-open');
    if (wasOpen === null || typeof trigger.click !== 'function' || trigger.disabled ||
        trigger.getAttribute('aria-disabled') === 'true') return result('unavailable');

    const store = ensureHooks(true)?.store || findHostReduxStore();
    if (typeof store?.subscribe !== 'function' || typeof store.getState !== 'function') return result('unavailable');
    let before;
    let startState;
    try {
      startState = store.getState();
      before = startState?.modelQuotaApi?.queries;
    } catch { return result('unavailable'); }

    const startUserStatus =
      typeof usageCore.unwrapUserStatus === 'function'
        ? usageCore.unwrapUserStatus(startState)
        : startState?.userStatus?.userStatus || startState?.userStatus || null;
    const startAccountKey =
      typeof usageCore.resolveQuotaAccountKey === 'function'
        ? usageCore.resolveQuotaAccountKey(startUserStatus)
        : '';
    const startAccountEpoch = quotaAccountEpoch;
    const startAnonSig = startAccountKey ? '' : resolveAnonSessionSig(startUserStatus);
    const startHasUserStatus = hasAnyUserStatusData(startUserStatus, startAccountKey, startAnonSig);
    const hasAccountChanged = (state) => {
      if (quotaAccountEpoch !== startAccountEpoch) return true;
      const us =
        typeof usageCore.unwrapUserStatus === 'function'
          ? usageCore.unwrapUserStatus(state)
          : state?.userStatus?.userStatus || state?.userStatus || null;
      const curAcct =
        typeof usageCore.resolveQuotaAccountKey === 'function'
          ? usageCore.resolveQuotaAccountKey(us)
          : '';
      if (curAcct !== startAccountKey) return true;
      if (!curAcct) {
        const curAnonSig = resolveAnonSessionSig(us);
        const curHasUs = hasAnyUserStatusData(us, curAcct, curAnonSig);
        if (curAnonSig !== startAnonSig || curHasUs !== startHasUserStatus) return true;
      }
      return false;
    };

    let resolve;
    const promise = new Promise(r => { resolve = r; });
    quotaFetchPromise = promise;
    let unsubscribe, deadline, closeTimer, endQuiet;
    let ownsPanel = false, done = false;
    const release = (closing = false) => {
      ownsPanel = false;
      endQuiet?.(closing);
      endQuiet = null;
    };
    // Yield before the host handles a real pointer or keyboard activation. Never
    // intercept the event or close a panel that the person has taken over.
    const onTakeover = ev => {
      if (!ev.isTrusted || (ev.type === 'keydown' && !['Enter', ' ', 'Escape'].includes(ev.key))) return;
      release();
      runtime.clearQuietNativePanel?.(); // may still be masking a native exit animation
      runtime.scheduleSync?.();
    };
    const gestureEvents = ['pointerdown', 'click', 'keydown'];
    const closeOwned = () => {
      if (!ownsPanel) return;
      // The host can replace a composer or reuse its DOM for a different chat.
      // Never toggle a detached/reassigned control or reopen a closed panel.
      try {
        if (trigger.isConnected && (!card.contains || card.contains(trigger)) &&
            (!runtime.isCardStillInCascade || !cascadeId || runtime.isCardStillInCascade(card, cascadeId)) &&
            nativePanelOpen(trigger, indicator) === true) {
          release(true); // before the host dispatch, including synchronous commit
          trigger.click();
          runtime.syncQuietPanels?.();
        }
      } finally { if (ownsPanel) release(); }
    };
    const finish = status => {
      if (done) return;
      done = true;
      unsubscribe?.();
      clearTimeout(deadline);
      clearTimeout(closeTimer);
      for (const name of gestureEvents) trigger.removeEventListener(name, onTakeover, true);
      try { closeOwned(); } catch {}
      cancelNativeQuotaRequest = null;
      quotaFetchPromise = null;
      resolve(result(status));
    };
    const check = () => {
      if (done || runtime.destroyed) return;
      try {
        const nowMs = Date.now();
        const state = store.getState();
        if (hasAccountChanged(state)) {
          // Account or session changed while refresh was in flight: quarantine result & abort!
          quarantineHostQueriesFromState(state, nowMs);
          finish('aborted');
          return;
        }
        recordObservedPendingQueries(state);
        const hit = usageCore.extractHostQuotaCache(state, {
          nowMs,
          ttlMs: QUOTA_SNAPSHOT_TTL_MS,
          isEntryExcluded: (key, entry) => isHostQueryQuarantined(key, entry),
          expiredWindowTombstones,
        });
        if (hit.source !== 'modelQuotaApi' || hit.updatedAt < startedAt) return;
        const entry = state.modelQuotaApi.queries[hit.cacheKey];
        if (isHostQueryQuarantined(hit.cacheKey, entry)) return;
        const old = before?.[hit.cacheKey];
        if (entry.status !== 'fulfilled' || (old && !(hit.updatedAt > (old.fulfilledTimeStamp || 0)) &&
            !(hit.updatedAt === old.fulfilledTimeStamp && entry.requestId && entry.requestId !== old.requestId))) return;
        ingestQuotaSnapshot(hit, store, usageCore.unwrapUserStatus(state), 'manual', nowMs);
        syncPassiveQuotaCache(true);
        // React may still be committing the very click that published the cache.
        Promise.resolve().then(() => finish('refreshed'));
      } catch { finish('unavailable'); }
    };
    cancelNativeQuotaRequest = () => finish('aborted');
    try {
      unsubscribe = store.subscribe(check);
      for (const name of gestureEvents) trigger.addEventListener(name, onTakeover, true);
      deadline = setTimeout(() => finish('unavailable'), 4000);
      // Give the mounted panel a chance to start its effect, but don't leave it
      // over the Studio inspector for the duration of the network request.
      closeTimer = setTimeout(() => { try { closeOwned(); } catch {} }, 48);
      ownsPanel = true;
      endQuiet = runtime.beginQuietNativePanel?.(indicator, onTakeover);
      lastManualQuotaRefreshAt = startedAt;
      trigger.click();
      runtime.syncQuietPanels?.();
      check();
    } catch { finish('unavailable'); }
    return promise;
  }

  function getActiveQuotaForInfo(data, card) {
    if (typeof usageCore.getActiveQuotaInfo !== 'function') return null;
    syncPassiveQuotaCache();
    const modelLabel = getCurrentModelLabel(card) || data?.lastModel || '';
    return usageCore.getActiveQuotaInfo(cachedQuotaData, modelLabel);
  }

  function resolveEffectiveRingMode(mode) {
    if (mode === 'off' || mode === 'context' || mode === 'context-used' || mode === 'quota-used' || mode === 'quota') {
      return mode;
    }
    return 'quota';
  }

  function isQuotaRingMode(mode) {
    const eff = resolveEffectiveRingMode(mode);
    return eff === 'quota' || eff === 'quota-used';
  }

  function fmtBucketResetCompact(bucket) {
    return usageCore.fmtCompactResetTime(bucket?.resetSeconds);
  }

  function getRingTelemetryForCard(card, data) {
    const draftEst = getDraftInfo(card);
    const activeQuota = getActiveQuotaForInfo(data, card);
    const knownMax = getKnownMaxContextForCard(card, data);
    const effectiveInfo =
      data && (data.hasActiveLimits || !knownMax)
        ? data
        : { ...(data || {}), maxContextTokens: knownMax || Number(data?.maxContextTokens || 256000) };
    if (typeof usageCore.computeRingTelemetry === 'function') {
      const ring = usageCore.computeRingTelemetry({
        activeInfo: effectiveInfo,
        quotaInfo: activeQuota,
        draftTokens: draftEst.tokens,
        ringMode: resolveEffectiveRingMode(runtime.cfg.ringMode),
        quotaCycleMode: runtime.cfg.inlineStats !== false ? (runtime.cfg.quotaCycleMode || 'auto') : 'auto',
        knownLimits: knownMax > 0 ? { maxContextTokens: knownMax } : null,
      });
      // Normalized quota data is cached; countdown text must follow the current time.
      for (const bucket of [ring.dualQuota?.inner, ring.dualQuota?.outer]) {
        if (!bucket) continue;
        bucket.resetIn = fmtBucketReset(bucket);
        bucket.resetCompact = fmtBucketResetCompact(bucket);
      }
      return { ring, draftEst, activeQuota };
    }
    const maxTokens = Number(effectiveInfo?.maxContextTokens || 256000);
    const usedTokens = Number(data?.contextUsed || 0) + draftEst.tokens;
    const remainingTokens = Math.max(0, maxTokens - usedTokens);
    const remainingPct = maxTokens > 0 ? Math.max(0, Math.min(100, (remainingTokens / maxTokens) * 100)) : 100;
    const usedPct = maxTokens > 0 ? Math.max(0, Math.min(100, (usedTokens / maxTokens) * 100)) : 0;
    const effMode = resolveEffectiveRingMode(runtime.cfg.ringMode);
    const wantUsed = effMode === 'context-used' || effMode === 'quota-used';
    const pct = wantUsed ? usedPct : remainingPct;
    const pctRound = Math.round(pct);
    const level = remainingPct <= 10 ? 'danger' : remainingPct <= 30 ? 'warn' : 'ok';
    const color = level === 'danger' ? '#dc3c3d' : level === 'warn' ? '#fbb315' : '#257de0';
    return {
      ring: {
        mode: 'context',
        display: wantUsed ? 'used' : 'remaining',
        pct,
        remainingPct,
        usedPct,
        pctRound,
        level,
        color,
        usedTokens,
        remainingTokens,
        maxTokens,
        draftTokens: draftEst.tokens,
        contextUsedPct: usedPct,
        contextRemainingPct: remainingPct,
        quotaRemainingPct: null,
        quotaUsedPct: null,
      },
      draftEst,
      activeQuota,
    };
  }

  const lexCompactUnsubs = new Set();

  function cleanCompactCmd(s) {
    return String(s || '')
      .replace(/[\u200B\uFEFF\s]+/g, '')
      .replace(/^\/+/, '')
      .toLowerCase();
  }

  function isIconLigatureNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return true;
    if (typeof node.hasAttribute === 'function') {
      if (node.hasAttribute('data-symbol-name')) return true;
      if (node.getAttribute('aria-hidden') === 'true') return true;
    }
    if (node.classList && typeof node.classList.contains === 'function') {
      if (
        node.classList.contains('google-symbols') ||
        node.classList.contains('material-symbols-outlined') ||
        node.classList.contains('material-icons')
      ) {
        return true;
      }
    }
    return false;
  }

  const BLOCK_TAGS = new Set([
    'P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  ]);

  function isNodeWithin(parent, child) {
    if (!parent || !child) return false;
    if (parent === child) return true;
    if (typeof parent.contains === 'function') {
      try { return Boolean(parent.contains(child)); } catch {}
    }
    let cur = child;
    while (cur) {
      if (cur === parent) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function getNonIconTextExcluding(root, excludedSet) {
    if (!root || (excludedSet && excludedSet.has(root))) return '';
    if (root.nodeType === 3) return String(root.nodeValue || '');
    if (isIconLigatureNode(root)) return '';
    if (root.nodeType === 1 && String(root.tagName || '').toUpperCase() === 'BR') return '\n';
    const kids = root.childNodes || root.children || [];
    if (!kids || kids.length === 0) {
      return String(root.textContent || '');
    }
    let out = '';
    let prevWasBlock = false;
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      if (excludedSet && excludedSet.has(child)) continue;
      const part = getNonIconTextExcluding(child, excludedSet);
      if (!part) continue;
      const isBlock = child?.nodeType === 1 && BLOCK_TAGS.has(String(child.tagName || '').toUpperCase());
      if (out && (isBlock || prevWasBlock) && !/\s$/.test(out) && !/^\s/.test(part)) {
        out += '\n';
      }
      out += part;
      prevWasBlock = isBlock;
    }
    return out;
  }

  function getNonIconText(root) {
    return getNonIconTextExcluding(root, null);
  }

  function hasNonWhitespaceTextBeforeNode(root, targetNode) {
    if (!root || !targetNode) return false;
    let found = false;
    let sawText = false;
    const walk = (node) => {
      if (!node || found || sawText) return;
      if (node === targetNode) {
        found = true;
        return;
      }
      if (node.nodeType === 3) {
        if (normalizeComposerWhitespace(node.nodeValue) !== '') sawText = true;
        return;
      }
      if (isIconLigatureNode(node)) return;
      const kids = node.childNodes || node.children || [];
      if (!kids || kids.length === 0) {
        if (
          String(node.tagName || '').toUpperCase() !== 'BR' &&
          normalizeComposerWhitespace(node.textContent) !== ''
        ) {
          sawText = true;
        }
        return;
      }
      for (let i = 0; i < kids.length; i++) {
        walk(kids[i]);
        if (found || sawText) return;
      }
    };
    walk(root);
    return found ? sawText : true;
  }

  function collectTopLevelDecorators(ed) {
    if (!ed || typeof ed.querySelectorAll !== 'function') return [];
    const raw = Array.from(ed.querySelectorAll('[data-lexical-decorator="true"], [data-chip]') || []);
    if (raw.length > 0) {
      return raw.filter((el) => !raw.some((other) => other !== el && isNodeWithin(other, el)));
    }
    const bdis = Array.from(ed.querySelectorAll('bdi') || []).filter((b) => {
      const cmd = cleanCompactCmd(getNonIconText(b));
      return cmd === 'compact' || cmd === 'btw';
    });
    return bdis;
  }

  function parseSlashMentionPayload(node) {
    const rawData = node?.data && typeof node.data.data === 'string' ? node.data.data : '';
    const mentionText = cleanCompactCmd(node?.data?.mentionText || '');
    if (!rawData) return { isSlash: false, cmd: '', rawData: '' };
    try {
      const parsed = JSON.parse(rawData);
      if (parsed && typeof parsed === 'object') {
        if (parsed.slashCommand && typeof parsed.slashCommand === 'object') {
          const name = cleanCompactCmd(
            parsed.slashCommand.info?.name || parsed.slashCommand.name || mentionText || ''
          );
          return { isSlash: true, cmd: name || 'slash', rawData };
        }
        if (parsed.recipe && typeof parsed.recipe === 'object') {
          const name = cleanCompactCmd(
            parsed.recipe.recipeId || parsed.recipe.name || parsed.recipe.title || mentionText || ''
          );
          if (name) return { isSlash: true, cmd: name, rawData };
        }
        return { isSlash: false, cmd: '', rawData };
      }
    } catch {}
    if (/"(uri|fileUri|filePath|relativePath)"/i.test(rawData)) {
      return { isSlash: false, cmd: '', rawData };
    }
    if (/slashCommand/i.test(rawData) || /"recipe"\s*:\s*\{/i.test(rawData)) {
      const cmd = /\bcompact\b/i.test(rawData) ? 'compact' : /\bbtw\b/i.test(rawData) ? 'btw' : (mentionText || 'slash');
      return { isSlash: true, cmd, rawData };
    }
    return { isSlash: false, cmd: '', rawData };
  }

  function isSlashMentionNode(node, cmdName) {
    if (!node || typeof node !== 'object') return false;
    if (node.type !== 'beautifulMention' && node.type !== 'contextScopeItemMention') return false;
    const target = String(cmdName || '').toLowerCase();
    if (!target) return false;
    if (node.type === 'beautifulMention' && node.trigger && node.trigger !== '/') return false;
    const val = cleanCompactCmd(node.value);
    if (val && val !== 'contextscopeitemmention' && val === target) {
      return true;
    }
    const parsed = parseSlashMentionPayload(node);
    return parsed.isSlash && parsed.cmd === target;
  }

  function isCompactMentionNode(node) {
    return isSlashMentionNode(node, 'compact');
  }

  function isAnySlashCommandMentionNode(node) {
    if (!node || typeof node !== 'object') return false;
    if (node.type !== 'beautifulMention' && node.type !== 'contextScopeItemMention') return false;
    if (node.type === 'beautifulMention' && node.trigger && node.trigger !== '/') return false;
    if (node.trigger === '/') return true;
    const val = cleanCompactCmd(node.value);
    if (val === 'compact' || val === 'btw') return true;
    return parseSlashMentionPayload(node).isSlash;
  }

  function extractSlashCommandNameFromNode(node) {
    if (!isAnySlashCommandMentionNode(node)) return '';
    const val = cleanCompactCmd(node.value);
    if (val && val !== 'contextscopeitemmention') return val;
    const parsed = parseSlashMentionPayload(node);
    if (parsed.cmd) return parsed.cmd;
    const mentionText = cleanCompactCmd(node?.data?.mentionText || '');
    return mentionText || 'slash';
  }

  function normalizeComposerWhitespace(str) {
    return String(str || '').replace(/[\u200B\uFEFF\u00A0]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const recentFilledCompactByEditor = new WeakMap();

  function resolveEditorConvoId(ed) {
    if (!ed) return '';
    try {
      return resolveElementConversationId(ed) || '';
    } catch {
      return '';
    }
  }

  function rememberFilledCompactPlan(ed, text, { hasCompactChip = true, convoId = '' } = {}) {
    if (!ed || typeof ed !== 'object') return;
    const norm = normalizeComposerWhitespace(text);
    if (!norm) {
      recentFilledCompactByEditor.delete(ed);
      return;
    }
    recentFilledCompactByEditor.set(ed, {
      convoId: convoId || resolveEditorConvoId(ed),
      text: norm,
      hasCompactChip: Boolean(hasCompactChip),
    });
  }

  function getRecentFilledCompactForEditor(ed) {
    if (!ed || typeof ed !== 'object') return null;
    const rec = recentFilledCompactByEditor.get(ed);
    if (!rec) return null;
    const curConvoId = resolveEditorConvoId(ed);
    if (rec.convoId && curConvoId && !sameCascadeId(rec.convoId, curConvoId)) {
      recentFilledCompactByEditor.delete(ed);
      return null;
    }
    if ((rec.convoId && !curConvoId) || (!rec.convoId && curConvoId)) {
      recentFilledCompactByEditor.delete(ed);
      return null;
    }
    return rec;
  }

  function isEditorRecentCompactPlan(ed, normText, { hasCompactChip = true } = {}) {
    if (!normText) return false;
    const rec = getRecentFilledCompactForEditor(ed);
    if (!rec) return false;
    return rec.hasCompactChip === Boolean(hasCompactChip) && rec.text === normText;
  }

  function getKnownAiCompactDirectiveTexts() {
    const out = new Set();
    const add = (val) => {
      const norm = normalizeComposerWhitespace(val);
      if (norm) out.add(norm);
    };
    const curUi = uiText(getLang());
    for (const ui of [curUi, uiText('en')]) {
      if (!ui) continue;
      add(ui.compactPresetAi || 'Do not call any tools or edit files. Based on this conversation, tailor a /compact directive for me: first summarize in 2–3 brief lines what to drop and what active context to keep, then output the final compaction prompt verbatim inside a fenced code block tagged `compact-prompt` (omit any leading `/compact` prefix, keep it around 120–240 words, and end with: "After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.").');
    }
    return out;
  }

  function getKnownCompactPresetTexts() {
    const out = new Set();
    const add = (val) => {
      const norm = normalizeComposerWhitespace(val);
      if (norm) out.add(norm);
    };
    const curUi = uiText(getLang());
    add(resolveCompactPresetText(curUi));
    add(runtime.cfg?.compactCustomText);
    for (const ui of [curUi, uiText('en')]) {
      if (!ui) continue;
      add(ui.compactPresetClean || 'Drop verbose tool I/O, full logs, finished-task trial-and-error and process chatter, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key visual/content points into text first). Keep core business/architecture context, finalized decisions, user preferences, rejected options with reasons, key constraints, open questions, and TODOs. After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.');
      add(ui.compactPresetDev || 'Drop verbose tool I/O, raw file dumps, full diffs/logs, finished trial-and-error, and processed screenshot/video details (conclusions only; for active tasks, extract visual defects/locations first). Preserve core architecture, key paths and symbol/API contracts, branch/worktree, uncommitted changes, verification status, error root causes, ruled-out hypotheses (do not re-test), pitfalls/redlines, active details, and open TODOs. After compaction, briefly confirm state and wait; do not auto-start or treat re-attached screenshots/attachments as new requests.');
      add(ui.compactPresetContinue || 'Drop verbose tool I/O/logs, finished-task trial-and-error, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key points first). Preserve core architecture, hard constraints, user preferences/rejected options, the interrupted task checkpoint (completed/in-progress status, key paths, uncommitted changes, open errors, exact next action), and remaining TODOs. After compaction, resume immediately from the checkpoint without recapping (ignore re-attached processed screenshots/attachments; pause only for blockers needing user approval).');
      add(ui.compactPresetHandoff || 'Drop closed-task troubleshooting, resolved errors, past trial-and-error, tool outputs, drafts, and processed image/video details (condense completed work into 1–3 archive lines). Keep only the latest repo/runtime baseline (branch, commit, active state), long-term architecture, user preferences/redlines, and unstarted TODOs. After compaction, briefly confirm the clean baseline and wait for the next task; do not auto-start, revisit closed items, or treat re-attached prior screenshots/attachments as new requests.');
      add(ui.compactPresetAi || 'Do not call any tools or edit files. Based on this conversation, tailor a /compact directive for me: first summarize in 2–3 brief lines what to drop and what active context to keep, then output the final compaction prompt verbatim inside a fenced code block tagged `compact-prompt` (omit any leading `/compact` prefix, keep it around 120–240 words, and end with: "After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.").');
    }
    return out;
  }

  function inspectComposerDocument(ed) {
    if (!ed) {
      return {
        hasLexical: false,
        isComposing: false,
        isEmpty: false,
        slashCmd: '',
        slashCount: 0,
        slashAtStart: false,
        hasExtraNodes: true,
        bodyText: '',
        fullText: '',
        domFullText: '',
        domBodyText: '',
        domDecoratorCount: 0,
        domSlashCmd: '',
        domSlashAtStart: false,
      };
    }
    const lex = ed.__lexicalEditor;
    const isComposing = Boolean(
      ed._agCsComposing ||
      (lex && typeof lex.isComposing === 'function' && lex.isComposing())
    );
    const domFullText = normalizeComposerWhitespace(getNonIconText(ed));
    const domDecorators = collectTopLevelDecorators(ed);
    const domDecoratorCount = domDecorators.length;
    const domSlashCmd = domDecoratorCount === 1 ? cleanCompactCmd(getNonIconText(domDecorators[0])) : '';
    const domSlashAtStart = domDecoratorCount === 1 ? !hasNonWhitespaceTextBeforeNode(ed, domDecorators[0]) : false;
    const domBodyText =
      domDecoratorCount === 1
        ? normalizeComposerWhitespace(getNonIconTextExcluding(ed, new Set([domDecorators[0]])))
        : domFullText;

    if (isComposing) {
      return {
        hasLexical: Boolean(lex),
        isComposing: true,
        isEmpty: false,
        slashCmd: '',
        slashCount: 0,
        slashAtStart: false,
        hasExtraNodes: false,
        bodyText: '',
        fullText: domFullText,
        domFullText,
        domBodyText,
        domDecoratorCount,
        domSlashCmd,
        domSlashAtStart,
      };
    }

    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        if (root && Array.isArray(root.children)) {
          let slashCount = 0;
          let slashCmd = '';
          let slashAtStart = false;
          let hasExtraNodes = false;
          let sawNonWsBeforeSlash = false;
          const paragraphTexts = [];

          for (const para of root.children) {
            if (!para || typeof para !== 'object') {
              hasExtraNodes = true;
              continue;
            }
            if (para.type && para.type !== 'paragraph') {
              hasExtraNodes = true;
              continue;
            }
            const kids = Array.isArray(para.children) ? para.children : [];
            const parts = [];
            for (const node of kids) {
              if (!node || typeof node !== 'object') {
                hasExtraNodes = true;
                continue;
              }
              if (isAnySlashCommandMentionNode(node)) {
                slashCount += 1;
                if (slashCount === 1) {
                  slashCmd = extractSlashCommandNameFromNode(node);
                  slashAtStart = !sawNonWsBeforeSlash;
                }
                continue;
              }
              if (node.type === 'text') {
                const t = String(node.text || '');
                if (slashCount === 0 && normalizeComposerWhitespace(t) !== '') {
                  sawNonWsBeforeSlash = true;
                }
                parts.push(t);
                continue;
              }
              if (node.type === 'linebreak') {
                parts.push('\n');
                continue;
              }
              if (node.type === 'tab') {
                parts.push(' ');
                continue;
              }
              hasExtraNodes = true;
            }
            const pNorm = normalizeComposerWhitespace(parts.join(''));
            if (pNorm) paragraphTexts.push(pNorm);
          }

          const bodyText = normalizeComposerWhitespace(paragraphTexts.join(' '));
          if (domDecoratorCount > Math.max(1, slashCount)) {
            hasExtraNodes = true;
          } else if (slashCount === 1 && domDecoratorCount === 1 && domSlashCmd && slashCmd && domSlashCmd !== slashCmd) {
            hasExtraNodes = true;
          }

          if (!hasExtraNodes && slashCount === 0 && bodyText === '') {
            if (domFullText !== '' || domDecoratorCount > 0) {
              return {
                hasLexical: true,
                isComposing: false,
                isEmpty: false,
                slashCmd: '',
                slashCount: 0,
                slashAtStart: false,
                hasExtraNodes: domDecoratorCount > 0,
                bodyText: domFullText,
                fullText: domFullText,
                domFullText,
                domBodyText,
                domDecoratorCount,
                domSlashCmd,
                domSlashAtStart,
              };
            }
            return {
              hasLexical: true,
              isComposing: false,
              isEmpty: true,
              slashCmd: '',
              slashCount: 0,
              slashAtStart: false,
              hasExtraNodes: false,
              bodyText: '',
              fullText: '',
              domFullText,
              domBodyText: '',
              domDecoratorCount,
              domSlashCmd,
              domSlashAtStart,
            };
          }

          return {
            hasLexical: true,
            isComposing: false,
            isEmpty: false,
            slashCmd,
            slashCount,
            slashAtStart,
            hasExtraNodes,
            bodyText,
            fullText: slashCount === 1 && slashCmd ? normalizeComposerWhitespace(`/${slashCmd} ${bodyText}`) : bodyText,
            domFullText,
            domBodyText,
            domDecoratorCount,
            domSlashCmd,
            domSlashAtStart,
          };
        }
      } catch {}
    }

    if (domDecoratorCount === 0 && domFullText === '') {
      return {
        hasLexical: false,
        isComposing: false,
        isEmpty: true,
        slashCmd: '',
        slashCount: 0,
        slashAtStart: false,
        hasExtraNodes: false,
        bodyText: '',
        fullText: '',
        domFullText: '',
        domBodyText: '',
        domDecoratorCount: 0,
        domSlashCmd: '',
        domSlashAtStart: false,
      };
    }

    const domHasSingleSlash = domDecoratorCount === 1 && (domSlashCmd === 'compact' || domSlashCmd === 'btw');
    return {
      hasLexical: false,
      isComposing: false,
      isEmpty: false,
      slashCmd: domHasSingleSlash ? domSlashCmd : '',
      slashCount: domHasSingleSlash ? 1 : 0,
      slashAtStart: domHasSingleSlash ? domSlashAtStart : false,
      hasExtraNodes: domDecoratorCount > 1 || (domDecoratorCount === 1 && !domHasSingleSlash),
      bodyText: domHasSingleSlash ? domBodyText : domFullText,
      fullText: domFullText,
      domFullText,
      domBodyText,
      domDecoratorCount,
      domSlashCmd,
      domSlashAtStart,
    };
  }

  function hasComposerExternalAttachments(submitBox, ed) {
    if (!submitBox || typeof submitBox.querySelectorAll !== 'function') return false;
    try {
      const candidates = submitBox.querySelectorAll(
        '[data-testid="attachment-chip"], [data-testid="image-attachment"], [data-testid="file-attachment"], [data-testid="context-chip"], [data-attachment-id], [data-chip]'
      );
      for (const el of candidates) {
        if (!el || !el.isConnected) continue;
        if (ed && isNodeWithin(ed, el)) continue;
        if (typeof runtime.isOwnPluginNode === 'function' && runtime.isOwnPluginNode(el)) continue;
        return true;
      }
    } catch {}
    return false;
  }

  function verifyCompactReadyForSubmit(ed, submitBox, expectedBodyNorm) {
    const doc = inspectComposerDocument(ed);
    if (doc.isComposing || doc.hasExtraNodes || hasComposerExternalAttachments(submitBox, ed)) {
      return { status: 'draft_changed', doc };
    }
    if (doc.slashCount > 1) {
      return { status: 'draft_changed', doc };
    }
    if (doc.slashCount === 1) {
      if (doc.slashCmd !== 'compact' || !doc.slashAtStart) {
        return { status: 'draft_changed', doc };
      }
      if (doc.hasLexical && doc.domFullText !== '') {
        if (doc.domDecoratorCount > 1) {
          return { status: 'draft_changed', doc };
        }
        if (doc.domDecoratorCount === 1) {
          if (!doc.domSlashAtStart || (doc.domSlashCmd && doc.domSlashCmd !== 'compact')) {
            return { status: 'draft_changed', doc };
          }
          if (doc.domBodyText !== expectedBodyNorm) {
            if (doc.domBodyText === '' && expectedBodyNorm !== '') {
              return { status: 'pending', doc };
            }
            return { status: 'draft_changed', doc };
          }
        } else {
          if (cleanCompactCmd(doc.domFullText) === 'compact') {
            return { status: 'pending', doc };
          }
          return { status: 'draft_changed', doc };
        }
      }
      if (doc.bodyText === expectedBodyNorm) {
        return { status: 'ready', doc };
      }
      if (doc.bodyText === '' && expectedBodyNorm !== '') {
        return { status: 'pending', doc };
      }
      return { status: 'draft_changed', doc };
    }
    if (!doc.isEmpty && cleanCompactCmd(doc.bodyText || doc.fullText) === 'compact') {
      return { status: 'pending', doc };
    }
    return { status: 'draft_changed', doc };
  }

  function classifyComposerSlashState(ed) {
    const doc = inspectComposerDocument(ed);
    if (doc.isComposing) {
      return { state: 'draft', cmd: '', hasLexical: doc.hasLexical };
    }
    if (doc.isEmpty) {
      if (ed && typeof ed === 'object') recentFilledCompactByEditor.delete(ed);
      return { state: 'empty', cmd: '', hasLexical: doc.hasLexical };
    }
    if (!doc.hasExtraNodes && doc.slashCount === 1 && doc.slashAtStart) {
      if (doc.bodyText === '') {
        return { state: 'standalone_slash', cmd: doc.slashCmd, hasPreset: false, hasLexical: doc.hasLexical };
      }
      if (
        doc.slashCmd === 'compact' &&
        (getKnownCompactPresetTexts().has(doc.bodyText) ||
          isEditorRecentCompactPlan(ed, doc.bodyText, { hasCompactChip: true }))
      ) {
        return { state: 'standalone_slash', cmd: 'compact', hasPreset: true, hasLexical: doc.hasLexical };
      }
    }
    return { state: 'draft', cmd: '', hasLexical: doc.hasLexical };
  }

  function findLexicalCommandByName(lex, name) {
    if (!lex || !lex._commands || typeof lex._commands.keys !== 'function') return null;
    for (const key of lex._commands.keys()) {
      if (key && (key.type === name || key.name === name)) return key;
    }
    return null;
  }

  function clearComposerAndInsertSlashCommand(ed, cmdText) {
    if (!ed) return false;
    const targetCmd = cleanCompactCmd(cmdText);
    const hasExistingContent = () => {
      const txt = getNonIconText(ed).replace(/[\u200B\uFEFF\u00A0]/g, ' ').trim();
      const hasDec = Boolean(ed.querySelector?.('[data-lexical-decorator], [data-chip]'));
      return txt.length > 0 || hasDec;
    };

    ed.focus();

    if (hasExistingContent()) {
      const lex = ed.__lexicalEditor;
      if (!lex) return false;
      try {
        const clearSticky = findLexicalCommandByName(lex, 'CLEAR_DISMISSED_STICKY_MENTION_COMMAND');
        if (clearSticky && typeof lex.dispatchCommand === 'function') {
          lex.dispatchCommand(clearSticky, undefined);
        }
      } catch {}
      let clearedViaLexical = false;
      if (typeof lex.update === 'function') {
        try {
          lex.update(
            () => {
              const root =
                lex._pendingEditorState?._nodeMap?.get?.('root') ||
                lex._editorState?._nodeMap?.get?.('root');
              if (root && typeof root.clear === 'function') {
                root.clear();
                if (typeof root.select === 'function') root.select();
                clearedViaLexical = true;
              }
            },
            { discrete: true }
          );
        } catch {}
      }
      if (hasExistingContent() && typeof lex.dispatchCommand === 'function') {
        try {
          const selAll = findLexicalCommandByName(lex, 'SELECT_ALL_COMMAND');
          const remTxt = findLexicalCommandByName(lex, 'REMOVE_TEXT_COMMAND');
          const delChar = findLexicalCommandByName(lex, 'DELETE_CHARACTER_COMMAND');
          if (selAll) lex.dispatchCommand(selAll, null);
          if (remTxt) {
            lex.dispatchCommand(remTxt, null);
            clearedViaLexical = true;
          } else if (delChar) {
            lex.dispatchCommand(delChar, true);
            clearedViaLexical = true;
          }
        } catch {}
      }
      if (!clearedViaLexical || hasExistingContent()) {
        return false;
      }
      ed.focus();
    }

    let inserted = false;
    const hasExecCommand = typeof document.execCommand === 'function';
    if (hasExecCommand) {
      try {
        document.execCommand('selectAll', false, null);
        inserted = Boolean(document.execCommand('insertText', false, cmdText));
      } catch {}
      return inserted;
    } else {
      let beforeInputCancelled = false;
      if (typeof InputEvent === 'function' && typeof ed.dispatchEvent === 'function') {
        try {
          const evRes = ed.dispatchEvent(
            new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: cmdText, inputType: 'insertText' })
          );
          if (evRes === false) beforeInputCancelled = true;
        } catch {}
      }
      if (beforeInputCancelled) return false;
      if (cleanCompactCmd(getNonIconText(ed)) !== targetCmd) {
        if (ed.__lexicalEditor) return false;
        ed.textContent = cmdText;
        if (typeof InputEvent === 'function') {
          try {
            ed.dispatchEvent(new InputEvent('input', { bubbles: true, data: cmdText, inputType: 'insertText' }));
          } catch {}
        }
      }
    }
    return cleanCompactCmd(getNonIconText(ed)) === targetCmd || Boolean(findStandaloneSlashChip(ed, targetCmd));
  }

  function findStandaloneSlashChip(ed, cmdName) {
    if (!ed || ed._agCsComposing) return null;
    const target = String(cmdName || '').toLowerCase();
    if (!target) return null;

    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        const paras = Array.isArray(root?.children) ? root.children : [];
        const nonEmpty = paras.filter((p) => Array.isArray(p?.children) && p.children.length > 0);
        if (nonEmpty.length !== 1) return null;
        let slashMention = null;
        for (const node of nonEmpty[0].children) {
          if (isSlashMentionNode(node, target)) {
            if (slashMention) return null;
            slashMention = node;
          } else if (node?.type === 'text' && cleanCompactCmd(node.text) === '') {
            continue;
          } else {
            return null;
          }
        }
        if (!slashMention) return null;
      } catch {}
    } else {
      if (ed.querySelectorAll('p').length > 1) return null;
      if (cleanCompactCmd(getNonIconText(ed)) !== target) return null;
    }

    const decorators = Array.from(ed.querySelectorAll('[data-lexical-decorator="true"]'));
    for (const d of decorators) {
      if (cleanCompactCmd(getNonIconText(d)) === target) return d;
    }
    const bdis = Array.from(ed.querySelectorAll('bdi'));
    for (const b of bdis) {
      if (cleanCompactCmd(getNonIconText(b)) === target) return b;
    }
    const spans = Array.from(ed.querySelectorAll('span'));
    for (const sp of spans) {
      if (
        cleanCompactCmd(getNonIconText(sp)) === target &&
        sp.querySelector('[data-symbol-name], .google-symbols, svg')
      ) {
        return sp;
      }
    }
    return null;
  }

  function findStandaloneCompactChip(ed) {
    return findStandaloneSlashChip(ed, 'compact');
  }

  function findStandaloneBtwChip(ed) {
    return findStandaloneSlashChip(ed, 'btw');
  }

  function removeCompactGuideHint(wrap) {
    if (!wrap) return;
    const old = wrap.querySelector('.ag-cs-compact-hint');
    if (old) old.remove();
  }

  let compactGuideHintsMounted = false;

  function teardownCompactGuideHints() {
    compactGuideHintsMounted = false;
    for (const unsub of Array.from(lexCompactUnsubs)) {
      try {
        if (typeof unsub === 'function') unsub();
      } catch {}
    }
    lexCompactUnsubs.clear();
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ag-cs-compact-hint').forEach((el) => {
        try {
          el.remove();
        } catch {}
      });
    }
  }

  function syncCompactGuideHint(card, ui) {
    if (!card || runtime.destroyed) return;
    if (runtime.cfg.compactEnhance === false) {
      if (compactGuideHintsMounted) teardownCompactGuideHints();
      return;
    }
    const ed = card.querySelector('[contenteditable="true"]');
    const wrap = ed?.parentElement || null;
    if (!ed || !wrap) return;
    compactGuideHintsMounted = true;

    if (!ed._agCsCompactHintBound) {
      ed._agCsCompactHintBound = true;
      const onUpdate = () => syncCompactGuideHint(card, uiText(getLang()));
      const onCompStart = () => {
        ed._agCsComposing = true;
        removeCompactGuideHint(wrap);
      };
      const onCompEnd = () => {
        ed._agCsComposing = false;
        onUpdate();
      };
      ed.addEventListener('compositionstart', onCompStart);
      ed.addEventListener('compositionend', onCompEnd);
      ed.addEventListener('input', onUpdate);
      ed.addEventListener('keyup', onUpdate);
      ed.addEventListener('focus', onUpdate);
      ed.addEventListener('blur', onUpdate);
      lexCompactUnsubs.add(() => {
        try {
          ed.removeEventListener('compositionstart', onCompStart);
          ed.removeEventListener('compositionend', onCompEnd);
          ed.removeEventListener('input', onUpdate);
          ed.removeEventListener('keyup', onUpdate);
          ed.removeEventListener('focus', onUpdate);
          ed.removeEventListener('blur', onUpdate);
        } catch {}
        delete ed._agCsCompactHintBound;
        delete ed._agCsComposing;
      });
    }

    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.registerUpdateListener === 'function' && !ed._agCsLexCompactUnsub) {
      try {
        const unsub = lex.registerUpdateListener(() => {
          if (runtime.destroyed) return;
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => syncCompactGuideHint(card, uiText(getLang())));
          } else {
            syncCompactGuideHint(card, uiText(getLang()));
          }
        });
        if (typeof unsub === 'function') {
          ed._agCsLexCompactUnsub = () => {
            try {
              unsub();
            } catch {}
            delete ed._agCsLexCompactUnsub;
          };
          lexCompactUnsubs.add(ed._agCsLexCompactUnsub);
        } else {
          ed._agCsLexCompactUnsub = true;
        }
      } catch {}
    }

    let chip = findStandaloneCompactChip(ed);
    let hintKind = 'compact';
    if (!chip) {
      chip = findStandaloneBtwChip(ed);
      hintKind = 'btw';
    }
    if (!chip) {
      removeCompactGuideHint(wrap);
      return;
    }

    let hint = wrap.querySelector('.ag-cs-compact-hint');
    if (!hint) {
      hint = document.createElement('span');
      hint.className = 'ag-cs-compact-hint';
      hint.setAttribute('aria-hidden', 'true');
      hint.setAttribute('data-ag-no-i18n', '');
      wrap.appendChild(hint);
    }
    if (hint.getAttribute('data-ag-cs-hint-kind') !== hintKind) {
      hint.setAttribute('data-ag-cs-hint-kind', hintKind);
    }
    const hintText =
      hintKind === 'btw'
        ? ui?.btwGuideHint ||
          'Side question: ask anything without interrupting the current chat · type and press Enter'
        : ui?.compactGuideHint ||
          'Optional: guide compaction (e.g. keep open plans, drop finished details) · Enter for default';
    if (hint.textContent !== hintText) {
      hint.textContent = hintText;
    }

    const chipRect = (() => {
      const bdi = typeof chip.querySelector === 'function' ? chip.querySelector('bdi') : null;
      if (bdi && typeof bdi.getBoundingClientRect === 'function') {
        const br = bdi.getBoundingClientRect();
        if (br && br.width > 0) return br;
      }
      return typeof chip.getBoundingClientRect === 'function'
        ? chip.getBoundingClientRect()
        : { left: 0, top: 0, right: 0, bottom: 0, height: 22 };
    })();
    const wrapRect = typeof wrap.getBoundingClientRect === 'function' ? wrap.getBoundingClientRect() : { left: 0, top: 0, right: 400 };
    const edRect = typeof ed.getBoundingClientRect === 'function' ? ed.getBoundingClientRect() : wrapRect;
    let padRight = 8;
    try {
      if (typeof getComputedStyle === 'function') {
        padRight = parseFloat(getComputedStyle(ed)?.paddingRight) || 8;
      }
    } catch {}

    const leftVal = `${Math.max(0, Math.round(chipRect.right - wrapRect.left + 8))}px`;
    const topVal = `${Math.max(0, Math.round(chipRect.top - wrapRect.top))}px`;
    const heightVal = `${Math.max(20, Math.round(chipRect.height || 22))}px`;
    const rightVal = `${Math.max(12, Math.round(Math.max(0, wrapRect.right - edRect.right) + padRight + 6))}px`;

    if (hint.style.left !== leftVal) hint.style.left = leftVal;
    if (hint.style.top !== topVal) hint.style.top = topVal;
    if (hint.style.height !== heightVal) hint.style.height = heightVal;
    if (hint.style.lineHeight !== heightVal) hint.style.lineHeight = heightVal;
    if (hint.style.right !== rightVal) hint.style.right = rightVal;
  }

  function tryAutoSelectSlashMenu(ed, cmdName) {
    const target = String(cmdName || '').toLowerCase();
    if (!target || !ed || !ed.isConnected || findStandaloneSlashChip(ed, target)) return true;
    if (cleanCompactCmd(getNonIconText(ed)) !== target) return false;
    const candidates = Array.from(
      new Set(
        document.querySelectorAll(
          '[data-mention-menu] [role="option"], [role="option"], [role="menuitem"], [role="listbox"] button, [role="listbox"] > div'
        )
      )
    );
    const cmdBoundaryRe = new RegExp(`\\b${target}\\b`, 'i');
    const cmdPrefixRe = new RegExp(`^\\/?${target}\\b`, 'i');
    for (const el of candidates) {
      if (!el || !el.isConnected) continue;
      if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true') continue;
      const labelEl = typeof el.querySelector === 'function' ? el.querySelector('[data-testid="menu-option-label"]') : null;
      let isTargetOption = false;
      if (labelEl) {
        isTargetOption = cleanCompactCmd(getNonIconText(labelEl)) === target;
      } else {
        const txt = getNonIconText(el).replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 220) continue;
        const descMatch =
          target === 'compact'
            ? /compact the conversation/i.test(txt)
            : /side question|旁支|サイド質問|without interrupting/i.test(txt);
        isTargetOption =
          cmdBoundaryRe.test(txt) &&
          (descMatch ||
            (cmdPrefixRe.test(txt) &&
              typeof el.matches === 'function' &&
              el.matches('[role="option"], [role="listbox"] > div, [role="listbox"] button')));
      }
      if (!isTargetOption) continue;
      const clickableTarget =
        (labelEl && labelEl.parentElement && labelEl.parentElement !== el ? labelEl.parentElement : null) ||
        (typeof el.querySelector === 'function'
          ? el.querySelector('[class*="cursor-pointer"], button, a')
          : null) ||
        labelEl ||
        el;
      if (
        typeof clickableTarget.getAttribute === 'function' &&
        clickableTarget.getAttribute('aria-disabled') === 'true'
      ) {
        continue;
      }
      const rect = typeof clickableTarget.getBoundingClientRect === 'function' ? clickableTarget.getBoundingClientRect() : null;
      if (rect && (rect.height <= 0 || rect.height >= 120)) continue;
      try {
        if (typeof clickableTarget.dispatchEvent === 'function' && typeof MouseEvent === 'function') {
          clickableTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        }
        if (typeof clickableTarget.click === 'function') {
          clickableTarget.click();
        } else if (typeof clickableTarget.dispatchEvent === 'function' && typeof MouseEvent === 'function') {
          clickableTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        }
        return true;
      } catch {}
    }
    return false;
  }

  function tryAutoSelectCompactMenu(ed) {
    return tryAutoSelectSlashMenu(ed, 'compact');
  }

  function resolveCompactPresetText(ui) {
    if (runtime.cfg?.compactEnhance === false) return '';
    const mode = runtime.cfg?.compactPreset || 'clean';
    if (mode === 'clean') {
      return String(
        ui?.compactPresetClean ||
          'Drop verbose tool I/O, full logs, finished-task trial-and-error and process chatter, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key visual/content points into text first). Keep core business/architecture context, finalized decisions, user preferences, rejected options with reasons, key constraints, open questions, and TODOs. After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.'
      ).trim();
    }
    if (mode === 'dev') {
      return String(
        ui?.compactPresetDev ||
          'Drop verbose tool I/O, raw file dumps, full diffs/logs, finished trial-and-error, and processed screenshot/video details (conclusions only; for active tasks, extract visual defects/locations first). Preserve core architecture, key paths and symbol/API contracts, branch/worktree, uncommitted changes, verification status, error root causes, ruled-out hypotheses (do not re-test), pitfalls/redlines, active details, and open TODOs. After compaction, briefly confirm state and wait; do not auto-start or treat re-attached screenshots/attachments as new requests.'
      ).trim();
    }
    if (mode === 'continue') {
      return String(
        ui?.compactPresetContinue ||
          'Drop verbose tool I/O/logs, finished-task trial-and-error, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key points first). Preserve core architecture, hard constraints, user preferences/rejected options, the interrupted task checkpoint (completed/in-progress status, key paths, uncommitted changes, open errors, exact next action), and remaining TODOs. After compaction, resume immediately from the checkpoint without recapping (ignore re-attached processed screenshots/attachments; pause only for blockers needing user approval).'
      ).trim();
    }
    if (mode === 'handoff') {
      return String(
        ui?.compactPresetHandoff ||
          'Drop closed-task troubleshooting, resolved errors, past trial-and-error, tool outputs, drafts, and processed image/video details (condense completed work into 1–3 archive lines). Keep only the latest repo/runtime baseline (branch, commit, active state), long-term architecture, user preferences/redlines, and unstarted TODOs. After compaction, briefly confirm the clean baseline and wait for the next task; do not auto-start, revisit closed items, or treat re-attached prior screenshots/attachments as new requests.'
      ).trim();
    }
    if (mode === 'ai') {
      return String(
        ui?.compactPresetAi ||
          'Do not call any tools or edit files. Based on this conversation, tailor a /compact directive for me: first summarize in 2–3 brief lines what to drop and what active context to keep, then output the final compaction prompt verbatim inside a fenced code block tagged `compact-prompt` (omit any leading `/compact` prefix, keep it around 120–240 words, and end with: "After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.").'
      ).trim();
    }
    if (mode === 'custom') {
      return String(runtime.cfg?.compactCustomText || '').trim();
    }
    return '';
  }

  function insertCompactPresetAfterChip(ed, card, presetText) {
    if (!ed || !ed.isConnected || !presetText || !findStandaloneCompactChip(ed)) return false;
    try {
      ed.focus();
      try {
        if (typeof window !== 'undefined' && typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            const target = ed.lastElementChild || ed;
            range.selectNodeContents(target);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
      } catch {}
      const curTxt = getNonIconText(ed);
      const payload = /\s$/.test(curTxt) ? presetText : ` ${presetText}`;
      let inserted = false;
      if (typeof document.execCommand === 'function') {
        inserted = Boolean(document.execCommand('insertText', false, payload));
      }
      if (!inserted) {
        if (typeof document.createTextNode === 'function') {
          const target = ed.lastElementChild || ed;
          target.appendChild(document.createTextNode(payload));
        }
        if (typeof InputEvent === 'function') {
          ed.dispatchEvent(new InputEvent('input', { bubbles: true, data: payload, inputType: 'insertText' }));
        }
      }
      syncCompactGuideHint(card, uiText(getLang()));
      return true;
    } catch {
      return false;
    }
  }

  function findPrimaryComposerTarget(scopeEl, conversationId = '') {
    if (scopeEl && (scopeEl.nodeType === 1 || typeof scopeEl.closest === 'function')) {
      const scopedBox = scopeEl.closest?.('[data-testid="agent-input-box"]') || scopeEl;
      const card =
        scopeEl.closest?.('.surface-composer-card') ||
        scopedBox?.querySelector?.('.surface-composer-card') ||
        scopeEl;
      const ed = scopedBox?.querySelector?.('[contenteditable="true"]') || null;
      return {
        card: ed ? card : null,
        ed,
        reason: ed ? '' : 'conversation_not_found',
      };
    }
    const cards = Array.from(document.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card'));
    const rawCid = String(conversationId || '').trim();
    const hasExplicitCid = Boolean(rawCid);
    const targetCid = normalizeCascadeId(rawCid);
    if (hasExplicitCid) {
      if (!targetCid) {
        return { card: null, ed: null, reason: 'conversation_not_found' };
      }
      const matchedCard =
        cards.find((c) => {
          if (c.closest?.('[data-testid="subagent-tab-conversation"]')) return false;
          const box = c.closest?.('[data-testid="agent-input-box"]');
          const boxCid = resolveCascadeId(box);
          return Boolean(boxCid && sameCascadeId(boxCid, targetCid));
        }) || null;
      if (!matchedCard) {
        return { card: null, ed: null, reason: 'conversation_not_found' };
      }
      const ed = matchedCard.querySelector?.('[contenteditable="true"]') || null;
      return {
        card: matchedCard,
        ed,
        reason: ed ? '' : 'conversation_not_found',
      };
    }
    const primaryCard = runtime.pickPrimaryComposer(cards, runtime.findHomeRoot());
    const ed =
      primaryCard?.querySelector?.('[contenteditable="true"]') ||
      document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]') ||
      null;
    return { card: primaryCard, ed, reason: ed ? '' : 'composer_not_found' };
  }

  function fillBtwCommand(scopeEl, opts = {}) {
    let resolvedScope = scopeEl;
    let resolvedOpts = opts;
    if (
      resolvedScope &&
      resolvedScope.nodeType !== 1 &&
      typeof resolvedScope.closest !== 'function' &&
      typeof resolvedScope === 'object'
    ) {
      resolvedOpts = resolvedScope;
      resolvedScope = resolvedOpts.scopeEl || null;
    }
    const target = findPrimaryComposerTarget(resolvedScope, resolvedOpts?.conversationId || '');
    const { card, ed } = target;
    if (!ed) return { ok: false, reason: target.reason || 'composer_not_found' };
    try {
      const ui = uiText(getLang());
      if (findStandaloneBtwChip(ed)) {
        ed.focus();
        syncCompactGuideHint(card, ui);
        return { ok: true, reason: 'already_btw' };
      }
      const slashState = classifyComposerSlashState(ed);
      if (slashState.state === 'standalone_slash' && slashState.cmd === 'btw') {
        ed.focus();
        syncCompactGuideHint(card, ui);
        return { ok: true, reason: 'already_btw' };
      }
      if (slashState.state === 'draft') {
        try {
          ed.focus?.();
        } catch {}
        return { ok: false, action: 'draft_present', reason: 'draft_present' };
      }
      if (typeof window !== 'undefined' && typeof window.focus === 'function') {
        try {
          window.focus();
        } catch {}
      }
      if (!clearComposerAndInsertSlashCommand(ed, '/btw')) {
        try {
          ed.focus?.();
        } catch {}
        return { ok: false, action: 'insert_failed', reason: 'insert_failed' };
      }
      const delays = [60, 100, 140, 200, 260];
      let step = 0;
      const scheduleTrackedTimer = (fn, delayMs) => {
        const tid = setTimeout(() => {
          runtime.submitSyncTimers.delete(tid);
          fn();
        }, delayMs);
        runtime.submitSyncTimers.add(tid);
      };
      const refreshHint = () => {
        if (!runtime.destroyed && ed.isConnected && card) syncCompactGuideHint(card, uiText(getLang()));
      };
      const runAttempt = () => {
        if (runtime.destroyed || !ed.isConnected) return;
        if (tryAutoSelectSlashMenu(ed, 'btw')) {
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(refreshHint);
          scheduleTrackedTimer(refreshHint, 50);
          scheduleTrackedTimer(refreshHint, 140);
          return;
        }
        if (step < delays.length) {
          scheduleTrackedTimer(runAttempt, delays[step++]);
        }
      };
      scheduleTrackedTimer(runAttempt, delays[step++]);
      return { ok: true, reason: 'composer_btw' };
    } catch {
      return { ok: false, reason: 'error' };
    }
  }

  let cachedHostReduxStore = null;
  let cachedHostReduxRootEl = null;
  let cachedHostReduxProviderFiber = null;
  let cachedHostReduxPath = null;

  function resolveCachedFiberByPath(start, pathSteps) {
    if (!start || !Array.isArray(pathSteps)) return null;
    let cur = start;
    for (let i = 0; i < pathSteps.length; i++) {
      if (!cur) return null;
      cur = cur[pathSteps[i]];
    }
    return cur || null;
  }

  function findHostReduxStore() {
    try {
      const rootEl = document.getElementById('root') || document.body?.firstElementChild;
      if (!rootEl) {
        cachedHostReduxStore = null;
        cachedHostReduxRootEl = null;
        cachedHostReduxProviderFiber = null;
        cachedHostReduxPath = null;
        return null;
      }
      const fk = Object.keys(rootEl).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
      const start = fk ? rootEl[fk]?.current || rootEl[fk] : null;
      if (!start) {
        cachedHostReduxStore = null;
        cachedHostReduxRootEl = null;
        cachedHostReduxProviderFiber = null;
        cachedHostReduxPath = null;
        return null;
      }
      if (
        cachedHostReduxStore &&
        cachedHostReduxRootEl === rootEl &&
        cachedHostReduxPath
      ) {
        const liveProvider = resolveCachedFiberByPath(start, cachedHostReduxPath);
        const liveStore = liveProvider?.memoizedProps?.value?.store;
        if (
          liveProvider &&
          liveStore &&
          typeof liveStore.getState === 'function' &&
          typeof liveStore.dispatch === 'function'
        ) {
          try {
            liveStore.getState();
            cachedHostReduxProviderFiber = liveProvider;
            cachedHostReduxStore = liveStore;
            return liveStore;
          } catch {
            cachedHostReduxStore = null;
            cachedHostReduxRootEl = null;
            cachedHostReduxProviderFiber = null;
            cachedHostReduxPath = null;
          }
        }
      }
      const queue = [{ fiber: start, path: [] }];
      let visited = 0;
      while (queue.length && visited < 15000) {
        const { fiber: f, path } = queue.shift();
        visited++;
        const val = f?.memoizedProps?.value;
        if (
          val &&
          typeof val === 'object' &&
          val.store &&
          typeof val.store.getState === 'function' &&
          typeof val.store.dispatch === 'function'
        ) {
          cachedHostReduxStore = val.store;
          cachedHostReduxRootEl = rootEl;
          cachedHostReduxProviderFiber = f;
          cachedHostReduxPath = path;
          return val.store;
        }
        if (f?.child) queue.push({ fiber: f.child, path: path.concat('child') });
        if (f?.sibling) queue.push({ fiber: f.sibling, path: path.concat('sibling') });
      }
    } catch {}
    cachedHostReduxStore = null;
    cachedHostReduxRootEl = null;
    cachedHostReduxProviderFiber = null;
    cachedHostReduxPath = null;
    return null;
  }

  function findVisibleConversationView(foregroundOnly = false) {
    try {
      const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"]')).filter(
        (v) => !v.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')
      );
      if (views.length === 0) return null;
      const isHiddenView = (v) => {
        if (runtime.isHostViewHidden(v)) return true;
        if (v.getAttribute?.('data-visible') === 'false') return true;
        if (v.getAttribute?.('aria-hidden') === 'true') return true;
        if (v.hidden === true) return true;
        if (foregroundOnly && (v.closest?.('[hidden], [aria-hidden="true"], [data-visible="false"]') ||
            (v.getClientRects && !v.getClientRects().length))) return true;
        if (v.style?.display === 'none' || v.style?.visibility === 'hidden') return true;
        if (typeof getComputedStyle === 'function') {
          try {
            const cs = getComputedStyle(v);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
          } catch {}
        }
        return false;
      };
      if (views.length === 1) {
        return isHiddenView(views[0]) ? null : views[0];
      }
      const nonHidden = views.filter((v) => !isHiddenView(v));
      if (nonHidden.length === 0) return null;
      if (nonHidden.length === 1) return nonHidden[0];

      // Multiple visible conversation views: disambiguate using route or Redux active cascadeId first
      let authCid = '';
      try {
        const m = String(location?.pathname || '').match(/\/c\/([0-9a-f-]{8,})/i);
        if (m && m[1]) authCid = normalizeCascadeId(m[1]) || m[1];
      } catch {}
      if (!authCid && !foregroundOnly) {
        try {
          const storeCid = findHostReduxStore()?.getState?.()?.conversation?.convoState?.cascadeId;
          if (typeof storeCid === 'string' && storeCid.trim()) {
            authCid = normalizeCascadeId(storeCid) || storeCid.trim();
          }
        } catch {}
      }
      if (authCid) {
        const matchedByAuth = nonHidden.find((v) => {
          const vCid = normalizeCascadeId(v.getAttribute?.('data-cascade-id'));
          if (vCid && sameCascadeId(vCid, authCid)) return true;
          const boxCid = resolveCascadeId(v.querySelector?.('[data-testid="agent-input-box"]'), { viewScopedOnly: foregroundOnly });
          return Boolean(boxCid && sameCascadeId(boxCid, authCid));
        });
        if (matchedByAuth) return matchedByAuth;
      }

      if (foregroundOnly) {
        const active = nonHidden.filter((v) => v.getAttribute?.('data-active') === 'true');
        if (active.length === 1) return active[0];
        const visible = nonHidden.filter((v) => v.getAttribute?.('data-visible') === 'true');
        return visible.length === 1 ? visible[0] : null;
      }
      const explicitVisible = nonHidden.find((v) => v.getAttribute?.('data-visible') === 'true' || v.getAttribute?.('data-active') === 'true');
      if (explicitVisible) return explicitVisible;
      const withRect = nonHidden.find((v) => {
        if (typeof v.getBoundingClientRect !== 'function') return false;
        const r = v.getBoundingClientRect();
        return Boolean(r && r.width > 0 && r.height > 0);
      });
      return withRect || nonHidden[0] || null;
    } catch {
      return null;
    }
  }

  // null: host is between views. '' is reserved for a confirmed new conversation.
  function foregroundConversationId(store) {
    const view = findVisibleConversationView(true);
    // A positive Home surface supersedes a lagging /c/:id route or Redux selection.
    if (!view && runtime.findHomeRoot()) return '';
    const box = view?.querySelector?.('[data-testid="agent-input-box"]');
    const viewId = normalizeCascadeId(view?.getAttribute?.('data-cascade-id')) ||
      (box ? resolveCascadeId(box, { viewScopedOnly: true }) : '');
    if (viewId) return viewId;
    const route = String(typeof location === 'undefined' ? '' : location.pathname || '');
    const routeId = route.match(/\/c\/([0-9a-f-]{8,})(?:\/|$)/i)?.[1];
    if (!view && routeId) return normalizeCascadeId(routeId);
    const state = (store || findHostReduxStore())?.getState?.()?.conversation?.convoState;
    if (view && box && !routeId && state?.cascadeId === '') return '';
    // Older hosts expose only Redux. Do not let a cached/hidden view, layout
    // slot, side question, or global composer choose a background conversation.
    if (!view && !document.querySelector('[data-testid="conversation-view"]') && state?.type === 'active') {
      return normalizeCascadeId(state.cascadeId) || null;
    }
    return null;
  }

  function layoutHasCascadeId(node, targetCid) {
    if (!node || typeof node !== 'object' || !targetCid) return false;
    if (typeof node.cascadeId === 'string' && sameCascadeId(node.cascadeId, targetCid)) return true;
    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        if (layoutHasCascadeId(ch, targetCid)) return true;
      }
    }
    return false;
  }

  function doesHostWindowOwnConversation(targetCid, store) {
    const cleanCid = normalizeCascadeId(targetCid);
    if (!cleanCid) return false;
    try {
      const m = String(location?.pathname || '').match(/\/c\/([0-9a-f-]{8,})/i);
      if (m && m[1] && sameCascadeId(m[1], cleanCid)) return true;
    } catch {}
    try {
      const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"]'));
      for (const v of views) {
        if (v.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')) continue;
        const vCid = normalizeCascadeId(v.getAttribute?.('data-cascade-id'));
        if (vCid && sameCascadeId(vCid, cleanCid)) return true;
      }
      const boxes = Array.from(document.querySelectorAll('[data-testid="agent-input-box"]'));
      for (const b of boxes) {
        if (b.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')) continue;
        const bCid = resolveCascadeId(b);
        if (bCid && sameCascadeId(bCid, cleanCid)) return true;
      }
    } catch {}
    try {
      const state = store?.getState?.();
      if (state) {
        const activeFromStore = state.conversation?.convoState?.cascadeId;
        if (activeFromStore && sameCascadeId(activeFromStore, cleanCid)) return true;
        if (layoutHasCascadeId(state.multiConvoLayout?.rootNode, cleanCid)) return true;
        if (state.sidePanelV2?.conversationPanes && state.sidePanelV2.conversationPanes[cleanCid]) return true;
        if (state.sideQuestion?.states && state.sideQuestion.states[cleanCid]) return true;
      }
    } catch {}
    return false;
  }

  function resolveActiveConversationIdForHost(preferredId, store) {
    const cleanPref = normalizeCascadeId(preferredId);
    if (cleanPref) return cleanPref;
    if (runtime.findHomeRoot() && !findVisibleConversationView()) return '';
    try {
      const activeFromStore = store?.getState?.()?.conversation?.convoState?.cascadeId;
      if (typeof activeFromStore === 'string' && activeFromStore.trim()) {
        return normalizeCascadeId(activeFromStore) || activeFromStore.trim();
      }
    } catch {}
    try {
      const m = String(location?.pathname || '').match(/\/c\/([0-9a-f-]{8,})/i);
      if (m && m[1]) return normalizeCascadeId(m[1]) || m[1];
    } catch {}
    try {
      const layout = store?.getState?.()?.multiConvoLayout;
      const walk = (node) => {
        if (!node || typeof node !== 'object') return '';
        if (typeof node.cascadeId === 'string' && node.cascadeId) return node.cascadeId;
        if (Array.isArray(node.children)) {
          for (const ch of node.children) {
            const hit = walk(ch);
            if (hit) return hit;
          }
        }
        return '';
      };
      const fromLayout = walk(layout?.rootNode);
      if (fromLayout) return normalizeCascadeId(fromLayout) || fromLayout;
    } catch {}
    try {
      const visibleView = findVisibleConversationView();
      if (visibleView) {
        const attrId = normalizeCascadeId(visibleView.getAttribute?.('data-cascade-id'));
        if (attrId) return attrId;
        const box = visibleView.querySelector?.('[data-testid="agent-input-box"]');
        const fromBox = resolveCascadeId(box);
        if (fromBox) return fromBox;
        return '';
      }
      const primaryBox = Array.from(document.querySelectorAll('[data-testid="agent-input-box"]')).find(
        (b) => !b.closest?.('[data-testid="subagent-tab-conversation"]') && !b.closest?.('[data-testid="side-panel-v2"]')
      );
      const fromDom = resolveCascadeId(primaryBox);
      if (fromDom) return fromDom;
    } catch {}
    return '';
  }

  function parseSummaryTimestampMs(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof ts === 'object' && ts.seconds != null) {
      const sec = Number(ts.seconds);
      if (Number.isFinite(sec) && sec > 0) return sec * 1000;
    }
    return 0;
  }

  function isSummaryRunningStatus(status) {
    if (status === 2) return true;
    const s = String(status || '').toUpperCase();
    return s.includes('RUNNING') || s.includes('CANCELLING');
  }

  function getSideQuestionsState(preferredConversationId = '') {
    const store = findHostReduxStore();
    const rawPref = String(preferredConversationId || '').trim();
    if (rawPref) {
      const reqCid = normalizeCascadeId(rawPref);
      if (!reqCid || !doesHostWindowOwnConversation(reqCid, store)) {
        return { ok: false, reason: 'conversation_not_found', action: 'conversation_not_found', items: [] };
      }
    }
    const cid = rawPref ? normalizeCascadeId(rawPref) : foregroundConversationId(store);
    if (cid === null) return { ok: false, reason: 'foreground_unresolved', conversationId: '', items: [] };
    if (cid === '') return { ok: true, unbound: true, conversationId: '', items: [] };
    if (!store) {
      return { ok: true, conversationId: cid || '', items: [] };
    }
    const state = store.getState() || {};
    const pane = state.sidePanelV2?.conversationPanes?.[cid] || {};
    const openTabs = Array.isArray(pane.tabs) ? pane.tabs : [];
    const closedTabs = Array.isArray(pane.closedTabs) ? pane.closedTabs : [];
    const summaries = state.trajectorySummaries?.summaries || {};
    const parentSummary = summaries[cid] || {};
    const sqTitlesMap =
      parentSummary?.annotations?.sideQuestionTitles && typeof parentSummary.annotations.sideQuestionTitles === 'object'
        ? parentSummary.annotations.sideQuestionTitles
        : {};
    const persistedSqIds = Array.isArray(parentSummary?.annotations?.sideQuestionCascadeIds)
      ? parentSummary.annotations.sideQuestionCascadeIds
      : [];
    const openSideTabIds = new Set(
      openTabs
        .filter((t) => t?.content?.type === 'sideQuestionView')
        .map((t) => String(t.id || ''))
    );

    const items = [];
    const byKey = new Map();
    const mergeItem = (raw) => {
      const cascadeId = String(raw.cascadeId || '').trim();
      const tabId =
        String(raw.tabId || '').trim() ||
        (cascadeId ? `side_question__${cascadeId}` : 'side_question__draft');
      const sqSum = cascadeId ? summaries[cascadeId] : null;
      const resolvedTitle =
        String(raw.question || '').trim() ||
        (cascadeId ? String(sqTitlesMap[cascadeId] || '').trim() : '') ||
        String(sqSum?.annotations?.title || sqSum?.summary || '').trim();
      const dedupeKey = cascadeId ? `c:${cascadeId}` : tabId ? `t:${tabId}:${resolvedTitle.slice(0, 48)}` : `q:${resolvedTitle}`;
      const isOpen = openSideTabIds.has(tabId) || Boolean(raw.isOpenTab);
      const isRunning = Boolean(raw.isRunning) || isSummaryRunningStatus(sqSum?.status);
      const stepCount = Math.max(Number(raw.stepCount || 0) || 0, Number(sqSum?.stepCount || 0) || 0);
      const ts = Math.max(
        Number(raw.startTimestamp || 0) || 0,
        parseSummaryTimestampMs(sqSum?.lastModifiedTime),
        parseSummaryTimestampMs(sqSum?.createdTime)
      );

      const existing = byKey.get(dedupeKey);
      if (existing) {
        if (!existing.question && resolvedTitle) existing.question = resolvedTitle;
        if (!existing.tabId && tabId) existing.tabId = tabId;
        if (isOpen) {
          existing.isOpenTab = true;
          existing.minimized = false;
        }
        if (isRunning) existing.isRunning = true;
        if (stepCount > existing.stepCount) existing.stepCount = stepCount;
        if (ts > existing.startTimestamp) existing.startTimestamp = ts;
        if (existing.index === null && Number.isInteger(raw.index)) existing.index = raw.index;
        return;
      }

      const entry = {
        id: cascadeId || tabId || `sq_${items.length}`,
        cascadeId,
        tabId,
        question: resolvedTitle,
        mode: String(raw.mode || 'btw'),
        minimized: isOpen ? Boolean(raw.minimized && !isOpen) : raw.minimized !== false,
        isOpenTab: isOpen,
        isRunning,
        stepCount,
        index: Number.isInteger(raw.index) ? raw.index : null,
        startTimestamp: ts,
      };
      byKey.set(dedupeKey, entry);
      items.push(entry);
    };

    const sqState = state.sideQuestion?.states?.[cid];
    if (sqState && typeof sqState === 'object') {
      const hist = Array.isArray(sqState.history) && sqState.history.length > 0
        ? sqState.history
        : sqState.question || sqState.cascadeId
        ? [{ question: sqState.question, cascadeId: sqState.cascadeId, startTimestamp: sqState.startTimestamp, mode: sqState.mode }]
        : [];
      hist.forEach((h, idx) => {
        if (!h || (!h.question && !h.cascadeId)) return;
        mergeItem({
          cascadeId: h.cascadeId || '',
          question: h.question || '',
          mode: h.mode || sqState.mode || 'btw',
          minimized: Boolean(sqState.minimized),
          index: idx,
          startTimestamp: h.startTimestamp || 0,
        });
      });
    }

    const forks = state.ephemeralFork?.forks || {};
    for (const [forkId, meta] of Object.entries(forks)) {
      if (!meta || meta.parentConversationId !== cid) continue;
      mergeItem({
        cascadeId: forkId,
        question: meta.question || '',
        mode: 'btw',
        minimized: !openSideTabIds.has(`side_question__${forkId}`),
        startTimestamp: meta.startTimestamp || 0,
      });
    }

    for (const tab of openTabs) {
      if (tab?.content?.type !== 'sideQuestionView') continue;
      const fCid = String(tab.content?.sideQuestionView?.cascadeId || '').trim();
      mergeItem({
        cascadeId: fCid,
        tabId: String(tab.id || ''),
        question: String(tab.content?.sideQuestionView?.question || '').trim(),
        mode: 'btw',
        isOpenTab: true,
        minimized: false,
      });
    }

    for (const entry of closedTabs) {
      const tab = entry?.tab || entry;
      if (tab?.content?.type !== 'sideQuestionView') continue;
      const fCid = String(tab.content?.sideQuestionView?.cascadeId || '').trim();
      mergeItem({
        cascadeId: fCid,
        tabId: String(tab.id || ''),
        question: String(tab.content?.sideQuestionView?.question || '').trim(),
        mode: 'btw',
        minimized: true,
      });
    }

    for (const sqId of persistedSqIds) {
      const fCid = String(sqId || '').trim();
      if (!fCid) continue;
      mergeItem({
        cascadeId: fCid,
        tabId: `side_question__${fCid}`,
        question: String(sqTitlesMap[fCid] || '').trim(),
        mode: 'btw',
        minimized: !openSideTabIds.has(`side_question__${fCid}`),
      });
    }

    for (const [sqId, title] of Object.entries(sqTitlesMap)) {
      const fCid = String(sqId || '').trim();
      if (!fCid) continue;
      mergeItem({
        cascadeId: fCid,
        tabId: `side_question__${fCid}`,
        question: String(title || '').trim(),
        mode: 'btw',
        minimized: !openSideTabIds.has(`side_question__${fCid}`),
      });
    }

    items.sort((a, b) => {
      if (Boolean(b.isRunning) !== Boolean(a.isRunning)) return b.isRunning ? 1 : -1;
      if (Boolean(b.isOpenTab) !== Boolean(a.isOpenTab)) return b.isOpenTab ? 1 : -1;
      return (b.startTimestamp || 0) - (a.startTimestamp || 0);
    });
    return { ok: true, conversationId: cid, items };
  }

  let sideQuestionRestoreGen = 0;
  let sideQuestionRestoreActive = null;
  let internalSideQuestionClick = false;
  const sideQuestionRestoreTimers = new Set();

  function cancelSideQuestionRestore() {
    sideQuestionRestoreGen += 1;
    sideQuestionRestoreActive = null;
    for (const tid of sideQuestionRestoreTimers) {
      clearTimeout(tid);
    }
    sideQuestionRestoreTimers.clear();
  }

  function openSideQuestion(opts = {}) {
    const store = findHostReduxStore();
    const rawCid = String(opts?.conversationId || '').trim();
    if (rawCid) {
      const reqCid = normalizeCascadeId(rawCid);
      if (!reqCid || !doesHostWindowOwnConversation(reqCid, store)) {
        return {
          ok: false,
          action: 'conversation_not_found',
          reason: 'conversation_not_found',
          conversationId: '',
        };
      }
    }
    const cid = resolveActiveConversationIdForHost(rawCid, store);
    if (opts?.forceNew) {
      const res = fillBtwCommand({ conversationId: cid });
      return {
        ok: Boolean(res?.ok),
        action: res?.ok ? 'composer_btw' : (res?.action || res?.reason || 'composer_not_found'),
        reason: res?.ok ? '' : (res?.reason || 'composer_not_found'),
        conversationId: cid,
      };
    }

    const snap = getSideQuestionsState(cid);
    if (snap && snap.ok === false) {
      return {
        ok: false,
        action: snap.action || 'conversation_not_found',
        reason: snap.reason || 'conversation_not_found',
        conversationId: '',
      };
    }
    const items = Array.isArray(snap.items) ? snap.items : [];
    const reqCascadeId = String(opts?.cascadeId || '').trim();
    const reqTabId = String(opts?.tabId || '').trim();
    const hasExplicitIndex = opts?.index !== undefined && opts?.index !== null && opts?.index !== '';
    const reqIndex = Number.isInteger(opts?.index) && opts.index >= 0 ? opts.index : null;
    const hasExplicitTarget = Boolean(reqCascadeId || reqTabId || hasExplicitIndex);

    let target = null;
    if (reqCascadeId) {
      target = items.find((it) => it.cascadeId === reqCascadeId) || null;
    } else if (reqTabId) {
      target = items.find((it) => it.tabId === reqTabId) || null;
    } else if (hasExplicitIndex) {
      target = reqIndex !== null ? (items.find((it) => it.index === reqIndex) || null) : null;
    } else {
      target = items[0] || null;
    }

    if (hasExplicitTarget && (!target || !store || !cid)) {
      return {
        ok: false,
        action: 'side_question_not_found',
        reason: 'side_question_not_found',
        conversationId: cid,
      };
    }

    if (!target || !store || !cid) {
      const res = fillBtwCommand({ conversationId: cid });
      return {
        ok: Boolean(res?.ok),
        action: res?.ok ? 'composer_btw' : (res?.action || res?.reason || 'composer_not_found'),
        reason: res?.ok ? '' : (res?.reason || 'composer_not_found'),
        conversationId: cid,
      };
    }

    try {
      const sqState = store.getState()?.sideQuestion?.states?.[cid];
      if (sqState) {
        const idxToSelect = reqIndex !== null ? reqIndex : Number.isInteger(target.index) ? target.index : null;
        if (idxToSelect !== null) {
          store.dispatch({ type: 'sideQuestion/setSideQuestionIndex', payload: { conversationId: cid, index: idxToSelect } });
        }
        store.dispatch({ type: 'sideQuestion/restoreSideQuestion', payload: cid });
      }

      const tabId = target.tabId || (target.cascadeId ? `side_question__${target.cascadeId}` : 'side_question__draft');
      const sideQuestionView = target.cascadeId ? { cascadeId: target.cascadeId } : {};
      const panelScope = { kind: 'cascadeId', cascadeId: cid };
      store.dispatch({
        type: 'sidePanelV2/setContent',
        payload: {
          panelScope,
          content: { type: 'sideQuestionView', sideQuestionView },
          tabId,
          keepOpen: true,
        },
      });
      store.dispatch({
        type: 'sidePanelV2/setActiveTab',
        payload: {
          panelScope,
          tabId,
        },
      });

      const auxPane = document.querySelector('[data-aux-pane-open]');
      if (auxPane && auxPane.getAttribute('data-aux-pane-open') === 'false') {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && typeof toggleBtn.click === 'function') toggleBtn.click();
      }
      const toolbarBtn = document.querySelector('[data-testid="side-question-toolbar-button"]');
      if (toolbarBtn && typeof toolbarBtn.click === 'function' && store.getState()?.sideQuestion?.states?.[cid]?.minimized) {
        toolbarBtn.click();
      }

      cancelSideQuestionRestore();
      const restoreGen = sideQuestionRestoreGen;
      const initialActiveTabId = document.querySelector('[data-side-panel-strip]')?.getAttribute('data-active-tab-id') || '';
      sideQuestionRestoreActive = {
        gen: restoreGen,
        conversationId: cid,
        tabId,
        sawTargetActive: initialActiveTabId === tabId,
      };

      const focusSideQuestionTab = () => {
        if (
          runtime.destroyed ||
          restoreGen !== sideQuestionRestoreGen ||
          !sideQuestionRestoreActive ||
          sideQuestionRestoreActive.gen !== restoreGen
        ) {
          return;
        }
        const liveCid = resolveActiveConversationIdForHost('', findHostReduxStore());
        if (cid && liveCid && !sameCascadeId(liveCid, cid)) {
          cancelSideQuestionRestore();
          return;
        }
        try {
          const strip = document.querySelector('[data-side-panel-strip]');
          const curTabId = strip ? (strip.getAttribute('data-active-tab-id') || '') : '';
          if (curTabId === tabId) {
            sideQuestionRestoreActive.sawTargetActive = true;
          } else if (sideQuestionRestoreActive.sawTargetActive) {
            cancelSideQuestionRestore();
            return;
          } else if (curTabId && initialActiveTabId && curTabId !== initialActiveTabId) {
            cancelSideQuestionRestore();
            return;
          }
          if (strip && curTabId !== tabId) {
            const tabBtns = Array.from(strip.querySelectorAll('button, [role="tab"]'));
            const matchBtn = tabBtns.find((btn) => {
              const idAttr = btn.getAttribute('data-tab-id') || btn.closest?.('[data-tab-id]')?.getAttribute('data-tab-id') || '';
              return idAttr === tabId;
            });
            if (matchBtn && typeof matchBtn.click === 'function') {
              internalSideQuestionClick = true;
              try {
                matchBtn.click();
              } finally {
                internalSideQuestionClick = false;
              }
            }
          }
          const afterTabId = strip ? (strip.getAttribute('data-active-tab-id') || '') : '';
          if (afterTabId === tabId) {
            sideQuestionRestoreActive.sawTargetActive = true;
          }
          const auxOpenAttr = document.querySelector('[data-aux-pane-open]')?.getAttribute('data-aux-pane-open');
          const isTargetTabActive = (!strip || afterTabId === tabId) && auxOpenAttr !== 'false';
          if (isTargetTabActive && restoreGen === sideQuestionRestoreGen) {
            const sidePane = document.querySelector('[data-aux-pane-open="true"], [data-testid="side-panel-v2"]');
            const sqEditor = sidePane?.querySelector?.('[data-testid="agent-input-box"] [contenteditable="true"]');
            if (sqEditor && typeof sqEditor.focus === 'function') {
              sqEditor.focus();
            }
          }
        } catch {}
      };
      focusSideQuestionTab();
      if (typeof setTimeout === 'function') {
        for (const delayMs of [40, 140]) {
          const tid = setTimeout(() => {
            sideQuestionRestoreTimers.delete(tid);
            focusSideQuestionTab();
          }, delayMs);
          sideQuestionRestoreTimers.add(tid);
        }
      }

      return { ok: true, action: 'restored', conversationId: cid, cascadeId: target.cascadeId || '', tabId };
    } catch {
      return { ok: false, action: 'restore_failed', conversationId: cid };
    }
  }

  function hasCompactSlashChip(ed) {
    if (!ed || !ed.isConnected || ed._agCsComposing) return false;
    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        const paras = Array.isArray(root?.children) ? root.children : [];
        for (const p of paras) {
          const kids = Array.isArray(p?.children) ? p.children : [];
          for (const node of kids) {
            if (isSlashMentionNode(node, 'compact')) return true;
          }
        }
      } catch {}
    }
    try {
      const decorators = ed.querySelectorAll?.('[data-lexical-decorator="true"], bdi') || [];
      for (const d of decorators) {
        if (cleanCompactCmd(getNonIconText(d)) === 'compact') return true;
      }
    } catch {}
    return false;
  }

  function isVisibleEnabledButton(btn) {
    if (!btn || !btn.isConnected) return false;
    if (btn.disabled || btn.getAttribute?.('aria-disabled') === 'true') return false;
    try {
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(btn);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
      }
    } catch {}
    return true;
  }

  function hasActiveComposerRunning(scopeRoot) {
    const root = scopeRoot && typeof scopeRoot.querySelectorAll === 'function' ? scopeRoot : document;
    try {
      const btns = root.querySelectorAll('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]');
      for (const btn of btns) {
        if (isVisibleEnabledButton(btn)) return true;
      }
    } catch {}
    return false;
  }

  function normalizeCompactPlanPrompt(raw) {
    return String(raw || '')
      .replace(/\r\n/g, '\n')
      .trim()
      .replace(/^\/compact(?=\s|$)\s*/i, '')
      .trim();
  }

  function clearComposerEditor(ed) {
    if (!ed) return false;
    ed.focus?.();
    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.update === 'function') {
      try {
        lex.update(
          () => {
            const root =
              lex._pendingEditorState?._nodeMap?.get?.('root') ||
              lex._editorState?._nodeMap?.get?.('root');
            if (root && typeof root.clear === 'function') {
              root.clear();
              if (typeof root.select === 'function') root.select();
            }
          },
          { discrete: true }
        );
      } catch {}
    }
    try {
      const txt = getNonIconText(ed).replace(/[\u200B\uFEFF\u00A0]/g, ' ').trim();
      const hasDec = Boolean(ed.querySelector?.('[data-lexical-decorator], [data-chip]'));
      if (txt || hasDec) {
        if (typeof document.execCommand === 'function') {
          document.execCommand('selectAll', false);
          document.execCommand('delete', false);
        }
      }
    } catch {}
    return true;
  }

  function insertPlainTextIntoComposer(ed, text) {
    if (!ed || !ed.isConnected || !text) return false;
    try {
      ed.focus();
      let inserted = false;
      if (typeof document.execCommand === 'function') {
        inserted = Boolean(document.execCommand('insertText', false, text));
      }
      if (!inserted) {
        if (typeof document.createTextNode === 'function') {
          const target = ed.lastElementChild || ed;
          target.appendChild(document.createTextNode(text));
        }
        if (typeof InputEvent === 'function') {
          ed.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  // Active /compact operation lifecycle (generation + pending timers/rAFs)
  let compactOpSeq = 0;
  const activeCompactOps = new Set();
  const activeCompactOpByEditor = new WeakMap();

  function createCompactOp(ed, ownerEntry, onResult, { requireCompactEnhance = false } = {}) {
    const prevEdOp = ed ? activeCompactOpByEditor.get(ed) : null;
    if (prevEdOp) prevEdOp.cancel('cancelled');
    if (ownerEntry?.activeOp) ownerEntry.activeOp.cancel('cancelled');

    const op = {
      id: ++compactOpSeq,
      ed,
      ownerEntry: ownerEntry || null,
      requireCompactEnhance: Boolean(requireCompactEnhance),
      settled: false,
      timers: new Set(),
      rafs: new Set(),
      isAlive() {
        return (
          !op.settled &&
          !runtime.destroyed &&
          (!op.requireCompactEnhance || runtime.cfg?.compactEnhance !== false) &&
          Boolean(op.ed?.isConnected) &&
          (!op.ownerEntry || mountedCompactPlanEntries.has(op.ownerEntry))
        );
      },
      clearHandles() {
        for (const tid of op.timers) {
          try { clearTimeout(tid); } catch {}
        }
        op.timers.clear();
        for (const rid of op.rafs) {
          try {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rid);
            else if (typeof runtime.cancelAnimationFrame === 'function') runtime.cancelAnimationFrame(rid);
          } catch {}
        }
        op.rafs.clear();
      },
      scheduleTimeout(fn, delayMs) {
        if (op.settled) return null;
        const tid = setTimeout(() => {
          op.timers.delete(tid);
          if (op.settled) return;
          try {
            fn();
          } catch {
            if (!op.settled) op.finish({ ok: false, reason: 'error' });
          }
        }, delayMs);
        op.timers.add(tid);
        return tid;
      },
      scheduleRaf(fn) {
        if (op.settled || typeof requestAnimationFrame !== 'function') return null;
        const rid = requestAnimationFrame(() => {
          op.rafs.delete(rid);
          if (op.settled) return;
          try {
            fn();
          } catch {
            if (!op.settled) op.finish({ ok: false, reason: 'error' });
          }
        });
        op.rafs.add(rid);
        return rid;
      },
      finish(payload) {
        if (op.settled) return;
        op.settled = true;
        op.clearHandles();
        activeCompactOps.delete(op);
        if (op.ed && activeCompactOpByEditor.get(op.ed) === op) {
          activeCompactOpByEditor.delete(op.ed);
        }
        if (op.ownerEntry && op.ownerEntry.activeOp === op) {
          op.ownerEntry.activeOp = null;
        }
        try {
          onResult?.(payload);
        } catch {}
      },
      cancel(reason = 'cancelled') {
        op.finish({ ok: false, reason });
      },
    };

    activeCompactOps.add(op);
    if (ed) activeCompactOpByEditor.set(ed, op);
    if (ownerEntry) ownerEntry.activeOp = op;
    return op;
  }

  function cancelAllCompactOps(reason = 'cancelled', { enhancedOnly = false } = {}) {
    for (const op of Array.from(activeCompactOps)) {
      if (enhancedOnly && !op.requireCompactEnhance) continue;
      op.cancel(reason);
    }
  }

  function hasActiveEnhancedCompactOp() {
    for (const op of activeCompactOps) {
      if (op.requireCompactEnhance) return true;
    }
    return false;
  }

  function findScopedComposerBoxInView(view) {
    if (!view || !view.isConnected || typeof view.querySelectorAll !== 'function') return null;
    const boxes = Array.from(view.querySelectorAll('[data-testid="agent-input-box"]') || []);
    for (const box of boxes) {
      if (!box || !box.isConnected) continue;
      if (box.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]')) continue;
      if (box.closest?.('[data-testid="conversation-view"]') !== view) continue;
      return box;
    }
    return null;
  }

  function resolveElementConversationId(el, convoView) {
    const view = convoView || el?.closest?.('[data-testid="conversation-view"]') || null;
    const fromViewAttr = normalizeCascadeId(view?.getAttribute?.('data-cascade-id'));
    if (fromViewAttr) return fromViewAttr;
    const fromElAttr = normalizeCascadeId(el?.getAttribute?.('data-cascade-id'));
    if (fromElAttr) return fromElAttr;
    if (view) {
      const scopedBox = findScopedComposerBoxInView(view);
      if (scopedBox) {
        const fromBox = resolveCascadeId(scopedBox, { viewScopedOnly: true });
        if (fromBox) return fromBox;
      }
      const fromView = resolveCascadeId(view, { viewScopedOnly: true });
      if (fromView) return fromView;
    }
    if (el) {
      const fromEl = resolveCascadeId(el, { viewScopedOnly: true });
      if (fromEl) return fromEl;
    }
    return '';
  }

  function isConversationViewInactive(view) {
    if (!view || !view.isConnected) return true;
    if (typeof runtime.isHostViewHidden === 'function' && runtime.isHostViewHidden(view)) return true;
    if (view.getAttribute?.('data-visible') === 'false') return true;
    if (view.getAttribute?.('aria-hidden') === 'true') return true;
    if (view.hidden === true) return true;
    if (view.style?.display === 'none' || view.style?.visibility === 'hidden') return true;
    if (typeof getComputedStyle === 'function') {
      try {
        const cs = getComputedStyle(view);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
      } catch {}
    }
    return false;
  }

  function isCompactTargetStillOwned(ownerCtx, ed, submitBox) {
    if (!ed || !ed.isConnected || !submitBox || !submitBox.isConnected) return false;
    if (ownerCtx?.entry) {
      if (!mountedCompactPlanEntries.has(ownerCtx.entry)) return false;
      if (!ownerCtx.entry.cardEl?.isConnected || !ownerCtx.entry.respEl?.isConnected) return false;
    }
    if (ownerCtx?.ownerConvoView) {
      if (isConversationViewInactive(ownerCtx.ownerConvoView)) return false;
      if (ed.closest?.('[data-testid="conversation-view"]') !== ownerCtx.ownerConvoView) return false;
      if (submitBox.closest?.('[data-testid="conversation-view"]') !== ownerCtx.ownerConvoView) return false;
      if (
        ownerCtx.entry?.respEl &&
        ownerCtx.entry.respEl.closest?.('[data-testid="conversation-view"]') !== ownerCtx.ownerConvoView
      ) {
        return false;
      }
    }
    if (ownerCtx?.ownerCid) {
      const targetView = ed.closest?.('[data-testid="conversation-view"]') || null;
      const targetCid = resolveElementConversationId(submitBox, targetView);
      if (targetCid && !sameCascadeId(targetCid, ownerCtx.ownerCid)) return false;
      if (targetView && isConversationViewInactive(targetView)) return false;
      const fgCid = foregroundConversationId(findHostReduxStore());
      if (fgCid && !sameCascadeId(fgCid, ownerCtx.ownerCid)) return false;
    }
    return true;
  }

  function fillCompactCommand(scopeEl, opts = null) {
    const requireScope = Boolean(opts?.requireScope || opts?.ownerConvoView || opts?.ownerCid || opts?.ownerEntry);
    const scopedBox = scopeEl?.closest?.('[data-testid="agent-input-box"]') || scopeEl;
    const card =
      scopeEl?.closest?.('.surface-composer-card') ||
      scopedBox?.querySelector?.('.surface-composer-card') ||
      scopeEl;
    const ed =
      ownedComposerChild(card, '[contenteditable="true"]') ||
      (!scopeEl && !requireScope && document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]'));
    const notify = (payload) => {
      try {
        opts?.onResult?.(payload);
      } catch {}
    };
    if (!ed || !ed.isConnected) {
      notify({ ok: false, reason: 'no_editor' });
      return false;
    }
    const submitBox = scopedBox?.closest?.('[data-testid="agent-input-box"]') || scopedBox || card;
    const ownerCtx = requireScope
      ? {
          ownerConvoView: opts?.ownerConvoView || null,
          ownerCid: opts?.ownerCid || '',
          entry: opts?.ownerEntry || null,
        }
      : null;
    if (ownerCtx && !isCompactTargetStillOwned(ownerCtx, ed, submitBox)) {
      notify({ ok: false, reason: 'no_editor' });
      return false;
    }
    let op = null;
    try {
      const ui = uiText(getLang());
      const hasCustomOverride = typeof opts?.customPrompt === 'string';
      const forceSlashToken = Boolean(opts?.forceSlashToken || hasCustomOverride);
      const autoSubmit = Boolean(opts?.autoSubmit);

      if ((hasCustomOverride || autoSubmit) && runtime.cfg?.compactEnhance === false) {
        notify({ ok: false, reason: 'cancelled' });
        return false;
      }

      // AI-tailored preset mode: insert plain-text prompt WITHOUT /compact slash token (never auto-sends).
      if (!forceSlashToken && runtime.cfg?.compactEnhance !== false && runtime.cfg?.compactPreset === 'ai') {
        const aiText = resolveCompactPresetText(ui);
        if (!aiText) return false;
        const curNorm = normalizeComposerWhitespace(getNonIconText(ed));
        if (curNorm && curNorm === normalizeComposerWhitespace(aiText)) {
          ed.focus();
          return true;
        }
        const aiDocState = inspectComposerDocument(ed);
        const slashState = classifyComposerSlashState(ed);
        const isKnownPlainAiDirective =
          !aiDocState.isComposing &&
          !aiDocState.hasExtraNodes &&
          aiDocState.slashCount === 0 &&
          (getKnownAiCompactDirectiveTexts().has(curNorm) ||
            isEditorRecentCompactPlan(ed, curNorm, { hasCompactChip: false }));
        if (slashState.state === 'draft' && !isKnownPlainAiDirective) {
          try {
            ed.focus?.();
          } catch {}
          return false;
        }
        if (slashState.state !== 'empty') {
          clearComposerEditor(ed);
        }
        const insertedAi = insertPlainTextIntoComposer(ed, aiText);
        if (insertedAi) {
          rememberFilledCompactPlan(ed, aiText, { hasCompactChip: false, convoId: ownerCtx?.ownerCid || '' });
        }
        return insertedAi;
      }

      const requireCompactEnhance = Boolean(hasCustomOverride || autoSubmit || opts?.ownerEntry);
      op = createCompactOp(ed, opts?.ownerEntry || null, opts?.onResult, { requireCompactEnhance });
      const presetText = hasCustomOverride ? normalizeCompactPlanPrompt(opts.customPrompt) : resolveCompactPresetText(ui);
      const normPresetText = normalizeComposerWhitespace(presetText);
      const convoIsRunning = Boolean(hasActiveComposerRunning(scopedBox) || resolveCardConvoData(card)?.isRunning);
      if (autoSubmit && convoIsRunning) {
        op.finish({ ok: false, reason: 'busy' });
        return false;
      }

      const guardAlive = () => {
        if (op.settled) return false;
        if (runtime.destroyed || (op.requireCompactEnhance && runtime.cfg?.compactEnhance === false)) {
          op.cancel('cancelled');
          return false;
        }
        if (op.ownerEntry && !mountedCompactPlanEntries.has(op.ownerEntry)) {
          op.cancel('cancelled');
          return false;
        }
        if (!ed.isConnected || (ownerCtx && !isCompactTargetStillOwned(ownerCtx, ed, submitBox))) {
          op.finish({ ok: false, reason: 'detached' });
          return false;
        }
        return true;
      };

      const recordFilledPlanIfPresent = () => {
        if (presetText) {
          rememberFilledCompactPlan(ed, presetText, { hasCompactChip: true, convoId: ownerCtx?.ownerCid || '' });
        }
      };

      const finishAfterInsert = () => {
        if (!guardAlive()) return;
        if (!autoSubmit) {
          recordFilledPlanIfPresent();
          op.finish({ ok: true, action: 'filled' });
          return;
        }
        const submitDelays = [70, 70, 80, 90, 100, 110, 120];
        let sIdx = 0;
        const trySubmit = () => {
          if (!guardAlive()) return;
          if (hasActiveComposerRunning(submitBox) || resolveCardConvoData(card)?.isRunning) {
            op.finish({ ok: false, reason: 'busy' });
            return;
          }
          const check = verifyCompactReadyForSubmit(ed, submitBox, normPresetText);
          if (check.status === 'draft_changed') {
            op.finish({ ok: false, reason: 'draft_changed' });
            return;
          }
          const sendBtn = submitBox?.querySelector?.('button[data-testid="send-button"]') || null;
          if (check.status === 'ready' && isVisibleEnabledButton(sendBtn)) {
            if (!guardAlive()) return;
            try {
              sendBtn.click();
              recentFilledCompactByEditor.delete(ed);
              op.finish({ ok: true, action: 'sent' });
              return;
            } catch {}
          }
          if (sIdx < submitDelays.length) {
            op.scheduleTimeout(trySubmit, submitDelays[sIdx++]);
          } else if (check.status === 'ready') {
            recordFilledPlanIfPresent();
            op.finish({ ok: false, reason: 'send_fallback' });
          } else {
            op.finish({ ok: false, reason: 'insert_failed' });
          }
        };
        op.scheduleTimeout(trySubmit, submitDelays[sIdx++]);
      };

      const docState = inspectComposerDocument(ed);
      const slashState = classifyComposerSlashState(ed);
      const curNorm = normalizeComposerWhitespace(getNonIconText(ed));
      const existingChip = findStandaloneCompactChip(ed);
      const knownPresets = getKnownCompactPresetTexts();
      const hasOnlyCompactSlash =
        !docState.isComposing &&
        !docState.hasExtraNodes &&
        docState.slashCount === 1 &&
        docState.slashCmd === 'compact' &&
        docState.slashAtStart;
      const isKnownPlainAiDirective =
        !docState.isComposing &&
        !docState.hasExtraNodes &&
        docState.slashCount === 0 &&
        (getKnownAiCompactDirectiveTexts().has(curNorm) ||
          isEditorRecentCompactPlan(ed, curNorm, { hasCompactChip: false }));
      const isKnownCompactText =
        isKnownPlainAiDirective ||
        (hasOnlyCompactSlash &&
          (knownPresets.has(docState.bodyText) ||
            isEditorRecentCompactPlan(ed, docState.bodyText, { hasCompactChip: true })));
      const alreadyHasSamePlan =
        hasOnlyCompactSlash &&
        Boolean(normPresetText) &&
        docState.bodyText === normPresetText &&
        !hasComposerExternalAttachments(submitBox, ed) &&
        (!docState.hasLexical || docState.domFullText === '' || (docState.domDecoratorCount === 1 && docState.domBodyText === normPresetText));

      if (alreadyHasSamePlan) {
        ed.focus();
        finishAfterInsert();
        return true;
      }
      if (existingChip && (!forceSlashToken || !slashState.hasPreset)) {
        ed.focus();
        if (presetText) {
          if (insertCompactPresetAfterChip(ed, card, presetText)) {
            finishAfterInsert();
          } else {
            op.finish({ ok: false, reason: 'insert_failed' });
          }
        } else {
          syncCompactGuideHint(card, ui);
          finishAfterInsert();
        }
        return true;
      }
      if (!forceSlashToken && slashState.state === 'standalone_slash' && slashState.cmd === 'compact') {
        ed.focus();
        if (presetText && !slashState.hasPreset) {
          if (insertCompactPresetAfterChip(ed, card, presetText)) {
            finishAfterInsert();
          } else {
            op.finish({ ok: false, reason: 'insert_failed' });
          }
        } else {
          syncCompactGuideHint(card, ui);
          finishAfterInsert();
        }
        return true;
      }
      if (slashState.state === 'draft' && !isKnownCompactText) {
        try {
          ed.focus?.();
        } catch {}
        op.finish({ ok: false, reason: 'draft' });
        return false;
      }
      if (!clearComposerAndInsertSlashCommand(ed, '/compact')) {
        try {
          ed.focus?.();
        } catch {}
        op.finish({ ok: false, reason: 'insert_failed' });
        return false;
      }
      const delays = [60, 100, 140, 200, 250];
      let step = 0;
      const schedulePresetOrHint = () => {
        if (!guardAlive()) return;
        if (!presetText) {
          const refreshHint = () => {
            if (!runtime.destroyed && runtime.cfg?.compactEnhance !== false && ed.isConnected) {
              syncCompactGuideHint(card, uiText(getLang()));
            }
          };
          // Schedule passive guide-hint refreshes outside op handles so op.finish() does not cancel them.
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(refreshHint);
          setTimeout(refreshHint, 40);
          finishAfterInsert();
          return;
        }
        const presetDelays = [40, 80, 140, 220];
        let pStep = 0;
        const tryInsertPreset = () => {
          if (!guardAlive()) return;
          if (insertCompactPresetAfterChip(ed, card, presetText)) {
            finishAfterInsert();
            return;
          }
          if (pStep < presetDelays.length) {
            op.scheduleTimeout(tryInsertPreset, presetDelays[pStep++]);
          } else {
            op.finish({ ok: false, reason: 'insert_failed' });
          }
        };
        op.scheduleTimeout(tryInsertPreset, presetDelays[pStep++]);
      };
      const runAttempt = () => {
        if (!guardAlive()) return;
        if (tryAutoSelectCompactMenu(ed)) {
          schedulePresetOrHint();
          return;
        }
        if (step < delays.length) {
          op.scheduleTimeout(runAttempt, delays[step++]);
        } else {
          op.finish({ ok: false, reason: 'menu_timeout' });
        }
      };
      op.scheduleTimeout(runAttempt, delays[step++]);
      return true;
    } catch {
      if (op && !op.settled) op.finish({ ok: false, reason: 'error' });
      else notify({ ok: false, reason: 'error' });
      return false;
    }
  }

  // ── AI Custom Compaction Plan Card (compact-prompt fenced blocks) ───────
  const COMPACT_PLAN_CARD_CLS = 'ag-cs-compact-plan-card';
  const COMPACT_PLAN_HIDDEN_CLS = 'ag-cs-compact-plan-src-hidden';
  const COMPACT_PLAN_SRC_ATTR = 'data-ag-cs-compact-plan-src';
  const compactPlanByPre = new WeakMap();
  const mountedCompactPlanEntries = new Set();

  function extractCompactPlanSource(pre) {
    if (!pre || !pre.isConnected) return null;
    let isCompactPlan = false;
    let rawText = '';
    const surf = pre.querySelector?.('.md-code-surface');
    if (surf) {
      const header = surf.firstElementChild;
      const langLabel = header?.firstElementChild;
      const langText = String(langLabel?.textContent || '').trim().toLowerCase();
      if (langText === 'compact-prompt') {
        isCompactPlan = true;
        const lineNodes = pre.querySelectorAll?.('.code-block .line-content');
        if (lineNodes && lineNodes.length) {
          rawText = Array.from(lineNodes, (n) => n.textContent || '').join('\n');
        } else {
          const bodyEl = surf.children?.[1];
          rawText = bodyEl?.textContent || '';
        }
      }
    }
    if (!isCompactPlan) {
      const code = pre.querySelector?.('code');
      const cls = String(code?.className || '');
      const dataLang = String(pre.getAttribute?.('data-language') || code?.getAttribute?.('data-language') || '').trim().toLowerCase();
      if (/(?:^|\s)language-compact-prompt(?:\s|$)/i.test(cls) || dataLang === 'compact-prompt') {
        isCompactPlan = true;
        rawText = code?.textContent || pre.textContent || '';
      }
    }
    if (!isCompactPlan) return null;
    const normalized = normalizeCompactPlanPrompt(rawText);
    return normalized.length >= 8 ? normalized : null;
  }

  function removeCompactPlanEntry(entry) {
    if (!entry) return;
    mountedCompactPlanEntries.delete(entry);
    try {
      entry.activeOp?.cancel?.('cancelled');
    } catch {}
    entry.activeOp = null;
    try {
      entry.pre?.removeAttribute?.(COMPACT_PLAN_SRC_ATTR);
      entry.pre?.classList?.remove?.(COMPACT_PLAN_HIDDEN_CLS);
    } catch {}
    try {
      if (entry.pre) compactPlanByPre.delete(entry.pre);
    } catch {}
    try {
      entry.cardEl?.remove?.();
    } catch {}
  }

  function teardownCompactPlanCards() {
    cancelAllCompactOps('cancelled', { enhancedOnly: !runtime.destroyed });
    for (const entry of Array.from(mountedCompactPlanEntries)) {
      removeCompactPlanEntry(entry);
    }
    try {
      document.querySelectorAll(`.${COMPACT_PLAN_CARD_CLS}`).forEach((el) => el.remove());
      document.querySelectorAll(`[${COMPACT_PLAN_SRC_ATTR}]`).forEach((el) => {
        el.removeAttribute(COMPACT_PLAN_SRC_ATTR);
        el.classList?.remove?.(COMPACT_PLAN_HIDDEN_CLS);
      });
      document.querySelectorAll(`.${COMPACT_PLAN_HIDDEN_CLS}`).forEach((el) => el.classList?.remove?.(COMPACT_PLAN_HIDDEN_CLS));
    } catch {}
  }

  function updateCompactPlanCardTexts(entry, ui) {
    if (!entry) return;
    const title = ui?.compactPlanTitle || 'Custom Compaction Plan';
    const unit = ui?.compactPlanCharsUnit || 'chars';
    const resetLabel = ui?.compactPlanReset || 'Reset';
    const fillLabel = ui?.compactPlanFillBtn || 'Fill Only';
    const runLabel = ui?.compactPlanRunBtn || 'Compact with Plan';
    if (entry.titleEl.textContent !== title) entry.titleEl.textContent = title;
    const charLen = String(entry.textarea.value || '').trim().length;
    const countText = `${charLen} ${unit}`;
    if (entry.countEl.textContent !== countText) entry.countEl.textContent = countText;
    if (entry.resetBtn.textContent !== resetLabel) entry.resetBtn.textContent = resetLabel;
    entry.resetBtn.hidden = !entry.dirty;
    if (entry.fillBtn.textContent !== fillLabel) entry.fillBtn.textContent = fillLabel;
    if (entry.runBtn.textContent !== runLabel) entry.runBtn.textContent = runLabel;
  }

  function mountCompactPlanCard(respEl, pre, srcText) {
    const ui = uiText(getLang());
    const cardEl = document.createElement('div');
    cardEl.className = COMPACT_PLAN_CARD_CLS;
    cardEl.setAttribute('data-ag-cs-i18n-ignore', '1');

    const head = document.createElement('div');
    head.className = 'ag-cs-compact-plan-head';
    const headLeft = document.createElement('div');
    headLeft.className = 'ag-cs-compact-plan-title-wrap';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'ag-cs-compact-plan-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9Z"/><path d="M19 3v3"/><path d="M17.5 4.5h3"/></svg>';
    const titleEl = document.createElement('span');
    titleEl.className = 'ag-cs-compact-plan-title';
    const countEl = document.createElement('span');
    countEl.className = 'ag-cs-compact-plan-count';
    headLeft.appendChild(iconSpan);
    headLeft.appendChild(titleEl);
    headLeft.appendChild(countEl);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ag-cs-compact-plan-reset';
    resetBtn.hidden = true;
    head.appendChild(headLeft);
    head.appendChild(resetBtn);

    const textarea = document.createElement('textarea');
    textarea.className = 'ag-cs-compact-plan-input';
    textarea.rows = 4;
    textarea.value = srcText;

    const foot = document.createElement('div');
    foot.className = 'ag-cs-compact-plan-foot';
    const statusEl = document.createElement('span');
    statusEl.className = 'ag-cs-compact-plan-status';
    const actions = document.createElement('div');
    actions.className = 'ag-cs-compact-plan-actions';
    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'ag-cs-compact-plan-btn is-secondary';
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'ag-cs-compact-plan-btn is-primary';
    actions.appendChild(fillBtn);
    actions.appendChild(runBtn);
    foot.appendChild(statusEl);
    foot.appendChild(actions);

    cardEl.appendChild(head);
    cardEl.appendChild(textarea);
    cardEl.appendChild(foot);

    const initialConvoView = respEl.closest?.('[data-testid="conversation-view"]') || null;
    const initialCid = resolveElementConversationId(respEl, initialConvoView);

    const entry = {
      pre,
      respEl,
      cardEl,
      titleEl,
      countEl,
      resetBtn,
      textarea,
      statusEl,
      fillBtn,
      runBtn,
      ownerConvoView: initialConvoView,
      ownerCid: initialCid,
      activeOp: null,
      lastSrcText: srcText,
      dirty: false,
      inFlight: false,
    };

    const setStatus = (msg, tone = '') => {
      statusEl.textContent = msg || '';
      if (tone) statusEl.setAttribute('data-tone', tone);
      else statusEl.removeAttribute('data-tone');
    };

    textarea.addEventListener('input', () => {
      entry.dirty = normalizeCompactPlanPrompt(textarea.value) !== entry.lastSrcText;
      updateCompactPlanCardTexts(entry, uiText(getLang()));
      if (statusEl.textContent) setStatus('');
    });

    resetBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      textarea.value = entry.lastSrcText;
      entry.dirty = false;
      setStatus('');
      updateCompactPlanCardTexts(entry, uiText(getLang()));
    });

    const triggerAction = (autoSubmit) => {
      if (entry.inFlight || runtime.destroyed || runtime.cfg?.compactEnhance === false) return;
      const curUi = uiText(getLang());
      const promptText = normalizeCompactPlanPrompt(textarea.value);
      if (!promptText) {
        setStatus(curUi.compactPlanStatusEmpty || 'Enter a compaction prompt first', 'warn');
        textarea.focus?.();
        return;
      }

      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        entry.inFlight = false;
        fillBtn.disabled = false;
        runBtn.disabled = false;
        const latestUi = uiText(getLang());
        if (res?.ok && res.action === 'sent') {
          setStatus(latestUi.compactPlanStatusSent || 'Compaction started', 'ok');
        } else if (res?.ok) {
          setStatus(latestUi.compactPlanStatusFilled || 'Filled /compact — press Enter to compact', 'ok');
        } else if (res?.reason === 'busy') {
          setStatus(latestUi.compactPlanStatusBusy || 'Conversation is busy — wait for it to finish', 'warn');
        } else if (res?.reason === 'draft') {
          setStatus(latestUi.compactPlanStatusDraft || 'Composer has an unsaved draft — clear it first', 'warn');
        } else if (res?.reason === 'draft_changed') {
          setStatus(
            latestUi.compactPlanStatusDraftChanged || 'Composer changed — auto-send cancelled to keep your draft',
            'warn'
          );
        } else if (res?.reason === 'send_fallback') {
          setStatus(latestUi.compactPlanStatusFallback || 'Filled /compact — press Enter to send', 'warn');
        } else if (res?.reason === 'no_editor') {
          setStatus(latestUi.compactPlanStatusNoEditor || 'Composer not found for this conversation', 'warn');
        } else if (res?.reason === 'menu_timeout') {
          setStatus(
            latestUi.compactPlanStatusMenuTimeout || 'Could not select /compact command — type /compact manually',
            'warn'
          );
        } else if (res?.reason === 'detached') {
          setStatus(
            latestUi.compactPlanStatusDetached || 'Composer detached or switched — please try again',
            'warn'
          );
        } else if (res?.reason === 'cancelled') {
          setStatus(latestUi.compactPlanStatusCancelled || 'Compaction cancelled', 'muted');
        } else {
          setStatus(
            latestUi.compactPlanStatusFailed || 'Could not fill compaction plan — try again or type /compact',
            'warn'
          );
        }
      };

      if (!respEl.isConnected || !cardEl.isConnected) {
        done({ ok: false, reason: 'detached' });
        return;
      }

      const liveConvoView = respEl.closest?.('[data-testid="conversation-view"]') || null;
      if (entry.ownerConvoView && liveConvoView && liveConvoView !== entry.ownerConvoView) {
        done({ ok: false, reason: 'no_editor' });
        return;
      }
      const ownerConvoView = entry.ownerConvoView || liveConvoView;
      const liveCid = resolveElementConversationId(respEl, ownerConvoView);
      if (entry.ownerCid && liveCid && !sameCascadeId(entry.ownerCid, liveCid)) {
        done({ ok: false, reason: 'no_editor' });
        return;
      }
      const ownerCid = entry.ownerCid || liveCid;
      if (!entry.ownerCid && ownerCid) entry.ownerCid = ownerCid;

      let targetScope = null;
      if (ownerConvoView) {
        if (!isConversationViewInactive(ownerConvoView)) {
          const scopedBox = findScopedComposerBoxInView(ownerConvoView);
          targetScope = scopedBox?.querySelector?.('.surface-composer-card') || scopedBox || null;
        }
      } else if (ownerCid) {
        const matched = findPrimaryComposerTarget(null, ownerCid);
        targetScope = matched.card || matched.ed?.closest?.('[data-testid="agent-input-box"]') || null;
      } else if (!document.querySelector('[data-testid="conversation-view"]')) {
        const unownedBox = Array.from(document.querySelectorAll('[data-testid="agent-input-box"]') || []).find(
          (b) => !b.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"], [data-testid="conversation-view"]')
        );
        targetScope = unownedBox?.querySelector?.('.surface-composer-card') || unownedBox || null;
      }

      if (!targetScope) {
        done({ ok: false, reason: 'no_editor' });
        return;
      }

      entry.inFlight = true;
      fillBtn.disabled = true;
      runBtn.disabled = true;
      setStatus(curUi.compactPlanStatusWorking || 'Preparing /compact…', 'muted');

      const started = fillCompactCommand(targetScope, {
        customPrompt: promptText,
        forceSlashToken: true,
        autoSubmit,
        requireScope: true,
        ownerConvoView,
        ownerCid,
        ownerEntry: entry,
        onResult: done,
      });
      if (!started && !settled) {
        done({ ok: false, reason: 'failed' });
      }
    };

    fillBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerAction(false);
    });
    runBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerAction(true);
    });

    updateCompactPlanCardTexts(entry, ui);
    respEl.appendChild(cardEl);
    pre.setAttribute(COMPACT_PLAN_SRC_ATTR, '1');
    pre.classList?.add?.(COMPACT_PLAN_HIDDEN_CLS);
    compactPlanByPre.set(pre, entry);
    mountedCompactPlanEntries.add(entry);
    return entry;
  }

  function syncCompactPlanCards() {
    if (runtime.destroyed) return;
    if (runtime.cfg?.compactEnhance === false) {
      if (mountedCompactPlanEntries.size > 0 || hasActiveEnhancedCompactOp()) teardownCompactPlanCards();
      return;
    }

    // Prune detached or stale entries first
    for (const entry of Array.from(mountedCompactPlanEntries)) {
      if (!entry.pre?.isConnected || !entry.respEl?.isConnected || !entry.cardEl?.isConnected) {
        removeCompactPlanEntry(entry);
      }
    }

    const respNodes = document.querySelectorAll('[data-testid="planner-response-text"]');
    if (!respNodes || !respNodes.length) return;
    const ui = uiText(getLang());
    const lastRespByView = new Map();
    for (const respEl of respNodes) {
      const view = respEl.closest?.('[data-testid="conversation-view"]') || document.body;
      lastRespByView.set(view, respEl);
    }

    for (const respEl of respNodes) {
      const pres = respEl.querySelectorAll?.('pre');
      if (!pres || !pres.length) continue;
      const view = respEl.closest?.('[data-testid="conversation-view"]') || document.body;
      const isLastStreaming = lastRespByView.get(view) === respEl && hasActiveComposerRunning(view);
      for (const pre of pres) {
        const srcText = extractCompactPlanSource(pre);
        const existing = compactPlanByPre.get(pre);
        if (!srcText) {
          if (existing) removeCompactPlanEntry(existing);
          continue;
        }
        if (isLastStreaming) {
          // Wait until Gemini finishes streaming this response before upgrading the code block
          continue;
        }
        if (existing) {
          if (existing.lastSrcText !== srcText) {
            existing.lastSrcText = srcText;
            if (!existing.dirty) existing.textarea.value = srcText;
          }
          if (pre.getAttribute(COMPACT_PLAN_SRC_ATTR) !== '1') pre.setAttribute(COMPACT_PLAN_SRC_ATTR, '1');
          pre.classList?.add?.(COMPACT_PLAN_HIDDEN_CLS);
          updateCompactPlanCardTexts(existing, ui);
        } else {
          mountCompactPlanCard(respEl, pre, srcText);
        }
      }
    }
  }

  return {
    MAX_ACTIVE_TRAJ_CACHE, MAX_SUBAGENT_TRAJ_CACHE, activeTrajCache, subagentTrajCache,
    pruneMapCache, knownModelMaxCtx, expandedHudGroups, normalizeModelCtxKey,
    getKnownMaxContextForCard, createEmptyConvoData, resolveCardConvoData, closeContextPopover,
    formatCompactK, escapeHtml, getCurrentModelLabel, clearQuotaFeedback, setQuotaFeedback,
    getQuotaManualCooldown, formatQuotaCooldownWait, syncPassiveQuotaCache, resetQuotaSnapshotState, fmtBucketResetCompact,
    nativeRingTrigger, nativeTriggerExpanded, cancelNativeQuotaRefresh, refreshQuotaManually, resolveEffectiveRingMode, isQuotaRingMode, getRingTelemetryForCard,
    teardownCompactGuideHints, syncCompactGuideHint, fillBtwCommand, findHostReduxStore,
    findVisibleConversationView, foregroundConversationId, resolveActiveConversationIdForHost, getSideQuestionsState,
    cancelSideQuestionRestore, openSideQuestion, fillCompactCommand,
    syncCompactPlanCards, teardownCompactPlanCards,
    get cachedQuotaData() { return cachedQuotaData; },
    set cachedQuotaData(value) { cachedQuotaData = value; },
    get quotaFetchPromise() { return quotaFetchPromise; },
    set quotaFetchPromise(value) { quotaFetchPromise = value; },
    get lastManualQuotaRefreshAt() { return lastManualQuotaRefreshAt; },
    set lastManualQuotaRefreshAt(value) { lastManualQuotaRefreshAt = value; },
    get activeQuotaSnapshot() { return activeQuotaSnapshot; },
    set activeQuotaSnapshot(value) { activeQuotaSnapshot = value; },
    get manualQuotaSnapshot() { return activeQuotaSnapshot && activeQuotaSnapshot.origin === 'manual' ? activeQuotaSnapshot : null; },
    set manualQuotaSnapshot(value) { activeQuotaSnapshot = value; },
    get quotaCacheSource() { return quotaCacheSource; },
    set quotaCacheSource(value) { quotaCacheSource = value; },
    get quotaCacheUpdatedAt() { return quotaCacheUpdatedAt; },
    set quotaCacheUpdatedAt(value) { quotaCacheUpdatedAt = value; },
    get quotaPassiveSig() { return quotaPassiveSig; },
    set quotaPassiveSig(value) { quotaPassiveSig = value; },
    get quotaFeedback() { return quotaFeedback; },
    get openPopover() { return openPopover; },
    set openPopover(value) { openPopover = value; },
    get openPopoverAnchor() { return openPopoverAnchor; },
    set openPopoverAnchor(value) { openPopoverAnchor = value; },
    get quotaTip() { return quotaTip; },
    set quotaTip(value) { quotaTip = value; },
    get quotaTipOwner() { return quotaTipOwner; },
    set quotaTipOwner(value) { quotaTipOwner = value; },
    get openPopoverCascadeId() { return openPopoverCascadeId; },
    set openPopoverCascadeId(value) { openPopoverCascadeId = value; },
    get activeHudTab() { return activeHudTab; },
    set activeHudTab(value) { activeHudTab = value; },
    get compactGuideHintsMounted() { return compactGuideHintsMounted; },
    get cachedHostReduxStore() { return cachedHostReduxStore; },
    set cachedHostReduxStore(value) { cachedHostReduxStore = value; },
    get cachedHostReduxRootEl() { return cachedHostReduxRootEl; },
    set cachedHostReduxRootEl(value) { cachedHostReduxRootEl = value; },
    get cachedHostReduxProviderFiber() { return cachedHostReduxProviderFiber; },
    set cachedHostReduxProviderFiber(value) { cachedHostReduxProviderFiber = value; },
    get sideQuestionRestoreActive() { return sideQuestionRestoreActive; },
    get internalSideQuestionClick() { return internalSideQuestionClick; },
  };
});
