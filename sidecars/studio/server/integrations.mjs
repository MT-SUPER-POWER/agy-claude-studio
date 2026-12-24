import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  cdp,
  notifyCore,
  aiTranslateCore,
  scriptsCore,
  PLUGIN_ROOT_DIR,
  resolveNotifyDir,
  resolveAiTranslateDir,
  resolveScriptsDir,
} from './shared.mjs';

function ensureDefaultStarterScripts(dataDir, pluginRootDir = PLUGIN_ROOT_DIR) {
  const filePath = scriptsCore.getScriptsFilePath(dataDir);
  if (existsSync(filePath)) return;
  const changelogScript = join(pluginRootDir, 'scripts', 'fetch-agy-changelog.mjs');
  if (!existsSync(changelogScript)) return;
  try {
    scriptsCore.writeScriptsConfig(dataDir, [
      {
        id: 'agy_changelog_ver',
        name: 'Antigravity 更新日志 (ver)',
        command: 'node',
        scriptPath: changelogScript,
        args: [],
        cwd: pluginRootDir,
        timeoutSec: 45,
      },
    ]);
  } catch {}
}

function getScriptsApi({ dataDir = resolveScriptsDir(), pluginRootDir = PLUGIN_ROOT_DIR, seedDefaults = true } = {}) {
  if (seedDefaults) ensureDefaultStarterScripts(dataDir, pluginRootDir);
  const scripts = scriptsCore.readScriptsConfig(dataDir);
  return { ok: true, scripts };
}

function upsertScriptApi(data, { dataDir = resolveScriptsDir() } = {}) {
  const payload = data && typeof data === 'object' && data.script ? data.script : data;
  return scriptsCore.upsertCustomScript(dataDir, payload);
}

function deleteScriptApi(data, { dataDir = resolveScriptsDir() } = {}) {
  const id = data && typeof data === 'object' ? data.id : data;
  return scriptsCore.deleteCustomScript(dataDir, id);
}

async function runScriptApi(data, { dataDir = resolveScriptsDir() } = {}) {
  const id = data && typeof data === 'object' ? data.id : data;
  return scriptsCore.runCustomScript(dataDir, id);
}

const PRIVATE_NOTIFY_FIELDS = {
  serverchan: ['sendKey', 'apiUrl'],
  bark: ['deviceKey', 'serverUrl'],
  ntfy: ['token', 'serverUrl', 'topic'],
  feishu: ['webhookUrl'],
  dingtalk: ['webhookUrl'],
  wecom: ['webhookUrl'],
  telegram: ['botToken', 'chatId', 'apiBase'],
  webhook: ['webhookUrl', 'authHeader'],
};

function publicNotifyConfig(config) {
  const channels = {};
  const savedFields = {};
  for (const [name, settings] of Object.entries(config.channels)) {
    channels[name] = { ...settings };
    savedFields[name] = [];
    for (const field of PRIVATE_NOTIFY_FIELDS[name]) {
      const defaultValue = notifyCore.DEFAULT_NOTIFY_CONFIG.channels[name][field];
      if (settings[field] && settings[field] !== defaultValue) savedFields[name].push(field);
      if (settings[field] !== defaultValue) delete channels[name][field];
    }
  }
  return { config: { ...config, channels }, savedFields, configured: notifyCore.isChannelConfigured(config) };
}

// A different server may not reuse private credentials OR recipient identifiers.
function prepareNotifyUpdate(input, base) {
  const config = notifyCore.sanitizeNotifyConfig(input, base);
  for (const [channel, dest] of [
    ['bark', 'serverUrl'], ['ntfy', 'serverUrl'],
    ['telegram', 'apiBase'], ['webhook', 'webhookUrl'],
  ]) {
    if (config.channels[channel][dest] === base.channels[channel][dest]) continue;
    for (const field of PRIVATE_NOTIFY_FIELDS[channel]) {
      if (field !== dest && !Object.hasOwn(input?.channels?.[channel] || {}, field)) {
        config.channels[channel][field] = '';
      }
    }
  }
  return config;
}

function getNotifyConfigApi({ dataDir = resolveNotifyDir() } = {}) {
  const config = notifyCore.readNotifyConfig(dataDir);
  return {
    ok: true,
    ...publicNotifyConfig(config),
    channels: notifyCore.CHANNEL_LIST,
  };
}

function saveNotifyConfigApi(data, { dataDir = resolveNotifyDir() } = {}) {
  const payload = data && typeof data === 'object' && data.config ? data.config : data;
  const merged = prepareNotifyUpdate(payload, notifyCore.readNotifyConfig(dataDir, { strict: true }));
  const saved = notifyCore.writeNotifyConfig(dataDir, merged, false);
  return { ok: true, ...publicNotifyConfig(saved.config) };
}

