import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const action = '.ag-cs-native-compact';
const pct = 'data-ag-cs-native-ctx-pct';
const level = 'data-ag-cs-native-ctx-level';
const quiet = 'data-ag-cs-native-quiet';
const model = 'Gemini 4 Neon (High)';
const status = fraction => ({ cascadeModelConfigData: { clientModelConfigs: [
  { label: model, quotaInfo: { remainingFraction: fraction } },
] } });

async function until(fn, what) {
  const deadline = Date.now() + 3500;
  while (!fn()) {
    if (Date.now() >= deadline) assert.fail(what);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function fixture(t) {
  const initial = { userStatus: status(0.8), modelQuotaApi: { queries: {} } };
  const env = createPassiveQuotaSandbox({ initialStoreState: initial, modelLabel: model });
  const { document: doc } = env.sandbox;
  env.sandbox.matchMedia = query => ({ matches: query.includes('prefers-reduced-motion') });
  t.after(() => { env.sandbox.__agClaudeStudio?.destroy(); env.cleanup(); });
  const make = (tag, attrs = {}) => {
    const el = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  };
  // A real host control toggles a portal. Count every action insertion, even one
  // a later sync would remove before a final DOM snapshot could catch it.
  const host = (footer, id, nested = false) => {
    const ring = make(nested ? 'div' : 'button', { 'data-testid': 'context-usage-indicator' });
    const trigger = nested ? ring.appendChild(make('button')) : ring;
    const graphic = trigger.appendChild(make('svg'));
    trigger.setAttribute('aria-label', 'Context window 92% full');
    trigger.setAttribute('aria-controls', id);
    trigger.setAttribute('aria-expanded', 'false');
    const panel = make('section', { id, 'data-testid': 'context-usage-panel' });
    const official = panel.appendChild(make('button'));
    let inserts = 0;
    const append = panel.appendChild.bind(panel);
    panel.appendChild = el => { if (el.matches(action)) inserts++; return append(el); };
    footer.appendChild(ring);
    let toggles = 0;
    trigger.addEventListener('click', () => {
      toggles++;
      const opening = trigger.getAttribute('aria-expanded') === 'false';
      trigger.setAttribute('aria-expanded', String(opening));
      if (opening) env.body.appendChild(panel); else panel.remove();
    });
    trigger.click = () => trigger.dispatch('click', { bubbles: true });
    return { ring, trigger, panel, official, get toggles() { return toggles; }, get inserts() { return inserts; },
      intact() {
        assert.deepEqual(ring.childNodes, [nested ? trigger : graphic]);
        assert.deepEqual(trigger.childNodes, [graphic]);
      },
    };
  };
  const cfg = { ...cdp.DEFAULT_CONFIG, language: 'en', mascot: 'crab', ringMode: 'quota',
    usageStatsEnabled: true, inlineStats: true, compactEnhance: true, compactPreset: 'empty', nativeContextRing: 'auto', quotaAutoWarmup: false };
  const install = extra => assert.equal(vm.runInNewContext(cdp.buildInjectExpression({ ...cfg, ...extra }), env.sandbox).status, 'ok');
  const sync = (extra = {}) => env.sandbox.__agClaudeStudio.refreshConfig(extra);
  const studioRing = () => env.footer.querySelector('.ag-cs-context-ring');
  const pop = () => env.body.querySelector('.ag-cs-ctx-popover');
  const publish = () => env.setStoreState({ ...initial, modelQuotaApi: { queries: { all: {
    status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: env.sandbox.Date.now(),
    data: { groups: [{ displayName: 'Gemini', buckets: [
      { window: '5h', remainingPct: 30 }, { window: 'weekly', remainingPct: 78 },
    ] }] },
  } } } });
  return { ...env, make, host, install, sync, cfg, studioRing, pop, publish };
}

test('silent refresh, manual panel and dual quota share a composer without sharing ownership', async t => {
  const x = fixture(t), h = x.host(x.footer, 'native-panel');
  const stop = x.make('button', { 'data-testid': 'input-cancel-button' });
  x.footer.appendChild(stop);
  x.install();
  await until(() => x.studioRing()?.textContent.includes('80%'), 'initial quota fallback');
  const crab = x.card.querySelector('.ag-cs-crab');
  assert.equal(crab.getAttribute('data-animation'), 'thinking');
  assert.equal(h.ring.getAttribute(pct), '92%');
  assert.equal(h.ring.getAttribute(level), 'danger');
  x.studioRing().dispatch('click');
  const inspector = x.pop();
  assert.equal(h.toggles, 0);
  inspector.querySelector('[data-ctx-act="refresh-quota"]').dispatch('click');
  x.sync(); // force an enhancement pass while the transient host portal is mounted
  assert.equal(h.toggles, 1);
  assert.equal(h.panel.isConnected, true);
  assert.equal(h.panel.getAttribute(quiet), '1');
  assert.equal(h.inserts, 0, 'no /compact flash during the refresh click');
  h.intact();
  await until(() => h.toggles === 2, 'only the refresh-owned panel should auto-dismiss');
  assert.equal(h.panel.isConnected, false);
  assert.equal(h.panel.hasAttribute(quiet), false);
  assert.equal(x.pop(), inspector, 'no global Escape');

  // Reopen the very same portal manually while the quota request is outstanding.
  h.trigger.dispatch('click', { bubbles: true, isTrusted: true });
  x.sync();
  const compact = h.panel.querySelector(action);
  assert.ok(compact);
  assert.equal(h.panel.hasAttribute(quiet), false);
  const editor = x.card.querySelector('[contenteditable="true"]');
  editor.focus = () => {};
  compact.dispatch('click');
  assert.equal(editor.textContent, '/compact');
  x.publish();
  await until(() => x.studioRing()?.hasAttribute('data-ring-dual') && inspector.textContent.includes('78.0%'), 'fresh dual windows');
  const svg = x.studioRing().querySelector('svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 18 18');
  assert.equal(svg.querySelector('.ag-cs-ring-outer').getAttribute('r'), '7.25');
  assert.equal(svg.querySelector('.ag-cs-ring-inner').getAttribute('r'), '4.5');
  x.setStoreState({ userStatus: status(0.11) }); // refresh result is retained despite userStatus identity churn
  await until(() => x.sandbox.__agClaudeStudio.getState().quotaSource === 'manual', 'retained manual snapshot');
  assert.equal(x.studioRing().getAttribute('data-ring-dual'), '1');
  assert.equal(h.ring.getAttribute(pct), '92%', 'context must not be replaced by quota');
  assert.equal(crab.getAttribute('data-animation'), 'thinking');
  assert.equal(h.panel.querySelector(action), compact);
  assert.equal(h.inserts, 1);
  assert.equal(h.toggles, 3, 'a late result does not dismiss a manually reopened panel');
  assert.equal(x.getQuotaRpcCalls(), 0);
  h.intact();
});

test('context-mode config hot refresh controls enhancement without closing or editing the native panel', t => {
  const x = fixture(t), h = x.host(x.footer, 'native-panel', true);
  x.install({ ringMode: 'context' });
  h.trigger.click();
  const hot = options => {
    Object.assign(x.cfg, options);
    const code = cdp.buildConfigScriptExpression(x.cfg, cdp.computeHash(cdp.readRuntimeBundle()));
    assert.equal(vm.runInNewContext(code, x.sandbox).status, 'refreshed');
  };
  const root = x.sandbox.document.documentElement;
  for (const ringMode of ['context', 'context-used']) {
    hot({ ringMode, nativeContextRing: 'auto' });
    assert.equal(root.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
    assert.equal(h.ring.getAttribute(level), 'danger');
    assert.equal(h.panel.querySelectorAll(action).length, 1);
    assert.equal(x.studioRing().getAttribute('data-ring-mode'), 'context');
    assert.equal(x.studioRing().getAttribute('data-ring-display'), ringMode === 'context-used' ? 'used' : 'remaining');
    hot({ nativeContextRing: 'hide' });
    assert.equal(root.getAttribute('data-ag-cs-native-ctx-ring'), 'hide');
    assert.equal(h.ring.hasAttribute(pct) || h.ring.hasAttribute(level), false);
    assert.deepEqual(h.panel.children, [h.official]);
    assert.ok(x.studioRing(), 'Studio ring remains when native enhancement is off');
    h.intact();
  }
  hot({ nativeContextRing: 'auto', compactEnhance: false });
  assert.equal(h.ring.getAttribute(pct), '92%');
  assert.equal(h.panel.querySelector(action), null);
  hot({ usageStatsEnabled: false, compactEnhance: true });
  assert.equal(h.ring.hasAttribute(pct) || h.ring.hasAttribute(level), false);
  assert.equal(x.studioRing(), null);
  hot({ usageStatsEnabled: true });
  assert.ok(h.panel.querySelector(action));
  // Recover back to default ringMode ('quota') and nativeContextRing ('auto')
  hot({ ringMode: 'quota', nativeContextRing: 'auto' });
  assert.equal(root.getAttribute('data-ag-cs-native-ctx-ring'), 'show');
  assert.equal(x.studioRing().getAttribute('data-ring-mode'), 'quota');
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, x.sandbox);
  assert.equal(h.ring.hasAttribute(pct) || h.ring.hasAttribute(level), false);
  assert.deepEqual(h.panel.children, [h.official]);
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(h.toggles, 1);
  h.intact();
});

test('removal mid-refresh releases quiet ownership; a late host result cannot revive stripped UI', async t => {
  const x = fixture(t), h = x.host(x.footer, 'native-panel');
  x.install();
  x.studioRing().dispatch('click');
  x.pop().querySelector('[data-ctx-act="refresh-quota"]').dispatch('click');
  x.sync();
  assert.equal(h.panel.getAttribute(quiet), '1');
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, x.sandbox);
  x.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.toggles, 2);
  assert.equal(h.inserts, 0);
  assert.equal(h.panel.hasAttribute(quiet), false);
  assert.equal(h.ring.hasAttribute(pct) || h.ring.hasAttribute(level), false);
  assert.equal(x.studioRing() || x.pop() || x.card.querySelector('.ag-cs-crab'), null);
  assert.equal(x.getStoreSubscribersCount(), 0);
  // The host trigger still works after removal, without reattaching any action.
  h.trigger.click();
  assert.deepEqual(h.panel.children, [h.official]);
  h.intact();
});

