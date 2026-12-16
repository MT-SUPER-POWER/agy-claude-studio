import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const scriptsCore = require('../src/scripts-core.js');
const i18nCore = require('../src/i18n-core.js');
const i18nLocales = require('../src/i18n-locales.js');
const studioMain = await import('../sidecars/studio/main.mjs');

test('scripts-core parses args, CRUDs entries in scripts.json, and executes scripts with shell:false', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-scripts-'));
  try {
    assert.deepEqual(scriptsCore.parseArgsInput('--bvid BV1abc "hello world" --push'), [
      '--bvid',
      'BV1abc',
      'hello world',
      '--push',
    ]);

    const demoScript = path.join(tmpDir, 'hello.mjs');
    fs.writeFileSync(
      demoScript,
      'console.log("GREETING:" + process.argv.slice(2).join("|"));\n',
      'utf8'
    );

    const added = scriptsCore.upsertCustomScript(tmpDir, {
      name: 'Demo Echo',
      scriptPath: demoScript,
      args: '--flag "two words"',
      timeoutSec: 15,
    });
    assert.equal(added.ok, true);
    assert.equal(added.scripts.length, 1);
    const id = added.script.id;

    const runRes = await scriptsCore.runCustomScript(tmpDir, id);
    assert.equal(runRes.ok, true);
    assert.equal(runRes.exitCode, 0);
    assert.match(runRes.stdout, /GREETING:--flag\|two words/);
    assert.match(runRes.summary, /GREETING:--flag\|two words/);

    const reloaded = scriptsCore.readScriptsConfig(tmpDir);
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].lastExitCode, 0);
    assert.ok(reloaded[0].lastRunAt);

    const delRes = scriptsCore.deleteCustomScript(tmpDir, id);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.scripts.length, 0);

    // Fresh data dir automatically seeds the clean Antigravity changelog (ver) script once
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-scripts-seed-'));
    try {
      const seeded = studioMain.getScriptsApi({ dataDir: freshDir });
      assert.equal(seeded.ok, true);
      assert.equal(seeded.scripts.length, 1);
      assert.equal(seeded.scripts[0].id, 'agy_changelog_ver');
      assert.match(seeded.scripts[0].scriptPath, /fetch-agy-changelog\.mjs$/);
      // Deleting it persists empty list and does not re-seed
      scriptsCore.deleteCustomScript(freshDir, 'agy_changelog_ver');
      const afterDel = studioMain.getScriptsApi({ dataDir: freshDir });
      assert.equal(afterDel.scripts.length, 0);
    } finally {
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

async function readCdpActivity(rows, { title = '', pathname = '/', buttons = [] } = {}) {
  const { getLiveTasksCdpFallback } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  const document = {
    title,
    querySelectorAll: (selector) => selector === '[data-testid="conversation-row-sidebar"]' ? rows
      : buttons.filter(({ selectorPart, disabled }) => selector.includes(selectorPart) && !disabled),
  };
  return getLiveTasksCdpFallback({
    readActivePorts: () => [1],
    listPages: () => [{ webSocketDebuggerUrl: 'fixture' }],
    isAntigravityPageTarget: () => true,
    CdpSession: { connect: () => ({ evaluate: (expr) => vm.runInNewContext(expr, { document, location: { pathname } }), close() {} }) },
  });
}

function sidebarRow(title, id, runningMarker) {
  return {
    textContent: (title || '') + 'Ctrl+11分钟', // Adjacent spans have no delimiter in textContent.
    getAttribute: (name) => name === 'data-cascade-id' ? id : null,
    querySelector: (selector) => selector === 'span.truncate' && title ? { textContent: title }
      : selector === 'time' ? { textContent: '1分钟' }
      : runningMarker && selector.split(', ').includes(runningMarker) ? {} : null,
  };
}

test('CDP activity reads the title and time separately, never parsing shortcuts out of a user title', async () => {
  const literalTitle = 'Document <kbd>Ctrl+1</kbd> in 11分钟';
  const snap = await readCdpActivity([sidebarRow('build'), sidebarRow(literalTitle), sidebarRow(null)]);
  assert.equal(snap.available, true);
  assert.equal(snap.recent[0].title, 'build');
  assert.equal(snap.recent[0].timeLabel, '1分钟');
  assert.equal(snap.recent[1].title, literalTitle);
  assert.equal(snap.recent[2].title, 'Conversation', 'unrecognized host markup must not leak row chrome');
});

test('CDP activity keeps background spinners and deduplicates the visible composer by cascade ID or legacy title', async () => {
  const rows = [
    sidebarRow('Current task', 'current', '[data-testid="status-loading-spinner"]'),
    ...Array.from({ length: 4 }, (_, i) => sidebarRow('Idle ' + i)),
    sidebarRow('Background task', 'background', '[data-agent-state-dot]'),
    sidebarRow('Legacy task', null, '.animate-spin'),
  ];
  const currentButton = { selectorPart: 'button[data-testid="input-cancel-button"]:not(:disabled)', offsetParent: {}, closest: () => null };
  const props = { title: 'Current task - Antigravity', pathname: '/c/current', buttons: [currentButton] };
  const runningIds = (snap) => Array.from(snap.running, (item) => item.id);
  assert.deepEqual(runningIds(await readCdpActivity(rows, props)), ['current', 'background', 'dom_6']);

  // The composer can report running before a mounted sidebar row updates.
  rows[0] = sidebarRow('Current task', 'current');
  const promoted = await readCdpActivity(rows, {
    ...props,
    buttons: [{ ...currentButton, offsetParent: null }, currentButton],
  });
  assert.deepEqual(runningIds(promoted), ['current', 'background', 'dom_6']);
  assert.ok(!promoted.recent.some((item) => item.id === 'current'));

  const invisible = await readCdpActivity(rows, {
    ...props,
    buttons: [{ ...currentButton, offsetParent: null }, { ...currentButton, disabled: true }],
  });
  assert.deepEqual(runningIds(invisible), ['background', 'dom_6']);

  const legacyButton = { ...currentButton, selectorPart: 'button[data-testid="stop-button"]:not(:disabled)' };
  assert.deepEqual(runningIds(await readCdpActivity(rows, {
    title: 'Legacy task - Antigravity', buttons: [legacyButton],
  })), ['background', 'dom_6']);
  assert.deepEqual(runningIds(await readCdpActivity(rows, {
    ...props, pathname: '/c/unmounted',
  })), ['background', 'dom_6', 'unmounted']);
  assert.deepEqual(runningIds(await readCdpActivity([], { buttons: [legacyButton] })), ['active_window']);
});

function renderActivity(data, language = 'zh-CN') {
  function element() {
    return {
      parts: [],
      append(...nodes) { this.parts.push(...nodes); },
      appendChild(node) { this.parts.push(node); },
      set textContent(text) { this.parts = [text]; },
      get textContent() { return this.parts.map(p => typeof p === 'string' ? p : p.textContent).join(''); },
    };
  }
  const list = element();
  const ui = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/live-tasks.js', import.meta.url), 'utf8');
  const document = { createElement: element, getElementById: (id) => id === 'live-tasks-list' ? list : null };
  vm.runInNewContext(ui + '\nliveTasksState = data; renderLiveTasksCard();', {
    document, createChatLoader() {}, currentConfig: { language },
    activeConversationId: '', isConversationUnbound: false, data: { available: true, ...data },
  });
  return list.parts;
}

test('activity renders a literal title and its time as separate, copyable text', () => {
  const title = '<b>Ctrl+1</b> ' + 'very long title '.repeat(12).trim();
  const [item] = renderActivity({ recent: [{ title, timeLabel: '1分钟' }] });
  const top = item.parts[0];
  const label = top.parts[0].parts[1];
  assert.equal(label.className, 'cd-live-title');
  assert.equal(label.textContent, title);
  assert.equal(label.title, title, 'the full title stays accessible behind CSS ellipsis');
  assert.equal(top.parts.at(-1).parts[0].className, 'cd-live-elapsed');
  assert.equal(top.textContent, title + ' 1分钟');
});

test('activity displays Running for missing and generic steps, and keeps explicit first-token and cancelling tags', () => {
  const running = [
    { activity: null },
    { activity: {} },
    { activity: { kind: 'running' } },
    { activity: { kind: 'waiting_ttft' } },
    { activity: { kind: 'running' }, runState: 'RUN_STATE_CANCELLING' },
  ];
  const labels = (lang) => renderActivity({ running }, lang).map((item) => item.parts[1].parts[1].textContent);
  assert.deepEqual(labels('zh-CN'), ['运行中', '运行中', '运行中', '等待首字', '停止中']);
  assert.deepEqual(labels('en'), ['Running', 'Running', 'Running', 'Waiting for first token', 'Stopping']);
});

test('getLiveTasksApi queries ConversationService and tail GetCascadeTrajectorySteps for step activity details', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    if (url.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            'run-1': { stepCount: 250, status: 'CASCADE_RUN_STATUS_RUNNING' },
            'sub-1': {
              stepCount: 14,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              trajectoryMetadata: { subagentSpec: { typeName: 'browser', role: 'GitHub Settings Inspector' } },
            },
            'sub-2': {
              stepCount: 9,
              status: 'CASCADE_RUN_STATUS_IDLE',
              latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_USER_CANCELED',
              trajectoryMetadata: { subagentSpec: { typeName: 'worker', role: 'Swarm Worker (i18n-sonnet)' }, agentScript: { name: 'i18n-sonnet' } },
            },
          },
        }),
      };
    }
    if (url.includes('GetCascadeTrajectorySteps')) {
      assert.equal(body.stepOffset, 234);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [
            {
              type: 'CORTEX_STEP_TYPE_VIEW_FILE',
              status: 'CORTEX_STEP_STATUS_RUNNING',
              viewFile: { absolutePathUri: 'file:///d:/repo/sidecars/studio/main.mjs', startLine: 9, endLine: 39 },
              metadata: { createdAt: '2026-11-25T02:00:00Z' },
            },
          ],
        }),
      };
    }
    if (body.parentConversationId === 'run-1') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [
            { id: 'sub-1', state: { runState: 'RUN_STATE_RUNNING' } },
            { id: 'sub-2', state: { runState: 'RUN_STATE_IDLE' } },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        conversations: [
          {
            id: 'run-1',
            annotations: { title: 'Refactor Studio Sidecar' },
            state: { runState: 'RUN_STATE_RUNNING', updateTime: '2026-11-25T02:00:00Z' },
          },
          {
            id: 'idle-1',
            annotations: { title: 'Release Notes' },
            state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-25T01:00:00Z' },
          },
        ],
      }),
    };
  };

  const res = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.available, true);
  assert.equal(res.source, 'conversation_service');
  assert.equal(res.running.length, 1);
  assert.equal(res.running[0].title, 'Refactor Studio Sidecar');
  assert.equal(res.sideQuestionConvoId, '', 'global activity does not identify the viewed conversation');
  assert.equal(res.running[0].subagentCount, 2);
  assert.equal(res.running[0].activeSubagentCount, 1);
  assert.equal(res.running[0].stepCount, 250);
  assert.equal(res.running[0].activity?.kind, 'reading_file');
  assert.equal(res.running[0].activity?.detail, 'main.mjs:10-40');
  assert.equal(res.running[0].subagents.length, 2);
  assert.equal(res.running[0].subagents[0].kind, 'subagent');
  assert.equal(res.running[0].subagents[0].title, 'GitHub Settings Inspector');
  assert.equal(res.running[0].subagents[0].state, 'running');
  assert.equal(res.running[0].subagents[0].stepCount, 14);
  assert.equal(res.running[0].subagents[1].kind, 'swarm');
  assert.equal(res.running[0].subagents[1].title, '@i18n-sonnet');
  assert.equal(res.running[0].subagents[1].state, 'stopped');
  assert.equal(res.running[0].subagents[1].stepCount, 9);
  assert.equal(res.recent.length, 1);
  assert.equal(calls.length, 4);

  // Parallel tool batch progress ignores bookkeeping steps and reports [done/total]
  const batchAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { toolCalls: [{ name: 'update_focus' }, { name: 'read_file' }, { name: 'read_file' }, { name: 'read_file' }] } },
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus' } } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/a.js', startLine: 0, endLine: 49 } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/b.js', startLine: 99, endLine: 199 } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_RUNNING', viewFile: { absolutePathUri: 'file:///d:/repo/c.js', startLine: 0, endLine: 19 } },
  ]);
  assert.equal(batchAct.kind, 'reading_file');
  assert.deepEqual(batchAct.batch, { done: 2, total: 3 });
  assert.equal(batchAct.detail, 'a.js:1-50, b.js:100-200');

  const thinkingAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { thinking: 'analyzing...' } },
  ]);
  assert.equal(thinkingAct.kind, 'thinking');
  assert.equal(thinkingAct.detail, 'analyzing...');

  const respAct = studioMain.classifyLiveStepActivity([
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_GENERATING',
      plannerResponse: {
        thinking: 'done thinking',
        response: '**现在这一波改动**（右侧栏 [Claude 极简风](file:///x)）已经全部完成。',
      },
    },
  ]);
  assert.equal(respAct.kind, 'responding');
  assert.equal(respAct.detail, '现在这一波改动（右侧栏 Claude 极简风）已经全部完成。');

  // Active real tool is preserved even when trailing bookkeeping/ephemeral steps appear after it
  const trailingBookkeepingAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { toolCalls: [{ name: 'run_command' }, { name: 'run_command' }] } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Search effort badge' }) } } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Check style.css' }) } } },
    { type: 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' },
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'update_focus' } } },
  ]);
  assert.equal(trailingBookkeepingAct.kind, 'running_command');
  assert.deepEqual(trailingBookkeepingAct.batch, { done: 1, total: 2 });
  assert.equal(trailingBookkeepingAct.detail, 'Search effort badge, Check style.css');

  // Between steps: fresh USER_INPUT -> waiting_ttft; active generating PLANNER_RESPONSE without visible thinking -> thinking (with focus, never stale file); command_status -> waiting_command
  const betweenStepsAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE', metadata: { createdAt: '2026-11-25T02:00:00Z' } },
  ]);
  assert.equal(betweenStepsAct.kind, 'waiting_ttft');

  const pendingPlannerAfterUser = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_PENDING', plannerResponse: {} },
  ]);
  assert.equal(pendingPlannerAfterUser.kind, 'waiting_ttft');

  const afterToolsDoneAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus', argumentsJson: JSON.stringify({ focus: 'Removing unused Outputs section' }) } } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE', metadata: { completedAt: '2026-11-25T02:00:05Z', toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Run unit tests' }) } } },
    { type: 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' },
  ]);
  assert.equal(afterToolsDoneAct.kind, 'thinking');
  assert.equal(afterToolsDoneAct.detail, 'Removing unused Outputs section');

  const generatingPlannerAfterTool = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus', argumentsJson: JSON.stringify({ focus: 'Removing unused Outputs section' }) } } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/index.html', startLine: 0, endLine: 49 } },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: {} },
  ]);
  assert.equal(generatingPlannerAfterTool.kind, 'thinking');
  assert.equal(generatingPlannerAfterTool.detail, 'Removing unused Outputs section');

  const cmdStatusAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_COMMAND_STATUS', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'command_status', argumentsJson: JSON.stringify({ toolSummary: 'Wait for build' }) } } },
  ]);
  assert.equal(cmdStatusAct.kind, 'waiting_command');
  assert.equal(cmdStatusAct.detail, 'Wait for build');

  const cmdAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Run unit tests' }) } } },
  ]);
  assert.equal(cmdAct.kind, 'running_command');
  assert.equal(cmdAct.detail, 'Run unit tests');

  const unavailable = await studioMain.getLiveTasksApi({
    env: {},
    fetchFn: mockFetch,
    allowCdpFallback: false,
  });
  assert.equal(unavailable.ok, true);
  assert.equal(unavailable.available, false);
});

