import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const uiRuntime = require('../src/ui-runtime.js');
const usageCore = require('../src/usage-core.js');
const cornerDotsCore = require('../src/corner-dots-core.js');

function createWorkingDotsDom({ reducedMotion = false } = {}) {
  const timers = new Map();
  let nextTimerId = 1;
  const rafCallbacks = new Map();
  let nextRafId = 1;
  let nowTs = 1000;
  const docListeners = new Map();
  const observers = [];

  const matchesSimple = (node, simple) => {
    let rest = simple.trim();
    if (!rest) return false;
    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = /^#((?:\\.|[a-zA-Z0-9_-])+)/.exec(rest);
        if (!m || node.id !== m[1].replace(/\\/g, '')) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  };

  const matchesChain = (node, selector) =>
    String(selector || '')
      .split(',')
      .some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1])) return false;
        let cur = node.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });

  const setConnectedTree = (node, connected) => {
    node.isConnected = connected;
    for (const c of node.children) setConnectedTree(c, connected);
  };

  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      namespaceURI: opts.ns || 'http://www.w3.org/1999/xhtml',
      id: attrs.get('id') || opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: opts.connected ?? false,
      _text: opts.text || '',
      clientWidth: 640,
      offsetWidth: 640,
      clientHeight: 40,
      offsetHeight: 40,
      style: {
        _props: {},
        setProperty(k, v) {
          this._props[k] = String(v);
        },
        getPropertyValue(k) {
          return this._props[k] || '';
        },
        removeProperty(k) {
          delete this._props[k];
        },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => cs.forEach((c) => c && classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c);
          else classes.delete(c);
          return Boolean(force);
        },
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
      get textContent() {
        return children.length ? children.map((c) => c.textContent).join('') : this._text;
      },
      set textContent(v) {
        children.length = 0;
        this._text = String(v ?? '');
      },
      get childElementCount() {
        return children.length;
      },
      get firstElementChild() {
        return children[0] || null;
      },
      get lastElementChild() {
        return children[children.length - 1] || null;
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const i = this.parentElement.children.indexOf(this);
        return i >= 0 ? this.parentElement.children[i + 1] || null : null;
      },
      appendChild(c) {
        if (c.parentElement) c.parentElement.removeChild(c);
        c.parentElement = this;
        c.parentNode = this;
        children.push(c);
        setConnectedTree(c, this.isConnected);
        return c;
      },
      append(...nodes) {
        for (const n of nodes) this.appendChild(n);
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
          c.parentNode = null;
          setConnectedTree(c, false);
        }
        return c;
      },
      remove() {
        if (this.parentElement) this.parentElement.removeChild(this);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') node.id = String(v);
        if (k === 'class') node.className = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'id') node.id = '';
      },
      getAttributeNames() {
        return Array.from(attrs.keys());
      },
      addEventListener() {},
      removeEventListener() {},
      getContext() {
        return null;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, right: 640, bottom: 40, width: 640, height: 40 };
      },
      animate() {
        return { cancel() {}, finished: Promise.resolve(), playState: 'running', pause() {}, play() {} };
      },
      matches(sel) {
        return matchesChain(this, sel);
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesChain(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  const html = makeEl('html', { connected: true });
  const head = makeEl('head', { connected: true });
  const body = makeEl('body', { className: 'theme-dark', connected: true });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const stepRows = makeEl('div', { attrs: { 'data-step-rows': 'true' } });
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(stepRows);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    title: 'Antigravity',
    createElement: (tag) => makeEl(tag),
    createElementNS: (ns, tag) => makeEl(tag, { ns }),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, new Set());
      docListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      docListeners.get(ev)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners.get(ev?.type) || []) fn(ev);
    },
  };

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._active = false;
      this._target = null;
      this._options = null;
      observers.push(this);
    }
    observe(target, options) {
      this._active = true;
      this._target = target;
      this._options = options || {};
    }
    disconnect() {
      this._active = false;
    }
  }

  const sandbox = {
    window: null,
    document: doc,
    globalThis: null,
    location: { protocol: 'file:', pathname: '/workbench.html', href: 'file:///workbench.html', search: '', hostname: '' },
    MutationObserver: MockMutationObserver,
    localStorage: {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      },
      removeItem(k) {
        this._m.delete(k);
      },
    },
    matchMedia: (q) => ({
      matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener() {},
      removeEventListener() {},
    }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => nowTs },
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafCallbacks.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafCallbacks.delete(id);
    },
    setTimeout(fn) {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval() {
      const id = nextTimerId++;
      timers.set(id, null);
      return id;
    },
    clearInterval(id) {
      timers.delete(id);
    },
    URL,
    Blob,
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    WebSocket: class {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  return {
    sandbox,
    doc,
    html,
    convView,
    stepRows,
    inputBox,
    card,
    makeEl,
    activeRafCount: () => rafCallbacks.size,
    advanceTime(ms) {
      nowTs += ms;
    },
    flushTimers() {
      const entries = Array.from(timers.entries());
      for (const [id, fn] of entries) {
        if (typeof fn === 'function') {
          timers.delete(id);
          fn();
        }
      }
    },
    emitMutation(records) {
      for (const obs of observers) {
        if (obs._active && typeof obs._cb === 'function') {
          obs._cb(records, obs);
        }
      }
    },
    flushRaf(deltaMs = 16.67) {
      nowTs += deltaMs;
      const entries = Array.from(rafCallbacks.entries());
      rafCallbacks.clear();
      for (const [, fn] of entries) fn(nowTs);
    },
  };
}

test('corner-dots-core math models and seam -> hub -> in -> loop state machine', () => {
  assert.equal(cornerDotsCore.normalizeState('idle'), 'default');
  assert.throws(() => cornerDotsCore.normalizeState('invalid-state'), RangeError);

  for (const state of Object.keys(cornerDotsCore.STATE_CONFIGS)) {
    const cfg = cornerDotsCore.STATE_CONFIGS[state];
    for (const u of [0, 0.25, 0.5, 0.75, 1.3]) {
      const samples = cornerDotsCore.evaluateState(state, u);
      assert.equal(samples.length, cfg.dots, `${state} dot count`);
      for (const s of samples) {
        assert.ok(Number.isFinite(s.cx) && Number.isFinite(s.cy));
        assert.ok(s.rx > 0 && s.ry > 0 && s.opacity === 1);
      }
    }
    const outStart = cornerDotsCore.evaluateHubTransition(state, 'out', 0, cfg.seams[0]);
    const outEnd = cornerDotsCore.evaluateHubTransition(state, 'out', 1, cfg.seams[0]);
    const loopPose = cornerDotsCore.evaluateState(state, cfg.seams[0]);
    assert.ok(Math.abs(outStart[0].cx - loopPose[0].cx) < 1e-6);
    assert.ok(Math.abs(outEnd[0].cx - cornerDotsCore.HUB.cx) < 1e-6);
    assert.ok(Math.abs(outEnd[0].cy - cornerDotsCore.HUB.cy) < 1e-6);
  }

  // Seam-aligned hub transition lifecycle
  const phases = [];
  const states = [];
  const engine = cornerDotsCore.createCornerDotsEngine({
    state: 'think',
    onPhaseChange: (p) => phases.push(p),
    onStateChange: (s) => states.push(s),
  });
  engine.setState('code');
  assert.equal(engine.getState(), 'think');
  assert.equal(engine.getQueuedState(), 'code');
  assert.equal(engine.getTransitionPhase(), 'loop');

  // Advance partway before seam 0.5 (think period = 3.6667s)
  engine.step(1.0);
  assert.equal(engine.getTransitionPhase(), 'loop');
  assert.equal(engine.getState(), 'think');

  // Cross seam 0.5 -> enters out -> hub -> in (switches state to code) -> loop
  engine.step(0.9);
  assert.equal(engine.getTransitionPhase(), 'out');
  engine.step(0.2);
  assert.equal(engine.getTransitionPhase(), 'in');
  assert.equal(engine.getState(), 'code');
  engine.step(0.25);
  assert.equal(engine.getTransitionPhase(), 'loop');
  assert.deepEqual(states, ['code']);
  assert.deepEqual(phases, ['out', 'in', 'loop']);

  // Cut mode switches cleanly at next seam without out/in
  const cutEngine = cornerDotsCore.createCornerDotsEngine({ state: 'default', transitionMode: 'cut' });
  cutEngine.setState('search');
  cutEngine.step(0.7); // default seam 0.5 is ~0.6667s
  assert.equal(cutEngine.getState(), 'search');
  assert.equal(cutEngine.getTransitionPhase(), 'loop');

  // Immediate mode & reduced motion static pose
  const immEngine = cornerDotsCore.createCornerDotsEngine({ state: 'read' });
  immEngine.setState('write', true);
  assert.equal(immEngine.getTransitionPhase(), 'out');
  immEngine.showStatic('think');
  assert.equal(immEngine.getState(), 'think');
  assert.equal(immEngine.getTransitionPhase(), 'loop');
  assert.equal(immEngine.getPhase(), 0);
});

test('usageCore activeStep & resolveWorkingDotState classify all 6 semantic states', () => {
  const analyzeStep = (step) =>
    usageCore.analyzeActiveConversation(
      { cascadeId: 'c1', trajectory: { steps: [step] } },
      { cascadeId: 'c1' }
    );

  const thinkInfo = analyzeStep({ status: 1, step: { case: 'thinking', value: {} } });
  assert.equal(thinkInfo.isThinking, false);
  assert.equal(thinkInfo.activeStep.stepCase, 'thinking');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: thinkInfo }), 'think');

  const readInfo = analyzeStep({
    status: 2,
    metadata: { toolCall: { name: 'read_file' } },
    step: { case: 'viewFile', value: {} },
  });
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: readInfo }), 'read');

  const searchInfo = analyzeStep({
    status: 2,
    metadata: { toolCall: { name: 'grep_search' } },
    step: { case: 'grepSearch', value: {} },
  });
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: searchInfo }), 'search');

  const writeInfo = analyzeStep({
    status: 2,
    metadata: { toolCall: { name: 'edit_file' } },
    step: { case: 'replaceFileContent', value: {} },
  });
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: writeInfo }), 'write');

  const streamReplyInfo = analyzeStep({
    status: 2,
    step: { case: 'plannerResponse', value: { response: 'Implementing now...' } },
  });
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: streamReplyInfo }), 'write');

  const codeInfo = analyzeStep({
    status: 2,
    metadata: { toolCall: { name: 'run_command' } },
    step: { case: 'runCommand', value: {} },
  });
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: codeInfo }), 'code');

  // Text fallback & thinking row priority
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '已思考 4秒' }), 'think');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Thinking for 4s' }), 'think');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Reading package.json' }), 'read');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Searching codebase' }), 'search');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing src/cdp.js' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Running tests' }), 'code');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Compacting session 1m 27s' }), 'default');
  assert.equal(cornerDotsCore.resolveWorkingDotState({}), 'default');

  // Hidden meta tools do not overwrite real running step
  const metaOverlay = usageCore.analyzeActiveConversation(
    {
      cascadeId: 'c1',
      trajectory: {
        steps: [
          { status: 2, metadata: { toolCall: { name: 'edit_file' } }, step: { case: 'replaceFileContent', value: {} } },
          { status: 2, metadata: { toolCall: { name: 'update_focus' } }, step: { case: 'generic', value: {} } },
        ],
      },
    },
    { cascadeId: 'c1' }
  );
  assert.equal(metaOverlay.activeStep.toolName, 'edit_file');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: metaOverlay }), 'write');
});

