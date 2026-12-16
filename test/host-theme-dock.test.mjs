import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require('../src/cdp.js');
const STUDIO_HTML = readStudioHtml();

function createDockHostSandbox() {
  const observerRecords = [];
  const windowListeners = new Map();
  const timers = new Set();
  const rafQueue = [];
  let nextRafId = 1;

  function makeNode(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const children = [];
    const styleProps = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: opts.clientWidth ?? 360,
      clientHeight: opts.clientHeight ?? 760,
      clientLeft: 0,
      clientTop: 0,
      _text: opts.text || '',
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v ?? ''); },
      set innerHTML(v) { this._html = String(v ?? ''); },
      get innerHTML() { return this._html || ''; },
      get childElementCount() { return children.length; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c); else children.push(c);
        return c;
      },
      append(...ns) { for (const n of ns) this.appendChild(n); },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
        this.isConnected = false;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      getAttributeNames() { return Array.from(attrs.keys()); },
      addEventListener(t, fn) {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      removeEventListener(t, fn) {
        const arr = listeners.get(t);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      dispatch(t, ev = {}) {
        for (const fn of [...(listeners.get(t) || [])]) fn(ev);
      },
      listenerCount(t) { return (listeners.get(t) || []).length; },
      getBoundingClientRect() {
        return opts.rect || { left: 900, top: 40, right: 1260, bottom: 800, width: 360, height: 760 };
      },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).filter(Boolean).some((part) => matchesSimple(this, part));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    if (opts.src) {
      node.src = opts.src;
      attrs.set('src', opts.src);
    }
    if (opts.contentWindow) {
      node.contentWindow = opts.contentWindow;
    }
    return node;
  }

  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]*=]+)(\*=|=)?"?([^\]"]*)"?\]/.exec(rest);
        if (!m) return false;
        const val = node.getAttribute(m[1]);
        if (m[2] === undefined) {
          if (val === null) return false;
        } else if (m[2] === '*=') {
          if (val === null || !val.includes(m[3])) return false;
        } else {
          if (val !== m[3]) return false;
        }
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.append(head, body);

  // Build Antigravity aux-pane-split + conversation-view + sidecar-iframe-slot overlay
  const split = makeNode('div', {
    attrs: { 'data-testid': 'aux-pane-split', 'data-aux-pane-open': 'false' },
    rect: { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 },
    clientWidth: 1280,
    clientHeight: 800,
  });
  const convView = makeNode('div', {
    attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '11111111-1111-1111-1111-111111111111', 'data-visible': 'true' },
    rect: { left: 0, top: 0, right: 900, bottom: 800, width: 900, height: 800 },
  });
  split.appendChild(convView);
  const overlay = makeNode('div', {
    attrs: { 'data-testid': 'sidecar-overlay' },
    rect: { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 },
  });
  body.append(split, overlay);

  function addStudioIframe(cid, origin = 'http://127.0.0.1:43120') {
    const messages = [];
    const contentWin = {
      postMessage(payload, targetOrigin) {
        messages.push({ payload, targetOrigin });
      },
    };
    const url = `${origin}/agy-claude-studio--studio/?conversationId=${cid}`;
    const slot = makeNode('div', {
      attrs: {
        'data-testid': 'sidecar-iframe-slot',
        'data-sidecar-id': 'agy-claude-studio/studio',
        'data-sidecar-url': url,
        'data-visible': 'false',
      },
    });
    const iframe = makeNode('iframe', { src: url, contentWindow: contentWin });
    slot.appendChild(iframe);
    overlay.appendChild(slot);
    return { slot, iframe, contentWin, messages, url, origin };
  }

  let hostVars = {
    '--background': '#141518',
    '--foreground': '#eceef2',
    '--card': '#1b1d22',
    '--card-foreground': '#eceef2',
    '--muted-foreground': '#969aa6',
    '--border': 'rgba(255, 255, 255, 0.1)',
    '--primary': '#8ab4f8',
    '--sidebar': '#111216',
  };
  let hostColorScheme = 'dark';
  let mediaPrefersDark = false;
  const darkMediaListeners = new Set();
  const darkMediaQuery = {
    get matches() { return mediaPrefersDark; },
    addEventListener(type, fn) { if (type === 'change') darkMediaListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'change') darkMediaListeners.delete(fn); },
  };

  const doc = {
    documentElement: html,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    createElement: (t) => makeNode(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.disconnected = false;
      observerRecords.push(this);
    }
    observe(target, opts) {
      this.disconnected = false;
      this.targets.push({ target, opts });
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(records = [{}]) {
      if (!this.disconnected) this.cb(records);
    }
  }

  const win = {
    document: doc,
    navigator: { userAgent: 'Mozilla/5.0 Windows', language: 'zh-CN' },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    location: { href: 'file:///antigravity/index.html', protocol: 'file:', pathname: '/antigravity/index.html', search: '', hash: '' },
    localStorage: {
      _map: new Map(),
      getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
      setItem(k, v) { this._map.set(k, String(v)); },
      removeItem(k) { this._map.delete(k); },
    },
    matchMedia: (query) => (query === '(prefers-color-scheme: dark)'
      ? darkMediaQuery
      : { matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle(el) {
      // Simulate src/style.css overriding CSS vars with Claude Dark when palette !== 'host'
      const activePalette = html.getAttribute('data-ag-cs-palette');
      const isOverridden = activePalette && activePalette !== 'host';
      return {
        colorScheme: isOverridden ? 'dark' : hostColorScheme,
        getPropertyValue(prop) {
          if (isOverridden && prop === '--background') return '#191919';
          if (isOverridden && prop === '--foreground') return '#fdfdfd';
          return hostVars[prop] || el?.style?.getPropertyValue?.(prop) || '';
        },
      };
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = windowListeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatchWindowEvent(type, ev) {
      for (const fn of [...(windowListeners.get(type) || [])]) fn(ev);
    },
    windowListenerCount(type) {
      return (windowListeners.get(type) || []).length;
    },
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((r) => r.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    flushRaf() {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const item of batch) item.cb();
    },
    MutationObserver: MockMutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    performance: { now: () => Date.now() },
    URL,
    Event,
    setTimeout: (cb, ms) => {
      const id = setTimeout(() => { timers.delete(id); cb(); }, ms);
      id.unref?.();
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
  };
  win.window = win;
  win.globalThis = win;

  return {
    win,
    html,
    body,
    convView,
    addStudioIframe,
    observerRecords,
    setHostTheme(nextVars, nextBodyClass, nextScheme) {
      hostVars = { ...nextVars };
      if (nextBodyClass !== undefined) body.className = nextBodyClass;
      if (nextScheme !== undefined) hostColorScheme = nextScheme;
    },
    setPrefersDark(nextDark) {
      mediaPrefersDark = Boolean(nextDark);
      for (const fn of [...darkMediaListeners]) fn({ matches: mediaPrefersDark });
    },
    cleanup() {
      try { win.__agClaudeStudio?.destroy?.(); } catch {}
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}

function createStudioThemeSandbox({
  palette = 'host',
  glassEffect = true,
  sidebarGlassOpacity = 100,
  prefersDark = true,
  initialRootVars = {},
  bodyBackgroundColor = 'rgb(250, 250, 250)',
  bodyInlineBackground = 'var(--background, #fafafa)',
} = {}) {
  const fnMatch = STUDIO_HTML.match(
    /function parseColorLuminance\(raw\)[\s\S]*?function syncHostThemeAttr\(overrideBg\) \{[\s\S]*?\n    \}/,
  );
  const originFnMatch = STUDIO_HTML.match(/function isAllowedParentOrigin\(origin\) \{[\s\S]*?\n    \}/);
  const bridgeMatch = STUDIO_HTML.match(
    /const STUDIO_INTERNAL_CSS_VARS = new Set\([\s\S]*?requestHostThemeFromParent\(\);/,
  );
  assert.ok(fnMatch, 'syncHostThemeAttr block found');
  assert.ok(originFnMatch, 'isAllowedParentOrigin found');
  assert.ok(bridgeMatch, 'host theme bridge block found');

  const attrs = new Map();
  const styleProps = new Map(Object.entries(initialRootVars));
  const messageListeners = [];
  const parentPosts = [];

  const rootEl = {
    className: '',
    style: {
      setProperty(k, v) { styleProps.set(k, String(v)); },
      getPropertyValue(k) { return styleProps.get(k) || ''; },
      removeProperty(k) { styleProps.delete(k); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
  };

  let curBodyBgColor = bodyBackgroundColor;
  const bodyEl = {
    className: '',
    style: {
      background: bodyInlineBackground,
      backgroundColor: '',
      getPropertyValue: () => '',
    },
  };

  const parentWin = {
    postMessage(data, targetOrigin) {
      parentPosts.push({ data, targetOrigin });
    },
  };

  let curPrefersDark = prefersDark;
  const sandbox = {
    currentConfig: { palette, glassEffect, sidebarGlassOpacity },
    document: { documentElement: rootEl, body: bodyEl },
    getComputedStyle(el) {
      if (el === rootEl) {
        return { getPropertyValue: (k) => styleProps.get(k) || '' };
      }
      if (attrs.get('data-sidebar-glass') === 'host') {
        return { backgroundColor: 'rgba(0, 0, 0, 0)', getPropertyValue: () => '' };
      }
      return { backgroundColor: curBodyBgColor, getPropertyValue: () => '' };
    },
    window: {
      parent: parentWin,
      location: { origin: 'http://127.0.0.1:43120' },
      addEventListener(type, cb) {
        if (type === 'message') messageListeners.push(cb);
      },
      matchMedia(query) {
        const isDarkQ = /\(prefers-color-scheme:\s*dark\)/i.test(query);
        const isLightQ = /\(prefers-color-scheme:\s*light\)/i.test(query);
        return {
          matches: isDarkQ ? curPrefersDark : isLightQ ? !curPrefersDark : false,
          addEventListener() {},
        };
      },
    },
  };

  vm.runInNewContext(`${fnMatch[0]}\n${originFnMatch[0]}\n${bridgeMatch[0]}`, sandbox);

  return {
    sandbox,
    rootEl,
    bodyEl,
    styleProps,
    parentWin,
    parentPosts,
    setPrefersDark(v) { curPrefersDark = Boolean(v); },
    setBodyBgColor(v) { curBodyBgColor = v; },
    dispatchMessage(ev) {
      for (const fn of messageListeners) fn(ev);
    },
  };
}

test('host runtime forwards genuine host CSS variables to docked Studio iframes across mount, theme change, conversation switch, palette toggle, and teardown', () => {
  const dom = createDockHostSandbox();
  try {
    const convo1 = dom.addStudioIframe('11111111-1111-1111-1111-111111111111');
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        palette: 'host',
        pinRightPane: 'studio',
        homeRipple: false,
        mascot: 'off',
      }),
      dom.win,
    );
    assert.equal(res.status, 'ok');

    // 1. Initial mount under data-visible="false" docked slot receives ag-cs:host-theme with host CSS vars
    const hostThemeMsgs1 = convo1.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(hostThemeMsgs1.length, 1, 'initial mount pushes host theme once without duplication');
    assert.equal(hostThemeMsgs1[0].targetOrigin, convo1.origin);
    assert.equal(hostThemeMsgs1[0].payload.hostTheme, 'dark');
    assert.equal(hostThemeMsgs1[0].payload.cssVariables['--background'], '#141518');
    assert.equal(hostThemeMsgs1[0].payload.cssVariables['--foreground'], '#eceef2');
    assert.equal(hostThemeMsgs1[0].payload.cssVariables['--card'], '#1b1d22');
    assert.equal(hostThemeMsgs1[0].payload.cssVariables['--primary'], '#8ab4f8');
    assert.equal(hostThemeMsgs1[0].payload.cssVariables['--sidebar'], '#111216');

    // 2. Host theme switch (dark -> light via hostThemeObserver on html/body style/class) forwards updated vars immediately
    const hostThemeObs = dom.observerRecords.find((o) =>
      o.targets.some((t) => t.target === dom.html && t.opts?.subtree !== true && t.opts?.attributeFilter?.includes('style')),
    );
    assert.ok(hostThemeObs, 'dedicated non-subtree hostThemeObserver is attached to documentElement');
    dom.setHostTheme(
      {
        '--background': '#fafafa',
        '--foreground': '#161616',
        '--card': '#ffffff',
        '--border': '#e5e7eb',
      },
      'theme-light',
      'light',
    );
    hostThemeObs.trigger();
    dom.win.flushRaf();
    const afterSwitch = convo1.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(afterSwitch.length, 2, 'host theme mutation forwards new snapshot');
    assert.equal(afterSwitch[1].payload.hostTheme, 'light');
    assert.equal(afterSwitch[1].payload.cssVariables['--background'], '#fafafa');
    assert.equal(afterSwitch[1].payload.cssVariables['--card'], '#ffffff');

    // 3. Switching to a second conversation Studio iframe forwards host vars to the newly mounted iframe & handles load/handshake
    const convo2 = dom.addStudioIframe('22222222-2222-2222-2222-222222222222');
    dom.convView.setAttribute('data-cascade-id', '22222222-2222-2222-2222-222222222222');
    dom.win.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      palette: 'host',
      pinRightPane: 'studio',
      homeRipple: false,
      mascot: 'off',
    });
    const convo2Msgs = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(convo2Msgs.length, 1, 'second conversation iframe receives host theme immediately');
    assert.equal(convo2Msgs[0].payload.cssVariables['--background'], '#fafafa');

    // Iframe load event re-pushes host theme
    convo2.iframe.dispatch('load');
    assert.equal(convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme').length, 2, 'iframe load re-syncs host theme');

    // Handshake ag-cs:request-host-theme from verified Studio iframe responds; spoofed source or origin is rejected
    dom.win.dispatchWindowEvent('message', {
      source: { fake: true },
      origin: convo2.origin,
      data: { type: 'ag-cs:request-host-theme' },
    });
    dom.win.dispatchWindowEvent('message', {
      source: convo2.contentWin,
      origin: 'https://evil.example',
      data: { type: 'ag-cs:request-host-theme' },
    });
    assert.equal(convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme').length, 2);

    dom.win.dispatchWindowEvent('message', {
      source: convo2.contentWin,
      origin: convo2.origin,
      data: { type: 'ag-cs:request-host-theme' },
    });
    assert.equal(convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme').length, 3, 'verified request-host-theme triggers push');

    // 4. Purity: switching to claude-dark NEVER forwards Studio's #191919 override; switching back to host forwards genuine host vars
    const countBeforeDark = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme').length;
    dom.win.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      palette: 'claude-dark',
      pinRightPane: 'studio',
      homeRipple: false,
      mascot: 'off',
    });
    assert.equal(
      convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme').length,
      countBeforeDark,
      'non-host palette must not leak Studio overrides as host theme vars',
    );

    dom.setHostTheme({ '--background': '#101218', '--foreground': '#f1f5f9' }, 'theme-dark', 'dark');
    dom.win.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      palette: 'host',
      pinRightPane: 'studio',
      homeRipple: false,
      mascot: 'off',
    });
    const afterBackToHost = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(afterBackToHost.length, countBeforeDark + 1, 'switching back to host re-syncs genuine host vars');
    assert.equal(afterBackToHost[afterBackToHost.length - 1].payload.cssVariables['--background'], '#101218');
    assert.equal(afterBackToHost[afterBackToHost.length - 1].payload.hostTheme, 'dark');

    // 4b. System appearance mode bridges hostTheme hint WITHOUT leaking Studio CSS variables
    dom.setHostTheme({ '--background': '#fafafa', '--foreground': '#111827' }, 'theme-light', 'light');
    dom.win.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      palette: 'claude',
      paletteFollowSystem: true,
      pinRightPane: 'studio',
      homeRipple: false,
      mascot: 'off',
    });
    const followMsgs1 = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(followMsgs1.length, countBeforeDark + 2);
    assert.equal(followMsgs1[followMsgs1.length - 1].payload.hostTheme, 'light');
    assert.equal(followMsgs1[followMsgs1.length - 1].payload.cssVariables, undefined);

    dom.setHostTheme({ '--background': '#101218', '--foreground': '#f1f5f9' }, 'theme-dark', 'dark');
    hostThemeObs.trigger();
    dom.win.flushRaf();
    const followMsgs2 = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(followMsgs2.length, countBeforeDark + 3);
    assert.equal(followMsgs2[followMsgs2.length - 1].payload.hostTheme, 'dark');
    assert.equal(followMsgs2[followMsgs2.length - 1].payload.cssVariables, undefined);

    // 5. Clean teardown removes window message listener, iframe load listeners, and disconnects hostThemeObserver
    assert.ok(dom.win.windowListenerCount('message') >= 1);
    assert.ok(convo2.iframe.listenerCount('load') >= 1);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.win);
    assert.equal(hostThemeObs.disconnected, true, 'hostThemeObserver disconnected on teardown');
    assert.equal(dom.win.windowListenerCount('message'), 0, 'window message listener removed on teardown');
    assert.equal(convo1.iframe.listenerCount('load'), 0, 'convo1 load listeners detached on teardown');
    assert.equal(convo2.iframe.listenerCount('load'), 0, 'convo2 load listeners detached on teardown');
  } finally {
    dom.cleanup();
  }
});

