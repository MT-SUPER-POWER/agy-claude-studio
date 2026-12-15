# AGENTS.md — Claude Studio (`agy-claude-studio`)

> Contributor & AI Coding Agent Guide. Read before editing code.
> Also see [CONTRIBUTING.md](CONTRIBUTING.md), [docs/DESIGN_PRINCIPLES.md](docs/DESIGN_PRINCIPLES.md), and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (full architecture diagram & module map).

## Stack & Layout

- **Runtime**: Node.js `>= 22` (`fetch`, `WebSocket`, `zlib`, `node:test`), MIT-licensed, **zero external npm runtime dependencies**.
- **Injection (`src/`)**: Vanilla JS + CSS assembled zero-build by `src/cdp.js` (`RUNTIME_PARTS`, `STYLE_PARTS`) and injected into Antigravity renderers via local CDP; `src/*-core.js` holds pure logic, `src/runtime/*.js` & `src/styles/*.css` hold modular UI domains.
- **Sidecar (`sidecars/studio/`)**: Native Node HTTP (`main.mjs` + `server/*.mjs`) serving single-response HTML assembled from `ui/` via `readStudioHtml()`; `index.html` stays a static bilingual restart-transition fallback for legacy pre-restart processes.
- **Extras**: `plugin/mcp-host.js` (single-instance CDP watcher), `skills/`, `locales/`, `installer/` (Windows `.NET 4.x csc.exe` **C# 5**), `scripts/`, `test/` (`*.test.mjs`, `helpers/`, `gates/`). Consult [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before locating or adding modules.

## Verification

```bash
node --check src/cdp.js && node --check src/ui-runtime.js
npm run test:gates && npm run test:fast && npm test
npm run build:installer   # required when editing installer/**/*.cs or scripts/WindowsFileAction.cs
```

Mocked-DOM unit tests alone are not sufficient for runtime JS, CSS, CDP, or Sidecar changes—verify the real flow end-to-end in a live Google Antigravity window, including disabling/removing the plugin for clean teardown.

## Never Rules (Strict Guardrails)

### Dependencies, License & Security
- **Never** add external npm runtime `dependencies`, or copy closed-source, unlicensed, or incompatible-license (GPL/AGPL) code; retain copyright/license notices and credit source when reusing MIT/BSD/ISC code.
- **Never** expose API keys, webhook URLs, or secrets in renderer pages, logs, or `config.example.json` (keep credentials isolated in local `plugin_data`).
- **Never** bypass host security checks or remove third-party plugin protection rules from `i18n-compat.json`.

### CSS & Renderer Performance
- **Never** write unscoped/document-level `:has(...)` (`*:has(...)`, `div:has(...)`), wildcard `:has(... *)`, high-frequency `:has([role="..."])`, or wildcard `* { scrollbar-width }` in `src/style.css` / `src/styles/*.css`—use targeted JS `data-ag-cs-*` attributes + scoped selectors (Blink's `HasInvalidationSet` can freeze PDF.js and large DOM trees).
- **Never** benchmark `:has()` CSS A/B performance in a window that previously loaded broad `:has()` rules without a full restart (Blink's `AncestorsOrSiblingsAffectedByHas` flags are sticky).

### Host DOM, Runtime & Test Invariants
- **Never** add unguarded/always-on host injections: bind every DOM, CSS, or behavioral injection to a config toggle (`DEFAULT_CONFIG`, `CONFIG_VALIDATORS`, Studio settings, runtime guards, `REMOVE_EXPRESSION`) that cleanly restores stock host behavior when turned off or disabled.
- **Never** move React-managed DOM nodes or mutate inline `style` directly on `[data-testid="sidecar-iframe-slot"]` (use custom `data-*` attributes + CSS variables + `!important`).
- **Never** patch `app.asar`, monkey-patch Antigravity host internal functions, or intercept/mutate outbound model request payloads, planner configs, or system prompts.
- **Never** open, read, write, or lock host SQLite files (`state.vscdb`, `conversations/*.db`, `-wal`, `-shm`); read conversation data only via host runtime APIs (directory-level `readdir`/`stat` metadata checks only).
- **Never** break the file-menu / `isOwnPluginNode` boundary in `src/runtime/chat-actions.js` and `src/ui-runtime.js` (`test/file-link-action.test.mjs`), or call `window.electronNative.revealInFilePicker` (no-op).
- **Never** omit `fs.realpathSync.native(...)` when comparing temp paths in Windows tests (`RUNNER~1` 8.3 short paths).
- **Never** let `buildConfigScriptExpression` / refresh expressions in `src/cdp.js` exceed the 3072 UTF-8 byte budget (`test/cdp-watcher.test.mjs`, `test/dual-ring-quota-hud.test.mjs`, `test/renderer-config-delta.test.mjs`; keep host-only keys out of renderer refresh payloads).

### C# Installer, UI Copy & Docs
- **Never** use C# 6+ syntax in `installer/**/*.cs` or `scripts/WindowsFileAction.cs` (no `$""`, `?.`, `??=`, `=>` members, target-typed `new()`, or pattern matching).
- **Never** add, delete, or rename modular source files (`src/runtime/*`, `src/styles/*`, `src/*-core.js`, `sidecars/studio/server/*`, `sidecars/studio/ui/*`) or change assembly/dataflow without updating [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (`npm run test:gates`).
- **Never** use hype marketing phrases or emoji-cluttered headings in user-facing UI/docs/Release notes, or edit `CHANGELOG.md` entries for `v2.1.0 (Upstream)` or earlier.
- **Never** cram nested bordered cards, heavy dark full-width toasts, or metadata-truncating native `<select>` into the narrow (`~220px`) Studio sidecar; follow flat Claude aesthetics (`1px` dividers, generous whitespace, theme-adaptive glass pill toasts).

## Branch & PR Expectations

- Base off and target `dev` (never open feature/fix PRs against `main`); linking a tracking Issue (`Closes #<N>`) is recommended for feature/fix PRs.
- Use Conventional Commits for PR titles (`feat:`, `fix:`, `perf:`, `i18n:`, `refactor:`, `docs:`, `test:`, `chore:`); internal commit granularity is flexible.
- Disclose AI assistance in the PR template and ensure the diff is reviewed and verified.
