# 配置参考 / Configuration Reference

> [简体中文](../README.zh-CN.md) · [English](../README.md) · 完整配置模板见 [config.example.json](../config.example.json)

日常偏好均可在右侧 **Claude Studio → 设置** 实时调整并自动保存至本地用户数据目录。每一项增强功能均可单独关闭；当全部功能关闭后，样式、快捷键与后台监听会彻底休眠，自动还原 Antigravity 原版界面。

Everyday preferences can be toggled live in **Claude Studio → Settings** and persist automatically. Every enhancement can be disabled individually; disabling all features puts styling, shortcuts, and background listeners to sleep and restores the stock Antigravity UI.

---

## 本地数据文件与隐私边界 / Local Data Files

所有个人配置与凭据均保存在 Antigravity 个人插件数据目录（`~/.gemini/antigravity/plugin_data/agy-claude-studio/`），升级或重装时默认无损保留：

| 文件 / File | 用途 / Purpose |
| --- | --- |
| `config.json` | 界面主题、交互与功能开关（当前 Schema：`configSchemaVersion: 3`） |
| `notify.json` | 手机推送渠道与 Webhook 密钥（严格隔离，不写入 `config.json`，不注入渲染进程） |
| `ai-translate.json` | 思考翻译服务、模型与可选的独立密钥 / Thought translation provider, models and optional provider-specific keys |
| `notify-state.json` | 手机推送运行时状态记录 |
| `smart-rename.json` | 自动重命名时机与标题文案，供手动和自动重命名共用 / Auto-rename timing and title prompts shared by manual and automatic runs |
| `smart-rename/` | 临时会话标识、创建记录与重命名去重状态 / Temporary conversation IDs, pending creates and rename deduplication state |
| `smart-rename/pending/` | 缺少宿主连接信息时暂存的待整理事件（仅含会话 ID、自动模式与 Stop 时间，最多 32 条，5 分钟过期） / Queued auto-rename metadata when Stop lacks host credentials (conversation ID, mode and stopTime only; max 32, 5-minute TTL) |
| `smart-rename-last-error.json` | 最近一次自动重命名失败的诊断代码与时间 / Diagnostic code and time of the latest automatic rename failure |
| `scripts.json` | 「工具」页自定义脚本列表（自定义脚本文件保存在 `scripts/ops/`） |
| `i18n-packs/` | 按需下载并通过 SHA-256 校验的多语种离线语言包缓存 |

推送设置中的 **仅推送主会话**（`notify.json` 的 `suppressChildNotifications`）默认开启，包括未写此键的旧配置；关闭后才会单独接收已识别的子代理、蜂群工作节点和浏览器子会话推送，仍受其他通知条件限制。

The **Main conversations only** push setting (`suppressChildNotifications` in `notify.json`) defaults to on, including existing files without the key. Turn it off to allow recognized child-session notifications, subject to the other push settings.

已保存的翻译密钥不会返回到设置表单，也不写入可导出的普通配置。 / Saved translation keys are never returned to the form or included in ordinary settings exports.

#### AI 重命名 / AI Rename

在 **设置 → 效率 → 对话菜单显示 AI 重命名** 可分别调整侧栏里的手动入口和自动整理时机。关闭手动菜单入口后，已设置的自动整理时机仍生效。自动整理只处理尚无自定义标题的主对话，达到选定的实质轮次且正常完成后运行。

Use **Settings → Efficiency → Show AI Rename in chat menus** to configure the manual menu and auto-rename timing independently. Automatic runs only apply to main conversations without a custom title, after the selected substantive turn completes successfully.

如果 Stop Hook 缺少宿主连接信息，请在 5 分钟内打开 Studio 面板，让后台处理待办事件。超时后该次自动整理会跳过。

If the Stop hook lacks host connection details, open Studio within 5 minutes so the Sidecar can process the pending request. Expired requests are skipped.

| `smart-rename.json` 字段 / Field | 可选值 / Values | 默认值 / Default |
| --- | --- | --- |
| `autoMode` | `'off'`（关闭 / Disabled）, `'turn1'`, `'turn2'` | `'off'` |
| `promptPreset` | `'verb'`（动宾 / Verb-object）, `'topic'`, `'concise_en'`, `'custom'` | `'verb'` |
| `customPrompt` | 自定义标题要求，最多 1200 个字符 / Custom title instructions, up to 1,200 characters | `''` |

