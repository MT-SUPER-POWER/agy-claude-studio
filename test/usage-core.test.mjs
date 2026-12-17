import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const usageCore = require('../src/usage-core.js');

test('formatCompactTokens matches expected units and rounding', () => {
  assert.equal(usageCore.formatCompactTokens(0), '0');
  assert.equal(usageCore.formatCompactTokens(949), '949');
  assert.equal(usageCore.formatCompactTokens(1540), '1.5k');
  assert.equal(usageCore.formatCompactTokens(999990), '1M');
  assert.equal(usageCore.formatCompactTokens(647800000), '647.8M');
  assert.equal(usageCore.formatCompactTokens(2500000000), '2.5B');
});

test('formatHomeHour formats AM/PM in zh and en', () => {
  assert.equal(usageCore.formatHomeHour(0, true), '上午 12 点');
  assert.equal(usageCore.formatHomeHour(12, true), '下午 12 点');
  assert.equal(usageCore.formatHomeHour(15, true), '下午 3 点');
  assert.equal(usageCore.formatHomeHour(0, false), '12 AM');
  assert.equal(usageCore.formatHomeHour(14, false), '2 PM');
});

test('analyzeTrajectoryForUsage extracts calls, days, hours, models, and retryInfos fallback', () => {
  const t0 = Math.floor(new Date(2026, 10, 10, 14, 15, 0).getTime() / 1000);
  const t1 = Math.floor(new Date(2026, 10, 11, 9, 30, 0).getTime() / 1000);
  const traj = {
    trajectory: {
      steps: [
        { metadata: { createdAt: { seconds: String(t0), nanos: 0 } } },
        { metadata: { createdAt: { seconds: String(t1), nanos: 0 } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [0],
          metadata: {
            value: {
              modelDisplayName: 'Gemini 4 Argon (High)',
              usage: { inputTokens: '1000', cacheReadTokens: '4000', outputTokens: '500' },
            },
          },
        },
        {
          stepIndices: [1],
          metadata: {
            value: {
              responseModel: 'claude-opus-5.5',
              retryInfos: [
                { usage: { inputTokens: '100', outputTokens: '10' } },
                { usage: { inputTokens: '2000', cacheReadTokens: '8000', cacheWriteTokens: '500', outputTokens: '1000' } },
              ],
            },
          },
        },
      ],
    },
  };
  const rec = usageCore.analyzeTrajectoryForUsage(traj, { stepCount: 2, lastModifiedTime: { seconds: String(t1) } }, 'c1');
  assert.equal(rec.cascadeId, 'c1');
  assert.equal(rec.subagent, false);
  assert.equal(rec.calls, 2);
  assert.equal(rec.days['2026-11-10'].total, 5500);
  assert.equal(rec.days['2026-11-10'].hours[14], 1);
  assert.equal(rec.days['2026-11-11'].total, 11500);
  assert.equal(rec.days['2026-11-11'].hours[9], 1);
  assert.equal(rec.days['2026-11-11'].models['claude-opus-5.5'].total, 11500);
});

test('aggregateUsageRollup excludes subagents from sessions, filters ranges, and picks book yardstick', () => {
  const now = new Date(2026, 10, 14, 12, 0, 0);
  const dToday = usageCore.homeDayKey(now);
  const d10 = usageCore.homeDayKey(new Date(2026, 10, 4, 12, 0, 0));
  const d45 = usageCore.homeDayKey(new Date(2026, 8, 25, 12, 0, 0));

  const records = [
    {
      cascadeId: 'main-1',
      subagent: false,
      days: {
        [dToday]: {
          calls: 3,
          input: 10000,
          output: 2000,
          cacheRead: 30000,
          cacheWrite: 0,
          total: 42000,
          hours: (() => { const a = new Array(24).fill(0); a[15] = 3; return a; })(),
          models: { 'Gemini 4 Argon': { input: 10000, output: 2000, cacheRead: 30000, cacheWrite: 0, total: 42000, calls: 3 } },
        },
        [d45]: {
          calls: 1,
          input: 5000,
          output: 1000,
          cacheRead: 0,
          cacheWrite: 0,
          total: 6000,
          hours: (() => { const a = new Array(24).fill(0); a[8] = 1; return a; })(),
          models: { 'Claude Opus': { input: 5000, output: 1000, cacheRead: 0, cacheWrite: 0, total: 6000, calls: 1 } },
        },
      },
    },
    {
      cascadeId: 'sub-1',
      subagent: true,
      days: {
        [d10]: {
          calls: 2,
          input: 8000,
          output: 2000,
          cacheRead: 0,
          cacheWrite: 0,
          total: 10000,
          hours: (() => { const a = new Array(24).fill(0); a[15] = 2; return a; })(),
          models: { 'Gemini 4 Argon': { input: 8000, output: 2000, cacheRead: 0, cacheWrite: 0, total: 10000, calls: 2 } },
        },
      },
    },
  ];

  const all = usageCore.aggregateUsageRollup(records, 'all', 0.0, true, now);
  assert.equal(all.sessions, 1); // sub-1 excluded!
  assert.equal(all.calls, 6);
  assert.equal(all.tokens, 58000);
  assert.equal(all.activeDays, 3);
  assert.equal(all.peakHour, '下午 3 点');
  assert.equal(all.model, 'Gemini 4 Argon');
  assert.match(all.funBook, /《道德经》/);

  const seven = usageCore.aggregateUsageRollup(records, '7d', 0.0, true, now);
  assert.equal(seven.sessions, 1);
  assert.equal(seven.calls, 3);
  assert.equal(seven.tokens, 42000);
  assert.equal(seven.activeDays, 1);

  const thirty = usageCore.aggregateUsageRollup(records, '30d', 0.0, false, now);
  assert.equal(thirty.tokens, 52000);
  assert.equal(thirty.activeDays, 2);
});

test('homeHeatGrid produces Sunday-aligned 26+ week cells with levels 0..5', () => {
  const now = new Date(2026, 10, 14, 12, 0, 0); // Saturday
  const dToday = usageCore.homeDayKey(now);
  const dPrev = usageCore.homeDayKey(new Date(2026, 10, 13, 12, 0, 0));
  const grid = usageCore.homeHeatGrid({ [dToday]: 10000, [dPrev]: 1500 }, now);
  assert.ok(grid.cells.length >= 26 * 7);
  assert.equal(grid.cells[0].date.length, 10);
  const last = grid.cells[grid.cells.length - 1];
  assert.equal(last.date, dToday);
  assert.equal(last.level, 5);
  const prevCell = grid.cells.find((c) => c.date === dPrev);
  assert.equal(prevCell.level, 1);
});

test('homeChartTicks never produce overlapping labels', () => {
  const widths = new Array(30).fill(42);
  const ticks = usageCore.homeChartTicks(widths, 420, 8, 2);
  assert.ok(ticks.length >= 1);
  assert.equal(ticks[ticks.length - 1].index, 29);
  for (let i = 1; i < ticks.length; i++) {
    assert.ok(ticks[i - 1].left + widths[ticks[i - 1].index] + 8 <= ticks[i].left);
  }
});

test('analyzeActiveConversation handles empty and populated trajectories', () => {
  const empty = usageCore.analyzeActiveConversation(null);
  assert.equal(empty.calls, 0);
  assert.equal(empty.contextUsed, 0);
  assert.equal(empty.isRunning, false);

  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput' } },
      { status: 1, step: { case: 'plannerResponse', value: {} } },
    ],
    generatorMetadata: [
      {
        metadata: {
          value: {
            usage: { inputTokens: '2000', cacheReadTokens: '18000', outputTokens: '500', thinkingOutputTokens: '100' },
            streamingDuration: { seconds: '1', nanos: 0 },
            timeToFirstToken: { seconds: '0', nanos: 500000000 },
            chatStartMetadata: {
              contextWindowMetadata: {
                estimatedTokensUsed: 50000,
                maxContextTokens: 256000,
                tokenBreakdown: {
                  groups: [
                    { type: 1, name: 'System', numTokens: 10000 },
                    { type: 2, name: 'Tools', numTokens: 5000 },
                    { type: 7, name: 'Chat', numTokens: 35000 },
                  ],
                },
              },
            },
          },
        },
      },
    ],
  };
  const info = usageCore.analyzeActiveConversation(traj);
  assert.equal(info.calls, 1);
  assert.equal(info.steps, 2);
  assert.equal(info.contextUsed, 50000);
  assert.equal(info.sysTokens, 10000);
  assert.equal(info.toolsTokens, 5000);
  assert.equal(info.msgTokens, 35000);
  assert.equal(info.cacheHitPct, 90);
  assert.equal(info.lastSpeed, 500);
  assert.equal(info.isRunning, true);
  assert.equal(info.isThinking, true);
});

test('computeRingTelemetry calculates remaining percentage, color thresholds, draft deduction, and quota mode', () => {
  // 1. > 30% remaining -> ok (#257de0)
  const okRing = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 51500, maxContextTokens: 256000 },
    draftTokens: 0,
    ringMode: 'context',
  });
  assert.equal(okRing.mode, 'context');
  assert.equal(okRing.remainingTokens, 204500);
  assert.equal(okRing.pctRound, 80);
  assert.equal(okRing.level, 'ok');
  assert.equal(okRing.color, '#257de0');

  // 2. <= 30% remaining -> warn (#fbb315)
  const warnRing = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 185000, maxContextTokens: 256000 },
    draftTokens: 5000,
    ringMode: 'context',
  });
  assert.equal(warnRing.usedTokens, 190000);
  assert.equal(warnRing.remainingTokens, 66000);
  assert.equal(warnRing.pctRound, 26);
  assert.equal(warnRing.level, 'warn');
  assert.equal(warnRing.color, '#fbb315');

  // 3. <= 10% remaining -> danger (#dc3c3d)
  const dangerRing = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 240000, maxContextTokens: 256000 },
    draftTokens: 0,
    ringMode: 'context',
  });
  assert.equal(dangerRing.pctRound, 6);
  assert.equal(dangerRing.level, 'danger');
  assert.equal(dangerRing.color, '#dc3c3d');

  // 4. Quota mode with valid quotaInfo vs fallback when quotaInfo is null
  const quotaRing = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 50000, maxContextTokens: 256000 },
    quotaInfo: { effectiveRemainingPct: 71.3 },
    ringMode: 'quota',
  });
  assert.equal(quotaRing.mode, 'quota');
  assert.equal(quotaRing.pctRound, 71);
  assert.equal(quotaRing.color, '#257de0');

  const fallbackRing = usageCore.computeRingTelemetry({
    activeInfo: { contextUsed: 128000, maxContextTokens: 256000 },
    quotaInfo: null,
    ringMode: 'quota',
  });
  assert.equal(fallbackRing.mode, 'context');
  assert.equal(fallbackRing.pctRound, 50);
});

test('estimateTextTokens, normalizeQuotaData, and getActiveQuotaInfo handle CJK, code, and model pools', () => {
  assert.equal(usageCore.estimateTextTokens('').tokens, 0);
  const est = usageCore.estimateTextTokens('把右下角的圆环改成显示用量剩余 const x = 42;');
  assert.ok(est.tokens > 5);
  assert.ok(est.cjk >= 10);

  const qData = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Argon (High)',
              quotaInfo: { remainingFraction: 0.75, resetTime: { seconds: String(Math.floor(Date.now() / 1000) + 3600) } },
            },
            {
              label: 'Claude Opus 5.5 (High)',
              quotaInfo: { remainingFraction: 0.2, resetTime: { seconds: String(Math.floor(Date.now() / 1000) + 7200) } },
            },
          ],
        },
      },
    }
  );
  assert.ok(qData.groups.length >= 2);
  const activeArgon = usageCore.getActiveQuotaInfo(qData, 'Gemini 4 Argon (High)');
  assert.ok(activeArgon);
  assert.equal(Math.round(activeArgon.effectiveRemainingPct), 75);
});

test('analyzeActiveConversation splits chatMsgTokens and toolResultsTokens without double-counting and attaches subagent telemetry', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: { seconds: '1700000000' } }, step: { case: 'userInput', value: { query: 'Inspect files' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700000005' }, toolCall: { name: 'read_file' } }, step: { case: 'generic', value: {} } },
      { status: 3, metadata: { createdAt: { seconds: '1700000010' } }, step: { case: 'plannerResponse', value: { response: 'Done' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [0, 1, 2],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 4 Argon (High)',
            usage: { inputTokens: '4000', cacheReadTokens: '124000', outputTokens: '500', thinkingOutputTokens: '100' },
            chatStartMetadata: {
              contextWindowMetadata: {
                estimatedTokensUsed: 131200,
                maxContextTokens: 256000,
                tokenBreakdown: {
                  groups: [
                    { type: 1, name: 'System', numTokens: 11900, children: [{ name: 'SYSTEM_PROMPT', numTokens: 11900 }] },
                    { type: 2, name: 'Tools', numTokens: 8200, children: [{ name: 'read_file', numTokens: 8200 }] },
                    {
                      type: 7,
                      name: 'Messages',
                      numTokens: 111100,
                      children: [
                        { name: '0: USER_INPUT', numTokens: 12000 },
                        { name: '1: GENERIC', numTokens: 89200 },
                        { name: '2: PLANNER_RESPONSE', numTokens: 9900 },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, {
    cascadeId: 'parent-1',
    subagents: [
      {
        id: 'sub-abc12345',
        parentId: 'parent-1',
        rootId: 'parent-1',
        status: 1,
        createdAtSec: 1700000006,
        analysis: {
          totalCalls: 4,
          totalSteps: 12,
          totalTokens: 45000,
          totalOutput: 2100,
          contextUsed: 18000,
          lastModel: 'Gemini 4 Argon (High)',
          toolBreakdown: [{ name: 'run_command', count: 3, tokens: 4000 }],
        },
      },
    ],
  });

  // Verify no double counting: sys + tools + chatMsgTokens + toolResultsTokens === contextUsed
  assert.equal(info.sysTokens, 11900);
  assert.equal(info.toolsTokens, 8200);
  assert.equal(info.msgTokens, 111100);
  assert.equal(info.toolResultsTokens, 89200);
  assert.equal(info.chatMsgTokens, 21900);
  assert.equal(info.sysTokens + info.toolsTokens + info.chatMsgTokens + info.toolResultsTokens, 131200);

  // Verify subagent aggregation and per-turn attribution
  assert.equal(info.subagentCount, 1);
  assert.equal(info.subagentCalls, 4);
  assert.equal(info.subagentTokens, 45000);
  assert.equal(info.turnDetails.length, 1);
  assert.equal(info.turnDetails[0].toolCalls, 1);
  assert.equal(info.turnDetails[0].subagentCount, 1);
  assert.equal(info.turnDetails[0].subagentCalls, 4);
  assert.equal(info.turnDetails[0].subagentTokens, 45000);
});

test('analyzeActiveConversation exposes liveTokens and liveSpeed during Turn 1 before generatorMetadata completes', () => {
  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'Hello' } } },
      {
        status: 1,
        metadata: { viewableAt: { seconds: '1000', nanos: 0 }, modelUsage: { outputTokens: '42' } },
        step: { case: 'plannerResponse', value: { thinking: 'Analyzing the workspace files carefully...', response: '' } },
      },
    ],
    generatorMetadata: [],
  };
  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'new-c1', nowSec: 1002 });
  assert.equal(info.calls, 0);
  assert.equal(info.steps, 2);
  assert.equal(info.totalTokens, 0);
  assert.equal(info.isRunning, true);
  assert.equal(info.isThinking, true);
  assert.equal(info.liveTokens, 42);
  assert.equal(info.liveSpeed, 21);
  assert.equal(info.displaySpeed, 21);
});

test('getActiveQuotaInfo prioritizes Argon and Claude/GPT before matching specific or default Gemini groups', () => {
  const quota = {
    groups: [
      { name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 60 }] },
      { name: 'Gemini 4 Argon', buckets: [{ window: '5h', disabled: false, remainingPct: 25 }] },
      { name: 'Gemini 3.8 Flash', buckets: [{ window: '5h', disabled: false, remainingPct: 90 }] },
      { name: 'Claude / GPT', buckets: [{ window: 'weekly', disabled: false, remainingPct: 40 }] },
    ],
    modelConfigs: [],
  };
  assert.equal(usageCore.getActiveQuotaInfo(quota, 'Gemini 4 Argon (High)')?.groupName, 'Gemini 4 Argon');
  assert.equal(usageCore.getActiveQuotaInfo(quota, 'Gemini 3.8 Flash (Low)')?.groupName, 'Gemini 3.8 Flash');
  assert.equal(usageCore.getActiveQuotaInfo(quota, 'Gemini 4 Hydrogen Extra')?.groupName, 'Gemini');
  assert.equal(usageCore.getActiveQuotaInfo(quota, 'Claude Opus 5.5')?.groupName, 'Claude / GPT');
});

test('analyzeActiveConversation tracks growing usage when chatStartMetadata repeats stale Turn 1 values or omits contextWindowMetadata', () => {
  const staleStartCw = {
    estimatedTokensUsed: 30000,
    maxContextTokens: 734000,
    tokenBreakdown: {
      groups: [
        { type: 1, name: 'System', numTokens: 12000 },
        { type: 2, name: 'Tools', numTokens: 8000 },
        {
          type: 7,
          name: 'Messages',
          numTokens: 10000,
          children: [
            { name: '0: USER_INPUT', numTokens: 4000 },
            { name: '1: PLANNER_RESPONSE', numTokens: 6000 },
          ],
        },
      ],
    },
  };
  const traj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'Turn 1' } } },
      { status: 3, step: { case: 'plannerResponse', value: { response: 'Reply 1' } } },
      { status: 3, step: { case: 'userInput', value: { query: 'Inspect large codebase' } } },
      { status: 3, metadata: { toolCall: { name: 'read_file' } }, step: { case: 'viewFile', value: { absolutePathUri: 'file:///repo/big.js', content: 'x'.repeat(4000) } } },
      { status: 3, step: { case: 'plannerResponse', value: { response: 'Done inspecting.' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [0, 1],
        metadata: {
          value: {
            modelDisplayName: 'Orchestrator (Carbon)',
            usage: { inputTokens: '10000', cacheReadTokens: '18000', outputTokens: '2000' },
            chatStartMetadata: { contextWindowMetadata: staleStartCw },
          },
        },
      },
      {
        stepIndices: [2, 3, 4],
        metadata: {
          value: {
            modelDisplayName: 'Orchestrator (Carbon)',
            usage: { inputTokens: '25000', cacheReadTokens: '380000', outputTokens: '2000', thinkingOutputTokens: '0' },
            // Stale Turn 1 chatStartMetadata repeated across handoff / tool loop
            chatStartMetadata: { contextWindowMetadata: staleStartCw },
          },
        },
      },
      {
        stepIndices: [4],
        metadata: {
          value: {
            modelDisplayName: 'Orchestrator (Carbon)',
            usage: { inputTokens: '25000', cacheReadTokens: '380000', outputTokens: '2000' },
            // Partial cwMeta with only maxContextTokens (must not zero out contextUsed)
            chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 734000 } },
          },
        },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'carbon-1' });
  assert.equal(info.maxContextTokens, 734000);
  assert.equal(info.contextUsed, 407000);
  assert.equal(info.hasActiveLimits, true);
  assert.equal(info.turnDetails[info.turnDetails.length - 1].ctxUsed, 407000);
  assert.equal(
    info.sysTokens + info.toolsTokens + info.chatMsgTokens + info.toolResultsTokens + info.overheadTokens,
    info.contextUsed
  );
  assert.ok(info.overheadTokens < 1000, `Expected post-breakdown reconciliation to avoid huge overhead, got ${info.overheadTokens}`);

  const ring = usageCore.computeRingTelemetry({ activeInfo: info, ringMode: 'context' });
  assert.equal(ring.pctRound, 45);
});

