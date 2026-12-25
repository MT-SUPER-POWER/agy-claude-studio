// Chrome DevTools Protocol (CDP) helpers for Claude Studio (agy-claude-studio).
// Node >= 22: uses built-in fetch and WebSocket (zero external dependencies).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isDeepStrictEqual } = require('node:util');
const { execFileSync, spawn } = require('child_process');
const usageCore = require('./usage-core.js');

const STYLE_ID = 'ag-claude-studio-css';
const LEGACY_STYLE_ID = 'ag-claude-style-css';
const PLUGIN_VERSION = '2.7.1-beta.1';
const SETTING_BINDING = '__agClaudeStudioSetting';
const STARTUP_GRACE_SECONDS = 90;
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

function parseJsonText(raw) {
  return JSON.parse(String(raw).replace(/^\uFEFF/, ''));
}

function resolveHostPluginConfigPath({ env = process.env, homeDir = os.homedir() } = {}) {
  const override = String(env.AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG || env.AGY_CLAUDE_STYLE_ANTIGRAVITY_CONFIG || '').trim();
  return override ? path.resolve(override) : path.join(homeDir, '.gemini', 'config', 'config.json');
}

function createWatcherEnabledReader(configPath = resolveHostPluginConfigPath()) {
  let enabled = false;
  return () => {
    if (!configPath) return true;
    try {
      const config = parseJsonText(fs.readFileSync(configPath, 'utf8'));
      if (config && typeof config === 'object' && !Array.isArray(config)) {
        enabled = config.plugins?.['agy-claude-studio']?.enabled !== false;
      }
    } catch (err) {
      // A standalone install has no host config. A partial write keeps the last decision.
      if (err.code === 'ENOENT') enabled = true;
    }
    return enabled;
  };
}

const APP_DATA = IS_MAC
  ? path.join(os.homedir(), 'Library', 'Application Support')
  : IS_WIN
  ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');

const STATE_DIR_ENV = (process.env.AGY_CLAUDE_STUDIO_STATE_DIR || process.env.AGY_CLAUDE_STYLE_STATE_DIR)
  ? path.resolve(process.env.AGY_CLAUDE_STUDIO_STATE_DIR || process.env.AGY_CLAUDE_STYLE_STATE_DIR)
  : '';
const CONFIG_FILE_ENV = (process.env.AGY_CLAUDE_STUDIO_CONFIG || process.env.AGY_CLAUDE_STYLE_CONFIG)
  ? path.resolve(process.env.AGY_CLAUDE_STUDIO_CONFIG || process.env.AGY_CLAUDE_STYLE_CONFIG)
  : '';

function expandedPath(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return raw.includes('${') ? '' : raw;
}

function explicitPluginData(env) {
  return expandedPath(env?.AGY_CLAUDE_STUDIO_PLUGIN_DATA) || expandedPath(env?.AGY_CLAUDE_STYLE_PLUGIN_DATA);
}

function executableDataDir(env) {
  if (String(env?.ANTIGRAVITY_LS_ADDRESS || '').trim() === 'test.invalid') return '';
  return expandedPath(env?.ANTIGRAVITY_EXECUTABLE_DATA_DIR);
}

function isCliPluginDataPath(rawPath) {
  // win32.normalize accepts both separators and resolves dot segments on every platform.
  const normalized = path.win32.normalize(expandedPath(rawPath));
  return /(?:^|\\)antigravity-cli\\(?:plugin_data|sidecar_data)(?:\\|$)/i.test(normalized);
}

function isAntigravityCliHost(env = process.env) {
  // Identify the host before redirecting data reads to its desktop sibling.
  return isCliPluginDataPath(explicitPluginData(env) || expandedPath(env?.PLUGIN_DATA) || executableDataDir(env));
}

function normalizeCliPluginDataDir(resolvedDir, { existsSync = fs.existsSync } = {}) {
  const resolved = path.resolve(resolvedDir);
  const dataRoot = path.dirname(resolved);
  const hostRoot = path.dirname(dataRoot);
  if (path.basename(dataRoot).toLowerCase() === 'plugin_data' && path.basename(hostRoot).toLowerCase() === 'antigravity-cli') {
    const desktop = path.join(path.dirname(hostRoot), 'antigravity', 'plugin_data', path.basename(resolved));
    if (existsSync(desktop)) return desktop;
  }
  return resolved;
}

function resolvePluginDataDir(env = process.env) {
  const pluginData = explicitPluginData(env);
  if (pluginData) return normalizeCliPluginDataDir(pluginData);
  const sidecarData = executableDataDir(env);
  if (sidecarData) {
    const resolvedSidecar = path.resolve(sidecarData);
    let cur = resolvedSidecar;
    let prevChild = '';
    for (let depth = 0; depth < 8 && cur && path.dirname(cur) !== cur; depth += 1) {
      const base = path.basename(cur);
      if (base.toLowerCase() === 'sidecar_data' && prevChild) {
        return normalizeCliPluginDataDir(path.join(path.dirname(cur), 'plugin_data', prevChild));
      }
      prevChild = base;
      cur = path.dirname(cur);
    }
    return resolvedSidecar;
  }
  return null;
}

const PLUGIN_DATA_DIR = resolvePluginDataDir(process.env);
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT_FILE = path.join(APP_DATA, 'Antigravity', 'DevToolsActivePort');
const STATE_DIR = STATE_DIR_ENV || PLUGIN_DATA_DIR || ROOT_DIR;
const PID_FILE = path.join(STATE_DIR, '.watch.pid');
const LOCK_FILE = path.join(STATE_DIR, '.watch.lock.json');
const LEGACY_CONFIG_FILE = path.join(ROOT_DIR, 'config.json');
const CONFIG_FILE =
  CONFIG_FILE_ENV ||
  (PLUGIN_DATA_DIR ? path.join(PLUGIN_DATA_DIR, 'config.json') : LEGACY_CONFIG_FILE);
const USAGE_CACHE_FILE = path.join(STATE_DIR, 'usage-cache.json');

function atomicWriteFileSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

const CURRENT_CONFIG_SCHEMA_VERSION = 3;

const DEFAULT_CONFIG = {
  configSchemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
  language: 'zh-CN',
  translationDepth: 'full',
  palette: 'claude',
  paletteFollowSystem: false,
  glassEffect: true,
  sidebarGlassOpacity: 100,
  homeLayout: 'studio',
  homeRipple: true,
  composerRestyle: true,
  stepTimelineStyle: 'card',
  workedForSummary: true,
  mascot: 'crab',
  workingDots: true,
  logoInk: 'accent',
  pinRightPane: 'studio',
  usageStatsEnabled: true,
  inlineStats: true,
  footerLayout: 'compact',
  cacheTtlHint: false,
  ringMode: 'quota',
  quotaCycleMode: 'auto',
  quotaRingStyle: 'claude',
  nativeContextRing: 'auto',
  ringOrder: 'native-left',
  turnBadges: true,
  turnBadgeHeatBar: false,
  turnBadgeHeatMode: 'default',
  hudTopBar: true,
  hudTopBarMode: 'remaining',
  hudTopBarQuota: true,
  hudTopBarQuotaLabel: 'window',
  hudBottomBar: false,
  hudRimProgress: false,
  hudPolish: true,
  effortSliderStyle: 'chatgpt',
  effortDockPill: false,
  effortAccent: true,
  smoothCaret: true,
  sidebarRestyle: true,
  sidebarCompact: true,
  sidebarPolish: true,
  sidebarEmptyCollapse: false,
  sidebarExtensionsSection: false,
  placeholderStyle: 'studio',
  compactEnhance: true,
  compactPill: true,
  compactPreset: 'clean',
  compactCustomText: '',
  periodicSelector: true,
  orchestratorSwitch: true,
  orchestratorCompactIcon: false,
  pluginPageTranslate: true,
  fileLinkContextMenu: true,
  imageContextMenu: true,
  pluginCardContextMenu: true,
  fileTreeContextMenu: true,
  smartRenameMenu: true,
  compactChatLayout: false,
  windowUnreadBadge: true,
  conversationFork: true,
  thoughtTranslate: true,
  thoughtAutoTranslate: false,
  thoughtAutoExpand: true,
  toolbarPluginPin: true,
  quotaAutoRetry: true,
  geminiLoader: true,
  receivePrerelease: false,
  i18nIgnoreSelectors: [],
  pinnedToolbarPlugins: ['agy-claude-studio/studio', 'swarm/swarm_board'],
  autoRelaunchWithCdp: true,
  exitOnHostClose: false,
  pollIntervalMs: 2500,
};

// Shared declarative schema consumed by inject.js and installer build manifests.
const CONFIG_VALIDATORS = {
  language: ['zh-CN', 'zh-TW', 'yue', 'en', 'ja'],
  translationDepth: ['full', 'keep-terms'],
  palette: ['obsidian', 'obsidian-dark', 'claude', 'claude-dark', 'host'],
  paletteFollowSystem: 'boolean',
  glassEffect: 'boolean',
  homeLayout: ['studio', 'classic', 'off'],
  homeRipple: 'boolean',
  composerRestyle: 'boolean',
  stepTimelineStyle: ['guide', 'card', 'off'],
  workedForSummary: 'boolean',
  mascot: ['crab', 'gemini', 'off'],
  workingDots: 'boolean',
  logoInk: ['accent', 'foreground', 'host'],
  pinRightPane: ['off', 'studio'],
  usageStatsEnabled: 'boolean',
  inlineStats: 'boolean',
  footerLayout: ['compact', 'centered'],
  cacheTtlHint: 'boolean',
  ringMode: ['quota', 'quota-used', 'context', 'context-used', 'off'],
  quotaCycleMode: ['auto', '5h', 'weekly'],
  quotaRingStyle: ['claude', 'apple', 'single'],
  nativeContextRing: ['hide', 'auto'],
  ringOrder: ['native-left', 'studio-left'],
  turnBadges: 'boolean',
  turnBadgeHeatBar: 'boolean',
  turnBadgeHeatMode: ['default', 'context'],
  hudTopBar: 'boolean',
  hudTopBarMode: ['remaining', 'used'],
  hudTopBarQuota: 'boolean',
  hudTopBarQuotaLabel: ['window', 'reset'],
  hudBottomBar: 'boolean',
  hudRimProgress: 'boolean',
  hudPolish: 'boolean',
  effortSliderStyle: ['claude', 'chatgpt', 'off'],
  effortDockPill: 'boolean',
  effortAccent: 'boolean',
  smoothCaret: 'boolean',
  sidebarRestyle: 'boolean',
  sidebarCompact: 'boolean',
  sidebarPolish: 'boolean',
  sidebarEmptyCollapse: 'boolean',
  sidebarExtensionsSection: 'boolean',
  placeholderStyle: ['studio', 'host'],
  compactEnhance: 'boolean',
  compactPill: 'boolean',
  compactPreset: ['empty', 'clean', 'dev', 'continue', 'handoff', 'ai', 'custom'],
  periodicSelector: 'boolean',
  orchestratorSwitch: 'boolean',
  orchestratorCompactIcon: 'boolean',
  pluginPageTranslate: 'boolean',
  fileLinkContextMenu: 'boolean',
  imageContextMenu: 'boolean',
  pluginCardContextMenu: 'boolean',
  fileTreeContextMenu: 'boolean',
  smartRenameMenu: 'boolean',
  compactChatLayout: 'boolean',
  windowUnreadBadge: 'boolean',
  conversationFork: 'boolean',
  thoughtTranslate: 'boolean',
  thoughtAutoTranslate: 'boolean',
  thoughtAutoExpand: 'boolean',
  toolbarPluginPin: 'boolean',
  quotaAutoRetry: 'boolean',
  geminiLoader: 'boolean',
  receivePrerelease: 'boolean',
  autoRelaunchWithCdp: 'boolean',
  exitOnHostClose: 'boolean',
};

const I18N_COMPAT_FILE = path.join(ROOT_DIR, 'i18n-compat.json');
const REMOTE_I18N_COMPAT_URL =
  'https://raw.githubusercontent.com/eosglyph/agy-claude-studio/main/i18n-compat.json';

function sanitizeSelectorList(raw) {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\r\n,]+/)
    : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const s = typeof item === 'string' ? item.trim() : '';
    if (!s || s.length > 160 || /[\r\n\0<>{};]/.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 50) break;
  }
  return out;
}

const PINNED_TOOLBAR_SIDECAR_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+$/;

function isValidPinnedToolbarSidecarId(raw) {
  const s = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!s || s.length > 120 || !PINNED_TOOLBAR_SIDECAR_RE.test(s)) return false;
  return !s.split('/').some((seg) => !seg || seg === '.' || seg === '..');
}

function sanitizePinnedToolbarPlugins(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const s = typeof item === 'string' ? item.trim().replace(/\/+$/, '') : '';
    if (!isValidPinnedToolbarSidecarId(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 12) break;
  }
  return out;
}

function validateConfigSetting(key, value) {
  if (key === 'pollIntervalMs') {
    return Number.isInteger(value) && value >= 250 && value <= 60000;
  }
  if (key === 'sidebarGlassOpacity') {
    return Number.isInteger(value) && value >= 0 && value <= 100;
  }
  if (key === 'i18nIgnoreSelectors') {
    if (!Array.isArray(value) || value.length > 50) return false;
    return value.every((s) => typeof s === 'string' && s.trim().length > 0 && s.trim().length <= 160 && !/[\r\n\0<>{};]/.test(s));
  }
  if (key === 'pinnedToolbarPlugins') {
    if (!Array.isArray(value) || value.length > 12) return false;
    return value.every((s) => isValidPinnedToolbarSidecarId(s));
  }
  if (key === 'compactCustomText') {
    return typeof value === 'string' && value.length <= 600 && !/\0/.test(value);
  }
  if (!Object.prototype.hasOwnProperty.call(CONFIG_VALIDATORS, key)) return false;
  const rule = CONFIG_VALIDATORS[key];
  if (rule === 'boolean') return typeof value === 'boolean';
  if (Array.isArray(rule)) return typeof value === 'string' && rule.includes(value);
  return false;
}

function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

// Self-contained mirror of src/ui-runtime.js:isAllFeaturesDisabled so hot-reloading cdp.js
// in an already-running Sidecar process (whose require.cache still holds an older ui-runtime.js)
// never throws a TypeError during config sanitization.
function isAllFeaturesDisabled(cfg) {
  // Child settings (ripple, placeholder, page translation, translation depth, effort accent, HUD children under
  // usageStatsEnabled, compact preset/text and pinned IDs) have no independent renderer lifecycle when their parent
  // toggle is off. Schema/launcher/channel/polling settings alone likewise need no renderer hooks.
  return cfg.language === 'en' && cfg.palette === 'host' && cfg.homeLayout === 'off' &&
    cfg.stepTimelineStyle === 'off' && cfg.mascot === 'off' && cfg.logoInk === 'host' &&
    cfg.pinRightPane === 'off' && cfg.effortSliderStyle === 'off' &&
    cfg.compactChatLayout !== true && cfg.windowUnreadBadge !== true &&
    cfg.sidebarPolish !== true && cfg.sidebarEmptyCollapse !== true &&
    cfg.sidebarExtensionsSection !== true && cfg.smartRenameMenu !== true &&
    cfg.workingDots !== true &&
    ['glassEffect', 'composerRestyle', 'workedForSummary', 'usageStatsEnabled', 'smoothCaret',
      'sidebarRestyle', 'sidebarCompact', 'compactEnhance', 'periodicSelector', 'orchestratorSwitch',
      'fileLinkContextMenu', 'imageContextMenu', 'pluginCardContextMenu', 'fileTreeContextMenu',
      'conversationFork', 'toolbarPluginPin', 'geminiLoader', 'quotaAutoRetry',
      'thoughtTranslate'].every(key => cfg[key] === false);
}

function sanitizeConfig(raw) {
  const out = {
    ...DEFAULT_CONFIG,
    i18nIgnoreSelectors: [...DEFAULT_CONFIG.i18nIgnoreSelectors],
    pinnedToolbarPlugins: [...DEFAULT_CONFIG.pinnedToolbarPlugins],
  };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
      out[key] = raw[key];
    }
  }
  if (raw.pinRightPane === undefined && typeof raw.pinUsageMonitorPane === 'boolean') {
    out.pinRightPane = 'off';
  }
  if (out.pinRightPane === 'usage-monitor') {
    out.pinRightPane = 'off';
  }
  if (!CONFIG_VALIDATORS.pinRightPane.includes(out.pinRightPane)) {
    out.pinRightPane = DEFAULT_CONFIG.pinRightPane;
  }
  if (raw.usageStatsEnabled === undefined && typeof raw.usageMonitorCompat === 'boolean') {
    out.usageStatsEnabled = !raw.usageMonitorCompat;
  }
  if (
    raw.paletteEnabled === false &&
    (!CONFIG_VALIDATORS.palette.includes(raw.palette) || raw.palette === 'host')
  ) {
    out.palette = 'host';
  } else if (!CONFIG_VALIDATORS.palette.includes(out.palette)) {
    out.palette = 'obsidian';
  }
  out.i18nIgnoreSelectors = sanitizeSelectorList(out.i18nIgnoreSelectors);
  out.pinnedToolbarPlugins = sanitizePinnedToolbarPlugins(out.pinnedToolbarPlugins);
  if (out.nativeContextRing === true) {
    out.nativeContextRing = 'auto';
  } else if (out.nativeContextRing === false) {
    out.nativeContextRing = 'hide';
  }
  for (const [key, rule] of Object.entries(CONFIG_VALIDATORS)) {
    if (rule === 'boolean') {
      if (typeof out[key] !== 'boolean') {
        out[key] = DEFAULT_CONFIG[key];
      }
    } else if (Array.isArray(rule)) {
      if (typeof out[key] !== 'string' || !rule.includes(out[key])) {
        out[key] = DEFAULT_CONFIG[key];
      }
    }
  }
  if (
    (!Object.prototype.hasOwnProperty.call(raw, 'turnBadgeHeatBar') || raw.turnBadgeHeatBar === undefined) &&
    raw.hudPolish === true
  ) {
    out.turnBadgeHeatBar = true;
  }
  if (!Number.isInteger(out.pollIntervalMs) || out.pollIntervalMs < 250 || out.pollIntervalMs > 60000) {
    out.pollIntervalMs = DEFAULT_CONFIG.pollIntervalMs;
  }
  if (!Number.isInteger(out.sidebarGlassOpacity) || out.sidebarGlassOpacity < 0 || out.sidebarGlassOpacity > 100) {
    out.sidebarGlassOpacity = DEFAULT_CONFIG.sidebarGlassOpacity;
  }
  // Legacy callers passing sidebarGlass before schema v3: preserve explicit true (defaulting to 72%),
  // and map explicit false to 100% solid so unified glassEffect never turns solid sidebars translucent.
  // For schema v3+, ignore any stale sidebarGlass field (e.g. written by an older running Sidecar process)
  // and treat sidebarGlassOpacity as the single source of truth.
  const rawSchemaVer =
    raw && typeof raw === 'object' && Number.isInteger(raw.configSchemaVersion) ? raw.configSchemaVersion : null;
  if (raw && typeof raw === 'object' && 'sidebarGlass' in raw && (rawSchemaVer === null || rawSchemaVer < 3)) {
    if (raw.sidebarGlass === true && !Number.isInteger(raw.sidebarGlassOpacity)) {
      out.sidebarGlassOpacity = 72;
    } else if (raw.sidebarGlass === false) {
      out.sidebarGlassOpacity = 100;
    }
  }
  out.compactCustomText =
    typeof out.compactCustomText === 'string' ? out.compactCustomText.replace(/\0/g, '').slice(0, 600) : '';
  out.configSchemaVersion =
    Number.isInteger(out.configSchemaVersion) && out.configSchemaVersion >= 1
      ? out.configSchemaVersion
      : CURRENT_CONFIG_SCHEMA_VERSION;
  const dormantDefaults = {};
  if (raw.smartRenameMenu === undefined) dormantDefaults.smartRenameMenu = false;
  if (raw.workingDots === undefined) dormantDefaults.workingDots = false;
  if (raw.sidebarPolish === undefined) dormantDefaults.sidebarPolish = false;
  if (raw.windowUnreadBadge === undefined) dormantDefaults.windowUnreadBadge = false;
  if (Object.keys(dormantDefaults).length > 0 && isAllFeaturesDisabled({ ...out, ...dormantDefaults })) {
    Object.assign(out, dormantDefaults);
  }
  return out;
}

