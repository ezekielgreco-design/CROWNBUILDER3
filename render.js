// render.js — Isometric World Renderer, Pruned Topological Sort, Sparse Sparkles, Glyph Atlas & Offscreen Alerts
import { TILE, MAX_HEIGHT } from './data.js';
import { getStructDef, getCardBuffs, getHeight, getBldgAt, isoPos, canPlace, mineOnVein, findOpenSpot } from './sim.js';
import { RARITY, unitDef, boomPos } from './upgrades.js';
import { earthCells } from './earth.js';

// Palette built from your main color: your color plus a light tint
const boomPalettes = new Map();
let colorParser = null;
function tint(css, to, amount) {
  colorParser ||= document.createElement('canvas').getContext('2d');
  colorParser.fillStyle = '#fb923c'; colorParser.fillStyle = css;
  const n = colorParser.fillStyle;
  const rgb = n[0] === '#' ? [1, 3, 5].map(i => parseInt(n.slice(i, i + 2), 16)) : n.match(/[\d.]+/g).slice(0, 3).map(Number);
  return '#' + rgb.map(v => Math.round(v + (to - v) * amount).toString(16).padStart(2, '0')).join('');
}
function boomPalette(color) {
  let pal = boomPalettes.get(color);
  if (!pal) {
    const light = tint(color, 255, 0.7);
    pal = { main: { body: color, face: light }, accent: { body: light, face: color } };
    boomPalettes.set(color, pal);
  }
  return pal;
}

// fills one polygon from unit points scaled by r
function poly(ctx, pts, x, y, r, color) {
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = 0; i < pts.length; i++) ctx[i ? 'lineTo' : 'moveTo'](x + pts[i][0] * r, y + pts[i][1] * r);
  ctx.closePath(); ctx.fill();
}
const CUBE_HEX = [[0, -1], [1, -0.5], [1, 0.5], [0, 1], [-1, 0.5], [-1, -0.5]];
const CUBE_TOP = [[0, -1], [1, -0.5], [0, 0], [-1, -0.5]];
// isometric cube centred on (x, y), r = half its width: a hexagon with a top face
function drawCube(ctx, x, y, r, c) {
  poly(ctx, CUBE_HEX, x, y, r, c.body);
  poly(ctx, CUBE_TOP, x, y, r, c.face);
}

// each cube color is drawn once, then stamped as an image however many shots are flying
const CUBE_RES = 64, cubeSprites = new Map();
function cubeSprite(color) {
  let s = cubeSprites.get(color);
  if (!s) {
    s = document.createElement('canvas'); s.width = s.height = CUBE_RES * 2;
    drawCube(s.getContext('2d'), CUBE_RES, CUBE_RES, CUBE_RES, color);
    cubeSprites.set(color, s);
  }
  return s;
}

// big shots: one cube with two small ones circling it
function drawCubeCluster(ctx, x, y, r, pal, time) {
  const sats = [0, Math.PI].map(phase => {
    const a = time * 9 + phase;
    return { x: x + Math.cos(a) * r * 1.2, y: y + Math.sin(a) * r * 0.6, front: Math.sin(a) > 0 };
  });
  const img = cubeSprite(pal.main);
  const stamp = (cx, cy, size) => ctx.drawImage(img, cx - size, cy - size, size * 2, size * 2);
  const small = front => { for (const s of sats) if (s.front === front) stamp(s.x, s.y, r * 0.4); };
  small(false);
  stamp(x, y, r);
  small(true);
}

function drawExplosion(ctx, ef, p, pt, ez) {
  const ART = window.ART, ELEV_PX = ART.ELEV_PX || 7;
  const tx = ef.x / TILE, ty = ef.y / TILE, k = ef.r * 0.707;
  const rx = Math.abs(isoPos(tx + k, ty - k, 0).x - isoPos(tx, ty, 0).x);
  const rand = i => { const v = Math.sin(ef.seed + i * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const ry = Math.abs(isoPos(tx + k, ty + k, 0).y - isoPos(tx, ty, 0).y);
  const pal = boomPalette(ef.color), smoke = boomPalette('#3f3f46').main, white = boomPalette('#ffffff').main;
  const diamond = (x, y, w, h) => {
    ctx.beginPath(); ctx.moveTo(x - w, y); ctx.lineTo(x, y - h); ctx.lineTo(x + w, y); ctx.lineTo(x, y + h); ctx.closePath();
  };
  const out = q => 1 - (1 - Math.min(1, q)) ** 3;
  const dot = (x, y, r, shade, alpha) => {
    if (r <= 0 || alpha <= 0) return;
    ctx.globalAlpha = Math.min(1, alpha);
    drawCube(ctx, x, y, r, shade);
  };

  ctx.save(); if (ez) ctx.translate(0, -ez * ELEV_PX);
  ctx.globalAlpha = 0.35 * (1 - p);
  const g = isoPos(tx, ty, 0);
  ctx.fillStyle = '#1c1410'; diamond(g.x, g.y, rx * 0.8, ry * 0.8); ctx.fill();
  if (p < 0.55) {
    ctx.globalAlpha = 1 - p / 0.55; ctx.lineWidth = 3;
    const s = 0.2 + 0.9 * out(p / 0.55);
    ctx.strokeStyle = ef.color; diamond(g.x, g.y, rx * s, ry * s); ctx.stroke();
  }
  ctx.restore();

  if (p > 0.2) for (let i = 0; i < 9; i++) {
    const a = rand(i) * Math.PI * 2, d = rand(i + 20) * rx * 0.6, q = (p - 0.2) / 0.8;
    dot(pt.x + Math.cos(a) * d, pt.y + Math.sin(a) * d * 0.5 - q * (25 + rand(i + 40) * 30),
      rx * (0.12 + 0.14 * q), smoke, 0.6 * (1 - q) * Math.min(1, q * 4));
  }

  if (p < 0.5) {
    const q = p / 0.5, grow = out(q * 1.8), fade = 1 - q * q;
    for (let i = 0; i < 11; i++) {
      const a = rand(i + 60) * Math.PI * 2, d = rand(i + 80) * rx * 0.55 * grow;
      const x = pt.x + Math.cos(a) * d, y = pt.y + Math.sin(a) * d * 0.5 - 8 - q * 18, r = rx * (0.18 + 0.16 * rand(i + 100)) * grow;
      dot(x, y, r, pal.main, 0.85 * fade);
      dot(x, y - r * 0.15, r * 0.55 * (1 - q), pal.accent, fade);
    }
    dot(pt.x, pt.y - 10, rx * 0.4 * grow * (1 - q), white, fade);
  }

  for (let i = 0; i < 18; i++) {
    const a = rand(i + 120) * Math.PI * 2, reach = rx * (0.5 + rand(i + 140) * 0.7);
    const q = Math.min(1, p / (0.6 + rand(i + 160) * 0.4));
    if (q >= 1) continue;
    const lift = Math.sin(q * Math.PI) * (18 + rand(i + 180) * 42), size = 2 + rand(i + 200) * 3;
    ctx.globalAlpha = 1 - q * q;
    drawCube(ctx, pt.x + Math.cos(a) * reach * out(q), pt.y + Math.sin(a) * reach * 0.5 * out(q) - lift, size * 0.75, i % 3 ? pal.main : pal.accent);
  }

  if (p < 0.12) dot(pt.x, pt.y - 8, rx * 0.75, white, 0.8 * (1 - p / 0.12));
}

export function isoToGridH(state, ix, iy) {
  const elevPx = (window.ART && window.ART.ELEV_PX) || 7;
  if (state?.heights) {
    for (let z = MAX_HEIGHT; z >= 0; z--) {
      const g = window.ART.isoToGrid(ix, iy + z * elevPx);
      const gx = Math.floor(g.gx), gy = Math.floor(g.gy);
      if (gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows && state.land[gy][gx] && state.heights[gy][gx] === z) return g;
    }
  }
  return window.ART.isoToGrid(ix, iy);
}

const ECON_RE = /^([+-]\d+)(?: (Gold|Wheat|Stone|Lumber|Charge|Apples|Prisms|Faith|Steel|Fire Shards|Ice Shards|Lightning Shards|Water Shards)|(g)!)$/;
function econIcon(text) {
  const m = ECON_RE.exec(text);
  const img = m && window.ART.getIcon?.(m[3] ? 'gold' : m[2].toLowerCase().replace(/ /g, '').replace(/s$/, ''));
  return img ? { num: m[1].replace('+', ''), img } : null;
}

const ICON_PX = 8;
const ICON_BADGE = new WeakMap();
function iconBadge(img, iw, h) {
  let c = ICON_BADGE.get(img);
  if (c) return c;
  const w = iw * ICON_PX, ht = h * ICON_PX;
  const canvas = () => { const el = document.createElement('canvas'); el.width = w; el.height = ht; return el; };
  const small = canvas(), sg = small.getContext('2d');
  sg.imageSmoothingQuality = 'high'; sg.drawImage(img, 0, 0, w, ht);
  const sil = canvas(), g = sil.getContext('2d');
  g.drawImage(small, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, ht);
  c = document.createElement('canvas'); c.width = w + 2 * ICON_PX; c.height = ht + 2 * ICON_PX;
  const out = c.getContext('2d');
  for (const [dx, dy] of [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]]) out.drawImage(sil, (dx + 1) * ICON_PX, (dy + 1) * ICON_PX);
  out.drawImage(small, ICON_PX, ICON_PX);
  ICON_BADGE.set(img, c);
  return c;
}

function drawEconPopup(ctx, text, color, x, y) {
  const isMinus = text[0] === '-';
  const econ = econIcon(text);
  const label = econ ? econ.num : text.replace(/^\+/, '');
  ctx.font = '8px "Silkscreen", monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const h = 10, iw = econ ? Math.round(h * econ.img.naturalWidth / econ.img.naturalHeight) : 0;
  const tw = Math.ceil(ctx.measureText(label).width);
  const cw = tw + (econ ? iw + 2 : 0);
  const left = Math.round(x - cw / 2);

  if (!isMinus) {
    ctx.fillStyle = '#060a0d'; ctx.fillText(label, left + 1, y + 1);
    ctx.fillStyle = color;
  } else {
    ctx.strokeStyle = '#091015'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.strokeText(label, left, y);
    ctx.fillStyle = '#ffffff';
  }
  ctx.fillText(label, left, y);

  if (econ) {
    const ix = left + tw + 2, iy = Math.round(y - h / 2);
    ctx.drawImage(iconBadge(econ.img, iw, h), ix - 1, iy - 1, iw + 2, h + 2);
  }
}

const OH_COLS = ['#C8F9FF'];
// all shield bars stack just above the health bar
function drawOverhealthBars(ctx, x, barY, barH, baseY, w, oh, step) {
  for (let rem = oh, tier = 0; rem > 0 && tier < 6; rem -= step, tier++) {
    const by = barY - 2.0 - tier * 2.1;
    ctx.fillStyle = OH_COLS[Math.min(tier, OH_COLS.length - 1)];
    ctx.fillRect(x, by, w * Math.min(1, rem / step), 1.4);
  }
}

let isoVis = new Uint8Array(0);
let isoBoxPos = new Int32Array(0);
const isoOut = [];

function isoSort(items) {
  const n = items.length;
  if (n === 0) return items;
  for (let i = 0; i < n; i++) {
    const it = items[i];
    it.d = it.cx + it.cy + it.cz * 0.25;
    it.isBox = it.kind !== 'u' && it.kind !== 'ch';
    it.uMin = it.x1 - it.y2 - 2.5;
    it.uMax = it.x2 - it.y1 + 2.5;
  }
  items.sort((a, b) => {
    const da = a.d - b.d;
    return Math.abs(da) > 0.01 ? da : (a.cy - a.cx) - (b.cy - b.cx);
  });

  if (isoBoxPos.length < n) isoBoxPos = new Int32Array(Math.max(n, 256));
  const boxIdx = [];
  for (let i = 0; i < n; i++) {
    isoBoxPos[i] = boxIdx.length;
    if (items[i].isBox) boxIdx.push(i);
  }
  const nb = boxIdx.length;
  if (nb === 0) return items;

  if (isoVis.length < n) isoVis = new Uint8Array(Math.max(n, 256));
  else isoVis.fill(0, 0, n);
  isoOut.length = 0;

  const isBehind = (b, a) =>
    (b.x2 <= a.x1 + 0.02 && b.y1 < a.y2 - 0.02 && b.z1 < a.z2 - 0.02) ||
    (b.y2 <= a.y1 + 0.02 && b.x1 < a.x2 - 0.02 && b.z1 < a.z2 - 0.02) ||
    (b.z2 <= a.z1 + 0.02 && b.x1 < a.x2 - 0.02 && b.y1 < a.y2 - 0.02);

  function visit(i, depth) {
    if (isoVis[i]) return;
    isoVis[i] = 1;
    const a = items[i], ad = a.d, isEb = a.kind === 'eb';
    const auMin = a.uMin, auMax = a.uMax;
    if (!a.isBox) {
      const bp = isoBoxPos[i];
      if (depth > 0) {
        for (let k = bp - 1; k >= 0; k--) {
          const j = boxIdx[k], b = items[j];
          if (ad - b.d > 14) break;
          if (!isoVis[j] && b.uMax >= auMin && b.uMin <= auMax && isBehind(b, a)) visit(j, depth + 1);
        }
      }
      for (let k = bp; k < nb; k++) {
        const j = boxIdx[k], b = items[j];
        if (b.d - ad > 14) break;
        if (!isoVis[j] && b.uMax >= auMin && b.uMin <= auMax && isBehind(b, a)) visit(j, depth + 1);
      }
    } else {
      if (depth > 0) {
        for (let j = i - 1; j >= 0; j--) {
          const b = items[j];
          if (ad - b.d > 14) break;
          if (!isoVis[j] && (!isEb || b.kind !== 'eb') && b.uMax >= auMin && b.uMin <= auMax && isBehind(b, a)) visit(j, depth + 1);
        }
      }
      for (let j = i + 1; j < n; j++) {
        const b = items[j];
        if (b.d - ad > 14) break;
        if (!isoVis[j] && (!isEb || b.kind !== 'eb') && b.uMax >= auMin && b.uMin <= auMax && isBehind(b, a)) visit(j, depth + 1);
      }
    }
    isoOut.push(a);
  }
  for (let i = 0; i < n; i++) if (!isoVis[i]) visit(i, 0);
  return isoOut;
}

const PX_CHARS = '0123456789-+';
const PX_FONT = {
  '0':['.##.','#..#','#..#','#..#','.##.'], '1':['.##.','#.#.','..#.','..#.','####'],
  '2':['###.','...#','.##.','#...','####'], '3':['###.','...#','.##.','...#','###.'],
  '4':['#..#','#..#','####','...#','...#'], '5':['####','#...','###.','...#','###.'],
  '6':['.###','#...','###.','#..#','.##.'], '7':['####','...#','..#.','.#..','.#..'],
  '8':['.##.','#..#','.##.','#..#','.##.'], '9':['.##.','#..#','.###','...#','###.'],
  '-':['....','....','###.','....','....'], '+':['....','..#.','.###','..#.','....']
};
const GLYPH_ATLAS = new Map();
function getGlyphAtlas(col) {
  let atlas = GLYPH_ATLAS.get(col);
  if (atlas) return atlas;
  const S = 4, CELL = 8, CS = CELL * S;
  atlas = document.createElement('canvas');
  atlas.width = PX_CHARS.length * CS;
  atlas.height = CS;
  const g = atlas.getContext('2d');
  g.scale(S, S);
  const pad = 0.75;
  for (let i = 0; i < PX_CHARS.length; i++) {
    const gl = PX_FONT[PX_CHARS[i]], ox = i * CELL + 1, oy = 1;
    g.fillStyle = '#09050a';
    for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) if (gl[r][c] === '#') g.fillRect(ox + c - pad, oy + r - pad, 1 + pad * 2, 1 + pad * 2);
    g.fillStyle = col;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) if (gl[r][c] === '#') g.fillRect(ox + c, oy + r, 1, 1);
  }
  GLYPH_ATLAS.set(col, atlas);
  return atlas;
}