test('getLiveTasksApi prioritizes active conversationId in recent/running and enriches its subagents even when another chat updated more recently', async () => {
  const studioMain = await import('../sidecars/studio/main.mjs');
  const enrichedParents = [];

  const mockFetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            'other-newer': { summary: 'build', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 7739 },
            'active-chat': { summary: 'GitHub Issue UI Enhancements', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 342 },
            'older-chat': {
              annotations: { title: 'Older Archived Page Chat' },
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 48,
              lastModifiedTime: '2026-11-20T08:00:00Z',
            },
            'sub-blank-1': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2 },
          },
        }),
      };
    }
    if (u.includes('ListConversations') && body.parentConversationId) {
      enrichedParents.push(body.parentConversationId);
      if (body.parentConversationId === 'active-chat' || body.parentConversationId === 'older-chat') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conversations: [
              {
                id: 'sub-blank-1',
                annotations: { title: 'Blank Test Subagent' },
                state: { runState: 'RUN_STATE_IDLE' },
                metadata: { createTime: '2026-11-27T09:42:48Z' },
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ conversations: [] }) };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [
            {
              id: 'other-newer',
              annotations: { title: 'build' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-27T09:44:20Z' },
            },
            {
              id: 'active-chat',
              annotations: { title: 'GitHub Issue UI Enhancements' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-27T09:43:05Z' },
            },
          ],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  // 1. Active conversation is second in ListConversations -> must be pinned to recent[0] and enriched
  const res = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
    conversationId: 'active-chat',
  });
  assert.equal(res.ok, true);
  assert.equal(res.running.length, 0);
  assert.equal(res.recent[0].id, 'active-chat', 'Active conversation must be first in recent when idle');
  assert.equal(res.recent[0].stepCount, 342);
  assert.equal(res.recent[0].subagentCount, 1);
  assert.equal(res.recent[0].subagents[0].title, 'Blank Test Subagent');
  assert.deepEqual(enrichedParents, ['active-chat'], 'Must enrich subagents for active-chat, not other-newer');

  // 2. Older conversation absent from ListConversations top page -> recovered from trajectorySummaries
  enrichedParents.length = 0;
  const olderRes = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
    conversationId: 'older-chat',
  });
  assert.equal(olderRes.recent[0].id, 'older-chat');
  assert.equal(olderRes.recent[0].title, 'Older Archived Page Chat');
  assert.equal(olderRes.recent[0].stepCount, 48);
  assert.equal(olderRes.recent[0].subagentCount, 1);
  assert.deepEqual(enrichedParents, ['older-chat']);
});

test('i18n-core translates split React text nodes like ["No ", "automations", " yet"] and reverts losslessly', () => {
  const prevNodeFilter = globalThis.NodeFilter;
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  try {
    const mkText = (val, parent) => ({ nodeType: 3, nodeValue: val, parentElement: parent, isConnected: true });
    const p = {
      nodeType: 1,
      tagName: 'P',
      childNodes: [],
      parentElement: null,
      isConnected: true,
      matches: () => false,
      closest: () => null,
      getAttribute: () => null,
      setAttribute: () => {},
      querySelectorAll: () => [],
    };
    const t1 = mkText('No ', p);
    const t2 = mkText('automations', p);
    const t3 = mkText(' yet', p);
    p.childNodes.push(t1, t2, t3);

    const nodes = [p, t1, t2, t3];
    const doc = {
      nodeType: 9,
      body: p,
      createTreeWalker: () => {
        let idx = -1;
        return {
          currentNode: null,
          nextNode() {
            idx += 1;
            if (idx >= nodes.length) return false;
            this.currentNode = nodes[idx];
            return true;
          },
        };
      },
    };
    p.ownerDocument = doc;

    const bundle = i18nLocales.resolveLocaleBundle('zh-CN');
    const tr = i18nCore.createDomTranslator(() => bundle);
    tr.setLanguage('zh-CN', doc);
    assert.equal(t1.nodeValue + t2.nodeValue + t3.nodeValue, '暂无自动化任务');
    assert.equal(t2.nodeValue, '');
    assert.equal(t3.nodeValue, '');

    tr.destroy();
    assert.equal(t1.nodeValue, 'No ');
    assert.equal(t2.nodeValue, 'automations');
    assert.equal(t3.nodeValue, ' yet');
  } finally {
    if (prevNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = prevNodeFilter;
  }
});

test('getConversationInspectorApi returns real environment, context breakdown, connectors, skills/rules, and outputs, and openInspectorFileApi enforces sandbox boundaries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-insp-'));
  try {
    const wsDir = path.join(tmpDir, 'my-repo');
    fs.mkdirSync(path.join(wsDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/feat/v2.2\n', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'AGENTS.md'), '# Repo rules\n', 'utf8');

    const appDataDir = path.join(tmpDir, 'appdata');
    const configDir = path.join(tmpDir, 'config');
    fs.mkdirSync(path.join(appDataDir, 'mcp', 'agent-hud'), { recursive: true });
    fs.writeFileSync(path.join(appDataDir, 'mcp', 'agent-hud', 'get_hud.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(appDataDir, 'mcp', 'agent-hud', 'draft_hud.json'), '{}', 'utf8');
    // Stale uninstalled host with 0 tools should be ignored
    fs.mkdirSync(path.join(appDataDir, 'mcp', 'stale-uninstalled-host'), { recursive: true });

    fs.mkdirSync(path.join(configDir, 'skills', 'demo-skill'), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n', 'utf8');
    fs.mkdirSync(path.join(configDir, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'rules', 'GEMINI.md'), '# User rule\n', 'utf8');

    const convId = 'conv-inspector-test-1';
    const brainDir = path.join(appDataDir, 'brain', convId);
    fs.mkdirSync(path.join(brainDir, '.system_generated'), { recursive: true });
    fs.mkdirSync(path.join(brainDir, 'scratch'), { recursive: true });
    fs.writeFileSync(path.join(brainDir, '.hidden.md'), 'secret', 'utf8');
    fs.writeFileSync(path.join(brainDir, 'analysis_report.md'), '# Report\n', 'utf8');
    fs.writeFileSync(path.join(brainDir, 'danger.ps1'), 'echo bad\n', 'utf8');

    const wsUri = 'file:///' + wsDir.replace(/\\/g, '/').replace(/^\/+/, '');
    const mockFetch = async (url) => {
      if (url.includes('GetAllCascadeTrajectories')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            trajectorySummaries: {
              [convId]: {
                stepCount: 42,
                lastModifiedTime: '2026-11-25T15:00:00Z',
                annotations: { title: 'Test Chat' },
                workspaces: [{ workspaceFolderAbsoluteUri: wsUri, branchName: 'main' }],
              },
            },
          }),
        };
      }
      if (url.includes('GetCascadeTrajectoryGeneratorMetadata')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            generatorMetadata: [
              {
                chatModel: {
                  modelDisplayName: 'Gemini 4 Neon (High)',
                  usage: {
                    inputTokens: 2000,
                    cacheReadTokens: 132500,
                    responseOutputTokens: 500,
                  },
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 120000,
                      maxContextTokens: 512000,
                      tokenBreakdown: {
                        groups: [
                          { name: 'Chat Messages', type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 100000, children: [{}, {}] },
                          { name: 'Tools', type: 'TOKEN_TYPE_TOOLS', numTokens: 12000, children: [{}] },
                          { name: 'System Prompt', type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 5000, children: [{}] },
                          { name: 'Mcp Tools', type: 'TOKEN_TYPE_MCP_TOOLS', numTokens: 3000, children: [{}] },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const res = await studioMain.getConversationInspectorApi({
      conversationId: convId,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
      fetchFn: mockFetch,
      appDataDir,
      configDir,
    });

    assert.equal(res.ok, true);
    assert.equal(res.environment.workspaceName, 'my-repo');
    assert.equal(res.environment.branch, 'feat/v2.2', 'must read live .git/HEAD over stale LS branchName');
    assert.equal(res.context.available, true);
    assert.equal(res.context.usedTokens, 135000, 'must align total with billed prompt + response tokens');
    assert.equal(res.context.maxTokens, 512000);
    assert.equal(res.context.freeTokens, 377000);
    assert.equal(res.context.segments[0].tokens, 115000, 'calibration delta should be absorbed into messages so sum === usedTokens');
    assert.deepEqual(
      res.context.segments.map((s) => s.key),
      ['messages', 'mcpTools', 'systemTools', 'systemPrompt']
    );
    assert.equal(res.connectors.length, 1);
    assert.equal(res.connectors[0].name, 'agent-hud');
    assert.equal(res.connectors[0].toolCount, 2);
    assert.equal(res.mcpTools.length, 2);
    assert.equal(res.skills.length, 1);
    assert.equal(res.rules.length, 2);
    assert.ok(res.outputs.some((o) => o.name === 'analysis_report.md'));
    assert.ok(!res.outputs.some((o) => o.name.startsWith('.')));

    // openInspectorFileApi security checks
    const trav = await studioMain.openInspectorFileApi(
      { path: path.join(wsDir, 'AGENTS.md'), conversationId: convId },
      { appDataDir, spawnFn: () => ({ unref() {} }) }
    );
    assert.equal(trav.ok, false);
    assert.equal(trav.error, 'path_not_allowed');

    const blocked = await studioMain.openInspectorFileApi(
      { path: path.join(brainDir, 'danger.ps1'), conversationId: convId },
      { appDataDir, spawnFn: () => ({ unref() {} }) }
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error, 'blocked_extension');

    let openedArgs = null;
    const allowed = await studioMain.openInspectorFileApi(
      { path: path.join(brainDir, 'analysis_report.md'), conversationId: convId },
      {
        appDataDir,
        spawnFn: (cmd, args) => {
          openedArgs = { cmd, args };
          const child = new EventEmitter();
          queueMicrotask(() => child.emit('exit', 0));
          return child;
        },
      }
    );
    assert.equal(allowed.ok, true);
    assert.ok(openedArgs && openedArgs.args[0].endsWith('analysis_report.md'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('performStudioSelfUpdate supports non-git release archive auto-upgrade while preserving PLUGIN_DATA', async () => {
  const { execFileSync } = await import('node:child_process');
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-arch-')));
  try {
    const pluginDir = path.join(tmpDir, 'installed-plugin');
    const pluginDataDir = path.join(pluginDir, 'sidecars', 'custom-data');
    const releaseSrc = path.join(tmpDir, 'agy-claude-studio-2.2.0');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });
    fs.mkdirSync(releaseSrc, { recursive: true });

    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'marker.txt'), 'old-version', 'utf8');
    fs.writeFileSync(path.join(pluginDataDir, 'notify.json'), JSON.stringify({ enabled: true }), 'utf8');

    fs.writeFileSync(path.join(releaseSrc, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'marker.txt'), 'new-v2.2.0', 'utf8');
    fs.mkdirSync(path.join(releaseSrc, 'sidecars', 'custom-data'), { recursive: true });
    fs.writeFileSync(path.join(releaseSrc, 'sidecars', 'custom-data', 'notify.json'), JSON.stringify({ enabled: false }));
    fs.writeFileSync(path.join(releaseSrc, 'sidecars', 'marker.txt'), 'updated sibling');
    fs.writeFileSync(path.join(pluginDir, 'config.json'), 'local user settings');
    fs.writeFileSync(path.join(releaseSrc, 'config.json'), 'archive default settings');

    const tarFile = path.join(tmpDir, 'v2.2.0.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', tmpDir, 'agy-claude-studio-2.2.0']);
    const tarBuf = fs.readFileSync(tarFile);

    let reinjected = false;
    const updRes = await studioMain.performStudioSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.2.0',
      fetchFn: async (url) => {
        if (String(url).endsWith('.tar.gz')) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => tarBuf.buffer.slice(tarBuf.byteOffset, tarBuf.byteOffset + tarBuf.byteLength),
          };
        }
        return { ok: false, status: 404 };
      },
      reinjectFn: async () => {
        reinjected = true;
      },
    });

    assert.equal(updRes.ok, true);
    assert.equal(updRes.mode, 'archive');
    assert.equal(updRes.version, '2.2.0');
    assert.equal(updRes.filesUpdated, true);
    assert.equal(updRes.reinjectOk, true);
    assert.equal(updRes.needsRestart, false);
    assert.equal(reinjected, true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'marker.txt'), 'utf8'), 'new-v2.2.0');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'sidecars', 'marker.txt'), 'utf8'), 'updated sibling');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'config.json'), 'utf8'), 'local user settings');
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'notify.json'), 'utf8')).enabled, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Studio index.html inline script parses cleanly with zero syntax errors', () => {
  const html = studioMain.readStudioHtml();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, 'Expected inline script block in sidecars/studio/index.html');
  for (const m of scripts) {
    assert.doesNotThrow(() => new Function(m[1]));
  }
});

function sidecarPollFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-poll-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const summary = { status: 'RUNNING', stepCount: 17, lastModifiedTime: { seconds: 1, nanos: 0 } };
  const calls = [];
  const ok = (data) => ({ ok: true, json: async () => data });
  const data = {
    GetAllCascadeTrajectories: () => ({ trajectorySummaries: { active: { ...summary } } }),
    ListConversations: ({ parentConversationId }) => ({
      conversations: parentConversationId ? [{ id: 'child' }] : [{ id: 'active', state: { runState: 'RUN_STATE_RUNNING' } }],
    }),
    GetCascadeTrajectorySteps: () => ({
      steps: [{ type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_RUNNING', viewFile: { absolutePathUri: 'file:///src/a.js' } }],
    }),
    GetCascadeTrajectoryGeneratorMetadata: () => ({ generatorMetadata: [{ stepIndices: [summary.stepCount - 1], chatModel: { usage: { inputTokens: 12 } } }] }),
  };
  const fetchFn = async (url, init) => {
    const method = url.split('/').pop();
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    return ok(await data[method](body));
  };
  const opts = {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9001', ANTIGRAVITY_CSRF_TOKEN: 'one' },
    fetchFn, appDataDir: dir, configDir: dir, conversationId: 'active', allowCdpActiveLookup: false, allowCdpFallback: false,
  };
  const inspect = () => studioMain.getConversationInspectorApi(opts);
  const live = () => studioMain.getLiveTasksApi(opts);
  const count = (method) => calls.filter((c) => c.method === method).length;
  return { calls, count, data, opts, inspect, live, summary };
}

test('ListConversations times out once per host, permits fresh probes and retries after cooldown', async (t) => {
  const { callConversationService } = await import('../sidecars/studio/server/host-services.mjs');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9001', ANTIGRAVITY_CSRF_TOKEN: 'one' };
  let calls = 0;
  let signal;
  let available = false;
  const fetchFn = async (_url, init) => {
    calls++;
    if (available) return { ok: true, json: async () => ({ conversations: [] }) };
    signal = init.signal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };
  const list = (body = {}, options) => callConversationService('ListConversations', body, { env, fetchFn, ...options });
  const first = list();
  const concurrent = list();
  await Promise.resolve();
  t.mock.timers.tick(4000);
  assert.equal(signal.aborted, true);
  for (const result of await Promise.all([first, concurrent])) assert.equal(result.reason, 'timeout');
  assert.equal((await list()).reason, 'timeout', 'repeated identical root request hits failure cooldown immediately');
  assert.equal(calls, 1);

  available = true;
  assert.equal((await list({}, { env: { ...env, ANTIGRAVITY_CSRF_TOKEN: 'two' } })).ok, true);
  assert.equal((await list({}, { env: { ...env, ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9002' } })).ok, true);
  t.mock.timers.tick(29_999);
  assert.equal((await list()).ok, false);
  t.mock.timers.tick(1);
  assert.equal((await list()).ok, true);
  assert.equal(calls, 4);

  available = false;
  const failing = list();
  await Promise.resolve();
  t.mock.timers.tick(4000);
  assert.equal((await failing).reason, 'timeout');
  available = true;
  assert.equal((await list({}, { fresh: true })).ok, true);
  assert.equal((await list()).ok, true, 'a successful fresh probe clears cooldown');
  assert.equal(calls, 7);
});

test('live tasks use summaries during list failure and cooldown, including child workers and step details', async (t) => {
  const { calls, data, live } = sidecarPollFixture(t);
  const time = (seconds) => ({ seconds, nanos: 0 });
  data.GetAllCascadeTrajectories = () => ({
    trajectorySummaries: {
      old: { status: 1, lastModifiedTime: time(1) },
      active: { status: 1, summary: 'Viewed idle chat', lastModifiedTime: time(2) },
      newest: { status: 1, lastModifiedTime: time(4) },
      newer: { status: 1, lastModifiedTime: time(3) },
      parent: {
        status: 1, hasRunningSubagents: true, stepCount: 32, annotations: {
          title: 'Background chat', sideQuestionCascadeIds: ['btw'], sideQuestionTitles: { draft: 'Closed question' },
        },
      },
      worker: {
        status: 2, stepCount: 3, trajectoryMetadata: {
          parentConversationId: 'parent', subagentSpec: { typeName: 'worker' }, agentScript: { name: 'review' },
        },
      },
      child: { status: 1, annotations: { title: 'Finished helper' }, trajectoryMetadata: { parentConversationId: 'parent' } },
      orphan: { status: 2, trajectoryMetadata: { subagentSpec: { role: 'Helper' } } },
      btw: { status: 2, trajectoryMetadata: { parentConversationId: 'parent' } },
      draft: { status: 1, lastModifiedTime: time(99) },
    },
  });
  const originalList = data.ListConversations;
  data.ListConversations = () => { throw new Error('unavailable'); };
  for (let poll = 0; poll < 2; poll++) {
    const res = await live();
    assert.equal(res.available, true);
    assert.equal(res.source, 'language_server');
    assert.deepEqual(res.running.map((item) => [item.id, item.isSideQuestion]), [['parent', false], ['btw', true]]);
    assert.deepEqual(res.recent.map((item) => item.id), ['active', 'newest', 'newer']);
    assert.equal(res.totalCount, 5);
    const [parent] = res.running;
    assert.equal(parent.title, 'Background chat');
    assert.equal(parent.activity.kind, 'reading_file');
    assert.equal(parent.activeSubagentCount, 1);
    assert.equal(parent.subagentCount, 2);
    assert.deepEqual(parent.subagents.map((child) => [child.id, child.title, child.kind, child.state]), [
      ['worker', '@review', 'swarm', 'running'],
      ['child', 'Finished helper', 'subagent', 'done'],
    ]);
  }
  assert.deepEqual(calls.filter((c) => c.method === 'ListConversations').map((c) => c.body), [
    { pageSize: 30, includeArchived: false },
  ]);
  assert.deepEqual(calls.find((c) => c.method === 'GetCascadeTrajectorySteps').body, { cascadeId: 'parent', stepOffset: 16 });
  data.ListConversations = originalList;
  t.mock.timers.tick(30_001);
  assert.equal((await live()).source, 'conversation_service');
});

test('live tasks merge all running roots beyond the first page and use summaries for failed or empty child lists', async (t) => {
  const { data, live } = sidecarPollFixture(t);
  const root = (id, runState = 'RUN_STATE_IDLE') => ({ id, state: { runState } });
  data.ListConversations = ({ parentConversationId }) => {
    if (parentConversationId === 'active') return { conversations: [] };
    if (parentConversationId === 'running-elsewhere') throw new Error('child list failed');
    if (parentConversationId) return { conversations: [] };
    return { conversations: [root('active'), root('cancelling', 'RUN_STATE_CANCELLING'), root('worker'), root('flagged-btw'),
      ...Array.from({ length: 26 }, (_, i) => root('idle-' + i))] };
  };
  data.GetAllCascadeTrajectories = () => ({
    trajectorySummaries: {
      active: { status: 1, hasActiveChildren: true, annotations: { sideQuestionTitles: { 'flagged-btw': 'Closed question' } } },
      cancelling: { status: 2 },
      'running-elsewhere': { status: 'CASCADE_RUN_STATUS_RUNNING' },
      'not-fully-idle': { status: 1, notFullyIdle: true },
      worker: { status: 2, trajectoryMetadata: { parentConversationId: 'active' } },
      helper: { status: 'CASCADE_RUN_STATUS_CANCELLING', trajectoryMetadata: { parentConversationId: 'running-elsewhere' } },
      'flagged-btw': { status: 1, trajectoryMetadata: { parentConversationId: 'active' } },
    },
  });
  const res = await live();
  assert.equal(res.source, 'conversation_service');
  assert.deepEqual(res.running.map((item) => [item.id, item.runState, item.activeSubagentCount]), [
    ['active', 'RUN_STATE_RUNNING', 1],
    ['cancelling', 'RUN_STATE_CANCELLING', 0],
    ['running-elsewhere', 'RUN_STATE_RUNNING', 1],
    ['not-fully-idle', 'RUN_STATE_RUNNING', 0],
  ]);
  assert.deepEqual(res.recent.map((item) => item.id), ['idle-0', 'idle-1', 'idle-2']);
  assert.deepEqual(res.running[0].subagents.map((item) => item.id), ['worker']);
  assert.equal(res.running[2].subagents[0].state, 'cancelling');
});

test('live tasks use CDP only when both RPC indexes are unavailable', async (t) => {
  const cdp = require('../src/cdp.js');
  const readPorts = t.mock.method(cdp, 'readActivePorts', () => []);
  let summaryAvailable = true;
  const options = {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9001', ANTIGRAVITY_CSRF_TOKEN: 'one' },
    unbound: true, conversationId: 'stale-id',
    fetchFn: async (url) => url.endsWith('/GetAllCascadeTrajectories') && summaryAvailable
      ? { ok: true, json: async () => ({ trajectorySummaries: {} }) }
      : { ok: false, status: 503 },
  };
  const empty = await studioMain.getLiveTasksApi(options);
  assert.equal(empty.available, true);
  assert.equal(empty.source, 'language_server');
  assert.equal(empty.sideQuestionConvoId, '');
  assert.deepEqual(empty.sideQuestions, []);
  assert.equal(readPorts.mock.callCount(), 0);
  summaryAvailable = false;
  const unavailable = await studioMain.getLiveTasksApi(options);
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.source, 'none');
  assert.equal(readPorts.mock.callCount(), 1);
});

test('sidecar polling shares index reads across endpoints, and reuses only unchanged derived details', async (t) => {
  const { count, opts, inspect, live, summary } = sidecarPollFixture(t);
  const poll = () => Promise.all([live(), inspect()]);
  const counts = () => ['GetAllCascadeTrajectories', 'ListConversations', 'GetCascadeTrajectorySteps',
    'GetCascadeTrajectoryGeneratorMetadata'].map(count);
  const [[task, inspector]] = await Promise.all([poll(), poll()]);
  assert.equal(task.running[0].activity.detail, 'a.js');
  assert.equal(inspector.context.usedTokens, 12);
  assert.deepEqual(counts(), [1, 2, 1, 1], 'one summary, separate parent/root lists, one step tail and one GM request');
  await poll();
  assert.deepEqual(counts(), [1, 2, 1, 1], 'completed index entries have a short TTL');
  t.mock.timers.tick(6000);
  await poll();
  assert.deepEqual(counts(), [2, 4, 1, 1], 'fresh indexes with the same signature do not reload details');

  for (const [field, value] of [['status', 'CANCELLING'], ['lastModifiedTime', { seconds: 1, nanos: 1 }], ['stepCount', 18]]) {
    summary[field] = value;
    t.mock.timers.tick(6000);
    await poll();
  }
  assert.deepEqual(counts(), [5, 10, 4, 4], 'each revision field invalidates the detail');
  opts.env.ANTIGRAVITY_CSRF_TOKEN = 'two';
  await poll();
  opts.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:9002';
  await poll();
  const baseFetch = opts.fetchFn;
  opts.fetchFn = (...args) => baseFetch(...args);
  await poll();
  assert.deepEqual(counts(), [8, 16, 7, 7], 'address, credential and transport identities each isolate both cache layers');
  t.mock.timers.tick(30_001);
  await poll();
  assert.deepEqual(counts(), [9, 18, 8, 8], 'even a complete but stuck revision expires');
});

test('sidecar polling retries failed and empty indexes, step tails and metadata', async (t) => {
  const { count, data, opts, inspect, live } = sidecarPollFixture(t);
  const { callLanguageServer } = await import('../sidecars/studio/server/host-services.mjs');
  const loadSummary = () => callLanguageServer('GetAllCascadeTrajectories', {}, opts);
  const original = { ...data };
  data.GetAllCascadeTrajectories = () => { throw new Error('temporarily offline'); };
  assert.equal((await loadSummary()).ok, false);
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: {} });
  assert.deepEqual((await loadSummary()).data.trajectorySummaries, {});
  Object.assign(data, original);
  data.GetCascadeTrajectorySteps = () => ({ steps: [] });
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [] });
  assert.equal((await live()).running[0].activity, null);
  assert.equal((await inspect()).context.available, false);
  data.GetCascadeTrajectorySteps = data.GetCascadeTrajectoryGeneratorMetadata = () => { throw new Error('retry'); };
  assert.equal((await live()).running[0].activity, null);
  assert.equal((await inspect()).context.available, false);
  Object.assign(data, original);
  assert.equal((await live()).running[0].activity.detail, 'a.js');
  assert.equal((await inspect()).context.usedTokens, 12);
  for (const method of ['GetAllCascadeTrajectories', 'GetCascadeTrajectorySteps', 'GetCascadeTrajectoryGeneratorMetadata']) {
    assert.equal(count(method), 3, method);
  }
  // An action's allowlist must not trust the polling cache, even inside its TTL.
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: {} });
  const denied = await studioMain.performEnvironmentActionApi({ action: 'reveal', path: opts.appDataDir }, {
    ...opts, revealFn: () => assert.fail('must not reveal an unlisted workspace'),
  });
  assert.equal(denied.error, 'path_not_allowed');
  assert.equal(count('GetAllCascadeTrajectories'), 4);
});

test('sidecar polling does not replace newer metadata with a slower old revision', async (t) => {
  const { count, data, inspect, summary } = sidecarPollFixture(t);
  let started, release;
  const reading = new Promise((resolve) => { started = resolve; });
  data.GetCascadeTrajectoryGeneratorMetadata = () => {
    started();
    return new Promise((resolve) => { release = resolve; });
  };
  const old = inspect();
  await reading;
  summary.lastModifiedTime = { seconds: 2 };
  t.mock.timers.tick(6000);
  const gm = (n) => ({ generatorMetadata: [{ chatModel: { usage: { inputTokens: n } } }] });
  data.GetCascadeTrajectoryGeneratorMetadata = () => gm(22);
  assert.equal((await inspect()).context.usedTokens, 22);
  release(gm(11));
  assert.equal((await old).context.usedTokens, 11);
  assert.equal((await inspect()).context.usedTokens, 22);
  assert.equal(count('GetCascadeTrajectoryGeneratorMetadata'), 2);
});

test('sidecar polling resets the metadata cursor after a truncated tail and evicts old context entries', async (t) => {
  const { calls, data, opts, inspect, summary } = sidecarPollFixture(t);
  const gm = (n) => ({ generatorMetadata: Array.from({ length: n }, () => ({ chatModel: { usage: { inputTokens: 12 } } })) });
  data.GetCascadeTrajectoryGeneratorMetadata = () => gm(7);
  await inspect();
  summary.lastModifiedTime = { seconds: 2 };
  t.mock.timers.tick(6000);
  data.GetCascadeTrajectoryGeneratorMetadata = (req) => gm(req.generatorMetadataOffset ? 0 : 1);
  await inspect();
  summary.lastModifiedTime = { seconds: 3 };
  t.mock.timers.tick(6000);
  await inspect();
  const offsets = () => calls.filter((c) => c.method === 'GetCascadeTrajectoryGeneratorMetadata').map((c) => c.body.generatorMetadataOffset || 0);
  assert.deepEqual(offsets(), [0, 4, 0, 0], 'after full fallback, the prior offset is not part of the new cursor');
  for (let i = 0; i < 16; i++) {
    opts.env.ANTIGRAVITY_CSRF_TOKEN = 'other-' + i;
    await inspect();
  }
  opts.env.ANTIGRAVITY_CSRF_TOKEN = 'one';
  await inspect();
  assert.equal(offsets().length, 21, 'bounded context LRU evicts the original credential partition');
});

test('sidecar polling never pins missing versions or an empty child list', async (t) => {
  const { calls, count, data, inspect, live, summary } = sidecarPollFixture(t);
  delete summary.lastModifiedTime;
  data.ListConversations = ({ parentConversationId }) => ({
    conversations: parentConversationId ? [] : [{ id: 'active', state: { runState: 'RUN_STATE_RUNNING' } }],
  });
  await live();
  await live();
  assert.equal(calls.filter((c) => c.body.parentConversationId).length, 2);
  assert.equal(count('GetCascadeTrajectorySteps'), 1);
  t.mock.timers.tick(3001);
  await live();
  assert.equal(count('GetCascadeTrajectorySteps'), 2, 'a partial revision expires promptly');
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: { other: {} } });
  t.mock.timers.tick(3001);
  await inspect();
  await inspect();
  assert.equal(count('GetCascadeTrajectoryGeneratorMetadata'), 2, 'no summary for requested id: retry instead of caching');
});

