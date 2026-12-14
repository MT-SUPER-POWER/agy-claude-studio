import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { queryHostSideQuestions } from '../sidecars/studio/server/cdp-bridge.mjs';
import { getConversationInspectorApi } from '../sidecars/studio/server/workspace-inspector.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

const A = 'aaaaaaaa-1111', B = 'bbbbbbbb-2222';
const noop = () => {};
const ok = data => ({ ok: true, json: async () => data });

test('unscoped CDP reads use the focused window, never the window with the busiest side questions', async () => {
  const hosts = [
    { focused: false, snap: { ok: true, conversationId: B, items: ['swarm'] } },
    { focused: true, snap: { ok: true, conversationId: A, items: [] } },
  ];
  const client = {
    readActivePorts: () => [1], isAntigravityPageTarget: () => true,
    listPages: async () => hosts.map((_, i) => ({ webSocketDebuggerUrl: String(i) })),
    CdpSession: { connect: async id => ({
      close: noop, evaluate: expr => vm.runInNewContext(expr, {
        document: { hasFocus: () => hosts[id].focused },
        window: { __agClaudeStudio: { getSideQuestionsState: () => hosts[id].snap } },
      }),
    }) },
  };
  const read = () => queryHostSideQuestions('', { cdpClient: client });
  assert.equal((await read()).conversationId, A);
  hosts[1].snap = { ok: true, conversationId: '', unbound: true, items: [] };
  assert.equal((await read()).unbound, true);
  hosts[1].focused = false;
  assert.equal((await read()).ok, false, 'ambiguous windows must not elect any background chat');
});

test('renderer DOM activity uses visible enabled buttons in the matching or main composer', () => {
  const module = { exports: {} };
  const document = { defaultView: { navigator: { userAgent: 'Chromium' } } };
  const nodes = [];
  function node(tag, attrs, parentElement = null) {
    const el = {
      nodeType: 1, tagName: tag.toUpperCase(), attrs, parentElement, offsetParent: {},
      get disabled() { return this.hasAttribute('disabled'); },
      getAttribute(key) { return this.attrs[key] ?? null; },
      hasAttribute(key) { return Object.hasOwn(this.attrs, key); },
      matches(selector) {
        if (selector === ':disabled') return this.disabled;
        return matchesSelector(this, selector.replaceAll(':not(:disabled)', '')) && !this.disabled;
      },
      closest(selector) {
        for (let cur = this; cur; cur = cur.parentElement) {
          if (matchesSelector(cur, selector)) return cur;
        }
        return null;
      },
      querySelectorAll(selector) { return nodes.filter((child) => child !== this && child.closest(selector) === child &&
        ancestors(child).includes(this)); },
    };
    nodes.push(el);
    return el;
  }
  function ancestors(el) {
    const parents = [];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) parents.push(parent);
    return parents;
  }
  document.querySelectorAll = (sel) => nodes.filter((el) => matchesSelector(el, sel));
  const testId = (id, extra = {}) => ({ 'data-testid': id, ...extra });
  const view = (id) => node('div', testId('conversation-view', { 'data-cascade-id': id }));
  const input = (parent, extra) => node('div', testId('agent-input-box', extra), parent);
  const main = view(A);
  const other = view(B);
  node('div', testId('agent-response'), other);
  const panel = node('div', testId('running-items-panel'), other);
  panel.className = 'grid-rows-[1fr]';
  const mainBox = input(main);
  const secondaryBox = input(node('div', testId('subagent-tab-conversation'), main));
  const sideBox = input(node('div', testId('side-panel-v2'), main));
  for (const box of [secondaryBox, sideBox, input(other), input(main, { 'data-cascade-id': B })]) {
    node('button', testId('input-cancel-button'), box);
  }
  const stop = node('button', testId('input-cancel-button', { disabled: '' }), mainBox);
  const orphan = node('button', testId('cancel-button'), input(null));
  vm.runInNewContext(readFileSync(new URL('../src/runtime/context-inspector.js', import.meta.url), 'utf8'), { document, module });
  const { getDomConvoSignal } = module.exports({ extractFiberTurnContainer: () => ({ container: { steps: [{ status: 2 }] } }) });
  const running = (id = A) => getDomConvoSignal(id).domRunning;
  assert.equal(running(), false, 'only the matching composer may signal activity when it exists');
  assert.equal(running(B), true);
  delete stop.attrs.disabled;
  for (const attr of ['hidden', 'aria-hidden']) {
    mainBox.attrs[attr] = attr === 'hidden' ? '' : 'true';
    orphan.attrs.disabled = '';
    assert.equal(running(), false);
    delete mainBox.attrs[attr];
  }
  stop.offsetParent = null;
  assert.equal(running(), false);
  document.defaultView.navigator.userAgent = 'jsdom/26.0.0';
  assert.equal(running(), true, 'jsdom does not compute offsetParent');
  stop.attrs.disabled = '';
  assert.equal(running(), false);
  document.defaultView.navigator.userAgent = 'Chromium';
  assert.equal(running('unrelated'), false, 'another view also cannot supply a running fiber or panel');
  delete orphan.attrs.disabled;
  assert.equal(running('request-with-legacy-composer'), true, 'main composer without an ID remains supported');
  orphan.attrs['data-testid'] = 'stop-button';
  assert.equal(running('request-with-legacy-composer'), true);
});