test('analyzeActiveConversation handles post-checkpoint compaction and ISO/string timestamps & durations', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: '2026-11-17T12:00:00Z' }, step: { case: 'userInput', value: { query: 'Before compact' } } },
      { status: 3, metadata: { createdAt: '2026-11-17T12:01:00Z' }, step: { case: 'plannerResponse', value: { response: 'Long output' } } },
      { status: 3, metadata: { createdAt: '2026-11-17T12:02:00Z' }, step: { case: 'checkpoint', value: {} } },
      { status: 3, metadata: { createdAt: '2026-11-17T12:03:00Z' }, step: { case: 'userInput', value: { query: 'After compact' } } },
      { status: 3, metadata: { createdAt: '2026-11-17T12:04:00Z' }, step: { case: 'plannerResponse', value: { response: 'Compact reply' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [0, 1],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 4 Argon (High)',
            usage: { inputTokens: '10000', cacheReadTokens: '190000', outputTokens: '5000' },
            streamingDuration: '2.5s',
            timeToFirstToken: '0.5s',
            chatStartMetadata: { checkpointIndex: -1, contextWindowMetadata: { maxContextTokens: 256000 } },
          },
        },
      },
      {
        stepIndices: [3, 4],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 4 Argon (High)',
            usage: { inputTokens: '4000', cacheReadTokens: '26000', outputTokens: '1000' },
            streamingDuration: '1.0s',
            timeToFirstToken: '0.25s',
            chatStartMetadata: { checkpointIndex: 2, contextWindowMetadata: { maxContextTokens: 256000 } },
          },
        },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'compact-1' });
  assert.equal(info.contextUsed, 31000);
  assert.equal(info.lastSpeed, 1000);
  assert.equal(info.lastTtft, 0.25);
  assert.equal(usageCore.durSec('1.5s'), 1.5);
  assert.equal(Math.floor(usageCore.tsSec('2026-11-17T12:00:00Z')), Math.floor(Date.parse('2026-11-17T12:00:00Z') / 1000));

  const rec = usageCore.analyzeTrajectoryForUsage(traj, { stepCount: 5, lastModifiedTime: '2026-11-17T12:04:00Z' }, 'compact-1');
  assert.equal(rec.lastModifiedSec, Math.floor(Date.parse('2026-11-17T12:04:00Z') / 1000));
  assert.equal(rec.calls, 2);
});

test('analyzeActiveConversation merges consecutive user inputs, handles alternate userInput shapes, and avoids counting tool calls as turns', () => {
  assert.equal(usageCore.isUserTurnBoundary({ step: { case: 'userInput' } }), true);
  assert.equal(usageCore.isUserTurnBoundary({ type: 'CORTEX_STEP_TYPE_USER_INPUT' }), true);
  assert.equal(usageCore.isUserTurnBoundary({ type: 'USER_INPUT' }), true);
  assert.equal(usageCore.isUserTurnBoundary({ userInput: { query: 'hi' } }), true);
  assert.equal(usageCore.isUserTurnBoundary({ step: { case: 'plannerResponse' } }), false);

  const cleaned = usageCore.extractUserPromptText({
    type: 'CORTEX_STEP_TYPE_USER_INPUT',
    userInput: {
      query: '<CONTEXT_SUMMARY>ignore</CONTEXT_SUMMARY><USER_REQUEST>\nFix turn badge alignment\n</USER_REQUEST><ADDITIONAL_METADATA>ts</ADDITIONAL_METADATA>',
    },
  });
  assert.equal(cleaned, 'Fix turn badge alignment');

  // Consecutive user inputs (cancelled + follow-up + duplicate) before first model response,
  // followed by multi-step tool loop including a call with missing stepIndices: []
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { query: 'First question' } },
      { status: 3, metadata: { createdAt: { seconds: '1700001001' } }, step: { case: 'userInput', value: { query: 'First question' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700001002' } }, step: { case: 'userInput', value: { query: 'Extra detail' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Calling tool' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700001006' }, toolCall: { name: 'read_file' } }, step: { case: 'viewFile', value: {} } },
      { status: 3, metadata: { createdAt: { seconds: '1700001010' } }, step: { case: 'plannerResponse', value: { response: 'Turn 1 done' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, type: 'USER_INPUT', userInput: { text: 'Second question' } },
      { status: 3, metadata: { createdAt: { seconds: '1700002005' } }, step: { case: 'plannerResponse', value: { response: 'Turn 2 done' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [3],
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '5000', cacheReadTokens: '10000', outputTokens: '300' } } },
      },
      {
        // Missing stepIndices in the middle of Turn 1 must stay in Turn 1, NOT jump to Turn 2
        stepIndices: [],
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '6000', cacheReadTokens: '12000', outputTokens: '400' } } },
      },
      {
        stepIndices: [5],
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '7000', cacheReadTokens: '15000', outputTokens: '500' } } },
      },
      {
        stepIndices: [7],
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '8000', cacheReadTokens: '20000', outputTokens: '600' } } },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, {
    cascadeId: 'turns-test-1',
    subagents: [
      {
        id: 'sub-turn1',
        createdAtMs: 1700001007000,
        calls: 2,
        totalTokens: 9000,
      },
    ],
  });

  assert.equal(info.turns, 2);
  assert.equal(info.turnDetails.length, 2);
  assert.equal(info.turnDetails[0].turn, 1);
  assert.equal(info.turnDetails[0].calls, 3);
  assert.equal(info.turnDetails[0].output, 1200);
  assert.equal(info.turnDetails[0].toolCalls, 1);
  assert.equal(info.turnDetails[0].userPreview, 'First question / Extra detail');
  assert.equal(info.turnDetails[0].subagentCount, 1);
  assert.equal(info.turnDetails[0].subagentTokens, 9000);
  assert.equal(info.subagents[0].rootTurnIndex, 1);

  assert.equal(info.turnDetails[1].turn, 2);
  assert.equal(info.turnDetails[1].calls, 1);
  assert.equal(info.turnDetails[1].output, 600);
  assert.equal(info.turnDetails[1].userPreview, 'Second question');
  assert.equal(info.turnDetails[1].subagentCount, 0);

  // When ALL generatorMetadata lack stepIndices, 1 user turn with 3 model calls still counts as 1 turn
  const noIndicesTraj = {
    steps: [
      { status: 3, step: { case: 'userInput', value: { query: 'Single turn tool loop' } } },
      { status: 3, step: { case: 'plannerResponse', value: { response: 'Step 1' } } },
      { status: 3, step: { case: 'viewFile', value: {} } },
      { status: 3, step: { case: 'plannerResponse', value: { response: 'Step 2' } } },
    ],
    generatorMetadata: [
      { metadata: { value: { usage: { inputTokens: '2000', outputTokens: '200' } } } },
      { metadata: { value: { usage: { inputTokens: '4000', outputTokens: '300' } } } },
      { metadata: { value: { usage: { inputTokens: '6000', outputTokens: '400' } } } },
    ],
  };
  const noIdxInfo = usageCore.analyzeActiveConversation(noIndicesTraj);
  assert.equal(noIdxInfo.turns, 1);
  assert.equal(noIdxInfo.turnDetails.length, 1);
  assert.equal(noIdxInfo.turnDetails[0].calls, 3);
  assert.equal(noIdxInfo.turnDetails[0].output, 900);
});

test('streaming new turn closes previous turn boundary and prevents tool/badge bleed, plus alternate userInput pending estimation', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { query: 'Turn 1' } },
      { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Done 1' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { query: 'Turn 2 streaming prompt with detail' } },
      { status: 3, metadata: { createdAt: { seconds: '1700002001' }, toolCall: { name: 'read_file' } }, step: { case: 'viewFile', value: { content: 'abc' } } },
      { status: 2, metadata: { createdAt: { seconds: '1700002002' } }, step: { case: 'plannerResponse', value: { response: 'Streaming...' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [1],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 4 Neon',
            usage: { inputTokens: '4000', cacheReadTokens: '6000', outputTokens: '500' },
          },
        },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'streaming-boundary-1' });
  assert.equal(info.turns, 1);
  assert.equal(info.turnDetails.length, 1);
  assert.equal(info.turnDetails[0].userStepIdx, 0);
  assert.equal(info.turnDetails[0].nextUserStepIdx, 2, 'Turn 1 must be closed at Turn 2 user boundary');
  assert.equal(info.turnDetails[0].nextStartTimeSec, 1700002000);
  assert.equal(info.turnDetails[0].toolCalls, 0, 'Turn 2 tool call must not leak into Turn 1');
  assert.ok(info.contextUsed > 10500, 'Pending Turn 2 userInput/tool/streaming tokens should increment contextUsed');
});

test('analyzeTrajectoryForUsage avoids double-counting when generatorMetadata omits stepIndices and normalizes numeric epoch seconds', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: 1700001000 }, step: { case: 'userInput', value: { query: 'Q1' } } },
      {
        status: 3,
        metadata: {
          createdAt: 1700001005,
          modelUsage: { modelDisplayName: 'Gemini 4 Neon', inputTokens: '3000', outputTokens: '400' },
        },
        step: { case: 'plannerResponse', value: { response: 'A1' } },
      },
      { status: 3, metadata: { createdAt: 1700002000 }, step: { case: 'userInput', value: { query: 'Q2' } } },
      {
        status: 3,
        metadata: {
          createdAt: 1700002005,
          modelUsage: { modelDisplayName: 'Gemini 4 Neon', inputTokens: '5000', outputTokens: '600' },
        },
        step: { case: 'plannerResponse', value: { response: 'A2' } },
      },
    ],
    generatorMetadata: [
      {
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '3000', outputTokens: '400' } } },
      },
      {
        metadata: { value: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '5000', outputTokens: '600' } } },
      },
    ],
  };

  const rec = usageCore.analyzeTrajectoryForUsage(traj, { stepCount: 4, lastModifiedTime: 1700002005 }, 'no-idx-usage');
  assert.equal(rec.calls, 2, 'Must not double-count step modelUsage when generatorMetadata lacks stepIndices');
  const dayKeys = Object.keys(rec.days);
  assert.equal(dayKeys.length, 1);
  assert.ok(/^2023-11-1[45]$/.test(dayKeys[0]), `Expected numeric epoch seconds to normalize to 2023-11-14/15, got ${dayKeys[0]}`);
  assert.equal(rec.days[dayKeys[0]].total, 9000);
});

test('timestamp-fallback turn bucketing does not let a 0-timestamp call swallow later user turns', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { query: 'First' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'R1' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, step: { case: 'userInput', value: { query: 'Second' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002005' } }, step: { case: 'plannerResponse', value: { response: 'R2' } } },
    ],
    generatorMetadata: [
      { metadata: { value: { usage: { inputTokens: '1000', outputTokens: '100' } } } },
      { metadata: { value: { createdAt: { seconds: '1700001005' }, usage: { inputTokens: '2000', outputTokens: '200' } } } },
      { metadata: { value: { createdAt: { seconds: '1700002005' }, usage: { inputTokens: '3000', outputTokens: '300' } } } },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'zero-ts-fallback' });
  assert.equal(info.turns, 2);
  assert.equal(info.turnDetails[0].calls, 2);
  assert.equal(info.turnDetails[0].userPreview, 'First');
  assert.equal(info.turnDetails[1].calls, 1);
  assert.equal(info.turnDetails[1].userPreview, 'Second');
});

test('analyzeActiveConversation and analyzeTrajectoryForUsage parse remote/cloud AgentState step modelUsage, timings, prompts, and modelInfo limits', () => {
  const remoteAgentState = {
    conversationId: '9108d632-06be-4d5d-8338-3e81f464fbfd',
    status: 1,
    fullyIdle: true,
    turns: [
      { startStepIndex: 0, startTimeMs: 1795180381431 },
      { startStepIndex: 4, startTimeMs: 1795181503618 },
    ],
    trajectorySlice: {
      conversationId: '9108d632-06be-4d5d-8338-3e81f464fbfd',
      totalStepsLength: 6,
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795180381', nanos: 0 },
            sourceTrajectoryStepInfo: { stepIndex: 0, cascadeId: 'v1/default/jetski_remote_agents_3p/9108d632-06be-4d5d-8338-3e81f464fbfd' },
          },
          step: {
            case: 'userInput',
            value: {
              query: '',
              userResponse: '看看 issue #4',
              items: [{ chunk: { case: 'text', value: '看看 issue #4' } }],
            },
          },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795180385', nanos: 0 },
            viewableAt: { seconds: '1795180388', nanos: 0 },
            finishedGeneratingAt: { seconds: '1795180390', nanos: 0 },
            modelUsage: {
              inputTokens: '16834',
              cacheReadTokens: '0',
              cacheWriteTokens: '0',
              outputTokens: '200',
              thinkingOutputTokens: '120',
              responseOutputTokens: '80',
            },
            modelInfo: {
              displayName: 'Gemini 4 Neon (High)',
              modelName: 'gemini-4-neon-high',
              maxTokens: 1048576,
              maxOutputTokens: 262144,
            },
            sourceTrajectoryStepInfo: { stepIndex: 1 },
          },
          step: { case: 'plannerResponse', value: { response: '' } },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795180390', nanos: 500000000 },
            toolSummary: 'Read inject.js',
            sourceTrajectoryStepInfo: { stepIndex: 2 },
          },
          step: {
            case: 'viewFile',
            value: { absolutePathUri: 'file:///home/antigravity/repo/inject.js', content: '', lineRangeBytes: 8372 },
          },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795180392', nanos: 0 },
            viewableAt: { seconds: '1795180395', nanos: 0 },
            finishedGeneratingAt: { seconds: '1795180400', nanos: 0 },
            modelUsage: {
              inputTokens: '5000',
              cacheReadTokens: '16834',
              cacheWriteTokens: '0',
              outputTokens: '1000',
              thinkingOutputTokens: '400',
              responseOutputTokens: '600',
            },
            modelInfo: {
              displayName: 'Gemini 4 Neon (High)',
              modelName: 'gemini-4-neon-high',
              maxTokens: 1048576,
            },
            sourceTrajectoryStepInfo: { stepIndex: 3 },
          },
          step: { case: 'plannerResponse', value: { response: '分析完成。' } },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795181503', nanos: 0 },
            sourceTrajectoryStepInfo: { stepIndex: 4 },
          },
          step: {
            case: 'userInput',
            value: {
              query: '',
              userResponse: '@[Quote] 就这个计划回复建议',
              items: [
                { chunk: { case: 'item', value: { scopeItem: { case: 'textBlock', value: { content: '方案 A' } } } } },
                { chunk: { case: 'text', value: ' 就这个计划回复建议' } },
              ],
            },
          },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795181510', nanos: 0 },
            viewableAt: { seconds: '1795181513', nanos: 0 },
            finishedGeneratingAt: { seconds: '1795181515', nanos: 0 },
            modelUsage: {
              inputTokens: '2345',
              cacheReadTokens: '22434',
              cacheWriteTokens: '0',
              outputTokens: '400',
              thinkingOutputTokens: '100',
              responseOutputTokens: '300',
            },
            modelInfo: {
              displayName: 'Gemini 4 Hydrogen (High)',
              modelName: 'gemini-4-hydrogen-high',
              maxTokens: 1048576,
            },
            sourceTrajectoryStepInfo: { stepIndex: 5 },
          },
          step: { case: 'plannerResponse', value: { response: '已回复 Issue #4。' } },
        },
      ],
      // Remote/Cloud mode populates generatorMetadatasInSlice with empty metadata: {} stubs
      generatorMetadatasInSlice: [0, 1, 2, 3, 4, 5].map((i) => ({
        stepIndices: [i],
        metadata: {},
        plannerConfig: { modelName: i < 4 ? 'Gemini 4 Neon (High)' : 'Gemini 4 Hydrogen (High)' },
      })),
    },
  };

  const info = usageCore.analyzeActiveConversation(remoteAgentState, { cascadeId: remoteAgentState.conversationId });
  assert.equal(info.calls, 3, 'Must count real model calls, not empty generatorMetadata stubs');
  assert.equal(info.totalCalls, 3);
  assert.equal(info.turns, 2);
  assert.equal(info.steps, 6);
  assert.equal(info.lastModel, 'Gemini 4 Hydrogen (High)');
  assert.equal(info.maxContextTokens, 1048576);
  assert.equal(info.hasActiveLimits, true);
  assert.equal(info.hasExactContextLimits, false);
  assert.equal(info.contextUsed, 2345 + 22434 + 300);
  assert.equal(
    info.sysTokens + info.toolsTokens + info.chatMsgTokens + info.toolResultsTokens + info.overheadTokens,
    info.contextUsed
  );
  assert.ok(info.sysTokens > 15000, 'Should attribute Call 0 base prompt to sysTokens when tokenBreakdown is absent');
  assert.equal(info.displaySpeed, 200);
  assert.equal(info.avgTtft, 3);
  assert.equal(info.turnDetails.length, 2);
  assert.equal(info.turnDetails[0].userPreview, '看看 issue #4');
  assert.equal(info.turnDetails[0].toolCalls, 1);
  assert.equal(info.turnDetails[1].userPreview, '方案 A 就这个计划回复建议');
  assert.equal(info.turnDetails[1].model, 'Gemini 4 Hydrogen (High)');
  assert.equal(info.toolBreakdown[0].name, 'read_file');

  const rollup = usageCore.analyzeTrajectoryForUsage(
    remoteAgentState,
    { stepCount: 0, cloud: true, lastModifiedTime: { seconds: '1795181515' } },
    remoteAgentState.conversationId
  );
  assert.equal(rollup.calls, 3);
  assert.equal(rollup.summaryStepCount, 0);
  assert.equal(rollup.stepCount, 6);
  const day = Object.values(rollup.days)[0];
  assert.ok(day.models['Gemini 4 Neon (High)']);
  assert.ok(day.models['Gemini 4 Hydrogen (High)']);
  assert.equal(day.models.unknown, undefined);
});

