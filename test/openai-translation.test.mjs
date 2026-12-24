import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ai from '../src/ai-translate-core.js';
import cdp from '../src/cdp.js';
import {
  getAiTranslateConfigApi as read,
  saveAiTranslateConfigApi as save,
  testAiTranslateApi as probe,
  listOpenAiModelsApi as listModels,
} from '../sidecars/studio/server/integrations.mjs';
import {
  registerStudioApis,
  listOpenAiModelsApi as mainListModels,
} from '../sidecars/studio/main.mjs';

const custom = { provider: 'openai-compatible', openaiBaseUrl: 'http://127.0.0.1:8000/v1/', openaiModel: 'Index-Translate' };
const dummy = 'fixture-only-custom-credential';
const env = { GEMINI_API_KEY: 'fixture-only-gemini-credential' };

function context(t) {
  const dataDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'studio-openai-test-')));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  ai.clearTranslateCache();
  return { dataDir, env, language: 'en' };
}

const answer = (content = 'Fixture output') => Response.json({ choices: [{ message: { content } }] });
function capture(calls, respond = () => answer()) {
  return async (url, init) => { calls.push({ url, init }); return respond(url, init); };
}

test('keyless local/custom test builds one chat request with the selected model and never borrows a Google key', async (t) => {
  const ctx = context(t);
  assert.equal(read(ctx).config.provider, 'ai-studio');
  const calls = [];
  const fetchImpl = capture(calls);
  for (const [base, expected] of [
    ['http://127.0.0.1:8000/v1///', 'http://127.0.0.1:8000/v1/chat/completions'],
    ['http://localhost:11434', 'http://localhost:11434/v1/chat/completions'],
    ['http://[::1]:8000/v1/chat/completions/', 'http://[::1]:8000/v1/chat/completions'],
    ['http://192.168.1.9:9000/api/v1', 'http://192.168.1.9:9000/api/v1/chat/completions'],
    ['https://example.invalid/proxy/v1', 'https://example.invalid/proxy/v1/chat/completions'],
  ]) {
    const result = await probe({ ...custom, openaiBaseUrl: base, customPrompt: 'Keep paths unchanged.' }, { ...ctx, fetchImpl });
    assert.equal(result.ok, true);
    assert.equal(result.provider, custom.provider);
    assert.equal(result.modelUsed, custom.openaiModel);
    const { url, init } = calls.at(-1);
    assert.equal(url, expected);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(Object.keys(init.headers), ['Content-Type']);
    const body = JSON.parse(init.body);
    assert.equal(body.model, custom.openaiModel);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].role, 'user');
    assert.match(body.messages[0].content, /English/);
    assert.match(body.messages[0].content, /Keep paths unchanged/);
  }
  assert.equal(calls.length, 5);
  assert.equal(read(ctx).config.provider, 'ai-studio', 'testing must not save the draft');
});

test('private keys are scoped to provider and normalized endpoint on test, save and clear', async (t) => {
  const ctx = context(t);
  const studioCredential = 'fixture-only-saved-studio';
  save({ apiKey: studioCredential }, ctx);
  const saved = save({ ...custom, openaiApiKey: dummy, openaiModel: 'org/model:latest' }, ctx);
  assert.equal(saved.ok, true);
  assert.equal(saved.config.hasEnvKey, false);
  assert.equal(saved.config.hasKey, true);
  assert.equal(saved.config.keyMasked, ai.maskApiKey(dummy));
  for (const result of [saved, read(ctx)]) {
    const publicJson = JSON.stringify(result);
    assert.ok(!publicJson.includes(dummy) && !publicJson.includes(studioCredential));
    assert.ok(!Object.hasOwn(result.config, 'openaiApiKey') && !Object.hasOwn(result.config, 'apiKey'));
  }
  const calls = [];
  const fetchImpl = capture(calls, () => answer(`Fixture output containing ${dummy}`));
  const opts = { ...ctx, fetchImpl };
  // Equivalent base/full URL preserves auth; connection tests bypass cached fixture output.
  for (let i = 0; i < 2; i++) {
    const r = await probe({ openaiBaseUrl: 'http://127.0.0.1:8000/v1/chat/completions/', openaiApiKey: '' }, opts);
    assert.equal(r.sampleTranslated, 'Fixture output containing [REDACTED]');
    const { init } = calls.at(-1);
    assert.equal(init.headers.Authorization, `Bearer ${dummy}`);
    assert.equal(JSON.parse(init.body).model, 'org/model:latest');
    assert.ok(!init.body.includes(dummy));
  }
  assert.equal(calls.length, 2);
  const other = 'https://other.invalid/v1';
  const privateFile = join(ctx.dataDir, 'ai-translate.json');
  const before = readFileSync(privateFile, 'utf8');
  await probe({ openaiBaseUrl: other }, { ...ctx, fetchImpl: capture(calls) });
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));
  assert.equal(readFileSync(privateFile, 'utf8'), before);
  assert.equal(save({ openaiBaseUrl: other }, ctx).config.hasKey, false);
  save({ openaiApiKey: dummy }, ctx);
  save({ provider: 'ai-studio' }, ctx);
  const trial = await probe({ ...custom, clearKey: true }, { ...ctx, fetchImpl: capture(calls) });
  assert.equal(trial.provider, custom.provider);
  assert.equal(calls.at(-1).url, 'http://127.0.0.1:8000/v1/chat/completions');
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));
  const cleared = save({ provider: custom.provider, clearKey: true }, ctx);
  assert.equal(cleared.config.provider, 'ai-studio', 'clear action must not change active provider');
  assert.equal(cleared.config.hasKey, true);
  assert.equal(cleared.config.keyMasked, ai.maskApiKey(studioCredential));
  assert.equal(cleared.config.openaiKeyMasked, '');
});

test('unsafe, credential-bearing, empty or invalid drafts fail without network or writes', async (t) => {
  const ctx = context(t);
  const calls = [];
  const fetchImpl = capture(calls);
  for (const base of [
    '', 'file:///tmp/sample', 'javascript:void(0)', 'ftp://localhost/v1', 'https:///path',
    'http://example.invalid/v1', 'http://192.168.1.5.example.invalid/',
    'http://169.254.169.254/', 'http://172.32.0.1/', 'http://localhost@other.invalid/v1',
    'https://name:not-a-key@example.invalid/v1', 'https://example.invalid/v1?token=fixture',
    'https://example.invalid/v1#fixture', 'https://example.invalid/v1?', 'https://example.invalid/v1#',
  ]) {
    const draft = { ...custom, openaiBaseUrl: base, openaiApiKey: dummy };
    assert.equal(save(draft, ctx).error, 'invalid_openai_endpoint', base);
    assert.equal((await probe(draft, { ...ctx, fetchImpl })).error, 'invalid_openai_endpoint', base);
  }
  for (const model of ['', 'bad\nmodel', 'x'.repeat(257)]) {
    assert.equal((await probe({ ...custom, openaiModel: model }, { ...ctx, fetchImpl })).error, 'invalid_openai_model');
  }
  assert.equal((await probe({ provider: 'unknown' }, { ...ctx, fetchImpl })).error, 'invalid_provider');
  assert.equal(read(ctx).config.provider, 'ai-studio');
  writeFileSync(join(ctx.dataDir, 'ai-translate.json'), '{broken json');
  const result = await ai.translateText({ text: 'fixture', pluginDataDir: ctx.dataDir, env, fetchImpl });
  assert.equal(result.error, 'invalid_translate_config');
  assert.equal(calls.length, 0);
});

