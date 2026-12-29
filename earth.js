// earth.js — Earthshaper monument: Raise / Crater gems
import { TILE, MAX_HEIGHT } from './data.js';
import { getBldgAt, getTowerAt, isVein, markTerrainDirty } from './sim.js';

const EVERY = 20, MAX_GEMS = 7, LONG = 6, SHORT = 2; // seconds per gem, stored cap, area in terrain cubes

// shuffled bags of two ups and two downs: an even mix, never more than 3 alike in a row
function nextKind(state, ow) {
  const bags = (state.earthBag ||= { 1: [], 2: [] }), last = (state.earthLast ||= { 1: [], 2: [] });
  if (!bags[ow].length) {
    const bag = ['raise', 'raise', 'crater', 'crater'], [a, b] = last[ow];
    do { for (let i = 3; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; } }
    while (a && a === b && bag[0] === a && bag[1] === a);
    bags[ow] = bag;
  }
  const kind = bags[ow].shift();
  last[ow] = [last[ow][1], kind];
  return kind;
}

// each side's timer runs only while it holds the monument and has room
export function stepEarth(state, dt) {
  state.earth ||= { 1: [], 2: [] };
  state.earthTimer ||= { 1: 0, 2: 0 };
  for (const ow of [1, 2]) {
    const held = state.mapTowers.filter(t => t.bonus === 'earth' && t[`p${ow}`]).length;
    if (!held || state.earth[ow].length >= MAX_GEMS) continue;
    if ((state.earthTimer[ow] += dt * held) >= EVERY) { state.earthTimer[ow] = 0; state.earth[ow].push(nextKind(state, ow)); }
  }
}

// the cubes under the cursor, and whether each one can move
export function earthCells(state, kind, wx, wy, rot) {
  const w = rot ? SHORT : LONG, h = rot ? LONG : SHORT;
  const c0 = (Math.floor(wx / TILE / 2) - Math.floor(w / 2)) * 2, r0 = (Math.floor(wy / TILE / 2) - Math.floor(h / 2)) * 2;
  const cells = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const col = c0 + i * 2, row = r0 + j * 2;
    const pts = [[col, row], [col + 1, row], [col, row + 1], [col + 1, row + 1]];
    const inBounds = pts.every(([x, y]) => x >= 2 && x < state.cols - 2 && y >= 2 && y < state.rows - 2);
    const land = pts.filter(([x, y]) => state.land[y]?.[x]);
    const z = land.reduce((m, [x, y]) => Math.max(m, state.heights[y][x]), 0);
    const blocked = pts.some(([x, y]) => getBldgAt(state, x, y) || getTowerAt(state, x, y) || isVein(state, x, y));
    // raise can create ground over empty space (height 2); crater stops at height 1
    const ok = inBounds && !blocked && (kind === 'raise' ? (land.length === 0 || z < MAX_HEIGHT) : (land.length > 0 && z > 1));
    cells.push({ col, row, z, ok });
  }
  return cells;
}

export function shiftBlocks(state, blocks, d, netEv = true) {
  if (!blocks.length) return;
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'earth', blocks, d });
  for (const [col, row] of blocks) for (let y = row; y < row + 2; y++) for (let x = col; x < col + 2; x++) {
    if (x < 2 || x >= state.cols - 2 || y < 2 || y >= state.rows - 2) continue;
    if (!state.land[y]?.[x]) {
      if (d <= 0) continue;
      state.land[y][x] = true; state.water[y][x] = false; state.roads[y][x] = false; state.rocks[y][x] = false;
      state.heights[y][x] = 2; state.depths[y][x] = 2;
    } else {
      const z = state.heights[y][x];
      state.heights[y][x] = d > 0 ? Math.min(MAX_HEIGHT, z + 1) : Math.max(Math.min(z, 1), z - 1);
      if (d > 0 && state.water[y][x] && state.heights[y][x] >= 2) state.water[y][x] = false;
    }
    window.ART?.invalidateArea?.(x - 2, y - 2, x + 3, y + 3);
  }
  markTerrainDirty(state, false);
}

export function moveEarth(state, owner, from, to) {
  const list = state.earth?.[owner] || [];
  if (from === to || !list[from] || to < 0 || to >= list.length) return false;
  list.splice(to, 0, ...list.splice(from, 1));
  return true;
}

export function castEarth(state, owner, kind, wx, wy, rot, idx) {
  const gems = state.earth?.[owner] || [];
  const i = gems[idx] === kind ? idx : gems.lastIndexOf(kind);
  if (i < 0) return false;
  const blocks = earthCells(state, kind, wx, wy, rot).filter(c => c.ok).map(c => [c.col, c.row]);
  if (!blocks.length) return false;
  shiftBlocks(state, blocks, kind === 'raise' ? 1 : -1);
  gems.splice(i, 1);
  return true;
}