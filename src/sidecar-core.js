(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsSidecarCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const SWARM_URL_PREFIX = 'plugin://swarm--';

  // Width is in CSS pixels. The stored user preference is independent of both
  // the iframe's measured floor and any temporary host-space constraint.
  const DOCK_FALLBACK_MIN = 250;
  const DOCK_MAX_MIN = 340;
  const DOCK_DEFAULT_WIDTH = 310;
  const DOCK_MAX_WIDTH = 480;

  function clampDockMinWidth(measured, chrome = 0) {
    if (!Number.isFinite(measured) || measured <= 0) return DOCK_FALLBACK_MIN;
    const extra = Number.isFinite(chrome) ? Math.max(0, chrome) : 0;
    return Math.min(DOCK_MAX_MIN, Math.max(DOCK_FALLBACK_MIN, Math.ceil(measured + extra)));
  }

  function clampPinnedDockWidth(preferred, splitWidth, soloMode, measured, chrome) {
    const floor = clampDockMinWidth(measured, chrome);
    const wanted = Number.isFinite(preferred) ? Math.round(preferred) : DOCK_DEFAULT_WIDTH;
    const reserved = soloMode ? 340 : 340 + 308; // main chat, and optional native aux
    const budget = Number.isFinite(splitWidth) ? Math.max(0, Math.floor(splitWidth) - reserved) : 0;
    return Math.min(budget, DOCK_MAX_WIDTH, Math.max(floor, wanted));
  }

  // Trust the host-owned slot identity/URL, never the message or a hostname
  // merely containing the plugin name. Loopback ports must match on both URLs.
  function dockWidthTargetOrigin(iframeUrl, slotUrl, sidecarId) {
    if (sidecarId !== 'agy-claude-studio/studio') return null;
    function studioOrigin(raw) {
      const u = new URL(raw);
      if (u.username || u.password) return null;
      if (u.protocol === 'plugin:' && !u.port && /^agy-claude-studio--studio(?:-[0-9]+)?$/.test(u.hostname)) {
        // Chromium may register plugin: as a standard scheme. Only its exact
        // serialized origin can reply; an opaque "null" sender never matches.
        return 'plugin://' + u.hostname;
      }
      if (/^https?:$/.test(u.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
          (u.pathname === '/' || /^\/agy-claude-studio--studio(?:\/|$)/.test(u.pathname))) return u.origin;
      return null;
    }
    try {
      const expected = studioOrigin(slotUrl);
      if (!expected || studioOrigin(iframeUrl) !== expected) return null;
      // On a slugless loopback mount both independently supplied paths must be root.
      if ((new URL(slotUrl).pathname === '/') !== (new URL(iframeUrl).pathname === '/') &&
          /^https?:/.test(expected)) return null;
      return expected;
    } catch { return null; }
  }

  // User-generated content & identifiers in Swarm Board sidecar:
  // protected from prose translation while still allowing nested buttons/controls.
  const SWARM_CONTENT_SELECTORS = Object.freeze([
    '.msg-body',
    '.msg-author',
    '.msg-to',
    '.chip-name',
    '.node-label',
    '.ov-who',
    '#swarm-title',
    '#ov-frame',
    '#raw',
    '.o2-goal b',
    '.o2-goal p',
    '.o2-runt',
    '.o2-runnote',
    '.o2-runsum',
    '.o2-tht b',
    '.o2-tt',
    '.o2-askb b',
    '.o2-askl',
    '.o2-rcap',
    '.o2-mauth',
    '.o2-mrole',
    '.o2-mnow',
    '.o2-sttxt',
    '.gif-modal-title',
  ]);

  // Timestamp containers in Swarm Board sidecar: relative time rules only.
  const SWARM_NAME_SELECTORS = Object.freeze(['.ts', '.o2-mts', '.o2-rwhen']);

  // Allow translating <option> labels inside Swarm's native <select> filters.
  const SWARM_CONTROL_SELECTORS = Object.freeze(['select option']);

  const SWARM_EXTRA_RULES = Object.freeze({
    'zh-CN': [
      ['^From ([^\\s]+)$', '', '来自 $1'],
      ['^To ([^\\s]+)$', '', '发给 $1'],
      ['^#([^\\s]+) is archived: this addresses nobody$', '', '#$1 已归档：此消息不会送达任何人'],
      ['^Everyone in #([^\\s]+)$', '', '#$1 中的所有人'],
      ['^Posted in #([^\\s]+); click to show only #([^\\s]+)$', '', '发布于 #$1；点击仅显示 #$2'],
    ],
    'zh-TW': [
      ['^From ([^\\s]+)$', '', '來自 $1'],
      ['^To ([^\\s]+)$', '', '發給 $1'],
      ['^#([^\\s]+) is archived: this addresses nobody$', '', '#$1 已封存：此訊息不會送達任何人'],
      ['^Everyone in #([^\\s]+)$', '', '#$1 中的所有人'],
      ['^Posted in #([^\\s]+); click to show only #([^\\s]+)$', '', '發佈於 #$1；點擊僅顯示 #$2'],
    ],
    yue: [
      ['^From ([^\\s]+)$', '', '來自 $1'],
      ['^To ([^\\s]+)$', '', '發畀 $1'],
      ['^#([^\\s]+) is archived: this addresses nobody$', '', '#$1 已經封存：呢條訊息唔會送到畀任何人'],
      ['^Everyone in #([^\\s]+)$', '', '#$1 入面所有人'],
      ['^Posted in #([^\\s]+); click to show only #([^\\s]+)$', '', '發喺 #$1；撳一下淨係睇 #$2'],
    ],
    ja: [
      ['^From ([^\\s]+)$', '', '送信者: $1'],
      ['^To ([^\\s]+)$', '', '宛先: $1'],
      ['^#([^\\s]+) is archived: this addresses nobody$', '', '#$1 はアーカイブ済みのため誰にも届きません'],
      ['^Everyone in #([^\\s]+)$', '', '#$1 の全員'],
      ['^Posted in #([^\\s]+); click to show only #([^\\s]+)$', '', '#$1 に投稿；クリックで #$2 のみ表示'],
    ],
  });

  function isSidecarLocation(loc) {
    if (!loc || typeof loc !== 'object') return false;
    const protocol = typeof loc.protocol === 'string' ? loc.protocol.toLowerCase() : '';
    const href = typeof loc.href === 'string' ? loc.href.toLowerCase() : '';
    return protocol === 'plugin:' || href.startsWith('plugin://');
  }

  function isSwarmSidecarUrl(url) {
    return typeof url === 'string' && url.toLowerCase().startsWith(SWARM_URL_PREFIX);
  }

  function getSwarmExtraRules(lang) {
    return SWARM_EXTRA_RULES[lang] || [];
  }

  function mountSidecar(initialConfig, decodeDelta) {
    const VERSION = 2;
    const CODE_HASH = initialConfig?.codeHash || '';
    const win = typeof window !== 'undefined' ? window : globalThis;
    const doc = typeof document !== 'undefined' ? document : null;
    const i18nCore = globalThis.__agCsI18nCore;
    const i18nLocales = globalThis.__agCsLocales;

    if (
      win.__agClaudeStudio &&
      win.__agClaudeStudio.sidecar === true &&
      win.__agClaudeStudio.version === VERSION &&
      typeof win.__agClaudeStudio.refreshDelta === 'function' &&
      (!CODE_HASH || win.__agClaudeStudio.codeHash === CODE_HASH)
    ) {
      win.__agClaudeStudio.refreshConfig(initialConfig);
      return win.__agClaudeStudio;
    }

    if (win.__agClaudeStudio && typeof win.__agClaudeStudio.destroy === 'function') {
      try {
        win.__agClaudeStudio.destroy();
      } catch {}
      delete win.__agClaudeStudio;
    }
    if (win.__agClaudeStyle && typeof win.__agClaudeStyle.destroy === 'function') {
      try {
        win.__agClaudeStyle.destroy();
      } catch {}
      delete win.__agClaudeStyle;
    }
    if (win.__agCsI18n && typeof win.__agCsI18n.destroy === 'function') {
      try {
        win.__agCsI18n.destroy();
      } catch {}
      delete win.__agCsI18n;
    }

    const normalize =
      i18nCore && typeof i18nCore.normalizeLanguage === 'function'
        ? i18nCore.normalizeLanguage
        : (v) => (typeof v === 'string' && v ? v : 'zh-CN');

    const collectOptOut = (cfg) => [
      ...(Array.isArray(cfg?.i18nOptOutSelectors) ? cfg.i18nOptOutSelectors : []),
      ...(Array.isArray(cfg?.i18nIgnoreSelectors) ? cfg.i18nIgnoreSelectors : []),
    ];

    const resolvePackOverride = (cfg) =>
      cfg?.i18nPackOverride &&
      typeof cfg.i18nPackOverride === 'object' &&
      typeof cfg.i18nPackOverride.lang === 'string'
        ? cfg.i18nPackOverride
        : null;

    const computePackKey = (pack, hash) => {
      if (!pack) return 'none';
      if (typeof hash === 'string' && hash) return 'h:' + hash;
      try {
        return 'raw:' + JSON.stringify(pack);
      } catch {
        return 'raw:';
      }
    };

    let base = { ...(initialConfig && typeof initialConfig === 'object' ? initialConfig : {}) };
    let activeI18nPackOverride = resolvePackOverride(base);
    let lastPackKey = computePackKey(
      activeI18nPackOverride,
      activeI18nPackOverride && typeof base.i18nPackHash === 'string' ? base.i18nPackHash : ''
    );
    let disposed = false;

    function resolveActiveLocaleBundle(targetLang) {
      if (
        activeI18nPackOverride &&
        typeof activeI18nPackOverride === 'object' &&
        activeI18nPackOverride.lang === targetLang
      ) {
        return activeI18nPackOverride;
      }
      return i18nLocales && typeof i18nLocales.resolveLocaleBundle === 'function'
        ? i18nLocales.resolveLocaleBundle(targetLang)
        : null;
    }

    const domTranslator =
      i18nCore && i18nLocales && typeof i18nCore.createDomTranslator === 'function'
        ? i18nCore.createDomTranslator(resolveActiveLocaleBundle, {
            content: SWARM_CONTENT_SELECTORS,
            names: SWARM_NAME_SELECTORS,
            controls: SWARM_CONTROL_SELECTORS,
            extraRules: getSwarmExtraRules,
            optOut: collectOptOut(base),
          })
        : null;

    if (domTranslator) {
      win.__agCsI18n = domTranslator;
    }

    let currentLang = normalize(base.language, 'zh-CN');
    let depth = base.translationDepth === 'keep-terms' ? 'keep-terms' : 'full';
    let lastOfficialHostLocale = '';
    let officialLangObserver = null;

    function detectOfficialLocale() {
      return i18nCore && typeof i18nCore.detectOfficialHostLocale === 'function'
        ? i18nCore.detectOfficialHostLocale(win)
        : '';
    }

    function applyConfig(nextBase, forceInitial = false) {
      if (domTranslator && typeof domTranslator.setExtraOptOut === 'function' && !forceInitial) {
        domTranslator.setExtraOptOut(collectOptOut(nextBase), doc);
      }

      const nextPack = resolvePackOverride(nextBase);
      const nextPackHash =
        nextPack && typeof nextBase?.i18nPackHash === 'string' ? nextBase.i18nPackHash : '';
      const nextPackKey = computePackKey(nextPack, nextPackHash);
      const packChanged = nextPackKey !== lastPackKey;
      activeI18nPackOverride = nextPack;
      lastPackKey = nextPackKey;

      const nextLang = normalize(nextBase?.language, 'zh-CN');
      const nextDepth = nextBase?.translationDepth === 'keep-terms' ? 'keep-terms' : 'full';
      const nextOfficialHostLocale = detectOfficialLocale();
      const translatorOfficialLocale = domTranslator?.officialHostLocale || '';
      const officialChanged =
        nextOfficialHostLocale !== lastOfficialHostLocale ||
        (Boolean(domTranslator) && nextOfficialHostLocale !== translatorOfficialLocale);
      const changed = forceInitial || nextLang !== currentLang || nextDepth !== depth || packChanged || officialChanged;
      currentLang = nextLang;
      depth = nextDepth;
      lastOfficialHostLocale = nextOfficialHostLocale;

      if (doc?.documentElement) {
        doc.documentElement.setAttribute('data-ag-cs-lang', currentLang);
      }
      if (changed && domTranslator && doc) {
        domTranslator.setLanguage(currentLang, doc, packChanged || officialChanged, depth);
      }
    }

    applyConfig(base, true);

    const MO = typeof MutationObserver === 'function' ? MutationObserver : doc?.defaultView?.MutationObserver;
    if (typeof MO === 'function' && doc?.documentElement) {
      officialLangObserver = new MO(() => {
        if (disposed) return;
        const nextOfficial = detectOfficialLocale();
        const currentYield = doc?.documentElement?.getAttribute?.('data-ag-cs-i18n-yield') || '';
        const translatorOfficial = domTranslator?.officialHostLocale || '';
        if (
          nextOfficial !== lastOfficialHostLocale ||
          nextOfficial !== currentYield ||
          (Boolean(domTranslator) && nextOfficial !== translatorOfficial)
        ) {
          applyConfig(base);
        }
      });
      try {
        officialLangObserver.observe(doc.documentElement, {
          attributes: true,
          attributeFilter: ['lang'],
        });
      } catch {
        officialLangObserver = null;
      }
    }

    const api = {
      version: VERSION,
      codeHash: CODE_HASH,
      sidecar: true,
      refreshDelta(wire) {
        if (disposed || typeof decodeDelta !== 'function') return false;
        const next = decodeDelta(base, wire, CODE_HASH);
        if (!next) return false;
        base = next;
        applyConfig(base);
        return true;
      },
      refreshConfig(next) {
        if (disposed || !next || typeof next !== 'object') return;
        if (Object.hasOwn(next, '_d')) {
          return api.refreshDelta(next);
        }
        base = { ...base, ...next };
        applyConfig(base);
      },
      getState() {
        return {
          mounted: true,
          sidecar: true,
          language: currentLang,
        };
      },
      destroy() {
        if (disposed) return;
        disposed = true;
        if (officialLangObserver) {
          try {
            officialLangObserver.disconnect();
          } catch {}
          officialLangObserver = null;
        }
        if (domTranslator) {
          try {
            domTranslator.destroy();
          } catch {}
        }
        if (doc?.documentElement) {
          doc.documentElement.removeAttribute('data-ag-cs-lang');
          doc.documentElement.removeAttribute('data-ag-cs-cjk');
          doc.documentElement.removeAttribute('data-ag-cs-i18n-yield');
        }
        if (win.__agCsI18n === domTranslator) {
          delete win.__agCsI18n;
        }
        if (win.__agClaudeStudio === api) {
          delete win.__agClaudeStudio;
        }
      },
    };

    win.__agClaudeStudio = api;
    return api;
  }

  return {
    DOCK_FALLBACK_MIN, DOCK_MAX_MIN, DOCK_DEFAULT_WIDTH, DOCK_MAX_WIDTH,
    clampDockMinWidth, clampPinnedDockWidth, dockWidthTargetOrigin,
    SWARM_URL_PREFIX,
    SWARM_CONTENT_SELECTORS,
    SWARM_NAME_SELECTORS,
    SWARM_CONTROL_SELECTORS,
    SWARM_EXTRA_RULES,
    isSidecarLocation,
    isSwarmSidecarUrl,
    getSwarmExtraRules,
    mountSidecar,
  };
});
