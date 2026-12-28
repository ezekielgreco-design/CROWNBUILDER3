// render.js — Isometric World Renderer, Elevation Sorting, 3x Bosses, Portals, Unit Drop-In, Props, Ghost Preview & Minimap
import { TILE, MAX_HEIGHT } from './data.js';
import { getStructDef, getCardBuffs, getHeight, getBldgAt, isoPos, canPlace, mineOnVein, findOpenSpot } from './sim.js';

// Flat fills only, so it works on the WebGL canvas: scorch, shockwave, fireball, debris, smoke
function drawExplosion(ctx, ef, p, pt, ez) {
  const ART = window.ART, ELEV_PX = ART.ELEV_PX || 7;
  const tx = ef.x / TILE, ty = ef.y / TILE, k = ef.r * 0.707;
  const rx = Math.abs(isoPos(tx + k, ty - k, 0).x - isoPos(tx, ty, 0).x);
  const rand = i => { const v = Math.sin(ef.seed + i * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const ry = Math.abs(isoPos(tx + k, ty + k, 0).y - isoPos(tx, ty, 0).y);
  const hex = (x, y, w, h) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(i * Math.PI / 3) * w, y + Math.sin(i * Math.PI / 3) * h);
    ctx.closePath();
  };
  const out = q => 1 - (1 - Math.min(1, q)) ** 3; // fast start, slow finish
  const dot = (x, y, r, color, alpha) => {
    if (r <= 0 || alpha <= 0) return;
    ctx.globalAlpha = Math.min(1, alpha); ctx.fillStyle = color;
    hex(x, y, r, r); ctx.fill();
  };

  // ground scorch and shockwave
  ctx.save(); if (ez) ctx.translate(0, -ez * ELEV_PX);
  ctx.globalAlpha = 0.35 * (1 - p);
  const g = isoPos(tx, ty, 0);
  ctx.fillStyle = '#1c1410'; hex(g.x, g.y, rx * 0.8, ry * 0.8); ctx.fill();
  if (p < 0.55) {
    ctx.globalAlpha = 1 - p / 0.55; ctx.lineWidth = 3;
    const s = 0.2 + 0.9 * out(p / 0.55);
    ctx.strokeStyle = ef.color; hex(g.x, g.y, rx * s, ry * s); ctx.stroke();
  }
  ctx.restore();

  // smoke
  if (p > 0.2) for (let i = 0; i < 9; i++) {
    const a = rand(i) * Math.PI * 2, d = rand(i + 20) * rx * 0.6, q = (p - 0.2) / 0.8;
    dot(pt.x + Math.cos(a) * d, pt.y + Math.sin(a) * d * 0.5 - q * (25 + rand(i + 40) * 30),
      rx * (0.12 + 0.14 * q), '#3f3f46', 0.6 * (1 - q) * Math.min(1, q * 4));
  }

  // fireball: coloured outer, yellow middle, white core
  if (p < 0.5) {
    const q = p / 0.5, grow = out(q * 1.8), fade = 1 - q * q;
    for (let i = 0; i < 11; i++) {
      const a = rand(i + 60) * Math.PI * 2, d = rand(i + 80) * rx * 0.55 * grow;
      const x = pt.x + Math.cos(a) * d, y = pt.y + Math.sin(a) * d * 0.5 - 8 - q * 18, r = rx * (0.18 + 0.16 * rand(i + 100)) * grow;
      dot(x, y, r, ef.color, 0.85 * fade);
      dot(x, y - r * 0.15, r * 0.55 * (1 - q), '#fde047', fade);
    }
    dot(pt.x, pt.y - 10, rx * 0.4 * grow * (1 - q), '#ffffff', fade);
  }

  // debris thrown up and out, falling back under gravity
  for (let i = 0; i < 18; i++) {
    const a = rand(i + 120) * Math.PI * 2, reach = rx * (0.5 + rand(i + 140) * 0.7);
    const q = Math.min(1, p / (0.6 + rand(i + 160) * 0.4));
    if (q >= 1) continue;
    const lift = Math.sin(q * Math.PI) * (18 + rand(i + 180) * 42), size = 2 + rand(i + 200) * 3;
    ctx.globalAlpha = 1 - q * q; ctx.fillStyle = i % 3 ? ef.color : '#fde047';
    hex(pt.x + Math.cos(a) * reach * out(q), pt.y + Math.sin(a) * reach * 0.5 * out(q) - lift, size * 0.75, size * 0.75); ctx.fill();
  }

  // opening flash
  if (p < 0.12) dot(pt.x, pt.y - 8, rx * 0.75, '#ffffff', 0.8 * (1 - p / 0.12));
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

// Econ popups ("+3 Gold", "-2 Wheat", "+45g!") swap the word for assets/<name>.png when it has loaded
const ECON_RE = /^([+-]\d+)(?: (Gold|Wheat|Stone|Lumber|Charge|Apples|Gems|Faith|Steel|Fire Shards|Ice Shards|Lightning Shards|Water Shards)|(g)!)$/;
function econIcon(text) {
  const m = ECON_RE.exec(text);
  const img = m && window.ART.getIcon?.(m[3] ? 'gold' : m[2].toLowerCase().replace(/ /g, '').replace(/s$/, ''));
  return img ? { num: m[1].replace('+', ''), img } : null;
}

// Costs: outlined white text. Gains: colored text. Centered on (x, y). Icon replaces the resource word when available.
// The outlined icon is built once per image, small, so a popup costs one cheap draw however big the file is
const ICON_PX = 8; // picture pixels per world pixel: sharp even fully zoomed in on a hi-dpi screen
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

  if (!isMinus) { // gains: colored text with a drop shadow
    ctx.fillStyle = '#060a0d'; ctx.fillText(label, left + 1, y + 1);
    ctx.fillStyle = color;
  } else { // costs: white with a dark outline; the fill covers the outline's inner half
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

const OH_COLS = ['#67e8f9', '#a5f3fc', '#e0f2fe', '#f5c451', '#fde047'];
function drawOverhealthBars(ctx, x, baseY, w, oh, step) {
  for (let rem = oh, tier = 0; rem > 0 && tier < 6; rem -= step, tier++) {
    const by = baseY - tier * 3;
    ctx.fillStyle = '#090d14';
    ctx.fillRect(x, by - 0.5, w, 2.5);
    ctx.fillStyle = OH_COLS[Math.min(tier, OH_COLS.length - 1)];
    ctx.fillRect(x, by, w * Math.min(1, rem / step), 2);
  }
}

function isoSort(items) {
  const n = items.length;
  for (let i = 0; i < n; i++) {
    const it = items[i];
    it.d = it.cx + it.cy + it.cz * 0.25;
    it.isBox = it.kind !== 'u' && it.kind !== 'ch';
  }
  items.sort((a, b) => {
    const da = a.d - b.d;
    return Math.abs(da) > 0.01 ? da : (a.cy - a.cx) - (b.cy - b.cx);
  });

  // Track box indices (buildings, terrain blocks, props, monuments, portals) so units
  // rely on plain depth sorting against each other and only run box tests against boxes.
  const boxIdx = [], boxPos = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    boxPos[i] = boxIdx.length;
    if (items[i].isBox) boxIdx.push(i);
  }
  const nb = boxIdx.length;
  if (nb === 0) return items;

  const vis = new Uint8Array(n), out = [];
  const isBehind = (b, a) =>
    (b.x2 <= a.x1 + 0.02 && b.y1 < a.y2 - 0.02 && b.z1 < a.z2 - 0.02) ||
    (b.y2 <= a.y1 + 0.02 && b.x1 < a.x2 - 0.02 && b.z1 < a.z2 - 0.02) ||
    (b.z2 <= a.z1 + 0.02 && b.x1 < a.x2 - 0.02 && b.y1 < a.y2 - 0.02);

  function visit(i) {
    if (vis[i]) return;
    vis[i] = 1;
    const a = items[i], ad = a.d;
    if (!a.isBox) {
      const bp = boxPos[i];
      for (let k = bp - 1; k >= 0; k--) {
        const j = boxIdx[k];
        if (ad - items[j].d > 14) break;
        if (!vis[j] && isBehind(items[j], a)) visit(j);
      }
      for (let k = bp; k < nb; k++) {
        const j = boxIdx[k];
        if (items[j].d - ad > 14) break;
        if (!vis[j] && isBehind(items[j], a)) visit(j);
      }
    } else {
      for (let j = i - 1; j >= 0 && ad - items[j].d <= 14; j--) {
        if (!vis[j] && isBehind(items[j], a)) visit(j);
      }
      for (let j = i + 1; j < n && items[j].d - ad <= 14; j++) {
        if (!vis[j] && isBehind(items[j], a)) visit(j);
      }
    }
    out.push(a);
  }
  for (let i = 0; i < n; i++) visit(i);
  return out;
}

const PX_FONT = {
  '0':['.##.','#..#','#..#','#..#','.##.'], '1':['.##.','#.#.','..#.','..#.','####'],
  '2':['###.','...#','.##.','#...','####'], '3':['###.','...#','.##.','...#','###.'],
  '4':['#..#','#..#','####','...#','...#'], '5':['####','#...','###.','...#','###.'],
  '6':['.###','#...','###.','#..#','.##.'], '7':['####','...#','..#.','.#..','.#..'],
  '8':['.##.','#..#','.##.','#..#','.##.'], '9':['.##.','#..#','.###','...#','###.'],
  '-':['....','....','###.','....','....'], '+':['....','..#.','.###','..#.','....']
};
function drawPixelNum(g, str, cx, cy, sz, col) {
  const totalW = str.length * 5 * sz - sz, x0 = cx - totalW / 2, y0 = cy - 2.5 * sz, pad = sz * 0.75;
  g.fillStyle = '#09050a';
  for (let i = 0; i < str.length; i++) {
    const gl = PX_FONT[str[i]]; if (!gl) continue;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) if (gl[r][c] === '#') g.fillRect(x0 + (i * 5 + c) * sz - pad, y0 + r * sz - pad, sz + pad * 2, sz + pad * 2);
  }
  g.fillStyle = col;
  for (let i = 0; i < str.length; i++) {
    const gl = PX_FONT[str[i]]; if (!gl) continue;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) if (gl[r][c] === '#') g.fillRect(x0 + (i * 5 + c) * sz, y0 + r * sz, sz, sz);
  }
}