test('syncHostThemeAttr ignores /preload.js #fafafa fallback when --background is absent, but respects genuine light #fafafa host --background', () => {
  // 1. Bug 2 regression: --background unset + body resolves /preload.js fallback rgb(250, 250, 250) + dark OS matchMedia -> dark
  const darkHost = createStudioThemeSandbox({
    palette: 'host',
    glassEffect: true,
    sidebarGlassOpacity: 100,
    prefersDark: true,
    initialRootVars: {},
    bodyBackgroundColor: 'rgb(250, 250, 250)',
    bodyInlineBackground: 'var(--background, #fafafa)',
  });
  assert.equal(darkHost.parentPosts.length, 1);
  assert.equal(darkHost.parentPosts[0].data?.type, 'ag-cs:request-host-theme');

  darkHost.sandbox.syncHostThemeAttr();
  assert.equal(darkHost.rootEl.getAttribute('data-theme'), 'dark', 'must not misclassify /preload.js #fafafa fallback as light');
  assert.equal(darkHost.rootEl.getAttribute('data-sidebar-glass'), 'host');
  assert.equal(darkHost.rootEl.getAttribute('data-sidebar-glass-clarity'), 'high');

  // Same absent --background under light OS matchMedia -> light
  darkHost.setPrefersDark(false);
  darkHost.sandbox.syncHostThemeAttr();
  assert.equal(darkHost.rootEl.getAttribute('data-theme'), 'light');

  // 2. Genuine light host explicitly injects --background: #fafafa even when OS prefers dark -> light!
  const genuineLightHost = createStudioThemeSandbox({
    palette: 'host',
    glassEffect: true,
    sidebarGlassOpacity: 100,
    prefersDark: true,
    initialRootVars: { '--background': '#fafafa' },
    bodyBackgroundColor: 'rgb(250, 250, 250)',
    bodyInlineBackground: 'var(--background, #fafafa)',
  });
  genuineLightHost.sandbox.syncHostThemeAttr();
  assert.equal(genuineLightHost.rootEl.getAttribute('data-theme'), 'light', 'explicit --background: #fafafa resolves light');
  assert.equal(genuineLightHost.rootEl.getAttribute('data-sidebar-glass'), 'host');
  assert.equal(genuineLightHost.rootEl.getAttribute('data-sidebar-glass-clarity'), 'high');
});

