// Zero-dependency multi-provider translation engine & isolated key storage for Claude Studio.
// Node-only (watcher CDP bridge + studio sidecar). Never bundled or injected into renderer pages.
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const { isIPv4 } = require('node:net');
const path = require('node:path');
const cdp = require('./cdp.js');

const MAX_TRANSLATE_TEXT_LEN = 12000;
const LONG_THOUGHT_THRESHOLD_CHARS = 1500;
const CHUNK_SPLIT_THRESHOLD_CHARS = 4200;
const CHUNK_CONCURRENCY_LIMIT = 2;
const MAX_CUSTOM_PROMPT_LEN = 500;
const TRANSLATE_CACHE_MAX = 200;
const DEFAULT_TIMEOUT_MS = 12000;
const MAX_ATTEMPT_TIMEOUT_MS = 32000;
const MAX_TOTAL_TIMEOUT_MS = 90000;
const FRONTEND_TIMEOUT_BUFFER_MS = 2500;
const MAX_OPENAI_RESPONSE_BYTES = 512 * 1024;
const MAX_OPENAI_MODELS_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_OPENAI_MODELS_COUNT = 1000;
const OPENAI_PROVIDER = 'openai-compatible';
const OPENAI_REASONING_EFFORTS = Object.freeze(['', 'none', 'minimal', 'low', 'medium', 'high']);

const AI_TRANSLATE_MODELS = [
  {
    id: 'gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B MoE',
    quota: '30 RPM / 14.4K RPD',
    role: '思考摘要默认主力',
    description: 'Gemma 4 26B MoE · 30 RPM / 14.4K RPD，思考摘要默认主力',
  },
  {
    id: 'gemma-4-31b-it',
    label: 'Gemma 4 31B',
    quota: '30 RPM / 14.4K RPD',
    role: '高精度备用',
    description: 'Gemma 4 31B · 30 RPM / 14.4K RPD，高精度备用',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    quota: '15 RPM / 250K TPM / 500 RPD',
    role: '长文默认主力',
    description: 'Gemini 3.5 Flash Lite · 15 RPM / 250K TPM / 500 RPD，长文默认主力',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    quota: '15 RPM / 250K TPM / 500 RPD',
    role: '长文备用',
    description: 'Gemini 3.1 Flash Lite · 15 RPM / 250K TPM / 500 RPD',
  },
];

const DEFAULT_AI_TRANSLATE_CONFIG = {
  provider: 'ai-studio',
  openaiBaseUrl: '',
  openaiModel: '',
  openaiLongTextModel: '',
  openaiApiKey: '',
  openaiReasoningEffort: '',
  apiKey: '',
  model: 'gemma-4-26b-a4b-it',
  fallbackModel: 'gemma-4-31b-it',
  longTextModel: 'gemini-3.5-flash-lite',
  customPrompt: '',
};

const translateCache = new Map();
const inFlightRequests = new Map();

function isUnresolvedVar(raw) {
  const s = String(raw || '').trim();
  return !s || s.includes('${');
}

function resolveAiTranslateDataDir(env = process.env, fallbackDir = null) {
  const testOverride = String(env?.AGY_CLAUDE_STUDIO_AI_TRANSLATE_DATA_DIR || '').trim();
  if (!isUnresolvedVar(testOverride)) {
    return path.resolve(testOverride);
  }
  const cdpResolved = cdp.resolvePluginDataDir(env);
  if (cdpResolved) {
    return cdpResolved;
  }
  if (fallbackDir !== undefined && fallbackDir !== null && fallbackDir !== '') {
    if (typeof fallbackDir !== 'string') {
      throw new TypeError(`Expected fallbackDir to be a string, got ${typeof fallbackDir}`);
    }
    return path.resolve(fallbackDir);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
}

function getAiTranslateConfigPath(dataDir) {
  if (dataDir !== undefined && dataDir !== null && dataDir !== '' && typeof dataDir !== 'string') {
    throw new TypeError(`Expected dataDir to be a string, got ${typeof dataDir}`);
  }
  const dir = dataDir ? path.resolve(dataDir) : resolveAiTranslateDataDir();
  return path.join(dir, 'ai-translate.json');
}

function sanitizeApiKey(raw) {
  if (raw === undefined || raw === null) return '';
  return String(raw).replace(/[\r\n\0]/g, '').trim().slice(0, 512);
}

function sanitizeModelId(raw, fallback) {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 128) : '';
  if (!s || !/^[a-zA-Z0-9._-]+$/.test(s)) return fallback;
  return s;
}

function sanitizeOptionalModelId(raw, fallback) {
  if (raw === '' || raw === null) return '';
  if (typeof raw !== 'string') return fallback;
  const s = raw.trim().slice(0, 128);
  if (!s) return '';
  if (!/^[a-zA-Z0-9._-]+$/.test(s)) return fallback;
  return s;
}