// ---- Deep space behind the islands: pixel nebula and stars, painted once and then tiled ----
const SKY = 384, SKY_PX = 3;
let sky = null;
const rnd = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
function noise(x, y, cells, seed) { // wraps at the tile edge, so there are no seams
  const fx = x / SKY * cells, fy = y / SKY * cells, ix = Math.floor(fx), iy = Math.floor(fy);
  const sx = (fx - ix) ** 2 * (3 - 2 * (fx - ix)), sy = (fy - iy) ** 2 * (3 - 2 * (fy - iy));
  const at = (a, b) => rnd(a % cells + seed, b % cells + seed);
  return (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
}
function makeSky() {
  const dust = document.createElement('canvas'); dust.width = dust.height = SKY;
  const g = dust.getContext('2d');
  const near = d => Math.abs(d) > SKY / 2 ? SKY - Math.abs(d) : Math.abs(d); // wraps, so tiles join
  // faint clumps of dust: [x, y, radius, colour]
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
  for (let i = 0; i < 70; i++) dot(rnd(i, 1) * SKY, rnd(i, 2) * SKY, i); // loose dots
  for (let i = 70; i < 230; i++) { // dots gathered in the dust
    const [cx, cy, r] = clumps[i % clumps.length], a = rnd(i, 5) * Math.PI * 2, d = rnd(i, 6) * r * 0.8;
    dot(cx + Math.cos(a) * d, cy + Math.sin(a) * d, i);
  }
  return { dust };
}
// cross-shaped stars: [x, y, arm length, glow colour], in tile pixels
const BRIGHT = [[250,100,17,'#4a7ee0'], [128,44,9,'#4a7ee0'], [196,190,6,'#7fc4f0'], [316,176,5,'#4a7ee0'], [96,226,4,'#d8649c'],
  [293,268,4,'#f2a6cc'], [271,316,3,'#d8649c'], [80,62,3,'#4a7ee0'], [344,346,4,'#a84878'], [40,330,2,'#4a7ee0']];
function drawSpace(ctx, cam, viewW, viewH) {
  sky ||= makeSky();
  const U = SKY_PX, size = SKY * U, smooth = ctx.imageSmoothingEnabled, t = performance.now() / 1000;
  const wrap = v => ((Math.round(v) % size) + size) % size;
  ctx.imageSmoothingEnabled = false;
  const ox = wrap(-cam.x * cam.zoom * 0.06), oy = wrap(-cam.y * cam.zoom * 0.06);
  for (let x = ox - size; x < viewW; x += size) for (let y = oy - size; y < viewH; y += size) {
    ctx.drawImage(sky.dust, x, y, size, size);
    BRIGHT.forEach(([sx, sy, arm, col], i) => {
      const px = x + sx * U, py = y + sy * U, reach = arm * U;
      if (px < -reach || px > viewW + reach || py < -reach || py > viewH + reach) return;
      const pulse = 0.75 + 0.25 * Math.sin(t * (0.8 + rnd(i, 9)) + i * 2.1);
      ctx.fillStyle = col;
      for (let k = 1; k <= arm; k++) { // arms fade toward their tips; upright ones are longer
        ctx.globalAlpha = pulse * (1 - (k - 1) / arm);
        ctx.fillRect(px, py - k * U, U, U); ctx.fillRect(px, py + k * U, U, U);
        if (k <= arm * 0.65) { ctx.fillRect(px - k * U, py, U, U); ctx.fillRect(px + k * U, py, U, U); }
      }
      ctx.globalAlpha = pulse;
      if (arm > 8) { // the big one gets a fatter core and a pale blue ring
        ctx.fillStyle = '#a9d4ff';
        ctx.fillRect(px - 3 * U, py, 7 * U, U); ctx.fillRect(px, py - 3 * U, U, 7 * U);
        ctx.fillStyle = '#eef4ff';
        ctx.fillRect(px - 2 * U, py, 5 * U, U); ctx.fillRect(px, py - 2 * U, U, 5 * U); ctx.fillRect(px - U, py - U, 3 * U, 3 * U);
      } else {
        ctx.fillStyle = '#eef4ff'; ctx.fillRect(px, py, U, U);
      }
    });
  }
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = smooth;
}

// ---- Glints that blink on water ----
// water twinkles often; dry ground gets a much rarer one (share of tiles, cycles per second, lit part of a cycle)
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
    if (k > 0.33 && k < 0.66) ctx.fillRect(p.x - 0.5, p.y - 2, 1, 4); // brief cross at its brightest
  } else {
    // like a star: eases in, lingers while wavering a little, eases out
    const glow = Math.min(1, Math.min(k, 1 - k) * 4) * (0.75 + 0.25 * Math.sin(t * 7 + h * 500));
    ctx.globalAlpha = glow;
    ctx.fillRect(p.x - 1, p.y - 0.5, 2, 1);
    ctx.globalAlpha = glow * 0.45; // faint arms that stay with it
    ctx.fillRect(p.x - 0.5, p.y - 2, 1, 4);
  }
  ctx.globalAlpha = 1;
}

