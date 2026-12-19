import { cdp, lifecycle } from './shared.mjs';

function readHostScopedPorts(cdpClient = cdp, lifecycleApi = lifecycle) {
  try {
    const hostKind = typeof lifecycleApi?.detectCurrentHostKind === 'function'
      ? lifecycleApi.detectCurrentHostKind()
      : 'unknown';
    if (hostKind === 'desktop' || hostKind === 'ide') {
      return cdpClient.readActivePorts({ hostKind });
    }
  } catch {}
  return cdpClient.readActivePorts();
}

async function openUsageMonitorPaneInHost() {
  const ports = readHostScopedPorts(cdp);
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdp.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl) continue;
      let sess = null;
      try {
        sess = await cdp.CdpSession.connect(p.webSocketDebuggerUrl);
        const res = await sess.evaluate(
          '(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.openUsageMonitorPane === "function") ? api.openUsageMonitorPane({ forceSwitch: true }) : { ok: false, status: "not_injected" }; })()',
          false
        );
        if (res && res.ok) return res;
        if (res) lastResult = res;
      } catch {
        // try next target
      } finally {
        sess?.close();
      }
    }
  }
  return lastResult;
}

async function showScriptOutputInHostChat(data) {
  const payload = {
    name: String(data?.name || 'Script Output').slice(0, 120),
    ok: Boolean(data?.ok),
    exitCode: Number.isFinite(Number(data?.exitCode)) ? Number(data.exitCode) : 0,
    durationMs: Math.max(0, Number(data?.durationMs || 0) || 0),
    combined: String(data?.combined || '').slice(0, 48000),
  };
  const ports = readHostScopedPorts(cdp);
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdp.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdp.isAntigravityPageTarget(p)) continue;
      let sess = null;
      try {
        sess = await cdp.CdpSession.connect(p.webSocketDebuggerUrl);
        const expr = `(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.showScriptOutputInChat === "function") ? api.showScriptOutputInChat(${JSON.stringify(payload)}) : { ok: false, status: "not_injected" }; })()`;
        const res = await sess.evaluate(expr, false);
        if (res && res.ok) return res;
        if (res) lastResult = res;
      } catch {
        // try next window
      } finally {
        sess?.close();
      }
    }
  }
  return lastResult;
}

async function collectSortedCdpCandidates(cdpClient = cdp, preferredConversationId = '') {
  const reqId = String(preferredConversationId || '').trim();
  const ports = readHostScopedPorts(cdpClient);
  const all = [];
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdpClient.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdpClient.isAntigravityPageTarget(p)) continue;
      const urlMatch = reqId && String(p.url || '').includes(reqId) ? 1 : 0;
      all.push({ port, page: p, urlMatch });
    }
  }
  all.sort((a, b) => b.urlMatch - a.urlMatch);
  return all;
}

const SIDE_QUESTIONS_CACHE_TTL_MS = 1500;
const sideQuestionsCache = new Map();
const sideQuestionsInFlight = new Map();
let sideQuestionsCacheGen = 0;
const sideQuestionsConvoGen = new Map();

function bumpConvoGen(reqId) {
  const next = (sideQuestionsConvoGen.get(reqId) || 0) + 1;
  if (sideQuestionsConvoGen.size >= 64 && !sideQuestionsConvoGen.has(reqId)) {
    sideQuestionsConvoGen.clear();
  }
  sideQuestionsConvoGen.set(reqId, next);
  return next;
}

function getConvoGen(reqId) {
  return sideQuestionsConvoGen.get(reqId) || 0;
}

function invalidateSideQuestionsCache(conversationId = '') {
  const reqId = String(conversationId || '').trim();
  if (!reqId) {
    sideQuestionsCacheGen += 1;
    sideQuestionsConvoGen.clear();
    sideQuestionsCache.clear();
    sideQuestionsInFlight.clear();
    return;
  }
  bumpConvoGen(reqId);
  bumpConvoGen('');
  sideQuestionsCache.delete(reqId);
  sideQuestionsInFlight.delete(reqId);
  sideQuestionsCache.delete('');
  sideQuestionsInFlight.delete('');
}