function normalizeOpenAiBaseUrl(raw) {
  if (raw === '') return '';
  const value = typeof raw === 'string' ? raw.trim() : '';
  // Reject URL userinfo, queries/fragments (even empty ones), and ambiguous browser URL syntax.
  if (!/^https?:\/\/[^/]/i.test(value) || value.length > 2048 ||
      /[\s\u0000-\u001f\u007f\\?#]/.test(value) || /^https?:\/\/[^/]*@/i.test(value)) {
    throw new Error('invalid_openai_endpoint');
  }
  let url;
  try { url = new URL(value); } catch { throw new Error('invalid_openai_endpoint'); }
  if (url.protocol === 'http:') {
    // Use parsed, canonical IP literals. Never trust an arbitrary DNS name to stay on the LAN.
    const host = url.hostname;
    const privateHost = host === 'localhost' || host === '[::1]' ||
      (isIPv4(host) && /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)) ||
      /^\[f[cd][0-9a-f]{2}:/.test(host);
    if (!privateHost) throw new Error('invalid_openai_endpoint');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function openAiApiBase(baseUrl) {
  const normalized = normalizeOpenAiBaseUrl(baseUrl);
  if (!normalized) return '';
  const { origin, pathname } = new URL(normalized);
  if (pathname === '/') return `${origin}/v1`;
  if (pathname.endsWith('/chat/completions')) {
    return `${origin}${pathname.slice(0, -'/chat/completions'.length)}`;
  }
  return `${origin}${pathname}`;
}

function openAiEndpoint(baseUrl) {
  const apiBase = openAiApiBase(baseUrl);
  return apiBase ? `${apiBase}/chat/completions` : '';
}

function openAiModelsEndpoint(baseUrl) {
  const apiBase = openAiApiBase(baseUrl);
  if (!apiBase) throw new Error('invalid_openai_endpoint');
  return `${apiBase}/models`;
}

function customModel(raw) {
  const model = typeof raw === 'string' ? raw.trim() : null;
  if (model === null || model.length > 256 || /[\u0000-\u001f\u007f]/.test(model)) throw new Error('invalid_openai_model');
  // Model is an opaque JSON body field: Ollama tags and provider/model identifiers are valid.
  return model;
}

function optionalCustomModel(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  return customModel(raw);
}

function sanitizeOpenAiReasoningEffort(raw) {
  if (raw === '' || raw === null) return '';
  if (typeof raw !== 'string') throw new Error('invalid_openai_reasoning_effort');
  const value = raw.trim().toLowerCase();
  if (!OPENAI_REASONING_EFFORTS.includes(value)) {
    throw new Error('invalid_openai_reasoning_effort');
  }
  return value;
}

function sanitizeCustomPrompt(raw) {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, MAX_CUSTOM_PROMPT_LEN);
}

function cloneDefaultConfig() {
  return { ...DEFAULT_AI_TRANSLATE_CONFIG };
}

function sanitizeAiTranslateConfig(raw, base = DEFAULT_AI_TRANSLATE_CONFIG) {
  const safeBase = base && typeof base === 'object' ? base : DEFAULT_AI_TRANSLATE_CONFIG;
  const out = {
    provider: safeBase.provider ?? 'ai-studio',
    openaiBaseUrl: normalizeOpenAiBaseUrl(safeBase.openaiBaseUrl ?? ''),
    openaiModel: customModel(safeBase.openaiModel ?? ''),
    openaiLongTextModel: optionalCustomModel(safeBase.openaiLongTextModel ?? ''),
    openaiApiKey: sanitizeApiKey(safeBase.openaiApiKey),
    openaiReasoningEffort: sanitizeOpenAiReasoningEffort(safeBase.openaiReasoningEffort ?? ''),
    apiKey: sanitizeApiKey(safeBase.apiKey),
    model: sanitizeModelId(safeBase.model, DEFAULT_AI_TRANSLATE_CONFIG.model),
    fallbackModel: sanitizeOptionalModelId(safeBase.fallbackModel, DEFAULT_AI_TRANSLATE_CONFIG.fallbackModel),
    longTextModel: sanitizeModelId(safeBase.longTextModel, DEFAULT_AI_TRANSLATE_CONFIG.longTextModel),
    customPrompt: sanitizeCustomPrompt(safeBase.customPrompt),
  };
  if (!raw || typeof raw !== 'object') return out;

  if (Object.hasOwn(raw, 'provider')) out.provider = raw.provider;
  if (out.provider !== 'ai-studio' && out.provider !== OPENAI_PROVIDER) throw new Error('invalid_provider');
  if (Object.hasOwn(raw, 'openaiBaseUrl')) {
    const baseUrl = normalizeOpenAiBaseUrl(raw.openaiBaseUrl);
    // Never forward a stored bearer to a newly selected destination, even on a test override.
    if (openAiEndpoint(baseUrl) !== openAiEndpoint(out.openaiBaseUrl)) out.openaiApiKey = '';
    out.openaiBaseUrl = baseUrl;
  }
  if (Object.hasOwn(raw, 'openaiApiKey')) out.openaiApiKey = sanitizeApiKey(raw.openaiApiKey);
  if (Object.hasOwn(raw, 'openaiModel')) out.openaiModel = customModel(raw.openaiModel);
  if (Object.hasOwn(raw, 'openaiLongTextModel')) out.openaiLongTextModel = optionalCustomModel(raw.openaiLongTextModel);
  if (Object.hasOwn(raw, 'openaiReasoningEffort')) {
    out.openaiReasoningEffort = sanitizeOpenAiReasoningEffort(raw.openaiReasoningEffort);
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'apiKey')) {
    out.apiKey = sanitizeApiKey(raw.apiKey);
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'model')) {
    out.model = sanitizeModelId(raw.model, out.model);
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'fallbackModel')) {
    out.fallbackModel = sanitizeOptionalModelId(raw.fallbackModel, out.fallbackModel);
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'longTextModel')) {
    out.longTextModel = sanitizeModelId(raw.longTextModel, out.longTextModel);
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'customPrompt')) {
    out.customPrompt = sanitizeCustomPrompt(raw.customPrompt);
  }
  if (out.provider === OPENAI_PROVIDER) {
    if (!out.openaiBaseUrl) throw new Error('invalid_openai_endpoint');
    if (!out.openaiModel) throw new Error('invalid_openai_model');
  }
  return out;
}

function privateAiTranslateDir(filePath) {
  const dir = path.dirname(filePath);
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('Invalid AI translate directory');
  if (process.platform !== 'win32' && (fs.statSync(dir).mode & 0o777) !== 0o700) {
    fs.chmodSync(dir, 0o700);
  }
}

