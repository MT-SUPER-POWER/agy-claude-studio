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

const RUNTIME = cdp.readRuntimeBundle();
const STYLE_CSS = cdp.readCss();
const STUDIO_HTML = readStudioHtml();

const ALL_OFF_CONFIG = {
  ...cdp.DEFAULT_CONFIG,
  language: 'en',
  palette: 'host',
  glassEffect: false,
  sidebarGlassOpacity: 100,
  homeLayout: 'off',
  homeRipple: false,
  composerRestyle: false,
  stepTimelineStyle: 'off',
  workedForSummary: false,
  mascot: 'off',
  workingDots: false,
  logoInk: 'host',
  pinRightPane: 'off',
  usageStatsEnabled: false,
  inlineStats: false,
  ringMode: 'off',
  nativeContextRing: 'auto',
  turnBadges: false,
  hudTopBar: false,
  hudTopBarQuota: false,
  hudTopBarQuotaLabel: 'reset', // A non-default label must not wake the HUD.
  hudBottomBar: false,
  hudRimProgress: false,
  hudPolish: false,
  effortSliderStyle: 'off',
  effortDockPill: false,
  effortAccent: false,
  smoothCaret: false,
  sidebarRestyle: false,
  sidebarPolish: false,
  sidebarEmptyCollapse: false,
  sidebarExtensionsSection: false,
  sidebarCompact: false,
  placeholderStyle: 'host',
  compactEnhance: false,
  compactPreset: 'clean', // Intentionally non-empty to verify runtime guard when compactEnhance=false
  periodicSelector: false,
  orchestratorSwitch: false,
  orchestratorCompactIcon: false,
  pluginPageTranslate: false,
  fileLinkContextMenu: false,
  imageContextMenu: false,
  pluginCardContextMenu: false,
  fileTreeContextMenu: false,
  compactChatLayout: false,
  windowUnreadBadge: false,
  conversationFork: false,
  smartRenameMenu: false,
  thoughtTranslate: false,
  thoughtAutoTranslate: false,
  thoughtAutoExpand: false,
  toolbarPluginPin: false,
  quotaAutoRetry: false,
  geminiLoader: false,
};