test('Sidecar inspector drops pre-compact tokens and groups when an exact tail checkpoint is observed', async (t) => {
  const { calls, count, data, inspect, summary } = sidecarPollFixture(t);
  summary.stepCount = 50;
  const old = {
    stepIndices: [49],
    chatModel: { chatStartMetadata: { contextWindowMetadata: {
      maxContextTokens: 512000, estimatedTokensUsed: 211000,
      tokenBreakdown: { groups: [{ name: 'Tools', numTokens: 12000 }] },
    } } },
  };
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  assert.equal((await inspect()).context.usedTokens, 211000);
  assert.equal(count('GetCascadeTrajectorySteps'), 0, 'no unread tail is requested after an exactly measured step');

  summary.stepCount = 51;
  data.GetCascadeTrajectorySteps = () => ({ steps: [{ type: 'CORTEX_STEP_TYPE_CHECKPOINT', checkpoint: {} }] });
  t.mock.timers.tick(6000);
  let context = (await inspect()).context;
  assert.equal(context.available, true);
  assert.equal(context.usedTokens, 0);
  assert.equal(context.maxTokens, 512000);
  assert.deepEqual(context.segments, []);
  assert.equal(calls.findLast(({ method }) => method === 'GetCascadeTrajectorySteps').body.stepOffset, 50);
  await inspect();
  assert.equal(count('GetCascadeTrajectorySteps'), 1, 'read cache covers unchanged polls');

  summary.stepCount = 52;
  data.GetCascadeTrajectorySteps = () => ({ steps: [
    { step: { case: 'checkpoint' }, metadata: { sourceTrajectoryStepInfo: { stepIndex: 50 } } },
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { text: 'next question' } },
  ] });
  t.mock.timers.tick(6000);
  assert.equal((await inspect()).context.usedTokens, 0, 'pending input never restores the old measured total');

  summary.stepCount = 53;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [
    old, { stepIndices: [52], chatModel: { usage: { inputTokens: 300, outputTokens: 40 } } },
  ] });
  t.mock.timers.tick(6000);
  context = (await inspect()).context;
  assert.equal(context.usedTokens, 340);
  assert.equal(context.maxTokens, 512000, 'usage-only call retains known context capacity');
  assert.deepEqual(context.segments.map(({ key }) => key), ['messages'], 'no old groups after a usage-only call');

  summary.stepCount = 54;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [
    old, { stepIndices: [53], chatModel: { chatStartMetadata: { contextWindowMetadata: {
      estimatedTokensUsed: 400, maxContextTokens: 256000,
    } } } },
  ] });
  t.mock.timers.tick(6000);
  const previousTailCalls = count('GetCascadeTrajectorySteps');
  assert.equal((await inspect()).context.usedTokens, 400);
  assert.equal(count('GetCascadeTrajectorySteps'), previousTailCalls, 'fresh exact breakdown bypasses the tail');

  // A probe that fails on a later revision must not bring a *known* pre-compact
  // snapshot back even if the old record is the only generator returned.
  summary.stepCount = 130;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  data.GetCascadeTrajectorySteps = () => { throw new Error('temporary tail read failure'); };
  t.mock.timers.tick(6000);
  context = (await inspect()).context;
  assert.equal(context.usedTokens, 0);
  assert.deepEqual(context.segments, []);
  assert.equal(calls.findLast(({ method }) => method === 'GetCascadeTrajectorySteps').body.stepOffset, 66);
});

test('Sidecar does not publish a pre-compact snapshot across an unverified long gap', async (t) => {
  const { count, data, inspect, summary } = sidecarPollFixture(t);
  summary.stepCount = 140;
  const old = { stepIndices: [49], chatModel: { chatStartMetadata: { contextWindowMetadata: {
    maxContextTokens: 512000, estimatedTokensUsed: 211000,
    tokenBreakdown: { groups: [{ name: 'Tools', numTokens: 9000 }] },
  } } } };
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  data.GetCascadeTrajectorySteps = ({ stepOffset }) => {
    assert.ok(stepOffset === 76 || stepOffset === 77);
    return { steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }] };
  };
  let result = (await inspect()).context;
  assert.equal(result.available, false, 'the old aggregate does not prove the unread gap lacked a checkpoint');
  assert.equal(count('GetCascadeTrajectorySteps'), 1);

  summary.stepCount = 141;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [
    old, { chatModel: { usage: { inputTokens: 390 }, chatStartMetadata: { checkpointIndex: 50 } } },
  ] });
  t.mock.timers.tick(6000);
  result = (await inspect()).context;
  assert.equal(result.available, true);
  assert.equal(result.usedTokens, 390, 'an unindexed model call can name the post-compact checkpoint');
  assert.equal(result.maxTokens, 512000);
  assert.deepEqual(result.segments.map(({ key }) => key), ['messages']);
});

test('Sidecar uses explicit checkpoint metadata when generator rows have no step indices', () => {
  const old = { chatModel: { chatStartMetadata: { checkpointIndex: 10, contextWindowMetadata: {
    maxContextTokens: 512000, estimatedTokensUsed: 211000,
  } } } };
  const fresh = { chatModel: { usage: { inputTokens: 390 }, chatStartMetadata: { checkpointIndex: 50 } } };
  assert.equal(studioMain.extractContextBreakdownFromGm([old], { checkpointStep: 50 }).usedTokens, 0);
  const context = studioMain.extractContextBreakdownFromGm([old, fresh]);
  assert.equal(context.usedTokens, 390);
  assert.equal(context.maxTokens, 512000);

  const repeated = { stepIndices: [53], chatModel: {
    usage: { inputTokens: 470 }, chatStartMetadata: old.chatModel.chatStartMetadata,
  } };
  const afterRepeat = studioMain.extractContextBreakdownFromGm([old, repeated], { checkpointStep: 50 });
  assert.equal(afterRepeat.usedTokens, 470, 'new usage survives a repeated old context window');
  assert.equal(afterRepeat.maxTokens, 512000);
});


test('indexless GM verifies the bounded tail and repeated failures retain a known checkpoint for retry', async (t) => {
  const { calls, data, inspect, summary } = sidecarPollFixture(t);
  const old = { chatModel: { chatStartMetadata: { contextWindowMetadata: {
    maxContextTokens: 512000, estimatedTokensUsed: 88000,
  } } } };
  summary.stepCount = 2;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  data.GetCascadeTrajectorySteps = () => ({ steps: [{}, { type: 'CORTEX_STEP_TYPE_CHECKPOINT' }] });
  let context = (await inspect()).context;
  assert.deepEqual([context.usedTokens, context.maxTokens], [0, 512000]);
  assert.equal(calls.findLast(c => c.method === 'GetCascadeTrajectorySteps').body.stepOffset, 0);
  summary.stepCount = 3;
  t.mock.timers.tick(6000);
  data.GetCascadeTrajectoryGeneratorMetadata = () => { throw new Error('unavailable'); };
  for (let i = 0; i < 2; i++) {
    context = (await inspect()).context;
    assert.deepEqual([context.usedTokens, context.maxTokens], [0, 512000]);
    t.mock.timers.tick(1001);
  }
  data.GetCascadeTrajectorySteps = () => { throw new Error('tail unavailable'); };
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  assert.deepEqual([(await inspect()).context.usedTokens, (await inspect()).context.maxTokens], [0, 512000]);
});

test('a later indexed call cannot revive a repeated unanchored chat-start window', async (t) => {
  const { data, inspect, summary } = sidecarPollFixture(t);
  const header = { checkpointIndex: -1, contextWindowMetadata: {
    maxContextTokens: 300000, estimatedTokensUsed: 88000, tokenBreakdown: { groups: [
      { type: 7, name: 'Chat', numTokens: 88000, children: [{ name: '0: VIEW_FILE', numTokens: 88000 }] },
    ] },
  } };
  summary.stepCount = 4;
  data.GetCascadeTrajectorySteps = ({ stepOffset }) => {
    assert.equal(stepOffset, 1);
    return { steps: [{ type: 'CORTEX_STEP_TYPE_CHECKPOINT' }, {}, {}] };
  };
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [
    { stepIndices: [0], chatModel: { chatStartMetadata: header } },
    { stepIndices: [3], chatModel: { chatStartMetadata: header, usage: { inputTokens: 900, outputTokens: 10 } } },
  ] });
  const context = (await inspect()).context;
  assert.deepEqual([context.usedTokens, context.maxTokens], [910, 300000]);
  assert.deepEqual(context.segments.map(s => [s.key, s.tokens, s.childCount]), [['messages', 910, 0]]);
});


test('a newly confirmed checkpoint resets cached context even before the first new GM measurement', async (t) => {
  const { data, inspect, summary } = sidecarPollFixture(t);
  summary.stepCount = 1;
  const old = { stepIndices: [0], chatModel: { chatStartMetadata: { contextWindowMetadata: {
    estimatedTokensUsed: 88000, maxContextTokens: 512000,
  } } } };
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [old] });
  assert.equal((await inspect()).context.usedTokens, 88000);
  summary.stepCount = 2;
  t.mock.timers.tick(6000);
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [] });
  data.GetCascadeTrajectorySteps = () => ({ steps: [{ type: 'CORTEX_STEP_TYPE_CHECKPOINT' }] });
  const next = await inspect();
  assert.equal(next.contextEmpty, false);
  assert.deepEqual([next.context.usedTokens, next.context.maxTokens, next.context.segments], [0, 512000, []]);
  const shell = { chatModel: { chatStartMetadata: { checkpointIndex: 1, contextWindowMetadata: { maxContextTokens: 512000 } } } };
  assert.equal(studioMain.extractContextBreakdownFromGm([old, shell]).usedTokens, 0,
    'a capacity-only shell cannot supply usage, but its explicit checkpoint is authoritative');
});


test('an old header checkpoint cannot discard a current billed call across a long unverified gap', async (t) => {
  const { data, inspect, summary } = sidecarPollFixture(t);
  summary.stepCount = 100;
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [
    { stepIndices: [99], chatModel: { usage: { inputTokens: 490, outputTokens: 10 }, chatStartMetadata: {
      checkpointIndex: 10, contextWindowMetadata: { maxContextTokens: 10000, estimatedTokensUsed: 8800 },
    } } },
  ] });
  data.GetCascadeTrajectorySteps = () => ({ steps: Array.from({ length: 64 }, () => ({})) });
  const context = (await inspect()).context;
  assert.deepEqual([context.available, context.usedTokens, context.maxTokens], [true, 500, 10000]);
});

test('getLiveTasksApi promotes an idle HTTP summary parent when a child swarm worker summary is running', async () => {
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:44119', ANTIGRAVITY_CSRF_TOKEN: 'child-running-tok' };
  const fetchFn = async (url) => {
    const u = String(url);
    if (u.includes('ListConversations')) {
      return { ok: false, status: 504, json: async () => ({}) };
    }
    if (u.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            parent_idle: {
              annotations: { title: 'Parent Chat' },
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 40,
              lastModifiedTime: '2026-12-07T07:56:00Z',
              trajectoryMetadata: { rootConversationId: 'parent_idle' },
            },
            child_worker: {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              stepCount: 12,
              createdTime: '2026-12-07T07:55:00Z',
              lastModifiedTime: '2026-12-07T07:56:10Z',
              trajectoryMetadata: {
                parentConversationId: 'parent_idle',
                subagentSpec: { typeName: 'worker', role: 'Swarm Worker (menus-and-edit)' },
                agentScript: { name: 'menus-and-edit' },
              },
            },
          },
        }),
      };
    }
    if (u.includes('GetCascadeTrajectorySteps')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'Delegated to worker.' } },
          ],
        }),
      };
    }
    throw new Error('Unexpected URL: ' + u);
  };

  const res = await studioMain.getLiveTasksApi({
    env,
    fetchFn,
    allowCdpFallback: false,
    conversationId: 'other_chat',
  });
  assert.equal(res.source, 'language_server');
  assert.equal(res.running.length, 1);
  assert.equal(res.running[0].id, 'parent_idle');
  assert.equal(res.running[0].runState, 'RUN_STATE_RUNNING');
  assert.equal(res.running[0].subagentCount, 1);
  assert.equal(res.running[0].activeSubagentCount, 1);
  assert.equal(res.running[0].activity?.kind, 'subagent');
  assert.equal(res.running[0].activity?.detail, '@menus-and-edit');
});

test('getLiveTasksApi never pins waiting_ttft or streaming PLANNER_RESPONSE in 30s detail cache when summary signature stays frozen', async (t) => {
  const { count, data, live } = sidecarPollFixture(t);
  // Simulate live Antigravity behavior: stepCount, lastModifiedTime, and status stay identical
  // while a single PLANNER_RESPONSE transitions PENDING -> GENERATING (thinking) -> GENERATING (responding).
  data.GetCascadeTrajectorySteps = () => ({
    steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_PENDING', plannerResponse: {} }],
  });
  let res = await live();
  assert.equal(res.running[0].activity?.kind, 'waiting_ttft');
  assert.equal(count('GetCascadeTrajectorySteps'), 1);

  // Immediately on the next poll (even within 1s, same summary version), waiting_ttft must NOT be served from cache.
  data.GetCascadeTrajectorySteps = () => ({
    steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { thinking: '' } }],
  });
  res = await live();
  assert.equal(res.running[0].activity?.kind, 'thinking');
  assert.equal(res.running[0].activity?.detail, '');
  assert.equal(count('GetCascadeTrajectorySteps'), 2);

  // Blank thinking (no detail yet) is also uncached so the first thought snippet renders immediately.
  data.GetCascadeTrajectorySteps = () => ({
    steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { thinking: 'Checking cache policy' } }],
  });
  res = await live();
  assert.equal(res.running[0].activity?.kind, 'thinking');
  assert.equal(res.running[0].activity?.detail, 'Checking cache policy');
  assert.equal(count('GetCascadeTrajectorySteps'), 3);

  // Streaming thinking/responding uses a bounded 1.5s TTL (not 30s), so it transitions promptly once 1.5s passes.
  data.GetCascadeTrajectorySteps = () => ({
    steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { response: 'Here is the fix.' } }],
  });
  res = await live();
  assert.equal(res.running[0].activity?.kind, 'thinking', 'within 1.5s streaming TTL, concurrent polls coalesce');
  assert.equal(count('GetCascadeTrajectorySteps'), 3);

  t.mock.timers.tick(1501);
  res = await live();
  assert.equal(res.running[0].activity?.kind, 'responding');
  assert.equal(res.running[0].activity?.detail, 'Here is the fix.');
  assert.equal(count('GetCascadeTrajectorySteps'), 4);
});

test('getLiveTasksApi({ fresh: true }) bypasses positive caches while still respecting ListConversations failure cooldown', async (t) => {
  const { count, data, opts } = sidecarPollFixture(t);
  data.ListConversations = () => { throw new Error('rpc_unimplemented'); };
  let res = await studioMain.getLiveTasksApi({ ...opts, allowCdpFallback: false });
  assert.equal(res.source, 'language_server');
  assert.equal(count('ListConversations'), 1);
  assert.equal(count('GetAllCascadeTrajectories'), 1);
  assert.equal(count('GetCascadeTrajectorySteps'), 1);

  // Immediate fresh read bypasses GetAllCascadeTrajectories & readActivity positive caches,
  // but must NOT hammer a failed ListConversations during its 30s failure cooldown.
  res = await studioMain.getLiveTasksApi({ ...opts, allowCdpFallback: false, fresh: true });
  assert.equal(res.source, 'language_server');
  assert.equal(count('ListConversations'), 1, 'failed ListConversations stays in cooldown even on fresh live-tasks');
  assert.equal(count('GetAllCascadeTrajectories'), 2, 'fresh read bypasses 3s index cache');
  assert.equal(count('GetCascadeTrajectorySteps'), 2, 'fresh read bypasses activity cache');
});