test('Studio ag-cs:host-theme listener validates origin/payload, applies host CSS vars safely, preserves native vars & sidebarGlass clarity, and tracks theme transitions', () => {
  const studio = createStudioThemeSandbox({
    palette: 'host',
    glassEffect: true,
    sidebarGlassOpacity: 72,
    prefersDark: false,
    initialRootVars: { '--card': '#native-card' },
    bodyBackgroundColor: 'rgb(250, 250, 250)',
    bodyInlineBackground: 'var(--background, #fafafa)',
  });

  // Rejected messages (wrong source, disallowed origin, invalid hostTheme, non-string --background)
  studio.dispatchMessage({
    source: { other: true },
    origin: 'http://127.0.0.1:43120',
    data: { type: 'ag-cs:host-theme', hostTheme: 'dark', cssVariables: { '--background': '#141518' } },
  });
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'https://evil.example',
    data: { type: 'ag-cs:host-theme', hostTheme: 'dark', cssVariables: { '--background': '#141518' } },
  });
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'ag-cs:host-theme', hostTheme: 'sepia', cssVariables: { '--background': '#141518' } },
  });
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'ag-cs:host-theme', hostTheme: 'dark', cssVariables: { '--background': 42 } },
  });
  assert.equal(studio.styleProps.has('--background'), false, 'invalid messages must not mutate root style');

  // Accepted dark host snapshot: filters unsafe/internal keys and empty values without clobbering existing native --card
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: {
      type: 'ag-cs:host-theme',
      hostTheme: 'dark',
      cssVariables: {
        '--background': '#141518',
        '--foreground': '#eceef2',
        '--card': '',
        '--border': 'rgba(255, 255, 255, 0.1)',
        '--bg': '#ff0000',
        '--sidebar-glass-alpha': '0.01',
        '--accent': 'red; background: url(https://evil.example/x)',
      },
    },
  });
  assert.equal(studio.styleProps.get('--background'), '#141518');
  assert.equal(studio.styleProps.get('--foreground'), '#eceef2');
  assert.equal(studio.styleProps.get('--border'), 'rgba(255, 255, 255, 0.1)');
  assert.equal(studio.styleProps.get('--card'), '#native-card', 'empty bridged value must not overwrite fresh native var');
  assert.equal(studio.styleProps.has('--bg'), false, 'Studio internal vars must not be overwritten');
  assert.equal(studio.styleProps.has('--accent'), false, 'unsafe CSS values must be rejected');
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'dark');
  assert.equal(studio.rootEl.getAttribute('data-sidebar-glass'), 'frosted');
  assert.equal(studio.rootEl.getAttribute('data-sidebar-glass-clarity'), 'mid');
  assert.equal(studio.styleProps.get('--sidebar-glass-alpha'), '0.72');

  // Switch host theme from dark solid -> light solid (#fafafa)
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: {
      type: 'ag-cs:host-theme',
      hostTheme: 'light',
      cssVariables: {
        '--background': '#fafafa',
        '--foreground': '#181a1f',
      },
    },
  });
  assert.equal(studio.styleProps.get('--background'), '#fafafa');
  assert.equal(studio.styleProps.has('--border'), false, 'stale bridge-owned var removed when absent from new host theme');
  assert.equal(studio.styleProps.get('--card'), '#native-card', 'native-owned var stays intact across bridge updates');
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'light');

  // Switch host theme from light solid (#fafafa) -> dark transparent wallpaper (transparent + hostTheme: dark)
  studio.sandbox.currentConfig = { palette: 'host', glassEffect: true, sidebarGlassOpacity: 100 };
  studio.setBodyBgColor('rgba(0, 0, 0, 0)');
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: {
      type: 'ag-cs:host-theme',
      hostTheme: 'dark',
      cssVariables: {
        '--background': 'transparent',
        '--foreground': '#ffffff',
      },
    },
  });
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'dark', 'transparent dark host uses hostTheme hint instead of stale #fafafa');
  assert.equal(studio.rootEl.getAttribute('data-sidebar-glass'), 'host');
  assert.equal(studio.rootEl.getAttribute('data-sidebar-glass-clarity'), 'high');
});

