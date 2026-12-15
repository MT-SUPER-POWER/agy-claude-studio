# 贡献指南 / Contributing to Claude Studio

感谢你对 **Claude Studio (`agy-claude-studio`)** 的关注与支持！无论是反馈 Bug、补充多语种词条、优化交互细节，还是提交新功能 PR，我们都非常欢迎。

动手之前，请花 2 分钟浏览下方分支流程与代码红线（产品取舍与评审共识另见 [设计原则与维护共识](docs/DESIGN_PRINCIPLES.md)），能让你的 PR 更快顺利合入。

---

## 1. Fork 与分支流程（必读）

本仓库采用双主线模型：

- **`main`**：正式发布线（对外提供稳定版源码、离线词库与在线更新元数据），**仅用于正式发版**，请勿直接向 `main` 提交功能或修复 PR。
- **`dev`**：日常集成分支，**所有社区 PR 请统一基于 `dev` 分支开发，并将目标分支（base）设为 `dev`**。

> [!TIP]
> GitHub 默认克隆的是 `main` 分支。Fork 仓库后，请先切换到 `dev` 再拉取自己的功能分支：

```bash
# 1. 克隆你的 Fork 并关联上游仓库
git clone https://github.com/<your-username>/agy-claude-studio.git
cd agy-claude-studio
git remote add upstream https://github.com/eosglyph/agy-claude-studio.git

# 2. 基于最新 upstream/dev 创建功能或修复分支
git fetch upstream dev
git checkout -b feat/your-change upstream/dev

# 3. 开发并验证后推送到你的 Fork，在 GitHub 上向 upstream 的 dev 分支提 PR
git push -u origin feat/your-change
```

---

## 2. 提交 Issue 规范

请优先使用仓库内置的 Issue 表单模板，标题会自动预填前缀并贴好标签：

- **`bug:`** — 真实可复现的缺陷、卡顿、样式错位或兼容性问题（建议附上「停用插件并重启 Antigravity」后的对照结果）
- **`feat:`** — 新功能提案或明显可感知的交互改进
- **`perf:`** — 性能、内存或网络请求减负优化
- **`i18n:`** — 漏翻词条、译文润色或第三方插件误翻保护请求
- **`RFC:`** — 涉及较大架构调整或新交互范式的方案讨论（建议先讨论再动手，避免返工）

提交功能或缺陷修复 PR 前，建议先创建或关联对应 Issue（使用 `Closes #<N>`），方便问题检索与版本归档；已收入 Backlog 或讨论过的 RFC 只代表留档，不构成排期承诺（更多协作共识见 [设计原则与维护共识](docs/DESIGN_PRINCIPLES.md)）。

> [!CAUTION]
> 如果你发现涉及本地 CDP、Sidecar HTTP、API Key 存储或本地文件操作的安全漏洞，**请勿公开开 Issue**，请按照 [SECURITY.md](SECURITY.md) 通过私密通道上报。

---

## 3. 本地开发与验证要求

- **运行环境**：Node.js `>= 22`，**零外部 npm 运行时依赖**（无需也不能添加第三方 `dependencies`）。
- **提交前必跑检查**：

```bash
# 语法快速校验
node --check src/cdp.js
node --check src/ui-runtime.js

# 全量单元测试（使用 Node 内置 node:test）
npm test

# 若修改了 installer/**/*.cs 或 scripts/WindowsFileAction.cs，必须验证 Windows 编译
npm run build:installer
```

- **真机端到端（E2E）实测**：
  - 凡涉及 `src/` 注入层、`src/style.css`、`sidecars/studio/` 或 `plugin/` 的改动，**单元测试中的 Mock 绿灯不能替代真实环境验证**。
  - 请在本机真实运行的 Antigravity 窗口中实测受影响的交互链路，确认控制台无新增报错，且停用插件 / 卸载后可完整无损还原原生界面。

---

## 4. 代码与架构红线

在编写或审查代码时，请务必遵守以下底线（完整机器可读规范见根目录 [AGENTS.md](AGENTS.md)）：

1. **许可证合规与零依赖**：严禁复制闭源、无开源协议或 GPL/AGPL 等不兼容协议的代码；若参考或复用其他 MIT 等宽松协议开源项目的代码，须按协议保留原作者版权与许可声明并在 PR 中注明出处；严禁引入外部 npm 运行时依赖。
2. **CSS 性能红线（防页面卡死）**：
   - 严禁在 `src/style.css` 中编写无锚点/文档级 `:has(...)`（如 `*:has(...)`、`div:has(...)`）、含通配符的 `:has(... *)`、匹配高频属性的 `:has([role="..."])` 或通配符 `* { scrollbar-width }`。
   - 必须改由 JS 精确标记 `data-ag-cs-*` 属性 + 作用域选择器实现。