// edges over the void: extra glints on the white line, and motes that drift off it
const EDGES = [ // neighbour, the side's two corners, outward direction on screen
  [0, -1, 0, 0, 1, 0, 0.45, -0.89], [1, 0, 1, 0, 1, 1, 0.45, 0.89],
  [0, 1, 0, 1, 1, 1, -0.45, 0.89], [-1, 0, 0, 0, 0, 1, -0.45, -0.89]
];

function drawVoidSparks(ctx, state, elevPx, col, r, t) {
  if (!state.land[r]?.[col]) return;
  for (let i = 0; i < 4; i++) {
    const [nx, ny, ax, ay, bx, by, ox, oy] = EDGES[i];
    if (state.land[r + ny]?.[col + nx]) continue;
    const z = getHeight(state, col, r);
    // the two front sides have walls, so their edge is at the foot of the wall
    const drop = i === 1 || i === 2 ? Math.max(z < 3 ? 20 : 14, z * elevPx) : 0;
    const a = isoPos(col + ax, r + ay, z), b = isoPos(col + bx, r + by, z);
    drawGlints(ctx, t, col * 4 + i, r, a, b, drop, ox, oy);
    drawMotes(ctx, t, col * 4 + i, r, a, b, drop, ox, oy);
  }
}

const chance = n => { const v = Math.sin(n) * 43758.5453; return v - Math.floor(v); };