每次生成会把精简对话摘要与标题要求交给宿主的轻量模型（`flash_lite`）临时会话，结果检查通过后写入源对话标题。临时会话使用宿主的工具权限。

Each run sends a short conversation digest and title instructions to the lightweight model (`flash_lite`) in a temporary host conversation. The title is applied after the result passes validation. The temporary conversation uses the host's tool permissions.

---

## 全部配置键 / All Configuration Keys

默认值以当前版本 `src/cdp.js` 中的 `DEFAULT_CONFIG` 为准。表格列出用户偏好，不含由插件维护的 `configSchemaVersion`：

### 1. 基础与外观 / General & Appearance

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `language` | `'zh-CN'` \| `'zh-TW'` \| `'yue'` \| `'en'` \| `'ja'` | `'zh-CN'` | 界面与控制室语言（`zh-CN` / `en` 内置，其余按需下载） / UI & sidecar language |
| `translationDepth` | `'full'` \| `'keep-terms'` | `'full'` | 完整翻译界面，或保留受支持的英文技术术语；不更改思考翻译服务 / Translate UI labels fully or keep recognized technical terms in English; independent of thought translation |
| `palette` | `'claude'` \| `'claude-dark'` \| `'obsidian'` \| `'obsidian-dark'` \| `'host'` | `'claude'` | 先选 Claude、黑曜石或原生主题。固定深色带 `-dark` 后缀。原生主题由 Antigravity 控制。 / Choose Claude, Obsidian or Native. The `-dark` suffix records the manual dark setting. |
| `paletteFollowSystem` | `boolean` | `false` | Claude 和黑曜石的「外观」可选跟随系统（同步 Antigravity 当前明暗，无宿主信号时回退操作系统外观）、浅色或深色。选择浅色或深色即单独覆盖。 / For Claude and Obsidian, choose System (syncs with Antigravity’s resolved light/dark theme, with OS fallback), Light or Dark under Appearance. Selecting Light or Dark overrides it independently. |
| `glassEffect` | `boolean` | `true` | 毛玻璃质感、浮层与侧边栏半透明基础开关 / Frosted glass & translucent chrome |
| `sidebarGlassOpacity` | `number` (`0`–`100`) | `100` | 侧边栏不透明度（`100` 实色、`<100` 半透明磨砂、`0` 壁纸透底） / Sidebar opacity (`0` = full wallpaper passthrough) |
| `homeLayout` | `'studio'` \| `'classic'` \| `'off'` | `'studio'` | 新会话首页布局 / New conversation home layout |
| `homeRipple` | `boolean` | `true` | 首页字符矩阵交互水波纹 / Interactive ASCII wave ripple on home screen |
| `sidebarRestyle` | `boolean` | `true` | 侧边栏重塑与视觉统一 / Claude-style sidebar restyling |
| `sidebarPolish` | `boolean` | `true` | 项目树导引线、高亮当前对话所属项目（位于「细节微调清单」） / Project guides and active project highlight (under Fine-Tuning) |
| `sidebarEmptyCollapse` | `boolean` | `false` | 启用后空项目占位行默认折叠，点击标题展开 / Hide empty project placeholders until the heading is clicked |
| `sidebarExtensionsSection` | `boolean` | `false` | 实验室功能：在左侧栏添加 `Chat` 入口，点击用宿主内置浏览器打开 Gemini 网页版 / Labs: add a `Chat` entry in the left sidebar to open Gemini web in the host built-in browser |
| `sidebarCompact` | `boolean` | `true` | 侧边栏紧凑行距 / Compact sidebar spacing |
| `composerRestyle` | `boolean` | `true` | 极简输入框重塑（关闭时完全隔离原生布局） / Minimalist composer (`false` isolates stock layout) |
| `placeholderStyle` | `'studio'` \| `'host'` | `'studio'` | 输入框占位引导文案风格 / Composer placeholder style |
| `logoInk` | `'accent'` \| `'foreground'` \| `'host'` | `'accent'` | 首页与左上角 Logo 着色模式 / App logo tint mode |
| `geminiLoader` | `boolean` | `true` | 加载动效：用 Gemini 娘与 12 刻度环替换原生转圈 / Gemini-chan loader animation |

