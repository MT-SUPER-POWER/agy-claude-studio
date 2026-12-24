    function buildDepthControl(options, current, label) {
      const control = document.createElement('div');
      control.className = 'seg-control depth-control';
      control.setAttribute('role', 'group');
      control.setAttribute('aria-label', label);
      for (const [value, text] of options) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.className = 'seg-btn' + (value === current ? ' is-active' : '');
        button.setAttribute('aria-pressed', String(value === current));
        button.addEventListener('click', () => {
          if (value !== current) void saveOne('translationDepth', value);
        });
        control.appendChild(button);
      }
      return control;
    }

    function getAiTrModelNote(modelId, lang = currentConfig.language || 'zh-CN') {
      const table = {
        'gemma-4-26b-a4b-it': {
          'zh-CN': '约1.4万次/天 · 极速均衡',
          'zh-TW': '約1.4萬次/天 · 極速均衡',
          yue: '約1.4萬次/天 · 極速均衡',
          en: '~14.4K/day · Fast & Balanced',
          ja: '約1.4万回/日 · 高速バランス',
        },
        'gemma-4-31b-it': {
          'zh-CN': '约1.4万次/天 · 精翻高质',
          'zh-TW': '約1.4萬次/天 · 精翻高質',
          yue: '約1.4萬次/天 · 精翻高質',
          en: '~14.4K/day · High Quality',
          ja: '約1.4万回/日 · 高精度',
        },
        'gemini-3.5-flash-lite': {
          'zh-CN': '约500次/天 · 长文稳健',
          'zh-TW': '約500次/天 · 長文穩健',
          yue: '約500次/天 · 長文穩健',
          en: '~500/day · Long-Text Solid',
          ja: '約500回/日 · 長文安定',
        },
        'gemini-3.1-flash-lite': {
          'zh-CN': '约500次/天 · 轻量备选',
          'zh-TW': '約500次/天 · 輕量備選',
          yue: '約500次/天 · 輕量備選',
          en: '~500/day · Lightweight',
          ja: '約500回/日 · 軽量予備',
        },
      };
      const entry = table[String(modelId || '').trim()];
      if (!entry) return '';
      return entry[lang] || entry['zh-CN'] || '';
    }

    const OPENAI_REASONING_EFFORT_VALUES = ['', 'none', 'minimal', 'low', 'medium', 'high'];
    const AI_TR_DEFAULT_LONG_THRESHOLD = 1500;

    function formatAiTrCount(n) {
      const num = Math.max(0, Math.trunc(Number(n) || AI_TR_DEFAULT_LONG_THRESHOLD));
      try {
        return num.toLocaleString('en-US');
      } catch {
        return String(num);
      }
    }

    const aiTrState = {
      loaded: false,
      readFailed: false,
      loading: false,
      open: false,
      saving: false,
      testing: false,
      dirty: false,
      savedConfig: null,
      apiKeyInput: '',
      longThoughtThresholdChars: AI_TR_DEFAULT_LONG_THRESHOLD,
      openaiModels: [],
      openaiModelsUrl: '',
      openaiModelsOpen: false,
      openaiModelsTarget: '',
      openaiModelsNoteTarget: 'short',
      openaiModelsFilter: '',
      fetchingModels: false,
      fetchModelsSeq: 0,
      openaiModelsStatus: '',
      openaiModelsError: '',
      openaiModelsTruncated: false,
      config: {
        hasKey: false,
        keyMasked: '',
        hasEnvKey: false,
        model: 'gemma-4-26b-a4b-it',
        fallbackModel: 'gemma-4-31b-it',
        longTextModel: 'gemini-3.5-flash-lite',
        customPrompt: '',
        provider: 'ai-studio',
        openaiBaseUrl: '',
        openaiModel: '',
        openaiLongTextModel: '',
        openaiReasoningEffort: '',
      },
      models: AI_TR_DEFAULT_MODELS.slice(),
      testResult: null,
    };

    function resetOpenaiModelsState() {
      aiTrState.openaiModels = [];
      aiTrState.openaiModelsUrl = '';
      aiTrState.openaiModelsOpen = false;
      aiTrState.openaiModelsTarget = '';
      aiTrState.openaiModelsNoteTarget = 'short';
      aiTrState.openaiModelsFilter = '';
      aiTrState.fetchingModels = false;
      aiTrState.fetchModelsSeq += 1;
      aiTrState.openaiModelsStatus = '';
      aiTrState.openaiModelsError = '';
      aiTrState.openaiModelsTruncated = false;
    }

    function getAiTrCopy(lang = currentConfig.language || 'zh-CN') {
      if (lang === 'en') {
        return {
          title: 'Translation provider',
          customSub: 'Use the model name from your service. A key is only needed if the service requires one.',
          customProvider: 'OpenAI-compatible',
          endpoint: 'Base URL or endpoint',
          customModel: 'Model name',
          customLongModel: 'Long-text model',
          customLongModelPlaceholder: 'Leave blank to reuse default model',
          customLongModelNote: (n) => `Used automatically for thoughts ≥ ${formatAiTrCount(n)} chars; leave blank to reuse the model above.`,
          noKey: 'No key',
          invalidEndpoint: 'Use an HTTPS URL, or HTTP on a local address, without credentials, a query or a fragment.',
          invalidModel: 'Enter the model name from your service (up to 256 characters).',
          invalidReasoningEffort: 'Choose one of the listed reasoning effort options.',
          fetchModels: 'Fetch',
          fetchingModels: 'Fetching…',
          refreshModels: 'Refresh models',
          chooseModels: (n) => `Models (${n})`,
          hideModels: 'Hide',
          modelsFilterPlaceholder: 'Filter models…',
          modelsEmpty: 'No models returned by this endpoint; you can still type a model name manually.',
          modelsNoMatch: 'No matching models',
          modelsTruncated: (n) => `Showing first ${n} models; filter or enter any name manually.`,
          modelsFetchErr: (msg) => `Could not fetch models (${msg}). You can still enter a model name manually.`,
          modelsNeedUrl: 'Enter a base URL or endpoint first.',
          modelsErrTimeout: 'timed out',
          modelsErrNetwork: 'network error',
          modelsErrInvalidResponse: 'invalid response',
          errFetchUnavailable: 'Network requests are unavailable in this runtime.',
          errInvalidTranslateConfig: 'Translation settings are incomplete. Check the endpoint URL and model name.',
          errEmptyResponse: 'The model returned an empty translation. Check the model name or reasoning effort.',
          errResponseTooLarge: 'response too large',
          errAuth: 'API key is invalid or unauthorized (401/403).',
          errRateLimit: 'Rate limit reached (429). Please try again shortly.',
          errUpstream5xx: (code) => `Upstream service temporarily unavailable (HTTP ${code}).`,
          errCancelled: 'Request cancelled.',
          fallbackLabel: 'Fallback: ',
          fallbackReasoningNoneToMinimal: 'Endpoint does not support none; fell back to minimal',
          fallbackReasoningOmitted: 'Endpoint does not support this reasoning level; fell back to default',
          reasoningEffortLabel: 'Reasoning effort',
          reasoningEffortHint: 'Optional',
          reasoningEffortOptions: [
            ['', 'Default (omit)'],
            ['none', 'None (none)'],
            ['minimal', 'Minimal (minimal)'],
            ['low', 'Low (low)'],
            ['medium', 'Medium (medium)'],
            ['high', 'High (high)'],
          ],
          reasoningEffortNote: 'Make sure your endpoint and model support this reasoning level; otherwise translation falls back to default automatically.',
          reasoningEffortToast: (level) => `Reasoning effort set to ${level} — please confirm your endpoint supports it`,
          sub: 'Optional key for higher-quality translation; uses Google Translate when unset',
          pillKey: 'Key Saved',
          pillEnv: 'Env Key',
          pillFallback: 'Google Translate',
          keyLabel: 'API Key',
          keyHint: 'Local only',
          keyPlaceholderSaved: 'Enter new key to replace',
          primaryModel: 'Primary Model',
          fallbackModel: 'Fallback Model',
          fallbackNone: 'None (Google Translate)',
          longTextModel: 'Long-Text Model',
          longTextHint: (n) => `Used automatically for thoughts ≥ ${formatAiTrCount(n)} chars`,
          chainLabel: 'Fallback: ',
          chainShortLabel: 'Short: ',
          chainLongLabel: (n) => `Long (≥${formatAiTrCount(n)} chars): `,
          chainGoogle: 'Google Translate',
          customPromptLabel: 'Style Prompt',
          customPromptHint: 'Optional',
          customPromptPlaceholder: 'e.g. Concise dev tone; keep library names in English',
          presetsLabel: 'Presets:',
          presets: [
            ['Frontend / UI', 'Use concise frontend and UI engineering phrasing; keep DOM, CSS, SVG, component names, and code identifiers intact; render visual hierarchy, spacing, motion, and interaction details naturally.'],
            ['Academic', 'Formal academic style; preserve standard domain terminology and equations accurately.'],
            ['Casual', 'Plain, conversational phrasing; avoid stiff literal translation.'],
          ],
          btnTest: 'Test',
          btnTesting: 'Testing...',
          btnSave: 'Save',
          btnSaving: 'Saving...',
          btnClearKey: 'Clear Key',
          savedToast: 'Translation settings saved',
          clearedToast: 'API key cleared',
          saveErr: (msg) => `Save failed: ${msg}`,
          testErr: (msg) => `Test failed: ${msg}`,
          samplePrefix: 'Sample: ',
          outputPrefix: 'Output: ',
        };
      }
      if (lang === 'ja') {
        return {
          title: '翻訳サービス',
          customSub: 'サービス側のモデル名を入力します。認証が不要なら API キーは空欄で使えます。',
          customProvider: 'OpenAI 互換',
          endpoint: 'ベース URL またはエンドポイント',
          customModel: 'モデル名',
          customLongModel: '長文モデル',
          customLongModelPlaceholder: '空欄時は上のモデルを使用',
          customLongModelNote: (n) => `${formatAiTrCount(n)} 文字以上の思考サマリーで自動使用。空欄時は上のモデルを使用します。`,
          noKey: 'キーなし',
          invalidEndpoint: 'HTTPS またはローカルの HTTP URL を入力してください。認証情報、クエリ、フラグメントは使えません。',
          invalidModel: 'サービス側のモデル名を 256 文字以内で入力してください。',
          invalidReasoningEffort: '思考の深さの指定が無効です。一覧から選び直してください。',
          fetchModels: '一覧取得',
          fetchingModels: '取得中…',
          refreshModels: 'モデル一覧を再取得',
          chooseModels: (n) => `選択 (${n})`,
          hideModels: '閉じる',
          modelsFilterPlaceholder: 'モデルを絞り込む…',
          modelsEmpty: '利用可能なモデルが返されませんでした。モデル名は直接入力できます。',
          modelsNoMatch: '一致するモデルがありません',
          modelsTruncated: (n) => `先頭 ${n} 件を表示中。絞り込みまたは直接入力できます。`,
          modelsFetchErr: (msg) => `一覧を取得できませんでした（${msg}）。モデル名は手動入力できます。`,
          modelsNeedUrl: '先にベース URL またはエンドポイントを入力してください。',
          modelsErrTimeout: 'タイムアウト',
          modelsErrNetwork: 'ネットワークエラー',
          modelsErrInvalidResponse: '応答形式が不正',
          errFetchUnavailable: '現在の実行環境ではネットワーク通信を利用できません。',
          errInvalidTranslateConfig: '翻訳設定が不完全です。エンドポイント URL とモデル名をご確認ください。',
          errEmptyResponse: 'モデルから有効な訳文が返されませんでした。モデル名や思考の深さをご確認ください。',
          errResponseTooLarge: '応答サイズが大きすぎます',
          errAuth: 'API キーが無効または権限不足です (401/403)。',
          errRateLimit: 'レート制限に達しました (429)。少し待ってから再試行してください。',
          errUpstream5xx: (code) => `翻訳サービスが一時的に利用できません (HTTP ${code})。`,
          errCancelled: 'リクエストがキャンセルされました。',
          fallbackLabel: 'フォールバック：',
          fallbackReasoningNoneToMinimal: 'オフ非対応のため最小（minimal）へ自動フォールバックしました',
          fallbackReasoningOmitted: '選択した思考の深さに非対応のため既定送信へ自動フォールバックしました',
          reasoningEffortLabel: '思考の深さ',
          reasoningEffortHint: '任意',
          reasoningEffortOptions: [
            ['', '既定（送信しない）'],
            ['none', 'オフ（none）'],
            ['minimal', '最小（minimal）'],
            ['low', '低（low）'],
            ['medium', '中（medium）'],
            ['high', '高（high）'],
          ],
          reasoningEffortNote: '現在のエンドポイントとモデルがこの推論レベルに対応しているかご確認ください。非対応の場合は既定送信に自動フォールバックします。',
          reasoningEffortToast: (level) => `思考の深さを ${level} に設定しました。対応状況をご確認ください`,
          sub: '未設定時は Google 翻訳を自動で使用します',
          pillKey: 'Key 設定済',
          pillEnv: '環境変数',
          pillFallback: 'Google 翻訳',
          keyLabel: 'API Key',
          keyHint: 'ローカル保存',
          keyPlaceholderSaved: '新しい Key を入力して更新',
          primaryModel: '主力モデル',
          fallbackModel: '代替モデル',
          fallbackNone: 'なし（Google 翻訳へ）',
          longTextModel: '長文モデル',
          longTextHint: (n) => `${formatAiTrCount(n)} 文字以上の思考サマリーで自動使用`,
          chainLabel: 'フォールバック：',
          chainShortLabel: '通常：',
          chainLongLabel: (n) => `長文 (${formatAiTrCount(n)}文字以上)：`,
          chainGoogle: 'Google 翻訳',
          customPromptLabel: '翻訳スタイル',
          customPromptHint: '任意',
          customPromptPlaceholder: '例：簡潔な開発者向け表現、専門用語は英語のまま',
          presetsLabel: '例：',
          presets: [
            ['フロント・UI', '簡潔で自然なフロントエンド・UI開発向け表現にし、DOM・CSS・SVG・コンポーネント名やコード識別子は英語のまま残し、視覚階層・余白・インタラクションの手触りを自然に訳す。'],
            ['学術・論文', '正確で落ち着いた学術調で訳し、専門用語の訳語を統一する。'],
            ['やさしい口調', '硬い直訳を避け、わかりやすく自然な話し言葉寄りで訳す。'],
          ],
          btnTest: '接続テスト',
          btnTesting: 'テスト中...',
          btnSave: '保存',
          btnSaving: '保存中...',
          btnClearKey: 'Key 削除',
          savedToast: '翻訳設定を保存しました',
          clearedToast: 'API Key を削除しました',
          saveErr: (msg) => `保存失敗: ${msg}`,
          testErr: (msg) => `テスト失敗: ${msg}`,
          samplePrefix: '原文: ',
          outputPrefix: '訳文: ',
        };
      }
      if (lang === 'zh-TW') {
        return {
          title: '翻譯服務',
          customSub: '請填寫服務提供的模型名稱。若服務不需驗證，API Key 可留空。',
          customProvider: 'OpenAI 相容',
          endpoint: '基礎網址或端點',
          customModel: '模型名稱',
          customLongModel: '長文模型',
          customLongModelPlaceholder: '留空則沿用上方模型',
          customLongModelNote: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字時自動使用；留空則沿用上方模型。`,
          noKey: '無 Key',
          invalidEndpoint: '請填寫 HTTPS 或本機／區網 HTTP 網址，不含登入資訊、查詢參數或片段。',
          invalidModel: '請填寫服務提供的模型名稱，最多 256 個字元。',
          invalidReasoningEffort: '思考強度選項無效，請重新選擇。',
          fetchModels: '取得列表',
          fetchingModels: '取得中…',
          refreshModels: '重新整理模型列表',
          chooseModels: (n) => `選擇 (${n})`,
          hideModels: '收起',
          modelsFilterPlaceholder: '篩選模型…',
          modelsEmpty: '介面未回傳可用模型，可直接手動輸入模型名稱。',
          modelsNoMatch: '沒有相符的模型',
          modelsTruncated: (n) => `僅顯示前 ${n} 項，可輸入關鍵字篩選或直接填寫。`,
          modelsFetchErr: (msg) => `取得失敗（${msg}），仍可手動輸入模型名稱。`,
          modelsNeedUrl: '請先填寫基礎網址或端點。',
          modelsErrTimeout: '請求逾時',
          modelsErrNetwork: '網路無法連線',
          modelsErrInvalidResponse: '回應格式異常',
          errFetchUnavailable: '目前執行環境暫不支援發起網路請求。',
          errInvalidTranslateConfig: '翻譯服務設定不完整，請檢查介面網址與模型名稱。',
          errEmptyResponse: '模型未回傳有效譯文，請檢查模型名稱或思考強度設定。',
          errResponseTooLarge: '回應內容過大',
          errAuth: 'API Key 無效或無存取權限 (401/403)。',
          errRateLimit: '請求過於頻繁 (429)，請稍後再試。',
          errUpstream5xx: (code) => `上游模型服務暫時不可用 (HTTP ${code})。`,
          errCancelled: '請求已取消。',
          fallbackLabel: '回退：',
          fallbackReasoningNoneToMinimal: '介面不支援關閉思考，已自動回退為極低（minimal）',
          fallbackReasoningOmitted: '介面不支援所選思考強度，已自動回退為預設傳送',
          reasoningEffortLabel: '思考強度',
          reasoningEffortHint: '可選',
          reasoningEffortOptions: [
            ['', '預設（不傳）'],
            ['none', '關閉（none）'],
            ['minimal', '極低（minimal）'],
            ['low', '低（low）'],
            ['medium', '中（medium）'],
            ['high', '高（high）'],
          ],
          reasoningEffortNote: '請確認目前介面與模型支援此推理等級；若不支援，翻譯時會自動回退為預設傳送。',
          reasoningEffortToast: (level) => `已選思考強度 ${level}，請確認目前介面與模型支援此推理等級`,
          sub: '未配置時自動使用 Google 翻譯',
          pillKey: '已配置 Key',
          pillEnv: '環境變數',
          pillFallback: 'Google 翻譯',
          keyLabel: 'API Key',
          keyHint: '僅存本機',
          keyPlaceholderSaved: '輸入新 Key 以替換',
          primaryModel: '主力模型',
          fallbackModel: '備選模型',
          fallbackNone: '不設 AI 備選',
          longTextModel: '長文模型',
          longTextHint: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字時自動使用`,
          chainLabel: '回退順序：',
          chainShortLabel: '常規：',
          chainLongLabel: (n) => `長文 (≥${formatAiTrCount(n)}字)：`,
          chainGoogle: 'Google 翻譯',
          customPromptLabel: '風格提示',
          customPromptHint: '可選',
          customPromptPlaceholder: '例：簡潔研發口語，保留常見英文技術詞',
          presetsLabel: '示例：',
          presets: [
            ['前端 / UI', '採用簡潔自然的前端與 UI 開發中文表達；DOM、CSS、SVG、元件名、程式碼識別符與常見技術術語保留英文；將視覺層級、留白、互動動效與排版手感譯得貼切地道，避免生硬直譯。'],
            ['學術科研', '保持嚴謹準確的學術論文風格，專有名詞首次出現可附英文原詞。'],
            ['輕鬆口語', '用直白好懂的日常口語意譯，避免書面腔和生硬直譯。'],
          ],
          btnTest: '測試連接',
          btnTesting: '測試中...',
          btnSave: '儲存',
          btnSaving: '儲存中...',
          btnClearKey: '清除 Key',
          savedToast: '翻譯設定已儲存',
          clearedToast: '已清除 API Key',
          saveErr: (msg) => `儲存失敗：${msg}`,
          testErr: (msg) => `測試失敗：${msg}`,
          samplePrefix: '範例：',
          outputPrefix: '譯文：',
        };
      }
      if (lang === 'yue') {
        return {
          title: '翻譯服務',
          customSub: '請填寫服務提供嘅模型名稱。如果服務唔使驗證，API Key 可以留空。',
          customProvider: 'OpenAI 相容',
          endpoint: '基礎網址或端點',
          customModel: '模型名稱',
          customLongModel: '長文模型',
          customLongModelPlaceholder: '留空就沿用上面嘅模型',
          customLongModelNote: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字時自動用呢個模型；留空就沿用上面嘅模型。`,
          noKey: '無 Key',
          invalidEndpoint: '請填寫 HTTPS 或本機／區網 HTTP 網址，不含登入資訊、查詢參數或片段。',
          invalidModel: '請填寫服務提供嘅模型名稱，最多 256 個字元。',
          invalidReasoningEffort: '思考強度選項無效，請重新揀過。',
          fetchModels: '獲取列表',
          fetchingModels: '獲取緊…',
          refreshModels: '重新整理模型列表',
          chooseModels: (n) => `選擇 (${n})`,
          hideModels: '收起',
          modelsFilterPlaceholder: '篩選模型…',
          modelsEmpty: '介面未返回可用模型，可以直接手動輸入模型名稱。',
          modelsNoMatch: '搵唔到相符嘅模型',
          modelsTruncated: (n) => `只顯示前 ${n} 項，可以輸入關鍵字篩選或者直接填寫。`,
          modelsFetchErr: (msg) => `獲取失敗（${msg}），仍然可以手動輸入模型名稱。`,
          modelsNeedUrl: '請先填寫基礎網址或端點。',
          modelsErrTimeout: '請求超時',
          modelsErrNetwork: '網絡無法連線',
          modelsErrInvalidResponse: '回應格式異常',
          errFetchUnavailable: '目前執行環境暫時唔支援發起網絡請求。',
          errInvalidTranslateConfig: '翻譯服務設定唔完整，請檢查介面網址同模型名稱。',
          errEmptyResponse: '模型未返回有效譯文，請檢查模型名稱或者思考強度設定。',
          errResponseTooLarge: '回應內容過大',
          errAuth: 'API Key 無效或者冇權限 (401/403)。',
          errRateLimit: '請求太頻密 (429)，請遲啲再試。',
          errUpstream5xx: (code) => `上游模型服務暫時唔可用 (HTTP ${code})。`,
          errCancelled: '請求已取消。',
          fallbackLabel: '回退：',
          fallbackReasoningNoneToMinimal: '介面唔支援關閉思考，已自動回退做極低（minimal）',
          fallbackReasoningOmitted: '介面唔支援所揀思考強度，已自動回退做預設發送',
          reasoningEffortLabel: '思考強度',
          reasoningEffortHint: '可選',
          reasoningEffortOptions: [
            ['', '預設（唔傳）'],
            ['none', '關閉（none）'],
            ['minimal', '極低（minimal）'],
            ['low', '低（low）'],
            ['medium', '中（medium）'],
            ['high', '高（high）'],
          ],
          reasoningEffortNote: '請確認目前介面同模型支援呢個推理等級；如果唔支援，翻譯時會自動回退做預設發送。',
          reasoningEffortToast: (level) => `已揀思考強度 ${level}，請確認目前介面同模型支援呢個推理等級`,
          sub: '未配置時自動使用 Google 翻譯',
          pillKey: '已配置 Key',
          pillEnv: '環境變數',
          pillFallback: 'Google 翻譯',
          keyLabel: 'API Key',
          keyHint: '僅存本機',
          keyPlaceholderSaved: '輸入新 Key 以替換',
          primaryModel: '主力模型',
          fallbackModel: '備選模型',
          fallbackNone: '不設 AI 備選',
          longTextModel: '長文模型',
          longTextHint: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字時自動使用`,
          chainLabel: '回退順序：',
          chainShortLabel: '常規：',
          chainLongLabel: (n) => `長文 (≥${formatAiTrCount(n)}字)：`,
          chainGoogle: 'Google 翻譯',
          customPromptLabel: '風格提示',
          customPromptHint: '可選',
          customPromptPlaceholder: '例：簡潔研發口語，保留常見英文技術詞',
          presetsLabel: '示例：',
          presets: [
            ['前端 / UI', '採用簡潔自然的前端與 UI 開發中文表達；DOM、CSS、SVG、元件名、程式碼識別符與常見技術術語保留英文；將視覺層級、留白、互動動效與排版手感譯得貼切地道，避免生硬直譯。'],
            ['學術科研', '保持嚴謹準確的學術論文風格，專有名詞首次出現可附英文原詞。'],
            ['輕鬆口語', '用直白好懂的日常口語意譯，避免書面腔和生硬直譯。'],
          ],
          btnTest: '測試連接',
          btnTesting: '測試中...',
          btnSave: '儲存',
          btnSaving: '儲存中...',
          btnClearKey: '清除 Key',
          savedToast: '翻譯設定已儲存',
          clearedToast: '已清除 API Key',
          saveErr: (msg) => `儲存失敗：${msg}`,
          testErr: (msg) => `測試失敗：${msg}`,
          samplePrefix: '範例：',
          outputPrefix: '譯文：',
        };
      }
      return {
        title: '翻译服务',
        customSub: '填写服务提供的模型名称。如果服务不需要认证，API Key 可留空。',
        customProvider: 'OpenAI 兼容',
        endpoint: '基础 URL 或端点',
        customModel: '模型名称',
        customLongModel: '长文模型',
        customLongModelPlaceholder: '留空则沿用上方模型',
        customLongModelNote: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字时自动使用；留空则沿用上方模型。`,
        noKey: '无 Key',
        invalidEndpoint: '请输入 HTTPS 或本机／局域网 HTTP 地址，不含登录信息、查询参数或片段。',
        invalidModel: '请输入服务提供的模型名称，最多 256 个字符。',
        invalidReasoningEffort: '思考强度选项无效，请重新选择。',
        fetchModels: '获取列表',
        fetchingModels: '获取中…',
        refreshModels: '刷新模型列表',
        chooseModels: (n) => `选择 (${n})`,
        hideModels: '收起',
        modelsFilterPlaceholder: '筛选模型…',
        modelsEmpty: '接口未返回可用模型，可直接手动输入模型名称。',
        modelsNoMatch: '没有匹配的模型',
        modelsTruncated: (n) => `仅显示前 ${n} 项，可输入关键词筛选或直接填写。`,
        modelsFetchErr: (msg) => `获取失败（${msg}），仍可手动输入模型名称。`,
        modelsNeedUrl: '请先填写基础 URL 或端点。',
        modelsErrTimeout: '请求超时',
        modelsErrNetwork: '网络不可达',
        modelsErrInvalidResponse: '响应格式异常',
        errFetchUnavailable: '当前运行环境暂不支持发起网络请求。',
        errInvalidTranslateConfig: '翻译服务配置不完整，请检查接口地址与模型名称。',
        errEmptyResponse: '模型未返回有效译文，请检查模型名称或思考强度设置。',
        errResponseTooLarge: '响应内容过大',
        errAuth: 'API Key 无效或无访问权限 (401/403)。',
        errRateLimit: '请求过于频繁 (429)，请稍后再试。',
        errUpstream5xx: (code) => `上游模型服务暂时不可用 (HTTP ${code})。`,
        errCancelled: '请求已取消。',
        fallbackLabel: '回退：',
        fallbackReasoningNoneToMinimal: '接口不支持关闭思考，已自动回退为极低（minimal）',
        fallbackReasoningOmitted: '接口不支持所选思考强度，已自动回退为默认发送',
        reasoningEffortLabel: '思考强度',
        reasoningEffortHint: '可选',
        reasoningEffortOptions: [
          ['', '默认（不传）'],
          ['none', '关闭（none）'],
          ['minimal', '极低（minimal）'],
          ['low', '低（low）'],
          ['medium', '中（medium）'],
          ['high', '高（high）'],
        ],
        reasoningEffortNote: '请确认当前接口与模型支持该推理等级；若不支持，翻译时会自动回退为默认发送。',
        reasoningEffortToast: (level) => `已选思考强度 ${level}，请确认当前接口与模型支持此推理等级`,
        sub: '未配置时自动使用 Google 翻译',
        pillKey: '已配置 Key',
        pillEnv: '环境变量',
        pillFallback: 'Google 翻译',
        keyLabel: 'API Key',
        keyHint: '仅存本机',
        keyPlaceholderSaved: '输入新 Key 以替换',
        primaryModel: '主力模型',
        fallbackModel: '备选模型',
        fallbackNone: '不设 AI 备选',
        longTextModel: '长文模型',
        longTextHint: (n) => `思考摘要 ≥ ${formatAiTrCount(n)} 字时自动使用`,
        chainLabel: '回退顺序：',
        chainShortLabel: '常规：',
        chainLongLabel: (n) => `长文 (≥${formatAiTrCount(n)}字)：`,
        chainGoogle: 'Google 翻译',
        customPromptLabel: '风格提示',
        customPromptHint: '可选',
        customPromptPlaceholder: '例：简洁研发口语，保留常见英文技术词',
        presetsLabel: '示例：',
        presets: [
          ['前端 / UI', '采用简洁自然的前端与 UI 开发中文表达；DOM、CSS、SVG、组件名、代码标识符与常见技术术语保留英文；将视觉层级、留白、交互动效与排版手感译得贴切地道，避免生硬直译。'],
          ['学术科研', '保持严谨准确的学术论文风格，专业术语译法统一，必要时保留英文原词。'],
          ['轻松口语', '用直白好懂的日常口语意译，避免生硬的翻译腔和冗余表述。'],
        ],
        btnTest: '测试连接',
        btnTesting: '测试中...',
        btnSave: '保存',
        btnSaving: '保存中...',
        btnClearKey: '清除 Key',
        savedToast: '翻译设置已保存',
        clearedToast: '已清除 API Key',
        saveErr: (msg) => `保存失败：${msg}`,
        testErr: (msg) => `测试失败：${msg}`,
        samplePrefix: '示例：',
        outputPrefix: '译文：',
      };
    }

    function normalizeAiTrModels(rawModels) {
      const seen = new Set();
      const out = [];
      const addItem = (item) => {
        const id = typeof item === 'string' ? item : String(item?.id || '').trim();
        if (!id || seen.has(id)) return;
        seen.add(id);
        const label = typeof item === 'object' && item?.label ? String(item.label) : id;
        out.push({ id, label });
      };
      if (Array.isArray(rawModels)) rawModels.forEach(addItem);
      AI_TR_DEFAULT_MODELS.forEach(addItem);
      return out;
    }

    function buildAiTranslateClearKeyRow() {
      const copy = getAiTrCopy();
      const keyRow = document.createElement('div');
      keyRow.className = 'row is-attached-sub';
      keyRow.setAttribute('data-row-key', 'aiTranslateClearKey');
      const keyLbl = document.createElement('div');
      keyLbl.className = 'row-label';
      const keyName = document.createElement('div');
      keyName.className = 'row-name';
      keyName.textContent = copy.keyLabel;
      const keyDesc = document.createElement('div');
      keyDesc.className = 'row-desc';
      keyDesc.textContent = (aiTrState.savedConfig || aiTrState.config).keyMasked || copy.pillKey;
      keyLbl.append(keyName, keyDesc);
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ai-tr-btn danger';
      clearBtn.disabled = aiTrState.saving || aiTrState.testing;
      clearBtn.textContent = copy.btnClearKey;
      clearBtn.addEventListener('click', () => void saveAiTranslateConfig({ clearKey: true, provider: (aiTrState.savedConfig || aiTrState.config).provider }));
      keyRow.append(keyLbl, clearBtn);
      return keyRow;
    }

    function hasClearableAiTrKey() {
      const saved = aiTrState.savedConfig || aiTrState.config;
      return Boolean(saved?.hasKey && !saved?.hasEnvKey);
    }

    function refreshAiTranslateCardInPlace() {
      const existing = document.querySelector('#sections .ai-tr-card');
      if (existing && existing.parentElement) {
        const nextCard = buildAiTranslateCard();
        existing.parentElement.replaceChild(nextCard, existing);
        return;
      }
      const thoughtBody = document.querySelector('#sections .section[data-group-id="thought"] .section-body');
      if (!thoughtBody) return;
      const existingClearRow = thoughtBody.querySelector('[data-row-key="aiTranslateClearKey"]');
      if (currentConfig?.thoughtTranslate === false && hasClearableAiTrKey()) {
        const nextRow = buildAiTranslateClearKeyRow();
        if (existingClearRow && existingClearRow.parentElement) {
          existingClearRow.parentElement.replaceChild(nextRow, existingClearRow);
        } else {
          thoughtBody.appendChild(nextRow);
        }
      } else if (existingClearRow && existingClearRow.parentElement) {
        existingClearRow.parentElement.removeChild(existingClearRow);
      }
    }

    async function loadAiTranslateConfig({ silent = true } = {}) {
      if (aiTrState.loading) return;
      aiTrState.loading = true;
      refreshAiTranslateCardInPlace();
      try {
        const res = await apiFetch('/api/ai-translate/read', { body: '{}' });
        const data = await res.json();
        if (res.ok === false || data?.ok !== true || !['ai-studio', 'openai-compatible'].includes(data.config?.provider)) {
          throw new Error('read_failed');
        }
        const prevModelsUrl = aiTrState.openaiModelsUrl;
        aiTrState.savedConfig = data.config;
        aiTrState.config = { ...aiTrState.config, ...data.config };
        if (!OPENAI_REASONING_EFFORT_VALUES.includes(aiTrState.config.openaiReasoningEffort)) {
          aiTrState.config.openaiReasoningEffort = '';
        }
        if (prevModelsUrl && prevModelsUrl !== String(aiTrState.config.openaiBaseUrl || '').trim()) {
          resetOpenaiModelsState();
        }
        if (Array.isArray(data?.models) && data.models.length) {
          aiTrState.models = normalizeAiTrModels(data.models);
        }
        if (Number.isInteger(data?.longThoughtThresholdChars) && data.longThoughtThresholdChars > 0) {
          aiTrState.longThoughtThresholdChars = data.longThoughtThresholdChars;
        }
        aiTrState.loaded = true;
        aiTrState.readFailed = false;
      } catch (err) {
        aiTrState.loaded = false;
        aiTrState.readFailed = true;
        if (!silent) showToast(getAiTrCopy().saveErr(err.message));
      } finally {
        aiTrState.loading = false;
        refreshAiTranslateCardInPlace();
      }
    }

    // Send only the selected provider’s fields. A missing key preserves the stored
    // credential for that endpoint; only Clear Key deliberately removes one.
    function buildAiTrPayload() {
      const cfg = aiTrState.config;
      const key = aiTrState.apiKeyInput.trim();
      const payload = { provider: cfg.provider, customPrompt: cfg.customPrompt };
      if (cfg.provider === 'openai-compatible') {
        payload.openaiBaseUrl = cfg.openaiBaseUrl.trim();
        payload.openaiModel = cfg.openaiModel.trim();
        payload.openaiLongTextModel = String(cfg.openaiLongTextModel || '').trim();
        payload.openaiReasoningEffort = OPENAI_REASONING_EFFORT_VALUES.includes(cfg.openaiReasoningEffort)
          ? cfg.openaiReasoningEffort
          : '';
        if (key) payload.openaiApiKey = key;
      } else {
        payload.model = cfg.model;
        payload.fallbackModel = cfg.fallbackModel;
        payload.longTextModel = cfg.longTextModel;
        if (key) payload.apiKey = key;
      }
      return payload;
    }

    function aiTrErrorText(code, copy) {
      const c = String(code || '').trim();
      if (c === 'invalid_openai_endpoint') return copy.invalidEndpoint;
      if (c === 'invalid_openai_model') return copy.invalidModel;
      if (c === 'invalid_openai_reasoning_effort') return copy.invalidReasoningEffort;
      if (c === 'fetch_unavailable') return copy.errFetchUnavailable;
      if (c === 'invalid_translate_config') return copy.errInvalidTranslateConfig;
      if (c === 'empty_response' || c === 'gtx_empty_response') return copy.errEmptyResponse;
      if (c === 'response_too_large') return copy.errResponseTooLarge;
      if (c === 'timeout' || c === 'gtx_timeout') return copy.modelsErrTimeout;
      if (c === 'network_error') return copy.modelsErrNetwork;
      if (c === 'invalid_response') return copy.modelsErrInvalidResponse;
      if (c === 'cancelled') return copy.errCancelled || c;
      if (c === 'http_401' || c === 'http_403' || c === 'gtx_http_401' || c === 'gtx_http_403') return copy.errAuth || c;
      if (c === 'http_429' || c === 'gtx_http_429') return copy.errRateLimit || c;
      const m5 = /^(?:gtx_)?http_(5\d\d)$/.exec(c);
      if (m5 && typeof copy.errUpstream5xx === 'function') return copy.errUpstream5xx(m5[1]);
      return c;
    }

    function aiTrFallbackText(reason, copy) {
      const raw = String(reason || '').trim();
      if (!raw) return '';
      if (raw === 'reasoning_effort:none->minimal') return copy.fallbackReasoningNoneToMinimal;
      if (raw === 'reasoning_effort_omitted') return copy.fallbackReasoningOmitted;
      const tokens = raw.split(/\s*;\s*/).filter(Boolean);
      let hasMapped = false;
      const mapped = tokens.map((tok) => {
        if (tok === 'reasoning_effort:none->minimal') {
          hasMapped = true;
          return copy.fallbackReasoningNoneToMinimal;
        }
        if (tok === 'reasoning_effort_omitted') {
          hasMapped = true;
          return copy.fallbackReasoningOmitted;
        }
        return tok;
      });
      if (hasMapped && mapped.length === 1) return mapped[0];
      return `${copy.fallbackLabel}${mapped.join('；')}`;
    }

    function aiTrModelsErrorText(code, copy) {
      const c = String(code || '').trim();
      if (c === 'missing_url') return copy.modelsNeedUrl;
      if (c === 'invalid_openai_endpoint') return copy.invalidEndpoint;
      if (c === 'fetch_unavailable') return copy.errFetchUnavailable;
      if (c === 'invalid_translate_config') return copy.errInvalidTranslateConfig;
      if (c === 'empty_response') return copy.modelsFetchErr(copy.errEmptyResponse);
      if (c === 'response_too_large') return copy.modelsFetchErr(copy.errResponseTooLarge);
      if (c === 'timeout') return copy.modelsFetchErr(copy.modelsErrTimeout);
      if (c === 'network_error') return copy.modelsFetchErr(copy.modelsErrNetwork);
      if (c === 'invalid_response') return copy.modelsFetchErr(copy.modelsErrInvalidResponse);
      const httpMatch = /^http_(\d{3})$/.exec(c);
      if (httpMatch) return copy.modelsFetchErr(`HTTP ${httpMatch[1]}`);
      return copy.modelsFetchErr(aiTrErrorText(c || 'unknown', copy));
    }

    async function fetchOpenaiModels(onUiSync, target = 'short') {
      const targetKey = target === 'long' ? 'long' : 'short';
      aiTrState.openaiModelsNoteTarget = targetKey;
      const baseUrl = String(aiTrState.config.openaiBaseUrl || '').trim();
      if (!baseUrl) {
        aiTrState.openaiModelsStatus = 'error';
        aiTrState.openaiModelsError = 'missing_url';
        aiTrState.openaiModelsOpen = false;
        aiTrState.openaiModelsTarget = '';
        if (typeof onUiSync === 'function') onUiSync({ focusFilterOnOpen: false });
        return;
      }
      if (aiTrState.fetchingModels) return;
      const seq = ++aiTrState.fetchModelsSeq;
      let openedList = false;
      aiTrState.fetchingModels = true;
      aiTrState.openaiModelsStatus = '';
      aiTrState.openaiModelsError = '';
      if (typeof onUiSync === 'function') onUiSync({ focusFilterOnOpen: false });
      try {
        const key = aiTrState.apiKeyInput.trim();
        const payload = { openaiBaseUrl: baseUrl };
        if (key) payload.openaiApiKey = key;
        let res;
        try {
          res = await apiFetch('/api/ai-translate/models', { body: JSON.stringify(payload) });
        } catch {
          if (seq !== aiTrState.fetchModelsSeq) return;
          aiTrState.openaiModels = [];
          aiTrState.openaiModelsUrl = '';
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          aiTrState.openaiModelsFilter = '';
          aiTrState.openaiModelsTruncated = false;
          aiTrState.openaiModelsStatus = 'error';
          aiTrState.openaiModelsError = 'network_error';
          return;
        }
        if (seq !== aiTrState.fetchModelsSeq) return;
        const statusCode = Number(res?.status);
        const httpErrCode = Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
          ? `http_${statusCode}`
          : '';
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (seq !== aiTrState.fetchModelsSeq) return;
        if (!data || typeof data !== 'object') {
          aiTrState.openaiModels = [];
          aiTrState.openaiModelsUrl = '';
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          aiTrState.openaiModelsFilter = '';
          aiTrState.openaiModelsTruncated = false;
          aiTrState.openaiModelsStatus = 'error';
          aiTrState.openaiModelsError = (res?.ok === false && httpErrCode) ? httpErrCode : 'invalid_response';
          return;
        }
        if (res?.ok === false || data.ok === false) {
          const errCode = typeof data.error === 'string' && data.error.trim()
            ? data.error.trim()
            : (httpErrCode || 'invalid_response');
          aiTrState.openaiModels = [];
          aiTrState.openaiModelsUrl = '';
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          aiTrState.openaiModelsFilter = '';
          aiTrState.openaiModelsTruncated = false;
          aiTrState.openaiModelsStatus = 'error';
          aiTrState.openaiModelsError = errCode;
          return;
        }
        if (data.ok !== true) {
          aiTrState.openaiModels = [];
          aiTrState.openaiModelsUrl = '';
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          aiTrState.openaiModelsFilter = '';
          aiTrState.openaiModelsTruncated = false;
          aiTrState.openaiModelsStatus = 'error';
          aiTrState.openaiModelsError = 'invalid_response';
          return;
        }
        const rawList = Array.isArray(data.models) ? data.models : [];
        const models = Array.from(new Set(rawList.map((m) => String(m || '').trim()).filter(Boolean)));
        aiTrState.openaiModels = models;
        aiTrState.openaiModelsUrl = baseUrl;
        aiTrState.openaiModelsFilter = '';
        aiTrState.openaiModelsTruncated = Boolean(data.truncated);
        if (models.length === 0) {
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          aiTrState.openaiModelsStatus = 'empty';
          aiTrState.openaiModelsError = '';
        } else {
          aiTrState.openaiModelsOpen = true;
          aiTrState.openaiModelsTarget = targetKey;
          openedList = true;
          aiTrState.openaiModelsStatus = data.truncated ? 'truncated' : 'ok';
          aiTrState.openaiModelsError = '';
        }
      } catch {
        if (seq !== aiTrState.fetchModelsSeq) return;
        aiTrState.openaiModels = [];
        aiTrState.openaiModelsUrl = '';
        aiTrState.openaiModelsOpen = false;
        aiTrState.openaiModelsTarget = '';
        aiTrState.openaiModelsFilter = '';
        aiTrState.openaiModelsTruncated = false;
        aiTrState.openaiModelsStatus = 'error';
        aiTrState.openaiModelsError = 'invalid_response';
      } finally {
        if (seq === aiTrState.fetchModelsSeq) {
          aiTrState.fetchingModels = false;
          if (typeof onUiSync === 'function') onUiSync({ focusFilterOnOpen: openedList, target: targetKey });
        }
      }
    }

    async function saveAiTranslateConfig({ clearKey = false, provider = aiTrState.config.provider } = {}) {
      if (!aiTrState.loaded || aiTrState.saving || aiTrState.testing || aiTrState.loading) return;
      const copy = getAiTrCopy();
      const hadNewKeyInput = Boolean(aiTrState.apiKeyInput.trim());
      const prevSavedUrl = String(aiTrState.savedConfig?.openaiBaseUrl || '').trim();
      const prevModelsUrl = aiTrState.openaiModelsUrl;
      if (clearKey) resetOpenaiModelsState();
      aiTrState.saving = true;
      refreshAiTranslateCardInPlace();
      try {
        const payload = clearKey ? { provider, clearKey: true } : buildAiTrPayload();
        const res = await apiFetch('/api/ai-translate/save', { body: JSON.stringify(payload) });
        const data = await res.json();
        if (!data || data.ok === false) {
          throw new Error(data?.error || 'save_failed');
        }
        if (data.config) {
          aiTrState.savedConfig = data.config;
          if (!clearKey || !aiTrState.dirty) aiTrState.config = { ...aiTrState.config, ...data.config };
        }
        if (Number.isInteger(data?.longThoughtThresholdChars) && data.longThoughtThresholdChars > 0) {
          aiTrState.longThoughtThresholdChars = data.longThoughtThresholdChars;
        }
        const nextSavedUrl = String(data.config?.openaiBaseUrl || aiTrState.config.openaiBaseUrl || '').trim();
        const urlChanged = Boolean(
          (prevSavedUrl && nextSavedUrl !== prevSavedUrl)
          || (prevModelsUrl && nextSavedUrl !== prevModelsUrl)
        );
        if (clearKey || hadNewKeyInput || urlChanged) {
          resetOpenaiModelsState();
        }
        aiTrState.apiKeyInput = '';
        aiTrState.testResult = null;
        if (!clearKey) aiTrState.dirty = false;
        aiTrState.loaded = true;
        showToast(clearKey ? copy.clearedToast : copy.savedToast);
      } catch (err) {
        showToast(copy.saveErr(aiTrErrorText(err.message || 'unknown', copy)));
      } finally {
        aiTrState.saving = false;
        refreshAiTranslateCardInPlace();
      }
    }

    async function testAiTranslateConfig() {
      if (!aiTrState.loaded || aiTrState.testing || aiTrState.saving || aiTrState.loading) return;
      const copy = getAiTrCopy();
      aiTrState.testing = true;
      aiTrState.testResult = null;
      refreshAiTranslateCardInPlace();
      try {
        const payload = buildAiTrPayload();
        const res = await apiFetch('/api/ai-translate/test', { body: JSON.stringify(payload) });
        const data = await res.json();
        if (!data || data.ok === false) {
          aiTrState.testResult = {
            ok: false,
            error: String(data?.error || 'test_failed'),
          };
        } else {
          aiTrState.testResult = {
            ok: true,
            provider: String(data.provider || payload.provider),
            modelUsed: String(data.modelUsed || data.model || payload.openaiModel || payload.model),
            latencyMs: Number(data.latencyMs || 0),
            sampleText: String(data.sampleOriginal || data.sampleText || data.sourceText || ''),
            translatedText: String(data.sampleTranslated || data.translatedText || ''),
            fallbackReason: String(data.fallbackReason || ''),
          };
        }
      } catch (err) {
        aiTrState.testResult = {
          ok: false,
          error: String(err?.message || 'network_error'),
        };
      } finally {
        aiTrState.testing = false;
        refreshAiTranslateCardInPlace();
      }
    }

    function appendAiStudioModelFields(body, copy, markDirty) {
      // Model selectors (clean single-column stack)
      const modelGrid = document.createElement('div');
      modelGrid.className = 'ai-tr-model-grid';

      const closeAllAiPickers = (exceptEl = null) => {
        document.querySelectorAll('.ai-tr-picker.is-open').forEach((el) => {
          if (el === exceptEl) return;
          el.classList.remove('is-open');
          const tr = el.querySelector('.ai-tr-picker-trigger');
          if (tr) tr.setAttribute('aria-expanded', 'false');
        });
      };

      const buildModelField = (id, labelText, currentVal, onChange, { allowEmpty = false, emptyLabel = '', subNote = '' } = {}) => {
        let selectedVal = String(currentVal || '');
        const f = document.createElement('div');
        f.className = 'ai-tr-field';
        const fh = document.createElement('div');
        fh.className = 'ai-tr-field-head';
        const l = document.createElement('label');
        l.className = 'ai-tr-field-label';
        l.setAttribute('for', id);
        l.textContent = labelText;
        const h = document.createElement('span');
        h.className = 'ai-tr-field-hint';
        const syncHint = (val) => {
          const note = getAiTrModelNote(val);
          h.textContent = note;
          h.style.display = note ? '' : 'none';
        };
        syncHint(selectedVal);
        fh.append(l, h);

        const list = normalizeAiTrModels(aiTrState.models);
        if (selectedVal && !list.some((m) => m.id === selectedVal)) {
          list.unshift({ id: selectedVal, label: selectedVal });
        }
        const entries = [];
        if (allowEmpty) {
          entries.push({ id: '', label: emptyLabel || copy.fallbackNone, note: '' });
        }
        for (const m of list) {
          entries.push({ id: m.id, label: m.label, note: getAiTrModelNote(m.id) });
        }

        const picker = document.createElement('div');
        picker.className = 'ai-tr-picker';

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.id = id;
        trigger.className = 'ai-tr-picker-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        const valSpan = document.createElement('span');
        valSpan.className = 'ai-tr-picker-val';
        const chev = document.createElement('span');
        chev.className = 'ai-tr-picker-chev';
        chev.setAttribute('aria-hidden', 'true');
        chev.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
        trigger.append(valSpan, chev);

        const menu = document.createElement('div');
        menu.className = 'ai-tr-picker-menu';
        menu.setAttribute('role', 'listbox');

        const renderOptions = () => {
          const curEntry = entries.find((e) => e.id === selectedVal) || entries[0];
          valSpan.textContent = curEntry ? curEntry.label : selectedVal;
          menu.innerHTML = '';
          for (const e of entries) {
            const isSel = e.id === selectedVal;
            const optBtn = document.createElement('button');
            optBtn.type = 'button';
            optBtn.className = 'ai-tr-picker-opt' + (isSel ? ' is-selected' : '');
            optBtn.setAttribute('role', 'option');
            optBtn.setAttribute('aria-selected', String(isSel));
            const main = document.createElement('span');
            main.className = 'ai-tr-picker-opt-main';
            const nameEl = document.createElement('span');
            nameEl.className = 'ai-tr-picker-opt-name';
            nameEl.textContent = e.label;
            main.appendChild(nameEl);
            if (e.note) {
              const metaEl = document.createElement('span');
              metaEl.className = 'ai-tr-picker-opt-meta';
              metaEl.textContent = e.note;
              main.appendChild(metaEl);
            }
            optBtn.appendChild(main);
            if (isSel) {
              const chk = document.createElement('span');
              chk.className = 'ai-tr-picker-check';
              chk.setAttribute('aria-hidden', 'true');
              chk.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
              optBtn.appendChild(chk);
            }
            optBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              selectedVal = e.id;
              picker.classList.remove('is-open');
              trigger.setAttribute('aria-expanded', 'false');
              onChange(selectedVal);
              syncHint(selectedVal);
              renderOptions();
              markDirty();
              updateChainPreview();
            });
            menu.appendChild(optBtn);
          }
        };
        renderOptions();

        trigger.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const willOpen = !picker.classList.contains('is-open');
          closeAllAiPickers(picker);
          picker.classList.toggle('is-open', willOpen);
          trigger.setAttribute('aria-expanded', String(willOpen));
        });

        picker.append(trigger, menu);
        f.append(fh, picker);
        if (subNote) {
          const noteEl = document.createElement('div');
          noteEl.className = 'ai-tr-inline-note';
          noteEl.textContent = subNote;
          f.appendChild(noteEl);
        }
        return f;
      };

      const chainBox = document.createElement('div');
      chainBox.className = 'ai-tr-chain-note';

      const getModelDisplayLabel = (modelId) => {
        const hit = normalizeAiTrModels(aiTrState.models).find((m) => m.id === modelId);
        return hit ? hit.label : modelId;
      };

      const threshold = aiTrState.longThoughtThresholdChars || AI_TR_DEFAULT_LONG_THRESHOLD;

      const updateChainPreview = () => {
        const primary = aiTrState.config.model || 'gemma-4-26b-a4b-it';
        const longModel = aiTrState.config.longTextModel || 'gemini-3.5-flash-lite';
        const fb = typeof aiTrState.config.fallbackModel === 'string' ? aiTrState.config.fallbackModel.trim() : '';
        const shortSteps = [getModelDisplayLabel(primary)];
        if (fb && fb !== primary) shortSteps.push(getModelDisplayLabel(fb));
        shortSteps.push(copy.chainGoogle);
        const longSteps = [getModelDisplayLabel(longModel)];
        if (fb && fb !== longModel) longSteps.push(getModelDisplayLabel(fb));
        longSteps.push(copy.chainGoogle);
        const shortLine = (copy.chainShortLabel || copy.chainLabel) + shortSteps.join(' → ');
        const longPrefix = typeof copy.chainLongLabel === 'function' ? copy.chainLongLabel(threshold) : '';
        const longLine = longPrefix + longSteps.join(' → ');
        chainBox.textContent = longPrefix ? `${shortLine}\n${longLine}` : shortLine;
      };

      const longHintText = typeof copy.longTextHint === 'function' ? copy.longTextHint(threshold) : String(copy.longTextHint || '');

      modelGrid.append(
        buildModelField('ai-tr-model-primary', copy.primaryModel, aiTrState.config.model, (val) => {
          aiTrState.config.model = val;
        }),
        buildModelField(
          'ai-tr-model-long',
          copy.longTextModel,
          aiTrState.config.longTextModel || 'gemini-3.5-flash-lite',
          (val) => {
            aiTrState.config.longTextModel = val;
          },
          { subNote: longHintText }
        ),
        buildModelField(
          'ai-tr-model-fallback',
          copy.fallbackModel,
          typeof aiTrState.config.fallbackModel === 'string' ? aiTrState.config.fallbackModel : '',
          (val) => {
            aiTrState.config.fallbackModel = val;
          },
          { allowEmpty: true, emptyLabel: copy.fallbackNone }
        )
      );
      updateChainPreview();
      body.append(modelGrid, chainBox);
    }

    function buildAiTranslateCard() {
      const copy = getAiTrCopy();
      const card = document.createElement('div');
      card.className = 'ai-tr-card';
      if (!aiTrState.loaded) {
        // Never present an assumed Google provider or enable actions until the
        // stored config is known. Status polling will retry the read.
        card.setAttribute('role', 'status');
        card.textContent = copy.title + ': ' + (aiTrState.readFailed ? getT().readFailed : getT().loading);
        return card;
      }

      const cfg = aiTrState.config;
      const custom = cfg.provider === 'openai-compatible';
      const saved = aiTrState.savedConfig || {};
      const markDirty = () => {
        aiTrState.dirty = true;
        aiTrState.testResult = null;
        card.querySelector('.ai-tr-test-res')?.remove();
      };
      const head = document.createElement('div');
      head.className = 'ai-tr-head';
      const headTop = document.createElement('div');
      headTop.className = 'ai-tr-head-top';
      const title = document.createElement('div');
      title.id = 'ai-tr-provider-label';
      title.className = 'ai-tr-title';
      title.textContent = copy.title;
      const pill = document.createElement('span');
      pill.className = 'ai-tr-status-pill';
      headTop.append(title, pill);

      const body = document.createElement('fieldset');
      body.className = 'ai-tr-body';
      body.disabled = aiTrState.loading || aiTrState.saving || aiTrState.testing;
      body.setAttribute('aria-labelledby', title.id);
      const providers = document.createElement('div');
      providers.className = 'ai-tr-providers';
      for (const [id, name] of [['ai-studio', 'Google AI Studio'], ['openai-compatible', copy.customProvider]]) {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'ai-tr-provider';
        radio.value = id;
        radio.checked = cfg.provider === id;
        radio.addEventListener('change', () => {
          if (!radio.checked || cfg.provider === id) return;
          cfg.provider = id;
          aiTrState.apiKeyInput = '';
          resetOpenaiModelsState();
          markDirty();
          refreshAiTranslateCardInPlace();
          document.querySelector('.ai-tr-providers input:checked')?.focus();
        });
        const caption = document.createElement('span');
        caption.textContent = name;
        label.append(radio, caption);
        providers.appendChild(label);
      }
      const sub = document.createElement('div');
      sub.className = 'ai-tr-sub';
      sub.textContent = custom ? copy.customSub : copy.sub;
      head.appendChild(headTop);
      body.append(providers, sub);

      const makeField = (id, label, type, value, placeholder) => {
        const field = document.createElement('div');
        field.className = 'ai-tr-field';
        const fieldHead = document.createElement('div');
        fieldHead.className = 'ai-tr-field-head';
        const lab = document.createElement('label');
        lab.className = 'ai-tr-field-label';
        lab.setAttribute('for', id);
        lab.textContent = label;
        const input = document.createElement('input');
        input.id = id;
        input.className = 'notify-input';
        input.type = type;
        input.spellcheck = false;
        input.autocomplete = type === 'password' ? 'new-password' : 'off';
        input.value = value;
        input.placeholder = placeholder;
        fieldHead.appendChild(lab);
        field.append(fieldHead, input);
        return { field, fieldHead, input };
      };

      const key = makeField('ai-tr-api-key', copy.keyLabel, 'password', aiTrState.apiKeyInput, '');
      const keyHint = document.createElement('span');
      keyHint.className = 'ai-tr-field-hint';
      key.fieldHead.appendChild(keyHint);
      let onCustomKeyInput = null;
      key.input.addEventListener('input', () => {
        aiTrState.apiKeyInput = key.input.value;
        if (typeof onCustomKeyInput === 'function') onCustomKeyInput();
        markDirty();
      });
      key.input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          void saveAiTranslateConfig();
        }
      });

      if (custom) {
        const url = makeField('ai-tr-endpoint', copy.endpoint, 'url', cfg.openaiBaseUrl, 'http://127.0.0.1:8000/v1');
        url.input.maxLength = 2048;

        const model = makeField('ai-tr-custom-model', copy.customModel, 'text', cfg.openaiModel, 'Index-Translate');
        model.input.maxLength = 256;

        const modelActions = document.createElement('div');
        modelActions.className = 'ai-tr-field-actions';

        const fetchBtn = document.createElement('button');
        fetchBtn.type = 'button';
        fetchBtn.id = 'ai-tr-fetch-models';
        fetchBtn.className = 'ai-tr-inline-action';

        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.id = 'ai-tr-refresh-models';
        refreshBtn.className = 'ai-tr-inline-action is-icon';
        refreshBtn.title = copy.refreshModels;
        refreshBtn.setAttribute('aria-label', copy.refreshModels);
        refreshBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
        modelActions.append(fetchBtn, refreshBtn);
        model.fieldHead.appendChild(modelActions);

        const modelsNote = document.createElement('div');
        modelsNote.id = 'ai-tr-models-note';
        modelsNote.className = 'ai-tr-inline-note';
        modelsNote.hidden = true;

        const modelListWrap = document.createElement('div');
        modelListWrap.id = 'ai-tr-model-list-wrap';
        modelListWrap.className = 'ai-tr-model-list-wrap';
        modelListWrap.hidden = true;

        const modelFilter = document.createElement('input');
        modelFilter.type = 'search';
        modelFilter.id = 'ai-tr-model-filter';
        modelFilter.className = 'ai-tr-model-filter';
        modelFilter.spellcheck = false;
        modelFilter.autocomplete = 'off';
        modelFilter.placeholder = copy.modelsFilterPlaceholder;
        modelFilter.setAttribute('aria-label', copy.modelsFilterPlaceholder);
        modelFilter.value = aiTrState.openaiModelsFilter;

        const modelList = document.createElement('div');
        modelList.className = 'ai-tr-model-list';
        modelList.setAttribute('role', 'listbox');
        modelListWrap.append(modelFilter, modelList);
        model.field.append(modelsNote, modelListWrap);

        // Optional independent long-text model for OpenAI-compatible APIs (falls back to openaiModel when blank)
        const threshold = aiTrState.longThoughtThresholdChars || AI_TR_DEFAULT_LONG_THRESHOLD;
        const longModel = makeField(
          'ai-tr-custom-long-model',
          copy.customLongModel,
          'text',
          String(cfg.openaiLongTextModel || ''),
          copy.customLongModelPlaceholder
        );
        longModel.input.maxLength = 256;

        const longModelActions = document.createElement('div');
        longModelActions.className = 'ai-tr-field-actions';

        const longFetchBtn = document.createElement('button');
        longFetchBtn.type = 'button';
        longFetchBtn.id = 'ai-tr-fetch-long-models';
        longFetchBtn.className = 'ai-tr-inline-action';
        longModelActions.appendChild(longFetchBtn);
        longModel.fieldHead.appendChild(longModelActions);

        const longModelNote = document.createElement('div');
        longModelNote.id = 'ai-tr-long-model-note';
        longModelNote.className = 'ai-tr-inline-note';
        longModelNote.textContent = typeof copy.customLongModelNote === 'function' ? copy.customLongModelNote(threshold) : '';

        const longModelsStatusNote = document.createElement('div');
        longModelsStatusNote.id = 'ai-tr-long-models-note';
        longModelsStatusNote.className = 'ai-tr-inline-note';
        longModelsStatusNote.hidden = true;

        const longModelListWrap = document.createElement('div');
        longModelListWrap.id = 'ai-tr-long-model-list-wrap';
        longModelListWrap.className = 'ai-tr-model-list-wrap';
        longModelListWrap.hidden = true;

        const longModelFilter = document.createElement('input');
        longModelFilter.type = 'search';
        longModelFilter.id = 'ai-tr-long-model-filter';
        longModelFilter.className = 'ai-tr-model-filter';
        longModelFilter.spellcheck = false;
        longModelFilter.autocomplete = 'off';
        longModelFilter.placeholder = copy.modelsFilterPlaceholder;
        longModelFilter.setAttribute('aria-label', copy.modelsFilterPlaceholder);
        longModelFilter.value = aiTrState.openaiModelsFilter;

        const longModelList = document.createElement('div');
        longModelList.className = 'ai-tr-model-list';
        longModelList.setAttribute('role', 'listbox');
        longModelListWrap.append(longModelFilter, longModelList);
        longModel.field.append(longModelNote, longModelsStatusNote, longModelListWrap);

        let renderedModelOpts = [];
        let renderedLongModelOpts = [];

        const hasCachedModelsForUrl = () => {
          const curUrl = String(cfg.openaiBaseUrl || '').trim();
          return Boolean(curUrl && aiTrState.openaiModelsUrl === curUrl && aiTrState.openaiModels.length > 0);
        };

        const closeModelList = (restoreFocusTo = null) => {
          aiTrState.openaiModelsOpen = false;
          aiTrState.openaiModelsTarget = '';
          syncModelPickerUi();
          if (restoreFocusTo && typeof restoreFocusTo.focus === 'function') {
            restoreFocusTo.focus();
          }
        };

        const renderModelListForTarget = (targetKey) => {
          const isLong = targetKey === 'long';
          const listEl = isLong ? longModelList : modelList;
          const filterInput = isLong ? longModelFilter : modelFilter;
          const triggerBtn = isLong ? longFetchBtn : fetchBtn;
          const targetInput = isLong ? longModel.input : model.input;
          listEl.innerHTML = '';
          if (Array.isArray(listEl.children)) listEl.children.length = 0;
          const optsStore = [];
          if (isLong) renderedLongModelOpts = optsStore;
          else renderedModelOpts = optsStore;
          const q = String(aiTrState.openaiModelsFilter || '').trim().toLowerCase();
          const currentModel = String(isLong ? (cfg.openaiLongTextModel || '') : (cfg.openaiModel || '')).trim();
          const filtered = q
            ? aiTrState.openaiModels.filter((m) => m.toLowerCase().includes(q))
            : aiTrState.openaiModels;
          if (!filtered.length) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'ai-tr-model-empty';
            emptyEl.textContent = copy.modelsNoMatch;
            listEl.appendChild(emptyEl);
            return;
          }
          filtered.forEach((m, idx) => {
            const isSel = m === currentModel;
            const optBtn = document.createElement('button');
            optBtn.type = 'button';
            optBtn.className = 'ai-tr-model-opt' + (isSel ? ' is-selected' : '');
            optBtn.title = m;
            optBtn.setAttribute('role', 'option');
            optBtn.setAttribute('aria-selected', String(isSel));
            const nameEl = document.createElement('span');
            nameEl.className = 'ai-tr-model-opt-name';
            nameEl.textContent = m;
            optBtn.appendChild(nameEl);
            if (isSel) {
              const chk = document.createElement('span');
              chk.className = 'ai-tr-picker-check';
              chk.setAttribute('aria-hidden', 'true');
              chk.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
              optBtn.appendChild(chk);
            }
            optBtn.addEventListener('click', () => {
              if (isLong) {
                cfg.openaiLongTextModel = m;
              } else {
                cfg.openaiModel = m;
              }
              targetInput.value = m;
              markDirty();
              closeModelList(targetInput);
            });
            optBtn.addEventListener('keydown', (ev) => {
              if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                closeModelList(triggerBtn);
              } else if (ev.key === 'ArrowDown') {
                ev.preventDefault();
                const next = optsStore[idx + 1] || optsStore[0];
                if (next && typeof next.focus === 'function') next.focus();
              } else if (ev.key === 'ArrowUp') {
                ev.preventDefault();
                if (idx === 0) {
                  if (typeof filterInput.focus === 'function') filterInput.focus();
                } else {
                  const prev = optsStore[idx - 1];
                  if (prev && typeof prev.focus === 'function') prev.focus();
                }
              }
            });
            optsStore.push(optBtn);
            listEl.appendChild(optBtn);
          });
        };

        const syncModelPickerUi = () => {
          const hasCached = hasCachedModelsForUrl();
          const activeTarget = aiTrState.openaiModelsTarget || 'short';
          const isShortOpen = Boolean(hasCached && aiTrState.openaiModelsOpen && activeTarget === 'short');
          const isLongOpen = Boolean(hasCached && aiTrState.openaiModelsOpen && activeTarget === 'long');
          const isAnyOpen = isShortOpen || isLongOpen;
          const busy = aiTrState.fetchingModels || aiTrState.saving || aiTrState.testing;
          fetchBtn.disabled = busy;
          longFetchBtn.disabled = busy;
          refreshBtn.disabled = busy;
          if (aiTrState.fetchingModels) {
            fetchBtn.textContent = copy.fetchingModels;
            fetchBtn.className = 'ai-tr-inline-action';
            fetchBtn.setAttribute('aria-expanded', 'false');
            longFetchBtn.textContent = copy.fetchingModels;
            longFetchBtn.className = 'ai-tr-inline-action';
            longFetchBtn.setAttribute('aria-expanded', 'false');
            refreshBtn.hidden = true;
          } else if (hasCached) {
            fetchBtn.textContent = isShortOpen ? copy.hideModels : copy.chooseModels(aiTrState.openaiModels.length);
            fetchBtn.className = 'ai-tr-inline-action' + (isShortOpen ? ' is-active' : '');
            fetchBtn.setAttribute('aria-expanded', String(isShortOpen));
            longFetchBtn.textContent = isLongOpen ? copy.hideModels : copy.chooseModels(aiTrState.openaiModels.length);
            longFetchBtn.className = 'ai-tr-inline-action' + (isLongOpen ? ' is-active' : '');
            longFetchBtn.setAttribute('aria-expanded', String(isLongOpen));
            refreshBtn.hidden = false;
          } else {
            fetchBtn.textContent = copy.fetchModels;
            fetchBtn.className = 'ai-tr-inline-action';
            fetchBtn.setAttribute('aria-expanded', 'false');
            longFetchBtn.textContent = copy.fetchModels;
            longFetchBtn.className = 'ai-tr-inline-action';
            longFetchBtn.setAttribute('aria-expanded', 'false');
            refreshBtn.hidden = true;
          }

          modelListWrap.hidden = !isShortOpen;
          longModelListWrap.hidden = !isLongOpen;
          if (isShortOpen) {
            modelFilter.value = aiTrState.openaiModelsFilter;
            renderModelListForTarget('short');
          }
          if (isLongOpen) {
            longModelFilter.value = aiTrState.openaiModelsFilter;
            renderModelListForTarget('long');
          }

          const noteTarget = isLongOpen
            ? 'long'
            : isShortOpen
              ? 'short'
              : (aiTrState.openaiModelsNoteTarget === 'long' ? 'long' : 'short');
          const activeNoteEl = noteTarget === 'long' ? longModelsStatusNote : modelsNote;
          const inactiveNoteEl = noteTarget === 'long' ? modelsNote : longModelsStatusNote;
          inactiveNoteEl.className = 'ai-tr-inline-note';
          inactiveNoteEl.textContent = '';
          inactiveNoteEl.hidden = true;

          if (aiTrState.openaiModelsStatus === 'error') {
            activeNoteEl.className = 'ai-tr-inline-note is-err';
            activeNoteEl.textContent = aiTrModelsErrorText(aiTrState.openaiModelsError, copy);
            activeNoteEl.hidden = false;
          } else if (aiTrState.openaiModelsStatus === 'empty') {
            activeNoteEl.className = 'ai-tr-inline-note';
            activeNoteEl.textContent = copy.modelsEmpty;
            activeNoteEl.hidden = false;
          } else if (isAnyOpen && aiTrState.openaiModelsTruncated) {
            activeNoteEl.className = 'ai-tr-inline-note';
            activeNoteEl.textContent = copy.modelsTruncated(aiTrState.openaiModels.length);
            activeNoteEl.hidden = false;
          } else {
            activeNoteEl.className = 'ai-tr-inline-note';
            activeNoteEl.textContent = '';
            activeNoteEl.hidden = true;
          }
        };

        const syncModelPickerAsync = ({ focusFilterOnOpen = false, target = 'short' } = {}) => {
          if (model.field.isConnected === false) {
            refreshAiTranslateCardInPlace();
            return;
          }
          syncModelPickerUi();
          const filterToFocus = target === 'long' ? longModelFilter : modelFilter;
          if (focusFilterOnOpen && aiTrState.openaiModelsOpen && hasCachedModelsForUrl() && typeof filterToFocus.focus === 'function') {
            filterToFocus.focus();
          }
        };

        onCustomKeyInput = () => {
          resetOpenaiModelsState();
          syncModelPickerUi();
        };

        fetchBtn.addEventListener('click', () => {
          if (aiTrState.fetchingModels) return;
          if (hasCachedModelsForUrl()) {
            const prevTarget = aiTrState.openaiModelsTarget || '';
            const willOpen = !(aiTrState.openaiModelsOpen && (aiTrState.openaiModelsTarget || 'short') === 'short');
            if (willOpen && prevTarget !== 'short') {
              aiTrState.openaiModelsFilter = '';
            }
            aiTrState.openaiModelsOpen = willOpen;
            aiTrState.openaiModelsTarget = willOpen ? 'short' : '';
            syncModelPickerUi();
            if (willOpen && typeof modelFilter.focus === 'function') {
              modelFilter.focus();
            }
            return;
          }
          void fetchOpenaiModels(syncModelPickerAsync, 'short');
        });

        longFetchBtn.addEventListener('click', () => {
          if (aiTrState.fetchingModels) return;
          if (hasCachedModelsForUrl()) {
            const prevTarget = aiTrState.openaiModelsTarget || '';
            const willOpen = !(aiTrState.openaiModelsOpen && prevTarget === 'long');
            if (willOpen && prevTarget !== 'long') {
              aiTrState.openaiModelsFilter = '';
            }
            aiTrState.openaiModelsOpen = willOpen;
            aiTrState.openaiModelsTarget = willOpen ? 'long' : '';
            syncModelPickerUi();
            if (willOpen && typeof longModelFilter.focus === 'function') {
              longModelFilter.focus();
            }
            return;
          }
          void fetchOpenaiModels(syncModelPickerAsync, 'long');
        });

        refreshBtn.addEventListener('click', () => {
          if (aiTrState.fetchingModels) return;
          void fetchOpenaiModels(syncModelPickerAsync, aiTrState.openaiModelsTarget || 'short');
        });

        modelListWrap.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            closeModelList(fetchBtn);
          }
        });

        longModelListWrap.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            closeModelList(longFetchBtn);
          }
        });

        modelFilter.addEventListener('input', () => {
          aiTrState.openaiModelsFilter = modelFilter.value;
          renderModelListForTarget('short');
        });
        modelFilter.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            closeModelList(fetchBtn);
          } else if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            if (renderedModelOpts.length && typeof renderedModelOpts[0].focus === 'function') {
              renderedModelOpts[0].focus();
            }
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (renderedModelOpts.length) {
              const last = renderedModelOpts[renderedModelOpts.length - 1];
              if (typeof last.focus === 'function') last.focus();
            }
          }
        });

        longModelFilter.addEventListener('input', () => {
          aiTrState.openaiModelsFilter = longModelFilter.value;
          renderModelListForTarget('long');
        });
        longModelFilter.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            closeModelList(longFetchBtn);
          } else if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            if (renderedLongModelOpts.length && typeof renderedLongModelOpts[0].focus === 'function') {
              renderedLongModelOpts[0].focus();
            }
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (renderedLongModelOpts.length) {
              const last = renderedLongModelOpts[renderedLongModelOpts.length - 1];
              if (typeof last.focus === 'function') last.focus();
            }
          }
        });

        url.input.addEventListener('input', () => {
          cfg.openaiBaseUrl = url.input.value;
          // A replacement credential typed for another URL must not travel with it.
          aiTrState.apiKeyInput = key.input.value = '';
          resetOpenaiModelsState();
          syncModelPickerUi();
          syncKeyStatus();
          markDirty();
        });

        model.input.addEventListener('input', () => {
          cfg.openaiModel = model.input.value;
          markDirty();
          if (aiTrState.openaiModelsOpen && (aiTrState.openaiModelsTarget || 'short') === 'short' && hasCachedModelsForUrl()) {
            renderModelListForTarget('short');
          }
        });

        longModel.input.addEventListener('input', () => {
          cfg.openaiLongTextModel = longModel.input.value;
          markDirty();
          if (aiTrState.openaiModelsOpen && aiTrState.openaiModelsTarget === 'long' && hasCachedModelsForUrl()) {
            renderModelListForTarget('long');
          }
        });

        syncModelPickerUi();

        // Reasoning effort selector (6 levels) + gentle support reminder
        const effortField = document.createElement('div');
        effortField.className = 'ai-tr-field';
        const effortHead = document.createElement('div');
        effortHead.className = 'ai-tr-field-head';
        const effortLbl = document.createElement('label');
        effortLbl.className = 'ai-tr-field-label';
        effortLbl.setAttribute('for', 'ai-tr-openai-reasoning');
        effortLbl.textContent = copy.reasoningEffortLabel;
        const effortHint = document.createElement('span');
        effortHint.className = 'ai-tr-field-hint';
        effortHint.textContent = copy.reasoningEffortHint;
        effortHead.append(effortLbl, effortHint);

        const effortSelect = document.createElement('select');
        effortSelect.id = 'ai-tr-openai-reasoning';
        effortSelect.className = 'ai-tr-select ai-tr-select-soft';
        const curEffort = OPENAI_REASONING_EFFORT_VALUES.includes(cfg.openaiReasoningEffort)
          ? cfg.openaiReasoningEffort
          : '';
        for (const [val, label] of copy.reasoningEffortOptions) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = label;
          if (val === curEffort) opt.selected = true;
          effortSelect.appendChild(opt);
        }
        effortSelect.value = curEffort;

        const effortNote = document.createElement('div');
        effortNote.id = 'ai-tr-openai-reasoning-note';
        effortNote.className = 'ai-tr-effort-note';
        effortNote.textContent = copy.reasoningEffortNote;
        effortNote.hidden = !curEffort;

        effortSelect.addEventListener('change', () => {
          const nextVal = OPENAI_REASONING_EFFORT_VALUES.includes(effortSelect.value) ? effortSelect.value : '';
          const prevVal = OPENAI_REASONING_EFFORT_VALUES.includes(cfg.openaiReasoningEffort)
            ? cfg.openaiReasoningEffort
            : '';
          cfg.openaiReasoningEffort = nextVal;
          effortNote.hidden = !nextVal;
          markDirty();
          if (nextVal && nextVal !== prevVal) {
            showToast(copy.reasoningEffortToast(nextVal));
          }
        });

        effortField.append(effortHead, effortSelect, effortNote);
        body.append(url.field, model.field, longModel.field, effortField);
      }
      if (!custom) {
        // As before, reveal only what the user typed, never the stored credential.
        const inputWrap = document.createElement('div');
        inputWrap.className = 'notify-input-wrap has-eye';
        const eye = document.createElement('button');
        eye.type = 'button';
        eye.className = 'notify-eye-btn';
        eye.title = 'Show / Hide';
        const syncEye = () => {
          eye.innerHTML = key.input.type === 'text'
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
        };
        syncEye();
        eye.addEventListener('click', () => {
          key.input.type = key.input.type === 'text' ? 'password' : 'text';
          syncEye();
        });
        inputWrap.append(key.input, eye);
        key.field.appendChild(inputWrap);
      }
      body.appendChild(key.field);
      if (!custom) appendAiStudioModelFields(body, copy, markDirty);

      // Optional custom translation style prompt
      const promptField = document.createElement('div');
      promptField.className = 'ai-tr-field';
      const promptHead = document.createElement('div');
      promptHead.className = 'ai-tr-field-head';
      const promptLbl = document.createElement('label');
      promptLbl.className = 'ai-tr-field-label';
      promptLbl.setAttribute('for', 'ai-tr-custom-prompt');
      promptLbl.textContent = copy.customPromptLabel;
      const promptHint = document.createElement('span');
      promptHint.className = 'ai-tr-field-hint';
      promptHint.textContent = copy.customPromptHint;
      promptHead.append(promptLbl, promptHint);

      const promptArea = document.createElement('textarea');
      promptArea.id = 'ai-tr-custom-prompt';
      promptArea.className = 'ai-tr-prompt-input';
      promptArea.maxLength = 500;
      promptArea.placeholder = copy.customPromptPlaceholder;
      promptArea.value = typeof aiTrState.config.customPrompt === 'string' ? aiTrState.config.customPrompt : '';
      promptArea.addEventListener('input', () => {
        aiTrState.config.customPrompt = promptArea.value;
        markDirty();
      });

      const presetsRow = document.createElement('div');
      presetsRow.className = 'ai-tr-presets';
      const presetsLbl = document.createElement('span');
      presetsLbl.className = 'ai-tr-presets-label';
      presetsLbl.textContent = copy.presetsLabel;
      presetsRow.appendChild(presetsLbl);
      (copy.presets || []).forEach(([pName, pText]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ai-tr-preset-chip';
        chip.textContent = pName;
        chip.title = pText;
        chip.addEventListener('click', () => {
          aiTrState.config.customPrompt = pText;
          promptArea.value = pText;
          markDirty();
          promptArea.focus();
        });
        presetsRow.appendChild(chip);
      });
      promptField.append(promptHead, promptArea, presetsRow);
      body.appendChild(promptField);

      // Action buttons
      const actions = document.createElement('div');
      actions.className = 'ai-tr-actions';

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'ai-tr-btn';
      testBtn.disabled = aiTrState.testing || aiTrState.saving;
      testBtn.textContent = aiTrState.testing ? copy.btnTesting : copy.btnTest;
      testBtn.addEventListener('click', () => void testAiTranslateConfig());

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ai-tr-btn primary';
      saveBtn.disabled = aiTrState.saving || aiTrState.testing;
      saveBtn.textContent = aiTrState.saving ? copy.btnSaving : copy.btnSave;
      saveBtn.addEventListener('click', () => void saveAiTranslateConfig({ clearKey: false }));

      actions.append(saveBtn, testBtn);

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ai-tr-btn danger';
      clearBtn.textContent = copy.btnClearKey;
      clearBtn.addEventListener('click', () => void saveAiTranslateConfig({ clearKey: true }));
      actions.appendChild(clearBtn);

      function syncKeyStatus() {
        // Never display a saved key hint beside an edited destination. The server
        // decides whether equivalent URL forms resolve to the same endpoint.
        const editedUrl = custom && cfg.openaiBaseUrl.trim() !== (saved.openaiBaseUrl || '');
        const mask = custom ? saved.openaiKeyMasked : saved.aiStudioKeyMasked;
        const envOnly = !custom && saved.aiStudioHasEnvKey;
        pill.hidden = Boolean(editedUrl && mask);
        pill.classList.toggle('is-ready', Boolean(mask && !editedUrl));
        pill.textContent = envOnly ? copy.pillEnv : mask ? copy.pillKey : custom ? copy.noKey : copy.pillFallback;
        keyHint.textContent = !editedUrl && mask ? mask : copy.keyHint;
        key.input.placeholder = !editedUrl && mask ? copy.keyPlaceholderSaved : '';
        clearBtn.hidden = !mask || envOnly || editedUrl;
      }
      syncKeyStatus();
      body.appendChild(actions);

      // Test result box
      if (aiTrState.testResult) {
        const resBox = document.createElement('div');
        resBox.className = 'ai-tr-test-res ' + (aiTrState.testResult.ok ? 'is-ok' : 'is-err');
        if (aiTrState.testResult.ok) {
          const meta = document.createElement('div');
          meta.className = 'ai-tr-test-meta';
          const parts = [aiTrState.testResult.provider, aiTrState.testResult.modelUsed];
          if (aiTrState.testResult.latencyMs > 0) parts.push(`${aiTrState.testResult.latencyMs}ms`);
          if (aiTrState.testResult.fallbackReason) {
            parts.push(aiTrFallbackText(aiTrState.testResult.fallbackReason, copy));
          }
          meta.textContent = parts.filter(Boolean).join(' · ');
          resBox.appendChild(meta);
          if (aiTrState.testResult.sampleText) {
            const sample = document.createElement('div');
            sample.className = 'ai-tr-test-sample';
            sample.textContent = `${copy.samplePrefix}${aiTrState.testResult.sampleText}`;
            resBox.appendChild(sample);
          }
          if (aiTrState.testResult.translatedText) {
            const out = document.createElement('div');
            out.className = 'ai-tr-test-out';
            out.textContent = `${copy.outputPrefix}${aiTrState.testResult.translatedText}`;
            resBox.appendChild(out);
          }
        } else {
          resBox.textContent = copy.testErr(aiTrErrorText(aiTrState.testResult.error || 'unknown', copy));
        }
        body.appendChild(resBox);
      }

      card.append(head, body);
      return card;
    }

