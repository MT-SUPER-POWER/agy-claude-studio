    function isUsageStatsOn(cfg) {
      if (typeof cfg?.usageStatsEnabled === 'boolean') return cfg.usageStatsEnabled;
      if (typeof cfg?.usageMonitorCompat === 'boolean') return !cfg.usageMonitorCompat;
      return true;
    }

    function getEffectivePinRightPane(cfg) {
      if (cfg && (cfg.pinRightPane === 'off' || cfg.pinRightPane === 'usage-monitor')) {
        return 'off';
      }
      if (cfg && cfg.pinRightPane === 'studio') {
        return 'studio';
      }
      if (typeof cfg?.pinUsageMonitorPane === 'boolean') {
        return 'off';
      }
      return 'studio';
    }

    const ATTACHED_SUB_KEYS = new Set([
      'sidebarGlassOpacity',
      'placeholderStyle',
      'effortDockPill',
      'effortAccent',
      'orchestratorCompactIcon',
      'compactPreset',
      'footerLayout',
      'cacheTtlHint',
      'ringMode',
      'quotaCycleMode',
      'quotaRingStyle',
      'quotaAutoWarmup',
      'nativeContextRing',
      'ringOrder',
      'turnBadgeHeatBar',
      'turnBadgeHeatMode',
      'hudTopBarMode',
      'hudTopBarQuota',
      'hudTopBarQuotaLabel',
      'thoughtAutoExpand',
    ]);

    function isRowCollapsedByParent(key, cfg) {
      if (key === 'sidebarGlassOpacity') return cfg?.glassEffect === false;
      if (key === 'placeholderStyle') return cfg?.composerRestyle === false;
      if (key === 'effortDockPill') return cfg?.effortSliderStyle === 'off' || cfg?.composerRestyle === false;
      if (key === 'effortAccent') return cfg?.effortSliderStyle !== 'claude';
      if (key === 'orchestratorCompactIcon') return cfg?.orchestratorSwitch === false;
      if (key === 'compactPreset') return cfg?.compactEnhance === false;
      if (key === 'pluginPageTranslate') return cfg?.language === 'en';
      if (HUD_CHILD_KEYS.has(key) && !isUsageStatsOn(cfg)) return true;
      if (key === 'footerLayout' || key === 'cacheTtlHint' || key === 'ringMode') return cfg?.inlineStats === false;
      if (key === 'quotaCycleMode') {
        const effRing = cfg?.ringMode || 'quota';
        return cfg?.inlineStats === false
          || (effRing !== 'quota' && effRing !== 'quota-used');
      }
      if (key === 'quotaRingStyle') {
        const effRing = cfg?.ringMode || 'quota';
        return cfg?.inlineStats === false
          || (effRing !== 'quota' && effRing !== 'quota-used')
          || (cfg?.quotaCycleMode && cfg.quotaCycleMode !== 'auto');
      }
      if (key === 'quotaAutoWarmup') {
        const effRing = cfg?.ringMode || 'quota';
        return cfg?.inlineStats === false
          || (effRing !== 'quota' && effRing !== 'quota-used');
      }
      if (key === 'nativeContextRing') {
        return cfg?.inlineStats === false
          || cfg?.ringMode === 'off';
      }
      if (key === 'ringOrder') {
        return cfg?.inlineStats === false
          || cfg?.ringMode === 'off'
          || cfg?.nativeContextRing === 'hide'
          || cfg?.nativeContextRing === false;
      }
      if (key === 'turnBadgeHeatBar') return cfg?.turnBadges === false;
      if (key === 'turnBadgeHeatMode') return cfg?.turnBadges === false || cfg?.turnBadgeHeatBar !== true;
      if (key === 'hudTopBarMode' || key === 'hudTopBarQuota') return cfg?.hudTopBar !== true;
      if (key === 'hudTopBarQuotaLabel') return cfg?.hudTopBar !== true || cfg?.hudTopBarQuota === false;
      if (key === 'thoughtAutoExpand') return cfg?.thoughtTranslate === false || !cfg?.thoughtAutoTranslate;
      return false;
    }

    function isRowDimmed(key, cfg) {
      if (key === 'sidebarGlassOpacity' && cfg?.glassEffect === false) return true;
      if (key === 'placeholderStyle' && cfg?.composerRestyle === false) return true;
      if (key === 'effortDockPill' && (cfg?.effortSliderStyle === 'off' || cfg?.composerRestyle === false)) return true;
      if (key === 'orchestratorCompactIcon' && (cfg?.orchestratorSwitch === false || cfg?.composerRestyle === false)) return true;
      if (key === 'homeRipple' && cfg?.homeLayout === 'off') return true;
      if (key === 'pluginPageTranslate' && cfg?.language === 'en') return true;
      if (key === 'effortAccent' && cfg.effortSliderStyle !== 'claude') return true;
      if (key === 'compactPreset' && cfg.compactEnhance === false) return true;
      if (HUD_CHILD_KEYS.has(key) && !isUsageStatsOn(cfg)) return true;
      if (key === 'footerLayout' && (cfg.inlineStats === false || cfg.composerRestyle === false)) return true;
      if ((key === 'cacheTtlHint' || key === 'ringMode') && cfg.inlineStats === false) return true;
      if (
        key === 'quotaCycleMode' &&
        (cfg.inlineStats === false ||
          ((cfg.ringMode || 'quota') !== 'quota' && (cfg.ringMode || 'quota') !== 'quota-used'))
      ) return true;
      if (
        key === 'quotaRingStyle' &&
        (cfg.inlineStats === false ||
          ((cfg.ringMode || 'quota') !== 'quota' && (cfg.ringMode || 'quota') !== 'quota-used') ||
          (cfg.quotaCycleMode && cfg.quotaCycleMode !== 'auto'))
      ) return true;
      if (
        key === 'quotaAutoWarmup' &&
        (cfg.inlineStats === false ||
          ((cfg.ringMode || 'quota') !== 'quota' && (cfg.ringMode || 'quota') !== 'quota-used'))
      ) return true;
      if (
        key === 'nativeContextRing' &&
        (cfg.inlineStats === false ||
          cfg.ringMode === 'off')
      ) return true;
      if (
        key === 'ringOrder' &&
        (cfg.inlineStats === false ||
          cfg.composerRestyle === false ||
          cfg.ringMode === 'off' ||
          cfg.nativeContextRing === 'hide' ||
          cfg.nativeContextRing === false)
      ) return true;
      if (key === 'turnBadgeHeatBar' && cfg?.turnBadges === false) return true;
      if (key === 'turnBadgeHeatMode' && (cfg?.turnBadges === false || cfg?.turnBadgeHeatBar !== true)) return true;
      if ((key === 'hudTopBarMode' || key === 'hudTopBarQuota') && cfg.hudTopBar !== true) return true;
      if (key === 'hudTopBarQuotaLabel') return cfg?.hudTopBar !== true || cfg?.hudTopBarQuota === false;
      if (key === 'thoughtAutoExpand' && (cfg.thoughtTranslate === false || !cfg.thoughtAutoTranslate)) return true;
      return false;
    }

    function getOptionLabel(items, key, value) {
      const opts = items?.[key]?.[2];
      if (!Array.isArray(opts)) return String(value || '');
      const found = opts.find(([v]) => v === value);
      return found ? found[1] : String(value || '');
    }

    function paletteFamily(palette) {
      return (palette || 'claude').replace(/-dark$/, '');
    }

    function paletteMode(palette, followSystem = false) {
      if (followSystem) return 'system';
      return palette?.endsWith('-dark') ? 'dark' : 'light';
    }

    function hasSmartRenameControls() {
      return typeof smartRenameState !== 'undefined' && !smartRenameState.unavailable &&
        typeof updateSmartRenameConfig === 'function' && typeof formatSmartRenameSummary === 'function' &&
        typeof buildSmartRenameControls === 'function' && typeof syncSmartRenameCluster === 'function';
    }

    function getGroupBadgeInfo(groupId, cfg, t, statsOn) {
      if (groupId === 'basics') {
        const family = getOptionLabel(t.items, 'palette', paletteFamily(cfg.palette));
        const mode = getOptionLabel(t.items, 'paletteMode', paletteMode(cfg.palette, cfg.paletteFollowSystem));
        const pal = cfg.palette === 'host' ? family : `${family} · ${mode}`;
        const homeLbl = getOptionLabel(t.items, 'homeLayout', cfg.homeLayout || 'studio');
        return { text: `${pal} · ${homeLbl}`, cls: '' };
      }
      if (groupId === 'translation') {
        const langVal = cfg.language || 'zh-CN';
        const langLbl = getOptionLabel(t.items, 'language', langVal);
        const showPageTr = langVal !== 'en' && cfg.pluginPageTranslate !== false && t.pageTranslateOnShort;
        return { text: showPageTr ? `${langLbl} · ${t.pageTranslateOnShort}` : langLbl, cls: '' };
      }
      if (groupId === 'appearance') {
        const flags = [
          cfg.glassEffect !== false,
          Boolean(cfg.composerRestyle),
          Boolean(cfg.sidebarRestyle),
          cfg.sidebarPolish === true,
          cfg.sidebarEmptyCollapse === true,
          Boolean(cfg.composerRestyle) && cfg.placeholderStyle !== 'host',
          cfg.logoInk !== 'host',
          Boolean(cfg.periodicSelector),
          cfg.effortSliderStyle !== 'off',
        ];
        const on = flags.filter(Boolean).length;
        return { text: t.activeRatioBadge(on, flags.length), cls: '' };
      }
      if (groupId === 'motion') {
        const flags = [
          cfg.mascot === 'crab',
          Boolean(cfg.smoothCaret),
          cfg.homeLayout !== 'off' && Boolean(cfg.homeRipple),
          cfg.geminiLoader !== false,
        ];
        const on = flags.filter(Boolean).length;
        return { text: t.activeRatioBadge(on, flags.length), cls: '' };
      }
      if (groupId === 'efficiency') {
        const flags = [
          cfg.stepTimelineStyle !== 'off',
          cfg.workedForSummary !== false,
          cfg.orchestratorSwitch !== false,
          cfg.toolbarPluginPin !== false,
          isAnyContextMenuOn(cfg),
          cfg.compactChatLayout === true,
          cfg.windowUnreadBadge === true,
          cfg.conversationFork !== false,
          cfg.quotaAutoRetry !== false,
          cfg.compactEnhance !== false,
          ...(hasSmartRenameControls() ? [cfg.smartRenameMenu !== false || smartRenameState.autoMode !== 'off'] : []),
        ];
        const on = flags.filter(Boolean).length;
        return { text: t.activeRatioBadge(on, flags.length), cls: '' };
      }
      if (groupId === 'telemetry') {
        return statsOn
          ? { text: t.statsOnBadge, cls: 'is-compat' }
          : { text: t.statsOffBadge, cls: '' };
      }
      if (groupId === 'thought') {
        const flags = [
          cfg.thoughtTranslate !== false,
          cfg.thoughtTranslate !== false && Boolean(cfg.thoughtAutoTranslate) && Boolean(cfg.thoughtAutoExpand),
        ];
        const on = flags.filter(Boolean).length;
        return { text: t.activeRatioBadge(on, flags.length), cls: '' };
      }
      if (groupId === 'labs') {
        const labsDef = GROUP_DEFS.find((g) => g.id === 'labs');
        if (!labsDef || labsDef.keys.length === 0) {
          return { text: t.countBadge(0), cls: '' };
        }
        return { text: t.countBadge(labsDef.keys.length), cls: '' };
      }
      return { text: t.countBadge(0), cls: '' };
    }

    let lastFormRenderKey = '';
    let compactDraftDirty = false;
    let compactDraftValue = null;
    let sidebarGlassDragging = false;
    let sidebarGlassDraftOpacity = null;
    let i18nPacksExpanded = false;

    const AI_TR_DEFAULT_MODELS = [
      { id: 'gemma-4-26b-a4b-it', label: 'Gemma 4 26B MoE' },
      { id: 'gemma-4-31b-it', label: 'Gemma 4 31B' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
      { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
    ];

