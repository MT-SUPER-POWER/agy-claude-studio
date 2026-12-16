    function parseColorLuminance(raw) {
      const s = String(raw || '').trim();
      if (!s) return null;
      let r, g, b;
      const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (hex) {
        const h = hex[1];
        if (h.length === 3) {
          r = parseInt(h[0] + h[0], 16);
          g = parseInt(h[1] + h[1], 16);
          b = parseInt(h[2] + h[2], 16);
        } else {
          r = parseInt(h.slice(0, 2), 16);
          g = parseInt(h.slice(2, 4), 16);
          b = parseInt(h.slice(4, 6), 16);
        }
        return 0.299 * r + 0.587 * g + 0.114 * b;
      }
      const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
      if (rgb) {
        if (rgb[4] !== undefined && Number(rgb[4]) === 0) return null;
        return 0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3]);
      }
      const oklch = s.match(/^oklch\(\s*([\d.]+)(%?)\s+[\d.]+%?\s+[\d.]+(?:deg|rad|grad|turn)?(?:\s*\/\s*([\d.]+)%?)?\s*\)$/i);
      if (oklch) {
        if (oklch[3] !== undefined && Number(oklch[3]) === 0) return null;
        const l = oklch[2] === '%' ? Number(oklch[1]) / 100 : Number(oklch[1]);
        if (Number.isFinite(l)) return Math.max(0, Math.min(1, l)) * 255;
      }
      return null;
    }

    let lastHostThemeBg = '';
    let lastHostThemeHint = '';
    let lastBridgedHostThemeHint = '';

    let cachedHostScheme = document.documentElement.getAttribute?.('data-initial-host-theme') || '';

    function applyObservedHostScheme(scheme) {
      document.documentElement.setAttribute('data-theme', scheme);
      if (cachedHostScheme === scheme) return;
      cachedHostScheme = scheme;
      try { sessionStorage.setItem('agCsStudioHostScheme', scheme); } catch {}
    }

    function isPreloadFallbackRgb(raw) {
      const s = String(raw || '').trim().toLowerCase();
      if (!s) return false;
      if (s === '#fafafa') return true;
      const m = s.match(/^rgba?\(\s*250\s*[,\s]\s*250\s*[,\s]\s*250(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
      return Boolean(m && (m[1] === undefined || Number(m[1]) > 0));
    }

    function readInjectedBackgroundVar() {
      const rootEl = document.documentElement;
      const bodyEl = document.body;
      const rootInline = rootEl?.style?.getPropertyValue?.('--background')?.trim() || '';
      if (rootInline) return rootInline;
      const bodyInline = bodyEl?.style?.getPropertyValue?.('--background')?.trim() || '';
      if (bodyInline) return bodyInline;
      try {
        const rootComp = getComputedStyle(rootEl)?.getPropertyValue?.('--background')?.trim() || '';
        if (rootComp) return rootComp;
      } catch {}
      try {
        if (bodyEl) {
          const bodyComp = getComputedStyle(bodyEl)?.getPropertyValue?.('--background')?.trim() || '';
          if (bodyComp) return bodyComp;
        }
      } catch {}
      return '';
    }

    function isExplicitDarkPalette(palette) {
      return palette === 'claude-dark' || palette === 'obsidian-dark';
    }

    function isExplicitLightPalette(palette) {
      return palette === 'claude' || palette === 'obsidian';
    }

    function resolveFollowedHostScheme(overrideBg) {
      if (lastBridgedHostThemeHint === 'light' || lastBridgedHostThemeHint === 'dark') {
        return { scheme: lastBridgedHostThemeHint, observed: true };
      }
      if (lastHostThemeHint === 'light' || lastHostThemeHint === 'dark') {
        return { scheme: lastHostThemeHint, observed: true };
      }
      const injectedBg = readInjectedBackgroundVar();
      for (const cand of [overrideBg, injectedBg, lastHostThemeBg]) {
        const lum = parseColorLuminance(cand);
        if (lum !== null) {
          return { scheme: lum < 140 ? 'dark' : 'light', observed: true };
        }
      }
      const bCls = document.body?.className || '';
      const hCls = document.documentElement?.className || '';
      if (/\btheme-light\b|\blight-theme\b/i.test(bCls + ' ' + hCls)) return { scheme: 'light', observed: true };
      if (/\btheme-dark\b|\bdark-theme\b/i.test(bCls + ' ' + hCls)) return { scheme: 'dark', observed: true };
      if (cachedHostScheme === 'light' || cachedHostScheme === 'dark') {
        return { scheme: cachedHostScheme, observed: false };
      }
      if (typeof window.matchMedia === 'function') {
        return {
          scheme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          observed: false,
        };
      }
      return { scheme: 'dark', observed: false };
    }

    function syncHostThemeAttr(overrideBg) {
      if (typeof overrideBg === 'string' && overrideBg.trim()) {
        lastHostThemeBg = overrideBg.trim();
      }
      let palette = currentConfig?.palette || document.documentElement.getAttribute?.('data-initial-palette') || '';
      const follow = currentConfig?.palette
        ? currentConfig.paletteFollowSystem === true
        : document.documentElement.getAttribute?.('data-initial-follow-system') === '1';
      if (follow && palette !== 'host') {
        const resolved = resolveFollowedHostScheme(overrideBg);
        if (resolved.observed) applyObservedHostScheme(resolved.scheme);
        palette = palette.replace(/-dark$/, '') + (resolved.scheme === 'dark' ? '-dark' : '');
      } else if (palette && palette !== 'host') {
        lastBridgedHostThemeHint = '';
      }
      try {
        if (isExplicitDarkPalette(palette)) {
          document.documentElement.setAttribute('data-palette', palette);
          document.documentElement.setAttribute('data-theme', 'dark');
          return;
        }
        if (isExplicitLightPalette(palette)) {
          document.documentElement.setAttribute('data-palette', palette);
          document.documentElement.setAttribute('data-theme', 'light');
          return;
        }
        document.documentElement.removeAttribute('data-palette');
        const injectedBg = readInjectedBackgroundVar();
        const explicitBgCandidates = [
          overrideBg,
          injectedBg,
          lastHostThemeBg,
        ];
        for (const cand of explicitBgCandidates) {
          const lum = parseColorLuminance(cand);
          if (lum !== null) {
            applyObservedHostScheme(lum < 140 ? 'dark' : 'light');
            return;
          }
        }
        const hasInjectedBg = Boolean(
          (typeof overrideBg === 'string' && overrideBg.trim()) ||
          injectedBg ||
          lastHostThemeBg
        );
        // Only inspect document.body's computed backgroundColor when host actually injected
        // --background (e.g. --background: transparent paired with an explicit body color).
        // When --background is absent, /preload.js sets body background to var(--background, #fafafa)
        // which resolves to rgb(250, 250, 250) and would falsely lock data-theme="light" on dark hosts.
        if (hasInjectedBg && document.body) {
          const bodyBg = getComputedStyle(document.body)?.backgroundColor || '';
          const bodyInlineBg = String(document.body?.style?.background || document.body?.style?.backgroundColor || '');
          const isPreloadFallback =
            isPreloadFallbackRgb(bodyBg) &&
            (!injectedBg || /var\(\s*--background\b/i.test(bodyInlineBg));
          if (!isPreloadFallback) {
            const lum = parseColorLuminance(bodyBg);
            if (lum !== null) {
              applyObservedHostScheme(lum < 140 ? 'dark' : 'light');
              return;
            }
          }
        }
        if (lastHostThemeHint === 'light' || lastHostThemeHint === 'dark') {
          applyObservedHostScheme(lastHostThemeHint);
          return;
        }
        const bCls = document.body?.className || '';
        const hCls = document.documentElement?.className || '';
        if (/\btheme-light\b|\blight-theme\b/i.test(bCls + ' ' + hCls)) {
          applyObservedHostScheme('light');
          return;
        }
        if (/\btheme-dark\b|\bdark-theme\b/i.test(bCls + ' ' + hCls)) {
          applyObservedHostScheme('dark');
          return;
        }
        if (cachedHostScheme) {
          document.documentElement.setAttribute('data-theme', cachedHostScheme);
          return;
        }
        if (typeof window.matchMedia === 'function') {
          const prefersDark = Boolean(window.matchMedia('(prefers-color-scheme: dark)')?.matches);
          const prefersLight = Boolean(window.matchMedia('(prefers-color-scheme: light)')?.matches);
          document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : prefersLight ? 'light' : 'dark');
        }
      } finally {
        const hasGlassDraft =
          typeof sidebarGlassDraftOpacity === 'number' && Number.isFinite(sidebarGlassDraftOpacity);
        const previewOpacity = hasGlassDraft
          ? sidebarGlassDraftOpacity
          : currentConfig?.sidebarGlassOpacity;
        const isLegacyV2Solid =
          !hasGlassDraft &&
          currentConfig?.sidebarGlass === false &&
          (!Number.isInteger(currentConfig?.configSchemaVersion) || currentConfig.configSchemaVersion < 3);
        const rawOpacity = isLegacyV2Solid ? 100 : Number(previewOpacity);
        const glassOpacity = Number.isFinite(rawOpacity) ? Math.max(0, Math.min(100, Math.round(rawOpacity))) : 100;
        const glassMode =
          currentConfig?.glassEffect !== false && glassOpacity < 100
            ? 'frosted'
            : palette === 'host'
            ? 'host'
            : 'off';
        document.documentElement.setAttribute('data-sidebar-glass', glassMode);
        const glassClarity =
          glassMode === 'host' || (glassMode === 'frosted' && glassOpacity <= 55)
            ? 'high'
            : glassMode === 'frosted' && glassOpacity < 85
            ? 'mid'
            : '';
        if (glassClarity) document.documentElement.setAttribute('data-sidebar-glass-clarity', glassClarity);
        else document.documentElement.removeAttribute('data-sidebar-glass-clarity');
        const rootStyle = document.documentElement.style;
        if (rootStyle && typeof rootStyle.setProperty === 'function') {
          if (glassMode === 'frosted') {
            rootStyle.setProperty('--sidebar-glass-alpha', (glassOpacity / 100).toFixed(2));
            rootStyle.setProperty(
              '--sidebar-glass-filter',
              glassOpacity > 0 && glassOpacity < 100 ? 'blur(16px) saturate(1.12)' : 'none'
            );
          } else {
            rootStyle.removeProperty?.('--sidebar-glass-alpha');
            rootStyle.removeProperty?.('--sidebar-glass-filter');
          }
        }
      }
    }

    function showToast(msg, kind = 'ok') {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.toggle('is-err', kind === 'err');
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

    function getSettingDisplayName(key, t) {
      const lang = currentConfig?.language || 'zh-CN';
      const itemLabel = t?.items?.[key]?.[0];
      if (itemLabel) return itemLabel;
      if (key === 'receivePrerelease') {
        return lang === 'zh-CN'
          ? '接受测试版本推送'
          : lang === 'zh-TW'
          ? '接受測試版本推送'
          : lang === 'yue'
          ? '接收測試版本推送'
          : lang === 'ja'
          ? 'テスト版の配信を受け取る'
          : 'Pre-release Updates';
      }
      if (key === 'thoughtTranslate' || key === 'thoughtAutoTranslate') {
        return lang === 'en' ? 'Thought Translation' : lang === 'ja' ? '思考プロセス翻訳' : (lang === 'zh-TW' || lang === 'yue') ? '思考摘要翻譯' : '思考摘要翻译';
      }
      return key;
    }