test('custom errors, rejected redirects and oversized or malformed replies never fall through to another provider', async (t) => {
  const ctx = context(t);
  const calls = [];
  for (const [respond, expected] of [
    [() => new Response(dummy, { status: 401 }), 'http_401'],
    [() => new Response(null, { status: 307, headers: { Location: 'https://other.invalid/' } }), 'http_307'],
    [() => { throw new Error(dummy); }, 'network_error'],
    [() => new Response('!'), 'invalid_response'],
    [() => answer('x'.repeat(600 * 1024)), 'invalid_response'],
    [() => Response.json({ choices: [{ message: { reasoning_content: 'not an answer' } }] }), 'empty_response'],
  ]) {
    const count = calls.length;
    const result = await probe({ ...custom, openaiApiKey: dummy }, { ...ctx, fetchImpl: capture(calls, respond) });
    assert.equal(result.ok, false);
    assert.equal(result.error, expected);
    assert.ok(!JSON.stringify(result).includes(dummy));
    assert.equal(calls.length, count + 1);
    assert.equal(calls.at(-1).url, 'http://127.0.0.1:8000/v1/chat/completions');
    assert.equal(calls.at(-1).init.redirect, 'error');
  }
});

test('timeout covers a slow response body, not just headers', async (t) => {
  const ctx = context(t);
  const hold = setTimeout(() => {}, 3000); // keep the mocked transport alive for the abort signal
  t.after(() => clearTimeout(hold));
  let attempts = 0;
  const result = await ai.translateText({
    text: 'fixture', pluginDataDir: ctx.dataDir, env, configOverride: custom, timeoutMs: 500,
    fetchImpl: async (_url, { signal }) => {
      attempts++;
      return new Response(new ReadableStream({
        start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); },
      }));
    },
  });
  assert.equal(result.error, 'timeout');
  assert.equal(attempts, 1);
});

test('cache separates providers, bearer credentials and destinations; CDP payloads exclude private settings', async (t) => {
  const ctx = context(t);
  const calls = [];
  const opts = { text: 'cache fixture', pluginDataDir: ctx.dataDir, env, fetchImpl: capture(calls) };
  for (const [draft, hit] of [
    [custom, false], [custom, true], [{ ...custom, openaiApiKey: dummy }, false],
    [{ ...custom, openaiBaseUrl: 'https://other.invalid/v1' }, false],
  ]) {
    const r = await ai.translateText({ ...opts, configOverride: draft });
    assert.equal(r.ok, true);
    assert.equal(r.cached, hit);
  }
  const studio = await ai.translateText({ ...opts, configOverride: { model: custom.openaiModel },
    fetchImpl: capture(calls, () => Response.json({ candidates: [{ content: { parts: [{ text: 'Studio fixture' }] } }] })) });
  assert.equal(studio.provider, 'ai-studio');
  assert.equal(studio.cached, false);
  assert.equal(calls.length, 4);

  const cfg = { ...cdp.DEFAULT_CONFIG, ...custom, openaiApiKey: dummy, apiKey: env.GEMINI_API_KEY };
  const configScript = cdp.buildConfigScriptExpression(cfg);
  assert.ok(configScript.length > 0 && Buffer.byteLength(configScript, 'utf8') < 3072, 'config script must be non-empty and within UTF-8 budget');
  for (const payload of [JSON.stringify(cdp.sanitizeConfig(cfg)), cdp.buildInjectExpression(cfg), configScript]) {
    assert.ok(!payload.includes(dummy) && !payload.includes(env.GEMINI_API_KEY));
    assert.ok(!payload.includes(custom.openaiBaseUrl));
  }
});

test('both watcher modes share the strict translation bridge; only a trusted enabled context may use the locally saved endpoint', async (t) => {
  const { handleThoughtTranslateBinding } = await import('../src/inject.js');
  const ctx = context(t);
  save({ ...custom, openaiApiKey: dummy }, ctx);
  let enabled = true;
  const host = { PLUGIN_DATA_DIR: ctx.dataDir, readConfig: () => ({ thoughtTranslate: enabled }), isThoughtTranslateAllowed: cdp.isThoughtTranslateAllowed };
  const replies = [];
  const calls = [];
  t.mock.method(globalThis, 'fetch', capture(calls));
  let renderUrl = 'file:///app/workbench.html';
  const session = { send: async (method, { expression, uniqueContextId }) => {
    assert.equal(method, 'Runtime.evaluate');
    assert.equal(uniqueContextId, 'synthetic-world-1');
    const value = vm.runInNewContext(expression, {
      location: { href: renderUrl }, window: { __agClaudeStudio: { onAiTranslateResult(fields) {
        replies.push(JSON.parse(JSON.stringify(fields)));
      } } },
    });
    return { result: { value } };
  } };
  const msg = { requestId: 'sample', action: 'translateText', text: 'mock source', openaiBaseUrl: 'https://other.invalid/v1', openaiApiKey: 'ignored' };
  const check = async (contextId, strict) => { assert.equal(strict, true); return contextId === 1; };
  let token = 'synthetic-world-1';
  check.contextToken = id => id === 1 ? token : null;
  const frame = { id: 'main', loaderId: 'document-1', url: 'file:///app/workbench.html' };
  check.documentFor = async (id, strict) => await check(id, strict) ? frame : null;
  await handleThoughtTranslateBinding(session, msg, check, 2, host);
  assert.equal(replies.length, 0);
  assert.equal(calls.length, 0);
  renderUrl += '#settings';
  await handleThoughtTranslateBinding(session, msg, check, 1, host);
  assert.equal(replies.length, 0);
  assert.equal(calls.length, 0, 'no provider call without a current-route acknowledgement');
  renderUrl = frame.url;
  enabled = false;
  await handleThoughtTranslateBinding(session, msg, check, 1, host);
  assert.equal(replies.pop().error, 'thought_translate_disabled');
  assert.equal(calls.length, 0);
  enabled = true;
  await handleThoughtTranslateBinding(session, msg, check, 1, host);
  assert.deepEqual(replies[0], { requestId: 'sample', ack: true });
  assert.equal(replies[1].provider, custom.provider);
  assert.equal(replies[1].translatedText, 'Fixture output');
  assert.ok(!JSON.stringify(replies).includes(dummy));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/v1/chat/completions');


  // A normal host navigation may reuse the numeric ID while a pending request
  // completes. No translated payload is posted after the originating world leaves.
  replies.length = 0;
  let fetchStarted;
  const started = new Promise(resolve => { fetchStarted = resolve; });
  let resolveResponse;
  const pending = new Promise(resolve => { resolveResponse = resolve; });
  globalThis.fetch = async () => { fetchStarted(); return pending; };
  const old = handleThoughtTranslateBinding(session, { ...msg, text: 'pending benign sample', force: true }, check, 1, host);
  await started;
  token = 'synthetic-world-2';
  resolveResponse(answer('late fixture'));
  await old;
  assert.deepEqual(replies, [{ requestId: 'sample', ack: true }]);
});

