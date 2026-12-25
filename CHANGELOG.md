# Changelog

All notable changes to **Claude Studio (`agy-claude-studio`)** and its upstream base **AGY Claude Style (`0DNANCY/agy-claude-style`)** are documented in this file.

## [v2.8.0-beta.1] - 2026-12-25

> [中文](#v280-beta1-更新亮点) · [English](#whats-new-in-v280-beta1)

### v2.8.0-beta.1 更新亮点

- **同步上游 `v2.8.0` 基线**。在保留本地 macOS 原生安装包（`.dmg`）、Homebrew 双轨分流、多宿主 CDP 端口隔离与后台防抢焦点修复等定制能力的同时，对齐上游 `v2.8.0` 全部更新。
- **节日限时像素圣诞帽与像素伙伴更新**。Clawd 与 Gemini 像素猫在节日窗口内支持逐帧跟随的像素圣诞帽彩蛋，点击可触发互动动效与粒子。
- **周期表编排与独立 `/compact` 胶囊**。周期表「编排」页签新增规划模型与思考强度直选及原生模型设置跳转入口；`/compact` 快捷按钮解耦为停靠在上下文圆环旁的独立动效胶囊。
- **设置层级收拢与官方多语言退役预告**。整合控制室设置层级与底部「细节微调清单」子视图，默认开启 HUD 精简视觉、侧边栏树导引与后台完成数提示并保留全关休眠保护；在「语言与翻译」顶部新增官方多语言支持与宿主界面汉化退役预告横幅。
- **翻译、侧栏与用量缓存稳定性修复**。同步长思考摘要翻译的动态超时、分片并发、长文本模型路由与取消机制，常驻三栏 Dock 下隐藏重复原生 `Claude Studio` 辅助标签页，修复置顶分组或滚动时侧边栏 `Chat` 入口消失，并在跨代升级冻结态下放行只读用量历史与会话列表读取。
- **仓库卫生清理**。移除未使用的空 `pnpm-lock.yaml`，确保根目录卫生门禁与 CI 全绿通过。

---

### What's New in v2.8.0-beta.1

- **Sync upstream `v2.8.0` baseline.** Integrates the full upstream `v2.8.0` release while preserving fork customizations including the native macOS `.dmg` installer, Homebrew dual-channel automation, multi-host CDP port isolation, and background focus-stealing guards.
- **Seasonal pixel Santa hat and companion updates.** Adds a frame-locked pixel Santa hat easter egg for both Clawd and Gemini during the holiday window with click reactions and particles.
- **Periodic Table Orchestrator controls and standalone `/compact` capsule.** Adds direct planner model and thinking effort selection plus a native Models settings link in the Orchestrator tab, and decouples `/compact` into a ring-docked animated icon capsule.
- **Settings consolidation and official i18n retirement notice.** Streamlines the Studio settings hierarchy with a bottom Fine-Tuning checklist, enables HUD visual polish, sidebar tree guides, and background unread badge by default with full dormancy protection, and adds the official localization retirement notice banner under Language & Translation.
- **Translation, Dock, sidebar, and usage cache fixes.** Brings length-scaled timeouts, chunked concurrency, long-text model routing, and cancellation for thought summary translation, hides the redundant native `Claude Studio` aux tab while the Dock is pinned, fixes missing sidebar `Chat` entry under pinned groups or scrolling, and permits read-only usage/conversation-list reads during cross-generation upgrade freezes.
- **Repository hygiene cleanup.** Removes the unused empty `pnpm-lock.yaml` to satisfy root-directory hygiene checks and keep CI green.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.7.1-beta.0...v2.8.0-beta.1)

---

## [v2.8.0 (Upstream)] - 2026-12-25