test('normalizeAgentStateToTrajectory handles sliced steps, contextWindowUsage tokenGroups, and model slug prettification', () => {
  const slicedState = {
    conversationId: 'sliced-remote-1',
    status: 1,
    fullyIdle: true,
    contextWindowUsage: {
      estimatedTokensUsed: 290000,
      maxContextTokens: 734000,
      tokenGroups: [
        { name: 'System Prompt', type: 1, numTokens: 4000, children: [] },
        { name: 'Skills', type: 5, numTokens: 5000, children: [] },
        { name: 'Plugins', type: 9, numTokens: 1000, children: [] },
        { name: 'Tools', type: 2, numTokens: 8000, children: [] },
        { name: 'Mcp Tools', type: 4, numTokens: 2000, children: [] },
        { name: 'Chat Messages', type: 7, numTokens: 270000, children: [] },
      ],
    },
    trajectorySlice: {
      conversationId: 'sliced-remote-1',
      totalStepsLength: 250,
      stepsSlice: { startIndex: -2 },
      stepsInSlice: [
        {
          status: 3,
          metadata: { createdAt: { seconds: '1795180000' }, sourceTrajectoryStepInfo: { stepIndex: 248 } },
          step: { case: 'userInput', value: { userResponse: 'Continue' } },
        },
        {
          status: 3,
          metadata: {
            createdAt: { seconds: '1795180005' },
            modelUsage: { inputTokens: '5000', cacheReadTokens: '280000', outputTokens: '600', thinkingOutputTokens: '100', responseOutputTokens: '500' },
            modelInfo: { displayName: 'gemini-4-hydrogen-xhigh', modelName: 'gemini-4-hydrogen-xhigh', maxTokens: 1000000 },
            sourceTrajectoryStepInfo: { stepIndex: 249 },
          },
          step: { case: 'plannerResponse', value: { response: 'Done' } },
        },
      ],
      generatorMetadatasInSlice: [
        { stepIndices: [249], metadata: {}, plannerConfig: { modelName: 'Gemini 4 Hydrogen (XHigh)' } },
      ],
    },
  };

  const info = usageCore.analyzeActiveConversation(slicedState);
  assert.equal(info.steps, 250);
  assert.equal(info.totalSteps, 250);
  assert.equal(info.maxContextTokens, 734000);
  assert.equal(info.hasExactContextLimits, true);
  assert.equal(info.sysTokens, 10000);
  assert.equal(info.toolsTokens, 10000);
  assert.equal(info.lastModel, 'Gemini 4 Hydrogen (XHigh)');
  assert.equal(info.turnDetails.length, 1);
  assert.equal(info.turnDetails[0].userStepIdx, 248);
  assert.equal(info.turnDetails[0].lastStepIdx, 249);
  assert.equal(info.turnDetails[0].inProgress, false);
});

test('analyzeActiveConversation skips 0-token generatorMetadata startup stubs from callList and marks thinking turns as inProgress', () => {
  const traj = {
    steps: [
      { status: 3, metadata: { createdAt: { seconds: '1700001000' } }, step: { case: 'userInput', value: { query: 'Turn 1' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700001005' } }, step: { case: 'plannerResponse', value: { response: 'Turn 1 done' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002000' } }, step: { case: 'userInput', value: { query: 'Turn 2 with tool then thinking' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002002' } }, step: { case: 'plannerResponse', value: { response: '' } } },
      { status: 3, metadata: { createdAt: { seconds: '1700002003' } }, step: { case: 'viewFile', value: { content: 'abc' } } },
      { status: 1, metadata: { createdAt: { seconds: '1700002005' } }, step: { case: 'plannerResponse', value: { thinking: 'Still thinking...', response: '' } } },
    ],
    generatorMetadata: [
      {
        stepIndices: [0, 1],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 3.8 Flash',
            usage: { inputTokens: '4000', cacheReadTokens: '100000', outputTokens: '98' },
            chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 104098, maxContextTokens: 256000 } },
          },
        },
      },
      {
        stepIndices: [2, 3],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 3.8 Flash',
            usage: { inputTokens: '500', cacheReadTokens: '104000', outputTokens: '40' },
          },
        },
      },
      {
        // In-progress call startup metadata with chatStartMetadata but no usage tokens yet
        stepIndices: [4, 5],
        metadata: {
          value: {
            modelDisplayName: 'Gemini 3.8 Flash',
            usage: {},
            chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 112000, maxContextTokens: 256000 } },
          },
        },
      },
    ],
  };

  const info = usageCore.analyzeActiveConversation(traj, { cascadeId: 'thinking-in-progress' });
  assert.equal(info.calls, 2, 'In-progress generatorMetadata without usage tokens must not inflate callList');
  assert.ok(info.contextUsed >= 112000, 'chatStartMetadata on in-progress call should still update live contextUsed');
  assert.equal(info.turnDetails.length, 2);
  assert.equal(info.turnDetails[0].turn, 1);
  assert.equal(info.turnDetails[0].inProgress, false, 'Completed Turn 1 must have inProgress=false');
  assert.equal(info.turnDetails[1].turn, 2);
  assert.equal(info.turnDetails[1].inProgress, true, 'Turn 2 with active thinking step (status=1) must have inProgress=true');
});

test('extractHostQuotaCache, getQuotaCooldownStatus, fmtCooldownWait, and BigInt timestamps handle live v2.37.0 host state', () => {
  assert.equal(usageCore.QUOTA_MANUAL_REFRESH_COOLDOWN_MS, 180000);

  // BigInt timestamp support (direct BigInt & protobuf { seconds: BigInt })
  const futureSec = BigInt(Math.floor(Date.now() / 1000) + 5400);
  assert.equal(usageCore.tsSec(futureSec), Number(futureSec));
  assert.equal(usageCore.tsSec({ seconds: futureSec, nanos: 0 }), Number(futureSec));

  // 1. Live v2.37.0 modelQuotaApi.queries shape (`all` key, `getModelQuota`, fulfilledTimeStamp)
  const newerData = {
    groups: [
      {
        displayName: 'Gemini',
        buckets: [
          {
            bucketId: 'b5h',
            window: '5h',
            disabled: false,
            remaining: { case: 'remainingFraction', value: 0.88 },
            resetTime: { seconds: futureSec, nanos: 0 },
          },
        ],
      },
    ],
    isInitialized: true,
  };
  const hostHit = usageCore.extractHostQuotaCache({
    modelQuotaApi: {
      queries: {
        oldKey: {
          status: 'fulfilled',
          endpointName: 'getModelQuota',
          fulfilledTimeStamp: 1000,
          data: { groups: [{ displayName: 'Old', buckets: [] }], readFailed: true },
        },
        all: {
          status: 'fulfilled',
          endpointName: 'getModelQuota',
          fulfilledTimeStamp: 2000,
          data: newerData,
        },
      },
    },
  }, { nowMs: 2500 });
  assert.equal(hostHit.source, 'modelQuotaApi');
  assert.equal(hostHit.raw, newerData);
  assert.equal(hostHit.updatedAt, 2000);
  assert.equal(hostHit.cacheKey, 'all');
  assert.equal(hostHit.readFailed, false);

  // Normalized with BigInt resetTime produces valid resetSeconds and remainingPct
  const norm = usageCore.normalizeQuotaData(hostHit.raw, null, null, 'zh-CN');
  assert.equal(norm.groups.length, 1);
  assert.equal(Math.round(norm.groups[0].effectiveRemainingPct), 88);
  assert.equal(norm.groups[0].b5h.resetSeconds, Number(futureSec));

  // 2. Cold modelQuotaApi.queries ({}) falls back passively to userStatus.cascadeModelConfigData.clientModelConfigs
  const userFallback = usageCore.extractHostQuotaCache({
    modelQuotaApi: { queries: {} },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            label: 'Gemini 4 Neon (High)',
            disabled: false,
            quotaInfo: { remainingFraction: 0.8808, resetTime: { seconds: futureSec, nanos: 0 } },
          },
        ],
      },
    },
  });
  assert.equal(userFallback.source, 'userStatus');
  assert.equal(userFallback.raw, null);

  // 3. Completely empty store returns source='none'
  assert.equal(usageCore.extractHostQuotaCache({ modelQuotaApi: { queries: {} } }).source, 'none');
  assert.equal(usageCore.extractHostQuotaCache(null).source, 'none');

  // 4. Cooldown helper enforces exact 180s window
  const base = 1_700_000_000_000;
  assert.deepEqual(usageCore.getQuotaCooldownStatus(0, base), { inCooldown: false, remainingMs: 0, remainingSec: 0 });
  const cd1 = usageCore.getQuotaCooldownStatus(base, base + 5500);
  assert.equal(cd1.inCooldown, true);
  assert.equal(cd1.remainingMs, 174500);
  assert.equal(cd1.remainingSec, 175);
  const cdDone = usageCore.getQuotaCooldownStatus(base, base + 180000);
  assert.equal(cdDone.inCooldown, false);
  assert.equal(cdDone.remainingMs, 0);

  // 5. Cooldown wait formatter across all 5 languages
  assert.equal(usageCore.fmtCooldownWait(180, 'zh-CN'), '3分钟');
  assert.equal(usageCore.fmtCooldownWait(125, 'zh-CN'), '2分5秒');
  assert.equal(usageCore.fmtCooldownWait(180, 'zh-TW'), '3分鐘');
  assert.equal(usageCore.fmtCooldownWait(180, 'yue'), '3分鐘');
  assert.equal(usageCore.fmtCooldownWait(125, 'en'), '2m 5s');
  assert.equal(usageCore.fmtCooldownWait(45, 'en'), '45s');
  assert.equal(usageCore.fmtCooldownWait(180, 'ja'), '3分');
});

test('per-model fallback preserves model identity without cross-model mismatch, unwraps nested userStatus, and filters unrelated RTK Query keys', () => {
  const futureSec = BigInt(Math.floor(Date.now() / 1000) + 7200);

  // 1. Per-model fallback: Sonnet 90% vs Opus 10% -> selecting Opus MUST return 10% (never Sonnet's 90%)
  const nestedState = {
    modelQuotaApi: {
      queries: {
        // Unrelated RTK Query endpoint with a `groups` array must be ignored!
        'getTeams(1)': {
          status: 'fulfilled',
          endpointName: 'getTeams',
          fulfilledTimeStamp: 9999999999999,
          data: {
            groups: [{ displayName: 'Claude / GPT', buckets: [{ window: '5h', remainingPct: 99 }] }],
          },
        },
      },
    },
    userStatus: {
      userStatus: {
        userTier: { name: 'AI Pro' },
        planStatus: { planInfo: { planName: 'Pro' }, availablePromptCredits: 1200 },
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Claude Sonnet 5.5 (High)',
              modelId: 'claude-sonnet-5-5-high',
              modelOrAlias: { choice: { value: 2001 } },
              disabled: false,
              quotaInfo: { remainingFraction: 0.9, resetTime: { seconds: futureSec, nanos: 0 } },
            },
            {
              label: 'Claude Opus 5.5 (High)',
              modelId: 'claude-opus-5-5-high',
              modelOrAlias: { choice: { value: 2002 } },
              disabled: false,
              quotaInfo: { remainingFraction: 0.1, resetTime: { seconds: futureSec, nanos: 0 } },
            },
          ],
        },
      },
    },
  };

  // Unrelated `getTeams` query is filtered out -> falls back to nested `userStatus.userStatus`
  const extracted = usageCore.extractHostQuotaCache(nestedState);
  assert.equal(extracted.source, 'userStatus');
  assert.equal(extracted.raw, null);
  assert.equal(usageCore.unwrapUserStatus(nestedState)?.userTier?.name, 'AI Pro');

  const norm = usageCore.normalizeQuotaData(null, nestedState, null, 'zh-CN');
  assert.equal(norm.groups.length, 2);
  assert.equal(norm.tierName, 'AI Pro');
  assert.equal(norm.groups.every((g) => g.isPerModelFallback === true), true);
  assert.equal(norm.groups[1].bWeek.resetSeconds, Number(futureSec));

  const opusQuota = usageCore.getActiveQuotaInfo(norm, 'Claude Opus 5.5 (High)');
  assert.ok(opusQuota);
  assert.equal(opusQuota.groupName, 'Claude Opus 5.5');
  assert.equal(Math.round(opusQuota.effectiveRemainingPct), 10);

  const opusById = usageCore.getActiveQuotaInfo(norm, 'Unknown Alias', 'claude-opus-5-5-high');
  assert.ok(opusById);
  assert.equal(Math.round(opusById.effectiveRemainingPct), 10);

  const sonnetQuota = usageCore.getActiveQuotaInfo(norm, 'Claude Sonnet 5.5 (Low)');
  assert.ok(sonnetQuota);
  assert.equal(sonnetQuota.groupName, 'Claude Sonnet 5.5');
  assert.equal(Math.round(sonnetQuota.effectiveRemainingPct), 90);

  // Unlisted Claude model must NOT fall back to Sonnet's 90% per-model pool
  assert.equal(usageCore.getActiveQuotaInfo(norm, 'Claude Haiku 4.5'), null);
});

test('normalizeQuotaData groups same-provider userStatus fallback models sharing quota state without cross-provider or unlisted leakage', () => {
  const futureSec = Math.floor(Date.now() / 1000) + 12000;
  const futureSec2 = futureSec + 3600;

  // 1. 6 Gemini/Orchestrator families + effort duplicate sharing 0.956 + futureSec merge into 1 'Gemini' group;
  //    Claude Opus 5.5 at 1.0 with no resetTime stays separate.
  const norm = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Gemini 4 Hydrogen (High)', modelId: 'gemini-4-hydrogen-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Neon)', modelId: 'orchestrator-neon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Carbon)', modelId: 'orchestrator-carbon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Argon)', modelId: 'orchestrator-argon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
          ],
        },
      },
    },
    null,
    'zh-CN',
  );

  assert.equal(norm.groups.length, 2);
  const gemPool = norm.groups[0];
  assert.equal(gemPool.groupName, 'Gemini');
  assert.equal(gemPool.isPerModelFallback, true);
  assert.equal(gemPool.bWeek.window, 'unknown');
  assert.equal(gemPool.memberFamilies.length, 6);
  assert.ok(Math.abs(gemPool.effectiveRemainingPct - 95.6) < 0.01);
  assert.equal(norm.groups[1].groupName, 'Claude Opus 5.5');
  assert.equal(norm.groups[1].bWeek.window, 'unknown');

  // Active model lookup resolves pooled variants, including Orchestrator display names, and blocks unlisted models
  const orchBracket = usageCore.getActiveQuotaInfo(norm, 'Orchestrator (Neon)');
  assert.equal(orchBracket?.groupName, 'Gemini');
  assert.ok(Math.abs(orchBracket.effectiveRemainingPct - 95.6) < 0.01);

  const orchGemini = usageCore.getActiveQuotaInfo(norm, 'Orchestrator Gemini 4 Neon');
  assert.equal(orchGemini?.groupName, 'Gemini');
  assert.ok(Math.abs(orchGemini.effectiveRemainingPct - 95.6) < 0.01);

  const carbonLow = usageCore.getActiveQuotaInfo(norm, 'Gemini 4 Carbon (Low)');
  assert.equal(carbonLow?.groupName, 'Gemini');
  assert.ok(Math.abs(carbonLow.effectiveRemainingPct - 95.6) < 0.01);

  assert.equal(usageCore.getActiveQuotaInfo(norm, 'Gemini 4 Krypton'), null);
  assert.equal(usageCore.getActiveQuotaInfo(norm, 'Claude Haiku 4.5'), null);

  // 2. Claude Opus 5.5 + GPT-OSS 120B sharing 1.0 + resetSeconds === 0 merge into 'Claude / GPT',
  //    and NEVER cross-merge with a Gemini pool also at 1.0 + resetSeconds === 0
  const crossProvider = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
            { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
            { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
            { label: 'GPT-OSS 120B', modelId: 'gpt-oss-120b', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
          ],
        },
      },
    },
    null,
    'en',
  );
  assert.equal(crossProvider.groups.length, 2);
  assert.equal(crossProvider.groups[0].groupName, 'Gemini');
  assert.deepEqual(crossProvider.groups[0].memberFamilies, ['Gemini 4 Neon', 'Gemini 4 Carbon']);
  assert.equal(crossProvider.groups[1].groupName, 'Claude / GPT');
  assert.deepEqual(crossProvider.groups[1].memberFamilies, ['Claude Opus 5.5', 'GPT-OSS 120B']);

  // 3. Different quota/reset within same provider stay separate; two distinct multi-model Gemini pools get unique names
  const diffPools = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec } } },
            { label: 'Gemini 4 Argon (High)', disabled: false, quotaInfo: { remainingFraction: 0.4, resetTime: { seconds: futureSec2 } } },
          ],
        },
      },
    },
    null,
    'zh-CN',
  );
  assert.equal(diffPools.groups.length, 2);
  assert.equal(diffPools.groups[0].groupName, 'Gemini 4 Neon');
  assert.equal(diffPools.groups[1].groupName, 'Gemini 4 Argon');

  const multiCollision = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95, resetTime: { seconds: futureSec } } },
            { label: 'Gemini 4 Carbon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95, resetTime: { seconds: futureSec } } },
            { label: 'Gemini 4 Hydrogen (High)', disabled: false, quotaInfo: { remainingFraction: 0.5, resetTime: { seconds: futureSec2 } } },
            { label: 'Orchestrator (Neon)', disabled: false, quotaInfo: { remainingFraction: 0.5, resetTime: { seconds: futureSec2 } } },
          ],
        },
      },
    },
    null,
    'en',
  );
  assert.equal(multiCollision.groups.length, 2);
  assert.notEqual(multiCollision.groups[0].groupName, multiCollision.groups[1].groupName);

  // 4. buildTelemetryReport prints Remaining/剩余 rather than Weekly/本周 for unknown-window fallback buckets
  const sampleData = {
    cascadeId: 'test-cid',
    maxContextTokens: 256000,
    contextUsed: 1000,
    contextPct: 0.4,
    sysTokens: 100,
    toolsTokens: 100,
    toolsChildren: [],
    chatMsgTokens: 800,
    toolResultsTokens: 0,
    totalSteps: 2,
    totalCalls: 1,
    sumInput: 900,
    sumCacheRead: 0,
    overallCacheHitPct: 0,
    sumOutput: 100,
    sumThinking: 0,
    sumResponse: 100,
    subagentCount: 0,
    lastCall: { modelDisplayName: 'Orchestrator Gemini 4 Neon' },
  };
  const reportEn = usageCore.buildTelemetryReport(sampleData, { tokens: 0, chars: 0 }, norm, orchGemini, 'en');
  assert.ok(reportEn.includes('Remaining 95.6%'), `Expected Remaining in EN report, got:\n${reportEn}`);
  assert.ok(!reportEn.includes('Weekly'), `EN fallback report must not mislabel Weekly:\n${reportEn}`);

  const reportZh = usageCore.buildTelemetryReport(sampleData, { tokens: 0, chars: 0 }, norm, orchGemini, 'zh-CN');
  assert.ok(reportZh.includes('剩余 95.6%'), `Expected 剩余 in zh-CN report, got:\n${reportZh}`);
  assert.ok(!reportZh.includes('本周'), `zh-CN fallback report must not mislabel 本周:\n${reportZh}`);
});