test('a late quota-HUD trajectory cannot reclaim the mascot from the new primary composer', async t => {
  const x = fixture(t);
  const old = x.card.closest('[data-testid="conversation-view"]');
  const svc = x.card.closest('[data-testid="agent-input-box"]').__reactFiber$test.dependencies.firstContext.memoizedValue;
  const read = svc.getCascadeTrajectory.bind(svc);
  const cid = old.getAttribute('data-cascade-id');
  let release, started = false;
  const hold = new Promise(r => { release = r; });
  svc.getCascadeTrajectory = async req => {
    if (req.cascadeId === cid) { started = true; await hold; }
    return read(req);
  };
  const a = x.host(x.footer, 'old-panel');
  x.footer.appendChild(x.make('button', { 'data-testid': 'input-cancel-button' }));
  x.install();
  await until(() => started, 'first card has an in-flight trajectory');
  const crab = x.card.querySelector('.ag-cs-crab');
  assert.equal(crab.getAttribute('data-animation'), 'thinking');
  const shell = x.make('div', { 'data-testid': 'subagent-tab-conversation' });
  x.body.appendChild(shell).appendChild(old); // keep old card connected, in its original cascade
  const view = x.make('div', { 'data-testid': 'conversation-view', 'data-cascade-id': '88888888-8888-4888-8888-888888888888' });
  const card = x.make('div', { class: 'surface-composer-card' });
  const footer = x.make('div', { class: 'agy-composer-footer' });
  x.body.appendChild(view).appendChild(x.make('div', { 'data-testid': 'agent-input-box' })).appendChild(card).appendChild(footer);
  const b = x.host(footer, 'new-panel');
  x.sync();
  assert.equal(card.querySelector('.ag-cs-crab'), crab);
  assert.equal(crab.getAttribute('data-animation'), 'idle');
  b.trigger.click();
  x.sync();
  assert.ok(b.panel.querySelector(action));
  release();
  await until(() => x.card._agCsLastData?.turns > 0, 'old result actually reached its quota HUD');
  assert.equal(x.card.querySelector('.ag-cs-crab'), null, 'old result must not move the mascot back');
  assert.equal(card.querySelector('.ag-cs-crab'), crab);
  assert.equal(crab.getAttribute('data-animation'), 'idle');
  assert.equal(a.toggles, 0);
  assert.equal(b.toggles, 1);
  a.intact(); b.intact();
});

