import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const i18nCore = require('../src/i18n-core.js');
const i18nLocales = require('../src/i18n-locales.js');
const i18nSync = require('../src/i18n-sync.js');
const sidecarCore = require('../src/sidecar-core.js');

function createMiniDom() {
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;
  const FILTER_SKIP = 3;
  const SHOW_TEXT = 4;
  const SHOW_ELEMENT = 1;

  function makeText(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes: [],
      children: [],
    };
  }

  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagM = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagM) {
      if (node.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=*^$]+)(?:(\^?=)"([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const val = node.getAttribute(m[1]);
        const ok = !m[2]
          ? node.hasAttribute(m[1])
          : m[2] === '^='
            ? typeof val === 'string' && val.startsWith(m[3])
            : val === m[3];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(node, sel) {
    if (!node || node.nodeType !== 1) return false;
    return sel.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const childNodes = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes,
      get children() {
        return childNodes.filter((c) => c.nodeType === 1);
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      append(...nodes) {
        for (const n of nodes) {
          const item = typeof n === 'string' ? makeText(n) : n;
          item.parentElement = this;
          item.parentNode = this;
          childNodes.push(item);
        }
        return this;
      },
      appendChild(n) {
        return this.append(n);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      matches(sel) {
        return matchesSelector(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (matchesSelector(c, sel)) out.push(c);
              walk(c);
            }
          }
        };
        walk(this);
        return out;
      },
      get textContent() {
        return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
    };
    if (opts.text) el.append(makeText(opts.text));
    return el;
  }

  let activeObserverCb = null;
  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
    }
    observe() {
      activeObserverCb = this.cb;
    }
    disconnect() {
      if (activeObserverCb === this.cb) activeObserverCb = null;
    }
  }

  const html = makeEl('html', { attrs: { lang: 'en' } });
  const body = makeEl('body');
  html.append(body);

  const doc = {
    nodeType: 9,
    documentElement: html,
    body,
    get childNodes() {
      return [html];
    },
    defaultView: { MutationObserver: MockMutationObserver },
    createTreeWalker(root, whatToShow, filter) {
      const list = [];
      const accept = (n) => {
        if (n.nodeType === 1 && !(whatToShow & SHOW_ELEMENT)) return FILTER_SKIP;
        if (n.nodeType === 3 && !(whatToShow & SHOW_TEXT)) return FILTER_SKIP;
        if (filter && typeof filter.acceptNode === 'function') return filter.acceptNode(n);
        return FILTER_ACCEPT;
      };
      const traverse = (node) => {
        for (const ch of node.childNodes) {
          const res = accept(ch);
          if (res === FILTER_REJECT) continue;
          if (res === FILTER_ACCEPT) list.push(ch);
          if (ch.nodeType === 1) traverse(ch);
        }
      };
      traverse(root);
      let idx = -1;
      return {
        currentNode: null,
        nextNode() {
          idx += 1;
          if (idx >= list.length) return false;
          this.currentNode = list[idx];
          return true;
        },
      };
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };

  return {
    doc,
    html,
    body,
    makeEl,
    makeText,
    NodeFilter: { SHOW_TEXT, SHOW_ELEMENT, FILTER_ACCEPT, FILTER_REJECT },
    MutationObserver: MockMutationObserver,
    emitMutation(records) {
      if (activeObserverCb) activeObserverCb(records);
    },
  };
}

test('normalizeLanguage, LANG_OPTIONS, and UI_TABLE support all 5 required languages', () => {
  assert.deepEqual(
    i18nCore.LANG_OPTIONS.map((o) => [o.id, o.label]),
    [
      ['zh-CN', '简体中文'],
      ['zh-TW', '繁體中文'],
      ['yue', '粵語'],
      ['en', 'English'],
      ['ja', '日本語'],
    ]
  );

  assert.equal(i18nCore.normalizeLanguage('zh-CN'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('zh_TW'), 'zh-TW');
  assert.equal(i18nCore.normalizeLanguage('zh-Hant'), 'zh-TW');
  assert.equal(i18nCore.normalizeLanguage('zh-HK'), 'yue');
  assert.equal(i18nCore.normalizeLanguage('cantonese'), 'yue');
  assert.equal(i18nCore.normalizeLanguage('en-US'), 'en');
  assert.equal(i18nCore.normalizeLanguage('ja-JP'), 'ja');
  assert.equal(i18nCore.normalizeLanguage(true), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage(false), 'en');
  assert.equal(i18nCore.isCjkLanguage('en'), false);
  assert.equal(i18nCore.isCjkLanguage('ja'), true);

  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.ok(ui.setLanguageTitle);
    assert.ok(ui.setLanguageDesc);
    assert.ok(ui.tabOverview);
    assert.ok(ui.tabQuotas);
    assert.ok(ui.studioPlaceholder);
    assert.ok(ui.effortTitle);
  }
});

test('createDomTranslator translates full Antigravity UI across all 5 locales, guards protected zones, and reverts losslessly', () => {
  const { doc, html, body, makeEl, makeText, NodeFilter, MutationObserver, emitMutation } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;

  try {
    // Build realistic Antigravity UI chrome + protected zones
    const dialog = makeEl('div', { attrs: { role: 'dialog' } });
    const h2 = makeEl('h2', { text: 'Appearance' });
    const planLabel = makeEl('span', { text: 'Plan' });
    const generalH2 = makeEl('h2', { text: 'General' });
    dialog.append(generalH2, h2, planLabel);

    const sidebarRow = makeEl('div', { attrs: { 'data-testid': 'conversation-row-sidebar' } });
    const convTitle = makeEl('span', { text: 'Fix Settings' });
    const convTime = makeEl('span', { text: '5m' });
    const pinBtn = makeEl('button', { text: 'Pin conversation' });
    sidebarRow.append(convTitle, convTime, pinBtn);

    const modelBtn = makeEl('button', {
      attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': 'Select model, current: Gemini 4 Hydrogen (High)' },
    });
    const effortBadge = makeEl('span', { attrs: { 'data-ag-cs-effort': 'high' }, text: ' High' });
    modelBtn.append(effortBadge);

    const workedBtn = makeEl('button', { text: 'Worked for 4m 12s' });
    const homeGreeting = makeEl('h1', { text: 'Welcome back, girl. Where should we pick up?' });

    const sentenceP = makeEl('p');
    const codeSlash = makeEl('code', { text: '/' });
    const bPlan = makeEl('b', { text: 'plan' });
    sentenceP.append(makeText('Type '), codeSlash, makeText(' and select '), bPlan, makeText(' to have the agent generate a plan.'));

    const prose = makeEl('div', { className: 'prose' });
    const codeEl = makeEl('code', { text: 'now' });
    const copyCodeBtn = makeEl('button', { text: 'Copy code' });
    prose.append(codeEl, copyCodeBtn);

    const optOut = makeEl('div', { attrs: { 'data-ag-no-i18n': '' } });
    const optOutTime = makeEl('span', { text: 'now' });
    optOut.append(optOutTime);

    body.append(dialog, sidebarRow, modelBtn, workedBtn, homeGreeting, sentenceP, prose, optOut);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);

    // 1. Simplified Chinese
    translator.setLanguage('zh-CN', doc);
    assert.equal(html.getAttribute('lang'), 'zh-CN');
    assert.equal(html.getAttribute('data-ag-cs-cjk'), '1');
    assert.equal(h2.textContent, '外观');
    assert.equal(generalH2.textContent, '常规');
    assert.equal(planLabel.textContent, '套餐');
    assert.equal(convTitle.textContent, 'Fix Settings'); // user title untouched
    assert.equal(convTime.textContent, '5分钟'); // relative timestamp translated
    assert.equal(pinBtn.textContent, '置顶对话'); // button inside sidebar row translated
    assert.equal(modelBtn.getAttribute('aria-label'), '选择模型，当前：Gemini 4 Hydrogen (High)');
    assert.equal(effortBadge.textContent, ' High'); // [data-ag-cs-effort] untouched
    assert.equal(workedBtn.textContent, '已运行 4分钟12秒');
    assert.equal(homeGreeting.textContent, '欢迎回来，girl。从哪里继续？');
    assert.equal(sentenceP.textContent, '输入 / 并选择 plan ，即可让智能体生成计划。');
    assert.equal(codeEl.textContent, 'now'); // code untouched
    assert.equal(copyCodeBtn.textContent, '复制代码'); // control inside prose translated
    assert.equal(optOutTime.textContent, 'now'); // opt-out untouched

    // Verify characterData mutation inside protected code/opt-out (zone === 0) does NOT trigger timeRules!
    codeEl.childNodes[0].nodeValue = '5m';
    optOutTime.childNodes[0].nodeValue = '5m';
    emitMutation([
      { type: 'characterData', target: codeEl.childNodes[0] },
      { type: 'characterData', target: optOutTime.childNodes[0] },
    ]);
    assert.equal(codeEl.textContent, '5m');
    assert.equal(optOutTime.textContent, '5m');

    // 2. Traditional Chinese
    translator.setLanguage('zh-TW', doc);
    assert.equal(html.getAttribute('lang'), 'zh-TW');
    assert.equal(h2.textContent, '外觀');
    assert.equal(generalH2.textContent, '一般');
    assert.equal(planLabel.textContent, '方案');
    assert.equal(convTime.textContent, '5分鐘');
    assert.equal(workedBtn.textContent, '已執行 4分鐘12秒');
    assert.equal(modelBtn.getAttribute('aria-label'), '選取模型，目前：Gemini 4 Hydrogen (High)');
    assert.equal(copyCodeBtn.textContent, '複製程式碼');

    // 3. Cantonese
    translator.setLanguage('yue', doc);
    assert.equal(html.getAttribute('lang'), 'zh-HK');
    assert.equal(h2.textContent, '外觀');
    assert.equal(workedBtn.textContent, '做咗 4分鐘12秒');
    assert.equal(modelBtn.getAttribute('aria-label'), '揀模型，而家：Gemini 4 Hydrogen (High)');
    assert.equal(homeGreeting.textContent, '歡迎返嚟，girl。由邊度繼續好？');

    // 4. Japanese
    translator.setLanguage('ja', doc);
    assert.equal(html.getAttribute('lang'), 'ja');
    assert.equal(h2.textContent, '外観');
    assert.equal(generalH2.textContent, '一般');
    assert.equal(planLabel.textContent, 'プラン');
    assert.equal(convTime.textContent, '5分');
    assert.equal(workedBtn.textContent, '4分12秒 作業');
    assert.equal(modelBtn.getAttribute('aria-label'), 'モデルを選択（現在: Gemini 4 Hydrogen (High)）');
    assert.equal(copyCodeBtn.textContent, 'コードをコピー');

    // Test revertNode / translateNode on a single subtree
    translator.revertNode(homeGreeting);
    assert.equal(homeGreeting.textContent, 'Welcome back, girl. Where should we pick up?');
    translator.translateNode(homeGreeting);
    assert.equal(homeGreeting.textContent, 'おかえりなさい、girl。どこから続けますか？');

    // 5. English (lossless revert)
    translator.setLanguage('en', doc);
    assert.equal(html.getAttribute('lang'), 'en');
    assert.equal(html.hasAttribute('data-ag-cs-cjk'), false);
    assert.equal(h2.textContent, 'Appearance');
    assert.equal(generalH2.textContent, 'General');
    assert.equal(planLabel.textContent, 'Plan');
    assert.equal(convTime.textContent, '5m');
    assert.equal(pinBtn.textContent, 'Pin conversation');
    assert.equal(workedBtn.textContent, 'Worked for 4m 12s');
    assert.equal(modelBtn.getAttribute('aria-label'), 'Select model, current: Gemini 4 Hydrogen (High)');
    assert.equal(homeGreeting.textContent, 'Welcome back, girl. Where should we pick up?');
    assert.equal(copyCodeBtn.textContent, 'Copy code');

    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('i18n-locales dictionary has unique English keys, complete 5-language rows, and valid regex rules', () => {
  const STRICT_SCOPED_SHORT_KEYS = new Set([
    'Configure',
    'Replace',
    'Key',
    'Value',
    'Scope',
    'Query',
    'Install',
    'Labs',
    'Nickname',
    'App',
    'Repo',
    'Subtitle',
    'Subtitles',
    'Decorations',
    'Standalone',
    'Pull Requests',
  ]);
  const seen = new Set();
  for (const row of i18nLocales.DICT_ROWS) {
    assert.equal(typeof row[0], 'string');
    assert.ok(row[0].length > 0);
    assert.equal(seen.has(row[0]), false, `Duplicate DICT_ROWS key: ${row[0]}`);
    seen.add(row[0]);
    assert.equal(row.length, 5, `Row must have 5 columns for ${row[0]}`);
    let expectedSelectorKeys = null;
    for (let col = 1; col < 5; col++) {
      const val = row[col];
      if (typeof val === 'string') {
        assert.ok(val.length > 0, `Empty translation at col ${col} for ${row[0]}`);
        assert.equal(expectedSelectorKeys, null, `Mixed string and selector map across locales for ${row[0]}`);
      } else {
        assert.ok(val && typeof val === 'object' && !Array.isArray(val), `Expected string or plain selector map at col ${col} for ${row[0]}`);
        const keys = Object.keys(val);
        assert.ok(keys.length > 0, `Empty selector map at col ${col} for ${row[0]}`);
        for (const k of keys) {
          assert.ok(k.trim().length > 0, `Blank selector key for ${row[0]} at col ${col}`);
          assert.ok(typeof val[k] === 'string' && val[k].length > 0, `Empty selector value for ${row[0]}[${k}] at col ${col}`);
        }
        const sortedKeys = keys.slice().sort();
        if (expectedSelectorKeys === null) {
          expectedSelectorKeys = sortedKeys;
        } else {
          assert.deepEqual(sortedKeys, expectedSelectorKeys, `Selector key set mismatch across locales at col ${col} for ${row[0]}`);
        }
        if (!STRICT_SCOPED_SHORT_KEYS.has(row[0])) {
          assert.ok(typeof val['*'] === 'string' && val['*'].length > 0, `Missing default '*' for ${row[0]}`);
        }
      }
    }
  }

  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'ja']) {
    const bundle = i18nLocales.resolveLocaleBundle(lang);
    assert.ok(bundle && bundle.dict && Array.isArray(bundle.rules));
    for (const [src, flags, to] of bundle.rules) {
      assert.doesNotThrow(() => new RegExp(src, flags), `Invalid regex ${src} in ${lang}`);
      assert.equal(typeof to, 'string');
    }
    for (const [src, flags, to] of sidecarCore.getSwarmExtraRules(lang)) {
      assert.doesNotThrow(() => new RegExp(src, flags), `Invalid swarm extra regex ${src} in ${lang}`);
      assert.equal(typeof to, 'string');
    }
  }
});

