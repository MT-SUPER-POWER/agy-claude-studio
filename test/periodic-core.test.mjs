import cdp from '../src/cdp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const periodicCore = require('../src/periodic-core.js');

const SAMPLE_OPTIONS = [
  { label: 'Gemini 4 Neon (High)', value: 1532, disabled: false, tagTitle: 'New', tagDescription: 'For most deep reasoning and complex problems', modelId: 'gemini-4-neon-high' },
  { label: 'Gemini 4 Neon (XHigh)', value: 1535, disabled: false, tagTitle: 'New', tagDescription: 'For most deep reasoning and complex problems', modelId: 'gemini-4-neon-xhigh' },
  { label: 'Gemini 4 Neon (Medium)', value: 1533, disabled: false, tagTitle: 'New', tagDescription: 'For most deep reasoning and complex problems', modelId: 'gemini-4-neon-medium' },
  { label: 'Gemini 4 Neon (Low)', value: 1534, disabled: false, tagTitle: 'New', tagDescription: 'For most deep reasoning and complex problems', modelId: 'gemini-4-neon-low' },
  { label: 'Gemini 4 Argon (Medium)', value: 1418, disabled: false, tagTitle: 'New', tagDescription: 'The original Gemini 4 model for advanced workflows', modelId: 'gemini-4-argon-medium' },
  { label: 'Gemini 4 Argon (High)', value: 1417, disabled: false, tagTitle: 'New', tagDescription: 'The original Gemini 4 model for advanced workflows', modelId: 'gemini-4-argon-high' },
  { label: 'Gemini 4 Argon (Low)', value: 1419, disabled: false, tagTitle: 'New', tagDescription: 'The original Gemini 4 model for advanced workflows', modelId: 'gemini-4-argon-low' },
  { label: 'Gemini 4 Hydrogen (High)', value: 1525, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency in execution tasks', modelId: 'gemini-4-hydrogen-high' },
  { label: 'Gemini 4 Hydrogen (XHigh)', value: 1528, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency in execution tasks', modelId: 'gemini-4-hydrogen-xhigh' },
  { label: 'Gemini 4 Hydrogen (Medium)', value: 1526, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency in execution tasks', modelId: 'gemini-4-hydrogen-medium' },
  { label: 'Gemini 4 Hydrogen (Low)', value: 1527, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency in execution tasks', modelId: 'gemini-4-hydrogen-low' },
  { label: 'Orchestrator (Neon)', value: 1537, disabled: false, tagTitle: 'New', tagDescription: 'Neon that may offload routine steps to Hydrogen.', modelId: 'gemini-pro-orchestrator-neon' },
  { label: 'Orchestrator (Argon)', value: 1668, disabled: false, tagTitle: 'New', tagDescription: 'Argon that may offload routine steps to Hydrogen.', modelId: 'gemini-pro-orchestrator-g1-pro' },
  { label: 'Gemini 3.8 Flash (High)', value: 1318, disabled: false, tagTitle: '', tagDescription: '', modelId: 'gemini-3.8-flash-high' },
  { label: 'Claude Opus 5.5 (High)', value: 1402, disabled: false, tagTitle: 'New', tagDescription: '', modelId: 'claude-opus-5-5-high' },
  { label: 'Claude Sonnet 5.5 (Medium)', value: 1404, disabled: false, tagTitle: 'New', tagDescription: '', modelId: 'claude-sonnet-5-5-medium' },
  { label: 'GPT-OSS 120B (Medium)', value: 342, disabled: false, tagTitle: 'Notice', tagDescription: 'GPT-OSS notice', modelId: 'gpt-oss-120b-medium' },
];

test('PERIODIC_ELEMENTS matches 72-tile Periods 1-6 layout and key coordinates', () => {
  assert.equal(periodicCore.PERIODIC_ELEMENTS.length, 72);
  const bySym = new Map(periodicCore.PERIODIC_ELEMENTS.map((e) => [e.symbol, e]));
  assert.deepEqual({ row: bySym.get('H').row, col: bySym.get('H').col, num: bySym.get('H').num }, { row: 1, col: 1, num: 1 });
  assert.deepEqual({ row: bySym.get('C').row, col: bySym.get('C').col, num: bySym.get('C').num }, { row: 2, col: 14, num: 6 });
  assert.deepEqual({ row: bySym.get('Ne').row, col: bySym.get('Ne').col, num: bySym.get('Ne').num }, { row: 2, col: 18, num: 10 });
  assert.deepEqual({ row: bySym.get('Ar').row, col: bySym.get('Ar').col, num: bySym.get('Ar').num }, { row: 3, col: 18, num: 18 });
  assert.equal(bySym.get('57-71').isRange, true);
  assert.equal(bySym.get('57-71').row, 6);
  assert.equal(bySym.get('57-71').col, 3);
  const row6Faded = periodicCore.PERIODIC_ELEMENTS.filter((e) => e.row === 6 && e.faded);
  assert.equal(row6Faded.length, 18);
});

test('groupModelOptions maps Gemini 4 models accurately without colliding with Orchestrator', () => {
  const selected = SAMPLE_OPTIONS[7]; // Gemini 4 Hydrogen (High)
  const res = periodicCore.groupModelOptions(SAMPLE_OPTIONS, selected);

  assert.equal(res.releasedCount, 6); // H, He (preview), C (preview), Ne, Ar, Ti (preview)
  assert.equal(res.availableCount, 3); // H, Ne, Ar
  assert.ok(res.bySymbol.H);
  assert.ok(res.bySymbol.Ne);
  assert.ok(res.bySymbol.Ar);
  assert.equal(res.bySymbol.C, undefined);

  assert.equal(res.bySymbol.H.isSelected, true);
  assert.equal(res.bySymbol.H.selectedEffortId, 'high');
  assert.deepEqual(res.bySymbol.H.variants.map((v) => v.effortId), ['low', 'medium', 'high', 'xhigh']);

  const tileC = res.tiles.find((t) => t.symbol === 'C');
  assert.equal(tileC.isLaunched, true);
  assert.equal(tileC.isPreviewOnly, true);
  assert.equal(tileC.isAvailableInHost, false);
  assert.equal(tileC.isDisabledInHost, false);
  assert.equal(tileC.isSubscriptionLocked, true);
  assert.match(tileC.spec.context, /64K output/);
  assert.match(tileC.spec.pricing, /\$4\.00/);

  const tileNe = res.tiles.find((t) => t.symbol === 'Ne');
  assert.equal(tileNe.isHero, false);
  assert.equal(tileNe.theme, 'neon-subtle');
  assert.equal(tileNe.spec.paid, true);
  assert.equal(tileNe.isNew, true); // tagTitle === 'New' on SAMPLE_OPTIONS
  assert.equal(tileNe.isAvailableInHost, true);

  const tileHe = res.tiles.find((t) => t.symbol === 'He');
  assert.equal(tileHe.isHero, true);
  assert.equal(tileHe.isNew, true);
  assert.equal(tileHe.theme, 'rose');

  const orchNeon = res.families.find((f) => f.baseName === 'Orchestrator (Neon)');
  assert.equal(orchNeon.category, 'orchestrator');
  assert.equal(orchNeon.elementSymbol, '');
});

test('groupModelOptions automatically activates Carbon tile when Gemini 4 Carbon is added to options', () => {
  const withCarbon = [
    ...SAMPLE_OPTIONS,
    { label: 'Gemini 4 Carbon (High)', value: 1600, disabled: false, tagTitle: 'New', modelId: 'gemini-4-carbon-high' },
  ];
  const res = periodicCore.groupModelOptions(withCarbon, withCarbon[withCarbon.length - 1]);
  assert.equal(res.availableCount, 4);
  const tileC = res.tiles.find((t) => t.symbol === 'C');
  assert.equal(tileC.isAvailableInHost, true);
  assert.equal(tileC.isPreviewOnly, false);
  assert.equal(tileC.isSelected, true);
});

test('pickPreferredVariant preserves effort tier and falls back cleanly', () => {
  const res = periodicCore.groupModelOptions(SAMPLE_OPTIONS, SAMPLE_OPTIONS[7]);
  assert.equal(periodicCore.pickPreferredVariant(res.bySymbol.Ne, 'xhigh').effortId, 'xhigh');
  assert.equal(periodicCore.pickPreferredVariant(res.bySymbol.Ar, 'xhigh').effortId, 'high');
});

test('filterModelFamilies filters by tab category and search query', () => {
  const res = periodicCore.groupModelOptions(SAMPLE_OPTIONS, SAMPLE_OPTIONS[7]);
  assert.equal(periodicCore.filterModelFamilies(res.families, 'claude', '').length, 2);
  assert.equal(periodicCore.filterModelFamilies(res.families, 'orchestrator', '').length, 2);
  assert.equal(periodicCore.filterModelFamilies(res.families, 'gemini', '').length, 4);
  const searchNe = periodicCore.filterModelFamilies(res.families, 'all', 'neon');
  assert.deepEqual(searchNe.map((f) => f.baseName), ['Gemini 4 Neon', 'Orchestrator (Neon)']);
});

test('groupModelOptions marks disabled host Gemini 4 models as subscription-locked without exposing in families', () => {
  const withDisabled = [
    ...SAMPLE_OPTIONS,
    { label: 'Gemini 4 Carbon (High)', value: 1601, disabled: true, tagTitle: 'Pro+', tagDescription: 'Locked in Pro plan', modelId: 'gemini-4-carbon-high' },
    { label: 'Gemini 4 Helium (High)', value: 1602, disabled: true, tagTitle: 'Ultra', tagDescription: 'Disabled preview', modelId: 'gemini-4-helium-high' },
  ];
  const res = periodicCore.groupModelOptions(withDisabled, SAMPLE_OPTIONS[7]);

  assert.equal(res.availableCount, 3);
  assert.equal(res.releasedCount, 6); // H, He (disabled), C (spec+disabled), Ne, Ar, Ti (preview)
  assert.equal(res.families.some((f) => f.elementSymbol === 'C' || f.elementSymbol === 'He'), false);

  for (const sym of ['C', 'He']) {
    const tile = res.tiles.find((t) => t.symbol === sym);
    assert.equal(tile.isDisabledInHost, true);
    assert.equal(tile.isSubscriptionLocked, true);
    assert.equal(tile.isLaunched, true);
    assert.equal(tile.isAvailableInHost, false);
    assert.equal(tile.isPreviewOnly, true);
  }
});

test('buildPeriodicSyncPrompt generates self-contained AI Studio sync prompts for zh-CN, zh-TW, yue, and en', () => {
  assert.ok(cdp.STYLE_PARTS.includes('styles/periodic-selector.css'), 'STYLE_PARTS must include styles/periodic-selector.css');
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en']) {
    const prompt = periodicCore.buildPeriodicSyncPrompt(lang);
    const lines = prompt.split('\n');
    const step3 = lines.find((line) => line.startsWith('3.')) || '';
    const step4 = lines.find((line) => line.startsWith('4.')) || '';
    assert.ok(prompt.includes('aistudio.google.com'), `${lang} includes aistudio.google.com`);
    assert.ok(prompt.includes('H, He, C, Ne, Ar, Ti'), `${lang} includes known symbols`);
    assert.ok(prompt.includes('agy-claude-studio'), `${lang} references repo`);
    assert.ok(step3.includes('src/periodic-core.js'), `${lang} step 3 includes src/periodic-core.js`);
    assert.ok(step3.includes('src/styles/periodic-selector.css'), `${lang} step 3 includes src/styles/periodic-selector.css`);
    assert.ok(step3.includes('npm test'), `${lang} step 3 includes npm test`);
    assert.ok(step3.includes('~/.gemini/config/plugins/agy-claude-studio/'), `${lang} step 3 includes plugin deploy dir`);
    assert.ok(step4.includes('src/periodic-core.js'), `${lang} step 4 includes src/periodic-core.js`);
    assert.ok(step4.includes('src/styles/periodic-selector.css'), `${lang} step 4 includes src/styles/periodic-selector.css`);
    assert.equal(/\bstyle\.css\b/.test(prompt), false, `${lang} must not point to root style.css`);
    assert.equal(/[A-Za-z]:\\/.test(prompt), false, `${lang} contains no hardcoded drive path`);
  }
});

test('Orchestrator helpers map Gemini 4 elements and toggle cleanly between standard and Orchestrator modes', () => {
  const options = [
    { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 },
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1427 },
    { label: 'Gemini 4 Argon (Medium)', modelId: 'gemini-4-argon-medium', value: 1418 },
    { label: 'Gemini 4 Hydrogen (High)', modelId: 'gemini-4-hydrogen-high', value: 1525 },
    { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 },
    { label: 'Orchestrator (Carbon)', modelId: 'gemini-pro-orchestrator', value: 1667 },
    { label: 'Orchestrator (Argon)', modelId: 'gemini-pro-orchestrator-argon', value: 1681 },
  ];

  // Toggle ON from Gemini 4 Neon (High) -> Orchestrator (Neon)
  const onRes = periodicCore.computeOrchestratorToggleTarget(options, options[1], 'high');
  assert.equal(onRes.available, true);
  assert.equal(onRes.nextOrchestrator, true);
  assert.equal(onRes.targetOption.modelId, 'gemini-pro-orchestrator-neon');

  // Toggle OFF from Orchestrator (Neon) with preferredEffortId='high' -> Gemini 4 Neon (High)
  const offRes = periodicCore.computeOrchestratorToggleTarget(options, options[5], 'high');
  assert.equal(offRes.available, true);
  assert.equal(offRes.nextOrchestrator, false);
  assert.equal(offRes.targetOption.modelId, 'gemini-4-neon-high');

  // Toggle ON from Hydrogen (no Orchestrator (Hydrogen)) -> falls back to default Orchestrator (Neon)
  const fallbackRes = periodicCore.computeOrchestratorToggleTarget(options, options[4], 'high');
  assert.equal(fallbackRes.nextOrchestrator, true);
  assert.equal(fallbackRes.targetOption.modelId, 'gemini-pro-orchestrator-neon');

  // groupModelOptions attaches orchestratorOption and marks tile selected when Orchestrator (Carbon) is active
  const grouped = periodicCore.groupModelOptions(options, options[6]);
  const cTile = grouped.tiles.find((t) => t.symbol === 'C');
  const neTile = grouped.tiles.find((t) => t.symbol === 'Ne');
  const hTile = grouped.tiles.find((t) => t.symbol === 'H');
  assert.equal(cTile.orchestratorOption.modelId, 'gemini-pro-orchestrator');
  assert.equal(cTile.isOrchestratorSelected, true);
  assert.equal(cTile.isSelected, true);
  assert.equal(neTile.orchestratorOption.modelId, 'gemini-pro-orchestrator-neon');
  assert.equal(neTile.isOrchestratorSelected, false);
  assert.equal(hTile.orchestratorOption, null);

  // Orchestrator planner helpers preserve model + effort tier when toggling ON and carry effort changes back OFF
  const planners = [
    { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 },
    { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 },
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 },
    { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1427 },
  ];
  const defaultPlanner = planners[3]; // Neon XHigh
  assert.equal(
    periodicCore.resolveOrchestratorPlanner(planners, { model: 0 }, defaultPlanner).value,
    1535
  );
  assert.equal(
    periodicCore.resolveOrchestratorPlanner(planners, { model: 1532 }, defaultPlanner).value,
    1532
  );
  // Toggling ON from Neon High matches Neon High planner (1532) instead of jumping to XHigh (1535)
  assert.equal(
    periodicCore.findMatchingOrchestratorPlanner(planners, options[1], 'high').value,
    1532
  );
  // Toggling OFF after dragging Orchestrator effort to Low returns Gemini 4 Neon (Low)
  const offWithPlanner = periodicCore.computeOrchestratorToggleTarget(
    options,
    options[5],
    'high',
    null,
    planners[0]
  );
  assert.equal(offWithPlanner.targetOption.value, 1534);
});

test('v2.37.0 plan-locked upgrade group models from modelSorts/groups/clientModelConfigs stay non-selectable and surface lock metadata', () => {
  // Real Antigravity v2.37.0 shape:
  // - mp.modelOptions is filtered by lwa() -> only disabled:false options
  // - mp.modelSorts / mp.groups (mwa) & userStatus.cascadeModelConfigData.clientModelConfigs keep disabled:true plan-locked options
  const enabledOptions = [
    { label: 'Gemini 4 Hydrogen (High)', value: 1525, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency', modelId: 'gemini-4-hydrogen-high' },
    { label: 'Gemini 4 Hydrogen (Low)', value: 1527, disabled: false, tagTitle: 'New', tagDescription: 'For speed and efficiency', modelId: 'gemini-4-hydrogen-low' },
    { label: 'Claude Sonnet 5.5 (Medium)', value: 1404, disabled: false, tagTitle: 'New', tagDescription: '', modelId: 'claude-sonnet-5-5-medium' },
    // Upsell-marked model mixed into modelOptions must stay non-selectable and surface in lockedFamilies
    { label: 'Gemini 4 Lithium (High)', value: 0, kind: 'upsell', tagTitle: 'AI Ultra', tagDescription: 'Available on AI Ultra', modelId: 'gemini-4-lithium-high' },
    // Ordinary non-upsell disabled item without tagTitle must stay non-selectable and NOT be mislabeled as plan-locked
    { label: 'Internal Deprecated Model', value: 8888, disabled: true, tagTitle: '', tagDescription: '', modelId: 'internal-deprecated' },
  ];
  const lockedNeon = {
    label: 'Gemini 4 Neon (High)',
    value: 1532,
    disabled: true,
    tagTitle: 'AI Pro',
    tagDescription: 'Available on AI Pro',
    modelId: 'gemini-4-neon-high',
  };
  const lockedArgon = {
    label: 'Gemini 4 Argon (High)',
    value: 1417,
    disabled: true,
    tagTitle: 'AI Pro',
    tagDescription: 'Available on AI Pro',
    modelId: 'gemini-4-argon-high',
  };
  const lockedOpus = {
    label: 'Claude Opus 5.5 (High)',
    value: 1402,
    disabled: true,
    tagTitle: 'AI Ultra',
    tagDescription: 'Available on AI Ultra',
    modelId: 'claude-opus-5-5-high',
  };
  // Group-level upgrade marker item (no tagTitle on item, marked at group level)
  const groupLockedBeryllium = {
    label: 'Gemini 4 Beryllium (High)',
    value: 1610,
    disabled: true,
    tagTitle: '',
    tagDescription: 'Upgrade to AI Ultra',
    modelId: 'gemini-4-beryllium-high',
  };
  // Aliased label sharing stable modelId with already-available Gemini 4 Hydrogen (High)
  const aliasedHydrogen = {
    label: 'Hydrogen Legacy Alias (High)',
    value: 1525,
    disabled: true,
    tagTitle: 'AI Pro',
    tagDescription: 'Available on AI Pro',
    modelId: 'gemini-4-hydrogen-high',
  };
  const disabledCustom = { label: 'My Local Custom', value: 9999, disabled: true, isCustom: true, tagTitle: 'Custom', modelId: 'custom-1' };
  const disabledOrch = { label: 'Orchestrator (Neon)', value: 1537, disabled: true, tagTitle: 'AI Pro', modelId: 'gemini-pro-orchestrator-neon' };

  const fiberProps = {
    modelOptions: enabledOptions,
    selectedModel: enabledOptions[0],
    groups: [
      {
        groupName: 'Recommended',
        options: [enabledOptions[0], lockedNeon, lockedArgon, lockedOpus, aliasedHydrogen, disabledCustom, disabledOrch],
      },
      {
        groupName: 'Upgrade for access',
        isUpgrade: true,
        options: [groupLockedBeryllium],
      },
    ],
    modelSorts: [
      {
        name: 'Recommended',
        groups: [{ groupName: '', options: [enabledOptions[0], lockedNeon, lockedArgon, lockedOpus] }],
      },
    ],
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [enabledOptions[0], lockedNeon, lockedArgon, lockedOpus],
      },
      userTier: {
        id: 'free-tier',
        name: 'Antigravity Starter Quota',
        upgradeSubscriptionUri: 'https://antigravity.google/g1-upgrade',
      },
    },
  };

  const collected = periodicCore.collectPlanLockedOptions(fiberProps);
  assert.deepEqual(
    collected.map((o) => o.modelId),
    ['gemini-4-neon-high', 'gemini-4-argon-high', 'claude-opus-5-5-high', 'gemini-4-beryllium-high', 'gemini-4-lithium-high'],
    'collectPlanLockedOptions must include tagTitle/upsell/upgrade-group items, deduplicate by modelId against available options, and exclude custom, orchestrator, and ordinary disabled items'
  );

  const grouped = periodicCore.groupModelOptions(fiberProps.modelOptions, fiberProps.selectedModel, collected);
  // Selectable families contain ONLY enabled non-upgrade models
  assert.deepEqual(
    grouped.families.map((f) => f.baseName),
    ['Gemini 4 Hydrogen', 'Claude Sonnet 5.5']
  );
  // Locked families expose plan-locked & upsell models separately with variants: [] and exclude ordinary disabled / aliased available modelId
  assert.deepEqual(
    grouped.lockedFamilies.map((f) => [f.baseName, f.tagTitle, f.isPlanLocked, f.variants.length]),
    [
      ['Gemini 4 Lithium', 'AI Ultra', true, 0],
      ['Gemini 4 Neon', 'AI Pro', true, 0],
      ['Gemini 4 Argon', 'AI Pro', true, 0],
      ['Claude Opus 5.5', 'AI Ultra', true, 0],
      ['Gemini 4 Beryllium', '', true, 0],
    ]
  );
  assert.equal(
    grouped.lockedFamilies.some((f) => f.baseName === 'Internal Deprecated Model' || f.baseName === 'Hydrogen Legacy Alias'),
    false,
    'Ordinary non-upsell disabled models and aliased available modelIds must not appear in lockedFamilies'
  );
  for (const lf of grouped.lockedFamilies) {
    assert.equal(periodicCore.pickPreferredVariant(lf, 'high'), null);
  }
  // findLiveSelectableOption verifies live selectability and returns live object identity
  const liveCopy = { ...enabledOptions[0], tagDescription: 'Fresh live metadata' };
  assert.equal(periodicCore.findLiveSelectableOption([liveCopy], enabledOptions[0]), liveCopy);
  assert.equal(
    periodicCore.findLiveSelectableOption([{ ...enabledOptions[0], disabled: true }], enabledOptions[0]),
    null,
    'findLiveSelectableOption must reject option that became disabled mid-session'
  );
  assert.equal(
    periodicCore.findLiveSelectableOption([enabledOptions[2]], enabledOptions[0]),
    null,
    'findLiveSelectableOption must reject option removed mid-session'
  );
  // Gemini 4 Neon & Argon tiles (which have paid:false in static specs) must be marked subscription-locked from host v2.37.0 data!
  for (const sym of ['Ne', 'Ar']) {
    const tile = grouped.tiles.find((t) => t.symbol === sym);
    assert.equal(tile.isAvailableInHost, false);
    assert.equal(tile.isDisabledInHost, true);
    assert.equal(tile.isSubscriptionLocked, true);
    assert.equal(tile.disabledInfo.tagTitle, 'AI Pro');
    assert.equal(tile.disabledInfo.tagDescription, 'Available on AI Pro');
  }
  // Search/tab filtering works cleanly on lockedFamilies too
  assert.deepEqual(
    periodicCore.filterModelFamilies(grouped.lockedFamilies, 'claude', '').map((f) => f.baseName),
    ['Claude Opus 5.5']
  );
  assert.deepEqual(
    periodicCore.filterModelFamilies(grouped.lockedFamilies, 'all', 'ultra').map((f) => f.baseName),
    ['Gemini 4 Lithium', 'Claude Opus 5.5', 'Gemini 4 Beryllium']
  );
});

