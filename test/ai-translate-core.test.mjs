import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiTranslateCore = require('../src/ai-translate-core.js');
const cdp = require('../src/cdp.js');
const {
  readStudioHtml,
  getAiTranslateConfigApi,
  saveAiTranslateConfigApi,
  testAiTranslateApi,
} = await import('../sidecars/studio/main.mjs');

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-ai-tr-test-'));
  return fs.realpathSync.native(dir);
}

test('isolated ai-translate.json storage, masking, and env fallback never leak plaintext key', () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();

    // Default read when file does not exist
    const initial = aiTranslateCore.readAiTranslateConfig(dir);
    assert.equal(initial.apiKey, '');
    assert.equal(initial.model, 'gemma-4-26b-a4b-it');
    assert.equal(initial.fallbackModel, 'gemma-4-31b-it');
    assert.equal(initial.longTextModel, 'gemini-3.5-flash-lite');
    assert.equal('autoTranslateThoughts' in initial, false);

    // Env fallback
    const envPublic = aiTranslateCore.toPublicAiTranslateConfig(initial, {
      GEMINI_API_KEY: 'AIzaSyEnvSecretKeyValue9876',
    });
    assert.equal(envPublic.hasKey, true);
    assert.equal(envPublic.hasEnvKey, true);
    assert.equal(envPublic.keyMasked, 'AIzaSy••••9876');
    assert.equal('apiKey' in envPublic, false);

    // Write config and verify config.json is untouched (dead autoTranslateThoughts is ignored)
    const saved = aiTranslateCore.writeAiTranslateConfig(dir, {
      apiKey: 'AIzaSyTestSecretKeyValue1234',
      model: 'gemma-4-31b-it',
      autoTranslateThoughts: true,
    });
    assert.equal(fs.existsSync(path.join(dir, 'ai-translate.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'config.json')), false);
    assert.equal(saved.config.apiKey, 'AIzaSyTestSecretKeyValue1234');

    const pub = aiTranslateCore.toPublicAiTranslateConfig(saved.config, {
      GEMINI_API_KEY: 'AIzaSyEnvSecretKeyValue9876',
    });
    assert.equal(pub.hasKey, true);
    assert.equal(pub.hasEnvKey, false);
    assert.equal(pub.keyMasked, 'AIzaSy••••1234');
    assert.equal(pub.model, 'gemma-4-31b-it');
    assert.equal('autoTranslateThoughts' in pub, false);
    assert.equal('apiKey' in pub, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('translateText handles empty text, 12000-char truncation, x-goog-api-key header, and Gemma4-compatible prompt', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls++;
      return { ok: true, json: async () => ({}) };
    };

    const emptyRes = await aiTranslateCore.translateText({
      text: '   ',
      pluginDataDir: dir,
      fetchImpl: mockFetch,
    });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.translatedText, '');
    assert.equal(fetchCalls, 0);

    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyHeaderTestKey0001' });

    const capturedRequests = [];
    const captureFetch = async (url, opts) => {
      capturedRequests.push({ url, opts, body: JSON.parse(opts.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: `已截断并翻译-${capturedRequests.length}` }] } }],
        }),
      };
    };

    const longInput = 'A'.repeat(13500);
    const res = await aiTranslateCore.translateText({
      text: longInput,
      targetLang: 'zh-CN',
      scene: 'long',
      pluginDataDir: dir,
      fetchImpl: captureFetch,
      env: {},
    });

    assert.equal(res.ok, true);
    assert.equal(res.provider, 'ai-studio');
    assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(res.truncated, true);
    assert.equal(res.originalLength, 13500);
    assert.equal(res.translatedLength, 12000);
    assert.equal(res.chunkCount, 3);
    assert.equal(capturedRequests.length, 3);
    assert.equal(res.translatedText.split('\n\n').length, 3);

    let totalSourceChars = 0;
    for (const req of capturedRequests) {
      assert.equal(req.url.includes('AIzaSyHeaderTestKey0001'), false);
      assert.equal(
        req.url,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
      );
      assert.equal(req.opts.headers['x-goog-api-key'], 'AIzaSyHeaderTestKey0001');
      assert.equal('systemInstruction' in req.body, false);
      assert.equal(req.body.generationConfig.temperature, 0.2);
      const promptText = req.body.contents[0].parts[0].text;
      const aMatch = promptText.match(/A+/);
      assert.ok(aMatch && aMatch[0].length <= aiTranslateCore.CHUNK_SPLIT_THRESHOLD_CHARS);
      totalSourceChars += aMatch[0].length;
    }
    assert.equal(totalSourceChars, 12000, 'truncated chunks must sum to exactly 12,000 chars');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('translateText falls back across model chain on 429/5xx and finally to google-gtx', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyFallbackKey1111' });

    const calledUrls = [];
    const fallbackFetch = async (url) => {
      calledUrls.push(url);
      if (url.includes('gemma-4-26b-a4b-it')) {
        return { ok: false, status: 429, json: async () => ({}) };
      }
      if (url.includes('gemma-4-31b-it')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: '备选模型降级成功' }] } }],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const aiFallbackRes = await aiTranslateCore.translateText({
      text: 'Checking model fallback chain.',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: fallbackFetch,
      env: {},
    });
    assert.equal(aiFallbackRes.ok, true);
    assert.equal(aiFallbackRes.provider, 'ai-studio');
    assert.equal(aiFallbackRes.modelUsed, 'gemma-4-31b-it');
    assert.equal(aiFallbackRes.translatedText, '备选模型降级成功');
    assert.match(aiFallbackRes.fallbackReason, /gemma-4-26b-a4b-it:http_429/);
    assert.equal(calledUrls.length, 2);

    // When fallbackModel is explicitly disabled (''), never silently invoke another AI model (like longTextModel)
    const noFallbackUrls = [];
    const noFallbackRes = await aiTranslateCore.translateText({
      text: 'No silent AI fallback.',
      scene: 'thought',
      pluginDataDir: dir,
      configOverride: { model: 'gemma-4-26b-a4b-it', fallbackModel: '', longTextModel: 'gemini-3.5-flash-lite' },
      fetchImpl: async (url) => {
        noFallbackUrls.push(url);
        if (url.startsWith('https://generativelanguage.googleapis.com/')) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => [[['直接谷歌兜底', 'No silent AI fallback.', null, null, 1]]],
        };
      },
      env: {},
    });
    assert.equal(noFallbackRes.ok, true);
    assert.equal(noFallbackRes.provider, 'google-gtx');
    assert.equal(noFallbackUrls.filter((u) => u.includes('generativelanguage.googleapis.com')).length, 1);
    assert.equal(noFallbackUrls.some((u) => u.includes('gemini-3.5-flash-lite')), false);
    assert.equal(noFallbackUrls.some((u) => u.includes('gemma-4-31b-it')), false);

    // All AI models fail -> smooth fallback to google-gtx
    const gtxUrls = [];
    const allFailFetch = async (url) => {
      gtxUrls.push(url);
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        return { ok: false, status: 429, json: async () => ({}) };
      }
      if (url.startsWith('https://translate.googleapis.com/translate_a/single')) {
        return {
          ok: true,
          status: 200,
          json: async () => [[['谷歌免登降级译文', 'All models failed.', null, null, 1]]],
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const gtxRes = await aiTranslateCore.translateText({
      text: 'All models failed.',
      targetLang: 'zh-CN',
      pluginDataDir: dir,
      fetchImpl: allFailFetch,
      env: {},
    });
    assert.equal(gtxRes.ok, true);
    assert.equal(gtxRes.provider, 'google-gtx');
    assert.equal(gtxRes.modelUsed, 'google-gtx');
    assert.equal(gtxRes.translatedText, '谷歌免登降级译文');
    assert.match(gtxRes.fallbackReason, /http_429/);
    assert.equal(gtxUrls.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('translateText deduplicates concurrent requests and uses LRU cache (max 200)', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyCacheKey2222' });

    let fetchCount = 0;
    const slowFetch = async () => {
      fetchCount++;
      await new Promise((r) => setTimeout(r, 25));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: `译文-${fetchCount}` }] } }],
        }),
      };
    };

    const [a, b] = await Promise.all([
      aiTranslateCore.translateText({ text: 'Concurrent test', pluginDataDir: dir, fetchImpl: slowFetch, env: {} }),
      aiTranslateCore.translateText({ text: 'Concurrent test', pluginDataDir: dir, fetchImpl: slowFetch, env: {} }),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(a.translatedText, '译文-1');
    assert.equal(b.translatedText, '译文-1');

    const cachedRes = await aiTranslateCore.translateText({
      text: 'Concurrent test',
      pluginDataDir: dir,
      fetchImpl: slowFetch,
      env: {},
    });
    assert.equal(fetchCount, 1);
    assert.equal(cachedRes.cached, true);
    assert.equal(cachedRes.translatedText, '译文-1');

    // Fill 200 more entries to evict 'Concurrent test'
    for (let i = 0; i < 200; i++) {
      await aiTranslateCore.translateText({
        text: `Item-${i}`,
        pluginDataDir: dir,
        fetchImpl: slowFetch,
        env: {},
      });
    }
    assert.equal(fetchCount, 201);

    const afterEvict = await aiTranslateCore.translateText({
      text: 'Concurrent test',
      pluginDataDir: dir,
      fetchImpl: slowFetch,
      env: {},
    });
    assert.equal(fetchCount, 202);
    assert.equal(afterEvict.cached, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sidecar AI translate APIs read, save, clear, and test with unsaved override', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();

    const read1 = getAiTranslateConfigApi({ dataDir: dir, env: {} });
    assert.equal(read1.ok, true);
    assert.equal(read1.config.hasKey, false);
    assert.equal(read1.models.length, 4);

    const saved1 = saveAiTranslateConfigApi(
      { apiKey: 'AIzaSySidecarSecret7777', model: 'gemma-4-31b-it', autoTranslateThoughts: true },
      { dataDir: dir, env: {} }
    );
    assert.equal(saved1.ok, true);
    assert.equal(saved1.config.hasKey, true);
    assert.equal(saved1.config.keyMasked, 'AIzaSy••••7777');
    assert.equal(saved1.config.model, 'gemma-4-31b-it');
    assert.equal('autoTranslateThoughts' in saved1.config, false);
    assert.equal('apiKey' in saved1.config, false);

    // Updating model without apiKey preserves existing key
    const saved2 = saveAiTranslateConfigApi(
      { longTextModel: 'gemini-3.1-flash-lite' },
      { dataDir: dir, env: {} }
    );
    assert.equal(saved2.config.hasKey, true);
    assert.equal(saved2.config.keyMasked, 'AIzaSy••••7777');
    assert.equal(saved2.config.longTextModel, 'gemini-3.1-flash-lite');

    // Test endpoint with unsaved temporary key & model
    let usedHeaderKey = '';
    let usedUrl = '';
    const testRes = await testAiTranslateApi(
      { apiKey: 'AIzaSyTempUnsaved8888', model: 'gemini-3.5-flash-lite' },
      {
        dataDir: dir,
        env: {},
        language: 'zh-CN',
        fetchImpl: async (url, opts) => {
          usedUrl = url;
          usedHeaderKey = opts.headers['x-goog-api-key'];
          return {
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [{ content: { parts: [{ text: '检查旧版伴生资源后确认仅图标文件仍为安装器构建脚本所需。' }] } }],
            }),
          };
        },
      }
    );
    assert.equal(testRes.ok, true);
    assert.equal(testRes.provider, 'ai-studio');
    assert.equal(testRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(usedHeaderKey, 'AIzaSyTempUnsaved8888');
    assert.match(usedUrl, /gemini-3\.5-flash-lite:generateContent/);
    assert.equal(typeof testRes.sampleOriginal, 'string');
    assert.equal(testRes.sampleTranslated, '检查旧版伴生资源后确认仅图标文件仍为安装器构建脚本所需。');

    // Stored key remains unchanged after temp test
    const readAfterTest = getAiTranslateConfigApi({ dataDir: dir, env: {} });
    assert.equal(readAfterTest.config.keyMasked, 'AIzaSy••••7777');

    // clearKey: true wipes stored key
    const cleared = saveAiTranslateConfigApi({ clearKey: true }, { dataDir: dir, env: {} });
    assert.equal(cleared.config.hasKey, false);
    assert.equal(cleared.config.keyMasked, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cdp.js schema & REMOVE_EXPRESSION and build-installer.mjs whitelist include thoughtTranslate', () => {
  assert.equal(cdp.DEFAULT_CONFIG.thoughtTranslate, true);
  assert.equal(cdp.CONFIG_VALIDATORS.thoughtTranslate, 'boolean');
  assert.equal(cdp.DEFAULT_CONFIG.thoughtAutoTranslate, false, 'default thought translation mode must be on-demand (manual)');
  assert.equal(cdp.CONFIG_VALIDATORS.thoughtAutoTranslate, 'boolean');
  assert.equal(cdp.DEFAULT_CONFIG.thoughtAutoExpand, true);
  assert.equal(cdp.CONFIG_VALIDATORS.thoughtAutoExpand, 'boolean');
  assert.equal(cdp.sanitizeConfig({}).thoughtAutoTranslate, false);
  assert.equal(cdp.sanitizeConfig({}).thoughtAutoExpand, true);
  assert.equal(cdp.sanitizeConfig({ thoughtAutoExpand: false }).thoughtAutoExpand, false);

  // Schema v2 -> v3 migration: reset inactive default thoughtAutoTranslate:true on stable channel,
  // while preserving explicit choice for beta users (receivePrerelease:true).
  const stableUpgrade = cdp.upgradePersistedConfig({
    configSchemaVersion: 2,
    receivePrerelease: false,
    thoughtTranslate: true,
    thoughtAutoTranslate: true,
  });
  assert.equal(stableUpgrade.config.thoughtAutoTranslate, false, 'stable upgrade must not silently enable auto-translate');
  const betaUpgrade = cdp.upgradePersistedConfig({
    configSchemaVersion: 2,
    receivePrerelease: true,
    thoughtTranslate: true,
    thoughtAutoTranslate: true,
  });
  assert.equal(betaUpgrade.config.thoughtAutoTranslate, true, 'beta upgrade must preserve user auto-translate preference');
  assert.equal(cdp.REMOVE_EXPRESSION.includes('.ag-cs-thought-tr-btn'), true);
  assert.equal(cdp.REMOVE_EXPRESSION.includes('.ag-cs-thought-tr-box'), true);
  assert.equal(cdp.REMOVE_EXPRESSION.includes('.ag-cs-thought-orig-hidden'), true);

  const buildInstallerSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'scripts', 'build-installer.mjs'),
    'utf8'
  );
  assert.equal(buildInstallerSrc.includes("'ai-translate-core.js'"), true);

  const studioHtml = readStudioHtml();
  const autoExpandMatches = studioHtml.match(/thoughtAutoExpand:\s*\[/g) || [];
  assert.equal(autoExpandMatches.length, 5, 'thoughtAutoExpand should be localized in all 5 languages');
  assert.equal(studioHtml.includes("'thoughtAutoExpand'"), true);
});

