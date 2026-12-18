import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const STUDIO_TEMPLATE_PATH = 'ui/index.template.html';
export const STUDIO_TRANSITION_HTML_PATH = 'index.html';

export const STUDIO_STYLE_PARTS = Object.freeze([
  'ui/styles/theme.css',
  'ui/styles/navigation.css',
  'ui/styles/settings-controls.css',
  'ui/styles/settings-layout.css',
  'ui/styles/translation.css',
  'ui/styles/tasks-and-scripts.css',
  'ui/styles/inspector.css',
  'ui/styles/activity.css',
  'ui/styles/responsive.css',
]);

export const STUDIO_SCRIPT_PARTS = Object.freeze([
  'ui/scripts/localization.js',
  'ui/scripts/settings-state.js',
  'ui/scripts/tabs.js',
  'ui/scripts/theme.js',
  'ui/scripts/notifications.js',
  'ui/scripts/smart-rename.js',
  'ui/scripts/update-and-chrome.js',
  'ui/scripts/settings-options.js',
  'ui/scripts/translation.js',
  'ui/scripts/settings-form.js',
  'ui/scripts/actions.js',
  'ui/scripts/live-tasks.js',
  'ui/scripts/scripts.js',
  'ui/scripts/inspector.js',
  'ui/scripts/dock-width.js',
]);

const STYLE_MARKER_RE = /^    \/\* __STUDIO_STYLES__ \*\/\r?\n/gm;
const SCRIPT_MARKER_RE = /^    \/\* __STUDIO_SCRIPTS__ \*\/\r?\n/gm;
const PALETTE_PLACEHOLDER = 'data-initial-palette="host"';
const ALLOWED_PALETTES = new Set(['claude', 'claude-dark', 'obsidian', 'obsidian-dark']);

const studioDir = new URL('../', import.meta.url);

function resolveBaseUrl(baseDir = studioDir) {
  if (baseDir instanceof URL) return baseDir;
  const raw = String(baseDir || '');
  if (!raw) return studioDir;
  const withSlash = /[\\/]$/.test(raw) ? raw : `${raw}/`;
  return pathToFileURL(withSlash);
}

function readPart(relPath, baseUrl = studioDir) {
  return readFileSync(new URL(relPath, baseUrl), 'utf8');
}