test('workingDots mounts on live status row alongside Clawd, transitions smoothly, stops on idle/hidden/toggle, and cleans up completely', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    mascot: 'crab',
    workingDots: true,
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  const injectRes = vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
  assert.equal(injectRes.status, 'ok');

  // Idle initially: zero working dots, zero rAF, Clawd still mounted on composer
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(dom.activeRafCount(), 0);
  assert.ok(dom.card.querySelector('.ag-cs-crab'), 'Clawd must coexist independently on composer');

  // 1. Mount live thinking row ("已思考 4秒")
  const thinkBtn = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' } });
  const thinkShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: '已思考 4秒' });
  thinkBtn.appendChild(thinkShimmer);
  dom.stepRows.appendChild(thinkBtn);

  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);

  const dotsWrap = thinkBtn.querySelector('.ag-cs-working-dots');
  assert.ok(dotsWrap, 'working dots should mount inside live thinking row');
  assert.equal(thinkBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'think');
  assert.equal(dotsWrap.querySelectorAll('ellipse').length, 4);
  assert.equal(dom.activeRafCount(), 1);
  assert.ok(dom.card.querySelector('.ag-cs-crab'), 'Clawd must remain untouched while workingDots is active');
  assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, true);

  // Advance animation frames
  dom.flushRaf(16.67);
  assert.equal(dom.activeRafCount(), 1);
  const firstCx = dotsWrap.querySelector('ellipse').getAttribute('cx');
  assert.ok(firstCx && !Number.isNaN(Number(firstCx)));

  // 2. Host shifts to tool-group-collapsible ("Searching files"): reuses SVG & transitions smoothly
  thinkShimmer.classList.remove('animate-shimmer-text');
  const tgBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const tgShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Searching files' });
  tgBtn.appendChild(tgShimmer);
  dom.stepRows.appendChild(tgBtn);

  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.equal(tgBtn.querySelector('.ag-cs-working-dots'), dotsWrap, 'reuses exact same dots wrapper across host handoff');
  assert.equal(thinkBtn.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(tgBtn.getAttribute('data-ag-cs-working-dots-host'), '1');

  // Drive through seam -> out -> hub -> in -> search
  for (let i = 0; i < 160; i += 1) {
    if (dotsWrap.getAttribute('data-dot-state') === 'search') break;
    dom.flushRaf(20);
  }
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'search');

  // 3. Document hidden pauses rAF; visible resumes rAF
  dom.doc.hidden = true;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(dom.activeRafCount(), 0);
  dom.doc.hidden = false;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  dom.flushRaf(0);
  assert.equal(dom.activeRafCount(), 1);

  // 4. Shimmer removed (idle) -> unmounts immediately with zero rAF
  tgShimmer.classList.remove('animate-shimmer-text');
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(tgBtn.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(dom.activeRafCount(), 0);

  // 5. Fallback to [data-testid="agent-loading"]
  const loadingRow = dom.makeEl('div', { attrs: { 'data-testid': 'agent-loading' }, text: 'Compacting session' });
  dom.stepRows.appendChild(loadingRow);
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.ok(loadingRow.querySelector('.ag-cs-working-dots'));
  assert.equal(loadingRow.querySelector('.ag-cs-working-dots').getAttribute('data-dot-state'), 'default');
  assert.equal(dom.activeRafCount(), 1);

  // 6. Toggling workingDots off unmounts cleanly while keeping Clawd active
  dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
  dom.flushRaf(0);
  assert.equal(dom.html.getAttribute('data-ag-cs-working-dots'), 'off');
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(dom.activeRafCount(), 0);
  assert.ok(dom.card.querySelector('.ag-cs-crab'), 'Disabling workingDots must not remove Clawd');

  // Re-enable before testing REMOVE_EXPRESSION full teardown
  dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: true });
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 1);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(dom.doc.querySelectorAll('[data-ag-cs-working-dots-host]').length, 0);
  assert.equal(dom.html.getAttribute('data-ag-cs-working-dots'), null);
  assert.equal(dom.sandbox.__agCsCornerDotsCore, undefined);
  assert.equal(dom.activeRafCount(), 0);
});

