import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { execFileSync } from 'node:child_process';

import {
  CHANGELOG_URL,
  TRANSLATED_CACHE_VERSION,
  parseCliArgs,
  isHtmlDocument,
  parseLatestReleases,
  structureRelease,
  formatCountsBadge,
  formatChangelogReport,
  preprocessTranslationText,
  postprocessTranslationText,
  buildReleaseContentHash,
  buildTranslationCacheKey,
  formatErrorDetail,
  fetchChangelogHtml,
  translateLineDetailed,
  translateLinesBatched,
  translateViaMyMemory,
  translateReleasesWithCache,
} from '../scripts/fetch-agy-changelog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

test('parseLatestReleases preserves short headlines and short bullet entries', () => {
  const sample = [
    'Antigravity App',
    'v2.35.3',
    'Latest',
    'November 25, 2026',
    'UI polish',
    'Fixed crash.',
    'Added /btw.',
    'Improvements(1)Faster boot.',
  ].join('\n');

  const releases = parseLatestReleases(sample, 2);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].version, 'v2.35.3');
  assert.equal(releases[0].date, 'November 25, 2026');
  assert.equal(releases[0].headline, 'UI polish');
  assert.deepEqual(releases[0].bullets, [
    'Fixed crash.',
    'Added /btw.',
    '【改进 (1)】Faster boot.',
  ]);
});

test('translateReleasesWithCache keys by SHA-256 content digest + targetLang and invalidates when body changes', async () => {
  const state = {};
  let calls = 0;
  const mockTranslate = async (line, targetLang) => {
    calls += 1;
    return { text: `[${targetLang}] ${line}`, failed: false };
  };

  const relA = {
    version: 'v2.35.3',
    date: 'November 25, 2026',
    headline: 'Same Title',
    bullets: ['Fixed crash A.', 'Improved speed.'],
  };

  const first = await translateReleasesWithCache([relA], 'zh-CN', state, { translateLineFn: mockTranslate });
  assert.equal(calls, 3);
  assert.equal(first[0].bulletsZh[0], '[zh-CN] Fixed crash A.');

  const keyA = buildTranslationCacheKey(relA, 'zh-CN');
  assert.ok(keyA.startsWith(`v2.35.3:zh-CN:${buildReleaseContentHash(relA)}`));
  assert.ok(state.translatedCache[keyA]);

  // Same version, same headline, same bullet count — cache hit
  await translateReleasesWithCache([relA], 'zh-CN', state, { translateLineFn: mockTranslate });
  assert.equal(calls, 3);

  // Body changed while headline and bullet count remained identical — cache miss
  const relB = {
    version: 'v2.35.3',
    date: 'November 25, 2026',
    headline: 'Same Title',
    bullets: ['Fixed crash B.', 'Improved speed.'],
  };
  const second = await translateReleasesWithCache([relB], 'zh-CN', state, { translateLineFn: mockTranslate });
  assert.equal(calls, 6);
  assert.equal(second[0].bulletsZh[0], '[zh-CN] Fixed crash B.');
});

test('translateReleasesWithCache does not persist failed fallback translations into cache', async () => {
  const state = {};
  let shouldFail = true;
  let calls = 0;
  const mockTranslate = async (line, targetLang) => {
    calls += 1;
    if (shouldFail) return { text: line, failed: true };
    return { text: `[${targetLang}] ${line}`, failed: false };
  };

  const rel = {
    version: 'v2.35.3',
    date: 'November 25, 2026',
    headline: 'Release title',
    bullets: ['Short fix.'],
  };

  const fallbackRes = await translateReleasesWithCache([rel], 'zh-CN', state, { translateLineFn: mockTranslate });
  assert.equal(fallbackRes[0].headlineZh, 'Release title');
  assert.equal(fallbackRes[0].bulletsZh[0], 'Short fix.');
  assert.equal(Object.keys(state.translatedCache).length, 0);

  // Next attempt after translation service recovers should retry and cache
  shouldFail = false;
  const recoveredRes = await translateReleasesWithCache([rel], 'zh-CN', state, { translateLineFn: mockTranslate });
  assert.equal(calls, 4);
  assert.equal(recoveredRes[0].headlineZh, '[zh-CN] Release title');
  assert.equal(recoveredRes[0].bulletsZh[0], '[zh-CN] Short fix.');
  assert.equal(Object.keys(state.translatedCache).length, 1);
});

test('README.md and README.zh-CN.md do not reference retired flat-root commands or paths', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.inject, 'node src/inject.js');
  assert.equal(pkg.scripts.launch, 'node src/inject.js --launch');
  assert.equal(pkg.scripts.remove, 'node src/remove.js');

  for (const file of ['README.md', 'README.zh-CN.md']) {
    const content = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    assert.doesNotMatch(content, /\blaunch\.bat\b/);
    assert.doesNotMatch(content, /\.\/launch\.sh\b/);
    assert.doesNotMatch(content, /\bwatch\.bat\b/);
    assert.doesNotMatch(content, /\binject\.bat\b/);
    assert.doesNotMatch(content, /\bnode inject\.js\b/);
    assert.doesNotMatch(content, /\bnode remove\.js\b/);
    assert.doesNotMatch(content, /0-Token|零\s*Token/i);
  }
});

