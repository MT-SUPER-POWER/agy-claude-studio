<p align="center">
  <img src="assets/clawd-banner.svg" alt="Claude Studio Banner" width="760" />
</p>

<h1 align="center">Claude Studio</h1>

<p align="center">
  <strong>Native UI aesthetics and productivity toolkit for Google Antigravity</strong>
</p>

<p align="center">
  English | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img alt="Antigravity" src="https://img.shields.io/badge/Antigravity-2.33.1%2B%20%7C%202.38.x-18181b?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-18181b?style=flat-square" />
  <img alt="Zero Deps" src="https://img.shields.io/badge/Zero_Deps-Node_22%2B-2f855a?style=flat-square" />
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-d97757?style=flat-square" /></a>
</p>

> [!NOTE]
> `Claude Studio` (`agy-claude-studio`) evolved from [0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style) `v2.1.0`. It injects non-invasively in memory via Antigravity's built-in **Chrome DevTools Protocol (CDP)** — never patching host binaries, adding no extra prompt context, and allowing every tweak to be toggled off to restore the stock UI anytime.

<p align="center">
  <img src="assets/screenshots/studio-overview.png" alt="Claude Studio Workspace Overview" width="880" /><br/>
  <sub>Palettes, persistent 3-column dock, periodic model selector, effort sliders, companion pairing &amp; installer → <a href="./docs/showcase.md">Full Visual Showcase</a></sub>
</p>

## Overview

Claude Studio is a **zero-dependency (Node.js `>= 22`)** native plugin for Google Antigravity Desktop. It integrates with Antigravity's plugin lifecycle (MCP host, Sidecar control panel, and Stop Hook) and uses local CDP to layer cohesive themes, an independent third-column sidecar, workflow tools, and 5-language localization onto the renderer.

Unlike patched builds, Claude Studio operates purely in memory: disable the plugin in Antigravity or turn off all switches in Settings, and styling, shortcuts, and background listeners go dormant immediately with zero leftover changes on disk.

### Architecture

```mermaid
flowchart LR
    classDef host fill:#e1f5fe,stroke:#01579b
    classDef core fill:#fff3e0,stroke:#e65100
    classDef data fill:#e8f5e9,stroke:#1b5e20

    subgraph Host["Google Antigravity"]
        direction TB
        Renderer["Renderer DOM / React"]
        Slot["Sidecar 3rd-Column Slot"]
        Hook["Stop Hook"]
    end

    subgraph Plugin["Claude Studio (Zero-Dep Node 22+)"]
        direction TB
        Daemon["MCP Host & Zero-Build CDP Injector"]
        Sidecar["Studio Panel (Chat / Tools / Settings)"]
        Notify["Local Mobile Push & Native Skills"]
    end

    Data[("plugin_data<br/>config · notify · scripts")]

    Daemon -->|in-memory JS / CSS| Renderer
    Sidecar <-->|single-response HTML + local HTTP| Slot
    Sidecar -->|hot refresh| Daemon
    Hook -->|turn done / error| Notify
    Daemon <--> Data
    Sidecar <--> Data
    Notify --> Data

    class Renderer,Slot,Hook host
    class Daemon,Sidecar,Notify core
    class Data data
```

See [Architecture & Module Map](docs/ARCHITECTURE.md) for the complete zero-build bundle manifest and file map.

### Core capabilities

