    function openScriptForm(script = null) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const box = document.getElementById('script-form-box');
      if (!box) return;
      document.getElementById('script-field-id').value = script?.id || '';
      document.getElementById('script-field-name').value = script?.name || '';
      document.getElementById('script-field-path').value = script?.scriptPath || '';
      document.getElementById('script-field-cmd').value = script?.command || '';
      document.getElementById('script-field-args').value = Array.isArray(script?.args) ? script.args.join(' ') : '';
      document.getElementById('script-field-cwd').value = script?.cwd || '';
      document.getElementById('script-field-timeout').value = String(script?.timeoutSec || 60);
      box.hidden = false;
      document.getElementById('script-field-name').focus();
    }

    function closeScriptForm() {
      const box = document.getElementById('script-form-box');
      if (box) box.hidden = true;
    }

    function renderScriptsCard() {
      const lang = currentConfig?.language || 'zh-CN';
      const c = getOverviewExtrasCopy(lang);
      const sec = document.getElementById('scripts-section');
      const head = document.getElementById('scripts-head');
      if (sec && head) {
        const isCollapsed = collapsedGroups.has('scripts');
        sec.classList.toggle('is-collapsed', isCollapsed);
        head.setAttribute('aria-expanded', String(!isCollapsed));
      }
      const titleEl = document.getElementById('scripts-title');
      setSectionTitle(titleEl, 'scripts', c.scriptsTitle);
      const badgeEl = document.getElementById('scripts-badge');
      if (badgeEl) badgeEl.textContent = c.scriptsCount(customScripts.length);

      const mapLbl = {
        'btn-script-add-lbl': c.btnAdd,
        'script-lbl-name': c.lblName,
        'script-lbl-path': c.lblPath,
        'script-lbl-cmd': c.lblCmd,
        'script-lbl-timeout': c.lblTimeout,
        'script-lbl-args': c.lblArgs,
        'script-lbl-cwd': c.lblCwd,
        'btn-script-save': c.btnSave,
        'btn-script-cancel': c.btnCancel,
      };
      for (const [id, txt] of Object.entries(mapLbl)) {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
      }

      const listEl = document.getElementById('scripts-list');
      if (!listEl) return;
      listEl.innerHTML = '';
      if (!customScripts.length) {
        const empty = document.createElement('div');
        empty.className = 'live-task-empty';
        empty.textContent = c.scriptsEmpty;
        listEl.appendChild(empty);
        return;
      }

      for (const sc of customScripts) {
        const card = document.createElement('div');
        card.className = 'script-card';
        const top = document.createElement('div');
        top.className = 'script-top';

        const wrap = document.createElement('div');
        wrap.className = 'script-title-wrap';
        const nameEl = document.createElement('div');
        nameEl.className = 'script-name';
        nameEl.textContent = sc.name;
        nameEl.title = sc.scriptPath || sc.command || sc.name;

        const metaEl = document.createElement('div');
        metaEl.className = 'script-meta';
        if (sc.lastRunAt) {
          const stSpan = document.createElement('span');
          const ok = sc.lastExitCode === 0;
          stSpan.className = ok ? 'script-status-ok' : 'script-status-err';
          stSpan.textContent = ok ? c.statusOk(sc.lastDurationMs || 0) : c.statusErr(sc.lastExitCode);
          metaEl.appendChild(stSpan);
          const rel = formatRelTimeShort(sc.lastRunAt, lang);
          if (rel) metaEl.appendChild(document.createTextNode(` · ${rel}`));
          if (sc.lastSummary) metaEl.appendChild(document.createTextNode(` · ${sc.lastSummary}`));
        } else {
          const shortPath = (sc.scriptPath || sc.command || '').split(/[\\/]/).slice(-2).join('/');
          metaEl.textContent = shortPath ? `${c.statusNever} · ${shortPath}` : c.statusNever;
        }
        wrap.appendChild(nameEl);
        wrap.appendChild(metaEl);

        const btns = document.createElement('div');
        btns.className = 'script-btns';
        const isRunning = scriptRunningIds.has(sc.id);

        const runBtn = document.createElement('button');
        runBtn.type = 'button';
        runBtn.className = 'script-mini-btn is-run';
        runBtn.disabled = isRunning;
        runBtn.textContent = isRunning ? c.btnRunning : c.btnRun;
        runBtn.addEventListener('click', () => void triggerRunScript(sc.id));

        const restartLocked = typeof isRestartRequiredState === 'function' && isRestartRequiredState();

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'script-mini-btn';
        editBtn.setAttribute('data-script-write', '1');
        editBtn.disabled = restartLocked;
        if (restartLocked) editBtn.setAttribute('aria-disabled', 'true');
        editBtn.textContent = c.btnEdit;
        editBtn.addEventListener('click', () => openScriptForm(sc));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'script-mini-btn is-del';
        delBtn.setAttribute('data-script-write', '1');
        delBtn.disabled = restartLocked;
        if (restartLocked) delBtn.setAttribute('aria-disabled', 'true');
        delBtn.textContent = c.btnDel;
        delBtn.addEventListener('click', () => void triggerDeleteScript(sc.id));

        btns.appendChild(runBtn);
        btns.appendChild(editBtn);
        btns.appendChild(delBtn);

        top.appendChild(wrap);
        top.appendChild(btns);
        card.appendChild(top);

        const runOut = scriptRunOutputs.get(sc.id);
        if (runOut) {
          const outBox = document.createElement('div');
          outBox.className = 'script-output-box';
          const outHead = document.createElement('div');
          outHead.className = 'script-output-head';
          const outStat = document.createElement('span');
          outStat.className = runOut.ok ? 'script-status-ok' : 'script-status-err';
          outStat.textContent = runOut.ok ? c.statusOk(runOut.durationMs || 0) : c.statusErr(runOut.exitCode);
          const outBtns = document.createElement('div');
          outBtns.className = 'script-btns';
          const showChatBtn = document.createElement('button');
          showChatBtn.type = 'button';
          showChatBtn.className = 'script-mini-btn';
          showChatBtn.textContent = c.btnShowInChat;
          showChatBtn.addEventListener('click', () => {
            void showScriptOutputInChatView(sc.name, runOut);
          });
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'script-mini-btn';
          copyBtn.textContent = c.btnCopy;
          copyBtn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(runOut.combined || '');
              showToast(c.toastCopied);
            } catch {}
          });
          const hideBtn = document.createElement('button');
          hideBtn.type = 'button';
          hideBtn.className = 'script-mini-btn';
          hideBtn.textContent = runOut.collapsed ? c.btnExpand : c.btnHide;
          hideBtn.addEventListener('click', () => {
            runOut.collapsed = !runOut.collapsed;
            renderScriptsCard();
          });
          outBtns.appendChild(showChatBtn);
          outBtns.appendChild(copyBtn);
          outBtns.appendChild(hideBtn);
          outHead.appendChild(outStat);
          outHead.appendChild(outBtns);

          outBox.appendChild(outHead);
          if (!runOut.collapsed) {
            const pre = document.createElement('pre');
            pre.className = 'script-output-pre';
            pre.textContent = runOut.combined || '(empty output)';
            outBox.appendChild(pre);
          }
          card.appendChild(outBox);
        }

        listEl.appendChild(card);
      }
    }

    async function loadScripts() {
      try {
        const res = await apiFetch('/api/scripts/list');
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.scripts)) {
          customScripts = data.scripts;
          renderScriptsCard();
        }
      } catch {}
    }

    async function triggerSaveScript() {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const c = getOverviewExtrasCopy(currentConfig?.language || 'zh-CN');
      const payload = {
        id: document.getElementById('script-field-id').value.trim() || undefined,
        name: document.getElementById('script-field-name').value.trim(),
        scriptPath: document.getElementById('script-field-path').value.trim(),
        command: document.getElementById('script-field-cmd').value.trim(),
        args: document.getElementById('script-field-args').value.trim(),
        cwd: document.getElementById('script-field-cwd').value.trim(),
        timeoutSec: Number(document.getElementById('script-field-timeout').value) || 60,
      };
      if (!payload.name || (!payload.scriptPath && !payload.command)) {
        showToast(c.toastInvalid);
        return;
      }
      try {
        const res = await apiFetch('/api/scripts', {
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (typeof handleUpgradeGuardResponse === 'function' && handleUpgradeGuardResponse(data)) return;
        if (data?.ok) {
          customScripts = data.scripts || [];
          closeScriptForm();
          renderScriptsCard();
          showToast(c.toastSaved);
        } else {
          showToast(data?.error || 'Error');
        }
      } catch (err) {
        showToast(err?.message || 'Error');
      }
    }

    async function triggerDeleteScript(id) {
      if (typeof isRestartRequiredState === 'function' && isRestartRequiredState()) {
        showToast(getT().upgradeRestartLockedToast || getT().upgradeNeedsRestart, 'err');
        return;
      }
      const c = getOverviewExtrasCopy(currentConfig?.language || 'zh-CN');
      try {
        const res = await apiFetch('/api/scripts/delete', {
          body: JSON.stringify({ id }),
        });
        const data = await res.json();
        if (typeof handleUpgradeGuardResponse === 'function' && handleUpgradeGuardResponse(data)) return;
        if (data?.ok) {
          customScripts = data.scripts || [];
          scriptRunOutputs.delete(id);
          renderScriptsCard();
          showToast(c.toastDeleted);
        }
      } catch {}
    }

    async function showScriptOutputInChatView(name, runOut) {
      if (!runOut) return;
      try {
        await apiFetch('/api/scripts/show-in-chat', {
          body: JSON.stringify({
            name: String(name || 'Script Output'),
            ok: Boolean(runOut.ok),
            exitCode: runOut.exitCode ?? 0,
            durationMs: runOut.durationMs ?? 0,
            combined: runOut.combined || '',
          }),
        });
      } catch {
        // Sidecar fallback output remains visible even if host chat card is unavailable
      }
    }

    async function triggerRunScript(id) {
      if (scriptRunningIds.has(id)) return;
      const scMeta = customScripts.find((item) => item.id === id);
      scriptRunningIds.add(id);
      renderScriptsCard();
      let finalRunOut = null;
      try {
        const res = await apiFetch('/api/scripts/run', {
          body: JSON.stringify({ id }),
        });
        const data = await res.json();
        const combined = [data?.stdout || '', data?.stderr ? `[stderr]\n${data.stderr}` : '']
          .filter(Boolean)
          .join('\n')
          .trim() || data?.message || data?.error || '';
        finalRunOut = {
          ok: Boolean(data?.ok),
          exitCode: data?.exitCode ?? -1,
          durationMs: data?.durationMs ?? 0,
          combined,
        };
        scriptRunOutputs.set(id, finalRunOut);
        await loadScripts();
      } catch (err) {
        finalRunOut = {
          ok: false,
          exitCode: -1,
          durationMs: 0,
          combined: err?.message || String(err),
        };
        scriptRunOutputs.set(id, finalRunOut);
      } finally {
        scriptRunningIds.delete(id);
        renderScriptsCard();
        if (finalRunOut) {
          void showScriptOutputInChatView(scMeta?.name || id, finalRunOut);
        }
      }
    }

