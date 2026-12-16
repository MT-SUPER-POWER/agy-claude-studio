import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Process-pinned backend module references: a running Sidecar always operates on one coherent
// generation of CommonJS + ESM modules instead of partially evicting require.cache across upgrades.
const require = createRequire(import.meta.url);
const cdp = require('../../../src/cdp.js');
const lifecycle = require('../../../src/lifecycle.js');
const notifyCore = require('../../../src/notify-core.js');
const aiTranslateCore = require('../../../src/ai-translate-core.js');
const scriptsCore = require('../../../src/scripts-core.js');
const periodicSync = require('../../../src/periodic-sync.js');
const i18nSync = require('../../../src/i18n-sync.js');
const { updateConfigSetting, injectOnce } = require('../../../src/inject.js');
const { removeFromAllWindows } = require('../../../src/remove.js');

const PLUGIN_ROOT_DIR = resolve(import.meta.dirname, '../../..');

function resolveNotifyDir() {
  return notifyCore.resolveNotifyDataDir(process.env, cdp.PLUGIN_DATA_DIR || null);
}

function resolveAiTranslateDir() {
  return aiTranslateCore.resolveAiTranslateDataDir(process.env, cdp.PLUGIN_DATA_DIR || null);
}

function resolveScriptsDir() {
  return scriptsCore.resolveScriptsDataDir(process.env, cdp.PLUGIN_DATA_DIR || null);
}

export {
  cdp,
  lifecycle,
  notifyCore,
  aiTranslateCore,
  scriptsCore,
  periodicSync,
  i18nSync,
  PLUGIN_ROOT_DIR,
  resolveNotifyDir,
  resolveAiTranslateDir,
  resolveScriptsDir,
  updateConfigSetting,
  injectOnce,
  removeFromAllWindows,
};
