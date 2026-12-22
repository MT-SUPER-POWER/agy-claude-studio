import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { buildZip } from '../scripts/build-common.mjs';
import {
  STUDIO_TEMPLATE_PATH,
  STUDIO_STYLE_PARTS,
  STUDIO_SCRIPT_PARTS,
  buildBaseStudioHtml,
  renderStudioHtmlPalette,
  createStudioHtmlSnapshot,
  readStudioHtml,
} from '../sidecars/studio/server/html-bundle.mjs';
import { createUpgradeState, UPGRADE_PHASES } from '../sidecars/studio/server/upgrade-state.mjs';
import {
  registerStudioPage,
  registerStudioApis,
  applyConfigUpdate,
  resetStudioConfig,
  relaunchDesktopHost,
  syncPeriodicElementsApi,
  syncI18nCompatWhitelist,
  syncI18nPackApi,
  performArchiveSelfUpdate,
  performStudioSelfUpdate,
  requiresBackendRestart,
  classifyChangeRequiresRestart,
} from '../sidecars/studio/main.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const injectMod = require('../src/inject.js');
const watcherCore = require('../src/watcher-core.js');

function makeTempDir(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function createFakeStudioDir(root, { versionTag = 'V1', scriptBody = 'window.__VER = "V1";', styleBody = '.v1 { color: red; }' } = {}) {
  fs.mkdirSync(path.join(root, 'ui', 'styles'), { recursive: true });
  fs.mkdirSync(path.join(root, 'ui', 'scripts'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'ui', 'index.template.html'),
    [
      '<!doctype html>',
      '<html lang="zh-CN" data-initial-palette="host">',
      '<head>',
      '  <style>',
      '    /* __STUDIO_STYLES__ */',
      '  </style>',
      '</head>',
      `<body><div id="ver">${versionTag}</div>`,
      '  <script>',
      '    /* __STUDIO_SCRIPTS__ */',
      '  </script>',
      '</body>',
      '</html>',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(path.join(root, 'ui', 'styles', 'a.css'), styleBody + '\n', 'utf8');
  fs.writeFileSync(path.join(root, 'ui', 'scripts', 'a.js'), scriptBody + '\n', 'utf8');
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<!DOCTYPE html><html><body><section role="status">STATIC_TRANSITION_PAGE</section></body></html>',
    'utf8'
  );
  return root;
}

function createFakeApp() {
  const pages = new Map();
  const apis = new Map();
  return {
    pages,
    apis,
    page(route, handler) {
      pages.set(route, handler);
    },
    api(route, handler, method = 'POST') {
      apis.set(route, { handler, method });
    },
  };
}

class FakeResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.contentType = init.contentType || '';
    this.headers = init.headers || {};
  }
}

