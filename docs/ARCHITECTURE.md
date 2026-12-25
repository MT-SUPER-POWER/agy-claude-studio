# Architecture & Module Map — Claude Studio (`agy-claude-studio`)

> 本文档是仓库的**架构示意图与逐文件路牌（单一真相源）**，供人类维护者与 AI Agent 快速定位功能对应的源码模块。
>
> **维护约定**：仅在**新增、删除、重命名模块文件**，或**调整零构建装配顺序 / 数据流架构**时同步更新本文档；日常修改模块内部逻辑无需改动本文档。模块完整性与路径有效性由 `npm run test:gates`（`test/gates/repo-hygiene.test.mjs`）自动校验。

---

## 1. 系统架构与数据流

Claude Studio 采用**零构建、零外部 npm 运行时依赖**架构（Node.js `>= 22`），核心分为四条协作链路：

1. **宿主守护与 CDP 注入链路**：Antigravity 原生 MCP 宿主（`plugin/mcp-host.js`）维持单实例守护，由 `src/cdp.js` 按清单实时拼接渲染层 JS / CSS 并通过本地 CDP 注入 Antigravity 渲染进程。守护进程按进程生命周期固定后端模块并经代际漂移守卫检测磁盘版本或后端文件变更，检测到跨代升级后冻结旧守护的配置写入与自动重注入，避免覆盖新版子进程注入结果；同时在 `src/cdp.js` 保留未知配置键并拒绝写入高于当前 `configSchemaVersion` 的配置。
2. **Sidecar 三栏控制室链路**：`sidecars/studio/main.mjs` 注册 HTTP API，在进程启动时通过 `sidecars/studio/server/html-bundle.mjs` 预构建基础 HTML 快照（保留 `data-initial-palette="host"` 占位，每次请求仅替换白名单配色；开发模式可通过 `AGY_STUDIO_DEV_RELOAD=1` 启用已有分片实时刷新），并通过 `sidecars/studio/server/shared.mjs` 固定单代后端模块引用。首帧只注入经过白名单验证的配色名和系统明暗跟随标志，原生主题由窗口桥接同步；对话检查器绑定可确认的前台会话，不以后台运行状态代替选择。配置变更写入 `plugin_data` 后经 `cdp-bridge.mjs` 触发渲染进程热刷新。
3. **升级状态机与过渡链路**：`sidecars/studio/server/upgrade-state.mjs` 维护进程级升级状态机（`ready` → `updating` → `restart_required`），在后端文件落盘后、等待子进程重注入前即进入 `restart_required` 并对写盘、重置、重注入、同步及重复升级接口统一返回机器可读错误码；待重启状态下 `GET /` 直接返回启动时快照的零 JS 静态双语过渡页 `sidecars/studio/index.html`（不触碰新版磁盘分片或配置迁移），已打开页面展示持续待重启横幅与一键重启入口；兼容的纯 UI 更新仅在候选快照完整校验通过后原子切换内存快照。
4. **外围扩展链路**：Stop Hook 手机推送与自动整理（`hooks.json` → `scripts/notify-stop.mjs`）、内置技能（`skills/studio-*`）、多语种词库（`locales/`）与桌面图形安装器（`installer/`：Windows C# 5 与社区维护的 macOS Swift + AppKit 安装器）。

```mermaid
flowchart TD
    subgraph Host["Google Antigravity 宿主"]
        Renderer["渲染进程 DOM / React 界面"]
        SidecarSlot["Sidecar 控制室槽位 (sidecar_sdk)"]
        StopHook["Antigravity Stop Hook"]
    end

    subgraph Data["本地私有数据 (plugin_data, 不入库)"]
        Config["config.json / notify.json / scripts.json / smart-rename.json"]
    end

    subgraph Daemon["守护与零构建装配层"]
        MCP["plugin/mcp-host.js (单实例 MCP 宿主)"]
        Watcher["src/watcher-core.js + src/lifecycle.js"]
        CDP["src/cdp.js (RUNTIME_PARTS + STYLE_PARTS 拼装 / 注入 / 卸载)"]
    end

    subgraph RuntimeAssets["渲染层源码"]
        Cores["src/*-core.js (纯逻辑模块)"]
        RT["src/runtime/*.js (17 个功能域) + src/ui-runtime.js"]
        CSS["src/style.css + src/styles/*.css (14 个样式域)"]
    end

    subgraph Studio["Studio Sidecar 控制室 (sidecars/studio/)"]
        Main["main.mjs (入口与路由)"]
        Server["server/*.mjs"]
        Bundle["server/html-bundle.mjs (单响应 HTML 拼装)"]
        UI["ui/index.template.html + styles/*.css + scripts/*.js"]
        Fallback["index.html (旧进程重启过渡静态页)"]
    end

    subgraph Extra["外围能力"]
        Notify["scripts/notify-stop.mjs · 接收 Stop 与应答"]
        Dispatch["后台 Stop 分发 · 确认内部会话身份"]
        Worker["独立自动整理 worker"]
        Push["原有手机推送 worker"]
        Rename["renameConversation"]
        Skills["skills/studio-* (内置技能)"]
        Locales["locales/*.json (多语种词库)"]
        Installer["installer/ (Windows C# 5 / macOS Swift 安装器)"]
    end

    MCP --> Watcher --> CDP
    Config <--> CDP
    Config <--> Server
    Cores --> CDP
    RT --> CDP
    CSS --> CDP
    CDP -- "CDP 注入 JS/CSS & 热刷新" --> Renderer

    Main --> Server
    Server --> Bundle
    UI --> Bundle
    Bundle -- "单响应 HTML + POST API" --> SidecarSlot
    Server -- "cdp-bridge 热刷新" --> CDP
    Fallback -. "升级后、重启前旧进程兜底" .-> SidecarSlot

    Renderer -- "对话行菜单、当前窗口与已验证 iframe" --> SidecarSlot
    SidecarSlot -- "SDK 认证 POST /api/smart-rename/run" --> Rename
    StopHook --> Notify --> Dispatch
    Dispatch --> Push
    Dispatch --> Worker
    Worker -- "宿主环境完整" --> Rename
    Worker -- "缺少地址或令牌" --> Queue["smart-rename/pending/"]
    Queue -- "Studio Sidecar 异步领取" --> Rename
    Rename --> LS["宿主轨迹、有标签的轻量模型会话、更新源标题、清理临时会话"]
    Config --> Notify
    Locales --> Server
    Installer -. "离线构建与安装" .-> Daemon
```