test('v2.37.0 sidebar conversation drag-into-composer highlight CSS aligns to Tier-1 rounded box without :has()', async () => {
  const path = await import('node:path');
  const css = cdp.readCss();
  const ruleMatch = css.match(
    /html\[data-ag-cs-style\]\[data-ag-cs-composer="on"\]\s+\.surface-composer-card\s*>\s*\[data-testid="input-card-drag-highlight"\]\s*\{([^}]*)\}/
  );
  assert.ok(ruleMatch, 'style.css must align [data-testid="input-card-drag-highlight"] under restyled .surface-composer-card');
  assert.match(ruleMatch[1], /border-radius:\s*14px\s*!important/);
  assert.match(
    ruleMatch[1],
    /bottom:\s*calc\(var\(--ag-cs-composer-footer-h,\s*28px\)\s*\+\s*var\(--ag-cs-composer-gap,\s*6px\)\)\s*!important/
  );
  assert.equal(ruleMatch[0].includes(':has('), false, 'drag highlight rule must not use :has()');
});

test('v2.42.0 unversioned Gemini element labels (Neon/Carbon/Helium/Hydrogen) activate tiles and mark unavailable Argon retired', () => {
  const unversionedOptions = [
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (Medium)', value: 1533, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-medium' },
    { label: 'Gemini Carbon (High)', value: 1427, disabled: false, tagTitle: '', modelId: 'gemini-4-carbon-high' },
    { label: 'Gemini Helium (High)', value: 1701, disabled: false, tagTitle: 'New', modelId: 'gemini-helium-high' },
    { label: 'Gemini Helium (XHigh)', value: 1702, disabled: false, tagTitle: 'New', modelId: 'gemini-helium-xhigh' },
    { label: 'Gemini Hydrogen (High)', value: 1525, disabled: false, tagTitle: '', modelId: 'gemini-4-hydrogen-high' },
    { label: 'Orchestrator (Neon)', value: 1537, disabled: false, tagTitle: 'New', modelId: 'gemini-pro-orchestrator-neon' },
    { label: 'Orchestrator (Carbon)', value: 1667, disabled: false, tagTitle: 'New', modelId: 'gemini-pro-orchestrator' },
    { label: 'Gemini Pro (High)', value: 1999, disabled: false, tagTitle: '', modelId: 'gemini-pro-high' },
  ];

  const grouped = periodicCore.groupModelOptions(unversionedOptions, unversionedOptions[3]);
  assert.equal(grouped.availableCount, 4); // H, He, C, Ne
  assert.equal(grouped.releasedCount, 6); // H, He, C, Ne, Ar (retired), Ti (restricted)
  assert.ok(grouped.bySymbol.H);
  assert.ok(grouped.bySymbol.He);
  assert.ok(grouped.bySymbol.C);
  assert.ok(grouped.bySymbol.Ne);
  assert.equal(grouped.bySymbol.Ar, undefined);

  const heTile = grouped.tiles.find((t) => t.symbol === 'He');
  assert.equal(heTile.isAvailableInHost, true);
  assert.equal(heTile.isSelected, true);
  assert.equal(heTile.isHero, true);
  assert.equal(heTile.theme, 'rose');
  assert.equal(heTile.isRetired, false);

  const arTile = grouped.tiles.find((t) => t.symbol === 'Ar');
  assert.equal(arTile.isLaunched, true);
  assert.equal(arTile.isAvailableInHost, false);
  assert.equal(arTile.isRetired, true);
  assert.equal(arTile.isSubscriptionLocked, false);
  assert.equal(arTile.theme, 'argon');
  assert.match(arTile.spec.pricing, /\$4\.00/);
  assert.match(arTile.spec.released, /Oct 13, 2026/);

  const tiTile = grouped.tiles.find((t) => t.symbol === 'Ti');
  assert.equal(tiTile.isLaunched, true);
  assert.equal(tiTile.isAvailableInHost, false);
  assert.equal(tiTile.isRetired, false);
  assert.equal(tiTile.isPreviewOnly, true);
  assert.equal(tiTile.theme, 'titanium');
  assert.equal(tiTile.spec.accessNote, 'Only available for cyber defenders');
  assert.match(tiTile.spec.externalUrl, /^https:\/\/blog\.google\//);

  // Non-element Gemini models must not collide with element tiles
  const geminiPro = grouped.families.find((f) => f.baseName === 'Gemini Pro');
  assert.equal(geminiPro.category, 'gemini');
  assert.equal(geminiPro.elementSymbol, '');

  // Orchestrator toggle still maps unversioned Gemini Neon <-> Orchestrator (Neon)
  const toggleOn = periodicCore.computeOrchestratorToggleTarget(unversionedOptions, unversionedOptions[0], 'high');
  assert.equal(toggleOn.available, true);
  assert.equal(toggleOn.targetOption.modelId, 'gemini-pro-orchestrator-neon');
  const toggleOff = periodicCore.computeOrchestratorToggleTarget(unversionedOptions, unversionedOptions[6], 'high');
  assert.equal(toggleOff.available, true);
  assert.equal(toggleOff.targetOption.modelId, 'gemini-4-neon-high');
});

