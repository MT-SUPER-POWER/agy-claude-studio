import lifecycle from '../../../src/lifecycle.js';

const INDEX_TTL_MS = 3000;
const DETAIL_TTL_MS = 30_000;
const LIST_FAILURE_COOLDOWN_MS = 30_000;

function snapshotHostEnv(env) {
  return {
    ANTIGRAVITY_LS_ADDRESS: String(env?.ANTIGRAVITY_LS_ADDRESS || '').trim(),
    ANTIGRAVITY_CSRF_TOKEN: String(env?.ANTIGRAVITY_CSRF_TOKEN || '').trim(),
  };
}

// Each reader owns a bounded LRU per transport, including pending entries. Replacing
// an entry detaches the old promise: a late response cannot overwrite a new revision.
function createHostReadCache(limit) {
  const byFetch = new WeakMap();
  return function read({ env, fetchFn }, request, { version = '', ttlMs, usable, fresh = false }, load) {
    const addr = env?.ANTIGRAVITY_LS_ADDRESS;
    const csrf = env?.ANTIGRAVITY_CSRF_TOKEN;
    if (!addr || !csrf || typeof fetchFn !== 'function') return load();
    let cache = byFetch.get(fetchFn);
    if (!cache) {
      cache = new Map();
      byFetch.set(fetchFn, cache);
    }
    const key = JSON.stringify([addr, csrf, request]);
    const old = cache.get(key);
    if (!fresh && old?.version === version && (old.pending || Date.now() < old.expiresAt)) {
      cache.delete(key);
      cache.set(key, old);
      return old.pending || old.value;
    }

    const entry = { version };
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > limit) cache.delete(cache.keys().next().value);
    entry.pending = Promise.resolve().then(() => load(old?.value)).then((result) => {
      if (cache.get(key) === entry) {
        const resultTtlMs = typeof ttlMs === 'function' ? ttlMs(result) : ttlMs;
        if (resultTtlMs > 0 && usable(result)) {
          entry.value = result;
          entry.expiresAt = Date.now() + resultTtlMs;
          entry.pending = null;
        } else {
          cache.delete(key);
        }
      }
      return result;
    }).catch((err) => {
      if (cache.get(key) === entry) cache.delete(key);
      throw err;
    });
    return entry.pending;
  };
}

function summaryCachePolicy(summary) {
  const { stepCount, lastModifiedTime, status } = summary || {};
  const modified = lastModifiedTime?.seconds != null
    ? [lastModifiedTime.seconds, lastModifiedTime.nanos ?? 0] : lastModifiedTime;
  const fields = [stepCount, modified, status];
  const present = fields.filter((field) => field != null && field !== '').length;
  // Older hosts can omit revision fields. Probe more often for partial signatures,
  // and never retain a detail if there is no version information.
  return { version: JSON.stringify(fields), ttlMs: present === 0 ? 0 : present === 3 ? DETAIL_TTL_MS : INDEX_TTL_MS };
}

const readIndex = createHostReadCache(64);
const listFailuresByFetch = new WeakMap();
const LS = 'exa.language_server_pb.LanguageServerService';
const CONVERSATIONS = 'product.v1.ConversationService';

async function callHost(service, method, body, {
  env = process.env, fetchFn = globalThis.fetch, timeoutMs = 4000, fresh = false, respectFailureCooldown = false,
} = {}) {
  env = snapshotHostEnv(env);
  const { ANTIGRAVITY_LS_ADDRESS: addr, ANTIGRAVITY_CSRF_TOKEN: csrf } = env;
  if (!addr || !csrf || typeof fetchFn !== 'function') return { ok: false, reason: 'no_ls_env' };
  // Capture the wire body before scheduling a shared read. A caller reusing a
  // mutable request object must not change what is fetched under the cache key.
  let payload;
  try {
    payload = JSON.stringify(body || {});
  } catch (err) {
    return { ok: false, reason: err?.message || 'invalid_body' };
  }
  const request = async () => {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const origin = lifecycle.resolveLsOrigin(addr);
      if (!origin) return { ok: false, reason: 'invalid_ls_address' };
      // Never forward this host's CSRF token to a redirected endpoint. Use normal
      // TLS verification for authenticated RPCs, including HTTPS on localhost.
      const res = await fetchFn(`${origin}/${service}/${method}`, {
        redirect: 'error',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
        },
        body: payload,
        signal: ctrl?.signal,
      });
      if (!res.ok) {
        res.body?.cancel?.().catch(() => {});
        return { ok: false, reason: `http_${res.status}` };
      }
      return { ok: true, data: await res.json() };
    } catch (err) {
      return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : err?.message || 'fetch_failed' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const summaries = service === LS && method === 'GetAllCascadeTrajectories';
  const list = service === CONVERSATIONS && method === 'ListConversations';
  const load = list ? async () => {
    let failures = listFailuresByFetch.get(fetchFn);
    if (!failures) {
      failures = new Map();
      listFailuresByFetch.set(fetchFn, failures);
    }
    const key = JSON.stringify([addr, csrf, payload]);
    const failure = failures.get(key);
    if ((!fresh || respectFailureCooldown) && failure && Date.now() < failure.retryAt) {
      return { ok: false, reason: failure.reason };
    }

    const result = await request();
    if (result.ok) {
      // A concurrent failure can be newer than this successful request.
      if (failures.get(key) === failure) failures.delete(key);
    } else {
      failures.delete(key);
      failures.set(key, { reason: result.reason, retryAt: Date.now() + LIST_FAILURE_COOLDOWN_MS });
      if (failures.size > 64) failures.delete(failures.keys().next().value);
    }
    return result;
  } : request;
  if (!summaries && !list) return load();
  return readIndex({ env, fetchFn }, [service, method, payload], {
    ttlMs: INDEX_TTL_MS,
    fresh,
    usable: ({ ok, data }) => {
      if (list) return ok && Array.isArray(data?.conversations) && data.conversations.length > 0;
      const index = data?.trajectorySummaries;
      return ok && index && typeof index === 'object' && !Array.isArray(index) && Object.keys(index).length > 0;
    },
  }, load);
}

function callLanguageServer(method, body, options) {
  return callHost(LS, method, body, options);
}

function callConversationService(method, body, options) {
  return callHost(CONVERSATIONS, method, body, options);
}

export { callConversationService, callLanguageServer, createHostReadCache, snapshotHostEnv, summaryCachePolicy };