test('per-parent child ListConversations failure cooldown does not poison root ListConversations', async (t) => {
  const { callConversationService } = await import('../sidecars/studio/server/host-services.mjs');
  t.mock.timers.enable({ apis: ['Date'] });
  const seenBodies = [];
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9199', ANTIGRAVITY_CSRF_TOKEN: 'scope-tok' };
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenBodies.push(body);
    if (body.parentConversationId === 'child-parent-1') {
      return { ok: false, status: 503 };
    }
    return { ok: true, json: async () => ({ conversations: [{ id: 'root-1' }] }) };
  };

  const childFail = await callConversationService(
    'ListConversations',
    { pageSize: 30, parentConversationId: 'child-parent-1', includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  assert.equal(childFail.ok, false);
  assert.equal(childFail.reason, 'http_503');

  // Root list must still succeed immediately instead of inheriting child-parent-1's 30s cooldown
  const rootOk = await callConversationService(
    'ListConversations',
    { pageSize: 30, includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  assert.equal(rootOk.ok, true);
  assert.equal(rootOk.data.conversations[0].id, 'root-1');

  // Same failing child request stays in cooldown without hitting fetch again
  const childCooldown = await callConversationService(
    'ListConversations',
    { pageSize: 30, parentConversationId: 'child-parent-1', includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  assert.equal(childCooldown.ok, false);
  assert.equal(seenBodies.length, 2);
});

test('scripts-core parses Windows system proxy formats and falls back cleanly in scriptChildEnv', () => {
  assert.deepEqual(scriptsCore.parseWindowsProxyServer('127.0.0.1:7890'), {
    httpProxy: 'http://127.0.0.1:7890',
    httpsProxy: 'http://127.0.0.1:7890',
  });
  assert.deepEqual(scriptsCore.parseWindowsProxyServer('http://127.0.0.1:7897/'), {
    httpProxy: 'http://127.0.0.1:7897',
    httpsProxy: 'http://127.0.0.1:7897',
  });
  assert.deepEqual(
    scriptsCore.parseWindowsProxyServer('http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:1080'),
    {
      httpProxy: 'http://127.0.0.1:7890',
      httpsProxy: 'http://127.0.0.1:7891',
    }
  );
  assert.deepEqual(scriptsCore.parseWindowsProxyServer('http=127.0.0.1:7890;socks=127.0.0.1:1080'), {
    httpProxy: 'http://127.0.0.1:7890',
    httpsProxy: '',
  });
  assert.deepEqual(scriptsCore.parseWindowsProxyServer('https=127.0.0.1:7891;socks=127.0.0.1:1080'), {
    httpProxy: '',
    httpsProxy: 'http://127.0.0.1:7891',
  });
  assert.equal(scriptsCore.parseWindowsProxyServer('socks=127.0.0.1:1080'), null);
  assert.equal(scriptsCore.parseWindowsProxyServer('socks5://127.0.0.1:1080'), null);
  assert.equal(scriptsCore.parseWindowsProxyServer('http://127.0.0.1:7890/path?x=1'), null);

  const regEnabled = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    127.0.0.1:7890',
  ].join('\r\n');
  assert.deepEqual(scriptsCore.parseWindowsRegProxyOutput(regEnabled), {
    httpProxy: 'http://127.0.0.1:7890',
    httpsProxy: 'http://127.0.0.1:7890',
  });

  const regDisabled = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x0',
    '    ProxyServer    REG_SZ    127.0.0.1:7890',
  ].join('\r\n');
  assert.equal(scriptsCore.parseWindowsRegProxyOutput(regDisabled), null);

  // Windows fallback injects system proxy + NODE_USE_ENV_PROXY=1 + loopback NO_PROXY when env proxy is absent
  let sysCalls = 0;
  const fallbackEnv = scriptsCore.scriptChildEnv('C:\\data', {
    platform: 'win32',
    baseEnv: {
      PATH: 'C:\\Windows\\System32',
      http_proxy: '   ',
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'secret',
    },
    readSystemProxy: () => {
      sysCalls += 1;
      return { httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'http://127.0.0.1:7890' };
    },
  });
  assert.equal(sysCalls, 1);
  assert.equal(fallbackEnv.HTTP_PROXY, 'http://127.0.0.1:7890');
  assert.equal(fallbackEnv.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(fallbackEnv.http_proxy, undefined);
  assert.equal(fallbackEnv.NODE_USE_ENV_PROXY, '1');
  assert.equal(fallbackEnv.ANTIGRAVITY_SIDECAR_UI_TOKEN, undefined);
  assert.match(fallbackEnv.NO_PROXY, /127\.0\.0\.1/);
  assert.match(fallbackEnv.NO_PROXY, /localhost/);

  // Explicit env proxy wins without touching Windows registry, and enables NODE_USE_ENV_PROXY if unset
  let explicitSysCalls = 0;
  const explicitEnv = scriptsCore.scriptChildEnv('C:\\data', {
    platform: 'win32',
    baseEnv: { HTTP_PROXY: 'http://127.0.0.1:10809', NO_PROXY: 'corp.local' },
    readSystemProxy: () => {
      explicitSysCalls += 1;
      return { httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'http://127.0.0.1:7890' };
    },
  });
  assert.equal(explicitSysCalls, 0);
  assert.equal(explicitEnv.HTTP_PROXY, 'http://127.0.0.1:10809');
  assert.equal(explicitEnv.HTTPS_PROXY, undefined);
  assert.equal(explicitEnv.NODE_USE_ENV_PROXY, '1');
  assert.match(explicitEnv.NO_PROXY, /corp\.local/);
  assert.match(explicitEnv.NO_PROXY, /127\.0\.0\.1/);

  // Explicit NODE_USE_ENV_PROXY=0 opts out of both system proxy injection and forcing env proxy
  let optOutSysCalls = 0;
  const optOutEnv = scriptsCore.scriptChildEnv('C:\\data', {
    platform: 'win32',
    baseEnv: { NODE_USE_ENV_PROXY: '0' },
    readSystemProxy: () => {
      optOutSysCalls += 1;
      return { httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'http://127.0.0.1:7890' };
    },
  });
  assert.equal(optOutSysCalls, 0);
  assert.equal(optOutEnv.HTTP_PROXY, undefined);
  assert.equal(optOutEnv.NODE_USE_ENV_PROXY, '0');

  // Non-Windows platforms never query Windows system proxy
  let linuxSysCalls = 0;
  const linuxEnv = scriptsCore.scriptChildEnv('/tmp/data', {
    platform: 'linux',
    baseEnv: { PATH: '/usr/bin' },
    readSystemProxy: () => {
      linuxSysCalls += 1;
      return { httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'http://127.0.0.1:7890' };
    },
  });
  assert.equal(linuxSysCalls, 0);
  assert.equal(linuxEnv.HTTP_PROXY, undefined);

  // Windows ProxyOverride maps domains/IPs/CIDRs into NO_PROXY without emitting <local> or invalid globs
  assert.deepEqual(
    scriptsCore.parseWindowsProxyOverride(
      '*.corp.local;intranet.example.com;10.*;192.168.*;172.16.0.0/12;[::1];127.0.0.1:8080;<local>;bad*glob;http://evil/path'
    ),
    ['.corp.local', 'intranet.example.com', '10.0.0.0/8', '192.168.0.0/16', '172.16.0.0/12', '[::1]', '127.0.0.1:8080']
  );

  const regWithOverride = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    http=127.0.0.1:7890;socks=127.0.0.1:1080',
    '    ProxyOverride    REG_SZ    *.corp.local;10.*;192.168.0.0/16;<local>',
  ].join('\r\n');
  const parsedWithOverride = scriptsCore.parseWindowsRegProxyOutput(regWithOverride);
  assert.deepEqual(parsedWithOverride, {
    httpProxy: 'http://127.0.0.1:7890',
    httpsProxy: '',
    noProxy: ['.corp.local', '10.0.0.0/8', '192.168.0.0/16'],
  });

  // Per-protocol http-only proxy never fabricates HTTPS_PROXY, and merges ProxyOverride + existing NO_PROXY + loopback
  const perProtoEnv = scriptsCore.scriptChildEnv('C:\\data', {
    platform: 'win32',
    baseEnv: {
      PATH: 'C:\\Windows\\System32',
      NO_PROXY: 'existing.local,.corp.local',
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'secret-token',
    },
    readSystemProxy: () => parsedWithOverride,
  });
  assert.equal(perProtoEnv.HTTP_PROXY, 'http://127.0.0.1:7890');
  assert.equal(perProtoEnv.HTTPS_PROXY, undefined, 'per-protocol http= must not fabricate HTTPS_PROXY');
  assert.equal(perProtoEnv.NODE_USE_ENV_PROXY, '1');
  assert.equal(perProtoEnv.ANTIGRAVITY_SIDECAR_UI_TOKEN, undefined);
  assert.equal(perProtoEnv.NO_PROXY, perProtoEnv.no_proxy);
  const noProxyTokens = perProtoEnv.NO_PROXY.split(',');
  assert.ok(noProxyTokens.includes('existing.local'));
  assert.ok(noProxyTokens.includes('.corp.local'));
  assert.ok(noProxyTokens.includes('10.0.0.0/8'));
  assert.ok(noProxyTokens.includes('192.168.0.0/16'));
  assert.ok(noProxyTokens.includes('localhost'));
  assert.ok(noProxyTokens.includes('127.0.0.1'));
  assert.ok(noProxyTokens.includes('::1'));
  assert.ok(noProxyTokens.includes('[::1]'));
  assert.equal(noProxyTokens.filter((tok) => tok === '.corp.local').length, 1, 'deduplicates NO_PROXY entries');
  assert.equal(noProxyTokens.some((tok) => /<local>/i.test(tok)), false, 'never emits raw <local> into NO_PROXY');
});

test('concurrent loadLiveTasks during idle poll + wakeup hint keeps 800ms fresh confirm timer without clobbering', async () => {
  const liveTasksSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/live-tasks.js', import.meta.url), 'utf8');
  const inspectorSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/inspector.js', import.meta.url), 'utf8');

  let now = 10_000;
  let nextTimerId = 1;
  const activeTimers = new Map();
  const windowListeners = new Map();
  const pendingFetches = [];

  const mockSetTimeout = (fn, delay) => {
    const id = nextTimerId++;
    activeTimers.set(id, { id, fn, delay, targetAt: now + delay });
    return id;
  };
  const mockClearTimeout = (id) => {
    activeTimers.delete(id);
  };

  const sandbox = {
    Set, Map, Array, Object, Promise, Number, Boolean, String, JSON, Math,
    Date: { now: () => now },
    URLSearchParams,
    setTimeout: mockSetTimeout,
    clearTimeout: mockClearTimeout,
    setInterval: () => 9999,
    clearInterval: () => {},
    activeTab: 'chat',
    currentConfig: { language: 'en' },
    document: {
      visibilityState: 'visible',
      hasFocus: () => true,
      getElementById: () => null,
      createElement: () => ({
        className: '',
        setAttribute() {},
        append() {},
        appendChild() {},
        addEventListener() {},
      }),
      addEventListener() {},
      querySelectorAll: () => [],
    },
    window: {
      location: { search: '', origin: 'http://127.0.0.1:1234' },
      innerWidth: 320,
      innerHeight: 600,
      addEventListener(type, fn) {
        const list = windowListeners.get(type) || [];
        list.push(fn);
        windowListeners.set(type, list);
      },
    },
    apiFetch(pathStr, opts) {
      const body = JSON.parse(opts?.body || '{}');
      return new Promise((resolve) => {
        pendingFetches.push({ pathStr, body, resolve });
      });
    },
    renderStaticChrome() {},
    renderNotifySection() {},
    renderScriptsCard() {},
    refreshStatus() {},
    checkUpdateSilently() {},
    loadNotifyConfig() {},
    loadAiTranslateConfig() {},
    loadScripts() {},
    toggleGroupCollapse() {},
    openScriptForm() {},
    closeScriptForm() {},
    triggerSaveScript() {},
    showToast() {},
  };
  sandbox.window.parent = sandbox.window;

  const ctx = vm.createContext(sandbox);
  // Load inspector helpers + live-tasks loader together, skipping bottom auto-bootstrap side effects
  const liveTasksLoaderStart = liveTasksSrc.indexOf('    const readLiveTasks = createChatLoader(');
  assert.ok(liveTasksLoaderStart > 0);
  const inspectorInitStart = inspectorSrc.indexOf('    renderStaticChrome();');
  assert.ok(inspectorInitStart > 0);
  const inspectorAfterInit = inspectorSrc.indexOf('    function isStudioFrameVisible()');
  assert.ok(inspectorAfterInit > inspectorInitStart);
  const inspectorRefreshCall = inspectorSrc.lastIndexOf('    refreshChatData();');
  assert.ok(inspectorRefreshCall > inspectorAfterInit);

  const combined = [
    'let liveTasksState = { available: true, running: [], recent: [], sideQuestions: [], sideQuestionConvoId: "", checkedAt: null, source: "" };',
    'function renderLiveTasksCard() {}',
    inspectorSrc.slice(0, inspectorInitStart),
    inspectorSrc.slice(inspectorAfterInit, inspectorRefreshCall),
    liveTasksSrc.slice(liveTasksLoaderStart),
  ].join('\n');
  vm.runInContext(combined, ctx);

  // 1. Start an idle live-tasks poll (in-flight)
  const firstCall = ctx.loadLiveTasks();
  await new Promise(setImmediate);
  assert.equal(pendingFetches.length, 1);
  assert.equal(pendingFetches[0].body.fresh, undefined);

  // 2. While idle poll is in-flight, host sends ag-cs:activity-hint (running: true)
  const msgListeners = windowListeners.get('message') || [];
  assert.ok(msgListeners.length >= 1);
  for (const fn of msgListeners) {
    fn({
      source: sandbox.window.parent,
      origin: 'http://127.0.0.1:1234',
      data: { type: 'ag-cs:activity-hint', running: true },
    });
  }

  // Resolve initial idle poll -> triggers fresh rerun inside the same createChatLoader batch
  pendingFetches.shift().resolve({
    ok: true,
    json: async () => ({ ok: true, available: true, running: [], recent: [] }),
  });
  await new Promise(setImmediate);
  assert.equal(pendingFetches.length, 1, 'wakeup triggers fresh rerun inside shared batch');
  assert.equal(pendingFetches[0].body.fresh, true);

  // Resolve fresh rerun (still idle, before LS catches up)
  pendingFetches.shift().resolve({
    ok: true,
    json: async () => ({ ok: true, available: true, running: [], recent: [] }),
  });
  await firstCall;
  await new Promise(setImmediate);

  // Final active live-tasks timer MUST be 800ms with fresh:true, NOT overwritten to 20000ms/60000ms
  const chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.ok(chatTimerId !== null, 'chatPollTimer should be active');
  const chatTimer = activeTimers.get(chatTimerId);
  assert.equal(chatTimer?.delay, 800, 'concurrent loadLiveTasks must preserve 800ms wakeup confirm timer');
  assert.equal(vm.runInContext('chatPollFresh', ctx), true, '800ms wakeup confirm must request fresh poll');

  // 3. Even if a regular scheduleChatPoll() (e.g. host blur) fires immediately, it must NOT clobber the earlier 800ms timer
  ctx.scheduleChatPoll({ rescheduleInspector: true });
  assert.equal(vm.runInContext('chatPollTimer', ctx), chatTimerId, 'later regular poll must not clobber earlier 800ms timer');
  assert.equal(activeTimers.get(chatTimerId)?.delay, 800);

  // Firing the 800ms timer invokes loadLiveTasks({ fresh: true })
  now += 800;
  chatTimer.fn();
  await new Promise(setImmediate);
  assert.equal(pendingFetches.length, 1);
  assert.equal(pendingFetches[0].body.fresh, true, '800ms wakeup confirm executes fresh /api/live-tasks read');
  pendingFetches.shift().resolve({
    ok: true,
    json: async () => ({ ok: true, available: true, running: [], recent: [] }),
  });
  await new Promise(setImmediate);
  const steadyTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(steadyTimerId)?.delay, 20000, 'after confirm settles idle, returns to steady 20s poll');
});

test('custom scripts strip host credentials and redact both streams and persisted summary', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-script-redact-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tokens = { ANTIGRAVITY_CSRF_TOKEN: 'mock.csrf$123', ANTIGRAVITY_SIDECAR_TOKEN: 'mock.sidecar$456' };
  const filename = require.resolve('../src/scripts-core.js');
  const localRequire = createRequire(filename);
  const runner = {};
  let childEnv;
  function spawn(cmd, args, options) {
    childEnv = options.env;
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    queueMicrotask(() => {
      for (const stream of [child.stdout, child.stderr]) {
        stream.emit('data', 'mock.');
        stream.emit('data', 'csrf$123 mock.sidecar$456');
      }
      child.emit('close', 0);
    });
    return child;
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: runner, Buffer, setTimeout, clearTimeout,
    process: { env: tokens, platform: 'linux', execPath: process.execPath, cwd: () => dir },
    require: id => id === 'node:child_process' ? { spawn } : localRequire(id),
  });
  const env = scriptsCore.scriptChildEnv(dir, { platform: 'linux', baseEnv: {
    antigravity_csrf_token: 'secret', Antigravity_Auth_Key: 'secret', PATH: 'bin', NODE_OPTIONS: '--no-warnings',
  } });
  assert.equal(env.antigravity_csrf_token, undefined);
  assert.equal(env.Antigravity_Auth_Key, undefined);
  assert.equal(env.PATH, 'bin');
  assert.equal(env.NODE_OPTIONS, '--no-warnings');
  const scriptPath = path.join(dir, 'echo.mjs');
  fs.writeFileSync(scriptPath, '');
  const { script } = scriptsCore.upsertCustomScript(dir, { name: 'echo', scriptPath });
  const result = await runner.exports.runCustomScript(dir, script.id);
  for (const key of Object.keys(tokens)) assert.equal(childEnv[key], undefined);
  assert.equal(result.ok, true);
  for (const text of [result.stdout, result.stderr, result.summary, scriptsCore.readScriptsConfig(dir)[0].lastSummary]) {
    assert.ok(text.includes('[REDACTED] [REDACTED]'));
    for (const token of Object.values(tokens)) assert.ok(!text.includes(token));
  }
});