test('Swarm sidecar translator translates chrome, <select><option>, dynamic rules, and Plan/Orchestrator UI while protecting user content', () => {
  const { doc, html, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;

  try {
    const header = makeEl('header');
    const swarmTitle = makeEl('h1', { id: 'swarm-title', text: 'Board' }); // user title must stay untouched
    const liveLabel = makeEl('span', { id: 'live-label', text: 'Live' });
    const tabOverview = makeEl('button', { text: 'Overview' });
    const tabBoard = makeEl('button', { text: 'Board' });
    const tabMembers = makeEl('button', { text: 'Members' });
    const tabGraph = makeEl('button', { text: 'Graph' });
    header.append(swarmTitle, liveLabel, tabOverview, tabBoard, tabMembers, tabGraph);

    const overviewSec = makeEl('section', { id: 'tab-overview' });
    const ovBlocked = makeEl('span', { text: 'Blocked' });
    const ovNow = makeEl('span', { text: 'Now' });
    const ovRunning = makeEl('span', { text: 'Running' });
    const ovTask = makeEl('b', { className: 'o2-runt', text: 'Overview' }); // user task title protected
    const ovWait = makeEl('span', { text: 'Waiting on @worker-1' });
    const ovDone = makeEl('p', { text: '3 of 5 tasks done' });
    overviewSec.append(ovBlocked, ovNow, ovRunning, ovTask, ovWait, ovDone);

    const filterSelect = makeEl('select', {
      id: 'f-agent',
      attrs: { 'aria-label': 'Filter by poster', title: 'Show posts by one member' },
    });
    const optAny = makeEl('option', { text: 'From anyone' });
    const optCoord = makeEl('option', { text: 'From coordinator' });
    filterSelect.append(optAny, optCoord);

    const unreadDivider = makeEl('div', { attrs: { 'data-testid': 'swarm-unread-divider' }, text: 'New' });

    const msgBody = makeEl('div', { className: 'msg-body' });
    const msgProse = makeEl('p', { text: 'Export GIF' }); // prose inside .msg-body must stay untouched
    const msgMoreBtn = makeEl('button', { text: 'Show more' }); // button inside .msg-body IS translated
    msgBody.append(msgProse, msgMoreBtn);

    const planArea = makeEl('div');
    const orchTitle = makeEl('h3', { text: 'Orchestrator Settings' });
    const orchModel = makeEl('span', { text: 'Orchestrator Model' });
    const execModel = makeEl('span', { text: 'Executor Model' });
    const olderBtn = makeEl('button', {
      attrs: { 'aria-label': 'No more older messages, showing 41 of 41' },
      text: 'No more older messages',
    });
    planArea.append(orchTitle, orchModel, execModel, olderBtn);

    body.append(header, overviewSec, filterSelect, unreadDivider, msgBody, planArea);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle, {
      content: sidecarCore.SWARM_CONTENT_SELECTORS,
      names: sidecarCore.SWARM_NAME_SELECTORS,
      controls: sidecarCore.SWARM_CONTROL_SELECTORS,
      extraRules: sidecarCore.getSwarmExtraRules,
    });

    translator.setLanguage('zh-CN', doc);
    assert.equal(swarmTitle.textContent, 'Board');
    assert.equal(liveLabel.textContent, '实时');
    assert.equal(tabOverview.textContent, '概览');
    assert.equal(tabBoard.textContent, '看板');
    assert.equal(tabMembers.textContent, '成员');
    assert.equal(tabGraph.textContent, '图谱');
    assert.equal(ovBlocked.textContent, '受阻');
    assert.equal(ovNow.textContent, '当前');
    assert.equal(ovRunning.textContent, '运行中');
    assert.equal(ovTask.textContent, 'Overview');
    assert.equal(ovWait.textContent, '等待 @worker-1 响应');
    assert.equal(ovDone.textContent, '已完成 3 / 5 项任务');
    assert.equal(filterSelect.getAttribute('aria-label'), '按发帖成员筛选');
    assert.equal(filterSelect.getAttribute('title'), '仅显示某位成员的帖子');
    assert.equal(optAny.textContent, '来自所有人');
    assert.equal(optCoord.textContent, '来自 coordinator');
    assert.equal(unreadDivider.textContent, '新消息');
    assert.equal(msgProse.textContent, 'Export GIF');
    assert.equal(msgMoreBtn.textContent, '显示更多');
    assert.equal(orchTitle.textContent, '编排器设置');
    assert.equal(orchModel.textContent, '规划模型');
    assert.equal(execModel.textContent, '执行模型');
    assert.equal(olderBtn.textContent, '没有更早的消息了');
    assert.equal(olderBtn.getAttribute('aria-label'), '没有更早的消息了（当前 41 / 41）');

    translator.setLanguage('ja', doc);
    assert.equal(tabBoard.textContent, 'ボード');
    assert.equal(ovBlocked.textContent, 'ブロック中');
    assert.equal(ovNow.textContent, '現在');
    assert.equal(optAny.textContent, 'すべての投稿者');
    assert.equal(optCoord.textContent, '送信者: coordinator');
    assert.equal(unreadDivider.textContent, '新着');
    assert.equal(orchTitle.textContent, 'オーケストレーター設定');

    translator.setLanguage('en', doc);
    assert.equal(html.getAttribute('lang'), 'en');
    assert.equal(tabBoard.textContent, 'Board');
    assert.equal(optAny.textContent, 'From anyone');
    assert.equal(optCoord.textContent, 'From coordinator');
    assert.equal(unreadDivider.textContent, 'New');
    assert.equal(orchTitle.textContent, 'Orchestrator Settings');
    assert.equal(olderBtn.getAttribute('aria-label'), 'No more older messages, showing 41 of 41');

    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('Antigravity Settings sentence-case notifications, sounds, overages, and dynamic plan strings translate cleanly', () => {
  const { doc, html, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const n1 = makeEl('div');
    n1.append('Enable notifications for agent');
    const n2 = makeEl('div');
    n2.append('Enable sounds for agent');
    const n3 = makeEl('div');
    n3.append('Enable AI credit overages');
    const n4 = makeEl('div');
    n4.append('Your plan: Google AI Pro');
    const n5 = makeEl('div');
    n5.append('Your plan: Google AI Ultra');
    body.append(n1, n2, n3, n4, n5);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(n1.textContent, '启用智能体通知');
    assert.equal(n2.textContent, '启用智能体提示音');
    assert.equal(n3.textContent, '允许 AI 额度超额');
    assert.equal(n4.textContent, '你的套餐：Google AI Pro');
    assert.equal(n5.textContent, '你的套餐：Google AI Ultra');

    translator.setLanguage('en', doc);
    assert.equal(html.getAttribute('lang'), 'en');
    assert.equal(n1.textContent, 'Enable notifications for agent');
    assert.equal(n4.textContent, 'Your plan: Google AI Pro');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('multi-word case-insensitive fallback fixes v2.35.2 sentence-case settings, quota limits, and mid-turn model switch tooltip', () => {
  const { doc, html, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const items = [
      'Prevent sleep',
      'Keep in menu bar',
      'Notification settings',
      'Conversation width',
      'Screen reader mode',
      'Open links in',
      'Download location',
      'Browsing history',
      'Browser actuation rules',
      'You have hit your weekly limit, it refreshes in 5 days, 16 hours. If on a supported paid plan, you can use AI credits in the interim or upgrade to a higher tier.',
      'You have hit your weekly limit, the 5-hour limit does not currently apply. Your weekly limit will fully refresh in 5 days, 16 hours.',
      '2/4 steps',
      '1/1 steps · 2 skipped',
    ].map((t) => makeEl('div', { text: t }));
    const modelBtn = makeEl('button', {
      attrs: {
        'aria-label': 'Select model, current: Gemini 4 Neon High. Applies to /btw and messages sent after this turn',
      },
      text: 'Gemini 4 Neon High',
    });
    const planBadge = makeEl('button', {
      attrs: { 'aria-label': 'Plan, 1 of 3 steps done' },
      text: '2/4 steps',
    });
    body.append(...items, modelBtn, planBadge);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(items[0].textContent, '防止休眠');
    assert.equal(items[1].textContent, '常驻托盘');
    assert.equal(items[2].textContent, '通知设置');
    assert.equal(items[3].textContent, '对话宽度');
    assert.equal(items[4].textContent, '屏幕阅读器模式');
    assert.equal(items[5].textContent, '链接打开方式');
    assert.equal(items[6].textContent, '下载位置');
    assert.equal(items[7].textContent, '浏览历史');
    assert.equal(items[8].textContent, '浏览器操作规则');
    assert.equal(
      items[9].textContent,
      '本周额度已用尽，将于 5天16小时后重置。如使用受支持的付费套餐，期间可使用 AI 额度或升级至更高套餐。'
    );
    assert.equal(
      items[10].textContent,
      '本周额度已用尽，当前不适用 5 小时额度限制。本周额度将于 5天16小时后完全重置。'
    );
    assert.equal(items[11].textContent, '2/4 步');
    assert.equal(items[12].textContent, '1/1 步 · 跳过 2');
    assert.equal(
      modelBtn.getAttribute('aria-label'),
      '选择模型，当前：Gemini 4 Neon High（将应用于 /btw 及本轮之后发送的消息）'
    );
    assert.equal(planBadge.getAttribute('aria-label'), '计划：已完成 1 / 3 步');

    translator.setLanguage('ja', doc);
    assert.equal(items[0].textContent, 'スリープを防止');
    assert.equal(items[6].textContent, '保存先フォルダ');
    assert.equal(
      items[10].textContent,
      '週間上限に達しているため、現在5時間上限は適用されません。週間上限は 5日16時間後に完全にリセットされます。'
    );

    translator.setLanguage('en', doc);
    assert.equal(html.getAttribute('lang'), 'en');
    assert.equal(items[6].textContent, 'Download location');
    assert.equal(items[9].textContent, 'You have hit your weekly limit, it refreshes in 5 days, 16 hours. If on a supported paid plan, you can use AI credits in the interim or upgrade to a higher tier.');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGY v2.36.0 sweep translates Side Question (/btw), New Tab URL bar, Settings, compact Go durations, and reverts cleanly', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const emptyBtw = makeEl('p', { text: 'Ask a side question without interrupting the main conversation' });
    const originBtn = makeEl('button', {
      attrs: {
        'data-testid': 'side-question-origin',
        'aria-label': 'Started from “继续哦”. Show in main conversation',
        title: 'Started from “继续哦”',
      },
    });
    const startedSpan = makeEl('span', { text: 'Started from' });
    const startedDuringSpan = makeEl('span', { text: 'Started during' });
    const duringBtn = makeEl('button', {
      attrs: {
        'aria-label': 'Started during “跑测试”. Show in main conversation',
        title: 'Started during “跑测试”',
      },
    });
    const quoteSpan = makeEl('span', { text: '“继续哦”' });
    const showSpan = makeEl('span', { text: 'Show' });
    originBtn.append(startedSpan, quoteSpan, showSpan);
    duringBtn.append(startedDuringSpan);

    const urlInput = makeEl('input', { attrs: { placeholder: 'Search or enter a URL' } });
    const btwTitle = makeEl('span', { attrs: { title: 'Side Question: Test Conversation' } });
    const editBtw = makeEl('span', { attrs: { 'aria-label': 'Edit side question title: Test Conversation' } });
    const delBtw = makeEl('button', { attrs: { 'aria-label': 'Delete side question: Test Conversation' } });
    const envBtn = makeEl('button', { attrs: { 'aria-label': 'Where the agent runs, current: This Computer' } });
    const moreBtn = makeEl('button', { attrs: { 'aria-label': 'More actions for Claude Studio' } });
    const quotaErr = makeEl('span', {
      text: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h49m26s.',
    });
    const errorId = makeEl('span', { text: 'Error ID: a85ce30b-ac9e-4e12-863e-f1b5b26476a2-8896' });
    const deleteAllBtn = makeEl('button', { text: 'Delete All Data' });
    const loadingTok = makeEl('div', { text: 'Loading token usage...' });
    body.append(emptyBtw, originBtn, duringBtn, urlInput, btwTitle, editBtw, delBtw, envBtn, moreBtn, quotaErr, errorId, deleteAllBtn, loadingTok);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(emptyBtw.textContent, '发起旁支提问，不打断主对话');
    assert.equal(startedSpan.textContent, '发起自');
    assert.equal(startedDuringSpan.textContent, '发起于');
    assert.equal(duringBtn.getAttribute('aria-label'), '发起自 “跑测试” · 在主对话中查看');
    assert.equal(duringBtn.getAttribute('title'), '发起自 “跑测试”');
    assert.equal(quoteSpan.textContent, '“继续哦”');
    assert.equal(showSpan.textContent, '显示');
    assert.equal(originBtn.getAttribute('aria-label'), '发起自 “继续哦” · 在主对话中查看');
    assert.equal(originBtn.getAttribute('title'), '发起自 “继续哦”');
    assert.equal(urlInput.getAttribute('placeholder'), '搜索或输入网址');
    assert.equal(btwTitle.getAttribute('title'), '旁支提问：Test Conversation');
    assert.equal(editBtw.getAttribute('aria-label'), '编辑旁支提问标题：Test Conversation');
    assert.equal(delBtw.getAttribute('aria-label'), '删除旁支提问：Test Conversation');
    assert.equal(envBtn.getAttribute('aria-label'), '智能体运行位置，当前：本机');
    assert.equal(moreBtn.getAttribute('aria-label'), 'Claude Studio 的更多操作');
    assert.equal(quotaErr.textContent, '个人配额已用尽，请升级订阅以提升额度上限。将于 2小时49分钟26秒后重置。');
    assert.equal(errorId.textContent, '错误 ID：a85ce30b-ac9e-4e12-863e-f1b5b26476a2-8896');
    assert.equal(deleteAllBtn.textContent, '删除所有数据');
    assert.equal(loadingTok.textContent, '正在加载 Token 用量…');

    translator.setLanguage('ja', doc);
    assert.equal(emptyBtw.textContent, 'メインの会話を中断せずにサイド質問をする');
    assert.equal(urlInput.getAttribute('placeholder'), '検索または URL を入力');
    assert.equal(
      quotaErr.textContent,
      '個人クォータの上限に達しました。上限を引き上げるにはサブスクリプションをアップグレードしてください。2時間49分26秒後にリセットされます。'
    );

    translator.setLanguage('en', doc);
    assert.equal(emptyBtw.textContent, 'Ask a side question without interrupting the main conversation');
    assert.equal(startedSpan.textContent, 'Started from');
    assert.equal(showSpan.textContent, 'Show');
    assert.equal(urlInput.getAttribute('placeholder'), 'Search or enter a URL');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('i18n-sync validates, syncs, checksums, falls back to bundled offline packs, and hot-reloads in i18n-core', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-i18n-sync-'));
  try {
    // 1. Only zh-CN is bundled offline; zh-TW, yue & ja require on-demand download!
    for (const lang of i18nSync.BUNDLED_PACK_LANGS) {
      const bundled = i18nSync.readLocalePack(lang, dataDir);
      assert.ok(bundled, `bundled pack exists for ${lang}`);
      assert.equal(bundled.source, 'bundled');
      assert.ok(bundled.dictCount >= 2000);
      assert.ok(bundled.ruleCount >= 100);
    }
    for (const lang of i18nSync.ON_DEMAND_PACK_LANGS) {
      assert.equal(i18nSync.readLocalePack(lang, dataDir), null, `${lang} must not load before download`);
      const st = i18nSync.getLocalePackStatus(lang, dataDir);
      assert.equal(st.bundled, false);
      assert.equal(st.installed, false);
      assert.equal(st.source, 'not_installed');
      assert.ok(st.dictCount >= 2000, `${lang} manifest advertises dictCount for download UI`);
    }
    const catalogStatus = i18nSync.listLocalePacksStatus('zh-CN', dataDir);
    assert.deepEqual(
      catalogStatus.map((p) => [p.lang, p.bundled, p.installed]),
      [
        ['zh-CN', true, true],
        ['zh-TW', false, false],
        ['yue', false, false],
        ['ja', false, false],
      ]
    );

    // 2. Schema validation rejects invalid regexes & malformed payloads
    assert.equal(i18nSync.validateLocalePack(null, 'zh-CN'), null);
    assert.equal(i18nSync.validateLocalePack({ lang: 'zh-CN', dict: {}, rules: [], timeRules: [], units: {} }, 'zh-CN'), null);
    assert.equal(
      i18nSync.validateLocalePack(
        {
          lang: 'zh-CN',
          dict: { Hello: '你好' },
          rules: [['([unclosed', '', '$1']],
          timeRules: [],
          units: { s: '秒' },
        },
        'zh-CN'
      ),
      null
    );

    // 3. Cloud sync with SHA-256 verification saves override & takes priority over bundled baseline
    const cloudPack = {
      schemaVersion: 1,
      lang: 'zh-CN',
      agyVersion: i18nLocales.LOCALE_PACK_VERSION,
      updatedAt: '2099-01-01',
      cjkLatinSpacing: true,
      units: { s: '秒', m: '分钟', h: '小时', d: '天', day: '天', hour: '小时', joiner: '' },
      dict: {
        'Prevent sleep': '防止电脑休眠（云端新版）',
        'Future Setting': '云端新词条',
      },
      rules: [['^Cloud count: (\\d+)$', '', '云端计数：$1']],
      timeRules: [['^(\\d+)s$', '', '$1秒']],
      sentences: [],
    };
    const packText = JSON.stringify(cloudPack);
    const packSha = crypto.createHash('sha256').update(packText, 'utf8').digest('hex');
    const mockManifest = {
      schemaVersion: 1,
      agyVersion: i18nLocales.LOCALE_PACK_VERSION,
      updatedAt: '2099-01-01',
      locales: { 'zh-CN': { file: 'zh-CN.json', sha256: packSha } },
    };
    const mockFetch = async (url) => {
      if (url.endsWith('/manifest.json')) {
        return { ok: true, status: 200, text: async () => JSON.stringify(mockManifest) };
      }
      if (url.endsWith('/zh-CN.json')) {
        return { ok: true, status: 200, text: async () => packText };
      }
      return { ok: false, status: 404, text: async () => 'not found' };
    };

    const syncRes = await i18nSync.syncLocalePack({
      lang: 'zh-CN',
      pluginDataDir: dataDir,
      fetchFn: mockFetch,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.source, 'cloud');
    assert.equal(syncRes.agyVersion, i18nLocales.LOCALE_PACK_VERSION);
    assert.equal(syncRes.dictCount, 2);

    const statusCloud = i18nSync.getLocalePackStatus('zh-CN', dataDir);
    assert.equal(statusCloud.source, 'cloud');
    assert.equal(statusCloud.hasCloudOverride, true);
    assert.deepEqual(statusCloud.cachedLangs, ['zh-CN']);

    // Checksum mismatch is rejected cleanly
    const badFetch = async (url) => {
      if (url.endsWith('/manifest.json')) {
        return { ok: true, status: 200, text: async () => JSON.stringify(mockManifest) };
      }
      return { ok: true, status: 200, text: async () => packText.replace('云端新词条', '被篡改') };
    };
    await assert.rejects(
      i18nSync.syncLocalePack({ lang: 'zh-CN', pluginDataDir: dataDir, fetchFn: badFetch }),
      /Checksum mismatch/
    );

    // 4. i18n-core forceReload hot-swaps active DOM from built-in -> cloud pack -> built-in cleanly
    const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
    const prevNF = globalThis.NodeFilter;
    const prevMO = globalThis.MutationObserver;
    globalThis.NodeFilter = NodeFilter;
    globalThis.MutationObserver = MutationObserver;
    try {
      const el1 = makeEl('div', { text: 'Prevent sleep' });
      const el2 = makeEl('div', { text: 'Future Setting' });
      const el3 = makeEl('div', { text: 'Cloud count: 42' });
      body.append(el1, el2, el3);

      let overridePack = null;
      const translator = i18nCore.createDomTranslator((lang) => {
        if (overridePack && overridePack.lang === lang) return overridePack;
        return i18nLocales.resolveLocaleBundle(lang);
      });
      translator.setLanguage('zh-CN', doc);
      assert.equal(el1.textContent, '防止休眠');
      assert.equal(el2.textContent, 'Future Setting');

      overridePack = i18nSync.readCloudLocalePackOverride('zh-CN', dataDir).pack;
      translator.setLanguage('zh-CN', doc, true);
      assert.equal(el1.textContent, '防止电脑休眠（云端新版）');
      assert.equal(el2.textContent, '云端新词条');
      assert.equal(el3.textContent, '云端计数：42');

      // Reset reverts cleanly to bundled baseline
      const resetRes = i18nSync.resetLocalePack({ lang: 'zh-CN', pluginDataDir: dataDir });
      assert.deepEqual(resetRes.removed, ['zh-CN']);
      assert.equal(i18nSync.getLocalePackStatus('zh-CN', dataDir).source, 'bundled');
      overridePack = null;
      translator.setLanguage('zh-CN', doc, true);
      assert.equal(el1.textContent, '防止休眠');
      assert.equal(el2.textContent, 'Future Setting');
      translator.destroy();
    } finally {
      globalThis.NodeFilter = prevNF;
      globalThis.MutationObserver = prevMO;
    }
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});


test('i18n-sync distinguishes active cloud override from remote manifest updates via sourceSha256', async () => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-i18n-update-')));
  try {
    const bundledManifest = i18nSync.readBundledManifest();
    const bundledZhSha = bundledManifest.locales['zh-CN'].sha256;

    // 1. Built-in zh-CN matches current manifest -> no remote update
    const stSame = i18nSync.getLocalePackStatus('zh-CN', tmpDir, { remoteManifest: bundledManifest });
    const zhSame = stSame.packs.find((p) => p.lang === 'zh-CN');
    assert.equal(zhSame.source, 'bundled');
    assert.equal(zhSame.hasRemoteUpdate, false);

    // 2. Remote manifest publishes a newer zh-CN pack -> hasRemoteUpdate becomes true
    const newPackObj = {
      schemaVersion: 1,
      lang: 'zh-CN',
      label: '简体中文',
      bundled: true,
      agyVersion: i18nLocales.LOCALE_PACK_VERSION,
      updatedAt: '2099-01-01',
      cjkLatinSpacing: true,
      units: { sec: '秒' },
      dict: { Settings: '设置', Preview: '预览' },
      rules: [],
      timeRules: [],
      sentences: [],
    };
    const newPackText = JSON.stringify(newPackObj, null, 2) + '\n';
    const newPackSha = crypto.createHash('sha256').update(newPackText, 'utf8').digest('hex');
    const newerManifest = {
      schemaVersion: 1,
      agyVersion: i18nLocales.LOCALE_PACK_VERSION,
      updatedAt: '2099-01-01',
      locales: {
        ...bundledManifest.locales,
        'zh-CN': {
          ...bundledManifest.locales['zh-CN'],
          dictCount: 2,
          sha256: newPackSha,
        },
      },
    };

    const stOutdated = i18nSync.getLocalePackStatus('zh-CN', tmpDir, { remoteManifest: newerManifest });
    const zhOutdated = stOutdated.packs.find((p) => p.lang === 'zh-CN');
    assert.equal(zhOutdated.source, 'bundled');
    assert.equal(zhOutdated.hasRemoteUpdate, true);
    assert.notEqual(bundledZhSha, newPackSha);

    // 3. After syncing the newer remote pack, source is 'cloud' and hasRemoteUpdate clears to false
    const mockFetch = async (url) => {
      if (String(url).endsWith('/manifest.json')) {
        return { ok: true, status: 200, text: async () => JSON.stringify(newerManifest) };
      }
      if (String(url).endsWith('/zh-CN.json')) {
        return { ok: true, status: 200, text: async () => newPackText };
      }
      return { ok: false, status: 404, text: async () => '' };
    };
    const synced = await i18nSync.syncLocalePack({ lang: 'zh-CN', pluginDataDir: tmpDir, fetchFn: mockFetch });
    assert.equal(synced.ok, true);
    assert.equal(synced.sha256, newPackSha);

    const stAfterSync = i18nSync.getLocalePackStatus('zh-CN', tmpDir, { remoteManifest: newerManifest });
    const zhAfterSync = stAfterSync.packs.find((p) => p.lang === 'zh-CN');
    assert.equal(zhAfterSync.source, 'cloud');
    assert.equal(zhAfterSync.hasCloudOverride, true);
    assert.equal(zhAfterSync.hasRemoteUpdate, false);

    // 4. Stale pre-upgrade cloud cache (older agyVersion) must NOT shadow a newer bundled baseline
    const staleCloudPath = i18nSync.getCloudPackPath('zh-CN', tmpDir);
    fs.writeFileSync(
      staleCloudPath,
      JSON.stringify({
        schemaVersion: 1,
        lang: 'zh-CN',
        agyVersion: '2.35.2',
        updatedAt: '2026-11-26',
        cjkLatinSpacing: true,
        units: { sec: '秒' },
        dict: { Settings: '旧云端设置' },
        rules: [],
        timeRules: [],
        sentences: [],
      }),
      'utf8'
    );
    const loadedFresh = i18nSync.readLocalePack('zh-CN', tmpDir);
    assert.equal(loadedFresh.source, 'bundled', 'Newer bundled pack must take precedence over stale cloud cache');
    assert.equal(
      i18nSync.readCloudLocalePackOverride('zh-CN', tmpDir),
      null,
      'Stale cloud override must not shadow newer built-in i18n-locales.js during CDP injection'
    );
    const olderRemoteManifest = {
      schemaVersion: 1,
      agyVersion: '2.35.2',
      updatedAt: '2026-11-26',
      locales: { 'zh-CN': { file: 'zh-CN.json', sha256: 'a'.repeat(64) } },
    };
    const stOlderRemote = i18nSync.getLocalePackStatus('zh-CN', tmpDir, { remoteManifest: olderRemoteManifest });
    assert.equal(
      stOlderRemote.packs.find((p) => p.lang === 'zh-CN').hasRemoteUpdate,
      false,
      'Must not advertise an older remote pack as an update over newer local built-in pack'
    );

    // 5. Runtime defense-in-depth: i18n-core refuses stale pre-upgrade override from an older in-memory daemon
    const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
    const prevNF = globalThis.NodeFilter;
    const prevMO = globalThis.MutationObserver;
    const prevLocales = globalThis.__agCsLocales;
    globalThis.NodeFilter = NodeFilter;
    globalThis.MutationObserver = MutationObserver;
    globalThis.__agCsLocales = i18nLocales;
    try {
      const el = makeEl('p', { text: 'Ask a side question without interrupting the main conversation' });
      body.append(el);
      const staleOverride = {
        lang: 'zh-CN',
        agyVersion: '2.35.2',
        updatedAt: '2026-11-26',
        cjkLatinSpacing: true,
        units: { s: '秒' },
        dict: { Settings: '旧设置' },
        rules: [],
        timeRules: [],
        sentences: [],
      };
      const tr = i18nCore.createDomTranslator(() => staleOverride);
      tr.setLanguage('zh-CN', doc);
      assert.equal(
        el.textContent,
        '发起旁支提问，不打断主对话',
        'i18n-core must prefer newer built-in 2.36.0 bundle over stale 2.35.2 runtime override'
      );
      tr.destroy();
    } finally {
      globalThis.NodeFilter = prevNF;
      globalThis.MutationObserver = prevMO;
      if (prevLocales === undefined) delete globalThis.__agCsLocales;
      else globalThis.__agCsLocales = prevLocales;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1-3a & P2-1: HARD exempts PDF.js / file-viewer classes and regexCache evicts FIFO at 2048', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  const prevLocales = globalThis.__agCsLocales;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  delete globalThis.__agCsLocales;
  try {
    const hardClasses = ['pdfViewer', 'file-viewer-root', 'code-line'];
    const exemptNodes = hardClasses.map((cls) => {
      const wrap = makeEl('div', { className: cls });
      const span = makeEl('span', { text: 'Settings' });
      wrap.append(span);
      body.append(wrap);
      return span;
    });
    const pdfViewerWrap = makeEl('div', { className: 'pdfViewer' });
    const pdfTextLayer = makeEl('div', { className: 'textLayer' });
    const pdfSpan = makeEl('span', { text: 'Settings' });
    pdfTextLayer.append(pdfSpan);
    pdfViewerWrap.append(pdfTextLayer);
    body.append(pdfViewerWrap);

    const nonPdfTextLayer = makeEl('div', { className: 'textLayer' });
    const nonPdfSpan = makeEl('span', { text: 'Settings' });
    nonPdfTextLayer.append(nonPdfSpan);
    body.append(nonPdfTextLayer);

    const uiBtn = makeEl('button', { text: 'Settings' });
    body.append(uiBtn);

    const customBundle = {
      lang: 'zh-CN',
      agyVersion: '2.36.0',
      updatedAt: '2026-12-01',
      cjkLatinSpacing: true,
      units: { s: '秒' },
      dict: { Settings: '设置' },
      rules: [
        ['^Item (\\d+)$', '', '条目 $1'],
      ],
      timeRules: [],
      sentences: [],
    };

    const tr = i18nCore.createDomTranslator(() => customBundle);
    tr.setLanguage('zh-CN', doc);

    // P1-3a: HARD-exempted containers (and .textLayer inside .pdfViewer) must never be translated,
    // while non-PDF bare .textLayer remains translatable per v2.3.1 contract
    for (let i = 0; i < hardClasses.length; i++) {
      assert.equal(
        exemptNodes[i].textContent,
        'Settings',
        `.${hardClasses[i]} must be HARD-exempted from translation`
      );
    }
    assert.equal(pdfSpan.textContent, 'Settings', '.pdfViewer .textLayer must be HARD-exempted');
    assert.equal(nonPdfSpan.textContent, '设置', 'Non-PDF bare .textLayer must still be translated');
    assert.equal(uiBtn.textContent, '设置', 'Normal UI button should still be translated');

    // P2-1: Exercise regexCache past REGEX_CACHE_LIMIT (2048) via rule-matched & unmatched text
    for (let i = 1; i <= 2100; i++) {
      assert.equal(tr.t(`Item ${i}`), `条目 ${i}`);
      assert.equal(tr.t(`Unmatched ${i}`), null);
    }
    // Re-check earlier & recent items after FIFO eviction still translate cleanly
    assert.equal(tr.t('Item 1'), '条目 1');
    assert.equal(tr.t('Item 2100'), '条目 2100');

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
    if (prevLocales === undefined) delete globalThis.__agCsLocales;
    else globalThis.__agCsLocales = prevLocales;
  }
});

test('OPT_OUT short-circuits MutationObserver before enumerating addedNodes for .pdfViewer and .code-line', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  let moCallback = null;
  class SpyMO extends MutationObserver {
    constructor(cb) {
      super(cb);
      moCallback = cb;
    }
  }
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  const prevLocales = globalThis.__agCsLocales;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = SpyMO;
  delete globalThis.__agCsLocales;
  try {
    const pdfViewer = makeEl('div', { className: 'pdfViewer' });
    const pdfTextLayer = makeEl('div', { className: 'textLayer' });
    pdfViewer.append(pdfTextLayer);
    body.append(pdfViewer);

    const codeLine = makeEl('div', { className: 'code-line' });
    body.append(codeLine);

    const tr = i18nCore.createDomTranslator(() => ({
      lang: 'zh-CN',
      agyVersion: '2.36.0',
      updatedAt: '2026-12-01',
      cjkLatinSpacing: true,
      units: { s: '秒' },
      dict: { Settings: '设置' },
      rules: [],
      timeRules: [],
      sentences: [],
    }));
    tr.setLanguage('zh-CN', doc);
    assert.equal(typeof moCallback, 'function');

    for (const [label, target] of [
      ['.pdfViewer', pdfViewer],
      ['.pdfViewer .textLayer', pdfTextLayer],
      ['.code-line', codeLine],
    ]) {
      let readAdded = false;
      moCallback([
        {
          type: 'childList',
          target,
          get addedNodes() {
            readAdded = true;
            throw new Error(`${label} must be skipped before reading addedNodes`);
          },
        },
      ]);
      assert.equal(readAdded, false, `${label} must short-circuit MutationObserver before addedNodes`);
    }

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
    if (prevLocales === undefined) delete globalThis.__agCsLocales;
    else globalThis.__agCsLocales = prevLocales;
  }
});

test('AGY v2.37.0 sweep translates model upgrade prompt group, View Usage low-quota notices, and sidebar drag hints across locales', () => {
  const { doc, body, makeEl, makeText, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const lockedHeader = makeEl('div', { text: 'Not available on your plan' });
    const upgradeCta = makeEl('span', { text: 'Upgrade for access' });
    const planSubtitle = makeEl('span', { text: 'Higher limits on AI Ultra' });
    const quotaLeft = makeEl('span');
    quotaLeft.append(makeText('15'), makeText('% left'));
    const limitLabel = makeEl('span', { text: '5h limit' });
    const lowQuotaTip = makeEl('div', { text: 'Your quota for this model is running low.' });
    const dropGroup = makeEl('span', { text: 'Drop to add to group' });
    const holdSpan = makeEl('span');
    holdSpan.append(makeText('Hold '), makeEl('kbd', { text: 'Shift' }), makeText(' to add to Agent'));

    body.append(lockedHeader, upgradeCta, planSubtitle, quotaLeft, limitLabel, lowQuotaTip, dropGroup, holdSpan);

    const tr = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    tr.setLanguage('zh-CN', doc);

    assert.equal(lockedHeader.textContent, '当前套餐不可用');
    assert.equal(upgradeCta.textContent, '升级以解锁使用');
    assert.equal(planSubtitle.textContent, '升级 AI Ultra 享更高额度');
    assert.equal(quotaLeft.textContent, '剩余 15%');
    assert.equal(limitLabel.textContent, '5小时额度');
    assert.equal(lowQuotaTip.textContent, '该模型的剩余配额即将耗尽。');
    assert.equal(dropGroup.textContent, '拖放至此以加入分组');
    assert.equal(holdSpan.textContent, '按住 Shift 添加到智能体');

    // Revert back to English cleanly
    tr.setLanguage('en', doc);
    assert.equal(lockedHeader.textContent, 'Not available on your plan');
    assert.equal(quotaLeft.textContent, '15% left');
    assert.equal(holdSpan.textContent, 'Hold Shift to add to Agent');

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGY v2.37.0 agent-response .select-text protects assistant Markdown prose & blockquotes while keeping host UI controls translatable', () => {
  const { doc, body, makeEl, makeText, NodeFilter, MutationObserver, emitMutation } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    // Replicate real v2.37.0 [data-testid="agent-response"] DOM WITHOUT [data-testid="planner-response-text"]
    const agentResp = makeEl('div', { attrs: { 'data-testid': 'agent-response' } });

    // Host UI controls inside agent-response that MUST still be translated
    const srOnlyH6 = makeEl('h6', { className: 'sr-only select-none m-0', text: 'Agent' });
    const workedFor = makeEl('button', { attrs: { 'data-testid': 'worked-for-collapsible' }, text: 'Worked for 4m' });
    const thinkingTrigger = makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought for 12s' });
    const stepPlanChip = makeEl('button', { attrs: { 'data-testid': 'step-plan-chip' }, text: '4/4 steps' });
    const changedFilesCard = makeEl('div', { attrs: { 'data-testid': 'changed-files-card' } });
    const reviewBtn = makeEl('button', { attrs: { 'data-testid': 'changed-files-card-review' }, text: 'Review' });
    changedFilesCard.append(reviewBtn);

    // Thinking summary prose (no planner-response-text)
    const thinkingWrap = makeEl('div', { className: 'cursor-edit group relative text-secondary-foreground pl-2' });
    const thinkingMd = makeEl('div', {
      className: 'text-base leading-relaxed select-text flex flex-col [&_code:not(pre>code)]:bg-muted md-divider-spacing break-words gap-2',
    });
    const thinkingP = makeEl('p', { text: 'Quota' });
    thinkingMd.append(thinkingP);
    thinkingWrap.append(thinkingMd);

    // Assistant Markdown prose ancestor chain from live v2.37.0 bug report:
    // BLOCKQUOTE > LI > UL > LI > OL > DIV.text-base.leading-relaxed.select-text > DIV.px-2.py-1 > DIV > DIV[data-testid="agent-response"]
    const outerWrap = makeEl('div');
    const padWrap = makeEl('div', { className: 'px-2 py-1' });
    const replyMd = makeEl('div', {
      className: 'text-base leading-relaxed select-text flex flex-col [&_code:not(pre>code)]:bg-muted md-divider-spacing break-words gap-2',
    });
    const ol = makeEl('ol');
    const li1 = makeEl('li');
    const ul = makeEl('ul');
    const li2 = makeEl('li');
    const bq = makeEl('blockquote');
    const bqQuota = makeEl('p', { text: 'Quota' });
    const bqNow = makeEl('p', { text: 'now' });
    const bqSettings = makeEl('p', { text: 'Settings' });
    bq.append(bqQuota, bqNow, bqSettings);
    li2.append(bq);
    ul.append(li2);
    li1.append(ul);
    ol.append(li1);

    // Interactive code block copy button inside Markdown prose should still translate,
    // whereas inline file pill label wrapped in its own .select-text span stays protected.
    const codeBlockCopyBtn = makeEl('button', { text: 'Copy code' });
    const filePillBtn = makeEl('button', { className: 'inline-pill' });
    const filePillSpan = makeEl('span', { className: 'inline-flex select-text', text: 'Settings' });
    filePillBtn.append(filePillSpan);

    replyMd.append(ol, codeBlockCopyBtn, filePillBtn);
    padWrap.append(replyMd);
    outerWrap.append(padWrap);

    // Standalone v2.37.0 Markdown container outside agent-response (.md-divider-spacing)
    const outsideMd = makeEl('div', { className: 'md-divider-spacing break-words' });
    const outsideQuota = makeEl('p', { text: 'Quota' });
    outsideMd.append(outsideQuota);

    agentResp.append(srOnlyH6, workedFor, thinkingTrigger, thinkingWrap, stepPlanChip, changedFilesCard, outerWrap);
    body.append(agentResp, outsideMd);

    const tr = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    tr.setLanguage('zh-CN', doc);

    // 1. Assistant Markdown prose & thinking prose MUST NOT be translated
    assert.equal(bqQuota.textContent, 'Quota', 'Quota inside agent-response .select-text blockquote must stay untranslated');
    assert.equal(bqNow.textContent, 'now', 'now inside agent-response .select-text blockquote must stay untranslated');
    assert.equal(bqSettings.textContent, 'Settings', 'Settings inside agent-response .select-text blockquote must stay untranslated');
    assert.equal(thinkingP.textContent, 'Quota', 'Thinking summary prose inside agent-response .select-text must stay untranslated');
    assert.equal(filePillSpan.textContent, 'Settings', 'Inline file pill .select-text label must stay untranslated');
    assert.equal(outsideQuota.textContent, 'Quota', '.md-divider-spacing Markdown prose outside agent-response must stay untranslated');

    // 2. Interactive UI controls inside/sibling to agent-response MUST still be translated
    assert.equal(srOnlyH6.textContent, '智能体', 'H6.sr-only inside agent-response must still be translated');
    assert.equal(workedFor.textContent, '已运行 4分钟', 'worked-for-collapsible must still be translated');
    assert.equal(thinkingTrigger.textContent, '思考了 12秒', 'thinking-collapsible-trigger must still be translated');
    assert.equal(stepPlanChip.textContent, '4/4 步', 'step-plan-chip must still be translated');
    assert.equal(reviewBtn.textContent, '审阅', 'changed-files-card-review must still be translated');
    assert.equal(codeBlockCopyBtn.textContent, '复制代码', 'Interactive button inside .select-text code block must still be translated');

    // 3. Streaming characterData & newly appended blockquote nodes inside .select-text remain protected
    bqNow.childNodes[0].nodeValue = '5m';
    const streamedP = makeEl('p');
    streamedP.append(makeText('Quota'));
    bq.append(streamedP);
    emitMutation([
      { type: 'characterData', target: bqNow.childNodes[0] },
      { type: 'childList', target: bq, addedNodes: [streamedP] },
    ]);
    assert.equal(bqNow.textContent, '5m');
    assert.equal(streamedP.textContent, 'Quota');

    // 4. Revert back to English cleanly
    tr.setLanguage('en', doc);
    assert.equal(srOnlyH6.textContent, 'Agent');
    assert.equal(workedFor.textContent, 'Worked for 4m');
    assert.equal(thinkingTrigger.textContent, 'Thought for 12s');
    assert.equal(stepPlanChip.textContent, '4/4 steps');
    assert.equal(reviewBtn.textContent, 'Review');
    assert.equal(codeBlockCopyBtn.textContent, 'Copy code');

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGY v2.37.0 tool-group summary phrases and running step labels translate across all 4 locales without false positives', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const cases = [
      // Completed tool-group single & combined summaries (Q1c)
      ['Explored file', '已探索文件', '已探索檔案', '探索咗檔案', 'ファイルを探索'],
      ['Explored files', '已探索文件', '已探索檔案', '探索咗檔案', 'ファイルを探索'],
      ['Explored artifact', '已探索产物', '已探索產物', '探索咗產物', 'アーティファクトを探索'],
      ['Explored artifacts', '已探索产物', '已探索產物', '探索咗產物', 'アーティファクトを探索'],
      ['Ran commands', '已运行命令', '已執行指令', '行咗指令', 'コマンドを実行'],
      ['Edited files', '已编辑文件', '已編輯檔案', '改咗檔案', 'ファイルを編集'],
      ['Edited artifacts', '已编辑产物', '已編輯產物', '改咗產物', 'アーティファクトを編集'],
      ['Explored files, ran commands', '已探索文件，已运行命令', '已探索檔案，已執行指令', '探索咗檔案，行咗指令', 'ファイルを探索・コマンドを実行'],
      ['Explored, ran command', '已探索，已运行命令', '已探索，已執行指令', '探索咗，行咗指令', '探索完了・コマンドを実行'],
      ['Explored files, edited file', '已探索文件，已编辑文件', '已探索檔案，已編輯檔案', '探索咗檔案，改咗檔案', 'ファイルを探索・ファイルを編集'],
      ['Ran commands, edited files', '已运行命令，已编辑文件', '已執行指令，已編輯檔案', '行咗指令，改咗檔案', 'コマンドを実行・ファイルを編集'],
      [
        'Explored files, ran commands, edited files',
        '已探索文件，已运行命令，已编辑文件',
        '已探索檔案，已執行指令，已編輯檔案',
        '探索咗檔案，行咗指令，改咗檔案',
        'ファイルを探索・コマンドを実行・ファイルを編集',
      ],
      [
        'Explored artifacts, ran command, edited artifact',
        '已探索产物，已运行命令，已编辑产物',
        '已探索產物，已執行指令，已編輯產物',
        '探索咗產物，行咗指令，改咗產物',
        'アーティファクトを探索・コマンドを実行・アーティファクトを編集',
      ],
      // Running / live tool-group step labels (P1c / O1c / F1c / L1c / V1c)
      ['Exploring', '探索中', '探索中', '探索緊', '探索中'],
      ['Editing files', '正在编辑文件', '正在編輯檔案', '改緊檔案', 'ファイルを編集中'],
      ['Running npm test', '正在运行 npm test', '正在執行 npm test', '行緊 npm test', 'npm test を実行中'],
      ['Running build.mjs', '正在运行 build.mjs', '正在執行 build.mjs', '行緊 build.mjs', 'build.mjs を実行中'],
      ['Running unit tests...', '正在运行 unit tests...', '正在執行 unit tests...', '行緊 unit tests...', 'unit tests... を実行中'],
      ['Running for 12s', '已运行 12秒', '已執行 12秒', '行咗 12秒', '12秒 実行中'],
      ['Running “Daily Digest” now', '正在立即运行“Daily Digest”', '正在立即執行「Daily Digest」', '即刻行緊「Daily Digest」', '「Daily Digest」を今すぐ実行中'],
      ['Editing src/i18n-locales.js', '正在编辑 src/i18n-locales.js', '正在編輯 src/i18n-locales.js', '改緊 src/i18n-locales.js', 'src/i18n-locales.js を編集中'],
      ['Reading package.json', '正在读取 package.json', '正在讀取 package.json', '讀緊 package.json', 'package.json を読み込み中'],
      ['Reading page', '正在读取页面', '正在讀取頁面', '讀緊頁面', 'ページを読み込み中'],
      ['Listing src', '正在列出 src', '正在列出 src', '列緊 src', 'src を一覧取得中'],
      ['Searching quotaRetry', '正在搜索 quotaRetry', '正在搜尋 quotaRetry', '搵緊 quotaRetry', 'quotaRetry を検索中'],
      ['Searching older messages', '正在搜索更早消息', '正在搜尋較早訊息', '搵緊舊啲訊息', '以前のメッセージを検索中'],
      ['Searching as Alice', '正以 Alice 身份搜索', '正以 Alice 身分搜尋', '用緊 Alice 身份搵', 'Alice として検索中'],
      ['Worked for 14s · 3 tools', '已运行 14秒 · 3 tools', '已執行 14秒 · 3 tools', '做咗 14秒 · 3 tools', '14秒 作業 · 3 tools'],
      ['Thinking (8s)…', '思考中（8秒）…', '思考中（8秒）…', '諗緊（8秒）…', '思考中（8秒）…'],
      ['Thinking for 5s…', '已思考 5秒…', '已思考 5秒…', '諗緊 5秒…', '5秒 思考中…'],
      ['Compacting · 1m 20s', '正在压缩对话 · 1分钟20秒', '正在壓縮對話 · 1分鐘20秒', '壓縮緊對話 · 1分鐘20秒', '会話を圧縮中 · 1分20秒'],
      ['Model unavailable, retrying in 5s (attempt 2/5)', '模型暂不可用，5秒后重试（第 2/5 次）', '模型暫時無法使用，5秒後重試（第 2/5 次）', '模型暫時用唔到，5秒後重試（第 2/5 次）', 'モデル利用不可、5秒後に再試行（2/5回目）'],
      ['Model unavailable, retrying in 3s', '模型暂不可用，3秒后重试', '模型暫時無法使用，3秒後重試', '模型暫時用唔到，3秒後重試', 'モデル利用不可、3秒後に再試行'],
      ['Model unavailable, retrying (attempt 1/3)', '模型暂不可用，正在重试（第 1/3 次）', '模型暫時無法使用，正在重試（第 1/3 次）', '模型暫時用唔到，重試緊（第 1/3 次）', 'モデル利用不可、再試行中（1/3回目）'],
      ['Model unavailable, retrying', '模型暂不可用，正在重试', '模型暫時無法使用，正在重試', '模型暫時用唔到，重試緊', 'モデル利用不可、再試行中'],
      ['Waiting for your approval', '等待你的批准', '等待您的核准', '等你批核', '承認待ち'],
      ['Waiting for 2 timers', '等待 2 个计时器', '等待 2 個計時器', '等緊 2 個計時器', '2 件のタイマーを待機中'],
      ['Waiting for command completion (up to 30 seconds)', '等待命令完成（最多 30 秒）', '等待指令完成（最多 30 秒）', '等緊指令行完（最多 30 秒）', 'コマンドの完了を待機中（最大 30 秒）'],
      // Non-tool static UI phrases must hit exact dict rather than generic Running rule
      ['Running (Dev only)', '运行中（仅开发模式）', '執行中（僅開發模式）', '行緊（只限開發模式）', '実行中（開発のみ）'],
      [
        'Running processes are killed. This cannot be undone.',
        '正在运行的进程将被终止，此操作无法撤销。',
        '執行中的處理程序將被終止，此操作無法復原。',
        '行緊嘅進程會被停掉，唔可以復原。',
        '実行中のプロセスは強制終了されます。この操作は元に戻せません。',
      ],
    ];

    // Also verify prose sentences ending in period do NOT match generic verb rules
    const guardedProse = [
      'Running the server requires Node 22. Please upgrade first.',
      'Reading this guide takes five minutes.',
    ];

    const nodes = cases.map(([en]) => {
      const btn = makeEl('button', {
        attrs: { 'data-testid': 'tool-group-collapsible', 'aria-label': en, title: en },
      });
      const span = makeEl('span', { className: 'shimmer-text-content', text: en });
      btn.append(span);
      body.append(btn);
      return { btn, span, en };
    });
    const proseNodes = guardedProse.map((en) => {
      const p = makeEl('div', { text: en });
      body.append(p);
      return { p, en };
    });

    const tr = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    const langs = [
      ['zh-CN', 1],
      ['zh-TW', 2],
      ['yue', 3],
      ['ja', 4],
    ];

    for (const [lang, col] of langs) {
      tr.setLanguage(lang, doc);
      for (let i = 0; i < cases.length; i += 1) {
        const expected = cases[i][col];
        assert.equal(nodes[i].span.textContent, expected, `[${lang}] text mismatch for "${cases[i][0]}"`);
        assert.equal(nodes[i].btn.getAttribute('aria-label'), expected, `[${lang}] aria-label mismatch for "${cases[i][0]}"`);
        assert.equal(nodes[i].btn.getAttribute('title'), expected, `[${lang}] title mismatch for "${cases[i][0]}"`);
      }
      for (const item of proseNodes) {
        assert.equal(item.p.textContent, item.en, `[${lang}] sentence ending with period must not match generic verb rule: "${item.en}"`);
      }
    }

    // Revert cleanly back to English
    tr.setLanguage('en', doc);
    for (const n of nodes) {
      assert.equal(n.span.textContent, n.en);
      assert.equal(n.btn.getAttribute('aria-label'), n.en);
      assert.equal(n.btn.getAttribute('title'), n.en);
    }

    tr.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('regex buckets preserve all matching rule ordinals versus a linear scan', () => {
  const res = [
    /^Open (?:x|y)$/, / value$/, /Open/, /^Open: x$/, /^a-z$/, /^OPen [a-z]+$/i,
    /^foo|bar$/, /^open (?:[|()]|a\|b)$/, /^Open ?Next$/, /^Open-?Later$/,
    /^(\d+) files?$/i, /^\d{0,3}ref$/, /^(\d+)?ref$/, /^\dfoo$/, /^\d?foo$/,
    /^word$/m, /^k tray$/iu, /^s tray$/iu, / tail$/i, /^foo$/y, /Éclair$/, /尾$/, /^\p{L}+$/u,
    /(?:foo|bar) end$/, /Hello, (?:world|people)$/, /^Loose.*\nrow$/s, /^Open_v2 name$/,
    /^try \/path\/file$/g, /[a|b] end$/, /^.* now$/, /^.* now$/m,
  ];
  const rules = res.map((re, n) => ({ re, n }));
  const idx = i18nCore.buildRuleIndex(rules);
  const texts = [
    'Open x', 'Open y', 'Open: x', 'a-z', 'OpenNext', 'OpenLater', 'barebar', 'foo',
    'open |', 'open a|b', '123 files', 'ref', '5foo', 'foo', '59ref', '# this value',
    'x\nword', 'x now\ny', 'K tray', 'ſ tray', 'Éclair', '東京尾', '∑ tail', 'bar end', 'a end',
    'Hello, world', 'Open_v2 name', 'try /path/file', 'Loose\nrow', '🙃', 'OPEN green', 'empty',
  ];
  const matched = (items, text) => Array.from(items).filter(({ re }) => {
    re.lastIndex = 0;
    return text.match(re) !== null;
  }).map(({ n }) => n);
  for (const t of texts) assert.deepEqual(matched(idx.candidates(t), t), matched(rules, t), t);
});

test('selective candidate counts stay flat on thousands of first/last word records without a timing threshold', () => {
  const pack = [];
  for (let i = 0; i < 4000; i++) {
    pack.push({ re: new RegExp('^Label' + i + ' value$') });
    pack.push({ re: new RegExp(' value' + i + '$') });
  }
  pack.splice(97, 0, { re: /no anchor/ }, { re: /^(\d+) tasks?$/ });
  const idx = i18nCore.buildRuleIndex(pack);
  assert.equal([...idx.candidates('Label2376 value11')].length, 3); // first, last, fallback
  assert.equal([...idx.candidates('8 tasks')].length, 2);
  assert.equal([...idx.candidates('東京')].length, 1);
});

test('full-depth lookup retains fallback/time priority, failed $T/$D and sentence collisions', () => {
  const pack = { lang: 'zh-CN', dict: { Action: '动作' }, units: { h: '小时' }, rules: [
    ['loose$', '', 'early fallback'], ['^Known ', '', 'later first'], ['^(\\d+) trials$', '', 'main'],
    ['^Try (.+)$', '', '$T1'], ['^Try (.+)$', '', '$D1'], [' (?:.+)$', '', 'last fallback'],
  ], timeRules: [['^(\\d+) trials$', '', 'time']], sentences: [
    ['!A end', { piece: 'old' }], ['!A end', { piece: 'new' }], ['!B end', { piece: 'different' }],
  ] };
  const { doc, body, makeEl, NodeFilter } = createMiniDom();
  const old = globalThis.NodeFilter;
  globalThis.NodeFilter = NodeFilter;
  try {
    const name = makeEl('span', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: '4 trials' });
    body.append(name);
    const tr = i18nCore.createDomTranslator(() => pack);
    tr.setLanguage('zh-CN', doc);
    for (const [src, expected] of [['Known loose', 'early fallback'], ['4 trials', 'main'], ['Try 4h', '4小时'],
      ['Try Action', '动作'], ['Try unknown', 'last fallback']]) assert.equal(tr.t(src), expected, src);
    assert.equal(name.textContent, 'time');
    assert.equal(tr.t('piece', makeEl('div', { text: '!A end' })), 'new');
    assert.equal(tr.t('piece', makeEl('div', { text: '!B end' })), 'different');
    tr.destroy();
  } finally { globalThis.NodeFilter = old; }
});

test('local translation depth switch reverts intact labels/attributes, leaves protected surfaces, and never fetches', () => {
  const { doc, body, makeEl, NodeFilter } = createMiniDom();
  const old = globalThis.NodeFilter, fetchBefore = globalThis.fetch;
  globalThis.NodeFilter = NodeFilter;
  globalThis.fetch = assert.fail;
  try {
    const button = makeEl('button', { text: '  Branch ', attrs: { title: 'Plugin' } });
    const action = makeEl('button', { text: 'Delete Skill', attrs: { 'aria-label': 'Open Plugin' } });
    const prose = makeEl('p', { className: 'prose', text: 'Branch' });
    const protectedRoot = makeEl('section', { attrs: { translate: 'no' }, text: 'Plugin' });
    body.append(button, action, prose, protectedRoot);
    const tr = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    const terms = i18nCore.TECHNICAL_TERMS;
    assert.equal(new Set(terms).size, terms.length);
    assert.ok(terms.length >= 60 && terms.length <= 120);
    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'ja']) {
      const dict = i18nLocales.resolveLocaleBundle(lang).dict;
      assert.ok(terms.filter(t => typeof dict[t] === 'string' && dict[t] !== t).length >= 60);
      tr.setLanguage(lang, doc, false, 'full');
      const full = [button.textContent, button.getAttribute('title'), action.textContent, action.getAttribute('aria-label')];
      assert.equal(full[0], '  ' + dict.Branch + ' ');
      tr.setLanguage(lang, doc, false, 'keep-terms');
      assert.equal(button.textContent, '  Branch ');
      assert.equal(button.getAttribute('title'), 'Plugin');
      assert.match(action.textContent, /Skill/);
      assert.match(action.getAttribute('aria-label'), /Plugin/);
      assert.equal(prose.textContent, 'Branch');
      assert.equal(protectedRoot.textContent, 'Plugin');
      for (const t of terms) assert.equal(tr.t(t), t);
      tr.setLanguage(lang, doc, false, 'full');
      assert.deepEqual([button.textContent, button.getAttribute('title'), action.textContent, action.getAttribute('aria-label')], full);
    }
    button.childNodes[0].nodeValue = 'New content from host';
    tr.setLanguage('en', doc);
    assert.equal(button.textContent, 'New content from host');
    assert.equal(action.textContent, 'Delete Skill');
    assert.equal(action.getAttribute('aria-label'), 'Open Plugin');
    tr.destroy();
  } finally { globalThis.NodeFilter = old; globalThis.fetch = fetchBefore; }
});

test('all five language controls expose both local translation depths via buildDepthControl', async () => {
  const vm = await import('node:vm');
  const readUi = name => fs.readFileSync(new URL('../sidecars/studio/ui/scripts/' + name, import.meta.url), 'utf8');
  const texts = vm.runInNewContext(readUi('localization.js') + '\nTEXTS');
  for (const lang of ['en', 'ja', 'zh-CN', 'zh-TW', 'yue']) {
    const saved = [];
    const document = {
      createElement(tag) {
        return {
          tag, children: [], attrs: {}, listeners: {},
          append(...nodes) { this.children.push(...nodes); },
          appendChild(n) { this.children.push(n); return n; },
          setAttribute(k, v) { this.attrs[k] = v; },
          addEventListener(type, fn) { this.listeners[type] = fn; },
          async fire(type) { await this.listeners[type]?.({ isTrusted: true }); },
        };
      },
    };
    const { buildDepthControl } = vm.runInNewContext(
      readUi('translation.js').split('    function getAiTrModelNote')[0] + '\n({ buildDepthControl })',
      { document, saveOne(k, v) { saved.push([k, v]); } }
    );
    const text = texts[lang];
    const [label, , opts] = text.items.translationDepth;
    const el = buildDepthControl(opts, 'full', label);
    const [keep, full] = el.children;
    assert.equal(el.attrs['aria-label'], label);
    assert.equal(keep.attrs['aria-pressed'], 'false');
    assert.equal(full.attrs['aria-pressed'], 'true');
    assert.ok(keep.textContent && full.textContent);
    await full.fire('click');
    assert.deepEqual(saved, []);
    await keep.fire('click');
    assert.deepEqual(saved, [['translationDepth', 'keep-terms']]);
  }
});

test('inserted i18n leaves skip descendant walks, layout and equivalent writes; host edits still translate and revert', () => {
  const { doc, body, makeEl, makeText, NodeFilter, emitMutation } = createMiniDom();
  const prev = globalThis.NodeFilter;
  globalThis.NodeFilter = NodeFilter;
  const tr = i18nCore.createDomTranslator(lang => i18nLocales.resolveLocaleBundle(lang));
  try {
    tr.setLanguage('zh-CN', doc);
    const leaf = makeEl('button');
    const text = makeText('Settings');
    let value = text.nodeValue, writes = 0;
    Object.defineProperty(text, 'nodeValue', { get: () => value, set(v) { writes++; value = v; } });
    Object.defineProperty(leaf, 'innerText', { get() { throw new Error('layout read'); } });
    leaf.append(text); body.append(leaf);
    const walker = doc.createTreeWalker;
    doc.createTreeWalker = (root, ...args) => {
      assert.notEqual(root, leaf, 'single text child needs no descendant walker');
      return walker.call(doc, root, ...args);
    };
    const added = [{ type: 'childList', target: body, addedNodes: [leaf] }];
    emitMutation(added);
    assert.notEqual(value, 'Settings');
    emitMutation(added);
    emitMutation([{ type: 'characterData', target: text }]);
    assert.equal(writes, 1, 'observer feedback did not rewrite the translated leaf');
    value = 'Upgrade for access';
    emitMutation([{ type: 'characterData', target: text }]);
    assert.equal(value, '升级以解锁使用');
    tr.destroy();
    assert.equal(value, 'Upgrade for access');
  } finally { globalThis.NodeFilter = prev; }
});

test('AGY v2.39.0 sweep translates local Fork, API Keys, Settings Search, Redesigned Sidebar, Move to Project, and reverts cleanly', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const forkFolder = makeEl('div', { text: 'Fork in Current Folder' });
    const forkWorktree = makeEl('div', { text: 'Fork in New Git Worktree' });
    const forkedFrom = makeEl('span', { text: 'Forked from', attrs: { 'aria-label': 'Forked from Original Chat' } });
    const apiKeys = makeEl('h2', { text: 'API Keys' });
    const searchInput = makeEl('input', { attrs: { placeholder: 'Search settings', 'aria-label': 'Search settings' } });
    const moveToProj = makeEl('div', { text: 'Move to Project' });
    const saveImg = makeEl('div', { text: 'Save Image' });
    const limit5h = makeEl('div', { text: '5-hour usage limit reached' });
    const menu = makeEl('div', { attrs: { role: 'menu' } });
    const standalone = makeEl('span', { text: 'Standalone' });
    const pullReqs = makeEl('span', { text: 'Pull Requests' });
    const subtitle = makeEl('span', { text: 'Subtitle' });
    const subtitles = makeEl('span', { text: 'Subtitles' });
    menu.append(standalone, pullReqs, subtitle, subtitles);
    const proseStandalone = makeEl('p', { text: 'Standalone' });
    body.append(forkFolder, forkWorktree, forkedFrom, apiKeys, searchInput, moveToProj, saveImg, limit5h, menu, proseStandalone);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(forkFolder.textContent, '在当前文件夹中分叉');
    assert.equal(forkWorktree.textContent, '在新 Git 工作树中分叉');
    assert.equal(forkedFrom.textContent, '分叉自');
    assert.equal(forkedFrom.getAttribute('aria-label'), '分叉自 Original Chat');
    assert.equal(apiKeys.textContent, 'API 密钥');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索设置');
    assert.equal(moveToProj.textContent, '移动到项目');
    assert.equal(saveImg.textContent, '保存图片');
    assert.equal(limit5h.textContent, '已达到 5 小时使用限额');
    assert.equal(standalone.textContent, '独立对话');
    assert.equal(pullReqs.textContent, '拉取请求 (PR)');
    assert.equal(subtitle.textContent, '副标题');
    assert.equal(subtitles.textContent, '副标题');
    assert.equal(proseStandalone.textContent, 'Standalone');

    translator.setLanguage('zh-TW', doc);
    assert.equal(forkFolder.textContent, '在目前資料夾建立分支');
    assert.equal(apiKeys.textContent, 'API 金鑰');
    assert.equal(moveToProj.textContent, '移至專案');

    translator.setLanguage('yue', doc);
    assert.equal(forkFolder.textContent, '喺目前資料夾分叉');
    assert.equal(limit5h.textContent, '已經到達 5 個鐘使用上限');

    translator.setLanguage('ja', doc);
    assert.equal(forkFolder.textContent, '現在のフォルダでフォーク');
    assert.equal(apiKeys.textContent, 'API キー');
    assert.equal(searchInput.getAttribute('placeholder'), '設定を検索');
    assert.equal(forkedFrom.getAttribute('aria-label'), 'フォーク元: Original Chat');

    translator.setLanguage('en', doc);
    assert.equal(forkFolder.textContent, 'Fork in Current Folder');
    assert.equal(standalone.textContent, 'Standalone');
    assert.equal(searchInput.getAttribute('placeholder'), 'Search settings');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGY v2.40.1 sweep translates browser tab mute, scroll to top, seasonal touches, snooze, banked resets, subagent counts, and reverts cleanly', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const muteTab = makeEl('button', { text: 'Mute Tab' });
    const unmuteTab = makeEl('button', { text: 'Unmute Tab' });
    const scrollTop = makeEl('button', { text: 'Scroll to Top' });
    const seasonal = makeEl('div', { text: 'Seasonal touches' });
    const banked = makeEl('div', { text: 'Banked Resets' });
    const subagents = makeEl('span', { text: 'Started 3 subagents' });
    const subCount = makeEl('span', { text: '2 subagents' });
    const delSide = makeEl('span', { text: 'Delete side question: Why?' });
    body.append(muteTab, unmuteTab, scrollTop, seasonal, banked, subagents, subCount, delSide);

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(muteTab.textContent, '静音标签页');
    assert.equal(unmuteTab.textContent, '取消静音标签页');
    assert.equal(scrollTop.textContent, '滚动到顶部');
    assert.equal(seasonal.textContent, '季节彩蛋');
    assert.equal(banked.textContent, '已存重置次数');
    assert.equal(subagents.textContent, '已启动 3 个子智能体');
    assert.equal(subCount.textContent, '2 个子智能体');
    assert.equal(delSide.textContent, '删除旁支提问：Why?');

    translator.setLanguage('zh-TW', doc);
    assert.equal(muteTab.textContent, '將分頁靜音');
    assert.equal(scrollTop.textContent, '捲動至頂部');
    assert.equal(subagents.textContent, '已啟動 3 個子代理');

    translator.setLanguage('yue', doc);
    assert.equal(muteTab.textContent, '靜音分頁');
    assert.equal(scrollTop.textContent, '碌到最頂');
    assert.equal(subagents.textContent, '已經開咗 3 個子代理');

    translator.setLanguage('ja', doc);
    assert.equal(muteTab.textContent, 'タブをミュート');
    assert.equal(scrollTop.textContent, '一番上へスクロール');
    assert.equal(subagents.textContent, '3 件のサブエージェントを開始しました');

    translator.setLanguage('en', doc);
    assert.equal(muteTab.textContent, 'Mute Tab');
    assert.equal(scrollTop.textContent, 'Scroll to Top');
    assert.equal(subagents.textContent, 'Started 3 subagents');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('AGY v2.41.1 sweep translates manual plan refresh, upload limits, Reveal, enterprise policies, inline widgets, streaming tool calls, and reverts cleanly', () => {
  const { doc, body, makeEl, NodeFilter, MutationObserver } = createMiniDom();
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MutationObserver;
  try {
    const refreshPlan = makeEl('button', { text: 'Refresh plan and quota' });
    const nowOn = makeEl('div', { text: 'You are now on Google AI Ultra' });
    const nowOnTeam = makeEl('div', { text: 'You are now on Team Premium' });
    const reveal = makeEl('button', { text: 'Show in File Explorer' });
    const uploadLimit = makeEl('div', { text: 'Too many files to upload' });
    const folderLimit = makeEl('div', { text: 'The folder "assets" exceeds the 50 file upload limit.' });
    const inlineWidget = makeEl('span', { text: 'Inline Widget' });
    const orgBlocked = makeEl('span', { text: 'Blocked by Organization Policy' });
    const mcpBlocked = makeEl('span', { text: 'github-mcp blocked by organization policy' });
    const prepTools = makeEl('span', { text: 'Preparing tool calls (4)' });
    const openPlugin = makeEl('button', { text: 'Open the Firecrawl plugin' });
    const outOfQuota = makeEl('span', { text: 'Out of quota · resets in 2h 15m' });
    const thisModelResetSwitch = makeEl('div', {
      text: 'Your quota for this model will reset on Dec 17. Switch to another available model to continue.',
    });
    const thisModelResetsAt = makeEl('div', { text: 'Your quota for this model resets at 4:00 PM.' });
    const namedModelResetsAt = makeEl('div', { text: 'Your quota for Gemini Pro resets at 4:00 PM.' });
    const signInProvider = makeEl('button', { text: 'Sign in to GitHub' });
    const negNotBlocked = makeEl('div', { text: 'This request was not blocked by organization policy' });
    const negWasntBlocked = makeEl('div', { text: "This request wasn't blocked by organization policy" });
    const negUpperNotBlocked = makeEl('div', { text: 'Access NOT blocked by organization policy' });
    const negPageNum = makeEl('div', { text: 'You are now on page 2 of 3.' });
    const negProjectSettings = makeEl('div', { text: 'You are now on Project Settings' });
    const negProfile = makeEl('div', { text: 'You are now on Profile' });
    const negSignInContinue = makeEl('div', { text: 'Sign in to continue.' });
    body.append(
      refreshPlan,
      nowOn,
      nowOnTeam,
      reveal,
      uploadLimit,
      folderLimit,
      inlineWidget,
      orgBlocked,
      mcpBlocked,
      prepTools,
      openPlugin,
      outOfQuota,
      thisModelResetSwitch,
      thisModelResetsAt,
      namedModelResetsAt,
      signInProvider,
      negNotBlocked,
      negWasntBlocked,
      negUpperNotBlocked,
      negPageNum,
      negProjectSettings,
      negProfile,
      negSignInContinue
    );

    const assertNegativesUntouched = () => {
      assert.equal(negNotBlocked.textContent, 'This request was not blocked by organization policy');
      assert.equal(negWasntBlocked.textContent, "This request wasn't blocked by organization policy");
      assert.equal(negUpperNotBlocked.textContent, 'Access NOT blocked by organization policy');
      assert.equal(negPageNum.textContent, 'You are now on page 2 of 3.');
      assert.equal(negProjectSettings.textContent, 'You are now on Project Settings');
      assert.equal(negProfile.textContent, 'You are now on Profile');
      assert.equal(negSignInContinue.textContent, 'Sign in to continue.');
    };

    const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
    translator.setLanguage('zh-CN', doc);
    assert.equal(refreshPlan.textContent, '刷新套餐与配额');
    assert.equal(nowOn.textContent, '你当前已切换至 Google AI Ultra');
    assert.equal(nowOnTeam.textContent, '你当前已切换至 Team Premium');
    assert.equal(reveal.textContent, '在文件资源管理器中显示');
    assert.equal(uploadLimit.textContent, '要上传的文件数量过多');
    assert.equal(folderLimit.textContent, '文件夹“assets”超出了 50 个文件的上传数量限制。');
    assert.equal(inlineWidget.textContent, '内联小组件');
    assert.equal(orgBlocked.textContent, '已被组织策略阻止');
    assert.equal(mcpBlocked.textContent, 'github-mcp 已被组织策略阻止');
    assert.equal(prepTools.textContent, '正在准备工具调用 (4)');
    assert.equal(openPlugin.textContent, '打开 Firecrawl 插件');
    assert.equal(outOfQuota.textContent, '配额已用尽 · 2小时15分钟后重置');
    assert.equal(thisModelResetSwitch.textContent, '此模型的配额将于 Dec 17 重置，请切换至其他可用模型继续。');
    assert.equal(thisModelResetsAt.textContent, '此模型的配额将于 4:00 PM 重置。');
    assert.equal(namedModelResetsAt.textContent, 'Gemini Pro 的配额将于 4:00 PM 重置。');
    assert.equal(signInProvider.textContent, '登录 GitHub');
    assertNegativesUntouched();

    translator.setLanguage('zh-TW', doc);
    assert.equal(refreshPlan.textContent, '重新整理方案與配額');
    assert.equal(nowOn.textContent, '您目前已切換至 Google AI Ultra');
    assert.equal(nowOnTeam.textContent, '您目前已切換至 Team Premium');
    assert.equal(reveal.textContent, '在檔案總管中顯示');
    assert.equal(mcpBlocked.textContent, 'github-mcp 已被組織原則封鎖');
    assert.equal(prepTools.textContent, '正在準備工具呼叫 (4)');
    assert.equal(openPlugin.textContent, '開啟 Firecrawl 外掛');
    assert.equal(thisModelResetSwitch.textContent, '此模型的配額將於 Dec 17 重設，請切換至其他可用模型繼續。');
    assert.equal(thisModelResetsAt.textContent, '此模型的配額將於 4:00 PM 重設。');
    assert.equal(signInProvider.textContent, '登入 GitHub');
    assertNegativesUntouched();

    translator.setLanguage('yue', doc);
    assert.equal(refreshPlan.textContent, '重新整理方案同配額');
    assert.equal(nowOn.textContent, '你而家已經轉咗做 Google AI Ultra');
    assert.equal(nowOnTeam.textContent, '你而家已經轉咗做 Team Premium');
    assert.equal(uploadLimit.textContent, '要上載嘅檔案太多');
    assert.equal(mcpBlocked.textContent, 'github-mcp 俾組織策略封鎖咗');
    assert.equal(prepTools.textContent, '準備緊工具呼叫 (4)');
    assert.equal(openPlugin.textContent, '打開 Firecrawl 插件');
    assert.equal(thisModelResetSwitch.textContent, '呢個模型嘅配額會喺 Dec 17 重設，請轉用其他可用模型繼續。');
    assert.equal(thisModelResetsAt.textContent, '呢個模型嘅配額將於 4:00 PM 重設。');
    assert.equal(signInProvider.textContent, '登入 GitHub');
    assertNegativesUntouched();

    translator.setLanguage('ja', doc);
    assert.equal(refreshPlan.textContent, 'プランとクォータを更新');
    assert.equal(nowOn.textContent, '現在のプランが Google AI Ultra に更新されました');
    assert.equal(nowOnTeam.textContent, '現在のプランが Team Premium に更新されました');
    assert.equal(inlineWidget.textContent, 'インラインウィジェット');
    assert.equal(mcpBlocked.textContent, 'github-mcp は組織ポリシーによりブロックされています');
    assert.equal(prepTools.textContent, 'ツール呼び出しを準備中 (4)');
    assert.equal(openPlugin.textContent, 'Firecrawl プラグインを開く');
    assert.equal(thisModelResetSwitch.textContent, 'このモデルのクォータは Dec 17 にリセットされます。別の利用可能なモデルに切り替えて続行してください。');
    assert.equal(thisModelResetsAt.textContent, 'このモデルのクォータは 4:00 PM にリセットされます。');
    assert.equal(signInProvider.textContent, 'GitHub にログイン');
    assertNegativesUntouched();

    translator.setLanguage('en', doc);
    assert.equal(refreshPlan.textContent, 'Refresh plan and quota');
    assert.equal(folderLimit.textContent, 'The folder "assets" exceeds the 50 file upload limit.');
    assert.equal(prepTools.textContent, 'Preparing tool calls (4)');
    assert.equal(outOfQuota.textContent, 'Out of quota · resets in 2h 15m');
    assert.equal(thisModelResetsAt.textContent, 'Your quota for this model resets at 4:00 PM.');
    assert.equal(signInProvider.textContent, 'Sign in to GitHub');
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('detectOfficialHostLocale and createDomTranslator yield automatically when Antigravity official i18n is active and resume on switch back to en', () => {
  assert.equal(i18nCore.detectOfficialHostLocale({}), '');
  assert.equal(i18nCore.detectOfficialHostLocale({ chrome: { i18n: { getUILanguage: () => 'en', getMessage: () => '' } } }), '');
  assert.equal(i18nCore.detectOfficialHostLocale({ chrome: { i18n: { getUILanguage: () => 'en-US', getMessage: () => '' } } }), '');
  assert.equal(i18nCore.detectOfficialHostLocale({ chrome: { i18n: { getUILanguage: () => 'zh-CN', getMessage: () => '' } } }), 'zh-CN');
  assert.equal(i18nCore.detectOfficialHostLocale({ chrome: { i18n: { getUILanguage: () => 'ja', getMessage: () => '' } } }), 'ja');

  const dom = createMiniDom();
  const { doc, makeEl, NodeFilter, MockMutationObserver } = dom;
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MockMutationObserver;

  let hostUiLang = 'en';
  doc.defaultView.chrome = {
    i18n: {
      getUILanguage: () => hostUiLang,
      getMessage: (id) => String(id || ''),
    },
  };

  try {
    const btn = makeEl('button', { text: 'Preferences' });
    const badge = makeEl('span', { text: 'Needs review' });
    const toolBtn = makeEl('button', { text: 'Show tool arguments' });
    doc.body.append(btn, badge, toolBtn);

    const translator = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    // 1. Official i18n off ('en'): Claude Studio translates v2.42.0 strings normally
    translator.setLanguage('zh-CN', doc);
    assert.equal(btn.textContent, '偏好设置');
    assert.equal(badge.textContent, '待审核');
    assert.equal(toolBtn.textContent, '显示工具参数');
    assert.equal(doc.documentElement.getAttribute('lang'), 'zh-CN');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);
    assert.equal(translator.yieldedToOfficial, false);

    // 2. Official i18n activates ('ja') and sets html[lang]="ja": Claude Studio yields immediately & preserves html[lang]
    hostUiLang = 'ja';
    doc.documentElement.setAttribute('lang', 'ja');
    translator.setLanguage('zh-CN', doc, true);
    assert.equal(btn.textContent, 'Preferences');
    assert.equal(badge.textContent, 'Needs review');
    assert.equal(toolBtn.textContent, 'Show tool arguments');
    assert.equal(doc.documentElement.getAttribute('lang'), 'ja', 'must not clobber official host html[lang]');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), 'ja');
    assert.equal(translator.yieldedToOfficial, true);
    assert.equal(translator.officialHostLocale, 'ja');
    assert.equal(translator.stats().yieldedToOfficial, true);

    // 3. Reverting while official i18n is active must still preserve html[lang]
    translator.revert(doc);
    assert.equal(doc.documentElement.getAttribute('lang'), 'ja');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);

    // 4. Official i18n switches back to 'en': Claude Studio resumes translating cleanly
    hostUiLang = 'en';
    doc.documentElement.setAttribute('lang', 'en');
    translator.setLanguage('zh-CN', doc, true);
    assert.equal(btn.textContent, '偏好设置');
    assert.equal(badge.textContent, '待审核');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);
    assert.equal(translator.yieldedToOfficial, false);

    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('Sidecar Settings Language & Translation renders 5-locale official i18n sunset banner with unseen red badge lifecycle', () => {
  const locPath = path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'localization.js');
  const formPath = path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'settings-form.js');
  const tabsPath = path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'tabs.js');
  const cssPath = path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'styles', 'translation.css');
  const layoutCssPath = path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'styles', 'settings-layout.css');
  const locSrc = fs.readFileSync(locPath, 'utf8');
  const formSrc = fs.readFileSync(formPath, 'utf8');
  const tabsSrc = fs.readFileSync(tabsPath, 'utf8');
  const cssSrc = fs.readFileSync(cssPath, 'utf8');
  const layoutCssSrc = fs.readFileSync(layoutCssPath, 'utf8');
  const titleLines = locSrc.match(/officialI18nBannerTitle:\s*'[^']+'/g) || [];
  const noteLines = locSrc.match(/officialI18nNote:\s*'[^']+'/g) || [];
  assert.equal(titleLines.length, 5, 'officialI18nBannerTitle must be localized in all 5 languages');
  assert.equal(noteLines.length, 5, 'officialI18nNote must be localized in all 5 languages');
  for (const line of noteLines) {
    assert.match(line, /(?:自身面板|on-demand translation|オンデマンド翻訳)/, `missing panel/on-demand note in ${line}`);
  }
  assert.match(formSrc, /data-role.*official-i18n-note/);
  assert.match(formSrc, /i18n-sunset-banner/);
  assert.match(tabsSrc, /I18N_SUNSET_SEEN_STORAGE_KEY/);
  assert.match(tabsSrc, /settings-rail-alert/);
  assert.match(cssSrc, /overflow-wrap:\s*anywhere/);
  assert.match(layoutCssSrc, /\.settings-rail-alert\b/);
});

test('P1-1 & P2-1: official yield preserves identical host-mutated text/attrs, reverts untouched stale nodes, and re-baselines origHtmlLang', () => {
  const dom = createMiniDom();
  const { doc, makeEl, NodeFilter } = dom;
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  const observers = [];

  class TrackingMO {
    constructor(cb) {
      this.cb = cb;
      this.pending = [];
      this.active = false;
      observers.push(this);
    }
    observe() {
      this.active = true;
    }
    disconnect() {
      this.active = false;
      this.pending = [];
    }
    queue(rec) {
      if (this.active) this.pending.push(rec);
    }
    takeRecords() {
      const out = this.pending.slice();
      this.pending = [];
      return out;
    }
    flush() {
      const recs = this.takeRecords();
      if (recs.length && this.active) this.cb(recs);
    }
  }

  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = TrackingMO;
  doc.defaultView.MutationObserver = TrackingMO;
  // Start with NO lang attribute on <html> to test P2-1 re-baselining
  doc.documentElement.removeAttribute('lang');

  let hostUiLang = 'en';
  doc.defaultView.chrome = {
    i18n: {
      getUILanguage: () => hostUiLang,
      getMessage: (id) => String(id || ''),
    },
  };

  try {
    const sameBtn = makeEl('button', { text: 'Preferences', attrs: { title: 'Preferences' } });
    const diffBtn = makeEl('button', { text: 'Needs review', attrs: { 'aria-label': 'Needs review' } });
    const untouchedBtn = makeEl('button', { text: 'Show tool arguments' });
    doc.body.append(sameBtn, diffBtn, untouchedBtn);

    const translator = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    translator.setLanguage('zh-CN', doc);
    assert.equal(sameBtn.textContent, '偏好设置');
    assert.equal(sameBtn.getAttribute('title'), '偏好设置');
    assert.equal(diffBtn.textContent, '待审核');
    assert.equal(untouchedBtn.textContent, '显示工具参数');

    // Host activates official zh-CN and mutates sameBtn with IDENTICAL text/attr and diffBtn with DIFFERENT text/attr
    const activeMo = observers.find((o) => o.active);
    assert.ok(activeMo);
    hostUiLang = 'zh-CN';
    doc.documentElement.setAttribute('lang', 'zh-CN');
    sameBtn.childNodes[0].nodeValue = '偏好设置';
    activeMo.queue({ type: 'characterData', target: sameBtn.childNodes[0] });
    sameBtn.setAttribute('title', '偏好设置');
    activeMo.queue({ type: 'attributes', target: sameBtn, attributeName: 'title' });
    diffBtn.childNodes[0].nodeValue = '需要审核';
    activeMo.queue({ type: 'characterData', target: diffBtn.childNodes[0] });
    diffBtn.setAttribute('aria-label', '需要审核');
    activeMo.queue({ type: 'attributes', target: diffBtn, attributeName: 'aria-label' });
    // untouchedBtn was NOT re-rendered by host

    // Triggering yield via setLanguage drains takeRecords() so sameBtn keeps official "偏好设置",
    // diffBtn keeps official "需要审核", and untouchedBtn reverts stale plugin text back to English!
    translator.setLanguage('zh-CN', doc, true);
    assert.equal(sameBtn.textContent, '偏好设置', 'identical official text must NOT be reverted to English');
    assert.equal(sameBtn.getAttribute('title'), '偏好设置', 'identical official attr must NOT be reverted to English');
    assert.equal(diffBtn.textContent, '需要审核');
    assert.equal(diffBtn.getAttribute('aria-label'), '需要审核');
    assert.equal(untouchedBtn.textContent, 'Show tool arguments', 'untouched stale node must revert');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), 'zh-CN');

    // Switch official zh-CN -> ja -> en-US (P2-1: fresh baseline must be en-US, not original null!)
    hostUiLang = 'ja';
    doc.documentElement.setAttribute('lang', 'ja');
    translator.setLanguage('zh-CN', doc, true);
    assert.equal(doc.documentElement.getAttribute('lang'), 'ja');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), 'ja');

    hostUiLang = 'en-US';
    doc.documentElement.setAttribute('lang', 'en-US');
    sameBtn.childNodes[0].nodeValue = 'Preferences';
    translator.setLanguage('zh-CN', doc, true);
    assert.equal(sameBtn.textContent, '偏好设置');
    assert.equal(doc.documentElement.getAttribute('lang'), 'zh-CN');

    // Destroy must restore fresh host baseline 'en-US', NOT delete lang attribute
    translator.destroy();
    assert.equal(doc.documentElement.getAttribute('lang'), 'en-US');
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('P1-2: Swarm mountSidecar observes html[lang] for runtime official i18n yield and resume without refreshConfig', () => {
  const dom = createMiniDom();
  const { doc, makeEl, NodeFilter } = dom;
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  const prevCore = globalThis.__agCsI18nCore;
  const prevLocales = globalThis.__agCsLocales;

  const langObservers = [];
  class SidecarMO {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.target = null;
      this.filter = null;
      langObservers.push(this);
    }
    observe(target, opts) {
      this.active = true;
      this.target = target;
      this.filter = opts?.attributeFilter || null;
    }
    disconnect() {
      this.active = false;
    }
    takeRecords() {
      return [];
    }
    trigger(recs = []) {
      if (this.active) this.cb(recs);
    }
  }

  let hostUiLang = 'en';
  const mockWin = {
    location: { href: 'plugin://swarm--board-1/' },
    chrome: {
      i18n: {
        getUILanguage: () => hostUiLang,
        getMessage: (id) => String(id || ''),
      },
    },
  };
  doc.defaultView = mockWin;
  mockWin.MutationObserver = SidecarMO;

  globalThis.window = mockWin;
  globalThis.document = doc;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = SidecarMO;
  globalThis.__agCsI18nCore = i18nCore;
  globalThis.__agCsLocales = i18nLocales;

  try {
    const btn = makeEl('button', { text: 'Preferences' });
    doc.body.append(btn);

    const api = sidecarCore.mountSidecar({ language: 'zh-CN', codeHash: 'h1' });
    assert.equal(btn.textContent, '偏好设置');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);

    const rootLangObs = langObservers.find((o) => o.active && o.target === doc.documentElement && o.filter?.includes('lang'));
    assert.ok(rootLangObs, 'mountSidecar must attach a lang MutationObserver on documentElement');

    // Switch official locale to zh-CN and notify ONLY the lang observer (NO refreshConfig call!)
    hostUiLang = 'zh-CN';
    doc.documentElement.setAttribute('lang', 'zh-CN');
    rootLangObs.trigger([{ type: 'attributes', target: doc.documentElement, attributeName: 'lang' }]);
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), 'zh-CN');
    assert.equal(mockWin.__agCsI18n.yieldedToOfficial, true);

    // Switch back to en via lang observer only -> automatically resumes translating
    hostUiLang = 'en';
    doc.documentElement.setAttribute('lang', 'en');
    rootLangObs.trigger([{ type: 'attributes', target: doc.documentElement, attributeName: 'lang' }]);
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);
    assert.equal(mockWin.__agCsI18n.yieldedToOfficial, false);
    assert.equal(btn.textContent, '偏好设置');

    api.destroy();
    assert.equal(rootLangObs.active, false, 'destroy must disconnect officialLangObserver');
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
    globalThis.__agCsI18nCore = prevCore;
    globalThis.__agCsLocales = prevLocales;
  }
});

