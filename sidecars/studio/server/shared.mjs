import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const CDP_MODULE_PATH = require.resolve('../../../src/cdp.js');
const INJECT_MODULE_PATH = require.resolve('../../../src/inject.js');
let cdp = require(CDP_MODULE_PATH);
let cdpLoadedMtimeMs = 0;
try {
  cdpLoadedMtimeMs = statSync(CDP_MODULE_PATH).mtimeMs;
} catch {}
const lifecycle = require('../../../src/lifecycle.js');
const notifyCore = require('../../../src/notify-core.js');
const aiTranslateCore = require('../../../src/ai-translate-core.js');
const scriptsCore = require('../../../src/scripts-core.js');
const periodicSync = require('../../../src/periodic-sync.js');
const i18nSync = require('../../../src/i18n-sync.js');
let { updateConfigSetting, injectOnce } = require(INJECT_MODULE_PATH);

function refreshConfigModulesIfChanged() {
  try {
    const nextMtime = statSync(CDP_MODULE_PATH).mtimeMs;
    if (nextMtime && nextMtime !== cdpLoadedMtimeMs) {
      delete require.cache[require.resolve('../../../src/usage-core.js')];
      delete require.cache[CDP_MODULE_PATH];
      delete require.cache[INJECT_MODULE_PATH];
      cdp = require(CDP_MODULE_PATH);
      ({ updateConfigSetting, injectOnce } = require(INJECT_MODULE_PATH));
      cdpLoadedMtimeMs = nextMtime;
    }
  } catch {}
}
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
  refreshConfigModulesIfChanged,
  PLUGIN_ROOT_DIR,
  resolveNotifyDir,
  resolveAiTranslateDir,
  resolveScriptsDir,
  updateConfigSetting,
  injectOnce,
  removeFromAllWindows,
};