test('custom scripts redact short tokens and secrets crossing the 16 KiB truncation boundary before clipping', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-script-boundary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tokens = { ANTIGRAVITY_CSRF_TOKEN: 'fake-123456789', ANTIGRAVITY_SIDECAR_TOKEN: 'tok' };
  const filename = require.resolve('../src/scripts-core.js');
  const localRequire = createRequire(filename);
  const runner = {};
  function spawn() {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    queueMicrotask(() => {
      // Place fake-123456789 right across the 16 KiB tail boundary (16384 bytes from end)
      const tailPad = 'x'.repeat(16384 - 12);
      child.stdout.emit('data', 'prefix-' + tokens.ANTIGRAVITY_CSRF_TOKEN + tailPad);
      child.stderr.emit('data', 'short:' + tokens.ANTIGRAVITY_SIDECAR_TOKEN);
      child.emit('close', 0);
    });
    return child;
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: runner, Buffer, setTimeout, clearTimeout,
    process: { env: tokens, platform: 'linux', execPath: process.execPath, cwd: () => dir },
    require: id => id === 'node:child_process' ? { spawn } : localRequire(id),
  });
  const scriptPath = path.join(dir, 'boundary.mjs');
  fs.writeFileSync(scriptPath, '');
  const { script } = scriptsCore.upsertCustomScript(dir, { name: 'boundary', scriptPath });
  const result = await runner.exports.runCustomScript(dir, script.id);
  assert.equal(result.ok, true);
  assert.ok(!result.stdout.includes('123456789'), 'no partial fragment of boundary-crossing secret leaks');
  assert.ok(!result.stderr.includes('short:tok'), 'short host token is redacted');
  assert.ok(result.stderr.includes('short:[REDACTED]'));
});

test('cdp-bridge sideQuestionsCache honors short TTL, explicit invalidation, cacheVersion, and forceRefresh generation guard', async (t) => {
  const {
    SIDE_QUESTIONS_CACHE_TTL_MS,
    invalidateSideQuestionsCache,
    queryHostSideQuestions,
  } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 0, 0) });
  t.after(() => invalidateSideQuestionsCache(''));

  assert.ok(SIDE_QUESTIONS_CACHE_TTL_MS <= 2000, 'SIDE_QUESTIONS_CACHE_TTL_MS should stay <= 2s to avoid multi-second deletion lag');

  const cid = 'conv-cache-test-1';
  let probeCount = 0;
  let hostSnap = { ok: true, conversationId: cid, items: [{ cascadeId: 'sq-1', question: 'Q1' }, { cascadeId: 'sq-2', question: 'Q2' }] };
  let holdNextProbe = null;

  const mockCdp = {
    readActivePorts: () => [6772],
    listPages: async () => [{ webSocketDebuggerUrl: 'ws://127.0.0.1:6772/devtools/page/1', url: `http://127.0.0.1/c/${cid}` }],
    isAntigravityPageTarget: () => true,
    CdpSession: {
      connect: async () => ({
        evaluate: async () => {
          probeCount += 1;
          if (holdNextProbe) {
            const p = holdNextProbe;
            holdNextProbe = null;
            return p;
          }
          return hostSnap;
        },
        close() {},
      }),
    },
  };

  let cacheHits = 0;
  const query = (opts = {}) =>
    queryHostSideQuestions(cid, {
      cdpClient: mockCdp,
      useCache: true,
      onCacheHit: () => {
        cacheHits += 1;
      },
      ...opts,
    });

  // 1. Initial probe caches within SIDE_QUESTIONS_CACHE_TTL_MS
  const first = await query({ cacheVersion: 'v1' });
  assert.equal(first.items.length, 2);
  assert.equal(probeCount, 1);
  assert.equal(cacheHits, 0);

  const cached = await query({ cacheVersion: 'v1' });
  assert.equal(cached.items.length, 2);
  assert.equal(probeCount, 1, 'second call within TTL hits cache');
  assert.equal(cacheHits, 1);

  // 2. cacheVersion mismatch bypasses stale cache immediately
  hostSnap = { ok: true, conversationId: cid, items: [{ cascadeId: 'sq-1', question: 'Q1' }] };
  const byVersion = await query({ cacheVersion: 'v2' });
  assert.deepEqual(byVersion.items.map((x) => x.cascadeId), ['sq-1']);
  assert.equal(probeCount, 2);

  // 3. invalidateSideQuestionsCache drops entry immediately before TTL
  hostSnap = { ok: true, conversationId: cid, items: [] };
  invalidateSideQuestionsCache(cid);
  const afterInvalidate = await query({ cacheVersion: 'v2' });
  assert.deepEqual(afterInvalidate.items, []);
  assert.equal(probeCount, 3);

  // 4. forceRefresh prevents an older slower in-flight probe from backfilling stale items
  t.mock.timers.tick(SIDE_QUESTIONS_CACHE_TTL_MS + 10);
  let resolveSlow;
  holdNextProbe = new Promise((r) => {
    resolveSlow = r;
  });
  const slowPromise = query();
  await Promise.resolve();
  hostSnap = { ok: true, conversationId: cid, items: [{ cascadeId: 'sq-fresh', question: 'Fresh' }] };
  const forced = await query({ forceRefresh: true });
  assert.deepEqual(forced.items.map((x) => x.cascadeId), ['sq-fresh']);

  resolveSlow({ ok: true, conversationId: cid, items: [{ cascadeId: 'sq-stale', question: 'Stale' }] });
  await slowPromise;

  const afterSlow = await query();
  assert.deepEqual(
    afterSlow.items.map((x) => x.cascadeId),
    ['sq-fresh'],
    'late pre-forceRefresh probe must never overwrite fresh cache entry'
  );
});

test('getLiveTasksApi reconciles side-question deletion symmetrically across CDP cache and 3s summary cache', async (t) => {
  const {
    SIDE_QUESTIONS_CACHE_TTL_MS,
    invalidateSideQuestionsCache,
    queryHostSideQuestions,
  } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sq-del-')));
  t.after(() => {
    invalidateSideQuestionsCache('');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 5, 0) });

  const parentId = 'parent-sq-del-1';
  const sq1 = 'sq-keep-1111';
  const sq2 = 'sq-drop-2222';
  const sqOpen = 'sq-unsaved-open-3333';

  let persistedIds = [sq1, sq2];
  let persistedTitles = { [sq1]: 'Keep Question', [sq2]: 'Deleted Question' };
  let hostCdpItems = [
    { cascadeId: sq1, tabId: `side_question__${sq1}`, question: 'Keep Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
    { cascadeId: sq2, tabId: `side_question__${sq2}`, question: 'Deleted Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
  ];
  let cdpProbeCount = 0;
  let sumCalls = 0;
  let invalidatedIds = [];

  const mockCdp = {
    readActivePorts: () => [6772],
    listPages: async () => [{ webSocketDebuggerUrl: 'ws://127.0.0.1:6772/devtools/page/1', url: `http://127.0.0.1/c/${parentId}` }],
    isAntigravityPageTarget: () => true,
    CdpSession: {
      connect: async () => ({
        evaluate: async () => {
          cdpProbeCount += 1;
          return { ok: true, conversationId: parentId, items: hostCdpItems.map((x) => ({ ...x })) };
        },
        close() {},
      }),
    },
  };

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      sumCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            [parentId]: {
              summary: 'Main Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 20,
              annotations: {
                title: 'Main Chat',
                sideQuestionCascadeIds: [...persistedIds],
                sideQuestionTitles: { ...persistedTitles },
              },
            },
          },
        }),
      };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: body.parentConversationId
            ? []
            : [{ id: parentId, annotations: { title: 'Main Chat' }, state: { runState: 'RUN_STATE_IDLE' } }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const callLive = (opts = {}) =>
    studioMain.getLiveTasksApi({
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9455', ANTIGRAVITY_CSRF_TOKEN: 'sq-del-tok' },
      fetchFn,
      dataDir: tmpDir,
      conversationId: parentId,
      allowCdpFallback: true,
      querySideQuestionsFn: (id, qOpts) => queryHostSideQuestions(id, { ...qOpts, cdpClient: mockCdp, useCache: true }),
      invalidateSideQuestionsCacheFn: (id) => {
        invalidatedIds.push(id);
        invalidateSideQuestionsCache(id);
      },
      ...opts,
    });

  // 1. Baseline poll sees both side questions
  const r1 = await callLive();
  assert.deepEqual(r1.sideQuestions.map((q) => q.cascadeId).sort(), [sq1, sq2].sort());
  assert.equal(cdpProbeCount, 1);
  assert.equal(sumCalls, 1);

  // 2. Direction 2: After 1.6s (> 1.5s CDP TTL, < 3s LS summary cache TTL), user deletes sq2.
  // Fresh CDP drops sq2 while cached GetAllCascadeTrajectories still lists sq2.
  // getLiveTasksApi must immediately verify with a fresh GetAllCascadeTrajectories and drop sq2.
  t.mock.timers.tick(SIDE_QUESTIONS_CACHE_TTL_MS + 100);
  persistedIds = [sq1];
  persistedTitles = { [sq1]: 'Keep Question' };
  hostCdpItems = [
    { cascadeId: sq1, tabId: `side_question__${sq1}`, question: 'Keep Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
  ];
  const r2 = await callLive({ fresh: false });
  assert.deepEqual(r2.sideQuestions.map((q) => q.cascadeId), [sq1], 'fresh CDP drop must trigger fresh summary check instead of resurrecting deleted sq2');
  assert.equal(sumCalls, 2, 'triggered fresh GetAllCascadeTrajectories despite 3s index cache');
  assert.equal(cdpProbeCount, 2);

  // 3. Direction 1: Within 500ms (< 1.5s CDP cache TTL), user deletes the last persisted sq1,
  // AND host closedTabs leaves a stale tombstone while a new open unsaved /btw tab exists.
  // Fresh summary drops sq1 -> invalidates stale CDP cache -> re-probes fresh CDP -> filters tombstone, keeps open tab.
  t.mock.timers.tick(500);
  persistedIds = [];
  persistedTitles = {};
  hostCdpItems = [
    // Simulate a stale closedTab tombstone for sq1 plus a brand-new open /btw tab
    { cascadeId: sq1, tabId: `side_question__${sq1}`, question: 'Keep Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
    { cascadeId: sqOpen, tabId: `side_question__${sqOpen}`, question: 'New Open Draft', minimized: false, isOpenTab: true, isRunning: false, index: 0 },
  ];
  // Force summaries past 3s cache OR read via fresh summary while CDP cache was still warm:
  // Re-warm CDP cache right before deleting so sideQFromCache is true on the poll that sees fresh summaries.
  await queryHostSideQuestions(parentId, { cdpClient: mockCdp, useCache: true, forceRefresh: true });
  const cdpBeforeDeletePoll = cdpProbeCount;
  invalidatedIds = [];
  t.mock.timers.tick(100);
  // Advance LS index past 3s while keeping CDP cache warm (100ms old < 1500ms TTL)
  // First seed CDP cache again after advancing 3100ms
  t.mock.timers.tick(3100);
  // Temporarily seed stale pre-delete snapshot into CDP cache
  hostCdpItems = [
    { cascadeId: sq1, tabId: `side_question__${sq1}`, question: 'Keep Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
  ];
  await queryHostSideQuestions(parentId, { cdpClient: mockCdp, useCache: true, forceRefresh: true });
  const probesAfterSeed = cdpProbeCount;
  // Now host has deleted sq1 (only tombstone + new open tab remain on fresh CDP)
  hostCdpItems = [
    { cascadeId: sq1, tabId: `side_question__${sq1}`, question: 'Keep Question', minimized: true, isOpenTab: false, isRunning: false, index: null },
    { cascadeId: sqOpen, tabId: `side_question__${sqOpen}`, question: 'New Open Draft', minimized: false, isOpenTab: true, isRunning: false, index: 0 },
  ];
  t.mock.timers.tick(200);
  const r3 = await callLive({ fresh: false });
  assert.ok(invalidatedIds.includes(parentId), 'persisted deletion must invalidate sideQuestionsCache for parentId');
  assert.equal(cdpProbeCount, probesAfterSeed + 1, 'cached CDP snapshot was invalidated and re-probed once immediately');
  assert.ok(cdpProbeCount > cdpBeforeDeletePoll);
  assert.deepEqual(
    r3.sideQuestions.map((q) => q.cascadeId),
    [sqOpen],
    'deleted closed tombstone sq1 is dropped while active open /btw tab is preserved'
  );
});

test('getLiveTasksApi({ fresh: true }) bypasses child ListConversations cache so deleted sub-conversations disappear immediately', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sub-del-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 10, 0) });

  const parentId = 'parent-sub-del-1';
  let children = [
    { id: 'sub-1', annotations: { title: 'Researcher' }, state: { runState: 'RUN_STATE_IDLE' }, metadata: { createTime: '2026-12-16T10:00:00Z' } },
    { id: 'sub-2', annotations: { title: 'Reviewer' }, state: { runState: 'RUN_STATE_IDLE' }, metadata: { createTime: '2026-12-16T10:01:00Z' } },
  ];
  let childListCalls = 0;

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      const summaries = {
        [parentId]: { summary: 'Main Work', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 15 },
      };
      for (const ch of children) {
        summaries[ch.id] = {
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 4,
          trajectoryMetadata: { parentConversationId: parentId, subagentSpec: { role: ch.annotations.title } },
        };
      }
      return { ok: true, status: 200, json: async () => ({ trajectorySummaries: summaries }) };
    }
    if (u.includes('ListConversations') && body.parentConversationId === parentId) {
      childListCalls += 1;
      return { ok: true, status: 200, json: async () => ({ conversations: children.map((c) => ({ ...c })) }) };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [{ id: parentId, annotations: { title: 'Main Work' }, state: { runState: 'RUN_STATE_IDLE' } }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const opts = {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9456', ANTIGRAVITY_CSRF_TOKEN: 'sub-del-tok' },
    fetchFn,
    dataDir: tmpDir,
    conversationId: parentId,
    allowCdpFallback: false,
  };

  const r1 = await studioMain.getLiveTasksApi(opts);
  assert.equal(r1.recent[0].subagentCount, 2);
  assert.deepEqual(r1.recent[0].subagents.map((s) => s.id), ['sub-1', 'sub-2']);
  assert.equal(childListCalls, 1);

  // User deletes sub-2 within 500ms (< 3s INDEX_TTL_MS): fresh poll must immediately drop sub-2
  t.mock.timers.tick(500);
  children = [children[0]];
  const r2 = await studioMain.getLiveTasksApi({ ...opts, fresh: true });
  assert.equal(r2.recent[0].subagentCount, 1);
  assert.deepEqual(r2.recent[0].subagents.map((s) => s.id), ['sub-1']);
  assert.equal(childListCalls, 2, 'fresh live-tasks poll must bypass child ListConversations cache');

  // User deletes the last sub-conversation sub-1 within 500ms: immediately becomes 0
  t.mock.timers.tick(500);
  children = [];
  const r3 = await studioMain.getLiveTasksApi({ ...opts, fresh: true });
  assert.equal(r3.recent[0].subagentCount, 0);
  assert.deepEqual(r3.recent[0].subagents, []);
  assert.equal(childListCalls, 3);
});

