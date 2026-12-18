import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const lifecycle = require(path.join(ROOT_DIR, 'src', 'lifecycle.js'));
const MOCK_WIN_EXE = 'C:\\Mock\\Antigravity\\Antigravity.exe';
const MOCK_STALE_PORT_FILE = 'C:\\Temp\\DevToolsActivePort';
const MOCK_SYS_PATH = 'C:\\Windows\\System32';

async function withTempDir(fn) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-win-relaunch-')));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function findCsc() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('csc.exe (.NET Framework 4.x) not found');
}

function compileDummyProbeExe(outExePath) {
  const srcPath = `${outExePath}.cs`;
  const src = `
using System;
using System.IO;
using System.Text;

class DummyRelaunchProbe {
    static string JsonEscape(string s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        for (int i = 0; i < s.Length; i++) {
            char c = s[i];
            if (c == '\\\\') sb.Append("\\\\\\\\");
            else if (c == '"') sb.Append("\\\\\\"");
            else if (c == '\\r') sb.Append("\\\\r");
            else if (c == '\\n') sb.Append("\\\\n");
            else if (c == '\\t') sb.Append("\\\\t");
            else if (c < 0x20) sb.AppendFormat("\\\\u{0:x4}", (int)c);
            else sb.Append(c);
        }
        sb.Append('"');
        return sb.ToString();
    }

    public static int Main(string[] args) {
        string reportPath = Environment.GetEnvironmentVariable("AGY_DUMMY_REPORT_PATH");
        if (string.IsNullOrEmpty(reportPath)) return 2;
        StringBuilder sb = new StringBuilder();
        sb.Append("{");
        sb.Append("\\"cwd\\":").Append(JsonEscape(Environment.CurrentDirectory)).Append(",");
        sb.Append("\\"args\\":[");
        for (int i = 0; i < args.Length; i++) {
            if (i > 0) sb.Append(",");
            sb.Append(JsonEscape(args[i]));
        }
        sb.Append("],");
        sb.Append("\\"env\\":{");
        string[] keys = new string[] {
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
            "NODE_USE_ENV_PROXY",
            "SECRET_TOKEN",
            "AGY_RELAUNCH_EXE",
            "AGY_RELAUNCH_PS1",
            "AGY_RELAUNCH_PROXY_ENV_JSON"
        };
        for (int i = 0; i < keys.Length; i++) {
            if (i > 0) sb.Append(",");
            sb.Append(JsonEscape(keys[i])).Append(":").Append(JsonEscape(Environment.GetEnvironmentVariable(keys[i])));
        }
        sb.Append("}}");
        string tmp = reportPath + ".tmp";
        File.WriteAllText(tmp, sb.ToString(), new UTF8Encoding(false));
        if (File.Exists(reportPath)) File.Delete(reportPath);
        File.Move(tmp, reportPath);
        return 0;
    }
}
`;
  fs.writeFileSync(srcPath, src, 'utf8');
  try {
    execFileSync(
      findCsc(),
      ['/nologo', '/langversion:5', '/codepage:65001', `/out:${outExePath}`, srcPath],
      { windowsHide: true, timeout: 15000 }
    );
  } finally {
    try { fs.unlinkSync(srcPath); } catch {}
  }
}

async function waitForFile(filePath, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  return false;
}

