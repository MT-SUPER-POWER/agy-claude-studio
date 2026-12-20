import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const mascotCore = require('../src/mascot-core.js');
const crabAssets = require('../src/crab-assets.js');
const geminiMascotAssets = require('../src/gemini-mascot-assets.js');
const cdp = require('../src/cdp.js');

test('all 19 crab animations have matching body & ink PNG data URIs', () => {
  const keys = Object.keys(crabAssets.CRAB_SHEETS);
  assert.equal(keys.length, 19);
  for (const key of keys) {
    const sheet = crabAssets.CRAB_SHEETS[key];
    const url = crabAssets.CRAB_SHEET_URLS[key];
    assert.ok(sheet.frames >= 1 && sheet.still >= 0 && sheet.still < sheet.frames, `invalid sheet ${key}`);
    assert.ok(url && url.body.startsWith('data:image/png;base64,'), `missing body png for ${key}`);
    assert.ok(url && url.ink.startsWith('data:image/png;base64,'), `missing ink png for ${key}`);
  }
});

test('the offline Gemini asset comes from the version declared for development', () => {
  const pkg = require('../package.json');
  const name = '@mt-super-power/gemini-pixel-cat';
  const spec = pkg.devDependencies[name];
  assert.match(spec, /^github:MT-SUPER-POWER\/gemini-pixel-cat#v\d+\.\d+\.\d+$/);
  assert.equal(pkg.dependencies?.[name], undefined);
  const header = readFileSync(require.resolve('../src/gemini-mascot-assets.js'), 'utf8').split('\n')[0];
  assert.ok(header.includes(name + ' ' + spec.split('#')[1] + ' '));
});

test('Gemini keeps Clawd’s baseline with its own room for ears and tail', () => {
  assert.deepEqual(Object.keys(geminiMascotAssets).sort(), Object.keys(crabAssets.CRAB_SHEETS).sort());
  assert.equal(geminiMascotAssets.idle.box[1], crabAssets.CRAB_SHEETS.idle.box[1] - 3);
  for (const [key, sheet] of Object.entries(crabAssets.CRAB_SHEETS)) {
    const { box, frames, still } = geminiMascotAssets[key];
    assert.ok(frames >= 1 && still >= 0 && still < frames, key);
    assert.equal(box[1] + box[3], sheet.box[1] + sheet.box[3], key);
    assert.ok(box[0] >= 0 && box[1] >= 0 && box[0] + box[2] <= 52 && box[1] + box[3] <= 36, key);
    const [cw, ch] = mascotCore.cellSize({ box }, crabAssets.CRAB_GUTTER);
    const columns = sheet.columns || 8;
    assert.notEqual(geminiMascotAssets[key].body, crabAssets.CRAB_SHEET_URLS[key].body, key);
    for (const layer of ['body', 'ink']) {
      const url = geminiMascotAssets[key][layer];
      assert.match(url, /^data:image\/png;base64,/);
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
      assert.equal(bytes.readUInt32BE(16), columns * cw, key + ' ' + layer);
      assert.equal(bytes.readUInt32BE(20), Math.ceil(frames / columns) * ch, key + ' ' + layer);
    }
  }
});

test('Gemini is opt-in and existing mascot settings keep their meanings', () => {
  assert.equal(cdp.DEFAULT_CONFIG.mascot, 'crab');
  for (const mascot of ['crab', 'gemini', 'off']) {
    assert.equal(cdp.sanitizeConfig({ mascot }).mascot, mascot);
  }
  assert.equal(cdp.sanitizeConfig({ mascot: 'unknown' }).mascot, 'crab');
  const delta = cdp.buildRendererConfigDelta({ mascot: 'gemini' }, 'hash');
  assert.equal(delta.mascot, 'gemini');
  const bytes = Buffer.byteLength(cdp.encodeConfigScriptPayload(delta));
  assert.ok(bytes > 0 && bytes < 3072);
});

test('mascot state machine handles idle, sleep/wake, extras, moments, and reactions', () => {
  const t0 = 100000;
  const stage = mascotCore.freshStage(t0);
  const around = { extras: mascotCore.CRAB_EXTRAS, extrasAllowed: true, random: () => 0.5 };

  // Starts idle
  let pick = mascotCore.decideStage(stage, t0, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'idle');

  // After 35s (> EXTRA_MIN_MS + 0.5 * EXTRA_SPAN_MS = 30s), plays an idle extra
  pick = mascotCore.decideStage(stage, t0 + 35000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'idle-wave');
  assert.equal(pick.mode, 'once');
  mascotCore.finishStage(stage, 'idle-wave', t0 + 36000, () => 0.5);

  // After 60s of quiet, sleeps
  pick = mascotCore.decideStage(stage, t0 + mascotCore.SLEEP_AFTER_MS + 100, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'sleeping');

  // Thinking overrides sleep
  pick = mascotCore.decideStage(stage, t0 + 70000, { state: 'thinking', animation: 'thinking', priority: 6 }, around);
  assert.equal(pick.key, 'thinking');
  assert.equal(stage.asleep, false);

  // Attention moment queues behind higher priority error moment and promotes when error expires
  assert.equal(mascotCore.takeMoment(stage, 'error', t0 + 71000), true);
  assert.equal(mascotCore.takeMoment(stage, 'attention', t0 + 71500), false);
  assert.equal(stage.queued, 'attention');
  pick = mascotCore.decideStage(stage, t0 + 72000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'error');
  pick = mascotCore.decideStage(stage, t0 + 76000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'happy');
});

test('levelFromActiveInfo maps Antigravity trajectory states accurately', () => {
  assert.equal(mascotCore.levelFromActiveInfo(null).state, 'idle');
  assert.equal(mascotCore.levelFromActiveInfo({ isRunning: true, isThinking: true }).animation, 'thinking');
  assert.equal(mascotCore.levelFromActiveInfo({ isRunning: true, isThinking: false }).animation, 'typing');
  assert.equal(mascotCore.levelFromActiveInfo({ hasError: true, isRunning: true }).animation, 'error');
});

test('resolveEffectiveActiveInfo falls back to DOM running signal only when trajectory state lags', () => {
  assert.equal(mascotCore.resolveEffectiveActiveInfo(null, false), null);

  const fromNull = mascotCore.resolveEffectiveActiveInfo(null, true);
  assert.deepEqual(fromNull, { isRunning: true, isThinking: true, hasError: false });
  assert.equal(mascotCore.levelFromActiveInfo(fromNull).animation, 'thinking');

  const knownError = { cascadeId: 'c1', isRunning: false, isThinking: false, hasError: true };
  assert.equal(mascotCore.resolveEffectiveActiveInfo(knownError, true), knownError);
  assert.equal(mascotCore.levelFromActiveInfo(mascotCore.resolveEffectiveActiveInfo(knownError, true)).animation, 'error');
  assert.equal(mascotCore.levelFromActiveInfo(mascotCore.resolveEffectiveActiveInfo(knownError, false)).animation, 'error');

  const liveTyping = { isRunning: true, isThinking: false, hasError: false };
  assert.equal(mascotCore.resolveEffectiveActiveInfo(liveTyping, true), liveTyping);
  assert.equal(mascotCore.levelFromActiveInfo(mascotCore.resolveEffectiveActiveInfo(liveTyping, true)).animation, 'typing');
});