### 对话重命名

手动路径通过当前行的 `conversation-kebab`、`aria-controls` 和菜单的 `aria-labelledby` 确认目标。选择 AI 重命名时通过宿主的 Escape 处理收起菜单。Dock 按当前窗口的会话与可见槽位选择 Studio iframe，校验槽位 ID、URL 与实际来源，冷启动时按需打开 Studio。iframe 校验父窗口与来源，通过 SDK 发起 POST。手动请求在创建和提交前分别要求原窗口确认一次性请求标识。

共享 Stop Hook 将事件交给后台分发进程后返回 `{}`。后台在记录通知状态前检查标签、已确认的临时 CID 和宿主元数据。创建回执未到时，后台在创建的 25 秒时限内退避复查标签与 CID。已确认的内部事件不分发，身份未决或探测异常的事件只走通知判断。普通事件交给独立的手机推送与整理分支。诊断日志只写入原因代码和时间。

自动 worker 在 Hook 同时提供 LS 地址和 CSRF 令牌时直接执行。缺少任一项时，worker 将 CID、自动模式和原始 Stop 时间原子写入私有目录 `smart-rename/pending/`，不保存令牌或对话内容。队列最多容纳 32 条，有效期 5 分钟，满时保留已有事件并记录 `queue_full`。具备宿主环境的 Studio Sidecar 每 2 秒异步检查一次，每轮串行领取最多 4 条，上一轮未结束时跳过。领取后校验字段、时效和内部会话标记，处理完毕或校验失败即清理。

两路共享按宿主地址和 CID 的跨进程锁，并读取私有 `smart-rename.json` 中的自动模式与标题文案。手动模式在总步数不超过 600 时读取完整轨迹，超过时读取最后 96 步。自动模式要求完整轨迹在 96 步内，且能通过末次输入时间、步数与可用的轨迹 ID 确认设定轮次。创建与提交前均排除旁支、活跃子任务、已有标题和过期轮次。引用附件只提取名称。执行器把提取的短摘要交给带内部标签的轻量模型（`flash_lite`）会话。工具权限沿用宿主设置。生成结果只接受成功完成且轨迹中无工具调用的最终回复。

提交时重读目标和相关设置，再用宿主 `UpdateConversationAnnotations` 的合并模式单独更新标题。采纳与删除前复核唯一标签和单轮提示词。创建前在私有 `smart-rename/creating/` 目录写入源 CID、标签、时间及提示词哈希。迟到 Stop 或 Sidecar 启动时（每次最多 8 条）在原锁下复核并尝试补偿删除。清理意图保留 24 小时，Stop 中转文件保留 1 小时，内部 CID 和自动去重标记保留 30 天，分批过期。活跃任务每轮只读取一次标记目录，在会话列表、轨迹摘要与 CDP 回退间共享内部 CID 集合。

设置面板在进入或重新聚焦时重读私有配置，保留未保存的文案。在线升级期间，旧脚本清单或缺失的后端路由只影响智能重命名设置。配置迁移复用渲染层的全关判断，避免新菜单唤醒原本休眠的窗口。工具栏图标由完整注入和 Dock 缓存提供。轻量刷新脚本达到 3072 UTF-8 字节时，两种 watcher 都改用最新配置完整注入，避免截断用户设置。

### 配额 HUD 与主题

