import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const core = require('../src/stream-steps-core.js');

const STYLE_CSS = cdp.readCss();

function makeGenericStep(toolName, { hidden = false, icon = '', aggregationKey = '', title = '', toolSource = 1, argumentsJson = '' } = {}) {
  return {
    type: 132,
    status: 3,
    step: {
      case: 'generic',
      value: {
        result: {
          stepRenderInfo: {
            hidden,
            icon,
            aggregationKey,
            title,
          },
        },
      },
    },
    metadata: {
      toolSource,
      toolCall: {
        name: toolName,
        argumentsJson,
      },
    },
  };
}

function makePlannerStep({ thinking = '', response = '', modifiedResponse = '', toolCalls = [] } = {}) {
  return {
    type: 15,
    status: 3,
    step: {
      case: 'plannerResponse',
      value: {
        thinking,
        response,
        modifiedResponse,
        toolCalls,
      },
    },
  };
}

test('stream-steps-core classifies all semantic action categories accurately', () => {
  // 1. Thinking trigger
  assert.equal(core.classifyStepAction({ testId: 'thinking-collapsible-trigger', text: '思考了 9秒' }), 'thought');

  // 2. Skill reads override plain file reads
  const skillStep = makeGenericStep('read_file', { icon: 'description', aggregationKey: 'files' });
  assert.equal(
    core.classifyStepAction({ step: skillStep, text: '已分析modern-web-guidance/SKILL.md#L1-83' }),
    'skill',
  );
  assert.equal(
    core.classifyStepAction({
      step: makeGenericStep('read_file', { argumentsJson: '{"Path":"C:/Users/me/.gemini/skills/studio-doctor/SKILL.md"}' }),
      text: 'Read file',
    }),
    'skill',
  );

  // 3. MCP tool calls (prefix, resource tools, and external toolSource)
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('mcp_gemini-api_gemini_search_docs', { toolSource: 2 }), text: 'Search docs' }),
    'mcp',
  );
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('read_resource', { toolSource: 1 }), text: 'Read resource' }),
    'mcp',
  );
  assert.equal(
    core.classifyStepAction({ step: { step: { case: 'mcpTool', value: {} } }, text: 'MCP call' }),
    'mcp',
  );

  // 4. Terminal commands
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('run_command', { icon: 'terminal', aggregationKey: 'terminal' }), text: '已运行 npm test' }),
    'terminal',
  );
  assert.equal(core.classifyStepAction({ text: 'Ran unit test suite' }), 'terminal');

  // 5. File edits / creations
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('edit_file', { icon: 'edit', aggregationKey: 'edits' }), text: '已编辑 src/cdp.js' }),
    'edit',
  );
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('write_file', { icon: 'edit', aggregationKey: 'edits' }), text: '已创建 test.mjs' }),
    'edit',
  );

  // 6. Search & listing
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('grep_search', { icon: 'search' }), text: '已搜索 pattern' }),
    'search',
  );
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('search_web'), text: 'Searching web' }),
    'search',
  );

  // 7. Regular file reads
  assert.equal(
    core.classifyStepAction({ step: makeGenericStep('read_file', { icon: 'description', aggregationKey: 'files' }), text: '已分析PLAN.md#L1-142' }),
    'file',
  );

  // 8. Subagents / swarm / tool groups
  assert.equal(core.classifyStepAction({ step: makeGenericStep('swarm'), text: 'Swarm worker' }), 'agent');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: 'Explored files, ran commands' }), 'group');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: '已探索文件，已运行命令，已编辑文件' }), 'group');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: 'Ran 3 commands' }), 'terminal');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: '已运行 3 条命令' }), 'terminal');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: 'Edited 2 files' }), 'edit');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: '已编辑 2 个文件' }), 'edit');
  assert.equal(core.classifyStepAction({ testId: 'tool-group-collapsible', text: 'Explored 4 files' }), 'file');

  // 9. Non-tool steps return null
  assert.equal(core.classifyStepAction({ step: makePlannerStep({ response: 'Done.' }), text: 'Done.' }), null);
  assert.equal(core.classifyStepAction({ step: { step: { case: 'errorMessage', value: {} } }, text: 'Error' }), null);
});

test('stream-steps-core summarizes Worked-for segments accurately and excludes hidden meta tools & final reply', () => {
  const segmentSteps = [
    { step: { case: 'systemMessage', value: {} } },
    makePlannerStep({ thinking: 'First plan...' }),
    makeGenericStep('update_focus', { hidden: true }),
    makeGenericStep('update_steps', { hidden: true }),
    makeGenericStep('read_file', { icon: 'description' }),
    makeGenericStep('read_file', { icon: 'description' }),
    // Intermediate progress update before more tool calls -> counts as progress!
    makePlannerStep({ thinking: 'Mid thought', response: 'Step 1 finished, moving to edits.' }),
    makeGenericStep('edit_file', { icon: 'edit' }),
    makeGenericStep('run_command', { icon: 'terminal' }),
    // Final reply at tail (no subsequent work, no toolCalls) -> NOT counted as intermediate progress, but its thinking IS counted!
    makePlannerStep({ thinking: 'Final wrap-up thought', response: 'All done! Here is the summary.' }),
  ];

  const counts = core.summarizeWorkedForSteps(segmentSteps);
  assert.deepEqual(counts, { progress: 1, tools: 4, thoughts: 3 });

  assert.equal(core.formatWorkedForSummary(counts, 'zh-CN'), '· 1 条进度 · 4 步工具 · 3 次思考');
  assert.equal(core.formatWorkedForSummary(counts, 'zh-TW'), '· 1 則進度 · 4 步工具 · 3 次思考');
  assert.equal(core.formatWorkedForSummary(counts, 'yue'), '· 1 條進度 · 4 步工具 · 3 次思考');
  assert.equal(core.formatWorkedForSummary(counts, 'en'), '· 1 update · 4 tools · 3 thoughts');
  assert.equal(core.formatWorkedForSummary(counts, 'ja'), '· 進捗 1件 · ツール 4件 · 思考 3回');

  // Singular / zero omission
  assert.equal(core.formatWorkedForSummary({ progress: 0, tools: 1, thoughts: 1 }, 'en'), '· 1 tool · 1 thought');
  assert.equal(core.formatWorkedForSummary({ progress: 0, tools: 0, thoughts: 0 }, 'zh-CN'), '');
});

test('cdp config schema validates stepTimelineStyle and workedForSummary', () => {
  assert.equal(cdp.DEFAULT_CONFIG.stepTimelineStyle, 'card');
  assert.equal(cdp.DEFAULT_CONFIG.workedForSummary, true);
  assert.equal(cdp.validateConfigSetting('stepTimelineStyle', 'guide'), true);
  assert.equal(cdp.validateConfigSetting('stepTimelineStyle', 'card'), true);
  assert.equal(cdp.validateConfigSetting('stepTimelineStyle', 'off'), true);
  assert.equal(cdp.validateConfigSetting('stepTimelineStyle', 'invalid'), false);
  assert.equal(cdp.validateConfigSetting('workedForSummary', true), true);
  assert.equal(cdp.validateConfigSetting('workedForSummary', false), true);
  assert.equal(cdp.validateConfigSetting('workedForSummary', 'yes'), false);

  const sanitized = cdp.sanitizeConfig({ stepTimelineStyle: 'bogus', workedForSummary: false });
  assert.equal(sanitized.stepTimelineStyle, 'card');
  assert.equal(sanitized.workedForSummary, false);
});