test('Studio chat polling speeds up to 2s fresh when focused with side questions or subagents and preserves 20s/60s idle throttling when empty', async () => {
  const liveTasksSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/live-tasks.js', import.meta.url), 'utf8');
  const inspectorSrc = fs.readFileSync(new URL('../sidecars/studio/ui/scripts/inspector.js', import.meta.url), 'utf8');

  let now = 50_000;
  let nextTimerId = 1;
  const activeTimers = new Map();
  const windowListeners = new Map();
  const apiCalls = [];
  let livePayload = {
    ok: true,
    available: true,
    running: [],
    recent: [{ id: 'conv-1', title: 'Main', subagentCount: 0, subagents: [] }],
    sideQuestions: [{ cascadeId: 'sq-1', tabId: 'side_question__sq-1', question: 'Quick check', minimized: true }],
    sideQuestionConvoId: 'conv-1',
  };
  let openSideQuestionResp = { ok: false, reason: 'side_question_not_found' };

  const sandbox = {
    Set, Map, Array, Object, Promise, Number, Boolean, String, JSON, Math,
    Date: { now: () => now },
    URLSearchParams,
    setTimeout(fn, delay) {
      const id = nextTimerId++;
      activeTimers.set(id, { id, fn, delay });
      return id;
    },
    clearTimeout(id) {
      activeTimers.delete(id);
    },
    setInterval: () => 9999,
    clearInterval: () => {},
    activeTab: 'chat',
    currentConfig: { language: 'en' },
    document: {
      visibilityState: 'visible',
      hasFocus: () => true,
      getElementById: () => null,
      createElement: () => ({
        className: '',
        setAttribute() {},
        append() {},
        appendChild() {},
        addEventListener() {},
      }),
      addEventListener() {},
      querySelectorAll: () => [],
    },
    window: {
      location: { search: '?conversationId=conv-1', origin: 'http://127.0.0.1:1234' },
      innerWidth: 320,
      innerHeight: 600,
      addEventListener(type, fn) {
        const list = windowListeners.get(type) || [];
        list.push(fn);
        windowListeners.set(type, list);
      },
    },
    apiFetch(pathStr, opts) {
      const body = JSON.parse(opts?.body || '{}');
      apiCalls.push({ pathStr, body });
      if (pathStr === '/api/side-question/open') {
        return Promise.resolve({ ok: true, json: async () => openSideQuestionResp });
      }
      return Promise.resolve({ ok: true, json: async () => livePayload });
    },
    renderStaticChrome() {},
    renderNotifySection() {},
    renderScriptsCard() {},
    refreshStatus() {},
    checkUpdateSilently() {},
    loadNotifyConfig() {},
    loadAiTranslateConfig() {},
    loadScripts() {},
    toggleGroupCollapse() {},
    openScriptForm() {},
    closeScriptForm() {},
    triggerSaveScript() {},
    showToast() {},
  };
  sandbox.window.parent = {};

  const ctx = vm.createContext(sandbox);
  const inspectorInitStart = inspectorSrc.indexOf('    renderStaticChrome();');
  const inspectorAfterInit = inspectorSrc.indexOf('    function isStudioFrameVisible()');
  const inspectorRefreshCall = inspectorSrc.lastIndexOf('    refreshChatData();');

  const combined = [
    liveTasksSrc,
    inspectorSrc.slice(0, inspectorInitStart),
    inspectorSrc.slice(inspectorAfterInit, inspectorRefreshCall),
  ].join('\n');
  vm.runInContext(combined, ctx);

  // 1. Focused + idle WITH side question -> 2000ms fresh watch poll
  await ctx.loadLiveTasks();
  let chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(chatTimerId)?.delay, 2000, 'focused chat with side questions watches at 2s');
  assert.equal(vm.runInContext('chatPollFresh', ctx), true, 'watch poll requests fresh data');

  // 2. Blurred while idle with side question -> relaxes to 60000ms (no background CDP spam)
  for (const fn of windowListeners.get('message') || []) {
    fn({ source: sandbox.window.parent, origin: 'http://127.0.0.1:1234', data: { type: 'ag-cs:host-focus', focused: false } });
  }
  chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(chatTimerId)?.delay, 60000, 'blurred idle chat relaxes to 60s even with side questions');
  assert.equal(vm.runInContext('chatPollFresh', ctx), false);

  // Refocus host -> immediate fresh refresh
  apiCalls.length = 0;
  for (const fn of windowListeners.get('message') || []) {
    fn({ source: sandbox.window.parent, origin: 'http://127.0.0.1:1234', data: { type: 'ag-cs:host-focus', focused: true } });
  }
  await new Promise(setImmediate);
  assert.ok(apiCalls.some((c) => c.pathStr === '/api/live-tasks' && c.body.fresh === true));

  // 3. Same-focus iframe focus (clicking back from host window) triggers fresh live-tasks when side questions exist
  apiCalls.length = 0;
  now += 600;
  for (const fn of windowListeners.get('focus') || []) fn();
  await new Promise(setImmediate);
  assert.ok(apiCalls.some((c) => c.pathStr === '/api/live-tasks' && c.body.fresh === true), 'iframe focus refreshes side questions');

  // 4. Clicking a deleted side question (side_question_not_found) triggers immediate fresh reload
  apiCalls.length = 0;
  livePayload = {
    ok: true,
    available: true,
    running: [],
    recent: [{ id: 'conv-1', title: 'Main', subagentCount: 0, subagents: [] }],
    sideQuestions: [],
    sideQuestionConvoId: 'conv-1',
  };
  await ctx.triggerSideQuestionOpen({ conversationId: 'conv-1', cascadeId: 'sq-1' });
  await new Promise(setImmediate);
  assert.ok(apiCalls.some((c) => c.pathStr === '/api/live-tasks' && c.body.fresh === true), 'side_question_not_found refreshes live tasks');

  // 5. After last side question disappears (no side questions, no subagents) -> immediately relaxes to 20s idle poll!
  chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(chatTimerId)?.delay, 20000, 'idle focused chat with no side questions/subagents restores 20s throttling');
  assert.equal(vm.runInContext('chatPollFresh', ctx), false);

  // Same-focus iframe focus does NOT spam /api/live-tasks when idle with no side questions or subagents
  apiCalls.length = 0;
  now += 1000;
  for (const fn of windowListeners.get('focus') || []) fn();
  await new Promise(setImmediate);
  assert.equal(apiCalls.filter((c) => c.pathStr === '/api/live-tasks').length, 0, 'idle iframe focus does not spam live-tasks');

  // 6. Idle chat WITH displayed subagent watches at 2s fresh, then relaxes to 20s once deleted
  livePayload = {
    ok: true,
    available: true,
    running: [],
    recent: [{ id: 'conv-1', title: 'Main', subagentCount: 1, subagents: [{ id: 'sub-1', title: 'Helper', state: 'done' }] }],
    sideQuestions: [],
    sideQuestionConvoId: 'conv-1',
  };
  await ctx.loadLiveTasks();
  chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(chatTimerId)?.delay, 2000, 'focused chat with displayed subagents watches at 2s');
  assert.equal(vm.runInContext('chatPollFresh', ctx), true);

  livePayload = {
    ok: true,
    available: true,
    running: [],
    recent: [{ id: 'conv-1', title: 'Main', subagentCount: 0, subagents: [] }],
    sideQuestions: [],
    sideQuestionConvoId: 'conv-1',
  };
  await ctx.loadLiveTasks();
  chatTimerId = vm.runInContext('chatPollTimer', ctx);
  assert.equal(activeTimers.get(chatTimerId)?.delay, 20000, 'relax back to 20s once last sub-conversation is deleted');
});

test('deleted /btw with lingering CDP history index:0 stays hidden across 3 consecutive fresh refreshes while drafts and unpersisted minimized ephemeral forks remain preserved', async (t) => {
  const { invalidateSideQuestionsCache, queryHostSideQuestions } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sq-persist-del-')));
  t.after(() => {
    invalidateSideQuestionsCache('');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 20, 0) });

  const parentId = 'parent-lingering-idx-1';
  const sqDeleted = 'sq-lingering-hist-1111';
  const sqFork = 'sq-ephemeral-min-2222';
  let persistedIds = [sqDeleted];
  let persistedTitles = { [sqDeleted]: 'Old History Question' };
  let hostCdpItems = [
    { cascadeId: sqDeleted, tabId: `side_question__${sqDeleted}`, question: 'Old History Question', minimized: true, isOpenTab: false, isRunning: false, index: 0 },
    // Unpersisted minimized ephemeral fork (index: null, never in persisted annotations)
    { cascadeId: sqFork, tabId: `side_question__${sqFork}`, question: 'Minimized Ephemeral Fork', minimized: true, isOpenTab: false, isRunning: false, index: null },
    // Unsaved draft without cascadeId
    { cascadeId: '', tabId: 'side_question__draft', question: 'Draft Question', minimized: true, isOpenTab: false, isRunning: false, index: 1 },
  ];

  const mockCdp = {
    readActivePorts: () => [6772],
    listPages: async () => [{ webSocketDebuggerUrl: 'ws://127.0.0.1:6772/devtools/page/1', url: `http://127.0.0.1/c/${parentId}` }],
    isAntigravityPageTarget: () => true,
    CdpSession: {
      connect: async () => ({
        evaluate: async () => ({ ok: true, conversationId: parentId, items: hostCdpItems.map((x) => ({ ...x })) }),
        close() {},
      }),
    },
  };

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            [parentId]: {
              summary: 'Main Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 10,
              annotations: {
                title: 'Main Chat',
                sideQuestionCascadeIds: [...persistedIds],
                sideQuestionTitles: { ...persistedTitles },
              },
            },
          },
        }),
      };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: body.parentConversationId
            ? []
            : [{ id: parentId, annotations: { title: 'Main Chat' }, state: { runState: 'RUN_STATE_IDLE' } }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const callLive = (opts = {}) =>
    studioMain.getLiveTasksApi({
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9457', ANTIGRAVITY_CSRF_TOKEN: 'sq-linger-tok' },
      fetchFn,
      dataDir: tmpDir,
      conversationId: parentId,
      allowCdpFallback: true,
      querySideQuestionsFn: (id, qOpts) => queryHostSideQuestions(id, { ...qOpts, cdpClient: mockCdp, useCache: true }),
      ...opts,
    });

  // Baseline sees persisted item, unpersisted minimized ephemeral fork, and draft
  const r0 = await callLive({ fresh: true });
  assert.deepEqual(
    r0.sideQuestions.map((q) => q.cascadeId).sort(),
    ['', sqDeleted, sqFork].sort(),
    'baseline keeps persisted item, unpersisted minimized ephemeral fork, and draft'
  );

  // User deletes sqDeleted from persisted annotations, while host CDP history (index: 0) still lingers
  persistedIds = [];
  persistedTitles = {};

  for (let i = 1; i <= 3; i += 1) {
    t.mock.timers.tick(2000);
    const res = await callLive({ fresh: true });
    assert.deepEqual(
      res.sideQuestions.map((q) => q.cascadeId).sort(),
      ['', sqFork].sort(),
      `fresh refresh #${i}: deleted sqDeleted (index:0) must stay hidden while unpersisted minimized ephemeral fork and draft stay visible`
    );
  }

  // If host explicitly reopens sqDeleted (isOpenTab: true), deleted tracker clears it
  hostCdpItems[0] = { ...hostCdpItems[0], isOpenTab: true, minimized: false };
  t.mock.timers.tick(2000);
  const reopened = await callLive({ fresh: true });
  assert.ok(reopened.sideQuestions.some((q) => q.cascadeId === sqDeleted), 'explicitly reopened tab clears deleted suppression');
});

