(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createMascotAndBadges(runtime) {
  const {
    usageCore, mascotCore, crabAssets, geminiMascotAssets, cornerDotsCore, isUsageStatsEnabled, setTimeout, clearTimeout,
    requestAnimationFrame, cancelAnimationFrame, getLang,
    uiText, fmtBucketReset, fmtBucketResetCompact, sameCascadeId, motionReduced, activeTrajCache,
    getKnownMaxContextForCard, knownModelMaxCtx, normalizeModelCtxKey, createEmptyConvoData, resolveCardConvoData, closeContextPopover,
    formatCompactK, escapeHtml, getRingTelemetryForCard, fillCompactCommand, ringDasharray,
    singleRingSvg, dualRingSvg, quotaTag, quotaBucketLabelHtml, compactQuotaHtml, openContextPopover,
    getDomConvoSignal, scheduleSync, normalizeCascadeId,
  } = runtime;

  // Icons adapted from Lucide (https://lucide.dev), ISC License
  const TB_ICON_ATTRS = 'class="ag-cs-tb-ico %CLS%" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const ICON_TOOL_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-tool')}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;
  const ICON_SPEED_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-speed')}><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>`;
  const ICON_BOT_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-bot')}><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>`;
  const ICON_CACHE_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-cache')}><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>`;

  // Original MIT pixel-art Santa hat (19x10 logical grid, rendered 2x at 38x20 to match Clawd & Gemini Pixel Cat)
  const HOLIDAY_HAT_SVG =
    '<svg class="ag-cs-crab-hat-svg" viewBox="0 0 19 10" width="38" height="20" shape-rendering="crispEdges" aria-hidden="true">' +
    '<path fill="#dc2626" d="M7 0h6v1h-6zM5 1h2v1h-2zM9 1h6v1h-6zM4 2h3v1h-3zM8 2h8v1h-8zM3 3h2v1h-2zM6 3h10v1h-10zM2 4h2v1h-2zM7 4h9v1h-9zM7 5h9v1h-9zM8 6h8v1h-8z"/>' +
    '<path fill="#f87171" d="M7 1h2v1h-2zM7 2h1v1h-1z"/>' +
    '<path fill="#991b1b" d="M5 3h1v1h-1zM16 3h1v1h-1zM4 4h1v1h-1zM16 4h1v1h-1zM16 5h2v1h-2zM7 6h1v1h-1zM16 6h2v1h-2z"/>' +
    '<path fill="#fffcf5" d="M1 6h2v1h-2zM0 7h2v1h-2zM6 7h13v1h-13zM6 8h13v1h-13zM7 9h11v1h-11z"/>' +
    '<path fill="#d6cec2" d="M1 5h2v1h-2zM0 6h1v1h-1zM3 6h1v1h-1zM2 7h2v1h-2zM1 8h2v1h-2zM6 9h1v1h-1zM18 9h1v1h-1z"/>' +
    '</svg>';

  const HOLIDAY_HAT_BURST_ITEMS = [
    { emoji: '\u{1F381}', dx: -26, dy: -36, rot: -16, size: 13, delay: 0, dur: 760 },
    { emoji: '\u{1F384}', dx: 24, dy: -34, rot: 14, size: 13, delay: 25, dur: 780 },
    { emoji: '\u2744\uFE0F', dx: -12, dy: -46, rot: -20, size: 11, delay: 40, dur: 820 },
    { emoji: '\u2728', dx: 12, dy: -44, rot: 18, size: 11, delay: 15, dur: 700 },
    { emoji: '\u{1F389}', dx: 0, dy: -50, rot: -8, size: 12, delay: 30, dur: 760 },
    { emoji: '\u2728', dx: -32, dy: -22, rot: -12, size: 10, delay: 50, dur: 660 },
  ];

  // ── Pixel mascot player ───────────────────────────────────────────────
  function isMascotEnabled() {
    return runtime.cfg.mascot === 'crab' || runtime.cfg.mascot === 'gemini';
  }

  let crabState = {
    root: null,
    sprite: null,
    strip: null,
    hatEl: null,
    hatSvgEl: null,
    hatAnim: null,
    hatFrameAnim: null,
    hatBurstEl: null,
    hatBurstAnims: [],
    hatBurstTimer: null,
    stage: mascotCore.freshStage(Date.now()),
    wasRunning: false,
    cascadeId: '',
    anchor: null,
  };

  function clearMascotHatEffects() {
    if (crabState.hatAnim) {
      try { crabState.hatAnim.cancel(); } catch {}
      crabState.hatAnim = null;
    }
    if (crabState.hatFrameAnim) {
      try { crabState.hatFrameAnim.cancel(); } catch {}
      crabState.hatFrameAnim = null;
    }
    if (crabState.hatBurstTimer) {
      clearTimeout(crabState.hatBurstTimer);
      crabState.hatBurstTimer = null;
    }
    if (crabState.hatBurstAnims.length) {
      for (const a of crabState.hatBurstAnims) {
        try { a.cancel(); } catch {}
      }
      crabState.hatBurstAnims = [];
    }
    if (crabState.hatBurstEl) {
      try { crabState.hatBurstEl.remove(); } catch {}
      crabState.hatBurstEl = null;
    }
  }

  function animateMascotHat(hop) {
    const svg = crabState.hatSvgEl;
    if (!svg || motionReduced() || typeof svg.animate !== 'function') return;
    if (crabState.hatAnim) {
      try { crabState.hatAnim.cancel(); } catch {}
      crabState.hatAnim = null;
    }
    const frames = hop
      ? [
          { transform: 'rotate(0deg) scale(1)', offset: 0 },
          { transform: 'rotate(-12deg) scale(1.06, 0.94)', offset: 0.22 },
          { transform: 'rotate(10deg) scale(0.97, 1.04)', offset: 0.52 },
          { transform: 'rotate(-6deg) scale(1.03, 0.97)', offset: 0.78 },
          { transform: 'rotate(0deg) scale(1)', offset: 1 },
        ]
      : [
          { transform: 'rotate(0deg)', offset: 0 },
          { transform: 'rotate(-10deg)', offset: 0.3 },
          { transform: 'rotate(7deg)', offset: 0.65 },
          { transform: 'rotate(0deg)', offset: 1 },
        ];
    const anim = svg.animate(frames, { duration: hop ? 500 : 420, easing: 'ease-in-out' });
    crabState.hatAnim = anim;
    const clear = () => { if (crabState.hatAnim === anim) crabState.hatAnim = null; };
    anim.onfinish = clear;
    anim.oncancel = clear;
  }

  function spawnMascotHatBurst() {
    if (!crabState.root || motionReduced()) return;
    if (crabState.hatBurstTimer) {
      clearTimeout(crabState.hatBurstTimer);
      crabState.hatBurstTimer = null;
    }
    for (const a of crabState.hatBurstAnims) {
      try { a.cancel(); } catch {}
    }
    crabState.hatBurstAnims = [];
    if (crabState.hatBurstEl) {
      try { crabState.hatBurstEl.remove(); } catch {}
      crabState.hatBurstEl = null;
    }
    const wrap = document.createElement('span');
    wrap.className = 'ag-cs-crab-hat-burst';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.setAttribute('data-ag-no-i18n', '');
    const anims = [];
    let maxEnd = 0;
    for (const item of HOLIDAY_HAT_BURST_ITEMS) {
      const p = document.createElement('span');
      p.className = 'ag-cs-crab-hat-particle';
      p.textContent = item.emoji;
      p.style.fontSize = `${item.size}px`;
      wrap.appendChild(p);
      if (typeof p.animate === 'function') {
        const anim = p.animate(
          [
            { transform: 'translate(-50%, -50%) scale(0.3) rotate(0deg)', opacity: 0, offset: 0 },
            { transform: `translate(calc(-50% + ${Math.round(item.dx * 0.65)}px), calc(-50% + ${Math.round(item.dy * 0.72)}px)) scale(1.08) rotate(${Math.round(item.rot * 0.6)}deg)`, opacity: 1, offset: 0.28 },
            { transform: `translate(calc(-50% + ${item.dx}px), calc(-50% + ${item.dy}px)) scale(1) rotate(${item.rot}deg)`, opacity: 0.95, offset: 0.65 },
            { transform: `translate(calc(-50% + ${Math.round(item.dx * 1.12)}px), calc(-50% + ${Math.round(item.dy * 1.1)}px)) scale(0.82) rotate(${Math.round(item.rot * 1.2)}deg)`, opacity: 0, offset: 1 },
          ],
          { duration: item.dur, delay: item.delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
        );
        anims.push(anim);
      }
      if (item.delay + item.dur > maxEnd) maxEnd = item.delay + item.dur;
    }
    crabState.root.appendChild(wrap);
    crabState.hatBurstEl = wrap;
    crabState.hatBurstAnims = anims;
    crabState.hatBurstTimer = setTimeout(() => {
      crabState.hatBurstTimer = null;
      crabState.hatBurstAnims = [];
      if (crabState.hatBurstEl === wrap) {
        try { wrap.remove(); } catch {}
        crabState.hatBurstEl = null;
      }
    }, Math.max(200, maxEnd + 60));
  }

  function buildMascotHolidayHat() {
    const hat = document.createElement('span');
    hat.className = 'ag-cs-crab-hat';
    hat.setAttribute('data-testid', 'ag-cs-mascot-holiday-hat');
    hat.setAttribute('data-ag-no-i18n', '');
    hat.innerHTML = HOLIDAY_HAT_SVG;
    const svg = hat.firstElementChild;
    hat.addEventListener('pointerenter', () => {
      animateMascotHat(false);
    });
    hat.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    hat.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const now = Date.now();
      crabState.stage.quietSince = now;
      crabState.stage.asleep = false;
      mascotCore.takeMoment(crabState.stage, 'attention', now);
      stepCrab();
      animateMascotHat(true);
      spawnMascotHatBurst();
    });
    return { hat, svg };
  }

  function syncMascotHatAnimation(sheet, changingSkin) {
    const hat = crabState.hatEl;
    const { stage } = crabState;
    if (!hat || !stage.current || !sheet) return;
    const { key, mode } = stage.current;
    const skin = runtime.cfg.mascot;
    const frameTransform = typeof mascotCore.hatFrameTransform === 'function'
      ? (f) => mascotCore.hatFrameTransform(skin, key, f)
      : () => 'translate(0px, 0px) rotate(0deg)';
    const still = typeof hat.animate !== 'function' || (motionReduced() && !stage.reaction);
    const effect = crabState.hatFrameAnim?.effect;
    if (crabState.hatFrameAnim && (still || !changingSkin || !effect?.setKeyframes || !effect.updateTiming)) {
      try { crabState.hatFrameAnim.cancel(); } catch {}
      crabState.hatFrameAnim = null;
    }
    if (still) {
      hat.style.transform = frameTransform(sheet.still);
      return;
    }
    hat.style.transform = '';
    const keyframes = [];
    const duration = sheet.frames * crabAssets.CRAB_FRAME_MS;
    for (let f = 0; f < sheet.frames; f++) {
      keyframes.push({
        offset: f / sheet.frames,
        transform: frameTransform(f),
        easing: 'steps(1)',
      });
    }
    keyframes.push({
      offset: 1,
      transform: frameTransform(mode === 'loop' ? 0 : sheet.frames - 1),
    });
    if (crabState.hatFrameAnim) {
      effect.setKeyframes(keyframes);
      effect.updateTiming({ duration });
      if (stage.animation && stage.animation.startTime != null && crabState.hatFrameAnim.startTime !== stage.animation.startTime) {
        try { crabState.hatFrameAnim.startTime = stage.animation.startTime; } catch {}
      }
      return;
    }
    const hatAnim = hat.animate(keyframes, {
      duration,
      iterations: mode === 'loop' ? Infinity : 1,
      fill: 'forwards',
    });
    if (stage.animation) {
      try {
        if (stage.animation.startTime != null) hatAnim.startTime = stage.animation.startTime;
        else if (typeof stage.animation.currentTime === 'number' && Number.isFinite(stage.animation.currentTime)) {
          hatAnim.currentTime = stage.animation.currentTime;
        }
      } catch {}
    }
    if (document.hidden && mode === 'loop' && typeof hatAnim.pause === 'function') {
      try { hatAnim.pause(); } catch {}
    }
    crabState.hatFrameAnim = hatAnim;
  }

  function syncMascotHolidayHat() {
    if (!crabState.root) return;
    const active = Boolean(
      typeof mascotCore.isHolidayHatSeason === 'function' && mascotCore.isHolidayHatSeason(new Date())
    );
    if (!active) {
      clearMascotHatEffects();
      if (crabState.hatEl) {
        try { crabState.hatEl.remove(); } catch {}
        crabState.hatEl = null;
        crabState.hatSvgEl = null;
      }
      if (crabState.root.hasAttribute('data-holiday-hat')) {
        crabState.root.removeAttribute('data-holiday-hat');
      }
      return;
    }
    let mountedFresh = false;
    if (!crabState.hatEl) {
      const built = buildMascotHolidayHat();
      crabState.hatEl = built.hat;
      crabState.hatSvgEl = built.svg;
      mountedFresh = true;
    }
    if (crabState.hatEl.parentElement !== crabState.root) {
      crabState.root.appendChild(crabState.hatEl);
      mountedFresh = true;
    }
    if (crabState.root.getAttribute('data-holiday-hat') !== '1') {
      crabState.root.setAttribute('data-holiday-hat', '1');
    }
    if (mountedFresh && crabState.stage.current) {
      const base = crabAssets.CRAB_SHEETS[crabState.stage.current.key];
      if (base) syncMascotHatAnimation(base, false);
    }
  }

  function playCrabAnimation(sheet, changingSkin) {
    const { stage, strip } = crabState;
    const { key, mode } = stage.current;
    const still = typeof strip.animate !== 'function' || (motionReduced() && !stage.reaction);
    const effect = stage.animation?.effect;
    if (stage.animation && (still || !changingSkin || !effect?.setKeyframes || !effect.updateTiming)) {
      stage.animation.cancel();
      stage.animation = null;
    }
    if (still) {
      strip.style.transform = mascotCore.frameOffset(sheet, sheet.still, crabAssets.CRAB_GUTTER);
      syncMascotHatAnimation(sheet, changingSkin);
      return;
    }
    strip.style.transform = '';
    const keyframes = [];
    const duration = sheet.frames * crabAssets.CRAB_FRAME_MS;
    for (let f = 0; f < sheet.frames; f++) {
      keyframes.push({
        offset: f / sheet.frames,
        transform: mascotCore.frameOffset(sheet, f, crabAssets.CRAB_GUTTER),
        easing: 'steps(1)',
      });
    }
    keyframes.push({
      offset: 1,
      transform: mascotCore.frameOffset(sheet, mode === 'loop' ? 0 : sheet.frames - 1, crabAssets.CRAB_GUTTER),
    });
    if (stage.animation) {
      // Resize the grid in place without losing the playhead or the finish listener.
      effect.setKeyframes(keyframes);
      effect.updateTiming({ duration });
      syncMascotHatAnimation(sheet, changingSkin);
      return;
    }
    const anim = strip.animate(keyframes, {
      duration,
      iterations: mode === 'loop' ? Infinity : 1,
      fill: 'forwards',
    });
    if (document.hidden && mode === 'loop' && typeof anim.pause === 'function') {
      try {
        anim.pause();
      } catch {}
    }
    crabState.stage.animation = anim;
    syncMascotHatAnimation(sheet, changingSkin);
    if (mode === 'once') {
      anim.finished.then(
        () => {
          if (crabState.stage.animation !== anim || !crabState.stage.current || crabState.stage.current.key !== key || crabState.stage.current.done) return;
          crabState.stage.current.done = true;
          mascotCore.finishStage(crabState.stage, key, Date.now(), Math.random);
          stepCrab();
        },
        () => {}
      );
    }
  }

  // Both skins share timing and the same baseline, but Gemini needs space
  // above the face for ears and to the right for the tail.
  function applyMascotSkin(changingSkin) {
    const { key } = crabState.stage.current;
    const skin = runtime.cfg.mascot;
    const urls = (skin === 'gemini' ? geminiMascotAssets : crabAssets.CRAB_SHEET_URLS)[key];
    const base = crabAssets.CRAB_SHEETS[key];
    const sheet = skin === 'gemini' ? { ...base, ...urls } : base;
    const [cw, ch] = mascotCore.cellSize(sheet, crabAssets.CRAB_GUTTER);
    const st = crabState.root.style;
    crabState.root.setAttribute('data-mascot', skin);
    st.setProperty('--ag-cs-mascot-sheet', `url("${urls.body}")`);
    st.setProperty('--ag-cs-crab-ink', `url("${urls.ink}")`);
    st.setProperty('--ag-cs-mascot-x', String(sheet.box[0]));
    st.setProperty('--ag-cs-mascot-y', String(sheet.box[1]));
    st.setProperty('--ag-cs-mascot-w', String(sheet.box[2]));
    st.setProperty('--ag-cs-mascot-h', String(sheet.box[3]));
    st.setProperty('--ag-cs-mascot-cell-w', String(cw));
    st.setProperty('--ag-cs-mascot-columns', '8');
    st.setProperty('--ag-cs-mascot-strip-h', String(ch * Math.ceil(sheet.frames / 8)));
    playCrabAnimation(sheet, changingSkin);
  }

  function showCrabSheet(next, now) {
    const sheet = crabAssets.CRAB_SHEETS[next.key];
    if (!sheet || !crabState.root || !crabState.strip) return;
    crabState.stage.current = { key: next.key, mode: next.mode, priority: next.priority, start: now };
    if (crabState.stage.reaction && crabState.stage.reaction.key === next.key) {
      crabState.stage.reaction.fresh = false;
    }
    applyMascotSkin(false);
    crabState.root.setAttribute('data-animation', next.key);
    if (!crabState.root.hasAttribute('data-ready')) crabState.root.setAttribute('data-ready', '');
  }

  function stepCrab() {
    if (runtime.destroyed || !crabState.root || !crabState.strip) return;
    const now = Date.now();
    if (
      crabState.stage.current &&
      crabState.stage.current.mode === 'once' &&
      !crabState.stage.current.done &&
      now - crabState.stage.current.start >= (crabAssets.CRAB_SHEETS[crabState.stage.current.key]?.frames || 1) * crabAssets.CRAB_FRAME_MS
    ) {
      crabState.stage.current.done = true;
      mascotCore.finishStage(crabState.stage, crabState.stage.current.key, now, Math.random);
    }
    const next = mascotCore.decideStage(crabState.stage, now, crabState.stage.level, {
      extras: mascotCore.CRAB_EXTRAS,
      extrasAllowed: !motionReduced() && !document.hidden,
      random: Math.random,
    });
    const switching =
      !crabState.stage.current ||
      next.key !== crabState.stage.current.key ||
      (crabState.stage.reaction && crabState.stage.reaction.fresh);
    const settled = mascotCore.switchSettles(crabState.stage, next, now);
    if (switching && settled) {
      showCrabSheet(next, now);
    }
    if (crabState.stage.timer) clearTimeout(crabState.stage.timer);
    crabState.stage.timer = null;
    const at = mascotCore.nextDecisionAt(
      crabState.stage,
      now,
      switching && !settled,
      (k) => (crabAssets.CRAB_SHEETS[k]?.frames || 1) * crabAssets.CRAB_FRAME_MS
    );
    if (at !== Infinity) {
      crabState.stage.timer = setTimeout(() => {
        crabState.stage.timer = null;
        stepCrab();
      }, Math.max(0, at - now));
    }
  }

  function buildCrabNode() {
    const root = document.createElement('span');
    root.className = 'ag-cs-crab';
    root.setAttribute('aria-hidden', 'true');
    root.setAttribute('data-ag-no-i18n', '');
    const sprite = document.createElement('span');
    sprite.className = 'ag-cs-crab-sprite';
    const strip = document.createElement('span');
    strip.className = 'ag-cs-crab-strip';
    sprite.appendChild(strip);
    root.appendChild(sprite);

    const hit = document.createElement('span');
    hit.className = 'ag-cs-crab-hit';
    hit.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      crabState.stage.quietSince = Date.now();
      crabState.stage.press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, lifted: false };
      try {
        hit.setPointerCapture(ev.pointerId);
      } catch {}
    });
    hit.addEventListener('pointermove', (ev) => {
      const p = crabState.stage.press;
      if (!p || ev.pointerId !== p.id) return;
      if (typeof ev.buttons === 'number' && (ev.buttons & 1) === 0) {
        endPress(ev, false);
        return;
      }
      if (p.lifted) return;
      if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 4) return;
      p.lifted = true;
      crabState.stage.clicks = [];
      crabState.stage.reaction = { key: 'drag', mode: 'loop', fresh: true };
      stepCrab();
    });
    const endPress = (ev, allowPoke) => {
      const p = crabState.stage.press;
      if (!p || ev.pointerId !== p.id) return;
      const lifted = p.lifted;
      crabState.stage.press = null;
      try {
        if (typeof hit.releasePointerCapture === 'function') hit.releasePointerCapture(ev.pointerId);
      } catch {}
      if (lifted) {
        crabState.stage.reaction = null;
        stepCrab();
        return;
      }
      if (!allowPoke) return;
      const now = Date.now();
      if (crabState.stage.clicks.length > 0 && now - crabState.stage.clicks[crabState.stage.clicks.length - 1] > 450) {
        crabState.stage.clicks = [];
      }
      crabState.stage.clicks.push(now);
      if (crabState.stage.clicks.length >= 4) {
        crabState.stage.clicks = [];
        crabState.stage.reaction = { key: 'tickle', mode: 'once', fresh: true };
        stepCrab();
        return;
      }
      const box = hit.getBoundingClientRect();
      const key = ev.clientX - box.left < box.width / 2 ? 'poke-left' : 'poke-right';
      crabState.stage.reaction = { key, mode: 'once', fresh: true };
      stepCrab();
    };
    hit.addEventListener('pointerup', (ev) => endPress(ev, true));
    hit.addEventListener('pointercancel', (ev) => endPress(ev, false));
    hit.addEventListener('lostpointercapture', (ev) => endPress(ev, false));
    hit.addEventListener('click', (ev) => ev.stopPropagation());
    root.appendChild(hit);
    return { root, sprite, strip };
  }

  let lastConvoCrabView = null;

  function syncConvoCrabAttr(activeCard) {
    const nextView =
      activeCard && typeof activeCard.closest === 'function'
        ? activeCard.closest('[data-testid="conversation-view"]')
        : null;
    if (lastConvoCrabView && lastConvoCrabView !== nextView) {
      try {
        lastConvoCrabView.removeAttribute('data-ag-cs-convo-crab');
      } catch {}
      lastConvoCrabView = null;
    }
    if (nextView) {
      if (nextView.getAttribute('data-ag-cs-convo-crab') !== '1') {
        nextView.setAttribute('data-ag-cs-convo-crab', '1');
      }
      lastConvoCrabView = nextView;
    }
  }

  function clearCrabPress() {
    const p = crabState.stage?.press;
    if (!p) return;
    const hit = crabState.root?.querySelector?.('.ag-cs-crab-hit');
    try {
      if (hit && typeof hit.releasePointerCapture === 'function') hit.releasePointerCapture(p.id);
    } catch {}
    crabState.stage.press = null;
    if (crabState.stage.reaction?.key === 'drag') {
      crabState.stage.reaction = null;
      stepCrab();
    }
  }

  function syncCrabVisibility() {
    const anim = crabState.stage?.animation;
    const hatAnim = crabState.hatFrameAnim;
    try {
      if (document.hidden) {
        clearCrabPress();
        if (anim && anim.playState === 'running' && typeof anim.pause === 'function') anim.pause();
        if (hatAnim && hatAnim.playState === 'running' && typeof hatAnim.pause === 'function') hatAnim.pause();
      } else {
        if (anim && anim.playState === 'paused' && typeof anim.play === 'function') anim.play();
        if (hatAnim && hatAnim.playState === 'paused' && typeof hatAnim.play === 'function') hatAnim.play();
        if (!runtime.destroyed) scheduleSync();
      }
    } catch {}
  }

  function resetCrabStage() {
    const stage = crabState.stage;
    if (stage.timer) clearTimeout(stage.timer);
    if (stage.animation) stage.animation.cancel();
    if (crabState.hatFrameAnim) {
      try { crabState.hatFrameAnim.cancel(); } catch {}
      crabState.hatFrameAnim = null;
    }
    if (stage.press) {
      try { crabState.root?.querySelector('.ag-cs-crab-hit')?.releasePointerCapture?.(stage.press.id); } catch {}
    }
    crabState.wasRunning = false;
    crabState.stage = mascotCore.freshStage(Date.now());
  }

  function unmountCrab() {
    clearMascotHatEffects();
    resetCrabStage();
    if (crabState.root && crabState.root.parentElement) crabState.root.parentElement.removeChild(crabState.root);
    if (crabState.anchor) {
      crabState.anchor.removeAttribute('data-ag-cs-crab-anchor');
      crabState.anchor.removeAttribute('data-ag-cs-crab-lifted');
      crabState.anchor.style?.removeProperty?.('--ag-cs-crab-lift');
    }
    syncConvoCrabAttr(null);
    crabState.root = null;
    crabState.sprite = null;
    crabState.strip = null;
    crabState.hatEl = null;
    crabState.hatSvgEl = null;
    crabState.anchor = null;
    crabState.cascadeId = '';
  }

  function hasComposerRunControl(card) {
    const boxSelector = '[data-testid="agent-input-box"]';
    const viewSelector = '[data-testid="conversation-view"]';
    const excluded = '[hidden], [inert], [aria-hidden="true"], [data-visible="false"], .hidden, [contenteditable="true"]';
    const inputBox = card.closest(boxSelector);
    if (!card.isConnected || !inputBox || (!card.closest(viewSelector) && card.closest('.agy-home')) ||
        card.closest(excluded) || runtime.isOwnPluginNode(card)) return false;

    // A native stop in this card is positive evidence; a generic cancel label,
    // a descendant running-items panel, or a historical response isn't.
    for (const btn of card.querySelectorAll('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]')) {
      if (btn.closest(boxSelector) === inputBox && btn.closest('.surface-composer-card') === card &&
          !runtime.isOwnPluginNode(btn) && !btn.closest(excluded) &&
          !btn.closest('fieldset[disabled]') && !btn.disabled &&
          btn.getAttribute('aria-disabled') !== 'true') return true;
    }
    return false;
  }

  function syncCrab(activeCard, activeInfo, cascadeId = '') {
    if (!isMascotEnabled() || !activeCard) {
      unmountCrab();
      return;
    }
    if (crabState.root && (crabState.anchor !== activeCard || crabState.cascadeId !== cascadeId)) {
      resetCrabStage();
    }
    crabState.cascadeId = cascadeId;
    syncConvoCrabAttr(activeCard);
    let needsStep = false;
    if (!crabState.root) {
      const built = buildCrabNode();
      crabState.root = built.root;
      crabState.sprite = built.sprite;
      crabState.strip = built.strip;
      needsStep = true;
    } else if (crabState.stage.current && crabState.root.getAttribute('data-mascot') !== runtime.cfg.mascot) {
      applyMascotSkin(true);
    }
    if (crabState.root.parentElement !== activeCard) {
      if (crabState.anchor) crabState.anchor.removeAttribute('data-ag-cs-crab-anchor');
      activeCard.setAttribute('data-ag-cs-crab-anchor', 'composer');
      activeCard.appendChild(crabState.root);
      crabState.anchor = activeCard;
      needsStep = true;
    }
    syncMascotHolidayHat();
    const now = Date.now();
    const domRunning =
      !activeInfo?.hasError && !activeInfo?.isRunning && !activeInfo?.isThinking && hasComposerRunControl(activeCard);
    const effectiveInfo = mascotCore.resolveEffectiveActiveInfo(activeInfo, domRunning);
    // Removing a stop control also happens on cancel/navigation. Only the existing
    // trajectory-driven running edge can trigger the completion moment.
    const isRunning = Boolean(activeInfo?.isRunning);
    if (crabState.wasRunning && !isRunning) {
      mascotCore.takeMoment(crabState.stage, effectiveInfo?.hasError ? 'error' : 'attention', now);
      needsStep = true;
    }
    crabState.wasRunning = isRunning;
    const nextLevel = mascotCore.levelFromActiveInfo(effectiveInfo);
    if (!crabState.stage.level || crabState.stage.level.state !== nextLevel.state) {
      crabState.stage.level = nextLevel;
      needsStep = true;
    }
    if (needsStep || !crabState.stage.current) stepCrab();
  }

  // ── Claude Semantic Working Dots (Live Conversation Status Row) ────────
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DOTS_HIDDEN_ANCESTOR_SEL = '[hidden], [inert], [aria-hidden="true"], [data-visible="false"], .hidden';
  const DOTS_TAB_CONTENT_SEL =
    '[data-testid="side-question-tab-content"], [data-testid="subagent-tab-content"]';
  const DOTS_TAB_CONVO_SEL =
    '[data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-conversation"]';
  const DOTS_SECONDARY_SCOPE_SEL =
    '[data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]';
  const DOTS_PRIMARY_SCOPE_SEL = '[data-testid="conversation-view"], ' + DOTS_SECONDARY_SCOPE_SEL;
  const DOTS_EXPLICIT_HOST_SEL =
    'button[data-testid="tool-group-collapsible"], button[data-testid="thinking-collapsible-trigger"], button[data-testid="worked-for-collapsible"], [data-testid="agent-loading"]';
  const DOTS_SIDEBAR_EXCLUDE_SEL =
    '[data-testid="conversation-row-sidebar"], [data-testid="conversations-sidebar"]';
  const DOTS_FORBIDDEN_HOST_SEL =
    '[data-testid="conversation-view"], [data-testid="side-question-tab-content"], [data-testid="side-question-tab-conversation"], [data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"], [data-testid="conversation-row-sidebar"], [data-testid="conversations-sidebar"], [data-step-rows="true"], [data-step-index], [data-testid="agent-response"], [data-testid="planner-response-text"], .planner-response-text, .select-text, .prose, .markdown-body, ol, ul, li, pre, code';
  const DOTS_FORBIDDEN_ANCESTOR_SEL =
    '[data-testid="conversation-row-sidebar"], [data-testid="conversations-sidebar"], [data-testid="planner-response-text"], .planner-response-text, .prose, .markdown-body, pre, code';

  const EMPTY_WORKING_DOTS_STATE = Object.freeze({
    root: null,
    svg: null,
    dotEls: [],
    host: null,
    hiddenNativeIcon: null,
    engine: null,
    rafId: null,
    lastTs: 0,
    cascadeId: '',
    lastActiveInfo: null,
  });

  const workingDotsSlots = new Map(); // scope -> slot
  let workingDotsRafId = null;
  let workingDotsLastTs = 0;
  let anyWorkingDotsEverMounted = false;

  function dotsNowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  function isNodeHiddenForDots(el) {
    if (!el || el.isConnected === false) return true;
    if (typeof el.closest === 'function' && el.closest(DOTS_HIDDEN_ANCESTOR_SEL)) return true;
    if (typeof runtime.isHostViewHidden === 'function' && runtime.isHostViewHidden(el)) return true;
    return false;
  }

  function isInsideForbiddenDotsAncestor(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(DOTS_FORBIDDEN_ANCESTOR_SEL));
  }

  function isForbiddenDotsHost(el, scope) {
    if (!el || el === scope || el === document.body || el === document.documentElement) return true;
    if (runtime.isOwnPluginNode(el)) return true;
    if (typeof el.matches === 'function' && el.matches(DOTS_FORBIDDEN_HOST_SEL)) return true;
    if (isInsideForbiddenDotsAncestor(el)) return true;
    return false;
  }

  function findNearestCascadeScopeContainer(el) {
    let cascadeContainer = typeof el?.closest === 'function' ? el.closest('[data-cascade-id]') : null;
    while (
      cascadeContainer &&
      (cascadeContainer.matches?.('[data-testid="agent-input-box"], ' + DOTS_SIDEBAR_EXCLUDE_SEL + ', a, button') ||
        cascadeContainer.closest?.(DOTS_SIDEBAR_EXCLUDE_SEL))
    ) {
      cascadeContainer = cascadeContainer.parentElement?.closest?.('[data-cascade-id]') || null;
    }
    return cascadeContainer || null;
  }

  function resolveDotsScope(el) {
    if (!el || typeof el.closest !== 'function') return null;
    if (el.closest(DOTS_SIDEBAR_EXCLUDE_SEL)) return null;
    const hit = el.closest(DOTS_PRIMARY_SCOPE_SEL);
    if (hit) {
      if (typeof hit.matches === 'function' && hit.matches(DOTS_TAB_CONVO_SEL)) {
        const contentWrap = typeof hit.closest === 'function' ? hit.closest(DOTS_TAB_CONTENT_SEL) : null;
        if (
          contentWrap &&
          contentWrap.closest?.('[data-testid="conversation-view"]') === hit.closest?.('[data-testid="conversation-view"]')
        ) {
          return contentWrap;
        }
      }
      if (isSidePanelOnlyScope(hit)) {
        const innerCascade = findNearestCascadeScopeContainer(el);
        const insideHit =
          innerCascade &&
          innerCascade !== hit &&
          (typeof hit.contains === 'function'
            ? hit.contains(innerCascade)
            : Boolean(runtime.nodeContains?.(hit, innerCascade)));
        if (insideHit) return innerCascade;
      }
      return hit;
    }
    const cascadeContainer = findNearestCascadeScopeContainer(el);
    if (cascadeContainer) return cascadeContainer;
    return el.closest('[data-step-rows="true"]') || null;
  }

  function isSidePanelOnlyScope(scope) {
    return Boolean(
      scope &&
      typeof scope.matches === 'function' &&
      scope.matches('[data-testid="side-panel-v2"]') &&
      !scope.matches('[data-testid="conversation-view"], ' + DOTS_TAB_CONTENT_SEL + ', ' + DOTS_TAB_CONVO_SEL)
    );
  }

  function findVisibleShimmerInHost(host) {
    if (!host) return null;
    if (typeof host.querySelectorAll === 'function') {
      const shimmers = host.querySelectorAll('.animate-shimmer-text');
      for (let i = shimmers.length - 1; i >= 0; i -= 1) {
        if (!isNodeHiddenForDots(shimmers[i]) && !runtime.isOwnPluginNode(shimmers[i]) && !isInsideForbiddenDotsAncestor(shimmers[i])) {
          return shimmers[i];
        }
      }
      return null;
    }
    const first = host.querySelector?.('.animate-shimmer-text');
    return first && !isNodeHiddenForDots(first) && !runtime.isOwnPluginNode(first) && !isInsideForbiddenDotsAncestor(first)
      ? first
      : null;
  }

  function hasVisibleShimmerInHost(host) {
    return Boolean(findVisibleShimmerInHost(host));
  }

  function findWorkingDotsTargets() {
    const targets = new Map();
    if (typeof document.querySelectorAll !== 'function') return targets;

    const inScope = (el, scope) => {
      if (!el || isNodeHiddenForDots(el) || runtime.isOwnPluginNode(el)) return false;
      return resolveDotsScope(el) === scope;
    };

    const resolveStepRowHost = (shimmer, scope) => {
      const stepEl = typeof shimmer.closest === 'function' ? shimmer.closest('[data-step-index]') : null;
      if (!stepEl || !inScope(stepEl, scope)) return null;
      const tagged = shimmer.closest('[data-ag-cs-step-icon]');
      if (tagged && tagged !== stepEl && tagged.closest?.('[data-step-index]') === stepEl && inScope(tagged, scope)) {
        return tagged;
      }
      const groupRow = shimmer.closest('.group.flex.items-center');
      if (groupRow && groupRow !== stepEl && groupRow.closest?.('[data-step-index]') === stepEl && inScope(groupRow, scope)) {
        return groupRow;
      }
      const header = typeof runtime.findStepHeader === 'function' ? runtime.findStepHeader(stepEl) : null;
      if (header && header !== stepEl && inScope(header, scope)) {
        const containsShimmer =
          typeof header.contains === 'function'
            ? header.contains(shimmer)
            : Boolean(runtime.nodeContains?.(header, shimmer));
        if (containsShimmer) return header;
      }
      return null;
    };

    const shimmers = document.querySelectorAll('.animate-shimmer-text');
    for (let i = shimmers.length - 1; i >= 0; i -= 1) {
      const shimmer = shimmers[i];
      if (!shimmer || isNodeHiddenForDots(shimmer) || runtime.isOwnPluginNode(shimmer) || isInsideForbiddenDotsAncestor(shimmer)) {
        continue;
      }
      const scope = resolveDotsScope(shimmer);
      if (!scope || isNodeHiddenForDots(scope) || targets.has(scope)) continue;

      const explicitHost =
        typeof shimmer.closest === 'function' ? shimmer.closest(DOTS_EXPLICIT_HOST_SEL) : null;
      const stepRowHost = explicitHost ? null : resolveStepRowHost(shimmer, scope);
      let host = explicitHost || stepRowHost || null;

      if (!host) {
        if (isSidePanelOnlyScope(scope)) {
          const stepRows = typeof shimmer.closest === 'function' ? shimmer.closest('[data-step-rows="true"]') : null;
          if (!stepRows || resolveDotsScope(stepRows) !== scope) continue;
        }
        host = shimmer.parentElement;
      }

      if (host && inScope(host, scope) && !isForbiddenDotsHost(host, scope)) {
        targets.set(scope, {
          scope,
          host,
          shimmerText: String(shimmer.textContent || '').trim(),
          hostTestId: typeof host.getAttribute === 'function' ? host.getAttribute('data-testid') || '' : '',
        });
      }
    }

    const loadings = document.querySelectorAll('[data-testid="agent-loading"]');
    for (let i = loadings.length - 1; i >= 0; i -= 1) {
      const el = loadings[i];
      if (!el || isNodeHiddenForDots(el) || runtime.isOwnPluginNode(el)) continue;
      const scope = resolveDotsScope(el);
      if (!scope || isNodeHiddenForDots(scope) || targets.has(scope) || isForbiddenDotsHost(el, scope)) continue;
      targets.set(scope, {
        scope,
        host: el,
        shimmerText: String(el.textContent || '').trim(),
        hostTestId: 'agent-loading',
      });
    }

    return targets;
  }

  function normDotsCascadeId(raw) {
    if (typeof raw !== 'string') return '';
    return typeof normalizeCascadeId === 'function' ? normalizeCascadeId(raw) : raw.trim();
  }

  function readAcceptedCascadeIdFromObj(obj, acceptFn, preferChild = false) {
    if (!obj || typeof obj !== 'object') return '';
    const tryProp = (getter) => {
      let raw;
      try {
        raw = getter();
      } catch {
        return '';
      }
      const id = normDotsCascadeId(raw);
      if (!id) return '';
      return typeof acceptFn === 'function' ? acceptFn(id) : id;
    };
    if (preferChild) {
      return (
        tryProp(() => obj.childConversationId) ||
        tryProp(() => obj.cascadeId) ||
        tryProp(() => obj.conversationId) ||
        tryProp(() => obj.trajectory?.cascadeId) ||
        tryProp(() => obj.cascadeContext?.state?.agentStateProvider?.getState?.()?.conversationId) ||
        tryProp(() => obj.agentStateProvider?.getState?.()?.conversationId) ||
        ''
      );
    }
    return (
      tryProp(() => obj.cascadeId) ||
      tryProp(() => obj.conversationId) ||
      tryProp(() => obj.childConversationId) ||
      tryProp(() => obj.trajectory?.cascadeId) ||
      tryProp(() => obj.cascadeContext?.state?.agentStateProvider?.getState?.()?.conversationId) ||
      tryProp(() => obj.agentStateProvider?.getState?.()?.conversationId) ||
      ''
    );
  }

  function resolveScopeLocalCascadeId(scope, targetHost, primaryScope, primaryCascadeId) {
    if (!scope) return '';

    let ownedInputBox = null;
    if (typeof scope.querySelectorAll === 'function') {
      const boxes = scope.querySelectorAll('[data-testid="agent-input-box"]');
      for (let i = 0; i < boxes.length; i += 1) {
        if (resolveDotsScope(boxes[i]) === scope) {
          ownedInputBox = boxes[i];
          const boxId = normDotsCascadeId(boxes[i].getAttribute?.('data-cascade-id'));
          if (boxId) return boxId;
        }
      }
    }

    const scopeAttrId = normDotsCascadeId(scope.getAttribute?.('data-cascade-id'));
    if (scopeAttrId) return scopeAttrId;

    if (typeof scope.querySelectorAll === 'function') {
      const tabConvs = scope.querySelectorAll(DOTS_TAB_CONVO_SEL);
      for (let i = 0; i < tabConvs.length; i += 1) {
        if (resolveDotsScope(tabConvs[i]) !== scope) continue;
        const convId = normDotsCascadeId(tabConvs[i].getAttribute?.('data-cascade-id'));
        if (convId) return convId;
      }
    }

    if (typeof scope.matches === 'function' && scope.matches('[data-testid="conversation-view"]')) {
      const secondaryWrap = typeof scope.closest === 'function'
        ? scope.closest(DOTS_SECONDARY_SCOPE_SEL)
        : null;
      if (secondaryWrap) {
        const wrapId = normDotsCascadeId(secondaryWrap.getAttribute?.('data-cascade-id'));
        if (wrapId) return wrapId;
      }
    }

    const isSameId = (a, b) => (typeof sameCascadeId === 'function' ? sameCascadeId(a, b) : a === b);
    const isExplicitSecondaryNode = Boolean(
      (typeof scope.matches === 'function' && scope.matches(DOTS_SECONDARY_SCOPE_SEL)) ||
      (typeof scope.closest === 'function' && scope.closest(DOTS_SECONDARY_SCOPE_SEL)) ||
      (scope.hasAttribute?.('data-cascade-id') && !scope.matches?.('[data-testid="conversation-view"]'))
    );
    const isSecondaryScope = Boolean(
      isExplicitSecondaryNode ||
      (scope !== primaryScope && primaryScope && typeof primaryScope.contains === 'function' && primaryScope.contains(scope))
    );

    const acceptFiberId = (found) => {
      if (!found) return '';
      if (isSecondaryScope && primaryCascadeId && isSameId(found, primaryCascadeId)) {
        return '';
      }
      return found;
    };

    const readFromFiber = (el) => {
      if (!el || typeof el !== 'object') return '';
      let key = '';
      try {
        key = Object.keys(el).find((k) => k.startsWith('__reactFiber$')) || '';
      } catch {
        return '';
      }
      for (let f = key ? el[key] : null, d = 0; f && d < 40; f = f.return, d += 1) {
        const stateNode = f.stateNode;
        if (stateNode && stateNode.nodeType === 1) {
          if (stateNode === document.body || stateNode === document.documentElement) break;
          if (stateNode !== scope && typeof stateNode.matches === 'function') {
            if (stateNode.matches('[data-testid="conversation-view"]')) break;
            if (
              stateNode.matches(DOTS_SECONDARY_SCOPE_SEL) &&
              scope.matches?.(DOTS_SECONDARY_SCOPE_SEL)
            ) {
              break;
            }
          }
        }
        const acceptedProps =
          readAcceptedCascadeIdFromObj(f.memoizedProps, acceptFiberId, isSecondaryScope) ||
          readAcceptedCascadeIdFromObj(f.pendingProps, acceptFiberId, isSecondaryScope);
        if (acceptedProps) return acceptedProps;
        for (let ctx = f.dependencies && f.dependencies.firstContext; ctx; ctx = ctx.next) {
          const acceptedCtx = readAcceptedCascadeIdFromObj(ctx.memoizedValue, acceptFiberId, isSecondaryScope);
          if (acceptedCtx) return acceptedCtx;
        }
      }
      return '';
    };

    const targetStep =
      targetHost && typeof targetHost.closest === 'function' ? targetHost.closest('[data-step-index]') : null;
    const validTargetStep = targetStep && resolveDotsScope(targetStep) === scope ? targetStep : null;

    const seenSeeds = new Set();
    for (const seed of [ownedInputBox, targetHost, validTargetStep, scope]) {
      if (!seed || seenSeeds.has(seed)) continue;
      seenSeeds.add(seed);
      const id = readFromFiber(seed);
      if (id) return id;
    }

    if (typeof scope.querySelectorAll === 'function' && typeof extractFiberTurnContainer === 'function') {
      const resps = scope.querySelectorAll('[data-testid="agent-response"]');
      for (let i = 0; i < resps.length; i += 1) {
        if (resolveDotsScope(resps[i]) !== scope) continue;
        const tf = extractFiberTurnContainer(resps[i]);
        const accepted = acceptFiberId(normDotsCascadeId(tf?.cascadeId));
        if (accepted) return accepted;
      }
    }

    return '';
  }

  function createSvgEl(tag) {
    if (typeof document.createElementNS === 'function') {
      return document.createElementNS(SVG_NS, tag);
    }
    return document.createElement(tag);
  }

  function buildWorkingDotsNode() {
    const root = document.createElement('span');
    root.className = 'ag-cs-working-dots';
    root.setAttribute('aria-hidden', 'true');
    root.setAttribute('data-ag-no-i18n', '');
    const svg = createSvgEl('svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('class', 'ag-cs-working-dots-svg');
    svg.setAttribute('aria-hidden', 'true');
    const dotEls = [];
    for (let i = 0; i < 4; i += 1) {
      const el = createSvgEl('ellipse');
      el.setAttribute('fill', 'currentColor');
      svg.appendChild(el);
      dotEls.push(el);
    }
    root.appendChild(svg);
    return { root, svg, dotEls };
  }

  function renderWorkingDotsPose(slot) {
    if (!slot?.engine || !slot.dotEls?.length || !cornerDotsCore) return;
    const pose = slot.engine.currentPose();
    const hub = cornerDotsCore.HUB;
    const unused = slot.dotEls.length - pose.length;
    for (let i = 0; i < slot.dotEls.length; i += 1) {
      const el = slot.dotEls[i];
      const sample = i < unused ? { cx: hub.cx, cy: hub.cy, rx: 0, ry: 0, opacity: 0 } : pose[i - unused];
      el.setAttribute('cx', sample.cx.toFixed(2));
      el.setAttribute('cy', sample.cy.toFixed(2));
      el.setAttribute('rx', sample.rx.toFixed(2));
      el.setAttribute('ry', sample.ry.toFixed(2));
      el.setAttribute('opacity', sample.opacity.toFixed(3));
    }
    slot.root?.setAttribute?.('data-dot-state', slot.engine.getState());
  }

  function stopWorkingDotsLoop() {
    if (workingDotsRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(workingDotsRafId);
      }
      workingDotsRafId = null;
    }
  }

  function startWorkingDotsLoop() {
    if (runtime.destroyed || workingDotsSlots.size === 0 || document.hidden) return;
    if (motionReduced()) {
      stopWorkingDotsLoop();
      for (const slot of workingDotsSlots.values()) {
        if (!slot?.root || !slot?.engine) continue;
        const targetState = slot.engine.getQueuedState() || slot.engine.getState();
        slot.engine.showStatic(targetState);
        renderWorkingDotsPose(slot);
      }
      return;
    }
    if (workingDotsRafId !== null || typeof requestAnimationFrame !== 'function') return;
    workingDotsLastTs = dotsNowMs();
    const tick = (ts) => {
      if (runtime.destroyed || workingDotsSlots.size === 0 || document.hidden || motionReduced()) {
        workingDotsRafId = null;
        return;
      }
      workingDotsRafId = requestAnimationFrame(tick);
      const nowTs = Number.isFinite(ts) ? ts : dotsNowMs();
      const dt = Math.min(0.1, Math.max(0, (nowTs - workingDotsLastTs) / 1000));
      workingDotsLastTs = nowTs;
      for (const slot of workingDotsSlots.values()) {
        if (!slot?.root || !slot?.engine) continue;
        slot.engine.step(dt);
        renderWorkingDotsPose(slot);
      }
    };
    workingDotsRafId = requestAnimationFrame(tick);
  }

  function findLeadingNativeIconForDotsHost(host) {
    if (!host || host.getAttribute?.('data-testid') === 'agent-loading') return null;
    const isIconTag = (el) => el && (el.tagName === 'SVG' || el.tagName === 'svg' || el.tagName === 'IMG');
    const isInteractiveEl = (el) => {
      if (!el) return true;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
      const role = String(el.getAttribute?.('role') || '').toLowerCase();
      if (role === 'button' || role === 'link' || role === 'menuitem' || role === 'tab' || role === 'checkbox' || role === 'switch') {
        return true;
      }
      const tabIndex = el.getAttribute?.('tabindex');
      if (tabIndex !== null && tabIndex !== undefined && String(tabIndex).trim() !== '' && Number(tabIndex) >= 0) {
        return true;
      }
      return false;
    };
    const isNonInteractiveContainer = (el) => {
      if (!el || (el.tagName !== 'DIV' && el.tagName !== 'SPAN')) return false;
      return !isInteractiveEl(el);
    };
    const nextHostChild = (el) => {
      let cur = el?.nextElementSibling || null;
      while (cur && runtime.isOwnPluginNode(cur)) cur = cur.nextElementSibling;
      return cur;
    };
    const firstHostChild = (el) => {
      let cur = el?.firstElementChild || null;
      while (cur && runtime.isOwnPluginNode(cur)) cur = cur.nextElementSibling;
      return cur;
    };

    let container = host;
    for (let depth = 0; depth < 3 && container; depth += 1) {
      const first = firstHostChild(container);
      if (!first) return null;
      const next = nextHostChild(first);
      if (isIconTag(first)) {
        return next && !isInteractiveEl(first) ? first : null;
      }
      if (!isNonInteractiveContainer(first)) return null;
      if (next) {
        // Dedicated non-interactive icon wrapper (e.g. <span><svg/></span>) followed by label sibling
        if (!String(first.textContent || '').trim()) {
          const inner = firstHostChild(first);
          if (isIconTag(inner) && !isInteractiveEl(inner) && !nextHostChild(inner)) return first;
        }
        return null;
      }
      // Single non-interactive wrapper (e.g. <div class="flex"><svg/><span>Running</span></div>): descend
      container = first;
    }
    return null;
  }

  function clearHiddenNativeIconForDots(slot) {
    if (slot?.hiddenNativeIcon) {
      try {
        slot.hiddenNativeIcon.removeAttribute?.('data-ag-cs-working-dots-native-icon');
      } catch {}
      slot.hiddenNativeIcon = null;
    }
  }

  function syncHiddenNativeIconForDots(slot, host) {
    const nextIcon = findLeadingNativeIconForDotsHost(host);
    if (slot.hiddenNativeIcon === nextIcon) {
      if (nextIcon && nextIcon.getAttribute?.('data-ag-cs-working-dots-native-icon') !== '1') {
        nextIcon.setAttribute?.('data-ag-cs-working-dots-native-icon', '1');
      }
      return;
    }
    clearHiddenNativeIconForDots(slot);
    if (nextIcon) {
      nextIcon.setAttribute?.('data-ag-cs-working-dots-native-icon', '1');
      slot.hiddenNativeIcon = nextIcon;
    }
  }

  function clearWorkingDotsHostAttr(host) {
    if (!host) return;
    try {
      host.removeAttribute?.('data-ag-cs-working-dots-host');
    } catch {}
  }

  function syncDotOnlyProviderWatchers() {
    if (typeof runtime.unwatchDotOnlyAgentStateProviders !== 'function') return;
    if (workingDotsSlots.size === 0) {
      runtime.unwatchDotOnlyAgentStateProviders(null);
      return;
    }
    const activeIds = new Set();
    for (const slot of workingDotsSlots.values()) {
      if (slot?.cascadeId) activeIds.add(slot.cascadeId);
    }
    runtime.unwatchDotOnlyAgentStateProviders(activeIds);
  }

  function unmountWorkingDotsSlot(scope, skipWatcherPrune = false) {
    const slot = workingDotsSlots.get(scope);
    if (!slot) return;
    if (slot.root && slot.root.parentElement) {
      try {
        slot.root.parentElement.removeChild(slot.root);
      } catch {}
    }
    clearHiddenNativeIconForDots(slot);
    clearWorkingDotsHostAttr(slot.host);
    workingDotsSlots.delete(scope);
    if (!skipWatcherPrune) syncDotOnlyProviderWatchers();
  }

  function unmountWorkingDots() {
    stopWorkingDotsLoop();
    for (const scope of Array.from(workingDotsSlots.keys())) {
      unmountWorkingDotsSlot(scope, true);
    }
    syncDotOnlyProviderWatchers();
    if (anyWorkingDotsEverMounted && typeof document.querySelectorAll === 'function') {
      try {
        document.querySelectorAll('[data-ag-cs-working-dots-host]').forEach((el) => clearWorkingDotsHostAttr(el));
        document.querySelectorAll('[data-ag-cs-working-dots-native-icon]').forEach((el) => {
          try {
            el.removeAttribute?.('data-ag-cs-working-dots-native-icon');
          } catch {}
        });
      } catch {}
    }
    anyWorkingDotsEverMounted = false;
    workingDotsLastTs = 0;
  }

  function syncWorkingDotsVisibility() {
    if (document.hidden) {
      stopWorkingDotsLoop();
      return;
    }
    if (runtime.destroyed || runtime.cfg.workingDots === false) {
      if (anyWorkingDotsEverMounted || workingDotsSlots.size > 0 || workingDotsRafId !== null) unmountWorkingDots();
      return;
    }
    if (workingDotsSlots.size === 0) return;

    for (const [scope, slot] of Array.from(workingDotsSlots.entries())) {
      const host = slot.host;
      const stillActive = Boolean(
        scope &&
        scope.isConnected !== false &&
        !isNodeHiddenForDots(scope) &&
        host &&
        host.isConnected !== false &&
        !isNodeHiddenForDots(host) &&
        (host.getAttribute?.('data-testid') === 'agent-loading' || hasVisibleShimmerInHost(host))
      );
      if (!stillActive) {
        unmountWorkingDotsSlot(scope);
      }
    }

    if (workingDotsSlots.size === 0) {
      unmountWorkingDots();
      return;
    }
    anyWorkingDotsEverMounted = true;
    startWorkingDotsLoop();
    runtime.scheduleSync?.();
  }

  function normalizeScopeContexts(scopeContextsOrCard, legacyActiveInfo, legacyCascadeId) {
    if (scopeContextsOrCard instanceof Map) return scopeContextsOrCard;
    const map = new Map();
    if (scopeContextsOrCard) {
      const scope = resolveDotsScope(scopeContextsOrCard);
      if (scope) {
        map.set(scope, {
          card: scopeContextsOrCard,
          cascadeId: typeof legacyCascadeId === 'string' ? legacyCascadeId : '',
          activeInfo: legacyActiveInfo,
          isPrimary: true,
        });
      }
    }
    return map;
  }

  function syncWorkingDots(scopeContextsOrCard, legacyActiveInfo, legacyCascadeId = '') {
    if (runtime.destroyed || runtime.cfg.workingDots === false || !cornerDotsCore) {
      if (anyWorkingDotsEverMounted || workingDotsSlots.size > 0 || workingDotsRafId !== null) unmountWorkingDots();
      return;
    }
    const targets = findWorkingDotsTargets();
    if (targets.size === 0) {
      if (anyWorkingDotsEverMounted || workingDotsSlots.size > 0 || workingDotsRafId !== null) unmountWorkingDots();
      return;
    }

    const contexts = normalizeScopeContexts(scopeContextsOrCard, legacyActiveInfo, legacyCascadeId);
    const meta =
      scopeContextsOrCard instanceof Map && legacyActiveInfo && typeof legacyActiveInfo === 'object'
        ? legacyActiveInfo
        : null;
    let primaryScope = meta?.primaryScope || null;
    let primaryCascadeId = typeof meta?.primaryCascadeId === 'string' ? meta.primaryCascadeId : '';
    if (!primaryScope && !primaryCascadeId) {
      for (const [sc, ctx] of contexts.entries()) {
        if (ctx?.isPrimary) {
          primaryScope = sc;
          primaryCascadeId = ctx.cascadeId || '';
          break;
        }
      }
    }

    for (const existingScope of Array.from(workingDotsSlots.keys())) {
      if (!targets.has(existingScope)) {
        unmountWorkingDotsSlot(existingScope, true);
      }
    }

    const isSameId = (a, b) => (typeof sameCascadeId === 'function' ? sameCascadeId(a, b) : a === b);

    for (const [scope, target] of targets.entries()) {
      const ctx = contexts.get(scope) || null;
      const scopedCascadeId =
        (ctx && typeof ctx.cascadeId === 'string' && ctx.cascadeId) ||
        resolveScopeLocalCascadeId(scope, target.host, primaryScope, primaryCascadeId);

      let slot = workingDotsSlots.get(scope) || null;
      if (slot && scopedCascadeId && slot.cascadeId && !isSameId(slot.cascadeId, scopedCascadeId)) {
        unmountWorkingDotsSlot(scope, true);
        slot = null;
      } else if (slot && slot.cascadeId && !scopedCascadeId) {
        // Reused frameless/read-only pane lost its local ID: clear stale binding/analysis
        // and degrade cleanly to live status text until a reliable ID returns.
        slot.cascadeId = '';
        slot.lastActiveInfo = null;
      }

      let activeInfo = null;
      if (scopedCascadeId) {
        activeInfo = slot ? slot.lastActiveInfo : null;
        if (ctx && ctx.activeInfo !== undefined) {
          if (
            ctx.activeInfo !== null ||
            !activeInfo ||
            (ctx.cascadeId && isSameId(ctx.cascadeId, scopedCascadeId))
          ) {
            activeInfo = ctx.activeInfo;
          }
        } else if (activeTrajCache?.get?.(scopedCascadeId)?.data) {
          activeInfo = activeTrajCache.get(scopedCascadeId).data;
        }
      } else if (ctx && ctx.activeInfo !== undefined) {
        activeInfo = ctx.activeInfo;
      }

      const nextState = cornerDotsCore.resolveWorkingDotState({
        activeInfo,
        shimmerText: target.shimmerText,
        hostTestId: target.hostTestId,
      });

      if (!slot) {
        const built = buildWorkingDotsNode();
        slot = {
          scope,
          root: built.root,
          svg: built.svg,
          dotEls: built.dotEls,
          host: null,
          hiddenNativeIcon: null,
          engine: cornerDotsCore.createCornerDotsEngine({ state: nextState }),
          cascadeId: scopedCascadeId || '',
          lastActiveInfo: activeInfo ?? null,
          card: ctx?.card || null,
        };
        workingDotsSlots.set(scope, slot);
        renderWorkingDotsPose(slot);
      } else {
        slot.cascadeId = scopedCascadeId || '';
        slot.lastActiveInfo = activeInfo ?? null;
        slot.card = ctx?.card || null;
        slot.engine.setState(nextState);
        if (motionReduced()) {
          slot.engine.showStatic(nextState);
          renderWorkingDotsPose(slot);
        }
      }

      if (slot.host !== target.host || slot.root.parentElement !== target.host) {
        if (slot.host && slot.host !== target.host) {
          clearHiddenNativeIconForDots(slot);
          clearWorkingDotsHostAttr(slot.host);
        }
        target.host.setAttribute('data-ag-cs-working-dots-host', '1');
        target.host.appendChild(slot.root);
        slot.host = target.host;
      }
      syncHiddenNativeIconForDots(slot, target.host);
    }

    syncDotOnlyProviderWatchers();
    anyWorkingDotsEverMounted = workingDotsSlots.size > 0;
    startWorkingDotsLoop();
  }

  function syncWorkingDotsForScope(scopeOrCard, activeInfo, cascadeId = '') {
    if (runtime.destroyed || runtime.cfg.workingDots === false || !cornerDotsCore || workingDotsSlots.size === 0) {
      return;
    }
    const scope = workingDotsSlots.has(scopeOrCard) ? scopeOrCard : resolveDotsScope(scopeOrCard);
    if (!scope) return;
    const slot = workingDotsSlots.get(scope);
    if (!slot || !slot.root || !slot.engine) return;
    const isSameId = (a, b) => (typeof sameCascadeId === 'function' ? sameCascadeId(a, b) : a === b);
    if (cascadeId && (!slot.cascadeId || !isSameId(slot.cascadeId, cascadeId))) return;
    if (activeInfo !== undefined) {
      slot.lastActiveInfo = activeInfo;
    }
    const targetHost = slot.host;
    if (!targetHost || targetHost.isConnected === false || isNodeHiddenForDots(targetHost)) {
      unmountWorkingDotsSlot(scope);
      if (workingDotsSlots.size === 0) unmountWorkingDots();
      return;
    }
    const hostTestId = typeof targetHost.getAttribute === 'function' ? targetHost.getAttribute('data-testid') || '' : '';
    const shimmerEl = findVisibleShimmerInHost(targetHost);
    if (!shimmerEl && hostTestId !== 'agent-loading') {
      unmountWorkingDotsSlot(scope);
      if (workingDotsSlots.size === 0) unmountWorkingDots();
      return;
    }
    const shimmerText = String((shimmerEl || targetHost).textContent || '').trim();
    const nextState = cornerDotsCore.resolveWorkingDotState({
      activeInfo: slot.lastActiveInfo,
      shimmerText,
      hostTestId,
    });
    slot.engine.setState(nextState);
    if (motionReduced()) {
      slot.engine.showStatic(nextState);
      renderWorkingDotsPose(slot);
    }
  }

  function hasMountedWorkingDots() {
    for (const slot of workingDotsSlots.values()) {
      if (slot?.root && slot.root.isConnected !== false) return true;
    }
    return false;
  }

  function hasMountedWorkingDotsForCascade(cascadeId) {
    if (!cascadeId || workingDotsSlots.size === 0) return false;
    const isSameId = (a, b) => (typeof sameCascadeId === 'function' ? sameCascadeId(a, b) : a === b);
    for (const slot of workingDotsSlots.values()) {
      if (slot?.root && slot.root.isConnected !== false && slot.cascadeId && isSameId(slot.cascadeId, cascadeId)) {
        return true;
      }
    }
    return false;
  }

  function isWorkingDotsScopeNode(el) {
    return Boolean(el && workingDotsSlots.has(el));
  }

  function getMountedWorkingDotsSlots() {
    return Array.from(workingDotsSlots.values());
  }

  function isInsideWorkingDotsHost(el) {
    if (!el || workingDotsSlots.size === 0) return false;
    let missingContains = false;
    for (const slot of workingDotsSlots.values()) {
      const host = slot?.host;
      if (!host) continue;
      if (el === host) return true;
      if (typeof host.contains === 'function') {
        if (host.contains(el)) return true;
      } else {
        missingContains = true;
      }
    }
    return missingContains
      ? Boolean(typeof el.closest === 'function' && el.closest('[data-ag-cs-working-dots-host="1"]'))
      : false;
  }

  // ── Per-Turn Token Badges (.ag-cs-turn-bar) & Surround HUD Bars ────────
  let hasMountedTurnBadges = true;

  function clearTurnBadges() {
    if (!hasMountedTurnBadges) return;
    document.querySelectorAll('.ag-cs-turn-bar').forEach((n) => n.remove());
    hasMountedTurnBadges = false;
  }

  function extractFiberTurnContainer(el) {
    let fEl = el;
    let foundContainer = null;
    let foundCascadeId = '';
    let foundStepIdx = -1;
    let foundMaxStepIdx = -1;
    let foundStepTimeSec = 0;
    let hasRunningStep = false;
    let isEmptySteps = false;

    const readStepIndexFromObj = (obj) => {
      if (!obj || typeof obj !== 'object') return -1;
      for (const k of ['stepIndex', 'startStepIndex', 'firstStepIndex', 'index']) {
        const v = obj[k];
        if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
      }
      const srcIdx = obj?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
      if (typeof srcIdx === 'number' && Number.isInteger(srcIdx) && srcIdx >= 0) return srcIdx;
      if (Array.isArray(obj.stepIndices) && obj.stepIndices.length > 0) {
        const valid = obj.stepIndices.filter((n) => Number.isInteger(n) && n >= 0);
        if (valid.length > 0) return Math.min(...valid);
      }
      return -1;
    };

    for (let d = 0; d < 6 && fEl; d++) {
      const fk = Object.keys(fEl).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? fEl[fk] : null;
      for (let fd = 0; fd < 16 && f; fd++) {
        const p = f.memoizedProps || f.pendingProps;
        if (p && typeof p === 'object') {
          if (!foundCascadeId && typeof p.cascadeId === 'string' && p.cascadeId) {
            foundCascadeId = p.cascadeId;
          }
          if (p.status === 1 || p.status === 2 || p.step?.status === 1 || p.step?.status === 2) {
            hasRunningStep = true;
          }
          if (foundStepIdx < 0) {
            const directIdx = readStepIndexFromObj(p);
            if (directIdx >= 0) {
              foundStepIdx = directIdx;
              if (directIdx > foundMaxStepIdx) foundMaxStepIdx = directIdx;
            }
          }
          if (!foundContainer && p.container && Array.isArray(p.container.steps)) {
            foundContainer = p.container;
            if (!foundCascadeId && typeof p.container.cascadeId === 'string') {
              foundCascadeId = p.container.cascadeId;
            }
            if (foundStepIdx < 0) {
              const cIdx = readStepIndexFromObj(p.container);
              if (cIdx >= 0) {
                foundStepIdx = cIdx;
                if (cIdx > foundMaxStepIdx) foundMaxStepIdx = cIdx;
              }
            }
            if (p.container.steps.length === 0) {
              isEmptySteps = true;
            }
            for (const s of p.container.steps) {
              if (s?.status === 1 || s?.status === 2) {
                hasRunningStep = true;
              }
              const sIdx = readStepIndexFromObj(s);
              if (sIdx >= 0) {
                if (foundStepIdx < 0) foundStepIdx = sIdx;
                if (sIdx > foundMaxStepIdx) foundMaxStepIdx = sIdx;
              }
              if (foundStepTimeSec === 0 && s?.metadata?.createdAt && typeof usageCore.tsSec === 'function') {
                const sec = usageCore.tsSec(s.metadata.createdAt);
                if (sec > 0) foundStepTimeSec = sec;
              }
            }
            return {
              container: foundContainer,
              cascadeId: foundCascadeId,
              stepIndex: foundStepIdx,
              maxStepIndex: foundMaxStepIdx >= 0 ? foundMaxStepIdx : foundStepIdx,
              stepTimeSec: foundStepTimeSec,
              hasRunningStep,
              isEmptySteps,
            };
          }
        }
        f = f.return;
      }
      fEl = fEl.parentElement;
    }
    if (foundCascadeId || foundStepIdx >= 0 || foundStepTimeSec > 0 || hasRunningStep) {
      return {
        container: null,
        cascadeId: foundCascadeId,
        stepIndex: foundStepIdx,
        maxStepIndex: foundMaxStepIdx >= 0 ? foundMaxStepIdx : foundStepIdx,
        stepTimeSec: foundStepTimeSec,
        hasRunningStep,
        isEmptySteps,
      };
    }
    return null;
  }

  const FIBER_EFFORT_PAREN_RE =
    /\s*\(\s*(?:xhigh|extra\s*high|very\s*high|high|medium|med|low|minimal|none|thinking|default|fast)\s*\)\s*/gi;

  function normFiberModelKey(label) {
    const stripped = String(label || '')
      .replace(FIBER_EFFORT_PAREN_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return stripped || String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function summarizeFiberSteps(steps, fallbackModel, prevCtxUsed) {
    let ctxUsed = 0;
    let ctxUsedKnown = false;
    let ctxMax = 0;
    let outSum = 0;
    let thinkSum = 0;
    let lastPrompt = 0;
    let lastCr = 0;
    let toolCalls = 0;
    let llmCalls = 0;
    for (const s of steps) {
      const sc = s?.step?.case;
      const md = s?.metadata;
      const inner = s?.step?.value?.metadata;
      const mu = md?.modelUsage || inner?.modelUsage;
      if (mu) {
        const inp = Number(mu.inputTokens || 0);
        const cr = Number(mu.cacheReadTokens || 0);
        const cw = Number(mu.cacheWriteTokens || 0);
        const out = Number(mu.outputTokens || 0);
        const think = Number(mu.thinkingOutputTokens || 0);
        const resp = Number(mu.responseOutputTokens || Math.max(0, out - think) || 0);
        const promptTokens = inp + cr + cw;
        const hasAnyTokens = promptTokens > 0 || out > 0 || think > 0;
        if (promptTokens > 0) {
          ctxUsed = promptTokens + resp;
          ctxUsedKnown = true;
          const info = md?.modelInfo || inner?.modelInfo;
          const expectedKey = normFiberModelKey(mu.modelDisplayName);
          const infoKey = normFiberModelKey(info?.displayName);
          const modelMismatch = Boolean(expectedKey && expectedKey !== 'unknown' && infoKey && expectedKey !== infoKey);
          const stepMax = modelMismatch
            ? 0
            : Number(
                md?.contextWindowMetadata?.maxContextTokens ||
                inner?.contextWindowMetadata?.maxContextTokens ||
                info?.maxTokens ||
                0
              );
          ctxMax = Number.isFinite(stepMax) && stepMax > 0 ? stepMax : 0;
          lastPrompt = promptTokens;
          lastCr = cr;
          llmCalls++;
        } else if (hasAnyTokens) {
          // Output-only trailing call: keep prior ctxUsed for legacy badge text,
          // but mark context heat evidence unknown so stale heat is never shown.
          ctxUsedKnown = false;
          ctxMax = 0;
        }
        outSum += out;
      }
      if (sc === 'plannerResponse') {
        const th = s?.step?.value?.thinking || '';
        if (th && typeof usageCore.estimateTextTokens === 'function') {
          thinkSum += usageCore.estimateTextTokens(th).tokens;
        }
      } else if (sc && sc !== 'userInput' && sc !== 'systemMessage' && sc !== 'checkpoint') {
        toolCalls++;
      }
    }
    const cacheHitPct = lastPrompt > 0 ? Math.round((lastCr / lastPrompt) * 100) : 0;
    const ctxDelta = prevCtxUsed > 0 && ctxUsed > 0 ? ctxUsed - prevCtxUsed : ctxUsed;
    return {
      model: fallbackModel || 'Model',
      ctxUsed,
      ctxUsedKnown,
      ctxMax,
      ctxDelta,
      output: outSum,
      thinking: thinkSum,
      toolCalls,
      calls: llmCalls,
      speed: 0,
      cacheHitPct,
      subagentCount: 0,
      subagentCalls: 0,
      subagentTokens: 0,
    };
  }

  function syncTurnBadges(data) {
    if (!isUsageStatsEnabled() || runtime.cfg.turnBadges === false || !data || !Array.isArray(data.turnDetails) || data.turnDetails.length === 0) {
      clearTurnBadges();
      return;
    }
    const lang = getLang();
    const ui = uiText(lang);
    const cv = document.querySelector('[data-testid="conversation-view"]');
    if (!cv) {
      clearTurnBadges();
      return;
    }
    const allResps = Array.from(cv.querySelectorAll('[data-testid="agent-response"]'));
    if (allResps.length === 0) {
      clearTurnBadges();
      return;
    }

    // Build DOM turn-group map from [data-testid="user-input-step"] boundaries in main conversation
    const mainFlowNodes = Array.from(
      cv.querySelectorAll('[data-testid="user-input-step"], [data-testid="agent-response"]')
    ).filter((el) => !el.closest('[data-testid="subagent-tab-conversation"]'));
    const hasDomUserSteps = mainFlowNodes.some((el) => el.matches('[data-testid="user-input-step"]'));
    const domTurnGroupByResp = new Map();
    if (hasDomUserSteps) {
      let currentGroup = 0;
      for (const node of mainFlowNodes) {
        if (node.matches('[data-testid="user-input-step"]')) {
          currentGroup++;
        } else {
          domTurnGroupByResp.set(node, currentGroup);
        }
      }
    }

    // Group responses by cascadeId and deduplicate multi-response turns (keeping the last response host per turn)
    const rawMainTargets = [];
    const mainByContainer = new Map();
    const mainByDomGroup = new Map();
    const otherTargets = [];
    const otherByContainer = new Map();

    const mergeFiberInfo = (prevFi, nextFi) => {
      if (!prevFi) return nextFi || null;
      if (!nextFi) return prevFi;
      return {
        container: nextFi.container || prevFi.container || null,
        cascadeId: nextFi.cascadeId || prevFi.cascadeId || '',
        stepIndex: prevFi.stepIndex >= 0 ? prevFi.stepIndex : nextFi.stepIndex,
        maxStepIndex: Math.max(
          prevFi.maxStepIndex ?? prevFi.stepIndex ?? -1,
          nextFi.maxStepIndex ?? nextFi.stepIndex ?? -1
        ),
        stepTimeSec: prevFi.stepTimeSec > 0 ? prevFi.stepTimeSec : nextFi.stepTimeSec,
        hasRunningStep: Boolean(prevFi.hasRunningStep || nextFi.hasRunningStep),
        isEmptySteps: Boolean(!prevFi.container && nextFi.isEmptySteps),
      };
    };

    for (const resp of allResps) {
      const host = resp.closest('[data-turn-content]') || resp.parentElement || resp;
      const fiberInfo = extractFiberTurnContainer(resp);
      const inSubagentPane = Boolean(resp.closest('[data-testid="subagent-tab-conversation"]'));
      const isMain =
        !inSubagentPane &&
        (!fiberInfo || !fiberInfo.cascadeId || !data.cascadeId || sameCascadeId(fiberInfo.cascadeId, data.cascadeId));
      const item = {
        host,
        resp,
        resps: [resp],
        fiberInfo,
        domTurnGroup: hasDomUserSteps && domTurnGroupByResp.has(resp) ? domTurnGroupByResp.get(resp) : -1,
      };

      if (isMain) {
        const containerRef = fiberInfo && fiberInfo.container ? fiberInfo.container : null;
        if (containerRef && mainByContainer.has(containerRef)) {
          const existing = mainByContainer.get(containerRef);
          existing.host = host;
          existing.resp = resp;
          existing.resps.push(resp);
          existing.fiberInfo = mergeFiberInfo(existing.fiberInfo, fiberInfo);
          continue;
        }
        if (item.domTurnGroup >= 0 && mainByDomGroup.has(item.domTurnGroup)) {
          const existing = mainByDomGroup.get(item.domTurnGroup);
          existing.host = host;
          existing.resp = resp;
          existing.resps.push(resp);
          existing.fiberInfo = mergeFiberInfo(existing.fiberInfo, fiberInfo);
          if (containerRef) mainByContainer.set(containerRef, existing);
          continue;
        }
        rawMainTargets.push(item);
        if (containerRef) mainByContainer.set(containerRef, item);
        if (item.domTurnGroup >= 0) mainByDomGroup.set(item.domTurnGroup, item);
      } else {
        const containerRef = fiberInfo && fiberInfo.container ? fiberInfo.container : null;
        if (containerRef && otherByContainer.has(containerRef)) {
          const existing = otherByContainer.get(containerRef);
          existing.host = host;
          existing.resp = resp;
          existing.resps.push(resp);
          existing.fiberInfo = mergeFiberInfo(existing.fiberInfo, fiberInfo);
          continue;
        }
        otherTargets.push(item);
        if (containerRef) otherByContainer.set(containerRef, item);
      }
    }

    // Deduplicate any adjacent targets that share the exact same host element
    const mainTargets = [];
    const seenMainHosts = new Set();
    for (let i = rawMainTargets.length - 1; i >= 0; i--) {
      const item = rawMainTargets[i];
      if (seenMainHosts.has(item.host)) continue;
      seenMainHosts.add(item.host);
      mainTargets.push(item);
    }
    mainTargets.reverse();

    const turns = data.turnDetails;
    const activeSet = new Set();
    const polishedHud = runtime.cfg.hudPolish === true;
    const heatBarOn = runtime.cfg.turnBadgeHeatBar === true;
    const heatMode = runtime.cfg.turnBadgeHeatMode === 'context' ? 'context' : 'default';
    const turnWeight = (x) =>
      Math.max(0, Number(x?.ctxDelta || 0)) + Math.max(0, Number(x?.output || 0)) + Math.max(0, Number(x?.thinking || 0));
    const maxTurnWeight = heatBarOn && heatMode === 'default'
      ? turns.reduce((m, x) => Math.max(m, turnWeight(x)), 0)
      : 0;

    const findDirectTurnBar = (host) => {
      const kids = host?.children;
      if (kids && typeof kids[Symbol.iterator] === 'function') {
        for (const el of kids) {
          const isTurnBar = typeof el?.classList?.contains === 'function'
            ? el.classList.contains('ag-cs-turn-bar')
            : /(?:^|\s)ag-cs-turn-bar(?:\s|$)/.test(String(el?.className || ''));
          if (isTurnBar) {
            return el;
          }
        }
        return null;
      }
      try {
        return host?.querySelector?.(':scope > .ag-cs-turn-bar') || null;
      } catch {
        return null;
      }
    };

    const renderBadgeOnHost = (host, t) => {
      if (!host || !t || t.inProgress) return;
      let bar = findDirectTurnBar(host);
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'ag-cs-turn-bar';
        bar.setAttribute('data-ag-no-i18n', '');
        bar.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const latest = activeTrajCache.get(data.cascadeId)?.data || data;
          openContextPopover(bar, latest, 'turns');
        });
        host.appendChild(bar);
      } else {
        const lastChild = host.lastElementChild ?? (host.children ? host.children[host.children.length - 1] : null);
        if (bar.parentElement !== host || (lastChild && lastChild !== bar)) {
          host.appendChild(bar);
        }
      }
      hasMountedTurnBadges = true;
      activeSet.add(bar);

      const dSign = t.ctxDelta >= 0 ? '+' : '';
      const dCls = t.ctxDelta >= 15000 ? 'is-high' : t.ctxDelta >= 5000 ? 'is-mid' : 'is-low';
      const shortModel = String(t.model || data.lastModel || '').replace(/\s*\([^)]*\)\s*/g, '').trim() || 'Model';
      const ctxMax = Number(t.ctxMax);
      const hasContextHeatEvidence = t.ctxUsedKnown !== false && Number.isFinite(ctxMax) && ctxMax > 0;
      if (heatBarOn && (heatMode !== 'context' || hasContextHeatEvidence)) {
        let realPct = 0;
        let heatLevel = 'low';
        let heatTip = '';
        if (heatMode === 'context') {
          const ctxUsed = Math.max(0, Number(t?.ctxUsed || 0));
          realPct = Math.round(Math.min(100, Math.max(0, (ctxUsed / ctxMax) * 100)));
          heatLevel = realPct >= 75 ? 'high' : realPct >= 50 ? 'mid' : 'low';
          heatTip =
            lang === 'zh-CN'
              ? `本轮上下文占比：${realPct}%（${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}）· 点击查看轮次明细`
              : lang === 'zh-TW'
              ? `本輪上下文佔比：${realPct}%（${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}）· 點擊查看輪次明細`
              : lang === 'yue'
              ? `今輪上下文佔比：${realPct}%（${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}）· 撳呢度睇輪次明細`
              : lang === 'ja'
              ? `このターンのコンテキスト使用率：${realPct}%（${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}）· クリックで詳細`
              : lang === 'ko'
              ? `이번 턴 컨텍스트 점유율: ${realPct}% (${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}) · 클릭하여 세부 보기`
              : `Turn context usage: ${realPct}% (${formatCompactK(ctxUsed)} / ${formatCompactK(ctxMax)}) · Click for turn details`;
        } else {
          const w = turnWeight(t);
          realPct = maxTurnWeight > 0 ? Math.round(Math.min(100, Math.max(0, (w / maxTurnWeight) * 100))) : 0;
          heatLevel = realPct >= 75 ? 'high' : realPct >= 40 ? 'mid' : 'low';
          heatTip =
            lang === 'zh-CN'
              ? `本轮相对权重估算：最重轮次的 ${realPct}% · 点击查看轮次明细`
              : lang === 'zh-TW'
              ? `本輪相對權重估算：最重輪次的 ${realPct}% · 點擊查看輪次明細`
              : lang === 'yue'
              ? `今輪相對權重估算：最重輪次嘅 ${realPct}% · 撳呢度睇輪次明細`
              : lang === 'ja'
              ? `このターンの相対負荷目安：最大ターンの ${realPct}% · クリックで詳細`
              : lang === 'ko'
              ? `이번 턴 상대 부하 추정: 최대 턴의 ${realPct}% · 클릭하여 세부 보기`
              : `Estimated turn load: ${realPct}% of the heaviest turn · Click for turn details`;
        }
        const barPct = Math.max(8, realPct);
        if (bar.style.getPropertyValue('--ag-cs-turn-heat') !== `${barPct}%`) bar.style.setProperty('--ag-cs-turn-heat', `${barPct}%`);
        if (bar.getAttribute('data-heat-level') !== heatLevel) bar.setAttribute('data-heat-level', heatLevel);
        if (bar.getAttribute('title') !== heatTip) bar.setAttribute('title', heatTip);
      } else {
        if (bar.style?.getPropertyValue?.('--ag-cs-turn-heat')) bar.style.removeProperty('--ag-cs-turn-heat');
        if (bar.hasAttribute('data-heat-level')) bar.removeAttribute('data-heat-level');
        if (bar.hasAttribute('title')) bar.removeAttribute('title');
      }

      if (polishedHud) {
        const barKey = `${t.turn}|${t.ctxUsed}|${t.ctxDelta}|${t.output}|${t.thinking}|${t.toolCalls || 0}|${t.speed}|${t.cacheHitPct}|${t.subagentCalls}|${lang}|v3`;
        if (bar.getAttribute('data-ag-cs-turn-key') !== barKey) {
          bar.setAttribute('data-ag-cs-turn-key', barKey);
          const cacheTip = `${escapeHtml(ui.cacheShort || 'Cache')} ${t.cacheHitPct}%`;
          const toolsTip = `${escapeHtml(ui.toolsShort || 'Tools')} ×${t.toolCalls}`;
          bar.innerHTML = `
            <span class="ag-cs-tb-idx">#T${t.turn}</span>
            <span class="ag-cs-tb-model">${escapeHtml(shortModel)}</span>
            <span class="ag-cs-tb-sep">·</span>
            <span class="ag-cs-tb-item">${escapeHtml(ui.ctxShort || 'Ctx')} <strong>${formatCompactK(t.ctxUsed)}</strong></span>
            <span class="ag-cs-tb-delta ${dCls}">${dSign}${formatCompactK(t.ctxDelta)}</span>
            <span class="ag-cs-tb-sep">·</span>
            <span class="ag-cs-tb-item">${escapeHtml(ui.outShort || 'Out')} <strong>${formatCompactK(t.output)}</strong></span>
            ${t.thinking > 0 ? `<span class="ag-cs-tb-item is-think">${escapeHtml(ui.thinkShort || 'Think')} ${formatCompactK(t.thinking)}</span>` : ''}
            ${t.toolCalls > 0 ? `<span class="ag-cs-tb-item" title="${toolsTip}">${ICON_TOOL_SVG}×${t.toolCalls}</span>` : ''}
            ${t.subagentCalls > 0 ? `<span class="ag-cs-tb-sub">${ICON_BOT_SVG}×${t.subagentCount || t.subagentCalls} (${formatCompactK(t.subagentTokens)})</span>` : ''}
            ${t.speed > 0 ? `<span class="ag-cs-tb-item">${ICON_SPEED_SVG}${t.speed} tok/s</span>` : ''}
            <span class="ag-cs-tb-item is-cache" title="${cacheTip}">${ICON_CACHE_SVG}${t.cacheHitPct}%</span>
          `;
        }
      } else {
        const barKey = `${t.turn}|${t.ctxUsed}|${t.ctxDelta}|${t.output}|${t.thinking}|${t.toolCalls || 0}|${t.speed}|${t.cacheHitPct}|${t.subagentCalls}|${lang}|v2`;
        if (bar.getAttribute('data-ag-cs-turn-key') !== barKey) {
          bar.setAttribute('data-ag-cs-turn-key', barKey);
          bar.innerHTML = `
            <span class="ag-cs-tb-idx">#T${t.turn}</span>
            <span class="ag-cs-tb-model">${escapeHtml(shortModel)}</span>
            <span class="ag-cs-tb-sep">·</span>
            <span class="ag-cs-tb-item">${escapeHtml(ui.ctxShort || 'Ctx')} <strong>${formatCompactK(t.ctxUsed)}</strong></span>
            <span class="ag-cs-tb-delta ${dCls}">${dSign}${formatCompactK(t.ctxDelta)}</span>
            <span class="ag-cs-tb-sep">·</span>
            <span class="ag-cs-tb-item">${escapeHtml(ui.outShort || 'Out')} <strong>${formatCompactK(t.output)}</strong></span>
            ${t.thinking > 0 ? `<span class="ag-cs-tb-item is-think">${escapeHtml(ui.thinkShort || 'Think')} ${formatCompactK(t.thinking)}</span>` : ''}
            ${t.toolCalls > 0 ? `<span class="ag-cs-tb-item">🔧 ×${t.toolCalls}</span>` : ''}
            ${t.subagentCalls > 0 ? `<span class="ag-cs-tb-sub">🤖 ×${t.subagentCount || t.subagentCalls} (${formatCompactK(t.subagentTokens)})</span>` : ''}
            ${t.speed > 0 ? `<span class="ag-cs-tb-item">⚡ ${t.speed} tok/s</span>` : ''}
            <span class="ag-cs-tb-item">${escapeHtml(ui.cacheShort || 'Cache')} ${t.cacheHitPct}%</span>
          `;
        }
      }
    };

    const convoRunning = Boolean(
      data.isRunning || data.isThinking || getDomConvoSignal(data.cascadeId).domRunning
    );
    const hasLocalInProgressDom = (resp) => {
      if (!resp || resp.isConnected === false) return false;
      const isOwnedIndicator = (el) => {
        if (!el || isNodeHiddenForDots(el) || runtime.isOwnPluginNode(el)) return false;
        if (typeof el.closest === 'function') {
          const ownerResp = el.closest('[data-testid="agent-response"]');
          if (ownerResp && ownerResp !== resp) return false;
        }
        return true;
      };
      if (typeof resp.querySelectorAll === 'function') {
        const shimmers = resp.querySelectorAll('.animate-shimmer-text');
        for (let i = 0; i < shimmers.length; i += 1) {
          if (isOwnedIndicator(shimmers[i]) && !isInsideForbiddenDotsAncestor(shimmers[i])) return true;
        }
        const loadings = resp.querySelectorAll('[data-testid="agent-loading"]');
        for (let i = 0; i < loadings.length; i += 1) {
          if (isOwnedIndicator(loadings[i]) && !isInsideForbiddenDotsAncestor(loadings[i])) return true;
        }
        return false;
      }
      const shimmer = resp.querySelector?.('.animate-shimmer-text');
      if (shimmer && isOwnedIndicator(shimmer) && !isInsideForbiddenDotsAncestor(shimmer)) return true;
      const loading = resp.querySelector?.('[data-testid="agent-loading"]');
      if (loading && isOwnedIndicator(loading) && !isInsideForbiddenDotsAncestor(loading)) return true;
      return false;
    };
    const isTargetInProgress = (target) => {
      const fi = target?.fiberInfo;
      if (fi?.hasRunningStep || fi?.isEmptySteps) return true;
      const resps =
        Array.isArray(target?.resps) && target.resps.length > 0
          ? target.resps
          : target?.resp
          ? [target.resp]
          : [];
      for (let i = 0; i < resps.length; i += 1) {
        if (hasLocalInProgressDom(resps[i])) return true;
      }
      return false;
    };

    const hasIndexedTurns = turns.some((td) => td.userStepIdx >= 0);
    const hasFiberLocator = (fi) =>
      Boolean(
        fi &&
          ((typeof fi.stepIndex === 'number' && fi.stepIndex >= 0 && hasIndexedTurns) ||
            (typeof fi.stepTimeSec === 'number' && fi.stepTimeSec > 0))
      );

    const matchTurnByFiber = (fiberInfo) => {
      if (!fiberInfo) return null;
      if (typeof fiberInfo.stepIndex === 'number' && fiberInfo.stepIndex >= 0 && hasIndexedTurns) {
        for (let i = 0; i < turns.length; i++) {
          const td = turns[i];
          if (td.userStepIdx >= 0 && fiberInfo.stepIndex >= td.userStepIdx && fiberInfo.stepIndex < td.nextUserStepIdx) {
            return td;
          }
        }
        return null;
      }
      if (typeof fiberInfo.stepTimeSec === 'number' && fiberInfo.stepTimeSec > 0) {
        let best = null;
        for (let i = 0; i < turns.length; i++) {
          const td = turns[i];
          if (
            td.startTimeSec > 0 &&
            fiberInfo.stepTimeSec >= td.startTimeSec - 2 &&
            (!Number.isFinite(td.nextStartTimeSec) || fiberInfo.stepTimeSec < td.nextStartTimeSec - 1)
          ) {
            best = td;
          }
        }
        if (best) return best;
      }
      return null;
    };

    // Prefer exact Fiber step/timestamp binding; keep only the final host per turn
    const turnToHost = new Map();
    const matchedTargets = [];
    const fiberClaimedTurns = new Map();
    for (let idx = 0; idx < mainTargets.length; idx++) {
      const target = mainTargets[idx];
      const inProg = isTargetInProgress(target);
      let turn = matchTurnByFiber(target.fiberInfo);
      if (turn && fiberClaimedTurns.has(turn.turn)) {
        const prev = fiberClaimedTurns.get(turn.turn).target;
        const diffDomGroup =
          prev.domTurnGroup >= 0 && target.domTurnGroup >= 0 && target.domTurnGroup > prev.domTurnGroup;
        const diffContainer = Boolean(
          prev.fiberInfo?.container &&
            target.fiberInfo?.container &&
            prev.fiberInfo.container !== target.fiberInfo.container
        );
        const beyondLastStep =
          typeof target.fiberInfo?.stepIndex === 'number' &&
          target.fiberInfo.stepIndex >= 0 &&
          typeof turn.lastStepIdx === 'number' &&
          turn.lastStepIdx >= 0 &&
          target.fiberInfo.stepIndex > turn.lastStepIdx;
        if (diffDomGroup || diffContainer || beyondLastStep || inProg) {
          turn = null;
        }
      }
      if (turn) {
        fiberClaimedTurns.set(turn.turn, { target, idx });
      }
      matchedTargets.push({
        target,
        turn,
        idx,
        inProg,
        hasLocator: hasFiberLocator(target.fiberInfo),
      });
    }

    const anyFiberMatched = matchedTargets.some((m) => m.turn !== null);

    if (anyFiberMatched) {
      const usedTurnIds = new Set();
      for (const m of matchedTargets) {
        if (m.turn) {
          usedTurnIds.add(m.turn.turn);
          if (!m.inProg && !m.turn.inProgress) {
            turnToHost.set(m.turn.turn, { host: m.target.host, turn: m.turn });
          } else {
            turnToHost.delete(m.turn.turn);
          }
        }
      }

      // Only fallback-match targets that genuinely lacked Fiber step/timestamp locators,
      // are not in-progress, and strictly satisfy DOM chronological monotonicity between matched neighbors.
      let segStart = 0;
      while (segStart < matchedTargets.length) {
        if (matchedTargets[segStart].turn !== null) {
          segStart++;
          continue;
        }
        let segEnd = segStart;
        while (segEnd < matchedTargets.length && matchedTargets[segEnd].turn === null) {
          segEnd++;
        }
        const leftTurnNum = segStart > 0 && matchedTargets[segStart - 1].turn ? matchedTargets[segStart - 1].turn.turn : 0;
        const rightTurnNum =
          segEnd < matchedTargets.length && matchedTargets[segEnd].turn ? matchedTargets[segEnd].turn.turn : Infinity;

        const gapTargets = [];
        for (let i = segStart; i < segEnd; i++) {
          const m = matchedTargets[i];
          if (m.inProg || m.hasLocator) continue;
          if (convoRunning && i === matchedTargets.length - 1) continue;
          gapTargets.push(m.target);
        }

        if (gapTargets.length > 0) {
          const candidateTurns = turns.filter(
            (t) => !usedTurnIds.has(t.turn) && !t.inProgress && t.turn > leftTurnNum && t.turn < rightTurnNum
          );
          const count = Math.min(gapTargets.length, candidateTurns.length);
          for (let i = 0; i < count; i++) {
            // If anchored on the left (e.g. after a matched turn), align forward from leftTurnNum;
            // otherwise align from the tail toward rightTurnNum.
            const target = leftTurnNum > 0 ? gapTargets[i] : gapTargets[gapTargets.length - count + i];
            const t = leftTurnNum > 0 ? candidateTurns[i] : candidateTurns[candidateTurns.length - count + i];
            if (target && t) {
              turnToHost.set(t.turn, { host: target.host, turn: t });
              usedTurnIds.add(t.turn);
            }
          }
        }
        segStart = segEnd;
      }
    } else {
      const completedTurns = turns.filter((t) => !t.inProgress);
      let eligibleTargets = mainTargets.filter((target, idx) => {
        if (isTargetInProgress(target)) return false;
        if (convoRunning && idx === mainTargets.length - 1) return false;
        return true;
      });
      if (eligibleTargets.length > completedTurns.length) {
        eligibleTargets = eligibleTargets.slice(0, completedTurns.length);
      }
      const count = Math.min(eligibleTargets.length, completedTurns.length);
      for (let i = 0; i < count; i++) {
        const target = eligibleTargets[eligibleTargets.length - count + i];
        const t = completedTurns[completedTurns.length - count + i];
        if (target && t) turnToHost.set(t.turn, { host: target.host, turn: t });
      }
    }

    for (const entry of turnToHost.values()) {
      renderBadgeOnHost(entry.host, entry.turn);
    }

    // Also render badges for any subagent conversation turns visible in DOM
    let prevSubCtx = 0;
    for (let i = 0; i < otherTargets.length; i++) {
      const target = otherTargets[i];
      if (isTargetInProgress(target)) continue;
      const steps = target.fiberInfo?.container?.steps;
      if (Array.isArray(steps) && steps.length > 0) {
        const fb = summarizeFiberSteps(steps, data.lastModel, prevSubCtx);
        if (fb.ctxUsed > 0 || fb.output > 0) {
          prevSubCtx = fb.ctxUsed;
          renderBadgeOnHost(target.host, { ...fb, turn: i + 1 });
        }
      }
    }

    if (hasMountedTurnBadges) {
      document.querySelectorAll('.ag-cs-turn-bar').forEach((b) => {
        if (!activeSet.has(b)) b.remove();
      });
      hasMountedTurnBadges = activeSet.size > 0;
    }
  }

  function hasAnySurroundHudEnabled() {
    return runtime.cfg.hudTopBar === true || runtime.cfg.hudBottomBar === true || runtime.cfg.hudRimProgress === true;
  }

  function hideQuotaTip(owner) {
    if (owner && owner !== runtime.quotaTipOwner) return;
    runtime.quotaTip?.remove();
    runtime.quotaTip = runtime.quotaTipOwner = null;
  }

  function closeDetachedHudOverlays() {
    if (runtime.openPopover && (!runtime.openPopover.isConnected || !runtime.openPopoverAnchor?.isConnected)) closeContextPopover();
    if (runtime.quotaTipOwner && !runtime.quotaTipOwner.isConnected) hideQuotaTip();
  }

  function showQuotaTip(btn) {
    const text = btn.getAttribute('data-quota-tip');
    if (!text || !btn.isConnected || runtime.destroyed) return;
    if (!runtime.quotaTip) {
      runtime.quotaTip = document.createElement('div');
      runtime.quotaTip.className = 'ag-cs-quota-floating-tip';
      runtime.quotaTip.setAttribute('data-ag-no-i18n', '');
      runtime.quotaTip.setAttribute('aria-hidden', 'true'); // The button already names both windows.
      document.body.appendChild(runtime.quotaTip);
    }
    runtime.quotaTipOwner = btn;
    runtime.quotaTip.textContent = text;
    const anchor = btn.getBoundingClientRect();
    const box = runtime.quotaTip.getBoundingClientRect();
    const above = anchor.top - box.height - 5 >= 8;
    runtime.quotaTip.style.bottom = above ? window.innerHeight - anchor.top + 5 + 'px' : 'auto';
    runtime.quotaTip.style.top = above ? 'auto' : Math.max(8, Math.min(window.innerHeight - 8 - box.height, anchor.bottom + 5)) + 'px';
    runtime.quotaTip.style.setProperty('--ag-cs-tip-mid', (anchor.left + anchor.width / 2 - 8) + 'px');
  }

  function createTopHud(card) {
    const bar = document.createElement('div');
    bar.className = 'ag-cs-hud-top-bar';
    bar.setAttribute('data-ag-no-i18n', '');
    function add(parent, tag, cls) {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      return parent.appendChild(el);
    }
    const track = add(bar, 'div', 'ag-cs-hud-top-track');
    const segments = ['#3b82f6', '#a855f7', '#10b981', '#f59e0b', '#64748b', '#ec4899'].map(color => {
      const segment = add(track, 'span');
      segment.style.background = color;
      return segment;
    });
    const row = add(bar, 'div', 'ag-cs-hud-top-row');
    const primary = add(row, 'span', 'ag-cs-hud-rem');
    const secondary = add(row, 'span'), cache = add(row, 'span'), speed = add(row, 'span');
    bar.addEventListener('click', ev => {
      if (ev.target?.closest?.('[data-hud-quota-btn]')) return;
      ev.stopPropagation();
      openContextPopover(bar, resolveCardConvoData(card), 'breakdown');
    });
    bar._agCsHud = { row, segments, primary, secondary, cache, speed, quota: null };
    if (typeof card.insertBefore === 'function') card.insertBefore(bar, card.firstChild);
    else card.appendChild(bar);
    return bar;
  }

  function isQuotaPillIntact(btn, buckets, quotaLabelMode) {
    const arcs = btn.querySelectorAll('circle[data-quota-level]');
    const labels = btn.querySelectorAll('span[data-quota-level]');
    if (arcs.length !== buckets.length || labels.length !== buckets.length) return false;
    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i];
      const label = labels[i];
      if (quotaLabelMode === 'reset' && b.resetCompact) {
        if (!label.querySelector('.ag-cs-quota-reset') || label.firstChild?.nodeType !== 3) return false;
      }
    }
    return true;
  }

  function resolveQuotaTipFreshnessLine(ui, lang) {
    const updatedAt = Number(runtime.quotaCacheUpdatedAt || 0);
    if (!(updatedAt > 0) || typeof usageCore?.fmtQuotaAge !== 'function') return '';
    const src = runtime.quotaCacheSource;
    const nowMs = Date.now();
    const showLine = src === 'snapshot' || src === 'manual' || (nowMs - updatedAt >= 120000);
    if (!showLine) return '';
    const age = usageCore.fmtQuotaAge(updatedAt, nowMs, lang);
    if (!age) return '';
    const label =
      src === 'manual'
        ? ui.quotaSourceManual || 'Refreshed'
        : src === 'snapshot'
        ? ui.quotaSourceSnapshot || 'Cached'
        : ui.quotaSourceHost || 'Local cache';
    return `${label} · ${age}`;
  }

  function syncTopQuota(hud, card, buckets, windows, ui, quotaLabelMode, key, freshLine = '') {
    let btn = hud.quota;
    if (!buckets.length) {
      if (btn) {
        hideQuotaTip(btn);
        if (runtime.openPopoverAnchor === btn) closeContextPopover();
        btn.remove();
        hud.quota = null;
        hud.row.removeAttribute('data-hud-quota');
      }
      return;
    }
    if (!btn) {
      btn = hud.quota = document.createElement('button');
      btn.className = 'ag-cs-hud-quota-pill';
      btn.setAttribute('type', 'button');
      btn.setAttribute('data-hud-quota-btn', '1');
      btn.addEventListener('mouseenter', () => showQuotaTip(btn));
      btn.addEventListener('focus', () => showQuotaTip(btn));
      btn.addEventListener('mouseleave', () => hideQuotaTip(btn));
      btn.addEventListener('blur', () => hideQuotaTip(btn));
      btn.addEventListener('keydown', ev => { if (ev.key === 'Escape') hideQuotaTip(btn); });
      btn.addEventListener('click', ev => {
        ev.stopPropagation();
        hideQuotaTip(btn);
        if (!btn.isConnected || runtime.destroyed) return;
        openContextPopover(btn, resolveCardConvoData(card), 'quotas');
      });
      hud.row.appendChild(btn);
      hud.row.setAttribute('data-hud-quota', '1');
    }
    const ringStyle = runtime.cfg?.quotaRingStyle === 'apple' ? 'apple' : 'claude';
    const fullKey = `${key}|${ringStyle}|${quotaLabelMode}|${freshLine}`;
    const intact = isQuotaPillIntact(btn, buckets, quotaLabelMode);
    if (btn._agCsQuotaKey === fullKey && intact) return;
    const tipLines = buckets.map(b => ui.quotaTipRow(b));
    if (freshLine) tipLines.push(freshLine);
    const tip = tipLines.join('\n');
    btn.setAttribute('data-quota-tip', tip);
    btn.setAttribute('aria-label', ui.tabQuotas + ': ' + tip);
    if (runtime.quotaTipOwner === btn && runtime.quotaTip.textContent !== tip) runtime.quotaTip.textContent = tip;
    const ringSig = `${buckets.length}|${ringStyle}`;
    const arcs = btn.querySelectorAll('circle[data-quota-level]');
    const labels = btn.querySelectorAll('span[data-quota-level]');
    if (btn._agCsRingCount !== ringSig || arcs.length !== buckets.length || labels.length !== buckets.length) {
      btn._agCsRingCount = ringSig;
      btn.innerHTML = (windows?.isDual ? dualRingSvg(windows) : singleRingSvg(buckets[0].remainingPct, buckets[0].color, buckets[0]))
        + `<span>${compactQuotaHtml(buckets, ui, quotaLabelMode)}</span>`;
      btn._agCsQuotaKey = fullKey;
      return;
    }
    arcs.forEach((arc, i) => {
      const b = buckets[buckets.length - 1 - i]; // SVG paints weekly first; labels start with 5h.
      arc.setAttribute('stroke', b.color);
      arc.setAttribute('stroke-opacity', b.remainingPct > 0 ? '1' : '0');
      arc.setAttribute('stroke-dasharray', ringDasharray(arc.getAttribute('r'), b.remainingPct));
      arc.setAttribute('data-quota-level', b.level);
      arc.setAttribute('data-ring-window', b.window);
    });
    labels.forEach((label, i) => {
      const b = buckets[i];
      runtime.setAttrIfChanged(label, 'data-quota-level', b.level);
      const em = label.querySelector('.ag-cs-quota-reset');
      const pct = Math.round(b.remainingPct) + '%';
      if (quotaLabelMode === 'reset' && b.resetCompact) {
        if (!em || label.firstChild?.nodeType !== 3) {
          label.innerHTML = quotaBucketLabelHtml(b, ui, quotaLabelMode);
        } else {
          if (label.firstChild.data !== pct + ' ') label.firstChild.data = pct + ' ';
          if (em.textContent !== b.resetCompact) em.textContent = b.resetCompact;
        }
      } else {
        const text = quotaTag(b, ui) + ' ' + pct;
        if (em || label.textContent !== text) label.textContent = text;
      }
    });
    btn._agCsQuotaKey = fullKey;
  }

  function syncSurroundHud(card, footer, data, precomputedTelemetry = null) {
    const inputBox = card?.closest?.('[data-testid="agent-input-box"]');
    const composerShell = card?.closest?.('#antigravity\\.agentSidePanelInputBox') || card?.parentElement;
    if (!inputBox || !card) return;
    if (!isUsageStatsEnabled() || !hasAnySurroundHudEnabled()) {
      card
        .querySelectorAll('.ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-hud-rim-progress, .ag-cs-hud-footer-chip')
        .forEach((n) => n.remove());
      if (footer) {
        const legacyChip = footer.querySelector('.ag-cs-hud-footer-chip');
        if (legacyChip) legacyChip.remove();
      }
      if (composerShell && composerShell.hasAttribute('data-ag-cs-rim')) {
        composerShell.removeAttribute('data-ag-cs-rim');
        composerShell.style.removeProperty('--ag-cs-rim-color');
      }
      return;
    }
    const d = data || createEmptyConvoData('', getKnownMaxContextForCard(card, data));
    const lang = getLang();
    const ui = uiText(lang);
    const { ring, draftEst, activeQuota } = precomputedTelemetry || getRingTelemetryForCard(card, d);
    const totalW = ring.maxTokens || 256000;
    const pctOf = (v) => Math.max(0, Math.min(100, ((Number(v) || 0) / totalW) * 100)).toFixed(2);
    const chatMsgs =
      d.chatMsgTokens != null ? d.chatMsgTokens : Math.max(0, Number(d.msgTokens || 0) - Number(d.toolResultsTokens || 0));
    const topSpeed = Number(d.displaySpeed || d.lastSpeed || 0);

    // 1. Top HUD Bar (.ag-cs-hud-top-bar)
    let topBar = card.querySelector('.ag-cs-hud-top-bar');
    if (runtime.cfg.hudTopBar === true) {
      if (!topBar) topBar = createTopHud(card);
      const topBarMode = runtime.cfg.hudTopBarMode === 'used' ? 'used' : 'remaining';
      const ctxRemPctRound = Math.round(ring.contextRemainingPct);
      const ctxUsedPctRound = Math.round(ring.contextUsedPct);
      const isLowCtx = Boolean((d.calls > 0 || ring.usedTokens > 0) && ring.contextRemainingPct <= 20);
      const lowCtxAttr = isLowCtx ? (ring.contextRemainingPct <= 10 ? 'danger' : 'warn') : '';
      if (lowCtxAttr) runtime.setAttrIfChanged(topBar, 'data-ctx-low', lowCtxAttr);
      else runtime.removeAttrIfPresent(topBar, 'data-ctx-low');
      const ctxColor = ctxRemPctRound <= 10 ? '#dc3c3d' : ctxRemPctRound <= 30 ? 'var(--ag-cs-warn-fg, #9a5b13)' : '#257de0';
      const windows = ring.dualQuota;
      const buckets = [];
      const remaining = activeQuota?.effectiveRemainingPct;
      if (runtime.cfg.hudTopBarQuota !== false && typeof remaining === 'number') {
        if (windows?.inner) buckets.push(windows.inner);
        if (windows?.outer) buckets.push(windows.outer);
        if (!buckets.length) {
          const level = remaining <= 10 ? 'danger' : remaining <= 30 ? 'warn' : 'ok';
          const source = { resetSeconds: activeQuota.effectiveResetSeconds };
          buckets.push({ window: 'unknown', remainingPct: remaining, level,
            color: level === 'danger' ? '#dc3c3d' : level === 'warn' ? '#fbb315' : '#257de0',
            resetIn: fmtBucketReset(source, lang), resetCompact: fmtBucketResetCompact(source) });
        }
      }
      const quotaLabelMode = runtime.cfg?.hudTopBarQuotaLabel === 'reset' ? 'reset' : 'window';
      const freshLine = buckets.length ? resolveQuotaTipFreshnessLine(ui, lang) : '';
      const quotaKey = buckets.map(b => `${b.window}:${b.remainingPct}:${b.resetIn}:${b.resetCompact}:${b.deltaPct ?? ''}`).join('|');
      const ringStyle = runtime.cfg.quotaRingStyle === 'apple' ? 'apple' : 'claude';
      const topKey = `${topBarMode}|${ctxRemPctRound}|${ctxUsedPctRound}|${lowCtxAttr}|${ring.remainingTokens}|${totalW}|${ring.usedTokens}|${d.sysTokens || 0}|${d.toolsTokens || 0}|${chatMsgs}|${d.toolResultsTokens || 0}|${d.overheadTokens || 0}|${draftEst.tokens}|${Math.round(d.cacheHitPct || 0)}|${topSpeed}|${lang}|${runtime.cfg.hudTopBarQuota}|${remaining}|${quotaKey}|${ringStyle}|${quotaLabelMode}|${freshLine}`;
      if (topBar.getAttribute('data-ag-cs-top-key') !== topKey) {
        topBar.setAttribute('data-ag-cs-top-key', topKey);
        const hud = topBar._agCsHud;
        const draftSuffix = draftEst.tokens > 0 ? ` +${formatCompactK(draftEst.tokens)}` : '';
        const used = topBarMode === 'used';
        const remLabel = ui.remShort || 'Rem', usedLabel = ui.usedWord || 'Used';
        hud.primary.textContent = used
          ? `${usedLabel} ${ctxUsedPctRound}% (${formatCompactK(ring.usedTokens)}${draftSuffix} / ${formatCompactK(totalW)})`
          : `${remLabel} ${ctxRemPctRound}% (${formatCompactK(ring.remainingTokens)} / ${formatCompactK(totalW)})`;
        hud.primary.style.color = ctxColor;
        hud.secondary.textContent = used ? `${remLabel} ${formatCompactK(ring.remainingTokens)}` : `${usedLabel} ${formatCompactK(ring.usedTokens)}${draftSuffix}`;
        hud.cache.textContent = `${ui.cacheShort || 'Cache'} ${Math.round(d.cacheHitPct || 0)}%`;
        hud.speed.hidden = !(topSpeed > 0);
        hud.speed.textContent = topSpeed > 0 ? `⚡ ${topSpeed} tok/s` : '';
        [d.sysTokens, d.toolsTokens, chatMsgs, d.toolResultsTokens, d.overheadTokens, draftEst.tokens].forEach((value, i) => {
          hud.segments[i].style.width = pctOf(value) + '%';
        });
        syncTopQuota(hud, card, buckets, windows, ui, quotaLabelMode, lang + '|' + quotaKey, freshLine);
      } else if (buckets.length > 0 && topBar._agCsHud?.quota && !isQuotaPillIntact(topBar._agCsHud.quota, buckets, quotaLabelMode)) {
        syncTopQuota(topBar._agCsHud, card, buckets, windows, ui, quotaLabelMode, lang + '|' + quotaKey, freshLine);
      }
    } else if (topBar) {
      topBar.remove();
    }

    // 2. Bottom HUD Bar (.ag-cs-hud-bottom-bar)
    let botBar = card.querySelector('.ag-cs-hud-bottom-bar');
    if (runtime.cfg.hudBottomBar === true) {
      if (!botBar) {
        botBar = document.createElement('div');
        botBar.className = 'ag-cs-hud-bottom-bar';
        botBar.setAttribute('data-ag-no-i18n', '');
        botBar.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openContextPopover(botBar, resolveCardConvoData(card, d), 'turns');
        });
        card.appendChild(botBar);
      }
      const qPct = ring.dualQuota?.isDual
        ? compactQuotaHtml([ring.dualQuota.inner, ring.dualQuota.outer], ui)
        : ring.dualQuota?.inner
        ? compactQuotaHtml([ring.dualQuota.inner], ui)
        : activeQuota && typeof activeQuota.effectiveRemainingPct === 'number'
        ? `${Math.round(activeQuota.effectiveRemainingPct)}%`
        : '';
      const botKey = `${d.totalTokens}|${d.turns}|${d.calls}|${d.totalOutput}|${d.subagentTokens}|${qPct}|${lang}`;
      if (botBar.getAttribute('data-ag-cs-bot-key') !== botKey) {
        botBar.setAttribute('data-ag-cs-bot-key', botKey);
        botBar.innerHTML = `
          <span>${escapeHtml(ui.sessionThroughput || 'Session')} <strong>${formatCompactK(d.totalTokens)}</strong></span>
          <span>${d.turns || d.calls} ${escapeHtml(ui.turnsUnit || 'turns')} / ${d.calls} ${escapeHtml(ui.callsUnit || 'calls')}</span>
          <span>${escapeHtml(ui.outShort || 'Out')} ${formatCompactK(d.totalOutput || 0)}</span>
          ${d.subagentCount > 0 ? `<span>🤖 ×${d.subagentCount} (${formatCompactK(d.subagentTokens)})</span>` : ''}
          ${qPct ? `<span>${escapeHtml(ui.modelQuotaRem || 'Quota Rem')} <strong>${qPct}</strong></span>` : ''}
        `;
      }
    } else if (botBar) {
      botBar.remove();
    }

    // 3. Rim Progress Border (data-ag-cs-rim on composerShell + proportional .ag-cs-hud-rim-progress)
    let rimBar = card.querySelector('.ag-cs-hud-rim-progress');
    if (runtime.cfg.hudRimProgress === true) {
      if (composerShell) {
        runtime.setAttrIfChanged(composerShell, 'data-ag-cs-rim', '1');
        if (composerShell.style.getPropertyValue('--ag-cs-rim-color') !== ring.color) {
          composerShell.style.setProperty('--ag-cs-rim-color', ring.color);
        }
      }
      const rimHost = card.querySelector(':scope > div.relative.w-full') || card;
      if (rimHost) {
        if (!rimBar || rimBar.parentElement !== rimHost) {
          rimBar?.remove();
          rimBar = document.createElement('div');
          rimBar.className = 'ag-cs-hud-rim-progress';
          rimBar.setAttribute('aria-hidden', 'true');
          rimBar.setAttribute('data-ag-no-i18n', '');
          const fill = document.createElement('span');
          fill.className = 'ag-cs-hud-rim-fill';
          rimBar.appendChild(fill);
          rimHost.appendChild(rimBar);
        }
        const fill = rimBar.firstElementChild;
        if (fill) {
          const baseUsedPct =
            typeof ring.contextUsedPct === 'number'
              ? ring.contextUsedPct
              : 100 - (typeof ring.remainingPct === 'number' ? ring.remainingPct : ring.pct);
          const usedPct = Math.max(2, Math.min(100, baseUsedPct));
          fill.style.width = `${usedPct.toFixed(1)}%`;
          fill.style.background = ring.color;
        }
      }
    } else {
      if (composerShell && composerShell.hasAttribute('data-ag-cs-rim')) {
        composerShell.removeAttribute('data-ag-cs-rim');
        composerShell.style.removeProperty('--ag-cs-rim-color');
      }
      if (rimBar) rimBar.remove();
    }

    // Clean up any legacy Footer Chip (.ag-cs-hud-footer-chip) left from older versions
    if (footer) {
      const legacyChip = footer.querySelector('.ag-cs-hud-footer-chip');
      if (legacyChip) legacyChip.remove();
    }
  }

  return {
    isMascotEnabled, stepCrab, clearCrabPress, syncCrabVisibility, unmountCrab, syncCrab,
    resolveDotsScope, resolveScopeLocalCascadeId, syncWorkingDotsVisibility, unmountWorkingDots,
    syncWorkingDots, syncWorkingDotsForScope, hasMountedWorkingDots, hasMountedWorkingDotsForCascade,
    isWorkingDotsScopeNode, isInsideWorkingDotsHost,
    getMountedWorkingDotsSlots, clearTurnBadges,
    extractFiberTurnContainer, syncTurnBadges, hasAnySurroundHudEnabled, hideQuotaTip,
    closeDetachedHudOverlays, syncSurroundHud,
    get crabState() { return crabState; },
    get workingDotsState() { return workingDotsSlots.values().next().value || EMPTY_WORKING_DOTS_STATE; },
  };
});
