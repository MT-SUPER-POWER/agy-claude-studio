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
  const observerInstances = [];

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
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesChain(cur, sel)) return cur;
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
      observerInstances.push(this);
    }
    observe() {}
    disconnect() {}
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
    body,
    convView,
    stepRows,
    inputBox,
    card,
    makeEl,
    activeRafCount: () => rafCallbacks.size,
    emitMutations(records) {
      for (const obs of observerInstances) obs._cb?.(records);
    },
    flushTimers() {
      const pending = [];
      for (const [id, fn] of timers.entries()) {
        if (typeof fn === 'function') pending.push([id, fn]);
      }
      for (const [id] of pending) timers.delete(id);
      for (const [, fn] of pending) fn();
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

  // Edge cases from PR #43 review: activeStep priority vs filenames, compacting, Cantonese
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: writeInfo, shimmerText: 'Editing thinking.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing thinking.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Editing README.md' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: 'Reading search.js' }), 'read');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ activeInfo: codeInfo, shimmerText: 'Compacting session 1m 27s' }), 'default');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '正在改緊 config.json' }), 'write');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '讀緊 package.json' }), 'read');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '行緊測試' }), 'code');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '搵緊引用' }), 'search');
  assert.equal(cornerDotsCore.resolveWorkingDotState({ shimmerText: '諗緊方案' }), 'think');
  assert.equal(
    cornerDotsCore.resolveWorkingDotState({ activeInfo: codeInfo, hostTestId: 'thinking-collapsible-trigger', shimmerText: '已思考 2秒' }),
    'think'
  );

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
  assert.doesNotMatch(css, /:has\([^)]*ag-cs-working-dots/);

  const fs = require('node:fs');
  const chatActionsSrc = fs.readFileSync(new URL('../src/runtime/chat-actions.js', import.meta.url), 'utf8');
  assert.ok(chatActionsSrc.includes('.ag-cs-working-dots'), 'isOwnPluginNode must include .ag-cs-working-dots');
});

test('workingDots aligns to [data-step-index] headerRow, rejects forbidden ancestors, isolates views, and handles observer & visibility recovery', () => {
  const dom = createWorkingDotsDom();
  const cfg = { ...cdp.DEFAULT_CONFIG, workingDots: true, mascot: 'off', usageStatsEnabled: false, homeLayout: 'off' };
  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);

  // 1. Forbidden ancestors (.prose / [data-testid="planner-response-text"]) never host dots
  const resp = dom.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });
  const prose = dom.makeEl('div', { attrs: { 'data-testid': 'planner-response-text' }, className: 'prose' });
  const fakeWrap = dom.makeEl('div');
  const fakeShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Thinking inside prose' });
  fakeWrap.appendChild(fakeShimmer);
  prose.appendChild(fakeWrap);
  resp.appendChild(prose);
  dom.stepRows.appendChild(resp);
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);

  // 2. [data-step-index] mounts on outer group.flex headerRow (hiding static step icon via CSS), not inner min-w-0 div
  const stepEl = dom.makeEl('div', { attrs: { 'data-step-index': '3' } });
  const headerRow = dom.makeEl('div', { className: 'group flex items-center w-full', attrs: { 'data-ag-cs-step-icon': 'terminal' } });
  const innerWrap = dom.makeEl('div', { className: 'flex min-w-0' });
  const stepShimmer = dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Running command' });
  innerWrap.appendChild(stepShimmer);
  headerRow.appendChild(innerWrap);
  stepEl.appendChild(headerRow);
  dom.stepRows.appendChild(stepEl);

  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  const dotsWrap = headerRow.querySelector('.ag-cs-working-dots');
  assert.ok(dotsWrap, 'must mount on [data-step-index] headerRow');
  assert.equal(dotsWrap.parentElement, headerRow);
  assert.equal(headerRow.getAttribute('data-ag-cs-working-dots-host'), '1');
  assert.equal(innerWrap.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(dotsWrap.getAttribute('data-dot-state'), 'code');
  assert.equal(dom.activeRafCount(), 1);

  // 3. Removing shimmer on nested <span> fires tracked class MutationObserver -> immediate unmount
  stepShimmer.classList.remove('animate-shimmer-text');
  dom.emitMutations([{ type: 'attributes', attributeName: 'class', target: stepShimmer }]);
  dom.flushTimers();
  dom.flushRaf(0);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(headerRow.getAttribute('data-ag-cs-working-dots-host'), null);
  assert.equal(dom.activeRafCount(), 0);

  // 4. Re-mount, hide document, remove shimmer while hidden, then show document -> unmounts instead of resuming rAF
  stepShimmer.classList.add('animate-shimmer-text');
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  dom.flushRaf(0);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 1);

  dom.doc.hidden = true;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(dom.activeRafCount(), 0);
  stepShimmer.classList.remove('animate-shimmer-text');
  dom.doc.hidden = false;
  dom.doc.dispatchEvent({ type: 'visibilitychange' });
  dom.flushRaf(0);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0);
  assert.equal(dom.sandbox.__agClaudeStudio.getState().hasWorkingDots, false);
  assert.equal(dom.activeRafCount(), 0);

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});

