'use strict';

// Custom local script runner & store for Claude Studio (agy-claude-studio).
// Zero external dependencies, MIT licensed.
// Scripts metadata lives exclusively in PLUGIN_DATA/scripts.json (never injected into renderer).

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync, spawn } = require('node:child_process');

const { ensureLoopbackNoProxy, normalizeCliPluginDataDir } = require('./cdp.js');

const MAX_SCRIPTS = 32;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MIN_TIMEOUT_SEC = 5;
const MAX_TIMEOUT_SEC = 300;
const DEFAULT_TIMEOUT_SEC = 60;

function resolveScriptsDataDir(env = process.env, fallbackDir = null) {
  const fromEnv =
    env && typeof env.PLUGIN_DATA === 'string' && env.PLUGIN_DATA.trim()
      ? env.PLUGIN_DATA.trim()
      : '';
  if (fromEnv && !fromEnv.includes('${')) return normalizeCliPluginDataDir(fromEnv);
  if (fallbackDir && typeof fallbackDir === 'string' && fallbackDir.trim()) {
    return fallbackDir.trim();
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-claude-studio');
}

function getScriptsFilePath(dataDir) {
  return path.join(dataDir, 'scripts.json');
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.copyFileSync(tmp, filePath);
      fs.unlinkSync(tmp);
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      throw err;
    }
  }
}

function parseArgsInput(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item ?? '').replace(/\0/g, '').trim())
      .filter(Boolean)
      .slice(0, 40);
  }
  if (typeof raw !== 'string') return [];
  const input = raw.replace(/\0/g, '').trim();
  if (!input) return [];
  const out = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && i + 1 < input.length && input[i + 1] === quote) {
        cur += quote;
        i += 1;
      } else if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out.slice(0, 40);
}

function clampTimeoutSec(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_TIMEOUT_SEC;
  return Math.max(MIN_TIMEOUT_SEC, Math.min(MAX_TIMEOUT_SEC, Math.round(n)));
}

function sanitizeScriptEntry(raw, existing = null) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? existing?.name ?? '').replace(/\0/g, '').trim().slice(0, 80);
  const scriptPath = String(raw.scriptPath ?? existing?.scriptPath ?? '').replace(/\0/g, '').trim().slice(0, 500);
  const command = String(raw.command ?? existing?.command ?? '').replace(/\0/g, '').trim().slice(0, 120);
  if (!name) return null;
  if (!scriptPath && !command) return null;

  const idRaw = String(raw.id ?? existing?.id ?? '').trim();
  const id = /^[a-zA-Z0-9_-]{4,48}$/.test(idRaw)
    ? idRaw
    : `scr_${crypto.randomBytes(6).toString('hex')}`;

  const cwd = String(raw.cwd ?? existing?.cwd ?? '').replace(/\0/g, '').trim().slice(0, 500);
  const args =
    raw.args !== undefined
      ? parseArgsInput(raw.args)
      : Array.isArray(existing?.args)
      ? existing.args
      : [];
  const timeoutSec = clampTimeoutSec(
    raw.timeoutSec !== undefined ? raw.timeoutSec : existing?.timeoutSec
  );

  return {
    id,
    name,
    command,
    scriptPath,
    args,
    cwd,
    timeoutSec,
    lastRunAt: existing?.lastRunAt || raw.lastRunAt || null,
    lastExitCode:
      typeof existing?.lastExitCode === 'number'
        ? existing.lastExitCode
        : typeof raw.lastExitCode === 'number'
        ? raw.lastExitCode
        : null,
    lastDurationMs:
      typeof existing?.lastDurationMs === 'number'
        ? existing.lastDurationMs
        : typeof raw.lastDurationMs === 'number'
        ? raw.lastDurationMs
        : null,
    lastSummary: String(existing?.lastSummary ?? raw.lastSummary ?? '').slice(0, 240),
  };
}

function readScriptsConfig(dataDir) {
  const filePath = getScriptsFilePath(dataDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.scripts) ? parsed.scripts : [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const clean = sanitizeScriptEntry(item, item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
      if (out.length >= MAX_SCRIPTS) break;
    }
    return out;
  } catch {
    return [];
  }
}