function createDomSandbox({ electronNative = null, getComputedStyleImpl = null } = {}) {
  function matchSingle(el, raw) {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes('>')) {
      const parts = s.split('>').map((x) => x.trim());
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchSingle(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }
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
        const am = tok.match(/^\[([^=\]*~^$]+)(?:(\*?=)"([^"]*)")?\]$/);
        if (!am) return false;
        const v = el.getAttribute(am[1]);
        if (!am[2]) {
          if (v === null) return false;
        } else if (am[2] === '*=') {
          if (v === null || !v.includes(am[3])) return false;
        } else if (v !== am[3]) {
          return false;
        }
      }
    }
    return true;
  }

  let docEl = null;

  function makeEl(tag, { id = '', className = '', attrs = {}, text = '' } = {}) {
    const classes = new Set(String(className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const styleProps = new Map();
    if (id) attrMap.set('id', id);

    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      children: [],
      parentElement: null,
      _text: text,
      get childNodes() {
        return this._text ? [{ nodeType: 3, nodeValue: this._text, textContent: this._text }, ...this.children] : this.children;
      },
      get childElementCount() {
        return this.children.length;
      },
      get firstElementChild() {
        return this.children[0] || null;
      },
      get lastElementChild() {
        return this.children[this.children.length - 1] || null;
      },
      get textContent() {
        if (this.children.length === 0) return this._text;
        return this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add(...cs) {
          for (const c of cs) if (c) classes.add(c);
        },
        remove(...cs) {
          for (const c of cs) classes.delete(c);
        },
        contains(c) {
          return classes.has(c);
        },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      style: {
        setProperty(k, v) {
          styleProps.set(k, String(v));
        },
        getPropertyValue(k) {
          return styleProps.get(k) || '';
        },
        removeProperty(k) {
          styleProps.delete(k);
        },
      },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === docEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
      },
      get previousElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx > 0 ? this.parentElement.children[idx - 1] || null : null;
      },
      getAttribute(k) {
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      removeAttribute(k) {
        attrMap.delete(k);
      },
      hasAttribute(k) {
        return attrMap.has(k);
      },
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        c.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, c);
        else this.children.push(c);
        return c;
      },
      append(...nodes) {
        for (const n of nodes) this.appendChild(n);
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      _listenerCount(type) {
        return (listeners.get(type) || []).length;
      },
      getBoundingClientRect() {
        return { left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 };
      },
      matches(sel) {
        return sel
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .some((part) => matchSingle(this, part));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const c of node.children) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
    };
    return el;
  }

  docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-light' });
  docEl.append(head, body);

  const winListeners = new Map();
  const docListeners = new Map();

  const document = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    title: 'Antigravity',
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? ''), remove() {} }),
    getElementById: (id) => docEl.querySelector(`#${id}`),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };

  const windowObj = {
    document,
    electronNative,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    location: { href: 'file:///antigravity/index.html', protocol: 'file:', pathname: '/antigravity/index.html', search: '', hash: '' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatchWindowEvent(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn({ type });
    },
    getComputedStyle(el) {
      if (typeof getComputedStyleImpl === 'function') return getComputedStyleImpl(el);
      return {
        backgroundColor: 'rgb(255, 255, 255)',
        color: 'rgb(24, 24, 27)',
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        getPropertyValue: () => '',
      };
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    localStorage: {
      _map: new Map(),
      getItem(k) {
        return this._map.has(k) ? this._map.get(k) : null;
      },
      setItem(k, v) {
        this._map.set(k, String(v));
      },
      removeItem(k) {
        this._map.delete(k);
      },
    },
  };

  const timers = new Set();
  const observers = new Set();
  let observerConstructions = 0;
  const sandbox = {
    window: windowObj,
    document,
    globalThis: null,
    console,
    location: windowObj.location,
    navigator: { userAgent: 'Mozilla/5.0 Windows' },
    performance: { now: () => Date.now() },
    getComputedStyle: windowObj.getComputedStyle.bind(windowObj),
    localStorage: windowObj.localStorage,
    MutationObserver: class {
      constructor() { observerConstructions++; }
      observe() { observers.add(this); }
      disconnect() { observers.delete(this); }
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb) => {
      const id = setTimeout(() => {
        timers.delete(id);
        cb(Date.now());
      }, 0);
      id.unref?.();
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => {
      timers.delete(id);
      clearTimeout(id);
    },
    setTimeout: (cb, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        cb();
      }, ms);
      id.unref?.();
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval: (cb, ms) => {
      const id = setInterval(cb, ms);
      id.unref?.();
      timers.add(id);
      return id;
    },
    clearInterval: (id) => {
      timers.delete(id);
      clearInterval(id);
    },
    cleanup() {
      try {
        windowObj.__agClaudeStudio?.destroy?.();
      } catch {}
      for (const id of timers) {
        clearTimeout(id);
        clearInterval(id);
      }
      timers.clear();
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  const listenerCount = map => [...map.values()].reduce((total, handlers) => total + handlers.length, 0);
  return { sandbox, window: windowObj, document, docEl, body, makeEl, cleanup: sandbox.cleanup,
    resources: () => ({ observers: observers.size, timers: timers.size, document: listenerCount(docListeners), window: listenerCount(winListeners) }),
    observerConstructions: () => observerConstructions,
  };
}

test('config schema supports quotaAutoRetry, compactEnhance, and logoInk=host', () => {
  assert.equal(cdp.DEFAULT_CONFIG.quotaAutoRetry, true);
  assert.equal(cdp.DEFAULT_CONFIG.compactEnhance, true);
  assert.equal(cdp.DEFAULT_CONFIG.logoInk, 'accent');

  assert.equal(cdp.validateConfigSetting('quotaAutoRetry', true), true);
  assert.equal(cdp.validateConfigSetting('quotaAutoRetry', false), true);
  assert.equal(cdp.validateConfigSetting('quotaAutoRetry', 'yes'), false);

  assert.equal(cdp.validateConfigSetting('compactEnhance', true), true);
  assert.equal(cdp.validateConfigSetting('compactEnhance', false), true);
  assert.equal(cdp.validateConfigSetting('compactEnhance', 1), false);

  assert.equal(cdp.validateConfigSetting('logoInk', 'host'), true);
  assert.equal(cdp.validateConfigSetting('logoInk', 'accent'), true);
  assert.equal(cdp.validateConfigSetting('logoInk', 'foreground'), true);
  assert.equal(cdp.validateConfigSetting('logoInk', 'rainbow'), false);

  const sanitized = cdp.sanitizeConfig({ quotaAutoRetry: false, compactEnhance: false, logoInk: 'host' });
  assert.equal(sanitized.quotaAutoRetry, false);
  assert.equal(sanitized.compactEnhance, false);
  assert.equal(sanitized.logoInk, 'host');
});

test('Sidecar settings UI has 5-locale entries, updated groups, flat sub-rows, and accurate all-off badges', () => {
  const i18nStart = STUDIO_HTML.indexOf('const PALETTE_OPTS = {');
  const groupEnd = STUDIO_HTML.indexOf('const ALL_SETTINGS_GROUP_IDS =');
  const dimStart = STUDIO_HTML.indexOf('function formatSmartRenameSummary(');
  const dimEnd = STUDIO_HTML.indexOf('let lastFormRenderKey =');
  assert.ok(i18nStart > 0 && groupEnd > i18nStart && dimStart > 0 && dimEnd > dimStart);

  const api = vm.runInNewContext(
    `${STUDIO_HTML.slice(i18nStart, groupEnd)}\n${STUDIO_HTML.slice(dimStart, dimEnd)}\n({ TEXTS, GROUP_DEFS, SUB_ROW_KEYS, ATTACHED_SUB_KEYS, smartRenameState, isRowCollapsedByParent, isRowDimmed, getGroupBadgeInfo })`,
    { Set, Array, Object },
  );

  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const items = api.TEXTS[lang]?.items;
    assert.ok(items?.quotaAutoRetry?.[0] && items?.quotaAutoRetry?.[1], `${lang} must define quotaAutoRetry`);
    assert.ok(items?.compactEnhance?.[0] && items?.compactEnhance?.[1], `${lang} must define compactEnhance`);
    assert.deepEqual(Array.from(items.smartRenameAutoMode[2], ([value]) => value), ['off', 'turn1', 'turn2']);
    assert.deepEqual(Array.from(items.smartRenamePreset[2], ([value]) => value), ['verb', 'topic', 'concise_en', 'custom']);
    assert.ok(Object.values(api.TEXTS[lang].subCluster.smartRename).every(Boolean));
    assert.ok(items?.workedForSummary?.[0] && items?.workedForSummary?.[1], `${lang} must define workedForSummary`);
    assert.ok(items?.conversationFork?.[0] && items?.conversationFork?.[1], `${lang} must define conversationFork`);
    assert.ok(
      /Windows/i.test(items?.windowUnreadBadge?.[1] || ''),
      `${lang} windowUnreadBadge description must include Windows taskbar caveat`,
    );
    assert.ok(api.TEXTS[lang]?.grpFineTune && api.TEXTS[lang]?.fineTuneBtn && api.TEXTS[lang]?.fineTuneBack && api.TEXTS[lang]?.fineTuneIntro, `${lang} must define fineTune copy`);
    for (const subKey of ['subFineTuneSurface', 'subFineTuneComposer', 'subFineTuneWorkflow', 'subFineTuneTelemetry']) {
      assert.ok(api.TEXTS[lang]?.[subKey], `${lang} must define ${subKey}`);
    }
    assert.ok(api.TEXTS[lang]?.subCluster?.requiresClaudeEffort && api.TEXTS[lang]?.subCluster?.requiresUsageStats, `${lang} must define fineTune cross-page dependency hints`);
    assert.ok(items?.contextMenus?.[0] && items?.contextMenus?.[1], `${lang} must define contextMenus`);
    for (const ctxKey of ['fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu']) {
      assert.ok(items?.[ctxKey]?.[0] && items?.[ctxKey]?.[1], `${lang} must keep ${ctxKey} item metadata for toast labels`);
      assert.ok(api.TEXTS[lang]?.contextMenuPills?.[ctxKey], `${lang} must define contextMenuPills.${ctxKey}`);
    }
    assert.deepEqual(
      Array.from(items.stepTimelineStyle[2], ([v]) => v),
      ['guide', 'card', 'off'],
      `${lang} stepTimelineStyle must include guide, card, and off options`,
    );
    assert.deepEqual(
      Array.from(items.logoInk[2], ([v]) => v),
      ['accent', 'foreground', 'host'],
      `${lang} logoInk must include host native icon option`,
    );
    assert.deepEqual(
      Array.from(items.ringMode[2], ([v]) => v),
      ['quota', 'quota-used', 'context', 'context-used', 'off'],
      `${lang} ringMode must offer quota, quota-used, context, context-used, and off options`,
    );
    assert.equal(
      items.nativeContextRing.length,
      2,
      `${lang} nativeContextRing must render as a toggle switch (2-tuple, no dropdown options)`,
    );
    assert.ok(
      items.nativeContextRing[1].includes('→'),
      `${lang} nativeContextRing description must include the localized Antigravity host setting path`,
    );
  }

  const byId = Object.fromEntries(api.GROUP_DEFS.map((g) => [g.id, Array.from(g.keys)]));
  assert.deepEqual(byId.basics, [
    'pinRightPane',
    'palette',
    'homeLayout',
  ]);
  assert.deepEqual(byId.appearance, [
    'glassEffect',
    'sidebarGlassOpacity',
    'composerRestyle',
    'sidebarRestyle',
    'periodicSelector',
    'effortSliderStyle',
    'effortDockPill',
    'orchestratorSwitch',
    'orchestratorCompactIcon',
  ]);
  assert.deepEqual(byId.motion, [
    'workingDots',
    'mascot',
    'geminiLoader',
    'smoothCaret',
    'homeRipple',
  ]);
  assert.deepEqual(byId.efficiency, [
    'compactChatLayout',
    'stepTimelineStyle',
    'fileLinkContextMenu',
    'imageContextMenu',
    'pluginCardContextMenu',
    'fileTreeContextMenu',
    'compactEnhance',
    'compactPill',
    'compactPreset',
    'smartRenameMenu',
  ]);
  assert.deepEqual(byId.fineTune, [
    'sidebarCompact',
    'sidebarPolish',
    'sidebarEmptyCollapse',
    'logoInk',
    'placeholderStyle',
    'effortAccent',
    'workedForSummary',
    'toolbarPluginPin',
    'conversationFork',
    'quotaAutoRetry',
    'windowUnreadBadge',
    'hudPolish',
  ]);
  assert.deepEqual(byId.thought, [
    'thoughtTranslate',
    'thoughtAutoTranslate',
    'thoughtAutoExpand',
  ]);
  assert.deepEqual(byId.labs, ['sidebarExtensionsSection']);
  assert.equal(api.SUB_ROW_KEYS.size, 0, 'all dependent rows use flat full-width Claude style');
  assert.equal(api.isRowDimmed('compactPreset', { compactEnhance: false }), true);
  assert.equal(api.isRowDimmed('compactPreset', { compactEnhance: true }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'off' }), true);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'context' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'context-used' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'quota' }), false);
  assert.equal(api.isRowDimmed('nativeContextRing', { usageStatsEnabled: true, inlineStats: true, ringMode: 'quota-used' }), false);

  for (const [key, parent, off, on] of [
    ['sidebarGlassOpacity', 'glassEffect', false, true],
    ['placeholderStyle', 'composerRestyle', false, true], ['homeRipple', 'homeLayout', 'off', 'studio'],
    ['pluginPageTranslate', 'language', 'en', 'ja'],
  ]) {
    assert.equal(api.isRowDimmed(key, { [parent]: off }), true);
    assert.equal(api.isRowDimmed(key, { [parent]: on }), false);
  }
  for (const subKey of [
    'sidebarGlassOpacity', 'effortDockPill', 'orchestratorCompactIcon', 'compactPreset',
    'ringMode', 'nativeContextRing', 'hudTopBarMode', 'hudTopBarQuota', 'thoughtAutoExpand',
  ]) {
    assert.equal(api.ATTACHED_SUB_KEYS.has(subKey), true, `${subKey} must be styled as attached sub-item`);
  }
  assert.equal(api.ATTACHED_SUB_KEYS.has('placeholderStyle'), false, 'fineTune placeholderStyle renders as standalone row');
  assert.equal(api.ATTACHED_SUB_KEYS.has('effortAccent'), false, 'fineTune effortAccent renders as standalone row');
  assert.equal(api.isRowCollapsedByParent('placeholderStyle', { composerRestyle: false }), false, 'cross-tab placeholderStyle stays visible and dimmed in fineTune');
  assert.equal(api.isRowDimmed('placeholderStyle', { composerRestyle: false }), true);
  assert.equal(api.isRowCollapsedByParent('effortDockPill', { composerRestyle: true, effortSliderStyle: 'off' }), true);
  assert.equal(api.isRowCollapsedByParent('effortDockPill', { composerRestyle: false, effortSliderStyle: 'chatgpt' }), true);
  assert.equal(api.isRowCollapsedByParent('effortDockPill', { composerRestyle: true, effortSliderStyle: 'chatgpt' }), false);
  assert.equal(api.isRowCollapsedByParent('effortAccent', { effortSliderStyle: 'chatgpt' }), false, 'cross-tab effortAccent stays visible and dimmed in fineTune');
  assert.equal(api.isRowDimmed('effortAccent', { effortSliderStyle: 'chatgpt' }), true);
  assert.equal(api.isRowDimmed('effortAccent', { effortSliderStyle: 'claude' }), false);
  assert.equal(api.isRowCollapsedByParent('orchestratorCompactIcon', { composerRestyle: true, orchestratorSwitch: false }), true);
  assert.equal(
    api.isRowCollapsedByParent('orchestratorCompactIcon', { composerRestyle: false, orchestratorSwitch: true }),
    true,
    'same-tab orchestratorCompactIcon collapses when composerRestyle is off'
  );
  assert.equal(
    api.isRowDimmed('orchestratorCompactIcon', { composerRestyle: false, orchestratorSwitch: true }),
    true,
    'orchestratorCompactIcon is dimmed when composerRestyle is off'
  );
  assert.equal(api.isRowCollapsedByParent('orchestratorCompactIcon', { composerRestyle: true, orchestratorSwitch: true }), false);
  assert.equal(api.isRowDimmed('orchestratorCompactIcon', { composerRestyle: true, orchestratorSwitch: true }), false);
  assert.equal(api.isRowCollapsedByParent('hudPolish', { usageStatsEnabled: false }), false, 'cross-tab hudPolish stays visible and dimmed in fineTune');
  assert.equal(api.isRowDimmed('hudPolish', { usageStatsEnabled: false }), true);
  assert.equal(api.isRowDimmed('hudPolish', { usageStatsEnabled: true }), false);
  assert.equal(api.isRowCollapsedByParent('compactPreset', { compactEnhance: false }), true);
  assert.equal(api.isRowCollapsedByParent('compactPreset', { compactEnhance: true }), false);
  assert.equal(api.isRowCollapsedByParent('hudTopBarMode', { usageStatsEnabled: true, hudTopBar: false }), true);
  assert.equal(api.isRowCollapsedByParent('hudTopBarQuota', { usageStatsEnabled: true, hudTopBar: false }), true);
  assert.equal(api.isRowCollapsedByParent('hudTopBarMode', { usageStatsEnabled: true, hudTopBar: true }), false);
  assert.equal(api.isRowCollapsedByParent('inlineStats', { usageStatsEnabled: false }), true);
  assert.equal(api.isRowCollapsedByParent('ringMode', { usageStatsEnabled: true, inlineStats: false }), true);
  assert.equal(api.isRowCollapsedByParent('thoughtAutoExpand', { thoughtTranslate: true, thoughtAutoTranslate: false }), true);
  assert.equal(api.isRowCollapsedByParent('thoughtAutoExpand', { thoughtTranslate: true, thoughtAutoTranslate: true }), false);
  assert.equal(api.isRowCollapsedByParent('homeRipple', { homeLayout: 'off' }), false, 'cross-tab homeRipple stays visible and dimmed');
  const t = api.TEXTS.en;
  const thoughtCfg = { thoughtTranslate: true, thoughtAutoTranslate: true, thoughtAutoExpand: true };
  assert.equal(api.getGroupBadgeInfo('thought', thoughtCfg, t, false).text, '2/2 on');
  assert.equal(api.getGroupBadgeInfo('thought', { ...thoughtCfg, receivePrerelease: false }, t, false).text, '2/2 on');
  assert.equal(api.getGroupBadgeInfo('appearance', ALL_OFF_CONFIG, t, false).text, '0/6 on');
  assert.equal(
    api.getGroupBadgeInfo('appearance', { ...ALL_OFF_CONFIG, effortSliderStyle: 'claude', effortAccent: false }, t, false).text,
    '1/6 on',
    'Claude effort slider counts as active even when effortAccent is off',
  );
  assert.equal(api.getGroupBadgeInfo('motion', ALL_OFF_CONFIG, t, false).text, '0/5 on');
  assert.equal(
    api.getGroupBadgeInfo('motion', { ...ALL_OFF_CONFIG, homeLayout: 'off', homeRipple: true }, t, false).text,
    '0/5 on',
    'homeRipple must not count when homeLayout is off',
  );
  assert.equal(api.getGroupBadgeInfo('efficiency', ALL_OFF_CONFIG, t, false).text, '0/5 on');
  const noRenamePreference = { ...ALL_OFF_CONFIG };
  delete noRenamePreference.smartRenameMenu;
  assert.equal(api.getGroupBadgeInfo('efficiency', noRenamePreference, t, false).text, '1/5 on');
  assert.equal(api.getGroupBadgeInfo('fineTune', ALL_OFF_CONFIG, t, false).text, '0/12 on');
  assert.equal(
    api.getGroupBadgeInfo('fineTune', { ...ALL_OFF_CONFIG, composerRestyle: false, placeholderStyle: 'studio', usageStatsEnabled: false, hudPolish: true }, t, false).text,
    '0/12 on',
    'dimmed cross-tab items in fineTune do not count when their parent is off',
  );
  assert.equal(api.getGroupBadgeInfo('efficiency', { ...ALL_OFF_CONFIG, smartRenameMenu: true }, t, false).text, '1/5 on');
  api.smartRenameState.autoMode = 'turn1';
  assert.equal(api.getGroupBadgeInfo('efficiency', ALL_OFF_CONFIG, t, false).text, '1/5 on');
  assert.equal(api.getGroupBadgeInfo('efficiency', noRenamePreference, t, false).text, '1/5 on');
  api.smartRenameState.autoMode = 'off';
  for (const ctxKey of ['fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu']) {
    assert.equal(
      api.getGroupBadgeInfo('efficiency', { ...ALL_OFF_CONFIG, [ctxKey]: true }, t, false).text,
      '1/5 on',
      `single enabled ${ctxKey} counts as 1 composite context menu item`,
    );
    const omitted = { ...ALL_OFF_CONFIG };
    delete omitted[ctxKey];
    assert.equal(
      api.getGroupBadgeInfo('efficiency', omitted, t, false).text,
      '1/5 on',
      `omitted ${ctxKey} defaults ON and counts as 1 composite item`,
    );
  }
  assert.equal(
    api.getGroupBadgeInfo('efficiency', {
      ...ALL_OFF_CONFIG,
      fileLinkContextMenu: true,
      imageContextMenu: true,
      pluginCardContextMenu: true,
      fileTreeContextMenu: true,
    }, t, false).text,
    '1/5 on',
    'all 4 enabled context menus count as 1 composite item',
  );
  assert.equal(api.getGroupBadgeInfo('thought', ALL_OFF_CONFIG, t, false).text, '0/2 on');
  assert.equal(api.getGroupBadgeInfo('labs', ALL_OFF_CONFIG, t, false).text, '1');
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const loc = api.TEXTS[lang];
    assert.ok(loc.grpThought, `${lang} must define grpThought`);
    for (const sk of ['subSurfaceSkin', 'subModelWidgets', 'subReadingClarity', 'subWorkflowTools']) {
      assert.ok(loc[sk], `${lang} must define ${sk}`);
    }
  }
});