function readAiTranslateConfig(dataDir, { strict = false } = {}) {
  const filePath = getAiTranslateConfigPath(dataDir);
  let fd;
  try {
    if (!fs.lstatSync(filePath).isFile()) throw new Error('Invalid AI translate settings file');
    privateAiTranslateDir(filePath);
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid AI translate settings file');
    if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o600) {
      fs.fchmodSync(fd, 0o600);
    }
    const raw = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (!raw || Array.isArray(raw) || typeof raw !== 'object') throw new Error('Invalid AI translate settings file');
    return sanitizeAiTranslateConfig(raw, DEFAULT_AI_TRANSLATE_CONFIG);
  } catch (error) {
    if (strict && (error.code !== 'ENOENT' || fd !== undefined)) {
      throw new Error('Could not read AI translate settings');
    }
    return cloneDefaultConfig();
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writeAiTranslateConfig(dataDir, raw, mergeExisting = true) {
  const filePath = getAiTranslateConfigPath(dataDir);
  const base = mergeExisting ? readAiTranslateConfig(dataDir, { strict: true }) : DEFAULT_AI_TRANSLATE_CONFIG;
  const sanitized = sanitizeAiTranslateConfig(raw, base);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  privateAiTranslateDir(filePath);
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(sanitized, null, 2) + '\n', {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    fs.renameSync(tempPath, filePath);
  } finally {
    try {
      fs.unlinkSync(tempPath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  return { config: sanitized, path: filePath };
}

function maskApiKey(key) {
  const s = sanitizeApiKey(key);
  if (!s) return '';
  if (s.length <= 4) return '••••';
  if (s.length <= 10) return `${s.slice(0, 2)}••••${s.slice(-2)}`;
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

function resolveEffectiveApiKey(config, env = process.env) {
  if (config?.provider === OPENAI_PROVIDER) {
    const storedKey = sanitizeApiKey(config.openaiApiKey);
    return { apiKey: storedKey, storedKey, envKey: '', hasKey: Boolean(storedKey), hasEnvKey: false };
  }
  const storedKey = sanitizeApiKey(config?.apiKey);
  const envKey = sanitizeApiKey(env?.GEMINI_API_KEY || env?.GOOGLE_API_KEY || '');
  const apiKey = storedKey || envKey;
  return {
    apiKey,
    storedKey,
    envKey,
    hasKey: Boolean(apiKey),
    hasEnvKey: Boolean(!storedKey && envKey),
  };
}

function toPublicAiTranslateConfig(config, env = process.env) {
  const safe = sanitizeAiTranslateConfig(config, DEFAULT_AI_TRANSLATE_CONFIG);
  const keyInfo = resolveEffectiveApiKey(safe, env);
  const studioKey = resolveEffectiveApiKey({ apiKey: safe.apiKey }, env);
  return {
    provider: safe.provider,
    openaiBaseUrl: safe.openaiBaseUrl,
    openaiModel: safe.openaiModel,
    openaiLongTextModel: safe.openaiLongTextModel,
    openaiReasoningEffort: safe.openaiReasoningEffort,
    openaiKeyMasked: maskApiKey(safe.openaiApiKey),
    aiStudioKeyMasked: maskApiKey(studioKey.apiKey),
    aiStudioHasEnvKey: studioKey.hasEnvKey,
    hasKey: keyInfo.hasKey,
    keyMasked: maskApiKey(keyInfo.apiKey),
    hasEnvKey: keyInfo.hasEnvKey,
    model: safe.model,
    fallbackModel: safe.fallbackModel,
    longTextModel: safe.longTextModel,
    customPrompt: safe.customPrompt,
  };
}

function resolveTranslationRoute(text, scene = 'thought') {
  const len = typeof text === 'number' ? Math.max(0, text) : String(text || '').length;
  const promptScene = scene === 'long' ? 'long' : 'thought';
  const isLongModel = scene === 'long' || scene === 'thought-long' || len >= LONG_THOUGHT_THRESHOLD_CHARS;
  return {
    promptScene,
    modelScene: isLongModel ? 'long' : 'thought',
    isLong: isLongModel,
  };
}

function computeAttemptTimeoutForChars(charLen) {
  const safeLen = Math.min(Math.max(0, Math.trunc(Number(charLen) || 0)), CHUNK_SPLIT_THRESHOLD_CHARS);
  return Math.min(
    MAX_ATTEMPT_TIMEOUT_MS,
    Math.max(DEFAULT_TIMEOUT_MS, Math.round(DEFAULT_TIMEOUT_MS + Math.max(0, safeLen - 600) * 5.5))
  );
}

function computeTranslateTimeoutBudget(textLength) {
  const effectiveLen = Math.min(Math.max(0, Math.trunc(Number(textLength) || 0)), MAX_TRANSLATE_TEXT_LEN);
  const estimatedChunks = effectiveLen > CHUNK_SPLIT_THRESHOLD_CHARS
    ? Math.ceil(effectiveLen / 3600)
    : 1;
  const chunkLen = estimatedChunks > 1
    ? Math.min(CHUNK_SPLIT_THRESHOLD_CHARS, Math.ceil(effectiveLen / estimatedChunks))
    : effectiveLen;
  const attemptTimeoutMs = computeAttemptTimeoutForChars(chunkLen);
  const waves = Math.ceil(estimatedChunks / CHUNK_CONCURRENCY_LIMIT);
  const singleChunkMaxTotalMs = 55000;
  const totalTimeoutMs = estimatedChunks > 1
    ? Math.min(MAX_TOTAL_TIMEOUT_MS, Math.max(singleChunkMaxTotalMs, Math.round(attemptTimeoutMs * waves * 1.45)))
    : Math.min(singleChunkMaxTotalMs, Math.max(22000, Math.round(attemptTimeoutMs * 1.8)));
  return {
    effectiveLen,
    estimatedChunks,
    isLong: effectiveLen >= LONG_THOUGHT_THRESHOLD_CHARS,
    attemptTimeoutMs,
    totalTimeoutMs,
    frontendTimeoutMs: totalTimeoutMs + FRONTEND_TIMEOUT_BUFFER_MS,
  };
}

function buildModelChain(config, scene = 'thought', textOrLength = 0) {
  const safe = sanitizeAiTranslateConfig(config, DEFAULT_AI_TRANSLATE_CONFIG);
  const route = resolveTranslationRoute(textOrLength, scene);
  if (safe.provider === OPENAI_PROVIDER) {
    const selected = route.isLong && safe.openaiLongTextModel ? safe.openaiLongTextModel : safe.openaiModel;
    return [selected];
  }
  // Strict WYSIWYG fallback chain: never silently invoke models the user did not select for this scene.
  const rawList =
    route.modelScene === 'long'
      ? [safe.longTextModel, safe.fallbackModel]
      : [safe.model, safe.fallbackModel];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function resolveTargetLanguageName(targetLang) {
  const code = String(targetLang || 'zh-CN').trim();
  const map = {
    'zh-CN': 'Simplified Chinese (简体中文)',
    'zh-TW': 'Traditional Chinese (繁體中文)',
    yue: 'Cantonese Traditional Chinese (粵語繁體)',
    en: 'English',
    ja: 'Japanese (日本語)',
    ko: 'Korean (한국어)',
  };
  return map[code] || code || 'Simplified Chinese (简体中文)';
}

function resolveGoogleGtxTargetLang(targetLang) {
  const code = String(targetLang || 'zh-CN').trim();
  if (code === 'yue') return 'zh-TW';
  return code || 'zh-CN';
}

function buildTranslationPrompt(text, targetLang, scene = 'thought', customPrompt = '') {
  const langName = resolveTargetLanguageName(targetLang);
  const contextLine =
    scene === 'long'
      ? '- Context: Software release notes, plugin documentation, or technical UI copy. Use clear, natural, idiomatic terminology in the target language and avoid stiff literal translation.'
      : '- Context: Reasoning summary of an AI assistant working on software, research, or productivity tasks. Translate naturally and concisely into the target language\'s professional register, preferring domain-appropriate meanings over stiff dictionary/word-for-word translation and avoiding redundant phrasing.';
  const rules = [
    `Translate the following text into ${langName}.`,
    'Rules:',
    contextLine,
    '- Preserve all code identifiers, symbol names, file paths, CLI commands, URLs, and Markdown formatting/paragraphs.',
  ];
  const safeCustom = sanitizeCustomPrompt(customPrompt);
  if (safeCustom) {
    rules.push(`- User style/glossary preference: ${safeCustom}`);
  }
  rules.push('- Output only the translated text directly without any preamble, notes, or explanations.');
  rules.push('');
  rules.push(text);
  return rules.join('\n');
}

function redactSecret(message, secret) {
  const raw = String(message || '');
  if (!secret) return raw;
  return raw.split(secret).join('[REDACTED]');
}

function buildCacheKey({ provider, endpoint, modelChain, reasoningEffort = '', targetLang, scene = 'thought', customPrompt = '', text, apiKey }) {
  return createHash('sha256')
    .update(JSON.stringify([provider, endpoint, apiKey, scene, modelChain, reasoningEffort, targetLang, customPrompt, text]))
    .digest('hex');
}

function getCachedTranslation(cacheKey) {
  if (!translateCache.has(cacheKey)) return null;
  const entry = translateCache.get(cacheKey);
  translateCache.delete(cacheKey);
  translateCache.set(cacheKey, entry);
  return entry;
}

function setCachedTranslation(cacheKey, value) {
  if (translateCache.has(cacheKey)) {
    translateCache.delete(cacheKey);
  } else if (translateCache.size >= TRANSLATE_CACHE_MAX) {
    const oldestKey = translateCache.keys().next().value;
    if (oldestKey !== undefined) translateCache.delete(oldestKey);
  }
  translateCache.set(cacheKey, value);
}

function clearTranslateCache() {
  translateCache.clear();
  for (const entry of inFlightRequests.values()) {
    try {
      entry?.controller?.abort?.('cache_cleared');
    } catch {}
  }
  inFlightRequests.clear();
}

function createCancelledError(reason = 'cancelled') {
  const err = new Error(reason);
  err.code = 'CANCELLED';
  err.reason = 'cancelled';
  err.cancelled = true;
  return err;
}

function isCancelledError(err, externalSignal = null) {
  return Boolean(
    externalSignal?.aborted ||
      err?.cancelled === true ||
      err?.code === 'CANCELLED' ||
      err?.reason === 'cancelled' ||
      err?.message === 'cancelled'
  );
}

function createRequestSignal(timeoutMs, externalSignal = null) {
  const safeMs = Math.max(1, Math.trunc(Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  const timeoutSignal = AbortSignal.timeout(safeMs);
  if (!externalSignal) return timeoutSignal;
  if (externalSignal.aborted) return externalSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  const ac = new AbortController();
  const onExternal = () => ac.abort(externalSignal.reason || createCancelledError());
  const onTimeout = () => ac.abort(timeoutSignal.reason || new DOMException('Timeout', 'TimeoutError'));
  externalSignal.addEventListener('abort', onExternal, { once: true });
  timeoutSignal.addEventListener('abort', onTimeout, { once: true });
  return ac.signal;
}

function fetchWithTimeout(fetchImpl, url, options, timeoutMs, externalSignal = null) {
  if (externalSignal?.aborted) {
    return Promise.reject(createCancelledError());
  }
  const signal = createRequestSignal(timeoutMs, externalSignal);
  // Fixed Google services only; keep the deadline active until the body is consumed.
  return fetchImpl(url, { ...options, redirect: 'error', credentials: 'omit', signal });
}

function buildThinkingConfigForModel(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (/^gemma-4\b|^gemini-3\b|^gemini-4\b/.test(id)) {
    return { includeThoughts: false, thinkingLevel: 'MINIMAL' };
  }
  if (/^gemini-2\.5\b/.test(id)) {
    return { includeThoughts: false, thinkingBudget: 0 };
  }
  return null;
}

function extractAnswerTextFromParts(parts) {
  if (!Array.isArray(parts)) return '';
  // Strictly ignore reasoning/thought parts (`part.thought === true`) so Gemma 4 / Gemini
  // internal chain-of-thought drafts never leak into the translation output.
  const nonThought = parts
    .filter((p) => p && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
  return nonThought;
}

const GEMINI_400_ERROR_MAX_BYTES = 16 * 1024;
const GEMINI_400_NON_RETRYABLE_RE =
  /location is not supported|api[_ ]key[_ ]invalid|api key not valid|permission[_ ]denied|billing/i;
const GEMINI_400_THINKING_RETRYABLE_RE =
  /thinkingConfig|thinkingLevel|thinkingBudget|thinking_config|thinking_level|thinking_budget|generationConfig|generation_config|unknown name|invalid json payload|cannot find field/i;

async function shouldRetryGemini400WithoutThinkingConfig(res, signal = null) {
  if (!res || signal?.aborted) return false;
  if (!res.body && typeof res.json !== 'function') {
    return true;
  }
  let data = null;
  try {
    data = await readBoundedJsonResponse(res, GEMINI_400_ERROR_MAX_BYTES);
  } catch (err) {
    cancelResponseBody(res);
    if (signal?.aborted) throw createCancelledError();
    if (err?.message === 'oversize') return false;
    return true;
  }
  const errObj = data && typeof data === 'object' ? data.error : null;
  if (!errObj || typeof errObj !== 'object') {
    return true;
  }
  const errStatus = typeof errObj.status === 'string' ? errObj.status : '';
  const errMessage = typeof errObj.message === 'string' ? errObj.message : '';
  const detailReasons = Array.isArray(errObj.details)
    ? errObj.details.map((d) => (d && typeof d.reason === 'string' ? d.reason : '')).filter(Boolean).join(' ')
    : '';
  const combined = `${errStatus} ${errMessage} ${detailReasons}`.trim();
  if (!combined) return true;
  if (errStatus === 'FAILED_PRECONDITION' || GEMINI_400_NON_RETRYABLE_RE.test(combined)) {
    return false;
  }
  return GEMINI_400_THINKING_RETRYABLE_RE.test(combined);
}

async function callGeminiModel({ modelId, apiKey, prompt, fetchImpl, timeoutMs, signal = null }) {
  if (signal?.aborted) throw createCancelledError();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
  const thinkingConfig = buildThinkingConfigForModel(modelId);
  const effectiveTimeoutMs = Math.max(250, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  const deadline = Date.now() + effectiveTimeoutMs;

  const sendOnce = async (withThinkingConfig, budgetMs) => {
    if (signal?.aborted) throw createCancelledError();
    const generationConfig = { temperature: 0.2 };
    if (withThinkingConfig && thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }
    return fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }],
            },
          ],
          generationConfig,
        }),
      },
      budgetMs,
      signal
    );
  };

  let res = await sendOnce(true, effectiveTimeoutMs);
  if (res && res.status === 400 && thinkingConfig && !signal?.aborted) {
    const shouldRetry = await shouldRetryGemini400WithoutThinkingConfig(res, signal);
    cancelResponseBody(res);
    if (shouldRetry && !signal?.aborted) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        const err = new Error('timeout');
        err.reason = 'timeout';
        throw err;
      }
      // Graceful retry without thinkingConfig if a model endpoint rejects thinkingLevel/thinkingBudget.
      res = await sendOnce(false, remainingMs);
    }
  }

  if (signal?.aborted) {
    cancelResponseBody(res);
    throw createCancelledError();
  }

  if (!res || !res.ok) {
    cancelResponseBody(res);
    const status = res?.status || 0;
    const err = new Error(`http_${status}`);
    err.status = status;
    err.reason = `http_${status}`;
    throw err;
  }

  const data = await res.json();
  if (signal?.aborted) throw createCancelledError();
  const parts = data?.candidates?.[0]?.content?.parts;
  const translated = extractAnswerTextFromParts(parts);
  if (!translated) {
    const err = new Error('empty_response');
    err.reason = 'empty_response';
    throw err;
  }
  return translated;
}