test('style.css stream step rules contain zero :has() selectors', () => {
  const idx = STYLE_CSS.indexOf('Stream Step Visual Upgrade');
  assert.ok(idx > 0, 'style.css should contain Stream Step Visual Upgrade section');
  const section = STYLE_CSS.slice(idx);
  assert.equal(section.includes(':has('), false, 'new stream step CSS must not use :has()');
});

function createMiniDom() {
  function matchSingle(el, raw) {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      while (cur) {
        if (matchSingle(cur, parts[0])) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    let rest = s;
    const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName !== tagM[1].toUpperCase()) return false;
      rest = rest.slice(tagM[1].length);
    }
    const tokRe = /(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\])/g;
    let m;
    let matchedAny = Boolean(tagM);
    while ((m = tokRe.exec(rest)) !== null) {
      matchedAny = true;
      const tok = m[1];
      if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else if (tok.startsWith('#')) {
        if (el.id !== tok.slice(1)) return false;
      } else {
        const am = tok.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!am) return false;
        const v = el.getAttribute(am[1]);
        if (am[2] === undefined) {
          if (v === null) return false;
        } else if (v !== am[2]) {
          return false;
        }
      }
    }
    return matchedAny;
  }

  function makeEl(tag, { className = '', attrs = {}, text = '' } = {}) {
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      parentElement: null,
      _text: text,
      get childNodes() {
        return this._text ? [{ nodeType: 3, nodeValue: this._text, textContent: this._text }, ...this.children] : this.children;
      },
      get firstElementChild() {
        return this.children[0] || null;
      },
      get lastElementChild() { return this.children.at(-1) || null; },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get textContent() {
        return this.children.length ? this._text + this.children.map((c) => c.textContent).join('') : this._text;
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      classList: {
        add: (...cs) => cs.forEach((c) => c && classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
      },
      style: {
        setProperty() {},
        removeProperty() {},
        getPropertyValue: () => '',
      },
      isConnected: true,
      getAttributeNames: () => [...attrMap.keys()],
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      removeAttribute: (k) => attrMap.delete(k),
      hasAttribute: (k) => attrMap.has(k),
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      append(...nodes) {
        nodes.forEach((n) => this.appendChild(n));
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      },
      matches(sel) {
        return sel.split(',').some((p) => matchSingle(this, p));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 600, bottom: 32, width: 600, height: 32 }),
    };
    return el;
  }

  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.append(head, body);

  const document = {
    documentElement: docEl,
    head,
    body,
    hidden: false,
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    getElementById: (id) => docEl.querySelector(`[id="${id}"]`),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
    createTreeWalker: () => ({ nextNode: () => null }),
  };

  const timers = new Set();
  const sandbox = {
    window: null,
    document,
    globalThis: null,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    CSS: { supports: () => true },
    performance: { now: () => Date.now() },
    getComputedStyle: () => ({ backgroundColor: 'rgb(255,255,255)', color: 'rgb(20,20,19)' }),
    requestAnimationFrame: (fn) => {
      const id = setTimeout(() => { timers.delete(id); fn(Date.now()); }, 0);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { clearTimeout(id); timers.delete(id); },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, Math.min(ms || 0, 20));
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    Math,
    Date,
    Set,
    Map,
    WeakMap,
    WeakSet,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.navigator = { language: 'zh-CN', userAgent: 'Mozilla/5.0' };
  sandbox.location = { href: 'https://127.0.0.1:2342/c/test' };
  sandbox.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

  return {
    sandbox,
    docEl,
    body,
    makeEl,
    cleanup() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      try { sandbox.__agClaudeStudio?.destroy?.(); } catch {}
    },
  };
}

test('ui-runtime tags semantic step icons, expanded guide bodies, and Worked-for summaries (with & without plan chip) and cleans up cleanly', async () => {
  const dom = createMiniDom();
  try {
    // 1. Worked-for WITHOUT plan chip (collapsed, reading Fiber segment.steps)
    const wfWrap1 = dom.makeEl('div', { className: 'relative' });
    const wfBtn1 = dom.makeEl('button', {
      className: 'group flex items-center gap-1 w-full',
      attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'false' },
      text: '已运行 2分钟',
    });
    wfBtn1.__reactFiber$test = {
      return: {
        memoizedProps: {
          segment: {
            steps: [
              makePlannerStep({ thinking: 'Plan A' }),
              makeGenericStep('read_file'),
              makeGenericStep('edit_file'),
              makeGenericStep('run_command'),
              makePlannerStep({ response: 'Done.' }),
            ],
          },
        },
      },
    };
    wfWrap1.appendChild(wfBtn1);

    // 2. Worked-for WITH plan chip (row summary goes on parent flex row)
    const wfOuter2 = dom.makeEl('div', { className: 'relative' });
    const wfRow2 = dom.makeEl('div', { className: 'flex min-w-0 items-center' });
    const wfBtn2 = dom.makeEl('button', {
      className: 'group flex items-center gap-1 w-auto shrink-0',
      attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' },
      text: '已运行 5分钟',
    });
    const planChip = dom.makeEl('button', {
      attrs: { 'data-testid': 'step-plan-chip' },
      text: '4/4 步',
    });
    wfBtn2.__reactFiber$test = {
      return: {
        memoizedProps: {
          segment: {
            steps: [
              makePlannerStep({ thinking: 'T1', response: 'Progress 1' }),
              makeGenericStep('update_steps', { hidden: true }),
              makeGenericStep('run_command'),
              makeGenericStep('mcp_docs_search', { toolSource: 2 }),
            ],
          },
        },
      },
    };
    wfRow2.append(wfBtn2, planChip);
    const wfBody2 = dom.makeEl('div', { className: 'overflow-y-auto pl-3 pt-0.5' });

    // Inside expanded wfBody2: a thinking block + 3 tool steps (skill read, terminal, mcp)
    const thinkWrap = dom.makeEl('div', { className: 'relative' });
    const thinkBtn = dom.makeEl('button', {
      attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' },
      text: '思考了 9秒',
    });
    const thinkBody = dom.makeEl('div', { className: 'overflow-y-auto pl-3 pt-0.5', text: 'Thinking text...' });
    thinkWrap.append(thinkBtn, thinkBody);

    const stepSkill = dom.makeEl('div', { className: 'flex flex-row', attrs: { 'data-step-index': '10' } });
    const stepSkillRow = dom.makeEl('div', { className: 'group flex w-full min-w-0 items-center', text: '已分析modern-web-guidance/SKILL.md' });
    stepSkill.__reactFiber$test = { return: { memoizedProps: { step: makeGenericStep('read_file', { icon: 'description' }) } } };
    stepSkill.appendChild(stepSkillRow);

    const stepCmd = dom.makeEl('div', { className: 'flex flex-row', attrs: { 'data-step-index': '11' } });
    const stepCmdRow = dom.makeEl('div', {
      className: 'group flex w-full min-w-0 items-center',
      attrs: { role: 'button', 'aria-expanded': 'true' },
      text: '已运行 npm test',
    });
    const stepCmdDetail = dom.makeEl('div', { text: '341 passed' });
    stepCmd.__reactFiber$test = { return: { memoizedProps: { step: makeGenericStep('run_command', { icon: 'terminal' }) } } };
    stepCmd.append(stepCmdRow, stepCmdDetail);

    const stepMcp = dom.makeEl('div', { className: 'flex flex-row', attrs: { 'data-step-index': '12' } });
    const stepMcpRow = dom.makeEl('div', { className: 'group flex w-full min-w-0 items-center', text: 'Search docs' });
    stepMcp.__reactFiber$test = { return: { memoizedProps: { step: makeGenericStep('mcp_gemini-api_gemini_search_docs', { toolSource: 2 }) } } };
    stepMcp.appendChild(stepMcpRow);

    wfBody2.append(thinkWrap, stepSkill, stepCmd, stepMcp);
    wfOuter2.append(wfRow2, wfBody2);

    dom.body.append(wfWrap1, wfOuter2);

    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      stepTimelineStyle: 'guide',
      workedForSummary: true,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
    };
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

    assert.equal(dom.docEl.getAttribute('data-ag-cs-step-timeline'), 'guide');
    assert.equal(dom.docEl.getAttribute('data-ag-cs-wf-summary'), 'on');

    // Worked-for summaries (both variants)
    assert.equal(wfBtn1.getAttribute('data-ag-cs-wf-text'), '· 3 步工具 · 1 次思考');
    assert.equal(wfBtn2.hasAttribute('data-ag-cs-wf-text'), false);
    assert.equal(wfRow2.getAttribute('data-ag-cs-wf-row-summary'), '· 1 条进度 · 2 步工具 · 1 次思考');

    // Step icons & expanded guide bodies
    assert.equal(thinkBtn.getAttribute('data-ag-cs-step-icon'), 'thought');
    assert.equal(thinkBody.getAttribute('data-ag-cs-step-body'), 'thought');
    assert.equal(wfBody2.getAttribute('data-ag-cs-step-body'), 'steps');
    assert.equal(stepSkillRow.getAttribute('data-ag-cs-step-icon'), 'skill');
    assert.equal(stepCmdRow.getAttribute('data-ag-cs-step-icon'), 'terminal');
    assert.equal(stepCmdDetail.getAttribute('data-ag-cs-step-body'), 'tool-detail');
    assert.equal(stepMcpRow.getAttribute('data-ag-cs-step-icon'), 'mcp');

    // Switch to card mode & English language dynamically
    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'card', language: 'en' });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-step-timeline'), 'card');
    assert.equal(wfBtn1.getAttribute('data-ag-cs-wf-text'), '· 3 tools · 1 thought');
    assert.equal(wfRow2.getAttribute('data-ag-cs-wf-row-summary'), '· 1 update · 2 tools · 1 thought');

    // Disable both switches -> all tags removed cleanly
    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'off', workedForSummary: false });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(dom.docEl.getAttribute('data-ag-cs-step-timeline'), 'off');
    assert.equal(dom.docEl.getAttribute('data-ag-cs-wf-summary'), 'off');
    assert.equal(wfBtn1.hasAttribute('data-ag-cs-wf-text'), false);
    assert.equal(wfRow2.hasAttribute('data-ag-cs-wf-row-summary'), false);
    assert.equal(thinkBtn.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(thinkBody.hasAttribute('data-ag-cs-step-body'), false);
    assert.equal(wfBody2.hasAttribute('data-ag-cs-step-body'), false);
    assert.equal(stepSkillRow.hasAttribute('data-ag-cs-step-icon'), false);

    // Re-enable and run REMOVE_EXPRESSION -> complete teardown
    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'guide', workedForSummary: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(wfBtn1.hasAttribute('data-ag-cs-wf-text'), true);
    vm.runInContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(dom.docEl.hasAttribute('data-ag-cs-step-timeline'), false);
    assert.equal(dom.docEl.hasAttribute('data-ag-cs-wf-summary'), false);
    assert.equal(wfBtn1.hasAttribute('data-ag-cs-wf-text'), false);
    assert.equal(thinkBtn.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(dom.sandbox.__agCsStreamStepsCore, undefined);
  } finally {
    dom.cleanup();
  }
});

