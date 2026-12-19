import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cdp from '../../src/cdp.js';
import {
  STUDIO_SCRIPT_PARTS,
  STUDIO_STYLE_PARTS,
  STUDIO_TEMPLATE_PATH,
} from '../../sidecars/studio/server/html-bundle.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const ALLOWED_ROOT_DIRS = new Set([
  '.github', 'assets', 'docs', 'installer', 'locales', 'plugin', 'scripts', 'sidecars', 'skills', 'src', 'test',
]);
const ALLOWED_ROOT_FILES = new Set([
  '.editorconfig', '.gitattributes', '.gitignore', 'AGENTS.md', 'CHANGELOG.md', 'CONTRIBUTING.md',
  'LICENSE', 'README.md', 'README.zh-CN.md', 'SECURITY.md', 'config.example.json', 'hooks.json',
  'i18n-compat.json', 'install.sh', 'mcp_config.json', 'package.json', 'plugin.json',
]);

function listTrackedGitPaths(repoDir) {
  if (!fs.existsSync(path.join(repoDir, '.git'))) return null;
  const raw = execFileSync('git', ['-C', repoDir, 'ls-files', '--cached', '-z', '--'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return raw.split('\0').filter((entry) => entry.length > 0);
}

function validateTrackedRootEntries(trackedPaths) {
  const unexpected = [];
  const seen = new Set();
  for (const relPath of trackedPaths) {
    const slashIdx = relPath.indexOf('/');
    const top = slashIdx === -1 ? relPath : relPath.slice(0, slashIdx);
    const key = (slashIdx === -1 ? 'file:' : 'dir:') + top;
    if (seen.has(key)) continue;
    seen.add(key);
    const allowed = slashIdx === -1 ? ALLOWED_ROOT_FILES.has(top) : ALLOWED_ROOT_DIRS.has(top);
    if (!allowed) unexpected.push(top);
  }
  return unexpected;
}

function validateTrackedTestEntries(trackedPaths) {
  const violations = [];
  const seen = new Set();
  for (const relPath of trackedPaths) {
    if (!relPath.startsWith('test/')) continue;
    const rest = relPath.slice('test/'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) {
      const subDir = rest.slice(0, slashIdx);
      const key = 'dir:' + subDir;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!['helpers', 'gates'].includes(subDir)) {
        violations.push('Unexpected test directory: ' + subDir);
      }
      continue;
    }
    const key = 'file:' + rest;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!/\.test\.mjs$/.test(rest)) {
      violations.push('Non-test file at top-level test/: ' + rest);
    } else if (/^(?:v|issue)\d+-/i.test(rest)) {
      violations.push('Version/issue-named test file: ' + rest);
    }
  }
  return violations;
}

test('tracked repository root contains only allowed project files and directories', (t) => {
  const tracked = listTrackedGitPaths(root);
  if (tracked === null) {
    t.skip('No .git metadata in repository root (source archive mode)');
    return;
  }
  const unexpected = validateTrackedRootEntries(tracked);
  assert.deepEqual(unexpected, [], 'Unexpected tracked repository root entries: ' + unexpected.join(', '));

  // Verify index-only semantics: untracked local outputs never fail, while staged unexpected items do.
  assert.deepEqual(validateTrackedRootEntries(['package.json', 'src/cdp.js']), []);
  assert.deepEqual(validateTrackedRootEntries(['coverage/index.html', 'package-lock.json', 'my scratch file.txt']), [
    'coverage',
    'package-lock.json',
    'my scratch file.txt',
  ]);
  const noGitDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hygiene-nogit-')));
  try {
    assert.equal(listTrackedGitPaths(noGitDir), null);
  } finally {
    fs.rmSync(noGitDir, { recursive: true, force: true });
  }
});

