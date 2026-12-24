import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = name => fs.readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const CLICK = { isTrusted: true, button: 0 };

function fixture({ withDivider = false, browserPaneAvailable = true, browserPaneResult = true } = {}) {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const externalOpens = [];
  const browserOpens = [];
  sandbox.electronNative = {
    openExternal(url) { externalOpens.push(url); },
  };
  sandbox.window.electronNative = sandbox.electronNative;

  const doc = sandbox.document;
  const ctx = vm.createContext(sandbox);
  const cfg = {
    sidebarPolish: true, sidebarEmptyCollapse: true, sidebarExtensionsSection: true,
    pinRightPane: 'off', toolbarPluginPin: false, language: 'zh-CN',
  };
  const schedule = [];
  const r = {
    cfg, getLang: () => cfg.language, normalizeCascadeId: s => s || '',
    foregroundConversationId: () => '',
    scheduleSync: () => schedule.push(1), findVisibleConversationView: () => null,
  };
  vm.runInContext(read('sidecar-core.js'), ctx);
  for (const name of ['runtime/dock.js', 'runtime/left-sidebar.js', 'runtime/chat-actions.js']) {
    sandbox.module = { exports: {} };
    vm.runInContext(read(name), ctx);
    Object.assign(r, sandbox.module.exports(r));
  }
  sandbox.module = { exports: {} };
  vm.runInContext(read('ui-runtime.js'), ctx);
  const sweep = sandbox.module.exports.clearRuntimeDom;

  function el(tag, parent, attrs = {}, text = '') {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') n.className = v;
      else n.setAttribute(k, v);
    }
    n.textContent = text;
    parent?.appendChild(n);
    return n;
  }
  const tid = t => ({ 'data-testid': t });
  const root = el('div', body, { id: 'root' });
  const split = el('div', root, tid('sidebar-split'));
  const left = el('div', split);
  const main = el('main', split);

  const nav = el('div', left);
  const newChat = el('button', nav, tid('new-conversation-button'));
  el('button', nav, tid('automations-button'));
  el('button', nav, tid('plugins-button'));
  const divider = withDivider ? el('div', left, { className: 'mt-3 h-px shrink-0' }) : null;
  const projects = el('div', left);
  const heading = el('div', projects, tid('section-header'));
  el('h2', heading, {}, 'Projects');

  function folder(name, parent = projects) {
    const group = el('div', parent);
    const header = el('button', group, { ...tid('project-header'), 'aria-expanded': 'true' }, name);
    const list = el('div', group);
    return { group, header, list };
  }
  const a = folder('Alpha'), b = folder('Beta'), c = folder('Gamma'), d = folder('Outside', main);
  const row = el('div', a.list, { ...tid('conversation-row-sidebar'), 'data-selected': 'true' }, 'No conversations yet');
  b.list.textContent = '还没有对话';
  c.list.textContent = 'No conversations yet';
  d.list.textContent = 'No conversations yet';

  root.__reactContainer$test = {
    current: {
      memoizedProps: {
        value: {
          isBrowserPaneAvailable: browserPaneAvailable,
          openUrlInBrowserPane: (url) => {
            browserOpens.push(url);
            return browserPaneResult;
          },
        },
      },
    },
  };

  const section = () => left.querySelector('.ag-cs-sidebar-extensions');
  const chatBtn = () => section()?.querySelector('.ag-cs-chat-nav-btn');
  const sync = () => r.syncLeftSidebar();
  const click = (target, extra = {}) => target.dispatch('click', { ...CLICK, ...extra });
  const folderClick = (target, extra = {}) => r.onEmptyProjectClick({
    ...CLICK, target, preventDefault() {}, stopPropagation() {}, ...extra,
  });

  return {
    sandbox, body, cfg, r, el, tid, root, left, main, nav, divider, newChat, projects, heading,
    a, b, c, d, row, section, chatBtn, click, folderClick, browserOpens, externalOpens,
    schedule, sweep, sync,
  };
}

