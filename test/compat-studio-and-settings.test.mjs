import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import cdp from '../src/cdp.js';
import i18nLocales from '../src/i18n-locales.js';
import mcpHost from '../plugin/mcp-host.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function readSettingsScript(name) {
  return fs.readFileSync(path.join(ROOT_DIR, 'sidecars/studio/ui/scripts', name), 'utf8');
}

test('MCP lifecycle host exposes zero tools and Studio UI exposes pure palettes, glassEffect, Periodic Table, and usageStatsEnabled without Aurora or Liang Wufeng', async () => {
  const initRes = mcpHost.handleMcpJsonRpcMessage(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    '1.3.0'
  );
  assert.equal(initRes.result.serverInfo.name, 'agy-claude-studio-host');
  assert.equal(initRes.result.serverInfo.version, '1.3.0');

  const toolsRes = mcpHost.handleMcpJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, '1.3.0');
  assert.deepEqual(toolsRes.result.tools, []);

  const studioHtml = readStudioHtml();
  assert.ok(studioHtml.includes('usageStatsEnabled'), 'Studio UI includes usageStatsEnabled master toggle');
  assert.ok(studioHtml.includes('pinRightPane'), 'Studio UI includes pinRightPane dropdown');
  assert.equal(studioHtml.includes('hudFooterChip'), false, 'Studio UI removes deprecated hudFooterChip toggle');
  assert.equal(studioHtml.includes('hudCompact'), false, 'Studio UI removes deprecated hudCompact toggle');
  assert.equal(studioHtml.includes('超过 1 分钟（推荐）'), false, 'Studio UI removes recommended-time label from notify duration options');
  assert.equal(studioHtml.includes('btn-open-um'), false, 'Studio UI removes redundant Usage Monitor button from narrow header');
  assert.ok(studioHtml.includes('黑曜石'), 'Studio UI labels obsidian palette as 黑曜石');
  assert.ok(studioHtml.includes('glassEffect'), 'Studio UI includes standalone glassEffect toggle');
  assert.ok(studioHtml.includes('periodicSelector'), 'Studio UI includes periodicSelector toggle');
  assert.equal(studioHtml.includes('paletteEnabled'), false, 'Studio UI no longer has redundant paletteEnabled toggle');
  assert.equal(studioHtml.includes('Gemini Aurora'), false, 'Studio UI no longer has Aurora wallpaper themes');
  assert.ok(studioHtml.includes('Claude Studio'), 'Studio UI uses renamed brand title');
  assert.ok(studioHtml.includes('section-body') && studioHtml.includes('section-chevron') && studioHtml.includes('is-collapsed'), 'Studio UI provides collapsible section panels');
  assert.ok(studioHtml.includes('agCsStudioCollapsedGroups'), 'Studio UI persists collapsed group state in localStorage');
  assert.ok(
    studioHtml.includes('panel-chat') && studioHtml.includes('panel-tools') && studioHtml.includes('panel-settings'),
    'Studio UI splits Chat, Tools, and Settings tabs'
  );
  assert.ok(studioHtml.includes('btn-header-upgrade') && studioHtml.includes('cd-inspector'), 'Studio UI includes header upgrade pill and Claude-style chat inspector');
  assert.match(
    studioHtml,
    /id="btn-check-update">\s*<svg[^>]*><path d="M21 12a9 9 0 1 1-2\.64-6\.36"\/><path d="M21 3v6h-6"\/><\/svg>/,
    'Check Updates button uses the same refresh icon as Update Pack'
  );
  assert.match(
    studioHtml,
    /id="btn-self-update"[^>]*>\s*<svg[^>]*><path d="M12 5v14"\/><path d="m19 12-7 7-7-7"\/><\/svg>/,
    'One-click Update button uses the downward download arrow icon'
  );
  assert.ok(studioHtml.includes('agCsStudioActiveTab') && studioHtml.includes('agCsStudioCollapseDefaultV2'), 'Studio UI persists active tab and defaults settings cards collapsed on v2');
  assert.ok(studioHtml.includes('notify-section') && studioHtml.includes('overview-notify-card'), 'Studio UI includes mobile push cards on both Overview and Settings');
  assert.match(studioHtml, /id="notify-suppress-children" aria-labelledby="notify-suppress-children-name"/);
  assert.equal((studioHtml.match(/suppressChildren: \[/g) || []).length, 5, 'filter has a label and hint in all five UI locales');
  assert.ok(studioHtml.includes('/api/notify') && studioHtml.includes('/api/notify/test'), 'Studio UI wires mobile push save and test endpoints');
  assert.equal(/liangwufeng|performanceBackdrop/i.test(studioHtml), false, 'Studio UI contains no Liang Wufeng controls');

  const css = cdp.readCss();
  assert.match(css, /\.agy-composer-footer\s*\{[\s\S]*?position:\s*relative\s*!important/, 'Composer footer establishes positioning context so Tier-1 controls stay immune to bottom HUD bar');
  assert.match(css, /permissions-selector-trigger[\s\S]*?order:\s*9\s*!important/, 'Permissions selector sits on the right side of the Claude-style footer');
  assert.match(css, /button\[aria-haspopup="menu"\][\s\S]*?left:\s*10px\s*!important[\s\S]*?bottom:\s*calc\(100%\s*\+\s*18px\)\s*!important/, 'Add (+) button is pinned inside Tier-1 left edge');
  assert.match(css, /div:nth-child\(2\)\s*>\s*div\.flex[\s\S]*?bottom:\s*calc\(100%\s*\+\s*18px\)\s*!important/, 'Voice/Mic & Send cluster is pinned inside Tier-1 right edge');

  const studioMod = await import('../sidecars/studio/main.mjs');

  const logoSvg = fs.readFileSync(path.join(ROOT_DIR, 'assets', 'logo.svg'), 'utf8');
  assert.ok(logoSvg.includes('ag-cs-gemini-star'), 'Plugin tab logo uses crisp Gemini sparkle star vector SVG');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-um-detect-'));
  try {
    assert.equal(studioMod.detectUsageMonitorInstalled([tmpRoot]), false, 'Detects missing usage-monitor cleanly');
    const umDir = path.join(tmpRoot, 'usage-monitor');
    fs.mkdirSync(umDir, { recursive: true });
    fs.writeFileSync(path.join(umDir, 'plugin.json'), JSON.stringify({ name: 'usage-monitor', version: '1.5.3' }), 'utf8');
    assert.equal(studioMod.detectUsageMonitorInstalled([tmpRoot]), true, 'Detects installed usage-monitor plugin');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('cdp.syncRemoteI18nCompat and Studio update helpers validate remote payloads and git safety', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-compat-'));
  try {
    const mockFetch = async (url) => {
      if (String(url).includes('i18n-compat.json')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              version: 2,
              updatedAt: '2026-11-24',
              protocol: ['[translate="no"]'],
              plugins: [
                { id: 'demo-plugin', name: 'Demo', selectors: ['#demo-plugin-root', '<bad>'] },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            tag_name: 'v2.2.0',
            name: 'v2.2.0',
            html_url: 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.2.0',
            published_at: '2026-11-24T00:00:00Z',
          };
        },
      };
    };

    const syncRes = await cdp.syncRemoteI18nCompat({
      pluginDataDir: tmpDir,
      fetchFn: mockFetch,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.version, 2);
    assert.equal(syncRes.pluginCount, 1);

    const extra = cdp.resolveExtraI18nOptOutSelectors(
      { i18nIgnoreSelectors: ['.my-custom-badge'] },
      tmpDir
    );
    assert.ok(extra.includes('#demo-plugin-root'));
    assert.ok(extra.includes('.my-custom-badge'));
    assert.ok(!extra.includes('<bad>'), 'Unsafe selector must be filtered out');

    const studioMod = await import('../sidecars/studio/main.mjs');
    assert.equal(studioMod.compareSemver('2.2.0', '2.1.0'), 1);
    assert.equal(studioMod.compareSemver('2.1.0', '2.1.0'), 0);
    assert.equal(studioMod.compareSemver('2.0.9', '2.1.0'), -1);

    const upd = await studioMod.checkStudioUpdate({
      fetchFn: mockFetch,
      pluginDir: tmpDir,
      currentVersion: '2.1.0',
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.hasUpdate, true);
    assert.equal(upd.latestVersion, '2.2.0');
    assert.equal(upd.isGitRepo, false);

    // HTTP 403 rate-limit on api.github.com falls back to release web redirect (zero rate limit)
    const updFallbackRedirect = await studioMod.checkStudioUpdate({
      pluginDir: tmpDir,
      currentVersion: '2.1.0',
      fetchFn: async (url) => {
        if (String(url).includes('api.github.com')) {
          return { ok: false, status: 403 };
        }
        if (String(url).includes('/releases/latest')) {
          return {
            ok: false,
            status: 302,
            headers: new Map([['location', 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.2.1']]),
          };
        }
        return { ok: false, status: 500 };
      },
    });
    assert.equal(updFallbackRedirect.ok, true);
    assert.equal(updFallbackRedirect.source, 'release-redirect');
    assert.equal(updFallbackRedirect.latestVersion, '2.2.1');
    assert.equal(updFallbackRedirect.hasUpdate, true);

    // If both API and release redirect fail, falls back to raw package.json
    const updFallbackRaw = await studioMod.checkStudioUpdate({
      pluginDir: tmpDir,
      currentVersion: '2.1.0',
      fetchFn: async (url) => {
        if (String(url).includes('package.json')) {
          return { ok: true, status: 200, async json() { return { version: '2.1.0' }; } };
        }
        return { ok: false, status: 403, headers: new Map() };
      },
    });
    assert.equal(updFallbackRaw.ok, true);
    assert.equal(updFallbackRaw.source, 'raw-package');
    assert.equal(updFallbackRaw.latestVersion, '2.1.0');
    assert.equal(updFallbackRaw.hasUpdate, false);

    // Unreleased remote i18n-compat.json (HTTP 404) falls back cleanly to bundled whitelist
    const compat404 = await studioMod.syncI18nCompatWhitelist({
      pluginDataDir: tmpDir,
      fetchFn: async () => ({ ok: false, status: 404 }),
      reinjectFn: async () => {},
    });
    assert.equal(compat404.ok, true);
    assert.equal(compat404.fallbackToBundled, true);
    assert.equal(compat404.status, 404);
    assert.ok(compat404.selectorCount > 0);

    const nonGitSelf = await studioMod.performStudioSelfUpdate({ pluginDir: tmpDir });
    assert.equal(nonGitSelf.ok, false);
    assert.equal(nonGitSelf.reason, 'not_git_repo');

    fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });
    const dirtySelf = await studioMod.performStudioSelfUpdate({
      pluginDir: tmpDir,
      execFn: (cmd, args) => (args[0] === 'status' ? ' M cdp.js\n' : 'main\n'),
    });
    assert.equal(dirtySelf.ok, false);
    assert.equal(dirtySelf.reason, 'dirty_worktree');

    let reinjected = false;
    const pulledCalls = [];
    const upstream = 'a'.repeat(40);
    const cleanSelf = await studioMod.performStudioSelfUpdate({
      pluginDir: tmpDir,
      execFn: (cmd, args) => {
        pulledCalls.push(args.join(' '));
        if (args[0] === 'status') return '';
        if (args[0] === 'rev-parse') return args[1] === '--verify' ? upstream : 'main\n';
        if (args[0] === 'merge') return 'Updating 4c06173..abc1234\nFast-forward\n';
        return '';
      },
      reinjectFn: async () => {
        reinjected = true;
      },
    });
    assert.equal(cleanSelf.ok, true);
    assert.equal(cleanSelf.updated, true);
    assert.equal(reinjected, true);
    assert.ok(pulledCalls.includes(`merge --ff-only --no-overwrite-ignore ${upstream}`));

    // Notify API helpers stay isolated in notify.json and deliver localized test payloads
    const notifyDir = path.join(tmpDir, 'notify-isolation');
    const initialNotify = studioMod.getNotifyConfigApi({ dataDir: notifyDir });
    assert.equal(initialNotify.ok, true);
    assert.equal(initialNotify.configured, false);
    assert.equal(initialNotify.config.suppressChildNotifications, true);

    const unconfTest = await studioMod.testNotifyApi({}, { dataDir: notifyDir, fetchFn: async () => ({ ok: true }) });
    assert.equal(unconfTest.ok, false);
    assert.equal(unconfTest.error, 'not_configured');

    const savedNotify = studioMod.saveNotifyConfigApi(
      {
        enabled: true,
        channel: 'ntfy',
        minDurationSec: 20,
        suppressChildNotifications: false,
        channels: { ntfy: { topic: 'my-phone' } },
      },
      { dataDir: notifyDir }
    );
    assert.equal(savedNotify.ok, true);
    assert.equal(savedNotify.configured, true);
    assert.equal(savedNotify.config.suppressChildNotifications, false);
    assert.equal(studioMod.getNotifyConfigApi({ dataDir: notifyDir }).config.suppressChildNotifications, false);
    assert.equal(fs.existsSync(path.join(notifyDir, 'notify.json')), true);
    assert.equal(fs.existsSync(path.join(notifyDir, 'config.json')), false);

    let capturedTestReq = null;
    const okTest = await studioMod.testNotifyApi(null, {
      dataDir: notifyDir,
      language: 'en',
      fetchFn: async (url, init) => {
        capturedTestReq = { url, init };
        return { ok: true, status: 200, async text() { return '{}'; } };
      },
    });
    assert.equal(okTest.ok, true);
    assert.equal(capturedTestReq.url, 'https://ntfy.sh/');
    const bodyObj = JSON.parse(capturedTestReq.init.body);
    assert.equal(bodyObj.topic, 'my-phone');
    assert.ok(bodyObj.title.includes('Test Push Notification'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ui-runtime persists and restores Orchestrator planner effort when Antigravity restarts with orchestratorPick.model === 0', () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      isConnected: true,
      _text: opts.text || '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined ? !classes.has(c) : f) classes.add(c); else classes.delete(c); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return this._text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
      set innerHTML(v) { this._text = String(v ?? ''); children.length = 0; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      getAttribute(k) { return k === 'class' ? this.className : (attrs.has(k) ? attrs.get(k) : null); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      toggleAttribute(k, f) { if (f) attrs.set(k, ''); else attrs.delete(k); },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          const i = this.parentElement.children.indexOf(this);
          if (i >= 0) this.parentElement.children.splice(i, 1);
          this.parentElement = null;
          this.parentNode = null;
        }
      },
      addEventListener() {},
      removeEventListener() {},
      animate() { return { cancel() {} }; },
      getBoundingClientRect() { return { left: 100, top: 600, right: 500, bottom: 660, width: 400, height: 60 }; },
      matches(sel) { return matchesSelector(this, sel); },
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
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

  const docEl = makeEl('html');
  const head = docEl.appendChild(makeEl('head'));
  const body = docEl.appendChild(makeEl('body', { className: 'theme-standalone' }));
  const inputBox = body.appendChild(makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } }));
  const card = inputBox.appendChild(makeEl('div', { className: 'surface-composer-card' }));
  const footer = card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));
  const modelBtn = footer.appendChild(
    makeEl('button', {
      attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': 'Select model, current: Orchestrator (Neon)' },
      text: 'Gemini 4 Neon Extra High',
    })
  );

  const selectedCalls = [];
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
  const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1600 };
  const orchPick = {
    model: 0,
    select(v) {
      selectedCalls.push(v);
      this.model = v;
    },
  };
  modelBtn.__reactFiber$test = {
    memoizedProps: {
      selectedModel: orchNeon,
      setSelectedModel() {},
      modelOptions: [neonHigh, neonXHigh, orchNeon],
      orchestratorPlanners: [neonHigh, neonXHigh],
      orchestratorPick: orchPick,
      orchestratorDefaultPlanner: neonXHigh,
    },
    return: null,
  };

  const doc = {
    documentElement: docEl,
    head,
    body,
    readyState: 'complete',
    visibilityState: 'visible',
    title: 'Test - Antigravity',
    createElement: (t) => makeEl(t),
    getElementById: (id) => docEl.querySelector('#' + id),
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const storage = {
    'agClaudeStyle.lastOrchPlanner.v1': JSON.stringify({
      value: 1532,
      modelId: 'gemini-4-neon-high',
      label: 'Gemini 4 Neon (High)',
      effortId: 'high',
      symbol: 'Ne',
    }),
  };
  const sandbox = {
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { protocol: 'https:', href: 'https://127.0.0.1:1161/', pathname: '/' },
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
      setItem(k, v) { storage[k] = String(v); },
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, orchestratorSwitch: true }), sandbox);
    assert.deepEqual(selectedCalls, [1532], 'Saved Neon High (1532) must be restored instead of falling back to default XHigh (1535)');
    assert.equal(orchPick.model, 1532);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('receivePrerelease config defaults off, compareSemver orders prereleases, and checkStudioUpdate supports beta channel with HTML fallback', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.receivePrerelease, false);
  assert.equal(cdp.validateConfigSetting('receivePrerelease', true), true);
  assert.equal(cdp.validateConfigSetting('receivePrerelease', false), true);
  assert.equal(cdp.validateConfigSetting('receivePrerelease', 'yes'), false);

  const sidecarMod = await import(new URL('../sidecars/studio/main.mjs', import.meta.url).href);
  const { compareSemver, checkStudioUpdate } = sidecarMod;

  assert.equal(compareSemver('2.2.4-beta.1', '2.2.3'), 1);
  assert.equal(compareSemver('2.2.4', '2.2.4-beta.1'), 1);
  assert.equal(compareSemver('2.2.4-beta.2', '2.2.4-beta.1'), 1);
  assert.equal(compareSemver('2.2.4-rc.1', '2.2.4-beta.9'), 1);
  assert.equal(compareSemver('2.2.4-beta.1', '2.2.4-beta.1'), 0);

  // Beta channel via Releases API: picks non-draft prerelease over older stable
  const betaApiRes = await checkStudioUpdate({
    currentVersion: '2.2.3',
    includePrerelease: true,
    forceRefresh: true,
    fetchFn: async (url) => {
      assert.ok(url.includes('/releases?per_page=10'));
      return {
        ok: true,
        status: 200,
        json: async () => [
          { tag_name: 'v2.2.5-alpha.1', draft: true, prerelease: true },
          { tag_name: 'v2.2.4-beta.1', draft: false, prerelease: true, name: 'v2.2.4-beta.1', html_url: 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.2.4-beta.1' },
          { tag_name: 'v2.2.3', draft: false, prerelease: false },
        ],
      };
    },
  });
  assert.equal(betaApiRes.ok, true);
  assert.equal(betaApiRes.hasUpdate, true);
  assert.equal(betaApiRes.latestTag, 'v2.2.4-beta.1');
  assert.equal(betaApiRes.isPrerelease, true);
  assert.equal(betaApiRes.channel, 'beta');

  // Beta channel fallback to public HTML when API hits 403
  const betaHtmlRes = await checkStudioUpdate({
    currentVersion: '2.2.3',
    includePrerelease: true,
    forceRefresh: true,
    fetchFn: async (url) => {
      if (url.includes('api.github.com')) return { ok: false, status: 403, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        text: async () => '<a href="/eosglyph/agy-claude-studio/releases/tag/v2.2.4-beta.2">beta</a><a href="/eosglyph/agy-claude-studio/releases/tag/v2.2.3">stable</a>',
      };
    },
  });
  assert.equal(betaHtmlRes.ok, true);
  assert.equal(betaHtmlRes.hasUpdate, true);
  assert.equal(betaHtmlRes.latestTag, 'v2.2.4-beta.2');
  assert.equal(betaHtmlRes.isPrerelease, true);
  assert.equal(betaHtmlRes.source, 'releases-html');

  // Stable channel ignores prereleases and hits /releases/latest
  const stableRes = await checkStudioUpdate({
    currentVersion: '2.2.3',
    includePrerelease: false,
    forceRefresh: true,
    fetchFn: async (url) => {
      assert.ok(url.includes('/releases/latest'));
      return {
        ok: true,
        status: 200,
        json: async () => ({ tag_name: 'v2.2.3', html_url: 'https://github.com/eosglyph/agy-claude-studio/releases/tag/v2.2.3' }),
      };
    },
  });
  assert.equal(stableRes.ok, true);
  assert.equal(stableRes.hasUpdate, false);
  assert.equal(stableRes.isPrerelease, false);
  assert.equal(stableRes.channel, 'stable');

  const studioHtml = readStudioHtml();
  assert.ok(studioHtml.includes('chk-receive-prerelease') && studioHtml.includes('接受测试版本推送'));
});

test('Settings and /customizations Skills section mounts compact translate pill and preserves skill slugs', async () => {
  const mkNode = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      nodeType: 1,
      tagName: String(tag || 'DIV').toUpperCase(),
      style: {},
      children: [],
      childNodes: [],
      parentElement: null,
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.body || cur === doc.documentElement) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const sibs = this.parentElement.children;
        const idx = sibs.indexOf(this);
        return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
      },
      get firstChild() { return this.childNodes[0] || null; },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v || '')); },
      classList: {
        add(...cs) {
          const cur = new Set(String(attrs.get('class') || '').split(/\s+/).filter(Boolean));
          for (const c of cs) cur.add(c);
          attrs.set('class', [...cur].join(' '));
        },
        remove(...cs) {
          const cur = new Set(String(attrs.get('class') || '').split(/\s+/).filter(Boolean));
          for (const c of cs) cur.delete(c);
          attrs.set('class', [...cur].join(' '));
        },
        contains(c) { return String(attrs.get('class') || '').split(/\s+/).includes(c); },
        toggle(c, force) {
          const has = this.contains(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.add(c); else this.remove(c);
          return next;
        },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(ch) {
        if (!ch) return ch;
        if (ch.parentElement) ch.remove();
        ch.parentElement = this;
        this.childNodes.push(ch);
        if (ch.nodeType === 1) this.children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ref) return this.appendChild(ch);
        if (ch.parentElement) ch.remove();
        ch.parentElement = this;
        const idx = this.childNodes.indexOf(ref);
        if (idx >= 0) this.childNodes.splice(idx, 0, ch);
        else this.childNodes.push(ch);
        this.children = this.childNodes.filter((n) => n.nodeType === 1);
        return ch;
      },
      remove() {
        if (!this.parentElement) return;
        const p = this.parentElement;
        p.childNodes = p.childNodes.filter((n) => n !== this);
        p.children = p.children.filter((n) => n !== this);
        this.parentElement = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get textContent() {
        if (this.childNodes.length === 0) return this._text || '';
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        this.childNodes = [];
        this.children = [];
        this._text = String(v ?? '');
      },
      set innerHTML(v) { this._html = String(v || ''); },
      get innerHTML() { return this._html || ''; },
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type) || [];
        listeners.set(type, list.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
        return true;
      },
      click() {
        this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
      },
      matches(sel) {
        return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((s) => {
          if (s === '[role="dialog"]') return this.getAttribute('role') === 'dialog';
          if (s === 'button[aria-expanded]') return this.tagName === 'BUTTON' && this.hasAttribute('aria-expanded');
          if (s === 'h2' || s === 'h3' || s === 'h4') return this.tagName === s.toUpperCase();
          if (s === 'span') return this.tagName === 'SPAN';
          if (s === '.ag-cs-page-translate-btn') return this.classList.contains('ag-cs-page-translate-btn');
          if (s === '.md-divider-spacing') return this.classList.contains('md-divider-spacing');
          if (s === '.text-muted-foreground') return this.classList.contains('text-muted-foreground');
          if (s === '.border-b') return this.classList.contains('border-b');
          if (s === '[data-tooltip-id$="-name"]') return /-name$/i.test(this.getAttribute('data-tooltip-id') || '');
          return false;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (el) => {
          for (const c of el.children || []) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return node;
  };
  const mkText = (val) => ({
    nodeType: 3,
    nodeValue: String(val),
    parentElement: null,
    get isConnected() { return Boolean(this.parentElement && this.parentElement.isConnected); },
    remove() {
      if (!this.parentElement) return;
      this.parentElement.childNodes = this.parentElement.childNodes.filter((n) => n !== this);
      this.parentElement = null;
    },
  });

  const buildSkillsSection = (slug, desc, hidden = false) => {
    const tabPane = mkNode('div');
    if (hidden) tabPane.style.display = 'none';
    const sectionRoot = mkNode('div');
    sectionRoot.className = 'space-y-2';
    const headerWrap = mkNode('div');
    headerWrap.className = 'flex flex-col gap-1';
    const headerRow = mkNode('div');
    headerRow.className = 'flex items-center justify-between';
    const expandBtn = mkNode('button');
    expandBtn.setAttribute('type', 'button');
    expandBtn.setAttribute('aria-expanded', 'true');
    const h3 = mkNode('h3');
    h3.appendChild(mkText('技能'));
    const countSpan = mkNode('span');
    countSpan.appendChild(mkText('26'));
    expandBtn.appendChild(h3);
    expandBtn.appendChild(countSpan);
    headerRow.appendChild(expandBtn);
    headerWrap.appendChild(headerRow);
    sectionRoot.appendChild(headerWrap);

    const listBox = mkNode('div');
    const card = mkNode('div');
    card.className = 'group flex items-start justify-between gap-3 px-3 py-2 border-border border-b';
    const nameSpan = mkNode('span');
    nameSpan.className = 'font-medium truncate';
    nameSpan.setAttribute('data-tooltip-id', ':r1:-name');
    const slugText = mkText(slug);
    nameSpan.appendChild(slugText);
    const badgeSpan = mkNode('span');
    badgeSpan.appendChild(mkText('全局'));
    const descDiv = mkNode('div');
    descDiv.className = 'text-sm text-muted-foreground line-clamp-2 mt-1';
    const descText = mkText(desc);
    descDiv.appendChild(descText);
    card.appendChild(nameSpan);
    card.appendChild(badgeSpan);
    card.appendChild(descDiv);
    listBox.appendChild(card);
    sectionRoot.appendChild(listBox);
    tabPane.appendChild(sectionRoot);
    return { tabPane, headerRow, slugText, descText };
  };

  const doc = {
    documentElement: mkNode('html'),
    head: mkNode('head'),
    body: mkNode('body'),
    createElement: mkNode,
    getElementById: () => null,
    querySelector(sel) { return this.body.querySelector(sel); },
    querySelectorAll(sel) { return this.body.querySelectorAll(sel); },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const dialog = mkNode('div');
  dialog.setAttribute('role', 'dialog');
  const hiddenSec = buildSkillsSection('hidden-skill', 'Hidden tab English description that must not mount.', true);
  const visibleSec = buildSkillsSection('agy-customizations', 'Comprehensive guide and reference for Antigravity.', false);
  const termRow = mkNode('div');
  const termLabel = mkText('Pull request');
  termRow.appendChild(termLabel);
  visibleSec.descText.parentElement.parentElement.appendChild(termRow);
  dialog.appendChild(hiddenSec.tabPane);
  dialog.appendChild(visibleSec.tabPane);
  doc.body.appendChild(dialog);

  const fetchCalls = [];
  const timers = new Set();
  const sandbox = {
    document: doc,
    location: { pathname: '/c/test', search: '?settingsOpen=true', href: 'https://127.0.0.1/c/test?settingsOpen=true', origin: 'https://127.0.0.1' },
    getComputedStyle: (el) => ({ display: el?.style?.display || 'block', visibility: el?.style?.visibility || 'visible' }),
    fetch: async (url) => {
      fetchCalls.push(String(url));
      return { ok: true, status: 200, json: async () => [[['Antigravity 自定义系统的完整指南与参考。\n拉取请求']]] };
    },
    AbortController,
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    encodeURIComponent,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN', pluginPageTranslate: true, mascot: 'off', pinRightPane: 'off' }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 30));

    // Must mount ONLY on the visible Skills headerRow, with compact section modifier & "翻译说明" label
    assert.equal(hiddenSec.headerRow.querySelector('.ag-cs-page-translate-btn'), null, 'Hidden tab Skills header must not mount pill');
    const btn = visibleSec.headerRow.querySelector('.ag-cs-page-translate-btn');
    assert.ok(btn, 'Visible Skills headerRow must mount translate pill');
    assert.equal(btn.classList.contains('is-section'), true, 'Skills translate pill must carry is-section compact style');
    assert.match(btn.innerHTML, /翻译说明/);

    // Click to translate: description is translated, slug name is strictly preserved
    btn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fetchCalls.length, 1, 'Translate click must fetch translation for English description');
    assert.equal(visibleSec.slugText.nodeValue, 'agy-customizations', 'Skill slug name must never be translated');
    assert.equal(visibleSec.descText.nodeValue, 'Antigravity 自定义系统的完整指南与参考。');
    assert.match(btn.innerHTML, /显示原文/);

    assert.equal(termLabel.nodeValue, '拉取请求');
    sandbox.__agClaudeStudio.refreshConfig({ translationDepth: 'keep-terms' });
    assert.equal(termLabel.nodeValue, 'Pull request');
    assert.equal(visibleSec.descText.nodeValue, 'Antigravity 自定义系统的完整指南与参考。');
    sandbox.__agClaudeStudio.refreshConfig({ translationDepth: 'full' });
    assert.equal(termLabel.nodeValue, '拉取请求');
    assert.equal(fetchCalls.length, 1, 'depth changes only re-display the cached result');

    // Click again to restore original English description
    btn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(visibleSec.descText.nodeValue, 'Comprehensive guide and reference for Antigravity.');
    assert.match(btn.innerHTML, /翻译说明/);

    // A React-reused text node must not inherit the former label's translation.
    visibleSec.descText.nodeValue = 'Updated skill description from the host.';
    let resolveResponse;
    sandbox.fetch = async () => {
      fetchCalls.push('fixture');
      return new Promise((resolve) => { resolveResponse = resolve; });
    };
    btn.click();
    await new Promise(setImmediate);
    assert.equal(fetchCalls.length, 2, 'new host text requires its own translation');
    visibleSec.descText.nodeValue = 'Another update while translation was pending.';
    resolveResponse({ ok: true, json: async () => [[['只适用于上一个标签。']]] });
    await new Promise(setImmediate);
    assert.equal(visibleSec.descText.nodeValue, 'Another update while translation was pending.');
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('Studio Settings groups and single-open accordion keep exactly one section open (defaulting to updates)', () => {
  const html = readStudioHtml();
  const state = readSettingsScript('settings-state.js');
  const tabs = readSettingsScript('tabs.js');
  assert.ok(html.includes(state), 'Studio must bundle the settings group definitions');
  assert.ok(html.includes(tabs), 'Studio must bundle the accordion helpers');

  const storage = new Map([
    ['agCsStudioCollapseDefaultV2', '1'],
    ['agCsStudioCollapsedGroups', JSON.stringify(['basics', 'translation', 'layout', 'advanced', 'telemetry', 'notify', 'updates', 'ovNotify'])],
  ]);
  const makeSectionEl = (gid) => {
    const cls = new Set(['section']);
    const headAttrs = new Map();
    const head = { setAttribute(k, v) { headAttrs.set(k, String(v)); }, getAttribute(k) { return headAttrs.get(k); } };
    return {
      gid,
      head,
      getAttribute: (k) => (k === 'data-group-id' ? gid : null),
      classList: {
        toggle(c, force) { if (force) cls.add(c); else cls.delete(c); },
        remove(c) { cls.delete(c); },
        contains(c) { return cls.has(c); },
      },
      querySelector: (sel) => (sel === '.section-head' ? head : null),
    };
  };
  const groupIds = ['basics', 'appearance', 'motion', 'efficiency', 'translation', 'telemetry', 'thought', 'notify', 'updates', 'labs'];
  const secMap = new Map(groupIds.map((id) => [id, makeSectionEl(id)]));
  const ovNotifySec = makeSectionEl('ovNotify');
  const panelSettings = { querySelectorAll: () => Array.from(secMap.values()) };

  const sandbox = {
    window: {
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
      },
    },
    document: {
      getElementById: (id) => {
        if (id === 'panel-settings') return panelSettings;
        if (id === 'notify-section') return secMap.get('notify');
        return null;
      },
    },
    requestAnimationFrame: (fn) => fn(),
    Set, Array, JSON,
  };
  const script = `
    ${state}
    ${tabs}
    syncSettingsAccordionDom();
    ({ GROUP_DEFS, ALL_SETTINGS_GROUP_IDS, SETTINGS_RAIL_DIVIDER_BEFORE, collapsedGroups, toggleGroupCollapse, expandGroupAndScroll, loadCollapsedGroups })
  `;
  const api = vm.runInNewContext(script, sandbox);

  // 1. Verify 10-rail setting item placements (standalone thought translation + Labs preserved below Updates)
  assert.deepEqual(Array.from(api.ALL_SETTINGS_GROUP_IDS), groupIds);
  assert.equal(api.SETTINGS_RAIL_DIVIDER_BEFORE.has('telemetry'), true);
  const byId = Object.fromEntries(api.GROUP_DEFS.map((g) => [g.id, g.keys]));
  const subById = Object.fromEntries(api.GROUP_DEFS.map((g) => [g.id, g.subgroups || []]));
  assert.deepEqual(Array.from(byId.translation), ['language', 'translationDepth', 'pluginPageTranslate']);
  assert.deepEqual(Array.from(byId.thought), ['thoughtTranslate', 'thoughtAutoTranslate', 'thoughtAutoExpand']);
  assert.deepEqual(Array.from(byId.labs), ['sidebarExtensionsSection']);
  assert.deepEqual(Array.from(byId.basics), ['pinRightPane', 'palette', 'homeLayout']);
  assert.equal(byId.basics[0], 'pinRightPane', 'pinRightPane must be the first item in basics');
  assert.ok(!byId.telemetry.includes('pinRightPane'), 'pinRightPane must no longer be in telemetry');
  assert.ok(byId.appearance.includes('composerRestyle'), 'composerRestyle must be in appearance');
  assert.ok(!byId.appearance.includes('stepTimelineStyle'), 'stepTimelineStyle must be in efficiency reading clarity');
  assert.ok(!byId.appearance.includes('sidebarCompact'), 'sidebarCompact must be in fineTune');
  assert.ok(!byId.efficiency.includes('composerRestyle'), 'composerRestyle must no longer be in efficiency');
  for (const k of ['workingDots', 'mascot', 'geminiLoader', 'smoothCaret', 'homeRipple']) {
    assert.ok(byId.motion.includes(k), `${k} must be in motion`);
    assert.ok(!byId.appearance.includes(k), `${k} must no longer be in appearance`);
    assert.ok(!byId.efficiency.includes(k), `${k} must no longer be in efficiency`);
  }
  for (const k of ['periodicSelector', 'effortSliderStyle', 'effortDockPill', 'orchestratorSwitch', 'orchestratorCompactIcon']) {
    assert.ok(byId.appearance.includes(k), `${k} must be in appearance`);
    assert.ok(!byId.efficiency.includes(k), `${k} must no longer be in efficiency`);
  }
  for (const k of ['compactChatLayout', 'stepTimelineStyle', 'fileLinkContextMenu', 'compactEnhance', 'compactPreset', 'smartRenameMenu']) {
    assert.ok(byId.efficiency.includes(k), `${k} must be in efficiency`);
  }
  assert.deepEqual(Array.from(byId.fineTune), [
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
  assert.deepEqual(
    Array.from(subById.appearance).map((s) => ({ beforeKey: s.beforeKey, titleKey: s.titleKey })),
    [
      { beforeKey: 'glassEffect', titleKey: 'subSurfaceSkin' },
      { beforeKey: 'periodicSelector', titleKey: 'subModelWidgets' },
    ]
  );
  assert.deepEqual(
    Array.from(subById.efficiency).map((s) => ({ beforeKey: s.beforeKey, titleKey: s.titleKey })),
    [
      { beforeKey: 'compactChatLayout', titleKey: 'subReadingClarity' },
      { beforeKey: 'fileLinkContextMenu', titleKey: 'subWorkflowTools' },
    ]
  );

  const getOpenSettings = () => groupIds.filter((id) => !secMap.get(id).classList.contains('is-collapsed'));

  // 2. Default state: only 'updates' open, non-settings 'ovNotify' preserved
  assert.deepEqual(getOpenSettings(), ['updates']);
  assert.equal(api.collapsedGroups.has('ovNotify'), true);

  // 3. Opening 'basics' closes 'updates'
  api.toggleGroupCollapse('basics', secMap.get('basics'), secMap.get('basics').head);
  assert.deepEqual(getOpenSettings(), ['basics']);

  // 4. Opening 'appearance' closes 'basics'
  api.toggleGroupCollapse('appearance', secMap.get('appearance'), secMap.get('appearance').head);
  assert.deepEqual(getOpenSettings(), ['appearance']);

  // 5. Closing the last open section ('appearance') automatically opens 'updates'
  api.toggleGroupCollapse('appearance', secMap.get('appearance'), secMap.get('appearance').head);
  assert.deepEqual(getOpenSettings(), ['updates']);

  // 6. Clicking 'updates' when it is the only open section keeps 'updates' open
  api.toggleGroupCollapse('updates', secMap.get('updates'), secMap.get('updates').head);
  assert.deepEqual(getOpenSettings(), ['updates']);

  // 7. expandGroupAndScroll('notify') opens only 'notify' and closes 'updates'
  api.expandGroupAndScroll('notify', 'notify-section');
  assert.deepEqual(getOpenSettings(), ['notify']);

  // 8. Closing 'notify' automatically re-opens 'updates'
  api.toggleGroupCollapse('notify', secMap.get('notify'), secMap.get('notify').head);
  assert.deepEqual(getOpenSettings(), ['updates']);

  // 9. Tools tab collapse toggle ('ovNotify') remains independent of Settings accordion
  api.toggleGroupCollapse('ovNotify', ovNotifySec, ovNotifySec.head);
  assert.equal(api.collapsedGroups.has('ovNotify'), false);
  assert.deepEqual(getOpenSettings(), ['updates']);

  // 10. Legacy 7-rail localStorage migration preserves active section mapping cleanly
  storage.set('agCsStudioCollapseAccordionV3', '1');
  storage.set('agCsStudioCollapsedGroups', JSON.stringify(['basics', 'translation', 'advanced', 'telemetry', 'notify', 'updates', 'ovNotify']));
  const migratedLayout = api.loadCollapsedGroups();
  assert.deepEqual(groupIds.filter((id) => !migratedLayout.has(id)), ['appearance']);
  assert.equal(migratedLayout.has('ovNotify'), true);
  assert.equal(migratedLayout.has('layout'), false);
  assert.equal(migratedLayout.has('advanced'), false);

  storage.set('agCsStudioCollapsedGroups', JSON.stringify(['basics', 'translation', 'layout', 'telemetry', 'notify', 'updates']));
  const migratedAdvanced = api.loadCollapsedGroups();
  assert.deepEqual(groupIds.filter((id) => !migratedAdvanced.has(id)), ['efficiency']);

  storage.set('agCsStudioCollapsedGroups', JSON.stringify(['basics', 'translation', 'layout', 'advanced', 'telemetry', 'notify']));
  const migratedUpdates = api.loadCollapsedGroups();
  assert.deepEqual(groupIds.filter((id) => !migratedUpdates.has(id)), ['updates']);

  // 11. 9-rail -> 10-rail upgrade preserves existing open tab ('updates' / 'notify' / 'labs') without hijacking to new 'thought'
  storage.set('agCsStudioCollapsedGroups', JSON.stringify(['basics', 'appearance', 'motion', 'efficiency', 'translation', 'telemetry', 'notify', 'labs']));
  const migrated9To10 = api.loadCollapsedGroups();
  assert.deepEqual(groupIds.filter((id) => !migrated9To10.has(id)), ['updates']);
  // Explicit 'thought' open state is preserved cleanly
  storage.set('agCsStudioCollapsedGroups', JSON.stringify(['basics', 'appearance', 'motion', 'efficiency', 'translation', 'telemetry', 'notify', 'updates', 'labs']));
  const explicitThought = api.loadCollapsedGroups();
  assert.deepEqual(groupIds.filter((id) => !explicitThought.has(id)), ['thought']);
});

test('configSchemaVersion v2->v3 enables pinRightPane once on v1 upgrade while respecting later manual off, and 5-lang /compact presets stay synced & <=600 chars', () => {
  // 1. Pure in-memory sanitizeConfig still honors explicit pinRightPane:'off'
  assert.equal(cdp.sanitizeConfig({ pinRightPane: 'off' }).pinRightPane, 'off');
  assert.equal(cdp.DEFAULT_CONFIG.configSchemaVersion, 3);
  assert.equal(cdp.DEFAULT_CONFIG.pinRightPane, 'studio');

  // 2. File-level v1 -> v3 upgrade enables pinRightPane once, then respects manual off forever
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-schema-v2-'));
  try {
    const cfgOffPath = path.join(tmpDir, 'cfg-off.json');
    fs.writeFileSync(
      cfgOffPath,
      JSON.stringify({ palette: 'obsidian', compactPreset: 'dev', pinRightPane: 'off' }),
      'utf8'
    );
    const upgraded = cdp.readConfig(cfgOffPath);
    assert.equal(upgraded.pinRightPane, 'studio', 'Upgrading v1 config with pinRightPane:off enables studio dock once');
    assert.equal(upgraded.palette, 'obsidian', 'Upgrade preserves existing palette');
    assert.equal(upgraded.compactPreset, 'dev', 'Upgrade preserves existing compactPreset');
    assert.equal(upgraded.configSchemaVersion, 3);
    const persisted = JSON.parse(fs.readFileSync(cfgOffPath, 'utf8'));
    assert.equal(persisted.configSchemaVersion, 3);
    assert.equal(persisted.pinRightPane, 'studio');

    // User manually disables pinRightPane after upgrading -> must stay off on subsequent reads
    assert.equal(cdp.updateConfigSetting('pinRightPane', 'off', cfgOffPath), true);
    const afterOff = cdp.readConfig(cfgOffPath);
    assert.equal(afterOff.pinRightPane, 'off', 'Manual off after schema upgrade must persist across reloads');
    assert.equal(afterOff.configSchemaVersion, 3);

    // v1 config with retired usage-monitor also upgrades cleanly to studio
    const cfgUmPath = path.join(tmpDir, 'cfg-um.json');
    fs.writeFileSync(cfgUmPath, JSON.stringify({ pinRightPane: 'usage-monitor' }), 'utf8');
    const upgradedUm = cdp.readConfig(cfgUmPath);
    assert.equal(upgradedUm.pinRightPane, 'studio');
    assert.equal(upgradedUm.configSchemaVersion, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. Verify all 5-language /compact presets stay within 600-char validator limit and match Studio HTML
  const html = readStudioHtml();
  const state = readSettingsScript('settings-state.js');
  assert.ok(html.includes(state), 'Studio must bundle the compact preset copy');
  const studioCopy = vm.runInNewContext(state + '\nCOMPACT_PRESET_COPY', {
    loadActiveTab: () => 'chat',
    loadCollapsedGroups: () => new Set(),
  });
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = i18nLocales.getUiStrings(lang);
    for (const [uiKey, htmlKey] of [
      ['compactPresetClean', 'clean'],
      ['compactPresetDev', 'dev'],
      ['compactPresetContinue', 'continue'],
      ['compactPresetHandoff', 'handoff'],
      ['compactPresetAi', 'ai'],
    ]) {
      const text = ui[uiKey];
      assert.ok(text && text.length <= 600, `${lang}.${uiKey} must fit <= 600 chars (got ${text?.length})`);
      assert.equal(studioCopy[lang][htmlKey], text, `Studio COMPACT_PRESET_COPY.${lang}.${htmlKey} must match i18n-locales`);
    }
    assert.ok(
      typeof studioCopy[lang].aiNotice === 'string' && studioCopy[lang].aiNotice.trim().length > 0,
      `Studio COMPACT_PRESET_COPY.${lang}.aiNotice must explain extra token usage`
    );
  }
});

test('Studio custom provider: edit locally, test the current draft, save and explicitly clear only its key', async (t) => {
  const { getAiTranslateConfigApi, saveAiTranslateConfigApi, testAiTranslateApi } = await import('../sidecars/studio/main.mjs');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-provider-ui-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const ctx = { dataDir, env: {}, language: 'zh-CN' };
  const calls = [];
  const outbound = [];
  const toasts = [];
  const dummyKey = 'custom-test-value';
  const routes = {
    read: () => getAiTranslateConfigApi(ctx),
    save: (draft) => saveAiTranslateConfigApi(draft, ctx),
    test: (draft) => testAiTranslateApi(draft, {
      ...ctx,
      fetchImpl: async (url, options) => {
        outbound.push({ url: String(url), options });
        return Response.json({ choices: [{ message: { content: '测试译文' } }] });
      },
    }),
  };
  assert.equal(routes.save({ apiKey: 'studio-test-value' }).ok, true);

  // Exercise actual input/change/click listeners and Sidecar APIs, without a
  // browser dependency or network. The test renderer only needs these DOM methods.
  const make = (tag) => {
    const attrs = new Map();
    const handlers = new Map();
    return {
      tag, children: [], style: {}, classList: { add() {}, toggle() {} },
      setAttribute(k, v) { attrs.set(k, v); }, getAttribute(k) { return attrs.get(k); },
      append(...nodes) { for (const node of nodes) this.appendChild(node); },
      appendChild(node) { node.parentElement = this; this.children.push(node); },
      replaceChild(node, old) { node.parentElement = this; this.children[this.children.indexOf(old)] = node; },
      addEventListener(type, handler) { handlers.set(type, handler); },
      fire(type) { handlers.get(type)?.({ preventDefault() {}, stopPropagation() {} }); },
      querySelector() { return null; },
    };
  };
  const root = make('div');
  const vmCtx = {
    currentConfig: { language: 'en' },
    getT: () => ({ readFailed: 'Status error', loading: 'Loading' }),
    AI_TR_DEFAULT_MODELS: ['gemma-4-26b-a4b-it'],
    document: {
      createElement: make,
      querySelector: (sel) => sel === '#sections .ai-tr-card' ? root.children[0] : null,
    },
    showToast: (msg) => toasts.push(msg),
    apiFetch: async (url, options) => {
      const name = url.split('/').pop();
      const payload = JSON.parse(options.body);
      calls.push({ name, payload });
      const response = await routes[name](payload);
      return { json: async () => response };
    },
  };
  const api = vm.runInNewContext(readSettingsScript('translation.js') +
    '\n({ buildAiTranslateCard, loadAiTranslateConfig, state: aiTrState })', vmCtx);
  root.appendChild(api.buildAiTranslateCard());
  const readConfig = routes.read;
  routes.read = () => ({ ok: false, error: 'read_failed' });
  await api.loadAiTranslateConfig();
  assert.equal(api.state.loaded, false, 'failed read must remain eligible for retry');
  assert.match(root.children[0].textContent, /Status error/);
  assert.equal(root.children[0].children.length, 0, 'no default provider or actions on a failed read');
  routes.read = readConfig;
  await api.loadAiTranslateConfig();
  assert.equal(api.state.loaded, true);
  const walk = (n) => [n, ...n.children.flatMap(walk)];
  const find = (fn) => walk(root).find(fn);
  const byId = (id) => find((n) => n.id === id);
  const input = (id, value) => { const n = byId(id); n.value = value; n.fire('input'); };
  const choose = (id) => { const n = find((el) => el.type === 'radio' && el.value === id); n.checked = true; n.fire('change'); };
  const click = async (text) => {
    const n = find((el) => el.tag === 'button' && el.textContent === text);
    assert.ok(n && !n.hidden && !n.disabled, text);
    n.fire('click');
    await new Promise(setImmediate);
  };

  input('ai-tr-api-key', 'unused-studio-draft');
  choose('openai-compatible');
  assert.equal(byId('ai-tr-model-primary'), undefined);
  assert.equal(byId('ai-tr-api-key').value, '');
  assert.equal(byId('ai-tr-api-key').type, 'password');
  input('ai-tr-endpoint', 'http://127.0.0.1:8000/v1/');
  input('ai-tr-custom-model', 'example/index:local');
  assert.deepEqual(calls.map((c) => c.name), ['read', 'read']);
  assert.equal(outbound.length, 0);

  await click('Test');
  const keylessPayload = { provider: 'openai-compatible', customPrompt: '', openaiBaseUrl: 'http://127.0.0.1:8000/v1/', openaiModel: 'example/index:local', openaiLongTextModel: '', openaiReasoningEffort: '' };
  assert.deepEqual(calls.at(-1), { name: 'test', payload: keylessPayload });
  assert.equal(outbound.length, 1);
  assert.equal(outbound[0].url, 'http://127.0.0.1:8000/v1/chat/completions');
  assert.equal(new Headers(outbound[0].options.headers).has('Authorization'), false);
  assert.equal(api.state.testResult?.modelUsed, 'example/index:local');
  assert.equal(routes.read().config.provider, 'ai-studio'); // Test did not save.

  input('ai-tr-api-key', dummyKey);
  await click('Save');
  assert.deepEqual(calls.at(-1).payload, { ...keylessPayload, openaiApiKey: dummyKey });
  assert.equal(outbound.length, 1);
  assert.equal(byId('ai-tr-api-key').value, '');
  assert.equal(walk(root).some((n) => String(n.textContent || '').includes(dummyKey)), false);
  assert.equal(JSON.stringify(toasts).includes(dummyKey), false);
  assert.equal(routes.read().config.hasKey, true);

  await click('Save');
  assert.equal('openaiApiKey' in calls.at(-1).payload, false); // Blank means unchanged.
  assert.equal(routes.read().config.hasKey, true);
  input('ai-tr-custom-model', 'unsaved-model');
  await click('Clear Key');
  assert.deepEqual(calls.at(-1).payload, { provider: 'openai-compatible', clearKey: true });
  assert.equal(routes.read().config.openaiModel, 'example/index:local');
  assert.equal(byId('ai-tr-custom-model').value, 'unsaved-model');
  assert.equal(routes.read().config.openaiKeyMasked, '');
  assert.ok(routes.read().config.aiStudioKeyMasked);

  input('ai-tr-api-key', dummyKey);
  input('ai-tr-endpoint', 'http://localhost:9000/v1');
  assert.equal(byId('ai-tr-api-key').value, '', 'Editing a destination discards a pending key');
  input('ai-tr-api-key', dummyKey);
  choose('ai-studio');
  assert.equal(byId('ai-tr-api-key').value, '');
  assert.equal(byId('ai-tr-custom-model'), undefined);
  await click('Save');
  for (const prop of ['openaiApiKey', 'openaiModel', 'openaiBaseUrl', 'openaiReasoningEffort', 'apiKey']) {
    assert.equal(prop in calls.at(-1).payload, false);
  }
  assert.equal(outbound.length, 1, 'Only the explicit Test click contacted a provider');
});

test('the rendered thought mode description includes the native Detailed setting hint in every locale', () => {
  const texts = vm.runInNewContext(readSettingsScript('localization.js') + '\nTEXTS', {});
  for (const [lang, expected] of Object.entries({
    en: /Detailed.*Settings → Appearance → Conversation/, 'zh-CN': /设置 → 外观 → 对话.*详细/,
    'zh-TW': /設定 → 外觀 → 對話.*詳細/, yue: /設定 → 外觀 → 對話.*詳細/, ja: /設定 → 外観 → 会話.*詳細/,
  })) {
    assert.match(texts[lang].items.thoughtTranslate[1], expected);
  }
  assert.match(readSettingsScript('settings-form.js'), /segDesc\.textContent = [^;]*descText/);
});

test('Studio reset confirmation is cancelable, single-flight, and clears only its own preferences after a successful POST', async () => {
  const html = readStudioHtml();
  const ids = new Map();
  let focused;
  for (const match of html.matchAll(/<[^<>]+\bid="([^"]+)"[^<>]*>/g)) {
    const id = match[1];
    ids.set(id, {
      hidden: /\bhidden\b/.test(match[0]), listeners: {},
      classList: { toggle() {} }, setAttribute() {}, querySelectorAll: () => [],
      focus() { focused = id; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
    });
  }
  const fire = (id, type = 'click', event = {}) => ids.get(id).listeners[type](event);
  const names = ['agCsStudioActiveTab', 'agCsStudioCollapsedGroups', 'agCsStudioCollapseDefaultV2', 'agCsStudioCollapseAccordionV3'];
  const external = [['other.app', 'one'], ['agCsStudioUnrelatedSecret', 'two']];
  const storage = new Map([...external, ...names.map((key, i) => [key, ['settings', '["updates","scripts"]', '1', '1'][i]])]);
  const calls = [];
  let respond;
  const notices = [];
  const ctx = vm.createContext({
    document: { getElementById: (id) => ids.get(id) },
    window: {
      addEventListener() {},
      sidecar: { fetch(url, { method }) {
        calls.push({ url, method });
        return new Promise((resolve) => { respond = (ok, result) => resolve({ ok, json: async () => result }); });
      } },
      localStorage: {
        getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value),
        removeItem: (key) => storage.delete(key),
      },
    },
    syncHostThemeAttr() {}, refreshChatData() {}, renderStaticChrome() {}, renderForm() {},
    showToast(msg, kind) { notices.push(kind); },
  });
  // Run the real event bindings and storage logic, not a separate model of the flow.
  vm.runInContext(['localization.js', 'settings-state.js', 'tabs.js'].map(readSettingsScript).join('\n'), ctx);
  vm.runInContext('renderSettingsRail = () => {};', ctx);
  vm.runInContext(readSettingsScript('actions.js'), ctx);
  const before = [...storage];

  assert.equal(ids.get('reset-prompt').hidden, true);
  await fire('btn-reset-confirm'); // even a synthetic click on a hidden button cannot submit.
  fire('btn-reset');
  assert.equal(ids.get('reset-prompt').hidden, false);
  assert.equal(focused, 'btn-reset-cancel');
  fire('btn-reset-cancel');
  assert.equal(focused, 'btn-reset');
  fire('btn-reset');
  fire('reset-prompt', 'keydown', { key: 'Escape' });
  assert.equal(ids.get('reset-prompt').hidden, true);
  assert.deepEqual(calls, []);
  assert.deepEqual([...storage], before);

  fire('btn-reset');
  for (const [ok, result] of [[false, { ok: true }], [true, { ok: false }]]) {
    const pending = fire('btn-reset-confirm');
    respond(ok, result);
    await pending;
    assert.deepEqual([...storage], before);
    assert.equal(notices.at(-1), 'err');
    assert.equal(ids.get('btn-reset-confirm').disabled, false, 'can retry after a failed reset');
  }
  const pending = fire('btn-reset-confirm');
  assert.equal(ids.get('btn-reset-confirm').disabled, true);
  await fire('btn-reset-confirm');
  assert.deepEqual(calls, Array.from({ length: 3 }, () => ({ url: '/api/reset', method: 'POST' })));
  assert.deepEqual([...storage], before, 'keep preferences until the write is acknowledged');
  respond(true, { ok: true, config: { language: 'zh-CN' } });
  await pending;
  assert.deepEqual([...storage], external);
  assert.equal(vm.runInContext("activeTab === 'chat' && !collapsedGroups.has('scripts') && ALL_SETTINGS_GROUP_IDS.every(id => collapsedGroups.has(id) === (id !== 'updates'))", ctx), true);
  assert.equal(ids.get('reset-prompt').hidden, true);
  assert.equal(focused, 'tab-btn-chat');
  assert.equal(notices.at(-1), 'ok');
});

test('Studio reset route writes exact defaults without touching script, operation, credential or host files', (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-reset-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config.json');
  const protectedFiles = {
    'notify.json': '{"enabled":true,"token":"test-notification-secret"}',
    'ai-translate.json': '{"apiKey":"test-translation-secret"}',
    'ops-state.json': '{"history":[1]}',
    'scripts.json': '{"scripts":[{"id":"alpha"}]}',
    'custom/alpha.js': '// user-authored script fixture\n',
    'host.json': '{"plugins":{"agy-claude-studio":{"enabled":false}}}',
  };
  fs.mkdirSync(path.join(dir, 'custom'));
  for (const [name, value] of Object.entries(protectedFiles)) fs.writeFileSync(path.join(dir, name), value);
  fs.writeFileSync(config, JSON.stringify({ language: 'en', receivePrerelease: true, compactCustomText: 'custom setting' }));

  // Configuration paths are captured on import. Use a child with fully isolated paths
  // and a disabled fixture host so reinjection cannot reach the desktop.
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { registerStudioApis } from './sidecars/studio/main.mjs';
    const routes = new Map();
    registerStudioApis({api(path, fn, method) { if (method === 'POST') routes.set(path, fn); }});
    console.log(JSON.stringify(await routes.get('/api/reset')({})));
  `], {
    cwd: ROOT_DIR, encoding: 'utf8',
    env: { ...process.env, AGY_CLAUDE_STUDIO_PLUGIN_DATA: dir, AGY_CLAUDE_STUDIO_STATE_DIR: dir,
      AGY_CLAUDE_STUDIO_CONFIG: config, AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: path.join(dir, 'host.json') },
  });
  assert.deepEqual(JSON.parse(output), { ok: true, config: cdp.DEFAULT_CONFIG });
  assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')), cdp.DEFAULT_CONFIG);
  for (const [name, value] of Object.entries(protectedFiles)) {
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), value, name);
  }
});

test('Studio settings context menu renders 1 master switch + collapsible 2x2 pill switches with localized names & toasts', async () => {
  const html = readStudioHtml();
  const controlsCss = fs.readFileSync(path.join(ROOT_DIR, 'sidecars/studio/ui/styles/settings-controls.css'), 'utf8');
  assert.match(controlsCss, /\.ctx-menu-grid\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  assert.doesNotMatch(controlsCss, /(?:^|[\s{},>+~])(?:\*|[a-z][\w-]*|:root)?:has\(/im);
  assert.doesNotMatch(controlsCss, /(?:^|[\s{},>+~])\*\s*(?:,[^{]*)?\{[^{}]*\bscrollbar-width\s*:/im);
  assert.ok(html.includes('ctx-menu-grid') && html.includes('ctx-menu-pill'));

  const makeEl = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      children: [],
      attrs,
      hasAttribute(k) { return attrs.has(k); },
      style: { setProperty() {} },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, force) { if (force === undefined ? !classes.has(c) : force) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      get type() { return attrs.get('type') || ''; },
      set type(v) { attrs.set('type', String(v)); },
      get childElementCount() { return this.children.length; },
      set innerHTML(v) {
        if (v === '') {
          for (const c of this.children) c.parentElement = null;
          this.children = [];
        }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      focus(opts) {
        docRef.activeElement = this;
        focusCalls.push({ node: this, opts });
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(n) { if (n && typeof n === 'object') { n.parentElement = this; this.children.push(n); } return n; },
      addEventListener(type, fn) { listeners.set(type, fn); },
      fire(type, ev = {}) { return listeners.get(type)?.({ preventDefault() {}, stopPropagation() {}, ...ev }); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  };

  const focusCalls = [];
  let customFetchHandler = null;
  const docRef = {
    documentElement: null,
    activeElement: null,
    createElement: makeEl,
    getElementById: (id) => {
      if (id === 'sections') return sectionsEl;
      if (id === 'toast') return toastEl;
      if (!dummyIds.has(id)) dummyIds.set(id, makeEl('div'));
      return dummyIds.get(id);
    },
  };
  const sectionsEl = makeEl('div');
  const toastEl = makeEl('div');
  const dummyIds = new Map();
  const docEl = makeEl('html');
  docRef.documentElement = docEl;
  docEl.toggleAttribute = (k, f) => {
    if (f) docEl.setAttribute(k, '');
    else docEl.attrs.delete(k);
  };
  let toastTimerStub = null;
  let storedCfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN' };
  const apiCalls = [];
  const toasts = [];

  const ctx = vm.createContext({
    Set, Array, Object, Map, JSON, Math, Number, String, Boolean,
    setTimeout: (fn) => { toastTimerStub = fn; return 1; },
    clearTimeout: () => { toastTimerStub = null; },
    document: docRef,
    window: {
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener() {},
      sidecar: {
        async fetch(url, opts) {
          if (customFetchHandler) return customFetchHandler(url, opts);
          const payload = JSON.parse(opts.body);
          apiCalls.push({ url, payload });
          if (url === '/api/config') {
            const updates = payload.updates || { [payload.key]: payload.value };
            storedCfg = { ...storedCfg, ...updates };
            return { ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) };
          }
          if (url === '/api/status') {
            return { ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) };
          }
          return { ok: true, json: async () => ({ ok: true }) };
        },
      },
    },
    aiTrState: { loaded: true, dirty: true },
    loadNotifyConfig() {},
    loadAiTranslateConfig() {},
    syncHostThemeAttr() {},
    requestHostThemeFromParent() {},
    renderStaticChrome() {},
    renderNotifySection() {},
    renderSettingsRail() {},
    loadActiveTab: () => 'settings',
    loadCollapsedGroups: () => new Set(),
    toggleGroupCollapse() {},
    setSettingsAccordionOpen() {},
    buildDepthControl: () => makeEl('div'),
    buildAiTranslateCard: () => makeEl('div'),
    hasClearableAiTrKey: () => false,
    buildAiTranslateClearKeyRow: () => makeEl('div'),
  });

  const actionsSrc = readSettingsScript('actions.js');
  const postActionIdx = actionsSrc.indexOf('    async function postAction(');
  assert.ok(postActionIdx > 0);
  vm.runInContext(
    [
      ...['localization.js', 'settings-state.js', 'theme.js', 'smart-rename.js', 'settings-options.js', 'settings-form.js'].map(readSettingsScript),
      actionsSrc.slice(0, postActionIdx),
      'function getT() { return TEXTS[currentConfig?.language] || TEXTS["zh-CN"]; }',
    ].join('\n'),
    ctx,
  );
  // Capture showToast messages cleanly & mark notifyLoaded to isolate config tests
  vm.runInContext(
    `notifyLoaded = true; const __origShowToast = showToast; showToast = (msg, kind = 'ok') => { __toasts.push({ msg, kind }); __origShowToast(msg, kind); };`,
    Object.assign(ctx, { __toasts: toasts }),
  );
  ctx.currentConfig = { ...storedCfg };
  ctx.renderForm(ctx.currentConfig, { force: true });

  const effSec = () => sectionsEl.querySelector('[data-group-id="efficiency"]');
  const masterRow = () => effSec().querySelector('[data-row-key="contextMenus"]');
  const subRow = () => effSec().querySelector('[data-row-key="contextMenuTypes"]');
  const masterCb = () => masterRow().querySelector('input');
  const pills = () => subRow()?.querySelectorAll('button.ctx-menu-pill') || [];
  const flush = () => new Promise(setImmediate);

  // 1. Default render: 1 master row ON + 1 attached 2x2 sub-row with 4 ON pills, no legacy standalone rows
  assert.ok(masterRow(), 'renders contextMenus master row');
  assert.equal(masterRow().querySelector('.row-name').textContent, '右键菜单增强');
  assert.equal(masterCb().checked, true);
  assert.ok(subRow().classList.contains('is-stacked') && subRow().classList.contains('is-attached-sub'));
  assert.equal(effSec().querySelector('[data-row-key="imageContextMenu"]'), null);
  assert.equal(effSec().querySelector('[data-row-key="pluginCardContextMenu"]'), null);
  assert.equal(effSec().querySelector('[data-row-key="fileTreeContextMenu"]'), null);
  assert.deepEqual(
    pills().map((b) => [b.getAttribute('data-ctx-key'), b.getAttribute('role'), b.getAttribute('aria-checked'), b.querySelector('.ctx-menu-pill-lbl').textContent, b.title]),
    [
      ['fileLinkContextMenu', 'switch', 'true', '聊天文件', '聊天文件右键菜单'],
      ['imageContextMenu', 'switch', 'true', '对话图片', '图片右键菜单'],
      ['pluginCardContextMenu', 'switch', 'true', '插件卡片', '插件卡片右键菜单'],
      ['fileTreeContextMenu', 'switch', 'true', '文件树', '文件树右键菜单'],
    ],
  );

  // 2. Toggle master OFF while focused -> restores focus to master switch with preventScroll & collapses sub-row
  masterCb().focus();
  masterCb().checked = false;
  masterCb().fire('change');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, {
    updates: { fileLinkContextMenu: false, imageContextMenu: false, pluginCardContextMenu: false, fileTreeContextMenu: false },
  });
  assert.match(toasts.at(-1).msg, /右键菜单增强/);
  assert.equal(toasts.at(-1).msg.includes('contextMenus'), false);
  assert.equal(masterCb().checked, false);
  assert.equal(subRow(), null, 'sub-row collapses when master switch turns OFF');
  assert.equal(docRef.activeElement, masterCb(), 'focus restored to master checkbox after re-render');
  assert.equal(focusCalls.at(-1).opts?.preventScroll, true);

  // 3. Toggle master ON -> updates all 4 keys true, expands sub-row with 4 ON pills
  masterCb().checked = true;
  masterCb().fire('change');
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, {
    updates: { fileLinkContextMenu: true, imageContextMenu: true, pluginCardContextMenu: true, fileTreeContextMenu: true },
  });
  assert.equal(masterCb().checked, true);
  assert.equal(pills().every((b) => b.getAttribute('aria-checked') === 'true'), true);

  // 4. Toggle single pill OFF while focused -> restores focus to same pill; turning OFF last pill hands focus back to master
  pills()[1].focus();
  pills()[1].fire('click'); // imageContextMenu -> false
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'imageContextMenu', value: false });
  assert.match(toasts.at(-1).msg, /图片右键菜单/);
  assert.equal(masterCb().checked, true);
  assert.equal(pills()[1].getAttribute('aria-checked'), 'false');
  assert.equal(pills()[1].classList.contains('is-on'), false);
  assert.equal(docRef.activeElement, pills()[1], 'focus restored to the toggled pill');

  pills()[0].fire('click'); // fileLinkContextMenu -> false
  await flush();
  pills()[2].fire('click'); // pluginCardContextMenu -> false
  await flush();
  assert.equal(masterCb().checked, true);
  assert.ok(subRow(), 'sub-row stays expanded while fileTreeContextMenu is still ON');

  pills()[3].focus();
  pills()[3].fire('click'); // last pill fileTreeContextMenu -> false
  await flush();
  assert.deepEqual(apiCalls.at(-1).payload, { key: 'fileTreeContextMenu', value: false });
  assert.match(toasts.at(-1).msg, /文件树右键菜单/);
  assert.equal(masterCb().checked, false, 'master switch auto-turns OFF when last pill turns OFF');
  assert.equal(subRow(), null, 'sub-row collapses automatically when last pill turns OFF');
  assert.equal(docRef.activeElement, masterCb(), 'when last pill collapses sub-row, focus hands back to master checkbox');

  // 5. English & Japanese locales render concise pill labels + full hover title
  await ctx.saveOne('language', 'en');
  assert.equal(masterRow().querySelector('.row-name').textContent, 'Context Menu Enhancements');
  masterCb().checked = true;
  masterCb().fire('change');
  await flush();
  assert.deepEqual(
    pills().map((b) => [b.querySelector('.ctx-menu-pill-lbl').textContent, b.title]),
    [
      ['Chat Files', 'Chat File Link Context Menu'],
      ['Chat Images', 'Image Context Menu'],
      ['Plugin Cards', 'Plugin Card Context Menu'],
      ['File Tree', 'File Tree Context Menu'],
    ],
  );
  masterCb().checked = false;
  masterCb().fire('change');
  await flush();
  assert.match(toasts.at(-1).msg, /Context Menu Enhancements/);
  assert.equal(toasts.at(-1).msg.includes('contextMenus'), false);

  await ctx.saveOne('language', 'ja');
  masterCb().checked = true;
  masterCb().fire('change');
  await flush();
  assert.deepEqual(
    pills().map((b) => [b.querySelector('.ctx-menu-pill-lbl').textContent, b.title]),
    [
      ['ファイル', 'チャット内ファイル右クリックメニュー'],
      ['画像', '画像の右クリックメニュー'],
      ['プラグイン', 'プラグインカードの右クリックメニュー'],
      ['ツリー', 'ファイルツリーの右クリックメニュー'],
    ],
  );

  // 6. Rapid double-click on same pill queues serialized writes with opposite intents & blocks stale refreshStatus overwrite
  const pendingResolvers = [];
  const serializedPayloads = [];
  customFetchHandler = (url, { body }) => {
    const payload = JSON.parse(body);
    return new Promise((resolve) => {
      pendingResolvers.push({ url, payload, resolve });
    });
  };

  // Start a slow refreshStatus holding stale all-true snapshot
  const staleStatusPromise = ctx.refreshStatus();
  assert.equal(pendingResolvers.length, 1);
  assert.equal(pendingResolvers[0].url, '/api/status');
  const staleStatusReq = pendingResolvers.shift();

  // Rapidly click imageContextMenu twice BEFORE first save completes -> must queue false then true, never two false!
  const imgPill = pills()[1];
  imgPill.fire('click');
  imgPill.fire('click');
  await flush();
  assert.equal(pendingResolvers.length, 1, 'config saves are serialized: second POST waits for first');
  const firstSave = pendingResolvers.shift();
  serializedPayloads.push(firstSave.payload);
  storedCfg = { ...storedCfg, [firstSave.payload.key]: firstSave.payload.value };
  firstSave.resolve({ ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) });
  await flush();

  assert.equal(pendingResolvers.length, 1, 'second POST dispatches after first resolves');
  const secondSave = pendingResolvers.shift();
  serializedPayloads.push(secondSave.payload);
  storedCfg = { ...storedCfg, [secondSave.payload.key]: secondSave.payload.value };
  secondSave.resolve({ ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) });
  await flush();
  assert.deepEqual(serializedPayloads, [
    { key: 'imageContextMenu', value: false },
    { key: 'imageContextMenu', value: true },
  ]);

  // Now toggle master OFF, and resolve the stale /api/status AFTER saveMany finishes -> stale status must NOT revert master ON!
  masterCb().fire('change');
  await flush();
  const masterOffSave = pendingResolvers.shift();
  const staleSnapshot = { ...cdp.DEFAULT_CONFIG, language: 'ja' };
  storedCfg = { ...storedCfg, ...masterOffSave.payload.updates };
  masterOffSave.resolve({ ok: true, json: async () => ({ ok: true, config: { ...storedCfg } }) });
  await flush();
  assert.equal(masterCb().checked, false);

  staleStatusReq.resolve({ ok: true, json: async () => ({ ok: true, config: staleSnapshot }) });
  await staleStatusPromise;
  assert.equal(masterCb().checked, false, 'stale refreshStatus snapshot cannot overwrite newer save');
  assert.equal(subRow(), null);
});