test('built-in Carbon/Neon descriptions align with AI Studio docs/models and Titanium activates automatically when enabled for authorized users', () => {
  assert.equal(
    periodicCore.GEMINI4_SPECS.C.desc,
    'Our strongest reasoning model for complex software engineering, multimodal knowledge work, science, and cybersecurity defense.'
  );
  assert.equal(
    periodicCore.GEMINI4_SPECS.Ne.desc,
    'Frontier-level intelligence with fast task completion across complex software engineering, knowledge work, and science workflows.'
  );

  const authorizedOptions = [
    ...SAMPLE_OPTIONS,
    { label: 'Gemini Titanium (Medium)', value: 1801, disabled: false, tagTitle: 'New', modelId: 'gemini-titanium-medium' },
    { label: 'Gemini Titanium (High)', value: 1802, disabled: false, tagTitle: 'New', modelId: 'gemini-titanium-high' },
  ];
  const grouped = periodicCore.groupModelOptions(authorizedOptions, authorizedOptions[authorizedOptions.length - 1]);
  const tiTile = grouped.tiles.find((t) => t.symbol === 'Ti');
  assert.ok(tiTile);
  assert.equal(tiTile.isLaunched, true);
  assert.equal(tiTile.isAvailableInHost, true);
  assert.equal(tiTile.isPreviewOnly, false);
  assert.equal(tiTile.isSubscriptionLocked, false);
  assert.equal(tiTile.isSelected, true);
  assert.equal(tiTile.family.baseName, 'Gemini Titanium');
  assert.equal(tiTile.family.modelIdBase, 'gemini-titanium');
  assert.deepEqual(tiTile.family.variants.map((v) => v.effortId), ['medium', 'high']);
  assert.equal(periodicCore.pickPreferredVariant(tiTile.family, 'medium').option.value, 1802);

  const groupedOtherSelected = periodicCore.groupModelOptions(authorizedOptions, SAMPLE_OPTIONS[7]);
  const tiTileOther = groupedOtherSelected.tiles.find((t) => t.symbol === 'Ti');
  assert.equal(tiTileOther.isAvailableInHost, true);
  assert.equal(tiTileOther.isSelected, false);
  assert.equal(periodicCore.pickPreferredVariant(tiTileOther.family, 'medium').option.value, 1801);
});