test('workingDots isolates Home composer and skips trajectory RPC on idle conversations', async () => {
  const dom = createWorkingDotsDom();
  let trajCalls = 0;
  const fakeSvc = {
    async getCascadeTrajectory() {
      trajCalls += 1;
      return {
        cascadeId: 'c-idle',
        trajectory: {
          steps: [{ status: 2, metadata: { toolCall: { name: 'grep_search' } }, step: { case: 'grepSearch', value: {} } }],
        },
      };
    },
  };
  dom.inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId: 'c-idle', getCascadeTrajectory: fakeSvc.getCascadeTrajectory },
    dependencies: { firstContext: { memoizedValue: fakeSvc, next: null } },
    return: null,
  };

  // Start with Home composer visible alongside an unrelated background conversation-view
  const homeBox = dom.makeEl('div', { className: 'agy-home', attrs: { 'data-testid': 'agent-input-box' } });
  const homeCard = dom.makeEl('div', { className: 'surface-composer-card' });
  homeBox.appendChild(homeCard);
  const bgView = dom.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const bgLoading = dom.makeEl('div', { attrs: { 'data-testid': 'agent-loading' }, text: 'Working' });
  bgView.appendChild(bgLoading);
  dom.body.appendChild(bgView);
  dom.body.appendChild(homeBox);
  dom.convView.remove();

  const cfg = { ...cdp.DEFAULT_CONFIG, workingDots: true, mascot: 'off', usageStatsEnabled: false, homeLayout: 'off' };
  vm.runInNewContext(cdp.buildInjectExpression(cfg), dom.sandbox);
  assert.equal(dom.doc.querySelectorAll('.ag-cs-working-dots').length, 0, 'Home composer must not fall back to unrelated conversation-view');
  assert.equal(trajCalls, 0, 'Home composer must never trigger conversation trajectory fetch');

  // Mount conversation-view with idle conversation -> zero fetches when no live row exists
  bgView.remove();
  homeBox.remove();
  dom.body.appendChild(dom.convView);
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  await Promise.resolve();
  assert.equal(trajCalls, 0, 'idle conversation with usageStatsEnabled=false & mascot=off must not fetch trajectory');

  // Add active running row -> deferred trajectory fetch runs and refines state via activeStep
  const tgBtn = dom.makeEl('button', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  tgBtn.appendChild(dom.makeEl('span', { className: 'animate-shimmer-text', text: 'Working' }));
  dom.stepRows.appendChild(tgBtn);
  dom.sandbox.__agClaudeStudio.refreshConfig(cfg);
  await new Promise((r) => setImmediate(r));
  assert.equal(trajCalls, 1, 'active mounted row triggers deferred trajectory fetch');

  vm.runInNewContext(cdp.REMOVE_EXPRESSION, dom.sandbox);
});