// glints land anywhere in a loose band around the edge, somewhere new each time
function drawGlints(ctx, t, ex, ey, a, b, drop, ox, oy) {
  const edge = ex * 269.5 + ey * 183.3, count = Math.floor(chance(edge) * 3); // 0 to 2 per side
  for (let n = 0; n < count; n++) {
    const own = edge + n * 61.3;
    const clock = t * (0.15 + chance(own + 1) * 0.2) + chance(own + 2), trip = Math.floor(clock), phase = (clock - trip) / 0.45;
    if (phase > 1) continue;
    const roll = k => chance(own + (trip % 997) * 23.17 + k);
    const u = roll(3), out = (roll(4) - 0.4) * 24; // from a little inside the edge to well outside it
    const x = a.x + (b.x - a.x) * u + ox * out + (roll(5) - 0.5) * 8;
    const y = a.y + (b.y - a.y) * u + drop + oy * out + (roll(6) - 0.5) * 8;
    const arm = 0.8 + roll(7);
    ctx.globalAlpha = Math.sin(phase * Math.PI) * (0.5 + roll(8) * 0.5);
    ctx.fillRect(x - arm, y - 0.5, arm * 2, 1);
    ctx.fillRect(x - 0.5, y - arm, 1, arm * 2);
  }
}