function isThoughtTranslateAllowed(cfg) {
  return cfg?.thoughtTranslate !== false;
}

function isFutureConfigSchema(raw) {
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Number.isInteger(raw.configSchemaVersion) &&
    raw.configSchemaVersion > CURRENT_CONFIG_SCHEMA_VERSION
  );
}

function readRawConfigObject(configPath = CONFIG_FILE) {
  try {
    const parsed = parseJsonText(fs.readFileSync(configPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const LEGACY_MIGRATED_CONFIG_KEYS = new Set([
  'sidebarGlass',
  'pinUsageMonitorPane',
  'usageMonitorCompat',
  'paletteEnabled',
]);

function extractUnknownConfigKeys(raw, { excludeLegacy = false } = {}) {
  const extras = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return extras;
  for (const [k, v] of Object.entries(raw)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, k)) continue;
    if (excludeLegacy && LEGACY_MIGRATED_CONFIG_KEYS.has(k)) continue;
    extras[k] = v;
  }
  return extras;
}

function upgradePersistedConfig(raw) {
  if (isFutureConfigSchema(raw)) {
    return { config: sanitizeConfig(raw), migrated: false, futureSchema: true };
  }
  const prevSchema =
    raw && typeof raw === 'object' && Number.isInteger(raw.configSchemaVersion)
      ? raw.configSchemaVersion
      : 1;
  const config = sanitizeConfig(raw);
  let migrated =
    (raw?.smartRenameMenu === undefined && config.smartRenameMenu === false) ||
    (raw?.workingDots === undefined && config.workingDots === false) ||
    (raw?.sidebarPolish === undefined && config.sidebarPolish === false) ||
    (raw?.windowUnreadBadge === undefined && config.windowUnreadBadge === false) ||
    (raw?.turnBadgeHeatBar === undefined && config.turnBadgeHeatBar === true);
  if (prevSchema < 2) {
    // Schema v2: independent 3-column Claude Studio dock no longer blocks browser/files/terminal,
    // so enable pinRightPane ('studio') once when upgrading from v1 configs.
    config.pinRightPane = 'studio';
    migrated = true;
  }
  if (prevSchema < 3) {
    // Schema v3: unified glassEffect + sidebarGlassOpacity (100 = solid, <100 = frosted).
    // Preserve translucent opacity only for users who explicitly had sidebarGlass: true;
    // keep glassEffect unchanged when opacity is 100% (solid).
    if (raw && typeof raw === 'object' && raw.sidebarGlass === true) {
      const op = Number.isInteger(raw.sidebarGlassOpacity)
        ? Math.max(0, Math.min(100, raw.sidebarGlassOpacity))
        : 72;
      config.sidebarGlassOpacity = op;
      if (op < 100) config.glassEffect = true;
    } else {
      config.sidebarGlassOpacity = 100;
    }
    // Thought translation graduated out of receivePrerelease gate in schema v3:
    // reset inactive legacy default thoughtAutoTranslate: true to false for stable-channel users,
    // while preserving explicit choices of beta-channel users who had receivePrerelease: true.
    if (!raw || typeof raw !== 'object' || raw.receivePrerelease !== true) {
      config.thoughtAutoTranslate = false;
    }
    migrated = true;
  }
  if (migrated || prevSchema < CURRENT_CONFIG_SCHEMA_VERSION) {
    config.configSchemaVersion = CURRENT_CONFIG_SCHEMA_VERSION;
    migrated = true;
  }
  return { config, migrated, futureSchema: false };
}

function parseI18nCompatJson(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const protocol = sanitizeSelectorList(raw.protocol);
  const plugins = [];
  if (Array.isArray(raw.plugins)) {
    for (const p of raw.plugins) {
      if (!p || typeof p !== 'object') continue;
      const id = String(p.id || '').trim();
      const selectors = sanitizeSelectorList(p.selectors);
      if (id && selectors.length) {
        plugins.push({ id, name: String(p.name || id).trim(), selectors });
      }
      if (plugins.length >= 64) break;
    }
  }
  return {
    version: Number(raw.version) || 1,
    updatedAt: String(raw.updatedAt || '').trim(),
    protocol,
    plugins,
  };
}

function readI18nCompatData(pluginDataDir = PLUGIN_DATA_DIR) {
  let bundled = { version: 1, updatedAt: '', protocol: [], plugins: [] };
  try {
    if (fs.existsSync(I18N_COMPAT_FILE)) {
      const parsed = parseI18nCompatJson(parseJsonText(fs.readFileSync(I18N_COMPAT_FILE, 'utf8')));
      if (parsed) bundled = parsed;
    }
  } catch {}

  let remote = null;
  const remoteFile = pluginDataDir ? path.join(pluginDataDir, 'i18n-compat-remote.json') : '';
  try {
    if (remoteFile && fs.existsSync(remoteFile)) {
      remote = parseI18nCompatJson(parseJsonText(fs.readFileSync(remoteFile, 'utf8')));
    }
  } catch {}

  const pluginMap = new Map();
  for (const p of bundled.plugins) pluginMap.set(p.id, p);
  if (remote) {
    for (const p of remote.plugins) pluginMap.set(p.id, p);
  }
  const mergedProtocol = sanitizeSelectorList([
    ...bundled.protocol,
    ...(remote ? remote.protocol : []),
  ]);
  const mergedPlugins = [...pluginMap.values()];
  const allSelectors = sanitizeSelectorList([
    ...mergedProtocol,
    ...mergedPlugins.flatMap((p) => p.selectors),
  ]);

  return {
    version: remote ? Math.max(bundled.version, remote.version) : bundled.version,
    updatedAt: (remote && remote.updatedAt) || bundled.updatedAt,
    hasRemote: Boolean(remote),
    protocol: mergedProtocol,
    plugins: mergedPlugins,
    selectors: allSelectors,
  };
}

const BUILTIN_I18N_OPT_OUT_SET = new Set([
  '[translate="no"]',
  '.notranslate',
  '[data-ag-no-i18n]',
  '[data-no-i18n]',
  '[data-agy-no-translate]',
  '[data-ag-cs-effort]',
  '#ag-usage-monitor-capsule',
  '#ag-usage-monitor-portal',
  '[id^="ag-usage-monitor-"]',
]);

function resolveExtraI18nOptOutSelectors(config = {}, pluginDataDir = PLUGIN_DATA_DIR) {
  const compat = readI18nCompatData(pluginDataDir);
  const userList = sanitizeSelectorList(config && config.i18nIgnoreSelectors);
  return sanitizeSelectorList([...compat.selectors, ...userList]).filter(
    (s) => !BUILTIN_I18N_OPT_OUT_SET.has(s)
  );
}

let pinnedPeriodicSync = null;
try {
  pinnedPeriodicSync = require('./periodic-sync.js');
} catch {}

let pinnedI18nSync = null;
try {
  pinnedI18nSync = require('./i18n-sync.js');
} catch {}

function readPeriodicOverride(pluginDataDir = PLUGIN_DATA_DIR || STATE_DIR) {
  try {
    const periodicSync = pinnedPeriodicSync || require('./periodic-sync.js');
    return periodicSync.readPeriodicOverride(pluginDataDir);
  } catch {
    return null;
  }
}

function readCloudLocalePackOverride(lang, pluginDataDir = PLUGIN_DATA_DIR || STATE_DIR) {
  try {
    const i18nSync = pinnedI18nSync || require('./i18n-sync.js');
    return i18nSync.readCloudLocalePackOverride(lang, pluginDataDir);
  } catch {
    return null;
  }
}

async function syncRemoteI18nCompat({
  url = REMOTE_I18N_COMPAT_URL,
  pluginDataDir = PLUGIN_DATA_DIR,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  timeoutMs = 8000,
  canCommit = null,
} = {}) {
  if (typeof canCommit === 'function' && !canCommit()) {
    const err = new Error('restart_required');
    err.code = 'RESTART_REQUIRED';
    throw err;
  }
  if (!fetchFn) throw new Error('fetch is unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      headers: { Accept: 'application/json', 'User-Agent': `agy-claude-studio/${PLUGIN_VERSION}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const parsed = parseI18nCompatJson(await res.json());
    if (!parsed) throw new Error('Invalid i18n-compat.json payload');
    if (typeof canCommit === 'function' && !canCommit()) {
      const err = new Error('restart_required');
      err.code = 'RESTART_REQUIRED';
      throw err;
    }
    if (pluginDataDir) {
      const target = path.join(pluginDataDir, 'i18n-compat-remote.json');
      atomicWriteFileSync(target, JSON.stringify(parsed, null, 2) + '\n');
    }
    return {
      ok: true,
      version: parsed.version,
      updatedAt: parsed.updatedAt,
      pluginCount: parsed.plugins.length,
      selectorCount: sanitizeSelectorList([
        ...parsed.protocol,
        ...parsed.plugins.flatMap((p) => p.selectors),
      ]).length,
    };
  } finally {
    clearTimeout(timer);
  }
}

function ensureMigratedPluginConfig({
  pluginDataDir = PLUGIN_DATA_DIR,
  configFile = CONFIG_FILE,
  legacyConfigFile = LEGACY_CONFIG_FILE,
  explicitConfig = Boolean(CONFIG_FILE_ENV),
} = {}) {
  if (!pluginDataDir || explicitConfig) return false;
  if (fs.existsSync(configFile)) return false;
  const siblingLegacyConfig = path.join(path.dirname(path.resolve(pluginDataDir)), 'agy-claude-style', 'config.json');
  const candidates = [siblingLegacyConfig, legacyConfigFile];
  for (const cand of candidates) {
    if (!cand || path.resolve(cand) === path.resolve(configFile)) continue;
    try {
      if (!fs.existsSync(cand)) continue;
      const raw = fs.readFileSync(cand, 'utf8');
      const parsed = parseJsonText(raw);
      if (isFutureConfigSchema(parsed)) return false;
      const { config: upgraded } = upgradePersistedConfig(parsed);
      const persisted = {
        ...extractUnknownConfigKeys(parsed, { excludeLegacy: true }),
        ...upgraded,
      };
      atomicWriteFileSync(configFile, JSON.stringify(persisted, null, 2) + '\n');
      return true;
    } catch {
      // try next candidate
    }
  }
  return false;
}

function readConfigReadOnly(configPath = CONFIG_FILE) {
  const raw = readRawConfigObject(configPath);
  if (!raw) return { ...DEFAULT_CONFIG };
  return sanitizeConfig(raw);
}

function readConfig(configPath = CONFIG_FILE) {
  if (path.resolve(configPath) === path.resolve(CONFIG_FILE)) {
    ensureMigratedPluginConfig();
  }
  try {
    const raw = parseJsonText(fs.readFileSync(configPath, 'utf8'));
    const { config, migrated, futureSchema } = upgradePersistedConfig(raw);
    if (migrated && !futureSchema) {
      try {
        const persisted = {
          ...extractUnknownConfigKeys(raw, { excludeLegacy: true }),
          ...config,
        };
        atomicWriteFileSync(configPath, JSON.stringify(persisted, null, 2) + '\n');
      } catch {
        // Best-effort persistence when configPath is read-only
      }
    }
    return config;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function backupCorruptConfig(configPath) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    if (!raw.trim()) return false;
    try {
      parseJsonText(raw);
      return false;
    } catch {
      fs.writeFileSync(configPath + '.corrupt.bak', raw);
      return true;
    }
  } catch {
    return false;
  }
}

function updateConfigSetting(key, value, configPath = CONFIG_FILE) {
  if (!validateConfigSetting(key, value)) return false;
  if (path.resolve(configPath) === path.resolve(CONFIG_FILE)) {
    ensureMigratedPluginConfig();
  }
  const raw = readRawConfigObject(configPath);
  if (isFutureConfigSchema(raw)) return false;
  backupCorruptConfig(configPath);
  const unknownExtras = extractUnknownConfigKeys(raw, { excludeLegacy: true });
  const next = { ...unknownExtras, ...readConfig(configPath), [key]: value };
  writeFileAtomic(configPath, JSON.stringify(next, null, 2) + '\n');
  return true;
}

function resetConfigFile(configPath = CONFIG_FILE) {
  const raw = readRawConfigObject(configPath);
  if (isFutureConfigSchema(raw)) {
    return { ok: false, reason: 'future_config_schema' };
  }
  const unknownExtras = extractUnknownConfigKeys(raw, { excludeLegacy: true });
  const next = { ...unknownExtras, ...DEFAULT_CONFIG };
  atomicWriteFileSync(configPath, JSON.stringify(next, null, 2) + '\n');
  return { ok: true, config: readConfig(configPath) };
}

const BACKEND_GENERATION_FILES = Object.freeze([
  'src/cdp.js',
  'src/inject.js',
  'src/watcher-core.js',
  'src/lifecycle.js',
  'src/usage-core.js',
  'src/ui-runtime.js',
  'src/remove.js',
  'src/ai-translate-core.js',
  'src/periodic-sync.js',
  'src/periodic-core.js',
  'src/i18n-sync.js',
  'src/i18n-locales.js',
  'src/sidecar-core.js',
  'plugin/mcp-host.js',
]);

const PACKAGE_RUNTIME_MANIFEST_KEYS = Object.freeze([
  'main',
  'bin',
  'type',
  'exports',
  'imports',
  'scripts',
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'engines',
]);

function readManifestRuntimeFingerprint(filePath, kind) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = parseJsonText(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '__invalid__';
    if (kind === 'plugin') {
      const copy = { ...parsed };
      delete copy.version;
      return JSON.stringify(copy);
    }
    const picked = {};
    for (const k of PACKAGE_RUNTIME_MANIFEST_KEYS) {
      picked[k] = parsed[k] ?? null;
    }
    return JSON.stringify(picked);
  } catch {
    return '__invalid__';
  }
}

function listFilesSortedSafe(dirPath, predicate) {
  if (!fs.existsSync(dirPath)) return null;
  const out = [];
  const visit = (cur, prefix) => {
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        visit(full, rel);
      } else if (ent.isFile() && (!predicate || predicate(rel))) {
        out.push(rel.toLowerCase());
      }
    }
  };
  visit(dirPath, '');
  out.sort();
  return out.join('\n');
}

const crypto = require('crypto');

function hashFileContentSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function createBackendGenerationGuard({
  rootDir = ROOT_DIR,
  startupVersion = PLUGIN_VERSION,
  configPath = CONFIG_FILE,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const pkgPath = path.join(resolvedRoot, 'package.json');
  const pluginPath = path.join(resolvedRoot, 'plugin.json');
  const startupPkgFingerprint = readManifestRuntimeFingerprint(pkgPath, 'package');
  const startupPluginFingerprint = readManifestRuntimeFingerprint(pluginPath, 'plugin');
  const startupFileHashes = new Map();
  for (const rel of BACKEND_GENERATION_FILES) {
    const abs = path.join(resolvedRoot, rel);
    const hash = hashFileContentSafe(abs);
    if (hash !== null) startupFileHashes.set(rel, hash);
  }
  const runtimeDir = path.join(resolvedRoot, 'src', 'runtime');
  const stylesDir = path.join(resolvedRoot, 'src', 'styles');
  const studioUiDir = path.join(resolvedRoot, 'sidecars', 'studio', 'ui');
  const startupRuntimeMembers = listFilesSortedSafe(runtimeDir, (r) => r.toLowerCase().endsWith('.js'));
  const startupStyleMembers = listFilesSortedSafe(stylesDir, (r) => r.toLowerCase().endsWith('.css'));
  const startupStudioUiMembers = listFilesSortedSafe(studioUiDir);
  const knownSrcParts = new Set([
    ...RUNTIME_PARTS.map((p) => String(p).replace(/\\/g, '/').toLowerCase()),
    ...STYLE_PARTS.map((p) => String(p).replace(/\\/g, '/').toLowerCase()),
  ]);

  let drifted = false;
  let driftReason = '';
  let detectedVersion = startupVersion;

  function readAnyDiskVersion() {
    for (const p of [pkgPath, pluginPath]) {
      try {
        if (!fs.existsSync(p)) continue;
        const parsed = parseJsonText(fs.readFileSync(p, 'utf8'));
        if (typeof parsed?.version === 'string' && parsed.version.trim()) return parsed.version.trim();
      } catch {}
    }
    return startupVersion;
  }

  function markDrifted(reason) {
    if (!drifted) {
      drifted = true;
      driftReason = reason;
    }
    detectedVersion = readAnyDiskVersion();
    return true;
  }

  function checkDrift({ changedFilename = '' } = {}) {
    if (drifted) return true;

    const curPkgFp = readManifestRuntimeFingerprint(pkgPath, 'package');
    if (curPkgFp !== startupPkgFingerprint) {
      return markDrifted('manifest_runtime_changed');
    }
    const curPluginFp = readManifestRuntimeFingerprint(pluginPath, 'plugin');
    if (curPluginFp !== startupPluginFingerprint) {
      return markDrifted('manifest_runtime_changed');
    }

    const normChanged = String(changedFilename || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (normChanged) {
      const lower = normChanged.toLowerCase();
      const srcRel = lower.startsWith('src/') ? lower.slice(4) : lower;
      if (/^(?:runtime\/[^/]+\.js|styles\/[^/]+\.css)$/.test(srcRel)) {
        const absPart = path.join(resolvedRoot, 'src', srcRel);
        if (!knownSrcParts.has(srcRel) || !fs.existsSync(absPart)) {
          return markDrifted('runtime_manifest_changed');
        }
      }
      const matchedBackend = BACKEND_GENERATION_FILES.find((rel) => {
        const relLower = rel.toLowerCase();
        return relLower === lower || relLower === `src/${lower}`;
      });
      if (matchedBackend) {
        const prevHash = startupFileHashes.get(matchedBackend) ?? null;
        const curHash = hashFileContentSafe(path.join(resolvedRoot, matchedBackend));
        if (curHash !== prevHash) {
          return markDrifted('backend_file_changed');
        }
      }
    }

    for (const [rel, prevHash] of startupFileHashes.entries()) {
      const curHash = hashFileContentSafe(path.join(resolvedRoot, rel));
      if (curHash !== prevHash) {
        return markDrifted('backend_file_changed');
      }
    }

    // Check newly added backend files that did not exist at startup.
    for (const rel of BACKEND_GENERATION_FILES) {
      if (startupFileHashes.has(rel)) continue;
      if (fs.existsSync(path.join(resolvedRoot, rel))) {
        return markDrifted('backend_file_changed');
      }
    }

    // Check manifest-listed part directory membership (added/removed files in runtime/styles/studio ui).
    if (startupRuntimeMembers !== null && listFilesSortedSafe(runtimeDir, (r) => r.toLowerCase().endsWith('.js')) !== startupRuntimeMembers) {
      return markDrifted('runtime_manifest_changed');
    }
    if (startupStyleMembers !== null && listFilesSortedSafe(stylesDir, (r) => r.toLowerCase().endsWith('.css')) !== startupStyleMembers) {
      return markDrifted('runtime_manifest_changed');
    }
    if (startupStudioUiMembers !== null && listFilesSortedSafe(studioUiDir) !== startupStudioUiMembers) {
      return markDrifted('runtime_manifest_changed');
    }

    return false;
  }

  function canWriteConfig(targetConfigPath = configPath) {
    if (checkDrift()) return false;
    const raw = readRawConfigObject(targetConfigPath);
    if (isFutureConfigSchema(raw)) {
      return false;
    }
    return true;
  }

  return {
    checkDrift,
    canWriteConfig,
    isDrifted: () => drifted,
    getStatus: () => ({
      drifted,
      reason: driftReason,
      startupVersion,
      detectedVersion,
    }),
  };
}

const LOOPBACK_NO_PROXY_ENTRIES = ['localhost', '127.0.0.1', '::1', '[::1]'];

// Clients differ on which spelling wins. Publish the same ordered union to both;
// a lone wildcard must stay a lone wildcard for Node's built-in env proxy agent.
function ensureLoopbackNoProxy(env = process.env) {
  const entries = new Map();
  for (const raw of [env.NO_PROXY, env.no_proxy, ...LOOPBACK_NO_PROXY_ENTRIES]) {
    for (const token of String(raw || '').split(/[,\s]+/)) {
      if (token && !entries.has(token.toLowerCase())) entries.set(token.toLowerCase(), token);
    }
  }
  const all = [env.NO_PROXY, env.no_proxy].some(value => String(value || '').trim() === '*');
  const value = all ? '*' : [...entries.values()].join(',');
  env.NO_PROXY = env.no_proxy = value;
  return env;
}

// Long-running background processes must not pin the plugin directory as their cwd
// (a locked cwd blocks in-place upgrades on Windows). Call from entrypoints only.
function prepareBackgroundProcess({ stateDir = STATE_DIR, env = process.env, chdir = process.chdir.bind(process), createDir = true, fallbackDir = os.tmpdir() } = {}) {
  ensureLoopbackNoProxy(env);
  const outsideInstall = (dir) => {
    const rel = path.relative(ROOT_DIR, dir);
    return path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep);
  };
  for (const [dir, create] of [[stateDir, createDir], [fallbackDir, false]]) {
    if (!dir) continue;
    try {
      const target = path.resolve(dir);
      if (!outsideInstall(target)) continue;
      if (create) fs.mkdirSync(target, { recursive: true });
      if (!outsideInstall(fs.realpathSync.native(target))) continue;
      chdir(target);
      return { changedDir: true };
    } catch {
      // Missing/read-only state dir or denied chdir: try the independent temp dir.
    }
  }
  return { changedDir: false };
}

function normalizePortHostKind(options) {
  const raw = typeof options === 'string' ? options : options?.hostKind;
  const kind = String(raw || 'all').trim().toLowerCase();
  return kind === 'desktop' || kind === 'ide' ? kind : 'all';
}

function resolvePortCandidates(options = {}) {
  const kind = normalizePortHostKind(options);
  let desktopCandidates;
  let ideCandidates;
  if (IS_MAC) {
    desktopCandidates = [PORT_FILE];
    ideCandidates = [
      path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity IDE', 'DevToolsActivePort'),
    ];
  } else if (IS_WIN) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    desktopCandidates = Array.from(
      new Set([PORT_FILE, path.join(localAppData, 'Antigravity', 'DevToolsActivePort')])
    );
    ideCandidates = Array.from(
      new Set([
        path.join(APP_DATA, 'Antigravity IDE', 'DevToolsActivePort'),
        path.join(localAppData, 'Antigravity IDE', 'DevToolsActivePort'),
      ])
    );
  } else {
    desktopCandidates = [PORT_FILE];
    ideCandidates = [path.join(APP_DATA, 'Antigravity IDE', 'DevToolsActivePort')];
  }
  if (kind === 'desktop') return desktopCandidates;
  if (kind === 'ide') return ideCandidates;
  return Array.from(new Set([...desktopCandidates, ...ideCandidates]));
}

function readActivePorts(options = {}) {
  if (process.env.AG_CDP_PORT) {
    const envPort = parseInt(process.env.AG_CDP_PORT, 10);
    return Number.isInteger(envPort) && envPort > 0 ? [envPort] : [];
  }
  const ports = [];
  const seen = new Set();
  for (const candidate of resolvePortCandidates(options)) {
    try {
      const text = fs.readFileSync(candidate, 'utf8');
      const port = parseInt(text.split(/\r?\n/)[0].trim(), 10);
      if (Number.isInteger(port) && port > 0 && !seen.has(port)) {
        seen.add(port);
        ports.push(port);
      }
    } catch {}
  }
  return ports;
}

function readPort(options = {}) {
  const ports = readActivePorts(options);
  return ports.length > 0 ? ports[0] : null;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SIDECAR_TITLE_RE = /^(?:(?:AGY\s+)?Claude\s+Studio|AGY\s+Claude\s+Style(?:\s+Studio)?|Antigravity\s+UI\s+(?:增强|增強|Enhanced|強化)|(?:Antigravity\s+)?Usage\s+Monitor|Swarm\s+Board)\s*$/i;

function isLoopbackHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isIdeExtensionChatTarget(t) {
  if (!t || typeof t !== 'object' || !t.webSocketDebuggerUrl) return false;
  const type = String(t.type || '').trim().toLowerCase();
  if (type !== 'iframe' && type !== 'webview' && type !== 'page') return false;
  const url = String(t.url || '').trim();
  if (!isLoopbackHttpUrl(url)) return false;
  return (
    /[?&]extension(?:View|Variant)=/i.test(url) ||
    /\/c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/i.test(url)
  );
}

function isAntigravityPageTarget(t) {
  if (!t || typeof t !== 'object' || !t.webSocketDebuggerUrl) return false;
  const type = String(t.type || '').trim().toLowerCase();
  const url = String(t.url || '').trim();
  const title = String(t.title || '').trim();
  if (!url) return false;
  if (/^(?:devtools|chrome|chrome-extension|data|about|blob|view-source|vscode-webview|plugin|agy-favicon|agy-browser):/i.test(url)) return false;
  if (/sharedProcess\.html/i.test(url)) return false;
  if (/(?:^|[/?#&=._-])wcvbrowser(?:[/?#&=._-]|$)/i.test(url) || /\bwcvbrowser\b/i.test(title)) return false;
  let pathname = url;
  try {
    pathname = new URL(url).pathname || '';
  } catch {}
  if (/\/sidecars?\//i.test(pathname)) return false;
  if (SIDECAR_TITLE_RE.test(title) && !/\/c\/[0-9a-f-]{36}(?:[/?#]|$)/i.test(pathname)) return false;
  if (type !== 'page') {
    return isIdeExtensionChatTarget(t);
  }
  if (/^https?:/i.test(url)) {
    return isLoopbackHttpUrl(url);
  }
  return /^(?:file|vscode-file):\/\//i.test(url);
}

const SWARM_SIDECAR_URL_PREFIX = 'plugin://swarm--';

function isInjectableTarget(t) {
  if (!t || typeof t !== 'object' || !t.webSocketDebuggerUrl) return false;
  const type = String(t.type || '').trim().toLowerCase();
  const url = typeof t.url === 'string' ? t.url : '';
  const lowerUrl = url.toLowerCase();
  if (lowerUrl.startsWith('devtools://') || lowerUrl.startsWith('data:')) return false;
  if (type === 'iframe' && lowerUrl.startsWith(SWARM_SIDECAR_URL_PREFIX)) return true;
  return isAntigravityPageTarget(t);
}

async function listPages(port, { redirect = 'follow' } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000),
    redirect,
  });
  const targets = await res.json();
  return targets.filter(isInjectableTarget);
}

// Limit the OS bridge to a conversation, plugins page, usage-eligible route, or IDE workbench.
function isBindingDocument(page, url, fileAction) {
  if (!isAntigravityPageTarget({ ...page, url })) return false;
  let initial, live;
  try { initial = new URL(page.url); live = new URL(url); } catch { return false; }
  if (initial.protocol !== live.protocol || initial.host !== live.host) return false;
  if (!fileAction) return true;
  if (!isLoopbackHttpUrl(url)) return /\/workbench(?:\.desktop)?(?:\.main)?\.html$/i.test(live.pathname);
  if (fileAction === 'plugin') {
    return /^\/(?:customizations(?:\/[a-z0-9_-]+)?|plugins(?:\/[a-z0-9_-]+)?)\/?$/i.test(live.pathname);
  }
  if (fileAction === 'usage') {
    return /^\/(?:$|c\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$|customizations(?:\/[a-z0-9_-]+)?\/?$|plugins(?:\/[a-z0-9_-]+)?\/?$)/i.test(live.pathname);
  }
  return /^\/c\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i.test(live.pathname);
}

// Runtime supplies the world/frame mapping; never take either ID from the binding payload.
function trackBindingSource(session, page) {
  const worlds = new Map();
  const revisions = new WeakMap();
  const invalidate = frameId => {
    for (const world of worlds.values()) if (world.auxData.frameId === frameId) {
      revisions.set(world, (revisions.get(world) || 0) + 1);
    }
  };
  session.on('Page.frameNavigated', ({ frame }) => invalidate(frame.id));
  session.on('Page.navigatedWithinDocument', ({ frameId }) => invalidate(frameId));
  session.on('Page.frameDetached', ({ frameId }) => invalidate(frameId));
  session.on('Runtime.executionContextCreated', ({ context }) => {
    worlds.delete(context.id);
    if (context.auxData?.isDefault === true && context.auxData.frameId) worlds.set(context.id, context);
  });
  session.on('Runtime.executionContextDestroyed', ({ executionContextId }) => worlds.delete(executionContextId));
  session.on('Runtime.executionContextsCleared', () => worlds.clear());
  const documentFor = async (id, fileAction = true) => {
    const world = worlds.get(id);
    if (!world || page.type !== 'page' || !isAntigravityPageTarget(page)) return null;
    const tree = await session.send('Page.getFrameTree').catch(() => null);
    const frame = tree?.frameTree?.frame;
    return !session.closed && worlds.get(id) === world && frame?.id === world.auxData.frameId &&
      !frame.parentId && isBindingDocument(page, frame.url, fileAction)
      ? frame : null;
  };
  const allowed = async (id, fileAction = true) => Boolean(await documentFor(id, fileAction));
  allowed.documentFor = documentFor;
  allowed.revision = id => revisions.get(worlds.get(id)) || 0;
  // CDP's numeric IDs can be reused after navigation. Keep outbound replies
  // pinned to the original globally unique context, or do not deliver them.
  allowed.contextToken = id => {
    const token = worlds.get(id)?.uniqueId;
    return typeof token === 'string' && token ? token : null;
  };
  return allowed;
}

// Capture identity before yielding; CDP can reuse numeric IDs and SPA routes can
// change within one world. Missing identity is not sufficient authorization.
async function captureBindingDocument(session, trustedSource, id, strict = true) {
  const token = trustedSource.contextToken?.(id);
  const revision = trustedSource.revision?.(id);
  const sameWorld = () => !session.closed && trustedSource.contextToken?.(id) === token &&
    trustedSource.revision?.(id) === revision;
  if (!token || !sameWorld()) return null;
  const frame = await trustedSource.documentFor(id, strict);
  if (!frame?.id || !frame.loaderId || !sameWorld()) return null;
  const { id: frameId, loaderId } = frame;
  const href = f => f.url + (f.urlFragment || '');
  const url = href(frame);
  const current = async () => {
    if (!sameWorld()) return false;
    const live = await trustedSource.documentFor(id, strict);
    return sameWorld() && live?.id === frameId && live.loaderId === loaderId && href(live) === url;
  };
  // A same-document route may change while the CDP command is in transit.
  const onRoute = expr => 'location.href === ' + JSON.stringify(url) + ' && ' + expr;
  const evaluate = async expr => {
    if (!await current()) return null;
    return session.send('Runtime.evaluate', {
      uniqueContextId: token, expression: onRoute(expr), returnByValue: true,
    }).catch(() => null);
  };
  return { url, current, sameWorld, evaluate };
}

async function readOriginWorkspaceUris(origin, conversationId) {
  let projectId = '';
  try {
    const raw = new URL(origin.url).searchParams.get('project') || '';
    if (/^[a-zA-Z0-9_-]{1,80}$/.test(raw)) projectId = raw;
  } catch {}
  if (!conversationId && !projectId) return [];
  const expr = `(() => {
    const cid = ${JSON.stringify(conversationId || '')};
    const pid = ${JSON.stringify(projectId)};
    const root = document.getElementById('root') || document.body?.firstElementChild;
    const fk = root && Object.keys(root).find(k => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
    if (!fk) return [];
    const seen = new Set();
    const q = [root[fk]];
    let store = null;
    for (let steps = 0; q.length && !store && steps < 4000; steps++) {
      const f = q.shift();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const p = f.memoizedProps;
      const s = p && (p.store || p.value?.store);
      if (s && typeof s.getState === 'function') { store = s; break; }
      if (f.child) q.push(f.child);
      if (f.sibling) q.push(f.sibling);
    }
    const st = store?.getState?.();
    if (!st || typeof st !== 'object') return [];
    const uris = new Set();
    const add = u => { if (typeof u === 'string' && u.length <= 4096 && /^file:\\/\\//i.test(u)) uris.add(u); };
    const addWorkspaces = entry => {
      if (!entry || typeof entry !== 'object') return;
      for (const list of [entry.workspaces, entry.trajectoryMetadata?.workspaces]) {
        if (!Array.isArray(list)) continue;
        for (const ws of list) add(ws?.workspaceFolderAbsoluteUri);
      }
    };
    if (cid) {
      for (const v of Object.values(st)) {
        if (!v || typeof v !== 'object') continue;
        if (v.trajectorySummaries?.[cid]) addWorkspaces(v.trajectorySummaries[cid]);
        if (v.summaries?.[cid]) addWorkspaces(v.summaries[cid]);
        if (v.queries && typeof v.queries === 'object') {
          for (const qv of Object.values(v.queries)) {
            if (qv?.data?.trajectorySummaries?.[cid]) addWorkspaces(qv.data.trajectorySummaries[cid]);
          }
        }
      }
      const ncw = st.newConvoWorkspace?.workspaceUrisByCascadeId?.[cid];
      if (Array.isArray(ncw)) for (const u of ncw) add(u);
      else add(ncw);
    }
    if (pid && Array.isArray(st.sidebarProjects?.projects)) {
      for (const proj of st.sidebarProjects.projects) {
        if (proj?.id === pid && Array.isArray(proj.folderUris)) {
          for (const u of proj.folderUris) add(u);
        }
      }
    }
    return Array.from(uris).slice(0, 64);
  })()`;
  const res = await origin.evaluate(expr);
  const val = res?.result?.value;
  return Array.isArray(val) ? val.filter(u => typeof u === 'string').slice(0, 64) : [];
}

// Both Node watchers use one gate. Recheck the exact initiating document after async
// workspace lookup, and return the response ONLY to its original execution context.
async function handleFileMenuBinding({ msg, session, executionContextId, trustedSource, enabled, action }) {
  const { requestId, mode } = msg || {};
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(requestId) ||
      typeof mode !== 'string' || mode.length > 20 || !enabled()) return;
  const strictMode = msg?.source === 'plugin' ? 'plugin' : true;
  const origin = await captureBindingDocument(session, trustedSource, executionContextId, strictMode);
  if (!origin || !origin.sameWorld() || !enabled()) return;
  const stillCurrent = async () => enabled() && await origin.current() && enabled();
  // A renderer payload cannot authorize an artifact directory by supplying someone else's conversation ID.
  const conversationId = /^\/c\/([a-f0-9-]{36})\/?$/i.exec(new URL(origin.url).pathname)?.[1] || '';
  const fallbackWorkspaceUris = () => readOriginWorkspaceUris(origin, conversationId);
  let result;
  try {
    const perform = action || (await import('../sidecars/studio/server/file-menu.mjs')).performFileMenuAction;
    result = await perform(msg, {
      stillCurrent,
      conversationId,
      fallbackWorkspaceUris,
      allowExternalChatActions: msg?.source === 'chat',
      config: () => readConfigReadOnly(),
    });
  } catch { result = { ok: false, reason: 'unavailable' }; }
  if (!await stillCurrent()) return;
  const reply = { requestId, mode, ok: result.ok === true };
  if (result.reason) reply.reason = result.reason;
  if (mode === 'list-tools' && reply.ok) reply.tools = result.tools;
  await origin.evaluate('window.__agClaudeStudio?.onFileLinkActionResult?.(' + JSON.stringify(reply) + ')');
}

const USAGE_CACHE_MAX_DELETED = 2000;
const USAGE_CACHE_MAX_TOTAL = 10000;
const USAGE_CACHE_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const usageCacheWriteChains = new Map();

function isSafeCacheKey(key, maxLen = 128) {
  return typeof key === 'string' && key.length > 0 && key.length <= maxLen && !USAGE_CACHE_FORBIDDEN_KEYS.has(key);
}

function nonNegNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeUsageDays(rawDays) {
  const days = Object.create(null);
  if (!rawDays || typeof rawDays !== 'object' || Array.isArray(rawDays)) return days;
  let dayCount = 0;
  for (const [dk, dayRaw] of Object.entries(rawDays)) {
    if (dayCount >= 2000) break;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dk) || !dayRaw || typeof dayRaw !== 'object' || Array.isArray(dayRaw)) continue;
    const hours = new Array(24).fill(0);
    if (Array.isArray(dayRaw.hours)) {
      for (let h = 0; h < 24; h += 1) hours[h] = Math.floor(nonNegNum(dayRaw.hours[h]));
    }
    const models = Object.create(null);
    if (dayRaw.models && typeof dayRaw.models === 'object' && !Array.isArray(dayRaw.models)) {
      let modelCount = 0;
      for (const [mId, mRaw] of Object.entries(dayRaw.models)) {
        if (modelCount >= 100) break;
        if (!isSafeCacheKey(mId, 160) || !mRaw || typeof mRaw !== 'object' || Array.isArray(mRaw)) continue;
        models[mId] = {
          input: nonNegNum(mRaw.input),
          output: nonNegNum(mRaw.output),
          cacheRead: nonNegNum(mRaw.cacheRead),
          cacheWrite: nonNegNum(mRaw.cacheWrite),
          total: nonNegNum(mRaw.total),
          calls: Math.floor(nonNegNum(mRaw.calls)),
        };
        modelCount += 1;
      }
    }
    days[dk] = {
      calls: Math.floor(nonNegNum(dayRaw.calls)),
      input: nonNegNum(dayRaw.input),
      output: nonNegNum(dayRaw.output),
      cacheRead: nonNegNum(dayRaw.cacheRead),
      cacheWrite: nonNegNum(dayRaw.cacheWrite),
      total: nonNegNum(dayRaw.total),
      hours,
      models,
    };
    dayCount += 1;
  }
  return days;
}

function sanitizeUsageCacheRecord(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!raw.days || typeof raw.days !== 'object' || Array.isArray(raw.days)) return null;
  const days = sanitizeUsageDays(raw.days);
  const cascadeId = typeof raw.cascadeId === 'string' && raw.cascadeId.length <= 128 ? raw.cascadeId : fallbackId;
  const out = {
    cascadeId,
    stepCount: Math.floor(nonNegNum(raw.stepCount)),
    summaryStepCount: Math.floor(nonNegNum(raw.summaryStepCount)),
    lastModifiedSec: Math.floor(nonNegNum(raw.lastModifiedSec)),
    subagent: Boolean(raw.subagent),
    calls: Math.floor(nonNegNum(raw.calls)),
    days,
  };
  if (typeof raw.homeVersion === 'string' && raw.homeVersion.length <= 200) out.homeVersion = raw.homeVersion;
  if (raw.deleted === true) out.deleted = true;
  if (raw.orphanLocal === true) out.orphanLocal = true;
  if (raw.cloud === true) out.cloud = true;
  if (isCloudUsageRecord(out)) {
    out.cloud = true;
    delete out.deleted;
    if (typeof out.homeVersion === 'string' && out.homeVersion.endsWith('|false')) {
      out.homeVersion = out.homeVersion.slice(0, -6) + '|true';
    }
  }
  const forkParentRaw = typeof raw.forkParentId === 'string' ? raw.forkParentId.trim() : '';
  if (forkParentRaw && isSafeCacheKey(forkParentRaw, 128) && forkParentRaw !== cascadeId) {
    out.forkParentId = forkParentRaw;
  }
  if (out.forkParentId && raw.ownDays && typeof raw.ownDays === 'object' && !Array.isArray(raw.ownDays)) {
    out.ownDays = sanitizeUsageDays(raw.ownDays);
    out.ownCalls = Math.floor(nonNegNum(raw.ownCalls));
  }
  return out;
}

function readUsageCacheEnvelopeStrict(filePath = USAGE_CACHE_FILE) {
  const conversations = Object.create(null);
  const tombstones = Object.create(null);
  let rawText;
  try {
    rawText = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { conversations, tombstones };
    throw err;
  }
  const parsed = parseJsonText(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('invalid_usage_cache_payload');
  }
  const source = parsed.conversations && typeof parsed.conversations === 'object' && !Array.isArray(parsed.conversations)
    ? parsed.conversations
    : parsed;
  for (const [id, raw] of Object.entries(source)) {
    if (!isSafeCacheKey(id)) continue;
    const clean = sanitizeUsageCacheRecord(raw, id);
    if (clean) conversations[id] = clean;
  }
  if (parsed.tombstones && typeof parsed.tombstones === 'object' && !Array.isArray(parsed.tombstones)) {
    for (const [id, ts] of Object.entries(parsed.tombstones)) {
      if (!isSafeCacheKey(id)) continue;
      const n = Math.floor(nonNegNum(ts));
      if (n > 0) tombstones[id] = n;
    }
  }
  return { conversations, tombstones };
}

function readUsageCache(filePath = USAGE_CACHE_FILE) {
  try {
    return readUsageCacheEnvelopeStrict(filePath).conversations;
  } catch {
    return Object.create(null);
  }
}

function writeFileStrictAtomicSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (err?.code !== 'EPERM' && err?.code !== 'EBUSY') break;
      }
    }
    throw lastErr || new Error('atomic_rename_failed');
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function isIncomingUsageFresh(existing, incoming) {
  return usageCore.isUsageRecordFresher(existing, incoming, { allowEqual: true });
}

