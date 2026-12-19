import { readStudioServerSource } from './helpers/studio-server-source.mjs';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cdp = require(path.join(root, 'src', 'cdp.js'));
const i18nCore = require(path.join(root, 'src', 'i18n-core.js'));
const css = cdp.readCss();
const runtime = cdp.readRuntimeBundle();
const csClient = fs.readFileSync(path.join(root, 'installer', 'windows', 'common', 'CdpClient.cs'), 'utf8');

function makeThrowingDocument() {
  return new Proxy(
    {},
    {
      get(_t, prop) {
        throw new Error(`Unexpected DOM access during early skip: document.${String(prop)}`);
      },
    }
  );
}

function runInjectInSandbox({ location, isSubFrame = false, throwingDoc = true }) {
  const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  const topWin = isSubFrame ? {} : null;
  const win = {};
  win.top = isSubFrame ? topWin : win;
  const listeners = [];
  const doc = throwingDoc
    ? makeThrowingDocument()
    : {
        title: 'Antigravity',
        readyState: 'loading',
        documentElement: null,
        head: null,
        querySelector: () => null,
        addEventListener: (ev, fn) => listeners.push([ev, fn]),
        removeEventListener: () => {},
      };
  const sandbox = {
    location,
    window: win,
    document: doc,
    URL,
    console,
  };
  sandbox.globalThis = sandbox;
  const res = vm.runInNewContext(expr, sandbox);
  return { res, listeners };
}

function runConfigScriptInSandbox({ location, isSubFrame = false, expectedHash = 'abc123', legacyControllerOnly = false }) {
  const cfgExpr = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG, expectedHash);
  const topWin = isSubFrame ? {} : null;
  let refreshCalls = 0;
  let legacyRefreshCalls = 0;
  const controller = {
    codeHash: expectedHash,
    refreshConfig: () => {
      legacyRefreshCalls += 1;
    },
    getState: () => ({ ok: true }),
  };
  if (!legacyControllerOnly) {
    controller.refreshDelta = () => {
      refreshCalls += 1;
      return true;
    };
  }
  const win = { __agClaudeStudio: controller };
  win.top = isSubFrame ? topWin : win;
  const sandbox = {
    location,
    window: win,
    document: makeThrowingDocument(),
    URL,
    console,
  };
  sandbox.globalThis = sandbox;
  const res = vm.runInNewContext(cfgExpr, sandbox);
  return { res, refreshCalls, legacyRefreshCalls, overrideCfg: sandbox.__agCsOverrideConfig };
}