// each mote re-rolls its start, reach, size and drift every time it respawns, so no two trips match
function drawMotes(ctx, t, ex, ey, a, b, drop, ox, oy) {
  const edge = ex * 127.1 + ey * 311.7, count = Math.floor(chance(edge) * 4); // 0 to 3 per side
  for (let n = 0; n < count; n++) {
    const own = edge + n * 74.7;
    const clock = t * (0.08 + chance(own + 1) * 0.22) + chance(own + 2), trip = Math.floor(clock), life = clock - trip;
    const roll = k => chance(own + (trip % 997) * 19.19 + k);
    const u = roll(3), far = life * (8 + roll(4) ** 2 * 34); // mostly short hops, a few long ones
    const sway = Math.sin(life * (3 + roll(5) * 8) + roll(6) * 6.28) * (0.5 + roll(7) * 3.5) * life;
    const size = 0.8 + roll(8) ** 2 * 1.7;
    const out = far + (roll(11) - 0.5) * 12; // not every mote starts right on the line
    const x = a.x + (b.x - a.x) * u + ox * out - oy * sway;
    const y = a.y + (b.y - a.y) * u + drop + oy * out + ox * sway - life * life * roll(9) * 9; // some float upward
    ctx.globalAlpha = Math.sin(life * Math.PI) * (0.35 + roll(10) * 0.6);
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  }
}