function clearSideQuestionsCache() {
  invalidateSideQuestionsCache('');
}

async function queryHostSideQuestionsUncached(reqId, cdpClient) {
  const candidates = await collectSortedCdpCandidates(cdpClient, reqId);
  const fallback = { ok: false, conversationId: reqId, items: [] };
  for (const { page: p } of candidates) {
    let sess = null;
    try {
      sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
      // With no requested ID, side-question count and CDP enumeration order
      // say nothing about which host window the user is viewing.
      const requireFocus = !reqId && candidates.length > 1;
      const expr = `(() => { if (${requireFocus} && !document.hasFocus()) return null; const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.getSideQuestionsState === "function") ? api.getSideQuestionsState(${JSON.stringify(reqId)}) : null; })()`;
      const res = await sess.evaluate(expr, false);
      if (res?.ok && res.owned !== false &&
          (reqId ? res.conversationId === reqId : res.conversationId || res.unbound === true)) return res;
    } catch {
      // try next target
    } finally {
      sess?.close();
    }
  }
  return fallback;
}

async function queryHostSideQuestions(
  preferredConversationId = '',
  {
    cdpClient = cdp,
    cacheTtlMs = SIDE_QUESTIONS_CACHE_TTL_MS,
    forceRefresh = false,
    cacheVersion = '',
    onCacheHit = null,
    useCache: useCacheOpt,
  } = {}
) {
  const reqId = String(preferredConversationId || '').trim();
  const version = String(cacheVersion || '');
  const useCache = (useCacheOpt === undefined ? cdpClient === cdp : Boolean(useCacheOpt)) && Number(cacheTtlMs) > 0;
  if (!useCache) {
    return queryHostSideQuestionsUncached(reqId, cdpClient);
  }
  const now = Date.now();
  if (!forceRefresh) {
    const cached = sideQuestionsCache.get(reqId);
    if (reqId && cached && now < cached.expiresAt && (!version || cached.version === version)) {
      if (typeof onCacheHit === 'function') onCacheHit();
      return cached.value;
    }
    const pending = sideQuestionsInFlight.get(reqId);
    if (pending && (!version || pending.version === version)) {
      if (typeof onCacheHit === 'function') onCacheHit();
      return pending.promise;
    }
  } else {
    bumpConvoGen(reqId);
    if (reqId) sideQuestionsCache.delete(reqId);
    sideQuestionsInFlight.delete(reqId);
  }
  const globalGen = sideQuestionsCacheGen;
  const convoGen = bumpConvoGen(reqId);
  const entry = { version, promise: null, convoGen };
  const job = queryHostSideQuestionsUncached(reqId, cdpClient)
    .then((res) => {
      if (
        reqId &&
        globalGen === sideQuestionsCacheGen &&
        convoGen === getConvoGen(reqId) &&
        sideQuestionsInFlight.get(reqId) === entry
      ) {
        if (sideQuestionsCache.size >= 24) sideQuestionsCache.clear();
        sideQuestionsCache.set(reqId, { value: res, expiresAt: Date.now() + Number(cacheTtlMs), version });
      }
      return res;
    })
    .finally(() => {
      if (sideQuestionsInFlight.get(reqId) === entry) {
        sideQuestionsInFlight.delete(reqId);
      }
    });
  entry.promise = job;
  sideQuestionsInFlight.set(reqId, entry);
  return job;
}

function shouldContinueSideQuestionSearch(res) {
  if (!res || res.ok) return false;
  const tag = String(res.reason || res.action || res.status || '').trim();
  return !tag || tag === 'conversation_not_found' || tag === 'not_injected' || tag === 'composer_not_found';
}

