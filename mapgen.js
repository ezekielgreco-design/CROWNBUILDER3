// mapgen.js — Symmetrical Procedural Map, Defense Crystal Layout, Portal Terrain Builder & Destructible Props
import { TILE, PROP_DEFS } from './data.js';

export function mulberry32(a) {
  return function() {
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 'classic' keeps its id so old saves still load; players see it as Shattered
export const MAP_TYPES = { lanes:'Three lanes', classic:'Shattered', ring:'Ring', twin:'Twin continents', forest:'Dense forest', badlands:'Badlands', isles:'Archipelago', split:'Two islands' };
// Of random maps, Three lanes is 40%, Two islands is 3% (PvP skirmish only) and the rest share what's left. Comes from the seed, so a seed always gives the same map.
export function pickMapType(seed, allowSplit = false) {
  const r = mulberry32(seed ^ 0x51ed270b)();
  const others = Object.keys(MAP_TYPES).filter(k => k !== 'lanes' && k !== 'split');
  if (r < 0.4) return 'lanes';
  const splitShare = allowSplit ? 0.03 : 0;
  if (r < 0.4 + splitShare) return 'split';
  return others[Math.min(others.length - 1, Math.floor((r - 0.4 - splitShare) / (0.6 - splitShare) * others.length))];
}

export function generateProceduralMap(seed, COLS = 262, ROWS = 216, gameMode = 'skirmish', type = 'classic') {
  const rng = mulberry32(seed | 0);
  const MC = 4, OX = 4, OY = 2;
  const MW = Math.max(40, Math.floor((COLS - 10) / MC));
  const MH = Math.max(30, Math.floor((ROWS - 4) / MC));
  const sx = MW / 90, sy = MH / 60, area = sx * sy;

  const mLand = Array.from({ length: MH }, () => Array(MW).fill(false));
  const mHeight = Array.from({ length: MH }, () => Array(MW).fill(2));
  const mDepth = Array.from({ length: MH }, () => Array(MW).fill(2));

  const land = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const rocks = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const water = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const roads = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const heights = Array.from({ length: ROWS }, () => Array(COLS).fill(2));
  const depths = Array.from({ length: ROWS }, () => Array(COLS).fill(2));

  const makeSymNoise = (cell) => {
    const gw = Math.ceil(MW / cell) + 2, gh = Math.ceil(MH / cell) + 2;
    const g = Array.from({ length: gh }, () => Array.from({ length: gw }, () => rng()));
    const sample = (x, y) => {
      const fx = x / cell, fy = y / cell, ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy, ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
      const a = g[iy][ix] * (1 - ux) + g[iy][ix + 1] * ux;
      const b = g[iy + 1][ix] * (1 - ux) + g[iy + 1][ix + 1] * ux;
      return a * (1 - uy) + b * uy;
    };
    return (x, y) => 0.5 * (sample(x, y) + sample(MW - 1 - x, MH - 1 - y));
  };

  const nLow = makeSymNoise(11), nMid = makeSymNoise(5), nElev = makeSymNoise(8);
  const symNoise = (x, y) => nLow(x, y) * 0.68 + nMid(x, y) * 0.32;

  const setMSym = (mx, my, h = 2, d = 2) => {
    for (const [x, y] of [[mx, my], [MW - 1 - mx, MH - 1 - my]]) {
      if (x >= 1 && x < MW - 1 && y >= 1 && y < MH - 1) { mLand[y][x] = true; mHeight[y][x] = h; mDepth[y][x] = d; }
    }
  };
  const stampMRect = (cx, cy, rx, ry, h = 2) => {
    for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) setMSym(x, y, h, 2 + Math.floor(rng() * 3));
  };

  const arch = Math.floor(rng() * 4), highVoid = rng() < 0.22;
  const voidThresh = highVoid ? (0.50 + rng() * 0.06) : (arch === 0 ? 0.32 : arch === 1 ? 0.36 : arch === 2 ? 0.40 : 0.43) + rng() * 0.05;
  let b1x = gameMode === 'defense' ? Math.round(15 * sx) : (Math.round(12 * sx) + Math.floor(rng() * Math.max(4, Math.round(7 * sx))));
  let b1y = gameMode === 'defense' ? Math.round(MH / 2) : (Math.round(14 * sy) + Math.floor(rng() * Math.max(10, Math.round(32 * sy))));

  const classic = type === 'classic', midX = (MW - 1) / 2, midY = (MH - 1) / 2;
  const ringX = midX - 11, ringY = midY - 7;
  if (!classic && gameMode !== 'defense') {
    b1x = type === 'ring' ? Math.round(midX - ringX) : 13;
    b1y = Math.round(midY);
  }

  if (classic) for (let y = 2; y < MH - 2; y++) for (let x = 2; x < MW - 2; x++) {
    const nx = Math.abs(x - MW / 2) / (MW * 0.48), ny = Math.abs(y - MH / 2) / (MH * 0.48);
    const edgeFalloff = Math.max(0, (nx * nx + ny * ny - 0.72) * 0.55);
    let score = symNoise(x, y) - edgeFalloff;
    if (arch === 1) { const dc = Math.hypot((x - MW / 2) / (16 * sx), (y - MH / 2) / (13 * sy)); if (dc < 1.1) score += (1.1 - dc) * 0.25; }
    else if (arch === 2) score += (nMid(x, y) - 0.5) * 0.14;
    if (score >= voidThresh) setMSym(x, y, 2, 1 + Math.floor(rng() * 3));
  }

  stampMRect(b1x, b1y, 4, 4, 2);

  // In Defense mode, stamp 3 wide-spread Crystal sanctuaries on the West side + connecting paths
  const crystalMacroSpots = gameMode === 'defense'
    ? [[Math.round(12 * sx), Math.round(10 * sy)], [Math.round(16 * sx), Math.round(MH / 2)], [Math.round(12 * sx), MH - Math.round(10 * sy)]]
    : [];
  for (const [cx, cy] of crystalMacroSpots) stampMRect(cx, cy, 4, 4, 2);

  const roadPts = [];
  const carveCorridor = (x0, y0, x1, y1, amp, ph, rad) => {
    const steps = 40, pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = Math.round(x0 + (x1 - x0) * t);
      const cy = Math.round(y0 + (y1 - y0) * t + Math.sin(t * Math.PI * 2 + ph) * amp * Math.sin(t * Math.PI));
      pts.push([cx, cy]);
      for (let oy = -rad; oy <= rad; oy++) for (let ox = -rad; ox <= rad; ox++) {
        if (Math.abs(ox) + Math.abs(oy) <= rad + 1) setMSym(cx + ox, cy + oy, 2, 2 + Math.floor(rng() * 2));
      }
    }
    roadPts.push(pts);
  };

  if (gameMode === 'defense') {
    carveCorridor(crystalMacroSpots[0][0], crystalMacroSpots[0][1], crystalMacroSpots[1][0], crystalMacroSpots[1][1], 1.5, rng() * 6, 2);
    carveCorridor(crystalMacroSpots[1][0], crystalMacroSpots[1][1], crystalMacroSpots[2][0], crystalMacroSpots[2][1], 1.5, rng() * 6, 2);
  }
  // ragged-edged oval; setMSym gives every shape its mirror image
  const blob = (cx, cy, rx, ry) => {
    for (let y = Math.floor(cy - ry - 2); y <= cy + ry + 2; y++) for (let x = Math.floor(cx - rx - 2); x <= cx + rx + 2; x++)
      if (Math.hypot((x - cx) / rx, (y - cy) / ry) <= 1 + (symNoise(Math.max(0, Math.min(MW - 1, x)), Math.max(0, Math.min(MH - 1, y))) - 0.5) * 0.5) setMSym(x, y, 2, 1 + Math.floor(rng() * 3));
  };
  const path = (pts, amp, rad) => {
    for (let i = 1; i < pts.length; i++) carveCorridor(...pts[i - 1].map(Math.round), ...pts[i].map(Math.round), amp, rng() * 6, rad);
  };
  const islands = [];
  if (classic) {
  const wpTopY = Math.round(9 * sy) + Math.floor(rng() * Math.max(4, Math.round(10 * sy))), wpMidY = Math.round(MH / 2 + (rng() - 0.5) * 14 * sy);
  const wpMidX = Math.round(MW * (0.36 + rng() * 0.12)), laneW = highVoid ? 2 : 3;
  carveCorridor(b1x, b1y, wpMidX, wpTopY, 2.5, rng() * 6, laneW);
  carveCorridor(wpMidX, wpTopY, MW - 1 - b1x, MH - 1 - b1y, 2.8, rng() * 6, laneW);
  carveCorridor(b1x, b1y, Math.floor(MW / 2), wpMidY, 3.2, rng() * 6, laneW);
  carveCorridor(wpMidX, wpTopY + 2, wpMidX + Math.floor((rng() - 0.5) * 8), MH - 1 - wpTopY - 2, 2.0, rng() * 6, 2);

  for (let tries = 0; tries < 60 && islands.length < 2; tries++) {
    const ix = Math.round(16 * sx) + Math.floor(rng() * Math.max(8, Math.round(30 * sx))), iy = Math.round(7 * sy) + Math.floor(rng() * Math.max(8, MH - Math.round(14 * sy)));
    let clear = true;
    for (let y = iy - 5; y <= iy + 5 && clear; y++) for (let x = ix - 5; x <= ix + 5; x++) {
      if (y < 2 || y >= MH - 2 || x < 2 || x >= MW - 2 || mLand[y]?.[x]) { clear = false; break; }
    }
    if (!clear) continue;
    stampMRect(ix, iy, 2 + Math.floor(rng() * 2), 2, 2);
    islands.push({ mx: ix, my: iy }, { mx: MW - 1 - ix, my: MH - 1 - iy });
  }
  } else {
    const base = [b1x, b1y], foe = [MW - 1 - b1x, MH - 1 - b1y];
    if (type !== 'split') blob(b1x, b1y, ...(type === 'isles' ? [7, 7] : [8, 9]));
    if (type === 'lanes') {
      // the top lane mirrors into the bottom one
      path([base, [17, 8], [MW - 18, 8], foe], 0.8, 3);
      path([base, foe], 1, 3);
      blob(midX, 8, 7, 7);
    } else if (type === 'ring') {
      const arc = Array.from({ length:17 }, (_, i) => { const a = Math.PI * (1 + i / 16); return [midX + Math.cos(a) * ringX, midY + Math.sin(a) * ringY]; });
      path(arc, 0, 4);
      for (const i of [4, 8, 12]) blob(...arc[i], 7, 6);
    } else if (type === 'twin') {
      const cx = MW * 0.23, y = MH * 0.27;
      blob(cx, midY, MW * 0.19, MH * 0.41);
      path([[MW * 0.32, y], [MW - 1 - MW * 0.32, y]], 0, 2); // one bridge, mirrored into two
      path([base, [MW * 0.32, y]], 1.5, 2);
      path([base, [MW * 0.32, MH - 1 - y]], 1.5, 2);
    } else if (type === 'isles') {
      // linked islands, drawn once and mirrored: home -> two outer isles -> the middle one
      const top = [25, 10], bot = [25, MH - 11];
      for (const [x, y] of [top, bot]) { blob(x, y, 6, 6); path([base, [x, y]], 0.8, 1); path([[x, y], [midX, midY]], 0.8, 1); }
      blob(midX, midY, 6, 6);
      // no bridge to these: Raise ground to reach them
      blob(midX, 7, 4, 4);
      blob(8, 7, 5, 4);
    } else if (type === 'split') {
      // one island each and open void between: nothing on foot gets across
      const cx = MW * 0.23;
      for (let y = 2; y < MH - 2; y++) for (let x = 2; x < midX - 4; x++)
        if (Math.hypot((x - cx) / (MW * 0.2), (y - midY) / (MH * 0.42)) <= 1 + (symNoise(x, y) - 0.5) * 0.5) setMSym(x, y, 2, 1 + Math.floor(rng() * 3));
    } else if (type === 'badlands') {
      blob(midX, midY, MW * 0.46, MH * 0.46);
      path([base, [MW * 0.3, 11], [midX, midY], foe], 3, 1);
    } else { // forest: one big landmass with three trails
      blob(midX, midY, MW * 0.46, MH * 0.46);
      path([base, foe], 5, 1);
      path([base, [MW * 0.3, 9], [midX, MH * 0.3], foe], 2, 1);
    }
  }

  const compId = Array.from({ length: MH }, () => Array(MW).fill(-1)), compCells = [];
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    if (!mLand[y][x] || compId[y][x] !== -1) continue;
    const cid = compCells.length, q = [[x, y]]; compId[y][x] = cid;
    for (let qi = 0; qi < q.length; qi++) {
      const [cx, cy] = q[qi];
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && nx < MW && ny >= 0 && ny < MH && mLand[ny][nx] && compId[ny][nx] === -1) { compId[ny][nx] = cid; q.push([nx, ny]); }
      }
    }
    compCells.push(q);
  }
  const p1Cid = compId[b1y][b1x], p2Cid = compId[MH - 1 - b1y][MW - 1 - b1x];
  for (let cid = 0; cid < compCells.length; cid++) {
    if (cid !== p1Cid && cid !== p2Cid && compCells[cid].length < 20) {
      for (const [cx, cy] of compCells[cid]) mLand[cy][cx] = false;
    }
  }

  const nearCrystalMacro = (x, y) => crystalMacroSpots.some(([cx, cy]) => Math.hypot(x - cx, y - cy) < 6);
  const elevThresh = 0.62 + rng() * 0.08;
  for (let y = 2; y < MH - 2; y++) for (let x = 2; x < MW - 2; x++) {
    if (!mLand[y][x]) continue;
    if (nearCrystalMacro(x, y)) continue;
    if (Math.hypot(x - b1x, y - b1y) < 7 || Math.hypot(x - (MW - 1 - b1x), y - (MH - 1 - b1y)) < 7) continue;
    if (nElev(x, y) >= elevThresh) { mHeight[y][x] = 4; mDepth[y][x] = 3; }
  }
  for (let y = 2; y < MH - 2; y++) for (let x = 2; x < MW - 2; x++) {
    if (!mLand[y][x] || mHeight[y][x] !== 4) continue;
    let same = 0;
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) if (mLand[y + dy]?.[x + dx] && mHeight[y + dy][x + dx] === 4) same++;
    if (same < 2) mHeight[y][x] = 2;
  }
  for (let y = 2; y < MH - 2; y++) for (let x = 2; x < MW - 2; x++) {
    if (!mLand[y][x] || mHeight[y][x] !== 2 || nearCrystalMacro(x, y)) continue;
    const adjHigh = [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => mLand[y + dy]?.[x + dx] && mHeight[y + dy][x + dx] === 4);
    if (adjHigh && ((x + y) % 5 === 0 || (x % 6 === 0 && y % 6 <= 1))) setMSym(x, y, 3, 2);
  }

  for (let my = 0; my < MH; my++) for (let mx = 0; mx < MW; mx++) {
    if (!mLand[my][mx]) continue;
    for (let dy = 0; dy < MC; dy++) for (let dx = 0; dx < MC; dx++) {
      const gx = OX + mx * MC + dx, gy = OY + my * MC + dy;
      if (gx >= 0 && gx < COLS && gy >= 0 && gy < ROWS) { land[gy][gx] = true; heights[gy][gx] = mHeight[my][mx]; depths[gy][gx] = mDepth[my][mx]; }
    }
  }

  const paintRoadSym = (gx, gy, rad = 2) => {
    const bx = gx & ~1, by = gy & ~1;
    for (let oy = -rad; oy <= rad; oy += 2) for (let ox = -rad; ox <= rad; ox += 2) {
      for (const [cx, cy] of [[bx + ox, by + oy], [COLS - 2 - (bx + ox), ROWS - 2 - (by + oy)]]) {
        if (cx < 2 || cx >= COLS - 3 || cy < 2 || cy >= ROWS - 3) continue;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const x = cx + dx, y = cy + dy;
          if (land[y]?.[x]) { roads[y][x] = true; if (heights[y][x] === 4) heights[y][x] = 3; }
        }
      }
    }
  };
  for (const pts of roadPts) {
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = OX + pts[i][0] * MC + 2, ay = OY + pts[i][1] * MC + 2;
      const bx = OX + pts[i + 1][0] * MC + 2, by = OY + pts[i + 1][1] * MC + 2;
      const st = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
      for (let s = 0; s <= st; s++) paintRoadSym(Math.round(ax + (bx - ax) * (s / st)), Math.round(ay + (by - ay) * (s / st)), 2);
    }
  }

  const crystals = crystalMacroSpots.map(([mx, my]) => ({
    gx: (OX + mx * MC - 2) & ~1,
    gy: (OY + my * MC - 2) & ~1
  }));
  // Ensure clean flat 11x11 dry ground under & around each 7x7 Crystal
  for (const cr of crystals) {
    for (let y = cr.gy - 2; y < cr.gy + 9; y++) for (let x = cr.gx - 2; x < cr.gx + 9; x++) {
      if (y >= 2 && y < ROWS - 2 && x >= 2 && x < COLS - 2) {
        land[y][x] = true; water[y][x] = false; heights[y][x] = 2; depths[y][x] = 2;
      }
    }
  }

  const p1Start = { gx: OX + b1x * MC + 2, gy: OY + b1y * MC + 2 };
  const p2Start = { gx: COLS - 1 - p1Start.gx, gy: ROWS - 1 - p1Start.gy };
  const nearCrystalTile = (gx, gy, pad = 10) => crystals.some(c => gx >= c.gx - pad && gx < c.gx + 7 + pad && gy >= c.gy - pad && gy < c.gy + 7 + pad);

  const dryHeights = heights.map(row => row.slice()); // to put ground back where water is removed
  const riverCount = 1 + Math.floor(rng() * 2);
  for (let rIdx = 0; rIdx < riverCount; rIdx++) {
    let wx = OX + (Math.round(22 * sx) + Math.floor(rng() * Math.max(10, Math.round(42 * sx)))) * MC;
    let wy = OY + (Math.round(10 * sy) + Math.floor(rng() * Math.max(10, Math.round(40 * sy)))) * MC;
    const ang0 = rng() * Math.PI * 2;
    for (let s = 0; s < 30; s++) {
      const a = ang0 + Math.sin(s * 0.35) * 0.9; wx += Math.cos(a) * 3.2; wy += Math.sin(a) * 3.2;
      const gx = Math.round(wx), gy = Math.round(wy);
      if (Math.hypot(gx - p1Start.gx, gy - p1Start.gy) < 22 || Math.hypot(gx - p2Start.gx, gy - p2Start.gy) < 22) continue;
      for (const [cx, cy] of [[gx, gy], [COLS - 1 - gx, ROWS - 1 - gy]]) {
        if (nearCrystalTile(cx, cy, 6)) continue;
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
          const x = cx + ox, y = cy + oy;
          if (x >= 2 && x < COLS - 2 && y >= 2 && y < ROWS - 2 && land[y][x] && !roads[y][x] && !nearCrystalTile(x, y, 4) && ox * ox + oy * oy <= 5) {
            water[y][x] = true; if (heights[y][x] >= 2) heights[y][x] = Math.max(0, heights[y][x] - 1);
          }
        }
      }
    }
  }

  // Water must be at least 2 map squares wide (one square is a 2x2 block of cells)
  const wet = (x, y) => [water[y]?.[x], water[y]?.[x + 1], water[y + 1]?.[x], water[y + 1]?.[x + 1]].filter(Boolean).length >= 2
    && [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]].every(([cx, cy]) => land[cy]?.[cx] && !roads[cy][cx] && !nearCrystalTile(cx, cy, 4));
  const keep = new Set();
  for (let y = 0; y < ROWS - 3; y += 2) for (let x = 0; x < COLS - 3; x += 2) {
    const square = [[x, y], [x + 2, y], [x, y + 2], [x + 2, y + 2]];
    if (square.every(([bx, by]) => wet(bx, by))) for (const [bx, by] of square) keep.add(by * COLS + bx);
  }
  for (let y = 0; y < ROWS - 1; y += 2) for (let x = 0; x < COLS - 1; x += 2) {
    const cells = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
    if (keep.has(y * COLS + x)) {
      const low = Math.min(...cells.filter(([cx, cy]) => water[cy][cx]).map(([cx, cy]) => heights[cy][cx]));
      for (const [cx, cy] of cells) { water[cy][cx] = true; heights[cy][cx] = low; }
    } else for (const [cx, cy] of cells) if (water[cy][cx]) { water[cy][cx] = false; heights[cy][cx] = dryHeights[cy][cx]; }
  }

  // Raised water must be at least 2x2 squares, otherwise it drops to the level around it.
  // Each square takes the highest "floor" of any 2x2 pool that contains it.
  const level = new Map();
  for (let y = 0; y < ROWS - 3; y += 2) for (let x = 0; x < COLS - 3; x += 2) {
    const square = [[x, y], [x + 2, y], [x, y + 2], [x + 2, y + 2]];
    if (!square.every(([bx, by]) => keep.has(by * COLS + bx))) continue;
    const floor = Math.min(...square.map(([bx, by]) => heights[by][bx]));
    for (const [bx, by] of square) level.set(by * COLS + bx, Math.max(floor, level.get(by * COLS + bx) ?? 0));
  }
  for (const [key, h] of level) {
    const x = key % COLS, y = Math.floor(key / COLS);
    heights[y][x] = heights[y][x + 1] = heights[y + 1][x] = heights[y + 1][x + 1] = h;
  }

  const maxTowers = Math.max(6, Math.round(10 * area) & ~1);
  const towers = [];
  const p1Boxes = gameMode === 'defense'
    ? [[p1Start.gx + 8, p1Start.gy - 2, 3, 3], [p1Start.gx + 10, p1Start.gy - 10, 3, 3], [p1Start.gx + 14, p1Start.gy + 4, 2, 2]]
    : [[p1Start.gx, p1Start.gy, 3, 3], [p1Start.gx - 5, p1Start.gy - 8, 3, 3], [p1Start.gx + 8, p1Start.gy + 1, 2, 2]];
  const p2Boxes = gameMode === 'defense'
    ? []
    : [[p2Start.gx, p2Start.gy, 3, 3], [p2Start.gx + 5, p2Start.gy - 8, 3, 3], [p2Start.gx - 6, p2Start.gy + 1, 2, 2]];
  const starterBoxes = [...p1Boxes, ...p2Boxes];
  const nearStarterBldg = (gx, gy, pad = 5) => starterBoxes.some(([bx, by, bw, bh]) =>
    gx <= bx + bw - 1 + pad && gx + 5 >= bx - pad && gy <= by + bh - 1 + pad && gy + 5 >= by - pad
  );

  const towerOk = (gx, gy, minBaseDist = 26) => {
    if (gx < 10 || gx >= COLS - 16 || gy < 10 || gy >= ROWS - 16) return false;
    if (Math.hypot(gx + 3 - p1Start.gx, gy + 3 - p1Start.gy) < minBaseDist || Math.hypot(gx + 3 - p2Start.gx, gy + 3 - p2Start.gy) < minBaseDist) return false;
    if (nearStarterBldg(gx, gy, 5)) return false;
    if (nearCrystalTile(gx, gy, 8) || nearCrystalTile(gx + 5, gy + 5, 8)) return false;
    if (towers.some(t => Math.hypot(t.gx - gx, t.gy - gy) < 28)) return false;
    const baseH = heights[gy][gx];
    for (let y = gy; y < gy + 6; y++) for (let x = gx; x < gx + 6; x++) {
      if (!land[y][x] || water[y][x] || roads[y][x] || heights[y][x] !== baseH) return false;
    }
    let validRing = 0;
    for (let y = gy - 4; y < gy + 10; y++) for (let x = gx - 4; x < gx + 10; x++) {
      if (x >= gx && x < gx + 6 && y >= gy && y < gy + 6) continue;
      if (land[y]?.[x] && !water[y][x] && !rocks[y][x] && heights[y][x] === baseH) validRing++;
    }
    return validRing >= 128;
  };
  const addTowerPair = (gx, gy) => {
    const mx = COLS - 6 - gx, my = ROWS - 6 - gy;
    if (!towerOk(gx, gy) || Math.hypot(gx - mx, gy - my) < 26) return false;
    towers.push({ gx, gy, w:6, h:6 }, { gx:mx, gy:my, w:6, h:6 });
    return true;
  };

  // Ensure a monument spawns near (but outside) the player's starting base
  const addStarterTowerPair = () => {
    const cands = [];
    for (let dy = -16; dy <= 14; dy++) for (let dx = -6; dx <= 18; dx++) {
      const dist = Math.hypot(dx, dy);
      if (dist < 10 || dist > 19) continue;
      if (Math.abs(dx - dy - 4) > 16 || Math.abs(dx + dy) > 14) continue;
      const gx = p1Start.gx + dx - 3, gy = p1Start.gy + dy - 3;
      cands.push({ gx, gy, score: Math.abs(dist - 14) + rng() * 1.5 });
    }
    cands.sort((a, b) => a.score - b.score);
    for (const c of cands) {
      const mx = COLS - 6 - c.gx, my = ROWS - 6 - c.gy;
      if (towerOk(c.gx, c.gy, 9) && towerOk(mx, my, 9) && Math.hypot(c.gx - mx, c.gy - my) >= 26) {
        towers.push({ gx: c.gx, gy: c.gy, w:6, h:6 }, { gx: mx, gy: my, w:6, h:6 });
        return;
      }
    }
    const fx = Math.max(12, Math.min(COLS - 18, p1Start.gx + (gameMode === 'defense' ? 4 : 6)));
    const fy = Math.max(12, Math.min(ROWS - 18, p1Start.gy + (gameMode === 'defense' ? 10 : -12)));
    for (const [tx, ty] of [[fx, fy], [COLS - 6 - fx, ROWS - 6 - fy]]) {
      for (let y = ty - 4; y < ty + 10; y++) for (let x = tx - 4; x < tx + 10; x++) {
        if (y >= 2 && y < ROWS - 2 && x >= 2 && x < COLS - 2) {
          land[y][x] = true; water[y][x] = false; heights[y][x] = 2; depths[y][x] = 2;
          if (x >= tx && x < tx + 6 && y >= ty && y < ty + 6) roads[y][x] = false;
        }
      }
      towers.push({ gx: tx, gy: ty, w:6, h:6 });
    }
  };
  addStarterTowerPair();

  for (const isl of islands.slice(0, 1)) addTowerPair(OX + isl.mx * MC - 3, OY + isl.my * MC - 3);
  for (let tries = 0; tries < 280 && towers.length < maxTowers; tries++) addTowerPair(14 + Math.floor(rng() * (COLS / 2 - 16)), 14 + Math.floor(rng() * (ROWS - 30)));

  const maxVeins = Math.max(8, Math.round(16 * area) & ~1);
  const veins = [];
  const veinOk = (gx, gy) => {
    if (gx < 8 || gx >= COLS - 12 || gy < 8 || gy >= ROWS - 12) return false;
    if (Math.hypot(gx - p1Start.gx, gy - p1Start.gy) < 12 || Math.hypot(gx - p2Start.gx, gy - p2Start.gy) < 12) return false;
    if (nearCrystalTile(gx, gy, 5)) return false;
    if (towers.some(t => gx <= t.gx + t.w + 3 && gx + 3 >= t.gx - 4 && gy <= t.gy + t.h + 3 && gy + 3 >= t.gy - 4)) return false;
    if (veins.some(v => Math.hypot(v.gx - gx, v.gy - gy) < 22)) return false;
    const baseH = heights[gy + 1][gx + 1];
    for (let y = gy - 1; y < gy + 4; y++) for (let x = gx - 1; x < gx + 4; x++) {
      if (!land[y]?.[x] || water[y][x] || roads[y][x] || heights[y][x] !== baseH) return false;
    }
    return true;
  };
  const addVeinPair = (gx, gy) => {
    const mx = COLS - 3 - gx, my = ROWS - 3 - gy;
    if (!veinOk(gx, gy) || Math.hypot(gx - mx, gy - my) < 18) return false;
    veins.push({ gx, gy, w:3, h:3 }, { gx:mx, gy:my, w:3, h:3 });
    return true;
  };
  for (let tries = 0; tries < 60 && veins.length < 4; tries++) addVeinPair(p1Start.gx - 18 + Math.floor(rng() * 36), p1Start.gy - 28 + Math.floor(rng() * 56));
  for (const isl of islands) { if (veins.length >= maxVeins) break; addVeinPair(OX + isl.mx * MC + 4, OY + isl.my * MC - 2); }
  for (let tries = 0; tries < 280 && veins.length < maxVeins; tries++) addVeinPair(14 + Math.floor(rng() * (COLS / 2 - 14)), 14 + Math.floor(rng() * (ROWS - 28)));

  if (window.ART?.setGrid) window.ART.setGrid(COLS, ROWS);
  const props = [];
  let nextPropId = 1;

  const canStampProp2x2 = (col, r, pad = 1) => {
    if (col < 4 || col >= COLS - 6 || r < 4 || r >= ROWS - 6) return false;
    if (Math.hypot(col + 1 - p1Start.gx, r + 1 - p1Start.gy) < 15) return false;
    if (Math.hypot(col + 1 - p2Start.gx, r + 1 - p2Start.gy) < 15) return false;
    if (nearCrystalTile(col, r, 4)) return false;
    if (towers.some(t => col <= t.gx + t.w + 2 && col + 2 >= t.gx - 2 && r <= t.gy + t.h + 2 && r + 2 >= t.gy - 2)) return false;
    if (veins.some(v => col <= v.gx + v.w + 1 && col + 2 >= v.gx - 1 && r <= v.gy + v.h + 1 && r + 2 >= v.gy - 1)) return false;
    const h0 = heights[r][col];
    for (let y = r - pad; y < r + 2 + pad; y++) {
      for (let x = col - pad; x < col + 2 + pad; x++) {
        if (!land[y]?.[x] || water[y][x] || roads[y][x]) return false;
        if (x >= col && x < col + 2 && y >= r && y < r + 2) {
          if (rocks[y][x] || heights[y][x] !== h0) return false;
        }
      }
    }
    return true;
  };

  const addPropSym = (col, r, pk) => {
    const bx = col & ~1, by = r & ~1;
    const mx = (COLS - 2 - bx) & ~1, my = (ROWS - 2 - by) & ~1;
    if (bx === mx && by === my) return false;
    if (!canStampProp2x2(bx, by, 1) || !canStampProp2x2(mx, my, 1)) return false;
    const def = PROP_DEFS[pk] || PROP_DEFS.tree1;
    for (const [cx, cy] of [[bx, by], [mx, my]]) {
      const subs = [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]];
      for (const [x, y] of subs) rocks[y][x] = true;
      const p = window.ART ? window.ART.gridToIso(cx + 1, cy + 1) : { x: 0, y: 0 };
      const sPt = window.ART ? window.ART.gridToIso(cx + 2, cy + 2) : { x: 0, y: 0 };
      props.push({
        id: nextPropId++, col: cx, r: cy, pk, kind: def.kind, subs,
        x: (cx + 1) * TILE, y: (cy + 1) * TILE, ix: p.x, iy: p.y, sy: sPt.y,
        hp: def.hp, maxHp: def.hp, armor: def.armor, lumber: def.lumber, stone: def.stone, lastHitOwner: 0
      });
    }
    return true;
  };

  const maxRuins = Math.max(4, Math.round(14 * area));
  const maxRocks = Math.max(10, Math.round(38 * area));
  const maxGroves = Math.max(10, Math.round(32 * area));
  const maxSolo = Math.max(16, Math.round(65 * area));

  const woods = type === 'badlands' ? 0.25 : 1;
  for (let tries = 0, cnt = 0; tries < 140 && cnt < maxRuins; tries++) {
    const rx = (16 + Math.floor(rng() * (COLS / 2 - 20))) & ~1;
    const ry = (12 + Math.floor(rng() * (ROWS - 24))) & ~1;
    if (addPropSym(rx, ry, rng() < 0.5 ? 'ruin1' : 'ruin2')) cnt++;
  }
  for (let tries = 0, clusters = 0; tries < 220 && clusters < maxRocks; tries++) {
    const rx = (12 + Math.floor(rng() * (COLS / 2 - 14))) & ~1;
    const ry = (10 + Math.floor(rng() * (ROWS - 20))) & ~1;
    if (!addPropSym(rx, ry, rng() < 0.5 ? 'rock1' : 'rock2')) continue;
    clusters++;
    const extra = Math.floor(rng() * 3);
    for (let e = 0; e < extra; e++) {
      addPropSym(rx + (Math.floor(rng() * 3) - 1) * 2, ry + (Math.floor(rng() * 3) - 1) * 2, rng() < 0.5 ? 'rock1' : 'rock2');
    }
  }
  for (let tries = 0, groves = 0; tries < 260 && groves < maxGroves * woods; tries++) {
    const gx = (10 + Math.floor(rng() * (COLS / 2 - 12))) & ~1;
    const gy = (8 + Math.floor(rng() * (ROWS - 16))) & ~1;
    if (!addPropSym(gx, gy, rng() < 0.55 ? 'tree1' : 'tree2')) continue;
    groves++;
    const count = 5 + Math.floor(rng() * 7);
    for (let t = 0; t < count; t++) {
      const ox = (Math.floor(rng() * 7) - 3) * 2, oy = (Math.floor(rng() * 7) - 3) * 2;
      if ((ox || oy) && Math.abs(ox) + Math.abs(oy) <= 8) addPropSym(gx + ox, gy + oy, rng() < 0.55 ? 'tree1' : 'tree2');
    }
  }
  for (let tries = 0, solo = 0; tries < 420 && solo < maxSolo * woods; tries++) {
    const tx = (10 + Math.floor(rng() * (COLS / 2 - 12))) & ~1;
    const ty = (8 + Math.floor(rng() * (ROWS - 16))) & ~1;
    if (addPropSym(tx, ty, rng() < 0.55 ? 'tree1' : 'tree2')) solo++;
  }

  if (type === 'forest') {
    // pack the woods, leaving noise-shaped clearings to build in
    for (let y = 8; y < ROWS - 8; y += 4) for (let x = 8; x < COLS / 2; x += 4) {
      const mx = Math.max(0, Math.min(MW - 1, Math.floor((x - OX) / MC))), my = Math.max(0, Math.min(MH - 1, Math.floor((y - OY) / MC)));
      if (nMid(mx, my) > 0.4 && rng() < 0.8) addPropSym(x, y, rng() < 0.55 ? 'tree1' : 'tree2');
    }
  }

  if (type === 'badlands') {
    // a loose maze: most cell edges get a wall, and every wall can be chopped through
    const CELL = 24, wall = (x, y, dx, dy) => {
      if (rng() > 0.62) return;
      for (let i = 0; i <= CELL; i += 2) addPropSym(x + dx * i, y + dy * i, rng() < 0.75 ? (rng() < 0.5 ? 'rock1' : 'rock2') : (rng() < 0.5 ? 'ruin1' : 'ruin2'));
    };
    for (let y = 12; y < ROWS - 12; y += CELL) for (let x = 16; x < COLS / 2; x += CELL) { wall(x, y, 1, 0); wall(x, y, 0, 1); }
  }

  return { cols: COLS, rows: ROWS, land, rocks, water, roads, heights, depths, veins, towers, props, crystals, p1: p1Start, p2: p2Start };
}