function isCloudUsageRecord(rec) {
  return usageCore.isCloudUsageRecord(rec);
}

function mergeAndSaveUsageCacheSync(patch, filePath = USAGE_CACHE_FILE) {
  const { conversations: merged, tombstones } = readUsageCacheEnvelopeStrict(filePath);
  const removedSet = new Set();
  if (Array.isArray(patch?.removed)) {
    for (const rawEntry of patch.removed) {
      const isObj = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry);
      const id = isObj ? rawEntry.id : rawEntry;
      if (!isSafeCacheKey(id)) continue;
      const obsMod = isObj && Number.isFinite(Number(rawEntry.lastModifiedSec)) ? Number(rawEntry.lastModifiedSec) : NaN;
      const obsCalls = isObj && Number.isFinite(Number(rawEntry.calls)) ? Number(rawEntry.calls) : NaN;
      // Only remove pruned deleted or zero-call records whose disk revision is not newer than observed.
      if (!Object.hasOwn(merged, id)) {
        removedSet.add(id);
        continue;
      }
      const existing = merged[id];
      if (isCloudUsageRecord(existing)) continue;
      if (existing.deleted !== true && Number(existing.calls || 0) > 0) continue;
      const exMod = Number(existing.lastModifiedSec || 0);
      const exCalls = Number(existing.calls || 0);
      if (!Number.isFinite(obsMod) && exMod > 0) continue;
      if (Number.isFinite(obsMod) && (exMod > obsMod || (exMod === obsMod && Number.isFinite(obsCalls) && exCalls > obsCalls))) continue;
      tombstones[id] = Math.max(Number(tombstones[id] || 0), exMod, 1);
      removedSet.add(id);
      delete merged[id];
    }
  }
  const upsertSet = new Set();
  if (patch?.upsert && typeof patch.upsert === 'object' && !Array.isArray(patch.upsert)) {
    for (const [id, raw] of Object.entries(patch.upsert)) {
      if (!isSafeCacheKey(id) || removedSet.has(id)) continue;
      const clean = sanitizeUsageCacheRecord(raw, id);
      if (!clean) continue;
      // Reject stale upserts that would resurrect a pruned/removed record.
      if (!Object.hasOwn(merged, id) && Object.hasOwn(tombstones, id) && Number(clean.lastModifiedSec || 0) <= Number(tombstones[id] || 0)) {
        continue;
      }
      const existing = Object.hasOwn(merged, id) ? merged[id] : null;
      if (existing && !isIncomingUsageFresh(existing, clean)) {
        if (isCloudUsageRecord(clean) && (!existing.cloud || existing.deleted)) {
          const promoted = { ...existing, cloud: true };
          delete promoted.deleted;
          if (typeof promoted.homeVersion === 'string' && promoted.homeVersion.endsWith('|false')) {
            promoted.homeVersion = promoted.homeVersion.slice(0, -6) + '|true';
          }
          merged[id] = promoted;
        }
        continue;
      }
      if (isCloudUsageRecord(existing) || isCloudUsageRecord(clean)) {
        clean.cloud = true;
        delete clean.deleted;
        if (typeof clean.homeVersion === 'string' && clean.homeVersion.endsWith('|false')) {
          clean.homeVersion = clean.homeVersion.slice(0, -6) + '|true';
        }
      }
      delete tombstones[id];
      merged[id] = clean;
      upsertSet.add(id);
    }
  }
  if (patch?.deletedFlags && typeof patch.deletedFlags === 'object' && !Array.isArray(patch.deletedFlags)) {
    for (const [id, rawFlag] of Object.entries(patch.deletedFlags)) {
      if (!isSafeCacheKey(id) || removedSet.has(id) || upsertSet.has(id)) continue;
      if (!Object.hasOwn(merged, id)) continue;
      const isObj = rawFlag && typeof rawFlag === 'object' && !Array.isArray(rawFlag);
      const flag = isObj ? rawFlag.deleted : rawFlag;
      if (typeof flag !== 'boolean') continue;
      if (flag === true) {
        if (isCloudUsageRecord(merged[id])) continue;
        // Require observed revision so a stale or unversioned window cannot mark an active record deleted and trigger tombstone pruning.
        const obsMod = isObj && Number.isFinite(Number(rawFlag.lastModifiedSec)) ? Number(rawFlag.lastModifiedSec) : NaN;
        const obsCalls = isObj && Number.isFinite(Number(rawFlag.calls)) ? Number(rawFlag.calls) : NaN;
        if (!Number.isFinite(obsMod)) continue;
        const exMod = Number(merged[id].lastModifiedSec || 0);
        const exCalls = Number(merged[id].calls || 0);
        if (exMod > obsMod || (exMod === obsMod && Number.isFinite(obsCalls) && exCalls > obsCalls)) continue;
      }
      const next = { ...merged[id] };
      if (isCloudUsageRecord(next)) {
        next.cloud = true;
        delete next.deleted;
      } else if (flag === true) {
        next.deleted = true;
      } else {
        delete next.deleted;
      }
      merged[id] = next;
    }
  }
  const deleted = [];
  for (const [id, rec] of Object.entries(merged)) {
    if (rec.deleted && !isCloudUsageRecord(rec)) deleted.push([id, Number(rec.lastModifiedSec || 0)]);
  }
  if (deleted.length > USAGE_CACHE_MAX_DELETED) {
    deleted.sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < deleted.length - USAGE_CACHE_MAX_DELETED; i += 1) {
      const [id, mod] = deleted[i];
      tombstones[id] = Math.max(Number(tombstones[id] || 0), mod, 1);
      delete merged[id];
    }
  }
  const allEntries = Object.entries(merged);
  if (allEntries.length > USAGE_CACHE_MAX_TOTAL) {
    allEntries.sort((a, b) => {
      const delDiff = (b[1].deleted && !isCloudUsageRecord(b[1]) ? 1 : 0) - (a[1].deleted && !isCloudUsageRecord(a[1]) ? 1 : 0);
      if (delDiff !== 0) return delDiff;
      return Number(a[1].lastModifiedSec || 0) - Number(b[1].lastModifiedSec || 0);
    });
    for (let i = 0; i < allEntries.length - USAGE_CACHE_MAX_TOTAL; i += 1) {
      const [id, rec] = allEntries[i];
      tombstones[id] = Math.max(Number(tombstones[id] || 0), Number(rec.lastModifiedSec || 0), 1);
      delete merged[id];
    }
  }
  const tombEntries = Object.entries(tombstones);
  if (tombEntries.length > USAGE_CACHE_MAX_DELETED) {
    tombEntries.sort((a, b) => Number(a[1] || 0) - Number(b[1] || 0));
    for (let i = 0; i < tombEntries.length - USAGE_CACHE_MAX_DELETED; i += 1) {
      delete tombstones[tombEntries[i][0]];
    }
  }
  const payload = JSON.stringify({
    schemaVersion: 1,
    updatedAt: Date.now(),
    conversations: merged,
    tombstones,
  });
  writeFileStrictAtomicSync(filePath, payload);
  return { ok: true, count: Object.keys(merged).length };
}

function mergeAndSaveUsageCache(patch, filePath = USAGE_CACHE_FILE) {
  const key = path.resolve(filePath);
  const prev = usageCacheWriteChains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => mergeAndSaveUsageCacheSync(patch, filePath));
  usageCacheWriteChains.set(key, next);
  const cleanup = () => {
    if (usageCacheWriteChains.get(key) === next) usageCacheWriteChains.delete(key);
  };
  next.then(cleanup, cleanup);
  return next;
}

function resolveHostConversationsDir({ env = process.env, homeDir = os.homedir() } = {}) {
  const appData = expandedPath(env?.ANTIGRAVITY_APP_DATA_DIR);
  if (appData) return path.join(path.resolve(appData), 'conversations');
  return path.join(homeDir, '.gemini', 'antigravity', 'conversations');
}

// Read-only directory metadata scan: ONLY inspects filenames (UUID) and fs.stat mtime/size.
// NEVER opens or reads any SQLite .db or .pb conversation file contents.
function listLocalConversationFilesWithStatus(conversationsDir = resolveHostConversationsDir()) {
  const byId = new Map();
  let hadStatError = false;
  try {
    if (!conversationsDir) return { ok: true, complete: true, files: [] };
    let entries;
    try {
      entries = fs.readdirSync(conversationsDir, { withFileTypes: true });
    } catch (err) {
      if (err?.code === 'ENOENT') return { ok: true, complete: true, files: [] };
      return { ok: false, complete: false, files: [] };
    }
    for (const ent of entries) {
      if (!ent || ent.isDirectory() || ent.isSymbolicLink()) continue;
      const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(db|pb)$/i.exec(ent.name);
      if (!m) continue;
      const id = m[1].toLowerCase();
      const ext = m[2].toLowerCase();
      let st;
      try {
        st = fs.statSync(path.join(conversationsDir, ent.name));
      } catch {
        hadStatError = true;
        continue;
      }
      if (!st.isFile()) continue;
      const mtimeSec = Math.floor(Number(st.mtimeMs || 0) / 1000);
      const size = Math.floor(Number(st.size || 0));
      const existing = byId.get(id);
      if (!existing || (ext === 'db' && existing.ext !== 'db') || mtimeSec > existing.mtimeSec) {
        byId.set(id, { id, mtimeSec, size, ext });
      }
    }
  } catch {
    return { ok: false, complete: false, files: [] };
  }
  const truncated = byId.size > 5000;
  const files = Array.from(byId.values())
    .sort((a, b) => b.mtimeSec - a.mtimeSec)
    .slice(0, 5000)
    .map(({ id, mtimeSec, size }) => ({ id, mtimeSec, size }));
  return { ok: true, complete: !hadStatError && !truncated, files };
}

function listLocalConversationFiles(conversationsDir = resolveHostConversationsDir()) {
  return listLocalConversationFilesWithStatus(conversationsDir).files;
}

async function handleUsageCacheBinding({
  msg, session, executionContextId, trustedSource, enabled,
  config = () => readConfig(),
  usageCacheFile = USAGE_CACHE_FILE,
  conversationsDir = resolveHostConversationsDir(),
}) {
  const action = msg?.action;
  const requestId = msg?.requestId;
  const homeEnabled = () => Boolean(enabled() && config()?.homeLayout === 'studio');
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(requestId) || !homeEnabled()) return;
  const origin = await captureBindingDocument(session, trustedSource, executionContextId, 'usage');
  if (!origin || !origin.sameWorld() || !homeEnabled()) return;
  let reply;
  try {
    if (action === 'usageCacheLoad') {
      const { conversations: records, tombstones } = readUsageCacheEnvelopeStrict(usageCacheFile);
      reply = { requestId, action: 'load', ok: true, records, tombstones };
    } else if (action === 'usageCacheSave') {
      const res = await mergeAndSaveUsageCache({
        upsert: msg.upsert,
        deletedFlags: msg.deletedFlags,
        removed: msg.removed,
      }, usageCacheFile);
      reply = { requestId, action: 'save', ok: Boolean(res?.ok), count: Number(res?.count || 0) };
    } else if (action === 'listLocalConversations') {
      const listed = listLocalConversationFilesWithStatus(conversationsDir);
      reply = { requestId, action: 'listLocal', ok: listed.ok, complete: listed.complete, files: listed.files };
    } else {
      return;
    }
  } catch {
    reply = { requestId, action, ok: false };
  }
  if (!origin.sameWorld() || !homeEnabled()) return;
  await origin.evaluate('window.__agClaudeStudio?.onUsageCacheResult?.(' + JSON.stringify(reply) + ')').catch(() => {});
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.onClose = null;
    this.listeners = new Map();
    ws.addEventListener('message', (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.method) {
        for (const cb of this.listeners.get(msg.method) || []) cb(msg.params);
        return;
      }
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    });
    const handleClosed = () => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
      if (this.onClose) this.onClose();
    };
    ws.addEventListener('close', handleClosed);
    ws.addEventListener('error', handleClosed);
  }

  static connect(wsUrl, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('CDP connect timeout'));
      }, timeoutMs);
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve(new CdpSession(ws));
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('CDP connect failed'));
        },
        { once: true }
      );
    });
  }

  send(method, params = {}, timeoutMs = 5000) {
    if (this.closed) return Promise.reject(new Error('CDP connection closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, callback) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(callback);
  }

  async evaluate(expression, awaitPromise = false) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  }

  close() {
    if (!this.closed) this.ws.close();
  }
}