test('computeSegmentSignature avoids same-length collisions and streaming churn', () => {
  const segA = [
    makePlannerStep({ thinking: 'T1' }),
    makeGenericStep('read_file'),
    makeGenericStep('run_command'),
  ];
  const segB = [
    makeGenericStep('read_file'),
    makeGenericStep('edit_file'),
    makeGenericStep('run_command'),
  ];
  assert.notEqual(core.computeSegmentSignature(segA), core.computeSegmentSignature(segB));

  // Streaming text growth in thinking / response does not churn signature once non-empty
  const stream1 = [makePlannerStep({ thinking: 'A', response: 'Hi' })];
  const stream2 = [makePlannerStep({ thinking: 'A much longer thought...', response: 'Hi there, full answer' })];
  assert.equal(core.computeSegmentSignature(stream1), core.computeSegmentSignature(stream2));

  // Mid-step flipping hidden or trailing plannerResponse gaining a visible toolCall invalidates signature
  const beforeHidden = [makeGenericStep('read_file'), makeGenericStep('run_command')];
  const afterHidden = [makeGenericStep('read_file', { hidden: true }), makeGenericStep('run_command')];
  assert.notEqual(core.computeSegmentSignature(beforeHidden), core.computeSegmentSignature(afterHidden));

  const beforeTc = [makePlannerStep({ response: 'Working...' })];
  const afterTc = [makePlannerStep({ response: 'Working...', toolCalls: [{ name: 'run_command' }] })];
  assert.notEqual(core.computeSegmentSignature(beforeTc), core.computeSegmentSignature(afterTc));
});

test('summarizeWorkedForSteps and classifyStepAction handle standalone thinking, non-tool cases, and meta-only toolCalls', () => {
  assert.equal(core.classifyStepAction({ stepCase: 'notifyUser', text: 'Ran command summary' }), null);
  assert.equal(core.classifyStepAction({ stepCase: 'taskBoundary', text: 'Edited files' }), null);
  assert.equal(core.classifyToolGroupText('已分析文件'), 'file');
  assert.equal(core.classifyToolGroupText('正在运行 Unit tests'), 'terminal');

  const counts = core.summarizeWorkedForSteps([
    { step: { case: 'thinking', value: {} } },
    makeGenericStep('read_file'),
    // Trailing plannerResponse with only meta update_steps call should not count as progress
    makePlannerStep({ response: 'Final reply', toolCalls: [{ name: 'update_steps' }] }),
  ]);
  assert.deepEqual(counts, { progress: 0, tools: 1, thoughts: 1 });
});