test('AGY v2.42.0 new UI strings translate across all 4 locales while protecting code/editor/user-message/project-name zones', () => {
  const dom = createMiniDom();
  const { doc, makeEl, NodeFilter, MockMutationObserver } = dom;
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MockMutationObserver;

  try {
    // Positive UI chrome controls
    const prefs = makeEl('button', { text: 'Preferences' });
    const review = makeEl('button', { text: 'Needs review' });
    const showArgs = makeEl('button', { text: 'Show tool arguments' });
    const hideArgs = makeEl('button', { text: 'Hide tool arguments' });
    const autoBadge = makeEl('span', { text: 'Managed by an automation' });
    const voiceErr = makeEl('div', { text: 'Voice dictation failed. Please try again.' });

    // Negative protected containers
    const codeEl = makeEl('code', { text: 'Preferences' });
    const preEl = makeEl('pre', { text: 'System UI' });
    const monaco = makeEl('div', { className: 'monaco-editor' });
    const monacoSpan = makeEl('span', { text: 'Needs review' });
    monaco.append(monacoSpan);
    const userMsg = makeEl('div', { attrs: { 'data-testid': 'user-message-content' } });
    const userP = makeEl('p', { text: 'Preferences' });
    userMsg.append(userP);
    const projHdr = makeEl('div', { attrs: { 'data-testid': 'project-header' } });
    const projSpan = makeEl('span', { text: 'System UI' });
    projHdr.append(projSpan);

    doc.body.append(prefs, review, showArgs, hideArgs, autoBadge, voiceErr, codeEl, preEl, monaco, userMsg, projHdr);

    const assertProtectedUntouched = () => {
      assert.equal(codeEl.textContent, 'Preferences');
      assert.equal(preEl.textContent, 'System UI');
      assert.equal(monacoSpan.textContent, 'Needs review');
      assert.equal(userP.textContent, 'Preferences');
      assert.equal(projSpan.textContent, 'System UI');
    };

    const translator = i18nCore.createDomTranslator((lang) => i18nLocales.resolveLocaleBundle(lang));
    const expectedByLang = {
      'zh-CN': ['偏好设置', '待审核', '显示工具参数', '隐藏工具参数', '由自动化托管', '语音听写失败，请重试。'],
      'zh-TW': ['偏好設定', '待審核', '顯示工具參數', '隱藏工具參數', '由自動化託管', '語音聽寫失敗，請重試。'],
      yue: ['偏好設定', '待審核', '顯示工具參數', '隱藏工具參數', '由自動化託管', '語音聽寫失敗，請再試過。'],
      ja: ['環境設定', '要確認', 'ツール引数を表示', 'ツール引数を非表示', 'オートメーションで管理', '音声入力に失敗しました。もう一度お試しください。'],
    };

    for (const [lang, expected] of Object.entries(expectedByLang)) {
      translator.setLanguage(lang, doc);
      assert.deepEqual(
        [prefs.textContent, review.textContent, showArgs.textContent, hideArgs.textContent, autoBadge.textContent, voiceErr.textContent],
        expected,
        `${lang} v2.42.0 translations mismatch`
      );
      assertProtectedUntouched();
    }

    translator.setLanguage('en', doc);
    assert.equal(prefs.textContent, 'Preferences');
    assert.equal(review.textContent, 'Needs review');
    assert.equal(showArgs.textContent, 'Show tool arguments');
    assertProtectedUntouched();
    translator.destroy();
  } finally {
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
  }
});