test('release.yml enforces strict version parity across tag, package/plugin manifests and cdp', () => {
  const workflow = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.doesNotMatch(workflow, /::warning::Release version/);
  assert.match(workflow, /::error::Release version/);
  assert.match(workflow, /process\.exit\(1\)/);
  assert.match(workflow, /plugin\.json/);
  assert.match(workflow, /src\/cdp\.js/);
  assert.doesNotMatch(workflow, /installer\/(?:setup|common)\//);
  assert.doesNotMatch(workflow, /installer\/macos\/Common\/CdpClient\.swift/);
  const buildWorkflow = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', '_build-and-test.yml'), 'utf8');
  assert.doesNotMatch(buildWorkflow, /\bbuild-macos\.mjs\b/);
  assert.match(buildWorkflow, /build_windows:/);
  assert.match(buildWorkflow, /if:\s*\$\{\{\s*inputs\.build_windows\s*\}\}/);
  assert.match(buildWorkflow, /build_macos:/);
  assert.match(buildWorkflow, /if:\s*\$\{\{\s*inputs\.build_macos\s*\}\}/);
  assert.match(buildWorkflow, /scripts\/build-macos-installer\.mjs/);
  assert.match(workflow, /build_windows:\s*\$\{\{\s*needs\.prepare\.outputs\.include_installers == 'true'\s*\}\}/);
  assert.match(workflow, /build_macos:\s*\$\{\{\s*needs\.prepare\.outputs\.include_installers == 'true'\s*\}\}/);
  assert.match(workflow, /if:\s*\$\{\{\s*needs\.prepare\.outputs\.include_installers == 'true'\s*\}\}/);
  assert.match(workflow, /sha256sum "\$PLUGIN_ZIP" > SHA256SUMS\.txt/);
  assert.match(workflow, /include_installers:[\s\S]*?default:\s*true/);
  assert.match(
    workflow,
    /if \[ "\$\{\{ github\.event_name \}\}" = "workflow_dispatch" \] && \[ "\$PRERELEASE" = "true" \] && \[ "\$INPUT_INCLUDE_INSTALLERS" = "false" \]; then/
  );

  // Execute the embedded version gate script from release.yml against real repo files
  const match = workflow.match(/node --input-type=module - "\$VERSION" <<'EOF'\r?\n([\s\S]*?)\r?\n\s*EOF/);
  assert.ok(match, 'release.yml must contain embedded node version check script');
  const script = match[1].replace(/^ {10}/gm, '');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  execFileSync(process.execPath, ['--input-type=module', '-', pkg.version], {
    cwd: ROOT_DIR,
    input: script,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.throws(() => {
    execFileSync(process.execPath, ['--input-type=module', '-', '9.9.9'], {
      cwd: ROOT_DIR,
      input: script,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  });
});

test('parseLatestReleases distinguishes standalone category headings from normal sentences', () => {
  const sample = [
    'Antigravity App',
    'v2.36.0',
    'Latest',
    'November 26, 2026',
    'Fixes(2)',
    'Fixed bug A.',
    'Fixed bug B.',
    'v2.35.9',
    'November 24, 2026',
    'Performance improved.',
    'Improvements',
    'Faster startup.',
  ].join('\n');

  const releases = parseLatestReleases(sample, 2);
  assert.equal(releases.length, 2);
  assert.equal(releases[0].headline, '');
  assert.deepEqual(releases[0].bullets, ['【修复 (2)】', 'Fixed bug A.', 'Fixed bug B.']);
  assert.equal(releases[1].headline, 'Performance improved.');
  assert.deepEqual(releases[1].bullets, ['Improvements', 'Faster startup.']);
});

test('translateViaMyMemory uses requested targetLang and rejects non-200 responseStatus', async () => {
  const requestedUrls = [];
  const mockFetchOk = async (url) => {
    requestedUrls.push(url);
    if (url.includes('translate.googleapis.com')) {
      return { ok: false, status: 503 };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { responseStatus: 200, responseData: { translatedText: '日本語のテスト' } };
      },
    };
  };

  const jaRes = await translateLineDetailed('Fixed crash.', 'ja', { fetchFn: mockFetchOk });
  assert.equal(jaRes.failed, false);
  assert.equal(jaRes.text, '日本語のテスト');
  assert.ok(requestedUrls.some((u) => u.includes('api.mymemory.translated.net') && u.includes('langpair=en|ja')));

  await assert.rejects(
    () =>
      translateViaMyMemory('Fixed crash.', 'ja', async () => ({
        ok: true,
        status: 200,
        async json() {
          return { responseStatus: 429, responseData: { translatedText: 'MYMEMORY WARNING' } };
        },
      })),
    /mymemory_status_429/
  );
});

test('translateReleasesWithCache invalidates legacy cache without current translatedCacheVersion', async () => {
  const rel = {
    version: 'v2.35.3',
    date: 'November 25, 2026',
    headline: 'Release title',
    bullets: ['Fixed crash.'],
  };
  const legacyKey = buildTranslationCacheKey(rel, 'ja');
  const legacyHash = buildReleaseContentHash(rel);
  const state = {
    translatedCache: {
      [legacyKey]: {
        contentHash: legacyHash,
        targetLang: 'ja',
        headlineSrc: rel.headline,
        headlineZh: '发布标题（旧缓存误存中文）',
        bullets: ['修复崩溃（旧缓存误存中文）'],
      },
    },
  };

  let calls = 0;
  const translated = await translateReleasesWithCache([rel], 'ja', state, {
    translateLineFn: async (line, lang) => {
      calls += 1;
      return { text: `[${lang}] ${line}`, failed: false };
    },
  });

  assert.equal(calls, 2);
  assert.equal(state.translatedCacheVersion, TRANSLATED_CACHE_VERSION);
  assert.equal(translated[0].headlineZh, '[ja] Release title');
  assert.equal(translated[0].bulletsZh[0], '[ja] Fixed crash.');
});

test('parseLatestReleases preserves large releases beyond 16 bullets and structureRelease separates summary and sections', () => {
  const impLines = Array.from({ length: 13 }, (_, i) => (i === 0 ? `Improvements(13)Imp item 1.` : `Imp item ${i + 1}.`));
  const fixLines = Array.from({ length: 26 }, (_, i) => (i === 0 ? `Fixes(26)Fix item 1.` : `Fix item ${i + 1}.`));
  const sample = [
    'Antigravity App',
    'v2.36.0',
    'Latest',
    'November 27, 2026',
    'Floating composer in maximized panels',
    'This release adds a floating composer. It includes 13 improvements and 26 fixes.',
    ...impLines,
    ...fixLines,
  ].join('\n');

  const releases = parseLatestReleases(sample, 5);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].bullets.length, 40);

  const structured = structureRelease(releases[0], { useTranslated: false });
  assert.equal(structured.summary, 'This release adds a floating composer. It includes 13 improvements and 26 fixes.');
  assert.equal(structured.sections.length, 2);
  assert.equal(structured.sections[0].key, 'improvements');
  assert.equal(structured.sections[0].items.length, 13);
  assert.equal(structured.sections[1].key, 'fixes');
  assert.equal(structured.sections[1].items.length, 26);
  assert.deepEqual(structured.counts, { improvements: 13, fixes: 26 });
  assert.equal(formatCountsBadge(structured.counts), '13 改进 / 26 修复');
});

test('Antigravity translation pre/post-processing fixes composer, agent, pill, shortcut, and turn mistranslations', () => {
  const pre = preprocessTranslationText(
    'Added a floating composer pill for the agent while a turn is running with a shortcut.'
  );
  assert.match(pre, /floating input pill/i);
  assert.match(pre, /the AI agent/i);
  assert.match(pre, /conversation turn/i);
  assert.match(pre, /keyboard shortcut/i);

  const cleaned = postprocessTranslationText(
    '在最大化面板添加浮动作曲家药丸，方便在线客服在回合中触发捷径。',
    'Added floating composer pill for agent turn shortcut.',
    'zh-CN'
  );
  assert.equal(cleaned, '在最大化面板添加浮动输入胶囊，方便代理在对话轮次中触发快捷键。');
  assert.doesNotMatch(cleaned, /作曲家|在线客服|药丸|捷径|回合/);
});

test('formatChangelogReport outputs overview Markdown table and structured sections and detailCount skips old bullet translations', async () => {
  const state = {};
  let calls = 0;
  const mockTranslate = async (line) => {
    calls += 1;
    return { text: `ZH:${line}`, failed: false };
  };

  const raw = [
    {
      version: 'v2.36.0',
      date: 'November 27, 2026',
      headline: 'Latest headline',
      bullets: ['Release summary.', '【改进 (2)】Imp 1.', 'Imp 2.', '【修复 (1)】Fix 1.'],
    },
    {
      version: 'v2.35.2',
      date: 'November 25, 2026',
      headline: 'Older headline',
      bullets: ['Old summary.', '【修复 (1)】Old fix 1.', 'Old fix 2.'],
    },
  ];

  const translated = await translateReleasesWithCache(raw, 'zh-CN', state, {
    translateLineFn: mockTranslate,
    detailCount: 1,
  });
  // Latest: 1 headline + 4 bullets = 5 calls; Older: 1 headline only = 1 call -> 6 total
  assert.equal(calls, 6);
  assert.equal(translated[1].headlineZh, 'ZH:Older headline');

  const report = formatChangelogReport({
    releases: translated,
    prevVersion: 'v2.35.2',
    isNew: true,
    showAll: false,
    rawOnly: false,
  });
  assert.match(report, /^🆕 发现 Antigravity 新版本 v2\.36\.0（上次 v2\.35\.2） · 2026-11-27 · 2 改进 \/ 1 修复/);
  assert.match(report, /\| 版本 \| 发布日期 \| 改动规模 \| 核心主题 \|/);
  assert.match(report, /\| `v2\.36\.0` \*\*最新\*\* \| 2026-11-27 \| 2 改进 \/ 1 修复 \| ZH:Latest headline \|/);
  assert.match(report, /\| `v2\.35\.2` \| 2026-11-25 \| 2 修复 \| ZH:Older headline \|/);
  assert.match(report, /#### 改进（2 项）/);
  assert.match(report, /#### 修复（1 项）/);
  assert.doesNotMatch(report, /\*\*`[^`]+`\*\*/);

  assert.deepEqual(parseCliArgs(['--all', '--limit', '10', '--raw']), {
    push: false,
    showAll: true,
    asJson: false,
    rawOnly: true,
    limit: 10,
  });
});

test('translateLinesBatched batches multiple bullets into 1 Google POST request, ignores blank lines, and circuit-breaks immediately on 429', async () => {
  const calls = [];
  const mockBatchFetch = async (url, opts) => {
    assert.ok(url.includes('translate.googleapis.com'));
    assert.equal(url.includes('&q='), false, 'Google translate must send q in POST body rather than URL query');
    assert.equal(opts?.method, 'POST');
    assert.equal(opts?.credentials, 'omit');
    assert.ok(typeof opts?.body === 'string' && opts.body.startsWith('q='));
    calls.push({ url, body: new URLSearchParams(opts.body).get('q') });
    return {
      ok: true,
      status: 200,
      async json() {
        return [[['浮动输入框标题\n\n', 'x'], ['添加浮动输入胶囊\n', 'y'], ['修复快捷键问题\n', 'z']]];
      },
    };
  };

  const batched = await translateLinesBatched(
    ['Floating composer title', '【改进 (1)】Added floating composer pill', 'Fixed shortcut issue'],
    'zh-CN',
    { fetchFn: mockBatchFetch, providerState: { googleTripped: false, myMemoryTripped: false } }
  );
  assert.equal(calls.length, 1);
  assert.equal(batched[0].text, '浮动输入框标题');
  assert.equal(batched[1].text, '【改进 (1)】添加浮动输入胶囊');
  assert.equal(batched[2].text, '修复快捷键问题');
  assert.equal(batched.every((r) => !r.failed), true);

  // 15 long bullets (~2200 chars) should still fit in a single POST batch under 3500-char limit
  let bigBatchCalls = 0;
  const fifteenLines = Array.from({ length: 15 }, (_, i) => `Fixed issue #${i + 1}: ` + 'detail '.repeat(18));
  const bigRes = await translateLinesBatched(fifteenLines, 'zh-CN', {
    fetchFn: async (url, opts) => {
      assert.equal(opts?.method, 'POST');
      bigBatchCalls += 1;
      const q = new URLSearchParams(opts.body).get('q') || '';
      const count = q.split('\n').filter(Boolean).length;
      return {
        ok: true,
        status: 200,
        async json() {
          return [[[Array.from({ length: count }, (_, i) => `已修复第 ${i + 1} 项`).join('\n'), q]]];
        },
      };
    },
    providerState: { googleTripped: false, myMemoryTripped: false },
  });
  assert.equal(bigBatchCalls, 1);
  assert.equal(bigRes.length, 15);
  assert.equal(bigRes.every((r) => !r.failed && r.text.startsWith('已修复第 ')), true);

  // When both Google and MyMemory return 429, circuit breaker trips after 1 call each (not N calls)
  let g429 = 0;
  let m429 = 0;
  const providerState = { googleTripped: false, myMemoryTripped: false };
  const mock429Fetch = async (url) => {
    if (url.includes('translate.googleapis.com')) {
      g429 += 1;
      return { ok: false, status: 429 };
    }
    m429 += 1;
    return {
      ok: true,
      status: 200,
      async json() {
        return { responseStatus: 429, responseData: { translatedText: 'MYMEMORY WARNING' } };
      },
    };
  };

  const failed = await translateLinesBatched(
    ['Line one.', 'Line two.', 'Line three.', 'Line four.'],
    'zh-CN',
    { fetchFn: mock429Fetch, providerState }
  );
  assert.equal(g429, 1);
  assert.equal(m429, 1);
  assert.equal(providerState.googleTripped, true);
  assert.equal(providerState.myMemoryTripped, true);
  assert.equal(failed.every((r) => r.failed), true);
});

test('overview titles share the detail POST and keep their position, glossary and Markdown formatting', async () => {
  const releases = [
    { version: 'v3', date: 'October 3, 2026', headline: 'Current release', bullets: ['【改进 (1)】Added a shortcut.'] },
    { version: 'v2', date: 'October 2, 2026', headline: 'Floating composer pill', bullets: ['【修复 (1)】Older fix.'] },
    { version: 'v1', date: 'October 1, 2026', headline: 'Floating composer pill', bullets: ['Oldest fix.'] },
  ];
  const requests = [];
  const fetchFn = async (url, opts) => {
    requests.push({ host: new URL(url).hostname, method: opts?.method, q: new URLSearchParams(opts?.body).get('q') });
    const block = '最新版本\n新增捷径。\n浮动作曲家药丸 | 第二版\n浮动作曲家药丸 | 第一版';
    return { ok: true, json: async () => [[[block]]] };
  };
  const translated = await translateReleasesWithCache(releases, 'zh-CN', {}, { detailCount: 1, fetchFn });
  assert.deepEqual(requests, [{
    host: 'translate.googleapis.com', method: 'POST',
    q: 'Current release\nAdded a keyboard shortcut.\nfloating input pill\nfloating input pill',
  }]);
  assert.deepEqual(translated.map((r) => r.headlineZh), ['最新版本', '浮动输入胶囊 | 第二版', '浮动输入胶囊 | 第一版']);
  assert.deepEqual(translated.map((r) => r.bulletsZh), [['【改进 (1)】新增快捷键。'], releases[1].bullets, releases[2].bullets]);
  const report = formatChangelogReport({ releases: translated });
  assert.ok(report.includes('| `v2` | 2026-10-02 | 1 修复 | 浮动输入胶囊 \\| 第二版 |'));
  assert.match(report, /#### 改进（1 项）\n- 新增快捷键。/);
  assert.doesNotMatch(report, /### v[12] 更新详情|Older fix\.|Oldest fix\./);
});

test('a failed overview title retries alone without discarding successful full or headline cache entries', async () => {
  const releases = [
    { version: 'v3', headline: 'Latest', bullets: ['Detail.'] },
    { version: 'v2', headline: 'Earlier', bullets: ['Unused.'] },
    { version: 'v1', headline: 'Oldest', bullets: [] },
  ];
  const state = {};
  const requests = [];
  const failLast = async (url, opts) => {
    const u = new URL(url);
    const q = new URLSearchParams(opts?.body || u.search).get('q');
    requests.push(q);
    if (opts?.method === 'POST' || q === 'Oldest') return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ responseStatus: 200, responseData: { translatedText: '译:' + q } }) };
  };
  const first = await translateReleasesWithCache(releases, 'zh-CN', state, { detailCount: 1, fetchFn: failLast });
  assert.deepEqual(requests, ['Latest\nDetail.\nEarlier\nOldest', 'Latest', 'Detail.', 'Earlier', 'Oldest']);
  assert.deepEqual(first.map((r) => r.translationFailed), [false, false, true]);
  assert.equal(first[2].headlineZh, 'Oldest');
  assert.deepEqual(Object.keys(state.translatedCache), [buildTranslationCacheKey(releases[0], 'zh-CN')]);
  assert.deepEqual(Object.values(state.translatedHeadlineCache).map((e) => e.headlineSrc), ['Earlier']);

  const retried = [];
  const recover = async (url, opts) => {
    const q = new URLSearchParams(opts.body).get('q');
    retried.push(q);
    return { ok: true, json: async () => [[['译:' + q]]] };
  };
  // An overview-only bullet edit must not invalidate the separate headline cache.
  releases[1].bullets = ['Edited but not translated.'];
  const recovered = await translateReleasesWithCache(releases, 'zh-CN', state, { detailCount: 1, fetchFn: recover });
  assert.deepEqual(retried, ['Oldest']);
  assert.deepEqual(recovered.map((r) => r.headlineZh), ['译:Latest', '译:Earlier', '译:Oldest']);
  assert.deepEqual(recovered.map((r) => r.translationFailed), [false, false, false]);
  assert.deepEqual(recovered[1].bulletsZh, releases[1].bullets);
  await translateReleasesWithCache(releases, 'zh-CN', state, { detailCount: 1, fetchFn: recover });
  assert.deepEqual(retried, ['Oldest']);
});

test('identical release keys share batched results across the overview boundary', async () => {
  const recent = { version: 'v3', headline: 'Latest release', bullets: ['A recent detail.'] };
  const older = { version: 'v2', headline: 'Earlier release', bullets: ['Unused old detail.'] };
  const requests = [];
  const fetchFn = async (_url, opts) => {
    requests.push(new URLSearchParams(opts?.body).get('q'));
    return { ok: true, json: async () => [[['最新版本\n近期详情。\n以前的版本']]] };
  };
  const state = {};
  const input = [recent, { ...recent }, older, { ...older }];
  const result = await translateReleasesWithCache(input, 'zh-CN', state, { detailCount: 1, fetchFn });
  assert.deepEqual(requests, ['Latest release\nA recent detail.\nEarlier release']);
  assert.deepEqual(result[1], result[0], 'older occurrence reuses the full cached translation');
  assert.deepEqual(result[3], result[2]);
  assert.equal(Object.keys(state.translatedHeadlineCache).length, 1);
  requests.length = 0;
  assert.deepEqual(await translateReleasesWithCache(input, 'zh-CN', state, { detailCount: 1, fetchFn }), result);
  assert.deepEqual(requests, []);
});

test('changelog migration on provider failure reuses only the same release, language and full source digest', async () => {
  const current = { version: 'v2.0.0', headline: 'Bug fixes', bullets: ['Current fix.'] };
  const prior = { ...current, version: 'v1.0.0', bullets: ['Earlier fix.'] };
  const edited = { ...current, bullets: ['Different fix.'] };
  const stateWith = (rel) => ({ translatedCacheVersion: 2, translatedCache: {
    [buildTranslationCacheKey(rel, 'ja')]: {
      contentHash: buildReleaseContentHash(rel), targetLang: 'ja', headlineSrc: rel.headline,
      headlineZh: '不具合修正', bullets: ['キャッシュ済み'],
    },
  } });
  const unavailable = { translateLineFn: async (text) => ({ text, failed: true }) };
  for (const other of [prior, edited, { ...current, version: 'v1.0.0' }]) {
    const [result] = await translateReleasesWithCache([current], 'ja', stateWith(other), unavailable);
    assert.equal(result.translationFailed, true);
    assert.deepEqual(result.bulletsZh, current.bullets);
  }
  const [match] = await translateReleasesWithCache([current], 'ja', stateWith(current), unavailable);
  assert.equal(match.translationFailed, false);
  assert.deepEqual(match.bulletsZh, ['キャッシュ済み']);
});

test('an oversized overview headline survives provider fallback intact and remains retryable', async () => {
  const headline = 'Long release headline '.repeat(24) + 'important ending.';
  const release = { version: 'v1.0.0', headline, bullets: [] };
  const state = {};
  const failGoogle = async (url) => {
    if (new URL(url).hostname === 'translate.googleapis.com') return { ok: false, status: 429 };
    const sent = new URL(url).searchParams.get('q');
    return { ok: true, json: async () => ({ responseStatus: 200, responseData: { translatedText: sent } }) };
  };
  const [failed] = await translateReleasesWithCache([release], 'ja', state, { detailCount: 0, fetchFn: failGoogle });
  assert.equal(failed.headlineZh, headline);
  assert.equal(failed.translationFailed, true);
  assert.deepEqual(state.translatedHeadlineCache, {});
});

test('formatErrorDetail unwraps cause codes and AggregateError sub-errors without losing context', () => {
  const resetCause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  const fetchErr = new TypeError('fetch failed', { cause: resetCause });
  assert.equal(formatErrorDetail(fetchErr), 'fetch failed (read ECONNRESET)');

  const sub1 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:7890'), { code: 'ECONNREFUSED' });
  const sub2 = Object.assign(new Error('connect ECONNREFUSED ::1:7890'), { code: 'ECONNREFUSED' });
  const agg = new AggregateError([sub1, sub2], '');
  const aggFetchErr = new TypeError('fetch failed', { cause: agg });
  assert.match(formatErrorDetail(aggFetchErr), /fetch failed/);
  assert.match(formatErrorDetail(aggFetchErr), /ECONNREFUSED 127\.0\.0\.1:7890/);

  const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  assert.equal(formatErrorDetail(timeoutErr), 'The operation was aborted due to timeout');
});

test('fetchChangelogHtml retries once on transient network error and does not retry on HTTP 404', async () => {
  let transientCalls = 0;
  const html = await fetchChangelogHtml('https://example.test/changelog', {
    retryDelayMs: 0,
    fetchFn: async () => {
      transientCalls += 1;
      if (transientCalls === 1) {
        const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        throw new TypeError('fetch failed', { cause });
      }
      return { ok: true, status: 200, text: async () => '<html>ok</html>' };
    },
  });
  assert.equal(transientCalls, 2);
  assert.equal(html, '<html>ok</html>');

  let notFoundCalls = 0;
  await assert.rejects(
    () =>
      fetchChangelogHtml('https://example.test/missing', {
        retryDelayMs: 0,
        fetchFn: async () => {
          notFoundCalls += 1;
          return { ok: false, status: 404 };
        },
      }),
    /HTTP 404/
  );
  assert.equal(notFoundCalls, 1);
});

test('translateLinesBatched circuit-breaks on repeated ECONNRESET/timeout errors and honors total time budget', async () => {
  let googleCalls = 0;
  let myMemoryCalls = 0;
  const providerState = { googleTripped: false, myMemoryTripped: false, googleNetErrors: 0, myMemoryNetErrors: 0 };
  const netFailFetch = async (url) => {
    if (url.includes('translate.googleapis.com')) {
      googleCalls += 1;
      const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      throw new TypeError('fetch failed', { cause });
    }
    myMemoryCalls += 1;
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  };

  const fortyLines = Array.from({ length: 40 }, (_, i) => `Fixed issue #${i + 1} with proxy timeout.`);
  const res = await translateLinesBatched(fortyLines, 'zh-CN', {
    fetchFn: netFailFetch,
    providerState,
    retryDelayMs: 0,
  });

  // Google fails twice on chunk 1 -> trips immediately (no 40x per-line storm); MyMemory trips after 2 timeouts.
  assert.equal(googleCalls, 2);
  assert.equal(myMemoryCalls, 2);
  assert.equal(providerState.googleTripped, true);
  assert.equal(providerState.myMemoryTripped, true);
  assert.equal(res.every((item) => item.failed), true);

  // Overall translation budget stops further requests immediately once deadline is reached
  let clock = 1000;
  let budgetCalls = 0;
  const budgetedState = {
    googleTripped: false,
    myMemoryTripped: false,
    googleNetErrors: 0,
    myMemoryNetErrors: 0,
    deadlineMs: 1500,
  };
  const slowFetch = async () => {
    budgetCalls += 1;
    clock += 600;
    return {
      ok: true,
      status: 200,
      json: async () => [[['单行错位']]],
    };
  };
  const budgeted = await translateLinesBatched(['First line.', 'Second line.', 'Third line.'], 'zh-CN', {
    fetchFn: slowFetch,
    providerState: budgetedState,
    nowFn: () => clock,
    retryDelayMs: 0,
  });
  assert.equal(budgetCalls, 1);
  assert.equal(budgeted.every((item) => item.failed), true);
});

test('translateLinesBatched and translateLineDetailed clamp AbortSignal timeout and retry sleep to remaining budget', async (t) => {
  const seenTimeouts = [];
  const origTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    seenTimeouts.push(ms);
    return origTimeout(ms);
  });

  // 1. Batch attempt 0 fails transiently with 420ms left, retryDelayMs=350, minUsefulMs=100:
  //    - Attempt 0 timeout must be clamped to 420ms (not 6000ms)
  //    - Retry sleep must be clamped to 420 - 100 = 320ms (or after attempt 0 consumes 120ms -> remaining 300ms -> sleep 200ms)
  //    - Attempt 1 timeout must be clamped to remaining 100ms
  let clock = 10_000;
  const deadlineMs = clock + 420;
  const sleeps = [];
  let batchCalls = 0;
  const providerState = {
    googleTripped: false,
    myMemoryTripped: false,
    googleNetErrors: 0,
    myMemoryNetErrors: 0,
    deadlineMs,
  };

  const res = await translateLinesBatched(['First fix.', 'Second fix.'], 'zh-CN', {
    providerState,
    nowFn: () => clock,
    timeoutMs: 6000,
    retryDelayMs: 350,
    minUsefulMs: 100,
    sleepFn: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    fetchFn: async () => {
      batchCalls += 1;
      if (batchCalls === 1) {
        clock += 120; // remaining becomes 300ms
        const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        throw new TypeError('fetch failed', { cause });
      }
      clock += 60; // finishes within remaining 100ms
      return {
        ok: true,
        status: 200,
        json: async () => [[['第一项修复。\n第二项修复。']]],
      };
    },
  });

  assert.equal(batchCalls, 2);
  assert.deepEqual(seenTimeouts, [420, 100], 'each fetch timeout is clamped to remaining budget');
  assert.deepEqual(sleeps, [200], 'retry delay is clamped to leave minUsefulMs before deadline');
  assert.ok(clock <= deadlineMs, 'total elapsed time stays within deadlineMs');
  assert.deepEqual(res.map((r) => r.text), ['第一项修复。', '第二项修复。']);
  assert.equal(res.every((r) => !r.failed), true);

  // 2. When remaining budget after attempt 0 is <= minUsefulMs, bail immediately without sleeping or retrying
  seenTimeouts.length = 0;
  sleeps.length = 0;
  let tightCalls = 0;
  let tightClock = 20_000;
  const tightState = {
    googleTripped: false,
    myMemoryTripped: false,
    googleNetErrors: 0,
    myMemoryNetErrors: 0,
    deadlineMs: tightClock + 250,
  };
  const tightRes = await translateLinesBatched(['Tight line.'], 'zh-CN', {
    providerState: tightState,
    nowFn: () => tightClock,
    timeoutMs: 6000,
    retryDelayMs: 350,
    minUsefulMs: 100,
    sleepFn: async (ms) => {
      sleeps.push(ms);
      tightClock += ms;
    },
    fetchFn: async () => {
      tightCalls += 1;
      tightClock += 180; // only 70ms left (< minUsefulMs)
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    },
  });
  assert.equal(tightCalls, 1, 'must not issue retry or MyMemory fallback when remainingMs < minUsefulMs');
  assert.deepEqual(seenTimeouts, [250]);
  assert.deepEqual(sleeps, [], 'must not sleep when remaining budget cannot cover minUsefulMs');
  assert.equal(tightRes[0].failed, true);

  // 3. translateLineDetailed clamps both Google and fallback MyMemory timeouts to remaining budget
  seenTimeouts.length = 0;
  let lineClock = 30_000;
  const lineState = {
    googleTripped: false,
    myMemoryTripped: false,
    googleNetErrors: 0,
    myMemoryNetErrors: 0,
    deadlineMs: lineClock + 500,
  };
  const lineRes = await translateLineDetailed('Fixed crash.', 'zh-CN', {
    providerState: lineState,
    nowFn: () => lineClock,
    timeoutMs: 6000,
    minUsefulMs: 100,
    fetchFn: async (url) => {
      if (url.includes('translate.googleapis.com')) {
        lineClock += 320; // leaves 180ms for MyMemory
        return { ok: false, status: 503 };
      }
      lineClock += 50;
      return {
        ok: true,
        status: 200,
        json: async () => ({ responseStatus: 200, responseData: { translatedText: '修复崩溃。' } }),
      };
    },
  });
  assert.deepEqual(seenTimeouts, [500, 180]);
  assert.equal(lineRes.failed, false);
  assert.equal(lineRes.text, '修复崩溃。');
});

test('fetch-agy-changelog targets changelog.md, parses Markdown releases completely, and expands only latest release on --all', async () => {
  assert.equal(CHANGELOG_URL, 'https://antigravity.google/docs/changelog.md');
  assert.equal(isHtmlDocument('<!doctype html><html><body>hi</body></html>'), true);
  assert.equal(isHtmlDocument('# Changelog\n\n## Antigravity App\n\nMentions <details> tag.\n'), false);

  const mdSample = [
    '# Changelog',
    '',
    '## Antigravity App',
    '',
    '### [v2.42.0](/releases?tab=hub&version=2.42.0 "View release 2.42.0")',
    '',
    'Latest',
    '',
    'December 17, 2026',
    '',
    '### Sectioned settings and pinch zoom',
    '',
    'This release reorganizes settings and includes 2 improvements and 2 fixes.',
    '',
    '**Improvements:**',
    '',
    '*   Settings are now organized into Preferences, Agent, and System.',
    '*   Added trackpad pinch zoom on images.',
    '',
    '**Fixes:**',
    '',
    '*   Fixed single tilde rendering.',
    '*   Fixed Windows plugin folder locks.',
    '',
    '---',
    '',
    '### [v2.41.2](/releases?tab=hub&version=2.41.2 "View release 2.41.2")',
    '',
    'December 15, 2026',
    '',
    '### Fixes unexpected sign-outs',
    '',
    '**Fixes:**',
    '',
    '*   Fixed session sign-out bug.',
    '',
    '## Antigravity CLI',
    '',
    '### [v0.9.0](/releases?tab=cli&version=0.9.0)',
  ].join('\n');

  const releases = parseLatestReleases(mdSample, 5);
  assert.equal(releases.length, 2);
  assert.equal(releases[0].version, 'v2.42.0');
  assert.equal(releases[0].date, 'December 17, 2026');
  assert.equal(releases[0].headline, 'Sectioned settings and pinch zoom');

  const s0 = structureRelease(releases[0], { useTranslated: false });
  assert.equal(s0.summary, 'This release reorganizes settings and includes 2 improvements and 2 fixes.');
  assert.deepEqual(s0.counts, { improvements: 2, fixes: 2 });
  assert.equal(s0.sections.length, 2);
  assert.equal(s0.sections[0].items.length, 2);
  assert.equal(s0.sections[1].items.length, 2);

  // Batch translation should skip standalone category markers ('Improvements', 'Fixes')
  const sentQueries = [];
  const batched = await translateLinesBatched(releases[0].bullets, 'zh-CN', {
    fetchFn: async (_url, opts) => {
      const q = new URLSearchParams(opts.body).get('q');
      sentQueries.push(q);
      const out = q.split('\n').map((l) => `译:${l}`).join('\n');
      return { ok: true, status: 200, json: async () => [[[out]]] };
    },
    providerState: { googleTripped: false, myMemoryTripped: false },
  });
  assert.equal(sentQueries.length, 1);
  assert.doesNotMatch(sentQueries[0], /^(?:Improvements|Fixes)$/m);
  assert.equal(batched[1].text, 'Improvements');

  // --all expands only the latest 1 release (never older releases) and never prints misleading --all hint
  const reportAll = formatChangelogReport({ releases, showAll: true, rawOnly: true });
  assert.match(reportAll, /### v2\.42\.0 更新详情/);
  assert.doesNotMatch(reportAll, /### v2\.41\.2 更新详情/);
  assert.match(reportAll, /Fixed Windows plugin folder locks\./);
  assert.doesNotMatch(reportAll, /可加 `--all` 参数查看完整内容/);
});

test('parseLatestReleases preserves >120 items per release, ends releases at ---, merges indented continuations, and handles CRLF and **Fixes**:', () => {
  // 1. >120 items across sections must not drop Fixes or hide content hash changes
  const imp120 = Array.from({ length: 120 }, (_, i) => `*   Improvement #${i + 1}.`);
  const makeBigMd = (fixText) => [
    '## Antigravity App',
    '',
    '### [v2.50.0](/releases?tab=hub&version=2.50.0)',
    'December 20, 2026',
    '### Big Release',
    'Summary paragraph.',
    '**Improvements:**',
    ...imp120,
    '**Fixes**:',
    `*   ${fixText}`,
  ].join('\n');

  const bigA = parseLatestReleases(makeBigMd('Critical fix A.'), 2);
  const bigB = parseLatestReleases(makeBigMd('Critical fix B.'), 2);
  const sBigA = structureRelease(bigA[0], { useTranslated: false });
  assert.deepEqual(sBigA.counts, { improvements: 120, fixes: 1 });
  assert.equal(sBigA.sections[1].items[0], 'Critical fix A.');
  assert.notEqual(buildReleaseContentHash(bigA[0]), buildReleaseContentHash(bigB[0]));

  // 2. Horizontal rule --- separates standalone non-version announcements; indented continuations & sub-bullets merge
  const noisyMd = [
    '# Antigravity App',
    '',
    '### v2.42.0',
    'December 17, 2026',
    '### Title',
    '',
    '**Improvements**:',
    '- first line',
    '  continuation text',
    '  - nested detail',
    '',
    '---',
    '',
    'Model launch · December 18, 2026',
    '### Unrelated announcement',
    'Announcement body must not leak into v2.42.0.',
    '',
    '### v2.41.2',
    'December 15, 2026',
    '### Sign-out fix',
    '**Fixes:**',
    '*   Fixed sign-out.',
  ].join('\n');

  const parsedNoisy = parseLatestReleases(noisyMd, 5);
  assert.equal(parsedNoisy.length, 2);
  const sNoisy0 = structureRelease(parsedNoisy[0], { useTranslated: false });
  assert.deepEqual(sNoisy0.counts, { improvements: 1 });
  assert.equal(sNoisy0.sections[0].items[0], 'first line continuation text · nested detail');
  assert.equal(parsedNoisy[1].version, 'v2.41.2');

  // 3. CRLF plain-text format still parses cleanly
  const crlfPlain = 'Antigravity App\r\nv2.42.0\r\nDecember 17, 2026\r\nHeadline\r\nFixes(1)One fix.\r\n';
  const parsedCrlf = parseLatestReleases(crlfPlain, 2);
  assert.equal(parsedCrlf.length, 1);
  assert.equal(parsedCrlf[0].version, 'v2.42.0');

  // 4. Uniformly indented sibling lists stay distinct items while deeper sub-bullets merge into parent (P2-R2)
  const indentedListMd = [
    '## Antigravity App',
    '### v2.42.0',
    'December 17, 2026',
    '### Title',
    '**Improvements:**',
    '  - one',
    '  - two',
    '    - nested',
    '  - three',
  ].join('\n');
  const parsedIndented = parseLatestReleases(indentedListMd, 2);
  const sIndented = structureRelease(parsedIndented[0], { useTranslated: false });
  assert.deepEqual(sIndented.counts, { improvements: 3 });
  assert.deepEqual(sIndented.sections[0].items, ['one', 'two · nested', 'three']);
});
