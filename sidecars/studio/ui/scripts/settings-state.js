    const HUD_CHILD_KEYS = new Set([
      'inlineStats',
      'footerLayout',
      'cacheTtlHint',
      'ringMode',
      'quotaCycleMode',
      'quotaRingStyle',
      'nativeContextRing',
      'ringOrder',
      'turnBadges',
      'turnBadgeHeatBar',
      'turnBadgeHeatMode',
      'hudTopBar',
      'hudTopBarMode',
      'hudTopBarQuota',
      'hudTopBarQuotaLabel',
      'hudBottomBar',
      'hudRimProgress',
      'hudPolish',
    ]);

    const SUB_ROW_KEYS = new Set();

    const CONTEXT_MENU_KEYS = [
      'fileLinkContextMenu',
      'imageContextMenu',
      'pluginCardContextMenu',
      'fileTreeContextMenu',
    ];

    function isAnyContextMenuOn(cfg) {
      return CONTEXT_MENU_KEYS.some((k) => cfg?.[k] !== false);
    }

    const COMPACT_PRESET_COPY = {
      'zh-CN': {
        clean: '丢弃冗长的工具调用输入输出、完整日志、已完成任务的试错与过程讨论，以及已处理完的图片/视频等大体积附件细节（仅留结论；若属当前未完任务，先将关键视觉与内容要点提炼为文字）；保留核心业务与架构脉络、已敲定方案、用户偏好及被否决方案与原因、关键约束、未决分歧与待办计划。压缩完成后仅简短确认并等待下一步指示，不要自动开工，也不要将摘要重附的历史截图/附件当作新请求。',
        dev: '丢弃冗长的工具输入输出、大段源码原文、完整 diff 与命令/测试日志、已完成任务的试错过程，以及已处理完的截图/视频细节（仅留结论；若属当前未完任务，先提炼关键视觉缺陷与位置）；完整保留核心技术架构、关键文件路径与接口/符号契约、当前分支/worktree 及未提交改动与验证状态、报错根因、已证伪的假设（避免重复排查）与踩坑红线、进行中实现细节及剩余待办。压缩完成后仅简短确认当前现场并等待下一步指示，不要自动开工或将摘要重附的历史截图/附件当作新请求。',
        continue: '丢弃冗长的工具输入输出与日志、已完成任务的试错过程，以及已处理完的图片/视频等大附件细节（仅留结论；若属当前未完任务，先提炼关键要点）；完整保留核心架构、硬约束与用户偏好/否决项，以及被打断任务的精确断点现场（已完成与进行中进度、关键文件路径、未提交改动、未决报错与下一步具体动作）和剩余待办。压缩完成后无需复述确认，直接衔接断点继续执行未完成的工作（忽略摘要重附的已处理历史截图/附件，仅在存在必须用户拍板的阻塞项时停下）。',
        handoff: '丢弃已结案任务的排查过程、旧报错、历史试错、工具输出与中间草稿，以及已处理完的图片/视频附件细节（已结案事项统一压缩为 1–3 行归档结论）；仅保留最新仓库与环境基线（分支、commit、运行态）、长期架构与用户偏好/红线，以及尚未开始的后续待办。压缩完成后仅简短确认当前干净基线并等待新任务指示，不要自动开工，也不要重提已结案事项或将摘要重附的历史截图/附件当作新请求。',
        ai: '请不要调用任何工具或修改文件，直接结合当前对话上下文，为我量身定制一段 /compact 压缩提示词：先用 2–3 行简述本次准备丢弃的内容与重点保留的现场，再将最终压缩提示词原样放在一个语言标识为 `compact-prompt` 的代码块中（不要在代码块内加 `/compact` 前缀，控制在 180–350 字，末尾注明“压缩完成后仅简短确认并等待下一步指示，不要自动开工或将摘要重附的历史截图/附件当作新请求”）。',
        aiNotice: '先由当前模型生成一轮定制压缩方案，确认后再执行 /compact，会额外消耗一次对话 Token。',
        placeholder: '输入你希望点击 /compact 后自动填入的压缩要求…',
        hint: '直接修改上方文字并点保存，会自动切为「自定义文案」',
        saveBtn: '保存文案',
      },
      'zh-TW': {
        clean: '略過冗長的工具呼叫輸入輸出、完整日誌、已完成任務的試錯與過程討論，以及已處理完的圖片/影片等大體積附件細節（僅留結論；若屬目前未完任務，先將關鍵視覺與內容要點提煉為文字）；保留核心業務與架構脈絡、已敲定方案、使用者偏好及被否決方案與原因、關鍵約束、未決分歧與待辦計畫。壓縮完成後僅簡短確認並等待下一步指示，不要自動開工，也不要將摘要重附的歷史截圖/附件當作新請求。',
        dev: '略過冗長的工具輸入輸出、大段原始碼全文、完整 diff 與指令/測試日誌、已完成任務的試錯過程，以及已處理完的截圖/影片細節（僅留結論；若屬目前未完任務，先提煉關鍵視覺缺陷與位置）；完整保留核心技術架構、關鍵檔案路徑與介面/符號契約、目前分支/worktree 及未提交改動與驗證狀態、報錯根因、已證偽的假設（避免重複排查）與踩坑紅線、進行中實作細節及剩餘待辦。壓縮完成後僅簡短確認目前現場並等待下一步指示，不要自動開工或將摘要重附的歷史截圖/附件當作新請求。',
        continue: '略過冗長的工具輸入輸出與日誌、已完成任務的試錯過程，以及已處理完的圖片/影片等大附件細節（僅留結論；若屬目前未完任務，先提煉關鍵要點）；完整保留核心架構、硬約束與使用者偏好/否決項，以及被打斷任務的精確斷點現場（已完成與進行中進度、關鍵檔案路徑、未提交改動、未決報錯與下一步具體動作）與剩餘待辦。壓縮完成後無需複述確認，直接銜接斷點繼續執行未完成的工作（忽略摘要重附的已處理歷史截圖/附件，僅在存在必須使用者拍板的阻塞項時停下）。',
        handoff: '略過已結案任務的排查過程、舊報錯、歷史試錯、工具輸出與中間草稿，以及已處理完的圖片/影片附件細節（已結案事項統一壓縮為 1–3 行歸檔結論）；僅保留最新倉庫與環境基線（分支、commit、執行態）、長期架構與使用者偏好/紅線，以及尚未開始的後續待辦。壓縮完成後僅簡短確認目前乾淨基線並等待新任務指示，不要自動開工，也不要重提已結案事項或將摘要重附的歷史截圖/附件當作新請求。',
        ai: '請不要呼叫任何工具或修改檔案，直接結合目前對話上下文，為我量身訂製一段 /compact 壓縮提示詞：先用 2–3 行簡述本次準備略過的內容與重點保留的現場，再將最終壓縮提示詞原樣放在一個語言標識為 `compact-prompt` 的程式碼區塊中（不要在區塊內加 `/compact` 前綴，控制在 180–350 字，末尾註明「壓縮完成後僅簡短確認並等待下一步指示，不要自動開工或將摘要重附的歷史截圖/附件當作新請求」）。',
        aiNotice: '先由目前模型生成一輪訂製壓縮方案，確認後再執行 /compact，會額外消耗一次對話 Token。',
        placeholder: '輸入點擊 /compact 後希望自動填入的壓縮要求…',
        hint: '直接修改上方文字並點儲存，會自動切為「自訂文案」',
        saveBtn: '儲存文案',
      },
      yue: {
        clean: '丟走冗長嘅工具呼叫輸入輸出、完整日誌、已完成任務嘅試錯同過程討論，同埋已處理完嘅圖片/影片等大體積附件細節（只留結論；如果屬於而家未完任務，先將關鍵視覺同內容要點提煉做文字）；保留核心業務同架構脈絡、已拍板方案、用戶偏好同被否決方案及原因、關鍵約束、未決分歧同待辦計畫。壓縮完成後淨係簡短確認再等下一步指示，唔好自動開工，亦唔好將摘要重附嘅歷史截圖/附件當成新請求。',
        dev: '丟走冗長嘅工具輸入輸出、大段源碼原文、完整 diff 同指令/測試日誌、已完成任務嘅試錯過程，同埋已處理完嘅截圖/影片細節（只留結論；如果屬於而家未完任務，先提煉關鍵視覺缺陷同位置）；完整保留核心技術架構、關鍵檔案路徑同介面/符號契約、目前分支/worktree 及未提交改動同驗證狀態、報錯根因、已證偽嘅假設（避免重複排查）同踩坑紅線、進行中實作細節及剩餘待辦。壓縮完成後淨係簡短確認而家現場再等下一步指示，唔好自動開工或者將摘要重附嘅歷史截圖/附件當成新請求。',
        continue: '丟走冗長嘅工具輸入輸出同日誌、已完成任務嘅試錯過程，同埋已處理完嘅圖片/影片等大附件細節（只留結論；如果屬於而家未完任務，先提煉關鍵要點）；完整保留核心架構、硬約束同用戶偏好/否決項，同埋被打斷任務嘅精確斷點現場（已完成同進行中進度、關鍵檔案路徑、未提交改動、未決報錯同下一步具體動作）同剩餘待辦。壓縮完成後唔使重複確認，直接駁返斷點繼續做未完成嘅工作（忽略摘要重附嘅已處理歷史截圖/附件，淨係喺有一定要用戶拍板嘅阻塞項先停低）。',
        handoff: '丟走已結案任務嘅排查過程、舊報錯、歷史試錯、工具輸出同中間草稿，同埋已處理完嘅圖片/影片附件細節（已結案事項統一壓縮成 1–3 行歸檔結論）；只保留最新倉庫同環境基線（分支、commit、運行態）、長期架構同用戶偏好/紅線，同埋未開始嘅後續待辦。壓縮完成後淨係簡短確認而家乾淨基線再等新任務指示，唔好自動開工，亦唔好重提已結案事項或者將摘要重附嘅歷史截圖/附件當成新請求。',
        ai: '請唔好呼叫任何工具或者改檔案，直接結合而家對話上下文，幫我度身訂造一段 /compact 壓縮提示詞：先用 2–3 行簡述今次準備丟走嘅內容同重點保留嘅現場，再將最終壓縮提示詞原樣放喺一個語言標識做 `compact-prompt` 嘅程式碼區塊入面（唔好喺區塊入面加 `/compact` 前綴，控制喺 180–350 字，結尾寫明「壓縮完成後淨係簡短確認再等下一步指示，唔好自動開工或者將摘要重附嘅歷史截圖/附件當成新請求」）。',
        aiNotice: '會先由而家個模型生成一輪度身壓縮方案，確認後先執行 /compact，會額外消耗一次對話 Token。',
        placeholder: '輸入撳 /compact 之後想自動填入嘅壓縮要求…',
        hint: '直接改上面段字再撳儲存，會自動轉做「自訂文案」',
        saveBtn: '儲存文案',
      },
      en: {
        clean: 'Drop verbose tool I/O, full logs, finished-task trial-and-error and process chatter, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key visual/content points into text first). Keep core business/architecture context, finalized decisions, user preferences, rejected options with reasons, key constraints, open questions, and TODOs. After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.',
        dev: 'Drop verbose tool I/O, raw file dumps, full diffs/logs, finished trial-and-error, and processed screenshot/video details (conclusions only; for active tasks, extract visual defects/locations first). Preserve core architecture, key paths and symbol/API contracts, branch/worktree, uncommitted changes, verification status, error root causes, ruled-out hypotheses (do not re-test), pitfalls/redlines, active details, and open TODOs. After compaction, briefly confirm state and wait; do not auto-start or treat re-attached screenshots/attachments as new requests.',
        continue: 'Drop verbose tool I/O/logs, finished-task trial-and-error, and processed image/video details (keep conclusions only; for active unfinished tasks, extract key points first). Preserve core architecture, hard constraints, user preferences/rejected options, the interrupted task checkpoint (completed/in-progress status, key paths, uncommitted changes, open errors, exact next action), and remaining TODOs. After compaction, resume immediately from the checkpoint without recapping (ignore re-attached processed screenshots/attachments; pause only for blockers needing user approval).',
        handoff: 'Drop closed-task troubleshooting, resolved errors, past trial-and-error, tool outputs, drafts, and processed image/video details (condense completed work into 1–3 archive lines). Keep only the latest repo/runtime baseline (branch, commit, active state), long-term architecture, user preferences/redlines, and unstarted TODOs. After compaction, briefly confirm the clean baseline and wait for the next task; do not auto-start, revisit closed items, or treat re-attached prior screenshots/attachments as new requests.',
        ai: 'Do not call any tools or edit files. Based on this conversation, tailor a /compact directive for me: first summarize in 2–3 brief lines what to drop and what active context to keep, then output the final compaction prompt verbatim inside a fenced code block tagged `compact-prompt` (omit any leading `/compact` prefix, keep it around 120–240 words, and end with: "After compaction, briefly confirm and wait for instructions; do not auto-start work or treat re-attached prior screenshots/attachments as new requests.").',
        aiNotice: 'Asks the active model to draft a tailored plan before running /compact, using an extra turn of tokens.',
        placeholder: 'Enter the compaction directive to pre-fill after clicking /compact…',
        hint: 'Editing and saving switches automatically to Custom Prompt',
        saveBtn: 'Save Prompt',
      },
      ja: {
        clean: '冗長なツール入出力、完全なログ、完了済みタスクの試行錯誤や過程の議論、および処理済みの画像・動画など大容量添付の詳細を省き（結論のみ保持；進行中の未完タスクは重要な視覚・内容の要点を先に文章化）、中核の業務・アーキテクチャ、確定方針、ユーザー好み・却下案とその理由、重要な制約、未決の論点、未完了TODOを保持してください。圧縮完了後は簡潔な確認のみ返して次の指示を待ち、自動で作業を始めたり、要約に再添付された過去のスクショ・添付を新規依頼として扱わないでください。',
        dev: '冗長なツール入出力、長大なソース全文、完全な diff やコマンド・テストログ、完了済みタスクの試行錯誤、処理済みのスクショ・動画の詳細を省き（結論のみ保持；進行中の未完タスクは重要な視覚課題と箇所を先に抽出）、中核技術アーキテクチャ、主要ファイルパスとシンボル/API契約、現在のブランチ/worktree・未コミット変更と検証状況、エラー根本原因、棄却済みの仮説（再検証しない）・既知の落とし穴・厳守制約、進行中の実装詳細と残りTODOを完全に残してください。圧縮完了後は現在の状態を簡潔に確認して次の指示を待ち、自動で作業を始めたり、要約に再添付された過去のスクショ・添付を新規依頼として扱わないでください。',
        continue: '冗長なツール入出力とログ、完了済みタスクの試行錯誤、処理済みの画像・動画など大容量添付の詳細を省き（結論のみ保持；進行中の未完タスクは要点を先に抽出）、中核アーキテクチャ、厳守制約とユーザー好み・却下案、中断中タスクの正確な再開ポイント（完了・進行状況、主要ファイルパス、未コミット変更、未解決エラーと具体的な次の手）および残りTODOを完全に保持してください。圧縮完了後は復唱や確認で止まらず（要約に再添付された処理済みスクショ・添付は無視）、ユーザー判断が必須なブロッカーがない限り、中断地点から直ちに作業を再開してください。',
        handoff: '完了済みタスクの調査過程、解決済みエラー、過去の試行錯誤、ツール出力や途中ドラフト、および処理済みの画像・動画添付の詳細を省き（完了事項は 1〜3 行の記録に要約）、最新のリポジトリ・実行環境の基準状態（ブランチ、commit、稼働状態）、長期アーキテクチャ、ユーザー好み・厳守制約、および未着手の残りTODOのみ保持してください。圧縮完了後は現在の基準状態を簡潔に確認して新しい指示を待ち、自動で作業を始めたり、完了事項や要約に再添付された過去のスクショ・添付を蒸し返さないでください。',
        ai: 'ツール呼び出しやファイル編集は行わず、現在の会話文脈に合わせて最適な /compact 圧縮指示を作成してください。最初に省く内容と残す要点を 2〜3 行で簡潔に示し、最終的な圧縮指示本文のみを言語タグ `compact-prompt` のコードブロック内に出力してください（先頭に `/compact` は付けず 180〜350 文字程度、末尾に「圧縮完了後は簡潔な確認のみ返して次の指示を待ち、自動で作業を始めたり要約に再添付された過去のスクショ・添付を新規依頼として扱わないでください。」を明記）。',
        aiNotice: '現在のモデルで圧縮案を 1 ターン生成し、確認後に /compact を実行します（追加でトークンを消費します）。',
        placeholder: '/compact 押下後に自動入力する圧縮指示を入力…',
        hint: '編集して保存すると自動的に「カスタム」に切り替わります',
        saveBtn: '指示を保存',
      },
    };

    const SECTION_ICONS = {
      basics: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.2" fill="var(--bg)"/><circle cx="15" cy="17" r="2.2" fill="var(--bg)"/></svg>',
      appearance: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/><path d="M9 12h12"/></svg>',
      motion: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9Z"/><path d="M19 3v3"/><path d="M17.5 4.5h3"/></svg>',
      efficiency: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3L4.5 14h6.5L10 21l9.5-11H13z"/></svg>',
      translation: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18"/></svg>',
      telemetry: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19v-5"/><path d="M12 19V5"/><path d="M19 19v-9"/></svg>',
      thought: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>',
      notify: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9a5.5 5.5 0 0 1 11 0c0 5.5 2.5 7.5 2.5 7.5H4s2.5-2 2.5-7.5"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
      scripts: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m5 7 5 5-5 5"/><path d="M12 17h7"/></svg>',
      updates: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m8 11 4 4 4-4"/><path d="M5 19h14"/></svg>',
      labs: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v5.5L4.8 18.2A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.8L14 8.5V3"/><path d="M7.8 14.5h8.4"/></svg>',
    };

    function setSectionTitle(el, iconKey, text) {
      if (!el) return;
      el.innerHTML = '';
      const svg = SECTION_ICONS[iconKey];
      if (svg) {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'section-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.innerHTML = svg;
        el.appendChild(iconSpan);
      }
      const txtSpan = document.createElement('span');
      txtSpan.textContent = text;
      el.appendChild(txtSpan);
    }

    const GROUP_DEFS = [
      {
        id: 'basics',
        iconKey: 'basics',
        titleKey: 'grpBasics',
        keys: ['pinRightPane', 'palette', 'homeLayout'],
      },
      {
        id: 'appearance',
        iconKey: 'appearance',
        titleKey: 'grpAppearance',
        keys: ['glassEffect', 'sidebarGlassOpacity', 'composerRestyle', 'sidebarRestyle', 'periodicSelector', 'effortSliderStyle', 'effortDockPill', 'orchestratorSwitch', 'orchestratorCompactIcon'],
        subgroups: [
          { beforeKey: 'glassEffect', titleKey: 'subSurfaceSkin' },
          { beforeKey: 'periodicSelector', titleKey: 'subModelWidgets' },
        ],
      },
      {
        id: 'motion',
        iconKey: 'motion',
        titleKey: 'grpMotion',
        keys: ['workingDots', 'mascot', 'geminiLoader', 'smoothCaret', 'homeRipple'],
      },
      {
        id: 'efficiency',
        iconKey: 'efficiency',
        titleKey: 'grpEfficiency',
        keys: ['compactChatLayout', 'stepTimelineStyle', 'fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu', 'compactEnhance', 'compactPill', 'compactPreset', 'smartRenameMenu'],
        subgroups: [
          { beforeKey: 'compactChatLayout', titleKey: 'subReadingClarity' },
          { beforeKey: 'fileLinkContextMenu', titleKey: 'subWorkflowTools' },
        ],
      },
      {
        id: 'translation',
        iconKey: 'translation',
        titleKey: 'grpTranslation',
        keys: ['language', 'translationDepth', 'pluginPageTranslate'],
      },
      {
        id: 'telemetry',
        iconKey: 'telemetry',
        titleKey: 'grpTelemetry',
        keys: ['usageStatsEnabled', 'inlineStats', 'footerLayout', 'cacheTtlHint', 'ringMode', 'quotaCycleMode', 'quotaRingStyle', 'nativeContextRing', 'ringOrder', 'turnBadges', 'turnBadgeHeatBar', 'turnBadgeHeatMode', 'hudTopBar', 'hudTopBarMode', 'hudTopBarQuota', 'hudTopBarQuotaLabel', 'hudBottomBar', 'hudRimProgress'],
      },
      {
        id: 'thought',
        iconKey: 'thought',
        titleKey: 'grpThought',
        keys: ['thoughtTranslate', 'thoughtAutoTranslate', 'thoughtAutoExpand'],
      },
      {
        id: 'labs',
        iconKey: 'labs',
        titleKey: 'grpLabs',
        keys: ['sidebarExtensionsSection'],
      },
      {
        id: 'fineTune',
        iconKey: 'basics',
        titleKey: 'grpFineTune',
        unlisted: true,
        keys: [
          'sidebarCompact',
          'sidebarPolish',
          'sidebarEmptyCollapse',
          'logoInk',
          'placeholderStyle',
          'effortAccent',
          'workedForSummary',
          'toolbarPluginPin',
          'conversationFork',
          'quotaAutoRetry',
          'windowUnreadBadge',
          'hudPolish',
        ],
        subgroups: [
          { beforeKey: 'sidebarCompact', titleKey: 'subFineTuneSurface' },
          { beforeKey: 'placeholderStyle', titleKey: 'subFineTuneComposer' },
          { beforeKey: 'workedForSummary', titleKey: 'subFineTuneWorkflow' },
          { beforeKey: 'hudPolish', titleKey: 'subFineTuneTelemetry' },
        ],
      },
    ];

    const HIDE_DESC_KEYS = new Set([
      'pinRightPane',
      'palette',
      'homeLayout',
      'sidebarCompact',
      'glassEffect',
      'sidebarGlassOpacity',
      'composerRestyle',
      'placeholderStyle',
      'sidebarRestyle',
      'sidebarEmptyCollapse',
      'logoInk',
      'effortSliderStyle',
      'effortAccent',
      'mascot',
      'smoothCaret',
      'compactChatLayout',
      'compactPreset',
      'language',
      'translationDepth',
      'footerLayout',
      'ringMode',
      'quotaCycleMode',
      'quotaRingStyle',
      'ringOrder',
      'hudTopBar',
      'hudBottomBar',
      'hudRimProgress',
      'thoughtAutoExpand',
    ]);

    const smartRenameState = {
      loaded: false,
      loading: false,
      loadFailed: false,
      autoMode: 'off',
      promptPreset: 'verb',
      customPrompt: '',
      presetPrompts: null,
      draftDirty: false,
      draftValue: null,
    };

    function clearSmartRenameDraft() {
      smartRenameState.draftDirty = false;
      smartRenameState.draftValue = null;
    }

    const ALL_SETTINGS_GROUP_IDS = ['basics', 'appearance', 'motion', 'efficiency', 'translation', 'telemetry', 'thought', 'notify', 'updates', 'labs'];
    const FINE_TUNE_GROUP_ID = 'fineTune';
    const SETTINGS_RAIL_DIVIDER_BEFORE = new Set(['telemetry']);
    const LEGACY_SETTINGS_GROUP_IDS = ['basics', 'translation', 'layout', 'advanced', 'telemetry', 'notify', 'updates'];
    const LEGACY_GROUP_MAP = { layout: 'appearance', advanced: 'efficiency' };
    const SETTINGS_GROUP_SET = new Set(ALL_SETTINGS_GROUP_IDS);
    const DEFAULT_OPEN_SETTINGS_GROUP = 'updates';
    let fineTuneOpen = false;
    let fineTuneReturnGroupId = '';

    const apiFetch = async (url, { body = '{}' } = {}) => {
      if (typeof window.sidecar?.fetch !== 'function') {
        throw new Error('Antigravity sidecar bridge is unavailable');
      }
      return window.sidecar.fetch(url, {
        method: 'POST', body, headers: { 'Content-Type': 'application/json' },
      });
    };

    const COLLAPSED_STORAGE_KEY = 'agCsStudioCollapsedGroups';
    const COLLAPSE_V2_MIGRATION_KEY = 'agCsStudioCollapseDefaultV2';
    const COLLAPSE_V3_ACCORDION_MIGRATION_KEY = 'agCsStudioCollapseAccordionV3';
    const ACTIVE_TAB_STORAGE_KEY = 'agCsStudioActiveTab';
    const I18N_SUNSET_SEEN_STORAGE_KEY = 'agCsStudioI18nSunsetNoticeSeenV1';

    let currentConfig = { language: 'zh-CN' };
    let lastStatus = null;
    let lastUpdateCheck = null;
    let upgradeState = {
      phase: 'ready',
      runningVersion: '',
      installedVersion: '',
      backendChanged: false,
      reinjectOk: null,
      reason: '',
      incompleteRollback: false,
      restartRequired: false,
      updating: false,
    };
    let toastTimer = null;

    function isRestartRequiredState() {
      return Boolean(upgradeState && (upgradeState.phase === 'restart_required' || upgradeState.restartRequired === true));
    }

    function isUpgradeUpdatingState() {
      return Boolean(upgradeState && (upgradeState.phase === 'updating' || upgradeState.updating === true));
    }

    function applyUpgradeStatePatch(nextState) {
      if (!nextState || typeof nextState !== 'object') return upgradeState;
      const alreadyRestart = isRestartRequiredState();
      const nextRestart = nextState.phase === 'restart_required' || nextState.restartRequired === true;
      // Once restart_required is active, ignore stale out-of-order ready/updating status payloads
      // so installedVersion, reason, and incompleteRollback are never clobbered.
      if (alreadyRestart && !nextRestart) {
        return upgradeState;
      }
      const phase = alreadyRestart || nextRestart
        ? 'restart_required'
        : nextState.phase === 'updating' || nextState.updating === true
        ? 'updating'
        : 'ready';
      upgradeState = {
        ...upgradeState,
        ...nextState,
        installedVersion: nextState.installedVersion || upgradeState.installedVersion,
        reason: nextState.reason || upgradeState.reason,
        phase,
        restartRequired: phase === 'restart_required',
        updating: phase === 'updating',
        incompleteRollback: Boolean(upgradeState.incompleteRollback || nextState.incompleteRollback),
      };
      return upgradeState;
    }

    let activeTab = loadActiveTab();
    const collapsedGroups = loadCollapsedGroups();
    const expandedClusters = new Set();

    let notifyLoaded = false;
    let notifyDirty = false;
    let notifyConfig = {
      enabled: false,
      channel: 'serverchan',
      minDurationSec: 180,
      cooldownSec: 20,
      onlyFullyIdle: true,
      suppressChildNotifications: true,
      notifyOnError: true,
      skipUserCanceled: true,
      includeSummary: true,
      channels: {
        serverchan: { sendKey: '', apiUrl: '', fullMarkdown: true },
        bark: { serverUrl: 'https://api.day.app', deviceKey: '', group: 'Claude Studio', sound: '' },
        ntfy: { serverUrl: 'https://ntfy.sh', topic: '', token: '' },
        feishu: { webhookUrl: '' },
        dingtalk: { webhookUrl: '' },
        wecom: { webhookUrl: '' },
        telegram: { botToken: '', chatId: '', apiBase: 'https://api.telegram.org' },
        webhook: { webhookUrl: '', authHeader: '' },
      },
    };
    let savedNotifyConfig = cloneObj(notifyConfig);
    let notifySavedFields = {};
    let notifyLoading = false;
    let notifySaving = false;
    let notifyWriteVersion = 0;
    const revealedCredFields = new Set();

    function notifyPatch() {
      const delta = (current, saved) => Object.fromEntries(Object.entries(current)
        .filter(([key, value]) => value !== saved?.[key]));
      const { channels, ...settings } = notifyConfig;
      const patch = delta(settings, savedNotifyConfig);
      for (const [channel, fields] of Object.entries(channels)) {
        const edits = delta(fields, savedNotifyConfig.channels[channel]);
        if (Object.keys(edits).length) (patch.channels ||= {})[channel] = edits;
      }
      return patch;
    }

    function acceptNotifyConfig(data) {
      savedNotifyConfig = cloneObj(data.config);
      notifyConfig = cloneObj(data.config);
      notifySavedFields = data.savedFields || {};
      revealedCredFields.clear();
      notifyLoaded = true;
      notifyDirty = false;
      renderNotifySection({ rebuildCreds: true });
    }

    function cloneObj(o) {
      return JSON.parse(JSON.stringify(o));
    }