### 2. 对话、步骤流与交互 / Chat, Stream Steps & Interactions

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `stepTimelineStyle` | `'card'` \| `'guide'` \| `'off'` | `'card'` | 消息流思考与工具步骤视觉风格（卡片 / 导引线 / 原生） / Stream step visual style |
| `workedForSummary` | `boolean` | `true` | 原生「已运行」折叠头右侧显示进度/工具/思考统计摘要 / Summary counts beside collapsed Worked-for header |
| `smartRenameMenu` | `boolean` | `true` | 在侧栏对话菜单显示 AI 重命名 / Show AI Rename in sidebar conversation menus |
| `conversationFork` | `boolean` | `true` | 会话分支增强：补充左侧栏分支标识与 `(Fork)` 命名区分，原生未开放时自动补齐消息分支按钮（位于「细节微调清单」） / Conversation fork enhancements: sidebar lineage badges, `(Fork)` title suffixes, and fallback reply fork button (under Fine-Tuning) |
| `periodicSelector` | `boolean` | `true` | Gemini 4 元素周期表模型选择器 / Gemini 4 Periodic Table model picker |
| `orchestratorSwitch` | `boolean` | `true` | 底栏编排模式（Orchestrator）快捷开关 / Composer Orchestrator quick switch |
| `orchestratorCompactIcon` | `boolean` | `false` | *(需开启编排开关与 Claude 风格输入框)* 底栏折叠编排前缀文字并显示线性轨道图标 / Compact Orchestrator label with orbit icon (requires Orchestrator switch & Claude Composer Style) |
| `effortSliderStyle` | `'chatgpt'` \| `'claude'` \| `'off'` | `'chatgpt'` | 60fps 思考强度滑块（星云 / 5 行像素点阵 / 保留原生） / Effort slider style (`'off'` keeps native) |
| `effortDockPill` | `boolean` | `false` | *(需开启滑块与输入框重排)* 将思考等级停靠为独立胶囊，保持原生模型名干净 / Dock reasoning effort as a separate pill |
| `effortAccent` | `boolean` | `true` | 思考强度滑块色阶高亮 / Effort slider accent color scale |
| `compactEnhance` | `boolean` | `true` | `/compact` 与 `/btw` 增强开关 / Enable `/compact` presets & `/btw` token swaps |
| `compactPill` | `boolean` | `true` | *(需开启 `compactEnhance`)* 与底栏上下文圆环合体为滑出式 `/compact` 压缩图标胶囊（悬停或高上下文时展开，与顶部上下文条解耦） / Unified slide-out icon-only `/compact` capsule docked onto the footer context ring (expands on hover or high context, decoupled from top HUD bar) |
| `compactPreset` | `'empty'` \| `'clean'` \| `'dev'` \| `'continue'` \| `'handoff'` \| `'ai'` \| `'custom'` | `'clean'` | `/compact` 默认预设指令（`'ai'` 先由当前模型生成定制方案并由确认卡片触发 `/compact`，会额外消耗一轮对话 Token；其余直接填入输入框，不自动发送） / Default `/compact` preset (`'ai'` drafts a tailored plan with the active model first, using an extra turn of tokens) |
| `compactCustomText` | `string` | `''` | `compactPreset` 为 `'custom'` 时填入的自定义指令文本 / Custom `/compact` prompt text |
| `fileLinkContextMenu` | `boolean` | `true` | 对话本地文件链接右键菜单（打开 / 资源管理器定位 / 复制路径） / Chat file-link right-click menu |
| `imageContextMenu` | `boolean` | `true` | 对话图片右键菜单 / Chat image context menu |
| `pluginCardContextMenu` | `boolean` | `true` | 已识别的已安装插件卡片右键菜单 / Recognized installed plugin card menu |
| `fileTreeContextMenu` | `boolean` | `true` | 已识别的右侧文件树右键菜单 / Recognized right-side file tree menu |
| `compactChatLayout` | `boolean` | `false` | 缩短对话消息间距，保留列表和代码排版 / Reduce chat spacing without changing lists or code |
| `windowUnreadBadge` | `boolean` | `true` | 标题栏显示后台完成数，聚焦即清除；开启 Windows「合并任务栏按钮并隐藏标签」时任务栏无法显示（位于「细节微调清单」） / Title count for chats completed in the background (hidden in Windows taskbar if "Combine taskbar buttons and hide labels" is enabled; under Fine-Tuning) |
| `quotaAutoRetry` | `boolean` | `true` | 配额耗尽自动重试（支持退避重试与 Claude 风格限额卡片） / Quota exhaustion auto-retry & unified card |
| `smoothCaret` | `boolean` | `true` | 中文输入法友好的丝滑打字光标 / CJK-friendly smooth typing caret |
| `mascot` | `'crab'` \| `'gemini'` \| `'off'` | `'crab'` | 输入框右上角的像素挂件 / Clawd or Gemini above the input |
| `workingDots` | `boolean` | `true` | 对话运行状态行显示 Claude 六态语义圆点动画 / Claude 6-state semantic dot animation on live conversation status rows |