test('Orchestrator tab model groups v2.43.0 planners by index order, groups read-only executors, validates live planners, and falls back on legacy hosts', () => {
  const i18nLocales = require('../src/i18n-locales.js');
  const unifiedOrch = { label: 'Orchestrator', value: 1537, disabled: false, modelId: 'gemini-pro-orchestrator-neon' };
  const standardHelium = { label: 'Gemini Helium (High)', value: 1701, disabled: false, modelId: 'gemini-helium-high' };
  const standardNeon = { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' };

  const planners = [
    { label: 'Gemini Neon (XHigh)', value: 1535, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-xhigh' },
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (Medium)', value: 1533, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-medium' },
    { label: 'Gemini Neon (Low)', value: 1534, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-low' },
    // Duplicate entry must be deduplicated cleanly
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, tagTitle: 'New', modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Carbon (High)', value: 1427, disabled: false, modelId: 'gemini-4-carbon-high' },
    { label: 'Gemini Carbon (Low)', value: 1429, disabled: false, modelId: 'gemini-4-carbon-low' },
    { label: 'Claude Opus 5.5 (High)', value: 1402, disabled: false, tagTitle: 'New', modelId: 'claude-opus-5-5-high' },
    { label: 'Claude Opus 5.5 (XHigh)', value: 1403, disabled: false, tagTitle: 'New', modelId: 'claude-opus-5-5-xhigh' },
    { label: 'Claude Opus 5.5 (Medium)', value: 1401, disabled: false, tagTitle: 'New', modelId: 'claude-opus-5-5-medium' },
    { label: 'Claude Opus 5.5 (Low)', value: 1400, disabled: false, tagTitle: 'New', modelId: 'claude-opus-5-5-low' },
    // Plan-locked planner must stay non-selectable
    { label: 'Gemini Titanium (High)', value: 1802, disabled: true, tagTitle: 'AI Ultra', tagDescription: 'Available on AI Ultra', modelId: 'gemini-titanium-high' },
    // Zero-value or ordinary disabled planner must be ignored
    { label: 'Broken Planner (High)', value: 0, disabled: false, modelId: 'broken-high' },
  ];

  const executors = [
    { label: 'Gemini Neon (Low)', value: 1534, disabled: false, modelId: 'gemini-4-neon-low' },
    { label: 'Gemini Neon (Medium)', value: 1533, disabled: false, modelId: 'gemini-4-neon-medium' },
    { label: 'Gemini Neon (High)', value: 1532, disabled: false, modelId: 'gemini-4-neon-high' },
    { label: 'Gemini Neon (XHigh)', value: 1535, disabled: false, modelId: 'gemini-4-neon-xhigh' },
    { label: 'Gemini Helium (Low)', value: 1700, disabled: false, modelId: 'gemini-helium-low' },
    { label: 'Gemini Helium (Medium)', value: 1703, disabled: false, modelId: 'gemini-helium-medium' },
    { label: 'Gemini Helium (High)', value: 1701, disabled: false, modelId: 'gemini-helium-high' },
    { label: 'Gemini Helium (XHigh)', value: 1702, disabled: false, modelId: 'gemini-helium-xhigh' },
    { label: 'Gemini Hydrogen (Low)', value: 1527, disabled: false, modelId: 'gemini-4-hydrogen-low' },
    { label: 'Gemini Hydrogen (Medium)', value: 1526, disabled: false, modelId: 'gemini-4-hydrogen-medium' },
    { label: 'Gemini Hydrogen (High)', value: 1525, disabled: false, modelId: 'gemini-4-hydrogen-high' },
    { label: 'Gemini Hydrogen (XHigh)', value: 1528, disabled: false, modelId: 'gemini-4-hydrogen-xhigh' },
    { label: 'Claude Sonnet 5.5 (Low)', value: 1405, disabled: false, modelId: 'claude-sonnet-5-5-low' },
    { label: 'Claude Sonnet 5.5 (Medium)', value: 1404, disabled: false, modelId: 'claude-sonnet-5-5-medium' },
    { label: 'Claude Sonnet 5.5 (High)', value: 1406, disabled: false, modelId: 'claude-sonnet-5-5-high' },
  ];

  const plannerIndex = new Map([
    ['claude-opus-5-5', {}],
    ['gemini-4-carbon', {}],
    ['gemini-4-neon', {}],
  ]);

  const fpDefault = {
    modelOptions: [standardHelium, standardNeon, unifiedOrch],
    selectedModel: standardHelium,
    orchestratorPlanners: planners,
    orchestratorExecutors: executors,
    orchestratorPlannerIndex: plannerIndex,
    orchestratorDefaultPlanner: planners[0], // Gemini Neon (XHigh)
    orchestratorPick: { model: 0, select() {} },
  };

  const tabDefault = periodicCore.resolveOrchestratorTabModel(fpDefault);
  assert.equal(tabDefault.enhanced, true);
  assert.equal(tabDefault.isOrchestratorActive, false);
  assert.equal(tabDefault.canEnterOrchestrator, true);
  assert.equal(tabDefault.isUsingDefaultPlanner, true);
  assert.equal(tabDefault.activePlanner.value, 1535);
  // Follows orchestratorPlannerIndex Map order
  assert.deepEqual(
    tabDefault.plannerFamilies.map((f) => f.baseName),
    ['Claude Opus 5.5', 'Gemini Carbon', 'Gemini Neon']
  );
  assert.deepEqual(
    tabDefault.plannerFamilies[0].variants.map((v) => v.effortId),
    ['low', 'medium', 'high', 'xhigh']
  );
  assert.equal(tabDefault.plannerFamilies[2].isDefault, true);
  assert.equal(tabDefault.plannerFamilies[2].isSelected, true);
  assert.deepEqual(
    tabDefault.lockedPlannerFamilies.map((f) => [f.baseName, f.tagTitle, f.isPlanLocked]),
    [['Gemini Titanium', 'AI Ultra', true]]
  );
  // 15 executors grouped into 4 families
  assert.equal(tabDefault.executorCount, 15);
  assert.deepEqual(
    tabDefault.executorFamilies.map((f) => [f.baseName, f.variants.length]),
    [
      ['Gemini Neon', 4],
      ['Gemini Helium', 4],
      ['Gemini Hydrogen', 4],
      ['Claude Sonnet 5.5', 3],
    ]
  );

  // Explicit pick on Claude Opus 5.5 (High) while in Orchestrator mode
  const fpPicked = {
    ...fpDefault,
    selectedModel: unifiedOrch,
    orchestratorPick: { model: 1402, select() {} },
  };
  const tabPicked = periodicCore.resolveOrchestratorTabModel(fpPicked);
  assert.equal(tabPicked.isOrchestratorActive, true);
  assert.equal(tabPicked.isUsingDefaultPlanner, false);
  assert.equal(tabPicked.activePlanner.value, 1402);
  assert.equal(tabPicked.plannerFamilies[0].isSelected, true);
  assert.equal(tabPicked.plannerFamilies[0].selectedEffortId, 'high');

  // findLiveSelectablePlanner validates live object and rejects locked/zero-value entries
  assert.equal(periodicCore.findLiveSelectablePlanner(planners, { modelId: 'claude-opus-5-5-high' }), planners[7]);
  assert.equal(periodicCore.findLiveSelectablePlanner(planners, planners[11]), null);
  assert.equal(periodicCore.findLiveSelectablePlanner(planners, planners[12]), null);

  // resolveOrchestratorOptionForPlanner handles both unified and multi-option hybrid hosts
  assert.equal(
    periodicCore.resolveOrchestratorOptionForPlanner(fpDefault.modelOptions, standardHelium, planners[7]),
    unifiedOrch
  );
  const hybridOrchCarbon = { label: 'Orchestrator (Carbon)', value: 1667, disabled: false, modelId: 'gemini-pro-orchestrator-carbon' };
  const hybridOrchNeon = { label: 'Orchestrator (Neon)', value: 1537, disabled: false, modelId: 'gemini-pro-orchestrator-neon' };
  assert.equal(
    periodicCore.resolveOrchestratorOptionForPlanner([standardHelium, hybridOrchNeon, hybridOrchCarbon], hybridOrchNeon, planners[5]),
    hybridOrchCarbon
  );
  assert.equal(
    periodicCore.resolveOrchestratorOptionForPlanner([standardHelium, standardNeon], standardHelium, planners[7]),
    null
  );

  // Legacy host fallback (no orchestratorPlanners or no select fn)
  assert.equal(
    periodicCore.resolveOrchestratorTabModel({
      modelOptions: [standardNeon, hybridOrchNeon, hybridOrchCarbon],
      selectedModel: standardNeon,
    }).enhanced,
    false
  );
  assert.equal(
    periodicCore.resolveOrchestratorTabModel({
      modelOptions: [standardNeon, unifiedOrch],
      selectedModel: standardNeon,
      orchestratorPlanners: planners,
      orchestratorPick: { model: 1532 },
    }).enhanced,
    false
  );

  // Array passed as orchestratorPlannerIndex must not be treated as a Map and preserves planner order
  const arrayIndexRes = periodicCore.groupOrchestratorModels(planners, {
    indexMap: ['claude-opus-5-5', 'gemini-4-carbon', 'gemini-4-neon'],
    requireValue: true,
  });
  assert.deepEqual(
    arrayIndexRes.families.map((f) => f.baseName),
    ['Gemini Neon', 'Gemini Carbon', 'Claude Opus 5.5']
  );

  // All 5 languages contain complete non-empty Orchestrator tab copy
  const orchUiKeys = [
    'psOrchActive',
    'psOrchInactive',
    'psOrchActiveSub',
    'psOrchInactiveSub',
    'psOrchEnableBtn',
    'psOrchExitBtn',
    'psOrchPlannersTitle',
    'psOrchPlannersMeta',
    'psOrchDefaultBadge',
    'psOrchCurrentBadge',
    'psOrchStandbyBadge',
    'psOrchExecutorsTitle',
    'psOrchReadonlyBadge',
    'psOrchExecutorsSettingsHint',
  ];
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = i18nLocales.getUiStrings(lang);
    for (const key of orchUiKeys) {
      assert.equal(typeof ui[key], 'string', `${lang}.${key} must be a string`);
      assert.ok(ui[key].trim().length > 0, `${lang}.${key} must be non-empty`);
    }
  }
});