test('runtime edge cases: wfBtn reuse, Layout 1 nested plan-chip, tool-group inside step-index, 3-level native icon, and DOM fallback', async () => {
  const dom = createMiniDom();
  try {
    // 1. Layout 1 expanded body containing a nested step-plan-chip + earlier sibling overflow-y-auto
    const layout1Wrap = dom.makeEl('div', { className: 'relative' });
    const earlierScrollDiv = dom.makeEl('div', { className: 'overflow-y-auto', text: 'Earlier unrelated scroll container' });
    const wfBtn1 = dom.makeEl('button', {
      className: 'group flex items-center w-full',
      attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' },
      text: '已运行 12秒',
    });
    wfBtn1.__reactFiber$test = {
      return: {
        memoizedProps: {
          segment: {
            steps: [
              makePlannerStep({ thinking: 'T1' }),
              makeGenericStep('read_file'),
              makeGenericStep('run_command'),
            ],
          },
        },
      },
    };
    const layout1Body = dom.makeEl('div', { className: 'overflow-y-auto pl-3' });
    const nestedChip = dom.makeEl('button', { attrs: { 'data-testid': 'step-plan-chip' }, text: '1/1' });
    layout1Body.appendChild(nestedChip);
    layout1Wrap.append(earlierScrollDiv, wfBtn1, layout1Body);

    // 2. [data-step-index] wrapping tool-group-collapsible (must not overwrite icon or body="steps")
    const tgStep = dom.makeEl('div', { className: 'flex flex-col', attrs: { 'data-step-index': '20' } });
    const tgBtn = dom.makeEl('button', {
      className: 'group flex w-full min-w-0 items-center',
      attrs: { 'data-testid': 'tool-group-collapsible', 'aria-expanded': 'true' },
      text: '已探索文件，已运行命令，已编辑文件',
    });
    const tgBody = dom.makeEl('div', { className: 'overflow-y-auto pl-3' });
    tgStep.append(tgBtn, tgBody);

    // 3. Tool step with 3-level nested native SVG icon (must skip data-ag-cs-step-icon)
    const nativeIconStep = dom.makeEl('div', { className: 'flex flex-row', attrs: { 'data-step-index': '21' } });
    const nativeIconRow = dom.makeEl('div', { className: 'group flex w-full min-w-0 items-center', text: '已运行 npm test' });
    const span1 = dom.makeEl('span');
    const span2 = dom.makeEl('span');
    const svg = dom.makeEl('svg');
    span2.appendChild(svg);
    span1.appendChild(span2);
    nativeIconRow.appendChild(span1);
    nativeIconStep.__reactFiber$test = { return: { memoizedProps: { step: makeGenericStep('run_command') } } };
    nativeIconStep.appendChild(nativeIconRow);

    // 4. Fiber-less expanded worked-for-collapsible DOM fallback
    const fallbackWrap = dom.makeEl('div', { className: 'relative' });
    const wfFallbackBtn = dom.makeEl('button', {
      attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' },
      text: 'Worked for 8s',
    });
    const fallbackBody = dom.makeEl('div', { className: 'overflow-y-auto pl-3' });
    const fbThink = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought' });
    const fbTool1 = dom.makeEl('div', { attrs: { 'data-step-index': '1' }, text: 'Read a.js' });
    const fbTool2 = dom.makeEl('div', { attrs: { 'data-step-index': '2' }, text: 'Edit a.js' });
    fallbackBody.append(fbThink, fbTool1, fbTool2);
    fallbackWrap.append(wfFallbackBtn, fallbackBody);

    dom.body.append(layout1Wrap, tgStep, nativeIconStep, fallbackWrap);

    const cfg = {
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      stepTimelineStyle: 'guide',
      workedForSummary: true,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
    };
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

    // Layout 1: summary stays on wfBtn1, not block layout1Wrap; body is layout1Body, not earlierScrollDiv
    assert.equal(wfBtn1.getAttribute('data-ag-cs-wf-text'), '· 2 步工具 · 1 次思考');
    assert.equal(layout1Wrap.hasAttribute('data-ag-cs-wf-row-summary'), false);
    assert.equal(earlierScrollDiv.hasAttribute('data-ag-cs-step-body'), false);
    assert.equal(layout1Body.getAttribute('data-ag-cs-step-body'), 'steps');

    // tool-group inside [data-step-index] preserves 'group' icon & 'steps' body
    assert.equal(tgBtn.getAttribute('data-ag-cs-step-icon'), 'group');
    assert.equal(tgBody.getAttribute('data-ag-cs-step-body'), 'steps');

    // 3-level nested native SVG icon is skipped
    assert.equal(nativeIconRow.hasAttribute('data-ag-cs-step-icon'), false);

    // Fiber-less fallback works
    assert.equal(wfFallbackBtn.getAttribute('data-ag-cs-wf-text'), '· 2 步工具 · 1 次思考');

    // Reusing wfBtn1 with a same-length but different segment refreshes summary; collapsing tgBtn clears body
    wfBtn1.__reactFiber$test.return.memoizedProps.segment.steps = [
      makeGenericStep('read_file'),
      makeGenericStep('edit_file'),
      makeGenericStep('run_command'),
    ];
    tgBtn.setAttribute('aria-expanded', 'false');
    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'guide' });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(wfBtn1.getAttribute('data-ag-cs-wf-text'), '· 3 步工具');
    assert.equal(tgBody.hasAttribute('data-ag-cs-step-body'), false);
  } finally {
    dom.cleanup();
  }
});

test('merged Fiber segments take precedence once, in order; malformed sections and React children are not traversed', () => {
  const progress = makePlannerStep({ response: 'About to read' });
  const read = makeGenericStep('read_file');
  const one = Object.freeze({ steps: Object.freeze([progress]) });
  const two = Object.freeze({ steps: Object.freeze([read]) });
  const props = Object.freeze({
    segment: one, segments: Object.freeze([null, one, {}, { steps: 'not steps' }, two]),
    get children() { throw new Error('React children must not be read'); },
  });
  const flat = core.getSegmentSteps(props);
  assert.deepEqual(flat, [progress, read]);
  assert.deepEqual(core.summarizeWorkedForSteps(flat), { progress: 1, tools: 1, thoughts: 0 });
  assert.equal(core.getSegmentSteps({ segment: one }), one.steps);
  assert.equal(core.getSegmentSteps({ segments: [null], segment: one }), one.steps);
  assert.deepEqual(core.getSegmentSteps({ segments: [] }), []);
  assert.equal(core.getSegmentSteps({ steps: [read], children: { props: { segment: two } } }), null);
  assert.equal(core.getSegmentSteps({ segments: [null, 1, {}] }), null);
});

test('group summaries count visible actions (not distinct files) in five locales', () => {
  const counts = core.summarizeToolGroupSteps([
    makeGenericStep('read_file'), makeGenericStep('grep_search'),
    makeGenericStep('run_command'), { step: { case: 'writeToFile' } },
    makeGenericStep('unknown'), makeGenericStep('update_steps'), makeGenericStep('edit_file', { hidden: true }),
    makePlannerStep({ response: 'done' }), { step: { case: 'contextSummary' } }, null, {},
  ]);
  assert.deepEqual(counts, { lookups: 2, commands: 1, edits: 1, other: 1 });
  for (const [lang, expected] of Object.entries({
    'zh-CN': '· 2 次查阅 · 1 条命令 · 1 次编辑 · 1 项其他操作',
    'zh-TW': '· 2 次查閱 · 1 道指令 · 1 次編輯 · 1 項其他操作',
    yue: '· 2 次查閱 · 1 條指令 · 1 次修改 · 1 項其他操作',
    en: '· 2 lookups · 1 command · 1 edit · 1 other action',
    ja: '· 参照 2件 · コマンド 1件 · 編集 1件 · その他 1件',
  })) assert.equal(core.formatToolGroupSummary(counts, lang), expected);
  assert.equal(core.formatToolGroupSummary({ commands: -1, edits: NaN, other: 0 }, 'en'), '');
  assert.equal(core.formatToolGroupSummary(core.summarizeToolGroupSteps(null), 'ja'), '');
});

// Exercise only this synchronous renderer domain so host changes and stale-marker
// removal can be checked between consecutive passes, without other plugins or timers.
function streamFixture() {
  const dom = createMiniDom();
  const cfg = { stepTimelineStyle: 'card', workedForSummary: true, language: 'en' };
  const runtime = { cfg, streamStepsCore: core, getLang: () => cfg.language,
    isOwnPluginNode: el => Boolean(el.closest('.ag-cs-thought-tr-bar, .ag-cs-fork-btn')) };
  const factory = require('../src/runtime/stream-steps.js');
  const api = vm.runInNewContext('(' + factory.toString() + ')(runtime)', { runtime, document: dom.sandbox.document });
  const tag = (tagName, attrs = {}, text = '', className = '') => dom.makeEl(tagName, { attrs, text, className });
  dom.docEl.setAttribute('data-ag-cs-style', '1');
  return { ...dom, cfg, tag, sync() { api.syncStreamStepVisuals(); api.syncWorkedForSummaries(); } };
}