function drawPixelNum(g, str, cx, cy, sz, col) {
  const atlas = getGlyphAtlas(col);
  const totalW = str.length * 5 * sz - sz, x0 = cx - totalW / 2, y0 = cy - 2.5 * sz;
  const prevS = g.imageSmoothingEnabled;
  g.imageSmoothingEnabled = false;
  const dw = 8 * sz;
  for (let i = 0; i < str.length; i++) {
    const idx = PX_CHARS.indexOf(str[i]);
    if (idx < 0) continue;
    g.drawImage(atlas, idx * 32, 0, 32, 32, x0 + (i * 5 - 1) * sz, y0 - sz, dw, dw);
  }
  g.imageSmoothingEnabled = prevS;
}

// ---- Deep space behind the islands: pixel nebula and pre-baked bright stars ----
const SKY = 384, SKY_PX = 3;
let sky = null;
const rnd = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
function noise(x, y, cells, seed) {
  const fx = x / SKY * cells, fy = y / SKY * cells, ix = Math.floor(fx), iy = Math.floor(fy);
  const sx = (fx - ix) ** 2 * (3 - 2 * (fx - ix)), sy = (fy - iy) ** 2 * (3 - 2 * (fy - iy));
  const at = (a, b) => rnd(a % cells + seed, b % cells + seed);
  return (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
}
const BRIGHT = [[250,100,17,'#4a7ee0'], [128,44,9,'#4a7ee0'], [196,190,6,'#7fc4f0'], [316,176,5,'#4a7ee0'], [96,226,4,'#d8649c'],
  [293,268,4,'#f2a6cc'], [271,316,3,'#d8649c'], [80,62,3,'#4a7ee0'], [344,346,4,'#a84878'], [40,330,2,'#4a7ee0']];

function makeSky() {
  const dust = document.createElement('canvas'); dust.width = dust.height = SKY;
  const g = dust.getContext('2d');
  const near = d => Math.abs(d) > SKY / 2 ? SKY - Math.abs(d) : Math.abs(d);
  const clumps = [[30,110,60,'176,92,140'], [55,200,48,'52,124,184'], [300,215,55,'52,124,184'], [285,280,72,'176,92,140'], [240,320,52,'160,88,132']];
  for (let y = 0; y < SKY; y += 2) for (let x = 0; x < SKY; x += 2) {
    const n = noise(x, y, 16, 11) * 0.65 + noise(x, y, 48, 47) * 0.35;
    for (const [cx, cy, r, rgb] of clumps) {
      const glow = 1 - Math.hypot(near(x - cx), near(y - cy)) / r + (n - 0.5) * 1.5;
      if (glow < 0.2) continue;
      g.fillStyle = `rgba(${rgb},${Math.min(3, Math.ceil((glow - 0.2) * 4)) * 0.13})`; g.fillRect(x, y, 2, 2);
    }
  }
  const tints = ['#4a7ee0', '#8fb4f8', '#d8649c', '#f2a6cc', '#6f9bd0', '#eef4ff', '#a9d4ff', '#ffd0e4'];
  const dot = (x, y, i) => {
    g.fillStyle = tints[Math.floor(rnd(i, 4) * tints.length)]; g.globalAlpha = 0.35 + rnd(i, 3) * 0.65;
    g.fillRect((Math.floor(x) + SKY) % SKY, (Math.floor(y) + SKY) % SKY, 1, 1);
  };
  for (let i = 0; i < 70; i++) dot(rnd(i, 1) * SKY, rnd(i, 2) * SKY, i);
  for (let i = 70; i < 230; i++) {
    const [cx, cy, r] = clumps[i % clumps.length], a = rnd(i, 5) * Math.PI * 2, d = rnd(i, 6) * r * 0.8;
    dot(cx + Math.cos(a) * d, cy + Math.sin(a) * d, i);
  }
  const stars = BRIGHT.map(([sx, sy, arm, col]) => {
    const c = document.createElement('canvas'); c.width = c.height = arm * 2 + 1;
    const sg = c.getContext('2d'), m = arm;
    sg.fillStyle = col;
    for (let k = 1; k <= arm; k++) {
      sg.globalAlpha = 1 - (k - 1) / arm;
      sg.fillRect(m, m - k, 1, 1); sg.fillRect(m, m + k, 1, 1);
      if (k <= arm * 0.65) { sg.fillRect(m - k, m, 1, 1); sg.fillRect(m + k, m, 1, 1); }
    }
    sg.globalAlpha = 1;
    if (arm > 8) {
      sg.fillStyle = '#a9d4ff'; sg.fillRect(m - 3, m, 7, 1); sg.fillRect(m, m - 3, 1, 7);
      sg.fillStyle = '#eef4ff'; sg.fillRect(m - 2, m, 5, 1); sg.fillRect(m, m - 2, 1, 5); sg.fillRect(m - 1, m - 1, 3, 3);
    } else {
      sg.fillStyle = '#eef4ff'; sg.fillRect(m, m, 1, 1);
    }
    return { c, sx, sy, arm, sz: (arm * 2 + 1) * SKY_PX };
  });
  return { dust, stars };
}

function drawSpace(ctx, cam, viewW, viewH) {
  sky ||= makeSky();
  const U = SKY_PX, size = SKY * U, smooth = ctx.imageSmoothingEnabled, t = performance.now() / 1000;
  const wrap = v => ((Math.round(v) % size) + size) % size;
  ctx.imageSmoothingEnabled = false;
  const ox = wrap(-cam.x * cam.zoom * 0.06), oy = wrap(-cam.y * cam.zoom * 0.06);
  for (let x = ox - size; x < viewW; x += size) for (let y = oy - size; y < viewH; y += size) {
    ctx.drawImage(sky.dust, x, y, size, size);
    for (let i = 0; i < sky.stars.length; i++) {
      const st = sky.stars[i], px = x + st.sx * U, py = y + st.sy * U, reach = st.arm * U;
      if (px < -reach || px > viewW + reach || py < -reach || py > viewH + reach) continue;
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * (0.8 + rnd(i, 9)) + i * 2.1);
      ctx.drawImage(st.c, px - reach, py - reach, st.sz, st.sz);
    }
  }
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = smooth;
}

