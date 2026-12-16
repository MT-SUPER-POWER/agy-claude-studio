(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createStreamSteps(runtime) {
  const {
    streamStepsCore, getLang,
  } = runtime;

  const taggedStepIconEls = new Set();
  const taggedStepBodyEls = new Set();
  const taggedWfSummaryEls = new Set();
  const taggedWfRowSummaryEls = new Set();
  const taggedGroupCountEls = new Set();
  const AGENT_SHELL = '[data-testid="agent-response"]';
  const PLANNER_PROSE = '[data-testid="planner-response-text"], .planner-response-text';
  const WEAK_PROSE = '.select-text.md-divider-spacing';
  const EXPLICIT_RESPONSE = `${PLANNER_PROSE}, ${AGENT_SHELL}`;
  const RESPONSE = `${EXPLICIT_RESPONSE}, ${WEAK_PROSE}`;
  const COLLAPSIBLE = '[data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], [data-testid="worked-for-collapsible"]';
  const NON_TOOL = `${RESPONSE}, ${COLLAPSIBLE}, [data-testid="agent-loading"]`;
  const WORKED_BUTTON = 'button[data-testid="worked-for-collapsible"]';
  const GROUP_BUTTON = 'button[data-testid="tool-group-collapsible"]';
  const HEADER = '.group.flex.items-center, button, [role="button"]';
  const wfSummaryCache = new WeakMap();
  const streamStepCache = new WeakMap();
  const tgVisualCache = new WeakMap();

  const setAttr = (el, k, v) => (runtime.setAttrIfChanged ? runtime.setAttrIfChanged(el, k, v) : setElAttrIfChanged(el, k, v));
  const removeAttr = (el, k) => (runtime.removeAttrIfPresent ? runtime.removeAttrIfPresent(el, k) : setElAttrIfChanged(el, k, ''));

  // StyleEngine sees one copy per message in long conversations. Only coalesce adjacent,
  // ordinary, unqualified HTML sheets. Other styles/links are cascade-order barriers.
  const styleMarker = 'data-ag-cs-duplicate-style';
  const sheetKey = Symbol.for('ag-cs.duplicate-style-sheet');
  const disabledStyles = new Set();
  function releaseStyle(el) {
    if (!disabledStyles.delete(el)) return;
    if (el[sheetKey]) el[sheetKey].disabled = false;
    delete el[sheetKey];
    removeAttr(el, styleMarker);
  }
  function candidateStyle(el) {
    if (el.tagName !== 'STYLE' || el.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
        !el.closest('[data-testid="conversation-view"]') || runtime.isOwnPluginNode(el) ||
        el.getAttributeNames().some(a => a !== styleMarker || !disabledStyles.has(el))) return null;
    const sheet = el.sheet;
    if (!sheet || sheet.ownerNode !== el || sheet.href || sheet.media?.mediaText !== '' || typeof sheet.disabled !== 'boolean' ||
        (sheet.disabled && el[sheetKey] !== sheet)) return null;
    const text = el.textContent;
    // @scope (implicit parent scope), @import, @layer, registrations, etc. are not interchangeable.
    return text && !text.includes('@') ? { text, sheet } : null;
  }
  function sameStyleRules(a, b) {
    if (!a || !b || a.text !== b.text) return false;
    try {
      const x = a.sheet.cssRules, y = b.sheet.cssRules;
      if (!x.length || x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) {
        if (x[i].type !== 1 || y[i].type !== 1 || x[i].cssRules?.length || y[i].cssRules?.length ||
            x[i].cssText !== y[i].cssText) return false;
      }
      return true;
    } catch { return false; } // Unreadable CSSOM: leave both sheets alone.
  }
  let styleModeActive = false;
  let styleAttributeObserver = null;
  function syncConversationStyles() {
    // No document-wide attribute observation: watch only the members of an actual run.
    styleAttributeObserver?.disconnect();
    styleModeActive = !runtime.destroyed && runtime.cfg.stepTimelineStyle !== 'off';
    if (!styleModeActive || !document.styleSheets || document.styleSheets.length < 2) {
      for (const el of disabledStyles) releaseStyle(el);
      return;
    }
    const keep = new Set();
    let previous = null;
    for (const el of document.querySelectorAll('style, link')) {
      if (disabledStyles.has(el) && el[sheetKey] !== el.sheet) releaseStyle(el);
      const candidate = candidateStyle(el);
      if (sameStyleRules(previous, candidate)) {
        if (!disabledStyles.has(el)) {
          candidate.sheet.disabled = true;
          el[sheetKey] = candidate.sheet;
          disabledStyles.add(el);
          setAttr(el, styleMarker, '1');
        }
        keep.add(el);
        styleAttributeObserver ||= new MutationObserver(syncConversationStyles);
        styleAttributeObserver.observe(previous.sheet.ownerNode, { attributes: true });
        styleAttributeObserver.observe(el, { attributes: true });
      } else {
        releaseStyle(el);
        previous = candidate;
      }
    }
    for (const el of disabledStyles) if (!keep.has(el)) releaseStyle(el);
  }
  function noteConversationStyleMutations(records) {
    if (!styleModeActive || !document.styleSheets || (!disabledStyles.size && document.styleSheets.length < 2)) return;
    const isSheetNode = n => n?.tagName === 'STYLE' || n?.tagName === 'LINK';
    const containsSheet = n => isSheetNode(n) || (n?.childElementCount > 0 && n.querySelector('style, link'));
    for (const m of records) {
      if (isSheetNode(m.target) || isSheetNode(m.target?.parentElement) ||
          (m.type === 'childList' && (Array.prototype.some.call(m.addedNodes || [], containsSheet) ||
            Array.prototype.some.call(m.removedNodes || [], containsSheet)))) {
        syncConversationStyles();
        break;
      }
    }
  }

  let expandedWorkedFor = new WeakSet();
  const collapsedLastTurns = new Map();
  function trackWorkedForCollapse(btn, expanded) {
    if (expanded) {
      expandedWorkedFor.add(btn);
    } else if (expandedWorkedFor.delete(btn) && btn.getAttribute('aria-expanded') === 'false') {
      const view = btn.closest?.('[data-testid="conversation-view"]');
      if (!view || btn.closest('[data-testid="subagent-tab-conversation"]')) return;
      const last = runtime.findMessageListContainer?.(view)?.lastElementChild;
      if (last?.contains(btn) && !runtime.isOwnPluginNode(last)) {
        setAttr(last, 'data-ag-cs-collapsed-last-turn', '1');
        collapsedLastTurns.set(last, btn);
      }
    }
  }
  function pruneCollapsedTurns(clear = false) {
    for (const [turn, btn] of collapsedLastTurns) {
      if (clear || !turn.isConnected || !turn.contains(btn) || turn.parentElement?.lastElementChild !== turn ||
          btn.getAttribute('aria-expanded') !== 'false') {
        removeAttr(turn, 'data-ag-cs-collapsed-last-turn');
        collapsedLastTurns.delete(turn);
      }
    }
  }

  function setElAttrIfChanged(el, attr, val) {
    if (!el || typeof el.getAttribute !== 'function') return;
    if (val) {
      if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
    } else if (typeof el.hasAttribute === 'function' ? el.hasAttribute(attr) : el.getAttribute(attr) !== null) {
      el.removeAttribute(attr);
    }
  }

  function getElementReactFiber(el) {
    if (!el || typeof el !== 'object') return null;
    try {
      const keys = Object.keys(el);
      for (let i = 0; i < keys.length; i += 1) {
        if (keys[i].startsWith('__reactFiber$')) return el[keys[i]];
      }
    } catch {}
    return null;
  }

  function findStepObjectFromFiber(stepEl) {
    const start = getElementReactFiber(stepEl);
    if (!start) return null;
    let cur = start;
    for (let i = 0; i < 6 && cur; i += 1, cur = cur.return) {
      const props = cur.memoizedProps;
      if (props && props.step && typeof props.step === 'object' && props.step.step) {
        return props.step;
      }
    }
    let child = start.child;
    for (let i = 0; i < 5 && child; i += 1, child = child.child) {
      const props = child.memoizedProps;
      if (props && props.step && typeof props.step === 'object' && props.step.step) {
        return props.step;
      }
    }
    return null;
  }

  function findSegmentStepsFromFiber(wfBtn) {
    const row = wfBtn.parentElement;
    const splitHeader = row && Array.from(row.children).every(el =>
      el === wfBtn || runtime.isOwnPluginNode(el) || isPlanChipSlot(el));
    const card = splitHeader && row.classList.contains('flex') ? row.parentElement : row;
    let cur = getElementReactFiber(wfBtn);
    for (let i = 0; i < 16 && cur; i += 1, cur = cur.return) {
      const node = cur.stateNode;
      if (node?.nodeType === 1 && (node === document.body ||
          node.matches('[data-testid="conversation-view"], [data-step-rows="true"]') || !card?.contains(node))) break;
      const steps = streamStepsCore.getSegmentSteps(cur.memoizedProps);
      if (steps !== null) return steps;
    }
    return null;
  }

  function findToolGroupSteps(btn, body) {
    for (let cur = getElementReactFiber(btn), i = 0; i < 16 && cur; i++, cur = cur.return) {
      const node = cur.stateNode;
      if (node?.nodeType === 1 && (node === body || !body.contains(node))) break;
      const props = cur.memoizedProps;
      // A segment/turn is not a group. Never substitute its unqualified steps.
      if (props?.segment || props?.segments) break;
      const steps = props?.toolGroup?.steps ?? props?.group?.steps ?? props?.groupSteps;
      if (Array.isArray(steps)) return steps;
    }
    return null;
  }

  function isPlanChipSlot(el) {
    return el.getAttribute('data-testid') === 'step-plan-chip' ||
      (el.tagName === 'DIV' && el.children.length === 1 &&
       el.children[0].getAttribute('data-testid') === 'step-plan-chip' &&
       !el.classList.contains('overflow-y-auto'));
  }

  function nextHostSibling(el) {
    let next = el?.nextElementSibling;
    while (next && runtime.isOwnPluginNode(next)) next = next.nextElementSibling;
    return next;
  }

  function contentPanel(el) {
    if (el?.tagName !== 'DIV') return null;
    // A neighbouring answer may be wrapped. A real card, however, can contain
    // intermediate planner replies inside its OWN indexed steps, alongside tools.
    // A real thought scroll panel (overflow-y-auto) can also host Markdown with
    // .select-text.md-divider-spacing typography without being a final reply.
    // At the response shell itself a scrollable sibling can be the final answer,
    // not a dedicated card. Nested thought cards inside that shell remain eligible.
    const dedicatedScroll = el.classList.contains('overflow-y-auto') && !el.parentElement?.matches(EXPLICIT_RESPONSE);
    const childResponseSel = dedicatedScroll ? EXPLICIT_RESPONSE : RESPONSE;
    if (el.matches(`${childResponseSel}, [data-step-index], [role="button"], [data-testid="agent-loading"]`) ||
        isPlanChipSlot(el)) return null;
    let embeddedReply = false;
    for (const child of el.children) {
      if (child.matches(childResponseSel) || child.matches(WORKED_BUTTON)) return null;
      if (!child.firstElementChild && !child.children?.length) continue;
      for (const reply of child.querySelectorAll(`${childResponseSel}, ${WORKED_BUTTON}`)) {
        if (reply.matches(WORKED_BUTTON)) return null; // a neighbouring card, not our body
        const step = reply.closest('[data-step-index]');
        if (!step || !el.contains(step)) return null;
        embeddedReply = true;
      }
    }
    if (embeddedReply && !dedicatedScroll &&
        !el.querySelector(COLLAPSIBLE) &&
        !Array.from(el.querySelectorAll('[data-step-index]')).some(step =>
          !step.matches(RESPONSE) && !step.querySelector(RESPONSE))) return null;
    return el;
  }

  function findCollapsibleBodyForTrigger(triggerBtn) {
    const parent = triggerBtn?.parentElement;
    if (!parent) return null;
    const next = nextHostSibling(triggerBtn);
    if (next && !isPlanChipSlot(next)) return contentPanel(next);
    // In the second host layout only a header row separates the trigger from the panel.
    // Do not climb out of a step, or search across unrelated controls for a scroll DIV.
    if (parent.hasAttribute('data-step-index')) return null;
    const headerOnly = Array.from(parent.children).every(el =>
      el === triggerBtn || runtime.isOwnPluginNode(el) || isPlanChipSlot(el));
    if (!headerOnly) return null;
    const panel = nextHostSibling(parent);
    if (panel && (next || (parent.classList.contains('flex') && panel.classList.contains('overflow-y-auto')))) {
      return contentPanel(panel);
    }
    return null;
  }

  function isOwnedStepHeader(el, stepEl) {
    return el && el.matches(HEADER) && !runtime.isOwnPluginNode(el) &&
      el.closest('[data-step-index]') === stepEl &&
      // An agent-response may be the entire turn; only a shell IN this step is a reply.
      !stepEl.contains(el.closest(AGENT_SHELL)) &&
      !el.closest(`${PLANNER_PROSE}, ${WEAK_PROSE}, ${COLLAPSIBLE}, [data-testid="agent-loading"], [data-testid="step-plan-chip"], pre, code`);
  }

  function normStepText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function isStandaloneActionToolbar(el) {
    if (!el || typeof el.matches !== 'function') return false;
    if (el.matches('button, [role="button"], [role="toolbar"]')) return true;
    if (el.closest?.('[role="toolbar"]')) return true;
    const kids = Array.from(el.children || []).filter((c) => !runtime.isOwnPluginNode(c));
    if (kids.length > 0 && kids.every((c) => c.matches?.('button, [role="button"], [role="toolbar"]'))) {
      // Only treat as action toolbar if there is no direct non-whitespace text node outside buttons.
      const ownText = Array.from(el.childNodes || [])
        .filter((n) => n && n.nodeType === 3)
        .map((n) => n.nodeValue || '')
        .join('')
        .trim();
      if (!ownText) return true;
    }
    return false;
  }

  function isOwnedSystemTaskHeader(el, stepEl) {
    return el && el.tagName === 'DIV' && !runtime.isOwnPluginNode(el) &&
      !isStandaloneActionToolbar(el) &&
      el.closest('[data-step-index]') === stepEl &&
      !stepEl.contains(el.closest(AGENT_SHELL)) &&
      !el.closest(`${PLANNER_PROSE}, ${WEAK_PROSE}, ${COLLAPSIBLE}, [data-testid="agent-loading"], [data-testid="step-plan-chip"], pre, code, button, [role="button"], [role="toolbar"]`);
  }

  function findSystemTaskHeader(stepEl, stepObj) {
    const riTitle = normStepText(stepObj?.step?.value?.renderInfo?.title);
    if (!riTitle) return null;
    const candidates = Array.from(stepEl.querySelectorAll('div')).filter((el) => {
      if (!isOwnedSystemTaskHeader(el, stepEl)) return false;
      const t = normStepText(el.textContent);
      return t === riTitle;
    });
    if (candidates.length === 0) return null;
    // Keep only innermost matching DIVs (avoid outer layout wrappers when an inner title row matches).
    const innermost = candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
    return innermost.length === 1 ? innermost[0] : null;
  }

  function findStepHeader(stepEl) {
    // Keep the established row layout first. In a class-free layout look only at
    // the direct row (or a sole layout wrapper), never action buttons deep in output.
    const preferred = stepEl.querySelector('.group.flex.items-center');
    if (isOwnedStepHeader(preferred, stepEl)) return preferred;
    if (preferred) {
      for (const row of stepEl.querySelectorAll('.group.flex.items-center')) {
        if (isOwnedStepHeader(row, stepEl)) return row;
      }
    }
    const children = Array.from(stepEl.children).filter(el => !runtime.isOwnPluginNode(el));
    const direct = children.find(el => isOwnedStepHeader(el, stepEl));
    if (direct) return direct;
    if (children.length === 1 && children[0].tagName === 'DIV') {
      const row = Array.from(children[0].children).find(el => !runtime.isOwnPluginNode(el));
      if (isOwnedStepHeader(row, stepEl)) return row;
    }
    return null;
  }

  function hasLeadingNativeIcon(headerRow) {
    if (!headerRow) return false;
    let cur = headerRow.firstElementChild;
    while (cur && runtime.isOwnPluginNode(cur)) cur = cur.nextElementSibling;
    for (let depth = 0; depth < 3 && cur; depth += 1) {
      if (runtime.isOwnPluginNode(cur)) return false;
      if (cur.tagName === 'SVG' || cur.tagName === 'svg' || cur.tagName === 'IMG') return true;
      cur = cur.firstElementChild;
      while (cur && runtime.isOwnPluginNode(cur)) cur = cur.nextElementSibling;
    }
    return false;
  }

  function clearStreamStepVisuals() {
    pruneCollapsedTurns(true);
    if (!taggedStepIconEls.size && !taggedStepBodyEls.size) return;
    for (const el of taggedStepIconEls) {
      try {
        el.removeAttribute('data-ag-cs-step-icon');
      } catch {}
    }
    taggedStepIconEls.clear();
    for (const el of taggedStepBodyEls) {
      try {
        el.removeAttribute('data-ag-cs-step-body');
      } catch {}
    }
    taggedStepBodyEls.clear();
  }

  function clearWorkedForSummaries() {
    for (const el of taggedGroupCountEls) setElAttrIfChanged(el, 'data-ag-cs-tool-counts', '');
    taggedGroupCountEls.clear();
    for (const el of taggedWfSummaryEls) {
      try {
        el.removeAttribute('data-ag-cs-wf-text');
      } catch {}
    }
    taggedWfSummaryEls.clear();
    for (const el of taggedWfRowSummaryEls) {
      try {
        el.removeAttribute('data-ag-cs-wf-row-summary');
      } catch {}
    }
    taggedWfRowSummaryEls.clear();
  }

  function syncStreamStepVisuals() {
    if (runtime.destroyed || !streamStepsCore) return;
    if (styleModeActive !== (runtime.cfg.stepTimelineStyle !== 'off')) {
      if (runtime.cfg.stepTimelineStyle === 'off') expandedWorkedFor = new WeakSet();
      syncConversationStyles();
    }
    const htmlHasStyle = Boolean(document.documentElement?.hasAttribute?.('data-ag-cs-style'));
    const mode = runtime.cfg.stepTimelineStyle === 'guide' ? 'guide' : runtime.cfg.stepTimelineStyle === 'off' ? 'off' : 'card';
    if (mode === 'off' || !htmlHasStyle || typeof document.querySelectorAll !== 'function') {
      clearStreamStepVisuals();
      return;
    }

    pruneCollapsedTurns();
    const nextIconEls = new Set();
    const nextBodyEls = new Set();

    // 1. Thinking collapsible triggers & expanded bodies
    const thinkBtns = document.querySelectorAll('button[data-testid="thinking-collapsible-trigger"]');
    for (const btn of thinkBtns) {
      if (!btn || runtime.isOwnPluginNode(btn)) continue;
      setElAttrIfChanged(btn, 'data-ag-cs-step-icon', 'thought');
      nextIconEls.add(btn);
      if (btn.getAttribute('aria-expanded') === 'true') {
        const body = findCollapsibleBodyForTrigger(btn);
        if (body) {
          setElAttrIfChanged(body, 'data-ag-cs-step-body', 'thought');
          nextBodyEls.add(body);
        }
      }
    }

    // 2. Tool-group collapsibles & expanded step bodies
    const tgBtns = document.querySelectorAll(GROUP_BUTTON);
    for (const btn of tgBtns) {
      if (!btn || runtime.isOwnPluginNode(btn)) continue;
      const tgText = (btn.textContent || '').trim().slice(0, 140);
      const cachedTg = tgVisualCache.get(btn);
      let iconKind;
      if (cachedTg && cachedTg.text === tgText) {
        iconKind = cachedTg.iconKind;
      } else {
        iconKind = streamStepsCore.classifyStepAction({
          testId: 'tool-group-collapsible',
          text: tgText,
        });
        tgVisualCache.set(btn, { text: tgText, iconKind: iconKind || null });
      }
      if (iconKind) {
        setElAttrIfChanged(btn, 'data-ag-cs-step-icon', iconKind);
        nextIconEls.add(btn);
      }
      if (btn.getAttribute('aria-expanded') === 'true') {
        const body = findCollapsibleBodyForTrigger(btn);
        if (body) {
          setElAttrIfChanged(body, 'data-ag-cs-step-body', 'steps');
          nextBodyEls.add(body);
        }
      }
    }

    // 3. Expanded Worked-for step bodies
    const wfBtns = document.querySelectorAll(WORKED_BUTTON);
    for (const btn of wfBtns) {
      if (!btn || runtime.isOwnPluginNode(btn)) continue;
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      trackWorkedForCollapse(btn, expanded);
      if (expanded) {
        const body = findCollapsibleBodyForTrigger(btn);
        if (body) {
          setElAttrIfChanged(body, 'data-ag-cs-step-body', 'steps');
          nextBodyEls.add(body);
        }
      }
    }

    // 4. Individual tool step rows inside [data-step-index]
    const stepNodes = document.querySelectorAll('[data-step-index]');
    for (const stepEl of stepNodes) {
      if (!stepEl || runtime.isOwnPluginNode(stepEl)) continue;
      if (typeof stepEl.querySelector !== 'function') continue;
      const stepIdx = stepEl.getAttribute ? stepEl.getAttribute('data-step-index') || '' : '';
      const stepChildCount = stepEl.childElementCount ?? stepEl.children?.length ?? -1;
      const cachedStep = streamStepCache.get(stepEl);
      if (cachedStep?.nonTool && cachedStep.stepIdx === stepIdx && cachedStep.stepChildCount === stepChildCount &&
          cachedStep.nonTool.closest('[data-step-index]') === stepEl && cachedStep.nonTool.matches(NON_TOOL) &&
          !runtime.isOwnPluginNode(cachedStep.nonTool)) continue;

      let headerRow = null;
      let iconKind = null;
      if (
        cachedStep &&
        cachedStep.stepIdx === stepIdx &&
        cachedStep.stepChildCount === stepChildCount &&
        (cachedStep.isSysTaskHeader
          ? isOwnedSystemTaskHeader(cachedStep.headerRow, stepEl)
          : isOwnedStepHeader(cachedStep.headerRow, stepEl)) &&
        cachedStep.headerRow.isConnected !== false &&
        (typeof stepEl.contains !== 'function' || stepEl.contains(cachedStep.headerRow))
      ) {
        const hr = cachedStep.headerRow;
        const hrChildCount = hr.childElementCount ?? hr.children?.length ?? -1;
        const textPreview = (hr.textContent || '').trim().slice(0, 160);
        if (cachedStep.hrChildCount === hrChildCount && cachedStep.textPreview === textPreview) {
          headerRow = hr;
          iconKind = cachedStep.iconKind;
        }
      }

      if (!headerRow) {
        // A reply/aggregate step may have its own button siblings (e.g. Read more).
        const nonTool = Array.from(stepEl.querySelectorAll(NON_TOOL)).find(el =>
          !runtime.isOwnPluginNode(el) && el.closest('[data-step-index]') === stepEl);
        if (nonTool) {
          streamStepCache.set(stepEl, { stepIdx, stepChildCount, nonTool });
          continue;
        }
        let isSysTaskHeader = false;
        let stepObj = findStepObjectFromFiber(stepEl);
        headerRow = findStepHeader(stepEl);
        if (stepObj?.step?.case === 'systemMessage') {
          const riTitle = normStepText(stepObj?.step?.value?.renderInfo?.title);
          if (headerRow && riTitle && !normStepText(headerRow.textContent).includes(riTitle)) {
            headerRow = null;
          }
          if (!headerRow) {
            const candidate = findSystemTaskHeader(stepEl, stepObj);
            if (candidate) {
              const candText = normStepText(candidate.textContent).slice(0, 160);
              const candKind = streamStepsCore.classifyStepAction({ step: stepObj, text: candText });
              if (candKind) {
                headerRow = candidate;
                isSysTaskHeader = true;
              }
            }
          }
        }
        if (!headerRow || nextIconEls.has(headerRow)) continue;

        const hrChildCount = headerRow.childElementCount ?? headerRow.children?.length ?? -1;
        const textPreview = (headerRow.textContent || '').trim().slice(0, 160);
        if (!hasLeadingNativeIcon(headerRow)) {
          iconKind = streamStepsCore.classifyStepAction({ step: stepObj, text: textPreview });
        }
        streamStepCache.set(stepEl, {
          stepIdx,
          stepChildCount,
          headerRow,
          isSysTaskHeader,
          hrChildCount,
          textPreview,
          iconKind: iconKind || null,
        });
      }

      if (nextIconEls.has(headerRow)) continue;
      if (iconKind) {
        setElAttrIfChanged(headerRow, 'data-ag-cs-step-icon', iconKind);
        nextIconEls.add(headerRow);
      }

      if (headerRow.getAttribute('aria-expanded') === 'true') {
        const detail = contentPanel(nextHostSibling(headerRow));
        if (detail && !nextBodyEls.has(detail)) {
          setElAttrIfChanged(detail, 'data-ag-cs-step-body', 'tool-detail');
          nextBodyEls.add(detail);
        }
      }
    }

    for (const el of taggedStepIconEls) {
      if (!nextIconEls.has(el)) {
        try {
          el.removeAttribute('data-ag-cs-step-icon');
        } catch {}
        taggedStepIconEls.delete(el);
      }
    }
    for (const el of nextIconEls) taggedStepIconEls.add(el);

    for (const el of taggedStepBodyEls) {
      if (!nextBodyEls.has(el)) {
        try {
          el.removeAttribute('data-ag-cs-step-body');
        } catch {}
        taggedStepBodyEls.delete(el);
      }
    }
    for (const el of nextBodyEls) taggedStepBodyEls.add(el);
  }

  function syncWorkedForSummaries() {
    if (runtime.destroyed || !streamStepsCore) return;
    const htmlHasStyle = Boolean(document.documentElement?.hasAttribute?.('data-ag-cs-style'));
    if (runtime.cfg.workedForSummary === false || !htmlHasStyle || typeof document.querySelectorAll !== 'function') {
      clearWorkedForSummaries();
      return;
    }

    const lang = getLang();
    const nextBtnEls = new Set();
    const nextRowEls = new Set();
    const expandedBodies = new Set();
    const wfBtns = document.querySelectorAll(WORKED_BUTTON);

    for (const wfBtn of wfBtns) {
      if (!wfBtn || runtime.isOwnPluginNode(wfBtn)) continue;
      let summary = '';
      const segSteps = findSegmentStepsFromFiber(wfBtn);
      const body = wfBtn.getAttribute('aria-expanded') === 'true' ? findCollapsibleBodyForTrigger(wfBtn) : null;
      if (body) expandedBodies.add(body);
      if (Array.isArray(segSteps)) {
        const sig = streamStepsCore.computeSegmentSignature(segSteps);
        const cached = wfSummaryCache.get(wfBtn);
        if (cached && cached.sig === sig && cached.lang === lang) {
          summary = cached.summary;
        } else {
          const counts = streamStepsCore.summarizeWorkedForSteps(segSteps);
          summary = streamStepsCore.formatWorkedForSummary(counts, lang);
          wfSummaryCache.set(wfBtn, { sig, lang, summary });
        }
      } else if (body && typeof body.querySelectorAll === 'function') {
        const bodyChildCount = body.childElementCount ?? body.children?.length ?? -1;
        const bodyTextLen = body.textContent?.length ?? -1;
        const cachedDom = wfSummaryCache.get(wfBtn);
        if (
          cachedDom &&
          cachedDom.mode === 'dom' &&
          cachedDom.body === body &&
          cachedDom.bodyChildCount === bodyChildCount &&
          cachedDom.bodyTextLen === bodyTextLen &&
          cachedDom.lang === lang
        ) {
          summary = cachedDom.summary;
        } else {
          const thoughts = body.querySelectorAll('button[data-testid="thinking-collapsible-trigger"]').length;
          let tools = 0;
          const stepRows = body.querySelectorAll('[data-step-index]');
          for (const row of stepRows) {
            if (
              row.querySelector &&
              !row.querySelector('[data-testid="thinking-collapsible-trigger"]') &&
              !row.querySelector('[data-testid="planner-response-text"]')
            ) {
              tools += 1;
            }
          }
          summary = streamStepsCore.formatWorkedForSummary({ progress: 0, tools, thoughts }, lang);
          wfSummaryCache.set(wfBtn, { mode: 'dom', body, bodyChildCount, bodyTextLen, lang, summary });
        }
      }

      if (!summary) continue;

      const parent = wfBtn.parentElement;
      const hasPlanChip = parent && Array.from(parent.children).some(el =>
        el !== wfBtn && el !== body && !runtime.isOwnPluginNode(el) && isPlanChipSlot(el));
      if (hasPlanChip && parent) {
        setElAttrIfChanged(wfBtn, 'data-ag-cs-wf-text', '');
        setElAttrIfChanged(parent, 'data-ag-cs-wf-row-summary', summary);
        nextRowEls.add(parent);
      } else {
        if (parent) setElAttrIfChanged(parent, 'data-ag-cs-wf-row-summary', '');
        setElAttrIfChanged(wfBtn, 'data-ag-cs-wf-text', summary);
        nextBtnEls.add(wfBtn);
      }
    }

    const nextGroupEls = new Set();
    if (expandedBodies.size) {
      for (const btn of document.querySelectorAll(GROUP_BUTTON)) {
        if (runtime.isOwnPluginNode(btn)) continue;
        let body = btn.parentElement;
        while (body && !expandedBodies.has(body)) body = body.parentElement;
        if (!body) continue;
        const steps = findToolGroupSteps(btn, body);
        if (!steps) continue;
        const counts = streamStepsCore.summarizeToolGroupSteps(steps);
        const summary = streamStepsCore.formatToolGroupSummary(counts, lang);
        if (!summary) continue;
        setElAttrIfChanged(btn, 'data-ag-cs-tool-counts', summary);
        nextGroupEls.add(btn);
      }
    }
    for (const el of taggedGroupCountEls) {
      if (!nextGroupEls.has(el)) {
        setElAttrIfChanged(el, 'data-ag-cs-tool-counts', '');
        taggedGroupCountEls.delete(el);
      }
    }
    for (const el of nextGroupEls) taggedGroupCountEls.add(el);

    for (const el of taggedWfSummaryEls) {
      if (!nextBtnEls.has(el)) {
        try {
          el.removeAttribute('data-ag-cs-wf-text');
        } catch {}
        taggedWfSummaryEls.delete(el);
      }
    }
    for (const el of nextBtnEls) taggedWfSummaryEls.add(el);

    for (const el of taggedWfRowSummaryEls) {
      if (!nextRowEls.has(el)) {
        try {
          el.removeAttribute('data-ag-cs-wf-row-summary');
        } catch {}
        taggedWfRowSummaryEls.delete(el);
      }
    }
    for (const el of nextRowEls) taggedWfRowSummaryEls.add(el);
  }

  return {
    findCollapsibleBodyForTrigger, findStepHeader, clearStreamStepVisuals, clearWorkedForSummaries, syncStreamStepVisuals,
    syncWorkedForSummaries, syncConversationStyles, noteConversationStyleMutations,
  };
});
