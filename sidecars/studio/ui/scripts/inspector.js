    // ── Claude Desktop-Style Conversation Inspector (Chat Tab) ──
    const CTX_SEGMENT_COLORS = {
      messages: '#2f7cf6',
      mcpTools: '#e86a33',
      systemTools: '#10a37f',
      systemPrompt: '#e09f1f',
      skills: '#7c8594',
      rules: '#8b5cf6',
      subagents: '#06b6d4',
      plugins: '#ec4899',
      other: '#9ca3af',
    };

    let activeConversationId = (() => {
      try {
        return new URLSearchParams(window.location.search).get('conversationId') || '';
      } catch {
        return '';
      }
    })();
    let isConversationUnbound = false;
    let chatSelectionVersion = 0;
    let chatPollTimer = null;
    let chatPollTargetAt = 0;
    let chatPollFresh = false;
    let chatPollPinned = false;
    let inspectorPollTimer = null;
    let pendingWakeConfirm = false;
    let statusRefreshPendingOnFocus = false;
    // A newly mounted dock may not own the keyboard (the host editor does).
    // Do not mistake that for a blurred window until an actual host blur event.
    let chatFrameFocused = window.parent !== window || document.hasFocus?.() !== false;

    function isAllowedParentOrigin(origin) {
      if (!origin || origin === 'null') return true;
      if (window.location.origin && window.location.origin !== 'null' && origin === window.location.origin) return true;
      return /^(?:vscode-webview|vscode-file|file|plugin):/i.test(origin) || /^https?:\/\/(?:\[::1\]|127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin);
    }

    window.addEventListener('message', (ev) => {
      if (ev.source !== window.parent) return;
      if (!isAllowedParentOrigin(ev.origin)) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ag-cs:host-focus' && typeof msg.focused === 'boolean') {
        if (msg.focused === chatFrameFocused) return;
        chatFrameFocused = msg.focused;
        if (chatFrameFocused) {
          if (statusRefreshPendingOnFocus && isStudioFrameVisible()) {
            statusRefreshPendingOnFocus = false;
            void refreshStatus();
          }
          if (activeTab === 'settings') refreshRenameSettings();
          refreshChatData({ fresh: true });
        } else {
          scheduleChatPoll({ rescheduleInspector: true });
        }
        return;
      }
      if (msg.type === 'ag-cs:activity-hint') {
        if (!isChatVisible()) return;
        pendingWakeConfirm = msg.running === true;
        void loadLiveTasks({ fresh: true });
        if (msg.running === false) {
          void loadConversationInspector();
        }
        return;
      }
      if (msg.type !== 'ag-cs:active-conversation') return;
      if (typeof msg.conversationId !== 'string') return;
      const nextCid = msg.conversationId.trim();
      const nextUnbound = Boolean(msg.unbound) || nextCid === '';
      if (!nextUnbound && !/^[0-9a-f-]{8,64}$/i.test(nextCid)) return;
      if (nextUnbound) {
        if (isConversationUnbound && activeConversationId === '') return;
        activeConversationId = '';
        isConversationUnbound = true;
      } else {
        if (!isConversationUnbound && nextCid === activeConversationId) return;
        activeConversationId = nextCid;
        isConversationUnbound = false;
      }
      chatSelectionVersion += 1;
      closeEnvPopover();
      hideBranchTooltip();
      // The first host binding can confirm the same conversation already
      // resolved by CDP. Do not tear down that valid snapshot.
      if (nextUnbound || inspectorState?.conversationId !== nextCid) inspectorState = null;
      renderConversationInspector();
      liveTasksState = {
        ...liveTasksState,
        sideQuestionConvoId: nextUnbound ? '' : nextCid,
        sideQuestions: [],
      };
      renderLiveTasksCard();
      refreshChatData({ fresh: true });
    });

    let inspectorState = null;
    let lastInspectorRender = '';
    const inspectorExpanded = { mcp: false, skills: false, connectors: false };

    function getInspectorCopy(lang) {
      if (lang === 'en') {
        return {
          envHeading: 'Environment',
          hostLocal: 'This computer',
          worktreeTag: 'Worktree',
          recentWorktreeTag: 'Recent',
          branchTooltipTitle: 'Branch',
          worktreesHeading: (n) => `Worktrees (${n})`,
          menuShowExplorer: 'Show in Explorer',
          menuShowFinder: 'Reveal in Finder',
          menuShowFiles: 'Show in Files',
          menuOpenGithub: 'Open repository on GitHub',
          menuOpenRepo: 'Open remote repository',
          menuCopyPath: 'Copy path',
          menuCopyBranch: 'Copy branch name',
          menuOpenTerminal: 'Open in terminal',
          copiedBranch: 'Branch name copied',
          actionFail: 'Could not run action',
          ctxHeading: 'Context',
          usedPct: (p) => `${p}% used`,
          freeSpace: 'Free space',
          noContext: 'No context data yet',
          mcpTools: 'MCP tools',
          skillsRules: 'Skills & Rules',
          connectors: 'Connectors',
          connectedCount: (n) => `${n} connected`,
          outputsHeading: 'Outputs',
          outputsEmpty: 'No output files in this chat yet',
          copyPath: 'Copy',
          copiedPath: 'Path copied',
          openFail: 'Could not open file',
          toolCount: (n) => `${n} ${n === 1 ? 'tool' : 'tools'}`,
          pluginHost: 'Plugin',
          ruleTag: 'Rule',
          skillTag: 'Skill',
          noneItems: 'None',
          refreshTip: 'Refresh',
          seg: {
            messages: 'Messages',
            mcpTools: 'MCP tools',
            systemTools: 'System tools',
            systemPrompt: 'System prompt',
            skills: 'Skills',
            rules: 'Rules',
            subagents: 'Subagents',
            plugins: 'Plugins',
            other: 'Other',
          },
        };
      }
      if (lang === 'ja') {
        return {
          envHeading: '環境',
          hostLocal: 'このコンピューター',
          worktreeTag: 'Worktree',
          recentWorktreeTag: '最近',
          branchTooltipTitle: 'ブランチ',
          worktreesHeading: (n) => `Worktrees (${n})`,
          menuShowExplorer: 'エクスプローラーで表示',
          menuShowFinder: 'Finder で表示',
          menuShowFiles: 'ファイルマネージャーで表示',
          menuOpenGithub: 'GitHub でリポジトリを開く',
          menuOpenRepo: 'リモートリポジトリを開く',
          menuCopyPath: 'パスをコピー',
          menuCopyBranch: 'ブランチ名をコピー',
          menuOpenTerminal: 'ターミナルで開く',
          copiedBranch: 'ブランチ名をコピーしました',
          actionFail: '操作を実行できませんでした',
          ctxHeading: 'コンテキスト',
          usedPct: (p) => `${p}% 使用`,
          freeSpace: '空き容量',
          noContext: 'コンテキストデータなし',
          mcpTools: 'MCP ツール',
          skillsRules: 'スキル・ルール',
          connectors: 'コネクター',
          connectedCount: (n) => `${n} 件接続済み`,
          outputsHeading: '出力ファイル',
          outputsEmpty: 'この会話の出力ファイルはまだありません',
          copyPath: 'コピー',
          copiedPath: 'パスをコピーしました',
          openFail: 'ファイルを開けませんでした',
          toolCount: (n) => `${n} ツール`,
          pluginHost: 'プラグイン',
          ruleTag: 'ルール',
          skillTag: 'スキル',
          noneItems: 'なし',
          refreshTip: '更新',
          seg: {
            messages: 'メッセージ',
            mcpTools: 'MCP ツール',
            systemTools: 'システムツール',
            systemPrompt: 'システムプロンプト',
            skills: 'スキル',
            rules: 'ルール',
            subagents: 'サブエージェント',
            plugins: 'プラグイン',
            other: 'その他',
          },
        };
      }
      const isTrad = lang === 'zh-TW' || lang === 'yue';
      return {
        envHeading: isTrad ? '環境' : '环境',
        hostLocal: isTrad ? '本機電腦' : '本机',
        worktreeTag: 'Worktree',
        recentWorktreeTag: isTrad ? '最近活動' : '最近活动',
        branchTooltipTitle: 'Branch',
        worktreesHeading: (n) => (isTrad ? `工作樹 (${n})` : `工作树 (${n})`),
        menuShowExplorer: isTrad ? '在檔案總管中顯示' : '在资源管理器中显示',
        menuShowFinder: isTrad ? '在 Finder 中顯示' : '在 Finder 中显示',
        menuShowFiles: isTrad ? '在檔案管理器中顯示' : '在文件管理器中显示',
        menuOpenGithub: isTrad ? '在 GitHub 中開啟儲存庫' : '在 GitHub 中打开仓库',
        menuOpenRepo: isTrad ? '開啟遠端儲存庫' : '打开远程仓库',
        menuCopyPath: isTrad ? '複製路徑' : '复制路径',
        menuCopyBranch: isTrad ? '複製分支名稱' : '复制分支名',
        menuOpenTerminal: isTrad ? '在終端機中開啟' : '在终端中打开',
        copiedBranch: isTrad ? '分支名稱已複製' : '分支名已复制',
        actionFail: isTrad ? '無法執行此操作' : '无法执行此操作',
        ctxHeading: isTrad ? '上下文' : '上下文',
        usedPct: (p) => (isTrad ? `已用 ${p}%` : `已用 ${p}%`),
        freeSpace: isTrad ? '剩餘空間' : '剩余空间',
        noContext: isTrad ? '暫無上下文資料' : '暂无上下文数据',
        mcpTools: isTrad ? 'MCP 工具' : 'MCP 工具',
        skillsRules: isTrad ? '技能與規則' : '技能与规则',
        connectors: isTrad ? '連接器' : '连接器',
        connectedCount: (n) => (isTrad ? `${n} 個已連接` : `${n} 个已连接`),
        outputsHeading: isTrad ? '產出檔案' : '产物文件',
        outputsEmpty: isTrad ? '目前對話尚未產生檔案' : '当前对话暂无产出文件',
        copyPath: isTrad ? '複製' : '复制',
        copiedPath: isTrad ? '路徑已複製' : '路径已复制',
        openFail: isTrad ? '無法開啟檔案' : '无法打开文件',
        toolCount: (n) => (isTrad ? `${n} 個工具` : `${n} 个工具`),
        pluginHost: isTrad ? '外掛' : '插件',
        ruleTag: isTrad ? '規則' : '规则',
        skillTag: isTrad ? '技能' : '技能',
        noneItems: isTrad ? '無' : '无',
        refreshTip: isTrad ? '重新整理' : '刷新',
        seg: {
          messages: isTrad ? '對話訊息' : '对话消息',
          mcpTools: isTrad ? 'MCP 工具' : 'MCP 工具',
          systemTools: isTrad ? '系統工具' : '系统工具',
          systemPrompt: isTrad ? '系統提示詞' : '系统提示词',
          skills: isTrad ? '技能' : '技能',
          rules: isTrad ? '規則' : '规则',
          subagents: isTrad ? '子代理' : '子智能体',
          plugins: isTrad ? '外掛' : '插件',
          other: isTrad ? '其他' : '其他',
        },
      };
    }

    function formatCtxTokens(n) {
      const v = Number(n || 0);
      if (v >= 1000000) {
        const m = v / 1000000;
        return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
      }
      if (v >= 1000) {
        const k = v / 1000;
        return k >= 100 ? `${Math.round(k)}K` : `${k.toFixed(1).replace(/\.0$/, '')}K`;
      }
      return String(Math.round(v));
    }

    function formatCtxPct(p) {
      const v = Number(p || 0);
      if (v <= 0) return '0%';
      if (v < 0.1) return '<0.1%';
      return `${v.toFixed(1)}%`;
    }

    function middleTruncateText(raw, maxLen = 24, headLen = 11, tailLen = 10) {
      const s = String(raw || '').trim();
      if (!s || s.length <= maxLen) return s;
      const safeHead = Math.max(4, Math.min(headLen, s.length - 4));
      const safeTail = Math.max(4, Math.min(tailLen, s.length - safeHead));
      return `${s.slice(0, safeHead)}...${s.slice(s.length - safeTail)}`;
    }

    function shortenParentPath(p) {
      const s = String(p || '').trim();
      if (!s || s.length <= 20) return s;
      const parts = s.split(/[\\/]/).filter(Boolean);
      const tail = parts.length > 0 ? parts[parts.length - 1] : '';
      if (tail && tail.length <= 14 && s.length > 20) {
        const prefix = s.slice(0, Math.min(6, Math.max(4, s.length - tail.length - 3)));
        return `${prefix}...${tail}`;
      }
      return middleTruncateText(s, 20, 6, 11);
    }

    function shortenBranchName(b) {
      return middleTruncateText(b, 24, 12, 10);
    }

    let envPopoverKind = '';
    let envPopoverAnchor = null;

    function getActiveEnvWorktree(env) {
      const list = Array.isArray(env?.worktrees) ? env.worktrees : [];
      if (!list.length) return null;
      return list.find((wt) => wt && wt.active) || list[0] || null;
    }

    function getEffectiveEnvBranchInfo(env) {
      const activeWt = getActiveEnvWorktree(env);
      const branch = String(activeWt?.branch || env?.branch || '').trim();
      const worktreePath = String(activeWt?.path || env?.worktreePath || '').trim();
      const worktreeRel = String(activeWt?.relPath || '').trim();
      const actionPath = worktreePath || String(env?.fullPath || '').trim();
      const inferredRecent = Boolean(activeWt ? activeWt.inferredRecent : env?.inferredRecent);
      return { activeWt, branch, worktreePath, worktreeRel, actionPath, inferredRecent };
    }

    function hideBranchTooltip() {
      const tip = document.getElementById('cd-env-branch-tooltip');
      if (!tip) return;
      tip.classList.remove('is-visible');
      tip.hidden = true;
    }

    function showBranchTooltip(anchorEl) {
      const tip = document.getElementById('cd-env-branch-tooltip');
      const titleEl = document.getElementById('cd-env-tooltip-title');
      const valueEl = document.getElementById('cd-env-tooltip-value');
      const metaEl = document.getElementById('cd-env-tooltip-meta');
      const env = inspectorState?.environment || {};
      if (!tip || !anchorEl || envPopoverKind) return;
      const { branch, worktreeRel, inferredRecent } = getEffectiveEnvBranchInfo(env);
      if (!branch) {
        hideBranchTooltip();
        return;
      }
      const lang = currentConfig?.language || 'zh-CN';
      const ic = getInspectorCopy(lang);
      if (titleEl) titleEl.textContent = ic.branchTooltipTitle || 'Branch';
      if (valueEl) valueEl.textContent = branch;
      if (metaEl) {
        const metaParts = [];
        if (worktreeRel) metaParts.push(worktreeRel);
        if (inferredRecent) metaParts.push(ic.recentWorktreeTag);
        if (metaParts.length > 0) {
          metaEl.textContent = metaParts.join(' · ');
          metaEl.hidden = false;
        } else {
          metaEl.textContent = '';
          metaEl.hidden = true;
        }
      }
      tip.hidden = false;
      tip.classList.remove('is-visible');
      const rect = anchorEl.getBoundingClientRect();
      const tipRect = tip.getBoundingClientRect();
      const pad = 8;
      let left = Math.max(pad, Math.min(rect.left, window.innerWidth - tipRect.width - pad));
      let top = rect.top - tipRect.height - 6;
      if (top < pad) {
        top = Math.min(window.innerHeight - tipRect.height - pad, rect.bottom + 6);
      }
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      requestAnimationFrame(() => {
        if (!tip.hidden && !envPopoverKind) tip.classList.add('is-visible');
      });
    }

    function closeEnvPopover({ restoreFocus = false } = {}) {
      const prevAnchor = envPopoverAnchor;
      const pop = document.getElementById('cd-env-popover');
      if (pop) {
        pop.hidden = true;
        pop.innerHTML = '';
        pop.style.maxHeight = '';
      }
      document.getElementById('cd-env-ws-row')?.classList.remove('is-menu-open');
      document.getElementById('cd-env-ws-row')?.setAttribute('aria-expanded', 'false');
      document.getElementById('cd-env-branch-btn')?.classList.remove('is-menu-open');
      document.getElementById('cd-env-branch-btn')?.setAttribute('aria-expanded', 'false');
      envPopoverKind = '';
      envPopoverAnchor = null;
      if (restoreFocus && prevAnchor && prevAnchor.isConnected && typeof prevAnchor.focus === 'function') {
        try {
          prevAnchor.focus({ preventScroll: true });
        } catch {
          prevAnchor.focus();
        }
      }
    }

    async function copyEnvText(text, okMsg) {
      const value = String(text || '');
      if (!value) return;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value);
          showToast(okMsg);
          return;
        }
      } catch {}
      try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast(okMsg);
      } catch {}
    }

    async function runEnvAction(payload, failMsg, expectedConvoId = activeConversationId) {
      if (isConversationUnbound || expectedConvoId !== activeConversationId) {
        return;
      }
      try {
        const res = await apiFetch('/api/env/action', {
          body: JSON.stringify(payload || {}),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          showToast(failMsg || 'Action failed');
        }
      } catch {
        showToast(failMsg || 'Action failed');
      }
    }

    function openEnvPopover(kind, anchorEl, { keepOpen = false } = {}) {
      const pop = document.getElementById('cd-env-popover');
      const env = inspectorState?.environment || {};
      if (!pop || !anchorEl || isConversationUnbound || !inspectorState) return;
      if (!keepOpen && envPopoverKind === kind && !pop.hidden) {
        closeEnvPopover({ restoreFocus: true });
        return;
      }
      closeEnvPopover();
      hideBranchTooltip();
      const menuConvoId = activeConversationId;

      const lang = currentConfig?.language || 'zh-CN';
      const ic = getInspectorCopy(lang);
      const showLabel =
        env.platform === 'darwin'
          ? ic.menuShowFinder
          : env.platform === 'linux'
          ? ic.menuShowFiles
          : ic.menuShowExplorer;
      const addItem = (label, onClick) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cd-env-menu-item';
        btn.setAttribute('role', 'menuitem');
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeEnvPopover({ restoreFocus: true });
          if (isConversationUnbound || menuConvoId !== activeConversationId) return;
          void onClick();
        });
        pop.appendChild(btn);
      };
      const addSep = () => {
        const sep = document.createElement('div');
        sep.className = 'cd-env-menu-sep';
        sep.setAttribute('role', 'separator');
        pop.appendChild(sep);
      };
      const addLabel = (text) => {
        const lbl = document.createElement('div');
        lbl.className = 'cd-env-menu-label';
        lbl.textContent = text;
        pop.appendChild(lbl);
      };

      if (kind === 'workspace') {
        if (!env.fullPath) return;
        addItem(showLabel, () => runEnvAction({ action: 'reveal', path: env.fullPath }, ic.actionFail, menuConvoId));
        if (env.repoWebUrl) {
          addItem(
            env.isGitHub ? ic.menuOpenGithub : ic.menuOpenRepo,
            () => runEnvAction({ action: 'open-repo', url: env.repoWebUrl }, ic.actionFail, menuConvoId)
          );
        }
        addSep();
        addItem(ic.menuCopyPath, () => copyEnvText(env.fullPath, ic.copiedPath));
        addSep();
        addItem(ic.menuOpenTerminal, () => runEnvAction({ action: 'terminal', path: env.fullPath }, ic.actionFail, menuConvoId));
      } else if (kind === 'branch') {
        const { activeWt, branch, worktreePath, actionPath } = getEffectiveEnvBranchInfo(env);
        if (!branch) return;
        addItem(ic.menuCopyBranch, () => copyEnvText(branch, ic.copiedBranch));
        if (actionPath) {
          addSep();
          if (worktreePath && worktreePath !== env.fullPath) {
            addItem(showLabel, () => runEnvAction({ action: 'reveal', path: worktreePath }, ic.actionFail, menuConvoId));
          }
          addItem(ic.menuOpenTerminal, () => runEnvAction({ action: 'terminal', path: actionPath }, ic.actionFail, menuConvoId));
        }
        const wtList = Array.isArray(env.worktrees) ? env.worktrees : [];
        if (wtList.length > 1) {
          addSep();
          addLabel(ic.worktreesHeading(wtList.length));
          for (const wt of wtList) {
            if (!wt?.path || !wt?.branch) continue;
            const isCurrent = Boolean(activeWt && activeWt.path === wt.path);
            const row = document.createElement('div');
            row.className = `cd-env-wt-row${isCurrent ? ' is-active' : ''}`;
            row.title = `${wt.branch}${wt.relPath ? ` (${wt.relPath})` : ''}`;

            const left = document.createElement('span');
            left.className = 'cd-env-wt-left';
            const dot = document.createElement('span');
            dot.className = 'cd-env-wt-dot';
            const br = document.createElement('span');
            br.className = 'cd-env-wt-branch';
            br.textContent = wt.branch;
            left.appendChild(dot);
            left.appendChild(br);

            const sub = document.createElement('span');
            sub.className = 'cd-env-wt-sub';
            sub.textContent = wt.name || '';

            row.appendChild(left);
            row.appendChild(sub);
            pop.appendChild(row);
          }
        }
      } else {
        return;
      }

      pop.hidden = false;
      anchorEl.classList.add('is-menu-open');
      anchorEl.setAttribute('aria-expanded', 'true');
      envPopoverKind = kind;
      envPopoverAnchor = anchorEl;

      const pad = 8;
      const rect = anchorEl.getBoundingClientRect();
      const belowAvail = Math.max(0, window.innerHeight - rect.bottom - 5 - pad);
      const aboveAvail = Math.max(0, rect.top - 5 - pad);
      const maxViewportAvail = Math.max(0, window.innerHeight - pad * 2);
      const preferredMax = Math.min(320, maxViewportAvail);
      pop.style.maxHeight = `${Math.round(preferredMax)}px`;

      const popRect = pop.getBoundingClientRect();
      let left = Math.max(pad, Math.min(rect.left, window.innerWidth - popRect.width - pad));
      let top = rect.bottom + 5;
      if (top + popRect.height > window.innerHeight - pad) {
        if (aboveAvail > belowAvail) {
          const fitAbove = Math.min(preferredMax, Math.max(0, aboveAvail));
          if (popRect.height > fitAbove) {
            pop.style.maxHeight = `${Math.round(fitAbove)}px`;
          }
          const updatedRect = pop.getBoundingClientRect();
          top = Math.max(pad, rect.top - updatedRect.height - 5);
        } else {
          const fitBelow = Math.min(preferredMax, Math.max(0, belowAvail));
          if (popRect.height > fitBelow) {
            pop.style.maxHeight = `${Math.round(fitBelow)}px`;
          }
          const updatedRect = pop.getBoundingClientRect();
          top = Math.max(pad, Math.min(rect.bottom + 5, window.innerHeight - updatedRect.height - pad));
        }
      }
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    // Project only what the inspector renders, in a fixed order. Wall-clock
    // checks, summary revisions and object key insertion order are not UI.
    function inspectorRenderKey(data, lang, pending, contextPending) {
      const env = data?.environment || {};
      const ctx = data?.context || {};
      return JSON.stringify([
        lang, pending, contextPending, data?.conversationId, inspectorExpanded,
        env.workspaceName, env.parentPath, env.fullPath, env.branch, env.isWorktree, env.inferredRecent,
        env.worktreePath, env.repoWebUrl, env.platform, env.isGitHub,
        env.worktrees?.map(w => [w.path, w.branch, w.active, w.inferredRecent, w.relPath, w.name]),
        ctx.available, ctx.modelName, ctx.usedTokens, ctx.maxTokens, ctx.usedPct, ctx.freeTokens, ctx.freePct,
        ctx.segments?.map(s => [s.key, s.tokens, s.pct]),
        data?.mcpTools?.map(t => [t.name, t.server]),
        data?.skills?.map(s => s.name), data?.rules?.map(r => r.name),
        data?.connectors?.map(c => [c.name, c.toolCount]),
      ]);
    }

    function renderConversationInspector() {
      const lang = currentConfig?.language || 'zh-CN';
      const data = inspectorState;
      const pending = !data && !isConversationUnbound;
      const contextPending = !isConversationUnbound && !data?.unbound && !data?.contextEmpty && !data?.context?.available;
      const key = inspectorRenderKey(data, lang, pending, contextPending);
      if (key === lastInspectorRender) return;
      lastInspectorRender = key;
      const ic = getInspectorCopy(lang);

      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };

      setText('cd-env-heading', ic.envHeading);
      setText('cd-env-host', ic.hostLocal);
      setText('cd-ctx-heading', ic.ctxHeading);
      setText('cd-mcp-label', ic.mcpTools);
      setText('cd-skills-label', ic.skillsRules);
      setText('cd-conn-label', ic.connectors);
      const refBtn = document.getElementById('btn-inspector-refresh');
      if (refBtn) refBtn.title = ic.refreshTip;

      // Environment workspace & Git branch (Claude Desktop-style interactive rows)
      const wsRow = document.getElementById('cd-env-ws-row');
      const wsNameEl = document.getElementById('cd-env-ws-name');
      const wsPathEl = document.getElementById('cd-env-ws-path');
      const branchRow = document.getElementById('cd-env-branch-row');
      const branchBtn = document.getElementById('cd-env-branch-btn');
      const branchEl = document.getElementById('cd-env-branch');
      const wtTagEl = document.getElementById('cd-env-worktree-tag');
      const env = data?.environment || {};
      if (wsRow) {
        if (env.workspaceName) {
          wsRow.hidden = false;
          wsRow.title = env.fullPath || env.workspaceName;
          if (wsNameEl) wsNameEl.textContent = env.workspaceName;
          if (wsPathEl) wsPathEl.textContent = env.parentPath ? ` · ${shortenParentPath(env.parentPath)}` : '';
        } else {
          wsRow.hidden = true;
          if (envPopoverKind === 'workspace') closeEnvPopover();
        }
      }
      if (branchRow && branchEl) {
        const { branch, worktreeRel, inferredRecent } = getEffectiveEnvBranchInfo(env);
        if (branch) {
          branchRow.hidden = false;
          branchEl.textContent = shortenBranchName(branch);
          if (branchBtn) {
            branchBtn.removeAttribute('title');
            branchBtn.setAttribute('aria-label', worktreeRel ? `${branch} (${worktreeRel})` : branch);
          }
          if (wtTagEl) {
            wtTagEl.hidden = !env.isWorktree;
            wtTagEl.textContent = inferredRecent ? `${ic.worktreeTag} · ${ic.recentWorktreeTag}` : ic.worktreeTag;
          }
        } else {
          branchRow.hidden = true;
          hideBranchTooltip();
          if (envPopoverKind === 'branch') closeEnvPopover();
        }
      }

      // Context breakdown
      const ctx = data?.context || {};
      const modelEl = document.getElementById('cd-ctx-model');
      if (modelEl) {
        modelEl.textContent = ctx.modelName || '';
        modelEl.title = ctx.modelName || '';
      }
      const pctEl = document.getElementById('cd-ctx-pct');
      const ratioEl = document.getElementById('cd-ctx-ratio');
      const barEl = document.getElementById('cd-ctx-bar');
      const rowsEl = document.getElementById('cd-ctx-rows');

      if (ctx.available && ctx.maxTokens > 0) {
        const pctNum = Number(ctx.usedPct || 0);
        const pctStr = pctNum >= 10 ? pctNum.toFixed(1).replace(/\.0$/, '') : pctNum.toFixed(1);
        if (pctEl) pctEl.textContent = ic.usedPct(pctStr);
        if (ratioEl) ratioEl.textContent = `${formatCtxTokens(ctx.usedTokens)} / ${formatCtxTokens(ctx.maxTokens)}`;
        if (barEl) {
          barEl.innerHTML = '';
          const segs = Array.isArray(ctx.segments) ? ctx.segments : [];
          for (const seg of segs) {
            if (!(seg.tokens > 0)) continue;
            const div = document.createElement('div');
            div.className = 'cd-ctx-seg';
            div.style.width = `${Math.max(0.4, Math.min(100, seg.pct || 0))}%`;
            div.style.background = CTX_SEGMENT_COLORS[seg.key] || CTX_SEGMENT_COLORS.other;
            div.title = `${ic.seg[seg.key] || seg.key}: ${formatCtxTokens(seg.tokens)} (${formatCtxPct(seg.pct)})`;
            barEl.appendChild(div);
          }
        }
        if (rowsEl) {
          rowsEl.innerHTML = '';
          const segs = Array.isArray(ctx.segments) ? ctx.segments : [];
          for (const seg of segs) {
            if (!(seg.tokens > 0)) continue;
            const row = document.createElement('div');
            row.className = 'cd-ctx-row';
            const left = document.createElement('div');
            left.className = 'cd-ctx-label-wrap';
            const sw = document.createElement('span');
            sw.className = 'cd-swatch';
            sw.style.background = CTX_SEGMENT_COLORS[seg.key] || CTX_SEGMENT_COLORS.other;
            const lbl = document.createElement('span');
            lbl.className = 'cd-ctx-label';
            lbl.textContent = ic.seg[seg.key] || seg.key;
            left.appendChild(sw);
            left.appendChild(lbl);

            const val = document.createElement('span');
            val.className = 'cd-ctx-val';
            val.textContent = formatCtxTokens(seg.tokens);

            const p = document.createElement('span');
            p.className = 'cd-ctx-p';
            p.textContent = formatCtxPct(seg.pct);

            row.appendChild(left);
            row.appendChild(val);
            row.appendChild(p);
            rowsEl.appendChild(row);
          }

          // Free space row
          const freeRow = document.createElement('div');
          freeRow.className = 'cd-ctx-row is-free';
          const fLeft = document.createElement('div');
          fLeft.className = 'cd-ctx-label-wrap';
          const fSw = document.createElement('span');
          fSw.className = 'cd-swatch';
          fSw.style.background = 'var(--control-hover)';
          fSw.style.border = '1px solid var(--border-col)';
          const fLbl = document.createElement('span');
          fLbl.className = 'cd-ctx-label';
          fLbl.textContent = ic.freeSpace;
          fLeft.appendChild(fSw);
          fLeft.appendChild(fLbl);

          const fVal = document.createElement('span');
          fVal.className = 'cd-ctx-val';
          fVal.textContent = formatCtxTokens(ctx.freeTokens);

          const fPct = document.createElement('span');
          fPct.className = 'cd-ctx-p';
          fPct.textContent = formatCtxPct(ctx.freePct);

          freeRow.appendChild(fLeft);
          freeRow.appendChild(fVal);
          freeRow.appendChild(fPct);
          rowsEl.appendChild(freeRow);
        }
      } else {
        if (pctEl) pctEl.textContent = '—';
        if (ratioEl) ratioEl.textContent = contextPending ? '…' : ic.noContext;
        if (barEl) barEl.innerHTML = '';
        if (rowsEl) rowsEl.innerHTML = '';
      }

      // Expandable MCP tools list
      const mcpTools = Array.isArray(data?.mcpTools) ? data.mcpTools : [];
      setText('cd-mcp-count', pending ? '…' : String(mcpTools.length));
      const mcpBtn = document.getElementById('cd-mcp-toggle');
      const mcpList = document.getElementById('cd-mcp-list');
      if (mcpBtn && mcpList) {
        mcpBtn.setAttribute('aria-expanded', String(inspectorExpanded.mcp));
        mcpList.hidden = !inspectorExpanded.mcp;
        if (inspectorExpanded.mcp) {
          mcpList.innerHTML = '';
          if (!mcpTools.length) {
            const e = document.createElement('div');
            e.className = 'cd-empty';
            e.textContent = ic.noneItems;
            mcpList.appendChild(e);
          } else {
            for (const item of mcpTools) {
              const r = document.createElement('div');
              r.className = 'cd-expand-item';
              const n = document.createElement('span');
              n.className = 'cd-expand-item-name';
              n.textContent = item.name;
              const s = document.createElement('span');
              s.className = 'cd-expand-item-sub';
              s.textContent = item.server;
              r.appendChild(n);
              r.appendChild(s);
              mcpList.appendChild(r);
            }
          }
        }
      }

      // Expandable Skills & Rules list
      const skills = Array.isArray(data?.skills) ? data.skills : [];
      const rules = Array.isArray(data?.rules) ? data.rules : [];
      setText('cd-skills-count', pending ? '…' : String(skills.length + rules.length));
      const skBtn = document.getElementById('cd-skills-toggle');
      const skList = document.getElementById('cd-skills-list');
      if (skBtn && skList) {
        skBtn.setAttribute('aria-expanded', String(inspectorExpanded.skills));
        skList.hidden = !inspectorExpanded.skills;
        if (inspectorExpanded.skills) {
          skList.innerHTML = '';
          if (!skills.length && !rules.length) {
            const e = document.createElement('div');
            e.className = 'cd-empty';
            e.textContent = ic.noneItems;
            skList.appendChild(e);
          } else {
            for (const rl of rules) {
              const r = document.createElement('div');
              r.className = 'cd-expand-item';
              const n = document.createElement('span');
              n.className = 'cd-expand-item-name';
              n.textContent = rl.name;
              const s = document.createElement('span');
              s.className = 'cd-expand-item-sub';
              s.textContent = ic.ruleTag;
              r.appendChild(n);
              r.appendChild(s);
              skList.appendChild(r);
            }
            for (const sk of skills) {
              const r = document.createElement('div');
              r.className = 'cd-expand-item';
              const n = document.createElement('span');
              n.className = 'cd-expand-item-name';
              n.textContent = sk.name;
              const s = document.createElement('span');
              s.className = 'cd-expand-item-sub';
              s.textContent = ic.skillTag;
              r.appendChild(n);
              r.appendChild(s);
              skList.appendChild(r);
            }
          }
        }
      }

      // Connectors
      const connectors = Array.isArray(data?.connectors) ? data.connectors : [];
      setText('cd-conn-count', pending ? '…' : ic.connectedCount(connectors.length));
      const connBtn = document.getElementById('cd-conn-toggle');
      const connList = document.getElementById('cd-conn-list');
      if (connBtn && connList) {
        connBtn.setAttribute('aria-expanded', String(inspectorExpanded.connectors));
        connList.hidden = !inspectorExpanded.connectors;
        if (inspectorExpanded.connectors) {
          connList.innerHTML = '';
          if (!connectors.length) {
            const e = document.createElement('div');
            e.className = 'cd-empty';
            e.textContent = ic.noneItems;
            connList.appendChild(e);
          } else {
            for (const cItem of connectors) {
              const r = document.createElement('div');
              r.className = 'cd-expand-item';
              const n = document.createElement('span');
              n.className = 'cd-expand-item-name';
              n.textContent = cItem.name;
              const s = document.createElement('span');
              s.className = 'cd-expand-item-sub';
              s.textContent = cItem.toolCount > 0 ? ic.toolCount(cItem.toolCount) : ic.pluginHost;
              r.appendChild(n);
              r.appendChild(s);
              connList.appendChild(r);
            }
          }
        }
      }
    }

    // One read per endpoint at a time. If the host switches conversations during
    // a slow read, discard its result and read the newest selection, not every
    // intermediate one. The version also handles A -> B -> A and unbinding.
    function createChatLoader(path, makeBody, accept, boundOnly = false) {
      let pending = null;
      let rerun = false;
      let nextFresh = false;
      return function (opts) {
        const wantsFresh = Boolean(opts?.fresh);
        if (wantsFresh) nextFresh = true;
        if (pending) {
          if (wantsFresh) rerun = true;
          return pending;
        }
        pending = Promise.resolve().then(async () => {
          try {
            while (isChatVisible() && !(boundOnly && isConversationUnbound)) {
              const version = chatSelectionVersion;
              const fresh = nextFresh;
              nextFresh = false;
              rerun = false;
              try {
                const res = await apiFetch(path, { body: JSON.stringify(makeBody({ fresh })) });
                const data = res.ok ? await res.json() : null;
                if (version === chatSelectionVersion && data?.ok) accept(data);
              } catch {}
              if (version === chatSelectionVersion && !rerun) break;
            }
          } finally {
            pending = null;
          }
        });
        return pending;
      };
    }

    function acceptInspectorSnapshot(data) {
      const id = data.conversationId || '';
      if (isConversationUnbound || (activeConversationId && id !== activeConversationId)) return;
      const previous = inspectorState;
      if (previous?.conversationId && !id && !data.unbound) return; // foreground lookup temporarily unavailable
      if (id && previous?.conversationId === id) {
        if (data.available === false) return;
        // The index can omit the workspace even when other sections succeed.
        // An explicit [] workspace list is authoritative; a missing field isn't.
        if (data.workspaceKnown === false && previous.environment?.fullPath) {
          const workspaceRules = previous.rules?.filter(rule => rule.scope === 'workspace') || [];
          data = { ...data, environment: previous.environment,
            rules: data.rules ? [...data.rules.filter(rule => rule.scope !== 'workspace'), ...workspaceRules] : previous.rules };
        }
        if (previous.context?.available && !(data.context?.available && data.context.maxTokens > 0) && !data.contextEmpty) {
          data = { ...data, context: previous.context };
        }
        data = { ...previous, ...data }; // Other omitted sections are not a request to clear them.
      } else if (previous?.conversationId) {
        closeEnvPopover();
        hideBranchTooltip();
      }
      inspectorState = data;
      renderConversationInspector();
    }

    const loadConversationInspector = createChatLoader('/api/conversation-inspector',
      () => ({ conversationId: activeConversationId }), acceptInspectorSnapshot, true);

    document.getElementById('btn-inspector-refresh')?.addEventListener('click', () => refreshChatData({ fresh: true }));
    document.getElementById('cd-env-ws-row')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openEnvPopover('workspace', e.currentTarget);
    });
    document.getElementById('cd-env-ws-row')?.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openEnvPopover('workspace', e.currentTarget, { keepOpen: true });
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      hideBranchTooltip();
      openEnvPopover('branch', e.currentTarget);
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideBranchTooltip();
      openEnvPopover('branch', e.currentTarget, { keepOpen: true });
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('mouseenter', (e) => {
      showBranchTooltip(e.currentTarget);
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('mouseleave', () => {
      hideBranchTooltip();
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('focus', (e) => {
      showBranchTooltip(e.currentTarget);
    });
    document.getElementById('cd-env-branch-btn')?.addEventListener('blur', () => {
      hideBranchTooltip();
    });
    document.addEventListener('contextmenu', (e) => {
      if (!envPopoverKind) return;
      const pop = document.getElementById('cd-env-popover');
      if (pop && pop.contains(e.target)) {
        e.preventDefault();
        return;
      }
      if (envPopoverAnchor && envPopoverAnchor.contains(e.target)) return;
      closeEnvPopover();
    });
    document.addEventListener('click', (e) => {
      document.querySelectorAll('.ai-tr-picker.is-open').forEach((el) => {
        if (el.contains(e.target)) return;
        el.classList.remove('is-open');
        const tr = el.querySelector('.ai-tr-picker-trigger');
        if (tr) tr.setAttribute('aria-expanded', 'false');
      });
      if (!envPopoverKind) return;
      const pop = document.getElementById('cd-env-popover');
      if (pop && pop.contains(e.target)) return;
      if (envPopoverAnchor && envPopoverAnchor.contains(e.target)) return;
      closeEnvPopover();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.ai-tr-picker.is-open').forEach((el) => {
          el.classList.remove('is-open');
          const tr = el.querySelector('.ai-tr-picker-trigger');
          if (tr) tr.setAttribute('aria-expanded', 'false');
        });
        hideBranchTooltip();
        if (envPopoverKind) closeEnvPopover({ restoreFocus: true });
      }
    });
    window.addEventListener('resize', () => {
      hideBranchTooltip();
      if (envPopoverKind) closeEnvPopover();
      onChatFrameVisibilityChange();
    });
    window.addEventListener('scroll', () => {
      hideBranchTooltip();
      if (envPopoverKind) closeEnvPopover();
    }, true);
    document.getElementById('cd-mcp-toggle')?.addEventListener('click', () => {
      inspectorExpanded.mcp = !inspectorExpanded.mcp;
      renderConversationInspector();
    });
    document.getElementById('cd-skills-toggle')?.addEventListener('click', () => {
      inspectorExpanded.skills = !inspectorExpanded.skills;
      renderConversationInspector();
    });
    document.getElementById('cd-conn-toggle')?.addEventListener('click', () => {
      inspectorExpanded.connectors = !inspectorExpanded.connectors;
      renderConversationInspector();
    });

    const scriptsSecEl = document.getElementById('scripts-section');
    const scriptsHeadEl = document.getElementById('scripts-head');
    if (scriptsSecEl && scriptsHeadEl) {
      scriptsHeadEl.addEventListener('click', () => toggleGroupCollapse('scripts', scriptsSecEl, scriptsHeadEl));
    }
    document.getElementById('btn-live-tasks-refresh')?.addEventListener('click', () => void loadLiveTasks({ fresh: true }));
    document.getElementById('btn-script-add')?.addEventListener('click', () => openScriptForm(null));
    document.getElementById('btn-script-cancel')?.addEventListener('click', closeScriptForm);
    document.getElementById('btn-script-save')?.addEventListener('click', () => void triggerSaveScript());

    renderStaticChrome();
    renderNotifySection({ rebuildCreds: true });
    renderConversationInspector();
    renderLiveTasksCard();
    renderScriptsCard();
    void refreshStatus();
    void checkUpdateSilently();
    void loadNotifyConfig();
    function refreshRenameSettings() {
      if (typeof smartRenameState !== 'undefined' && typeof updateSmartRenameConfig === 'function') {
        void updateSmartRenameConfig();
      }
    }
    refreshRenameSettings();
    if (typeof installSmartRenameReceiver === 'function') installSmartRenameReceiver(window, document);
    void loadAiTranslateConfig({ silent: true });
    void loadScripts();
    function isStudioFrameVisible() {
      if (document.visibilityState === 'hidden') return false;
      return Number(window.innerWidth || 0) > 0 && Number(window.innerHeight || 0) > 0;
    }
    setInterval(() => {
      if (!isStudioFrameVisible()) return;
      if (!chatFrameFocused) {
        statusRefreshPendingOnFocus = true;
        return;
      }
      statusRefreshPendingOnFocus = false;
      void refreshStatus();
    }, 8000);
    function isChatVisible() {
      return activeTab === 'chat' && isStudioFrameVisible();
    }

    let chatFrameVisible = isStudioFrameVisible();

    function isWaitingFirstToken(runningList) {
      return Array.isArray(runningList) && runningList.some((item) => {
        const act = item?.activity;
        return act?.kind === 'waiting_ttft' || (act?.kind === 'thinking' && !act?.detail);
      });
    }

    function hasActiveSideQuestions(state) {
      return Array.isArray(state?.sideQuestions) && state.sideQuestions.length > 0;
    }

    function hasDisplayedSubagents(state) {
      const recent = Array.isArray(state?.recent) ? state.recent : [];
      if (!recent.length) return false;
      const preferred =
        !isConversationUnbound && activeConversationId
          ? recent.find((item) => item && item.id === activeConversationId) || recent[0]
          : recent[0];
      return Boolean(
        preferred &&
        (Number(preferred.subagentCount || 0) > 0 || (Array.isArray(preferred.subagents) && preferred.subagents.length > 0))
      );
    }

    function scheduleInspectorPoll() {
      clearTimeout(inspectorPollTimer);
      inspectorPollTimer = null;
      if (!isChatVisible()) return;
      const running = liveTasksState.running?.length > 0;
      const delay = running
        ? (chatFrameFocused ? 6000 : 20000)
        : (chatFrameFocused ? 20000 : 60000);
      inspectorPollTimer = setTimeout(() => {
        inspectorPollTimer = null;
        if (!isChatVisible()) return;
        Promise.resolve(loadConversationInspector()).finally(() => {
          if (isChatVisible() && !inspectorPollTimer) scheduleInspectorPoll();
        });
      }, delay);
    }

    function clearChatPollTimer() {
      clearTimeout(chatPollTimer);
      chatPollTimer = null;
      chatPollTargetAt = 0;
      chatPollFresh = false;
      chatPollPinned = false;
    }

    function scheduleChatPoll(opts) {
      if (!isChatVisible()) {
        clearChatPollTimer();
        clearTimeout(inspectorPollTimer);
        inspectorPollTimer = null;
        return;
      }
      const runningList = Array.isArray(liveTasksState.running) ? liveTasksState.running : [];
      const running = runningList.length > 0;
      const waitingTtft = isWaitingFirstToken(runningList);
      const watchingSideQuestions = hasActiveSideQuestions(liveTasksState);
      const watchingSubagents = !running && hasDisplayedSubagents(liveTasksState);
      const watchingDeletionsFocused = chatFrameFocused && (watchingSideQuestions || watchingSubagents);
      const overrideDelay = Number(opts?.liveDelayMs || 0);
      const isUrgentOverride = overrideDelay > 0;
      const delay = isUrgentOverride
        ? overrideDelay
        : waitingTtft
        ? (chatFrameFocused ? 1500 : 4000)
        : running
        ? (chatFrameFocused ? (watchingSideQuestions ? 2000 : 2500) : 8000)
        : watchingDeletionsFocused
        ? 2000
        : (chatFrameFocused ? 20000 : 60000);
      const nextFresh = Boolean(opts?.liveFresh || waitingTtft || watchingDeletionsFocused);
      const now = Date.now();
      const nextTargetAt = now + delay;
      const preserveUrgentPending = Boolean(
        !opts?.force &&
        !isUrgentOverride &&
        !running &&
        chatPollTimer &&
        chatPollPinned &&
        chatPollTargetAt > now &&
        nextTargetAt >= chatPollTargetAt
      );
      if (preserveUrgentPending) {
        if (!nextFresh || chatPollFresh) {
          if (!inspectorPollTimer || opts?.rescheduleInspector) {
            scheduleInspectorPoll();
          }
          return;
        }
      }
      const effectiveDelay = preserveUrgentPending
        ? Math.max(0, chatPollTargetAt - now)
        : delay;
      const effectiveTargetAt = now + effectiveDelay;
      const effectiveFresh = Boolean(nextFresh || (preserveUrgentPending && chatPollFresh));
      const effectivePinned = Boolean(isUrgentOverride || preserveUrgentPending);
      clearChatPollTimer();
      chatPollTargetAt = effectiveTargetAt;
      chatPollFresh = effectiveFresh;
      chatPollPinned = effectivePinned;
      chatPollTimer = setTimeout(() => {
        chatPollTimer = null;
        chatPollTargetAt = 0;
        chatPollFresh = false;
        chatPollPinned = false;
        if (!isChatVisible()) return;
        void loadLiveTasks(effectiveFresh ? { fresh: true } : undefined);
      }, effectiveDelay);
      if (!inspectorPollTimer || opts?.rescheduleInspector) {
        scheduleInspectorPoll();
      }
    }

    function refreshChatData(opts) {
      clearChatPollTimer();
      clearTimeout(inspectorPollTimer);
      inspectorPollTimer = null;
      if (!isChatVisible()) return;
      const freshOpts = opts?.fresh ? { fresh: true } : undefined;
      Promise.resolve(loadConversationInspector()).finally(() => {
        if (isChatVisible() && !inspectorPollTimer) scheduleInspectorPoll();
      });
      void loadLiveTasks(freshOpts); // Reschedules the live-tasks poll after the read settles.
    }

    function onChatFrameVisibilityChange() {
      const visible = isStudioFrameVisible();
      if (visible === chatFrameVisible) return;
      chatFrameVisible = visible;
      if (visible) {
        if (chatFrameFocused && statusRefreshPendingOnFocus) {
          statusRefreshPendingOnFocus = false;
          void refreshStatus();
        }
        refreshChatData({ fresh: true });
      } else {
        scheduleChatPoll(); // Cancel the timers; visibility/resize will resume them.
      }
    }
    document.addEventListener('visibilitychange', onChatFrameVisibilityChange);
    // In an embedded sidecar iframe, clicking back into the Antigravity chat box
    // fires iframe blur while the host desktop window is still active. Only treat
    // window.blur as a background transition for top-level views; embedded frames
    // receive real OS-window focus/blur via ag-cs:host-focus from the host.
    if (window.parent === window) {
      window.addEventListener('blur', () => {
        chatFrameFocused = false;
        scheduleChatPoll({ rescheduleInspector: true });
      });
    }
    let lastSameFocusLiveRefreshAt = 0;
    window.addEventListener('focus', () => {
      if (activeTab === 'settings') refreshRenameSettings();
      if (chatFrameFocused) {
        // When clicking back into the embedded sidecar from the host window, OS-level
        // focus stayed true so ag-cs:host-focus did not fire, yet host side questions
        // or sub-conversations may have been deleted while interacting with the main pane.
        const now = Date.now();
        if (
          isChatVisible() &&
          (hasActiveSideQuestions(liveTasksState) || hasDisplayedSubagents(liveTasksState)) &&
          now - lastSameFocusLiveRefreshAt >= 500
        ) {
          lastSameFocusLiveRefreshAt = now;
          void loadLiveTasks({ fresh: true });
        }
        return;
      }
      chatFrameFocused = true;
      if (statusRefreshPendingOnFocus && isStudioFrameVisible()) {
        statusRefreshPendingOnFocus = false;
        void refreshStatus();
      }
      refreshChatData({ fresh: true });
    });
    refreshChatData();