const GTX_MAX_CHUNK_CHARS = CHUNK_SPLIT_THRESHOLD_CHARS;

function truncateTextSafely(text, maxChars = MAX_TRANSLATE_TEXT_LEN) {
  const src = String(text || '');
  if (src.length <= maxChars) return { text: src, truncated: false };
  let end = maxChars;
  if (end > 0 && end < src.length) {
    const hi = src.charCodeAt(end - 1);
    const lo = src.charCodeAt(end);
    if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) end -= 1;
  }
  return { text: src.slice(0, end), truncated: true };
}

function slicePieceSafely(piece, maxChars) {
  const out = [];
  let i = 0;
  while (i < piece.length) {
    let end = Math.min(i + maxChars, piece.length);
    if (end < piece.length) {
      const minCut = i + Math.floor(maxChars * 0.65);
      let best = -1;
      for (let j = end; j > minCut; j -= 1) {
        const ch = piece[j - 1];
        if (ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '\n') {
          best = j;
          break;
        }
        if ((ch === '.' || ch === '!' || ch === '?' || ch === ';') && /\s/.test(piece[j] || '')) {
          best = j;
          break;
        }
      }
      if (best === -1) {
        for (let j = end; j > minCut; j -= 1) {
          if (/\s/.test(piece[j - 1])) {
            best = j;
            break;
          }
        }
      }
      if (best > i) end = best;
    }
    if (end < piece.length && end - 1 > i) {
      const hi = piece.charCodeAt(end - 1);
      const lo = piece.charCodeAt(end);
      // Never cut an astral character (UTF-16 surrogate pair) in half.
      if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) end -= 1;
    }
    const seg = piece.slice(i, end).trim();
    if (seg) out.push(seg);
    i = end;
    while (i < piece.length && /\s/.test(piece[i])) i += 1;
  }
  return out;
}

