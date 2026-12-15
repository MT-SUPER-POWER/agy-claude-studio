import test from 'node:test';
import { matchesSelector } from './helpers/mock-dom.mjs';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const runtime = cdp.readRuntimeBundle();
const fileMenu = runtime.slice(runtime.indexOf("  const FILE_MENU_CLS ="), runtime.indexOf('  function isOwnPluginNode('));

function element(tag, attrs = {}) {
  return {
    tag, tagName: tag.toUpperCase(), nodeType: 1, attrs: { ...attrs }, style: {}, children: [], handlers: {}, isConnected: true,
    classList: { contains() { return false; } },
    setAttribute(key, value) { this.attrs[key] = String(value); },
    getAttribute(key) { return this.attrs[key] ?? null; },
    hasAttribute(key) { return Object.hasOwn(this.attrs, key); },
    removeAttribute(key) { delete this.attrs[key]; },
    matches(sel) { return matchesSelector(this, sel); },
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    contains(child) { return this === child || this.children.some(c => c.contains(child)); },
    closest(sel) { for (let el = this; el; el = el.parentElement) if (matchesSelector(el, sel)) return el; return null; },
    querySelectorAll(sel) { return this.children.flatMap(c => [...(matchesSelector(c, sel) ? [c] : []), ...c.querySelectorAll(sel)]); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    focus() { this.focused = true; },
    getClientRects() { return [this.getBoundingClientRect()]; },
    getBoundingClientRect() { return { width: 180, height: 60, left: 10, top: 12, right: 190, bottom: 72 }; },
    get offsetWidth() { return 180; }, get offsetHeight() { return 60; },
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => this !== child);
      this.isConnected = false;
    },
  };
}

function makeMenuContext() {
  const copied = [];
  const body = element('body');
  const context = vm.createContext({
    URL, document: { body, createElement: element, createElementNS: (_, tag) => element(tag), querySelectorAll: sel => body.querySelectorAll(sel) },
    window: { innerWidth: 900, innerHeight: 700 },
    navigator: { clipboard: { async writeText(value) { copied.push(value); } } },
    getLang: () => 'en', uiText: () => ({ fileMenuCopied: 'Copied' }),
    setTimeout: () => 1, clearTimeout() {},
    cfg: { fileLinkContextMenu: true, binding: '__binding' }, destroyed: false, isOwnPluginNode: () => false,
    nodeContains: (el, target) => el.contains(target),
  });
  context.runtime = vm.runInContext(`({
    get cfg() { return cfg; },
    get destroyed() { return destroyed; },
    get openFileMenu() { return openFileMenu; }
  })`, context);
  const api = vm.runInContext(fileMenu + '\n({ onDocContextMenu, closeFileLinkMenu, clearFileLinkToast, handleFileMenuResult, refreshFileMenus })', context);
  return { api, context, body, copied };
}

function eventFor(target, trusted = true) {
  return { isTrusted: trusted, target, clientX: 10, clientY: 10, preventDefault() { this.prevented = true; }, stopPropagation() {} };
}

function contextEvent({ href = '', fiberHref = '', inConversation = true } = {}) {
  const view = element('div', inConversation ? { 'data-testid': 'conversation-view' } : {});
  const target = view.appendChild(href ? element('a', { href }) : element('span', { 'data-quotable-inline': 'true' }));
  target.__reactFiber$test = { stateNode: target, memoizedProps: { href: fiberHref } };
  return eventFor(target);
}

const labelOf = btn => btn.querySelector('span')?.textContent;
const buttonFor = (menu, label) => menu.querySelectorAll('button').find(b => labelOf(b) === label);
const openMenu = (fixture, target) => {
  const ev = eventFor(target);
  fixture.api.onDocContextMenu(ev);
  assert.equal(ev.prevented, true, 'expected a matched context menu');
  return fixture.context.runtime.openFileMenu;
};
const pick = (menu, label, trusted = true) => {
  const button = buttonFor(menu, label);
  assert.ok(button, 'missing menu button: ' + label);
  button.handlers.click(eventFor(button, trusted));
  return button;
};
const fixtureEl = (parent, tag, attrs) => parent.appendChild(element(tag, attrs));

test('chat file context menu only copies the local path from a link or mention', async () => {
  const { api, body, copied } = makeMenuContext();
  for (const [input, expected] of [
    [{ href: 'file:///c%3A/Users/Project%20Notes/test.md#L10-L20' }, 'c:\\Users\\Project Notes\\test.md'],
    [{ fiberHref: 'file:///home/user/notes.md' }, '/home/user/notes.md'],
  ]) {
    const event = contextEvent(input);
    api.onDocContextMenu(event);
    assert.equal(event.prevented, true);
    const menu = body.children[0];
    const buttons = menu.children.filter((child) => child.tag === 'button');
    assert.equal(buttons.length, 5);
    buttons[2].handlers.click(event);
    await new Promise(setImmediate);
    assert.equal(copied.at(-1), expected);
    assert.equal(body.children[0].attrs.role, 'status');
    api.clearFileLinkToast();
  }
});

test('local file actions reject remote and executable paths and construct platform-safe launch arguments', () => {
  for (const value of [
    'file://evil.example/share/report.pdf',
    'file:////server/share/report.pdf',
    'file:///C:/Temp/%22%2Fselect%2Cbad.txt',
  ]) {
    assert.equal(cdp.resolveLocalFileUri(value, 'win32'), null);
  }
  assert.equal(cdp.resolveLocalFileUri('file:////server/share/report.pdf', 'linux'), null);
  const fsApi = { realpathSync: x => x, statSync: () => ({ isDirectory: () => false, isFile: () => true }) };
  const uri = 'file:///C:/Temp/Project%20Notes/报告,1.pdf';
  const windows = cdp.prepareLocalFileAction({ mode: 'reveal', target: uri, platform: 'win32' });
  assert.equal(windows.options.env.AGY_FILE_URI, uri);
  assert.equal(windows.args.some(arg => arg.includes(uri)), false);
  const mac = cdp.prepareLocalFileAction({
    mode: 'reveal', target: 'file:///Users/alice/report.pdf', platform: 'darwin', fsApi,
  });
  assert.deepEqual(mac.args, ['-R', '/Users/alice/report.pdf']);
  const linux = cdp.prepareLocalFileAction({
    mode: 'reveal', target: 'file:///home/alice/docs/report.pdf', platform: 'linux', fsApi,
  });
  assert.deepEqual(linux.args, ['/home/alice/docs']);
});

test('macOS reveal selects packages and open checks the resolved target', () => {
  const fsApi = { realpathSync: () => '/fixtures/Example.APP', statSync: () => ({ isDirectory: () => true }) };
  const opts = { target: 'file:///fixtures/report.pdf', platform: 'darwin', fsApi };
  assert.equal(cdp.prepareLocalFileAction({ ...opts, mode: 'open' }).reason, 'blocked-extension');
  assert.deepEqual(cdp.prepareLocalFileAction({ ...opts, mode: 'reveal' }).args, ['-R', '/fixtures/Example.APP']);
  for (const uri of ['file:///C:/a%09b.pdf', 'file:///C:/a\tb.pdf', 'file:///C:/a.pdf:data', 'file:///C:/a%22.pdf']) assert.equal(cdp.resolveLocalFileUri(uri, 'win32'), null);
});

test('only the live main default world can request file actions', async () => {
  const handlers = new Map();
  const page = { url: 'https://localhost/c/01234567-89ab-cdef-0123-456789abcdef', title: 'Chat', type: 'page', webSocketDebuggerUrl: 'test' };
  const frame = { id: 'top', url: page.url };
  const allowed = cdp.trackBindingSource({ on: (k, cb) => handlers.set(k, cb), send: async () => ({ frameTree: { frame } }) }, page);
  assert.equal(await allowed(1), false);
  for (const [id, frameId, isDefault] of [[1, 'top', true], [2, 'sub', true], [3, 'top', false]]) handlers.get('Runtime.executionContextCreated')({ context: { id, auxData: { frameId, isDefault } } });
  assert.deepEqual(await Promise.all([1, 2, 3].map(id => allowed(id))), [true, false, false]);
  frame.url = "https://localhost/preview"; assert.equal(await allowed(1), false);
  frame.url = 'https://example.test/'; assert.equal(await allowed(1), false);
  frame.url = page.url; handlers.get('Runtime.executionContextsCleared')(); assert.equal(await allowed(1), false);
});