function writeScriptsConfig(dataDir, scripts) {
  const filePath = getScriptsFilePath(dataDir);
  const safeList = (Array.isArray(scripts) ? scripts : [])
    .map((item) => sanitizeScriptEntry(item, item))
    .filter(Boolean)
    .slice(0, MAX_SCRIPTS);
  atomicWriteJson(filePath, { version: 1, scripts: safeList });
  return safeList;
}

function upsertCustomScript(dataDir, payload) {
  const list = readScriptsConfig(dataDir);
  const idx = payload?.id ? list.findIndex((s) => s.id === payload.id) : -1;
  if (idx < 0 && list.length >= MAX_SCRIPTS) {
    return { ok: false, error: 'max_scripts_reached', scripts: list };
  }
  const existing = idx >= 0 ? list[idx] : null;
  const entry = sanitizeScriptEntry(payload, existing);
  if (!entry) {
    return { ok: false, error: 'invalid_script_entry', scripts: list };
  }
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  const saved = writeScriptsConfig(dataDir, list);
  return { ok: true, script: entry, scripts: saved };
}

function deleteCustomScript(dataDir, id) {
  const list = readScriptsConfig(dataDir);
  const next = list.filter((s) => s.id !== String(id || ''));
  if (next.length === list.length) {
    return { ok: false, error: 'not_found', scripts: list };
  }
  const saved = writeScriptsConfig(dataDir, next);
  return { ok: true, scripts: saved };
}

function resolveInvocation(entry) {
  const scriptPath = String(entry.scriptPath || '').trim();
  const explicitCmd = String(entry.command || '').trim();
  const extraArgs = Array.isArray(entry.args) ? entry.args.slice() : [];
  const ext = scriptPath ? path.extname(scriptPath).toLowerCase() : '';

  const commandName = path.win32.basename(explicitCmd).toLowerCase().replace(/[ .]+$/, '');
  const commandExt = path.win32.extname(commandName);
  if (['.bat', '.cmd'].includes(ext) || ['.bat', '.cmd'].includes(commandExt) || /^(?:cmd|cmd\.exe)$/.test(commandName)) {
    return {
      cmd: '',
      argv: [],
      blockedReason: 'unsupported_batch_script',
      blockedMessage:
        'Batch (.bat/.cmd) scripts are disabled because cmd.exe parses shell metacharacters; use .ps1, .mjs/.js, .py, or .sh instead.',
    };
  }

  if (explicitCmd) {
    const cmd = explicitCmd === 'node' ? process.execPath : explicitCmd;
    const argv = scriptPath ? [scriptPath, ...extraArgs] : extraArgs;
    return { cmd, argv };
  }

  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return { cmd: process.execPath, argv: [scriptPath, ...extraArgs] };
  }
  if (ext === '.py') {
    return { cmd: process.platform === 'win32' ? 'python' : 'python3', argv: [scriptPath, ...extraArgs] };
  }
  if (ext === '.ps1') {
    const ps = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
    return { cmd: ps, argv: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...extraArgs] };
  }
  if (ext === '.sh') {
    return { cmd: 'bash', argv: [scriptPath, ...extraArgs] };
  }
  return { cmd: scriptPath, argv: extraArgs };
}

function isRunning(child) {
  return Boolean(child.pid) && child.exitCode === null && child.signalCode === null;
}

function signalProcessGroup(child, signal) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    if (isRunning(child)) {
      try { child.kill(signal); } catch {}
    }
  }
}

async function stopTimedOutScript(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    if (!isRunning(child)) return;
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const taskkill = path.join(systemRoot, 'System32', 'taskkill.exe');
    const killed = await new Promise((done) => {
      execFile(taskkill, ['/T', '/F', '/PID', String(child.pid)], {
        timeout: 3000,
        windowsHide: true,
      }, (error) => done(!error));
    });
    if (!killed && isRunning(child)) child.kill('SIGKILL');
    return;
  }
  signalProcessGroup(child, 'SIGTERM');
  await new Promise((done) => setTimeout(done, 1200));
  signalProcessGroup(child, 'SIGKILL');
}