test('all-switches-off runtime leaves zero quota retry widget, zero compact hint, zero glyph/home-sheet tags, zero titleBarOverlay calls, and zero planner mutations', async () => {
  const overlayCalls = [];
  const plannerSelectCalls = [];
  const dom = createDomSandbox({
    electronNative: {
      setTitleBarOverlay(opts) {
        overlayCalls.push(opts);
      },
    },
  });

  try {
    // 1. Quota-exhausted banner with Retry button
    const convo = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const banner = dom.makeEl('div', { text: 'You have reached the quota limit. Your quota will reset in 12 minutes.' });
    const retryBtn = dom.makeEl('button', { text: 'Retry' });
    banner.appendChild(retryBtn);
    convo.appendChild(banner);

    // 2. Composer card with standalone /compact chip + model trigger with orchestrator Fiber
    const inputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = dom.makeEl('div', { className: 'surface-composer-card' });
    const edWrap = dom.makeEl('div', { className: 'relative w-full' });
    const ed = dom.makeEl('div', { attrs: { contenteditable: 'true' } });
    const chip = dom.makeEl('span', { attrs: { 'data-lexical-decorator': 'true' }, text: '/compact' });
    ed.appendChild(chip);
    edWrap.appendChild(ed);

    const modelBtn = dom.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Orchestrator' });
    modelBtn.__reactProps$test = {
      modelOptions: [{ value: 1, label: 'Orchestrator' }],
      selectedModel: { value: 1, label: 'Orchestrator' },
      orchestratorPlanners: [{ value: 2, label: 'Gemini 4 Neon High' }],
      orchestratorPick: {
        model: 0,
        select(v) {
          plannerSelectCalls.push(v);
        },
      },
    };
    card.append(edWrap, modelBtn);
    inputBox.appendChild(card);

    // 3. Sidebar row with project glyph & home sheet
    const sidebarRow = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-row-sidebar' } });
    sidebarRow.appendChild(dom.makeEl('span', { attrs: { 'data-project-glyph': '1' } }));
    const sheet = dom.makeEl('div', { className: 'agy-sheet' });
    const home = dom.makeEl('div', { className: 'agy-home' });
    sheet.appendChild(home);

    dom.body.append(convo, inputBox, sidebarRow, sheet);

    vm.runInNewContext(cdp.buildInjectExpression(ALL_OFF_CONFIG), dom.sandbox);

    assert.equal(dom.docEl.getAttribute('data-ag-cs-palette'), null);
    assert.equal(dom.docEl.getAttribute('data-ag-cs-logo-ink'), null);
    assert.equal(dom.docEl.getAttribute('data-ag-cs-home-ripple'), null);

    assert.equal(dom.document.querySelectorAll('.ag-cs-quota-retry-wrap').length, 0, 'quotaAutoRetry=false mounts no widget');
    assert.equal(dom.document.querySelectorAll('.ag-cs-compact-hint').length, 0, 'compactEnhance=false mounts no guide hint');
    assert.equal(ed._listenerCount('input'), 0, 'compactEnhance=false binds no editor input listener');
    assert.equal(sidebarRow.hasAttribute('data-ag-cs-has-glyph'), false, 'sidebarRestyle=false sets no glyph attr');
    assert.equal(sheet.hasAttribute('data-ag-cs-home-sheet'), false, 'palette=host + homeLayout=off sets no home-sheet attr');
    assert.equal(plannerSelectCalls.length, 0, 'orchestratorSwitch=false + periodic=false + effort=off must not mutate planner');
    assert.equal(overlayCalls.length, 0, 'palette=host must not call setTitleBarOverlay');

    dom.window.dispatchWindowEvent('focus');
    assert.equal(overlayCalls.length, 0, 'window focus under palette=host must still not call setTitleBarOverlay');

    // Hot toggle ON then OFF for quotaAutoRetry, compactEnhance, and palette
    dom.window.__agClaudeStudio.refreshConfig({
      quotaAutoRetry: true,
      compactEnhance: true,
      palette: 'claude',
      sidebarRestyle: true,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(dom.document.querySelectorAll('.ag-cs-quota-retry-wrap').length, 1, 'quotaAutoRetry=true mounts widget');
    assert.equal(dom.document.querySelectorAll('.ag-cs-compact-hint').length, 1, 'compactEnhance=true mounts guide hint');
    assert.equal(sidebarRow.getAttribute('data-ag-cs-has-glyph'), '1');
    assert.equal(sheet.getAttribute('data-ag-cs-home-sheet'), '1');
    assert.equal(overlayCalls.length, 1, 'palette=claude syncs titleBarOverlay');

    // Switch everything back OFF
    dom.window.__agClaudeStudio.refreshConfig(ALL_OFF_CONFIG);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(dom.document.querySelectorAll('.ag-cs-quota-retry-wrap').length, 0, 'hot disable removes quota retry widget');
    assert.equal(dom.document.querySelectorAll('.ag-cs-compact-hint').length, 0, 'hot disable removes compact hint');
    assert.equal(ed._listenerCount('input'), 0, 'hot disable detaches editor listeners');
    assert.equal(sidebarRow.hasAttribute('data-ag-cs-has-glyph'), false, 'hot disable removes glyph attr');
    assert.equal(sheet.hasAttribute('data-ag-cs-home-sheet'), false, 'hot disable removes home-sheet attr');
    assert.equal(overlayCalls.length, 2, 'switching claude -> host restores titleBarOverlay once');
    dom.window.dispatchWindowEvent('focus');
    assert.equal(overlayCalls.length, 2, 'after restoring to host, subsequent focus must not re-call setTitleBarOverlay');
  } finally {
    dom.cleanup();
  }
});

test('compact chat styles affect scoped spacing without overriding list or code flow', () => {
  const rules = [...STYLE_CSS.matchAll(/(html\[data-ag-cs-style\]\[data-ag-cs-compact-chat="1"\][^{]+)\{([^}]+)\}/g)];
  assert.ok(rules.length >= 4);
  for (const [, selector, body] of rules) {
    assert.match(selector, /\[data-testid="conversation-view"\]/);
    assert.doesNotMatch(selector, /(?:>|\s)(?:li|ol|ul|pre|code)(?:[\s:>,]|$)/);
    assert.doesNotMatch(body, /position:|transform:|display:|list-style:|overflow:/);
  }
  assert.ok(rules.some(([, selector, body]) => selector.includes('user-input-step') && /padding-block: 0\.15rem/.test(body)));
});

test('style.css has zero unguarded host visual rules active when all switches are OFF', () => {
  const noComments = STYLE_CSS.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const lines = noComments.split('\n');

  function isGatedOrAllowedInAllOff(sel) {
    // Active only for non-host palettes
    if (/data-ag-cs-palette=["']?(claude|obsidian)/.test(sel)) return true;
    if (/data-ag-cs-palette\$=["']?-dark/.test(sel)) return true;
    if (/:not\(\[data-ag-cs-palette=["']?host["']?\]\)/.test(sel)) return true;
    // Active only when a specific feature switch is ON
    if (/data-ag-cs-(glass|composer|sidebar|sidebar-compact|effort-accent|smooth-caret|periodic|gemini-loader|working-dots|home-ripple|rim|wf-summary|fork|fx-glass|fx-glow|fx-media|fx-scrollbar|fx-terminal|fx-voice)=["']?on/.test(sel)) return true;
    if (/data-ag-cs-compact-chat=["']?1/.test(sel)) return true;
    if (/data-ag-cs-step-timeline=["']?(guide|card)/.test(sel)) return true;
    if (/data-ag-cs-native-ctx-ring=["']?hide/.test(sel)) return true;
    if (/data-ag-cs-home=["']?(studio|classic)/.test(sel)) return true;
    if (/data-ag-cs-effort-slider=["']?(claude|chatgpt|on)/.test(sel)) return true;
    if (/data-ag-cs-logo-ink=["']?(accent|foreground)/.test(sel)) return true;
    if (/data-ag-cs-pin-sidecar=["']?studio/.test(sel)) return true;
    // Active only on JS-tagged transient states or own plugin elements
    // Native indicator markers are only written with usage stats active and are
    // removed when that parent turns off, even when the native ring stays visible.
    // A native panel can be quiet only while a Studio-owned refresh is active.
    if (/\[data-testid="context-usage-panel"\]\[data-ag-cs-native-quiet="1"\]/.test(sel)) return true;
    if (/\[data-testid="context-usage-indicator"\]\[data-ag-cs-native-ctx-(?:pct\]|level="(?:warn|danger)"\])/.test(sel)) return true;
    // Exact P13 runtime-owned host markers, stripped on feature disable or uninstall.
    if (/\[data-ag-cs-(?:tree-row="1"|project-active="1"|empty-placeholder="hidden")\]/.test(sel)) return true;
    // Only the open conversation menu can be marked while AI Rename has focus.
    if (/\[role="menu"\]\[data-ag-cs-smart-rename-current\]/.test(sel)) return true;
    if (/data-ag-cs-(dock-open|dock-solo|dock-inset|dock-dragging|dock-hidden|docked-slot|dock-aux-max|periodic-open|glass-search|caret-host|caret-typing|caret-visible|convo-crab|crab-anchor|crab-tucked|crab-lifted|home-crab-tips|home-sheet|in-home|inline-model-wrap|has-compact-pill|compact-dock|ctx-dock|has-effort|has-hud-widgets|has-periodic|has-pin|has-glyph|takeover|thought-scroll|queued|quota-retry|quota-banner|quota-slot|quota-slim-active|quota-head|quota-head-has-close|quota-unwrap|quota-title|quota-no-icon|quota-body|quota-summary|quota-actions|quota-plans-hidden|quota-close|quota-trim-turn|quota-typea-hidden|gemini-loader-host|working-dots-host|hud-compact|cjk|placeholder|rim|smooth-caret)/.test(sel)) return true;
    if (/\.ag-cs-|#ag-cs-/.test(sel)) return true;
    // Pure variable definitions on html[data-ag-cs-style] / palette="host" (no visual property mutations on host elements)
    if (/^html\[data-ag-cs-style\](?:\[data-ag-cs-palette="host"\])?(?:\[data-ag-cs-host-theme="(?:light|dark)"\])?(?:\[data-ag-cs-quota-ring-style="(?:claude|apple)"\])?(?:\s*>\s*body\.(?:theme-light|light-theme|light))?$/.test(sel)) return true;
    return false;
  }

  let depth = 0;
  let inKeyframes = false;
  let kfDepth = 0;
  let buf = '';
  let bufStartLine = 1;
  const leaking = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (ch === '{') {
        const header = buf.trim().replace(/\s+/g, ' ');
        buf = '';
        if (/^@keyframes\b/i.test(header)) {
          inKeyframes = true;
          kfDepth = depth;
        } else if (!/^@(media|supports|layer|container)\b/i.test(header) && !inKeyframes && header) {
          const parts = [];
          let cur = '';
          let pd = 0;
          for (const c of header) {
            if (c === '(') pd += 1;
            else if (c === ')') pd = Math.max(0, pd - 1);
            if (c === ',' && pd === 0) {
              parts.push(cur.trim());
              cur = '';
            } else {
              cur += c;
            }
          }
          if (cur.trim()) parts.push(cur.trim());
          for (const p of parts) {
            if (p && !isGatedOrAllowedInAllOff(p)) {
              leaking.push(`L${bufStartLine}: ${p}`);
            }
          }
        }
        depth += 1;
        bufStartLine = i + 1;
      } else if (ch === '}') {
        depth = Math.max(0, depth - 1);
        if (inKeyframes && depth === kfDepth) inKeyframes = false;
        buf = '';
        bufStartLine = i + 1;
      } else {
        if (!buf.trim() && ch.trim()) bufStartLine = i + 1;
        buf += ch;
      }
    }
    buf += ' ';
  }

  assert.deepEqual(
    leaking,
    [],
    `Found CSS selectors still active when all switches are OFF:\n${leaking.join('\n')}`,
  );
});

test('all-off owns no resources; the same controller can wake and sleep repeatedly', () => {
  const dom = createDomSandbox();
  const proto = (dom.sandbox.CanvasRenderingContext2D = class { measureText() {} }).prototype;
  const native = proto.measureText;
  const storeSubs = new Set();
  const host = dom.makeEl('div', { attrs: { 'data-testid': 'new-conversation-button', 'data-ag-cs-rim': '1' } });
  host.__reactFiber$test = { memoizedProps: { store: {
    getState: () => ({ trajectorySummaries: {} }),
    subscribe(fn) { storeSubs.add(fn); return () => storeSubs.delete(fn); },
  } } };
  dom.body.appendChild(host);
  dom.docEl.setAttribute('data-ag-cs-style', '1');
  const off = { ...ALL_OFF_CONFIG, pluginPageTranslate: true, homeRipple: true, placeholderStyle: 'studio',
    thoughtAutoTranslate: true, thoughtAutoExpand: true, receivePrerelease: true };
  const assertIdle = () => {
    assert.deepEqual(dom.resources(), { observers: 0, timers: 0, document: 0, window: 0 });
    assert.equal(storeSubs.size, 0);
    assert.equal(proto.measureText, native);
    assert.equal(dom.docEl.hasAttribute('data-ag-cs-style'), false);
    assert.equal(dom.window.__agCsI18n, undefined);
    assert.equal(dom.window.__agCsOnPeriodicSyncResult, undefined);
  };
  try {
    const result = vm.runInNewContext(cdp.buildInjectExpression(off), dom.sandbox);
    assert.equal(result.status, 'ok');
    const ctl = dom.window.__agClaudeStudio;
    assertIdle();
    assert.equal(dom.observerConstructions(), 0);
    assert.equal(host.hasAttribute('data-ag-cs-rim'), false);
    for (const singleSwitch of [{ compactChatLayout: true }, { windowUnreadBadge: true }, { fileLinkContextMenu: true }, { imageContextMenu: true }, { pluginCardContextMenu: true }, { fileTreeContextMenu: true }, { conversationFork: true }, { smartRenameMenu: true }, { glassEffect: true }, { usageStatsEnabled: true }, { quotaAutoRetry: true }, { thoughtTranslate: true },
      { sidebarPolish: true }, { sidebarEmptyCollapse: true }, { sidebarExtensionsSection: true }]) {
      ctl.refreshConfig(singleSwitch);
      const active = dom.resources();
      assert.ok(active.observers > 0 && active.timers > 0 && active.document >= 17 && active.window >= 3);
      assert.equal(storeSubs.size, 1);
      assert.notEqual(proto.measureText, native);
      assert.equal(dom.docEl.getAttribute('data-ag-cs-style'), '1');
      assert.equal(dom.docEl.getAttribute('data-ag-cs-compact-chat'), singleSwitch.compactChatLayout ? '1' : null);
      ctl.refreshConfig(singleSwitch);
      assert.equal(dom.resources().document, active.document);
      for (const fn of storeSubs) fn(); // queues a debounce that must not survive detach
      ctl.refreshConfig(off);
      assertIdle();
      assert.deepEqual(Object.keys(ctl).sort(), ['codeHash', 'destroy', 'refreshConfig', 'refreshDelta', 'version']);
    }
    ctl.destroy();
    ctl.refreshConfig({ palette: 'claude' });
    assertIdle();
    assert.equal(dom.window.__agClaudeStudio, undefined);
  } finally { dom.cleanup(); }
});

test('an upgraded renderer with a dormant local profile stays asleep until explicitly enabled', () => {
  // 1. Omitted newly default-on keys (smartRenameMenu, workingDots, sidebarPolish, windowUnreadBadge)
  {
    const dom = createDomSandbox();
    const { smartRenameMenu, sidebarPolish, windowUnreadBadge, ...legacy } = ALL_OFF_CONFIG;
    const { smartRenameMenu: _m, sidebarPolish: _s, windowUnreadBadge: _u, ...base } = cdp.DEFAULT_CONFIG;
    dom.window.localStorage.setItem('agClaudeStyle.settings.v1', JSON.stringify(legacy));
    dom.window.localStorage.setItem('agClaudeStyle.lastFileConfig.v1', JSON.stringify(base));
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), dom.sandbox);
      assert.equal(dom.observerConstructions(), 0);
      dom.window.__agClaudeStudio.refreshConfig({ smartRenameMenu: false });
      dom.window.__agClaudeStudio.refreshConfig({ smartRenameMenu: true });
      assert.ok(dom.observerConstructions() > 0);
    } finally { dom.window.__agClaudeStudio?.destroy(); }
  }

  // 2. Existing keys whose defaults flipped false -> true (sidebarPolish, windowUnreadBadge, hudPolish)
  {
    const dom = createDomSandbox();
    const legacyBase = {
      ...cdp.DEFAULT_CONFIG,
      sidebarPolish: false,
      windowUnreadBadge: false,
      hudPolish: false,
    };
    dom.window.localStorage.setItem('agClaudeStyle.settings.v1', JSON.stringify(ALL_OFF_CONFIG));
    dom.window.localStorage.setItem('agClaudeStyle.lastFileConfig.v1', JSON.stringify(legacyBase));
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), dom.sandbox);
      assert.equal(dom.observerConstructions(), 0, 'false -> true default flip must not wake dormant local profile');
      const savedAfter = JSON.parse(dom.window.localStorage.getItem('agClaudeStyle.settings.v1') || '{}');
      assert.equal(savedAfter.sidebarPolish, false);
      assert.equal(savedAfter.windowUnreadBadge, false);

      // Re-injecting the same new defaults keeps the profile dormant
      dom.window.__agClaudeStudio.destroy();
      vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), dom.sandbox);
      assert.equal(dom.observerConstructions(), 0, 're-injection after default-flip migration stays dormant');

      // Enabling hudPolish alone while usageStatsEnabled is false stays dormant
      dom.window.__agClaudeStudio.refreshConfig({ hudPolish: true });
      assert.equal(dom.observerConstructions(), 0, 'hudPolish alone with usageStatsEnabled=false stays dormant');

      // Explicitly toggling sidebarPolish off -> on after migration wakes the runtime
      dom.window.__agClaudeStudio.refreshConfig({ sidebarPolish: false });
      dom.window.__agClaudeStudio.refreshConfig({ sidebarPolish: true });
      assert.ok(dom.observerConstructions() > 0, 'explicit sidebarPolish=true after migration wakes runtime');
    } finally { dom.window.__agClaudeStudio?.destroy(); }
  }

  // 3. Explicit windowUnreadBadge=true after default-flip migration also wakes the runtime
  {
    const dom = createDomSandbox();
    const legacyBase = {
      ...cdp.DEFAULT_CONFIG,
      sidebarPolish: false,
      windowUnreadBadge: false,
      hudPolish: false,
    };
    dom.window.localStorage.setItem('agClaudeStyle.settings.v1', JSON.stringify(ALL_OFF_CONFIG));
    dom.window.localStorage.setItem('agClaudeStyle.lastFileConfig.v1', JSON.stringify(legacyBase));
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), dom.sandbox);
      assert.equal(dom.observerConstructions(), 0);
      dom.window.__agClaudeStudio.refreshConfig({ windowUnreadBadge: false });
      dom.window.__agClaudeStudio.refreshConfig({ windowUnreadBadge: true });
      assert.ok(dom.observerConstructions() > 0, 'explicit windowUnreadBadge=true after migration wakes runtime');
    } finally { dom.window.__agClaudeStudio?.destroy(); }
  }

  // 4. Explicit single-key edit BEFORE migration still wakes the runtime instead of being swallowed
  for (const key of ['sidebarPolish', 'windowUnreadBadge']) {
    const dom = createDomSandbox();
    const legacyBase = {
      ...cdp.DEFAULT_CONFIG,
      sidebarPolish: false,
      windowUnreadBadge: false,
      hudPolish: false,
    };
    dom.window.localStorage.setItem('agClaudeStyle.settings.v1', JSON.stringify(ALL_OFF_CONFIG));
    dom.window.localStorage.setItem('agClaudeStyle.lastFileConfig.v1', JSON.stringify(legacyBase));
    try {
      const explicitSingleEdit = { ...legacyBase, [key]: true };
      vm.runInNewContext(cdp.buildInjectExpression(explicitSingleEdit), dom.sandbox);
      assert.ok(dom.observerConstructions() > 0, `explicit pre-migration ${key}=true must wake runtime`);
      const savedAfter = JSON.parse(dom.window.localStorage.getItem('agClaudeStyle.settings.v1') || '{}');
      assert.equal(savedAfter[key], true, `explicit pre-migration ${key}=true persists in local settings`);
    } finally { dom.window.__agClaudeStudio?.destroy(); }
  }
});

test('dormancy classification accounts for every default and config validator', () => {
  const a = RUNTIME.indexOf('  function isAllFeaturesDisabled(');
  const b = RUNTIME.indexOf('\n  }', a) + 4;
  const disabled = vm.runInNewContext(`(${RUNTIME.slice(a, b)})`);
  const passive = ['configSchemaVersion', 'pollIntervalMs', 'autoRelaunchWithCdp', 'exitOnHostClose',
    'paletteFollowSystem', 'sidebarGlassOpacity', 'homeRipple', 'placeholderStyle', 'effortDockPill', 'effortAccent',
    'inlineStats', 'footerLayout', 'cacheTtlHint', 'ringMode', 'quotaCycleMode', 'quotaRingStyle', 'nativeContextRing', 'ringOrder', 'turnBadges', 'turnBadgeHeatBar', 'turnBadgeHeatMode', 'hudTopBar', 'hudTopBarMode', 'hudTopBarQuota', 'hudTopBarQuotaLabel', 'hudBottomBar', 'hudRimProgress', 'hudPolish',
    'orchestratorCompactIcon', 'compactPill', 'compactPreset', 'compactCustomText',
    'pluginPageTranslate', 'translationDepth', 'i18nIgnoreSelectors', 'pinnedToolbarPlugins', 'receivePrerelease',
    'thoughtAutoTranslate', 'thoughtAutoExpand'];
  assert.equal(cdp.sanitizeConfig({ sidebarExtensionsSection: true }).sidebarExtensionsSection, true, 'unlocked Labs Chat toggle preserves true');
  for (const key of new Set([...Object.keys(cdp.DEFAULT_CONFIG), ...Object.keys(cdp.CONFIG_VALIDATORS)])) {
    const val = key === 'nativeContextRing' ? 'hide' : typeof cdp.DEFAULT_CONFIG[key] === 'boolean' ? true : cdp.DEFAULT_CONFIG[key];
    assert.equal(disabled({ ...ALL_OFF_CONFIG, [key]: val }), passive.includes(key), key);
  }
  assert.equal(disabled({ ...ALL_OFF_CONFIG, translationDepth: 'keep-terms' }), true, 'term overlay has no independent lifecycle');
  const { sidebarPolish, sidebarEmptyCollapse, sidebarExtensionsSection, windowUnreadBadge, ...previousConfig } = ALL_OFF_CONFIG;
  delete previousConfig.smartRenameMenu;
  const upgrade = cdp.upgradePersistedConfig(previousConfig);
  assert.equal(upgrade.migrated, true);
  assert.equal(upgrade.config.smartRenameMenu, false);
  assert.equal(upgrade.config.sidebarPolish, false);
  assert.equal(upgrade.config.windowUnreadBadge, false);
  assert.equal(disabled(upgrade.config), true, 'dormant profile omitting both newly default-on keys stays dormant after upgrade');
  assert.equal(cdp.upgradePersistedConfig(upgrade.config).migrated, false);
  assert.equal(cdp.sanitizeConfig({ ...previousConfig, glassEffect: true }).smartRenameMenu, true);
  assert.equal(cdp.sanitizeConfig({ ...previousConfig, glassEffect: true }).sidebarPolish, true);
  assert.equal(cdp.sanitizeConfig({ ...previousConfig, glassEffect: true }).windowUnreadBadge, true);
  assert.equal(cdp.sanitizeConfig({ ...previousConfig, smartRenameMenu: true }).smartRenameMenu, true);
  assert.equal(disabled(previousConfig), true, 'previous configs lacking the opt-in sidebar and unread keys stay dormant');
  assert.equal(disabled({ ...ALL_OFF_CONFIG, receivePrerelease: false, thoughtTranslate: true }), false, 'thoughtTranslate wakes runtime without receivePrerelease');
  assert.equal(disabled({ ...ALL_OFF_CONFIG, conversationFork: false, glassEffect: false, sidebarGlassOpacity: 40 }), true, 'non-default sidebarGlassOpacity stays dormant when glassEffect is off');
  assert.equal(cdp.DEFAULT_CONFIG.fileLinkContextMenu, true);
  assert.equal(cdp.DEFAULT_CONFIG.imageContextMenu, true);
  assert.equal(cdp.DEFAULT_CONFIG.pluginCardContextMenu, true);
  assert.equal(cdp.DEFAULT_CONFIG.fileTreeContextMenu, true);
  for (const ctxKey of ['fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu']) {
    const omitted = { ...ALL_OFF_CONFIG };
    delete omitted[ctxKey];
    assert.equal(disabled(omitted), false, `omitted ${ctxKey} defaults ON and wakes runtime`);
    assert.equal(disabled({ ...ALL_OFF_CONFIG, [ctxKey]: true }), false, `${ctxKey}=true wakes runtime`);
  }
  assert.equal(
    disabled({ ...ALL_OFF_CONFIG, usageStatsEnabled: false, inlineStats: true, ringMode: 'quota', turnBadges: true, turnBadgeHeatBar: true, turnBadgeHeatMode: 'context', hudTopBar: true, hudBottomBar: true, hudRimProgress: true }),
    true,
    'all-off stays dormant when usageStatsEnabled is false even if hidden HUD child preferences remain truthy',
  );
});

test('disabled orchestrator removes its switch before any Fiber access or model persistence', () => {
  const start = RUNTIME.indexOf('  function syncOrchestratorSwitch(');
  const end = RUNTIME.indexOf('\n  }', start) + 4;
  let removals = 0;
  const sync = vm.runInNewContext(`(${RUNTIME.slice(start, end)})`, {
    runtime: { cfg: ALL_OFF_CONFIG }, isEffortSliderEnabled: () => false,
    periodicCore: { resolveOrchestratorState: assert.fail }, getModelFiberProps: assert.fail,
    rememberStandardModel: assert.fail, localStorage: { getItem: assert.fail, setItem: assert.fail },
  });
  sync({ querySelector(selector) {
    assert.equal(selector, '.ag-cs-orch-switch'); return { remove() { removals++; } };
  } }, null, {});
  assert.equal(removals, 1);
});

test('pre-DOM destroy removes both readiness listeners and cannot start a later lifecycle', () => {
  const dom = createDomSandbox();
  const ctx = vm.createContext(dom.sandbox);
  vm.runInContext(cdp.readRuntimeBundle(), ctx);
  assert.equal(Object.hasOwn(dom.sandbox, '__agCsRuntimeParts'), false);
  dom.document.documentElement = null;
  dom.sandbox.__agCsUiMain(cdp.DEFAULT_CONFIG);
  assert.equal(dom.resources().document, 2);
  dom.window.__agClaudeStudio.destroy();
  assert.deepEqual(dom.resources(), { observers: 0, timers: 0, document: 0, window: 0 });
});

test('standalone CDP removal restores host DOM and PDF guard without relying on destroy', () => {
  for (const failure of ['absent', 'throws', 'wrapped']) {
    const dom = createDomSandbox();
    const proto = (dom.sandbox.CanvasRenderingContext2D = class { measureText() { return 5; } }).prototype;
    const native = proto.measureText;
    const ctx = vm.createContext(dom.sandbox);
    vm.runInContext(cdp.readRuntimeBundle(), ctx);
    dom.sandbox.__agCsUiMain({ ...ALL_OFF_CONFIG, periodicSelector: true });
    const guard = proto.measureText;
    assert.notEqual(guard, native);
    const newer = function (...args) { return guard.apply(this, args); };
    if (failure === 'wrapped') proto.measureText = newer;
    // The registered destructor handles a broken public API. Also exercise recovery
    // from older runtimes with no registered callback at all.
    const dispose = dom.window.__agClaudeStudio.destroy;
    if (failure !== 'throws') delete dom.sandbox.__agCsCleanups;
    dom.window.__agClaudeStudio = failure === 'absent' ? undefined : { destroy() { throw Error('stale controller'); } };
    const rootAttrs = 'style palette home composer sidebar sidebar-compact logo-ink pin-sidecar smooth-caret gemini-loader native-ctx-ring';
    const hostAttrs = 'placeholder queued takeover rim crab-anchor caret-host caret-typing caret-visible crab-lifted has-effort tree-row project-active empty-project empty-placeholder';
    const host = dom.makeEl('div', { className: 'native ag-cs-effort-badge ag-cs-thought-orig-hidden', attrs: { 'data-testid': 'native' } });
    dom.body.appendChild(host);
    for (const [el, attrs] of [[dom.docEl, rootAttrs], [host, hostAttrs]]) {
      for (const name of attrs.split(' ')) el.setAttribute('data-ag-cs-' + name, '1');
    }
    const vars = ['--ag-cs-rim-color', '--ag-cs-crab-lift', '--ag-cs-effort-cut'];
    for (const prop of vars) host.style.setProperty(prop, 'test');
    host.style.setProperty('margin-bottom', '14px');
    for (const cls of ['ag-cs-page-translate-btn', 'ag-cs-file-menu', 'ag-cs-file-toast', 'ag-cs-script-chat-card', 'ag-cs-sidebar-extensions']) {
      host.appendChild(dom.makeEl('div', { className: cls }));
    }
    host.appendChild(dom.makeEl('style', { id: 'ag-cs-periodic-dynamic' }));
    vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
    for (const [el, attrs] of [[dom.docEl, rootAttrs], [host, hostAttrs]]) {
      for (const name of attrs.split(' ')) assert.equal(el.getAttribute('data-ag-cs-' + name), null, name);
    }
    for (const prop of vars) assert.equal(host.style.getPropertyValue(prop), '');
    assert.equal(host.style.getPropertyValue('margin-bottom'), '14px');
    assert.equal(host.getAttribute('data-testid'), 'native');
    assert.equal(host.className, 'native');
    assert.equal(host.children.length, 0);
    assert.equal(proto.measureText, failure === 'wrapped' ? newer : native);
    const canvas = dom.makeEl('canvas', { className: 'hiddenCanvasElement' });
    dom.body.appendChild(canvas);
    assert.equal(proto.measureText.call({ canvas }), 5);
    assert.equal(canvas.parentElement, dom.body);
    if (failure === 'throws') assert.deepEqual(dom.resources(), { observers: 0, timers: 0, document: 0, window: 0 });
    dispose();
    dom.cleanup();
  }
});