test('Windows native policy validates literal filenames without launching Explorer', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-link-'));
  try {
    const file = path.join(dir, '报告, notes.pdf'); const script = path.join(dir, 'notes.ps1');
    for (const p of [file, script]) writeFileSync(p, 'fixture');
    const args = cdp.prepareLocalFileAction({ mode: 'open', target: pathToFileURL(file).href, platform: 'win32' });
    const env = { ...args.options.env, AGY_SCRIPT: pathToFileURL(script).href };
    const probe = 'Add-Type -LiteralPath $env:AGY_FILE_HELPER -ErrorAction Stop; $t=[AgyClaudeStudio.WindowsFileAction]; if (!$t::Validate($env:AGY_FILE_URI,"open") -or $t::Validate($env:AGY_SCRIPT,"open") -or !$t::Validate($env:AGY_SCRIPT,"reveal")) {exit 1}';
    execFileSync(args.bin, [...args.args.slice(0,-1), probe], { env, windowsHide: true });
    const helperSrc = readFileSync(new URL('../scripts/WindowsFileAction.cs', import.meta.url), 'utf8');
    assert.ok(helperSrc.includes('ILFindLastID'), 'Windows reveal must select child PIDL via ILFindLastID for Win11 Explorer');
    assert.ok(helperSrc.includes('AllowSetForegroundWindow'), 'Windows reveal must allow Explorer foreground activation');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('chat file context menu preserves native handling outside chat or when disabled', () => {
  const { api, context, body } = makeMenuContext();
  for (const input of [
    { href: 'file:///home/user/notes.md', inConversation: false },
    { href: 'file://remote.example/share/notes.md' },
    { href: 'file:////remote.example/share/notes.md' },
    { href: 'file:///C:/notes%00.md' },
    { href: 'https://example.test/notes.md' },
  ]) {
    const event = contextEvent(input);
    api.onDocContextMenu(event);
    assert.equal(event.prevented, undefined);
  }
  context.cfg.fileLinkContextMenu = false;
  const event = contextEvent({ href: 'file:///home/user/notes.md' });
  api.onDocContextMenu(event);
  assert.equal(event.prevented, undefined);
  assert.equal(body.children.length, 0);
  assert.equal(cdp.sanitizeConfig({ fileLinkContextMenu: false }).fileLinkContextMenu, false);
  assert.equal(cdp.validateConfigSetting('fileLinkContextMenu', 'yes'), false);
});

test('chat file open and reveal actions dispatch only the selected local file URI', () => {
  const { api, context, body } = makeMenuContext();
  let request;
  context.window.__binding = (payload) => { request = JSON.parse(payload); };
  const event = contextEvent({ href: 'file:///home/user/notes.md' });
  api.onDocContextMenu(event);
  const buttons = body.children[0].children.filter((child) => child.tag === 'button');
  buttons[0].handlers.click(event);
  assert.equal(request.action, 'fileLinkAction');
  assert.equal(request.mode, 'open');
  assert.equal(request.uri, 'file:///home/user/notes.md');
  api.onDocContextMenu(contextEvent({ href: 'file:///home/user/notes.md' }));
  const revealButtons = body.children[0].children.filter((child) => child.tag === 'button');
  revealButtons[1].handlers.click(event);
  assert.equal(request.mode, 'reveal');
});

test('Windows explorer.exe /select fast reveal validates local paths, handles spaces/#L fragments, and rejects commas or symlinks', () => {
  const okFs = {
    lstatSync: () => ({ isSymbolicLink: () => false }),
  };
  const cmd = cdp.buildWindowsExplorerRevealCommand(
    'file:///d%3A/AGENT/workspace/AGENT%20UI/agy-claude-style/ui-runtime.js#L7512-L7517',
    { fsApi: okFs, env: { WINDIR: 'C:\\Windows' } }
  );
  assert.ok(cmd);
  assert.equal(cmd.bin, 'C:\\Windows\\explorer.exe');
  assert.deepEqual(cmd.args, ['/select,"D:\\AGENT\\workspace\\AGENT UI\\agy-claude-style\\ui-runtime.js"']);
  assert.equal(cmd.options.windowsVerbatimArguments, true);

  // Commas must fall back to SHOpenFolderAndSelectItems (return null here).
  assert.equal(
    cdp.buildWindowsExplorerRevealCommand('file:///C:/Temp/报告,1.pdf', { fsApi: okFs }),
    null
  );
  // Reserved device names, quotes, UNC paths, and symlinks must be rejected.
  for (const bad of [
    'file:///C:/Temp/CON.txt',
    'file:///C:/Temp/bad%22name.js',
    'file:////server/share/cdp.js',
    'file:///C:/Temp/trailing./cdp.js',
  ]) {
    assert.equal(cdp.buildWindowsExplorerRevealCommand(bad, { fsApi: okFs }), null);
  }
  const symlinkFs = {
    lstatSync: (p) => ({ isSymbolicLink: () => p.endsWith('link.js') }),
  };
  assert.equal(
    cdp.buildWindowsExplorerRevealCommand('file:///C:/Temp/link.js', { fsApi: symlinkFs }),
    null
  );
});

test('turning off file actions cancels pending timers and ignores late replies after re-enable', () => {
  const { api, context, body } = makeMenuContext();
  const cleared = [];
  Object.assign(context, { clearTimeout: t => cleared.push(t), lifecycleStarted: true, hydrateToolbarPluginIcons() {}, reconcileToolbarPluginIcons() {},
    applyRootAttrs() {}, refreshOpenEffortPopover() {}, refreshOpenPeriodicSelector() {}, runSync() {}, scheduleSync() {} });
  const methods = runtime.slice(runtime.indexOf('    onFileLinkActionResult(result)'), runtime.indexOf('    openPeriodicSelector(triggerBtn', runtime.indexOf('    onFileLinkActionResult(result)')));
  const refresh = runtime.slice(runtime.indexOf('  function refresh(next) {'), runtime.indexOf('  function destroy() {', runtime.indexOf('  function refresh(next) {')));
  const controller = vm.runInContext(refresh + '\n({' + methods + 'refreshConfig: refresh})', context);
  let request;
  context.window.__binding = p => { request = JSON.parse(p); };
  const event = contextEvent({ href: 'file:///home/user/notes.md' });
  api.onDocContextMenu(event);
  body.children[0].children.filter(c => c.tag === 'button')[0].handlers.click(event);
  controller.refreshConfig({ fileLinkContextMenu: false });
  assert.ok(cleared.length);
  controller.refreshConfig({ fileLinkContextMenu: true });
  controller.onFileLinkActionResult({ ...request, ok: true });
  assert.equal(body.children.length, 0);
});

test('all watcher implementations have the same document extension policy', () => {
  const native = readFileSync(new URL('../scripts/WindowsFileAction.cs', import.meta.url), 'utf8').split('Allowed =')[1].split('};')[0];
  const expected = [...cdp.SAFE_OPEN_FILE_EXTS].sort();
  assert.deepEqual([...native.matchAll(/"(\.[a-z0-9]+)"/g)].map(m => m[1]).sort(), expected);
});

test('chat file copy skips late toast and fallback after teardown', async () => {
  const { api, context, body } = makeMenuContext();
  let rejectCopy;
  context.navigator.clipboard.writeText = () => new Promise((_, reject) => { rejectCopy = reject; });
  const event = contextEvent({ href: 'file:///home/user/notes.md' });
  api.onDocContextMenu(event);
  body.children[0].children.filter((child) => child.tag === 'button')[2].handlers.click(event);
  context.destroyed = true;
  rejectCopy(new Error('clipboard unavailable'));
  await new Promise(setImmediate);
  assert.equal(body.children.length, 0);
});

test('Windows precompiled native file helper caches cleanly and rejects disallowed open extensions without PowerShell compile overhead', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-fast-helper-'));
  try {
    const exePath = await cdp.ensureWindowsFileActionExeAsync(dir);
    assert.ok(exePath && exePath.endsWith('.exe'));
    const script = path.join(dir, 'blocked.ps1');
    writeFileSync(script, 'Write-Output 1');
    const t0 = Date.now();
    const res = await cdp.openLocalFileActionAsync({
      mode: 'open',
      target: pathToFileURL(script).href,
      platform: 'win32',
      cacheDir: dir,
    });
    const elapsedMs = Date.now() - t0;
    assert.equal(res.ok, false);
    assert.ok(elapsedMs < 1500, `Cached native helper should reject quickly, took ${elapsedMs}ms`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('untrusted gestures, editable controls, malformed local URIs and unmarked fibers preserve native handling', () => {
  const f = makeMenuContext();
  const native = ev => { f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  for (const uri of ['file://localhost/tmp/a', 'file:///tmp/%2e%2e/a', 'file:///a%2fb', 'file:///a%22b', 'file:///dir//f',
    'javascript:void(0)', 'file:///C:/CON.txt', 'file:///C:/x.md:$DATA', 'file:///C:/x%3f.md', 'file:///C:/x.',
    'file:///a#L0', 'file:///a#L1:C0', 'file:///a#L123456789', 'file:///a#L0-L3', 'file:///a?x', 'file:///' + 'a'.repeat(4096)]) {
    native(contextEvent({ href: uri }));
  }
  const target = contextEvent({ href: 'file:///home/test.md' }).target;
  native(eventFor(target, false));
  native(eventFor(fixtureEl(target, 'textarea', {})));
  const prose = fixtureEl(target.parentElement, 'span', {});
  prose.__reactFiber$test = { stateNode: prose, memoizedProps: { href: 'file:///home/test.md' } };
  native(eventFor(prose));
  const wrapper = fixtureEl(target.parentElement, 'span', {});
  const mention = fixtureEl(wrapper, 'bdi', { 'data-quotable-inline': 'true' });
  wrapper.__reactFiber$test = { stateNode: wrapper, memoizedProps: { node: { properties: { href: 'file:///tmp/t.md' } } } };
  assert.ok(openMenu(f, mention));
});

test('discovery needs a trusted hover/click; each chosen native file tool is a fixed ID and dispatches once', () => {
  const f = makeMenuContext(), calls = [];
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const uri = 'file:///home/notes.md#L24:C2';
  const menu = openMenu(f, contextEvent({ href: uri }).target);
  assert.equal(calls.length, 0);
  const branch = buttonFor(menu, 'Open With');
  branch.handlers.pointerenter({ isTrusted: false });
  assert.equal(calls.length, 0);
  branch.handlers.pointerenter({ isTrusted: true });
  pick(menu, 'Open With');
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].source, calls[0].mode, calls[0].uri], ['chat', 'list-tools', uri]);
  f.api.handleFileMenuResult({ ...calls[0], ok: true, tools: [{ id: 'cursor', label: '<svg onload=x>' },
    { id: 'cursor' }, { id: 'not-a-tool' }, { id: 'vscode' }] });
  assert.equal(menu.querySelectorAll('button').filter(b => labelOf(b) === 'Cursor').length, 1);
  assert.equal(buttonFor(menu, '<svg onload=x>'), undefined);
  assert.equal(buttonFor(menu, 'not-a-tool'), undefined);
  assert.ok(buttonFor(menu, 'VS Code'));
  assert.equal(menu.querySelectorAll('button').every(button => button.children[0].tag === 'svg'), true);
  const selected = pick(menu, 'Cursor', false);
  assert.equal(calls.length, 1);
  pick(menu, 'Cursor');
  selected.handlers.click(eventFor(selected)); // stale element must not repeat the launch
  assert.deepEqual([calls.length, calls[1].mode, calls[1].source, calls[1].toolId, calls[1].uri], [2, 'open-with', 'chat', 'cursor', uri]);

  const fileMenu = openMenu(f, contextEvent({ href: uri }).target);
  pick(fileMenu, 'Copy File Object');
  assert.equal(calls.at(-1).mode, 'copy-file');
  assert.equal(calls.at(-1).source, 'chat');
  assert.deepEqual(f.copied, [], 'must not substitute text copying');
  f.api.handleFileMenuResult({ ...calls.at(-1), ok: false, reason: 'unsupported-platform' });
  assert.equal(f.body.children.at(-1).textContent, 'Not supported on this platform');
});

const treeFixture = f => {
  const pane = fixtureEl(f.body, 'aside', { 'data-aux-pane-open': 'true' });
  const tree = fixtureEl(pane, 'div', { role: 'tree' });
  const row = fixtureEl(tree, 'div', { role: 'treeitem' });
  row.__reactFiber$test = { type: 'div', stateNode: row, return: { memoizedProps: { node: { type: 'file', path: '/home/me/notes #1.md' } } } };
  return { pane, tree, row };
};

test('right tree resolves only local row data under open aux tree; no guess, getter invocation or stale row action', async () => {
  const f = makeMenuContext(), calls = [];
  f.context.cfg = { ...f.context.cfg, fileLinkContextMenu: false, fileTreeContextMenu: true };
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const { pane, tree, row } = treeFixture(f);
  const child = fixtureEl(row, 'span', {});
  const menu = openMenu(f, child);
  assert.deepEqual(menu.querySelectorAll('button').map(labelOf), ['Show in folder', 'Copy Full Path', 'Open With', 'Copy File Object', 'Quote to Input']);
  pick(menu, 'Show in folder');
  assert.deepEqual([calls[0].source, calls[0].uri], ['tree', 'file:///home/me/notes%20%231.md']);
  pick(openMenu(f, row), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.deepEqual(f.copied, ['/home/me/notes #1.md']);
  const parentProps = row.__reactFiber$test.return.memoizedProps;
  const stale = openMenu(f, row);
  parentProps.node.path = '/home/me/replacement.md';
  pick(stale, 'Copy File Object');
  assert.equal(calls.length, 1);
  const native = target => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  pane.setAttribute('data-aux-pane-open', 'false'); native(row); pane.setAttribute('data-aux-pane-open', 'true');
  const otherRow = fixtureEl(row, 'div', { role: 'treeitem' });
  otherRow.__reactFiber$test = { type: 'div', return: row.__reactFiber$test }; native(otherRow);
  const guessed = fixtureEl(tree, 'div', { role: 'treeitem', 'data-path': '/secret' }); native(guessed);
  let getterRuns = 0;
  parentProps.node = { type: 'folder', get path() { getterRuns++; return '/secret'; } };
  native(row); assert.equal(getterRuns, 0);
  parentProps.node = { type: 'folder', uri: 'file:///tmp/dir' };
  const discovery = openMenu(f, row); pick(discovery, 'Open With');
  const request = calls.at(-1);
  const before = f.context.cfg;
  f.context.cfg = { ...before, fileTreeContextMenu: false };
  f.api.refreshFileMenus(before);
  native(row);
  f.context.cfg = before;
  f.api.handleFileMenuResult({ ...request, ok: true, tools: [{ id: 'finder' }] });
  assert.equal(f.context.runtime.openFileMenu, null);
  assert.equal(buttonFor(discovery, 'Finder'), undefined);

  // On loopback HTTP non-conversation routes (e.g. Home '/'), tree context menu must stay native
  // to match cdp.js isBindingDocument() and avoid 15s bridge timeouts.
  const prevLoc = f.context.location;
  f.context.location = { protocol: 'https:', hostname: '127.0.0.1', pathname: '/' };
  native(row);
  f.context.location = { protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/12345678-1234-4234-8234-123456789abc' };
  const convoMenu = openMenu(f, row);
  assert.ok(convoMenu, 'tree menu opens on loopback /c/<uuid> route');
  f.context.location = prevLoc;
});

test('Windows Explorer reveal fast path enforces native local-drive/ReparsePoint check before any lstat probe or Explorer spawn', async () => {
  if (process.platform !== 'win32') return;
  let lstatCalls = 0;
  const spyFs = { lstatSync: () => { lstatCalls++; return { isSymbolicLink: () => false }; } };
  let validated = 0;
  const res = await cdp.openLocalFileActionAsync({
    mode: 'reveal',
    target: 'file:///Z:/mapped/secret.md',
    platform: 'win32',
    fsApi: spyFs,
    validateWindowsPath: async () => { validated++; return { ok: false, reason: 'invalid-path' }; },
  });
  assert.equal(validated, 1);
  assert.equal(lstatCalls, 0, 'rejected drive must not perform any lstatSync traversal');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-path');
});

test('a recycled tree row follows only the committed alternate and declines ambiguous metadata', () => {
  const f = makeMenuContext(), calls = [];
  f.context.cfg = { ...f.context.cfg, fileTreeContextMenu: true };
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const { row } = treeFixture(f), first = row.__reactFiber$test;
  const menu = openMenu(f, row);
  const root = { tag: 3, stateNode: {} };
  root.stateNode.current = root;
  first.return.return = { tag: 3, stateNode: root.stateNode };
  first.alternate = { stateNode: row, type: 'div',
    return: { memoizedProps: { node: { type: 'file', path: '/project/current.md' } }, return: root } };
  pick(menu, 'Show in folder');
  assert.equal(calls.length, 0);
  pick(openMenu(f, row), 'Show in folder');
  assert.equal(calls[0].uri, 'file:///project/current.md');
  root.stateNode.current = null;
  const event = eventFor(row);
  f.api.onDocContextMenu(event);
  assert.equal(event.prevented, undefined);
});

function pluginFixture(f) {
  const main = fixtureEl(f.body, 'main', {});
  fixtureEl(main, 'nav', { 'data-testid': 'plugins-tabs' });
  const card = fixtureEl(main, 'div', { 'data-testid': 'installed-plugin-card' });
  const plugin = { installed: true, installPath: '/home/x/.gemini/config/plugins/plug' };
  card.__reactFiber$test = { stateNode: card, memoizedProps: { plugin } };
  const control = fixtureEl(card, 'button', { 'data-testid': 'plugin-enabled', role: 'switch', 'aria-checked': 'true' });
  let clicks = 0;
  control.click = () => { clicks++; control.setAttribute('aria-checked', control.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); };
  return { card, plugin, control, clicks: () => clicks };
}

test('installed-card actions use exact path and native enable switch; stale, disabled and ambiguous cards fall through', async () => {
  const f = makeMenuContext(), calls = [];
  f.context.cfg = { ...f.context.cfg, fileLinkContextMenu: false, pluginCardContextMenu: true };
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const { card, plugin, control, clicks } = pluginFixture(f);
  const native = () => { const ev = eventFor(card); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  const menu = openMenu(f, card);
  assert.deepEqual(menu.querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path', 'Disable']);
  pick(menu, 'Open Plugin Folder');
  assert.deepEqual([calls[0].source, calls[0].mode, calls[0].uri], ['plugin', 'open-plugin', 'file://' + plugin.installPath]);
  pick(openMenu(f, card), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.deepEqual(f.copied, [plugin.installPath]);
  pick(openMenu(f, card), 'Disable'); assert.equal(clicks(), 1);
  const stale = openMenu(f, card); control.setAttribute('aria-checked', 'true');
  pick(stale, 'Enable'); assert.equal(clicks(), 1);
  control.setAttribute('aria-checked', 'false'); pick(openMenu(f, card), 'Enable'); assert.equal(clicks(), 2);
  plugin.installed = false; native(); plugin.installed = true;
  control.disabled = true; native(); control.disabled = false;
  const second = fixtureEl(card, 'button', { 'data-testid': 'plugin-enabled', role: 'switch', 'aria-checked': 'true' });
  native(); second.remove(); card.setAttribute('data-testid', 'marketplace-plugin-card'); native();
  assert.equal(calls.length, 1);
});

function composerFixture(view, draft = 'draft') {
  const box = fixtureEl(view, 'div', { 'data-testid': 'agent-input-box' });
  const ed = fixtureEl(box, 'div', { contenteditable: 'true', 'data-lexical-editor': 'true' });
  const model = { draft, updates: 0 };
  const root = {
    getTextContent: () => model.draft,
    selectEnd: () => ({ insertText(value) { model.draft += value; } }),
  };
  ed.__lexicalEditor = { _pendingEditorState: { _nodeMap: new Map([['root', root]]) }, update(fn) { model.updates++; fn(); } };
  return { box, ed, model };
}
function imageFixture(f) {
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const message = fixtureEl(view, 'div', { 'data-testid': 'agent-response' });
  const img = fixtureEl(message, 'img', {});
  Object.assign(img, { src: 'https://images.test/photo.jpg?signature=SECRET#private', alt: 'My diagram', naturalWidth: 50, naturalHeight: 40, complete: true });
  return { view, message, img };
}

test('quote appends through the owning Lexical end selection; preserves drafts in other conversations and refuses composer swaps', () => {
  const f = makeMenuContext();
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const link = fixtureEl(view, 'a', { href: 'file:///home/x/sample%20page.md#L3:9' });
  const own = composerFixture(view);
  const other = composerFixture(fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' }));
  pick(openMenu(f, link), 'Quote to Input');
  assert.equal(own.model.draft, 'draft @/home/x/sample page.md'); assert.equal(own.model.updates, 1);
  assert.equal(other.model.draft, 'draft');
  const stale = openMenu(f, link);
  own.box.remove();
  const replacement = composerFixture(view, 'next');
  pick(stale, 'Quote to Input');
  assert.equal(replacement.model.draft, 'next');
  replacement.ed._agCsComposing = true;
  pick(openMenu(f, link), 'Quote to Input'); assert.equal(replacement.model.updates, 0);
  f.context.cfg.fileTreeContextMenu = true;
  const { row } = treeFixture(f);
  pick(openMenu(f, row), 'Quote to Input'); // two visible primary composers is ambiguous
  assert.equal(replacement.model.updates, 0); assert.equal(other.model.updates, 0);
});

test('image menu scopes both message roles; no reads on context or quote; blob/data quotes never leak raw payloads', () => {
  const f = makeMenuContext(); const { img, message, view } = imageFixture(f);
  const native = target => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  f.context.cfg.imageContextMenu = false;
  native(img);
  f.context.cfg.imageContextMenu = true;
  const own = composerFixture(view);
  assert.deepEqual(openMenu(f, img).querySelectorAll('button').map(labelOf), ['Quote to Input', 'Copy PNG', 'Save As']);
  pick(f.context.runtime.openFileMenu, 'Quote to Input');
  assert.equal(own.model.draft, 'draft https://images.test/photo.jpg');
  message.setAttribute('data-testid', 'user-message-bubble'); img.src = 'data:image/png;base64,AAAA';
  pick(openMenu(f, img), 'Quote to Input');
  assert.ok(own.model.draft.endsWith('[Image 1: My diagram]'));
  assert.doesNotMatch(own.model.draft, /AAAA|base64|signature|SECRET/);
  message.setAttribute('data-testid', 'toolbar'); native(img);
  message.setAttribute('data-testid', 'agent-response'); img.src = 'javascript:bad()'; native(img);
  const composerImg = fixtureEl(own.ed, 'img', {}); composerImg.src = 'file:///tmp/test.png'; native(composerImg);
});

test('explicit image actions copy/save a displayed PNG without network access; refuse tainted, oversized and stale targets', async () => {
  const f = makeMenuContext(); f.context.cfg.imageContextMenu = true;
  const { img } = imageFixture(f);
  const writes = [], downloads = [], revoked = [];
  let draws = 0, tainted = false, complete = null, immediate = true;
  const png = { type: 'image/png' };
  Object.assign(f.context, { fetch: assert.fail, ClipboardItem: class { constructor(types) { this.types = types; } },
    URL: class extends URL { static createObjectURL(val) { assert.equal(val, png); return 'blob:fixture'; } static revokeObjectURL(url) { revoked.push(url); } },
  });
  f.context.navigator.clipboard.write = async items => { writes.push(await items[0].types['image/png']); };
  f.context.document.createElement = tag => {
    if (tag === 'canvas') return { getContext: () => ({ drawImage(el) { assert.equal(el, img); draws++; } }),
      toBlob(cb, mime) { assert.equal(mime, 'image/png'); if (tainted) throw Error('SecurityError'); if (immediate) cb(png); else complete = cb; } };
    const n = element(tag);
    if (tag === 'a') n.click = () => downloads.push([n.href, n.download]);
    return n;
  };
  const menu = openMenu(f, img);
  assert.equal(draws, 0);
  pick(menu, 'Copy PNG'); await new Promise(setImmediate);
  assert.deepEqual(writes, [png]);
  pick(openMenu(f, img), 'Save As'); await new Promise(setImmediate);
  assert.deepEqual(downloads, [['blob:fixture', 'My diagram.png']]);
  tainted = true; pick(openMenu(f, img), 'Save As'); await new Promise(setImmediate);
  assert.equal(downloads.length, 1);
  tainted = false; img.naturalWidth = 20000; pick(openMenu(f, img), 'Copy PNG'); await new Promise(setImmediate);
  assert.equal(writes.length, 1); assert.equal(draws, 3);
  img.naturalWidth = 64; immediate = false;
  pick(openMenu(f, img), 'Save As');
  const old = f.context.cfg;
  f.context.cfg = { ...old, imageContextMenu: false };
  f.api.refreshFileMenus(old);
  f.context.cfg = old;
  complete(png); await new Promise(setImmediate);
  assert.deepEqual(revoked, ['blob:fixture']);
  assert.equal(downloads.length, 1);
  assert.equal(f.body.querySelector('[role="status"]'), null);
});

// ── Live Antigravity host shapes (HostRoot ~276-350 deep, real DOM/Fiber props) ──
const withClass = (el, ...names) => { el.classList = { contains: name => names.includes(name) }; return el; };
function deepRoot(depth, committed = true) {
  const root = { tag: 3, stateNode: {} };
  root.stateNode.current = committed ? root : null;
  let top = root;
  for (let i = 0; i < depth; i++) top = { memoizedProps: {}, return: top };
  return { root, top };
}
// Commit `fiber` (whose topmost ancestor is `top`) under a deep live root and give
// the host node a stale alternate under an uncommitted root.
function commitDeep(el, fiber, topFiber, depth = 320) {
  topFiber.return = deepRoot(depth).top;
  fiber.alternate = { stateNode: el, type: fiber.type, memoizedProps: {}, return: deepRoot(depth, false).top };
  return fiber;
}

test('live chat mention <bdi><button data-uri> resolves from the DOM attribute, deep Fiber props and file icons', async () => {
  const f = makeMenuContext(), calls = [];
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const para = fixtureEl(view, 'p', {});
  const uri = 'file:///d%3A/AGENT/workspace/AGENT%20UI/src/runtime/chat-actions.js#L112-L150';
  const bdi = withClass(fixtureEl(para, 'bdi', { 'data-quotable-inline': 'true' }), 'context-scope-mention');
  const btn = fixtureEl(bdi, 'button', { 'data-uri': uri, title: 'd:\\AGENT', 'data-quotable-inline': 'true' });
  const icon = fixtureEl(btn, 'img', { src: '/symbols-icons/javascript.svg' });
  icon.src = 'https://localhost/symbols-icons/javascript.svg';
  const label = fixtureEl(btn, 'span', {});
  const menu = openMenu(f, label);
  assert.deepEqual(menu.querySelectorAll('button').map(labelOf), ['Open file', 'Show in folder', 'Copy Full Path', 'Open With', 'Copy File Object', 'Quote to Input']);
  pick(menu, 'Open file');
  assert.deepEqual([calls[0].source, calls[0].mode, calls[0].uri], ['chat', 'open', uri]);
  pick(openMenu(f, bdi), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.equal(f.copied.at(-1), 'd:\\AGENT\\workspace\\AGENT UI\\src\\runtime\\chat-actions.js');
  f.context.cfg.imageContextMenu = true;
  assert.equal(openMenu(f, icon).querySelectorAll('button').map(labelOf)[0], 'Open file', 'mention icon opens the file menu, not an image menu');

  // Fiber-only fallback: the button lost its attribute; cQb sits at button i=5 above the <bdi> host (i=4).
  delete btn.attrs['data-uri'];
  const cQb = { memoizedProps: { href: 'file:///home/me/notes.md' } };
  cQb.return = { memoizedProps: { node: { properties: { href: 'file:///home/me/notes.md' } } } };
  const bdiFiber = { type: 'bdi', stateNode: bdi, memoizedProps: {}, return: cQb };
  let top = bdiFiber;
  for (let i = 0; i < 3; i++) top = { memoizedProps: {}, return: top };
  const btnFiber = { type: 'button', stateNode: btn, memoizedProps: { 'data-uri': 'nope' }, return: top };
  btn.__reactFiber$test = commitDeep(btn, btnFiber, cQb.return);
  pick(openMenu(f, label), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.equal(f.copied.at(-1), '/home/me/notes.md');
  // Through the <bdi> wrapper alone (cQb at i=1).
  btn.__reactFiber$test = { type: 'button', stateNode: btn, memoizedProps: {}, return: { type: 'p', stateNode: para, memoizedProps: {} } };
  bdi.__reactFiber$test = bdiFiber;
  pick(openMenu(f, label), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.equal(f.copied.at(-1), '/home/me/notes.md');
  // A shallower-than-live tree whose root is not committed still declines.
  bdi.__reactFiber$test = commitDeep(bdi, { type: 'bdi', stateNode: bdi, memoizedProps: {}, return: cQb }, cQb.return);
  bdi.__reactFiber$test.return.return.return = deepRoot(300, false).top;
  const ev = eventFor(label); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined);
});

test('live uploaded-media thumbnails are quotable images; video previews, icons and action buttons stay native', () => {
  const f = makeMenuContext(); f.context.cfg.imageContextMenu = true;
  const native = target => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined, target.tag); };
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const step = fixtureEl(view, 'div', { 'data-testid': 'user-input-step' });
  const scroll = fixtureEl(fixtureEl(step, 'div', {}), 'div', { 'data-testid': 'user-message-media-scroll' });
  const thumbBtn = fixtureEl(fixtureEl(scroll, 'div', {}), 'button', { type: 'button' });
  const img = fixtureEl(thumbBtn, 'img', { alt: 'User uploaded media 1' });
  Object.assign(img, { src: 'data:image/png;base64,QUJD', alt: 'User uploaded media 1', naturalWidth: 64, naturalHeight: 64, complete: true });
  const own = composerFixture(view);
  assert.deepEqual(openMenu(f, img).querySelectorAll('button').map(labelOf), ['Quote to Input', 'Copy PNG', 'Save As']);
  pick(f.context.runtime.openFileMenu, 'Quote to Input');
  assert.equal(own.model.draft, 'draft [Image 1: User uploaded media 1]');
  assert.doesNotMatch(own.model.draft, /QUJD|base64/);
  pick(openMenu(f, thumbBtn), 'Quote to Input'); // padding around the img hits the preview button
  assert.ok(own.model.draft.endsWith('[Image 1: User uploaded media 1] [Image 1: User uploaded media 1]'));

  const videoBtn = fixtureEl(fixtureEl(scroll, 'div', {}), 'button', { type: 'button' });
  const video = fixtureEl(videoBtn, 'img', { 'data-testid': 'user-message-video-preview' });
  video.src = 'data:image/png;base64,AAAA';
  native(video); native(videoBtn);
  const second = fixtureEl(thumbBtn, 'img', {}); second.src = 'data:image/png;base64,AAAA';
  native(thumbBtn); second.remove();
  const response = fixtureEl(view, 'div', { 'data-testid': 'agent-response' });
  const action = fixtureEl(response, 'button', {});
  const actionImg = fixtureEl(action, 'img', {}); actionImg.src = 'https://images.test/a.png';
  native(actionImg); native(action);
  const symbol = fixtureEl(response, 'img', { src: '/symbols-icons/file.svg' }); symbol.src = 'https://localhost/symbols-icons/file.svg';
  native(symbol);
  const mention = withClass(fixtureEl(response, 'bdi', {}), 'context-scope-mention');
  const mentionImg = fixtureEl(mention, 'img', {}); mentionImg.src = 'https://images.test/b.png';
  native(mentionImg);
});

function livePluginFixture(f, overrides = {}) {
  const installed = fixtureEl(f.body, 'div', { 'data-testid': 'customizations-installed' });
  const section = fixtureEl(installed, 'div', { 'data-testid': 'customizations-installed-plugins' });
  const card = fixtureEl(section, 'div', { class: 'agy-card', 'data-testid': 'customization-card', 'data-card-name': 'Plug' });
  const toggles = [];
  const plugin = { path: '/home/x/.gemini/config/plugins/plug', name: 'plug', displayName: 'Plug', disabled: false, forceDisabled: false, ...overrides.plugin };
  const actionProps = { name: 'Plug', pluginDisabled: false, onToggle: next => toggles.push(next), disabled: false, ...overrides.action };
  const o3 = { key: plugin.path, memoizedProps: { name: 'Plug', params: { pluginId: 'plug' }, action: { props: actionProps } } };
  const grid = { type: 'div', stateNode: section, memoizedProps: {} };
  const gjd = { memoizedProps: { plugins: [plugin, { path: '/home/x/other', name: 'other', displayName: 'Other' }] } };
  o3.return = grid; grid.return = gjd;
  card.__reactFiber$test = commitDeep(card, { type: 'div', stateNode: card, memoizedProps: { className: 'agy-card' }, return: o3 }, gjd);
  return { installed, section, card, plugin, actionProps, toggles, gjd, o3 };
}

test('live customization-card plugins resolve GJd/O3/W3 committed props and toggle through onToggle(nextEnabled)', async () => {
  const f = makeMenuContext(), calls = [];
  f.context.cfg = { ...f.context.cfg, fileLinkContextMenu: false, pluginCardContextMenu: true };
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const { card, plugin, actionProps, toggles, gjd, o3, section } = livePluginFixture(f);
  const native = (target = card) => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  const child = fixtureEl(card, 'span', {});
  const menu = openMenu(f, child);
  assert.deepEqual(menu.querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path', 'Disable']);
  pick(menu, 'Open Plugin Folder');
  assert.deepEqual([calls[0].source, calls[0].mode, calls[0].uri], ['plugin', 'open-plugin', 'file://' + plugin.path]);
  pick(openMenu(f, card), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.deepEqual(f.copied, [plugin.path]);
  pick(openMenu(f, card), 'Disable');
  assert.deepEqual(toggles, [false]);
  const stale = openMenu(f, card);
  actionProps.pluginDisabled = true;
  pick(stale, 'Disable');
  assert.deepEqual(toggles, [false], 'stale state never toggles');
  pick(openMenu(f, card), 'Enable');
  assert.deepEqual(toggles, [false, true]);
  pick(openMenu(f, card), 'Enable', false);
  assert.deepEqual(toggles, [false, true], 'untrusted click ignored');

  actionProps.disabled = true;
  assert.deepEqual(openMenu(f, card).querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path']);
  actionProps.disabled = false; plugin.forceDisabled = true;
  assert.deepEqual(openMenu(f, card).querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path']);
  plugin.forceDisabled = false; actionProps.onToggle = undefined;
  assert.deepEqual(openMenu(f, card).querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path']);
  f.api.closeFileLinkMenu();

  // Key fallback by display name, then ambiguity / mismatch / foreign scope fall through.
  o3.key = null;
  assert.ok(openMenu(f, card));
  gjd.memoizedProps.plugins.push({ path: '/home/x/dup', name: 'Plug' }); native();
  gjd.memoizedProps.plugins.pop(); o3.key = plugin.path;
  gjd.memoizedProps.plugins.push({ path: plugin.path, name: 'dup' }); native(); gjd.memoizedProps.plugins.pop();
  card.setAttribute('data-card-name', 'Other'); native(); card.setAttribute('data-card-name', 'Plug');
  plugin.path = 'relative/plug'; native(); plugin.path = '/home/x/.gemini/config/plugins/plug'; o3.key = plugin.path;
  let getterRuns = 0;
  Object.defineProperty(gjd.memoizedProps, 'plugins', { get() { getterRuns++; return [plugin]; }, configurable: true });
  native(); assert.equal(getterRuns, 0);
  Object.defineProperty(gjd.memoizedProps, 'plugins', { value: [plugin], configurable: true, writable: true });
  assert.ok(openMenu(f, card));
  section.setAttribute('data-testid', 'customizations-installed-skills');
  card.parentElement.parentElement.setAttribute('data-testid', 'customizations-marketplace'); native();
  assert.equal(calls.length, 1);
});

test('live workspace tree Vbd entry {uri, fileType} resolves files and folders under a >300-deep committed root', async () => {
  const f = makeMenuContext(), calls = [];
  f.context.cfg = { ...f.context.cfg, fileLinkContextMenu: false, fileTreeContextMenu: true };
  f.context.window.__binding = p => calls.push(JSON.parse(p));
  const pane = fixtureEl(f.body, 'aside', { 'data-aux-pane-open': 'true' });
  const row = fixtureEl(fixtureEl(pane, 'div', { role: 'tree' }), 'div', { role: 'treeitem' });
  const entry = { uri: 'file:///d%3A/AGENT/src/runtime', fileType: 2 };
  const vbdInner = { memoizedProps: { entry, depth: 1 } };
  const vbdMemo = { memoizedProps: { entry, depth: 1 } };
  vbdInner.return = vbdMemo;
  row.__reactFiber$test = commitDeep(row, { type: 'div', stateNode: row, memoizedProps: { role: 'treeitem' }, return: vbdInner }, vbdMemo, 340);
  pick(openMenu(f, row), 'Show in folder');
  assert.deepEqual([calls[0].source, calls[0].uri], ['tree', entry.uri]);
  pick(openMenu(f, row), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.deepEqual(f.copied, ['d:\\AGENT\\src\\runtime']);
  entry.uri = 'file:///home/me/notes.md'; entry.fileType = 1;
  pick(openMenu(f, row), 'Copy Full Path');
  await new Promise(setImmediate);
  assert.equal(f.copied.at(-1), '/home/me/notes.md');
  const native = () => { const ev = eventFor(row); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  entry.fileType = 64; native(); entry.fileType = 1;
  entry.uri = 'https://example.test/notes.md'; native(); entry.uri = 'file:///home/me/notes.md';
  // Both branches committed-looking (or neither) is ambiguous.
  vbdMemo.return.return = deepRoot(10, false).top;
  native();
});

test('bailed-out Fiber tree where both branches share the committed HostRoot resolves via parent.child linkage', async () => {
  const f = makeMenuContext();
  f.context.cfg = { ...f.context.cfg, fileLinkContextMenu: false, pluginCardContextMenu: true };
  const { card, plugin, gjd } = livePluginFixture(f);
  const current = card.__reactFiber$test;
  // Walk up to an ancestor (e.g. gjd) and link its .child -> .return down to `current`,
  // while `stale` shares the exact same committed `gjd` (and HostRoot) via `.return` only.
  let p = current;
  while (p && p.return !== gjd) {
    p.return.child = p;
    p = p.return;
  }
  gjd.child = p;
  const staleParent = { memoizedProps: { name: 'StalePlug', action: { props: {} } }, return: gjd };
  const stale = { type: 'div', stateNode: card, memoizedProps: {}, return: staleParent, alternate: current };
  current.alternate = stale;
  card.__reactFiber$test = current;
  const menu = openMenu(f, card);
  assert.deepEqual(menu.querySelectorAll('button').map(labelOf), ['Open Plugin Folder', 'Copy Full Path', 'Disable']);
  pick(menu, 'Copy Full Path');
  await new Promise(setImmediate);
  assert.equal(f.copied.at(-1), plugin.path);
  // Flip card.__reactFiber$test to start on `stale`: must still resolve `current`.
  card.__reactFiber$test = stale;
  assert.ok(openMenu(f, card));
});

function mentionComposerFixture(view, draft = 'draft', { throwOnImport = false, throwOnInsertNodes = false, throwOnTrailingSpace = false } = {}) {
  const { box, ed, model } = composerFixture(view, draft);
  model.nodes = [];
  model.ops = [];
  model.discrete = [];
  const selection = {
    insertText(value) {
      if (throwOnTrailingSpace && model.nodes.length > 0 && value === ' ') throw new Error('trailing space failed');
      model.draft += value;
      model.ops.push({ type: 'text', value });
    },
    insertNodes(nodes) {
      if (throwOnInsertNodes) throw new Error('insertNodes failed');
      for (const n of nodes) {
        model.nodes.push(n);
        model.ops.push({ type: 'node', node: n });
        model.draft += `[mention:${n.payload}]`;
      }
    },
  };
  const root = {
    getTextContent: () => model.draft,
    selectEnd: () => selection,
  };
  const MentionKlass = {
    importJSON(json) {
      if (throwOnImport) throw new Error('importJSON failed');
      return { type: 'contextScopeItemMention', json, payload: json?.data?.data };
    },
  };
  ed.__lexicalEditor = {
    _pendingEditorState: { _nodeMap: new Map([['root', root]]) },
    _nodes: new Map([['contextScopeItemMention', { klass: MentionKlass }]]),
    update(fn, opts) {
      model.updates++;
      model.discrete.push(opts?.discrete === true);
      fn();
    },
  };
  return { box, ed, model };
}

test('all four context menu types are enabled by default and disabled only when explicitly false', () => {
  const f = makeMenuContext();
  f.context.cfg = { binding: '__binding' };
  const native = target => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };

  const chatEv = contextEvent({ href: 'file:///home/user/notes.md' });
  f.api.onDocContextMenu(chatEv);
  assert.equal(chatEv.prevented, true);
  f.context.cfg.fileLinkContextMenu = false;
  native(chatEv.target);

  const { img } = imageFixture(f);
  assert.ok(openMenu(f, img));
  f.context.cfg.imageContextMenu = false;
  native(img);

  const { row } = treeFixture(f);
  assert.ok(openMenu(f, row));
  f.context.cfg.fileTreeContextMenu = false;
  native(row);

  const { card } = pluginFixture(f);
  assert.ok(openMenu(f, card));
  f.context.cfg.pluginCardContextMenu = false;
  native(card);
});

test('quoteToComposer inserts native contextScopeItemMention pills for files, line ranges, directories, and cleanly falls back on errors', () => {
  const f = makeMenuContext();
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const { ed, model } = mentionComposerFixture(view, 'hello');

  // 1. Plain Windows file with encoded drive letter and spaces
  const plainLink = fixtureEl(view, 'a', { href: 'file:///d%3A/AGENT/My%20Notes/readme.md' });
  pick(openMenu(f, plainLink), 'Quote to Input');
  assert.deepEqual(model.discrete, [true]);
  assert.equal(ed.focused, true);
  assert.deepEqual(JSON.parse(model.nodes[0].payload), {
    file: { absoluteUri: 'file:///d:/AGENT/My%20Notes/readme.md' },
  });
  assert.deepEqual(model.ops.map(o => o.type === 'text' ? o.value : 'NODE'), [' ', 'NODE', ' ']);

  // 2. Single line #L10 -> startLine: 10, endLine: 10 (already trailing space in draft -> no leading space)
  const singleLineLink = fixtureEl(view, 'a', { href: 'file:///d:/AGENT/src/app.js#L10' });
  pick(openMenu(f, singleLineLink), 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[1].payload), {
    fileLineRange: { absoluteUri: 'file:///d:/AGENT/src/app.js', startLine: 10, endLine: 10 },
  });
  assert.deepEqual(model.ops.slice(3).map(o => o.type === 'text' ? o.value : 'NODE'), ['NODE', ' ']);

  // 3. Multi-line range #L10-L25, #10-25, #L12:C4-L30, and trailing space in POSIX path (#L2-L3 round-trip)
  for (const [href, expectedUri, expectedRange] of [
    ['file:///home/me/a%20b.ts#L10-L25', 'file:///home/me/a%20b.ts', { startLine: 10, endLine: 25 }],
    ['file:///home/me/a b.ts#10-25', 'file:///home/me/a%20b.ts', { startLine: 10, endLine: 25 }],
    ['file:///d%3A/src/a.js#L12:C4-L30', 'file:///d:/src/a.js', { startLine: 12, endLine: 30 }],
    ['file:///tmp/a #L2-L3', 'file:///tmp/a%20', { startLine: 2, endLine: 3 }],
  ]) {
    const link = fixtureEl(view, 'a', { href });
    pick(openMenu(f, link), 'Quote to Input');
    const parsed = JSON.parse(model.nodes.at(-1).payload);
    assert.equal(parsed.fileLineRange.absoluteUri, expectedUri);
    assert.deepEqual(parsed.fileLineRange.startLine, expectedRange.startLine);
    assert.deepEqual(parsed.fileLineRange.endLine, expectedRange.endLine);
    assert.equal(parsed.fileLineRange.absoluteUri.includes('#'), false);
    assert.equal(parsed.fileLineRange.absoluteUri.includes(' '), false);
  }
  const trailingSpaceLink = fixtureEl(view, 'a', { href: 'file:///tmp/a #L2-L3' });
  assert.equal(openMenu(f, trailingSpaceLink).children[0].children[0].title, '/tmp/a ');
  f.api.closeFileLinkMenu();

  // 4. Inverted line range #L10-L5 and Windows pipe drive file:///C|/CON.txt are rejected
  const native = target => { const ev = eventFor(target); f.api.onDocContextMenu(ev); assert.equal(ev.prevented, undefined); };
  native(fixtureEl(view, 'a', { href: 'file:///home/me/a.ts#L10-L5' }));
  native(fixtureEl(view, 'a', { href: 'file:///C|/CON.txt' }));
  native(fixtureEl(view, 'a', { href: 'file:///C|/temp/a.txt' }));

  // 5. Fallback when MentionKlass.importJSON or selection.insertNodes throws; no duplicate text when trailing space throws
  const viewErr = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const errLink = fixtureEl(viewErr, 'a', { href: 'file:///home/me/fallback.md#L5' });
  ed.closest = () => null; // isolate viewErr composer
  const err1 = mentionComposerFixture(viewErr, 'prefix', { throwOnImport: true });
  pick(openMenu(f, errLink), 'Quote to Input');
  assert.equal(err1.model.draft, 'prefix @/home/me/fallback.md');

  err1.box.remove();
  const err2 = mentionComposerFixture(viewErr, 'prefix', { throwOnInsertNodes: true });
  pick(openMenu(f, errLink), 'Quote to Input');
  assert.equal(err2.model.draft, 'prefix @/home/me/fallback.md');

  err2.box.remove();
  const err3 = mentionComposerFixture(viewErr, 'prefix', { throwOnTrailingSpace: true });
  pick(openMenu(f, errLink), 'Quote to Input');
  assert.equal(err3.model.nodes.length, 1);
  assert.equal(
    err3.model.draft,
    'prefix [mention:{"fileLineRange":{"absoluteUri":"file:///home/me/fallback.md","startLine":5,"endLine":5}}]'
  );
  assert.equal(err3.model.draft.includes('@/home/me/fallback.md'), false);
});

test('workspace tree quotes directory vs file capsules and current() invalidates on directory/file swap', () => {
  const f = makeMenuContext();
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const { model } = mentionComposerFixture(view, '');

  const pane = fixtureEl(f.body, 'aside', { 'data-aux-pane-open': 'true' });
  const tree = fixtureEl(pane, 'div', { role: 'tree' });
  const row = fixtureEl(tree, 'div', { role: 'treeitem' });

  // Mock Vbd entry: fileType 2 -> directory, fileType 1 -> file
  const entry = { uri: 'file:///d%3A/AGENT/src/runtime', fileType: 2 };
  const vbd = { memoizedProps: { entry } };
  row.__reactFiber$test = commitDeep(row, { type: 'div', stateNode: row, memoizedProps: {}, return: vbd }, vbd);
  pick(openMenu(f, row), 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[0].payload), {
    directory: { absoluteUri: 'file:///d:/AGENT/src/runtime' },
  });

  // Stale menu check when entry flips between directory and file with same URI
  const staleMenu = openMenu(f, row);
  entry.fileType = 1;
  pick(staleMenu, 'Quote to Input');
  assert.equal(model.nodes.length, 1, 'stale menu must abort when isDirectory changes');

  pick(openMenu(f, row), 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[1].payload), {
    file: { absoluteUri: 'file:///d:/AGENT/src/runtime' },
  });

  // Legacy node { type: 'folder' | 'directory' | 'file' }
  const node = { type: 'folder', path: '/workspace/docs' };
  vbd.memoizedProps = { node };
  pick(openMenu(f, row), 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[2].payload), {
    directory: { absoluteUri: 'file:///workspace/docs' },
  });
});

test('uploaded data: images resolve committed Fiber mediaItem.uri into file pills; block detached roots, cross-message leaks, getters, and container escapes', () => {
  const f = makeMenuContext();
  const view = fixtureEl(f.body, 'div', { 'data-testid': 'conversation-view' });
  const { model } = mentionComposerFixture(view, '');
  const scroll = fixtureEl(view, 'div', { 'data-testid': 'user-message-media-scroll' });
  const thumbWrap = fixtureEl(scroll, 'div', {});
  const thumbBtn = fixtureEl(thumbWrap, 'button', { type: 'button' });
  const img = fixtureEl(thumbBtn, 'img', { alt: 'User uploaded media 1' });
  Object.assign(img, { src: 'data:image/png;base64,QUJD', alt: 'User uploaded media 1', naturalWidth: 64, naturalHeight: 64, complete: true });

  // Build 6-layer Fiber up to Hhd with memoizedProps.mediaItem
  const hhd = {
    memoizedProps: {
      mediaItem: {
        $typeName: 'exa.codeium_common_pb.Media',
        mimeType: 'image/png',
        description: 'image.png',
        uri: 'C:/Users/Alice/.user_uploaded/media_1234.png',
      },
    },
  };
  const btnFiber = { type: 'button', stateNode: thumbBtn, memoizedProps: {}, return: { memoizedProps: {}, return: { memoizedProps: {}, return: hhd } } };
  const imgFiber = { type: 'img', stateNode: img, memoizedProps: {}, return: { memoizedProps: {}, return: btnFiber } };
  const scrollFiber = { type: 'div', stateNode: scroll, memoizedProps: {}, return: { memoizedProps: {}, return: null } };
  hhd.return = scrollFiber;
  img.__reactFiber$test = commitDeep(img, imgFiber, scrollFiber.return);

  const menu = openMenu(f, img);
  const head = menu.children[0];
  assert.equal(head.children[0].textContent, 'media_1234.png');
  assert.equal(head.children[1].textContent, 'C:\\Users\\Alice\\.user_uploaded');
  pick(menu, 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[0].payload), {
    file: { absoluteUri: 'file:///C:/Users/Alice/.user_uploaded/media_1234.png' },
  });
  assert.doesNotMatch(model.draft, /QUJD|base64/);

  // Uncommitted alternate / ambiguous root must NOT resolve mediaItem.uri (falls back to text label)
  imgFiber.alternate.return = deepRoot(320, true).top; // both committed -> ambiguous -> null
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);
  assert.ok(model.draft.endsWith('[Image 1: User uploaded media 1]'));

  // Fiber without alternate attached to a non-current HostRoot (or mismatched stateNode / broken child link) must be rejected
  delete imgFiber.alternate;
  scrollFiber.return.return = deepRoot(4, false).top;
  img.__reactFiber$test = imgFiber;
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  imgFiber.stateNode = thumbBtn; // wrong stateNode without alternate
  scrollFiber.return.return = deepRoot(4, true).top;
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  imgFiber.stateNode = img;
  const brokenParent = { memoizedProps: {}, child: { sibling: null }, return: deepRoot(4, true).top };
  scrollFiber.return.return = brokenParent;
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  // Boundary stop: mediaItem sitting on or above user-message-media-scroll / non-ancestor DOM node must NOT be read
  scrollFiber.return.return = deepRoot(4, true).top;
  delete hhd.memoizedProps.mediaItem;
  scrollFiber.memoizedProps = { mediaItem: { uri: 'C:/Users/Alice/.user_uploaded/escaped.png' } };
  scrollFiber.return.memoizedProps = { mediaItem: { uri: 'C:/Users/Alice/.user_uploaded/escaped2.png' } };
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  const otherThumb = fixtureEl(scroll, 'button', { type: 'button' });
  const nonAncestorFiber = { type: 'button', stateNode: otherThumb, memoizedProps: { mediaItem: { uri: 'C:/Users/Alice/.user_uploaded/other_thumb.png' } } };
  img.__reactFiber$test = { type: 'img', stateNode: img, memoizedProps: {}, return: nonAncestorFiber };
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  // Getter trap on mediaItem must never be invoked
  img.__reactFiber$test = imgFiber;
  let getterCalled = 0;
  Object.defineProperty(hhd.memoizedProps, 'mediaItem', {
    get() { getterCalled++; return { uri: 'C:/Users/Alice/.user_uploaded/secret.png' }; },
    configurable: true,
  });
  pick(openMenu(f, img), 'Quote to Input');
  assert.equal(getterCalled, 0);
  assert.equal(model.nodes.length, 1);

  // Cross-message isolation: agent-response data: image outside user-message-media-scroll must NOT borrow mediaItem.uri
  const response = fixtureEl(view, 'div', { 'data-testid': 'agent-response' });
  const respImg = fixtureEl(response, 'img', { alt: 'Agent img' });
  Object.assign(respImg, { src: 'data:image/png;base64,QUJD', naturalWidth: 32, naturalHeight: 32, complete: true });
  respImg.__reactFiber$test = {
    type: 'img',
    stateNode: respImg,
    memoizedProps: {},
    return: { memoizedProps: { mediaItem: { uri: 'C:/Users/Alice/.user_uploaded/borrowed.png' } } },
  };
  pick(openMenu(f, respImg), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  // Beyond 12 Fiber layers or above [data-testid="conversation-view"] inside user-message-media-scroll must NOT be read
  const deepBtn = fixtureEl(scroll, 'button', { type: 'button' });
  const deepImg = fixtureEl(deepBtn, 'img', { alt: 'Deep' });
  Object.assign(deepImg, { src: 'data:image/png;base64,QUJD', naturalWidth: 32, naturalHeight: 32, complete: true });
  let deepChain = { memoizedProps: { media: { uri: 'C:/Users/Alice/.user_uploaded/too_deep.png' } } };
  for (let i = 0; i < 12; i++) deepChain = { memoizedProps: {}, return: deepChain };
  deepImg.__reactFiber$test = { type: 'img', stateNode: deepImg, memoizedProps: {}, return: deepChain };
  pick(openMenu(f, deepImg), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  const viewBoundaryFiber = { type: 'div', stateNode: view, memoizedProps: { mediaItem: { uri: 'C:/Users/Alice/.user_uploaded/view_escape.png' } } };
  deepImg.__reactFiber$test = { type: 'img', stateNode: deepImg, memoizedProps: {}, return: viewBoundaryFiber };
  pick(openMenu(f, deepImg), 'Quote to Input');
  assert.equal(model.nodes.length, 1);

  // Non-DOM stateNode with a getter trap on nodeType must never have its getter invoked
  const evilStateNode = {};
  Object.defineProperty(evilStateNode, 'nodeType', { get() { getterCalled++; return 1; } });
  deepImg.__reactFiber$test = {
    type: 'img',
    stateNode: deepImg,
    memoizedProps: {},
    return: { stateNode: evilStateNode, memoizedProps: {} },
  };
  pick(openMenu(f, deepImg), 'Quote to Input');
  assert.equal(getterCalled, 0);

  // External https:// image without local path generates { link: { url } } stripping credentials/query/hash
  const extImg = fixtureEl(response, 'img', { alt: 'Remote' });
  Object.assign(extImg, { src: 'https://user:pass@images.test/dir/photo.jpg?token=SECRET#frag', naturalWidth: 40, naturalHeight: 40, complete: true });
  pick(openMenu(f, extImg), 'Quote to Input');
  assert.deepEqual(JSON.parse(model.nodes[1].payload), {
    link: { url: 'https://images.test/dir/photo.jpg' },
  });
  assert.doesNotMatch(model.nodes[1].payload, /user|pass|SECRET|frag/);

  // Overlong https:// (> 2048 chars) falls back to plain text label instead of link pill
  extImg.src = 'https://images.test/' + 'a'.repeat(2040) + '.png';
  pick(openMenu(f, extImg), 'Quote to Input');
  assert.equal(model.nodes.length, 2);
  assert.ok(model.draft.includes('[Image '));
});

test('conversation rename joins native keyboard order, closes the menu and ignores stale or file items', () => {
  const body = element('body'), messages = [], handlers = {};
  let active = crypto.randomUUID();
  const context = vm.createContext({
    document: { body, createElement: element, createElementNS: (_, tag) => element(tag), querySelectorAll: sel => body.querySelectorAll(sel),
      getElementById: id => body.querySelectorAll('[role="menu"]').find(menu => menu.id === id) },
    window: { addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener(type) { delete handlers[type]; } },
    location: { href: 'https://localhost/' }, crypto,
    KeyboardEvent: class { constructor(type, options) { Object.assign(this, options, { type }); } },
    __agCsSidecarCore: require('../src/sidecar-core.js'),
  });
  const factory = require('../src/runtime/chat-actions.js');
  const cfg = { smartRenameMenu: true };
  const api = vm.runInContext('(' + factory.toString() + ')', context)({
    cfg, getStudioCommandFrame: () => ({ frame, slot, win: frame.contentWindow, src: frame.getAttribute('src'),
      origin: 'plugin://agy-claude-studio--studio' }),
    resolveActiveConversationIdForHost: () => active,
    getLang: () => 'en', uiText: () => ({ smartRenameMenuLabel: 'AI Rename', smartRenameRunning: 'Working',
      smartRenameFailed: 'Failed', smartRenameOpen: 'Open Studio' }),
    setTimeout: () => 1, clearTimeout() {},
  });
  const slot = fixtureEl(body, 'div', { 'data-testid': 'sidecar-iframe-slot', 'data-sidecar-id': 'agy-claude-studio/studio',
    'data-sidecar-url': 'plugin://agy-claude-studio--studio/' });
  const frame = fixtureEl(slot, 'iframe', { src: 'plugin://agy-claude-studio--studio/' });
  frame.contentWindow = { postMessage: msg => messages.push(msg) };
  frame.removeEventListener = () => {};
  const menu = fixtureEl(body, 'div', { role: 'menu' });
  menu.id = 'popup';
  menu.removeEventListener = (type, listener) => {
    if (menu.handlers[type] === listener) delete menu.handlers[type];
  };
  const native = fixtureEl(menu, 'button', { role: 'menuitem' });
  native.className = 'agy-overlay-item focus:bg-secondary';
  native.textContent = '会話名を変更';
  native.after = node => {
    menu.children.splice(menu.children.indexOf(native) + 1, 0, node);
    node.parentElement = menu;
  };
  const next = fixtureEl(menu, 'div', { role: 'menuitem' });
  const closed = [];
  menu.dispatchEvent = ev => closed.push(ev.key);
  function trigger() {
    const row = fixtureEl(body, 'div', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': crypto.randomUUID() });
    const btn = fixtureEl(row, 'button', { 'data-testid': 'conversation-kebab', 'aria-haspopup': 'menu',
      'aria-controls': 'popup', 'aria-expanded': 'true' });
    btn.id = crypto.randomUUID();
    btn.matches = sel => matchesSelector(btn, sel);
    return btn;
  }
  const a = trigger(), b = trigger();
  const item = () => menu.children.find(el => String(el.className || '').includes('ag-cs-smart-rename-item'));
  menu.setAttribute('aria-labelledby', a.id);
  api.syncSmartRenameMenu();
  const old = item();
  assert.ok(old);
  native.setAttribute('data-highlighted', '');
  const key = (target, key) => menu.handlers.keydown({ ...eventFor(target), key });
  key(native, 'ArrowDown');
  assert.equal(old.focused, true);
  old.handlers.focus();
  assert.equal(old.hasAttribute('data-ag-cs-smart-rename-active'), true);
  assert.equal(menu.hasAttribute('data-ag-cs-smart-rename-current'), true);
  assert.equal(old.hasAttribute('data-highlighted'), false);
  assert.equal(native.hasAttribute('data-highlighted'), true);
  key(old, 'ArrowDown');
  assert.equal(next.focused, true);
  key(old, 'Home');
  assert.equal(native.focused, true);
  key(old, 'End');
  assert.equal(next.focused, true);
  a.setAttribute('aria-expanded', 'false');
  menu.setAttribute('aria-labelledby', b.id);
  native.setAttribute('data-testid', 'conversation-rename-menu-item');
  native.textContent = '宿主更换了文案';
  old.handlers.click(eventFor(old));
  assert.equal(messages.length, 0, 'old item must already be inert before the observer runs');
  api.syncSmartRenameMenu();
  assert.notEqual(item(), old);
  key(item(), ' ');
  assert.equal(messages[0].conversationId, b.parentElement.getAttribute('data-cascade-id'));
  assert.deepEqual(closed, ['Escape']);
  assert.equal(b.focused, true);
  const reply = result => handlers.message({ source: frame.contentWindow, origin: 'plugin://agy-claude-studio--studio',
    data: { ...messages.at(-1), type: 'ag-cs:rename-result', result } });
  const toast = () => body.children.find(el => el.className?.includes('ag-cs-smart-rename-toast'));
  reply({ ready: true });
  assert.equal(toast().textContent, 'Working');
  active = crypto.randomUUID();
  reply({ confirm: 'confirm-' + crypto.randomUUID() });
  assert.equal(messages.length, 2, 'switching prevents a write acknowledgement');
  assert.equal(toast(), undefined);
  key(item(), ' ');
  reply({ ready: true });
  reply({ ok: false, reason: 'canceled' });
  assert.equal(toast(), undefined);
  key(item(), ' ');
  handlers.pagehide();
  assert.equal(toast(), undefined);
  assert.equal(handlers.message, undefined);
  menu.setAttribute('aria-labelledby', 'file-menu-trigger');
  native.textContent = 'Rename';
  api.syncSmartRenameMenu();
  assert.equal(item(), undefined);
  assert.equal(menu.handlers.keydown, undefined);
  assert.equal(menu.hasAttribute('data-ag-cs-smart-rename-current'), false);
  cfg.smartRenameMenu = false;
  api.teardownSmartRename();
});
