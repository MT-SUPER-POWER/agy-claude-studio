    function formatSmartRenameSummary(cfg, t) {
      const copy = t.subCluster.smartRename;
      const menu = cfg.smartRenameMenu !== false ? copy.menuOn : copy.menuOff;
      const timing = getOptionLabel(t.items, 'smartRenameAutoMode', smartRenameState.autoMode);
      const automatic = smartRenameState.loaded ? copy.autoPrefix + timing :
        smartRenameState.loadFailed ? copy.readError : copy.loading;
      return menu + ' · ' + automatic;
    }

    function smartRenamePromptText() {
      const { presetPrompts, promptPreset, customPrompt } = smartRenameState;
      return promptPreset === 'custom' ? customPrompt : (presetPrompts?.[promptPreset] || '');
    }

    function syncSmartRenameCluster(cluster, cfg, t) {
      if (!cluster) return;
      const summary = cluster.querySelector('.cluster-summary-text');
      if (summary) summary.title = summary.textContent = formatSmartRenameSummary(cfg, t);
      const { loaded, loading, autoMode, promptPreset, draftDirty, draftValue } = smartRenameState;
      const notice = cluster.querySelector('.smart-rename-notice');
      if (notice) notice.hidden = !loaded || autoMode === 'off';
      const timing = cluster.querySelector('[data-row-key="smartRenameAutoMode"] select');
      const preset = cluster.querySelector('[data-row-key="smartRenamePreset"] select');
      if (!timing || !preset) return;
      const input = cluster.querySelector('.smart-rename-input');
      const save = cluster.querySelector('.smart-rename-save');
      const drawer = cluster.querySelector('.cluster-drawer');
      drawer?.setAttribute('aria-busy', String(loading));
      for (const [select, value] of [[timing, autoMode], [preset, promptPreset]]) {
        select.disabled = !loaded;
        select.setAttribute('aria-disabled', String(!loaded || loading));
        if (select.value !== value) select.value = value;
      }
      input.disabled = !loaded;
      input.readOnly = loading;
      const text = draftDirty ? draftValue : smartRenamePromptText();
      if (input.value !== text) input.value = text;
      save.setAttribute('aria-disabled', String(!loaded || loading || !draftDirty));
      if (loaded && !draftDirty && document.activeElement === save) {
        let canFocusInput = true;
        try {
          if (typeof chatFrameFocused === 'boolean' && !chatFrameFocused) canFocusInput = false;
        } catch {}
        if (canFocusInput && typeof document !== 'undefined') {
          if (document.visibilityState === 'hidden') canFocusInput = false;
          else if (typeof document.hasFocus === 'function' && !document.hasFocus()) canFocusInput = false;
        }
        if (canFocusInput) input.focus({ preventScroll: true });
      }
      save.disabled = !loaded || !draftDirty;
    }

    async function updateSmartRenameConfig(patch) {
      if (typeof smartRenameState === 'undefined' || smartRenameState.unavailable) return;
      const saving = patch !== undefined;
      if (smartRenameState.loading || (saving && !smartRenameState.loaded)) return;
      const syncForm = () => {
        const cfg = getEffectiveConfig();
        const t = getT();
        const sections = document.getElementById('sections');
        syncSmartRenameCluster(sections?.querySelector('[data-cluster-parent="smartRenameMenu"]'), cfg, t);
        const badge = sections?.querySelector('[data-group-id="efficiency"] .section-badge');
        if (badge) badge.textContent = getGroupBadgeInfo('efficiency', cfg, t, isUsageStatsOn(cfg)).text;
      };
      smartRenameState.loading = true;
      syncForm();
      try {
        const route = saving ? '/api/smart-rename/save' : '/api/smart-rename/read';
        const send = () => apiFetch(route, { body: JSON.stringify(patch || {}) });
        const request = saving ? configSaveQueue.then(send) : send();
        if (saving) configSaveQueue = request.catch(() => {});
        const res = await request;
        if (res.status === 404 || res.status === 405) {
          smartRenameState.unavailable = true;
          renderForm(getEffectiveConfig(), { force: true, preserveCompactDraft: true });
          return;
        }
        const data = await res.json();
        if (!res.ok || !data.ok || !['off', 'turn1', 'turn2'].includes(data.config?.autoMode)) throw Error();
        smartRenameState.autoMode = data.config.autoMode;
        smartRenameState.promptPreset = data.config.promptPreset || 'verb';
        smartRenameState.customPrompt = typeof data.config.customPrompt === 'string' ? data.config.customPrompt : '';
        if (data.presetPrompts && typeof data.presetPrompts === 'object') {
          smartRenameState.presetPrompts = data.presetPrompts;
        }
        smartRenameState.loaded = true;
        smartRenameState.loadFailed = false;
        if (saving) {
          const t = getT();
          const key = Object.hasOwn(patch, 'autoMode') ? 'smartRenameAutoMode' : 'smartRenamePreset';
          if (Object.hasOwn(patch, 'customPrompt') && typeof clearSmartRenameDraft === 'function') clearSmartRenameDraft();
          showToast(t.savedToast(getSettingDisplayName(key, t)), 'ok');
        }
      } catch {
        if (saving) showToast(getT().subCluster.smartRename.saveError, 'err');
        else smartRenameState.loadFailed = true;
      } finally {
        smartRenameState.loading = false;
        syncForm();
      }
    }

    function buildSmartRenameControls(cfg, t, statsOn) {
      const copy = t.subCluster.smartRename;
      function buildSelect(key, field) {
        const row = buildStandardRow(key, { ...cfg, [key]: smartRenameState[field] }, t, statsOn, {
          attached: true,
          onSelect(value) {
            if (!smartRenameState.loading && value !== smartRenameState[field]) {
              void updateSmartRenameConfig({ [field]: value });
            }
            // Wait for the server's value in the same focused control.
            row.querySelector('select').value = smartRenameState[field];
          },
        });
        return row;
      }
      const timing = buildSelect('smartRenameAutoMode', 'autoMode');
      const notice = document.createElement('div');
      notice.className = 'ai-tr-warn-banner smart-rename-notice';
      notice.textContent = copy.autoNotice;
      const preset = buildSelect('smartRenamePreset', 'promptPreset');
      const box = document.createElement('div');
      box.className = 'compact-preset-box';
      box.setAttribute('data-row-key', 'smartRenameCustomPrompt');
      const input = document.createElement('textarea');
      input.className = 'smart-rename-input';
      input.setAttribute('aria-label', copy.promptLabel);
      input.rows = 3;
      input.maxLength = 1200;
      input.spellcheck = false;
      input.placeholder = copy.placeholder;

      const foot = document.createElement('div');
      foot.className = 'compact-preset-foot';
      const hint = document.createElement('span');
      hint.className = 'compact-preset-hint';
      hint.textContent = copy.hint;
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'compact-preset-save smart-rename-save';
      save.textContent = copy.save;
      function commit() {
        if (save.disabled || smartRenameState.loading || !smartRenameState.draftDirty) return;
        const customPrompt = input.value.trim();
        void updateSmartRenameConfig({ promptPreset: customPrompt ? 'custom' : 'verb', customPrompt });
      }
      input.addEventListener('input', () => {
        const dirty = input.value.trim() !== smartRenamePromptText().trim();
        smartRenameState.draftDirty = dirty;
        smartRenameState.draftValue = dirty ? input.value : null;
        save.disabled = !dirty;
        save.setAttribute('aria-disabled', String(!dirty));
      });
      input.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        }
      });
      save.addEventListener('click', commit);
      foot.append(hint, save);
      box.append(input, foot);
      return [timing, notice, preset, box];
    }

    function installSmartRenameReceiver(win, doc) {
      const origin = studioDockParentOrigin(win, doc);
      if (!origin || win.parent === win) return;
      async function receive(ev) {
        const msg = ev.data;
        if (ev.source !== win.parent || ev.origin !== origin || !msg || Object.keys(msg).length !== 3 ||
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(msg.conversationId) ||
            !/^(?:confirm-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(msg.requestId)) return;
        const reply = result => ev.source.postMessage({ type: 'ag-cs:rename-result',
          requestId: msg.requestId, conversationId: msg.conversationId, result }, origin);
        if (typeof smartRenameState !== 'undefined' && smartRenameState.unavailable) return;
        if (msg.type === 'ag-cs:rename-probe') return reply({ ready: true });
        if (msg.type !== 'ag-cs:rename-run') return;
        try {
          const res = await apiFetch('/api/smart-rename/run', { body: JSON.stringify({
            requestId: msg.requestId, conversationId: msg.conversationId,
          }) });
          reply(res.ok ? await res.json() : { ok: false, reason: 'host_unavailable' });
        } catch { reply({ ok: false, reason: 'host_unavailable' }); }
      }
      win.addEventListener('message', receive);
      win.addEventListener('pagehide', () => win.removeEventListener('message', receive), { once: true });
    }