test('translateText strips thought:true reasoning parts and sends thinkingConfig with 400 retry', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyThoughtTest9999', model: 'gemma-4-26b-a4b-it' });

    const seenBodies = [];
    let attempt = 0;
    const mockFetch = async (_url, opts) => {
      attempt++;
      seenBodies.push(JSON.parse(opts.body));
      if (attempt === 1) {
        // Simulate endpoint rejecting thinkingConfig with 400 -> should retry without it
        return { ok: false, status: 400, json: async () => ({ error: { message: 'unsupported thinkingConfig' } }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: '* Source text: "Hello"\n* Target language: Simplified Chinese' },
                  { text: '初始化序列已完成。' },
                ],
              },
            },
          ],
        }),
      };
    };

    const res = await aiTranslateCore.translateText({
      text: 'Initialization sequence complete.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetch,
      env: {},
    });

    assert.equal(res.ok, true);
    assert.equal(res.provider, 'ai-studio');
    assert.equal(res.modelUsed, 'gemma-4-26b-a4b-it');
    assert.equal(res.translatedText, '初始化序列已完成。');
    assert.equal(seenBodies.length, 2);
    assert.deepEqual(seenBodies[0].generationConfig.thinkingConfig, {
      includeThoughts: false,
      thinkingLevel: 'MINIMAL',
    });
    assert.equal('thinkingConfig' in seenBodies[1].generationConfig, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('customPrompt stays optional (0 extra rules when blank) and participates in cache key', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyPromptKey0001' });

    const seenPrompts = [];
    const mockFetch = async (_url, opts) => {
      const b = JSON.parse(opts.body);
      seenPrompts.push(b.contents[0].parts[0].text);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: `译文-${seenPrompts.length}` }] } }],
        }),
      };
    };

    const r1 = await aiTranslateCore.translateText({
      text: 'Evaluate ergonomics and trade-offs.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetch,
      env: {},
    });
    assert.equal(r1.ok, true);
    assert.equal(seenPrompts[0].includes('User style/glossary preference'), false);

    saveAiTranslateConfigApi(
      { customPrompt: 'Render ergonomics as 交互手感' },
      { dataDir: dir, env: {} }
    );
    const readCfg = getAiTranslateConfigApi({ dataDir: dir, env: {} });
    assert.equal(readCfg.config.customPrompt, 'Render ergonomics as 交互手感');

    const r2 = await aiTranslateCore.translateText({
      text: 'Evaluate ergonomics and trade-offs.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetch,
      env: {},
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.cached, false);
    assert.equal(r2.translatedText, '译文-2');
    assert.equal(seenPrompts[1].includes('User style/glossary preference: Render ergonomics as 交互手感'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractThoughtSourceText avoids cloneNode and getThoughtSourceSnapshot invalidates its source cache on subtree changes', () => {
  const runtimeSrc = cdp.readRuntimeBundle();
  const cacheDeclStart = runtimeSrc.indexOf('let thoughtSourceCache = new WeakMap();');
  const cacheDeclEnd = runtimeSrc.indexOf('const THOUGHT_AUTO_STABLE_MS');
  const hashStart = runtimeSrc.indexOf('function hashThoughtText(');
  const hashEnd = runtimeSrc.indexOf('function hydrateThoughtTranslateCache(');
  const extractStart = runtimeSrc.indexOf('function readThoughtNodeText(');
  const extractEnd = runtimeSrc.indexOf('function formatThoughtProviderBadge(');
  assert.ok(cacheDeclStart > 0 && cacheDeclEnd > cacheDeclStart);
  assert.ok(hashStart > 0 && hashEnd > hashStart);
  assert.ok(extractStart > 0 && extractEnd > extractStart);

  const slice = [
    runtimeSrc.slice(cacheDeclStart, cacheDeclEnd),
    runtimeSrc.slice(hashStart, hashEnd),
    runtimeSrc.slice(extractStart, extractEnd),
    '({ extractThoughtSourceText, getThoughtSourceSnapshot, hashThoughtText })',
  ].join('\n');
  const pending = [];
  const observed = new Map();
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(root, options) { observed.set(root, { ...options }); }
    takeRecords() { return pending.splice(0); }
  }
  const api = vm.runInNewContext(slice, { MutationObserver });

  function makeNode(tag, children = [], textValue = null) {
    if (tag === '#text') {
      return { nodeType: 3, nodeValue: textValue };
    }
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      childNodes: [],
      children: [],
      get childElementCount() {
        return this.children.length;
      },
      querySelectorAll(selector) {
        const tags = new Set(selector.toUpperCase().split(','));
        const out = [];
        const walk = (n) => {
          for (const ch of n._rawChildren || n.children || []) {
            if (tags.has(ch.tagName)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      cloneNode() {
        throw new Error('extractThoughtSourceText must never call cloneNode');
      },
      get textContent() {
        return this.childNodes
          .map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent))
          .join('');
      },
    };
    for (const c of children) {
      el.childNodes.push(c);
      c.parentNode = el;
      if (c.nodeType === 1) el.children.push(c);
    }
    return el;
  }
  const txt = (s) => makeNode('#text', [], s);

  const mdRoot = makeNode('div', [
    makeNode('style', [txt('.x { color: red; }')]),
    makeNode('p', [
      txt('Check '),
      makeNode('code', [txt('foo()')]),
      txt(' and '),
      makeNode('code', [txt('`bar`')]),
      makeNode('script', [txt('ignored()')]),
    ]),
    makeNode('ul', [
      makeNode('li', [makeNode('p', [txt('Nested item')])]),
      makeNode('li', [txt('Direct '), makeNode('code', [txt('baz')])]),
    ]),
    makeNode('pre', [makeNode('code', [txt('const x = 1;')])]),
  ]);

  let childrenReads = 0;
  const origChildren = mdRoot.children;
  mdRoot._rawChildren = origChildren;
  Object.defineProperty(mdRoot, 'childElementCount', {
    get() {
      return origChildren.length;
    },
  });
  Object.defineProperty(mdRoot, 'children', {
    get() {
      childrenReads += 1;
      return origChildren;
    },
  });

  const snap1 = api.getThoughtSourceSnapshot(mdRoot);
  assert.equal(
    snap1.text,
    'Check `foo()` and `bar`\n\nNested item\n\nDirect `baz`\n\nconst x = 1;'
  );
  assert.equal(snap1.hash, api.hashThoughtText(snap1.text));
  assert.equal(childrenReads, 1);

  assert.deepEqual(observed.get(mdRoot), { subtree: true, childList: true, characterData: true });
  // Cache hit: no source mutation and no recursive JS extraction.
  const snap2 = api.getThoughtSourceSnapshot(mdRoot);
  assert.deepEqual(snap2, snap1);
  assert.equal(childrenReads, 1, 'cached snapshot must not re-walk DOM children');

  // Cache invalidates when textContent mutates (streaming append).
  const pNew = makeNode('p', [txt('Appended line')]);
  mdRoot.childNodes.push(pNew);
  origChildren.push(pNew);
  pending.push({ target: mdRoot });
  const snap3 = api.getThoughtSourceSnapshot(mdRoot);
  assert.equal(
    snap3.text,
    'Check `foo()` and `bar`\n\nNested item\n\nDirect `baz`\n\nconst x = 1;\n\nAppended line'
  );
  assert.notEqual(snap3.hash, snap1.hash);
  assert.equal(childrenReads, 2, 'mutated textContent triggers fresh extraction');

  // Structural change under identical textContent (<p>foo</p> -> <p><code>foo</code></p>) must bust cache.
  const structRoot = makeNode('div', [makeNode('p', [txt('foo')])]);
  const s1 = api.getThoughtSourceSnapshot(structRoot);
  assert.equal(s1.text, 'foo');
  const pEl = structRoot.children[0];
  pEl.childNodes = [makeNode('code', [txt('foo')])];
  pEl.children = [...pEl.childNodes];
  assert.equal(structRoot.textContent, 'foo');
  pending.push({ target: pEl });
  const s2 = api.getThoughtSourceSnapshot(structRoot);
  assert.equal(s2.text, '`foo`');
  assert.notEqual(s2.hash, s1.hash);

  // Nested siblings reorder under one wrapper. Raw text, top-level child count and
  // totals of each tag stay identical, but the inline vs. preformatted payload changes.
  const inline = makeNode('p', [makeNode('code', [txt('same')])]);
  const pre = makeNode('pre', [makeNode('code', [txt('same')])]);
  const wrap = makeNode('div', [inline, pre]);
  const orderRoot = makeNode('div', [wrap]);
  const before = api.getThoughtSourceSnapshot(orderRoot);
  wrap.children.reverse();
  wrap.childNodes.reverse();
  assert.equal(orderRoot.textContent, 'samesame');
  pending.push({ target: wrap });
  const after = api.getThoughtSourceSnapshot(orderRoot);
  assert.equal(before.text, '`same`\n\nsame');
  assert.equal(after.text, 'same\n\n`same`');
  assert.notEqual(after.hash, before.hash);

  // Same raw "abc", same P,P sequence and count, different paragraph boundary.
  const a = txt('a'), bc = txt('bc');
  const boundary = makeNode('div', [makeNode('p', [a]), makeNode('p', [bc])]);
  const first = api.getThoughtSourceSnapshot(boundary);
  a.nodeValue = 'ab';
  bc.nodeValue = 'c';
  pending.push({ target: a }, { target: bc });
  const second = api.getThoughtSourceSnapshot(boundary);
  assert.equal(first.text, 'a\n\nbc');
  assert.equal(second.text, 'ab\n\nc');
  assert.notEqual(first.hash, second.hash);

  // Fallback non-block extraction collapses excess newlines and strips style/script.
  const fallbackRoot = makeNode('div', [
    txt('Alpha '),
    makeNode('code', [txt('beta')]),
    txt('\r\n\r\n\r\n\r\nGamma'),
    makeNode('style', [txt('hidden')]),
  ]);
  assert.equal(api.extractThoughtSourceText(fallbackRoot), 'Alpha `beta`\n\nGamma');
});

test('google-gtx uses POST form body with omit credentials and chunks long text safely', async () => {
  const dir = makeTempDir();
  try {
    const calls = [];
    const p1 = 'Paragraph one. ' + 'alpha '.repeat(550);
    const p2 = 'Paragraph two. ' + 'beta '.repeat(550);
    const longText = `${p1}\n\n${p2}`;
    assert.ok(longText.length > 4200, 'test fixture must exceed single-chunk limit');

    const res = await aiTranslateCore.translateText({
      text: longText,
      targetLang: 'zh-CN',
      pluginDataDir: dir,
      env: {},
      fetchImpl: async (url, opts) => {
        assert.ok(url.startsWith('https://translate.googleapis.com/translate_a/single'));
        assert.equal(url.includes('&q='), false, 'must not place q in GET query string');
        assert.equal(opts?.method, 'POST');
        assert.equal(opts?.credentials, 'omit');
        assert.match(String(opts?.headers?.['Content-Type'] || ''), /application\/x-www-form-urlencoded/);
        const q = new URLSearchParams(opts.body).get('q') || '';
        calls.push(q);
        return {
          ok: true,
          status: 200,
          json: async () => [[[`译块${calls.length}`, q, null, null, 1]]],
        };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.provider, 'google-gtx');
    assert.equal(calls.length, 2, 'long text > 4200 chars must split into 2 POST chunks');
    assert.equal(res.translatedText, '译块1\n\n译块2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thought auto-translate queue does not permanently blacklist temporarily collapsed blocks and enforces attempt cap', () => {
  const runtimeSrc = cdp.readRuntimeBundle();
  assert.equal(runtimeSrc.includes('thoughtAutoTried'), false, 'permanent thoughtAutoTried blacklist must be removed');
  assert.ok(runtimeSrc.includes('const thoughtAutoQueued = new Set();'));
  assert.ok(runtimeSrc.includes('const thoughtAutoAttempts = new Map();'));
  assert.ok(runtimeSrc.includes('THOUGHT_AUTO_MAX_ATTEMPTS = 2'));
  assert.ok(runtimeSrc.includes('function scheduleThoughtStabilityTimer('));
  assert.ok(runtimeSrc.includes('thoughtAutoQueued.delete(item.cacheKey)'));
  assert.ok(runtimeSrc.includes('thoughtAutoExpandPostTimer'));
  assert.match(
    runtimeSrc,
    /async function fetchGoogleTranslateText[\s\S]*?method:\s*'POST'[\s\S]*?credentials:\s*'omit'/,
    'frontend Google translate helper must use POST with credentials: omit'
  );
});

test('thoughtTranslate runtime and watcher bridge enforce thoughtTranslate switch without prerelease gate and keep strict host origin', async () => {
  const parseDelta = (expr) => {
    const m = expr.match(/const c=(\{[\s\S]*?\}),h=c\.codeHash/);
    assert.ok(m, 'hot config must serialize delta payload');
    return JSON.parse(m[1]);
  };
  const realHash = cdp.computeHash(cdp.readRuntimeBundle());
  const hotExprOn = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, receivePrerelease: false, thoughtTranslate: true }, realHash);
  const hotExprOff = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, receivePrerelease: false, thoughtTranslate: false }, realHash);
  const onPayload = parseDelta(hotExprOn);
  const offPayload = parseDelta(hotExprOff);
  assert.equal(onPayload._d, 1);
  assert.equal(Object.hasOwn(onPayload, 'thoughtTranslate'), false, 'default thoughtTranslate=true must be omitted from delta');
  assert.equal(offPayload.thoughtTranslate, false, 'non-default thoughtTranslate=false must be emitted in delta');

  // Verify false -> true recovery in live VM runtime
  const htmlEl = {
    attributes: new Map(),
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    hasAttribute(k) { return this.attributes.has(k); },
    removeAttribute(k) { this.attributes.delete(k); },
    appendChild() {},
    querySelectorAll: () => [],
  };
  const ls = new Map();
  const sb = {
    window: null, globalThis: null,
    document: {
      documentElement: htmlEl,
      head: { appendChild() {}, lastElementChild: null },
      body: { appendChild() {}, querySelectorAll: () => [] },
      readyState: 'complete', hidden: false,
      getElementById: () => null,
      createElement: () => ({
        tagName: 'DIV', id: '', textContent: '', style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {}, getAttribute: () => null, removeAttribute() {},
        appendChild() {}, addEventListener() {}, removeEventListener() {},
        querySelectorAll: () => [], querySelector: () => null, remove() {},
      }),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {},
    },
    navigator: { language: 'en-US' }, location: { pathname: '/' },
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, thoughtTranslate: false, pinnedToolbarPlugins: [] }), sb);
  assert.equal(sb.window.__agClaudeStudio.getState().cfg.thoughtTranslate, false);
  const recRes = vm.runInNewContext(hotExprOn, sb);
  assert.equal(recRes?.status, 'refreshed');
  assert.equal(sb.window.__agClaudeStudio.getState().cfg.thoughtTranslate, true);
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, sb);

  const runtimeSrc = cdp.readRuntimeBundle();
  assert.match(runtimeSrc, /function isThoughtTranslateEnabled\(\)\s*\{\s*return runtime\.cfg\.thoughtTranslate !== false;/);
  assert.match(runtimeSrc, /if \(cfg\.thoughtTranslate === false && typeof teardownThoughtTranslate === 'function'\)/);

  const watcherSrc = fs.readFileSync(new URL('../src/watcher-core.js', import.meta.url), 'utf8');
  const cliSrc = fs.readFileSync(new URL('../src/inject.js', import.meta.url), 'utf8');
  for (const source of [watcherSrc, cliSrc]) {
    assert.match(source, /msg\?\.action === 'translateText'\)\s*\{\s*await handleThoughtTranslateBinding\(session, msg, trustedSource, executionContextId[,)]/);
  }
  assert.equal(cdp.isThoughtTranslateAllowed({ receivePrerelease: false, thoughtTranslate: true }), true);
  assert.equal(cdp.isThoughtTranslateAllowed({ receivePrerelease: true, thoughtTranslate: false }), false);

  // Verify strict source check accepts conversation/workbench docs and rejects ordinary preview pages
  const checkStrict = async (pageUrl, frameUrl) => {
    const handlers = new Map();
    const page = { type: 'page', url: pageUrl, title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/p' };
    const allow = cdp.trackBindingSource(
      { on: (ev, cb) => handlers.set(ev, cb), send: async () => ({ frameTree: { frame: { id: 'f1', url: frameUrl } } }) },
      page
    );
    handlers.get('Runtime.executionContextCreated')({ context: { id: 1, auxData: { isDefault: true, frameId: 'f1' } } });
    return allow(1, true);
  };
  assert.equal(await checkStrict('https://127.0.0.1:4122/c/8c77a271-9699-42a2-9411-c4332b4a857c', 'https://127.0.0.1:4122/c/8c77a271-9699-42a2-9411-c4332b4a857c'), true);
  assert.equal(await checkStrict('http://127.0.0.1:3000/preview.html', 'http://127.0.0.1:3000/preview.html'), false);
  assert.equal(await checkStrict('file:///C:/Users/demo/preview.html', 'file:///C:/Users/demo/preview.html'), false);
});

test('resolveAiTranslateDataDir and getAiTranslateConfigPath reject non-string truthy inputs with TypeError', () => {
  for (const invalid of [{}, { toString: () => 'evil' }, 123, true, ['x']]) {
    assert.throws(() => aiTranslateCore.resolveAiTranslateDataDir({}, invalid), TypeError);
    assert.throws(() => aiTranslateCore.getAiTranslateConfigPath(invalid), TypeError);
  }
  assert.equal(fs.existsSync(path.resolve('[object Object]')), false);
});

test('Studio thought-off clear-key row reacts to async AI config load/clear, uses keyMasked, and skips env-only keys', () => {
  const vm = require('node:vm');
  const html = readStudioHtml();
  const start = html.indexOf('function buildAiTranslateClearKeyRow()');
  const end = html.indexOf('async function loadAiTranslateConfig(');
  assert.ok(start > 0 && end > start, 'clear-key helpers must exist in Studio HTML');

  const makeEl = (tag) => ({
    tag,
    className: '',
    textContent: '',
    disabled: false,
    attrs: {},
    children: [],
    parentElement: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    append(...nodes) { for (const n of nodes) this.appendChild(n); },
    appendChild(n) { n.parentElement = this; this.children.push(n); return n; },
    replaceChild(next, old) {
      const idx = this.children.indexOf(old);
      if (idx >= 0) { old.parentElement = null; next.parentElement = this; this.children[idx] = next; }
      return old;
    },
    removeChild(old) {
      const idx = this.children.indexOf(old);
      if (idx >= 0) { old.parentElement = null; this.children.splice(idx, 1); }
      return old;
    },
    querySelector(sel) {
      if (sel === '[data-row-key="aiTranslateClearKey"]') {
        return this.children.find((c) => c.attrs['data-row-key'] === 'aiTranslateClearKey') || null;
      }
      return null;
    },
    addEventListener() {},
  });

  const thoughtBody = makeEl('div');
  const sandbox = {
    currentConfig: { thoughtTranslate: false },
    aiTrState: { config: { hasKey: false, hasEnvKey: false, keyMasked: '' }, saving: false, testing: false },
    getAiTrCopy: () => ({ keyLabel: 'AI Studio API Key', statusReady: 'Ready', btnClearKey: 'Clear Key' }),
    saveAiTranslateConfig: () => {},
    buildAiTranslateCard: () => makeEl('div'),
    document: {
      createElement: makeEl,
      querySelector(sel) {
        if (sel === '#sections .ai-tr-card') return null;
        if (sel === '#sections .section[data-group-id="thought"] .section-body') return thoughtBody;
        return null;
      },
    },
  };
  vm.runInNewContext(html.slice(start, end), sandbox);

  // 1. Cold start: no key yet -> no clear row
  sandbox.refreshAiTranslateCardInPlace();
  assert.equal(thoughtBody.children.length, 0);

  // 2. Async load resolves with local stored key -> row mounts with keyMasked
  sandbox.aiTrState.config = { hasKey: true, hasEnvKey: false, keyMasked: 'AIzaSy••••9999' };
  sandbox.refreshAiTranslateCardInPlace();
  assert.equal(thoughtBody.children.length, 1);
  assert.equal(thoughtBody.children[0].children[0].children[1].textContent, 'AIzaSy••••9999');

  // 3. Clear key resolves -> row disappears immediately
  sandbox.aiTrState.config = { hasKey: false, hasEnvKey: false, keyMasked: '' };
  sandbox.refreshAiTranslateCardInPlace();
  assert.equal(thoughtBody.children.length, 0);

  // 4. Env-only key -> no clearable local key row
  sandbox.aiTrState.config = { hasKey: true, hasEnvKey: true, keyMasked: 'AIzaSy••••ENV1' };
  sandbox.refreshAiTranslateCardInPlace();
  assert.equal(thoughtBody.children.length, 0);
});

test('Studio OpenAI UI bundles /api/ai-translate/models, 6-level openaiReasoningEffort, and 5-locale copy', () => {
  const html = readStudioHtml();
  assert.equal(html.includes('/api/ai-translate/models'), true);
  assert.equal(html.includes('openaiReasoningEffort'), true);
  assert.equal(html.includes('invalid_openai_reasoning_effort'), true);
  assert.equal(html.includes('ai-tr-openai-reasoning'), true);
  assert.equal(html.includes('ai-tr-select-soft'), true);
  assert.equal(html.includes('ai-tr-inline-action'), true);
  assert.equal(html.includes('ai-tr-model-list-wrap'), true);
  assert.equal(html.includes('ai-tr-effort-note'), true);

  const scriptSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'translation.js'),
    'utf8'
  );
  const ctx = {
    currentConfig: { language: 'zh-CN' },
    AI_TR_DEFAULT_MODELS: ['gemma-4-26b-a4b-it'],
  };
  const api = vm.runInNewContext(scriptSrc + '\n({ getAiTrCopy, aiTrErrorText, aiTrFallbackText, OPENAI_REASONING_EFFORT_VALUES })', ctx);
  assert.deepEqual(Array.from(api.OPENAI_REASONING_EFFORT_VALUES), ['', 'none', 'minimal', 'low', 'medium', 'high']);

  const locales = ['zh-CN', 'zh-TW', 'yue', 'en', 'ja'];
  for (const lang of locales) {
    const copy = api.getAiTrCopy(lang);
    assert.ok(copy.fetchModels && copy.fetchingModels && copy.refreshModels && copy.hideModels, `${lang} model actions`);
    assert.ok(copy.modelsFilterPlaceholder && copy.modelsEmpty && copy.modelsNoMatch && copy.modelsNeedUrl, `${lang} model notes`);
    assert.ok(typeof copy.chooseModels === 'function' && copy.chooseModels(3).includes('3'), `${lang} chooseModels`);
    assert.ok(typeof copy.modelsTruncated === 'function' && copy.modelsTruncated(50).includes('50'), `${lang} modelsTruncated`);
    assert.ok(typeof copy.modelsFetchErr === 'function' && copy.modelsFetchErr('HTTP 404').includes('404'), `${lang} modelsFetchErr`);
    assert.ok(copy.reasoningEffortLabel && copy.reasoningEffortNote && copy.invalidReasoningEffort, `${lang} reasoning copy`);
    assert.ok(typeof copy.reasoningEffortToast === 'function' && copy.reasoningEffortToast('low').includes('low'), `${lang} reasoning toast`);
    for (const code of ['fetch_unavailable', 'invalid_translate_config', 'empty_response', 'invalid_openai_reasoning_effort']) {
      const mapped = api.aiTrErrorText(code, copy);
      assert.ok(mapped && mapped !== code, `${lang} must localize error code ${code}`);
    }
    for (const reason of ['reasoning_effort:none->minimal', 'reasoning_effort_omitted']) {
      const mapped = api.aiTrFallbackText(reason, copy);
      assert.ok(mapped && !mapped.includes('reasoning_effort'), `${lang} must localize fallback reason ${reason}`);
    }
    assert.deepEqual(
      Array.from(copy.reasoningEffortOptions, ([v]) => v),
      ['', 'none', 'minimal', 'low', 'medium', 'high'],
      `${lang} must define all 6 reasoning effort options`
    );
    assert.ok(copy.reasoningEffortOptions.every(([, lbl]) => typeof lbl === 'string' && lbl.length > 0), `${lang} option labels`);
  }
  assert.notEqual(api.getAiTrCopy('zh-TW').reasoningEffortNote, api.getAiTrCopy('yue').reasoningEffortNote, 'zh-TW and yue copy should be distinct');
});