test('buildInjectExpression and buildConfigScriptExpression share identical early-skip guard without touching DOM or writing config', () => {
  const blockedCases = [
    { name: 'about:blank', location: { protocol: 'about:', href: 'about:blank' }, isSubFrame: true },
    { name: 'about:srcdoc', location: { protocol: 'about:', href: 'about:srcdoc' }, isSubFrame: true },
    { name: 'blob PDF iframe', location: { protocol: 'blob:', href: 'blob:https://127.0.0.1:1446/abc-123' }, isSubFrame: true },
    { name: 'Chromium PDF viewer extension', location: { protocol: 'chrome-extension:', href: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html' }, isSubFrame: true },
    { name: 'data iframe', location: { protocol: 'data:', href: 'data:text/html,<h1>hi</h1>' }, isSubFrame: true },
    { name: 'non-swarm plugin iframe', location: { protocol: 'plugin:', hostname: 'agy-claude-studio--studio-4541', href: 'plugin://agy-claude-studio--studio-4541/' }, isSubFrame: true },
    { name: 'file sub-frame', location: { protocol: 'file:', pathname: '/C:/docs/report.pdf', href: 'file:///C:/docs/report.pdf' }, isSubFrame: true },
    { name: 'top-level file PDF', location: { protocol: 'file:', pathname: '/C:/docs/report.pdf', href: 'file:///C:/docs/report.pdf' }, isSubFrame: false },
    { name: 'top-level file PDF without pathname field', location: { protocol: 'file:', href: 'file:///C:/docs/report.pdf?page=2' }, isSubFrame: false },
    { name: 'non-chat loopback iframe', location: { protocol: 'https:', hostname: '127.0.0.1', pathname: '/preview/foo', href: 'https://127.0.0.1:1446/preview/foo' }, isSubFrame: true },
    { name: 'query-only /c/<uuid> loopback preview iframe', location: { protocol: 'https:', hostname: '127.0.0.1', pathname: '/preview', search: '?source=/c/12345678-1234-1234-1234-123456789abc', href: 'https://127.0.0.1:1446/preview?source=/c/12345678-1234-1234-1234-123456789abc' }, isSubFrame: true },
    { name: 'external https iframe', location: { protocol: 'https:', hostname: 'example.com', pathname: '/c/12345678-1234-1234-1234-123456789abc', href: 'https://example.com/c/12345678-1234-1234-1234-123456789abc' }, isSubFrame: true },
  ];

  for (const tc of blockedCases) {
    const inj = runInjectInSandbox({ ...tc, throwingDoc: true });
    assert.equal(inj.res.status, 'skipped-non-host', `inject: ${tc.name} must return skipped-non-host`);

    const cfg = runConfigScriptInSandbox(tc);
    assert.equal(cfg.res, null, `config: ${tc.name} must return null`);
    assert.equal(cfg.overrideCfg, undefined, `config: ${tc.name} must not write __agCsOverrideConfig`);
    assert.equal(cfg.refreshCalls, 0, `config: ${tc.name} must not invoke refreshConfig()`);
  }

  const allowedCases = [
    { name: 'top-level file workbench with .pdf in query param', location: { protocol: 'file:', pathname: '/C:/app/workbench.html', search: '?resource=file:///C:/docs/a.pdf', href: 'file:///C:/app/workbench.html?resource=file:///C:/docs/a.pdf' }, isSubFrame: false },
    { name: 'loopback chat iframe', location: { protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/12345678-1234-1234-1234-123456789abc', href: 'https://127.0.0.1:1446/c/12345678-1234-1234-1234-123456789abc' }, isSubFrame: true },
    { name: 'loopback extensionView iframe', location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/', search: '?extensionView=1', href: 'http://127.0.0.1:1446/?extensionView=1' }, isSubFrame: true },
    { name: 'swarm plugin iframe', location: { protocol: 'plugin:', hostname: 'swarm--session-1', href: 'plugin://swarm--session-1/' }, isSubFrame: true },
    { name: 'missing location object', location: undefined, isSubFrame: false },
  ];

  for (const tc of allowedCases) {
    const inj = runInjectInSandbox({ ...tc, throwingDoc: false });
    assert.notEqual(inj.res.status, 'skipped-non-host', `inject: ${tc.name} must pass early guard`);

    const cfg = runConfigScriptInSandbox(tc);
    assert.equal(cfg.res?.status, 'refreshed', `config: ${tc.name} must pass early guard and refresh`);
    assert.equal(cfg.refreshCalls, 1, `config: ${tc.name} must invoke refreshDelta()`);
    assert.equal(cfg.legacyRefreshCalls, 0, `config: ${tc.name} must not fall back to legacy refreshConfig()`);
    assert.ok(cfg.overrideCfg && typeof cfg.overrideCfg === 'object' && cfg.overrideCfg._d === 1, `config: ${tc.name} must write __agCsOverrideConfig`);

    const legacy = runConfigScriptInSandbox({ ...tc, legacyControllerOnly: true });
    assert.equal(legacy.res, undefined, `config: ${tc.name} legacy controller without refreshDelta must trigger full fallback`);
    assert.equal(legacy.legacyRefreshCalls, 0, `config: ${tc.name} legacy refreshConfig must not be invoked with _d:1 delta`);
  }
});

test('C# CDP client embeds the same early frame skip guard in both inject and config scripts', () => {
  assert.ok(csClient.includes('FrameEarlySkipGuardJs'), 'CdpClient.cs must define FrameEarlySkipGuardJs');
  assert.ok(csClient.includes('if (shouldSkipEarlyFrame) return null;'), 'CdpClient.cs BuildConfigScriptExpression must early-skip');
  assert.ok(csClient.includes("if (shouldSkipEarlyFrame) return { version:"), 'CdpClient.cs BuildInjectExpression must early-skip');
});

test('i18n-core skips PDF subtree mutations before enumerating addedNodes and narrows .textLayer to PDF containers', () => {
  let moCallback = null;
  class FakeMO {
    constructor(cb) {
      moCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  function makeMiniEl(tag, classes = [], attrs = {}, parent = null) {
    const classSet = new Set(classes);
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      isConnected: true,
      parentElement: parent,
      children: [],
      childNodes: [],
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      removeAttribute: (k) => attrMap.delete(k),
      matches(sel) {
        return sel.split(',').some((raw) => {
          const s = raw.trim();
          if (!s) return false;
          if (s.includes(' ')) {
            const parts = s.split(/\s+/);
            if (!this.matches(parts[parts.length - 1])) return false;
            let cur = this.parentElement;
            while (cur) {
              if (cur.matches(parts[0])) return true;
              cur = cur.parentElement;
            }
            return false;
          }
          if (s.startsWith('.')) return classSet.has(s.slice(1));
          const attrMatch = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (attrMatch) {
            const val = this.getAttribute(attrMatch[1]);
            return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
          }
          return this.tagName === s.toUpperCase();
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll: () => [],
    };
    if (parent) {
      parent.children.push(el);
      parent.childNodes.push(el);
    }
    return el;
  }

  const rootEl = makeMiniEl('div');
  const pdfViewport = makeMiniEl('div', ['pdf-viewport'], {}, rootEl);
  const pdfTextLayer = makeMiniEl('div', ['textLayer'], {}, pdfViewport);
  const nonPdfTextLayer = makeMiniEl('div', ['textLayer'], {}, rootEl);
  const nonPdfText = { nodeType: 3, nodeValue: 'Settings', parentElement: nonPdfTextLayer, isConnected: true };
  nonPdfTextLayer.childNodes.push(nonPdfText);

  const fakeDoc = {
    nodeType: 9,
    documentElement: makeMiniEl('html'),
    defaultView: { MutationObserver: FakeMO },
    createTreeWalker: () => ({ nextNode: () => false, currentNode: null }),
  };

  const prevNodeFilter = globalThis.NodeFilter;
  const prevMO = globalThis.MutationObserver;
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  globalThis.MutationObserver = FakeMO;
  try {
    const translator = i18nCore.createDomTranslator((lang) =>
      lang === 'zh-CN' ? { dict: { Settings: '设置' }, rules: [], timeRules: [], sentences: [] } : null
    );
    translator.setLanguage('zh-CN', fakeDoc);
    assert.equal(typeof moCallback, 'function');

    let accessedPdfAddedNodes = false;
    const pdfRecord = {
      type: 'childList',
      target: pdfTextLayer,
      get addedNodes() {
        accessedPdfAddedNodes = true;
        throw new Error('i18n-core must skip PDF target before enumerating addedNodes');
      },
    };
    moCallback([pdfRecord]);
    assert.equal(accessedPdfAddedNodes, false, 'PDF mutation must be pruned before reading addedNodes');

    // A non-PDF .textLayer must NOT be opted out.
    moCallback([{ type: 'characterData', target: nonPdfText }]);
    assert.equal(nonPdfText.nodeValue, '设置', 'non-PDF .textLayer should still be translated');

    translator.destroy();
  } finally {
    if (prevNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = prevNodeFilter;
    if (prevMO === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = prevMO;
  }
});

test('style.css eliminates document-wide expensive :has() rules, universal * scrollbar, aux-pane-split :has(), isolates crab animation, and preserves PDF viewport hidden scrollbar', () => {
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/html\[data-ag-cs-style\]\[data-ag-cs-gemini-loader="on"\]\s*:has\(/.test(css), false, 'no universal *:has() for gemini loader');
  assert.equal(/html\[data-ag-cs-style\]:has\(\[data-testid="conversation-view"\] \.ag-cs-crab\)/.test(css), false, 'no root html:has(... .ag-cs-crab)');
  assert.equal(/:has\(~\s*\*/.test(css), false, 'no general-sibling universal :has(~ * ...) rules');
  assert.equal(/html\[data-ag-cs-style\]\s*\*\s*\{/.test(css), false, 'no universal html[data-ag-cs-style] * rule matching thousands of PDF text spans');
  assert.equal(/\[data-testid="aux-pane-split"\][^\n{]*:has\(/.test(css), false, 'no :has() on [data-testid="aux-pane-split"] wrapping fileView/PDF');
  assert.equal(/\.agy-sheet:has\(\.agy-home\)/.test(css), false, 'no .agy-sheet:has(.agy-home) walking up from PDF subtree');
  assert.equal(/div:has\(>\s*input\[data-testid="(?:history-search-input|customizations-search)"\]\)/.test(css), false, 'no div:has(> input[...]) triggering Blink :has() invalidation on all PDF divs even with glass=off');
  assert.equal(/html\[data-ag-cs-style\][^{]*:has\(>\s*body/.test(cssNoComments), false, 'no root html:has(> body...) selectors');
  assert.equal(/\[role="menuitem"\]:has\(/.test(cssNoComments), false, 'no [role="menuitem"]:has(...) selectors');
  assert.equal(/\.agy-composer-footer:has\(>\s*\.ag-cs-(?:periodic-trigger(?:\[aria-expanded="true"\])?\)|inline-stats)/.test(cssNoComments), false, 'no G4/G5 .agy-composer-footer:has(> .ag-cs-...) selectors');
  assert.equal(/button:has\(svg\s*\+\s*span\s*\+\s*svg\)/.test(cssNoComments), false, 'no button:has(svg + span + svg) selector');
  assert.match(cssNoComments, /html\[data-ag-cs-style\]\[data-ag-cs-glass="off"\][^}]*\.ag-cs-script-chat-card/);
  assert.match(cssNoComments, /html\[data-ag-cs-style\]\[data-ag-cs-glass="on"\]\s+\.ag-cs-script-chat-card\s*\{[^}]*backdrop-filter:/);
  assert.ok(css.includes('[data-ag-cs-glass-search="1"]'), 'uses JS-tagged glass search host instead of div:has()');
  assert.ok(css.includes('html[data-ag-cs-style]:not([data-ag-cs-palette="host"]) .agy-sheet[data-ag-cs-home-sheet="1"]'), 'scopes home sheet styling strictly to the sheet hosting .agy-home');
  assert.ok(css.includes('html[data-ag-cs-style]:not([data-ag-cs-palette="host"]) .pdf-viewport,'), 'preserves .pdf-viewport scrollbar-width: none');
  assert.ok(css.includes('html[data-ag-cs-style]:not([data-ag-cs-palette="host"]) .pdf-viewport::-webkit-scrollbar,'), 'preserves .pdf-viewport hidden webkit scrollbar');
  assert.match(css, /\.ag-cs-crab-sprite\s*\{[^}]*contain:\s*strict;/);
  assert.match(css, /\.ag-cs-crab-strip\s*\{[^}]*will-change:\s*transform;/);
});

test('ui-runtime runtime behavior: glass-search & home-sheet diff cleanup, reused SVG loader mutation, hidden draft text exclusion, and heavy cooldown respecting cloud onDidChange', async () => {
  // Minimal DOM environment with real selector & MutationObserver support to exercise runtime behavior.
  const allEls = [];
  let moInstance = null;
  const timers = new Map();
  let nextTimerId = 1;
  let fakeNow = 100000;

  function FakeDate(...args) {
    if (args.length === 0) return new Date(fakeNow);
    return new Date(...args);
  }
  FakeDate.now = () => fakeNow;
  FakeDate.UTC = Date.UTC;
  FakeDate.parse = Date.parse;
  FakeDate.prototype = Date.prototype;

  function matchSingleSelector(el, raw) {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes('>')) {
      const parts = s.split('>').map((x) => x.trim());
      if (!matchSingleSelector(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchSingleSelector(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchSingleSelector(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      while (cur) {
        if (matchSingleSelector(cur, parts[0])) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    let rest = s;
    const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[1].toUpperCase()) return false;
      rest = rest.slice(tagMatch[1].length);
    }
    const tokenRe = /(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\])/g;
    let m;
    while ((m = tokenRe.exec(rest)) !== null) {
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
    return true;
  }

  function makeEl(tag, { id = '', classes = [], attrs = {}, text = '' } = {}) {
    const attrMap = new Map(Object.entries(attrs));
    if (id) attrMap.set('id', id);
    const classSet = new Set(classes);
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      style: {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
      },
      parentElement: null,
      parentNode: null,
      childNodes: [],
      children: [],
      isConnected: false,
      classList: {
        contains: (c) => classSet.has(c),
        add: (...cs) => cs.forEach((c) => classSet.add(c)),
        remove: (...cs) => cs.forEach((c) => classSet.delete(c)),
        toggle: (c, f) => (f === undefined ? (classSet.has(c) ? classSet.delete(c) : classSet.add(c)) : f ? classSet.add(c) : classSet.delete(c)),
      },
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      get textContent() {
        if (!this.childNodes.length) return text;
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        text = String(v || '');
        this.childNodes = [];
        this.children = [];
      },
      get innerText() {
        throw new Error('innerText must never be read (forces synchronous layout)');
      },
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      hasAttribute: (k) => attrMap.has(k),
      setAttribute: (k, v) => {
        attrMap.set(k, String(v));
        if (k === 'id') el.id = String(v);
      },
      removeAttribute: (k) => attrMap.delete(k),
      appendChild(child) {
        if (child.parentElement) child.parentElement.removeChild(child);
        child.parentElement = this;
        child.parentNode = this;
        this.childNodes.push(child);
        if (child.nodeType === 1) {
          this.children.push(child);
          const markConn = (n, val) => {
            n.isConnected = val;
            for (const c of n.children || []) markConn(c, val);
          };
          markConn(child, this.isConnected);
        }
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) child.parentElement.removeChild(child);
        child.parentElement = this;
        child.parentNode = this;
        const idx = this.childNodes.indexOf(ref);
        if (idx >= 0) this.childNodes.splice(idx, 0, child);
        else this.childNodes.push(child);
        if (child.nodeType === 1) {
          const eIdx = this.children.indexOf(ref);
          if (eIdx >= 0) this.children.splice(eIdx, 0, child);
          else this.children.push(child);
          const markConn = (n, val) => {
            n.isConnected = val;
            for (const c of n.children || []) markConn(c, val);
          };
          markConn(child, this.isConnected);
        }
        return child;
      },
      removeChild(child) {
        this.childNodes = this.childNodes.filter((c) => c !== child);
        this.children = this.children.filter((c) => c !== child);
        child.parentElement = null;
        child.parentNode = null;
        const markConn = (n, val) => {
          n.isConnected = val;
          for (const c of n.children || []) markConn(c, val);
        };
        if (child.nodeType === 1) markConn(child, false);
        return child;
      },
      remove() {
        if (this.parentElement) this.parentElement.removeChild(this);
      },
      matches(sel) {
        return sel.split(',').some((part) => matchSingleSelector(this, part));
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
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 40, right: 400, bottom: 40 }),
    };
    allEls.push(el);
    return el;
  }

  const html = makeEl('html');
  html.isConnected = true;
  const head = makeEl('head');
  const body = makeEl('body', { classes: ['theme-dark'] });
  html.appendChild(head);
  html.appendChild(body);

  // Two sheets: only sheetA contains .agy-home.
  const sheetA = makeEl('div', { classes: ['agy-sheet'] });
  const homeEl = makeEl('div', { classes: ['agy-home'] });
  sheetA.appendChild(homeEl);
  const sheetB = makeEl('div', { classes: ['agy-sheet'] });
  body.appendChild(sheetA);
  body.appendChild(sheetB);

  // Glass search host.
  const searchParent = makeEl('div');
  const searchInput = makeEl('input', { attrs: { 'data-testid': 'history-search-input' } });
  searchParent.appendChild(searchInput);
  body.appendChild(searchParent);

  // Reused SVG loader host.
  const loaderHost = makeEl('div');
  const loaderSvg = makeEl('svg', { attrs: { width: '32' }, classes: ['animate-spin'] });
  loaderHost.appendChild(loaderSvg);
  body.appendChild(loaderHost);

  // Conversation view + composer with hidden mention helper text + cloud provider.
  const convoView = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const composerCard = makeEl('div', { classes: ['surface-composer-card'] });
  const composerFooter = makeEl('div', { classes: ['agy-composer-footer'] });
  const editor = makeEl('div', { attrs: { contenteditable: 'true' } });
  const p1 = makeEl('p');
  p1.childNodes.push({ nodeType: 3, nodeValue: 'Hello ' });
  const hiddenBadge = makeEl('span', { attrs: { 'aria-hidden': 'true' }, text: 'HIDDEN_NOISE_1234567890' });
  const srOnly = makeEl('span', { classes: ['sr-only'], text: 'SCREEN_READER_ONLY' });
  p1.appendChild(hiddenBadge);
  p1.appendChild(srOnly);
  p1.childNodes.push({ nodeType: 3, nodeValue: 'world' });
  editor.appendChild(p1);
  composerCard.appendChild(editor);
  composerCard.appendChild(composerFooter);
  inputBox.appendChild(composerCard);
  convoView.appendChild(inputBox);
  body.appendChild(convoView);

  // Cloud provider & heavy trajectory analysis mock (exercises P1-3 exact onDidChange path).
  let cloudChangeListener = null;
  let trajAnalyzeCount = 0;
  const cascadeId = '11111111-2222-3333-4444-555555555555';
  const heavySteps = Array.from({ length: 80 }, (_, idx) => {
    const step = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 2,
      metadata: { generatorModel: 'MODEL_CLAUDE_4', modelUsage: { inputTokens: 100, outputTokens: 20 } },
    };
    if (idx === 0) {
      // Only full trajectory analysis reads step[0].metadata; liveSig only peeks at the last step.
      Object.defineProperty(step, 'metadata', {
        enumerable: true,
        get() {
          trajAnalyzeCount += 1;
          fakeNow += 400;
          return { generatorModel: 'MODEL_CLAUDE_4', modelUsage: { inputTokens: 100, outputTokens: 20 } };
        },
      });
    }
    return step;
  });
  const liveProvider = {
    getState: () => ({
      conversationId: cascadeId,
      status: 2,
      fullyIdle: false,
      trajectorySlice: { totalStepsLength: 80, stepsInSlice: heavySteps },
      contextWindowUsage: { estimatedTokensUsed: 12000 },
    }),
    onDidChange: (cb) => {
      cloudChangeListener = cb;
      return { dispose: () => { cloudChangeListener = null; } };
    },
  };
  const fakeStore = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId } },
      trajectorySummaries: {
        summaries: {
          [cascadeId]: { cloud: true, stepCount: 80, status: 2, lastModifiedTime: { seconds: 100 } },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const fakeSvc = {
    getCascadeTrajectory: async () => {
      throw new Error('ConnectError: [unimplemented]');
    },
    retrieveUserQuotaSummary: async () => ({ groups: [] }),
  };
  const trajCtx = {
    peek: (id) => (id === cascadeId ? liveProvider : undefined),
    getAgentStates: () => new Map([[cascadeId, { provider: liveProvider }]]),
    subscribe: (id) => (id === cascadeId ? { agentStateProvider: liveProvider, unsubscribe: () => {} } : undefined),
  };
  const fiberRoot = {
    memoizedProps: { store: fakeStore },
    dependencies: {
      firstContext: {
        memoizedValue: fakeSvc,
        next: { memoizedValue: trajCtx },
      },
    },
  };
  body.__reactFiber$test = fiberRoot;
  sheetA.__reactFiber$test = fiberRoot;
  convoView.__reactFiber$test = fiberRoot;
  inputBox.__reactFiber$test = fiberRoot;

  class FakeMO {
    constructor(cb) {
      this.cb = cb;
      moInstance = this;
    }
    observe() {}
    disconnect() {}
  }

  const fakeDoc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    title: 'Jetski Web',
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    createElement: (tag) => makeEl(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    Date: FakeDate,
    performance: { now: () => fakeNow },
    MutationObserver: FakeMO,
    location: { protocol: 'https:', hostname: '127.0.0.1', pathname: `/c/${cascadeId}`, href: `https://127.0.0.1:1446/c/${cascadeId}` },
    document: fakeDoc,
    URL,
    console,
    setTimeout: (fn, ms = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, at: fakeNow + Math.max(0, Number(ms) || 0), interval: 0 });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms = 2500) => {
      const id = nextTimerId++;
      timers.set(id, { fn, at: fakeNow + Math.max(1, Number(ms) || 2500), interval: Math.max(1, Number(ms) || 2500) });
      return id;
    },
    clearInterval: (id) => timers.delete(id),
    requestAnimationFrame: (fn) => {
      const id = nextTimerId++;
      timers.set(id, { fn, at: fakeNow + 16, interval: 0 });
      return id;
    },
    cancelAnimationFrame: (id) => timers.delete(id),
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;

  async function advanceTime(ms) {
    const target = fakeNow + ms;
    while (true) {
      let soonest = null;
      for (const [id, t] of timers.entries()) {
        if (t.at <= target && (!soonest || t.at < soonest.t.at)) soonest = { id, t };
      }
      if (!soonest) break;
      fakeNow = soonest.t.at;
      if (soonest.t.interval > 0) {
        soonest.t.at = fakeNow + soonest.t.interval;
      } else {
        timers.delete(soonest.id);
      }
      soonest.t.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    fakeNow = target;
  }

  const expr = cdp.buildInjectExpression({
    ...cdp.DEFAULT_CONFIG,
    language: 'en',
    glassEffect: true,
    geminiLoader: true,
    usageStatsEnabled: true,
    inlineStats: true,
    mascot: 'none',
    pollIntervalMs: 60000,
  });
  const res = vm.runInNewContext(expr, sandbox);
  assert.equal(res.status, 'ok');
  await Promise.resolve();
  await Promise.resolve();

  // 1. Scoped home-sheet tagging: only sheetA gets tagged, NOT sibling sheetB.
  assert.equal(sheetA.getAttribute('data-ag-cs-home-sheet'), '1', 'sheet containing .agy-home is tagged');
  assert.equal(sheetB.getAttribute('data-ag-cs-home-sheet'), null, 'sibling sheet without .agy-home is not tagged');
  homeEl.remove();
  sandbox.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, language: 'en', glassEffect: true, geminiLoader: true, usageStatsEnabled: true, inlineStats: true, mascot: 'none', pollIntervalMs: 60000 });
  assert.equal(sheetA.getAttribute('data-ag-cs-home-sheet'), null, 'home-sheet tag removed after leaving home');

  // 2. Glass-search diff cleanup on unmount and toggle-off.
  assert.equal(searchParent.getAttribute('data-ag-cs-glass-search'), '1');
  sandbox.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, language: 'en', glassEffect: false, geminiLoader: true, usageStatsEnabled: true, inlineStats: true, mascot: 'none', pollIntervalMs: 60000 });
  assert.equal(searchParent.getAttribute('data-ag-cs-glass-search'), null, 'glass-search tag removed when glassEffect toggled off');
  sandbox.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, language: 'en', glassEffect: true, geminiLoader: true, usageStatsEnabled: true, inlineStats: true, mascot: 'none', pollIntervalMs: 60000 });
  assert.equal(searchParent.getAttribute('data-ag-cs-glass-search'), '1');
  searchInput.remove();
  sandbox.__agClaudeStudio.refreshConfig({ ...cdp.DEFAULT_CONFIG, language: 'en', glassEffect: true, geminiLoader: true, usageStatsEnabled: true, inlineStats: true, mascot: 'none', pollIntervalMs: 60000 });
  assert.equal(searchParent.getAttribute('data-ag-cs-glass-search'), null, 'glass-search tag removed when search input unmounts');

  // 3. Reused SVG loader toggling animate-spin in place triggers sync via MutationObserver.
  assert.equal(loaderHost.getAttribute('data-ag-cs-gemini-loader-host'), '1');
  loaderSvg.classList.remove('animate-spin');
  moInstance.cb([{ type: 'attributes', attributeName: 'class', target: loaderSvg }]);
  await advanceTime(200);
  assert.equal(loaderHost.getAttribute('data-ag-cs-gemini-loader-host'), null, 'reused SVG losing animate-spin clears loader host attribute');

  // 4. Cloud provider onDidChange respects heavyCooldownMs instead of clearing cooldown timestamp.
  assert.ok(trajAnalyzeCount >= 1, 'initial heavy trajectory analysis ran');
  const countAfterInit = trajAnalyzeCount;
  assert.equal(typeof cloudChangeListener, 'function', 'cloud provider listener attached');
  // Fire 3 rapid onDidChange notifications within the cooldown window (400ms * 6 -> >= 2400ms / 2500ms floor).
  cloudChangeListener();
  await advanceTime(400);
  cloudChangeListener();
  await advanceTime(400);
  cloudChangeListener();
  await advanceTime(400);
  assert.equal(trajAnalyzeCount, countAfterInit, 'onDidChange must not bypass heavyCooldownMs during cooldown window');

  // Advance past remaining cooldown (well before 60s pollIntervalMs) -> trailing refetch timer fires once!
  await advanceTime(21000);
  assert.ok(trajAnalyzeCount > countAfterInit, 'trailing refetch timer fires after cooldown expires');

  // 5. Draft plain text skips hidden descendants and never reads innerText (would throw above).
  assert.ok(runtime.includes('isHiddenDraftNode'), 'readEditorPlainText excludes hidden nodes');
  assert.equal(runtime.includes('ed.innerText'), false, 'must not read ed.innerText');

  // Clean teardown.
  sandbox.__agClaudeStudio.destroy();
});

test('PDF.js hiddenCanvasElement measureText guard detaches off-screen canvas and restores on destroy', () => {
  const runtimeSrc = cdp.readRuntimeBundle();
  const styleSrc = cdp.readCss();
  const sidecarMainSrc = readStudioServerSource();
  const sidecarHtmlSrc = readStudioHtml();

  // 1. Style regression guards for slow :has() selectors discovered during live PDF trace.
  const styleNoComments = styleSrc.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(
    styleNoComments.includes(':has(> div.mt-auto > *)'),
    false,
    'must not use universal :has(> div.mt-auto > *) in style.css'
  );
  assert.equal(
    styleNoComments.includes('[data-testid="agent-input-box"]:has([role="listbox"]'),
    false,
    'must not use :has([role="listbox"]) which invalidates on PDF textLayer role="presentation" spans'
  );
  assert.ok(styleSrc.includes('[data-ag-cs-home-crab-tips="1"]'), 'home crab tips uses JS tag');
  assert.ok(styleSrc.includes('[data-ag-cs-crab-tucked="1"]'), 'crab tuck uses JS tag');

  // 2. Sidecar idle CPU & CDP contention guards.
  assert.ok(sidecarMainSrc.includes('SIDE_QUESTIONS_CACHE_TTL_MS'), 'queryHostSideQuestions uses TTL cache');
  assert.ok(sidecarMainSrc.includes('sideQuestionsInFlight'), 'queryHostSideQuestions deduplicates concurrent CDP probes');
  assert.ok(sidecarMainSrc.includes('sideQuestionsCacheGen'), 'clearSideQuestionsCache invalidates stale in-flight backfill via generation token');
  assert.equal(
    sidecarMainSrc.includes('r.innerText'),
    false,
    'getLiveTasksCdpFallback must use textContent instead of layout-forcing innerText'
  );
  assert.ok(sidecarHtmlSrc.includes('function isStudioFrameVisible()'), 'Sidecar polling gates hidden/0x0 iframes');

  // 3. Behavioral test of CanvasRenderingContext2D.prototype.measureText guard inside ui-runtime.js.
  let nativeObservedConnected = null;
  function FakeCanvas2D() {}
  const origMeasureText = function measureText(str) {
    nativeObservedConnected = Boolean(this.canvas && this.canvas.isConnected);
    return { width: String(str || '').length * 7 };
  };
  FakeCanvas2D.prototype.measureText = origMeasureText;

  const body = { tagName: 'BODY', children: [], isConnected: true };
  const makeCanvas = (className, parent) => {
    const classSet = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const c = {
      tagName: 'CANVAS',
      className,
      classList: { contains: (cls) => classSet.has(cls) },
      parentElement: parent,
      isConnected: true,
      remove() {
        this.isConnected = false;
        this.parentElement = null;
      },
    };
    return c;
  };

  // Extract and execute only the guard helpers in an isolated vm context to verify exact runtime behavior.
  const startIdx = runtimeSrc.indexOf('let origCanvasMeasureText = null;');
  const endIdx = runtimeSrc.indexOf('let lifecycleStarted = false;');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'PDF measureText guard block exists in ui-runtime.js');
  const guardBlock = runtimeSrc.slice(startIdx, endIdx);
  const ctx = {
    document: { body },
    CanvasRenderingContext2D: FakeCanvas2D,
    result: null,
  };
  vm.runInNewContext(
    `${guardBlock}
     installPdfMeasureTextGuard();
     result = { installPdfMeasureTextGuard, uninstallPdfMeasureTextGuard };`,
    ctx
  );

  assert.notEqual(FakeCanvas2D.prototype.measureText, origMeasureText, 'guard wraps CanvasRenderingContext2D.prototype.measureText');

  // PDF.js hidden measurement canvas under document.body is detached BEFORE native measureText runs.
  const pdfHidden = makeCanvas('hiddenCanvasElement', body);
  const res1 = FakeCanvas2D.prototype.measureText.call({ canvas: pdfHidden }, 'hello');
  assert.equal(res1.width, 35);
  assert.equal(pdfHidden.isConnected, false, 'hiddenCanvasElement detached from document.body');
  assert.equal(nativeObservedConnected, false, 'detached BEFORE native measureText executes');

  // Multi-class hiddenCanvasElement is also matched via classList.contains().
  const pdfHiddenMulti = makeCanvas('hiddenCanvasElement pdf-measure-extra', body);
  FakeCanvas2D.prototype.measureText.call({ canvas: pdfHiddenMulti }, 'world');
  assert.equal(pdfHiddenMulti.isConnected, false, 'multi-class hiddenCanvasElement detached via classList.contains');

  // Normal visible canvas (even under document.body) or nested canvas is NEVER detached.
  const normalCanvas = makeCanvas('pdf-render-canvas', body);
  FakeCanvas2D.prototype.measureText.call({ canvas: normalCanvas }, 'hello');
  assert.equal(normalCanvas.isConnected, true, 'non-hiddenCanvasElement stays connected');
  assert.equal(nativeObservedConnected, true);

  const nestedHidden = makeCanvas('hiddenCanvasElement', { tagName: 'DIV' });
  FakeCanvas2D.prototype.measureText.call({ canvas: nestedHidden }, 'hello');
  assert.equal(nestedHidden.isConnected, true, 'hiddenCanvasElement not directly in document.body stays connected');

  // Uninstall restores original prototype method cleanly.
  ctx.result.uninstallPdfMeasureTextGuard();
  assert.equal(FakeCanvas2D.prototype.measureText, origMeasureText, 'destroy restores original measureText');
});