test('workingDots respects prefers-reduced-motion with static pose and zero rAF', () => {
  const dom = createWorkingDotsDom({ reducedMotion: true });
  const cfg = { ...cdp.DEFAULT_CONFIG, workingDots: true, mascot: 'off', usageStatsEnabled: false, homeLayout: 'off' };
  const tgBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const tgShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running command' });
  tgBtn.appendChild(tgShimmer);
  dom.stepRows.appendChild(tgBtn);

  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

  const dotsWrap = tgBtn.querySelector('.ag-cs-working-dots');
  assert.ok(dotsWrap);
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'code');
  assert.equal(dom.activeRafCount(), 0);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('config schema, dormancy, byte budget, isOwnPluginNode, and CSS gates for workingDots', () => {
  assert.equal(cdp.DEFAULT_CONFIG.workingDots, true);
  assert.equal(cdp.CONFIG_VALIDATORS.workingDots, 'boolean');
  assert.equal(cdp.sanitizeConfig({ workingDots: false }).workingDots, false);
  assert.equal(cdp.sanitizeConfig({ workingDots: 'yes' }).workingDots, true);

  const allOff = {
    ...cdp.DEFAULT_CONFIG,
    language: 'en',
    palette: 'host',
    homeLayout: 'off',
    stepTimelineStyle: 'off',
    mascot: 'off',
    logoInk: 'host',
    pinRightPane: 'off',
    effortSliderStyle: 'off',
    compactChatLayout: false,
    windowUnreadBadge: false,
    sidebarPolish: false,
    sidebarEmptyCollapse: false,
    sidebarExtensionsSection: false,
    smartRenameMenu: false,
    glassEffect: false,
    composerRestyle: false,
    workedForSummary: false,
    usageStatsEnabled: false,
    smoothCaret: false,
    sidebarRestyle: false,
    sidebarCompact: false,
    compactEnhance: false,
    periodicSelector: false,
    orchestratorSwitch: false,
    fileLinkContextMenu: false,
    imageContextMenu: false,
    pluginCardContextMenu: false,
    fileTreeContextMenu: false,
    conversationFork: false,
    toolbarPluginPin: false,
    geminiLoader: false,
    quotaAutoRetry: false,
    thoughtTranslate: false,
    workingDots: false,
  };
  assert.equal(cdp.isAllFeaturesDisabled(allOff), true);
  assert.equal(uiRuntime.isAllFeaturesDisabled(allOff), true);
  assert.equal(cdp.isAllFeaturesDisabled({ ...allOff, workingDots: true }), false);
  assert.equal(uiRuntime.isAllFeaturesDisabled({ ...allOff, workingDots: true }), false);

  const legacyAllOff = { ...allOff };
  delete legacyAllOff.workingDots;
  assert.equal(cdp.sanitizeConfig(legacyAllOff).workingDots, false);
  assert.equal(cdp.upgradePersistedConfig(legacyAllOff).migrated, true);

  const refreshScript = cdp.buildConfigScriptExpression(cdp.DEFAULT_CONFIG);
  assert.ok(Buffer.byteLength(refreshScript, 'utf8') <= cdp.CONFIG_SCRIPT_BUDGET_BYTES);

  const css = cdp.readCss();
  assert.ok(css.includes('html[data-ag-cs-style][data-ag-cs-working-dots="on"] .ag-cs-working-dots'));
  assert.ok(css.includes('[data-ag-cs-working-dots-host="1"]:not(button):not(.flex)'));
  assert.doesNotMatch(css, /:has\([^)]*ag-cs-working-dots/);

  const fs = require('node:fs');
  const chatActionsSrc = fs.readFileSync(new URL('../src/runtime/chat-actions.js', import.meta.url), 'utf8');
  assert.ok(chatActionsSrc.includes('.ag-cs-working-dots'), 'isOwnPluginNode must include .ag-cs-working-dots');
});

test('workingDots skips idle trajectory fetch when HUD and Clawd are off, fetches only while mounted, and Clawd alone still fetches', async () => {
  const dom = createWorkingDotsDom();
  const cascadeId = '11111111-1111-1111-1111-111111111111';
  dom.convView.setAttribute('data-cascade-id', cascadeId);

  let stepCount = 2;
  let trajCalls = 0;
  let activeSteps = [
    { status: 2, metadata: { toolCall: { name: 'edit_file' } }, step: { case: 'replaceFileContent', value: {} } },
  ];
  const store = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId } },
      trajectorySummaries: {
        summaries: {
          [cascadeId]: {
            stepCount,
            status: 2,
            lastModifiedTime: { seconds: 1700000000 + stepCount, nanos: 0 },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const svc = {
    async getCascadeTrajectory() {
      trajCalls += 1;
      return { cascadeId, trajectory: { steps: activeSteps } };
    },
  };
  dom.convView.__reactFiber$test = {
    memoizedProps: { store },
    dependencies: { firstContext: { memoizedValue: svc, next: null } },
    return: null,
  };

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };

  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    usageStatsEnabled: false,
    mascot: 'off',
    workingDots: true,
    homeLayout: 'off',
  };

  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
  await flushMicrotasks();
  assert.equal(trajCalls, 0, 'idle conversation with HUD and Clawd off must not fetch trajectory');

  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  await flushMicrotasks();
  assert.equal(trajCalls, 0, 'repeated idle sync must still not fetch trajectory');

  // Mount a live status row -> triggers one trajectory fetch and refines dot state to write
  const tgBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const tgShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  tgBtn.appendChild(tgShimmer);
  dom.stepRows.appendChild(tgBtn);

  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  await flushMicrotasks();
  assert.equal(trajCalls, 1, 'mounted working-dots row must trigger one trajectory fetch');
  const dotsWrap = tgBtn.querySelector('.ag-cs-working-dots');
  assert.ok(dotsWrap);
  for (let i = 0; i < 120; i += 1) {
    if (dotsWrap.getAttribute('data-dot-state') === 'write') break;
    dom.flushRaf(20);
  }
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'write');

  // Remove live row -> dots unmount and further syncs stop fetching even when stepCount changes
  tgShimmer.classList.remove('animate-shimmer-text');
  stepCount += 1;
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  await flushMicrotasks();
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(trajCalls, 1, 'idle sync after row removal must not fetch trajectory');

  // Clawd alone (HUD & workingDots off) still fetches fresh trajectory data
  stepCount += 1;
  dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, mascot: 'crab', workingDots: false });
  dom.flushRaf(0);
  await flushMicrotasks();
  assert.equal(trajCalls, 2, 'Clawd alone must continue fetching trajectory without HUD');

  stepCount += 1;
  dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, mascot: 'gemini', workingDots: false });
  dom.flushRaf(0);
  await flushMicrotasks();
  assert.equal(trajCalls, 3, 'Gemini also follows the conversation without HUD');

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('workingDots mounts on outer [data-step-index] headerRow to suppress duplicate step icon', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    stepTimelineStyle: 'card',
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  // Match real Antigravity v2.40.0 DOM for a running run_command step
  const stepEl = dom.makeEl('div', { attrs: { 'data-step-index': '2288' }, className: 'flex flex-row' });
  stepEl.__reactFiber$test = {
    memoizedProps: { step: { status: 2, step: { case: 'runCommand', value: {} } } },
    return: null,
  };
  const grow = dom.makeEl('div', { className: 'min-w-0 grow' });
  const col = dom.makeEl('div', { className: 'flex flex-col' });
  const headerRow = dom.makeEl('div', { className: 'group flex w-full min-w-0 items-center min-h-8 py-1 px-2' });
  const innerWrap = dom.makeEl('div', { className: 'flex min-w-0 items-center gap-x-1' });
  const shimmer = dom.makeEl('span', { className: 'animate-shimmer-text truncate' });
  const mask = dom.makeEl('span', { className: 'shimmer-text-mask', text: 'Running npm test' });
  const rightTools = dom.makeEl('div', { className: 'flex items-center shrink-0' });

  shimmer.appendChild(mask);
  innerWrap.appendChild(shimmer);
  headerRow.appendChild(innerWrap);
  headerRow.appendChild(rightTools);
  col.appendChild(headerRow);
  grow.appendChild(col);
  stepEl.appendChild(grow);
  dom.stepRows.appendChild(stepEl);

  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

  assert.equal(headerRow.getAttribute('data-ag-cs-step-icon'), 'terminal');
  assert.equal(headerRow.getAttribute('data-ag-cs-working-dots-host'), '1');
  assert.equal(innerWrap.getAttribute('data-ag-cs-working-dots-host'), null);
  const dotsWrap = headerRow.querySelector('.ag-cs-working-dots');
  assert.ok(dotsWrap);
  assert.equal(dotsWrap.parentElement, headerRow, 'working dots must mount directly on outer headerRow');
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'code');

  // Re-syncing must not mistake our own working-dots SVG for a native leading icon
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.equal(headerRow.getAttribute('data-ag-cs-step-icon'), 'terminal');
  assert.equal(headerRow.getAttribute('data-ag-cs-working-dots-host'), '1');
  assert.equal(dotsWrap.parentElement, headerRow);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('workingDots mounts independently across main conversation, side-panel, and nested conversation-view while isolating prose shimmers', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  // Main conversation A live reading row
  const mainReadingBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const mainReadingShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Reading package.json' });
  mainReadingBtn.appendChild(mainReadingShimmer);
  dom.stepRows.appendChild(mainReadingBtn);

  // Secondary pane embedded inside or alongside main view (later in DOM order)
  const sidePanel = dom.makeEl('div', { attrs: { 'data-testid': 'side-panel-v2' } });
  const sideBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const sideShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running side task' });
  sideBtn.appendChild(sideShimmer);
  sidePanel.appendChild(sideBtn);
  dom.stepRows.appendChild(sidePanel);

  // Nested conversation-view (e.g., inline subagent panel) later in DOM order
  const nestedView = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const nestedBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const nestedShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running nested convo' });
  nestedBtn.appendChild(nestedShimmer);
  nestedView.appendChild(nestedBtn);
  dom.stepRows.appendChild(nestedView);

  // Prose paragraph containing a shimmer span (must never become dots host)
  const prose = dom.makeEl('div', { className: 'prose' });
  const proseP = dom.makeEl('p');
  const proseShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running prose example' });
  proseP.appendChild(proseShimmer);
  prose.appendChild(proseP);
  dom.stepRows.appendChild(prose);

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

    assert.equal(mainReadingBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(mainReadingBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'read');
    assert.equal(sideBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(sideBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'code');
    assert.equal(nestedBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(nestedBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'code');
    assert.equal(proseP.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 3);
    assert.equal(dom.activeRafCount(), 1, 'all active panes must share a single rAF loop');

    // Main reading row completes -> main unmounts independently while side-panel & nested keep animating
    mainReadingShimmer.classList.remove('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    assert.equal(mainReadingBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(sideBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(nestedBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);
    assert.equal(dom.activeRafCount(), 1);

    // Side-panel completes -> nested still stays mounted
    sideShimmer.classList.remove('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    assert.equal(sideBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(nestedBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 1);
    assert.equal(dom.activeRafCount(), 1);

    // Nested completes -> all unmounted, zero rAF, prose remains ignored
    nestedShimmer.classList.remove('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    assert.equal(nestedBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(proseP.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
    assert.equal(dom.activeRafCount(), 0);
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots unmounts instead of resuming rAF when shimmer ended while document was hidden', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  const thinkBtn = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' } });
  const thinkShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking for 4s' });
  thinkBtn.appendChild(thinkShimmer);
  dom.stepRows.appendChild(thinkBtn);

  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
  assert.ok(thinkBtn.querySelector('.ag-cs-working-dots'));
  assert.equal(dom.activeRafCount(), 1);

  // Hide document -> stops rAF loop
  dom.doc.hidden = true;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(dom.activeRafCount(), 0);

  // Shimmer ends while hidden
  thinkShimmer.classList.remove('animate-shimmer-text');

  // Document becomes visible again -> unmounts immediately and never restarts dots loop
  dom.doc.hidden = false;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(thinkBtn.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, false);
  dom.flushRaf(0);
  assert.equal(dom.activeRafCount(), 0);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('workingDots cleans up via MutationObserver when animate-shimmer-text is removed from a grandchild span', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  const thinkBtn = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' } });
  const mutedWrap = dom.makeEl('span', { className: 'text-muted-foreground' });
  const grandchildShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking for 4s' });
  mutedWrap.appendChild(grandchildShimmer);
  thinkBtn.appendChild(mutedWrap);
  dom.stepRows.appendChild(thinkBtn);

  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
  assert.ok(thinkBtn.querySelector('.ag-cs-working-dots'));
  assert.equal(thinkBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
  assert.equal(dom.activeRafCount(), 1);

  // Advance past observer throttle gap, strip class from grandchild, and emit MutationRecord
  dom.advanceTime(200);
  grandchildShimmer.classList.remove('animate-shimmer-text');
  dom.emitMutation([{ type: 'attributes', attributeName: 'class', target: grandchildShimmer }]);
  dom.flushTimers();
  dom.flushRaf(0);

  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(thinkBtn.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(dom.activeRafCount(), 0);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('cornerDotsCore classifier avoids filename false positives, prioritizes explicit compacting, and supports Cantonese', () => {
  const editActiveInfo = usageCore.analyzeActiveConversation({
    steps: [
      {
        status: 2,
        metadata: { toolCall: { name: 'edit_file' } },
        step: { case: 'generic', value: {} },
      },
    ],
  });
  const runActiveInfo = usageCore.analyzeActiveConversation({
    steps: [{ status: 2, step: { case: 'runCommand', value: {} } }],
  });

  // Real edit_file step must not be hijacked by filename containing "thinking"
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: editActiveInfo,
      shimmerText: 'Editing thinking.md',
      hostTestId: 'tool-group-collapsible',
    }),
    'write'
  );
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: editActiveInfo,
      shimmerText: '正在编辑 thinking.md',
      hostTestId: 'tool-group-collapsible',
    }),
    'write'
  );

  // Thinking trigger button still stays think regardless of text
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: editActiveInfo,
      shimmerText: 'Editing thinking.md',
      hostTestId: 'thinking-collapsible-trigger',
    }),
    'think'
  );

  // Text-only fallback matches leading action phrase, not trailing filenames
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing README.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Reading search.js' }), 'read');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing thinking.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing compacting.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Searching edit_file.js' }), 'search');

  // Cantonese action prefixes
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '改緊檔案' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '讀緊頁面' }), 'read');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '行緊指令' }), 'code');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '搵緊檔案' }), 'search');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '諗緊' }), 'think');

  // Explicit compacting overrides stale runCommand step, whereas generic "Working" does not
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: runActiveInfo,
      shimmerText: 'Compacting conversation',
      hostTestId: 'agent-loading',
    }),
    'default'
  );
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: runActiveInfo,
      shimmerText: '正在压缩上下文',
      hostTestId: 'agent-loading',
    }),
    'default'
  );
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({
      activeInfo: runActiveInfo,
      shimmerText: 'Working',
      hostTestId: 'agent-loading',
    }),
    'code'
  );

  // Non-English filename prefixes must not hijack classification or block JA/KO SOV verbs (P2-4)
  assert.equal(cornerDotsCore.classifyTextToDotState('搜索.ts'), null);
  assert.equal(cornerDotsCore.classifyTextToDotState('读取.json'), null);
  assert.equal(cornerDotsCore.classifyTextToDotState('压缩.zip'), null);
  assert.equal(cornerDotsCore.isExplicitCompactingText('压缩.zip'), false);
  assert.equal(cornerDotsCore.classifyTextToDotState('搜索.ts を編集中'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('検索中.ts を編集中'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('検索中.tsを編集中'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('思考中.ts を編集中'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('검색 중.ts 수정 중'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('test.ts を編集中'), 'write');
  assert.equal(cornerDotsCore.classifyTextToDotState('搜索 README.md'), 'search');
  assert.equal(cornerDotsCore.classifyTextToDotState('검색 중 package.json'), 'search');
  assert.equal(cornerDotsCore.classifyTextToDotState('读取README.md'), 'read');
  assert.equal(cornerDotsCore.classifyTextToDotState('已分析stream-steps.js#L350-500'), 'read');
  assert.equal(cornerDotsCore.classifyTextToDotState('正在编辑thinking.md'), 'write');
});

test('workingDots blocks prose shimmer inside [data-step-index], ignores CSS-hidden rows, and hides/restores leading native icon', async () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };
  const reads = [];
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      reads.push(cascadeId);
      return { trajectory: { steps: [{ status: 2, step: { case: 'runCommand', value: {} } }] } };
    },
  };
  dom.inputBox.setAttribute('data-cascade-id', 'p2-guard');
  dom.inputBox.__reactFiber$test = { dependencies: { firstContext: { memoizedValue: svc } } };

  // P2-1: prose shimmer nested inside a [data-step-index] .group.flex.items-center must NOT activate outer row
  const proseStep = dom.makeEl('div', { attrs: { 'data-step-index': '10' } });
  const proseRow = dom.makeEl('div', { className: 'group flex items-center' });
  const proseBox = dom.makeEl('div', { className: 'prose' });
  const proseShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running test' });
  proseBox.appendChild(proseShimmer);
  proseRow.appendChild(proseBox);
  proseStep.appendChild(proseRow);
  dom.stepRows.appendChild(proseStep);

  // P2-2: CSS-hidden status row (checkVisibility() === false) must NOT mount dots or trigger fetch
  const hiddenBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  hiddenBtn.checkVisibility = () => false;
  const hiddenShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Reading hidden.js' });
  hiddenShimmer.checkVisibility = () => false;
  hiddenBtn.appendChild(hiddenShimmer);
  dom.stepRows.appendChild(hiddenBtn);

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise(setImmediate);
    assert.equal(proseRow.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(hiddenBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
    assert.equal(dom.activeRafCount(), 0);
    assert.deepEqual(reads, []);

    // P2-3: [data-step-index] row with a leading native SVG icon marks ONLY the leading icon, leaves trailing chevron untouched, and restores on unmount
    const nativeStep = dom.makeEl('div', { attrs: { 'data-step-index': '11' } });
    const nativeRow = dom.makeEl('div', { className: 'group flex items-center' });
    const leadingSvg = dom.makeEl('svg', { className: 'native-leading' });
    const textWrap = dom.makeEl('div', { className: 'flex' });
    const liveShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running test' });
    const trailingChevron = dom.makeEl('svg', { className: 'trailing-chevron' });
    textWrap.appendChild(liveShimmer);
    nativeRow.appendChild(leadingSvg);
    nativeRow.appendChild(textWrap);
    nativeRow.appendChild(trailingChevron);
    nativeStep.appendChild(nativeRow);
    dom.stepRows.appendChild(nativeStep);

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await new Promise(setImmediate);
    assert.equal(nativeRow.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(leadingSvg.getAttribute('data-ag-cs-working-dots-native-icon'), '1');
    assert.equal(trailingChevron.getAttribute('data-ag-cs-working-dots-native-icon'), null);
    assert.deepEqual(reads, ['p2-guard']);

    // Once shimmer completes, leading native icon attribute is cleanly removed
    liveShimmer.classList.remove('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(nativeRow.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(leadingSvg.getAttribute('data-ag-cs-working-dots-native-icon'), null);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);

    // P2-3a: interactive leading <button><svg/></button> must NEVER be hidden
    const btnStep = dom.makeEl('div', { attrs: { 'data-step-index': '12' } });
    const btnRow = dom.makeEl('div', { className: 'group flex items-center' });
    const expandBtn = dom.makeEl('button', { attrs: { 'aria-label': 'Expand' } });
    expandBtn.appendChild(dom.makeEl('svg'));
    const btnShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running test' });
    btnRow.appendChild(expandBtn);
    btnRow.appendChild(btnShimmer);
    btnStep.appendChild(btnRow);
    dom.stepRows.appendChild(btnStep);
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(btnRow.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(expandBtn.getAttribute('data-ag-cs-working-dots-native-icon'), null);
    btnShimmer.classList.remove('animate-shimmer-text');

    // Interactive direct <svg role="button" tabindex="0"> must NEVER be hidden either
    const svgBtnStep = dom.makeEl('div', { attrs: { 'data-step-index': '12b' } });
    const svgBtnRow = dom.makeEl('div', { className: 'group flex items-center' });
    const interactiveSvg = dom.makeEl('svg', { attrs: { role: 'button', tabindex: '0' } });
    const svgBtnShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running test' });
    svgBtnRow.appendChild(interactiveSvg);
    svgBtnRow.appendChild(svgBtnShimmer);
    svgBtnStep.appendChild(svgBtnRow);
    dom.stepRows.appendChild(svgBtnStep);
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(svgBtnRow.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(interactiveSvg.getAttribute('data-ag-cs-working-dots-native-icon'), null);
    svgBtnShimmer.classList.remove('animate-shimmer-text');

    // P2-3b: leading <svg> nested inside a single non-interactive <div class="flex"> wrapper IS hidden & restored
    const nestedStep = dom.makeEl('div', { attrs: { 'data-step-index': '13' } });
    const nestedRow = dom.makeEl('div', { className: 'group flex items-center' });
    const innerFlex = dom.makeEl('div', { className: 'flex' });
    const nestedSvg = dom.makeEl('svg');
    const nestedShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running test' });
    innerFlex.appendChild(nestedSvg);
    innerFlex.appendChild(nestedShimmer);
    nestedRow.appendChild(innerFlex);
    nestedStep.appendChild(nestedRow);
    dom.stepRows.appendChild(nestedStep);
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(nestedRow.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(nestedSvg.getAttribute('data-ag-cs-working-dots-native-icon'), '1');
    nestedShimmer.classList.remove('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(nestedSvg.getAttribute('data-ag-cs-working-dots-native-icon'), null);
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots mounts on Side Question (side-panel-v2) while main conversation is idle, hands off smoothly, rejects non-conversation shimmers, and cleans up via MutationObserver', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  // Side-panel nested inside main stepRows containing an unrelated non-conversation shimmer
  const sidePanelNested = dom.makeEl('div', { attrs: { 'data-testid': 'side-panel-v2' } });
  const terminalTab = dom.makeEl('div', { className: 'terminal-tab' });
  const terminalShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running terminal build' });
  terminalTab.appendChild(terminalShimmer);
  sidePanelNested.appendChild(terminalTab);
  dom.stepRows.appendChild(sidePanelNested);

  // Standalone Side-Question pane without an inner conversation-view (direct step-rows & triggers)
  const sidePanelDirect = dom.makeEl('div', { attrs: { 'data-testid': 'side-panel-v2' } });
  const sideStepRows = dom.makeEl('div', { attrs: { 'data-step-rows': 'true' } });
  const sideThinkBtn = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' } });
  const sideThinkWrap = dom.makeEl('span', { className: 'text-muted-foreground' });
  const sideThinkShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking for 3s' });
  sideThinkWrap.appendChild(sideThinkShimmer);
  sideThinkBtn.appendChild(sideThinkWrap);
  sideStepRows.appendChild(sideThinkBtn);
  sidePanelDirect.appendChild(sideStepRows);
  dom.doc.body.appendChild(sidePanelDirect);

  // Separate Side-Question pane with an inner conversation-view
  const sidePanelWithView = dom.makeEl('div', { attrs: { 'data-testid': 'side-panel-v2' } });
  const sideInnerView = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const sideInnerBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const sideInnerShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Reading docs.md' });
  sideInnerBtn.appendChild(sideInnerShimmer);
  sideInnerView.appendChild(sideInnerBtn);
  sidePanelWithView.appendChild(sideInnerView);
  dom.doc.body.appendChild(sidePanelWithView);

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

    // Non-conversation bare shimmer inside side-panel-v2 must be ignored even when nested under main stepRows
    assert.equal(terminalTab.getAttribute('data-ag-cs-working-dots-host'), null);

    // Both Side-Question forms mount independently while main conversation is idle
    const directDots = sideThinkBtn.querySelector('.ag-cs-working-dots');
    assert.ok(directDots, 'side-panel-v2 without inner conversation-view should mount working dots');
    assert.equal(directDots.getAttribute('data-dot-state'), 'think');
    assert.equal(sideInnerBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'read');
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);
    assert.equal(dom.activeRafCount(), 1);
    assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, true);

    // Smooth host handoff inside direct side-panel-v2 reuses the exact same dots node
    sideThinkShimmer.classList.remove('animate-shimmer-text');
    const sideToolBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    const sideToolWrap = dom.makeEl('span', { className: 'text-muted-foreground' });
    const sideToolShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Searching files' });
    sideToolWrap.appendChild(sideToolShimmer);
    sideToolBtn.appendChild(sideToolWrap);
    sideStepRows.appendChild(sideToolBtn);

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    assert.equal(sideToolBtn.querySelector('.ag-cs-working-dots'), directDots);
    assert.equal(sideThinkBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(sideToolBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    for (let i = 0; i < 160; i += 1) {
      if (directDots.getAttribute('data-dot-state') === 'search') break;
      dom.flushRaf(20);
    }
    assert.equal(directDots.getAttribute('data-dot-state'), 'search');

    // MutationObserver cleanup when grandchild shimmer loses class in side-panel-v2
    dom.advanceTime(200);
    sideToolShimmer.classList.remove('animate-shimmer-text');
    sideInnerShimmer.classList.remove('animate-shimmer-text');
    dom.emitMutation([
      { type: 'attributes', attributeName: 'class', target: sideToolShimmer },
      { type: 'attributes', attributeName: 'class', target: sideInnerShimmer },
    ]);
    dom.flushTimers();
    dom.flushRaf(0);

    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
    assert.equal(sideToolBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(sideInnerBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(dom.activeRafCount(), 0);
    assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, false);
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots isolates trajectories across main, subagent/swarm (with and without composer), and nested side-panel while avoiding idle fetches', async () => {
  const dom = createWorkingDotsDom();
  const mainCid = '22222222-2222-2222-2222-222222222222';
  const subComposerCid = '33333333-3333-3333-3333-333333333333';
  const subReadOnlyCid = '44444444-4444-4444-4444-444444444444';
  const sideCid = '55555555-5555-5555-5555-555555555555';

  dom.convView.setAttribute('data-cascade-id', mainCid);

  const fetchedIds = [];
  const trajectories = {
    [mainCid]: {
      steps: [{ status: 2, metadata: { toolCall: { name: 'edit_file' } }, step: { case: 'replaceFileContent', value: {} } }],
    },
    [subComposerCid]: {
      steps: [{ status: 2, metadata: { toolCall: { name: 'grep_search' } }, step: { case: 'grepSearch', value: {} } }],
    },
    [subReadOnlyCid]: {
      steps: [{ status: 1, step: { case: 'thinking', value: {} } }],
    },
    [sideCid]: {
      steps: [{ status: 2, metadata: { toolCall: { name: 'read_file' } }, step: { case: 'viewFile', value: {} } }],
    },
  };
  const store = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId: mainCid } },
      trajectorySummaries: {
        summaries: {
          [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700000100, nanos: 0 } },
          [subComposerCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700000200, nanos: 0 } },
          [subReadOnlyCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700000300, nanos: 0 } },
          [sideCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700000400, nanos: 0 } },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fetchedIds.push(cascadeId);
      return { cascadeId, trajectory: trajectories[cascadeId] || { steps: [] } };
    },
  };
  dom.convView.__reactFiber$test = {
    memoizedProps: { store },
    dependencies: { firstContext: { memoizedValue: svc, next: null } },
    return: null,
  };

  // Subagent / Swarm worker 1: has its own composer card
  const subTabWithComposer = dom.makeEl('div', {
    attrs: { 'data-testid': 'subagent-tab-conversation', 'data-cascade-id': subComposerCid },
  });
  const subComposerBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const subComposerCard = dom.makeEl('div', { className: 'surface-composer-card' });
  subComposerBox.appendChild(subComposerCard);
  const subComposerBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const subComposerShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  subComposerBtn.appendChild(subComposerShimmer);
  subTabWithComposer.appendChild(subComposerBtn);
  subTabWithComposer.appendChild(subComposerBox);
  dom.doc.body.appendChild(subTabWithComposer);

  // Subagent / Swarm worker 2: read-only tab without composer card, cascadeId via fiber
  const subTabReadOnly = dom.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
  subTabReadOnly.__reactFiber$test = { memoizedProps: { childConversationId: subReadOnlyCid }, return: null };
  const subReadOnlyBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const subReadOnlyShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  subReadOnlyBtn.appendChild(subReadOnlyShimmer);
  subTabReadOnly.appendChild(subReadOnlyBtn);
  dom.doc.body.appendChild(subTabReadOnly);

  // Side-Question nested inside main convView without inner conversation-view, carrying its own cascadeId & composer
  const nestedSidePanel = dom.makeEl('div', {
    attrs: { 'data-testid': 'side-panel-v2', 'data-cascade-id': sideCid },
  });
  const sideBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const sideCard = dom.makeEl('div', { className: 'surface-composer-card' });
  sideBox.appendChild(sideCard);
  const sideBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const sideShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  sideBtn.appendChild(sideShimmer);
  nestedSidePanel.appendChild(sideBtn);
  nestedSidePanel.appendChild(sideBox);
  dom.stepRows.appendChild(nestedSidePanel);

  // Secondary pane whose fiber leaks mainCid must NOT adopt mainCid's edit_file state
  const leakedSubTab = dom.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
  leakedSubTab.__reactFiber$test = { memoizedProps: { cascadeId: mainCid }, return: null };
  const leakedBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const leakedShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  leakedBtn.appendChild(leakedShimmer);
  leakedSubTab.appendChild(leakedBtn);
  dom.doc.body.appendChild(leakedSubTab);

  // Initially hide all shimmers to verify zero idle trajectory fetches when HUD and Clawd are off
  for (const s of [subComposerShimmer, subReadOnlyShimmer, sideShimmer, leakedShimmer]) {
    s.classList.remove('animate-shimmer-text');
  }

  const flushMicrotasks = () => new Promise(setImmediate);

  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    usageStatsEnabled: false,
    mascot: 'off',
    workingDots: true,
    homeLayout: 'off',
  };

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await flushMicrotasks();
    assert.deepEqual(fetchedIds, [], 'idle secondary panes must not trigger trajectory fetches');

    // Now activate main and all 4 secondary shimmers concurrently
    const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    const mainShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
    mainBtn.appendChild(mainShimmer);
    dom.stepRows.appendChild(mainBtn);
    for (const s of [subComposerShimmer, subReadOnlyShimmer, sideShimmer, leakedShimmer]) {
      s.classList.add('animate-shimmer-text');
    }

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    await flushMicrotasks();

    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 5);
    assert.equal(dom.activeRafCount(), 1);
    assert.deepEqual(
      fetchedIds.slice().sort(),
      [mainCid, subComposerCid, subReadOnlyCid, sideCid].sort(),
      'each distinct active scope should fetch its own cascadeId once'
    );

    const mainDots = mainBtn.querySelector('.ag-cs-working-dots');
    const subCompDots = subComposerBtn.querySelector('.ag-cs-working-dots');
    const subRoDots = subReadOnlyBtn.querySelector('.ag-cs-working-dots');
    const sideDots = sideBtn.querySelector('.ag-cs-working-dots');
    const leakedDots = leakedBtn.querySelector('.ag-cs-working-dots');

    // Advance through seam -> hub -> target states
    for (let i = 0; i < 200; i += 1) {
      dom.flushRaf(25);
    }

    assert.equal(mainDots.getAttribute('data-dot-state'), 'write');
    assert.equal(subCompDots.getAttribute('data-dot-state'), 'search');
    assert.equal(subRoDots.getAttribute('data-dot-state'), 'think');
    assert.equal(sideDots.getAttribute('data-dot-state'), 'read');
    assert.equal(leakedDots.getAttribute('data-dot-state'), 'default', 'leaked mainCid must stay isolated from secondary pane');
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots multi-pane visibility pause/resume, workingDots toggle off, and REMOVE_EXPRESSION full teardown', () => {
  const dom = createWorkingDotsDom();
  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    workingDots: true,
    mascot: 'off',
    usageStatsEnabled: false,
    homeLayout: 'off',
  };

  const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const mainShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Reading a.js' });
  mainBtn.appendChild(mainShimmer);
  dom.stepRows.appendChild(mainBtn);

  const subTab = dom.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
  const subBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const subShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Searching b.js' });
  subBtn.appendChild(subShimmer);
  subTab.appendChild(subBtn);
  dom.doc.body.appendChild(subTab);

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);
    assert.equal(dom.activeRafCount(), 1);

    // Hide document -> pauses shared rAF
    dom.doc.hidden = true;
    dom.doc.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(dom.activeRafCount(), 0);

    // Main finishes while hidden, subagent remains active
    mainShimmer.classList.remove('animate-shimmer-text');
    dom.doc.hidden = false;
    dom.doc.dispatchEvent({ type: 'visibilitychange' });
    dom.flushRaf(0);
    assert.equal(mainBtn.getAttribute('data-ag-cs-working-dots-host'), null);
    assert.equal(subBtn.getAttribute('data-ag-cs-working-dots-host'), '1');
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 1);
    assert.equal(dom.activeRafCount(), 1);

    // Restore main too, then toggle workingDots off
    mainShimmer.classList.add('animate-shimmer-text');
    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);

    dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
    dom.flushRaf(0);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
    assert.equal(dom.doc.querySelectorAll('[data-ag-cs-working-dots-host]').length, 0);
    assert.equal(dom.activeRafCount(), 0);
    assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, false);

    // Re-enable and verify full REMOVE_EXPRESSION teardown across all panes
    dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: true });
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
    assert.equal(dom.doc.querySelectorAll('[data-ag-cs-working-dots-host]').length, 0);
    assert.equal(dom.doc.querySelectorAll('[data-ag-cs-working-dots-native-icon]').length, 0);
    assert.equal(dom.html.getAttribute('data-ag-cs-working-dots'), null);
    assert.equal(dom.activeRafCount(), 0);
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