test('tracked top-level tests use domain names and keep support files in helpers or gates', (t) => {
  const tracked = listTrackedGitPaths(root);
  if (tracked === null) {
    t.skip('No .git metadata in repository root (source archive mode)');
    return;
  }
  const violations = validateTrackedTestEntries(tracked);
  assert.deepEqual(violations, [], violations.join('; '));

  assert.equal(validateTrackedTestEntries(['test/helpers/mock-dom.mjs', 'test/gates/repo-hygiene.test.mjs', 'test/dock.test.mjs']).length, 0);
  assert.equal(validateTrackedTestEntries(['test/v239-hotfix.test.mjs']).length, 1);
  assert.equal(validateTrackedTestEntries(['test/issue99-bug.test.mjs']).length, 1);
  assert.equal(validateTrackedTestEntries(['test/Thumbs.db']).length, 1);
});

test('package, plugin and runtime agree on the release version', () => {
  const version = JSON.parse(read('package.json')).version;
  assert.ok(typeof version === 'string' && version.length > 0);
  assert.equal(JSON.parse(read('plugin.json')).version, version, 'plugin.json');
  assert.equal(cdp.PLUGIN_VERSION, version, 'src/cdp.js');

  // The offline shell can use a neutral fallback, but must never need a release bump.
  // Match whole version strings, not IP addresses or historical migration messages.
  for (const file of [
    'installer/windows/common/CdpClient.cs',
    'installer/windows/setup/Program.cs',
    'installer/macos/common/CdpClient.swift',
    'installer/macos/setup/InstallerCore.swift',
    'installer/macos/setup/InstallerUI.swift',
    'installer/macos/setup/main.swift',
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /\bv?2\.4\.\d+\b/, file + ' contains a frozen release number');
    assert.doesNotMatch(src, /"v?(?!0\.0\.0")\d+\.\d+\.\d+(?:[-+][\w.+-]+)?"/,
      file + ' must read its release version from the payload');
  }
});

