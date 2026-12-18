import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readStudioHtml } from '../sidecars/studio/server/html-bundle.mjs';

const script = part => readFileSync(new URL('../sidecars/studio/ui/scripts/' + part + '.js', import.meta.url), 'utf8');
const assembled = readStudioHtml();
const skeleton = assembled.match(/<template id="dock-width-skeleton">([\s\S]*?)<\/template>/)[1];
const parentOrigin = 'http://127.0.0.1:7041';
function events() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    count(type) { return listeners.get(type)?.size || 0; },
    fire(type, ev) { for (const fn of [...(listeners.get(type) || [])]) fn(ev); },
  };
}
function fixture(ancestor = parentOrigin, referrer = '') {
  const posts = [], timers = new Map(), monitors = [], resolution = [];
  let n = 0, ready;
  const root = { lang: 'en', compact: false, hasAttribute: k => k === 'data-sidebar-compact' && root.compact };
  const parent = { postMessage: (msg, origin) => posts.push({ ...msg, origin }) };
  const fonts = { ...events(), ready: new Promise(resolve => { ready = resolve; }) };
  const doc = { documentElement: root, fonts, referrer };
  const win = {
    ...events(), parent, location: { ancestorOrigins: ancestor == null ? [] : [ancestor] },
    devicePixelRatio: 1, visualViewport: events(),
    matchMedia(query) { const m = { ...events(), query }; resolution.push(m); return m; },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(target, options) { monitors.push(this); Object.assign(this, { target, options, active: true }); }
      disconnect() { this.active = false; }
    },
  };
  const ctx = {
    window: win, document: doc, URL, createChatLoader() { return () => {}; },
    setTimeout(fn, delay) { const id = ++n; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  runInNewContext(script('dock-width'), ctx);
  const msg = (type, id = 1, extra = {}, source = parent, origin = parentOrigin) =>
    win.fire('message', { source, origin, data: { type: 'ag-cs:' + type + '-dock-min-width', requestId: id, ...extra } });
  const flush = () => {
    assert.ok(timers.size <= 1, 'events coalesce to one timer');
    for (const [id, t] of timers) { timers.delete(id); assert.ok(t.delay > 0); t.fn(); }
  };
  return { ctx, doc, root, fonts, ready, parent, win, posts, timers, monitors, resolution, msg, flush };
}

// The test DOM can resolve only the inert template. Any attempt to read or clone
// a live panel fails rather than accidentally introducing a content dependency.
function metricsDom(f) {
  const keys = [...skeleton.matchAll(/data-metric="(\w+)"/g)].map(m => m[1]);
  let queries = 0, children = 0, fields = {}, fontFactor = 1, fail = false;
  f.doc.getElementById = id => {
    assert.equal(id, 'dock-width-skeleton');
    return { content: { firstElementChild: { cloneNode(deep) {
      assert.equal(deep, true);
      const entries = keys.map(k => ({ dataset: { metric: k }, textContent: '' }));
      return {
        querySelectorAll(sel) { assert.equal(sel, '[data-metric]'); return entries; },
        getBoundingClientRect() {
          assert.equal(children, 1); queries++;
          if (fail) throw new Error('layout');
          fields = Object.fromEntries(entries.map(e => [e.dataset.metric, e.textContent]));
          // Deterministic stand-in for font/layout, not a CSS rendering assertion.
          return { width: (f.root.compact ? 28 : 32) + Object.values(fields).join('').length * fontFactor + .25 };
        },
        remove() { children--; },
      };
    } } } };
  };
  f.doc.body = { appendChild() { children++; } };
  runInNewContext(script('localization') + '\n' + script('live-tasks') +
    "\nlet currentConfig = { language: 'en' }; function getT() { return TEXTS[currentConfig.language]; }", f.ctx);
  return {
    queries: () => queries, fields: () => fields, children: () => children,
    font: x => { fontFactor = x; }, fail: () => { fail = true; },
    language(lang) { runInNewContext('currentConfig.language = ' + JSON.stringify(lang), f.ctx); f.root.lang = lang; },
  };
}

test('dock skeleton uses only fixed localized chrome, real row classes and a bounded title slot', () => {
  const f = fixture(), m = metricsDom(f);
  assert.match(skeleton, /inert aria-hidden="true"/);
  for (const cls of ['header-top', 'tab-bar', 'cd-live-left', 'cd-sub-toggle', 'cd-live-elapsed', 'settings-split', 'settings-stage', 'row-name', 'switch'])
    assert.ok(skeleton.includes('class="' + cls + '"'), cls);
  assert.match(assembled, /\.dock-width-skeleton \.tab-bar\s*\{\s*grid-template-columns: repeat\(3, 1fr\)/);
  assert.match(assembled, /@container studio-activity/);
  f.msg('request'); f.flush();
  assert.deepEqual(m.fields(), { brand: 'Claude Studio', upgrade: 'Update v8.8.8', status: 'Waiting for CDP',
    chat: 'Chat', tools: 'Tools', settings: 'Settings', activity: 'Activity', subs: 'Subagents (88)',
    language: 'Interface Language', compact: 'Compact Sidebar' });
  const first = f.posts[0];
  assert.ok(Number.isInteger(first.minWidth));
  assert.equal(first.origin, parentOrigin);
  assert.equal(first.type, 'ag-cs:dock-min-width');
  assert.equal(first.requestId, 1);
  // Mutate actual app state, including counts. The bridge never reads it and
  // even a subsequent explicit window resize must not change the answer.
  runInNewContext("liveTasksState.running = [{title:'Task'.repeat(9000), subagents:Array(1200)}]; customScripts = [{name:'file'.repeat(8000)}]; scriptRunOutputs.set('file', 'out'.repeat(9000));", f.ctx);
  f.win.fire('resize'); f.flush();
  assert.equal(m.queries(), 2); assert.equal(m.children(), 0);
  assert.equal(f.posts.length, 1);
  // A layout error must not leave an offscreen measurer in the document.
  m.fail(); f.win.fire('resize'); f.flush(); assert.equal(m.children(), 0); assert.equal(f.posts.length, 1);
});

test('dock child authenticates source, pinned nonopaque origin and request shape before observing anything', () => {
  const f = fixture();
  for (const n of [0, -1, '1', NaN, Infinity, 2 ** 53]) f.msg('request', n);
  f.msg('request', 1, { extra: true });
  f.msg('request', 1, {}, {});
  for (const origin of ['', 'null', '*', 'http://127.0.0.1:99', 'http://127.0.0.1.attacker.example']) f.msg('request', 1, {}, f.parent, origin);
  f.msg('other'); f.flush();
  assert.equal(f.monitors.length, 0); assert.equal(f.posts.length, 0);
  for (const ancestor of ['null', 'file:///workbench.html', 'vscode-file://other', 'https://localhost.invalid', 'https://localhost@evil.example'])
    assert.equal(fixture(ancestor, parentOrigin).win.count('message'), 0, ancestor);
  assert.equal(fixture(null, parentOrigin + '/c/test').win.count('message'), 1);
  assert.equal(fixture(null, '').win.count('message'), 0);
  assert.equal(fixture('vscode-file://vscode-app').win.count('message'), 1);
});

test('locale, density, fonts, viewport and DPR recalculate; release/unload cancel work and disconnect', async () => {
  const f = fixture(), m = metricsDom(f);
  f.msg('request', 7); f.flush();
  const observer = f.monitors[0];
  assert.equal(observer.target, f.root);
  assert.deepEqual([...observer.options.attributeFilter], ['lang', 'data-sidebar-compact']);
  assert.equal(observer.options.subtree, undefined); assert.equal(observer.options.childList, undefined);
  observer.cb(); assert.equal(f.timers.size, 0, 'idempotent renderStaticChrome');
  m.language('ja'); observer.cb(); f.flush();
  assert.equal(m.fields().chat, '会話'); assert.notEqual(f.posts[1].minWidth, f.posts[0].minWidth);
  f.root.compact = true; observer.cb(); f.flush();
  assert.equal(f.posts[2].minWidth, f.posts[1].minWidth - 4);
  m.font(1.5); f.fonts.fire('loadingdone'); f.ready(); await Promise.resolve();
  f.win.fire('resize'); f.win.visualViewport.fire('resize');
  f.win.devicePixelRatio = 2; f.resolution[0].fire('change');
  assert.equal(f.resolution[0].count('change'), 0); assert.equal(f.resolution[1].query, '(resolution: 2dppx)');
  f.flush(); assert.equal(m.queries(), 4); assert.equal(f.posts.length, 4);
  f.msg('request', 8); f.flush(); assert.equal(f.posts.at(-1).requestId, 8); assert.equal(f.monitors.length, 1);
  f.msg('release', 7); assert.equal(observer.active, true, 'ignore stale release');
  f.win.fire('resize'); f.msg('release', 8); f.flush();
  assert.equal(m.queries(), 5); assert.equal(observer.active, false);
  for (const [target, type] of [[f.win, 'resize'], [f.fonts, 'loadingdone'], [f.fonts, 'loadingerror'], [f.win.visualViewport, 'resize'], [f.resolution[1], 'change']])
    assert.equal(target.count(type), 0);
  f.msg('request', 9); assert.equal(f.monitors[1].active, true);
  f.win.fire('pagehide'); f.flush(); assert.equal(f.monitors[1].active, false);
  assert.equal(f.win.count('message'), 0); assert.equal(f.win.count('pagehide'), 0); assert.equal(m.children(), 0);
});