// ---- Glints that blink on water & void edges (iterates sparse pre-computed chunk lists) ----
const TWINKLE = { water: [0.16, 0.6, 0.3], land: [0.02, 0.12, 0.4] };

function drawTwinkle(ctx, state, col, r, t) {
  if (!state.land[r]?.[col]) return;
  const [share, speed, lit] = state.water[r][col] ? TWINKLE.water : TWINKLE.land;
  const h = rnd(col, r);
  if (h > share) return;
  const phase = (t * speed + h * 37) % 1;
  if (phase > lit) return;
  const p = isoPos(col + 0.5, r + 0.5, getHeight(state, col, r)), k = phase / lit;
  ctx.fillStyle = '#e0fbff';
  if (state.water[r][col]) {
    ctx.globalAlpha = Math.sin(k * Math.PI);
    ctx.fillRect(p.x - 1, p.y - 0.5, 2, 1);
    if (k > 0.33 && k < 0.66) ctx.fillRect(p.x - 0.5, p.y - 2, 1, 4);
  } else {
    const glow = Math.min(1, Math.min(k, 1 - k) * 4) * (0.75 + 0.25 * Math.sin(t * 7 + h * 500));
    ctx.globalAlpha = glow;
    ctx.fillRect(p.x - 1, p.y - 0.5, 2, 1);
    ctx.globalAlpha = glow * 0.45;
    ctx.fillRect(p.x - 0.5, p.y - 2, 1, 4);
  }
}

const EDGES = [
  [0, -1, 0, 0, 1, 0, 0.45, -0.89], [1, 0, 1, 0, 1, 1, 0.45, 0.89],
  [0, 1, 0, 1, 1, 1, -0.45, 0.89], [-1, 0, 0, 0, 0, 1, -0.45, -0.89]
];
const chance = n => { const v = Math.sin(n) * 43758.5453; return v - Math.floor(v); };

function drawGlints(ctx, t, ex, ey, a, b, drop, ox, oy) {
  const edge = ex * 269.5 + ey * 183.3, count = Math.floor(chance(edge) * 3);
  for (let n = 0; n < count; n++) {
    const own = edge + n * 61.3;
    const clock = t * (0.15 + chance(own + 1) * 0.2) + chance(own + 2), trip = Math.floor(clock), phase = (clock - trip) / 0.45;
    if (phase > 1) continue;
    const roll = k => chance(own + (trip % 997) * 23.17 + k);
    const u = roll(3), out = (roll(4) - 0.4) * 24;
    const x = a.x + (b.x - a.x) * u + ox * out + (roll(5) - 0.5) * 8;
    const y = a.y + (b.y - a.y) * u + drop + oy * out + (roll(6) - 0.5) * 8;
    const arm = 0.8 + roll(7);
    ctx.globalAlpha = Math.sin(phase * Math.PI) * (0.5 + roll(8) * 0.5);
    ctx.fillRect(x - arm, y - 0.5, arm * 2, 1);
    ctx.fillRect(x - 0.5, y - arm, 1, arm * 2);
  }
}

// fixed values per mote, rebuilt only when that mote starts a new trip
const moteCache = new Map();
function drawMotes(ctx, t, ex, ey, a, b, drop, ox, oy) {
  const edge = ex * 127.1 + ey * 311.7;
  let list = moteCache.get(edge);
  if (!list) {
    list = [];
    const count = Math.floor(chance(edge) * 4);
    for (let n = 0; n < count; n++) {
      const own = edge + n * 74.7;
      list.push({ own, speed: 0.08 + chance(own + 1) * 0.22, start: chance(own + 2), trip: -1 });
    }
    moteCache.set(edge, list);
  }
  for (let n = 0; n < list.length; n++) {
    const m = list[n], clock = t * m.speed + m.start, trip = Math.floor(clock), life = clock - trip;
    if (m.trip !== trip) {
      const roll = k => chance(m.own + (trip % 997) * 19.19 + k);
      m.trip = trip; m.u = roll(3); m.far = 8 + roll(4) ** 2 * 34; m.freq = 3 + roll(5) * 8; m.shift = roll(6) * 6.28;
      m.amp = 0.5 + roll(7) * 3.5; m.size = 0.8 + roll(8) ** 2 * 1.7; m.rise = roll(9) * 9; m.alpha = 0.35 + roll(10) * 0.6; m.jit = (roll(11) - 0.5) * 12;
    }
    const sway = Math.sin(life * m.freq + m.shift) * m.amp * life, out = life * m.far + m.jit;
    const x = a.x + (b.x - a.x) * m.u + ox * out - oy * sway;
    const y = a.y + (b.y - a.y) * m.u + drop + oy * out + ox * sway - life * life * m.rise;
    ctx.globalAlpha = Math.sin(life * Math.PI) * m.alpha;
    ctx.fillRect(x - m.size / 2, y - m.size / 2, m.size, m.size);
  }
}

function drawSparkles(ctx, state, ART, visChunks, cam, vw, vh) {
  if (window.PERF_MODE) return;
  const t = performance.now() / 1000, elevPx = ART.ELEV_PX || 7;
  for (let c = 0; c < visChunks.length; c++) {
    const tw = visChunks[c].twinkles;
    for (let i = 0; i < tw.length; i += 2) drawTwinkle(ctx, state, tw[i], tw[i + 1], t);
  }
  ctx.fillStyle = '#e0fbff';
  for (let c = 0; c < visChunks.length; c++) {
    const ve = visChunks[c].voidEdges;
    for (let i = 0; i < ve.length; i += 3) {
      const col = ve[i], r = ve[i + 1], mask = ve[i + 2];
      if (!state.land[r]?.[col]) continue;
      const z = getHeight(state, col, r);
      for (let ei = 0; ei < 4; ei++) {
        if (!(mask & (1 << ei))) continue;
        const [nx, ny, ax, ay, bx, by, ox, oy] = EDGES[ei];
        if (state.land[r + ny]?.[col + nx]) continue;
        const drop = ei === 1 || ei === 2 ? Math.max(z < 3 ? 20 : 14, z * elevPx) : 0;
        const a = isoPos(col + ax, r + ay, z), b = isoPos(col + bx, r + by, z);
        if (Math.max(a.x, b.x) < cam.x - 60 || Math.min(a.x, b.x) > cam.x + vw + 60 ||
            Math.max(a.y, b.y) + drop < cam.y - 60 || Math.min(a.y, b.y) > cam.y + vh + 60) continue;
        drawGlints(ctx, t, col * 4 + ei, r, a, b, drop, ox, oy);
        drawMotes(ctx, t, col * 4 + ei, r, a, b, drop, ox, oy);
      }
    }
  }
  ctx.globalAlpha = 1;
}

// ---- Cube fog: one repeating cloud picture, built once ----
const FOG = { alpha: 0.35, clear: 0.69, full: 1.0, lift: 56, drift: 17, cover: 0.57, ragged: 0.0, steps: 7};
const FOG_U = 64, FOG_V = 96, FOG_W = FOG_U * 28, FOG_H = FOG_V * 14; // repeat size in world px
let fogTile = null;
function makeFogTile() {
  const c = document.createElement('canvas'); c.width = FOG_W; c.height = FOG_H;
  const g = c.getContext('2d');
  const face = (col, x, y, pts) => { g.fillStyle = col; g.beginPath(); pts.forEach(([px, py], i) => g[i ? 'lineTo' : 'moveTo'](x + px, y + py)); g.closePath(); g.fill(); };
  const wrap = (a, m) => ((a % m) + m) % m;
  const noise = (x, y, px, py) => { // value noise that repeats every px by py
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (i, j) => rnd(wrap(i, px), wrap(j, py));
    const a = at(ix, iy), b = at(ix + 1, iy), d = at(ix, iy + 1), e = at(ix + 1, iy + 1);
    return a + (b - a) * sx + (d - a) * sy + (a - b - d + e) * sx * sy;
  };
  const cloud = (u, v) => {
    const x = wrap(u, FOG_U) / FOG_U, y = wrap(v, FOG_V) / FOG_V;
    return noise(x * 7, y * 8, 7, 8) * 0.75 + noise(x * 18, y * 21, 18, 21) * 0.25 > 1 - FOG.cover;
  };
  for (let v = -4; v <= FOG_V; v++) { // back to front, running past the edges so it wraps cleanly
    for (let u = -2 + (v & 1); u <= FOG_U + 1; u += 2) {
      if (!cloud(u, v)) continue;
      const x = u * 28 - 28.5, y = v * 14;
      face('#eef4fb', x, y, [[28.5, 0], [57, 14.25], [28.5, 28.5], [0, 14.25]]);
      face('#c3d2e4', x, y, [[0, 14.25], [28.5, 28.5], [28.5, 47.5], [0, 33.25]]);
      face('#a5b8d0', x, y, [[28.5, 28.5], [57, 14.25], [57, 33.25], [28.5, 47.5]]);
    }
  }
  return c;
}
function drawFog(ctx, cam, vw, vh) {
  if (window.PERF_MODE || !ctx.fogDiamond) return;
  fogTile ||= makeFogTile();
  const ox = performance.now() / 1000 * FOG.drift, oy = ox / 2 - FOG.lift;
  const k = cam.zoom < 0.45 ? 4 : cam.zoom < 0.9 ? 2 : 1; // bigger blocks when zoomed out
  const hw = 28 * k, hh = 14 * k; // same diamond as a cube top, so cuts follow cube edges
  const slot = ctx.fogBegin(fogTile);
  const u0 = Math.floor((cam.x - ox) / hw) - 1, u1 = Math.ceil((cam.x + vw - ox) / hw) + 1;
  const v0 = Math.floor((cam.y - oy) / hh) - 2, v1 = Math.ceil((cam.y + vh - oy) / hh) + 1;
  for (let v = v0; v <= v1; v++) {
    for (let u = u0 + ((u0 + v) & 1); u <= u1; u += 2) {
      const lx = u * hw, ly = v * hh + 14; // position inside the drifting picture
      const x = lx + ox, y = ly + oy;
      const d = Math.hypot((x - cam.x) / (vw / 2) - 1, (y - cam.y) / (vh / 2) - 1) + (rnd(u, v) - 0.5) * FOG.ragged;
      const f = Math.min(1, (d - FOG.clear) / (FOG.full - FOG.clear));
      if (f <= 0) continue; // cut away
      ctx.fogDiamond(slot, x, y, hw, hh, lx / FOG_W, ly / FOG_H, hw / FOG_W, hh / FOG_H, FOG.alpha * Math.ceil(f * FOG.steps) / FOG.steps);
    }
  }
}

