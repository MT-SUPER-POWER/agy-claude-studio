import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { readStudioHtml } from '../sidecars/studio/server/html-bundle.mjs';

const themeScript = readFileSync(new URL('../sidecars/studio/ui/scripts/theme.js', import.meta.url), 'utf8');

function loadBeforePreload(palette, { scheme = 'light', storage = new Map(), follow = false } = {}) {
  const html = readStudioHtml(palette, follow);
  const head = html.slice(0, html.indexOf('<script src="/preload.js">'));
  assert.match(head, /<meta name="color-scheme" content="dark light"/);
  assert.match(head, /background-color: var\(--bg\) !important/);
  const attrs = new Map([['data-initial-palette', head.match(/<html[^>]*data-initial-palette="([^"]+)"/)[1]]]);
  if (head.includes('data-initial-follow-system="1"')) attrs.set('data-initial-follow-system', '1');
  const root = {
    getAttribute: k => attrs.get(k) ?? null,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: k => attrs.delete(k),
  };
  const context = vm.createContext({
    document: { documentElement: root, body: null },
    window: { matchMedia: query => ({ matches: query === `(prefers-color-scheme: ${scheme})` }) },
    currentConfig: { language: 'zh-CN' }, // /api/status has not returned
    sessionStorage: {
      getItem: k => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
    },
  });
  vm.runInContext(head.match(/<script id="studio-first-paint">([\s\S]*?)<\/script>/)[1], context);
  return { attrs, context, html };
}

test('explicit palette is applied before host preload and survives the initial status refresh', () => {
  for (const [palette, expected] of [['claude-dark', 'dark'], ['obsidian-dark', 'dark'], ['claude', 'light'], ['obsidian', 'light']]) {
    const { attrs, context } = loadBeforePreload(palette, { scheme: expected === 'dark' ? 'light' : 'dark' });
    assert.equal(attrs.get('data-palette'), palette);
    assert.equal(attrs.get('data-theme'), expected);
    vm.runInContext(themeScript + '\nsyncHostThemeAttr()', context);
    assert.equal(attrs.get('data-palette'), palette);
    assert.equal(attrs.get('data-theme'), expected);
  }
});

test('native host theme survives an iframe replacement and yields to a fresh host signal', () => {
  const storage = new Map();
  const first = loadBeforePreload('host', { storage });
  assert.equal(first.attrs.get('data-theme'), 'light');
  vm.runInContext(themeScript + '\nsyncHostThemeAttr("#181818")', first.context);
  assert.deepEqual([...storage.values()], ['dark']);
  const next = loadBeforePreload('host', { storage });
  assert.equal(next.attrs.get('data-theme'), 'dark');
  vm.runInContext(themeScript + '\nsyncHostThemeAttr()', next.context);
  assert.equal(next.attrs.get('data-theme'), 'dark', 'do not reset to OS light before status/handshake');
  vm.runInContext('syncHostThemeAttr("#fafafa")', next.context);
  assert.equal(next.attrs.get('data-theme'), 'light');
  assert.deepEqual([...storage.values()], ['light']);
});

test('automatic appearance follows cached/observed host theme with OS fallback and restores manual mode', () => {
  for (const family of ['claude', 'obsidian']) {
    const fixed = family + '-dark';
    // Cached host scheme in sessionStorage wins over opposite OS scheme on first paint
    const cachedStorage = new Map([['agCsStudioHostScheme', 'light']]);
    const cached = loadBeforePreload(fixed, { scheme: 'dark', storage: cachedStorage, follow: true });
    assert.equal(cached.attrs.get('data-palette'), family);
    assert.equal(cached.attrs.get('data-theme'), 'light');

    // Without cached host scheme, first paint falls back to OS prefers-color-scheme
    const storage = new Map();
    const { attrs, context } = loadBeforePreload(fixed, { scheme: 'light', storage, follow: true });
    assert.equal(attrs.get('data-palette'), family);
    assert.equal(attrs.get('data-theme'), 'light');

    // Fresh host signal updates palette, theme, and sessionStorage regardless of OS scheme
    vm.runInContext(themeScript + '\nsyncHostThemeAttr("#202020")', context);
    assert.equal(attrs.get('data-palette'), fixed);
    assert.equal(attrs.get('data-theme'), 'dark');
    assert.equal(storage.get('agCsStudioHostScheme'), 'dark');

    context.currentConfig = { palette: fixed, paletteFollowSystem: true };
    context.window.matchMedia = q => ({ matches: q.includes('dark') });
    vm.runInContext('syncHostThemeAttr("#ffffff")', context);
    assert.equal(attrs.get('data-palette'), family);
    assert.equal(attrs.get('data-theme'), 'light');
    assert.equal(storage.get('agCsStudioHostScheme'), 'light');

    context.currentConfig.paletteFollowSystem = false;
    vm.runInContext('syncHostThemeAttr()', context);
    assert.equal(attrs.get('data-palette'), fixed, 'remember manual dark when follow is turned off');
  }
  const native = loadBeforePreload('host', { follow: true });
  assert.ok(!native.attrs.has('data-initial-follow-system'));
  assert.ok(!native.attrs.has('data-palette'));
});

test('invalid palette and inaccessible sessionStorage safely fall back to the media scheme', () => {
  const injected = 'bad" data-secret="not-allowed';
  const { html, attrs } = loadBeforePreload(injected, { scheme: 'dark', storage: null });
  assert.equal(attrs.get('data-initial-palette'), 'host');
  assert.equal(attrs.get('data-theme'), 'dark');
  assert.equal(html.includes(injected), false);
});