test('getActiveQuotaInfo enforces token boundaries for fuzzy model matching without breaking valid wrapper names or shared pools', () => {
  const futureSec = Math.floor(Date.now() / 1000) + 7200;

  // 1. Only Claude Opus 5.5 (High) in fallback list: newer/suffixed versions must NOT match prefix
  const opus55Only = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Claude Opus 5.5 (High)',
              modelId: 'claude-opus-5-5-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.42, resetTime: { seconds: futureSec } },
            },
          ],
        },
      },
    },
    null,
    'en',
  );
  assert.equal(usageCore.getActiveQuotaInfo(opus55Only, 'Claude Opus 5.5.1'), null);
  assert.equal(usageCore.getActiveQuotaInfo(opus55Only, 'Claude Opus 5.5-beta'), null);
  assert.equal(usageCore.getActiveQuotaInfo(opus55Only, 'Claude Opus 5.5_rc1'), null);
  // Multi-occurrence scan: first occurrence fails boundary ('-'), second occurrence is cleanly delimited
  const multiHit = usageCore.getActiveQuotaInfo(opus55Only, 'Claude Opus 5.5-beta / Claude Opus 5.5');
  assert.ok(multiHit);
  assert.equal(multiHit.groupName, 'Claude Opus 5.5');
  assert.equal(Math.round(multiHit.effectiveRemainingPct), 42);

  // 2. Only Claude Opus 4 (High) in fallback list: Claude Opus 4.5 must NOT match prefix
  const opus4Only = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Claude Opus 4 (High)',
              modelId: 'claude-opus-4-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.65, resetTime: { seconds: futureSec } },
            },
          ],
        },
      },
    },
    null,
    'en',
  );
  assert.equal(usageCore.getActiveQuotaInfo(opus4Only, 'Claude Opus 4.5'), null);

  // 3. Valid wrapper/effort variants continue to match
  const neonOnly = usageCore.normalizeQuotaData(
    null,
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.8, resetTime: { seconds: futureSec } },
            },
          ],
        },
      },
    },
    null,
    'en',
  );
  const orchNeon = usageCore.getActiveQuotaInfo(neonOnly, 'Orchestrator Gemini 4 Neon');
  assert.ok(orchNeon);
  assert.equal(orchNeon.groupName, 'Gemini 4 Neon');
  assert.equal(Math.round(orchNeon.effectiveRemainingPct), 80);

  const neonLow = usageCore.getActiveQuotaInfo(neonOnly, 'Gemini 4 Neon (Low)');
  assert.ok(neonLow);
  assert.equal(neonLow.groupName, 'Gemini 4 Neon');
  assert.equal(Math.round(neonLow.effectiveRemainingPct), 80);

  // 4. Real server shared pools (!isPerModelFallback) keep provider heuristic intact
  const serverShared = {
    groups: [
      { name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 70 }] },
      { name: 'Claude / GPT', buckets: [{ window: 'weekly', disabled: false, remainingPct: 35 }] },
    ],
    modelConfigs: [
      { label: 'Claude Opus 5.5 (High)', modelIdStr: 'claude-opus-5-5-high', modelNum: 0, disabled: false, remainingPct: 35, resetSeconds: futureSec },
    ],
  };
  assert.equal(usageCore.getActiveQuotaInfo(serverShared, 'Claude Opus 5.5.1')?.groupName, 'Claude / GPT');
});

test('normalizeQuotaData enforces fallback pool merging boundaries (reset tolerance, zero reset, unknown providers, 3-pool names, pctKey rounding, missing modelId)', () => {
  const baseSec = Math.floor(Date.now() / 1000) + 10000;
  const makeStatus = (configs) => ({
    userStatus: { cascadeModelConfigData: { clientModelConfigs: configs } },
  });

  // 1. resetSeconds diff === 5 merges; diff === 6 splits
  const diff5 = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon', disabled: false, quotaInfo: { remainingFraction: 0.8, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon', disabled: false, quotaInfo: { remainingFraction: 0.8, resetTime: { seconds: baseSec + 5 } } },
    ]),
    null,
    'en',
  );
  assert.equal(diff5.groups.length, 1);
  assert.equal(diff5.groups[0].groupName, 'Gemini');
  assert.deepEqual(diff5.groups[0].memberFamilies, ['Gemini 4 Neon', 'Gemini 4 Carbon']);

  const diff6 = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon', disabled: false, quotaInfo: { remainingFraction: 0.8, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon', disabled: false, quotaInfo: { remainingFraction: 0.8, resetTime: { seconds: baseSec + 6 } } },
    ]),
    null,
    'en',
  );
  assert.equal(diff6.groups.length, 2);
  assert.equal(diff6.groups[0].groupName, 'Gemini 4 Neon');
  assert.equal(diff6.groups[1].groupName, 'Gemini 4 Carbon');

  // 2. resetSeconds === 0 vs resetSeconds > 0 with identical remainingFraction must NOT merge
  const zeroVsPositive = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
      { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon', disabled: false, quotaInfo: { remainingFraction: 1.0, resetTime: { seconds: baseSec } } },
    ]),
    null,
    'en',
  );
  assert.equal(zeroVsPositive.groups.length, 2);

  // Also guard tiny positive resetSeconds (e.g. 3s) against resetSeconds === 0
  const zeroVsTiny = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
      { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon', disabled: false, quotaInfo: { remainingFraction: 1.0, resetTime: { seconds: 3 } } },
    ]),
    null,
    'en',
  );
  assert.equal(zeroVsTiny.groups.length, 2);

  // 3. Unrecognized providers (provider === '') never merge even with identical quota & resetTime
  const unknownProviders = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Llama 4 Maverick', modelId: 'llama-4-maverick', disabled: false, quotaInfo: { remainingFraction: 0.75, resetTime: { seconds: baseSec } } },
      { label: 'DeepSeek R2', modelId: 'deepseek-r2', disabled: false, quotaInfo: { remainingFraction: 0.75, resetTime: { seconds: baseSec } } },
    ]),
    null,
    'en',
  );
  assert.equal(unknownProviders.groups.length, 2);
  assert.equal(unknownProviders.groups[0].groupName, 'Llama 4 Maverick');
  assert.equal(unknownProviders.groups[1].groupName, 'DeepSeek R2');

  // 4. Three distinct multi-model pools for the same provider (Gemini) get 3 unique groupNames
  const threeGeminiPools = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.9, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', disabled: false, quotaInfo: { remainingFraction: 0.9, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Hydrogen (High)', disabled: false, quotaInfo: { remainingFraction: 0.6, resetTime: { seconds: baseSec + 100 } } },
      { label: 'Orchestrator (Neon)', disabled: false, quotaInfo: { remainingFraction: 0.6, resetTime: { seconds: baseSec + 100 } } },
      { label: 'Gemini 4 Oxygen (High)', disabled: false, quotaInfo: { remainingFraction: 0.3, resetTime: { seconds: baseSec + 200 } } },
      { label: 'Orchestrator (Carbon)', disabled: false, quotaInfo: { remainingFraction: 0.3, resetTime: { seconds: baseSec + 200 } } },
    ]),
    null,
    'en',
  );
  assert.equal(threeGeminiPools.groups.length, 3);
  const uniqueNames = new Set(threeGeminiPools.groups.map((g) => g.groupName));
  assert.equal(uniqueNames.size, 3);

  // 5. pctKey rounding boundary: 0.95601 & 0.95604 -> 9560 (merge); 0.95604 & 0.95606 -> 9560 vs 9561 (split)
  const pctMerge = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95601, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95604, resetTime: { seconds: baseSec } } },
    ]),
    null,
    'en',
  );
  assert.equal(pctMerge.groups.length, 1);

  const pctSplit = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95604, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', disabled: false, quotaInfo: { remainingFraction: 0.95606, resetTime: { seconds: baseSec } } },
    ]),
    null,
    'en',
  );
  assert.equal(pctSplit.groups.length, 2);

  // 6. Same-provider, same-quota models missing modelId still merge cleanly and resolve via getActiveQuotaInfo
  const missingModelId = usageCore.normalizeQuotaData(
    null,
    makeStatus([
      { label: 'Gemini 4 Neon (High)', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: baseSec } } },
      { label: 'Gemini 4 Carbon (High)', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: baseSec } } },
    ]),
    null,
    'en',
  );
  assert.equal(missingModelId.groups.length, 1);
  assert.equal(missingModelId.groups[0].groupName, 'Gemini');
  assert.deepEqual(missingModelId.groups[0].modelIds, []);
  assert.deepEqual(missingModelId.groups[0].memberFamilies, ['Gemini 4 Neon', 'Gemini 4 Carbon']);
  assert.equal(usageCore.getActiveQuotaInfo(missingModelId, 'Gemini 4 Carbon (Low)')?.groupName, 'Gemini');
});

const windowStep = (kind, value = {}, usage) => ({
  status: 3, step: { case: kind, value }, ...(usage ? { metadata: { modelUsage: usage } } : {}),
});
const windowGroups = (idx, tokens) => [{
  type: 7, name: 'Chat', numTokens: tokens, children: [{ name: idx + ': GENERIC', numTokens: tokens }],
}];
const windowCall = (stepIndices, used, checkpointIndex, groups) => ({
  stepIndices, metadata: { value: {
    usage: { inputTokens: used - 10, outputTokens: 10 },
    chatStartMetadata: { checkpointIndex, contextWindowMetadata: {
      estimatedTokensUsed: used, maxContextTokens: 300000, ...(groups ? { tokenBreakdown: { groups } } : {}),
    } },
  } },
});

test('a trailing checkpoint replaces the previous GM window before any new call, including on a slice', () => {
  const traj = {
    stepOffset: 100,
    steps: [windowStep('checkpoint'), windowStep('viewFile'), windowStep('plannerResponse')],
    generatorMetadata: [windowCall([101, 102], 262000, 100, windowGroups(101, 262000))],
  };
  const opts = { knownLimits: { sysTokens: 600, toolsTokens: 400 } };
  const analyze = () => usageCore.analyzeActiveConversation(traj, opts);
  const before = analyze();
  assert.equal(before.contextUsed, 262000);
  assert.deepEqual(before.topSteps.map((s) => s.stepIdx), [101]);

  traj.steps.push(windowStep('checkpoint'));
  const reset = analyze();
  assert.equal(reset.checkpointIdx, 103);
  assert.equal(reset.contextUsed, 1000);
  assert.equal(usageCore.analyzeActiveConversation(traj).contextUsed, 0);
  assert.deepEqual([reset.calls, reset.totalTokens, reset.maxContextTokens], [1, 262000, 300000]);
  assert.deepEqual([reset.msgChildren, reset.topSteps, reset.toolBreakdown], [[], [], []]);

  // A second checkpoint displaces the first summary AND the tools between them.
  traj.steps.push(windowStep('runCommand', { output: 'not in the new window' }));
  traj.steps.push(windowStep('checkpoint', { summary: 'a'.repeat(100) }));
  traj.steps.push(windowStep('userInput', { query: 'b'.repeat(100) }));
  const pending = analyze();
  assert.equal(pending.checkpointIdx, 105);
  assert.deepEqual([pending.contextUsed, pending.ctxMarkerTokens, pending.userMsgTokens], [1054, 27, 27]);
  assert.deepEqual([pending.calls, pending.toolIoTokens, pending.toolBreakdown.length], [1, 0, 0]);

  // Mixed sources: a new step measurement is authoritative even before its GM arrives.
  traj.steps.push(windowStep('viewFile'), windowStep('plannerResponse', {}, { inputTokens: 7000, outputTokens: 11 }));
  const stepMeasured = analyze();
  assert.deepEqual([stepMeasured.contextUsed, stepMeasured.calls], [7011, 1]);
  assert.deepEqual(stepMeasured.topSteps.map((s) => s.stepIdx), [107]);
  traj.generatorMetadata.push(windowCall([108], 7020, undefined, windowGroups(107, 6020)));
  const measured = analyze();
  assert.deepEqual([measured.contextUsed, measured.calls, measured.checkpointIdx], [7020, 2, 105]);
  assert.deepEqual(measured.topSteps.map((s) => [s.stepIdx, s.tokens]), [[107, 6020]]);
});

test('cloud step usage and stale AgentState token groups observe the same checkpoint boundary', () => {
  const steps = [windowStep('viewFile'), windowStep('plannerResponse', {}, { inputTokens: 9000 })];
  const state = {
    contextWindowUsage: { maxContextTokens: 300000, estimatedTokensUsed: 9000, tokenGroups: windowGroups(70, 9000) },
    trajectorySlice: { stepsSlice: { startIndex: 70 }, stepsInSlice: steps, generatorMetadatasInSlice: [{ metadata: {} }] },
  };
  const analyze = () => usageCore.analyzeActiveConversation(state);
  assert.deepEqual(analyze().topSteps.map((s) => s.stepIdx), [70]);
  steps.push(windowStep('checkpoint', { summary: 'z'.repeat(100) }));
  const reset = analyze();
  assert.deepEqual([reset.contextUsed, reset.calls, reset.checkpointIdx, reset.maxContextTokens], [27, 1, 72, 300000]);
  assert.deepEqual([reset.topSteps, reset.toolBreakdown], [[], []]);
  steps.push(windowStep('userInput', { query: 'x'.repeat(100) }));
  assert.equal(analyze().contextUsed, 54);
  steps.push(windowStep('runCommand', { output: 'done' }), windowStep('plannerResponse', {}, { inputTokens: 700, outputTokens: 5 }));
  const measured = analyze();
  assert.deepEqual([measured.contextUsed, measured.calls], [705, 2]);
  assert.deepEqual(measured.topSteps.map((s) => s.stepIdx), [74]);
  state.contextWindowUsage.tokenGroups = windowGroups(74, 300);
  assert.deepEqual(analyze().topSteps.map((s) => [s.stepIdx, s.tokens]), [[74, 300]]);
});

test('unindexed GM history cannot hide a newer unmeasured checkpoint or discard pending input', () => {
  const traj = { steps: [windowStep('viewFile'), windowStep('checkpoint'), windowStep('userInput', { query: 'test' })],
    generatorMetadata: [windowCall([], 48000, -1, windowGroups(0, 48000))] };
  const pending = usageCore.analyzeActiveConversation(traj);
  assert.deepEqual([pending.contextUsed, pending.checkpointIdx, pending.calls], [1, 1, 1]);
  assert.deepEqual(pending.toolBreakdown, []);
  traj.generatorMetadata.push(windowCall([], 2200, 1));
  assert.equal(usageCore.analyzeActiveConversation(traj).contextUsed, 2200);
});

test('Tool Results filters chat and context markers before taking its ten largest children', () => {
  const names = ['USER_INPUT', 'PLANNER_RESPONSE', 'CHECKPOINT', 'CONTEXT_SUMMARY', 'system_message'];
  const children = [
    ...names.map((name, i) => ({ name: i + ': ' + name, numTokens: 1000 })),
    ...Array.from({ length: 12 }, (_, i) => ({ name: (5 + i) + ': VIEW_FILE', numTokens: i + 1 })),
  ];
  const gm = windowCall([16], 5078, undefined, [{ type: 7, name: 'Chat', numTokens: 5078, children }]);
  const info = usageCore.analyzeActiveConversation({ generatorMetadata: [gm] });
  assert.equal(info.msgChildren.length, 17, 'full chat breakdown is preserved');
  assert.deepEqual(info.topSteps.map((s) => s.stepIdx), [16, 15, 14, 13, 12, 11, 10, 9, 8, 7]);
  assert.deepEqual([info.toolIoTokens, info.toolResultsTokens, info.ctxMarkerTokens], [78, 78, 3000]);
  assert.deepEqual(info.toolBreakdown, [{ name: 'VIEW_FILE', count: 12, tokens: 78 }]);

  const inferred = usageCore.analyzeActiveConversation({ steps: [
    windowStep('checkpoint'), windowStep('contextSummary', { content: 'some summary' }),
    windowStep('plannerResponse', { toolCalls: [{ name: 'not_executed' }] }, { inputTokens: 50 }),
  ] });
  assert.deepEqual([inferred.toolIoTokens, inferred.topSteps, inferred.toolBreakdown], [0, [], []]);
});

test('a fresh cloud snapshot counts the checkpoint once, then adds only uncovered pending input', () => {
  const steps = [windowStep('plannerResponse'), windowStep('checkpoint', { summary: 'do not add me twice' }),
    windowStep('userInput', { query: 'x'.repeat(100) })];
  const tokenGroups = [{ type: 7, name: 'Chat', numTokens: 500, children: [{ name: '1: CHECKPOINT', numTokens: 500 }] }];
  for (const generatorMetadata of [[], [windowCall([0], 48000, -1)]]) {
    for (const estimatedTokensUsed of [500, undefined]) {
      const info = usageCore.analyzeActiveConversation({ steps, generatorMetadata,
        contextWindowUsage: { estimatedTokensUsed, tokenGroups } });
      assert.deepEqual([info.contextUsed, info.msgTokens, info.ctxMarkerTokens, info.userMsgTokens], [527, 527, 500, 27]);
      assert.deepEqual(info.topSteps, []);
    }
  }
});

test('a measured post-checkpoint GM can repeat the pre-checkpoint header without reviving it', () => {
  const before = windowCall([0], 88000, -1, windowGroups(0, 88000));
  const after = { stepIndices: [3], metadata: { value: { usage: { inputTokens: 900, outputTokens: 10 },
    chatStartMetadata: before.metadata.value.chatStartMetadata } } };
  const info = usageCore.analyzeActiveConversation({ generatorMetadata: [before, after], steps: [
    windowStep('runCommand'), windowStep('checkpoint'), windowStep('viewFile'), windowStep('plannerResponse'),
  ] });
  assert.deepEqual([info.contextUsed, info.lastCall.contextUsed, info.checkpointIdx, info.calls], [910, 910, 1, 2]);
  assert.deepEqual(info.topSteps.map((s) => s.stepIdx), [2]);
});


test('checkpoint before the slice invalidates earlier GM totals and cloud groups but preserves new input and calls', () => {
  const traj = { stepOffset: 25, steps: [windowStep('userInput', { query: 'test' })],
    generatorMetadata: [windowCall([10], 8900, -1, windowGroups(10, 8900)),
      { metadata: { value: { chatStartMetadata: { checkpointIndex: 20, contextWindowMetadata: { maxContextTokens: 300000 } } } } }],
    contextWindowUsage: { estimatedTokensUsed: 8900, tokenGroups: windowGroups(10, 8900) } };
  const pending = usageCore.analyzeActiveConversation(traj);
  assert.deepEqual([pending.contextUsed, pending.checkpointIdx, pending.calls], [1, 20, 1]);
  assert.deepEqual(pending.topSteps, []);
  traj.generatorMetadata.push(windowCall([25], 500, 20));
  const fresh = usageCore.analyzeActiveConversation(traj);
  assert.deepEqual([fresh.contextUsed, fresh.checkpointIdx, fresh.calls], [500, 20, 2]);
  assert.deepEqual(fresh.topSteps, []);
});