function drawSparkles(ctx, state, ART, x0, y0, x1, y1) {
  const c = [ART.isoToGrid(x0, y0), ART.isoToGrid(x1, y0), ART.isoToGrid(x0, y1 + 40), ART.isoToGrid(x1, y1 + 40)];
  const range = (k, max) => [Math.max(0, Math.floor(Math.min(...c.map(p => p[k])))), Math.min(max - 1, Math.ceil(Math.max(...c.map(p => p[k]))))];
  const [gx0, gx1] = range('gx', state.cols), [gy0, gy1] = range('gy', state.rows), t = performance.now() / 1000;
  for (let r = gy0; r <= gy1; r++) for (let col = gx0; col <= gx1; col++) {
    drawTwinkle(ctx, state, col, r, t);
    ctx.fillStyle = '#e0fbff';
    drawVoidSparks(ctx, state, ART.ELEV_PX || 7, col, r, t);
  }
  ctx.globalAlpha = 1;
}

export function draw({ ctx, data, state, cam, viewW, viewH, dragCard, mouse, paused, lastErr }) {
  const ART = window.ART, ELEV_PX = ART.ELEV_PX || 7;
  const dpr = 1; // keep in step with resizeCanvas in game.js
  const vw = viewW / cam.zoom, vh = viewH / cam.zoom, effZoom = cam.zoom * dpr;
  if (window.SFX) window.SFX.setCamera(cam.x + vw / 2, cam.y + vh / 2, vw, vh);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#123757'; ctx.fillRect(0, 0, viewW, viewH);
  drawSpace(ctx, cam, viewW, viewH);

  let rotHintPos = null;
  ctx.save();
  ctx.scale(cam.zoom, cam.zoom); ctx.translate(-cam.x, -cam.y);
  // screen shake from the strongest live explosion
  let shake = 0;
  for (const ef of state.effects) {
    if (ef.type !== 'boom' || ef.owner !== state.myId || ef.t >= 0.25) continue;
    const c = isoPos(ef.x / TILE, ef.y / TILE, 0);
    if (Math.abs(c.x - cam.x - vw / 2) < vw && Math.abs(c.y - cam.y - vh / 2) < vh) shake = Math.max(shake, (1 - ef.t / 0.25) * ef.shake ?? Math.min(7, ef.r));
  }
  if (shake) ctx.translate(Math.sin(performance.now() * 0.09) * shake, Math.cos(performance.now() * 0.117) * shake);
  ART.drawTerrain(ctx, cam.x, cam.y, vw, vh);

  const x0 = cam.x - 110, x1 = cam.x + vw + 110, y0 = cam.y - 90, y1 = cam.y + vh + 140;
  const items = [];

  if (ART.drawElevBlock && state.heights) {
    const cA = ART.isoToGrid(x0, y0), cB = ART.isoToGrid(x1, y0), cC = ART.isoToGrid(x0, y1 + 60), cD = ART.isoToGrid(x1, y1 + 60);
    const gxMin = Math.max(0, (Math.floor(Math.min(cA.gx, cB.gx, cC.gx, cD.gx)) - 2) & ~1);
    const gxMax = Math.min(state.cols - 2, Math.ceil(Math.max(cA.gx, cB.gx, cC.gx, cD.gx)) + 2);
    const gyMin = Math.max(0, (Math.floor(Math.min(cA.gy, cB.gy, cC.gy, cD.gy)) - 2) & ~1);
    const gyMax = Math.min(state.rows - 2, Math.ceil(Math.max(cA.gy, cB.gy, cC.gy, cD.gy)) + 2);
    for (let r = gyMin; r <= gyMax; r += 2) for (let col = gxMin; col <= gxMax; col += 2) {
      if (!state.land[r]?.[col]) continue;
      const bz = state.heights[r][col];
      let needDyn = bz >= 3;
      if (!needDyn) {
        for (let dy = 0; dy <= 6 && !needDyn; dy += 2) {
          for (let dx = 0; dx <= 6; dx += 2) {
            if ((dx === 0 && dy === 0) || dx + dy > 10) continue;
            const rx = col - dx, ry = r - dy;
            if (rx >= 0 && ry >= 0 && state.land[ry]?.[rx] && state.heights[ry][rx] >= 3) {
              if (!state.land[ry + 2]?.[rx] || !state.land[ry]?.[rx + 2]) { needDyn = true; break; }
            }
          }
        }
      }
      if (needDyn) items.push({ kind:'eb', x1:col, y1:r, x2:col + 2, y2:r + 2, z1:0, z2:bz, cx:col + 1, cy:r + 1, cz:bz * 0.5, col, r });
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

  for (const it of isoSort(items)) {
    if (it.kind === 'eb') {
      ART.drawElevBlock(ctx, it.col, it.r, effZoom);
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
        if (b.oh > 0) drawOverhealthBars(ctx, top.x - bw / 2, top.y - zOff - 9, bw, b.oh, 50);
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
      const def = u.isBoss ? { ...rawDef, sz: rawDef.sz * 3, r: Math.min(26, rawDef.r * 1.6) } : rawDef;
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
        if (u.isBoss || u.hp < u.maxHp || u.oh > 0 || def.titan || def.flying) {
          const w = u.isBoss ? 52 : (def.r * 2 + 2);
          const hpY = p.y - (u.unitId === 'airship' ? def.sz * 1.06 : def.sz * (u.isBoss ? 0.72 : 0.95));
          ctx.fillStyle = '#090d14'; ctx.fillRect(p.x - w / 2, hpY, w, u.isBoss ? 4.5 : 3);
          ctx.fillStyle = u.owner === 3 ? (u.isWave ? '#fb7185' : '#f5c451') : (u.owner === state.myId ? '#4ade80' : (state.coop && u.owner < 3 ? '#a78bfa' : '#fb7185'));
          ctx.fillRect(p.x - w / 2, hpY, w * Math.max(0, u.hp / u.maxHp), u.isBoss ? 4.5 : 3);
          if (u.isBoss) { ctx.strokeStyle = '#f5c451'; ctx.lineWidth = 1; ctx.strokeRect(p.x - w / 2, hpY, w, 4.5); }
          if (u.oh > 0) drawOverhealthBars(ctx, p.x - w / 2, hpY - 2.5, w, u.oh, 25);
        }
      }
    }
  }
  // twinkles go over the finished scene: ground, walls, trees, buildings and units
  drawSparkles(ctx, state, ART, cam.x, cam.y, cam.x + vw, cam.y + vh);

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
    } else {
      const badUnit = c.kind === 'unit' && !data.UNITS[c.unit]?.flying && !findOpenSpot(state, mouse.wx, mouse.wy);
      const cb = c.kind === 'spell' ? getCardBuffs(data, state, state.myId, dragCard.id) : { dmg:0, rad:0 };
      const effRad = c.kind === 'spell' ? Math.min(260, (c.radius || 90) + cb.rad) : (c.radius || 28);
      const gz = getHeight(state, mouse.gx, mouse.gy);
      ctx.save(); if (gz) ctx.translate(0, -gz * ELEV_PX);
      ART.drawIsoEllipse(ctx, mouse.wx / TILE, mouse.wy / TILE, effRad / TILE, badUnit || c.kind === 'spell' ? 'rgba(251,113,133,0.18)' : 'rgba(103,232,249,0.16)', badUnit || c.kind === 'spell' ? '#fb7185' : '#67e8f9');
      ctx.restore();
    }
  }

  for (const p of state.projectiles) {
    const pt = isoPos(p.x / TILE, p.y / TILE, getHeight(state, Math.floor(p.x / TILE), Math.floor(p.y / TILE)));
    const rx = Math.min(24, p.pw || (p.splash ? 7 : 5)) * 0.55;
    const ry = Math.min(24, p.ph || (p.splash ? 7 : 3)) * 0.55;
    const cx = pt.x, cy = pt.y - 10;
    ctx.fillStyle = (typeof p.color === 'string' && !/^\d+$/.test(p.color)) ? p.color : '#fde047';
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
    if (ef.type === 'arrows') {
      ctx.save(); ctx.lineCap = 'round';
      for (let i = 0; i < 28; i++) {
        // scattered evenly over the circle, each starting at a slightly different moment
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
    const pad = ef.type === 'ring' ? (ef.r || 2) * 32 : ef.type === 'beacon' ? 220 : ef.type === 'boom' ? ef.r * 48 + 90 : 90;
    if (pt.x < x0 - pad || pt.x > x1 + pad || pt.y < y0 - pad || pt.y > y1 + pad) continue;

    // Econ popups stay solid for 80% of their life, then fade over the last 20%
    const isEcon = ef.type === 'rtxt' || (ef.type === 'text' && ECON_RE.test(ef.text));
    ctx.save(); ctx.globalAlpha = isEcon ? Math.max(0, Math.min(1, (1 - p) / 0.2)) : ef.type === 'dmg' ? Math.min(1, (1 - p) * 1.6) : (1 - p);
    if (ef.type === 'boom') {
      drawExplosion(ctx, ef, p, pt, ez);
    } else if (ef.type === 'beacon') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const wave = (p * 3) % 1;
      ctx.globalAlpha = (1 - wave) * (1 - p * 0.45) * 0.9;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 1.0 + wave * 5.4, null, '#fde047');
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
      // random offset picked once per popup, so it doesn't shake while rising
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
    ctx.fillStyle = 'rgba(14, 23, 29, 0.94)'; ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, boxW, boxH);
    ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(txt, bx + boxW / 2, by + 16);
  }