function isLocalScriptPath(value) {
  return !/[\x00-\x1f\x7f]/.test(value) && (process.platform !== 'win32' || (
    !/^[\\/]{2}/.test(value) && !value.replace(/^[A-Za-z]:[\\/]/, '').includes(':')
  ));
}

const WINDOWS_INET_SETTINGS_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

function getEnvCaseInsensitive(env, canonicalKey) {
  if (!env || typeof env !== 'object') return '';
  if (typeof env[canonicalKey] === 'string' && env[canonicalKey].trim()) {
    return env[canonicalKey].trim();
  }
  const target = canonicalKey.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return '';
}

function normalizeHttpProxyUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /[\x00-\x20\x7f]/.test(trimmed)) return '';
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return '';
  const candidate = hasScheme ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function setEnvCanonical(env, canonicalKey, value) {
  const target = canonicalKey.toLowerCase();
  for (const existingKey of Object.keys(env)) {
    if (existingKey !== canonicalKey && existingKey.toLowerCase() === target) {
      delete env[existingKey];
    }
  }
  env[canonicalKey] = value;
}

function isValidIpv4Octets(octets) {
  return octets.length > 0 && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

function normalizeProxyOverrideEntry(rawToken) {
  let token = String(rawToken || '').trim();
  if (!token || /[\x00-\x20\x7f,;<>'"\\]/.test(token)) return '';
  if (token === '*') return '*';

  if (token.startsWith('*.')) {
    token = token.slice(1);
  }

  // Convert Windows IPv4 trailing wildcard (e.g. 10.*, 192.168.*, 10.1.2.*) to standard CIDR
  const v4Glob = token.match(/^(\d{1,3}(?:\.\d{1,3}){0,2})\.\*$/);
  if (v4Glob) {
    const octets = v4Glob[1].split('.');
    if (!isValidIpv4Octets(octets)) return '';
    const padded = octets.concat(Array(4 - octets.length).fill('0'));
    return `${padded.join('.')}/${octets.length * 8}`;
  }

  if (token.includes('*')) return '';

  const v4Cidr = token.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/);
  if (v4Cidr) {
    const octets = v4Cidr[1].split('.');
    const prefix = Number(v4Cidr[2]);
    if (!isValidIpv4Octets(octets) || prefix < 0 || prefix > 32) return '';
    return `${v4Cidr[1]}/${prefix}`;
  }

  const v6Cidr = token.match(/^([0-9a-fA-F:]+)\/(\d{1,3})$/);
  if (v6Cidr && v6Cidr[1].includes(':')) {
    const prefix = Number(v6Cidr[2]);
    if (prefix < 0 || prefix > 128) return '';
    return `${v6Cidr[1].toLowerCase()}/${prefix}`;
  }

  if (token.includes('/')) return '';

  const bracketedV6 = token.match(/^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/);
  if (bracketedV6 && bracketedV6[1].includes(':')) {
    if (bracketedV6[2] !== undefined) {
      const port = Number(bracketedV6[2]);
      if (port < 1 || port > 65535) return '';
      return `[${bracketedV6[1].toLowerCase()}]:${port}`;
    }
    return `[${bracketedV6[1].toLowerCase()}]`;
  }

  if (/^[0-9a-fA-F:]+$/.test(token) && token.includes(':')) {
    return token.toLowerCase();
  }

  const hostPort = token.match(
    /^(\.?[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*)(?::(\d{1,5}))?$/
  );
  if (!hostPort) return '';
  const host = hostPort[1];
  if (hostPort[2] !== undefined) {
    const port = Number(hostPort[2]);
    if (port < 1 || port > 65535) return '';
    return `${host.toLowerCase()}:${port}`;
  }
  return host.toLowerCase();
}

function parseWindowsProxyOverride(rawOverride) {
  const text = String(rawOverride || '').trim();
  if (!text) return [];
  const entries = new Map();
  for (const rawPart of text.split(/[;,\s]+/)) {
    const normalized = normalizeProxyOverrideEntry(rawPart);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (!entries.has(key)) entries.set(key, normalized);
  }
  return [...entries.values()];
}

function mergeNoProxyEntries(env, extraEntries) {
  const existing = [];
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'no_proxy') {
      const val = String(env[key] || '').trim();
      if (val) existing.push(val);
      if (key !== 'NO_PROXY' && key !== 'no_proxy') delete env[key];
    }
  }
  const normalizedExtra = Array.isArray(extraEntries)
    ? extraEntries
    : typeof extraEntries === 'string'
    ? parseWindowsProxyOverride(extraEntries)
    : [];
  const hasStar =
    existing.some((v) => v === '*') ||
    normalizedExtra.some((v) => String(v || '').trim() === '*');
  if (hasStar) {
    env.NO_PROXY = env.no_proxy = '*';
    return env;
  }
  const entries = new Map();
  for (const raw of [...existing, ...normalizedExtra]) {
    for (const token of String(raw || '').split(/[,\s]+/)) {
      const clean = token.trim();
      if (clean && !entries.has(clean.toLowerCase())) {
        entries.set(clean.toLowerCase(), clean);
      }
    }
  }
  const merged = [...entries.values()].join(',');
  if (merged) {
    env.NO_PROXY = env.no_proxy = merged;
  }
  return env;
}

function parseWindowsProxyServer(rawProxyServer) {
  const trimmed = String(rawProxyServer || '').trim();
  if (!trimmed) return null;
  if (trimmed.includes('=')) {
    const map = Object.create(null);
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const proto = part.slice(0, idx).trim().toLowerCase();
      if (proto !== 'http' && proto !== 'https') continue;
      const val = part.slice(idx + 1).trim();
      if (!val) continue;
      const normalized = normalizeHttpProxyUrl(val);
      if (normalized) map[proto] = normalized;
    }
    const httpProxy = map.http || '';
    const httpsProxy = map.https || '';
    if (!httpProxy && !httpsProxy) return null;
    return { httpProxy, httpsProxy };
  }
  const single = normalizeHttpProxyUrl(trimmed);
  if (!single) return null;
  return { httpProxy: single, httpsProxy: single };
}