test('Windows relaunch script is strictly static (zero dynamic interpolation) and wraps cleanup in try/finally', () => {
  assert.deepEqual(
    lifecycle.extractProcessProxyEnv({
      PATH: MOCK_SYS_PATH,
      HTTP_PROXY: '',
      HTTPS_PROXY: '   ',
      ALL_PROXY: null,
      NO_PROXY: undefined,
      NODE_USE_ENV_PROXY: 1,
      OTHER_PROXY: 'http://127.0.0.1:9999',
    }),
    {}
  );

  const staticA = lifecycle.buildWindowsRelaunchInnerScript();
  const staticB = lifecycle.buildWindowsRelaunchInnerScript(
    "C:\\Users\\O'Brien \u2018curly\u2019\\Antigravity.exe",
    ["C:\\Temp\\bad\u2019;calc.exe;\u2018port"],
    'ide',
    {
      HTTP_PROXY: "http://127.0.0.1:7897/\u2019;Start-Process calc;\u2018",
      UNRELATED_VAR: 'keep-out',
    }
  );

  assert.equal(staticA, staticB, 'Inner PowerShell script must be completely static with zero interpolation');
  assert.equal(staticA, lifecycle.WIN_RELAUNCH_INNER_PS);
  assert.doesNotMatch(staticA, /O'Brien|calc\.exe|127\.0\.0\.1:7897|keep-out|[\u2018-\u201B]/);
  assert.match(staticA, /\$env:AGY_RELAUNCH_EXE/);
  assert.match(staticA, /\$env:AGY_RELAUNCH_PROC_NAME/);
  assert.match(staticA, /\$env:AGY_RELAUNCH_STALE_FILES_JSON/);
  assert.match(staticA, /\$env:AGY_RELAUNCH_PROXY_ENV_JSON/);
  assert.match(staticA, /\$env:AGY_RELAUNCH_ARGS_JSON/);
  assert.match(staticA, /try \{/);
  assert.match(staticA, /\} finally \{/);
  assert.match(
    staticA,
    /Remove-Item -LiteralPath \$PSCommandPath -Force -ErrorAction SilentlyContinue/
  );
  assert.match(
    staticA,
    /Remove-Item -LiteralPath \$ownCfgPath -Force -ErrorAction SilentlyContinue/
  );
  assert.match(
    staticA,
    /Start-Process -FilePath \$exe -ArgumentList \$argLine -WorkingDirectory \$workDir/
  );
});

test('Windows relaunch payload & env builder extracts all 5 whitelisted proxy variables (including SOCKS5)', () => {
  const env = {
    HTTP_PROXY: 'http://127.0.0.1:7897',
    HTTPS_PROXY: 'http://127.0.0.1:7897',
    ALL_PROXY: 'socks5://127.0.0.1:7897',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
    FTP_PROXY: 'http://127.0.0.1:2121',
    SECRET_TOKEN: 'must-not-appear',
  };

  assert.deepEqual(lifecycle.extractProcessProxyEnv(env), {
    HTTP_PROXY: 'http://127.0.0.1:7897',
    HTTPS_PROXY: 'http://127.0.0.1:7897',
    ALL_PROXY: 'socks5://127.0.0.1:7897',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
  });

  const payload = lifecycle.buildWindowsRelaunchPayload(MOCK_WIN_EXE, [MOCK_STALE_PORT_FILE], 'desktop', env);
  assert.deepEqual(payload, {
    exe: MOCK_WIN_EXE,
    procName: 'Antigravity',
    stalePortFiles: [MOCK_STALE_PORT_FILE],
    proxyEnv: {
      HTTP_PROXY: 'http://127.0.0.1:7897',
      HTTPS_PROXY: 'http://127.0.0.1:7897',
      ALL_PROXY: 'socks5://127.0.0.1:7897',
      NO_PROXY: 'localhost,127.0.0.1,::1',
      NODE_USE_ENV_PROXY: '1',
    },
    args: ['--remote-debugging-port=0'],
  });

  const relaunchEnv = lifecycle.buildWindowsRelaunchEnv(payload, {
    ps1Path: 'C:\\Temp\\relaunch.ps1',
    configPath: 'C:\\Temp\\relaunch.json',
  });
  assert.equal(relaunchEnv.AGY_RELAUNCH_EXE, MOCK_WIN_EXE);
  assert.equal(relaunchEnv.AGY_RELAUNCH_PROC_NAME, 'Antigravity');
  assert.deepEqual(JSON.parse(relaunchEnv.AGY_RELAUNCH_STALE_FILES_JSON), [MOCK_STALE_PORT_FILE]);
  assert.deepEqual(JSON.parse(relaunchEnv.AGY_RELAUNCH_PROXY_ENV_JSON), payload.proxyEnv);
  assert.deepEqual(JSON.parse(relaunchEnv.AGY_RELAUNCH_ARGS_JSON), ['--remote-debugging-port=0']);
  assert.equal(relaunchEnv.AGY_RELAUNCH_PS1, 'C:\\Temp\\relaunch.ps1');
  assert.equal(relaunchEnv.AGY_RELAUNCH_CONFIG, 'C:\\Temp\\relaunch.json');
  assert.doesNotMatch(relaunchEnv.AGY_RELAUNCH_PROXY_ENV_JSON, /FTP_PROXY|SECRET_TOKEN|must-not-appear/);
});

test('extractProcessProxyEnv deduplicates case-insensitively with exact uppercase priority and normalized uppercase keys', () => {
  const mixed = {
    http_proxy: 'http://127.0.0.1:1111',
    HTTP_PROXY: 'http://127.0.0.1:7897',
    https_proxy: 'http://127.0.0.1:7897',
    all_proxy: 'socks5h://127.0.0.1:7897',
    No_Proxy: 'localhost,127.0.0.1,::1',
    node_use_env_proxy: '1',
  };

  const extracted = lifecycle.extractProcessProxyEnv(mixed);
  assert.deepEqual(extracted, {
    HTTP_PROXY: 'http://127.0.0.1:7897',
    HTTPS_PROXY: 'http://127.0.0.1:7897',
    ALL_PROXY: 'socks5h://127.0.0.1:7897',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
  });

  const payload = lifecycle.buildWindowsRelaunchPayload(MOCK_WIN_EXE, [], 'desktop', mixed);
  assert.equal(payload.proxyEnv.HTTP_PROXY, 'http://127.0.0.1:7897');
  assert.doesNotMatch(JSON.stringify(payload), /127\.0\.0\.1:1111/);

  // Empty exact uppercase falls back to valid lowercase; multiple non-uppercase variants pick first valid value.
  assert.deepEqual(
    lifecycle.extractProcessProxyEnv({
      HTTP_PROXY: '',
      http_proxy: 'http://127.0.0.1:7898',
      Http_Proxy: 'http://127.0.0.1:7899',
    }),
    { HTTP_PROXY: 'http://127.0.0.1:7898' }
  );
});

test('Windows relaunch payload safely preserves Unicode curly quotes and PowerShell metacharacters as pure JSON data', () => {
  const env = {
    HTTP_PROXY: "http://u:p'w\u2018\u2019\u201A\u201B@127.0.0.1:7890",
    NO_PROXY: "localhost,127.0.0.1,::1,$env:USERPROFILE;`;\"'\u2018\u2019",
  };

  const payload = lifecycle.buildWindowsRelaunchPayload(
    "C:\\Users\\O'Brien \u2018curly\u2019\\Antigravity.exe",
    [],
    'desktop',
    env
  );
  assert.equal(payload.proxyEnv.HTTP_PROXY, env.HTTP_PROXY);
  assert.equal(payload.proxyEnv.NO_PROXY, env.NO_PROXY);

  const script = lifecycle.buildWindowsRelaunchInnerScript();
  assert.doesNotMatch(script, /USERPROFILE|127\.0\.0\.1:7890|O'Brien/);
});

test('extractProcessProxyEnv rejects proxy values containing CR, LF, or NUL characters', () => {
  const maliciousEnv = {
    HTTP_PROXY: 'http://127.0.0.1:7890\nStart-Process calc.exe',
    HTTPS_PROXY: 'http://127.0.0.1:7890\rWrite-Output injected',
    ALL_PROXY: 'socks5://127.0.0.1:7890\0truncated',
    NO_PROXY: 'localhost\r\n127.0.0.1',
    NODE_USE_ENV_PROXY: '1\n',
  };

  assert.deepEqual(lifecycle.extractProcessProxyEnv(maliciousEnv), {});
  const payload = lifecycle.buildWindowsRelaunchPayload(MOCK_WIN_EXE, [], 'desktop', maliciousEnv);
  assert.deepEqual(payload.proxyEnv, {});
  assert.doesNotMatch(JSON.stringify(payload), /calc\.exe|injected|truncated/);

  // Malicious uppercase entry is skipped without blocking a valid lowercase fallback.
  assert.deepEqual(
    lifecycle.extractProcessProxyEnv({
      HTTP_PROXY: 'http://127.0.0.1:7890\nbad',
      http_proxy: 'http://127.0.0.1:7897',
    }),
    { HTTP_PROXY: 'http://127.0.0.1:7897' }
  );
});

test('triggerDesktopHostRelaunch writes static UTF-8 BOM ps1 + companion JSON with env vars and cleans up both on dispatch failure', async () => {
  await withTempDir(async (sandboxDir) => {
    const trickyDir = path.join(sandboxDir, "O'Brien \u2018curly\u2019 \u201Alow\u201B $var `tick & 中文");
    const mockExe = path.join(trickyDir, 'Antigravity.exe');
    const tempOutDir = path.join(sandboxDir, 'tmp');
    fs.mkdirSync(trickyDir, { recursive: true });
    fs.writeFileSync(mockExe, 'mock-binary', 'utf8');

    const baseEnv = {
      AGY_CLAUDE_STUDIO_HOST_EXE: mockExe,
      ANTIGRAVITY_INTERNAL_FLAG: 'strip-me',
      NODE_OPTIONS: '--max-old-space-size=4096',
      HTTP_PROXY: "http://u:p\u2019w@127.0.0.1:7897",
      HTTPS_PROXY: 'http://127.0.0.1:7897',
      ALL_PROXY: 'socks5://127.0.0.1:7897',
      NO_PROXY: 'localhost,127.0.0.1,::1',
      NODE_USE_ENV_PROXY: '1',
    };

    // 1. Success path: verify static UTF-8 BOM .ps1, companion .json, sanitized dispatch env, and AGY_RELAUNCH_* vars.
    let capturedFile = '';
    let capturedArgs = null;
    let capturedOpts = null;
    let writtenBytes = null;
    let writtenText = '';
    let writtenCfg = null;

    const okResult = await lifecycle.triggerDesktopHostRelaunch({
      env: baseEnv,
      platform: 'win32',
      tempDir: tempOutDir,
      stalePortFiles: [path.join(trickyDir, 'DevToolsActivePort')],
      allowInTest: true,
      execFileFn: async (file, args, opts) => {
        capturedFile = file;
        capturedArgs = args;
        capturedOpts = opts;
        const ps1Path = opts?.env?.AGY_RELAUNCH_PS1;
        const cfgPath = opts?.env?.AGY_RELAUNCH_CONFIG;
        assert.ok(ps1Path && fs.existsSync(ps1Path), 'relaunch ps1 should exist during dispatch');
        assert.ok(cfgPath && fs.existsSync(cfgPath), 'relaunch companion json should exist during dispatch');
        writtenBytes = fs.readFileSync(ps1Path);
        writtenText = writtenBytes.toString('utf8');
        writtenCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        return '{"ok":true,"method":"shell_application"}';
      },
    });

    assert.equal(okResult.ok, true);
    assert.equal(okResult.relaunching, true);
    assert.equal(okResult.executablePath, mockExe);
    assert.equal(capturedFile, 'powershell.exe');
    assert.ok(Array.isArray(capturedArgs) && capturedArgs.includes('-Sta'));
    assert.equal(capturedOpts.env.AGY_CLAUDE_STUDIO_HOST_EXE, undefined);
    assert.equal(capturedOpts.env.ANTIGRAVITY_INTERNAL_FLAG, undefined);
    assert.equal(capturedOpts.env.NODE_OPTIONS, undefined);
    assert.equal(capturedOpts.env.HTTP_PROXY, baseEnv.HTTP_PROXY);
    assert.equal(capturedOpts.env.AGY_RELAUNCH_EXE, mockExe);
    assert.equal(capturedOpts.env.AGY_RELAUNCH_PROC_NAME, 'Antigravity');
    assert.deepEqual(JSON.parse(capturedOpts.env.AGY_RELAUNCH_STALE_FILES_JSON), [
      path.join(trickyDir, 'DevToolsActivePort'),
    ]);
    assert.equal(JSON.parse(capturedOpts.env.AGY_RELAUNCH_PROXY_ENV_JSON).HTTP_PROXY, baseEnv.HTTP_PROXY);

    // Verify UTF-8 BOM (EF BB BF) and zero interpolated dynamic data inside .ps1
    assert.equal(writtenBytes[0], 0xef);
    assert.equal(writtenBytes[1], 0xbb);
    assert.equal(writtenBytes[2], 0xbf);
    assert.equal(writtenText.slice(1).trim(), lifecycle.WIN_RELAUNCH_INNER_PS);
    assert.doesNotMatch(writtenText, /O'Brien|127\.0\.0\.1:7897|DevToolsActivePort/);
    assert.equal(writtenCfg.exe, mockExe);
    assert.equal(writtenCfg.proxyEnv.HTTP_PROXY, baseEnv.HTTP_PROXY);
    assert.equal(writtenCfg.proxyEnv.ALL_PROXY, 'socks5://127.0.0.1:7897');

    // Clean up the mock-dispatched files before failure tests.
    fs.unlinkSync(capturedOpts.env.AGY_RELAUNCH_PS1);
    fs.unlinkSync(capturedOpts.env.AGY_RELAUNCH_CONFIG);

    // 2. Async dispatch rejection: Node catch block must synchronously remove BOTH temp .ps1 and .json.
    let failedAsyncPs1Path = '';
    let failedAsyncCfgPath = '';
    await assert.rejects(
      lifecycle.triggerDesktopHostRelaunch({
        env: { ...baseEnv, HTTP_PROXY: "http://u:p'w@127.0.0.1:7890" },
        platform: 'win32',
        tempDir: tempOutDir,
        allowInTest: true,
        execFileFn: async (_file, _args, opts) => {
          failedAsyncPs1Path = opts?.env?.AGY_RELAUNCH_PS1;
          failedAsyncCfgPath = opts?.env?.AGY_RELAUNCH_CONFIG;
          assert.equal(fs.existsSync(failedAsyncPs1Path), true);
          assert.equal(fs.existsSync(failedAsyncCfgPath), true);
          throw new Error('mock async dispatch failure');
        },
      }),
      /mock async dispatch failure/
    );
    assert.ok(failedAsyncPs1Path);
    assert.ok(failedAsyncCfgPath);
    assert.equal(fs.existsSync(failedAsyncPs1Path), false, 'temp ps1 must be deleted on async dispatch failure');
    assert.equal(fs.existsSync(failedAsyncCfgPath), false, 'temp json must be deleted on async dispatch failure');

    // 3. Synchronous dispatch throw: Node catch block must also synchronously remove BOTH temp .ps1 and .json.
    let failedSyncPs1Path = '';
    let failedSyncCfgPath = '';
    await assert.rejects(
      lifecycle.triggerDesktopHostRelaunch({
        env: baseEnv,
        platform: 'win32',
        tempDir: tempOutDir,
        allowInTest: true,
        execFileFn: (_file, _args, opts) => {
          failedSyncPs1Path = opts?.env?.AGY_RELAUNCH_PS1;
          failedSyncCfgPath = opts?.env?.AGY_RELAUNCH_CONFIG;
          assert.equal(fs.existsSync(failedSyncPs1Path), true);
          assert.equal(fs.existsSync(failedSyncCfgPath), true);
          throw new Error('mock sync dispatch failure');
        },
      }),
      /mock sync dispatch failure/
    );
    assert.ok(failedSyncPs1Path);
    assert.ok(failedSyncCfgPath);
    assert.equal(fs.existsSync(failedSyncPs1Path), false, 'temp ps1 must be deleted on sync dispatch failure');
    assert.equal(fs.existsSync(failedSyncCfgPath), false, 'temp json must be deleted on sync dispatch failure');

    // 4. Randomized UUID filename prevents predictable collisions across relaunch calls.
    assert.match(path.basename(failedSyncPs1Path), new RegExp(`^agy-cs-relaunch-${process.pid}-[0-9a-f-]{36}\\.ps1$`));
    assert.match(path.basename(failedSyncCfgPath), new RegExp(`^agy-cs-relaunch-${process.pid}-[0-9a-f-]{36}\\.json$`));
    assert.notEqual(failedSyncPs1Path, failedAsyncPs1Path);
  });
});

test(
  'Windows PowerShell 5.1 executes static relaunch script cleanly with Unicode curly quotes, special chars, and both env-var and companion-JSON modes',
  { skip: process.platform !== 'win32' ? 'Windows PowerShell 5.1 E2E test' : false },
  async () => {
    await withTempDir(async (sandboxDir) => {
      // Directory name containing ASCII quote, all 4 Unicode curly single quotes, $, backtick, %, &, spaces, and CJK.
      const trickyDir = path.join(
        sandboxDir,
        "O'Brien \u2018l\u2019 \u201As\u201B $var `tick %pct% & 中文目录"
      );
      fs.mkdirSync(trickyDir, { recursive: true });

      const dummyExe = path.join(trickyDir, 'DummyRelaunchProbe.exe');
      compileDummyProbeExe(dummyExe);

      const powershell = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      );

      const injectionCanary = path.join(sandboxDir, 'injection-canary.txt');
      const curlyQuoteInjectionValue =
        `http://u:p'w\u2018\u2019\u201A\u201B@127.0.0.1:7897/\u2019;Set-Content -LiteralPath '${injectionCanary}' -Value pwned;\u2018`;
      const specialNoProxy =
        "localhost,127.0.0.1,$env:USERPROFILE,`tick,%TEMP%,&,;,\"'\u2018\u2019\u201A\u201B,中文";
      const specialArgs = [
        '--remote-debugging-port=0',
        `--probe=O'Brien \u2018curly\u2019 \u201Alow\u201B $var \`tick %pct% & 中文`,
      ];

      // Mode 1: Pure environment-variable passing (NO companion .json file)
      {
        const stalePortFile = path.join(trickyDir, 'DevToolsActivePort-env-mode-1');
        const stalePortFile2 = path.join(trickyDir, 'DevToolsActivePort-env-mode-2');
        fs.writeFileSync(stalePortFile, '9222\n/devtools/browser/test\n', 'utf8');
        fs.writeFileSync(stalePortFile2, '9224\n/devtools/browser/test2\n', 'utf8');
        const reportPath = path.join(sandboxDir, 'report-env-mode.json');
        const ps1Path = path.join(trickyDir, 'relaunch-env-mode.ps1');
        fs.writeFileSync(ps1Path, `\uFEFF${lifecycle.buildWindowsRelaunchInnerScript()}\r\n`, 'utf8');

        const payload = {
          exe: dummyExe,
          procName: 'AgyDummyNonExistentProcNameForTest',
          stalePortFiles: [stalePortFile, stalePortFile2],
          proxyEnv: {
            HTTP_PROXY: curlyQuoteInjectionValue,
            HTTPS_PROXY: 'http://127.0.0.1:7897',
            ALL_PROXY: 'socks5://127.0.0.1:7897',
            NO_PROXY: specialNoProxy,
            NODE_USE_ENV_PROXY: '1',
          },
          args: specialArgs,
        };

        const runEnv = {
          ...process.env,
          ...lifecycle.buildWindowsRelaunchEnv(payload),
          AGY_RELAUNCH_DELAY_MS: '0',
          AGY_DUMMY_REPORT_PATH: reportPath,
        };
        delete runEnv.HTTP_PROXY;
        delete runEnv.HTTPS_PROXY;
        delete runEnv.ALL_PROXY;
        delete runEnv.NO_PROXY;
        delete runEnv.NODE_USE_ENV_PROXY;
        delete runEnv.SECRET_TOKEN;

        execFileSync(
          powershell,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
          { windowsHide: true, timeout: 15000, env: runEnv }
        );

        assert.equal(await waitForFile(reportPath, 8000), true, 'Dummy probe should write report in env-var mode');
        assert.equal(fs.existsSync(injectionCanary), false, 'Unicode curly quote injection must NEVER execute');
        assert.equal(fs.existsSync(stalePortFile), false, 'Stale port file #1 in curly-quote dir must be removed');
        assert.equal(fs.existsSync(stalePortFile2), false, 'Stale port file #2 in curly-quote dir must be removed');
        assert.equal(fs.existsSync(ps1Path), false, 'Static relaunch .ps1 must self-delete in finally');

        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        assert.equal(
          fs.realpathSync.native(report.cwd).toLowerCase(),
          fs.realpathSync.native(trickyDir).toLowerCase()
        );
        assert.deepEqual(report.args, specialArgs);
        assert.equal(report.env.HTTP_PROXY, curlyQuoteInjectionValue);
        assert.equal(report.env.HTTPS_PROXY, 'http://127.0.0.1:7897');
        assert.equal(report.env.ALL_PROXY, 'socks5://127.0.0.1:7897');
        assert.equal(report.env.NO_PROXY, specialNoProxy);
        assert.equal(report.env.NODE_USE_ENV_PROXY, '1');
        assert.equal(report.env.AGY_RELAUNCH_EXE, null, 'Internal AGY_RELAUNCH_* vars must not leak to child');
        assert.equal(report.env.AGY_RELAUNCH_PROXY_ENV_JSON, null);
      }

      // Mode 2: Companion JSON file ONLY (simulates Shell.Application.ShellExecute dropping caller env vars)
      {
        const stalePortFile = path.join(trickyDir, 'DevToolsActivePort-json-mode-1');
        const stalePortFile2 = path.join(trickyDir, 'DevToolsActivePort-json-mode-2');
        fs.writeFileSync(stalePortFile, '9223\n/devtools/browser/test\n', 'utf8');
        fs.writeFileSync(stalePortFile2, '9225\n/devtools/browser/test2\n', 'utf8');
        const reportPath = path.join(sandboxDir, 'report-json-mode.json');
        const ps1Path = path.join(trickyDir, 'relaunch-json-mode.ps1');
        const cfgPath = path.join(trickyDir, 'relaunch-json-mode.json');

        const payload = {
          exe: dummyExe,
          procName: 'AgyDummyNonExistentProcNameForTest',
          stalePortFiles: [stalePortFile, stalePortFile2],
          proxyEnv: {
            HTTP_PROXY: curlyQuoteInjectionValue,
            NO_PROXY: specialNoProxy,
            NODE_USE_ENV_PROXY: '1',
            SECRET_TOKEN: 'must-be-filtered-even-in-ps',
          },
          args: specialArgs,
        };
        fs.writeFileSync(cfgPath, `${JSON.stringify(payload)}\n`, 'utf8');
        fs.writeFileSync(ps1Path, `\uFEFF${lifecycle.buildWindowsRelaunchInnerScript()}\r\n`, 'utf8');

        // Strip all AGY_RELAUNCH_* and proxy vars from PowerShell's env to simulate Explorer ShellExecute.
        const strippedEnv = {
          ...process.env,
          AGY_RELAUNCH_DELAY_MS: '0',
          AGY_DUMMY_REPORT_PATH: reportPath,
        };
        for (const k of [
          'HTTP_PROXY',
          'HTTPS_PROXY',
          'ALL_PROXY',
          'NO_PROXY',
          'NODE_USE_ENV_PROXY',
          'SECRET_TOKEN',
          'AGY_RELAUNCH_PS1',
          'AGY_RELAUNCH_CONFIG',
          'AGY_RELAUNCH_EXE',
          'AGY_RELAUNCH_PROC_NAME',
          'AGY_RELAUNCH_STALE_FILES_JSON',
          'AGY_RELAUNCH_PROXY_ENV_JSON',
          'AGY_RELAUNCH_ARGS_JSON',
        ]) {
          delete strippedEnv[k];
        }

        execFileSync(
          powershell,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
          { windowsHide: true, timeout: 15000, env: strippedEnv }
        );

        assert.equal(await waitForFile(reportPath, 8000), true, 'Dummy probe should write report in companion-JSON mode');
        assert.equal(fs.existsSync(injectionCanary), false, 'Unicode curly quote injection must NEVER execute');
        assert.equal(fs.existsSync(stalePortFile), false, 'Stale port file #1 in curly-quote dir must be removed in JSON mode');
        assert.equal(fs.existsSync(stalePortFile2), false, 'Stale port file #2 in curly-quote dir must be removed in JSON mode');
        assert.equal(fs.existsSync(ps1Path), false, 'Static relaunch .ps1 must self-delete in finally');
        assert.equal(fs.existsSync(cfgPath), false, 'Companion .json config must self-delete in finally');

        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        assert.equal(
          fs.realpathSync.native(report.cwd).toLowerCase(),
          fs.realpathSync.native(trickyDir).toLowerCase()
        );
        assert.deepEqual(report.args, specialArgs);
        assert.equal(report.env.HTTP_PROXY, curlyQuoteInjectionValue);
        assert.equal(report.env.NO_PROXY, specialNoProxy);
        assert.equal(report.env.NODE_USE_ENV_PROXY, '1');
        assert.equal(report.env.SECRET_TOKEN, null, 'Non-whitelisted keys in JSON must not be applied');
      }

      // Mode 3 (P2-5): $PSCommandPath-derived sibling .json takes precedence over unrelated AGY_RELAUNCH_CONFIG,
      // and the unrelated env-pointed file MUST NOT be read or deleted!
      {
        const reportPath = path.join(sandboxDir, 'report-sibling-precedence.json');
        const ps1Path = path.join(trickyDir, 'relaunch-precedence.ps1');
        const siblingCfgPath = path.join(trickyDir, 'relaunch-precedence.json');
        const unrelatedCfgPath = path.join(sandboxDir, 'unrelated-important.json');
        const unrelatedOriginal = JSON.stringify({
          exe: dummyExe,
          procName: 'AgyDummyNonExistentProcNameForTest',
          proxyEnv: { HTTP_PROXY: 'http://127.0.0.1:9999' },
        });
        fs.writeFileSync(unrelatedCfgPath, unrelatedOriginal, 'utf8');
        fs.writeFileSync(
          siblingCfgPath,
          `${JSON.stringify({
            exe: dummyExe,
            procName: 'AgyDummyNonExistentProcNameForTest',
            stalePortFiles: [],
            proxyEnv: { HTTP_PROXY: 'http://127.0.0.1:7897' },
            args: ['--remote-debugging-port=0'],
          })}\n`,
          'utf8'
        );
        fs.writeFileSync(ps1Path, `\uFEFF${lifecycle.buildWindowsRelaunchInnerScript()}\r\n`, 'utf8');

        const envWithUnrelatedCfg = {
          ...process.env,
          AGY_RELAUNCH_CONFIG: unrelatedCfgPath,
          AGY_RELAUNCH_DELAY_MS: '0',
          AGY_DUMMY_REPORT_PATH: reportPath,
        };
        for (const k of [
          'HTTP_PROXY',
          'HTTPS_PROXY',
          'ALL_PROXY',
          'NO_PROXY',
          'NODE_USE_ENV_PROXY',
          'AGY_RELAUNCH_EXE',
          'AGY_RELAUNCH_PROC_NAME',
          'AGY_RELAUNCH_STALE_FILES_JSON',
          'AGY_RELAUNCH_PROXY_ENV_JSON',
          'AGY_RELAUNCH_ARGS_JSON',
        ]) {
          delete envWithUnrelatedCfg[k];
        }

        execFileSync(
          powershell,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
          { windowsHide: true, timeout: 15000, env: envWithUnrelatedCfg }
        );

        assert.equal(await waitForFile(reportPath, 8000), true, 'Dummy probe should write report in Mode 3');
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        assert.equal(report.env.HTTP_PROXY, 'http://127.0.0.1:7897', 'Sibling JSON must win over unrelated AGY_RELAUNCH_CONFIG');
        assert.equal(fs.existsSync(siblingCfgPath), false, 'Own sibling JSON must be cleaned up');
        assert.equal(fs.existsSync(ps1Path), false, 'Own ps1 must be cleaned up');
        assert.equal(fs.existsSync(unrelatedCfgPath), true, 'Unrelated AGY_RELAUNCH_CONFIG file must NOT be deleted');
        assert.equal(fs.readFileSync(unrelatedCfgPath, 'utf8'), unrelatedOriginal);
      }
    });
  }
);

test('resolveWindowsRelaunchDir uses user-private subdir and cleanupStaleWindowsRelaunchFiles prunes only expired relaunch files', async () => {
  assert.equal(
    lifecycle.resolveWindowsRelaunchDir({ env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' } }),
    path.join('C:\\Users\\Alice\\AppData\\Local', 'Temp', 'agy-claude-studio-relaunch')
  );
  assert.equal(
    lifecycle.resolveWindowsRelaunchDir({ tempDir: 'D:\\Custom\\StateDir', env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' } }),
    'D:\\Custom\\StateDir'
  );

  await withTempDir(async (dir) => {
    const stalePs1 = path.join(dir, 'agy-cs-relaunch-1234-11111111-1111-1111-1111-111111111111.ps1');
    const staleJson = path.join(dir, 'agy-cs-relaunch-1234-11111111-1111-1111-1111-111111111111.json');
    const freshPs1 = path.join(dir, 'agy-cs-relaunch-1234-22222222-2222-2222-2222-222222222222.ps1');
    const unrelatedFile = path.join(dir, 'user-notes.json');
    for (const f of [stalePs1, staleJson, freshPs1, unrelatedFile]) {
      fs.writeFileSync(f, 'test', 'utf8');
    }
    const oldTime = new Date(Date.now() - 20 * 60 * 1000);
    fs.utimesSync(stalePs1, oldTime, oldTime);
    fs.utimesSync(staleJson, oldTime, oldTime);
    fs.utimesSync(unrelatedFile, oldTime, oldTime);

    const removed = lifecycle.cleanupStaleWindowsRelaunchFiles(dir, { maxAgeMs: 10 * 60 * 1000 });
    assert.equal(removed.length, 2);
    assert.equal(fs.existsSync(stalePs1), false);
    assert.equal(fs.existsSync(staleJson), false);
    assert.equal(fs.existsSync(freshPs1), true, 'Fresh relaunch file must not be deleted');
    assert.equal(fs.existsSync(unrelatedFile), true, 'Old unrelated file must never be deleted');
  });
});