test('system appearance without explicit host theme class aligns main window and bridged Studio iframe with prefers-color-scheme', () => {
  const dom = createDockHostSandbox();
  try {
    dom.body.className = '';
    const convo = dom.addStudioIframe('11111111-1111-1111-1111-111111111111');
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        palette: 'claude-dark',
        paletteFollowSystem: true,
        pinRightPane: 'studio',
        homeRipple: false,
        mascot: 'off',
      }),
      dom.win,
    );
    assert.equal(res.status, 'ok');

    // No explicit host class/data-theme + OS prefers light -> main window resolves claude and bridges hostTheme: 'light'
    assert.equal(dom.html.getAttribute('data-ag-cs-palette'), 'claude');
    const msgsLight = convo.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(msgsLight.length, 1);
    assert.equal(msgsLight[0].payload.hostTheme, 'light');
    assert.equal(msgsLight[0].payload.cssVariables, undefined);

    // Flipping OS prefers-color-scheme to dark updates both main window and bridged Studio iframe to dark
    dom.setPrefersDark(true);
    dom.win.flushRaf();
    assert.equal(dom.html.getAttribute('data-ag-cs-palette'), 'claude-dark');
    const msgsDark = convo.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(msgsDark.length, 2);
    assert.equal(msgsDark[1].payload.hostTheme, 'dark');
    assert.equal(msgsDark[1].payload.cssVariables, undefined);

    // P2-1 regression: OS light + no explicit host theme -> adding/removing data-theme="dark" syncs BOTH main window and Sidecar
    dom.setPrefersDark(false);
    dom.win.flushRaf();
    assert.equal(dom.html.getAttribute('data-ag-cs-palette'), 'claude');
    assert.equal(dom.html.getAttribute('data-ag-cs-host-theme'), 'dark');
    const hostThemeObs = dom.observerRecords.find((o) =>
      o.targets.some((t) => t.target === dom.html && t.opts?.subtree !== true && t.opts?.attributeFilter?.includes('data-theme')),
    );
    assert.ok(hostThemeObs, 'expected hostThemeObserver watching data-theme on html');

    dom.html.setAttribute('data-theme', 'dark');
    hostThemeObs.trigger();
    dom.win.flushRaf();
    assert.equal(dom.html.getAttribute('data-ag-cs-palette'), 'claude-dark', 'main window must apply claude-dark even when data-ag-cs-host-theme was already dark');
    const msgsExplicitDark = convo.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(msgsExplicitDark[msgsExplicitDark.length - 1].payload.hostTheme, 'dark');

    dom.html.removeAttribute('data-theme');
    hostThemeObs.trigger();
    dom.win.flushRaf();
    assert.equal(dom.html.getAttribute('data-ag-cs-palette'), 'claude', 'removing data-theme="dark" under OS light must revert main window to claude');
    const msgsBackLight = convo.messages.filter((m) => m.payload?.type === 'ag-cs:host-theme');
    assert.equal(msgsBackLight[msgsBackLight.length - 1].payload.hostTheme, 'light');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.win);
  } finally {
    dom.cleanup();
  }
});