if (state.time < 10 && !state.towerBonus?.[state.myId] && state.mapTowers?.length) {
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
        const alpha = state.time > 9 ? Math.max(0, 10 - state.time) : 1;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(14, 23, 29, 0.94)'; ctx.fillRect(bx, by, boxW, boxH);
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

  if (paused) {
    ctx.fillStyle = 'rgba(10,17,22,0.82)'; const py = 18 + (window.TOP_INSET || 0);
    ctx.fillRect(viewW / 2 - 90, py, 180, 34);
    ctx.strokeStyle = '#f5c451'; ctx.lineWidth = 2; ctx.strokeRect(viewW / 2 - 90, py, 180, 34);
    ctx.fillStyle = '#f5c451'; ctx.font = '22px "Jersey 10", monospace'; ctx.textAlign = 'center'; ctx.fillText('PAUSED', viewW / 2, py + 24);
  }
  if (lastErr) {
    ctx.fillStyle = 'rgba(127,29,29,0.9)'; ctx.fillRect(16, 16 + (window.TOP_INSET || 0), 540, 28);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px monospace'; ctx.textAlign = 'left'; ctx.fillText('ERR: ' + lastErr, 24, 34 + (window.TOP_INSET || 0));
  }
}
// ---- Endless: point at off-screen Crystals that are taking damage ----
const ALERT_MS = 3000;
let alertState = null;
const crystalHp = new Map(); // id -> { hp, until }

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
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue; // on screen already
    // slide the badge from the middle toward the Crystal until it meets the margin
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
    shape([at(a, 36), at(a - 0.4, 23), at(a + 0.4, 23)]); // the delta
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px "Quantico", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('!', x, y + 8);
    ctx.restore();
  }
}