### 3. 侧栏、顶栏与用量配额 / Dock, Titlebar & Usage HUD

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `pinRightPane` | `'studio'` \| `'off'` | `'studio'` | 将 Claude Studio 固定为最右侧独立第三栏 / Pin Claude Studio as independent far-right 3rd column |
| `toolbarPluginPin` | `boolean` | `true` | 允许在 `⋮ → 插件` 中钉选任意 UI 侧栏插件至对话顶栏 / Allow pinning UI sidecar plugins to titlebar |
| `pinnedToolbarPlugins` | `string[]` | `['agy-claude-studio/studio', 'swarm/swarm_board']` | *(由 `⋮ → 插件` `📌` 管理)* 钉选在顶栏 `⋮` 左侧的插件 ID（最多 12 项） / Pinned titlebar plugin IDs |
| `usageStatsEnabled` | `boolean` | `true` | 内置用量统计总开关（关闭时不覆盖子项偏好） / Master toggle for built-in usage HUD |
| `inlineStats` | `boolean` | `true` | *(需开启总开关)* 底栏精简统计 / Inline composer usage stats |
| `footerLayout` | `'compact'` \| `'centered'` | `'compact'` | *(需开启 Claude 风格输入框与底栏精简统计)* 对话底栏排布：`compact`（默认紧凑）或 `centered`（左权限与环境、中间留白居中放统计、右编排与模型/圆环） / Conversation footer layout (requires Claude Composer Style & Inline Stats): `compact` or `centered` (stats centered between left & right controls) |
| `cacheTtlHint` | `boolean` | `false` | *(需开启底栏精简统计)* 针对约 5 分钟 Prompt Cache 窗口，按距上次模型调用时长为底栏缓存命中率三色提示（`<3m` 绿 / `3–5m` 琥珀 / `≥5m` 红） / 3-color estimated cache freshness hint for ~5-minute Prompt Cache windows (`<3m` green / `3–5m` amber / `>=5m` red, opt-in) |
| `ringMode` | `'quota'` \| `'quota-used'` \| `'context'` \| `'context-used'` \| `'off'` | `'quota'` | *(需开启总开关)* 右下角圆环指标（支持 5h/7d 双窗口配额或上下文） / Studio ring metric |
| `quotaCycleMode` | `'auto'` \| `'5h'` \| `'weekly'` | `'auto'` | *(配额圆环模式)* 底栏配额圆环显示周期：`auto`（自动双环/单环）、`5h`（仅 5 小时）或 `weekly`（仅周额度）；仅作用于底栏圆环，单窗或兜底模型保持中性展示 / Footer quota ring cycle (`auto`, `5h`, or `weekly`; footer-only, neutral on single-window/fallback pools) |
| `quotaRingStyle` | `'claude'` \| `'apple'` \| `'single'` | `'claude'` | 配额圆环样式：`claude`（18px 暖调双环）、`apple`（22px 经典青蓝双环）或 `single`（14px 极简单圆环，悬停仍显示 5h/周详情） / Quota ring style (`claude` 18px dual, `apple` 22px dual, or `single` 14px ring) |
| `nativeContextRing` | `'auto'` \| `'hide'` | `'auto'` | Studio 圆环启用时是否并排显示宿主原生圆环 / Show the native context ring alongside the Studio quota or context ring |
| `ringOrder` | `'native-left'` \| `'studio-left'` | `'native-left'` | *(需开启 Claude 风格输入框且双环并排显示时)* 右下角两枚圆环位置：`native-left`（原生上下文左、配额右）或 `studio-left`（配额左、原生上下文右） / Dual-ring order (requires Claude Composer Style & both rings visible) |
| `turnBadges` | `boolean` | `true` | *(需开启总开关)* 对话轮次 `#T` 徽章 / Conversation turn badges |
| `turnBadgeHeatBar` | `boolean` | `false` | *(需开启 `#T` 徽章)* 在每轮 `#T` 徽章底部显示 2px 热力条（升级前已开启 `hudPolish` 且未显式配置此键时自动保留开启） / Show a 2px bottom heat bar under `#T` badges (legacy `hudPolish: true` configs preserve `true` on upgrade) |
| `turnBadgeHeatMode` | `'default'` \| `'context'` | `'default'` | *(需开启轮次热力条)* 热力条计算方式：`default`（本轮相对消耗权重）或 `context`（本轮累计上下文占模型窗口上限比例） / Heat bar formula: `default` (relative turn load) or `context` (context window share) |
| `hudTopBar` | `boolean` | `true` | *(需开启总开关)* 顶部精简上下文/配额状态条 / Top HUD bar |
| `hudTopBarMode` | `'remaining'` \| `'used'` | `'remaining'` | 顶部 HUD 百分比展示口径（剩余 / 已用） / Top HUD percentage mode |
| `hudTopBarQuota` | `boolean` | `true` | 顶部 HUD 同步显示 5h / 7d 配额胶囊 / Show 5h / 7d quota pills in top HUD |
| `hudTopBarQuotaLabel` | `'window'` \| `'reset'` | `'window'` | 顶部配额标签显示周期或重置倒计时（如 `12% 2h12m`）；没有未来重置时间时保留原标签。 / Show the quota window or time until reset in the top HUD. Keep the usual label if no future reset is known. |
| `hudBottomBar` | `boolean` | `false` | *(需开启总开关)* 底部统计条 / Bottom HUD bar |
| `hudRimProgress` | `boolean` | `false` | *(需开启总开关)* 顶部环绕进度细条 / Top rim progress bar |
| `hudPolish` | `boolean` | `true` | *(需开启总开关)* 线性图标底栏统计与徽章图标、75% 压缩刻度与占比底纹（位于「细节微调清单」） / Linear footer & turn badge icons, 75% `/compact` tick & row fills (under Fine-Tuning) |