export function draw({ ctx, data, state, cam, viewW, viewH, dragCard, mouse, paused, lastErr, selBldgId, rally }) {
  const ART = window.ART, ELEV_PX = ART.ELEV_PX || 7;
  const dpr = 1;
  const vw = viewW / cam.zoom, vh = viewH / cam.zoom, effZoom = cam.zoom * dpr;
  if (window.SFX) window.SFX.setCamera(cam.x + vw / 2, cam.y + vh / 2, vw, vh);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#123757'; ctx.fillRect(0, 0, viewW, viewH);
  drawSpace(ctx, cam, viewW, viewH);

  let rotHintPos = null;
  ctx.save();
  ctx.scale(cam.zoom, cam.zoom); ctx.translate(-cam.x, -cam.y);
  let shake = 0;
  for (const ef of state.effects) {
    if (ef.type !== 'boom' || ef.owner !== state.myId || ef.t >= 0.25) continue;
    const c = isoPos(ef.x / TILE, ef.y / TILE, 0);
    if (Math.abs(c.x - cam.x - vw / 2) < vw && Math.abs(c.y - cam.y - vh / 2) < vh) shake = Math.max(shake, (1 - ef.t / 0.25) * ef.shake ?? Math.min(7, ef.r));
  }
  if (shake) ctx.translate(Math.sin(performance.now() * 0.09) * shake, Math.cos(performance.now() * 0.117) * shake);
  ART.drawTerrain(ctx, cam.x, cam.y, vw, vh);

  const x0 = cam.x - 110, x1 = cam.x + vw + 110, y0 = cam.y - 90, y1 = cam.y + vh + 140;
  const visChunks = ART.getVisibleChunks ? ART.getVisibleChunks(cam.x - 80, cam.y - 80, vw + 160, vh + 240) : [];
  const items = [];

  if (ART.drawElevSlot && state.heights && visChunks.length) {
    for (let c = 0; c < visChunks.length; c++) {
      const ch = visChunks[c], db = ch.dynBlocks;
      for (let i = 0; i < db.length; i++) {
        const b = db[i];
        if (b.wx + b.ww < x0 || b.wx > x1 || b.wy + b.wh < y0 || b.wy > y1) continue;
        items.push({ kind:'eb', x1:b.col, y1:b.r, x2:b.col + 2, y2:b.r + 2, z1:0, z2:b.z, cx:b.col + 1, cy:b.r + 1, cz:b.z * 0.5, ch, b });
      }
    }
  }

  for (const pr of state.props) {
    const pz = getHeight(state, pr.col, pr.r), pyOff = -pz * ELEV_PX;
    if (pr.ix >= x0 && pr.ix <= x1 && pr.iy + pyOff >= y0 && pr.iy + pyOff <= y1) {
      items.push({ kind:'pr', x1:pr.col, y1:pr.r, x2:pr.col + 2, y2:pr.r + 2, z1:pz, z2:pz + 2, cx:pr.col + 1, cy:pr.r + 1, cz:pz, obj:pr, pz });
    }
  }
  for (const mt of state.mapTowers) {
    const mz = getHeight(state, mt.gx, mt.gy), pt = isoPos(mt.gx + mt.w / 2, mt.gy + mt.h / 2, mz);
    if (pt.x >= x0 - 80 && pt.x <= x1 + 80 && pt.y >= y0 - 80 && pt.y <= y1 + 80) items.push({ kind:'mt', x1:mt.gx, y1:mt.gy, x2:mt.gx + mt.w, y2:mt.gy + mt.h, z1:mz, z2:mz + 3, cx:mt.gx + mt.w / 2, cy:mt.gy + mt.h / 2, cz:mz, obj:mt, mz });
  }
  if (state.td?.portals) {
    for (const pt of state.td.portals) {
      const pz = getHeight(state, pt.gx, pt.gy), ip = isoPos(pt.gx + 2, pt.gy + 2, pz);
      if (ip.x >= x0 - 80 && ip.x <= x1 + 80 && ip.y >= y0 - 80 && ip.y <= y1 + 80) {
        items.push({ kind:'pt', x1:pt.gx, y1:pt.gy, x2:pt.gx + 4, y2:pt.gy + 4, z1:pz, z2:pz + 2, cx:pt.gx + 2, cy:pt.gy + 2, cz:pz, obj:pt, pz });
      }
    }
  }
  for (const ch of state.chests) {
    const gx = ch.x / TILE, gy = ch.y / TILE, cz0 = getHeight(state, Math.floor(gx), Math.floor(gy)), pt = isoPos(gx, gy, cz0);
    if (pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1) items.push({ kind:'ch', x1:gx - 0.25, y1:gy - 0.25, x2:gx + 0.25, y2:gy + 0.25, z1:cz0, z2:cz0 + 1, cx:gx, cy:gy, cz:cz0, obj:ch, cz0 });
  }
  for (const b of state.buildings) {
    const bz = getHeight(state, b.gx, b.gy), pt = isoPos(b.gx + b.w / 2, b.gy + b.h / 2, bz);
    if (pt.x >= x0 - 90 && pt.x <= x1 + 90 && pt.y >= y0 - 90 && pt.y <= y1 + 90) items.push({ kind:'b', x1:b.gx, y1:b.gy, x2:b.gx + b.w, y2:b.gy + b.h, z1:bz, z2:bz + 3, cx:b.gx + b.w / 2, cy:b.gy + b.h / 2, cz:bz, obj:b, bz });
  }
  for (const u of state.units) {
    const gx = u.x / TILE, gy = u.y / TILE, z = getHeight(state, Math.floor(gx), Math.floor(gy)), pt = isoPos(gx, gy, z);
    if (pt.x >= x0 - 60 && pt.x <= x1 + 60 && pt.y >= y0 - 60 && pt.y <= y1 + 80) {
      const fly = data.UNITS[u.unitId]?.flying ? 2 : 0;
      items.push({ kind:'u', x1:gx - 0.25, y1:gy - 0.25, x2:gx + 0.25, y2:gy + 0.25, z1:z + fly, z2:z + fly + 1.5, cx:gx + (fly ? 1.5 : 0), cy:gy + (fly ? 1.5 : 0), cz:z + fly, obj:u, pt });
    }
  }

  const sorted = isoSort(items);
  for (let i = 0; i < sorted.length; i++) {
    const it = sorted[i];
    if (it.kind === 'eb') {
      ART.drawElevSlot(ctx, it.ch, it.b);
    } else if (it.kind === 'pr') {
      const pr = it.obj;
      ctx.save(); if (it.pz) ctx.translate(0, -it.pz * ELEV_PX);
      ART.drawProp(ctx, pr, effZoom);
      if (pr.hp < pr.maxHp) {
        const bw = 26;
        ctx.fillStyle = '#090d14'; ctx.fillRect(pr.ix - bw / 2, pr.sy - 42, bw, 3);
        ctx.fillStyle = pr.kind === 'tree' ? '#a3e635' : '#cbd5e1';
        ctx.fillRect(pr.ix - bw / 2, pr.sy - 42, bw * Math.max(0, pr.hp / pr.maxHp), 3);
      }
      ctx.restore();
    } else if (it.kind === 'mt') {
      ctx.save(); if (it.mz) ctx.translate(0, -it.mz * ELEV_PX);
      ART.drawMapTower(ctx, it.obj, effZoom); ctx.restore();
    } else if (it.kind === 'pt') {
      ctx.save(); if (it.pz) ctx.translate(0, -it.pz * ELEV_PX);
      if (ART.drawPortal) ART.drawPortal(ctx, it.obj, state.time, effZoom);
      ctx.restore();
    } else if (it.kind === 'ch') {
      const ch = it.obj;
      ctx.save(); if (it.cz0) ctx.translate(0, -it.cz0 * ELEV_PX);
      if (ch.beaconT > 0) {
        const p = isoPos(ch.x / TILE, ch.y / TILE, 0);
        const pulse = (state.time * 2.2) % 1;
        const fade = Math.min(1, ch.beaconT / 2);
        ctx.save();
        ctx.globalAlpha = (1 - pulse) * 0.75 * fade;
        ART.drawIsoEllipse(ctx, ch.x / TILE, ch.y / TILE, 1.2 + pulse * 2.8, null, '#fde047');
        ctx.globalAlpha = 0.20 * fade;
        ctx.fillStyle = '#fde047';
        ctx.fillRect(Math.round(p.x - 10), Math.round(p.y - 110), 20, 108);
        ctx.globalAlpha = 0.35 * fade;
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(Math.round(p.x - 4), Math.round(p.y - 110), 8, 108);
        const ay = p.y - 44 + Math.sin(state.time * 6) * 4;
        ctx.globalAlpha = 0.95 * fade;
        ctx.fillStyle = '#f5c451';
        ctx.beginPath();
        ctx.moveTo(p.x, ay + 8); ctx.lineTo(p.x + 6, ay); ctx.lineTo(p.x, ay - 6); ctx.lineTo(p.x - 6, ay);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.restore();
      }
      ART.drawChest(ctx, ch, state.time, TILE, effZoom);
      ctx.restore();
    } else if (it.kind === 'b') {
      const b = it.obj, c = getStructDef(data, b.cardId), dropping = b.dropT !== undefined && b.dropT < b.dropDur;
      ctx.save(); if (it.bz) ctx.translate(0, -it.bz * ELEV_PX);
      if (dropping) {
        const dp = b.dropT / b.dropDur, ease = 1 - Math.pow(1 - dp, 3), liftY = (1 - ease) * 44, alpha = Math.min(1, dp * 1.45);
        ART.drawIsoPoly(ctx, b.gx, b.gy, b.w, b.h, b.owner === state.myId ? 'rgba(56,189,248,0.14)' : 'rgba(251,113,133,0.14)', b.owner === state.myId ? '#38bdf8' : '#fb7185', 1.2);
        ctx.save(); ctx.globalAlpha = alpha; ctx.translate(0, -liftY); ART.drawBuilding(ctx, b, c, effZoom); ctx.restore();
      } else {
        ART.drawBuilding(ctx, b, c, effZoom);
        const top = ART.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2), zOff = b.w >= 7 ? 56 : (b.w >= 5 ? 46 : (b.w >= 4 ? 36 : 28)), bw = b.cardId === 'crystal' ? 48 : 34;
        ctx.fillStyle = '#090d14'; ctx.fillRect(top.x - bw / 2, top.y - zOff - 6, bw, 3.5);
        ctx.fillStyle = b.cardId === 'crystal' ? '#38bdf8' : (b.owner === state.myId ? '#4ade80' : (state.coop && b.owner < 3 ? '#a78bfa' : '#fb7185'));
        ctx.fillRect(top.x - bw / 2, top.y - zOff - 6, bw * Math.max(0, b.hp / b.maxHp), 3.5);
        if (b.oh > 0) drawOverhealthBars(ctx, top.x - bw / 2, top.y - zOff - 6, 3.5, top.y - zOff - 9, bw, b.oh, 50);
        const hasUnitSpawn = c && c.bType === 'barracks' && c.unit;
        const hasCardSpawn = c && c.spawnCard && c.cardInterval > 0;
        if (hasUnitSpawn) {
          ctx.fillStyle = '#090d14'; ctx.fillRect(top.x - bw / 2, top.y - zOff - 2, bw, 2.5);
          ctx.fillStyle = '#f5c451'; ctx.fillRect(top.x - bw / 2, top.y - zOff - 2, bw * Math.min(1, b.timer / (c.interval || 9)), 2.5);
        }
        if (hasCardSpawn) {
          const cy = top.y - zOff + (hasUnitSpawn ? 1 : -2);
          ctx.fillStyle = '#090d14'; ctx.fillRect(top.x - bw / 2, cy, bw, 2.5);
          ctx.fillStyle = '#67e8f9'; ctx.fillRect(top.x - bw / 2, cy, bw * Math.min(1, (b.cardTimer || 0) / c.cardInterval), 2.5);
        }
      }
      ctx.restore();
    } else {
      const u = it.obj, rawDef = data.UNITS[u.unitId] || { r:9, sz:22 }, p = it.pt;
      const def = u.isBoss ? (rawDef._bossDef ||= { ...rawDef, sz: rawDef.sz * 3, r: Math.min(26, rawDef.r * 1.6) }) : rawDef;
      const dropping = u.dropT !== undefined && u.dropT < u.dropDur;
      if (state.selectedUnits.has(u.id)) {
        ctx.strokeStyle = u.order?.type === 'patrol' ? '#38bdf8' : '#4ade80'; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.ellipse(p.x, p.y + 2, def.r + 3, (def.r + 3) * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
      }
      if (dropping) {
        const dp = u.dropT / u.dropDur, ease = 1 - Math.pow(1 - dp, 3), liftY = (1 - ease) * 38, alpha = Math.min(1, dp * 1.45);
        ctx.save(); ctx.globalAlpha = alpha;
        ART.drawUnit(ctx, u, def, p.x, p.y - liftY, p.y);
        ctx.restore();
      } else {
        ART.drawUnit(ctx, u, def, p.x, p.y);
        drawOrbits(ctx, data, state, u, def, p);
        drawBooms(ctx, state, u, p);
        if (u.isBoss || u.hp < u.maxHp || u.oh > 0 || u.ups?.length || def.titan || def.flying) {
          const w = u.isBoss ? 52 : (def.r * 2 + 2), barH = u.isBoss ? 4.5 : 3, barX = p.x - w / 2;
          const hpY = p.y - (u.unitId === 'airship' ? def.sz * 1.06 : def.sz * (u.isBoss ? 0.72 : 0.95));
          ctx.fillStyle = '#090d14'; ctx.fillRect(barX, hpY, w, barH);
          ctx.fillStyle = u.owner === 3 ? (u.isWave ? '#fb7185' : '#f5c451') : (u.owner === state.myId ? '#4ade80' : (state.coop && u.owner < 3 ? '#a78bfa' : '#fb7185'));
          ctx.fillRect(barX, hpY, w * Math.max(0, u.hp / u.maxHp), barH);
          if (u.isBoss) { ctx.strokeStyle = '#f5c451'; ctx.lineWidth = 1; ctx.strokeRect(barX, hpY, w, barH); }
       if (u.ups?.length) {
            const gap = 0, step = barH + gap, cols = Math.max(1, Math.floor((w + gap) / step));
            const ohOffset = u.oh > 0 ? 1 + Math.min(6, Math.ceil(u.oh / 25)) * 2.1 : 0;
            u.ups.forEach((id, i) => {
              const sx = barX + (i % cols) * step;
              const sy = hpY - 1 - barH - ohOffset - Math.floor(i / cols) * step;
              ctx.fillStyle = '#090d14'; ctx.fillRect(sx, sy, barH, barH);
              ctx.fillStyle = RARITY[data.UPGRADES[id]?.rarity] || RARITY.common;
              ctx.fillRect(sx + 0.5, sy + 0.5, barH - 1, barH - 1);
            });
          }
          if (u.oh > 0) drawOverhealthBars(ctx, barX, hpY, barH, hpY - 2.5, w, u.oh, 25);
        }
      }
    }
  }
  drawSparkles(ctx, state, ART, visChunks, cam, vw, vh);

  if (dragCard && dragCard.mode === 'play' && data.CARDS[dragCard.id] && mouse.gx >= 0 && mouse.gx < state.cols && mouse.gy >= 0 && mouse.gy < state.rows) {
    const c = data.CARDS[dragCard.id];
    const hovB = getBldgAt(state, mouse.gx, mouse.gy);
    const burnB = (hovB && hovB.owner === state.myId && getStructDef(data, hovB.cardId)?.cardBurner) ? hovB : null;

    if (burnB) {
      const bz = getHeight(state, burnB.gx, burnB.gy);
      ctx.save(); if (bz) ctx.translate(0, -bz * ELEV_PX);
      ART.drawIsoPoly(ctx, burnB.gx, burnB.gy, burnB.w, burnB.h, 'rgba(251, 146, 60, 0.38)', '#fb923c', 2.5);
      ctx.restore();
    } else if (c.kind === 'building') {
      for (const b of state.buildings) if (b.owner !== state.myId) {
        const bz = getHeight(state, b.gx, b.gy);
        ctx.save(); if (bz) ctx.translate(0, -bz * ELEV_PX);
        ART.drawIsoPoly(ctx, b.gx - 4, b.gy - 4, b.w + 8, b.h + 8, 'rgba(251,113,133,0.10)', null);
        ctx.restore();
      }
      const sId = c.structure || dragCard.id, sc = getStructDef(data, sId) || c, rot = dragCard.rot ? 1 : 0;
      const w = (rot ? sc.h : sc.w) || 2, h = (rot ? sc.w : sc.h) || 2;
      const gx = Math.floor(mouse.wx / TILE - (w - 1) / 2), gy = Math.floor(mouse.wy / TILE - (h - 1) / 2);
      const chk = canPlace(data, state, state.myId, sId, gx, gy, rot);
      const offVeinMine = chk.ok && (sc.veinHalf || sId === 'mine') && !mineOnVein(state, { gx, gy, w, h });
      const gz = chk.ok ? chk.targetH : (state.land[gy]?.[gx] ? getHeight(state, gx, gy) : getHeight(state, mouse.gx, mouse.gy));
      if (dragCard.showRotateHint) {
        const cPt = isoPos(gx + w / 2, gy + h / 2, gz), sPt = isoPos(gx + w, gy + h, gz);
        rotHintPos = { x: (cPt.x - cam.x) * cam.zoom, y: (sPt.y - cam.y) * cam.zoom + 12 };
      }
      ctx.save(); if (gz) ctx.translate(0, -gz * ELEV_PX);
      ctx.save();
      ctx.globalAlpha = chk.ok ? 0.58 : 0.28;
      ART.drawBuilding(ctx, { owner: state.myId, cardId: sId, gx, gy, w, h, rot }, sc, effZoom);
      ctx.restore();
      ART.drawIsoPoly(ctx, gx, gy, w, h, !chk.ok ? 'rgba(251,113,133,0.34)' : (offVeinMine ? 'rgba(245,196,81,0.28)' : 'rgba(103,232,249,0.24)'), !chk.ok ? '#fb7185' : (offVeinMine ? '#f5c451' : '#67e8f9'), 2);
      if ((sc.adjGold || sc.adjDmg || sc.adjArmor || sc.adjSpawn) > 0 || ['forge','clockwork','windmill','sanctum'].includes(sId)) {
        ART.drawIsoPoly(ctx, gx - 2, gy - 2, w + 4, h + 4, null, 'rgba(74,222,128,0.65)', 1.5);
      }
      ctx.restore();
      if ((sc.adjGold || sc.adjDmg || sc.adjArmor || sc.adjSpawn) > 0) {
        for (const ob of state.buildings) {
          if (ob.owner !== state.myId) continue;
          if (!(gx <= ob.gx + ob.w + 1 && gx + w - 1 >= ob.gx - 2 && gy <= ob.gy + ob.h + 1 && gy + h - 1 >= ob.gy - 2)) continue;
          const oDef = getStructDef(data, ob.cardId), tags = [];
          if (sc.adjGold > 0 && oDef?.bType === 'econ') tags.push(`+${Math.round(sc.adjGold * 100)}% Gold`);
          if (sc.adjSpawn > 0 && oDef?.bType === 'barracks') tags.push(`+${Math.round(sc.adjSpawn * 100)}% Spawn`);
          if (sc.adjDmg > 0 && (oDef?.bType === 'barracks' || oDef?.range > 0)) tags.push(`+${Math.round(sc.adjDmg * 100)}% DMG`);
          if (sc.adjArmor > 0 && oDef?.bType === 'barracks') tags.push(`+${sc.adjArmor} Armor`);
          if (!tags.length) continue;
          const oz = getHeight(state, ob.gx, ob.gy), op = isoPos(ob.gx + ob.w / 2, ob.gy + ob.h / 2, oz);
          ctx.save();
          ctx.holdText?.(true);
          ctx.font = 'bold 9px "Quantico", monospace'; ctx.textAlign = 'center';
          ctx.fillStyle = '#060a0d'; ctx.fillText(tags.join(' '), Math.round(op.x + 1), Math.round(op.y - 31));
          ctx.fillStyle = '#4ade80'; ctx.fillText(tags.join(' '), Math.round(op.x), Math.round(op.y - 32));
          ctx.holdText?.(false);
          ctx.restore();
        }
      }
    } else {
      const badUnit = c.kind === 'unit' && !data.UNITS[c.unit]?.flying && !findOpenSpot(state, mouse.wx, mouse.wy);
      const cb = c.kind === 'spell' ? getCardBuffs(data, state, state.myId, dragCard.id) : { dmg:0, rad:0 };
      const effRad = c.kind === 'spell'
        ? Math.min(260, (c.spawnDmgRad || c.radius || 90) + cb.rad)
        : (c.spawnDmgRad || c.radius || (c.spawnDmg > 0 || c.dmg > 0 ? 90 : 28));
      const gz = getHeight(state, mouse.gx, mouse.gy);
      ctx.save(); if (gz) ctx.translate(0, -gz * ELEV_PX);
      ART.drawIsoEllipse(ctx, mouse.wx / TILE, mouse.wy / TILE, effRad / TILE, badUnit || c.kind === 'spell' ? 'rgba(251,113,133,0.18)' : 'rgba(103,232,249,0.16)', badUnit || c.kind === 'spell' ? '#fb7185' : '#67e8f9');
      ctx.restore();
    }
  }

  // Earthshaper gem held over the map: the cubes it will move (red ones are skipped)
  const eg = state.earthDrag;
  if (eg?.over) {
    const [fill, line] = eg.kind === 'raise' ? ['rgba(74,222,128,0.32)', '#4ade80'] : ['rgba(179,102,255,0.34)', '#b366ff'];
    const cells = earthCells(state, eg.kind, mouse.wx, mouse.wy, eg.rot);
    cells.sort((a, b) => (a.col + a.row) - (b.col + b.row));
    for (const c of cells) {
      ctx.save(); if (c.z) ctx.translate(0, -c.z * ELEV_PX);
      ART.drawIsoPoly(ctx, c.col, c.row, 2, 2, c.ok ? fill : 'rgba(251,113,133,0.22)', c.ok ? line : '#fb7185', 1.5);
      ctx.restore();
    }
    if (eg.hint && cells.length) {
      const mids = cells.map(c => isoPos(c.col + 1, c.row + 1, c.z).x);
      const low = Math.max(...cells.map(c => isoPos(c.col + 2, c.row + 2, c.z).y));
      rotHintPos = { x: ((Math.min(...mids) + Math.max(...mids)) / 2 - cam.x) * cam.zoom, y: (low - cam.y) * cam.zoom + 12 };
    }
  }

  for (const p of state.projectiles) {
    const pt = isoPos(p.x / TILE, p.y / TILE, getHeight(state, Math.floor(p.x / TILE), Math.floor(p.y / TILE)));
    const rx = Math.min(200, p.pw || (p.splash ? 7 : 5)) * 0.55;
    const ry = Math.min(200, p.ph || (p.splash ? 7 : 3)) * 0.55;
    const cx = pt.x, cy = pt.y - 10 - (p.pz || 0);
    const color = (typeof p.color === 'string' && !/^\d+$/.test(p.color)) ? p.color : '#fde047';
    if (p.pw >= 10) { drawCubeCluster(ctx, cx, cy, rx, boomPalette(color), state.time); continue; }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx + rx, cy);
    ctx.lineTo(cx + rx * 0.5, cy + ry);
    ctx.lineTo(cx - rx * 0.5, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.lineTo(cx - rx * 0.5, cy - ry);
    ctx.lineTo(cx + rx * 0.5, cy - ry);
    ctx.closePath();
    ctx.fill();
  }
  for (const ef of state.effects) {
    const p = ef.t / ef.dur;
    if (ef.type === 'bolt') {
      const p1 = isoPos(ef.x1 / TILE, ef.y1 / TILE, getHeight(state, Math.floor(ef.x1 / TILE), Math.floor(ef.y1 / TILE)));
      const p2 = isoPos(ef.x2 / TILE, ef.y2 / TILE, getHeight(state, Math.floor(ef.x2 / TILE), Math.floor(ef.y2 / TILE)));
      if ((p1.x < x0 && p2.x < x0) || (p1.x > x1 && p2.x > x1) || (p1.y < y0 && p2.y < y0) || (p1.y > y1 && p2.y > y1)) continue;
      ctx.save(); ctx.globalAlpha = 1 - p;
      const y1p = p1.y - 12, y2p = p2.y - 12, segs = 4;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(p1.x, y1p);
      for (let s = 1; s < segs; s++) {
        const f = s / segs, j = Math.sin((ef.t * 45) + s * 9.7 + ef.x1) * 7;
        ctx.lineTo(p1.x + (p2.x - p1.x) * f + j, y1p + (y2p - y1p) * f - Math.abs(j) * 0.5);
      }
      ctx.lineTo(p2.x, y2p);
      ctx.strokeStyle = ef.color; ctx.lineWidth = 3.2; ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
      continue;
    }
    if (ef.type === 'pelt') {
      // tiny hexagons that start at staggered times, fall, then shrink away where they land
      ctx.save(); ctx.fillStyle = ef.color;
      for (let i = 0; i < 36; i++) {
        const age = ef.t - (i / 36) * 0.5; // seconds since this one appeared
        if (age < 0 || age > 0.24) continue;
        const a = i * 2.4 + ef.seed, d = Math.sqrt(((i * 13) % 36 + 0.5) / 36) * ef.rad;
        const wx = ef.x + Math.cos(a) * d, wy = ef.y + Math.sin(a) * d;
        const g = isoPos(wx / TILE, wy / TILE, getHeight(state, Math.floor(wx / TILE), Math.floor(wy / TILE)));
        const drop = 1 - Math.min(1, age / 0.16), r = 2.2 * (1 - Math.max(0, age - 0.16) / 0.1);
        const hx = g.x - drop * 16, hy = g.y - drop * 60;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const px = hx + Math.cos(k * Math.PI / 3) * r, py = hy + Math.sin(k * Math.PI / 3) * r;
          if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      continue;
    }
    if (ef.type === 'arrows') {
      ctx.save(); ctx.lineCap = 'round';
      for (let i = 0; i < 28; i++) {
        const a = i * 2.4 + ef.seed, d = Math.sqrt((i + 0.5) / 28) * ef.rad, f = (p - (i % 7) * 0.05) / 0.65;
        if (f < 0) continue;
        const wx = ef.x + Math.cos(a) * d, wy = ef.y + Math.sin(a) * d;
        const g = isoPos(wx / TILE, wy / TILE, getHeight(state, Math.floor(wx / TILE), Math.floor(wy / TILE)));
        const drop = 1 - Math.min(1, f), tx = g.x - drop * 30, ty = g.y - drop * 90;
        ctx.globalAlpha = f < 1 ? 1 : Math.max(0, 1 - (f - 1) * 2);
        ctx.beginPath(); ctx.moveTo(tx - 1.3, ty - 4); ctx.lineTo(tx, ty);
        ctx.strokeStyle = '#3b2a1a'; ctx.lineWidth = 0.7; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(tx - 1.3, ty - 4); ctx.lineTo(tx - 0.85, ty - 2.6);
        ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 1.2; ctx.stroke();
      }
      ctx.restore();
      continue;
    }
    const ez = ef.x !== undefined ? getHeight(state, Math.floor(ef.x / TILE), Math.floor(ef.y / TILE)) : 0;
    const pt = isoPos(ef.x / TILE, ef.y / TILE, ez);
    const pad = ef.type === 'ring' ? (ef.r || 2) * 32 : ef.type === 'beacon' ? 220 : ef.type === 'beam' ? 120 : ef.type === 'laser' ? 450 : ef.type === 'boom' ? ef.r * 48 + 90 : 90;
    if (pt.x < x0 - pad || pt.x > x1 + pad || pt.y < y0 - pad || pt.y > y1 + pad) continue;

    const isEcon = ef.type === 'rtxt' || (ef.type === 'text' && ECON_RE.test(ef.text));
    ctx.save(); ctx.globalAlpha = isEcon ? Math.max(0, Math.min(1, (1 - p) / 0.2)) : ef.type === 'dmg' ? Math.min(1, (1 - p) * 1.6) : (1 - p);
    if (ef.type === 'boom') {
      drawExplosion(ctx, ef, p, pt, ez);
    } else if (ef.type === 'beacon') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const wave = (p * 3) % 1;
      ctx.globalAlpha = (1 - wave) * (1 - p * 0.45) * 0.9;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 1.0 + wave * 5.4, null, '#fde047');
    } else if (ef.type === 'beam') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const shrink = 1 - p * 0.45, w = (ef.w || 10) * shrink, h = ef.h || 85;
      ctx.globalAlpha = (1 - p) * 0.45;
      ctx.fillStyle = ef.color || '#38bdf8';
      ctx.fillRect(Math.round(pt.x - w / 2), Math.round(pt.y - h), Math.max(1, Math.round(w)), h);
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.fillStyle = ef.core || '#e0f2fe';
      ctx.fillRect(Math.round(pt.x - w * 0.22), Math.round(pt.y - h), Math.max(1, Math.round(w * 0.44)), h);
      ctx.globalAlpha = (1 - p) * 0.75;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 0.75 * (0.6 + 0.5 * p), null, ef.core || '#a5f3fc');
    } else if (ef.type === 'laser') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const tx = pt.x, ty = pt.y - 10, sx = tx - 90, sy = ty - 420;
      const dx = tx - sx, dy = ty - sy, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, wOut = 7 * (1 - p * 0.7), wIn = 2.5 * (1 - p * 0.7);
      ctx.globalAlpha = (1 - p) * 0.78;
      ctx.fillStyle = ef.color || '#a855f7';
      ctx.beginPath();
      ctx.moveTo(sx + nx * wOut, sy + ny * wOut); ctx.lineTo(tx + nx * wOut * 0.7, ty + ny * wOut * 0.7);
      ctx.lineTo(tx - nx * wOut * 0.7, ty - ny * wOut * 0.7); ctx.lineTo(sx - nx * wOut, sy - ny * wOut);
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1 - p;
      ctx.fillStyle = ef.core || '#f5d0fe';
      ctx.beginPath();
      ctx.moveTo(sx + nx * wIn, sy + ny * wIn); ctx.lineTo(tx + nx * wIn * 0.6, ty + ny * wIn * 0.6);
      ctx.lineTo(tx - nx * wIn * 0.6, ty - ny * wIn * 0.6); ctx.lineTo(sx - nx * wIn, sy - ny * wIn);
      ctx.closePath(); ctx.fill();
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 0.9 * (1 - p * 0.5), ef.core || '#f5d0fe', null);
    } else if (ef.type === 'ring') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      if (ef.fill) {
        ctx.save(); ctx.globalAlpha = (1 - p) * (1 - p) * 0.55;
        ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, ef.r * (0.55 + 0.45 * Math.sqrt(p)), ef.fill, null);
        ctx.restore();
      }
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, ef.r * (0.4 + 0.6 * p), null, ef.color);
    } else if (ef.type === 'dust') {
      ctx.fillStyle = '#94a3b8'; ctx.beginPath(); ctx.arc(pt.x + ef.vx * ef.t, pt.y + ef.vy * ef.t, ef.r * (0.6 + p * 0.9), 0, Math.PI * 2); ctx.fill();
    } else if (ef.type === 'dmg') {
      ctx.holdText?.(true);
      drawPixelNum(ctx, ef.text, pt.x + ef.vx * ef.t + ((ef.scary && ef.big) ? Math.sin(ef.t * 60) * 1.1 : 0), pt.y - ef.z - (Math.sin(p * Math.PI) * 14 + p * 8), ef.big ? (ef.scary ? 1.55 : 1.45) : (ef.scary ? 1.25 : 1.1), ef.color);
      ctx.holdText?.(false);
    } else if (isEcon) {
      ef._jx ??= (Math.random() - 0.5) * 20;
      ef._jy ??= (Math.random() - 0.5) * 6;
      const lift = ef.type === 'rtxt' ? 26 + (ef.oy || 0) + ef.t * 18 : 28 + ef.t * 20;
      ctx.holdText?.(true);
      drawEconPopup(ctx, ef.text, ef.color, Math.round(pt.x + ef._jx), Math.round(pt.y - lift + ef._jy));
      ctx.holdText?.(false);
    } else {
      const tx = Math.round(pt.x), ty = Math.round(pt.y - 24 - ef.t * 20);
      ctx.font = '11px "Silkscreen", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#060a0d'; ctx.fillText(ef.text, tx + 1, ty + 1);
      ctx.fillStyle = ef.color; ctx.fillText(ef.text, tx, ty);
    }
    ctx.restore();
  }

  drawFog(ctx, cam, vw, vh);

  // hexagons for the selected building's attack range and healing radius
  const sel = selBldgId == null ? null : state.buildings.find(b => b.id === selBldgId);
  const sd = sel && getStructDef(data, sel.cardId);
  if (sd) {
    const z = getHeight(state, sel.gx, sel.gy);
    const hex = (reach, color) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3 - Math.PI / 4; // points face left and right on screen
        const p = isoPos((sel.x + Math.cos(a) * reach) / TILE, (sel.y + Math.sin(a) * reach) / TILE, z);
        ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y);
      }
      ctx.closePath();
      ctx.save();
      ctx.fillStyle = color; ctx.globalAlpha = 0.07; ctx.fill();
      ctx.strokeStyle = color; ctx.globalAlpha = 0.63; ctx.lineWidth = 2 / cam.zoom; ctx.stroke();
      ctx.restore();
    };
    if (sd.range > 0) hex(sd.range * (state.bonuses?.[sel.owner]?.range || 1), sel.owner === state.myId ? '#67e8f9' : '#fb7185');
    if (sd.healPerSec > 0) hex(sd.healRadius || 120, '#4ade80');
  }

  drawRallyPoints(ctx, data, state, cam, mouse, rally);

  if (state.coop) {
    const pc = getPartnerCam(state);
    if (pc) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        ctx[i ? 'lineTo' : 'moveTo'](pc.x + Math.cos(a) * 250, pc.y + Math.sin(a) * 125);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.15)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
      ctx.lineWidth = 2 / cam.zoom;
      ctx.stroke();
      ctx.restore();
    }
    for (const pg of state.pings || []) {
      const col = pg.owner === state.myId ? '#38bdf8' : '#a78bfa';
      const pz = getHeight(state, Math.floor(pg.x / TILE), Math.floor(pg.y / TILE));
      const pFrac = pg.t / pg.dur, wave = (pg.t * 1.8) % 1, fade = Math.min(1, (1 - pFrac) * 2.5);
      const pt = isoPos(pg.x / TILE, pg.y / TILE, pz);
      ctx.save();
      if (pz) ctx.translate(0, -pz * ELEV_PX);
      ctx.globalAlpha = (1 - wave) * fade * 0.9;
      ART.drawIsoEllipse(ctx, pg.x / TILE, pg.y / TILE, 0.8 + wave * 2.4, null, col);
      ctx.globalAlpha = fade;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - 12); ctx.lineTo(pt.x + 6, pt.y - 6);
      ctx.lineTo(pt.x, pt.y); ctx.lineTo(pt.x - 6, pt.y - 6);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  if (mouse.dragging && mouse.dragStart) {
    const x = Math.min(mouse.dragStart.ix, mouse.ix), y = Math.min(mouse.dragStart.iy, mouse.iy);
    ctx.fillStyle = 'rgba(74,222,128,0.14)'; ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 1.5 / cam.zoom;
    ctx.fillRect(x, y, Math.abs(mouse.ix - mouse.dragStart.ix), Math.abs(mouse.iy - mouse.dragStart.iy));
    ctx.strokeRect(x, y, Math.abs(mouse.ix - mouse.dragStart.ix), Math.abs(mouse.iy - mouse.dragStart.iy));
  }
  ctx.restore();

  if (rotHintPos) {
    const txt = 'Press SPACE to rotate';
    ctx.font = 'bold 12px "Quantico", monospace';
    const boxW = Math.ceil(ctx.measureText(txt).width) + 20, boxH = 24;
    const bx = Math.max(8, Math.min(viewW - boxW - 8, Math.round(rotHintPos.x - boxW / 2)));
    const by = Math.max(8, Math.min(viewH - boxH - 8, Math.round(rotHintPos.y)));
    ctx.fillStyle = 'rgba(14, 20, 36, 0.94)'; ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, boxW, boxH);
    ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(txt, bx + boxW / 2, by + 16);
  }

  if ((window.SHOW_TIPS !== false) && !state.towerBonus?.[state.myId] && state.mapTowers?.length) {
    const anchor = state.myId === 1 ? state.p1Start : state.p2Start;
    if (anchor) {
      let bestMt = null, bestD = Infinity;
      for (const mt of state.mapTowers) {
        const d = Math.hypot((mt.gx + mt.w / 2) - anchor.gx, (mt.gy + mt.h / 2) - anchor.gy);
        if (d < bestD) { bestD = d; bestMt = mt; }
      }
      if (bestMt) {
        const mz = getHeight(state, bestMt.gx, bestMt.gy);
        const mPt = isoPos(bestMt.gx + bestMt.w / 2, bestMt.gy + bestMt.h / 2, mz);
        const sx = (mPt.x - cam.x) * cam.zoom;
        const sy = (mPt.y - 68 - cam.y) * cam.zoom + Math.sin(state.time * 3.2) * 3.5;
        const msg = "Place a structure in a monument's zone of influence to gain a buff.";
        ctx.font = 'bold 11.5px "Quantico", monospace';
        const lines = [];
        let line = '';
        for (const w of msg.split(' ')) {
          const test = line ? `${line} ${w}` : w;
          if (ctx.measureText(test).width > 236 && line) { lines.push(line); line = w; }
          else line = test;
        }
        if (line) lines.push(line);
        const lineH = 15;
        const boxW = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + 20;
        const boxH = lines.length * lineH + 12;
        const bx = Math.max(8, Math.min(viewW - boxW - 8, Math.round(sx - boxW / 2)));
        const by = Math.max((window.TOP_INSET || 0) + 10, Math.min(viewH - boxH - 16, Math.round(sy - boxH)));
        const alpha = Math.min(1, state.time * 1.5);

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(14, 20, 36, 0.94)'; ctx.fillRect(bx, by, boxW, boxH);
        ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, boxW, boxH);
        if ((mPt.y - cam.y) * cam.zoom > by + boxH + 4) {
          const px = Math.max(bx + 10, Math.min(bx + boxW - 10, Math.round(sx)));
          ctx.fillStyle = '#67e8f9';
          ctx.beginPath(); ctx.moveTo(px - 6, by + boxH); ctx.lineTo(px + 6, by + boxH); ctx.lineTo(px, by + boxH + 7); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        lines.forEach((l, i) => ctx.fillText(l, bx + boxW / 2, by + 17 + i * lineH));
        ctx.restore();
      }
    }
  }

  drawCrystalAlerts(ctx, state, cam, viewW, viewH);
  drawCoopIndicators(ctx, state, cam, viewW, viewH);

  if (paused) {
    ctx.fillStyle = 'rgba(14,20,36,0.90)'; const py = 18 + (window.TOP_INSET || 0);
    ctx.fillRect(viewW / 2 - 90, py, 180, 34);
    ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(viewW / 2 - 90, py, 180, 34);
    ctx.fillStyle = '#67e8f9'; ctx.font = '22px "Jersey 10", monospace'; ctx.textAlign = 'center'; ctx.fillText('PAUSED', viewW / 2, py + 24);
  }
  if (lastErr) {
    ctx.fillStyle = 'rgba(127,29,29,0.9)'; ctx.fillRect(16, 16 + (window.TOP_INSET || 0), 540, 28);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px monospace'; ctx.textAlign = 'left'; ctx.fillText('ERR: ' + lastErr, 24, 34 + (window.TOP_INSET || 0));
  }
}

