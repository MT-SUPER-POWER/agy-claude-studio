import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const slow = new Set(['installer.test.mjs', 'macos-installer.test.mjs', 'cdp-watcher.test.mjs', 'upgrade-cleanup.test.mjs']);

function suites(dir) {
  return readdirSync(path.join(root, dir))
    .filter((name) => name.endsWith('.test.mjs') && !(dir === 'test' && slow.has(name)))
    .sort()
    .map((name) => path.join(dir, name));
}

const result = spawnSync(process.execPath, ['--test', ...suites('test/gates'), ...suites('test')], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