test('relative README links and images resolve inside the repository', () => {
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const markdown = read(file).replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, '');
    const destinations = [
      ...markdown.matchAll(/\]\(\s*(?:<([^>\n]+)>|((?:[^\s()\\]|\\.|(?:\([^\s()]*\)))+))/g),
      ...markdown.matchAll(/^\s{0,3}\[[^\]]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm),
      ...markdown.matchAll(/<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi),
    ];
    for (const [, quoted, plain] of destinations) {
      const target = quoted ?? plain;
      if (/^(?:[a-z][\w+.-]*:|\/\/|#|\?)/i.test(target)) continue;
      const pathname = decodeURIComponent(target.split(/[?#]/, 1)[0]).replace(/\\([()])/g, '$1');
      const absolute = path.resolve(root, pathname);
      const relative = path.relative(root, absolute);
      assert.ok(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), file + ' links outside repository: ' + target);
      assert.ok(fs.existsSync(absolute), file + ' has a broken link: ' + target);
    }
  }
});

test('zero-build bundle manifests contain distinct files and CSS avoids broad selectors', () => {
  const seen = new Set();
  for (const [base, parts] of [
    ['src', cdp.RUNTIME_PARTS], ['src', cdp.STYLE_PARTS],
    ['sidecars/studio', [STUDIO_TEMPLATE_PATH]],
    ['sidecars/studio', STUDIO_SCRIPT_PARTS], ['sidecars/studio', STUDIO_STYLE_PARTS],
  ]) {
    assert.ok(parts.length > 0);
    for (const part of parts) {
      const file = path.join(root, base, part);
      assert.ok(fs.statSync(file).isFile(), file);
      assert.ok(!seen.has(file), 'Duplicate bundle entry: ' + file);
      seen.add(file);
    }
  }
  const css = cdp.readCss().replace(/\/\*[\s\S]*?\*\//g, '');
  // A scoped .card:not(:has(...)) is valid. A bare type, universal or implicit
  // universal selector starts a fresh match across the entire document.
  const broadHas = /(?:^|[\s{},>+~])(?:\*|[a-z][\w-]*|:root)?:has\(/im;
  assert.equal(css.match(broadHas)?.[0], undefined, 'Document-wide :has() selector');
  assert.doesNotMatch(css, /:has\(\s*\[\s*role\s*[*^$~|]?=/i);
  assert.doesNotMatch(css, /(?:^|[\s{},>+~])\*\s*(?:,[^{]*)?\{[^{}]*\bscrollbar-width\s*:/im);
});

test('renderer styles leave assistant Markdown lists and prose in host flow', () => {
  // Check flat declaration blocks in each shipped module (including nested @media).
  // These are source guardrails, not a substitute for measuring a live host list.
  const prose = /\[data-testid\s*=\s*["'](?:planner-response-text|agent-response)["']\]|\.(?:prose|markdown-body|select-text)(?![\w-])/i;
  const list = /(?:^|[\s>+~(,])(?:ol|ul|li)(?![\w-])|::marker\b/i;
  const changesFlow = /(?:^|;)\s*(?:content-visibility|contain(?:-intrinsic-size)?|will-change|transform|translate|rotate|scale|(?:-webkit-)?backdrop-filter|position|display|line-height|counter-(?:reset|set|increment)|list-style(?:-\w+)?)\s*:/i;
  function violations(css) {
    const found = [];
    for (const [, selectors, declarations] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!changesFlow.test(declarations)) continue;
      for (const selector of selectors.split(',')) {
        // Script-output lists are rendered by Studio, not host Markdown.
        if (selector.includes('.ag-cs-script-md-list')) continue;
        if (prose.test(selector) || list.test(selector)) found.push(selector.trim());
      }
    }
    return found;
  }

  for (const part of cdp.STYLE_PARTS) {
    assert.deepEqual(violations(read('src/' + part)), [], part);
  }
  assert.equal(violations('@media (min-width:1px) { [data-testid="agent-response"] .select-text {contain: paint} }').length, 1);
  assert.equal(violations('.ag-cs-script-md-list li, li > p {display: inline}').length, 1);
  assert.equal(violations('ol::marker {color: red}').length, 0);
});

test('docs/ARCHITECTURE.md maps all modular files and contains no stale repository paths', () => {
  const archPath = path.join(root, 'docs', 'ARCHITECTURE.md');
  assert.ok(fs.existsSync(archPath), 'docs/ARCHITECTURE.md must exist');
  const doc = read('docs/ARCHITECTURE.md');

  const listDirRel = (relDir, ext) =>
    fs
      .readdirSync(path.join(root, relDir), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
      .map((entry) => `${relDir}/${entry.name}`);

  const requiredPaths = [
    'src/cdp.js',
    'src/ui-runtime.js',
    'src/style.css',
    ...listDirRel('src', '-core.js'),
    ...listDirRel('src/runtime', '.js'),
    ...listDirRel('src/styles', '.css'),
    'sidecars/studio/main.mjs',
    'sidecars/studio/index.html',
    'sidecars/studio/ui/index.template.html',
    ...listDirRel('sidecars/studio/server', '.mjs'),
    ...listDirRel('sidecars/studio/ui/styles', '.css'),
    ...listDirRel('sidecars/studio/ui/scripts', '.js'),
    ...listDirRel('test/helpers', '.mjs'),
    ...listDirRel('test/gates', '.test.mjs'),
  ];

  const missing = requiredPaths.filter((relPath) => !doc.includes('`' + relPath + '`'));
  assert.deepEqual(missing, [], 'Modules missing from docs/ARCHITECTURE.md: ' + missing.join(', '));

  const codePathRe = /`((?:src|sidecars|plugin|scripts|installer|skills|locales|test|docs)\/[A-Za-z0-9._/-]+)`/g;
  const stale = [];
  for (const [, rawTarget] of doc.matchAll(codePathRe)) {
    const clean = rawTarget.replace(/\/$/, '');
    if (clean.includes('*')) continue;
    const abs = path.resolve(root, clean);
    const rel = path.relative(root, abs);
    assert.ok(rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel), 'Path escapes repo: ' + rawTarget);
    if (!fs.existsSync(abs)) stale.push(rawTarget);
  }
  assert.deepEqual(stale, [], 'Stale paths in docs/ARCHITECTURE.md: ' + stale.join(', '));

  const agentsDoc = read('AGENTS.md');
  assert.ok(agentsDoc.includes('docs/ARCHITECTURE.md'), 'AGENTS.md must reference docs/ARCHITECTURE.md');
});