test('usage record freshness comparator strictly prefers historical data, then lastModifiedSec, then calls and tokens', () => {
  const mk = (lastModifiedSec, calls, total = calls * 100, dayCount = 1) => {
    const days = {};
    for (let i = 0; i < dayCount; i += 1) {
      const dd = String(i + 1).padStart(2, '0');
      days[`2026-12-${dd}`] = { calls: i === 0 ? calls : 0, total: i === 0 ? total : 0 };
    }
    return { lastModifiedSec, calls, days };
  };

  // Empty-record protection works in both directions regardless of timestamp.
  const emptyNewer = { lastModifiedSec: 200, calls: 0, days: {} };
  const histOlder = mk(100, 2, 200);
  assert.equal(usageCore.compareUsageRecordFreshness(histOlder, emptyNewer), 1);
  assert.equal(usageCore.compareUsageRecordFreshness(emptyNewer, histOlder), -1);
  assert.equal(usageCore.isUsageRecordFresher(histOlder, emptyNewer, { allowEqual: true }), false);
  assert.equal(usageCore.isUsageRecordFresher(emptyNewer, histOlder, { allowEqual: false }), true);

  // Higher lastModifiedSec strictly beats more calls on an older revision.
  const newerFewerCalls = mk(100, 3, 300);
  const olderMoreCalls = mk(90, 4, 900);
  assert.equal(usageCore.compareUsageRecordFreshness(olderMoreCalls, newerFewerCalls), -1);
  assert.equal(usageCore.isUsageRecordFresher(newerFewerCalls, olderMoreCalls, { allowEqual: false }), false);
  assert.equal(usageCore.isUsageRecordFresher(newerFewerCalls, olderMoreCalls, { allowEqual: true }), false);
  assert.equal(usageCore.isUsageRecordFresher(olderMoreCalls, newerFewerCalls, { allowEqual: false }), true);

  // Equal lastModifiedSec breaks ties by calls, then total tokens, then day count.
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 3, 300), mk(100, 4, 200), { allowEqual: false }), true);
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 4, 300), mk(100, 3, 900), { allowEqual: true }), false);
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 3, 300), mk(100, 3, 500), { allowEqual: false }), true);
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 3, 300, 1), mk(100, 3, 300, 2), { allowEqual: false }), true);

  // Exact ties respect allowEqual.
  assert.equal(usageCore.compareUsageRecordFreshness(mk(100, 3, 300), mk(100, 3, 300)), 0);
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 3, 300), mk(100, 3, 300), { allowEqual: false }), false);
  assert.equal(usageCore.isUsageRecordFresher(mk(100, 3, 300), mk(100, 3, 300), { allowEqual: true }), true);

  // Cloud detection handles both explicit flag and homeVersion suffix.
  assert.equal(usageCore.isCloudUsageRecord({ cloud: true }), true);
  assert.equal(usageCore.isCloudUsageRecord({ homeVersion: '|100|1|true' }), true);
  assert.equal(usageCore.isCloudUsageRecord({ homeVersion: '5|100|1|false' }), false);
});

test('analyzeTrajectoryForUsage splits own post-fork usage and aggregateUsageRollup deduplicates inherited parent calls', () => {
  const day1 = Math.floor(new Date(2026, 11, 8, 20, 30, 0).getTime() / 1000);
  const day2Pre = Math.floor(new Date(2026, 11, 9, 10, 0, 0).getTime() / 1000);
  const forkAt = Math.floor(new Date(2026, 11, 9, 16, 51, 3).getTime() / 1000);
  const day2PostParent = Math.floor(new Date(2026, 11, 9, 17, 10, 0).getTime() / 1000);
  const day2PostFork = Math.floor(new Date(2026, 11, 9, 18, 0, 0).getTime() / 1000);
  const chainForkAt = Math.floor(new Date(2026, 11, 9, 18, 30, 0).getTime() / 1000);
  const chainPost = Math.floor(new Date(2026, 11, 9, 19, 0, 0).getTime() / 1000);

  const mkCall = (stepIdx, input, cacheRead, output, model = 'Gemini 4 Neon (XHigh)') => ({
    stepIndices: [stepIdx],
    metadata: {
      value: {
        modelDisplayName: model,
        usage: { inputTokens: String(input), cacheReadTokens: String(cacheRead), cacheWriteTokens: '0', outputTokens: String(output) },
      },
    },
  });
  const mkStep = (sec) => ({ metadata: { createdAt: { seconds: String(sec), nanos: 0 } } });

  const parentTraj = {
    trajectory: {
      steps: [mkStep(day1), mkStep(day2Pre), mkStep(day2PostParent)],
      generatorMetadata: [mkCall(0, 1000, 9000, 200), mkCall(1, 2000, 18000, 400), mkCall(2, 500, 4500, 100)],
    },
  };
  const parentRec = usageCore.analyzeTrajectoryForUsage(
    parentTraj,
    { stepCount: 3, createdTime: { seconds: String(day1) }, lastModifiedTime: { seconds: String(day2PostParent) } },
    'parent-1'
  );
  assert.equal(parentRec.forkParentId, undefined);
  assert.equal(parentRec.ownDays, undefined);

  const forkTraj = {
    trajectory: {
      steps: [mkStep(day1), mkStep(day2Pre), mkStep(day2PostFork)],
      generatorMetadata: [mkCall(0, 1000, 9000, 200), mkCall(1, 2000, 18000, 400), mkCall(2, 700, 6300, 300)],
    },
  };
  const forkRec = usageCore.analyzeTrajectoryForUsage(
    forkTraj,
    {
      stepCount: 3,
      forkParentConversationId: 'parent-1',
      createdTime: { seconds: String(forkAt) },
      lastModifiedTime: { seconds: String(day2PostFork) },
    },
    'fork-1'
  );
  assert.equal(forkRec.forkParentId, 'parent-1');
  assert.equal(forkRec.calls, 3);
  assert.equal(forkRec.ownCalls, 1);
  assert.equal(forkRec.ownDays['2026-12-08'], undefined);
  assert.equal(forkRec.ownDays['2026-12-09'].calls, 1);
  assert.equal(forkRec.ownDays['2026-12-09'].total, 7300);

  // Chained fork: parent-1 -> fork-1 -> fork-2 (nested trajectoryMetadata.forkParentConversationId)
  const chainTraj = {
    trajectory: {
      steps: [mkStep(day1), mkStep(day2Pre), mkStep(day2PostFork), mkStep(chainPost)],
      generatorMetadata: [
        mkCall(0, 1000, 9000, 200),
        mkCall(1, 2000, 18000, 400),
        mkCall(2, 700, 6300, 300),
        mkCall(3, 300, 2700, 100),
      ],
    },
  };
  const chainRec = usageCore.analyzeTrajectoryForUsage(
    chainTraj,
    {
      stepCount: 4,
      trajectoryMetadata: { forkParentConversationId: 'fork-1' },
      createdTime: { seconds: String(chainForkAt) },
      lastModifiedTime: { seconds: String(chainPost) },
    },
    'fork-2'
  );
  assert.equal(chainRec.forkParentId, 'fork-1');
  assert.equal(chainRec.ownCalls, 1);
  assert.equal(chainRec.ownDays['2026-12-09'].total, 3100);

  // Untouched fork (0 post-fork calls) should not duplicate parent or inflate sessions when parent is present
  const untouchedRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [mkStep(day1), mkStep(day2Pre)],
        generatorMetadata: [mkCall(0, 1000, 9000, 200), mkCall(1, 2000, 18000, 400)],
      },
    },
    {
      stepCount: 2,
      forkParentConversationId: 'parent-1',
      createdTime: { seconds: String(forkAt) },
      lastModifiedTime: { seconds: String(forkAt) },
    },
    'fork-untouched'
  );
  assert.equal(untouchedRec.ownCalls, 0);
  assert.deepEqual(untouchedRec.ownDays, {});

  // Battle-mode forks and self-parent references are ignored
  const battleRec = usageCore.analyzeTrajectoryForUsage(
    forkTraj,
    {
      stepCount: 3,
      forkParentConversationId: 'parent-1',
      trajectoryMetadata: { isBattleModeFork: true },
      createdTime: { seconds: String(forkAt) },
      lastModifiedTime: { seconds: String(day2PostFork) },
    },
    'battle-1'
  );
  assert.equal(battleRec.forkParentId, undefined);
  assert.equal(battleRec.ownDays, undefined);

  const now = new Date(2026, 11, 9, 19, 30, 0);
  const deduped = usageCore.aggregateUsageRollup([parentRec, forkRec, chainRec, untouchedRec], 'all', 0.0, true, now);
  // parent: 10200 + 20400 + 5100 = 35700 (3 calls)
  // fork-1 own: 7300 (1 call)
  // fork-2 own: 3100 (1 call)
  // untouched own: 0 (0 calls, not counted as session)
  assert.equal(deduped.tokens, 35700 + 7300 + 3100);
  assert.equal(deduped.calls, 5);
  assert.equal(deduped.sessions, 3);
  const dec8 = deduped.grid.cells.find((c) => c.date === '2026-12-08');
  const dec9 = deduped.grid.cells.find((c) => c.date === '2026-12-09');
  assert.equal(dec8.tokens, 10200, 'Dec 8 parent tokens counted exactly once');
  assert.equal(dec9.tokens, 20400 + 5100 + 7300 + 3100, 'Dec 9 counts parent + post-fork calls without duplicating inherited history');

  // If parent was never cached, a lone fork preserves inherited history; sibling forks still avoid double-counting the missing parent
  const siblingFork = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [mkStep(day1), mkStep(day2Pre), mkStep(chainPost)],
        generatorMetadata: [mkCall(0, 1000, 9000, 200), mkCall(1, 2000, 18000, 400), mkCall(2, 400, 3600, 200)],
      },
    },
    {
      stepCount: 3,
      forkParentConversationId: 'parent-1',
      createdTime: { seconds: String(forkAt) },
      lastModifiedTime: { seconds: String(chainPost) },
    },
    'fork-sibling'
  );
  const loneFork = usageCore.aggregateUsageRollup([forkRec], 'all', 0.0, true, now);
  assert.equal(loneFork.tokens, 10200 + 20400 + 7300);
  assert.equal(loneFork.calls, 3);

  const siblingsWithoutParent = usageCore.aggregateUsageRollup([forkRec, siblingFork], 'all', 0.0, true, now);
  assert.equal(siblingsWithoutParent.tokens, 10200 + 20400 + 7300 + 4200);
  assert.equal(siblingsWithoutParent.calls, 4);
});

test('analyzeTrajectoryForUsage falls back to GM timestamps without stepIndices and compares fork boundary with (seconds, nanos) precision', () => {
  const forkSec = Math.floor(Date.UTC(2026, 11, 9, 10, 0, 0) / 1000);
  const preSec = forkSec - 3600;
  const postSec = forkSec + 600;

  // 1. Missing stepIndices (and empty steps) falls back to chatModel.createdAt / timestamp / startTime / gm.createdAt
  const gmOnlyTraj = {
    trajectory: {
      steps: [],
      generatorMetadata: [
        {
          chatModel: {
            createdAt: { seconds: String(preSec), nanos: 0 },
            modelDisplayName: 'Gemini 4 Neon',
            usage: { inputTokens: '1000', outputTokens: '200', cacheReadTokens: '0', cacheWriteTokens: '0' },
          },
        },
        {
          chatModel: {
            createdAt: { seconds: String(postSec), nanos: 0 },
            modelDisplayName: 'Gemini 4 Neon',
            usage: { inputTokens: '500', outputTokens: '100', cacheReadTokens: '0', cacheWriteTokens: '0' },
          },
        },
        {
          createdAt: { seconds: String(postSec + 60), nanos: 0 },
          metadata: {
            value: {
              modelDisplayName: 'Gemini 4 Neon',
              usage: { inputTokens: '300', outputTokens: '50', cacheReadTokens: '0', cacheWriteTokens: '0' },
            },
          },
        },
      ],
    },
  };
  const gmOnlyRec = usageCore.analyzeTrajectoryForUsage(
    gmOnlyTraj,
    {
      stepCount: 3,
      forkParentConversationId: 'parent-gm',
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec + 60), nanos: 0 },
    },
    'fork-gm-only'
  );
  assert.equal(gmOnlyRec.forkParentId, 'parent-gm');
  assert.equal(gmOnlyRec.calls, 3);
  assert.equal(gmOnlyRec.ownCalls, 2);
  const postDayKey = usageCore.homeDayKey(new Date(postSec * 1000));
  assert.equal(gmOnlyRec.ownDays[postDayKey].calls, 2);
  assert.equal(gmOnlyRec.ownDays[postDayKey].total, 600 + 350);

  // 2. Same-millisecond (seconds, nanos) boundary: pre-fork nanos < fork nanos must stay excluded, >= included
  const subMsTraj = {
    trajectory: {
      steps: [
        { metadata: { createdAt: { seconds: String(forkSec), nanos: 123100000 } } }, // 123.1ms < 123.5ms (pre-fork)
        { metadata: { createdAt: { seconds: String(forkSec), nanos: 123500000 } } }, // 123.5ms == 123.5ms (at fork)
        { metadata: { createdAt: { seconds: String(forkSec), nanos: 123900000 } } }, // 123.9ms > 123.5ms (post-fork)
      ],
      generatorMetadata: [
        { stepIndices: [0], chatModel: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '100', outputTokens: '10' } } },
        { stepIndices: [1], chatModel: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '200', outputTokens: '20' } } },
        { stepIndices: [2], chatModel: { modelDisplayName: 'Gemini 4 Neon', usage: { inputTokens: '300', outputTokens: '30' } } },
      ],
    },
  };
  const subMsRec = usageCore.analyzeTrajectoryForUsage(
    subMsTraj,
    {
      stepCount: 3,
      forkParentConversationId: 'parent-subms',
      createdTime: { seconds: String(forkSec), nanos: 123500000 },
      lastModifiedTime: { seconds: String(forkSec), nanos: 123900000 },
    },
    'fork-subms'
  );
  const forkDayKey = usageCore.homeDayKey(new Date(forkSec * 1000));
  assert.equal(subMsRec.calls, 3);
  assert.equal(subMsRec.ownCalls, 2, 'same-millisecond earlier nanos must not leak into ownCalls');
  assert.equal(subMsRec.ownDays[forkDayKey].total, 220 + 330);

  // 3. ISO strings with sub-millisecond fractional digits preserve nanosecond ordering
  const isoTraj = {
    trajectory: {
      steps: [],
      generatorMetadata: [
        { chatModel: { createdAt: '2026-12-09T10:00:00.123100Z', modelDisplayName: 'M', usage: { inputTokens: '100' } } },
        { chatModel: { createdAt: '2026-12-09T10:00:00.123900Z', modelDisplayName: 'M', usage: { inputTokens: '400' } } },
      ],
    },
  };
  const isoRec = usageCore.analyzeTrajectoryForUsage(
    isoTraj,
    {
      stepCount: 2,
      forkParentConversationId: 'parent-iso',
      createdTime: '2026-12-09T10:00:00.123500Z',
      lastModifiedTime: '2026-12-09T10:00:00.123900Z',
    },
    'fork-iso'
  );
  assert.equal(isoRec.ownCalls, 1);
  assert.equal(isoRec.ownDays[forkDayKey].total, 400);

  // 4. Permanently timestamp-less fork trajectory leaves ownDays undefined (unsplit) rather than claiming 0 ownCalls
  const noTsRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [],
        generatorMetadata: [{ chatModel: { modelDisplayName: 'M', usage: { inputTokens: '500', outputTokens: '50' } } }],
      },
    },
    {
      stepCount: 1,
      forkParentConversationId: 'parent-nots',
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
    },
    'fork-nots'
  );
  assert.equal(noTsRec.forkParentId, 'parent-nots');
  assert.equal(noTsRec.calls, 1);
  assert.equal(noTsRec.ownDays, undefined);

  // 5. Partial timestamps:
  //    (a) 1 provably pre-fork timed call (100) + 1 untimed new call (40): excludes pre-fork call and keeps untimed call
  //        in ownDays so parent(100) + fork produces exact 2 calls / 140 tokens without losing or double-counting.
  const partialParentRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: { seconds: String(preSec), nanos: 0 } } }],
        generatorMetadata: [
          { stepIndices: [0], chatModel: { modelDisplayName: 'M', usage: { inputTokens: '100', outputTokens: '0' } } },
        ],
      },
    },
    {
      stepCount: 1,
      createdTime: { seconds: String(preSec), nanos: 0 },
      lastModifiedTime: { seconds: String(preSec), nanos: 0 },
    },
    'parent-partial'
  );
  const partialTsRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: { seconds: String(preSec), nanos: 0 } } }],
        generatorMetadata: [
          { stepIndices: [0], chatModel: { modelDisplayName: 'M', usage: { inputTokens: '100', outputTokens: '0' } } },
          { chatModel: { modelDisplayName: 'M', usage: { inputTokens: '40', outputTokens: '0' } } },
        ],
      },
    },
    {
      stepCount: 2,
      forkParentConversationId: 'parent-partial',
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
    },
    'fork-partial'
  );
  assert.equal(partialTsRec.forkParentId, 'parent-partial');
  assert.equal(partialTsRec.calls, 2);
  assert.equal(partialTsRec.ownCalls, 1, 'provably pre-fork call is excluded while untimed call stays in ownCalls');
  assert.equal(partialTsRec.ownDays[postDayKey].total, 40);
  const partialRollupWithParent = usageCore.aggregateUsageRollup(
    [partialParentRec, partialTsRec],
    'all',
    0.0,
    true,
    new Date(postSec * 1000)
  );
  assert.equal(partialRollupWithParent.calls, 2);
  assert.equal(partialRollupWithParent.tokens, 140);

  //    (b) 1 untimed inherited call (100) + 1 timed post-fork call (40): cannot prove inherited exclusion,
  //        so ownDays stays undefined (keeping bounded retry active without dropping usage).
  const untimedInheritedRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: { seconds: String(postSec), nanos: 0 } } }],
        generatorMetadata: [
          { chatModel: { modelDisplayName: 'M', usage: { inputTokens: '100', outputTokens: '0' } } },
          { stepIndices: [0], chatModel: { modelDisplayName: 'M', usage: { inputTokens: '40', outputTokens: '0' } } },
        ],
      },
    },
    {
      stepCount: 2,
      forkParentConversationId: 'parent-untimed-inherited',
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
    },
    'fork-untimed-inherited'
  );
  assert.equal(untimedInheritedRec.calls, 2);
  assert.equal(untimedInheritedRec.ownDays, undefined);

  // 6. Invalid truthy createdAt ({ seconds: 0 }) falls back per-field to valid timestamp
  const fallbackFieldRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [],
        generatorMetadata: [
          {
            chatModel: {
              createdAt: { seconds: 0, nanos: 0 },
              timestamp: { seconds: String(postSec), nanos: 0 },
              modelDisplayName: 'M',
              usage: { inputTokens: '250', outputTokens: '50' },
            },
          },
        ],
      },
    },
    {
      stepCount: 1,
      forkParentConversationId: 'parent-field-fallback',
      createdTime: { seconds: String(forkSec), nanos: 0 },
      lastModifiedTime: { seconds: String(postSec), nanos: 0 },
    },
    'fork-field-fallback'
  );
  assert.equal(fallbackFieldRec.ownCalls, 1);
  assert.equal(fallbackFieldRec.ownDays[postDayKey].total, 300);
});