function splitTextIntoChunks(text, maxChars = CHUNK_SPLIT_THRESHOLD_CHARS) {
  const src = String(text || '').trim();
  if (!src || src.length <= maxChars) return src ? [src] : [];
  const paragraphs = src.split(/\n{2,}/);
  const chunks = [];
  let cur = '';
  const flushCur = () => {
    if (cur) {
      chunks.push(cur);
      cur = '';
    }
  };
  const pushOversizedPara = (para) => {
    flushCur();
    const lines = para.split('\n');
    if (lines.length > 1) {
      let lineBuf = '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.length > maxChars) {
          if (lineBuf) {
            chunks.push(lineBuf);
            lineBuf = '';
          }
          chunks.push(...slicePieceSafely(line, maxChars));
          continue;
        }
        if (lineBuf && lineBuf.length + line.length + 1 > maxChars) {
          chunks.push(lineBuf);
          lineBuf = line;
        } else {
          lineBuf = lineBuf ? `${lineBuf}\n${line}` : line;
        }
      }
      if (lineBuf) chunks.push(lineBuf);
      return;
    }
    chunks.push(...slicePieceSafely(para, maxChars));
  };
  for (const rawPara of paragraphs) {
    const p = String(rawPara || '').trim();
    if (!p) continue;
    if (p.length > maxChars) {
      pushOversizedPara(p);
      continue;
    }
    if (cur && cur.length + p.length + 2 > maxChars) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  flushCur();
  return chunks;
}

function splitTextForGoogleGtx(text, maxChars = GTX_MAX_CHUNK_CHARS) {
  return splitTextIntoChunks(text, maxChars);
}

