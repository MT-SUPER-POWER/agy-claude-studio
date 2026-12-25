    function formatCompatDate(raw) {
      if (!raw) return '';
      const s = String(raw).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) return s;
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    let isUpgradingNow = false;
    let upgradePillHostedByDock = false;
    let upgradeModalBound = false;
    let upgradeModalFetchSeq = 0;
    let pendingUpgradeConfirmTarget = null;
    const DEFAULT_GITHUB_RELEASE_URL = 'https://github.com/eosglyph/agy-claude-studio/releases/latest';

    function formatReleaseDate(raw) {
      if (!raw) return '';
      const d = new Date(String(raw).trim());
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function isSafeGithubReleaseUrl(raw) {
      try {
        const u = new URL(String(raw || '').trim());
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        return host === 'github.com' || host === 'www.github.com';
      } catch {
        return false;
      }
    }

    function resolveSafeReleaseUrl(raw) {
      return isSafeGithubReleaseUrl(raw) ? String(raw).trim() : DEFAULT_GITHUB_RELEASE_URL;
    }

    function selectClientLocalizedReleaseNotes(rawNotes, lang) {
      let clean = String(rawNotes || '').replace(/\r\n?/g, '\n').trim();
      if (!clean) return '';
      clean = clean.replace(/^(?:>\s*\[[^\]]+\]\(#[^)]+\)(?:\s*[·|]\s*\[[^\]]+\]\(#[^)]+\))*\s*\n+)+/i, '');
      clean = clean.replace(/(?:^|\n)##\s+(?:下载与安装|下載與安裝|Downloads?\s*(?:&|and)\s*Install)(?=\s|\/|·|$)[\s\S]*$/i, '');
      clean = clean.replace(/(?:\n---+\s*)+$/g, '').trimEnd();
      clean = clean.replace(/(?:^|\n)\*\*Full Changelog\*\*:[^\n]*\s*$/i, '').trimEnd();
      clean = clean.replace(/(?:\n---+\s*)+$/g, '').trim();
      if (!clean) return '';
      const zhRe = /^#{2,3}\s+(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\s*(?:更新亮点|更新亮點|更新说明|更新說明)|中文(?:更新说明|更新說明|说明|說明)?)\s*$/im;
      const enRe = /^#{2,3}\s+(?:What'?s\s+New(?:\s+in\s+v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)?|English(?:\s+Notes)?)\s*$/im;
      const zhMatch = zhRe.exec(clean);
      const enMatch = enRe.exec(clean);
      const wantZh = lang === 'zh-CN' || lang === 'zh-TW' || lang === 'yue';
      if (zhMatch && enMatch) {
        const zhStart = zhMatch.index;
        const enStart = enMatch.index;
        const slice = wantZh
          ? (zhStart < enStart ? clean.slice(zhStart + zhMatch[0].length, enStart) : clean.slice(zhStart + zhMatch[0].length))
          : (enStart < zhStart ? clean.slice(enStart + enMatch[0].length, zhStart) : clean.slice(enStart + enMatch[0].length));
        return slice.replace(/(?:\n---+\s*)+$/g, '').trim();
      }
      // Strip a single redundant top-level version wrapper heading (e.g. `### v2.6.0 更新亮点`)
      return clean
        .replace(/^#{2,3}\s+(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\s*(?:更新亮点|更新亮點|更新说明|更新說明)|What'?s\s+New(?:\s+in\s+v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)?)\s*\n+/i, '')
        .trim();
    }

    function appendSafeInlineMarkdown(parent, rawText, depth = 0) {
      const text = String(rawText || '');
      if (depth > 2) {
        parent.appendChild(document.createTextNode(text));
        return;
      }
      const tokenRe = /(\*\*([^*\n]+?)\*\*|`([^`\n]+?)`|\[([^\]\n]+?)\]\((https?:\/\/[^\s)]+)\))/g;
      let cursor = 0;
      let match;
      while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > cursor) {
          parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
        }
        if (match[2] !== undefined) {
          const strong = document.createElement('strong');
          appendSafeInlineMarkdown(strong, match[2], depth + 1);
          parent.appendChild(strong);
        } else if (match[3] !== undefined) {
          const code = document.createElement('code');
          code.textContent = match[3];
          parent.appendChild(code);
        } else if (match[4] !== undefined && match[5] !== undefined) {
          if (isSafeGithubReleaseUrl(match[5])) {
            const a = document.createElement('a');
            a.href = match[5];
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = match[4];
            a.addEventListener?.('click', (ev) => ev.stopPropagation?.());
            parent.appendChild(a);
          } else {
            parent.appendChild(document.createTextNode(match[4]));
          }
        }
        cursor = tokenRe.lastIndex;
      }
      if (cursor < text.length) {
        parent.appendChild(document.createTextNode(text.slice(cursor)));
      }
    }

    function splitStructuredBulletItem(rawText) {
      const text = String(rawText || '').trim();
      const match = text.match(/^\*\*([^*\n]+?)\*\*\s*[:：]\s*(.+)$/);
      if (!match) return null;
      const title = match[1].trim();
      const detail = match[2].trim();
      if (!title || !detail) return null;
      return { title, detail };
    }

    function renderReleaseNotesMarkdown(container, rawMarkdown, emptyText) {
      if (!container) return;
      container.textContent = '';
      const localized = selectClientLocalizedReleaseNotes(rawMarkdown, currentConfig?.language || 'zh-CN');
      if (!localized) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'upgrade-notes-state';
        emptyEl.textContent = emptyText || '';
        container.appendChild(emptyEl);
        return;
      }

      // First pass: parse into structured blocks so verbose releases can render as a compact scannable checklist
      const blocks = [];
      const lines = localized.split('\n');
      let curList = null;
      let paraLines = [];
      let inCodeBlock = false;
      let codeLines = [];

      const flushPara = () => {
        if (!paraLines.length) return;
        blocks.push({ type: 'para', text: paraLines.join(' ') });
        paraLines = [];
      };
      const flushList = () => {
        curList = null;
      };
      const flushCode = () => {
        if (!codeLines.length) return;
        blocks.push({ type: 'code', text: codeLines.join('\n') });
        codeLines = [];
      };

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (/^```/.test(line)) {
          if (inCodeBlock) {
            flushCode();
            inCodeBlock = false;
          } else {
            flushPara();
            flushList();
            inCodeBlock = true;
          }
          continue;
        }
        if (inCodeBlock) {
          codeLines.push(rawLine);
          continue;
        }
        if (!line || /^---+$/.test(line)) {
          flushPara();
          flushList();
          continue;
        }
        const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
        if (headingMatch) {
          flushPara();
          flushList();
          blocks.push({ type: 'heading', text: headingMatch[1].trim() });
          continue;
        }
        const bulletMatch = line.match(/^(?:[-*+]\s+|\d+\.\s+)(.+)$/);
        if (bulletMatch) {
          flushPara();
          if (!curList) {
            curList = { type: 'list', items: [] };
            blocks.push(curList);
          }
          curList.items.push(bulletMatch[1].trim());
          continue;
        }
        const quoteMatch = line.match(/^>\s*(.+)$/);
        if (quoteMatch) {
          flushPara();
          flushList();
          blocks.push({ type: 'quote', text: quoteMatch[1].trim() });
          continue;
        }
        flushList();
        paraLines.push(line);
      }
      if (inCodeBlock) flushCode();
      flushPara();

      const firstHeadingIdx = blocks.findIndex((b) => b.type === 'heading');
      let structuredBulletCount = 0;
      let totalBulletCount = 0;
      for (const b of blocks) {
        if (b.type !== 'list') continue;
        for (const item of b.items) {
          totalBulletCount += 1;
          if (splitStructuredBulletItem(item)) structuredBulletCount += 1;
        }
      }
      // Collapse detailed `**Title**: long body` items into crisp 1-line expandable rows when notes are lengthy
      const useCompactExpandable = structuredBulletCount >= 3 || (structuredBulletCount >= 1 && localized.length > 360);
      const dropLeadSummary = useCompactExpandable && firstHeadingIdx > 0 && totalBulletCount >= 3;

      for (let i = 0; i < blocks.length; i += 1) {
        const block = blocks[i];
        if (dropLeadSummary && i < firstHeadingIdx && block.type === 'para') continue;

        if (block.type === 'heading') {
          const h = document.createElement('h2');
          h.className = 'upgrade-notes-sec';
          h.textContent = block.text;
          container.appendChild(h);
          continue;
        }
        if (block.type === 'para') {
          const p = document.createElement('p');
          p.className = 'upgrade-notes-p';
          appendSafeInlineMarkdown(p, block.text);
          container.appendChild(p);
          continue;
        }
        if (block.type === 'quote') {
          const q = document.createElement('p');
          q.className = 'upgrade-notes-quote';
          appendSafeInlineMarkdown(q, block.text);
          container.appendChild(q);
          continue;
        }
        if (block.type === 'code') {
          const pre = document.createElement('pre');
          pre.className = 'upgrade-notes-code';
          const code = document.createElement('code');
          code.textContent = block.text;
          pre.appendChild(code);
          container.appendChild(pre);
          continue;
        }
        if (block.type === 'list') {
          const ul = document.createElement('ul');
          ul.className = useCompactExpandable ? 'upgrade-notes-list is-compact' : 'upgrade-notes-list';
          for (const itemText of block.items) {
            const li = document.createElement('li');
            const split = useCompactExpandable ? splitStructuredBulletItem(itemText) : null;
            if (split) {
              const det = document.createElement('details');
              det.className = 'upgrade-notes-item';
              const sum = document.createElement('summary');
              sum.className = 'upgrade-notes-summary';
              const titleSpan = document.createElement('span');
              titleSpan.className = 'upgrade-notes-item-title';
              appendSafeInlineMarkdown(titleSpan, split.title);
              const chev = document.createElement('span');
              chev.className = 'upgrade-notes-item-chev';
              chev.setAttribute('aria-hidden', 'true');
              chev.textContent = '›';
              sum.append(titleSpan, chev);
              const detailDiv = document.createElement('div');
              detailDiv.className = 'upgrade-notes-detail';
              appendSafeInlineMarkdown(detailDiv, split.detail);
              det.append(sum, detailDiv);
              li.appendChild(det);
            } else {
              appendSafeInlineMarkdown(li, itemText);
            }
            ul.appendChild(li);
          }
          container.appendChild(ul);
        }
      }

      if (!container.childNodes.length) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'upgrade-notes-state';
        emptyEl.textContent = emptyText || '';
        container.appendChild(emptyEl);
      }
    }

    function isUpgradeModalOpen(modal) {
      return Boolean(modal && (modal.open === true || (typeof modal.hasAttribute === 'function' && modal.hasAttribute('open'))));
    }

    function closeUpgradeNotesModal(result = 'cancel') {
      const modal = document.getElementById('upgrade-notes-modal');
      if (!modal || !isUpgradeModalOpen(modal)) return;
      upgradeModalFetchSeq += 1;
      if (typeof modal.close === 'function') {
        modal.close(result);
      } else {
        modal.returnValue = result;
        modal.open = false;
        modal.hidden = true;
        if (typeof modal.dispatchEvent === 'function' && typeof Event === 'function') {
          modal.dispatchEvent(new Event('close'));
        }
      }
    }

    function bindUpgradeNotesModalOnce(modal) {
      if (upgradeModalBound || !modal) return;
      upgradeModalBound = true;
      const closeBtn = document.getElementById('btn-upgrade-notes-close');
      const cancelBtn = document.getElementById('btn-upgrade-notes-cancel');
      const confirmBtn = document.getElementById('btn-upgrade-notes-confirm');
      closeBtn?.addEventListener('click', () => closeUpgradeNotesModal('cancel'));
      cancelBtn?.addEventListener('click', () => closeUpgradeNotesModal('cancel'));
      confirmBtn?.addEventListener('click', () => closeUpgradeNotesModal('confirm'));
      modal.addEventListener('close', () => {
        const action = String(modal.returnValue || '');
        modal.returnValue = '';
        upgradeModalFetchSeq += 1;
        const confirmed = pendingUpgradeConfirmTarget;
        pendingUpgradeConfirmTarget = null;
        if (action === 'confirm' && confirmed && typeof triggerSelfUpdate === 'function') {
          void triggerSelfUpdate(confirmed);
        }
      });
      // Progressive fallback for browsers without <dialog closedby="any">
      const supportsClosedBy = typeof HTMLDialogElement !== 'undefined'
        && HTMLDialogElement.prototype
        && 'closedBy' in HTMLDialogElement.prototype;
      if (!supportsClosedBy) {
        const isOutsideDialog = (ev) => {
          if (typeof modal.getBoundingClientRect !== 'function') return false;
          const r = modal.getBoundingClientRect();
          return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
        };
        let pressedOutside = false;
        modal.addEventListener('pointerdown', (ev) => {
          pressedOutside = isOutsideDialog(ev);
        });
        modal.addEventListener('pointerup', (ev) => {
          if (pressedOutside && isOutsideDialog(ev)) {
            pressedOutside = false;
            closeUpgradeNotesModal('cancel');
          } else {
            pressedOutside = false;
          }
        });
      }
    }

    function openUpgradeNotesModal() {
      if (isUpgradingNow || (typeof isRestartRequiredState === 'function' && isRestartRequiredState())) return;
      const modal = document.getElementById('upgrade-notes-modal');
      if (!modal) {
        if (typeof triggerSelfUpdate === 'function') void triggerSelfUpdate();
        return;
      }
      bindUpgradeNotesModalOnce(modal);

      const t = getT();
      const copy = t.upgradeModal || TEXTS['zh-CN'].upgradeModal;
      const info = lastUpdateCheck || {};
      const curVer = String(info.currentVersion || lastStatus?.version || '').replace(/^v/i, '');
      const latestVer = String(info.latestVersion || '').replace(/^v/i, '');
      const targetTag = String(info.latestTag || (latestVer ? `v${latestVer}` : '')).trim();
      const canAuto = Boolean(info.canAutoUpdate ?? lastStatus?.update?.canAutoUpdate);
      const updateMode = info.updateMode || lastStatus?.update?.updateMode || '';
      const rawReleaseUrl = info.releaseUrl || lastStatus?.update?.releaseUrl || DEFAULT_GITHUB_RELEASE_URL;
      const safeReleaseUrl = resolveSafeReleaseUrl(rawReleaseUrl);
      pendingUpgradeConfirmTarget = {
        targetTag,
        latestVersion: latestVer,
        canAutoUpdate: canAuto,
        updateMode,
        releaseUrl: safeReleaseUrl,
      };

      const verEl = document.getElementById('upgrade-notes-ver');
      const betaEl = document.getElementById('upgrade-notes-beta');
      const titleEl = document.getElementById('upgrade-notes-title');
      const metaEl = document.getElementById('upgrade-notes-meta');
      const bodyEl = document.getElementById('upgrade-notes-body');
      const linkEl = document.getElementById('upgrade-notes-link');
      const closeBtn = document.getElementById('btn-upgrade-notes-close');
      const cancelBtn = document.getElementById('btn-upgrade-notes-cancel');
      const confirmBtn = document.getElementById('btn-upgrade-notes-confirm');

      if (verEl) {
        verEl.textContent = curVer && latestVer && curVer !== latestVer
          ? `v${curVer} → v${latestVer}`
          : latestVer
          ? `v${latestVer}`
          : targetTag || 'Update';
      }
      if (betaEl) betaEl.hidden = !info.isPrerelease;
      if (titleEl) titleEl.textContent = copy.title;
      if (closeBtn) closeBtn.setAttribute('aria-label', copy.closeLabel || 'Close');
      if (cancelBtn) cancelBtn.textContent = copy.cancel;
      if (confirmBtn) {
        confirmBtn.textContent = canAuto ? copy.confirm : copy.openRelease;
        confirmBtn.disabled = Boolean(canAuto && !targetTag);
      }
      if (linkEl) {
        linkEl.href = safeReleaseUrl;
        linkEl.textContent = copy.openGithub;
      }
      if (metaEl) {
        metaEl.classList.remove('is-warn');
        if (!canAuto) {
          metaEl.textContent = updateMode === 'dirty_git' ? copy.dirtyGitHint : copy.manualHint;
          metaEl.classList.add('is-warn');
          metaEl.hidden = false;
        } else {
          const pubDate = formatReleaseDate(info.publishedAt);
          if (pubDate) {
            metaEl.textContent = copy.publishedAt(pubDate);
            metaEl.hidden = false;
          } else {
            metaEl.textContent = '';
            metaEl.hidden = true;
          }
        }
      }

      const inlineNotes = String(info.releaseNotes || '').trim();
      const canFetchNotes = Boolean(!inlineNotes && targetTag && typeof apiFetch === 'function');
      const seq = ++upgradeModalFetchSeq;
      if (inlineNotes) {
        renderReleaseNotesMarkdown(bodyEl, inlineNotes, copy.empty);
      } else if (canFetchNotes && bodyEl) {
        bodyEl.textContent = '';
        const loadEl = document.createElement('div');
        loadEl.className = 'upgrade-notes-state';
        loadEl.textContent = copy.loading;
        bodyEl.appendChild(loadEl);
      } else {
        renderReleaseNotesMarkdown(bodyEl, '', copy.empty);
      }

      modal.returnValue = '';
      if (!isUpgradeModalOpen(modal)) {
        if (typeof modal.showModal === 'function') {
          modal.showModal();
        } else {
          modal.hidden = false;
          modal.open = true;
        }
      }
      if (bodyEl) bodyEl.scrollTop = 0;

      if (canFetchNotes) {
        void (async () => {
          try {
            const res = await apiFetch('/api/release-notes', {
              body: JSON.stringify({ tag: targetTag }),
            });
            const data = res?.ok ? await res.json() : null;
            if (seq !== upgradeModalFetchSeq || !isUpgradeModalOpen(modal)) return;
            const fetchedNotes = String(data?.releaseNotes || '').trim();
            if (data?.ok && fetchedNotes) {
              if (lastUpdateCheck && String(lastUpdateCheck.latestTag || '').toLowerCase() === targetTag.toLowerCase()) {
                lastUpdateCheck.releaseNotes = fetchedNotes;
              }
              renderReleaseNotesMarkdown(bodyEl, fetchedNotes, copy.empty);
            } else {
              renderReleaseNotesMarkdown(bodyEl, '', copy.empty);
            }
          } catch {
            if (seq !== upgradeModalFetchSeq || !isUpgradeModalOpen(modal)) return;
            renderReleaseNotesMarkdown(bodyEl, '', copy.empty);
          }
        })();
      }
    }

    function postUpgradePillToHost(state) {
      try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window && typeof window.parent.postMessage === 'function') {
          window.parent.postMessage({
            type: 'ag-cs:upgrade-pill',
            visible: Boolean(state?.visible),
            text: String(state?.text || ''),
            title: String(state?.title || ''),
            disabled: Boolean(state?.disabled),
          }, '*');
        }
      } catch {}
    }

    function setUpgradePillHostedByDock(hosted) {
      const next = Boolean(hosted);
      const changed = next !== upgradePillHostedByDock;
      upgradePillHostedByDock = next;
      // Sync current state back once when Dock attaches so late-attached Docks show the pill immediately
      renderHeaderUpgradePill({ syncHost: changed && next });
    }

    function renderPendingRestartState() {
      const t = getT();
      const restartRequired = typeof isRestartRequiredState === 'function' && isRestartRequiredState();
      const shell = document.querySelector?.('.studio-shell');
      if (shell && typeof shell.setAttribute === 'function') {
        if (restartRequired) shell.setAttribute('data-restart-locked', '1');
        else shell.removeAttribute?.('data-restart-locked');
      }
      const banner = document.getElementById('restart-banner');
      if (banner) {
        banner.hidden = !restartRequired;
        if (restartRequired) {
          const incomplete = Boolean(upgradeState?.incompleteRollback);
          const nextVer = String(upgradeState?.installedVersion || lastStatus?.installedVersion || '').replace(/^v/i, '');
          const titleEl = document.getElementById('restart-banner-title');
          const descEl = document.getElementById('restart-banner-desc');
          const btnEl = document.getElementById('btn-restart-relaunch');
          if (titleEl) {
            titleEl.textContent = incomplete
              ? (t.restartBannerIncompleteTitle || t.upgradeNeedsRestart)
              : (typeof t.restartBannerTitle === 'function' ? t.restartBannerTitle(nextVer) : t.upgradeNeedsRestart);
          }
          if (descEl) {
            descEl.textContent = incomplete
              ? (t.restartBannerIncompleteDesc || t.upgradeNeedsRestart)
              : (t.restartBannerDesc || t.upgradeNeedsRestart);
          }
          if (btnEl) {
            btnEl.textContent = t.btnRestartHost || t.btnRelaunch || 'Restart Antigravity';
            btnEl.hidden = lastStatus?.cdp?.canRelaunch === false;
          }
        }
      }
      if (restartRequired) {
        closeUpgradeNotesModal('cancel');
      }
      const lockIds = [
        'btn-reinject',
        'btn-reset',
        'btn-reset-confirm',
        'btn-self-update',
        'btn-check-update',
        'btn-sync-compat',
        'btn-sync-i18n-pack',
        'btn-reset-i18n-pack',
        'btn-notify-save',
        'ov-notify-toggle',
        'ov-notify-min-duration',
        'btn-script-add',
        'btn-script-save',
        'chk-receive-prerelease',
      ];
      for (const id of lockIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (restartRequired) {
          el.disabled = true;
          el.setAttribute?.('aria-disabled', 'true');
        } else if (el.getAttribute?.('aria-disabled') === 'true') {
          el.removeAttribute?.('aria-disabled');
        }
      }
      if (restartRequired) {
        for (const containerId of ['sections', 'notify-section-body', 'scripts-list']) {
          const box = document.getElementById(containerId);
          if (!box || typeof box.querySelectorAll !== 'function') continue;
          const selector = containerId === 'scripts-list'
            ? 'button[data-script-write="1"]'
            : 'input, select, textarea, button.sub-seg-btn, button.custom-select-trigger, button.compact-preset-save, button.smart-rename-save';
          for (const ctrl of box.querySelectorAll(selector)) {
            ctrl.disabled = true;
            ctrl.setAttribute?.('aria-disabled', 'true');
          }
        }
      }
    }

    function renderHeaderUpgradePill({ syncHost = true } = {}) {
      const t = getT();
      const pill = document.getElementById('btn-header-upgrade');
      const restartRequired = typeof isRestartRequiredState === 'function' && isRestartRequiredState();
      const hasUpdate = !restartRequired && Boolean(lastUpdateCheck?.hasUpdate && lastUpdateCheck?.latestVersion);
      const visible = !restartRequired && (hasUpdate || isUpgradingNow);
      const text = isUpgradingNow
        ? t.upgradeRunning
        : hasUpdate
        ? t.upgradePill(lastUpdateCheck.latestVersion)
        : '';
      const title = isUpgradingNow
        ? t.updateRunning
        : hasUpdate
        ? t.updateAvailableTitle(lastUpdateCheck.latestVersion)
        : '';
      if (syncHost) {
        postUpgradePillToHost({ visible, text, title, disabled: isUpgradingNow });
      }
      if (!pill) return;
      if (!visible || upgradePillHostedByDock) {
        pill.hidden = true;
        return;
      }
      pill.hidden = false;
      pill.disabled = isUpgradingNow;
      pill.textContent = text;
      pill.title = title;
    }

    function renderUpdateCard() {
      const t = getT();
      const lang = currentConfig?.language || 'zh-CN';
      const isZh = lang === 'zh-CN' || lang === 'zh-TW' || lang === 'yue';
      const sec = document.getElementById('update-section');
      const head = document.getElementById('update-section-head');
      if (sec && head) {
        const isCollapsed = typeof isSettingsGroupCollapsed === 'function'
          ? isSettingsGroupCollapsed('updates')
          : (Boolean(typeof fineTuneOpen !== 'undefined' && fineTuneOpen) || collapsedGroups.has('updates'));
        sec.classList.toggle('is-collapsed', isCollapsed);
        head.setAttribute('aria-expanded', String(!isCollapsed));
      }

      const titleEl = document.getElementById('update-section-title');
      setSectionTitle(
        titleEl,
        'updates',
        lang === 'zh-CN' ? '版本更新' : (lang === 'zh-TW' || lang === 'yue') ? '版本更新' : lang === 'ja' ? 'アップデート' : 'Updates & Sync'
      );
      const verStr = `v${lastStatus?.version || '2.2.3'}`;
      const restartRequired = typeof isRestartRequiredState === 'function' && isRestartRequiredState();
      const installedVer = String(upgradeState?.installedVersion || lastStatus?.installedVersion || '').replace(/^v/i, '');
      const badgeEl = document.getElementById('update-section-badge');
      if (badgeEl) {
        badgeEl.textContent = restartRequired
          ? (t.pendingRestartShort || '待重启')
          : lastUpdateCheck?.hasUpdate
          ? `v${lastUpdateCheck.latestVersion}${lastUpdateCheck.isPrerelease ? ' · Beta' : ''}`
          : verStr;
        badgeEl.classList.toggle('is-compat', !restartRequired && Boolean(lastUpdateCheck?.hasUpdate));
        badgeEl.classList.toggle('is-warn', restartRequired);
      }

      const preTitleEl = document.getElementById('prerelease-meta-title');
      const preDescEl = document.getElementById('prerelease-meta-desc');
      const preChkEl = document.getElementById('chk-receive-prerelease');
      if (preTitleEl) {
        preTitleEl.textContent =
          lang === 'zh-CN'
            ? '接受测试版本推送'
            : lang === 'zh-TW'
            ? '接受測試版本推送'
            : lang === 'yue'
            ? '接收測試版本推送'
            : lang === 'ja'
            ? 'テスト版の配信を受け取る'
            : 'Receive Pre-release Updates';
      }
      if (preDescEl) {
        preDescEl.textContent =
          lang === 'zh-CN'
            ? '测试版本可能会有各种预期之外的问题，请慎重考虑选择'
            : lang === 'zh-TW'
            ? '測試版本可能會有各種預期之外的問題，請慎重考慮選擇'
            : lang === 'yue'
            ? '測試版本可能會有各種預期之外嘅問題，請慎重考慮選擇'
            : lang === 'ja'
            ? 'テスト版には予期しない不具合が含まれる可能性があります。慎重にご判断ください'
            : 'Pre-release builds may contain unexpected issues. Please enable with caution.';
      }
      if (preChkEl) {
        preChkEl.checked = Boolean(currentConfig?.receivePrerelease);
      }

      const packK = document.getElementById('i18n-pack-meta-k');
      const packV = document.getElementById('i18n-pack-meta-v');
      const packSub = document.getElementById('i18n-pack-meta-sub');
      const packSyncBtn = document.getElementById('btn-sync-i18n-pack');
      const packSyncLbl = document.getElementById('btn-sync-i18n-pack-lbl');
      const packResetBtn = document.getElementById('btn-reset-i18n-pack');
      const packResetLbl = document.getElementById('btn-reset-i18n-pack-lbl');
      const pInfo = lastStatus?.i18nPack || {};
      if (packK) {
        packK.textContent = lang === 'zh-CN' ? '翻译词库' : (lang === 'zh-TW' || lang === 'yue') ? '翻譯詞庫' : lang === 'ja' ? '翻訳辞書' : 'Translation Pack';
      }
      if (packV) {
        if (pInfo.supported === false || lang === 'en') {
          packV.textContent = isZh ? 'English (原生)' : lang === 'ja' ? 'English (標準)' : 'English (Native)';
        } else {
          const dCnt = Number(pInfo.dictCount || 0);
          const rCnt = Number(pInfo.ruleCount || 0);
          packV.textContent = isZh
            ? `${pInfo.lang || lang} · ${dCnt} 词条 · ${rCnt} 规则`
            : lang === 'ja'
            ? `${pInfo.lang || lang} · ${dCnt} 語 · ${rCnt} ルール`
            : `${pInfo.lang || lang} · ${dCnt} entries · ${rCnt} rules`;
        }
      }
      if (packSub) {
        if (pInfo.supported === false || lang === 'en') {
          packSub.textContent = t.i18nPackNativeEn;
        } else {
          const srcTxt = pInfo.hasCloudOverride
            ? (isZh ? '云端词库' : lang === 'ja' ? 'クラウド辞書' : 'Cloud synced')
            : (isZh ? '内置离线兜底' : lang === 'ja' ? '内蔵オフライン辞書' : 'Built-in offline pack');
          const verTag = pInfo.agyVersion ? `AGY v${pInfo.agyVersion}` : '';
          const ts = formatCompatDate(pInfo.updatedAt);
          packSub.textContent = [srcTxt, verTag, ts].filter(Boolean).join(' · ');
        }
      }
      if (packSyncLbl) packSyncLbl.textContent = t.btnSyncI18nPack;
      if (packSyncBtn) packSyncBtn.disabled = pInfo.supported === false || lang === 'en';
      if (packResetLbl) packResetLbl.textContent = t.btnResetI18nPack;
      if (packResetBtn) packResetBtn.style.display = pInfo.hasCloudOverride ? '' : 'none';

      const compatK = document.getElementById('compat-meta-k');
      const compatV = document.getElementById('compat-meta-v');
      const compatSub = document.getElementById('compat-meta-sub');
      const cInfo = lastStatus?.i18nCompat || {};
      const pCnt = Number(cInfo.pluginCount || 0);
      const sCnt = Number(cInfo.selectorCount || 0);
      if (compatK) {
        compatK.textContent = lang === 'zh-CN' ? '翻译保护名单' : (lang === 'zh-TW' || lang === 'yue') ? '翻譯保護名單' : lang === 'ja' ? '翻訳保護リスト' : 'Translation Protect List';
      }
      if (compatV) {
        compatV.textContent = isZh ? `${sCnt} 条规则 · ${pCnt} 个插件` : `${sCnt} rules · ${pCnt} plugins`;
      }
      if (compatSub) {
        const srcTxt = cInfo.hasRemote
          ? (isZh ? '云端同步' : 'Cloud synced')
          : (isZh ? '内置默认' : 'Built-in defaults');
        const ts = formatCompatDate(cInfo.updatedAt);
        compatSub.textContent = ts ? `${srcTxt} · ${isZh ? '更新于 ' : ''}${ts}` : srcTxt;
      }

      const verK = document.getElementById('version-meta-k');
      const verV = document.getElementById('version-meta-v');
      const verSub = document.getElementById('version-meta-sub');
      const selfBtn = document.getElementById('btn-self-update');
      if (verK) {
        verK.textContent = lang === 'zh-CN' ? '当前版本' : (lang === 'zh-TW' || lang === 'yue') ? '目前版本' : lang === 'ja' ? '現在のバージョン' : 'Current Version';
      }
      if (verV) verV.textContent = verStr;

      const isGit = Boolean(lastStatus?.update?.isGitRepo);
      const canAuto = Boolean(lastUpdateCheck?.canAutoUpdate ?? lastStatus?.update?.canAutoUpdate);
      const gitTag = isGit ? ' (Git)' : '';
      if (verSub) {
        verSub.classList.remove('is-available');
        if (restartRequired) {
          verSub.textContent = typeof t.restartBannerTitle === 'function'
            ? t.restartBannerTitle(installedVer)
            : t.upgradeNeedsRestart;
          if (selfBtn) selfBtn.style.display = 'none';
        } else if (lastUpdateCheck?.hasUpdate) {
          verSub.classList.add('is-available');
          const url = resolveSafeReleaseUrl(lastUpdateCheck.releaseUrl || lastStatus?.update?.releaseUrl);
          verSub.innerHTML = '';
          const preTag = lastUpdateCheck.isPrerelease
            ? (lang === 'en' ? ' (Pre-release)' : lang === 'ja' ? '（テスト版）' : '（测试版）')
            : '';
          verSub.appendChild(document.createTextNode(t.updateAvailableTitle(lastUpdateCheck.latestVersion) + preTag));
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = t.btnOpenRelease;
          verSub.appendChild(a);
          if (selfBtn) selfBtn.style.display = canAuto ? '' : 'none';
        } else if (lastUpdateCheck && lastUpdateCheck.hasUpdate === false) {
          verSub.textContent = isZh ? `已是最新${gitTag}` : `Up to date${gitTag}`;
          if (selfBtn) selfBtn.style.display = 'none';
        } else {
          verSub.textContent = isGit
            ? (isZh ? 'Git 插件 · 支持一键升级' : 'Git plugin · 1-click update ready')
            : canAuto
            ? (isZh ? '原生插件 · 支持一键升级' : 'Plugin install · 1-click update ready')
            : (isZh ? '独立安装版' : 'Standalone install');
          if (selfBtn) selfBtn.style.display = 'none';
        }
      }

      const checkLbl = document.getElementById('btn-check-update-lbl');
      if (checkLbl) checkLbl.textContent = t.btnCheckUpdate;
      const syncLbl = document.getElementById('btn-sync-compat-lbl');
      if (syncLbl) syncLbl.textContent = t.btnSyncCompat;
      const selfLbl = document.getElementById('btn-self-update-lbl');
      if (selfLbl) selfLbl.textContent = t.btnSelfUpdate;
      renderHeaderUpgradePill();
      renderSettingsRail();
    }

    function renderStaticChrome() {
      const t = getT();
      document.documentElement.lang = currentConfig?.language === 'yue' ? 'zh-HK' : (currentConfig?.language || 'zh-CN');
      const bt = document.getElementById('brand-title');
      if (bt && t.brandTitle) bt.textContent = t.brandTitle;

      const tabChat = document.getElementById('tab-btn-chat');
      if (tabChat) tabChat.textContent = t.tabChat;
      const tabTools = document.getElementById('tab-btn-tools');
      if (tabTools) tabTools.textContent = t.tabTools;
      const tabSt = document.getElementById('tab-btn-settings');
      if (tabSt) tabSt.textContent = t.tabSettings;
      renderTabState();

      document.getElementById('btn-reinject').textContent = t.btnReinject;
      document.getElementById('btn-remove').textContent = t.btnRemove;
      document.getElementById('btn-reset').textContent = t.btnReset;
      const ftBtnLbl = document.getElementById('btn-fine-tune-lbl');
      if (ftBtnLbl && t.fineTuneBtn) ftBtnLbl.textContent = t.fineTuneBtn;
      const ftBtnCount = document.getElementById('btn-fine-tune-count');
      if (ftBtnCount && typeof GROUP_DEFS !== 'undefined') {
        const ftDef = GROUP_DEFS.find((g) => g.id === FINE_TUNE_GROUP_ID);
        ftBtnCount.textContent = String(ftDef?.keys?.length || 0);
      }
      document.getElementById('reset-description').textContent = t.resetDescription;
      document.getElementById('btn-reset-cancel').textContent = t.resetCancel;
      document.getElementById('btn-reset-confirm').textContent = t.resetConfirm;
      document.getElementById('btn-refresh').textContent = t.btnRefresh;
      document.getElementById('btn-relaunch').textContent = t.btnRelaunch;
      document.getElementById('cdp-banner-title').textContent = t.cdpTitle;
      const isMacSigned = lastStatus?.launcher?.reason === 'macos_app_bundle_signed';
      document.getElementById('cdp-banner-desc').textContent = isMacSigned ? t.cdpDescMac : t.cdpDesc;
      const metaBanner = document.getElementById('cdp-banner-meta');
      const relaunchBtn = document.getElementById('btn-relaunch');
      if (lastStatus) {
        const st = lastStatus;
        const restartRequired = typeof isRestartRequiredState === 'function' && isRestartRequiredState();
        const pill = document.getElementById('status-pill');
        const dot = document.getElementById('status-dot');
        const txt = document.getElementById('status-text');
        const meta = document.getElementById('meta-line');
        const hasCdp = Boolean(st.cdp && st.cdp.port && st.cdp.pageCount > 0);
        const winCount = Number(st.cdp?.windowCount) > 0 ? st.cdp.windowCount : st.cdp?.pageCount;
        dot.classList.toggle('ok', !restartRequired && hasCdp);
        pill.classList.toggle('is-ok', !restartRequired && hasCdp);
        if (restartRequired) {
          txt.textContent = t.pendingRestartShort || '待重启';
          pill.title = txt.textContent;
        } else if (hasCdp) {
          const fullConnected = t.connected(st.cdp.port, winCount);
          const sepIdx = fullConnected.indexOf(' · ');
          if (sepIdx > 0) {
            txt.textContent = '';
            const primarySpan = document.createElement('span');
            primarySpan.textContent = fullConnected.slice(0, sepIdx);
            const detailSpan = document.createElement('span');
            detailSpan.className = 'status-detail';
            detailSpan.textContent = fullConnected.slice(sepIdx);
            txt.append(primarySpan, detailSpan);
          } else {
            txt.textContent = fullConnected;
          }
          pill.title = fullConnected;
        } else {
          txt.textContent = st.watcher?.alive ? t.waitingPort : t.disconnected;
          pill.title = txt.textContent;
        }
        const verStr = `v${st.version || '2.2.1'}`;
        const installedVer = String(upgradeState?.installedVersion || st.installedVersion || '').replace(/^v/i, '');
        const watcherStr = restartRequired
          ? (installedVer && installedVer !== String(st.version || '').replace(/^v/i, '')
              ? `→ v${installedVer}`
              : (t.pendingRestartShort || '待重启'))
          : st.watcher?.alive
          ? t.watcherOn(st.watcher.pid)
          : t.watcherOff;
        meta.textContent = '';
        const verSpan = document.createElement('span');
        verSpan.textContent = verStr;
        const metaDetailSpan = document.createElement('span');
        metaDetailSpan.className = 'meta-detail';
        metaDetailSpan.textContent = ` · ${watcherStr}`;
        meta.append(verSpan, metaDetailSpan);
        meta.title = `${verStr} · ${watcherStr}`;
        const showBanner = !restartRequired && Boolean(st.cdp?.needsCdpRestart);
        document.getElementById('cdp-banner').classList.toggle('show', showBanner);
        if (metaBanner) {
          if (showBanner && st.launcher?.checked && !isMacSigned) {
            const cnt = Number(st.launcher.configuredCount || 0);
            metaBanner.textContent = cnt > 0 ? t.launcherReady(cnt) : t.launcherPending;
            metaBanner.style.display = 'block';
          } else {
            metaBanner.textContent = '';
            metaBanner.style.display = 'none';
          }
        }
        if (relaunchBtn) {
          relaunchBtn.style.display = st.cdp?.canRelaunch === false ? 'none' : '';
        }
      } else {
        document.getElementById('meta-line').textContent = t.loading;
        document.getElementById('status-text').textContent = t.checking;
        if (metaBanner) metaBanner.style.display = 'none';
      }
      renderOverviewNotifyCard();
      renderUpdateCard();
      renderPendingRestartState();
      if (typeof renderConversationInspector === 'function') renderConversationInspector();
      if (typeof renderLiveTasksCard === 'function') renderLiveTasksCard();
      if (typeof renderScriptsCard === 'function') renderScriptsCard();
    }