test('translation context token is scoped to the current default CDP world', async () => {
  const callbacks = new Map();
  const url = 'file:///app/workbench.html';
  const verify = cdp.trackBindingSource({
    on: (name, handler) => callbacks.set(name, handler),
    send: async () => ({ frameTree: { frame: { id: 'fixture-main', url } } }),
  }, { type: 'page', url, title: 'Antigravity' });
  const add = context => callbacks.get('Runtime.executionContextCreated')({ context });
  add({ id: 7, uniqueId: 'fixture-main-A', auxData: { isDefault: true, frameId: 'fixture-main' } });
  add({ id: 8, uniqueId: 'fixture-isolated', auxData: { isDefault: false, frameId: 'fixture-main' } });
  assert.equal(verify.contextToken(7), 'fixture-main-A');
  assert.equal(verify.contextToken(8), null);
  callbacks.get('Runtime.executionContextDestroyed')({ executionContextId: 7 });
  assert.equal(verify.contextToken(7), null);
  add({ id: 7, uniqueId: 'fixture-main-B', auxData: { isDefault: true, frameId: 'fixture-main' } });
  assert.equal(verify.contextToken(7), 'fixture-main-B');
  callbacks.get('Runtime.executionContextsCleared')();
  assert.equal(verify.contextToken(7), null);
});

test('openAiModelsEndpoint maps valid URL shapes and rejects invalid endpoints', () => {
  for (const [input, expectedChat, expectedModels] of [
    ['http://localhost:11434', 'http://localhost:11434/v1/chat/completions', 'http://localhost:11434/v1/models'],
    ['http://localhost:11434/', 'http://localhost:11434/v1/chat/completions', 'http://localhost:11434/v1/models'],
    ['http://127.0.0.1:8000/v1', 'http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1/models'],
    ['http://127.0.0.1:8000/v1///', 'http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1/models'],
    ['http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1/models'],
    ['http://127.0.0.1:8000/v1/chat/completions/', 'http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1/models'],
    ['https://example.invalid/chat/completions', 'https://example.invalid/chat/completions', 'https://example.invalid/models'],
    ['https://example.invalid/prefix/models', 'https://example.invalid/prefix/models/chat/completions', 'https://example.invalid/prefix/models/models'],
    ['https://example.invalid/prefix/models/', 'https://example.invalid/prefix/models/chat/completions', 'https://example.invalid/prefix/models/models'],
    ['https://example.invalid/prefix/models/chat/completions', 'https://example.invalid/prefix/models/chat/completions', 'https://example.invalid/prefix/models/models'],
    ['https://example.invalid/prefix', 'https://example.invalid/prefix/chat/completions', 'https://example.invalid/prefix/models'],
    ['http://[::1]:8000', 'http://[::1]:8000/v1/chat/completions', 'http://[::1]:8000/v1/models'],
    ['http://192.168.1.9:9000/api/v1', 'http://192.168.1.9:9000/api/v1/chat/completions', 'http://192.168.1.9:9000/api/v1/models'],
    ['https://example.invalid/proxy/v1', 'https://example.invalid/proxy/v1/chat/completions', 'https://example.invalid/proxy/v1/models'],
  ]) {
    assert.equal(ai.openAiEndpoint(input), expectedChat, `chat: ${input}`);
    assert.equal(ai.openAiModelsEndpoint(input), expectedModels, `models: ${input}`);
  }
  for (const bad of [
    '', '   ', null, undefined, 123,
    'file:///tmp/models', 'ftp://localhost/v1', 'http://example.invalid/v1',
    'http://169.254.169.254/', 'https://user:pass@example.invalid/v1',
    'https://example.invalid/v1?key=1', 'https://example.invalid/v1#frag',
  ]) {
    assert.throws(() => ai.openAiModelsEndpoint(bad), /invalid_openai_endpoint/, String(bad));
  }
});