test('tree and collapse operate independently on isolated native folders; sweep restores original nodes', () => {
  const f = fixture();
  const { a, b, c, d, row, cfg, sync, folderClick } = f;
  const hostKids = [...f.left.children];
  sync(); sync();
  assert.equal(a.header.getAttribute('data-ag-cs-project-active'), '1');
  assert.equal(row.getAttribute('data-ag-cs-tree-row'), '1');
  assert.equal(a.list.hasAttribute('data-ag-cs-empty-placeholder'), false, 'a conversation can be named like the placeholder');
  for (const folder of [b, c]) assert.equal(folder.list.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');
  assert.equal(d.list.hasAttribute('data-ag-cs-empty-placeholder'), false);
  assert.equal(folderClick(b.header), true);
  sync();
  assert.equal(b.list.getAttribute('data-ag-cs-empty-placeholder'), 'shown');
  assert.equal(c.list.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');
  assert.equal(folderClick(b.header), true);
  assert.equal(b.header.getAttribute('data-ag-cs-empty-project'), 'collapsed');
  assert.equal(folderClick(a.header), false);
  row.removeAttribute('data-selected');
  sync();
  assert.equal(a.header.hasAttribute('data-ag-cs-project-active'), false);
  row.setAttribute('aria-current', 'page');
  cfg.sidebarEmptyCollapse = false;
  sync();
  assert.equal(b.list.hasAttribute('data-ag-cs-empty-placeholder'), false);
  assert.equal(folderClick(b.header), false);
  assert.equal(a.header.getAttribute('data-ag-cs-project-active'), '1');
  cfg.sidebarEmptyCollapse = true;
  cfg.sidebarPolish = false;
  sync();
  assert.equal(row.hasAttribute('data-ag-cs-tree-row'), false);
  assert.equal(a.header.hasAttribute('data-ag-cs-project-active'), false);
  assert.equal(b.list.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');
  cfg.sidebarPolish = true; sync();
  f.sweep();
  assert.deepEqual(f.left.children, hostKids);
  assert.equal(row.parentElement, a.list);
  assert.equal(b.list.parentElement, b.group);
  for (const [node, attr] of [[row, 'tree-row'], [a.header, 'project-active'], [b.header, 'empty-project'], [b.list, 'empty-placeholder']]) {
    assert.equal(node.hasAttribute('data-ag-cs-' + attr), false);
  }
});

test('ambiguous tree/slot, non-disclosures, stale, untrusted and modified header clicks leave host behavior alone', () => {
  const f = fixture();
  f.b.header.removeAttribute('aria-expanded');
  f.el('button', f.c.list, {}, 'More');
  f.sync();
  assert.equal(f.b.list.hasAttribute('data-ag-cs-empty-placeholder'), false);
  assert.equal(f.c.list.hasAttribute('data-ag-cs-empty-placeholder'), false);
  f.b.header.setAttribute('aria-expanded', 'true'); f.sync();
  for (const extra of [{ isTrusted: false }, { altKey: true }, { button: 2 }, { defaultPrevented: true }]) {
    assert.equal(f.folderClick(f.b.header, extra), false);
  }
  f.b.header.setAttribute('aria-haspopup', 'menu');
  assert.equal(f.folderClick(f.b.header), false);
  f.b.header.removeAttribute('aria-haspopup');
  f.b.list.textContent = 'Loading…';
  assert.equal(f.folderClick(f.b.header), false);
  f.el('button', f.a.list, f.tid('project-header'), 'Nested project');
  f.heading.querySelector('h2').textContent = 'History';
  f.sync();
  assert.equal(f.a.header.hasAttribute('data-ag-cs-project-active'), false);
  assert.equal(f.row.hasAttribute('data-ag-cs-tree-row'), false);
  assert.equal(f.section(), null);
  f.heading.querySelector('h2').textContent = 'Projects';
  f.left.appendChild(f.nav); f.sync();
  assert.equal(f.section(), null, 'navigation after Projects is not a valid mount point');
});

test('Chat sidebar entry mounts before hairline divider, opens & maximizes native browser pane, toggles back on second click, and cleans up', async () => {
  const f = fixture({ withDivider: true });
  const auxSplit = f.el('div', f.main, f.tid('aux-pane-split'));
  const auxHost = f.el('div', auxSplit, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  const strip = f.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__1' });
  let maxClicks = 0;
  const maxBtn = f.el('button', auxHost, f.tid('toggle-maximize-pane'));
  maxBtn.click = () => {
    maxClicks += 1;
    const overlaid = auxHost.getAttribute('data-split-overlaid') === 'true';
    auxHost.setAttribute('data-split-overlaid', overlaid ? 'false' : 'true');
  };

  f.sync(); f.sync();
  const sec = f.section();
  const btn = f.chatBtn();
  assert.ok(sec && btn && strip);
  assert.deepEqual(f.left.children, [f.nav, sec, f.divider, f.projects], 'inserts above hairline divider as native nav row');
  assert.equal(btn.querySelector('.ag-cs-chat-nav-label').textContent, 'Chat');
  assert.equal(f.r.isOwnPluginNode(btn), true);
  assert.equal(f.r.isOwnPluginNode(f.a.header), false);

  // Untrusted or modified click does nothing
  f.click(btn, { isTrusted: false });
  f.click(btn, { metaKey: true });
  assert.deepEqual(f.browserOpens, []);
  assert.deepEqual(f.externalOpens, []);

  // Trusted click calls native openUrlInBrowserPane and auto-clicks toggle-maximize-pane
  f.click(btn);
  assert.deepEqual(f.browserOpens, ['https://gemini.google.com/app']);
  assert.deepEqual(f.externalOpens, []);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(maxClicks, 1, 'auto-maximizes native browser pane once');
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');
  f.sync();
  assert.equal(btn.getAttribute('aria-current'), 'page');

  // Clicking Chat again while already maximized on native browser toggles back cleanly
  f.click(btn);
  assert.equal(maxClicks, 2, 'second click unmaximizes native browser pane');
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false');
  assert.equal(f.browserOpens.length, 1, 'toggle-back does not reopen URL');
  f.sync();
  assert.equal(btn.hasAttribute('aria-current'), false);

  // Turning feature off removes sidebar entry cleanly
  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  assert.equal(f.section(), null);
  assert.equal(f.b.list.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');

  // Re-enabling remounts cleanly; sweep removes plugin node
  f.cfg.sidebarExtensionsSection = true;
  f.sync();
  assert.ok(f.chatBtn());
  f.sweep();
  assert.equal(f.section(), null);
  assert.deepEqual(f.left.children, [f.nav, f.divider, f.projects]);
});

test('Chat falls back to openExternal when native browser pane is unavailable or returns false', () => {
  const fUnavailable = fixture({ browserPaneAvailable: false });
  fUnavailable.sync();
  fUnavailable.click(fUnavailable.chatBtn());
  assert.deepEqual(fUnavailable.browserOpens, []);
  assert.deepEqual(fUnavailable.externalOpens, ['https://gemini.google.com/app']);

  const fReturnedFalse = fixture({ browserPaneAvailable: true, browserPaneResult: false });
  fReturnedFalse.sync();
  fReturnedFalse.click(fReturnedFalse.chatBtn());
  assert.deepEqual(fReturnedFalse.browserOpens, ['https://gemini.google.com/app']);
  assert.deepEqual(fReturnedFalse.externalOpens, ['https://gemini.google.com/app']);
});

test('Chat reuses existing gemini.google.com browser tab, distinguishes non-Chat browser tabs, and exits cleanly', async () => {
  const f = fixture({ withDivider: true });
  const auxSplit = f.el('div', f.main, f.tid('aux-pane-split'));
  const auxHost = f.el('div', auxSplit, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  const strip = f.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__other' });
  const urlInput = f.el('input', auxHost, { 'data-testid': 'browser-url-input', value: 'https://github.com/' });
  urlInput.value = 'https://github.com/';

  let geminiTabClicks = 0;
  const geminiTabBtn = f.el('button', strip, { 'data-tab-id': 'browser__gemini_1' });
  geminiTabBtn.__reactFiber$1 = {
    memoizedProps: {
      tab: {
        id: 'browser__gemini_1',
        content: {
          customView: {
            serializedInputs: JSON.stringify({
              tabId: 'browser__gemini_1',
              entryUrl: 'https://gemini.google.com/app',
            }),
          },
        },
      },
    },
  };
  geminiTabBtn.click = () => {
    geminiTabClicks += 1;
    strip.setAttribute('data-active-tab-id', 'browser__gemini_1');
    urlInput.value = 'https://gemini.google.com/app';
  };

  const otherTabBtn = f.el('button', strip, { 'data-tab-id': 'browser__other' });
  otherTabBtn.__reactFiber$1 = {
    memoizedProps: {
      tab: {
        id: 'browser__other',
        content: {
          customView: {
            serializedInputs: JSON.stringify({
              tabId: 'browser__other',
              entryUrl: 'https://github.com/',
            }),
          },
        },
      },
    },
  };

  let maxClicks = 0;
  const maxBtn = f.el('button', auxHost, f.tid('toggle-maximize-pane'));
  maxBtn.click = () => {
    maxClicks += 1;
    const overlaid = auxHost.getAttribute('data-split-overlaid') === 'true';
    auxHost.setAttribute('data-split-overlaid', overlaid ? 'false' : 'true');
  };

  let auxToggleClicks = 0;
  const auxToggleBtn = f.el('button', auxHost, f.tid('toggle-aux-sidebar'));
  auxToggleBtn.click = () => {
    auxToggleClicks += 1;
    const isOpen = auxHost.getAttribute('data-aux-pane-open') === 'true';
    auxHost.setAttribute('data-aux-pane-open', isOpen ? 'false' : 'true');
  };

  let leftOpen = true;
  let leftToggleClicks = 0;
  const leftToggleBtn = f.el('button', f.root, { ...f.tid('sidebar-toggle'), 'aria-expanded': 'true' });
  leftToggleBtn.click = () => {
    leftToggleClicks += 1;
    leftOpen = !leftOpen;
    leftToggleBtn.setAttribute('aria-expanded', leftOpen ? 'true' : 'false');
    f.left.style.width = leftOpen ? '281px' : '0px';
  };

  // Non-Chat maximized browser tab must NOT activate Chat indicator
  auxHost.setAttribute('data-split-overlaid', 'true');
  f.sync();
  const chatBtn = f.chatBtn();
  assert.equal(f.r.isChatBrowserActive(), false, 'github.com browser tab is not Chat browser');
  assert.equal(chatBtn.hasAttribute('aria-current'), false, 'Chat nav button is not highlighted for non-Gemini browser');

  // Clicking Chat reuses existing Gemini tab without calling openUrlInBrowserPane again and collapses left sidebar
  auxHost.setAttribute('data-split-overlaid', 'false');
  f.click(chatBtn);
  assert.equal(f.browserOpens.length, 0, 'does not spawn a duplicate Gemini browser tab');
  assert.equal(geminiTabClicks, 1, 'activates existing Gemini browser tab');
  assert.equal(leftToggleClicks, 1, 'collapses left sidebar via native sidebar-toggle on enter');
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(maxClicks, 1, 'auto-maximizes reused Gemini tab');
  f.sync();
  assert.equal(f.r.isChatBrowserActive(), true);
  assert.equal(chatBtn.getAttribute('aria-current'), 'page');

  // Exiting Chat mode unmaximizes, restores left sidebar, and closes the aux pane back to conversation
  assert.equal(f.r.exitChatMode(), true);
  assert.equal(maxClicks, 2);
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false');
  assert.equal(leftToggleClicks, 2, 'restores left sidebar on exit when collapsed by Chat mode');
  assert.equal(leftOpen, true);
  await new Promise(r => setTimeout(r, 110));
  assert.equal(auxToggleClicks, 1, 'collapses aux pane back to conversation after unmaximize');
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'false');

  // If user manually re-opens left sidebar while in Chat mode, exiting does NOT re-collapse it
  f.click(chatBtn);
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 20));
  leftToggleBtn.click(); // user manually re-opens left sidebar
  assert.equal(leftOpen, true);
  const clicksBeforeExit = leftToggleClicks;
  assert.equal(f.r.exitChatMode(), true);
  assert.equal(leftToggleClicks, clicksBeforeExit, 'does not toggle left sidebar when user already reopened it');
  assert.equal(leftOpen, true);
});

test('TanStack Virtual flat list tags project rows and active header, excludes standalone section, and clears on sweep', () => {
  const f = fixture();
  const listWrap = f.el('div', f.left, f.tid('conversation-list-sidebar'));
  const vList = f.el('div', listWrap);
  const standaloneRow = f.el('div', vList, {
    ...f.tid('conversation-row-sidebar'),
    style: 'position: absolute; transform: translateY(200px)',
  }, 'Standalone Chat');
  const convSec = f.el('div', vList, {
    ...f.tid('section-header'),
    style: 'position: absolute; transform: translateY(160px)',
  });
  f.el('h2', convSec, {}, 'Conversations');
  const p2Wrap = f.el('div', vList, { style: 'position: absolute; transform: translateY(120px)' });
  const p2Hdr = f.el('button', p2Wrap, { ...f.tid('project-header'), 'aria-expanded': 'false' }, 'Collapsed Proj');
  const p1Row2 = f.el('div', vList, {
    ...f.tid('conversation-row-sidebar'),
    'data-selected': 'true',
    style: 'position: absolute; transform: translateY(80px)',
  }, 'Chat 2');
  const p1Row1 = f.el('div', vList, {
    ...f.tid('conversation-row-sidebar'),
    style: 'position: absolute; transform: translateY(40px)',
  }, 'Chat 1');
  const p1Wrap = f.el('div', vList, { style: 'position: absolute; transform: translateY(20px)' });
  const p1Hdr = f.el('button', p1Wrap, { ...f.tid('project-header'), 'aria-expanded': 'true' }, 'agy-claude-style');
  const projSec = f.el('div', vList, {
    ...f.tid('section-header'),
    style: 'position: sticky; top: 0px',
  });
  f.el('h2', projSec, {}, 'Projects');
  vList.insertBefore(projSec, vList.firstChild);

  f.sync();
  assert.equal(p1Row1.getAttribute('data-ag-cs-tree-row'), '1');
  assert.equal(p1Row2.getAttribute('data-ag-cs-tree-row'), '1');
  assert.equal(p1Hdr.getAttribute('data-ag-cs-project-active'), '1');
  assert.equal(p2Hdr.getAttribute('data-ag-cs-project-active'), null);
  assert.equal(standaloneRow.getAttribute('data-ag-cs-tree-row'), null);

  f.sweep();
  assert.equal(p1Row1.getAttribute('data-ag-cs-tree-row'), null);
  assert.equal(p1Row2.getAttribute('data-ag-cs-tree-row'), null);
  assert.equal(p1Hdr.getAttribute('data-ag-cs-project-active'), null);
});

test('TanStack Virtual flat list collapses empty project placeholders (up to 6 nested wrappers), toggles on click, and ignores stale DOM on shift', () => {
  const f = fixture();
  f.cfg.sidebarPolish = false;
  const listWrap = f.el('div', f.left, f.tid('conversation-list-sidebar'));
  const vList = f.el('div', listWrap);

  const e1Wrap = f.el('div', vList, {
    'data-index': '0',
    'data-sidebar-section-drop-id': 'group-1',
    style: 'position: absolute; transform: translateY(20px)',
  });
  const e1Hdr = f.el('button', e1Wrap, { ...f.tid('project-header'), 'aria-expanded': 'true' }, 'Empty One');

  const e1Placeholder = f.el('div', vList, {
    'data-index': '1',
    'data-sidebar-section-drop-id': 'group-1',
    style: 'position: absolute; transform: translateY(50px)',
  });
  let leaf = e1Placeholder;
  for (const tag of ['div', 'div', 'div', 'span', 'p', 'span']) leaf = f.el(tag, leaf);
  leaf.textContent = '还没有对话';

  const e2Wrap = f.el('div', vList, {
    'data-index': '2',
    'data-sidebar-section-drop-id': 'group-2',
    style: 'position: absolute; transform: translateY(90px)',
  });
  const e2Hdr = f.el('button', e2Wrap, { ...f.tid('project-header'), 'aria-expanded': 'true' }, 'Empty Mismatch');
  const mismatchedPlaceholder = f.el('div', vList, {
    'data-index': '3',
    'data-sidebar-section-drop-id': 'other-group',
    style: 'position: absolute; transform: translateY(120px)',
  }, 'No conversations yet');

  const e3Wrap = f.el('div', vList, {
    'data-index': '4',
    style: 'position: absolute; transform: translateY(150px)',
  });
  const e3Hdr = f.el('button', e3Wrap, { ...f.tid('project-header'), 'aria-expanded': 'false' }, 'Collapsed Empty');
  const e3Placeholder = f.el('div', vList, {
    'data-index': '5',
    style: 'position: absolute; transform: translateY(180px)',
  }, 'No conversations yet');

  f.sync();
  assert.equal(e1Hdr.getAttribute('data-ag-cs-empty-project'), 'collapsed');
  assert.equal(e1Placeholder.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');
  assert.equal(e2Hdr.hasAttribute('data-ag-cs-empty-project'), false);
  assert.equal(mismatchedPlaceholder.hasAttribute('data-ag-cs-empty-placeholder'), false);
  assert.equal(e3Hdr.hasAttribute('data-ag-cs-empty-project'), false);
  assert.equal(e3Placeholder.hasAttribute('data-ag-cs-empty-placeholder'), false);

  assert.equal(f.folderClick(e1Hdr), true);
  assert.equal(e1Hdr.getAttribute('data-ag-cs-empty-project'), 'expanded');
  assert.equal(e1Placeholder.getAttribute('data-ag-cs-empty-placeholder'), 'shown');
  f.sync();
  assert.equal(e1Hdr.getAttribute('data-ag-cs-empty-project'), 'expanded');
  assert.equal(e1Placeholder.getAttribute('data-ag-cs-empty-placeholder'), 'shown');

  assert.equal(f.folderClick(e1Hdr), true);
  assert.equal(e1Hdr.getAttribute('data-ag-cs-empty-project'), 'collapsed');
  assert.equal(e1Placeholder.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');

  f.el('div', vList, {
    ...f.tid('conversation-row-sidebar'),
    style: 'position: absolute; transform: translateY(35px)',
  }, 'New Chat');
  assert.equal(f.folderClick(e1Hdr), false);
  assert.equal(e1Hdr.getAttribute('data-ag-cs-empty-project'), 'collapsed');
  assert.equal(e1Placeholder.getAttribute('data-ag-cs-empty-placeholder'), 'hidden');

  f.sweep();
  assert.equal(e1Hdr.hasAttribute('data-ag-cs-empty-project'), false);
  assert.equal(e1Placeholder.hasAttribute('data-ag-cs-empty-placeholder'), false);
});

test('Chat mode preserves restore state across left sidebar unmount and restores host layout on feature disable or teardown', async () => {
  const f = fixture({ withDivider: true });
  const split = f.left.parentElement;
  const auxSplit = f.el('div', f.main, f.tid('aux-pane-split'));
  const auxHost = f.el('div', auxSplit, { 'data-aux-pane-open': 'false', 'data-split-overlaid': 'false' });
  const strip = f.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__gemini' });
  const urlInput = f.el('input', auxHost, { 'data-testid': 'browser-url-input', value: 'https://gemini.google.com/app' });
  urlInput.value = 'https://gemini.google.com/app';

  const geminiTabBtn = f.el('button', strip, { 'data-tab-id': 'browser__gemini' });
  geminiTabBtn.__reactFiber$1 = {
    memoizedProps: {
      tab: {
        id: 'browser__gemini',
        content: {
          customView: {
            serializedInputs: JSON.stringify({
              tabId: 'browser__gemini',
              entryUrl: 'https://gemini.google.com/app',
            }),
          },
        },
      },
    },
  };
  geminiTabBtn.click = () => {
    strip.setAttribute('data-active-tab-id', 'browser__gemini');
    urlInput.value = 'https://gemini.google.com/app';
  };

  let maxClicks = 0;
  const maxBtn = f.el('button', auxHost, f.tid('toggle-maximize-pane'));
  maxBtn.click = () => {
    maxClicks += 1;
    const overlaid = auxHost.getAttribute('data-split-overlaid') === 'true';
    auxHost.setAttribute('data-split-overlaid', overlaid ? 'false' : 'true');
  };

  let auxToggleClicks = 0;
  const auxToggleBtn = f.el('button', auxHost, f.tid('toggle-aux-sidebar'));
  auxToggleBtn.click = () => {
    auxToggleClicks += 1;
    const isOpen = auxHost.getAttribute('data-aux-pane-open') === 'true';
    auxHost.setAttribute('data-aux-pane-open', isOpen ? 'false' : 'true');
  };

  let leftOpen = true;
  let leftToggleClicks = 0;
  const leftToggleBtn = f.el('button', f.root, { ...f.tid('sidebar-toggle'), 'aria-expanded': 'true' });
  leftToggleBtn.click = () => {
    leftToggleClicks += 1;
    leftOpen = !leftOpen;
    leftToggleBtn.setAttribute('aria-expanded', leftOpen ? 'true' : 'false');
    if (!leftOpen) {
      // Simulate host React completely unmounting left sidebar DOM when collapsed
      f.left.remove();
    } else if (!f.left.parentElement) {
      split.insertBefore(f.left, f.main);
    }
  };

  f.sync();
  const btn = f.chatBtn();
  assert.ok(btn);

  // 1. Entering Chat collapses and unmounts left sidebar; subsequent sync() must NOT wipe restore state or cancel maximize
  f.click(btn);
  assert.equal(leftOpen, false);
  assert.equal(f.left.parentElement, null, 'left sidebar unmounted by host on collapse');
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'true');
  f.sync(); // slot is null now!
  assert.equal(f.section(), null, 'only section DOM is removed when sidebar unmounts');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(maxClicks, 1, 'maximize retry must survive temporary sidebar unmount');
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');

  // Exiting Chat via exitChatMode restores unmounted left sidebar and unmaximizes
  assert.equal(f.r.exitChatMode(), true);
  assert.equal(leftOpen, true, 'exitChatMode restores left sidebar after unmount');
  assert.equal(f.left.parentElement, split);
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false');
  await new Promise(r => setTimeout(r, 110));
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'false');

  // 2. Disabling sidebarExtensionsSection while in Chat mode (even with sidebar unmounted & other sidebar features off) restores layout
  f.cfg.sidebarPolish = false;
  f.cfg.sidebarEmptyCollapse = false;
  f.sync();
  f.click(f.chatBtn());
  assert.equal(leftOpen, false);
  f.sync(); // unmounted -> section is now null
  await new Promise(r => setTimeout(r, 30));
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');

  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  assert.equal(leftOpen, true, 'disabling sidebarExtensionsSection restores left sidebar');
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false', 'disabling sidebarExtensionsSection unmaximizes Chat pane');
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'false', 'disabling sidebarExtensionsSection closes plugin-opened aux pane');
  assert.equal(f.section(), null);

  // 3. Teardown during plugin unload (with runtime.destroyed = true) still restores Chat layout
  f.cfg.sidebarExtensionsSection = true;
  f.sync();
  f.click(f.chatBtn());
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');

  f.r.destroyed = true;
  f.r.teardownLeftSidebar();
  assert.equal(leftOpen, true, 'teardown restores left sidebar even when runtime.destroyed is true');
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false', 'teardown unmaximizes Chat pane even when runtime.destroyed is true');
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'false', 'teardown closes plugin-opened aux pane');

  // 4. Async restoring transition on disable: a subsequent sync tick while disabled must NOT cancel the scheduled 80ms aux-close retry
  f.r.destroyed = false;
  f.cfg.sidebarExtensionsSection = true;
  f.sync();
  f.click(f.chatBtn());
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');
  const origMaxClick = maxBtn.click;
  maxBtn.click = () => {
    origMaxClick();
    // Simulate real Antigravity entering async 'restoring' transition when unmaximizing
    auxSplit.setAttribute('data-split-transition', 'restoring');
  };
  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  maxBtn.click = origMaxClick;
  // Immediately run another sync tick while disabled (simulating scheduleSync next frame)
  f.sync();
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false');
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'true', 'aux pane waits while restoring');
  auxSplit.setAttribute('data-split-transition', '');
  await new Promise(r => setTimeout(r, 120));
  assert.equal(auxHost.getAttribute('data-aux-pane-open'), 'false', 'subsequent disabled sync must not cancel scheduled 80ms aux-close retry');

  // 5. If user manually maximized browser WITHOUT entering Chat via plugin, disable/teardown must NOT touch host layout
  f.r.destroyed = false;
  f.cfg.sidebarExtensionsSection = true;
  f.sync();
  auxHost.setAttribute('data-aux-pane-open', 'true');
  auxHost.setAttribute('data-split-overlaid', 'true');
  const maxBefore = maxClicks;
  const leftBefore = leftToggleClicks;
  const auxBefore = auxToggleClicks;
  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  f.r.teardownLeftSidebar();
  assert.equal(maxClicks, maxBefore, 'must not unmaximize user-initiated browser pane');
  assert.equal(leftToggleClicks, leftBefore, 'must not toggle left sidebar when plugin did not collapse it');
  assert.equal(auxToggleClicks, auxBefore, 'must not close user-opened aux pane');
});