function createSideQuestionFixture() {
  const dom = createWorkingDotsDom();
  const mainCid = '66666666-6666-6666-6666-666666666666';
  const sideCid = '77777777-7777-7777-7777-777777777777';
  const swarmCid = '88888888-8888-8888-8888-888888888888';

  dom.convView.setAttribute('data-cascade-id', mainCid);

  const fetchedIds = [];
  const trajectories = {
    [mainCid]: {
      steps: [{ status: 2, metadata: { toolCall: { name: 'edit_file' } }, step: { case: 'replaceFileContent', value: {} } }],
    },
    [sideCid]: {
      steps: [{ status: 1, step: { case: 'thinking', value: {} } }],
    },
    [swarmCid]: {
      steps: [{ status: 2, metadata: { toolCall: { name: 'run_command' } }, step: { case: 'runCommand', value: {} } }],
    },
  };
  const store = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId: mainCid } },
      trajectorySummaries: {
        summaries: {
          [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001100, nanos: 0 } },
          [sideCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001200, nanos: 0 } },
          [swarmCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001300, nanos: 0 } },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const svc = {
    async getCascadeTrajectory({ cascadeId }) {
      fetchedIds.push(cascadeId);
      return { cascadeId, trajectory: trajectories[cascadeId] || { steps: [] } };
    },
  };
  dom.convView.__reactFiber$test = {
    memoizedProps: { store },
    dependencies: { firstContext: { memoizedValue: svc, next: null } },
    return: null,
  };

  // Exact live Antigravity Side Question DOM under [data-aux-pane-open="true"]
  const auxPane = dom.makeEl('div', { attrs: { 'data-aux-pane-open': 'true' } });
  const sqContent = dom.makeEl('div', { attrs: { 'data-testid': 'side-question-tab-content' } });
  const sqInner = dom.makeEl('div', { className: 'relative flex flex-col h-full' });
  const sqConvo = dom.makeEl('div', {
    attrs: { 'data-testid': 'side-question-tab-conversation', 'data-cascade-id': sideCid },
  });
  const sqViewport = dom.makeEl('div', { attrs: { 'data-testid': 'autoscroll-viewport' } });
  const sqResp = dom.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });
  const sqLoading = dom.makeEl('div', { attrs: { 'data-testid': 'agent-loading' }, text: 'Working' });
  sqResp.appendChild(sqLoading);
  sqViewport.appendChild(sqResp);
  sqConvo.appendChild(sqViewport);

  const sqComposerWrap = dom.makeEl('div', { attrs: { 'data-testid': 'side-question-tab-composer' } });
  const sqInputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const sqCard = dom.makeEl('div', { className: 'surface-composer-card' });
  // Composer fiber carries mainCid in an outer context alongside the side pane
  sqInputBox.__reactFiber$test = {
    dependencies: { firstContext: { memoizedValue: { cascadeId: mainCid }, next: null } },
    return: null,
  };
  sqInputBox.appendChild(sqCard);
  sqComposerWrap.appendChild(sqInputBox);
  sqInner.appendChild(sqConvo);
  sqInner.appendChild(sqComposerWrap);
  sqContent.appendChild(sqInner);
  auxPane.appendChild(sqContent);

  // Generic [data-cascade-id] Swarm worker pane without known testids
  const swarmPane = dom.makeEl('div', { attrs: { 'data-cascade-id': swarmCid } });
  const swarmBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const swarmShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' });
  swarmBtn.appendChild(swarmShimmer);
  const swarmInputBox = dom.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const swarmCard = dom.makeEl('div', { className: 'surface-composer-card' });
  swarmInputBox.appendChild(swarmCard);
  swarmPane.appendChild(swarmBtn);
  swarmPane.appendChild(swarmInputBox);
  auxPane.appendChild(swarmPane);

  dom.doc.body.appendChild(auxPane);

  const cfg = {
    ...cdp.DEFAULT_CONFIG,
    usageStatsEnabled: false,
    mascot: 'off',
    workingDots: true,
    homeLayout: 'off',
  };

  return {
    dom, cfg, fetchedIds, mainCid, sideCid, swarmCid,
    auxPane, sqContent, sqConvo, sqInputBox, sqCard, sqLoading, sqResp,
    swarmPane, swarmBtn, trajectories, store, svc,
  };
}

