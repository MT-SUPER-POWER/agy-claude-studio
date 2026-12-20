// npm prepares the offline renderer asset for Git installs as well as packaged releases.
// Read the published data only. The external canvas player is not part of Studio.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

if (process.env.npm_config_omit?.split(/\s+/).includes('dev')) process.exit(0);

const { version, animations } = createRequire(import.meta.url)('@mt-super-power/gemini-pixel-cat/atlas.json');
const source = `// Generated from @mt-super-power/gemini-pixel-cat v${encodeURIComponent(version)} · MIT
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsGeminiMascotAssets = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  return ${JSON.stringify(animations, null, 2)};
});
`;
writeFileSync(new URL('../src/gemini-mascot-assets.js', import.meta.url), source);