function parseWindowsRegProxyOutput(regOutput) {
  const text = String(regOutput || '');
  if (!text.trim()) return null;
  const enableMatch = text.match(/^\s*ProxyEnable\s+REG_DWORD\s+(0x[0-9a-f]+|\d+)\s*$/im);
  if (!enableMatch) return null;
  const enabled = Number.parseInt(enableMatch[1], 0);
  if (!Number.isFinite(enabled) || enabled <= 0) return null;
  const serverMatch = text.match(/^\s*ProxyServer\s+REG_(?:SZ|EXPAND_SZ)\s+(.+?)\s*$/im);
  if (!serverMatch) return null;
  const parsed = parseWindowsProxyServer(serverMatch[1]);
  if (!parsed) return null;
  const overrideMatch = text.match(/^\s*ProxyOverride\s+REG_(?:SZ|EXPAND_SZ)\s+(.+?)\s*$/im);
  const noProxy = overrideMatch ? parseWindowsProxyOverride(overrideMatch[1]) : [];
  return noProxy.length > 0 ? { ...parsed, noProxy } : parsed;
}

function readWindowsSystemProxy({ platform = process.platform, execFileSyncFn = execFileSync } = {}) {
  if (platform !== 'win32') return null;
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const regExe = path.join(systemRoot, 'System32', 'reg.exe');
  try {
    const out = execFileSyncFn(regExe, ['query', WINDOWS_INET_SETTINGS_REG_KEY], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return parseWindowsRegProxyOutput(out);
  } catch {
    return null;
  }
}

function applyScriptProxyEnv(
  env,
  { platform = process.platform, readSystemProxy = readWindowsSystemProxy } = {}
) {
  const rawUseEnvProxy = getEnvCaseInsensitive(env, 'NODE_USE_ENV_PROXY').toLowerCase();
  if (rawUseEnvProxy === '0' || rawUseEnvProxy === 'false') {
    return env;
  }
  const hasHttp = Boolean(getEnvCaseInsensitive(env, 'HTTP_PROXY'));
  const hasHttps = Boolean(getEnvCaseInsensitive(env, 'HTTPS_PROXY'));
  const hasAll = Boolean(getEnvCaseInsensitive(env, 'ALL_PROXY'));

  if (hasHttp || hasHttps || hasAll) {
    if ((hasHttp || hasHttps) && !rawUseEnvProxy) {
      setEnvCanonical(env, 'NODE_USE_ENV_PROXY', '1');
    }
    ensureLoopbackNoProxy(env);
    return env;
  }

  if (platform === 'win32') {
    const sysProxy = readSystemProxy({ platform });
    if (sysProxy && (sysProxy.httpProxy || sysProxy.httpsProxy)) {
      if (sysProxy.httpProxy) setEnvCanonical(env, 'HTTP_PROXY', sysProxy.httpProxy);
      if (sysProxy.httpsProxy) setEnvCanonical(env, 'HTTPS_PROXY', sysProxy.httpsProxy);
      if (!rawUseEnvProxy) setEnvCanonical(env, 'NODE_USE_ENV_PROXY', '1');
      if (sysProxy.noProxy && sysProxy.noProxy.length > 0) {
        mergeNoProxyEntries(env, sysProxy.noProxy);
      }
      ensureLoopbackNoProxy(env);
    }
  }
  return env;
}

function scriptChildEnv(dataDir, { baseEnv = process.env, platform = process.platform, readSystemProxy = readWindowsSystemProxy } = {}) {
  const env = { ...baseEnv };
  for (const key of Object.keys(env)) {
    if (/^ANTIGRAVITY_(?:SIDECAR_|AUTH_|CSRF_TOKEN$)/i.test(key)) delete env[key];
  }
  applyScriptProxyEnv(env, { platform, readSystemProxy });
  return { ...env, PLUGIN_DATA: dataDir, AGY_CLAUDE_STUDIO_DATA_DIR: dataDir };
}

function clipTail(bufs, maxBytes = MAX_OUTPUT_BYTES, redact = (s) => s) {
  const full = Buffer.concat(bufs);
  const redacted = redact(full.toString('utf8'));
  const redactedBuf = Buffer.from(redacted, 'utf8');
  if (full.length <= maxBytes && redactedBuf.length <= maxBytes) {
    return { text: redacted, truncated: false };
  }
  const tailBuf = redactedBuf.length > maxBytes
    ? redactedBuf.subarray(redactedBuf.length - maxBytes)
    : redactedBuf;
  return {
    text: '…[truncated]\n' + tailBuf.toString('utf8'),
    truncated: true,
  };
}

function buildSummaryLine(stdoutText, stderrText, exitCode, timedOut) {
  if (timedOut) return '执行超时';
  const combined = (exitCode === 0 ? stdoutText : stderrText || stdoutText) || '';
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return exitCode === 0 ? '已完成（无输出）' : `退出码 ${exitCode}`;
  return lines[0].slice(0, 140);
}

function runCustomScript(dataDir, id, options = {}) {
  const list = readScriptsConfig(dataDir);
  const idx = list.findIndex((s) => s.id === String(id || ''));
  if (idx < 0) {
    return Promise.resolve({ ok: false, error: 'not_found' });
  }
  const entry = list[idx];
  if (![entry.cwd, entry.scriptPath, entry.command].every(isLocalScriptPath)) {
    return Promise.resolve({ ok: false, error: 'invalid_script_path' });
  }
  const scriptPath = entry.scriptPath ? path.resolve(entry.cwd || process.cwd(), entry.scriptPath) : '';
  const invocation = resolveInvocation({ ...entry, scriptPath });
  if (invocation.blockedReason) {
    return Promise.resolve({
      ok: false,
      error: invocation.blockedReason,
      message: invocation.blockedMessage || 'Script type is not allowed',
    });
  }
  const { cmd, argv } = invocation;
  const cwd = entry.cwd ? path.resolve(entry.cwd) : scriptPath ? path.dirname(scriptPath) : process.cwd();
  try {
    if (!fs.statSync(cwd).isDirectory()) throw new Error('Working directory is not a directory');
  } catch {
    return Promise.resolve({ ok: false, error: 'invalid_cwd', message: `Invalid working directory: ${cwd}` });
  }
  if (scriptPath) {
    try {
      if (!fs.statSync(scriptPath).isFile()) throw new Error('Not a regular file');
    } catch {
      return Promise.resolve({ ok: false, error: 'script_not_found', message: `Script not found: ${scriptPath}` });
    }
  }

  const timeoutMs = clampTimeoutSec(options.timeoutSec ?? entry.timeoutSec) * 1000;
  const startedAt = Date.now();

  return new Promise((resolveRun) => {
    const secrets = Object.entries(process.env)
      .filter(([key, value]) => /^ANTIGRAVITY_(?:SIDECAR_TOKEN$|CSRF_TOKEN$|AUTH_)/i.test(key) && typeof value === 'string' && value.length > 0)
      .map(([, value]) => value)
      .sort((a, b) => b.length - a.length);
    const redact = (text) => secrets.reduce((s, secret) => s.replaceAll(secret, '[REDACTED]'), text);
    const outChunks = [];
    const errChunks = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let settled = false;

    let child;
    try {
      child = spawn(cmd, argv, {
        cwd,
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
        env: scriptChildEnv(dataDir),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolveRun({
        ok: false,
        error: 'spawn_failed',
        message: redact(err?.message || String(err)),
      });
      return;
    }

    const timer = setTimeout(async () => {
      timedOut = true;
      try {
        await stopTimedOutScript(child);
      } catch {
        // Preserve the timeout result even if the operating system rejects cleanup.
      } finally {
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        finish(child.exitCode);
      }
    }, timeoutMs);
    timer.unref?.();

    const pushChunk = (arr, chunk, isErr) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      if (isErr) {
        errBytes += buf.length;
        if (errBytes <= MAX_OUTPUT_BYTES * 2) arr.push(buf);
      } else {
        outBytes += buf.length;
        if (outBytes <= MAX_OUTPUT_BYTES * 2) arr.push(buf);
      }
    };

    child.stdout?.on('data', (c) => pushChunk(outChunks, c, false));
    child.stderr?.on('data', (c) => pushChunk(errChunks, c, true));

    const finish = (exitCode, spawnErr = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      const outRes = clipTail(outChunks, MAX_OUTPUT_BYTES, redact);
      const errRes = clipTail(errChunks, MAX_OUTPUT_BYTES, redact);
      const stdoutText = outRes.text;
      const stderrText = redact(spawnErr ? `${errRes.text}\n${spawnErr.message || spawnErr}`.trim() : errRes.text);
      const code = typeof exitCode === 'number' ? exitCode : -1;
      const ok = !timedOut && !spawnErr && code === 0;
      const summary = buildSummaryLine(stdoutText, stderrText, code, timedOut);

      // Persist latest run stats back into scripts.json
      const freshList = readScriptsConfig(dataDir);
      const freshIdx = freshList.findIndex((s) => s.id === entry.id);
      if (freshIdx >= 0) {
        freshList[freshIdx] = {
          ...freshList[freshIdx],
          lastRunAt: new Date().toISOString(),
          lastExitCode: code,
          lastDurationMs: durationMs,
          lastSummary: summary,
        };
        try {
          writeScriptsConfig(dataDir, freshList);
        } catch {}
      }

      resolveRun({
        ok,
        id: entry.id,
        name: entry.name,
        exitCode: code,
        timedOut,
        durationMs,
        stdout: stdoutText,
        stderr: stderrText,
        truncated: outRes.truncated || errRes.truncated,
        summary,
        ranAt: new Date().toISOString(),
      });
    };

    child.on('error', (err) => { if (!timedOut) finish(-1, err); });
    child.on('close', (code) => { if (!timedOut) finish(code); });
  });
}

module.exports = {
  MAX_SCRIPTS,
  MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_SEC,
  resolveScriptsDataDir,
  getScriptsFilePath,
  parseArgsInput,
  sanitizeScriptEntry,
  readScriptsConfig,
  writeScriptsConfig,
  upsertCustomScript,
  deleteCustomScript,
  resolveInvocation,
  normalizeHttpProxyUrl,
  parseWindowsProxyOverride,
  parseWindowsProxyServer,
  parseWindowsRegProxyOutput,
  readWindowsSystemProxy,
  applyScriptProxyEnv,
  scriptChildEnv,
  runCustomScript,
};
