(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsStreamStepsCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const META_HIDDEN_TOOLS = new Set([
    'update_focus',
    'update_steps',
    'set_focus',
    'todo_list',
  ]);

  const NON_TOOL_CASES = new Set([
    'thinking',
    'plannerResponse',
    'userInput',
    'systemMessage',
    'errorMessage',
    'checkpoint',
    'ephemeralMessage',
    'taskBoundary',
    'notifyUser',
    'conversationHistory',
  ]);

  const TERMINAL_TOOLS = new Set([
    'run_command',
    'manage_task',
    'command_status',
    'send_command_input',
    'terminal_command',
  ]);

  const TERMINAL_CASES = new Set([
    'runCommand',
    'commandStatus',
    'sendCommandInput',
  ]);

  const EDIT_TOOLS = new Set([
    'edit_file',
    'write_file',
    'replace_file_content',
    'multi_replace_file_content',
    'write_to_file',
    'delete_file',
  ]);

  const EDIT_CASES = new Set([
    'writeToFile',
    'replaceFileContent',
    'multiReplaceFileContent',
  ]);

  const SEARCH_TOOLS = new Set([
    'grep_search',
    'find_by_name',
    'list_dir',
    'search_web',
    'search_marketplace',
    'read_url_content',
    'list_plugin_accounts',
  ]);

  const SEARCH_CASES = new Set([
    'grepSearch',
    'findByName',
    'listDir',
    'searchWeb',
    'readUrlContent',
  ]);

  const FILE_TOOLS = new Set([
    'read_file',
    'view_file',
    'view_file_outline',
    'view_code_item',
  ]);

  const FILE_CASES = new Set([
    'viewFile',
    'viewFileOutline',
    'viewCodeItem',
  ]);

  const MCP_TOOLS = new Set([
    'list_resources',
    'read_resource',
  ]);

  const MCP_CASES = new Set([
    'mcpTool',
    'readResource',
    'listResources',
  ]);

  const AGENT_TOOLS = new Set([
    'invoke_subagent',
    'manage_subagents',
    'define_subagent',
    'send_message',
    'swarm',
    'post_message',
    'read_board',
    'swarm_wait',
    'run_workflow',
    'schedule',
    'ask_question',
  ]);

  const AGENT_CASES = new Set([
    'browserSubagent',
    'subagent',
  ]);

  const BUILTIN_TOOLS = new Set([
    ...META_HIDDEN_TOOLS,
    ...TERMINAL_TOOLS,
    ...EDIT_TOOLS,
    ...SEARCH_TOOLS,
    ...FILE_TOOLS,
    ...AGENT_TOOLS,
  ]);

  const SKILL_PATH_RE = /(?:^|[\\/\s"'`(:])(?:SKILL\.md|skills[\\/][^\\/\s"'`]+)(?:#|$|[\s"'`),:])/i;

  function resolveLang(lang) {
    if (lang === 'zh-TW' || lang === 'yue' || lang === 'en' || lang === 'ja') return lang;
    return 'zh-CN';
  }

  function extractStepRenderInfo(step) {
    const val = step && step.step && step.step.value;
    if (!val || typeof val !== 'object') return null;
    const sri = (val.result && val.result.stepRenderInfo) || val.renderInfo;
    return sri && typeof sri === 'object' ? sri : null;
  }

  const TASK_NOTIFICATION_EVENT_TYPES = new Set([
    'task_notification',
    'background_task_notification',
    'command_notification',
    'subagent_notification',
  ]);

  const NON_ZERO_EXIT_CODE_RE =
    /(?:\b(?:exit(?:ed)?\s+(?:with\s+)?(?:code|status)|return(?:ed)?\s+(?:code|status))|退出(?:码|碼|状态|狀態))\s*[:：=]?\s*(?:-?[1-9]\d*|0+[1-9]\d*)\b/i;
  const NON_COMPLETED_TASK_TEXT_RE =
    /(?:^|[:\-–—]\s*)(?:error|failed|failure)\b|\b(?:command|task|job|build|run|process|agent|subagent)\s+(?:failed|errored|crashed|aborted|cancelled|canceled|timed\s*out)\b|\b(?:finished|completed|ended|exited)\s+with\s+(?:an?\s+)?(?:error|errors|failure|failures|non-zero)\b|\b(?:failed|crashed|errored|timed\s*out|aborted|cancelled|canceled)\s*$|\b(?:still\s+running|in\s+progress)\b|(?:失败|失敗|出错|出錯|报错|報錯|已取消|已中止|超时|超時|仍在运行|正在运行|运行中|実行中|エラー)(?:\s*$|[：:！!])/i;
  const COMPLETED_TASK_TEXT_RE = /(?:\bfinished\b|\bcompleted\b|\bdone\b|\bsucceeded\b|已完成|已结束|已結束|完了)/i;
  const NON_COMPLETED_STATUS_STR_RE = /(?:^|_)(?:PENDING|RUNNING|IN_PROGRESS|ERROR|FAILED|CANCELLED|CANCELED|ABORTED)$/i;

  function classifySystemMessageStep(step, text) {
    const val = step && step.step && step.step.value;
    if (!val || typeof val !== 'object') return null;

    // Reject pending, running, error, or cancelled step statuses before checking eventType.
    const status = step && step.status;
    if (typeof status === 'number' && status !== 0 && status !== 3) return null;
    if (typeof status === 'string' && NON_COMPLETED_STATUS_STR_RE.test(status.trim())) return null;

    const ri = val.renderInfo && typeof val.renderInfo === 'object' ? val.renderInfo : null;
    if (ri && (ri.hidden === true || ri.showOnError === true)) return null;

    const blocks = Array.isArray(ri?.contentBlocks) ? ri.contentBlocks : [];
    const eventType = typeof val.eventType === 'string' ? val.eventType.trim().toLowerCase() : '';
    const hasTerminalBlock = blocks.some((b) => b && b.block && b.block.case === 'terminal');
    const riIcon = typeof ri?.icon === 'string' ? ri.icon.trim().toLowerCase() : '';
    const riAgg = typeof ri?.aggregationKey === 'string' ? ri.aggregationKey.trim().toLowerCase() : '';
    const isTerminalKind = hasTerminalBlock || riIcon === 'terminal' || riAgg === 'terminal';
    const title = typeof ri?.title === 'string' ? ri.title.trim() : '';
    const effectiveText = title || (typeof text === 'string' ? text.trim() : '');

    if (!ri && !effectiveText) return null;
    if (effectiveText && NON_COMPLETED_TASK_TEXT_RE.test(effectiveText)) return null;
    // Completed background terminal notifications keep the terminal icon even when the command exited non-zero,
    // matching foreground run_command steps; non-terminal notifications still reject non-zero exit code text.
    if (effectiveText && !isTerminalKind && NON_ZERO_EXIT_CODE_RE.test(effectiveText)) return null;
    if (effectiveText && !COMPLETED_TASK_TEXT_RE.test(effectiveText)) return null;

    const isTaskNotification = Boolean(eventType && TASK_NOTIFICATION_EVENT_TYPES.has(eventType));
    const isTerminalCompletionRow =
      !eventType &&
      Boolean(ri) &&
      hasTerminalBlock &&
      COMPLETED_TASK_TEXT_RE.test(effectiveText);

    if (!isTaskNotification && !isTerminalCompletionRow) return null;

    if (isTerminalKind) return 'terminal';
    if (riIcon === 'edit' || riAgg === 'edits') return 'edit';
    if (riIcon === 'search') return 'search';
    if (riIcon === 'description' || riAgg === 'files') return 'file';
    return 'agent';
  }

  function extractStepToolName(step) {
    const tn = step && step.metadata && step.metadata.toolCall && step.metadata.toolCall.name;
    return typeof tn === 'string' ? tn.trim() : '';
  }

  function isHiddenMetaStep(step) {
    if (!step || typeof step !== 'object') return false;
    const c = step.step && step.step.case;
    if (c !== 'generic') return false;
    const sri = extractStepRenderInfo(step);
    if (sri && sri.hidden === true) return true;
    const tn = extractStepToolName(step);
    return Boolean(tn && META_HIDDEN_TOOLS.has(tn));
  }

  function isVisibleToolStep(step) {
    if (!step || typeof step !== 'object') return false;
    const c = step.step && step.step.case;
    if (!c) return false;
    if (c === 'generic') return !isHiddenMetaStep(step);
    return !NON_TOOL_CASES.has(c);
  }

  function looksLikeSkillReference(str) {
    return typeof str === 'string' && str.length > 0 && SKILL_PATH_RE.test(str);
  }

  function classifyToolGroupText(text) {
    const t = typeof text === 'string' ? text.trim() : '';
    if (!t) return 'group';
    if (/^(?:Thinking|Thought|思考)/i.test(t)) return 'thought';
    const hasRun = /\b(?:ran|running)\s+command|\bcommand|已运行|正在运行|运行了|执行了|正在执行|已執行|正在執行|執行了|コマンドを実行/i.test(t);
    const hasEdit = /\b(?:edited|editing|created|wrote)\b|已编辑|编辑了|已创建|创建了|已編輯|編輯了|編集/i.test(t);
    const hasExplore = /\b(?:explored|analyzed|viewed|read|reading|searched|searching|listed|listing)\b|已探索|探索了|已分析|已读取|已讀取|已查看|查看了|已搜索|搜索了|已搜尋|搜尋了|探索/i.test(t);
    const kindCount = (hasRun ? 1 : 0) + (hasEdit ? 1 : 0) + (hasExplore ? 1 : 0);
    if (kindCount === 1) {
      if (hasRun) return 'terminal';
      if (hasEdit) return 'edit';
      return 'file';
    }
    return 'group';
  }

  function classifyStepAction(info) {
    const opts = info && typeof info === 'object' ? info : {};
    const testId = typeof opts.testId === 'string' ? opts.testId : '';
    const text = typeof opts.text === 'string' ? opts.text.trim() : '';

    if (testId === 'thinking-collapsible-trigger') return 'thought';
    if (testId === 'tool-group-collapsible') return classifyToolGroupText(text);

    const step = opts.step && typeof opts.step === 'object' ? opts.step : null;
    const stepCase = typeof opts.stepCase === 'string'
      ? opts.stepCase
      : (step && step.step && typeof step.step.case === 'string' ? step.step.case : '');
    const toolName = typeof opts.toolName === 'string'
      ? opts.toolName.trim()
      : extractStepToolName(step);
    const toolSource = opts.toolSource !== undefined
      ? opts.toolSource
      : (step && step.metadata ? step.metadata.toolSource : undefined);
    const sri = extractStepRenderInfo(step);
    const icon = typeof opts.icon === 'string'
      ? opts.icon
      : (sri && typeof sri.icon === 'string' ? sri.icon : '');
    const aggregationKey = typeof opts.aggregationKey === 'string'
      ? opts.aggregationKey
      : (sri && typeof sri.aggregationKey === 'string' ? sri.aggregationKey : '');
    const argsJson = typeof opts.argsJson === 'string'
      ? opts.argsJson
      : (step && step.metadata && step.metadata.toolCall && typeof step.metadata.toolCall.argumentsJson === 'string'
        ? step.metadata.toolCall.argumentsJson
        : '');
    const sriTitle = sri && typeof sri.title === 'string' ? sri.title : '';

    if (stepCase === 'thinking') return 'thought';
    if (stepCase === 'systemMessage') {
      return classifySystemMessageStep(step, text);
    }
    if (NON_TOOL_CASES.has(stepCase)) {
      return null;
    }

    // 1. Skill reads take priority over generic file reads
    const isFileLike =
      FILE_TOOLS.has(toolName) ||
      FILE_CASES.has(stepCase) ||
      icon === 'description' ||
      aggregationKey === 'files' ||
      (!toolName && !stepCase);
    if (
      (toolName && /(?:^|_)skill(?:s)?(?:$|_)/i.test(toolName)) ||
      (isFileLike && (looksLikeSkillReference(text) || looksLikeSkillReference(argsJson) || looksLikeSkillReference(sriTitle)))
    ) {
      return 'skill';
    }

    // 2. MCP tool calls & resource reads
    if (
      (toolName && (toolName.startsWith('mcp_') || MCP_TOOLS.has(toolName))) ||
      MCP_CASES.has(stepCase) ||
      (typeof toolSource === 'number' && toolSource >= 2 && toolName && !BUILTIN_TOOLS.has(toolName))
    ) {
      return 'mcp';
    }

    // 3. Terminal / command execution
    if (
      TERMINAL_TOOLS.has(toolName) ||
      TERMINAL_CASES.has(stepCase) ||
      icon === 'terminal' ||
      aggregationKey === 'terminal'
    ) {
      return 'terminal';
    }

    // 4. File edits / creations
    if (
      EDIT_TOOLS.has(toolName) ||
      EDIT_CASES.has(stepCase) ||
      icon === 'edit' ||
      aggregationKey === 'edits'
    ) {
      return 'edit';
    }

    // 5. Search / directory listing / web lookup
    if (
      SEARCH_TOOLS.has(toolName) ||
      SEARCH_CASES.has(stepCase) ||
      icon === 'search'
    ) {
      return 'search';
    }

    // 6. File reads / code inspection
    if (
      FILE_TOOLS.has(toolName) ||
      FILE_CASES.has(stepCase) ||
      icon === 'description' ||
      aggregationKey === 'files'
    ) {
      return 'file';
    }

    // 7. Subagents / swarm / workflow / browser
    if (
      AGENT_TOOLS.has(toolName) ||
      AGENT_CASES.has(stepCase)
    ) {
      return 'agent';
    }

    // 8. Text fallback when Fiber metadata is absent
    if (text) {
      if (looksLikeSkillReference(text)) return 'skill';
      if (/^(?:MCP\b|Called\s+mcp_|调用\s*MCP|呼叫\s*MCP)/i.test(text)) return 'mcp';
      if (/^(?:Ran|Running|Executed|Executing|已运行|正在运行|已執行|正在執行|実行中|実行済み)/i.test(text)) return 'terminal';
      if (/^(?:Edited|Editing|Created|Creating|Wrote|Writing|Updated|Updating|Deleted|已编辑|正在编辑|已创建|正在创建|已更新|已編輯|已建立|編集|作成)/i.test(text)) return 'edit';
      if (/^(?:Searched|Searching|Listed|Listing|Found|Finding|已搜索|正在搜索|已列出|正在列出|已搜尋|已查找|検索|一覧)/i.test(text)) return 'search';
      if (/^(?:Analyzed|Analyzing|Read|Reading|Viewed|Viewing|已分析|已读取|正在读取|已查看|已讀取|分析|読み込み)/i.test(text)) return 'file';
      if (/^(?:Thought|Thinking|思考了|正在思考|思考中)/i.test(text)) return 'thought';
      if (/^(?:Swarm|Subagent|Browser|Launched|Invoked|子代理|蜂群|浏览器|瀏覽器)/i.test(text)) return 'agent';
    }

    return null;
  }

  function hasVisiblePlannerToolCalls(val) {
    if (!val || !Array.isArray(val.toolCalls) || val.toolCalls.length === 0) return false;
    return val.toolCalls.some((tc) => {
      const name = tc && typeof tc.name === 'string' ? tc.name.trim() : '';
      return !name || !META_HIDDEN_TOOLS.has(name);
    });
  }

  // Read only explicit segment slots, never React children or a conversation-wide steps prop.
  function getSegmentSteps(props) {
    if (Array.isArray(props?.segments)) {
      const lists = props.segments.filter(segment => Array.isArray(segment?.steps));
      if (lists.length) return lists.flatMap(segment => segment.steps);
    }
    if (Array.isArray(props?.segment?.steps)) return props.segment.steps;
    return Array.isArray(props?.segments) && !props.segments.length ? [] : null;
  }

  // Count actions, not unique files. Several reads of one file are several lookups.
  function summarizeToolGroupSteps(steps) {
    const counts = { lookups: 0, commands: 0, edits: 0, other: 0 };
    if (!Array.isArray(steps)) return counts;
    for (const step of steps) {
      if (typeof step?.step?.case !== 'string' || step.step.case === 'contextSummary' || !isVisibleToolStep(step)) continue;
      const kind = classifyStepAction({ step });
      if (kind === 'file' || kind === 'search' || kind === 'skill') counts.lookups++;
      else if (kind === 'terminal') counts.commands++;
      else if (kind === 'edit') counts.edits++;
      else counts.other++;
    }
    return counts;
  }

  const GROUP_LABELS = {
    'zh-CN': ['次查阅', '条命令', '次编辑', '项其他操作'],
    'zh-TW': ['次查閱', '道指令', '次編輯', '項其他操作'],
    yue: ['次查閱', '條指令', '次修改', '項其他操作'],
    en: ['lookup', 'command', 'edit', 'other action'],
    ja: ['参照', 'コマンド', '編集', 'その他'],
  };

  function formatToolGroupSummary(counts, lang) {
    const locale = resolveLang(lang);
    const labels = GROUP_LABELS[locale];
    const parts = [];
    for (const [i, key] of ['lookups', 'commands', 'edits', 'other'].entries()) {
      const n = counts?.[key];
      if (!Number.isSafeInteger(n) || n <= 0) continue;
      if (locale === 'ja') parts.push(`${labels[i]} ${n}件`);
      else parts.push(`${n} ${labels[i]}${locale === 'en' && n > 1 ? 's' : ''}`);
    }
    return parts.length ? `· ${parts.join(' · ')}` : '';
  }

  function summarizeWorkedForSteps(steps) {
    const counts = { progress: 0, tools: 0, thoughts: 0 };
    if (!Array.isArray(steps) || steps.length === 0) return counts;

    let lastWorkIdx = -1;
    for (let i = 0; i < steps.length; i += 1) {
      const st = steps[i];
      const c = st && st.step && st.step.case;
      if (isVisibleToolStep(st) || c === 'taskBoundary' || c === 'notifyUser') {
        lastWorkIdx = i;
      }
    }

    for (let i = 0; i < steps.length; i += 1) {
      const st = steps[i];
      if (!st || typeof st !== 'object') continue;
      const c = st.step && st.step.case;
      if (!c) continue;

      if (c === 'thinking') {
        counts.thoughts += 1;
        continue;
      }

      if (c === 'plannerResponse') {
        const val = st.step.value || {};
        if (typeof val.thinking === 'string' && val.thinking.trim().length > 0) {
          counts.thoughts += 1;
        }
        const rawResp = typeof val.modifiedResponse === 'string' && val.modifiedResponse.trim()
          ? val.modifiedResponse
          : (typeof val.response === 'string' ? val.response : '');
        if (rawResp.trim().length > 0) {
          const hasToolCalls = hasVisiblePlannerToolCalls(val);
          if (hasToolCalls || i < lastWorkIdx) {
            counts.progress += 1;
          }
        }
        continue;
      }

      if (c === 'taskBoundary' || c === 'notifyUser') {
        counts.progress += 1;
        continue;
      }

      if (isVisibleToolStep(st)) {
        counts.tools += 1;
      }
    }

    return counts;
  }

  function formatWorkedForSummary(counts, lang) {
    if (!counts || typeof counts !== 'object') return '';
    const progress = Number.isFinite(counts.progress) && counts.progress > 0 ? Math.floor(counts.progress) : 0;
    const tools = Number.isFinite(counts.tools) && counts.tools > 0 ? Math.floor(counts.tools) : 0;
    const thoughts = Number.isFinite(counts.thoughts) && counts.thoughts > 0 ? Math.floor(counts.thoughts) : 0;
    if (progress === 0 && tools === 0 && thoughts === 0) return '';

    const locale = resolveLang(lang);
    const parts = [];
    if (locale === 'en') {
      if (progress > 0) parts.push(`${progress} ${progress === 1 ? 'update' : 'updates'}`);
      if (tools > 0) parts.push(`${tools} ${tools === 1 ? 'tool' : 'tools'}`);
      if (thoughts > 0) parts.push(`${thoughts} ${thoughts === 1 ? 'thought' : 'thoughts'}`);
    } else if (locale === 'zh-TW') {
      if (progress > 0) parts.push(`${progress} 則進度`);
      if (tools > 0) parts.push(`${tools} 步工具`);
      if (thoughts > 0) parts.push(`${thoughts} 次思考`);
    } else if (locale === 'yue') {
      if (progress > 0) parts.push(`${progress} 條進度`);
      if (tools > 0) parts.push(`${tools} 步工具`);
      if (thoughts > 0) parts.push(`${thoughts} 次思考`);
    } else if (locale === 'ja') {
      if (progress > 0) parts.push(`進捗 ${progress}件`);
      if (tools > 0) parts.push(`ツール ${tools}件`);
      if (thoughts > 0) parts.push(`思考 ${thoughts}回`);
    } else {
      if (progress > 0) parts.push(`${progress} 条进度`);
      if (tools > 0) parts.push(`${tools} 步工具`);
      if (thoughts > 0) parts.push(`${thoughts} 次思考`);
    }

    return `· ${parts.join(' · ')}`;
  }

  function computeSegmentSignature(steps) {
    if (!Array.isArray(steps) || steps.length === 0) return '0';
    let fp = `${steps.length}|`;
    for (let i = 0; i < steps.length; i += 1) {
      const st = steps[i];
      const c = (st && st.step && st.step.case) || '';
      if (c === 'plannerResponse') {
        const val = st.step.value || {};
        const hasThink = typeof val.thinking === 'string' && val.thinking.trim().length > 0 ? '1' : '0';
        const rawResp = typeof val.modifiedResponse === 'string' && val.modifiedResponse.trim()
          ? val.modifiedResponse
          : (typeof val.response === 'string' ? val.response : '');
        const hasResp = rawResp.trim().length > 0 ? '1' : '0';
        const hasTc = hasVisiblePlannerToolCalls(val) ? '1' : '0';
        fp += `p${hasThink}${hasResp}${hasTc}`;
      } else if (c === 'thinking') {
        fp += 'h';
      } else if (c === 'taskBoundary' || c === 'notifyUser') {
        fp += 'u';
      } else if (c === 'generic') {
        fp += isHiddenMetaStep(st) ? 'x' : 'g';
      } else if (c && !NON_TOOL_CASES.has(c)) {
        fp += 't';
      } else {
        fp += 'o';
      }
    }
    return fp;
  }

  return {
    META_HIDDEN_TOOLS,
    NON_TOOL_CASES,
    classifyStepAction,
    classifyToolGroupText,
    isHiddenMetaStep,
    isVisibleToolStep,
    getSegmentSteps,
    summarizeToolGroupSteps,
    formatToolGroupSummary,
    summarizeWorkedForSteps,
    formatWorkedForSummary,
    computeSegmentSignature,
  };
});
