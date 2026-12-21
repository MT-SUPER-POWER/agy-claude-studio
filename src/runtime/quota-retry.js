(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createQuotaRetry(runtime) {
  const {
    quotaRetryCore, setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame, getLang, uiText, sameCascadeId, normalizeCascadeId,
    resolveCascadeId, findHostReduxStore, resolveActiveConversationIdForHost,
    isClaudeQuotaSlimStyleEnabled, isMascotEnabled, clearCardCrabLift, syncCrabClearance,
  } = runtime;

  // ── Quota Exhausted Banner Auto-Retry / Auto-Continue ──────────────────
  const QUOTA_RETRY_WRAP_CLS = quotaRetryCore?.WRAP_CLASS || 'ag-cs-quota-retry-wrap';
  const QUOTA_CONTINUE_LOADING_GRACE_MS = 4500;
  const QUOTA_CONTINUE_AWAITING_CARD_GRACE_MS = 8000;
  const QUOTA_CONTINUE_BUSY_SELECTOR =
    '[data-testid="agent-loading"], [data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"]';
  const QUOTA_CONTINUE_PROGRESS_NODE_SELECTOR =
    '[data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], [data-testid="planner-response-text"]';
  const QUOTA_CONTINUE_TIMER_TEXT_RE =
    /^(?:(?:worked|working|elapsed|running|loading)\s*(?:for)?\s*|已工作|已运行|已運行|耗时|耗時|用时|用時|工作了|运行中|運行中|加载中|載入中|正在工作|智能体正在工作|智能體正在工作|agent\s+is\s+working|処理中|作業中)?\s*(?:(?:\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds|ms|小时|小時|分钟|分鐘|分|秒|時間|個鐘|秒钟|秒鐘)|\d{1,2}:\d{2}(?::\d{2})?)\s*)*[.…·:：]*$/i;
  const QUOTA_CONTINUE_TIMER_TOKEN_RE =
    /\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s|ms)\b|\b\d{1,2}:\d{2}(?::\d{2})?\b|\d+(?:\.\d+)?\s*(?:个小时|個小時|小时|小時|个钟|個鐘|時間|分钟|分鐘|秒钟|秒鐘|分|秒)/gi;
  const QUOTA_CHAT_CARD_CLS = quotaRetryCore?.CHAT_CARD_CLASS || 'ag-cs-quota-chat-card';
  const QUOTA_GAUGE_SVG =
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 11.6a6 6 0 1 1 10.4 0"></path><path d="M8 9.2l2.6-2.9"></path><circle cx="8" cy="9.5" r="1.1" fill="currentColor" stroke="none"></circle></svg>';
  const QUOTA_BTN_GAUGE_SVG =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 11.6a6 6 0 1 1 10.4 0"></path><path d="M8 9.2l2.6-2.9"></path><circle cx="8" cy="9.5" r="1.1" fill="currentColor" stroke="none"></circle></svg>';
  const QUOTA_SLIM_ATTRS = Object.freeze([
    'data-ag-cs-quota-banner',
    'data-ag-cs-quota-slot',
    'data-ag-cs-quota-slim-active',
    'data-ag-cs-quota-head',
    'data-ag-cs-quota-head-has-close',
    'data-ag-cs-quota-unwrap',
    'data-ag-cs-quota-title',
    'data-ag-cs-quota-no-icon',
    'data-ag-cs-quota-body',
    'data-ag-cs-quota-summary',
    'data-ag-cs-quota-actions',
    'data-ag-cs-quota-plans-hidden',
    'data-ag-cs-quota-close',
    'data-ag-cs-quota-trim-turn',
    'data-ag-cs-quota-typea-hidden',
  ]);
  const quotaRetryEntries = new Map(); // retryBtn (Type A) or card (Type B) -> entry
  const quotaSlimTagRecords = new Map(); // official Type B card -> { slot, view, attrs, titleRestores }
  const dismissedQuotaCards = new WeakSet();
  const quotaRetryPendingTimers = new Set();
  let quotaRetryTickTimer = null;
  let quotaRetryInternalClick = false;
  let quotaRetryComposing = false;

  function isContinueEntryAwaitingCard(entry, nowMs = Date.now()) {
    return Boolean(
      entry &&
        entry.mode === 'continue' &&
        entry.backoff?.status === 'armed' &&
        !entry.banner?.isConnected &&
        Number(entry.awaitingCardUntil || 0) > nowMs
    );
  }

  function isRetryEntryAwaitingCard(entry, nowMs = Date.now()) {
    return Boolean(
      entry &&
        entry.mode === 'retry' &&
        entry.backoff?.status === 'armed' &&
        (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) &&
        Number(entry.awaitingCardUntil || 0) > nowMs
    );
  }

  function findDirectInputBoxSlot(card) {
    if (!card || typeof card.closest !== 'function') return null;
    const inputBox = card.closest('[data-testid="agent-input-box"]');
    if (!inputBox) return null;
    let cur = card;
    while (cur && cur.parentElement && cur.parentElement !== inputBox) {
      cur = cur.parentElement;
    }
    return cur && cur.parentElement === inputBox ? cur : null;
  }

  function refreshCrabClearanceForView(view) {
    const scope = view && typeof view.querySelectorAll === 'function' ? view : document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const allCards = Array.from(document.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card'));
    let primaryCard = null;
    for (let i = 0; i < allCards.length; i += 1) {
      const c = allCards[i];
      if (!c.closest?.('[data-testid="subagent-tab-conversation"]')) {
        primaryCard = c;
        break;
      }
    }
    if (!primaryCard && allCards.length > 0) primaryCard = allCards[0];

    const targetCards = Array.from(scope.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card'));
    for (let i = 0; i < targetCards.length; i += 1) {
      const c = targetCards[i];
      const inputBox = c.closest?.('[data-testid="agent-input-box"]') || null;
      syncCrabClearance(c, inputBox, isMascotEnabled() && c === primaryCard);
    }
  }

  function untagQuotaSlimBanner(card) {
    const rec = quotaSlimTagRecords.get(card);
    if (!rec) return false;
    quotaSlimTagRecords.delete(card);
    for (let i = 0; i < rec.attrs.length; i += 1) {
      const { el, attr } = rec.attrs[i];
      try {
        el?.removeAttribute?.(attr);
      } catch {}
    }
    for (let i = 0; i < rec.titleRestores.length; i += 1) {
      const { el, hadTitle, prevTitle } = rec.titleRestores[i];
      try {
        if (hadTitle) el?.setAttribute?.('title', prevTitle);
        else el?.removeAttribute?.('title');
      } catch {}
    }
    return true;
  }

  function cleanupAllQuotaSlimBanners() {
    let changed = false;
    for (const card of Array.from(quotaSlimTagRecords.keys())) {
      if (untagQuotaSlimBanner(card)) changed = true;
    }
    if (typeof document.querySelectorAll === 'function') {
      const attrSel = QUOTA_SLIM_ATTRS.map((a) => `[${a}]`).join(', ');
      document.querySelectorAll(attrSel).forEach((el) => {
        for (let i = 0; i < QUOTA_SLIM_ATTRS.length; i += 1) {
          if (el.hasAttribute?.(QUOTA_SLIM_ATTRS[i])) {
            el.removeAttribute(QUOTA_SLIM_ATTRS[i]);
            changed = true;
          }
        }
      });
    }
    return changed;
  }

  function findSlimBodyElement(card, actionRow, closeBtn) {
    if (!card || typeof card.querySelectorAll !== 'function' || !quotaRetryCore) return null;
    const candidates = card.querySelectorAll('p, div, span');
    let best = null;
    let bestLen = Infinity;
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || el === card || el === actionRow || el === closeBtn) continue;
      if (quotaRetryCore.isQuotaRetryOwnNode(el)) continue;
      if (actionRow && (actionRow.contains?.(el) || el.contains?.(actionRow))) continue;
      if (closeBtn && (closeBtn.contains?.(el) || el.contains?.(closeBtn))) continue;
      if (typeof el.querySelector === 'function' && el.querySelector('button, a')) continue;
      const txt = quotaRetryCore.extractBannerTextWithoutOwnNodes(el);
      if (!txt) continue;
      if (quotaRetryCore.parseResetInfo(txt) !== null) {
        if (txt.length <= bestLen) {
          best = el;
          bestLen = txt.length;
        }
      }
    }
    if (best) return best;
    const ps = card.querySelectorAll('p');
    for (let i = 0; i < ps.length; i += 1) {
      const p = ps[i];
      if (!p || (actionRow && actionRow.contains?.(p)) || (closeBtn && closeBtn.contains?.(p))) continue;
      return p;
    }
    return null;
  }

  function findSlimTitleElement(headEl, bodyEl, actionRow, closeBtn) {
    if (!headEl) return null;
    if (headEl.children && headEl.children.length > 0) {
      for (let i = 0; i < headEl.children.length; i += 1) {
        const ch = headEl.children[i];
        if (!ch || ch === closeBtn || ch === bodyEl || ch === actionRow) continue;
        if (closeBtn && ch.contains?.(closeBtn)) {
          const deeper = findSlimTitleElement(ch, bodyEl, actionRow, closeBtn);
          if (deeper) return deeper;
          continue;
        }
        if (bodyEl && ch.contains?.(bodyEl)) {
          const deeper = findSlimTitleElement(ch, bodyEl, actionRow, closeBtn);
          if (deeper) return deeper;
          continue;
        }
        if (ch.tagName === 'BUTTON' || ch.tagName === 'A' || ch.tagName === 'SVG') continue;
        const txt = quotaRetryCore ? quotaRetryCore.extractBannerTextWithoutOwnNodes(ch) : String(ch.textContent || '').trim();
        if (txt) return ch;
      }
    }
    return headEl;
  }

  function tagQuotaSlimBanner(card, hit, view) {
    if (!card || !hit) return false;
    const slot = findDirectInputBoxSlot(card);
    if (!slot || !isClaudeQuotaSlimStyleEnabled()) {
      return untagQuotaSlimBanner(card);
    }

    const prevRec = quotaSlimTagRecords.get(card);
    const attrs = [];
    const titleRestores = prevRec ? prevRec.titleRestores : [];
    const prevTitleEls = new Set(titleRestores.map((r) => r.el));

    const mark = (el, attr, val = '1') => {
      if (!el || typeof el.setAttribute !== 'function') return;
      if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
      attrs.push({ el, attr });
    };

    const inputBox = slot.parentElement || card.closest?.('[data-testid="agent-input-box"]') || null;
    mark(card, 'data-ag-cs-quota-banner', 'slim');
    mark(slot, 'data-ag-cs-quota-slot', '1');
    if (inputBox) mark(inputBox, 'data-ag-cs-quota-slim-active', '1');

    const actionRow = hit.actionRow && hit.actionRow !== card ? hit.actionRow : null;
    const closeBtn = hit.closeBtn && hit.closeBtn !== card ? hit.closeBtn : null;
    if (actionRow) {
      mark(actionRow, 'data-ag-cs-quota-actions', '1');
      let anc = actionRow.parentElement;
      while (anc && anc !== card) {
        mark(anc, 'data-ag-cs-quota-unwrap', '1');
        anc = anc.parentElement;
      }
    }
    if (closeBtn) {
      mark(closeBtn, 'data-ag-cs-quota-close', '1');
      let anc = closeBtn.parentElement;
      while (anc && anc !== card) {
        mark(anc, 'data-ag-cs-quota-head-has-close', '1');
        anc = anc.parentElement;
      }
    }

    const bodyEl = findSlimBodyElement(card, actionRow, closeBtn);
    if (bodyEl && bodyEl !== card) {
      mark(bodyEl, 'data-ag-cs-quota-body', '1');
      const fullBodyText = quotaRetryCore ? quotaRetryCore.extractBannerTextWithoutOwnNodes(bodyEl) : '';
      if (fullBodyText && typeof bodyEl.setAttribute === 'function') {
        if (!prevTitleEls.has(bodyEl)) {
          const hadTitle = typeof bodyEl.hasAttribute === 'function' ? bodyEl.hasAttribute('title') : bodyEl.getAttribute?.('title') !== null;
          const prevTitle = hadTitle ? String(bodyEl.getAttribute?.('title') || '') : '';
          titleRestores.push({ el: bodyEl, hadTitle, prevTitle });
          prevTitleEls.add(bodyEl);
        }
        if (bodyEl.getAttribute?.('title') !== fullBodyText) {
          bodyEl.setAttribute('title', fullBodyText);
        }
      }
      if (quotaRetryCore && hit.resetAt > 0) {
        const summary = quotaRetryCore.getQuotaChatCardStrings(getLang()).slimSummary(hit.resetAt, Date.now());
        if (summary) {
          mark(bodyEl, 'data-ag-cs-quota-summary', summary);
        }
      }
      let anc = bodyEl.parentElement;
      while (anc && anc !== card) {
        if (anc !== actionRow && anc !== closeBtn) {
          mark(anc, 'data-ag-cs-quota-unwrap', '1');
        }
        anc = anc.parentElement;
      }
    }

    // Hide duplicate native "View plans" button inside slim bottom bar when in-chat card already proxies it,
    // keeping only the primary overage button ("允许超额") + close × on the right just like Claude Code's "Get more usage".
    if (actionRow && quotaRetryCore && runtime.cfg.quotaAutoRetry !== false) {
      const viewPlansBtn = quotaRetryCore.findTypeBViewPlansButton(card, actionRow);
      if (viewPlansBtn && typeof actionRow.querySelectorAll === 'function') {
        const actionBtns = Array.from(actionRow.querySelectorAll('button, a')).filter(
          (b) => b && !runtime.isOwnPluginNode(b) && b !== closeBtn
        );
        if (actionBtns.length >= 2) {
          mark(viewPlansBtn, 'data-ag-cs-quota-plans-hidden', '1');
        }
      }
    }

    // Trim Antigravity's viewport-filling min-height on the final message turn while our in-chat quota card is shown
    // so the card sits directly below the last message without a large empty gap.
    if (view && typeof view.querySelector === 'function') {
      const msgList = findMessageListContainer(view);
      const lastTurn = msgList?.lastElementChild || null;
      if (lastTurn && !runtime.isOwnPluginNode(lastTurn)) {
        mark(lastTurn, 'data-ag-cs-quota-trim-turn', '1');
      }
    }

    const directChildren = Array.from(card.children || []);
    let headEl = null;
    for (let i = 0; i < directChildren.length; i += 1) {
      const ch = directChildren[i];
      if (!ch || ch === actionRow || ch === closeBtn || ch === bodyEl) continue;
      if (ch.tagName === 'SVG') continue;
      if (actionRow && ch.contains?.(actionRow) && !closeBtn?.parentElement) continue;
      headEl = ch;
      break;
    }
    if (headEl) {
      mark(headEl, 'data-ag-cs-quota-head', '1');
      const hasCloseInside = Boolean(closeBtn && headEl.contains?.(closeBtn));
      const hasBodyInside = Boolean(bodyEl && headEl.contains?.(bodyEl));
      if (hasCloseInside) mark(headEl, 'data-ag-cs-quota-head-has-close', '1');
      if (hasBodyInside) mark(headEl, 'data-ag-cs-quota-unwrap', '1');
      const titleEl = hasCloseInside || hasBodyInside ? findSlimTitleElement(headEl, bodyEl, actionRow, closeBtn) : headEl;
      if (titleEl && titleEl !== bodyEl && titleEl !== closeBtn && titleEl !== actionRow) {
        mark(titleEl, 'data-ag-cs-quota-title', '1');
        const hasNativeSvg = Boolean(
          directChildren.some((c) => c.tagName === 'SVG') ||
            (typeof titleEl.querySelector === 'function' && titleEl.querySelector('svg'))
        );
        if (!hasNativeSvg) {
          mark(titleEl, 'data-ag-cs-quota-no-icon', '1');
        }
      }
    }

    if (prevRec && Array.isArray(prevRec.attrs)) {
      for (let i = 0; i < prevRec.attrs.length; i += 1) {
        const oldPair = prevRec.attrs[i];
        const stillMarked = attrs.some((curPair) => curPair.el === oldPair.el && curPair.attr === oldPair.attr);
        if (!stillMarked) {
          try {
            oldPair.el?.removeAttribute?.(oldPair.attr);
          } catch {}
        }
      }
    }

    quotaSlimTagRecords.set(card, { slot, view, attrs, titleRestores });
    return !prevRec || prevRec.slot !== slot;
  }

  function scheduleQuotaRetryTimer(fn, delayMs) {
    const id = setTimeout(() => {
      quotaRetryPendingTimers.delete(id);
      if (!runtime.destroyed) fn();
    }, Math.max(0, Number(delayMs) || 0));
    quotaRetryPendingTimers.add(id);
    return id;
  }

  function clearAllQuotaRetryPendingTimers() {
    for (const id of quotaRetryPendingTimers) {
      clearTimeout(id);
    }
    quotaRetryPendingTimers.clear();
  }

  function onDocQuotaCompositionStart(ev) {
    if (ev?.target?.closest && ev.target.closest('[data-testid="agent-input-box"]')) {
      quotaRetryComposing = true;
    }
  }

  function onDocQuotaCompositionEnd(ev) {
    if (!ev?.target?.closest || ev.target.closest('[data-testid="agent-input-box"]')) {
      quotaRetryComposing = false;
    }
  }

  function resolveQuotaRetryCascadeId(view) {
    if (view) {
      const attrId = normalizeCascadeId(view.getAttribute?.('data-cascade-id'));
      if (attrId) return attrId;
      const box = view.querySelector?.('[data-testid="agent-input-box"]');
      if (box) {
        const boxCid = resolveCascadeId(box, { viewScopedOnly: true });
        if (boxCid) return boxCid;
      }
    }
    return resolveActiveConversationIdForHost('', findHostReduxStore());
  }

  function isQuotaRetryNodeHidden(el) {
    let cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (typeof cur.getAttribute === 'function') {
        if (cur.getAttribute('data-ag-cs-quota-typea-hidden') === '1') {
          cur = cur.parentElement;
          continue;
        }
        if (cur.getAttribute('hidden') !== null || cur.getAttribute('aria-hidden') === 'true') {
          return true;
        }
      }
      if (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden')) {
        return true;
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
        } catch {}
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isQuotaEntryActive(entry) {
    if (!entry) return false;
    const st = entry.backoff?.status;
    if (st === 'armed' || st === 'verifying') return true;
    if (entry.mode === 'continue' && entry.sending) return true;
    return Boolean(entry.armed);
  }

  function isQuotaRetryConversationActive(entry, opts = {}) {
    if (!entry || !entry.view?.isConnected) return false;
    if (entry.mode === 'retry') {
      if (!opts.allowDetachedBanner) {
        if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) return false;
        if (isQuotaRetryNodeHidden(entry.banner)) return false;
      }
    } else if (!opts.allowDetachedBanner) {
      if (!entry.banner?.isConnected || isQuotaRetryNodeHidden(entry.banner)) return false;
    }
    if (isQuotaRetryNodeHidden(entry.view)) return false;
    const activeCid = resolveActiveConversationIdForHost('', findHostReduxStore());
    const viewCid = resolveQuotaRetryCascadeId(entry.view);
    const curPath = typeof location !== 'undefined' ? String(location.pathname || '') : '';
    if (entry.cascadeId) {
      if (viewCid && !sameCascadeId(viewCid, entry.cascadeId)) return false;
      if (activeCid && !sameCascadeId(activeCid, entry.cascadeId)) return false;
      return true;
    }
    if (entry.pathname && curPath && curPath !== entry.pathname) return false;
    if (activeCid) return false;
    return true;
  }

  function updateQuotaRetryEntryLabel(entry, nowMs = Date.now()) {
    if (!entry || !quotaRetryCore) return;
    const lang = getLang();
    const strings = quotaRetryCore.getQuotaRetryStrings(lang, uiText(lang), entry.mode);
    if (entry.mode === 'continue') {
      const chatStrings = quotaRetryCore.getQuotaChatCardStrings(lang);
      const st = entry.backoff?.status || 'idle';
      const isVerifying = st === 'verifying' || (Boolean(entry.sending) && !entry.manualSending);
      const isArmed = st === 'armed';
      if (entry.wrap && typeof entry.wrap.setAttribute === 'function') {
        entry.wrap.setAttribute('title', strings.tooltip);
        entry.wrap.setAttribute('data-ag-cs-quota-retry-mode', 'continue');
        entry.wrap.setAttribute('data-ag-cs-quota-retry', isVerifying ? 'verifying' : isArmed ? 'armed' : 'idle');
      }
      if (entry.input) {
        entry.input.checked = Boolean(isArmed || isVerifying);
      }
      // Keep Type B checkbox label fixed to avoid layout width jump; render live state in .ag-cs-quota-chat-status above.
      if (entry.textEl) {
        entry.textEl.textContent = chatStrings.checkboxLabel;
      }
      if (entry.chatTitleEl) {
        const extracted =
          entry.banner && entry.banner.isConnected
            ? quotaRetryCore.extractTypeBCardTitle(entry.banner, entry.actionRow, entry.closeBtn)
            : '';
        entry.chatTitleEl.textContent = extracted || entry.extractedTitle || chatStrings.defaultTitle;
        if (extracted) entry.extractedTitle = extracted;
      }
      if (entry.chatStatusEl) {
        if (isVerifying) {
          entry.chatStatusEl.textContent = chatStrings.verifying;
          entry.chatStatusEl.removeAttribute?.('hidden');
          if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = '';
        } else if (isArmed) {
          const targetAt = entry.backoff.targetAt || entry.targetAt || nowMs;
          if (entry.backoff.attemptIndex >= 1) {
            entry.chatStatusEl.textContent = chatStrings.backoffStatus(
              entry.backoff.attemptIndex + 1,
              targetAt,
              nowMs,
              entry.backoff.maxAttempts
            );
          } else {
            entry.chatStatusEl.textContent = chatStrings.armedStatus(targetAt, nowMs);
          }
          entry.chatStatusEl.removeAttribute?.('hidden');
          if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = '';
        } else {
          entry.chatStatusEl.textContent = '';
          entry.chatStatusEl.setAttribute?.('hidden', '');
          if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = 'none';
        }
      }
      if (entry.tryAgainBtn) {
        entry.tryAgainBtn.textContent = chatStrings.tryAgain;
        entry.tryAgainBtn.disabled = Boolean(entry.sending);
      }
      if (entry.openUsageBtn) {
        const livePlansBtn =
          entry.viewPlansBtn && entry.viewPlansBtn.isConnected
            ? entry.viewPlansBtn
            : entry.banner && entry.banner.isConnected
              ? quotaRetryCore.findTypeBViewPlansButton(entry.banner, entry.actionRow)
              : null;
        entry.viewPlansBtn = livePlansBtn;
        if (entry.openUsageLabelEl) {
          entry.openUsageLabelEl.textContent = chatStrings.openUsage;
        }
        if (livePlansBtn) {
          entry.openUsageBtn.removeAttribute?.('hidden');
          if (entry.openUsageBtn.style) entry.openUsageBtn.style.display = '';
        } else {
          entry.openUsageBtn.setAttribute?.('hidden', '');
          if (entry.openUsageBtn.style) entry.openUsageBtn.style.display = 'none';
        }
      }
      return;
    }
    const chatStrings = quotaRetryCore.getQuotaChatCardStrings(lang, 'retry');
    const st = entry.backoff?.status || (entry.armed ? 'armed' : 'idle');
    const isVerifying = st === 'verifying';
    const isArmed = st === 'armed';
    if (entry.wrap && typeof entry.wrap.setAttribute === 'function') {
      entry.wrap.setAttribute('title', strings.tooltip);
      entry.wrap.setAttribute('data-ag-cs-quota-retry-mode', 'retry');
      entry.wrap.setAttribute('data-ag-cs-quota-retry', isVerifying ? 'verifying' : isArmed ? 'armed' : 'idle');
    }
    if (entry.input) {
      entry.input.checked = Boolean(isArmed || isVerifying);
    }
    if (entry.chatCard) {
      if (entry.textEl) {
        entry.textEl.textContent = chatStrings.checkboxLabel;
      }
      if (entry.chatTitleEl) {
        const extracted =
          entry.banner && entry.banner.isConnected
            ? quotaRetryCore.extractTypeBCardTitle(entry.banner, entry.retryBtn?.parentElement || null, entry.nativeCloseBtn)
            : '';
        entry.chatTitleEl.textContent = extracted || entry.extractedTitle || chatStrings.defaultTitle;
        if (extracted) entry.extractedTitle = extracted;
      }
      if (entry.chatStatusEl) {
        if (isVerifying) {
          entry.chatStatusEl.textContent = chatStrings.verifying;
          entry.chatStatusEl.removeAttribute?.('hidden');
          if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = '';
        } else if (isArmed) {
          const targetAt = entry.backoff?.targetAt || entry.targetAt || nowMs;
          if (entry.backoff && entry.backoff.attemptIndex >= 1) {
            entry.chatStatusEl.textContent = chatStrings.backoffStatus(
              entry.backoff.attemptIndex + 1,
              targetAt,
              nowMs,
              entry.backoff.maxAttempts
            );
          } else {
            entry.chatStatusEl.textContent = chatStrings.armedStatus(targetAt, nowMs);
          }
          entry.chatStatusEl.removeAttribute?.('hidden');
          if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = '';
        } else {
          const hintResetAt = entry.resetAt > nowMs ? entry.resetAt : entry.lastParsedMs > 0 ? nowMs + entry.lastParsedMs : 0;
          const hint = hintResetAt > 0 ? chatStrings.resetHint(hintResetAt, nowMs) : '';
          if (hint) {
            entry.chatStatusEl.textContent = hint;
            entry.chatStatusEl.removeAttribute?.('hidden');
            if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = '';
          } else {
            entry.chatStatusEl.textContent = '';
            entry.chatStatusEl.setAttribute?.('hidden', '');
            if (entry.chatStatusEl.style) entry.chatStatusEl.style.display = 'none';
          }
        }
      }
      if (entry.tryAgainBtn) {
        entry.tryAgainBtn.textContent = chatStrings.tryAgain;
        const btnDisabled = Boolean(
          entry.retryBtn &&
            (entry.retryBtn.disabled ||
              (typeof entry.retryBtn.getAttribute === 'function' &&
                (entry.retryBtn.getAttribute('disabled') !== null || entry.retryBtn.getAttribute('aria-disabled') === 'true')))
        );
        entry.tryAgainBtn.disabled = btnDisabled;
      }
      if (entry.openUsageBtn) {
        const liveUpgradeBtn =
          entry.upgradeBtn && entry.upgradeBtn.isConnected
            ? entry.upgradeBtn
            : entry.banner && entry.banner.isConnected
              ? quotaRetryCore.findTypeAUpgradeButton(entry.banner, entry.retryBtn)
              : null;
        entry.upgradeBtn = liveUpgradeBtn;
        if (entry.openUsageLabelEl) {
          entry.openUsageLabelEl.textContent = chatStrings.openUsage;
        }
        if (liveUpgradeBtn) {
          entry.openUsageBtn.removeAttribute?.('hidden');
          if (entry.openUsageBtn.style) entry.openUsageBtn.style.display = '';
        } else {
          entry.openUsageBtn.setAttribute?.('hidden', '');
          if (entry.openUsageBtn.style) entry.openUsageBtn.style.display = 'none';
        }
      }
      if (entry.chatCloseBtn) {
        const liveClose =
          entry.nativeCloseBtn && entry.nativeCloseBtn.isConnected
            ? entry.nativeCloseBtn
            : entry.banner && entry.banner.isConnected
              ? quotaRetryCore.findTypeACloseButton(entry.banner, entry.retryBtn)
              : null;
        entry.nativeCloseBtn = liveClose;
        if (liveClose) {
          entry.chatCloseBtn.removeAttribute?.('hidden');
          if (entry.chatCloseBtn.style) entry.chatCloseBtn.style.display = '';
        } else {
          entry.chatCloseBtn.setAttribute?.('hidden', '');
          if (entry.chatCloseBtn.style) entry.chatCloseBtn.style.display = 'none';
        }
      }
      return;
    }
    if (entry.textEl) {
      entry.textEl.textContent = isArmed ? strings.armed(Math.max(0, (entry.backoff?.targetAt || entry.targetAt) - nowMs)) : strings.idle;
    }
  }

  function stopQuotaRetryTickerIfIdle() {
    if (quotaRetryTickTimer === null) return;
    for (const entry of quotaRetryEntries.values()) {
      if (isQuotaEntryActive(entry)) return;
    }
    clearInterval(quotaRetryTickTimer);
    quotaRetryTickTimer = null;
  }

  function ensureQuotaRetryTicker() {
    if (quotaRetryTickTimer !== null || runtime.destroyed || !quotaRetryCore) return;
    let hasActive = false;
    for (const entry of quotaRetryEntries.values()) {
      if (isQuotaEntryActive(entry)) {
        hasActive = true;
        break;
      }
    }
    if (!hasActive) return;
    quotaRetryTickTimer = setInterval(tickQuotaRetryEntries, quotaRetryCore.TICK_INTERVAL_MS);
  }

  function disarmQuotaRetryEntry(entry) {
    if (!entry) return;
    entry.armed = false;
    entry.targetAt = 0;
    entry.fireSnapshot = null;
    entry.awaitingCardUntil = 0;
    if (entry.backoff) {
      entry.backoff = quotaRetryCore ? quotaRetryCore.disarmBackoff(entry.backoff) : { status: 'idle', targetAt: 0 };
    }
    if (entry.mode === 'continue') {
      entry.fireGen = (entry.fireGen || 0) + 1;
      entry.sending = false;
      entry.manualSending = false;
    }
    updateQuotaRetryEntryLabel(entry, Date.now());
    stopQuotaRetryTickerIfIdle();
  }

  function unbindQuotaContinueCloseBtn(entry) {
    if (entry?.closeBtn && entry.onCloseClick && typeof entry.closeBtn.removeEventListener === 'function') {
      try {
        entry.closeBtn.removeEventListener('click', entry.onCloseClick);
      } catch {}
    }
    if (entry) {
      entry.closeBtn = null;
      entry.onCloseClick = null;
    }
  }

  function bindQuotaContinueCloseBtn(entry, closeBtn) {
    if (!entry || entry.closeBtn === closeBtn) return;
    unbindQuotaContinueCloseBtn(entry);
    if (!closeBtn || typeof closeBtn.addEventListener !== 'function') return;
    entry.closeBtn = closeBtn;
    entry.onCloseClick = () => {
      if (entry.banner) dismissedQuotaCards.add(entry.banner);
      removeQuotaRetryEntry(entry.key);
    };
    closeBtn.addEventListener('click', entry.onCloseClick);
  }

  function removeQuotaRetryEntry(key, { preserveSlim = false } = {}) {
    const entry = quotaRetryEntries.get(key);
    if (!entry) return;
    const prevView = entry.view;
    const prevBanner = entry.banner;
    entry.armed = false;
    entry.targetAt = 0;
    if (entry.input) {
      entry.input.checked = false;
    }
    entry.fireSnapshot = null;
    entry.awaitingCardUntil = 0;
    if (entry.backoff) {
      entry.backoff = quotaRetryCore ? quotaRetryCore.disarmBackoff(entry.backoff) : { status: 'idle', targetAt: 0 };
    }
    if (entry.mode === 'continue') {
      entry.fireGen = (entry.fireGen || 0) + 1;
      entry.sending = false;
      entry.manualSending = false;
      unbindQuotaContinueCloseBtn(entry);
    }
    quotaRetryEntries.delete(key);
    try {
      if (entry.input && entry.onChange && typeof entry.input.removeEventListener === 'function') {
        entry.input.removeEventListener('change', entry.onChange);
      }
      if (entry.wrap && entry.onWrapClick && typeof entry.wrap.removeEventListener === 'function') {
        entry.wrap.removeEventListener('click', entry.onWrapClick);
      }
      if (entry.tryAgainBtn && entry.onTryAgainClick && typeof entry.tryAgainBtn.removeEventListener === 'function') {
        entry.tryAgainBtn.removeEventListener('click', entry.onTryAgainClick);
      }
      if (entry.openUsageBtn && entry.onOpenUsageClick && typeof entry.openUsageBtn.removeEventListener === 'function') {
        entry.openUsageBtn.removeEventListener('click', entry.onOpenUsageClick);
      }
      if (entry.chatCloseBtn && entry.onChatCloseClick && typeof entry.chatCloseBtn.removeEventListener === 'function') {
        entry.chatCloseBtn.removeEventListener('click', entry.onChatCloseClick);
      }
      if (entry.chatCard && typeof entry.chatCard.remove === 'function') {
        entry.chatCard.remove();
      }
      if (entry.wrap && typeof entry.wrap.remove === 'function') {
        entry.wrap.remove();
      }
      if (prevBanner && typeof prevBanner.removeAttribute === 'function') {
        prevBanner.removeAttribute('data-ag-cs-quota-typea-hidden');
      }
    } catch {}
    if (entry.mode === 'continue' && prevBanner && !preserveSlim) {
      if (untagQuotaSlimBanner(prevBanner)) {
        refreshCrabClearanceForView(prevView);
      }
    }
    stopQuotaRetryTickerIfIdle();
  }

  function isComposerEmptyAndIdle(ed) {
    if (!ed || !ed.isConnected) return false;
    if (quotaRetryComposing || ed._agCsComposing) return false;
    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        const paras = Array.isArray(root?.children) ? root.children : [];
        for (let i = 0; i < paras.length; i += 1) {
          const children = Array.isArray(paras[i]?.children) ? paras[i].children : [];
          for (let j = 0; j < children.length; j += 1) {
            const node = children[j];
            if (!node) continue;
            if (node.type === 'text') {
              if (String(node.text || '').replace(/[\u200b\u00a0\s]/g, '')) return false;
            } else if (node.type !== 'linebreak') {
              return false;
            }
          }
        }
      } catch {}
    }
    if (typeof ed.querySelector === 'function' && ed.querySelector('[data-lexical-decorator="true"]')) {
      return false;
    }
    const plain = String(ed.textContent || '').replace(/[\u200b\u00a0\s]/g, '');
    return plain.length === 0;
  }

  function findComposerSendButton(inputBox) {
    if (!inputBox || typeof inputBox.querySelectorAll !== 'function') return null;
    const composerScope = inputBox.querySelector?.('.surface-composer-card') || inputBox;
    const buttons = composerScope.querySelectorAll('button');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (!btn || !btn.isConnected || runtime.isOwnPluginNode(btn)) continue;
      if (isQuotaRetryNodeHidden(btn)) continue;
      const disabled =
        Boolean(btn.disabled) ||
        (typeof btn.getAttribute === 'function' &&
          (btn.getAttribute('disabled') !== null || btn.getAttribute('aria-disabled') === 'true'));
      if (disabled) continue;
      const tid = String(btn.getAttribute?.('data-testid') || '');
      if (/voice|stop|cancel|mic|audio/i.test(tid)) continue;
      const bType = String(btn.getAttribute?.('type') || '');
      const aria = String(btn.getAttribute?.('aria-label') || '');
      const title = String(btn.getAttribute?.('title') || '');
      const btnText = String(btn.textContent || '').trim();
      if (/voice|stop|cancel|mic|audio|停止|取消|语音|語音/i.test(aria) && !/send|submit|发送|發送|傳送|送信/i.test(aria)) {
        continue;
      }
      if (
        bType === 'submit' ||
        /send|submit/i.test(tid) ||
        /\b(?:send|submit)\b|发送|發送|傳送|送信/i.test(aria) ||
        /\b(?:send|submit)\b|发送|發送|傳送|送信/i.test(title) ||
        /^(?:send|submit|发送|發送|傳送|送信)$/i.test(btnText)
      ) {
        return btn;
      }
    }
    return null;
  }

  function hasComposerCommittedText(ed) {
    if (!ed || !ed.isConnected) return false;
    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        const paras = Array.isArray(root?.children) ? root.children : [];
        for (let i = 0; i < paras.length; i += 1) {
          const children = Array.isArray(paras[i]?.children) ? paras[i].children : [];
          for (let j = 0; j < children.length; j += 1) {
            const node = children[j];
            if (!node) continue;
            if (node.type === 'text' && String(node.text || '').replace(/[\u200b\u00a0\s]/g, '').length > 0) {
              return true;
            }
          }
        }
      } catch {}
    }
    return String(ed.textContent || '').replace(/[\u200b\u00a0\s]/g, '').length > 0;
  }

  function normalizeComposerPromptText(text) {
    return String(text || '')
      .replace(/[\u200b\ufeff]/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n+/g, '\n')
      .trim();
  }

  function doesComposerMatchInsertedPrompt(ed, expectedPrompt) {
    const expectedNorm = normalizeComposerPromptText(expectedPrompt);
    if (!expectedNorm || !ed || !ed.isConnected) return false;
    if (typeof ed.querySelector === 'function' && ed.querySelector('[data-lexical-decorator="true"]')) {
      return false;
    }
    const domNorm = normalizeComposerPromptText(ed.textContent || '');
    const lex = ed.__lexicalEditor;
    if (lex && typeof lex.getEditorState === 'function') {
      try {
        const root = lex.getEditorState()?.toJSON?.()?.root;
        if (root && Array.isArray(root.children)) {
          const lines = [];
          for (let i = 0; i < root.children.length; i += 1) {
            const para = root.children[i];
            if (!para) continue;
            if (para.type && para.type !== 'paragraph' && para.type !== 'root') {
              return false;
            }
            const children = Array.isArray(para.children) ? para.children : [];
            let line = '';
            for (let j = 0; j < children.length; j += 1) {
              const node = children[j];
              if (!node) continue;
              if (node.type === 'text') {
                line += String(node.text || '');
              } else if (node.type === 'linebreak') {
                line += '\n';
              } else {
                return false;
              }
            }
            lines.push(line);
          }
          const lexNorm = normalizeComposerPromptText(lines.join('\n'));
          if (lexNorm !== expectedNorm) return false;
          if (domNorm && domNorm !== expectedNorm) return false;
          return true;
        }
      } catch {}
    }
    return domNorm === expectedNorm;
  }

  function rollbackInsertedPromptIfUnchanged(ed, expectedPrompt) {
    if (!ed || !ed.isConnected || quotaRetryComposing || ed._agCsComposing) return false;
    if (!doesComposerMatchInsertedPrompt(ed, expectedPrompt)) return false;
    try {
      const docUnfocused = typeof document.hasFocus === 'function' && !document.hasFocus();
      const selectAllInEditor = () => {
        if (
          typeof window !== 'undefined' &&
          typeof window.getSelection === 'function' &&
          typeof document.createRange === 'function'
        ) {
          try {
            const sel = window.getSelection();
            if (sel) {
              const range = document.createRange();
              range.selectNodeContents(ed);
              sel.removeAllRanges();
              sel.addRange(range);
            }
          } catch {}
        }
      };
      const tryBeforeInputDelete = () => {
        if (typeof InputEvent === 'function' && typeof ed.dispatchEvent === 'function') {
          const delEv = new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteContentBackward',
          });
          const res = ed.dispatchEvent(delEv);
          if (res === false || delEv.defaultPrevented) {
            return true;
          }
        }
        return false;
      };
      if (docUnfocused) {
        selectAllInEditor();
        if (tryBeforeInputDelete()) {
          return true;
        }
      }
      focusAndCollapseSelectionToEnd(ed);
      selectAllInEditor();
      if (typeof document.execCommand === 'function') {
        try {
          document.execCommand('selectAll', false);
        } catch {}
        if (document.execCommand('delete', false)) {
          return true;
        }
      }
      if (!docUnfocused && tryBeforeInputDelete()) {
        return true;
      }
    } catch {}
    return false;
  }

  function focusAndCollapseSelectionToEnd(ed, { focus = true } = {}) {
    if (!ed) return;
    if (focus && typeof ed.focus === 'function') ed.focus();
    try {
      if (typeof window !== 'undefined' && typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          const target = ed.lastElementChild || ed;
          range.selectNodeContents(target);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    } catch {}
  }

  function dispatchBeforeInputInsert(ed, prompt) {
    if (!ed || !ed.isConnected || !prompt) return false;
    if (typeof InputEvent !== 'function' || typeof ed.dispatchEvent !== 'function') return false;
    try {
      const beforeEv = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        data: prompt,
        inputType: 'insertText',
      });
      const res = ed.dispatchEvent(beforeEv);
      if (res === false || beforeEv.defaultPrevented || hasComposerCommittedText(ed)) {
        return true;
      }
    } catch {}
    return false;
  }

  function insertPromptIntoLexicalEditor(ed, prompt, meta = null) {
    if (!ed || !ed.isConnected || !prompt) return false;
    try {
      const docUnfocused = typeof document.hasFocus === 'function' && !document.hasFocus();
      if (docUnfocused) {
        // Avoid stealing OS window focus via ed.focus() when the host window is blurred:
        // try Lexical's focus-free beforeinput insertion path first.
        focusAndCollapseSelectionToEnd(ed, { focus: false });
        if (meta) meta.beforeInputTried = true;
        if (dispatchBeforeInputInsert(ed, prompt)) {
          if (meta) meta.method = 'beforeinput';
          return true;
        }
      }
      focusAndCollapseSelectionToEnd(ed);
      if (typeof document.execCommand === 'function') {
        let sawBeforeInput = false;
        const onProbe = () => {
          sawBeforeInput = true;
        };
        const canProbe = typeof ed.addEventListener === 'function' && typeof ed.removeEventListener === 'function';
        if (canProbe) {
          try {
            ed.addEventListener('beforeinput', onProbe, true);
          } catch {}
        }
        let ok = false;
        try {
          ok = Boolean(document.execCommand('insertText', false, prompt));
        } finally {
          if (canProbe) {
            try {
              ed.removeEventListener('beforeinput', onProbe, true);
            } catch {}
          }
        }
        if (ok) {
          // If the window is blurred and execCommand neither fired beforeinput nor mutated the editor,
          // treat it as a silent no-op and fall through to InputEvent('beforeinput').
          if (!docUnfocused || sawBeforeInput || hasComposerCommittedText(ed)) {
            if (meta) meta.method = 'execCommand';
            return true;
          }
        }
      }
      if (!docUnfocused) {
        if (meta) meta.beforeInputTried = true;
        if (dispatchBeforeInputInsert(ed, prompt)) {
          if (meta) meta.method = 'beforeinput';
          return true;
        }
      }
      // Preserve Lexical ownership contract: never directly mutate ed.textContent when __lexicalEditor exists.
      if (ed.__lexicalEditor) {
        return hasComposerCommittedText(ed);
      }
      return false;
    } catch {
      return false;
    }
  }

  function countQuotaErrorSteps(view, onlyAfterIndex = 0) {
    if (!view || !quotaRetryCore || typeof view.querySelectorAll !== 'function') {
      return { count: 0, latestResetAt: 0 };
    }
    const stepRows = view.querySelectorAll('[data-step-rows="true"]');
    let count = 0;
    let latestResetAt = 0;
    const now = Date.now();
    for (let i = 0; i < stepRows.length; i += 1) {
      const container = stepRows[i];
      const items = container?.children && container.children.length ? container.children : [container];
      for (let j = 0; j < items.length; j += 1) {
        const item = items[j];
        if (!item || runtime.isOwnPluginNode(item)) continue;
        const txt = quotaRetryCore.extractBannerTextWithoutOwnNodes(item);
        if (quotaRetryCore.isQuotaExhaustedText(txt)) {
          if (count >= onlyAfterIndex) {
            const ts = quotaRetryCore.parseResetTargetMs(txt, now);
            if (ts && ts > latestResetAt) latestResetAt = ts;
          }
          count += 1;
        }
      }
    }
    return { count, latestResetAt };
  }

  function isIgnoredSubstantiveNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (runtime.isOwnPluginNode(node)) return true;
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'SVG' || tag === 'NOSCRIPT') return true;
    if (node.classList?.contains?.('sr-only')) return true;
    const cls = typeof node.className === 'string' ? node.className : '';
    if (cls && cls.split(/\s+/).includes('sr-only')) return true;
    const tid = typeof node.getAttribute === 'function' ? String(node.getAttribute('data-testid') || '') : '';
    if (
      tid === 'worked-for-collapsible' ||
      tid === 'agent-loading' ||
      tid === 'input-cancel-button' ||
      tid === 'stop-button' ||
      tid === 'cancel-button'
    ) {
      return true;
    }
    if (typeof node.getAttribute === 'function') {
      if (node.getAttribute('hidden') !== null || node.getAttribute('aria-hidden') === 'true') {
        return true;
      }
    }
    if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) {
      return true;
    }
    return false;
  }

  function isPureTimerOrStatusText(txt) {
    const s = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!s) return true;
    return QUOTA_CONTINUE_TIMER_TEXT_RE.test(s);
  }

  function normalizeTimerTextForCompare(txt) {
    return String(txt || '')
      .replace(QUOTA_CONTINUE_TIMER_TOKEN_RE, '<t>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractSubstantiveResponseText(el) {
    if (!el) return '';
    const chunks = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        const t = String(node.textContent || '').trim();
        if (t) chunks.push(t);
        return;
      }
      if (node.nodeType === 1) {
        if (isIgnoredSubstantiveNode(node)) return;
        const children = node.childNodes && node.childNodes.length ? node.childNodes : node.children;
        if (children && children.length) {
          for (let i = 0; i < children.length; i += 1) {
            walk(children[i]);
          }
          return;
        }
        const t = String(node.textContent || '').trim();
        if (t) chunks.push(t);
      }
    };
    walk(el);
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function extractSelectTextFromResponse(respEl) {
    if (!respEl || typeof respEl.querySelectorAll !== 'function') return '';
    const nodes = respEl.querySelectorAll('.select-text');
    if (!nodes || !nodes.length) return '';
    const chunks = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node || isIgnoredSubstantiveNode(node)) continue;
      let anc = node.parentElement;
      let nested = false;
      while (anc && anc !== respEl) {
        if (isIgnoredSubstantiveNode(anc) || anc.classList?.contains?.('select-text')) {
          nested = true;
          break;
        }
        anc = anc.parentElement;
      }
      if (nested) continue;
      const t = extractSubstantiveResponseText(node);
      if (t) chunks.push(t);
    }
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function countVisibleProgressNodes(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return 0;
    const nodes = rootEl.querySelectorAll(QUOTA_CONTINUE_PROGRESS_NODE_SELECTOR);
    let count = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node || runtime.isOwnPluginNode(node) || isQuotaRetryNodeHidden(node)) continue;
      const tid = typeof node.getAttribute === 'function' ? String(node.getAttribute('data-testid') || '') : '';
      if (tid === 'planner-response-text') {
        const txt = extractSubstantiveResponseText(node);
        if (!txt || isPureTimerOrStatusText(txt) || quotaRetryCore.isQuotaExhaustedText(txt)) continue;
      }
      count += 1;
    }
    return count;
  }

  function hasVisibleBusyIndicator(view) {
    if (!view || typeof view.querySelectorAll !== 'function') return false;
    const nodes = view.querySelectorAll(QUOTA_CONTINUE_BUSY_SELECTOR);
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (node && !runtime.isOwnPluginNode(node) && !isQuotaRetryNodeHidden(node)) {
        return true;
      }
    }
    return false;
  }

  function hasSubstantiveTextGrown(prevText, prevNorm, curText) {
    if (!curText || isPureTimerOrStatusText(curText) || quotaRetryCore.isQuotaExhaustedText(curText)) {
      return false;
    }
    if (curText.length <= prevText.length) return false;
    const curNorm = normalizeTimerTextForCompare(curText);
    if (curNorm === prevNorm) return false;
    if (prevText && curText.startsWith(prevText)) {
      const appended = curText.slice(prevText.length).trim();
      if (isPureTimerOrStatusText(appended)) return false;
    }
    return true;
  }

  function hasNewResponseSubstantiveOutput(respEl) {
    if (!respEl) return false;
    if (countVisibleProgressNodes(respEl) > 0) return true;
    const selText = extractSelectTextFromResponse(respEl);
    if (selText && !isPureTimerOrStatusText(selText) && !quotaRetryCore.isQuotaExhaustedText(selText)) {
      return true;
    }
    const subText = extractSubstantiveResponseText(respEl);
    if (subText && !isPureTimerOrStatusText(subText) && !quotaRetryCore.isQuotaExhaustedText(subText)) {
      return true;
    }
    return false;
  }

  function captureConversationFireSnapshot(view, cardEl) {
    const resps = view && typeof view.querySelectorAll === 'function' ? view.querySelectorAll('[data-testid="agent-response"]') : [];
    const lastResp = resps.length > 0 ? resps[resps.length - 1] : null;
    const lastSubstantiveText = extractSubstantiveResponseText(lastResp);
    const lastSelectText = extractSelectTextFromResponse(lastResp);
    const errStats = countQuotaErrorSteps(view);
    return {
      responseCount: resps.length,
      lastResponseRef: lastResp,
      lastSubstantiveText,
      lastSubstantiveNorm: normalizeTimerTextForCompare(lastSubstantiveText),
      lastSubstantiveLen: lastSubstantiveText.length,
      lastSelectText,
      lastSelectTextNorm: normalizeTimerTextForCompare(lastSelectText),
      progressNodeCount: countVisibleProgressNodes(view),
      errorRowCount: errStats.count,
      cardRef: cardEl || null,
    };
  }

  function hasSubstantiveProgressAfterFire(view, snapshot) {
    if (!view || !snapshot) return false;
    if (countVisibleProgressNodes(view) > (snapshot.progressNodeCount || 0)) {
      return true;
    }
    if (typeof view.querySelectorAll === 'function') {
      const resps = view.querySelectorAll('[data-testid="agent-response"]');
      if (resps.length > snapshot.responseCount) {
        for (let i = snapshot.responseCount; i < resps.length; i += 1) {
          if (hasNewResponseSubstantiveOutput(resps[i])) return true;
        }
      } else if (resps.length > 0) {
        const lastResp = resps[resps.length - 1];
        if (lastResp !== snapshot.lastResponseRef) {
          if (hasNewResponseSubstantiveOutput(lastResp)) return true;
        } else {
          const curSelect = extractSelectTextFromResponse(lastResp);
          if (hasSubstantiveTextGrown(snapshot.lastSelectText || '', snapshot.lastSelectTextNorm || '', curSelect)) {
            return true;
          }
          const curSub = extractSubstantiveResponseText(lastResp);
          if (hasSubstantiveTextGrown(snapshot.lastSubstantiveText || '', snapshot.lastSubstantiveNorm || '', curSub)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function isConversationProgressingAfterFire(view, snapshot, opts = {}) {
    if (!view || !snapshot) return false;
    if (hasSubstantiveProgressAfterFire(view, snapshot)) return true;
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const firedAt = Number(opts.firedAt || 0);
    const cardDismissed = Boolean(opts.cardDismissed);
    const hasNewErrorStep = Boolean(opts.hasNewErrorStep);
    if (
      !hasNewErrorStep &&
      cardDismissed &&
      firedAt > 0 &&
      nowMs - firedAt >= QUOTA_CONTINUE_LOADING_GRACE_MS &&
      hasVisibleBusyIndicator(view)
    ) {
      return true;
    }
    return false;
  }

  function fireQuotaRetryEntry(entry, nowMs) {
    if (!entry || entry.mode !== 'retry' || entry.backoff?.status !== 'armed' || runtime.destroyed) return false;
    const btn = entry.retryBtn;
    const disabled =
      Boolean(btn.disabled) ||
      (typeof btn.getAttribute === 'function' &&
        (btn.getAttribute('disabled') !== null || btn.getAttribute('aria-disabled') === 'true'));
    if (!isQuotaRetryConversationActive(entry) || !entry.wrap?.isConnected || disabled) {
      disarmQuotaRetryEntry(entry);
      return false;
    }
    // Revalidate the live banner text right before clicking so a reused non-quota error
    // banner can never be clicked at the expiry boundary.
    const liveHit = quotaRetryCore.findQuotaBannerForRetryButton(btn, entry.view, { allowZeroDuration: true, nowMs });
    if (!liveHit) {
      disarmQuotaRetryEntry(entry);
      return false;
    }
    if (liveHit.resetKind === 'absolute' && liveHit.resetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveHit.resetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        updateQuotaRetryEntryLabel(entry, nowMs);
        return false;
      }
    }
    entry.banner = liveHit.banner;
    entry.fireSnapshot = captureConversationFireSnapshot(entry.view, entry.banner);
    entry.backoff = quotaRetryCore.markBackoffFired(entry.backoff, nowMs, quotaRetryCore.VERIFY_WINDOW_MS);
    entry.fired = true;
    entry.armed = false;
    entry.targetAt = 0;
    updateQuotaRetryEntryLabel(entry, nowMs);
    ensureQuotaRetryTicker();
    quotaRetryInternalClick = true;
    try {
      if (typeof btn.click === 'function') {
        btn.click();
      }
    } finally {
      quotaRetryInternalClick = false;
    }
    return true;
  }

  function submitQuotaResumePrompt(entry, inputBox, ed, myGen, { keepVerifying = false } = {}) {
    const prompt = quotaRetryCore.getQuotaResumePrompt(getLang());
    const expectedPrompt = prompt;
    const insertMeta = { method: '', beforeInputTried: false };
    const inserted = insertPromptIntoLexicalEditor(ed, prompt, insertMeta);
    if (!inserted) {
      rollbackInsertedPromptIfUnchanged(ed, expectedPrompt);
      if (keepVerifying) {
        disarmQuotaRetryEntry(entry);
      } else {
        entry.sending = false;
        entry.manualSending = false;
        updateQuotaRetryEntryLabel(entry, Date.now());
      }
      return false;
    }

    const retryDelays = [50, 120, 240];
    let retryIdx = 0;
    let observedInsertedPrompt = doesComposerMatchInsertedPrompt(ed, expectedPrompt);

    const finishManual = () => {
      entry.sending = false;
      entry.manualSending = false;
      updateQuotaRetryEntryLabel(entry, Date.now());
    };

    const abortAttempt = ({ rollbackIfUnchanged = false } = {}) => {
      if (rollbackIfUnchanged) {
        rollbackInsertedPromptIfUnchanged(ed, expectedPrompt);
      }
      if (entry.fireGen === myGen) {
        if (keepVerifying) {
          disarmQuotaRetryEntry(entry);
        } else {
          finishManual();
        }
      }
    };

    const scheduleAsyncSubmit = () => {
      Promise.resolve().then(() => {
        if (runtime.destroyed || entry.fireGen !== myGen) return;
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (!runtime.destroyed && entry.fireGen === myGen) attemptSubmit();
          });
        } else {
          scheduleQuotaRetryTimer(attemptSubmit, 16);
        }
      });
    };

    const attemptSubmit = () => {
      if (runtime.destroyed || entry.fireGen !== myGen || (keepVerifying && entry.backoff?.status !== 'verifying')) {
        if (entry.fireGen === myGen) {
          finishManual();
        }
        return;
      }
      if (
        quotaRetryComposing ||
        ed._agCsComposing ||
        !isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })
      ) {
        abortAttempt({ rollbackIfUnchanged: false });
        return;
      }

      const matchesPrompt = doesComposerMatchInsertedPrompt(ed, expectedPrompt);
      if (matchesPrompt) {
        observedInsertedPrompt = true;
      } else {
        const isEmpty = isComposerEmptyAndIdle(ed);
        if (!isEmpty || observedInsertedPrompt) {
          // User typed, edited, added a mention/slash command, or explicitly cleared the prompt:
          // abort immediately without submitting and without modifying the editor.
          abortAttempt({ rollbackIfUnchanged: false });
          return;
        }
        // If execCommand returned true synchronously yet failed to populate the editor after microtask + rAF,
        // fall back once to InputEvent('beforeinput') without ever double-inserting when text is already present.
        if (!insertMeta.beforeInputTried) {
          insertMeta.beforeInputTried = true;
          const docUnfocused = typeof document.hasFocus === 'function' && !document.hasFocus();
          focusAndCollapseSelectionToEnd(ed, { focus: !docUnfocused });
          if (dispatchBeforeInputInsert(ed, prompt)) {
            scheduleAsyncSubmit();
            return;
          }
        }
        if (retryIdx < retryDelays.length) {
          const delay = retryDelays[retryIdx++];
          scheduleQuotaRetryTimer(attemptSubmit, delay);
          return;
        }
        abortAttempt({ rollbackIfUnchanged: false });
        return;
      }

      const sendBtn = findComposerSendButton(inputBox);
      if (sendBtn) {
        if (quotaRetryComposing || ed._agCsComposing || !doesComposerMatchInsertedPrompt(ed, expectedPrompt)) {
          abortAttempt({ rollbackIfUnchanged: false });
          return;
        }
        entry.sending = false;
        entry.manualSending = false;
        quotaRetryInternalClick = true;
        try {
          if (typeof sendBtn.click === 'function') sendBtn.click();
        } finally {
          quotaRetryInternalClick = false;
        }
        updateQuotaRetryEntryLabel(entry, Date.now());
        return;
      }
      if (retryIdx < retryDelays.length) {
        const delay = retryDelays[retryIdx++];
        scheduleQuotaRetryTimer(attemptSubmit, delay);
        return;
      }
      // Fallback: if Lexical still holds our exact inserted prompt but Send button has no standard selector, trigger Enter.
      if (
        !quotaRetryComposing &&
        !ed._agCsComposing &&
        doesComposerMatchInsertedPrompt(ed, expectedPrompt) &&
        typeof ed.dispatchEvent === 'function'
      ) {
        entry.sending = false;
        entry.manualSending = false;
        quotaRetryInternalClick = true;
        try {
          const ev =
            typeof KeyboardEvent === 'function'
              ? new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })
              : { type: 'keydown', key: 'Enter', shiftKey: false, isComposing: false };
          ed.dispatchEvent(ev);
        } finally {
          quotaRetryInternalClick = false;
        }
        updateQuotaRetryEntryLabel(entry, Date.now());
      } else {
        abortAttempt({ rollbackIfUnchanged: true });
      }
    };

    // Wait microtask + animation frame (or short timer fallback) so Lexical commits the inserted text
    // and Antigravity swaps voice-start-button to the enabled Send button before clicking.
    scheduleAsyncSubmit();

    return true;
  }

  function triggerManualQuotaContinue(entry) {
    if (!entry || entry.mode !== 'continue' || entry.sending || runtime.destroyed || !quotaRetryCore) {
      return false;
    }
    if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })) {
      return false;
    }
    const inputBox = entry.view.querySelector?.('[data-testid="agent-input-box"]') || null;
    const ed =
      inputBox?.querySelector?.('[data-lexical-editor="true"][contenteditable="true"]') ||
      inputBox?.querySelector?.('[contenteditable="true"]') ||
      null;
    if (!inputBox || !ed || !ed.isConnected || isQuotaRetryNodeHidden(inputBox)) {
      return false;
    }
    if (!isComposerEmptyAndIdle(ed)) {
      // Never clobber an active user draft or IME composition.
      return false;
    }

    // Disarm any pending auto-retry countdown so a manual single-shot try never starts unwanted backoff.
    if (isQuotaEntryActive(entry)) {
      disarmQuotaRetryEntry(entry);
    }
    const myGen = (entry.fireGen || 0) + 1;
    entry.fireGen = myGen;
    entry.sending = true;
    entry.manualSending = true;
    updateQuotaRetryEntryLabel(entry, Date.now());
    return submitQuotaResumePrompt(entry, inputBox, ed, myGen, { keepVerifying: false });
  }

  function applyQuotaRetryFailure(entry, liveResetAt, nowMs) {
    if (!entry || entry.mode !== 'retry') return;
    const graceUntil = entry.retryBtn?.isConnected && entry.banner?.isConnected ? 0 : nowMs + QUOTA_CONTINUE_AWAITING_CARD_GRACE_MS;
    if (liveResetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveResetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        entry.fireSnapshot = null;
        entry.awaitingCardUntil = graceUntil;
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
        return;
      }
    }
    const next = quotaRetryCore.advanceBackoffAfterFailure(entry.backoff, nowMs);
    if (next.status === 'exhausted') {
      disarmQuotaRetryEntry(entry);
      if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }
    entry.backoff = next;
    entry.targetAt = next.targetAt;
    entry.armed = true;
    entry.fireSnapshot = null;
    entry.awaitingCardUntil = graceUntil;
    updateQuotaRetryEntryLabel(entry, nowMs);
    ensureQuotaRetryTicker();
  }

  function evaluateQuotaRetryVerification(entry, nowMs) {
    if (!entry || entry.mode !== 'retry' || entry.backoff?.status !== 'verifying') return;
    if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })) {
      disarmQuotaRetryEntry(entry);
      if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }
    const liveHit =
      entry.retryBtn?.isConnected && entry.banner?.isConnected
        ? quotaRetryCore.findQuotaBannerForRetryButton(entry.retryBtn, entry.view, { allowZeroDuration: true, nowMs })
        : null;
    const btnDisabled = Boolean(
      entry.retryBtn &&
        (entry.retryBtn.disabled ||
          (typeof entry.retryBtn.getAttribute === 'function' &&
            (entry.retryBtn.getAttribute('disabled') !== null || entry.retryBtn.getAttribute('aria-disabled') === 'true')))
    );
    const cardDismissed = !liveHit || isQuotaRetryNodeHidden(liveHit.banner) || btnDisabled;
    const prevErrCount = entry.fireSnapshot ? entry.fireSnapshot.errorRowCount : 0;
    const errStats = countQuotaErrorSteps(entry.view, prevErrCount);
    const hasNewErrorStep = Boolean(entry.fireSnapshot && errStats.count > prevErrCount);
    const bannerReplaced = Boolean(
      liveHit && entry.fireSnapshot && entry.fireSnapshot.cardRef && liveHit.banner !== entry.fireSnapshot.cardRef
    );
    const liveResetAt = Math.max(
      liveHit?.resetKind === 'absolute' ? liveHit.resetAt || 0 : 0,
      hasNewErrorStep ? errStats.latestResetAt || 0 : 0
    );

    if (liveResetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveResetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        entry.fireSnapshot = null;
        entry.awaitingCardUntil = entry.retryBtn?.isConnected && entry.banner?.isConnected ? 0 : nowMs + QUOTA_CONTINUE_AWAITING_CARD_GRACE_MS;
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
        return;
      }
    }

    if (hasNewErrorStep || bannerReplaced) {
      applyQuotaRetryFailure(entry, liveResetAt, nowMs);
      return;
    }

    if (
      isConversationProgressingAfterFire(entry.view, entry.fireSnapshot, {
        nowMs,
        firedAt: entry.backoff?.firedAt || 0,
        cardDismissed,
        hasNewErrorStep,
      })
    ) {
      entry.backoff = quotaRetryCore.completeBackoff(entry.backoff);
      disarmQuotaRetryEntry(entry);
      if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }

    if (nowMs >= entry.backoff.verifyUntil) {
      if (!cardDismissed) {
        applyQuotaRetryFailure(entry, liveResetAt, nowMs);
      } else {
        entry.backoff = quotaRetryCore.completeBackoff(entry.backoff);
        disarmQuotaRetryEntry(entry);
        if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      }
    } else {
      updateQuotaRetryEntryLabel(entry, nowMs);
    }
  }

  function fireQuotaContinueEntry(entry, nowMs) {
    if (!entry || entry.mode !== 'continue' || entry.backoff?.status !== 'armed' || entry.sending || runtime.destroyed) {
      return false;
    }
    if (!isQuotaRetryConversationActive(entry) || !entry.wrap?.isConnected) {
      disarmQuotaRetryEntry(entry);
      return false;
    }
    const liveCards = quotaRetryCore.findQuotaLimitCards(entry.view, { allowZeroDuration: true, nowMs });
    const liveHit = liveCards.find((h) => h.card === entry.banner) || liveCards[0] || null;
    if (!liveHit) {
      disarmQuotaRetryEntry(entry);
      return false;
    }
    if (liveHit.resetKind === 'absolute' && liveHit.resetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveHit.resetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        updateQuotaRetryEntryLabel(entry, nowMs);
        return false;
      }
    }

    const inputBox = entry.view.querySelector?.('[data-testid="agent-input-box"]') || null;
    const ed =
      inputBox?.querySelector?.('[data-lexical-editor="true"][contenteditable="true"]') ||
      inputBox?.querySelector?.('[contenteditable="true"]') ||
      null;
    if (!inputBox || !ed || !ed.isConnected || isQuotaRetryNodeHidden(inputBox)) {
      disarmQuotaRetryEntry(entry);
      return false;
    }
    if (!isComposerEmptyAndIdle(ed)) {
      // Never clobber an active user draft or IME composition.
      disarmQuotaRetryEntry(entry);
      return false;
    }

    const snapshot = captureConversationFireSnapshot(entry.view, entry.banner);
    const myGen = (entry.fireGen || 0) + 1;
    entry.fireGen = myGen;
    entry.sending = true;
    entry.manualSending = false;
    entry.fireSnapshot = snapshot;
    entry.backoff = quotaRetryCore.markBackoffFired(entry.backoff, nowMs, quotaRetryCore.VERIFY_WINDOW_MS);
    entry.armed = false;
    entry.targetAt = 0;
    updateQuotaRetryEntryLabel(entry, nowMs);
    ensureQuotaRetryTicker();

    return submitQuotaResumePrompt(entry, inputBox, ed, myGen, { keepVerifying: true });
  }

  function applyQuotaContinueFailure(entry, liveResetAt, nowMs) {
    if (!entry || entry.mode !== 'continue') return;
    const graceUntil = entry.banner?.isConnected ? 0 : nowMs + QUOTA_CONTINUE_AWAITING_CARD_GRACE_MS;
    if (liveResetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveResetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        entry.fireSnapshot = null;
        entry.awaitingCardUntil = graceUntil;
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
        return;
      }
    }
    const next = quotaRetryCore.advanceBackoffAfterFailure(entry.backoff, nowMs);
    if (next.status === 'exhausted') {
      disarmQuotaRetryEntry(entry);
      if (!entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }
    entry.backoff = next;
    entry.targetAt = next.targetAt;
    entry.armed = true;
    entry.fireSnapshot = null;
    entry.awaitingCardUntil = graceUntil;
    updateQuotaRetryEntryLabel(entry, nowMs);
    ensureQuotaRetryTicker();
  }

  function evaluateQuotaContinueVerification(entry, nowMs) {
    if (!entry || entry.mode !== 'continue' || entry.backoff?.status !== 'verifying' || entry.sending) return;
    if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })) {
      disarmQuotaRetryEntry(entry);
      if (!entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }

    const liveCards = quotaRetryCore.findQuotaLimitCards(entry.view, { allowZeroDuration: true, nowMs });
    const liveCardHit = liveCards[0] || null;
    const cardDismissed = !liveCardHit || isQuotaRetryNodeHidden(liveCardHit.card);
    const prevErrCount = entry.fireSnapshot ? entry.fireSnapshot.errorRowCount : 0;
    const errStats = countQuotaErrorSteps(entry.view, prevErrCount);
    const hasNewErrorStep = Boolean(entry.fireSnapshot && errStats.count > prevErrCount);
    const cardReplaced = Boolean(
      liveCardHit && entry.fireSnapshot && entry.fireSnapshot.cardRef && liveCardHit.card !== entry.fireSnapshot.cardRef
    );
    const liveResetAt = Math.max(liveCardHit?.resetAt || 0, hasNewErrorStep ? errStats.latestResetAt || 0 : 0);

    // Re-anchor immediately if the host surfaced a genuinely later reset timestamp.
    if (liveResetAt > 0) {
      const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveResetAt, nowMs);
      if (reanchor.reanchored) {
        entry.backoff = reanchor.state;
        entry.resetAt = reanchor.state.resetAt;
        entry.targetAt = reanchor.state.targetAt;
        entry.armed = true;
        entry.fireSnapshot = null;
        entry.awaitingCardUntil = entry.banner?.isConnected ? 0 : nowMs + QUOTA_CONTINUE_AWAITING_CARD_GRACE_MS;
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
        return;
      }
    }

    if (hasNewErrorStep || cardReplaced) {
      applyQuotaContinueFailure(entry, liveResetAt, nowMs);
      return;
    }

    if (
      isConversationProgressingAfterFire(entry.view, entry.fireSnapshot, {
        nowMs,
        firedAt: entry.backoff?.firedAt || 0,
        cardDismissed,
        hasNewErrorStep,
      })
    ) {
      entry.backoff = quotaRetryCore.completeBackoff(entry.backoff);
      disarmQuotaRetryEntry(entry);
      if (!entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      return;
    }

    if (nowMs >= entry.backoff.verifyUntil) {
      if (!cardDismissed) {
        applyQuotaContinueFailure(entry, liveResetAt, nowMs);
      } else {
        entry.backoff = quotaRetryCore.completeBackoff(entry.backoff);
        disarmQuotaRetryEntry(entry);
        if (!entry.banner?.isConnected) removeQuotaRetryEntry(entry.key);
      }
    } else {
      updateQuotaRetryEntryLabel(entry, nowMs);
    }
  }

  function tickQuotaRetryEntries() {
    if (runtime.destroyed) {
      teardownQuotaAutoRetry();
      return;
    }
    const now = Date.now();
    for (const [key, entry] of Array.from(quotaRetryEntries.entries())) {
      if (entry.mode === 'continue') {
        const st = entry.backoff?.status;
        if (st === 'verifying') {
          if (!entry.view?.isConnected) {
            removeQuotaRetryEntry(key);
            continue;
          }
          evaluateQuotaContinueVerification(entry, now);
          continue;
        }
        if (!entry.view?.isConnected) {
          removeQuotaRetryEntry(key);
          continue;
        }
        if (!entry.banner?.isConnected) {
          if (isContinueEntryAwaitingCard(entry, now)) {
            if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })) {
              disarmQuotaRetryEntry(entry);
              removeQuotaRetryEntry(key);
              continue;
            }
            const liveCards = quotaRetryCore.findQuotaLimitCards(entry.view, { allowZeroDuration: true, nowMs: now });
            const liveHit = liveCards.find((h) => h && h.card && !runtime.isOwnPluginNode(h.card) && !quotaRetryEntries.has(h.card)) || null;
            if (liveHit) {
              adoptVerifyingContinueEntryForCard(entry.view, liveHit, now);
            }
            continue;
          }
          removeQuotaRetryEntry(key);
          continue;
        }
        if (st !== 'armed') continue;
        if (!isQuotaRetryConversationActive(entry)) {
          disarmQuotaRetryEntry(entry);
          continue;
        }
        if (now >= entry.backoff.targetAt) {
          fireQuotaContinueEntry(entry, now);
          continue;
        }
        updateQuotaRetryEntryLabel(entry, now);
        continue;
      }

      const rSt = entry.backoff?.status || (entry.armed ? 'armed' : 'idle');
      if (rSt === 'verifying') {
        if (!entry.view?.isConnected) {
          removeQuotaRetryEntry(key);
          continue;
        }
        if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) {
          const liveHit = findAdoptableRetryButtonHit(entry.view, now);
          if (liveHit) {
            adoptVerifyingRetryEntryForButton(entry.view, liveHit.banner, liveHit.retryBtn, now, liveHit);
            continue;
          }
        }
        evaluateQuotaRetryVerification(entry, now);
        continue;
      }
      if (!entry.view?.isConnected) {
        removeQuotaRetryEntry(key);
        continue;
      }
      if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) {
        if (isRetryEntryAwaitingCard(entry, now)) {
          if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })) {
            disarmQuotaRetryEntry(entry);
            removeQuotaRetryEntry(key);
            continue;
          }
          const liveHit = findAdoptableRetryButtonHit(entry.view, now);
          if (liveHit) {
            adoptVerifyingRetryEntryForButton(entry.view, liveHit.banner, liveHit.retryBtn, now, liveHit);
          }
          continue;
        }
        removeQuotaRetryEntry(key);
        continue;
      }
      if (rSt !== 'armed') continue;
      if (!isQuotaRetryConversationActive(entry)) {
        disarmQuotaRetryEntry(entry);
        continue;
      }
      const nextTarget = entry.backoff?.targetAt || entry.targetAt || 0;
      if (nextTarget > 0 && now >= nextTarget) {
        fireQuotaRetryEntry(entry, now);
        continue;
      }
      updateQuotaRetryEntryLabel(entry, now);
    }
    stopQuotaRetryTickerIfIdle();
  }

  function checkQuotaRetryConversationSwitches() {
    if (!quotaRetryEntries.size) return;
    const now = Date.now();
    for (const [key, entry] of Array.from(quotaRetryEntries.entries())) {
      const allowDetached =
        (entry.mode === 'continue' &&
          (entry.backoff?.status === 'verifying' || entry.sending || isContinueEntryAwaitingCard(entry, now))) ||
        (entry.mode === 'retry' &&
          (entry.backoff?.status === 'verifying' || isRetryEntryAwaitingCard(entry, now)));
      if (!isQuotaRetryConversationActive(entry, { allowDetachedBanner: allowDetached })) {
        if (entry.mode === 'continue') {
          const keepSlim = Boolean(
            entry.banner &&
              entry.banner.isConnected &&
              !dismissedQuotaCards.has(entry.banner) &&
              !isQuotaRetryNodeHidden(entry.banner) &&
              isClaudeQuotaSlimStyleEnabled()
          );
          removeQuotaRetryEntry(key, { preserveSlim: keepSlim });
        } else if (isQuotaEntryActive(entry)) {
          disarmQuotaRetryEntry(entry);
          if (!entry.retryBtn?.isConnected || !entry.banner?.isConnected) {
            removeQuotaRetryEntry(key);
          }
        }
      }
    }
  }

  function cancelQuotaRetryForComposer(sourceEl) {
    if (!quotaRetryEntries.size) return;
    const sourceView = sourceEl?.closest ? sourceEl.closest('[data-testid="conversation-view"]') : null;
    const sourceCid = sourceView
      ? resolveQuotaRetryCascadeId(sourceView)
      : resolveActiveConversationIdForHost('', findHostReduxStore());
    for (const [key, entry] of Array.from(quotaRetryEntries.entries())) {
      if (!isQuotaEntryActive(entry)) continue;
      if (
        !sourceView ||
        entry.view === sourceView ||
        (sourceCid && entry.cascadeId && sameCascadeId(sourceCid, entry.cascadeId))
      ) {
        disarmQuotaRetryEntry(entry);
        if (
          (entry.mode === 'continue' && !entry.banner?.isConnected) ||
          (entry.mode === 'retry' && (!entry.retryBtn?.isConnected || !entry.banner?.isConnected))
        ) {
          removeQuotaRetryEntry(key);
        }
      }
    }
  }

  function attachQuotaRetryWrapNextToButton(retryBtn, wrap) {
    const parent = retryBtn?.parentElement;
    if (!parent || !wrap) return false;
    if (retryBtn.nextSibling && typeof parent.insertBefore === 'function') {
      parent.insertBefore(wrap, retryBtn.nextSibling);
    } else if (typeof parent.appendChild === 'function') {
      parent.appendChild(wrap);
    } else {
      return false;
    }
    return true;
  }

  function findMessageListContainer(view) {
    if (!view || typeof view.querySelectorAll !== 'function') return null;
    const inputBox = view.querySelector?.('[data-testid="agent-input-box"]') || null;
    const candidates = [];
    const nodes = view.querySelectorAll('.gap-y-3');
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (!el || runtime.isOwnPluginNode(el)) continue;
      if (inputBox && inputBox.contains?.(el)) continue;
      if (el.classList?.contains?.('flex-col')) {
        candidates.push(el);
      }
    }
    if (candidates.length === 0) return null;
    // Prefer outermost .flex-col.gap-y-3 containing agent responses (never a nested block inside a single turn)
    const topLevel = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains?.(el)));
    const pool = topLevel.length > 0 ? topLevel : candidates;
    const withResp = pool.find(
      (el) => typeof el.querySelector === 'function' && el.querySelector('[data-testid="agent-response"]')
    );
    if (withResp) return withResp;
    const withRelative = pool.find((el) => el.classList?.contains?.('relative'));
    return withRelative || pool[0];
  }

  function isBottomSpacerNode(el) {
    if (!el || el.nodeType !== 1 || runtime.isOwnPluginNode(el)) return false;
    if (el.childElementCount > 0) return false;
    if (String(el.textContent || '').trim().length > 0) return false;
    const hStyle = String(el.style?.height || '');
    const cls = String(el.className || '');
    return hStyle === '48px' || /(?:^|\s)(?:h-12|h-\[48px\])(?:\s|$)/.test(cls);
  }

  function resolveQuotaChatCardMountTarget(view) {
    if (!view) return null;
    const msgList = findMessageListContainer(view);
    if (msgList && msgList.parentElement && msgList.parentElement !== document.body) {
      const outer = msgList.parentElement;
      const last = outer.lastElementChild;
      const beforeEl = last && last !== msgList && isBottomSpacerNode(last) ? last : null;
      return { parent: outer, beforeEl };
    }
    // Never mount directly into a centered Antigravity conversation shell while msgList is still hydrating
    // (otherwise React mounts the scroll pane below our card, trapping it centered at the top of the viewport).
    if (view.classList?.contains?.('items-center')) {
      return null;
    }
    const inputBox = view.querySelector?.('[data-testid="agent-input-box"]') || null;
    if (inputBox) {
      let cur = inputBox;
      while (cur && cur.parentElement && cur.parentElement !== view) {
        cur = cur.parentElement;
      }
      if (cur && cur.parentElement === view) {
        return { parent: view, beforeEl: cur };
      }
    }
    return { parent: view, beforeEl: null };
  }

  function findNearestScrollableAncestor(startEl) {
    let cur = startEl;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      let overflowY = '';
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          overflowY = String(window.getComputedStyle(cur)?.overflowY || '');
        } catch {}
      }
      if (!overflowY && cur.style) {
        overflowY = String(cur.style.overflowY || cur.style.overflow || '');
      }
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function attachQuotaChatCardToView(view, chatCard, isFirstMount = false) {
    if (!view || !chatCard) return false;
    const target = resolveQuotaChatCardMountTarget(view);
    if (!target || !target.parent) return false;
    const { parent, beforeEl } = target;
    if (
      chatCard.parentElement === parent &&
      (beforeEl ? chatCard.nextSibling === beforeEl : chatCard.nextSibling === null)
    ) {
      return true;
    }

    let scrollContainer = null;
    let shouldScrollBottom = false;
    if (isFirstMount) {
      scrollContainer = findNearestScrollableAncestor(parent);
      if (
        scrollContainer &&
        typeof scrollContainer.scrollHeight === 'number' &&
        typeof scrollContainer.clientHeight === 'number'
      ) {
        const scrollTop = Number(scrollContainer.scrollTop) || 0;
        const distFromBottom = scrollContainer.scrollHeight - scrollTop - scrollContainer.clientHeight;
        if (distFromBottom <= 80) {
          shouldScrollBottom = true;
        }
      }
    }

    if (beforeEl && beforeEl.parentElement === parent && typeof parent.insertBefore === 'function') {
      parent.insertBefore(chatCard, beforeEl);
    } else if (typeof parent.appendChild === 'function') {
      parent.appendChild(chatCard);
    } else {
      return false;
    }

    if (shouldScrollBottom && scrollContainer) {
      try {
        scrollContainer.scrollTop = scrollContainer.scrollHeight;
      } catch {}
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!runtime.destroyed && chatCard.isConnected) {
            try {
              scrollContainer.scrollTop = scrollContainer.scrollHeight;
            } catch {}
          }
        });
      }
    }
    return true;
  }

  function attachQuotaChatCardAfterBanner(view, banner, chatCard) {
    if (!chatCard) return false;
    const parent = banner?.parentElement;
    if (parent) {
      if (chatCard.parentElement === parent && banner.nextSibling === chatCard) return true;
      if (banner.nextSibling && typeof parent.insertBefore === 'function') {
        parent.insertBefore(chatCard, banner.nextSibling);
        return true;
      }
      if (typeof parent.appendChild === 'function') {
        parent.appendChild(chatCard);
        return true;
      }
    }
    return attachQuotaChatCardToView(view, chatCard, false);
  }

  function createQuotaChatCardDom(wrap, mode = 'continue') {
    const chatCard = document.createElement('div');
    chatCard.className = QUOTA_CHAT_CARD_CLS;
    chatCard.setAttribute('data-ag-no-i18n', '1');
    chatCard.setAttribute('data-ag-cs-quota-chat-card', '1');
    chatCard.setAttribute('data-ag-cs-quota-mode', mode);

    const head = document.createElement('div');
    head.className = 'ag-cs-quota-chat-head';
    const icon = document.createElement('span');
    icon.className = 'ag-cs-quota-chat-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = QUOTA_GAUGE_SVG;
    const chatTitleEl = document.createElement('span');
    chatTitleEl.className = 'ag-cs-quota-chat-title';
    const chatCloseBtn = document.createElement('button');
    chatCloseBtn.type = 'button';
    chatCloseBtn.className = 'ag-cs-quota-chat-close';
    chatCloseBtn.setAttribute('aria-label', 'Close');
    chatCloseBtn.textContent = '×';
    chatCloseBtn.setAttribute('hidden', '');
    if (chatCloseBtn.style) chatCloseBtn.style.display = 'none';
    head.appendChild(icon);
    head.appendChild(chatTitleEl);
    head.appendChild(chatCloseBtn);

    const body = document.createElement('div');
    body.className = 'ag-cs-quota-chat-body';

    const chatStatusEl = document.createElement('div');
    chatStatusEl.className = 'ag-cs-quota-chat-status';
    chatStatusEl.setAttribute('hidden', '');
    if (chatStatusEl.style) chatStatusEl.style.display = 'none';

    const actions = document.createElement('div');
    actions.className = 'ag-cs-quota-chat-actions';

    const tryAgainBtn = document.createElement('button');
    tryAgainBtn.type = 'button';
    tryAgainBtn.className = 'ag-cs-quota-chat-btn is-secondary';

    const openUsageBtn = document.createElement('button');
    openUsageBtn.type = 'button';
    openUsageBtn.className = 'ag-cs-quota-chat-btn is-primary';
    const openUsageIcon = document.createElement('span');
    openUsageIcon.className = 'ag-cs-quota-chat-btn-icon';
    openUsageIcon.setAttribute('aria-hidden', 'true');
    openUsageIcon.innerHTML = QUOTA_BTN_GAUGE_SVG;
    const openUsageLabelEl = document.createElement('span');
    openUsageLabelEl.className = 'ag-cs-quota-chat-btn-label';
    openUsageBtn.appendChild(openUsageIcon);
    openUsageBtn.appendChild(openUsageLabelEl);

    actions.appendChild(tryAgainBtn);
    actions.appendChild(openUsageBtn);

    body.appendChild(chatStatusEl);
    body.appendChild(wrap);
    body.appendChild(actions);

    chatCard.appendChild(head);
    chatCard.appendChild(body);
    return { chatCard, chatTitleEl, chatCloseBtn, chatStatusEl, tryAgainBtn, openUsageBtn, openUsageLabelEl };
  }

  function createQuotaCheckboxDom(mode) {
    const wrap = document.createElement('label');
    wrap.className = QUOTA_RETRY_WRAP_CLS;
    wrap.setAttribute('data-ag-no-i18n', '1');
    wrap.setAttribute('data-ag-cs-quota-retry', 'idle');
    wrap.setAttribute('data-ag-cs-quota-retry-mode', mode);

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'ag-cs-quota-retry-input';

    const box = document.createElement('span');
    box.className = 'ag-cs-quota-retry-box';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML =
      '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.2 6.2 4.8 8.8 9.8 3.4"></polyline></svg>';

    const textEl = document.createElement('span');
    textEl.className = 'ag-cs-quota-retry-text';

    wrap.appendChild(input);
    wrap.appendChild(box);
    wrap.appendChild(textEl);
    return { wrap, input, textEl };
  }

  function mountQuotaRetryWidget(view, banner, retryBtn, durationMs, resetAt = 0, resetKind = 'relative') {
    if (!quotaRetryCore || !retryBtn?.parentElement) return null;
    const { wrap, input, textEl } = createQuotaCheckboxDom('retry');
    const { chatCard, chatTitleEl, chatCloseBtn, chatStatusEl, tryAgainBtn, openUsageBtn, openUsageLabelEl } =
      createQuotaChatCardDom(wrap, 'retry');
    const nativeCloseBtn = quotaRetryCore.findTypeACloseButton(banner, retryBtn);
    const upgradeBtn = quotaRetryCore.findTypeAUpgradeButton(banner, retryBtn);

    const entry = {
      key: retryBtn,
      mode: 'retry',
      retryBtn,
      banner,
      view,
      chatCard,
      chatTitleEl,
      chatCloseBtn,
      chatStatusEl,
      tryAgainBtn,
      openUsageBtn,
      openUsageLabelEl,
      upgradeBtn,
      nativeCloseBtn,
      extractedTitle: quotaRetryCore.extractTypeBCardTitle(banner, retryBtn?.parentElement || null, nativeCloseBtn),
      wrap,
      input,
      textEl,
      cascadeId: resolveQuotaRetryCascadeId(view),
      pathname: typeof location !== 'undefined' ? String(location.pathname || '') : '',
      lastParsedMs: durationMs,
      resetAt,
      resetKind,
      backoff: quotaRetryCore.createBackoffState(),
      fireSnapshot: null,
      awaitingCardUntil: 0,
      armed: false,
      targetAt: 0,
      fired: false,
      onChange: null,
      onWrapClick: null,
      onTryAgainClick: null,
      onOpenUsageClick: null,
      onChatCloseClick: null,
    };

    entry.onWrapClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    };
    entry.onChange = () => {
      if (runtime.destroyed) return;
      if (input.checked) {
        const now = Date.now();
        const freshText = quotaRetryCore.extractBannerTextWithoutOwnNodes(entry.banner);
        const info = quotaRetryCore.parseResetInfo(freshText, now);
        const effectiveMs = info ? info.durationMs : entry.lastParsedMs;
        const resetAtVal = info ? info.resetAt : entry.resetAt || (effectiveMs > 0 ? Math.round(now + effectiveMs) : 0);
        if (!resetAtVal || resetAtVal <= 0) {
          disarmQuotaRetryEntry(entry);
          return;
        }
        entry.lastParsedMs = effectiveMs || Math.max(0, resetAtVal - now);
        entry.resetAt = resetAtVal;
        entry.resetKind = info ? info.kind : entry.resetKind;
        entry.cascadeId = resolveQuotaRetryCascadeId(entry.view);
        entry.pathname = typeof location !== 'undefined' ? String(location.pathname || '') : '';
        entry.fireSnapshot = null;
        entry.awaitingCardUntil = 0;
        entry.backoff = quotaRetryCore.armBackoff(resetAtVal, now);
        entry.armed = entry.backoff.status === 'armed';
        entry.targetAt = entry.backoff.targetAt;
        entry.fired = false;
        updateQuotaRetryEntryLabel(entry, now);
        ensureQuotaRetryTicker();
      } else {
        disarmQuotaRetryEntry(entry);
      }
    };
    entry.onTryAgainClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      if (isQuotaEntryActive(entry)) {
        disarmQuotaRetryEntry(entry);
      }
      if (entry.retryBtn && entry.retryBtn.isConnected && typeof entry.retryBtn.click === 'function') {
        quotaRetryInternalClick = true;
        try {
          entry.retryBtn.click();
        } finally {
          quotaRetryInternalClick = false;
        }
      }
    };
    entry.onOpenUsageClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      const liveBtn =
        entry.upgradeBtn && entry.upgradeBtn.isConnected
          ? entry.upgradeBtn
          : entry.banner && entry.banner.isConnected
            ? quotaRetryCore.findTypeAUpgradeButton(entry.banner, entry.retryBtn)
            : null;
      entry.upgradeBtn = liveBtn;
      if (liveBtn && typeof liveBtn.click === 'function') {
        quotaRetryInternalClick = true;
        try {
          liveBtn.click();
        } finally {
          quotaRetryInternalClick = false;
        }
      }
    };
    entry.onChatCloseClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      const liveClose =
        entry.nativeCloseBtn && entry.nativeCloseBtn.isConnected
          ? entry.nativeCloseBtn
          : entry.banner && entry.banner.isConnected
            ? quotaRetryCore.findTypeACloseButton(entry.banner, entry.retryBtn)
            : null;
      if (entry.banner) dismissedQuotaCards.add(entry.banner);
      removeQuotaRetryEntry(entry.key);
      if (liveClose && typeof liveClose.click === 'function') {
        quotaRetryInternalClick = true;
        try {
          liveClose.click();
        } finally {
          quotaRetryInternalClick = false;
        }
      }
    };

    if (typeof wrap.addEventListener === 'function') {
      wrap.addEventListener('click', entry.onWrapClick);
    }
    if (typeof input.addEventListener === 'function') {
      input.addEventListener('change', entry.onChange);
    }
    if (typeof tryAgainBtn.addEventListener === 'function') {
      tryAgainBtn.addEventListener('click', entry.onTryAgainClick);
    }
    if (typeof openUsageBtn.addEventListener === 'function') {
      openUsageBtn.addEventListener('click', entry.onOpenUsageClick);
    }
    if (typeof chatCloseBtn.addEventListener === 'function') {
      chatCloseBtn.addEventListener('click', entry.onChatCloseClick);
    }

    if (!attachQuotaChatCardAfterBanner(view, banner, chatCard)) {
      return null;
    }
    if (banner && isClaudeQuotaSlimStyleEnabled() && typeof banner.setAttribute === 'function') {
      banner.setAttribute('data-ag-cs-quota-typea-hidden', '1');
    }
    quotaRetryEntries.set(retryBtn, entry);
    updateQuotaRetryEntryLabel(entry, Date.now());
    return entry;
  }

  function mountQuotaContinueWidget(view, hit) {
    if (!quotaRetryCore || !hit?.card || !hit?.actionRow) return null;
    const { wrap, input, textEl } = createQuotaCheckboxDom('continue');
    const { chatCard, chatTitleEl, chatStatusEl, tryAgainBtn, openUsageBtn, openUsageLabelEl } =
      createQuotaChatCardDom(wrap);

    const entry = {
      key: hit.card,
      mode: 'continue',
      retryBtn: null,
      banner: hit.card,
      actionRow: hit.actionRow,
      anchorBtn: hit.anchorBtn,
      viewPlansBtn: quotaRetryCore.findTypeBViewPlansButton(hit.card, hit.actionRow),
      extractedTitle: quotaRetryCore.extractTypeBCardTitle(hit.card, hit.actionRow, hit.closeBtn),
      closeBtn: null,
      onCloseClick: null,
      view,
      chatCard,
      chatTitleEl,
      chatStatusEl,
      tryAgainBtn,
      openUsageBtn,
      openUsageLabelEl,
      chatCardMountedOnce: false,
      wrap,
      input,
      textEl,
      cascadeId: resolveQuotaRetryCascadeId(view),
      pathname: typeof location !== 'undefined' ? String(location.pathname || '') : '',
      lastParsedMs: hit.durationMs,
      resetAt: hit.resetAt,
      resetKind: hit.resetKind,
      backoff: quotaRetryCore.createBackoffState(),
      fireSnapshot: null,
      fireGen: 0,
      sending: false,
      awaitingCardUntil: 0,
      manualSending: false,
      armed: false,
      targetAt: 0,
      onChange: null,
      onWrapClick: null,
      onTryAgainClick: null,
      onOpenUsageClick: null,
    };

    entry.onWrapClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    };
    entry.onChange = () => {
      if (runtime.destroyed) return;
      if (input.checked) {
        const now = Date.now();
        const freshText = quotaRetryCore.extractBannerTextWithoutOwnNodes(entry.banner);
        const info = quotaRetryCore.parseResetInfo(freshText, now);
        const resetAt = info ? info.resetAt : entry.resetAt || (entry.lastParsedMs ? now + entry.lastParsedMs : 0);
        if (!resetAt || resetAt <= 0) {
          disarmQuotaRetryEntry(entry);
          return;
        }
        entry.lastParsedMs = info ? info.durationMs : entry.lastParsedMs;
        entry.resetAt = resetAt;
        entry.resetKind = info ? info.kind : entry.resetKind;
        entry.cascadeId = resolveQuotaRetryCascadeId(entry.view);
        entry.pathname = typeof location !== 'undefined' ? String(location.pathname || '') : '';
        entry.fireSnapshot = null;
        entry.sending = false;
        entry.awaitingCardUntil = 0;
        entry.manualSending = false;
        entry.backoff = quotaRetryCore.armBackoff(resetAt, now);
        entry.armed = entry.backoff.status === 'armed';
        entry.targetAt = entry.backoff.targetAt;
        updateQuotaRetryEntryLabel(entry, now);
        ensureQuotaRetryTicker();
      } else {
        disarmQuotaRetryEntry(entry);
      }
    };
    entry.onTryAgainClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      triggerManualQuotaContinue(entry);
    };
    entry.onOpenUsageClick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      const livePlansBtn =
        entry.viewPlansBtn && entry.viewPlansBtn.isConnected
          ? entry.viewPlansBtn
          : entry.banner && entry.banner.isConnected
            ? quotaRetryCore.findTypeBViewPlansButton(entry.banner, entry.actionRow)
            : null;
      entry.viewPlansBtn = livePlansBtn;
      if (livePlansBtn && typeof livePlansBtn.click === 'function') {
        quotaRetryInternalClick = true;
        try {
          livePlansBtn.click();
        } finally {
          quotaRetryInternalClick = false;
        }
      }
    };

    if (typeof wrap.addEventListener === 'function') {
      wrap.addEventListener('click', entry.onWrapClick);
    }
    if (typeof input.addEventListener === 'function') {
      input.addEventListener('change', entry.onChange);
    }
    if (typeof tryAgainBtn.addEventListener === 'function') {
      tryAgainBtn.addEventListener('click', entry.onTryAgainClick);
    }
    if (typeof openUsageBtn.addEventListener === 'function') {
      openUsageBtn.addEventListener('click', entry.onOpenUsageClick);
    }
    bindQuotaContinueCloseBtn(entry, hit.closeBtn);

    entry.chatCardMountedOnce = attachQuotaChatCardToView(view, chatCard, true);
    const slimChanged = tagQuotaSlimBanner(hit.card, hit, view);
    if (slimChanged) refreshCrabClearanceForView(view);

    quotaRetryEntries.set(hit.card, entry);
    updateQuotaRetryEntryLabel(entry, Date.now());
    return entry;
  }

  function adoptVerifyingContinueEntryForCard(view, hit, nowMs) {
    const viewCid = resolveQuotaRetryCascadeId(view);
    for (const [oldKey, entry] of Array.from(quotaRetryEntries.entries())) {
      if (entry.mode !== 'continue') continue;
      const isVerifyingOrSending = entry.backoff?.status === 'verifying' || Boolean(entry.sending);
      const isAwaitingCard = isContinueEntryAwaitingCard(entry, nowMs);
      if (!isVerifyingOrSending && !isAwaitingCard) continue;
      const sameView = entry.view === view || (viewCid && entry.cascadeId && sameCascadeId(viewCid, entry.cascadeId));
      if (!sameView || oldKey === hit.card) continue;
      quotaRetryEntries.delete(oldKey);
      untagQuotaSlimBanner(oldKey);
      entry.key = hit.card;
      entry.view = view;
      entry.banner = hit.card;
      entry.actionRow = hit.actionRow;
      entry.anchorBtn = hit.anchorBtn;
      entry.awaitingCardUntil = 0;
      entry.viewPlansBtn = quotaRetryCore.findTypeBViewPlansButton(hit.card, hit.actionRow);
      bindQuotaContinueCloseBtn(entry, hit.closeBtn);
      if (entry.chatCard) {
        attachQuotaChatCardToView(view, entry.chatCard, false);
      }
      if (tagQuotaSlimBanner(hit.card, hit, view)) {
        refreshCrabClearanceForView(view);
      }
      quotaRetryEntries.set(hit.card, entry);
      if (isVerifyingOrSending) {
        evaluateQuotaContinueVerification(entry, nowMs);
      } else {
        if (hit.resetAt > 0) {
          const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, hit.resetAt, nowMs);
          if (reanchor.reanchored) {
            entry.backoff = reanchor.state;
            entry.resetAt = reanchor.state.resetAt;
            entry.targetAt = reanchor.state.targetAt;
            entry.armed = true;
            entry.fireSnapshot = null;
          }
        }
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
      }
      return entry;
    }
    return null;
  }

  function hasPendingRetryAdoptionCandidate(view, nowMs = Date.now()) {
    const viewCid = resolveQuotaRetryCascadeId(view);
    for (const entry of quotaRetryEntries.values()) {
      if (entry.mode !== 'retry') continue;
      const isVerifying = entry.backoff?.status === 'verifying';
      const isAwaitingCard = isRetryEntryAwaitingCard(entry, nowMs);
      if (!isVerifying && !isAwaitingCard) continue;
      const sameView = entry.view === view || (viewCid && entry.cascadeId && sameCascadeId(viewCid, entry.cascadeId));
      if (sameView) return true;
    }
    return false;
  }

  function findAdoptableRetryButtonHit(view, nowMs = Date.now()) {
    if (!view || !quotaRetryCore || typeof view.querySelectorAll !== 'function') return null;
    const buttons = view.querySelectorAll('button');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (!btn || !btn.isConnected || !quotaRetryCore.isRetryButton(btn)) continue;
      if (runtime.isOwnPluginNode(btn)) continue;
      if (quotaRetryCore.isExcludedQuotaCardContext(btn)) continue;
      if (quotaRetryEntries.has(btn)) continue;
      const hit = quotaRetryCore.findQuotaBannerForRetryButton(btn, view, { allowZeroDuration: true, nowMs });
      if (!hit || !hit.banner || dismissedQuotaCards.has(hit.banner) || isQuotaRetryNodeHidden(hit.banner)) continue;
      return { ...hit, retryBtn: btn };
    }
    return null;
  }

  function adoptVerifyingRetryEntryForButton(view, banner, retryBtn, nowMs = Date.now(), hit = null) {
    if (!view || !banner || !retryBtn) return null;
    const viewCid = resolveQuotaRetryCascadeId(view);
    for (const [oldKey, entry] of Array.from(quotaRetryEntries.entries())) {
      if (entry.mode !== 'retry') continue;
      const isVerifying = entry.backoff?.status === 'verifying';
      const isAwaitingCard = isRetryEntryAwaitingCard(entry, nowMs);
      if (!isVerifying && !isAwaitingCard) continue;
      const sameView = entry.view === view || (viewCid && entry.cascadeId && sameCascadeId(viewCid, entry.cascadeId));
      if (!sameView || oldKey === retryBtn) continue;
      const prevBanner = entry.banner;
      quotaRetryEntries.delete(oldKey);
      if (prevBanner && prevBanner !== banner && typeof prevBanner.removeAttribute === 'function') {
        try {
          prevBanner.removeAttribute('data-ag-cs-quota-typea-hidden');
        } catch {}
      }
      entry.key = retryBtn;
      entry.view = view;
      entry.banner = banner;
      entry.retryBtn = retryBtn;
      entry.awaitingCardUntil = 0;
      entry.upgradeBtn = quotaRetryCore.findTypeAUpgradeButton(banner, retryBtn);
      entry.nativeCloseBtn = quotaRetryCore.findTypeACloseButton(banner, retryBtn);
      const nextTitle = quotaRetryCore.extractTypeBCardTitle(banner, retryBtn?.parentElement || null, entry.nativeCloseBtn);
      if (nextTitle) entry.extractedTitle = nextTitle;
      if (entry.chatCard) {
        attachQuotaChatCardAfterBanner(view, banner, entry.chatCard);
      }
      if (typeof banner.setAttribute === 'function') {
        if (isClaudeQuotaSlimStyleEnabled()) {
          if (banner.getAttribute('data-ag-cs-quota-typea-hidden') !== '1') {
            banner.setAttribute('data-ag-cs-quota-typea-hidden', '1');
          }
        } else {
          banner.removeAttribute('data-ag-cs-quota-typea-hidden');
        }
      }
      quotaRetryEntries.set(retryBtn, entry);
      const liveHit =
        hit ||
        quotaRetryCore.findQuotaBannerForRetryButton(retryBtn, view, { allowZeroDuration: true, nowMs });
      if (liveHit && liveHit.durationMs !== null) {
        entry.lastParsedMs = liveHit.durationMs;
        entry.resetKind = liveHit.resetKind;
      }
      if (isVerifying) {
        evaluateQuotaRetryVerification(entry, nowMs);
      } else {
        if (liveHit && liveHit.resetKind === 'absolute' && liveHit.resetAt > 0) {
          const reanchor = quotaRetryCore.reanchorBackoffIfLater(entry.backoff, liveHit.resetAt, nowMs);
          if (reanchor.reanchored) {
            entry.backoff = reanchor.state;
            entry.resetAt = reanchor.state.resetAt;
            entry.targetAt = reanchor.state.targetAt;
            entry.armed = true;
            entry.fireSnapshot = null;
          }
        }
        updateQuotaRetryEntryLabel(entry, nowMs);
        ensureQuotaRetryTicker();
      }
      return entry;
    }
    return null;
  }

  let quotaAutoRetryMounted = false;

  function syncQuotaAutoRetry() {
    if (runtime.destroyed || !quotaRetryCore) return;
    const htmlHasStyle = Boolean(document.documentElement?.hasAttribute?.('data-ag-cs-style'));
    if (runtime.cfg.quotaAutoRetry === false || !htmlHasStyle) {
      if (quotaAutoRetryMounted) teardownQuotaAutoRetry();
      return;
    }
    quotaAutoRetryMounted = true;
    checkQuotaRetryConversationSwitches();
    const now = Date.now();
    const seenKeys = new Set();
    const seenSlimCards = new Set();
    const slimChangedViews = new Set();
    const activeCid = resolveActiveConversationIdForHost('', findHostReduxStore());
    const views =
      typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll('[data-testid="conversation-view"]')
        : [];
    for (let i = 0; i < views.length; i += 1) {
      const view = views[i];
      if (!view || runtime.isOwnPluginNode(view)) continue;

      // 1. Type A: native Retry button inside quota-exhausted banner
      const buttons = typeof view.querySelectorAll === 'function' ? view.querySelectorAll('button') : [];
      for (let j = 0; j < buttons.length; j += 1) {
        const btn = buttons[j];
        if (!btn || !quotaRetryCore.isRetryButton(btn)) continue;
        if (runtime.isOwnPluginNode(btn)) continue;
        if (quotaRetryCore.isExcludedQuotaCardContext(btn)) continue;
        let existing = quotaRetryEntries.get(btn);
        const hasPendingRetry = !existing && hasPendingRetryAdoptionCandidate(view, now);
        const hit = quotaRetryCore.findQuotaBannerForRetryButton(btn, view, {
          allowZeroDuration: Boolean((existing && isQuotaEntryActive(existing)) || hasPendingRetry),
          nowMs: now,
        });
        if (!hit) continue;
        if (dismissedQuotaCards.has(hit.banner)) continue;
        let adoptedNow = false;
        if (!existing && hasPendingRetry) {
          existing = adoptVerifyingRetryEntryForButton(view, hit.banner, btn, now, hit);
          adoptedNow = Boolean(existing);
        }
        seenKeys.add(btn);
        if (existing) {
          if (adoptedNow) continue;
          existing.view = view;
          existing.banner = hit.banner;
          if (existing.chatCard && !existing.chatCard.isConnected) {
            attachQuotaChatCardAfterBanner(view, hit.banner, existing.chatCard);
          }
          if (hit.banner && typeof hit.banner.setAttribute === 'function') {
            if (isClaudeQuotaSlimStyleEnabled()) {
              if (hit.banner.getAttribute('data-ag-cs-quota-typea-hidden') !== '1') {
                hit.banner.setAttribute('data-ag-cs-quota-typea-hidden', '1');
              }
            } else {
              hit.banner.removeAttribute('data-ag-cs-quota-typea-hidden');
            }
          }
          if (hit.durationMs !== null && hit.durationMs !== existing.lastParsedMs) {
            existing.lastParsedMs = hit.durationMs;
            existing.resetKind = hit.resetKind;
            if (existing.backoff?.status === 'armed' && existing.backoff.attemptIndex === 0) {
              const reconciled = quotaRetryCore.reconcileTargetAt(
                existing.backoff.targetAt,
                now,
                hit.durationMs,
                quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS
              );
              if (reconciled !== existing.backoff.targetAt) {
                existing.backoff = {
                  ...existing.backoff,
                  targetAt: reconciled,
                  resetAt: Math.max(now, reconciled - quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS),
                };
                existing.targetAt = reconciled;
                existing.resetAt = existing.backoff.resetAt;
              }
            } else if (!isQuotaEntryActive(existing)) {
              existing.resetAt = hit.resetAt;
            }
          }
          if (existing.backoff?.status === 'verifying') {
            evaluateQuotaRetryVerification(existing, now);
          } else if (existing.armed && !isQuotaRetryConversationActive(existing)) {
            disarmQuotaRetryEntry(existing);
          } else {
            updateQuotaRetryEntryLabel(existing, now);
          }
        } else if (hit.durationMs !== null) {
          mountQuotaRetryWidget(view, hit.banner, btn, hit.durationMs, hit.resetAt, hit.resetKind);
        }
      }

      // 2. Type B: floating quota-limit card without Retry button (View plans / Enable overages)
      const viewCid = resolveQuotaRetryCascadeId(view);
      const isInactiveView = Boolean(activeCid && viewCid && !sameCascadeId(viewCid, activeCid));
      const typeBCards = quotaRetryCore.findQuotaLimitCards(view, { allowZeroDuration: true, nowMs: now });
      for (let k = 0; k < typeBCards.length; k += 1) {
        const hit = typeBCards[k];
        if (!hit || !hit.card || runtime.isOwnPluginNode(hit.card)) continue;
        if (dismissedQuotaCards.has(hit.card)) continue;
        if (isQuotaRetryNodeHidden(hit.card)) continue;
        seenSlimCards.add(hit.card);
        if (isInactiveView) {
          if (tagQuotaSlimBanner(hit.card, hit, view)) {
            slimChangedViews.add(view);
          }
          continue;
        }
        let existing = quotaRetryEntries.get(hit.card);
        if (!existing) {
          existing = adoptVerifyingContinueEntryForCard(view, hit, now);
        }
        if (existing) {
          seenKeys.add(hit.card);
          existing.view = view;
          existing.banner = hit.card;
          existing.actionRow = hit.actionRow;
          existing.anchorBtn = hit.anchorBtn;
          existing.awaitingCardUntil = 0;
          existing.viewPlansBtn = quotaRetryCore.findTypeBViewPlansButton(hit.card, hit.actionRow);
          bindQuotaContinueCloseBtn(existing, hit.closeBtn);
          if (existing.chatCard) {
            if (attachQuotaChatCardToView(view, existing.chatCard, !existing.chatCardMountedOnce)) {
              existing.chatCardMountedOnce = true;
            }
          }
          if (tagQuotaSlimBanner(hit.card, hit, view)) {
            slimChangedViews.add(view);
          }
          if (hit.resetAt > 0) {
            existing.lastParsedMs = hit.durationMs;
            existing.resetKind = hit.resetKind;
            if (existing.backoff?.status === 'armed' || existing.backoff?.status === 'verifying') {
              const reanchor = quotaRetryCore.reanchorBackoffIfLater(existing.backoff, hit.resetAt, now);
              if (reanchor.reanchored) {
                existing.backoff = reanchor.state;
                existing.resetAt = reanchor.state.resetAt;
                existing.targetAt = reanchor.state.targetAt;
                existing.armed = true;
                existing.fireSnapshot = null;
              } else if (existing.backoff.status === 'armed' && existing.backoff.attemptIndex === 0) {
                if (hit.resetKind === 'relative' && hit.durationMs !== null) {
                  const reconciled = quotaRetryCore.reconcileTargetAt(
                    existing.backoff.targetAt,
                    now,
                    hit.durationMs,
                    quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS
                  );
                  if (reconciled !== existing.backoff.targetAt) {
                    existing.backoff = {
                      ...existing.backoff,
                      targetAt: reconciled,
                      resetAt: Math.max(now, reconciled - quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS),
                    };
                    existing.targetAt = reconciled;
                    existing.resetAt = existing.backoff.resetAt;
                  }
                } else if (
                  hit.resetKind === 'absolute' &&
                  existing.backoff.resetAt - hit.resetAt > quotaRetryCore.TARGET_DRIFT_TOLERANCE_MS
                ) {
                  existing.backoff = quotaRetryCore.armBackoff(hit.resetAt, now);
                  existing.resetAt = existing.backoff.resetAt;
                  existing.targetAt = existing.backoff.targetAt;
                }
              }
            } else {
              existing.resetAt = hit.resetAt;
            }
          }
          if (existing.backoff?.status === 'verifying') {
            evaluateQuotaContinueVerification(existing, now);
          } else if (existing.backoff?.status === 'armed' && !isQuotaRetryConversationActive(existing)) {
            disarmQuotaRetryEntry(existing);
          } else {
            updateQuotaRetryEntryLabel(existing, now);
          }
        } else if (hit.durationMs !== null || hit.resetAt > 0) {
          const mounted = mountQuotaContinueWidget(view, hit);
          if (mounted) seenKeys.add(hit.card);
        }
      }
    }

    for (const [key, entry] of Array.from(quotaRetryEntries.entries())) {
      if (seenKeys.has(key)) continue;
      const keepDetachedContinue =
        entry.mode === 'continue' &&
        (entry.backoff?.status === 'verifying' || entry.sending || isContinueEntryAwaitingCard(entry, now));
      const keepDetachedRetry =
        entry.mode === 'retry' &&
        (entry.backoff?.status === 'verifying' || isRetryEntryAwaitingCard(entry, now));
      if (
        (keepDetachedContinue || keepDetachedRetry) &&
        entry.view?.isConnected &&
        isQuotaRetryConversationActive(entry, { allowDetachedBanner: true })
      ) {
        if (entry.mode === 'continue' && entry.banner && !entry.banner.isConnected && untagQuotaSlimBanner(entry.banner)) {
          slimChangedViews.add(entry.view);
        }
        continue;
      }
      removeQuotaRetryEntry(key, {
        preserveSlim: Boolean(entry.mode === 'continue' && entry.banner && seenSlimCards.has(entry.banner)),
      });
    }

    if (!isClaudeQuotaSlimStyleEnabled()) {
      if (cleanupAllQuotaSlimBanners()) refreshCrabClearanceForView(null);
    } else {
      for (const [slimCard, rec] of Array.from(quotaSlimTagRecords.entries())) {
        if (!seenSlimCards.has(slimCard) || !slimCard.isConnected) {
          if (untagQuotaSlimBanner(slimCard) && rec?.view) {
            slimChangedViews.add(rec.view);
          }
        }
      }
      if (slimChangedViews.size > 0) {
        for (const v of slimChangedViews) refreshCrabClearanceForView(v);
      }
    }
  }

  function teardownQuotaAutoRetry() {
    quotaAutoRetryMounted = false;
    clearAllQuotaRetryPendingTimers();
    quotaRetryComposing = false;
    if (quotaRetryTickTimer !== null) {
      clearInterval(quotaRetryTickTimer);
      quotaRetryTickTimer = null;
    }
    for (const key of Array.from(quotaRetryEntries.keys())) {
      removeQuotaRetryEntry(key);
    }
    quotaRetryEntries.clear();
    const cleanedSlim = cleanupAllQuotaSlimBanners();
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.' + QUOTA_CHAT_CARD_CLS + ', .' + QUOTA_RETRY_WRAP_CLS).forEach((el) => {
        try {
          el.remove();
        } catch {}
      });
      document.querySelectorAll('[data-ag-cs-quota-typea-hidden]').forEach((el) => {
        try {
          el.removeAttribute('data-ag-cs-quota-typea-hidden');
        } catch {}
      });
    }
    if (cleanedSlim || typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-ag-cs-crab-lifted]').forEach((el) => {
        clearCardCrabLift(el);
      });
      if (!runtime.destroyed) refreshCrabClearanceForView(null);
    }
  }

  return {
    findMessageListContainer,
    quotaRetryEntries, cleanupAllQuotaSlimBanners, onDocQuotaCompositionStart,
    onDocQuotaCompositionEnd, isQuotaEntryActive, disarmQuotaRetryEntry,
    checkQuotaRetryConversationSwitches, cancelQuotaRetryForComposer, syncQuotaAutoRetry,
    teardownQuotaAutoRetry,
    get quotaRetryInternalClick() { return quotaRetryInternalClick; },
  };
});