const STYLE_PARTS = [
  'style.css',
  'styles/shell-and-home.css',
  'styles/composer.css',
  'styles/mascot-and-conversation.css',
  'styles/left-sidebar.css',
  'styles/settings.css',
  'styles/token-hud.css',
  'styles/effort-and-caret.css',
  'styles/periodic-selector.css',
  'styles/glass.css',
  'styles/chat-tools.css',
  'styles/dock.css',
  'styles/thought-translation.css',
  'styles/quota.css',
  'styles/stream-steps-and-fork.css',
];

function readCss() {
  return STYLE_PARTS.map((file) => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('');
}

const RUNTIME_PARTS = [
  'i18n-locales.js',
  'i18n-core.js',
  'sidecar-core.js',
  'usage-core.js',
  'ripple-core.js',
  'mascot-core.js',
  'crab-assets.js',
  'gemini-mascot-assets.js',
  'corner-dots-core.js',
  'effort-core.js',
  'periodic-core.js',
  'quota-retry-core.js',
  'stream-steps-core.js',
  'fork-core.js',
  'runtime/theme.js',
  'runtime/host-and-home.js',
  'runtime/composer-hud.js',
  'runtime/context-inspector.js',
  'runtime/mascot-and-badges.js',
  'runtime/effort.js',
  'runtime/periodic-selector.js',
  'runtime/caret-and-footer.js',
  'runtime/dock.js',
  'runtime/left-sidebar.js',
  'runtime/composer-layout.js',
  'runtime/page-translation.js',
  'runtime/thought-translation.js',
  'runtime/quota-retry.js',
  'runtime/stream-steps.js',
  'runtime/chat-actions.js',
  'runtime/script-output.js',
  'ui-runtime.js',
];

const RENDERER_DELTA_VERSION = 1;
const CONFIG_SCRIPT_BUDGET_BYTES = 3072;
const RENDERER_DEFAULTS_MARKER = '/*__AG_CS_RENDERER_DEFAULTS__*/ null';
const HOST_ONLY_CONFIG_KEYS = new Set([
  'configSchemaVersion',
  'autoRelaunchWithCdp',
  'exitOnHostClose',
  'receivePrerelease',
]);

function buildRendererDefaults(defaultsObj = DEFAULT_CONFIG, hostOnlyKeys = HOST_ONLY_CONFIG_KEYS) {
  const excluded = hostOnlyKeys instanceof Set ? hostOnlyKeys : new Set(hostOnlyKeys || []);
  return Object.freeze(
    Object.fromEntries(
      Object.entries(defaultsObj)
        .filter(([key]) => !excluded.has(key))
        .map(([key, value]) => [key, Array.isArray(value) ? Object.freeze([...value]) : value])
    )
  );
}

const RENDERER_DEFAULTS = buildRendererDefaults(DEFAULT_CONFIG, HOST_ONLY_CONFIG_KEYS);

function assembleRuntimeBundle(partsOrSources, rendererDefaults = RENDERER_DEFAULTS) {
  const marker = RENDERER_DEFAULTS_MARKER;
  const entries = Array.isArray(partsOrSources) ? partsOrSources : Object.entries(partsOrSources);
  return entries
    .map(([file, source]) => {
      if (file !== 'ui-runtime.js') return source;
      const first = source.indexOf(marker);
      if (first < 0 || source.indexOf(marker, first + marker.length) !== -1) {
        throw new Error('Invalid renderer defaults marker in ui-runtime.js');
      }
      return source.replace(marker, () => JSON.stringify(rendererDefaults));
    })
    .join('\n');
}

function readRuntimeBundle(rendererDefaults = RENDERER_DEFAULTS) {
  const entries = RUNTIME_PARTS.map((f) => [f, fs.readFileSync(path.join(__dirname, f), 'utf8')]);
  return assembleRuntimeBundle(entries, rendererDefaults);
}

function computeHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

const PLUGIN_ICON_MIMES = Object.freeze({
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
});

function readPluginLogoDataUri(pluginName, { pluginRoots } = {}) {
  const safeName = typeof pluginName === 'string' ? pluginName.trim() : '';
  if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName) || safeName === '.' || safeName === '..') {
    return '';
  }
  const roots = Array.isArray(pluginRoots) && pluginRoots.length
    ? pluginRoots
    : [
        path.join(os.homedir(), '.gemini', 'config', 'plugins'),
        path.join(os.homedir(), '.gemini', 'antigravity', 'builtin', 'plugins'),
      ];
  for (const rootDir of roots) {
    if (!rootDir) continue;
    const pluginDir = path.join(rootDir, safeName);
    let realPluginDir = '';
    try {
      const st = fs.statSync(pluginDir);
      if (!st.isDirectory()) continue;
      realPluginDir = fs.realpathSync(pluginDir);
    } catch {
      continue;
    }
    let logoRel = 'assets/logo.svg';
    try {
      const manifestPath = path.join(realPluginDir, 'plugin.json');
      if (fs.existsSync(manifestPath)) {
        const parsed = parseJsonText(fs.readFileSync(manifestPath, 'utf8'));
        if (typeof parsed?.logo === 'string' && parsed.logo.trim()) {
          logoRel = parsed.logo.trim();
        }
      }
    } catch {}
    if (/^https?:\/\//i.test(logoRel)) {
      return logoRel;
    }
    if (/^data:image\//i.test(logoRel) && logoRel.length <= 96 * 1024) {
      return logoRel;
    }
    try {
      const candidate = path.resolve(realPluginDir, logoRel);
      const realFile = fs.realpathSync(candidate);
      const relCheck = path.relative(realPluginDir, realFile);
      if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue;
      const ext = path.extname(realFile).toLowerCase();
      const mime = PLUGIN_ICON_MIMES[ext];
      if (!mime) continue;
      const fst = fs.statSync(realFile);
      if (!fst.isFile() || fst.size <= 0 || fst.size > 64 * 1024) continue;
      if (ext === '.svg') {
        const svgText = fs.readFileSync(realFile, 'utf8');
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
      }
      const buf = fs.readFileSync(realFile);
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {}
  }
  return '';
}

function readPinnedPluginIcons(pinnedSidecarIds, opts = {}) {
  const list = sanitizePinnedToolbarPlugins(pinnedSidecarIds);
  const out = {};
  for (const sidecarId of list) {
    const slash = sidecarId.indexOf('/');
    const pluginName = slash > 0 ? sidecarId.slice(0, slash) : sidecarId;
    const uri = readPluginLogoDataUri(pluginName, opts);
    if (uri) out[sidecarId] = uri;
  }
  return out;
}

const FRAME_EARLY_SKIP_GUARD_JS = `const _agSkip=(()=>{const g=globalThis,l=g.location,p=l?.protocol;if(!p)return;if(/^(about|blob|data|chrome(-extension)?|devtools|vscode-webview|agy-favicon):$/i.test(p))return 1;let u,f=0,r=l.href||'';if(r)try{u=new URL(r)}catch{}const n=l.pathname||u?.pathname||'',s=l.hostname||u?.hostname||'';try{const w=g.window;f=!!w?.top&&w.top!=w}catch{f=1}if(/^plugin:$/i.test(p))return!/^swarm--/i.test(l.hostname||l.host||s)&&!/^plugin:\\/\\/swarm--/i.test(r);if(/^(vscode-)?file:$/i.test(p))return f||/\\.pdf$/i.test(n);return/^https?:$/i.test(p)&&f&&(!/^(127\\.0\\.0\\.1|localhost|::1|\\[::1\\])$/i.test(s)||!(/(^\\?|&)extension(View|Variant)(=|&|$)/i.test(u?.search||l.search||'')||/\\/c\\/[\\da-f]{8}(-[\\da-f]{4}){3}-[\\da-f]{12}(\\/|$)/i.test(n)))})();`;

// Only renderer switches and precomputed display overrides may cross the CDP boundary.
// In particular, never serialize credentials, endpoints, or prompts from ai-translate.json.
const RENDERER_OVERRIDE_FIELDS = new Set(['i18nOptOutSelectors', 'periodicOverride', 'pinnedPluginIcons', 'i18nPackOverride', 'i18nPackHash']);

function sameRendererConfigValue(a, b) {
  if (Object.is(a, b)) return true;
  return (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    isDeepStrictEqual(a, b)
  );
}

function buildRendererConfigDelta(config, expectedHash, runtime = {}, rendererDefaults = RENDERER_DEFAULTS) {
  const src = config && typeof config === 'object' ? config : {};
  const rt = runtime && typeof runtime === 'object' ? runtime : {};
  const payload = {
    _d: RENDERER_DELTA_VERSION,
    codeHash: expectedHash,
  };

  const hasRawPins = Object.hasOwn(src, 'pinnedToolbarPlugins') && src.pinnedToolbarPlugins !== undefined;
  const normalizedPins = sanitizePinnedToolbarPlugins(
    hasRawPins ? src.pinnedToolbarPlugins : rendererDefaults.pinnedToolbarPlugins
  );

  for (const [key, defaultValue] of Object.entries(rendererDefaults)) {
    if (key === 'compactCustomText') continue;
    const value =
      key === 'pinnedToolbarPlugins'
        ? normalizedPins
        : Object.hasOwn(src, key) && src[key] !== undefined
        ? src[key]
        : defaultValue;
    if (!sameRendererConfigValue(value, defaultValue)) {
      payload[key] = Array.isArray(value) ? [...value] : value;
    }
  }

  if (
    src.compactPreset === 'custom' &&
    typeof src.compactCustomText === 'string' &&
    src.compactCustomText !== ''
  ) {
    payload.compactCustomText = src.compactCustomText;
  }

  payload.i18nOptOutSelectors = Array.isArray(rt.extraOptOut) ? [...rt.extraOptOut] : [];
  payload.periodicOverride = rt.periodicOverride || null;

  if (normalizedPins.length === 0) {
    payload.pinnedPluginIcons = {};
  }

  payload.i18nPackOverride = rt.cloudPack?.pack || null;
  payload.i18nPackHash = rt.cloudPack?.pack ? rt.cloudPack.hash || '' : '';

  return payload;
}

function encodeConfigScriptPayload(payload, budgetBytes = CONFIG_SCRIPT_BUDGET_BYTES) {
  const encode = (details = '') =>
    `(()=>{${FRAME_EARLY_SKIP_GUARD_JS}if(_agSkip)return null;const c=${JSON.stringify(payload)},h=c.codeHash,a=window.__agClaudeStudio;globalThis.__agCsOverrideConfig=c;if(h&&a?.codeHash===h&&a.refreshDelta?.(c))return {status: 'refreshed'${details}}})()`;
  const fits = (script) => Buffer.byteLength(script, 'utf8') < budgetBytes;
  const detailed = encode(`,version:${JSON.stringify(PLUGIN_VERSION)},state:a.getState?.()||null`);
  if (fits(detailed)) return detailed;
  const minimal = encode();
  // Signal the watchers to rebuild the full bootstrap instead of truncating user data.
  return fits(minimal) ? minimal : '';
}

function rendererConfig(customConfig) {
  return Object.fromEntries(Object.entries(customConfig || readConfig()).filter(
    ([key]) =>
      (Object.hasOwn(DEFAULT_CONFIG, key) && !HOST_ONLY_CONFIG_KEYS.has(key)) ||
      RENDERER_OVERRIDE_FIELDS.has(key)
  ));
}

function buildInjectExpression(customConfig) {
  const config = rendererConfig(customConfig);
  const css = readCss();
  const bundle = readRuntimeBundle();
  const codeHash = computeHash(bundle);
  return `(() => {
    ${FRAME_EARLY_SKIP_GUARD_JS}
    if (_agSkip) {
      return { version: ${JSON.stringify(PLUGIN_VERSION)}, status: 'skipped-non-host', state: null };
    }
    const css = ${JSON.stringify(css)};
    for (const cancel of globalThis.__agCsPendingReady || []) cancel();
    const listenUntilReady = (event, fn, opts) => {
      const pending = globalThis.__agCsPendingReady ||= new Set();
      const remove = () => { document.removeEventListener(event, fn); pending.delete(remove); };
      pending.add(remove);
      document.addEventListener(event, fn, opts);
      return remove;
    };
    const deferUntilNextTask = (fn) => {
      const pending = globalThis.__agCsPendingReady ||= new Set();
      let cancelled = false;
      let timerId = null;
      const cancel = () => {
        cancelled = true;
        if (timerId !== null && typeof clearTimeout === 'function') clearTimeout(timerId);
        timerId = null;
        pending.delete(cancel);
      };
      pending.add(cancel);
      if (typeof setTimeout === 'function') {
        timerId = setTimeout(() => {
          timerId = null;
          pending.delete(cancel);
          if (!cancelled) fn();
        }, 0);
      } else {
        pending.delete(cancel);
        fn();
      }
      return cancel;
    };
    const applyStyle = () => {
      const targetParent = document.head || document.documentElement;
      if (!targetParent) return;
      const legacyStyle = document.getElementById(${JSON.stringify(LEGACY_STYLE_ID)});
      if (legacyStyle) legacyStyle.remove();
      let style = document.getElementById(${JSON.stringify(STYLE_ID)});
      if (!style) {
        style = document.createElement('style');
        style.id = ${JSON.stringify(STYLE_ID)};
      }
      if (style.textContent !== css) style.textContent = css;
      if (style.parentNode !== targetParent || targetParent.lastElementChild !== style) {
        targetParent.appendChild(style);
      }
    };

    const isHostDocument = () => {
      const proto = typeof location !== 'undefined' && location?.protocol ? String(location.protocol).toLowerCase() : '';
      if (!proto || (proto !== 'http:' && proto !== 'https:')) return true;
      if (typeof window !== 'undefined' && (window.electronNative || window.nativeStorage || window.__APP_CONFIG__)) {
        return true;
      }
      const href = typeof location !== 'undefined' && location?.href ? String(location.href) : '';
      let parsed = null;
      if (href) {
        try { parsed = new URL(href); } catch {}
      }
      const pathname = String((typeof location !== 'undefined' && location?.pathname) || (parsed ? parsed.pathname : '') || '');
      const hasExtParam = (() => {
        try {
          if (parsed && (parsed.searchParams.has('extensionView') || parsed.searchParams.has('extensionVariant'))) return true;
        } catch {}
        const rawSearch = String((typeof location !== 'undefined' && location?.search) || '');
        return /(?:^\\?|&)extension(?:View|Variant)=/i.test(rawSearch);
      })();
      if (
        hasExtParam ||
        new RegExp('/c/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:/|$)', 'i').test(pathname)
      ) {
        return true;
      }
      if (typeof document === 'undefined') return false;
      if (document.title === 'Jetski Web') return true;
      if (
        typeof document.querySelector === 'function' &&
        document.querySelector(
          'link[href="/jetbox.css"], link[href*="jetbox.css"], script[src="/prism_bundle.js"], script[src*="prism_bundle.js"], [data-testid="conversation-view"], [data-testid="agent-input-box"], [data-testid="home-greeting"], [data-testid="new-conversation-button"], [data-testid="sidebar-split"], .agy-home, body.theme-standalone, body[data-agy-theme]'
        )
      ) {
        return true;
      }
      return false;
    };

    let status = 'ok';
    let mounted = false;
    let hostDeferred = false;
    const mount = () => {
      if (mounted || !document.documentElement) return;
      if (!isHostDocument()) {
        if (document.readyState === 'loading') {
          status = 'deferred';
          if (!hostDeferred) {
            hostDeferred = true;
            listenUntilReady('DOMContentLoaded', mount, { once: true });
          }
          return;
        }
        status = 'skipped-non-host';
        return;
      }
      mounted = true;
      status = 'ok';
      try {
        const isSidecar = typeof location !== 'undefined' && location.protocol === 'plugin:';
        if (!isSidecar) {
          if (document.head) applyStyle();
          else listenUntilReady('DOMContentLoaded', applyStyle, { once: true });
        }
        ${bundle}
        if (typeof globalThis.__agCsUiMain === 'function') {
          const baseCfg = ${JSON.stringify(
            (() => {
              const extraOptOut = resolveExtraI18nOptOutSelectors(config);
              const periodicOverride = readPeriodicOverride();
              const cloudPack = readCloudLocalePackOverride(config.language);
              const pinnedPluginIcons = readPinnedPluginIcons(config.pinnedToolbarPlugins);
              const out = { ...config, binding: SETTING_BINDING, codeHash };
              out.i18nOptOutSelectors = extraOptOut.length ? extraOptOut : config.i18nOptOutSelectors || [];
              out.periodicOverride = periodicOverride || config.periodicOverride || null;
              out.pinnedPluginIcons = Object.keys(pinnedPluginIcons).length ? pinnedPluginIcons : config.pinnedPluginIcons || {};
              out.i18nPackOverride = config.i18nPackOverride || null;
              out.i18nPackHash = config.i18nPackHash || '';
              if (cloudPack && cloudPack.pack) {
                out.i18nPackOverride = cloudPack.pack;
                out.i18nPackHash = cloudPack.hash || '';
              }
              return out;
            })()
          )};
          globalThis.__agCsUiMain(baseCfg, globalThis.__agCsOverrideConfig);
        }
      } catch (e) {
        status = 'error: ' + (e && e.message ? e.message : String(e));
        if (typeof console !== 'undefined' && console.error) {
          console.error('[agy-claude-studio] init error:', e);
        }
      }
    };

    const waitForConfig = typeof __agCsWaitForConfig !== 'undefined' && Boolean(__agCsWaitForConfig);
    if (document.documentElement) {
      if (waitForConfig) {
        status = 'deferred';
        deferUntilNextTask(mount);
      } else {
        mount();
      }
    } else {
      status = 'deferred';
      let cancelReadyState = null;
      let cancelDomLoaded = null;
      const onReady = () => {
        if (document.documentElement) {
          cancelReadyState?.();
          cancelDomLoaded?.();
          mount();
        }
      };
      cancelReadyState = listenUntilReady('readystatechange', onReady);
      cancelDomLoaded = listenUntilReady('DOMContentLoaded', onReady);
    }
    const st = window.__agClaudeStudio && window.__agClaudeStudio.getState ? window.__agClaudeStudio.getState() : null;
    return {
      version: ${JSON.stringify(PLUGIN_VERSION)},
      status,
      state: st,
    };
  })()`;
}

