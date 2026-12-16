import { queryHostSideQuestions, invalidateSideQuestionsCache, getLiveTasksCdpFallback } from './cdp-bridge.mjs';
import { callConversationService, callLanguageServer, createHostReadCache, snapshotHostEnv, summaryCachePolicy } from './host-services.mjs';
import smartRename from '../../../src/smart-rename-core.js';

function extractShortBaseName(rawUri) {
  if (!rawUri || typeof rawUri !== 'string') return '';
  let clean = rawUri.trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  clean = clean.replace(/^file:\/+/i, '').replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const BOOKKEEPING_TOOLS = new Set(['update_steps', 'update_focus']);
const IGNORED_ACTIVITY_STEP_TYPES = new Set([
  'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE',
  'CORTEX_STEP_TYPE_CHECKPOINT',
  'CORTEX_STEP_TYPE_CONVERSATION_HISTORY',
  'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
  'CORTEX_STEP_TYPE_KNOWLEDGE_ARTIFACTS',
  'CORTEX_STEP_TYPE_USER_INPUT',
]);

function extractLiveTextSnippet(rawText, { preferTail = false, maxLen = 72 } = {}) {
  if (!rawText || typeof rawText !== 'string') return '';
  const cleanLine = (line) =>
    String(line || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^[#>*\-\d.\s]+/, '')
      .replace(/[*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const lines = rawText
    .split(/\r?\n/)
    .map(cleanLine)
    .filter((l) => l.length > 0);
  if (!lines.length) return '';
  const picked = preferTail ? lines[lines.length - 1] : lines[0];
  return picked.slice(0, maxLen);
}

function extractSingleStepActivity(step) {
  if (!step || typeof step !== 'object') return null;
  const type = String(step.type || '').toUpperCase();
  const status = String(step.status || '').toUpperCase();
  const waiting = status === 'CORTEX_STEP_STATUS_WAITING';
  const toolCall = step.metadata?.toolCall || step.generic?.toolCall || null;
  const toolName = String(toolCall?.name || '').trim().toLowerCase();
  const toolArgs = parseJsonSafe(toolCall?.argumentsJson) || {};
  const toolSummary = String(
    step.metadata?.toolSummary || step.runCommand?.toolSummary || toolArgs.toolSummary || ''
  ).trim();
  const startedAt = step.metadata?.createdAt || null;
  const isIgnored = IGNORED_ACTIVITY_STEP_TYPES.has(type) || BOOKKEEPING_TOOLS.has(toolName);

  let kind = 'running';
  let detail = toolSummary;
  let isToolStep = false;

  if (waiting) {
    kind = 'waiting';
  } else if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
    const pr = step.plannerResponse || {};
    const respText = String(pr.modifiedResponse || pr.response || '').trim();
    const thinkText = String(pr.thinking || '').trim();
    const hasResp = Boolean(respText);
    const hasThink = Boolean(thinkText);
    if (hasResp) {
      kind = 'responding';
      detail = extractLiveTextSnippet(respText, { preferTail: false });
    } else if (hasThink) {
      kind = 'thinking';
      detail = extractLiveTextSnippet(thinkText, { preferTail: true });
    } else if (status === 'CORTEX_STEP_STATUS_PENDING') {
      kind = 'waiting_ttft';
    } else {
      // Model is actively generating hidden/encrypted thinking or tool-call JSON
      kind = 'thinking';
    }
  } else if (type === 'CORTEX_STEP_TYPE_VIEW_FILE' || toolName === 'read_file' || toolName === 'view_file') {
    kind = 'reading_file';
    isToolStep = true;
    const file = extractShortBaseName(
      step.viewFile?.absolutePathUri || toolArgs.Path || toolArgs.AbsolutePath || ''
    );
    const startLine = Number(toolArgs.StartLine || (step.viewFile?.startLine != null ? Number(step.viewFile.startLine) + 1 : 0));
    const endLine = Number(toolArgs.EndLine || (step.viewFile?.endLine != null ? Number(step.viewFile.endLine) + 1 : 0));
    if (file) {
      detail = startLine > 0 && endLine >= startLine ? `${file}:${startLine}-${endLine}` : file;
    }
  } else if (
    type === 'CORTEX_STEP_TYPE_CODE_ACTION' ||
    toolName === 'edit_file' ||
    toolName === 'write_file' ||
    toolName === 'write_to_file' ||
    toolName === 'replace_file_content' ||
    toolName === 'multi_replace_file_content'
  ) {
    kind = 'editing_file';
    isToolStep = true;
    const file = extractShortBaseName(
      step.codeAction?.actionSpec?.editFile?.path?.absoluteUri ||
        step.codeAction?.actionSpec?.createFile?.path?.absoluteUri ||
        toolArgs.Path ||
        toolArgs.TargetFile ||
        ''
    );
    if (file) detail = file;
  } else if (type === 'CORTEX_STEP_TYPE_COMMAND_STATUS' || toolName === 'command_status') {
    kind = 'waiting_command';
    isToolStep = true;
    if (!detail) {
      const cmdLine = String(step.commandStatus?.commandLine || step.runCommand?.commandLine || toolArgs.CommandId || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cmdLine) detail = cmdLine.slice(0, 44);
    }
  } else if (type === 'CORTEX_STEP_TYPE_RUN_COMMAND' || toolName === 'run_command') {
    kind = 'running_command';
    isToolStep = true;
    if (!detail) {
      const cmdLine = String(step.runCommand?.commandLine || toolArgs.CommandLine || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cmdLine) detail = cmdLine.slice(0, 44);
    }
  } else if (
    type === 'CORTEX_STEP_TYPE_GREP_SEARCH' ||
    type === 'CORTEX_STEP_TYPE_FIND' ||
    type === 'CORTEX_STEP_TYPE_LIST_DIRECTORY' ||
    toolName === 'grep_search' ||
    toolName === 'find_by_name' ||
    toolName === 'list_dir'
  ) {
    kind = 'searching';
    isToolStep = true;
    if (!detail) {
      detail = String(toolArgs.Query || toolArgs.Pattern || extractShortBaseName(toolArgs.SearchPath || toolArgs.DirectoryPath || '') || '').slice(0, 40);
    }
  } else if (type === 'CORTEX_STEP_TYPE_SEARCH_WEB' || toolName === 'search_web' || toolName === 'read_url_content') {
    kind = 'web_search';
    isToolStep = true;
    if (!detail) detail = String(toolArgs.query || toolArgs.Url || '').slice(0, 40);
  } else if (
    type === 'CORTEX_STEP_TYPE_BROWSER_SUBAGENT' ||
    toolName === 'invoke_subagent' ||
    toolName === 'swarm' ||
    toolName === 'browser_subagent'
  ) {
    kind = 'subagent';
    isToolStep = true;
    if (!detail) detail = String(toolArgs.Role || toolArgs.name || toolArgs.TaskName || '').slice(0, 40);
  } else if (type === 'CORTEX_STEP_TYPE_MCP_TOOL' || toolName === 'call_mcp_tool') {
    kind = 'mcp_tool';
    isToolStep = true;
    if (!detail) detail = String(toolArgs.ToolName || toolArgs.ServerName || '').slice(0, 40);
  } else if (toolName === 'ask_question') {
    kind = 'waiting';
    isToolStep = true;
  } else if (toolName) {
    kind = 'tool';
    isToolStep = true;
    if (!detail) detail = toolName;
  }

  return {
    kind,
    detail: String(detail || '').slice(0, 72),
    toolName,
    status,
    waiting,
    startedAt,
    isToolStep,
    isBookkeeping: BOOKKEEPING_TOOLS.has(toolName),
    isIgnored,
  };
}

function classifyLiveStepActivity(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const ACTIVE_STATUSES = new Set([
    'CORTEX_STEP_STATUS_RUNNING',
    'CORTEX_STEP_STATUS_GENERATING',
    'CORTEX_STEP_STATUS_WAITING',
    'CORTEX_STEP_STATUS_PENDING',
  ]);

  const parsed = steps.map((s) => (s ? extractSingleStepActivity(s) : null));
  let targetIdx = -1;
  // 1. Prefer an active meaningful step (skipping bookkeeping / ephemeral / system steps)
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const info = parsed[i];
    if (info && !info.isIgnored && ACTIVE_STATUSES.has(info.status)) {
      targetIdx = i;
      break;
    }
  }
  const findLatestTurnFocus = (beforeIdx) => {
    for (let i = Math.min(beforeIdx, steps.length) - 1; i >= 0; i -= 1) {
      const st = steps[i];
      if (!st) continue;
      const tp = String(st.type || '').toUpperCase();
      if (tp === 'CORTEX_STEP_TYPE_USER_INPUT') break;
      const tc = st.metadata?.toolCall || st.generic?.toolCall || null;
      if (String(tc?.name || '').toLowerCase() === 'update_focus') {
        const args = parseJsonSafe(tc?.argumentsJson) || {};
        const f = String(args.focus || '').trim();
        if (f) return f.slice(0, 72);
      }
    }
    return '';
  };

  const hasCompletedToolInTurn = (beforeIdx) => {
    for (let i = beforeIdx - 1; i >= 0; i -= 1) {
      const tp = String(steps[i]?.type || '').toUpperCase();
      if (tp === 'CORTEX_STEP_TYPE_USER_INPUT') return false;
      const info = parsed[i];
      if (!info || info.isIgnored) continue;
      if (info.isToolStep) return true;
      if (tp === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') return false;
    }
    return false;
  };

  // 2. Otherwise the turn is still running between steps:
  // right after USER_INPUT -> waiting_ttft; after completed tools -> thinking (with active focus if any).
  if (targetIdx < 0) {
    const lastStep = [...steps].reverse().find(Boolean) || null;
    const lastTs = lastStep?.metadata?.completedAt || lastStep?.metadata?.createdAt || null;
    const postTool = hasCompletedToolInTurn(steps.length);
    return {
      kind: postTool ? 'thinking' : 'waiting_ttft',
      detail: postTool ? findLatestTurnFocus(steps.length) : '',
      toolName: '',
      status: 'CORTEX_STEP_STATUS_RUNNING',
      waiting: false,
      startedAt: lastTs,
      batch: null,
    };
  }

  const targetInfo = parsed[targetIdx];
  if (!targetInfo) return null;

  // Enrich active thinking (when hidden thoughts/tool-call JSON produce no visible thinking snippet)
  // with the current turn's live update_focus label instead of leaving stale tool paths.
  if (targetInfo.kind === 'thinking' && !targetInfo.detail) {
    const focusText = findLatestTurnFocus(targetIdx);
    if (focusText) {
      return {
        kind: 'thinking',
        detail: focusText,
        toolName: targetInfo.toolName,
        status: targetInfo.status,
        waiting: false,
        startedAt: targetInfo.startedAt,
        batch: null,
      };
    }
  }

  // Detect parallel tool call batch within the current turn (after the latest PLANNER_RESPONSE)
  let batch = null;
  let combinedDetail = targetInfo.detail;
  if (targetInfo.isToolStep) {
    let lastPlannerIdx = -1;
    let plannedToolCount = 0;
    for (let i = targetIdx - 1; i >= 0; i -= 1) {
      const st = steps[i];
      if (!st) continue;
      const tp = String(st.type || '').toUpperCase();
      if (tp === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
        lastPlannerIdx = i;
        const pTools = Array.isArray(st.plannerResponse?.toolCalls) ? st.plannerResponse.toolCalls : [];
        const nonBook = pTools.filter((tc) => !BOOKKEEPING_TOOLS.has(String(tc?.name || '').toLowerCase()));
        plannedToolCount = nonBook.length;
        break;
      }
      if (tp === 'CORTEX_STEP_TYPE_USER_INPUT') break;
    }

    const turnItems = [];
    for (let i = lastPlannerIdx + 1; i < steps.length; i += 1) {
      const info = extractSingleStepActivity(steps[i]);
      if (info && info.isToolStep && !info.isBookkeeping) {
        turnItems.push(info);
      }
    }

    const sameKindItems = turnItems.filter((it) => it.kind === targetInfo.kind);
    const batchItems = sameKindItems.length >= 2 ? sameKindItems : turnItems;
    const total = Math.max(batchItems.length, sameKindItems.length >= 2 ? sameKindItems.length : plannedToolCount);
    if (total >= 2) {
      const done = batchItems.filter((it) => it.status === 'CORTEX_STEP_STATUS_DONE').length;
      batch = { done: Math.min(done, total), total };
      const uniqDetails = [];
      for (const it of batchItems) {
        if (it.detail && !uniqDetails.includes(it.detail)) uniqDetails.push(it.detail);
      }
      if (uniqDetails.length > 0) {
        combinedDetail = uniqDetails.slice(0, 2).join(', ');
      }
    }
  }

  return {
    kind: targetInfo.kind,
    detail: String(combinedDetail || '').slice(0, 72),
    toolName: targetInfo.toolName,
    status: targetInfo.status,
    waiting: targetInfo.waiting,
    startedAt: targetInfo.startedAt,
    batch,
  };
}

function normalizeChildSubagent(conv, trajSummary) {
  const meta = trajSummary?.trajectoryMetadata || {};
  const spec = meta.subagentSpec || {};
  const annotatedTitle = String(conv?.annotations?.title || trajSummary?.annotations?.title || '').trim();
  const scriptName = String(meta.agentScript?.name || '').trim();
  const typeName = String(spec.typeName || '').toLowerCase();
  const rawRole = String(spec.role || '').trim();
  const isSwarm = typeName === 'worker' || /^swarm\s+worker/i.test(rawRole) || annotatedTitle.startsWith('@');

  let title = '';
  if (isSwarm) {
    const swarmName = scriptName || rawRole.replace(/^Swarm Worker\s*\((.+)\)$/i, '$1').trim() || annotatedTitle;
    title = swarmName ? (swarmName.startsWith('@') ? swarmName : `@${swarmName}`) : 'Swarm Worker';
  } else {
    title =
      rawRole ||
      annotatedTitle ||
      String(trajSummary?.summary || '').trim() ||
      scriptName ||
      'Subagent';
  }

  const runState = mergeRunState(String(conv?.state?.runState || '').toUpperCase(), trajSummary);
  const sumStatus = String(trajSummary?.status || '').toUpperCase();
  const term = String(trajSummary?.latestExecutorTerminationReason || '').toUpperCase();

  let state = 'done';
  if (runState === 'RUN_STATE_RUNNING') {
    state = 'running';
  } else if (runState === 'RUN_STATE_CANCELLING') {
    state = 'cancelling';
  } else if (term.includes('CANCELED') || term.includes('TERMINAL_CUSTOM_HOOK') || sumStatus.includes('CANCELLED')) {
    state = 'stopped';
  } else if (term.includes('ERROR') || sumStatus.includes('ERROR')) {
    state = 'error';
  }

  return {
    id: String(conv?.id || ''),
    title,
    kind: isSwarm ? 'swarm' : 'subagent',
    state,
    runState,
    stepCount: Number(trajSummary?.stepCount || 0),
    createdAt: String(conv?.metadata?.createTime || meta.createdAt || trajSummary?.createdTime || ''),
  };
}

function isSummaryStatusRunning(status) {
  return isRunning(normalizeSummaryRunState(status));
}

function normalizeSummaryRunState(status) {
  const s = String(status || '').toUpperCase();
  if (s.includes('CANCELLING')) return 'RUN_STATE_CANCELLING';
  if (status === 2 || s.includes('RUNNING')) return 'RUN_STATE_RUNNING';
  return 'RUN_STATE_IDLE';
}

function isRunning(runState) {
  return runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
}

function mergeRunState(runState, summary) {
  const summaryState = normalizeSummaryRunState(summary?.status);
  if (runState === 'RUN_STATE_CANCELLING' || summaryState === 'RUN_STATE_CANCELLING') return 'RUN_STATE_CANCELLING';
  if (runState === 'RUN_STATE_RUNNING' || summaryState === 'RUN_STATE_RUNNING' ||
      summary?.hasRunningSubagents || summary?.hasActiveChildren || summary?.notFullyIdle) return 'RUN_STATE_RUNNING';
  return runState || 'RUN_STATE_IDLE';
}

function normalizeConvo(id, conv, summary) {
  const createTime = conv?.metadata?.createTime || summary?.createdTime || summary?.trajectoryMetadata?.createdAt || null;
  return {
    id,
    title: String(conv?.annotations?.title || conv?.state?.summary || summary?.annotations?.title ||
      summary?.summary || 'Untitled Conversation').trim(),
    runState: mergeRunState(conv?.state?.runState, summary),
    updateTime: conv?.state?.updateTime || summary?.lastModifiedTime || createTime,
    createTime,
    pinned: Boolean(conv?.annotations?.pinned ?? summary?.annotations?.pinned),
    isSideQuestion: false,
    parentConversationId: '',
    parentTitle: '',
    subagentCount: 0,
    activeSubagentCount: 0,
    subagents: [],
    stepCount: Number(summary?.stepCount || 0),
    activity: null,
  };
}

function indexSideQuestions(summaries) {
  const sideQuestions = new Map();
  for (const [parentId, sum] of Object.entries(summaries)) {
    const ids = Array.isArray(sum?.annotations?.sideQuestionCascadeIds) ? sum.annotations.sideQuestionCascadeIds : [];
    const titles = sum?.annotations?.sideQuestionTitles || {};
    const parentTitle = String(sum?.annotations?.title || sum?.summary || '').trim();
    for (const rawId of [...ids, ...Object.keys(titles)]) {
      const id = String(rawId || '').trim();
      if (id && !sideQuestions.has(id)) sideQuestions.set(id, { parentId, parentTitle, title: titles[id] });
    }
  }
  return sideQuestions;
}

const { parseTimestampMs } = smartRename;

const persistedSideQuestionsByFetch = new WeakMap();

function getPersistedSideQuestionTracker(fetchFn) {
  if (typeof fetchFn !== 'function') return null;
  let map = persistedSideQuestionsByFetch.get(fetchFn);
  if (!map) {
    map = new Map();
    persistedSideQuestionsByFetch.set(fetchFn, map);
  }
  return map;
}

function extractPersistedSideQuestionMeta(summaries, conversationId) {
  const ids = new Set();
  const parentSummary = conversationId && summaries && typeof summaries === 'object' ? summaries[conversationId] : null;
  if (!parentSummary || typeof parentSummary !== 'object') {
    return { hasParentSummary: false, ids, signature: '' };
  }
  const persistedIds = Array.isArray(parentSummary.annotations?.sideQuestionCascadeIds)
    ? parentSummary.annotations.sideQuestionCascadeIds
    : [];
  const titles =
    parentSummary.annotations?.sideQuestionTitles && typeof parentSummary.annotations.sideQuestionTitles === 'object'
      ? parentSummary.annotations.sideQuestionTitles
      : {};
  for (const rawId of persistedIds) {
    const id = String(rawId || '').trim();
    if (id) ids.add(id);
  }
  for (const rawId of Object.keys(titles)) {
    const id = String(rawId || '').trim();
    if (id) ids.add(id);
  }
  const sortedIds = [...ids].sort();
  const entries = sortedIds.map((id) => {
    const sqSum = summaries[id];
    return `${id}:${String(titles[id] || '').trim()}:${sqSum ? String(sqSum.status ?? '') : ''}`;
  });
  return { hasParentSummary: true, ids, signature: entries.join('|') };
}

function mergeSideQuestionItems(cdpItems, activeConvoId, summaries, { deletedIds = null } = {}) {
  const byKey = new Map();
  const list = [];
  const parentSummary = activeConvoId && summaries && typeof summaries === 'object' ? summaries[activeConvoId] : null;
  const sqTitles =
    parentSummary?.annotations?.sideQuestionTitles && typeof parentSummary.annotations.sideQuestionTitles === 'object'
      ? parentSummary.annotations.sideQuestionTitles
      : {};
  const persistedIds = Array.isArray(parentSummary?.annotations?.sideQuestionCascadeIds)
    ? parentSummary.annotations.sideQuestionCascadeIds
    : [];

  const upsert = (raw) => {
    const cascadeId = String(raw?.cascadeId || '').trim();
    const tabId =
      String(raw?.tabId || '').trim() ||
      (cascadeId ? `side_question__${cascadeId}` : 'side_question__draft');
    const sqSum = cascadeId && summaries ? summaries[cascadeId] : null;
    const question =
      String(raw?.question || '').trim() ||
      (cascadeId ? String(sqTitles[cascadeId] || '').trim() : '') ||
      String(sqSum?.annotations?.title || sqSum?.summary || '').trim();
    const key = cascadeId ? `c:${cascadeId}` : `t:${tabId}:${question.slice(0, 48)}`;
    const isOpenTab = Boolean(raw?.isOpenTab);
    const isRunning = Boolean(raw?.isRunning) || isSummaryStatusRunning(sqSum?.status);
    const stepCount = Math.max(Number(raw?.stepCount || 0) || 0, Number(sqSum?.stepCount || 0) || 0);
    const startTimestamp = Math.max(
      Number(raw?.startTimestamp || 0) || 0,
      parseTimestampMs(sqSum?.lastModifiedTime),
      parseTimestampMs(sqSum?.createdTime)
    );

    const existing = byKey.get(key);
    if (existing) {
      if (!existing.question && question) existing.question = question;
      if (!existing.tabId && tabId) existing.tabId = tabId;
      if (isOpenTab) {
        existing.isOpenTab = true;
        existing.minimized = false;
      }
      if (isRunning) existing.isRunning = true;
      if (stepCount > existing.stepCount) existing.stepCount = stepCount;
      if (startTimestamp > existing.startTimestamp) existing.startTimestamp = startTimestamp;
      if (existing.index === null && Number.isInteger(raw?.index)) existing.index = raw.index;
      return;
    }

    const entry = {
      id: cascadeId || tabId || `sq_${list.length}`,
      cascadeId,
      tabId,
      question,
      mode: String(raw?.mode || 'btw'),
      minimized: isOpenTab ? false : raw?.minimized !== false,
      isOpenTab,
      isRunning,
      stepCount,
      index: Number.isInteger(raw?.index) ? raw.index : null,
      startTimestamp,
    };
    byKey.set(key, entry);
    list.push(entry);
  };

  if (Array.isArray(cdpItems)) {
    for (const item of cdpItems) {
      const cid = String(item?.cascadeId || '').trim();
      const isActiveInHost = Boolean(item?.isOpenTab || item?.isRunning);
      // Protect drafts (no cascadeId) and active open/running tabs; suppress lingering
      // closed/idle CDP history or closedTab entries for previously deleted side questions.
      if (cid && !isActiveInHost && deletedIds?.has(cid)) continue;
      upsert(item);
    }
  }
  for (const sqId of persistedIds) {
    const cleanId = String(sqId || '').trim();
    if (!cleanId) continue;
    upsert({
      cascadeId: cleanId,
      tabId: `side_question__${cleanId}`,
      question: String(sqTitles[cleanId] || '').trim(),
      minimized: true,
    });
  }
  for (const [sqId, title] of Object.entries(sqTitles)) {
    const cleanId = String(sqId || '').trim();
    if (!cleanId) continue;
    upsert({
      cascadeId: cleanId,
      tabId: `side_question__${cleanId}`,
      question: String(title || '').trim(),
      minimized: true,
    });
  }

  list.sort((a, b) => {
    if (Boolean(b.isRunning) !== Boolean(a.isRunning)) return b.isRunning ? 1 : -1;
    if (Boolean(b.isOpenTab) !== Boolean(a.isOpenTab)) return b.isOpenTab ? 1 : -1;
    return (b.startTimestamp || 0) - (a.startTimestamp || 0);
  });
  return list;
}

// Retain only the small display value, never the (potentially large) tail steps.
const readActivity = createHostReadCache(32);
// Model streaming updates (waiting_ttft -> thinking -> responding) mutate a single
// PLANNER_RESPONSE step in-place while GetAllCascadeTrajectories keeps stepCount,
// status, and lastModifiedTime frozen. Never pin waiting_ttft/blank-thinking in
// the 30s static detail cache, and bound active streaming text cache to 1.5s.
const STREAMING_ACTIVITY_TTL_MS = 1500;

function resolveLiveActivityTtlMs(policyTtlMs, activity) {
  if (!activity || policyTtlMs <= 0) return 0;
  if (activity.kind === 'waiting_ttft') return 0;
  if (activity.kind === 'thinking' && !activity.detail) return 0;
  if (activity.kind === 'thinking' || activity.kind === 'responding') {
    return Math.min(policyTtlMs, STREAMING_ACTIVITY_TTL_MS);
  }
  return policyTtlMs;
}

async function getLiveTasksApi({
  env = process.env,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  allowCdpFallback = true,
  conversationId = '',
  unbound = false,
  fresh = false,
  dataDir = smartRename.resolveDataDir(env),
  querySideQuestionsFn = queryHostSideQuestions,
  invalidateSideQuestionsCacheFn = invalidateSideQuestionsCache,
} = {}) {
  env = snapshotHostEnv(env);
  const reqConvoId = String(conversationId || '').trim();
  const isUnbound = Boolean(unbound);
  const isFresh = Boolean(fresh);
  let sideQFromCache = false;
  const sideQPromise =
    allowCdpFallback && !isUnbound
      ? querySideQuestionsFn(reqConvoId, {
          forceRefresh: isFresh,
          onCacheHit: () => {
            sideQFromCache = true;
          },
        }).catch(() => ({ ok: false, conversationId: reqConvoId, items: [] }))
      : Promise.resolve({ ok: false, conversationId: '', items: [] });
  const sumPromise = callLanguageServer('GetAllCascadeTrajectories', {}, { env, fetchFn, timeoutMs: 2500, fresh: isFresh }).catch(() => ({
    ok: false,
  }));

  const [listRes, sumRes] = await Promise.all([
    callConversationService(
      'ListConversations',
      { pageSize: 30, includeArchived: false },
      { env, fetchFn, fresh: isFresh, respectFailureCooldown: true }
    ),
    sumPromise,
  ]);
  const index = sumRes.ok ? sumRes.data?.trajectorySummaries : null;
  let hasSummaries = Boolean(index && typeof index === 'object' && !Array.isArray(index));
  const convos = Array.isArray(listRes.data?.conversations) ? listRes.data.conversations : [];
  const internalIds = smartRename.internalIds(dataDir);
  function isInternal(id, ...records) {
    const key = String(id || '').toLowerCase();
    if (internalIds.has(key)) return true;
    if (!records.some(record => smartRename.hasTag(record))) return false;
    if (key) internalIds.add(key);
    return true;
  }
  for (const conv of convos) isInternal(conv?.id, conv);
  let summaries = Object.fromEntries(Object.entries(hasSummaries ? index : {})
    .filter(([id, summary]) => !isInternal(id, summary)));
  const fallback = !listRes.ok && !hasSummaries;
  let [sideQ, cdpTasks] = await Promise.all([
    sideQPromise,
    fallback && allowCdpFallback ? getLiveTasksCdpFallback() : null,
  ]);
  let sideQMatchesReq = !reqConvoId || !sideQ?.conversationId || sideQ.conversationId === reqConvoId;
  // Global activity does not identify the conversation being viewed.
  const selectedId = reqConvoId || sideQ?.conversationId || '';
  const hidesSelection = isUnbound || isInternal(selectedId);
  const activeConvoId = hidesSelection ? '' : selectedId;

  let persistedMeta = hasSummaries && activeConvoId
    ? extractPersistedSideQuestionMeta(summaries, activeConvoId)
    : { hasParentSummary: false, ids: new Set(), signature: '' };

  // Reconcile fresh CDP against a potentially cached GetAllCascadeTrajectories snapshot:
  // if a fresh CDP probe dropped a side question still listed in the 3s summary cache,
  // immediately verify against a fresh summary index so the deleted item is not resurrected.
  if (!isFresh && hasSummaries && persistedMeta.hasParentSummary && sideQ?.ok === true && sideQMatchesReq && !sideQFromCache) {
    const cdpCascadeIds = new Set(
      (Array.isArray(sideQ?.items) ? sideQ.items : [])
        .map((item) => String(item?.cascadeId || '').trim())
        .filter(Boolean)
    );
    const summaryHasDroppedId = [...persistedMeta.ids].some((id) => !cdpCascadeIds.has(id));
    if (summaryHasDroppedId) {
      const freshSumRes = await callLanguageServer('GetAllCascadeTrajectories', {}, { env, fetchFn, timeoutMs: 2500, fresh: true }).catch(() => ({
        ok: false,
      }));
      const freshIndex = freshSumRes.ok ? freshSumRes.data?.trajectorySummaries : null;
      if (freshIndex && typeof freshIndex === 'object' && !Array.isArray(freshIndex)) {
        hasSummaries = true;
        summaries = Object.fromEntries(Object.entries(freshIndex).filter(([id, summary]) => !isInternal(id, summary)));
        persistedMeta = extractPersistedSideQuestionMeta(summaries, activeConvoId);
      }
    }
  }

  // Reconcile fresh summaries against a potentially stale cached CDP side-question snapshot:
  // track deleted persisted IDs across requests (bounded) so lingering closed/history CDP
  // entries stay suppressed until host CDP drops them completely or they reappear in persisted
  // annotations. Keep loading already-confirmed deleted IDs even on transient summary failures.
  const deletedSideQuestionIds = new Set();
  if (activeConvoId) {
    const tracker = getPersistedSideQuestionTracker(fetchFn);
    const trackerKey = JSON.stringify([env.ANTIGRAVITY_LS_ADDRESS, env.ANTIGRAVITY_CSRF_TOKEN, activeConvoId]);
    const prevState = tracker?.get(trackerKey) || null;
    if (prevState?.deletedIds) {
      for (const oldDelId of prevState.deletedIds) deletedSideQuestionIds.add(oldDelId);
    }

    const hasAuthoritativeParentSummary = Boolean(hasSummaries && persistedMeta.hasParentSummary);
    if (hasAuthoritativeParentSummary) {
      let newlyDeleted = false;
      if (prevState) {
        for (const oldId of prevState.ids) {
          if (!persistedMeta.ids.has(oldId)) {
            if (!deletedSideQuestionIds.has(oldId)) newlyDeleted = true;
            deletedSideQuestionIds.delete(oldId);
            deletedSideQuestionIds.add(oldId);
          }
        }
      }
      for (const curId of persistedMeta.ids) {
        deletedSideQuestionIds.delete(curId);
      }
      while (deletedSideQuestionIds.size > 32) {
        deletedSideQuestionIds.delete(deletedSideQuestionIds.values().next().value);
      }

      const cdpRawItems = sideQMatchesReq && Array.isArray(sideQ?.items) ? sideQ.items : [];
      const cdpHasDeletedItem = cdpRawItems.some((item) => {
        const cid = String(item?.cascadeId || '').trim();
        return Boolean(cid && !item?.isOpenTab && !item?.isRunning && deletedSideQuestionIds.has(cid));
      });
      const persistedChanged = Boolean(prevState && prevState.signature !== persistedMeta.signature);
      if (newlyDeleted || persistedChanged || cdpHasDeletedItem) {
        invalidateSideQuestionsCacheFn(activeConvoId);
        if (allowCdpFallback && !isUnbound && sideQFromCache) {
          sideQ = await querySideQuestionsFn(reqConvoId || activeConvoId, {
            forceRefresh: true,
            cacheVersion: persistedMeta.signature,
          }).catch(() => ({ ok: false, conversationId: reqConvoId || activeConvoId, items: [] }));
          sideQMatchesReq = !reqConvoId || !sideQ?.conversationId || sideQ.conversationId === reqConvoId;
          sideQFromCache = false;
        }
      }
    }

    if (sideQ?.ok === true && sideQMatchesReq && !sideQFromCache && deletedSideQuestionIds.size > 0) {
      const finalCdpIds = new Set(
        (Array.isArray(sideQ?.items) ? sideQ.items : [])
          .map((item) => String(item?.cascadeId || '').trim())
          .filter(Boolean)
      );
      // Clear a deletion record only once fresh CDP confirms the ID is completely gone;
      // display protection for genuinely open/running tabs stays in mergeSideQuestionItems.
      for (const delId of [...deletedSideQuestionIds]) {
        if (!finalCdpIds.has(delId)) {
          deletedSideQuestionIds.delete(delId);
        }
      }
    }

    if (tracker && (hasAuthoritativeParentSummary || prevState)) {
      tracker.delete(trackerKey);
      tracker.set(trackerKey, {
        ids: hasAuthoritativeParentSummary ? persistedMeta.ids : prevState.ids,
        signature: hasAuthoritativeParentSummary ? persistedMeta.signature : prevState.signature,
        deletedIds: new Set(deletedSideQuestionIds),
      });
      if (tracker.size > 64) tracker.delete(tracker.keys().next().value);
    }
  }

  const sideQuestions = hidesSelection
    ? []
    : mergeSideQuestionItems(sideQMatchesReq ? sideQ?.items : [], activeConvoId, summaries, {
        deletedIds: deletedSideQuestionIds,
      }).filter(item => !isInternal(item.id, item));
  if (fallback) {
    if (cdpTasks) {
      const wanted = item => !isInternal(item.id, item);
      return {
        ...cdpTasks, running: cdpTasks.running.filter(wanted), recent: cdpTasks.recent.filter(wanted),
        sideQuestionConvoId: activeConvoId, sideQuestions,
      };
    }
    return {
      ok: true,
      available: false,
      source: 'none',
      reason: listRes.reason || 'unavailable',
      running: [],
      recent: [],
      checkedAt: new Date().toISOString(),
      sideQuestionConvoId: activeConvoId,
      sideQuestions,
    };
  }

  const sideQuestionIndex = indexSideQuestions(summaries);
  const isSideQuestion = (id) => sideQuestionIndex.has(id) || Boolean(summaries[id]?.isSideQuestion);
  const isMainConvo = (id) => {
    const meta = summaries[id]?.trajectoryMetadata;
    return id && !isInternal(id) && !isSideQuestion(id) && !meta?.subagentSpec && !meta?.parentConversationId;
  };

  const summaryChildren = new Map();
  const activeSummaryParents = new Set();
  for (const [id, sum] of Object.entries(summaries)) {
    if (!sum || typeof sum !== 'object' || isSideQuestion(id)) continue;
    const parentId = sum.trajectoryMetadata?.parentConversationId;
    if (parentId) {
      if (!summaryChildren.has(parentId)) summaryChildren.set(parentId, []);
      summaryChildren.get(parentId).push({ id });
      if (isSummaryStatusRunning(sum.status)) activeSummaryParents.add(parentId);
    }
  }

  const mainConvos = new Map();
  const selfRunningIds = new Set();
  const promoteIfChildActive = (id, item) => {
    if (activeSummaryParents.has(id) && !isRunning(item.runState)) {
      item.runState = 'RUN_STATE_RUNNING';
    }
    return item;
  };
  for (const conv of convos) {
    const id = String(conv?.id || '');
    if (!isMainConvo(id)) continue;
    const item = normalizeConvo(id, conv, summaries[id]);
    if (isRunning(String(conv?.state?.runState || '').toUpperCase()) || isSummaryStatusRunning(summaries[id]?.status)) {
      selfRunningIds.add(id);
    }
    mainConvos.set(id, promoteIfChildActive(id, item));
  }
  for (const [id, sum] of Object.entries(summaries)) {
    if (!sum || typeof sum !== 'object' || isSideQuestion(id)) continue;
    if (!isMainConvo(id) || mainConvos.has(id)) continue;
    const item = promoteIfChildActive(id, normalizeConvo(id, null, sum));
    if (isSummaryStatusRunning(sum.status)) selfRunningIds.add(id);
    if (!listRes.ok || isRunning(item.runState) || (!isUnbound && id === reqConvoId)) mainConvos.set(id, item);
  }

  const mainItems = [...mainConvos.values()];
  if (!listRes.ok) mainItems.sort((a, b) => parseTimestampMs(b.updateTime) - parseTimestampMs(a.updateTime));
  const running = mainItems.filter((c) => isRunning(c.runState));
  const idle = mainItems.filter((c) => !isRunning(c.runState));
  const activeIdle = !isUnbound && idle.find((c) => c.id === reqConvoId);
  const recent = (activeIdle ? [activeIdle, ...idle.filter((c) => c !== activeIdle)] : idle).slice(0, 3);

  // Keep active /btw tasks in the running list with their parent and tab metadata.
  for (const [id, { parentId, parentTitle, title }] of sideQuestionIndex) {
    const sum = summaries[id];
    if (!isSummaryStatusRunning(sum?.status)) continue;
    running.push({
      ...normalizeConvo(id, null, sum),
      title: String(title || sum?.annotations?.title || sum?.summary || 'Side Question').trim(),
      isSideQuestion: true,
      parentConversationId: parentId,
      parentTitle,
      tabId: `side_question__${id}`,
    });
  }

  if (!isUnbound && reqConvoId && running.length > 1) {
    const priorityOf = (c) => (c.id === reqConvoId ? 0 : c.parentConversationId === reqConvoId ? 1 : 2);
    running.sort((a, b) => priorityOf(a) - priorityOf(b));
  }

  const targetsToEnrich = running.length > 0 ? running.slice(0, 6) : recent.slice(0, 1);
  if (targetsToEnrich.length > 0) {
    await Promise.all(
      targetsToEnrich.map(async (item) => {
        const subPromise = item.isSideQuestion || !listRes.ok
          ? null
          : callConversationService(
              'ListConversations',
              { pageSize: 30, parentConversationId: item.id, includeArchived: false },
              { env, fetchFn, timeoutMs: 2500, fresh: isFresh, respectFailureCooldown: true }
            );
        const req = { cascadeId: item.id, stepOffset: Math.max(0, item.stepCount - 16) };
        const parentOnlyActiveViaChildren = !item.isSideQuestion && isRunning(item.runState) &&
          !selfRunningIds.has(item.id) &&
          (activeSummaryParents.has(item.id) || Boolean(summaries[item.id]?.hasRunningSubagents || summaries[item.id]?.hasActiveChildren));
        const activityPolicy = summaryCachePolicy(summaries[item.id]);
        const activityPromise = isRunning(item.runState) && item.stepCount > 0
          ? readActivity(
              { env, fetchFn },
              req,
              {
                version: activityPolicy.version,
                ttlMs: (result) => resolveLiveActivityTtlMs(activityPolicy.ttlMs, result),
                usable: Boolean,
                fresh: isFresh,
              },
              async () => {
                const res = await callLanguageServer('GetCascadeTrajectorySteps', req, { env, fetchFn, timeoutMs: 2500 });
                return res.ok && Array.isArray(res.data?.steps) && res.data.steps.some(Boolean)
                  ? classifyLiveStepActivity(res.data.steps) : null;
              }
            )
          : null;

        const [subRes, activity] = await Promise.all([subPromise, activityPromise]);
        if (!item.isSideQuestion) {
          const childListSucceeded = Boolean(subRes?.ok && Array.isArray(subRes.data?.conversations));
          const listed = childListSucceeded
            ? subRes.data.conversations.filter((s) => s?.id && !isSideQuestion(s.id) && !isInternal(s.id, s))
            : [];
          const summaryKids = summaryChildren.get(item.id) || [];
          const subs = listed.length
            ? listed
            : childListSucceeded
            ? summaryKids.filter((s) => isSummaryStatusRunning(summaries?.[s?.id]?.status))
            : summaryKids;
          const mapped = subs
            .map((s) => normalizeChildSubagent(s, summaries?.[s?.id]))
            .sort((a, b) => parseTimestampMs(a.createdAt) - parseTimestampMs(b.createdAt));
          item.subagents = mapped;
          item.subagentCount = mapped.length;
          item.activeSubagentCount = mapped.filter(
            (s) => s.state === 'running' || s.state === 'cancelling'
          ).length;
        }
        const isSyntheticBetweenStep = !activity || (!activity.toolName &&
          (activity.kind === 'waiting_ttft' || (activity.kind === 'thinking' && !activity.detail)));
        if (parentOnlyActiveViaChildren && item.activeSubagentCount > 0 && isSyntheticBetweenStep) {
          const activeKids = item.subagents.filter((s) => s.state === 'running' || s.state === 'cancelling');
          item.activity = {
            kind: 'subagent',
            detail: activeKids.map((s) => s.title).filter(Boolean).slice(0, 2).join(', ').slice(0, 72),
            toolName: 'subagent',
            status: 'CORTEX_STEP_STATUS_RUNNING',
            waiting: false,
            startedAt: activeKids[0]?.createdAt || null,
            batch: activeKids.length >= 2 ? { done: Math.max(0, item.subagentCount - activeKids.length), total: item.subagentCount } : null,
          };
        } else {
          item.activity = activity;
        }
      })
    );
  }

  return {
    ok: true,
    available: true,
    source: listRes.ok ? 'conversation_service' : 'language_server',
    running,
    recent,
    sideQuestionConvoId: activeConvoId,
    sideQuestions,
    totalCount: mainItems.length,
    checkedAt: new Date().toISOString(),
  };
}

export { classifyLiveStepActivity, getLiveTasksApi };