### 4. 翻译、更新与运行时 / Translation, Updates & Runtime

| 配置键 / Key | 可选值 / Values | 默认值 / Default | 说明 / Description |
| --- | --- | --- | --- |
| `thoughtTranslate` | `boolean` | `true` | 思考过程摘要按需翻译开关（三态切换） / Thought summary translation |
| `thoughtAutoTranslate` | `boolean` | `false` | 思考块生成后自动翻译（默认关闭，避免静默外发请求） / Auto-translate thought blocks |
| `thoughtAutoExpand` | `boolean` | `true` | 自动翻译时保持思考块展开 / Keep thought blocks open in Auto mode |
| `pluginPageTranslate` | `boolean` | `true` | 插件市场与「设置 → 技能」页按需翻译胶囊 / Marketplace & Skills on-demand translate pills |
| `i18nIgnoreSelectors` | `string[]` | `[]` | *(由 `studio-translation-protect` 技能或 `config.json` 管理)* 自定义免翻译 CSS 选择器 / Custom protected CSS selectors |
| `receivePrerelease` | `boolean` | `false` | 订阅测试版（prerelease）更新并解锁「实验」栏功能 / Opt in to beta channel & Labs features |
| `pollIntervalMs` | `number` | `2500` | *(高级 `config.json` 项)* 内置 HUD 轮询间隔（毫秒） / Built-in HUD poll interval (ms) |
| `autoRelaunchWithCdp` | `boolean` | `true` | *(仅独立 CLI 守护模式)* 未检测到 CDP 时自动带参数重启 / Standalone CLI watcher auto-relaunch |
| `exitOnHostClose` | `boolean` | `false` | *(仅独立 CLI 守护模式)* 宿主退出时自动结束守护进程 / Standalone CLI watcher exit on host close |

#### 自定义思考翻译服务 / Custom thought translation provider

如果没有可展开的思考块，可在 Antigravity 的**设置 → 外观 → 对话**中选择**详细**。在 Studio 的思考翻译设置中选择「OpenAI 兼容」，填写服务的基础 URL（例如 `http://127.0.0.1:8000/v1`）或完整的 `/chat/completions` 端点，再填写服务实际部署的模型名称。服务不需要密钥时可留空。切换端点不会把原有密钥带到新端点。