test('Studio bridged hostTheme hint wins over conflicting native theme-change in follow mode and clears on fixed transition', () => {
  const studio = createStudioThemeSandbox({
    palette: 'claude',
    glassEffect: true,
    sidebarGlassOpacity: 100,
    prefersDark: false,
    initialRootVars: {},
    bodyBackgroundColor: 'rgb(250, 250, 250)',
    bodyInlineBackground: 'var(--background, #fafafa)',
  });
  studio.sandbox.currentConfig = { palette: 'claude', paletteFollowSystem: true, glassEffect: true, sidebarGlassOpacity: 100 };

  // 1. Bridged ag-cs:host-theme('light') followed by conflicting native theme-change('--background': '#101010') stays light
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'ag-cs:host-theme', hostTheme: 'light' },
  });
  assert.equal(studio.rootEl.getAttribute('data-palette'), 'claude');
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'light');

  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'theme-change', payload: { cssVariables: { '--background': '#101010' } } },
  });
  assert.equal(studio.rootEl.getAttribute('data-palette'), 'claude', 'native theme-change must not override bridged hostTheme in follow mode');
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'light');

  // 2. Native palette ('host') still uses native theme-change background luminance
  studio.sandbox.currentConfig = { palette: 'host', paletteFollowSystem: true, glassEffect: true, sidebarGlassOpacity: 100 };
  studio.sandbox.syncHostThemeAttr();
  assert.equal(studio.rootEl.getAttribute('data-palette'), null);
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'dark');

  // 3. Switching to fixed explicit dark clears stale bridged hint; re-entering follow mode accepts fresh native/bridged signals
  studio.sandbox.currentConfig = { palette: 'claude-dark', paletteFollowSystem: false, glassEffect: true, sidebarGlassOpacity: 100 };
  studio.sandbox.syncHostThemeAttr();
  assert.equal(studio.rootEl.getAttribute('data-palette'), 'claude-dark');

  studio.sandbox.currentConfig = { palette: 'claude', paletteFollowSystem: true, glassEffect: true, sidebarGlassOpacity: 100 };
  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'theme-change', payload: { cssVariables: { '--background': '#101010' } } },
  });
  assert.equal(studio.rootEl.getAttribute('data-palette'), 'claude-dark', 'after fixed cleared stale bridge hint, fresh native signal applies until bridge arrives');

  studio.dispatchMessage({
    source: studio.parentWin,
    origin: 'file://',
    data: { type: 'ag-cs:host-theme', hostTheme: 'light' },
  });
  assert.equal(studio.rootEl.getAttribute('data-palette'), 'claude', 'fresh bridged hostTheme overrides native fallback');
  assert.equal(studio.rootEl.getAttribute('data-theme'), 'light');
});