test('inspector never elects a running root; distinguishes a confirmed empty history from a failed or partial read', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-context-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const background = { status: 'RUNNING', stepCount: 31 };
  let summary, gm;
  const requested = [];
  const read = conversationId => getConversationInspectorApi({
    conversationId, appDataDir: dir, configDir: dir, allowCdpActiveLookup: false,
    env: { ANTIGRAVITY_LS_ADDRESS: 'fixture', ANTIGRAVITY_CSRF_TOKEN: 'fixture' },
    fetchFn: async (url, init) => {
      if (url.endsWith('GetAllCascadeTrajectories')) {
        return ok({ trajectorySummaries: { [B]: background, ...(summary ? { [A]: summary } : {}) } });
      }
      requested.push(JSON.parse(init.body).cascadeId);
      return gm === null ? { ok: false, status: 503 } : ok({ generatorMetadata: gm });
    },
  });
  assert.equal((await read('')).conversationId, '');
  assert.deepEqual(requested, []);
  gm = [];
  const absent = await read(A);
  assert.equal(absent.conversationId, A);
  assert.equal(absent.workspaceKnown, false);
  assert.equal(absent.contextEmpty, false);
  summary = { status: 'IDLE', stepCount: 0 };
  gm = null;
  assert.equal((await read(A)).contextEmpty, false, 'a failed GM request is never empty');
  gm = [];
  assert.equal((await read(A)).contextEmpty, true);
  summary.status = 'RUNNING';
  assert.equal((await read(A)).contextEmpty, false);
  const shell = { chatModel: { usage: {}, chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000 } } } };
  gm = [shell];
  assert.equal((await read(A)).context.available, false);
  gm.unshift({ chatModel: { usage: { inputTokens: 107 } } });
  assert.equal((await read(A)).context.usedTokens, 107);
  assert.ok(requested.every(id => id === A));
});

const uiSource = file => readFileSync(new URL('../sidecars/studio/ui/scripts/' + file, import.meta.url), 'utf8');
function uiFixture() {
  const events = {}, calls = [], nodes = new Map();
  let reads = 0;
  function node() {
    return {
      children: [], style: {}, classList: { remove: noop }, addEventListener: noop, setAttribute: noop,
      set innerHTML(_) { this.children = []; this.writes = (this.writes || 0) + 1; },
      appendChild(el) { this.children.push(el); },
    };
  }
  for (const id of ['cd-ctx-bar', 'cd-ctx-rows', 'cd-ctx-ratio', 'cd-mcp-count', 'cd-env-ws-row', 'cd-env-ws-name']) nodes.set(id, node());
  const window = {
    location: { search: '?conversationId=' + A, origin: 'http://localhost' },
    parent: {}, innerWidth: 320, innerHeight: 700, addEventListener(type, fn) { events[type] = fn; },
  };
  const ctx = vm.createContext({
    URLSearchParams, window,
    document: { addEventListener: noop, getElementById: id => nodes.get(id), createElement: node },
    activeTab: 'tools', currentConfig: { language: 'en' }, liveTasksState: { running: [] },
    setInterval: noop, clearTimeout: noop, setTimeout: noop,
    renderStaticChrome: noop, renderNotifySection: noop, renderLiveTasksCard: noop,
    renderScriptsCard: noop, refreshStatus: noop, checkUpdateSilently: noop, loadNotifyConfig: noop, updateSmartRenameConfig: noop, installSmartRenameReceiver: noop,
    loadAiTranslateConfig: noop, loadScripts: noop, loadLiveTasks: () => { reads++; },
    apiFetch: (_path, { body }) => new Promise((resolve, reject) => calls.push({ id: JSON.parse(body).conversationId, resolve, reject })),
  });
  vm.runInContext(uiSource('tabs.js') + '\n' + uiSource('inspector.js'), ctx);
  const run = code => vm.runInContext(code, ctx);
  const select = id => events.message({ source: window.parent, origin: window.location.origin,
    data: { type: 'ag-cs:active-conversation', conversationId: id, unbound: !id } });
  const start = () => run('loadConversationInspector()');
  const poll = async data => {
    const p = start();
    await Promise.resolve();
    const req = calls.at(-1);
    if (data instanceof Error) req.reject(data); else req.resolve(ok(data));
    await p;
  };
  run("activeTab = 'chat'");
  return { calls, nodes, run, select, start, poll, liveReads: () => reads };
}
function snapshot(id, tokens = 20) {
  return { ok: true, available: true, workspaceKnown: true, conversationId: id,
    context: { available: true, maxTokens: 100, usedTokens: tokens, usedPct: tokens, freeTokens: 100 - tokens,
      freePct: 100 - tokens, segments: [{ key: 'messages', tokens, pct: tokens }] },
    environment: { workspaceName: 'work-' + id, fullPath: '/work/' + id }, mcpTools: [{ name: 'build', server: 'test' }],
  };
}