test('Studio OpenAI UI supports fetching/filtering/picking models, keyboard focus, credential invalidation, and safe connected/disconnected redraws', async () => {
  const scriptSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'translation.js'),
    'utf8'
  );

  let focusedEl = null;
  const setSubtreeConnected = (node, connected) => {
    if (!node || typeof node !== 'object') return;
    node.isConnected = connected;
    if (Array.isArray(node.children)) {
      for (const ch of node.children) setSubtreeConnected(ch, connected);
    }
  };
  const makeEl = (tag) => {
    const attrs = new Map();
    const handlers = new Map();
    const el = {
      tag,
      id: '',
      type: '',
      value: '',
      title: '',
      className: '',
      textContent: '',
      innerHTML: '',
      hidden: false,
      disabled: false,
      selected: false,
      checked: false,
      isConnected: false,
      parentElement: null,
      children: [],
      style: {},
      classList: { add() {}, toggle() {} },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(n) {
        n.parentElement = this;
        this.children.push(n);
        setSubtreeConnected(n, this.isConnected);
        return n;
      },
      replaceChild(next, old) {
        const idx = this.children.indexOf(old);
        if (idx >= 0) {
          old.parentElement = null;
          setSubtreeConnected(old, false);
          next.parentElement = this;
          this.children[idx] = next;
          setSubtreeConnected(next, this.isConnected);
        }
        return old;
      },
      removeChild(old) {
        const idx = this.children.indexOf(old);
        if (idx >= 0) {
          old.parentElement = null;
          setSubtreeConnected(old, false);
          this.children.splice(idx, 1);
        }
        return old;
      },
      addEventListener(type, fn) { handlers.set(type, fn); },
      fire(type, ev = {}) { handlers.get(type)?.({ preventDefault() {}, stopPropagation() {}, ...ev }); },
      focus() { focusedEl = this; },
      querySelector() { return null; },
    };
    return el;
  };

  const root = makeEl('div');
  root.isConnected = true;
  const toasts = [];
  const apiCalls = [];
  let pendingModelResolver = null;
  let nextModelsHandler = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, models: ['gpt-4.1-mini', 'o4-mini', 'deepseek-chat'], truncated: false }) });

  const vmCtx = {
    currentConfig: { language: 'zh-CN' },
    getT: () => ({ readFailed: 'Read failed', loading: 'Loading' }),
    AI_TR_DEFAULT_MODELS: ['gemma-4-26b-a4b-it'],
    document: {
      createElement: makeEl,
      querySelector: (sel) => (sel === '#sections .ai-tr-card' ? root.children[0] : null),
    },
    showToast: (msg) => toasts.push(msg),
    apiFetch: async (url, options) => {
      const payload = JSON.parse(options.body);
      apiCalls.push({ url, payload });
      if (url === '/api/ai-translate/models') {
        if (pendingModelResolver === 'hold') {
          return await new Promise((resolve) => { pendingModelResolver = resolve; });
        }
        return await nextModelsHandler(payload);
      }
      if (url === '/api/ai-translate/save') {
        const nextCfg = {
          ...api.state.savedConfig,
          provider: payload.provider || api.state.config.provider,
          openaiBaseUrl: payload.openaiBaseUrl ?? api.state.savedConfig.openaiBaseUrl,
          openaiModel: payload.openaiModel ?? api.state.savedConfig.openaiModel,
          openaiReasoningEffort: payload.openaiReasoningEffort ?? api.state.savedConfig.openaiReasoningEffort,
          openaiKeyMasked: payload.clearKey ? '' : (payload.openaiApiKey ? 'sk-••••9999' : (api.state.savedConfig.openaiKeyMasked || '')),
          hasKey: payload.clearKey ? false : Boolean(payload.openaiApiKey || api.state.savedConfig.openaiKeyMasked),
        };
        return { ok: true, status: 200, json: async () => ({ ok: true, config: nextCfg }) };
      }
      if (url === '/api/ai-translate/test') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            provider: 'openai-compatible',
            modelUsed: payload.openaiModel || 'o4-mini',
            latencyMs: 42,
            sampleOriginal: 'Hello',
            sampleTranslated: '你好',
            fallbackReason: 'reasoning_effort_omitted',
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  };

  const api = vm.runInNewContext(
    scriptSrc + '\n({ buildAiTranslateCard, refreshAiTranslateCardInPlace, saveAiTranslateConfig, testAiTranslateConfig, buildAiTrPayload, aiTrErrorText, aiTrFallbackText, getAiTrCopy, state: aiTrState })',
    vmCtx
  );

  api.state.loaded = true;
  api.state.savedConfig = { provider: 'ai-studio', openaiBaseUrl: 'http://127.0.0.1:8000/v1', openaiModel: 'gpt-4.1-mini', openaiReasoningEffort: '', openaiKeyMasked: 'sk-••••1111' };
  api.state.config = {
    ...api.state.config,
    provider: 'ai-studio',
    openaiBaseUrl: 'http://127.0.0.1:8000/v1',
    openaiModel: 'gpt-4.1-mini',
    openaiReasoningEffort: '',
  };

  // Mount initial ai-studio card, then toggle ai-studio <-> openai-compatible with real isConnected tracking (no stack overflow!)
  root.appendChild(api.buildAiTranslateCard());
  const walk = (n) => [n, ...n.children.flatMap(walk)];
  const byId = (id) => walk(root).find((n) => n.id === id);
  const chooseProvider = (id) => {
    const radio = walk(root).find((n) => n.type === 'radio' && n.value === id);
    assert.ok(radio, `radio ${id} must exist`);
    radio.checked = true;
    radio.fire('change');
  };

  chooseProvider('openai-compatible');
  assert.equal(byId('ai-tr-fetch-models').isConnected, true);
  assert.equal(byId('ai-tr-fetch-models').textContent, api.getAiTrCopy('zh-CN').fetchModels, 'initial unmounted build must still initialize fetch button');
  chooseProvider('ai-studio');
  assert.equal('openaiReasoningEffort' in api.buildAiTrPayload(), false);
  chooseProvider('openai-compatible');
  assert.equal(api.buildAiTrPayload().openaiReasoningEffort, '');

  // 2. Reasoning effort select: all 6 options, default hides note, selecting concrete level shows note + toast
  const effortSel = byId('ai-tr-openai-reasoning');
  const effortNote = byId('ai-tr-openai-reasoning-note');
  assert.ok(effortSel && effortNote);
  assert.deepEqual(effortSel.children.map((o) => o.value), ['', 'none', 'minimal', 'low', 'medium', 'high']);
  assert.equal(effortNote.hidden, true);
  assert.equal(toasts.length, 0);

  effortSel.value = 'low';
  effortSel.fire('change');
  assert.equal(api.state.config.openaiReasoningEffort, 'low');
  assert.equal(api.buildAiTrPayload().openaiReasoningEffort, 'low');
  assert.equal(effortNote.hidden, false);
  assert.equal(toasts.length, 1);
  assert.ok(toasts[0].includes('low'));

  // Switching back to default hides inline note and does NOT fire a toast
  effortSel.value = '';
  effortSel.fire('change');
  assert.equal(api.state.config.openaiReasoningEffort, '');
  assert.equal(effortNote.hidden, true);
  assert.equal(toasts.length, 1);

  // 3. Fetch models succeeds -> opens list, focuses modelFilter, supports keyboard navigation, aria-label, title & selection
  api.state.apiKeyInput = 'sk-temp-123';
  const fetchBtn = byId('ai-tr-fetch-models');
  const listWrap = byId('ai-tr-model-list-wrap');
  const modelFilter = byId('ai-tr-model-filter');
  const modelInput = byId('ai-tr-custom-model');
  assert.equal(listWrap.hidden, true);
  assert.equal(modelFilter.getAttribute('aria-label'), api.getAiTrCopy('zh-CN').modelsFilterPlaceholder);

  fetchBtn.fire('click');
  await new Promise(setImmediate);
  assert.equal(apiCalls.at(-1).url, '/api/ai-translate/models');
  assert.deepEqual(apiCalls.at(-1).payload, { openaiBaseUrl: 'http://127.0.0.1:8000/v1', openaiApiKey: 'sk-temp-123' });
  assert.equal(listWrap.hidden, false);
  assert.equal(focusedEl, modelFilter, 'first successful fetch must focus filter input');
  assert.equal(api.state.openaiModels.length, 3);

  const listEl = listWrap.children[1];
  assert.equal(listEl.children[1].title, 'o4-mini', 'option button must expose full model id in title');
  // ArrowDown from filter -> option 0 -> option 1 -> ArrowUp back to option 0 -> ArrowUp back to filter
  modelFilter.fire('keydown', { key: 'ArrowDown' });
  assert.equal(focusedEl, listEl.children[0]);
  listEl.children[0].fire('keydown', { key: 'ArrowDown' });
  assert.equal(focusedEl, listEl.children[1]);
  listEl.children[1].fire('keydown', { key: 'ArrowUp' });
  assert.equal(focusedEl, listEl.children[0]);
  listEl.children[0].fire('keydown', { key: 'ArrowUp' });
  assert.equal(focusedEl, modelFilter);

  // Escape inside list closes and returns focus to fetchBtn
  listWrap.fire('keydown', { key: 'Escape' });
  assert.equal(listWrap.hidden, true);
  assert.equal(focusedEl, fetchBtn);

  // Reopen via cached toggle, filter, and click option -> fills input, closes list, restores focus to modelInput
  fetchBtn.fire('click');
  assert.equal(listWrap.hidden, false);
  modelFilter.value = 'o4';
  modelFilter.fire('input');
  assert.equal(listEl.children.length, 1);
  assert.equal(listEl.children[0].children[0].textContent, 'o4-mini');

  listEl.children[0].fire('click');
  assert.equal(api.state.config.openaiModel, 'o4-mini');
  assert.equal(modelInput.value, 'o4-mini');
  assert.equal(listWrap.hidden, true);
  assert.equal(focusedEl, modelInput);
  assert.equal(api.state.dirty, true);

  // 4. Test & Save redraws work safely with real isConnected tracking; fallbackReason is localized; Save with new key clears cached models
  await api.testAiTranslateConfig();
  const testMeta = walk(root).find((n) => n.className === 'ai-tr-test-meta');
  assert.ok(testMeta && testMeta.textContent.includes(api.getAiTrCopy('zh-CN').fallbackReasoningOmitted));
  assert.equal(testMeta.textContent.includes('reasoning_effort_omitted'), false);

  await api.saveAiTranslateConfig({ clearKey: false });
  assert.deepEqual(Array.from(api.state.openaiModels), [], 'saving a new key must invalidate old model list cache');

  // 5. Malformed JSON / SyntaxError response normalizes to invalid_response without leaking raw SyntaxError text
  nextModelsHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
  });
  byId('ai-tr-fetch-models').fire('click');
  await new Promise(setImmediate);
  assert.equal(api.state.openaiModelsError, 'invalid_response');
  assert.equal(byId('ai-tr-models-note').textContent.includes('Unexpected token'), false);

  // 6. Error response (http_404) shows gentle inline note without disabling manual model input
  nextModelsHandler = async () => ({ ok: false, status: 404, json: async () => ({ ok: false, error: 'http_404', models: [] }) });
  byId('ai-tr-fetch-models').fire('click');
  await new Promise(setImmediate);
  assert.equal(byId('ai-tr-models-note').hidden, false);
  assert.match(byId('ai-tr-models-note').textContent, /404/);
  assert.equal(byId('ai-tr-custom-model').disabled, false);

  // 7. Editing key during in-flight fetch invalidates cache & discards stale delayed response
  pendingModelResolver = 'hold';
  byId('ai-tr-fetch-models').fire('click');
  assert.equal(api.state.fetchingModels, true);
  assert.equal(walk(root).find((n) => n.tag === 'fieldset').disabled, false, 'fetching models must not lock the form');
  const keyInput = byId('ai-tr-api-key');
  keyInput.value = 'sk-different-key';
  keyInput.fire('input');
  assert.equal(api.state.fetchingModels, false);
  pendingModelResolver({ ok: true, status: 200, json: async () => ({ ok: true, models: ['stale-key-model'] }) });
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(api.state.openaiModels), []);
  assert.equal(api.state.openaiModelsOpen, false);

  // 8. Clicking Clear Key during in-flight fetch invalidates cache & discards stale delayed response
  pendingModelResolver = 'hold';
  byId('ai-tr-fetch-models').fire('click');
  assert.equal(api.state.fetchingModels, true);
  const clearPromise = api.saveAiTranslateConfig({ clearKey: true });
  pendingModelResolver({ ok: true, status: 200, json: async () => ({ ok: true, models: ['stale-clear-model'] }) });
  await clearPromise;
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(api.state.openaiModels), []);
  assert.equal(api.state.openaiModelsOpen, false);

  // 9. Editing openaiBaseUrl during in-flight fetch resets cache & discards stale delayed response
  pendingModelResolver = 'hold';
  const seqBefore = api.state.fetchModelsSeq;
  byId('ai-tr-fetch-models').fire('click');
  const urlInput = byId('ai-tr-endpoint');
  urlInput.value = 'http://127.0.0.1:9001/v1';
  urlInput.fire('input');
  assert.ok(api.state.fetchModelsSeq > seqBefore + 1);
  assert.equal(api.state.fetchingModels, false);
  pendingModelResolver({ ok: true, status: 200, json: async () => ({ ok: true, models: ['stale-url-model'] }) });
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(api.state.openaiModels), []);
  assert.equal(api.state.openaiModelsOpen, false);
});