> [中文](#v280-更新亮点) · [English](#whats-new-in-v280)

### v2.8.0 更新亮点

`v2.8.0` 带来全新的像素伙伴与交互打磨：新增可选像素挂件 **Gemini 像素猫**（[#58](https://github.com/eosglyph/agy-claude-studio/pull/58)）与跨年限时像素圣诞帽彩蛋；周期表「编排」页签新增规划模型与思考强度直选；将 `/compact` 快捷按钮解耦为停靠在上下文圆环旁的独立动效胶囊；重构控制室设置层级并收拢 12 项低频微调进「细节微调清单」；同步修复长思考摘要翻译超时、Antigravity `v2.42+` 插件侧栏打开兜底（[#59](https://github.com/eosglyph/agy-claude-studio/pull/59)）、智能自动重命名队列可靠性（[#54](https://github.com/eosglyph/agy-claude-studio/pull/54)）、常驻侧栏重复标签页及侧栏置顶分组下 Chat 入口消失等问题。

#### 新功能

- **新增可选像素挂件「Gemini 像素猫」（[#58](https://github.com/eosglyph/agy-claude-studio/pull/58)）**：在「设置 → 趣味动效 → 像素挂件」提供 **Clawd / Gemini / 关闭** 三选一分段切换，附带完整待机、思考、打字与跳跃像素动画（默认仍为 Clawd，感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#58](https://github.com/eosglyph/agy-claude-studio/pull/58)）。
- **节日限时彩蛋：像素圣诞帽**：在官方同一节日窗口（2026 年 12 月至 2027 年 1 月 1 日）内，Clawd 与 Gemini 像素猫均会戴上原创像素风圣诞帽并随跳跃、打字、睡觉等动作逐帧跟随，点击帽子可触发趣味跳动与节日粒子且不会消失。
- **周期表「编排」页签增强**：在元素周期表编排视图中可直接切换规划模型与思考强度，只读展示执行模型池，并集成「前往原生设置 ↗」直达 Antigravity 模型配置页。
- **独立 `/compact` 动效胶囊**：将一键压缩入口从顶部统计条解耦为停靠在上下文圆环旁的一体化图标胶囊，支持低上下文呼吸提醒、压缩动效与草稿保护抖动，并可在设置中独立开关。
- **控制室设置层级精简与「细节微调清单」**：将 5 项视觉动效统一归位至「趣味动效」，把 12 项低频细调收拢进底部独立的「细节微调清单」子视图；默认开启 HUD 精简视觉、侧边栏项目树导引与后台完成数提示，并完整保留全关休眠保护。

#### 优化与调整

- **官方多语言支持与界面汉化退役预告**：在控制室「语言与翻译」顶部新增退役预告横幅（未读时在「语言」导航角标以红色 `!` 提醒，查看后自动消隐），说明 Antigravity 现已支持官方多语言界面，后续版本将逐步退役宿主界面汉化与词库，仅保留插件自身面板与插件市场按需翻译。
- **元素周期表 Carbon / Neon 简介与模型匹配对齐（[#53](https://github.com/eosglyph/agy-claude-studio/issues/53)）**：同步 Google AI Studio 最新模型介绍文案，补齐模型 ID 精准匹配，授权账号启用 Titanium 时可自动点亮卡片。

#### 问题修复

- **修复长思考摘要翻译超时与中断问题并支持长文本模型路由**：新增 AI Studio / OpenAI 长文本模型显式配置（≥ 1500 字自动切换）、按正文长度自适应的动态超时预算、超 4200 字双并发段落保序分片、超长截断提示、切页/关闭时主动取消在途请求及细粒度错误归因。
- **修复常驻三栏 Dock 生效时中间栏重复显示 `Claude Studio` 原生标签页**：常驻侧栏激活期间自动隐藏中间辅助栏中不可点击的重复 `Claude Studio` 标签与空白新标签页下的孤立 `+` 按钮，在关闭常驻、窄窗降级或卸载插件时完整还原。
- **修复侧边栏存在「已置顶」区块或滚动时 `Chat` 入口消失**：优化左侧栏导航插槽定位逻辑，不再依赖 `Projects` 标题可见性，确保有置顶会话或列表滚动时仍稳定展示。
- **修复 Antigravity `v2.42+` 插件侧栏打开兼容性（[#59](https://github.com/eosglyph/agy-claude-studio/pull/59)）**：适配新版宿主侧栏路由兜底机制，加固会话过渡期与不可启动插件的安全拦截，确保常驻侧栏与顶栏钉选插件稳定打开（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#59](https://github.com/eosglyph/agy-claude-studio/pull/59)）。
- **修复智能自动重命名在无宿主凭据场景下丢单问题（[#54](https://github.com/eosglyph/agy-claude-studio/pull/54)）**：新增 5 分钟本地待处理队列与多窗口跨宿主安全重试机制，统一采用中性「轻量模型」文案提示，避免 Hook 触发时因环境未就绪漏掉自动命名（感谢 [@Purfeather](https://github.com/Purfeather) 贡献 [#54](https://github.com/Purfeather)）。
- **修复升级或热注入未重启前首页用量回退为残缺缓存**：在跨代冻结态下安全放行只读的历史用量与会话列表读取（继续阻断一切写盘操作），并在磁盘回填后同步刷新当前窗口本地镜像。
- **修复宿主原生圣诞帽容器被误抬高**：排除 Antigravity 原生节日帽容器免受待发送队列留白影响，并在官方节日抽屉展开时自动暂避像素挂件。

---

### What's New in v2.8.0

`v2.8.0` brings new companion polish and workflow controls: an optional **Gemini Pixel Cat** mascot ([#58](https://github.com/eosglyph/agy-claude-studio/pull/58)) with a seasonal pixel Santa hat easter egg, an upgraded Periodic Table **Orchestrator** planner picker, a ring-docked icon-only `/compact` capsule decoupled from the top bar, and a streamlined Settings hierarchy with a bottom **Fine-Tuning** checklist—alongside fixes for long thought translation timeouts, Antigravity `v2.42+` sidecar panel routing ([#59](https://github.com/eosglyph/agy-claude-studio/pull/59)), Smart Auto-Rename offline queuing ([#54](https://github.com/eosglyph/agy-claude-studio/pull/54)), duplicate Dock aux tabs, and pinned-sidebar Chat navigation.

#### New Features

- **Optional Gemini Pixel Cat Companion ([#58](https://github.com/eosglyph/agy-claude-studio/pull/58))**: Adds a 3-way **Clawd / Gemini / Off** selector under **Settings → Motion & Flair** with full idle, thinking, typing, and jumping animations while keeping Clawd as the default (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#58](https://github.com/eosglyph/agy-claude-studio/pull/58)).
- **Seasonal Pixel Santa Hat Easter Egg**: Throughout the official holiday window (Dec 2026 – Jan 1, 2027), both Clawd and Gemini wear an original pixel Santa hat that tracks jumps, typing, and sleeping frame-by-frame, reacts to clicks with a wiggle and festive particles, and never dismisses.
- **Periodic Table Orchestrator Planner Controls**: Switch the Orchestrator planner model and thinking effort directly inside the Periodic Table, inspect the executor pool, and jump straight to Antigravity's native Models settings via a 1-click link.
- **Standalone Ring-Docked `/compact` Capsule**: Decouples one-click `/compact` from the top bar into an animated icon capsule docked beside the context ring, complete with low-context breathing cues, draft-protection shake, and its own toggle.
- **Streamlined Settings Hierarchy & Fine-Tuning Checklist**: Consolidates 5 visual-feedback toggles under **Motion & Flair**, tucks 12 granular tweaks into a dedicated bottom **Fine-Tuning** subview, enables HUD visual polish, sidebar tree guides, and background unread badge by default, and preserves dormancy protection.

#### Improvements

- **Official i18n Retirement Notice**: Adds a top notice banner in **Settings → Language & Translation** (with a one-time unseen red `!` badge on the Language rail icon) explaining that Antigravity now supports native localization and host UI translation/packs are planned for gradual retirement while keeping Studio's own panels and on-demand marketplace translation.
- **Periodic Table Copy & Model Matching Alignment ([#53](https://github.com/eosglyph/agy-claude-studio/issues/53))**: Aligns built-in Carbon and Neon descriptions with the latest Google AI Studio model docs, completes model ID matching, and activates Titanium for authorized accounts.

#### Bug Fixes

- **Fix Long Thought Summary Translation Timeouts & Add Long-Text Model Routing**: Adds explicit long-text model configuration for AI Studio and OpenAI (auto-routed at ≥ 1,500 chars), length-scaled timeouts, ordered 2-way concurrent chunking above 4,200 chars, truncation notes, in-flight cancellation, and clearer error attribution.
- **Hide Redundant Native `Claude Studio` Aux Tab While Dock Is Pinned**: Automatically hides the unclickable duplicate `Claude Studio` aux tab (and lone `+` button on blank new-tab views) while the 3-column Studio Dock is active, restoring them cleanly on disable, narrow fallback, or uninstall.
- **Fix Missing Sidebar `Chat` Entry With Pinned Conversations or Scrolling**: Anchors the left-sidebar navigation slot to the conversation list container instead of relying on the scrolled `Projects` heading.
- **Fix Antigravity `v2.42+` Sidecar Panel Fallback Opening ([#59](https://github.com/eosglyph/agy-claude-studio/pull/59))**: Adds fallback panel routing for newer Antigravity hosts with stricter transition-state and plugin-visibility guards so Studio and pinned toolbar plugins open reliably (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#59](https://github.com/eosglyph/agy-claude-studio/pull/59)).
- **Fix Smart Auto-Rename Reliability Without Host Credentials ([#54](https://github.com/eosglyph/agy-claude-studio/pull/54))**: Queues eligible rename stops locally for up to 5 minutes with multi-host retry hardening and neutral lightweight-model copy so background completions are not dropped when credentials are unavailable (thanks to [@Purfeather](https://github.com/Purfeather) in [#54](https://github.com/Purfeather)).
- **Fix Home Usage Cache Falling Back to Partial Records Before Restart**: Safely allows read-only usage and conversation list reads during cross-generation upgrade freezes (while keeping disk writes blocked) and mirrors hydrated disk history into local window storage.
- **Fix Host Holiday Hat Clearance**: Prevents queued-message spacing from lifting Antigravity's native holiday hat container and tucks the mascot cleanly while the native holiday drawer is open.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.7.1...v2.8.0

---

## [v2.7.1-beta.1] - 2026-12-21

> [中文](#v271-beta1-更新亮点) · [English](#whats-new-in-v271-beta1)

### v2.7.1-beta.1 更新亮点

- **修复顶栏钉选插件无法打开侧边栏（上游 PR #59）**。当 Antigravity 宿主未挂载旧版 `resolveSidecarLink` / `onSidecarLinkClick` bridge（例如 Home 页或无 Markdown 消息流的页面）时，改为通过 `extensibility` provider 与 Redux `store`（`sidePanelV2/setContent` + `sidePanel/setSidePanelOpen`）打开对应侧边栏，并区分对话页 `cascadeId` 与 Home 页 `draft` scope；未启动的 sidecar 自动触发 `ensureSidecarStarted`，已禁用或无 Web UI 的插件会被拦截。
- **可选 Gemini 像素伙伴**。新增 Gemini 像素猫作为可选桌面伙伴选项，接入发布资源并优化耳型、打字、摇尾、跳跃、侧影、爪势与思考动画细节。
- **后台防抢焦点修复**。避免后台窗口的 Dock、Studio 面板与自动展开逻辑在未聚焦或不可见状态下抢占焦点。
- **macOS 安装与 CDP 隔离改进**。整理 `installer/{windows,macos}/{common,setup}` 对称目录与 `build:installer` 平台脚本，优先安装启动器到 `/Applications`（回退 `~/Applications`），将 Dock 设为按需追加且不覆盖现有项，修复更新/重装文案与两行提示截断，默认构建输出到 `dist/`，并完善 macOS 多端口 CDP 隔离与安全重启。

---

### What's New in v2.7.1-beta.1

- **Fix pinned toolbar plugins failing to open the side panel (Upstream PR #59).** When the host has not mounted the legacy `resolveSidecarLink` / `onSidecarLinkClick` bridge (such as on Home or conversations without Markdown messages), fall back to the `extensibility` provider and Redux `store` (`sidePanelV2/setContent` + `sidePanel/setSidePanelOpen`), handling both `cascadeId` and Home `draft` scopes, starting lazy sidecars via `ensureSidecarStarted`, and rejecting disabled or non-Web-UI sidecars.
- **Optional Gemini pixel companion.** Adds Gemini as an optional pixel companion using the release asset, with refined ears, typing, tail, jumping, shadows, paw gestures, and thinking animations.
- **Background focus-stealing fix.** Prevents background dock, Studio, and auto-expand actions from stealing focus when a window is unfocused or hidden.
- **macOS installer and CDP isolation updates.** Organizes symmetric `installer/{windows,macos}/{common,setup}` layouts and per-platform `build:installer` scripts, prefers `/Applications` with `~/Applications` fallback for the macOS launcher, makes Dock addition opt-in and non-destructive, separates update/reinstall labels, fixes 2-line hint clipping, outputs builds to `dist/`, and hardens macOS multi-port CDP isolation and safe relaunch.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.7.1-beta.0...v2.7.1-beta.1)

---

## [v2.7.1-beta.0] - 2026-12-19

> [中文](#v271-beta0-更新亮点) · [English](#whats-new-in-v271-beta0)

### v2.7.1-beta.0 更新亮点

- **同步上游 `v2.7.0` / `v2.7.1` 及 `dev` 增量更新**。保持本地 macOS 原生安装包（`.dmg`）、Homebrew 双轨分流与多端口 CDP 隔离等定制能力的同时，对齐上游最新基线。
- **多窗格 `workingDots` 加固同步（上游 PR #52）**。同步上游在合并 PR #52 时补充的 ID 隔离、去重、共享子读取防死锁、延迟回退/取消逻辑、通用窗格显现监听及卸载清理加固。
- **Antigravity `v2.42.0` 适配与官方界面翻译自动退让**。检测到宿主启用非英文官方 UI 时自动退让宿主界面翻译，避免冲突，同时保留 Studio 面板与按需 AI 翻译；更新四语言离线词库并切换更新日志抓取至官方 Markdown 源。
- **Gemini 元素周期表适配（上游 Issue #53）**。支持无主版本号的 Gemini 命名，新增 Helium 与 Titanium 元素卡片，为已退役的 Argon 增加退役样式，对齐 Carbon/Neon 描述与 `modelId` 匹配并同步 AI Studio 元数据抓取。
- **手机推送耗时与重复通知修复**。长对话改用有界倒序扫描定位本轮用户输入，隔离闲置数小时后的异步唤醒，加固多进程去重，并将超过 1 小时的任务耗时格式化为 `XhYm`。

---

### What's New in v2.7.1-beta.0

- **Upstream `v2.7.0` / `v2.7.1` and `dev` baseline sync.** Syncs the latest upstream changes while preserving local macOS native installer (`.dmg`), Homebrew dual-channel cask automation, and multi-port CDP isolation customizations.
- **Multi-pane `workingDots` hardening (Upstream PR #52).** Integrates upstream hardening for scope-local ID isolation, deduplication, shared child-read deadlock prevention, lazy fallback/cancellation, generic pane unhide observation, and teardown cleanup.
- **Antigravity `v2.42.0` support and automatic official i18n yield.** Automatically yields host UI translation when Antigravity runs a non-English official UI while keeping Studio panels and on-demand translation intact, updates all four offline locale packs, and switches changelog fetching to the official Markdown source.
- **Gemini Periodic Table updates (Upstream Issue #53).** Adds support for unversioned Gemini element names, adds Helium and Titanium tiles, applies retired styling for deprecated Argon, aligns Carbon/Neon descriptions and `modelId` matching, and updates AI Studio metadata sync.
- **Push notification duration drift and deduplication fixes.** Uses bounded backward transcript scanning to locate current-turn input in long conversations, tracks idle boundaries across delayed async wakes, hardens cross-process deduplication, and formats >=1h durations as `XhYm`.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.6...v2.7.1-beta.0)

---

## [v2.7.1 (Upstream)] - 2026-12-19

> [中文](#v271-更新亮点) · [English](#whats-new-in-v271)

### v2.7.1 更新亮点

`v2.7.1` 是一个聚焦日常体验的修复版本：适配 Gemini 元素周期表新模型命名与新增元素（Helium / Titanium）及退役 Argon 展示样式（[#53](https://github.com/eosglyph/agy-claude-studio/issues/53)），并彻底修复长对话续聊与闲置唤醒场景下手机推送任务耗时飙升至几百分钟的统计异常。

#### 问题修复

- **修复 Gemini 元素周期表适配新模型命名与新增元素（[#53](https://github.com/eosglyph/agy-claude-studio/issues/53)）**：支持不带主版本号的 Gemini 模型命名，新增 Helium 与 Titanium 元素卡片，为已退役的 Argon 补充柔和退役样式与标识，并同步更新 AI Studio 模型元数据抓取。
- **修复手机推送任务耗时显示几百分钟与重复推送异常**：长单轮对话中改用有界倒序回扫精准定位本轮用户输入，不再因日志截断回退到整段会话总时长；独立记录会话空闲边界以隔离闲置数小时后的异步唤醒，并加固多进程并发去重与重复事件过滤。
- **优化超 1 小时任务耗时展示格式**：手机推送标题中达到或超过 1 小时的任务耗时改以 `XhYm`（如 `1h5m`）简洁展示，不足 1 小时保持 `XmYs` / `Xs`。

---

### What's New in v2.7.1

`v2.7.1` is a focused bug-fix release adapting the Gemini periodic model selector to unversioned model names, new Helium and Titanium elements, and retired Argon styling ([#53](https://github.com/eosglyph/agy-claude-studio/issues/53)), while fixing inflated multi-hundred-minute durations and duplicate stops in mobile push notifications.

#### Bug Fixes

- **Adapt Periodic Table to Unversioned Gemini Models & New Elements ([#53](https://github.com/eosglyph/agy-claude-studio/issues/53))**: Supports unversioned Gemini element names, adds Helium and Titanium tiles, applies retired styling for deprecated Argon, and updates AI Studio spec syncing.
- **Fix Inflated Multi-Hundred-Minute Push Notification Durations & Duplicate Stops**: Uses bounded backward scanning to locate the current turn's input in long conversations instead of falling back to whole-session span, tracks per-conversation idle boundaries to isolate delayed async wakes, and hardens cross-process cooldown claiming and duplicate-stop suppression.
- **Format Long Push Durations as `XhYm`**: Displays task durations of 1 hour or longer as `XhYm` (e.g. `1h5m`) in notification titles while keeping sub-hour runs as `XmYs` / `Xs`.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.7.0...v2.7.1

---

## [v2.7.0 (Upstream)] - 2026-12-19

> [中文](#v270-更新亮点) · [English](#whats-new-in-v270)

### v2.7.0 更新亮点

`v2.7.0` 是一次覆盖主题外观、多窗格动效、配额快照、在线升级体验与 Antigravity `v2.42.0` 适配的综合版本：拆分「主题」与「外观（跟随系统 / 浅色 / 深色）」（[#47](https://github.com/eosglyph/agy-claude-studio/pull/47)），新增每轮底部热力条独立开关与上下文占比模式（[#50](https://github.com/eosglyph/agy-claude-studio/pull/50)）、多窗格语义圆点独立动效与 Remote Orchestrator 轨道图标（[#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)），上线升级更新说明弹窗、常驻顶栏升级胶囊与待重启防混跑保护，并在 Antigravity 开启官方多语种界面时自动避让；同步统一双圈 HUD 配额快照留存与过期作废机制（[#45](https://github.com/eosglyph/agy-claude-studio/issues/45)），修复非 Git 环境在线更新超时（[#49](https://github.com/eosglyph/agy-claude-studio/issues/49)）及多项稳定性问题。

#### 新功能

- **主题与外观分离并支持跟随系统明暗（[#47](https://github.com/eosglyph/agy-claude-studio/pull/47)）**：控制室拆分为「主题（Claude / 黑曜石 / 原生）」与「外观（跟随系统 / 浅色 / 深色）」，跟随模式下优先同步 Antigravity 宿主明暗并回退系统外观（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#47](https://github.com/eosglyph/agy-claude-studio/pull/47)）。
- **每轮底部热力条独立开关与上下文占比模式（[#50](https://github.com/eosglyph/agy-claude-studio/pull/50)）**：将热力条从 HUD 精致样式拆出为独立开关并收拢至轮次统计抽屉，新增「上下文占比」模式直观呈现单轮相对模型窗口的占用比例（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#50](https://github.com/eosglyph/agy-claude-studio/pull/50)）。
- **多窗格语义圆点独立动效与 Remote Orchestrator 轨道图标（[#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)）**：Claude 六态语义圆点现支持在主会话、`/btw` 旁支问题、子代理与侧栏 Swarm 窗格中独立运行显示，并为 Remote Orchestrator 触发器及模型菜单补齐轨道图标（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)）。
- **升级更新说明弹窗、常驻顶栏升级胶囊与待重启横幅**：点击升级前先弹窗展示当前语种的更新要点，常驻三栏模式下升级胶囊自动上提至最顶栏防止标题截断；升级后持续显示待重启提示与一键重启入口，防止新旧版本混跑。
- **适配 Antigravity `v2.42.0` 与官方界面多语种自动避让**：检测到 Antigravity 开启官方非英文界面时自动礼让宿主正文翻译，同时保留控制室界面与按需翻译能力并在设置页注明状态；4 语种离线词库同步升级至 `v2.42.0`（累计 2,840 条静态词条、229 条动态规则）。

#### 优化与调整

- **双圈 HUD 配额快照留存与过期作废统一机制（[#45](https://github.com/eosglyph/agy-claude-studio/issues/45)）**：统一「查看用量」被动快照与手动刷新缓存并按账号哈希隔离，各周期窗口到期后自动作废不再展示陈旧余量，冷启动与重启后可展示快照新鲜度与余量变化，且始终不触发任何隐式自动配额请求。
- **后台终端完成通知图标与轮次徽章稳定展示**：为后台终端任务完成通知补齐单色线条图标（涵盖非零退出码完成行），并消除多步思考切换期间的轮次徽章闪现。
- **Windows 安装器与重启脚本安全加固**：升级过程改为预解压原子替换并新增硬链接防护与官方/个人自定义脚本哈希区分，重启脚本完整兼容含中文与特殊字符的路径。

#### 问题修复

- **修复非 Git 安装环境一键更新下载超时（[#49](https://github.com/eosglyph/agy-claude-studio/issues/49)）**：在线更新优先下载经 SHA256 校验的精简插件 ZIP 包（缺包时自动回退源码包），升级为流式空闲超时与总超时双控，显著降低弱网更新失败率。
- **修复紧凑编排模型标签裁切与轮次统计条错位（[#46](https://github.com/eosglyph/agy-claude-studio/pull/46), [#48](https://github.com/eosglyph/agy-claude-studio/pull/48)）**：修复紧凑编排模式下模型名称下沿被裁切的问题，并保证轮次统计条在后续内容追加后始终锚定在轮次末尾（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#46](https://github.com/eosglyph/agy-claude-studio/pull/46), [#48](https://github.com/eosglyph/agy-claude-studio/pull/48)）。
- **修复手机推送子会话误报与 `/btw` 旁支删除刷新延迟**：「仅推送主会话」现通过宿主状态准确识别并静默子代理、Swarm 与 `/btw` 通知，同时保留分叉主会话提醒；删除 `/btw` 旁支或子会话时右侧栏可更快自动刷新同步。
- **修复更新日志工具缺少版本明细与分叉父缓存滞后统计偏差**：更新日志抓取脚本切至官方 Markdown 日志源，恢复最新版本完整改进与修复明细及 `--all` 全量展开；修正分叉会话在父会话缓存滞后时的首页用量计算偏差。

---

### What's New in v2.7.0

`v2.7.0` brings decoupled theme and appearance controls ([#47](https://github.com/eosglyph/agy-claude-studio/pull/47)), configurable per-turn heat bars with context-ratio mode ([#50](https://github.com/eosglyph/agy-claude-studio/pull/50)), independent multi-pane working dots and Remote Orchestrator orbit icons ([#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)), an in-app upgrade release-notes modal with restart-guard protection, and Antigravity `v2.42.0` support with automatic official i18n yielding—alongside unified quota snapshot retention and expiry ([#45](https://github.com/eosglyph/agy-claude-studio/issues/45)), slim ZIP self-update reliability ([#49](https://github.com/eosglyph/agy-claude-studio/issues/49)), and installer hardening.

#### New Features

- **Separate Theme & Appearance with System Sync ([#47](https://github.com/eosglyph/agy-claude-studio/pull/47))**: Splits Studio appearance into **Theme** (Claude / Obsidian / Native) and **Appearance** (Follow System / Light / Dark), syncing with Antigravity's host theme first and falling back to OS preference (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#47](https://github.com/eosglyph/agy-claude-studio/pull/47)).
- **Configurable Per-Turn Heat Bar & Context-Ratio Mode ([#50](https://github.com/eosglyph/agy-claude-studio/pull/50))**: Extracts the per-turn heat bar into its own toggle inside the Turn Stats drawer and adds a **Context** mode showing each turn's share of the model context window (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#50](https://github.com/eosglyph/agy-claude-studio/pull/50)).
- **Multi-Pane Working Dots & Remote Orchestrator Orbit Icon ([#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52))**: Attaches 6-state semantic working dots independently across main chat, `/btw` side questions, subagent views, and docked Swarm panes, and adds the orbit icon to Remote Orchestrator triggers and model menus (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#51](https://github.com/eosglyph/agy-claude-studio/pull/51), [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)).
- **Upgrade Release-Notes Modal, Dock Header Pill & Pending-Restart Guard**: Shows localized release highlights before upgrading, promotes the upgrade pill to the top dock header when docked to prevent title clipping, and keeps a persistent pending-restart banner with one-click relaunch to avoid mixed-version runs.
- **Antigravity `v2.42.0` Support & Automatic Official i18n Yield**: Automatically yields host UI translation when Antigravity enables a non-English official UI while keeping Studio panels and on-demand translation available, with an explanatory note in Settings and updated 4-locale offline packs (2,840 entries, 229 rules).

#### Improvements

- **Unified Account-Isolated Quota Snapshot Retention & Expiry ([#45](https://github.com/eosglyph/agy-claude-studio/issues/45))**: Unifies manual refreshes and passive quota snapshots with hashed per-account isolation, expires individual windows automatically past reset time without showing stale remainders, displays freshness and deltas across restarts, and never triggers implicit quota requests.
- **Background Terminal Step Icons & Stable Turn Badges**: Adds monochrome terminal icons for completed background task notifications (including non-zero exit codes) and prevents mid-turn badge flicker between multi-step transitions.
- **Windows Installer & Relaunch Hardening**: Upgrades installer writes to pre-staged atomic replacement with hardlink protection and hash-tracked official vs. custom ops scripts, plus Unicode-safe Windows relaunch handling.

#### Bug Fixes

- **Fix One-Click Update Download Timeouts on Non-Git Installs ([#49](https://github.com/eosglyph/agy-claude-studio/issues/49))**: Prefers the SHA256-verified slim plugin ZIP from GitHub Releases (falling back to source tarball when absent) with streaming idle and total timeouts for reliable updates on slower connections.
- **Fix Compact Model Label Clipping & Turn Stats Anchoring ([#46](https://github.com/eosglyph/agy-claude-studio/pull/46), [#48](https://github.com/eosglyph/agy-claude-studio/pull/48))**: Prevents descender clipping on compact orchestrator model labels and keeps per-turn stats bars anchored at the bottom when trailing cards appear (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#46](https://github.com/eosglyph/agy-claude-studio/pull/46), [#48](https://github.com/eosglyph/agy-claude-studio/pull/48)).
- **Fix Subagent Push Notification Filtering & `/btw` Deletion Refresh Lag**: Uses host session state so **Main session only** accurately silences subagent, Swarm, and `/btw` notifications while keeping forked main chats, and speeds up sidebar refresh after deleting side questions or sub-conversations.
- **Fix Changelog Fetcher Missing Details & Lagging Fork Parent Rollups**: Switches the changelog helper to Antigravity's official Markdown source to restore full latest-release details and `--all` output, and corrects Home fork usage rollups when the parent cache lags behind.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.6.0...v2.7.0

---

## [v2.6.0-beta.6] - 2026-12-17

> [中文](#v260-beta6-更新亮点) · [English](#whats-new-in-v260-beta6)

### v2.6.0-beta.6 更新亮点

- **上游 PR #50 / #51 加固同步**。将单轮次 `#T` 上下文热力条分母严格限定为当前调用本地上下文证据，并对齐子代理 Fiber 模型及未知用量守卫；收紧 Remote Orchestrator orbit 图标的下拉菜单匹配，过滤隐藏祖先与嵌套子菜单，减少无意义 DOM 扫描。
- **账号隔离配额快照与过期管理（上游 Issue #45）**。统一双环配额 HUD 的跨账号隔离存储、无 PII `localStorage` 持久化与基于 `resetTime` 的窗口 tombstone 清理，取代原有 `quotaAutoWarmup` 自动查询实现零自动配额 RPC。
- **Antigravity v2.41.1 本地化词条同步**。同步 `zh-CN`、`zh-TW`、`yue`、`ja` 四语言界面翻译规则，并收紧正则匹配顺序与词界守卫。
- **Sidecar 升级生命周期与稳定性增强**。新增进程级启动 HTML 快照、待重启横幅与跨代写保护，避免旧守护/Sidecar 覆盖新版本文件；同步修复子代理结束通知过滤（host RPC）、Side Question 删除刷新延迟、Windows 重启/安装器安全加固，以及中间轮次徽章与已完成任务终端图标展示。
- **预发布自动化流水线改进**。所有 `v*-beta.*` 预发布标签默认构建 Windows（`.exe`）与 macOS（`.dmg`）安装包并自动同步 Homebrew `claude-studio@beta` Cask。

---

### What's New in v2.6.0-beta.6

- **Upstream PR #50 / #51 hardening sync.** Scopes per-turn `#T` context heat bar denominators strictly to call-local window evidence with subagent Fiber model alignment and unknown-usage guards, and hardens Remote Orchestrator orbit icon menu discovery by filtering hidden ancestors/submenus with lower scan overhead.
- **Account-isolated quota snapshot retention and expiry (Upstream Issue #45).** Unifies dual-ring quota HUD retention with SHA-256 account isolation, PII-free `localStorage` persistence, and `resetTime`-based window tombstones, replacing `quotaAutoWarmup` for zero automatic quota RPCs.
- **Antigravity v2.41.1 locale sync.** Updates UI translation rules across `zh-CN`, `zh-TW`, `yue`, and `ja` with tighter regex ordering and word-boundary guards.
- **Sidecar upgrade lifecycle and stability fixes.** Adds startup HTML snapshots, persistent restart-required banners, and cross-generation write protection alongside host-RPC subagent stop filtering, faster Side Question deletion refresh, Windows relaunch/installer hardening, mid-turn badge stability, and finished-task terminal icons.
- **Pre-release installer and Homebrew Tap automation.** Builds Windows (`.exe`) and macOS (`.dmg`) installers and updates the Homebrew `claude-studio@beta` cask by default for all `v*-beta.*` tag pushes.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.5...v2.6.0-beta.6)

---

## [v2.6.0-beta.5] - 2026-12-17

> [中文](#v260-beta5-更新亮点) · [English](#whats-new-in-v260-beta5)

### v2.6.0-beta.5 更新亮点

- **多窗格 Claude 六态语义圆点动画独立挂载（上游 PR [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)）**。将 `workingDots` 从单宿主全局单例重构为按窗格作用域隔离的多插槽管理，通过单一共享 `requestAnimationFrame` 循环同时驱动主会话、Side Question（`side-question-tab-*`）、Subagent（`subagent-tab-*`）、`side-panel-v2` 与 Swarm 通用 `[data-cascade-id]` 子窗格；严格按作用域解析本地 `cascadeId` 并支持无输入框次级窗格轨迹更新，同时保持无挂载时的零空闲轮询与关闭/卸载完整清理。

---

### What's New in v2.6.0-beta.5

- **Independent multi-pane Claude 6-state working dots (Upstream PR [#52](https://github.com/eosglyph/agy-claude-studio/pull/52)).** Refactors `workingDots` from a single-host singleton into per-scope slots driven by one shared `requestAnimationFrame` loop across main conversations, Side Question (`side-question-tab-*`), Subagent (`subagent-tab-*`), `side-panel-v2`, and generic `[data-cascade-id]` Swarm panes, isolating scope-local `cascadeId` resolution and composer-less sub-pane trajectory updates with zero idle polling and full teardown.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.4...v2.6.0-beta.5)

---

## [v2.6.0-beta.4] - 2026-12-16

> [中文](#v260-beta4-更新亮点) · [English](#whats-new-in-v260-beta4)

### v2.6.0-beta.4 更新亮点

- **单轮次 `#T` 徽章独立热力条与折叠配置抽屉**。新增独立开关 `turnBadgeHeatBar` 与计算模式 `turnBadgeHeatMode`（单轮负载 / 上下文占比），不再强绑定 HUD 视觉增强；在 Studio `Stats` 面板 `Per-Turn #T Badges` 下收纳入紧凑折叠抽屉，并兼容旧 `hudPolish` 配置迁移。
- **Remote / 下拉菜单 Orchestrator 默认 orbit 图标修复**。修复无原生 SVG 图标的 Orchestrator 触发器与 `Model` 下拉菜单条目缺失 orbit 图标的问题，关闭紧凑图标时保持零 DOM 扫描，关闭或卸载插件时无损清理。
- **顶栏更新入口与版本更新弹窗**。将 Studio 升级入口提升至顶栏药丸按钮，点击先预览更新日志弹窗再确认升级，并修复 `CHANGELOG.md` 带括号标注版本标题（如 `[v2.6.0 (Upstream)]`）的解析匹配。
- **精简插件包升级与安全校验**。更新器优先下载 Release 精简插件 ZIP，并补充 SHA-256 校验与流式读取空闲/总超时保护。
- **上游 PR #47 / #48 加固同步**。加固主题显式外观保存与回退桥接，并将回复底部统计栏复用限定在直接子节点范围内。

---

### What's New in v2.6.0-beta.4

- **Configurable per-turn `#T` heat bar and collapsible Studio drawer.** Adds independent `turnBadgeHeatBar` and `turnBadgeHeatMode` (Turn Load / Context %) settings decoupled from `hudPolish`, organized inside a compact collapsible drawer under `Per-Turn #T Badges` in Studio `Stats` with legacy `hudPolish` migration support.
- **Orchestrator orbit icons for Remote triggers and dropdown menus.** Restores the default orbit icon on Orchestrator triggers and `Model` dropdown items lacking a native leading SVG, preserving zero-scan overhead when disabled and full teardown cleanup.
- **Header upgrade pill and release-notes preview modal.** Moves the Studio upgrade trigger into a top-bar pill with an interactive changelog preview modal before upgrading, and fixes updater heading matching for annotated entries such as `[v2.6.0 (Upstream)]`.
- **Slim plugin ZIP updater with SHA-256 verification.** Prefers the slim release plugin ZIP archive during updates with SHA-256 digest checks and streaming idle/total timeouts.
- **Upstream PR #47 / #48 hardening.** Hardens explicit theme appearance persistence with fallback bridge handling and scopes per-turn stats bar reuse to direct children.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.3...v2.6.0-beta.4)

---

## [v2.6.0-beta.3] - 2026-12-16

> [中文](#v260-beta3-更新亮点) · [English](#whats-new-in-v260-beta3)

### v2.6.0-beta.3 更新亮点

- **主题「跟随系统」同步 Antigravity 明暗**。选择 Claude 或黑曜石且外观为「跟随系统」时，主窗口与控制室优先同步 Antigravity 当前的浅色或深色状态（无宿主信号时回退操作系统外观），并在 5 种语言中明确说明浅色/深色可单独覆盖。
- **回复底部统计栏顺序固定**。当消息回合末尾存在额外兄弟节点时，统计栏仍稳定锚定在正确位置，避免布局错位。
- **紧凑模式模型标签下沿防裁切**。进一步收紧紧凑模式下模型标签的垂直裁切保护，完整保留字母下伸部分。

---

### What's New in v2.6.0-beta.3

- **Theme System mode follows Antigravity light/dark.** When Theme is set to Claude or Obsidian and Appearance is set to System, both the host window and Studio sidecar now follow Antigravity’s resolved light/dark theme (falling back to OS appearance when no host signal is present), with 5-locale guidance clarifying that Light and Dark override independently.
- **Turn stats bar anchoring.** Keep the per-turn stats bar anchored after trailing turn siblings.
- **Compact model label clipping fix.** Prevent descender clipping inside compact model selector labels.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.2...v2.6.0-beta.3)

---

## [v2.6.0-beta.2] - 2026-12-15

> [中文](#v260-beta2-更新亮点) · [English](#whats-new-in-v260-beta2)

### v2.6.0-beta.2 更新亮点

- **配额双环可在启动时自动刷新**。开启自动预热后，插件会检查当前账号和模型的 5 小时与每周配额，按需查询缺失的数据。宿主服务尚未就绪时，插件会在后续同步时重试。仅提供单个配额窗口的模型仍显示单环。
- **新窗口可恢复配额快照**。插件按账号在本地保存双环快照，最多保留 6 小时，若配额提前重置则随之过期。关闭自动预热会停止自动查询并清除当前账号的快照。
- **主题与外观分开设置**。基础设置改用两个原生下拉框。先选 Claude 或黑曜石，再从「外观」选择跟随系统、浅色或深色。选择原生主题时，明暗由 Antigravity 控制。
- **紧凑模式下的模型名称显示更完整**。修复英文字符下沿被裁切的问题，保留原有字号、按钮高度和长文本省略效果。

---

### What's New in v2.6.0-beta.2

- **Quota rings.** With automatic warmup enabled, Studio checks the selected account and model for five-hour and weekly quotas at startup. It fetches missing data and retries on a later sync if the host service is still loading. Models with one quota window keep a single ring.
- **Cross-window restore.** Studio stores quota snapshots locally by account until the next reset or six hours, whichever comes first. Turning off warmup stops automatic queries and clears the current account’s snapshot.
- **Theme and appearance.** Basic Settings now uses two native dropdowns. Choose Claude or Obsidian under Theme, then System, Light or Dark under Appearance. Antigravity controls the Native theme.
- **Model labels.** The compact model selector now leaves room for descenders while preserving the font size, button height and horizontal ellipsis.

[完整变更 / Full changelog](https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.6.0-beta.1...v2.6.0-beta.2)

---

## [v2.6.0-beta.1] - 2026-12-15

> [中文](#v260-beta1-更新亮点) · [English](#whats-new-in-v260-beta1)

### v2.6.0-beta.1 更新亮点

`v2.6.0-beta.1` 基于上游 `v2.6.0`（`d82ce5f`）正式版同步并合入双环配额自动预热与 Antigravity v2.38+ Fiber hook 冷启动修复，版本基线切换为 `2.6.0` 系列。

#### 优化与同步

- **同步上游 `v2.6.0`（`d82ce5f`）Antigravity `v2.40.1` 词库与贡献鸣谢**：合入 4 语种离线词库更新（共 2,534 条、186 条规则，覆盖本地分支、Gemini API Keys、5 小时限额、内置浏览器标签静音、回到顶部、季节彩蛋、延后对话、已存重置次数、权限规则与多子代理动态计数）及 README 贡献者列表更新。
- **包含 `v2.5.2-beta.5` 双环配额冷启动与 Fiber hook 修复**：保留双环自动预热与跨重启快照持久化（`quotaAutoWarmup`）、Antigravity v2.38+ `findQuotaSummaryFetcher(card)` 祖先 Fiber hook 定位与 `retrieveUserQuotaSummary(Boolean(forceRefresh))` 调用，以及前 2 次冷启动失败的 3 秒短退避重试。

---

### What's New in v2.6.0-beta.1

`v2.6.0-beta.1` rebases onto upstream `v2.6.0` (`d82ce5f`) and bundles dual-ring quota auto-warmup alongside the Antigravity v2.38+ Fiber-hook cold-start fix, advancing the fork stream to the `2.6.0` series.

#### Improvements & Fixes

- **Sync Upstream `v2.6.0` (`d82ce5f`) Antigravity `v2.40.1` Locale Packs & Contributor Credits**: Integrates the 4-language offline locale pack update (2,534 entries, 186 rules covering local Fork, Gemini API Keys, 5-hour quotas, browser tab mute, scroll to top, seasonal touches, snooze, banked resets, permissions, and subagent counts) and updated contributor credits.
- **Includes `v2.5.2-beta.5` Dual-Ring Quota Warmup & Fiber-Hook Fix**: Retains `quotaAutoWarmup` snapshot persistence, Antigravity v2.38+ `findQuotaSummaryFetcher(card)` ancestor Fiber traversal with `retrieveUserQuotaSummary(Boolean(forceRefresh))`, and the 3-second short backoff on the first two failed cold-start warmup attempts.

**Full Changelog**: https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.5.2-beta.4...v2.6.0-beta.1

---

## [v2.6.0 (Upstream)] - 2026-12-15

> [中文](#v260-更新亮点) · [English](#whats-new-in-v260)

### v2.6.0 更新亮点

`v2.6.0` 是一次覆盖动效美学、AI 效率工作流、输入框定制与底层可靠性的大版本更新：新增 Claude 六态语义圆点运行动效（[#43](https://github.com/eosglyph/agy-claude-studio/pull/43)）、Hydrogen 驱动的 AI 对话智能重命名（[#39](https://github.com/eosglyph/agy-claude-studio/pull/39)）、AI 定制 `/compact` 压缩方案确认卡片、独立思考强度胶囊与紧凑编排图标（[#41](https://github.com/eosglyph/agy-claude-studio/pull/41)）、底栏排布 / 单双环 / 5 分钟缓存保鲜提示（[#37](https://github.com/eosglyph/agy-claude-studio/pull/37)）以及实验室「侧栏 Chat（Gemini）」入口；同步修复分叉会话用量重复统计（[#34](https://github.com/eosglyph/agy-claude-studio/issues/34), [#35](https://github.com/eosglyph/agy-claude-studio/pull/35)）、Antigravity `v2.40.0` 模型选择器对齐（[#40](https://github.com/eosglyph/agy-claude-studio/pull/40)）与多项 Windows 安装器及安全加固项。

#### 新功能

- **Claude 六态语义圆点动效（[#43](https://github.com/eosglyph/agy-claude-studio/pull/43)）**：对话运行状态行新增 6 态几何圆点动画（思考、读文件、搜索、编辑/终端、压缩上下文、默认运行），与像素小螃蟹独立共存并支持在设置中一键开关（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#43](https://github.com/eosglyph/agy-claude-studio/pull/43)）。
- **AI 对话智能重命名（[#39](https://github.com/eosglyph/agy-claude-studio/pull/39)）**：左侧栏对话 `⋮` 菜单新增「AI 重命名」，由宿主内置 Hydrogen 模型生成简洁标题，支持动宾 / 主题 / 英文精简及自定义要求，并提供默认关闭的首轮/次轮自动整理开关（感谢 [@Purfeather](https://github.com/Purfeather) 贡献 [#39](https://github.com/eosglyph/agy-claude-studio/pull/39)）。
- **AI 定制 `/compact` 预设与交互确认卡片**：`/compact` 新增「AI 定制」预设，可先结合当前上下文生成可编辑的压缩方案卡片，提供「按此方案压缩」与「仅填入」双按钮，并具备运行态与未发送草稿保护。
- **独立思考强度胶囊、紧凑编排图标与 HUD 视觉打磨（[#41](https://github.com/eosglyph/agy-claude-studio/pull/41)）**：底栏支持将思考强度独立为快捷胶囊切换、在编排模式下以紧凑轨道图标替代长前缀，并新增可选的 HUD 精致样式（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#41](https://github.com/MT-SUPER-POWER)）。
- **底栏排布、配额环选项与 5 分钟缓存保鲜提示（[#37](https://github.com/eosglyph/agy-claude-studio/pull/37)）**：支持底栏居中排布、单环 / 双环样式与左右顺序切换、仅看 5h 或周额度周期，以及提示词缓存 5 分钟保鲜倒计时提示（感谢 [@NoFires](https://github.com/NoFires) 贡献 [#37](https://github.com/eosglyph/agy-claude-studio/pull/37)）。
- **实验室「侧栏 Chat（Gemini）」与最大化常驻右栏**：在实验室（带 3 项勾选知情确认）新增左侧栏原生 `Chat` 入口，进入全宽 Gemini 网页对话时自动收起左栏并保留最右侧 Claude Studio 独立常驻栏，支持一键退出并恢复布局。

#### 优化与调整

- **季节雪花 / 冰霜贴合输入框与小螃蟹雪脊抬升（[#36](https://github.com/eosglyph/agy-claude-studio/pull/36)）**：原生季节积雪与冰霜特效现自动贴合带顶部/底部 HUD 的 Claude 输入框边界，小螃蟹在顶部积雪出现时自动抬升稳踩雪脊（感谢 [@NoFires](https://github.com/NoFires) 贡献 [#36](https://github.com/eosglyph/agy-claude-studio/pull/36)）。
- **配置热刷新瘦身提速**：升级为默认基线差量刷新协议，常规偏好切换推送体积缩减至约 1.1 KB 并保持多窗口即时同步。
- **同步 Antigravity `v2.40.1` 词库与模型兜底规格**：补齐本地分支、Gemini API Keys、5 小时限额、内置浏览器标签静音、回到顶部、季节彩蛋、延后对话、已存重置次数、权限规则与多子代理动态计数等 4 语种离线词条（共 2,534 条、186 条规则），同步更新周期表内置模型规格，并增强更新日志抓取重试与自定义脚本的 Windows 系统代理自动兜底。

#### 问题修复

- **修复分叉会话首页用量重复统计（[#34](https://github.com/eosglyph/agy-claude-studio/issues/34), [#35](https://github.com/eosglyph/agy-claude-studio/pull/35)）**：分叉对话现仅计入分叉后自身新增用量，不再把继承自父会话的历史 Token 重复计入首页汇总，同时修正切片轨迹索引偏差与云端同步记录保护（感谢 [@ycb678](https://github.com/ycb678) 贡献 [#35](https://github.com/eosglyph/agy-claude-studio/pull/35)）。
- **修复 Antigravity `v2.40.0` 模型选择器文字偏上错位（[#40](https://github.com/eosglyph/agy-claude-studio/pull/40)）**：抵消新版宿主字框裁剪样式，恢复底栏模型名称垂直居中对齐（感谢 [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) 贡献 [#40](https://github.com/eosglyph/agy-claude-studio/pull/40)）。
- **修复常驻 Dock 跨会话触发 AI 重命名失败与草稿保护边界**：修复默认三栏常驻 Dock 下切换会话或处于首页时点 AI 重命名误报「请先打开 Studio 面板」的问题；隔离 `/compact` 方案跨会话草稿保护与异常清理，并补齐手动重命名确认后的标题防覆盖复核。
- **加固自定义脚本凭据隔离与多窗口注入稳定性**：自定义脚本不再继承宿主 CSRF/认证环境变量并在输出截断前完成脱敏；单窗口失联不再阻断其余窗口注入，且升级检查正确识别核心用量模块改动需要重启。
- **加固 Windows 安装器升级与卸载安全性**：补全目录归属校验、符号链接/联接预检、宿主配置失败回滚与自定义目录部分卸载失败后保留入口直接重试，完整保护个人配置与上游插件目录。

---

### What's New in v2.6.0

`v2.6.0` is a major update covering status motion, AI productivity workflows, composer customization, and runtime reliability: Claude 6-state semantic working dots ([#43](https://github.com/eosglyph/agy-claude-studio/pull/43)), Hydrogen-powered AI smart conversation rename ([#39](https://github.com/eosglyph/agy-claude-studio/pull/39)), AI-tailored `/compact` plan cards, docked effort pill & compact orchestrator icon ([#41](https://github.com/eosglyph/agy-claude-studio/pull/41)), flexible footer layout / ring styles / 5-minute cache TTL hint ([#37](https://github.com/eosglyph/agy-claude-studio/pull/37)), and a Labs sidebar Chat entry—alongside fork usage deduplication ([#34](https://github.com/eosglyph/agy-claude-studio/issues/34), [#35](https://github.com/eosglyph/agy-claude-studio/pull/35)), Antigravity `v2.40.0` model-label alignment ([#40](https://github.com/eosglyph/agy-claude-studio/pull/40)), and installer & security hardening.

#### New Features

- **Claude 6-State Semantic Working Dots ([#43](https://github.com/eosglyph/agy-claude-studio/pull/43))**: Displays 6-state geometric dot animations on active step rows (thinking, file read, search, code/terminal, compacting, default), toggleable independently of the Clawd mascot (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#43](https://github.com/eosglyph/agy-claude-studio/pull/43)).
- **AI Smart Conversation Rename ([#39](https://github.com/eosglyph/agy-claude-studio/pull/39))**: Adds **AI Rename** to sidebar conversation menus using Antigravity's built-in Hydrogen model with style presets, custom instructions, and opt-in turn-1 / turn-2 auto-rename (thanks to [@Purfeather](https://github.com/Purfeather) in [#39](https://github.com/eosglyph/agy-claude-studio/pull/39)).
- **AI-Tailored `/compact` Preset & Interactive Plan Card**: Adds an **AI** `/compact` preset that drafts an editable compaction plan card with **Compact with this plan** and **Fill only** actions, guarded against running turns and unsent drafts.
- **Docked Effort Pill, Compact Orchestrator Icon & HUD Polish ([#41](https://github.com/eosglyph/agy-claude-studio/pull/41))**: Adds an opt-in standalone effort switcher pill, a compact orbit icon replacing the verbose Orchestrator prefix in the composer bar, and optional HUD visual polish (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#41](https://github.com/MT-SUPER-POWER) ).
- **Footer Layout, Quota Ring Modes & 5m Cache TTL Hint ([#37](https://github.com/eosglyph/agy-claude-studio/pull/37))**: Adds centered footer layout, single-ring / dual-ring & left-right order options, 5h-only or weekly-only quota display, and a 5-minute prompt-cache freshness hint (thanks to [@NoFires](https://github.com/NoFires) in [#37](https://github.com/NoFires) ).
- **Labs Sidebar Chat (Gemini) & Persistent Maximized Dock**: Adds an opt-in sidebar `Chat` entry (gated by a 3-check consent dialog) that opens full-width Gemini web chat while auto-collapsing the left sidebar, keeping the persistent Claude Studio dock visible, and offering a one-click exit button.

#### Improvements

- **Seasonal Snow/Frost Composer Alignment & Crab Clearance ([#36](https://github.com/eosglyph/agy-claude-studio/pull/36))**: Aligns native seasonal snow and frost overlays accurately around the restyled composer and HUD bars, lifting Clawd cleanly onto the snow crest when present (thanks to [@NoFires](https://github.com/NoFires) in [#36](https://github.com/NoFires)).
- **Delta Config Hot-Refresh Protocol**: Switched live preference refreshes to a default-baseline delta protocol (~1.1 KB typical payload) for faster, consistent multi-window config updates.
- **Antigravity `v2.40.1` Locale Sync & Proxy Resilience**: Synced 4-language offline locale packs to `v2.40.1` (2,534 entries, 186 rules) covering local Fork, Gemini API Keys, 5-hour quotas, browser tab mute, scroll to top, seasonal touches, snooze, banked resets, permissions, and subagent count rules; updated periodic-table fallback specs and hardened changelog retries plus automatic Windows system-proxy fallback for custom scripts.

#### Bug Fixes

- **Fix Double-Counted Fork Usage on Home ([#34](https://github.com/eosglyph/agy-claude-studio/issues/34), [#35](https://github.com/eosglyph/agy-claude-studio/pull/35))**: Forked conversations now count only post-fork calls in Home rollups without duplicating inherited parent tokens, alongside slice-index and cloud-record freshness fixes (thanks to [@ycb678](https://github.com/ycb678) in [#35](https://github.com/eosglyph/agy-claude-studio/pull/35)).
- **Fix Antigravity `v2.40.0` Model Selector Vertical Shift ([#40](https://github.com/eosglyph/agy-claude-studio/pull/40))**: Neutralizes host `text-box` trim on the model trigger label to restore vertical centering (thanks to [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) in [#40](https://github.com/eosglyph/agy-claude-studio/pull/40)).
- **Fix Docked AI Rename Detection & Cross-Session Draft Guards**: Fixed AI Rename timing out with a false "open Studio panel" warning when Studio is docked across conversations or on Home; scoped `/compact` plan tracking per editor to protect unsent drafts and re-checked manual title edits after confirmation.
- **Harden Custom Script Credential Isolation & Multi-Window Injection**: Stripped host CSRF/auth environment variables from custom scripts with pre-truncation redaction; isolated per-window CDP connect errors and aligned restart detection for backend usage updates.
- **Harden Windows Installer Upgrade & Uninstall Safety**: Added ownership verification, junction/symlink pre-checks, host-config rollback on failure, and retryable uninstall after locked custom directories while preserving user data and upstream plugin directories.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.5.1...v2.6.0

---

## [v2.5.2-beta.5] - 2026-12-15

> [中文](#v252-beta5-更新亮点) · [English](#whats-new-in-v252-beta5)

### v2.5.2-beta.5 更新亮点

`v2.5.2-beta.5` 修复了 Antigravity v2.38+ 下双环配额自动预热与手动刷新失效的问题。

#### 修复

- **适配 Antigravity v2.38+ 配额客户端位置变更**：当 `h.svc.retrieveUserQuotaSummary` 不再暴露时，`findQuotaSummaryFetcher(card)` 会沿 `[data-testid="model-selector-trigger"]` 祖先 React Fiber 的 Provider、Context 与同级子组件 hook 定位客户端并调用 `retrieveUserQuotaSummary(Boolean(forceRefresh))`，使首页与冷启动无需先打开原生「查看用量」即可自动拉取 5h / 7d 双窗数据。
- **修复冷启动重试退避时间**：自动预热前 2 次失败后采用 3 秒退避重试，避免首次未挂载即锁定 180 秒冷却。

---

### What's New in v2.5.2-beta.5

`v2.5.2-beta.5` fixes dual-ring quota cold-start warmup and manual refresh in Antigravity v2.38+.

#### Bug Fixes

- **Adapt to Antigravity v2.38+ quota client lookup**: When `h.svc.retrieveUserQuotaSummary` is absent, `findQuotaSummaryFetcher(card)` traverses ancestor React Fiber providers, contexts, and sibling hooks from `[data-testid="model-selector-trigger"]` and invokes `retrieveUserQuotaSummary(Boolean(forceRefresh))`, allowing Home and cold-start views to fetch 5h / 7d dual-window data without opening native "View Usage" first.
- **Fix cold-start warmup retry backoff**: The first two failed auto-warmup attempts now back off for 3 seconds instead of immediately locking out for 180 seconds.

**Full Changelog**: https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.5.2-beta.4...v2.5.2-beta.5

---

## [v2.5.2-beta.4] - 2026-12-15

> [中文](#v252-beta4-更新亮点) · [English](#whats-new-in-v252-beta4)

### v2.5.2-beta.4 更新亮点

`v2.5.2-beta.4` 在 `v2.5.2-beta.3` 的基础上新增双环配额自动预热与跨重启快照持久化（`quotaAutoWarmup`），并同步上游 `dev`（`85a7d79`）关于 `workingDots` 休眠与预发布审计的修复。

#### 新功能

- **双环配额自动预热与持久化（`quotaAutoWarmup`，默认开启）**：冷启动缺少 5h / 7d 双窗缓存时，自动静默预热一次（优先复用原生上下文指示器，在首页 / Turn 0 或未启用原生指示器时自动回退单次查询，零后台定时轮询）；被动捕获原生「查看用量」得到的双窗数据并留存（不再因 ~60s RTK Query 驱逐掉回单圈），同时跨重启持久化至 `localStorage`，在账号切换、桶重置或配额漂移时自动失效或重刷新；关闭开关后完全恢复严格被动行为。

#### 优化与同步

- **同步上游 `dev`（`85a7d79`）**：合入 PR #43 `workingDots` 休眠状态、空闲拉取、步骤行图标与作用域分类加固，以及预发布审计 P1/P2 修复（Dock、`/compact`、智能重命名提示、本地脚本、用量统计、注入器与安装器）。
- **Homebrew Cask 通道拆分**：CI 发布流程拆分为稳定版 `claude-studio` 与测试版 `claude-studio@beta` 通道。

---

### What's New in v2.5.2-beta.4

`v2.5.2-beta.4` adds dual-ring quota cold-start auto-warmup and cross-restart snapshot persistence (`quotaAutoWarmup`), and syncs `upstream/dev` (`85a7d79`) PR #43 `workingDots` hardening and pre-release audit fixes.

#### New Features

- **Dual-Ring Quota Auto-Warmup & Persistence (`quotaAutoWarmup`, enabled by default)**: When 5h / 7d dual-window cache is absent on cold start, performs a one-shot silent warmup (preferring the quiet native context indicator, with a one-shot RPC fallback on Home / Turn 0 or when the native indicator is hidden, with zero background polling timers). Passively captures dual-window readings from native "View Usage" so ~60s RTK Query eviction no longer drops back to a single ring, and persists snapshots across restarts in `localStorage` with automatic invalidation on account switch, bucket reset, or quota drift. Turning the toggle off restores strict passive behavior.

#### Improvements & Upstream Sync

- **Upstream `dev` Sync (`85a7d79`)**: Integrates PR #43 `workingDots` dormancy, idle fetch, step-row icon scoping, and classifier hardening alongside pre-release audit P1/P2 fixes across dock, `/compact`, smart-rename notice, scripts, usage, inject, and installer.
- **Homebrew Cask Channel Split**: Splits CI release publishing into `claude-studio` (stable) and `claude-studio@beta` (pre-release) channels.

**Full Changelog**: https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.5.2-beta.3...v2.5.2-beta.4

---

## [v2.5.2-beta.3] - 2026-12-14

> [中文](#v252-beta3-更新亮点) · [English](#whats-new-in-v252-beta3)

### v2.5.2-beta.3 更新亮点

`v2.5.2-beta.3` 在 `v2.5.2-beta.2` 的基础上新增 Claude 六态语义圆点工作指示器（`workingDots`）与 macOS Dock CDP 启动器支持，同时同步近期上游 `dev` 架构优化与 CDP 多端口自动恢复修复。

#### 新功能

- **Claude 六态语义圆点动画（`workingDots`）**：在对话实时状态行（如「已思考」「正在读取」等）新增 6 态语义圆点动画（思考 `think`、读取 `read`、搜索 `search`、写入 `write`、执行 `code`、通用 `default`，基于 MIT 开源项目 `sentacraft/corner-dots` 适配）；与像素小螃蟹 Clawd 独立共存，支持在「基础设置」中随时开关，空闲及隐藏标签页下零 rAF 开销，关闭即完全还原宿主原生样式。
- **macOS 安装器 Dock 启动器替换与卸载还原**：macOS 一键安装器新增将 Dock 中 Antigravity 图标替换为带 CDP 调试端口的启动器，并在卸载时自动还原原图标配置。

#### 优化与同步

- **同步上游 `dev` 体验与架构更新**：合并上游 `RendererConfigDeltaV1` 默认基线增量刷新协议、思考档位胶囊与编排器紧凑图标打磨（PR #41）、底栏布局 / 单环轮播配额 / 5 分钟缓存 TTL 提示（PR #37），以及分叉对话历史用量去重（PR #35）。
- **macOS 安装文档修正**：补充 macOS Gatekeeper 首次打开指引，并移除 Homebrew 5+ 已废弃的 `--no-quarantine` 参数。

#### 问题修复

- **CDP 宿主端口隔离、多端口监听与自动重拉**：隔离宿主调试端口、支持同时监听多个 CDP 端口，并在桌面端未带调试端口启动时自动重拉恢复注入。
- **中文编排器紧凑前缀与季节观察器清理**：修复中文界面编排器紧凑前缀匹配，并清理已脱离文档的季节特效观察器。

---

### What's New in v2.5.2-beta.3

`v2.5.2-beta.3` builds on `v2.5.2-beta.2` with the Claude 6-state semantic working dots indicator (`workingDots`), macOS Dock CDP launcher integration, recent `upstream/dev` architecture/UI updates, and CDP multi-port auto-relaunch fixes.

#### New Features

- **Claude 6-State Semantic Working Dots (`workingDots`)**: Adds a 6-state semantic dot animation (`think`, `read`, `search`, `write`, `code`, `default`, adapted from MIT-licensed `sentacraft/corner-dots`) on live conversation status rows (such as thinking and reading indicators). It coexists independently with the pixel crab Clawd, toggles cleanly in Basic Settings, uses zero rAF loops when idle or hidden, and cleanly restores native host styling when disabled.
- **macOS Installer Dock Launcher Replacement & Uninstall Restore**: The macOS 1-click installer now replaces the Antigravity Dock entry with a CDP-enabled launcher and automatically restores the original Dock item on uninstall.

#### Improvements & Upstream Sync

- **Upstream `dev` Architecture & UI Sync**: Integrates the `RendererConfigDeltaV1` default-baseline incremental refresh protocol, effort dock pill and orchestrator compact icon refinements (PR #41), footer layout / single-ring quota cycling / 5m cache TTL hint options (PR #37), and forked conversation usage deduplication (PR #35).
- **macOS Install Docs Updates**: Adds macOS Gatekeeper first-launch guidance and removes the deprecated `--no-quarantine` flag for Homebrew 5+.

#### Bug Fixes

- **CDP Host Port Isolation, Multi-Port Watching & Auto-Relaunch**: Isolates host debugging ports, monitors multiple CDP ports concurrently, and automatically relaunches desktop windows when started without CDP enabled.
- **Chinese Orchestrator Compact Prefix & Seasonal Observer Cleanup**: Fixes compact prefix matching for the Chinese Orchestrator UI and prunes detached seasonal DOM observers.

**Full Changelog**: https://github.com/MT-SUPER-POWER/agy-claude-studio/compare/v2.5.2-beta.2...v2.5.2-beta.3

---

## [v2.5.1] - 2026-12-08

> [中文](#v251-更新亮点) · [English](#whats-new-in-v251)

### v2.5.1 更新亮点

`v2.5.1` 是一个针对 Windows 一键安装器的紧急维护补丁：修复了安装程序将独立维护的上游插件 **AGY Claude Style**（`~/.gemini/config/plugins/agy-claude-style`）误判为 Claude Studio 旧版遗留并自动删除目录的问题。

#### 问题修复

- **修复 Windows 安装器误判并误删上游 `agy-claude-style` 插件目录**：安装程序不再将 `plugins/agy-claude-style` 识别为旧版遗留安装，也不会停止其进程或删除该插件目录（仅清理 Claude Studio 早期的 `%LOCALAPPDATA%` 独立守护遗留）；若检测到上游插件当前处于启用状态，界面仅给出温和提示，安装时仅在宿主配置中暂停其启用以避免界面样式注入冲突，完整保留原插件文件与个人数据；若原本已停用，安装界面直接显示环境整洁。

---

### What's New in v2.5.1

`v2.5.1` is a targeted hotfix for the Windows one-click installer that stops it from misclassifying and deleting the independent upstream **AGY Claude Style** plugin (`~/.gemini/config/plugins/agy-claude-style`) as a legacy Claude Studio installation.

#### Bug Fixes

- **Stop Windows Installer from Treating Upstream `agy-claude-style` as Legacy**: The installer no longer lists `plugins/agy-claude-style` as a legacy install, no longer terminates its processes, and never deletes its plugin directory (legacy cleanup now targets only old standalone `%LOCALAPPDATA%` watchers). If the upstream plugin is currently enabled in host config, the installer shows an informational notice and only pauses it in host config to avoid duplicate UI injection conflicts while keeping all files and data intact; when already disabled, the environment banner cleanly reports no conflicts.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.5.0...v2.5.1

---

## [v2.5.0] - 2026-12-08

> [中文](#v250-更新亮点) · [English](#whats-new-in-v250)

### v2.5.0 更新亮点

`v2.5.0` 是一次覆盖翻译、配额圆环、右键效率、控制室体验与后台稳定性的综合大版本更新：思考过程翻译新增自定义 OpenAI 兼容接口（含模型列表拉取与 6 档推理强度，[#15](https://github.com/eosglyph/agy-claude-studio/issues/15)），右键菜单扩展至图片、插件卡片与文件树并接入原生蓝色引用胶囊，控制室设置页完成层级与无框柔面改版，首页用量支持跨重启持久化与手动增量同步历史（[#31](https://github.com/eosglyph/agy-claude-studio/pull/31)），同时补齐原生上下文圆环增强与间接配额刷新（[#22](https://github.com/eosglyph/agy-claude-studio/issues/22), [#27](https://github.com/eosglyph/agy-claude-studio/issues/27)）、手机推送蜂群/子代理防打扰（[#7](https://github.com/eosglyph/agy-claude-studio/issues/7)）以及多项流畅度与稳定性修复。

#### 新功能

- **思考过程翻译支持 OpenAI 兼容接口（[#15](https://github.com/eosglyph/agy-claude-studio/issues/15)）**：除内置 Google 翻译与 Google AI Studio 外，现可接入自建或第三方 OpenAI 兼容 Chat Completions 接口（公网地址要求 HTTPS，兼容 Index-Translate 等服务）；支持拉取并搜索 `/models` 模型列表、6 档推理强度控制（接口返回 HTTP 400 时自动降级重试）及深度剥离推理思考标签，并在设置页补充宿主「详细」对话模式提示。
- **右键菜单全家桶与原生引用胶囊**：右键菜单从聊天文件链接扩展至对话图片、已安装插件卡片（打开目录 / 复制路径 / 启停插件）与右侧文件树（支持「打开方式」探测本机编辑器与终端、支持编辑器行号定位、Windows 复制文件本体及一键引用）；引用优先生成 Antigravity 原生蓝色胶囊（不满足条件时自动回退文本引用），图片直接复用原有附件不重复上传，4 类入口默认开启并支持 2×2 独立开关。
- **原生上下文圆环增强与顶栏配额倒计时（[#22](https://github.com/eosglyph/agy-claude-studio/issues/22), [#32](https://github.com/eosglyph/agy-claude-studio/pull/32)）**：在「互补双环」或「仅用原生」模式下，为 Antigravity 原生上下文环补齐常驻百分比、高占用红色告警及弹窗内一键 `/compact` 按钮；顶栏配额胶囊新增「显示剩余重置倒计时」切换选项（感谢 [@M47E1](https://github.com/M47E1) 贡献 [#32](https://github.com/eosglyph/agy-claude-studio/pull/32)）。
- **首页用量跨重启持久化与手动增量「同步历史」（[#31](https://github.com/eosglyph/agy-claude-studio/pull/31)）**：首页用量统计升级为独立本地持久化缓存，重启客户端不再丢失历史汇总；新增可选手动「同步历史」按钮（支持暂停与断点保留），通过轻量元数据接口补全大型及已归档历史会话（部分仅含元数据的旧会话按近似日期归档），不再卡顿或触碰底层数据库（感谢 [@Illusion53](https://github.com/Illusion53) 贡献 [#31](https://github.com/eosglyph/agy-claude-studio/pull/31)）。
- **手机推送自动识别并过滤蜂群与子代理（[#7](https://github.com/eosglyph/agy-claude-studio/issues/7)）**：新增默认开启的「仅推送主会话」防打扰选项，自动识别并静默 `/swarm` 工作节点、子代理与浏览器子会话的结束通知；当成功结束的会话缺少本轮起点时间时，自动回退估算轨迹跨度以配合最小耗时门槛过滤。
- **紧凑轻聊排版、后台完成数提醒与左栏项目树导引**：新增可选的「紧凑对话」排版、「后台完成数」窗口标题未读提醒，以及左侧栏项目树 `1px` 导引线、当前对话所属项目联动高亮与「折叠空项目」开关，均支持独立关闭还原原生。
- **翻译深度切换与 `/compact` 4 套场景化预设**：语言设置新增「保留技术术语 / 完整翻译」秒切开关，不重下词库即可按偏好保留开发术语；`/compact` 预设升级为 4 套差异化方案（精简保留、开发排障、断点续做、新增「阶段收口」），并防止压缩后误将历史附件当作新任务自动开工。

#### 优化与调整

- **控制室设置页层级与 Claude 桌面端视觉打磨**：重组设置组父子视觉层级与折叠摘要，收敛行间分割线与控件边框为更轻盈的柔面风格，将高频子选项收拢为单行条件芯片并去除冗余副标题（改为悬浮提示）；新增带二次确认的「恢复默认设置」，并移除低效的界面文字采集工具、将验证中的侧栏扩展锁定为实验室「侧栏 DEMO」。
- **配额刷新合规化与双环视觉精修（[#27](https://github.com/eosglyph/agy-claude-studio/issues/27)）**：手动刷新配额改由宿主可用的原生上下文圆环间接触发官方接口（未启用原生指示器时给出引导提示），同时解除 Studio 上下文环模式下对原生环的强制隐藏；新增双环样式切换（默认 18px Claude 暖调精修双环 / 22px 青蓝双环），上下文弹窗顶部改为双行排版防止长模型名截断。
- **消息流工具分组分类计数与常驻右栏动态最窄宽（[#14](https://github.com/eosglyph/agy-claude-studio/issues/14)）**：展开后的工具分组行新增各动作类别计数摘要并加固宿主选择器兼容；三栏常驻右栏改按当前机器字体、缩放与语种动态计算舒适最小宽度，兼顾标题可读性与窄窗让位。
- **词库匹配提速、技能体验与安装包精简**：界面汉化引入正则分桶索引降低高频匹配开销；内置技能回复现附带一键打开控制室胶囊链接，更新日志抓取脚本进一步合并批量翻译请求；Windows 安装器外壳解除版本硬编码并移除废弃旧版组件，维护更轻便。

#### 问题修复

- **修复新对话 / 首页常驻右栏与多项功能退化（[#26](https://github.com/eosglyph/agy-claude-studio/issues/26)）**：修正切换到新对话或首页视图时独立三栏常驻右侧栏脱离接管、首页看板识别异常等问题，确保首页与对话页切换无缝衔接。
- **修复右侧栏闪白抖动、运行状态卡滞与流式首字停滞**：消除切换会话时控制室首帧闪白与上下文区块反复清空重绘；当宿主会话列表接口超时时自动切换高速同源轨迹摘要并加入失败冷却，补齐新版左侧栏加载图标兜底与宿主活动信号即时唤醒，解决后台运行态误显「空闲」或长期卡在「等待首字」的问题。
- **修复对话有序列表滚动晃动与 `/compact` 后上下文残留**：隔离助手回复 Markdown 列表渲染流并加入样式门禁，消除长文翻页时列表文本漂移重叠；修复 `/compact` 压缩后上下文弹窗仍残留压缩前占用明细以及「工具执行结果」混入非工具项的问题。
- **修复双环配额回退、外部路径右键与长对话小螃蟹状态**：修正后台状态刷新将手动获取的 5h/7d 双窗口快照覆盖回单环的问题；恢复聊天链接对工作区外本地路径的右键打开/定位/复制支持并补齐安全校验；为长对话补充作用域化运行态兜底，修复小螃蟹偶尔提前休眠的问题（感谢 [@Illusion53](https://github.com/Illusion53) 贡献 [#30](https://github.com/eosglyph/agy-claude-studio/pull/30)）。
- **修复 Sidecar 启动锁目录、代理回环白屏与长对话重复样式堆积**：优化控制室后台进程工作目录与 `NO_PROXY` 本地回环补全，减少代理环境异常与 Windows 升级锁文件问题，并对长对话重复注入的匿名样式去重以减轻内存与重绘负担。

---

### What's New in v2.5.0

`v2.5.0` is a comprehensive update spanning thought translation, quota & context indicators, context-menu productivity, Studio UX polish, and runtime stability: OpenAI-compatible thought translation with model list fetching and 6-level reasoning effort ([#15](https://github.com/eosglyph/agy-claude-studio/issues/15)), an expanded context-menu suite with native quote pills, a redesigned flat Studio Settings hierarchy, persistent Home usage with opt-in history sync ([#31](https://github.com/eosglyph/agy-claude-studio/pull/31)), native context-ring enhancements and compliant quota refresh ([#22](https://github.com/eosglyph/agy-claude-studio/issues/22), [#27](https://github.com/eosglyph/agy-claude-studio/issues/27)), and swarm/subagent notification filtering ([#7](https://github.com/eosglyph/agy-claude-studio/issues/7)).

#### New Features

- **OpenAI-Compatible Thought Translation ([#15](https://github.com/eosglyph/agy-claude-studio/issues/15))**: Connect self-hosted or third-party OpenAI-compatible Chat Completions endpoints (HTTPS required for public hosts; compatible with Index-Translate and similar services) alongside Google Translate and Google AI Studio, featuring searchable `/models` discovery, 6-level reasoning effort selection (with automatic fallback retry on HTTP 400), nested reasoning-tag stripping, and an inline hint for Antigravity's Detailed conversation mode.
- **Expanded Context Menus & Native Quote Pills**: Extended right-click actions beyond chat file links to chat images, installed plugin cards (open folder / copy path / enable-disable), and the right-hand file tree—supporting **Open with** (detecting local editors/terminals with line:column jumps on supported editors), Windows file-object copy, and quoting as Antigravity's native blue pills with automatic text fallback (reusing image URIs without re-uploading); all four menus default to enabled with 2×2 toggles.
- **Native Context Ring Enhancements & Top Quota Reset Countdown ([#22](https://github.com/eosglyph/agy-claude-studio/issues/22), [#32](https://github.com/eosglyph/agy-claude-studio/pull/32))**: Adds persistent percentage display, red high-usage alerts, and a one-click `/compact` button inside Antigravity's native context popover in Dual Rings or Native-only mode; adds a reset-countdown label mode to the top quota pill (thanks to [@M47E1](https://github.com/M47E1) in [#32](https://github.com/eosglyph/agy-claude-studio/pull/32)).
- **Persistent Home Usage & Opt-In History Sync ([#31](https://github.com/eosglyph/agy-claude-studio/pull/31))**: Migrated Home usage totals to a dedicated local cache that persists across restarts, and added an opt-in pauseable **Sync History** flow backed by lightweight metadata RPCs to cover large and archived conversations without touching host databases (metadata-only entries may use approximate date buckets; thanks to [@Illusion53](https://github.com/Illusion53) in [#31](https://github.com/eosglyph/agy-claude-studio/pull/31)).
- **Swarm & Subagent Notification Filtering ([#7](https://github.com/eosglyph/agy-claude-studio/issues/7))**: Added a default-on **Main conversations only** filter to silence stop notifications from `/swarm` workers, subagents, and browser child sessions, plus fallback transcript-span duration estimation when turn-start timing is unavailable so minimum-duration filtering applies to successful stops with known durations.
- **Compact Chat Layout, Unread Title Badge & Sidebar Project Tree Guides**: Added opt-in toggles for compact message spacing, background completion counts in the window title, and left-sidebar `1px` project tree guide lines, active-project highlighting, and empty-project collapsing—all individually toggleable.
- **Translation Depth Toggle & 4 Differentiated `/compact` Presets**: Switch instantly between **Keep technical terms** and **Full translation** locally without re-downloading packs; upgraded `/compact` presets to 4 distinct modes (Clean, Dev Debug, Continue, and new **Milestone Handoff**) with safeguards preventing post-compaction auto-runs on re-attached historical images.

#### Improvements

- **Studio Settings Hierarchy & Borderless Claude Desktop Polish**: Reorganized Settings with clear parent-child clusters, collapsible summaries, single-line conditional chips, hover-only secondary hints, softer dividers/controls, and a two-step **Reset to defaults** confirmation; retired the unused UI string collector and locked the work-in-progress sidebar extensions preview as a Labs demo.
- **Compliant Quota Refresh & Dual-Ring Visual Refinement ([#27](https://github.com/eosglyph/agy-claude-studio/issues/27))**: Manual quota refreshes now trigger Antigravity's native context indicator when available (with guidance when disabled); unlocked keeping the native ring visible in Studio context-ring mode, added an 18px warm Claude vs. 22px vivid dual-ring style choice, and wrapped long model names onto two lines in the context popover.
- **Tool-Group Category Counts & Dynamic Dock Minimum Width ([#14](https://github.com/eosglyph/agy-claude-studio/issues/14))**: Expanded tool groups now display per-category step counts with resilient selector fallbacks; the persistent 3-column Studio dock dynamically measures its comfortable minimum width for the active font, scale, and locale while yielding cleanly in narrow windows.
- **Faster Localization Indexing, Polished Skills & Slimmer Windows Shell**: Added bucketed regex indexing for low-overhead localization, added clickable `sidecar://` Studio links to built-in skills with batched changelog translation, and decoupled the Windows `.exe` installer shell from hardcoded release versions while removing legacy watcher code.

#### Bug Fixes

- **Fix Persistent Dock & Home/New Chat View Regressions ([#26](https://github.com/eosglyph/agy-claude-studio/issues/26))**: Resolved persistent 3-column Studio dock detachment and Home dashboard detection failures when switching to New Chat / Home views.
- **Fix Studio First-Paint Flash, Live-Tasks Stalls & Streaming TTFT Lag**: Eliminated white first-paint flashes and inspector redraw churn on conversation switches; added fast trajectory-summary fallback with timeout cooldown, updated loading-spinner selectors, and wired instant host activity wakeups so running sessions no longer appear idle or get stuck on "Waiting for first token".
- **Fix Ordered-List Scroll Jitter & Post-`/compact` Context Leftovers**: Isolated assistant Markdown list flow with automated CSS gates to prevent text drift/overlap while scrolling, cleared pre-checkpoint context metrics immediately after `/compact`, and filtered non-tool items out of **Tool Results**.
- **Fix Dual-Ring Fallback Overwrites, External File Actions & Long-Chat Mascot State**: Prevented background status updates from reverting manual 5h/7d quota snapshots back to single-ring fallback; restored safe external local-path reveal/open/copy from chat links; and added scoped DOM running-signal fallback so Clawd stays active during long conversations (thanks to [@Illusion53](https://github.com/Illusion53) in [#30](https://github.com/eosglyph/agy-claude-studio/pull/30)).
- **Fix Sidecar Directory Locking, Proxy Loopback White Screens & Duplicate Style Growth**: Hardened Sidecar working-directory setup and `NO_PROXY` loopback coverage to prevent Windows upgrade locks and proxy white screens, and deduplicated repeated anonymous stylesheets in long conversations.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.4.2...v2.5.0

---

## [v2.4.2] - 2026-12-07

> [中文](#v242-更新亮点) · [English](#whats-new-in-v242)

### v2.4.2 更新亮点

`v2.4.2` 聚焦于后台性能减负、原生分支体验对齐与架构重构：大幅降低控制室侧栏轮询与长对话轨迹读取带来的内存和 CPU 占用，补齐官方原生分支自动命名与图标统一，并完成全项目零构建模块化拆解与中英文文档精简（[#28](https://github.com/eosglyph/agy-claude-studio/pull/28)）。

#### 优化与调整

- **大幅降低侧栏轮询与后台资源占用**：将控制室「对话」页原有的交错双定时器合并为自适应单节拍（前台运行 5 秒 / 空闲 20 秒、失焦自动降频、切离对话页即刻暂停），并在后端共享 3 秒索引缓存与在途请求合并，日常侧栏后台请求频次下降一半以上；同时打通宿主窗口真实焦点状态，点回主输入框不再误判为后台失焦。
- **首页用量统计与长对话上下文读取减负**：首页历史统计改为按访问分批补读并跳过已归档、超长与超过 30 天的旧对话全量读取；活跃会话优先复用宿主内存快照，并收口全量与子智能体读取并发上限及超长父会话复用周期，显著减轻重度多会话场景下的内存上涨与卡顿。
- **原生分支体验统一与词库微调**：通过 Antigravity 官方原生按钮/菜单创建的分支现同样自动追加 `(Fork)` 标题后缀；分支按钮与侧栏角标统一为 Material `fork_left` 图标，并补全侧栏菜单中 `Subtitle` 的 4 语种词条。
- **零构建模块化架构升级与文档精简（[#28](https://github.com/eosglyph/agy-claude-studio/pull/28)）**：完成运行时、样式表、控制室后端/前端与测试套件的模块化拆解及仓库自动化质量门禁，并将中英文 README 精简为清晰速览配专题文档与配置参考。

#### 问题修复

- **修复首页用量归属与历史统计边界问题**：修正分支会话轻量统计误将父会话历史归到分支当天的偏差，防止空响应覆写已有历史用量记录，并修复轻量读取瞬时失败后长期不再重试与窗口化快照被误判为完整数据的问题。
- **修复控制室无缝升级过渡与异步竞态**：旧版控制室进程在线升级重启期间新增双语静态过渡页避免空白；快速切换会话或销毁视图时及时中止过期异步回写，避免界面错位或状态残留。

---

### What's New in v2.4.2

`v2.4.2` focuses on background resource efficiency, native fork polish, and zero-build modular architecture: significantly reducing memory and CPU overhead from Studio polling and large-conversation trajectory reads, aligning native fork auto-naming and iconography, and streamlining the codebase and bilingual documentation ([#28](https://github.com/eosglyph/agy-claude-studio/pull/28)).

#### Improvements

- **Unified Adaptive Studio Polling & Shared Backend Cache**: Consolidated the Chat tab's staggered timers into a single adaptive cadence (5s active / 20s idle in foreground, slower when unfocused, paused off-tab) backed by a shared 3-second index cache and in-flight request deduplication—cutting steady-state sidecar RPC volume by over half while forwarding real host-window focus so clicking back into the main composer never triggers false background throttling.
- **Lighter Home Rollup & Long-Conversation Context Reads**: Switched Home usage aggregation to bounded per-visit batching while skipping full reads for archived, oversized, or 30+ day old threads; active conversations now prefer complete in-memory host snapshots with capped full/subagent read concurrency and reuse windows for large parent threads.
- **Native Fork Parity & Locale Polish**: Conversations forked via Antigravity's native button or menu now automatically receive the `(Fork)` title suffix as well; unified fork actions and sidebar indicators to Material `fork_left` icons and added 4-language translations for the singular `Subtitle` menu label.
- **Zero-Build Modularization & Streamlined Docs ([#28](https://github.com/eosglyph/agy-claude-studio/pull/28))**: Modularized the runtime, stylesheets, Studio sidecar, and test suites with automated hygiene gates, and condensed the bilingual READMEs with dedicated guides and an up-to-date configuration example.

#### Bug Fixes

- **Fix Home Usage Attribution & Snapshot Edge Cases**: Prevented forked threads from misattributing inherited calls to the fork day, stopped empty responses from overwriting saved historical usage, added 5-minute retries after transient lightweight-read failures, and rejected shifted/windowed snapshots from being treated as full trajectories.
- **Fix Upgrade Transition Page & Stale Async Writes**: Added a bilingual restart transition page for smoother in-place Studio upgrades and hardened async guards to discard stale writes on rapid conversation switches or teardown.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.4.1...v2.4.2

---

## [v2.4.1] - 2026-12-05

> [中文](#v241-更新亮点) · [English](#whats-new-in-v241)

### v2.4.1 更新亮点

`v2.4.1` 带来消息级会话分支（[#19](https://github.com/eosglyph/agy-claude-studio/issues/19)）、侧边栏半透明毛玻璃与壁纸透底（[#16](https://github.com/eosglyph/agy-claude-studio/issues/16)）、5h / 7d 双窗口同心圆环配额显示（[#24](https://github.com/eosglyph/agy-claude-studio/issues/24), [#25](https://github.com/eosglyph/agy-claude-studio/pull/25)）与思考过程翻译正式版转正，重组 10 栏无框折叠设置页，补齐 Antigravity `v2.38.0` 全面汉化，并修复常驻右栏主题同步（[#20](https://github.com/eosglyph/agy-claude-studio/issues/20)）与配额兜底合池（[#17](https://github.com/eosglyph/agy-claude-studio/issues/17)）等问题。

#### 新功能

- **消息级会话分支与分支标识（[#19](https://github.com/eosglyph/agy-claude-studio/issues/19)）**：已完成 AI 回复操作栏新增分叉按钮，可从任意步骤原地分叉新对话；分叉后自动追加 `(Fork)` 标题后缀并在左侧栏标注分支图标与来源提示，官方开放原生分叉按钮时自动退让。
- **侧边栏半透明毛玻璃与壁纸透底（[#16](https://github.com/eosglyph/agy-claude-studio/issues/16)）**：合并为单一「毛玻璃质感」开关与折叠式「侧边栏不透明度（`0%–100%`）」滑块——默认 `100%` 实色、调低开启半透明磨砂、`0%` 纯透底适配壁纸插件；「跟随宿主」配色自动透底并自适应增强高透明文字与控件可读性，浮层与弹窗始终保持清晰对比。
- **5h / 7d 双窗口配额显示（[#24](https://github.com/eosglyph/agy-claude-studio/issues/24), [#25](https://github.com/eosglyph/agy-claude-studio/pull/25)）**：右下角配额圆环与顶部上下文条同步展示 5 小时与 7 天双窗口余量，配额详情浮窗升级为双窗口进度展示并自适应主题毛玻璃效果。
- **思考过程翻译正式开放 & 设置页 10 栏重组**：思考过程翻译正式解除测试版限制，独立为设置侧栏「翻译」页（默认按需点击翻译，保留「实验」栏专放测试版功能）；优化四级标题层级并将同页依赖子项改为无框条件折叠，界面更清爽。

#### 优化与调整

- **恢复右下角圆环上下文模式与双环指引（[#21](https://github.com/eosglyph/agy-claude-studio/issues/21)）**：圆环指标重新提供「上下文剩余 / 上下文已用」选项（默认保持模型配额剩余），并在「互补双环」说明中补充宿主开启路径提示。
- **Antigravity `v2.38.0` 全面汉化与凭据防误翻**：补齐 `v2.38.0` 环境与凭据页、新版设置、侧栏菜单、Apps 及官方分支 4 语种离线词库（新增 194 条词条与 15 条规则），同时保护用户自定义凭据名称与描述不被误翻。

#### 问题修复

- **修复常驻右栏下「跟随宿主」配色失效（[#20](https://github.com/eosglyph/agy-claude-studio/issues/20)）**：三栏常驻 Claude Studio 现可实时同步宿主主题配色变量，不再因默认浅色回退值而错显白底。
- **修复配额冷启动合池与快照保护（[#17](https://github.com/eosglyph/agy-claude-studio/issues/17), [#18](https://github.com/eosglyph/agy-claude-studio/pull/18)）**：冷启动兜底按同池模型合并展示共享数量、未知周期改用中性标签，且过期或异常缓存不再覆盖已有的手动刷新快照。
- **修复全关休眠与配置迁移边界**：关闭用量统计总开关时折叠子项不再阻止全关休眠；升级至新版时自动保留原有透明度与测试版翻译偏好，关闭翻译后仍保留本地 API Key 清除入口。

---

### What's New in v2.4.1

`v2.4.1` introduces message-level conversation forking ([#19](https://github.com/eosglyph/agy-claude-studio/issues/19)), translucent frosted sidebar glass with wallpaper passthrough ([#16](https://github.com/eosglyph/agy-claude-studio/issues/16)), 5h / 7d dual-window quota indicators ([#24](https://github.com/eosglyph/agy-claude-studio/issues/24), [#25](https://github.com/eosglyph/agy-claude-studio/pull/25)), and general availability for thought-summary translation in a reorganized 10-rail Settings layout, alongside full Antigravity `v2.38.0` localization and fixes for docked host-theme syncing ([#20](https://github.com/eosglyph/agy-claude-studio/issues/20)) and quota fallback grouping ([#17](https://github.com/eosglyph/agy-claude-studio/issues/17)).

#### New Features

- **Message-Level Conversation Fork & Badges ([#19](https://github.com/eosglyph/agy-claude-studio/issues/19))**: Adds a Fork button on completed AI replies to branch a new conversation from any step, auto-appends `(Fork)` to the new title, and marks forked threads with a subtle sidebar icon and parent tooltip (automatically yielding when Antigravity enables native forking).
- **Translucent Sidebar Glass & Wallpaper Passthrough ([#16](https://github.com/eosglyph/agy-claude-studio/issues/16))**: Unified **Frosted Glass** toggle with a collapsible **Sidebar Opacity (`0%–100%`)** slider (`100%` solid by default, `<100%` frosted, `0%` full passthrough for wallpaper extensions); **Host Native** palette passes through automatically with adaptive text/control contrast while popovers stay crisp and opaque.
- **5h / 7d Dual-Window Quota Indicators ([#24](https://github.com/eosglyph/agy-claude-studio/issues/24), [#25](https://github.com/eosglyph/agy-claude-studio/pull/25))**: Displays both 5-hour and 7-day model quota windows on the bottom-right ring, top context bar pill, and theme-adaptive quota popover.
- **Thought Translation GA & 10-Rail Settings Reorganization**: Graduated thought-summary translation out of the pre-release gate into its own **Trans** tab (on-demand by default; **Labs** stays dedicated to pre-release previews), improved 4-tier heading clarity, and collapsed inactive dependent sub-options inline.

#### Improvements

- **Restored Context Ring Modes & Host Path Hints ([#21](https://github.com/eosglyph/agy-claude-studio/issues/21))**: Brought back **Context Remaining / Used** options on the Studio ring (default remains **Quota Remaining**) and added localized Antigravity settings paths to the **Dual Rings** description.
- **Full Antigravity `v2.38.0` Localization & Credential Protection**: Added 194 static entries and 15 dynamic rules across all 4 locale packs covering `v2.38.0` Environments/Credentials, Settings, Sidebar menus, Apps, and official Fork strings, while shielding user credential names and descriptions from translation.

#### Bug Fixes

- **Fix Docked Studio Host-Theme Syncing ([#20](https://github.com/eosglyph/agy-claude-studio/issues/20))**: Bridges host CSS theme variables into persistent docked Claude Studio panels and avoids false light-mode lock from preload fallbacks.
- **Fix Cold-Start Quota Pool Grouping & Snapshot Protection ([#17](https://github.com/eosglyph/agy-claude-studio/issues/17), [#18](https://github.com/eosglyph/agy-claude-studio/pull/18))**: Groups same-provider fallback pools with shared-model counts, labels unknown reset windows neutrally, and prevents stale or failed host reads from overwriting manual quota snapshots.
- **Fix All-Off Dormancy & Config Upgrade Edge Cases**: Hidden HUD sub-options no longer block full dormancy when Usage Stats is disabled; schema upgrades preserve legacy opacity and beta auto-translate preferences, and a lightweight key-clear action remains available when thought translation is turned off.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.4.0...v2.4.1

---

## [v2.4.0] - 2026-12-04

> [中文](#v240-更新亮点) · [English](#whats-new-in-v240)

### v2.4.0 更新亮点

`v2.4.0` 是一次面向日常体验与底层稳定性的大版本更新：新增消息流步骤卡片与折叠头统计摘要（[#5](https://github.com/eosglyph/agy-claude-studio/issues/5)）、配额耗尽自动重试、9 栏侧边设置轨与实验性思考过程翻译，支持每一项改动单独开关（全部关闭即可还原原版界面），并完成 Antigravity `v2.37.0`–`v2.38.0` 全面适配、配额被动缓存与多轮性能优化。

#### 新功能

- **消息流步骤视觉升级与折叠头统计摘要（[#5](https://github.com/eosglyph/agy-claude-studio/issues/5)）**：展开后的思考块与工具步骤支持「Claude 卡片（默认）/ 导引线 / 关闭」三种风格及 8 类线框动作图标；原生「已运行」折叠头右侧新增轻量统计摘要（进度数、工具步数与思考次数），收起状态也能一眼了解执行规模。
- **配额耗尽自动重试与 Claude 风格限额卡片（[#11](https://github.com/eosglyph/agy-claude-studio/issues/11)）**：遇到模型额度耗尽提示时可勾选「额度恢复后自动重试」，自动解析重置时刻并按 `+1 / +5 / +30 分钟` 三档退避重试；同时将原生限额提示整理为精简底条与对话内统一限额卡片，手动干预或切换会话时自动撤回。
- **设置页 9 栏侧边图标轨与实验性思考过程翻译（[#9](https://github.com/eosglyph/agy-claude-studio/issues/9)）**：设置页重组为左侧 9 栏贴边图标轨（独立拆分「效率」与「实验」分组、多语种词库单行折叠、毛玻璃提示胶囊）；开启测试版通道后可在「实验」栏启用思考过程翻译，支持三态切换、自动展开与自备 Gemini API Key 精翻。
- **按需自由开关，全关即还原原版界面**：补齐「限额恢复自动重试」「`/compact` 增强」与「跟随宿主 Logo」选项；每一项改动都可单独关闭，把所有功能开关关掉后，界面样式、快捷键与后台监听都会彻底休眠，不用卸载就能一键回到 Antigravity 原版外观与交互。

#### 优化与调整

- **Antigravity `v2.37.0`–`v2.38.0` 适配与互补双环**：对接原生上下文指示器并默认开启「互补双环」（原生环显示上下文，Studio 环专注模型配额剩余 / 已用，也可关闭交还原生）；移除与原生图标重复的周期表紫色入口（点击模型名直开），重塑输入框时自动隐藏冲突的季节叠层，并补全 `v2.37`–`v2.38` 4 语种词条与工具分组摘要翻译。
- **配额查询改为被动读取本地缓存（[#12](https://github.com/eosglyph/agy-claude-studio/issues/12)）**：移除每 25 秒的后台自动额度轮询，直接复用宿主本地配额缓存，手动刷新增加 180 秒冷却保护。
- **热路径性能与翻译传输再减负**：移除 53 处宽范围样式选择器并优化多处高频 DOM 扫描与布局测量，消除稳态冗余重排与关闭态后台开销；全链路翻译升级为 POST 分段传输，突破 URL 长度上限，避免思考过程、插件市场与更新日志长文本被截断。
- **技能指南、更新日志脚本与默认体验升级**：Antigravity 更新日志脚本升级为总览表、完整章节与批量翻译输出；内置技能同步补充 Windows 非 TUN 代理排查指引；开箱默认启用步骤卡片样式，并清理历史废弃脚本。

#### 问题修复

- **修复 `v2.37+` 无边框布局与内置浏览器兼容**：修正无边框窗口下常驻右栏顶部安全区与折叠按钮遮挡、打开内置浏览器时画面黑屏，以及三栏模式下辅助浏览器宽度收口问题。
- **修复看图灯箱遮挡、标题栏取色与拖拽高亮（[#10](https://github.com/eosglyph/agy-claude-studio/issues/10)）**：修正毛玻璃模式下全屏看图顶部操作胶囊被高图遮挡、Windows 右上角窗口三键取色偏差、跨明暗主题边框高光，以及文件拖入输入框时高亮溢出。
- **修复 `v2.37` 对话正文误翻与模型抽屉交互**：保护助手正文区域不被界面汉化误翻；修复模型抽屉状态同步与套餐锁定分组过滤，并补齐元素周期表 `Extra High` 选项与编排器偏好同步。
- **修复 15+ 项跨平台与日常稳定性问题**：涵盖带 BOM 配置文件保护、`/compact` 后旧统计残留清理、删除会话后保留首页历史用量统计、宽表格横向滚动、双滚动条与丝滑光标越界、小螃蟹与滑块拖拽中断复位、代理环境下本地回环防控制室白屏、Windows 热更新/卸载目录锁死与重启代理传递安全，以及安装器 High-DPI 缩放与自删兼容。

---

### What's New in v2.4.0

`v2.4.0` is a major feature and stability release introducing stream step cards with lightweight Worked-for header summaries ([#5](https://github.com/eosglyph/agy-claude-studio/issues/5)), quota auto-retry, a 9-rail Settings layout with experimental thought translation, full per-feature toggles that cleanly restore stock Antigravity when turned off, full Antigravity `v2.37.0`–`v2.38.0` compatibility, passive quota caching, and extensive performance hardening.

#### New Features

- **Stream Step Visuals & Worked-for Header Summary ([#5](https://github.com/eosglyph/agy-claude-studio/issues/5))**: Style expanded reasoning and tool steps with **Claude Card (default)**, **Guide Line**, or **Off** plus 8 wireframe action icons, and show lightweight progress, tool-step, and reasoning counts right beside the native **Worked for** header even when collapsed.
- **Quota Auto-Retry & Unified Claude Quota Cards ([#11](https://github.com/eosglyph/agy-claude-studio/issues/11))**: Opt in to automatic retry after model quota resets with `+1 / +5 / +30 min` backoff, paired with a slim bottom bar and unified in-chat Claude-style quota card that cancels cleanly on manual actions or conversation switches.
- **9-Rail Settings Panel & Experimental Thought Translation ([#9](https://github.com/eosglyph/agy-claude-studio/issues/9))**: Reorganized Settings into a 9-icon side rail with dedicated **Efficiency** and **Labs** tabs, 1-line collapsible language packs, and adaptive glass toasts; opt into the pre-release channel to unlock **Labs** thought-summary translation (tri-state toggle, auto-expand, and optional BYOK Gemini API key).
- **Every Feature Toggleable — Turn All Off for Stock UI**: Added toggles for **Quota Auto-Retry**, **`/compact` Enhancements**, and **Host Default Logo**; disable any tweak individually, or turn every toggle off to put styling, listeners, and background timers completely to sleep and return to stock Antigravity without uninstalling.

#### Improvements

- **Antigravity `v2.37.0`–`v2.38.0` Support & Complementary Dual Rings**: Paired the native context indicator with a default-on **Dual Rings** mode (native ring for context, Studio ring for quota left/used, or disable Studio's ring), removed the duplicate periodic sparkle icon (click the model name directly), hid conflicting seasonal composer overlays when restyled, and updated 4-language packs including tool-group summary phrases.
- **Passive Local Quota Cache ([#12](https://github.com/eosglyph/agy-claude-studio/issues/12))**: Removed 25-second background quota polling in favor of passively reading the host's local quota cache, with a 180-second manual refresh cooldown.
- **Lower Hot-Path Overhead & Chunked POST Translation**: Eliminated 53 broad style selectors and added caching/dirty guards across frequent DOM scans and layout measurements, removing steady-state reflows and off-state background work; upgraded translation requests to chunked POST bodies so long thought, marketplace, and changelog texts are no longer truncated by URL length limits.
- **Skills, Changelog Fetcher & Defaults**: Upgraded the built-in Antigravity changelog script with an overview table, full sections, and batched translation; added Windows non-TUN proxy troubleshooting to built-in skills; enabled Card step visuals by default and removed legacy companion scripts.

#### Bug Fixes

- **Fix `v2.37+` Inset-Shell & Built-in Browser Compatibility**: Fixed persistent dock top safe-area alignment and collapse-button overlap in frameless windows, black screens in the built-in browser hole, and auxiliary browser width clamping.
- **Fix Media Lightbox, Titlebar Controls & Drag Highlight ([#10](https://github.com/eosglyph/agy-claude-studio/issues/10))**: Fixed floating lightbox controls falling behind tall images under frosted glass, Windows titlebar control color mismatches, cross-theme shell edge contrast, and composer drag-over highlight overflow.
- **Fix `v2.37` Prose Mistranslation & Model Picker Sync**: Shielded agent response prose from UI translation, kept model drawer state in sync while filtering plan-locked groups, and added periodic `Extra High` and orchestrator preference sync.
- **15+ Cross-Platform & Stability Fixes**: Resolved UTF-8 BOM config preservation, stale breakdown state after `/compact`, preserving home usage totals after deleting conversations, wide table horizontal scrolling, double scrollbars, smooth-caret overflow, pointer-cancel resets for the crab and slider, loopback proxy bypass to prevent blank Studio panels, Windows directory locking during upgrades, safer relaunch proxy passing, and Windows installer High-DPI scaling/self-cleanup.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.3.1...v2.4.0

---

## [v2.3.1] - 2026-12-01

> [中文](#v231-更新亮点) · [English](#whats-new-in-v231)

### v2.3.1 更新亮点

`v2.3.1` 聚焦性能根治、用量可读性与跨平台安装：彻底修复内置预览面板打开 PDF 卡死与待机高 GPU 占用（[#8](https://github.com/eosglyph/agy-claude-studio/issues/8)），新增用量圆环与顶部上下文条的「剩余 / 已用」百分比切换（[#6](https://github.com/eosglyph/agy-claude-studio/issues/6)），并推出 macOS / Linux 零依赖一键安装脚本 `install.sh`。

#### 新功能

- **用量圆环与顶部上下文条支持「剩余 / 已用」切换（[#6](https://github.com/eosglyph/agy-claude-studio/issues/6)）**：右下角圆环支持上下文剩余 / 已用、模型配额剩余 / 已用 4 种模式，顶部上下文条也可切换为优先显示已用百分比（告警色始终按真实余量提醒）。
- **脚本输出卡片支持 Markdown 表格**：聊天区内嵌宽屏卡片现可正常排版对齐表格，内置仓库数据日报脚本同步升级为双表展示。
- **macOS / Linux 一键安装脚本 `install.sh`**：零依赖自动下载校验插件包并无损保留个人配置与自定义脚本，支持 `--status`、`--uninstall` 与离线安装。

#### 优化与调整

- **编排器译名回调与图标更新**：将「协作模式」回调为更贴合原意的「编排 / 编排模式 / 编排器」，并重绘快捷开关图标。
- **精简跨平台发布链路**：移除已停发的 macOS DMG 构建任务，缩短构建耗时并降低维护负担。

#### 问题修复

- **修复预览面板打开 PDF 卡死与误翻（[#8](https://github.com/eosglyph/agy-claude-studio/issues/8)）**：4 页 PDF 渲染耗时从 `39.58s` 降至 `0.77s`，且不再误翻 PDF 正文。
- **修复窗口待机高 CPU / GPU 占用（[#8](https://github.com/eosglyph/agy-claude-studio/issues/8)）**：窗口隐藏时自动暂停小螃蟹动画与后台轮询，待机 GPU 占用从 ~`82%` 降至 `0~1%`；隔离非宿主页面与无关 iframe，避免样式污染和卡顿。
- **修正设置页更新按钮图标**：统一「检查更新」与「一键更新」按钮图标，消除图标错位。

---

### What's New in v2.3.1

`v2.3.1` focuses on resolving PDF preview freezes and high idle GPU usage ([#8](https://github.com/eosglyph/agy-claude-studio/issues/8)), adding Remaining / Used percentage switching to usage indicators ([#6](https://github.com/eosglyph/agy-claude-studio/issues/6)), and introducing a zero-dependency `install.sh` one-liner for macOS and Linux.

#### New Features

- **Remaining / Used % Switching ([#6](https://github.com/eosglyph/agy-claude-studio/issues/6))**: Switch the bottom-right ring across 4 modes (Context Left / Used, Quota Left / Used) and toggle the top context bar to prioritize used percentage, while severity colors always track real remaining headroom.
- **Markdown Tables in Script Output Cards**: Wide in-chat script output cards now render formatted Markdown tables cleanly.
- **macOS / Linux One-Line Installer (`install.sh`)**: Zero-dependency script that downloads, verifies checksums, preserves personal data, and supports `--status`, `--uninstall`, and offline `--zip`.

#### Improvements

- **Orchestrator Wording & Icon**: Reverted the Chinese Orchestrator label to `编排 / 编排模式 / 编排器` and refreshed its toggle icon.
- **Leaner Release Pipeline**: Removed the retired macOS DMG build chain to keep CI and releases fast.

#### Bug Fixes

- **Fix PDF Preview Freeze & Text-Layer Mistranslation ([#8](https://github.com/eosglyph/agy-claude-studio/issues/8))**: Cuts 4-page PDF render time from `39.58s` to `0.77s` and prevents accidental translation of PDF text layers.
- **Fix High Idle CPU / GPU Usage ([#8](https://github.com/eosglyph/agy-claude-studio/issues/8))**: Automatically pauses pixel crab animations and background polling when the window is hidden (idle GPU drops from ~`82%` to `0–1%`), and skips non-host frames and unrelated iframes to avoid style recalculation overhead.
- **Fix Update Button Icons**: Aligned **Check for Updates** and **One-Click Update** icons in Settings.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.3.0...v2.3.1

---

## [v2.3.0] - 2026-11-28

> [中文](#v230-更新亮点) · [English](#whats-new-in-v230)

### v2.3.0 更新亮点

`v2.3.0` 推出独立三栏常驻 Claude Studio 侧栏与对话顶栏插件钉住，升级 5 套显式浅 / 深色配色，新增 Claude 风格环境分支菜单与 `/btw` 旁支提问追踪，并完成 Antigravity `v2.36.0` 本地化与多项稳定性加固。

#### 新功能

- **独立三栏常驻侧栏与顶栏插件钉住**：可将 Claude Studio 固定为最右侧独立第三栏，与浏览器、文件预览、终端共存不遮挡；全屏看图时自动让位、收起后留单枚 `✦` 按钮，并支持在「插件」菜单将任意侧栏插件一键钉到顶栏。
- **5 套显式浅色与深色配色**：提供 Claude 浅 / 深、Obsidian 浅 / 深与跟随宿主 5 套选择，完整覆盖代码块、图表、滑块与控制室，不再受宿主明暗限制。
- **环境分支菜单与 `/btw` 旁支提问追踪**：新增 Claude 风格 Git 分支 / Worktree 切换菜单；控制室「对话」页完整追踪 `/btw` 旁支提问，`/compact` 新增「继续压缩」预设并支持与 `/btw` 无感互换。
- **技能翻译胶囊与测试版更新通道**：为技能页新增按需「翻译说明」胶囊；设置页新增「接受测试版本推送」开关，支持提前体验测试版。

#### 优化与调整

- **Antigravity `v2.36.0` 本地化与按需语言包**：补全 4 语种新词条并防止旧云端包回退覆盖；繁体中文改为按需下载以缩减基础包体积。
- **模型胶囊与原生控件隔离**：`✦` 与模型名合为统一胶囊、思考强度独立等高；支持关闭自定义滑块保留原生思考控件，关闭输入框美化时完整隔离原生布局。
- **暖白 Windows 安装器与体验精修**：Windows 安装器升级为暖白界面并持久化快捷方式图标；Gemini 娘加载动效升级为 12 刻度光环；更新日志脚本支持自动中文翻译；升级时自动清理早期残留旧文件。
- **Windows 非 TUN 代理兼容（[#3](https://github.com/eosglyph/agy-claude-studio/issues/3) / [#4](https://github.com/eosglyph/agy-claude-studio/pull/4)）**：带调试端口重启 Antigravity 时自动保留进程级代理环境变量并补充排查文档，避免非 TUN 代理环境下重启断网或白屏（感谢 `@fexpopopoi`）。

#### 问题修复

- **多会话与宿主隔离修复**：隔离 CLI 宿主防止误注入；修复多会话桥接串扰、辅助栏关闭误判以及词库同步状态显示异常。

---

### What's New in v2.3.0

`v2.3.0` introduces an independent persistent 3-column Studio dock with titlebar plugin pinning, 5 explicit light and dark palettes, Claude-style Environment menus, full `/btw` side-question tracking, and Antigravity `v2.36.0` localization.

#### New Features

- **Persistent 3-Column Studio Dock & Titlebar Plugin Pinning**: Dock Claude Studio as an independent far-right pane alongside the browser, preview, or terminal with zero-frame auto-yield during full-screen previews, a compact `✦` toggle when collapsed, and one-click pinning for any sidecar plugin.
- **5 Explicit Light & Dark Palettes**: Choose from Claude Light/Dark, Obsidian Light/Dark, or Host Default across syntax highlighting, charts, sliders, overlays, and the Studio panel.
- **Environment Branch Menus & `/btw` Tracking**: Switch Git branches and worktrees from a Claude-style Environment menu; track `/btw` side questions in the Chat tab and swap `/compact` ↔ `/btw` seamlessly with a new Continue preset.
- **On-Demand Skills Translation & Beta Channel**: Added a "Translate Descriptions" pill for Skills settings and an opt-in pre-release channel toggle in Settings.

#### Improvements

- **Antigravity `v2.36.0` Localization & Lighter Base Pack**: Completed 4-language coverage with stale cloud pack protection and moved Traditional Chinese to on-demand download.
- **Unified Model Pill & Native Isolation**: Grouped `✦` with the model selector, separated the effort pill, added an option to keep native effort controls, and cleanly isolated native composer layout when restyling is off.
- **Warm Ivory Windows Installer & Polish**: Refreshed the Windows installer in warm ivory with persistent icons, upgraded the Gemini-chan loader to a 12-tick ring, added auto-translation to the changelog script, and automated legacy file cleanup on upgrade.
- **Windows Non-TUN Proxy Compatibility ([#3](https://github.com/eosglyph/agy-claude-studio/issues/3) / [#4](https://github.com/eosglyph/agy-claude-studio/pull/4))**: Preserves process-level proxy environment variables across Windows Antigravity relaunches and adds troubleshooting docs (thanks `@fexpopopoi`).

#### Bug Fixes

- **Session & Host Isolation**: Isolated CLI hosts from desktop injection and fixed multi-conversation bridge bleed, aux-pane close detection, and locale sync status states.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.2.3...v2.3.0

---

## [v2.2.3] - 2026-11-26

> [中文](#v223-更新亮点) · [English](#whats-new-in-v223)

### v2.2.3 更新亮点

`v2.2.3` 全面收敛为 Antigravity 原生插件架构：推出全新 Windows 一键原生安装器，补齐 Antigravity `v2.35.2` 本地化并支持粤语 / 日语按需下载，新增 Gemini 娘加载动效与聊天区宽屏脚本输出卡片，并完成一轮热路径性能优化。

> `v2.2.2` 被猫猫吃掉了

#### 新功能

- **Windows 一键原生安装器与通用插件包**：新版 `.exe` 直接部署并启用原生插件、自动定位自定义盘符安装路径，无损清理早期独立守护进程；同步提供跨平台 `plugin.zip`。
- **Gemini 娘加载动效**：设置页新增开关，可将开屏与面板加载转圈替换为 Gemini 娘与头顶刻度环，随时一键还原。
- **聊天区内嵌宽屏脚本输出**：工具页运行本地脚本后，完整 Markdown 结果以可收起宽屏卡片展示在输入框上方，不占对话上下文。
- **粤语 / 日语云端按需语言包**：粤语和日语改为在设置页按需下载、校验与更新，原地升级自动保留，进一步精简基础包体积。

#### 优化与调整

- **Antigravity `v2.35.2` 本地化补齐**：补全蜂群侧栏与新版界面文案；插件市场翻译遇限流时自动切换备用通道。
- **渲染与轮询减负**：消除输入框草稿与回合徽标重复计算，未聚焦时不执行光标测量，侧边栏表单未变化时不再打断编辑。
- **窄栏排版更紧凑**：重排控制室顶栏与三栏切换条，在窄栏宽度下保持单行清爽显示。

#### 问题修复

- **异步会话防串写**：切换回首页或新对话时自动丢弃迟到的旧会话统计，避免覆盖当前界面。
- **Windows 文件右键与统计修复**：修复聊天文件右键图标偏大与资源管理器定位偶发窗口闪烁问题，修正顶栏窗口数量统计。

---

### What's New in v2.2.3

`v2.2.3` unifies distribution around the native Antigravity plugin architecture with a new 1-click Windows installer, Antigravity `v2.35.2` localization with on-demand language packs, the Gemini-chan loader, wide in-chat script output cards, and targeted performance optimizations.

> `v2.2.2` was eaten by the cat

#### New Features

- **Native Windows 1-Click Installer & Universal ZIP**: Automatically deploys and enables the native plugin, locates custom install drives, cleans up legacy standalone watchers while preserving personal data, and ships alongside a cross-platform `plugin.zip`.
- **Gemini-chan Loading Spinner**: Optional toggle in Settings to replace splash and panel spinners with Gemini-chan and a tick ring.
- **Wide In-Chat Script Output Cards**: Displays full Markdown output from local scripts in a collapsible card above the composer without polluting conversation context.
- **On-Demand Cantonese & Japanese Packs**: Download, verify, update, or reset Cantonese and Japanese packs on demand while keeping the base package compact.

#### Improvements

- **Antigravity `v2.35.2` Localization**: Completed Swarm sidebar and UI coverage with automatic fallback when marketplace translation is rate-limited.
- **Lower Rendering & Polling Overhead**: Deduplicated draft and turn-badge scans, skipped smooth-caret measurements on unfocused editors, and avoided redundant sidecar form rebuilds.
- **Compact Narrow-Pane Header**: Tightened the Studio sidecar header and tab bar to stay clean on a single row.

#### Bug Fixes

- **Stale Async Session Guard**: Discards late stats responses after navigating back to Home or starting a new conversation.
- **Windows Context Menu & Counter Fixes**: Fixed oversized file context-menu icons, Windows file-reveal flicker, and the header window count.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.2.1...v2.2.3

---

## [v2.2.1] - 2026-11-26

> [中文](#v221-更新亮点) · [English](#whats-new-in-v221)

### v2.2.1 更新亮点

`v2.2.1` 聚焦本地安全加固与日常交互：新增聊天文件链接右键菜单，支持停用插件后自动停注并还原窗口，并全面收紧侧边栏通信、推送凭据、本地脚本与文件操作的权限边界。

#### 新功能

- **聊天文件链接右键菜单**：右击对话中的本地文件链接或提及胶囊，可直接「打开文件」「在文件夹中显示」或「复制完整路径」（设置页可随时开关）。
- **停用插件自动停注与还原**：在插件管理中关闭 Claude Studio 后立即停止注入并无损还原已打开窗口，重启不再重复注入。

#### 优化与调整

- **本地安全边界加固**：为侧边栏通信加上令牌鉴权、手机推送密钥脱敏与严格权限写入；收紧本地脚本运行隔离与超时终止，统一三端文件打开规则（可执行文件仅允许定位或复制路径），原地升级增加个人数据保护与失败回滚。
- **本地化补齐**：补充 `/btw` 等新增界面提示的 5 语言翻译，并在文档中补充旧版守护进程迁移指引。

---

### What's New in v2.2.1

`v2.2.1` focuses on local security hardening and everyday ergonomics, adding a chat file-link context menu, automatic teardown when the plugin is disabled, and stricter boundaries across sidecar messaging, notifications, scripts, and file actions.

#### New Features

- **Chat File-Link Context Menu**: Right-click local file links or mention pills in chat to open files, reveal in folder, or copy full paths (toggleable in Settings).
- **Auto-Teardown on Plugin Disable**: Disabling Claude Studio immediately stops injection, restores open windows cleanly, and stays inactive across restarts until re-enabled.

#### Improvements

- **Local Security Hardening**: Added token auth for sidecar messaging, masked push credentials with stricter file permissions, isolated local script execution with process-tree timeouts, restricted direct file-open to safe document/media types, and added data checks with rollback for in-place upgrades.
- **Localization**: Added 5-language translations for `/btw` and new UI prompts.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.2.0...v2.2.1

---

## [v2.2.0] - 2026-11-25

> [中文](#v220-更新亮点) · [English](#whats-new-in-v220)

### v2.2.0 更新亮点

`v2.2.0` 全新重构右侧三栏控制室，补齐 8 渠道手机推送提醒、本地脚本工具箱与 4 项原生技能，并完成 Antigravity `v2.35.x` 全面适配。

#### 新功能

- **三栏控制室全新改版（`对话 | 工具 | 设置`）**：新增「对话」实时状态页，一屏查看工作区、Git 分支、连接器、上下文明细及任务 / 子代理 / 蜂群实时进展；顶栏支持一键原地升级。
- **8 渠道手机推送提醒**：任务结束后自动推送（不占对话额度），支持 Server酱（含 28KB 完整 Markdown 回复）、Bark、ntfy、飞书、钉钉、企业微信、Telegram 与自定义 Webhook，可按耗时门槛与子代理状态过滤。
- **本地脚本工具箱与 4 项内置技能**：「工具」页支持登记并一键运行本机 Node / Python / Shell 脚本（内置 Antigravity 更新日志抓取脚本）；内置 `studio-setup`、`studio-doctor`、`studio-notify` 与 `studio-translation-protect` 4 项引导技能。
- **编排开关、`/compact` 预设与周期表同步**：模型选择器旁新增快捷开关并在运行期间防误触锁定；`/compact` 内置 4 套压缩预设；元素周期表可直接从 AI Studio 同步最新模型与配色。
- **插件市场按需翻译与免翻译保护**：插件市场顶部新增按需翻译胶囊；支持遵循通用免翻译标记与云端第三方插件保护名单，避免误翻其他插件。

#### 优化与调整

- **Antigravity `v2.35.x` 适配**：补齐 100+ 条新版词条，支持 React 拆分文本节点翻译。
- **视觉与默认体验精修**：三页切换为极简扁平样式与线性图标，常驻侧栏支持三选一并自动迁移旧配置，精简冗余用量选项并优化开箱默认配置。

---

### What's New in v2.2.0

`v2.2.0` redesigns the right-hand Claude Studio panel into a 3-tab control room and introduces 8-channel mobile push notifications, a local script runner, 4 built-in skills, and full Antigravity `v2.35.x` localization.

#### New Features

- **Redesigned 3-Tab Studio Panel (`Chat | Tools | Settings`)**: Added a live Chat status tab showing workspace, Git branch, connectors, context breakdown, and live task/subagent/swarm progress, plus 1-click in-place upgrades in the header.
- **8-Channel Mobile Push Alerts**: Sends automatic completion alerts via ServerChan (with up to 28KB full Markdown replies), Bark, ntfy, Feishu, DingTalk, WeCom, Telegram, and custom Webhooks with duration and subagent filters.
- **Local Script Runner & 4 Built-in Skills**: Run local Node / Python / Shell scripts from the Tools tab (including a built-in Antigravity changelog fetcher), accompanied by `studio-setup`, `studio-doctor`, `studio-notify`, and `studio-translation-protect`.
- **Orchestrator Toggle, `/compact` Presets & Periodic Sync**: Added a quick Orchestrator toggle with run-time lock protection, 4 `/compact` instruction presets, and direct AI Studio sync for the periodic model picker.
- **Marketplace Translation & Opt-Out Protocol**: Added an on-demand translate pill for the plugin marketplace and cloud-synced third-party translation protection rules.

#### Improvements

- **Antigravity `v2.35.x` Localization**: Added 100+ new strings and support for React split text nodes.
- **Flat Visual Polish & Defaults**: Unified all three tabs in a clean flat aesthetic, expanded right-pane pinning options with automatic migration, and streamlined out-of-the-box defaults.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/compare/v2.1.0...v2.2.0

---

## [v2.1.0] - 2026-11-22

> [中文](#v210-更新亮点) · [English](#whats-new-in-v210)

### v2.1.0 更新亮点

**Claude Studio（`eosglyph/agy-claude-studio`）**首个正式版本，基于上游 `0DNANCY/agy-claude-style v2.1.0` 独立演进，正式接入原生插件托管并带来控制面板、元素周期表选模与 60fps 思考强度滑块。

#### 新功能

- **原生插件托管与右侧「Claude Studio」面板**：接入 Antigravity 原生插件体系随宿主启停、不留后台孤儿进程，首次启用自动迁移旧版配置；右侧面板支持主题、动效、语言等所有选项实时生效。
- **Gemini 4 元素周期表模型选择器**：提供卡片式模型快选、分类筛选、即时搜索与思考档位切换，并支持生成 AI Studio 模型同步提示词。
- **独立毛玻璃开关与 60fps 思考强度滑块**：新增毛玻璃效果独立开关；重写 Codex 星云与 Claude 点阵两套 60fps 滑块并兼容 Antigravity `v2.33.1`。

#### 优化与调整

- **搭档插件协同与上游特性整合**：支持与 `antigravity-usage-monitor` 协同与免打扰翻译保护，整合上游 Swarm 蜂群侧栏 5 语言本地化与长对话轮次统计修复。

---

### What's New in v2.1.0

The inaugural release of **Claude Studio (`eosglyph/agy-claude-studio`)**, evolving independently from upstream `0DNANCY/agy-claude-style v2.1.0` with native plugin hosting, a live control panel, a periodic model picker, and 60fps effort sliders.

#### New Features

- **Native Plugin Hosting & Claude Studio Panel**: Runs natively with the Antigravity host lifecycle (no orphan watchers), auto-migrates legacy configs, and provides a live right-hand settings panel.
- **Gemini 4 Periodic Model Picker**: Card-based model selector with category filters, instant search, effort switching, and AI Studio sync prompt generation.
- **Glassmorphism Toggle & 60fps Effort Sliders**: Added an independent glass effect toggle and rebuilt 60fps Codex Nebula and Claude Dot-Matrix sliders for Antigravity `v2.33.1`.

#### Improvements

- **Partner Plugin Harmony & Upstream `v2.1.0` Merge**: Coordinated cleanly with `antigravity-usage-monitor` and integrated upstream Swarm 5-language localization and long-chat turn-badge fixes.

**Full Changelog**: https://github.com/eosglyph/agy-claude-studio/commits/v2.1.0

---

## [v2.1.0 (Upstream)] - 2026-11-22

`v2.1.0` 新增 **Swarm 蜂群侧栏（`/swarm` 面板）与 Plan / Orchestrator 模式完整 5 语言本地化**（#15），并修复了长对话虚拟列表及模型思考阶段输出下方轮次 HUD（`#T` 徽章）可能出现历史或残缺虚假信息的问题。

### 🌐 语言支持增强（Swarm UI 侧栏 & Plan / Orchestrator 模式，#15）
- **Swarm 蜂群侧栏（`/swarm` 面板）完整 5 语言本地化**：
  - Node（`cdp.js`）、Windows C#（`CdpClient.cs`）与 macOS Swift（`CdpClient.swift`）三端 CDP 目标过滤统一支持 `plugin://swarm--` 侧栏 OOPIF `iframe` 目标，并自动随主窗口语言切换通过轻量 `refreshConfig` 实时同步。
  - 新增 `sidecar-core.js` 侧栏精简运行时：在 `plugin:` 协议上下文下跳过主窗口 `style.css` 与 UI 增强，仅挂载可逆 DOM 翻译器，精准保护帖子正文、成员句柄、任务描述与叙述者视图，同时放行 `<select><option>` 筛选选项翻译，卸载时无损还原。
- **Plan / Orchestrator / Coordinator / Plugins 词典补齐**：
  - 扩充 `i18n-locales.js` 约 180+ 条 5 语言静态词条与 25 条动态正则规则，覆盖 Swarm 面板（Overview / Board / Members / Graph / Raw / Hive / Replay / GIF 导出）及主窗口新版 Orchestrator 模型设置、Coordinator/Subagent 控件、Pause/Resume 提示与插件管理界面。

### 🐛 Token HUD 轮次徽章（`#T`）精准对齐与思考态防串位修复
- **消除长对话思考阶段 `#T` 徽章盗用历史轮次问题**：
  - 修复在长对话虚拟列表仅挂载最近若干轮次（如 `#T12`～`#T20`）时，新提问处于“工作中 / 思考中”阶段因 `matchTurnByFiber` 返回 `null` 而掉入 `remainingTurns` 尾部回退队列、导致 `#T20` 下方的思考中节点错误挂载未渲染历史轮次（如 `#T11`）的问题。
  - 对缺失 Fiber 定位器的降级匹配施加严格的 DOM 先后单调性约束，并禁止自身已携带 Fiber 索引/时间戳的新轮次节点进入降级回退队列。
- **禁止进行中（思考中 / 流式生成中 / 工具执行中）轮次提前挂载残缺 HUD**：
  - 在 `usage-core.js` 中为仍包含 `status === 1` / `status === 2` 步骤或正在等待工具调用后模型响应的轮次标记 `inProgress: true`；在 `ui-runtime.js` 的 `extractFiberTurnContainer` 与多响应合并 `mergeFiberInfo` 中追踪 `hasRunningStep` / `isEmptySteps`（同时覆盖主会话与子智能体面板），确保模型思考期间下方不出现半成品或虚假 HUD，待生成完成后立即挂载完整 `#T` 统计。
- **防御发送瞬间缓存窗口期抢占与 0-Token 启动占位**：
  - 防止刚按下发送键、轨迹轮询尚未闭合上一轮 `nextUserStepIdx`（仍为 `Infinity`）的瞬间，新插入的 DOM 轮次节点覆盖抢占上一轮的 `#T` 徽章。
  - 过滤 `generatorMetadata` 启动期仅有 `chatStartMetadata` 尚无 `usage` token 的占位条目进入 `callList`（同时保留其实时上下文窗口占用更新）。

### 🧪 自动化测试扩充
- 全平台自动化测试扩展至 **90 项**（新增 Swarm 侧栏翻译器与 OOPIF 目标发现测试、20 轮虚拟列表 + 第 21 轮思考中四阶段防串位回归测试及未完成调用过滤测试）。

**Full Changelog**: https://github.com/0DNANCY/agy-claude-style/compare/v2.0.0...v2.1.0

---

## [v2.0.0] - 2026-11-21

`v2.0.0` 为重大架构与体验升级版本：正式引入 **「启动器托管模式（随宿主生灭、零后台常驻）」**（#4、#14），并全面整合 **PR #13**（@zhyan0603 / ZihanYAN）在守护进程安全加固、轻量配置热更新与 Token HUD 方面的深度优化。

### 🚀 启动器托管模式与双模式切换（#4、#14）
- **三端统一无窗启动器（`--launch` / `--managed`）**：
  - Windows `agy-claude-style-watcher.exe` 与 macOS `agy-claude-style-watcher` 新增 `--launch`、`--relaunch`、`--replace`、`--startup-grace <sec>`（默认 `90` 秒），Node 端 `inject.js` 同步新增 `--managed` 一键组合参数与 `npm run managed`。
  - 启动时优先复用并激活已有 CDP 窗口；未运行或未开启 CDP 时按参数/配置以 `--remote-debugging-port=0` 启动或温和重启，随后直接进入 `--exit-on-host-close` 监听并在宿主关闭后自动退出。
  - 新增重复实例去重（托管启动不重复驻留）与 **90 秒启动宽限保护**：若在首个窗口附着前宿主启动失败或中途关闭，watcher 会在宽限期后自动退出并清理 `.watch.pid`，避免孤儿进程挂起；普通 `--watch` 守护模式即使配置了 `exitOnHostClose: true` 也不会误触发宽限退出。
- **Windows 与 macOS 独立安装器双模式改造**：
  - 安装器 GUI 与 CLI 均默认推荐 **托管启动模式（免后台常驻）**，同时完整保留 **常驻守护模式（开机自启）**，支持 `--mode=managed|daemon`、`--managed`、`--daemon`、`--desktop-shortcut` / `--no-desktop-shortcut`（Windows）、`--app-launcher` / `--no-app-launcher`（macOS），并兼容 `--no-autostart`。
  - 托管模式下平时 **0 后台进程常驻**：不写入 Windows Startup / macOS `LaunchAgent`；仅当安装时检测到 Antigravity 已开启 CDP 会话才拉起一次性 `--exit-on-host-close` 监听接管当前会话。
  - 升级自动保留已有 `config.json` 并通过 `.install-mode` 记录当前模式；从常驻模式切换至托管模式时，主动删除旧版 Startup 快捷方式 / `LaunchAgent` plist 并停止原常驻进程；卸载时一并清理所有启动入口。
  - 统一启动入口：Windows 安装目录、开始菜单及桌面生成 `Antigravity (AGY Claude Style).lnk`（指向无黑框 watcher `--launch --relaunch --exit-on-host-close`）；macOS 生成 `Antigravity (AGY Claude Style).app` 与 `launch-antigravity.command`。
- **脚本模式升级**：
  - `launch.bat` 与 `launch.sh` 默认以托管模式启动并在关闭宿主后自动退出，传入 `--daemon` 可切回常驻守护模式；`watch-hidden.vbs` 支持命令行参数透传（无参保持默认 `--watch --replace`）。
- **零侵入安全原则**：全程不改动 Antigravity 原版安装目录，不使用 DLL 劫持或 IFEO 映像劫持，避免安全软件误报并保持 Windows / macOS / Linux 跨平台统一。

### 🛡️ 守护进程安全加固与轻量配置热更新（整合自 #13，致谢 @zhyan0603）
- **Fail-Closed PID 归属校验**：
  - 在 `cdp.js`、`inject.js`、`remove.js` 与 Windows C# / macOS Swift 安装器及守护进程中引入严格进程归属判定，综合校验可执行文件路径、命令行参数、`--dir` 及 macOS `/private/(var|tmp|etc)` 软链路径（支持 `--watch` 与 `--managed`）。
  - 仅终止确认属于目标安装目录的守护进程；遇到失效或属于其他程序的 PID 仅清理锁文件而不误杀；进程信息无法确认时执行 **Fail-Closed 拒绝策略**，既不发信号也不覆盖 `.watch.pid`。
  - `watch.sh` 与 `launch.sh` 统一改用 `$PWD/inject.js` 绝对路径启动，消除相对路径判重盲区；Windows 卸载自删除改用编码 PowerShell `-LiteralPath` 安全处理特殊路径字符。
- **`<2KB` 轻量配置热更新与三方配置合并**：
  - 将页面注入脚本拆分为不可变完整运行时（`bootstrapScriptId`）与独立短配置脚本（`configScriptId`）。仅编辑 `config.json` 或在面板切换设置时，仅下发 `<2KB` 配置脚本并触发 `window.__agClaudeStyle.refreshConfig()`，避免重复传输整包运行时与样式表；新开窗口、页面重载及轻量刷新回退时均保持最新配置生效。
  - 共享 `CONFIG_VALIDATORS` 单一校验源并消除重复校验表；`config.json` 改用临时文件原子替换写入（替换失败保留原文件）；前端 `loadSettings` 对前后配置快照与 `localStorage` 执行 **3-way 合并**，保留本地 UI 偏好不被外部非相关变更覆盖；对齐三端 `autoRelaunchWithCdp` 缺省值为 `true`，Windows `MiniJson.cs` 补齐 `\u2028`/`\u2029` 转义。

### 📊 Token HUD 增强与运行时性能优化（整合自 #13）
- **低上下文预警与精准 `/compact`**：上下文剩余 `<= 20%`（琥珀色预警）及 `<= 10%`（红色紧急）时，状态环、顶部 HUD `/compact` 按钮与详情浮窗同步展示提醒并支持点击一键填充 `/compact`；多会话视图下优先向当前卡片关联输入框填入指令。
- **配额联动与剪贴板反馈**：开启底部 HUD（`hudBottomBar`）时，即使圆环处于 `context` 模式也会同步拉取模型配额；点击复制遥测报告在剪贴板拒绝或失败时显示明确 `✕ 失败` 状态反馈。
- **绘制与缓存优化**：草稿输入时的弹层数据刷新通过 `requestAnimationFrame` 合并并优先局部更新数字节点；过滤非输入区的 `.monaco-editor` 与 `.xterm` 高频 DOM 变更；为主会话与子代理轨迹缓存增加 LRU 淘汰；首页字符波纹静止时跳过冗余计算并在零尺寸容器下安全创建与卸载绘制资源。

### 🧪 自动化测试扩充
- 全平台自动化测试扩展至 **84 项**（覆盖托管启动、90s 启动宽限、重复实例去重、Windows/macOS 双模式切换与卸载 E2E、fail-closed PID 归属保护、原子配置替换、`<2KB` 轻量热更新、低上下文预警及零尺寸波纹卸载）。

**Full Changelog**: https://github.com/0DNANCY/agy-claude-style/compare/v1.3.0...v2.0.0

---

## [v1.3.0] - 2026-11-20

- **Remote（Cloud）模式 Token HUD 与用量遥测支持（#11）**：接入 `AgentState` 流式遥测与状态订阅，解决 Remote 会话下 HUD、状态条、内联统计与 `#T` 轮次徽章缺失的问题，并支持带有 `v1/default/jetski_remote_agents_3p/...` 前缀的 `cascadeId` 与更准确的模型上下文上限/速度统计。
- **CI / Release 工作流优化与产物命名统一（#12）**：引入共享工作流 `.github/workflows/_build-and-test.yml`，统一输出 `AGY-Claude-Style-v<version>-Windows-x64.exe`、`AGY-Claude-Style-v<version>-macOS-universal.dmg` 与 `SHA256SUMS.txt`。

**Full Changelog**: https://github.com/0DNANCY/agy-claude-style/compare/v1.1.1...v1.3.0

---

## [v1.1.1] - 2026-11-20

- 修复 PR #8 复查反馈的问题（#9、#10）：加固 CDP 自动重启接管前对原生可执行路径的校验，修复流式回复阶段 `#T` 徽章跳位与用量统计双倍计数，并降低全局 DOM 监听开销。

**Full Changelog**: https://github.com/0DNANCY/agy-claude-style/compare/v1.1.0...v1.1.1

---

## [v1.1.0] - 2026-11-20

- 适配 **Antigravity 2.33.0+** 默认关闭 CDP 调试端口的变更（#2、#3、#5、#6、#7、#8）：新增 `--launch` / `--relaunch`、默认启用 `autoRelaunchWithCdp`、Windows 开始菜单启动快捷方式与 macOS `launch-antigravity.command`，修复 Token HUD 实时刷新、对话轮次统计与侧边栏样式。

**Full Changelog**: https://github.com/0DNANCY/agy-claude-style/compare/v1.0.0...v1.1.0

---

## [v1.0.0] - 2026-11-15

- 首个公开版本（#1）：基于 CDP 的 Antigravity 无损实时样式注入、Studio 首页与字符波纹场、Token HUD、5 语言翻译、像素螃蟹 `Clawd`、思考强度滑块，以及 Windows（C#）与 macOS（Swift Universal）独立免 Node.js 安装器。