const RALLY_COLOR = '#99FCFF', RALLY_HOLD_MS = 1000, RALLY_FADE_MS = 500;

// Line from the tile under a building, starting only where it clears the building's sprite
function drawRallyLine(ctx, data, state, cam, b, to) {
  const ART = window.ART, z = getHeight(state, b.gx, b.gy);
  const mid = isoPos(b.gx + b.w / 2, b.gy + b.h / 2, z), front = isoPos(b.gx + b.w, b.gy + b.h, z);
  const dx = to.x - mid.x, dy = to.y - mid.y, wide = (b.w + b.h) * (ART.ISO_W / 2);
  const aspect = ART.spriteAspect?.(getStructDef(data, b.cardId)?.sprite || b.cardId);
  const tall = aspect ? wide * 1.04 * aspect : front.y - mid.y + (b.w >= 4 ? 44 : 30);
  const top = mid.y - (front.y + 2 - tall); // sprite height above the tile centre
  const inTile = 1 / (Math.abs(dx) / (wide / 2) + Math.abs(dy) / Math.max(1, front.y - mid.y));
  const inSprite = Math.min(wide * 0.5 / Math.abs(dx), dy < 0 ? top / -dy : 0);
  const t = Math.max(inTile, inSprite);
  if (!(t < 1)) return; // the end is still on the building
  ctx.beginPath(); ctx.moveTo(mid.x + dx * t, mid.y + dy * t); ctx.lineTo(to.x, to.y);
  ctx.strokeStyle = RALLY_COLOR; ctx.lineWidth = 2 / cam.zoom; ctx.stroke();
}

