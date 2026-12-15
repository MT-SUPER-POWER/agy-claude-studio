import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cdp from '../src/cdp.js';

test('configuration reference lists every user preference once', () => {
  const reference = readFileSync(new URL('../docs/configuration.md', import.meta.url), 'utf8');
  const section = reference.split(/^## /m).find(block => block.startsWith('全部配置键 / All Configuration Keys'));
  assert.ok(section, 'the main config reference has its own section');
  const documented = Array.from(section.matchAll(/^\| `([A-Za-z][A-Za-z0-9]*)` \|/gm), m => m[1]);
  const preferences = Object.keys(cdp.DEFAULT_CONFIG).filter(k => k !== 'configSchemaVersion');
  assert.deepEqual(documented.sort(), preferences.sort());
});