test('dynamic timeout budgets scale monotonically with text length and align backend/frontend budgets', () => {
  const bShort = aiTranslateCore.computeTranslateTimeoutBudget(300);
  const bThreshold = aiTranslateCore.computeTranslateTimeoutBudget(aiTranslateCore.LONG_THOUGHT_THRESHOLD_CHARS);
  const bSample4104 = aiTranslateCore.computeTranslateTimeoutBudget(4104);
  const bBoundary4200 = aiTranslateCore.computeTranslateTimeoutBudget(4200);
  const bBoundary4212 = aiTranslateCore.computeTranslateTimeoutBudget(4212);
  const bChunked6500 = aiTranslateCore.computeTranslateTimeoutBudget(6500);
  const bMax12000 = aiTranslateCore.computeTranslateTimeoutBudget(12000);
  const bOverMax = aiTranslateCore.computeTranslateTimeoutBudget(18000);

  assert.equal(aiTranslateCore.LONG_THOUGHT_THRESHOLD_CHARS, 1500);
  assert.equal(bShort.isLong, false);
  assert.equal(bThreshold.isLong, true);
  assert.ok(bShort.attemptTimeoutMs >= 12000);
  assert.ok(bThreshold.attemptTimeoutMs > bShort.attemptTimeoutMs);
  assert.ok(bSample4104.attemptTimeoutMs >= 30000, '4,104-char sample must get generous per-attempt budget (>30s)');
  assert.ok(bSample4104.totalTimeoutMs >= 50000);
  assert.ok(
    bBoundary4212.totalTimeoutMs >= bBoundary4200.totalTimeoutMs,
    'crossing 4,200-char chunk threshold must keep total timeout budget monotonically non-decreasing'
  );
  assert.equal(bChunked6500.estimatedChunks, 2);
  assert.ok(bMax12000.totalTimeoutMs > bChunked6500.totalTimeoutMs);
  assert.deepEqual(bOverMax, bMax12000, 'budgets cap at MAX_TRANSLATE_TEXT_LEN');
  for (const b of [bShort, bThreshold, bSample4104, bBoundary4200, bBoundary4212, bChunked6500, bMax12000]) {
    assert.ok(b.totalTimeoutMs > b.attemptTimeoutMs, 'total budget must exceed single attempt');
    assert.equal(b.frontendTimeoutMs, b.totalTimeoutMs + 2500, 'frontend budget must include IPC buffer');
  }
});

