    function isValidHttpUrlClient(raw) {
      const s = String(raw || '').trim();
      if (!s) return false;
      try {
        const u = new URL(s);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    }

    function isNotifyConfiguredClient(cfg) {
      if (!cfg) return false;
      const ch = cfg.channel;
      const c = cfg.channels?.[ch] || {};
      const before = savedNotifyConfig.channels?.[ch] || {};
      const hasValue = (key, isValid = (value) => Boolean(String(value || '').trim()), tiedTo) => {
        const changedDestination = tiedTo && c[tiedTo] !== before[tiedTo];
        if (Object.hasOwn(c, key)) return isValid(c[key]);
        return !changedDestination && Boolean(notifySavedFields[ch]?.includes(key));
      };
      const hasUrl = (key) => hasValue(key, isValidHttpUrlClient);
      switch (ch) {
        case 'serverchan':
          return hasValue('sendKey') || hasUrl('apiUrl');
        case 'bark':
          return hasUrl('serverUrl') && hasValue('deviceKey', undefined, 'serverUrl');
        case 'ntfy':
          return hasUrl('serverUrl') && hasValue('topic');
        case 'feishu':
        case 'dingtalk':
        case 'wecom':
        case 'webhook':
          return hasUrl('webhookUrl');
        case 'telegram':
          return hasValue('botToken', undefined, 'apiBase') && hasValue('chatId') && hasUrl('apiBase');
        default:
          return false;
      }
    }

    function getChannelLabel(ch) {
      const lang = currentConfig?.language || 'zh-CN';
      const dict = NOTIFY_CHANNELS_I18N[lang] || NOTIFY_CHANNELS_I18N['zh-CN'];
      return dict[ch] || ch;
    }

    function formatNotifyDurHuman(sec, lang) {
      const n = Number(sec || 0);
      if (n <= 0) return '';
      const isEn = lang === 'en';
      const isJa = lang === 'ja';
      const isTw = lang === 'zh-TW' || lang === 'yue';
      if (n >= 60 && n % 60 === 0) {
        const m = Math.round(n / 60);
        if (isEn) return `${m} min`;
        if (isJa) return `${m} 分`;
        return isTw ? `${m} 分鐘` : `${m} 分钟`;
      }
      if (isEn) return `${n}s`;
      return `${n} 秒`;
    }

    function populateNotifyDurSelect(sel, t, currentSec) {
      if (!sel) return;
      const lang = currentConfig?.language || 'zh-CN';
      const targetVal = String(currentSec ?? 60);
      sel.innerHTML = '';
      let matched = false;
      for (const [val, text] of t.notifyDurOpts) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        if (targetVal === val) {
          opt.selected = true;
          matched = true;
        }
        sel.appendChild(opt);
      }
      if (!matched) {
        const opt = document.createElement('option');
        opt.value = targetVal;
        opt.textContent = `≥ ${formatNotifyDurHuman(Number(targetVal), lang) || `${targetVal}s`}`;
        opt.selected = true;
        sel.appendChild(opt);
      }
    }

    function getNotifyBadgeInfo(cfg) {
      const t = getT();
      const lang = currentConfig?.language || 'zh-CN';
      const chName = getChannelLabel(cfg.channel);
      const useLocal = notifyLoaded || notifyDirty;
      const configured = useLocal
        ? isNotifyConfiguredClient(cfg)
        : Boolean(lastStatus?.notify?.configured);
      const enabled = useLocal
        ? Boolean(cfg.enabled)
        : Boolean(lastStatus?.notify?.enabled);
      const minSec = Number(useLocal ? cfg.minDurationSec : (lastStatus?.notify?.minDurationSec ?? 180));

      if (!enabled) {
        return { text: t.notifyBadgeOff, cls: '', configured, enabled, chName, minSec };
      }
      if (!configured) {
        return { text: t.notifyBadgeUnconfigured, cls: 'is-warn', configured, enabled, chName, minSec };
      }
      const durText = formatNotifyDurHuman(minSec, lang);
      return { text: chName, cls: 'is-ok', configured, enabled, chName, minSec, durText };
    }

    function renderOverviewNotifyCard() {
      const t = getT();
      const lang = currentConfig?.language || 'zh-CN';
      const cfg = notifyConfig;
      const badgeInfo = getNotifyBadgeInfo(cfg);

      const sec = document.getElementById('overview-notify-card');
      const head = document.getElementById('ov-notify-head');
      if (sec && head) {
        const isCollapsed = collapsedGroups.has('ovNotify');
        sec.classList.toggle('is-collapsed', isCollapsed);
        head.setAttribute('aria-expanded', String(!isCollapsed));
      }

      const titleEl = document.getElementById('ov-notify-title');
      setSectionTitle(titleEl, 'notify', t.notifyTitle);

      const badgeEl = document.getElementById('ov-notify-badge');
      if (badgeEl) {
        badgeEl.className = `section-badge${badgeInfo.cls ? ' ' + badgeInfo.cls : ''}`;
        badgeEl.textContent = badgeInfo.text;
      }

      const ovToggle = document.getElementById('ov-notify-toggle');
      if (ovToggle) {
        ovToggle.checked = badgeInfo.enabled;
        const sw = ovToggle.closest('.switch');
        if (sw) sw.title = t.notifyLabels?.enabled?.[0] || t.notifyTitle;
      }

      const ovDurSel = document.getElementById('ov-notify-min-duration');
      if (ovDurSel) {
        populateNotifyDurSelect(ovDurSel, t, badgeInfo.minSec);
        ovDurSel.title = t.notifyLabels?.minDuration?.[0] || '';
      }

      const summaryEl = document.getElementById('ov-notify-summary');
      if (summaryEl) {
        if (badgeInfo.enabled && badgeInfo.configured) {
          summaryEl.textContent = t.notifyOvSummaryActive(
            badgeInfo.chName,
            badgeInfo.minSec,
            badgeInfo.durText || formatNotifyDurHuman(badgeInfo.minSec, lang)
          );
        } else if (badgeInfo.configured) {
          summaryEl.textContent = t.notifyOvSummaryDisabled(badgeInfo.chName);
        } else {
          summaryEl.textContent = t.notifyOvSummaryUnconfigured;
        }
      }

      const testLbl = document.getElementById('btn-ov-notify-test-lbl');
      if (testLbl) testLbl.textContent = t.btnNotifyTest;
      const testBtn = document.getElementById('btn-ov-notify-test');
      if (testBtn) testBtn.disabled = !badgeInfo.configured;

      const cfgLbl = document.getElementById('btn-ov-notify-config-lbl');
      if (cfgLbl) cfgLbl.textContent = t.btnNotifyConfig;
    }

    function renderNotifyCreds() {
      const t = getT();
      const box = document.getElementById('notify-creds-box');
      if (!box) return;
      const ch = notifyConfig.channel || 'serverchan';
      const schema = NOTIFY_CRED_SCHEMAS[ch] || [];
      const chData = notifyConfig.channels?.[ch] || {};
      box.innerHTML = '';

      for (const spec of schema) {
        if (spec.type === 'checkbox') {
          const row = document.createElement('div');
          row.className = 'row';
          row.style.padding = '6px 0 2px';
          const lblBox = document.createElement('div');
          lblBox.className = 'row-label';
          const [labelTxt, hintTxt] = t.credLabels?.[spec.key] || [spec.key, ''];
          const name = document.createElement('div');
          name.className = 'row-name';
          name.textContent = labelTxt;
          lblBox.appendChild(name);
          if (hintTxt) {
            const desc = document.createElement('div');
            desc.className = 'row-desc';
            desc.textContent = hintTxt;
            lblBox.appendChild(desc);
          }
          const sw = document.createElement('label');
          sw.className = 'switch';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.id = `notify-cred-${ch}-${spec.key}`;
          cb.checked = chData[spec.key] !== false;
          cb.addEventListener('change', () => {
            if (!notifyConfig.channels[ch]) notifyConfig.channels[ch] = {};
            notifyConfig.channels[ch][spec.key] = cb.checked;
            notifyDirty = true;
            updateNotifyBadgesAndDirtyHint();
          });
          const track = document.createElement('span');
          track.className = 'switch-track';
          sw.appendChild(cb);
          sw.appendChild(track);
          row.appendChild(lblBox);
          row.appendChild(sw);
          box.appendChild(row);
          continue;
        }
        const field = document.createElement('div');
        field.className = 'notify-field';
        const head = document.createElement('div');
        head.className = 'notify-field-head';
        const lbl = document.createElement('label');
        lbl.className = 'notify-field-label';
        const inputId = `notify-cred-${ch}-${spec.key}`;
        lbl.setAttribute('for', inputId);
        const [labelTxt, hintTxt] = t.credLabels?.[spec.key] || [spec.key, ''];
        lbl.textContent = labelTxt;
        head.appendChild(lbl);
        if (hintTxt) {
          const hint = document.createElement('span');
          hint.className = 'notify-field-hint';
          hint.textContent = hintTxt;
          head.appendChild(hint);
        }
        field.appendChild(head);

        const fieldKey = `${ch}.${spec.key}`;
        const wrap = document.createElement('div');
        wrap.className = spec.secret ? 'notify-input-wrap has-eye' : 'notify-input-wrap';

        const inp = document.createElement('input');
        inp.id = inputId;
        inp.className = 'notify-input';
        inp.type = spec.secret && !revealedCredFields.has(fieldKey) ? 'password' : 'text';
        inp.autocomplete = 'off';
        inp.spellcheck = false;
        const hasSavedValue = notifySavedFields[ch]?.includes(spec.key);
        const displayPlaceholder = () => !Object.hasOwn(chData, spec.key) && hasSavedValue
          ? t.notifyFieldSaved : (spec.placeholder || '');
        inp.placeholder = displayPlaceholder();
        inp.value = String(chData[spec.key] || '');
        inp.addEventListener('input', () => {
          if (!notifyConfig.channels[ch]) notifyConfig.channels[ch] = {};
          if (!inp.value && hasSavedValue && chData[spec.key] !== '') delete chData[spec.key];
          else chData[spec.key] = inp.value;
          inp.placeholder = displayPlaceholder();
          notifyDirty = true;
          updateNotifyBadgesAndDirtyHint();
        });
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void persistNotifyConfig();
          }
        });
        wrap.appendChild(inp);

        if (spec.secret) {
          const eye = document.createElement('button');
          eye.type = 'button';
          eye.className = 'notify-eye-btn';
          eye.title = 'Show / Hide';
          const setEyeIcon = () => {
            const shown = revealedCredFields.has(fieldKey);
            eye.innerHTML = shown
              ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
          };
          setEyeIcon();
          eye.addEventListener('click', () => {
            if (revealedCredFields.has(fieldKey)) revealedCredFields.delete(fieldKey);
            else revealedCredFields.add(fieldKey);
            inp.type = revealedCredFields.has(fieldKey) ? 'text' : 'password';
            setEyeIcon();
          });
          wrap.appendChild(eye);
        }

        field.appendChild(wrap);
        if (hasSavedValue) {
          const clear = document.createElement('button');
          clear.type = 'button';
          clear.className = 'tool-btn';
          clear.textContent = t.notifyFieldClear;
          clear.addEventListener('click', () => {
            chData[spec.key] = '';
            inp.value = '';
            inp.placeholder = displayPlaceholder();
            notifyDirty = true;
            updateNotifyBadgesAndDirtyHint();
          });
          field.appendChild(clear);
        }
        box.appendChild(field);
      }
    }

    function updateNotifyBadgesAndDirtyHint() {
      const t = getT();
      const badgeInfo = getNotifyBadgeInfo(notifyConfig);
      const secBadge = document.getElementById('notify-section-badge');
      if (secBadge) {
        secBadge.className = `section-badge${badgeInfo.cls ? ' ' + badgeInfo.cls : ''}`;
        secBadge.textContent = badgeInfo.text;
      }
      const dirtyEl = document.getElementById('notify-dirty-hint');
      if (dirtyEl) {
        dirtyEl.textContent = t.notifyDirtyHint;
        dirtyEl.classList.toggle('is-visible', notifyDirty);
      }
      renderOverviewNotifyCard();
    }

    function renderNotifySection({ rebuildCreds = true } = {}) {
      const t = getT();
      const lang = currentConfig?.language || 'zh-CN';
      const sec = document.getElementById('notify-section');
      const head = document.getElementById('notify-section-head');
      if (sec && head) {
        const isCollapsed = typeof isSettingsGroupCollapsed === 'function'
          ? isSettingsGroupCollapsed('notify')
          : (Boolean(typeof fineTuneOpen !== 'undefined' && fineTuneOpen) || collapsedGroups.has('notify'));
        sec.classList.toggle('is-collapsed', isCollapsed);
        head.setAttribute('aria-expanded', String(!isCollapsed));
      }

      const titleEl = document.getElementById('notify-section-title');
      setSectionTitle(titleEl, 'notify', t.grpNotify || t.notifyTitle);

      const setLbl = (prefix, key) => {
        const [n, d] = t.notifyLabels[key] || [key, ''];
        const ne = document.getElementById(`${prefix}-name`);
        const de = document.getElementById(`${prefix}-desc`);
        if (ne) ne.textContent = n;
        if (de) de.textContent = d;
      };
      setLbl('notify-enabled', 'enabled');
      setLbl('notify-channel', 'channel');
      setLbl('notify-min-dur', 'minDuration');
      setLbl('notify-only-idle', 'onlyIdle');
      setLbl('notify-suppress-children', 'suppressChildren');
      setLbl('notify-on-error', 'onError');
      setLbl('notify-skip-canceled', 'skipCanceled');
      setLbl('notify-include-summary', 'includeSummary');

      const enabledEl = document.getElementById('notify-enabled');
      if (enabledEl) enabledEl.checked = Boolean(notifyConfig.enabled);

      const chSel = document.getElementById('notify-channel');
      if (chSel) {
        const chLabels = NOTIFY_CHANNELS_I18N[lang] || NOTIFY_CHANNELS_I18N['zh-CN'];
        chSel.innerHTML = '';
        for (const [val, text] of Object.entries(chLabels)) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = text;
          if (notifyConfig.channel === val) opt.selected = true;
          chSel.appendChild(opt);
        }
      }

      const durSel = document.getElementById('notify-min-duration');
      if (durSel) {
        populateNotifyDurSelect(durSel, t, notifyConfig.minDurationSec ?? 180);
      }

      const idleEl = document.getElementById('notify-only-idle');
      if (idleEl) idleEl.checked = notifyConfig.onlyFullyIdle !== false;
      const childEl = document.getElementById('notify-suppress-children');
      if (childEl) childEl.checked = notifyConfig.suppressChildNotifications !== false;
      const errEl = document.getElementById('notify-on-error');
      if (errEl) errEl.checked = notifyConfig.notifyOnError !== false;
      const cancelEl = document.getElementById('notify-skip-canceled');
      if (cancelEl) cancelEl.checked = notifyConfig.skipUserCanceled !== false;
      const sumEl = document.getElementById('notify-include-summary');
      if (sumEl) sumEl.checked = notifyConfig.includeSummary !== false;

      const testLbl = document.getElementById('btn-notify-test-lbl');
      if (testLbl) testLbl.textContent = t.btnNotifyTest;
      const saveLbl = document.getElementById('btn-notify-save-lbl');
      if (saveLbl) saveLbl.textContent = t.btnNotifySave;

      const credBox = document.getElementById('notify-creds-box');
      const credFocused = Boolean(credBox && document.activeElement && credBox.contains(document.activeElement));
      if (rebuildCreds && !credFocused) {
        renderNotifyCreds();
      }
      updateNotifyBadgesAndDirtyHint();
      renderSettingsRail();
    }

    async function loadNotifyConfig() {
      if (notifyDirty || notifyLoading || notifySaving) return;
      notifyLoading = true;
      const versionBeforeRead = notifyWriteVersion;
      try {
        const res = await apiFetch('/api/notify/read');
        if (!res.ok) return;
        const data = await res.json();
        if (data?.config && !notifyDirty && !notifySaving && versionBeforeRead === notifyWriteVersion) {
          acceptNotifyConfig(data);
        }
      } catch {
        // The sidecar may be restarting.
      } finally {
        notifyLoading = false;
      }
    }

    async function persistNotifyConfig({ silent = false } = {}) {
      if (notifySaving) return false;
      const t = getT();
      const cardIds = ['notify-section', 'overview-notify-card'];
      notifySaving = true;
      notifyWriteVersion += 1;
      for (const id of cardIds) document.getElementById(id).inert = true;
      try {
        const res = await apiFetch('/api/notify', {
          body: JSON.stringify({ config: notifyPatch() }),
        });
        const data = await res.json();
        if (!res.ok || !data?.ok || !data.config) throw new Error(data?.error || `HTTP ${res.status}`);
        acceptNotifyConfig(data);
        if (!silent) showToast(t.notifySavedToast);
        return true;
      } catch (err) {
        showToast(t.saveErrToast(err.message));
        return false;
      } finally {
        notifySaving = false;
        for (const id of cardIds) document.getElementById(id).inert = false;
      }
    }

    async function triggerTestNotify(triggerBtn) {
      const t = getT();
      if (!isNotifyConfiguredClient(notifyConfig)) {
        showToast(t.notifyNeedConfigToast);
        expandGroupAndScroll('notify', 'notify-section');
        return;
      }
      if (triggerBtn) triggerBtn.disabled = true;
      showToast(t.notifyTestSending);
      try {
        const res = await apiFetch('/api/notify/test', {
          body: JSON.stringify({ config: notifyPatch() }),
        });
        const data = await res.json();
        if (!res.ok || !data?.ok) {
          const errText = data?.error === 'not_configured' ? t.notifyNeedConfigToast : (data?.error || `HTTP ${res.status}`);
          showToast(t.notifyTestFail(errText));
          return;
        }
        showToast(t.notifyTestOk(data.latencyMs ?? 0));
      } catch (err) {
        showToast(t.notifyTestFail(err.message));
      } finally {
        if (triggerBtn) {
          triggerBtn.disabled = triggerBtn.id === 'btn-ov-notify-test' && !isNotifyConfiguredClient(notifyConfig);
        }
      }
    }