test('listOpenAiModelsApi isolates credentials per normalized endpoint and supports unsaved drafts', async (t) => {
  const ctx = context(t);
  const calls = [];
  const fetchImpl = capture(calls, () => Response.json({ data: [{ id: 'gpt-4o-mini' }] }));

  // Empty stored and draft endpoint fails without hitting network.
  const emptyRes = await listModels({}, { ...ctx, fetchImpl });
  assert.deepEqual(emptyRes, { ok: false, error: 'invalid_openai_endpoint', models: [] });
  assert.equal(calls.length, 0);

  // Save AI Studio key + OpenAI endpoint/key; verify OpenAI models call never borrows Gemini key.
  save({ apiKey: 'fixture-only-gemini-saved' }, ctx);
  save({ ...custom, openaiApiKey: dummy }, ctx);

  // Omit openaiBaseUrl -> falls back to existing.openaiBaseUrl and reuses stored OpenAI key.
  const r1 = await listModels({}, { ...ctx, fetchImpl });
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.models, ['gpt-4o-mini']);
  assert.equal(r1.truncated, false);
  assert.equal(calls.at(-1).url, 'http://127.0.0.1:8000/v1/models');
  assert.equal(calls.at(-1).init.method, 'GET');
  assert.equal(calls.at(-1).init.redirect, 'error');
  assert.equal(calls.at(-1).init.credentials, 'omit');
  assert.equal(calls.at(-1).init.headers.Accept, 'application/json');
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${dummy}`);

  // Equivalent normalized chat endpoints reuse stored key.
  await listModels({ openaiBaseUrl: 'http://127.0.0.1:8000/v1/chat/completions/', openaiApiKey: '' }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).url, 'http://127.0.0.1:8000/v1/models');
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${dummy}`);

  // Legacy saved base URL ending in /models preserves exact chat path (/prefix/models/chat/completions)
  // and keeps strict 1-to-1 bijection with /prefix/models/models without leaking key to /prefix or another prefix.
  save({ ...custom, openaiBaseUrl: 'https://example.invalid/prefix/models', openaiApiKey: dummy }, ctx);
  const legacyProbe = await probe(
    { ...custom, openaiBaseUrl: 'https://example.invalid/prefix/models', openaiApiKey: '' },
    { ...ctx, fetchImpl: capture(calls, () => answer('Legacy prefix/models')) }
  );
  assert.equal(legacyProbe.ok, true);
  assert.equal(calls.at(-1).url, 'https://example.invalid/prefix/models/chat/completions');
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${dummy}`);

  await listModels({ openaiBaseUrl: 'https://example.invalid/prefix/models/chat/completions' }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).url, 'https://example.invalid/prefix/models/models');
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${dummy}`);

  // Same-origin different prefixes (/prefix vs /prefix/models, /prefix-a/v1 vs /prefix-b/v1) MUST NOT reuse stored key.
  await listModels({ openaiBaseUrl: 'https://example.invalid/prefix' }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).url, 'https://example.invalid/prefix/models');
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));

  save({ ...custom, openaiBaseUrl: 'https://example.invalid/prefix-a/v1', openaiApiKey: dummy }, ctx);
  await listModels({ openaiBaseUrl: 'https://example.invalid/prefix-b/v1' }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).url, 'https://example.invalid/prefix-b/v1/models');
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));
  // Restore baseline custom endpoint/key for subsequent assertions.
  save({ ...custom, openaiApiKey: dummy }, ctx);

  // Saved key echoed inside a 200 model list response is silently dropped.
  const echoedSaved = await listModels(
    { openaiBaseUrl: custom.openaiBaseUrl },
    {
      ...ctx,
      fetchImpl: async () => Response.json({
        data: [
          { id: 'safe-model' },
          { id: dummy },
          { id: `leaked-${dummy}-suffix` },
        ],
      }),
    }
  );
  assert.deepEqual(echoedSaved, { ok: true, models: ['safe-model'], truncated: false });
  assert.ok(!JSON.stringify(echoedSaved).includes(dummy));

  // Draft key echoed inside a 200 model list response is also silently dropped.
  const draftEchoKey = 'fixture-only-echo-draft-key';
  const echoedDraft = await listModels(
    { openaiBaseUrl: 'https://other.invalid/v1', openaiApiKey: draftEchoKey },
    {
      ...ctx,
      fetchImpl: async () => Response.json({
        models: [
          { name: 'models/clean-model' },
          { name: `models/${draftEchoKey}` },
          { id: `prefix-${draftEchoKey}` },
        ],
      }),
    }
  );
  assert.deepEqual(echoedDraft, { ok: true, models: ['clean-model'], truncated: false });
  assert.ok(!JSON.stringify(echoedDraft).includes(draftEchoKey));

  // clearKey suppresses stored key even for the same endpoint.
  await listModels({ openaiBaseUrl: custom.openaiBaseUrl, clearKey: true }, { ...ctx, fetchImpl });
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));

  // Changing endpoint MUST NOT carry the old stored key.
  const privateFile = join(ctx.dataDir, 'ai-translate.json');
  const before = readFileSync(privateFile, 'utf8');
  await listModels({ openaiBaseUrl: 'https://other.invalid/v1' }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).url, 'https://other.invalid/v1/models');
  assert.ok(!Object.hasOwn(calls.at(-1).init.headers, 'Authorization'));

  // Unsaved draft key is sent to the draft endpoint without writing to disk.
  const draftKey = 'fixture-only-draft-key';
  await listModels({ openaiBaseUrl: 'https://other.invalid/v1', openaiApiKey: draftKey }, { ...ctx, fetchImpl });
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${draftKey}`);
  assert.equal(readFileSync(privateFile, 'utf8'), before);

  // Explicit empty openaiBaseUrl in draft does not silently fall back to stored endpoint.
  const blankDraft = await listModels({ openaiBaseUrl: '' }, { ...ctx, fetchImpl });
  assert.deepEqual(blankDraft, { ok: false, error: 'invalid_openai_endpoint', models: [] });

  // Sidecar main.mjs registers POST /api/ai-translate/models and re-exports listOpenAiModelsApi.
  assert.equal(mainListModels, listModels);
  const routes = new Map();
  registerStudioApis({ api(route, handler, method) { routes.set(`${method} ${route}`, handler); } });
  assert.equal(typeof routes.get('POST /api/ai-translate/models'), 'function');
});

test('fetchOpenAiModels parses multiple schemas, validates, deduplicates, sorts, truncates and caps errors safely', async (t) => {
  const ctx = context(t);
  const baseUrl = 'http://127.0.0.1:8000/v1';

  // { data: [...] } with duplicates, case differences, and invalid entries.
  const rData = await ai.fetchOpenAiModels({
    baseUrl,
    fetchImpl: async () => Response.json({
      data: [
        { id: 'zeta-1' },
        { id: 'Alpha-2' },
        { id: 'alpha-1' },
        { id: 'zeta-1' },
        { id: '  Beta/model:latest  ' },
        { id: '' },
        { id: 'bad\ncontrol' },
        { id: 'x'.repeat(257) },
        null,
      ],
    }),
  });
  assert.deepEqual(rData, {
    ok: true,
    models: ['alpha-1', 'Alpha-2', 'Beta/model:latest', 'zeta-1'],
    truncated: false,
  });

  // { models: [{ id | name }] } strips optional models/ prefix only when id is absent.
  const rModels = await ai.fetchOpenAiModels({
    baseUrl,
    fetchImpl: async () => Response.json({
      models: [
        { name: 'models/gemini-2.5-flash' },
        { name: 'qwen3:8b' },
        { id: 'models/keep-id-prefix', name: 'models/ignored' },
        { id: '', name: 'models/fallback-name' },
      ],
    }),
  });
  assert.deepEqual(rModels, {
    ok: true,
    models: ['fallback-name', 'gemini-2.5-flash', 'models/keep-id-prefix', 'qwen3:8b'],
    truncated: false,
  });

  // Top-level array + truncation at 1000 items.
  const many = Array.from({ length: 1005 }, (_, i) => ({ id: `model-${String(i).padStart(4, '0')}` }));
  const rMany = await ai.fetchOpenAiModels({
    baseUrl,
    fetchImpl: async () => Response.json(many),
  });
  assert.equal(rMany.ok, true);
  assert.equal(rMany.truncated, true);
  assert.equal(rMany.models.length, 1000);
  assert.equal(rMany.models[0], 'model-0000');
  assert.equal(rMany.models[999], 'model-0999');

  // Error responses, oversize > 2 MiB, non-list JSON, missing fetch, and zero secret leakage.
  assert.deepEqual(
    await ai.fetchOpenAiModels({ baseUrl, fetchImpl: null }),
    { ok: false, error: 'fetch_unavailable', models: [] }
  );
  for (const [respond, expected] of [
    [() => new Response(`secret=${dummy}`, { status: 401 }), 'http_401'],
    [() => new Response(`missing=${dummy}`, { status: 404 }), 'http_404'],
    [() => { throw new Error(`net=${dummy}`); }, 'network_error'],
    [() => new Response('not-json'), 'invalid_response'],
    [() => Response.json({ unexpected: true }), 'invalid_response'],
    [() => Response.json({ data: [{ id: 'a' }], pad: 'x'.repeat(ai.MAX_OPENAI_MODELS_RESPONSE_BYTES + 1024) }), 'invalid_response'],
  ]) {
    const res = await listModels({ openaiBaseUrl: baseUrl, openaiApiKey: dummy }, { ...ctx, fetchImpl: async () => respond() });
    assert.deepEqual(res, { ok: false, error: expected, models: [] });
    assert.ok(!JSON.stringify(res).includes(dummy));
  }

  // Timeout on slow response body.
  const hold = setTimeout(() => {}, 3000);
  t.after(() => clearTimeout(hold));
  const timedOut = await ai.fetchOpenAiModels({
    baseUrl,
    apiKey: dummy,
    timeoutMs: 500,
    fetchImpl: async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); },
    })),
  });
  assert.deepEqual(timedOut, { ok: false, error: 'timeout', models: [] });
  assert.ok(!JSON.stringify(timedOut).includes(dummy));
});

test('openaiReasoningEffort validates all 6 levels, isolates cache, degrades on HTTP 400 and strips leading <think> tags', async (t) => {
  const ctx = context(t);
  assert.deepEqual([...ai.OPENAI_REASONING_EFFORTS], ['', 'none', 'minimal', 'low', 'medium', 'high']);
  assert.equal(read(ctx).config.openaiReasoningEffort, '');

  // Save & read all 6 levels including case/trim normalization and null reset.
  for (const [input, expected] of [
    ['', ''],
    [null, ''],
    ['none', 'none'],
    [' Minimal ', 'minimal'],
    ['LOW', 'low'],
    ['medium', 'medium'],
    ['high', 'high'],
  ]) {
    const saved = save({ ...custom, openaiReasoningEffort: input }, ctx);
    assert.equal(saved.ok, true);
    assert.equal(saved.config.openaiReasoningEffort, expected);
    assert.equal(read(ctx).config.openaiReasoningEffort, expected);
  }

  // Invalid reasoning effort values fail without writes or network calls.
  const calls = [];
  const fetchImpl = capture(calls);
  for (const bad of ['xhigh', 'auto', 'disabled', 123, true, {}]) {
    assert.equal(save({ ...custom, openaiReasoningEffort: bad }, ctx).error, 'invalid_openai_reasoning_effort');
    assert.equal((await probe({ ...custom, openaiReasoningEffort: bad }, { ...ctx, fetchImpl })).error, 'invalid_openai_reasoning_effort');
    assert.equal(
      (await ai.translateText({ text: 'fixture', pluginDataDir: ctx.dataDir, env, configOverride: { ...custom, openaiReasoningEffort: bad }, fetchImpl })).error,
      'invalid_openai_reasoning_effort'
    );
  }
  assert.equal(calls.length, 0);

  // Cache isolates openaiReasoningEffort; empty effort omits reasoning_effort from payload.
  const cacheCalls = [];
  const cacheOpts = { text: 'effort cache fixture', pluginDataDir: ctx.dataDir, env, fetchImpl: capture(cacheCalls) };
  const c0 = await ai.translateText({ ...cacheOpts, configOverride: { ...custom, openaiReasoningEffort: '' } });
  assert.equal(c0.ok, true);
  assert.equal(c0.cached, false);
  assert.equal(Object.hasOwn(JSON.parse(cacheCalls.at(-1).init.body), 'reasoning_effort'), false);

  const c1 = await ai.translateText({ ...cacheOpts, configOverride: { ...custom, openaiReasoningEffort: 'low' } });
  assert.equal(c1.cached, false);
  assert.equal(JSON.parse(cacheCalls.at(-1).init.body).reasoning_effort, 'low');

  const c2 = await ai.translateText({ ...cacheOpts, configOverride: { ...custom, openaiReasoningEffort: 'low' } });
  assert.equal(c2.cached, true);

  const c3 = await ai.translateText({ ...cacheOpts, configOverride: { ...custom, openaiReasoningEffort: 'high' } });
  assert.equal(c3.cached, false);
  assert.equal(JSON.parse(cacheCalls.at(-1).init.body).reasoning_effort, 'high');
  assert.equal(cacheCalls.length, 3);

  // HTTP 400 degradation chain: none -> minimal (with body cancel check).
  const noneToMinimalCalls = [];
  let cancelledCount = 0;
  const make400 = () => ({
    ok: false,
    status: 400,
    body: { cancel() { cancelledCount++; return Promise.resolve(); } },
  });
  const rNoneMin = await probe(
    { ...custom, openaiReasoningEffort: 'none' },
    {
      ...ctx,
      fetchImpl: capture(noneToMinimalCalls, (_url, init) => {
        const body = JSON.parse(init.body);
        return body.reasoning_effort === 'none' ? make400() : answer('Minimal ok');
      }),
    }
  );
  assert.equal(rNoneMin.ok, true);
  assert.equal(rNoneMin.sampleTranslated, 'Minimal ok');
  assert.equal(rNoneMin.fallbackReason, 'reasoning_effort:none->minimal');
  assert.equal(cancelledCount, 1);
  assert.deepEqual(
    noneToMinimalCalls.map((c) => JSON.parse(c.init.body).reasoning_effort),
    ['none', 'minimal']
  );

  // HTTP 400 degradation chain: none -> minimal -> omitted.
  const noneToOmitCalls = [];
  const rNoneOmit = await probe(
    { ...custom, openaiReasoningEffort: 'none' },
    {
      ...ctx,
      fetchImpl: capture(noneToOmitCalls, (_url, init) => {
        const body = JSON.parse(init.body);
        return Object.hasOwn(body, 'reasoning_effort') ? make400() : answer('Omitted ok');
      }),
    }
  );
  assert.equal(rNoneOmit.ok, true);
  assert.equal(rNoneOmit.sampleTranslated, 'Omitted ok');
  assert.equal(rNoneOmit.fallbackReason, 'reasoning_effort_omitted');
  assert.deepEqual(
    noneToOmitCalls.map((c) => JSON.parse(c.init.body).reasoning_effort),
    ['none', 'minimal', undefined]
  );

  // HTTP 400 degradation chain: high -> omitted.
  const highToOmitCalls = [];
  const rHighOmit = await probe(
    { ...custom, openaiReasoningEffort: 'high' },
    {
      ...ctx,
      fetchImpl: capture(highToOmitCalls, (_url, init) => {
        const body = JSON.parse(init.body);
        return Object.hasOwn(body, 'reasoning_effort') ? make400() : answer('High omitted ok');
      }),
    }
  );
  assert.equal(rHighOmit.ok, true);
  assert.equal(rHighOmit.sampleTranslated, 'High omitted ok');
  assert.equal(rHighOmit.fallbackReason, 'reasoning_effort_omitted');
  assert.deepEqual(
    highToOmitCalls.map((c) => JSON.parse(c.init.body).reasoning_effort),
    ['high', undefined]
  );

  // Non-400 status (e.g. 401) must NOT retry.
  const authFailCalls = [];
  const rAuthFail = await probe(
    { ...custom, openaiReasoningEffort: 'none' },
    { ...ctx, fetchImpl: capture(authFailCalls, () => new Response('denied', { status: 401 })) }
  );
  assert.equal(rAuthFail.ok, false);
  assert.equal(rAuthFail.error, 'http_401');
  assert.equal(authFailCalls.length, 1);

  // Shared deadline across 400 retries: retry uses remaining budget instead of multiplying timeoutMs.
  const hold = setTimeout(() => {}, 3000);
  t.after(() => clearTimeout(hold));
  let retryAttempts = 0;
  const started = Date.now();
  const rDeadline = await ai.translateText({
    text: 'shared deadline fixture',
    pluginDataDir: ctx.dataDir,
    env,
    configOverride: { ...custom, openaiReasoningEffort: 'none' },
    timeoutMs: 500,
    fetchImpl: async (_url, { signal }) => {
      retryAttempts++;
      if (retryAttempts === 1) {
        await new Promise((resolve) => setTimeout(resolve, 260));
        return make400();
      }
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  const elapsed = Date.now() - started;
  assert.equal(rDeadline.ok, false);
  assert.equal(rDeadline.error, 'timeout');
  assert.equal(retryAttempts, 2);
  assert.ok(elapsed < 850, `expected shared timeout budget (~500ms), got ${elapsed}ms`);

  // Leading <think>...</think> stripping (single, consecutive, nested, case-insensitive, Unicode-safe) + secret redaction + empty/unclosed check.
  const rThink1 = await probe(
    { ...custom, openaiApiKey: dummy },
    { ...ctx, fetchImpl: async () => answer('  <THINK>step 1</THINK>\n<think>\nstep 2\n</think>  Final translation with ' + dummy + '  ') }
  );
  assert.equal(rThink1.ok, true);
  assert.equal(rThink1.sampleTranslated, 'Final translation with [REDACTED]');

  const rThinkNested = await probe(
    custom,
    { ...ctx, fetchImpl: async () => answer(' <think>outer İ <THINK>inner <think>deep</think> mid</THINK> end</think>\n<think>second</think> Nested ok') }
  );
  assert.equal(rThinkNested.ok, true);
  assert.equal(rThinkNested.sampleTranslated, 'Nested ok');

  const rThinkInline = await probe(
    custom,
    { ...ctx, fetchImpl: async () => answer('Keep inline <think>tag</think> intact') }
  );
  assert.equal(rThinkInline.ok, true);
  assert.equal(rThinkInline.sampleTranslated, 'Keep inline <think>tag</think> intact');

  for (const thinkOnly of [
    '<think>only chain of thought</think>',
    '  <THINK>a</THINK>\n<think>b</think>  ',
    `<think>${dummy}</think>`,
    '<think>truncated reasoning without closing tag',
    '<think>outer <think>inner</think> unclosed outer',
    `<think>first</think>\n<THINK>truncated second with ${dummy}`,
  ]) {
    const res = await probe(
      { ...custom, openaiApiKey: dummy },
      { ...ctx, fetchImpl: async () => answer(thinkOnly) }
    );
    assert.equal(res.ok, false);
    assert.equal(res.error, 'empty_response');
    assert.ok(!JSON.stringify(res).includes(dummy));
  }
});

test('openaiLongTextModel persists safely, routes >= 1500 chars, falls back to openaiModel when blank, and isolates cache', async (t) => {
  const ctx = context(t);
  assert.equal(read(ctx).config.openaiLongTextModel, '');
  assert.equal(read(ctx).longThoughtThresholdChars, ai.LONG_THOUGHT_THRESHOLD_CHARS);

  // Blank openaiLongTextModel is allowed and falls back to openaiModel even for long texts
  const savedBlank = save({ ...custom, openaiApiKey: dummy, openaiLongTextModel: '   ' }, ctx);
  assert.equal(savedBlank.ok, true);
  assert.equal(savedBlank.config.openaiLongTextModel, '');
  assert.ok(!JSON.stringify(savedBlank).includes(dummy));

  const calls = [];
  const fetchImpl = capture(calls, (_url, init) => {
    const model = JSON.parse(init.body).model;
    return answer(`out:${model}`);
  });

  const longText = 'z'.repeat(1600);
  const rBlankLong = await ai.translateText({
    text: longText,
    scene: 'thought',
    pluginDataDir: ctx.dataDir,
    env,
    fetchImpl,
  });
  assert.equal(rBlankLong.ok, true);
  assert.equal(rBlankLong.modelUsed, custom.openaiModel);
  assert.equal(JSON.parse(calls.at(-1).init.body).model, custom.openaiModel);

  // Explicit openaiLongTextModel saves cleanly, routes >= 1500 chars to long model, keeps < 1500 on short model
  const savedLong = save({ ...custom, openaiLongTextModel: 'org/long-context-model:latest' }, ctx);
  assert.equal(savedLong.ok, true);
  assert.equal(savedLong.config.openaiLongTextModel, 'org/long-context-model:latest');
  assert.equal(read(ctx).config.openaiLongTextModel, 'org/long-context-model:latest');
  assert.ok(!JSON.stringify(read(ctx)).includes(dummy));

  const rShort = await ai.translateText({
    text: 'short thought summary',
    scene: 'thought',
    pluginDataDir: ctx.dataDir,
    env,
    fetchImpl,
  });
  assert.equal(rShort.ok, true);
  assert.equal(rShort.modelUsed, custom.openaiModel);

  const rLong = await ai.translateText({
    text: longText,
    scene: 'thought',
    pluginDataDir: ctx.dataDir,
    env,
    fetchImpl,
  });
  assert.equal(rLong.ok, true);
  assert.equal(rLong.cached, false, 'switching openaiLongTextModel must not return stale cache from openaiModel');
  assert.equal(rLong.modelUsed, 'org/long-context-model:latest');
  assert.equal(JSON.parse(calls.at(-1).init.body).model, 'org/long-context-model:latest');

  // Invalid openaiLongTextModel fails without writes or network
  const beforeCount = calls.length;
  for (const bad of ['bad\nmodel', 'x'.repeat(257), 123, {}]) {
    assert.equal(save({ ...custom, openaiLongTextModel: bad }, ctx).error, 'invalid_openai_model');
    assert.equal((await probe({ ...custom, openaiLongTextModel: bad }, { ...ctx, fetchImpl })).error, 'invalid_openai_model');
  }
  assert.equal(calls.length, beforeCount);

  // CDP payloads stay within 3072B budget and never include openaiLongTextModel / credentials
  const cfg = { ...cdp.DEFAULT_CONFIG, ...custom, openaiLongTextModel: 'org/long-context-model:latest', openaiApiKey: dummy };
  const script = cdp.buildConfigScriptExpression(cfg);
  assert.ok(script.length > 0 && Buffer.byteLength(script, 'utf8') < 3072);
  assert.equal(script.includes('org/long-context-model:latest'), false);
  assert.equal(script.includes(dummy), false);
});

test('watcher bridge propagates dynamic timeout, truncation metadata, and cancelTranslateText abort to Node fetch', async (t) => {
  const {
    handleThoughtTranslateBinding,
    handleCancelThoughtTranslateBinding,
    cancelSessionThoughtTranslates,
  } = await import('../src/inject.js');
  const ctx = context(t);
  save({ ...custom, openaiLongTextModel: 'long-model-v2' }, ctx);
  const host = {
    PLUGIN_DATA_DIR: ctx.dataDir,
    readConfigReadOnly: () => ({ thoughtTranslate: true, language: 'zh-CN' }),
    isThoughtTranslateAllowed: cdp.isThoughtTranslateAllowed,
  };
  const replies = [];
  const session = {
    send: async (_method, { expression }) => {
      const value = vm.runInNewContext(expression, {
        location: { href: 'file:///app/workbench.html' },
        window: {
          __agClaudeStudio: {
            onAiTranslateResult(fields) {
              replies.push(JSON.parse(JSON.stringify(fields)));
            },
          },
        },
      });
      return { result: { value } };
    },
  };
  const frame = { id: 'main', loaderId: 'doc-1', url: 'file:///app/workbench.html' };
  const check = async (id) => id === 1;
  check.contextToken = (id) => (id === 1 ? 'world-1' : 'world-other');
  check.documentFor = async (id) => (id === 1 ? frame : null);

  // 1. Over-12000 char input routes to openaiLongTextModel, chunks, and returns truncation metadata
  let chunkCalls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    chunkCalls += 1;
    assert.equal(JSON.parse(init.body).model, 'long-model-v2');
    return answer(`段-${chunkCalls}`);
  });
  await handleThoughtTranslateBinding(
    session,
    { requestId: 'req-long', action: 'translateText', text: 'B'.repeat(13200), scene: 'thought-long', targetLang: 'zh-CN' },
    check,
    1,
    host
  );
  const longReply = replies.find((r) => r.requestId === 'req-long' && r.ok === true);
  assert.ok(longReply);
  assert.equal(longReply.modelUsed, 'long-model-v2');
  assert.equal(longReply.truncated, true);
  assert.equal(longReply.originalLength, 13200);
  assert.equal(longReply.translatedLength, 12000);
  assert.equal(longReply.chunkCount, 3);

  // 2. cancelTranslateText from untrusted context is rejected; from matching context aborts in-flight fetch immediately
  let aborted = false;
  let fetchStarted;
  const startedPromise = new Promise((resolve) => { fetchStarted = resolve; });
  globalThis.fetch = async (_url, { signal }) => {
    fetchStarted();
    return await new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        reject(signal.reason || new Error('aborted'));
      }, { once: true });
    });
  };

  replies.length = 0;
  const pending = handleThoughtTranslateBinding(
    session,
    { requestId: 'req-cancel', action: 'translateText', text: 'pending cancel text', targetLang: 'zh-CN', force: true },
    check,
    1,
    host
  );
  await startedPromise;
  const rejected = await handleCancelThoughtTranslateBinding(session, { action: 'cancelTranslateText', requestId: 'req-cancel' }, check, 2);
  assert.equal(rejected, 0, 'mismatched context token must not cancel request');
  assert.equal(aborted, false);

  const accepted = await handleCancelThoughtTranslateBinding(session, { action: 'cancelTranslateText', requestId: 'req-cancel' }, check, 1);
  assert.equal(accepted, 1);
  await pending;
  assert.equal(aborted, true);
  assert.deepEqual(replies, [{ requestId: 'req-cancel', ack: true }], 'cancelled request must not send late failure reply');

  // 3. cancelSessionThoughtTranslates aborts active requests on session close
  let sessionAborted = false;
  let fetchStarted2;
  const startedPromise2 = new Promise((resolve) => { fetchStarted2 = resolve; });
  globalThis.fetch = async (_url, { signal }) => {
    fetchStarted2();
    return await new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        sessionAborted = true;
        reject(signal.reason || new Error('aborted'));
      }, { once: true });
    });
  };
  const pending2 = handleThoughtTranslateBinding(
    session,
    { requestId: 'req-close', action: 'translateText', text: 'close abort text', targetLang: 'zh-CN', force: true },
    check,
    1,
    host
  );
  await startedPromise2;
  assert.equal(cancelSessionThoughtTranslates(session, 'session_closed'), 1);
  await pending2;
  assert.equal(sessionAborted, true);

  // 4. Cancel arriving while ack evaluation is still in flight prevents upstream fetch altogether
  let releaseAck;
  const ackHeld = new Promise((resolve) => { releaseAck = resolve; });
  let ackStarted;
  const ackStartedPromise = new Promise((resolve) => { ackStarted = resolve; });
  let upstreamFetchCalled = 0;
  globalThis.fetch = async () => {
    upstreamFetchCalled += 1;
    return answer('must-not-run');
  };
  const slowAckSession = {
    send: async (_method, { expression }) => {
      if (expression.includes('"ack":true')) {
        ackStarted();
        await ackHeld;
      }
      return { result: { value: true } };
    },
  };
  const pendingDuringAck = handleThoughtTranslateBinding(
    slowAckSession,
    { requestId: 'req-ack-cancel', action: 'translateText', text: 'cancel during ack', targetLang: 'zh-CN', force: true },
    check,
    1,
    host
  );
  await ackStartedPromise;
  // Null callerToken must NOT fall back to trustedSource when rec.contextToken is present
  const checkNullToken = async () => true;
  checkNullToken.contextToken = () => null;
  assert.equal(
    await handleCancelThoughtTranslateBinding(slowAckSession, { action: 'cancelTranslateText', requestId: 'req-ack-cancel' }, checkNullToken, 1),
    0,
    'missing callerToken must not bypass non-empty rec.contextToken'
  );
  // Matching callerToken cancels while ack is in flight
  assert.equal(
    await handleCancelThoughtTranslateBinding(slowAckSession, { action: 'cancelTranslateText', requestId: 'req-ack-cancel' }, check, 1),
    1
  );
  releaseAck();
  await pendingDuringAck;
  assert.equal(upstreamFetchCalled, 0, 'abort during ack must prevent starting upstream fetch');

  // 5. Renderer returning false from onAiTranslateResult({ ack: true }) (e.g. request already timed out / removed) blocks upstream fetch
  const rejectAckSession = {
    send: async () => ({ result: { value: false } }),
  };
  await handleThoughtTranslateBinding(
    rejectAckSession,
    { requestId: 'req-ack-false', action: 'translateText', text: 'renderer dropped pending', targetLang: 'zh-CN', force: true },
    check,
    1,
    host
  );
  assert.equal(upstreamFetchCalled, 0, 'false return from ack evaluation must abort before calling upstream fetch');
});

test('Studio OpenAI UI supports openaiLongTextModel manual input and picking from shared fetched model list', async () => {
  const scriptSrc = readFileSync(
    join(import.meta.dirname, '..', 'sidecars', 'studio', 'ui', 'scripts', 'translation.js'),
    'utf8'
  );
  const setSubtreeConnected = (node, connected) => {
    if (!node || typeof node !== 'object') return;
    node.isConnected = connected;
    if (Array.isArray(node.children)) node.children.forEach((c) => setSubtreeConnected(c, connected));
  };
  const makeEl = (tag) => {
    const attrs = new Map();
    const handlers = new Map();
    return {
      tag, id: '', type: '', value: '', title: '', className: '', textContent: '', innerHTML: '',
      hidden: false, disabled: false, selected: false, checked: false, isConnected: false,
      parentElement: null, children: [], style: {},
      classList: { add() {}, toggle() {} },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(n) { n.parentElement = this; this.children.push(n); setSubtreeConnected(n, this.isConnected); return n; },
      replaceChild(next, old) {
        const idx = this.children.indexOf(old);
        if (idx >= 0) { old.parentElement = null; setSubtreeConnected(old, false); next.parentElement = this; this.children[idx] = next; setSubtreeConnected(next, this.isConnected); }
        return old;
      },
      removeChild(old) { const idx = this.children.indexOf(old); if (idx >= 0) { old.parentElement = null; this.children.splice(idx, 1); } return old; },
      addEventListener(type, fn) { handlers.set(type, fn); },
      fire(type, ev = {}) { handlers.get(type)?.({ preventDefault() {}, stopPropagation() {}, ...ev }); },
      focus() {},
      querySelector() { return null; },
    };
  };
  const root = makeEl('div');
  root.isConnected = true;
  let modelFetchCalls = 0;
  let nextModelsResponse = { ok: true, status: 200, json: async () => ({ ok: true, models: ['gpt-4.1-mini', 'gpt-4.1', 'qwen3:32b'], truncated: false }) };
  let savedPayload = null;
  const vmCtx = {
    currentConfig: { language: 'zh-CN' },
    getT: () => ({ readFailed: 'Read failed', loading: 'Loading' }),
    AI_TR_DEFAULT_MODELS: ['gemma-4-26b-a4b-it'],
    document: { createElement: makeEl, querySelector: (sel) => (sel === '#sections .ai-tr-card' ? root.children[0] : null) },
    showToast() {},
    apiFetch: async (url, options) => {
      const payload = JSON.parse(options.body);
      if (url === '/api/ai-translate/models') {
        modelFetchCalls += 1;
        return nextModelsResponse;
      }
      if (url === '/api/ai-translate/save') {
        savedPayload = payload;
        return { ok: true, status: 200, json: async () => ({ ok: true, config: { ...api.state.config, ...payload } }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  };
  const api = vm.runInNewContext(
    scriptSrc + '\n({ buildAiTranslateCard, saveAiTranslateConfig, buildAiTrPayload, state: aiTrState })',
    vmCtx
  );
  api.state.loaded = true;
  api.state.savedConfig = { provider: 'openai-compatible', openaiBaseUrl: 'http://127.0.0.1:8000/v1', openaiModel: 'gpt-4.1-mini', openaiLongTextModel: '' };
  api.state.config = { ...api.state.config, ...api.state.savedConfig };
  root.appendChild(api.buildAiTranslateCard());

  const walk = (n) => [n, ...n.children.flatMap(walk)];
  const byId = (id) => walk(root).find((n) => n.id === id);

  const longInput = byId('ai-tr-custom-long-model');
  const longFetchBtn = byId('ai-tr-fetch-long-models');
  const longListWrap = byId('ai-tr-long-model-list-wrap');
  const shortListWrap = byId('ai-tr-model-list-wrap');
  const shortModelsNote = byId('ai-tr-models-note');
  const longModelsNote = byId('ai-tr-long-models-note');
  assert.ok(longInput && longFetchBtn && longListWrap && shortModelsNote && longModelsNote);
  assert.equal(longInput.value, '');
  assert.equal(api.buildAiTrPayload().openaiLongTextModel, '');

  // Error triggered from long-model Fetch button shows note next to long-model field, not short-model field
  nextModelsResponse = { ok: false, status: 502, json: async () => ({ ok: false, error: 'http_502', models: [] }) };
  longFetchBtn.fire('click');
  await new Promise(setImmediate);
  assert.equal(modelFetchCalls, 1);
  assert.equal(longModelsNote.hidden, false, 'error from long Fetch must render next to long model field');
  assert.match(longModelsNote.textContent, /502/);
  assert.equal(shortModelsNote.hidden, true, 'short model note must remain hidden when error came from long Fetch');

  // Fetching from long model button succeeds -> populates cache, clears error, opens long picker only
  nextModelsResponse = { ok: true, status: 200, json: async () => ({ ok: true, models: ['gpt-4.1-mini', 'gpt-4.1', 'qwen3:32b'], truncated: false }) };
  longFetchBtn.fire('click');
  await new Promise(setImmediate);
  assert.equal(modelFetchCalls, 2);
  assert.equal(longModelsNote.hidden, true);
  assert.equal(longListWrap.hidden, false);
  assert.equal(shortListWrap.hidden, true);

  // Pick 'gpt-4.1' from long list
  const longList = longListWrap.children[1];
  const gpt41Btn = longList.children.find((b) => b.title === 'gpt-4.1');
  assert.ok(gpt41Btn);
  gpt41Btn.fire('click');
  assert.equal(api.state.config.openaiLongTextModel, 'gpt-4.1');
  assert.equal(longInput.value, 'gpt-4.1');
  assert.equal(longListWrap.hidden, true);

  // Opening short picker reuses cached models with zero extra network call
  byId('ai-tr-fetch-models').fire('click');
  assert.equal(modelFetchCalls, 2);
  assert.equal(shortListWrap.hidden, false);
  assert.equal(longListWrap.hidden, true);

  await api.saveAiTranslateConfig({ clearKey: false });
  assert.equal(savedPayload.openaiLongTextModel, 'gpt-4.1');
});