test('workingDots mounts on live Antigravity Side Question DOM (side-question-tab-content/conversation/composer) and generic [data-cascade-id] Swarm worker pane', async () => {
  const { dom, cfg, fetchedIds, mainCid, sideCid, swarmCid, sqLoading, swarmBtn, sqResp, trajectories, store } =
    createSideQuestionFixture();

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    dom.flushRaf(0);
    await new Promise(setImmediate);

    assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 2);
    assert.equal(dom.activeRafCount(), 1);
    assert.deepEqual(
      fetchedIds.slice().sort(),
      [sideCid, swarmCid].sort(),
      'idle main conversation must not fetch; side-question and swarm worker must fetch their own cascadeIds'
    );

    const sqDots = sqLoading.querySelector('.ag-cs-working-dots');
    const swarmDots = swarmBtn.querySelector('.ag-cs-working-dots');
    assert.ok(sqDots, 'working dots must mount on live Side Question agent-loading');
    assert.ok(swarmDots, 'working dots must mount on generic [data-cascade-id] Swarm worker pane');

    for (let i = 0; i < 200; i += 1) {
      dom.flushRaf(25);
    }
    assert.equal(sqDots.getAttribute('data-dot-state'), 'think');
    assert.equal(swarmDots.getAttribute('data-dot-state'), 'code');

    // Handoff inside side-question-tab-conversation: agent-loading -> thinking-collapsible-trigger -> tool-group-collapsible
    sqLoading.remove();
    const sqThinkBtn = dom.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' } });
    const sqThinkShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking for 3s' });
    sqThinkBtn.appendChild(sqThinkShimmer);
    sqResp.appendChild(sqThinkBtn);

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    assert.equal(sqThinkBtn.querySelector('.ag-cs-working-dots'), sqDots, 'should reuse dots wrapper on thinking row');

    sqThinkShimmer.classList.remove('animate-shimmer-text');
    const sqToolBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    const sqToolShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Searching files' });
    sqToolBtn.appendChild(sqToolShimmer);
    sqResp.appendChild(sqToolBtn);

    // Override trajectory step to grep_search so activeInfo matches search too
    trajectories[sideCid] = {
      steps: [{ status: 2, metadata: { toolCall: { name: 'grep_search' } }, step: { case: 'grepSearch', value: {} } }],
    };
    store.getState = () => ({
      conversation: { convoState: { type: 'active', cascadeId: mainCid } },
      trajectorySummaries: {
        summaries: {
          [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001100, nanos: 0 } },
          [sideCid]: { stepCount: 3, status: 2, lastModifiedTime: { seconds: 1700001205, nanos: 0 } },
          [swarmCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001300, nanos: 0 } },
        },
      },
    });

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    dom.flushRaf(0);
    await new Promise(setImmediate);
    assert.equal(sqToolBtn.querySelector('.ag-cs-working-dots'), sqDots, 'should reuse dots wrapper on tool-group row');
    for (let i = 0; i < 200; i += 1) {
      dom.flushRaf(25);
    }
    assert.equal(sqDots.getAttribute('data-dot-state'), 'search');
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots keeps side-question local ID when main conversation-view hides (warm and cold start)', async () => {
  // Cold start: main view hidden from the beginning
  {
    const { dom, cfg, fetchedIds, sideCid, sqLoading, swarmPane } = createSideQuestionFixture();
    swarmPane.remove();
    dom.convView.setAttribute('hidden', '');
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.deepEqual(fetchedIds, [sideCid]);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
      assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'think');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }

  // Warm transition: both running (main=write, side=think), then main view hides -> side stays think
  {
    const { dom, cfg, sqLoading, swarmPane } = createSideQuestionFixture();
    swarmPane.remove();
    const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    mainBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    dom.stepRows.appendChild(mainBtn);
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
      assert.equal(mainBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'write');
      assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'think');

      dom.convView.setAttribute('hidden', '');
      dom.emitMutation([{ type: 'attributes', attributeName: 'hidden', target: dom.convView }]);
      dom.flushTimers();
      await new Promise(setImmediate);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
      assert.equal(mainBtn.querySelector('.ag-cs-working-dots'), null);
      assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'think');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }
});