test('timeline uses owned header candidates and immediate panel slots, not controls in replies or nested steps', () => {
  const { tag, body, sync } = streamFixture();
  const build = (...children) => {
    const step = tag('div', { 'data-step-index': '1' });
    body.appendChild(step);
    step.append(...children);
    return step;
  };
  const plugin = tag('button', {}, 'Ran plugin', 'ag-cs-fork-btn');
  const fallback = tag('button', { 'aria-expanded': 'true' }, 'Ran a test');
  const translation = tag('div', {}, '', 'ag-cs-thought-tr-bar');
  const detail = tag('div', {}, 'test output');
  build(plugin, fallback, translation, detail);
  const role = tag('div', { role: 'button' }, 'Edited notes');
  const layout = tag('div'); layout.appendChild(role); build(layout);
  const secondary = tag('button', {}, 'Read secondary');
  const preferred = tag('div', {}, 'Edited notes', 'group flex items-center');
  build(secondary, preferred);
  const nested = build(tag('button', {}, 'Ran nested'));
  nested.remove();
  const outerHeader = tag('button', {}, 'Read outer');
  build(nested, outerHeader);

  const shell = tag('div', { 'data-testid': 'agent-response' });
  const realHeader = tag('button', {}, 'Edited inside a message');
  body.appendChild(shell);
  shell.appendChild(build(realHeader));

  const unsafe = [];
  for (const [attrs, className] of [
    [{ 'data-testid': 'planner-response-text' }, ''],
    [{ 'data-testid': 'agent-response' }, ''],
    [{}, 'select-text md-divider-spacing'],
  ]) {
    const think = tag('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' });
    const answer = tag('div', attrs, 'Actual answer', className);
    const wrapper = tag('div'); wrapper.appendChild(answer);
    build(think, wrapper);
    const readMore = tag('button', { 'aria-expanded': 'true' }, 'Read more', className || 'group flex items-center');
    const response = tag('div', attrs, 'Answer', className);
    const readMoreBody = tag('div');
    build(response, readMore, readMoreBody);
    unsafe.push(wrapper, answer, readMore, readMoreBody);
  }
  const unrelated = tag('div', {}, '', 'overflow-y-auto');
  const trigger = tag('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' });
  build(trigger, tag('button', {}, 'Another control'), unrelated);
  sync();
  assert.equal(fallback.getAttribute('data-ag-cs-step-icon'), 'terminal');
  assert.equal(detail.getAttribute('data-ag-cs-step-body'), 'tool-detail');
  assert.equal(role.getAttribute('data-ag-cs-step-icon'), 'edit');
  assert.equal(realHeader.getAttribute('data-ag-cs-step-icon'), 'edit', 'agent-response can wrap real tool steps');
  assert.equal(preferred.getAttribute('data-ag-cs-step-icon'), 'edit');
  assert.equal(outerHeader.getAttribute('data-ag-cs-step-icon'), 'file');
  assert.equal(nested.firstElementChild.getAttribute('data-ag-cs-step-icon'), 'terminal');
  for (const el of [secondary, plugin, translation, unrelated, ...unsafe]) {
    assert.equal(el.hasAttribute('data-ag-cs-step-icon') || el.hasAttribute('data-ag-cs-step-body'), false);
  }
  fallback.setAttribute('aria-expanded', 'false');
  sync();
  assert.equal(detail.hasAttribute('data-ag-cs-step-body'), false);
});