test('Chat resets session flags on native exit and manual left-sidebar reopen so later disable/teardown never pops left sidebar open', async () => {
  const f = fixture({ withDivider: true });
  const auxSplit = f.el('div', f.main, f.tid('aux-pane-split'));
  const auxHost = f.el('div', auxSplit, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  const strip = f.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'browser__gemini' });
  const urlInput = f.el('input', auxHost, { 'data-testid': 'browser-url-input', value: 'https://gemini.google.com/app' });
  urlInput.value = 'https://gemini.google.com/app';

  const geminiTabBtn = f.el('button', strip, { 'data-tab-id': 'browser__gemini' });
  geminiTabBtn.__reactFiber$1 = {
    memoizedProps: {
      tab: {
        id: 'browser__gemini',
        content: {
          customView: {
            serializedInputs: JSON.stringify({
              tabId: 'browser__gemini',
              entryUrl: 'https://gemini.google.com/app',
            }),
          },
        },
      },
    },
  };
  geminiTabBtn.click = () => {
    strip.setAttribute('data-active-tab-id', 'browser__gemini');
    urlInput.value = 'https://gemini.google.com/app';
  };

  let maxClicks = 0;
  const maxBtn = f.el('button', auxHost, f.tid('toggle-maximize-pane'));
  maxBtn.click = () => {
    maxClicks += 1;
    const overlaid = auxHost.getAttribute('data-split-overlaid') === 'true';
    auxHost.setAttribute('data-split-overlaid', overlaid ? 'false' : 'true');
  };

  let leftOpen = true;
  let leftToggleClicks = 0;
  const leftToggleBtn = f.el('button', f.root, { ...f.tid('sidebar-toggle'), 'aria-expanded': 'true' });
  leftToggleBtn.click = () => {
    leftToggleClicks += 1;
    leftOpen = !leftOpen;
    leftToggleBtn.setAttribute('aria-expanded', leftOpen ? 'true' : 'false');
    f.left.style.width = leftOpen ? '281px' : '0px';
  };

  f.sync();
  // Case 1: Enter Chat -> user natively unmaximizes & closes/leaves Gemini tab -> sync resets session state
  f.click(f.chatBtn());
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 25));
  assert.equal(maxClicks, 1);
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');

  // User exits via host native controls (unmaximizes and switches away to terminal, leaving left sidebar collapsed by choice)
  auxHost.setAttribute('data-split-overlaid', 'false');
  strip.setAttribute('data-active-tab-id', 'terminal__1');
  f.sync();

  const leftClicksBeforeDisable = leftToggleClicks;
  const maxClicksBeforeDisable = maxClicks;
  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  f.r.teardownLeftSidebar();
  assert.equal(leftToggleClicks, leftClicksBeforeDisable, 'must not pop open left sidebar after native Chat exit');
  assert.equal(leftOpen, false);
  assert.equal(maxClicks, maxClicksBeforeDisable);

  // Case 2: Enter Chat -> user manually reopens left sidebar -> sync clears collapsedLeftOnEnter ->
  // user manually collapses left sidebar again -> disabling plugin unmaximizes Chat but keeps left sidebar collapsed
  f.r.destroyed = false;
  f.cfg.sidebarExtensionsSection = true;
  leftToggleBtn.click(); // open left sidebar again
  assert.equal(leftOpen, true);
  f.sync();
  f.click(f.chatBtn());
  assert.equal(leftOpen, false);
  await new Promise(r => setTimeout(r, 25));
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'true');

  leftToggleBtn.click(); // user manually reopens left sidebar
  assert.equal(leftOpen, true);
  f.sync(); // clears collapsedLeftOnEnter
  leftToggleBtn.click(); // user deliberately collapses left sidebar themselves
  assert.equal(leftOpen, false);
  const clicksBeforeDisable2 = leftToggleClicks;
  f.cfg.sidebarExtensionsSection = false;
  f.sync();
  assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false', 'still unmaximizes active Chat pane on disable');
  assert.equal(leftToggleClicks, clicksBeforeDisable2, 'must not reopen user-collapsed left sidebar after collapsedLeftOnEnter was cleared');
  assert.equal(leftOpen, false);
});

