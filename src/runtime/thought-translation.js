(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createThoughtTranslation(runtime) {
  const {
    setTimeout, clearTimeout, setInterval, clearInterval, getLang,
    scheduleSync,
  } = runtime;

  // ── Thought Summary On-Demand Translation ──────────────────────────────
  const THOUGHT_TR_BAR_CLS = 'ag-cs-thought-tr-bar';
  const THOUGHT_TR_META_CLS = 'ag-cs-thought-tr-meta';
  const THOUGHT_TR_BTN_CLS = 'ag-cs-thought-tr-btn';
  const THOUGHT_TR_BOX_CLS = 'ag-cs-thought-tr-box';
  const THOUGHT_TR_ORIG_HIDDEN_CLS = 'ag-cs-thought-orig-hidden';
  const THOUGHT_TR_LONG_THRESHOLD_CHARS = 1500;
  const THOUGHT_TR_CHUNK_THRESHOLD_CHARS = 4200;
  const THOUGHT_TR_MAX_CHARS = 12000;
  const THOUGHT_TR_BASE_TIMEOUT_MS = 12000;
  const THOUGHT_TR_MAX_ATTEMPT_TIMEOUT_MS = 32000;
  const THOUGHT_TR_MAX_TOTAL_TIMEOUT_MS = 90000;
  const THOUGHT_TR_FRONTEND_BUFFER_MS = 2500;
  const THOUGHT_TR_CACHE_LIMIT = 200;
  const THOUGHT_TR_STORAGE_KEY = 'ag-cs-thought-tr-cache-v1';
  const THOUGHT_TR_STORAGE_LIMIT = 80;
  const THOUGHT_TR_TRIGGER_SEL = 'button[data-testid="thinking-collapsible-trigger"]';
  const thoughtTranslateCache = new Map();
  const thoughtTranslateUiState = new Map(); // key: `${targetLang}::${hash}` -> { translated: bool, visible: bool, bilingual: bool, userHidden?: bool }
  const pendingThoughtTranslates = new Map();
  const inFlightThoughtRequests = new Map(); // cacheKey -> Promise<res>
  let thoughtCacheHydrated = false;
  let thoughtPersistTimer = null;
  const thoughtAutoQueued = new Set();
  const thoughtAutoAttempts = new Map(); // cacheKey -> { count: number, lastAt: number }
  const THOUGHT_AUTO_MAX_ATTEMPTS = 2;
  const THOUGHT_AUTO_FAIL_COOLDOWN_MS = 15000;
  const thoughtAutoQueue = [];
  const thoughtStabilityMap = new WeakMap(); // parentEl -> { sig: string, changedAt: number }
  // React can keep a body (or header) while recycling it for the assistant's reply.
  const mountedThoughtBoxes = new Map(); // source root -> plugin-owned sibling
  const mountedThoughtBars = new Set();
  let thoughtSourceCache = new WeakMap();
  let thoughtSourceObserver = null;
  const THOUGHT_BLOCK_TAGS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE']);
  const THOUGHT_AUTO_STABLE_MS = 1800;
  let thoughtUserCollapsed = new WeakSet();
  const thoughtProgrammaticClicks = new WeakSet();
  let thoughtExpandState = new WeakMap(); // triggerBtn -> { attempts: number, lastAt: number, wasThinking: boolean }
  const THOUGHT_AUTO_EXPAND_BATCH = 4;
  const THOUGHT_AUTO_EXPAND_COOLDOWN_MS = 250;
  let thoughtAutoExpandTimer = null;
  let thoughtAutoExpandPostTimer = null;
  let pendingThoughtAutoExpand = false;
  let thoughtAutoActive = false;
  let thoughtTranslateMounted = false;
  let thoughtAutoExpandMounted = false;
  let thoughtAutoTimer = null;
  let thoughtStabilityTimer = null;
  let thoughtStabilityDueAt = 0;
  let thoughtTrSeq = 0;
  let thoughtTranslateGen = 0;
  const THOUGHT_TR_CANCELLED_CODE = 'AG_CS_THOUGHT_CANCELLED';

  function createThoughtCancelledError(reason = 'teardown') {
    const err = new Error(reason);
    err.code = THOUGHT_TR_CANCELLED_CODE;
    err.cancelled = true;
    return err;
  }

  function isThoughtCancelledError(err) {
    return Boolean(
      err &&
        (err.cancelled === true ||
          err.code === THOUGHT_TR_CANCELLED_CODE ||
          err.name === 'AbortError')
    );
  }

  function isThoughtTranslateGenValid(gen) {
    return !runtime.destroyed && isThoughtTranslateEnabled() && gen === thoughtTranslateGen;
  }

  function clickThoughtTriggerProgrammatically(triggerBtn) {
    if (!triggerBtn || !triggerBtn.isConnected) return false;
    thoughtProgrammaticClicks.add(triggerBtn);
    try {
      triggerBtn.click();
      return true;
    } catch {
      return false;
    } finally {
      thoughtProgrammaticClicks.delete(triggerBtn);
    }
  }

  function isThoughtTranslateEnabled() {
    return runtime.cfg.thoughtTranslate !== false;
  }

  function isThoughtAutoExpandEnabled() {
    return isThoughtTranslateEnabled() && runtime.cfg.thoughtAutoExpand === true && runtime.cfg.thoughtAutoTranslate === true;
  }

  function handleThoughtTriggerClick(ev) {
    if (runtime.destroyed || !isThoughtAutoExpandEnabled()) return;
    const target = ev && ev.target;
    const triggerBtn = target && typeof target.closest === 'function'
      ? target.closest(THOUGHT_TR_TRIGGER_SEL)
      : null;
    if (!triggerBtn || runtime.isOwnPluginNode(triggerBtn)) return;
    if (thoughtProgrammaticClicks.has(triggerBtn)) return;
    const wasExpanded = triggerBtn.getAttribute('aria-expanded') === 'true';
    if (wasExpanded) {
      thoughtUserCollapsed.add(triggerBtn);
    } else {
      thoughtUserCollapsed.delete(triggerBtn);
    }
  }

  function findAncestorToolGroupScroll(el) {
    let cur = el && el.parentElement;
    for (let i = 0; i < 10 && cur; i += 1) {
      const prev = cur.previousElementSibling;
      if (
        prev &&
        prev.tagName === 'BUTTON' &&
        prev.getAttribute('data-testid') === 'tool-group-collapsible' &&
        cur.classList &&
        cur.classList.contains('overflow-y-auto')
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function syncThoughtScrollClamps(active) {
    for (const el of active) {
      if (el.getAttribute('data-ag-cs-thought-scroll') !== 'full') el.setAttribute('data-ag-cs-thought-scroll', 'full');
    }
    document.querySelectorAll('[data-ag-cs-thought-scroll="full"]').forEach((el) => {
      if (!active.has(el)) el.removeAttribute('data-ag-cs-thought-scroll');
    });
  }

  function clearAllThoughtScrollClamps() {
    document.querySelectorAll('[data-ag-cs-thought-scroll]').forEach((el) => {
      el.removeAttribute('data-ag-cs-thought-scroll');
    });
  }

  function canAutoExpandThoughtsInForeground() {
    if (typeof document === 'undefined') return false;
    if (document.visibilityState === 'hidden') return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    const activeTag = String(document.activeElement?.tagName || '').toUpperCase();
    if (activeTag === 'IFRAME') return false;
    return true;
  }

  function syncThoughtAutoExpand(triggers) {
    if (runtime.destroyed || !isThoughtAutoExpandEnabled()) {
      pendingThoughtAutoExpand = false;
      return;
    }
    thoughtAutoExpandMounted = true;
    const list = triggers || document.querySelectorAll(THOUGHT_TR_TRIGGER_SEL);
    const now = Date.now();
    const canClick = canAutoExpandThoughtsInForeground();
    let deferredForFocus = false;
    let expandedThisPass = 0;
    let needRetryMs = 0;
    for (const triggerBtn of list) {
      if (!triggerBtn || !triggerBtn.isConnected || runtime.isOwnPluginNode(triggerBtn)) continue;
      const expanded = triggerBtn.getAttribute('aria-expanded') === 'true';
      const thinking = isThinkingInProgress(triggerBtn);
      const st = thoughtExpandState.get(triggerBtn) || { attempts: 0, lastAt: 0, wasThinking: false };
      if (thinking) {
        st.wasThinking = true;
      }
      if (expanded) {
        thoughtExpandState.set(triggerBtn, st);
        continue;
      }
      if (thoughtUserCollapsed.has(triggerBtn)) {
        st.wasThinking = false;
        thoughtExpandState.set(triggerBtn, st);
        continue;
      }
      const justFinishedThinking = st.wasThinking && !thinking;
      if (justFinishedThinking) {
        st.attempts = 0;
        st.wasThinking = false;
      }
      if (st.attempts >= 2) {
        thoughtExpandState.set(triggerBtn, st);
        continue;
      }
      if (!canClick) {
        deferredForFocus = true;
        thoughtExpandState.set(triggerBtn, st);
        continue;
      }
      const sinceLast = now - st.lastAt;
      if (st.lastAt > 0 && sinceLast < THOUGHT_AUTO_EXPAND_COOLDOWN_MS) {
        const wait = THOUGHT_AUTO_EXPAND_COOLDOWN_MS - sinceLast + 30;
        needRetryMs = needRetryMs ? Math.min(needRetryMs, wait) : wait;
        thoughtExpandState.set(triggerBtn, st);
        continue;
      }
      if (expandedThisPass >= THOUGHT_AUTO_EXPAND_BATCH) {
        needRetryMs = needRetryMs ? Math.min(needRetryMs, 90) : 90;
        break;
      }
      st.attempts += 1;
      st.lastAt = now;
      thoughtExpandState.set(triggerBtn, st);
      if (clickThoughtTriggerProgrammatically(triggerBtn)) {
        expandedThisPass += 1;
      }
    }
    if (deferredForFocus) {
      pendingThoughtAutoExpand = true;
    } else if (canClick) {
      pendingThoughtAutoExpand = false;
    }
    if (needRetryMs > 0 && !thoughtAutoExpandTimer && !runtime.destroyed) {
      thoughtAutoExpandTimer = setTimeout(() => {
        thoughtAutoExpandTimer = null;
        if (!runtime.destroyed && isThoughtAutoExpandEnabled()) {
          syncThoughtAutoExpand();
          if (isThoughtTranslateEnabled()) scheduleSync();
        }
      }, needRetryMs);
    }
    if (expandedThisPass > 0 && !runtime.destroyed) {
      scheduleSync();
      if (!thoughtAutoExpandPostTimer && isThoughtTranslateEnabled()) {
        thoughtAutoExpandPostTimer = setTimeout(() => {
          thoughtAutoExpandPostTimer = null;
          if (!runtime.destroyed && isThoughtTranslateEnabled()) {
            syncThoughtTranslateButtons();
          }
        }, 180);
      }
    }
  }

  function flushPendingThoughtAutoExpand() {
    if (!pendingThoughtAutoExpand || runtime.destroyed || !isThoughtAutoExpandEnabled()) {
      pendingThoughtAutoExpand = false;
      return;
    }
    if (!canAutoExpandThoughtsInForeground()) return;
    pendingThoughtAutoExpand = false;
    syncThoughtAutoExpand();
    if (isThoughtTranslateEnabled()) scheduleSync();
  }

  function teardownThoughtAutoExpand() {
    thoughtAutoExpandMounted = false;
    pendingThoughtAutoExpand = false;
    if (thoughtAutoExpandTimer) {
      clearTimeout(thoughtAutoExpandTimer);
      thoughtAutoExpandTimer = null;
    }
    if (thoughtAutoExpandPostTimer) {
      clearTimeout(thoughtAutoExpandPostTimer);
      thoughtAutoExpandPostTimer = null;
    }
    thoughtUserCollapsed = new WeakSet();
    thoughtExpandState = new WeakMap();
    if (!isThoughtTranslateEnabled() || runtime.destroyed) {
      clearAllThoughtScrollClamps();
    }
  }

  function computeThoughtTimeoutMs(textLength) {
    const effectiveLen = Math.min(Math.max(0, Math.trunc(Number(textLength) || 0)), THOUGHT_TR_MAX_CHARS);
    const estimatedChunks = effectiveLen > THOUGHT_TR_CHUNK_THRESHOLD_CHARS
      ? Math.ceil(effectiveLen / 3600)
      : 1;
    const chunkLen = estimatedChunks > 1
      ? Math.min(THOUGHT_TR_CHUNK_THRESHOLD_CHARS, Math.ceil(effectiveLen / estimatedChunks))
      : effectiveLen;
    const attemptTimeoutMs = Math.min(
      THOUGHT_TR_MAX_ATTEMPT_TIMEOUT_MS,
      Math.max(THOUGHT_TR_BASE_TIMEOUT_MS, Math.round(THOUGHT_TR_BASE_TIMEOUT_MS + Math.max(0, chunkLen - 600) * 5.5))
    );
    const waves = Math.ceil(estimatedChunks / 2);
    const singleChunkMaxTotalMs = 55000;
    const totalTimeoutMs = estimatedChunks > 1
      ? Math.min(THOUGHT_TR_MAX_TOTAL_TIMEOUT_MS, Math.max(singleChunkMaxTotalMs, Math.round(attemptTimeoutMs * waves * 1.45)))
      : Math.min(singleChunkMaxTotalMs, Math.max(22000, Math.round(attemptTimeoutMs * 1.8)));
    return totalTimeoutMs + THOUGHT_TR_FRONTEND_BUFFER_MS;
  }

  function formatCharCount(n) {
    const num = Math.max(0, Math.trunc(Number(n) || 0));
    try {
      return num.toLocaleString('en-US');
    } catch {
      return String(num);
    }
  }

  function getThoughtTranslateStrings(lang = getLang()) {
    if (lang === 'zh-TW') {
      return {
        btnIdle: '譯',
        btnOrig: '原文',
        btnLoading: '翻譯中',
        btnTitle: '翻譯思考摘要',
        btnOrigTitle: '隱藏譯文，顯示原文',
        waitingThinking: '等待思考完成',
        modeBilingual: '雙語',
        modeOnlyTr: '僅譯文',
        retranslate: '重譯',
        cachedTag: '快取',
        suffixTr: '譯文',
        errorTip: '翻譯失敗',
        errorTitle: '翻譯失敗，請稍後重試',
        errTimeout: '翻譯逾時',
        errTimeoutTitle: '翻譯逾時，可稍後重試或在設定中配置長文模型',
        errRateLimit: '請求限流',
        errRateLimitTitle: '介面觸發頻率限制 (429)，請稍後再試',
        errAuth: '驗證失敗',
        errAuthTitle: 'API Key 無效或無權限，請在 Studio 設定中檢查',
        errNetwork: '網路中斷',
        errNetworkTitle: '網路連線異常，請檢查網路或代理設定',
        errUpstream: '服務繁忙',
        errUpstreamTitle: '上游模型服務暫時不可用 (5xx)，請稍後重試',
        errConfig: '設定異常',
        errConfigTitle: '翻譯服務設定不完整，請在 Studio 設定中檢查',
        errEmpty: '譯文為空',
        errEmptyTitle: '模型未回傳有效譯文，可重試或切換模型',
        truncatedNote: (orig, tr) => `內容較長（共 ${formatCharCount(orig)} 字），已翻譯前 ${formatCharCount(tr)} 字；點擊右上角「原文」可查看完整內容`,
        emptyTip: '無可翻譯內容',
      };
    }
    if (lang === 'yue') {
      return {
        btnIdle: '譯',
        btnOrig: '原文',
        btnLoading: '翻譯緊',
        btnTitle: '翻譯思考摘要',
        btnOrigTitle: '收起譯文，睇返原文',
        waitingThinking: '等緊思考完成',
        modeBilingual: '雙語',
        modeOnlyTr: '淨睇譯文',
        retranslate: '重譯',
        cachedTag: '快取',
        suffixTr: '譯文',
        errorTip: '翻譯失敗',
        errorTitle: '翻譯失敗，請遲啲再試',
        errTimeout: '翻譯超時',
        errTimeoutTitle: '翻譯超時，可以遲啲再試或者喺設定揀長文模型',
        errRateLimit: '請求限流',
        errRateLimitTitle: '介面觸發頻率限制 (429)，請稍後再試',
        errAuth: '驗證失敗',
        errAuthTitle: 'API Key 無效或者冇權限，請喺 Studio 設定檢查',
        errNetwork: '網絡中斷',
        errNetworkTitle: '網絡連線異常，請檢查網絡或者代理設定',
        errUpstream: '服務繁忙',
        errUpstreamTitle: '上游模型服務暫時唔可用 (5xx)，請稍後再試',
        errConfig: '設定異常',
        errConfigTitle: '翻譯服務設定唔完整，請喺 Studio 設定檢查',
        errEmpty: '譯文為空',
        errEmptyTitle: '模型冇返回有效譯文，可以重試或者換個模型',
        truncatedNote: (orig, tr) => `內容較長（共 ${formatCharCount(orig)} 字），已翻譯前 ${formatCharCount(tr)} 字；撳右上角「原文」可以睇完整內容`,
        emptyTip: '冇嘢好譯',
      };
    }
    if (lang === 'ja') {
      return {
        btnIdle: '訳',
        btnOrig: '原文',
        btnLoading: '翻訳中',
        btnTitle: '思考サマリーを翻訳',
        btnOrigTitle: '翻訳を隠して原文を表示',
        waitingThinking: '思考完了を待機中',
        modeBilingual: '対訳',
        modeOnlyTr: '訳文のみ',
        retranslate: '再翻訳',
        cachedTag: 'キャッシュ',
        suffixTr: '訳文',
        errorTip: '翻訳失敗',
        errorTitle: '翻訳に失敗しました。しばらくしてから再試行してください',
        errTimeout: 'タイムアウト',
        errTimeoutTitle: '翻訳がタイムアウトしました。再試行するか長文モデルを設定してください',
        errRateLimit: '回数制限',
        errRateLimitTitle: 'レート制限 (429) に達しました。少し待ってから再試行してください',
        errAuth: '認証エラー',
        errAuthTitle: 'API キーが無効または権限不足です。Studio 設定を確認してください',
        errNetwork: '通信エラー',
        errNetworkTitle: 'ネットワーク接続に失敗しました。回線やプロキシをご確認ください',
        errUpstream: 'サービス混雑',
        errUpstreamTitle: '翻訳サービス側で一時的なエラー (5xx) が発生しました',
        errConfig: '設定エラー',
        errConfigTitle: '翻訳サービスの設定が不完全です。Studio 設定を確認してください',
        errEmpty: '空の応答',
        errEmptyTitle: '有効な訳文が返されませんでした。再試行またはモデル切替をお試しください',
        truncatedNote: (orig, tr) => `長文のため（全 ${formatCharCount(orig)} 文字）、先頭 ${formatCharCount(tr)} 文字を翻訳しました。「原文」で全文を確認できます。`,
        emptyTip: '翻訳対象なし',
      };
    }
    if (lang === 'en') {
      return {
        btnIdle: 'Tr',
        btnOrig: 'Orig',
        btnLoading: 'Translating',
        btnTitle: 'Translate thought summary',
        btnOrigTitle: 'Hide translation and show original',
        waitingThinking: 'Wait for thinking',
        modeBilingual: 'Bilingual',
        modeOnlyTr: 'Trans only',
        retranslate: 'Retry',
        cachedTag: 'cached',
        suffixTr: 'Translation',
        errorTip: 'Failed',
        errorTitle: 'Translation failed. Please try again.',
        errTimeout: 'Timed out',
        errTimeoutTitle: 'Translation timed out. Retry or configure a long-text model in Studio settings.',
        errRateLimit: 'Rate limited',
        errRateLimitTitle: 'Provider rate limit reached (429). Please try again shortly.',
        errAuth: 'Auth failed',
        errAuthTitle: 'API key is invalid or unauthorized. Check your translation settings in Studio.',
        errNetwork: 'Network err',
        errNetworkTitle: 'Network connection interrupted. Check your connection or proxy settings.',
        errUpstream: 'Service busy',
        errUpstreamTitle: 'Upstream provider returned a 5xx error. Please retry shortly.',
        errConfig: 'Config error',
        errConfigTitle: 'Translation settings are incomplete. Check Studio settings.',
        errEmpty: 'Empty reply',
        errEmptyTitle: 'Model returned an empty translation. Retry or switch models.',
        truncatedNote: (orig, tr) => `Long thought (${formatCharCount(orig)} chars): translated the first ${formatCharCount(tr)} chars. Click Orig to view full text.`,
        emptyTip: 'No content',
      };
    }
    return {
      btnIdle: '译',
      btnOrig: '原文',
      btnLoading: '翻译中',
      btnTitle: '翻译思考摘要',
      btnOrigTitle: '隐藏译文，显示原文',
      waitingThinking: '等待思考完成',
      modeBilingual: '双语',
      modeOnlyTr: '仅译文',
      retranslate: '重译',
      cachedTag: '缓存',
      suffixTr: '译文',
      errorTip: '翻译失败',
      errorTitle: '翻译失败，请稍后重试',
      errTimeout: '翻译超时',
      errTimeoutTitle: '翻译超时，可稍后重试或在设置中配置长文模型',
      errRateLimit: '请求限流',
      errRateLimitTitle: '接口触发频率限制 (429)，请稍后再试',
      errAuth: '鉴权失败',
      errAuthTitle: 'API Key 无效或无权限，请在 Studio 设置中检查',
      errNetwork: '网络中断',
      errNetworkTitle: '网络连接异常，请检查网络或代理设置',
      errUpstream: '服务繁忙',
      errUpstreamTitle: '上游模型服务暂时不可用 (5xx)，请稍后重试',
      errConfig: '配置异常',
      errConfigTitle: '翻译服务配置不完整，请在 Studio 设置中检查',
      errEmpty: '译文为空',
      errEmptyTitle: '模型未返回有效译文，可重试或切换模型',
      truncatedNote: (orig, tr) => `内容较长（共 ${formatCharCount(orig)} 字），已翻译前 ${formatCharCount(tr)} 字；点击右上角「原文」可查看完整内容`,
      emptyTip: '无可翻译内容',
    };
  }

  function hashThoughtText(text) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    const str = String(text || '');
    for (let i = 0; i < str.length; i += 1) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (c + i) & 0xffff;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${str.length}`;
  }

  function hydrateThoughtTranslateCache() {
    if (thoughtCacheHydrated) return;
    thoughtCacheHydrated = true;
    try {
      if (typeof sessionStorage === 'undefined') return;
      const raw = sessionStorage.getItem(THOUGHT_TR_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (!Array.isArray(item) || typeof item[0] !== 'string' || !item[1] || typeof item[1].translatedText !== 'string') {
          continue;
        }
        const [k, entry, ui] = item;
        if (!thoughtTranslateCache.has(k)) {
          thoughtTranslateCache.set(k, {
            translatedText: entry.translatedText,
            provider: entry.provider || 'google-gtx',
            modelUsed: entry.modelUsed || entry.provider || 'google-gtx',
            cached: true,
            latencyMs: Number(entry.latencyMs || 0),
            fallbackReason: entry.fallbackReason || '',
            truncated: Boolean(entry.truncated),
            originalLength: Number(entry.originalLength || 0),
            translatedLength: Number(entry.translatedLength || 0),
          });
        }
        if (ui && typeof ui === 'object' && !thoughtTranslateUiState.has(k)) {
          thoughtTranslateUiState.set(k, {
            translated: ui.translated !== false,
            visible: ui.visible !== false,
            bilingual: Boolean(ui.bilingual),
            userHidden: Boolean(ui.userHidden),
          });
        }
      }
    } catch {}
  }

  function flushPersistThoughtTranslateCache() {
    if (thoughtPersistTimer) {
      clearTimeout(thoughtPersistTimer);
      thoughtPersistTimer = null;
    }
    try {
      if (typeof sessionStorage === 'undefined') return;
      const entries = Array.from(thoughtTranslateCache.entries()).slice(-THOUGHT_TR_STORAGE_LIMIT);
      const payload = entries.map(([k, entry]) => {
        const ui = thoughtTranslateUiState.get(k);
        return [
          k,
          {
            translatedText: String(entry?.translatedText || '').slice(0, 16000),
            provider: entry?.provider || 'google-gtx',
            modelUsed: entry?.modelUsed || entry?.provider || 'google-gtx',
            truncated: Boolean(entry?.truncated),
            originalLength: Number(entry?.originalLength || 0),
            translatedLength: Number(entry?.translatedLength || 0),
          },
          ui
            ? {
                translated: Boolean(ui.translated),
                visible: Boolean(ui.visible),
                bilingual: Boolean(ui.bilingual),
                userHidden: Boolean(ui.userHidden),
              }
            : null,
        ];
      });
      sessionStorage.setItem(THOUGHT_TR_STORAGE_KEY, JSON.stringify(payload));
    } catch {}
  }

  function schedulePersistThoughtTranslateCache() {
    if (thoughtPersistTimer) return;
    thoughtPersistTimer = setTimeout(() => {
      flushPersistThoughtTranslateCache();
    }, 120);
  }

  function setThoughtTranslateCache(cacheKey, entry) {
    if (thoughtTranslateCache.has(cacheKey)) {
      thoughtTranslateCache.delete(cacheKey);
    } else if (thoughtTranslateCache.size >= THOUGHT_TR_CACHE_LIMIT) {
      const oldestKey = thoughtTranslateCache.keys().next().value;
      if (oldestKey !== undefined) {
        thoughtTranslateCache.delete(oldestKey);
        thoughtTranslateUiState.delete(oldestKey);
      }
    }
    thoughtTranslateCache.set(cacheKey, entry);
    schedulePersistThoughtTranslateCache();
  }

  function isThinkingInProgress(triggerBtn) {
    const raw = String(triggerBtn?.textContent || '').trim();
    if (/^(?:Thinking\b|思考中|正在思考)/i.test(raw)) return true;
    if (triggerBtn && triggerBtn.querySelector('.shimmer-active, .animate-pulse, .animate-shimmer')) {
      return true;
    }
    return false;
  }

  function trackThoughtStability(parentEl, triggerBtn, cacheKey) {
    const now = Date.now();
    const sig = `${String(triggerBtn?.textContent || '').trim()}::${cacheKey}`;
    const prev = thoughtStabilityMap.get(parentEl);
    if (!prev || prev.sig !== sig) {
      thoughtStabilityMap.set(parentEl, { sig, changedAt: now });
      return 0;
    }
    return now - prev.changedAt;
  }

  function findThoughtMarkdownRoot(triggerBtn, body = runtime.findCollapsibleBodyForTrigger(triggerBtn)) {
    if (!body || triggerBtn?.getAttribute('data-testid') !== 'thinking-collapsible-trigger' ||
        body.closest?.('[data-testid="planner-response-text"], .planner-response-text')) return null;
    if (body.matches?.('div[data-markdown-root]')) return body;
    const roots = body.querySelectorAll('div[data-markdown-root]');
    for (const r of roots) {
      if (!r.closest('.' + THOUGHT_TR_BOX_CLS + ', [data-testid="planner-response-text"], .planner-response-text')) return r;
    }
    return null;
  }

  function readThoughtNodeText(node, inPre, inInlineCode) {
    if (!node) return '';
    if (node.nodeType === 3 || node.nodeType === 4) {
      return String(node.nodeValue ?? node.textContent ?? '');
    }
    if (node.nodeType !== 1) return '';
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'STYLE' || tag === 'SCRIPT') return '';
    const nextInPre = inPre || tag === 'PRE';
    const isInlineCode = tag === 'CODE' && !inPre && !inInlineCode;
    let out = '';
    const childNodes = node.childNodes;
    if (childNodes && childNodes.length > 0) {
      for (let i = 0; i < childNodes.length; i += 1) {
        out += readThoughtNodeText(childNodes[i], nextInPre, inInlineCode || isInlineCode);
      }
    } else if (!node.children || node.children.length === 0) {
      out = String(node.textContent || '');
    } else {
      for (let i = 0; i < node.children.length; i += 1) {
        out += readThoughtNodeText(node.children[i], nextInPre, inInlineCode || isInlineCode);
      }
    }
    if (isInlineCode && out && !out.startsWith('`')) {
      return '`' + out + '`';
    }
    return out;
  }

  function extractThoughtSourceText(mdRoot) {
    if (!mdRoot) return '';
    const blocks = [];
    function walk(node, inPre) {
      if (!node || node.nodeType !== 1) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'STYLE' || tag === 'SCRIPT') return;
      const nextInPre = inPre || tag === 'PRE';
      const children = node.children || [];
      if (THOUGHT_BLOCK_TAGS.has(tag)) {
        let hasInnerBlock = false;
        for (let i = 0; i < children.length; i += 1) {
          const cTag = String(children[i]?.tagName || '').toUpperCase();
          if (THOUGHT_BLOCK_TAGS.has(cTag) || cTag === 'UL' || cTag === 'OL') {
            hasInnerBlock = true;
            break;
          }
        }
        if (hasInnerBlock) {
          for (let i = 0; i < children.length; i += 1) walk(children[i], nextInPre);
        } else {
          const txt = readThoughtNodeText(node, inPre, false).replace(/\r\n/g, '\n').trim();
          if (txt) blocks.push(txt);
        }
        return;
      }
      for (let i = 0; i < children.length; i += 1) walk(children[i], nextInPre);
    }
    walk(mdRoot, false);
    if (blocks.length > 0) return blocks.join('\n\n');
    return readThoughtNodeText(mdRoot, false, false)
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function invalidateThoughtSources(records) {
    for (const { target } of records) {
      for (let node = target; node; node = node.parentNode) {
        const entry = thoughtSourceCache.get(node);
        if (entry) entry.dirty = true;
      }
    }
  }

  function getThoughtSourceSnapshot(mdRoot) {
    if (!mdRoot) return { text: '', hash: '' };
    // Tag order + aggregate text misses text moving across identical paragraph/code
    // boundaries. Observe only source roots; unchanged snapshots need no DOM walk.
    if (!thoughtSourceObserver && typeof MutationObserver === 'function' &&
        typeof MutationObserver.prototype.takeRecords === 'function') {
      thoughtSourceObserver = new MutationObserver(invalidateThoughtSources);
    }
    if (thoughtSourceObserver) {
      // A response can arrive before the observer's microtask.
      invalidateThoughtSources(thoughtSourceObserver.takeRecords());
      const cached = thoughtSourceCache.get(mdRoot);
      if (cached && !cached.dirty) return cached.snapshot;
      if (!cached) thoughtSourceObserver.observe(mdRoot, { subtree: true, childList: true, characterData: true });
    }
    const text = extractThoughtSourceText(mdRoot);
    const snapshot = { text, hash: text ? hashThoughtText(text) : '' };
    if (thoughtSourceObserver) thoughtSourceCache.set(mdRoot, { snapshot, dirty: false });
    return snapshot;
  }

  function formatThoughtProviderBadge(entry, lang = getLang()) {
    const model = String(entry?.modelUsed || '').trim();
    const provider = String(entry?.provider || '').trim();
    const isEn = lang === 'en';
    const isJa = lang === 'ja';
    const isTrad = lang === 'zh-TW' || lang === 'yue';
    if (provider === 'openai-compatible') return model || 'OpenAI-compatible';
    const isGtx = provider === 'google-gtx' || model === 'google-gtx';
    if (isGtx) {
      return isEn ? 'Google' : isJa ? 'Google 翻訳' : isTrad ? 'Google 機翻' : 'Google 机翻';
    }
    if (/gemma-4-26b/i.test(model)) return 'Gemma 4 26B';
    if (/gemma-4-31b/i.test(model)) return 'Gemma 4 31B';
    if (/gemini-3\.5-flash-lite/i.test(model)) return 'Gemini 3.5 Flash Lite';
    if (/gemini-3\.1-flash-lite/i.test(model)) return 'Gemini 3.1 Flash Lite';
    return model || 'AI Studio';
  }

  function appendThoughtInlineText(el, text) {
    const src = String(text || '');
    const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
    let lastIdx = 0;
    let m;
    while ((m = tokenRe.exec(src)) !== null) {
      if (m.index > lastIdx) {
        el.appendChild(document.createTextNode(src.slice(lastIdx, m.index)));
      }
      const tok = m[0];
      if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
        const code = document.createElement('code');
        code.className = 'ag-cs-thought-tr-code';
        code.textContent = tok.slice(1, -1);
        el.appendChild(code);
      } else if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
        const strong = document.createElement('strong');
        strong.textContent = tok.slice(2, -2);
        el.appendChild(strong);
      } else {
        el.appendChild(document.createTextNode(tok));
      }
      lastIdx = m.index + tok.length;
    }
    if (lastIdx < src.length) {
      el.appendChild(document.createTextNode(src.slice(lastIdx)));
    }
  }

  function sendCancelThoughtTranslation(requestId, { all = false } = {}) {
    try {
      const bindingName = runtime.cfg.binding || '__agClaudeStudioSetting';
      const bindingFn = window[bindingName];
      if (typeof bindingFn !== 'function') return;
      const payload = all
        ? { action: 'cancelTranslateText', all: true }
        : { action: 'cancelTranslateText', requestId: String(requestId || '') };
      if (!all && !payload.requestId) return;
      bindingFn(JSON.stringify(payload));
    } catch {}
  }

  function classifyThoughtClientErrorCategory(err) {
    const direct = String(err?.errorCategory || '').trim().toLowerCase();
    if (direct) return direct;
    const code = String(err?.errorCode || err?.message || '').trim().toLowerCase();
    if (code === 'timeout' || code === 'gtx_timeout') return 'timeout';
    if (code === 'http_429' || code === 'gtx_http_429') return 'rate_limit';
    if (code === 'http_401' || code === 'http_403' || code === 'gtx_http_401' || code === 'gtx_http_403') return 'auth';
    if (/^(?:gtx_)?http_5\d\d$/.test(code)) return 'upstream_5xx';
    if (code === 'network_error' || code === 'fetch_unavailable' || code === 'watcher_no_ack' || code === 'binding_unavailable') {
      return 'network';
    }
    if (code.startsWith('invalid_openai_') || code === 'invalid_provider' || code === 'invalid_translate_config') {
      return 'config';
    }
    if (code === 'empty_response' || code === 'empty_translation' || code === 'gtx_empty_response' || code === 'invalid_response') {
      return 'empty';
    }
    return 'unknown';
  }

  function resolveThoughtErrorTip(err, s) {
    const category = classifyThoughtClientErrorCategory(err);
    if (category === 'timeout') return { label: s.errTimeout || s.errorTip, title: s.errTimeoutTitle || s.errorTitle || s.errorTip };
    if (category === 'rate_limit') return { label: s.errRateLimit || s.errorTip, title: s.errRateLimitTitle || s.errorTitle || s.errorTip };
    if (category === 'auth') return { label: s.errAuth || s.errorTip, title: s.errAuthTitle || s.errorTitle || s.errorTip };
    if (category === 'network') return { label: s.errNetwork || s.errorTip, title: s.errNetworkTitle || s.errorTitle || s.errorTip };
    if (category === 'upstream_5xx') return { label: s.errUpstream || s.errorTip, title: s.errUpstreamTitle || s.errorTitle || s.errorTip };
    if (category === 'config') return { label: s.errConfig || s.errorTip, title: s.errConfigTitle || s.errorTitle || s.errorTip };
    if (category === 'empty') return { label: s.errEmpty || s.errorTip, title: s.errEmptyTitle || s.errorTitle || s.errorTip };
    return { label: s.errorTip, title: s.errorTitle || s.errorTip };
  }

  async function requestThoughtTranslation(text, targetLang, { force = false, gen = thoughtTranslateGen } = {}) {
    if (!isThoughtTranslateGenValid(gen)) {
      throw createThoughtCancelledError('disabled');
    }
    const bindingName = runtime.cfg.binding || '__agClaudeStudioSetting';
    const bindingFn = window[bindingName];
    // Only the watcher knows the configured provider. Even on timeout, never send
    // a thought to a different service from the renderer.
    if (typeof bindingFn !== 'function') {
      const err = new Error('binding_unavailable');
      err.errorCode = 'binding_unavailable';
      err.errorCategory = 'network';
      throw err;
    }
    const requestId = `tr_${Date.now().toString(36)}_${++thoughtTrSeq}`;
    const timeoutMs = computeThoughtTimeoutMs(text.length);
    const scene = text.length >= THOUGHT_TR_LONG_THRESHOLD_CHARS ? 'thought-long' : 'thought';
    const res = await new Promise((resolve, reject) => {
      const entry = {
        resolve,
        reject,
        timer: null,
        ackTimer: null,
      };
      entry.ackTimer = setTimeout(() => {
        if (entry.timer) clearTimeout(entry.timer);
        pendingThoughtTranslates.delete(requestId);
        sendCancelThoughtTranslation(requestId);
        const err = new Error('watcher_no_ack');
        err.errorCode = 'watcher_no_ack';
        err.errorCategory = 'network';
        reject(err);
      }, 1200);
      entry.timer = setTimeout(() => {
        if (entry.ackTimer) clearTimeout(entry.ackTimer);
        pendingThoughtTranslates.delete(requestId);
        sendCancelThoughtTranslation(requestId);
        const err = new Error('timeout');
        err.errorCode = 'timeout';
        err.errorCategory = 'timeout';
        reject(err);
      }, timeoutMs);
      pendingThoughtTranslates.set(requestId, entry);
      try {
        bindingFn(
          JSON.stringify({
            action: 'translateText',
            requestId,
            text,
            targetLang,
            scene,
            force: Boolean(force),
          })
        );
      } catch (err) {
        if (entry.ackTimer) clearTimeout(entry.ackTimer);
        if (entry.timer) clearTimeout(entry.timer);
        pendingThoughtTranslates.delete(requestId);
        reject(err);
      }
    });
    if (!isThoughtTranslateGenValid(gen)) {
      throw createThoughtCancelledError('stale_gen');
    }
    if (res?.cancelled === true || res?.error === 'thought_translate_disabled' || res?.error === 'cancelled') {
      throw createThoughtCancelledError(res?.error || 'cancelled');
    }
    if (res && res.ok && typeof res.translatedText === 'string' && res.translatedText.trim()) {
      return res;
    }
    const err = new Error(res?.error || 'translation_failed');
    err.errorCode = typeof res?.error === 'string' ? res.error : 'translation_failed';
    err.errorCategory = typeof res?.errorCategory === 'string' ? res.errorCategory : '';
    throw err;
  }

  function setThoughtBtnVisual(btn, state, tipText, tipTitle) {
    if (!btn) return;
    if (state !== 'tip' && btn._agCsTipTimer) {
      clearTimeout(btn._agCsTipTimer);
      btn._agCsTipTimer = null;
    }
    const s = getThoughtTranslateStrings(getLang());
    btn.classList.toggle('is-loading', state === 'loading');
    btn.classList.toggle('is-active', state === 'active');
    btn.classList.toggle('is-tip', state === 'tip');
    btn.disabled = state === 'loading';
    if (state === 'loading') {
      btn.textContent = s.btnLoading;
      btn.title = s.btnTitle;
    } else if (state === 'tip' && tipText) {
      btn.textContent = tipText;
      btn.title = tipTitle || tipText;
    } else if (state === 'active') {
      btn.textContent = s.btnOrig;
      btn.title = s.btnOrigTitle;
    } else {
      btn.textContent = s.btnIdle;
      btn.title = s.btnTitle;
    }
  }

  function flashThoughtBtnTip(btn, tipText, restoreState, { title = '', durationMs = 1800 } = {}) {
    if (!btn) return;
    if (btn._agCsTipTimer) {
      clearTimeout(btn._agCsTipTimer);
      btn._agCsTipTimer = null;
    }
    setThoughtBtnVisual(btn, 'tip', tipText, title || tipText);
    btn._agCsTipTimer = setTimeout(() => {
      btn._agCsTipTimer = null;
      if (btn.isConnected) {
        setThoughtBtnVisual(btn, restoreState || 'idle');
      }
    }, Math.max(800, Number(durationMs) || 1800));
  }

  function waitForThoughtMarkdownRoot(triggerBtn, maxMs = 500) {
    return new Promise((resolve) => {
      const existing = findThoughtMarkdownRoot(triggerBtn);
      if (existing) {
        resolve(existing);
        return;
      }
      const start = Date.now();
      const iv = setInterval(() => {
        const found = findThoughtMarkdownRoot(triggerBtn);
        if (found || Date.now() - start >= maxMs || runtime.destroyed || !triggerBtn.isConnected) {
          clearInterval(iv);
          resolve(found || null);
        }
      }, 40);
    });
  }

  function appendThoughtParagraphs(container, paragraphs, clsName) {
    for (const para of paragraphs) {
      const p = document.createElement('p');
      p.className = clsName;
      const lines = para.split('\n');
      lines.forEach((line, idx) => {
        if (idx > 0) p.appendChild(document.createElement('br'));
        appendThoughtInlineText(p, line);
      });
      container.appendChild(p);
    }
  }

  function getThoughtBarElements(parentEl) {
    if (!parentEl) return { bar: null, meta: null, btn: null };
    const bar = parentEl.querySelector(':scope > .' + THOUGHT_TR_BAR_CLS);
    const meta = bar ? bar.querySelector(':scope > .' + THOUGHT_TR_META_CLS) : null;
    const btn = bar
      ? bar.querySelector(':scope > .' + THOUGHT_TR_BTN_CLS)
      : parentEl.querySelector(':scope > .' + THOUGHT_TR_BTN_CLS);
    return { bar, meta, btn };
  }

  function clearThoughtHeaderMeta(parentEl) {
    const { meta } = getThoughtBarElements(parentEl);
    if (!meta) return;
    meta.hidden = true;
    meta.textContent = '';
  }

  function renderThoughtHeaderMeta(parentEl, mdRoot, btn, cacheKey, entry, uiState) {
    const { meta } = getThoughtBarElements(parentEl);
    if (!meta) return;
    if (!uiState || !uiState.visible || !entry) {
      meta.hidden = true;
      meta.textContent = '';
      return;
    }
    const lang = getLang();
    const s = getThoughtTranslateStrings(lang);
    meta.textContent = '';

    const badge = document.createElement('span');
    badge.className = 'ag-cs-thought-tr-badge';
    if (entry?.provider === 'ai-studio' || entry?.provider === 'openai-compatible') badge.classList.add('is-ai');
    badge.textContent = formatThoughtProviderBadge(entry, lang);
    badge.title = badge.textContent;

    const sep1 = document.createElement('span');
    sep1.className = 'ag-cs-thought-tr-sep';
    sep1.setAttribute('aria-hidden', 'true');
    sep1.textContent = '·';

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'ag-cs-thought-tr-act';
    modeBtn.textContent = uiState.bilingual ? s.modeOnlyTr : s.modeBilingual;
    modeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (runtime.destroyed || !isThoughtTranslateEnabled()) return;
      uiState.bilingual = !uiState.bilingual;
      thoughtTranslateUiState.set(cacheKey, uiState);
      schedulePersistThoughtTranslateCache();
      mountOrUpdateThoughtBox(parentEl, mdRoot, btn, cacheKey, entry, uiState);
    });

    const sep2 = document.createElement('span');
    sep2.className = 'ag-cs-thought-tr-sep';
    sep2.setAttribute('aria-hidden', 'true');
    sep2.textContent = '·';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'ag-cs-thought-tr-act';
    retryBtn.textContent = s.retranslate;
    retryBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void executeThoughtTranslate(parentEl, btn, { force: true });
    });

    meta.append(badge, sep1, modeBtn, sep2, retryBtn);
    meta.hidden = false;
  }

  function releaseThoughtBox(root) {
    mountedThoughtBoxes.get(root)?.remove();
    mountedThoughtBoxes.delete(root);
    root.classList.remove(THOUGHT_TR_ORIG_HIDDEN_CLS);
  }

  function getMountedThoughtBox(root) {
    const box = mountedThoughtBoxes.get(root);
    if (box && box.parentElement !== root.parentElement) {
      releaseThoughtBox(root);
      return null;
    }
    return box;
  }

  function mountOrUpdateThoughtBox(parentEl, mdRoot, btn, cacheKey, entry, uiState) {
    if (!mdRoot || !mdRoot.parentElement || runtime.destroyed || !isThoughtTranslateEnabled()) return null;
    let box = getMountedThoughtBox(mdRoot);
    if (!box) {
      box = document.createElement('div');
      box.className = THOUGHT_TR_BOX_CLS;
      mountedThoughtBoxes.set(mdRoot, box);
      box.setAttribute('data-ag-cs-i18n-ignore', '1');
      box.setAttribute('data-ag-no-i18n', '1');
      if (mdRoot.nextSibling) {
        mdRoot.parentElement.insertBefore(box, mdRoot.nextSibling);
      } else {
        mdRoot.parentElement.appendChild(box);
      }
    }
    box.setAttribute('data-ag-cs-cache-key', cacheKey);
    box.classList.toggle('is-bilingual', Boolean(uiState.bilingual));
    box.textContent = '';

    const body = document.createElement('div');
    body.className = 'ag-cs-thought-tr-body';
    const rawTranslated = String(entry?.translatedText || '').replace(/\r\n/g, '\n').trim();
    const trParasRaw = rawTranslated.split(/\n{2,}/).filter((p) => p.trim());
    const trParas = trParasRaw.length > 0 ? trParasRaw : rawTranslated ? [rawTranslated] : [];

    if (uiState.bilingual) {
      const rawOrig = getThoughtSourceSnapshot(mdRoot).text.replace(/\r\n/g, '\n').trim();
      const origParasRaw = rawOrig.split(/\n{2,}/).filter((p) => p.trim());
      const origParas = origParasRaw.length > 0 ? origParasRaw : rawOrig ? [rawOrig] : [];
      if (origParas.length > 0 && origParas.length === trParas.length) {
        for (let i = 0; i < trParas.length; i += 1) {
          const pair = document.createElement('div');
          pair.className = 'ag-cs-thought-tr-pair';
          appendThoughtParagraphs(pair, [origParas[i]], 'ag-cs-thought-tr-orig-p');
          appendThoughtParagraphs(pair, [trParas[i]], 'ag-cs-thought-tr-p');
          body.appendChild(pair);
        }
      } else {
        if (origParas.length > 0) {
          const origGroup = document.createElement('div');
          origGroup.className = 'ag-cs-thought-tr-orig-group';
          appendThoughtParagraphs(origGroup, origParas, 'ag-cs-thought-tr-orig-p');
          body.appendChild(origGroup);
        }
        const trGroup = document.createElement('div');
        trGroup.className = 'ag-cs-thought-tr-tr-group';
        appendThoughtParagraphs(trGroup, trParas, 'ag-cs-thought-tr-p');
        body.appendChild(trGroup);
      }
    } else {
      appendThoughtParagraphs(body, trParas, 'ag-cs-thought-tr-p');
    }

    if (entry?.truncated) {
      const s = getThoughtTranslateStrings(getLang());
      const note = document.createElement('div');
      note.className = 'ag-cs-thought-tr-trunc-note';
      const origLen = Number(entry.originalLength || 0) || THOUGHT_TR_MAX_CHARS;
      const trLen = Number(entry.translatedLength || 0) || THOUGHT_TR_MAX_CHARS;
      note.textContent = typeof s.truncatedNote === 'function' ? s.truncatedNote(origLen, trLen) : '';
      if (note.textContent) body.appendChild(note);
    }

    box.append(body);
    box.classList.toggle('is-hidden', !uiState.visible);
    mdRoot.classList.toggle(THOUGHT_TR_ORIG_HIDDEN_CLS, Boolean(uiState.visible));
    setThoughtBtnVisual(btn, uiState.visible ? 'active' : 'idle');
    renderThoughtHeaderMeta(parentEl, mdRoot, btn, cacheKey, entry, uiState);
    const scrollWrap = box.closest('.overflow-y-auto');
    if (scrollWrap && parentEl.contains(scrollWrap) && uiState.visible) {
      try {
        scrollWrap.scrollTop = 0;
      } catch {}
    }
    return box;
  }

  async function executeThoughtTranslate(parentEl, btn, { force = false, _retryDepth = 0 } = {}) {
    if (!parentEl || !btn || runtime.destroyed || !isThoughtTranslateEnabled()) return;
    const myGen = thoughtTranslateGen;
    hydrateThoughtTranslateCache();
    const triggerBtn = parentEl.querySelector(':scope > ' + THOUGHT_TR_TRIGGER_SEL);
    if (!triggerBtn) return;
    const lang = getLang();
    const s = getThoughtTranslateStrings(lang);

    if (isThinkingInProgress(triggerBtn)) {
      flashThoughtBtnTip(btn, s.waitingThinking, 'idle');
      return;
    }

    let mdRoot = findThoughtMarkdownRoot(triggerBtn);
    const expanded = triggerBtn.getAttribute('aria-expanded') === 'true';

    // If already translated and visible, clicking the top-right button toggles hide/show (unless force=true)
    if (!force && expanded && mdRoot) {
      const existingBox = getMountedThoughtBox(mdRoot);
      if (existingBox) {
        const cKey = existingBox.getAttribute('data-ag-cs-cache-key') || '';
        const st = thoughtTranslateUiState.get(cKey) || { translated: true, visible: true, bilingual: false };
        st.visible = !st.visible;
        st.userHidden = !st.visible;
        if (cKey) {
          thoughtTranslateUiState.set(cKey, st);
          schedulePersistThoughtTranslateCache();
        }
        existingBox.classList.toggle('is-hidden', !st.visible);
        mdRoot.classList.toggle(THOUGHT_TR_ORIG_HIDDEN_CLS, Boolean(st.visible));
        setThoughtBtnVisual(btn, st.visible ? 'active' : 'idle');
        if (st.visible && cKey && thoughtTranslateCache.has(cKey)) {
          renderThoughtHeaderMeta(parentEl, mdRoot, btn, cKey, thoughtTranslateCache.get(cKey), st);
        } else {
          clearThoughtHeaderMeta(parentEl);
        }
        return;
      }
    }

    if (!expanded || !mdRoot) {
      if (!expanded) clickThoughtTriggerProgrammatically(triggerBtn);
      mdRoot = await waitForThoughtMarkdownRoot(triggerBtn, 500);
      if (!isThoughtTranslateGenValid(myGen)) return;
      if (!mdRoot || !parentEl.isConnected) {
        flashThoughtBtnTip(btn, s.emptyTip, 'idle');
        return;
      }
    }

    const { text: sourceText, hash: sourceHash } = getThoughtSourceSnapshot(mdRoot);
    if (!sourceText) {
      flashThoughtBtnTip(btn, s.emptyTip, 'idle');
      return;
    }

    const cacheKey = `${lang}::${sourceHash}`;
    const prevUi = thoughtTranslateUiState.get(cacheKey);
    const uiState = {
      translated: true,
      visible: true,
      bilingual: Boolean(prevUi?.bilingual),
      userHidden: false,
    };

    if (!force && thoughtTranslateCache.has(cacheKey)) {
      const cachedEntry = { ...thoughtTranslateCache.get(cacheKey), cached: true };
      thoughtTranslateUiState.set(cacheKey, uiState);
      schedulePersistThoughtTranslateCache();
      mountOrUpdateThoughtBox(parentEl, mdRoot, btn, cacheKey, cachedEntry, uiState);
      return;
    }

    clearThoughtHeaderMeta(parentEl);
    setThoughtBtnVisual(btn, 'loading');
    let reqPromise = !force ? inFlightThoughtRequests.get(cacheKey) : null;
    const isOwner = !reqPromise;
    if (!reqPromise) {
      reqPromise = requestThoughtTranslation(sourceText, lang, { force, gen: myGen });
      inFlightThoughtRequests.set(cacheKey, reqPromise);
      reqPromise.finally(() => {
        if (inFlightThoughtRequests.get(cacheKey) === reqPromise) {
          inFlightThoughtRequests.delete(cacheKey);
        }
      }).catch(() => {});
    }

    try {
      const res = await reqPromise;
      if (!isThoughtTranslateGenValid(myGen)) return;
      const translatedText = String(res?.translatedText || '').trim();
      if (!translatedText) {
        throw new Error('empty_translation');
      }
      const entry = {
        translatedText,
        provider: res.provider || 'google-gtx',
        modelUsed: res.modelUsed || res.provider || 'google-gtx',
        cached: Boolean(res.cached),
        latencyMs: Number(res.latencyMs || 0),
        fallbackReason: res.fallbackReason || '',
        truncated: Boolean(res.truncated || sourceText.length > THOUGHT_TR_MAX_CHARS),
        originalLength: Number(res.originalLength || sourceText.length),
        translatedLength: Number(res.translatedLength || Math.min(sourceText.length, THOUGHT_TR_MAX_CHARS)),
      };
      if (!isThoughtTranslateGenValid(myGen)) return;
      // Persist translation into cache & UI state BEFORE checking DOM connectedness (but only while current gen is still active),
      // so collapsing an outer "Worked for Xs" or inner "Thought for Xs" block never loses the translation.
      setThoughtTranslateCache(cacheKey, entry);
      const latestUi = thoughtTranslateUiState.get(cacheKey);
      const effectiveUi = latestUi
        ? { ...latestUi, translated: true }
        : uiState;
      thoughtTranslateUiState.set(cacheKey, effectiveUi);
      flushPersistThoughtTranslateCache();

      if (!isThoughtTranslateGenValid(myGen)) return;
      if (!parentEl.isConnected) {
        // Original container unmounted (e.g. outer "Worked for Xs" auto-collapsed); sync any re-mounted DOM.
        scheduleSync();
        return;
      }
      const liveMdRoot = findThoughtMarkdownRoot(triggerBtn);
      if (!liveMdRoot) {
        if (btn.isConnected) setThoughtBtnVisual(btn, 'idle');
        return;
      }
      const { text: liveSourceText, hash: liveSourceHash } = getThoughtSourceSnapshot(liveMdRoot);
      if (lang !== getLang() || !liveSourceText || liveSourceHash !== sourceHash) {
        // Keep the result under its requested key, never paint it against a new source.
        const canRetry = liveSourceText && lang === getLang() && !force && isOwner && _retryDepth < 1
          && triggerBtn.getAttribute('aria-expanded') === 'true'
          && !inFlightThoughtRequests.has(`${lang}::${liveSourceHash}`);
        if (canRetry) {
          setThoughtBtnVisual(btn, 'idle');
          await executeThoughtTranslate(parentEl, btn, { force: true, _retryDepth: _retryDepth + 1 });
        } else {
          scheduleSync();
        }
        return;
      }
      mountOrUpdateThoughtBox(parentEl, liveMdRoot, btn, cacheKey, entry, effectiveUi);
    } catch (err) {
      if (isThoughtCancelledError(err) || !isThoughtTranslateGenValid(myGen)) return;
      if (btn.isConnected) {
        const tip = resolveThoughtErrorTip(err, s);
        flashThoughtBtnTip(btn, tip.label, 'idle', { title: tip.title, durationMs: 2800 });
      }
    }
  }

  function scheduleThoughtStabilityTimer(delayMs) {
    if (runtime.destroyed) return;
    const wait = Math.max(200, Math.round(Number(delayMs) || 250));
    const dueAt = Date.now() + wait;
    if (thoughtStabilityTimer && thoughtStabilityDueAt > 0 && thoughtStabilityDueAt <= dueAt + 60) {
      return;
    }
    if (thoughtStabilityTimer) {
      clearTimeout(thoughtStabilityTimer);
      thoughtStabilityTimer = null;
    }
    thoughtStabilityDueAt = dueAt;
    thoughtStabilityTimer = setTimeout(() => {
      thoughtStabilityTimer = null;
      thoughtStabilityDueAt = 0;
      if (!runtime.destroyed) syncThoughtTranslateButtons();
    }, wait);
  }

  function canAutoAttemptThoughtKey(cacheKey) {
    if (!cacheKey) return false;
    const rec = thoughtAutoAttempts.get(cacheKey);
    if (!rec) return true;
    if (rec.count >= THOUGHT_AUTO_MAX_ATTEMPTS) return false;
    if (Date.now() - rec.lastAt < THOUGHT_AUTO_FAIL_COOLDOWN_MS) return false;
    return true;
  }

  function recordAutoAttemptThoughtKey(cacheKey) {
    if (!cacheKey) return;
    if (thoughtAutoAttempts.size >= 400 && !thoughtAutoAttempts.has(cacheKey)) {
      const oldest = thoughtAutoAttempts.keys().next().value;
      if (oldest !== undefined) thoughtAutoAttempts.delete(oldest);
    }
    const prev = thoughtAutoAttempts.get(cacheKey);
    thoughtAutoAttempts.set(cacheKey, {
      count: (prev ? prev.count : 0) + 1,
      lastAt: Date.now(),
    });
  }

  function drainThoughtAutoQueue() {
    if (runtime.destroyed || thoughtAutoActive || !isThoughtTranslateEnabled() || runtime.cfg.thoughtAutoTranslate !== true) {
      return;
    }
    while (thoughtAutoQueue.length > 0) {
      const item = thoughtAutoQueue.shift();
      if (!item) continue;
      if (item.cacheKey) thoughtAutoQueued.delete(item.cacheKey);
      if (!item.parentEl?.isConnected || !item.btn?.isConnected) {
        // Parent unmounted (e.g. outer collapse/remount); let next sync re-enqueue without blacklisting.
        continue;
      }
      if (item.btn.classList.contains('is-loading')) continue;
      const trig = item.parentEl.querySelector(':scope > ' + THOUGHT_TR_TRIGGER_SEL);
      if (!trig || isThinkingInProgress(trig)) continue;
      if (trig.getAttribute('aria-expanded') !== 'true') {
        // Host may have just auto-collapsed right before auto-expand re-opens it; re-sync instead of dropping permanently.
        if (isThoughtAutoExpandEnabled() && !thoughtUserCollapsed.has(trig)) {
          scheduleSync();
        }
        continue;
      }
      const mdRoot = findThoughtMarkdownRoot(trig);
      if (!mdRoot) {
        scheduleThoughtStabilityTimer(260);
        continue;
      }
      const { text: liveSrc, hash: liveHash } = getThoughtSourceSnapshot(mdRoot);
      if (!liveSrc) continue;
      const liveKey = `${getLang()}::${liveHash}`;
      const existingBox = getMountedThoughtBox(mdRoot);
      if (existingBox && existingBox.getAttribute('data-ag-cs-cache-key') === liveKey) continue;
      const stableFor = trackThoughtStability(item.parentEl, trig, liveKey);
      if (stableFor < THOUGHT_AUTO_STABLE_MS) {
        scheduleThoughtStabilityTimer(THOUGHT_AUTO_STABLE_MS - stableFor + 80);
        continue;
      }
      const st = thoughtTranslateUiState.get(liveKey);
      if (st && st.userHidden) continue;
      if (!canAutoAttemptThoughtKey(liveKey)) continue;
      recordAutoAttemptThoughtKey(liveKey);
      const myGen = thoughtTranslateGen;
      thoughtAutoActive = true;
      void executeThoughtTranslate(item.parentEl, item.btn, { force: Boolean(existingBox) }).finally(() => {
        if (myGen !== thoughtTranslateGen) return;
        thoughtAutoActive = false;
        if (runtime.destroyed || !isThoughtTranslateEnabled() || runtime.cfg.thoughtAutoTranslate !== true) return;
        if (thoughtAutoQueue.length > 0) {
          if (thoughtAutoTimer) {
            clearTimeout(thoughtAutoTimer);
            thoughtAutoTimer = null;
          }
          thoughtAutoTimer = setTimeout(() => {
            thoughtAutoTimer = null;
            if (myGen !== thoughtTranslateGen) return;
            drainThoughtAutoQueue();
          }, 260);
        } else {
          scheduleThoughtStabilityTimer(320);
        }
      }).catch(() => {});
      return;
    }
  }

  function scheduleThoughtAutoTranslate(parentEl, btn, cacheKey) {
    if (!cacheKey || thoughtAutoQueued.has(cacheKey) || inFlightThoughtRequests.has(cacheKey)) return;
    if (!canAutoAttemptThoughtKey(cacheKey)) return;
    thoughtAutoQueued.add(cacheKey);
    thoughtAutoQueue.push({ parentEl, btn, cacheKey });
    if (thoughtAutoTimer || thoughtAutoActive) return;
    const myGen = thoughtTranslateGen;
    thoughtAutoTimer = setTimeout(() => {
      thoughtAutoTimer = null;
      if (myGen !== thoughtTranslateGen) return;
      drainThoughtAutoQueue();
    }, 280);
  }

  function hasActiveThoughtTranslateState() {
    return (
      thoughtTranslateMounted ||
      pendingThoughtTranslates.size > 0 ||
      inFlightThoughtRequests.size > 0 ||
      thoughtAutoActive ||
      thoughtAutoQueue.length > 0
    );
  }

  function syncThoughtTranslateButtons() {
    if (!isThoughtTranslateEnabled()) {
      if (hasActiveThoughtTranslateState()) {
        teardownThoughtTranslate();
      }
      return;
    }
    thoughtTranslateMounted = true;
    const triggers = document.querySelectorAll(THOUGHT_TR_TRIGGER_SEL);
    syncThoughtAutoExpand(triggers);
    const activeScrollClamps = new Set();
    const liveRoots = new Set(), liveBars = new Set();
    hydrateThoughtTranslateCache();
    const lang = getLang();
    const autoEnabled = isThoughtTranslateEnabled() && runtime.cfg.thoughtAutoTranslate === true;
    let minStabilityWaitMs = 0;
    const noteStabilityWait = (waitMs) => {
      const w = Math.max(200, Math.round(waitMs));
      if (!minStabilityWaitMs || w < minStabilityWaitMs) {
        minStabilityWaitMs = w;
      }
    };
    for (const triggerBtn of triggers) {
      const parentEl = triggerBtn.parentElement;
      if (!parentEl || runtime.isOwnPluginNode(parentEl)) continue;
      let { bar, meta, btn } = getThoughtBarElements(parentEl);
      const thinking = isThinkingInProgress(triggerBtn);
      const expanded = triggerBtn.getAttribute('aria-expanded') === 'true';
      const body = runtime.findCollapsibleBodyForTrigger(triggerBtn);
      if (expanded && !thinking) {
        if (body?.classList.contains('overflow-y-auto')) activeScrollClamps.add(body);
        const group = findAncestorToolGroupScroll(parentEl);
        if (group) activeScrollClamps.add(group);
      }
      if (!bar || !btn) {
        if (btn && !bar) btn.remove();
        bar = document.createElement('div');
        bar.className = THOUGHT_TR_BAR_CLS;
        bar.setAttribute('data-ag-cs-i18n-ignore', '1');
        bar.setAttribute('data-ag-no-i18n', '1');
        meta = document.createElement('div');
        meta.className = THOUGHT_TR_META_CLS;
        meta.hidden = true;
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = THOUGHT_TR_BTN_CLS;
        btn.setAttribute('data-ag-cs-i18n-ignore', '1');
        btn.setAttribute('data-ag-no-i18n', '1');
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void executeThoughtTranslate(parentEl, btn, { force: false });
        });
        bar.append(meta, btn);
        parentEl.appendChild(bar);
        mountedThoughtBars.add(bar);
        setThoughtBtnVisual(btn, 'idle');
      }
      liveBars.add(bar);
      btn.classList.toggle('is-thinking', thinking);

      // Auto-restore cached translation or enqueue auto-translate when expanded & finished
      const mdRoot = findThoughtMarkdownRoot(triggerBtn, body);
      if (mdRoot && !thinking) liveRoots.add(mdRoot);
      if (mdRoot && !btn._agCsTipTimer) {
        const existingBox = getMountedThoughtBox(mdRoot);
        const snapshot = !thinking ? getThoughtSourceSnapshot(mdRoot) : null;
        const src = snapshot ? snapshot.text : '';
        const cacheKey = src ? `${lang}::${snapshot.hash}` : '';
        const inFlight = Boolean(cacheKey && inFlightThoughtRequests.has(cacheKey));
        if (inFlight) {
          clearThoughtHeaderMeta(parentEl);
          setThoughtBtnVisual(btn, 'loading');
          continue;
        }
        if (btn.classList.contains('is-loading')) {
          setThoughtBtnVisual(btn, existingBox && !existingBox.classList.contains('is-hidden') ? 'active' : 'idle');
        }
        const staleBox = Boolean(
          existingBox && existingBox.getAttribute('data-ag-cs-cache-key') !== cacheKey
        );

        if (staleBox) {
          // New streaming paragraphs arrived after earlier translation: reveal full original & invalidate stale box.
          const wasVisible = !existingBox.classList.contains('is-hidden');
          releaseThoughtBox(mdRoot);
          clearThoughtHeaderMeta(parentEl);
          setThoughtBtnVisual(btn, 'idle');
          if (cacheKey && autoEnabled && wasVisible && triggerBtn.getAttribute('aria-expanded') === 'true') {
            const stableFor = trackThoughtStability(parentEl, triggerBtn, cacheKey);
            if (stableFor >= THOUGHT_AUTO_STABLE_MS) {
              scheduleThoughtAutoTranslate(parentEl, btn, cacheKey);
            } else {
              noteStabilityWait(THOUGHT_AUTO_STABLE_MS - stableFor + 80);
            }
          }
        } else if (!existingBox && !thinking && src) {
          const cached = thoughtTranslateCache.get(cacheKey);
          const uiState = thoughtTranslateUiState.get(cacheKey);
          if (cached && ((uiState && uiState.translated) || (autoEnabled && !(uiState && uiState.userHidden)))) {
            const nextUi = uiState || { translated: true, visible: true, bilingual: false, userHidden: false };
            thoughtTranslateUiState.set(cacheKey, nextUi);
            mountOrUpdateThoughtBox(parentEl, mdRoot, btn, cacheKey, { ...cached, cached: true }, nextUi);
          } else if (
            autoEnabled &&
            triggerBtn.getAttribute('aria-expanded') === 'true' &&
            !(uiState && uiState.userHidden) &&
            !/^[\s\d\p{P}\p{S}\u4e00-\u9fff]+$/u.test(src)
          ) {
            const stableFor = trackThoughtStability(parentEl, triggerBtn, cacheKey);
            if (stableFor >= THOUGHT_AUTO_STABLE_MS) {
              scheduleThoughtAutoTranslate(parentEl, btn, cacheKey);
            } else {
              noteStabilityWait(THOUGHT_AUTO_STABLE_MS - stableFor + 80);
            }
          }
        } else if (existingBox) {
          const isVisible = !existingBox.classList.contains('is-hidden');
          setThoughtBtnVisual(btn, isVisible ? 'active' : 'idle');
          if (isVisible) {
            const boxKey = existingBox.getAttribute('data-ag-cs-cache-key') || cacheKey;
            if (meta && meta.hidden && boxKey && thoughtTranslateCache.has(boxKey)) {
              const st = thoughtTranslateUiState.get(boxKey) || { translated: true, visible: true, bilingual: existingBox.classList.contains('is-bilingual') };
              renderThoughtHeaderMeta(parentEl, mdRoot, btn, boxKey, thoughtTranslateCache.get(boxKey), st);
            }
          } else {
            clearThoughtHeaderMeta(parentEl);
          }
        }
      } else if (!mdRoot && !btn.classList.contains('is-loading') && !btn._agCsTipTimer) {
        clearThoughtHeaderMeta(parentEl);
        setThoughtBtnVisual(btn, 'idle');
      }
    }
    for (const root of mountedThoughtBoxes.keys()) if (!liveRoots.has(root)) releaseThoughtBox(root);
    for (const bar of mountedThoughtBars) {
      if (!liveBars.has(bar)) {
        bar.remove();
        mountedThoughtBars.delete(bar);
      }
    }
    syncThoughtScrollClamps(activeScrollClamps);
    if (minStabilityWaitMs > 0) {
      scheduleThoughtStabilityTimer(minStabilityWaitMs);
    }
  }

  function teardownThoughtTranslate() {
    thoughtSourceObserver?.disconnect();
    thoughtSourceObserver = null;
    thoughtSourceCache = new WeakMap();
    for (const root of mountedThoughtBoxes.keys()) releaseThoughtBox(root);
    for (const bar of mountedThoughtBars) bar.remove();
    mountedThoughtBars.clear();
    thoughtTranslateMounted = false;
    thoughtTranslateGen += 1;
    if (thoughtPersistTimer) {
      flushPersistThoughtTranslateCache();
    }
    if (thoughtAutoTimer) {
      clearTimeout(thoughtAutoTimer);
      thoughtAutoTimer = null;
    }
    if (thoughtStabilityTimer) {
      clearTimeout(thoughtStabilityTimer);
      thoughtStabilityTimer = null;
    }
    thoughtStabilityDueAt = 0;
    thoughtAutoQueue.length = 0;
    thoughtAutoActive = false;
    thoughtAutoQueued.clear();
    thoughtAutoAttempts.clear();
    inFlightThoughtRequests.clear();
    for (const [reqId, pending] of pendingThoughtTranslates.entries()) {
      if (pending.ackTimer) clearTimeout(pending.ackTimer);
      if (pending.timer) clearTimeout(pending.timer);
      sendCancelThoughtTranslation(reqId);
      try {
        pending.reject(createThoughtCancelledError('teardown'));
      } catch {}
    }
    pendingThoughtTranslates.clear();
    document.querySelectorAll('.' + THOUGHT_TR_BTN_CLS).forEach((el) => {
      if (el._agCsTipTimer) clearTimeout(el._agCsTipTimer);
      el.remove();
    });
    document.querySelectorAll('.' + THOUGHT_TR_BAR_CLS).forEach((el) => el.remove());
    document.querySelectorAll('.' + THOUGHT_TR_BOX_CLS).forEach((el) => el.remove());
    document.querySelectorAll('.' + THOUGHT_TR_ORIG_HIDDEN_CLS).forEach((el) => {
      el.classList.remove(THOUGHT_TR_ORIG_HIDDEN_CLS);
    });
    if (!isThoughtAutoExpandEnabled()) {
      clearAllThoughtScrollClamps();
    }
  }

  function getThoughtTranslateSummary() {
    const triggers = document.querySelectorAll(THOUGHT_TR_TRIGGER_SEL);
    const thoughtCount = triggers.length;
    let expandedCount = 0;
    triggers.forEach((tr) => {
      if (tr.getAttribute('aria-expanded') === 'true') expandedCount += 1;
    });
    const buttonCount = document.querySelectorAll('.' + THOUGHT_TR_BTN_CLS).length;
    const boxes = document.querySelectorAll('.' + THOUGHT_TR_BOX_CLS);
    let visibleBoxCount = 0;
    boxes.forEach((b) => {
      if (!b.classList.contains('is-hidden')) visibleBoxCount += 1;
    });
    return {
      enabled: isThoughtTranslateEnabled(),
      autoExpand: isThoughtAutoExpandEnabled(),
      thoughtCount,
      expandedCount,
      buttonCount,
      translatedCount: boxes.length,
      visibleBoxCount,
      cacheSize: thoughtTranslateCache.size,
    };
  }

  return {
    pendingThoughtTranslates, createThoughtCancelledError, isThoughtTranslateEnabled,
    handleThoughtTriggerClick, flushPendingThoughtAutoExpand, teardownThoughtAutoExpand, hasActiveThoughtTranslateState,
    syncThoughtTranslateButtons, teardownThoughtTranslate, getThoughtTranslateSummary,
    get thoughtAutoExpandMounted() { return thoughtAutoExpandMounted; },
  };
});
