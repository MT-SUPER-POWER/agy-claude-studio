(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createEffort(runtime) {
  const {
    effortCore, periodicCore, rememberOrchestratorPlanner, readOrchestratorPrefHint,
    setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame, getLang, uiText,
    isDarkTheme, cancelPendingEffortBadgeRaf, isEffortSliderEnabled, motionReduced,
    closeContextPopover, escapeHtml, getCurrentModelLabel, scheduleSync,
  } = runtime;

  // ── Interactive Thinking Effort Slider Popover (Claude Code & ChatGPT Codex) ──
  let openEffortPop = null;
  let openEffortAnchor = null;
  let openEffortModelBtn = null;
  let openEffortBadgeEl = null;
  let openEffortCard = null;
  let openEffortContextKey = '';
  let effortMatrixRaf = 0;
  let codexMotionRaf = 0;

  function cancelCodexMotionRaf() {
    if (codexMotionRaf) {
      cancelAnimationFrame(codexMotionRaf);
      codexMotionRaf = 0;
    }
  }

  function closeEffortPopover() {
    if (effortMatrixRaf) {
      cancelAnimationFrame(effortMatrixRaf);
      effortMatrixRaf = 0;
    }
    cancelCodexMotionRaf();
    if (openEffortPop && openEffortPop.parentElement) {
      openEffortPop.parentElement.removeChild(openEffortPop);
    }
    openEffortAnchor?.classList?.remove?.('is-open');
    openEffortPop = null;
    openEffortAnchor = null;
    openEffortModelBtn = null;
    openEffortBadgeEl = null;
    openEffortCard = null;
    openEffortContextKey = '';
  }

  // Short tier label for the docked Effort button next to the Orch switch.
  function effortShortLabel(id, lang, fallback) {
    const map =
      lang === 'zh-CN'
        ? { low: '低', medium: '中', high: '高', xhigh: '超高', max: '极限', extra: '超高' }
        : lang === 'zh-TW' || lang === 'yue'
        ? { low: '低', medium: '中', high: '高', xhigh: '超高', max: '極限', extra: '超高' }
        : lang === 'ja'
        ? { low: '低', medium: '中', high: '高', xhigh: '超高', max: '最大', extra: '超高' }
        : lang === 'ko'
        ? { low: '낮음', medium: '중간', high: '높음', xhigh: '최고', max: '최대', extra: '최고' }
        : { low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHigh', max: 'Max', extra: 'Extra' };
    return map[String(id || '').toLowerCase()] || String(fallback || id || '');
  }

  function clearInlineEffortBadge(modelBtn, { closeInlinePopover = false } = {}) {
    if (!modelBtn) return;
    runtime.effortCutCache?.delete?.(modelBtn);
    if (
      closeInlinePopover &&
      openEffortPop &&
      openEffortModelBtn === modelBtn &&
      !(openEffortAnchor && openEffortAnchor.classList?.contains?.('ag-cs-effort-switch'))
    ) {
      closeEffortPopover();
    }
    for (const el of modelBtn.querySelectorAll('.ag-cs-effort-badge, [data-ag-cs-effort]')) {
      if (el.hasAttribute('data-ag-cs-effort')) el.removeAttribute('data-ag-cs-effort');
      if (el.classList.contains('ag-cs-effort-badge')) el.classList.remove('ag-cs-effort-badge');
    }
    if (modelBtn.hasAttribute('data-ag-cs-has-effort')) {
      modelBtn.removeAttribute('data-ag-cs-has-effort');
    }
    if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')) {
      modelBtn.style.removeProperty('--ag-cs-effort-cut');
    }
    modelBtn._agCsHasEffortTagged = false;
  }

  function findNativeEffortSuffixSpan(modelBtn) {
    if (!modelBtn) return null;
    const labelSpan = modelBtn.querySelector('[data-testid="model-selector-trigger-label"]');
    if (!labelSpan) return null;
    const spans = Array.from(labelSpan.querySelectorAll('span')).filter((s) => s.childElementCount === 0);
    for (let i = spans.length - 1; i >= 0; i--) {
      const parsed =
        effortCore && typeof effortCore.parseEffortBadge === 'function'
          ? effortCore.parseEffortBadge(spans[i].textContent)
          : '';
      if (parsed) return spans[i];
    }
    return null;
  }

  function refreshOpenEffortPopover() {
    if (!openEffortPop || !openEffortPop.isConnected) return;
    if (
      !isEffortSliderEnabled() ||
      !openEffortAnchor?.isConnected ||
      (openEffortModelBtn && (!openEffortModelBtn.isConnected || runtime.isModelButtonLocked(openEffortModelBtn)))
    ) {
      closeEffortPopover();
      return;
    }
    const nextCtx = resolveModelEffortContext(openEffortModelBtn, openEffortBadgeEl);
    if (
      !nextCtx.interactive ||
      (openEffortAnchor.classList?.contains?.('ag-cs-effort-switch') &&
        (!nextCtx.hasRealVariants || !nextCtx.canCommitSelection || !Array.isArray(nextCtx.steps) || nextCtx.steps.length < 2)) ||
      (openEffortContextKey && nextCtx.contextKey && openEffortContextKey !== nextCtx.contextKey)
    ) {
      closeEffortPopover();
      return;
    }
    renderEffortPopoverContent(openEffortPop, openEffortModelBtn, openEffortBadgeEl);
    positionEffortPopover(openEffortPop, openEffortAnchor || openEffortModelBtn);
    if (typeof openEffortPop._syncEffortKnob === 'function') {
      openEffortPop._syncEffortKnob(true);
    }
  }

  function getModelFiberProps(modelBtn) {
    if (!modelBtn) return null;
    const fk = Object.keys(modelBtn).find((k) => k.startsWith('__reactFiber$'));
    for (let cur = fk && modelBtn[fk], d = 0; cur && d < 35; cur = cur.return, d++) {
      const mp = cur.memoizedProps;
      if (mp && Array.isArray(mp.modelOptions) && typeof mp.setSelectedModel === 'function') {
        return mp;
      }
      if (mp && mp.value && Array.isArray(mp.value.modelOptions) && typeof mp.value.setSelectedModel === 'function') {
        return mp.value;
      }
    }
    return null;
  }

  function stripEffortBadgeSuffix(text) {
    return String(text || '')
      .replace(/\s*[·•]\s*(?:\d+(?:\.\d+)?\s*[kKmM](?:\s*(?:ctx|context|tokens?))?|standard|extended)\s*$/i, '')
      .trim();
  }

  function findModelEffortBadgeSpan(modelBtn, { preferTagged = true } = {}) {
    if (!modelBtn) return null;
    if (preferTagged) {
      const tagged = modelBtn.querySelector('.ag-cs-effort-badge, [data-ag-cs-effort]');
      if (tagged && tagged.childElementCount === 0) return tagged;
    }
    const spans = Array.from(modelBtn.querySelectorAll('span')).filter((s) => s.childElementCount === 0);
    for (let i = spans.length - 1; i >= 0; i--) {
      const txt = stripEffortBadgeSuffix(spans[i].textContent).toLowerCase();
      if (/\b(max|xhigh|extra|high|med(?:ium)?|low|minimal|light|none|off)\b/.test(txt)) {
        return spans[i];
      }
    }
    return spans.length >= 2 ? spans[spans.length - 1] : null;
  }

  function resolveModelEffortContext(modelBtn, badgeEl) {
    const readLiveBadgeEffort = (el) => {
      if (!el) return '';
      const rawTxt = stripEffortBadgeSuffix(el.textContent).toLowerCase().replace(/\s+/g, ' ');
      const m = rawTxt.match(/\b(extra high|extra|xhigh|high|med(?:ium)?|low|max)\b/);
      if (m) return m[1].startsWith('med') ? 'medium' : m[1];
      return (el.getAttribute('data-ag-cs-effort') || el.getAttribute('data-ag-cs-effort-tier') || rawTxt).trim().toLowerCase();
    };
    let badgeEffort = readLiveBadgeEffort(badgeEl);
    if (!badgeEffort && modelBtn) {
      const foundBadge = findModelEffortBadgeSpan(modelBtn, { preferTagged: true });
      if (foundBadge) {
        badgeEffort = readLiveBadgeEffort(foundBadge);
      }
    }
    const fiberProps = getModelFiberProps(modelBtn);

    const isOrchSelected = Boolean(
      periodicCore &&
        typeof periodicCore.parseOrchestratorOption === 'function' &&
        fiberProps?.selectedModel &&
        periodicCore.parseOrchestratorOption(fiberProps.selectedModel)
    );
    const canSelectOrchPlanner = Boolean(
      isOrchSelected &&
        Array.isArray(fiberProps?.orchestratorPlanners) &&
        fiberProps.orchestratorPlanners.length > 0 &&
        typeof fiberProps?.orchestratorPick?.select === 'function'
    );
    const activePlanner =
      canSelectOrchPlanner && typeof periodicCore.resolveOrchestratorPlanner === 'function'
        ? periodicCore.resolveOrchestratorPlanner(
            fiberProps.orchestratorPlanners,
            fiberProps.orchestratorPick,
            fiberProps.orchestratorDefaultPlanner,
            readOrchestratorPrefHint(fiberProps, modelBtn)
          )
        : null;

    const ownerCard = modelBtn?.closest?.('.surface-composer-card') || null;
    const inputBox = modelBtn?.closest?.('[data-testid="agent-input-box"]') || null;
    const cascadeId = typeof runtime.resolveCascadeId === 'function' ? runtime.resolveCascadeId(inputBox) || '' : '';
    const effectiveOptions = canSelectOrchPlanner ? fiberProps.orchestratorPlanners : fiberProps?.modelOptions;
    const selectedLabel =
      (canSelectOrchPlanner && activePlanner?.label) ||
      fiberProps?.selectedModel?.label ||
      getCurrentModelLabel(ownerCard) ||
      '';
    const resolved = effortCore.resolveClaudeEffortSteps(effectiveOptions, selectedLabel, badgeEffort);
    const hasRealVariants = Boolean(resolved.hasRealVariants);
    const hasSetter = isOrchSelected
      ? canSelectOrchPlanner
      : Boolean(fiberProps && typeof fiberProps.setSelectedModel === 'function');
    const commitableStepCount =
      hasSetter && hasRealVariants
        ? resolved.steps.filter((s) => (isOrchSelected ? Boolean(s?.option && s.option.value !== undefined) : Boolean(s?.option))).length
        : 0;
    const canCommitSelection = Boolean(hasSetter && hasRealVariants && commitableStepCount >= 2);
    const interactive = !isOrchSelected || (canSelectOrchPlanner && hasRealVariants);
    const stepSig = hasRealVariants
      ? resolved.steps
          .map((s) => `${s.id}:${String(s.option?.value ?? s.option?.model ?? s.option?.modelId ?? s.option?.label ?? '')}`)
          .join(',')
      : '';
    const contextKey = `${cascadeId}|${isOrchSelected ? 'orch' : 'std'}|${String(resolved.baseName || '').trim().toLowerCase()}|${stepSig}`;

    const commitSelection = (opt, effortId, effortDisplay, fullLabel, onHostResolved) => {
      if (!modelBtn || !modelBtn.isConnected || runtime.isModelButtonLocked(modelBtn)) return;
      if (ownerCard && (!ownerCard.isConnected || !runtime.nodeContains(ownerCard, modelBtn))) return;
      if (openEffortPop && openEffortModelBtn && openEffortModelBtn !== modelBtn) return;
      const hasOrchPlannerSetter = Boolean(canSelectOrchPlanner && opt && opt.value !== undefined);
      const hasRealModelSetter = Boolean(
        hasOrchPlannerSetter || (!isOrchSelected && opt && fiberProps && typeof fiberProps.setSelectedModel === 'function')
      );
      if (hasOrchPlannerSetter) {
        try {
          rememberOrchestratorPlanner(opt);
          fiberProps.orchestratorPick.select(opt.value);
        } catch {}
      } else if (hasRealModelSetter) {
        try {
          fiberProps.setSelectedModel(opt);
        } catch {}
      }
      const commitGen = runtime.effortConfigGeneration;
      const syncBadgeDom = () => {
        if (runtime.destroyed || !isEffortSliderEnabled() || commitGen !== runtime.effortConfigGeneration) return;
        // Docked mode: the plugin's Effort button owns the tier display; never re-tag the native label.
        const dockedSwitch = modelBtn && modelBtn.getAttribute && modelBtn.getAttribute('data-ag-cs-effort-docked') === '1'
          ? modelBtn.closest?.('.surface-composer-card')?.querySelector?.('.ag-cs-effort-switch') || null
          : null;
        if (dockedSwitch) {
          if (hasRealModelSetter) {
            if (dockedSwitch.getAttribute('data-ag-cs-effort-tier') !== effortId) dockedSwitch.setAttribute('data-ag-cs-effort-tier', effortId);
            const valEl = dockedSwitch.querySelector('.ag-cs-effort-switch-val');
            const shortTxt = effortShortLabel(effortId, getLang(), effortDisplay);
            if (valEl && valEl.textContent !== shortTxt) valEl.textContent = shortTxt;
            openEffortAnchor = dockedSwitch;
            openEffortBadgeEl = dockedSwitch;
          }
          return;
        }
        let targetBadge = badgeEl && badgeEl.isConnected ? badgeEl : null;
        if (!targetBadge && modelBtn) {
          targetBadge = findModelEffortBadgeSpan(modelBtn, { preferTagged: true });
        }
        let resolvedDisplay = effortDisplay;
        if (targetBadge && hasRealModelSetter) {
          if (effortId === 'xhigh') {
            const hostTxt = stripEffortBadgeSuffix(targetBadge.textContent);
            if (/\bextra\s+high\b/i.test(hostTxt)) {
              resolvedDisplay = 'Extra High';
            } else if (/\bextra\b/i.test(hostTxt)) {
              resolvedDisplay = 'Extra';
            }
          }
          const badgeLevel = String(resolvedDisplay || '').trim().toLowerCase() === 'extra' ? 'extra' : effortId;
          if (targetBadge.getAttribute('data-ag-cs-effort') !== badgeLevel) {
            targetBadge.setAttribute('data-ag-cs-effort', badgeLevel);
          }
          if (!targetBadge.classList.contains('ag-cs-effort-badge')) {
            targetBadge.classList.add('ag-cs-effort-badge');
          }
          if (modelBtn) modelBtn._agCsHasEffortTagged = true;
          openEffortAnchor = targetBadge;
          openEffortBadgeEl = targetBadge;
        }
        if (resolvedDisplay !== effortDisplay && typeof onHostResolved === 'function') {
          onHostResolved(resolvedDisplay);
        }
      };
      syncBadgeDom();
      cancelPendingEffortBadgeRaf();
      if (typeof requestAnimationFrame === 'function') {
        runtime.pendingEffortBadgeRaf = requestAnimationFrame(() => {
          runtime.pendingEffortBadgeRaf = 0;
          if (runtime.destroyed || !isEffortSliderEnabled() || commitGen !== runtime.effortConfigGeneration) return;
          syncBadgeDom();
          scheduleSync();
        });
      }
    };

    return {
      fiberProps,
      selectedLabel,
      badgeEffort,
      isOrchSelected,
      interactive,
      hasRealVariants,
      canCommitSelection,
      contextKey,
      baseName: resolved.baseName,
      steps: resolved.steps,
      selectedIdx: resolved.selectedIdx,
      selectStep(step, onHostResolved) {
        if (!step || !interactive) return;
        commitSelection(step.option, step.id, step.display, step.option?.label, onHostResolved);
      },
    };
  }

  function paintEffortMatrixCanvas(canvas, activeStep, isApex, startTime, matrixState) {
    if (!canvas || typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cssW = Math.max(180, Math.round(canvas.clientWidth || canvas.getBoundingClientRect().width || 232));
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const wDev = Math.round(cssW * dpr);
    const hDev = Math.round(effortCore.BAND_H * dpr);

    if (canvas.width !== wDev || canvas.height !== hDev) {
      canvas.width = wDev;
      canvas.height = hDev;
    }

    ctx.clearRect(0, 0, wDev, hDev);
    if (!isApex) return;

    if (!matrixState.field || matrixState.field.widthDev !== wDev || matrixState.field.dpr !== dpr) {
      matrixState.field = effortCore.solveField(wDev, dpr);
    }

    const blocks = matrixState.field.blocks;
    const dark = isDarkTheme();
    const accent =
      runtime.cfg.effortAccent === false
        ? dark
          ? [200, 200, 208]
          : [71, 85, 105]
        : dark
          ? activeStep?.rgb || [163, 89, 255]
          : [124, 58, 237];
    const flash =
      runtime.cfg.effortAccent === false
        ? dark
          ? [255, 255, 255]
          : [15, 23, 42]
        : dark
          ? [242, 232, 255]
          : [196, 181, 253];
    const reduced = motionReduced();
    const t = reduced ? 10 : Math.max(0, (performance.now() - startTime) / 1000);
    const rgb = [0, 0, 0];

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (block.fade <= 0.004) continue;
      const phase = reduced ? 1 : effortCore.arrivalPhase(t, block.entrance);
      const rise = reduced ? 1 : effortCore.arrivalRise(phase);
      if (rise <= 0.004) continue;
      const glow = reduced ? 0 : effortCore.arrivalGlow(phase);
      const flashShare = effortCore.flashAt(block, t);
      const flow = effortCore.flowAt(block, t);
      effortCore.composeBlockColour(accent, flash, flashShare, glow, flow, rgb);
      const boost = Math.max(flashShare, flow, glow);
      const alpha = Math.max(0, Math.min(0.96, block.fade * rise * (0.3 + 0.64 * boost)));
      if (alpha <= 0.01) continue;
      ctx.fillStyle = `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha.toFixed(3)})`;
      ctx.fillRect(block.x, block.y, block.size, block.size);
    }
  }

  /**
   * Render the ChatGPT Codex effort slider popover (Microqian2th/dsh-codex-effort-slider style).
   */
  function renderCodexEffortPopover(pop, ctx, lang) {
    const ui = uiText(lang);
    const steps = ctx.steps || [];
    const count = steps.length;
    if (count <= 0) return;

    let currentIdx = Math.max(0, Math.min(count - 1, ctx.selectedIdx || 0));
    const initPct = effortCore.codexPctFromIndex(currentIdx, count);
    const motion = { x: initPct, v: 0, a: 0, target: initPct };
    let dragging = false;
    let pointerActive = false;
    let downClientX = 0;
    let snapTargetIdx = currentIdx;
    let shownIdx = currentIdx;
    let lastAt = performance.now();
    let starAnimCache = null;
    let lastStarRate = -1;
    let lastEnergy = -1;
    let lastRenderedIdx = -1;
    let lastFillBg = '';
    let lastValColor = '';
    let dragMetrics = null;

    const particles = effortCore.CODEX_PARTICLES;
    const ticksHtml = steps
      .map(
        (s, idx) =>
          `<span class="ag-cs-codex-tick" data-tick-idx="${idx}" data-on="${idx <= currentIdx ? '1' : '0'}" style="left:${effortCore.codexKnobOffsetOf(effortCore.codexPctFromIndex(idx, count))}" title="${escapeHtml(s.display)}"></span>`
      )
      .join('');

    const starsHtml = particles
      .map((p, idx) => {
        const dur = effortCore.codexStarDurationFor(idx);
        const delay = effortCore.codexStarDelayFor(idx, dur, particles);
        const bright = effortCore.codexStarBrightnessFor(idx);
        return `<span class="ag-cs-codex-star" style="top:${p.y.toFixed(3)}%;animation-duration:${dur.toFixed(3)}s;animation-delay:${delay.toFixed(3)}s"><span class="ag-cs-codex-star-dot" style="--ag-cs-codex-b:${bright.toFixed(3)};opacity:0"></span></span>`;
      })
      .join('');

    const initStep = steps[currentIdx] || steps[0];
    const effortTitle = escapeHtml(ui.effortTitle || 'Reasoning effort');
    pop.innerHTML = `
      <div class="ag-cs-codex-head">
        <span class="ag-cs-codex-title">${effortTitle}</span>
        <span class="ag-cs-codex-value">${escapeHtml(initStep.display)}</span>
      </div>
      <div class="ag-cs-codex-track" role="slider" tabindex="0" aria-label="${effortTitle}" aria-valuemin="0" aria-valuemax="${Math.max(0, count - 1)}" aria-valuenow="${currentIdx}" aria-valuetext="${escapeHtml(initStep.display)}">
        <div class="ag-cs-codex-fill"></div>
        <div class="ag-cs-codex-energy"><div class="ag-cs-codex-sweep"></div></div>
        <div class="ag-cs-codex-stars">${starsHtml}</div>
        ${ticksHtml}
        <div class="ag-cs-codex-knob"></div>
      </div>
    `;

    const valEl = pop.querySelector('.ag-cs-codex-value');
    const track = pop.querySelector('.ag-cs-codex-track');
    const fillEl = pop.querySelector('.ag-cs-codex-fill');
    const energyEl = pop.querySelector('.ag-cs-codex-energy');
    const starsEl = pop.querySelector('.ag-cs-codex-stars');
    const knobEl = pop.querySelector('.ag-cs-codex-knob');
    const tickEls = Array.from(pop.querySelectorAll('.ag-cs-codex-tick'));
    const starTrackEls = Array.from(pop.querySelectorAll('.ag-cs-codex-star'));
    const starDotEls = Array.from(pop.querySelectorAll('.ag-cs-codex-star-dot'));

    const updateStarRates = (pct) => {
      const rate = motionReduced()
        ? Math.max(0.25, effortCore.codexSpeedFor(pct) / 2.6)
        : effortCore.codexSpeedFor(pct);
      if (lastStarRate >= 0 && Math.abs(rate - lastStarRate) < 0.06) return;
      lastStarRate = rate;
      if (!starAnimCache) {
        starAnimCache = starTrackEls.map((el) => {
          try {
            const list = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
            return list && list.length > 0 ? list : null;
          } catch {
            return null;
          }
        });
      }
      for (let i = 0; i < starAnimCache.length; i += 1) {
        const anims = starAnimCache[i];
        if (!anims) continue;
        for (let a = 0; a < anims.length; a += 1) {
          try {
            anims[a].playbackRate = rate;
          } catch {}
        }
      }
    };

    const resolveKnobPx = (pct) => {
      const trackW = dragMetrics ? dragMetrics.trackW : track ? track.clientWidth || 0 : 0;
      if (trackW > effortCore.CODEX_KNOB_SIZE) {
        return effortCore.CODEX_KNOB_RADIUS + effortCore.codexClamp01(pct) * (trackW - effortCore.CODEX_KNOB_SIZE);
      }
      return -1;
    };

    const applyShown = (shownPct, displayIdx) => {
      const clampedPct = effortCore.codexClamp01(shownPct);
      const safeIdx = Math.max(0, Math.min(count - 1, displayIdx));
      const st = steps[safeIdx] || steps[0];
      const energy = effortCore.codexEnergyFor(clampedPct);
      const knobPx = resolveKnobPx(clampedPct);
      const knobOffset = knobPx >= 0 ? `${knobPx.toFixed(2)}px` : effortCore.codexKnobOffsetOf(clampedPct);

      const energyFlag = energy > 0 ? '1' : '0';
      if (pop.getAttribute('data-energy') !== energyFlag) {
        pop.setAttribute('data-energy', energyFlag);
      }
      if (energy !== lastEnergy) {
        pop.style.setProperty('--ag-cs-codex-energy', energy.toFixed(3));
      }

      if (fillEl) {
        fillEl.style.width = knobOffset;
        const nextFillBg = effortCore.codexFillBackgroundFor(clampedPct);
        if (nextFillBg !== lastFillBg) {
          fillEl.style.background = nextFillBg;
          lastFillBg = nextFillBg;
        }
      }
      if (energyEl) {
        energyEl.style.width = knobOffset;
      }
      if (starsEl) {
        starsEl.style.width = knobOffset;
        if (energy > 0 || lastEnergy > 0) {
          starsEl.style.opacity = effortCore.codexStarLayerOpacityFor(clampedPct).toFixed(3);
        }
      }
      if (knobEl) {
        if (knobPx >= 0) {
          knobEl.style.left = '0px';
          knobEl.style.transform = `translate3d(${knobPx.toFixed(2)}px, 0, 0)`;
        } else {
          knobEl.style.transform = '';
          knobEl.style.left = knobOffset;
        }
      }

      if (energy > 0 || lastEnergy > 0) {
        const progress = effortCore.codexStarProgressFor(clampedPct, count);
        const glow = 0.45 + 0.55 * progress;
        for (let s = 0; s < starDotEls.length; s += 1) {
          const dot = starDotEls[s];
          const reveal = effortCore.codexParticleReveal(s, progress, starDotEls.length);
          const bright = effortCore.codexStarBrightnessFor(s) * glow;
          dot.style.setProperty('--ag-cs-codex-b', bright.toFixed(3));
          dot.style.opacity = reveal.toFixed(3);
        }
        if (energy > 0) updateStarRates(clampedPct);
      }
      lastEnergy = energy;

      if (safeIdx !== lastRenderedIdx) {
        lastRenderedIdx = safeIdx;
        for (let t = 0; t < tickEls.length; t += 1) {
          tickEls[t].setAttribute('data-on', t <= safeIdx ? '1' : '0');
        }
        if (valEl && st && valEl.textContent !== st.display) {
          valEl.textContent = st.display;
        }
        if (track && st) {
          track.setAttribute('aria-valuenow', String(safeIdx));
          track.setAttribute('aria-valuetext', st.display);
        }
      }
      if (valEl && st) {
        const nextColor = effortCore.codexValueColorFor(clampedPct, st);
        if (nextColor !== lastValColor) {
          valEl.style.color = nextColor;
          lastValColor = nextColor;
        }
      }
    };

    const tickMotion = (now) => {
      if (!pop.isConnected || openEffortPop !== pop) {
        codexMotionRaf = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastAt) / 1000));
      lastAt = now;
      effortCore.codexMotionStep(motion, dt);
      shownIdx = dragging ? effortCore.codexIndexFromPct(motion.x, count) : snapTargetIdx;
      applyShown(motion.x, shownIdx);
      if (dragging || (!effortCore.codexMotionSettled(motion) && !motionReduced())) {
        codexMotionRaf = requestAnimationFrame(tickMotion);
      } else {
        motion.x = motion.target;
        motion.v = 0;
        motion.a = 0;
        shownIdx = snapTargetIdx;
        applyShown(motion.target, snapTargetIdx);
        codexMotionRaf = 0;
      }
    };

    const ensureMotionLoop = () => {
      // Never cancel an already-scheduled rAF frame during drag: doing so starves the spring
      // integrator on high-polling-rate mice (125-1000Hz).
      if (codexMotionRaf) return;
      lastAt = performance.now();
      codexMotionRaf = requestAnimationFrame(tickMotion);
    };

    const setTarget = (targetPct, nextIdx, commit) => {
      const clampedTarget = effortCore.codexClamp01(targetPct);
      const boundedIdx = Math.max(0, Math.min(count - 1, nextIdx));
      snapTargetIdx = boundedIdx;
      motion.target = clampedTarget;

      if (commit) {
        currentIdx = boundedIdx;
        const st = steps[boundedIdx];
        if (st) {
          ctx.selectStep(st, (resolvedDisplay) => {
            if (!pop.isConnected || openEffortPop !== pop) return;
            if (resolvedDisplay && valEl && resolvedDisplay !== valEl.textContent) {
              valEl.textContent = resolvedDisplay;
            }
          });
        }
      }

      const trackW = dragMetrics ? dragMetrics.trackW : track ? track.clientWidth || 0 : 0;
      if (motionReduced() || trackW <= 0 || typeof requestAnimationFrame !== 'function') {
        cancelCodexMotionRaf();
        motion.x = clampedTarget;
        motion.v = 0;
        motion.a = 0;
        shownIdx = boundedIdx;
        applyShown(clampedTarget, boundedIdx);
      } else {
        if (!dragging) {
          shownIdx = boundedIdx;
          applyShown(motion.x, boundedIdx);
        }
        ensureMotionLoop();
      }
    };

    pop._syncEffortKnob = () => applyShown(motion.x, shownIdx);
    applyShown(initPct, currentIdx);

    if (track) {
      const captureTrackMetrics = () => {
        const r = track.getBoundingClientRect();
        const trackW = track.clientWidth || r.width || 1;
        const zoomScale = trackW > 0 && r.width > 0 ? r.width / trackW : 1;
        dragMetrics = { left: r.left, trackW, zoomScale: zoomScale || 1 };
      };
      const pctFromClientX = (clientX) => {
        const m = dragMetrics;
        const left = m ? m.left : track.getBoundingClientRect().left;
        const trackW = m ? m.trackW : track.clientWidth || track.getBoundingClientRect().width || 1;
        const zoomScale = m ? m.zoomScale : (trackW > 0 && track.getBoundingClientRect().width > 0 ? track.getBoundingClientRect().width / trackW : 1);
        const localX = (clientX - left) / (zoomScale || 1);
        const usable = Math.max(1, trackW - effortCore.CODEX_KNOB_SIZE);
        return effortCore.codexClamp01((localX - effortCore.CODEX_KNOB_RADIUS) / usable);
      };

      track.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        pointerActive = true;
        dragging = false;
        downClientX = ev.clientX;
        captureTrackMetrics();
        try {
          track.setPointerCapture(ev.pointerId);
        } catch {}
        const pct = pctFromClientX(ev.clientX);
        const idx = effortCore.codexIndexFromPct(pct, count);
        setTarget(pct, idx, false);
      });

      track.addEventListener('pointermove', (ev) => {
        if (!pointerActive) return;
        if (!dragging && Math.abs(ev.clientX - downClientX) >= effortCore.DRAG_THRESHOLD_PX) {
          dragging = true;
          track.classList.add('is-dragging');
        }
        if (!dragging) return;
        const pct = pctFromClientX(ev.clientX);
        const idx = effortCore.codexIndexFromPct(pct, count);
        snapTargetIdx = idx;
        motion.target = pct;
        if (motionReduced() || typeof requestAnimationFrame !== 'function') {
          motion.x = pct;
          shownIdx = idx;
          applyShown(pct, idx);
        } else {
          ensureMotionLoop();
        }
      });

      const finishPointer = (ev) => {
        if (!pointerActive) return;
        pointerActive = false;
        dragging = false;
        track.classList.remove('is-dragging');
        const isCommit = !ev || ev.type === 'pointerup';
        if (!isCommit) {
          dragMetrics = null;
          setTarget(effortCore.codexPctFromIndex(currentIdx, count), currentIdx, false);
          return;
        }
        const pct = pctFromClientX(ev.clientX);
        const idx = effortCore.codexIndexFromPct(pct, count);
        dragMetrics = null;
        setTarget(effortCore.codexPctFromIndex(idx, count), idx, true);
      };

      track.addEventListener('pointerup', finishPointer);
      track.addEventListener('pointercancel', finishPointer);
      track.addEventListener('lostpointercapture', finishPointer);
      track.addEventListener('keydown', (ev) => {
        let next = -1;
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(count - 1, currentIdx + 1);
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(0, currentIdx - 1);
        else if (ev.key === 'Home') next = 0;
        else if (ev.key === 'End') next = count - 1;
        if (next >= 0) {
          ev.preventDefault();
          setTarget(effortCore.codexPctFromIndex(next, count), next, true);
        }
      });
    }
  }

  function renderEffortPopoverContent(pop, modelBtn, badgeEl) {
    if (effortMatrixRaf) {
      cancelAnimationFrame(effortMatrixRaf);
      effortMatrixRaf = 0;
    }
    cancelCodexMotionRaf();
    const lang = getLang();
    const ui = uiText(lang);
    const dark = isDarkTheme();
    const styleMode = effortCore.normalizeEffortStyle(runtime.cfg.effortSliderStyle);
    const ctx = resolveModelEffortContext(modelBtn, badgeEl);
    pop.setAttribute('data-effort-style', styleMode);
    pop.setAttribute('data-effort-theme', dark ? 'dark' : 'light');
    pop._syncEffortKnob = null;

    if (styleMode === 'claude') {
      let currentIdx = ctx.selectedIdx;
      const count = ctx.steps.length;
      const maxIdx = Math.max(1, count - 1);
      let currentProgress = currentIdx / maxIdx;
      let matrixStartTime = performance.now();
      const matrixState = { field: null };
      let swapClearTimer = null;

      const step = ctx.steps[currentIdx] || ctx.steps[0];
      const isApex = currentIdx === count - 1;
      const pct = effortCore.computeEffortTintPercent(count, currentIdx);
      pop.style.setProperty('--ag-cs-effort-pct', (pct ?? 67) + '%');
      pop.style.setProperty('--ag-cs-effort-step-tint', step.tint);
      pop.style.setProperty('--ag-cs-effort-progress', currentProgress.toFixed(4));
      if (isApex) pop.setAttribute('data-effort-apex', '1');
      else pop.removeAttribute('data-effort-apex');

      const effortTitle = escapeHtml(ui.effortTitle || 'Reasoning effort');
      pop.innerHTML = `
        <div class="ag-cs-effort-head">
          <span class="ag-cs-effort-title">${effortTitle}</span>
          <span class="ag-cs-effort-value-slot">
            <span class="ag-cs-effort-value">${escapeHtml(step.display)}</span>
            <span class="ag-cs-effort-value-preview" aria-hidden="true"></span>
          </span>
        </div>
        <div class="ag-cs-effort-ends">
          <span>${escapeHtml(ui.effortFaster || 'Faster')}</span>
          <span>${escapeHtml(ui.effortSmarter || 'Smarter')}</span>
        </div>
        <div class="ag-cs-effort-track" role="slider" tabindex="0" aria-label="${effortTitle}" aria-valuemin="0" aria-valuemax="${maxIdx}" aria-valuenow="${currentIdx}" aria-valuetext="${escapeHtml(step.display)}">
          <div class="ag-cs-effort-groove">
            <div class="ag-cs-effort-fill"></div>
            <canvas class="ag-cs-effort-matrix"></canvas>
            <div class="ag-cs-effort-ticks">
              ${ctx.steps
                .map(
                  (s, idx) =>
                    `<span class="ag-cs-effort-tick${idx <= currentIdx ? ' is-reached' : ''}" style="left:calc(8px + ${(idx / maxIdx).toFixed(4)} * (100% - 16px))" data-tick-idx="${idx}" data-effort-id="${escapeHtml(s.id)}" title="${escapeHtml(s.display)}"></span>`
                )
                .join('')}
            </div>
          </div>
          <div class="ag-cs-effort-knob"></div>
        </div>
      `;

      const track = pop.querySelector('.ag-cs-effort-track');
      const slotEl = pop.querySelector('.ag-cs-effort-value-slot');
      const valEl = pop.querySelector('.ag-cs-effort-value');
      const previewEl = pop.querySelector('.ag-cs-effort-value-preview');
      const knobEl = pop.querySelector('.ag-cs-effort-knob');
      const canvas = pop.querySelector('.ag-cs-effort-matrix');
      const tickEls = Array.from(pop.querySelectorAll('.ag-cs-effort-tick'));

      let claudeDragRect = null;
      let claudeDragTrackW = 0;
      let claudeHasRendered = false;

      const positionKnob = (prog, instant = false) => {
        if (!knobEl) return;
        const applyCoords = () => {
          const trackW = claudeDragTrackW > 0 ? claudeDragTrackW : track ? (track.clientWidth || 0) : 0;
          const span = trackW > 16 ? trackW - 16 : 0;
          if (span > 0) {
            knobEl.style.left = '';
            knobEl.style.setProperty('--ag-cs-knob-x', `${(prog * span).toFixed(2)}px`);
          } else {
            knobEl.style.setProperty('--ag-cs-knob-x', '0px');
            knobEl.style.left = `calc(${prog.toFixed(4)} * (100% - 16px))`;
          }
        };
        if (instant) {
          knobEl.style.transition = 'none';
          applyCoords();
          if (knobEl.isConnected) void knobEl.offsetWidth;
          knobEl.style.transition = '';
        } else {
          applyCoords();
        }
      };
      pop._syncEffortKnob = (instant = false) => positionKnob(currentProgress, instant);

      const animateValueSwap = (prevIdx, nextIdx, nextText) => {
        if (!valEl) return;
        const prevText = valEl.textContent || '';
        if (prevText === nextText) return;
        if (slotEl && previewEl && !motionReduced() && prevIdx !== nextIdx) {
          previewEl.textContent = prevText;
          valEl.textContent = nextText;
          slotEl.removeAttribute('data-swap-dir');
          void slotEl.offsetWidth;
          slotEl.setAttribute('data-swap-dir', nextIdx > prevIdx ? 'up' : 'down');
          if (swapClearTimer) clearTimeout(swapClearTimer);
          swapClearTimer = setTimeout(() => {
            if (slotEl.isConnected) slotEl.removeAttribute('data-swap-dir');
          }, 170);
        } else {
          valEl.textContent = nextText;
        }
      };

      const stepLoop = () => {
        if (!pop.isConnected || openEffortPop !== pop) {
          effortMatrixRaf = 0;
          return;
        }
        const st = ctx.steps[currentIdx];
        const apex = currentIdx === count - 1;
        paintEffortMatrixCanvas(canvas, st, apex, matrixStartTime, matrixState);
        if (apex && !motionReduced()) {
          effortMatrixRaf = requestAnimationFrame(stepLoop);
        } else {
          effortMatrixRaf = 0;
        }
      };

      const updateVisual = (prog, idx, commit) => {
        const prevIdx = currentIdx;
        const wasApex = prevIdx === count - 1;
        currentProgress = Math.max(0, Math.min(1, prog));
        currentIdx = Math.max(0, Math.min(count - 1, idx));
        const st = ctx.steps[currentIdx];
        const apex = currentIdx === count - 1;
        const stepChanged = !claudeHasRendered || currentIdx !== prevIdx;
        claudeHasRendered = true;

        pop.style.setProperty('--ag-cs-effort-progress', currentProgress.toFixed(4));
        positionKnob(currentProgress);

        if (stepChanged) {
          const nextPct = effortCore.computeEffortTintPercent(count, currentIdx);
          pop.style.setProperty('--ag-cs-effort-pct', (nextPct ?? 67) + '%');
          pop.style.setProperty('--ag-cs-effort-step-tint', st.tint);
          if (apex) pop.setAttribute('data-effort-apex', '1');
          else pop.removeAttribute('data-effort-apex');
          animateValueSwap(prevIdx, currentIdx, st.display);
          if (track) {
            track.setAttribute('aria-valuenow', String(currentIdx));
            track.setAttribute('aria-valuetext', st.display);
          }
          tickEls.forEach((tk, i) => {
            if (i <= currentIdx) tk.classList.add('is-reached');
            else tk.classList.remove('is-reached');
          });
          if (apex && !wasApex) {
            matrixStartTime = performance.now();
          }
          paintEffortMatrixCanvas(canvas, st, apex, matrixStartTime, matrixState);
          if (apex && !effortMatrixRaf && !motionReduced()) {
            effortMatrixRaf = requestAnimationFrame(stepLoop);
          } else if (!apex && effortMatrixRaf) {
            cancelAnimationFrame(effortMatrixRaf);
            effortMatrixRaf = 0;
          }
        }
        if (commit) {
          ctx.selectStep(st, (resolvedDisplay) => {
            if (!resolvedDisplay || ctx.steps[currentIdx] !== st) return;
            st.display = resolvedDisplay;
            if (valEl && valEl.isConnected) valEl.textContent = resolvedDisplay;
            if (track && track.isConnected) track.setAttribute('aria-valuetext', resolvedDisplay);
            if (tickEls[currentIdx]) tickEls[currentIdx].setAttribute('title', resolvedDisplay);
          });
        }
      };

      positionKnob(currentProgress, true);
      paintEffortMatrixCanvas(canvas, step, isApex, matrixStartTime, matrixState);
      if (isApex && !motionReduced()) {
        effortMatrixRaf = requestAnimationFrame(stepLoop);
      }

      let lastPointerCommitAt = 0;

      tickEls.forEach((tk) => {
        tk.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (ev.detail > 0 && performance.now() - lastPointerCommitAt < 300) return;
          const idx = Number(tk.getAttribute('data-tick-idx') || 0);
          updateVisual(idx / maxIdx, idx, true);
        });
      });

      if (track) {
        let pointerActive = false;
        let dragging = false;
        let downClientX = 0;
        let lastIdx = currentIdx;
        let pendingMoveX = null;
        let claudeDragRaf = 0;

        const resolvePointer = (clientX, applyDamping) => {
          const r = claudeDragRect || track.getBoundingClientRect();
          const span = Math.max(1, r.width - 16);
          const rawX = Math.max(0, Math.min(span, clientX - r.left - 8));
          const visualX = applyDamping ? effortCore.dampTravel(rawX, span, count) : rawX;
          const prog = visualX / span;
          const nearest = effortCore.nearestStepIndex(rawX, span, count);
          return { prog, nearest };
        };

        const flushDragMove = () => {
          claudeDragRaf = 0;
          if (!pointerActive || !dragging || pendingMoveX === null) return;
          const x = pendingMoveX;
          pendingMoveX = null;
          const { prog, nearest } = resolvePointer(x, true);
          lastIdx = nearest;
          updateVisual(prog, nearest, false);
        };

        track.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          pointerActive = true;
          dragging = false;
          downClientX = ev.clientX;
          lastIdx = currentIdx;
          claudeDragRect = track.getBoundingClientRect();
          claudeDragTrackW = track.clientWidth || claudeDragRect.width || 0;
          try {
            track.setPointerCapture(ev.pointerId);
          } catch {}
          const { prog, nearest } = resolvePointer(ev.clientX, true);
          lastIdx = nearest;
          updateVisual(prog, nearest, false);
        });
        track.addEventListener('pointermove', (ev) => {
          if (!pointerActive) return;
          if (!dragging && Math.abs(ev.clientX - downClientX) >= effortCore.DRAG_THRESHOLD_PX) {
            dragging = true;
            track.classList.add('is-dragging');
            knobEl?.setAttribute('data-dragging', '1');
          }
          if (!dragging) return;
          pendingMoveX = ev.clientX;
          if (typeof requestAnimationFrame === 'function') {
            if (!claudeDragRaf) claudeDragRaf = requestAnimationFrame(flushDragMove);
          } else {
            flushDragMove();
          }
        });
        const finishDrag = (ev) => {
          if (!pointerActive) return;
          pointerActive = false;
          if (claudeDragRaf && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(claudeDragRaf);
            claudeDragRaf = 0;
          }
          const hadPendingMove = pendingMoveX !== null;
          pendingMoveX = null;
          const wasDragging = dragging;
          dragging = false;
          track.classList.remove('is-dragging');
          knobEl?.removeAttribute('data-dragging');
          const isCommit = !ev || ev.type === 'pointerup';
          if (!isCommit) {
            claudeDragRect = null;
            claudeDragTrackW = 0;
            updateVisual(currentIdx / maxIdx, currentIdx, false);
            return;
          }
          const { nearest } = resolvePointer(ev.clientX, false);
          claudeDragRect = null;
          claudeDragTrackW = 0;
          const finalIdx = wasDragging && !hadPendingMove ? lastIdx : nearest;
          lastPointerCommitAt = performance.now();
          updateVisual(finalIdx / maxIdx, finalIdx, true);
        };
        track.addEventListener('pointerup', finishDrag);
        track.addEventListener('pointercancel', finishDrag);
        track.addEventListener('lostpointercapture', finishDrag);
        track.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            const next = Math.min(count - 1, currentIdx + 1);
            updateVisual(next / maxIdx, next, true);
          } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
            ev.preventDefault();
            const next = Math.max(0, currentIdx - 1);
            updateVisual(next / maxIdx, next, true);
          } else if (ev.key === 'Home') {
            ev.preventDefault();
            updateVisual(0, 0, true);
          } else if (ev.key === 'End') {
            ev.preventDefault();
            updateVisual(1, count - 1, true);
          }
        });
      }
    } else {
      renderCodexEffortPopover(pop, ctx, lang);
    }
  }

  function positionEffortPopover(pop, anchor) {
    if (!pop) return;
    let target = anchor && anchor.isConnected ? anchor : null;
    if (!target && openEffortCard && openEffortCard.isConnected) {
      target =
        openEffortCard.querySelector(
          '.ag-cs-effort-switch, [data-testid="model-selector-trigger"] .ag-cs-effort-badge, [data-testid="model-selector-trigger"]'
        ) || null;
    }
    if (!target) {
      target = document.querySelector('[data-testid="model-selector-trigger"] .ag-cs-effort-badge, [data-testid="model-selector-trigger"]');
    }
    if (!target) return;
    const aRect = target.getBoundingClientRect();
    const pRect = pop.getBoundingClientRect();
    const vw = window.innerWidth || 900;
    const left = Math.max(8, Math.min(vw - pRect.width - 8, aRect.left + aRect.width / 2 - pRect.width / 2));
    let top = aRect.top - pRect.height - 10;
    if (top < 8) top = aRect.bottom + 10;
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(Math.max(8, top)) + 'px';
  }

  function openEffortPopover(badgeEl, modelBtn) {
    if (!isEffortSliderEnabled()) {
      closeEffortPopover();
      return;
    }
    const anchor = badgeEl || modelBtn;
    if (!anchor) return;
    const resolvedModelBtn = modelBtn || anchor?.closest?.('[data-testid="model-selector-trigger"]') || null;
    if (!resolvedModelBtn || !resolvedModelBtn.isConnected || runtime.isModelButtonLocked(resolvedModelBtn)) {
      closeEffortPopover();
      return;
    }
    const isDockedAnchor = Boolean(anchor.classList && anchor.classList.contains('ag-cs-effort-switch'));
    const preCtx = resolveModelEffortContext(resolvedModelBtn, badgeEl);
    if (
      !preCtx.interactive ||
      (isDockedAnchor && (!preCtx.hasRealVariants || !preCtx.canCommitSelection || !Array.isArray(preCtx.steps) || preCtx.steps.length < 2))
    ) {
      return;
    }
    if (openEffortPop && (openEffortAnchor === anchor || (resolvedModelBtn && resolvedModelBtn.contains(openEffortAnchor)))) {
      closeEffortPopover();
      return;
    }
    closeEffortPopover();
    closeContextPopover();

    const pop = document.createElement('div');
    pop.className = 'ag-cs-effort-popover';
    pop.setAttribute('data-ag-no-i18n', '');
    openEffortPop = pop;
    openEffortAnchor = anchor;
    openEffortModelBtn = resolvedModelBtn;
    openEffortBadgeEl = badgeEl || null;
    openEffortCard =
      resolvedModelBtn?.closest?.('.surface-composer-card') ||
      anchor?.closest?.('.surface-composer-card') ||
      null;
    openEffortContextKey = preCtx.contextKey || '';
    if (isDockedAnchor) anchor.classList.add('is-open');
    document.body.appendChild(pop);
    renderEffortPopoverContent(pop, openEffortModelBtn, openEffortBadgeEl);
    positionEffortPopover(pop, anchor);
    if (typeof pop._syncEffortKnob === 'function') {
      pop._syncEffortKnob(true);
    }
  }

  return {
    closeEffortPopover, refreshOpenEffortPopover, getModelFiberProps, stripEffortBadgeSuffix,
    findModelEffortBadgeSpan, findNativeEffortSuffixSpan, clearInlineEffortBadge,
    positionEffortPopover, openEffortPopover, resolveModelEffortContext, effortShortLabel,
    get openEffortPop() { return openEffortPop; },
    get openEffortAnchor() { return openEffortAnchor; },
    get openEffortModelBtn() { return openEffortModelBtn; },
    get openEffortCard() { return openEffortCard; },
    get openEffortContextKey() { return openEffortContextKey; },
  };
});