test('aggregateUsageRollup deterministically picks missing-parent sibling representative regardless of array order', () => {
  const mkDay = (calls, total) => ({
    '2026-12-09': {
      calls,
      input: total,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total,
      hours: Array(24).fill(0),
      models: { Neon: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, calls } },
    },
  });
  const now = new Date(2026, 11, 9, 19, 0, 0);

  // Parent missing: F1 forked at 100 + 1 own (calls=101, ownCalls=1), F2 forked at 300 + 2 own (calls=302, ownCalls=2).
  // Expected total calls = 302 (F2 full) + 1 (F1 own) = 303 in BOTH input orders.
  const f1 = {
    cascadeId: 'fork-1',
    forkParentId: 'missing-parent',
    calls: 101,
    ownCalls: 1,
    days: mkDay(101, 10100),
    ownDays: mkDay(1, 100),
  };
  const f2 = {
    cascadeId: 'fork-2',
    forkParentId: 'missing-parent',
    calls: 302,
    ownCalls: 2,
    days: mkDay(302, 30200),
    ownDays: mkDay(2, 200),
  };
  const order12 = usageCore.aggregateUsageRollup([f1, f2], 'all', 0.0, true, now);
  const order21 = usageCore.aggregateUsageRollup([f2, f1], 'all', 0.0, true, now);
  assert.equal(order12.calls, 303);
  assert.equal(order21.calls, 303);
  assert.equal(order12.tokens, 30300);
  assert.equal(order21.tokens, 30300);

  // Single orphan fork with empty ownDays still preserves inherited history via full days.
  const untouchedOrphan = {
    cascadeId: 'fork-orphan-empty',
    forkParentId: 'missing-solo-parent',
    calls: 50,
    ownCalls: 0,
    days: mkDay(50, 5000),
    ownDays: {},
  };
  const soloAgg = usageCore.aggregateUsageRollup([untouchedOrphan], 'all', 0.0, true, now);
  assert.equal(soloAgg.calls, 50);
  assert.equal(soloAgg.tokens, 5000);

  // Mixed split + unsplit missing-parent siblings:
  // (a) Exact inherited tie: unsplit(100) vs split(100+40, own=40) -> unsplit wins tie-break so total = 2 calls / 140 tokens in both orders.
  const unsplitBase = {
    cascadeId: 'fork-unsplit-base',
    forkParentId: 'missing-mixed-parent-140',
    calls: 1,
    days: mkDay(1, 100),
  };
  const splitExtra = {
    cascadeId: 'fork-split-extra',
    forkParentId: 'missing-mixed-parent-140',
    calls: 2,
    ownCalls: 1,
    days: mkDay(2, 140),
    ownDays: mkDay(1, 40),
  };
  const mixed140AB = usageCore.aggregateUsageRollup([unsplitBase, splitExtra], 'all', 0.0, true, now);
  const mixed140BA = usageCore.aggregateUsageRollup([splitExtra, unsplitBase], 'all', 0.0, true, now);
  assert.equal(mixed140AB.calls, 2);
  assert.equal(mixed140AB.tokens, 140);
  assert.equal(mixed140BA.calls, 2);
  assert.equal(mixed140BA.tokens, 140);

  // (b) Zero-call unsplit sibling NEVER beats a populated split sibling with ownDays: {}.
  const splitPopulated = {
    cascadeId: 'fork-split-107',
    forkParentId: 'missing-zero-unsplit-parent',
    calls: 2,
    ownCalls: 0,
    days: mkDay(2, 107),
    ownDays: {},
  };
  const zeroUnsplit = {
    cascadeId: 'fork-unsplit-zero',
    forkParentId: 'missing-zero-unsplit-parent',
    calls: 0,
    days: {},
  };
  const zeroAB = usageCore.aggregateUsageRollup([splitPopulated, zeroUnsplit], 'all', 0.0, true, now);
  const zeroBA = usageCore.aggregateUsageRollup([zeroUnsplit, splitPopulated], 'all', 0.0, true, now);
  assert.equal(zeroAB.calls, 2);
  assert.equal(zeroAB.tokens, 107);
  assert.equal(zeroBA.calls, 2);
  assert.equal(zeroBA.tokens, 107);

  // (c) Longer split sibling (40 inherited, own=0) is NOT dropped by a shorter unsplit sibling (20);
  //     and equal-inherited unsplit(40) vs split(40+10, own=10) yields exact 50 / 5000 in both orders.
  const unsplit40 = {
    cascadeId: 'fork-unsplit-40',
    forkParentId: 'missing-tie-50-parent',
    calls: 40,
    days: mkDay(40, 4000),
  };
  const split40Plus10 = {
    cascadeId: 'fork-split-50',
    forkParentId: 'missing-tie-50-parent',
    calls: 50,
    ownCalls: 10,
    days: mkDay(50, 5000),
    ownDays: mkDay(10, 1000),
  };
  const tie50AB = usageCore.aggregateUsageRollup([unsplit40, split40Plus10], 'all', 0.0, true, now);
  const tie50BA = usageCore.aggregateUsageRollup([split40Plus10, unsplit40], 'all', 0.0, true, now);
  assert.equal(tie50AB.calls, 50);
  assert.equal(tie50AB.tokens, 5000);
  assert.equal(tie50BA.calls, 50);
  assert.equal(tie50BA.tokens, 5000);
});

test('compareUsageRecordFreshness protects newer and higher-calls records from ownDays downgrade', () => {
  const mk = (lastModifiedSec, calls, extra = {}) => ({
    lastModifiedSec,
    calls,
    days: { '2026-12-09': { calls, total: calls * 100 } },
    ...extra,
  });
  const ownDays = { '2026-12-09': { calls: 1, total: 100 } };

  // Older record with ownDays NEVER overwrites newer record without ownDays
  const newerNoOwn = mk(200, 3);
  const olderWithOwn = mk(190, 3, { forkParentId: 'p1', ownCalls: 1, ownDays });
  assert.equal(usageCore.compareUsageRecordFreshness(olderWithOwn, newerNoOwn), -1);
  assert.equal(usageCore.isUsageRecordFresher(newerNoOwn, olderWithOwn, { allowEqual: true }), false);
  assert.equal(usageCore.isUsageRecordFresher(newerNoOwn, olderWithOwn, { allowEqual: false }), false);

  // Same-second fewer-calls record with ownDays NEVER overwrites higher-calls record without ownDays
  const sameSecMoreCalls = mk(200, 4);
  const sameSecFewerCallsWithOwn = mk(200, 3, { forkParentId: 'p1', ownCalls: 1, ownDays });
  assert.equal(usageCore.compareUsageRecordFreshness(sameSecFewerCallsWithOwn, sameSecMoreCalls), -1);
  assert.equal(usageCore.isUsageRecordFresher(sameSecMoreCalls, sameSecFewerCallsWithOwn, { allowEqual: true }), false);

  // Same-second equal-calls equal-tokens record WITH forkParentId + ownDays upgrades unsplit record,
  // and unsplit record cannot downgrade it back.
  const sameRevWithOwn = mk(200, 3, { forkParentId: 'p1', ownCalls: 1, ownDays });
  assert.equal(usageCore.compareUsageRecordFreshness(sameRevWithOwn, newerNoOwn), 1);
  assert.equal(usageCore.isUsageRecordFresher(newerNoOwn, sameRevWithOwn, { allowEqual: false }), true);
  assert.equal(usageCore.compareUsageRecordFreshness(newerNoOwn, sameRevWithOwn), -1);
  assert.equal(usageCore.isUsageRecordFresher(sameRevWithOwn, newerNoOwn, { allowEqual: true }), false);
});

test('fork slice does not alias inherited step 0 to absolute step 100', () => {
  const ts = day => ({ seconds: String(new Date(2026, 11, day, 12).getTime() / 1000) });
  const inherited = windowCall([0], 900);
  inherited.metadata.value.createdAt = ts(7);
  const rec = usageCore.analyzeTrajectoryForUsage({ trajectory: {
    stepOffset: 100,
    steps: [{ metadata: { createdAt: ts(9) } }],
    generatorMetadata: [inherited, windowCall([100], 200)],
  } }, { forkParentConversationId: 'parent', createdTime: ts(8), stepCount: 101 }, 'fork');
  assert.equal(rec.calls, 2);
  assert.equal(rec.ownCalls, 1);
  assert.deepEqual(Object.keys(rec.ownDays), ['2026-12-09']);
  assert.equal(rec.ownDays['2026-12-09'].total, 200);
});

test('analyzeActiveConversation keeps open tail turn inProgress during mid-turn plannerResponse gap (toolCalls or empty response)', () => {
  const mkGm = (stepIndices, inp, out) => ({
    stepIndices,
    metadata: {
      value: {
        modelDisplayName: 'Gemini 4 Neon',
        usage: { inputTokens: String(inp), outputTokens: String(out), cacheReadTokens: '0' },
      },
    },
  });

  // 1. Mid-turn gap: trajectory agentStatus:2 (running), all steps temporarily status:3,
  //    tail step is plannerResponse WITH toolCalls (even with intermediate progress text).
  const withToolCalls = usageCore.analyzeActiveConversation(
    {
      trajectory: {
        agentStatus: 2,
        steps: [
          { status: 3, step: { case: 'userInput', value: { items: [{ text: 'Turn 1' }] } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Done 1.' } } },
          { status: 3, step: { case: 'userInput', value: { items: [{ text: 'Turn 2' }] } } },
          {
            status: 3,
            step: {
              case: 'plannerResponse',
              value: {
                thinking: 'Checking files...',
                response: 'Let me run tests now.',
                toolCalls: [{ name: 'run_command', argumentsJson: '{}' }],
              },
            },
          },
        ],
        generatorMetadata: [mkGm([1], 1000, 100), mkGm([3], 2000, 150)],
      },
    },
    { cascadeId: 'mid-turn-tc' }
  );
  assert.equal(withToolCalls.turnDetails.length, 2);
  assert.equal(withToolCalls.turnDetails[0].inProgress, false, 'Completed Turn 1 stays not inProgress');
  assert.equal(withToolCalls.turnDetails[1].inProgress, true, 'Open tail Turn 2 with toolCalls stays inProgress during gap');

  // 2. Mid-turn gap: thinking-only plannerResponse with empty response text and no toolCalls yet.
  const emptyResp = usageCore.analyzeActiveConversation(
    {
      trajectory: {
        fullyIdle: false,
        steps: [
          { status: 3, step: { case: 'userInput', value: { items: [{ text: 'Turn 1' }] } } },
          { status: 3, step: { case: 'plannerResponse', value: { thinking: 'Still reasoning...', response: '' } } },
        ],
        generatorMetadata: [mkGm([1], 1500, 80)],
      },
    },
    { cascadeId: 'mid-turn-empty-resp' }
  );
  assert.equal(emptyResp.turnDetails.length, 1);
  assert.equal(emptyResp.turnDetails[0].inProgress, true, 'Thinking-only plannerResponse stays inProgress while running');

  // 3. Final plannerResponse with non-empty response and no toolCalls is NOT stuck inProgress even if conversation isRunning.
  const finalResp = usageCore.analyzeActiveConversation(
    {
      trajectory: {
        agentStatus: 2,
        steps: [
          { status: 3, step: { case: 'userInput', value: { items: [{ text: 'Turn 1' }] } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'All finished.', toolCalls: [] } } },
        ],
        generatorMetadata: [mkGm([1], 1500, 120)],
      },
    },
    { cascadeId: 'mid-turn-final-resp' }
  );
  assert.equal(finalResp.turnDetails.length, 1);
  assert.equal(finalResp.turnDetails[0].inProgress, false, 'Completed final plannerResponse is not stuck inProgress');

  // 4. Stopped/cancelled conversation (agentStatus:1) never keeps an empty/toolCalls plannerResponse stuck inProgress.
  const stopped = usageCore.analyzeActiveConversation(
    {
      trajectory: {
        agentStatus: 1,
        steps: [
          { status: 3, step: { case: 'userInput', value: { items: [{ text: 'Turn 1' }] } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: '', toolCalls: [{ name: 'run_command' }] } } },
        ],
        generatorMetadata: [mkGm([1], 1500, 80)],
      },
    },
    { cascadeId: 'mid-turn-stopped' }
  );
  assert.equal(stopped.turnDetails[0].inProgress, false);
});