test('merged card and group summaries are local, child-free, live, and clear on collapse, disable and orphan teardown', () => {
  const dom = streamFixture();
  const { tag, body, cfg, sync } = dom;
  const card = tag('div'), row = tag('div', {}, '', 'flex'), panel = tag('div');
  const wf = tag('button', { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' });
  const chip = tag('button', { 'data-testid': 'step-plan-chip' });
  const progress = makePlannerStep({ response: 'Next: editing' });
  const edit = makeGenericStep('edit_file'), run = makeGenericStep('run_command');
  const singular = { steps: [progress] };
  wf.__reactFiber$test = { stateNode: wf, return: { memoizedProps: {
    segment: singular, segments: [singular, { steps: [edit, run] }],
  } } };
  const group = (props, parent, boundary = null) => {
    const btn = tag('button', { 'data-testid': 'tool-group-collapsible' });
    btn.__reactFiber$test = { stateNode: btn, return: { stateNode: boundary, memoizedProps: props } };
    parent.appendChild(btn);
    return btn;
  };
  const grp = group({ toolGroup: { steps: [edit, run] } }, panel);
  const second = group({ group: { steps: [run] } }, panel);
  const noFiber = group(null, panel); delete noFiber.__reactFiber$test;
  const cardNotGroup = group({ segment: { steps: [run] }, groupSteps: [edit] }, panel);
  const bareSteps = group({ steps: [edit] }, panel);
  const pastBoundary = group({ groupSteps: [edit] }, panel, panel);
  const outside = group({ groupSteps: [run] }, body);
  // A legitimate expanded card may contain an intermediate response in an indexed step.
  const step = tag('div', { 'data-step-index': '2' });
  step.appendChild(tag('div', { 'data-testid': 'planner-response-text' }, 'Intermediate update'));
  panel.appendChild(step);
  row.append(wf, chip); card.append(row, panel); body.appendChild(card);

  const guarded = [wf, grp, second].map(btn => {
    const label = tag('span', {}, 'Host label'), chevron = tag('svg');
    btn.append(label, chevron);
    Object.freeze(btn.children);
    return () => {
      assert.equal(btn.children.length, 2);
      assert.equal(btn.children[0], label);
      assert.equal(btn.children[1], chevron);
      assert.equal(btn.textContent, 'Host label');
    };
  });
  const check = () => guarded.forEach(checkButton => checkButton());
  sync(); check();
  assert.equal(panel.getAttribute('data-ag-cs-step-body'), 'steps');
  assert.equal(row.getAttribute('data-ag-cs-wf-row-summary'), '· 1 update · 2 tools');
  assert.equal(grp.getAttribute('data-ag-cs-tool-counts'), '· 1 command · 1 edit');
  assert.equal(second.getAttribute('data-ag-cs-tool-counts'), '· 1 command');
  for (const btn of [noFiber, cardNotGroup, bareSteps, pastBoundary, outside]) {
    assert.equal(btn.hasAttribute('data-ag-cs-tool-counts'), false);
  }
  chip.remove();
  wf.remove(); panel.remove(); card.append(wf, panel); // host switches to direct layout
  cfg.language = 'ja';
  grp.__reactFiber$test.return.memoizedProps.toolGroup.steps = [run, run];
  delete second.__reactFiber$test;
  sync(); check();
  assert.equal(grp.getAttribute('data-ag-cs-tool-counts'), '· コマンド 2件');
  assert.equal(second.hasAttribute('data-ag-cs-tool-counts'), false);
  assert.equal(wf.getAttribute('data-ag-cs-wf-text'), '· 進捗 1件 · ツール 2件');
  assert.equal(row.hasAttribute('data-ag-cs-wf-row-summary'), false);
  wf.setAttribute('aria-expanded', 'false');
  sync(); check();
  assert.equal(grp.hasAttribute('data-ag-cs-tool-counts'), false);
  wf.setAttribute('aria-expanded', 'true');
  cfg.stepTimelineStyle = 'off';
  sync(); check();
  assert.equal(panel.hasAttribute('data-ag-cs-step-body'), false);
  assert.equal(grp.hasAttribute('data-ag-cs-tool-counts'), true, 'counts follow workedForSummary, not timeline style');
  cfg.workedForSummary = false;
  sync(); check();
  assert.equal(wf.hasAttribute('data-ag-cs-wf-text'), false);
  assert.equal(grp.hasAttribute('data-ag-cs-tool-counts'), false);
  cfg.workedForSummary = true;
  sync();
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox); // no live controller
  assert.equal(grp.hasAttribute('data-ag-cs-tool-counts'), false);
  check();
  assert.match(STYLE_CSS, /\[data-ag-cs-wf-text\] > span \+ svg:last-child\s*\{\s*order:\s*1;/);
  assert.match(STYLE_CSS, /content:\s*attr\(data-ag-cs-tool-counts\)/);
});

test('a missing card Fiber does not borrow conversation-wide segments', () => {
  const { tag, body, sync } = streamFixture();
  const view = tag('div', { 'data-testid': 'conversation-view' }), card = tag('div');
  const wf = tag('button', { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'false' });
  wf.__reactFiber$test = { stateNode: wf, return: { stateNode: card, return: { stateNode: view,
    return: { memoizedProps: { segments: [{ steps: [makeGenericStep('run_command')] }] } },
  } } };
  card.appendChild(wf); view.appendChild(card); body.appendChild(view);
  sync();
  assert.equal(wf.hasAttribute('data-ag-cs-wf-text'), false);
});

test('a missing expanded panel does not absorb an adjacent collapsed card or its retained groups', () => {
  const { tag, body, sync } = streamFixture();
  const expanded = tag('button', { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' });
  const card = tag('div'), header = tag('div'), retained = tag('div');
  const collapsed = tag('button', { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'false' });
  const group = tag('button', { 'data-testid': 'tool-group-collapsible' });
  group.__reactFiber$test = { memoizedProps: { groupSteps: [makeGenericStep('run_command')] } };
  header.appendChild(collapsed); retained.appendChild(group); card.append(header, retained); body.append(expanded, card);
  sync();
  assert.equal(card.hasAttribute('data-ag-cs-step-body'), false);
  assert.equal(group.hasAttribute('data-ag-cs-tool-counts'), false);
});

test('conversation stylesheet runs preserve cascade barriers, CSSOM edits, ownership and teardown', () => {
  const dom = createMiniDom();
  const { sandbox, makeEl, body } = dom;
  const doc = sandbox.document;
  const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  body.append(view);
  const marker = 'data-ag-cs-duplicate-style';
  let onRecords, onStyleAttribute;
  sandbox.MutationObserver = class {
    constructor(fn) { this.fn = fn; }
    observe(target, opts) {
      if (opts.attributeFilter?.includes('aria-expanded')) onRecords = this.fn;
      if (target.tagName === 'STYLE' && opts.attributes) onStyleAttribute = this.fn;
    }
    disconnect() {}
  };
  const css = '.x { color: red; }';
  function style(parent = view, { text = css, attrs = {}, rule = text, disabled = false } = {}) {
    const el = makeEl('style', { text, attrs });
    el.namespaceURI = 'http://www.w3.org/1999/xhtml';
    el.sheet = { ownerNode: el, href: null, media: { mediaText: '' }, disabled,
      cssRules: [{ type: 1, cssRules: [], cssText: rule }] };
    parent.append(el);
    return el;
  }
  Object.defineProperty(doc, 'styleSheets', { get: () => doc.querySelectorAll('style').map(n => n.sheet).filter(Boolean) });
  const pendingLink = makeEl('link', { attrs: { rel: 'stylesheet' } });
  const a = style(), b = style();
  view.append(pendingLink);
  const c = style(), d = style();
  const edited = style(view, { rule: '.x { color: blue; }' });
  const scoped = style(view, { attrs: { scoped: '' } });
  const conditional = style(view, { attrs: { media: 'print' } });
  const named = style(view, { attrs: { id: 'named-host-style' } });
  const off = style(view, { disabled: true });
  const cloned = style(view, { attrs: { [marker]: '1' }, disabled: true });
  const group1 = style(view, { text: '@layer ui { .x { color: red } }' });
  const group2 = style(view, { text: group1.textContent });
  const plugin = makeEl('div', { className: 'ag-cs-inline-stats' });
  view.append(plugin);
  const own1 = style(plugin), own2 = style(plugin);
  const elsewhere = makeEl('div'); body.append(elsewhere);
  const outside1 = style(elsewhere), outside2 = style(elsewhere);
  const originalChildren = [...view.children];
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'en', stepTimelineStyle: 'guide' }), sandbox);
    assert.deepEqual(view.children, originalChildren, 'no host nodes moved or removed');
    for (const el of [b, d]) {
      assert.equal(el.sheet.disabled, true);
      assert.equal(el.getAttribute(marker), '1');
    }
    for (const el of [a, c, edited, scoped, conditional, named, group1, group2, own1, own2, outside1, outside2]) {
      assert.equal(el.sheet.disabled, false);
      assert.equal(el.hasAttribute(marker), false);
    }
    assert.equal(off.hasAttribute(marker), false);
    let writes = 0;
    const set = b.setAttribute;
    b.setAttribute = (...args) => { writes++; set(...args); };
    const change = target => onRecords([{ type: 'childList', target, addedNodes: [], removedNodes: [] }]);
    change(a);
    assert.equal(writes, 0, 'steady-state stylesheet scans do not write marker attributes');
    a.setAttribute('media', 'print');
    onStyleAttribute();
    assert.equal(b.sheet.disabled, false, 'an attribute edit to the canonical style restores its neighbor');
    a.removeAttribute('media'); change(a);
    a.textContent = a.sheet.cssRules[0].cssText = '.x { color: green; }';
    change(a);
    assert.equal(b.sheet.disabled, false, 'a formerly redundant neighbor now matters');
    assert.equal(b.hasAttribute(marker), false);
    a.textContent = a.sheet.cssRules[0].cssText = css;
    change(a);
    assert.equal(b.sheet.disabled, true);
    c.sheet.cssRules[0].cssText = '.x { color: blue; }';
    change(c);
    assert.equal(d.sheet.disabled, false, 'CSSOM may differ even with identical source text');
    b.remove();
    onRecords([{ type: 'childList', target: view, addedNodes: [], removedNodes: [b] }]);
    assert.equal(b.sheet.disabled, false, 'detached host subtree is safe to recycle');
    assert.equal(b.hasAttribute(marker), false);
    c.sheet.cssRules[0].cssText = css;
    change(c);
    assert.equal(d.sheet.disabled, true);
    sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'off' });
    assert.equal(d.sheet.disabled, false);
    sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'card' });
    assert.equal(d.sheet.disabled, true);
    const oldSheet = d.sheet;
    d.sheet = { ...oldSheet, disabled: true }; // Host replaced the sheet and independently disabled it.
    change(d);
    assert.equal(oldSheet.disabled, false);
    assert.equal(d.sheet.disabled, true);
    assert.equal(d.hasAttribute(marker), false);
    const e = style(), f = style();
    change(f);
    assert.equal(e.sheet.disabled, false);
    assert.equal(f.sheet.disabled, true);
    f.removeAttribute(marker); // Host reconciled attributes before the controller disappeared.
    // Simulate an interrupted runtime: the standalone CDP sweep also validates sheet identity.
    vm.runInContext('(' + require('../src/ui-runtime.js').clearRuntimeDom.toString() + ')()', sandbox);
    assert.equal(f.sheet.disabled, false);
    assert.equal(f.hasAttribute(marker), false);
    for (const el of [off, cloned, d]) assert.equal(el.sheet.disabled, true, 'never enable an independently disabled sheet');
    assert.doesNotThrow(() => sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'off' }));
    assert.doesNotThrow(() => sandbox.__agClaudeStudio.destroy());
  } finally { dom.cleanup(); }
});

