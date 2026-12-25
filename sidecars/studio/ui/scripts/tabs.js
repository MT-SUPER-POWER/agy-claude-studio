    function loadActiveTab() {
      try {
        const saved = window.localStorage?.getItem(ACTIVE_TAB_STORAGE_KEY);
        if (saved === 'tools' || saved === 'settings' || saved === 'chat') return saved;
        return 'chat';
      } catch {
        return 'chat';
      }
    }

    function setActiveTab(nextTab, { persist = true } = {}) {
      const tab = nextTab === 'tools' || nextTab === 'settings' ? nextTab : 'chat';
      if (tab === activeTab) return; // The refresh button, not reselecting Chat, forces a read.
      activeTab = tab;
      if (tab === 'settings' && typeof refreshRenameSettings === 'function') refreshRenameSettings();
      try {
        if (persist) window.localStorage?.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
      } catch {}
      renderTabState();
      if (activeTab === 'chat') {
        if (typeof refreshChatData === 'function') {
          refreshChatData();
        } else {
          void loadConversationInspector();
          void loadLiveTasks();
        }
      } else if (typeof scheduleChatPoll === 'function') {
        scheduleChatPoll();
      }
    }

    function isI18nSunsetNoticeSeen() {
      try {
        return window.localStorage?.getItem(I18N_SUNSET_SEEN_STORAGE_KEY) === '1';
      } catch {
        return false;
      }
    }

    function markI18nSunsetNoticeSeenIfViewing() {
      if (activeTab !== 'settings' || fineTuneOpen || collapsedGroups.has('translation')) return false;
      if (isI18nSunsetNoticeSeen()) return false;
      try {
        window.localStorage?.setItem(I18N_SUNSET_SEEN_STORAGE_KEY, '1');
      } catch {}
      const rail = typeof document.getElementById === 'function' ? document.getElementById('settings-rail') : null;
      const badge = rail?.querySelector?.('button.settings-rail-btn[data-group-id="translation"] .settings-rail-alert');
      if (badge) {
        if (typeof badge.remove === 'function') badge.remove();
        else badge.parentElement?.removeChild?.(badge);
      }
      return true;
    }

    function renderTabState() {
      const tabs = [
        ['chat', 'tab-btn-chat', 'panel-chat'],
        ['tools', 'tab-btn-tools', 'panel-tools'],
        ['settings', 'tab-btn-settings', 'panel-settings'],
      ];
      for (const [id, btnId, panelId] of tabs) {
        const isOn = activeTab === id;
        const btn = document.getElementById(btnId);
        const panel = document.getElementById(panelId);
        if (btn) {
          btn.classList.toggle('is-active', isOn);
          btn.setAttribute('aria-selected', String(isOn));
        }
        if (panel) panel.hidden = !isOn;
      }
      markI18nSunsetNoticeSeenIfViewing();
    }

    function defaultCollapsedSettingsIds() {
      return ALL_SETTINGS_GROUP_IDS.filter((id) => id !== DEFAULT_OPEN_SETTINGS_GROUP);
    }

    function enforceSettingsAccordion(groupSet, preferredOpenId = '') {
      const target = groupSet instanceof Set ? groupSet : new Set();
      let openId =
        preferredOpenId && SETTINGS_GROUP_SET.has(preferredOpenId) && !target.has(preferredOpenId)
          ? preferredOpenId
          : '';
      if (!openId) {
        for (const id of ALL_SETTINGS_GROUP_IDS) {
          if (!target.has(id)) {
            openId = id;
            break;
          }
        }
      }
      if (!openId) {
        openId = DEFAULT_OPEN_SETTINGS_GROUP;
      }
      for (const id of ALL_SETTINGS_GROUP_IDS) {
        if (id === openId) target.delete(id);
        else target.add(id);
      }
      return target;
    }

    function loadCollapsedGroups() {
      try {
        const migratedV3 = window.localStorage?.getItem(COLLAPSE_V3_ACCORDION_MIGRATION_KEY);
        const raw = window.localStorage?.getItem(COLLAPSED_STORAGE_KEY);
        if (!migratedV3) {
          const parsed = raw ? JSON.parse(raw) : [];
          const nonSettings = Array.isArray(parsed)
            ? parsed.filter((x) => typeof x === 'string' && !SETTINGS_GROUP_SET.has(x) && x !== 'layout' && x !== 'advanced')
            : [];
          const initial = new Set([...nonSettings, ...defaultCollapsedSettingsIds()]);
          window.localStorage?.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(Array.from(initial)));
          window.localStorage?.setItem(COLLAPSE_V2_MIGRATION_KEY, '1');
          window.localStorage?.setItem(COLLAPSE_V3_ACCORDION_MIGRATION_KEY, '1');
          return initial;
        }
        if (!raw) return new Set(defaultCollapsedSettingsIds());
        const arr = JSON.parse(raw);
        const set = new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x !== FINE_TUNE_GROUP_ID) : defaultCollapsedSettingsIds());
        const hasLegacy = set.has('layout')
          || set.has('advanced')
          || (LEGACY_SETTINGS_GROUP_IDS.some((id) => set.has(id)) && !set.has('appearance') && !set.has('motion') && !set.has('efficiency'));
        if (hasLegacy) {
          const legacyOpenId = LEGACY_SETTINGS_GROUP_IDS.find((id) => !set.has(id)) || '';
          const mappedOpen = LEGACY_GROUP_MAP[legacyOpenId]
            || (SETTINGS_GROUP_SET.has(legacyOpenId) ? legacyOpenId : DEFAULT_OPEN_SETTINGS_GROUP);
          set.delete('layout');
          set.delete('advanced');
          set.delete(mappedOpen);
          enforceSettingsAccordion(set, mappedOpen);
          try {
            window.localStorage?.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(Array.from(set)));
          } catch {}
          return set;
        }
        if (!set.has('thought')) {
          const hasOtherClosed = ALL_SETTINGS_GROUP_IDS.some((id) => id !== 'thought' && set.has(id));
          const hasOtherOpen = ALL_SETTINGS_GROUP_IDS.some((id) => id !== 'thought' && !set.has(id));
          if (hasOtherClosed && hasOtherOpen) {
            set.add('thought');
          }
        }
        return enforceSettingsAccordion(set);
      } catch {
        return new Set(defaultCollapsedSettingsIds());
      }
    }

    function resetStudioUiPreferences() {
      // The origin can be shared. Remove only keys that this UI writes.
      let cleared = true;
      try {
        for (const key of [ACTIVE_TAB_STORAGE_KEY, COLLAPSED_STORAGE_KEY, COLLAPSE_V2_MIGRATION_KEY, COLLAPSE_V3_ACCORDION_MIGRATION_KEY, I18N_SUNSET_SEEN_STORAGE_KEY]) {
          window.localStorage.removeItem(key);
        }
      } catch { cleared = false; }
      collapsedGroups.clear();
      for (const id of defaultCollapsedSettingsIds()) collapsedGroups.add(id);
      if (typeof fineTuneOpen !== 'undefined') fineTuneOpen = false;
      if (typeof fineTuneReturnGroupId !== 'undefined') fineTuneReturnGroupId = '';
      if (typeof expandedClusters !== 'undefined') expandedClusters.clear();
      if (typeof compactDraftDirty !== 'undefined') compactDraftDirty = false;
      if (typeof compactDraftValue !== 'undefined') compactDraftValue = null;
      if (typeof smartRenameState !== 'undefined' && typeof clearSmartRenameDraft === 'function') clearSmartRenameDraft();
      setActiveTab('chat', { persist: false });
      syncSettingsAccordionDom();
      return cleared;
    }

    function saveCollapsedGroups() {
      try {
        const persisted = Array.from(collapsedGroups).filter((id) => id !== FINE_TUNE_GROUP_ID);
        window.localStorage?.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(persisted));
      } catch {}
    }

    function isSettingsGroupCollapsed(groupId) {
      if (groupId === FINE_TUNE_GROUP_ID) return !fineTuneOpen;
      if (SETTINGS_GROUP_SET.has(groupId)) return Boolean(fineTuneOpen) || collapsedGroups.has(groupId);
      return collapsedGroups.has(groupId);
    }

    function getActiveSettingsRailGroupId() {
      for (const id of ALL_SETTINGS_GROUP_IDS) {
        if (!collapsedGroups.has(id)) return id;
      }
      return DEFAULT_OPEN_SETTINGS_GROUP;
    }

    function openFineTuneView() {
      if (!fineTuneOpen) {
        fineTuneReturnGroupId = getActiveSettingsRailGroupId();
      }
      fineTuneOpen = true;
      if (typeof setResetPrompt === 'function') setResetPrompt(false, false);
      syncSettingsAccordionDom();
      const panel = typeof document.getElementById === 'function' ? document.getElementById('panel-settings') : null;
      const resolvedBackBtn =
        panel?.querySelector?.('#btn-fine-tune-back') ||
        (typeof document.getElementById === 'function' ? document.getElementById('btn-fine-tune-back') : null);
      if (resolvedBackBtn && typeof resolvedBackBtn.focus === 'function') {
        try { resolvedBackBtn.focus({ preventScroll: true }); } catch {
          try { resolvedBackBtn.focus(); } catch {}
        }
      }
      try {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } catch {
        try { window.scrollTo(0, 0); } catch {}
      }
    }

    function closeFineTuneView({ focusTrigger = false } = {}) {
      fineTuneOpen = false;
      const target = SETTINGS_GROUP_SET.has(fineTuneReturnGroupId)
        ? fineTuneReturnGroupId
        : getActiveSettingsRailGroupId();
      setSettingsAccordionOpen(target);
      if (focusTrigger) {
        const btn = typeof document.getElementById === 'function' ? document.getElementById('btn-fine-tune') : null;
        if (btn && typeof btn.focus === 'function') {
          try { btn.focus(); } catch {}
        }
      }
    }

    function syncSettingsAccordionDom() {
      const panel = document.getElementById('panel-settings');
      if (!panel) return;
      const sections = panel.querySelectorAll('.section[data-group-id]');
      for (const el of sections) {
        const gid = el.getAttribute('data-group-id');
        if (!gid || (gid !== FINE_TUNE_GROUP_ID && !SETTINGS_GROUP_SET.has(gid))) continue;
        const isCollapsed = isSettingsGroupCollapsed(gid);
        el.classList.toggle('is-collapsed', isCollapsed);
        const headEl = el.querySelector('.section-head');
        if (headEl && headEl.tagName === 'BUTTON') {
          headEl.setAttribute('aria-expanded', String(!isCollapsed));
        }
      }
      const rail = typeof document.getElementById === 'function' ? document.getElementById('settings-rail') : null;
      if (rail && typeof rail.querySelectorAll === 'function') {
        const railBtns = rail.querySelectorAll('button.settings-rail-btn[data-group-id]');
        for (const btn of railBtns) {
          const gid = btn.getAttribute('data-group-id');
          const isOpen = !fineTuneOpen && Boolean(gid && !collapsedGroups.has(gid));
          btn.classList.toggle('is-active', isOpen);
          btn.setAttribute('aria-selected', String(isOpen));
        }
      }
      const ftBtn = typeof document.getElementById === 'function' ? document.getElementById('btn-fine-tune') : null;
      const ftSep = typeof document.getElementById === 'function' ? document.getElementById('footer-actions-sep') : null;
      if (ftBtn) {
        ftBtn.hidden = Boolean(fineTuneOpen);
        ftBtn.setAttribute('aria-expanded', String(Boolean(fineTuneOpen)));
      }
      if (ftSep) ftSep.hidden = Boolean(fineTuneOpen);
      markI18nSunsetNoticeSeenIfViewing();
    }

    function setSettingsAccordionOpen(groupId) {
      fineTuneOpen = false;
      const targetId = SETTINGS_GROUP_SET.has(groupId) ? groupId : DEFAULT_OPEN_SETTINGS_GROUP;
      for (const id of ALL_SETTINGS_GROUP_IDS) {
        if (id === targetId) collapsedGroups.delete(id);
        else collapsedGroups.add(id);
      }
      syncSettingsAccordionDom();
      saveCollapsedGroups();
    }

    function toggleGroupCollapse(groupId, sec, head) {
      if (groupId === FINE_TUNE_GROUP_ID) return;
      if (SETTINGS_GROUP_SET.has(groupId)) {
        const isCurrentlyCollapsed = collapsedGroups.has(groupId);
        if (isCurrentlyCollapsed) {
          setSettingsAccordionOpen(groupId);
        } else {
          // Closing the last open settings section automatically opens the Updates section.
          setSettingsAccordionOpen(DEFAULT_OPEN_SETTINGS_GROUP);
        }
        return;
      }
      const nextCollapsed = !collapsedGroups.has(groupId);
      if (nextCollapsed) collapsedGroups.add(groupId);
      else collapsedGroups.delete(groupId);
      sec.classList.toggle('is-collapsed', nextCollapsed);
      head.setAttribute('aria-expanded', String(!nextCollapsed));
      saveCollapsedGroups();
    }

    function expandGroupAndScroll(groupId, secId) {
      if (SETTINGS_GROUP_SET.has(groupId)) {
        setSettingsAccordionOpen(groupId);
      } else {
        collapsedGroups.delete(groupId);
        saveCollapsedGroups();
        const secEl = document.getElementById(secId);
        const headEl = secEl ? secEl.querySelector('.section-head') : null;
        if (secEl) secEl.classList.remove('is-collapsed');
        if (headEl) headEl.setAttribute('aria-expanded', 'true');
      }
      const sec = document.getElementById(secId);
      setActiveTab('settings');
      if (sec && typeof sec.scrollIntoView === 'function') {
        requestAnimationFrame(() => {
          sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          const firstInput = sec.querySelector('input.notify-input');
          if (firstInput) firstInput.focus();
        });
      }
    }

    function getT() {
      const lang = currentConfig?.language;
      const base = lang === 'en' || lang === 'ja' ? TEXTS.en : TEXTS['zh-CN'];
      return { ...base, ...(TEXTS[lang] || TEXTS['zh-CN']) };
    }

    const SETTINGS_RAIL_LABELS = {
      'zh-CN': {
        basics: '基础',
        appearance: '外观',
        motion: '动效',
        efficiency: '效率',
        translation: '语言',
        telemetry: '用量',
        thought: '翻译',
        notify: '推送',
        updates: '更新',
        labs: '实验',
      },
      'zh-TW': {
        basics: '基礎',
        appearance: '外觀',
        motion: '動效',
        efficiency: '效率',
        translation: '語言',
        telemetry: '用量',
        thought: '翻譯',
        notify: '推播',
        updates: '更新',
        labs: '實驗',
      },
      yue: {
        basics: '基礎',
        appearance: '外觀',
        motion: '動效',
        efficiency: '效率',
        translation: '語言',
        telemetry: '用量',
        thought: '翻譯',
        notify: '推送',
        updates: '更新',
        labs: '實驗',
      },
      en: {
        basics: 'Basic',
        appearance: 'Look',
        motion: 'Motion',
        efficiency: 'Tools',
        translation: 'Lang',
        telemetry: 'Stats',
        thought: 'Trans',
        notify: 'Push',
        updates: 'Update',
        labs: 'Labs',
      },
      ja: {
        basics: '基本',
        appearance: '外観',
        motion: '動き',
        efficiency: '効率',
        translation: '言語',
        telemetry: '統計',
        thought: '翻訳',
        notify: '通知',
        updates: '更新',
        labs: '実験',
      },
    };

    function renderSettingsRail() {
      const rail = document.getElementById('settings-rail');
      if (!rail) return;
      const lang = currentConfig?.language || 'zh-CN';
      const t = getT();
      const shortLabels = SETTINGS_RAIL_LABELS[lang] || SETTINGS_RAIL_LABELS['zh-CN'];
      const fullTitles = {
        basics: t.grpBasics,
        appearance: t.grpAppearance,
        motion: t.grpMotion,
        efficiency: t.grpEfficiency,
        translation: t.grpTranslation,
        telemetry: t.grpTelemetry,
        thought: t.grpThought,
        notify: t.grpNotify || t.notifyTitle,
        updates: lang === 'ja' ? 'アップデート' : lang === 'en' ? 'Updates & Sync' : '版本更新',
        labs: t.grpLabs,
      };
      rail.innerHTML = '';
      for (const gid of ALL_SETTINGS_GROUP_IDS) {
        if (SETTINGS_RAIL_DIVIDER_BEFORE.has(gid)) {
          const sep = document.createElement('div');
          sep.className = 'settings-rail-sep';
          sep.setAttribute('role', 'separator');
          sep.setAttribute('aria-hidden', 'true');
          rail.appendChild(sep);
        }
        const isOpen = !fineTuneOpen && !collapsedGroups.has(gid);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'settings-rail-btn' + (isOpen ? ' is-active' : '');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('data-group-id', gid);
        btn.setAttribute('aria-selected', String(isOpen));
        btn.title = fullTitles[gid] || shortLabels[gid] || gid;

        const ico = document.createElement('span');
        ico.className = 'settings-rail-ico';
        ico.setAttribute('aria-hidden', 'true');
        ico.innerHTML = SECTION_ICONS[gid] || '';

        const lbl = document.createElement('span');
        lbl.className = 'settings-rail-lbl';
        lbl.textContent = shortLabels[gid] || gid;

        btn.append(ico, lbl);

        if (gid === 'translation' && !isI18nSunsetNoticeSeen()) {
          const alertBadge = document.createElement('span');
          alertBadge.className = 'settings-rail-alert';
          alertBadge.setAttribute('data-role', 'i18n-sunset-badge');
          alertBadge.setAttribute('aria-hidden', 'true');
          alertBadge.textContent = '!';
          btn.appendChild(alertBadge);
        } else if (gid === 'notify' && notifyConfig?.enabled) {
          const dot = document.createElement('span');
          dot.className = 'settings-rail-dot';
          dot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dot);
        } else if (gid === 'thought' && currentConfig?.thoughtTranslate !== false) {
          const dot = document.createElement('span');
          dot.className = 'settings-rail-dot';
          dot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dot);
        } else if (gid === 'updates' && lastUpdateCheck?.hasUpdate) {
          const dot = document.createElement('span');
          dot.className = 'settings-rail-dot is-accent';
          dot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dot);
        }

        btn.addEventListener('click', () => {
          setSettingsAccordionOpen(gid);
          try {
            window.scrollTo({ top: 0, behavior: 'instant' });
          } catch {
            window.scrollTo(0, 0);
          }
        });
        rail.appendChild(btn);
      }
    }

