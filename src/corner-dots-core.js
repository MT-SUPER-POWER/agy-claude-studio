/**
 * Corner Dots Core — pure-math parametric dot models, seam-aware hub state machine,
 * and Antigravity live activity classifier.
 *
 * Parametric equations and `seam -> out -> hub -> in -> loop` state machine adapted from
 * sentacraft/corner-dots (https://github.com/sentacraft/corner-dots):
 * Copyright (c) 2026 SentaCraft (MIT License).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsCornerDotsCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const TAU = 2 * Math.PI;

  const STATE_CONFIGS = Object.freeze({
    default: Object.freeze({ period: 1.3333, seams: Object.freeze([0, 0.5]), dots: 3 }),
    search: Object.freeze({ period: 0.6667, seams: Object.freeze([0, 0.5]), dots: 3 }),
    write: Object.freeze({ period: 2.0, seams: Object.freeze([0, 0.333, 0.667]), dots: 3 }),
    read: Object.freeze({ period: 2.0, seams: Object.freeze([0, 0.5]), dots: 3 }),
    code: Object.freeze({ period: 2.5, seams: Object.freeze([0, 0.25, 0.5, 0.75]), dots: 4 }),
    think: Object.freeze({ period: 3.6667, seams: Object.freeze([0, 0.5]), dots: 3 }),
  });

  const HUB = Object.freeze({
    cx: 24,
    cy: 24,
    rx: 4.1,
    ry: 4.1,
    opacity: 1,
  });

  function normalizeState(state) {
    if (state === 'idle') return 'default';
    if (!Object.prototype.hasOwnProperty.call(STATE_CONFIGS, state)) {
      throw new RangeError(`Unknown CornerDots state: "${String(state)}"`);
    }
    return state;
  }

  function lerp(a, b, t) {
    return (1 - t) * a + t * b;
  }

  function dot(cx, cy, rx, ry = rx) {
    return { cx, cy, rx, ry, opacity: 1 };
  }

  const MODELS = {
    // Depth breath: outer dots glide inward and shrink while center dot grows
    default(u) {
      let w = 0.5 - 0.5 * Math.cos(TAU * u);
      w = w * w * (3 - 2 * w);
      const spread = lerp(16.2, 11.2, w);
      const r = lerp(4.2, 2.85, w);
      return [dot(24 - spread, 24, r), dot(24, 24, lerp(2.85, 4.15, w)), dot(24 + spread, 24, r)];
    },

    // Carousel: one large dot sweeps right in front while two small ones return behind
    search(u) {
      return [0, 2 / 3, 1 / 3].map((offset) => {
        const a = TAU * (u / 3 + offset);
        const orbit =
          a + (Math.PI / 6) * (1 - Math.cos(a)) + (Math.PI / (6 * Math.sqrt(3))) * Math.sin(a);
        const back = (1 - Math.sin(orbit)) / 2;
        return dot(24 - 15.8 * Math.cos(orbit), 24, 4.15 - 2 * Math.pow(back, 3));
      });
    },

    // Keycaps: tight left-to-right double-hop ripple with mid-air stretch and landing squash
    write(u) {
      const r0 = 4.34;
      const floor = 28.65;
      const t1 = 0.345;
      const t2 = 0.686;
      return [0, 1, 2].map((k) => {
        const x = 6.95 + 17.05 * k;
        const t = (u + 0.026 - k / 12 + 1) % 1;
        if (t < t1) {
          const q = t / t1;
          const s = Math.sin(Math.PI * q);
          const sq = Math.max(0, (q - 0.72) / 0.28);
          return dot(x, floor - 15.48 * Math.pow(s, 1.35), r0, r0 + 1.29 * s - 1.09 * sq * sq);
        }
        if (t < t2) {
          const q = (t - t1) / (t2 - t1);
          const s = Math.sin(Math.PI * q);
          const sq = Math.max(0, (0.22 - q) / 0.22);
          return dot(x, floor - 13.5 * Math.pow(s, 1.35), r0, r0 + 1.24 * s - 1.09 * sq * sq);
        }
        return dot(x, floor, r0, r0);
      });
    },

    // Star: three dots swing along axes 60 degrees apart, shrinking sharply through center
    read(u) {
      return [30, 90, -30].map((degrees, k) => {
        const th = TAU * (u + 0.67 - k / 6);
        const swing = Math.sin(th);
        const axis = (degrees * Math.PI) / 180;
        const rad = 0.7 + 4.18 * Math.abs(Math.sin(th + 0.134));
        return dot(24 + 15.24 * swing * Math.cos(axis), 24 + 15.24 * swing * Math.sin(axis), rad);
      });
    },

    // Square: four beats, each swapping one diagonal pair along bowed arcs while the other rests
    code(u) {
      const beat = Math.floor(u * 4);
      const t = Math.min(1, Math.max(0, u * 4 - beat));
      const eased = t * t * t * (t * (6 * t - 15) + 10);
      const corners = [
        [-11.73, -11.9],
        [11.73, -11.9],
        [11.73, 11.9],
        [-11.73, 11.9],
      ];
      return corners.map(([x, y], k) => {
        const pair = k % 2;
        const done = Math.floor((beat + 1 - pair) / 2);
        const sign = done % 2 === 1 ? -1 : 1;
        const sx = x * sign;
        const sy = y * sign;
        const theta = beat % 2 === pair ? Math.PI * eased : 0;
        const rot = pair === 0 ? -1 : 1;
        const ca = Math.cos(theta);
        const sa = Math.sin(theta);
        return dot(
          24 + sx * ca - rot * 0.1 * sy * sa,
          24 + sy * ca + rot * 0.81 * sx * sa,
          4.4 + 0.34 * sa * sa
        );
      });
    },

    // Gyroscope ring: three dots 120 degrees apart on one 3D ring, spinning two eased turns
    think(u) {
      const R = 16.26;
      const d = 64.27;
      const r0 = 3.62;
      const half = u < 0.5 ? 0 : 1;
      const s = (u * 2) % 1;
      const spin = 2.475 - TAU * (half + s - (0.383 * Math.sin(TAU * s)) / TAU);
      const bell = Math.pow(Math.sin(Math.PI * s), 2) * Math.exp(-0.5 * Math.pow((s - 0.365) / 0.182, 2));
      const alpha = ((half === 0 ? -37.37 : 32.05) * Math.PI * bell) / 180;
      const sa = Math.sin(alpha);
      const ca = Math.cos(alpha);
      return [0, 1, 2].map((k) => {
        const ph = spin + (k * TAU) / 3;
        const X = R * Math.cos(ph);
        const Zp = R * Math.sin(ph);
        const Y = -Zp * sa;
        const Z = Zp * ca;
        const sc = d / (d - Z);
        return dot(24 + X * sc, 24 + Y * sc, r0 * sc);
      });
    },
  };

  function identityLoops(state) {
    return state === 'search' ? 3 : 1;
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function lerpSample(a, b, t) {
    return {
      cx: lerp(a.cx, b.cx, t),
      cy: lerp(a.cy, b.cy, t),
      rx: lerp(a.rx, b.rx, t),
      ry: lerp(a.ry, b.ry, t),
      opacity: lerp(a.opacity, b.opacity, t),
    };
  }

  function evaluateState(state, u) {
    const name = normalizeState(state);
    const loops = identityLoops(name);
    return MODELS[name](u - Math.floor(u / loops) * loops);
  }

  function evaluateHubTransition(state, direction, progress, seamPhase = 0) {
    const t = Math.min(1, Math.max(0, progress));
    if (direction === 'out') {
      const e = easeInOutCubic(t);
      return evaluateState(state, seamPhase).map((pose) => lerpSample(pose, HUB, e));
    }
    const e = easeOutCubic(t);
    return evaluateState(state, 0).map((pose) => lerpSample(HUB, pose, e));
  }

  function sampleOrbits(state, samples = 240) {
    const name = normalizeState(state);
    const loops = identityLoops(name);
    const orbits = Array.from({ length: STATE_CONFIGS[name].dots }, () => []);
    for (let i = 0; i <= samples; i++) {
      evaluateState(name, (i / samples) * loops).forEach((pose, k) => {
        orbits[k].push([pose.cx, pose.cy]);
      });
    }
    return orbits;
  }

  function nextSeamAfter(phase, seams) {
    let best = Infinity;
    for (const seam of seams) {
      const candidate = Math.floor(phase - seam + 1e-9) + 1 + seam;
      if (candidate < best) best = candidate;
    }
    return best;
  }

  function createCornerDotsEngine(options = {}) {
    let currentState = normalizeState(options.state ?? 'default');
    let queuedState = null;
    let queuedImmediate = false;
    let speed = Number.isFinite(options.speed) ? Math.max(0.05, options.speed) : 1;
    let transitionMode = options.transitionMode === 'cut' ? 'cut' : 'hub';
    const outDuration = Math.max(0, Number.isFinite(options.outDuration) ? options.outDuration : 0.18);
    const inDuration = Math.max(0, Number.isFinite(options.inDuration) ? options.inDuration : 0.22);
    const onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;
    const onPhaseChange = typeof options.onPhaseChange === 'function' ? options.onPhaseChange : null;

    let phase = 0;
    let transitionPhase = 'loop';
    let elapsed = 0;

    function beginTransition() {
      const next = queuedState;
      if (next === null) return;
      queuedImmediate = false;
      if (transitionMode === 'cut') {
        queuedState = null;
        currentState = next;
        phase = 0;
        onStateChange?.(currentState);
        return;
      }
      elapsed = 0;
      transitionPhase = 'out';
      onPhaseChange?.('out');
    }

    function enterIn() {
      const next = queuedState ?? currentState;
      const changed = next !== currentState;
      currentState = next;
      queuedState = null;
      queuedImmediate = false;
      phase = 0;
      elapsed = 0;
      transitionPhase = 'in';
      if (changed) onStateChange?.(currentState);
      onPhaseChange?.('in');
    }

    function enterLoop() {
      phase = 0;
      elapsed = 0;
      transitionPhase = 'loop';
      onPhaseChange?.('loop');
    }

    return {
      setState(next, immediate = false) {
        const state = normalizeState(next);
        queuedState = state === currentState ? null : state;
        queuedImmediate = Boolean(immediate) && queuedState !== null;
        if (queuedImmediate && transitionPhase === 'loop') {
          beginTransition();
        }
      },
      showStatic(state) {
        const next = normalizeState(state);
        const changed = next !== currentState;
        const wasTransitioning = transitionPhase !== 'loop';
        currentState = next;
        queuedState = null;
        queuedImmediate = false;
        phase = 0;
        elapsed = 0;
        transitionPhase = 'loop';
        if (changed) onStateChange?.(currentState);
        if (wasTransitioning) onPhaseChange?.('loop');
      },
      setSpeed(nextSpeed) {
        if (Number.isFinite(nextSpeed)) speed = Math.max(0.05, nextSpeed);
      },
      setTransitionMode(mode) {
        transitionMode = mode === 'cut' ? 'cut' : 'hub';
      },
      getState() {
        return currentState;
      },
      getQueuedState() {
        return queuedState;
      },
      getPhase() {
        return phase - Math.floor(phase);
      },
      getTransitionPhase() {
        return transitionPhase;
      },
      step(dt) {
        let remaining = Number.isFinite(dt) ? Math.max(0, dt) * speed : 0;
        for (;;) {
          if (transitionPhase === 'loop') {
            const cfg = STATE_CONFIGS[currentState];
            const end = phase + remaining / cfg.period;
            if (queuedState === null) {
              phase = end;
              break;
            }
            const start = queuedImmediate ? phase : nextSeamAfter(phase, cfg.seams);
            if (start > end + 1e-9) {
              phase = end;
              break;
            }
            remaining = Math.max(0, remaining - (start - phase) * cfg.period);
            phase = start;
            const cut = transitionMode === 'cut';
            beginTransition();
            if (cut) break;
          } else {
            const duration = transitionPhase === 'out' ? outDuration : inDuration;
            const left = duration - elapsed;
            if (remaining < left) {
              elapsed += remaining;
              break;
            }
            remaining -= left;
            if (transitionPhase === 'out') enterIn();
            else enterLoop();
          }
        }
      },
      currentPose() {
        let pose;
        if (transitionPhase === 'loop') {
          pose = evaluateState(currentState, phase);
        } else {
          const duration = transitionPhase === 'out' ? outDuration : inDuration;
          const progress = duration > 0 ? elapsed / duration : 1;
          pose = evaluateHubTransition(currentState, transitionPhase, progress, phase);
        }
        return pose.slice().sort((a, b) => a.rx - b.rx);
      },
    };
  }

  // ── Antigravity Semantic Activity Mapping ───────────────────────────────
  const READ_TOOLS = new Set([
    'read_file',
    'view_file',
    'view_file_outline',
    'view_code_item',
    'read_resource',
    'read_url_content',
  ]);
  const READ_CASES = new Set(['viewFile', 'viewFileOutline', 'viewCodeItem', 'readResource', 'readUrlContent']);

  const SEARCH_TOOLS = new Set([
    'grep_search',
    'find_by_name',
    'list_dir',
    'search_web',
    'search_marketplace',
    'codegraph_explore',
    'list_plugin_accounts',
    'list_resources',
  ]);
  const SEARCH_CASES = new Set(['grepSearch', 'findByName', 'listDir', 'searchWeb', 'listResources']);

  const WRITE_TOOLS = new Set([
    'edit_file',
    'write_file',
    'replace_file_content',
    'multi_replace_file_content',
    'write_to_file',
    'delete_file',
  ]);
  const WRITE_CASES = new Set(['writeToFile', 'replaceFileContent', 'multiReplaceFileContent']);

  const CODE_TOOLS = new Set([
    'run_command',
    'manage_task',
    'command_status',
    'send_command_input',
    'terminal_command',
    'run_workflow',
    'invoke_subagent',
    'manage_subagents',
    'define_subagent',
    'send_message',
    'swarm',
    'post_message',
    'read_board',
    'swarm_wait',
    'schedule',
    'ask_question',
  ]);
  const CODE_CASES = new Set([
    'runCommand',
    'commandStatus',
    'sendCommandInput',
    'mcpTool',
    'browserSubagent',
    'subagent',
  ]);

  function classifyStepToDotState(activeStep) {
    if (!activeStep || typeof activeStep !== 'object') return null;
    const stepCase = typeof activeStep.stepCase === 'string' ? activeStep.stepCase : '';
    const toolName = typeof activeStep.toolName === 'string' ? activeStep.toolName.trim() : '';
    const icon = typeof activeStep.icon === 'string' ? activeStep.icon : '';
    const aggregationKey = typeof activeStep.aggregationKey === 'string' ? activeStep.aggregationKey : '';

    if (stepCase === 'thinking' || activeStep.isThinking) return 'think';
    if (stepCase === 'plannerResponse' && activeStep.hasResponse) return 'write';

    if (
      READ_TOOLS.has(toolName) ||
      READ_CASES.has(stepCase) ||
      icon === 'description' ||
      aggregationKey === 'files'
    ) {
      return 'read';
    }
    if (SEARCH_TOOLS.has(toolName) || SEARCH_CASES.has(stepCase) || icon === 'search') {
      return 'search';
    }
    if (
      WRITE_TOOLS.has(toolName) ||
      WRITE_CASES.has(stepCase) ||
      icon === 'edit' ||
      aggregationKey === 'edits'
    ) {
      return 'write';
    }
    if (
      CODE_TOOLS.has(toolName) ||
      CODE_CASES.has(stepCase) ||
      icon === 'terminal' ||
      aggregationKey === 'terminal' ||
      (toolName && toolName.startsWith('mcp_'))
    ) {
      return 'code';
    }
    return null;
  }

  const LEADING_SYM_RE =
    /^[\s\u200B-\u200D\uFEFF•·∙●○▸▹►▶▪▫◆◇★☆⏳🔄✨⚡….,:;!?()[\]{}<>'"`~|/\\_-]+/;
  const LEADING_AUX_RE = /^(?:(?:currently|still|now)\s+|正在\s*|已\s*)/i;
  const NOT_FILENAME_FOLLOW = '(?!\\.[a-z0-9]|[/\\\\_-])';
  const LEADING_FILENAME_RE =
    /^(?:[a-z0-9._-]+\.[a-z0-9]{1,10}|[a-z0-9._-]*[/\\][^\s]+|[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+(?:\s+중)?\.[a-z0-9]{1,10})(?=\s|$|[をのにはが을를])/i;
  const SOV_TAIL = '(?:\\s+\\d+[smh秒分초](?:\\s+\\d+[smh秒分초])*)?[\\s….!?:：]*$';

  function stripLeadingSymbols(text) {
    const s = typeof text === 'string' ? text.trim() : '';
    return s ? s.replace(LEADING_SYM_RE, '').trim() : '';
  }

  function normalizeActionLead(text) {
    const clean = stripLeadingSymbols(text);
    if (!clean) return '';
    return clean.replace(LEADING_AUX_RE, '').trim();
  }

  const EXPLICIT_COMPACTING_ORIG_RE = new RegExp(`^正在\\s*(?:压缩|壓縮)${NOT_FILENAME_FOLLOW}`);
  const EXPLICIT_COMPACTING_LEAD_RE = new RegExp(
    '^(?:' +
      'compacting\\b' +
      '|(?:压缩|壓縮)(?:中|緊|紧|上下文|对话|對話|会话|會話|历史|歷史|记录|記錄|记忆|記憶|内容|內容|…|\\.{2,}|\\s|$)' +
      '|圧縮(?:中|して|…|\\.{2,}|\\s|$)' +
      '|압축(?:\\s*중|하는|…|\\.{2,}|\\s|$)' +
    `)${NOT_FILENAME_FOLLOW}`,
    'i'
  );
  const EXPLICIT_COMPACTING_SOV_RE = new RegExp(
    `(?:を圧縮(?:中|しています)?|圧縮中|압축\\s*중)${SOV_TAIL}`,
    'i'
  );

  function isExplicitCompactingText(text) {
    const clean = stripLeadingSymbols(text);
    if (!clean) return false;
    if (EXPLICIT_COMPACTING_ORIG_RE.test(clean)) return true;
    const lead = clean.replace(LEADING_AUX_RE, '').trim();
    if (!lead) return false;
    if (!LEADING_FILENAME_RE.test(lead) && EXPLICIT_COMPACTING_LEAD_RE.test(lead)) return true;
    return EXPLICIT_COMPACTING_SOV_RE.test(clean);
  }

  const LEADING_STATE_PATTERNS = [
    [
      'think',
      new RegExp(
        '^(?:' +
          '(?:think(?:ing)?|thought|reason(?:ing)?|ponder(?:ing)?|deliberat(?:e|ing)|reflect(?:ing)?)\\b' +
          '|(?:思考(?:中|了|緊|紧)?|思索|推理(?:中)?|諗緊|諗咗)' +
          '|(?:考え(?:中|て))' +
          '|(?:생각(?:\\s*중|하는)?|사고(?:\\s*중)?|추론(?:\\s*중)?)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
    [
      'default',
      new RegExp(
        '^(?:' +
          '(?:working|loading|connecting|preparing|waiting|initializing|starting|processing)\\b' +
          '|(?:工作中|工作緊|工作紧|做緊嘢|做緊|加载|載入|载入|连接中|連接中|准备中|準備中|处理中|處理中|等待中)' +
          '|(?:作業中|接続中|準備中|処理中)' +
          '|(?:작업\\s*중|로딩\\s*중|연결\\s*중|준비\\s*중|처리\\s*중|대기\\s*중)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
    [
      'search',
      new RegExp(
        '^(?:' +
          '(?:search(?:ing)?|grep(?:ping)?|find(?:ing)?|list(?:ing)?|explor(?:e|ing)|look(?:ing)?\\s*up|lookup|brows(?:e|ing)|fetch(?:ing)?|query(?:ing)?|scan(?:ning)?|locat(?:e|ing))\\b' +
          '|(?:搜索|查找|搜寻|搜尋|检索|檢索|探索|列出|获取|獲取|浏览|瀏覽|查询|查詢|搵緊|搜尋緊|列出緊)' +
          '|(?:検索(?:中|して)?|探索(?:中)?|取得(?:中)?|ブラウズ)' +
          '|(?:검색(?:\\s*중|하는)?|찾는\\s*중|찾기|탐색(?:\\s*중)?|조회(?:\\s*중)?)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
    [
      'read',
      new RegExp(
        '^(?:' +
          '(?:read(?:ing)?|view(?:ing)?|inspect(?:ing)?|analy[sz](?:e|ing)|check(?:ing)?|open(?:ing)?|review(?:ing)?|examin(?:e|ing))\\b' +
          '|(?:读取|讀取|查看|检查|檢查|检视|檢視|分析|阅读|閱讀|打开|打開|审阅|審閱|讀緊|睇緊|檢查緊|分析緊)' +
          '|(?:読み込[みんで]|読み取[りって]|確認(?:中)?|閲覧(?:中)?|検査(?:中)?)' +
          '|(?:읽는\\s*중|읽기|분석(?:\\s*중)?|확인(?:\\s*중)?|검토(?:\\s*중)?|검사(?:\\s*중)?)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
    [
      'write',
      new RegExp(
        '^(?:' +
          '(?:writ(?:e|ing)|edit(?:ing)?|updat(?:e|ing)|creat(?:e|ing)|generat(?:e|ing)|draft(?:ing)?|compos(?:e|ing)|implement(?:ing)?|refactor(?:ing)?|sav(?:e|ing)|fix(?:ing)?|add(?:ing)?|modif(?:y|ying)|patch(?:ing)?|replac(?:e|ing)|delet(?:e|ing)|remov(?:e|ing)|renam(?:e|ing))\\b' +
          '|(?:写入|寫入|编写|編寫|编辑|編輯|修改|更新|创建|創建|建立|生成|撰写|撰寫|重构|重構|修复|修復|保存|儲存|删除|刪除|改緊|寫緊|編輯緊|更新緊|建立緊)' +
          '|(?:編集(?:中)?|書き込[みんで]|作成(?:中)?|修正(?:中)?)' +
          '|(?:편집(?:\\s*중)?|수정(?:\\s*중)?|작성(?:\\s*중)?|쓰는\\s*중|생성(?:\\s*중)?|업데이트(?:\\s*중)?|저장(?:\\s*중)?|삭제(?:\\s*중)?)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
    [
      'code',
      new RegExp(
        '^(?:' +
          '(?:run(?:ning)?|exec(?:ut(?:e|ing))?|test(?:ing)?|build(?:ing)?|compil(?:e|ing)|install(?:ing)?|deploy(?:ing)?|verif(?:y|ying)|debug(?:ging)?|lint(?:ing)?|format(?:ting)?|benchmark(?:ing)?|command|terminal|shell)\\b' +
          '|(?:运行|運行|执行|執行|测试|測試|构建|構建|建置|编译|編譯|安装|安裝|部署|验证|驗證|调试|調試|命令|终端|終端|行緊|執行緊|測試緊|建置緊)' +
          '|(?:実行(?:中)?|テスト(?:中)?|ビルド(?:中)?|コンパイル(?:中)?|インストール(?:中)?|検証(?:中)?|デバッグ(?:中)?|コマンド)' +
          '|(?:실행(?:\\s*중)?|테스트(?:\\s*중)?|빌드(?:\\s*중)?|컴파일(?:\\s*중)?|설치(?:\\s*중)?|검증(?:\\s*중)?|디버그(?:\\s*중)?|명령)' +
        `)${NOT_FILENAME_FOLLOW}`,
        'i'
      ),
    ],
  ];

  // Trailing verb fallback for SOV locales (Japanese / Korean), evaluated only when no leading verb matched.
  const SOV_STATE_PATTERNS = [
    ['think', new RegExp(`(?:思考中|考え中|생각\\s*중|사고\\s*중|추론\\s*중)${SOV_TAIL}`, 'i')],
    ['default', new RegExp(`(?:作業中|接続中|準備中|処理中|작업\\s*중|로딩\\s*중|연결\\s*중|준비\\s*중|처리\\s*중)${SOV_TAIL}`, 'i')],
    ['search', new RegExp(`(?:検索中|探索中|取得中|검색\\s*중|찾는\\s*중|탐색\\s*중)${SOV_TAIL}`, 'i')],
    ['read', new RegExp(`(?:読み込み中|読み取り中|確認中|分析中|閲覧中|検査中|읽는\\s*중|분석\\s*중|확인\\s*중|검토\\s*중)${SOV_TAIL}`, 'i')],
    ['write', new RegExp(`(?:編集中|書き込み中|作成中|更新中|修正中|生成中|保存中|削除中|편집\\s*중|수정\\s*중|작성\\s*중|생성\\s*중|업데이트\\s*중)${SOV_TAIL}`, 'i')],
    ['code', new RegExp(`(?:実行中|テスト中|ビルド中|コンパイル中|検証中|インストール中|실행\\s*중|테스트\\s*중|빌드\\s*중|검증\\s*중)${SOV_TAIL}`, 'i')],
  ];

  function classifyTextToDotState(text) {
    if (isExplicitCompactingText(text)) return 'default';
    const lead = normalizeActionLead(text);
    if (!lead) return null;
    if (!LEADING_FILENAME_RE.test(lead)) {
      for (let i = 0; i < LEADING_STATE_PATTERNS.length; i += 1) {
        if (LEADING_STATE_PATTERNS[i][1].test(lead)) return LEADING_STATE_PATTERNS[i][0];
      }
    }
    for (let i = 0; i < SOV_STATE_PATTERNS.length; i += 1) {
      if (SOV_STATE_PATTERNS[i][1].test(lead)) return SOV_STATE_PATTERNS[i][0];
    }
    return null;
  }

  function resolveWorkingDotState({ activeInfo, shimmerText, hostTestId } = {}) {
    if (hostTestId === 'thinking-collapsible-trigger') return 'think';
    if (isExplicitCompactingText(shimmerText)) return 'default';
    const stepState = classifyStepToDotState(activeInfo?.activeStep);
    if (stepState) return stepState;
    const textState = classifyTextToDotState(shimmerText);
    if (textState) return textState;
    if (activeInfo?.isThinking) return 'think';
    return 'default';
  }

  return {
    STATE_CONFIGS,
    HUB,
    normalizeState,
    evaluateState,
    evaluateHubTransition,
    nextSeamAfter,
    sampleOrbits,
    createCornerDotsEngine,
    classifyStepToDotState,
    isExplicitCompactingText,
    classifyTextToDotState,
    resolveWorkingDotState,
  };
});