function buildConfigScriptExpression(customConfig, expectedCodeHash, runtimeOverride = null) {
  const config = rendererConfig(customConfig);
  const expectedHash = expectedCodeHash || computeHash(readRuntimeBundle());
  const runtime = runtimeOverride || {
    extraOptOut: resolveExtraI18nOptOutSelectors(config),
    periodicOverride: readPeriodicOverride(),
    cloudPack: readCloudLocalePackOverride(config.language),
  };
  const payload = buildRendererConfigDelta(config, expectedHash, runtime);
  return encodeConfigScriptPayload(payload);
}

function buildRefreshExpression(customConfig, expectedCodeHash) {
  return buildConfigScriptExpression(customConfig, expectedCodeHash);
}

const REMOVE_EXPRESSION = `(() => {
  for (const cancel of globalThis.__agCsPendingReady || []) { try { cancel(); } catch {} }
  delete globalThis.__agCsPendingReady;
  if (Array.isArray(globalThis.__agCsCleanups)) {
    while (globalThis.__agCsCleanups?.length) {
      const fn = globalThis.__agCsCleanups.pop();
      try {
        if (typeof fn === 'function') fn();
      } catch (e) {}
    }
  }
  delete globalThis.__agCsCleanups;
  delete globalThis.__agCsOverrideConfig;
  try {
    if (window.__agClaudeStudio && typeof window.__agClaudeStudio.destroy === 'function') {
      window.__agClaudeStudio.destroy();
    }
  } catch (e) {}
  try {
    if (window.__agClaudeStyle && typeof window.__agClaudeStyle.destroy === 'function') {
      window.__agClaudeStyle.destroy();
    }
  } catch (e) {}
  try { window.__agCsI18n?.destroy?.(); } catch {}
  delete window.__agClaudeStudio;
  delete window.__agClaudeStyle;
  delete window.__agCsI18n;
  delete globalThis.__agCsRuntimeParts;
  delete globalThis.__agCsUiMain;
  delete globalThis.__agCsCrabAssets;
  delete globalThis.__agCsGeminiMascotAssets;
  delete globalThis.__agCsMascotCore;
  delete globalThis.__agCsCornerDotsCore;
  delete globalThis.__agCsRippleCore;
  delete globalThis.__agCsUsageCore;
  delete globalThis.__agCsEffortCore;
  delete globalThis.__agCsCustomThemes;
  delete globalThis.__agCsPeriodicCore;
  delete globalThis.__agCsQuotaRetryCore;
  delete globalThis.__agCsStreamStepsCore;
  delete globalThis.__agCsForkCore;
  delete globalThis.__agCsI18nCore;
  delete globalThis.__agCsSidecarCore;
  delete globalThis.__agCsLocales;
  delete window.__agCsOnPeriodicSyncResult;
  try { globalThis[Symbol.for('ag-cs.pdf-measure-guard')]?.(); } catch {}
  const removed = (${require('./ui-runtime.js').clearRuntimeDom})();
  const root = document.documentElement;
  if (root) {
    root.removeAttribute('data-ag-custom-theme');
    root.removeAttribute('data-aux-pane-maximized');
    root.style?.removeProperty?.('--antigravity-active-theme-id');
    if (root.getAttribute('data-ag-cjk') === '1') root.removeAttribute('data-ag-cjk');
  }
  const styles = document.querySelectorAll('style#${STYLE_ID}, style#${LEGACY_STYLE_ID}');
  styles.forEach(n => n.remove());
  return { removed: removed + styles.length };
})()`;