function findSingleMarker(template, regex, label) {
  const matches = Array.from(template.matchAll(regex));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one ${label} marker in ${STUDIO_TEMPLATE_PATH}, found ${matches.length}`);
  }
  return { index: matches[0].index, length: matches[0][0].length };
}

function findSingleLiteral(text, literal, label) {
  const first = text.indexOf(literal);
  if (first < 0) {
    throw new Error(`Missing required ${label} placeholder in Studio HTML`);
  }
  if (text.indexOf(literal, first + literal.length) >= 0) {
    throw new Error(`Expected exactly one ${label} placeholder in Studio HTML`);
  }
  return first;
}

export function isStudioDevReloadEnabled(env = process.env) {
  return String(env?.AGY_STUDIO_DEV_RELOAD || '').trim() === '1';
}

export function assembleStudioHtml(template, stylesText, scriptsText) {
  const styleMark = findSingleMarker(template, STYLE_MARKER_RE, '__STUDIO_STYLES__');
  const scriptMark = findSingleMarker(template, SCRIPT_MARKER_RE, '__STUDIO_SCRIPTS__');
  const slots = [
    { ...styleMark, value: stylesText },
    { ...scriptMark, value: scriptsText },
  ].sort((a, b) => a.index - b.index);
  return (
    template.slice(0, slots[0].index)
    + slots[0].value
    + template.slice(slots[0].index + slots[0].length, slots[1].index)
    + slots[1].value
    + template.slice(slots[1].index + slots[1].length)
  );
}

export function renderStudioHtmlPalette(baseHtml, palette, followSystem = false) {
  // Only expose a known palette and a boolean in public HTML.
  const initial = ALLOWED_PALETTES.has(palette) ? palette : 'host';
  const follow = initial !== 'host' && followSystem === true ? ' data-initial-follow-system="1"' : '';
  const idx = findSingleLiteral(baseHtml, PALETTE_PLACEHOLDER, 'data-initial-palette');
  const replacement = `data-initial-palette="${initial}"${follow}`;
  return baseHtml.slice(0, idx) + replacement + baseHtml.slice(idx + PALETTE_PLACEHOLDER.length);
}

export function buildBaseStudioHtml({
  baseDir = studioDir,
  templatePath = STUDIO_TEMPLATE_PATH,
  styleParts = STUDIO_STYLE_PARTS,
  scriptParts = STUDIO_SCRIPT_PARTS,
} = {}) {
  const baseUrl = resolveBaseUrl(baseDir);
  const template = readPart(templatePath, baseUrl);
  // Validate the palette placeholder is present once before assembly so style/script content cannot spoof it.
  findSingleLiteral(template, PALETTE_PLACEHOLDER, 'data-initial-palette');
  const stylesText = styleParts.map((rel) => readPart(rel, baseUrl)).join('');
  const scriptsText = scriptParts.map((rel) => readPart(rel, baseUrl)).join('');
  const assembled = assembleStudioHtml(template, stylesText, scriptsText);
  // Re-verify single palette placeholder on assembled output.
  findSingleLiteral(assembled, PALETTE_PLACEHOLDER, 'data-initial-palette');
  return assembled;
}

export function readTransitionHtml(baseDir = studioDir) {
  const baseUrl = resolveBaseUrl(baseDir);
  return readPart(STUDIO_TRANSITION_HTML_PATH, baseUrl);
}

export function createStudioHtmlSnapshot({
  baseDir = studioDir,
  devReload = isStudioDevReloadEnabled(),
  templatePath = STUDIO_TEMPLATE_PATH,
  styleParts = STUDIO_STYLE_PARTS,
  scriptParts = STUDIO_SCRIPT_PARTS,
} = {}) {
  const baseUrl = resolveBaseUrl(baseDir);
  const buildOpts = { baseDir: baseUrl, templatePath, styleParts, scriptParts };
  // Build both base HTML and static transition page eagerly at startup (never lazily on first request).
  let currentBaseHtml = buildBaseStudioHtml(buildOpts);
  let transitionHtml = '';
  try {
    transitionHtml = readTransitionHtml(baseUrl);
  } catch {
    transitionHtml = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><title>Claude Studio — Restart Required</title></head><body><main><p>Plugin updated — please restart Antigravity / 插件已更新，请重启 Antigravity。</p></main></body></html>';
  }

  function render(palette, followSystem = false) {
    if (devReload) {
      try {
        const freshBase = buildBaseStudioHtml(buildOpts);
        currentBaseHtml = freshBase;
      } catch {
        // Keep last known good snapshot if a dev edit is mid-save.
      }
    }
    return renderStudioHtmlPalette(currentBaseHtml, palette, followSystem);
  }

  function refreshCandidate() {
    try {
      const candidate = buildBaseStudioHtml(buildOpts);
      // Verify candidate renders cleanly for whitelisted palette before atomic swap.
      renderStudioHtmlPalette(candidate, 'claude', false);
      currentBaseHtml = candidate;
      try {
        transitionHtml = readTransitionHtml(baseUrl);
      } catch {
        // Keep previous valid transition page if index.html is unavailable.
      }
      return { ok: true, swapped: true };
    } catch (err) {
      return { ok: false, swapped: false, error: err?.message || String(err) };
    }
  }

  return {
    isDevReload: Boolean(devReload),
    render,
    refreshCandidate,
    getBaseHtml: () => currentBaseHtml,
    getTransitionHtml: () => transitionHtml,
  };
}

export function readStudioHtml(palette, followSystem = false) {
  return renderStudioHtmlPalette(buildBaseStudioHtml(), palette, followSystem);
}
