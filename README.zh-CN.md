<p align="center">
  <img src="assets/clawd-banner.svg" alt="Claude Studio Banner" width="760" />
</p>

<h1 align="center">Claude Studio</h1>

<p align="center">
  <strong>给 Google Antigravity 换上一套克制、顺手的界面美学与效率工具箱</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> | 简体中文
</p>

<p align="center">
  <img alt="Antigravity" src="https://img.shields.io/badge/Antigravity-2.33.1%2B%20%7C%202.38.x-18181b?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-18181b?style=flat-square" />
  <img alt="Zero Deps" src="https://img.shields.io/badge/Zero_Deps-Node_22%2B-2f855a?style=flat-square" />
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-d97757?style=flat-square" /></a>
</p>

> [!NOTE]
> `Claude Studio`（`agy-claude-studio`）基于 [0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style) `v2.1.0` 独立演进，通过 Antigravity 内置 **Chrome DevTools Protocol (CDP)** 在内存中无损动态注入——**不修改宿主安装文件、不向模型发送额外上下文**，所有功能均可单独关闭，随时一键还原原生界面。

<p align="center">
  <img src="assets/screenshots/studio-overview.png" alt="Claude Studio Workspace Overview" width="880" /><br/>
  <sub>查看配色、三栏常驻、元素周期表、滑块、搭档协同与安装器实景 → <a href="./docs/showcase.md">完整界面画廊</a></sub>
</p>

## 项目简介

Claude Studio 是面向 Google Antigravity Desktop 的原生增强插件，采用 **Node.js `>= 22` 零外部依赖**架构。它接入宿主原生生命周期（MCP 宿主、Sidecar 控制室与 Stop Hook），通过本机 CDP 通道为界面叠加主题配色、独立三栏控制室、模型/交互增强与多语种本地化。

和静态修改安装包的方式不同，Claude Studio 全程运行在内存中：在插件管理中禁用开关，或将设置中的功能项全部关闭，样式、快捷键与后台监听都会自动休眠，不留宿主文件修改痕迹。

### 架构

```mermaid
flowchart LR
    classDef host fill:#e1f5fe,stroke:#01579b
    classDef core fill:#fff3e0,stroke:#e65100
    classDef data fill:#e8f5e9,stroke:#1b5e20
    classDef extra fill:#fce4ec,stroke:#880e4f

    subgraph Host["Google Antigravity"]
        direction TB
        Renderer["渲染进程 DOM / React"]
        Slot["Sidecar 三栏槽位"]
        Hook["Stop Hook"]
    end

    subgraph Plugin["Claude Studio (零依赖 Node 22+)"]
        direction TB
        Daemon["MCP 宿主 & 零构建 CDP 注入"]
        Sidecar["Studio 控制室 (对话 / 工具 / 设置)"]
        Notify["本地手机推送 & 内置技能"]
    end

    Data[("plugin_data<br/>config · notify · scripts")]

    Daemon -->|内存注入 JS / CSS| Renderer
    Sidecar <-->|单响应 HTML + 本地 HTTP| Slot
    Sidecar -->|热刷新| Daemon
    Hook -->|任务完成 / 报错| Notify
    Daemon <--> Data
    Sidecar <--> Data
    Notify --> Data

    class Renderer,Slot,Hook host
    class Daemon,Sidecar,Notify core
    class Data data
```

完整零构建清单与逐文件模块路牌见 [系统架构与模块路牌](docs/ARCHITECTURE.md)。

### 核心能力

