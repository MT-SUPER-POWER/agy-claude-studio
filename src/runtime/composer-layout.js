(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createComposerLayout(runtime) {
  const {
    usageCore, periodicCore, isUsageStatsEnabled, getLang, uiText, effortCutCache,
    isEffortSliderEnabled, sameCascadeId, normalizeCascadeId, resolveCascadeId, activeTrajCache,
    getKnownMaxContextForCard, createEmptyConvoData, resolveCardConvoData, closeContextPopover,
    formatCompactK, syncPassiveQuotaCache, resolveEffectiveRingMode, isQuotaRingMode,
    getRingTelemetryForCard, teardownCompactGuideHints, syncCompactGuideHint, ringDasharray,
    singleRingSvg, dualRingSvg, renderContextPopoverContent, positionPopoverAboveAnchor,
    openContextPopover, fetchActiveConvo, isMascotEnabled, syncCrab, resolveDotsScope, resolveScopeLocalCascadeId,
    syncWorkingDots, syncWorkingDotsForScope, getMountedWorkingDotsSlots, clearTurnBadges, syncTurnBadges,
    hasAnySurroundHudEnabled, syncSurroundHud, closeEffortPopover, getModelFiberProps,
    stripEffortBadgeSuffix, findModelEffortBadgeSpan, clearInlineEffortBadge, isModelButtonLocked, syncPeriodicTrigger,
    syncOrchestratorSwitch, syncEffortSwitch, pruneStaleOrchTriggers, syncSmoothCaret, syncCrabClearance, cleanupUsageMonitorFooterSplit,
    syncPinRightPane, setAttrIfChanged, removeAttrIfPresent,
    findHomeRoot, isHomeComposer, isHostViewHidden, pickPrimaryComposer,
    requestAnimationFrame, cancelAnimationFrame,
  } = runtime;

  // Icons adapted from Lucide (https://lucide.dev), ISC License
  const STAT_ICON_TURNS = '<svg class="ag-cs-stat-svg is-turns" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const STAT_ICON_SPEED = '<svg class="ag-cs-stat-svg is-speed" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>';
  const STAT_ICON_TOTAL = '<svg class="ag-cs-stat-svg is-total" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2"/></svg>';
  const STAT_ICON_CACHE = '<svg class="ag-cs-stat-svg is-cache" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>';
  const STAT_SPECS = [
    ['ag-cs-stat-turns', STAT_ICON_TURNS],
    ['ag-cs-stat-speed', STAT_ICON_SPEED],
    ['ag-cs-stat-total', STAT_ICON_TOTAL],
    ['ag-cs-stat-cache', STAT_ICON_CACHE],
  ];

  const SEASONAL_SNOW_PROPS = ['--ag-cs-snow-top', '--ag-cs-snow-bottom'];
  const SEASONAL_FROST_PROPS = ['--ag-cs-frost-top', '--ag-cs-frost-bottom'];
  const frostWakeState = new WeakMap();
  const activeFrostNudges = new Map();
  let seasonalResizeObserver = null;
  const observedSeasonalTargets = new Set();
  let seasonalResizeRaf = 0;
  const pendingSeasonalCards = new Set();

  function setOrClearCssVar(el, prop, value) {
    if (!el?.style) return;
    const cur = el.style.getPropertyValue?.(prop) || '';
    if (value) {
      if (cur !== value) el.style.setProperty?.(prop, value);
    } else if (cur) {
      el.style.removeProperty?.(prop);
    }
  }

  function findDirectChildByTestId(parent, testId) {
    if (!parent?.children) return null;
    for (const ch of parent.children) {
      if (ch?.getAttribute?.('data-testid') === testId) return ch;
    }
    return null;
  }

  function findTier1Box(card) {
    if (!card) return null;
    if (card.children) {
      for (const ch of card.children) {
        if (ch?.tagName === 'DIV' && ch.classList?.contains('relative') && ch.classList?.contains('w-full')) {
          return ch;
        }
      }
    }
    return card.querySelector?.(':scope > div.relative.w-full') || card.querySelector?.('div.relative.w-full') || null;
  }

  function isCollapsedComposerPill(card, compEl) {
    if (compEl?.classList?.contains('agy-floating-composer-pill')) return true;
    if (
      compEl?.getAttribute?.('data-testid') === 'aux-pane-floating-composer' &&
      compEl.getAttribute?.('data-mode') === 'collapsed'
    ) {
      return true;
    }
    return Boolean(
      card?.closest?.('.agy-floating-composer-pill, [data-testid="aux-pane-floating-composer"][data-mode="collapsed"]')
    );
  }

  function restoreFrostNudge(card) {
    const entry = activeFrostNudges.get(card);
    if (entry) entry.restore();
  }

  function clearSeasonalOverlayVars(compEl, card) {
    const snowOverlay = findDirectChildByTestId(compEl, 'holiday-snow-overlay');
    const frostOverlay = findDirectChildByTestId(card, 'holiday-frost-overlay');
    if (snowOverlay) {
      for (const prop of SEASONAL_SNOW_PROPS) setOrClearCssVar(snowOverlay, prop, '');
    }
    if (frostOverlay) {
      for (const prop of SEASONAL_FROST_PROPS) setOrClearCssVar(frostOverlay, prop, '');
    }
  }

  function ensureSeasonalResizeObserver() {
    if (seasonalResizeObserver || typeof ResizeObserver !== 'function') return seasonalResizeObserver;
    try {
      seasonalResizeObserver = new ResizeObserver((entries) => {
        if (runtime.destroyed || runtime.cfg.composerRestyle === false) return;
        for (const entry of entries) {
          const target = entry.target;
          const card = target?.classList?.contains('surface-composer-card')
            ? target
            : target?.querySelector?.('.surface-composer-card') || target?.closest?.('.surface-composer-card');
          if (card && card.isConnected && !activeFrostNudges.has(card)) {
            pendingSeasonalCards.add(card);
          }
        }
        if (pendingSeasonalCards.size && !seasonalResizeRaf && typeof requestAnimationFrame === 'function') {
          seasonalResizeRaf = requestAnimationFrame(() => {
            seasonalResizeRaf = 0;
            if (runtime.destroyed || runtime.cfg.composerRestyle === false) {
              pendingSeasonalCards.clear();
              return;
            }
            const batch = Array.from(pendingSeasonalCards);
            pendingSeasonalCards.clear();
            for (const c of batch) {
              if (c.isConnected) syncSeasonalOverlays(c);
            }
          });
        }
      });
    } catch {
      seasonalResizeObserver = null;
    }
    return seasonalResizeObserver;
  }

  function observeSeasonalTargets(compEl, card, tier1) {
    const ro = ensureSeasonalResizeObserver();
    if (!ro) return;
    for (const el of [compEl, card, tier1]) {
      if (el && !observedSeasonalTargets.has(el)) {
        try {
          ro.observe(el);
          observedSeasonalTargets.add(el);
        } catch {}
      }
    }
  }

  function pruneDisconnectedSeasonalTargets() {
    if (observedSeasonalTargets.size) {
      for (const el of observedSeasonalTargets) {
        if (!el || !el.isConnected) {
          try { seasonalResizeObserver?.unobserve?.(el); } catch {}
          observedSeasonalTargets.delete(el);
        }
      }
    }
    if (pendingSeasonalCards.size) {
      for (const card of pendingSeasonalCards) {
        if (!card || !card.isConnected) pendingSeasonalCards.delete(card);
      }
    }
  }

  function teardownSeasonalOverlays() {
    if (seasonalResizeRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(seasonalResizeRaf);
    }
    seasonalResizeRaf = 0;
    pendingSeasonalCards.clear();
    for (const entry of Array.from(activeFrostNudges.values())) {
      try { entry.restore(); } catch {}
    }
    activeFrostNudges.clear();
    if (seasonalResizeObserver) {
      try { seasonalResizeObserver.disconnect(); } catch {}
      seasonalResizeObserver = null;
    }
    observedSeasonalTargets.clear();
    for (const el of document.querySelectorAll('[data-testid="holiday-snow-overlay"]')) {
      for (const prop of SEASONAL_SNOW_PROPS) setOrClearCssVar(el, prop, '');
    }
    for (const el of document.querySelectorAll('[data-testid="holiday-frost-overlay"]')) {
      for (const prop of SEASONAL_FROST_PROPS) setOrClearCssVar(el, prop, '');
    }
  }

  function syncCrabSnowLift(card, compEl, snowOverlay, isCollapsed, snowTopRelToCard) {
    if (!card?.style) return;
    const crabOnCard =
      isMascotEnabled() &&
      !isCollapsed &&
      (card === currentPrimaryCard || card.getAttribute?.('data-ag-cs-crab-anchor') === 'composer');
    let visibleSnow = false;
    if (crabOnCard && snowOverlay) {
      const inlineDisp = snowOverlay.style?.display || snowOverlay.style?.getPropertyValue?.('display') || '';
      const computedDisp = typeof getComputedStyle === 'function' ? getComputedStyle(snowOverlay)?.display || '' : '';
      visibleSnow = inlineDisp !== 'none' && computedDisp !== 'none';
    }
    if (!visibleSnow) {
      setOrClearCssVar(card, '--ag-cs-crab-lift', '');
      return;
    }
    let relTop = snowTopRelToCard;
    if (typeof relTop !== 'number' || !Number.isFinite(relTop)) {
      const snowRect = snowOverlay.getBoundingClientRect?.();
      const cardRect = card.getBoundingClientRect?.();
      if (snowRect && snowRect.height > 0 && cardRect && cardRect.height > 0) {
        relTop = Math.round(snowRect.top - cardRect.top);
      } else {
        const cardTop = typeof card.offsetTop === 'number' && card.offsetTop > 0 ? card.offsetTop : 0;
        relTop = -cardTop;
      }
    }
    if (Math.abs(relTop) <= 8) {
      const ridgeRaw = parseFloat(snowOverlay.style?.getPropertyValue?.('--snow-ridge-top') || '');
      const ridgePx = Number.isFinite(ridgeRaw) && ridgeRaw < 0 ? Math.min(16, Math.round(-ridgeRaw)) : 8;
      // Lift Clawd onto the snow crest so its feet stand cleanly above the ridge
      const liftPx = Math.max(0, ridgePx - 1);
      setOrClearCssVar(card, '--ag-cs-crab-lift', liftPx > 0 ? `${liftPx}px` : '');
    } else {
      setOrClearCssVar(card, '--ag-cs-crab-lift', '');
    }
  }

  // Align v2.38+ seasonal snow & frost overlays with Tier-1 input box across HUD/banner layouts
  // (adapted from 0DNANCY/agy-claude-style, Copyright (c) 2026 0DNANCY, MIT License)
  function syncSeasonalOverlays(card) {
    if (!card) return;
    const compEl = card.parentElement;
    const snowOverlay = findDirectChildByTestId(compEl, 'holiday-snow-overlay');
    const frostOverlay = findDirectChildByTestId(card, 'holiday-frost-overlay');
    const isCollapsed = isCollapsedComposerPill(card, compEl);
    if (!snowOverlay && !frostOverlay) {
      restoreFrostNudge(card);
      setOrClearCssVar(card, '--ag-cs-crab-lift', '');
      return;
    }
    if (runtime.cfg.composerRestyle === false || isCollapsed) {
      restoreFrostNudge(card);
      clearSeasonalOverlayVars(compEl, card);
      syncCrabSnowLift(card, compEl, snowOverlay, isCollapsed, null);
      return;
    }

    const tier1 = findTier1Box(card);
    const compRect = compEl?.getBoundingClientRect?.();
    const cardRect = card.getBoundingClientRect?.();
    const tier1Rect = tier1?.getBoundingClientRect?.();
    const hasLiveRects = Boolean(
      tier1Rect && tier1Rect.height > 0 && cardRect && cardRect.height > 0 && compRect && compRect.height > 0
    );

    let snowTopRelToCard = null;
    if (snowOverlay) {
      if (hasLiveRects) {
        const compPadTop = compRect.top + (compEl.clientTop || 0);
        const compPadBottom = compEl.clientHeight > 0 ? compPadTop + compEl.clientHeight : compRect.bottom;
        const snowTopPx = Math.max(0, Math.round(tier1Rect.top - compPadTop));
        const snowBottomPx = Math.max(0, Math.round(compPadBottom - tier1Rect.bottom));
        setOrClearCssVar(snowOverlay, '--ag-cs-snow-top', snowTopPx > 0 ? `${snowTopPx}px` : '');
        setOrClearCssVar(snowOverlay, '--ag-cs-snow-bottom', `${snowBottomPx}px`);
        snowTopRelToCard = Math.round(tier1Rect.top - cardRect.top);
      } else {
        const cardTop = typeof card.offsetTop === 'number' && card.offsetTop > 0 ? card.offsetTop : 0;
        const tier1Top = tier1 && typeof tier1.offsetTop === 'number' && tier1.offsetTop > 0 ? tier1.offsetTop : 0;
        const snowTopPx = Math.round(cardTop + tier1Top);
        setOrClearCssVar(snowOverlay, '--ag-cs-snow-top', snowTopPx > 0 ? `${snowTopPx}px` : '');
        snowTopRelToCard = Math.round(tier1Top);
        if (
          compEl &&
          typeof compEl.offsetHeight === 'number' &&
          compEl.offsetHeight > 0 &&
          tier1 &&
          typeof tier1.offsetHeight === 'number' &&
          tier1.offsetHeight > 0
        ) {
          const snowBottomPx = Math.max(0, Math.round(compEl.offsetHeight - (cardTop + tier1Top + tier1.offsetHeight)));
          setOrClearCssVar(snowOverlay, '--ag-cs-snow-bottom', `${snowBottomPx}px`);
        } else {
          setOrClearCssVar(snowOverlay, '--ag-cs-snow-bottom', '');
        }
      }
    }
    syncCrabSnowLift(card, compEl, snowOverlay, false, snowTopRelToCard);

    if (frostOverlay) {
      if (hasLiveRects) {
        const cardPadTop = cardRect.top + (card.clientTop || 0);
        const cardPadBottom = card.clientHeight > 0 ? cardPadTop + card.clientHeight : cardRect.bottom;
        const frostTopPx = Math.max(0, Math.round(tier1Rect.top - cardPadTop));
        const frostBottomPx = Math.max(0, Math.round(cardPadBottom - tier1Rect.bottom));
        setOrClearCssVar(frostOverlay, '--ag-cs-frost-top', frostTopPx > 0 ? `${frostTopPx}px` : '');
        setOrClearCssVar(frostOverlay, '--ag-cs-frost-bottom', `${frostBottomPx}px`);
      } else {
        const tier1Top = tier1 && typeof tier1.offsetTop === 'number' && tier1.offsetTop > 0 ? Math.round(tier1.offsetTop) : 0;
        setOrClearCssVar(frostOverlay, '--ag-cs-frost-top', tier1Top > 0 ? `${tier1Top}px` : '');
        if (
          typeof card.offsetHeight === 'number' &&
          card.offsetHeight > 0 &&
          tier1 &&
          typeof tier1.offsetHeight === 'number' &&
          tier1.offsetHeight > 0
        ) {
          const frostBottomPx = Math.max(0, Math.round(card.offsetHeight - (tier1Top + tier1.offsetHeight)));
          setOrClearCssVar(frostOverlay, '--ag-cs-frost-bottom', `${frostBottomPx}px`);
        } else {
          setOrClearCssVar(frostOverlay, '--ag-cs-frost-bottom', '');
        }
      }
    }

    observeSeasonalTargets(compEl, card, tier1);

    if (frostOverlay && !isHostViewHidden(card) && typeof requestAnimationFrame === 'function') {
      const frostCanvas = frostOverlay.querySelector?.('canvas');
      if (frostCanvas && frostCanvas.width === 300 && frostCanvas.height === 150 && card.style?.setProperty) {
        const wake = frostWakeState.get(frostCanvas);
        if ((!wake || (!wake.pending && !wake.done)) && !activeFrostNudges.has(card)) {
          const state = { pending: true, done: false };
          frostWakeState.set(frostCanvas, state);
          const prevGapVal = card.style.getPropertyValue?.('gap') || '';
          const prevGapPrio = card.style.getPropertyPriority?.('gap') || '';
          const nudgeVal = 'calc(var(--ag-cs-composer-gap, 6px) + 1px)';
          let raf1 = 0;
          let raf2 = 0;
          let restored = false;
          const restore = () => {
            if (restored) return;
            restored = true;
            if (raf1 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf1);
            if (raf2 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf2);
            raf1 = 0;
            raf2 = 0;
            activeFrostNudges.delete(card);
            state.pending = false;
            if ((card.style.getPropertyValue?.('gap') || '') === nudgeVal) {
              if (prevGapVal) card.style.setProperty('gap', prevGapVal, prevGapPrio);
              else card.style.removeProperty('gap');
            }
          };
          activeFrostNudges.set(card, { restore });
          card.style.setProperty('gap', nudgeVal, 'important');
          raf1 = requestAnimationFrame(() => {
            raf1 = 0;
            if (restored || runtime.destroyed) {
              restore();
              return;
            }
            raf2 = requestAnimationFrame(() => {
              raf2 = 0;
              restore();
              state.done = true;
              if (!runtime.destroyed && card.isConnected && runtime.cfg.composerRestyle !== false) {
                syncSeasonalOverlays(card);
              }
            });
          });
        }
      }
    }
  }

  const COMPACT_PILL_ICON_SVG =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path class="ag-cs-cp-top" d="M5 2.75 8 5.75 11 2.75"/>' +
    '<path class="ag-cs-cp-mid" d="M3.25 8h9.5"/>' +
    '<path class="ag-cs-cp-bot" d="M5 13.25 8 10.25 11 13.25"/>' +
    '</svg>';

  function isCompactPillEnabledForCard(card, footer) {
    if (runtime.cfg.compactEnhance === false || runtime.cfg.compactPill === false) return false;
    if (!card || !footer || !footer.classList?.contains?.('agy-composer-footer')) return false;
    if (isHomeComposer(card) || isCollapsedComposerPill(card, card.parentElement)) return false;
    return true;
  }

  function clearCompactPillPulseTimer(btn) {
    if (!btn) return;
    if (btn._agCsPulseTimer !== null && btn._agCsPulseTimer !== undefined) {
      runtime.clearTimeout?.(btn._agCsPulseTimer);
      btn._agCsPulseTimer = null;
    }
  }

  function clearCompactDockCloseTimer(btn) {
    if (!btn) return;
    if (btn._agCsDockCloseTimer !== null && btn._agCsDockCloseTimer !== undefined) {
      runtime.clearTimeout?.(btn._agCsDockCloseTimer);
      btn._agCsDockCloseTimer = null;
    }
  }

  function detachCompactDockAnchor(btn) {
    if (!btn) return;
    clearCompactDockCloseTimer(btn);
    const prevAnchor = btn._agCsDockAnchor;
    const prevHandlers = btn._agCsDockAnchorHandlers;
    if (prevAnchor && prevHandlers) {
      try {
        prevAnchor.removeEventListener?.('pointerenter', prevHandlers.onEnter);
        prevAnchor.removeEventListener?.('pointerleave', prevHandlers.onLeave);
        prevAnchor.removeEventListener?.('focus', prevHandlers.onEnter);
        prevAnchor.removeEventListener?.('blur', prevHandlers.onLeave);
      } catch {}
    }
    if (prevAnchor) removeAttrIfPresent(prevAnchor, 'data-ag-cs-ctx-dock');
    btn._agCsDockAnchor = null;
    btn._agCsDockAnchorHandlers = null;
    btn._agCsDockHovered = false;
    removeAttrIfPresent(btn, 'data-ag-cs-ctx-dock');
  }

  function syncCompactDockOpenState(btn) {
    if (!btn || btn.isConnected === false) return;
    const mode = btn.getAttribute?.('data-ag-cs-compact-dock') || 'standalone';
    const anchor = btn._agCsDockAnchor;
    if (mode === 'standalone' || !anchor || anchor.isConnected === false) {
      if (anchor) removeAttrIfPresent(anchor, 'data-ag-cs-ctx-dock');
      removeAttrIfPresent(btn, 'data-ag-cs-ctx-dock');
      return;
    }
    const pinnedOpen = Boolean(
      btn._agCsDockHovered ||
      btn.hasAttribute?.('data-ctx-low') ||
      btn.hasAttribute?.('data-ag-cs-compact-state')
    );
    if (pinnedOpen) {
      setAttrIfChanged(anchor, 'data-ag-cs-ctx-dock', 'open');
      setAttrIfChanged(btn, 'data-ag-cs-ctx-dock', 'open');
    } else {
      removeAttrIfPresent(anchor, 'data-ag-cs-ctx-dock');
      removeAttrIfPresent(btn, 'data-ag-cs-ctx-dock');
    }
  }

  function attachCompactDockAnchor(btn, anchor, mode) {
    if (!btn) return;
    setAttrIfChanged(btn, 'data-ag-cs-compact-dock', mode);
    if (mode === 'standalone' || !anchor) {
      detachCompactDockAnchor(btn);
      return;
    }
    if (btn._agCsDockAnchor === anchor) {
      syncCompactDockOpenState(btn);
      return;
    }
    detachCompactDockAnchor(btn);
    const onEnter = () => {
      clearCompactDockCloseTimer(btn);
      btn._agCsDockHovered = true;
      syncCompactDockOpenState(btn);
    };
    const onLeave = () => {
      clearCompactDockCloseTimer(btn);
      btn._agCsDockCloseTimer = runtime.setTimeout(() => {
        btn._agCsDockCloseTimer = null;
        btn._agCsDockHovered = false;
        syncCompactDockOpenState(btn);
      }, 200);
    };
    anchor.addEventListener?.('pointerenter', onEnter);
    anchor.addEventListener?.('pointerleave', onLeave);
    anchor.addEventListener?.('focus', onEnter);
    anchor.addEventListener?.('blur', onLeave);
    btn._agCsDockAnchor = anchor;
    btn._agCsDockAnchorHandlers = { onEnter, onLeave };
    syncCompactDockOpenState(btn);
  }

  function resolveCompactDockTarget(footer) {
    if (!footer || runtime.cfg.composerRestyle === false) {
      return { anchor: null, mode: 'standalone' };
    }
    const studioRing = footer.querySelector?.('.ag-cs-context-ring');
    if (studioRing && studioRing.isConnected !== false) {
      return { anchor: studioRing, mode: 'studio' };
    }
    const nativeHidden = document.documentElement?.getAttribute?.('data-ag-cs-native-ctx-ring') === 'hide';
    const nativeInd = !nativeHidden ? footer.querySelector?.('[data-testid="context-usage-indicator"]') : null;
    if (nativeInd && nativeInd.isConnected !== false) {
      return { anchor: nativeInd, mode: 'native' };
    }
    return { anchor: null, mode: 'standalone' };
  }

  function removeCompactPill(card, footer) {
    if (card) {
      card.querySelectorAll('.ag-cs-compact-pill').forEach((btn) => {
        clearCompactPillPulseTimer(btn);
        detachCompactDockAnchor(btn);
        btn.remove();
      });
      card.querySelectorAll('[data-ag-cs-ctx-dock]').forEach((el) => {
        removeAttrIfPresent(el, 'data-ag-cs-ctx-dock');
      });
    }
    if (footer) removeAttrIfPresent(footer, 'data-ag-cs-has-compact-pill');
  }

  function triggerCompactPillFeedback(btn, state, durationMs) {
    clearCompactPillPulseTimer(btn);
    if (typeof runtime.motionReduced === 'function' && runtime.motionReduced()) {
      removeAttrIfPresent(btn, 'data-ag-cs-compact-state');
      syncCompactDockOpenState(btn);
      return;
    }
    const hadState = Boolean(btn.hasAttribute?.('data-ag-cs-compact-state'));
    removeAttrIfPresent(btn, 'data-ag-cs-compact-state');
    if (hadState) void btn.offsetWidth;
    setAttrIfChanged(btn, 'data-ag-cs-compact-state', state);
    syncCompactDockOpenState(btn);
    btn._agCsPulseTimer = runtime.setTimeout(() => {
      btn._agCsPulseTimer = null;
      if (btn.isConnected !== false) {
        removeAttrIfPresent(btn, 'data-ag-cs-compact-state');
        syncCompactDockOpenState(btn);
      }
    }, durationMs);
  }

  function buildCompactPill(card) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-compact-pill';
    btn.setAttribute('data-ag-no-i18n', '');
    btn.setAttribute('data-compact-pill', '1');
    const ico = document.createElement('span');
    ico.className = 'ag-cs-compact-pill-ico';
    ico.setAttribute('aria-hidden', 'true');
    ico.innerHTML = COMPACT_PILL_ICON_SVG;
    btn.appendChild(ico);
    btn._agCsPulseTimer = null;
    btn._agCsDockCloseTimer = null;
    btn._agCsDockAnchor = null;
    btn._agCsDockAnchorHandlers = null;
    btn._agCsDockHovered = false;
    const onSelfEnter = () => {
      clearCompactDockCloseTimer(btn);
      btn._agCsDockHovered = true;
      syncCompactDockOpenState(btn);
    };
    const onSelfLeave = () => {
      clearCompactDockCloseTimer(btn);
      btn._agCsDockCloseTimer = runtime.setTimeout(() => {
        btn._agCsDockCloseTimer = null;
        btn._agCsDockHovered = false;
        syncCompactDockOpenState(btn);
      }, 200);
    };
    btn.addEventListener('pointerenter', onSelfEnter);
    btn.addEventListener('pointerleave', onSelfLeave);
    btn.addEventListener('focus', onSelfEnter);
    btn.addEventListener('blur', onSelfLeave);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (runtime.destroyed || runtime.cfg.compactEnhance === false || runtime.cfg.compactPill === false) return;
      let settled = false;
      const started = runtime.fillCompactCommand(card, {
        onResult: (res) => {
          settled = true;
          if (runtime.destroyed || btn.isConnected === false) return;
          if (res?.ok) {
            if (btn.getAttribute('data-ag-cs-compact-state') !== 'pulsing') {
              triggerCompactPillFeedback(btn, 'pulsing', 520);
            }
          } else if (res?.reason === 'draft') {
            triggerCompactPillFeedback(btn, 'blocked', 360);
          }
        },
      });
      if (!settled) {
        if (started) triggerCompactPillFeedback(btn, 'pulsing', 520);
        else triggerCompactPillFeedback(btn, 'blocked', 360);
      }
    });
    return btn;
  }

  function syncCompactPill(card, footer, data, precomputedTelemetry = null) {
    if (!isCompactPillEnabledForCard(card, footer)) {
      removeCompactPill(card, footer);
      return;
    }
    const lang = getLang();
    const ui = uiText(lang);
    let btn = footer.querySelector('.ag-cs-compact-pill');
    if (!btn) {
      // Remove any stray pill outside footer before mounting inside footer
      card.querySelectorAll('.ag-cs-compact-pill').forEach((stale) => {
        clearCompactPillPulseTimer(stale);
        detachCompactDockAnchor(stale);
        stale.remove();
      });
      btn = buildCompactPill(card);
      footer.appendChild(btn);
    }
    let lowLevel = '';
    let usedPct = null;
    if (isUsageStatsEnabled() && precomputedTelemetry?.ring) {
      const ring = precomputedTelemetry.ring;
      const hasUsage = Boolean((data?.calls > 0) || ring.usedTokens > 0);
      if (hasUsage && Number.isFinite(ring.contextRemainingPct)) {
        usedPct = Math.round(ring.contextUsedPct);
        if (ring.contextRemainingPct <= 10) lowLevel = 'danger';
        else if (ring.contextRemainingPct <= 25) lowLevel = 'warn';
      }
    }
    const tip =
      typeof ui.compactPillTitle === 'function'
        ? ui.compactPillTitle(usedPct, lowLevel)
        : ui.compactBtnTitle || 'Fill /compact into composer';
    const compactKey = `${lowLevel}|${usedPct ?? ''}|${lang}|${tip}`;
    if (btn.getAttribute('data-ag-cs-compact-key') !== compactKey) {
      btn.setAttribute('data-ag-cs-compact-key', compactKey);
      if (lowLevel) setAttrIfChanged(btn, 'data-ctx-low', lowLevel);
      else removeAttrIfPresent(btn, 'data-ctx-low');
      setAttrIfChanged(btn, 'title', tip);
      setAttrIfChanged(btn, 'aria-label', tip);
    }
    const dockTarget = resolveCompactDockTarget(footer);
    attachCompactDockAnchor(btn, dockTarget.anchor, dockTarget.mode);
    setAttrIfChanged(footer, 'data-ag-cs-has-compact-pill', '1');
  }

  function commitComposerHud(card, footer, data, { isPrimary = false, turnBadgeData = undefined } = {}) {
    const d = data || createEmptyConvoData('', getKnownMaxContextForCard(card, data));
    const needInlineStats = runtime.cfg.inlineStats !== false;
    const needSurroundHud = hasAnySurroundHudEnabled();
    const needCompactPill = isCompactPillEnabledForCard(card, footer);
    const sharedTelemetry =
      isUsageStatsEnabled() && (needInlineStats || needSurroundHud || needCompactPill)
        ? getRingTelemetryForCard(card, d)
        : null;
    updateFooterWidgets(card, footer, d, sharedTelemetry);
    syncCompactPill(card, footer, d, sharedTelemetry);
    syncSurroundHud(card, footer, d, sharedTelemetry);
    if (isPrimary && turnBadgeData !== undefined) {
      syncTurnBadges(turnBadgeData);
    }
  }

  let currentMainScope = null;
  let currentMainCascadeId = '';
  let lastKnownMainCascadeId = '';

  function isSecondaryComposerScope(scope) {
    return Boolean(
      scope && (
        scope.matches?.('[data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]') ||
        (scope.hasAttribute?.('data-cascade-id') && !scope.matches?.('[data-testid="conversation-view"]'))
      )
    );
  }

  function isCardStillInCascade(card, expectedCascadeId) {
    if (!card || !card.isConnected) return false;
    if (!expectedCascadeId) return true;
    if (isHostViewHidden(card) || isHomeComposer(card)) return false;
    const scope = typeof resolveDotsScope === 'function' ? resolveDotsScope(card) : null;
    const liveInputBox = card.closest ? card.closest('[data-testid="agent-input-box"]') : null;
    if (!liveInputBox || isSecondaryComposerScope(scope) || (scope && !card.classList?.contains?.('surface-composer-card'))) {
      if (typeof resolveScopeLocalCascadeId === 'function' && scope) {
        const scopedId = resolveScopeLocalCascadeId(scope, card, currentMainScope, currentMainCascadeId);
        if (scopedId) return sameCascadeId(scopedId, expectedCascadeId);
        if (!liveInputBox) {
          const slot = typeof getMountedWorkingDotsSlots === 'function'
            ? getMountedWorkingDotsSlots().find((s) => s.scope === scope)
            : null;
          if (slot?.host && slot.host.isConnected !== false) {
            const hostId = resolveScopeLocalCascadeId(scope, slot.host, currentMainScope, currentMainCascadeId);
            if (hostId) return sameCascadeId(hostId, expectedCascadeId);
          }
          return false;
        }
      }
    }
    const currentCascadeId = resolveCascadeId(liveInputBox);
    if (!currentCascadeId) return false;
    return sameCascadeId(currentCascadeId, expectedCascadeId);
  }

  let currentPrimaryCard = null;

  const nativeRingSelector = '[data-testid="context-usage-indicator"]';
  const nativePanelSelector = '[data-testid="context-usage-panel"]';
  const nativePctAttr = 'data-ag-cs-native-ctx-pct';
  const nativeLevelAttr = 'data-ag-cs-native-ctx-level';
  const markedRings = new Set();
  const panelActions = new Map();
  const nativeObservers = new Map();

  function nativeContextEnabled() {
    return isUsageStatsEnabled() && document.documentElement.getAttribute('data-ag-cs-native-ctx-ring') === 'show';
  }

  function isVisibleNativeElement(el) {
    return el.isConnected !== false && !el.closest('[hidden], [aria-hidden="true"]') &&
      (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
  }

  function nativeContextRings() {
    return Array.from(document.querySelectorAll('.agy-composer-footer ' + nativeRingSelector))
      .filter(el => el.closest('.surface-composer-card'));
  }

  function nativeUsedPercent(ring) {
    // The host owns the number (including its post-compaction estimate). Never
    // interpret an unrelated quota percentage or a missing label as context use.
    for (const attr of ['aria-label', 'title']) {
      const label = ring.getAttribute(attr) || '';
      const match = label.match(/\bcontext window\s+(?:about\s+)?(\d+(?:\.\d+)?)\s*%\s*(full|used|remaining)\b/i) ||
        label.match(/(\d+(?:\.\d+)?)\s*% of the context window used\b/i) ||
        label.match(/(?:上下文(?:窗口|視窗)(?:已使用|用咗)[約约]?|(?:已使用|用咗)上下文(?:窗口|視窗)的?|コンテキスト使用率\s*約?|コンテキストウィンドウの)\s*(\d+(?:\.\d+)?)\s*[%％]/);
      if (match && Number(match[1]) <= 100) {
        return match[2]?.toLowerCase() === 'remaining' ? Number((100 - Number(match[1])).toFixed(2)) : Number(match[1]);
      }
    }
    return null;
  }

  function clearNativeRing(ring) {
    ring.removeAttribute(nativePctAttr);
    ring.removeAttribute(nativeLevelAttr);
    markedRings.delete(ring);
  }

  function clearNativeAction(panel) {
    panelActions.get(panel).button.remove();
    panelActions.delete(panel);
  }

  // Only observe these host nodes, not aria-label/title churn across the document.
  function watchNativeAttributes(nodes) {
    for (const [el, observer] of nativeObservers) {
      if (nodes.includes(el)) continue;
      observer.disconnect();
      nativeObservers.delete(el);
    }
    for (const el of nodes) {
      if (nativeObservers.has(el)) continue;
      const observer = new MutationObserver(runtime.scheduleSync);
      observer.observe(el, { attributes: true, attributeFilter: ['aria-label', 'title', 'aria-controls',
        'aria-expanded', 'aria-labelledby', 'aria-hidden', 'hidden', 'data-state', 'class', 'style'] });
      nativeObservers.set(el, observer);
    }
  }

  function teardownNativeContext() {
    watchNativeAttributes([]);
    markedRings.forEach(clearNativeRing);
    for (const panel of panelActions.keys()) clearNativeAction(panel);
  }

  // Use the same opener as the quota click, including hosts that put the button
  // inside the indicator. A fading explicit portal must never switch editors.
  function nativePanelOwner(panel, rings, quietCandidate = null) {
    if (!isVisibleNativeElement(panel) || panel.closest('[data-state="closed"]') || panel.closest(nativeRingSelector)) return null;
    const box = panel.closest('[data-testid="agent-input-box"]');
    const labels = (panel.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    const labelsAt = labels.map(id => document.getElementById(id));
    if (labelsAt.some(el => !el)) return null;
    const labelledBy = labelsAt.map(el => el.closest(nativeRingSelector)).filter(Boolean);
    const attr = (ring, name) => runtime.nativeRingTrigger(ring).getAttribute(name) ?? ring.getAttribute(name);
    const controlsPanel = ring => (attr(ring, 'aria-controls') || '').split(/\s+/).some(id => {
      const target = id && document.getElementById(id);
      return target === panel || target?.contains?.(panel);
    });
    const controlledBy = rings.filter(controlsPanel);
    const state = ring => runtime.nativeTriggerExpanded(runtime.nativeRingTrigger(ring), ring);
    const candidates = rings.filter(ring =>
      // Opening A synthetically cannot make it the owner of an already-visible
      // portal in B just because A now advertises aria-expanded.
      !(quietLease?.ring === ring && quietLease.preexisting.has(panel)) &&
      (!labelledBy.length || labelledBy.includes(ring)) && (!controlledBy.length || controlledBy.includes(ring)) &&
      (ring === quietCandidate || isVisibleNativeElement(ring)) && state(ring) !== false &&
      (!box || ring.closest('[data-testid="agent-input-box"]') === box) &&
      (!attr(ring, 'aria-controls') || controlsPanel(ring)));
    const expanded = candidates.filter(ring => state(ring) === true);
    const possible = expanded.length ? expanded : candidates;
    return possible.length === 1 ? possible[0] : null;
  }

  const nativeQuietAttr = 'data-ag-cs-native-quiet';
  let quietLease = null;
  function syncQuietPanels() {
    if (!quietLease) return;
    const { ring, preexisting, marked, closing } = quietLease;
    const rings = nativeContextRings();
    const owned = Array.from(document.querySelectorAll(nativePanelSelector)).filter(panel => {
      if (preexisting.has(panel) || (closing && !marked.has(panel))) return false;
      const owner = nativePanelOwner(panel, rings, ring);
      // A closing animation can outlive aria-expanded. Keep only previously
      // marked, still-visible nodes, never a replacement/reassigned portal.
      return owner === ring || (closing && !owner && isVisibleNativeElement(panel));
    });
    for (const panel of marked) {
      if (owned.includes(panel)) continue;
      quietLease.listen(panel, false);
      panel.removeAttribute(nativeQuietAttr);
      marked.delete(panel);
    }
    if (closing && !owned.length) return clearQuietNativePanel();
    for (const panel of owned) {
      if (panelActions.has(panel)) clearNativeAction(panel);
      if (!marked.has(panel)) {
        quietLease.listen(panel, true);
        panel.setAttribute(nativeQuietAttr, '1');
        marked.add(panel);
      }
    }
  }

  function clearQuietNativePanel() {
    quietLease?.dispose();
  }

  // The ordinary composer observer is frame-throttled. During this one gesture,
  // reconcile mounts in the mutation microtask (before paint), not 120ms later.
  // Keep the real panel mounted: the host starts its RTK request from that mount.
  function beginQuietNativePanel(ring, onTakeover) {
    clearQuietNativePanel();
    const panels = Array.from(document.querySelectorAll(nativePanelSelector));
    const preexisting = new Set(panels.filter(p => isVisibleNativeElement(p) && !p.closest('[data-state="closed"]')));
    const observer = new MutationObserver(syncQuietPanels);
    const trigger = runtime.nativeRingTrigger(ring);
    const lease = { ring, preexisting, marked: new Set(), closing: false, dispose, listen };
    let deadline = null;
    const onGesture = ev => { if (quietLease === lease) onTakeover(ev); };
    function listen(node, enable) {
      const method = enable ? 'addEventListener' : 'removeEventListener';
      for (const name of ['pointerdown', 'click', 'keydown']) node[method](name, onGesture, true);
    }
    function dispose() {
      observer.disconnect();
      if (deadline !== null) runtime.clearTimeout(deadline);
      listen(trigger, false);
      for (const panel of lease.marked) {
        listen(panel, false);
        panel.removeAttribute(nativeQuietAttr);
      }
      if (quietLease === lease) quietLease = null;
    }
    quietLease = lease;
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const opts = { attributes: true, attributeFilter: ['aria-expanded', 'aria-controls', 'aria-hidden',
      'aria-labelledby', 'data-state', 'hidden', 'class', 'style'] };
    for (const el of new Set([ring, trigger, ...panels])) observer.observe(el, opts);
    return closing => {
      if (closing && lease.marked.size && quietLease === lease && !runtime.destroyed && isUsageStatsEnabled()) {
        lease.closing = true;
        listen(trigger, true); // outlive the request's listener during the native exit
        // Fail open if the host retains the portal indefinitely.
        deadline = runtime.setTimeout(dispose, 240);
      } else dispose();
    };
  }

  function syncNativeContext(ui) {
    syncQuietPanels();
    if (!nativeContextEnabled()) {
      teardownNativeContext();
      return;
    }
    const hostRings = nativeContextRings();
    const rings = hostRings.filter(isVisibleNativeElement);
    const panels = hostRings.length && runtime.cfg.compactEnhance !== false
      ? Array.from(document.querySelectorAll(nativePanelSelector)) : [];
    watchNativeAttributes([...new Set([...hostRings, ...hostRings.map(runtime.nativeRingTrigger), ...panels])]);
    for (const ring of markedRings) if (!rings.includes(ring)) clearNativeRing(ring);
    for (const ring of rings) {
      const used = nativeUsedPercent(runtime.nativeRingTrigger(ring)) ?? nativeUsedPercent(ring);
      if (used === null) {
        if (markedRings.has(ring)) clearNativeRing(ring);
        continue;
      }
      const pct = used + '%';
      const level = used >= 90 ? 'danger' : used >= 70 ? 'warn' : 'ok';
      if (ring.getAttribute(nativePctAttr) !== pct) ring.setAttribute(nativePctAttr, pct);
      if (ring.getAttribute(nativeLevelAttr) !== level) ring.setAttribute(nativeLevelAttr, level);
      markedRings.add(ring);
    }

    // The existing host mutation sync sees newly mounted panels, including portals.
    for (const panel of panelActions.keys()) if (!panels.includes(panel)) clearNativeAction(panel);
    for (const panel of panels) {
      const owner = quietLease?.marked.has(panel) ? null : nativePanelOwner(panel, hostRings);
      const prev = panelActions.get(panel);
      if (prev && (prev.owner !== owner || prev.button.parentElement !== panel)) clearNativeAction(panel);
      if (!owner) continue;
      if (!panelActions.has(panel)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ag-cs-native-compact';
        button.textContent = '/compact';
        button.addEventListener('click', ev => {
          ev.stopPropagation();
          if (runtime.destroyed || button.parentElement !== panel || !nativeContextEnabled() ||
              runtime.cfg.compactEnhance === false || quietLease?.marked.has(panel) || nativePanelOwner(panel, nativeContextRings()) !== owner) return;
          const card = owner.closest('.surface-composer-card');
          if (card) runtime.fillCompactCommand(card);
        });
        panel.appendChild(button);
        panelActions.set(panel, { button, owner });
      }
      const { button } = panelActions.get(panel);
      const title = ui.compactBtnTitle || 'Fill /compact into composer';
      if (button.getAttribute('title') !== title) button.setAttribute('title', title);
    }
  }

  function syncComposers(home = findHomeRoot()) {
    pruneDisconnectedSeasonalTargets();
    if (runtime.cfg.compactEnhance === false && runtime.compactGuideHintsMounted) teardownCompactGuideHints();
    const cards = Array.from(document.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card'));
    const lang = getLang();
    const ui = uiText(lang);
    syncNativeContext(ui);

    const primaryCard = pickPrimaryComposer(cards, home);
    const hudSuppressed = !isUsageStatsEnabled();

    currentPrimaryCard = primaryCard;
    let activeInfoForCrab = null;
    let cascadeIdForCrab = '';
    const activeModelBtns = new Set();
    const dotsEnabled = runtime.cfg.workingDots !== false;
    const workingDotsContexts = new Map();
    const fetchedCascadeIds = new Set();
    const primaryInputBox = primaryCard ? primaryCard.closest('[data-testid="agent-input-box"]') : null;
    const primaryIsHome = primaryCard ? isHomeComposer(primaryCard, home) : false;
    const primaryScope =
      primaryCard && !primaryIsHome && typeof resolveDotsScope === 'function'
        ? resolveDotsScope(primaryCard)
        : null;
    const primaryIsSecondary = isSecondaryComposerScope(primaryScope);
    let mainScope = !primaryIsSecondary ? primaryScope : null;
    let mainCascadeId =
      primaryCard && !primaryIsHome && !primaryIsSecondary ? resolveCascadeId(primaryInputBox) : '';
    if (!mainScope && typeof document.querySelector === 'function') {
      const mainViewEl = document.querySelector('[data-testid="conversation-view"]');
      if (mainViewEl) {
        mainScope = mainViewEl;
        const norm = (v) => (typeof normalizeCascadeId === 'function' ? normalizeCascadeId(v) : String(v || '').trim());
        const mainViewBox = mainViewEl.querySelector?.('[data-testid="agent-input-box"]') || null;
        mainCascadeId =
          norm(mainViewEl.getAttribute?.('data-cascade-id')) ||
          norm(mainViewBox?.getAttribute?.('data-cascade-id')) ||
          lastKnownMainCascadeId ||
          '';
      }
    }
    if (!primaryIsSecondary && mainCascadeId) lastKnownMainCascadeId = mainCascadeId;
    currentMainScope = mainScope;
    currentMainCascadeId = mainCascadeId;

    for (const card of cards) {
      const inputBox = card.closest('[data-testid="agent-input-box"]');

      // 0. Fix Queued-Message, Takeover Q&A Card, Side-Question, and Running-Tasks overlap with Clawd Mascot
      syncCrabClearance(card, inputBox, isMascotEnabled() && card === primaryCard);

      // 1. Studio placeholder override via attribute + ::before
      const p = card.querySelector('div.relative.w-full p.pointer-events-none');
      if (p) {
        if (runtime.cfg.composerRestyle !== false && runtime.cfg.placeholderStyle === 'studio') {
          const text = ui.studioPlaceholder || 'How can I help you today?';
          if (p.getAttribute('data-ag-cs-placeholder') !== text) {
            p.setAttribute('data-ag-cs-placeholder', text);
          }
        } else {
          removeAttrIfPresent(p, 'data-ag-cs-placeholder');
        }
      }

      // 1b. Inline ghost guidance hint when standalone /compact pill is active
      if (runtime.cfg.compactEnhance !== false) {
        syncCompactGuideHint(card, ui);
      }

      // 2. Sync model controls & Effort trigger/badge inside [data-testid="model-selector-trigger"]
      const modelBtn = card.querySelector('[data-testid="model-selector-trigger"]');
      if (modelBtn) activeModelBtns.add(modelBtn);
      const isHomeCard = isHomeComposer(card, home);
      const footer = card.querySelector('.agy-composer-footer') ||
        (isHomeCard ? card.querySelector('[data-testid="input-box-bottom-toolbar"]') : null);
      syncPeriodicTrigger(card, footer, modelBtn);
      syncOrchestratorSwitch(card, footer, modelBtn);
      if (typeof syncEffortSwitch === 'function') syncEffortSwitch(card, footer, modelBtn);
      if (
        runtime.openEffortPop &&
        (runtime.openEffortCard === card || (modelBtn && runtime.openEffortModelBtn === modelBtn))
      ) {
        if (typeof runtime.syncOpenEffortPopoverFromLive === 'function') {
          runtime.syncOpenEffortPopoverFromLive(modelBtn, null);
        } else {
          const lockedNow = Boolean(!modelBtn || !modelBtn.isConnected || isModelButtonLocked(modelBtn));
          const btnSwapped = Boolean(modelBtn && runtime.openEffortModelBtn && runtime.openEffortModelBtn !== modelBtn);
          if (lockedNow || btnSwapped) closeEffortPopover();
        }
      }
      if (modelBtn) {
        if (!isEffortSliderEnabled() || modelBtn.getAttribute('data-ag-cs-effort-docked') === '1') {
          if (!isEffortSliderEnabled() && runtime.openEffortPop && runtime.openEffortModelBtn === modelBtn) {
            closeEffortPopover();
          }
          clearInlineEffortBadge(modelBtn, { closeInlinePopover: true });
        } else {
        const sub = findModelEffortBadgeSpan(modelBtn, { preferTagged: false });
        for (const el of modelBtn.querySelectorAll('.ag-cs-effort-badge, [data-ag-cs-effort]')) {
          if (el !== sub) {
            if (el.hasAttribute('data-ag-cs-effort')) el.removeAttribute('data-ag-cs-effort');
            if (el.classList.contains('ag-cs-effort-badge')) el.classList.remove('ag-cs-effort-badge');
          }
        }
        if (sub && sub.childElementCount === 0) {
          const fpForBadge = getModelFiberProps(modelBtn);
          const isOrchBadge = Boolean(
            periodicCore &&
              typeof periodicCore.parseOrchestratorOption === 'function' &&
              fpForBadge?.selectedModel &&
              periodicCore.parseOrchestratorOption(fpForBadge.selectedModel)
          );
          const canTuneOrchBadge = Boolean(
            !isOrchBadge ||
              (Array.isArray(fpForBadge?.orchestratorPlanners) &&
                fpForBadge.orchestratorPlanners.length > 0 &&
                typeof fpForBadge?.orchestratorPick?.select === 'function')
          );
          const txt = stripEffortBadgeSuffix(sub.textContent).toLowerCase().replace(/\s+/g, ' ');
          let level = '';
          if (canTuneOrchBadge) {
            if (/\bmax\b/.test(txt)) level = 'max';
            else if (/\b(?:extra high|xhigh)\b/.test(txt)) level = 'xhigh';
            else if (/\bhigh\b/.test(txt)) level = 'high';
            else if (/\bmed(?:ium)?\b/.test(txt)) level = 'medium';
            else if (/\blow\b/.test(txt)) level = 'low';
            else if (/\bextra\b/.test(txt)) level = 'extra';
          }
          if (level) {
            if (sub.getAttribute('data-ag-cs-effort') !== level) sub.setAttribute('data-ag-cs-effort', level);
            if (!sub.classList.contains('ag-cs-effort-badge')) sub.classList.add('ag-cs-effort-badge');
          } else {
            if (sub.hasAttribute('data-ag-cs-effort')) sub.removeAttribute('data-ag-cs-effort');
            if (sub.classList.contains('ag-cs-effort-badge')) sub.classList.remove('ag-cs-effort-badge');
          }
        }
        const activeEffortSpan = modelBtn.querySelector('.ag-cs-effort-badge, [data-ag-cs-effort]');
        if (activeEffortSpan) {
          if (modelBtn.getAttribute('data-ag-cs-has-effort') !== '1') {
            modelBtn.setAttribute('data-ag-cs-has-effort', '1');
          }
          modelBtn._agCsHasEffortTagged = true;
          const winW = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
          const effortAttr = activeEffortSpan.getAttribute ? activeEffortSpan.getAttribute('data-ag-cs-effort') || '' : '';
          const cutSig = `${runtime.effortCutEpoch}|${winW}|${String(modelBtn.textContent || '')}|${modelBtn.getAttribute('data-ag-cs-orch-compact') || ''}|${modelBtn.getAttribute('data-ag-cs-orch-trigger-icon') || ''}|${String(activeEffortSpan.textContent || '')}|${effortAttr}|${runtime.cfg.effortSliderStyle || ''}|${runtime.cfg.effortAccent !== false ? '1' : '0'}`;
          const cachedCut = effortCutCache.get(modelBtn);
          let cutVal;
          if (cachedCut && cachedCut.sig === cutSig && cachedCut.span === activeEffortSpan) {
            cutVal = cachedCut.cutVal;
          } else {
            let effortCut = 0;
            if (typeof modelBtn.getBoundingClientRect === 'function' && typeof activeEffortSpan.getBoundingClientRect === 'function') {
              const btnRect = modelBtn.getBoundingClientRect();
              const effortRect = activeEffortSpan.getBoundingClientRect();
              if (btnRect && effortRect && btnRect.width > 0 && effortRect.width > 0) {
                effortCut = Math.max(0, Math.round(btnRect.right - effortRect.left) + 4);
              }
            }
            cutVal = effortCut + 'px';
            effortCutCache.set(modelBtn, { sig: cutSig, span: activeEffortSpan, cutVal });
          }
          if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut') !== cutVal) {
            modelBtn.style?.setProperty?.('--ag-cs-effort-cut', cutVal);
          }
        } else {
          effortCutCache.delete(modelBtn);
          if (modelBtn.hasAttribute('data-ag-cs-has-effort')) {
            modelBtn.removeAttribute('data-ag-cs-has-effort');
          }
          if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')) {
            modelBtn.style.removeProperty('--ag-cs-effort-cut');
          }
        }
        }
      }

      // 3. Inline stats, remaining-usage ring, turn badges & surround HUD (both new conversations & active chats)
      const isPrimary = card === primaryCard;
      const cardScope = typeof resolveDotsScope === 'function' ? resolveDotsScope(card) : null;
      const secondary = isSecondaryComposerScope(cardScope);
      const needsHud = !hudSuppressed && Boolean(footer);
      const needsCrab = isPrimary && isMascotEnabled();
      // A secondary composer can become primary when the main view is hidden.
      // Resolve its local ID first (only when a HUD/Clawd consumer needs it) and defer legacy
      // resolveCascadeId fallback until genuinely required so disposed input Fibers never abort sync.
      const secondaryLocalId =
        !isHomeCard && secondary && (needsHud || needsCrab)
          ? cardScope && typeof resolveScopeLocalCascadeId === 'function'
            ? resolveScopeLocalCascadeId(cardScope, card, mainScope, mainCascadeId)
            : resolveCascadeId(inputBox, { viewScopedOnly: true })
          : '';
      const fallbackId =
        isHomeCard || secondaryLocalId || (secondary && !needsHud && !needsCrab) || (!needsHud && !isPrimary)
          ? ''
          : resolveCascadeId(inputBox);
      const cascadeId = secondaryLocalId || fallbackId;
      const dotsCascadeId = isHomeCard ? '' : secondary ? secondaryLocalId : cascadeId;
      const inConvo = Boolean(cascadeId || card.closest('[data-testid="conversation-view"]'));
      if (isPrimary) {
        cascadeIdForCrab = cascadeId || '';
        const paneKey = inConvo ? cascadeId || (typeof location !== 'undefined' ? location.pathname : 'convo') : '';
        syncPinRightPane(paneKey);
      }

      if (dotsEnabled && cardScope && !isHostViewHidden(card) && !isHomeCard) {
        workingDotsContexts.set(cardScope, {
          card,
          cascadeId: dotsCascadeId || '',
          activeInfo: dotsCascadeId ? activeTrajCache.get(dotsCascadeId)?.data || null : undefined,
          isPrimary: isPrimary && !secondary,
        });
      }

      if (hudSuppressed || !footer) {
        card
          .querySelectorAll('.ag-cs-inline-stats, .ag-cs-context-ring, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-hud-rim-progress, .ag-cs-hud-footer-chip')
          .forEach((n) => n.remove());
        if (footer?.hasAttribute?.('data-ag-cs-has-hud-widgets')) {
          footer.removeAttribute('data-ag-cs-has-hud-widgets');
        }
        syncCompactPill(card, isHomeCard ? null : footer, null, null);
        const composerShell = card.closest?.('#antigravity\\.agentSidePanelInputBox') || card.parentElement;
        if (composerShell) removeAttrIfPresent(composerShell, 'data-ag-cs-rim');
        if (hudSuppressed) {
          if (isPrimary) clearTurnBadges();
          if (runtime.openPopover) closeContextPopover();
          if (isPrimary && inConvo && cascadeId) {
            activeInfoForCrab = activeTrajCache.get(cascadeId)?.data || null;
          }
        }
        syncSeasonalOverlays(card);
        continue;
      }

      const cached = inConvo && cascadeId ? activeTrajCache.get(cascadeId)?.data || null : null;
      const baseData = cached || createEmptyConvoData(cascadeId, getKnownMaxContextForCard(card, null));
      if (isPrimary) activeInfoForCrab = cached;

      const { changed: quotaChanged } = syncPassiveQuotaCache();
      commitComposerHud(card, footer, baseData, { isPrimary, turnBadgeData: cached });
      if (quotaChanged && isPrimary && runtime.openPopover && runtime.openPopover.isConnected && runtime.activeHudTab === 'quotas') {
        const latestPopData = runtime.openPopover._agCsRenderedData || baseData;
        renderContextPopoverContent(runtime.openPopover, latestPopData, runtime.openPopoverCascadeId);
        if (runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
          positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
        }
      }
      syncSeasonalOverlays(card);

      if (inConvo && cascadeId) {
        fetchedCascadeIds.add(cascadeId);
        fetchActiveConvo(cascadeId, false, card).then((fresh) => {
          if (runtime.destroyed || !fresh || !isCardStillInCascade(card, cascadeId)) return;
          if (fresh !== cached) {
            commitComposerHud(card, footer, fresh, { isPrimary, turnBadgeData: fresh });
            syncSeasonalOverlays(card);
            if (isPrimary && card === currentPrimaryCard) {
              syncCrab(card, fresh, cascadeId);
            }
            if (dotsCascadeId && sameCascadeId(dotsCascadeId, cascadeId)) {
              syncWorkingDotsForScope(cardScope || card, fresh, cascadeId);
            }
          }
          if (
            runtime.openPopover &&
            runtime.openPopover.isConnected &&
            runtime.openPopoverCascadeId === cascadeId &&
            runtime.openPopover._agCsRenderedData !== fresh
          ) {
            renderContextPopoverContent(runtime.openPopover, fresh, cascadeId);
            if (runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
              positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
            }
          }
        });
      }
    }

    pruneStaleOrchTriggers?.(activeModelBtns);
    cleanupUsageMonitorFooterSplit();
    syncCrab(primaryCard, activeInfoForCrab, cascadeIdForCrab);
    syncWorkingDots(workingDotsContexts, { primaryScope: mainScope, primaryCascadeId: mainCascadeId });
    // Without the HUD, only Clawd or an actually mounted status row needs fresh data.
    if (
      hudSuppressed &&
      primaryCard &&
      cascadeIdForCrab &&
      isMascotEnabled() &&
      !fetchedCascadeIds.has(cascadeIdForCrab)
    ) {
      fetchedCascadeIds.add(cascadeIdForCrab);
      fetchActiveConvo(cascadeIdForCrab, false, primaryCard).then((fresh) => {
        if (!runtime.destroyed && primaryCard === currentPrimaryCard && fresh &&
            fresh !== activeInfoForCrab && isCardStillInCascade(primaryCard, cascadeIdForCrab)) {
          syncCrab(primaryCard, fresh, cascadeIdForCrab);
          syncWorkingDotsForScope(primaryScope || primaryCard, fresh, cascadeIdForCrab);
        }
      });
    }
    if (dotsEnabled && typeof getMountedWorkingDotsSlots === 'function') {
      for (const slot of getMountedWorkingDotsSlots()) {
        if (!slot.cascadeId || fetchedCascadeIds.has(slot.cascadeId)) continue;
        fetchedCascadeIds.add(slot.cascadeId);
        fetchActiveConvo(slot.cascadeId, false, slot.card || slot.scope, { dotOnly: true }).then((fresh) => {
          if (runtime.destroyed || runtime.cfg.workingDots === false || !fresh || fresh === slot.lastActiveInfo) return;
          if (!isCardStillInCascade(slot.card || slot.scope, slot.cascadeId)) return;
          syncWorkingDotsForScope(slot.scope, fresh, slot.cascadeId);
        });
      }
    }
    syncSmoothCaret(false);
  }

  // 5-minute Prompt Cache TTL freshness decoration for .ag-cs-stat-cache (opt-in via cacheTtlHint)
  // Adapted from WhiteBr1ck/agy-powertools (Copyright (c) 2026 WhiteBr1ck and contributors, MIT License).
  function toEpochMs(raw) {
    if (raw === null || raw === undefined || raw === 0 || raw === '') return 0;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
    }
    if (typeof usageCore?.tsSec === 'function') {
      const sec = usageCore.tsSec(raw);
      if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
    }
    return 0;
  }

  function resolveCacheLastStepEpochMs(data) {
    if (!data) return 0;
    const lc = data.lastCall;
    if (lc && typeof lc === 'object') {
      for (const candidate of [
        lc.finishedAtSec,
        lc.completedAtSec,
        lc.createdAtSec,
        lc.finishedGeneratingAt,
        lc.completedAt,
        lc.endTime,
        lc.createdAt,
        lc.timestamp,
        lc.ts,
      ]) {
        const ms = toEpochMs(candidate);
        if (ms > 0) return ms;
      }
    }
    return toEpochMs(data.lastStepEpochMs);
  }

  function formatCacheTtlTooltip(ttl, lang) {
    if (!ttl || ttl.level === 'none' || !Number.isFinite(ttl.elapsedMs) || ttl.elapsedMs < 0) return '';
    const min = Math.floor(ttl.elapsedMs / 60000);
    const sec = Math.floor((ttl.elapsedMs % 60000) / 1000);
    const tStr = min > 0 ? `${min}m${sec}s` : `${sec}s`;
    if (lang === 'zh-CN') {
      return ttl.level === 'cold'
        ? `距上次模型调用 ${tStr}（≥${ttl.coldMin}m），5 分钟缓存窗口预计已过期`
        : ttl.level === 'warn'
        ? `距上次模型调用 ${tStr}（${ttl.warnMin}–${ttl.coldMin}m），临近 5 分钟缓存窗口预计过期`
        : `距上次模型调用 ${tStr}（<${ttl.warnMin}m），5 分钟缓存窗口预计仍活跃`;
    }
    if (lang === 'zh-TW') {
      return ttl.level === 'cold'
        ? `距上次模型呼叫 ${tStr}（≥${ttl.coldMin}m），5 分鐘快取視窗預計已過期`
        : ttl.level === 'warn'
        ? `距上次模型呼叫 ${tStr}（${ttl.warnMin}–${ttl.coldMin}m），臨近 5 分鐘快取視窗預計過期`
        : `距上次模型呼叫 ${tStr}（<${ttl.warnMin}m），5 分鐘快取視窗預計仍活躍`;
    }
    if (lang === 'yue') {
      return ttl.level === 'cold'
        ? `距上次模型呼叫 ${tStr}（≥${ttl.coldMin}m），5 分鐘快取視窗預計已過期`
        : ttl.level === 'warn'
        ? `距上次模型呼叫 ${tStr}（${ttl.warnMin}–${ttl.coldMin}m），臨近 5 分鐘快取視窗預計過期`
        : `距上次模型呼叫 ${tStr}（<${ttl.warnMin}m），5 分鐘快取視窗預計仍活躍`;
    }
    if (lang === 'ja') {
      return ttl.level === 'cold'
        ? `前回モデル呼出から ${tStr}（≥${ttl.coldMin}m）・5分キャッシュは期限切れ見込み`
        : ttl.level === 'warn'
        ? `前回モデル呼出から ${tStr}（${ttl.warnMin}–${ttl.coldMin}m）・5分キャッシュ期限間近`
        : `前回モデル呼出から ${tStr}（<${ttl.warnMin}m）・5分キャッシュ有効見込み`;
    }
    return ttl.level === 'cold'
      ? `${tStr} since last model call (>=${ttl.coldMin}m) — 5m prompt cache likely expired`
      : ttl.level === 'warn'
      ? `${tStr} since last model call (${ttl.warnMin}–${ttl.coldMin}m) — approaching estimated 5m cache expiry`
      : `${tStr} since last model call (<${ttl.warnMin}m) — estimated fresh within 5m cache window`;
  }

  function syncInlineCacheTtl(statsBtn, data, lang) {
    const cacheEl = statsBtn?.querySelector?.('.ag-cs-stat-cache');
    if (!cacheEl) return;
    if (runtime.cfg.cacheTtlHint !== true || typeof usageCore?.computeCacheTtlInfo !== 'function') {
      removeAttrIfPresent(cacheEl, 'data-ag-cs-cache-ttl');
      removeAttrIfPresent(cacheEl, 'title');
      return;
    }
    const lastMs = resolveCacheLastStepEpochMs(data);
    const ttl = usageCore.computeCacheTtlInfo(lastMs, null, Date.now());
    if (ttl.level === 'none' || ((data?.isRunning || data?.isThinking) && ttl.level !== 'hot')) {
      removeAttrIfPresent(cacheEl, 'data-ag-cs-cache-ttl');
      removeAttrIfPresent(cacheEl, 'title');
      return;
    }
    setAttrIfChanged(cacheEl, 'data-ag-cs-cache-ttl', ttl.level);
    const tip = formatCacheTtlTooltip(ttl, lang);
    if (tip) setAttrIfChanged(cacheEl, 'title', tip);
    else removeAttrIfPresent(cacheEl, 'title');
  }

  function updateFooterWidgets(card, footer, data, precomputedTelemetry = null) {
    const d = data || createEmptyConvoData('', getKnownMaxContextForCard(card, data));
    card._agCsLastData = d;
    if (runtime.cfg.inlineStats === false) {
      footer.querySelectorAll('.ag-cs-inline-stats, .ag-cs-context-ring').forEach((n) => n.remove());
      if (footer.hasAttribute?.('data-ag-cs-has-hud-widgets')) {
        footer.removeAttribute('data-ag-cs-has-hud-widgets');
      }
      return;
    }
    const lang = getLang();
    const ui = uiText(lang);
    let statsBtn = footer.querySelector('.ag-cs-inline-stats');
    let ringBtn = footer.querySelector('.ag-cs-context-ring');

    // Bottom-right circular ring displays REMAINING capacity percentage (usageCore.computeRingTelemetry)
    const { ring, draftEst } = precomputedTelemetry || getRingTelemetryForCard(card, d);
    const polishedHud = runtime.cfg.hudPolish === true;
    const speedVal = Number(d.displaySpeed || d.lastSpeed || 0);

    if (!statsBtn) {
      statsBtn = document.createElement('button');
      statsBtn.type = 'button';
      statsBtn.className = 'ag-cs-inline-stats';
      statsBtn.setAttribute('data-ag-no-i18n', '');
      statsBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openContextPopover(statsBtn, resolveCardConvoData(card, d), 'breakdown');
      });
      footer.appendChild(statsBtn);
    }

    if (polishedHud) {
      const turnsVal = `${d.calls}/${d.steps}`;
      const speedTxt = speedVal > 0 ? `${speedVal}/s` : '';
      const totalVal =
        d.totalTokens > 0
          ? usageCore.formatCompactTokens(d.totalTokens)
          : d.liveTokens > 0
          ? `~${usageCore.formatCompactTokens(d.liveTokens)}`
          : draftEst.tokens > 0
          ? `~${usageCore.formatCompactTokens(draftEst.tokens)}`
          : '0';
      const cachePct = Math.round(d.cacheHitPct || 0);
      const cacheVal = `${cachePct}%`;
      const statsTitle = [
        `${d.calls} ${ui.callsShortUnit || 'calls'} · ${d.steps} ${ui.stepsUnit || 'steps'}`,
        speedVal > 0 ? `${speedVal} tok/s` : '',
        `${totalVal} tok`,
        `${cachePct}% ${ui.cacheShort || 'Cache'}`,
      ]
        .filter(Boolean)
        .join(' · ');
      const statsKey = `${turnsVal}|${speedTxt}|${totalVal}|${cacheVal}|${lang}|v2`;

      if (!statsBtn.querySelector('.ag-cs-stat-val')) {
        statsBtn.textContent = '';
        for (const [cls, svg] of STAT_SPECS) {
          const sp = document.createElement('span');
          sp.className = cls;
          const ico = document.createElement('span');
          ico.className = 'ag-cs-stat-ico';
          ico.innerHTML = svg;
          const val = document.createElement('span');
          val.className = 'ag-cs-stat-val';
          sp.appendChild(ico);
          sp.appendChild(val);
          statsBtn.appendChild(sp);
        }
        statsBtn.removeAttribute('data-ag-cs-stats-key');
      }

      if (statsBtn.getAttribute('data-ag-cs-stats-key') !== statsKey) {
        statsBtn.setAttribute('data-ag-cs-stats-key', statsKey);
        if (statsBtn.getAttribute('title') !== statsTitle) {
          statsBtn.setAttribute('title', statsTitle);
          statsBtn.setAttribute('aria-label', statsTitle);
        }
        const turnsEl = statsBtn.querySelector('.ag-cs-stat-turns .ag-cs-stat-val');
        const speedWrap = statsBtn.querySelector('.ag-cs-stat-speed');
        const speedEl = statsBtn.querySelector('.ag-cs-stat-speed .ag-cs-stat-val');
        const totalEl = statsBtn.querySelector('.ag-cs-stat-total .ag-cs-stat-val');
        const cacheEl = statsBtn.querySelector('.ag-cs-stat-cache .ag-cs-stat-val');
        if (turnsEl && turnsEl.textContent !== turnsVal) turnsEl.textContent = turnsVal;
        if (speedWrap && speedEl) {
          if (speedEl.textContent !== speedTxt) speedEl.textContent = speedTxt;
          speedWrap.style.display = speedTxt ? '' : 'none';
        }
        if (totalEl && totalEl.textContent !== totalVal) totalEl.textContent = totalVal;
        if (cacheEl && cacheEl.textContent !== cacheVal) cacheEl.textContent = cacheVal;
      }
    } else {
      const turnsTxt = `${d.calls} ${ui.callsShortUnit || 'calls'} ${d.steps} ${ui.stepsUnit || 'steps'}`;
      const speedTxt = speedVal > 0 ? ` · ${speedVal} tok/s` : '';
      const totalTxt =
        d.totalTokens > 0
          ? ` · ${usageCore.formatCompactTokens(d.totalTokens)} tok`
          : d.liveTokens > 0
          ? ` · ~${usageCore.formatCompactTokens(d.liveTokens)} tok`
          : draftEst.tokens > 0
          ? ` · ~${usageCore.formatCompactTokens(draftEst.tokens)} tok`
          : ' · 0 tok';
      const cacheTxt = ` · ${Math.round(d.cacheHitPct || 0)}% ${ui.cacheShort || 'Cache'}`;
      const statsKey = `${turnsTxt}|${speedTxt}|${totalTxt}|${cacheTxt}|${lang}|v1`;

      if (statsBtn.querySelector('.ag-cs-stat-val') || !statsBtn.querySelector('.ag-cs-stat-turns')) {
        statsBtn.textContent = '';
        for (const cls of ['ag-cs-stat-turns', 'ag-cs-stat-speed', 'ag-cs-stat-total', 'ag-cs-stat-cache']) {
          const sp = document.createElement('span');
          sp.className = cls;
          statsBtn.appendChild(sp);
        }
        statsBtn.removeAttribute('title');
        statsBtn.removeAttribute('aria-label');
        statsBtn.removeAttribute('data-ag-cs-stats-key');
      }

      if (statsBtn.getAttribute('data-ag-cs-stats-key') !== statsKey) {
        statsBtn.setAttribute('data-ag-cs-stats-key', statsKey);
        const turnsEl = statsBtn.querySelector('.ag-cs-stat-turns');
        const speedEl = statsBtn.querySelector('.ag-cs-stat-speed');
        const totalEl = statsBtn.querySelector('.ag-cs-stat-total');
        const cacheEl = statsBtn.querySelector('.ag-cs-stat-cache');
        if (turnsEl && turnsEl.textContent !== turnsTxt) turnsEl.textContent = turnsTxt;
        if (speedEl) {
          if (speedEl.textContent !== speedTxt) speedEl.textContent = speedTxt;
          speedEl.style.display = speedTxt ? '' : 'none';
        }
        if (totalEl && totalEl.textContent !== totalTxt) totalEl.textContent = totalTxt;
        if (cacheEl && cacheEl.textContent !== cacheTxt) cacheEl.textContent = cacheTxt;
      }
    }
    syncInlineCacheTtl(statsBtn, d, lang);

    if (resolveEffectiveRingMode(runtime.cfg.ringMode) === 'off') {
      if (ringBtn) ringBtn.remove();
      if (footer.getAttribute?.('data-ag-cs-has-hud-widgets') !== '1') {
        footer.setAttribute?.('data-ag-cs-has-hud-widgets', '1');
      }
      return;
    }

    const ringDisplay = ring.display === 'used' ? 'used' : 'remaining';
    const ringStyle =
      runtime.cfg?.quotaRingStyle === 'apple'
        ? 'apple'
        : runtime.cfg?.quotaRingStyle === 'single'
        ? 'single'
        : 'claude';
    // Apply quotaCycleMode strictly to the composer footer ring in quota mode, never to shared HUDs.
    const footerCycle = ring.mode === 'quota' && ring.footerQuotaCycle ? ring.footerQuotaCycle : null;
    const pct = Math.max(0, Math.min(100, footerCycle ? footerCycle.pct : ring.pct));
    const dual = !footerCycle && ring.mode === 'quota' && ring.dualQuota?.isDual ? ring.dualQuota : null;
    const renderDual = Boolean(dual && ringStyle !== 'single');
    const color = footerCycle ? footerCycle.color : ring.color;
    const strokeColor = color === '#fbb315' ? 'var(--ag-cs-warn-fg, #b45309)' : color;
    const pctRound = footerCycle ? footerCycle.pctRound : ring.pctRound;
    const tooltipQuotaPct = footerCycle ? footerCycle.remainingPct : ring.quotaRemainingPct;
    const remStr = formatCompactK(ring.remainingTokens);
    const maxStr = formatCompactK(ring.maxTokens);
    const usedStr = formatCompactK(ring.usedTokens);
    const baseRingTitle =
      typeof ui.ringTooltip === 'function'
        ? ui.ringTooltip(remStr, maxStr, ring.contextRemainingPct.toFixed(1), usedStr, ring.contextUsedPct.toFixed(1), tooltipQuotaPct, ringDisplay, dual)
        : ringDisplay === 'used'
        ? `Used ${usedStr} / ${maxStr} (${ring.contextUsedPct.toFixed(1)}%) · Remaining ${remStr} (${ring.contextRemainingPct.toFixed(1)}%)`
        : `Remaining ${remStr} / ${maxStr} (${ring.contextRemainingPct.toFixed(1)}%) · Used ${usedStr} (${ring.contextUsedPct.toFixed(1)}%)`;
    // Only annotate single-cycle filter when resolveQuotaCycle actually matched a verified dual-window bucket.
    const appliedCycle = footerCycle ? footerCycle.applied : null;
    const cycleSuffix = appliedCycle === '5h'
      ? (lang === 'zh-CN' ? ' · 仅 5h' : lang === 'zh-TW' ? ' · 僅 5h' : lang === 'yue' ? ' · 淨 5h' : lang === 'ja' ? ' · 5hのみ' : ' · 5h only')
      : appliedCycle === 'weekly'
      ? (lang === 'zh-CN' ? ' · 仅周' : lang === 'zh-TW' ? ' · 僅週' : lang === 'yue' ? ' · 淨週' : lang === 'ja' ? ' · 週間のみ' : ' · Weekly only')
      : '';
    const ringTitle = cycleSuffix ? `${baseRingTitle}${cycleSuffix}` : baseRingTitle;
    const lowCtxRingAttr =
      ring.mode === 'context' && (d.calls > 0 || ring.usedTokens > 0) && ring.contextRemainingPct <= 20
        ? ring.contextRemainingPct <= 10
          ? 'danger'
          : 'warn'
        : '';
    const graphicKey = renderDual
      ? `${dual.outer.pct}|${dual.outer.color}|${dual.inner.pct}|${dual.inner.color}|${pctRound}|${ringStyle}`
      : `${pct}|${strokeColor}|${ringStyle}`;
    const ringKey = `${ring.mode}|${ringDisplay}|${lowCtxRingAttr}|${graphicKey}|${ringTitle}`;

    if (!ringBtn) {
      ringBtn = document.createElement('button');
      ringBtn.type = 'button';
      ringBtn.className = 'ag-cs-context-ring';
      ringBtn.setAttribute('data-ag-no-i18n', '');
      ringBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const targetTab = isQuotaRingMode(runtime.cfg.ringMode) ? 'quotas' : 'breakdown';
        openContextPopover(ringBtn, resolveCardConvoData(card, d), targetTab);
      });
      footer.appendChild(ringBtn);
    }
    if (ringBtn.getAttribute('data-ag-cs-ring-key') !== ringKey) {
      ringBtn.setAttribute('data-ag-cs-ring-key', ringKey);
      setAttrIfChanged(ringBtn, 'data-ring-mode', ring.mode);
      setAttrIfChanged(ringBtn, 'data-ring-display', ringDisplay);
      if (lowCtxRingAttr) setAttrIfChanged(ringBtn, 'data-ctx-low', lowCtxRingAttr);
      else removeAttrIfPresent(ringBtn, 'data-ctx-low');
      setAttrIfChanged(ringBtn, 'title', ringTitle);
      if (ringBtn._agCsGraphicKey !== graphicKey) {
        const updateSingle = !renderDual && ringBtn._agCsGraphicKey && !ringBtn.hasAttribute('data-ring-dual');
        ringBtn._agCsGraphicKey = graphicKey;
        const fill = updateSingle && ringBtn.querySelector('.ag-cs-ring-fill');
        const label = updateSingle && ringBtn.querySelector('span');
        if (fill && label) {
          // Draft typing changes the context percentage frequently; keep its SVG mounted.
          fill.setAttribute('stroke', strokeColor);
          fill.setAttribute('stroke-opacity', pct > 0 ? '1' : '0');
          fill.setAttribute('stroke-dasharray', ringDasharray(5.5, pct));
          label.textContent = `${pctRound}%`;
        } else {
          if (renderDual) setAttrIfChanged(ringBtn, 'data-ring-dual', '1');
          else removeAttrIfPresent(ringBtn, 'data-ring-dual');
          ringBtn.innerHTML = `${renderDual ? dualRingSvg(dual, 'pct') : singleRingSvg(pct, strokeColor)}<span>${pctRound}%</span>`;
        }
      }
    }
    if (footer.getAttribute?.('data-ag-cs-has-hud-widgets') !== '1') {
      footer.setAttribute?.('data-ag-cs-has-hud-widgets', '1');
    }
  }

  return {
    isCardStillInCascade, syncComposers, teardownNativeContext, teardownSeasonalOverlays, beginQuietNativePanel, syncQuietPanels, clearQuietNativePanel,
  };
});