test('a side-question HUD before the main card cannot invalidate the main request with workingDots off', async () => {
  const { dom, cfg, fetchedIds, mainCid, sideCid, sqCard, swarmPane } = createSideQuestionFixture();
  swarmPane.remove();
  sqCard.appendChild(dom.makeEl('div', { className: 'agy-composer-footer' }));
  dom.doc.body.appendChild(dom.convView); // Side composer is first in DOM order.
  try {
    vm.runInNewContext(cdp.buildInjectExpression({ ...cfg, usageStatsEnabled: true, workingDots: false }), dom.sandbox);
    await new Promise(setImmediate);
    assert.equal(dom.card._agCsLastData?.totalSteps, 1);
    assert.equal(dom.card._agCsLastData?.cascadeId, mainCid);
    assert.equal(sqCard._agCsLastData?.cascadeId, sideCid);
    assert.deepEqual(fetchedIds.slice().sort(), [mainCid, sideCid].sort());
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots off skips secondary Fiber scans, tolerates throwing providers, and ignores side-pane characterData', async () => {
  const { dom, cfg, mainCid, sqConvo, sqInputBox, sqLoading, sqResp, swarmPane } = createSideQuestionFixture();
  swarmPane.remove();
  sqConvo.removeAttribute('data-cascade-id');
  sqLoading.remove();

  let fiberReads = 0;
  for (let i = 0; i < 12; i += 1) {
    const r = dom.makeEl('div', { attrs: { 'data-testid': 'agent-response' }, text: `history ${i}` });
    Object.defineProperty(r, '__reactFiber$test', {
      enumerable: true,
      get() {
        fiberReads += 1;
        return {
          memoizedProps: {
            cascadeId: mainCid,
            agentStateProvider: {
              getState() {
                throw new Error('disposed');
              },
            },
          },
          return: null,
        };
      },
    });
    sqConvo.appendChild(r);
  }
  sqInputBox.__reactFiber$test = {
    memoizedProps: {
      cascadeId: mainCid,
      agentStateProvider: {
        getState() {
          throw new Error('disposed');
        },
      },
    },
    return: null,
  };

  const offCfg = { ...cfg, usageStatsEnabled: false, mascot: 'off', workingDots: false };
  try {
    vm.runInNewContext(cdp.buildInjectExpression(offCfg), dom.sandbox);
    await new Promise(setImmediate);
    // Reset after one-time ensureHooks() anchor discovery; subsequent syncs with workingDots:false
    // must perform zero secondary response Fiber scans.
    fiberReads = 0;
    for (let i = 0; i < 4; i += 1) {
      dom.sandbox.__agClaudeStudio.refreshConfig(offCfg);
    }
    assert.equal(fiberReads, 0, 'workingDots:false must perform zero secondary response Fiber scans');

    // Side-pane characterData must be ignored when workingDots is off
    dom.flushTimers();
    const prevTimers = [];
    const origSetTimeout = dom.sandbox.setTimeout;
    dom.sandbox.setTimeout = (fn, ms) => {
      prevTimers.push(ms);
      return origSetTimeout(fn, ms);
    };
    dom.emitMutation([{ type: 'characterData', target: sqResp }]);
    dom.sandbox.setTimeout = origSetTimeout;
    assert.equal(prevTimers.length, 0, 'ordinary side-pane characterData must not wake sync when workingDots is off');

    // Even with workingDots enabled, throwing agentStateProvider.getState() must not break sync
    const onCfg = { ...cfg, workingDots: true };
    dom.sandbox.__agClaudeStudio.refreshConfig(onCfg);
    assert.equal(fiberReads, 0, 'workingDots:true with zero visible running rows must still skip idle Fiber scans');
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots resolves childConversationId alongside mainCid on same or ancestor Fiber and keeps primary exclusion during async check', async () => {
  for (const mode of ['same-props', 'ancestor-fiber']) {
    const { dom, cfg, fetchedIds, mainCid, sideCid, sqConvo, sqInputBox, sqLoading, swarmPane, sqContent } =
      createSideQuestionFixture();
    swarmPane.remove();
    sqConvo.removeAttribute('data-cascade-id');
    sqInputBox.remove(); // Frameless read-only subagent/side pane

    if (mode === 'same-props') {
      sqLoading.__reactFiber$test = {
        memoizedProps: {
          cascadeId: mainCid,
          childConversationId: sideCid,
          agentStateProvider: {
            getState() {
              throw new Error('disposed');
            },
          },
        },
        return: null,
      };
    } else {
      sqLoading.__reactFiber$test = {
        memoizedProps: { cascadeId: mainCid },
        return: {
          memoizedProps: { childConversationId: sideCid },
          return: null,
        },
      };
    }

    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.deepEqual(fetchedIds, [sideCid], `${mode}: must resolve and fetch childConversationId`);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
      assert.equal(
        sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'),
        'think',
        `${mode}: async validation must keep primary-ID exclusion and render think`
      );
      assert.ok(sqContent.isConnected);
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }
});

test('workingDots clears stale slot binding and degrades to live text when a reused frameless pane loses its local ID', async () => {
  const { dom, cfg, fetchedIds, mainCid, sideCid, sqConvo, sqInputBox, sqLoading, sqResp, swarmPane, store } =
    createSideQuestionFixture();
  swarmPane.remove();
  sqInputBox.remove(); // Frameless pane

  let sideStepCount = 2;
  store.getState = () => ({
    conversation: { convoState: { type: 'active', cascadeId: mainCid } },
    trajectorySummaries: {
      summaries: {
        [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001100, nanos: 0 } },
        [sideCid]: { stepCount: sideStepCount, status: 2, lastModifiedTime: { seconds: 1700001200 + sideStepCount, nanos: 0 } },
      },
    },
  });

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise(setImmediate);
    for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
    assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'think');
    const fetchesBeforeLoss = fetchedIds.length;

    // Host reuses the frameless pane without a local ID and switches status text to Reading package.json
    sqConvo.removeAttribute('data-cascade-id');
    sqLoading.remove();
    const readBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    readBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Reading package.json' }));
    sqResp.appendChild(readBtn);
    sideStepCount = 3;

    dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await new Promise(setImmediate);
    for (let i = 0; i < 200; i += 1) dom.flushRaf(25);

    assert.equal(fetchedIds.length, fetchesBeforeLoss, 'must not re-fetch stale cascadeId after local ID is lost');
    assert.equal(readBtn.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'read');
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('workingDots deduplicates child trajectory fetches when parentConversationId links child to main conversation', async () => {
  const { dom, cfg, fetchedIds, mainCid, sideCid, swarmCid, store } = createSideQuestionFixture();
  const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  mainBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
  dom.stepRows.appendChild(mainBtn);

  store.getState = () => ({
    conversation: { convoState: { type: 'active', cascadeId: mainCid } },
    trajectorySummaries: {
      summaries: {
        [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700001100, nanos: 0 } },
        [sideCid]: {
          stepCount: 2,
          status: 2,
          lastModifiedTime: { seconds: 1700001200, nanos: 0 },
          trajectoryMetadata: { parentConversationId: mainCid },
        },
        [swarmCid]: {
          stepCount: 2,
          status: 2,
          lastModifiedTime: { seconds: 1700001300, nanos: 0 },
          trajectoryMetadata: { parentConversationId: mainCid },
        },
      },
    },
  });

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    const countOf = (id) => fetchedIds.filter((x) => x === id).length;
    assert.equal(countOf(mainCid), 1);
    assert.equal(countOf(sideCid), 1, 'child sideCid must not be double-fetched by parent aggregation and dot backfill');
    assert.equal(countOf(swarmCid), 1, 'child swarmCid must not be double-fetched by parent aggregation and dot backfill');
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('toggling workingDots off cancels queued dot-only local RPCs and disposes dot-only cloud listeners', async () => {
  // 1) 4 frameless local panes: 2 in-flight, 2 queued -> toggle off -> 0 queued RPCs fire
  {
    const dom = createWorkingDotsDom();
    const mainCid = '11111111-1111-1111-1111-111111111111';
    dom.convView.setAttribute('data-cascade-id', mainCid);
    const workerIds = [
      '22222222-2222-2222-2222-222222222221',
      '22222222-2222-2222-2222-222222222222',
      '22222222-2222-2222-2222-222222222223',
      '22222222-2222-2222-2222-222222222224',
    ];
    const summaries = { [mainCid]: { stepCount: 1, status: 1, lastModifiedTime: { seconds: 1700001000, nanos: 0 } } };
    for (const id of workerIds) {
      summaries[id] = { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700001000, nanos: 0 } };
      const pane = dom.makeEl('div', { attrs: { 'data-cascade-id': id } });
      const btn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
      btn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
      pane.appendChild(btn);
      dom.doc.body.appendChild(pane);
    }
    const fetchedIds = [];
    const resolvers = [];
    const store = {
      getState: () => ({
        conversation: { convoState: { type: 'active', cascadeId: mainCid } },
        trajectorySummaries: { summaries },
      }),
      subscribe: () => () => {},
    };
    const svc = {
      getCascadeTrajectory({ cascadeId }) {
        fetchedIds.push(cascadeId);
        return new Promise((resolve) => resolvers.push(() => resolve({ cascadeId, trajectory: { steps: [] } })));
      },
    };
    dom.convView.__reactFiber$test = {
      memoizedProps: { store },
      dependencies: { firstContext: { memoizedValue: svc, next: null } },
      return: null,
    };
    const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.equal(fetchedIds.length, 2, 'only 2 concurrent local reads should be in flight');

      dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
      assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);

      for (const r of resolvers) r();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      assert.equal(fetchedIds.length, 2, 'queued dot-only RPCs must not fire after workingDots turns off');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }

  // 2) Frameless cloud pane registers dot-only provider listener -> toggle off disposes it while keeping shared HUD listener
  {
    const dom = createWorkingDotsDom();
    const mainCid = '33333333-3333-3333-3333-333333333331';
    const cloudSubCid = '33333333-3333-3333-3333-333333333332';
    dom.convView.setAttribute('data-cascade-id', mainCid);

    let subListeners = 0;
    const subProvider = {
      getState: () => ({
        conversationId: cloudSubCid,
        status: 2,
        fullyIdle: false,
        trajectorySlice: { stepsInSlice: [{ status: 1, step: { case: 'thinking', value: {} } }] },
      }),
      onDidChange() {
        subListeners += 1;
        return {
          dispose() {
            subListeners -= 1;
          },
        };
      },
    };
    const subPane = dom.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-content', 'data-cascade-id': cloudSubCid } });
    const subBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    subBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    subPane.appendChild(subBtn);
    subPane.__reactFiber$test = {
      dependencies: { firstContext: { memoizedValue: { agentStateProvider: subProvider }, next: null } },
      return: null,
    };
    dom.doc.body.appendChild(subPane);

    const store = {
      getState: () => ({
        conversation: { convoState: { type: 'active', cascadeId: mainCid } },
        trajectorySummaries: {
          summaries: {
            [mainCid]: { stepCount: 1, status: 1, lastModifiedTime: { seconds: 1700001000, nanos: 0 } },
            [cloudSubCid]: { stepCount: 1, status: 2, cloud: true, lastModifiedTime: { seconds: 1700001000, nanos: 0 } },
          },
        },
      }),
      subscribe: () => () => {},
    };
    dom.convView.__reactFiber$test = {
      memoizedProps: { store },
      dependencies: { firstContext: { memoizedValue: {}, next: null } },
      return: null,
    };

    const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.equal(subListeners, 1);

      dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
      assert.equal(subListeners, 0, 'dot-only cloud provider listener must be disposed when workingDots turns off');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }
});

test('workingDots excludes sidebar [data-cascade-id] rows, isolates nested Swarm workers in side-panel-v2, and observes standalone pane attrs', async () => {
  const { dom, cfg, fetchedIds, sideCid, swarmCid, sqConvo, sqContent, sqLoading, swarmPane } =
    createSideQuestionFixture();
  swarmPane.remove();

  // Left sidebar row carrying [data-cascade-id] and a shimmer label must NEVER mount dots or fetch
  const sidebarCid = '99999999-9999-9999-9999-999999999999';
  const sidebarRow = dom.makeEl('div', {
    attrs: { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': sidebarCid },
  });
  sidebarRow.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Generating title' }));
  dom.doc.body.appendChild(sidebarRow);

  // Two generic [data-cascade-id] Swarm workers nested inside one side-panel-v2
  const sidePanel = dom.makeEl('div', { attrs: { 'data-testid': 'side-panel-v2' } });
  const workerA = dom.makeEl('div', { attrs: { 'data-cascade-id': swarmCid } });
  const btnA = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  btnA.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
  workerA.appendChild(btnA);

  const workerBCid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const workerB = dom.makeEl('div', { attrs: { 'data-cascade-id': workerBCid } });
  const btnB = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  btnB.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking for 2s' }));
  workerB.appendChild(btnB);

  sidePanel.appendChild(workerA);
  sidePanel.appendChild(workerB);
  dom.doc.body.appendChild(sidePanel);

  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise(setImmediate);
    for (let i = 0; i < 200; i += 1) dom.flushRaf(25);

    assert.equal(sidebarRow.querySelector('.ag-cs-working-dots'), null, 'sidebar row must never mount workingDots');
    assert.equal(fetchedIds.includes(sidebarCid), false, 'sidebar row must never trigger trajectory fetch');
    assert.ok(btnA.querySelector('.ag-cs-working-dots'), 'nested Swarm worker A inside side-panel-v2 must mount dots');
    assert.ok(btnB.querySelector('.ag-cs-working-dots'), 'nested Swarm worker B inside side-panel-v2 must mount dots');
    assert.equal(btnA.querySelector('.ag-cs-working-dots').getAttribute('data-dot-state'), 'code');
    assert.equal(btnB.querySelector('.ag-cs-working-dots').getAttribute('data-dot-state'), 'think');

    // Standalone side-question attribute mutations (data-cascade-id & aria-hidden) wake observer immediately
    sqConvo.setAttribute('data-cascade-id', swarmCid);
    dom.emitMutation([{ type: 'attributes', attributeName: 'data-cascade-id', target: sqConvo }]);
    dom.flushTimers();
    await new Promise(setImmediate);
    for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
    assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'code');

    sqContent.setAttribute('aria-hidden', 'true');
    dom.emitMutation([{ type: 'attributes', attributeName: 'aria-hidden', target: sqContent }]);
    dom.flushTimers();
    dom.flushRaf(0);
    assert.equal(
      Boolean(sqLoading.querySelector('.ag-cs-working-dots')),
      false,
      'aria-hidden on standalone side-question must unmount dots'
    );
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('parent/child trajectory dedup never deadlocks childReads when active children also aggregate grandchildren', async () => {
  const dom = createWorkingDotsDom();
  const mainCid = '55555555-0000-0000-0000-000000000001';
  const childA = '55555555-0000-0000-0000-000000000002';
  const childB = '55555555-0000-0000-0000-000000000003';
  const grandA = '55555555-0000-0000-0000-000000000004';
  const grandB = '55555555-0000-0000-0000-000000000005';
  dom.convView.setAttribute('data-cascade-id', mainCid);

  const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  mainBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
  dom.stepRows.appendChild(mainBtn);

  for (const cid of [childA, childB]) {
    const pane = dom.makeEl('div', { attrs: { 'data-cascade-id': cid } });
    const btn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    btn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    pane.appendChild(btn);
    dom.doc.body.appendChild(pane);
  }

  const fetched = [];
  const childBlockers = [];
  const store = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId: mainCid } },
      trajectorySummaries: {
        summaries: {
          [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700002000, nanos: 0 } },
          [childA]: {
            stepCount: 2,
            status: 2,
            lastModifiedTime: { seconds: 1700002001, nanos: 0 },
            trajectoryMetadata: { parentConversationId: mainCid },
          },
          [childB]: {
            stepCount: 2,
            status: 2,
            lastModifiedTime: { seconds: 1700002002, nanos: 0 },
            trajectoryMetadata: { parentConversationId: mainCid },
          },
          [grandA]: {
            stepCount: 1,
            status: 2,
            lastModifiedTime: { seconds: 1700002003, nanos: 0 },
            trajectoryMetadata: { parentConversationId: childA },
          },
          [grandB]: {
            stepCount: 1,
            status: 2,
            lastModifiedTime: { seconds: 1700002004, nanos: 0 },
            trajectoryMetadata: { parentConversationId: childB },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const svc = {
    getCascadeTrajectory({ cascadeId }) {
      fetched.push(cascadeId);
      if (cascadeId === childA || cascadeId === childB) {
        return new Promise((resolve) =>
          childBlockers.push(() =>
            resolve({ cascadeId, trajectory: { steps: [{ status: 1, step: { case: 'thinking', value: {} } }] } })
          )
        );
      }
      return Promise.resolve({
        cascadeId,
        trajectory: { steps: [{ status: 2, metadata: { toolCall: { name: 'run_command' } }, step: { case: 'runCommand', value: {} } }] },
      });
    },
  };
  dom.convView.__reactFiber$test = {
    memoizedProps: { store },
    dependencies: { firstContext: { memoizedValue: svc, next: null } },
    return: null,
  };

  const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
  try {
    vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.equal(childBlockers.length, 2, 'both child RPCs should be in flight');
    for (const release of childBlockers) release();
    for (let i = 0; i < 6; i += 1) await new Promise(setImmediate);
    assert.ok(fetched.includes(grandA), 'grandchild A must complete without childReads semaphore deadlock');
    assert.ok(fetched.includes(grandB), 'grandchild B must complete without childReads semaphore deadlock');
    assert.equal(fetched.filter((id) => id === childA).length, 1);
    assert.equal(fetched.filter((id) => id === childB).length, 1);
  } finally {
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
  }
});

test('hidden main view with disposed input provider, throwing trajectory getter, late cloud discovery, and queued descendant cancel', async () => {
  // 1) Hidden main view + disposed input provider does not abort sync; throwing trajectory getter is never touched on early childConversationId match
  {
    const { dom, cfg, fetchedIds, mainCid, sideCid, sqInputBox, sqLoading, swarmPane } = createSideQuestionFixture();
    swarmPane.remove();
    dom.convView.setAttribute('hidden', '');
    let trajectoryGetterCalls = 0;
    const hostileProps = {
      childConversationId: sideCid,
      cascadeId: mainCid,
      agentStateProvider: {
        getState() {
          throw new Error('disposed');
        },
      },
    };
    Object.defineProperty(hostileProps, 'trajectory', {
      enumerable: true,
      get() {
        trajectoryGetterCalls += 1;
        throw new Error('stale trajectory getter');
      },
    });
    sqInputBox.__reactFiber$test = { memoizedProps: hostileProps, return: null };

    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.deepEqual(fetchedIds, [sideCid]);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);
      assert.equal(sqLoading.querySelector('.ag-cs-working-dots')?.getAttribute('data-dot-state'), 'think');
      assert.equal(trajectoryGetterCalls, 0, 'lazy Fiber candidate evaluation must not invoke throwing trajectory getter');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }

  // 2) Late unknown-cloud discovery rejection after workingDots turns off must not recreate a dot-only listener
  {
    const dom = createWorkingDotsDom();
    const mainCid = '44444444-0000-0000-0000-000000000001';
    const subCid = '44444444-0000-0000-0000-000000000002';
    dom.convView.setAttribute('data-cascade-id', mainCid);

    let listeners = 0;
    let rejectRpc = null;
    const subProvider = {
      getState: () => ({ conversationId: subCid, status: 2, fullyIdle: false, trajectorySlice: { stepsInSlice: [] } }),
      onDidChange() {
        listeners += 1;
        return {
          dispose() {
            listeners -= 1;
          },
        };
      },
    };
    const subPane = dom.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-content', 'data-cascade-id': subCid } });
    const subBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    subBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    subPane.appendChild(subBtn);
    subPane.__reactFiber$test = {
      dependencies: { firstContext: { memoizedValue: { agentStateProvider: subProvider }, next: null } },
      return: null,
    };
    dom.doc.body.appendChild(subPane);

    const store = {
      getState: () => ({
        conversation: { convoState: { type: 'active', cascadeId: mainCid } },
        trajectorySummaries: {
          summaries: {
            [mainCid]: { stepCount: 1, status: 1, lastModifiedTime: { seconds: 1700003000, nanos: 0 } },
            [subCid]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700003001, nanos: 0 } },
          },
        },
      }),
      subscribe: () => () => {},
    };
    const svc = {
      getCascadeTrajectory() {
        return new Promise((_, reject) => {
          rejectRpc = () => reject(new Error('cloudproxy GetConversation unimplemented'));
        });
      },
    };
    dom.convView.__reactFiber$test = {
      memoizedProps: { store },
      dependencies: { firstContext: { memoizedValue: svc, next: null } },
      return: null,
    };

    const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.ok(rejectRpc, 'unknown-cloud local RPC should be in flight');

      dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
      rejectRpc();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      assert.equal(listeners, 0, 'late cloud-discovery rejection must not recreate disposed dot-only listener');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }

  // 3) Queued dot-only descendant RPCs abort when workingDots turns off
  {
    const dom = createWorkingDotsDom();
    const mainCid = '77777777-0000-0000-0000-000000000001';
    const c1 = '77777777-0000-0000-0000-000000000002';
    const c2 = '77777777-0000-0000-0000-000000000003';
    const c3 = '77777777-0000-0000-0000-000000000004';
    dom.convView.setAttribute('data-cascade-id', mainCid);

    const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    mainBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    dom.stepRows.appendChild(mainBtn);

    const fetched = [];
    const childResolvers = [];
    const store = {
      getState: () => ({
        conversation: { convoState: { type: 'active', cascadeId: mainCid } },
        trajectorySummaries: {
          summaries: {
            [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700004000, nanos: 0 } },
            [c1]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700004001, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
            [c2]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700004002, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
            [c3]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700004003, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
          },
        },
      }),
      subscribe: () => () => {},
    };
    const svc = {
      getCascadeTrajectory({ cascadeId }) {
        fetched.push(cascadeId);
        if (cascadeId === mainCid) {
          return Promise.resolve({ cascadeId, trajectory: { steps: [{ status: 1, step: { case: 'thinking', value: {} } }] } });
        }
        return new Promise((resolve) =>
          childResolvers.push(() => resolve({ cascadeId, trajectory: { steps: [] } }))
        );
      },
    };
    dom.convView.__reactFiber$test = {
      memoizedProps: { store },
      dependencies: { firstContext: { memoizedValue: svc, next: null } },
      return: null,
    };

    const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      assert.equal(childResolvers.length, 2, 'two child RPCs occupy full-read slots while third waits');

      dom.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, workingDots: false });
      for (const r of childResolvers) r();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      assert.equal(fetched.includes(c3), false, 'queued dot-only descendant RPC must cancel after workingDots turns off');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }
});