async function testNotifyApi(
  data,
  {
    dataDir = resolveNotifyDir(),
    fetchFn = typeof fetch === 'function' ? fetch : null,
    language = cdp.readConfig().language,
  } = {}
) {
  const baseCfg = notifyCore.readNotifyConfig(dataDir);
  const rawCandidate =
    data && typeof data === 'object' && data.config
      ? data.config
      : data && typeof data === 'object'
      ? data
      : null;
  const effectiveCfg = rawCandidate
    ? prepareNotifyUpdate(rawCandidate, baseCfg)
    : baseCfg;

  if (!notifyCore.isChannelConfigured(effectiveCfg)) {
    return {
      ok: false,
      channel: effectiveCfg.channel,
      status: 0,
      error: 'not_configured',
      configured: false,
    };
  }

  let title = '🔔 [Claude Studio] 测试推送通知';
  let body =
    '通道连接验证成功！后续当 Antigravity 完成耗时任务或执行异常时，将由本地 Stop Hook 自动推送到你的手机（不消耗模型上下文）。';
  if (language === 'en') {
    title = '🔔 [Claude Studio] Test Push Notification';
    body =
      'Connection verified! Mobile notifications will trigger automatically via the local Stop Hook when tasks finish or error (without consuming model context).';
  } else if (language === 'ja') {
    title = '🔔 [Claude Studio] テスト通知';
    body =
      'プッシュ設定のテストに成功しました。タスク完了・エラー時にローカルの Stop Hook 経由で自動通知します（モデルコンテキストを消費しません）。';
  } else if (language === 'zh-TW' || language === 'yue') {
    title = '🔔 [Claude Studio] 測試推播通知';
    body =
      '連線驗證成功！後續當 Antigravity 完成耗時任務或執行異常時，將由本地 Stop Hook 自動推播至手機（不消耗模型上下文）。';
  }

  const msg = {
    title,
    body,
    level: 'info',
    workspace: 'Claude Studio',
    durationSec: 18,
    terminationReason: 'NO_TOOL_CALL',
    conversationId: 'test',
    timestamp: new Date().toISOString(),
  };

  const result = await notifyCore.deliverNotification(effectiveCfg, msg, { fetchFn, timeoutMs: 6000 });
  if (result.ok || result.error === 'timeout' || result.error === 'network error') return result;
  return { ...result, error: result.status >= 400 ? `HTTP ${result.status}` : 'provider_rejected' };
}

function getAiTranslateConfigApi({ dataDir = resolveAiTranslateDir(), env = process.env } = {}) {
  const config = aiTranslateCore.readAiTranslateConfig(dataDir, { strict: true });
  return {
    ok: true,
    config: aiTranslateCore.toPublicAiTranslateConfig(config, env),
    models: aiTranslateCore.AI_TRANSLATE_MODELS,
    longThoughtThresholdChars: aiTranslateCore.LONG_THOUGHT_THRESHOLD_CHARS,
  };
}

// Both save and the explicit connection test use exactly the same unsaved draft.
function aiTranslatePatch(input, existing, { testDraft = false } = {}) {
  if (!input || typeof input !== 'object') return {};
  const provider = Object.hasOwn(input, 'provider') ? input.provider : existing.provider;
  if (provider !== 'ai-studio' && provider !== 'openai-compatible') throw new Error('invalid_provider');
  const isCustom = provider === 'openai-compatible';
  const keyField = isCustom ? 'openaiApiKey' : 'apiKey';
  // Clear only the selected provider's private credential, without switching providers
  // or committing unrelated drafts.
  if (input.clearKey === true && !testDraft) return { [keyField]: '' };
  const patch = { provider };
  // A blank password entry means unchanged; a different destination invalidates the saved key in core.
  if (input.clearKey === true) patch[keyField] = '';
  else if (typeof input[keyField] === 'string' && input[keyField].trim()) patch[keyField] = input[keyField];
  const fields = isCustom
    ? ['openaiBaseUrl', 'openaiModel', 'openaiLongTextModel', 'openaiReasoningEffort']
    : ['model', 'fallbackModel', 'longTextModel'];
  for (const field of [...fields, 'customPrompt']) {
    if (Object.hasOwn(input, field)) patch[field] = input[field];
  }
  return patch;
}

function aiConfigError(error) {
  return {
    ok: false,
    error: [
      'invalid_provider',
      'invalid_openai_model',
      'invalid_openai_endpoint',
      'invalid_openai_reasoning_effort',
    ].includes(error.message)
      ? error.message
      : 'invalid_translate_config',
  };
}