function drawRallyHex(ctx, p) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx[i ? 'lineTo' : 'moveTo'](p.x + Math.cos(i * Math.PI / 3) * 6, p.y + Math.sin(i * Math.PI / 3) * 4);
  ctx.closePath();
  ctx.fillStyle = RALLY_COLOR; ctx.fill();

  // little flag floating just above the hexagon, gently bobbing
  const y = p.y - 6 + Math.sin(performance.now() / 300) * 1.5; // bottom of the pole
  ctx.fillRect(p.x - 0.5, y - 10, 1, 10); // pole
  ctx.beginPath();
  ctx.moveTo(p.x + 0.5, y - 10); ctx.lineTo(p.x + 8, y - 7.5); ctx.lineTo(p.x + 0.5, y - 5);
  ctx.closePath(); ctx.fill();
}

function drawRallyPoints(ctx, data, state, cam, mouse, rally) {
  if (!rally) return;
  const now = performance.now();
  for (const b of state.buildings) {
    if (b.owner !== state.myId) continue;
    if (b.id === rally.dragId) { // held on the cursor
      const to = { x: mouse.sx / cam.zoom + cam.x, y: mouse.sy / cam.zoom + cam.y };
      drawRallyLine(ctx, data, state, cam, b, to);
      drawRallyHex(ctx, to);
      continue;
    }
    const rp = b.rallyPoint;
    if (!rp) continue;
    const selected = b.id === rally.selId;
    const age = now - (rally.flash.get(b.id) ?? -Infinity);
    const alpha = selected ? 1 : Math.min(1, (RALLY_HOLD_MS + RALLY_FADE_MS - age) / RALLY_FADE_MS);
    if (!(alpha > 0)) continue;
    const gx = rp.x / TILE, gy = rp.y / TILE, p = isoPos(gx, gy, getHeight(state, Math.floor(gx), Math.floor(gy)));
    ctx.save();
    ctx.globalAlpha = alpha;
    if (selected) drawRallyLine(ctx, data, state, cam, b, p);
    drawRallyHex(ctx, p);
    ctx.restore();
  }
}