test('unchanged and transient same-chat polls keep the actual Context nodes; real changes and confirmed empty still render', async () => {
  const { poll, nodes, run } = uiFixture();
  const rows = nodes.get('cd-ctx-rows'), ratio = nodes.get('cd-ctx-ratio');
  const data = snapshot(A);
  await poll(data);
  const child = rows.children[0], writes = rows.writes;
  await poll({ ...data, checkedAt: 'later', title: 'new summary', stepCount: 99,
    context: Object.fromEntries(Object.entries(data.context).reverse()) });
  run('renderConversationInspector()'); // also called by the independent status poll
  await poll(new Error('temporarily offline'));
  await poll({ ...data, available: false, context: null });
  await poll({ ...data, workspaceKnown: false, context: { available: false }, environment: {} });
  await poll({ ok: true, conversationId: A }); // partial envelope: missing arrays aren't zero counts
  await poll(snapshot(B, 65)); // mislabelled reply to A
  assert.equal(rows.children[0], child);
  assert.equal(rows.writes, writes);
  assert.equal(nodes.get('cd-env-ws-name').textContent, 'work-' + A);
  await poll(snapshot(A, 35));
  assert.equal(ratio.textContent, '35 / 100');
  assert.notEqual(rows.children[0], child);
  run("currentConfig.language = 'zh-CN'; renderConversationInspector()");
  assert.equal(rows.children[0].children[0].children[1].textContent, '对话消息');
  await poll({ ...data, context: { available: false }, contextEmpty: true });
  assert.equal(rows.children.length, 0);
  assert.equal(ratio.textContent, '暂无上下文数据');
});

test('A → B → A invalidates late reads even with matching ID; a genuine switch/unbind never paints old data', async () => {
  const { calls, nodes, run, poll, select, start, liveReads } = uiFixture();
  const ratio = nodes.get('cd-ctx-ratio');
  await poll(snapshot(A));
  const p = start();
  await Promise.resolve();
  const old = calls.at(-1);
  select(B);
  assert.equal(ratio.textContent, '…');
  assert.equal(nodes.get('cd-env-ws-row').hidden, true);
  select(A);
  old.resolve(ok(snapshot(A, 89)));
  await new Promise(setImmediate);
  assert.equal(ratio.textContent, '…');
  assert.equal(calls.at(-1).id, A);
  calls.at(-1).resolve(ok(snapshot(A, 40)));
  await p;
  assert.equal(ratio.textContent, '40 / 100');
  const count = calls.length, liveCount = liveReads();
  run("setActiveTab('chat')");
  assert.equal(calls.length, count);
  assert.equal(liveReads(), liveCount);
  select(B);
  await poll({ ...snapshot(B), context: { available: false }, contextEmpty: false });
  assert.equal(ratio.textContent, '…', 'a first partial read is not a confirmed empty context');
  const pending = start();
  await Promise.resolve();
  select('');
  calls.at(-1).resolve(ok(snapshot(B)));
  await pending;
  assert.equal(ratio.textContent, 'No context data yet');
  assert.equal(nodes.get('cd-mcp-count').textContent, '0');
});