test('pinned Studio dock promotes upgrade pill to top header, ignores foreign origins, triggers modal on click, and releases on teardown', () => {
  const dom = createDockHostSandbox();
  try {
    const convo = dom.addStudioIframe('11111111-1111-1111-1111-111111111111');
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        pinRightPane: 'studio',
        homeRipple: false,
        mascot: 'off',
      }),
      dom.win,
    );
    assert.equal(res.status, 'ok');

    // Dock attach immediately advertises hosted: true to the docked Studio iframe
    const hostedOnAttach = convo.messages.filter((m) => m.payload?.type === 'ag-cs:upgrade-pill-hosted');
    assert.ok(hostedOnAttach.length >= 1);
    assert.equal(hostedOnAttach[hostedOnAttach.length - 1].payload.hosted, true);

    const dockBtn = dom.body.querySelector('.ag-cs-dock-upgrade-pill');
    assert.ok(dockBtn, 'dock top bar mounts .ag-cs-dock-upgrade-pill');
    assert.equal(dockBtn.hidden, true);

    // Foreign origin or unknown source must be ignored
    dom.win.dispatchWindowEvent('message', {
      source: convo.contentWin,
      origin: 'https://evil.example',
      data: { type: 'ag-cs:upgrade-pill', visible: true, text: 'Evil v9.9.9', title: 'Evil' },
    });
    assert.equal(dockBtn.hidden, true);

    // Authentic docked iframe promotes pill into Dock header
    dom.win.dispatchWindowEvent('message', {
      source: convo.contentWin,
      origin: convo.origin,
      data: { type: 'ag-cs:upgrade-pill', visible: true, text: '升级 v2.7.0', title: '发现新版本 v2.7.0', disabled: false },
    });
    assert.equal(dockBtn.hidden, false);
    assert.equal(dockBtn.textContent, '升级 v2.7.0');
    assert.equal(dockBtn.title, '发现新版本 v2.7.0');
    assert.equal(dockBtn.disabled, false);

    // Clicking Dock top-bar pill sends ag-cs:open-upgrade-modal to the Studio iframe
    dockBtn.dispatch('click', { stopPropagation() {} });
    const openMsgs = convo.messages.filter((m) => m.payload?.type === 'ag-cs:open-upgrade-modal');
    assert.equal(openMsgs.length, 1);
    assert.equal(openMsgs[0].targetOrigin, convo.origin);

    // Iframe reload resets Dock pill state and re-announces hosted: true so reloaded iframe pushes fresh state (P2-1)
    convo.iframe.dispatch('load', {});
    assert.equal(dockBtn.hidden, true);
    const hostedAfterReload = convo.messages.filter((m) => m.payload?.type === 'ag-cs:upgrade-pill-hosted');
    assert.equal(hostedAfterReload[hostedAfterReload.length - 1].payload.hosted, true);

    // Re-populate pill, then switch conversation to a different iframe -> stale pill must be cleared
    dom.win.dispatchWindowEvent('message', {
      source: convo.contentWin,
      origin: convo.origin,
      data: { type: 'ag-cs:upgrade-pill', visible: true, text: '升级 v2.7.0', title: '发现新版本 v2.7.0', disabled: false },
    });
    assert.equal(dockBtn.hidden, false);

    const convo2 = dom.addStudioIframe('22222222-2222-2222-2222-222222222222');
    dom.convView.setAttribute('data-cascade-id', '22222222-2222-2222-2222-222222222222');
    for (const obs of dom.observerRecords) obs.trigger();
    dom.win.flushRaf();
    assert.equal(dockBtn.hidden, true, 'switching Studio iframe must clear previous iframe upgrade pill');
    assert.equal(convo.messages.filter((m) => m.payload?.type === 'ag-cs:upgrade-pill-hosted').slice(-1)[0]?.payload?.hosted, false);
    assert.equal(convo2.messages.filter((m) => m.payload?.type === 'ag-cs:upgrade-pill-hosted').slice(-1)[0]?.payload?.hosted, true);

    // Full remove/teardown notifies hosted: false so inner iframe pill can take over cleanly
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.win);
    const hostedAfterTeardown = convo2.messages.filter((m) => m.payload?.type === 'ag-cs:upgrade-pill-hosted');
    assert.equal(hostedAfterTeardown[hostedAfterTeardown.length - 1].payload.hosted, false);
    assert.equal(dom.body.querySelector('.ag-cs-dock-upgrade-pill'), null);
  } finally {
    dom.cleanup();
  }
});
