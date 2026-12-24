(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createPeriodicSelector(runtime) {
  const {
    usageCore, periodicCore, effortCore, rememberOrchestratorPlanner, readOrchestratorPrefHint,
    syncOrRestoreOrchestratorPlanner, rememberStandardModel, setTimeout, clearTimeout,
    requestAnimationFrame, getLang, uiText, fmtBucketReset, isDarkTheme, isEffortSliderEnabled,
    syncWindowsTitleBarOverlay, closeContextPopover, syncPassiveQuotaCache, closeEffortPopover,
    getModelFiberProps, scheduleSync,
  } = runtime;

  // ── Gemini 4 Periodic Table Model Selector (.ag-cs-ps-drawer) ──────────
  let openPsBackdrop = null;
  let openPsDrawer = null;
  let openPsTrigger = null;
  let openPsModelBtn = null;
  let openPsResizeFn = null;
  let psTab = 'periodic';
  let psQuery = '';
  let psPinnedSymbol = '';

  function positionPeriodicPopover(drawer, anchorBtn) {
    if (!drawer) return;
    const vw = window.innerWidth || 900;
    const vh = window.innerHeight || 700;
    const target = anchorBtn && anchorBtn.isConnected ? anchorBtn : document.querySelector('[data-testid="model-selector-trigger"]');
    const fallbackW = Math.min(700, Math.max(280, vw - 24));
    const popW = Math.min(vw - 24, drawer.offsetWidth || drawer.getBoundingClientRect().width || fallbackW);

    if (!target || typeof target.getBoundingClientRect !== 'function') {
      drawer.style.left = Math.max(12, Math.round((vw - popW) / 2)) + 'px';
      drawer.style.bottom = '64px';
      drawer.style.top = '';
      drawer.style.maxHeight = Math.min(620, Math.max(240, vh - 88)) + 'px';
      drawer.style.transformOrigin = 'bottom center';
      return;
    }

    const aRect = target.getBoundingClientRect();
    const card = typeof target.closest === 'function' ? target.closest('.surface-composer-card') : null;
    const cRect = card && typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
    const desiredLeft = cRect ? cRect.left + (cRect.width - popW) / 2 : aRect.right - popW;
    const left = Math.max(12, Math.min(vw - popW - 12, desiredLeft));
    drawer.style.left = Math.round(left) + 'px';

    if (aRect.top >= 320 || aRect.top >= vh - aRect.bottom) {
      const bottomPx = Math.max(12, Math.round(vh - aRect.top + 10));
      drawer.style.top = '';
      drawer.style.bottom = bottomPx + 'px';
      drawer.style.maxHeight = Math.min(620, Math.max(260, Math.floor(aRect.top - 22))) + 'px';
      drawer.style.transformOrigin = 'bottom center';
    } else {
      const topPx = Math.max(12, Math.round(aRect.bottom + 10));
      drawer.style.bottom = '';
      drawer.style.top = topPx + 'px';
      drawer.style.maxHeight = Math.min(620, Math.max(240, Math.floor(vh - aRect.bottom - 22))) + 'px';
      drawer.style.transformOrigin = 'top center';
    }
  }

  function syncPeriodicOpenHostAttr(el, isOpen) {
    if (!el) return;
    const footer =
      el.closest?.('.agy-composer-footer') ||
      (el.parentElement?.classList?.contains?.('agy-composer-footer') ? el.parentElement : null);
    for (const target of [footer, el]) {
      if (!target) continue;
      if (isOpen) {
        if (target.getAttribute?.('data-ag-cs-periodic-open') !== '1') {
          target.setAttribute?.('data-ag-cs-periodic-open', '1');
        }
      } else if (target.hasAttribute?.('data-ag-cs-periodic-open')) {
        target.removeAttribute?.('data-ag-cs-periodic-open');
      }
    }
  }

  function closePeriodicSelector() {
    if (openPsResizeFn && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', openPsResizeFn);
    }
    openPsResizeFn = null;
    if (openPsTrigger) {
      if (openPsTrigger.isConnected) {
        openPsTrigger.setAttribute('aria-expanded', 'false');
      }
      syncPeriodicOpenHostAttr(openPsTrigger, false);
    }
    if (openPsModelBtn) {
      syncPeriodicOpenHostAttr(openPsModelBtn, false);
    }
    if (openPsBackdrop && openPsBackdrop.parentElement) {
      openPsBackdrop.parentElement.removeChild(openPsBackdrop);
    }
    if (openPsDrawer && openPsDrawer.parentElement) {
      openPsDrawer.parentElement.removeChild(openPsDrawer);
    }
    openPsBackdrop = null;
    openPsDrawer = null;
    openPsTrigger = null;
    openPsModelBtn = null;
    syncWindowsTitleBarOverlay();
  }

  function refreshOpenPeriodicSelector() {
    if (!openPsDrawer || !openPsDrawer.isConnected) return;
    const theme = isDarkTheme() ? 'dark' : 'light';
    if (openPsBackdrop) openPsBackdrop.setAttribute('data-ps-theme', theme);
    openPsDrawer.setAttribute('data-ps-theme', theme);
    renderPeriodicDrawerShell(openPsDrawer);
    positionPeriodicPopover(openPsDrawer, openPsTrigger || openPsModelBtn);
  }

  function isModelButtonLocked(modelBtn) {
    if (!modelBtn) return false;
    return Boolean(modelBtn.disabled || modelBtn.getAttribute('aria-disabled') === 'true');
  }

  function resolveInlineModelAnchor(modelBtn) {
    const wrap = modelBtn && typeof modelBtn.closest === 'function' ? modelBtn.closest('.no-focus-agent-input') : null;
    if (wrap && wrap.parentElement) {
      return { parent: wrap.parentElement, slot: wrap };
    }
    return { parent: modelBtn?.parentElement || null, slot: modelBtn };
  }

  function syncPeriodicTrigger(card, footer, modelBtn) {
    if (!card) return;
    // Antigravity v2.38+ renders a native brand icon inside [data-testid="model-selector-trigger"].
    // Do not inject a duplicate sparkle button; clean up any legacy trigger/wrapper attributes.
    const existing = card.querySelector('.ag-cs-periodic-trigger');
    if (existing) {
      if (openPsTrigger === existing) closePeriodicSelector();
      if (existing.parentElement?.hasAttribute?.('data-ag-cs-inline-model-wrap')) {
        existing.parentElement.removeAttribute('data-ag-cs-inline-model-wrap');
      }
      if (existing.parentElement?.hasAttribute?.('data-ag-cs-has-periodic')) {
        existing.parentElement.removeAttribute('data-ag-cs-has-periodic');
      }
      existing.remove();
    }
    if (footer?.hasAttribute?.('data-ag-cs-has-periodic')) {
      footer.removeAttribute('data-ag-cs-has-periodic');
    }
    const inlineAnchor = modelBtn ? resolveInlineModelAnchor(modelBtn) : null;
    if (inlineAnchor?.parent?.hasAttribute?.('data-ag-cs-inline-model-wrap')) {
      inlineAnchor.parent.removeAttribute('data-ag-cs-inline-model-wrap');
    }
    const isLocked = isModelButtonLocked(modelBtn);
    if (runtime.cfg.periodicSelector === false || !modelBtn || !periodicCore || isLocked) {
      if (openPsDrawer && (!openPsModelBtn || openPsModelBtn === modelBtn || !openPsModelBtn.isConnected)) {
        closePeriodicSelector();
      }
      if (footer?.hasAttribute?.('data-ag-cs-periodic-open')) {
        footer.removeAttribute('data-ag-cs-periodic-open');
      }
      if (modelBtn?.hasAttribute?.('data-ag-cs-periodic-open')) {
        modelBtn.removeAttribute('data-ag-cs-periodic-open');
      }
      return;
    }
    const isOpenForModel = Boolean(openPsDrawer?.isConnected && openPsModelBtn === modelBtn);
    syncPeriodicOpenHostAttr(modelBtn, isOpenForModel);
  }

  const ORCHESTRATOR_ICON_SVG =
    '<svg class="ag-cs-orch-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/>' +
    '<rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>' +
    '<path d="M6.75 10.5v4.25a2.5 2.5 0 0 0 2.5 2.5h4.25"/>' +
    '</svg>';

  function buildOrchestratorSwitchButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-orch-switch';
    btn.setAttribute('data-ag-no-i18n', '');
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-checked', 'false');
    btn.innerHTML =
      ORCHESTRATOR_ICON_SVG +
      '<span class="ag-cs-orch-lbl">编排</span>' +
      '<span class="ag-cs-orch-dot" aria-hidden="true"></span>';
    btn.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    btn.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
    });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const mBtn = btn._agCsModelBtn || btn.closest('.surface-composer-card')?.querySelector('[data-testid="model-selector-trigger"]') || null;
      if (btn.getAttribute('aria-disabled') === 'true' || isModelButtonLocked(mBtn)) return;
      const fp = getModelFiberProps(mBtn);
      if (!fp || !periodicCore || typeof periodicCore.computeOrchestratorToggleTarget !== 'function') return;
      const prevSelected = fp.selectedModel || null;
      if (prevSelected) rememberStandardModel(prevSelected);
      const preferredEff = runtime.lastStandardModelMeta?.effortId || '';
      const activePlanner =
        typeof periodicCore.resolveOrchestratorPlanner === 'function' && Array.isArray(fp.orchestratorPlanners)
          ? periodicCore.resolveOrchestratorPlanner(
              fp.orchestratorPlanners,
              fp.orchestratorPick,
              fp.orchestratorDefaultPlanner,
              readOrchestratorPrefHint(fp, mBtn)
            )
          : null;
      const res = periodicCore.computeOrchestratorToggleTarget(
        fp.modelOptions,
        prevSelected,
        preferredEff,
        runtime.lastStandardModelMeta,
        activePlanner
      );
      if (res && res.targetOption && typeof fp.setSelectedModel === 'function') {
        if (
          res.nextOrchestrator &&
          prevSelected &&
          typeof fp.orchestratorPick?.select === 'function' &&
          typeof periodicCore.findMatchingOrchestratorPlanner === 'function' &&
          Array.isArray(fp.orchestratorPlanners)
        ) {
          const matchingPlanner = periodicCore.findMatchingOrchestratorPlanner(
            fp.orchestratorPlanners,
            prevSelected,
            preferredEff
          );
          if (matchingPlanner && matchingPlanner.value !== undefined) {
            try {
              rememberOrchestratorPlanner(matchingPlanner);
              fp.orchestratorPick.select(matchingPlanner.value);
            } catch {}
          }
        }
        try {
          fp.setSelectedModel(res.targetOption);
        } catch {}
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => scheduleSync());
        } else {
          scheduleSync();
        }
      }
    });
    return btn;
  }

  // Hide the redundant "Orchestrator" text prefix of the model label while the Orch switch sits beside it.
  // Attribute-only: the React-managed label text is never touched, CSS does the hiding.
  const ORCH_PREFIX_PATTERN = '(?:orchestrator|编排(?:器|模式)?|編排(?:器|模式)?|オーケストレーター|오케스트레이터)';
  const ORCH_LABEL_PREFIX_RE = new RegExp(`^${ORCH_PREFIX_PATTERN}(?:$|[\\s(（:：·•\\-–—])`, 'i');
  const ORCH_EXACT_PREFIX_RE = new RegExp(`^${ORCH_PREFIX_PATTERN}$`, 'i');
  const ORCH_MENU_BARE_RE = new RegExp(`^${ORCH_PREFIX_PATTERN}(?:\\s*(?:new|新|beta|preview))?$`, 'i');
  const ORCH_MENU_PAREN_RE = new RegExp(
    `^${ORCH_PREFIX_PATTERN}\\s*[(（][^()（）]{1,40}[)）](?:\\s*(?:new|新|beta|preview))?$`,
    'i'
  );
  const ORCH_MENU_EXCLUDE_RE =
    /(?:settings|设置|設定|설정|model selection|模型选择|模型選取|揀模型|モデル選択|own planner|自带规划器|內建規劃器|自帶規劃器|内蔵プランナー)/i;
  const KNOWN_MODEL_ROW_RE =
    /^(?:gemini\s+(?:\d+(?:\.\d+)?(?:\s+(?:pro|flash|ultra|lite|nano|mini|neon|carbon|argon|hydrogen|helium|oxygen|nitrogen|silicon|preview|exp|thinking|fast|low|medium|med|high|xhigh|extra\s+high|max|new|beta|新|低|中|高|极高|極高|最高|\([^()（）]{1,24}\)|（[^()（）]{1,24}）)){0,6}|(?:neon|carbon|argon|hydrogen|helium|lithium|beryllium|boron|nitrogen|oxygen|fluorine|sodium|magnesium|aluminum|silicon|phosphorus|sulfur|chlorine|titanium)(?:\s+(?:preview|exp|thinking|fast|low|medium|med|high|xhigh|extra\s+high|max|new|beta|新|低|中|高|极高|極高|最高|\([^()（）]{1,24}\)|（[^()（）]{1,24}）)){0,5})|claude\s+(?:opus|sonnet|haiku)(?:\s+[\d.]+)?(?:\s+(?:thinking|fast|low|medium|med|high|xhigh|extra\s+high|max|new|beta|新|低|中|高|极高|極高|最高|\([^()（）]{1,24}\)|（[^()（）]{1,24}）)){0,5}|gpt-\d+[a-z0-9.-]*(?:\s+(?:mini|nano|pro|turbo|codex|thinking|fast|low|medium|med|high|xhigh|extra\s+high|max|new|beta|新|低|中|高|极高|極高|最高|\([^()（）]{1,24}\)|（[^()（）]{1,24}）)){0,5})$/i;
  const VIEW_USAGE_ROW_RE = /^(?:view usage|查看用量|檢視用量|睇用量|使用量を表示)$/i;
  const CLOSED_OR_HIDDEN_SEL = '[hidden], [aria-hidden="true"], [data-state="closed"]';
  const NON_MODEL_MENU_SEL =
    '[data-mention-menu], [data-slash-menu], [data-typeahead-menu], [data-lexical-typeahead-menu]';
  const MODEL_MENU_TESTID_SEL =
    '[data-testid="model-selector-menu"], [data-testid="model-selector-popover"], [data-testid="model-selector-content"]';
  const MODEL_ITEM_TESTID_SEL =
    '[data-testid="model-selector-orchestrator"], [data-testid="model-selector-icon"], [data-testid^="model-selector-option"], [data-testid^="model-selector-item"]';
  const GENERIC_MENU_CONTAINER_SEL =
    '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper] [role="dialog"], [data-floating-ui-portal] [role="dialog"], [data-popper-placement], [data-slot="dropdown-menu-content"], [data-slot="popover-content"]';
  const MENU_ITEM_SEL =
    '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [data-testid^="model-selector-"], button';
  const SAFE_ID_RE = /^[A-Za-z0-9_.:-]+$/;

  const taggedOrchTriggers = new Set();
  const taggedOrchTriggerSlots = new Map();
  const taggedOrchMenuSlots = new Set();
  const taggedOrchMenuItems = new Set();

  function inspectLeadingIconSlot(root) {
    let hasNativeIcon = false;
    let emptyDataIcon = null;
    let emptySpacer = null;
    if (!root) return { hasNativeIcon, emptyDataIcon, slot: null };

    const walk = (node) => {
      if (!node) return false;
      if (node.nodeType === 3) {
        return Boolean(String(node.textContent || '').trim());
      }
      if (node.nodeType !== 1) return false;
      const children = Array.from(node.childNodes || []);
      for (const ch of children) {
        if (!ch) continue;
        if (ch.nodeType === 3) {
          if (String(ch.textContent || '').trim()) return true;
          continue;
        }
        if (ch.nodeType !== 1) continue;
        const tag = String(ch.tagName || '').toUpperCase();
        if (tag === 'SVG' || tag === 'IMG') {
          hasNativeIcon = true;
          return true;
        }
        const isDataIcon = Boolean(
          ch.hasAttribute?.('data-icon') || ch.getAttribute?.('data-testid') === 'model-selector-icon'
        );
        if (isDataIcon) {
          if (ch.querySelector?.('svg, img') || String(ch.textContent || '').trim()) {
            hasNativeIcon = true;
            return true;
          }
          if ((ch.childElementCount || 0) === 0 && !emptyDataIcon) {
            emptyDataIcon = ch;
          }
          continue;
        }
        const chChildrenCount = ch.childElementCount || 0;
        if (chChildrenCount === 0 && !ch.querySelector?.('svg, img')) {
          if (String(ch.textContent || '').trim()) return true;
          if ((tag === 'SPAN' || tag === 'DIV') && !emptySpacer) {
            emptySpacer = ch;
          }
          continue;
        }
        if (walk(ch)) return true;
      }
      return false;
    };

    walk(root);
    return { hasNativeIcon, emptyDataIcon, slot: emptyDataIcon || emptySpacer };
  }

  function hasOrchestratorTriggerLabel(modelBtn) {
    if (!modelBtn) return false;
    const labelEl = modelBtn.querySelector?.('[data-testid="model-selector-trigger-label"]') || modelBtn;
    const txt = String(labelEl.textContent || '').replace(/\s+/g, ' ').trim();
    return Boolean(txt && ORCH_LABEL_PREFIX_RE.test(txt));
  }

  function clearOrchCompact(modelBtn) {
    if (!modelBtn) return false;
    let changed = false;
    if (modelBtn.hasAttribute?.('data-ag-cs-orch-compact')) {
      modelBtn.removeAttribute('data-ag-cs-orch-compact');
      changed = true;
    }
    if (modelBtn.hasAttribute?.('data-ag-cs-orch-trigger-icon')) {
      modelBtn.removeAttribute('data-ag-cs-orch-trigger-icon');
      changed = true;
    }
    const prevSlot = taggedOrchTriggerSlots.get(modelBtn);
    if (prevSlot) {
      try { prevSlot.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
      taggedOrchTriggerSlots.delete(modelBtn);
      changed = true;
    }
    taggedOrchTriggers.delete(modelBtn);
    return changed;
  }

  function clearAllOrchTriggers() {
    if (taggedOrchTriggers.size === 0 && taggedOrchTriggerSlots.size === 0) return;
    for (const btn of Array.from(taggedOrchTriggers)) {
      clearOrchCompact(btn);
    }
    for (const [btn, slot] of Array.from(taggedOrchTriggerSlots.entries())) {
      try { slot?.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
      taggedOrchTriggerSlots.delete(btn);
    }
    taggedOrchTriggers.clear();
  }

  function pruneStaleOrchTriggers(activeBtns) {
    if (taggedOrchTriggers.size === 0 && taggedOrchTriggerSlots.size === 0) return;
    for (const btn of Array.from(taggedOrchTriggers)) {
      if (!activeBtns || !activeBtns.has(btn) || !btn.isConnected) {
        clearOrchCompact(btn);
      }
    }
    for (const [btn, slot] of Array.from(taggedOrchTriggerSlots.entries())) {
      if (!activeBtns || !activeBtns.has(btn) || !btn.isConnected || !slot?.isConnected) {
        try { slot?.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
        taggedOrchTriggerSlots.delete(btn);
      }
    }
  }

  function readDirectLabelPrefix(labelSpan) {
    if (!labelSpan) return '';
    const nodes = Array.from(labelSpan.childNodes || []);
    const textNodes = nodes.filter((n) => n && n.nodeType === 3);
    if (textNodes.length > 0) {
      return textNodes.map((n) => String(n.textContent || '')).join('');
    }
    const full = String(labelSpan.textContent || '');
    const childText = Array.from(labelSpan.children || [])
      .map((ch) => String(ch?.textContent || ''))
      .join('');
    if (childText && full.endsWith(childText)) {
      return full.slice(0, full.length - childText.length);
    }
    return childText ? '' : full;
  }

  function hasValidOrchCompactStructure(modelBtn) {
    if (!modelBtn) return false;
    const labelSpan = modelBtn.querySelector('[data-testid="model-selector-trigger-label"]');
    if (!labelSpan || labelSpan.parentElement !== modelBtn) return false;
    const directPrefix = readDirectLabelPrefix(labelSpan).replace(/[:：·•\-–—\s]+/g, ' ').trim();
    if (!ORCH_EXACT_PREFIX_RE.test(directPrefix)) {
      return false;
    }
    const childSpans = Array.from(labelSpan.children || []).filter((ch) => ch && ch.tagName === 'SPAN');
    return childSpans.some((sp) => {
      const txt = String(sp.textContent || '').trim();
      if (!txt) return false;
      const isEffortOnly = Boolean(
        effortCore && typeof effortCore.parseEffortBadge === 'function' && effortCore.parseEffortBadge(txt)
      );
      return !isEffortOnly;
    });
  }

  function syncOrchCompact(modelBtn, wanted) {
    if (!modelBtn) return;
    if (!wanted) {
      if (clearOrchCompact(modelBtn) && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => scheduleSync());
      }
      return;
    }
    const compactValid = hasValidOrchCompactStructure(modelBtn);
    const labelIsOrch = compactValid || hasOrchestratorTriggerLabel(modelBtn);
    const lead = labelIsOrch
      ? inspectLeadingIconSlot(modelBtn)
      : { hasNativeIcon: false, emptyDataIcon: null, slot: null };

    let changed = false;
    const wantCompact = Boolean(compactValid);
    if (wantCompact) {
      if (modelBtn.getAttribute('data-ag-cs-orch-compact') !== '1') {
        modelBtn.setAttribute('data-ag-cs-orch-compact', '1');
        changed = true;
      }
    } else if (modelBtn.hasAttribute('data-ag-cs-orch-compact')) {
      modelBtn.removeAttribute('data-ag-cs-orch-compact');
      changed = true;
    }

    const triggerSlot = !compactValid && labelIsOrch && !lead.hasNativeIcon ? lead.emptyDataIcon : null;
    const prevSlot = taggedOrchTriggerSlots.get(modelBtn) || null;
    if (prevSlot && prevSlot !== triggerSlot) {
      try { prevSlot.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
      taggedOrchTriggerSlots.delete(modelBtn);
      changed = true;
    }
    if (triggerSlot) {
      if (triggerSlot.getAttribute('data-ag-cs-orch-menu-icon') !== '1') {
        triggerSlot.setAttribute('data-ag-cs-orch-menu-icon', '1');
        changed = true;
      }
      taggedOrchTriggerSlots.set(modelBtn, triggerSlot);
    }

    const wantTriggerIcon = Boolean(labelIsOrch && !compactValid && !lead.hasNativeIcon && !triggerSlot);
    if (wantTriggerIcon) {
      if (modelBtn.getAttribute('data-ag-cs-orch-trigger-icon') !== '1') {
        modelBtn.setAttribute('data-ag-cs-orch-trigger-icon', '1');
        changed = true;
      }
    } else if (modelBtn.hasAttribute('data-ag-cs-orch-trigger-icon')) {
      modelBtn.removeAttribute('data-ag-cs-orch-trigger-icon');
      changed = true;
    }

    if (wantCompact || wantTriggerIcon || triggerSlot) {
      taggedOrchTriggers.add(modelBtn);
    } else {
      taggedOrchTriggers.delete(modelBtn);
    }

    if (changed && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scheduleSync());
  }

  function clearOrchMenuIcons() {
    for (const el of taggedOrchMenuSlots) {
      try { el.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
    }
    taggedOrchMenuSlots.clear();
    for (const el of taggedOrchMenuItems) {
      try {
        el.removeAttribute?.('data-ag-cs-orch-menu-item');
        el.style?.removeProperty?.('--ag-cs-orch-ico-left');
      } catch {}
    }
    taggedOrchMenuItems.clear();
  }

  function getCachedComputedStyle(el, styleCache) {
    if (!el || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null;
    if (styleCache && styleCache.has(el)) return styleCache.get(el);
    let cs = null;
    try {
      cs = window.getComputedStyle(el) || null;
    } catch {}
    if (styleCache) styleCache.set(el, cs);
    return cs;
  }

  function isNodeHiddenOrClosed(node, stopAt, styleCache, checkComputedDisplay) {
    let cur = node;
    while (cur && cur !== stopAt) {
      if (cur.hidden === true) return true;
      if (
        cur.getAttribute?.('aria-hidden') === 'true' ||
        cur.getAttribute?.('data-state') === 'closed' ||
        cur.hasAttribute?.('hidden')
      ) {
        return true;
      }
      const inlineDisp = cur.style?.display || cur.style?.getPropertyValue?.('display') || '';
      if (inlineDisp === 'none') return true;
      if (checkComputedDisplay) {
        const compDisp = getCachedComputedStyle(cur, styleCache)?.display || '';
        if (compDisp === 'none') return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isMenuContainerEligible(box, styleCache) {
    if (!box || !box.isConnected || runtime.isOwnPluginNode?.(box)) return false;
    if (box.closest?.(CLOSED_OR_HIDDEN_SEL)) return false;
    if (box.closest?.(NON_MODEL_MENU_SEL)) return false;
    if (isNodeHiddenOrClosed(box, null, styleCache, true)) return false;
    if (box.querySelector?.('[data-testid="menu-option-label"], [data-testid="menu-option-description"]')) {
      return false;
    }
    return true;
  }

  function getTriggerOpenState(trigger) {
    if (!trigger) return 'closed';
    const expanded = trigger.getAttribute?.('aria-expanded');
    const state = trigger.getAttribute?.('data-state');
    if (expanded === 'true' || state === 'open') return 'open';
    if (expanded === 'false' || state === 'closed') return 'closed';
    return 'unknown';
  }

  function isLeafMenuCandidate(item, menu, styleCache) {
    if (!item || runtime.isOwnPluginNode?.(item)) return false;
    if (item.getAttribute?.('data-testid') === 'model-selector-trigger') return false;
    if (item.closest?.(NON_MODEL_MENU_SEL)) return false;
    if (isNodeHiddenOrClosed(item, menu, styleCache, false)) return false;
    if (item.querySelector?.('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]')) {
      return false;
    }
    const parentRole = item.parentElement?.closest?.(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]'
    );
    if (parentRole && parentRole !== item && menu.contains?.(parentRole)) return false;
    return true;
  }

  function collectKnownModelLabels(triggers) {
    const orchLabels = new Set();
    const standardLabels = new Set();
    const parseOrch =
      periodicCore && typeof periodicCore.parseOrchestratorOption === 'function'
        ? periodicCore.parseOrchestratorOption
        : null;
    for (const trigger of triggers) {
      const fp = getModelFiberProps(trigger);
      const opts = Array.isArray(fp?.modelOptions) ? fp.modelOptions : [];
      for (const opt of opts) {
        const lbl = String(opt?.label || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!lbl) continue;
        if (parseOrch && parseOrch(opt)) {
          orchLabels.add(lbl);
        } else {
          standardLabels.add(lbl);
        }
      }
    }
    return { orchLabels, standardLabels };
  }

  function isOrchestratorMenuRow(item, knownLabels) {
    if (!item) return false;
    const rawTxt = String(item.textContent || '').replace(/\s+/g, ' ').trim();
    if (rawTxt && (rawTxt.length > 120 || ORCH_MENU_EXCLUDE_RE.test(rawTxt))) return false;
    const tid = String(item.getAttribute?.('data-testid') || '');
    if (/^model-selector-.*(?:settings|selection|config|manage|usage|footer)/i.test(tid)) return false;
    if (tid === 'model-selector-orchestrator') return true;
    if (!rawTxt) return false;
    const lower = rawTxt.toLowerCase();
    const stripped = lower.replace(/\s*(?:new|新|beta|preview)$/i, '').trim();
    if (knownLabels && knownLabels.size > 0) {
      if (knownLabels.has(lower) || knownLabels.has(stripped)) return true;
    }
    return ORCH_MENU_BARE_RE.test(rawTxt) || ORCH_MENU_PAREN_RE.test(rawTxt);
  }

  function looksLikeModelSelectorMenu(box, knownModels, displayCache) {
    if (!box) return false;
    const tid = String(box.getAttribute?.('data-testid') || '');
    if (tid.startsWith('model-selector') && tid !== 'model-selector-trigger') return true;
    if (box.querySelector?.(MODEL_ITEM_TESTID_SEL)) return true;
    const candidates = Array.from(box.querySelectorAll?.(MENU_ITEM_SEL) || []);
    let standardModelRows = 0;
    let orchModelRows = 0;
    let hasViewUsage = false;
    const standardLabels = knownModels?.standardLabels;
    const orchLabels = knownModels?.orchLabels;
    for (const item of candidates) {
      if (!isLeafMenuCandidate(item, box, displayCache)) continue;
      const txt = String(item.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 120) continue;
      if (VIEW_USAGE_ROW_RE.test(txt)) {
        hasViewUsage = true;
        continue;
      }
      const lower = txt.toLowerCase();
      const stripped = lower.replace(/\s*(?:new|新|beta|preview)$/i, '').trim();
      if (
        (standardLabels && (standardLabels.has(lower) || standardLabels.has(stripped))) ||
        KNOWN_MODEL_ROW_RE.test(txt)
      ) {
        standardModelRows += 1;
      } else if (isOrchestratorMenuRow(item, orchLabels)) {
        orchModelRows += 1;
      }
      if (standardModelRows >= 2 || (standardModelRows >= 1 && (orchModelRows >= 1 || hasViewUsage))) {
        return true;
      }
    }
    return false;
  }

  function readComputedPaddingLeft(el, styleCache) {
    const cs = getCachedComputedStyle(el, styleCache);
    if (!cs) return NaN;
    return parseFloat(cs.paddingLeft || '');
  }

  function resolveMenuIconRefPaddingLeft(leafItems, menu, styleCache) {
    if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null;
    for (const sib of leafItems) {
      if (!sib) continue;
      if (!inspectLeadingIconSlot(sib).hasNativeIcon) continue;
      if (isNodeHiddenOrClosed(sib, menu, styleCache, true)) continue;
      const sibPad = readComputedPaddingLeft(sib, styleCache);
      if (Number.isFinite(sibPad)) return sibPad;
    }
    return null;
  }

  function detectMenuItemFallbackMode(item, refIconPad, styleCache) {
    if (refIconPad !== null && Number.isFinite(refIconPad)) {
      const itemPad = readComputedPaddingLeft(item, styleCache);
      if (Number.isFinite(itemPad) && itemPad - refIconPad >= 12) {
        return { mode: 'inset', leftPx: Math.max(4, Math.round(refIconPad)) };
      }
    }
    return { mode: 'inline', leftPx: null };
  }

  function syncOrchestratorMenuIcons() {
    const enabled = Boolean(
      !runtime.destroyed &&
        runtime.cfg.composerRestyle !== false &&
        runtime.cfg.orchestratorSwitch !== false &&
        runtime.cfg.orchestratorCompactIcon === true
    );
    if (!enabled) {
      if (taggedOrchMenuSlots.size > 0 || taggedOrchMenuItems.size > 0) clearOrchMenuIcons();
      if (taggedOrchTriggers.size > 0 || taggedOrchTriggerSlots.size > 0) clearAllOrchTriggers();
      return;
    }

    const styleCache = new WeakMap();
    const triggers = Array.from(document.querySelectorAll('[data-testid="model-selector-trigger"]')).filter(
      (t) => t?.isConnected && !runtime.isOwnPluginNode?.(t)
    );
    const rawMenus = new Set();
    let allTriggersClosed = triggers.length > 0;
    for (const trigger of triggers) {
      const openState = getTriggerOpenState(trigger);
      if (openState !== 'closed') {
        allTriggersClosed = false;
        const ctrlIds = String(trigger.getAttribute?.('aria-controls') || '').trim().split(/\s+/).filter(Boolean);
        for (const ctrlId of ctrlIds) {
          if (!SAFE_ID_RE.test(ctrlId) || typeof document.getElementById !== 'function') continue;
          const controlled = document.getElementById(ctrlId);
          if (isMenuContainerEligible(controlled, styleCache)) rawMenus.add(controlled);
        }
        const tid = trigger.id || trigger.getAttribute?.('id') || '';
        if (tid && SAFE_ID_RE.test(tid)) {
          for (const el of document.querySelectorAll(`[aria-labelledby="${tid}"]`)) {
            if (isMenuContainerEligible(el, styleCache)) rawMenus.add(el);
          }
        }
      }
    }
    for (const box of document.querySelectorAll(MODEL_MENU_TESTID_SEL)) {
      if (!rawMenus.has(box) && isMenuContainerEligible(box, styleCache)) rawMenus.add(box);
    }

    let knownModels = null;
    const getKnownModels = () => {
      if (!knownModels) knownModels = collectKnownModelLabels(triggers);
      return knownModels;
    };

    if (rawMenus.size === 0 && triggers.length > 0 && !allTriggersClosed) {
      for (const box of document.querySelectorAll(GENERIC_MENU_CONTAINER_SEL)) {
        if (rawMenus.has(box) || !isMenuContainerEligible(box, styleCache)) continue;
        if (looksLikeModelSelectorMenu(box, getKnownModels(), styleCache)) rawMenus.add(box);
      }
    }

    if (rawMenus.size === 0) {
      if (taggedOrchMenuSlots.size > 0 || taggedOrchMenuItems.size > 0) clearOrchMenuIcons();
      return;
    }

    // Deduplicate nested candidate containers (e.g. model-selector-menu wrapping model-selector-content)
    const rawMenuList = Array.from(rawMenus);
    const menus = rawMenuList.filter(
      (box) => !rawMenuList.some((other) => other !== box && other.contains?.(box))
    );

    const knownLabels = getKnownModels().orchLabels;
    const nextSlots = new Set();
    const nextItems = new Set();

    for (const menu of menus) {
      const leafItems = Array.from(menu.querySelectorAll(MENU_ITEM_SEL)).filter((el) =>
        isLeafMenuCandidate(el, menu, styleCache)
      );
      const matchedInMenu = new Set();
      let menuRefIconPadLoaded = false;
      let menuRefIconPad = null;
      const getMenuRefIconPad = () => {
        if (!menuRefIconPadLoaded) {
          menuRefIconPadLoaded = true;
          menuRefIconPad = resolveMenuIconRefPaddingLeft(leafItems, menu, styleCache);
        }
        return menuRefIconPad;
      };
      for (const item of leafItems) {
        let hasMatchedAncestor = false;
        let cur = item.parentElement;
        while (cur && cur !== menu) {
          if (matchedInMenu.has(cur)) {
            hasMatchedAncestor = true;
            break;
          }
          cur = cur.parentElement;
        }
        if (hasMatchedAncestor) continue;
        if (!isOrchestratorMenuRow(item, knownLabels)) continue;
        if (isNodeHiddenOrClosed(item, menu, styleCache, true)) continue;
        matchedInMenu.add(item);

        const lead = inspectLeadingIconSlot(item);
        if (lead.hasNativeIcon) continue;
        if (lead.slot) {
          nextSlots.add(lead.slot);
          if (lead.slot.getAttribute('data-ag-cs-orch-menu-icon') !== '1') {
            lead.slot.setAttribute('data-ag-cs-orch-menu-icon', '1');
          }
        } else {
          const fb = detectMenuItemFallbackMode(item, getMenuRefIconPad(), styleCache);
          nextItems.add(item);
          if (item.getAttribute('data-ag-cs-orch-menu-item') !== fb.mode) {
            item.setAttribute('data-ag-cs-orch-menu-item', fb.mode);
          }
          if (fb.mode === 'inset' && fb.leftPx !== null) {
            const px = `${fb.leftPx}px`;
            if (item.style?.getPropertyValue?.('--ag-cs-orch-ico-left') !== px) {
              item.style?.setProperty?.('--ag-cs-orch-ico-left', px);
            }
          } else if (item.style?.getPropertyValue?.('--ag-cs-orch-ico-left')) {
            item.style?.removeProperty?.('--ag-cs-orch-ico-left');
          }
        }
      }
    }

    for (const el of taggedOrchMenuSlots) {
      if (!nextSlots.has(el)) {
        try { el.removeAttribute?.('data-ag-cs-orch-menu-icon'); } catch {}
        taggedOrchMenuSlots.delete(el);
      }
    }
    for (const el of nextSlots) taggedOrchMenuSlots.add(el);

    for (const el of taggedOrchMenuItems) {
      if (!nextItems.has(el)) {
        try {
          el.removeAttribute?.('data-ag-cs-orch-menu-item');
          el.style?.removeProperty?.('--ag-cs-orch-ico-left');
        } catch {}
        taggedOrchMenuItems.delete(el);
      }
    }
    for (const el of nextItems) taggedOrchMenuItems.add(el);
  }

  // Icons adapted from Lucide (https://lucide.dev), ISC License
  const EFFORT_SWITCH_ICON_SVG =
    '<svg class="ag-cs-effort-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>' +
    '</svg>';

  function buildEffortSwitchButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-effort-switch';
    btn.setAttribute('data-ag-no-i18n', '');
    btn.innerHTML =
      EFFORT_SWITCH_ICON_SVG +
      '<span class="ag-cs-effort-switch-val"></span>';
    btn.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    btn.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
    });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const mBtn = btn._agCsModelBtn || btn.closest('.surface-composer-card')?.querySelector('[data-testid="model-selector-trigger"]') || null;
      if (!mBtn || btn.getAttribute('aria-disabled') === 'true' || isModelButtonLocked(mBtn)) return;
      if (typeof runtime.openEffortPopover === 'function') runtime.openEffortPopover(btn, mBtn);
    });
    return btn;
  }

  function clearDockedEffortHidden(modelBtn) {
    if (!modelBtn) return;
    for (const el of modelBtn.querySelectorAll('[data-ag-cs-effort-dock-hidden]')) {
      el.removeAttribute('data-ag-cs-effort-dock-hidden');
    }
  }

  function syncDockedEffortHidden(modelBtn, expectedTierKey = '') {
    if (!modelBtn) return;
    const targetSpan =
      typeof runtime.findNativeEffortSuffixSpan === 'function'
        ? runtime.findNativeEffortSuffixSpan(modelBtn, expectedTierKey)
        : null;
    for (const el of modelBtn.querySelectorAll('[data-ag-cs-effort-dock-hidden]')) {
      if (el !== targetSpan) el.removeAttribute('data-ag-cs-effort-dock-hidden');
    }
    if (targetSpan && targetSpan.getAttribute('data-ag-cs-effort-dock-hidden') !== '1') {
      targetSpan.setAttribute('data-ag-cs-effort-dock-hidden', '1');
    }
  }

  function removeEffortSwitch(card, modelBtn) {
    const existing = card ? card.querySelector('.ag-cs-effort-switch') : null;
    const hadDocked = Boolean(modelBtn && modelBtn.getAttribute?.('data-ag-cs-effort-docked') === '1');
    if (
      typeof runtime.closeEffortPopover === 'function' &&
      runtime.openEffortPop &&
      ((existing && runtime.openEffortAnchor === existing) ||
        (hadDocked && modelBtn && runtime.openEffortModelBtn === modelBtn) ||
        (hadDocked && card && runtime.openEffortCard === card))
    ) {
      runtime.closeEffortPopover();
    }
    if (existing) existing.remove();
    if (modelBtn) {
      clearDockedEffortHidden(modelBtn);
      if (modelBtn.hasAttribute && modelBtn.hasAttribute('data-ag-cs-effort-docked')) {
        modelBtn.removeAttribute('data-ag-cs-effort-docked');
      }
    }
  }

  // Dock the effort slider trigger right after the Orch switch; the model name itself stays a plain,
  // untouched native model switcher trigger.
  function syncEffortSwitch(card, footer, modelBtn) {
    if (!card) return;
    if (
      !footer || !modelBtn || runtime.cfg.effortDockPill !== true || runtime.cfg.composerRestyle === false || !isEffortSliderEnabled() ||
      typeof runtime.resolveModelEffortContext !== 'function'
    ) {
      removeEffortSwitch(card, modelBtn);
      return;
    }
    const ctx = runtime.resolveModelEffortContext(modelBtn, null);
    if (
      !ctx ||
      !ctx.interactive ||
      !ctx.hasRealVariants ||
      !ctx.canCommitSelection ||
      !Array.isArray(ctx.steps) ||
      ctx.steps.length < 2
    ) {
      removeEffortSwitch(card, modelBtn);
      return;
    }
    const step = ctx.steps[ctx.selectedIdx] || ctx.steps[0];
    const lang = getLang();
    const valText = typeof runtime.effortShortLabel === 'function'
      ? runtime.effortShortLabel(step.id, lang, step.display)
      : String(step.display || step.id || '');

    if (modelBtn.getAttribute('data-ag-cs-effort-docked') !== '1') {
      modelBtn.setAttribute('data-ag-cs-effort-docked', '1');
    }
    // Synchronously strip inline effort badge tags & hide native effort suffix in the same pass.
    if (typeof runtime.clearInlineEffortBadge === 'function') {
      runtime.clearInlineEffortBadge(modelBtn, { closeInlinePopover: true });
    }
    syncDockedEffortHidden(modelBtn, step.id);

    const btn = card.querySelector('.ag-cs-effort-switch') || buildEffortSwitchButton();
    const prevModelBtn = btn._agCsModelBtn || null;
    btn._agCsModelBtn = modelBtn;
    const isLocked = isModelButtonLocked(modelBtn);
    const isPopForThisCard = Boolean(
      runtime.openEffortPop &&
        (runtime.openEffortAnchor === btn ||
          runtime.openEffortCard === card ||
          (prevModelBtn && runtime.openEffortModelBtn === prevModelBtn) ||
          runtime.openEffortModelBtn === modelBtn)
    );
    if (isPopForThisCard) {
      if (typeof runtime.syncOpenEffortPopoverFromLive === 'function') {
        runtime.syncOpenEffortPopoverFromLive(modelBtn, ctx);
      } else {
        const modelBtnChanged = Boolean(runtime.openEffortModelBtn && runtime.openEffortModelBtn !== modelBtn);
        const contextChanged = Boolean(
          runtime.openEffortContextKey && ctx.contextKey && runtime.openEffortContextKey !== ctx.contextKey
        );
        const disconnected = Boolean(!modelBtn.isConnected || (runtime.openEffortAnchor && !runtime.openEffortAnchor.isConnected));
        if (isLocked || modelBtnChanged || contextChanged || disconnected) {
          if (typeof runtime.closeEffortPopover === 'function') runtime.closeEffortPopover();
        }
      }
    }
    if (btn.classList.contains('is-disabled') !== isLocked) btn.classList.toggle('is-disabled', isLocked);
    if (isLocked) {
      if (btn.getAttribute('aria-disabled') !== 'true') btn.setAttribute('aria-disabled', 'true');
    } else if (btn.hasAttribute('aria-disabled')) {
      btn.removeAttribute('aria-disabled');
    }
    if (btn.getAttribute('data-ag-cs-effort-tier') !== step.id) btn.setAttribute('data-ag-cs-effort-tier', step.id);
    const staleLbl = btn.querySelector('.ag-cs-effort-switch-lbl');
    if (staleLbl) staleLbl.remove();
    const valEl = btn.querySelector('.ag-cs-effort-switch-val');
    if (valEl && valEl.textContent !== valText) valEl.textContent = valText;
    const isOpen = Boolean(runtime.openEffortPop && runtime.openEffortPop.isConnected && runtime.openEffortAnchor === btn);
    if (btn.classList.contains('is-open') !== isOpen) btn.classList.toggle('is-open', isOpen);
    const tip = isLocked
      ? lang === 'zh-CN'
        ? '智能体运行中无法调整推理强度'
        : lang === 'zh-TW'
        ? '代理執行中無法調整推理強度'
        : lang === 'yue'
        ? '代理行緊嗰陣唔可以調整推理強度'
        : lang === 'ja'
        ? 'エージェント実行中は推論レベルを変更できません'
        : lang === 'ko'
        ? '에이전트 실행 중에는 추론 강도를 변경할 수 없습니다'
        : 'Reasoning effort cannot be changed while the agent is running'
      : lang === 'zh-CN'
        ? `推理强度：${valText} — 点击调整`
        : lang === 'zh-TW'
        ? `推理強度：${valText} — 點擊調整`
        : lang === 'yue'
        ? `推理強度：${valText} — 撳呢度調整`
        : lang === 'ja'
        ? `推論レベル：${valText} — クリックで調整`
        : lang === 'ko'
        ? `추론 강도: ${valText} — 클릭하여 조정`
        : `Reasoning effort: ${valText} — click to adjust`;
    if (btn.getAttribute('title') !== tip) {
      btn.setAttribute('title', tip);
      btn.setAttribute('aria-label', tip);
    }
    const orchBtn = footer.querySelector('.ag-cs-orch-switch');
    if (orchBtn) {
      if (btn.parentElement !== footer || orchBtn.nextSibling !== btn) {
        footer.insertBefore(btn, orchBtn.nextSibling);
      }
    } else if (btn.parentElement !== footer) {
      footer.appendChild(btn);
    }
  }

  function syncOrchestratorSwitch(card, footer, modelBtn) {
    if (!card) return;
    const existing = card.querySelector('.ag-cs-orch-switch');
    if ((runtime.cfg.orchestratorSwitch === false && runtime.cfg.periodicSelector === false && !isEffortSliderEnabled()) ||
        !modelBtn || !periodicCore || typeof periodicCore.resolveOrchestratorState !== 'function') {
      if (existing) existing.remove();
      if (modelBtn) {
        if (typeof clearOrchCompact === 'function') {
          clearOrchCompact(modelBtn);
        } else {
          if (modelBtn.hasAttribute?.('data-ag-cs-orch-compact')) modelBtn.removeAttribute('data-ag-cs-orch-compact');
          if (modelBtn.hasAttribute?.('data-ag-cs-orch-trigger-icon')) modelBtn.removeAttribute('data-ag-cs-orch-trigger-icon');
        }
      }
      return;
    }

    const fp = getModelFiberProps(modelBtn);
    if (!fp || !Array.isArray(fp.modelOptions) || !fp.modelOptions.length) {
      if (existing) existing.remove();
      clearOrchCompact(modelBtn);
      return;
    }
    if (fp.selectedModel) rememberStandardModel(fp.selectedModel);

    const state = periodicCore.resolveOrchestratorState(
      fp.modelOptions,
      fp.selectedModel,
      runtime.lastStandardModelMeta?.effortId || ''
    );
    syncOrRestoreOrchestratorPlanner(fp, state);

    if (runtime.cfg.orchestratorSwitch === false || !state.available) {
      if (existing) existing.remove();
      clearOrchCompact(modelBtn);
      return;
    }

    const inlineMode = !footer || runtime.cfg.composerRestyle === false;
    const inlineAnchor = inlineMode ? resolveInlineModelAnchor(modelBtn) : null;
    const desiredParent = inlineMode ? inlineAnchor.parent : footer;
    if (!desiredParent) return;

    const btn = existing || buildOrchestratorSwitchButton();
    btn._agCsModelBtn = modelBtn;
    const isOrch = Boolean(state.isOrchestrator);
    const isLocked = isModelButtonLocked(modelBtn);
    if (btn.classList.contains('is-inline') !== inlineMode) {
      btn.classList.toggle('is-inline', inlineMode);
    }
    if (btn.classList.contains('is-active') !== isOrch) {
      btn.classList.toggle('is-active', isOrch);
    }
    if (btn.classList.contains('is-disabled') !== isLocked) {
      btn.classList.toggle('is-disabled', isLocked);
    }
    if (isLocked) {
      if (btn.getAttribute('aria-disabled') !== 'true') btn.setAttribute('aria-disabled', 'true');
    } else if (btn.hasAttribute('aria-disabled')) {
      btn.removeAttribute('aria-disabled');
    }
    const checkedVal = isOrch ? 'true' : 'false';
    if (btn.getAttribute('aria-checked') !== checkedVal) {
      btn.setAttribute('aria-checked', checkedVal);
    }

    const lang = getLang();
    const isTrad = lang === 'zh-TW' || lang === 'yue';
    const isZh = lang === 'zh-CN' || isTrad;
    const lblText = lang === 'zh-CN' ? '编排' : isTrad ? '編排' : lang === 'ja' ? '編成' : lang === 'ko' ? '편성' : 'Orch';
    const lblEl = btn.querySelector('.ag-cs-orch-lbl');
    if (lblEl && lblEl.textContent !== lblText) lblEl.textContent = lblText;
    syncOrchCompact(
      modelBtn,
      Boolean(isOrch && !inlineMode && runtime.cfg.composerRestyle !== false && runtime.cfg.orchestratorCompactIcon === true)
    );

    let targetSym = isOrch
      ? state.activeSymbol || state.matchingOrchestratorSymbol || ''
      : state.matchingOrchestratorSymbol || state.activeSymbol || '';
    if (isOrch && typeof periodicCore.resolveOrchestratorPlanner === 'function' && Array.isArray(fp.orchestratorPlanners)) {
      const planner = periodicCore.resolveOrchestratorPlanner(
        fp.orchestratorPlanners,
        fp.orchestratorPick,
        fp.orchestratorDefaultPlanner,
        readOrchestratorPrefHint(fp, modelBtn)
      );
      if (planner) {
        const pParsed = periodicCore.parseOptionEffort(planner.label || planner.modelId || '');
        const pEl = periodicCore.matchGemini4Element(pParsed.base || planner.label || '', planner.modelId || '');
        if (pEl?.symbol) targetSym = pEl.symbol;
      }
    }
    const lockedTip =
      lang === 'zh-CN'
        ? '智能体运行中无法切换编排模式'
        : lang === 'zh-TW'
        ? '代理執行中無法切換編排模式'
        : lang === 'yue'
        ? '代理行緊嗰陣唔可以切換編排模式'
        : lang === 'ja'
        ? 'エージェント実行中はオーケストレーターを切り替えられません'
        : lang === 'ko'
        ? '에이전트 실행 중에는 오케스트레이터를 전환할 수 없습니다'
        : 'Orchestrator cannot be changed while the agent is running';
    const tip = isLocked
      ? lockedTip
      : isOrch
      ? isTrad
        ? `編排模式已開啟${targetSym ? `（${targetSym}）` : ''} — 點擊切回標準模型`
        : isZh
        ? `编排模式已开启${targetSym ? `（${targetSym}）` : ''} — 点击切回标准模型`
        : `Orchestrator ON${targetSym ? ` (${targetSym})` : ''} — Click to return to standard model`
      : isTrad
      ? `點擊開啟編排模式${targetSym ? `（${targetSym}）` : ''}`
      : isZh
      ? `点击开启编排模式${targetSym ? `（${targetSym}）` : ''}`
      : `Click to enable Orchestrator mode${targetSym ? ` (${targetSym})` : ''}`;
    if (btn.getAttribute('title') !== tip) {
      btn.setAttribute('title', tip);
      btn.setAttribute('aria-label', tip);
    }

    if (inlineMode) {
      const slot = inlineAnchor.slot;
      const afterSlot = slot ? slot.nextSibling : null;
      if (btn.parentElement !== desiredParent || (slot && slot.nextSibling !== btn)) {
        desiredParent.insertBefore(btn, afterSlot);
      }
    } else if (btn.parentElement !== footer) {
      footer.appendChild(btn);
    }
  }

  function createEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function resolvePeriodicLiveState(modelBtn = openPsModelBtn) {
    const fiberProps = getModelFiberProps(modelBtn);
    const lockedOpts =
      typeof periodicCore?.collectPlanLockedOptions === 'function'
        ? periodicCore.collectPlanLockedOptions(fiberProps)
        : [];
    const grouped = periodicCore.groupModelOptions(
      fiberProps?.modelOptions || [],
      fiberProps?.selectedModel || null,
      lockedOpts
    );
    const curEffortId = periodicCore.parseOptionEffort(fiberProps?.selectedModel?.label).effortId || 'high';
    return {
      fiberProps,
      grouped,
      curEffortId,
      ui: uiText(getLang()),
    };
  }

  function commitPeriodicModelOption(fiberProps, option) {
    if (openPsModelBtn && isModelButtonLocked(openPsModelBtn)) {
      closePeriodicSelector();
      return;
    }
    const liveFp = (openPsModelBtn ? getModelFiberProps(openPsModelBtn) : null) || fiberProps;
    const isNonSel = (opt) =>
      typeof periodicCore?.isNonSelectableModelOption === 'function'
        ? periodicCore.isNonSelectableModelOption(opt)
        : !opt || opt.disabled === true;
    if (!option || !liveFp || typeof liveFp.setSelectedModel !== 'function') return;
    if (isNonSel(option)) {
      openPsDrawer?._agCsRefreshContent?.();
      return;
    }
    let commitOpt = option;
    if (Array.isArray(liveFp.modelOptions)) {
      const liveMatch =
        typeof periodicCore?.findLiveSelectableOption === 'function'
          ? periodicCore.findLiveSelectableOption(liveFp.modelOptions, option)
          : liveFp.modelOptions.find(
              (o) =>
                o &&
                !isNonSel(o) &&
                ((o.modelId && option.modelId && o.modelId === option.modelId) ||
                  (o.value !== undefined && o.value !== 0 && o.value === option.value) ||
                  (o.label && option.label && o.label === option.label))
            ) || null;
      if (!liveMatch) {
        openPsDrawer?._agCsRefreshContent?.();
        return;
      }
      commitOpt = liveMatch;
    }
    try {
      liveFp.setSelectedModel(commitOpt);
    } catch {}
    closePeriodicSelector();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => scheduleSync());
    } else {
      scheduleSync();
    }
  }

  function commitOrchestratorPlanner(fiberProps, plannerOption) {
    if (openPsModelBtn && isModelButtonLocked(openPsModelBtn)) {
      closePeriodicSelector();
      return;
    }
    const liveFp = (openPsModelBtn ? getModelFiberProps(openPsModelBtn) : null) || fiberProps;
    if (
      !plannerOption ||
      !liveFp ||
      typeof liveFp.orchestratorPick?.select !== 'function' ||
      !Array.isArray(liveFp.orchestratorPlanners)
    ) {
      openPsDrawer?._agCsRefreshContent?.();
      return;
    }

    const livePlanner =
      typeof periodicCore?.findLiveSelectablePlanner === 'function'
        ? periodicCore.findLiveSelectablePlanner(liveFp.orchestratorPlanners, plannerOption)
        : null;
    if (!livePlanner) {
      openPsDrawer?._agCsRefreshContent?.();
      return;
    }

    const orchState = periodicCore.resolveOrchestratorState(
      liveFp.modelOptions,
      liveFp.selectedModel,
      runtime.lastStandardModelMeta?.effortId || ''
    );
    const targetOrchOpt =
      typeof periodicCore?.resolveOrchestratorOptionForPlanner === 'function'
        ? periodicCore.resolveOrchestratorOptionForPlanner(liveFp.modelOptions, liveFp.selectedModel, livePlanner)
        : orchState.matchingOrchestratorOption;

    const sameOption = (a, b) =>
      typeof periodicCore?.isSameOption === 'function'
        ? periodicCore.isSameOption(a, b)
        : Boolean(a && b && (a === b || (a.value !== undefined && a.value === b.value) || (a.modelId && a.modelId === b.modelId)));

    const needModeSwitch = Boolean(
      !orchState.isOrchestrator ||
        (targetOrchOpt && liveFp.selectedModel && !sameOption(targetOrchOpt, liveFp.selectedModel))
    );

    let liveOrchOpt = null;
    if (needModeSwitch) {
      if (typeof liveFp.setSelectedModel !== 'function' || !targetOrchOpt) {
        if (!orchState.isOrchestrator) {
          openPsDrawer?._agCsRefreshContent?.();
          return;
        }
      } else {
        liveOrchOpt = Array.isArray(liveFp.modelOptions)
          ? typeof periodicCore?.findLiveSelectableOption === 'function'
            ? periodicCore.findLiveSelectableOption(liveFp.modelOptions, targetOrchOpt)
            : targetOrchOpt
          : targetOrchOpt;
        if (!liveOrchOpt && !orchState.isOrchestrator) {
          openPsDrawer?._agCsRefreshContent?.();
          return;
        }
      }
    }

    let selectOk = false;
    try {
      liveFp.orchestratorPick.select(livePlanner.value);
      selectOk = true;
    } catch {}
    if (!selectOk) {
      openPsDrawer?._agCsRefreshContent?.();
      return;
    }

    rememberOrchestratorPlanner(livePlanner);
    if (needModeSwitch && liveOrchOpt && typeof liveFp.setSelectedModel === 'function') {
      if (!orchState.isOrchestrator && liveFp.selectedModel) {
        rememberStandardModel(liveFp.selectedModel);
      }
      try {
        liveFp.setSelectedModel(liveOrchOpt);
      } catch {}
    }

    closePeriodicSelector();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => scheduleSync());
    } else {
      scheduleSync();
    }
  }

  function findTargetComposerEditor(sourceCard) {
    const fromSource = sourceCard?.querySelector?.('[contenteditable="true"]');
    if (fromSource) return fromSource;
    const boxes = Array.from(document.querySelectorAll('[data-testid="agent-input-box"]'));
    for (const box of boxes) {
      if (box.closest && box.closest('[data-testid="subagent-tab-conversation"]')) continue;
      const ed = box.querySelector('[contenteditable="true"]');
      if (ed) return ed;
    }
    return document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]');
  }

  function insertTextIntoComposer(text, sourceCard) {
    if (!text) return false;
    const ed = findTargetComposerEditor(sourceCard);
    if (!ed) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          Promise.resolve(navigator.clipboard.writeText(text)).catch(() => {});
        }
      } catch {}
      return false;
    }

    if (typeof ed.focus === 'function') ed.focus();
    const existing = (ed.textContent || '').replace(/\u200b/g, '').trim();
    if (existing && existing.endsWith(text.trim())) return true;
    const payload = existing ? '\n\n' + text : text;

    try {
      if (typeof document.createRange === 'function' && typeof window.getSelection === 'function') {
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    } catch {}

    let inserted = false;
    if (
      typeof DataTransfer === 'function' &&
      typeof ClipboardEvent === 'function' &&
      typeof ed.dispatchEvent === 'function'
    ) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', payload);
        const beforeLen = (ed.textContent || '').length;
        const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        const dispatchOk = ed.dispatchEvent(pasteEv);
        const grew = (ed.textContent || '').length > beforeLen;
        if (!dispatchOk || pasteEv.defaultPrevented || grew) inserted = true;
      } catch {}
    }

    if (!inserted && typeof document.execCommand === 'function') {
      try {
        const beforeLen = (ed.textContent || '').length;
        const cmdOk = document.execCommand('insertText', false, payload);
        const grew = (ed.textContent || '').length > beforeLen;
        if (cmdOk || grew) inserted = true;
      } catch {}
    }

    if (!inserted && !ed.__lexicalEditor) {
      ed.textContent = existing ? existing + '\n\n' + text : text;
      inserted = true;
    }

    setTimeout(() => {
      if (!runtime.destroyed) {
        runtime.queueSmoothCaret(true, true);
        scheduleSync();
      }
    }, 40);

    return inserted;
  }

  function resolveQuotaBadgeText(baseName, ui) {
    if (typeof usageCore?.getActiveQuotaInfo !== 'function') return '';
    syncPassiveQuotaCache();
    if (!runtime.cachedQuotaData) return '';
    const q = usageCore.getActiveQuotaInfo(runtime.cachedQuotaData, baseName);
    if (!q || typeof q.effectiveRemainingPct !== 'number') return '';
    const label = ui.psQuotaLabel || 'Quota';
    const pct = Math.round(q.effectiveRemainingPct);
    const rst = fmtBucketReset(q.b5h || q.bWeek, getLang());
    return rst ? `${label}: ${pct}% · ${rst}` : `${label}: ${pct}%`;
  }

  function renderPeriodicPreviewBar(previewEl, tile, fiberProps, curEffortId, ui) {
    if (!previewEl) return;
    previewEl.textContent = '';
    if (!tile) {
      previewEl.classList.add('is-dormant');
      return;
    }
    if (tile.isLaunched) previewEl.classList.remove('is-dormant');
    else previewEl.classList.add('is-dormant');

    const row = createEl('div', 'ag-cs-ps-preview-row');
    const swatchCls = tile.isLaunched
      ? `ag-cs-ps-swatch is-launched ag-cs-ps-theme-${tile.theme || 'hydrogen'}`
      : 'ag-cs-ps-swatch is-dormant';
    const swatch = createEl('div', swatchCls);
    if (tile.num !== '' && tile.num !== undefined) {
      swatch.appendChild(createEl('span', 'ag-cs-ps-num', tile.num));
    }
    swatch.appendChild(createEl('span', 'ag-cs-ps-sym', tile.symbol));
    row.appendChild(swatch);

    const details = createEl('div', 'ag-cs-ps-preview-details');
    const head = createEl('div', 'ag-cs-ps-preview-head');
    const spec = tile.spec || null;
    const fam = tile.family || null;

    if (!tile.isLaunched) {
      head.appendChild(createEl('span', 'ag-cs-ps-preview-title', tile.name || tile.symbol));
      details.appendChild(head);
      row.appendChild(details);
      previewEl.appendChild(row);
      return;
    }

    const titleTxt = fam?.baseName || tile.disabledInfo?.baseName || spec?.title || `Gemini 4 ${tile.name}`;
    const slugTxt = fam?.modelIdBase || spec?.slug || tile.disabledInfo?.modelId || '';
    head.appendChild(createEl('span', 'ag-cs-ps-preview-title', titleTxt));
    if (slugTxt) head.appendChild(createEl('span', 'ag-cs-ps-preview-slug', slugTxt));
    if (tile.isNew) {
      head.appendChild(createEl('span', 'ag-cs-ps-badge is-new', 'New'));
    }
    if (tile.isSubscriptionLocked) {
      const lockBase = ui.psSubscriptionLocked || 'Unavailable on current plan';
      const lockTag = tile.disabledInfo?.tagTitle ? `${lockBase} · ${tile.disabledInfo.tagTitle}` : lockBase;
      head.appendChild(createEl('span', 'ag-cs-ps-badge is-locked', lockTag));
    } else if (tile.isPreviewOnly && !tile.isRetired) {
      let noteTxt = spec?.accessNote || ui.psPreviewOnly || 'Not available on current account';
      if (/^only available for cyber defenders$/i.test(noteTxt)) {
        const curLang = getLang();
        if (curLang === 'zh-CN') noteTxt = '仅限网络防御者';
        else if (curLang === 'zh-TW' || curLang === 'yue') noteTxt = '僅限網路防禦者';
        else if (curLang === 'ja') noteTxt = 'サイバー防御者限定';
      }
      head.appendChild(createEl('span', 'ag-cs-ps-badge is-preview', noteTxt));
    }
    details.appendChild(head);

    const descTxt = spec?.desc || fam?.tagDescription || tile.disabledInfo?.tagDescription || '';
    if (descTxt) {
      details.appendChild(createEl('p', 'ag-cs-ps-preview-desc', descTxt));
    }
    row.appendChild(details);
    previewEl.appendChild(row);

    const drawerBody = createEl('div', 'ag-cs-ps-drawer-body is-open');
    const drawerInner = createEl('div', 'ag-cs-ps-drawer-inner');

    const chipsRow = createEl('div', 'ag-cs-ps-chips-row');
    if (spec?.context) chipsRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', spec.context));
    if (spec?.pricing) chipsRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', spec.pricing));
    if (spec?.released) chipsRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', spec.released));
    if (tile.isRetired || spec?.deprecated) {
      const retiredChip = createEl('span', 'ag-cs-ps-meta-chip is-retired', 'Retired');
      if (spec?.retiredAt) retiredChip.title = `Retired ${spec.retiredAt}`;
      chipsRow.appendChild(retiredChip);
    }
    if (spec?.externalUrl && /^https:\/\//i.test(spec.externalUrl)) {
      const curLang = getLang();
      const linkLabel =
        curLang === 'zh-CN' ? '了解详情 ↗' : (curLang === 'zh-TW' || curLang === 'yue') ? '了解詳情 ↗' : curLang === 'ja' ? '詳細を見る ↗' : 'Learn more ↗';
      const linkChip = createEl('a', 'ag-cs-ps-meta-chip is-link', linkLabel);
      linkChip.href = spec.externalUrl;
      linkChip.target = '_blank';
      linkChip.rel = 'noopener noreferrer';
      linkChip.addEventListener('click', (ev) => ev.stopPropagation());
      chipsRow.appendChild(linkChip);
    }
    const quotaTxt = fam ? resolveQuotaBadgeText(fam.baseName, ui) : '';
    if (quotaTxt) chipsRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', quotaTxt));
    if (chipsRow.childElementCount > 0) drawerInner.appendChild(chipsRow);

    if ((fam && Array.isArray(fam.variants) && fam.variants.length > 0) || tile.orchestratorOption) {
      const effRow = createEl('div', 'ag-cs-ps-effort-row');
      if (fam && Array.isArray(fam.variants) && fam.variants.length > 0) {
        effRow.appendChild(createEl('span', 'ag-cs-ps-effort-lbl', `${ui.psEffortLabel || 'Effort'}:`));
        for (const v of fam.variants) {
          const isActive = fam.isSelected && !tile.isOrchestratorSelected && v.effortId === fam.selectedEffortId;
          const eb = createEl('button', `ag-cs-ps-effort-btn${isActive ? ' is-active' : ''}`, v.effortDisplay || v.label);
          eb.type = 'button';
          eb.addEventListener('click', (ev) => {
            ev.stopPropagation();
            rememberStandardModel(v.option);
            commitPeriodicModelOption(fiberProps, v.option);
          });
          effRow.appendChild(eb);
        }
      }
      if (tile.orchestratorOption) {
        const isOrchOn = Boolean(tile.isOrchestratorSelected);
        const curLang = getLang();
        const orchLabel = curLang === 'zh-CN' ? '编排模式' : (curLang === 'zh-TW' || curLang === 'yue') ? '編排模式' : 'Orchestrator';
        const orchBtn = createEl('button', `ag-cs-ps-orch-toggle${isOrchOn ? ' is-active' : ''}`);
        orchBtn.type = 'button';
        orchBtn.setAttribute('role', 'switch');
        orchBtn.setAttribute('aria-checked', isOrchOn ? 'true' : 'false');
        orchBtn.setAttribute('data-ag-no-i18n', '');
        orchBtn.innerHTML =
          ORCHESTRATOR_ICON_SVG +
          `<span class="ag-cs-ps-orch-label">${orchLabel}</span>` +
          '<span class="ag-cs-orch-dot" aria-hidden="true"></span>';
        orchBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (isOrchOn && fam) {
            const activePlanner =
              typeof periodicCore.resolveOrchestratorPlanner === 'function' && Array.isArray(fiberProps?.orchestratorPlanners)
                ? periodicCore.resolveOrchestratorPlanner(
                    fiberProps.orchestratorPlanners,
                    fiberProps.orchestratorPick,
                    fiberProps.orchestratorDefaultPlanner,
                    readOrchestratorPrefHint(fiberProps, openPsModelBtn)
                  )
                : null;
            const plannerEff = activePlanner ? periodicCore.parseOptionEffort(activePlanner.label || '').effortId : '';
            const preferred = periodicCore.pickPreferredVariant(
              fam,
              plannerEff || runtime.lastStandardModelMeta?.effortId || curEffortId
            );
            if (preferred?.option) {
              commitPeriodicModelOption(fiberProps, preferred.option);
            }
          } else {
            if (fiberProps?.selectedModel) rememberStandardModel(fiberProps.selectedModel);
            const desiredEffort = runtime.lastStandardModelMeta?.effortId || curEffortId || 'high';
            const preferredForTile = fam ? periodicCore.pickPreferredVariant(fam, desiredEffort)?.option : null;
            if (
              preferredForTile &&
              typeof fiberProps?.orchestratorPick?.select === 'function' &&
              typeof periodicCore.findMatchingOrchestratorPlanner === 'function' &&
              Array.isArray(fiberProps?.orchestratorPlanners)
            ) {
              const matchingPlanner = periodicCore.findMatchingOrchestratorPlanner(
                fiberProps.orchestratorPlanners,
                preferredForTile,
                desiredEffort
              );
              if (matchingPlanner && matchingPlanner.value !== undefined) {
                try {
                  rememberOrchestratorPlanner(matchingPlanner);
                  fiberProps.orchestratorPick.select(matchingPlanner.value);
                } catch {}
              }
            }
            commitPeriodicModelOption(fiberProps, tile.orchestratorOption);
          }
        });
        effRow.appendChild(orchBtn);
      }
      drawerInner.appendChild(effRow);
    }

    drawerBody.appendChild(drawerInner);
    previewEl.appendChild(drawerBody);
  }

  function renderOrchestratorTabContent(contentEl, orchModel, fiberProps, curEffortId, ui) {
    const query = psQuery.trim();
    const plannerList = periodicCore.filterModelFamilies(orchModel.plannerFamilies || [], 'all', psQuery);
    const lockedPlanners = periodicCore.filterModelFamilies(orchModel.lockedPlannerFamilies || [], 'all', psQuery);
    const executorList = periodicCore.filterModelFamilies(orchModel.executorFamilies || [], 'all', psQuery);

    if (query && plannerList.length === 0 && lockedPlanners.length === 0 && executorList.length === 0) {
      contentEl.appendChild(createEl('div', 'ag-cs-ps-empty', ui.psNoResults || 'No matching models'));
      return;
    }

    const panel = createEl('div', 'ag-cs-ps-orch-panel');
    panel.setAttribute('data-ps-orch-enhanced', '1');

    if (!query) {
      const statusEl = createEl('div', `ag-cs-ps-orch-status${orchModel.isOrchestratorActive ? ' is-active' : ''}`);
      statusEl.setAttribute('data-ps-orch-active', orchModel.isOrchestratorActive ? '1' : '0');

      const main = createEl('div', 'ag-cs-ps-orch-status-main');
      const icoWrap = createEl('span', 'ag-cs-ps-orch-status-ico');
      icoWrap.innerHTML = ORCHESTRATOR_ICON_SVG;
      main.appendChild(icoWrap);

      const textWrap = createEl('div', 'ag-cs-ps-orch-status-text');
      const titleRow = createEl('div', 'ag-cs-ps-orch-status-title-row');
      titleRow.appendChild(
        createEl(
          'span',
          'ag-cs-ps-orch-status-title',
          orchModel.isOrchestratorActive
            ? ui.psOrchActive || 'Orchestrator active'
            : ui.psOrchInactive || 'Orchestrator inactive'
        )
      );
      if (orchModel.isOrchestratorActive && orchModel.activePlanner?.label) {
        titleRow.appendChild(createEl('span', 'ag-cs-ps-badge is-active-orch', orchModel.activePlanner.label));
      }
      textWrap.appendChild(titleRow);
      textWrap.appendChild(
        createEl(
          'div',
          'ag-cs-ps-orch-status-sub',
          orchModel.isOrchestratorActive
            ? ui.psOrchActiveSub || 'Planner coordinates tasks across the executor pool below'
            : ui.psOrchInactiveSub || 'Select a planner below to switch into Orchestrator mode'
        )
      );
      main.appendChild(textWrap);
      statusEl.appendChild(main);

      if (orchModel.isOrchestratorActive) {
        const togglePreview = periodicCore.computeOrchestratorToggleTarget(
          fiberProps?.modelOptions,
          fiberProps?.selectedModel,
          runtime.lastStandardModelMeta?.effortId || curEffortId,
          runtime.lastStandardModelMeta,
          orchModel.activePlanner
        );
        if (togglePreview?.available && !togglePreview.nextOrchestrator && togglePreview.targetOption) {
          const exitBtn = createEl('button', 'ag-cs-ps-orch-mode-btn', ui.psOrchExitBtn || 'Exit');
          exitBtn.type = 'button';
          exitBtn.setAttribute('data-ps-orch-action', 'exit');
          exitBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const liveFp = (openPsModelBtn ? getModelFiberProps(openPsModelBtn) : null) || fiberProps;
            if (!liveFp) return;
            const livePlanner =
              typeof periodicCore.resolveOrchestratorPlanner === 'function' && Array.isArray(liveFp.orchestratorPlanners)
                ? periodicCore.resolveOrchestratorPlanner(
                    liveFp.orchestratorPlanners,
                    liveFp.orchestratorPick,
                    liveFp.orchestratorDefaultPlanner,
                    readOrchestratorPrefHint(liveFp, openPsModelBtn)
                  )
                : null;
            const liveToggle = periodicCore.computeOrchestratorToggleTarget(
              liveFp.modelOptions,
              liveFp.selectedModel,
              runtime.lastStandardModelMeta?.effortId || curEffortId,
              runtime.lastStandardModelMeta,
              livePlanner
            );
            if (liveToggle?.available && !liveToggle.nextOrchestrator && liveToggle.targetOption) {
              commitPeriodicModelOption(liveFp, liveToggle.targetOption);
            } else {
              openPsDrawer?._agCsRefreshContent?.();
            }
          });
          statusEl.appendChild(exitBtn);
        }
      } else if (orchModel.canEnterOrchestrator) {
        const enableBtn = createEl('button', 'ag-cs-ps-orch-mode-btn is-primary', ui.psOrchEnableBtn || 'Enable');
        enableBtn.type = 'button';
        enableBtn.setAttribute('data-ps-orch-action', 'enable');
        enableBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const liveFp = (openPsModelBtn ? getModelFiberProps(openPsModelBtn) : null) || fiberProps;
          if (!liveFp) return;
          const livePlanner =
            typeof periodicCore.resolveOrchestratorPlanner === 'function' && Array.isArray(liveFp.orchestratorPlanners)
              ? periodicCore.resolveOrchestratorPlanner(
                  liveFp.orchestratorPlanners,
                  liveFp.orchestratorPick,
                  liveFp.orchestratorDefaultPlanner,
                  readOrchestratorPrefHint(liveFp, null)
                )
              : null;
          if (livePlanner && typeof periodicCore.findLiveSelectablePlanner === 'function' && periodicCore.findLiveSelectablePlanner(liveFp.orchestratorPlanners, livePlanner)) {
            commitOrchestratorPlanner(liveFp, livePlanner);
            return;
          }
          const liveState = periodicCore.resolveOrchestratorState(liveFp.modelOptions, liveFp.selectedModel);
          if (liveState?.matchingOrchestratorOption) {
            if (liveFp.selectedModel) rememberStandardModel(liveFp.selectedModel);
            commitPeriodicModelOption(liveFp, liveState.matchingOrchestratorOption);
          } else {
            openPsDrawer?._agCsRefreshContent?.();
          }
        });
        statusEl.appendChild(enableBtn);
      }

      panel.appendChild(statusEl);
    }

    if (plannerList.length > 0 || lockedPlanners.length > 0) {
      const plannerSec = createEl('div', 'ag-cs-ps-orch-section');
      plannerSec.setAttribute('data-ps-orch-section', 'planners');
      const secHdr = createEl('div', 'ag-cs-ps-orch-sec-hdr');
      secHdr.appendChild(createEl('span', 'ag-cs-ps-orch-sec-title', ui.psOrchPlannersTitle || 'Planner models'));
      secHdr.appendChild(createEl('span', 'ag-cs-ps-orch-sec-meta', ui.psOrchPlannersMeta || 'Selectable for this chat'));
      plannerSec.appendChild(secHdr);

      const listEl = createEl('div', 'ag-cs-ps-list');
      const preferredPlannerEffort =
        (orchModel.activePlanner && periodicCore.parseOptionEffort(orchModel.activePlanner.label || '').effortId) ||
        runtime.lastStandardModelMeta?.effortId ||
        curEffortId ||
        'high';

      for (const fam of plannerList) {
        const isCardActive = Boolean(orchModel.isOrchestratorActive && fam.isSelected);
        const card = createEl('div', `ag-cs-ps-list-card${isCardActive ? ' is-selected' : ''}`);
        card.setAttribute('data-ps-family', fam.id);
        card.setAttribute('data-ps-planner-family', fam.id);

        const top = createEl('div', 'ag-cs-ps-list-top');
        const titleWrap = createEl('div', 'ag-cs-ps-list-title-wrap');
        titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-title', fam.baseName));
        if (fam.modelIdBase) {
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-slug', fam.modelIdBase));
        }
        if (isCardActive) {
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-badge is-active-orch', ui.psOrchCurrentBadge || 'Active'));
        } else if (fam.isDefault) {
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-badge', ui.psOrchDefaultBadge || 'Default'));
        } else if (!orchModel.isOrchestratorActive && fam.isSelected && !orchModel.isUsingDefaultPlanner) {
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-badge', ui.psOrchStandbyBadge || 'Selected'));
        }
        if (fam.tagTitle) {
          const badgeCls = fam.tagTitle.toLowerCase() === 'new' ? 'ag-cs-ps-badge is-new' : 'ag-cs-ps-badge';
          titleWrap.appendChild(createEl('span', badgeCls, fam.tagTitle));
        }
        top.appendChild(titleWrap);
        card.appendChild(top);

        const desc = fam.spec?.desc || fam.tagDescription || '';
        if (desc) {
          card.appendChild(createEl('p', 'ag-cs-ps-preview-desc', desc));
        }

        const metaRow = createEl('div', 'ag-cs-ps-chips-row');
        metaRow.style.paddingTop = '0';
        if (fam.spec?.context) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', fam.spec.context));
        if (fam.spec?.pricing) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', fam.spec.pricing));
        const quotaTxt = resolveQuotaBadgeText(fam.baseName, ui);
        if (quotaTxt) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', quotaTxt));
        if (metaRow.childElementCount > 0) card.appendChild(metaRow);

        if (fam.variants.length > 0) {
          const effRow = createEl('div', 'ag-cs-ps-effort-row');
          for (const v of fam.variants) {
            const isEffortActive = Boolean(orchModel.isOrchestratorActive && v.isActive);
            const isEffortStandby = Boolean(!orchModel.isOrchestratorActive && v.isActive);
            const cls = `ag-cs-ps-effort-btn${isEffortActive ? ' is-active' : isEffortStandby ? ' is-standby' : ''}`;
            const eb = createEl('button', cls, v.effortDisplay || v.label);
            eb.type = 'button';
            if (v.value !== undefined && v.value !== null) {
              eb.setAttribute('data-ps-planner-value', String(v.value));
            }
            eb.addEventListener('click', (ev) => {
              ev.stopPropagation();
              commitOrchestratorPlanner(fiberProps, v.option);
            });
            effRow.appendChild(eb);
          }
          card.appendChild(effRow);
        }

        card.addEventListener('click', () => {
          const preferred = periodicCore.pickPreferredVariant(fam, preferredPlannerEffort);
          if (preferred?.option) {
            commitOrchestratorPlanner(fiberProps, preferred.option);
          }
        });
        listEl.appendChild(card);
      }

      if (lockedPlanners.length > 0) {
        const commonDesc =
          lockedPlanners[0]?.tagDescription && lockedPlanners.every((f) => f.tagDescription === lockedPlanners[0].tagDescription)
            ? lockedPlanners[0].tagDescription
            : '';
        listEl.appendChild(
          createEl('div', 'ag-cs-ps-list-section-hdr', commonDesc || ui.psSubscriptionLocked || 'Unavailable on current plan')
        );
        for (const fam of lockedPlanners) {
          const card = createEl('div', 'ag-cs-ps-list-card is-locked');
          card.setAttribute('data-ps-family', fam.id);
          card.setAttribute('data-ps-planner-family', fam.id);
          card.setAttribute('data-ps-locked', '1');
          card.setAttribute('aria-disabled', 'true');

          const top = createEl('div', 'ag-cs-ps-list-top');
          const titleWrap = createEl('div', 'ag-cs-ps-list-title-wrap');
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-title', fam.baseName));
          if (fam.modelIdBase) {
            titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-slug', fam.modelIdBase));
          }
          const lockLabel = fam.tagTitle || ui.psSubscriptionLocked || 'Unavailable on current plan';
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-badge is-locked', lockLabel));
          top.appendChild(titleWrap);
          card.appendChild(top);

          const desc = (!commonDesc && fam.tagDescription) || fam.spec?.desc || '';
          if (desc) {
            card.appendChild(createEl('p', 'ag-cs-ps-preview-desc', desc));
          }
          listEl.appendChild(card);
        }
      }

      plannerSec.appendChild(listEl);
      panel.appendChild(plannerSec);
    }

    if (executorList.length > 0) {
      const execSec = createEl('div', 'ag-cs-ps-orch-section is-readonly');
      execSec.setAttribute('data-ps-orch-section', 'executors');
      execSec.setAttribute('data-ps-readonly', '1');

      const visibleExecCount = executorList.reduce(
        (sum, fam) => sum + (Array.isArray(fam.variants) ? fam.variants.length : 0),
        0
      );
      const secHdr = createEl('div', 'ag-cs-ps-orch-sec-hdr');
      secHdr.appendChild(
        createEl(
          'span',
          'ag-cs-ps-orch-sec-title',
          `${ui.psOrchExecutorsTitle || 'Executor pool'} (${visibleExecCount})`
        )
      );
      secHdr.appendChild(createEl('span', 'ag-cs-ps-badge', ui.psOrchReadonlyBadge || 'Read-only'));
      execSec.appendChild(secHdr);

      const gridEl = createEl('div', 'ag-cs-ps-orch-exec-grid');
      for (const fam of executorList) {
        const item = createEl('div', 'ag-cs-ps-orch-exec-item');
        item.setAttribute('data-ps-exec-family', fam.id);

        const head = createEl('div', 'ag-cs-ps-orch-exec-head');
        head.appendChild(createEl('span', 'ag-cs-ps-orch-exec-name', fam.baseName));
        if (fam.tagTitle && fam.tagTitle.toLowerCase() === 'new') {
          head.appendChild(createEl('span', 'ag-cs-ps-badge is-new', fam.tagTitle));
        }
        item.appendChild(head);

        if (Array.isArray(fam.variants) && fam.variants.length > 0) {
          const tiers = createEl('div', 'ag-cs-ps-orch-exec-tiers');
          for (const v of fam.variants) {
            tiers.appendChild(createEl('span', 'ag-cs-ps-orch-exec-tier', v.effortDisplay || v.label));
          }
          item.appendChild(tiers);
        }
        gridEl.appendChild(item);
      }
      execSec.appendChild(gridEl);

      const hint = createEl('div', 'ag-cs-ps-orch-settings-hint');
      hint.setAttribute('data-ps-orch-settings-hint', '1');
      hint.appendChild(
        createEl(
          'span',
          'ag-cs-ps-orch-settings-hint-text',
          ui.psOrchExecutorsSettingsHint || 'Managed as read-only by the host. Adjust in Antigravity Settings.'
        )
      );
      const settingsBtn = createEl(
        'button',
        'ag-cs-ps-orch-settings-link',
        ui.psOrchOpenExecutorSettings || 'Open Settings ↗'
      );
      settingsBtn.type = 'button';
      settingsBtn.setAttribute('data-ps-open-setting', NATIVE_EXECUTOR_SETTING_ID);
      settingsBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const anchor = openPsModelBtn || openPsTrigger;
        closePeriodicSelector();
        openHostNativeSetting(NATIVE_EXECUTOR_SETTING_ID, NATIVE_EXECUTOR_SETTING_SCREEN, anchor);
      });
      hint.appendChild(settingsBtn);
      execSec.appendChild(hint);

      panel.appendChild(execSec);
    }

    contentEl.appendChild(panel);
  }

  const NATIVE_EXECUTOR_SETTING_ID = 'orchestratorExecutorModel';
  const NATIVE_EXECUTOR_SETTING_SCREEN = 'Models';
  const SAFE_SETTING_URL_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'vscode-file:']);

  function extractStepOpenSetting(candidate) {
    if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) return null;
    try {
      const sh = candidate.stepHandler;
      if (sh && (typeof sh === 'object' || typeof sh === 'function') && typeof sh.openSetting === 'function') {
        return { handler: sh, openSetting: sh.openSetting };
      }
    } catch {}
    return null;
  }

  function findHostStepOpenSetting(anchorEl) {
    const direct = extractStepOpenSetting(window);
    if (direct) return direct;

    const checkFiber = (fiber) => {
      if (!fiber || typeof fiber !== 'object') return null;
      const p = fiber.memoizedProps;
      let found = extractStepOpenSetting(p) || extractStepOpenSetting(p?.value);
      if (found) return found;
      let dep = fiber.dependencies?.firstContext;
      let depGuard = 0;
      while (dep && depGuard < 24) {
        found = extractStepOpenSetting(dep.memoizedValue) || extractStepOpenSetting(dep.context?._currentValue);
        if (found) return found;
        dep = dep.next;
        depGuard += 1;
      }
      return null;
    };

    if (anchorEl && typeof anchorEl === 'object') {
      const fk = Object.keys(anchorEl).find((k) => k.startsWith('__reactFiber$'));
      let cur = fk ? anchorEl[fk] : null;
      let hops = 0;
      while (cur && hops < 80) {
        const found = checkFiber(cur);
        if (found) return found;
        cur = cur.return;
        hops += 1;
      }
    }

    const root = document.getElementById?.('root') || document.body;
    if (!root || typeof root !== 'object') return null;
    const rfk = Object.keys(root).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
    if (!rfk || !root[rfk]) return null;
    const seen = new Set();
    const queue = [root[rfk]];
    let head = 0;
    while (head < queue.length && seen.size < 8000) {
      const f = queue[head++];
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const found = checkFiber(f);
      if (found) return found;
      if (f.child) queue.push(f.child);
      if (f.sibling) queue.push(f.sibling);
    }
    return null;
  }

  function openHostNativeSetting(settingId, fallbackScreen, anchorEl) {
    const id = String(settingId || '').trim();
    if (id !== NATIVE_EXECUTOR_SETTING_ID) return false;
    if (typeof runtime.openNativeSetting === 'function') {
      try {
        const delegated = runtime.openNativeSetting(id);
        if (delegated) return true;
      } catch {}
    }
    const target = findHostStepOpenSetting(anchorEl);
    if (target) {
      try {
        const ret = target.openSetting.call(target.handler, { settingId: id });
        if (ret && typeof ret.catch === 'function') ret.catch(() => {});
        return true;
      } catch {}
    }
    try {
      const href = String(window.location?.href || '').trim();
      if (!href) return false;
      const parsed = new URL(href);
      if (!SAFE_SETTING_URL_PROTOCOLS.has(String(parsed.protocol || '').toLowerCase())) return false;
      parsed.searchParams.set('settingsOpen', 'true');
      parsed.searchParams.set('settingsScreen', String(fallbackScreen || NATIVE_EXECUTOR_SETTING_SCREEN));
      parsed.searchParams.set('settingsSection', id);
      if (typeof window.history?.pushState === 'function') {
        window.history.pushState(null, '', parsed.toString());
        if (typeof window.dispatchEvent === 'function' && typeof PopStateEvent === 'function') {
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        return true;
      }
      if (typeof window.location?.assign === 'function') {
        window.location.assign(parsed.toString());
        return true;
      }
    } catch {}
    return false;
  }

  function renderPeriodicContentArea(contentEl, grouped, fiberProps, curEffortId, ui) {
    if (!contentEl) return;
    contentEl.textContent = '';

    const showPeriodic = psTab === 'periodic' && !psQuery.trim();
    if (showPeriodic) {
      const stage = createEl('div', 'ag-cs-ps-stage');
      const grid = createEl('div', 'ag-cs-ps-grid');

      const saddle = createEl('div', 'ag-cs-ps-saddle');
      saddle.appendChild(createEl('div', 'ag-cs-ps-eyebrow', 'THE PERIODIC TABLE OF'));
      const h2 = createEl('h2', 'ag-cs-ps-board-title', 'Gemini 4');
      saddle.appendChild(h2);

      const legend = createEl('div', 'ag-cs-ps-legend');
      const countVal = Math.max(1, grouped.releasedCount || 4);
      const roller = createEl('span', 'ag-cs-ps-roller');
      const track = createEl('span', 'ag-cs-ps-roller-track');
      track.style.setProperty('--roll-steps', String(countVal - 1));
      for (let d = 1; d <= countVal; d++) {
        track.appendChild(createEl('span', '', String(d)));
      }
      roller.appendChild(track);
      legend.appendChild(roller);
      legend.appendChild(createEl('span', '', ui.psReleased || 'released'));
      saddle.appendChild(legend);
      grid.appendChild(saddle);

      const previewEl = createEl('div', 'ag-cs-ps-preview');

      const defaultTile =
        (psPinnedSymbol && grouped.tiles.find((t) => t.symbol === psPinnedSymbol && t.isLaunched)) ||
        grouped.tiles.find((t) => t.isSelected) ||
        grouped.tiles.find((t) => t.symbol === 'He' && t.isLaunched && !t.isRetired) ||
        grouped.tiles.find((t) => t.symbol === 'Ne' && t.isLaunched && !t.isRetired) ||
        grouped.tiles.find((t) => t.isLaunched && !t.isRetired) ||
        grouped.tiles.find((t) => t.isLaunched) ||
        null;

      const tileCellsBySymbol = new Map();
      const syncPinnedTileVisuals = () => {
        for (const [sym, el] of tileCellsBySymbol.entries()) {
          if (psPinnedSymbol && sym === psPinnedSymbol) el.classList.add('is-pinned');
          else el.classList.remove('is-pinned');
        }
      };

      for (const tile of grouped.tiles) {
        const cls = ['ag-cs-ps-tile'];
        if (tile.isLaunched) {
          cls.push('is-launched', `ag-cs-ps-theme-${tile.theme || 'hydrogen'}`);
          if (tile.isHero) cls.push('is-neon');
          if (tile.isSelected) cls.push('is-selected');
          if (psPinnedSymbol && psPinnedSymbol === tile.symbol) cls.push('is-pinned');
          if (tile.isRetired) cls.push('is-retired');
          else if (tile.isPreviewOnly) cls.push('is-preview-only');
        } else {
          cls.push('is-dormant');
          if (tile.faded) cls.push('is-faded-row');
          if (tile.isRange) cls.push('is-range-placeholder');
        }

        const cell = document.createElement(tile.isLaunched ? 'button' : 'div');
        cell.className = cls.join(' ');
        cell.style.gridColumn = String(tile.col);
        cell.style.gridRow = String(tile.row);

        if (tile.isLaunched) {
          cell.type = 'button';
          cell.setAttribute('data-ps-symbol', tile.symbol);
          tileCellsBySymbol.set(tile.symbol, cell);
          if (tile.num !== '' && tile.num !== undefined) {
            cell.setAttribute('data-atomic-number', String(tile.num));
          }
          cell.setAttribute('aria-pressed', tile.isSelected ? 'true' : 'false');
          const titleLabel = tile.family?.baseName || tile.spec?.title || tile.name;
          cell.setAttribute('aria-label', `${tile.name}, element ${tile.num} — ${titleLabel}`);
        }

        if (tile.isHero && tile.isLaunched) {
          const flipper = createEl('span', 'ag-cs-ps-card-flipper');
          const front = createEl('span', 'ag-cs-ps-card-face ag-cs-ps-card-face--front');
          front.appendChild(createEl('span', 'ag-cs-ps-num', tile.num));
          front.appendChild(createEl('span', 'ag-cs-ps-sym', tile.symbol));
          const back = createEl('span', `ag-cs-ps-card-face ag-cs-ps-card-face--back ag-cs-ps-theme-${tile.theme || 'neon'}`);
          back.appendChild(createEl('span', 'ag-cs-ps-num', tile.num));
          if (tile.isNew) back.appendChild(createEl('span', 'ag-cs-ps-pip'));
          back.appendChild(createEl('span', 'ag-cs-ps-sym', tile.symbol));
          flipper.appendChild(front);
          flipper.appendChild(back);
          cell.appendChild(flipper);
        } else {
          if (tile.num !== '' && tile.num !== undefined) {
            cell.appendChild(createEl('span', 'ag-cs-ps-num', tile.num));
          }
          if (tile.isNew && tile.isLaunched) {
            cell.appendChild(createEl('span', 'ag-cs-ps-pip'));
          }
          cell.appendChild(createEl('span', 'ag-cs-ps-sym', tile.symbol));
        }

        if (!tile.isRange) {
          cell.addEventListener('mouseenter', () => {
            // When an element is pinned for effort selection, moving cursor down across dormant tiles
            // toward the bottom effort buttons must not wipe out the pinned element's preview bar.
            if (psPinnedSymbol && !tile.isLaunched) return;
            renderPeriodicPreviewBar(previewEl, tile, fiberProps, curEffortId, ui);
          });
        }
        if (tile.isLaunched) {
          cell.addEventListener('focus', () => {
            renderPeriodicPreviewBar(previewEl, tile, fiberProps, curEffortId, ui);
          });
          cell.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (tile.isAvailableInHost && tile.family) {
              const variants = Array.isArray(tile.family.variants) ? tile.family.variants : [];
              // First click on a multi-effort element pins it so the user can choose an effort tier
              // without closing the drawer; clicking the already-pinned element (or a single-variant
              // element) commits immediately.
              if (variants.length > 1 && psPinnedSymbol !== tile.symbol) {
                psPinnedSymbol = tile.symbol;
                syncPinnedTileVisuals();
                renderPeriodicPreviewBar(previewEl, tile, fiberProps, curEffortId, ui);
                return;
              }
              const preferred = periodicCore.pickPreferredVariant(tile.family, curEffortId);
              if (preferred?.option) {
                commitPeriodicModelOption(fiberProps, preferred.option);
                return;
              }
            }
            psPinnedSymbol = tile.symbol;
            syncPinnedTileVisuals();
            renderPeriodicPreviewBar(previewEl, tile, fiberProps, curEffortId, ui);
          });
          cell.addEventListener('dblclick', (ev) => {
            ev.stopPropagation();
            if (tile.isAvailableInHost && tile.family) {
              const preferred = periodicCore.pickPreferredVariant(tile.family, curEffortId);
              if (preferred?.option) {
                commitPeriodicModelOption(fiberProps, preferred.option);
              }
            }
          });
        }
        grid.appendChild(cell);
      }

      grid.addEventListener('mouseleave', () => {
        const fallbackTile =
          (psPinnedSymbol && grouped.tiles.find((t) => t.symbol === psPinnedSymbol && t.isLaunched)) ||
          defaultTile;
        renderPeriodicPreviewBar(previewEl, fallbackTile, fiberProps, curEffortId, ui);
      });

      stage.appendChild(grid);
      contentEl.appendChild(stage);
      renderPeriodicPreviewBar(previewEl, defaultTile, fiberProps, curEffortId, ui);
      contentEl.appendChild(previewEl);
      return;
    }

    const effectiveTab = psTab === 'periodic' ? 'all' : psTab;
    if (effectiveTab === 'orchestrator' && typeof periodicCore?.resolveOrchestratorTabModel === 'function') {
      const orchStatePreview =
        typeof periodicCore.resolveOrchestratorState === 'function'
          ? periodicCore.resolveOrchestratorState(fiberProps?.modelOptions, fiberProps?.selectedModel)
          : null;
      const orchPrefHint = readOrchestratorPrefHint(
        fiberProps,
        orchStatePreview?.isOrchestrator ? openPsModelBtn : null
      );
      const orchModel = periodicCore.resolveOrchestratorTabModel(fiberProps, orchPrefHint);
      if (orchModel && orchModel.enhanced) {
        renderOrchestratorTabContent(contentEl, orchModel, fiberProps, curEffortId, ui);
        return;
      }
    }
    const list = periodicCore.filterModelFamilies(grouped.families, effectiveTab, psQuery);
    const lockedList = periodicCore.filterModelFamilies(grouped.lockedFamilies || [], effectiveTab, psQuery);
    if (list.length === 0 && lockedList.length === 0) {
      contentEl.appendChild(createEl('div', 'ag-cs-ps-empty', ui.psNoResults || 'No matching models'));
      return;
    }

    const listEl = createEl('div', 'ag-cs-ps-list');
    for (const fam of list) {
      const card = createEl('div', `ag-cs-ps-list-card${fam.isSelected ? ' is-selected' : ''}`);
      card.setAttribute('data-ps-family', fam.id);

      const top = createEl('div', 'ag-cs-ps-list-top');
      const titleWrap = createEl('div', 'ag-cs-ps-list-title-wrap');
      titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-title', fam.baseName));
      if (fam.modelIdBase) {
        titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-slug', fam.modelIdBase));
      }
      if (fam.tagTitle) {
        const badgeCls = fam.tagTitle.toLowerCase() === 'new' ? 'ag-cs-ps-badge is-new' : 'ag-cs-ps-badge';
        titleWrap.appendChild(createEl('span', badgeCls, fam.tagTitle));
      }
      top.appendChild(titleWrap);
      card.appendChild(top);

      const desc = fam.spec?.desc || fam.tagDescription || '';
      if (desc) {
        card.appendChild(createEl('p', 'ag-cs-ps-preview-desc', desc));
      }

      const metaRow = createEl('div', 'ag-cs-ps-chips-row');
      metaRow.style.paddingTop = '0';
      if (fam.spec?.context) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', fam.spec.context));
      if (fam.spec?.pricing) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', fam.spec.pricing));
      const quotaTxt = resolveQuotaBadgeText(fam.baseName, ui);
      if (quotaTxt) metaRow.appendChild(createEl('span', 'ag-cs-ps-meta-chip', quotaTxt));
      if (metaRow.childElementCount > 0) card.appendChild(metaRow);

      if (fam.variants.length > 0) {
        const effRow = createEl('div', 'ag-cs-ps-effort-row');
        for (const v of fam.variants) {
          const isActive = fam.isSelected && v.effortId === fam.selectedEffortId;
          const eb = createEl('button', `ag-cs-ps-effort-btn${isActive ? ' is-active' : ''}`, v.effortDisplay || v.label);
          eb.type = 'button';
          eb.addEventListener('click', (ev) => {
            ev.stopPropagation();
            commitPeriodicModelOption(fiberProps, v.option);
          });
          effRow.appendChild(eb);
        }
        card.appendChild(effRow);
      }

      card.addEventListener('click', () => {
        const preferred = periodicCore.pickPreferredVariant(fam, curEffortId);
        if (preferred?.option) {
          commitPeriodicModelOption(fiberProps, preferred.option);
        }
      });
      listEl.appendChild(card);
    }

    if (lockedList.length > 0) {
      const commonDesc = lockedList[0]?.tagDescription && lockedList.every((f) => f.tagDescription === lockedList[0].tagDescription)
        ? lockedList[0].tagDescription
        : '';
      listEl.appendChild(
        createEl('div', 'ag-cs-ps-list-section-hdr', commonDesc || ui.psSubscriptionLocked || 'Unavailable on current plan')
      );
      for (const fam of lockedList) {
        const card = createEl('div', 'ag-cs-ps-list-card is-locked');
        card.setAttribute('data-ps-family', fam.id);
        card.setAttribute('data-ps-locked', '1');
        card.setAttribute('aria-disabled', 'true');

        const top = createEl('div', 'ag-cs-ps-list-top');
        const titleWrap = createEl('div', 'ag-cs-ps-list-title-wrap');
        titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-title', fam.baseName));
        if (fam.modelIdBase) {
          titleWrap.appendChild(createEl('span', 'ag-cs-ps-preview-slug', fam.modelIdBase));
        }
        const lockLabel = fam.tagTitle || ui.psSubscriptionLocked || 'Unavailable on current plan';
        titleWrap.appendChild(createEl('span', 'ag-cs-ps-badge is-locked', lockLabel));
        top.appendChild(titleWrap);
        card.appendChild(top);

        const desc = (!commonDesc && fam.tagDescription) || fam.spec?.desc || '';
        if (desc) {
          card.appendChild(createEl('p', 'ag-cs-ps-preview-desc', desc));
        }
        listEl.appendChild(card);
      }
    }
    contentEl.appendChild(listEl);
  }

  function renderPeriodicDrawerShell(drawer) {
    if (!drawer || !periodicCore) return;
    drawer.textContent = '';

    const initialLive = resolvePeriodicLiveState(openPsModelBtn);
    const { grouped, ui } = initialLive;

    const header = createEl('div', 'ag-cs-ps-header');
    header.appendChild(createEl('span', 'ag-cs-ps-title', ui.psTitle || 'Model selection'));
    const actions = createEl('div', 'ag-cs-ps-header-actions');
    const syncBtn = createEl('button', 'ag-cs-ps-sync-btn');
    syncBtn.type = 'button';
    const syncTip =
      ui.psSyncTooltip ||
      'Sync latest elements, colors, and pricing from Google AI Studio';
    syncBtn.setAttribute('title', syncTip);
    syncBtn.setAttribute('aria-label', syncTip);
    syncBtn.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.88L2.5 10.3M2.5 13.5v-3.2h3.2"/>' +
      '<path d="M2.5 8a5.5 5.5 0 0 1 9.4-3.88L13.5 5.7M13.5 2.5v3.2h-3.2"/>' +
      '</svg>';
    const syncLblText =
      runtime.psSyncState.status === 'syncing'
        ? ui.psSyncing || 'Syncing…'
        : runtime.psSyncState.status === 'synced' || runtime.psSyncState.status === 'fallback'
        ? runtime.psSyncState.label
        : ui.psSyncBtn || 'Sync AI Studio';
    if (runtime.psSyncState.status === 'syncing') {
      syncBtn.classList.add('is-syncing');
      syncBtn.disabled = true;
    } else if (runtime.psSyncState.status === 'synced') {
      syncBtn.classList.add('is-synced');
    } else if (runtime.psSyncState.status === 'fallback') {
      syncBtn.classList.add('is-fallback');
    }
    syncBtn.appendChild(createEl('span', 'ag-cs-ps-sync-lbl', syncLblText));
    syncBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const sourceCard = (openPsTrigger || openPsModelBtn)?.closest?.('.surface-composer-card') || null;
      const runPromptFallback = () => {
        const prompt =
          typeof periodicCore.buildPeriodicSyncPrompt === 'function'
            ? periodicCore.buildPeriodicSyncPrompt(getLang())
            : '';
        closePeriodicSelector();
        if (prompt) insertTextIntoComposer(prompt, sourceCard);
      };
      if (runtime.psSyncState.status === 'fallback') {
        if (runtime.psSyncState.timer) clearTimeout(runtime.psSyncState.timer);
        runtime.psSyncState = { status: 'idle', label: '', timer: null, reqId: '' };
        runPromptFallback();
        return;
      }
      const bindingName = runtime.cfg && runtime.cfg.binding ? String(runtime.cfg.binding) : '';
      const bindingFn = bindingName && typeof window[bindingName] === 'function' ? window[bindingName] : null;
      if (!bindingFn) {
        runPromptFallback();
        return;
      }
      if (runtime.psSyncState.timer) clearTimeout(runtime.psSyncState.timer);
      const reqId = `ps-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      runtime.psSyncState = { status: 'syncing', label: ui.psSyncing || 'Syncing…', timer: null, reqId };
      runtime.psSyncState.timer = setTimeout(() => {
        if (runtime.psSyncState.reqId === reqId && runtime.psSyncState.status === 'syncing') {
          window.__agCsOnPeriodicSyncResult?.({ requestId: reqId, ok: false, error: 'timeout' });
        }
      }, 30000);
      refreshOpenPeriodicSelector();
      try {
        bindingFn(JSON.stringify({ action: 'syncPeriodicElements', requestId: reqId }));
      } catch {
        window.__agCsOnPeriodicSyncResult?.({ requestId: reqId, ok: false, error: 'binding_error' });
      }
    });
    const closeBtn = createEl('button', 'ag-cs-ps-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => closePeriodicSelector());
    actions.appendChild(syncBtn);
    actions.appendChild(closeBtn);
    header.appendChild(actions);
    drawer.appendChild(header);

    const body = createEl('div', 'ag-cs-ps-body');

    const searchWrap = createEl('div', 'ag-cs-ps-search-wrap');
    const searchIcon = document.createElement('span');
    searchIcon.className = 'ag-cs-ps-search-icon';
    searchIcon.innerHTML =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" width="15" height="15" aria-hidden="true">' +
      '<circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4" stroke-linecap="round"/></svg>';
    const searchInput = createEl('input', 'ag-cs-ps-search');
    searchInput.type = 'text';
    searchInput.value = psQuery;
    searchInput.setAttribute('placeholder', ui.psSearchPlaceholder || 'Search for a model or agent');
    const clearBtn = createEl('button', 'ag-cs-ps-search-clear', '×');
    clearBtn.type = 'button';
    clearBtn.style.display = psQuery ? '' : 'none';
    searchWrap.appendChild(searchIcon);
    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(clearBtn);
    body.appendChild(searchWrap);

    const tabsRow = createEl('div', 'ag-cs-ps-tabs');
    const contentArea = createEl('div', 'ag-cs-ps-content');

    const hasCat = (cat) =>
      grouped.families.some((f) => f.category === cat) ||
      (grouped.lockedFamilies || []).some((f) => f.category === cat);
    const tabSpecs = [
      { id: 'periodic', label: '4', isFour: true },
      { id: 'all', label: ui.psTabAll || 'All' },
      { id: 'gemini', label: ui.psTabGemini || 'Gemini' },
    ];
    if (hasCat('orchestrator')) tabSpecs.push({ id: 'orchestrator', label: ui.psTabOrchestrator || 'Orchestrator' });
    if (hasCat('claude')) tabSpecs.push({ id: 'claude', label: ui.psTabClaude || 'Claude' });
    if (hasCat('other')) tabSpecs.push({ id: 'other', label: ui.psTabOther || 'Other' });

    const tabButtons = [];
    const syncTabsActive = () => {
      const searching = Boolean(psQuery.trim());
      for (const { id, el } of tabButtons) {
        const active = searching ? (id === 'all' && psTab === 'periodic') || id === psTab : id === psTab;
        if (active) el.classList.add('is-active');
        else el.classList.remove('is-active');
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    };
    const renderLiveContent = (liveOverride = null) => {
      const live = liveOverride || resolvePeriodicLiveState(openPsModelBtn);
      renderPeriodicContentArea(contentArea, live.grouped, live.fiberProps, live.curEffortId, live.ui);
    };

    for (const spec of tabSpecs) {
      const tb = createEl('button', `ag-cs-ps-chip${spec.isFour ? ' ag-cs-ps-chip-4' : ''}`);
      tb.type = 'button';
      tb.setAttribute('data-ps-tab', spec.id);
      if (spec.isFour) {
        tb.setAttribute('aria-label', 'Periodic table of Gemini 4');
        tb.appendChild(createEl('span', 'ag-cs-ps-chip-4-glyph', '4'));
      } else {
        tb.textContent = spec.label;
      }
      tb.addEventListener('click', () => {
        psTab = spec.id;
        if (spec.id === 'periodic' && psQuery) {
          psQuery = '';
          searchInput.value = '';
          clearBtn.style.display = 'none';
        }
        syncTabsActive();
        renderLiveContent();
      });
      tabButtons.push({ id: spec.id, el: tb });
      tabsRow.appendChild(tb);
    }

    searchInput.addEventListener('input', () => {
      psQuery = searchInput.value || '';
      clearBtn.style.display = psQuery ? '' : 'none';
      syncTabsActive();
      renderLiveContent();
    });
    clearBtn.addEventListener('click', () => {
      psQuery = '';
      searchInput.value = '';
      clearBtn.style.display = 'none';
      syncTabsActive();
      renderLiveContent();
      if (typeof searchInput.focus === 'function') searchInput.focus();
    });

    syncTabsActive();
    body.appendChild(tabsRow);
    renderLiveContent(initialLive);
    body.appendChild(contentArea);
    drawer.appendChild(body);
    drawer._agCsRefreshContent = () => {
      renderLiveContent();
    };
  }

  function openPeriodicSelector(triggerBtn, modelBtn, opts = {}) {
    if (!periodicCore) return;
    const btn = triggerBtn || null;
    const mBtn =
      modelBtn ||
      btn?._agCsModelBtn ||
      btn?.closest?.('.surface-composer-card')?.querySelector('[data-testid="model-selector-trigger"]') ||
      document.querySelector('[data-testid="model-selector-trigger"]');

    const sameAnchor = btn ? openPsTrigger === btn : !mBtn || openPsModelBtn === mBtn;
    if (openPsDrawer && openPsDrawer.isConnected && sameAnchor) {
      if (opts && opts.keepOpen) return;
      closePeriodicSelector();
      return;
    }

    closePeriodicSelector();
    closeEffortPopover();
    closeContextPopover();

    psTab = 'periodic';
    psQuery = '';
    psPinnedSymbol = '';

    const theme = isDarkTheme() ? 'dark' : 'light';
    const backdrop = createEl('div', 'ag-cs-ps-backdrop');
    backdrop.setAttribute('data-ag-no-i18n', '');
    backdrop.setAttribute('data-ps-theme', theme);
    backdrop.addEventListener('click', () => closePeriodicSelector());

    const drawer = createEl('div', 'ag-cs-ps-drawer');
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('data-ag-no-i18n', '');
    drawer.setAttribute('data-ps-theme', theme);
    drawer.addEventListener('click', (ev) => ev.stopPropagation());

    openPsBackdrop = backdrop;
    openPsDrawer = drawer;
    openPsTrigger = btn || null;
    openPsModelBtn = mBtn || null;
    if (openPsTrigger) {
      openPsTrigger.setAttribute('aria-expanded', 'true');
      syncPeriodicOpenHostAttr(openPsTrigger, true);
    } else if (openPsModelBtn) {
      syncPeriodicOpenHostAttr(openPsModelBtn, true);
    }

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);
    syncWindowsTitleBarOverlay();
    syncPassiveQuotaCache();
    renderPeriodicDrawerShell(drawer);
    positionPeriodicPopover(drawer, openPsTrigger || openPsModelBtn);

    if (typeof window.addEventListener === 'function') {
      openPsResizeFn = () => {
        if (openPsDrawer === drawer && drawer.isConnected) {
          positionPeriodicPopover(drawer, openPsTrigger || openPsModelBtn);
        }
      };
      window.addEventListener('resize', openPsResizeFn);
    }
  }

  return {
    closePeriodicSelector, refreshOpenPeriodicSelector, isModelButtonLocked,
    syncPeriodicTrigger, syncOrchestratorSwitch, syncEffortSwitch, openPeriodicSelector,
    syncOrchestratorMenuIcons, clearOrchMenuIcons, clearAllOrchTriggers, pruneStaleOrchTriggers,
    get openPsDrawer() { return openPsDrawer; },
  };
});