test('HTML startup snapshot builds eagerly at startup, isolates V1 from V2 disk overwrite, and swaps palettes safely', () => {
  const dir = makeTempDir('agy-cs-html-snap-');
  try {
    createFakeStudioDir(dir, { versionTag: 'V1', scriptBody: 'window.__V = "V1";', styleBody: '.v1{color:red}' });

    // Create snapshot at startup BEFORE any HTTP request arrives
    const snap = createStudioHtmlSnapshot({
      baseDir: dir,
      devReload: false,
      templatePath: 'ui/index.template.html',
      styleParts: ['ui/styles/a.css'],
      scriptParts: ['ui/scripts/a.js'],
    });

    // Overwrite disk with V2 files AND delete an old part BEFORE the very first request
    fs.writeFileSync(path.join(dir, 'ui', 'scripts', 'a.js'), 'window.__V = "V2_OVERWRITTEN";\n', 'utf8');
    fs.unlinkSync(path.join(dir, 'ui', 'styles', 'a.css'));

    // First request happens AFTER V2 overwrite — still serves intact V1 startup snapshot
    const rClaude = snap.render('claude', false);
    assert.match(rClaude, /data-initial-palette="claude"/);
    assert.ok(!rClaude.includes('data-initial-follow-system'));
    assert.ok(rClaude.includes('window.__V = "V1";'));
    assert.ok(rClaude.includes('.v1{color:red}'));
    assert.ok(!rClaude.includes('V2_OVERWRITTEN'));

    // Consecutive requests with different palettes & followSystem render dynamically from same snapshot
    const rObsDark = snap.render('obsidian-dark', true);
    assert.match(rObsDark, /data-initial-palette="obsidian-dark" data-initial-follow-system="1"/);

    const rClaudeDark = snap.render('claude-dark', false);
    assert.match(rClaudeDark, /data-initial-palette="claude-dark"/);

    const rObs = snap.render('obsidian', false);
    assert.match(rObs, /data-initial-palette="obsidian"/);

    // Invalid / injection-attempt palette falls back to host without leaking payload
    const evil = 'claude" onclick="alert(1)';
    const rEvil = snap.render(evil, true);
    assert.match(rEvil, /data-initial-palette="host"/);
    assert.equal(rEvil.includes('onclick'), false);
    assert.equal(rEvil.includes('data-initial-follow-system'), false);

    // Candidate refresh fails cleanly when a file is missing — old V1 snapshot stays intact
    const failedMissing = snap.refreshCandidate();
    assert.equal(failedMissing.ok, false);
    assert.equal(failedMissing.swapped, false);
    assert.ok(snap.render('claude').includes('window.__V = "V1";'));

    // Candidate refresh fails cleanly on broken marker — old V1 snapshot still intact
    fs.writeFileSync(path.join(dir, 'ui', 'styles', 'a.css'), '.v2{color:blue}\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'ui', 'index.template.html'),
      '<html data-initial-palette="host"><style></style></html>',
      'utf8'
    );
    const failedMarker = snap.refreshCandidate();
    assert.equal(failedMarker.ok, false);
    assert.match(failedMarker.error, /__STUDIO_STYLES__/);
    assert.ok(snap.render('claude').includes('window.__V = "V1";'));

    // Restore valid V2 template -> candidate builds completely and swaps atomically
    createFakeStudioDir(dir, { versionTag: 'V2', scriptBody: 'window.__V = "V2_CLEAN";', styleBody: '.v2{color:green}' });
    const swapped = snap.refreshCandidate();
    assert.equal(swapped.ok, true);
    assert.equal(swapped.swapped, true);
    const afterSwap = snap.render('obsidian', false);
    assert.match(afterSwap, /data-initial-palette="obsidian"/);
    assert.ok(afterSwap.includes('window.__V = "V2_CLEAN";'));
    assert.ok(afterSwap.includes('.v2{color:green}'));

    // Dev reload mode live-reloads existing part edits and falls back safely if transient read fails
    const devSnap = createStudioHtmlSnapshot({
      baseDir: dir,
      devReload: true,
      templatePath: 'ui/index.template.html',
      styleParts: ['ui/styles/a.css'],
      scriptParts: ['ui/scripts/a.js'],
    });
    fs.writeFileSync(path.join(dir, 'ui', 'scripts', 'a.js'), 'window.__V = "DEV_LIVE";\n', 'utf8');
    assert.ok(devSnap.render('claude').includes('window.__V = "DEV_LIVE";'));
    fs.unlinkSync(path.join(dir, 'ui', 'scripts', 'a.js'));
    assert.ok(devSnap.render('claude').includes('window.__V = "DEV_LIVE";'), 'dev mode keeps last good snapshot on transient failure');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('config write protection preserves unknown keys and blocks writes/migrations/resets on future configSchemaVersion', async () => {
  const dir = makeTempDir('agy-cs-cfg-guard-');
  try {
    // 1. Same schema version with unknown future feature key written by a newer release
    const unknownCfgPath = path.join(dir, 'unknown-keys.json');
    fs.writeFileSync(
      unknownCfgPath,
      JSON.stringify({
        configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION,
        palette: 'claude',
        sidebarGlass: true, // obsolete legacy key should not be re-persisted by updateConfigSetting
        futureAwesomeFlag: true,
        futureNested: { mode: 'turbo', count: 3 },
      }, null, 2) + '\n',
      'utf8'
    );
    assert.equal(cdp.updateConfigSetting('palette', 'obsidian', unknownCfgPath), true);
    const afterUnknown = JSON.parse(fs.readFileSync(unknownCfgPath, 'utf8'));
    assert.equal(afterUnknown.palette, 'obsidian');
    assert.equal(afterUnknown.futureAwesomeFlag, true);
    assert.deepEqual(afterUnknown.futureNested, { mode: 'turbo', count: 3 });
    assert.equal('sidebarGlass' in afterUnknown, false, 'legacy migrated key must not be re-persisted');

    // P2-1: resetConfigFile resets known keys to defaults while preserving unknown keys
    const resetKnown = cdp.resetConfigFile(unknownCfgPath);
    assert.equal(resetKnown.ok, true);
    const afterResetUnknown = JSON.parse(fs.readFileSync(unknownCfgPath, 'utf8'));
    assert.equal(afterResetUnknown.palette, cdp.DEFAULT_CONFIG.palette);
    assert.equal(afterResetUnknown.futureAwesomeFlag, true);
    assert.deepEqual(afterResetUnknown.futureNested, { mode: 'turbo', count: 3 });

    // P2-1: ensureMigratedPluginConfig preserves unknown keys and skips future schema legacy files
    const migDataDir = path.join(dir, 'mig-data');
    const migTarget = path.join(migDataDir, 'config.json');
    const migLegacy = path.join(dir, 'legacy-v2.json');
    fs.writeFileSync(migLegacy, JSON.stringify({ configSchemaVersion: 2, palette: 'obsidian', futureKeep: 'yes' }), 'utf8');
    assert.equal(cdp.ensureMigratedPluginConfig({ pluginDataDir: migDataDir, configFile: migTarget, legacyConfigFile: migLegacy, explicitConfig: false }), true);
    const migratedParsed = JSON.parse(fs.readFileSync(migTarget, 'utf8'));
    assert.equal(migratedParsed.futureKeep, 'yes');
    assert.equal(migratedParsed.configSchemaVersion, cdp.CURRENT_CONFIG_SCHEMA_VERSION);

    const migFutureTarget = path.join(dir, 'mig-future', 'config.json');
    const migFutureLegacy = path.join(dir, 'legacy-future.json');
    fs.writeFileSync(migFutureLegacy, JSON.stringify({ configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION + 2, futureOnly: 1 }), 'utf8');
    assert.equal(cdp.ensureMigratedPluginConfig({ pluginDataDir: path.join(dir, 'mig-future'), configFile: migFutureTarget, legacyConfigFile: migFutureLegacy, explicitConfig: false }), false);
    assert.equal(fs.existsSync(migFutureTarget), false, 'future schema must not be migrated/rewritten');

    // 2. Future configSchemaVersion > CURRENT_CONFIG_SCHEMA_VERSION
    const futureCfgPath = path.join(dir, 'future-schema.json');
    const futureRaw = JSON.stringify({
      configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION + 1,
      palette: 'claude-dark',
      brandNewV4Option: 'preserve-me',
    }, null, 2) + '\n';
    fs.writeFileSync(futureCfgPath, futureRaw, 'utf8');

    // readConfig must NOT migrate or rewrite the file
    const readFuture = cdp.readConfig(futureCfgPath);
    assert.equal(readFuture.configSchemaVersion, cdp.CURRENT_CONFIG_SCHEMA_VERSION + 1);
    assert.equal(readFuture.palette, 'claude-dark');
    assert.equal(fs.readFileSync(futureCfgPath, 'utf8'), futureRaw, 'readConfig must never rewrite future schema');

    // upgradePersistedConfig must report migrated: false, futureSchema: true
    const upg = cdp.upgradePersistedConfig(JSON.parse(futureRaw));
    assert.equal(upg.migrated, false);
    assert.equal(upg.futureSchema, true);

    // updateConfigSetting must refuse and keep raw file bytes identical
    assert.equal(cdp.updateConfigSetting('palette', 'obsidian', futureCfgPath), false);
    assert.equal(fs.readFileSync(futureCfgPath, 'utf8'), futureRaw);

    // resetConfigFile & resetStudioConfig must refuse and keep raw file bytes identical
    const resetRes = cdp.resetConfigFile(futureCfgPath);
    assert.equal(resetRes.ok, false);
    assert.equal(resetRes.reason, 'future_config_schema');
    assert.equal(fs.readFileSync(futureCfgPath, 'utf8'), futureRaw);

    const apiApplyRes = await applyConfigUpdate({ key: 'palette', value: 'obsidian' }, { configPath: futureCfgPath });
    assert.equal(apiApplyRes.ok, false);
    assert.equal(apiApplyRes.reason, 'future_config_schema');
    assert.equal(fs.readFileSync(futureCfgPath, 'utf8'), futureRaw);

    const apiResetRes = await resetStudioConfig({ configPath: futureCfgPath });
    assert.equal(apiResetRes.ok, false);
    assert.equal(apiResetRes.reason, 'future_config_schema');
    assert.equal(fs.readFileSync(futureCfgPath, 'utf8'), futureRaw);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Sidecar route guards block concurrent saves during await reinject, serve static transition page on restart_required, and allow relaunch', async () => {
  const dir = makeTempDir('agy-cs-routes-');
  try {
    createFakeStudioDir(dir, { versionTag: 'V1' });
    const cfgPath = path.join(dir, 'config.json');
    const initialCfgText = JSON.stringify({
      configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION,
      palette: 'claude',
      language: 'zh-CN',
      newV2Key: 'do-not-strip',
    }, null, 2) + '\n';
    fs.writeFileSync(cfgPath, initialCfgText, 'utf8');

    const upgradeState = createUpgradeState({ runningVersion: '2.6.0' });
    const htmlSnapshot = createStudioHtmlSnapshot({
      baseDir: dir,
      devReload: false,
      templatePath: 'ui/index.template.html',
      styleParts: ['ui/styles/a.css'],
      scriptParts: ['ui/scripts/a.js'],
    });

    let readConfigCalls = 0;
    let releaseReinject;
    let reinjectEntered;
    const reinjectStarted = new Promise((r) => { reinjectEntered = r; });
    const reinjectGate = new Promise((r) => { releaseReinject = r; });
    let relaunchCalls = 0;

    const app = createFakeApp();
    registerStudioPage(app, FakeResponse, {
      upgradeState,
      htmlSnapshot,
      readConfigFn: () => {
        readConfigCalls += 1;
        return cdp.readConfig(cfgPath);
      },
    });
    registerStudioApis(app, FakeResponse, {
      upgradeState,
      htmlSnapshot,
      configPath: cfgPath,
      relaunchFn: async () => {
        relaunchCalls += 1;
        return { ok: true, relaunched: true };
      },
      performSelfUpdateFn: async ({ onDiskCommit }) => {
        // Simulate backend files committed to disk BEFORE await runSubprocessReinject()
        onDiskCommit({
          filesUpdated: true,
          backendChanged: true,
          uiFilesChanged: true,
          installedVersion: '2.7.0',
          mode: 'archive',
        });
        reinjectEntered();
        await reinjectGate;
        return {
          ok: true,
          filesUpdated: true,
          backendChanged: true,
          reinjectOk: true,
          reinjectError: 'Restart Antigravity to load the updated plugin backend.',
          needsRestart: true,
          version: '2.7.0',
        };
      },
    });

    // Ready state: GET / serves startup snapshot
    const readyPage = app.pages.get('/')();
    assert.ok(readyPage.body.includes('V1'));
    const readsBeforeUpgrade = readConfigCalls;

    // Kick off self-update and pause while awaiting subprocess reinject
    const updatePromise = app.apis.get('/api/self-update').handler({ targetTag: 'v2.7.0' });
    await reinjectStarted;

    // During await reinject: state is ALREADY restart_required!
    assert.equal(upgradeState.getState().phase, UPGRADE_PHASES.RESTART_REQUIRED);

    // Concurrent config write, reset, reinject, duplicate self-update, sync, notify, script writes are ALL blocked
    const concurrentSave = await app.apis.get('/api/config').handler({ key: 'palette', value: 'obsidian' });
    assert.equal(concurrentSave.ok, false);
    assert.equal(concurrentSave.reason, 'restart_required');
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), initialCfgText, 'config.json untouched');

    const concurrentReset = await app.apis.get('/api/reset').handler({});
    assert.equal(concurrentReset.ok, false);
    assert.equal(concurrentReset.reason, 'restart_required');

    const concurrentReinject = await app.apis.get('/api/reinject').handler({});
    assert.equal(concurrentReinject.ok, false);
    assert.equal(concurrentReinject.reason, 'restart_required');

    const dupUpdate = await app.apis.get('/api/self-update').handler({ targetTag: 'v2.7.0' });
    assert.equal(dupUpdate.ok, false);
    assert.equal(dupUpdate.reason, 'restart_required');

    for (const blockedRoute of ['/api/notify', '/api/ai-translate/save', '/api/smart-rename/save', '/api/smart-rename/run', '/api/scripts', '/api/scripts/delete', '/api/sync-i18n-compat', '/api/i18n-pack/sync', '/api/i18n-pack/reset', '/api/periodic-sync']) {
      const r = await app.apis.get(blockedRoute).handler({});
      assert.equal(r.ok, false, `${blockedRoute} must be rejected in restart_required`);
      assert.equal(r.reason, 'restart_required', `${blockedRoute} reason`);
    }

    // GET / in restart_required serves static transition page WITHOUT calling readConfig()
    const transitionResp = app.pages.get('/')();
    assert.equal(transitionResp.status, 200);
    assert.ok(transitionResp.body.includes('STATIC_TRANSITION_PAGE'));
    assert.equal(readConfigCalls, readsBeforeUpgrade, 'GET / in restart_required must not call readConfig()');

    // Finish subprocess reinject
    releaseReinject();
    const updRes = await updatePromise;
    assert.equal(updRes.ok, true);
    assert.equal(updRes.needsRestart, true);
    assert.equal(updRes.upgradeState.phase, 'restart_required');
    assert.equal(updRes.upgradeState.installedVersion, '2.7.0');

    // /api/status returns lightweight restart_required state without calling readConfig
    const statusRes = await app.apis.get('/api/status').handler({});
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.version, '2.6.0');
    assert.equal(statusRes.installedVersion, '2.7.0');
    assert.equal(statusRes.upgradeState.phase, 'restart_required');
    assert.equal(statusRes.upgradeState.restartRequired, true);
    assert.equal(statusRes.config, undefined, 'lightweight status omits full config read');

    // /api/check-update does not prompt re-installing 2.7.0
    const checkRes = await app.apis.get('/api/check-update').handler({ force: true });
    assert.equal(checkRes.ok, true);
    assert.equal(checkRes.hasUpdate, false);
    assert.equal(checkRes.restartRequired, true);

    // /api/relaunch remains allowed in restart_required
    const relaunchRes = await app.apis.get('/api/relaunch').handler({});
    assert.equal(relaunchRes.ok, true);
    assert.equal(relaunchCalls, 1);

    // /api/relaunch IS blocked while in UPDATING (before disk commit) and relaunchDesktopHost checks canLaunch
    const updatingState = createUpgradeState({ runningVersion: '2.6.0' });
    updatingState.beginUpdate();
    const app2 = createFakeApp();
    registerStudioApis(app2, FakeResponse, { upgradeState: updatingState, relaunchFn: async () => ({ ok: true }) });
    const relaunchDuringUpdate = await app2.apis.get('/api/relaunch').handler({});
    assert.equal(relaunchDuringUpdate.ok, false);
    assert.equal(relaunchDuringUpdate.reason, 'update_in_progress');
    const relaunchBlockedDirectly = await relaunchDesktopHost({ canLaunch: () => false });
    assert.equal(relaunchBlockedDirectly.ok, false);
    assert.equal(relaunchBlockedDirectly.reason, 'update_in_progress');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sync APIs re-check upgrade state before disk write and reinject (zero disk writes when locked mid-fetch)', async () => {
  const dir = makeTempDir('agy-cs-sync-recheck-');
  try {
    const compatPath = path.join(dir, 'i18n-compat-remote.json');
    const packPath = path.join(dir, 'i18n-packs', 'zh-CN.json');
    const periodicPath = path.join(dir, 'periodic-override.json');

    let allow = true;
    let reinjectCalls = 0;
    const resCompat = await syncI18nCompatWhitelist({
      pluginDataDir: dir,
      canCommit: () => allow,
      reinjectFn: async () => { reinjectCalls += 1; },
      fetchFn: async () => {
        allow = false; // Upgrade entered restart_required while fetch was in flight
        return {
          ok: true,
          status: 200,
          json: async () => ({ version: 2, updatedAt: '2026-12-16', protocol: [], plugins: [] }),
        };
      },
    });
    assert.equal(resCompat.ok, false);
    assert.equal(resCompat.reason, 'restart_required');
    assert.equal(reinjectCalls, 0);
    assert.equal(fs.existsSync(compatPath), false, 'i18n-compat-remote.json must not be written after lock');

    allow = true;
    const resPack = await syncI18nPackApi({
      lang: 'zh-CN',
      pluginDataDir: dir,
      canCommit: () => allow,
      reinjectFn: async () => { reinjectCalls += 1; },
      fetchFn: async (url) => {
        if (String(url).includes('manifest')) {
          const manifestObj = {
            locales: { 'zh-CN': { file: 'zh-CN.json', agyVersion: '2.37.0', updatedAt: '2026-12-16' } },
          };
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify(manifestObj),
            json: async () => manifestObj,
          };
        }
        allow = false;
        const packObj = {
          schemaVersion: 1,
          lang: 'zh-CN',
          agyVersion: '2.37.0',
          updatedAt: '2026-12-16',
          units: { s: '秒' },
          dict: { Settings: '设置' },
          rules: [],
          timeRules: [],
          sentences: [],
        };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(packObj),
          json: async () => packObj,
        };
      },
    });
    assert.equal(resPack.ok, false);
    assert.equal(resPack.reason, 'restart_required');
    assert.equal(reinjectCalls, 0);
    assert.equal(fs.existsSync(packPath), false, 'locale pack file must not be written after lock');

    // Periodic sync mid-fetch lock: even if existing periodic-override.json exists, bytes remain untouched
    const origPeriodic = JSON.stringify({ version: 1, syncedAt: '2026-01-01T00:00:00Z', specs: {}, themes: {} });
    fs.writeFileSync(periodicPath, origPeriodic, 'utf8');
    allow = true;
    const resPeriodic = await syncPeriodicElementsApi({
      pluginDataDir: dir,
      canCommit: () => allow,
      reinjectFn: async () => { reinjectCalls += 1; },
      fetchFn: async (url) => {
        allow = false; // Upgrade commits while periodic fetch is in flight
        const u = String(url);
        if (u.includes('models')) {
          return {
            ok: true,
            status: 200,
            text: async () => [
              '{% card description="Ultra-light helium model." title="Gemini 4 Helium" variant="model-card" %}',
              '{% section class="model-specs" %}',
              '* *Model code* **gemini-4-helium**',
              '* *Context* **2M tokens**',
              '{% /section %}',
              '{% /card %}',
            ].join('\n'),
          };
        }
        return { ok: true, status: 200, text: async () => '' };
      },
    });
    assert.equal(resPeriodic.ok, false);
    assert.equal(resPeriodic.reason, 'restart_required');
    assert.equal(reinjectCalls, 0);
    assert.equal(fs.readFileSync(periodicPath, 'utf8'), origPeriodic, 'periodic-override.json must stay untouched');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P1-2: in-flight injectOnce aborts with 0 CDP mutations when upgrade commits mid-flight', async () => {
  let allow = true;
  let releaseListPages;
  let listPagesEntered;
  const entered = new Promise((r) => { listPagesEntered = r; });
  const gate = new Promise((r) => { releaseListPages = r; });

  let buildCalls = 0;
  let connectCalls = 0;
  let evaluateCalls = 0;
  const mockCdp = {
    createWatcherEnabledReader: () => () => true,
    readActivePorts: () => [9222],
    async listPages() {
      listPagesEntered();
      await gate;
      return [{ id: 'p1', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/p1' }];
    },
    buildInjectExpression() {
      buildCalls += 1;
      return '/* v1 payload */';
    },
    CdpSession: {
      async connect() {
        connectCalls += 1;
        return {
          async evaluate() { evaluateCalls += 1; return { status: 'ok' }; },
          close() {},
        };
      },
    },
  };

  const pending = injectMod.injectOnce({ log: () => {}, cdp: mockCdp, canCommit: () => allow });
  await entered;
  // Upgrade commits while injectOnce is suspended inside await listPages()
  allow = false;
  releaseListPages();
  const res = await pending;
  assert.equal(res.aborted, true);
  assert.equal(res.reason, 'restart_required');
  assert.equal(buildCalls, 0, 'must not build V1 inject expression after upgrade commit');
  assert.equal(connectCalls, 0, 'must not connect CDP after upgrade commit');
  assert.equal(evaluateCalls, 0, 'must not evaluate V1 payload after upgrade commit');

  // Also verify abort right after CdpSession.connect() before session.evaluate()
  allow = true;
  let closed = false;
  const mockCdp2 = {
    createWatcherEnabledReader: () => () => true,
    readActivePorts: () => [9222],
    async listPages() {
      return [{ id: 'p2', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/p2' }];
    },
    buildInjectExpression: () => '/* v1 */',
    CdpSession: {
      async connect() {
        allow = false; // Upgrade commits during connect await
        return {
          async evaluate() { evaluateCalls += 1; return { status: 'ok' }; },
          close() { closed = true; },
        };
      },
    },
  };
  const res2 = await injectMod.injectOnce({ log: () => {}, cdp: mockCdp2, canCommit: () => allow });
  assert.equal(res2.aborted, true);
  assert.equal(evaluateCalls, 0, 'must not call session.evaluate after post-connect abort');
  assert.equal(closed, true, 'must close CDP session on abort');
});

test('P1-3: unregisterPageScripts removes OnNewDocument scripts without running REMOVE_EXPRESSION, and applyPageScripts aborts on drift', async () => {
  const calls = [];
  const entry = {
    bootstrapScriptId: 'boot-v1',
    configScriptId: 'cfg-v1',
    staleScriptIds: new Set(['stale-v0']),
    session: {
      async send(method, params) {
        calls.push({ method, params });
        return { identifier: 'new-id' };
      },
      async evaluate(expr) {
        calls.push({ method: 'Runtime.evaluate', isRemove: expr === cdp.REMOVE_EXPRESSION });
        return { status: 'ok' };
      },
    },
  };

  await injectMod.unregisterPageScripts(entry);
  assert.equal(entry.retired, true);
  assert.equal(entry.bootstrapScriptId, null);
  assert.equal(entry.configScriptId, null);
  assert.equal(entry.staleScriptIds.size, 0);
  const removedIds = calls
    .filter((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument')
    .map((c) => c.params.identifier)
    .sort();
  assert.deepEqual(removedIds, ['boot-v1', 'cfg-v1', 'stale-v0']);
  assert.equal(calls.some((c) => c.method === 'Runtime.evaluate'), false, 'must never run REMOVE_EXPRESSION on drift unregister');

  // Verify applyPageScripts aborts mid-step when canCommit flips false after bootstrap add
  let allowCommit = true;
  const stepCalls = [];
  const entry2 = {
    bootstrapScriptId: null,
    configScriptId: null,
    session: {
      async send(method, params) {
        stepCalls.push(method);
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          allowCommit = false; // Drift detected mid-writePageScripts
          return { identifier: 'boot-mid' };
        }
        return {};
      },
      async evaluate() {
        stepCalls.push('Runtime.evaluate');
        return { status: 'ok' };
      },
    },
  };
  const stepRes = await injectMod.applyPageScripts(entry2, {
    expr: 'boot',
    configExpr: 'cfg',
    canCommit: () => allowCommit,
  });
  assert.equal(stepRes.status, 'paused');
  assert.equal(stepCalls.includes('Runtime.evaluate'), false, 'must not evaluate after mid-step drift');
  assert.equal(entry2.bootstrapScriptId, null, 'must clean up just-registered bootstrap on mid-step drift');

  // P1-3b Path A: empty configExpr === '' flips canCommit false during delete __agCsOverrideConfig
  let allowPathA = true;
  const evalsA = [];
  const removedA = [];
  const entryA = {
    bootstrapScriptId: null,
    configScriptId: null,
    session: {
      async send(method, params) {
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'boot-path-a' };
        if (method === 'Page.removeScriptToEvaluateOnNewDocument') removedA.push(params.identifier);
        return {};
      },
      async evaluate(expr) {
        evalsA.push(expr);
        if (expr === 'delete globalThis.__agCsOverrideConfig') {
          allowPathA = false;
        }
        return { status: 'ok' };
      },
    },
  };
  const resA = await injectMod.applyPageScripts(entryA, {
    expr: 'V1_EFFECTIVE_EXPR_A',
    configExpr: '',
    canCommit: () => allowPathA,
  });
  assert.equal(resA.status, 'paused');
  assert.equal(evalsA.includes('V1_EFFECTIVE_EXPR_A'), false, 'Path A must never evaluate V1 effectiveExpr after drift');
  assert.deepEqual(removedA, ['boot-path-a']);
  assert.equal(entryA.bootstrapScriptId, null);

  // P1-3b Path B: config registration failure fallback rebuilt bootstrap flips canCommit false during delete __agCsOverrideConfig
  let allowPathB = true;
  let addCountB = 0;
  const evalsB = [];
  const removedB = [];
  const entryB = {
    bootstrapScriptId: null,
    configScriptId: null,
    session: {
      async send(method, params) {
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          addCountB += 1;
          if (addCountB === 2) throw new Error('simulated config script add failure');
          return { identifier: `boot-path-b-${addCountB}` };
        }
        if (method === 'Page.removeScriptToEvaluateOnNewDocument') removedB.push(params.identifier);
        return {};
      },
      async evaluate(expr) {
        evalsB.push(expr);
        if (expr === 'delete globalThis.__agCsOverrideConfig') {
          allowPathB = false;
        }
        return { status: 'ok' };
      },
    },
  };
  const resB = await injectMod.applyPageScripts(entryB, {
    expr: 'V1_INITIAL_EXPR_B',
    configExpr: 'V1_CFG_EXPR_B',
    buildFreshExpr: () => 'V1_REBUILT_EXPR_B',
    canCommit: () => allowPathB,
  });
  assert.equal(resB.status, 'paused');
  assert.equal(evalsB.includes('V1_REBUILT_EXPR_B'), false, 'Path B must never evaluate rebuilt V1 effectiveExpr after drift');
  assert.equal(evalsB.includes('V1_INITIAL_EXPR_B'), false);
  assert.ok(removedB.includes('boot-path-b-3'), 'Path B must unregister rebuilt bootstrap on drift');
  assert.equal(entryB.bootstrapScriptId, null);
});

test('P1-3a: watcher attach() paused due to drift unregisters scripts without running REMOVE_EXPRESSION and closes session cleanly', async () => {
  const dir = makeTempDir('agy-cs-attach-drift-');
  const sockets = new Set();
  const cdpEvents = [];
  let removeExprCount = 0;
  let driftedFlag = false;
  let sessionClosed = false;

  const encodeWsTextFrame = (str) => {
    const payload = Buffer.from(str, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x81;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  };

  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      const { port } = server.address();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{
        id: 'PAGE_DRIFT',
        type: 'page',
        title: 'Antigravity',
        url: 'https://127.0.0.1:9999/',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/PAGE_DRIFT`,
      }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on('close', () => { sessionClosed = true; sockets.delete(socket); });
    socket.on('error', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) return;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) return;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;
        let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
          payload = unmasked;
        }
        buf = buf.subarray(offset + maskLen + payloadLen);
        if (opcode === 0x8) { socket.end(); return; }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'));
          cdpEvents.push({ method: msg.method, id: msg.params?.identifier });
          let result = {};
          if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
            // Simulate backend drift arriving right as attach() registers its first bootstrap script
            driftedFlag = true;
            result = { identifier: 'drift-boot-1' };
          } else if (msg.method === 'Runtime.evaluate') {
            if (msg.params?.expression === cdp.REMOVE_EXPRESSION) removeExprCount += 1;
            result = { result: { type: 'object', value: { status: 'ok' } } };
          }
          if (!socket.destroyed) {
            socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
          }
        }
      }
    });
  });

  const prevPortEnv = process.env.AG_CDP_PORT;
  let ctrl = null;
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.AG_CDP_PORT = String(server.address().port);
    const hostCfg = path.join(dir, 'host-config.json');
    fs.writeFileSync(hostCfg, JSON.stringify({ plugins: { 'agy-claude-studio': { enabled: true } } }), 'utf8');

    const fakeGuard = {
      checkDrift: () => driftedFlag,
      canWriteConfig: () => !driftedFlag,
      isDrifted: () => driftedFlag,
      getStatus: () => ({ drifted: driftedFlag, reason: driftedFlag ? 'backend_file_changed' : '' }),
    };

    ctrl = await watcherCore.startWatchController({
      mode: 'test-drift',
      stateDir: dir,
      logFile: path.join(dir, 'watch.log'),
      antigravityConfigPath: hostCfg,
      watchHostExit: false,
      installWatchdog: false,
      enableConsole: false,
      tickIntervalMs: 60000,
      generationGuard: fakeGuard,
    });

    assert.equal(driftedFlag, true);
    assert.equal(ctrl.getAttachedCount(), 0, 'drifted attach must not remain attached');
    assert.equal(removeExprCount, 0, 'drift paused branch must NEVER execute REMOVE_EXPRESSION');
    const removedIds = cdpEvents
      .filter((e) => e.method === 'Page.removeScriptToEvaluateOnNewDocument')
      .map((e) => e.id);
    assert.ok(removedIds.includes('drift-boot-1'), 'registered bootstrap script must be unregistered');
    // Wait briefly for socket close event propagation
    for (let i = 0; i < 20 && !sessionClosed; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sessionClosed, true, 'CDP session must close cleanly on drift pause');
  } finally {
    if (ctrl) await ctrl.stop({ removeFromPages: false }).catch(() => {});
    if (prevPortEnv === undefined) delete process.env.AG_CDP_PORT;
    else process.env.AG_CDP_PORT = prevPortEnv;
    for (const s of sockets) s.destroy();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ZIP rollback integrity: clean rollback returns to ready while incomplete rollback locks into restart_required', async () => {
  const dir = makeTempDir('agy-cs-rollback-');
  try {
    const pluginDir = path.join(dir, 'plugin');
    const pluginDataDir = path.join(dir, 'data');
    fs.mkdirSync(path.join(pluginDir, 'src', 'runtime'), { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
    fs.writeFileSync(path.join(pluginDir, 'src', 'runtime', 'theme.js'), '// v2.6.0\n');

    const zipBuf = buildZip([
      { name: 'agy-claude-studio/plugin.json', data: JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }) },
      { name: 'agy-claude-studio/package.json', data: JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }) },
      { name: 'agy-claude-studio/src/runtime/theme.js', data: '// v2.7.0\n' },
    ]);
    const fetchZip = async (url) => {
      if (url.endsWith('.zip')) return { ok: true, status: 200, arrayBuffer: async () => zipBuf };
      return { ok: false, status: 404 };
    };

    // Case A: Copy fails and rolls back cleanly -> Sidecar returns to READY
    const stateA = createUpgradeState({ runningVersion: '2.6.0' });
    const appA = createFakeApp();
    registerStudioApis(appA, FakeResponse, {
      upgradeState: stateA,
      performSelfUpdateFn: (opts) => performArchiveSelfUpdate({
        ...opts,
        pluginDir,
        pluginDataDir,
        targetTag: 'v2.7.0',
        fetchFn: fetchZip,
        copyPlanApplier: () => {
          const err = new Error('Simulated EACCES during copy (rolled back)');
          err.rollbackComplete = true;
          err.incompleteRollback = false;
          throw err;
        },
      }),
    });
    const resA = await appA.apis.get('/api/self-update').handler({ targetTag: 'v2.7.0' });
    assert.equal(resA.ok, false);
    assert.equal(resA.rollbackComplete, true);
    assert.equal(resA.incompleteRollback, false);
    assert.equal(stateA.getState().phase, UPGRADE_PHASES.READY, 'clean rollback restores READY state');

    // Case B: Copy fails and rollback is INCOMPLETE -> Sidecar permanently locks in RESTART_REQUIRED
    const stateB = createUpgradeState({ runningVersion: '2.6.0' });
    const appB = createFakeApp();
    registerStudioApis(appB, FakeResponse, {
      upgradeState: stateB,
      performSelfUpdateFn: (opts) => performArchiveSelfUpdate({
        ...opts,
        pluginDir,
        pluginDataDir,
        targetTag: 'v2.7.0',
        fetchFn: fetchZip,
        copyPlanApplier: () => {
          const err = new Error('Archive update failed and could not restore every file');
          err.rollbackComplete = false;
          err.incompleteRollback = true;
          throw err;
        },
      }),
    });
    const resB = await appB.apis.get('/api/self-update').handler({ targetTag: 'v2.7.0' });
    assert.equal(resB.ok, false);
    assert.equal(resB.incompleteRollback, true);
    assert.equal(resB.needsRestart, true);
    assert.equal(resB.reason, 'archive_rollback_incomplete');
    assert.equal(stateB.getState().phase, UPGRADE_PHASES.RESTART_REQUIRED);
    assert.equal(stateB.getState().incompleteRollback, true);
    assert.equal(stateB.getState().reason, 'incomplete_rollback');

    // P2-2: Git merge failure distinguishes clean working tree (ready) vs dirty/partial merge (restart_required)
    const gitTmp = makeTempDir('agy-cs-git-merge-err-');
    try {
      const gitDir = path.join(gitTmp, 'repo');
      fs.mkdirSync(path.join(gitDir, '.git'), { recursive: true });
      fs.writeFileSync(path.join(gitDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
      fs.writeFileSync(path.join(gitDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
      const headSha = 'a'.repeat(40);
      const targetSha = 'b'.repeat(40);

      // Clean failure: HEAD unchanged, status clean, files unchanged -> incompleteRollback: false
      const cleanFail = await performStudioSelfUpdate({
        pluginDir: gitDir,
        pluginDataDir,
        execFn(_cmd, args) {
          if (args[0] === 'status') return '';
          if (args[0] === 'fetch') return '';
          if (args[0] === 'rev-parse') return args[1] === '--verify' ? targetSha : args[1] === 'HEAD' ? headSha : 'main';
          if (args[0] === 'diff') return 'package.json\0';
          if (args[0] === 'merge') throw new Error('fatal: Not possible to fast-forward');
          return '';
        },
      });
      assert.equal(cleanFail.ok, false);
      assert.equal(cleanFail.incompleteRollback, false);
      assert.equal(cleanFail.reason, 'git_pull_failed');

      // Dirty failure: merge mutated file and left dirty status -> incompleteRollback: true
      let dirtyMerged = false;
      const dirtyFail = await performStudioSelfUpdate({
        pluginDir: gitDir,
        pluginDataDir,
        execFn(_cmd, args) {
          if (args[0] === 'status') return dirtyMerged ? ' M package.json\n' : '';
          if (args[0] === 'fetch') return '';
          if (args[0] === 'rev-parse') return args[1] === '--verify' ? targetSha : args[1] === 'HEAD' ? headSha : 'main';
          if (args[0] === 'diff') return 'package.json\0';
          if (args[0] === 'merge') {
            dirtyMerged = true;
            throw new Error('error: unable to write file');
          }
          return '';
        },
      });
      assert.equal(dirtyFail.ok, false);
      assert.equal(dirtyFail.incompleteRollback, true);
      assert.equal(dirtyFail.needsRestart, true);
      assert.equal(dirtyFail.reason, 'git_merge_incomplete');
    } finally {
      fs.rmSync(gitTmp, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Git and ZIP produce identical backendChanged/needsRestart decisions for equivalent change sets', async () => {
  assert.equal(requiresBackendRestart('src/ui-runtime.js'), true);
  assert.equal(requiresBackendRestart('src/usage-core.js'), true);
  assert.equal(
    classifyChangeRequiresRestart({
      relPath: 'sidecars/studio/ui/scripts/new-v2-panel.js',
      existedBefore: false,
      existsAfter: true,
      prevBuf: null,
      nextBuf: Buffer.from('// new script'),
    }),
    true,
    'adding a new Studio UI script requires restart'
  );
  assert.equal(
    classifyChangeRequiresRestart({
      relPath: 'sidecars/studio/ui/scripts/tabs.js',
      existedBefore: true,
      existsAfter: true,
      prevBuf: Buffer.from('// v1'),
      nextBuf: Buffer.from('// v2'),
    }),
    false,
    'modifying an existing Studio UI script does not require backend restart'
  );

  const scenarios = [
    {
      name: 'pure existing UI & version-only manifest bump',
      files: {
        'package.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/cdp.js' }),
        'plugin.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }),
        'sidecars/studio/ui/scripts/tabs.js': '// updated ui v2.7.0\n',
      },
      expectedRestart: false,
    },
    {
      name: 'new UI script added (manifest change)',
      files: {
        'package.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/cdp.js' }),
        'plugin.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }),
        'sidecars/studio/ui/scripts/new-module.js': '// brand new script\n',
      },
      expectedRestart: true,
    },
    {
      name: 'src/ui-runtime.js modified (Node-loaded by cdp.js)',
      files: {
        'package.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/cdp.js' }),
        'plugin.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }),
        'src/ui-runtime.js': '// changed ui-runtime\n',
      },
      expectedRestart: true,
    },
    {
      name: 'package.json runtime field changed',
      files: {
        'package.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/entry.js' }),
        'plugin.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }),
      },
      expectedRestart: true,
    },
  ];

  const baseFiles = {
    'package.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0', main: 'src/cdp.js' }),
    'plugin.json': JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }),
    'src/ui-runtime.js': '// base ui-runtime\n',
    'sidecars/studio/ui/scripts/tabs.js': '// base tabs\n',
  };

  for (const sc of scenarios) {
    const tmp = makeTempDir('agy-cs-parity-');
    try {
      // 1. ZIP path
      const zipPluginDir = path.join(tmp, 'zip-plugin');
      const zipDataDir = path.join(tmp, 'zip-data');
      fs.mkdirSync(zipDataDir, { recursive: true });
      for (const [rel, content] of Object.entries(baseFiles)) {
        const dst = path.join(zipPluginDir, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, content, 'utf8');
      }
      const nextMap = { ...baseFiles, ...sc.files };
      const zipBuf = buildZip(
        Object.entries(nextMap).map(([rel, data]) => ({ name: `agy-claude-studio/${rel}`, data }))
      );
      const zipRes = await performArchiveSelfUpdate({
        pluginDir: zipPluginDir,
        pluginDataDir: zipDataDir,
        targetTag: 'v2.7.0',
        fetchFn: async (url) => (url.endsWith('.zip') ? { ok: true, status: 200, arrayBuffer: async () => zipBuf } : { ok: false, status: 404 }),
        reinjectFn: async () => ({ ok: true }),
      });

      // 2. Git path
      const remote = path.join(tmp, 'origin');
      const gitPluginDir = path.join(tmp, 'git-plugin');
      fs.mkdirSync(remote, { recursive: true });
      const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      git(remote, 'init', '-b', 'main');
      git(remote, 'config', 'user.name', 'Test');
      git(remote, 'config', 'user.email', 'test@example.invalid');
      for (const [rel, content] of Object.entries(baseFiles)) {
        const dst = path.join(remote, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, content, 'utf8');
      }
      git(remote, 'add', '.');
      git(remote, '-c', 'commit.gpgSign=false', 'commit', '-m', 'v2.6.0');
      git(remote, 'tag', 'v2.6.0');
      git(tmp, 'clone', remote, gitPluginDir);
      for (const [rel, content] of Object.entries(sc.files)) {
        const dst = path.join(remote, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, content, 'utf8');
      }
      git(remote, 'add', '.');
      git(remote, '-c', 'commit.gpgSign=false', 'commit', '-m', 'v2.7.0');
      git(remote, 'tag', 'v2.7.0');
      const gitRes = await performStudioSelfUpdate({
        pluginDir: gitPluginDir,
        pluginDataDir: zipDataDir,
        targetTag: 'v2.7.0',
        reinjectFn: async () => ({ ok: true }),
      });

      assert.equal(zipRes.ok, true, `ZIP failed for ${sc.name}`);
      assert.equal(gitRes.ok, true, `Git failed for ${sc.name}`);
      assert.equal(zipRes.needsRestart, sc.expectedRestart, `ZIP needsRestart mismatch for ${sc.name}`);
      assert.equal(gitRes.needsRestart, sc.expectedRestart, `Git needsRestart mismatch for ${sc.name}`);
      assert.equal(zipRes.backendChanged, gitRes.backendChanged, `Git vs ZIP backendChanged parity for ${sc.name}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test('pinned backend modules and watcher generation guard prevent partial cache reload and cross-gen writes', async () => {
  // Static check: shared.mjs, watcher-core.js, and inject.js must not call delete require.cache
  for (const rel of ['sidecars/studio/server/shared.mjs', 'src/watcher-core.js', 'src/inject.js']) {
    const src = fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /delete\s+require\.cache/, `${rel} must not evict require.cache`);
  }

  // Long-lived process simulation: backend generation guard detects version & backend file drift
  const dir = makeTempDir('agy-cs-gen-guard-');
  try {
    fs.mkdirSync(path.join(dir, 'src', 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'styles'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
    fs.writeFileSync(path.join(dir, 'src', 'cdp.js'), '// cdp v2.6.0\n');
    fs.writeFileSync(path.join(dir, 'src', 'ui-runtime.js'), '// ui-runtime v2.6.0\n');
    fs.writeFileSync(path.join(dir, 'src', 'runtime', 'theme.js'), '// theme v2.6.0\n');
    const cfgPath = path.join(dir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION, palette: 'claude' }));

    const guard = cdp.createBackendGenerationGuard({ rootDir: dir, startupVersion: '2.6.0', configPath: cfgPath });
    assert.equal(guard.checkDrift(), false);
    assert.equal(guard.canWriteConfig(cfgPath), true);

    // Compatible existing runtime part edit does NOT trigger backend drift
    fs.writeFileSync(path.join(dir, 'src', 'runtime', 'theme.js'), '// theme edited\n');
    assert.equal(guard.checkDrift({ changedFilename: 'runtime/theme.js' }), false);
    assert.equal(guard.canWriteConfig(cfgPath), true);

    // Editing src/cdp.js (e.g. V2 requiring a new ui-runtime export) DOES trigger sticky drift
    fs.writeFileSync(path.join(dir, 'src', 'cdp.js'), 'const { brandNewV2Export } = require("./ui-runtime"); brandNewV2Export();\n');
    assert.equal(guard.checkDrift({ changedFilename: 'cdp.js' }), true);
    assert.equal(guard.isDrifted(), true);
    assert.equal(guard.getStatus().reason, 'backend_file_changed');
    assert.equal(guard.canWriteConfig(cfgPath), false);

    // P1-4: Joint updater + watcher lifecycle — pure UI version bump does NOT freeze watcher while Sidecar stays ready
    const jointDir = makeTempDir('agy-cs-joint-ui-');
    try {
      const pDir = path.join(jointDir, 'plugin');
      const dDir = path.join(jointDir, 'data');
      fs.mkdirSync(path.join(pDir, 'src', 'runtime'), { recursive: true });
      fs.mkdirSync(path.join(pDir, 'src', 'styles'), { recursive: true });
      fs.mkdirSync(path.join(pDir, 'sidecars', 'studio', 'ui', 'scripts'), { recursive: true });
      fs.mkdirSync(dDir, { recursive: true });
      fs.writeFileSync(path.join(pDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0', main: 'src/cdp.js' }));
      fs.writeFileSync(path.join(pDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.6.0' }));
      fs.writeFileSync(path.join(pDir, 'src', 'cdp.js'), '// cdp v2.6.0\n');
      fs.writeFileSync(path.join(pDir, 'src', 'runtime', 'theme.js'), '// theme v2.6.0\n');
      fs.writeFileSync(path.join(pDir, 'sidecars', 'studio', 'ui', 'scripts', 'tabs.js'), '// tabs v2.6.0\n');
      const jointCfg = path.join(dDir, 'config.json');
      fs.writeFileSync(jointCfg, JSON.stringify({ configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION, palette: 'claude' }));

      const jointGuard = cdp.createBackendGenerationGuard({ rootDir: pDir, startupVersion: '2.6.0', configPath: jointCfg });
      const uiOnlyZip = buildZip([
        { name: 'agy-claude-studio/package.json', data: JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/cdp.js' }) },
        { name: 'agy-claude-studio/plugin.json', data: JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0' }) },
        { name: 'agy-claude-studio/src/cdp.js', data: '// cdp v2.6.0\n' },
        { name: 'agy-claude-studio/src/runtime/theme.js', data: '// theme v2.7.0\n' },
        { name: 'agy-claude-studio/sidecars/studio/ui/scripts/tabs.js', data: '// tabs v2.7.0\n' },
      ]);
      const uiUpd = await performArchiveSelfUpdate({
        pluginDir: pDir,
        pluginDataDir: dDir,
        targetTag: 'v2.7.0',
        fetchFn: async (url) => (url.endsWith('.zip') ? { ok: true, status: 200, arrayBuffer: async () => uiOnlyZip } : { ok: false, status: 404 }),
        reinjectFn: async () => ({ ok: true }),
      });
      assert.equal(uiUpd.ok, true);
      assert.equal(uiUpd.needsRestart, false);
      assert.equal(jointGuard.checkDrift({ changedFilename: 'runtime/theme.js' }), false, 'pure UI version bump must not freeze watcher');
      assert.equal(jointGuard.canWriteConfig(jointCfg), true);

      // Adding a new Studio UI script or changing package.json runtime field DOES trigger drift
      fs.writeFileSync(path.join(pDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.7.0', main: 'src/entry-v2.js' }));
      assert.equal(jointGuard.checkDrift(), true);
      assert.equal(jointGuard.getStatus().reason, 'manifest_runtime_changed');
      assert.equal(jointGuard.canWriteConfig(jointCfg), false);
    } finally {
      fs.rmSync(jointDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P1-5: replacing only src/ai-translate-core.js without version bump triggers drift and never lazy-loads V2 into V1 process', () => {
  const tmp = makeTempDir('agy-cs-ai-core-pin-');
  try {
    const copyRel = (rel) => {
      const src = path.resolve(import.meta.dirname, '..', rel);
      const dst = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    };
    for (const rel of [
      'package.json',
      'plugin.json',
      'i18n-compat.json',
      'src/cdp.js',
      'src/inject.js',
      'src/ai-translate-core.js',
      'src/periodic-sync.js',
      'src/periodic-core.js',
      'src/i18n-sync.js',
      'src/i18n-locales.js',
      'src/i18n-core.js',
      'src/usage-core.js',
      'src/ui-runtime.js',
    ]) {
      copyRel(rel);
    }
    const probe = path.join(tmp, 'probe-ai.cjs');
    fs.writeFileSync(
      probe,
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "const cdp = require('./src/cdp.js');",
        "const inject = require('./src/inject.js');",
        "const guard = cdp.createBackendGenerationGuard({ rootDir: process.cwd() });",
        "const beforeDrift = guard.checkDrift();",
        "// Overwrite ONLY src/ai-translate-core.js (unchanged version) BEFORE first translate call",
        "fs.writeFileSync(path.join(process.cwd(), 'src/ai-translate-core.js'), 'throw new Error(\"V2_AI_CORE_LOADED_IN_V1\");\\n');",
        "const afterDrift = guard.checkDrift();",
        "const reason = guard.getStatus().reason;",
        "// Confirm cached module is pinned (require returns V1 exports, does not execute V2 disk file)",
        "const cached = require('./src/ai-translate-core.js');",
        "console.log(JSON.stringify({ beforeDrift, afterDrift, reason, hasTranslateText: typeof cached.translateText === 'function', hasHandle: typeof inject.handleThoughtTranslateBinding === 'function' }));",
      ].join('\n'),
      'utf8'
    );
    const parsed = JSON.parse(execFileSync(process.execPath, [probe], { cwd: tmp, encoding: 'utf8' }).trim());
    assert.equal(parsed.beforeDrift, false);
    assert.equal(parsed.afterDrift, true);
    assert.equal(parsed.reason, 'backend_file_changed');
    assert.equal(parsed.hasTranslateText, true);
    assert.equal(parsed.hasHandle, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('long-lived Sidecar child process stays pinned to V1 cdp.js even when V2 cdp.js on disk requires a missing ui-runtime export', () => {
  const tmp = makeTempDir('agy-cs-longlived-sidecar-');
  try {
    // Copy minimal plugin runtime layout needed by sidecars/studio/server/shared.mjs
    const copyRel = (rel) => {
      const src = path.resolve(import.meta.dirname, '..', rel);
      const dst = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    };
    for (const rel of [
      'package.json',
      'plugin.json',
      'i18n-compat.json',
      'src/cdp.js',
      'src/inject.js',
      'src/remove.js',
      'src/lifecycle.js',
      'src/notify-core.js',
      'src/ai-translate-core.js',
      'src/scripts-core.js',
      'src/periodic-sync.js',
      'src/periodic-core.js',
      'src/i18n-sync.js',
      'src/i18n-locales.js',
      'src/i18n-core.js',
      'src/usage-core.js',
      'src/ui-runtime.js',
      'sidecars/studio/server/shared.mjs',
    ]) {
      copyRel(rel);
    }
    const probeScript = path.join(tmp, 'probe.mjs');
    fs.writeFileSync(
      probeScript,
      [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "import { pathToFileURL } from 'node:url';",
        "const shared = await import(pathToFileURL(path.join(process.cwd(), 'sidecars/studio/server/shared.mjs')).href);",
        "const v1Ref = shared.cdp;",
        "const v1Ver = shared.cdp.PLUGIN_VERSION;",
        "// Overwrite src/cdp.js with a V2 file that throws on require due to missing export in old ui-runtime.js",
        "fs.writeFileSync(path.join(process.cwd(), 'src/cdp.js'), 'const { brandNewV2OnlyExport } = require(\"./ui-runtime.js\"); brandNewV2OnlyExport(); module.exports = { PLUGIN_VERSION: \"9.9.9\" };\\n');",
        "// Reading config via pinned shared.cdp continues working without reloading V2 cdp.js",
        "const cfg = shared.cdp.readConfig(path.join(process.cwd(), 'nonexistent-config.json'));",
        "console.log(JSON.stringify({ sameRef: shared.cdp === v1Ref, v1Ver, postVer: shared.cdp.PLUGIN_VERSION, hasPalette: Boolean(cfg.palette), hasHotReloadFn: 'refreshConfigModulesIfChanged' in shared }));",
      ].join('\n'),
      'utf8'
    );
    const out = execFileSync(process.execPath, [probeScript], { cwd: tmp, encoding: 'utf8' }).trim();
    const parsed = JSON.parse(out);
    assert.equal(parsed.sameRef, true);
    assert.equal(parsed.postVer, parsed.v1Ver);
    assert.equal(parsed.hasPalette, true);
    assert.equal(parsed.hasHotReloadFn, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Studio UI persistent pending-restart banner renders in all 5 locales, locks writes, and survives refreshStatus', async () => {
  const html = readStudioHtml();
  assert.ok(html.includes('id="restart-banner"'));
  assert.ok(html.includes('id="btn-restart-relaunch"'));

  // Minimal DOM harness running the real localization + settings-state + update-and-chrome + actions scripts
  const elements = new Map();
  function makeEl(id, tag = 'div') {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: id === 'restart-banner' || id === 'btn-header-upgrade' || id === 'reset-prompt',
      disabled: false,
      checked: false,
      value: '',
      textContent: '',
      innerHTML: '',
      title: '',
      style: {},
      children: [],
      childNodes: [],
      classList: {
        toggle(cls, force) {
          const on = force === undefined ? !classes.has(cls) : Boolean(force);
          if (on) classes.add(cls); else classes.delete(cls);
          return on;
        },
        add(cls) { classes.add(cls); },
        remove(cls) { classes.delete(cls); },
        contains(cls) { return classes.has(cls); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) { this.children.push(...nodes); this.childNodes.push(...nodes); },
      appendChild(node) { this.children.push(node); this.childNodes.push(node); return node; },
      addEventListener(ev, fn) { (listeners.get(ev) || listeners.set(ev, []).get(ev)).push(fn); },
      fire(ev, arg = {}) { for (const fn of listeners.get(ev) || []) fn({ currentTarget: el, target: el, ...arg }); },
      focus() {},
      querySelectorAll() { return []; },
      querySelector() { return null; },
    };
    elements.set(id, el);
    return el;
  }

  const shellEl = makeEl('studio-shell');
  for (const id of [
    'brand-title', 'meta-line', 'status-pill', 'status-dot', 'status-text', 'btn-header-upgrade',
    'tab-btn-chat', 'tab-btn-tools', 'tab-btn-settings',
    'restart-banner', 'restart-banner-title', 'restart-banner-desc', 'btn-restart-relaunch',
    'cdp-banner', 'cdp-banner-title', 'cdp-banner-desc', 'cdp-banner-meta', 'btn-relaunch',
    'btn-reinject', 'btn-remove', 'btn-reset', 'reset-prompt', 'reset-description', 'btn-reset-cancel', 'btn-reset-confirm', 'btn-refresh',
    'update-section', 'update-section-head', 'update-section-title', 'update-section-badge',
    'version-meta-k', 'version-meta-v', 'version-meta-sub', 'btn-check-update', 'btn-check-update-lbl', 'btn-self-update', 'btn-self-update-lbl',
    'prerelease-meta-title', 'prerelease-meta-desc', 'chk-receive-prerelease',
    'i18n-pack-meta-k', 'i18n-pack-meta-v', 'i18n-pack-meta-sub', 'btn-sync-i18n-pack', 'btn-sync-i18n-pack-lbl', 'btn-reset-i18n-pack', 'btn-reset-i18n-pack-lbl',
    'compat-meta-k', 'compat-meta-v', 'compat-meta-sub', 'btn-sync-compat', 'btn-sync-compat-lbl',
    'notify-section', 'notify-section-head', 'notify-section-body', 'overview-notify-card', 'ov-notify-head',
    'ov-notify-min-duration', 'btn-ov-notify-config', 'btn-ov-notify-test', 'ov-notify-toggle',
    'notify-enabled', 'notify-channel', 'notify-min-duration', 'notify-only-idle', 'notify-suppress-children',
    'notify-on-error', 'notify-skip-canceled', 'notify-include-summary', 'btn-notify-save', 'btn-notify-test',
    'sections', 'toast',
  ]) {
    makeEl(id);
  }
  const settingInput = makeEl('mock-setting-input', 'input');
  elements.get('sections').querySelectorAll = () => [settingInput];

  const apiCalls = [];
  const toasts = [];
  let notifyReads = 0;
  let aiTrReads = 0;
  let relaunchTriggered = 0;

  const doc = {
    documentElement: { lang: 'zh-CN', setAttribute() {}, getAttribute() { return null; }, style: {} },
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => (sel === '.studio-shell' ? shellEl : null),
    querySelectorAll: (sel) => (sel === '.actions button' ? [elements.get('btn-reinject'), elements.get('btn-remove')] : []),
    createElement: (tag) => makeEl(`dyn-${Math.random()}`, tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: txt }),
  };

  const scriptParts = ['ui/scripts/localization.js', 'ui/scripts/settings-state.js', 'ui/scripts/update-and-chrome.js', 'ui/scripts/actions.js']
    .map((rel) => fs.readFileSync(new URL(`../sidecars/studio/${rel}`, import.meta.url), 'utf8'));

  const ctx = vm.createContext({
    document: doc,
    URL,
    setTimeout,
    clearTimeout,
    window: {
      addEventListener() {},
      parent: null,
      sidecar: {
        async fetch(url, init) {
          apiCalls.push({ url, body: init?.body });
          if (url === '/api/self-update') {
            return Response.json({
              ok: true,
              filesUpdated: true,
              backendChanged: true,
              reinjectOk: true,
              needsRestart: true,
              version: '2.7.0',
              upgradeState: {
                phase: 'restart_required',
                runningVersion: '2.6.0',
                installedVersion: '2.7.0',
                backendChanged: true,
                reinjectOk: true,
                restartRequired: true,
                reason: 'backend_updated',
              },
            });
          }
          if (url === '/api/status') {
            return Response.json({
              ok: true,
              version: '2.6.0',
              installedVersion: '2.7.0',
              upgradeState: {
                phase: 'restart_required',
                runningVersion: '2.6.0',
                installedVersion: '2.7.0',
                backendChanged: true,
                reinjectOk: true,
                restartRequired: true,
                reason: 'backend_updated',
              },
              cdp: { canRelaunch: true },
            });
          }
          if (url === '/api/relaunch') {
            relaunchTriggered += 1;
            return Response.json({ ok: true });
          }
          return Response.json({ ok: false, reason: 'restart_required' });
        },
      },
    },
    loadActiveTab() { return 'settings'; },
    loadCollapsedGroups() { return new Set(); },
    syncHostThemeAttr() {},
    renderTabState() {},
    renderOverviewNotifyCard() {},
    renderSettingsRail() {},
    syncSettingsAccordionDom() {},
    renderForm() {},
    showToast(msg, kind) { toasts.push({ msg, kind }); },
    isAllowedParentOrigin() { return false; },
    getSettingDisplayName(k) { return k; },
    loadNotifyConfig() { notifyReads += 1; },
    loadAiTranslateConfig() { aiTrReads += 1; },
    aiTrState: { loaded: false, dirty: false },
  });

  vm.runInContext(
    scriptParts[0] + '\nfunction getT() { return TEXTS[currentConfig?.language || "zh-CN"] || TEXTS["zh-CN"]; }\n',
    ctx
  );
  for (const code of scriptParts.slice(1)) {
    vm.runInContext(code, ctx);
  }

  // Verify all 5 locales have complete pending-restart banner copy
  const allTexts = vm.runInContext('TEXTS', ctx);
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const t = allTexts[lang];
    assert.equal(typeof t.restartBannerTitle, 'function', `${lang}.restartBannerTitle`);
    assert.ok(t.restartBannerTitle('2.7.0').includes('2.7.0'), `${lang}.restartBannerTitle formats version`);
    assert.ok(t.restartBannerDesc && t.btnRestartHost && t.upgradeRestartLockedToast && t.upgradeInProgressToast, `${lang} restart copy`);
  }

  // Trigger self-update returning needsRestart: true
  await vm.runInContext(`
    lastUpdateCheck = { hasUpdate: true, latestVersion: '2.7.0', latestTag: 'v2.7.0', canAutoUpdate: true };
    triggerSelfUpdate({ canAutoUpdate: true, targetTag: 'v2.7.0', latestVersion: '2.7.0' });
  `, ctx);

  // Persistent banner is visible with localized title & hint
  const banner = elements.get('restart-banner');
  assert.equal(banner.hidden, false, 'restart banner must remain visible');
  assert.equal(elements.get('restart-banner-title').textContent, '已升级至 v2.7.0，待重启');
  assert.match(elements.get('restart-banner-desc').textContent, /插件管理/);
  assert.equal(elements.get('btn-restart-relaunch').textContent, '重启 Antigravity');
  assert.equal(elements.get('btn-header-upgrade').hidden, true, 'header upgrade pill hidden while pending restart');
  assert.equal(shellEl.getAttribute('data-restart-locked'), '1');
  assert.equal(settingInput.disabled, true, 'settings inputs locked in restart_required');
  assert.equal(elements.get('btn-reset').disabled, true, 'reset button locked');
  assert.equal(elements.get('btn-reinject').disabled, true, 'reinject button locked');

  // refreshStatus must NOT clobber restart_required or trigger background notify/AI config loads
  assert.equal(notifyReads, 0);
  assert.equal(aiTrReads, 0);

  // Attempting to save a setting while pending restart is blocked client-side without calling /api/config
  const callsBeforeSave = apiCalls.length;
  await vm.runInContext(`saveOne('palette', 'obsidian')`, ctx);
  assert.equal(apiCalls.length, callsBeforeSave, 'saveOne does not send /api/config when locked');
  assert.match(toasts.at(-1).msg, /待重启/);

  // Clicking the banner's one-click Restart button invokes /api/relaunch
  elements.get('btn-restart-relaunch').fire('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(relaunchTriggered, 1);

  // P2-4: Stale ready/updating status payload cannot clobber sticky restart_required metadata
  vm.runInContext(`
    applyUpgradeStatePatch({ phase: 'ready', runningVersion: '2.6.0', installedVersion: '2.6.0', reason: '' });
  `, ctx);
  const stAfterStale = vm.runInContext('upgradeState', ctx);
  assert.equal(stAfterStale.phase, 'restart_required');
  assert.equal(stAfterStale.installedVersion, '2.7.0');
  assert.equal(stAfterStale.reason, 'backend_updated');

  // P2-4: Dynamic script edit/delete buttons are locked when restart_required
  const scriptsList = makeEl('scripts-list');
  const dynEditBtn = makeEl('dyn-edit', 'button');
  dynEditBtn.setAttribute('data-script-write', '1');
  scriptsList.querySelectorAll = (sel) => (sel === 'button[data-script-write="1"]' ? [dynEditBtn] : []);
  vm.runInContext('renderPendingRestartState()', ctx);
  assert.equal(dynEditBtn.disabled, true);
  assert.equal(dynEditBtn.getAttribute('aria-disabled'), 'true');

  // P2-4: Async sync buttons stay disabled after finally when restart_required engages mid-flight
  vm.runInContext(`
    upgradeState = { phase: 'ready', runningVersion: '2.6.0', installedVersion: '2.6.0', restartRequired: false, updating: false };
    document.getElementById('btn-sync-i18n-pack').disabled = false;
    document.getElementById('btn-reset-i18n-pack').disabled = false;
    document.getElementById('btn-sync-compat').disabled = false;
  `, ctx);
  await vm.runInContext(`triggerSyncI18nPack('zh-CN')`, ctx);
  assert.equal(elements.get('btn-sync-i18n-pack').disabled, true, 'btn-sync-i18n-pack stays disabled after restart_required');
  vm.runInContext(`
    upgradeState = { phase: 'ready', runningVersion: '2.6.0', installedVersion: '2.6.0', restartRequired: false, updating: false };
    document.getElementById('btn-reset-i18n-pack').disabled = false;
  `, ctx);
  await vm.runInContext(`triggerResetI18nPack('zh-CN')`, ctx);
  assert.equal(elements.get('btn-reset-i18n-pack').disabled, true, 'btn-reset-i18n-pack stays disabled after restart_required');
  vm.runInContext(`
    upgradeState = { phase: 'ready', runningVersion: '2.6.0', installedVersion: '2.6.0', restartRequired: false, updating: false };
    document.getElementById('btn-sync-compat').disabled = false;
  `, ctx);
  await vm.runInContext(`triggerSyncCompat()`, ctx);
  assert.equal(elements.get('btn-sync-compat').disabled, true, 'btn-sync-compat stays disabled after restart_required');
});

test('cross-gen drift freeze allows read-only usageCacheLoad/listLocalConversations while blocking usageCacheSave and config writes in watcher-core and inject', async () => {
  // 1. Unit checks on inject.js drift allowlist & entry lifecycle predicates + readConfigReadOnly zero-write guarantee
  assert.equal(injectMod.isDriftAllowedReadOnlyAction('fileLinkAction'), true);
  assert.equal(injectMod.isDriftAllowedReadOnlyAction('usageCacheLoad'), true);
  assert.equal(injectMod.isDriftAllowedReadOnlyAction('listLocalConversations'), true);
  for (const blocked of ['usageCacheSave', 'translateText', 'syncPeriodicElements', '', undefined, null, '__proto__']) {
    assert.equal(injectMod.isDriftAllowedReadOnlyAction(blocked), false, `action ${String(blocked)} must not be drift-allowed`);
  }

  const lifecycleEntry = {
    bootstrapScriptId: 'b1',
    configScriptId: 'c1',
    session: { closed: false, async send() { return {}; }, async evaluate() { return {}; } },
  };
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: false }), true);
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: true }), true);
  await injectMod.unregisterPageScripts(lifecycleEntry);
  assert.equal(lifecycleEntry.retired, true);
  assert.equal(lifecycleEntry.driftUnregistered, true);
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: false }), false, 'mutating actions blocked after drift unregister');
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: true }), true, 'read-only actions allowed after drift unregister');
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: true, stopped: true }), false, 'stopped watcher blocks all actions');
  await injectMod.retirePageScripts(lifecycleEntry);
  assert.equal(lifecycleEntry.driftUnregistered, false);
  assert.equal(injectMod.isEntryActiveForBinding(lifecycleEntry, { allowDriftReadOnly: true }), false, 'retired-by-disable blocks even read-only actions');

  // Verify readConfigReadOnly never writes/migrates config.json even on legacy schema or missing file
  const roDir = makeTempDir('agy-cs-ro-cfg-');
  try {
    const missingCfg = path.join(roDir, 'missing.json');
    const missingRes = cdp.readConfigReadOnly(missingCfg);
    assert.equal(missingRes.homeLayout, cdp.DEFAULT_CONFIG.homeLayout);
    assert.equal(fs.existsSync(missingCfg), false, 'readConfigReadOnly must not create missing config');

    const legacyCfg = path.join(roDir, 'legacy.json');
    const legacyRaw = JSON.stringify({ configSchemaVersion: 1, homeLayout: 'studio', palette: 'claude' });
    fs.writeFileSync(legacyCfg, legacyRaw, 'utf8');
    const legacyRes = cdp.readConfigReadOnly(legacyCfg);
    assert.equal(legacyRes.homeLayout, 'studio');
    assert.equal(fs.readFileSync(legacyCfg, 'utf8'), legacyRaw, 'readConfigReadOnly must not rewrite legacy config');
  } finally {
    fs.rmSync(roDir, { recursive: true, force: true });
  }

  // 2. Unit check: handleThoughtTranslateBinding enforces canContinue TOCTOU guard and uses readConfigReadOnly
  {
    let allowTranslate = true;
    let evalCount = 0;
    let readConfigWritableCalls = 0;
    let readConfigRoCalls = 0;
    let releaseFrameTree;
    const frameTreeHeld = new Promise((r) => { releaseFrameTree = r; });
    const fakeSession = {
      on() {},
      async send(method) {
        if (method === 'Page.getFrameTree') {
          await frameTreeHeld;
          return { frameTree: { frame: { id: 'f1', loaderId: 'L1', url: 'https://127.0.0.1:43123/c/11111111-1111-4111-8111-111111111111' } } };
        }
        return {};
      },
      async evaluate() { evalCount += 1; return { result: { value: true } }; },
    };
    const fakeOrigin = {
      sameWorld: () => true,
      current: async () => true,
      evaluate: async () => { evalCount += 1; return { result: { value: true } }; },
    };
    const mockHost = {
      captureBindingDocument: async () => {
        await frameTreeHeld;
        return fakeOrigin;
      },
      readConfig: () => { readConfigWritableCalls += 1; return { thoughtTranslate: true }; },
      readConfigReadOnly: () => { readConfigRoCalls += 1; return { thoughtTranslate: true }; },
      isThoughtTranslateAllowed: () => true,
    };
    const pendingTranslate = injectMod.handleThoughtTranslateBinding(
      fakeSession,
      { action: 'translateText', requestId: 'req-tr-toctou', text: 'hello' },
      () => true,
      7,
      mockHost,
      { canContinue: () => allowTranslate }
    );
    allowTranslate = false; // Drift engages while captureBindingDocument is in flight
    releaseFrameTree();
    await pendingTranslate;
    assert.equal(evalCount, 0, 'translateText must not ack or reply when drift occurs during captureBindingDocument');
    assert.equal(readConfigWritableCalls, 0, 'translateText must not call writable readConfig');
    assert.equal(readConfigRoCalls, 0, 'translateText aborts before reading config when drift occurs mid-capture');
  }

  // 3. Unit check: handleFileMenuBinding invokes readConfigReadOnly against a migration-sensitive legacy config (zero writes)
  {
    const fmDir = makeTempDir('agy-cs-fm-ro-');
    try {
      const legacyFmCfg = path.join(fmDir, 'legacy-fm.json');
      const legacyFmRaw = JSON.stringify({ configSchemaVersion: 1, fileLinkContextMenu: false });
      fs.writeFileSync(legacyFmCfg, legacyFmRaw, 'utf8');
      const probeScript = path.join(fmDir, 'probe-fm-ro.cjs');
      fs.writeFileSync(
        probeScript,
        [
          `const cdp = require(${JSON.stringify(path.resolve(import.meta.dirname, '..', 'src', 'cdp.js'))});`,
          `(async () => {`,
          `  const events = new Map();`,
          `  const fakeSession = {`,
          `    on: (ev, cb) => events.set(ev, cb),`,
          `    send: async (method) => method === 'Page.getFrameTree'`,
          `      ? { frameTree: { frame: { id: 'f1', loaderId: 'L1', url: 'https://127.0.0.1:43123/c/11111111-1111-4111-8111-111111111111' } } }`,
          `      : {},`,
          `  };`,
          `  const trustedSource = cdp.trackBindingSource(fakeSession, {`,
          `    type: 'page',`,
          `    url: 'https://127.0.0.1:43123/c/11111111-1111-4111-8111-111111111111',`,
          `    title: 'Antigravity',`,
          `    webSocketDebuggerUrl: 'fixture',`,
          `  });`,
          `  events.get('Runtime.executionContextCreated')({ context: { id: 7, uniqueId: 'u-7', auxData: { isDefault: true, frameId: 'f1' } } });`,
          `  let readValue = null;`,
          `  await cdp.handleFileMenuBinding({`,
          `    msg: { action: 'fileLinkAction', requestId: 'req-fm-ro', mode: 'reveal', source: 'chat', uri: 'file:///C:/nonexistent' },`,
          `    session: fakeSession,`,
          `    executionContextId: 7,`,
          `    trustedSource,`,
          `    enabled: () => true,`,
          `    action: async (_msg, opts) => {`,
          `      readValue = opts.config();`,
          `      return { ok: false, reason: 'not-found' };`,
          `    },`,
          `  });`,
          `  console.log(JSON.stringify({ ok: Boolean(readValue && readValue.fileLinkContextMenu === false) }));`,
          `})();`,
        ].join('\n'),
        'utf8'
      );
      const out = JSON.parse(
        execFileSync(process.execPath, [probeScript], {
          encoding: 'utf8',
          env: { ...process.env, AGY_CLAUDE_STUDIO_CONFIG: legacyFmCfg },
        }).trim()
      );
      assert.equal(out.ok, true, 'handleFileMenuBinding must pass working read-only config reader');
      assert.equal(fs.readFileSync(legacyFmCfg, 'utf8'), legacyFmRaw, 'calling handleFileMenuBinding config() must never migrate/rewrite legacy config.json');
    } finally {
      fs.rmSync(fmDir, { recursive: true, force: true });
    }
  }

  // 4. End-to-end CDP WebSocket verification for BOTH watcher-core.js and inject.js watch()
  const runDriftBindingProbe = async (mode) => {
    const dir = makeTempDir(`agy-cs-drift-ro-${mode}-`);
    const sockets = new Set();
    const evalExprs = [];
    const registeredIds = new Set();
    const removedIds = new Set();
    let removeExprCount = 0;
    let initialApplyDone;
    const onInitialApplyDone = new Promise((r) => { initialApplyDone = r; });
    let holdFrameTreeForToctou = false;
    let frameTreeBlocked;
    const onFrameTreeBlocked = new Promise((r) => { frameTreeBlocked = r; });
    let releaseHeldFrameTree = null;
    let allScriptsUnregistered;
    const onAllScriptsUnregistered = new Promise((r) => { allScriptsUnregistered = r; });
    let activeSocket = null;

    const encodeWsTextFrame = (str) => {
      const payload = Buffer.from(str, 'utf8');
      const len = payload.length;
      let header;
      if (len < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x81;
        header[1] = len;
      } else if (len < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 126;
        header.writeUInt16BE(len, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(len), 2);
      }
      return Buffer.concat([header, payload]);
    };

    const sendEvent = (method, params) => {
      if (activeSocket && !activeSocket.destroyed) {
        activeSocket.write(encodeWsTextFrame(JSON.stringify({ method, params })));
      }
    };

    const pageUrl = 'https://127.0.0.1:43123/';
    const server = http.createServer((req, res) => {
      if (req.url === '/json/list') {
        const { port } = server.address();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{
          id: 'PAGE_FROZEN',
          type: 'page',
          title: 'Antigravity',
          url: pageUrl,
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/PAGE_FROZEN`,
        }]));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
      sockets.add(socket);
      activeSocket = socket;
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => sockets.delete(socket));

      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const b0 = buf[0];
          const b1 = buf[1];
          const opcode = b0 & 0x0f;
          const masked = (b1 & 0x80) !== 0;
          let payloadLen = b1 & 0x7f;
          let offset = 2;
          if (payloadLen === 126) {
            if (buf.length < 4) return;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
          } else if (payloadLen === 127) {
            if (buf.length < 10) return;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + payloadLen) return;
          let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
          if (masked) {
            const mask = buf.subarray(offset, offset + 4);
            const unmasked = Buffer.allocUnsafe(payloadLen);
            for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
            payload = unmasked;
          }
          buf = buf.subarray(offset + maskLen + payloadLen);
          if (opcode === 0x8) { socket.end(); return; }
          if (opcode === 0x1) {
            const msg = JSON.parse(payload.toString('utf8'));
            const replyMsg = (result) => {
              if (!socket.destroyed) {
                socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result })));
              }
            };
            if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
              const identifier = `reg-${msg.id}`;
              registeredIds.add(identifier);
              replyMsg({ identifier });
              continue;
            }
            if (msg.method === 'Page.removeScriptToEvaluateOnNewDocument') {
              const id = msg.params?.identifier;
              if (id) removedIds.add(id);
              replyMsg({});
              if (registeredIds.size > 0 && Array.from(registeredIds).every((rid) => removedIds.has(rid))) {
                allScriptsUnregistered();
              }
              continue;
            }
            if (msg.method === 'Page.getFrameTree') {
              const frameResult = { frameTree: { frame: { id: 'main-frame', loaderId: 'L1', url: pageUrl } } };
              if (holdFrameTreeForToctou) {
                holdFrameTreeForToctou = false;
                releaseHeldFrameTree = () => replyMsg(frameResult);
                frameTreeBlocked();
                continue;
              }
              replyMsg(frameResult);
              continue;
            }
            if (msg.method === 'Runtime.addBinding') {
              replyMsg({});
              sendEvent('Runtime.executionContextCreated', {
                context: { id: 7, uniqueId: 'u-7', auxData: { isDefault: true, frameId: 'main-frame' } },
              });
              continue;
            }
            if (msg.method === 'Runtime.evaluate') {
              const expr = String(msg.params?.expression || '');
              evalExprs.push(expr);
              if (expr === cdp.REMOVE_EXPRESSION) removeExprCount += 1;
              replyMsg({ result: { type: 'object', value: { status: 'ok', version: cdp.PLUGIN_VERSION } } });
              if (registeredIds.size >= 2) initialApplyDone();
              continue;
            }
            replyMsg({});
          }
        }
      });
    });

    const dataDir = path.join(dir, 'plugin_data');
    const appDataDir = path.join(dir, 'app_data');
    const convDir = path.join(appDataDir, 'conversations');
    const pluginCopyDir = path.join(dir, 'plugin');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(convDir, { recursive: true });

    const histId = '11111111-2222-4333-8444-555555555555';
    const localConvId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const blockedSaveId = '99999999-8888-4777-8666-555555555555';
    const usageCachePath = path.join(dataDir, 'usage-cache.json');
    const initialUsageCache = JSON.stringify({
      schemaVersion: 1,
      updatedAt: 1796600000000,
      conversations: {
        [histId]: {
          cascadeId: histId,
          stepCount: 10,
          summaryStepCount: 10,
          lastModifiedSec: 1796600000,
          subagent: false,
          calls: 5,
          days: { '2026-12-07': { calls: 5, input: 500, output: 100, cacheRead: 0, cacheWrite: 0, total: 600, hours: Array(24).fill(0), models: {} } },
        },
      },
      tombstones: {},
    });
    fs.writeFileSync(usageCachePath, initialUsageCache, 'utf8');
    fs.writeFileSync(path.join(convDir, `${localConvId}.db`), 'stub', 'utf8');

    const cfgPath = path.join(dataDir, 'config.json');
    const initialCfg = JSON.stringify({
      configSchemaVersion: cdp.CURRENT_CONFIG_SCHEMA_VERSION,
      homeLayout: 'studio',
      palette: 'claude',
    }, null, 2) + '\n';
    fs.writeFileSync(cfgPath, initialCfg, 'utf8');

    const hostCfgPath = path.join(dir, 'antigravity-config.json');
    fs.writeFileSync(hostCfgPath, JSON.stringify({ plugins: { 'agy-claude-studio': { enabled: true } } }), 'utf8');

    const srcRoot = path.resolve(import.meta.dirname, '..');
    const copyTree = (rel) => {
      const src = path.join(srcRoot, rel);
      const dst = path.join(pluginCopyDir, rel);
      const st = fs.statSync(src);
      if (st.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        for (const ent of fs.readdirSync(src)) copyTree(path.join(rel, ent));
      } else {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    };
    for (const rel of ['package.json', 'plugin.json', 'i18n-compat.json', 'locales', 'src']) {
      copyTree(rel);
    }

    const { spawn } = await import('node:child_process');
    let child = null;
    try {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const cdpPort = server.address().port;

      const runnerScript = path.join(dir, 'run-watcher.cjs');
      if (mode === 'watcher-core') {
        fs.writeFileSync(
          runnerScript,
          [
            `const watcherCore = require(${JSON.stringify(path.join(pluginCopyDir, 'src', 'watcher-core.js'))});`,
            `const cdp = require(${JSON.stringify(path.join(pluginCopyDir, 'src', 'cdp.js'))});`,
            `let ctrl = null;`,
            `(async () => {`,
            `  ctrl = await watcherCore.startWatchController({`,
            `    mode: 'test-drift-ro',`,
            `    rootDir: ${JSON.stringify(pluginCopyDir)},`,
            `    stateDir: ${JSON.stringify(dataDir)},`,
            `    logFile: ${JSON.stringify(path.join(dir, 'watch.log'))},`,
            `    antigravityConfigPath: ${JSON.stringify(hostCfgPath)},`,
            `    watchHostExit: false,`,
            `    installWatchdog: false,`,
            `    enableConsole: false,`,
            `    tickIntervalMs: 60000,`,
            `    updateConfigSetting: (k, v) => cdp.updateConfigSetting(k, v, ${JSON.stringify(cfgPath)}),`,
            `  });`,
            `  process.on('SIGTERM', async () => { await ctrl.stop({ removeFromPages: false }); process.exit(0); });`,
            `})();`,
          ].join('\n'),
          'utf8'
        );
      } else {
        fs.writeFileSync(
          runnerScript,
          [
            `const inject = require(${JSON.stringify(path.join(pluginCopyDir, 'src', 'inject.js'))});`,
            `inject.watch({ forceExitOnHostClose: false, startupGraceEnabled: false });`,
          ].join('\n'),
          'utf8'
        );
      }

      child = spawn(process.execPath, [runnerScript], {
        cwd: pluginCopyDir,
        env: {
          ...process.env,
          AG_CDP_PORT: String(cdpPort),
          AGY_CLAUDE_STUDIO_PLUGIN_DATA: dataDir,
          AGY_CLAUDE_STUDIO_STATE_DIR: dataDir,
          AGY_CLAUDE_STUDIO_CONFIG: cfgPath,
          AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG: hostCfgPath,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          AG_WATCH_POLL_MS: '60000',
        },
        stdio: 'ignore',
      });

      await Promise.race([
        onInitialApplyDone,
        new Promise((_, rej) => setTimeout(() => rej(new Error(`${mode} did not complete initial attach in time`)), 8000)),
      ]);
      assert.ok(registeredIds.size >= 2, `${mode}: initial attach must register bootstrap and config scripts`);

      // 1) TOCTOU test: send usageCacheSave BEFORE drift, hold Page.getFrameTree, trigger backend drift, then release
      holdFrameTreeForToctou = true;
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 7,
        payload: JSON.stringify({
          action: 'usageCacheSave',
          requestId: 'req-save-toctou-blocked',
          upsert: {
            [blockedSaveId]: {
              cascadeId: blockedSaveId,
              stepCount: 1,
              lastModifiedSec: 1796600999,
              calls: 1,
              days: { '2026-12-08': { calls: 1, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15, hours: Array(24).fill(0), models: {} } },
            },
          },
        }),
      });
      await Promise.race([
        onFrameTreeBlocked,
        new Promise((_, rej) => setTimeout(() => rej(new Error(`${mode} did not reach Page.getFrameTree for TOCTOU`)), 5000)),
      ]);

      // Mutate backend file while usageCacheSave is suspended in captureBindingDocument()
      fs.appendFileSync(path.join(pluginCopyDir, 'src', 'cdp.js'), '\n// simulated v2 backend update\n', 'utf8');
      releaseHeldFrameTree();

      // Deterministically wait for unregisterAttachedOnDrift() to remove all registered OnNewDocument scripts
      await Promise.race([
        onAllScriptsUnregistered,
        new Promise((_, rej) => setTimeout(() => rej(new Error(`${mode} did not unregister OnNewDocument scripts on drift`)), 5000)),
      ]);
      for (const rid of registeredIds) {
        assert.ok(removedIds.has(rid), `${mode}: script ${rid} must be removed on drift`);
      }

      // Replace config with a migration-sensitive legacy schema (v1) to prove read-only actions never rewrite config.json
      const legacyConfigRaw = JSON.stringify({ configSchemaVersion: 1, homeLayout: 'studio', palette: 'claude' });
      fs.writeFileSync(cfgPath, legacyConfigRaw, 'utf8');

      // 2) Post-unregister mutating actions (usageCacheSave & config write) remain strictly BLOCKED
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 7,
        payload: JSON.stringify({
          action: 'usageCacheSave',
          requestId: 'req-save-post-drift-blocked',
          upsert: {
            [blockedSaveId]: {
              cascadeId: blockedSaveId,
              stepCount: 2,
              lastModifiedSec: 1796601000,
              calls: 2,
              days: { '2026-12-08': { calls: 2, input: 20, output: 10, cacheRead: 0, cacheWrite: 0, total: 30, hours: Array(24).fill(0), models: {} } },
            },
          },
        }),
      });
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 7,
        payload: JSON.stringify({ key: 'palette', value: 'obsidian' }),
      });

      // 3) Read-only usageCacheLoad and listLocalConversations MUST still succeed even AFTER unregisterPageScripts set entry.retired = true
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 7,
        payload: JSON.stringify({ action: 'usageCacheLoad', requestId: 'req-load-drift-ok' }),
      });
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 7,
        payload: JSON.stringify({ action: 'listLocalConversations', requestId: 'req-list-drift-ok' }),
      });
      // 4) Untrusted executionContextId must still be rejected
      sendEvent('Runtime.bindingCalled', {
        name: cdp.SETTING_BINDING,
        executionContextId: 999,
        payload: JSON.stringify({ action: 'usageCacheLoad', requestId: 'req-load-untrusted' }),
      });

      for (let i = 0; i < 60; i++) {
        const hasLoad = evalExprs.some((e) => e.includes('req-load-drift-ok'));
        const hasList = evalExprs.some((e) => e.includes('req-list-drift-ok'));
        if (hasLoad && hasList) break;
        await new Promise((r) => setTimeout(r, 40));
      }

      const loadReply = evalExprs.find((e) => e.includes('req-load-drift-ok'));
      const listReply = evalExprs.find((e) => e.includes('req-list-drift-ok'));
      assert.ok(loadReply && loadReply.includes(histId), `${mode}: usageCacheLoad must succeed and return historical record after drift unregister`);
      assert.ok(listReply && listReply.includes(localConvId), `${mode}: listLocalConversations must succeed and return local files after drift unregister`);
      assert.equal(evalExprs.some((e) => e.includes('req-save-toctou-blocked')), false, `${mode}: in-flight TOCTOU usageCacheSave must be blocked`);
      assert.equal(evalExprs.some((e) => e.includes('req-save-post-drift-blocked')), false, `${mode}: post-drift usageCacheSave must be blocked`);
      assert.equal(evalExprs.some((e) => e.includes('req-load-untrusted')), false, `${mode}: untrusted context must remain blocked in drift freeze`);
      assert.equal(removeExprCount, 0, `${mode}: drift freeze must never run REMOVE_EXPRESSION`);
      assert.equal(fs.readFileSync(usageCachePath, 'utf8'), initialUsageCache, `${mode}: usage-cache.json must remain untouched when usageCacheSave is blocked`);
      assert.equal(fs.readFileSync(cfgPath, 'utf8'), legacyConfigRaw, `${mode}: legacy config.json must never be migrated/rewritten by read-only actions in drift freeze`);
    } finally {
      if (child && !child.killed) {
        try { child.kill('SIGTERM'); } catch {}
        await new Promise((r) => setTimeout(r, 150));
        try { child.kill('SIGKILL'); } catch {}
      }
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  await runDriftBindingProbe('watcher-core');
  await runDriftBindingProbe('inject');
});