function saveAiTranslateConfigApi(data, { dataDir = resolveAiTranslateDir(), env = process.env } = {}) {
  const input = data?.config || data;
  try {
    const existing = aiTranslateCore.readAiTranslateConfig(dataDir, { strict: true });
    const next = aiTranslateCore.sanitizeAiTranslateConfig(aiTranslatePatch(input, existing), existing);
    const saved = aiTranslateCore.writeAiTranslateConfig(dataDir, next, false);
    return {
      ok: true,
      config: aiTranslateCore.toPublicAiTranslateConfig(saved.config, env),
      models: aiTranslateCore.AI_TRANSLATE_MODELS,
      longThoughtThresholdChars: aiTranslateCore.LONG_THOUGHT_THRESHOLD_CHARS,
    };
  } catch (error) {
    return aiConfigError(error);
  }
}

async function testAiTranslateApi(
  data,
  {
    dataDir = resolveAiTranslateDir(),
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    language = cdp.readConfig().language,
    env = process.env,
  } = {}
) {
  const input = data && typeof data === 'object' && data.config ? data.config : data;
  const sampleOriginal =
    'Inspecting legacy companion assets confirms only the icon file is still required by the installer build script.';
  let configOverride;
  try {
    const existing = aiTranslateCore.readAiTranslateConfig(dataDir, { strict: true });
    configOverride = aiTranslatePatch(input, existing, { testDraft: true });
  } catch (error) {
    return aiConfigError(error);
  }
  const targetLang =
    typeof input?.targetLang === 'string' && input.targetLang.trim()
      ? input.targetLang.trim()
      : language || 'zh-CN';
  const res = await aiTranslateCore.translateText({
    text: sampleOriginal,
    targetLang,
    scene: 'thought',
    pluginDataDir: dataDir,
    configOverride,
    force: true, // test current reachability, never a previous sample from cache
    fetchImpl,
    env,
  });
  return {
    ok: Boolean(res.ok),
    provider: res.provider || '',
    modelUsed: res.modelUsed || '',
    latencyMs: Number(res.latencyMs || 0),
    sampleOriginal,
    sampleTranslated: res.translatedText || '',
    fallbackReason: res.fallbackReason || '',
    error: res.error || '',
    errorCategory: res.errorCategory || '',
  };
}

async function listOpenAiModelsApi(
  data,
  {
    dataDir = resolveAiTranslateDir(),
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    env = process.env,
  } = {}
) {
  void env;
  const input = data && typeof data === 'object' && data.config && typeof data.config === 'object'
    ? data.config
    : (data && typeof data === 'object' ? data : {});
  let existing;
  try {
    existing = aiTranslateCore.readAiTranslateConfig(dataDir, { strict: true });
  } catch (error) {
    return { ok: false, error: aiConfigError(error).error, models: [] };
  }
  const hasDraftUrl = Object.hasOwn(input, 'openaiBaseUrl') && input.openaiBaseUrl !== undefined;
  const rawBaseUrl = hasDraftUrl ? input.openaiBaseUrl : existing.openaiBaseUrl;
  let targetBaseUrl;
  try {
    targetBaseUrl = aiTranslateCore.normalizeOpenAiBaseUrl(rawBaseUrl);
  } catch {
    return { ok: false, error: 'invalid_openai_endpoint', models: [] };
  }
  if (!targetBaseUrl) {
    return { ok: false, error: 'invalid_openai_endpoint', models: [] };
  }
  let apiKey = '';
  if (input.clearKey === true) {
    apiKey = '';
  } else if (typeof input.openaiApiKey === 'string' && input.openaiApiKey.trim()) {
    apiKey = input.openaiApiKey;
  } else if (
    existing.openaiBaseUrl &&
    aiTranslateCore.openAiEndpoint(targetBaseUrl) === aiTranslateCore.openAiEndpoint(existing.openaiBaseUrl) &&
    aiTranslateCore.openAiModelsEndpoint(targetBaseUrl) === aiTranslateCore.openAiModelsEndpoint(existing.openaiBaseUrl)
  ) {
    apiKey = existing.openaiApiKey;
  }
  return aiTranslateCore.fetchOpenAiModels({
    baseUrl: targetBaseUrl,
    apiKey,
    fetchImpl,
  });
}

export {
  getScriptsApi,
  upsertScriptApi,
  deleteScriptApi,
  runScriptApi,
  getNotifyConfigApi,
  saveNotifyConfigApi,
  testNotifyApi,
  getAiTranslateConfigApi,
  saveAiTranslateConfigApi,
  testAiTranslateApi,
  listOpenAiModelsApi,
};