test('only closing the final Worked-for trims its turn; reopen, new turn, toggle-off and removal restore it', () => {
  const dom = createMiniDom();
  const { sandbox, makeEl, body } = dom;
  const view = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const list = makeEl('div', { className: 'relative flex flex-col gap-y-3' });
  view.append(list); body.append(view);
  function turn(expanded) {
    const response = makeEl('div', { attrs: { 'data-testid': 'agent-response' } });
    const button = makeEl('button', { attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': String(expanded) } });
    response.append(button); list.append(response);
    return { response, button };
  }
  const first = turn(true), last = turn(false);
  const attr = 'data-ag-cs-collapsed-last-turn';
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'en', stepTimelineStyle: 'guide' }), sandbox);
    const sync = (patch = {}) => sandbox.__agClaudeStudio.refreshConfig(patch);
    const expand = (x, v) => { x.button.setAttribute('aria-expanded', String(v)); sync(); };
    assert.equal(last.response.hasAttribute(attr), false, 'a native default-collapsed header is not a collapse event');
    expand(first, false);
    assert.equal(first.response.hasAttribute(attr), false);
    expand(last, true); expand(last, false);
    assert.equal(last.response.getAttribute(attr), '1');
    expand(last, true);
    assert.equal(last.response.hasAttribute(attr), false);
    expand(last, false);
    const next = turn(true); sync();
    assert.equal(last.response.hasAttribute(attr), false);
    expand(next, false);
    assert.equal(next.response.hasAttribute(attr), true);
    sync({ stepTimelineStyle: 'off' });
    assert.equal(next.response.hasAttribute(attr), false);
    sync({ stepTimelineStyle: 'card' }); expand(next, true); expand(next, false);
    vm.runInContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(next.response.hasAttribute(attr), false);
    assert.match(STYLE_CSS, /\[data-ag-cs-collapsed-last-turn="1"\]:last-child\s*\{\s*min-height: 0 !important;/);
  } finally { dom.cleanup(); }
});