async function callGoogleGtx({ text, targetLang, fetchImpl, timeoutMs, signal = null }) {
  if (signal?.aborted) throw createCancelledError();
  const tl = resolveGoogleGtxTargetLang(targetLang);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t`;
  const chunks = splitTextForGoogleGtx(text, GTX_MAX_CHUNK_CHARS);
  if (!chunks.length) {
    throw new Error('gtx_empty_response');
  }
  const translatedChunks = [];
  for (const chunk of chunks) {
    if (signal?.aborted) throw createCancelledError();
    const body = new URLSearchParams({ q: chunk }).toString();
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body,
      },
      timeoutMs,
      signal
    );

    if (signal?.aborted) {
      cancelResponseBody(res);
      throw createCancelledError();
    }

    if (!res || !res.ok) {
      cancelResponseBody(res);
      const status = res?.status || 0;
      throw new Error(`gtx_http_${status}`);
    }

    const data = await res.json();
    if (signal?.aborted) throw createCancelledError();
    const segments = Array.isArray(data?.[0]) ? data[0] : [];
    const translated = segments
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    if (!translated) {
      throw new Error('gtx_empty_response');
    }
    translatedChunks.push(translated);
  }
  return translatedChunks.join('\n\n');
}

function classifyErrorReason(err, externalSignal = null) {
  if (isCancelledError(err, externalSignal)) return 'cancelled';
  if (/^(?:empty_response|http_\d{1,3})$/.test(err?.reason || '')) return err.reason;
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || /timeout/i.test(String(err?.message || ''))) return 'timeout';
  if (typeof err?.status === 'number' && err.status > 0) return `http_${err.status}`;
  return 'network_error';
}

function classifyErrorCategory(errorCode, fallbackReason = '') {
  const code = String(errorCode || '').trim().toLowerCase();
  const fb = String(fallbackReason || '').trim().toLowerCase();
  if (!code) return '';
  if (code === 'cancelled' || code === 'thought_translate_disabled') return 'cancelled';
  if (code === 'timeout' || code === 'gtx_timeout') return 'timeout';
  if (code === 'http_429' || code === 'gtx_http_429') return 'rate_limit';
  if (code === 'http_401' || code === 'http_403' || code === 'gtx_http_401' || code === 'gtx_http_403') return 'auth';
  if (/^(?:gtx_)?http_5\d\d$/.test(code)) return 'upstream_5xx';
  if (code === 'network_error' || code === 'fetch_unavailable' || code === 'watcher_no_ack' || code === 'binding_unavailable') {
    return 'network';
  }
  if (
    code === 'invalid_provider' ||
    code === 'invalid_openai_endpoint' ||
    code === 'invalid_openai_model' ||
    code === 'invalid_openai_reasoning_effort' ||
    code === 'invalid_translate_config'
  ) {
    return 'config';
  }
  if (code === 'empty_response' || code === 'gtx_empty_response' || code === 'invalid_response') {
    return 'empty';
  }
  if (fb) {
    if (/(?:^|[:;\s])http_40[13](?:$|[:;\s])/.test(fb)) return 'auth';
    if (/(?:^|[:;\s])http_429(?:$|[:;\s])/.test(fb)) return 'rate_limit';
    if (/(?:^|[:;\s])timeout(?:$|[:;\s])/.test(fb)) return 'timeout';
    if (/(?:^|[:;\s])http_5\d\d(?:$|[:;\s])/.test(fb)) return 'upstream_5xx';
  }
  return 'unknown';
}

function stripLeadingThinkTags(text) {
  const src = String(text || '');
  let pos = 0;

  while (pos < src.length) {
    let wsEnd = pos;
    while (wsEnd < src.length && /\s/.test(src[wsEnd])) wsEnd++;
    if (wsEnd >= src.length) return '';
    if (!/^<think>/i.test(src.slice(wsEnd, wsEnd + 7))) {
      return src.slice(pos);
    }
    let depth = 1;
    const tagRe = /<\/?think>/gi;
    tagRe.lastIndex = wsEnd + 7;
    let match;
    while (depth > 0 && (match = tagRe.exec(src)) !== null) {
      if (match[0][1] === '/') depth--;
      else depth++;
    }
    if (depth > 0) {
      // Unclosed leading <think> block: never expose truncated chain-of-thought as translation.
      return '';
    }
    pos = tagRe.lastIndex;
  }
  return '';
}

function cancelResponseBody(res) {
  try {
    void res?.body?.cancel?.()?.catch?.(() => {});
  } catch {}
}

async function readBoundedJsonResponse(res, maxBytes) {
  if (res.body) {
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      size += buf.byteLength;
      if (size > maxBytes) {
        cancelResponseBody(res);
        throw new Error('oversize');
      }
      chunks.push(buf);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  return res.json();
}

// Do not surface provider response bodies/errors: they can echo credentials, prompts, or URLs.
async function requestOpenAiTranslation({ config, modelId = '', apiKey, prompt, fetchImpl, timeoutMs, signal: externalSignal = null }) {
  if (externalSignal?.aborted) throw createCancelledError();
  const endpoint = openAiEndpoint(config.openaiBaseUrl);
  const effectiveModel = modelId || config.openaiModel;
  const effort = config.openaiReasoningEffort || '';
  const attempts = !effort
    ? [{ effort: '', fallbackReason: '' }]
    : effort === 'none'
      ? [
          { effort: 'none', fallbackReason: '' },
          { effort: 'minimal', fallbackReason: 'reasoning_effort:none->minimal' },
          { effort: '', fallbackReason: 'reasoning_effort_omitted' },
        ]
      : [
          { effort, fallbackReason: '' },
          { effort: '', fallbackReason: 'reasoning_effort_omitted' },
        ];
  const headers = {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
  const deadline = Date.now() + timeoutMs;

  let res;
  let signal;
  let fallbackReason = '';
  for (let i = 0; i < attempts.length; i++) {
    if (externalSignal?.aborted) {
      throw createCancelledError();
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error('timeout');
    }
    const attempt = attempts[i];
    const body = {
      model: effectiveModel,
      messages: [{ role: 'user', content: prompt }],
    };
    if (attempt.effort) {
      body.reasoning_effort = attempt.effort;
    }
    signal = createRequestSignal(remainingMs, externalSignal); // includes streaming/decoding the response body
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        signal,
        headers,
        body: JSON.stringify(body),
      });
    } catch {
      if (externalSignal?.aborted) throw createCancelledError();
      throw new Error(signal.aborted ? 'timeout' : 'network_error');
    }
    if (externalSignal?.aborted) {
      cancelResponseBody(res);
      throw createCancelledError();
    }
    if (res?.ok) {
      fallbackReason = attempt.fallbackReason;
      break;
    }
    cancelResponseBody(res);
    if (res?.status === 400 && i < attempts.length - 1) {
      continue;
    }
    throw new Error(Number.isInteger(res?.status) ? `http_${res.status}` : 'network_error');
  }
  let data;
  try {
    // Bound decompressed bytes, not just Content-Length. Native fetch responses always have a
    // ReadableStream for a nonempty body; bodyless mocks can implement the standard json() API.
    data = await readBoundedJsonResponse(res, MAX_OPENAI_RESPONSE_BYTES);
  } catch {
    if (externalSignal?.aborted) throw createCancelledError();
    throw new Error(signal.aborted ? 'timeout' : 'invalid_response');
  }
  if (externalSignal?.aborted) throw createCancelledError();
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== 'string') throw new Error('empty_response');
  const cleaned = stripLeadingThinkTags(answer).trim();
  if (!cleaned) throw new Error('empty_response');
  return {
    translatedText: redactSecret(cleaned, apiKey),
    fallbackReason,
  };
}

async function fetchOpenAiModels({
  baseUrl,
  apiKey = '',
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  let endpoint;
  try {
    endpoint = openAiModelsEndpoint(baseUrl);
  } catch {
    return { ok: false, error: 'invalid_openai_endpoint', models: [] };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'fetch_unavailable', models: [] };
  }
  const safeApiKey = sanitizeApiKey(apiKey);
  const safeTimeout = Math.trunc(Math.max(500, Math.min(60000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)));
  const signal = AbortSignal.timeout(safeTimeout);
  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      signal,
      headers: {
        Accept: 'application/json',
        ...(safeApiKey ? { Authorization: `Bearer ${safeApiKey}` } : {}),
      },
    });
  } catch {
    return { ok: false, error: signal.aborted ? 'timeout' : 'network_error', models: [] };
  }
  if (!res?.ok) {
    cancelResponseBody(res);
    return {
      ok: false,
      error: Number.isInteger(res?.status) ? `http_${res.status}` : 'network_error',
      models: [],
    };
  }
  let data;
  try {
    data = await readBoundedJsonResponse(res, MAX_OPENAI_MODELS_RESPONSE_BYTES);
  } catch {
    return { ok: false, error: signal.aborted ? 'timeout' : 'invalid_response', models: [] };
  }
  let rawList = null;
  if (Array.isArray(data)) {
    rawList = data;
  } else if (data && typeof data === 'object') {
    if (Array.isArray(data.data)) rawList = data.data;
    else if (Array.isArray(data.models)) rawList = data.models;
  }
  if (!rawList) {
    return { ok: false, error: 'invalid_response', models: [] };
  }
  const seen = new Set();
  for (const item of rawList) {
    let candidate = '';
    if (typeof item === 'string') {
      candidate = item;
    } else if (item && typeof item === 'object') {
      if (typeof item.id === 'string' && item.id.trim()) {
        candidate = item.id;
      } else if (typeof item.name === 'string' && item.name.trim()) {
        candidate = item.name.trim().replace(/^models\//, '');
      }
    }
    if (!candidate) continue;
    let validated;
    try {
      validated = customModel(candidate);
    } catch {
      continue;
    }
    if (validated && (!safeApiKey || !validated.includes(safeApiKey))) {
      seen.add(validated);
    }
  }
  const sorted = Array.from(seen).sort((a, b) => {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    if (la < lb) return -1;
    if (la > lb) return 1;
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });
  const truncated = sorted.length > MAX_OPENAI_MODELS_COUNT;
  const models = truncated ? sorted.slice(0, MAX_OPENAI_MODELS_COUNT) : sorted;
  return { ok: true, models, truncated };
}

async function executeSingleChunk({
  text,
  targetLang,
  promptScene,
  modelChain,
  config,
  apiKey,
  fetchImpl,
  attemptTimeoutMs,
  totalDeadline,
  enforceSharedDeadline,
  signal = null,
}) {
  const startedAt = Date.now();
  const prompt = buildTranslationPrompt(text, targetLang, promptScene, config?.customPrompt || '');
  const failures = [];

  const getStepTimeout = () => {
    if (!enforceSharedDeadline) return attemptTimeoutMs;
    const remaining = totalDeadline - Date.now();
    if (remaining <= 0) return 0;
    return Math.min(attemptTimeoutMs, remaining);
  };

  if (signal?.aborted) {
    return {
      ok: false,
      cancelled: true,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: 0,
      fallbackReason: '',
      error: 'cancelled',
      errorCategory: 'cancelled',
    };
  }

  if (config.provider === OPENAI_PROVIDER) {
    const effectiveModel = modelChain[0] || config.openaiModel;
    const result = { provider: OPENAI_PROVIDER, modelUsed: effectiveModel, cached: false, fallbackReason: '' };
    const stepTimeout = getStepTimeout();
    if (stepTimeout <= 0) {
      return {
        ...result,
        ok: false,
        translatedText: '',
        latencyMs: Math.max(0, Date.now() - startedAt),
        error: 'timeout',
        errorCategory: 'timeout',
      };
    }
    try {
      const { translatedText, fallbackReason } = await requestOpenAiTranslation({
        config,
        modelId: effectiveModel,
        apiKey,
        prompt,
        fetchImpl,
        timeoutMs: stepTimeout,
        signal,
      });
      return { ...result, ok: true, translatedText, fallbackReason, latencyMs: Math.max(0, Date.now() - startedAt) };
    } catch (err) {
      if (isCancelledError(err, signal)) {
        return {
          ...result,
          ok: false,
          cancelled: true,
          translatedText: '',
          latencyMs: Math.max(0, Date.now() - startedAt),
          error: 'cancelled',
          errorCategory: 'cancelled',
        };
      }
      // A local/custom provider is a privacy boundary. No Gemini or Google Translate fallback.
      const error = err?.message || 'network_error';
      return {
        ...result,
        ok: false,
        translatedText: '',
        latencyMs: Math.max(0, Date.now() - startedAt),
        error,
        errorCategory: classifyErrorCategory(error),
      };
    }
  }

  if (apiKey) {
    for (const modelId of modelChain) {
      if (signal?.aborted) {
        return {
          ok: false,
          cancelled: true,
          translatedText: '',
          provider: '',
          modelUsed: '',
          cached: false,
          latencyMs: Math.max(0, Date.now() - startedAt),
          fallbackReason: failures.join('; '),
          error: 'cancelled',
          errorCategory: 'cancelled',
        };
      }
      const stepTimeout = getStepTimeout();
      if (stepTimeout <= 0) {
        failures.push(`${modelId}:timeout`);
        return {
          ok: false,
          translatedText: '',
          provider: '',
          modelUsed: '',
          cached: false,
          latencyMs: Math.max(0, Date.now() - startedAt),
          fallbackReason: failures.join('; '),
          error: 'timeout',
          errorCategory: 'timeout',
        };
      }
      try {
        const translatedText = await callGeminiModel({
          modelId,
          apiKey,
          prompt,
          fetchImpl,
          timeoutMs: stepTimeout,
          signal,
        });
        return {
          ok: true,
          translatedText: redactSecret(translatedText, apiKey),
          provider: 'ai-studio',
          modelUsed: modelId,
          cached: false,
          latencyMs: Math.max(0, Date.now() - startedAt),
          fallbackReason: failures.join('; '),
        };
      } catch (err) {
        if (isCancelledError(err, signal)) {
          return {
            ok: false,
            cancelled: true,
            translatedText: '',
            provider: '',
            modelUsed: '',
            cached: false,
            latencyMs: Math.max(0, Date.now() - startedAt),
            fallbackReason: failures.join('; '),
            error: 'cancelled',
            errorCategory: 'cancelled',
          };
        }
        failures.push(`${modelId}:${classifyErrorReason(err, signal)}`);
      }
    }
  }

  const fallbackReason = apiKey ? failures.join('; ') : 'no_api_key';
  if (signal?.aborted) {
    return {
      ok: false,
      cancelled: true,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackReason,
      error: 'cancelled',
      errorCategory: 'cancelled',
    };
  }
  const gtxTimeout = getStepTimeout();
  if (gtxTimeout <= 0) {
    return {
      ok: false,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackReason,
      error: 'timeout',
      errorCategory: 'timeout',
    };
  }
  try {
    const translatedText = await callGoogleGtx({
      text,
      targetLang,
      fetchImpl,
      timeoutMs: gtxTimeout,
      signal,
    });
    return {
      ok: true,
      translatedText: redactSecret(translatedText, apiKey),
      provider: 'google-gtx',
      modelUsed: 'google-gtx',
      cached: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackReason,
    };
  } catch (err) {
    if (isCancelledError(err, signal)) {
      return {
        ok: false,
        cancelled: true,
        translatedText: '',
        provider: '',
        modelUsed: '',
        cached: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
        fallbackReason,
        error: 'cancelled',
        errorCategory: 'cancelled',
      };
    }
    // Parse errors can contain response-body excerpts. Publish only fixed failure codes.
    const errMsg = /^(?:gtx_http_\d{1,3}|gtx_empty_response)$/.test(err?.message || '')
      ? err.message : err instanceof SyntaxError ? 'invalid_response' : classifyErrorReason(err, signal);
    return {
      ok: false,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackReason,
      error: errMsg,
      errorCategory: classifyErrorCategory(errMsg, fallbackReason),
    };
  }
}

async function executeTranslate({
  text,
  targetLang,
  promptScene,
  modelChain,
  config,
  apiKey,
  fetchImpl,
  attemptTimeoutMs,
  useDynamicChunkAttemptTimeout = false,
  totalTimeoutMs,
  enforceSharedDeadline = true,
  signal = null,
}) {
  const startedAt = Date.now();
  const totalDeadline = startedAt + totalTimeoutMs;
  const chunks = text.length > CHUNK_SPLIT_THRESHOLD_CHARS
    ? splitTextIntoChunks(text, CHUNK_SPLIT_THRESHOLD_CHARS)
    : [text];

  if (chunks.length <= 1) {
    const chunkText = chunks[0] || text;
    const singleAttemptMs = useDynamicChunkAttemptTimeout
      ? Math.min(totalTimeoutMs, computeAttemptTimeoutForChars(chunkText.length))
      : attemptTimeoutMs;
    const single = await executeSingleChunk({
      text: chunkText,
      targetLang,
      promptScene,
      modelChain,
      config,
      apiKey,
      fetchImpl,
      attemptTimeoutMs: singleAttemptMs,
      totalDeadline,
      enforceSharedDeadline,
      signal,
    });
    return {
      ...single,
      chunkCount: 1,
    };
  }

  // Concurrent bounded worker pool for > 4,200 char texts: preserves paragraph boundaries & order,
  // enforces concurrency limit (CHUNK_CONCURRENCY_LIMIT), and aborts siblings immediately on failure/cancel.
  const batchController = new AbortController();
  const onParentAbort = () => batchController.abort(signal?.reason || createCancelledError());
  if (signal) {
    if (signal.aborted) {
      batchController.abort(signal.reason || createCancelledError());
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const results = new Array(chunks.length);
  let nextIdx = 0;
  let firstFailure = null;

  const worker = async () => {
    while (!firstFailure && !batchController.signal.aborted) {
      const idx = nextIdx;
      if (idx >= chunks.length) return;
      nextIdx += 1;

      const chunkAttemptMs = useDynamicChunkAttemptTimeout
        ? Math.min(totalTimeoutMs, computeAttemptTimeoutForChars(chunks[idx].length))
        : attemptTimeoutMs;

      const chunkRes = await executeSingleChunk({
        text: chunks[idx],
        targetLang,
        promptScene,
        modelChain,
        config,
        apiKey,
        fetchImpl,
        attemptTimeoutMs: chunkAttemptMs,
        totalDeadline,
        enforceSharedDeadline: true,
        signal: batchController.signal,
      });

      if (!chunkRes.ok) {
        if (!firstFailure) {
          firstFailure = chunkRes;
          batchController.abort(chunkRes.cancelled ? 'cancelled' : 'chunk_failed');
        }
        return;
      }
      results[idx] = chunkRes;
    }
  };

  // Avoid bursting Google GTX when no API key is configured (helps prevent 429 rate limits).
  const maxConcurrency = (config.provider !== OPENAI_PROVIDER && !apiKey) ? 1 : CHUNK_CONCURRENCY_LIMIT;
  const workerCount = Math.min(maxConcurrency, chunks.length);
  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  } finally {
    if (signal) {
      try {
        signal.removeEventListener('abort', onParentAbort);
      } catch {}
    }
  }

  if (signal?.aborted) {
    return {
      ok: false,
      cancelled: true,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackReason: '',
      error: 'cancelled',
      errorCategory: 'cancelled',
      chunkCount: chunks.length,
    };
  }

  if (firstFailure) {
    return {
      ...firstFailure,
      latencyMs: Math.max(0, Date.now() - startedAt),
      chunkCount: chunks.length,
    };
  }

  const mergedText = results.map((r) => r.translatedText).join('\n\n');
  const fallbackReasons = [];
  const seenFb = new Set();
  for (const r of results) {
    const fb = String(r?.fallbackReason || '').trim();
    if (fb && !seenFb.has(fb)) {
      seenFb.add(fb);
      fallbackReasons.push(fb);
    }
  }
  const primaryRes = results.find((r) => r.provider && r.provider !== 'google-gtx') || results[0];
  return {
    ok: true,
    translatedText: mergedText,
    provider: primaryRes?.provider || '',
    modelUsed: primaryRes?.modelUsed || '',
    cached: false,
    latencyMs: Math.max(0, Date.now() - startedAt),
    fallbackReason: fallbackReasons.join('; '),
    chunkCount: chunks.length,
  };
}

async function translateText({
  text,
  targetLang = 'zh-CN',
  scene = 'thought',
  force = false,
  pluginDataDir,
  configOverride,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  timeoutMs,
  attemptTimeoutMs,
  originalLength,
  signal = null,
  env = process.env,
} = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    return {
      ok: true,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: 0,
      fallbackReason: '',
      truncated: false,
      originalLength: 0,
      translatedLength: 0,
      chunkCount: 0,
    };
  }
  if (signal?.aborted) {
    return {
      ok: false,
      cancelled: true,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: 0,
      fallbackReason: '',
      error: 'cancelled',
      errorCategory: 'cancelled',
    };
  }
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: 0,
      fallbackReason: '',
      error: 'fetch_unavailable',
      errorCategory: 'network',
    };
  }

  const rawOrigLen = Number.isInteger(originalLength) && originalLength >= text.length ? originalLength : text.length;
  const truncatedResult = truncateTextSafely(text, MAX_TRANSLATE_TEXT_LEN);
  const normalizedText = truncatedResult.text;
  const wasTruncated = truncatedResult.truncated || rawOrigLen > MAX_TRANSLATE_TEXT_LEN;
  const normalizedLang = String(targetLang || 'zh-CN').trim() || 'zh-CN';
  const route = resolveTranslationRoute(normalizedText, scene);

  const dynamicBudget = computeTranslateTimeoutBudget(normalizedText.length);
  const hasExplicitTimeout = timeoutMs !== undefined && timeoutMs !== null && Number.isFinite(Number(timeoutMs));
  const hasExplicitAttemptTimeout = attemptTimeoutMs !== undefined && attemptTimeoutMs !== null && Number.isFinite(Number(attemptTimeoutMs));
  const safeTotalTimeout = hasExplicitTimeout
    ? Math.trunc(Math.max(500, Math.min(MAX_TOTAL_TIMEOUT_MS, Number(timeoutMs))))
    : dynamicBudget.totalTimeoutMs;
  const safeAttemptTimeout = hasExplicitAttemptTimeout
    ? Math.trunc(Math.max(500, Math.min(safeTotalTimeout, Number(attemptTimeoutMs))))
    : hasExplicitTimeout
      ? safeTotalTimeout
      : dynamicBudget.attemptTimeoutMs;
  const useDynamicChunkAttemptTimeout = !hasExplicitTimeout && !hasExplicitAttemptTimeout;
  const enforceSharedDeadline = !hasExplicitTimeout || hasExplicitAttemptTimeout;

  let mergedConfig;
  try {
    // A damaged private config may have selected a local endpoint. Never guess another service.
    const storedConfig = readAiTranslateConfig(pluginDataDir || resolveAiTranslateDataDir(env), { strict: true });
    mergedConfig = configOverride && typeof configOverride === 'object'
      ? sanitizeAiTranslateConfig(configOverride, storedConfig)
      : storedConfig;
  } catch (err) {
    const error = ['invalid_provider', 'invalid_openai_endpoint', 'invalid_openai_model', 'invalid_openai_reasoning_effort'].includes(err.message)
      ? err.message : 'invalid_translate_config';
    return {
      ok: false,
      translatedText: '',
      provider: '',
      modelUsed: '',
      cached: false,
      latencyMs: 0,
      fallbackReason: '',
      error,
      errorCategory: classifyErrorCategory(error),
    };
  }
  const keyInfo = resolveEffectiveApiKey(mergedConfig, env);
  const modelChain = buildModelChain(mergedConfig, route.modelScene, normalizedText.length);
  const cacheKey = buildCacheKey({
    provider: mergedConfig.provider,
    endpoint: mergedConfig.provider === OPENAI_PROVIDER ? openAiEndpoint(mergedConfig.openaiBaseUrl) : '',
    modelChain,
    reasoningEffort: mergedConfig.provider === OPENAI_PROVIDER ? (mergedConfig.openaiReasoningEffort || '') : '',
    targetLang: normalizedLang,
    scene: route.promptScene,
    customPrompt: mergedConfig.customPrompt || '',
    text: normalizedText,
    apiKey: keyInfo.apiKey,
  });

  const withMeta = (res) => ({
    ...res,
    truncated: wasTruncated,
    originalLength: rawOrigLen,
    translatedLength: normalizedText.length,
  });

  const cached = force ? null : getCachedTranslation(cacheKey);
  if (cached) {
    return withMeta({
      ...cached,
      cached: true,
      latencyMs: 0,
    });
  }

  const awaitEntryWithSignal = (entry) => {
    const token = Symbol('waiter');
    entry.waiters.add(token);
    if (!signal) {
      return entry.promise.finally(() => {
        entry.waiters.delete(token);
      });
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        entry.waiters.delete(token);
        try {
          signal.removeEventListener('abort', onAbort);
        } catch {}
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (entry.controller && entry.waiters.size === 0) {
          if (inFlightRequests.get(cacheKey) === entry) {
            inFlightRequests.delete(cacheKey);
          }
          entry.controller.abort('cancelled');
        }
        resolve(withMeta({
          ok: false,
          cancelled: true,
          translatedText: '',
          provider: '',
          modelUsed: '',
          cached: false,
          latencyMs: 0,
          fallbackReason: '',
          error: 'cancelled',
          errorCategory: 'cancelled',
        }));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (res) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
    });
  };

  if (!force && inFlightRequests.has(cacheKey)) {
    const existing = inFlightRequests.get(cacheKey);
    if (existing && !existing.controller?.signal?.aborted) {
      return awaitEntryWithSignal(existing).then(withMeta);
    }
    if (existing && inFlightRequests.get(cacheKey) === existing) {
      inFlightRequests.delete(cacheKey);
    }
  }

  const sharedController = signal ? new AbortController() : null;
  const entry = {
    controller: sharedController,
    waiters: new Set(),
    promise: null,
  };

  entry.promise = (async () => {
    try {
      const result = await executeTranslate({
        text: normalizedText,
        targetLang: normalizedLang,
        promptScene: route.promptScene,
        modelChain,
        config: mergedConfig,
        apiKey: keyInfo.apiKey,
        fetchImpl,
        attemptTimeoutMs: safeAttemptTimeout,
        useDynamicChunkAttemptTimeout,
        totalTimeoutMs: safeTotalTimeout,
        enforceSharedDeadline,
        signal: sharedController ? sharedController.signal : null,
      });
      if (result.ok) {
        setCachedTranslation(cacheKey, result);
      }
      return result;
    } finally {
      if (inFlightRequests.get(cacheKey) === entry) {
        inFlightRequests.delete(cacheKey);
      }
    }
  })();

  inFlightRequests.set(cacheKey, entry);
  const result = await awaitEntryWithSignal(entry);
  return withMeta(result);
}

module.exports = {
  AI_TRANSLATE_MODELS,
  OPENAI_REASONING_EFFORTS,
  DEFAULT_AI_TRANSLATE_CONFIG,
  MAX_TRANSLATE_TEXT_LEN,
  LONG_THOUGHT_THRESHOLD_CHARS,
  CHUNK_SPLIT_THRESHOLD_CHARS,
  CHUNK_CONCURRENCY_LIMIT,
  DEFAULT_TIMEOUT_MS,
  MAX_OPENAI_MODELS_RESPONSE_BYTES,
  TRANSLATE_CACHE_MAX,
  resolveAiTranslateDataDir,
  getAiTranslateConfigPath,
  normalizeOpenAiBaseUrl,
  openAiApiBase,
  openAiEndpoint,
  openAiModelsEndpoint,
  sanitizeOpenAiReasoningEffort,
  sanitizeAiTranslateConfig,
  readAiTranslateConfig,
  writeAiTranslateConfig,
  maskApiKey,
  resolveEffectiveApiKey,
  toPublicAiTranslateConfig,
  resolveTranslationRoute,
  computeTranslateTimeoutBudget,
  classifyErrorCategory,
  buildModelChain,
  buildTranslationPrompt,
  clearTranslateCache,
  fetchOpenAiModels,
  translateText,
  splitTextIntoChunks,
  splitTextForGoogleGtx,
};