test('Astra P2-03: aggregateUsageRollup recovers uncovered inherited delta when fork parent cache lags, without sibling double-counting', () => {
  const ts = (day, hour = 10) => ({ seconds: String(Math.floor(new Date(2026, 11, day, hour, 0, 0).getTime() / 1000)), nanos: 0 });
  const callGm = (stepIdx, tok, model = 'Gemini 4 Neon') => ({
    stepIndices: [stepIdx],
    chatModel: { modelDisplayName: model, usage: { inputTokens: String(tok), outputTokens: '0', cacheReadTokens: '0' } },
  });
  const now = new Date(2026, 11, 10, 18, 0, 0);

  // Exact Astra P2-03 repro: Parent A cached 1 call (10); Child B inherited 10 + 100 (2 calls) + 50 own (1 call) = 160 (3 calls).
  const parentA = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: ts(8, 10) } }],
        generatorMetadata: [callGm(0, 10)],
      },
    },
    { stepCount: 1, createdTime: ts(8, 10), lastModifiedTime: ts(8, 10) },
    'parent-A'
  );
  const childB = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 10) } },
        ],
        generatorMetadata: [callGm(0, 10), callGm(1, 100), callGm(2, 50)],
      },
    },
    { stepCount: 3, forkParentConversationId: 'parent-A', createdTime: ts(9, 9), lastModifiedTime: ts(9, 10) },
    'child-B'
  );
  assert.equal(childB.inheritedCalls, 2);
  assert.equal(childB.inheritedTokens, 110);
  assert.equal(childB.ownCalls, 1);

  const onlyB = usageCore.aggregateUsageRollup([childB], 'all', 0.0, true, now);
  const aPlusB = usageCore.aggregateUsageRollup([parentA, childB], 'all', 0.0, true, now);
  const bPlusA = usageCore.aggregateUsageRollup([childB, parentA], 'all', 0.0, true, now);
  assert.equal(onlyB.calls, 3);
  assert.equal(onlyB.tokens, 160);
  assert.equal(aPlusB.calls, 3, 'Adding stale parent A must not lose 100 uncovered inherited tokens');
  assert.equal(aPlusB.tokens, 160);
  assert.equal(aPlusB.sessions, 2);
  assert.equal(aPlusB.models[0].tokens, 160);
  assert.equal(aPlusB.models[0].calls, 3);
  assert.equal(bPlusA.calls, 3);
  assert.equal(bPlusA.tokens, 160);
  assert.equal(usageCore.findLaggingForkParents([parentA, childB]).has('parent-A'), true);

  // Legacy cache record stripped of inheritedCalls/inheritedTokens still recovers the exact delta from days - ownDays.
  const legacyChildB = { ...childB };
  delete legacyChildB.inheritedCalls;
  delete legacyChildB.inheritedTokens;
  const legacyAgg = usageCore.aggregateUsageRollup([parentA, legacyChildB], 'all', 0.0, true, now);
  assert.equal(legacyAgg.calls, 3);
  assert.equal(legacyAgg.tokens, 160);

  // Multiple sibling forks B1 and B2 sharing stale parent A (B2 forked later with an extra inherited call 70) -> NO double counting!
  const childB2 = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 8) } },
          { metadata: { createdAt: ts(10, 10) } },
        ],
        generatorMetadata: [callGm(0, 10), callGm(1, 100), callGm(2, 70), callGm(3, 40)],
      },
    },
    { stepCount: 4, forkParentConversationId: 'parent-A', createdTime: ts(10, 9), lastModifiedTime: ts(10, 10) },
    'child-B2'
  );
  // True total: A history (10 + 100 + 70 = 180, 3 calls) + B1 own (50, 1 call) + B2 own (40, 1 call) = 270 tokens, 5 calls.
  for (const perm of [
    [parentA, childB, childB2],
    [childB2, childB, parentA],
    [childB, parentA, childB2],
  ]) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, now);
    assert.equal(agg.calls, 5);
    assert.equal(agg.tokens, 270);
    assert.equal(agg.sessions, 3);
  }

  // Once parent A catches up (10 + 100 + 70 + post-fork 200 = 380, 4 calls), deficit drops to 0 and lagging set clears.
  const freshParentA = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 8) } },
          { metadata: { createdAt: ts(10, 12) } },
        ],
        generatorMetadata: [callGm(0, 10), callGm(1, 100), callGm(2, 70), callGm(3, 200)],
      },
    },
    { stepCount: 4, createdTime: ts(8, 10), lastModifiedTime: ts(10, 12) },
    'parent-A'
  );
  assert.equal(usageCore.findLaggingForkParents([freshParentA, childB, childB2]).size, 0);
  const freshAgg = usageCore.aggregateUsageRollup([freshParentA, childB, childB2], 'all', 0.0, true, now);
  assert.equal(freshAgg.calls, 6);
  assert.equal(freshAgg.tokens, 470); // 380 + 50 + 40

  // Multi-level fork A -> B -> C with BOTH A and B stale: exact telescoping sum!
  // A cached: d8=10; B cached: d8=110 (inherited), d9=20 (own) [missing B's 2nd own call d9=70];
  // C cached: d8=110, d9=90 (inherited), d10=30 (own).
  // True total: 110 (d8) + 90 (d9) + 30 (d10) = 230 tokens, 5 calls.
  const midB = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 10) } },
        ],
        generatorMetadata: [callGm(0, 10), callGm(1, 100), callGm(2, 20)],
      },
    },
    { stepCount: 3, forkParentConversationId: 'parent-A', createdTime: ts(9, 9), lastModifiedTime: ts(9, 10) },
    'mid-B'
  );
  const grandC = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 10) } },
          { metadata: { createdAt: ts(9, 11) } },
          { metadata: { createdAt: ts(10, 10) } },
        ],
        generatorMetadata: [callGm(0, 10), callGm(1, 100), callGm(2, 20), callGm(3, 70), callGm(4, 30)],
      },
    },
    { stepCount: 5, forkParentConversationId: 'mid-B', createdTime: ts(10, 9), lastModifiedTime: ts(10, 10) },
    'grand-C'
  );
  const multiAgg = usageCore.aggregateUsageRollup([parentA, midB, grandC], 'all', 0.0, true, now);
  assert.equal(multiAgg.calls, 5);
  assert.equal(multiAgg.tokens, 230);
  const multiLag = usageCore.findLaggingForkParents([parentA, midB, grandC]);
  assert.equal(multiLag.has('parent-A'), true);
  assert.equal(multiLag.has('mid-B'), true);

  // Model-name mismatch (Astra P2-03): lagging parent cached under 'oldModel', child inherited 'renamed' (10) + 'second' (100) + own 'second' (50).
  // Replacing lagging parent with child.inheritedDays yields exact per-model calls & tokens (no 0-call models, no corrupting 'second').
  const parentOldModel = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: ts(8, 10) } }],
        generatorMetadata: [callGm(0, 10, 'oldModel')],
      },
    },
    { stepCount: 1, createdTime: ts(8, 10), lastModifiedTime: ts(8, 10) },
    'parent-A'
  );
  const childRenamed = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(8, 10) } },
          { metadata: { createdAt: ts(8, 11) } },
          { metadata: { createdAt: ts(9, 10) } },
        ],
        generatorMetadata: [callGm(0, 10, 'renamed'), callGm(1, 100, 'second'), callGm(2, 50, 'second')],
      },
    },
    { stepCount: 3, forkParentConversationId: 'parent-A', createdTime: ts(9, 9), lastModifiedTime: ts(9, 10) },
    'child-renamed'
  );
  const mismatchAgg = usageCore.aggregateUsageRollup([parentOldModel, childRenamed], 'all', 0.0, true, now);
  assert.equal(mismatchAgg.tokens, 160);
  assert.equal(mismatchAgg.calls, 3);
  const byModel = Object.fromEntries(mismatchAgg.models.map((m) => [m.id, m]));
  assert.equal(byModel.oldModel, undefined, 'Stale parent oldModel must be replaced by child inherited breakdown');
  assert.equal(byModel.renamed?.calls, 1);
  assert.equal(byModel.renamed?.tokens, 10);
  assert.equal(byModel.second?.calls, 2);
  assert.equal(byModel.second?.tokens, 150);
  assert.equal(mismatchAgg.models.every((m) => m.calls > 0), true, 'No 0-call ghost models allowed');

  // Astra P1-01 + P2-06: Mixed split + unsplit siblings, earlier-forked unsplit sibling,
  // multi-level A->B->C(unsplit), and parent with post-fork calls — verified across ALL 6 permutations each!
  const perms3 = ([x, y, z]) => [
    [x, y, z], [x, z, y], [y, x, z], [y, z, x], [z, x, y], [z, y, x],
  ];
  const mkDayBucket = (calls, total, model = 'Gemini 4 Neon') => ({
    calls,
    input: total,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total,
    hours: Array(24).fill(0),
    models: { [model]: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, calls } },
  });

  // Scenario 1: Original mixed — A(10), B(split 110+50), C(unsplit 110+40=150) -> 200 tokens / 4 calls / 3 sessions
  const unsplitC = {
    cascadeId: 'unsplit-C',
    forkParentId: 'parent-A',
    calls: 3,
    days: {
      '2026-12-08': mkDayBucket(2, 110),
      '2026-12-10': mkDayBucket(1, 40),
    },
  };
  for (const perm of perms3([parentA, childB, unsplitC])) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, now);
    assert.equal(agg.calls, 4, 'Scenario 1: mixed split + unsplit must not double-count parent');
    assert.equal(agg.tokens, 200);
    assert.equal(agg.sessions, 3, 'P2-06: parent A keeps its session attribution');
    assert.equal(agg.models[0].sessions, 3);
  }

  // Scenario 2: Earlier-forked unsplit sibling — A(Dec1:10), B(split Dec1:10+Dec2:100, own Dec9:50), C(unsplit Dec1:10+Dec15:40)
  const dec16Now = new Date(2026, 11, 16, 18, 0, 0);
  const s2Parent = { cascadeId: 's2-A', calls: 1, days: { '2026-12-01': mkDayBucket(1, 10, 'Neon') } };
  const s2SplitB = {
    cascadeId: 's2-B',
    forkParentId: 's2-A',
    calls: 3,
    ownCalls: 1,
    days: {
      '2026-12-01': mkDayBucket(1, 10, 'Neon'),
      '2026-12-02': mkDayBucket(1, 100, 'Neon'),
      '2026-12-09': mkDayBucket(1, 50, 'Neon'),
    },
    ownDays: { '2026-12-09': mkDayBucket(1, 50, 'Neon') },
  };
  const s2UnsplitC = {
    cascadeId: 's2-C',
    forkParentId: 's2-A',
    calls: 2,
    days: {
      '2026-12-01': mkDayBucket(1, 10, 'Neon'),
      '2026-12-15': mkDayBucket(1, 40, 'Neon'),
    },
  };
  for (const perm of perms3([s2Parent, s2SplitB, s2UnsplitC])) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, dec16Now);
    assert.equal(agg.tokens, 200);
    assert.equal(agg.calls, 4);
    assert.equal(agg.sessions, 3);
    assert.equal(agg.models[0].sessions, 3);
    const heat = Object.fromEntries(agg.grid.cells.map((c) => [c.date, c.tokens]));
    assert.equal(heat['2026-12-01'], 10, 'Scenario 2: Dec 1 must not double-count');
    assert.equal(heat['2026-12-02'], 100);
    assert.equal(heat['2026-12-09'], 50);
    assert.equal(heat['2026-12-15'], 40);
  }

  // Scenario 3: Multi-level A(10) -> B(split 110+50) -> C(unsplit 160+40=200) -> 200 tokens / 4 calls / 3 sessions
  const s3UnsplitC = {
    cascadeId: 's3-C',
    forkParentId: 'child-B',
    calls: 4,
    days: {
      '2026-12-08': mkDayBucket(2, 110),
      '2026-12-09': mkDayBucket(1, 50),
      '2026-12-10': mkDayBucket(1, 40),
    },
  };
  for (const perm of perms3([parentA, childB, s3UnsplitC])) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, now);
    assert.equal(agg.tokens, 200);
    assert.equal(agg.calls, 4);
    assert.equal(agg.sessions, 3);
    assert.equal(agg.models[0].sessions, 3);
  }

  // Scenario 4: Parent with post-fork calls — A(Dec1:10, Dec2:100, Dec10:200 = 310), B(split 110+Dec15:50), C(unsplit 110+Dec15:40)
  const s4Parent = {
    cascadeId: 's4-A',
    calls: 3,
    days: {
      '2026-12-01': mkDayBucket(1, 10, 'Neon'),
      '2026-12-02': mkDayBucket(1, 100, 'Neon'),
      '2026-12-10': mkDayBucket(1, 200, 'Neon'),
    },
  };
  const s4SplitB = {
    cascadeId: 's4-B',
    forkParentId: 's4-A',
    calls: 3,
    ownCalls: 1,
    days: {
      '2026-12-01': mkDayBucket(1, 10, 'Neon'),
      '2026-12-02': mkDayBucket(1, 100, 'Neon'),
      '2026-12-15': mkDayBucket(1, 50, 'Neon'),
    },
    ownDays: { '2026-12-15': mkDayBucket(1, 50, 'Neon') },
  };
  const s4UnsplitC = {
    cascadeId: 's4-C',
    forkParentId: 's4-A',
    calls: 3,
    days: {
      '2026-12-01': mkDayBucket(1, 10, 'Neon'),
      '2026-12-02': mkDayBucket(1, 100, 'Neon'),
      '2026-12-15': mkDayBucket(1, 40, 'Neon'),
    },
  };
  for (const perm of perms3([s4Parent, s4SplitB, s4UnsplitC])) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, dec16Now);
    assert.equal(agg.tokens, 400);
    assert.equal(agg.calls, 5);
    assert.equal(agg.sessions, 3);
    assert.equal(agg.models[0].sessions, 3);
    const heat = Object.fromEntries(agg.grid.cells.map((c) => [c.date, c.tokens]));
    assert.equal(heat['2026-12-01'], 10);
    assert.equal(heat['2026-12-02'], 100);
    assert.equal(heat['2026-12-10'], 200);
    assert.equal(heat['2026-12-15'], 90);
  }

  // Scenario 5 (Astra P1-01b): Multi-level A(10) -> B(unsplit 60, lagging!) -> C(split inherited 130, own 40)
  // Must upgrade B to C.inherited (130) FIRST and THEN subtract A (10) -> B contributes 120, total = 170 / 4 calls / 3 sessions in all 6 orders.
  const s5ParentA = { cascadeId: 's5-A', calls: 1, days: { '2026-12-08': mkDayBucket(1, 10) } };
  const s5UnsplitB = {
    cascadeId: 's5-B',
    forkParentId: 's5-A',
    calls: 2,
    days: {
      '2026-12-08': mkDayBucket(1, 10),
      '2026-12-09': mkDayBucket(1, 50),
    },
  };
  const s5SplitC = {
    cascadeId: 's5-C',
    forkParentId: 's5-B',
    calls: 4,
    ownCalls: 1,
    days: {
      '2026-12-08': mkDayBucket(1, 10),
      '2026-12-09': mkDayBucket(2, 120),
      '2026-12-10': mkDayBucket(1, 40),
    },
    ownDays: { '2026-12-10': mkDayBucket(1, 40) },
  };
  for (const perm of perms3([s5ParentA, s5UnsplitB, s5SplitC])) {
    const agg = usageCore.aggregateUsageRollup(perm, 'all', 0.0, true, now);
    assert.equal(agg.tokens, 170, 'P1-01b: intermediate unsplit B must subtract A AFTER lagging-parent upgrade');
    assert.equal(agg.calls, 4);
    assert.equal(agg.sessions, 3);
    assert.equal(agg.models[0].sessions, 3);
  }

  // Conservative non-double-counting bound for same-day legacy unsplit fork when parent also had same-day post-fork calls
  // (prioritized for split refresh in host-and-home.js to obtain exact ownDays):
  // Parent A: Dec15 = 10 (pre-fork) + 200 (post-fork) = 210 (2 calls); Legacy unsplit C: Dec15 = 10 (pre-fork) + 40 (own) = 50 (2 calls).
  // Day-level subtraction conservatively clamps C's Dec15 contribution to 0 (never double-counts A's 10 or inflates above 210+50).
  const sameDayParent = { cascadeId: 'sd-A', calls: 2, days: { '2026-12-15': mkDayBucket(2, 210, 'Neon') } };
  const sameDayUnsplit = { cascadeId: 'sd-C', forkParentId: 'sd-A', calls: 2, days: { '2026-12-15': mkDayBucket(2, 50, 'Neon') } };
  const sdAgg = usageCore.aggregateUsageRollup([sameDayParent, sameDayUnsplit], 'all', 0.0, true, dec16Now);
  assert.equal(sdAgg.tokens, 210, 'Same-day legacy unsplit subtraction never double-counts parent');
  assert.equal(sdAgg.calls, 2);

  // Astra P1-02: Cross-day timestamp fallback mismatch on lagging parent A.
  // Parent A cached 10 tokens on fallback Dec 16; Child B inherited accurate Dec 1 (10) + Dec 2 (100) and own Dec 15 (50).
  const parentFallbackDec16 = {
    cascadeId: 'parent-fallback',
    calls: 1,
    days: {
      '2026-12-16': {
        calls: 1,
        input: 10,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 10,
        hours: Array(24).fill(0),
        models: { Neon: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0, total: 10, calls: 1 } },
      },
    },
  };
  const childAccurateDates = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [
          { metadata: { createdAt: ts(1, 10) } },
          { metadata: { createdAt: ts(2, 10) } },
          { metadata: { createdAt: ts(15, 10) } },
        ],
        generatorMetadata: [callGm(0, 10, 'Neon'), callGm(1, 100, 'Neon'), callGm(2, 50, 'Neon')],
      },
    },
    { stepCount: 3, forkParentConversationId: 'parent-fallback', createdTime: ts(14, 10), lastModifiedTime: ts(15, 10) },
    'child-accurate'
  );
  const aggAll = usageCore.aggregateUsageRollup([parentFallbackDec16, childAccurateDates], 'all', 0.0, true, dec16Now);
  const agg7d = usageCore.aggregateUsageRollup([parentFallbackDec16, childAccurateDates], '7d', 0.0, true, dec16Now);
  const agg30d = usageCore.aggregateUsageRollup([parentFallbackDec16, childAccurateDates], '30d', 0.0, true, dec16Now);
  assert.equal(aggAll.tokens, 160);
  assert.equal(aggAll.calls, 3);
  assert.equal(agg30d.tokens, 160);
  assert.equal(agg30d.calls, 3);
  assert.equal(agg7d.tokens, 50, 'Stale Dec 16 fallback parent bucket must not inflate 7d total to 60');
  assert.equal(agg7d.calls, 1);
  const heatByDate = Object.fromEntries(aggAll.grid.cells.map((c) => [c.date, c.tokens]));
  assert.equal(heatByDate['2026-12-01'], 10);
  assert.equal(heatByDate['2026-12-02'], 100);
  assert.equal(heatByDate['2026-12-15'], 50);
  assert.equal(heatByDate['2026-12-16'], 0, 'Stale Dec 16 fallback bucket must not appear in heatmap');
});

test('Issue #45: quota snapshot hashing, unified expiry, delta calculation, and bounded storage hygiene', () => {
  const now = 1_796_200_000_000;
  const ttl = usageCore.QUOTA_SNAPSHOT_TTL_MS;
  assert.equal(ttl, 30 * 60 * 1000);
  assert.notEqual(ttl, usageCore.QUOTA_MANUAL_REFRESH_COOLDOWN_MS);

  // 1. Account key hashing is deterministic, opaque, case-normalized for emails, and contains zero plaintext PII
  const rawEmail = 'Alice.Secret@Example.COM';
  const kEmail1 = usageCore.resolveQuotaAccountKey({ userStatus: { email: rawEmail } });
  const kEmail2 = usageCore.resolveQuotaAccountKey({ email: '  alice.secret@example.com ' });
  assert.equal(kEmail1, kEmail2);
  assert.match(kEmail1, /^acct:[0-9a-f]{24}$/);
  assert.equal(kEmail1.toLowerCase().includes('alice'), false);
  assert.equal(kEmail1.toLowerCase().includes('example'), false);

  const kUserId = usageCore.resolveQuotaAccountKey({ userId: 'user-42', email: rawEmail });
  assert.match(kUserId, /^acct:[0-9a-f]{24}$/);
  assert.notEqual(kUserId, kEmail1);
  assert.equal(usageCore.resolveQuotaAccountKey({}), '');
  assert.equal(usageCore.resolveQuotaAccountKey(null), '');

  // 2. Unified expiry: TTL exceeded OR bucket resetTime passed invalidates identically for host queries & snapshots
  const reset5hSec = Math.floor((now + 10 * 60 * 1000) / 1000);
  const resetWeekSec = Math.floor((now + 3 * 86400 * 1000) / 1000);
  const dualRaw = {
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { bucketId: 'b5h', window: '5h', remainingPct: 60, resetTime: { seconds: reset5hSec } },
        { bucketId: 'bw', window: 'weekly', remainingPct: 85, resetTime: { seconds: resetWeekSec } },
      ],
    }],
  };

  // Fresh at now + 5m: both windows survive
  const hostFresh = usageCore.extractHostQuotaCache(
    { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now, data: dualRaw } } } },
    { nowMs: now + 5 * 60 * 1000 },
  );
  assert.equal(hostFresh.source, 'modelQuotaApi');
  assert.deepEqual(hostFresh.dualPools, ['Gemini']);

  // At now + 10m (5h resetTime reached): 5h window is pruned from host query; weekly remains
  const hostAfter5hReset = usageCore.extractHostQuotaCache(
    { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now, data: dualRaw } } } },
    { nowMs: now + 10 * 60 * 1000 },
  );
  assert.equal(hostAfter5hReset.source, 'modelQuotaApi');
  assert.equal(hostAfter5hReset.prunedWindows, 1);
  assert.deepEqual(hostAfter5hReset.dualPools, []);
  assert.equal(hostAfter5hReset.raw.groups[0].buckets.length, 1);
  assert.equal(hostAfter5hReset.raw.groups[0].buckets[0].window, 'weekly');

  // At now + 30m (TTL reached): host query expires completely and falls back to userStatus / none
  const hostAfterTtl = usageCore.extractHostQuotaCache(
    {
      modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now, data: dualRaw } } },
      userStatus: { cascadeModelConfigData: { clientModelConfigs: [{ label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.7 } }] } },
    },
    { nowMs: now + ttl },
  );
  assert.equal(hostAfterTtl.source, 'userStatus');
  assert.equal(hostAfterTtl.raw, null);

  // 3. Delta computation on newer refresh of same account & pool/window
  const snap1 = usageCore.sanitizeQuotaSnapshotFromRaw(dualRaw, {
    fetchedAt: now,
    origin: 'native',
    accountKey: kEmail1,
    nowMs: now,
  });
  assert.ok(snap1);
  assert.equal(snap1.groups[0].buckets[0].deltaPct, undefined);

  const dualRaw2 = {
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { bucketId: 'b5h', window: '5h', remainingPct: 55, resetTime: { seconds: reset5hSec } },
        { bucketId: 'bw', window: 'weekly', remainingPct: 100, resetTime: { seconds: resetWeekSec } },
      ],
    }],
  };
  const snap2 = usageCore.sanitizeQuotaSnapshotFromRaw(dualRaw2, {
    fetchedAt: now + 60_000,
    origin: 'manual',
    accountKey: kEmail1,
    prevSnapshot: snap1,
    nowMs: now + 60_000,
  });
  assert.equal(snap2.groups[0].buckets[0].deltaPct, -5);
  assert.equal(snap2.groups[0].buckets[1].deltaPct, 15);
  assert.equal(usageCore.fmtQuotaDelta(-5), '-5%');
  assert.equal(usageCore.fmtQuotaDelta(100), '+100%');
  assert.equal(usageCore.fmtQuotaDelta(0.04), '');

  // 4. Local persistence: zero PII stored, corrupted JSON ignored cleanly, bounded to MAX_ACCOUNTS, expired pruned
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  assert.equal(usageCore.savePersistedQuotaSnapshot(storage, kEmail1, snap2, now + 60_000), true);
  const rawStored = storage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY);
  assert.ok(rawStored);
  assert.equal(rawStored.toLowerCase().includes('alice'), false, 'must never persist plaintext email');
  assert.equal(rawStored.toLowerCase().includes('example.com'), false, 'must never persist email domain');

  // Unidentified account key cannot persist
  assert.equal(usageCore.savePersistedQuotaSnapshot(storage, '', snap2, now + 60_000), false);
  assert.equal(usageCore.savePersistedQuotaSnapshot(storage, rawEmail, snap2, now + 60_000), false);

  // Restore valid snapshot before expiry
  const restored = usageCore.loadPersistedQuotaSnapshot(storage, kEmail1, now + 120_000);
  assert.ok(restored);
  assert.equal(restored.groups[0].buckets[0].remainingPct, 55);
  assert.equal(restored.groups[0].buckets[0].deltaPct, -5);
  assert.equal(restored.groups[0].buckets[1].deltaPct, 15);

  // Single-window expiry retains the still-valid weekly window uniformly across host, memory, and persisted paths
  const afterResetLoad = usageCore.loadPersistedQuotaSnapshot(storage, kEmail1, now + 10 * 60 * 1000);
  assert.ok(afterResetLoad);
  assert.deepEqual(afterResetLoad.dualPools, []);
  assert.equal(afterResetLoad.groups[0].buckets.length, 1);
  assert.equal(afterResetLoad.groups[0].buckets[0].window, 'weekly');
  assert.equal(afterResetLoad.groups[0].buckets[0].remainingPct, 100);
  // Once TTL (30m) elapses, persisted snapshot expires completely
  assert.equal(usageCore.loadPersistedQuotaSnapshot(storage, kEmail1, now + 60_000 + ttl), null);

  // Bounded max accounts
  for (let i = 0; i < 12; i += 1) {
    const ak = usageCore.hashQuotaPrincipal(`id:user-${i}`);
    const s = usageCore.sanitizeQuotaSnapshotFromRaw(dualRaw, {
      fetchedAt: now + i * 1000,
      origin: 'native',
      accountKey: ak,
      nowMs: now + i * 1000,
    });
    usageCore.savePersistedQuotaSnapshot(storage, ak, s, now + i * 1000);
  }
  const parsedMulti = JSON.parse(storage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY));
  assert.equal(Object.keys(parsedMulti.accounts).length, usageCore.QUOTA_SNAPSHOT_MAX_ACCOUNTS);
  assert.ok(parsedMulti.accounts[usageCore.hashQuotaPrincipal('id:user-11')]);
  assert.equal(parsedMulti.accounts[usageCore.hashQuotaPrincipal('id:user-0')], undefined);

  // Corrupted storage JSON falls back gracefully without throwing
  storage.setItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY, '{corrupted-json');
  assert.equal(usageCore.loadPersistedQuotaSnapshot(storage, kEmail1, now), null);
  assert.equal(storage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY), null);

  // Age formatter across all 5 languages
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    assert.ok(usageCore.fmtQuotaAge(now, now + 10_000, lang));
    assert.ok(usageCore.fmtQuotaAge(now, now + 180_000, lang));
  }
  assert.equal(usageCore.fmtQuotaAge(now, now + 10_000, 'en'), 'just now');
  assert.equal(usageCore.fmtQuotaAge(now, now + 120_000, 'en'), '2m ago');
  assert.equal(usageCore.fmtQuotaAge(now, now + 10_000, 'zh-CN'), '刚刚');
  assert.equal(usageCore.fmtQuotaAge(now, now + 120_000, 'zh-CN'), '2分钟前');
});