const ALERT_MS = 3000;
let alertState = null;
const crystalHp = new Map();

function drawCrystalAlerts(ctx, state, cam, viewW, viewH) {
  if (state.gameMode !== 'defense') return;
  if (alertState !== state) { alertState = state; crystalHp.clear(); }
  const now = performance.now(), top = (window.TOP_INSET || 0) + 48, bottom = viewH - (viewH > 500 ? 190 : 80);
  const cx = viewW / 2, cy = (top + bottom) / 2;
  for (const b of state.buildings) {
    if (b.cardId !== 'crystal') continue;
    const hp = b.hp + (b.oh || 0), seen = crystalHp.get(b.id) || { hp, until:0 };
    if (hp < seen.hp - 0.5) seen.until = now + ALERT_MS;
    seen.hp = hp; crystalHp.set(b.id, seen);
    if (now > seen.until) continue;
    const gx = b.gx + b.w / 2, gy = b.gy + b.h / 2, pt = isoPos(gx, gy, getHeight(state, Math.floor(gx), Math.floor(gy)));
    const sx = (pt.x - cam.x) * cam.zoom, sy = (pt.y - cam.y) * cam.zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const dx = sx - cx, dy = sy - cy;
    const k = Math.min((cx - 48) / Math.max(1, Math.abs(dx)), (bottom - top) / 2 / Math.max(1, Math.abs(dy)));
    const x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dy, dx), pulse = 1 + Math.sin(now / 130) * 0.08;
    const at = (ang, r) => [x + Math.cos(ang) * r * pulse, y + Math.sin(ang) * r * pulse];
    const shape = (pts) => {
      ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
      ctx.closePath(); ctx.fill();
    };
    ctx.save();
    ctx.fillStyle = '#dc2626';
    shape(Array.from({ length: 28 }, (_, i) => at(i / 28 * Math.PI * 2, 18)));
    shape([at(a, 36), at(a - 0.4, 23), at(a + 0.4, 23)]);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px "Quantico", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('!', x, y + 8);
    ctx.restore();
  }
}
let partnerCam = { state: null, x: 0, y: 0, t: 0 };
function getPartnerCam(state) {
  if (!state.coop) return null;
  const partnerId = state.myId === 1 ? 2 : 1, pv = state.views?.[partnerId];
  if (!pv || !(pv.w > 0) || !(pv.h > 0)) return null;
  const tx = pv.x + pv.w / 2, ty = pv.y + pv.h / 2, now = performance.now();
  if (partnerCam.state !== state) {
    partnerCam = { state, x: tx, y: ty, t: now };
  } else {
    const dt = Math.min(0.1, Math.max(0, (now - partnerCam.t) / 1000));
    partnerCam.t = now;
    const k = 1 - Math.exp(-dt * 10);
    partnerCam.x += (tx - partnerCam.x) * k;
    partnerCam.y += (ty - partnerCam.y) * k;
  }
  return { id: partnerId, x: partnerCam.x, y: partnerCam.y };
}