test('Chat async opener returning Promise<false> or rejecting does not collapse/maximize terminal and falls back to openExternal', async () => {
  for (const mode of ['resolve_false', 'reject']) {
    const f = fixture({ withDivider: true });
    const auxSplit = f.el('div', f.main, f.tid('aux-pane-split'));
    const auxHost = f.el('div', auxSplit, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
    f.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'terminal__1' });

    let maxClicks = 0;
    const maxBtn = f.el('button', auxHost, f.tid('toggle-maximize-pane'));
    maxBtn.click = () => {
      maxClicks += 1;
      auxHost.setAttribute('data-split-overlaid', 'true');
    };

    let leftOpen = true;
    let leftToggleClicks = 0;
    const leftToggleBtn = f.el('button', f.root, { ...f.tid('sidebar-toggle'), 'aria-expanded': 'true' });
    leftToggleBtn.click = () => {
      leftToggleClicks += 1;
      leftOpen = !leftOpen;
      leftToggleBtn.setAttribute('aria-expanded', leftOpen ? 'true' : 'false');
    };

    f.root.__reactContainer$test.current.memoizedProps.value.openUrlInBrowserPane = (url) => {
      f.browserOpens.push(url);
      return mode === 'resolve_false'
        ? Promise.resolve(false)
        : Promise.reject(new Error('browser pane unavailable'));
    };

    f.sync();
    f.click(f.chatBtn());
    assert.equal(leftToggleClicks, 0, `${mode}: must not eagerly collapse left sidebar while opener Promise is pending`);
    assert.equal(maxClicks, 0, `${mode}: must not eagerly maximize terminal while opener Promise is pending`);

    await new Promise(r => setTimeout(r, 40));
    assert.deepEqual(f.browserOpens, ['https://gemini.google.com/app']);
    assert.deepEqual(f.externalOpens, ['https://gemini.google.com/app'], `${mode}: must fall back to openExternal`);
    assert.equal(leftToggleClicks, 0, `${mode}: must never collapse left sidebar on failed async opener`);
    assert.equal(leftOpen, true);
    assert.equal(maxClicks, 0, `${mode}: must never maximize unrelated terminal tab on failed async opener`);
    assert.equal(auxHost.getAttribute('data-split-overlaid'), 'false');
  }

  // Stale async opener Promise superseded by disabling feature must be ignored cleanly
  const fStale = fixture({ withDivider: true });
  const auxSplit = fStale.el('div', fStale.main, fStale.tid('aux-pane-split'));
  const auxHost = fStale.el('div', auxSplit, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  fStale.el('div', auxHost, { 'data-side-panel-strip': '', 'data-active-tab-id': 'terminal__1' });
  let resolveOpener;
  fStale.root.__reactContainer$test.current.memoizedProps.value.openUrlInBrowserPane = (url) => {
    fStale.browserOpens.push(url);
    return new Promise((resolve) => { resolveOpener = resolve; });
  };
  fStale.sync();
  fStale.click(fStale.chatBtn());
  fStale.cfg.sidebarExtensionsSection = false;
  fStale.sync();
  resolveOpener(false);
  await new Promise(r => setTimeout(r, 25));
  assert.deepEqual(fStale.externalOpens, [], 'stale Promise callback after disable must not trigger external fallback');
});

