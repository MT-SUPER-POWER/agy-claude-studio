(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsPeriodicCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const PERIODIC_ELEMENTS = Object.freeze([
    // Row 1
    { row: 1, col: 1, num: 1, symbol: 'H', name: 'Hydrogen' },
    { row: 1, col: 18, num: 2, symbol: 'He', name: 'Helium' },

    // Row 2
    { row: 2, col: 1, num: 3, symbol: 'Li', name: 'Lithium' },
    { row: 2, col: 2, num: 4, symbol: 'Be', name: 'Beryllium' },
    { row: 2, col: 13, num: 5, symbol: 'B', name: 'Boron' },
    { row: 2, col: 14, num: 6, symbol: 'C', name: 'Carbon' },
    { row: 2, col: 15, num: 7, symbol: 'N', name: 'Nitrogen' },
    { row: 2, col: 16, num: 8, symbol: 'O', name: 'Oxygen' },
    { row: 2, col: 17, num: 9, symbol: 'F', name: 'Fluorine' },
    { row: 2, col: 18, num: 10, symbol: 'Ne', name: 'Neon' },

    // Row 3
    { row: 3, col: 1, num: 11, symbol: 'Na', name: 'Sodium' },
    { row: 3, col: 2, num: 12, symbol: 'Mg', name: 'Magnesium' },
    { row: 3, col: 13, num: 13, symbol: 'Al', name: 'Aluminum' },
    { row: 3, col: 14, num: 14, symbol: 'Si', name: 'Silicon' },
    { row: 3, col: 15, num: 15, symbol: 'P', name: 'Phosphorus' },
    { row: 3, col: 16, num: 16, symbol: 'S', name: 'Sulfur' },
    { row: 3, col: 17, num: 17, symbol: 'Cl', name: 'Chlorine' },
    { row: 3, col: 18, num: 18, symbol: 'Ar', name: 'Argon' },

    // Row 4
    { row: 4, col: 1, num: 19, symbol: 'K', name: 'Potassium' },
    { row: 4, col: 2, num: 20, symbol: 'Ca', name: 'Calcium' },
    { row: 4, col: 3, num: 21, symbol: 'Sc', name: 'Scandium' },
    { row: 4, col: 4, num: 22, symbol: 'Ti', name: 'Titanium' },
    { row: 4, col: 5, num: 23, symbol: 'V', name: 'Vanadium' },
    { row: 4, col: 6, num: 24, symbol: 'Cr', name: 'Chromium' },
    { row: 4, col: 7, num: 25, symbol: 'Mn', name: 'Manganese' },
    { row: 4, col: 8, num: 26, symbol: 'Fe', name: 'Iron' },
    { row: 4, col: 9, num: 27, symbol: 'Co', name: 'Cobalt' },
    { row: 4, col: 10, num: 28, symbol: 'Ni', name: 'Nickel' },
    { row: 4, col: 11, num: 29, symbol: 'Cu', name: 'Copper' },
    { row: 4, col: 12, num: 30, symbol: 'Zn', name: 'Zinc' },
    { row: 4, col: 13, num: 31, symbol: 'Ga', name: 'Gallium' },
    { row: 4, col: 14, num: 32, symbol: 'Ge', name: 'Germanium' },
    { row: 4, col: 15, num: 33, symbol: 'As', name: 'Arsenic' },
    { row: 4, col: 16, num: 34, symbol: 'Se', name: 'Selenium' },
    { row: 4, col: 17, num: 35, symbol: 'Br', name: 'Bromine' },
    { row: 4, col: 18, num: 36, symbol: 'Kr', name: 'Krypton' },

    // Row 5
    { row: 5, col: 1, num: 37, symbol: 'Rb', name: 'Rubidium' },
    { row: 5, col: 2, num: 38, symbol: 'Sr', name: 'Strontium' },
    { row: 5, col: 3, num: 39, symbol: 'Y', name: 'Yttrium' },
    { row: 5, col: 4, num: 40, symbol: 'Zr', name: 'Zirconium' },
    { row: 5, col: 5, num: 41, symbol: 'Nb', name: 'Niobium' },
    { row: 5, col: 6, num: 42, symbol: 'Mo', name: 'Molybdenum' },
    { row: 5, col: 7, num: 43, symbol: 'Tc', name: 'Technetium' },
    { row: 5, col: 8, num: 44, symbol: 'Ru', name: 'Ruthenium' },
    { row: 5, col: 9, num: 45, symbol: 'Rh', name: 'Rhodium' },
    { row: 5, col: 10, num: 46, symbol: 'Pd', name: 'Palladium' },
    { row: 5, col: 11, num: 47, symbol: 'Ag', name: 'Silver' },
    { row: 5, col: 12, num: 48, symbol: 'Cd', name: 'Cadmium' },
    { row: 5, col: 13, num: 49, symbol: 'In', name: 'Indium' },
    { row: 5, col: 14, num: 50, symbol: 'Sn', name: 'Tin' },
    { row: 5, col: 15, num: 51, symbol: 'Sb', name: 'Antimony' },
    { row: 5, col: 16, num: 52, symbol: 'Te', name: 'Tellurium' },
    { row: 5, col: 17, num: 53, symbol: 'I', name: 'Iodine' },
    { row: 5, col: 18, num: 54, symbol: 'Xe', name: 'Xenon' },

    // Row 6 (faded)
    { row: 6, col: 1, num: 55, symbol: 'Cs', name: 'Cesium', faded: true },
    { row: 6, col: 2, num: 56, symbol: 'Ba', name: 'Barium', faded: true },
    { row: 6, col: 3, num: '', symbol: '57-71', name: 'Lanthanides', isRange: true, faded: true },
    { row: 6, col: 4, num: 72, symbol: 'Hf', name: 'Hafnium', faded: true },
    { row: 6, col: 5, num: 73, symbol: 'Ta', name: 'Tantalum', faded: true },
    { row: 6, col: 6, num: 74, symbol: 'W', name: 'Tungsten', faded: true },
    { row: 6, col: 7, num: 75, symbol: 'Re', name: 'Rhenium', faded: true },
    { row: 6, col: 8, num: 76, symbol: 'Os', name: 'Osmium', faded: true },
    { row: 6, col: 9, num: 77, symbol: 'Ir', name: 'Iridium', faded: true },
    { row: 6, col: 10, num: 78, symbol: 'Pt', name: 'Platinum', faded: true },
    { row: 6, col: 11, num: 79, symbol: 'Au', name: 'Gold', faded: true },
    { row: 6, col: 12, num: 80, symbol: 'Hg', name: 'Mercury', faded: true },
    { row: 6, col: 13, num: 81, symbol: 'Tl', name: 'Thallium', faded: true },
    { row: 6, col: 14, num: 82, symbol: 'Pb', name: 'Lead', faded: true },
    { row: 6, col: 15, num: 83, symbol: 'Bi', name: 'Bismuth', faded: true },
    { row: 6, col: 16, num: 84, symbol: 'Po', name: 'Polonium', faded: true },
    { row: 6, col: 17, num: 85, symbol: 'At', name: 'Astatine', faded: true },
    { row: 6, col: 18, num: 86, symbol: 'Rn', name: 'Radon', faded: true },
  ]);

  const ELEMENT_BY_NAME = new Map();
  const ELEMENT_BY_SYMBOL = new Map();
  for (const el of PERIODIC_ELEMENTS) {
    if (!el.isRange && el.name) ELEMENT_BY_NAME.set(el.name.toLowerCase(), el);
    if (el.symbol) ELEMENT_BY_SYMBOL.set(el.symbol, el);
  }

  const GEMINI4_SPECS = Object.freeze({
    H: {
      title: 'Gemini 4 Hydrogen',
      slug: 'gemini-4-hydrogen',
      theme: 'hydrogen',
      isHero: false,
      isNew: false,
      paid: false,
      desc: 'An efficient model with cutting-edge intelligence for fast, dependable execution across coding, agentic workflows, and multimodal knowledge work.',
      context: '1M input · 64K output',
      pricing: 'All context lengths • Input: $1.50 / Output: $7.50',
      released: 'Released Nov 12, 2026',
    },
    He: {
      title: 'Gemini Helium',
      slug: 'gemini-helium',
      theme: 'rose',
      isHero: true,
      isNew: true,
      paid: false,
      desc: 'Best-in-class intelligence with speed and efficiency for high-volume workloads, parallel subagents, and complex everyday tasks.',
      context: '1M input · 64K output',
      pricing: 'All context lengths • Input: $1.50 / Output: $7.50',
      released: 'Released Dec 18, 2026',
    },
    C: {
      title: 'Gemini 4 Carbon',
      slug: 'gemini-4-carbon',
      theme: 'carbon',
      isHero: false,
      isNew: false,
      paid: true,
      desc: 'Our strongest reasoning model for complex software engineering, multimodal knowledge work, science, and cybersecurity defense.',
      context: '1M input · 64K output',
      pricing: 'All context lengths • Input: $4.00 / Output: $20.00',
      released: 'Released Nov 10, 2026',
    },
    Ne: {
      title: 'Gemini 4 Neon',
      slug: 'gemini-4-neon',
      theme: 'neon-subtle',
      isHero: false,
      isNew: false,
      paid: true,
      desc: 'Frontier-level intelligence with fast task completion across complex software engineering, knowledge work, and science workflows.',
      context: '1M input · 64K output',
      pricing: 'All context lengths • Input: $3.00 / Output: $15.00',
      released: 'Released Nov 18, 2026',
    },
    Ar: {
      title: 'Gemini 4 Argon',
      slug: 'gemini-4-argon',
      theme: 'argon',
      isHero: false,
      isNew: false,
      paid: false,
      deprecated: true,
      retiredAt: 'Dec 15, 2026',
      desc: 'A highly capable model, built to solve complex problems with depth and precision across real-world software engineering and knowledge work.',
      context: '1M input · 32K output',
      pricing: 'All context lengths • Input: $4.00 / Output: $20.00',
      released: 'Released Oct 13, 2026',
    },
    Ti: {
      title: 'Gemini Titanium',
      slug: '',
      theme: 'titanium',
      isHero: false,
      isNew: false,
      paid: false,
      accessNote: 'Only available for cyber defenders',
      externalUrl: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-titanium-frontier-cyber-defense/',
      desc: 'A frontier cybersecurity model built for vulnerability discovery, patching, and red teaming.',
      context: '',
      pricing: '',
      released: 'Released Dec 16, 2026',
    },
  });

  let dynamicSpecs = null;

  function setDynamicSpecs(nextSpecs) {
    if (!nextSpecs || typeof nextSpecs !== 'object') {
      dynamicSpecs = null;
      return;
    }
    const clean = Object.create(null);
    for (const [sym, spec] of Object.entries(nextSpecs)) {
      if (!/^[A-Z][a-z]?$/.test(sym) || !spec || typeof spec !== 'object') continue;
      clean[sym] = { ...spec };
    }
    dynamicSpecs = Object.keys(clean).length ? clean : null;
  }

  function getSpec(symbol) {
    if (!symbol) return null;
    const base = GEMINI4_SPECS[symbol] || null;
    if (dynamicSpecs && Object.prototype.hasOwnProperty.call(dynamicSpecs, symbol)) {
      const dyn = dynamicSpecs[symbol];
      if (!base) return dyn;
      const stalePreHeliumNeon =
        symbol === 'Ne' &&
        !Object.prototype.hasOwnProperty.call(dynamicSpecs, 'He') &&
        base.theme === 'neon-subtle' &&
        !base.isHero &&
        dyn.theme === 'neon' &&
        dyn.isHero;
      return {
        ...base,
        ...dyn,
        ...(stalePreHeliumNeon ? { theme: base.theme, isHero: false, isNew: false, paid: base.paid } : {}),
        ...(base.deprecated && dyn.deprecated === undefined ? { deprecated: true } : {}),
        ...(base.retiredAt && !dyn.retiredAt ? { retiredAt: base.retiredAt } : {}),
        ...(base.accessNote && !dyn.accessNote ? { accessNote: base.accessNote } : {}),
        ...(base.externalUrl && !dyn.externalUrl ? { externalUrl: base.externalUrl } : {}),
      };
    }
    return base;
  }

  function getEffectiveSpecs() {
    if (!dynamicSpecs) return GEMINI4_SPECS;
    const merged = {};
    for (const sym of new Set([...Object.keys(GEMINI4_SPECS), ...Object.keys(dynamicSpecs)])) {
      merged[sym] = getSpec(sym);
    }
    return merged;
  }

  const EFFORT_DISPLAY_MAP = {
    none: 'None',
    off: 'Off',
    minimal: 'Minimal',
    light: 'Light',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    extra: 'Extra',
    'extra high': 'Extra High',
    max: 'Max',
    ultra: 'Ultra',
  };

  const EFFORT_ORDER = {
    none: 0,
    off: 0,
    minimal: 1,
    light: 2,
    low: 3,
    medium: 4,
    high: 5,
    xhigh: 6,
    extra: 6,
    max: 7,
    ultra: 8,
  };

  function parseOptionEffort(label) {
    const raw = String(label || '').trim();
    const m = raw.match(
      /^(.+?)\s*(?:\((None|Off|Minimal|Light|Low|Medium|Extra\s+High|High|Extra|XHigh|Max|Ultra)\)|\s+(None|Off|Minimal|Light|Low|Medium|Extra\s+High|High|Extra|XHigh|Max|Ultra))\s*$/i
    );
    if (!m) {
      return { base: raw, effortId: '', effortDisplay: '' };
    }
    const rawEff = (m[2] || m[3] || '').toLowerCase().replace(/\s+/g, ' ');
    const effortId = rawEff === 'extra' || rawEff === 'extra high' ? 'xhigh' : rawEff;
    const effortDisplay = EFFORT_DISPLAY_MAP[rawEff] || m[2] || m[3] || rawEff;
    return {
      base: m[1].trim(),
      effortId,
      effortDisplay,
    };
  }

  function matchGemini4Element(baseName, modelId) {
    const raw = String(baseName || '').trim();
    const m = raw.match(/^gemini(?:\s+4)?\s+([a-z]+)\b/i);
    if (m) {
      const byLabel = ELEMENT_BY_NAME.get(m[1].toLowerCase());
      if (byLabel) return byLabel;
    }
    const rawId = String(modelId || '').trim().toLowerCase();
    if (rawId) {
      const idMatch = rawId.match(/^gemini-(?:4-)?([a-z]+)(?:-|$)/);
      if (idMatch) {
        const byId = ELEMENT_BY_NAME.get(idMatch[1]);
        if (byId) return byId;
      }
    }
    return null;
  }

  function isUpgradeGroupMeta(groupMeta) {
    if (!groupMeta || typeof groupMeta !== 'object') return false;
    if (groupMeta.isUpgrade === true || groupMeta.upgradeOnly === true || groupMeta.isPlanLocked === true) return true;
    if (groupMeta.kind === 'upgrade' || groupMeta.kind === 'upsell' || groupMeta.kind === 'plan_locked') return true;
    const gName = String(groupMeta.groupName || groupMeta.name || '').trim();
    return /\b(?:upgrade|plan[-_\s]?locked|upsell)\b/i.test(gName);
  }

  function hasUpgradeOptionMarker(opt, groupMeta) {
    if (!opt || typeof opt !== 'object') return false;
    if (opt.isUpgrade === true || opt.upgradeOnly === true || opt.isPlanLocked === true) return true;
    if (opt.kind === 'upgrade' || opt.kind === 'upsell' || opt.kind === 'plan_locked') return true;
    return isUpgradeGroupMeta(groupMeta);
  }

  function isNonSelectableModelOption(opt, groupMeta) {
    if (!opt || typeof opt !== 'object') return true;
    if (opt.disabled === true) return true;
    if (hasUpgradeOptionMarker(opt, groupMeta)) return true;
    return false;
  }

  function isOrchestratorLikeOption(opt) {
    if (!opt || typeof opt !== 'object') return false;
    const label = String(opt.label || opt.modelId || '').trim();
    const modelId = String(opt.modelId || '').trim();
    return /\borchestrator\b/.test(`${label} ${modelId}`.toLowerCase());
  }

  function isPlanLockedOption(opt, groupMeta) {
    if (!opt || typeof opt !== 'object') return false;
    if (opt.isCustom) return false;
    if (isOrchestratorLikeOption(opt)) return false;
    if (!String(opt.label || opt.modelId || '').trim()) return false;
    if (hasUpgradeOptionMarker(opt, groupMeta)) return true;
    if (opt.disabled === true) {
      return Boolean(String(opt.tagTitle || '').trim());
    }
    return false;
  }

  function findLiveSelectableOption(liveModelOptions, targetOption) {
    if (!targetOption || typeof targetOption !== 'object' || isNonSelectableModelOption(targetOption)) return null;
    if (!Array.isArray(liveModelOptions) || liveModelOptions.length === 0) return null;
    const targetModelId = String(targetOption.modelId || '').trim();
    const targetVal = targetOption.value;
    const hasStableVal = targetVal !== undefined && targetVal !== null && targetVal !== 0;
    const targetLabel = String(targetOption.label || '').trim();

    let matched = null;
    if (targetModelId) {
      matched = liveModelOptions.find((o) => o && String(o.modelId || '').trim() === targetModelId) || null;
    }
    if (!matched && hasStableVal) {
      matched = liveModelOptions.find((o) => o && o.value === targetVal) || null;
    }
    if (!matched && targetLabel) {
      matched = liveModelOptions.find((o) => o && String(o.label || '').trim() === targetLabel) || null;
    }
    if (!matched || isNonSelectableModelOption(matched)) return null;
    return matched;
  }

  function collectPlanLockedOptions(fiberProps) {
    if (!fiberProps || typeof fiberProps !== 'object') return [];
    const availableBases = new Set();
    const availableModelIds = new Set();
    const availableOpts = Array.isArray(fiberProps.modelOptions) ? fiberProps.modelOptions : [];
    for (const opt of availableOpts) {
      if (!opt || isNonSelectableModelOption(opt)) continue;
      const lbl = String(opt.label || opt.modelId || '').trim();
      const mid = String(opt.modelId || '').trim().toLowerCase();
      if (mid) availableModelIds.add(mid);
      if (!lbl) continue;
      const base = (parseOptionEffort(lbl).base || lbl).toLowerCase();
      if (base) availableBases.add(base);
    }

    const candidates = [];
    const pushList = (arr, groupMeta = null) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (item && typeof item === 'object') candidates.push({ opt: item, groupMeta });
      }
    };

    if (Array.isArray(fiberProps.groups)) {
      for (const g of fiberProps.groups) pushList(g?.options, g);
    }
    if (Array.isArray(fiberProps.modelSorts)) {
      for (const s of fiberProps.modelSorts) {
        if (!Array.isArray(s?.groups)) continue;
        for (const g of s.groups) pushList(g?.options, g);
      }
    }
    pushList(fiberProps.userStatus?.cascadeModelConfigData?.clientModelConfigs, null);
    pushList(fiberProps.modelOptions, null);

    const seenModelIds = new Set();
    const seenLabels = new Set();
    const locked = [];
    for (const { opt, groupMeta } of candidates) {
      if (!isPlanLockedOption(opt, groupMeta)) continue;
      const label = String(opt.label || opt.modelId || '').trim();
      const modelId = String(opt.modelId || '').trim();
      const midLower = modelId.toLowerCase();
      const parsed = parseOptionEffort(label);
      const baseName = (parsed.base || label).trim();
      if (!baseName) continue;
      if (availableBases.has(baseName.toLowerCase())) continue;
      if (midLower && availableModelIds.has(midLower)) continue;
      if (midLower) {
        if (seenModelIds.has(midLower)) continue;
        seenModelIds.add(midLower);
      } else {
        const lblLower = label.toLowerCase();
        if (seenLabels.has(lblLower)) continue;
        seenLabels.add(lblLower);
      }
      locked.push({
        label,
        modelId,
        value: opt.value,
        disabled: true,
        isPlanLocked: true,
        ...(opt.kind ? { kind: opt.kind } : {}),
        ...(opt.isUpgrade === true ? { isUpgrade: true } : {}),
        ...(opt.upgradeOnly === true ? { upgradeOnly: true } : {}),
        tagTitle: String(opt.tagTitle || '').trim(),
        tagDescription: String(opt.tagDescription || '').trim(),
      });
    }
    return locked;
  }

  function parseOrchestratorOption(opt) {
    if (isNonSelectableModelOption(opt)) return null;
    const label = String(opt.label || opt.modelId || '').trim();
    const modelId = String(opt.modelId || '').trim();
    const combined = `${label} ${modelId}`.toLowerCase();
    if (!/\borchestrator\b/.test(combined)) return null;

    let elementEl = null;
    const parenMatch = label.match(/\(([^)]+)\)/);
    if (parenMatch) {
      const inner = parenMatch[1].trim().toLowerCase();
      elementEl = ELEMENT_BY_NAME.get(inner) || null;
    }
    if (!elementEl && modelId) {
      const idMatch = modelId.toLowerCase().match(/orchestrator[-_\s]+([a-z]+)\b/);
      if (idMatch) {
        elementEl = ELEMENT_BY_NAME.get(idMatch[1]) || null;
      }
    }
    return {
      option: opt,
      label,
      modelId,
      elementSymbol: elementEl ? elementEl.symbol : '',
      elementName: elementEl ? elementEl.name : '',
    };
  }

  function resolveOrchestratorState(modelOptions, selectedModel, preferredEffortId) {
    const opts = Array.isArray(modelOptions) ? modelOptions : [];
    const bySymbol = Object.create(null);
    const all = [];
    for (const opt of opts) {
      const parsed = parseOrchestratorOption(opt);
      if (!parsed) continue;
      all.push(parsed);
      if (parsed.elementSymbol && !bySymbol[parsed.elementSymbol]) {
        bySymbol[parsed.elementSymbol] = parsed;
      }
    }

    const activeOrch = all.find((entry) => isSameOption(entry.option, selectedModel)) || null;
    const isOrchestrator = Boolean(activeOrch);

    let activeSymbol = activeOrch ? activeOrch.elementSymbol : '';
    if (!activeSymbol && selectedModel) {
      const parsedSel = parseOptionEffort(selectedModel.label || selectedModel.modelId || '');
      const el = matchGemini4Element(parsedSel.base || selectedModel.label || '', selectedModel.modelId || '');
      if (el) activeSymbol = el.symbol;
    }

    const defaultEntry = bySymbol.Ne || bySymbol.C || bySymbol.Ar || all[0] || null;
    const matchingOrchEntry = (activeSymbol && bySymbol[activeSymbol]) || defaultEntry;

    let matchingStandardOption = null;
    if (isOrchestrator) {
      const grouped = groupModelOptions(opts, selectedModel);
      const targetFam =
        (activeSymbol && grouped.bySymbol[activeSymbol]) ||
        grouped.bySymbol.Ne ||
        grouped.families.find((f) => f.category === 'gemini4') ||
        grouped.families.find((f) => f.category !== 'orchestrator') ||
        null;
      const picked = targetFam ? pickPreferredVariant(targetFam, preferredEffortId) : null;
      matchingStandardOption = picked ? picked.option : null;
    }

    return {
      available: all.length > 0,
      isOrchestrator,
      activeSymbol,
      activeOption: activeOrch ? activeOrch.option : null,
      bySymbol,
      all,
      defaultOption: defaultEntry ? defaultEntry.option : null,
      matchingOrchestratorOption: matchingOrchEntry ? matchingOrchEntry.option : null,
      matchingOrchestratorSymbol: matchingOrchEntry ? matchingOrchEntry.elementSymbol : '',
      matchingStandardOption,
    };
  }

  function resolveOrchestratorPlanner(orchestratorPlanners, orchestratorPick, orchestratorDefaultPlanner, hostPrefHint) {
    const planners = Array.isArray(orchestratorPlanners) ? orchestratorPlanners.filter((p) => p && !p.disabled) : [];
    const pickVal = orchestratorPick && typeof orchestratorPick === 'object' ? orchestratorPick.model : orchestratorPick;
    if (pickVal !== undefined && pickVal !== null && pickVal !== 0) {
      const hit = planners.find((p) => p.value === pickVal || p.modelId === pickVal);
      if (hit) return hit;
    }
    if (hostPrefHint !== undefined && hostPrefHint !== null && hostPrefHint !== '' && hostPrefHint !== 0 && (pickVal === 0 || pickVal === undefined || pickVal === null)) {
      const hint = hostPrefHint && typeof hostPrefHint === 'object' ? (hostPrefHint.model ?? hostPrefHint.value ?? hostPrefHint.label) : hostPrefHint;
      if (hint !== undefined && hint !== null && hint !== '') {
        const hintText = String(hint).trim().toLowerCase();
        const hintHit = planners.find((p) => p.value === hint || p.modelId === hint ||
          (hintText && (String(p.label || '').trim().toLowerCase() === hintText || String(p.modelId || '').trim().toLowerCase() === hintText)));
        if (hintHit) return hintHit;
      }
    }
    if (orchestratorDefaultPlanner && !orchestratorDefaultPlanner.disabled) {
      const matchedDefault = planners.find((p) => isSameOption(p, orchestratorDefaultPlanner));
      return matchedDefault || orchestratorDefaultPlanner;
    }
    return planners[0] || null;
  }

  function findMatchingOrchestratorPlanner(orchestratorPlanners, targetOption, preferredEffortId) {
    const planners = Array.isArray(orchestratorPlanners) ? orchestratorPlanners.filter((p) => p && !p.disabled) : [];
    if (!planners.length || !targetOption) return null;

    const exact = planners.find((p) => isSameOption(p, targetOption));
    if (exact) return exact;

    const parsedTarget = parseOptionEffort(targetOption.label || targetOption.modelId || '');
    const targetBase = (parsedTarget.base || '').toLowerCase();
    const desiredEffort = String(parsedTarget.effortId || preferredEffortId || '').toLowerCase();

    if (targetBase) {
      const sameFamily = planners.filter((p) => parseOptionEffort(p.label || p.modelId || '').base.toLowerCase() === targetBase);
      if (sameFamily.length) {
        if (desiredEffort) {
          const effHit = sameFamily.find((p) => parseOptionEffort(p.label || '').effortId === desiredEffort);
          if (effHit) return effHit;
        }
        return (
          sameFamily.find((p) => parseOptionEffort(p.label || '').effortId === 'high') ||
          sameFamily.find((p) => parseOptionEffort(p.label || '').effortId === 'medium') ||
          sameFamily[0]
        );
      }
    }

    const el = matchGemini4Element(targetBase || targetOption.label || '', targetOption.modelId || '');
    if (el) {
      const elMatches = planners.filter((p) => {
        const pe = matchGemini4Element(parseOptionEffort(p.label || '').base || p.label || '', p.modelId || '');
        return pe && pe.symbol === el.symbol;
      });
      if (elMatches.length) {
        if (desiredEffort) {
          const effHit = elMatches.find((p) => parseOptionEffort(p.label || '').effortId === desiredEffort);
          if (effHit) return effHit;
        }
        return elMatches.find((p) => parseOptionEffort(p.label || '').effortId === 'high') || elMatches[0];
      }
    }

    return null;
  }

  function computeOrchestratorToggleTarget(
    modelOptions,
    selectedModel,
    preferredEffortId,
    fallbackStandardOption,
    activePlannerOption
  ) {
    const state = resolveOrchestratorState(modelOptions, selectedModel, preferredEffortId);
    if (!state.available) {
      return { available: false, nextOrchestrator: false, targetOption: null, state };
    }
    if (state.isOrchestrator) {
      const opts = Array.isArray(modelOptions) ? modelOptions : [];
      let target = null;
      if (activePlannerOption) {
        target = opts.find((o) => o && !o.disabled && isSameOption(o, activePlannerOption)) || null;
      }
      if (!target) target = state.matchingStandardOption;
      if (!target && fallbackStandardOption) {
        target = opts.find((o) => o && !o.disabled && isSameOption(o, fallbackStandardOption)) || null;
      }
      return {
        available: Boolean(target),
        nextOrchestrator: false,
        targetOption: target,
        state,
      };
    }
    return {
      available: Boolean(state.matchingOrchestratorOption),
      nextOrchestrator: true,
      targetOption: state.matchingOrchestratorOption,
      state,
    };
  }

  function hasValidPlannerValue(opt) {
    if (!opt || typeof opt !== 'object') return false;
    const v = opt.value;
    if (v === undefined || v === null || v === 0) return false;
    return String(v).trim() !== '';
  }

  function findLiveSelectablePlanner(orchestratorPlanners, targetPlanner) {
    if (!targetPlanner || typeof targetPlanner !== 'object' || isNonSelectableModelOption(targetPlanner)) {
      return null;
    }
    const matched = findLiveSelectableOption(orchestratorPlanners, targetPlanner);
    if (!matched || !hasValidPlannerValue(matched)) return null;
    return matched;
  }

  function resolveOrchestratorOptionForPlanner(modelOptions, selectedModel, plannerOption) {
    const state = resolveOrchestratorState(modelOptions, selectedModel);
    if (!state.available) return null;
    if (plannerOption && typeof plannerOption === 'object') {
      const parsed = parseOptionEffort(plannerOption.label || plannerOption.modelId || '');
      const el = matchGemini4Element(parsed.base || plannerOption.label || '', plannerOption.modelId || '');
      if (el && state.bySymbol[el.symbol]) {
        return state.bySymbol[el.symbol].option;
      }
    }
    if (state.isOrchestrator && state.activeOption) return state.activeOption;
    return state.defaultOption;
  }

  function readPlannerIndexOrder(indexMap) {
    const order = new Map();
    if (!indexMap || typeof indexMap !== 'object') return order;
    let idx = 0;
    if (typeof indexMap.keys === 'function') {
      for (const rawKey of indexMap.keys()) {
        const key = String(rawKey || '').trim().toLowerCase();
        if (key && !order.has(key)) {
          order.set(key, idx);
          idx += 1;
        }
      }
    } else if (!Array.isArray(indexMap)) {
      for (const rawKey of Object.keys(indexMap)) {
        const key = String(rawKey || '').trim().toLowerCase();
        if (key && !order.has(key)) {
          order.set(key, idx);
          idx += 1;
        }
      }
    }
    return order;
  }

  function groupOrchestratorModels(options, opts = {}) {
    const list = Array.isArray(options) ? options : [];
    const activeOption = opts.activeOption || null;
    const defaultOption = opts.defaultOption || null;
    const requireValue = opts.requireValue === true;
    const orderMap = readPlannerIndexOrder(opts.indexMap);

    const familyMap = new Map();
    const families = [];
    const availableModelIds = new Set();
    const rawLockedCandidates = [];
    let totalSelectableCount = 0;

    for (const opt of list) {
      if (!opt || typeof opt !== 'object') continue;
      const label = String(opt.label || opt.modelId || '').trim();
      if (!label) continue;
      const parsed = parseOptionEffort(label);
      const baseName = parsed.base || label;
      if (isNonSelectableModelOption(opt) || (requireValue && !hasValidPlannerValue(opt))) {
        if (isPlanLockedOption(opt)) {
          rawLockedCandidates.push({ opt, baseName });
        }
        continue;
      }

      const midLower = String(opt.modelId || '').trim().toLowerCase();
      if (midLower) availableModelIds.add(midLower);

      const key = baseName.toLowerCase();
      let fam = familyMap.get(key);
      if (!fam) {
        const elementEl = matchGemini4Element(baseName, opt.modelId || '');
        const elementSymbol = elementEl ? elementEl.symbol : '';
        const spec = elementSymbol ? getSpec(elementSymbol) : null;
        fam = {
          id: slugFromBaseName(baseName) || key,
          baseName,
          category: classifyCategory(baseName, elementEl),
          elementSymbol,
          variants: [],
          isSelected: false,
          selectedEffortId: '',
          selectedOption: null,
          isDefault: false,
          defaultEffortId: '',
          defaultOption: null,
          tagTitle: String(opt.tagTitle || '').trim(),
          tagDescription: String(opt.tagDescription || '').trim(),
          modelIdBase: spec?.slug || slugFromBaseName(baseName),
          spec,
          inAntigravity: true,
          _seenVariantKeys: new Set(),
        };
        familyMap.set(key, fam);
        families.push(fam);
      }

      if (!fam.tagTitle && opt.tagTitle) fam.tagTitle = String(opt.tagTitle).trim();
      if (!fam.tagDescription && opt.tagDescription) fam.tagDescription = String(opt.tagDescription).trim();

      const variantKey = hasValidPlannerValue(opt)
        ? `v:${opt.value}`
        : midLower
        ? `m:${midLower}`
        : `l:${label.toLowerCase()}`;
      if (fam._seenVariantKeys.has(variantKey)) continue;
      fam._seenVariantKeys.add(variantKey);

      const isActive = Boolean(activeOption && isSameOption(opt, activeOption));
      const isDefault = Boolean(defaultOption && isSameOption(opt, defaultOption));
      const variant = {
        effortId: parsed.effortId || 'default',
        effortDisplay: parsed.effortDisplay || '',
        label,
        modelId: String(opt.modelId || ''),
        value: opt.value,
        option: opt,
        isActive,
        isDefault,
      };
      fam.variants.push(variant);
      totalSelectableCount += 1;

      if (isActive) {
        fam.isSelected = true;
        fam.selectedEffortId = variant.effortId;
        fam.selectedOption = opt;
      }
      if (isDefault) {
        fam.isDefault = true;
        fam.defaultEffortId = variant.effortId;
        fam.defaultOption = opt;
      }
    }

    for (const fam of families) {
      delete fam._seenVariantKeys;
      fam.variants.sort((a, b) => {
        const oa = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, a.effortId) ? EFFORT_ORDER[a.effortId] : 99;
        const ob = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, b.effortId) ? EFFORT_ORDER[b.effortId] : 99;
        return oa - ob;
      });
    }

    if (orderMap.size > 0 && families.length > 1) {
      const rankOf = (fam, fallbackIdx) => {
        const byBase = orderMap.get(String(fam.modelIdBase || '').toLowerCase());
        if (byBase !== undefined) return byBase;
        const byId = orderMap.get(String(fam.id || '').toLowerCase());
        if (byId !== undefined) return byId;
        for (const [k, rank] of orderMap.entries()) {
          if (
            fam.variants.some((v) => {
              const mid = String(v.modelId || '').toLowerCase();
              return mid === k || mid.startsWith(`${k}-`);
            })
          ) {
            return rank;
          }
        }
        return orderMap.size + fallbackIdx;
      };
      const indexed = families.map((fam, idx) => ({ fam, rank: rankOf(fam, idx), idx }));
      indexed.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
      families.splice(0, families.length, ...indexed.map((entry) => entry.fam));
    }

    const lockedFamilyMap = new Map();
    const lockedModelIds = new Set();
    const lockedFamilies = [];
    for (const { opt, baseName } of rawLockedCandidates) {
      const key = baseName.toLowerCase();
      const midLower = String(opt.modelId || '').trim().toLowerCase();
      if (familyMap.has(key)) continue;
      if (midLower && availableModelIds.has(midLower)) continue;
      if (midLower && lockedModelIds.has(midLower)) continue;
      if (midLower) lockedModelIds.add(midLower);
      let fam = lockedFamilyMap.get(key);
      if (!fam) {
        const elementEl = matchGemini4Element(baseName, opt.modelId || '');
        const elementSymbol = elementEl ? elementEl.symbol : '';
        const spec = elementSymbol ? getSpec(elementSymbol) : null;
        fam = {
          id: slugFromBaseName(baseName) || key,
          baseName,
          category: classifyCategory(baseName, elementEl),
          elementSymbol,
          variants: [],
          isSelected: false,
          selectedEffortId: '',
          selectedOption: null,
          isDefault: false,
          defaultEffortId: '',
          defaultOption: null,
          tagTitle: String(opt.tagTitle || '').trim(),
          tagDescription: String(opt.tagDescription || '').trim(),
          modelIdBase: spec?.slug || slugFromBaseName(baseName),
          spec,
          inAntigravity: true,
          disabled: true,
          isPlanLocked: true,
        };
        lockedFamilyMap.set(key, fam);
        lockedFamilies.push(fam);
      } else {
        if (!fam.tagTitle && opt.tagTitle) fam.tagTitle = String(opt.tagTitle).trim();
        if (!fam.tagDescription && opt.tagDescription) fam.tagDescription = String(opt.tagDescription).trim();
      }
    }

    return {
      families,
      lockedFamilies,
      totalSelectableCount,
      totalLockedCount: lockedFamilies.length,
    };
  }

  function resolveOrchestratorTabModel(fiberProps, hostPrefHint) {
    const orchState = resolveOrchestratorState(fiberProps?.modelOptions, fiberProps?.selectedModel);
    const rawPlanners = Array.isArray(fiberProps?.orchestratorPlanners) ? fiberProps.orchestratorPlanners : [];
    const rawExecutors = Array.isArray(fiberProps?.orchestratorExecutors) ? fiberProps.orchestratorExecutors : [];
    const hasSelectFn = typeof fiberProps?.orchestratorPick?.select === 'function';

    if (!rawPlanners.length || !hasSelectFn) {
      return {
        enhanced: false,
        orchState,
        isOrchestratorActive: orchState.isOrchestrator,
        canEnterOrchestrator: Boolean(orchState.available),
        activePlanner: null,
        defaultPlanner: null,
        isUsingDefaultPlanner: false,
        plannerFamilies: [],
        lockedPlannerFamilies: [],
        executorFamilies: [],
        executorCount: 0,
      };
    }

    const selectableRawPlanners = rawPlanners.filter((p) => !isNonSelectableModelOption(p) && hasValidPlannerValue(p));
    const defaultPlanner =
      fiberProps?.orchestratorDefaultPlanner && !isNonSelectableModelOption(fiberProps.orchestratorDefaultPlanner)
        ? fiberProps.orchestratorDefaultPlanner
        : null;
    const activePlanner = resolveOrchestratorPlanner(
      selectableRawPlanners,
      fiberProps.orchestratorPick,
      defaultPlanner,
      hostPrefHint
    );
    const plannersGrouped = groupOrchestratorModels(rawPlanners, {
      activeOption: activePlanner,
      defaultOption: defaultPlanner,
      indexMap: fiberProps.orchestratorPlannerIndex,
      requireValue: true,
    });

    if (plannersGrouped.families.length === 0 && plannersGrouped.lockedFamilies.length === 0) {
      return {
        enhanced: false,
        orchState,
        isOrchestratorActive: orchState.isOrchestrator,
        canEnterOrchestrator: Boolean(orchState.available),
        activePlanner: null,
        defaultPlanner: null,
        isUsingDefaultPlanner: false,
        plannerFamilies: [],
        lockedPlannerFamilies: [],
        executorFamilies: [],
        executorCount: 0,
      };
    }

    const executorsGrouped = groupOrchestratorModels(rawExecutors, { requireValue: false });
    const pickVal = fiberProps?.orchestratorPick?.model;
    const isExplicitPick = pickVal !== undefined && pickVal !== null && pickVal !== 0;
    const isUsingDefaultPlanner = Boolean(
      activePlanner && defaultPlanner && isSameOption(activePlanner, defaultPlanner) && !isExplicitPick
    );

    return {
      enhanced: true,
      orchState,
      isOrchestratorActive: orchState.isOrchestrator,
      canEnterOrchestrator: Boolean(orchState.available),
      activePlanner,
      defaultPlanner,
      isUsingDefaultPlanner,
      plannerFamilies: plannersGrouped.families,
      lockedPlannerFamilies: plannersGrouped.lockedFamilies,
      executorFamilies: executorsGrouped.families,
      executorCount: executorsGrouped.totalSelectableCount,
    };
  }

  function classifyCategory(baseName, elementEl) {
    if (elementEl) return 'gemini4';
    const lower = String(baseName || '').toLowerCase();
    if (/\borchestrator\b/.test(lower)) return 'orchestrator';
    if (/\bgemini\b/.test(lower)) return 'gemini';
    if (/\bclaude\b/.test(lower)) return 'claude';
    return 'other';
  }

  function slugFromBaseName(baseName) {
    return String(baseName || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function isSameOption(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.value !== undefined && b.value !== undefined && a.value === b.value) return true;
    if (a.modelId && b.modelId && a.modelId === b.modelId) return true;
    if (a.label && b.label && a.label === b.label) return true;
    return false;
  }

  function groupModelOptions(modelOptions, selectedModel, extraLockedOptions) {
    const opts = Array.isArray(modelOptions) ? modelOptions : [];
    const extraLocked = Array.isArray(extraLockedOptions) ? extraLockedOptions : [];
    const familyMap = new Map();
    const availableModelIds = new Set();
    const families = [];
    const disabledBySymbol = Object.create(null);
    const rawLockedCandidates = [];

    const recordNonSelectable = (opt, baseName) => {
      const planLocked = isPlanLockedOption(opt);
      const disabledEl = matchGemini4Element(baseName, opt.modelId || '');
      if (disabledEl && !disabledBySymbol[disabledEl.symbol]) {
        disabledBySymbol[disabledEl.symbol] = {
          baseName,
          tagTitle: String(opt.tagTitle || '').trim(),
          tagDescription: String(opt.tagDescription || '').trim(),
          modelId: String(opt.modelId || ''),
          isPlanLocked: planLocked,
        };
      }
      if (planLocked) {
        rawLockedCandidates.push({ opt, baseName });
      }
    };

    for (const opt of opts) {
      if (!opt || typeof opt !== 'object') continue;
      const label = String(opt.label || opt.modelId || '').trim();
      if (!label) continue;
      const parsed = parseOptionEffort(label);
      const baseName = parsed.base || label;
      if (isNonSelectableModelOption(opt)) {
        recordNonSelectable(opt, baseName);
        continue;
      }
      const midLower = String(opt.modelId || '').trim().toLowerCase();
      if (midLower) availableModelIds.add(midLower);
      const key = baseName.toLowerCase();
      let fam = familyMap.get(key);
      if (!fam) {
        const elementEl = matchGemini4Element(baseName, opt.modelId || '');
        const elementSymbol = elementEl ? elementEl.symbol : '';
        const spec = elementSymbol ? getSpec(elementSymbol) : null;
        fam = {
          id: slugFromBaseName(baseName) || key,
          baseName,
          category: classifyCategory(baseName, elementEl),
          elementSymbol,
          variants: [],
          isSelected: false,
          selectedEffortId: '',
          selectedOption: null,
          tagTitle: String(opt.tagTitle || '').trim(),
          tagDescription: String(opt.tagDescription || '').trim(),
          modelIdBase: spec?.slug || slugFromBaseName(baseName),
          spec,
          inAntigravity: true,
        };
        familyMap.set(key, fam);
        families.push(fam);
      }

      if (!fam.tagTitle && opt.tagTitle) fam.tagTitle = String(opt.tagTitle).trim();
      if (!fam.tagDescription && opt.tagDescription) fam.tagDescription = String(opt.tagDescription).trim();

      const variant = {
        effortId: parsed.effortId || 'default',
        effortDisplay: parsed.effortDisplay || '',
        label,
        modelId: String(opt.modelId || ''),
        option: opt,
      };
      fam.variants.push(variant);

      if (isSameOption(opt, selectedModel)) {
        fam.isSelected = true;
        fam.selectedEffortId = variant.effortId;
        fam.selectedOption = opt;
      }
    }

    for (const opt of extraLocked) {
      if (!opt || typeof opt !== 'object') continue;
      const label = String(opt.label || opt.modelId || '').trim();
      if (!label) continue;
      const parsed = parseOptionEffort(label);
      const baseName = parsed.base || label;
      const midLower = String(opt.modelId || '').trim().toLowerCase();
      if (familyMap.has(baseName.toLowerCase())) continue;
      if (midLower && availableModelIds.has(midLower)) continue;
      if (isNonSelectableModelOption(opt)) {
        recordNonSelectable(opt, baseName);
      }
    }

    const lockedFamilyMap = new Map();
    const lockedModelIds = new Set();
    const lockedFamilies = [];
    for (const { opt, baseName } of rawLockedCandidates) {
      const key = baseName.toLowerCase();
      const midLower = String(opt.modelId || '').trim().toLowerCase();
      if (familyMap.has(key)) continue;
      if (midLower && availableModelIds.has(midLower)) continue;
      if (midLower && lockedModelIds.has(midLower)) continue;
      if (midLower) lockedModelIds.add(midLower);
      let fam = lockedFamilyMap.get(key);
      if (!fam) {
        const elementEl = matchGemini4Element(baseName, opt.modelId || '');
        const elementSymbol = elementEl ? elementEl.symbol : '';
        const spec = elementSymbol ? getSpec(elementSymbol) : null;
        fam = {
          id: slugFromBaseName(baseName) || key,
          baseName,
          category: classifyCategory(baseName, elementEl),
          elementSymbol,
          variants: [],
          isSelected: false,
          selectedEffortId: '',
          selectedOption: null,
          tagTitle: String(opt.tagTitle || '').trim(),
          tagDescription: String(opt.tagDescription || '').trim(),
          modelIdBase: spec?.slug || slugFromBaseName(baseName),
          spec,
          inAntigravity: true,
          disabled: true,
          isPlanLocked: true,
        };
        lockedFamilyMap.set(key, fam);
        lockedFamilies.push(fam);
      } else {
        if (!fam.tagTitle && opt.tagTitle) fam.tagTitle = String(opt.tagTitle).trim();
        if (!fam.tagDescription && opt.tagDescription) fam.tagDescription = String(opt.tagDescription).trim();
      }
    }

    for (const fam of families) {
      fam.variants.sort((a, b) => {
        const oa = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, a.effortId) ? EFFORT_ORDER[a.effortId] : 99;
        const ob = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, b.effortId) ? EFFORT_ORDER[b.effortId] : 99;
        return oa - ob;
      });
    }

    const bySymbol = Object.create(null);
    for (const fam of families) {
      if (fam.elementSymbol && !bySymbol[fam.elementSymbol]) {
        bySymbol[fam.elementSymbol] = fam;
      }
    }

    const orchBySymbol = Object.create(null);
    let selectedOrchSymbol = '';
    for (const opt of opts) {
      const parsedOrch = parseOrchestratorOption(opt);
      if (!parsedOrch || !parsedOrch.elementSymbol) continue;
      if (!orchBySymbol[parsedOrch.elementSymbol]) {
        orchBySymbol[parsedOrch.elementSymbol] = parsedOrch.option;
      }
      if (isSameOption(parsedOrch.option, selectedModel)) {
        selectedOrchSymbol = parsedOrch.elementSymbol;
      }
    }

    const tiles = PERIODIC_ELEMENTS.map((el) => {
      const fam = !el.isRange && el.symbol ? bySymbol[el.symbol] || null : null;
      const spec = !el.isRange && el.symbol ? getSpec(el.symbol) : null;
      const disabledInfo = !fam && !el.isRange && el.symbol ? disabledBySymbol[el.symbol] || null : null;
      const orchestratorOption = !el.isRange && el.symbol ? orchBySymbol[el.symbol] || null : null;
      const isOrchestratorSelected = Boolean(orchestratorOption && selectedOrchSymbol === el.symbol);
      const isAvailableInHost = Boolean(fam);
      const isDisabledInHost = Boolean(disabledInfo);
      const isLaunched = Boolean(fam || disabledInfo || spec);
      const isRetired = Boolean(spec?.deprecated && !fam && !disabledInfo);
      const isPreviewOnly = Boolean((spec || disabledInfo) && !fam);
      const isSubscriptionLocked = Boolean((spec || disabledInfo) && !fam && !isRetired && (disabledInfo || spec?.paid));
      const theme = spec ? spec.theme : isLaunched ? 'hydrogen' : '';
      return {
        ...el,
        family: fam,
        spec,
        disabledInfo,
        orchestratorOption,
        isOrchestratorSelected,
        theme,
        isLaunched,
        isRetired,
        isAvailableInHost,
        isDisabledInHost,
        isPreviewOnly,
        isSubscriptionLocked,
        isHero: Boolean(spec?.isHero),
        isNew: Boolean(spec?.isNew || fam?.tagTitle === 'New'),
        isSelected: Boolean(fam?.isSelected || isOrchestratorSelected),
      };
    });

    let releasedCount = 0;
    let availableCount = 0;
    for (const t of tiles) {
      if (t.isLaunched) releasedCount++;
      if (t.isAvailableInHost) availableCount++;
    }

    return {
      families,
      lockedFamilies,
      bySymbol,
      tiles,
      releasedCount,
      availableCount,
    };
  }

  function pickPreferredVariant(family, currentEffortId) {
    if (!family || family.disabled || family.isPlanLocked || !Array.isArray(family.variants) || family.variants.length === 0) {
      return null;
    }
    const selectable = family.variants.filter((v) => v && !isNonSelectableModelOption(v.option));
    if (selectable.length === 0) return null;
    if (family.selectedOption) {
      const exact = selectable.find((v) => isSameOption(v.option, family.selectedOption));
      if (exact) return exact;
    }
    const cur = String(currentEffortId || '').toLowerCase();
    if (cur) {
      const hit = selectable.find((v) => v.effortId === cur);
      if (hit) return hit;
    }
    const highHit = selectable.find((v) => v.effortId === 'high');
    if (highHit) return highHit;
    const medHit = selectable.find((v) => v.effortId === 'medium');
    if (medHit) return medHit;
    return selectable[0];
  }

  function filterModelFamilies(families, tabId, query) {
    const list = Array.isArray(families) ? families : [];
    const tab = String(tabId || 'all').toLowerCase();
    const q = String(query || '').trim().toLowerCase();

    return list.filter((fam) => {
      if (tab === 'gemini') {
        if (fam.category !== 'gemini4' && fam.category !== 'gemini') return false;
      } else if (tab === 'orchestrator') {
        if (fam.category !== 'orchestrator') return false;
      } else if (tab === 'claude') {
        if (fam.category !== 'claude') return false;
      } else if (tab === 'other') {
        if (fam.category !== 'other') return false;
      }

      if (!q) return true;
      const variants = Array.isArray(fam.variants) ? fam.variants : [];
      const haystack = [
        fam.baseName,
        fam.modelIdBase,
        fam.tagTitle,
        fam.tagDescription,
        fam.spec?.title,
        fam.spec?.slug,
        fam.spec?.desc,
        ...variants.map((v) => `${v.label} ${v.modelId}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  function buildPeriodicSyncPrompt(lang) {
    const l = String(lang || '').trim();
    const knownSymbols = Object.keys(getEffectiveSpecs()).join(', ');
    if (/^zh/i.test(l) || l === 'yue') {
      return [
        '请帮我更新 Antigravity 的 Gemini 4 元素周期表模型选择器：',
        '1. 使用内置浏览器打开 Google AI Studio（https://aistudio.google.com/），点开模型选择面板中的「The Periodic Table of Gemini 4」元素周期表；',
        `2. 分别在浅色与深色主题下检查所有已点亮元素（当前已收录：${knownSymbols}），抓取所有新增元素以及已有元素的变动信息：元素符号、原子序数、模型名称与 slug、是否 New / 3D 翻转主推（isHero）、是否付费/订阅限制（paid）、简介、上下文窗口、计费价格、发布日期，以及每个新元素在明暗主题下的专属色（--tile-bg、--tile-edge-lip、--tile-symbol-ink、--tile-num-ink、--tile-pip）；`,
        '3. 如果本机已克隆 `agy-claude-studio` 源码仓库（例如当前工作区），优先更新仓库中的 src/periodic-core.js（GEMINI4_SPECS）与 src/styles/periodic-selector.css（.ag-cs-ps-theme-<name> 明暗两套配色），运行 `npm test`，再按原目录层级将更新后的文件同步到原生插件目录 `~/.gemini/config/plugins/agy-claude-studio/`；',
        '4. 如果本机仅安装了原生插件或独立安装包，则直接更新插件目录中的 src/periodic-core.js 与 src/styles/periodic-selector.css 即可自动触发热更新生效。',
      ].join('\n');
    }
    return [
      'Please update my Antigravity Gemini 4 Periodic Table model selector:',
      '1. Use the built-in browser to open Google AI Studio (https://aistudio.google.com/) and open "The Periodic Table of Gemini 4" model picker.',
      `2. Inspect every lit element tile under both light and dark themes (currently recorded: ${knownSymbols}) and extract all newly released elements and any updates to existing ones: element symbol, atomic number, model title and slug, New / 3D hero flip flag (isHero), paid/subscription lock flag (paid), description, context window, pricing, release date, and light/dark theme tile colors (--tile-bg, --tile-edge-lip, --tile-symbol-ink, --tile-num-ink, --tile-pip).`,
      '3. If a local `agy-claude-studio` source repository is available (such as the active workspace), update GEMINI4_SPECS in its src/periodic-core.js and add/update the corresponding light and dark .ag-cs-ps-theme-<name> rules in src/styles/periodic-selector.css, run `npm test`, then deploy the updated files preserving subdirectory paths to `~/.gemini/config/plugins/agy-claude-studio/`.',
      '4. Otherwise, directly update src/periodic-core.js and src/styles/periodic-selector.css inside the installed `agy-claude-studio` plugin directory to trigger hot-reload.',
    ].join('\n');
  }

  return {
    PERIODIC_ELEMENTS,
    GEMINI4_SPECS,
    setDynamicSpecs,
    getEffectiveSpecs,
    getSpec,
    parseOptionEffort,
    matchGemini4Element,
    isNonSelectableModelOption,
    isPlanLockedOption,
    isSameOption,
    findLiveSelectableOption,
    findLiveSelectablePlanner,
    collectPlanLockedOptions,
    parseOrchestratorOption,
    resolveOrchestratorState,
    resolveOrchestratorPlanner,
    findMatchingOrchestratorPlanner,
    resolveOrchestratorOptionForPlanner,
    groupOrchestratorModels,
    resolveOrchestratorTabModel,
    computeOrchestratorToggleTarget,
    groupModelOptions,
    pickPreferredVariant,
    filterModelFamilies,
    buildPeriodicSyncPrompt,
  };
});