test('uneven multi-chunk split computes per-chunk attemptTimeoutMs from actual chunk length instead of shrinking', async (t) => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, {
      apiKey: 'AIzaSyUnevenChunkKey1111',
      longTextModel: 'gemini-3.5-flash-lite',
      fallbackModel: '',
    });

    const recordedTimeouts = [];
    const origTimeout = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, 'timeout', (ms) => {
      recordedTimeouts.push(ms);
      return origTimeout(ms);
    });

    // 4,190-char long paragraph + \n\n + 20-char short tail = 4,212 chars (2 uneven chunks)
    const unevenText = `${'A'.repeat(4190)}\n\n${'B'.repeat(20)}`;
    const chunks = aiTranslateCore.splitTextIntoChunks(unevenText);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, 4190);
    assert.equal(chunks[1].length, 20);

    const res = await aiTranslateCore.translateText({
      text: unevenText,
      scene: 'thought-long',
      pluginDataDir: dir,
      env: {},
      fetchImpl: async (_url, opts) => {
        const prompt = JSON.parse(opts.body).contents[0].parts[0].text;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: prompt.includes('AAAA') ? '长段译文' : '短尾译文' }] } }],
          }),
        };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.translatedText, '长段译文\n\n短尾译文');
    assert.equal(recordedTimeouts.length, 2);
    const maxTimeout = Math.max(...recordedTimeouts);
    const minTimeout = Math.min(...recordedTimeouts);
    assert.ok(maxTimeout >= 31000, `4,190-char chunk must get >= 31s attempt timeout, got ${maxTimeout}ms`);
    assert.equal(minTimeout, aiTranslateCore.DEFAULT_TIMEOUT_MS, '20-char tail chunk uses base attempt timeout');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('long thought threshold (>= 1500 chars) routes AI Studio to longTextModel while keeping reasoning-summary prompt', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, {
      apiKey: 'AIzaSyRouteKey5555',
      model: 'gemma-4-26b-a4b-it',
      fallbackModel: '',
      longTextModel: 'gemini-3.5-flash-lite',
    });

    const calls = [];
    const fetchImpl = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, prompt: body.contents[0].parts[0].text });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: `译文-${calls.length}` }] } }],
        }),
      };
    };

    // Short thought (< 1500) -> primary model
    const shortRes = await aiTranslateCore.translateText({
      text: 'x'.repeat(1499),
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl,
      env: {},
    });
    assert.equal(shortRes.ok, true);
    assert.equal(shortRes.modelUsed, 'gemma-4-26b-a4b-it');
    assert.match(calls[0].url, /gemma-4-26b-a4b-it:generateContent/);
    assert.match(calls[0].prompt, /Reasoning summary of an AI assistant/);

    // Long thought (>= 1500) with scene: 'thought' -> routes to longTextModel, keeps reasoning-summary prompt
    const longRes = await aiTranslateCore.translateText({
      text: 'y'.repeat(1500),
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl,
      env: {},
    });
    assert.equal(longRes.ok, true);
    assert.equal(longRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.match(calls[1].url, /gemini-3\.5-flash-lite:generateContent/);
    assert.match(calls[1].prompt, /Reasoning summary of an AI assistant/);
    assert.equal(calls[1].prompt.includes('Software release notes'), false);

    // Explicit scene: 'long' -> routes to longTextModel AND uses release-notes prompt
    const changelogRes = await aiTranslateCore.translateText({
      text: 'Short release note item.',
      scene: 'long',
      pluginDataDir: dir,
      fetchImpl,
      env: {},
    });
    assert.equal(changelogRes.ok, true);
    assert.equal(changelogRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.match(calls[2].prompt, /Software release notes/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('chunked concurrent translation (>4200 chars) preserves paragraph order, caps concurrency at 2, and aborts siblings on failure', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, {
      apiKey: 'AIzaSyChunkKey6666',
      longTextModel: 'gemini-3.5-flash-lite',
      fallbackModel: '',
    });

    const p1 = 'PARA_ONE ' + 'alpha '.repeat(450);   // ~2709 chars
    const p2 = 'PARA_TWO ' + 'beta '.repeat(450);    // ~2259 chars
    const p3 = 'PARA_THREE ' + 'gamma '.repeat(450); // ~2711 chars
    const longText = `${p1}\n\n${p2}\n\n${p3}`;
    const chunks = aiTranslateCore.splitTextIntoChunks(longText);
    assert.equal(chunks.length, 3);
    assert.ok(chunks[0].startsWith('PARA_ONE') && !chunks[0].includes('PARA_TWO'));
    assert.ok(chunks[1].startsWith('PARA_TWO') && !chunks[1].includes('PARA_THREE'));
    assert.ok(chunks[2].startsWith('PARA_THREE'));

    let active = 0;
    let maxActive = 0;
    const res = await aiTranslateCore.translateText({
      text: longText,
      scene: 'thought-long',
      pluginDataDir: dir,
      env: {},
      fetchImpl: async (_url, opts) => {
        active += 1;
        if (active > maxActive) maxActive = active;
        const prompt = JSON.parse(opts.body).contents[0].parts[0].text;
        const tag = prompt.includes('PARA_ONE') ? '段1' : prompt.includes('PARA_TWO') ? '段2' : '段3';
        // Make chunk 0 slower than chunk 1 to verify out-of-order completion still merges in order
        await new Promise((r) => setTimeout(r, tag === '段1' ? 35 : 8));
        active -= 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: tag }] } }] }),
        };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.chunkCount, 3);
    assert.equal(res.truncated, false);
    assert.equal(maxActive, 2, 'concurrent chunks must be bounded to CHUNK_CONCURRENCY_LIMIT (2)');
    assert.equal(res.translatedText, '段1\n\n段2\n\n段3');

    // Sibling abort when one chunk fails with 429 (OpenAI-compatible has no fallback)
    let siblingAborted = false;
    const failRes = await aiTranslateCore.translateText({
      text: longText,
      scene: 'thought-long',
      force: true,
      pluginDataDir: dir,
      env: {},
      configOverride: {
        provider: 'openai-compatible',
        openaiBaseUrl: 'http://127.0.0.1:8000/v1',
        openaiModel: 'short-m',
        openaiLongTextModel: 'long-m',
      },
      fetchImpl: async (_url, { body, signal }) => {
        const msg = JSON.parse(body).messages[0].content;
        if (msg.includes('PARA_TWO')) {
          return new Response(null, { status: 429 });
        }
        return await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            siblingAborted = true;
            reject(signal.reason || new Error('aborted'));
          }, { once: true });
        });
      },
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.error, 'http_429');
    assert.equal(failRes.errorCategory, 'rate_limit');
    assert.equal(siblingAborted, true, 'sibling in-flight chunk must abort when another chunk fails');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AbortSignal cancellation stops in-flight fetch without fallback and isolates deduplicated peer waiters', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, { apiKey: 'AIzaSyCancelKey7777' });

    // 1. Sole caller cancels -> fetch signal aborts immediately, zero fallback calls
    const ac1 = new AbortController();
    let fetchCount = 0;
    let fetchAborted = false;
    const p1 = aiTranslateCore.translateText({
      text: 'Cancel solo request test',
      pluginDataDir: dir,
      env: {},
      signal: ac1.signal,
      fetchImpl: async (_url, { signal }) => {
        fetchCount += 1;
        return await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            fetchAborted = true;
            reject(signal.reason || new Error('aborted'));
          }, { once: true });
        });
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    ac1.abort('user_cancelled');
    const r1 = await p1;
    assert.equal(r1.ok, false);
    assert.equal(r1.cancelled, true);
    assert.equal(r1.error, 'cancelled');
    assert.equal(r1.errorCategory, 'cancelled');
    assert.equal(fetchAborted, true);
    assert.equal(fetchCount, 1, 'cancelled request must never fall back to secondary model or Google GTX');

    // 2. Sole caller cancels synchronously -> immediate next caller must NOT reuse aborted entry
    const acSolo = new AbortController();
    let soloFetchCount = 0;
    const pSolo1 = aiTranslateCore.translateText({
      text: 'Sync cancel immediate retry test',
      pluginDataDir: dir,
      env: {},
      signal: acSolo.signal,
      fetchImpl: async (_url, { signal }) => {
        soloFetchCount += 1;
        if (soloFetchCount === 1) {
          return await new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason || new Error('aborted')), { once: true });
          });
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: '紧随重试成功' }] } }] }),
        };
      },
    });
    // Abort synchronously before microtask settlement, then immediately start Caller 2
    acSolo.abort('sync_cancel');
    const pSolo2 = aiTranslateCore.translateText({
      text: 'Sync cancel immediate retry test',
      pluginDataDir: dir,
      env: {},
      fetchImpl: async () => {
        soloFetchCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: '紧随重试成功' }] } }] }),
        };
      },
    });
    const [rSolo1, rSolo2] = await Promise.all([pSolo1, pSolo2]);
    assert.equal(rSolo1.cancelled, true);
    assert.equal(rSolo2.ok, true, 'caller immediately after sole-caller abort must start fresh request');
    assert.equal(rSolo2.translatedText, '紧随重试成功');
    assert.equal(soloFetchCount, 2);

    // 3. Creator A cancels while peer B stays alive -> Caller C arriving afterwards must STILL deduplicate onto active entry
    const acA = new AbortController();
    const acB = new AbortController();
    const acC = new AbortController();
    let resolveUpstream;
    let upstreamAborted = false;
    let sharedFetches = 0;
    const sharedFetch = async (_url, { signal }) => {
      sharedFetches += 1;
      signal.addEventListener('abort', () => { upstreamAborted = true; }, { once: true });
      return await new Promise((resolve) => { resolveUpstream = resolve; });
    };
    const pA = aiTranslateCore.translateText({
      text: 'Shared cancel isolation test',
      pluginDataDir: dir,
      env: {},
      signal: acA.signal,
      fetchImpl: sharedFetch,
    });
    const pB = aiTranslateCore.translateText({
      text: 'Shared cancel isolation test',
      pluginDataDir: dir,
      env: {},
      signal: acB.signal,
      fetchImpl: sharedFetch,
    });
    assert.equal(sharedFetches, 1);
    acA.abort('caller_a_cancelled');
    const rA = await pA;
    assert.equal(rA.ok, false);
    assert.equal(rA.cancelled, true);
    assert.equal(upstreamAborted, false, 'upstream must stay alive while peer waiter B is still active');

    // Caller C arrives AFTER creator A has resolved -> must still join active inFlight entry (no 2nd fetch)
    const pC = aiTranslateCore.translateText({
      text: 'Shared cancel isolation test',
      pluginDataDir: dir,
      env: {},
      signal: acC.signal,
      fetchImpl: sharedFetch,
    });
    assert.equal(sharedFetches, 1, 'Caller C must deduplicate onto active entry after creator A cancelled');

    resolveUpstream({
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '共享请求完成' }] } }] }),
    });
    const [rB, rC] = await Promise.all([pB, pC]);
    assert.equal(rB.ok, true);
    assert.equal(rB.translatedText, '共享请求完成');
    assert.equal(rC.ok, true);
    assert.equal(rC.translatedText, '共享请求完成');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('error attribution classifies timeout, 429, auth, 5xx, network, config, empty and Studio UI exposes longTextModel in 5 locales', () => {
  assert.equal(aiTranslateCore.classifyErrorCategory('timeout'), 'timeout');
  assert.equal(aiTranslateCore.classifyErrorCategory('http_429'), 'rate_limit');
  assert.equal(aiTranslateCore.classifyErrorCategory('gtx_http_429'), 'rate_limit');
  assert.equal(aiTranslateCore.classifyErrorCategory('http_401'), 'auth');
  assert.equal(aiTranslateCore.classifyErrorCategory('http_403'), 'auth');
  assert.equal(aiTranslateCore.classifyErrorCategory('http_503'), 'upstream_5xx');
  assert.equal(aiTranslateCore.classifyErrorCategory('gtx_http_502'), 'upstream_5xx');
  assert.equal(aiTranslateCore.classifyErrorCategory('network_error'), 'network');
  assert.equal(aiTranslateCore.classifyErrorCategory('invalid_openai_endpoint'), 'config');
  assert.equal(aiTranslateCore.classifyErrorCategory('empty_response'), 'empty');
  assert.equal(aiTranslateCore.classifyErrorCategory('cancelled'), 'cancelled');

  const html = readStudioHtml();
  assert.equal(html.includes('ai-tr-model-long'), true, 'AI Studio longTextModel picker must be in Studio UI');
  assert.equal(html.includes('ai-tr-custom-long-model'), true, 'OpenAI-compatible longTextModel field must be in Studio UI');
  assert.equal(html.includes('openaiLongTextModel'), true);

  const scriptSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'translation.js'),
    'utf8'
  );
  const api = vm.runInNewContext(
    scriptSrc + '\n({ getAiTrCopy, aiTrErrorText })',
    { currentConfig: { language: 'zh-CN' }, AI_TR_DEFAULT_MODELS: ['gemma-4-26b-a4b-it'] }
  );
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const copy = api.getAiTrCopy(lang);
    assert.ok(typeof copy.longTextHint === 'function' && copy.longTextHint(1500).includes('1,500'), `${lang} longTextHint must show threshold`);
    assert.ok(typeof copy.customLongModelNote === 'function' && copy.customLongModelNote(1500).includes('1,500'), `${lang} customLongModelNote must show threshold`);
    assert.ok(typeof copy.chainLongLabel === 'function' && copy.chainLongLabel(1500).includes('1,500'), `${lang} chainLongLabel must show threshold`);
    for (const code of ['http_401', 'http_403', 'http_429', 'gtx_http_429', 'http_503', 'cancelled']) {
      const msg = api.aiTrErrorText(code, copy);
      assert.ok(msg && msg !== code, `${lang} must localize ${code}`);
    }
  }
  assert.notEqual(
    api.getAiTrCopy('zh-TW').customLongModelNote(1500),
    api.getAiTrCopy('yue').customLongModelNote(1500),
    'zh-TW and yue long model notes should be distinct'
  );
});

