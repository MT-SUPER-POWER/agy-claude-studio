(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createCaretAndFooter(runtime) {
  const {
    getEffectivePalette, setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame,
  } = runtime;

  // ── Smooth Typing Cursor Gliding Animation (.ag-cs-smooth-caret) ───────
  let caretTypingTimer = null;
  let caretRaf = 0;
  let pendingCaretTyping = false;
  let anySmoothCaretVisible = false;
  const emptyCaretProbeCache = new WeakMap();
  const caretPrevState = new WeakMap();

  function teardownSmoothCarets() {
    if (caretTypingTimer) {
      clearTimeout(caretTypingTimer);
      caretTypingTimer = null;
    }
    if (caretRaf) {
      cancelAnimationFrame(caretRaf);
      caretRaf = 0;
    }
    pendingCaretTyping = false;
    anySmoothCaretVisible = false;
    document.querySelectorAll('.ag-cs-smooth-caret').forEach((n) => n.remove());
    document.querySelectorAll('[data-ag-cs-smooth-caret]').forEach((n) => n.removeAttribute('data-ag-cs-smooth-caret'));
    document.querySelectorAll('[data-ag-cs-caret-host]').forEach((n) => n.removeAttribute('data-ag-cs-caret-host'));
  }

  function measureEditorCaretBox(ed) {
    if (!ed) return null;
    const edRect = ed.getBoundingClientRect();
    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(ed) : null;
    const padL = parseFloat(cs?.paddingLeft || '8') || 8;
    const padT = parseFloat(cs?.paddingTop || '8') || 8;
    const fontSize = parseFloat(cs?.fontSize || '14') || 14;
    const lineH = parseFloat(cs?.lineHeight || '22') || fontSize * 1.5 || 22;
    const estGlyphH = Math.max(16, Math.min(24, Math.round(fontSize * 1.28)));
    const defaultH = Math.max(16, Math.min(28, lineH));
    const estEmptyTopOffset = padT + Math.max(0, Math.round((defaultH - estGlyphH) / 2));

    const padR = parseFloat(cs?.paddingRight || '8') || 8;
    const checkScrollBounds = (box) => {
      if (!box || !box.collapsed) return box;
      if ((ed.scrollHeight || 0) > (ed.clientHeight || 0) + 2 && edRect.height > 0) {
        if (box.top < edRect.top - 4 || box.top + box.height > edRect.bottom + 6) {
          return { collapsed: false };
        }
      }
      // Keep the glide target inside the editor content box: a trailing collapsed space in a
      // `pre-wrap` line can report a rect past the right edge while Space is held down.
      if (edRect.width > 0 && Number.isFinite(box.left)) {
        const minLeft = edRect.left + padL - 2;
        const maxLeft = Math.max(edRect.left + padL, edRect.right - padR - 2);
        const left = Math.min(Math.max(box.left, minLeft), maxLeft);
        if (left !== box.left) return { ...box, left };
      }
      return box;
    };

    const DECORATOR_SEL = '[data-lexical-decorator], [contenteditable="false"]';
    const isBlockTag = (n) => /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE)$/.test(String(n?.nodeName || ''));
    const isDecoratorChip = (n) => {
      if (!n || n.nodeType !== 1 || n.nodeName === 'BR') return false;
      if (typeof n.hasAttribute === 'function' && n.hasAttribute('data-lexical-decorator')) return true;
      if (typeof n.getAttribute === 'function' && n.getAttribute('contenteditable') === 'false') return true;
      return !isBlockTag(n) && typeof n.querySelector === 'function' && Boolean(n.querySelector(DECORATOR_SEL));
    };
    const isZeroWidthText = (n) => Boolean(n && n.nodeType === 3 && String(n.textContent || '').replace(/[\u200b\ufeff]/g, '') === '');
    // Anchor the caret to the trailing edge of an inline decorator chip (`/` pill, Quote chip).
    const anchorAfterChip = (chip) => {
      if (!chip || typeof chip.getBoundingClientRect !== 'function') return null;
      const crs = typeof chip.getClientRects === 'function' ? chip.getClientRects() : null;
      const rect = crs && crs.length > 0 ? crs[crs.length - 1] : chip.getBoundingClientRect();
      if (!rect || !(rect.height > 0) || !(rect.right > 0 || rect.top > 0)) return null;
      const h = Math.min(estGlyphH, rect.height);
      return { collapsed: true, left: rect.right, top: rect.top + Math.max(0, (rect.height - h) / 2), height: h };
    };
    const findChipBefore = (node) => {
      let cur = node;
      for (let depth = 0; cur && cur !== ed && depth < 4; depth += 1) {
        let prev = cur.previousSibling;
        while (prev && isZeroWidthText(prev)) prev = prev.previousSibling;
        if (prev) return isDecoratorChip(prev) ? prev : null;
        const parent = cur.parentNode;
        if (!parent || parent === ed || isBlockTag(parent)) return null;
        cur = parent;
      }
      return null;
    };
    const editorHasDecorator = () => typeof ed.querySelector === 'function' && Boolean(ed.querySelector(DECORATOR_SEL));

    const cacheEmptyProbe = (boxRect) => {
      if (boxRect && boxRect.height > 0 && boxRect.height < 36 && edRect.height > 0) {
        emptyCaretProbeCache.set(ed, {
          dx: boxRect.left - edRect.left,
          dy: boxRect.top - edRect.top,
          height: boxRect.height,
        });
      }
    };

    if (typeof document.getSelection === 'function') {
      const sel = document.getSelection();
      if (sel && sel.rangeCount > 0) {
        if (!sel.isCollapsed) return { collapsed: false };
        const range = sel.getRangeAt(0);
        if (ed.contains && ed.contains(range.startContainer)) {
          const rects = typeof range.getClientRects === 'function' ? range.getClientRects() : [];
          const r0 = rects && rects.length > 0 ? rects[rects.length - 1] : typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
          const sc0 = range.startContainer;
          const so0 = range.startOffset;
          const chipBeforeEl = sc0 && sc0.nodeType === 1 && so0 > 0 && isDecoratorChip(sc0.childNodes?.[so0 - 1]) ? sc0.childNodes[so0 - 1] : null;
          if (r0 && r0.height > 0 && (r0.left > 0 || r0.top > 0)) {
            if (chipBeforeEl) {
              // A stale/leading rect left of the chip while typing continues after it: trust the chip edge.
              const chipBox = anchorAfterChip(chipBeforeEl);
              if (chipBox && r0.left < chipBox.left - 2 && r0.top < chipBox.top + chipBox.height && r0.top + r0.height > chipBox.top) {
                return checkScrollBounds(chipBox);
              }
            }
            return checkScrollBounds({ collapsed: true, left: r0.left, top: r0.top, height: r0.height });
          }

          // Measure empty line / <br> at the exact selection container & offset (never ed.querySelector('br'))
          const sc = range.startContainer;
          const so = range.startOffset;
          if (sc && sc.nodeType === 3) {
            // Text node (often a \u200b after a decorator) without a usable client rect.
            const chip = findChipBefore(sc);
            const chipBox = chip ? anchorAfterChip(chip) : null;
            if (chipBox) return checkScrollBounds(chipBox);
          }
          if (sc?.nodeName === 'BR' && typeof sc.getBoundingClientRect === 'function') {
            const brRect = sc.getBoundingClientRect();
            if (brRect && brRect.height > 0 && (brRect.left > 0 || brRect.top > 0)) {
              if (!ed.textContent) cacheEmptyProbe(brRect);
              return checkScrollBounds({ collapsed: true, left: brRect.left, top: brRect.top, height: brRect.height });
            }
          }
          if (sc && sc.nodeType === 1) {
            const childAt = sc.childNodes?.[so];
            if (childAt?.nodeName === 'BR' && typeof childAt.getBoundingClientRect === 'function') {
              const brRect = childAt.getBoundingClientRect();
              if (brRect && brRect.height > 0 && (brRect.left > 0 || brRect.top > 0)) {
                if (sc.childNodes.length <= 1 && !ed.textContent) cacheEmptyProbe(brRect);
                return checkScrollBounds({ collapsed: true, left: brRect.left, top: brRect.top, height: brRect.height });
              }
            }
            const childPrev = so > 0 ? sc.childNodes?.[so - 1] : null;
            if (childPrev?.nodeName === 'BR' && typeof childPrev.getBoundingClientRect === 'function') {
              const brRect = childPrev.getBoundingClientRect();
              if (brRect && brRect.height > 0 && (brRect.left > 0 || brRect.top > 0)) {
                const isManagedEmptyLine =
                  (typeof childPrev.hasAttribute === 'function' && childPrev.hasAttribute('data-lexical-managed-linebreak')) ||
                  sc.childNodes.length === 1;
                const scRect = typeof sc.getBoundingClientRect === 'function' ? sc.getBoundingClientRect() : null;
                const lineLeft = scRect && scRect.left > 0 ? scRect.left : brRect.left;
                const lineTop = isManagedEmptyLine ? brRect.top : brRect.bottom;
                const box = { collapsed: true, left: lineLeft, top: lineTop, height: brRect.height };
                if (isManagedEmptyLine && sc.childNodes.length <= 1 && !ed.textContent) cacheEmptyProbe(box);
                return checkScrollBounds(box);
              }
            }
            if (chipBeforeEl) {
              const chipBox = anchorAfterChip(chipBeforeEl);
              if (chipBox) return checkScrollBounds(chipBox);
            }
            if (typeof sc.getBoundingClientRect === 'function' && sc !== ed) {
              const scRect = sc.getBoundingClientRect();
              if (scRect && (scRect.left > 0 || scRect.top > 0)) {
                return checkScrollBounds({
                  collapsed: true,
                  left: scRect.left,
                  top: scRect.top,
                  height: Math.min(estGlyphH, scRect.height || estGlyphH),
                });
              }
            }
          }
        }
      }
    }

    // A non-empty editor (text or decorator chips) must never fall back to the empty-editor origin;
    // hide the glide caret and let the native one show until a real rect is available.
    if (String(ed.textContent || '').replace(/[\u200b\ufeff]/g, '').length > 0 || editorHasDecorator()) {
      return { collapsed: false };
    }

    const cached = emptyCaretProbeCache.get(ed);
    if (cached) {
      return checkScrollBounds({
        collapsed: true,
        left: edRect.left + cached.dx,
        top: edRect.top + cached.dy,
        height: cached.height,
      });
    }

    return checkScrollBounds({
      collapsed: true,
      left: edRect.left + padL,
      top: edRect.top + estEmptyTopOffset,
      height: estGlyphH,
    });
  }

  function syncSmoothCaret(isTypingEvent = false) {
    if (runtime.destroyed || runtime.cfg.smoothCaret === false) {
      teardownSmoothCarets();
      return;
    }

    const editors = Array.from(document.querySelectorAll('[data-testid="agent-input-box"] [contenteditable="true"]'));
    const activeEl = document.activeElement;
    let visibleCount = 0;

    for (const ed of editors) {
      const host = ed.parentElement;
      if (!host) continue;
      if (host.getAttribute('data-ag-cs-caret-host') !== '1') {
        host.setAttribute('data-ag-cs-caret-host', '1');
      }
      let caret = host.querySelector('.ag-cs-smooth-caret');
      if (!caret) {
        caret = document.createElement('div');
        caret.className = 'ag-cs-smooth-caret';
        caret.setAttribute('aria-hidden', 'true');
        caret.setAttribute('data-ag-no-i18n', '');
        host.appendChild(caret);
      }

      const isFocused = activeEl === ed || (activeEl && ed.contains && ed.contains(activeEl));
      if (!isFocused) {
        if (caret.getAttribute('data-ag-cs-caret-visible') !== null) {
          caret.removeAttribute('data-ag-cs-caret-visible');
        }
        if (ed.getAttribute('data-ag-cs-smooth-caret') !== null) {
          ed.removeAttribute('data-ag-cs-smooth-caret');
        }
        continue;
      }

      const measured = measureEditorCaretBox(ed);
      if (!measured || !measured.collapsed) {
        if (caret.getAttribute('data-ag-cs-caret-visible') !== null) {
          caret.removeAttribute('data-ag-cs-caret-visible');
        }
        if (ed.getAttribute('data-ag-cs-smooth-caret') !== null) {
          ed.removeAttribute('data-ag-cs-smooth-caret');
        }
        continue;
      }

      const hostRect = host.getBoundingClientRect();
      const x = Math.round(measured.left - hostRect.left - (host.clientLeft || 0) + (host.scrollLeft || 0));
      const y = Math.round(measured.top - hostRect.top - (host.clientTop || 0) + (host.scrollTop || 0));
      const h = Math.max(15, Math.round(measured.height || 18));
      const wasVisible = caret.getAttribute('data-ag-cs-caret-visible') === '1';
      const cleanText = (ed.textContent || '').replace(/\u200b/g, '');
      const isNowEmpty =
        cleanText.length === 0 &&
        ed.querySelectorAll('p, div').length <= 1 &&
        !(typeof ed.querySelector === 'function' && ed.querySelector('[data-lexical-decorator], [contenteditable="false"]'));
      const prev = caretPrevState.get(caret);
      const clearedToEmpty = Boolean(prev && prev.empty === false && isNowEmpty);

      if (!wasVisible || clearedToEmpty) {
        caret.style.transition = 'none';
        caret.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        caret.style.height = `${h}px`;
        void caret.offsetWidth;
        caret.style.transition = '';
      } else if (!prev || prev.x !== x || prev.y !== y || prev.h !== h) {
        caret.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        caret.style.height = `${h}px`;
      }
      caretPrevState.set(caret, { x, y, h, empty: isNowEmpty });

      if (caret.getAttribute('data-ag-cs-caret-visible') !== '1') {
        caret.setAttribute('data-ag-cs-caret-visible', '1');
      }
      if (ed.getAttribute('data-ag-cs-smooth-caret') !== '1') {
        ed.setAttribute('data-ag-cs-smooth-caret', '1');
      }
      visibleCount += 1;

      if (isTypingEvent) {
        if (caret.getAttribute('data-ag-cs-caret-typing') !== '1') {
          caret.setAttribute('data-ag-cs-caret-typing', '1');
        }
        if (caretTypingTimer) clearTimeout(caretTypingTimer);
        caretTypingTimer = setTimeout(() => {
          caretTypingTimer = null;
          if (caret.isConnected) caret.removeAttribute('data-ag-cs-caret-typing');
        }, 420);
      } else if (prev && (prev.x !== x || prev.y !== y) && typeof caret.getAnimations === 'function') {
        for (const anim of caret.getAnimations()) {
          if (anim && anim.animationName === 'ag-cs-caret-blink') anim.currentTime = 0;
        }
      }
    }
    anySmoothCaretVisible = visibleCount > 0;
  }

  function queueSmoothCaret(isTyping = false, immediate = false) {
    if (runtime.destroyed || runtime.cfg.smoothCaret === false) return;
    if (isTyping) pendingCaretTyping = true;
    if (immediate) {
      const typingNow = pendingCaretTyping || isTyping;
      pendingCaretTyping = false;
      syncSmoothCaret(typingNow);
    }
    if (caretRaf) cancelAnimationFrame(caretRaf);
    if (typeof requestAnimationFrame === 'function') {
      caretRaf = requestAnimationFrame(() => {
        caretRaf = 0;
        const typingNow = pendingCaretTyping;
        pendingCaretTyping = false;
        syncSmoothCaret(typingNow);
      });
    }
  }

  // ── Composer Footer Widgets (Placeholder, Effort Tag, Inline Stats, Ring, Crab Clearance) ──
  function setCrabClearanceAttr(el, attrName, active) {
    if (!el) return;
    if (active) {
      if (el.getAttribute(attrName) !== '1') el.setAttribute(attrName, '1');
    } else if (el.hasAttribute(attrName)) {
      el.removeAttribute(attrName);
    }
  }

  function isClaudeQuotaSlimStyleEnabled() {
    if (runtime.destroyed) return false;
    const html = document.documentElement;
    if (!html || !html.hasAttribute?.('data-ag-cs-style')) return false;
    if (runtime.cfg.composerRestyle === false && getEffectivePalette() === 'host') return false;
    return true;
  }

  function clearCardCrabLift(card) {
    if (!card) return;
    const hadAttr = Boolean(card.hasAttribute?.('data-ag-cs-crab-lifted'));
    if (hadAttr) {
      card.removeAttribute('data-ag-cs-crab-lifted');
    }
    const curLift =
      typeof card.style?.getPropertyValue === 'function'
        ? card.style.getPropertyValue('--ag-cs-crab-lift')
        : card.style?.['--ag-cs-crab-lift'];
    if (hadAttr || curLift) {
      card.style?.removeProperty?.('--ag-cs-crab-lift');
    }
  }

  function syncCrabClearance(card, inputBox, active) {
    if (!inputBox) {
      clearCardCrabLift(card);
      return;
    }
    const composerShell =
      card.closest('#antigravity\\.agentSidePanelInputBox') ||
      (card.parentElement === inputBox ? card : card.parentElement);
    let hasLowerClearance = false;
    const slimStyleActive = isClaudeQuotaSlimStyleEnabled();
    const hasQuotaSlimActive =
      slimStyleActive && inputBox.getAttribute?.('data-ag-cs-quota-slim-active') === '1';
    const crabVisible = Boolean(active) && !hasQuotaSlimActive;

    // 0a. Active running-items-panel directly above composer card inside composerShell
    if (composerShell && composerShell !== card) {
      for (const ch of Array.from(composerShell.children)) {
        if (ch === card) break;
        const panel =
          ch.getAttribute?.('data-testid') === 'running-items-panel'
            ? ch
            : ch.querySelector?.('[data-testid="running-items-panel"]');
        const isActivePanel = Boolean(panel && String(panel.className || '').includes('grid-rows-[1fr]'));
        const shouldClear = crabVisible && isActivePanel && !hasLowerClearance;
        setCrabClearanceAttr(ch, 'data-ag-cs-queued', shouldClear);
        if (shouldClear) hasLowerClearance = true;
      }
    }

    // 0b. Queued-Message ("待发消息 / 排队中的消息") & floating banners inside [data-testid="agent-input-box"]
    const ibChildren = Array.from(inputBox.children);
    const shellIdx = ibChildren.indexOf(composerShell);
    const beforeShell = shellIdx >= 0 ? ibChildren.slice(0, shellIdx) : ibChildren;
    for (let i = beforeShell.length - 1; i >= 0; i--) {
      const ch = beforeShell[i];
      if (ch === card) continue;
      if (ch.classList && (ch.classList.contains('ag-cs-hud-top-bar') || ch.classList.contains('ag-cs-hud-bottom-bar'))) {
        continue;
      }
      const isQuotaSlot = slimStyleActive && ch.getAttribute?.('data-ag-cs-quota-slot') === '1';
      if (isQuotaSlot) {
        // Slim Claude quota banner sits flush above composer; crab/top-HUD/rim are hidden via CSS while it is shown.
        setCrabClearanceAttr(ch, 'data-ag-cs-queued', false);
        continue;
      }
      const isHolidayHatSlot = Boolean(
        ch.querySelector?.('[data-testid="holiday-hat-button"], [data-testid="holiday-hat-card-wrapper"]')
      );
      if (isHolidayHatSlot) {
        // Antigravity's native holiday hat & drawer sit flush on the composer top edge; never push them up by 46px.
        setCrabClearanceAttr(ch, 'data-ag-cs-queued', false);
        continue;
      }
      const hasQueued = ch.childElementCount > 0 || (ch.textContent || '').trim().length > 0;
      const shouldClear = crabVisible && hasQueued && !hasLowerClearance;
      setCrabClearanceAttr(ch, 'data-ag-cs-queued', shouldClear);
      if (shouldClear) hasLowerClearance = true;
    }

    clearCardCrabLift(card);

    // 0c. Takeover Q&A / Permission Card & Side-Question Panel rendered above agent-input-box
    const inputSlot =
      inputBox.parentElement &&
      inputBox.parentElement.classList &&
      inputBox.parentElement.classList.contains('contents')
        ? inputBox.parentElement
        : inputBox;
    const hostWrap = inputSlot.parentElement;
    if (hostWrap) {
      const siblings = Array.from(hostWrap.children);
      const slotIdx = siblings.indexOf(inputSlot);
      for (let i = slotIdx - 1; i >= 0; i--) {
        const sib = siblings[i];
        const isTakeoverOrSideQ =
          sib.getAttribute?.('data-testid') === 'interaction-takeover-card' ||
          sib.getAttribute?.('data-testid') === 'side-question-panel' ||
          Boolean(sib.querySelector?.('[data-testid="interaction-takeover-card"], [data-testid="side-question-panel"]'));
        if (!isTakeoverOrSideQ) {
          if (sib.hasAttribute?.('data-ag-cs-takeover')) {
            setCrabClearanceAttr(sib, 'data-ag-cs-takeover', false);
          }
          continue;
        }
        const shouldClear = crabVisible && !hasLowerClearance;
        setCrabClearanceAttr(sib, 'data-ag-cs-takeover', shouldClear);
        if (shouldClear) hasLowerClearance = true;
      }
    }

    // 0d. Tuck crab when slash-command / mention listbox popup or native holiday-reset drawer opens inside agent-input-box
    const shouldTuck =
      Boolean(crabVisible) &&
      Boolean(
        typeof inputBox.querySelector === 'function' &&
          inputBox.querySelector(
            '[role="listbox"], [role="option"], [data-testid="slash-command-menu"], [data-testid="holiday-hat-card-wrapper"][data-open="true"]'
          )
      );
    if (shouldTuck) {
      if (inputBox.getAttribute?.('data-ag-cs-crab-tucked') !== '1') {
        inputBox.setAttribute('data-ag-cs-crab-tucked', '1');
      }
    } else if (inputBox.hasAttribute?.('data-ag-cs-crab-tucked')) {
      inputBox.removeAttribute('data-ag-cs-crab-tucked');
    }
  }

  const UM_CAPSULE_ID = 'ag-usage-monitor-capsule';
  const UM_SPLIT_STYLE_ID = 'ag-cs-um-split-css';
  const UM_CTX_PROXY_CLS = 'ag-cs-um-ctx-proxy';
  let umFooterSplitCleaned = false;

  function cleanupUsageMonitorFooterSplit(force = false) {
    if (!force && umFooterSplitCleaned) return;
    umFooterSplitCleaned = !force;
    const cap = document.getElementById(UM_CAPSULE_ID);
    const sr = cap && cap.shadowRoot;
    if (sr) {
      try {
        const el =
          typeof sr.getElementById === 'function'
            ? sr.getElementById(UM_SPLIT_STYLE_ID)
            : sr.querySelector?.('#' + UM_SPLIT_STYLE_ID);
        if (el) el.remove();
      } catch {}
    }
    document.querySelectorAll('.' + UM_CTX_PROXY_CLS + ', .ag-cs-um-multi-proxy').forEach((el) => el.remove());
  }

  return {
    teardownSmoothCarets, syncSmoothCaret, queueSmoothCaret, isClaudeQuotaSlimStyleEnabled,
    clearCardCrabLift, syncCrabClearance, cleanupUsageMonitorFooterSplit,
    get caretRaf() { return caretRaf; },
    set caretRaf(value) { caretRaf = value; },
    get anySmoothCaretVisible() { return anySmoothCaretVisible; },
  };
});