If thought blocks aren’t visible, choose **Detailed** in Antigravity’s **Settings → Appearance → Conversation**. In Studio’s thought translation settings, choose **OpenAI-compatible** and enter your service’s URL and model name. For example, a locally served Index-Translate model might use `http://127.0.0.1:8000/v1`; for Ollama, vLLM or OpenRouter, use the model ID served by that instance. Use HTTPS for remote services; HTTP is supported for loopback and private network addresses. Leave the key blank for a keyless service. On a saved endpoint, a blank key field leaves its key unchanged; **Clear Key** removes it.

Selecting or saving a provider doesn’t test it. **Test** sends a fixed sample using the current fields without saving them. Thought text is sent on click by default, or automatically if you turn on Auto mode.

---

## 像素挂件互动速览 / Mascot Interactions

在 **设置 → 趣味动效 → 像素挂件** 中选择 **Clawd**（默认）、**Gemini** 或 **关闭**。两种外观支持相同的互动，切换后立即生效。

Go to **Settings → Motion & Flair → Pixel mascot** and choose **Clawd** (default), **Gemini** or **Off**. Both skins support the same interactions and switch instantly.

| 互动 / Action | 操作方式 / Trigger | 表现 / Behavior |
| --- | --- | --- |
| 轻戳 / Poke | 单击左侧或右侧身体 | 害羞扭头反馈（`poke-left` / `poke-right`） |
| 挠痒 / Tickle | `450ms` 内连点 4 下 | 爆笑踢腿（`tickle`） |
| 拎起 / Pick up | 按住鼠标左键拖拽 | 悬空挣扎，松手轻落（`drag`） |
| 小憩 / Nap | 界面安静 60 秒以上 | 自动打盹（`sleeping`），点击或发消息伸懒腰唤醒（`waking`） |
| 状态跟随 / Live state | AI 思考 / 输出 / 报错 / 完成 | 实时切换对应动作，并在问答卡片或排队栏弹出时主动避让 |

---

## Claude 语义圆点状态速览 / Claude Working Dots States

可在 **设置 → 趣味动效 → Claude 语义圆点**（**Settings → Motion & Flair → Claude Working Dots**）开关。圆点挂载在对话流实时运行状态行左侧（与输入框右上角像素挂件 `mascot` 相互独立、默认共存），通过 `seam → out → hub → in → loop` 状态机在不同动作间平滑过渡；对话空闲、窗口隐藏时零 `requestAnimationFrame` 占用，`prefers-reduced-motion` 下退化为静止姿态。参数化模型与过渡状态机改编自 `sentacraft/corner-dots`（MIT License）。

| 状态 / State | 圆点数 / Dots | 周期 / Period | 动效形态 / Motion | 对应 Antigravity 运行步骤与状态文案 / Triggers |
| --- | --- | --- | --- | --- |
| `think` | 3 | 3.67 s | 3D 俯仰陀螺仪轨道旋转 | `thinking`、输出正文前的 `plannerResponse`、思考折叠头与「已思考 / Thinking」微光状态行 |
| `read` | 3 | 2.00 s | 沿三条 60° 星形轴线伸缩摆动 | `read_file`、`view_file`、`view_file_outline`、`view_code_item`、`read_resource`、`read_url_content` 及阅读/查看/分析文案 |
| `search` | 3 | 0.67 s | 前后景深水平轮播扫描 | `grep_search`、`find_by_name`、`list_dir`、`search_web`、`search_marketplace`、`codegraph_explore`、`list_resources` 及搜索/探索文案 |
| `write` | 3 | 2.00 s | 顺次双跳弹压（键帽式拉伸与着地压缩） | 流式输出中的 `plannerResponse`、`edit_file`、`write_file`、`replace_file_content`、`multi_replace_file_content`、`write_to_file`、`delete_file` 及编写/编辑文案 |
| `code` | 4 | 2.50 s | 2×2 方阵对角圆点弧线换位 | `run_command`、`manage_task`、`command_status`、`terminal_command`、`mcp_*`、`run_workflow`、子代理/蜂群工具及运行/构建/测试文案 |
| `default` | 3 | 1.33 s | 水平景深呼吸脉冲 | `/compact` 会话压缩、通用 `agent-loading` 状态及初始等待兜底 |

> 内部状态同步工具（`update_focus`、`update_steps`、`set_focus`、`todo_list`）不会覆盖当前正在展示的语义状态。