3. **无损宿主 DOM 原则**：
   - 严禁搬动 Antigravity 原生 React 节点，严禁直接修改 React 托管的 `[data-testid="sidecar-iframe-slot"]` 内联 `style`（需通过自定义 `data-*` 属性 + CSS 变量覆写）。
4. **不劫持宿主逻辑、请求与数据库**：
   - 严禁修改宿主 `app.asar`、覆写（Monkey-Patch）Antigravity 宿主内部函数，或拦截/改写发往后端的模型请求载荷、规划器配置与系统 Prompt。本插件仅做前端 UI 美学与交互增强，不干预模型推理与官方通信协议。
   - 严禁打开、读取、写入或锁定宿主 SQLite 数据库文件（包括 `state.vscdb`、`conversations/*.db` 及其 `-wal` / `-shm` 伴生文件），避免锁库或损坏用户会话数据（仅允许在目录层做只读元信息扫描，读取业务数据须走宿主运行时接口）。
5. **可开关与零隐式注入原则**：
   - 所有面向宿主的 DOM、CSS 或交互行为注入都必须明确绑定到对应的配置开关（并在配置 schema、控制室设置项、运行时守卫与卸载还原逻辑中形成闭环），严禁无开关控制的隐式常驻注入。
   - 关闭对应开关或停用插件后，必须完整撤销注入并无损还原原生表现。
6. **Windows 安装器 C# 5 约束**：
   - `installer/**/*.cs` 与 `scripts/WindowsFileAction.cs` 使用 Windows 自带 `.NET Framework 4.x` (`csc.exe`) 编译，**严格限定 C# 5 语法**（禁用 `$""` 字符串插值、`?.` 空条件、`??=`、表达式体方法 `=>` 等 C# 6+ 特性）。
7. **敏感数据隔离**：
   - API Key、手机推送 Webhook 等凭据只能保存在用户本地私有数据目录中，严禁注入前端渲染页面、写入日志或随配置示例提交。
8. **兼容与文案原则**：
   - 请勿删除 `i18n-compat.json` 中对第三方插件的翻译保护规则。
   - 界面文案与文档保持简洁、自然、克制的 Claude 风格；避免使用夸大营销词或堆砌 emoji 标题。
   - 请勿改动 `CHANGELOG.md` 中 `v2.1.0 (Upstream)` 及更早的上游历史记录。

---

## 5. Vibe Coding / AI 辅助贡献规范

我们非常欢迎你使用 Antigravity、Claude Code、Codex、Cursor 等 AI 工具辅助开发，但为了保证代码质量与审阅效率，请遵守以下约定：

1. **先让 AI 读规范**：开工前请让你的 AI Agent 阅读根目录的 [AGENTS.md](AGENTS.md)，避免踩中 `:has()`、C# 5、React 节点等架构红线。
2. **如实声明**：在 PR 模板底部勾选 AI 辅助说明。
3. **人工负责与真机实测**：请确认你已审阅全部 diff、理解实现细节，并在真实 Antigravity 窗口中验证通过。**我们不接受未经核对或未实测的“AI 盲糊大 PR”。**
4. **保持 PR 聚焦**：单个 PR 尽量只解决一个明确的问题或特性；中大型改动建议先开 Issue / RFC 对齐思路再实现。

---

## 6. PR 标题规范

PR 标题请采用 Conventional Commits 格式（PR 内部的 Commit 拆分颗粒度与写法不做硬性要求，按自己顺手的节奏提交即可）：

```text
<type>(可选作用域): <简洁说明>
```

| 前缀 | 用途 | 示例 |
|---|---|---|
| `feat` | 新功能 | `feat(thought): support custom glossary prompt` |
| `fix` | 缺陷修复 | `fix(lightbox): keep floating action bar above zoomed image` |
| `perf` | 性能优化 / 减负 | `perf(quota): read passive host cache without 25s polling` |
| `i18n` | 汉化词库与翻译保护 | `i18n(zh-CN): add missing v2.38 sidebar strings` |
| `refactor` | 内部重构（不改外部行为） | `refactor(usage): split token parser helpers` |
| `docs` | 文档、README、模板 | `docs: add contributor guidelines and issue templates` |
| `test` | 补充或修复测试 | `test(quota): cover fallback pool merge edge cases` |
| `chore` | 构建、CI、发布杂项 | `chore(ci): add PR base branch and title guard` |

感谢你的每一次反馈与提交！