test('succeeded empty child ListConversations drops stale idle summaryChildren while keeping actively running summary children', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sub-empty-')));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 25, 0) });

  const parentId = 'parent-empty-child-1';
  let childRpcFails = false;
  let hasRunningWorker = false;

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      const trajectorySummaries = {
        [parentId]: { summary: 'Main Chat', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 20 },
        'stale-idle-sub': {
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 5,
          trajectoryMetadata: { parentConversationId: parentId, subagentSpec: { role: 'Deleted Idle Helper' } },
        },
      };
      if (hasRunningWorker) {
        trajectorySummaries['active-swarm-worker'] = {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          stepCount: 7,
          trajectoryMetadata: {
            parentConversationId: parentId,
            subagentSpec: { typeName: 'worker', role: 'Swarm Worker (live)' },
            agentScript: { name: 'live' },
          },
        };
      }
      return { ok: true, status: 200, json: async () => ({ trajectorySummaries }) };
    }
    if (u.includes('ListConversations') && body.parentConversationId === parentId) {
      if (childRpcFails) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ conversations: [] }) };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [{ id: parentId, annotations: { title: 'Main Chat' }, state: { runState: 'RUN_STATE_IDLE' } }],
        }),
      };
    }
    if (u.includes('GetCascadeTrajectorySteps')) {
      return { ok: true, status: 200, json: async () => ({ steps: [] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const opts = {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9458', ANTIGRAVITY_CSRF_TOKEN: 'sub-empty-tok' },
    fetchFn,
    dataDir: tmpDir,
    conversationId: parentId,
    allowCdpFallback: false,
    fresh: true,
  };

  // 1. Succeeded empty child ListConversations [] drops stale idle summary child
  const r1 = await studioMain.getLiveTasksApi(opts);
  assert.equal(r1.recent[0].subagentCount, 0, 'empty succeeded child ListConversations must not resurrect stale idle summaryChildren');
  assert.deepEqual(r1.recent[0].subagents, []);

  // 2. Succeeded empty child ListConversations [] still preserves actively running summary child (e.g. swarm worker)
  hasRunningWorker = true;
  const r2 = await studioMain.getLiveTasksApi(opts);
  assert.equal(r2.running.length, 1);
  assert.deepEqual(r2.running[0].subagents.map((s) => s.id), ['active-swarm-worker']);

  // 3. When child ListConversations FAILS, falls back to all summaryChildren (both running and idle)
  childRpcFails = true;
  const r3 = await studioMain.getLiveTasksApi(opts);
  assert.deepEqual(
    r3.running[0].subagents.map((s) => s.id).sort(),
    ['active-swarm-worker', 'stale-idle-sub'].sort(),
    'failed child ListConversations still falls back to full summaryChildren'
  );
});

test('host-services fresh reads update/invalidate 3s index cache, cancel non-2xx bodies, and respect child failure cooldown', async (t) => {
  const { callConversationService, callLanguageServer } = await import('../sidecars/studio/server/host-services.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 30, 0) });

  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9459', ANTIGRAVITY_CSRF_TOKEN: 'host-fresh-tok' };
  let summariesPayload = {
    parent: { annotations: { sideQuestionCascadeIds: ['sq-1', 'sq-2'] } },
  };
  let rootConvosPayload = [{ id: 'parent' }, { id: 'sub-old' }];
  let failChild = false;
  let childFailCalls = 0;
  let cancelledBodies = 0;

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = JSON.parse(init.body);
    if (u.includes('GetAllCascadeTrajectories')) {
      return { ok: true, status: 200, json: async () => ({ trajectorySummaries: { ...summariesPayload } }) };
    }
    if (u.includes('ListConversations') && body.parentConversationId === 'fail-parent') {
      childFailCalls += 1;
      if (failChild) {
        return {
          ok: false,
          status: 503,
          body: {
            cancel: async () => {
              cancelledBodies += 1;
            },
          },
        };
      }
      return { ok: true, status: 200, json: async () => ({ conversations: [] }) };
    }
    if (u.includes('ListConversations')) {
      return { ok: true, status: 200, json: async () => ({ conversations: [...rootConvosPayload] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  // 1. Normal read populates 3s index cache for both GetAllCascadeTrajectories and ListConversations
  const s1 = await callLanguageServer('GetAllCascadeTrajectories', {}, { env, fetchFn });
  assert.deepEqual(s1.data.trajectorySummaries.parent.annotations.sideQuestionCascadeIds, ['sq-1', 'sq-2']);
  const l1 = await callConversationService('ListConversations', { pageSize: 30, includeArchived: false }, { env, fetchFn });
  assert.deepEqual(l1.data.conversations.map((c) => c.id), ['parent', 'sub-old']);

  // 2. Delete happens, fresh read runs within 500ms, then a NORMAL read runs 500ms later (still inside original 3s TTL!)
  t.mock.timers.tick(500);
  summariesPayload = { parent: { annotations: { sideQuestionCascadeIds: ['sq-1'] } } };
  rootConvosPayload = [{ id: 'parent' }];

  const sFresh = await callLanguageServer('GetAllCascadeTrajectories', {}, { env, fetchFn, fresh: true });
  assert.deepEqual(sFresh.data.trajectorySummaries.parent.annotations.sideQuestionCascadeIds, ['sq-1']);
  const lFresh = await callConversationService('ListConversations', { pageSize: 30, includeArchived: false }, { env, fetchFn, fresh: true });
  assert.deepEqual(lFresh.data.conversations.map((c) => c.id), ['parent']);

  t.mock.timers.tick(500);
  const sAfter = await callLanguageServer('GetAllCascadeTrajectories', {}, { env, fetchFn });
  assert.deepEqual(
    sAfter.data.trajectorySummaries.parent.annotations.sideQuestionCascadeIds,
    ['sq-1'],
    'normal read within 3s TTL after fresh read must NOT resurrect deleted sq-2'
  );
  const lAfter = await callConversationService('ListConversations', { pageSize: 30, includeArchived: false }, { env, fetchFn });
  assert.deepEqual(
    lAfter.data.conversations.map((c) => c.id),
    ['parent'],
    'normal ListConversations within 3s TTL after fresh read must NOT resurrect deleted conversation'
  );

  // 3. Repeated fresh:true child ListConversations failures cancel non-2xx body and respect 30s failure cooldown (1 RPC only)
  failChild = true;
  const f1 = await callConversationService(
    'ListConversations',
    { pageSize: 30, parentConversationId: 'fail-parent', includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  const f2 = await callConversationService(
    'ListConversations',
    { pageSize: 30, parentConversationId: 'fail-parent', includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  const f3 = await callConversationService(
    'ListConversations',
    { pageSize: 30, parentConversationId: 'fail-parent', includeArchived: false },
    { env, fetchFn, fresh: true, respectFailureCooldown: true }
  );
  assert.equal(f1.ok, false);
  assert.equal(f2.ok, false);
  assert.equal(f3.ok, false);
  assert.equal(childFailCalls, 1, 'repeated fresh:true child failures must respect 30s cooldown (1 RPC only)');
  assert.equal(cancelledBodies, 1, 'non-2xx response body must be cancelled to prevent dangling sockets');
});

test('cdp-bridge guards out-of-order concurrent cacheVersion writes and isolates per-conversation generation bumps', async (t) => {
  const { invalidateSideQuestionsCache, queryHostSideQuestions } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 35, 0) });
  t.after(() => invalidateSideQuestionsCache(''));

  const convoA = 'conv-race-A';
  const convoB = 'conv-race-B';
  const deferredByKey = new Map();
  let probesA = 0;
  let probesB = 0;

  const mockCdp = {
    readActivePorts: () => [6772],
    listPages: async () => [
      { webSocketDebuggerUrl: `ws://127.0.0.1:6772/devtools/page/a`, url: `http://127.0.0.1/c/${convoA}` },
      { webSocketDebuggerUrl: `ws://127.0.0.1:6772/devtools/page/b`, url: `http://127.0.0.1/c/${convoB}` },
    ],
    isAntigravityPageTarget: () => true,
    CdpSession: {
      connect: async (wsUrl) => ({
        evaluate: async (expr) => {
          if (expr.includes(convoA) && wsUrl.endsWith('/a')) {
            probesA += 1;
            const key = `A:${probesA}`;
            return new Promise((resolve) => deferredByKey.set(key, resolve));
          }
          if (expr.includes(convoB) && wsUrl.endsWith('/b')) {
            probesB += 1;
            const key = `B:${probesB}`;
            return new Promise((resolve) => deferredByKey.set(key, resolve));
          }
          return null;
        },
        close() {},
      }),
    },
  };

  // 1. Out-of-order cacheVersion 'v1' (slow) vs 'v2' (fast) on convoA -> 'v2' must win in cache
  const pV1 = queryHostSideQuestions(convoA, { cdpClient: mockCdp, useCache: true, cacheVersion: 'v1' });
  await new Promise(setImmediate);
  const pV2 = queryHostSideQuestions(convoA, { cdpClient: mockCdp, useCache: true, cacheVersion: 'v2' });
  await new Promise(setImmediate);

  deferredByKey.get('A:2')({ ok: true, conversationId: convoA, items: [{ cascadeId: 'sq-v2' }] });
  assert.deepEqual((await pV2).items.map((x) => x.cascadeId), ['sq-v2']);

  deferredByKey.get('A:1')({ ok: true, conversationId: convoA, items: [{ cascadeId: 'sq-v1-stale' }] });
  assert.deepEqual((await pV1).items.map((x) => x.cascadeId), ['sq-v1-stale']);

  const cachedA = await queryHostSideQuestions(convoA, { cdpClient: mockCdp, useCache: true, cacheVersion: 'v2' });
  assert.deepEqual(cachedA.items.map((x) => x.cascadeId), ['sq-v2'], 'slow v1 probe must not overwrite fast v2 in sideQuestionsCache');
  assert.equal(probesA, 2);

  // 2. Refreshing/invalidating convoA while convoB is in-flight must NOT cancel convoB's cache write
  const pB = queryHostSideQuestions(convoB, { cdpClient: mockCdp, useCache: true, cacheVersion: 'b1' });
  await new Promise(setImmediate);
  invalidateSideQuestionsCache(convoA);
  deferredByKey.get('B:1')({ ok: true, conversationId: convoB, items: [{ cascadeId: 'sq-b1' }] });
  await pB;

  let hitB = false;
  const cachedB = await queryHostSideQuestions(convoB, {
    cdpClient: mockCdp,
    useCache: true,
    cacheVersion: 'b1',
    onCacheHit: () => {
      hitB = true;
    },
  });
  assert.equal(hitB, true, 'invalidating convoA must not abort convoB in-flight cache write');
  assert.deepEqual(cachedB.items.map((x) => x.cascadeId), ['sq-b1']);
  assert.equal(probesB, 1);
});

test('deleted /btw stays suppressed after initial open-tab deletion race and across transient GetAllCascadeTrajectories 503 failures', async (t) => {
  const { invalidateSideQuestionsCache, queryHostSideQuestions } = await import('../sidecars/studio/server/cdp-bridge.mjs');
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-sq-race-503-')));
  t.after(() => {
    invalidateSideQuestionsCache('');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 10, 40, 0) });

  const parentId = 'parent-open-race-1';
  const sqOpenDeleted = 'sq-open-race-1111';
  let persistedIds = [sqOpenDeleted];
  let persistedTitles = { [sqOpenDeleted]: 'Open Tab Deleted' };
  let failSummaries = false;
  let hostCdpItems = [
    { cascadeId: sqOpenDeleted, tabId: `side_question__${sqOpenDeleted}`, question: 'Open Tab Deleted', minimized: false, isOpenTab: true, isRunning: false, index: 0 },
  ];

  const mockCdp = {
    readActivePorts: () => [6772],
    listPages: async () => [{ webSocketDebuggerUrl: 'ws://127.0.0.1:6772/devtools/page/1', url: `http://127.0.0.1/c/${parentId}` }],
    isAntigravityPageTarget: () => true,
    CdpSession: {
      connect: async () => ({
        evaluate: async () => ({ ok: true, conversationId: parentId, items: hostCdpItems.map((x) => ({ ...x })) }),
        close() {},
      }),
    },
  };

  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      if (failSummaries) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            [parentId]: {
              summary: 'Main Chat',
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 12,
              annotations: {
                title: 'Main Chat',
                sideQuestionCascadeIds: [...persistedIds],
                sideQuestionTitles: { ...persistedTitles },
              },
            },
          },
        }),
      };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: body.parentConversationId
            ? []
            : [{ id: parentId, annotations: { title: 'Main Chat' }, state: { runState: 'RUN_STATE_IDLE' } }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const callLive = (opts = {}) =>
    studioMain.getLiveTasksApi({
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9460', ANTIGRAVITY_CSRF_TOKEN: 'sq-race-503-tok' },
      fetchFn,
      dataDir: tmpDir,
      conversationId: parentId,
      allowCdpFallback: true,
      querySideQuestionsFn: (id, qOpts) => queryHostSideQuestions(id, { ...qOpts, cdpClient: mockCdp, useCache: true }),
      ...opts,
    });

  // Baseline: open persisted side question
  const r0 = await callLive({ fresh: true });
  assert.deepEqual(r0.sideQuestions.map((q) => q.cascadeId), [sqOpenDeleted]);

  // Poll 1 after delete: summary already dropped sqOpenDeleted while parallel CDP still momentarily reports isOpenTab: true
  persistedIds = [];
  persistedTitles = {};
  const r1 = await callLive({ fresh: true });
  assert.deepEqual(r1.sideQuestions.map((q) => q.cascadeId), [sqOpenDeleted], 'genuinely open tab remains displayed on parallel race poll');

  // Polls 2 & 3: CDP converges to closed history (index: 0) -> deletion record must NOT have been wiped on poll 1!
  hostCdpItems = [
    { cascadeId: sqOpenDeleted, tabId: `side_question__${sqOpenDeleted}`, question: 'Open Tab Deleted', minimized: true, isOpenTab: false, isRunning: false, index: 0 },
  ];
  const r2 = await callLive({ fresh: true });
  assert.deepEqual(r2.sideQuestions, [], 'poll 2: deleted item stays suppressed once CDP converges to closed history');
  const r3 = await callLive({ fresh: true });
  assert.deepEqual(r3.sideQuestions, [], 'poll 3: deleted item stays suppressed across subsequent fresh refreshes');

  // Transient GetAllCascadeTrajectories HTTP 503 must NOT drop already-confirmed deletedSideQuestionIds
  failSummaries = true;
  const r4 = await callLive({ fresh: true });
  assert.deepEqual(r4.sideQuestions, [], 'transient GetAllCascadeTrajectories 503 must keep previously confirmed deletion suppressed');

  // Recovery after 503 still suppresses lingering history, and clears once host CDP drops it completely
  failSummaries = false;
  const r5 = await callLive({ fresh: true });
  assert.deepEqual(r5.sideQuestions, [], 'after 503 recovery, lingering closed history stays suppressed');

  hostCdpItems = [];
  const r6 = await callLive({ fresh: true });
  assert.deepEqual(r6.sideQuestions, []);
});