test('Issue #45 regression: timestamp boundaries, already-past resetTime, single-window symmetry, PII stripping, hostile JSON isolation, duplicate pools, and cross-reset delta omission', () => {
  const now = 1_900_000_000_000;
  const ttl = usageCore.QUOTA_SNAPSHOT_TTL_MS;
  const skew = usageCore.QUOTA_SNAPSHOT_MAX_FUTURE_SKEW_MS;
  const acctA = usageCore.hashQuotaPrincipal('id:acct-a');
  const acctB = usageCore.hashQuotaPrincipal('id:acct-b');

  // 1. Unified timestamp validation edge cases (missing, 0, stale >=30m, +60s valid, +61s/+24h rejected)
  assert.equal(usageCore.isValidQuotaTimestamp(undefined, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(null, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(0, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(-100, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp('1900000000000', now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp({ toString: 0 }, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(now - ttl, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(now - ttl + 1, now, ttl), true);
  assert.equal(usageCore.isValidQuotaTimestamp(now + skew, now, ttl), true);
  assert.equal(usageCore.isValidQuotaTimestamp(now + skew + 1, now, ttl), false);
  assert.equal(usageCore.isValidQuotaTimestamp(now + 24 * 3600 * 1000, now, ttl), false);

  const simpleRaw = { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 70 }] }] };
  for (const badTs of [undefined, 0, now - ttl, now + skew + 1, now + 24 * 3600 * 1000]) {
    const hit = usageCore.extractHostQuotaCache(
      { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: badTs, data: simpleRaw } } } },
      { nowMs: now },
    );
    assert.equal(hit.source, 'none', `host cache must reject timestamp ${String(badTs)}`);
    assert.equal(usageCore.sanitizeQuotaSnapshotFromRaw(simpleRaw, { fetchedAt: badTs, accountKey: acctA, nowMs: now }), null);
  }
  // Exact +60s future skew boundary is accepted uniformly
  const atSkewHost = usageCore.extractHostQuotaCache(
    { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now + skew, data: simpleRaw } } } },
    { nowMs: now },
  );
  assert.equal(atSkewHost.source, 'modelQuotaApi');
  const atSkewSnap = usageCore.sanitizeQuotaSnapshotFromRaw(simpleRaw, { fetchedAt: now + skew, accountKey: acctA, nowMs: now });
  assert.ok(atSkewSnap);

  // 2. Already-past resetTime (resetTime < fetchedAt < now) is treated as expired uniformly across all paths
  const pastResetSec = Math.floor((now - 120_000) / 1000);
  const futureResetSec = Math.floor((now + 3600_000) / 1000);
  const pastResetRaw = {
    groups: [{
      displayName: 'Gemini',
      buckets: [
        { window: '5h', remainingPct: 10, resetTime: { seconds: pastResetSec } },
        { window: 'weekly', remainingPct: 80, resetTime: { seconds: futureResetSec } },
      ],
    }],
  };
  assert.equal(usageCore.isQuotaBucketExpired(pastResetRaw.groups[0].buckets[0], now - 10_000, now, ttl), true);
  const hostPastReset = usageCore.extractHostQuotaCache(
    { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now - 10_000, data: pastResetRaw } } } },
    { nowMs: now },
  );
  assert.equal(hostPastReset.source, 'modelQuotaApi');
  assert.equal(hostPastReset.prunedWindows, 1);
  assert.equal(hostPastReset.raw.groups[0].buckets.length, 1);
  assert.equal(hostPastReset.raw.groups[0].buckets[0].window, 'weekly');

  // 3. Single-window expiry symmetry (both 5h-expired/weekly-valid AND weekly-expired/5h-valid)
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  for (const [expWin, keepWin, keepPct] of [['5h', 'weekly', 82], ['weekly', '5h', 44]]) {
    const rawSym = {
      groups: [{
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingPct: 44, resetTime: { seconds: Math.floor((now + (expWin === '5h' ? 60_000 : 3600_000)) / 1000) } },
          { window: 'weekly', remainingPct: 82, resetTime: { seconds: Math.floor((now + (expWin === 'weekly' ? 60_000 : 3600_000)) / 1000) } },
        ],
      }],
    };
    const snapSym = usageCore.sanitizeQuotaSnapshotFromRaw(rawSym, { fetchedAt: now, accountKey: acctA, nowMs: now });
    usageCore.savePersistedQuotaSnapshot(storage, acctA, snapSym, now);
    const tCheck = now + 60_000;
    const hRes = usageCore.extractHostQuotaCache(
      { modelQuotaApi: { queries: { all: { status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: now, data: rawSym } } } },
      { nowMs: tCheck },
    );
    const mRes = usageCore.pruneExpiredQuotaData(snapSym.raw, snapSym.fetchedAt, tCheck, ttl);
    const pRes = usageCore.loadPersistedQuotaSnapshot(storage, acctA, tCheck, ttl);
    assert.equal(hRes.raw.groups[0].buckets.length, 1);
    assert.equal(mRes.groups[0].buckets.length, 1);
    assert.equal(pRes.groups[0].buckets.length, 1);
    assert.equal(hRes.raw.groups[0].buckets[0].window, keepWin);
    assert.equal(mRes.groups[0].buckets[0].window, keepWin);
    assert.equal(pRes.groups[0].buckets[0].window, keepWin);
    assert.equal(pRes.groups[0].buckets[0].remainingPct, keepPct);
  }

  // 4. Privacy regression: zero plaintext PII persisted from group.displayName/name or bucket.bucketId/displayName/window
  const piiRaw = {
    groups: [{
      displayName: 'Team a@example.com user_secret_123',
      name: 'org-a@example.com-user_secret_123',
      buckets: [{
        bucketId: 'bucket-a@example.com-user_secret_123',
        displayName: 'Quota for a@example.com (user_secret_123)',
        window: 'a@example.com:user_secret_123',
        remainingPct: 63,
        resetTime: { seconds: futureResetSec },
      }],
    }],
  };
  const piiSnap = usageCore.sanitizeQuotaSnapshotFromRaw(piiRaw, { fetchedAt: now, accountKey: acctA, nowMs: now });
  assert.ok(piiSnap);
  assert.equal(piiSnap.groups[0].buckets[0].window, 'other');
  assert.equal(piiSnap.groups[0].buckets[0].bucketId, undefined);
  assert.equal(piiSnap.groups[0].buckets[0].displayName, undefined);
  usageCore.savePersistedQuotaSnapshot(storage, acctA, piiSnap, now);
  const serialized = storage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY);
  assert.ok(serialized);
  assert.equal(serialized.includes('a@example.com'), false);
  assert.equal(serialized.includes('user_secret_123'), false);
  assert.equal(serialized.includes('displayName'), false);
  assert.equal(serialized.includes('bucketId'), false);
  const restoredPii = usageCore.loadPersistedQuotaSnapshot(storage, acctA, now + 1000);
  assert.ok(restoredPii);
  assert.equal(restoredPii.groups[0].displayName, 'Pool #1');
  assert.equal(restoredPii.groups[0].buckets[0].window, 'other');
  assert.equal(restoredPii.groups[0].buckets[0].remainingPct, 63);

  // 5. Hostile JSON schema validation & per-account error isolation (never throws TypeError)
  const validSnapB = usageCore.sanitizeQuotaSnapshotFromRaw(simpleRaw, { fetchedAt: now, accountKey: acctB, nowMs: now });
  usageCore.savePersistedQuotaSnapshot(storage, acctB, validSnapB, now);
  const validStoredB = JSON.parse(storage.getItem(usageCore.QUOTA_SNAPSHOT_STORAGE_KEY)).accounts[acctB];
  const hostileEnvelope = JSON.stringify({
    version: 1,
    accounts: {
      [acctA]: {
        fetchedAt: { toString: 0 },
        origin: 'native',
        groups: [{ poolKey: 'pool:gemini:0123456789abcdef', buckets: [{ window: '5h', remainingFraction: 0.5, resetTime: { toString: 0 } }] }],
      },
      [usageCore.hashQuotaPrincipal('id:bad-range')]: {
        fetchedAt: now,
        origin: 'native',
        groups: [{ poolKey: 'pool:gemini:0123456789abcdef', buckets: [{ window: '5h', remainingFraction: 1.5, deltaPct: 250 }] }],
      },
      [usageCore.hashQuotaPrincipal('id:bad-reset')]: {
        fetchedAt: now,
        origin: 'native',
        groups: [{ poolKey: 'pool:gemini:0123456789abcdef', buckets: [{ window: '5h', remainingFraction: 0.5, resetTime: { toString: 0 } }] }],
      },
      [acctB]: validStoredB,
    },
  });
  const parsedHostile = usageCore.parseQuotaSnapshotEnvelope(hostileEnvelope, now + 1000, ttl);
  assert.equal(parsedHostile.hadInvalidOrExpired, true);
  assert.equal(parsedHostile.accounts[acctA], undefined);
  assert.ok(parsedHostile.accounts[acctB], 'valid account B must survive corrupt account A');
  assert.equal(parsedHostile.accounts[acctB].groups[0].buckets[0].remainingPct, 70);

  // 6. Duplicate pool names omit ambiguous deltaPct, and cross-reset-cycle refresh omits deltaPct
  const dupRaw1 = {
    groups: [
      { displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 80, resetTime: { seconds: futureResetSec } }] },
      { displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 40, resetTime: { seconds: futureResetSec } }] },
    ],
  };
  const dupRaw2 = {
    groups: [
      { displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 70, resetTime: { seconds: futureResetSec } }] },
      { displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 30, resetTime: { seconds: futureResetSec } }] },
    ],
  };
  const dupSnap1 = usageCore.sanitizeQuotaSnapshotFromRaw(dupRaw1, { fetchedAt: now, accountKey: acctA, nowMs: now });
  const dupSnap2 = usageCore.sanitizeQuotaSnapshotFromRaw(dupRaw2, { fetchedAt: now + 30_000, accountKey: acctA, prevSnapshot: dupSnap1, nowMs: now + 30_000 });
  assert.equal(dupSnap2.groups[0].buckets[0].deltaPct, undefined);
  assert.equal(dupSnap2.groups[1].buckets[0].deltaPct, undefined);

  const cycle1 = usageCore.sanitizeQuotaSnapshotFromRaw(
    { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 20, resetTime: { seconds: futureResetSec } }] }] },
    { fetchedAt: now, accountKey: acctA, nowMs: now },
  );
  const cycle2 = usageCore.sanitizeQuotaSnapshotFromRaw(
    { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 100, resetTime: { seconds: futureResetSec + 5 * 3600 } }] }] },
    { fetchedAt: now + 60_000, accountKey: acctA, prevSnapshot: cycle1, nowMs: now + 60_000 },
  );
  assert.equal(cycle2.groups[0].buckets[0].deltaPct, undefined, 'cross-reset-cycle refresh must omit deltaPct');

  // 7. P1-2 & P1-3 mergeQuotaSnapshots regressions:
  //    (a) Same top-level fetchedAt preserves surviving merged sibling windows & deltaPct (restart + host holds T1 partial)
  const t0 = now;
  const t1 = now + 60_000;
  const snapT0 = usageCore.sanitizeQuotaSnapshotFromRaw(
    {
      groups: [{
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingPct: 20, resetTime: { seconds: futureResetSec } },
          { window: 'weekly', remainingPct: 80, resetTime: { seconds: futureResetSec + 86400 } },
        ],
      }],
    },
    { fetchedAt: t0, origin: 'native', accountKey: acctA, nowMs: t0 },
  );
  const partialT1 = usageCore.sanitizeQuotaSnapshotFromRaw(
    { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 50, resetTime: { seconds: futureResetSec } }] }] },
    { fetchedAt: t1, origin: 'native', accountKey: acctA, prevSnapshot: snapT0, nowMs: t1 },
  );
  const mergedT1 = usageCore.mergeQuotaSnapshots(snapT0, partialT1, t1);
  assert.equal(mergedT1.groups[0].buckets.length, 2);
  assert.equal(mergedT1.groups[0].buckets.find((b) => b.window === '5h').remainingPct, 50);
  assert.equal(mergedT1.groups[0].buckets.find((b) => b.window === '5h').deltaPct, 30);
  assert.equal(mergedT1.groups[0].buckets.find((b) => b.window === 'weekly').remainingPct, 80);

  // Re-merging same T1 partial host payload into restored mergedT1 MUST keep both 5h 50% (+30) AND weekly 80%
  const hostSameT1 = usageCore.sanitizeQuotaSnapshotFromRaw(
    { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 50, resetTime: { seconds: futureResetSec } }] }] },
    { fetchedAt: t1, origin: 'native', accountKey: acctA, prevSnapshot: mergedT1, nowMs: t1 + 5000 },
  );
  const afterRestartMerge = usageCore.mergeQuotaSnapshots(mergedT1, hostSameT1, t1 + 5000);
  assert.equal(afterRestartMerge.groups[0].buckets.length, 2);
  assert.equal(afterRestartMerge.groups[0].buckets.find((b) => b.window === '5h').remainingPct, 50);
  assert.equal(afterRestartMerge.groups[0].buckets.find((b) => b.window === '5h').deltaPct, 30);
  assert.equal(afterRestartMerge.groups[0].buckets.find((b) => b.window === 'weekly').remainingPct, 80);

  //    (b) When all incoming buckets of a pool are pruned as expired, mergeQuotaSnapshots must NOT resurrect them
  const expiredGeminiWithClaudeRaw = {
    groups: [
      {
        displayName: 'Gemini',
        buckets: [{ window: '5h', remainingPct: 15, resetTime: { seconds: pastResetSec } }],
      },
      {
        displayName: 'Claude',
        buckets: [
          { window: '5h', remainingPct: 25, resetTime: { seconds: futureResetSec } },
          { window: 'weekly', remainingPct: 35, resetTime: { seconds: futureResetSec + 86400 } },
        ],
      },
    ],
  };
  const incomingExp = usageCore.sanitizeQuotaSnapshotFromRaw(expiredGeminiWithClaudeRaw, {
    fetchedAt: t1,
    origin: 'native',
    accountKey: acctA,
    prevSnapshot: snapT0,
    nowMs: t1,
  });
  const mergedExp = usageCore.mergeQuotaSnapshots(snapT0, incomingExp, t1);
  const gemGroup = mergedExp.groups.find((g) => g.displayName === 'Gemini');
  const claudeGroup = mergedExp.groups.find((g) => g.displayName === 'Claude');
  assert.ok(gemGroup, 'Gemini pool keeps its surviving weekly window');
  assert.deepEqual(gemGroup.buckets.map((b) => [b.window, b.remainingPct]), [['weekly', 80]]);
  assert.ok(claudeGroup);
  assert.deepEqual(claudeGroup.buckets.map((b) => [b.window, b.remainingPct]), [['5h', 25], ['weekly', 35]]);

  //    (c) extractHostQuotaCache applies fresher all-expired query against an older still-valid concurrent query
  const multiQueryHit = usageCore.extractHostQuotaCache(
    {
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: t1,
            data: { groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remainingPct: 15, resetTime: { seconds: pastResetSec } }] }] },
          },
          'getModelQuota({})': {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: t0,
            data: {
              groups: [{
                displayName: 'Gemini',
                buckets: [
                  { window: '5h', remainingPct: 20, resetTime: { seconds: futureResetSec } },
                  { window: 'weekly', remainingPct: 80, resetTime: { seconds: futureResetSec + 86400 } },
                ],
              }],
            },
          },
        },
      },
    },
    { nowMs: t1 },
  );
  assert.equal(multiQueryHit.source, 'modelQuotaApi');
  assert.deepEqual(multiQueryHit.raw.groups[0].buckets.map((b) => b.window), ['weekly']);
  assert.equal(multiQueryHit.raw.groups[0].buckets[0].remainingPct, 80);
});