function drawCoopIndicators(ctx, state, cam, viewW, viewH) {
  if (!state.coop) return;
  const now = performance.now(), top = (window.TOP_INSET || 0) + 48, bottom = viewH - (viewH > 500 ? 190 : 80);
  const cx = viewW / 2, cy = (top + bottom) / 2;
  const shape = (pts) => {
    ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    ctx.closePath(); ctx.fill();
  };

  const pc = getPartnerCam(state);
  if (pc) {
    const label = `P${pc.id}`;
    const sx = (pc.x - cam.x) * cam.zoom, sy = (pc.y - cam.y) * cam.zoom;
    ctx.save();
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) {
      ctx.fillStyle = 'rgba(14, 20, 36, 0.90)';
      ctx.fillRect(Math.round(sx - 16), Math.round(sy - 11), 32, 22);
      ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(sx - 16), Math.round(sy - 11), 32, 22);
      ctx.fillStyle = '#ddd6fe'; ctx.font = 'bold 12px "Quantico", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, Math.round(sx), Math.round(sy + 1));
    } else {
      const dx = sx - cx, dy = sy - cy;
      const k = Math.min((cx - 48) / Math.max(1, Math.abs(dx)), (bottom - top) / 2 / Math.max(1, Math.abs(dy)));
      const x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dy, dx);
      const at = (ang, r) => [x + Math.cos(ang) * r, y + Math.sin(ang) * r];
      ctx.fillStyle = '#a78bfa';
      shape(Array.from({ length: 24 }, (_, i) => at(i / 24 * Math.PI * 2, 15)));
      shape([at(a, 28), at(a - 0.42, 19), at(a + 0.42, 19)]);
      ctx.fillStyle = '#091015'; ctx.font = 'bold 13px "Quantico", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 1);
    }
    ctx.restore();
  }

  for (const pg of state.pings || []) {
    if (pg.owner === state.myId) continue;
    const pz = getHeight(state, Math.floor(pg.x / TILE), Math.floor(pg.y / TILE));
    const pt = isoPos(pg.x / TILE, pg.y / TILE, pz);
    const sx = (pt.x - cam.x) * cam.zoom, sy = (pt.y - cam.y) * cam.zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const dx = sx - cx, dy = sy - cy;
    const k = Math.min((cx - 48) / Math.max(1, Math.abs(dx)), (bottom - top) / 2 / Math.max(1, Math.abs(dy)));
    const x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dy, dx), pulse = 1 + Math.sin(now / 110) * 0.08;
    const at = (ang, r) => [x + Math.cos(ang) * r * pulse, y + Math.sin(ang) * r * pulse];
    ctx.save();
    ctx.fillStyle = '#a78bfa';
    shape(Array.from({ length: 28 }, (_, i) => at(i / 28 * Math.PI * 2, 18)));
    shape([at(a, 36), at(a - 0.4, 23), at(a + 0.4, 23)]);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px "Quantico", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('!', x, y + 8);
    ctx.restore();
  }
}

function drawOrbits(ctx, data, state, u, def, p) {
  const up = unitDef(data, u) || def;
  const t = performance.now() / 1000, clock = state.pvpMode === 'guest' ? t : state.orbClock || 0;
  ctx.save();
  if (up.evolved) { // gold sparkle
    ctx.fillStyle = '#f5c451'; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 6 + u.walkPhase);
    ctx.fillRect(p.x + def.r - 1, p.y - def.sz * 0.8, 3, 9); ctx.fillRect(p.x + def.r - 4, p.y - def.sz * 0.8 + 3, 9, 3);
  }
  const home = isoPos(u.x / TILE, u.y / TILE);
  (up._orbits || []).forEach((o, r) => {
    const color = o.color === 'random' ? `hsl(${(t * 120 + r * 90) % 360},90%,65%)` : o.color;
    const spin = clock * (r % 2 ? -3 : 3), s = o.size / 10; // every other ring spins backwards
    for (let i = 0; i < o.n; i++) for (let k = o.burn ? 4 : 0; k >= 0; k--) {
      const a = spin + i * Math.PI * 2 / o.n - k * 0.16 * (r % 2 ? -1 : 1);
      const q = isoPos((u.x + Math.cos(a) * o.rad) / TILE, (u.y + Math.sin(a) * o.rad) / TILE);
      const x = p.x + q.x - home.x, y = p.y - 10 + q.y - home.y;
      ctx.globalAlpha = 1 - k * 0.2; ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x, y, (5 - k * 0.7) * s, 0, Math.PI * 2); ctx.fill();
      if (!k) { ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, y - 1, 2, 2); }
    }
  });
  ctx.restore();
}

function drawBooms(ctx, state, u, p) {
  if (!state.booms?.length) return;
  const now = state.pvpMode === 'guest' ? performance.now() / 1000 : state.orbClock || 0;
  const home = isoPos(u.x / TILE, u.y / TILE);
  ctx.save();
  for (const b of state.booms) {
    if (b.uid !== u.id || now - b.born >= 1.1) continue;
    const w = boomPos(b, u, now), q = isoPos(w.x / TILE, w.y / TILE);
    const x = p.x + q.x - home.x, y = p.y - 10 + q.y - home.y, s = b.o.size / 2;
    ctx.fillStyle = b.o.color === 'random' ? `hsl(${(now * 200) % 360},90%,65%)` : b.o.color;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = k * Math.PI / 3;
      const hx = x + Math.cos(ang) * s, hy = y + Math.sin(ang) * s;
      if (k) ctx.lineTo(hx, hy); else ctx.moveTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  if (state.pvpMode === 'guest') state.booms = state.booms.filter(b => now - b.born < 1.1);
}