| Area | Capabilities |
| --- | --- |
| Themes & Glass | 5 symmetric explicit light/dark palettes (Claude Warm, Obsidian, Follow Host), translucent frosted sidebar with wallpaper passthrough (`0%–100%`), minimalist composer, smooth caret, and Studio home heatmap & ASCII ripple |
| 3-Column Sidecar | Independent far-right persistent dock (coexists with browser previews, files, and terminals; yields with zero delay on full-screen media), `Chat / Tools / Settings` tabs, 1-click header upgrade, and titlebar pinning for any UI sidecar plugin |
| Models & Effort | Gemini 4 Periodic Table model picker (with direct AI Studio sync), Orchestrator quick switch, dual-style 60fps effort sliders, 5 `/compact` presets, and in-place `/btw` token swaps |
| Chat & Steps | Message-level conversation forking with sidebar lineage badges, stream step cards with collapsed Worked-for summary counts, and right-click menus on local file links (Open / Reveal in Folder / Copy Path) |
| Quota & Context | 5h / 7d dual-window concentric quota rings paired with the native context ring, passive local quota caching, and automatic backoff retry on quota exhaustion |
| Localization | 5-language UI localization (`en` & `zh-CN` bundled; `zh-TW`, `yue`, `ja` on demand with SHA-256 verification), thought-summary translation with Google AI Studio or a custom OpenAI-compatible endpoint, and on-demand translate pills for Marketplace & Skills |
| Tools & Alerts | Local Node / Python / Shell script runner (pre-seeded with an Antigravity changelog fetcher), plus 8-channel local mobile push alerts (ServerChan, Bark, ntfy, Feishu, DingTalk, WeCom, Telegram, Webhook) |
| Mascots & Skills | Clawd and [Gemini](https://github.com/MT-SUPER-POWER/gemini-pixel-cat) pixel mascots with 19 animations, Gemini-chan loader animation, and 4 built-in skills (`studio-setup`, `studio-doctor`, `studio-notify`, `studio-translation-protect`) |

### Boundaries & behavior

| Aspect | Behavior |
| --- | --- |
| CDP requirement | Antigravity `2.33.0+` disables CDP by default; launch with `--remote-debugging-port=0` (handled automatically by the installer shortcut and Studio relaunch button) |
| Host integrity | Pure in-memory injection; installation files are never modified, and disabling all switches or the plugin restores stock Antigravity immediately |
| Native OS menus | The sidebar conversation right-click menu is drawn by native OS APIs (Win32 / NSMenu) outside the DOM and cannot be localized via CDP |
| Privacy & network | Push tokens and API keys stay locally in `plugin_data` and are never injected into web views; thought & marketplace translation run on demand with zero telemetry |
| Cross-platform | Windows ships a 1-click `.exe` GUI installer; macOS / Linux recommend `install.sh` and the universal plugin ZIP (an optional community-maintained / experimental macOS Universal `.dmg` GUI installer is also available) |

## Quick start

Requirements: **Google Antigravity `2.33.1+`** (tested through `2.38.x`, launched with `--remote-debugging-port=0`) and **Node.js `>= 22`**.

### Fastest way: Ask Gemini in Antigravity

Paste this into any Antigravity conversation:

```text
Help me install this Antigravity plugin: https://github.com/eosglyph/agy-claude-studio
```

Once enabled, ask Gemini *"Walk me through 30s Claude Studio setup"*, *"Help me set up mobile push alerts"*, or *"Diagnose Claude Studio"* to run the built-in skills.

### Windows 1-Click Installer (Recommended for Windows)

Download and run `Claude-Studio-v<version>-Windows-x64.exe` from [GitHub Releases](https://github.com/eosglyph/agy-claude-studio/releases). It installs and enables the native plugin, cleans up legacy watchers, creates shortcuts with `--remote-debugging-port=0`, and integrates cleanly with Windows Settings → Installed Apps.

### macOS / Linux One-Line Script (Recommended for macOS & Linux)

```bash
curl -fsSL https://raw.githubusercontent.com/eosglyph/agy-claude-studio/main/install.sh | bash
```

Downloads and verifies `SHA256SUMS.txt`, preserves `plugin_data` preferences, and enables the plugin automatically. Supports `--status`, `--uninstall`, and offline `--zip <path>`.

### macOS Universal `.dmg` Installer (Community-Maintained / Experimental)

For macOS users who prefer a native Swift + AppKit GUI installer (`arm64` + `x86_64`), download `Claude-Studio-v<version>-macOS-Universal.dmg` (and optional `SHA256SUMS-macOS.txt`) from [GitHub Releases](https://github.com/eosglyph/agy-claude-studio/releases), drag `Claude Studio Installer.app` into `/Applications`, and open it.

> [!NOTE]
> **macOS 15+ Gatekeeper first-launch note**: Open-source builds are ad-hoc signed rather than Apple-notarized. On first launch, if macOS blocks the app, click **Done**, then open **System Settings → Privacy & Security** and click **Open Anyway** to allow `Claude Studio Installer.app`. If you prefer a zero-prompt workflow, use the recommended `install.sh` one-line script or universal plugin ZIP above.

The installer deploys and enables the native plugin, cleans up legacy LaunchAgents, preserves `plugin_data`, creates an `Antigravity (Claude Studio).app` launcher with `--remote-debugging-port=0`, and leaves the macOS Dock untouched by default (Dock icon replacement is strictly opt-in).

### Upgrading & Legacy Migration

For routine updates, click **Upgrade** in the Claude Studio sidecar header — personal preferences, push credentials, and custom scripts are preserved automatically. For migrations from `v2.1` / `v2.2` / `agy-claude-style`, offline ZIP installs, manual Git clones, or AI-assisted upgrades, see [Upgrade, Migration & Manual Install](docs/upgrade-and-migration.md).

## Companion plugin: `antigravity-usage-monitor`

For real-time generation speed (`tok/s`), time-to-first-token (TTFT), cost estimates, and detailed multi-model quota views, pair Claude Studio with [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor):

- **Side-by-side 3rd column + titlebar pin**: Claude Studio stays in its own far-right column alongside `Usage Monitor` in the Aux Pane, and `⋮ → Plugins` lets you pin `Usage Monitor` to the titlebar for 1-click toggling.
- **Zero-conflict coexistence**: Localization permanently skips `#ag-usage-monitor-*` via [i18n-compat.json](i18n-compat.json), and the built-in usage HUD can be toggled off independently.
- **Clean license boundary**: Claude Studio is MIT-licensed while `antigravity-usage-monitor` is GPLv3; both install independently.

## Configuration

Everyday preferences update live in **Claude Studio → Settings** and save to `~/.gemini/antigravity/plugin_data/agy-claude-studio/config.json` (schema template in [config.example.json](config.example.json)).

In Antigravity chat, type `@Claude Studio` (`@[plugin:agy-claude-studio]`) and describe what you want to configure or troubleshoot. To change it yourself, open [Claude Studio](sidecar://agy-claude-studio/studio/).

| Key | Default | Meaning |
| --- | --- | --- |
| `language` | `'zh-CN'` | UI & sidecar language (`en` / `zh-CN` bundled; `zh-TW`, `yue`, `ja` on demand) |
| `palette` | `'claude'` | Color palette: `claude` / `claude-dark` / `obsidian` / `obsidian-dark` / `host` |
| `glassEffect` / `sidebarGlassOpacity` | `true` / `100` | Frosted glass toggle and sidebar opacity (`0` = wallpaper passthrough, `100` = solid) |
| `pinRightPane` | `'studio'` | Pin Claude Studio as an independent far-right 3rd column (`'studio'` \| `'off'`) |
| `stepTimelineStyle` | `'card'` | Stream reasoning & tool step visuals (`'card'` \| `'guide'` \| `'off'`) |
| `effortSliderStyle` | `'chatgpt'` | 60fps effort slider style (`'chatgpt'` \| `'claude'` \| `'off'`) |
| `compactPreset` | `'clean'` | Default `/compact` preset (`'empty'` \| `'clean'` \| `'dev'` \| `'continue'` \| `'handoff'` \| `'ai'` \| `'custom'`) |
| `ringMode` / `nativeContextRing` | `'quota'` / `'auto'` | Bottom-right 5h/7d quota or context ring and native context ring pairing |
| `thoughtTranslate` | `true` | On-demand translation of expandable thought summaries |
| `quotaAutoRetry` | `true` | Automatic backoff retry and unified quota cards on model quota exhaustion |

If you don’t see expandable thought summaries, choose **Detailed** in Antigravity’s **Settings → Appearance → Conversation**. To use a local model, choose **OpenAI-compatible** in Studio’s thought translation settings and enter the endpoint and model name. Leave the key blank if your service doesn’t require one.

The full list of configuration keys, local data isolation details, and mascot interactions are documented in [Configuration Reference](docs/configuration.md).

## Documentation

- [Visual Showcase](docs/showcase.md)
- [Configuration Reference & Mascot Interactions](docs/configuration.md)
- [Upgrade, Migration & Manual Install](docs/upgrade-and-migration.md)
- [Troubleshooting & FAQ](docs/troubleshooting.md)
- [Architecture & Module Map](docs/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md) · [Design Principles](docs/DESIGN_PRINCIPLES.md) · [AI Agent Guide](AGENTS.md)
- [Security Policy](SECURITY.md)

## Development

```bash
npm test                       # Run full unit & gate test suite (Node.js >= 22, zero deps)
npm run test:gates             # Run repository hygiene, link, and architecture gates
npm run watch                  # Hot-reloading watcher for local development
npm run build:installer:win    # Build the Windows single-file (.exe) installer (alias: build:installer)
npm run build:installer:macos  # Build the community-maintained macOS Universal (.dmg) installer
npm run build:installer:all    # Build plugin ZIP + all native installers supported on the current OS
```

Contributions are welcome — please base and target pull requests against `dev`. See [Contributing](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Credits & License

Licensed under the [MIT License](LICENSE). Thanks to the open-source projects and contributors behind this work:

- **Upstream base**: [0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style) (MIT)
- **Design & early references**: [Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style), [SeredenFei/agy-claude-style](https://github.com/SeredenFei/agy-claude-style), [Gruu6y/agy-claude-style](https://github.com/Gruu6y/agy-claude-style), [MCRYII/antigravity-custom-themes](https://github.com/MCRYII/antigravity-custom-themes), [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider)
- **Companion plugin**: [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor) (GPLv3, installed independently)
- **Community contributors**:
  - [@fexpopopoi](https://github.com/fexpopopoi) — Windows process-level proxy environment forwarding ([#4](https://github.com/eosglyph/agy-claude-studio/pull/4))
  - [@M1nt-Ch0c0](https://github.com/M1nt-Ch0c0) — Cold-start quota pool grouping and manual snapshot protection ([#18](https://github.com/eosglyph/agy-claude-studio/pull/18))
  - [@M47E1](https://github.com/M47E1) — 5h / 7d concentric dual-ring quota HUD and top quota reset countdown ([#25](https://github.com/eosglyph/agy-claude-studio/pull/25), [#32](https://github.com/eosglyph/agy-claude-studio/pull/32))
  - [@Illusion53](https://github.com/Illusion53) — Long-chat mascot running-signal fallback, persistent home usage, and opt-in history sync ([#30](https://github.com/eosglyph/agy-claude-studio/pull/30), [#31](https://github.com/eosglyph/agy-claude-studio/pull/31))
  - [@ycb678](https://github.com/ycb678) — Forked-conversation inherited usage deduplication ([#35](https://github.com/eosglyph/agy-claude-studio/pull/35))
  - [@NoFires](https://github.com/NoFires) — Seasonal snow/frost alignment with crab clearance, footer layout, ring styles, and 5m cache TTL hint ([#36](https://github.com/eosglyph/agy-claude-studio/pull/36), [#37](https://github.com/eosglyph/agy-claude-studio/pull/37))
  - [@Purfeather](https://github.com/Purfeather) — Hydrogen-powered AI smart conversation rename ([#39](https://github.com/eosglyph/agy-claude-studio/pull/39))
  - [@MT-SUPER-POWER](https://github.com/MT-SUPER-POWER) — Antigravity `v2.40.0` model-label alignment, docked effort pill / compact orchestrator icon / HUD polish, and Claude 6-state semantic working dots ([#40](https://github.com/eosglyph/agy-claude-studio/pull/40), [#41](https://github.com/eosglyph/agy-claude-studio/pull/41), [#43](https://github.com/eosglyph/agy-claude-studio/pull/43))