test('callGeminiModel skips redundant 400 retry on region/auth errors and enforces remaining deadline budget on thinkingConfig retry', async () => {
  const dir = makeTempDir();
  try {
    aiTranslateCore.clearTranslateCache();
    aiTranslateCore.writeAiTranslateConfig(dir, {
      apiKey: 'AIzaSyRegion400Test1234',
      model: 'gemma-4-26b-a4b-it',
      fallbackModel: 'gemma-4-31b-it',
      longTextModel: 'gemini-3.5-flash-lite',
    });

    // 1. FAILED_PRECONDITION / location unsupported 400 must call each Gemini model strictly once (no blind retry)
    const geminiCalls = [];
    const mockFetchRegion = async (url) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        geminiCalls.push(u);
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 400,
              message: 'User location is not supported for the API use.',
              status: 'FAILED_PRECONDITION',
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => [[['回退译文', 'src']]] };
    };

    const resRegion = await aiTranslateCore.translateText({
      text: 'Checking Gemini 400 non-retryable location error handling.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetchRegion,
      force: true,
    });
    assert.equal(resRegion.ok, true);
    assert.equal(resRegion.provider, 'google-gtx');
    assert.equal(
      geminiCalls.length,
      2,
      `each model in 2-model chain must be called once on FAILED_PRECONDITION 400, got ${geminiCalls.length}`
    );

    // 2. API_KEY_INVALID 400 must also skip redundant thinkingConfig retry
    geminiCalls.length = 0;
    const mockFetchInvalidKey = async (url) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        geminiCalls.push(u);
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 400,
              message: 'API key not valid. Please pass a valid API key.',
              status: 'INVALID_ARGUMENT',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => [[['回退译文2', 'src']]] };
    };

    const resKey = await aiTranslateCore.translateText({
      text: 'Checking Gemini 400 API_KEY_INVALID non-retryable handling.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetchInvalidKey,
      force: true,
    });
    assert.equal(resKey.ok, true);
    assert.equal(geminiCalls.length, 2, 'API_KEY_INVALID 400 must not double-request each model');

    // 3. Slow thinkingConfig 400 that exhausts attempt timeout must NOT start an over-budget second request
    geminiCalls.length = 0;
    const mockFetchExhausted = async (url) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        geminiCalls.push(u);
        await new Promise((r) => setTimeout(r, 560));
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 400,
              message: 'Unknown name "thinkingLevel" at generationConfig.thinkingConfig',
              status: 'INVALID_ARGUMENT',
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => [[['预算超时后回退', 'src']]] };
    };

    const resExhausted = await aiTranslateCore.translateText({
      text: 'Checking remaining deadline budget on slow thinkingConfig 400.',
      targetLang: 'zh-CN',
      scene: 'thought',
      pluginDataDir: dir,
      fetchImpl: mockFetchExhausted,
      timeoutMs: 2500,
      attemptTimeoutMs: 500,
      force: true,
    });
    assert.equal(resExhausted.ok, true);
    assert.equal(resExhausted.provider, 'google-gtx');
    assert.equal(
      geminiCalls.length,
      2,
      `slow thinkingConfig 400 exceeding attempt budget must not launch extra retries, got ${geminiCalls.length}`
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