test('P1-R1 & P2-R1: fast en -> ja -> en bounce self-heals in Swarm and main runtime, and own pending writes never masquerade as host takeover', () => {
  const dom = createMiniDom();
  const { doc, makeEl, NodeFilter } = dom;
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNF = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  const prevCore = globalThis.__agCsI18nCore;
  const prevLocales = globalThis.__agCsLocales;

  const allMos = [];
  class MultiMO {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.target = null;
      this.filter = null;
      this.pending = [];
      allMos.push(this);
    }
    observe(target, opts) {
      this.active = true;
      this.target = target;
      this.filter = opts?.attributeFilter || null;
    }
    disconnect() {
      this.active = false;
      this.pending = [];
    }
    queue(rec) {
      if (this.active) this.pending.push(rec);
    }
    takeRecords() {
      const out = this.pending.slice();
      this.pending = [];
      return out;
    }
    trigger(recs = []) {
      if (this.active) this.cb(recs);
    }
  }

  let hostUiLang = 'en';
  const mockWin = {
    location: { href: 'plugin://swarm--board-2/' },
    chrome: {
      i18n: {
        getUILanguage: () => hostUiLang,
        getMessage: (id) => String(id || ''),
      },
    },
  };
  doc.defaultView = mockWin;
  mockWin.MutationObserver = MultiMO;

  globalThis.window = mockWin;
  globalThis.document = doc;
  globalThis.NodeFilter = NodeFilter;
  globalThis.MutationObserver = MultiMO;
  globalThis.__agCsI18nCore = i18nCore;
  globalThis.__agCsLocales = i18nLocales;

  try {
    const btn = makeEl('button', { text: 'Preferences' });
    doc.body.append(btn);

    const api = sidecarCore.mountSidecar({ language: 'zh-CN', codeHash: 'h2' });
    assert.equal(btn.textContent, '偏好设置');

    // Find both observers: domTranslator's observer (target=doc) and sidecar's root lang observer (target=html)
    const trObs = allMos.find((o) => o.active && o.target === doc);
    const rootLangObs = allMos.find((o) => o.active && o.target === doc.documentElement);
    assert.ok(trObs && rootLangObs);

    // 1. P2-R1: plugin dynamically translates a newly added node (creates an unconsumed own write),
    //    then host immediately switches to 'ja' WITHOUT touching that node -> must revert, NOT keep stale Chinese!
    const dynBtn = makeEl('button', { text: 'Needs review', attrs: { title: 'Needs review' } });
    doc.body.append(dynBtn);
    trObs.trigger([{ type: 'childList', target: doc.body, addedNodes: [dynBtn] }]);
    assert.equal(dynBtn.textContent, '待审核');
    assert.equal(dynBtn.getAttribute('title'), '待审核');

    // Now host switches to 'ja' while plugin's own characterData/attribute records are still in the batch
    hostUiLang = 'ja';
    doc.documentElement.setAttribute('lang', 'ja');
    trObs.trigger([
      { type: 'characterData', target: dynBtn.childNodes[0] },
      { type: 'attributes', target: dynBtn, attributeName: 'title' },
      { type: 'attributes', target: doc.documentElement, attributeName: 'lang' },
    ]);
    // Translator yielded early in microtask; dynBtn MUST revert to English because those records were plugin's own writes!
    assert.equal(mockWin.__agCsI18n.officialHostLocale, 'ja');
    assert.equal(dynBtn.textContent, 'Needs review', 'own pending write must not masquerade as host takeover');
    assert.equal(dynBtn.getAttribute('title'), 'Needs review', 'own pending attr write must not masquerade as host takeover');
    assert.equal(btn.textContent, 'Preferences');

    // 2. P1-R1: BEFORE rootLangObs ever saw 'ja', host bounces straight back to 'en'!
    //    lastOfficialHostLocale in mountSidecar is still '', while domTranslator.officialHostLocale is 'ja'.
    //    Triggering rootLangObs (or refreshConfig) MUST self-heal and resume zh-CN translation!
    hostUiLang = 'en';
    doc.documentElement.setAttribute('lang', 'en');
    rootLangObs.trigger([{ type: 'attributes', target: doc.documentElement, attributeName: 'lang' }]);
    assert.equal(mockWin.__agCsI18n.officialHostLocale, '', 'must self-heal out of stale ja yield');
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-i18n-yield'), null);
    assert.equal(btn.textContent, '偏好设置', 'must resume translating after en -> ja -> en bounce');
    assert.equal(dynBtn.textContent, '待审核');

    // 3. Also verify host writing identical text AFTER plugin's own write IS preserved (2 records: own + host)
    const trObs2 = allMos.filter((o) => o.active && o.target === doc).pop();
    const sameBtn = makeEl('button', { text: 'Show tool arguments' });
    doc.body.append(sameBtn);
    trObs2.trigger([{ type: 'childList', target: doc.body, addedNodes: [sameBtn] }]);
    assert.equal(sameBtn.textContent, '显示工具参数');
    hostUiLang = 'zh-CN';
    doc.documentElement.setAttribute('lang', 'zh-CN');
    sameBtn.childNodes[0].nodeValue = '显示工具参数'; // host writes identical text
    trObs2.trigger([
      { type: 'characterData', target: sameBtn.childNodes[0] }, // plugin's own unconsumed record
      { type: 'characterData', target: sameBtn.childNodes[0] }, // host's identical-text takeover record
    ]);
    assert.equal(sameBtn.textContent, '显示工具参数', 'host identical takeover after own write must be preserved');
    assert.equal(btn.textContent, 'Preferences', 'untouched node reverts');

    api.destroy();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.NodeFilter = prevNF;
    globalThis.MutationObserver = prevMO;
    globalThis.__agCsI18nCore = prevCore;
    globalThis.__agCsLocales = prevLocales;
  }
});
