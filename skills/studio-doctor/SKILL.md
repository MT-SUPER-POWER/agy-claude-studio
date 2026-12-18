---
name: studio-doctor
description: >-
  Claude Studio 一键诊断、自愈与自然语言调参助手。当用户遇到「主题/汉化没生效」「Antigravity 更新后样式消失」「找不到调试端口」「侧边栏异常」「检查更新/同步词库超时」「Windows 免 TUN / 非 TUN 代理配置与重启白屏」「关闭插件后重启仍注入 / 旧版守护迁移」，或想直接用自然语言切换配色/定制 /compact 预设时触发。
---

# Claude Studio 一键诊断与自愈助手 (`studio-doctor`)

快速排查并修复 `Claude Studio`（`agy-claude-studio`）的注入、CDP 调试端口、配置文件、网络代理或侧边栏异常，同时支持用自然语言快速修改主题、效率开关或 `/compact` 预设文案。

## 场景 A：故障诊断与一键修复

按顺序执行只读排查，定位真正病因后再动手修复：

如果只是看不到思考摘要的翻译按钮，先看 Antigravity 的「设置 → 外观 → 对话」是否为「详细」（Detailed）。翻译按钮依附在宿主可展开的思考块上；没有思考块时，不必先查 API Key 或测试连接。

1. **检查安装与配置完整性**：
   - 确认插件目录（`~/.gemini/config/plugins/agy-claude-studio`）关键文件齐全（`plugin.json`、`src/cdp.js`、`src/inject.js`、`src/ui-runtime.js`、`src/style.css`、`src/i18n-core.js`、`src/i18n-locales.js`、`sidecars/studio/main.mjs`）。
   - 检查 `~/.gemini/antigravity/plugin_data/agy-claude-studio/config.json` 是否为合法 JSON，必要时用 `src/cdp.js` 的 `sanitizeConfig` 检查字段合法性（切勿丢失用户配置）。
2. **检查 CDP 调试端口与进程状态**：
   - 运行插件目录下的 `node src/inject.js`（最直接、安全的一键探活与热重注入）。
   - 如果输出提示 **未找到调试端口 / Antigravity 未带 `--remote-debugging-port` 启动**：
     - 清晰向用户解释：Antigravity 需要通过带调试端口的快捷方式启动（或通过 Claude Studio 侧边栏点击「带调试端口重启」）；
     - 绝不擅自强杀正在运行的 Antigravity 主进程，先征得用户同意或引导其点击侧边栏按钮重启。
3. **检查独立守护残留与旧版迁移（特别是「关闭插件重启仍注入」）**：
   - 只读检查是否存在旧版独立守护进程（如 Windows 下的 `agy-claude-style-watcher.exe`、`%LOCALAPPDATA%\agy-claude-style`，或非本插件目录的旧版 `agy-claude-studio-watcher.exe`）。
   - 若用户反馈「在插件管理中禁用 Claude Studio 后重启依然被注入」，先排查是否来自旧版目录进程或未升级至 `v2.2.1+` 的独立安装版；**仅更新插件源码或安装到新目录不会替换旧目录中运行的旧进程**，向用户说明后在确认前提下引导运行旧版卸载入口关闭自启并停止旧进程。
4. **检查侧边栏（Studio Sidecar）同步问题**：
   - 若用户反馈「改了新开关没保存 / 看不到新功能」，提示可能是 Antigravity 更新插件文件后 sidecar 进程尚未重启，引导用户在插件管理中重载 `Claude Studio` 或重启一次 Antigravity 即可。
5. **Windows 不开 TUN，更新超时或重启后白屏**：
   - 先只读检查进程与 Windows 用户环境变量中的代理配置。若确认检测到可用本地端口，只用一句话告诉用户；把用户名、密码等凭据打码，不复述代理探测过程。
   - 优先建议在 Windows「编辑账户的环境变量」直接设置用户变量。按代理客户端的实际端口填写（如 `HTTP_PROXY=http://127.0.0.1:7890` 和 `HTTPS_PROXY=http://127.0.0.1:7890`），支持环境代理的 Node 版本可加 `NODE_USE_ENV_PROXY=1`；在现有 `NO_PROXY` 中补上 `localhost,127.0.0.1,::1`，让本机控制室和调试连接保持直连。让用户完全退出 Antigravity（包括托盘）再打开，不替用户擅自重启。
   - 如果已经有专用启动脚本，可保留它并透传原有参数；**绝不擅自添加 `--proxy-server` 启动参数**。用户愿意开 TUN 时才把它作为备选。
6. **验证并简明汇报**：简洁说明原因、已执行动作和当前状态，收尾放一个可直接点开的 [Claude Studio](sidecar://agy-claude-studio/studio/) 控制室链接。

## 场景 B：自然语言快捷改配置

当用户说类似「换成黑曜石深色主题」「关掉顶栏插件钉选」「把 `/compact` 预设改成保留接口文档和报错堆栈」「关掉像素螃蟹」时：
1. 对照插件目录 `src/cdp.js` 中的 `DEFAULT_CONFIG` 与 `CONFIG_VALIDATORS` 确认合法键名与取值（如 `palette` 取 `claude` / `claude-dark` / `obsidian` / `obsidian-dark` / `host`、`glassEffect`、`language`、`pluginPageTranslate`、`fileLinkContextMenu`、`pinRightPane` 取 `studio` / `off`、`toolbarPluginPin`、`composerRestyle`、`effortSliderStyle` 取 `chatgpt` / `claude` / `off`、`orchestratorSwitch`、`periodicSelector`、`compactPreset`、`compactCustomText`、`mascot`、`geminiLoader`、`smoothCaret`、`homeRipple`、`usageStatsEnabled`、`receivePrerelease` 等）。
2. 通过 `src/cdp.js` 的 `updateConfigSetting` 安全写入 `config.json`。显式要求固定浅色或深色时，同时设 `paletteFollowSystem: false`，否则系统外观会覆盖该选择。仅要求更换主题时保留现有外观模式；选择原生配色时仅设 `palette: "host"`，由宿主决定外观。
3. 运行 `node src/inject.js` 立即热生效，并告知用户已生效（随时可撤销）。

下次可直接输入 `@Claude Studio`（`@[plugin:agy-claude-studio]`）再描述症状。自然语言修改设置也同样适用；无论走诊断还是调参，收尾都附上 [Claude Studio](sidecar://agy-claude-studio/studio/) 控制室入口。