test('ag-cs:activity-hint wakes idle Sidecar immediately, confirms once if LS lags, and uses fast TTFT cadence', async () => {
  const calls = [];
  const events = {};
  const timers = new Map();
  let nextTimerId = 1;
  const nodes = new Map();
  const noop = () => {};
  function node() {
    return {
      children: [], style: {}, classList: { remove: noop, toggle: noop }, addEventListener: noop, setAttribute: noop,
      set innerHTML(_) { this.children = []; },
      appendChild(el) { this.children.push(el); },
    };
  }
  for (const id of ['cd-ctx-bar', 'cd-ctx-rows', 'cd-ctx-ratio', 'cd-mcp-count', 'cd-env-ws-row', 'cd-env-ws-name', 'live-tasks-list', 'live-tasks-badge']) {
    nodes.set(id, node());
  }
  const window = {
    location: { search: '?conversationId=' + A, origin: 'http://localhost' },
    parent: {}, innerWidth: 320, innerHeight: 700, addEventListener(type, fn) { events[type] = fn; },
  };
  let livePayload = { ok: true, available: true, running: [], recent: [] };
  const ctx = vm.createContext({
    URLSearchParams, window,
    document: { visibilityState: 'visible', addEventListener: noop, getElementById: id => nodes.get(id), createElement: node },
    activeTab: 'chat', currentConfig: { language: 'zh-CN' },
    setInterval: noop,
    setTimeout(fn, delay) { const id = nextTimerId++; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    renderStaticChrome: noop, renderNotifySection: noop,
    renderScriptsCard: noop, refreshStatus: noop, checkUpdateSilently: noop, loadNotifyConfig: noop, updateSmartRenameConfig: noop, installSmartRenameReceiver: noop,
    loadAiTranslateConfig: noop, loadScripts: noop,
    apiFetch(path, { body }) {
      const parsed = JSON.parse(body || '{}');
      calls.push({ path, body: parsed });
      if (path === '/api/live-tasks') return Promise.resolve(ok(livePayload));
      return Promise.resolve(ok(snapshot(A)));
    },
  });
  vm.runInContext(uiSource('tabs.js') + '\n' + uiSource('live-tasks.js') + '\n' + uiSource('inspector.js'), ctx);
  await new Promise(setImmediate);

  // Initial idle state schedules 20s timers (focused idle)
  assert.ok([...timers.values()].every(t => t.delay === 20000), 'idle focused polls stay at 20s');

  // 1. Host sends activity-hint (running: true) before LS flushes: immediate fresh /api/live-tasks + single 800ms confirm retry
  calls.length = 0;
  events.message({
    source: window.parent, origin: window.location.origin,
    data: { type: 'ag-cs:activity-hint', running: true, reason: 'dom' },
  });
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(c => [c.path, Boolean(c.body.fresh)]), [['/api/live-tasks', true]]);
  const confirmTimer = [...timers.values()].find(t => t.delay === 800);
  assert.ok(confirmTimer, 'must schedule one 800ms confirm retry when LS still reports empty running list');

  // 2. Confirm retry sees waiting_ttft -> switches live-tasks poll to fast 1500ms while inspector stays at 6000ms
  calls.length = 0;
  livePayload = { ok: true, available: true, running: [{ id: A, title: 'Chat', runState: 'RUN_STATE_RUNNING', activity: { kind: 'waiting_ttft' } }], recent: [] };
  confirmTimer.fn();
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(c => [c.path, Boolean(c.body.fresh)]), [['/api/live-tasks', true]]);
  assert.ok([...timers.values()].some(t => t.delay === 1500), 'waiting_ttft polls every 1.5s when focused');

  // 3. Once thinking snippet arrives, poll relaxes to 2500ms (focused) / 8000ms (blurred)
  livePayload = { ok: true, available: true, running: [{ id: A, title: 'Chat', runState: 'RUN_STATE_RUNNING', activity: { kind: 'thinking', detail: 'Reading files' } }], recent: [] };
  await vm.runInContext('loadLiveTasks()', ctx);
  assert.ok([...timers.values()].some(t => t.delay === 2500), 'normal running polls every 2.5s when focused');

  events.message({ source: window.parent, origin: window.location.origin, data: { type: 'ag-cs:host-focus', focused: false } });
  assert.ok([...timers.values()].some(t => t.delay === 8000), 'normal running polls every 8s when blurred');

  // 4. Activity hint (running: false) immediately refreshes both live-tasks (fresh) and conversation-inspector
  calls.length = 0;
  livePayload = { ok: true, available: true, running: [], recent: [] };
  events.message({
    source: window.parent, origin: window.location.origin,
    data: { type: 'ag-cs:activity-hint', running: false, reason: 'summary' },
  });
  await new Promise(setImmediate);
  assert.ok(calls.some(c => c.path === '/api/live-tasks' && c.body.fresh === true));
  assert.ok(calls.some(c => c.path === '/api/conversation-inspector'));
});