输入区与首页共享 `src/usage-core.js` 的统一配额快照引擎：被动读取宿主 `modelQuotaApi` 与 `userStatus`，按 SHA-256 脱敏账号与配额池标识在同源 `localStorage` 中隔离保存最近 8 个账号快照（无 PII，30 分钟快照 TTL 且按各窗口 `resetTime` 统一过期），并在显式手动刷新时复用原生 View Usage 查询，零自动配额 RPC。

主题选择保留原有 `palette` 值。控制室把「外观」的跟随系统、浅色、深色三项映射到 `palette` 和 `paletteFollowSystem`，一次提交变更的字段。开启 `paletteFollowSystem` 时，主窗口优先读取 Antigravity 当前明暗（无宿主信号时回退系统 `prefers-color-scheme`）并将宿主明暗提示桥接至控制室，不回写固定配色；控制室首帧只接收允许的配色名和跟随标记。选择浅色或深色则独立覆盖。原生模式继续由 Antigravity 提供配色。

### 渲染层配置差量刷新协议 (`RendererConfigDeltaV1`)

- **同代默认基线**：`src/cdp.js` 从 `DEFAULT_CONFIG` 剔除 4 个宿主专用键（`configSchemaVersion`、`autoRelaunchWithCdp`、`exitOnHostClose`、`receivePrerelease`）生成冻结的 `RENDERER_DEFAULTS`。`readRuntimeBundle()` 在拼接 `src/ui-runtime.js` 时将唯一替换点 `/*__AG_CS_RENDERER_DEFAULTS__*/ null` 替换为 `JSON.stringify(RENDERER_DEFAULTS)`（缺失或重复时抛错），使 `computeHash(readRuntimeBundle())` 自动覆盖默认基线变更。
- **独立快照差量与 UTF-8 预算**：`buildRendererConfigDelta()` 生成带 `_d: 1` 与 `codeHash` 的自包含差量，仅携带与基线不同的渲染键（`compactCustomText` 仅在 `compactPreset === 'custom'` 且非空时发送），并保留 C3 显式清空字段（`i18nOptOutSelectors`、`periodicOverride`、`i18nPackOverride`、`i18nPackHash`）；仅当有效钉选列表为空时发送 `pinnedPluginIcons: {}`（精简档亦不剥离）。`buildConfigScriptExpression()` 对详细档与精简档统一按 `< 3072` UTF-8 字节校验，超限返回 `''` 触发完整重注入并清理旧 `__agCsOverrideConfig`，绝不截断用户数据。
- **字段所有权与三层清理**：`src/ui-runtime.js` 的 `decodeRendererDelta()` 同时服务 bootstrap 首挂载、主窗口 `refreshDelta()` 与 `src/sidecar-core.js` 的 Swarm Sidecar 刷新（普通 `refreshConfig()` 保留向后兼容，但遇到含 `_d` 的对象时强制转交 `refreshDelta()`）。解码按默认基线重建全量配置、保留可信 `binding` 与 `codeHash`、`i18nPackOverride` 为空时强制清零 `i18nPackHash`，且绝不泄漏 `_d`、未知键或凭据。`loadSettings()` 与无参 `refreshConfig()` 从文件对比和本地设置中双向过滤 `NON_LOCAL_SETTINGS`（`_d`、`binding`、`codeHash`、`pollIntervalMs`、`pinnedPluginIcons` 及 C3 覆盖字段）。`src/runtime/dock.js` 通过 `reconcileToolbarPluginIcons()` 同步清理配置层、内存 `Map` 与 `localStorage` 三层图标缓存；主窗口全关闭休眠态同样在钉选为空时清除持久缓存，Sidecar 不触碰主窗口缓存。
- **新文档注册启动顺序**：`src/inject.js` 的 `writePageScripts()` 为所有注册到 `Page.addScriptToEvaluateOnNewDocument` 的 bootstrap（含超限回退期）统一注入词法标志 `__agCsWaitForConfig`，在 DOM 已就绪的新文档上将首次 `mount()` 延迟到下一任务（登记到 `__agCsPendingReady`，可被重注入与 `REMOVE_EXPRESSION` 取消），待紧随执行的配置脚本写入 `__agCsOverrideConfig` 后再读取最新配置；当前页面主动 `evaluate(expr)` 仍同步执行并返回 `{ status: 'ok', ... }`。配置脚本执行异常时清除旧 `__agCsOverrideConfig` 并以最新完整配置回退（或明确报错，不返回假 `ok`）；一次性注入 `injectOnce` 同样在执行前清除遗留 override。
- **跨代与 C# 安装器边界**：Windows C# 注入器（`installer/windows/common/CdpClient.cs`）第一阶段维持完整普通配置 `refreshConfig()` 协议；因 Node 端在 `readRuntimeBundle()` 注入默认基线，两者 bundle hash 有意分离，跨代或交接时安全回退到完整重注入。

### 离线图形安装器（Windows & macOS）与发布版本