test('Chat waits for active Gemini tab before maximizing and restores left sidebar without maximizing terminal on timeout', async () => {
  // 1. Non-Gemini active tab (terminal) never switches to Gemini -> never clicks maximize, restores left sidebar on timeout
  const fTimeout = fixture({ withDivider: true });
  const auxSplit1 = fTimeout.el('div', fTimeout.main, fTimeout.tid('aux-pane-split'));
  const auxHost1 = fTimeout.el('div', auxSplit1, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  fTimeout.el('div', auxHost1, { 'data-side-panel-strip': '', 'data-active-tab-id': 'terminal__1' });
  let maxClicks1 = 0;
  const maxBtn1 = fTimeout.el('button', auxHost1, fTimeout.tid('toggle-maximize-pane'));
  maxBtn1.click = () => { maxClicks1 += 1; auxHost1.setAttribute('data-split-overlaid', 'true'); };

  let leftOpen1 = true;
  let leftToggleClicks1 = 0;
  const leftToggleBtn1 = fTimeout.el('button', fTimeout.root, { ...fTimeout.tid('sidebar-toggle'), 'aria-expanded': 'true' });
  leftToggleBtn1.click = () => {
    leftToggleClicks1 += 1;
    leftOpen1 = !leftOpen1;
    leftToggleBtn1.setAttribute('aria-expanded', leftOpen1 ? 'true' : 'false');
  };

  fTimeout.sync();
  fTimeout.click(fTimeout.chatBtn());
  assert.equal(leftOpen1, false, 'collapses left sidebar on sync opener success');
  // Wait beyond sum of MAXIMIZE_RETRY_DELAYS (0 + 50 + 120 + 240 + 420 = 830ms)
  await new Promise(r => setTimeout(r, 950));
  assert.equal(maxClicks1, 0, 'must never maximize unrelated terminal tab when Gemini tab never activates');
  assert.equal(auxHost1.getAttribute('data-split-overlaid'), 'false');
  assert.equal(leftOpen1, true, 'must restore plugin-collapsed left sidebar after maximize timeout');
  assert.equal(leftToggleClicks1, 2);

  // 2. Async tab switch from terminal to Gemini after 35ms -> skips maximize at t=0, maximizes once Gemini activates
  const fDelayed = fixture({ withDivider: true });
  const auxSplit2 = fDelayed.el('div', fDelayed.main, fDelayed.tid('aux-pane-split'));
  const auxHost2 = fDelayed.el('div', auxSplit2, { 'data-aux-pane-open': 'true', 'data-split-overlaid': 'false' });
  const strip2 = fDelayed.el('div', auxHost2, { 'data-side-panel-strip': '', 'data-active-tab-id': 'terminal__1' });
  let maxClicks2 = 0;
  const maxBtn2 = fDelayed.el('button', auxHost2, fDelayed.tid('toggle-maximize-pane'));
  maxBtn2.click = () => { maxClicks2 += 1; auxHost2.setAttribute('data-split-overlaid', 'true'); };

  fDelayed.root.__reactContainer$test.current.memoizedProps.value.openUrlInBrowserPane = (url) => {
    fDelayed.browserOpens.push(url);
    setTimeout(() => {
      strip2.setAttribute('data-active-tab-id', 'browser__gemini_new');
    }, 35);
    return true;
  };
  fDelayed.sync();
  fDelayed.click(fDelayed.chatBtn());
  await new Promise(r => setTimeout(r, 15));
  assert.equal(maxClicks2, 0, 'must not click maximize while still on terminal tab');
  await new Promise(r => setTimeout(r, 120));
  assert.equal(maxClicks2, 1, 'must maximize once active tab switches to Gemini browser');
  assert.equal(auxHost2.getAttribute('data-split-overlaid'), 'true');
});

test('Chat mounts above hairline divider in virtualized sidebar with Pinned section above Projects or scrolled-out Projects', () => {
  const f = fixture();
  // Replace legacy children of f.left with modern virtualized sidebar layout
  while (f.left.children.length) f.left.children[0].remove();
  const col = f.el('div', f.left, { className: 'h-full w-full flex flex-col pb-2 bg-sidebar' });
  const topSpacer = f.el('div', col, { className: 'shrink-0 flex items-center pr-2' });
  const navOuter = f.el('div', col, { className: 'px-2' });
  const navItems = f.el('div', navOuter, { ...f.tid('sidebar-navigation-items'), className: 'flex flex-col gap-1' });
  f.el('a', navItems, f.tid('new-conversation-button'));
  f.el('button', navItems, f.tid('automations-button'));
  const plugWrap = f.el('div', navItems);
  f.el('a', plugWrap, f.tid('plugins-button'));
  const divider = f.el('div', col, { className: 'mt-3 h-px shrink-0' });
  const scrollWrap = f.el('div', col, { className: 'relative flex-1 min-h-0 overflow-y-auto flex flex-col py-3' });
  const listWrap = f.el('div', scrollWrap, f.tid('conversation-list-sidebar'));
  const vList = f.el('div', listWrap);

  // Pinned section appears BEFORE Projects inside conversation-list-sidebar
  const pinnedSec = f.el('div', vList, f.tid('section-header'));
  const pinnedInner = f.el('div', pinnedSec, f.tid('pinned-section-header'));
  f.el('h2', pinnedInner, {}, '已置顶');
  const projSec = f.el('div', vList, f.tid('section-header'));
  f.el('h2', projSec, {}, '项目');

  const bottomDivider = f.el('div', col, { className: 'mx-2 h-px shrink-0' });
  const footer = f.el('div', col, { className: 'flex flex-col gap-px pt-2 px-2' });

  f.sync();
  f.sync();
  const sec = f.section();
  assert.ok(sec, 'Chat entry must mount when Pinned section precedes Projects');
  assert.deepEqual(
    col.children,
    [topSpacer, navOuter, sec, divider, scrollWrap, bottomDivider, footer],
    'inserts between nav wrapper and hairline divider'
  );

  // Virtualized scroll: even when Projects & Pinned headers scroll out of DOM, Chat stays mounted
  pinnedSec.remove();
  projSec.remove();
  f.sync();
  assert.equal(f.section(), sec, 'Chat entry must stay mounted when section headers are virtualized out');
  assert.deepEqual(col.children, [topSpacer, navOuter, sec, divider, scrollWrap, bottomDivider, footer]);

  // Moving nav after conversation-list-sidebar invalidates the mount point
  col.appendChild(navOuter);
  f.sync();
  assert.equal(f.section(), null, 'navigation after conversation-list-sidebar is not a valid mount point');

  // Restore order and verify sweep restores original host DOM cleanly
  col.insertBefore(navOuter, divider);
  f.sync();
  assert.ok(f.section());
  f.sweep();
  assert.equal(f.section(), null);
  assert.deepEqual(col.children, [topSpacer, navOuter, divider, scrollWrap, bottomDivider, footer]);
});
