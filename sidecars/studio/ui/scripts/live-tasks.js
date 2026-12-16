    // ── Live Activity & Custom Scripts ──
    let liveTasksState = { available: true, running: [], recent: [], sideQuestions: [], sideQuestionConvoId: '', checkedAt: null, source: '' };
    const expandedLiveSubagents = new Set();
    let customScripts = [];
    const scriptRunOutputs = new Map();
    const scriptRunningIds = new Set();

    function getOverviewExtrasCopy(lang) {
      if (lang === 'en') {
        return {
          liveTitle: 'Activity',
          liveIdle: 'Idle',
          liveRunningBadge: (n) => `${n} running`,
          liveRunningTag: 'Running',
          liveCancellingTag: 'Stopping',
          liveIdleTag: 'Idle',
          liveMainRole: 'Main',
          liveSubToggle: (n) => `Subagents (${n})`,
          liveSubPrefix: 'Sub',
          liveSwarmPrefix: 'Swarm',
          liveSubState: { running: 'Running', cancelling: 'Stopping', done: 'Done', stopped: 'Stopped', error: 'Error' },
          liveStepShort: (n) => `${n} steps`,
          liveNoRunning: 'No active agent turns right now',
          liveUnavailable: 'Live conversation API unavailable (will retry)',
          liveRefresh: 'Refresh',
          liveUpdatedAt: (t) => `Updated ${t}`,
          btwHeading: (n) => (n > 0 ? `Side Questions (${n})` : 'Side Question'),
          btwTitle: 'Side Question',
          btwEmptySub: 'Ask without interrupting the current chat',
          btwNewBtn: '/btw',
          btwRunningState: 'Running',
          btwOpenState: 'Open',
          btwClosedState: 'Closed',
          liveBtwRole: 'Side',
          liveBtwParent: (t) => `from ${t}`,
          btwUntitled: 'Side Question Thread',
          btwJumpTip: 'Click to jump back to this side question',
          btwStartTip: 'Insert /btw command chip in composer',
          btwFailedToast: 'Could not reach host window to open /btw',
          btwDraftToast: 'Composer already has an unsent draft — clear or send it before using /btw',
          scriptsTitle: 'Custom Scripts',
          scriptsCount: (n) => `${n} script${n === 1 ? '' : 's'}`,
          scriptsEmpty: 'Add local Node, Python, or Shell scripts to run with one click.',
          btnAdd: '+ Add Script',
          btnRun: '▶ Run',
          btnRunning: 'Running…',
          btnEdit: 'Edit',
          btnDel: 'Delete',
          btnSave: 'Save Script',
          btnCancel: 'Cancel',
          btnCopy: 'Copy',
          btnShowInChat: 'Wide',
          btnHide: 'Collapse',
          btnExpand: 'Expand',
          lblName: 'Name',
          lblPath: 'Script Path',
          lblCmd: 'Runner Command (optional, auto by ext)',
          lblTimeout: 'Timeout (s)',
          lblArgs: 'Arguments (optional, space-separated)',
          lblCwd: 'Working Dir (optional)',
          statusNever: 'Never run',
          statusOk: (ms) => `OK · ${(ms / 1000).toFixed(1)}s`,
          statusErr: (c) => `Exit ${c}`,
          toastSaved: 'Script saved',
          toastDeleted: 'Script deleted',
          toastInvalid: 'Please enter a name and script path (or command)',
          toastCopied: 'Output copied',
        };
      }
      if (lang === 'ja') {
        return {
          liveTitle: '実行ステータス',
          liveIdle: '待機中',
          liveRunningBadge: (n) => `${n} 件実行中`,
          liveRunningTag: '実行中',
          liveCancellingTag: '停止中',
          liveIdleTag: '待機中',
          liveMainRole: '主',
          liveSubToggle: (n) => `サブ (${n})`,
          liveSubPrefix: '子',
          liveSwarmPrefix: '蜂',
          liveSubState: { running: '実行中', cancelling: '停止中', done: '完了', stopped: '終了', error: 'エラー' },
          liveStepShort: (n) => `${n} 歩`,
          liveNoRunning: '現在実行中のタスクはありません',
          liveUnavailable: '会話ステータス API を取得できませんでした',
          liveRefresh: '更新',
          liveUpdatedAt: (t) => `${t} 更新`,
          btwHeading: (n) => (n > 0 ? `サイド質問 (${n})` : 'サイド質問'),
          btwTitle: 'サイド質問',
          btwEmptySub: '現在の会話を止めずに割り込み質問できます',
          btwNewBtn: '/btw',
          btwRunningState: '実行中',
          btwOpenState: '表示中',
          btwClosedState: '閉じた状態',
          liveBtwRole: '副',
          liveBtwParent: (t) => `親: ${t}`,
          btwUntitled: 'サイド質問スレッド',
          btwJumpTip: 'クリックしてこのサイド質問へ移動',
          btwStartTip: '入力欄に /btw コマンドチップを挿入',
          btwFailedToast: 'ホストウィンドウに接続できませんでした',
          btwDraftToast: '入力欄に未送信の下書きがあります。クリアまたは送信してから /btw を使用してください',
          scriptsTitle: 'カスタムスクリプト',
          scriptsCount: (n) => `${n} 件`,
          scriptsEmpty: 'ローカルの Node / Python / Shell スクリプトを登録してワンクリックで実行できます。',
          btnAdd: '+ スクリプト追加',
          btnRun: '▶ 実行',
          btnRunning: '実行中…',
          btnEdit: '編集',
          btnDel: '削除',
          btnSave: '保存',
          btnCancel: 'キャンセル',
          btnCopy: 'コピー',
          btnShowInChat: 'ワイド',
          btnHide: '折りたたむ',
          btnExpand: '展開',
          lblName: 'スクリプト名',
          lblPath: 'スクリプトパス',
          lblCmd: '起動コマンド（任意・拡張子自動判定）',
          lblTimeout: 'タイムアウト(秒)',
          lblArgs: '起動引数（任意・スペース区切り）',
          lblCwd: '作業ディレクトリ（任意）',
          statusNever: '未実行',
          statusOk: (ms) => `成功 · ${(ms / 1000).toFixed(1)}s`,
          statusErr: (c) => `終了 ${c}`,
          toastSaved: 'スクリプトを保存しました',
          toastDeleted: 'スクリプトを削除しました',
          toastInvalid: '名前とスクリプトパス（またはコマンド）を入力してください',
          toastCopied: '出力をコピーしました',
        };
      }
      const isTrad = lang === 'zh-TW' || lang === 'yue';
      return {
        liveTitle: isTrad ? '運行狀態' : '运行状态',
        liveIdle: isTrad ? '空閒' : '空闲',
        liveRunningBadge: (n) => (isTrad ? `${n} 個運行中` : `${n} 个运行中`),
        liveRunningTag: isTrad ? '運行中' : '运行中',
        liveCancellingTag: isTrad ? '停止中' : '停止中',
        liveIdleTag: isTrad ? '空閒' : '空闲',
        liveMainRole: '主',
        liveSubToggle: (n) => (isTrad ? `子代理 (${n})` : `子代理 (${n})`),
        liveSubPrefix: '子',
        liveSwarmPrefix: '蜂',
        liveSubState: isTrad
          ? { running: '運行中', cancelling: '停止中', done: '已完成', stopped: '已終止', error: '出錯' }
          : { running: '运行中', cancelling: '停止中', done: '已完成', stopped: '已终止', error: '出错' },
        liveStepShort: (n) => (isTrad ? `${n} 步` : `${n} 步`),
        liveNoRunning: isTrad ? '目前沒有正在運行的任務' : '当前没有正在运行的任务',
        liveUnavailable: isTrad ? '暫時無法讀取會話狀態，稍後自動重試' : '暂时无法读取会话状态，稍后自动重试',
        liveRefresh: isTrad ? '重新整理' : '刷新',
        liveUpdatedAt: (t) => (isTrad ? `更新於 ${t}` : `更新于 ${t}`),
        btwHeading: (n) => (isTrad ? (n > 0 ? `旁支提問 (${n})` : '旁支提問') : n > 0 ? `旁支提问 (${n})` : '旁支提问'),
        btwTitle: isTrad ? '旁支提問' : '旁支提问',
        btwEmptySub:
          lang === 'yue'
            ? '唔會打斷而家對話，隨時插空問問題'
            : isTrad
            ? '在不影響目前對話的基礎上隨時提問'
            : '在不影响当前会话的基础上随时提问',
        btwNewBtn: '/btw',
        btwRunningState: isTrad ? '運行中' : '运行中',
        btwOpenState: isTrad ? '已開啟' : '已打开',
        btwClosedState: isTrad ? '已關閉' : '已关闭',
        liveBtwRole: '旁',
        liveBtwParent: (t) => (isTrad ? `來自 ${t}` : `来自 ${t}`),
        btwUntitled: isTrad ? '旁支提問' : '旁支提问',
        btwJumpTip: isTrad ? '點擊跳回此旁支提問' : '点击跳转回此旁支提问',
        btwStartTip: isTrad ? '點擊在輸入框插入 /btw 命令並提問' : '点击在输入框插入 /btw 命令并提问',
        btwFailedToast: isTrad ? '未能連線主視窗以開啟旁支提問' : '未能连接主窗口以打开旁支提问',
        btwDraftToast: isTrad
          ? '輸入框已有未傳送草稿，請先清空或傳送後再使用 /btw'
          : '输入框已有未发送草稿，请先清空或发送后再使用 /btw',
        scriptsTitle: isTrad ? '自訂腳本' : '自定义脚本',
        scriptsCount: (n) => (isTrad ? `${n} 個` : `${n} 个`),
        scriptsEmpty: isTrad
          ? '可加入本機 Node / Python / Shell 小腳本，一鍵執行並查看輸出。'
          : '可添加本机 Node / Python / Shell 小脚本，一键运行并查看输出。',
        btnAdd: isTrad ? '+ 新增腳本' : '+ 添加脚本',
        btnRun: isTrad ? '▶ 執行' : '▶ 运行',
        btnRunning: isTrad ? '執行中…' : '运行中…',
        btnEdit: isTrad ? '編輯' : '编辑',
        btnDel: isTrad ? '刪除' : '删除',
        btnSave: isTrad ? '儲存腳本' : '保存脚本',
        btnCancel: isTrad ? '取消' : '取消',
        btnCopy: isTrad ? '複製' : '复制',
        btnShowInChat: isTrad ? '寬螢幕' : '宽屏',
        btnHide: isTrad ? '收起' : '收起',
        btnExpand: isTrad ? '展開' : '展开',
        lblName: isTrad ? '腳本名稱' : '脚本名称',
        lblPath: isTrad ? '腳本路徑' : '脚本路径',
        lblCmd: isTrad ? '啟動命令（選填，留空自動辨識）' : '启动命令（可选，留空自动识别）',
        lblTimeout: isTrad ? '逾時(秒)' : '超时(秒)',
        lblArgs: isTrad ? '啟動參數（選填，空白分隔）' : '启动参数（可选，空格分隔）',
        lblCwd: isTrad ? '工作目錄（選填，預設腳本所在資料夾）' : '工作目录（可选，默认脚本所在目录）',
        statusNever: isTrad ? '未執行' : '未运行',
        statusOk: (ms) => (isTrad ? `成功 · ${(ms / 1000).toFixed(1)}s` : `成功 · ${(ms / 1000).toFixed(1)}s`),
        statusErr: (c) => (isTrad ? `失敗 (${c})` : `失败 (${c})`),
        toastSaved: isTrad ? '腳本已儲存' : '脚本已保存',
        toastDeleted: isTrad ? '腳本已刪除' : '脚本已删除',
        toastInvalid: isTrad ? '請填寫腳本名稱與路徑（或命令）' : '请填写脚本名称和路径（或启动命令）',
        toastCopied: isTrad ? '輸出已複製' : '输出已复制',
      };
    }

    function formatRelTimeShort(iso, lang) {
      if (!iso) return '';
      const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
      if (!Number.isFinite(diffSec)) return '';
      const isZh = lang === 'zh-CN' || lang === 'zh-TW' || lang === 'yue';
      if (diffSec < 15) return isZh ? '刚刚' : lang === 'ja' ? 'たった今' : 'just now';
      if (diffSec < 60) return isZh ? `${diffSec} 秒前` : `${diffSec}s ago`;
      const mins = Math.floor(diffSec / 60);
      if (mins < 60) return isZh ? `${mins} 分钟前` : `${mins}m ago`;
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) return isZh ? `${hrs} 小时前` : `${hrs}h ago`;
      return isZh ? `${Math.floor(hrs / 24)} 天前` : `${Math.floor(hrs / 24)}d ago`;
    }

    function renderLiveTasksCard() {
      const lang = currentConfig?.language || 'zh-CN';
      const c = getOverviewExtrasCopy(lang);
      const titleEl = document.getElementById('live-tasks-title');
      if (titleEl) titleEl.textContent = c.liveTitle;
      const refBtn = document.getElementById('btn-live-tasks-refresh');
      if (refBtn) refBtn.title = c.liveRefresh;

      const running = Array.isArray(liveTasksState.running) ? liveTasksState.running : [];
      const recent = Array.isArray(liveTasksState.recent) ? liveTasksState.recent : [];
      const badgeEl = document.getElementById('live-tasks-badge');
      if (badgeEl) {
        badgeEl.textContent = running.length > 0 ? c.liveRunningBadge(running.length) : c.liveIdle;
        badgeEl.classList.toggle('is-on', running.length > 0);
      }

      const listEl = document.getElementById('live-tasks-list');
      if (!listEl) return;
      listEl.innerHTML = '';

      renderLiveBtwBlock(c);

      if (!liveTasksState.available) {
        const empty = document.createElement('div');
        empty.className = 'cd-empty';
        empty.textContent = c.liveUnavailable;
        listEl.appendChild(empty);
        return;
      }

      const formatActivity = (act, runState) => {
        if (runState === 'RUN_STATE_CANCELLING') return { tag: c.liveCancellingTag, cls: 'is-waiting' };
        const kind = typeof act?.kind === 'string' ? act.kind : 'running';
        const isTradZh = lang === 'zh-TW' || lang === 'yue';
        const mapZh = {
          waiting_ttft: [isTradZh ? '等待首字' : '等待首字', 'is-thinking'],
          waiting_model: [isTradZh ? '等待模型回應' : '等待模型响应', 'is-thinking'],
          waiting_command: [isTradZh ? '等待指令輸出' : '等待命令输出', ''],
          thinking: ['推理中', 'is-thinking'],
          responding: [isTradZh ? '正在輸出回覆' : '正在输出回复', ''],
          reading_file: [isTradZh ? '讀取檔案' : '读取文件', ''],
          editing_file: [isTradZh ? '編輯程式碼' : '编辑代码', ''],
          running_command: [isTradZh ? '執行指令' : '执行命令', ''],
          searching: [isTradZh ? '檢索程式碼' : '检索代码', ''],
          web_search: [isTradZh ? '聯網檢索' : '联网检索', ''],
          subagent: [isTradZh ? '呼叫子代理' : '调用子代理', 'is-thinking'],
          mcp_tool: [isTradZh ? '呼叫 MCP' : '调用 MCP', ''],
          waiting: [isTradZh ? '等待確認' : '等待确认', 'is-waiting'],
          tool: [isTradZh ? '呼叫工具' : '调用工具', ''],
          running: [c.liveRunningTag, ''],
        };
        const mapEn = {
          waiting_ttft: ['Waiting for first token', 'is-thinking'],
          waiting_model: ['Waiting for model', 'is-thinking'],
          waiting_command: ['Waiting for output', ''],
          thinking: ['Thinking', 'is-thinking'],
          responding: ['Responding', ''],
          reading_file: ['Reading', ''],
          editing_file: ['Editing', ''],
          running_command: ['Running', ''],
          searching: ['Searching', ''],
          web_search: ['Web search', ''],
          subagent: ['Subagent', 'is-thinking'],
          mcp_tool: ['MCP tool', ''],
          waiting: ['Needs input', 'is-waiting'],
          tool: ['Tool call', ''],
          running: [c.liveRunningTag, ''],
        };
        const mapJa = {
          waiting_ttft: ['初回応答待ち', 'is-thinking'],
          waiting_model: ['モデル応答待ち', 'is-thinking'],
          waiting_command: ['出力待ち', ''],
          thinking: ['推論中', 'is-thinking'],
          responding: ['応答を出力中', ''],
          reading_file: ['読込中', ''],
          editing_file: ['編集中', ''],
          running_command: ['コマンド実行', ''],
          searching: ['検索中', ''],
          web_search: ['Web検索', ''],
          subagent: ['サブ起動', 'is-thinking'],
          mcp_tool: ['MCP実行', ''],
          waiting: ['確認待ち', 'is-waiting'],
          tool: ['ツール実行', ''],
          running: [c.liveRunningTag, ''],
        };
        const tbl = lang === 'en' ? mapEn : lang === 'ja' ? mapJa : mapZh;
        const pair = Object.hasOwn(tbl, kind) ? tbl[kind] : tbl.running;
        return { tag: pair[0], cls: pair[1] };
      };

      const formatStepElapsed = (iso) => {
        if (!iso) return '';
        const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
        if (!Number.isFinite(sec)) return '';
        if (sec < 60) return `${sec}s`;
        return `${Math.floor(sec / 60)}m ${sec % 60}s`;
      };

      const renderItem = (item, isRun) => {
        const wrap = document.createElement('div');
        wrap.className = `cd-live-item${item.isSideQuestion ? ' is-clickable' : ''}`;
        if (item.isSideQuestion) {
          wrap.title = c.btwJumpTip;
          wrap.addEventListener('click', () => {
            triggerSideQuestionOpen({
              conversationId: item.parentConversationId || liveTasksState.sideQuestionConvoId || activeConversationId || '',
              cascadeId: item.id || '',
              tabId: item.tabId || (item.id ? `side_question__${item.id}` : ''),
              forceNew: false,
            });
          });
        }

        const top = document.createElement('div');
        top.className = 'cd-live-top';

        const left = document.createElement('div');
        left.className = 'cd-live-left';
        const actInfo = isRun ? formatActivity(item.activity, item.runState) : { tag: c.liveIdleTag, cls: '' };
        const dot = document.createElement('span');
        dot.className = `live-dot-pulse${
          item.runState === 'RUN_STATE_CANCELLING'
            ? ' is-cancelling'
            : !isRun
            ? ' is-idle'
            : actInfo.cls
            ? ' ' + actInfo.cls
            : ''
        }`;
        const title = document.createElement('span');
        title.className = 'cd-live-title';
        title.textContent = item.title || 'Conversation';
        title.title = item.title || '';
        left.appendChild(dot);
        left.appendChild(title);

        const right = document.createElement('div');
        right.className = 'cd-live-right';

        const subList = Array.isArray(item.subagents) ? item.subagents : [];
        const isSubsOpen = expandedLiveSubagents.has(item.id);
        if (subList.length > 0) {
          const subBtn = document.createElement('button');
          subBtn.type = 'button';
          subBtn.className = 'cd-sub-toggle';
          subBtn.setAttribute('aria-expanded', String(isSubsOpen));
          const lbl = document.createElement('span');
          lbl.textContent = c.liveSubToggle(subList.length);
          const chev = document.createElement('span');
          chev.className = 'cd-chev';
          chev.setAttribute('aria-hidden', 'true');
          chev.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>';
          subBtn.appendChild(lbl);
          subBtn.appendChild(chev);
          subBtn.addEventListener('click', () => {
            if (expandedLiveSubagents.has(item.id)) expandedLiveSubagents.delete(item.id);
            else expandedLiveSubagents.add(item.id);
            renderLiveTasksCard();
          });
          right.appendChild(subBtn);
        }

        const elapsed = isRun
          ? formatStepElapsed(item.activity?.startedAt) || (item.stepCount > 0 ? c.liveStepShort(item.stepCount) : '')
          : formatRelTimeShort(item.updateTime, lang);
        const elapText = elapsed || item.timeLabel;
        if (elapText) {
          const elap = document.createElement('span');
          elap.className = 'cd-live-elapsed';
          elap.textContent = elapText;
          elap.title = elapText;
          if (subList.length) right.append(' ');
          right.appendChild(elap);
        }

        // Keep copied/read-aloud labels separate too: a flex gap alone is not text.
        top.append(left, ' ', right);
        wrap.appendChild(top);

        if (isRun) {
          const actRow = document.createElement('div');
          actRow.className = 'cd-live-activity';

          const rolePill = document.createElement('span');
          rolePill.className = `cd-role-pill ${item.isSideQuestion ? 'is-btw' : 'is-main'}`;
          rolePill.textContent = item.isSideQuestion ? c.liveBtwRole : c.liveMainRole;
          actRow.appendChild(rolePill);

          const actSpan = document.createElement('span');
          actSpan.className = `cd-live-action${actInfo.cls ? ' ' + actInfo.cls : ''}`;
          actSpan.textContent = actInfo.tag;
          actRow.appendChild(actSpan);

          if (item.activity?.batch && item.activity.batch.total >= 2) {
            const bp = document.createElement('span');
            bp.className = 'cd-batch-pill';
            bp.textContent = `[${item.activity.batch.done}/${item.activity.batch.total}]`;
            actRow.appendChild(bp);
          }

          if (item.activity?.detail) {
            const det = document.createElement('span');
            det.className = 'cd-live-detail';
            det.textContent = `· ${item.activity.detail}`;
            det.title = item.activity.detail;
            actRow.appendChild(det);
          }
          wrap.appendChild(actRow);

          if (item.stepCount > 0 || (item.isSideQuestion && item.parentTitle)) {
            const metaRow = document.createElement('div');
            metaRow.className = 'cd-live-meta-row';
            const parts = [];
            if (item.stepCount > 0) {
              parts.push(
                lang === 'en'
                  ? `Step ${item.stepCount}`
                  : lang === 'ja'
                  ? `${item.stepCount} ステップ`
                  : `第 ${item.stepCount} 步`
              );
            }
            if (item.isSideQuestion && item.parentTitle) {
              parts.push(c.liveBtwParent(item.parentTitle));
            }
            metaRow.textContent = parts.join(' · ');
            wrap.appendChild(metaRow);
          }
        } else if (item.stepCount > 0) {
          const metaRow = document.createElement('div');
          metaRow.className = 'cd-live-meta-row';
          metaRow.textContent =
            lang === 'en'
              ? `${c.liveIdleTag} · ${item.stepCount} steps`
              : lang === 'ja'
              ? `${c.liveIdleTag} · ${item.stepCount} ステップ`
              : `${c.liveIdleTag} · 共 ${item.stepCount} 步`;
          wrap.appendChild(metaRow);
        }

        if (subList.length > 0 && isSubsOpen) {
          const box = document.createElement('div');
          box.className = 'cd-sub-list';
          let subIdx = 0;
          let swarmIdx = 0;
          for (const sub of subList) {
            const sRow = document.createElement('div');
            sRow.className = 'cd-sub-row';

            const isSwarm = sub.kind === 'swarm';
            if (isSwarm) swarmIdx += 1;
            else subIdx += 1;
            const num = isSwarm ? swarmIdx : subIdx;
            const colorIdx = (isSwarm ? swarmIdx + 1 : subIdx - 1) % 5;

            const badge = document.createElement('span');
            badge.className = `cd-sub-badge c${colorIdx}`;
            badge.textContent = `${isSwarm ? c.liveSwarmPrefix : c.liveSubPrefix}${num}`;

            const name = document.createElement('span');
            name.className = 'cd-sub-name';
            name.textContent = sub.title || 'Subagent';
            name.title = sub.title || '';

            const st = document.createElement('span');
            st.className = `cd-sub-state${
              sub.state === 'running' ? ' is-running' : sub.state === 'error' ? ' is-error' : ''
            }`;
            st.textContent = c.liveSubState[sub.state] || c.liveSubState.done;

            const steps = document.createElement('span');
            steps.className = 'cd-sub-steps';
            steps.textContent = sub.stepCount > 0 ? c.liveStepShort(sub.stepCount) : '—';

            sRow.appendChild(badge);
            sRow.appendChild(name);
            sRow.appendChild(st);
            sRow.appendChild(steps);
            box.appendChild(sRow);
          }
          wrap.appendChild(box);
        }

        listEl.appendChild(wrap);
      };

      if (running.length > 0) {
        for (const item of running) renderItem(item, true);
      } else if (recent.length > 0) {
        const preferred =
          !isConversationUnbound && activeConversationId
            ? recent.find((item) => item && item.id === activeConversationId) || recent[0]
            : recent[0];
        renderItem(preferred, false);
      } else {
        const empty = document.createElement('div');
        empty.className = 'cd-empty';
        empty.textContent = c.liveNoRunning;
        listEl.appendChild(empty);
      }
    }

    async function triggerSideQuestionOpen(payload = {}) {
      if (isConversationUnbound) return;
      const lang = currentConfig?.language || 'zh-CN';
      const c = getOverviewExtrasCopy(lang);
      const targetConvoId =
        String(payload?.conversationId || activeConversationId || liveTasksState.sideQuestionConvoId || '').trim();
      if (!targetConvoId) return;
      try {
        const res = await apiFetch('/api/side-question/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: targetConvoId,
            cascadeId: payload?.cascadeId || '',
            tabId: payload?.tabId || '',
            index: Number.isInteger(payload?.index) ? payload.index : null,
            forceNew: Boolean(payload?.forceNew),
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          const reason = String(data?.reason || data?.action || '').trim();
          if (reason === 'draft_present') {
            showToast(c.btwDraftToast || c.btwFailedToast, 'err');
          } else {
            showToast(c.btwFailedToast, 'err');
            if (reason === 'side_question_not_found') {
              void loadLiveTasks({ fresh: true });
            }
          }
          return;
        }
        setTimeout(() => {
          loadLiveTasks({ fresh: true }).catch(() => {});
        }, 350);
      } catch {
        showToast(c.btwFailedToast, 'err');
      }
    }

    function renderLiveBtwBlock(c) {
      const block = document.getElementById('live-btw-block');
      if (!block) return;
      block.innerHTML = '';

      const items = Array.isArray(liveTasksState.sideQuestions) ? liveTasksState.sideQuestions : [];
      const convoId = activeConversationId || liveTasksState.sideQuestionConvoId || '';
      const arrowSvg =
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>';

      const head = document.createElement('div');
      head.className = 'cd-btw-head';
      const heading = document.createElement('span');
      heading.className = 'cd-heading';
      heading.textContent = c.btwHeading(items.length);
      head.appendChild(heading);
      block.appendChild(head);

      const list = document.createElement('div');
      list.className = 'cd-btw-list';

      if (items.length === 0) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'cd-btw-row is-empty-entry';
        row.title = c.btwStartTip;
        row.disabled = isConversationUnbound || !convoId;

        const left = document.createElement('span');
        left.className = 'cd-btw-row-left';
        const copy = document.createElement('span');
        copy.className = 'cd-btw-copy';
        const sub = document.createElement('span');
        sub.className = 'cd-btw-sub';
        sub.textContent = c.btwEmptySub;
        copy.appendChild(sub);
        left.appendChild(copy);

        const right = document.createElement('span');
        right.className = 'cd-btw-row-right';
        const arrow = document.createElement('span');
        arrow.className = 'cd-btw-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = arrowSvg;
        right.appendChild(arrow);

        row.appendChild(left);
        row.appendChild(right);
        row.addEventListener('click', () => {
          triggerSideQuestionOpen({ conversationId: convoId, forceNew: true });
        });
        list.appendChild(row);
        block.appendChild(list);
        return;
      }

      for (const sq of items.slice(0, 5)) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'cd-btw-row';
        row.title = sq.question ? `${c.btwJumpTip}\n${sq.question}` : c.btwJumpTip;

        const left = document.createElement('span');
        left.className = 'cd-btw-row-left';
        const copy = document.createElement('span');
        copy.className = 'cd-btw-copy';
        const title = document.createElement('span');
        title.className = 'cd-btw-title';
        title.textContent = sq.question || c.btwUntitled;
        copy.appendChild(title);
        left.appendChild(copy);

        const right = document.createElement('span');
        right.className = 'cd-btw-row-right';
        const st = document.createElement('span');
        const isRunning = Boolean(sq.isRunning);
        const isOpen = Boolean(sq.isOpenTab && !sq.minimized);
        st.className = `cd-btw-state${isRunning ? ' is-running' : isOpen ? ' is-open' : ''}`;
        st.textContent = isRunning ? c.btwRunningState : isOpen ? c.btwOpenState : c.btwClosedState;
        const arrow = document.createElement('span');
        arrow.className = 'cd-btw-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = arrowSvg;
        right.appendChild(st);
        right.appendChild(arrow);

        row.appendChild(left);
        row.appendChild(right);
        row.addEventListener('click', () => {
          triggerSideQuestionOpen({
            conversationId: convoId,
            cascadeId: sq.cascadeId || '',
            tabId: sq.tabId || '',
            index: Number.isInteger(sq.index) ? sq.index : null,
            forceNew: false,
          });
        });
        list.appendChild(row);
      }
      block.appendChild(list);
    }

    const readLiveTasks = createChatLoader('/api/live-tasks',
      (opts) => ({
        conversationId: activeConversationId || '',
        unbound: isConversationUnbound,
        ...(opts?.fresh ? { fresh: true } : {}),
      }),
      (data) => {
        liveTasksState = data;
        renderLiveTasksCard();
      });

    let activeLiveTasksBatch = null;

    async function loadLiveTasks(opts) {
      const batch = readLiveTasks(opts);
      const isLeader = !batch || activeLiveTasksBatch !== batch;
      if (batch && isLeader) activeLiveTasksBatch = batch;
      try {
        await batch;
      } finally {
        if (batch && isLeader && activeLiveTasksBatch === batch) {
          activeLiveTasksBatch = null;
        }
      }
      if (!isLeader) return;
      const hasRunning = Array.isArray(liveTasksState.running) && liveTasksState.running.length > 0;
      if (hasRunning) {
        pendingWakeConfirm = false;
      } else if (typeof pendingWakeConfirm === 'boolean' && pendingWakeConfirm) {
        pendingWakeConfirm = false;
        scheduleChatPoll({ liveDelayMs: 800, liveFresh: true });
        return;
      }
      scheduleChatPoll();
    }