export function ensurePortalTerrain(state, portals, crystals) {
  if (!portals.length || !crystals.length) return false;
  const { cols: COLS, rows: ROWS, land, rocks, water, roads, heights, depths } = state;
  let minX = COLS, minY = ROWS, maxX = 0, maxY = 0, changed = false;
  const padded = []; // tiles the co-op guest has to copy

  const isOccupied = (x, y) => (
    state.buildings.some(b => x >= b.gx && x < b.gx + b.w && y >= b.gy && y < b.gy + b.h) ||
    state.mapTowers.some(t => x >= t.gx && x < t.gx + t.w && y >= t.gy && y < t.gy + t.h) ||
    state.veins.some(v => x >= v.gx && x < v.gx + v.w && y >= v.gy && y < v.gy + v.h)
  );

  const stampPad2x2 = (cx, cy) => {
    const bx = cx & ~1, by = cy & ~1;
    if (bx < 4 || bx >= COLS - 6 || by < 4 || by >= ROWS - 6) return;
    for (let y = by; y < by + 2; y++) for (let x = bx; x < bx + 2; x++) {
      if (isOccupied(x, y)) continue;
      if (!land[y][x] || water[y][x] || rocks[y][x] || heights[y][x] !== 2) {
        if (rocks[y][x]) {
          const pr = state.props.find(p => x >= p.col && x < p.col + 2 && y >= p.r && y < p.r + 2);
          if (pr) continue;
        }
        land[y][x] = true; water[y][x] = false; roads[y][x] = false; heights[y][x] = 2; depths[y][x] = 2;
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        changed = true;
        padded.push(x, y);
      }
    }
  };

  for (const pt of portals) {
    for (let oy = 0; oy < 4; oy += 2) for (let ox = 0; ox < 4; ox += 2) stampPad2x2(pt.gx + ox, pt.gy + oy);
  }

  // BFS from all living Crystals to check walkable connectivity
  const reach = new Uint8Array(COLS * ROWS);
  const q = new Int32Array(COLS * ROWS);
  let head = 0, tail = 0;
  for (const c of crystals) {
    for (let y = c.gy - 1; y <= c.gy + c.h; y++) for (let x = c.gx - 1; x <= c.gx + c.w; x++) {
      if (x >= 0 && x < COLS && y >= 0 && y < ROWS && land[y][x] && !rocks[y][x]) {
        const idx = y * COLS + x;
        if (!reach[idx]) { reach[idx] = 1; q[tail++] = idx; }
      }
    }
  }
  while (head < tail) {
    const idx = q[head++], x = idx % COLS, y = (idx / COLS) | 0, h0 = heights[y][x];
    if (x+1 < COLS && land[y][x+1] && !rocks[y][x+1] && Math.abs(heights[y][x+1]-h0)<=1 && !reach[idx+1]) { reach[idx+1] = 1; q[tail++] = idx+1; }
    if (x-1 >= 0   && land[y][x-1] && !rocks[y][x-1] && Math.abs(heights[y][x-1]-h0)<=1 && !reach[idx-1]) { reach[idx-1] = 1; q[tail++] = idx-1; }
    if (y+1 < ROWS && land[y+1][x] && !rocks[y+1][x] && Math.abs(heights[y+1][x]-h0)<=1 && !reach[idx+COLS]) { reach[idx+COLS] = 1; q[tail++] = idx+COLS; }
    if (y-1 >= 0   && land[y-1][x] && !rocks[y-1][x] && Math.abs(heights[y-1][x]-h0)<=1 && !reach[idx-COLS]) { reach[idx-COLS] = 1; q[tail++] = idx-COLS; }
  }

  // If any portal is unreachable on foot, bridge new terrain from portal toward nearest Crystal until connected
  for (const pt of portals) {
    const px = pt.gx + 1, py = pt.gy + 1;
    if (reach[py * COLS + px]) continue;
    let bestC = crystals[0], bestD = Infinity;
    for (const c of crystals) {
      const d = Math.hypot((c.gx + c.w / 2) - px, (c.gy + c.h / 2) - py);
      if (d < bestD) { bestD = d; bestC = c; }
    }
    const tx = Math.round(bestC.gx + bestC.w / 2), ty = Math.round(bestC.gy + bestC.h / 2);
    const steps = Math.max(Math.abs(tx - px), Math.abs(ty - py), 1);
    for (let s = 0; s <= steps; s++) {
      const bx = Math.round(px + (tx - px) * (s / steps)) & ~1;
      const by = Math.round(py + (ty - py) * (s / steps)) & ~1;
      if (reach[by * COLS + bx]) break;
      for (let oy = -2; oy <= 2; oy += 2) for (let ox = -2; ox <= 2; ox += 2) stampPad2x2(bx + ox, by + oy);
    }
  }

  if (changed && state.pvpMode === 'host') state.netEvents.push({ t:'pads', c:padded });
  if (changed && window.ART?.invalidateArea) {
    window.ART.invalidateArea(minX - 2, minY - 2, maxX + 2, maxY + 2);
  }
  return changed;
}