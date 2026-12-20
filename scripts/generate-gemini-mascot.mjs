// Run with node scripts/generate-gemini-mascot.mjs after editing the pixel art.
// Share Clawd's timing and baseline, with room above the face for ears.
import fs from 'node:fs';
import { encodePngRgba } from './build-common.mjs';
import { createRequire } from 'node:module';

const { CRAB_SHEETS, CRAB_GUTTER } = createRequire(import.meta.url)('../src/crab-assets.js');
const FUR = 0x947fd5ff, SHADOW = 0x7660b6ff, EYE = 0x21162fff, PINK = 0xf0a2c4ff;
const SHADE = 0x846bc6ff, TAIL = 0xaa94e0ff, TIP = 0xcab7f3ff;
const INK = 0xffffffff; // separate mask for theme-colored props

function drawFrame(key, f, width, height, rect) {
  const phase = (values, hold = 1) => values[Math.floor(f / hold) % values.length];
  const stamp = (x, y, rows, color = INK) => rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === '#') rect(x + i, y + j, 1, 1, color);
  });
  const star = (x, y) => stamp(x, y, ['.#.', '###', '.#.']);
  const blink = f % 24 === 16 || f % 24 === 17;
  const wag = phase([0, 1, 2, 2, 1, 0, 0, -1, -2, -2, -1, 0], 2);

  // Attach ears, tail and paws to the belly. y is the first row below the body.
  function cat({ x = 25 - CRAB_SHEETS[key].box[0], y = height - 4, w = 18, h = 12,
    look = 0, eyes = blink ? 'closed' : 'open', ears = [3, 3], tail = wag,
    feet = [4, 4, 4, 4], bent = false, blush = false } = {}) {
    const top = y - h, back = x + w;
    rect(x, top, w, h, FUR);
    rect(x, y - 1, w, 1, SHADE);
    for (const side of [0, 1]) {
      rect(x + side * (w - 4), top - 1, 4, 1, FUR);
      rect(x + side * (w - 2), top - ears[side], 2, ears[side], FUR);
      if (bent) {
        const tip = x + side * (w + 1) - 2;
        rect(tip, top - ears[side], 3, 1, FUR);
        rect(tip + 2 * side, top - ears[side] + 1, 1, 1, SHADE);
      }
    }
    [1, 4, w - 6, w - 3].forEach((dx, i) => {
      if (!feet[i]) return;
      const color = i === 1 || i === 2 ? SHADE : FUR;
      rect(x + dx, y, 2, feet[i] - (bent ? 1 : 0), color);
      if (bent) rect(x + dx + 1, y + feet[i] - 2, 2, 2, color);
      rect(x + dx, y, 2, 1, SHADOW);
    });
    // Keep the root low and in shadow. Only the bend and pale tip sway.
    rect(back, y - 3, 2, 2, SHADOW);
    if (tail === 'curled') {
      rect(back + 1, y - 2, 2, 3, TAIL);
      const flick = phase([0, 0, -1, 0, 1, 1, 0, 0], 4);
      rect(back - 8 + flick, y, 10 - flick, 2, TAIL);
      rect(back - 9 + flick, y - 1 + (flick === 1 ? 1 : 0), 3, 2, TIP);
    } else {
      const bend = back + 3;
      const lean = Math.sign(tail);
      const tipY = y - 9 + (Math.abs(tail) === 2 ? 1 : 0);
      rect(bend - 1, y - 4, 2, 2, TAIL);
      rect(bend, y - 6, 2, 3, TAIL);
      rect(bend + lean, tipY + 1, 2, y - 5 - tipY, TAIL);
      rect(bend + tail, tipY, 2, 2, TIP);
    }
    for (const dx of [3, w - 5]) {
      const ex = x + dx + look, ey = top + Math.floor((h - 3) / 2);
      if (eyes === 'closed') rect(ex - 1, ey + 2, 3, 1, EYE);
      else if (eyes === 'smile') stamp(ex - 1, ey, ['.##.', '#..#'], EYE);
      else if (eyes === 'error') stamp(ex - 1, ey, ['#.#', '.#.', '#.#'], EYE);
      else rect(ex, ey, 2, 3, EYE);
      if (blush) rect(ex - 1, ey + 3, 3, 1, PINK);
    }
  }

  function laptop(open) {
    // Two keystrokes per six frames. The hinge dips on contact, then springs back.
    const x = 25 - CRAB_SHEETS[key].box[0], y = height - 3;
    const press = f % 3 !== 0;
    const hinge = height - (press ? 1 : 2);
    const left = x - 6;
    const ear = press ? 2 : 3;
    cat({ x, y, w: 16, h: 11, ears: [ear, ear], bent: true, feet: [3, 3, 3, 3],
      look: -2, tail: key === 'typing' ? phase([0, 1, 1, 0, -1, -1]) : wag });
    rect(left, hinge, 6, 1, INK);
    for (let i = 1; i <= open; i++) {
      rect(left - Math.min(i, open - 1), hinge - i, i === open ? 1 : 2, 1, INK);
    }
    const front = phase([2, 0, 4]);
    rect(x - 3, y - 4 + (4 - front), 4, 2, SHADOW);
    rect(x - 2, y - 4 + front, 5, 2, FUR);
  }

  switch (key) {
    case 'idle':
      cat({ ears: f === 7 || f === 8 ? [3, 2] : [3, 3], h: f >= 15 && f < 20 ? 11 : 12 });
      break;
    case 'idle-look':
      cat({ look: f < 4 || f > 26 ? 0 : f < 13 ? -2 : f < 17 ? 0 : 2,
        ears: f > 4 && f < 9 ? [2, 3] : f > 18 && f < 23 ? [3, 2] : [3, 3] });
      break;
    case 'idle-wave': {
      const lift = phase([0, 3, 7, 10, 9, 7, 9, 10, 9, 7, 3, 0]);
      cat({ x: lift ? 4 : 1, w: lift ? 16 : 18, eyes: lift > 5 ? 'smile' : 'open', tail: 1 });
      if (lift) {
        rect(0, height - 6 - lift, 2, lift + 2, FUR);
        rect(2, height - 6, 2, 2, FUR);
      }
      if (lift > 8) star(0, 0);
      break;
    }
    case 'idle-laptop':
      if (f < 5 || f > 37) cat({ look: f === 0 || f === 42 ? 0 : -2 });
      else laptop(Math.min(5, f - 5, 37 - f));
      break;
    case 'typing':
      laptop(5);
      break;
    case 'thinking': {
      const beat = f % 16;
      cat({ look: -1, h: beat < 4 ? 11 : 12, ears: beat < 4 ? [2, 3] : [3, 3] });
      rect(4, height - 6, 4, 2, SHADOW);
      rect(3, height - 8, 3, 3, FUR);
      const y = phase([3, 2, 1, 2], 4);
      rect(4, y, 13, 1, INK);
      rect(4, y + 8, 13, 1, INK);
      for (const x of [2, 18]) {
        rect(x, y + 2, 1, 5, INK);
        for (const dy of [1, 7]) rect(x === 2 ? 3 : 17, y + dy, 1, 1, INK);
      }
      rect(12, y + 10, 2, 2, INK);
      rect(14, y + 13, 1, 1, INK);
      for (let i = 0; i < 3; i++) {
        if (beat >= i * 4) rect(5 + i * 4, y + (beat === i * 4 ? 2 : 3), 2, 2, INK);
      }
      break;
    }
    case 'happy': {
      const hop = phase([0, 1, 4, 7, 8, 7, 4, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
      cat({ y: height - 4 - hop, eyes: 'smile', blush: true, h: f % 16 === 8 ? 11 : 12 });
      if (hop >= 4) { star(1, height - 13 - hop); star(29, height - 18 - hop); }
      if (hop > 6) star(7, 1);
      break;
    }
    case 'error':
      cat({ x: f < 8 ? phase([2, 3, 2, 1]) : 2, eyes: 'error', ears: [1, 1], tail: -1 });
      rect(10, 1, 2, 6, INK);
      rect(10, 9, 2, 2, INK);
      break;
    case 'sleeping': {
      cat({ y: height - 2, h: phase([8, 9, 9, 8], 8), eyes: 'closed', ears: [2, 2],
        feet: [2, 2, 0, 0], tail: 'curled' });
      for (let i = 0; i < 2; i++) {
        const t = (f + i * 16) % 32;
        if (t < 28) stamp(17 + Math.floor(t / 4), 19 - Math.floor(t / 2),
          t < 12 ? ['###', '.#.', '###'] : ['#####', '...#.', '..#..', '.#...', '#####']);
      }
      break;
    }
    case 'waking': {
      const stretch = phase([0, 0, 1, 3, 5, 6, 6, 5, 3, 2, 2, 2]);
      cat({ h: 10 + stretch, eyes: f < 8 ? 'closed' : 'open', tail: f < 4 ? -1 : 2 });
      if (stretch > 4) star(16, 5);
      break;
    }
    case 'poke-left':
    case 'poke-right': {
      const side = key === 'poke-left' ? 1 : -1;
      const recoil = phase([0, 2, 3, 3, 2, 1, 1, 0, 0, 0]);
      cat({ x: 25 - CRAB_SHEETS[key].box[0] + side * recoil, look: recoil ? -side : 0,
        ears: recoil ? (side > 0 ? [1, 3] : [3, 1]) : [3, 3], eyes: recoil > 1 ? 'closed' : 'open', blush: f < 8 });
      break;
    }
    case 'tickle':
      cat({ x: phase([1, 2, 3, 2]), y: height - 4, eyes: 'smile', blush: true,
        feet: phase([[1, 3, 1, 4], [4, 1, 3, 1]], 2) });
      break;
    case 'drag':
      cat({ x: phase([1, 2, 3, 2], 2), y: height - 8, ears: [2, 2],
        feet: phase([[3, 5, 4, 2], [4, 2, 3, 5]], 2), look: phase([-1, 0, 1, 0], 2) });
      break;
    case 'music':
    case 'conducting': {
      const beat = phase([0, 1, 2, 1], 2);
      cat({ y: height - 4 - beat, eyes: 'closed' });
      stamp(3, 2 + beat, ['..###', '..#..', '..#..', '###..', '###..']);
      if (key === 'music') stamp(23, 3 - beat, ['..##', '..#.', '###.', '###.']);
      else {
        for (let i = 0; i < 5; i++) rect(i, height - 11 - 2 * beat + i, 1, 2, INK);
        rect(3, height - 7 - 2 * beat, 3, 3, FUR);
      }
      break;
    }
    case 'building': {
      const lift = phase([0, 2, 4, 4, 2, 0]);
      cat({ x: 6, look: -2, tail: 1 });
      rect(0, height - 3, 5, 3, INK);
      rect(1, height - 7 - lift, 5, 3, INK);
      rect(4, height - 6 - lift, 4, 2, FUR);
      break;
    }
    case 'notification':
      cat({ ears: f % 8 < 3 ? [3, 3] : [2, 2] });
      stamp(6 + phase([0, 1, 0, -1], 2), 1, ['...##...', '..####..', '.######.', '.######.', '########', '...##...']);
      break;
    case 'compacting': {
      const squeeze = phase([0, 1, 2, 3, 4, 4, 3, 2, 1, 0], 2);
      cat({ h: 12 - squeeze, eyes: squeeze > 2 ? 'closed' : 'open' });
      stamp(0, 7, ['#..', '.#.', '..#', '.#.', '#..']);
      stamp(width - 3, 7, ['..#', '.#.', '#..', '.#.', '..#']);
      break;
    }
    default: throw new Error('Missing cat animation: ' + key);
  }
}

function renderSheet(key, { box: [x, y, w0, h0], frames }) {
  const width = Math.min(w0 + 4, 52 - x);
  const height = h0 + Math.min(3, y);
  const cw = width + CRAB_GUTTER * 2, ch = height + CRAB_GUTTER * 2;
  const w = cw * 8, h = ch * Math.ceil(frames / 8);
  const body = Buffer.alloc(w * h * 4), ink = Buffer.alloc(body.length);
  for (let f = 0; f < frames; f++) {
    const left = (f % 8) * cw + CRAB_GUTTER, top = Math.floor(f / 8) * ch + CRAB_GUTTER;
    drawFrame(key, f, width, height, (x, y, dx, dy, color) => {
      if (x < 0 || y < 0 || x + dx > width || y + dy > height) {
        throw new RangeError(`${key} frame ${f} outside ${width}x${height}: ${[x, y, dx, dy]}`);
      }
      const layer = color === INK ? ink : body;
      for (let j = y; j < y + dy; j++) {
        for (let i = x; i < x + dx; i++) layer.writeUInt32BE(color, ((top + j) * w + left + i) * 4);
      }
    });
  }
  const uri = (layer) => 'data:image/png;base64,' + encodePngRgba(w, h, layer).toString('base64');
  return { box: [x, y + h0 - height, width, height], body: uri(body), ink: uri(ink) };
}

const sheets = Object.fromEntries(Object.entries(CRAB_SHEETS).map(([key, sheet]) => [key, renderSheet(key, sheet)]));
const source = `// Generated by node scripts/generate-gemini-mascot.mjs. Uses the frame grid in crab-assets.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsGeminiMascotAssets = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  return ${JSON.stringify(sheets, null, 2)};
});
`;
fs.writeFileSync(new URL('../src/gemini-mascot-assets.js', import.meta.url), source);