| 领域 | 能力 |
| --- | --- |
| 主题与质感 | 5 套对称显式浅色/深色配色（Claude 暖灰、黑曜石、跟随宿主）、侧边栏半透明毛玻璃与壁纸透底（`0%–100%`）、极简输入框、丝滑光标、首页热力图与字符波纹海 |
| 三栏控制室 | 窗口最右侧独立三栏常驻侧栏（打开浏览器预览、文件或终端时不遮挡，全屏看图零帧让位），含「对话 / 工具 / 设置」3 页与顶栏一键原地升级；支持把任意 UI 插件钉选至对话顶栏 |
| 模型与交互 | Gemini 4 元素周期表模型选择器（支持 AI Studio 同步）、编排模式快捷开关、双风格 60fps 思考强度滑块、`/compact` 5 套预设与 `/btw` 无感令牌切换 |
| 对话与步骤流 | 消息级会话分支（Fork）与侧栏分支标记、消息流步骤卡片与「已运行」折叠头统计摘要、对话本地文件链接右键菜单（打开 / 资源管理器定位 / 复制路径） |
| 配额与上下文 | 5h / 7d 双窗口同心圆环与互补双环指示器、被动读取本地配额缓存、额度耗尽后自动退避重试与统一限额卡片 |
| 本地化与翻译 | 5 语种全局界面汉化（`zh-CN` / `en` 内置，`zh-TW` / `yue` / `ja` 按需校验下载）、思考摘要三态翻译（Google AI Studio 或自定义 OpenAI 兼容端点）、插件市场与技能页按需翻译胶囊 |
| 工具与推送 | 本地 Node / Python / Shell 脚本工具箱（内置 Antigravity 更新日志抓取与翻译）、8 渠道长任务手机推送（Server酱 / Bark / ntfy / 飞书 / 钉钉 / 企微 / Telegram / Webhook） |
| 挂件与技能 | 像素挂件（Clawd 或 [Gemini](https://github.com/MT-SUPER-POWER/gemini-pixel-cat)，19 组动画）、Gemini 娘加载动效，以及 `studio-setup` / `studio-doctor` / `studio-notify` / `studio-translation-protect` 4 项对话向导技能 |

### 工作方式与边界

| 方面 | 说明 |
| --- | --- |
| 调试端口前提 | Antigravity `2.33.0+` 默认关闭 CDP，需携带 `--remote-debugging-port=0` 启动（安装器快捷方式与面板一键重启会自动处理） |
| 宿主文件安全 | 全程内存注入，不修改 Antigravity 安装目录；关闭所有开关或停用插件即刻无损恢复原生界面 |
| 系统原生菜单 | 左侧会话列表右键菜单由操作系统原生 API 绘制，不在网页 DOM 树中，无法通过无损注入汉化 |
| 隐私与联网 | 推送密钥与 API Key 仅存在本地 `plugin_data`，不注入页面；思考与市场翻译默认按需触发，无后台遥测 |
| 跨平台支持 | Windows 提供 `.exe` 一键图形安装器；macOS / Linux 主力推荐一键脚本 `install.sh` 与通用插件包，同时提供社区维护 / 实验性的 macOS Universal `.dmg` 图形安装器 |

## 快速开始

环境要求：**Google Antigravity `2.33.1+`**（已适配 `2.38.x`，需开启 `--remote-debugging-port=0`）与 **Node.js `>= 22`**。

### 直接发给 Antigravity 里的 Gemini（最省心）

在任意 Antigravity 对话中发送：

```text
帮我安装这个 Antigravity 插件：https://github.com/eosglyph/agy-claude-studio
```

安装启用后，可直接对 Gemini 说「带我 30 秒完成 Claude Studio 初始配置」「帮我配置手机推送提醒」或「帮我诊断 Claude Studio」唤起内置技能。

### Windows 一键安装器（推荐 Windows）

在 [GitHub Releases](https://github.com/eosglyph/agy-claude-studio/releases) 下载 `Claude-Studio-v<version>-Windows-x64.exe` 双击运行：自动部署并启用原生插件、清理旧版遗留守护、生成带 `--remote-debugging-port=0` 的快捷方式，并支持在 Windows「设置 → 应用」干净卸载。

### macOS / Linux 一键脚本（推荐 macOS / Linux）

```bash
curl -fsSL https://raw.githubusercontent.com/eosglyph/agy-claude-studio/main/install.sh | bash
```

自动下载并校验 `SHA256SUMS.txt`、无损保留 `plugin_data` 个人配置并启用插件；支持 `--status`、`--uninstall` 与 `--zip <本地包>`。

### macOS Universal `.dmg` 图形安装器（社区维护 / 实验性安装方式）

如更偏好 macOS 原生 Swift + AppKit 图形安装器（Apple Silicon + Intel 通用包），可在 [GitHub Releases](https://github.com/eosglyph/agy-claude-studio/releases) 下载 `Claude-Studio-v<version>-macOS-Universal.dmg`（校验和见同页 `SHA256SUMS-macOS.txt`），将 `Claude Studio Installer.app` 拖入「应用程序」后打开。

> [!NOTE]
> **macOS 15+ Gatekeeper 首次启动说明**：开源构建采用本地 ad-hoc 签名（未经过 Apple 公证）。首次打开若系统提示无法验证开发者，请先点击 **完成**，随后打开 **系统设置 → 隐私与安全性**，在页面下方点击 **仍要打开** 即可正常启动 `Claude Studio Installer.app`。如希望免弹窗安装，建议直接使用上方推荐的 `install.sh` 一键脚本或通用插件包。

安装器会自动部署并启用原生插件、清理旧版遗留 LaunchAgent、保留个人 `plugin_data` 配置并创建带 `--remote-debugging-port=0` 的 `Antigravity (Claude Studio).app` 启动入口；默认不修改系统 Dock 栏（Dock 图标替换需手动勾选启用）。

### 升级与旧版迁移

日常更新可直接点击右侧控制室顶栏的 **「升级」** 原地更新，个人配置、推送凭据与自定义脚本均会完整保留。如从旧版 `v2.1` / `v2.2` / `agy-claude-style` 迁移、离线安装或由 AI 助手代为升级，请查看 [升级、旧版迁移与手动安装](docs/upgrade-and-migration.md)（含旧版 Windows 守护排查与手动 Git 克隆 / CLI 模式）。

## 推荐搭档：`antigravity-usage-monitor`

如需实时生成速率（`tok/s`）、首字延迟（TTFT）、费用估算与更细粒度的配额面板，推荐搭配独立开源插件 [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor)：

- **独立三栏并排 + 顶栏钉选**：Claude Studio 常驻最右独立第三栏，与辅助面板中的 `Usage Monitor` 互不抢占，可在 `⋮ → 插件` 中点 `📌` 将它钉选至顶栏一键显隐。
- **零冲突共存**：翻译引擎通过 [i18n-compat.json](i18n-compat.json) 永久保护 `#ag-usage-monitor-*` 节点；内置轻量用量 HUD 可在设置中随时单独关闭。
- **协议解耦**：本项目遵循 MIT 协议，`antigravity-usage-monitor` 遵循 GPLv3 协议，各自独立安装。

## 常用配置

日常偏好直接在右侧 **Claude Studio → 设置** 实时调整并自动保存，配置文件位于 `~/.gemini/antigravity/plugin_data/agy-claude-studio/config.json`（模板见 [config.example.json](config.example.json)）。

在 Antigravity 对话里输入 `@Claude Studio`（`@[plugin:agy-claude-studio]`），再说想配置什么或遇到了什么问题。也可以点击 [Claude Studio](sidecar://agy-claude-studio/studio/) 打开控制室。

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `language` | `'zh-CN'` | 界面与控制室语言（`zh-CN` / `en` 内置，`zh-TW` / `yue` / `ja` 按需下载） |
| `palette` | `'claude'` | 5 套对称亮暗配色：`claude` / `claude-dark` / `obsidian` / `obsidian-dark` / `host` |
| `glassEffect` / `sidebarGlassOpacity` | `true` / `100` | 毛玻璃质感开关与侧边栏不透明度（`0` 为壁纸透底，`100` 为实色） |
| `pinRightPane` | `'studio'` | 最右侧独立三栏常驻控制室开关（`'studio'` \| `'off'`） |
| `stepTimelineStyle` | `'card'` | 消息流思考与工具步骤风格（`'card'` \| `'guide'` \| `'off'`） |
| `effortSliderStyle` | `'chatgpt'` | 思考强度滑块风格（`'chatgpt'` \| `'claude'` \| `'off'`） |
| `compactPreset` | `'clean'` | `/compact` 默认预设（`'empty'` \| `'clean'` \| `'dev'` \| `'continue'` \| `'handoff'` \| `'ai'` \| `'custom'`） |
| `ringMode` / `nativeContextRing` | `'quota'` / `'auto'` | 右下角双窗口配额/上下文圆环与宿主原生圆环互补策略 |
| `thoughtTranslate` | `true` | 可展开的思考摘要按需翻译，默认点击触发 |
| `quotaAutoRetry` | `true` | 配额耗尽自动退避重试与统一限额卡片 |

如果看不到可展开的思考摘要，可在 Antigravity 的**设置 → 外观 → 对话**中选择**详细**（Detailed）。使用本地模型时，在 Studio 的思考翻译设置中选择「OpenAI 兼容」，填入端点和模型名称；服务不需要认证时，API Key 留空即可。

全部配置键、本地数据隔离规则与像素挂件互动表见 [配置参考](docs/configuration.md)。

## 文档

- [界面截图画廊](docs/showcase.md)
- [配置参考与像素挂件互动](docs/configuration.md)
- [升级、旧版迁移与手动安装](docs/upgrade-and-migration.md)
- [常见问题与代理排障](docs/troubleshooting.md)
- [系统架构与模块路牌](docs/ARCHITECTURE.md)
- [更新日志](CHANGELOG.md)
- [贡献指南](CONTRIBUTING.md) · [设计原则与维护共识](docs/DESIGN_PRINCIPLES.md) · [AI 协作约定](AGENTS.md)
- [安全政策](SECURITY.md)

## 开发与测试

```bash
npm test                       # 运行全部单元测试与门禁（Node.js >= 22，零依赖）
npm run test:gates             # 运行仓库卫生、链接与架构门禁
npm run watch                  # 本地热重载守护（修改代码/配置自动生效）
npm run build:installer:win    # 构建 Windows 单文件 (.exe) 安装器（兼容别名：build:installer）
npm run build:installer:macos  # 构建社区维护的 macOS Universal (.dmg) 安装器
npm run build:installer:all    # 构建通用插件 ZIP 及当前操作系统支持的全部原生安装器
```

欢迎参与贡献！提交 PR 请基于并提向 `dev` 分支，规范见 [贡献指南](CONTRIBUTING.md) 与 [AGENTS.md](AGENTS.md)。

## 致谢与许可证

本项目基于 [MIT License](LICENSE) 开源，感谢以下开源项目与社区贡献者：

- **上游原版仓库**：[0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style)（MIT）
- **设计灵感与早期参考**：[Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style)、[SeredenFei/agy-claude-style](https://github.com/SeredenFei/agy-claude-style)、[Gruu6y/agy-claude-style](https://github.com/Gruu6y/agy-claude-style)、[MCRYII/antigravity-custom-themes](https://github.com/MCRYII/antigravity-custom-themes)、[Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider)
- **推荐搭档插件**：[yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor)（GPLv3，独立解耦安装）
- **社区贡献**：
  - [@fexpopopoi](https://github.com/fexpopopoi) — Windows 进程级代理环境变量透传支持（[#4](https://github.com/eosglyph/agy-claude-studio/pull/4)）
  - [@M1nt-Ch0c0](https://github.com/M1nt-Ch0c0) — 配额冷启动同池合并展示与手动快照保护（[#18](https://github.com/eosglyph/agy-claude-studio/pull/18)）
  - [@M47E1](https://github.com/M47E1) — 5h / 7d 双窗口同心圆环配额 HUD 与顶栏重置倒计时（[#25](https://github.com/eosglyph/agy-claude-studio/pull/25)、[#32](https://github.com/eosglyph/agy-claude-studio/pull/32)）
  - [@Illusion53](https://github.com/Illusion53) — 长对话小螃蟹运行态兜底、首页用量持久化与手动增量同步历史（[#30](https://github.com/eosglyph/agy-claude-studio/pull/30)、[#31](https://github.com/eosglyph/agy-claude-studio/pull/31)）
  - [@ycb678](https://github.com/ycb678) — 分叉会话继承用量去重（[#35](https://github.com/eosglyph/agy-claude-studio/pull/35)）
  - [@NoFires](https://github.com/NoFires) — 季节积雪/冰霜对齐与小螃蟹雪脊抬升、底栏排布 / 单双环与 5 分钟缓存保鲜提示（[#36](https://github.com/eosglyph/agy-claude-studio/pull/36)、[#37](https://github.com/eosglyph/agy-claude-studio/pull/37)）
  - [@Purfeather](https://github.com/Purfeather) — Hydrogen 驱动 AI 对话智能重命名（[#39](https://github.com/eosglyph/agy-claude-studio/pull/39)）
  - [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) — Antigravity `v2.40.0` 模型选择器对齐、独立思考胶囊 / 紧凑编排图标 / HUD 打磨与 Claude 六态语义圆点动画（[#40](https://github.com/eosglyph/agy-claude-studio/pull/40)、[#41](https://github.com/eosglyph/agy-claude-studio/pull/41)、[#43](https://github.com/eosglyph/agy-claude-studio/pull/43)）