function normalizeMacBundlePath(rawPath) {
  const trimmed = String(rawPath || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const match = trimmed.match(/^(.+\.app)(?:\/.*)?$/i);
  return match && match[1] ? match[1] : '';
}

function matchMacHostComm(comm, { appPath = '', hostKind = '' } = {}) {
  const trimmed = String(comm || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  const rawTarget = String(appPath || '').trim().replace(/\/+$/, '');
  if (rawTarget) {
    const bundlePath = normalizeMacBundlePath(rawTarget);
    if (bundlePath) {
      const prefix = `${bundlePath.toLowerCase()}/contents/macos/`;
      if (!lower.startsWith(prefix)) return false;
      const tail = lower.slice(prefix.length);
      return tail.length > 0 && !tail.includes('/');
    }
    return lower === rawTarget.toLowerCase();
  }
  const normalizedKind = String(hostKind || '').trim().toLowerCase();
  if (normalizedKind === 'ide') {
    return /\/antigravity\s*ide\.app\/contents\/macos\/[^/]+$/i.test(trimmed);
  }
  return (
    lower.endsWith('/antigravity.app/contents/macos/antigravity') ||
    lower === 'antigravity'
  );
}

function detectAntigravityProcess(options = {}) {
  try {
    if (IS_MAC) {
      const out = execFileSync('/bin/ps', ['-ww', '-ax', '-o', 'pid=,comm='], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const pids = [];
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const m = line.match(/^(\d+)\s+(.+)$/);
        if (!m) continue;
        const pid = parseInt(m[1], 10);
        const comm = m[2].trim();
        if (matchMacHostComm(comm, options)) {
          pids.push(pid);
        }
      }
      return { running: pids.length > 0, pids };
    }
    if (IS_WIN) {
      const out = execFileSync(
        'tasklist',
        ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'],
        {
          encoding: 'utf8',
          timeout: 3000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      const pids = [];
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('"')) continue;
        const cols = line.split('","').map((c) => c.replace(/^"|"$/g, ''));
        if (cols.length >= 2 && cols[0].toLowerCase() === 'antigravity.exe') {
          const pid = parseInt(cols[1], 10);
          if (Number.isInteger(pid) && pid > 0) pids.push(pid);
        }
      }
      return { running: pids.length > 0, pids };
    }
    const out = execFileSync('ps', ['-ww', '-eo', 'pid=,comm='], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pids = [];
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      const m = line.match(/^(\d+)\s+(.+)$/);
      if (!m) continue;
      if (path.basename(m[2].trim()).toLowerCase() === 'antigravity') {
        pids.push(parseInt(m[1], 10));
      }
    }
    return { running: pids.length > 0, pids };
  } catch {
    return { running: false, pids: [] };
  }
}

function findAntigravityExecutable() {
  if (IS_MAC) {
    const candidates = [
      '/Applications/Antigravity.app',
      path.join(os.homedir(), 'Applications', 'Antigravity.app'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }
  if (IS_WIN) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const candidates = [
      path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
      path.join(progFiles, 'Antigravity', 'Antigravity.exe'),
      path.join(progFilesX86, 'Antigravity', 'Antigravity.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }
  for (const c of ['/usr/bin/antigravity', '/usr/local/bin/antigravity', '/opt/Antigravity/antigravity']) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function resolveRunningAntigravityPath(pids = [], options = {}) {
  const validPids = Array.isArray(pids) ? pids.filter((p) => Number.isInteger(p) && p > 0) : [];
  try {
    if (IS_MAC) {
      const args = validPids.length > 0
        ? ['-ww', '-p', validPids.join(','), '-o', 'comm=']
        : ['-ww', '-ax', '-o', 'comm='];
      const out = execFileSync('/bin/ps', args, {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const requestedKind = String(options?.hostKind || '').trim().toLowerCase();
      for (const rawLine of out.split(/\r?\n/)) {
        const comm = rawLine.trim();
        if (!comm) continue;
        if (validPids.length > 0) {
          const match = comm.match(/^(.+\.app)\/Contents\/MacOS\/[^/]+$/i);
          if (match && match[1] && !/\/Contents\/Frameworks\//i.test(match[1]) && fs.existsSync(match[1])) {
            return match[1];
          }
          continue;
        }
        if (requestedKind === 'ide') {
          const ideMatch = comm.match(/^(.+\/Antigravity\s*IDE\.app)\/Contents\/MacOS\/[^/]+$/i);
          if (ideMatch && ideMatch[1] && fs.existsSync(ideMatch[1])) return ideMatch[1];
        } else {
          const deskMatch = comm.match(/^(.+\/Antigravity\.app)\/Contents\/MacOS\/Antigravity$/i);
          if (deskMatch && deskMatch[1] && fs.existsSync(deskMatch[1])) return deskMatch[1];
        }
      }
      return null;
    }
    if (IS_WIN) {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object -ExpandProperty ExecutablePath",
        ],
        {
          encoding: 'utf8',
          timeout: 3000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      for (const rawLine of out.split(/\r?\n/)) {
        const exePath = rawLine.trim();
        if (exePath && fs.existsSync(exePath)) return exePath;
      }
      return null;
    }
    for (const pid of validPids) {
      try {
        const target = fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '');
        if (target && fs.existsSync(target)) return target;
      } catch {}
    }
    return null;
  } catch {
    return null;
  }
}

function hasRemoteDebuggingFlag(pids = []) {
  const validPids = Array.isArray(pids) ? pids.filter((p) => Number.isInteger(p) && p > 0) : [];
  if (validPids.length === 0) return false;
  try {
    if (IS_MAC) {
      const out = execFileSync('/bin/ps', ['-ww', '-p', validPids.join(','), '-o', 'args='], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return /--remote-debugging-port(?:=|\s|$)/i.test(out);
    }
    if (IS_WIN) {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object -ExpandProperty CommandLine",
        ],
        {
          encoding: 'utf8',
          timeout: 3000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      return /--remote-debugging-port(?:=|\s|$)/i.test(out);
    }
    for (const pid of validPids) {
      try {
        const raw = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        const args = raw.split('\0').filter(Boolean);
        if (args.some((arg) => /^--remote-debugging-port(?:=|$)/i.test(arg))) {
          return true;
        }
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

function checkPidAlive(pid, killFn = (p, sig) => process.kill(p, sig)) {
  if (!Number.isInteger(pid) || pid <= 0) return 'dead';
  try {
    killFn(pid, 0);
    return 'alive';
  } catch (err) {
    if (err && err.code === 'EPERM') return 'alive';
    return 'dead';
  }
}

function splitCommandArgs(cmdLine) {
  if (typeof cmdLine !== 'string' || !cmdLine.trim()) return [];
  const args = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < cmdLine.length; i++) {
    const ch = cmdLine[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cmdLine.length && (cmdLine[i + 1] === '"' || cmdLine[i + 1] === '\\')) {
        cur += cmdLine[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) args.push(cur);
  return args;
}

function inspectProcessInfo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (IS_MAC) {
      const cmd = execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', 'command='], {
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (!cmd) return null;
      let exePath = null;
      try {
        exePath = execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', 'comm='], {
          encoding: 'utf8',
          timeout: 1500,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() || null;
      } catch {}
      return { cmd, args: null, exePath, cwd: null };
    }
    if (IS_WIN) {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { $p | Select-Object ExecutablePath, CommandLine | ConvertTo-Json -Compress }`,
        ],
        {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      ).trim();
      if (!out) return null;
      const parsed = JSON.parse(out);
      const cmd = typeof parsed.CommandLine === 'string' ? parsed.CommandLine.trim() : '';
      const exePath = typeof parsed.ExecutablePath === 'string' ? parsed.ExecutablePath.trim() : null;
      if (!cmd) return null;
      return {
        cmd,
        args: splitCommandArgs(cmd),
        exePath: exePath || null,
        cwd: null,
      };
    }
    const raw = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    const args = raw.split('\0').filter((s) => s.length > 0);
    const cmd = args.join(' ').trim();
    if (!cmd) return null;
    let cwd = null;
    try {
      cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
    } catch {}
    let exePath = null;
    try {
      exePath = fs.readlinkSync(`/proc/${pid}/exe`);
    } catch {}
    return { cmd, args, exePath, cwd };
  } catch {
    return null;
  }
}

function inspectProcessCommand(pid) {
  const info = inspectProcessInfo(pid);
  return info && typeof info.cmd === 'string' && info.cmd.length > 0 ? info.cmd : null;
}

function normalizePathForCompare(p, targetPlatform = process.platform) {
  if (!p || typeof p !== 'string') return '';
  const pathMod = targetPlatform === 'win32' ? path.win32 : path.posix;
  let cleaned = pathMod.normalize(p.replace(/[\\\/]+$/, '') || p);
  if (targetPlatform === 'darwin') {
    cleaned = cleaned.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|$))/, '');
  } else if (targetPlatform === 'win32') {
    cleaned = cleaned.toLowerCase();
  }
  return cleaned;
}

function resolveCandidatePath(candidate, cwd, targetPlatform = process.platform) {
  if (!candidate || typeof candidate !== 'string') return '';
  const pathMod = targetPlatform === 'win32' ? path.win32 : path.posix;
  if (pathMod.isAbsolute(candidate)) {
    return normalizePathForCompare(pathMod.resolve(candidate), targetPlatform);
  }
  if (cwd && pathMod.isAbsolute(cwd)) {
    return normalizePathForCompare(pathMod.resolve(cwd, candidate), targetPlatform);
  }
  return '';
}

function hasPathToken(haystack, targetPath, targetPlatform = process.platform) {
  if (!haystack || !targetPath) return false;
  const h = targetPlatform === 'win32' ? haystack.toLowerCase() : haystack;
  const t = normalizePathForCompare(targetPath, targetPlatform);
  let idx = 0;
  while ((idx = h.indexOf(t, idx)) !== -1) {
    const before = idx === 0 ? ' ' : h[idx - 1];
    const afterIdx = idx + t.length;
    const after = afterIdx >= h.length ? ' ' : h[afterIdx];
    const beforeOk = idx === 0 || /[\s"']/.test(before);
    const afterOk = afterIdx === h.length || /[\s"']/.test(after);
    if (beforeOk && afterOk) return true;
    idx += t.length;
  }
  return false;
}

function extractDirFlagValue(cmd, args, cwd, targetPlatform = process.platform) {
  if (Array.isArray(args) && args.length > 0) {
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--dir' && i + 1 < args.length) {
        return { present: true, resolved: resolveCandidatePath(args[i + 1], cwd, targetPlatform) };
      }
      if (args[i].startsWith('--dir=')) {
        return { present: true, resolved: resolveCandidatePath(args[i].slice(6), cwd, targetPlatform) };
      }
    }
    return { present: false, resolved: '' };
  }
  const m = cmd.match(/(?:^|\s)--dir(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(.+?))(?=\s+--[a-z0-9-]+(?:=|\s|$)|$)/i);
  if (!m) return { present: false, resolved: '' };
  const rawVal = (m[1] || m[2] || m[3] || '').trim();
  return { present: true, resolved: resolveCandidatePath(rawVal, cwd, targetPlatform) };
}

const NODE_DISALLOWED_ENTRY_FLAGS = new Set([
  '-e',
  '--eval',
  '-p',
  '--print',
  '-i',
  '--interactive',
  '-c',
  '--check',
  '-h',
  '--help',
  '-v',
  '--version',
]);

function isNodeBinaryName(binPathOrToken, targetPlatform = process.platform) {
  if (!binPathOrToken || typeof binPathOrToken !== 'string') return false;
  const pathMod = targetPlatform === 'win32' ? path.win32 : path.posix;
  const base = pathMod.basename(binPathOrToken).toLowerCase();
  return /^(?:node(?:\.exe)?|nodejs|electron(?:\.exe)?|electron helper.*|antigravity(?:\.exe)?)$/.test(base);
}

function evaluateWatcherOwnership(rawInfo, targetDir = ROOT_DIR, targetPlatform = process.platform) {
  if (!rawInfo || !targetDir) return 'unknown';
  const info =
    typeof rawInfo === 'string'
      ? { cmd: rawInfo, args: null, exePath: null, cwd: null }
      : rawInfo;
  const cmd = typeof info.cmd === 'string' ? info.cmd.trim() : '';
  if (!cmd) return 'unknown';

  const args = Array.isArray(info.args) ? info.args : null;
  const pathMod = targetPlatform === 'win32' ? path.win32 : path.posix;
  const normTargetDir = normalizePathForCompare(pathMod.resolve(targetDir), targetPlatform);
  if (!normTargetDir) return 'unknown';

  const hasFlag = (flag) =>
    args
      ? args.includes(flag)
      : new RegExp(`(?:^|\\s)${flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`).test(cmd);

  if (hasFlag('--once') || hasFlag('--remove')) {
    return 'foreign';
  }

  // 1. Native watcher binary check (must match executable itself, never mid-command arguments like `tail /path/watcher`).
  const nativeExeName = targetPlatform === 'win32' ? 'agy-claude-studio-watcher.exe' : 'agy-claude-studio-watcher';
  const expectedNativeExe = normalizePathForCompare(pathMod.join(normTargetDir, nativeExeName), targetPlatform);
  const exePrefix = cmd.split(/\s+--/)[0].trim().replace(/^["']|["']$/g, '');
  const leadingToken = exePrefix.split(/\s+/)[0] || '';
  const exeMatchesNative = info.exePath
    ? pathMod.basename(info.exePath).toLowerCase() === nativeExeName
    : args && args[0]
    ? pathMod.basename(args[0]).toLowerCase() === nativeExeName
    : normalizePathForCompare(exePrefix, targetPlatform) === expectedNativeExe ||
      (!/\s/.test(exePrefix) && pathMod.basename(exePrefix).toLowerCase() === nativeExeName);

  if (exeMatchesNative) {
    const dirFlag = extractDirFlagValue(cmd, args, info.cwd, targetPlatform);
    if (dirFlag.present) {
      if (dirFlag.resolved) {
        return dirFlag.resolved === normTargetDir ? 'owned' : 'foreign';
      }
      return 'unknown';
    }
    const resolvedExe = info.exePath
      ? normalizePathForCompare(pathMod.resolve(info.exePath), targetPlatform)
      : args && args[0]
      ? resolveCandidatePath(args[0], info.cwd, targetPlatform)
      : pathMod.isAbsolute(exePrefix)
      ? normalizePathForCompare(exePrefix, targetPlatform)
      : '';
    if (resolvedExe) {
      return normalizePathForCompare(pathMod.dirname(resolvedExe), targetPlatform) === normTargetDir ? 'owned' : 'foreign';
    }
    return 'unknown';
  }

  // 2. Node inject.js --watch / --managed check: verify executable AND exact first script argument (no ambiguous CLI flag skipping).
  if (!hasFlag('--watch') && !hasFlag('--managed')) return 'foreign';
  const expectedScripts = [
    normalizePathForCompare(pathMod.join(normTargetDir, 'src', 'inject.js'), targetPlatform),
    normalizePathForCompare(pathMod.join(normTargetDir, 'inject.js'), targetPlatform),
  ];

  if (args && args.length >= 2) {
    if (!isNodeBinaryName(info.exePath || args[0], targetPlatform)) return 'foreign';
    const entryScript = args[1];
    if (!entryScript) return 'foreign';
    if (entryScript.startsWith('-')) {
      return NODE_DISALLOWED_ENTRY_FLAGS.has(entryScript.toLowerCase()) ? 'foreign' : 'unknown';
    }
    if (pathMod.basename(entryScript).toLowerCase() !== 'inject.js') {
      return 'foreign';
    }
    const resolvedEntry = resolveCandidatePath(entryScript, info.cwd, targetPlatform);
    if (resolvedEntry) {
      return expectedScripts.includes(resolvedEntry) ? 'owned' : 'foreign';
    }
    return 'unknown';
  }

  // Space-joined cmd string (e.g. macOS ps): use info.exePath (from -o comm=) when available, else first token.
  let launcherTok = '';
  let rest = '';
  if (info.exePath) {
    launcherTok = info.exePath;
    if (cmd.startsWith(info.exePath) && (cmd.length === info.exePath.length || /\s/.test(cmd[info.exePath.length]))) {
      rest = cmd.slice(info.exePath.length).trim();
    } else {
      const baseExe = pathMod.basename(info.exePath);
      if (cmd.startsWith(baseExe) && (cmd.length === baseExe.length || /\s/.test(cmd[baseExe.length]))) {
        rest = cmd.slice(baseExe.length).trim();
      } else {
        rest = cmd.slice(leadingToken.length).trim();
      }
    }
  } else {
    const tokens = splitCommandArgs(cmd);
    launcherTok = tokens[0] || leadingToken;
    const trimmed = cmd.trimStart();
    if (tokens[0] && (trimmed.startsWith(`"${tokens[0]}"`) || trimmed.startsWith(`'${tokens[0]}'`))) {
      rest = trimmed.slice(tokens[0].length + 2).trim();
    } else {
      rest = trimmed.slice(launcherTok.length).trim();
    }
  }

  if (!isNodeBinaryName(launcherTok, targetPlatform)) return 'foreign';
  if (!rest) return 'foreign';
  if (rest.startsWith('-')) {
    const firstFlag = rest.split(/\s+/)[0].toLowerCase();
    return NODE_DISALLOWED_ENTRY_FLAGS.has(firstFlag) ? 'foreign' : 'unknown';
  }

  const normRest = targetPlatform === 'win32' ? rest.toLowerCase() : rest;
  const rawUnquotedRest = normRest.replace(/^["']/, '');
  const unquotedRest =
    targetPlatform === 'darwin'
      ? rawUnquotedRest.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|\s|"|'|$))/, '')
      : rawUnquotedRest;
  for (const expectedScript of expectedScripts) {
    if (unquotedRest.startsWith(expectedScript)) {
      const nextChar = unquotedRest[expectedScript.length];
      if (!nextChar || /[\s"']/.test(nextChar)) {
        return 'owned';
      }
    }
  }

  const firstArg = rest.replace(/^["']/, '').split(/[\s"']/)[0] || '';
  if (!firstArg || pathMod.basename(firstArg).toLowerCase() !== 'inject.js') {
    // Handles non-inject.js first arg (e.g. other.js) AND also safe fallback for unknown spaces in script path
    if (pathMod.isAbsolute(firstArg)) return 'foreign';
    return firstArg.toLowerCase().endsWith('inject.js') ? 'unknown' : 'foreign';
  }
  const resolvedRel = resolveCandidatePath(firstArg, info.cwd, targetPlatform);
  if (resolvedRel) {
    return expectedScripts.includes(resolvedRel) ? 'owned' : 'foreign';
  }
  return 'unknown';
}

function matchesWatcherForDir(rawInfo, targetDir = ROOT_DIR, targetPlatform = process.platform) {
  return evaluateWatcherOwnership(rawInfo, targetDir, targetPlatform) === 'owned';
}

function classifyWatcherPid(pid, targetDir = ROOT_DIR, opts = {}) {
  const killFn = typeof opts.killFn === 'function' ? opts.killFn : (p, sig) => process.kill(p, sig);
  const inspectFn = typeof opts.inspectFn === 'function' ? opts.inspectFn : inspectProcessInfo;
  const platform = opts.platform || process.platform;

  if (!Number.isInteger(pid) || pid <= 0) {
    return { status: 'dead', pid, reason: 'invalid-pid' };
  }
  if (checkPidAlive(pid, killFn) === 'dead') {
    return { status: 'dead', pid, reason: 'esrch' };
  }

  let rawInfo = null;
  try {
    rawInfo = inspectFn(pid);
  } catch {
    rawInfo = null;
  }
  const info =
    typeof rawInfo === 'string'
      ? { cmd: rawInfo, args: null, exePath: null, cwd: null }
      : rawInfo;

  if (!info || typeof info.cmd !== 'string' || !info.cmd.trim()) {
    if (checkPidAlive(pid, killFn) === 'dead') {
      return { status: 'dead', pid, reason: 'exited-during-inspect' };
    }
    return { status: 'unknown', pid, reason: 'inspect-unavailable' };
  }

  const ownership = evaluateWatcherOwnership(info, targetDir, platform);
  if (ownership === 'owned') {
    return { status: 'owned', pid, info };
  }
  if (ownership === 'unknown') {
    return { status: 'unknown', pid, info, reason: 'relative-path-unverified' };
  }
  return { status: 'foreign', pid, info };
}

function isLikelyWatcherProcess(pid, targetDir = ROOT_DIR, opts = {}) {
  return classifyWatcherPid(pid, targetDir, opts).status === 'owned';
}

function resolveExistingWatchPidAction(pidFile = PID_FILE, targetDir = ROOT_DIR, opts = {}) {
  const selfPid = Number.isInteger(opts.selfPid) ? opts.selfPid : process.pid;
  let pid;
  try {
    pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
  } catch {
    return { action: 'write', status: 'missing', pid: null };
  }
  if (!Number.isInteger(pid) || pid <= 0) {
    return { action: 'clear', status: 'invalid', pid: null };
  }
  if (pid === selfPid) {
    return { action: 'write', status: 'self', pid };
  }
  const cls = classifyWatcherPid(pid, targetDir, opts);
  if (cls.status === 'dead') {
    return { action: 'clear', status: 'dead', pid };
  }
  if (cls.status === 'foreign') {
    return { action: 'clear', status: 'foreign', pid, info: cls.info };
  }
  if (cls.status === 'owned') {
    return { action: 'owned', status: 'owned', pid, info: cls.info };
  }
  return { action: 'refuse', status: 'unknown', pid, reason: cls.reason };
}

function removeStalePortFile(options = {}) {
  const kind = typeof options === 'string' ? options : options?.hostKind;
  const targets =
    kind === 'desktop' || kind === 'ide'
      ? resolvePortCandidates({ hostKind: kind })
      : [PORT_FILE];
  for (const target of targets) {
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {}
  }
}

function activateAntigravityWindow(opts = {}) {
  if (IS_MAC) {
    try {
      const appTarget = opts.appPath || findAntigravityExecutable() || 'Antigravity';
      const child = spawn('/usr/bin/open', ['-a', appTarget], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function launchAntigravityWithCdp(opts = {}) {
  const cdpPort = Number.isInteger(opts.port) && opts.port >= 0 ? opts.port : 0;
  const flag = `--remote-debugging-port=${cdpPort}`;
  const detectFn = typeof opts.detectProcess === 'function' ? opts.detectProcess : detectAntigravityProcess;
  const removePortFileFn =
    typeof opts.removePortFile === 'function' ? opts.removePortFile : removeStalePortFile;
  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;
  if (!opts.skipPortCleanup && !detectFn().running) {
    removePortFileFn();
  }
  if (IS_MAC) {
    const appTarget = opts.appPath || findAntigravityExecutable() || 'Antigravity';
    const child = spawnFn('/usr/bin/open', ['-a', appTarget, '--args', flag], {
      detached: true,
      stdio: 'ignore',
    });
    if (child && typeof child.unref === 'function') child.unref();
    return true;
  }
  const exePath = opts.appPath || findAntigravityExecutable();
  if (!exePath) return false;
  const child = spawnFn(exePath, [flag], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  if (child && typeof child.unref === 'function') child.unref();
  return true;
}

async function ensureAntigravityWithCdp(opts = {}) {
  const readPortFn = typeof opts.readPort === 'function' ? opts.readPort : readPort;
  const listPagesFn = typeof opts.listPages === 'function' ? opts.listPages : listPages;
  const detectProcessFn =
    typeof opts.detectProcess === 'function' ? opts.detectProcess : detectAntigravityProcess;
  const hasCdpFlagFn =
    typeof opts.hasRemoteDebuggingFlag === 'function'
      ? opts.hasRemoteDebuggingFlag
      : hasRemoteDebuggingFlag;
  const launchFn = typeof opts.launch === 'function' ? opts.launch : launchAntigravityWithCdp;
  const relaunchFn =
    typeof opts.relaunch === 'function'
      ? opts.relaunch
      : typeof opts.relaunchFn === 'function'
      ? opts.relaunchFn
      : relaunchAntigravityWithCdp;
  const activateFn =
    typeof opts.activate === 'function' ? opts.activate : activateAntigravityWindow;
  const shouldRelaunch = opts.relaunch === true || Boolean(opts.autoRelaunchWithCdp);

  const port = readPortFn();
  if (port) {
    try {
      const pages = await listPagesFn(port);
      if (Array.isArray(pages) && pages.length > 0) {
        try {
          await activateFn({ appPath: opts.appPath });
        } catch {}
        return { ok: true, action: 'already-cdp', port, pagesCount: pages.length };
      }
    } catch {}
  }

  const proc = detectProcessFn() || { running: false, pids: [] };
  const pids = Array.isArray(proc.pids) ? proc.pids : [];
  if (proc.running) {
    if (hasCdpFlagFn(pids)) {
      try {
        await activateFn({ appPath: opts.appPath });
      } catch {}
      return { ok: true, action: 'waiting-cdp', pids };
    }
    if (shouldRelaunch) {
      const res = await relaunchFn({
        port: opts.port ?? 0,
        waitMs: opts.waitMs,
        appPath: opts.appPath,
      });
      if (res && res.relaunched) {
        return { ok: true, action: 'relaunched' };
      }
      return { ok: false, action: 'relaunch-failed', reason: res?.reason || 'unknown' };
    }
    return { ok: false, action: 'running-without-cdp', pids };
  }

  const launched = launchFn({ port: opts.port ?? 0, appPath: opts.appPath });
  if (launched) {
    return { ok: true, action: 'launched' };
  }
  return { ok: false, action: 'executable-not-found' };
}

// Ask the browser itself to exit over loopback CDP. Unlike a window-close request,
// Browser.close also works when Antigravity keeps running in the background.
async function closeBrowserViaCdp(port, { timeoutMs = 2500, fetchFn = fetch, connect = CdpSession.connect } = {}) {
  if (!Number.isInteger(port) || port <= 0) return false;
  try {
    const res = await fetchFn(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    const info = await res.json();
    const wsUrl = String(info && info.webSocketDebuggerUrl || '');
    if (!/^wss?:\/\//i.test(wsUrl) || !LOOPBACK_HOSTS.has(new URL(wsUrl.replace(/^ws/i, 'http')).hostname.toLowerCase())) return false;
    const session = await connect(wsUrl, timeoutMs);
    try {
      await session.send('Browser.close', {}, timeoutMs);
    } catch {
      // The socket usually drops while the browser is exiting.
    }
    try { session.close(); } catch {}
    return true;
  } catch {
    return false;
  }
}

async function relaunchAntigravityWithCdp(opts = {}) {
  const waitMs = Number.isInteger(opts.waitMs) && opts.waitMs > 0 ? opts.waitMs : 8000;
  const explicitKind = String(opts.hostKind || '').trim().toLowerCase();
  const inferredHostKind =
    explicitKind === 'desktop' || explicitKind === 'ide'
      ? explicitKind
      : /antigravity\s*ide\.app(?:\/|$)/i.test(String(opts.appPath || ''))
      ? 'ide'
      : /antigravity\.app(?:\/|$)/i.test(String(opts.appPath || ''))
      ? 'desktop'
      : '';
  const hasCustomDetect = typeof opts.detectProcess === 'function';
  const defaultDetect = (targetAppPath = opts.appPath) =>
    detectAntigravityProcess({ appPath: targetAppPath || '', hostKind: inferredHostKind });
  const resolveRunningFn =
    typeof opts.resolveRunningPath === 'function'
      ? opts.resolveRunningPath
      : (pids) => resolveRunningAntigravityPath(pids, { hostKind: inferredHostKind });
  const findExeFn = typeof opts.findExecutable === 'function' ? opts.findExecutable : findAntigravityExecutable;
  const launchFn = typeof opts.launch === 'function' ? opts.launch : launchAntigravityWithCdp;
  const removePortFileFn =
    typeof opts.removePortFile === 'function'
      ? opts.removePortFile
      : (kind = '') => removeStalePortFile(kind ? { hostKind: kind } : undefined);
  const killFn =
    typeof opts.terminate === 'function'
      ? opts.terminate
      : (pids) => {
          if (IS_WIN) {
            const validWinPids = Array.isArray(pids) ? pids.filter((p) => Number.isInteger(p) && p > 0 && p !== process.pid) : [];
            if (validWinPids.length > 0) {
              for (const pid of validWinPids) {
                try {
                  execFileSync('taskkill', ['/PID', String(pid), '/T'], {
                    timeout: 4000,
                    windowsHide: true,
                    stdio: 'ignore',
                  });
                } catch {}
              }
            } else {
              execFileSync('taskkill', ['/IM', 'Antigravity.exe'], {
                timeout: 4000,
                windowsHide: true,
                stdio: 'ignore',
              });
            }
          } else {
            for (const pid of pids) {
              if (pid > 0 && pid !== process.pid) {
                try {
                  process.kill(pid, 'SIGTERM');
                } catch {}
              }
            }
          }
        };

  let initialProc = hasCustomDetect ? opts.detectProcess() : defaultDetect(opts.appPath);
  let initialPids = Array.isArray(initialProc?.pids) ? initialProc.pids : [];
  const resolvedPath = opts.appPath || resolveRunningFn(initialPids) || findExeFn();
  const hasValidTarget = Boolean(
    resolvedPath && (typeof opts.launch === 'function' || fs.existsSync(resolvedPath))
  );
  if (!hasValidTarget) {
    return { relaunched: false, reason: 'executable-not-found' };
  }
  const detectFn = hasCustomDetect ? opts.detectProcess : () => defaultDetect(resolvedPath);
  if (!hasCustomDetect && !opts.appPath && resolvedPath) {
    initialProc = detectFn();
    initialPids = Array.isArray(initialProc?.pids) ? initialProc.pids : [];
  }

  const closeBrowserFn =
    typeof opts.closeBrowser === 'function'
      ? opts.closeBrowser
      : typeof opts.terminate === 'function'
      ? null
      : closeBrowserViaCdp;
  const resolvedHostKind =
    inferredHostKind ||
    (/antigravity\s*ide\.app(?:\/|$)/i.test(String(resolvedPath || ''))
      ? 'ide'
      : /antigravity\.app(?:\/|$)/i.test(String(resolvedPath || ''))
      ? 'desktop'
      : '');
  let closedGracefully = false;
  if (closeBrowserFn && initialProc && initialProc.running !== false) {
    try {
      const activePort = typeof opts.readPort === 'function'
        ? opts.readPort()
        : readPort(resolvedHostKind ? { hostKind: resolvedHostKind } : undefined);
      if (activePort && (await closeBrowserFn(activePort))) {
        const closeDeadline = Date.now() + Math.min(waitMs, 3000);
        while (Date.now() < closeDeadline && detectFn().running) {
          await new Promise((r) => setTimeout(r, 200));
        }
        closedGracefully = !detectFn().running;
      }
    } catch {}
  }

  try {
    if (!closedGracefully) killFn(initialPids);
  } catch {}

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (!detectFn().running) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (detectFn().running) {
    return { relaunched: false, reason: 'still-running' };
  }
  removePortFileFn(resolvedHostKind);
  await new Promise((r) => setTimeout(r, 350));
  const launched = launchFn({ ...opts, appPath: resolvedPath });
  return { relaunched: launched, reason: launched ? 'ok' : 'executable-not-found' };
}

function formatCdpUnavailableMessage({ running, port }) {
  const launchHint = IS_MAC
    ? 'open -a Antigravity --args --remote-debugging-port=0（或运行 npm run launch）'
    : IS_WIN
    ? 'Antigravity.exe --remote-debugging-port=0（或运行 npm run launch）'
    : 'antigravity --remote-debugging-port=0（或运行 npm run launch）';
  if (running) {
    return (
      `检测到 Antigravity 正在运行，但未开启远程调试端口（Antigravity 2.33.0+ 默认关闭 CDP` +
      `${port ? `，端口 ${port} 无响应` : `，未生成 ${PORT_FILE}`}）。` +
      `请完全退出 Antigravity 后带参启动：${launchHint}`
    );
  }
  if (port) {
    return `端口 ${port} 无响应：Antigravity 可能未运行。请通过带参方式启动：${launchHint}`;
  }
  return `未找到调试端口文件，Antigravity 未运行: ${PORT_FILE}。如使用 Antigravity 2.33.0+，请使用 ${launchHint}`;
}

const SAFE_OPEN_FILE_EXTS = new Set([
  '.html', '.htm', '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico',
  '.wav', '.mp3', '.m4a', '.flac', '.ogg', '.mp4', '.mov', '.mkv', '.webm', '.txt', '.md',
  '.markdown', '.json', '.yaml', '.yml', '.toml', '.csv', '.tsv', '.xml', '.log', '.ini',
  '.cfg', '.conf', '.css', '.sql', '.diff', '.patch', '.rtf', '.doc', '.docx', '.xls',
  '.xlsx', '.ppt', '.pptx', '.zip', '.tar', '.gz', '.7z',
]);
const MACOS_FILE_PACKAGE_EXTS = new Set([
  '.app', '.pkg', '.mpkg', '.prefpane', '.workflow', '.action', '.saver', '.plugin',
  '.scptd', '.appex', '.bundle', '.framework',
]);

function resolveLocalFileUri(rawInput, platform = process.platform) {
  if (typeof rawInput !== 'string' || rawInput.length > 4096 || !/^file:\/\/\/(?!\/)/i.test(rawInput) || /[\x00-\x1f\x7f"\\]/.test(rawInput)) return null;
  let value;
  try { value = decodeURIComponent(rawInput.slice(7).split(/[?#]/, 1)[0]); } catch { return null; }
  if (!value.startsWith('/') || /^\/[\\/]/.test(value) || /[\x00-\x1f\x7f"]/.test(value)) return null;
  if (platform !== 'win32') return value;
  if (!/^\/[a-z]:\//i.test(value) || value.slice(3).includes(':')) return null;
  return value.slice(1).replace(/\//g, '\\');
}

function prepareLocalFileAction({ mode, target, platform = process.platform, fsApi = fs, childEnv = process.env } = {}) {
  let resolved = resolveLocalFileUri(target, platform);
  if (!resolved || (mode !== 'open' && mode !== 'reveal')) return { ok: false, reason: 'invalid-path', mode };
  if (platform === 'win32') {
    // Keep all user data out of PowerShell source and arguments. The shared native
    // helper checks drive type and each component before querying the target.
    const command = 'try { Add-Type -LiteralPath $env:AGY_FILE_HELPER -ErrorAction Stop; if ([AgyClaudeStudio.WindowsFileAction]::Run($env:AGY_FILE_URI,$env:AGY_FILE_MODE)) { exit 0 } } catch {}; exit 1';
    const bin = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return { ok: true, mode, bin, args: ['-NoProfile', '-NonInteractive', '-STA', '-Command', command], options: { windowsHide: true, stdio: 'ignore', env: { ...childEnv, AGY_FILE_HELPER: path.join(ROOT_DIR, 'scripts', 'WindowsFileAction.cs'), AGY_FILE_URI: target, AGY_FILE_MODE: mode } } };
  }
  let stat;
  try {
    resolved = fsApi.realpathSync(resolved);
    stat = fsApi.statSync(resolved);
  } catch { return { ok: false, reason: 'not-found', mode }; }
  const ext = path.posix.extname(resolved).toLowerCase();
  const dir = stat.isDirectory();
  const mac = platform === 'darwin';
  if (mode === 'open' && ((!dir && (!stat.isFile() || !SAFE_OPEN_FILE_EXTS.has(ext))) ||
      (mac && dir && MACOS_FILE_PACKAGE_EXTS.has(ext)))) return { ok: false, reason: 'blocked-extension', mode };
  // Explicit Finder for directories: an unlisted package can never launch itself.
  const args = mac ? (mode === 'reveal' ? ['-R', resolved] : dir ? ['-a', 'Finder', resolved] : [resolved])
    : [mode === 'reveal' ? path.posix.dirname(resolved) : resolved];
  return { ok: true, mode, bin: mac ? '/usr/bin/open' : '/usr/bin/xdg-open', args, options: { detached: true, stdio: 'ignore', env: childEnv } };
}

const WINDOWS_FILE_ACTION_MAIN_CS = [
  'using System;',
  'namespace AgyClaudeStudio {',
  '  internal static class WindowsFileActionRunner {',
  '    [STAThread]',
  '    private static int Main() {',
  '      string uri = Environment.GetEnvironmentVariable("AGY_FILE_URI");',
  '      string mode = Environment.GetEnvironmentVariable("AGY_FILE_MODE");',
  '      if (mode == "validate") return WindowsFileAction.ValidateCode(uri, "reveal");',
  '      return WindowsFileAction.Run(uri, mode) ? 0 : 1;',
  '    }',
  '  }',
  '}',
].join('\n');

let windowsFileActionBuildPromise = null;

function findWindowsCscExe() {
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.win32.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.win32.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function getWindowsFileActionCacheInfo(cacheDir = path.join(STATE_DIR, 'cache')) {
  const helperSrcPath = path.join(ROOT_DIR, 'scripts', 'WindowsFileAction.cs');
  if (!fs.existsSync(helperSrcPath)) return null;
  const src = fs.readFileSync(helperSrcPath, 'utf8');
  const hash = computeHash(src + '\n' + WINDOWS_FILE_ACTION_MAIN_CS);
  return {
    helperSrcPath,
    cacheDir,
    exePath: path.join(cacheDir, `agy-file-action-${hash}.exe`),
  };
}

function ensureWindowsFileActionExeAsync(cacheDir = path.join(STATE_DIR, 'cache')) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const info = getWindowsFileActionCacheInfo(cacheDir);
  if (!info) return Promise.resolve(null);
  if (fs.existsSync(info.exePath)) return Promise.resolve(info.exePath);
  if (windowsFileActionBuildPromise) return windowsFileActionBuildPromise;

  const csc = findWindowsCscExe();
  if (!csc) return Promise.resolve(null);

  windowsFileActionBuildPromise = new Promise((resolve) => {
    let stubPath = '';
    let tmpExe = '';
    try {
      fs.mkdirSync(info.cacheDir, { recursive: true });
      const suffix = `${process.pid}-${Date.now()}`;
      stubPath = path.join(info.cacheDir, `.file-action-main-${suffix}.cs`);
      tmpExe = path.join(info.cacheDir, `.file-action-${suffix}.exe`);
      fs.writeFileSync(stubPath, WINDOWS_FILE_ACTION_MAIN_CS, 'utf8');
      const child = spawn(
        csc,
        [
          '/nologo',
          '/utf8output',
          '/codepage:65001',
          '/target:winexe',
          '/optimize+',
          `/out:${tmpExe}`,
          '/r:System.dll',
          '/r:System.Core.dll',
          info.helperSrcPath,
          stubPath,
        ],
        { windowsHide: true, stdio: 'ignore' }
      );
      const cleanupTemp = () => {
        try { if (stubPath && fs.existsSync(stubPath)) fs.unlinkSync(stubPath); } catch {}
        try { if (tmpExe && fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe); } catch {}
      };
      child.once('error', () => {
        cleanupTemp();
        resolve(null);
      });
      child.once('exit', (code) => {
        try { if (stubPath && fs.existsSync(stubPath)) fs.unlinkSync(stubPath); } catch {}
        if (code === 0 && fs.existsSync(tmpExe)) {
          try {
            if (!fs.existsSync(info.exePath)) {
              fs.renameSync(tmpExe, info.exePath);
            } else {
              fs.unlinkSync(tmpExe);
            }
            // Remove older stale cached helpers cleanly.
            for (const entry of fs.readdirSync(info.cacheDir)) {
              if (/^agy-file-action-.*\.exe$/i.test(entry)) {
                const full = path.join(info.cacheDir, entry);
                if (full !== info.exePath) {
                  try { fs.unlinkSync(full); } catch {}
                }
              }
            }
            resolve(fs.existsSync(info.exePath) ? info.exePath : null);
            return;
          } catch {}
        }
        cleanupTemp();
        resolve(null);
      });
    } catch {
      resolve(null);
    }
  }).finally(() => {
    windowsFileActionBuildPromise = null;
  });

  return windowsFileActionBuildPromise;
}

function buildWindowsExplorerRevealCommand(rawInput, { fsApi = fs, env = process.env } = {}) {
  const resolved = resolveLocalFileUri(rawInput, 'win32');
  if (!resolved) return null;
  // explorer.exe /select, splits arguments on literal commas; fall back to SHOpenFolderAndSelectItems for paths with ','.
  if (resolved.includes(',') || /[:\x00-\x1f\x7f"<>|?*]/.test(resolved.slice(2))) return null;
  const root = resolved.slice(0, 3);
  if (!/^[a-zA-Z]:\\$/.test(root)) return null;
  const parts = resolved.slice(3).split('\\').filter(Boolean);
  if (parts.length === 0) return null;
  let current = root.toUpperCase();
  try {
    if (!fsApi.lstatSync(current)) return null;
    for (const part of parts) {
      if (
        part === '.' ||
        part === '..' ||
        part.endsWith('.') ||
        part.endsWith(' ') ||
        /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part)
      ) {
        return null;
      }
      current = path.win32.join(current, part);
      const lst = fsApi.lstatSync(current);
      if (typeof lst.isSymbolicLink === 'function' && lst.isSymbolicLink()) return null;
    }
  } catch {
    return null;
  }
  const winDir = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  const bin = path.win32.join(winDir, 'explorer.exe');
  return {
    bin,
    args: [`/select,"${current}"`],
    resolved: current,
    options: { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' },
  };
}

function validateWindowsLocalFileUriAsync(target, {
  platform = process.platform,
  childEnv = process.env,
  spawnFn = spawn,
  cacheDir,
} = {}) {
  if (platform !== 'win32') return Promise.resolve({ ok: true });
  const prepared = prepareLocalFileAction({ mode: 'reveal', target, platform: 'win32', childEnv });
  if (!prepared.ok) return Promise.resolve({ ok: false, reason: 'invalid-path' });
  const env = { ...prepared.options.env, AGY_FILE_MODE: 'validate' };
  const runCode = (bin, args, opts) => new Promise((resolve) => {
    let child;
    try { child = spawnFn(bin, args, opts); }
    catch { resolve({ ok: false, reason: 'invalid-path' }); return; }
    let settled = false;
    const finish = (res) => { if (!settled) { settled = true; clearTimeout(timer); resolve(res); } };
    const timer = setTimeout(() => { try { child.unref(); } catch {} finish({ ok: false, reason: 'invalid-path' }); }, 8000);
    child.once('error', () => finish({ ok: false, reason: 'invalid-path' }));
    child.once('exit', (code) => {
      if (code === 0) finish({ ok: true });
      else if (code === 2) finish({ ok: false, reason: 'not-found' });
      else finish({ ok: false, reason: 'invalid-path' });
    });
  });
  const psFallback = () => {
    const command = 'try { Add-Type -LiteralPath $env:AGY_FILE_HELPER -ErrorAction Stop; exit [AgyClaudeStudio.WindowsFileAction]::ValidateCode($env:AGY_FILE_URI,\'reveal\') } catch {}; exit 1';
    return runCode(prepared.bin, ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true, stdio: 'ignore', env,
    });
  };
  if (spawnFn !== spawn) return psFallback();
  return ensureWindowsFileActionExeAsync(cacheDir).then((cachedExe) => {
    if (cachedExe && fs.existsSync(cachedExe)) {
      return runCode(cachedExe, [], { windowsHide: true, stdio: 'ignore', env });
    }
    return psFallback();
  });
}

function openLocalFileActionAsync(options = {}) {
  const prepared = prepareLocalFileAction(options);
  if (!prepared.ok) return Promise.resolve(prepared);
  const spawnFn = options.spawnFn || spawn;
  const platform = options.platform || process.platform;
  const useFastWinHelper = platform === 'win32' && !options.spawnFn;

  const launch = (bin, args, spawnOpts) =>
    new Promise((resolve) => {
      let child;
      try { child = spawnFn(bin, args, spawnOpts); }
      catch (error) { resolve({ ok: false, mode: prepared.mode, reason: 'spawn-failed', error: error.message }); return; }
      let settled = false;
      const finish = (ok, reason) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ ok, mode: prepared.mode, reason }); } };
      const timer = setTimeout(() => { child.unref(); finish(false, 'launcher-timeout'); }, 10000);
      child.once('error', () => finish(false, 'spawn-failed'));
      child.once('exit', code => finish(code === 0, code === 0 ? undefined : 'launcher-error'));
    });

  if (!useFastWinHelper) {
    return launch(prepared.bin, prepared.args, prepared.options);
  }

  // Fast, native Windows reveal via explorer.exe /select,"<path>" (no DWM flicker).
  // Enforce the native local-drive & ReparsePoint policy BEFORE any filesystem walk or Explorer spawn.
  if (prepared.mode === 'reveal') {
    const validateFn = options.validateWindowsPath || ((uri, env) => validateWindowsLocalFileUriAsync(uri, {
      platform: 'win32', childEnv: env, cacheDir: options.cacheDir,
    }));
    return Promise.resolve(validateFn(options.target, options.childEnv || process.env)).then((winCheck) => {
      if (!winCheck?.ok) {
        return { ok: false, mode: 'reveal', reason: winCheck?.reason || 'invalid-path' };
      }
      const explorerCmd = buildWindowsExplorerRevealCommand(options.target, { fsApi: options.fsApi || fs });
      if (explorerCmd) {
        return new Promise((resolve) => {
          let child;
          try {
            child = spawnFn(explorerCmd.bin, explorerCmd.args, { ...explorerCmd.options, env: options.childEnv || process.env });
          } catch {
            resolve(null);
            return;
          }
          let settled = false;
          const finish = (res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(res);
          };
          const timer = setTimeout(() => {
            try { child.unref(); } catch {}
            finish({ ok: true, mode: 'reveal' });
          }, 1500);
          child.once('error', () => finish(null));
          child.once('spawn', () => {
            try { child.unref(); } catch {}
            finish({ ok: true, mode: 'reveal' });
          });
        }).then((res) => {
          if (res && res.ok) return res;
          return ensureWindowsFileActionExeAsync(options.cacheDir).then((cachedExe) => {
            if (cachedExe && fs.existsSync(cachedExe)) {
              return launch(cachedExe, [], {
                windowsHide: true,
                stdio: 'ignore',
                env: prepared.options.env,
              });
            }
            return launch(prepared.bin, prepared.args, prepared.options);
          });
        });
      }
      return ensureWindowsFileActionExeAsync(options.cacheDir).then((cachedExe) => {
        if (cachedExe && fs.existsSync(cachedExe)) {
          return launch(cachedExe, [], {
            windowsHide: true,
            stdio: 'ignore',
            env: prepared.options.env,
          });
        }
        return launch(prepared.bin, prepared.args, prepared.options);
      });
    });
  }

  return ensureWindowsFileActionExeAsync(options.cacheDir).then((cachedExe) => {
    if (cachedExe && fs.existsSync(cachedExe)) {
      return launch(cachedExe, [], {
        windowsHide: true,
        stdio: 'ignore',
        env: prepared.options.env,
      });
    }
    return launch(prepared.bin, prepared.args, prepared.options);
  });
}

module.exports = {
  createWatcherEnabledReader,
  resolveHostPluginConfigPath,
  STYLE_ID,
  PLUGIN_VERSION,
  SETTING_BINDING,
  STARTUP_GRACE_SECONDS,
  RUNTIME_PARTS,
  STYLE_PARTS,
  PLUGIN_DATA_DIR,
  STATE_DIR,
  PORT_FILE,
  PID_FILE,
  LOCK_FILE,
  LEGACY_CONFIG_FILE,
  CONFIG_FILE,
  USAGE_CACHE_FILE,
  CURRENT_CONFIG_SCHEMA_VERSION,
  DEFAULT_CONFIG,
  CONFIG_VALIDATORS,
  I18N_COMPAT_FILE,
  REMOTE_I18N_COMPAT_URL,
  sanitizeSelectorList,
  readI18nCompatData,
  readPeriodicOverride,
  resolveExtraI18nOptOutSelectors,
  syncRemoteI18nCompat,
  validateConfigSetting,
  writeFileAtomic,
  isCliPluginDataPath,
  isAntigravityCliHost,
  normalizeCliPluginDataDir,
  resolvePluginDataDir,
  atomicWriteFileSync,
  isAllFeaturesDisabled,
  sanitizeConfig,
  isThoughtTranslateAllowed,
  isFutureConfigSchema,
  readRawConfigObject,
  upgradePersistedConfig,
  ensureMigratedPluginConfig,
  readConfig,
  readConfigReadOnly,
  updateConfigSetting,
  resetConfigFile,
  createBackendGenerationGuard,
  resolvePortCandidates,
  readActivePorts,
  readPort,
  SWARM_SIDECAR_URL_PREFIX,
  isAntigravityPageTarget,
  trackBindingSource,
  captureBindingDocument,
  handleFileMenuBinding,
  sanitizeUsageCacheRecord,
  readUsageCache,
  mergeAndSaveUsageCache,
  resolveHostConversationsDir,
  listLocalConversationFiles,
  handleUsageCacheBinding,
  isInjectableTarget,
  listPages,
  matchMacHostComm,
  detectAntigravityProcess,
  findAntigravityExecutable,
  resolveRunningAntigravityPath,
  hasRemoteDebuggingFlag,
  splitCommandArgs,
  inspectProcessInfo,
  inspectProcessCommand,
  evaluateWatcherOwnership,
  matchesWatcherForDir,
  classifyWatcherPid,
  resolveExistingWatchPidAction,
  isLikelyWatcherProcess,
  removeStalePortFile,
  activateAntigravityWindow,
  launchAntigravityWithCdp,
  relaunchAntigravityWithCdp,
  closeBrowserViaCdp,
  parseJsonText,
  ensureLoopbackNoProxy,
  prepareBackgroundProcess,
  ensureAntigravityWithCdp,
  formatCdpUnavailableMessage,
  SAFE_OPEN_FILE_EXTS,
  resolveLocalFileUri,
  prepareLocalFileAction,
  validateWindowsLocalFileUriAsync,
  buildWindowsExplorerRevealCommand,
  openLocalFileActionAsync,
  ensureWindowsFileActionExeAsync,
  CdpSession,
  readCss,
  readRuntimeBundle,
  assembleRuntimeBundle,
  computeHash,
  RENDERER_DELTA_VERSION,
  CONFIG_SCRIPT_BUDGET_BYTES,
  HOST_ONLY_CONFIG_KEYS,
  RENDERER_DEFAULTS,
  buildRendererDefaults,
  sameRendererConfigValue,
  buildRendererConfigDelta,
  encodeConfigScriptPayload,
  sanitizePinnedToolbarPlugins,
  readPluginLogoDataUri,
  readPinnedPluginIcons,
  buildInjectExpression,
  buildConfigScriptExpression,
  buildRefreshExpression,
  REMOVE_EXPRESSION,
};