发布标签校验三处版本声明：`package.json`、`plugin.json` 和 `src/cdp.js` 的 `PLUGIN_VERSION`。构建时，`scripts/build-installer.mjs`（Windows）与 `scripts/build-macos-installer.mjs`（社区维护的 macOS Universal `.dmg`）复用 `scripts/build-common.mjs`，把选定版本写入 ZIP 根目录的 `manifest.json`，以资源名 `AGY_PAYLOAD.zip` 嵌入安装器；与通用插件 ZIP 不同，该资源内没有插件目录前缀。

Windows 外壳（`installer/windows/setup/Program.cs`、`installer/windows/common/CdpClient.cs`）与 macOS 原生 Swift + AppKit 外壳（`installer/macos/common/CdpClient.swift`、`installer/macos/setup/InstallerCore.swift`、`installer/macos/setup/InstallerUI.swift`、`installer/macos/setup/main.swift`）均在解包前动态读取内嵌 `manifest.json` 版本，源码本身不写死版本号；安装器仅部署插件、清理旧版守护/LaunchAgent 并创建携带 `--remote-debugging-port=0` 的启动入口，运行时守护由 `plugin/mcp-host.js` 托管。

### 零构建拼接清单（权威加载顺序）

新增渲染层或控制室模块时，必须同步登记到对应清单（否则不会被装配与打包）：

- 渲染层 JS 清单：`src/cdp.js` → `RUNTIME_PARTS`
- 渲染层 CSS 清单：`src/cdp.js` → `STYLE_PARTS`
- Studio 模板与前端清单：`sidecars/studio/server/html-bundle.mjs` → `STUDIO_TEMPLATE_PATH`、`STUDIO_STYLE_PARTS`、`STUDIO_SCRIPT_PARTS`
- 构建与热同步白名单：`scripts/build-installer.mjs`、`scripts/build-macos-installer.mjs`、`scripts/build-common.mjs`（自动复用 `RUNTIME_PARTS`、`STYLE_PARTS` 并递归收集 `sidecars/studio/`）
- 维护者离线词条检查：`scripts/extract-ui-strings.mjs --bundle <本地包.js>` 只读扫描明确指定的 React JS 包，与简体中文词库及现有匹配规则比较；不执行包代码、不联网，输出待人工核对的 JSON 或 Markdown。它不是安装包运行时资源。

---

## 2. 按功能域快速路牌

改某个功能时，优先按此表直奔对应模块，无需通读整仓：

| 功能域 | 渲染层 JS (`src/`) | 渲染层样式 (`src/`) | Sidecar 后端 (`sidecars/studio/server/`) | Sidecar 前端 (`sidecars/studio/`) |
|---|---|---|---|---|
| 主题配色 / 毛玻璃 / 主框架与首页波纹 | `runtime/theme.js`, `runtime/host-and-home.js`, `ripple-core.js` | `style.css`, `styles/shell-and-home.css`, `styles/glass.css`, `styles/settings.css` | `studio-status.mjs`, `cdp-bridge.mjs` | `ui/styles/theme.css`, `ui/scripts/theme.js` |
| 三栏常驻 Dock 与侧栏协作 | `runtime/dock.js`, `sidecar-core.js` | `styles/dock.css` | `cdp-bridge.mjs` | `ui/styles/navigation.css`, `ui/scripts/tabs.js` |
| 左侧项目与侧栏 Chat | `runtime/left-sidebar.js`, `runtime/dock.js` | `styles/left-sidebar.css` | — | — |
| 输入框布局 / 用量 HUD / 上下文检查 | `runtime/composer-layout.js`, `runtime/composer-hud.js`, `runtime/context-inspector.js`, `usage-core.js` | `styles/composer.css`, `styles/token-hud.css` | `workspace-inspector.mjs`, `workspace-git.mjs` | `ui/styles/inspector.css`, `ui/scripts/inspector.js` |
| 思考强度滑块 / 打字光标 / 底栏 | `runtime/effort.js`, `runtime/caret-and-footer.js`, `effort-core.js` | `styles/effort-and-caret.css` | — | — |
| 元素周期表模型选择器 | `runtime/periodic-selector.js`, `periodic-core.js`, `periodic-sync.js` | `styles/periodic-selector.css` | `sync-apis.mjs` | `ui/scripts/settings-options.js` |
| 像素挂件 / 语义圆点 / 徽章 / 对话美化 | `runtime/mascot-and-badges.js`, `mascot-core.js`, `crab-assets.js`, `gemini-mascot-assets.js`, `corner-dots-core.js` | `styles/mascot-and-conversation.css` | — | `ui/scripts/settings-form.js` |
| 5 语种全局汉化 / 翻译保护 | `runtime/page-translation.js`, `i18n-core.js`, `i18n-locales.js`, `i18n-sync.js` | — | `sync-apis.mjs` | `ui/scripts/localization.js` |
| 思考链 AI 翻译 | `runtime/thought-translation.js`, `ai-translate-core.js` | `styles/thought-translation.css` | `integrations.mjs` | `ui/styles/translation.css`, `ui/scripts/translation.js` |
| 额度感知与自动重试 / 流式步骤 / 对话分叉 | `runtime/quota-retry.js`, `quota-retry-core.js`, `runtime/stream-steps.js`, `stream-steps-core.js`, `fork-core.js` | `styles/quota.css`, `styles/stream-steps-and-fork.css` | `live-tasks.mjs` | `ui/styles/activity.css`, `ui/scripts/live-tasks.js` |
| 文件、图片、插件及文件树右键菜单 / 本地脚本输出 / 手机推送 | `runtime/chat-actions.js`, `runtime/script-output.js`, `scripts-core.js`, `notify-core.js` | `styles/chat-tools.css` | `file-menu.mjs`, `integrations.mjs`, `cdp-bridge.mjs` | `ui/styles/tasks-and-scripts.css`, `ui/scripts/scripts.js`, `ui/scripts/notifications.js` |
| Studio 设置表单 / 在线自更新 / 宿主重拉 | `cdp.js`, `watcher-core.js`, `lifecycle.js` | — | `updater.mjs`, `upgrade-state.mjs`, `host-services.mjs`, `html-bundle.mjs`, `shared.mjs` | `ui/styles/settings-controls.css`, `ui/styles/settings-layout.css`, `ui/styles/responsive.css`, `ui/scripts/settings-state.js`, `ui/scripts/settings-form.js`, `ui/scripts/actions.js`, `ui/scripts/update-and-chrome.js` |