test('systemMessage background-task finished rows get monochrome step icons while ordinary system messages stay untouched', async () => {
  const makeSysTaskStep = ({
    eventType = 'task_notification',
    status = 3,
    title = 'Run full unit test suite finished',
    hidden = false,
    showOnError = false,
    icon = '',
    aggregationKey = '',
    blocks = [{ block: { case: 'terminal', value: { command: 'npm test', exitCode: 0 } } }],
  } = {}) => ({
    type: 101,
    status,
    step: {
      case: 'systemMessage',
      value: {
        eventType,
        message: '[Message] sender=cid/task-1 content=Task finished',
        renderInfo: { title, hidden, showOnError, icon, aggregationKey, contentBlocks: blocks },
      },
    },
  });

  // 1. Core classification: terminal task_notification -> 'terminal', non-terminal task_notification -> 'agent'
  const termTaskStep = makeSysTaskStep({ title: 'Run full unit test suite in review-pr43 finished' });
  const subTaskStep = makeSysTaskStep({ title: 'Final GPT-6.3-Astra verification of PR 43 hardening finished', blocks: [] });
  const hiddenTaskStep = makeSysTaskStep({ hidden: true });
  const plainSysStep = { type: 101, status: 3, step: { case: 'systemMessage', value: { message: 'Reminder: work efficiently.' } } };
  const errorSysStep = { type: 101, status: 3, step: { case: 'systemMessage', value: { eventType: 'error_notice', renderInfo: { title: 'Command failed', hidden: false } } } };

  assert.equal(core.classifyStepAction({ step: termTaskStep, text: 'Run full unit test suite in review-pr43 finished' }), 'terminal');
  assert.equal(core.classifyStepAction({ step: subTaskStep, text: 'Final GPT-6.3-Astra verification of PR 43 hardening finished' }), 'agent');
  assert.equal(core.classifyStepAction({ step: hiddenTaskStep, text: 'Hidden task finished' }), null);
  assert.equal(core.classifyStepAction({ step: plainSysStep, text: 'Reminder: work efficiently.' }), null);
  assert.equal(core.classifyStepAction({ step: errorSysStep, text: 'Command failed' }), null);
  assert.equal(core.classifyStepAction({ stepCase: 'systemMessage', text: 'Something finished' }), null);

  // Completed background terminal task_notification keeps 'terminal' icon even when command exited non-zero (matching foreground run_command)
  assert.equal(
    core.classifyStepAction({
      step: makeSysTaskStep({
        status: 'CORTEX_STEP_STATUS_DONE',
        title: 'Fetch Issue 42 details from GitHub finished',
        blocks: [{ block: { case: 'terminal', value: { cmd: 'curl.exe -sS ...', exitCode: 1 } } }],
      }),
      text: 'Fetch Issue 42 details from GitHub finished',
    }),
    'terminal',
    'DONE terminal task_notification with non-zero exitCode should still get terminal icon'
  );
  assert.equal(
    core.classifyStepAction({
      step: makeSysTaskStep({
        title: 'Fetch Issue 42 details from GitHub finished · Exited with code 1',
        blocks: [{ block: { case: 'terminal', value: { cmd: 'curl.exe -sS ...', exitCode: 1 } } }],
      }),
      text: 'Fetch Issue 42 details from GitHub finished · Exited with code 1',
    }),
    'terminal',
    'DONE terminal task_notification with finished title and Exited with code 1 suffix should still get terminal icon'
  );

  // P2-01: task_notification with error/running/hidden/non-completion signals MUST still return null
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ showOnError: true }), text: 'Run full unit test suite finished' }), null);
  assert.equal(
    core.classifyStepAction({
      step: makeSysTaskStep({
        showOnError: true,
        blocks: [{ block: { case: 'terminal', value: { command: 'npm test', exitCode: 1 } } }],
      }),
      text: 'Run full unit test suite finished',
    }),
    null
  );
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 4 }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 2 }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 1 }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 'CORTEX_STEP_STATUS_ERROR' }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 'CORTEX_STEP_STATUS_RUNNING' }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 'CORTEX_STEP_STATUS_PENDING' }), text: 'Run full unit test suite finished' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ status: 'CORTEX_STEP_STATUS_CANCELED' }), text: 'Run full unit test suite finished' }), null);
  assert.equal(
    core.classifyStepAction({
      step: makeSysTaskStep({
        title: 'Command exited with code 1',
        blocks: [{ block: { case: 'terminal', value: { command: 'npm test', exitCode: 1 } } }],
      }),
      text: 'Command exited with code 1',
    }),
    null,
    'Terminal notice without completion wording must still return null'
  );
  assert.equal(
    core.classifyStepAction({
      step: makeSysTaskStep({
        title: 'Finished with errors',
        blocks: [{ block: { case: 'terminal', value: { command: 'npm test', exitCode: 1 } } }],
      }),
      text: 'Finished with errors',
    }),
    null,
    'Terminal notice with error wording must still return null'
  );
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Command failed', blocks: [] }), text: 'Command failed' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Still running', blocks: [] }), text: 'Still running' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Running tests...', blocks: [] }), text: 'Running tests...' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Finished with errors', blocks: [] }), text: 'Finished with errors' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Task completed with exit code 1', blocks: [] }), text: 'Task completed with exit code 1' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Task completed with exit code 0', blocks: [] }), text: 'Task completed with exit code 0' }), 'agent');
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: 'Running tests finished', blocks: [] }), text: 'Running tests finished' }), 'agent');
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: '任务已完成，退出码 1', blocks: [] }), text: '任务已完成，退出码 1' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: '任務已完成，退出碼：2', blocks: [] }), text: '任務已完成，退出碼：2' }), null);
  assert.equal(core.classifyStepAction({ step: makeSysTaskStep({ title: '任务已完成，退出码 0', blocks: [] }), text: '任务已完成，退出码 0' }), 'agent');

  // Worked-for / tool-group counters must still exclude systemMessage from tool counts
  assert.equal(core.isVisibleToolStep(termTaskStep), false);
  assert.equal(core.isVisibleToolStep(subTaskStep), false);
  assert.deepEqual(core.summarizeWorkedForSteps([termTaskStep, subTaskStep, makeGenericStep('run_command')]), {
    progress: 0,
    tools: 1,
    thoughts: 0,
  });

  // 2. Runtime DOM tagging, P2-02 toolbar guard, native icon guard, workingDots coexistence, and clean teardown
  const dom = createMiniDom();
  try {
    const view = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });

    // Collapsible terminal task_notification row (.group.flex.items-center)
    const stepTerm = dom.makeEl('div', { attrs: { 'data-step-index': '301' } });
    const rowTerm = dom.makeEl('div', {
      className: 'group flex items-center',
      attrs: { role: 'button', 'aria-expanded': 'false' },
      text: 'Run full unit test suite in review-pr43 finished',
    });
    stepTerm.__reactFiber$test = { return: { memoizedProps: { step: termTaskStep } } };
    stepTerm.appendChild(rowTerm);

    // Non-collapsible single-line sub-task notification row (div.flex.items-center without .group/button)
    const stepSub = dom.makeEl('div', { attrs: { 'data-step-index': '302' } });
    const rowSub = dom.makeEl('div', {
      className: 'flex items-center',
      text: 'Final GPT-6.3-Astra verification of PR 43 hardening finished',
    });
    stepSub.__reactFiber$test = { return: { memoizedProps: { step: subTaskStep } } };
    stepSub.appendChild(rowSub);

    // P2-02 (a): Action toolbar sibling ('Copy') before actual title div -> icon must attach ONLY to title div, never Copy!
    const bgTitleStep = makeSysTaskStep({ title: 'Background task finished', blocks: [] });
    const stepCopyToolbar = dom.makeEl('div', { attrs: { 'data-step-index': '305' } });
    const copyToolbarDiv = dom.makeEl('div', { className: 'flex items-center', text: 'Copy' });
    const bgTitleDiv = dom.makeEl('div', { text: 'Background task finished' });
    stepCopyToolbar.__reactFiber$test = { return: { memoizedProps: { step: bgTitleStep } } };
    stepCopyToolbar.append(copyToolbarDiv, bgTitleDiv);

    // P2-02 (b): Nested wrapper with button toolbar + inner title row -> must tag innermost title row, never button or outer wrapper!
    const stepNestedWrap = dom.makeEl('div', { attrs: { 'data-step-index': '306' } });
    const outerWrap = dom.makeEl('div', { className: 'wrapper' });
    const copyBtn = dom.makeEl('button', { text: 'Copy' });
    const innerTitleRow = dom.makeEl('div', { className: 'flex items-center' });
    innerTitleRow.appendChild(dom.makeEl('span', { text: 'Background task finished' }));
    outerWrap.append(copyBtn, innerTitleRow);
    stepNestedWrap.__reactFiber$test = { return: { memoizedProps: { step: bgTitleStep } } };
    stepNestedWrap.appendChild(outerWrap);

    // P2-02 (c): No unambiguous matching title row -> skip mounting icon completely!
    const stepUnmatched = dom.makeEl('div', { attrs: { 'data-step-index': '307' } });
    const unmatchedCopy = dom.makeEl('div', { className: 'flex items-center', text: 'Copy' });
    stepUnmatched.__reactFiber$test = { return: { memoizedProps: { step: bgTitleStep } } };
    stepUnmatched.appendChild(unmatchedCopy);

    // Ordinary systemMessage row -> must NOT be tagged
    const stepPlain = dom.makeEl('div', { attrs: { 'data-step-index': '303' } });
    const rowPlain = dom.makeEl('div', { className: 'group flex items-center', text: 'Model switched' });
    stepPlain.__reactFiber$test = { return: { memoizedProps: { step: plainSysStep } } };
    stepPlain.appendChild(rowPlain);

    // Task notification that already has a leading native <svg> -> must NOT double-tag
    const stepNative = dom.makeEl('div', { attrs: { 'data-step-index': '304' } });
    const rowNative = dom.makeEl('div', { className: 'group flex items-center' });
    rowNative.append(dom.makeEl('svg'), dom.makeEl('span', { text: 'Run full unit test suite in review-pr43 finished' }));
    stepNative.__reactFiber$test = { return: { memoizedProps: { step: termTaskStep } } };
    stepNative.appendChild(rowNative);

    view.append(stepTerm, stepSub, stepCopyToolbar, stepNestedWrap, stepUnmatched, stepPlain, stepNative);
    dom.body.appendChild(view);

    vm.runInNewContext(cdp.buildInjectExpression({
      ...cdp.DEFAULT_CONFIG,
      language: 'en',
      stepTimelineStyle: 'card',
      workedForSummary: false,
      homeLayout: 'off',
      mascot: 'off',
      usageStatsEnabled: false,
      quotaAutoRetry: false,
    }), dom.sandbox);

    assert.equal(rowTerm.getAttribute('data-ag-cs-step-icon'), 'terminal');
    assert.equal(rowTerm.children.length, 0, 'pure ::before mask adds zero DOM children');
    assert.equal(rowSub.getAttribute('data-ag-cs-step-icon'), 'agent');
    assert.equal(copyToolbarDiv.hasAttribute('data-ag-cs-step-icon'), false, 'must not attach step icon to Copy toolbar div');
    assert.equal(bgTitleDiv.getAttribute('data-ag-cs-step-icon'), 'agent', 'attaches icon to matching Background task finished title div');
    assert.equal(copyBtn.hasAttribute('data-ag-cs-step-icon'), false, 'must not attach step icon to nested Copy button');
    assert.equal(outerWrap.hasAttribute('data-ag-cs-step-icon'), false, 'must not tag outer wrapper when inner title row matches');
    assert.equal(innerTitleRow.getAttribute('data-ag-cs-step-icon'), 'agent', 'tags innermost title row inside nested wrapper');
    assert.equal(unmatchedCopy.hasAttribute('data-ag-cs-step-icon'), false, 'skips mounting when no unambiguous title row exists');
    assert.equal(rowPlain.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(rowNative.hasAttribute('data-ag-cs-step-icon'), false, 'native leading icon prevents duplicate icon');

    // Working dots CSS rule cleanly hides ::before on any [data-ag-cs-step-icon] host
    assert.match(STYLE_CSS, /\[data-ag-cs-working-dots-host="1"\]\[data-ag-cs-step-icon\]::before/);

    // Disable & REMOVE_EXPRESSION clean teardown
    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'off' });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(rowTerm.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(rowSub.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(bgTitleDiv.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(innerTitleRow.hasAttribute('data-ag-cs-step-icon'), false);

    dom.sandbox.__agClaudeStudio.refreshConfig({ stepTimelineStyle: 'guide' });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(rowTerm.getAttribute('data-ag-cs-step-icon'), 'terminal');
    assert.equal(rowSub.getAttribute('data-ag-cs-step-icon'), 'agent');
    assert.equal(bgTitleDiv.getAttribute('data-ag-cs-step-icon'), 'agent');
    assert.equal(innerTitleRow.getAttribute('data-ag-cs-step-icon'), 'agent');

    vm.runInContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(rowTerm.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(rowSub.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(bgTitleDiv.hasAttribute('data-ag-cs-step-icon'), false);
    assert.equal(innerTitleRow.hasAttribute('data-ag-cs-step-icon'), false);
  } finally {
    dom.cleanup();
  }
});