test('concurrent queued descendant reads coalesce shared grandchild and unhiding generic Swarm pane wakes observer', async () => {
  // 1) Root M and child A both queue grandchild G while semaphore slots are occupied by X & Y -> G fetched once
  {
    const dom = createWorkingDotsDom();
    const mainCid = '88888888-0000-0000-0000-000000000001';
    const childX = '88888888-0000-0000-0000-000000000002';
    const childY = '88888888-0000-0000-0000-000000000003';
    const childA = '88888888-0000-0000-0000-000000000004';
    const grandG = '88888888-0000-0000-0000-000000000005';
    dom.convView.setAttribute('data-cascade-id', mainCid);

    const mainBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    mainBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    dom.stepRows.appendChild(mainBtn);

    const paneA = dom.makeEl('div', { attrs: { 'data-cascade-id': childA } });
    const btnA = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
    btnA.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
    paneA.appendChild(btnA);
    dom.doc.body.appendChild(paneA);

    const fetched = [];
    const xyResolvers = [];
    const store = {
      getState: () => ({
        conversation: { convoState: { type: 'active', cascadeId: mainCid } },
        trajectorySummaries: {
          summaries: {
            [mainCid]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700005000, nanos: 0 } },
            [childX]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700005001, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
            [childY]: { stepCount: 1, status: 2, lastModifiedTime: { seconds: 1700005002, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
            [childA]: { stepCount: 2, status: 2, lastModifiedTime: { seconds: 1700005003, nanos: 0 }, trajectoryMetadata: { parentConversationId: mainCid } },
            [grandG]: {
              stepCount: 1,
              status: 2,
              lastModifiedTime: { seconds: 1700005004, nanos: 0 },
              trajectoryMetadata: { parentConversationId: childA, rootConversationId: mainCid },
            },
          },
        },
      }),
      subscribe: () => () => {},
    };
    const svc = {
      getCascadeTrajectory({ cascadeId }) {
        fetched.push(cascadeId);
        if (cascadeId === childX || cascadeId === childY) {
          return new Promise((resolve) =>
            xyResolvers.push(() => resolve({ cascadeId, trajectory: { steps: [] } }))
          );
        }
        return Promise.resolve({
          cascadeId,
          trajectory: { steps: [{ status: 1, step: { case: 'thinking', value: {} } }] },
        });
      },
    };
    dom.convView.__reactFiber$test = {
      memoizedProps: { store },
      dependencies: { firstContext: { memoizedValue: svc, next: null } },
      return: null,
    };

    const cfg = { ...cdp.DEFAULT_CONFIG, usageStatsEnabled: false, mascot: 'off', workingDots: true, homeLayout: 'off' };
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      assert.equal(xyResolvers.length, 2, 'X and Y should occupy both childReads slots');
      for (const r of xyResolvers) r();
      for (let i = 0; i < 6; i += 1) await new Promise(setImmediate);
      assert.equal(fetched.filter((id) => id === grandG).length, 1, 'shared queued grandchild G must be fetched only once');
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }

  // 2) Unhiding an initially hidden generic [data-cascade-id] Swarm pane wakes observer and mounts dots
  {
    const { dom, cfg, fetchedIds, swarmCid, swarmPane, swarmBtn, sqContent } = createSideQuestionFixture();
    sqContent.remove();
    swarmPane.setAttribute('hidden', '');
    try {
      vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
      await new Promise(setImmediate);
      assert.equal(Boolean(swarmBtn.querySelector('.ag-cs-working-dots')), false);
      assert.equal(fetchedIds.length, 0);

      swarmPane.removeAttribute('hidden');
      dom.emitMutation([{ type: 'attributes', attributeName: 'hidden', target: swarmPane }]);
      dom.flushTimers();
      dom.flushRaf(0);
      await new Promise(setImmediate);
      for (let i = 0; i < 200; i += 1) dom.flushRaf(25);

      assert.equal(Boolean(swarmBtn.querySelector('.ag-cs-working-dots')), true, 'unhiding generic Swarm pane must wake observer');
      assert.equal(swarmBtn.querySelector('.ag-cs-working-dots').getAttribute('data-dot-state'), 'code');
      assert.deepEqual(fetchedIds, [swarmCid]);
    } finally {
      vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
    }
  }
});