---

## 3. 完整模块清册

### 3.1 核心控制、配置与守护 (`src/` & `plugin/`)

- `src/cdp.js` — CDP 端口发现与注入引擎、`DEFAULT_CONFIG`、`CONFIG_VALIDATORS`、`sanitizeConfig`、`RUNTIME_PARTS`、`STYLE_PARTS`、`REMOVE_EXPRESSION`。
- `src/inject.js` — 手动注入与独立守护入口（`npm run inject` / `npm run launch`）。
- `src/remove.js` — 清理注入内容与停止守护入口（`npm run remove`）。
- `src/lifecycle.js` — 跨平台单实例锁、PID 归属校验、旧版扁平根目录清理。
- `src/watcher-core.js` — 宿主窗口轮询、配置/文件热重载判定逻辑。
- `plugin/mcp-host.js` — Antigravity 原生 MCP 宿主，负责接管单实例 CDP 守护生命周期。

### 3.2 纯逻辑与数据核心 (`src/*-core.js` 等)

- `src/i18n-locales.js` — 多语种元数据、语言回退与本地包路径解析。
- `src/i18n-core.js` — 文本归一化、词库匹配与第三方插件翻译保护过滤。
- `src/i18n-sync.js` — 远端语言包与 `i18n-compat.json` 保护名单同步。
- `src/ai-translate-core.js` — 思考链 AI 翻译请求构造、服务商配置与敏感凭据脱敏。
- `src/sidecar-core.js` — Sidecar 面板协作、三栏 Dock 状态辅助计算。
- `src/usage-core.js` — 首页用量看板、上下文 Token 数据解析与统一配额快照引擎（SHA-256 账号/配额池脱敏隔离、30 分钟快照 TTL 与窗口 `resetTime` 统一过期、按池与窗口时间戳合并、跨周期增量过滤及无 PII `localStorage` 持久化）。
- `src/ripple-core.js` — 首页字符波纹海网格与动画计算。
- `src/mascot-core.js` — Clawd 和 Gemini 共享的情绪与交互状态机。
- `src/crab-assets.js` — Clawd 的 PNG 图集和两种外观共用的静止帧与播放速度。
- `src/gemini-mascot-assets.js` — [Gemini Pixel Cat](https://github.com/MT-SUPER-POWER/gemini-pixel-cat) 离线图集（精确来源版本或上游提交见文件第一行）。升级时查看[上游仓库发行版](https://github.com/MT-SUPER-POWER/gemini-pixel-cat/releases)或对应提交快照，用匹配版本替换即可。播放器沿用 Studio 的状态机，切换外观时保留播放进度。
- `src/corner-dots-core.js` — Claude 六态语义圆点纯数学模型、seam→hub 状态机与 Antigravity 运行步骤映射（改编自 sentacraft/corner-dots，MIT 协议）。
- `src/effort-core.js` — 思考强度档位解析与滑块映射。
- `src/periodic-core.js` — Gemini 4 元素周期表模型元数据、分组与同步提示词。
- `src/periodic-sync.js` — 元素周期表模型清单远程拉取与合并。
- `src/quota-retry-core.js` — 额度池状态读取与自动重试退避状态机。
- `src/stream-steps-core.js` — 流式工具步骤折叠、摘要提取与归类。
- `src/fork-core.js` — 对话分叉提示与跳转数据构造。
- `src/notify-core.js` — Stop Hook 手机推送多通道分发与配置校验。
- `src/smart-rename-core.js` — Node 端私有设置、内部会话身份、宿主步骤摘要、实质轮次判定、标题提示词与清洗。
- `src/scripts-core.js` — 本地脚本工具箱清单读写、参数校验与执行封装。

### 3.3 渲染层功能域 (`src/runtime/*.js` + `src/ui-runtime.js`)

按 `cdp.RUNTIME_PARTS` 加载顺序：

- `src/runtime/theme.js` — 主题调色板、可选系统明暗监听、宿主亮暗态同步与主题变量绑定。
- `src/runtime/host-and-home.js` — 宿主顶栏/壳层适配、首页用量看板与字符波纹海挂载。
- `src/runtime/composer-hud.js` — 输入区上下文用量双环 HUD 与快捷操作胶囊。仅显式刷新时点击当前输入框的宿主指示器；统一承接原生 View Usage 被动读取、手动刷新与跨重启脱敏快照恢复（与 180 秒手动冷却解耦），切换账号或匿名会话时隔离并暂禁旧 `modelQuotaApi` 缓存、中止在途手动刷新，零自动配额 RPC。
- `src/runtime/context-inspector.js` — 对话上下文检查器浮层与 `/compact` / `/btw` 交互协同；主轨迹与子代理摘要共享同版本分析结果并支持圆点独占队列读取取消。
- `src/runtime/mascot-and-badges.js` — 像素挂件渲染、协作模式徽章与对话装饰。语义圆点按主会话、Side Question、Subagent 与侧栏子窗格独立挂载并共享单一 `rAF` 动画循环，排除左栏历史行，丢失本地 ID 时清空旧绑定降级文本并清理独占监听。轮次上下文热力条只使用 `usage-core.js` 从本轮同模型调用或关联步骤提取的 `turnDetails[].ctxMax`，子会话使用对应 Fiber 步骤的窗口与对齐的上下文口径；缺失时隐藏热力线并清除旧提示，不套用当前会话或父会话上限。
- `src/runtime/effort.js` — 思考强度滑块与宿主原生选项同步；通过 `resolveModelEffortContext()` 导出真实多档位/可提交判定与稳定 `contextKey`，供行内徽章与停靠胶囊共享并维护弹窗生命周期。
- `src/runtime/periodic-selector.js` — 元素周期表模型选择器弹窗、编排模式快捷开关/紧凑轨道图标（`syncOrchCompact`），以及停靠推理胶囊（`syncEffortSwitch`，按 `hasRealVariants && canCommitSelection` 守卫并同步隐藏原生档位后缀）。
- `src/runtime/caret-and-footer.js` — 丝滑打字光标、输入框底部信息栏与快捷预设。
- `src/runtime/dock.js` — 独立三栏常驻 Claude Studio 侧栏与防遮挡布局；向左侧扩展区提供已发现的面板入口与仅打开式后备。打开插件侧栏按「现有原生 Tab → 匹配当前会话的 `sidecarLinkBridge` → `extensibility` + Redux Store（校验实时启用/可见状态与明确会话或 Home 草稿范围后派发 `sidePanelV2/setContent` + `sidePanel/setSidePanelOpen`，按需调用 `ensureSidecarStarted`）」依次降级。
- `src/runtime/left-sidebar.js` — 独立项目导引线、空占位折叠，以及实验室 `Chat` 入口（调用宿主内置浏览器面板打开 Gemini 网页版）；仅对识别的原生结构写入私有标记，不搬动宿主 React 节点。
- `src/runtime/composer-layout.js` — 输入框布局、主卡片/会话的像素挂件同步、悬浮胶囊、窄宽适配与底栏统计（含可选 `hudPolish` 与 `cacheTtlHint` 协同）；按 `composer-layout → periodic-selector.syncEffortSwitch → effort.resolveModelEffortContext / openEffortPopover` 顺序在单轮同步内协调停靠胶囊与行内徽章。次级窗格优先按本地会话 ID 统一发起轨迹请求与回包核对；圆点关闭时不触发次级 Fiber 扫描，开启时仅为可见运行行按需补读。原生环读数只写属性；仅对归属明确的手动面板挂载 /compact。程序刷新短暂隐藏自己打开的面板，释放后恢复宿主控制。
- `src/runtime/page-translation.js` — DOM 增量全局汉化与第三方区域保护跳过。
- `src/runtime/thought-translation.js` — 通过 `runtime/stream-steps.js` 的共用面板识别定位思考正文；翻译框与原文节点配对，宿主复用节点时恢复原文。
- `src/runtime/quota-retry.js` — 被动额度展示卡片与限流自动重试交互。
- `src/runtime/stream-steps.js` — 流式步骤折叠条与汇总；只读 Fiber 获取工具分组计数，以 CSS 伪元素展示。时间线启用时可暂时禁用相邻且等效的匿名会话样式表，不移动宿主节点，停用时恢复。
- `src/runtime/chat-actions.js` — 对话本地文件链接右键菜单、灯箱交互、会话 AI 重命名菜单与插件节点边界。
- `src/runtime/script-output.js` — 本地脚本执行结果在对话区的浮层/卡片展示。
- `src/ui-runtime.js` — 精简运行时总编排入口：初始化共享上下文、挂载 17 个功能域并导出 `clearRuntimeDom`。`isAllFeaturesDisabled()` 以父开关判断是否休眠：`nativeContextRing` 等 HUD 偏好不独立唤醒运行时；清理同样适用于 CDP 卸载且控制器已不存在的情况。

### 3.4 渲染层样式表 (`src/style.css` + `src/styles/*.css`)

按 `cdp.STYLE_PARTS` 拼接顺序（遵循无宽范围 `:has()` 与无通配符 `* { scrollbar-width }` 性能红线）：

- `src/style.css` — 基础设计 Token、暖纸/炭黑/Obsidian 调色板与全局基础规则。
- `src/styles/shell-and-home.css` — 窗口壳层、侧边栏与首页波纹海/看板样式。
- `src/styles/composer.css` — 输入框、附件区与快捷预设按钮样式。
- `src/styles/mascot-and-conversation.css` — 像素挂件与消息流排版样式。
- `src/styles/settings.css` — 宿主内设置页美化与控件覆盖样式。
- `src/styles/token-hud.css` — 上下文 Token 双环 HUD 与检查浮层样式。
- `src/styles/effort-and-caret.css` — 思考强度滑块与平滑打字光标样式。
- `src/styles/periodic-selector.css` — 元素周期表网格弹窗与分组配色样式。
- `src/styles/glass.css` — 侧栏与浮层毛玻璃视觉样式。
- `src/styles/chat-tools.css` — 本地文件右键菜单、媒体灯箱与工具浮层样式。
- `src/styles/dock.css` — 独立三栏常驻 Dock 与分屏避让样式。
- `src/styles/left-sidebar.css` — 按作用域和私有标记绘制左侧项目树和侧栏 `Chat` 入口，关闭后恢复原生布局。
- `src/styles/thought-translation.css` — 思考链翻译控件与译文区块样式。
- `src/styles/quota.css` — 额度卡片与重试提示样式。
- `src/styles/stream-steps-and-fork.css` — 流式步骤折叠与对话分叉控件样式。

### 3.5 Sidecar 控制室后端 (`sidecars/studio/main.mjs` + `sidecars/studio/server/*.mjs`)

- `sidecars/studio/main.mjs` — `SidecarApp` 启动入口、启动快照与升级状态机编排、POST API 路由守卫注册与公共导出汇总。
- `sidecars/studio/server/shared.mjs` — 公共路径常量与进程级固定后端模块引用封装。
- `sidecars/studio/server/html-bundle.mjs` — `STUDIO_TEMPLATE_PATH` / `STUDIO_STYLE_PARTS` / `STUDIO_SCRIPT_PARTS` 清单、启动基础快照、白名单配色渲染、原子候选切换与 `readStudioHtml()`。
- `sidecars/studio/server/upgrade-state.mjs` — 进程级升级生命周期状态机（`ready` / `updating` / `restart_required`）与写操作路由守卫。
- `sidecars/studio/server/studio-status.mjs` — 控制室状态汇总（待重启精简态）、配置热保存/重置守卫与宿主重启接口。
- `sidecars/studio/server/cdp-bridge.mjs` — 控制室经 CDP 调用宿主窗口（打开用量面板、发送脚本输出、侧边提问）。
- 「收集未翻译 UI」只在用户点击后发起同源鉴权请求。检查器仅从可确认的宿主界面区域提取合规内容，先排除正文、工作区和第三方保护区，再返回去重后的本地结果；复制和导出不自动上传。
- `sidecars/studio/server/host-services.mjs` — 宿主服务、调试端口与代理环境状态探测。
- `sidecars/studio/server/updater.mjs` — 检查 GitHub Release、执行 Git/ZIP 统一分类在线自更新、回滚完整性判定与 `requiresBackendRestart`。
- `sidecars/studio/server/sync-apis.mjs` — 词库包同步/重置、翻译保护名单同步与元素周期表更新 API。
- `sidecars/studio/server/integrations.mjs` — 脚本工具箱 CRUD/执行、手机推送与思考链 AI 翻译配置及测试 API。
- `sidecars/studio/server/live-tasks.mjs` — 当前会话与后台活跃任务聚合 API。会话列表与 Language Server 轨迹摘要合并，列表不可用时由摘要继续提供任务和子代理，两路 RPC 均不可用时回退到 CDP。各来源统一过滤可确认的内部重命名会话。
- `sidecars/studio/server/workspace-git.mjs` — 工作区 Git 分支、状态与变更读取。
- `sidecars/studio/server/file-menu.mjs` — Node 守护与 Sidecar POST 共用的文件菜单服务：按宿主工作区或已安装插件目录授权；固定工具发现与原生打开 / 复制。
- `sidecars/studio/server/smart-rename.mjs` — 对话智能重命名服务：消费待处理事件、单轮调用轻量模型（`flash_lite`）生成标题、写入 `annotations.title` 并清理临时会话。
- `sidecars/studio/server/workspace-inspector.mjs` — 对话工作区检查器、文件打开与环境操作 API。

### 3.6 Sidecar 控制室前端 (`sidecars/studio/ui/` + `sidecars/studio/index.html`)

- `sidecars/studio/ui/index.template.html` — 控制室三栏单页 HTML 骨架模板。
- `sidecars/studio/index.html` — 零 JS 静态双语重启过渡页（仅服务热更新后尚未重启的旧版 Sidecar 进程）。
- 样式（`sidecars/studio/ui/styles/`，按 `STUDIO_STYLE_PARTS` 顺序）：
  - `sidecars/studio/ui/styles/theme.css` — 控制室亮/暗/Obsidian 主题变量与基础排版。
  - `sidecars/studio/ui/styles/navigation.css` — 顶栏、Tab 导航与状态条样式。
  - `sidecars/studio/ui/styles/settings-controls.css` — 开关、双行下拉、滑块与胶囊 Toast 控件。
  - `sidecars/studio/ui/styles/settings-layout.css` — 窄栏设置分组、附着子项与细分隔线布局。
  - `sidecars/studio/ui/styles/translation.css` — 词库管理与思考链翻译配置区块样式。
  - `sidecars/studio/ui/styles/tasks-and-scripts.css` — 本地脚本工具箱与手机推送表单样式。
  - `sidecars/studio/ui/styles/inspector.css` — 对话检查器与工作区文件列表样式。
  - `sidecars/studio/ui/styles/activity.css` — 活跃任务与状态卡片样式。
  - `sidecars/studio/ui/styles/responsive.css` — 窄栏（`~220px`）断点与自适应样式。
- 脚本（`sidecars/studio/ui/scripts/`，按 `STUDIO_SCRIPT_PARTS` 顺序）：
  - `sidecars/studio/ui/scripts/localization.js` — 控制室多语种 UI 文案字典与切换。
  - `sidecars/studio/ui/scripts/settings-state.js` — 配置状态缓存、分组定义（含非 rail 临时子视图 `fineTune`）、默认值与脏状态跟踪。
  - `sidecars/studio/ui/scripts/tabs.js` — 三栏主 Tab 切换、左侧设置导航与 `fineTune` 临时子视图状态流（`fineTuneOpen` / `fineTuneReturnGroupId` 不持久化至 `collapsedGroups`，进入时保留当前分组、返回时恢复、切换导航或重置时退出）。
  - `sidecars/studio/ui/scripts/theme.js` — 控制室固定配色、跟随系统明暗与宿主原生模式的切换和渲染。
  - `sidecars/studio/ui/scripts/notifications.js` — 毛玻璃胶囊 Toast 提示与友好项名映射。
  - `sidecars/studio/ui/scripts/smart-rename.js` — 自动整理时机控件与 SDK 认证的手动请求接收端。
  - `sidecars/studio/ui/scripts/update-and-chrome.js` — 顶栏检查更新、自更新进度与重启引导。
  - `sidecars/studio/ui/scripts/settings-options.js` — 配色、语言、模型及自定义双行下拉面板。
  - `sidecars/studio/ui/scripts/translation.js` — 词库同步、保护名单与 AI 思考链翻译表单交互。
  - `sidecars/studio/ui/scripts/settings-form.js` — 设置项绑定、条件折叠联动与即时保存。
  - `sidecars/studio/ui/scripts/actions.js` — 重注入、卸载、重置配置与宿主重拉动作。
  - `sidecars/studio/ui/scripts/live-tasks.js` — 对话活跃任务轮询与展示。
  - `sidecars/studio/ui/scripts/scripts.js` — 本地脚本工具箱增删改、运行与发送结果到对话。
  - `sidecars/studio/ui/scripts/inspector.js` — 对话上下文与工作区文件检查器交互。
  - `sidecars/studio/ui/scripts/dock-width.js` — Dock 仅在绑定后测量独立的静态本地化骨架，并通过严格校验父窗口和来源的消息通道上报 CSS 像素宽度；原生窄栏仍使用 CSS 回退。

### 3.7 测试夹具与卫生门禁 (`test/`)

- `test/helpers/mock-dom.mjs` — 轻量 DOM / 样式 / 窗口夹具，供渲染层单测复用。
- `test/helpers/studio-server-source.mjs` — 读取合并后的 Sidecar 服务端源码供静态契约断言使用。
- `test/helpers/passive-quota-sandbox.mjs` — 被动额度读取沙箱夹具。
- `test/helpers/run-fast-tests.mjs` — `npm run test:fast` 快速子集运行器（跳过重型编译/长耗时测试）。
- `test/gates/repo-hygiene.test.mjs` — `npm run test:gates` 仓库卫生门禁（根目录白名单、测试命名规范、3 处发布版本一致性、README 链接、零构建清单与 CSS 性能红线、架构路牌防漂移校验）。
