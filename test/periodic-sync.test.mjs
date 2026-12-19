import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const periodicCore = require('../src/periodic-core.js');
const periodicSync = require('../src/periodic-sync.js');

test('resolveColorExpr accurately evaluates light-dark, var, and nested color-mix(in srgb)', () => {
  const tokens = periodicSync.parseColorV3Tokens(`
    :root {
      --color-v3-surface: light-dark(#fff, #191919);
      --color-v3-surface-container-high: light-dark(#fcfcfc, #252525);
      --color-v3-accent-7: light-dark(#1f4094, #87a9ff);
      --color-v3-accent-3: light-dark(#d73a49, #d73a49);
      --color-v3-accent-6: light-dark(#e87400, #ffb74d);
    }
  `);

  const hLight = periodicSync.resolveColorExpr(
    'light-dark(color-mix(in srgb,var(--%NS%color-v3-accent-7) 24%,var(--%NS%color-v3-surface)),color-mix(in srgb,var(--%NS%color-v3-accent-7) 24%,var(--%NS%color-v3-surface-container-high)))',
    'light',
    tokens
  );
  const hDark = periodicSync.resolveColorExpr(
    'light-dark(color-mix(in srgb,var(--%NS%color-v3-accent-7) 24%,var(--%NS%color-v3-surface)),color-mix(in srgb,var(--%NS%color-v3-accent-7) 24%,var(--%NS%color-v3-surface-container-high)))',
    'dark',
    tokens
  );

  assert.match(hLight, /^#[0-9a-f]{6}$/);
  assert.match(hDark, /^#[0-9a-f]{6}$/);
  assert.notEqual(hLight, hDark);

  const nestedNeon = periodicSync.resolveColorExpr(
    'color-mix(in srgb,color-mix(in srgb,var(--color-v3-accent-3) 62%,var(--color-v3-accent-6)) 86%,var(--color-v3-surface))',
    'light',
    tokens
  );
  assert.match(nestedNeon, /^#[0-9a-f]{6}$/);
});

test('parsePeriodicChunk extracts launched elements and themes even with renamed Closure identifiers and a new 5th element', () => {
  const fakeChunk = `
    var Xyz=new Map([
      [1,{abc:"hydrogen",def:["models/gemini-4-hydrogen"],fallbackDisplayName:"Gemini 4 Hydrogen"}],
      [2,{abc:"helium",def:["models/gemini-4-helium"],ghi:!0,fallbackDisplayName:"Gemini 4 Helium"}],
      [10,{abc:"neon",def:["models/gemini-4-neon"],fallbackDisplayName:"Gemini 4 Neon"}]
    ]);
    styles:["[_nghost-%COMP%]{--%NS%neon-hero-bg:light-dark(#e2694a,#b7523f)}.tile-theme-helium[_ngcontent-%COMP%]{--%NS%tile-bg:light-dark(color-mix(in srgb,var(--%NS%color-v3-accent-1) 25%,var(--%NS%color-v3-surface)),color-mix(in srgb,var(--%NS%color-v3-accent-1) 22%,var(--%NS%color-v3-surface-container-high)));--%NS%tile-edge-lip:light-dark(#e6c48a,#3d3018);--%NS%tile-symbol-ink:light-dark(#7c4503,#ffe082);--%NS%tile-num-ink:color-mix(in srgb,var(--%NS%tile-symbol-ink) 85%,var(--%NS%tile-bg))}"]
  `;
  const parsed = periodicSync.parsePeriodicChunk(fakeChunk);
  assert.equal(parsed.launched.length, 3);
  const he = parsed.launched.find((x) => x.symbol === 'He');
  assert.ok(he, 'Helium should be extracted');
  assert.equal(he.num, 2);
  assert.equal(he.theme, 'helium');
  assert.equal(he.slug, 'gemini-4-helium');
  assert.equal(he.isHero, true);

  assert.ok(parsed.themes.helium?.light['--tile-bg']);
  assert.ok(parsed.themes.helium?.dark['--tile-bg']);
  assert.ok(parsed.themes.helium?.light['--tile-num-ink']);
});

test('parseDocsModelsAndPricing extracts descriptions, context, pricing, and paid flag', () => {
  const modelsHtml = `
    {% card description="Ultra-light helium model." title="Gemini 4 Helium" variant="model-card" %}
    {% section class="model-specs" %}
    * *Model code* **gemini-4-helium**
    * *Context* **2M tokens**
    * *Max output* **128K / 2M tokens**
    {% /section %}
    {% /card %}
  `;
  const pricingHtml = `
    ## Gemini 4 Helium {% id="gemini-4-helium" %}
    Gemini 4 Helium is not available on the Free tier.
    * Input price * Not available * $0.50
    * Output price * Not available * $2.50
  `;
  const docs = periodicSync.parseDocsModelsAndPricing(modelsHtml, pricingHtml);
  assert.equal(docs['gemini-4-helium'].title, 'Gemini 4 Helium');
  assert.equal(docs['gemini-4-helium'].desc, 'Ultra-light helium model.');
  assert.equal(docs['gemini-4-helium'].context, '2M input · 128K output');
  assert.equal(docs['gemini-4-helium'].pricing, 'All context lengths • Input: $0.50 / Output: $2.50');
  assert.equal(docs['gemini-4-helium'].paid, true);
});

test('buildDynamicThemeCss rejects malicious CSS values and emits clean rules', () => {
  const css = periodicSync.buildDynamicThemeCss({
    helium: {
      light: {
        '--tile-bg': '#fff3cd',
        '--tile-edge-lip': 'url(javascript:alert(1))',
        '--tile-symbol-ink': '#664d03',
      },
      dark: {
        '--tile-bg': 'rgba(80, 60, 20, 0.9)',
      },
    },
    'bad;selector{body': {
      light: { '--tile-bg': '#000000' },
    },
  });
  assert.match(css, /\.ag-cs-ps-drawer\[data-ps-theme="light"\] \.ag-cs-ps-theme-helium/);
  assert.match(css, /--tile-bg: #fff3cd;/);
  assert.doesNotMatch(css, /javascript:/);
  assert.doesNotMatch(css, /bad;selector/);
});

test('periodic-core setDynamicSpecs merges newly synced element into periodic table tiles and restores cleanly', () => {
  try {
    periodicCore.setDynamicSpecs({
      Li: {
        title: 'Gemini Lithium',
        slug: 'gemini-lithium',
        theme: 'lithium',
        isHero: true,
        isNew: true,
        paid: false,
        desc: 'New light element.',
        context: '2M input · 128K output',
        pricing: 'Input: $0.50 / Output: $2.50',
        released: 'Released Jan 2027',
      },
    });
    const grouped = periodicCore.groupModelOptions([], null);
    const liTile = grouped.tiles.find((t) => t.symbol === 'Li');
    assert.ok(liTile);
    assert.equal(liTile.isLaunched, true);
    assert.equal(liTile.theme, 'lithium');
    assert.equal(liTile.isHero, true);
    assert.equal(grouped.releasedCount, 7);

    // Stale pre-Helium periodic-override.json (no He, old Ne hero, Ar without deprecated) still upgrades cleanly
    periodicCore.setDynamicSpecs({
      Ne: {
        title: 'Gemini 4 Neon',
        slug: 'gemini-4-neon',
        theme: 'neon',
        isHero: true,
        isNew: true,
        paid: false,
        desc: 'Legacy Neon hero override.',
        context: '1M input · 64K output',
        pricing: 'All context lengths • Input: $3.00 / Output: $15.00',
        released: 'Released Nov 18, 2026',
      },
      Ar: {
        title: 'Gemini 4 Argon',
        slug: 'gemini-4-argon',
        theme: 'argon',
        isHero: false,
        isNew: false,
        paid: false,
        desc: 'Legacy override without deprecated field.',
        context: '1M input · 32K output',
        pricing: 'All context lengths • Input: $4.00 / Output: $20.00',
        released: 'Released Oct 13, 2026',
      },
    });
    const staleGrouped = periodicCore.groupModelOptions([], null);
    const staleAr = staleGrouped.tiles.find((t) => t.symbol === 'Ar');
    assert.equal(staleAr.isRetired, true);
    assert.equal(staleAr.spec.deprecated, true);
    assert.equal(staleAr.spec.retiredAt, 'Dec 15, 2026');
    const staleNe = staleGrouped.tiles.find((t) => t.symbol === 'Ne');
    assert.equal(staleNe.theme, 'neon-subtle');
    assert.equal(staleNe.isHero, false);
    assert.equal(staleNe.spec.paid, true);
  } finally {
    periodicCore.setDynamicSpecs(null);
  }
  const restored = periodicCore.groupModelOptions([], null);
  assert.equal(restored.releasedCount, 6);
});

test('writePeriodicOverride and readPeriodicOverride round-trip safely in isolated plugin data dir', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cs-periodic-'));
  try {
    const written = periodicSync.writePeriodicOverride(tmpDir, {
      syncedAt: '2026-11-25T00:00:00.000Z',
      specs: {
        He: {
          title: 'Gemini 4 Helium',
          slug: 'gemini-4-helium',
          theme: 'helium',
          isHero: false,
          isNew: true,
          paid: false,
          desc: 'Fast.',
          context: '1M input · 64K output',
          pricing: 'Input: $0.50 / Output: $2.50',
          released: '',
        },
      },
      themes: {
        helium: {
          light: { '--tile-bg': '#fff3cd' },
          dark: { '--tile-bg': '#3d3018' },
        },
      },
    });
    assert.ok(written.css.includes('.ag-cs-ps-theme-helium'));
    const readBack = periodicSync.readPeriodicOverride(tmpDir);
    assert.equal(readBack.specs.He.title, 'Gemini 4 Helium');
    assert.equal(readBack.themes.helium.dark['--tile-bg'], '#3d3018');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parsePeriodicChunk extracts standalone Map.set Helium with rose hero theme and externalUrl-only Titanium cleanly', () => {
  const fakeChunk = `
    ASc=new Map([
      [1,{C8:"hydrogen",h1a:["models/gemini-4-hydrogen"],fallbackDisplayName:"Gemini 4 Hydrogen"}],
      [22,{C8:"titanium",fallbackDisplayName:"Gemini Titanium",Ywa:"Only available for cyber defenders",externalUrl:"https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-titanium-frontier-cyber-defense/"}]
    ]);
    var eTc={Hr:2,C8:"rose",h1a:["models/gemini-helium"],Dpa:!0,vwd:!0,fallbackDisplayName:"Gemini Helium",ywa:"Pierre Janssen & Norman Lockyer",zwa:"1868"};_.vSc.set(eTc.Hr,eTc);
    styles:["[_nghost-%COMP%]{--%NS%rose-hero-bg:light-dark(color-mix(in srgb,color-mix(in srgb,var(--%NS%color-v3-accent-3) 58%,var(--%NS%color-v3-accent-2)) 90%,var(--%NS%color-v3-text)),color-mix(in srgb,color-mix(in srgb,var(--%NS%color-v3-accent-3) 64%,var(--%NS%color-v3-accent-2)) 78%,var(--%NS%color-v3-surface)))}.tile-theme-rose[_ngcontent-%COMP%]{--%NS%tile-bg:var(--%NS%rose-hero-bg);--%NS%tile-edge-lip:light-dark(color-mix(in srgb,var(--%NS%rose-hero-bg) 76%,var(--%NS%color-v3-text)),color-mix(in srgb,var(--%NS%rose-hero-bg) 62%,var(--%NS%color-v3-surface)));--%NS%tile-num-ink:color-mix(in srgb,var(--%NS%color-v3-text-on-button-reverse) 86%,var(--%NS%rose-hero-bg));--%NS%tile-pip:var(--%NS%color-v3-text-on-button-reverse);--%NS%tile-symbol-ink:var(--%NS%color-v3-text-on-button-reverse)}"]
  `;
  const parsed = periodicSync.parsePeriodicChunk(fakeChunk);
  assert.deepEqual(parsed.launched.map((x) => x.symbol), ['H', 'Ti', 'He']);
  const he = parsed.launched.find((x) => x.symbol === 'He');
  assert.equal(he.slug, 'gemini-helium');
  assert.equal(he.theme, 'rose');
  assert.equal(he.isHero, true);
  assert.equal(he.title, 'Gemini Helium');
  assert.match(parsed.themes.rose?.light['--tile-bg'] || '', /^#[0-9a-f]{6}$/);
  assert.match(parsed.themes.rose?.dark['--tile-bg'] || '', /^#[0-9a-f]{6}$/);
  const ti = parsed.launched.find((x) => x.symbol === 'Ti');
  assert.equal(ti.slug, '');
  assert.equal(ti.theme, 'titanium');
  assert.equal(ti.accessNote, 'Only available for cyber defenders');
  assert.match(ti.externalUrl, /^https:\/\/blog\.google\//);
});

test('parseDocsModelsAndPricing supports modern Markdown model blocks, {#id} pricing anchors, and deprecation markers', () => {
  const modelsHtml = `
Gemini Helium — Best-in-class intelligence with speed and efficiency.

*   *Model code* \`gemini-helium\`
*   *Context* **1M tokens**
*   *Max output* **64K / 1M tokens**

[Try in AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-helium)

> **Caution:**
> \`gemini-4-argon\` is [deprecated](/docs/deprecations#gemini-4-models) and is no longer available.
  `;
  const pricingHtml = `
## Gemini Helium {#gemini-helium}
<table><tr><th>Input price</th><th>Free of charge</th><th>$1.50</th></tr>
<tr><td>Output price (including thinking tokens)</td><td>Free of charge</td><td>$7.50</td></tr></table>
  `;
  const docs = periodicSync.parseDocsModelsAndPricing(modelsHtml, pricingHtml);
  assert.equal(docs['gemini-helium'].title, 'Gemini Helium');
  assert.equal(docs['gemini-helium'].desc, 'Best-in-class intelligence with speed and efficiency.');
  assert.equal(docs['gemini-helium'].context, '1M input · 64K output');
  assert.equal(docs['gemini-helium'].pricing, 'All context lengths • Input: $1.50 / Output: $7.50');
  assert.equal(docs['gemini-helium'].paid, false);
  assert.equal(docs['gemini-4-argon'].deprecated, true);
});