test('an outer composer cannot refresh or fill /compact through a nested input box', async t => {
  const x = fixture(t);
  const nested = x.make('div', { 'data-testid': 'agent-input-box' });
  const card = x.make('div', { class: 'surface-composer-card' });
  const footer = x.make('div', { class: 'agy-composer-footer' });
  const editor = x.make('div', { contenteditable: 'true' });
  editor.focus = () => {};
  x.card.appendChild(nested).appendChild(card).append(editor, footer);
  const inner = x.host(footer, 'nested-native');
  x.install();
  x.studioRing().dispatch('click');
  const refresh = x.pop().querySelector('[data-ctx-act="refresh-quota"]');
  refresh.dispatch('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inner.toggles, 0, 'missing outer indicator must not borrow the nested one');
  assert.equal(x.sandbox.__agClaudeStudio.getState().quotaManualCooldownMs, 0);

  const outer = x.host(x.footer, 'outer-native');
  outer.trigger.click();
  x.sync();
  const compact = outer.panel.querySelector(action);
  assert.ok(compact);
  x.card.querySelector('[contenteditable="true"]').remove(); // only the nested editor survives
  compact.dispatch('click');
  assert.equal(editor.textContent, '', 'a re-rendered owner without its own editor cannot fill another card');
  assert.equal(inner.toggles, 0);
  outer.intact(); inner.intact();
});

test('quiet close survives a host exit animation but never masks the next manual opening', { timeout: 5000 }, async t => {
  const x = fixture(t), h = x.host(x.footer, 'animated-portal');
  const doc = x.sandbox.document;
  // Unlike the minimal passive-cache fixture, deliver document capture before
  // the trusted opener event reaches its target, as a browser would.
  const capture = new Map();
  doc.addEventListener = (type, fn, capturing) => {
    if (!capturing) return;
    if (!capture.has(type)) capture.set(type, new Set());
    capture.get(type).add(fn);
  };
  doc.removeEventListener = (type, fn) => capture.get(type)?.delete(fn);
  const userGesture = type => {
    const ev = { type, target: h.trigger, bubbles: true, isTrusted: true, preventDefault() {}, stopPropagation() {} };
    for (const fn of [...(capture.get(type) || [])]) fn(ev);
    h.trigger.dispatch(type, ev);
  };
  // Host collapses the opener first. The portal stays mounted to animate out.
  let beganClosing;
  const closed = new Promise(r => { beganClosing = r; });
  h.panel.remove = () => beganClosing();
  x.install();
  x.studioRing().dispatch('click');
  x.pop().querySelector('[data-ctx-act="refresh-quota"]').dispatch('click');
  assert.equal(h.panel.getAttribute(quiet), '1');
  await closed;
  x.sync();
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(h.panel.isConnected, true);
  assert.equal(h.panel.getAttribute(quiet), '1', 'do not flash a still-mounted closing panel');
  assert.equal(h.inserts, 0);
  userGesture('pointerdown');
  userGesture('click');
  x.sync();
  assert.equal(h.panel.hasAttribute(quiet), false);
  assert.ok(h.panel.querySelector(action));
  x.publish();
  await until(() => x.studioRing()?.hasAttribute('data-ring-dual'), 'native quota result');
  assert.equal(h.toggles, 3, 'the reopened panel belongs to the user');
  h.intact();
});
