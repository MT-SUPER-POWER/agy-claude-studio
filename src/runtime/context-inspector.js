(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createContextInspector(runtime) {
  const {
    usageCore, setTimeout, clearTimeout, getLang, uiText, fmtBucketReset, cloudOnlyCascadeIds, MAX_HOME_FULL_STEPS,
    ensureHooks, findCascadeAgentStateProvider, watchAgentStateProvider,
    resolveTrajectoryPayload, resolveCascadeId, recordActiveUsage,
    MAX_ACTIVE_TRAJ_CACHE, MAX_SUBAGENT_TRAJ_CACHE, activeTrajCache, subagentTrajCache,
    pruneMapCache, knownModelMaxCtx, expandedHudGroups, normalizeModelCtxKey,
    getKnownMaxContextForCard, createEmptyConvoData, closeContextPopover, formatCompactK,
    escapeHtml, getCurrentModelLabel, clearQuotaFeedback, setQuotaFeedback,
    getQuotaManualCooldown, formatQuotaCooldownWait, syncPassiveQuotaCache,
    refreshQuotaManually, getRingTelemetryForCard, fillCompactCommand, scheduleSync,
  } = runtime;

  // Icons adapted from Lucide (https://lucide.dev), ISC License
  const TB_ICON_ATTRS = 'class="ag-cs-tb-ico %CLS%" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const ICON_TOOL_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-tool')}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;
  const ICON_SPEED_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-speed')}><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>`;
  const ICON_BOT_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-bot')}><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>`;
  const ICON_CACHE_SVG = `<svg ${TB_ICON_ATTRS.replace('%CLS%', 'is-cache')}><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>`;

  function ringDasharray(radius, pct) {
    const length = 2 * Math.PI * Number(radius);
    return `${(pct * length / 100).toFixed(2)} ${length.toFixed(2)}`;
  }

  function quotaCircle(center, radius, pct, color, cls, bucket, strokeWidth = 2.2) {
    const circle = `cx="${center}" cy="${center}" r="${radius}" fill="none" stroke-width="${strokeWidth}"`;
    const ink = bucket ? ` data-quota-level="${bucket.level}" data-ring-window="${bucket.window}"` : '';
    return `<circle ${circle} stroke="var(--ag-cs-heat-empty)"/><circle ${circle} class="${cls}"${ink} stroke="${color}" stroke-opacity="${pct > 0 ? 1 : 0}" stroke-dasharray="${ringDasharray(radius, pct)}" stroke-linecap="round"/>`;
  }

  function singleRingSvg(pct, color, bucket) {
    return `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">${quotaCircle(8, 5.5, pct, color, 'ag-cs-ring-fill', bucket)}</svg>`;
  }

  function dualRingSvg({ outer, inner }, metric = 'remainingPct') {
    if (runtime.cfg?.quotaRingStyle === 'apple') {
      return `<svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true">${quotaCircle(11, '8.6', outer[metric], outer.color, 'ag-cs-ring-fill ag-cs-ring-outer', outer, 2.2)}${quotaCircle(11, '5.0', inner[metric], inner.color, 'ag-cs-ring-inner', inner, 2.2)}</svg>`;
    }
    // 18px canvas; the 1.5px strokes leave 1.25px of open space between tracks.
    return `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">${quotaCircle(9, '7.25', outer[metric], outer.color, 'ag-cs-ring-fill ag-cs-ring-outer', outer, 1.5)}${quotaCircle(9, '4.5', inner[metric], inner.color, 'ag-cs-ring-inner', inner, 1.5)}</svg>`;
  }

  function quotaTag(bucket, ui) {
    return bucket.window === '5h' ? ui.quota5hTag : bucket.window === 'weekly' ? ui.quota7dTag : ui.quotaFallbackWindowLabel;
  }

  function quotaBucketLabelHtml(bucket, ui, labelMode) {
    const pct = Math.round(bucket.remainingPct) + '%';
    if (labelMode === 'reset' && bucket.resetCompact) {
      return `${pct} <em class="ag-cs-quota-reset">${escapeHtml(bucket.resetCompact)}</em>`;
    }
    return `${escapeHtml(quotaTag(bucket, ui))} ${pct}`;
  }

  function compactQuotaHtml(buckets, ui, labelMode = 'window') {
    return buckets.map(b => `<span data-quota-level="${b.level}">${quotaBucketLabelHtml(b, ui, labelMode)}</span>`).join(' · ');
  }

  function quotaAccent(remaining, window) {
    const ink = remaining <= 10 ? 'danger' : remaining <= 30 ? 'warn' : window === '5h' ? 'inner' : 'outer';
    return `var(--ag-cs-quota-${ink})`;
  }

  function quotaDeltaHtml(bucket) {
    const deltaStr = typeof usageCore?.fmtQuotaDelta === 'function' ? usageCore.fmtQuotaDelta(bucket?.deltaPct) : '';
    if (!deltaStr) return '';
    const dir = bucket.deltaPct > 0 ? 'up' : 'down';
    return ` <span class="ag-cs-ctx-quota-delta is-${dir}" data-quota-delta="${escapeHtml(deltaStr)}">${escapeHtml(deltaStr)}</span>`;
  }

  function quotaBucketBar(bucket, label, lang) {
    const reset = fmtBucketReset(bucket, lang);
    return `<div class="ag-cs-ctx-quota-bucket" data-quota-window="${bucket.window}">
      <div class="ag-cs-ctx-quota-sub"><strong>${escapeHtml(label)}: ${bucket.remainingPct.toFixed(1)}%${quotaDeltaHtml(bucket)}</strong>${reset ? `<span>${escapeHtml(reset)}</span>` : ''}</div>
      <div class="ag-cs-ctx-quota-bar"><span style="width:${bucket.remainingPct}%;background:${quotaAccent(bucket.remainingPct, bucket.window)}"></span></div>
    </div>`;
  }

  function renderContextPopoverContent(pop, data, cascadeId) {
    const lang = getLang();
    const ui = uiText(lang);
    const card = runtime.openPopoverAnchor?.closest?.('.surface-composer-card') || document.querySelector('[data-testid="agent-input-box"] .surface-composer-card');
    const { ring, draftEst, activeQuota } = getRingTelemetryForCard(card, data);
    const totalW = ring.maxTokens || 256000;
    const sys = Number(data?.sysTokens || 0);
    const tools = Number(data?.toolsTokens || 0);
    const toolRes = Number(data?.toolResultsTokens || 0);
    const msgs = Number(
      data?.chatMsgTokens != null ? data.chatMsgTokens : Math.max(0, Number(data?.msgTokens || 0) - toolRes)
    );
    const overhead = Number(data?.overheadTokens || 0);
    const draft = Number(draftEst.tokens || 0);
    const modelName = data?.lastModel || getCurrentModelLabel(card) || ui.activeModelFallback || 'Active Model';
    const remStr = `${formatCompactK(ring.remainingTokens)} / ${formatCompactK(totalW)} (${ring.contextRemainingPct.toFixed(1)}%)`;
    const usedStr = `${formatCompactK(ring.usedTokens)} (${ring.contextUsedPct.toFixed(1)}%)`;
    const isLowCtx = Boolean((data?.calls > 0 || ring.usedTokens > 0) && ring.contextRemainingPct <= 20);
    const lowCtxLevel = ring.contextRemainingPct <= 10 ? 'danger' : 'warn';
    const lowCtxBannerHtml = isLowCtx
      ? `<button type="button" class="ag-cs-ctx-warn-banner" data-ctx-act="compact" data-ctx-low="${lowCtxLevel}">${escapeHtml(
          typeof ui.lowCtxBanner === 'function'
            ? ui.lowCtxBanner(Math.round(ring.contextRemainingPct))
            : `Low context (${Math.round(ring.contextRemainingPct)}% free) — click to fill /compact`
        )}</button>`
      : '';
    const activeReset5h = fmtBucketReset(activeQuota?.b5h, lang);
    const activeResetWeek = fmtBucketReset(activeQuota?.bWeek, lang);
    const windows = ring.dualQuota;
    const quotaBadgeHtml = windows?.isDual
      ? `<span class="ag-cs-ctx-quota-pill">${escapeHtml(ui.quotaRemShort)} ${compactQuotaHtml([windows.inner, windows.outer], ui)}</span>`
      : activeQuota && typeof activeQuota.effectiveRemainingPct === 'number'
        ? `<span class="ag-cs-ctx-quota-pill" style="color:${quotaAccent(activeQuota.effectiveRemainingPct)}">${escapeHtml(ui.quotaRemShort || 'Quota Rem')} ${activeQuota.effectiveRemainingPct.toFixed(1)}%${activeReset5h ? ' · ' + escapeHtml(activeReset5h) : activeResetWeek ? ' · ' + escapeHtml(activeResetWeek) : ''}</span>`
        : '';
    const statusBadgeHtml = data?.isRunning
      ? `<span class="ag-cs-ctx-live-pill">${escapeHtml(data.isThinking ? ui.thinkingEllipsis || 'Thinking…' : ui.streamingEllipsis || 'Streaming…')}</span>`
      : '';

    const pctOf = (v) => Math.max(0, Math.min(100, (v / totalW) * 100)).toFixed(2);
    const polishedHud = runtime.cfg.hudPolish === true;
    const compactTickTip =
      lang === 'zh-CN'
        ? '75% 建议手动 /compact 区间（在自动压缩前主动收口更稳）'
        : lang === 'zh-TW'
        ? '75% 建議手動 /compact 區間（在自動壓縮前主動收口更穩）'
        : lang === 'yue'
        ? '75% 建議手動 /compact 區間（喺自動壓縮之前主動收口更穩陣）'
        : lang === 'ja'
        ? '75% 手動 /compact 推奨ライン（自動圧縮前の整理に最適）'
        : lang === 'ko'
        ? '75% 수동 /compact 권장 구간 (자동 압축 전에 정리하면 안전합니다)'
        : '75% recommended /compact zone (compact before auto-summarization to keep key constraints)';
    const turnCount = Array.isArray(data?.turnDetails) ? data.turnDetails.length : data?.turns || 0;
    const toolCount = (Array.isArray(data?.toolBreakdown) ? data.toolBreakdown.length : 0) + Number(data?.subagentCount || 0);

    let tabBodyHtml = '';
    if (runtime.activeHudTab === 'breakdown') {
      const sysChildren = Array.isArray(data?.sysChildren) ? data.sysChildren : [];
      const toolsChildren = Array.isArray(data?.toolsChildren) ? data.toolsChildren : [];
      const topSteps = Array.isArray(data?.topSteps) ? data.topSteps : [];
      const segRows = [
        {
          id: 'sys',
          color: '#3b82f6',
          label: ui.segSystemRules || 'System & Rules',
          val: sys,
          children: sysChildren,
        },
        {
          id: 'tools',
          color: '#a855f7',
          label: typeof ui.toolDeclarationsN === 'function' ? ui.toolDeclarationsN(toolsChildren.length) : `Tool Declarations (${toolsChildren.length})`,
          val: tools,
          children: toolsChildren,
        },
        {
          id: 'msgs',
          color: '#10b981',
          label: ui.segChatMessages || 'Chat Messages',
          val: msgs,
        },
        {
          id: 'toolres',
          color: '#f59e0b',
          label: ui.segToolResults || 'Tool Results',
          val: toolRes,
          children: topSteps.map((s) => ({ name: s.label || s.name, tokens: s.tokens })),
        },
      ];
      if (overhead > 0) {
        segRows.push({ id: 'overhead', color: '#64748b', label: ui.segOverhead || 'Context Overhead', val: overhead });
      }
      if (draft > 0) {
        segRows.push({
          id: 'draft',
          color: '#ec4899',
          label: typeof ui.liveDraftN === 'function' ? ui.liveDraftN(draftEst.chars) : `Live Draft (${draftEst.chars} chars)`,
          val: draft,
        });
      }
      segRows.push({
        id: 'rem',
        color: ring.color,
        label: ui.segRemaining || 'Remaining Free Capacity',
        val: ring.remainingTokens,
        highlight: true,
      });

      const rulesB = Number(data?.budgets?.rulesTokenBudget || 0);
      const customB = Number(data?.budgets?.customizationTokenBudget || 0);

      tabBodyHtml = `
        <div class="ag-cs-ctx-kpi-grid">
          <div class="ag-cs-ctx-kpi">
            <span class="ag-cs-ctx-k">${escapeHtml(ui.kpiRemaining || 'Remaining Free')}</span>
            <span class="ag-cs-ctx-v" data-ag-live-kpi-rem-v="1" style="color:${ring.color}">${formatCompactK(ring.remainingTokens)} <small>(${ring.contextRemainingPct.toFixed(1)}%)</small></span>
            <span class="ag-cs-ctx-sub" data-ag-live-kpi-rem-sub="1">${escapeHtml(ui.usedWord || 'Used')} ${formatCompactK(ring.usedTokens)} / ${formatCompactK(totalW)}</span>
          </div>
          <div class="ag-cs-ctx-kpi">
            <span class="ag-cs-ctx-k">${escapeHtml(ui.kpiCacheHit || 'Cache Hit Rate')}</span>
            <span class="ag-cs-ctx-v">${(data?.cacheHitPct || 0).toFixed(1)}%</span>
            <span class="ag-cs-ctx-sub">${escapeHtml(ui.cacheReadShort || 'Read')} ${formatCompactK(data?.lastCacheRead || 0)} · ${escapeHtml(ui.cacheFreshShort || 'Fresh')} ${formatCompactK(data?.lastFreshInput || 0)}</span>
          </div>
          <div class="ag-cs-ctx-kpi">
            <span class="ag-cs-ctx-k">${escapeHtml(ui.kpiSpeed || 'Output Speed')}</span>
            <span class="ag-cs-ctx-v">${(data?.displaySpeed || data?.lastSpeed) ? (data.displaySpeed || data.lastSpeed) + ' tok/s' : '—'}</span>
            <span class="ag-cs-ctx-sub">${escapeHtml(ui.speedAvgShort || 'Avg')} ${data?.avgSpeed || 0} tok/s · TTFT ${(data?.avgTtft || data?.lastTtft || 0).toFixed(2)}s</span>
          </div>
          <div class="ag-cs-ctx-kpi">
            <span class="ag-cs-ctx-k">${escapeHtml(ui.kpiSessionTotal || 'Session Total')}</span>
            <span class="ag-cs-ctx-v">${formatCompactK(data?.totalTokens || 0)}</span>
            <span class="ag-cs-ctx-sub">${data?.turns || 0} ${escapeHtml(ui.turnsUnit || 'turns')} · ${data?.calls || 0} ${escapeHtml(ui.callsUnit || 'calls')} · ${escapeHtml(ui.outShort || 'Out')} ${formatCompactK(data?.totalOutput || 0)}</span>
          </div>
        </div>
        <div class="ag-cs-ctx-sec-title">${escapeHtml(ui.ctxBreakdownTitle || 'Context Window Breakdown')}</div>
        <div class="ag-cs-ctx-rows">
          ${segRows
            .map((r) => {
              const hasCh = Array.isArray(r.children) && r.children.length > 0;
              const isExp = hasCh && expandedHudGroups.has(r.id);
              const chHtml = isExp
                ? `<div class="ag-cs-ctx-children">
                    ${r.children
                      .slice(0, 12)
                      .map(
                        (c) => `
                      <div class="ag-cs-ctx-child-row">
                        <span class="ag-cs-ctx-child-name">${escapeHtml(c.name || '')}</span>
                        <span class="ag-cs-ctx-child-val">${formatCompactK(c.tokens || 0)}</span>
                      </div>`
                      )
                      .join('')}
                  </div>`
                : '';
              const labelAttr = r.id === 'draft' ? ' data-ag-live-draft-label="1"' : '';
              const valAttr = r.id === 'draft' ? ' data-ag-live-draft-val="1"' : r.id === 'rem' ? ' data-ag-live-rem-val="1"' : '';
              const fillable = polishedHud && r.id !== 'rem' && r.id !== 'draft';
              const rowPct = Math.max(0, Math.min(100, (r.val / totalW) * 100));
              const usedShare = ring.usedTokens > 0 ? r.val / ring.usedTokens : 0;
              const domTagLabel =
                lang === 'zh-CN'
                  ? '主占比'
                  : lang === 'zh-TW' || lang === 'yue'
                  ? '主佔比'
                  : lang === 'ja'
                  ? '主力'
                  : lang === 'ko'
                  ? '주력'
                  : 'Top';
              const domTag = fillable && ring.usedTokens >= 15000 && usedShare >= 0.45
                ? `<span class="ag-cs-ctx-dom-tag">${escapeHtml(domTagLabel)}</span>`
                : '';
              const fillStyle = fillable ? ` style="--ag-cs-row-pct:${rowPct.toFixed(1)}%;--ag-cs-row-color:${r.color}"` : '';
              return `
                <div class="ag-cs-ctx-row${r.highlight ? ' is-highlight' : ''}${hasCh ? ' is-expandable' : ''}${fillable ? ' has-fill' : ''}"${fillStyle} ${hasCh ? `data-expand-group="${r.id}"` : ''}>
                  <span class="ag-cs-ctx-row-label"><span class="ag-cs-ctx-dot" style="background:${r.color}"></span><span${labelAttr}>${escapeHtml(r.label)}</span>${domTag}${hasCh ? ` <small class="ag-cs-ctx-caret">${isExp ? '▾' : '▸'}</small>` : ''}</span>
                  <span class="ag-cs-ctx-row-val"${valAttr}>${formatCompactK(r.val)} <small>(${((r.val / totalW) * 100).toFixed(1)}%)</small></span>
                </div>
                ${chHtml}`;
            })
            .join('')}
        </div>
        ${
          rulesB > 0 || customB > 0
            ? `<div class="ag-cs-ctx-budgets">
                <span>${escapeHtml(ui.rulesBudget || 'Rules Budget')}: <strong>${formatCompactK(rulesB)}</strong></span>
                <span>${escapeHtml(ui.customBudget || 'Custom Budget')}: <strong>${formatCompactK(customB)}</strong></span>
                <span>${escapeHtml(ui.maxWindow || 'Max Window')}: <strong>${formatCompactK(totalW)}</strong></span>
              </div>`
            : ''
        }
        <div class="ag-cs-ctx-sec-title">${escapeHtml(ui.latestCallTitle || 'Latest Model Call')}</div>
        <div class="ag-cs-ctx-latest-grid">
          <div><span>${escapeHtml(ui.freshIn || 'Fresh In')}</span><strong>${formatCompactK(data?.lastFreshInput || 0)}</strong></div>
          <div><span>${escapeHtml(ui.cacheRead || 'Cache Read')}</span><strong>${formatCompactK(data?.lastCacheRead || 0)}</strong></div>
          <div><span>${escapeHtml(ui.replyOutput || 'Output')}</span><strong>${formatCompactK(data?.lastOutput || 0)}</strong></div>
          <div><span>${escapeHtml(ui.thinkingTokens || 'Thinking')}</span><strong>${formatCompactK(data?.lastThinking || 0)}</strong></div>
        </div>
      `;
    } else if (runtime.activeHudTab === 'turns') {
      const turns = Array.isArray(data?.turnDetails) ? data.turnDetails.slice().reverse() : [];
      if (turns.length === 0) {
        tabBodyHtml = `<div class="ag-cs-ctx-empty">${escapeHtml(ui.turnsEmpty || 'No turn records in active conversation yet.')}</div>`;
      } else {
        tabBodyHtml = `
          <div class="ag-cs-ctx-turns-list">
            ${turns
              .map((t) => {
                const dSign = t.ctxDelta >= 0 ? '+' : '';
                const dCls = t.ctxDelta >= 15000 ? 'is-high' : t.ctxDelta >= 5000 ? 'is-mid' : '';
                return `
                  <div class="ag-cs-ctx-turn-item">
                    <div class="ag-cs-ctx-turn-top">
                      <span class="ag-cs-ctx-turn-idx">#T${t.turn}</span>
                      <span class="ag-cs-ctx-turn-model">${escapeHtml(t.model || modelName)}</span>
                      <span class="ag-cs-ctx-turn-ctx">${escapeHtml(ui.ctxShort || 'Ctx')} ${formatCompactK(t.ctxUsed)}</span>
                      <span class="ag-cs-ctx-turn-delta ${dCls}">${dSign}${formatCompactK(t.ctxDelta)}</span>
                    </div>
                    ${t.userPreview ? `<div class="ag-cs-ctx-turn-prompt">${escapeHtml(t.userPreview)}</div>` : ''}
                    <div class="ag-cs-ctx-turn-meta">
                      <span>${escapeHtml(ui.outShort || 'Out')} ${formatCompactK(t.output)}</span>
                      ${t.thinking > 0 ? `<span>${escapeHtml(ui.thinkShort || 'Think')} ${formatCompactK(t.thinking)}</span>` : ''}
                      ${t.toolCalls > 0 ? `<span>${polishedHud ? ICON_TOOL_SVG : '🔧 '}×${t.toolCalls}</span>` : ''}
                      ${t.speed > 0 ? `<span>${polishedHud ? ICON_SPEED_SVG : '⚡ '}${t.speed} tok/s</span>` : ''}
                      ${polishedHud
                        ? `<span title="${escapeHtml(ui.cacheShort || 'Cache')} ${t.cacheHitPct}%">${ICON_CACHE_SVG}${t.cacheHitPct}%</span>`
                        : `<span>${escapeHtml(ui.cacheShort || 'Cache')} ${t.cacheHitPct}%</span>`}
                      ${t.subagentCalls > 0 ? `<span class="ag-cs-ctx-subagent-tag">${polishedHud ? ICON_BOT_SVG : '🤖 '}×${t.subagentCount || t.subagentCalls} (${formatCompactK(t.subagentTokens)})</span>` : ''}
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }
    } else if (runtime.activeHudTab === 'tools') {
      const toolsList = Array.isArray(data?.toolBreakdown) ? data.toolBreakdown : [];
      const subList = Array.isArray(data?.subagents) ? data.subagents : [];
      const maxToolTok = toolsList.reduce((m, x) => Math.max(m, x.tokens || 0), 1);
      const subHead =
        typeof ui.subagentsHeading === 'function'
          ? ui.subagentsHeading(data?.subagentCount || 0, data?.subagentCalls || 0, formatCompactK(data?.subagentTokens || 0))
          : `Subagents (${data?.subagentCount || 0} · ${data?.subagentCalls || 0} calls · Total ${formatCompactK(data?.subagentTokens || 0)})`;
      const toolHead =
        typeof ui.toolResultsHeading === 'function'
          ? ui.toolResultsHeading(formatCompactK(data?.toolResultsTokens || 0))
          : `Tool Results Leaderboard (${formatCompactK(data?.toolResultsTokens || 0)} tok)`;
      tabBodyHtml = `
        <div class="ag-cs-ctx-sec-title">${escapeHtml(subHead)}</div>
        ${
          subList.length === 0
            ? `<div class="ag-cs-ctx-empty-sm">${escapeHtml(ui.noSubagents || 'No subagents invoked in this session.')}</div>`
            : `<div class="ag-cs-ctx-sub-list">
                ${subList
                  .map(
                    (s, idx) => `
                  <div class="ag-cs-ctx-sub-item">
                    <div class="ag-cs-ctx-sub-head">
                      <strong>${polishedHud ? ICON_BOT_SVG : '🤖 '}#${idx + 1} (${escapeHtml(s.shortId || s.id || 'sub')}) ${s.isRunning ? `<em class="ag-cs-ctx-active-tag">${escapeHtml(ui.runningTag || 'Running')}</em>` : ''}</strong>
                      <span>${formatCompactK(s.totalTokens)} tok</span>
                    </div>
                    <div class="ag-cs-ctx-sub-meta">
                      <span>${escapeHtml(s.model || modelName)}</span>
                      <span>${s.calls || 0} ${escapeHtml(ui.callsUnit || 'calls')} / ${s.steps || 0} ${escapeHtml(ui.stepsUnit || 'steps')}</span>
                      <span>${escapeHtml(ui.outShort || 'Out')} ${formatCompactK(s.outputTokens || 0)}</span>
                      ${s.toolCount > 0 ? `<span>${polishedHud ? ICON_TOOL_SVG : '🔧 '}×${s.toolCount}</span>` : ''}
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
        <div class="ag-cs-ctx-sec-title">${escapeHtml(toolHead)}</div>
        ${
          toolsList.length === 0
            ? `<div class="ag-cs-ctx-empty-sm">${escapeHtml(ui.noToolOutputs || 'No tool output data yet.')}</div>`
            : `<div class="ag-cs-ctx-tool-list">
                ${toolsList
                  .slice(0, 12)
                  .map(
                    (t) => `
                  <div class="ag-cs-ctx-tool-row">
                    <div class="ag-cs-ctx-tool-info">
                      <span class="ag-cs-ctx-tool-name">${escapeHtml(t.name)} <small>×${t.count}</small></span>
                      <span class="ag-cs-ctx-tool-val">~${formatCompactK(t.tokens)}</span>
                    </div>
                    <div class="ag-cs-ctx-tool-bar"><span style="width:${Math.min(100, ((t.tokens || 0) / maxToolTok) * 100).toFixed(1)}%"></span></div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      `;
    } else if (runtime.activeHudTab === 'quotas') {
      syncPassiveQuotaCache();
      const groups = Array.isArray(runtime.cachedQuotaData?.groups) ? runtime.cachedQuotaData.groups : [];
      const cd = getQuotaManualCooldown();
      const waitStr = cd.inCooldown ? formatQuotaCooldownWait(cd.remainingSec, lang) : '';
      const isQuotaRefreshing = Boolean(runtime.quotaFetchPromise);
      const refreshQuotaLabel = isQuotaRefreshing
        ? ui.quotaRefreshingLabel || 'Refreshing…'
        : cd.inCooldown
        ? `↻ ${typeof ui.quotaCooldownShort === 'function' ? ui.quotaCooldownShort(waitStr) : `Wait ${waitStr}`}`
        : `↻ ${ui.quotaManualRefreshBtn || 'Refresh'}`;
      const refreshQuotaTitle = cd.inCooldown
        ? typeof ui.quotaCooldownMsg === 'function'
          ? ui.quotaCooldownMsg(waitStr)
          : `Quotas were just refreshed — available again in ${waitStr}`
        : ui.quotaManualRefreshTitle || 'Manually refresh model quotas (once every 3 minutes)';
      const sourceLabel =
        runtime.quotaCacheSource === 'modelQuotaApi' || runtime.quotaCacheSource === 'userStatus'
          ? ui.quotaSourceHost || 'Local cache'
          : runtime.quotaCacheSource === 'manual'
          ? ui.quotaSourceManual || 'Refreshed'
          : runtime.quotaCacheSource === 'snapshot'
          ? ui.quotaSourceSnapshot || 'Cached'
          : '';
      const freshnessAge =
        runtime.quotaCacheUpdatedAt > 0 && typeof usageCore?.fmtQuotaAge === 'function'
          ? usageCore.fmtQuotaAge(runtime.quotaCacheUpdatedAt, Date.now(), lang)
          : '';
      const sourceMetaText =
        sourceLabel && freshnessAge ? `${sourceLabel} · ${freshnessAge}` : sourceLabel || freshnessAge;
      tabBodyHtml = `
        <div class="ag-cs-ctx-sec-head">
          <div class="ag-cs-ctx-sec-title">${escapeHtml(ui.quotaPoolsTitle || 'Model Quota Pools Remaining')}</div>
          <div class="ag-cs-ctx-sec-meta">
            ${sourceMetaText ? `<span class="ag-cs-ctx-quota-source" data-quota-source="${escapeHtml(runtime.quotaCacheSource || 'none')}">${escapeHtml(sourceMetaText)}</span>` : ''}
            <button type="button" class="ag-cs-ctx-act-btn ag-cs-ctx-quota-refresh-btn${cd.inCooldown ? ' is-cooldown' : ''}" data-ctx-act="refresh-quota" title="${escapeHtml(refreshQuotaTitle)}">${escapeHtml(refreshQuotaLabel)}</button>
          </div>
        </div>
        ${
          groups.length === 0
            ? `<div class="ag-cs-ctx-empty-sm">${escapeHtml(isQuotaRefreshing ? ui.quotaLoading || 'Loading model quota status…' : ui.quotaPassiveEmpty || 'No local quota cache yet — click refresh to fetch manually')}</div>`
            : `<div class="ag-cs-ctx-quota-list">
                ${groups
                  .map((g) => {
                    const qPct = typeof g.effectiveRemainingPct === 'number' ? g.effectiveRemainingPct : 0;
                    const qCol = quotaAccent(qPct);
                    const isAct = activeQuota && activeQuota.groupName === g.groupName;
                    const windows = usageCore.computeDualQuotaRings(g);
                    const isFallbackWin = Boolean(g.isPerModelFallback || g.bWeek?.window === 'unknown');
                    const single = windows.inner || windows.outer || (isFallbackWin ? g.bWeek : null);
                    const reset = fmtBucketReset(single, lang);
                    const singleLabel = windows.inner ? ui.quota5hTag : windows.outer ? ui.weeklyLabel : ui.quotaFallbackWindowLabel;
                    const memberList = Array.isArray(g.memberFamilies) && g.memberFamilies.length > 1 ? g.memberFamilies : null;
                    const membersTip = memberList ? memberList.join(' · ') : '';
                    const membersBadge = memberList
                      ? `<span class="ag-cs-ctx-quota-members" title="${escapeHtml(membersTip)}">${escapeHtml(
                          typeof ui.quotaPoolModelsCount === 'function'
                            ? ui.quotaPoolModelsCount(memberList.length)
                            : `${memberList.length} models shared`
                        )}</span>`
                      : '';
                    return `
                      <div class="ag-cs-ctx-quota-row${isAct ? ' is-active' : ''}">
                        <div class="ag-cs-ctx-quota-top">
                          ${windows.isDual ? dualRingSvg(windows) : ''}
                          <span><strong${membersTip ? ` title="${escapeHtml(membersTip)}"` : ''}>${escapeHtml(g.groupName)}</strong>${isAct ? ` <em class="ag-cs-ctx-active-tag">${escapeHtml(ui.activeTag || 'Active')}</em>` : ''}</span>
                          <span style="color:${qCol};font-weight:600">${escapeHtml(ui.remShort || 'Rem')} ${qPct.toFixed(1)}%</span>
                        </div>
                        ${windows.isDual
                          ? `<div class="ag-cs-ctx-quota-buckets">${quotaBucketBar(windows.inner, ui.quota5hTag, lang)}${quotaBucketBar(windows.outer, ui.weeklyLabel, lang)}</div>${membersBadge ? `<div class="ag-cs-ctx-quota-sub">${membersBadge}</div>` : ''}`
                          : `<div class="ag-cs-ctx-quota-bar"><span style="width:${Math.max(0, Math.min(100, qPct)).toFixed(1)}%;background:${qCol}"></span></div>
                        <div class="ag-cs-ctx-quota-sub">
                          <span>${typeof single?.remainingPct === 'number' ? `${escapeHtml(singleLabel)}: ${single.remainingPct.toFixed(1)}%${quotaDeltaHtml(single)}${reset ? ` (${escapeHtml(reset)})` : ''}` : ''}</span>${membersBadge}
                        </div>`}
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;
    }

    const tabTurnsLabel = typeof ui.tabTurnsN === 'function' ? ui.tabTurnsN(turnCount) : `Turns (${turnCount})`;
    const tabToolsLabel = typeof ui.tabToolsN === 'function' ? ui.tabToolsN(toolCount) : `Tools (${toolCount})`;
    const activeFeedback = runtime.quotaFeedback && Date.now() < runtime.quotaFeedback.until ? runtime.quotaFeedback : null;
    const prevBodyScrollTop = pop.querySelector('.ag-cs-ctx-body')?.scrollTop || 0;

    pop.innerHTML = `
      <div class="ag-cs-ctx-top-bar">
        <div class="ag-cs-ctx-top-row">
          <div class="ag-cs-ctx-title-wrap">
            <span class="ag-cs-ctx-title">${escapeHtml(ui.popoverTitle || 'Context & Token HUD')}</span>
            ${statusBadgeHtml}
          </div>
          <div class="ag-cs-ctx-actions">
            <button type="button" class="ag-cs-ctx-act-btn" data-ctx-act="compact" title="${escapeHtml(ui.compactBtnTitle || 'Fill /compact into composer')}">/compact</button>
            <button type="button" class="ag-cs-ctx-act-btn" data-ctx-act="copy" title="${escapeHtml(ui.copyBtnTitle || 'Copy telemetry report')}">${escapeHtml(ui.copyBtnLabel || 'Copy')}</button>
            <button type="button" class="ag-cs-ctx-act-btn" data-ctx-act="refresh" title="${escapeHtml(ui.refreshBtnTitle || 'Refresh telemetry')}">↻</button>
            <button type="button" class="ag-cs-ctx-act-btn is-close" data-ctx-act="close" title="${escapeHtml(ui.closeBtnTitle || 'Close')}">×</button>
          </div>
        </div>
        <span class="ag-cs-ctx-model-badge">${escapeHtml(modelName)}</span>
      </div>
      <div class="ag-cs-ctx-hero">
        <div class="ag-cs-ctx-hero-line">
          <span class="ag-cs-ctx-rem-main" data-ag-live-rem-hero="1" style="color:${ring.color}">${escapeHtml(ui.remAvailLabel || 'Remaining')} ${remStr}</span>
          <span class="ag-cs-ctx-used-sub" data-ag-live-used="1">${escapeHtml(ui.usedWord || 'Used')} ${usedStr}${draft > 0 ? ` · ${escapeHtml(ui.draftWord || 'Draft')} +${formatCompactK(draft)}` : ''}</span>
        </div>
        ${lowCtxBannerHtml}
        ${quotaBadgeHtml ? `<div class="ag-cs-ctx-hero-sub">${quotaBadgeHtml}</div>` : ''}
        ${polishedHud ? '<div class="ag-cs-ctx-bar-wrap">' : ''}
        <div class="ag-cs-ctx-bar">
          <span class="ag-cs-ctx-seg-sys" style="width:${pctOf(sys)}%" title="${escapeHtml(ui.segSystemRules || 'System')}: ${formatCompactK(sys)}"></span>
          <span class="ag-cs-ctx-seg-tools" style="width:${pctOf(tools)}%" title="${escapeHtml(ui.toolsShort || 'Tools')}: ${formatCompactK(tools)}"></span>
          <span class="ag-cs-ctx-seg-msgs" style="width:${pctOf(msgs)}%" title="${escapeHtml(ui.segChatMessages || 'Messages')}: ${formatCompactK(msgs)}"></span>
          <span class="ag-cs-ctx-seg-toolres" style="width:${pctOf(toolRes)}%" title="${escapeHtml(ui.segToolResults || 'Tool Results')}: ${formatCompactK(toolRes)}"></span>
          ${overhead > 0 ? `<span class="ag-cs-ctx-seg-overhead" style="width:${pctOf(overhead)}%;background:#64748b" title="${escapeHtml(ui.segOverhead || 'Context Overhead')}: ${formatCompactK(overhead)}"></span>` : ''}
          <span class="ag-cs-ctx-seg-draft" data-ag-live-draft-seg="1" style="width:${pctOf(draft)}%" title="${escapeHtml(ui.draftWord || 'Draft')}: ${formatCompactK(draft)}"></span>
        </div>
        ${polishedHud ? `<span class="ag-cs-ctx-compact-tick${ring.contextUsedPct >= 75 ? ' is-reached' : ''}" title="${escapeHtml(compactTickTip)}"></span></div>` : ''}
      </div>
      <div class="ag-cs-ctx-tabs" role="tablist">
        <button type="button" role="tab" class="ag-cs-ctx-tab${runtime.activeHudTab === 'breakdown' ? ' is-active' : ''}" data-ctx-tab="breakdown">${escapeHtml(ui.tabBreakdown || 'Breakdown')}</button>
        <button type="button" role="tab" class="ag-cs-ctx-tab${runtime.activeHudTab === 'turns' ? ' is-active' : ''}" data-ctx-tab="turns">${escapeHtml(tabTurnsLabel)}</button>
        <button type="button" role="tab" class="ag-cs-ctx-tab${runtime.activeHudTab === 'tools' ? ' is-active' : ''}" data-ctx-tab="tools">${escapeHtml(tabToolsLabel)}</button>
        <button type="button" role="tab" class="ag-cs-ctx-tab${runtime.activeHudTab === 'quotas' ? ' is-active' : ''}" data-ctx-tab="quotas">${escapeHtml(ui.tabQuotas || 'Quotas')}</button>
      </div>
      <div class="ag-cs-ctx-body">
        ${activeFeedback ? `<div class="ag-cs-ctx-quota-hint" role="status" data-kind="${escapeHtml(activeFeedback.kind || 'info')}">${escapeHtml(activeFeedback.text)}</div>` : ''}
        ${tabBodyHtml}
      </div>
    `;
    pop._agCsRenderedData = data;
    pop._agCsHadDraft = draft > 0;
    pop._agCsLowCtxAttr = isLowCtx ? lowCtxLevel : '';
    const newBodyEl = pop.querySelector('.ag-cs-ctx-body');
    if (newBodyEl && prevBodyScrollTop > 0) newBodyEl.scrollTop = prevBodyScrollTop;

    pop.querySelectorAll('button[data-ctx-tab]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        runtime.activeHudTab = btn.getAttribute('data-ctx-tab') || 'breakdown';
        renderContextPopoverContent(pop, data, cascadeId);
        if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(pop, runtime.openPopoverAnchor);
      });
    });

    pop.querySelectorAll('button[data-ctx-act]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.getAttribute('data-ctx-act');
        if (act === 'close') {
          closeContextPopover();
        } else if (act === 'compact') {
          const targetCard = card;
          closeContextPopover();
          fillCompactCommand(targetCard);
        } else if (act === 'copy') {
          const curLang = getLang();
          const curUi = uiText(curLang);
          const safeData = data || createEmptyConvoData(cascadeId, getKnownMaxContextForCard(card, data));
          const textPayload =
            typeof usageCore.buildTelemetryReport === 'function'
              ? usageCore.buildTelemetryReport(safeData, draftEst, runtime.cachedQuotaData, activeQuota, curLang)
              : JSON.stringify(safeData || {}, null, 2);

          const writeClipboard = async () => {
            if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
              return false;
            }
            try {
              await navigator.clipboard.writeText(textPayload);
              return true;
            } catch {
              return false;
            }
          };

          const setFeedback = (label, stateKind) => {
            if (!btn.isConnected) return;
            clearTimeout(btn._agCsFeedbackTimer);
            btn.setAttribute('data-action-state', stateKind);
            btn.textContent = label;
            btn._agCsFeedbackTimer = setTimeout(() => {
              if (!btn.isConnected) return;
              const resetUi = uiText(getLang());
              btn.removeAttribute('data-action-state');
              btn.textContent = resetUi.copyBtnLabel || 'Copy';
            }, 1400);
          };

          writeClipboard().then((clipOk) => {
            setFeedback(
              clipOk ? curUi.copiedBtnLabel || '✓ Copied' : curUi.actionFailedLabel || '✕ Failed',
              clipOk ? 'ok' : 'error'
            );
          });
        } else if (act === 'refresh' || act === 'refresh-quota') {
          const curLang = getLang();
          const curUi = uiText(curLang);
          const applyQuotaManualOutcome = (qRes) => {
            if (runtime.destroyed || !qRes || qRes.status === 'aborted') return;
            if (qRes.status === 'cooldown') {
              const waitStr = formatQuotaCooldownWait(qRes.remainingSec, curLang);
              const msg =
                typeof curUi.quotaCooldownMsg === 'function'
                  ? curUi.quotaCooldownMsg(waitStr)
                  : `Quotas were just refreshed — available again in ${waitStr}`;
              setQuotaFeedback(msg, 'cooldown');
              if (act === 'refresh' && btn.isConnected) {
                clearTimeout(btn._agCsFeedbackTimer);
                btn.setAttribute('data-action-state', 'cooldown');
                btn.setAttribute('title', msg);
                btn._agCsFeedbackTimer = setTimeout(() => {
                  if (!btn.isConnected) return;
                  const resetUi = uiText(getLang());
                  btn.removeAttribute('data-action-state');
                  btn.setAttribute('title', resetUi.refreshBtnTitle || 'Refresh telemetry');
                }, 2200);
              }
            } else if (qRes.status === 'after-turn' || qRes.status === 'enable-indicator' || qRes.status === 'panel-open') {
              const hint = qRes.status === 'after-turn' ? curUi.quotaRefreshAfterTurn :
                qRes.status === 'enable-indicator' ? curUi.quotaRefreshEnableIndicator : curUi.quotaRefreshPanelOpen;
              setQuotaFeedback(hint, 'info');
            } else if (qRes.status === 'unavailable') {
              setQuotaFeedback(
                curUi.quotaRefreshUnavailable || 'Manual refresh is temporarily unavailable; showing local cache',
                'info'
              );
            } else if (qRes.status === 'refreshed') {
              clearQuotaFeedback();
              scheduleSync();
              if (runtime.openPsDrawer && runtime.openPsDrawer.isConnected && typeof runtime.openPsDrawer._agCsRefreshContent === 'function') {
                runtime.openPsDrawer._agCsRefreshContent();
              }
            }
          };

          if (act === 'refresh-quota') {
            const qProm = refreshQuotaManually(card, data, cascadeId);
            if (runtime.quotaFetchPromise && runtime.openPopover === pop && pop.isConnected) {
              renderContextPopoverContent(pop, data, cascadeId);
              if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(pop, runtime.openPopoverAnchor);
            }
            qProm.then((qRes) => {
              if (runtime.destroyed || qRes?.status === 'aborted') return;
              applyQuotaManualOutcome(qRes);
              if (runtime.openPopover === pop && pop.isConnected) {
                const latest = activeTrajCache.get(cascadeId)?.data || data;
                renderContextPopoverContent(pop, latest, cascadeId);
                if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(pop, runtime.openPopoverAnchor);
              }
            });
          } else {
            const convoProm = cascadeId ? fetchActiveConvo(cascadeId, true) : Promise.resolve(null);
            const quotaProm = refreshQuotaManually(card, data, cascadeId);
            Promise.all([convoProm, quotaProm]).then(([fresh, qRes]) => {
              if (runtime.destroyed || qRes?.status === 'aborted') return;
              applyQuotaManualOutcome(qRes);
              if (runtime.openPopover === pop && pop.isConnected) {
                renderContextPopoverContent(pop, fresh || data, cascadeId);
                if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(pop, runtime.openPopoverAnchor);
                if (qRes?.status === 'cooldown') {
                  const freshBtn = pop.querySelector('button[data-ctx-act="refresh"]');
                  if (freshBtn) {
                    const waitStr = formatQuotaCooldownWait(qRes.remainingSec, getLang());
                    const latestUi = uiText(getLang());
                    const msg =
                      typeof latestUi.quotaCooldownMsg === 'function'
                        ? latestUi.quotaCooldownMsg(waitStr)
                        : `Quotas were just refreshed — available again in ${waitStr}`;
                    freshBtn.setAttribute('data-action-state', 'cooldown');
                    freshBtn.setAttribute('title', msg);
                  }
                }
              }
            });
          }
        }
      });
    });

    pop.querySelectorAll('[data-expand-group]').forEach((row) => {
      row.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const gid = row.getAttribute('data-expand-group');
        if (!gid) return;
        if (expandedHudGroups.has(gid)) expandedHudGroups.delete(gid);
        else expandedHudGroups.add(gid);
        renderContextPopoverContent(pop, data, cascadeId);
        if (runtime.openPopoverAnchor) positionPopoverAboveAnchor(pop, runtime.openPopoverAnchor);
      });
    });
  }

  function positionPopoverAboveAnchor(pop, anchor) {
    if (!pop || !anchor) return;
    const aRect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 900;
    const vh = window.innerHeight || 700;
    const placeAbove = aRect.top >= 240 || aRect.top >= vh - aRect.bottom;
    if (aRect.top >= 240) {
      pop.style.maxHeight = Math.min(645, Math.max(220, Math.floor(aRect.top - 16))) + 'px';
    } else if (!placeAbove) {
      pop.style.maxHeight = Math.min(645, Math.max(180, Math.floor(vh - aRect.bottom - 16))) + 'px';
    } else {
      pop.style.maxHeight = Math.min(645, Math.max(180, Math.floor(aRect.top - 16))) + 'px';
    }
    const pRect = pop.getBoundingClientRect();
    const popW = pop.offsetWidth || pop.clientWidth || pRect.width;
    const maxCap = parseFloat(pop.style.maxHeight) || pRect.height;
    const popH = Math.min(pop.offsetHeight || pRect.height, maxCap);
    const left = Math.max(8, Math.min(vw - popW - 8, aRect.right - popW));
    let top = placeAbove ? aRect.top - popH - 8 : aRect.bottom + 8;
    if (placeAbove && top < 8) {
      top = Math.max(8, Math.min(vh - popH - 8, aRect.bottom + 8));
    } else if (!placeAbove && top + popH > vh - 8) {
      top = Math.max(8, aRect.top - popH - 8);
    }
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(Math.max(8, top)) + 'px';
  }

  function openContextPopover(anchor, data, initialTab) {
    if (runtime.openPopover && runtime.openPopoverAnchor === anchor && (!initialTab || runtime.activeHudTab === initialTab)) {
      closeContextPopover();
      return;
    }
    closeContextPopover();
    runtime.closeEffortPopover();
    if (initialTab) runtime.activeHudTab = initialTab;
    const inputBox = anchor?.closest?.('[data-testid="agent-input-box"]') || document.querySelector('[data-testid="agent-input-box"]');
    const cascadeId = resolveCascadeId(inputBox);
    runtime.openPopoverCascadeId = cascadeId;

    const pop = document.createElement('div');
    pop.className = 'ag-cs-ctx-popover';
    pop.setAttribute('data-ag-no-i18n', '');
    runtime.openPopover = pop;
    runtime.openPopoverAnchor = anchor;
    syncPassiveQuotaCache();
    renderContextPopoverContent(pop, data, cascadeId);
    document.body.appendChild(pop);
    positionPopoverAboveAnchor(pop, anchor);

    if (cascadeId) {
      fetchActiveConvo(cascadeId, true).then((fresh) => {
        if (runtime.openPopover === pop && pop.isConnected) {
          const latest = fresh || activeTrajCache.get(cascadeId)?.data || data;
          renderContextPopoverContent(pop, latest, cascadeId);
          positionPopoverAboveAnchor(pop, anchor);
        }
      });
    }
  }

  let lastUserSubmitAt = 0;

  function getDomConvoSignal(cascadeId) {
    const hiddenSelector = '[hidden], [aria-hidden="true"]';
    const secondarySelector = '[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]';
    const nodeCascadeId = (node) => {
      const id = node.closest?.('[data-cascade-id]')?.getAttribute('data-cascade-id');
      return runtime.normalizeCascadeId?.(id) || id || '';
    };
    const inConvoScope = (node) => {
      if (node.closest?.(hiddenSelector)) return false;
      if (!cascadeId) return true;
      if (node.closest?.(secondarySelector)) return false;
      const id = nodeCascadeId(node);
      return !id || id === cascadeId;
    };
    const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"]')).filter(inConvoScope);
    const cv = (cascadeId && views.find((v) => nodeCascadeId(v) === cascadeId)) || views[0];
    const resps = cv ? Array.from(cv.querySelectorAll('[data-testid="agent-response"]')).filter(inConvoScope) : [];
    let fiberStepsLen = 0;
    let fiberRunning = false;
    if (resps.length > 0) {
      const lastResp = resps[resps.length - 1];
      const tf = runtime.extractFiberTurnContainer(lastResp);
      const steps = tf?.container?.steps;
      if (Array.isArray(steps)) {
        fiberStepsLen = steps.length;
        for (let i = Math.max(0, steps.length - 6); i < steps.length; i++) {
          if (steps[i]?.status === 1 || steps[i]?.status === 2) {
            fiberRunning = true;
            break;
          }
        }
      }
    }
    let domRunning = fiberRunning;
    if (!domRunning) {
      const panels = document.querySelectorAll('[data-testid="running-items-panel"]');
      for (const p of panels) {
        if (inConvoScope(p) && String(p.className || '').includes('grid-rows-[1fr]')) {
          domRunning = true;
          break;
        }
      }
    }
    if (!domRunning) {
      const inputBoxes = Array.from(document.querySelectorAll('[data-testid="agent-input-box"]')).filter(inConvoScope);
      const exactBoxes = cascadeId ? inputBoxes.filter((box) => nodeCascadeId(box) === cascadeId) : [];
      const stopSelector = [
        'button[data-testid="input-cancel-button"]:not(:disabled)',
        'button[data-testid="stop-button"]:not(:disabled)',
        'button[data-testid="cancel-button"]:not(:disabled)',
      ].join(', ');
      const hasLayout = !/\bjsdom\b/i.test(document.defaultView?.navigator?.userAgent || '');
      domRunning = (exactBoxes.length ? exactBoxes : inputBoxes).some((box) =>
        Array.from(box.querySelectorAll('button')).some((btn) =>
          inConvoScope(btn) && !btn.disabled && !btn.matches?.(':disabled') &&
          (!hasLayout || btn.offsetParent !== null) && btn.checkVisibility?.({ visibilityProperty: true }) !== false &&
          (btn.matches?.(stopSelector) || /stop|cancel|停止|取消/i.test(btn.getAttribute('aria-label') || ''))
        )
      );
    }
    return {
      // Panels and stop buttons are aggregate signals. Only parent steps contribute to parentDomSig.
      parentDomSig: `${resps.length}:${fiberStepsLen}:${fiberRunning ? 1 : 0}`,
      domSig: `${resps.length}:${fiberStepsLen}:${domRunning ? 1 : 0}`,
      domRunning,
    };
  }

  // The same two slots cover every open inspector (including cloud snapshot streams).
  // Keep the original display order and 12-child presentation cap.
  const LARGE_PARENT_REUSE_MS = 120000;
  const CHILD_ANALYSIS_REUSE_MS = 2500;
  let childReads = 0;
  const childWaiters = [];
  const inFlightChildReads = new Map();
  async function readChild(cm, h, isCurrent, childOpts = null) {
    if (!isCurrent()) return cm;
    const isDotOnlyFn = typeof childOpts?.isDotOnly === 'function' ? childOpts.isDotOnly : () => false;
    const cloud = cm.summaryObj?.cloud === true || cloudOnlyCascadeIds.has(cm.id);

    const checkCachedChild = () => {
      const now = Date.now();
      const cached = subagentTrajCache.get(cm.id);
      if (
        !cloud &&
        cached?.version === cm.version &&
        cached.analysis &&
        ((cached.status === 1 && cm.status === 1) || now - (cached.at || 0) < CHILD_ANALYSIS_REUSE_MS)
      ) {
        return cached.analysis;
      }
      return null;
    };

    const fastCached = checkCachedChild();
    if (fastCached) return { ...cm, analysis: fastCached };

    // Share an in-flight or just-completed fetchActiveConvo BEFORE acquiring a childReads
    // semaphore slot so recursive parent -> child -> grandchild aggregation can never deadlock.
    const activeEntry = activeTrajCache.get(cm.id);
    if (activeEntry?.promise) {
      if (!isDotOnlyFn() && activeEntry.dotOnly) activeEntry.dotOnly = false;
      try {
        await activeEntry.promise;
      } catch {}
      if (!isCurrent()) return cm;
    }
    const postEntry = activeTrajCache.get(cm.id);
    if (
      !cloud &&
      postEntry?.data &&
      postEntry.sumVersion === cm.version &&
      (cm.status === 1 || Date.now() - (postEntry.lastAt || 0) < CHILD_ANALYSIS_REUSE_MS)
    ) {
      subagentTrajCache.delete(cm.id);
      subagentTrajCache.set(cm.id, {
        version: cm.version,
        stepCount: cm.stepCount,
        status: cm.status,
        analysis: postEntry.data,
        at: Date.now(),
      });
      pruneMapCache(subagentTrajCache, MAX_SUBAGENT_TRAJ_CACHE, null);
      return { ...cm, analysis: postEntry.data };
    }

    const existingChild = inFlightChildReads.get(cm.id);
    if (existingChild && existingChild.version === cm.version) {
      existingChild.isCurrentSet.add(isCurrent);
      existingChild.isDotOnlySet.add(isDotOnlyFn);
      try {
        const shared = await existingChild.promise;
        if (!isCurrent()) return cm;
        if (shared) return { ...cm, analysis: shared };
      } catch {
        if (!isCurrent()) return cm;
      } finally {
        existingChild.isCurrentSet.delete(isCurrent);
        existingChild.isDotOnlySet.delete(isDotOnlyFn);
      }
    }

    const rechecked = checkCachedChild();
    if (rechecked) return { ...cm, analysis: rechecked };

    // Publish the shared versioned record BEFORE waiting on the childReads semaphore so
    // concurrent queued readers (e.g. root + parent aggregating the same grandchild) join
    // one promise instead of launching duplicate RPCs when semaphore slots free up.
    const record = {
      version: cm.version,
      isCurrentSet: new Set([isCurrent]),
      isDotOnlySet: new Set([isDotOnlyFn]),
      promise: null,
    };
    const anyConsumerAlive = () => {
      if (runtime.destroyed) return false;
      for (const fn of record.isCurrentSet) {
        if (fn()) return true;
      }
      return false;
    };
    const allConsumersDotOnly = () => {
      for (const fn of record.isDotOnlySet) {
        if (!fn()) return false;
      }
      return true;
    };
    record.promise = (async () => {
      let acquired = false;
      try {
        if (childReads >= 2) await new Promise((resolve) => childWaiters.push(resolve));
        else childReads++;
        acquired = true;
        if (!anyConsumerAlive()) return null;
        const postWaitCached = checkCachedChild();
        if (postWaitCached) return postWaitCached;
        const res = await resolveTrajectoryPayload(cm.id, cm.summaryObj, h, {
          allowTempStream: true,
          timeoutMs: 2500,
          shouldContinue: anyConsumerAlive,
          isDotOnly: allConsumersDotOnly,
        });
        if (!res || !anyConsumerAlive()) return null;
        const analysis = usageCore.analyzeActiveConversation(res, { cascadeId: cm.id });
        subagentTrajCache.delete(cm.id);
        subagentTrajCache.set(cm.id, {
          version: cm.version,
          stepCount: cm.stepCount,
          status: cm.status,
          analysis,
          at: Date.now(),
        });
        pruneMapCache(subagentTrajCache, MAX_SUBAGENT_TRAJ_CACHE, null);
        return analysis;
      } catch {
        return null;
      } finally {
        if (inFlightChildReads.get(cm.id) === record) {
          inFlightChildReads.delete(cm.id);
        }
        if (acquired) {
          const next = childWaiters.shift();
          if (next) next();
          else childReads--;
        }
      }
    })();
    inFlightChildReads.set(cm.id, record);
    try {
      const analysis = await record.promise;
      if (!analysis || !isCurrent()) return cm;
      return { ...cm, analysis };
    } catch {
      return cm;
    }
  }

  function modifiedKey(ts) {
    return ts && typeof ts === 'object' && ts.seconds != null ? `${ts.seconds}:${ts.nanos || 0}` : String(ts || '');
  }

  async function fetchActiveConvo(cascadeId, force = false, scopeEl = null, opts = null) {
    if (!cascadeId || runtime.destroyed) return null;
    const dotOnly = Boolean(opts?.dotOnly);
    const h = ensureHooks(true);
    const liveProv = findCascadeAgentStateProvider(cascadeId, scopeEl);
    if (!h && !liveProv) return null;
    if (h && !h.svc && !h.trajCtx && !liveProv) return null;
    const st = h?.store?.getState?.() || {};
    const rawPrimary = st.trajectorySummaries?.summaries || {};
    const rawFallback = st.cascadeTrajectorySummaries || {};
    const allSummaries = { ...rawFallback, ...rawPrimary };
    const sumEntry = rawPrimary[cascadeId] || rawFallback[cascadeId] || allSummaries[cascadeId];
    const sum = typeof sumEntry?.summary === 'object' && sumEntry.summary ? sumEntry.summary : sumEntry || {};
    const isCloud = Boolean(sum?.cloud === true || cloudOnlyCascadeIds.has(cascadeId));
    const liveState = liveProv ? liveProv.getState?.() || null : null;
    if (liveProv && isCloud) {
      watchAgentStateProvider(cascadeId, liveProv, dotOnly ? { dotOnly: true } : null);
    }
    const liveSlice = liveState?.trajectorySlice || null;
    const liveSteps = Array.isArray(liveSlice?.stepsInSlice) ? liveSlice.stepsInSlice : [];
    const liveLastStep = liveSteps.length > 0 ? liveSteps[liveSteps.length - 1] : null;
    const liveSig = liveState
      ? `${liveSlice?.totalStepsLength || liveSteps.length}:${liveSteps.length}:${liveState.status || 0}:${liveState.fullyIdle ? 1 : 0}:${liveLastStep?.status || 0}:${liveLastStep?.metadata?.modelUsage?.outputTokens || 0}:${liveLastStep?.step?.value?.thinking?.length || 0}:${liveLastStep?.step?.value?.response?.length || 0}:${liveState.contextWindowUsage?.estimatedTokensUsed || 0}`
      : '';
    const stepCount = Math.max(
      Number(sum?.stepCount || 0),
      Number(liveSlice?.totalStepsLength || 0),
      liveSteps.length
    );
    const lastMod = Math.floor(
      typeof usageCore?.tsSec === 'function' ? usageCore.tsSec(sum?.lastModifiedTime) : Number(sum?.lastModifiedTime?.seconds || 0)
    );
    const { domSig, domRunning, parentDomSig } = getDomConvoSignal(cascadeId);
    const parentRunning = !!(
      sum?.notFullyIdle ||
      sum?.hasActivity ||
      sum?.status === 2 ||
      liveState?.status === 2 ||
      (liveState && liveState.fullyIdle === false)
    );
    const running = parentRunning || !!sum?.hasRunningSubagents || domRunning;

    // Discover child subagents belonging to this conversation
    const childMetaList = [];
    for (const [subId, rawEntry] of Object.entries(allSummaries)) {
      if (subId === cascadeId) continue;
      const s = typeof rawEntry?.summary === 'object' && rawEntry.summary ? rawEntry.summary : rawEntry || {};
      const meta = s.trajectoryMetadata || {};
      if (meta.parentConversationId === cascadeId || meta.rootConversationId === cascadeId) {
        childMetaList.push({
          id: subId,
          parentId: meta.parentConversationId || '',
          rootId: meta.rootConversationId || '',
          summary: s.summary || '',
          summaryObj: s,
          stepCount: Number(s.stepCount || 0),
          status: Number(s.status || 1),
          version: `${s.stepCount || 0}:${modifiedKey(s.lastModifiedTime)}:${s.status || 1}`,
          createdAt: meta.createdAt || s.createdTime,
        });
      }
    }

    let entry = activeTrajCache.get(cascadeId);
    if (entry) {
      // Touch for LRU ordering
      activeTrajCache.delete(cascadeId);
      activeTrajCache.set(cascadeId, entry);
    } else {
      entry = {
        fetching: false,
        promise: null,
        needsRefetch: false,
        dirty: false,
        lastStep: -1,
        lastMod: -1,
        lastSubCount: -1,
        lastRunning: false,
        lastDomSig: '',
        lastLiveSig: '',
        lastSig: '',
        inFlightSig: '',
        refetchTimer: null,
        lastAt: 0,
        lastFetchAt: 0,
        lastFetchMs: 0,
        data: null,
      };
      activeTrajCache.set(cascadeId, entry);
      pruneMapCache(
        activeTrajCache,
        MAX_ACTIVE_TRAJ_CACHE,
        runtime.openPopoverCascadeId ? new Set([runtime.openPopoverCascadeId]) : null
      );
    }
    const sumVersion = `${Number(sum?.stepCount || 0)}:${modifiedKey(sum?.lastModifiedTime)}:${Number(sum?.status || 1)}`;
    const now = Date.now();
    const childSig = childMetaList.slice(0, 12).map((cm) => cm.id + ':' + cm.version).join(',');
    const parentSig = `${stepCount}|${modifiedKey(sum.lastModifiedTime)}|${parentRunning ? 1 : 0}|${parentDomSig}|${liveSig}`;
    const reqSig = `${parentSig}|${running ? 1 : 0}|${domSig}|${childSig}`;
    const sigChanged = entry.lastSig !== reqSig;
    const runningChanged = Boolean(entry.data) && Boolean(running) !== Boolean(entry.lastRunning);
    const changed = !entry.data || sigChanged || Boolean(entry.dirty);

    if (entry.promise) {
      // Promote an in-flight dot-only fetch if HUD/Clawd also needs it.
      if (!dotOnly && entry.dotOnly) entry.dotOnly = false;
      // Only queue a follow-up refetch if inputs actually changed from the in-flight request (never just because entry.data is still null).
      if (entry.inFlightSig !== reqSig) {
        entry.inFlightSig = ''; // Superseded: skip queued children and discard late responses.
        entry.needsRefetch = true;
      }
      if (force) {
        entry.needsRefetch = true;
        entry.forceRefetch = true;
      }
      return entry.promise;
    }

    const recentlySubmitted = now - lastUserSubmitAt < 12000;
    const isHot = running || Boolean(entry.data?.isRunning) || recentlySubmitted;
    // Avoid repeatedly re-deserializing heavy conversation protobufs while idle or during rapid updates.
    const isHeavyOrLive =
      entry.lastFetchMs >= 80 ||
      Number(entry.data?.totalSteps || 0) >= 60 ||
      Boolean(liveProv);
    const idleTtlMs = document.hidden
      ? (isHeavyOrLive ? 120000 : 15000)
      : isHeavyOrLive
      ? Math.min(60000, Math.max(15000, Math.round(entry.lastFetchMs * 25)))
      : 3500;
    const hotTtlMs = entry.lastFetchMs >= 200
      ? Math.min(20000, Math.max(4000, Math.round(entry.lastFetchMs * 6)))
      : entry.lastFetchMs >= 80
      ? 2000
      : 1000;
    // Large active locals still need exact history for per-turn badges. Reuse the
    // analysis (not the raw trajectory) on unchanged idle renders; force or changes win.
    const massive = !isCloud && Math.max(stepCount, entry.data?.totalSteps || 0) > MAX_HOME_FULL_STEPS;
    const ttlMs = isHot ? hotTtlMs : massive ? Math.max(idleTtlMs, LARGE_PARENT_REUSE_MS) : idleTtlMs;
    const parentAt = entry.parentAnalysis?.at ?? entry.lastAt;
    if (!force && !changed && entry.data && now - entry.lastAt < ttlMs &&
        (!entry.parentAnalysis || now - parentAt < LARGE_PARENT_REUSE_MS)) {
      return entry.data;
    }
    const computeHeavyCooldownMs = (fetchMs) =>
      fetchMs >= 200 ? Math.min(20000, Math.max(2500, Math.round(fetchMs * 6))) : 0;
    if (!force && entry.data && entry.lastFetchMs >= 200) {
      const baseCooldownMs = computeHeavyCooldownMs(entry.lastFetchMs);
      // Allow running start/stop transitions to refresh after a short floor so HUD/mascot stay responsive.
      const effectiveCooldownMs = runningChanged ? Math.min(baseCooldownMs, 1200) : baseCooldownMs;
      const sinceLastFetch = now - (entry.lastFetchAt || entry.lastAt);
      if (sinceLastFetch < effectiveCooldownMs) {
        if (changed && !entry.refetchTimer && !runtime.destroyed) {
          const remainMs = Math.max(150, effectiveCooldownMs - sinceLastFetch + 50);
          entry.refetchTimer = setTimeout(() => {
            entry.refetchTimer = null;
            if (!runtime.destroyed) scheduleSync();
          }, remainMs);
        }
        return entry.data;
      }
    }

    if (entry.refetchTimer) {
      clearTimeout(entry.refetchTimer);
      entry.refetchTimer = null;
    }
    const reusableParent = massive && !force && !entry.dirty && entry.parentAnalysis?.sig === parentSig &&
      now - parentAt < LARGE_PARENT_REUSE_MS ? entry.parentAnalysis.data : null;
    entry.dirty = false;
    entry.fetching = true;
    entry.dotOnly = dotOnly;
    entry.inFlightSig = reqSig;
    const isDotConsumerAlive = () =>
      !entry.dotOnly ||
      (runtime.cfg.workingDots !== false &&
        (typeof runtime.hasMountedWorkingDotsForCascade !== 'function' ||
          runtime.hasMountedWorkingDotsForCascade(cascadeId)));
    const isCurrent = () => !runtime.destroyed && entry.inFlightSig === reqSig &&
      activeTrajCache.get(cascadeId) === entry && isDotConsumerAlive() &&
      (!scopeEl || runtime.isCardStillInCascade(scopeEl, cascadeId));
    const isEntryDotOnly = () => Boolean(entry.dotOnly);
    const fetchStartedAt = Date.now();
    entry.promise = (async () => {
      try {
        let reusedChildAnalysis = null;
        if (!reusableParent && !force && !isCloud && !liveProv && (!entry.data || entry.sumVersion !== sumVersion)) {
          const pendingChild = inFlightChildReads.get(cascadeId);
          if (pendingChild && pendingChild.version === sumVersion) {
            pendingChild.isCurrentSet.add(isCurrent);
            pendingChild.isDotOnlySet.add(isEntryDotOnly);
            try {
              reusedChildAnalysis = await pendingChild.promise;
            } catch {} finally {
              pendingChild.isCurrentSet.delete(isCurrent);
              pendingChild.isDotOnlySet.delete(isEntryDotOnly);
            }
            if (!isCurrent()) return entry.data;
          }
          if (!reusedChildAnalysis) {
            const subCached = subagentTrajCache.get(cascadeId);
            if (
              subCached?.version === sumVersion &&
              subCached.analysis &&
              Date.now() - (subCached.at || 0) < CHILD_ANALYSIS_REUSE_MS
            ) {
              reusedChildAnalysis = subCached.analysis;
            }
          }
        }
        const res = await (reusableParent || reusedChildAnalysis ? null : resolveTrajectoryPayload(cascadeId, sum, h, {
          scopeEl,
          allowTempStream: !liveProv,
          watchLive: true,
          timeoutMs: 3500,
          isDotOnly: isEntryDotOnly,
          shouldContinue: entry.dotOnly ? isCurrent : undefined,
        }));
        if (!isCurrent() || (!res && !reusableParent && !reusedChildAnalysis)) return entry.data;
        const knownMax = getKnownMaxContextForCard(null, entry.data);
        const analyzed = reusedChildAnalysis
          ? reusedChildAnalysis
          : reusableParent
          ? structuredClone(reusableParent)
          : usageCore.analyzeActiveConversation(res, {
              cascadeId,
              knownLimits: knownMax > 0 ? { maxContextTokens: knownMax } : undefined,
            });
        if (entry.data && entry.data.totalSteps > 0 && analyzed && analyzed.totalSteps === 0 && analyzed.totalCalls === 0) {
          return entry.data;
        }
        if (
          analyzed &&
          analyzed.maxContextTokens > 0 &&
          analyzed.hasActiveLimits &&
          analyzed.hasExactContextLimits !== false &&
          analyzed.lastModel
        ) {
          const mKey = normalizeModelCtxKey(analyzed.lastModel);
          if (mKey) knownModelMaxCtx.set(mKey, analyzed.maxContextTokens);
        }
        if (
          runtime.cfg?.homeLayout === 'studio' &&
          res && analyzed && analyzed.calls > 0 && typeof usageCore.analyzeTrajectoryForUsage === 'function'
        ) {
          try {
            const rec = usageCore.analyzeTrajectoryForUsage(res, sum, cascadeId);
            recordActiveUsage(cascadeId, rec, sumEntry ? sum : undefined);
          } catch {}
        }

        if (!reusableParent) {
          entry.parentAnalysis = null;
          if (!isCloud && Math.max(stepCount, analyzed?.totalSteps || 0) > MAX_HOME_FULL_STEPS &&
              typeof structuredClone === 'function') {
            // Child aggregation mutates its input. Cache the unaggregated analysis,
            // not the trajectory, so child-only changes don't re-open a giant parent.
            try {
              // Before the first child exists the published analysis is read-only;
              // share it rather than retaining a second copy for childless parents.
              const data = childMetaList.length ? structuredClone(analyzed) : analyzed;
              entry.parentAnalysis = { data, sig: parentSig, at: Date.now() };
            } catch {}
          }
        }
        if (childMetaList.length > 0 && typeof usageCore.attachSubagentSummaries === 'function') {
          const subItems = await Promise.all(
            childMetaList.slice(0, 12).map((cm) => readChild(cm, h, isCurrent, { isDotOnly: isEntryDotOnly }))
          );
          if (!isCurrent()) return entry.data;
          usageCore.attachSubagentSummaries(analyzed, subItems);
        }

        entry.data = analyzed;
        entry.sumVersion = sumVersion;
        entry.lastStep = stepCount;
        entry.lastMod = lastMod;
        entry.lastSubCount = childMetaList.length;
        entry.lastRunning = running;
        entry.lastDomSig = domSig;
        entry.lastLiveSig = liveSig;
        entry.lastSig = reqSig;
        entry.lastAt = Date.now();
        entry.lastFetchAt = entry.lastAt;
        entry.lastFetchMs = Math.max(0, entry.lastFetchAt - fetchStartedAt);
      } catch {} finally {
        entry.fetching = false;
        entry.dotOnly = false;
        entry.inFlightSig = '';
        entry.promise = null;
        if (entry.needsRefetch && !runtime.destroyed) {
          entry.needsRefetch = false;
          if (entry.forceRefetch) entry.dirty = true;
          entry.forceRefetch = false;
          if (entry.lastFetchMs >= 200) {
            const cooldownMs = Math.min(20000, Math.max(2500, Math.round(entry.lastFetchMs * 6)));
            const remainMs = Math.max(150, cooldownMs - (Date.now() - (entry.lastFetchAt || entry.lastAt)) + 50);
            if (!entry.refetchTimer) {
              entry.refetchTimer = setTimeout(() => {
                entry.refetchTimer = null;
                if (!runtime.destroyed) scheduleSync();
              }, remainMs);
            }
          } else {
            scheduleSync();
          }
        }
      }
      return entry.data;
    })();
    return entry.promise;
  }

  return {
    ringDasharray, singleRingSvg, dualRingSvg, quotaTag, quotaBucketLabelHtml, compactQuotaHtml,
    renderContextPopoverContent, positionPopoverAboveAnchor, openContextPopover,
    getDomConvoSignal, fetchActiveConvo,
    get lastUserSubmitAt() { return lastUserSubmitAt; },
    set lastUserSubmitAt(value) { lastUserSubmitAt = value; },
  };
});
