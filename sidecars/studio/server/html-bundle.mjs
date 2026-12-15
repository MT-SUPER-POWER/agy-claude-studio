import { readFileSync } from 'node:fs';

export const STUDIO_TEMPLATE_PATH = 'ui/index.template.html';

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

const studioDir = new URL('../', import.meta.url);

function readPart(relPath) {
  return readFileSync(new URL(relPath, studioDir), 'utf8');
}

function findSingleMarker(template, regex, label) {
  const matches = Array.from(template.matchAll(regex));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one ${label} marker in ${STUDIO_TEMPLATE_PATH}, found ${matches.length}`);
  }
  return { index: matches[0].index, length: matches[0][0].length };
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

export function readStudioHtml(palette, followSystem = false) {
  // Only expose a known palette and a boolean in public HTML.
  const initial = ['claude', 'claude-dark', 'obsidian', 'obsidian-dark'].includes(palette) ? palette : 'host';
  const follow = initial !== 'host' && followSystem === true ? ' data-initial-follow-system="1"' : '';
  return assembleStudioHtml(
    readPart(STUDIO_TEMPLATE_PATH).replace('data-initial-palette="host"', `data-initial-palette="${initial}"${follow}`),
    STUDIO_STYLE_PARTS.map(readPart).join(''),
    STUDIO_SCRIPT_PARTS.map(readPart).join('')
  );
}