async function openSideQuestionInHost(data = {}, { cdpClient = cdp } = {}) {
  clearSideQuestionsCache();
  const hasExplicitIndex = data?.index !== undefined && data?.index !== null && data?.index !== '';
  const payload = {
    conversationId: String(data?.conversationId || '').trim(),
    cascadeId: String(data?.cascadeId || '').trim(),
    tabId: String(data?.tabId || '').trim(),
    index: hasExplicitIndex ? data.index : null,
    forceNew: Boolean(data?.forceNew),
  };
  const candidates = await collectSortedCdpCandidates(cdpClient, payload.conversationId);
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const { page: p } of candidates) {
    let sess = null;
    try {
      sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
      const expr = `(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.openSideQuestion === "function") ? api.openSideQuestion(${JSON.stringify(payload)}) : { ok: false, status: "not_injected" }; })()`;
      const res = await sess.evaluate(expr, false);
      if (res && res.ok) return res;
      if (res) {
        lastResult = res;
        if (!shouldContinueSideQuestionSearch(res)) return res;
      }
    } catch {
      // try next window
    } finally {
      sess?.close();
    }
  }
  return lastResult;
}

async function getLiveTasksCdpFallback(cdpClient = cdp) {
  const ports = readHostScopedPorts(cdpClient);
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdpClient.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdpClient.isAntigravityPageTarget(p)) continue;
      let sess = null;
      try {
        sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
        const snap = await sess.evaluate(
          `(() => {
            const title = (document.title || '').replace(/\\s*-\\s*Antigravity$/i, '').trim() || 'Antigravity';
            const stopButtons = document.querySelectorAll([
              '.surface-composer-card button[data-testid="input-cancel-button"]:not(:disabled)',
              '.surface-composer-card button[data-testid="stop-button"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="取消"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="Cancel"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="Stop"]:not(:disabled)',
            ].join(', '));
            const isRunning = Array.from(stopButtons).some(btn => btn.offsetParent !== null &&
              !btn.closest('[hidden], [aria-hidden="true"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]'));
            const activeId = location.pathname.split('/c/')[1]?.split('/')[0] || '';
            const rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]')).map((r, i) => {
              // As in the host's forked-title UI, read the title span, never the row's flattened
              // text (which joins sibling shortcut and age labels with no intervening whitespace).
              const label = r.querySelector('[data-testid="conversation-title"]') || r.querySelector('span.truncate');
              const timeLabel = r.querySelector('time')?.textContent.trim() || '';
              const spinning = Boolean(r.querySelector(
                '.animate-spin, [data-running="true"], svg.animate-spin, [data-testid="status-loading-spinner"], [data-agent-state-dot]'
              ));
              return {
                id: r.getAttribute('data-cascade-id') || 'dom_' + i,
                title: label?.textContent.trim() || 'Conversation',
                timeLabel,
                runState: spinning ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE',
                updateTime: null,
                subagentCount: 0,
              };
            });
            if (isRunning) {
              const matchesTitle = (r) => r.title === title && title !== 'Antigravity' && (!activeId || r.id.startsWith('dom_'));
              const activeRow = rows.find(r => r.id === activeId) ||
                rows.find(r => r.runState === 'RUN_STATE_RUNNING' && matchesTitle(r)) || rows.find(matchesTitle);
              if (activeRow) activeRow.runState = 'RUN_STATE_RUNNING';
              else rows.push({ id: activeId || 'active_window', title, runState: 'RUN_STATE_RUNNING', updateTime: new Date().toISOString(), subagentCount: 0 });
            }
            const running = rows.filter(r => r.runState === 'RUN_STATE_RUNNING');
            const recent = rows.filter(r => r.runState !== 'RUN_STATE_RUNNING').slice(0, 3);
            return { ok: true, available: true, source: 'cdp', running, recent, checkedAt: new Date().toISOString() };
          })()`,
          false
        );
        if (snap && snap.ok) return snap;
      } catch {
        // try next target
      } finally {
        sess?.close();
      }
    }
  }
  return { ok: true, available: false, source: 'none', running: [], recent: [], checkedAt: new Date().toISOString() };
}

export {
  SIDE_QUESTIONS_CACHE_TTL_MS,
  invalidateSideQuestionsCache,
  openUsageMonitorPaneInHost,
  showScriptOutputInHostChat,
  queryHostSideQuestions,
  openSideQuestionInHost,
  getLiveTasksCdpFallback,
};
